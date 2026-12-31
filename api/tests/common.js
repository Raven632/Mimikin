// Общее для тестов правил и служб (server.<тема>.test.js): журнал в stderr, подмены окружения и заготовки, которые нужны больше чем
// одной теме. Заготовка одной темы лежит в её файле. Подключается первым — до служб приложения

// Текст в stdout тестового файла ломает запускатель: Node разбирает этот поток как свои сообщения, и строка с кириллицей или
// эмодзи, пришедшая одним куском с сообщением, даёт «Unable to deserialize cloned data» и срывает весь файл (то в CI, то нет,
// как повезёт с кусками). Журнал приложения поэтому идёт в stderr. Ставим до загрузки приложения
console.log = console.info = console.debug = console.error;
const test = require('node:test');
// ============================================================================
// Перевод игр (utils/gametext.js, services/translate.js): ничего в игре не ломается
// ============================================================================
const fs = require('fs');
const fsp = require('fs').promises;
const os = require('os');
const path = require('path');
// Папка api: файлы приложения тесты берут от неё
const API = path.join(__dirname, '..');
// Своя папка игр у каждого файла: файлы идут разом (npm run test:server), а в общей делили бы ключ шифрования и временные папки.
// До подключения служб: папку они читают при загрузке
const gamesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-server-'));
process.env.GAMES_DIR = gamesDir;
test.after(() => fs.rmSync(gamesDir, { recursive: true, force: true }));

// Node снимает подмены t.mock.method по порядку создания: подменили метод в тесте дважды — после теста он остаётся
// первой подменой и протекает в чужие тесты (так переводчик описаний отвечал «одна строка» тесту «Моей игры»).
// Повторная подмена того же метода в том же тесте сначала снимает прежнюю — тогда всё откатывается к настоящему
{
  const proto = test.mock.constructor.prototype;
  const method = proto.method;
  const own = new WeakMap();
  proto.method = function (obj, name, ...rest) {
    const prev = obj?.[name];
    if (own.get(this)?.has(prev)) prev.mock.restore();
    const fn = method.call(this, obj, name, ...rest);
    if (!own.has(this)) own.set(this, new WeakSet());
    own.get(this).add(fn);
    return fn;
  };
}
// Настоящий fetch — до всех подмен в тестах (MyJDownloader ходит на свой поддельный сервер)
const nativeFetch = globalThis.fetch;

// 1. Правильный импорт мидлвары (она обычная функция)
const { requireAuth } = require('../src/routes/auth.js');
const dbService = require('../src/db/database.js');
const { isSafeSegment } = require('../src/utils/validate.js');

// 2. Правильный импорт скрапера (это ЭКЗЕМПЛЯР КЛАССА, импортируем целиком)
const scraperService = require('../src/services/scraper.js');
// Имя куки задаётся через .env (в dev оно своё — auth_token_dev),
// поэтому тест обязан спрашивать его там же, где код, а не писать строку руками
const COOKIE_NAME = process.env.AUTH_COOKIE_NAME || 'auth_token';

// Тесты не тратят кредиты ScraperAPI и не трогают его дневной счётчик: ключ из окружения
// (в контейнере dev он настоящий) убираем. Тесты, которым он нужен, ставят свой и подменяют fetch
delete process.env.SCRAPER_API_KEY;
// И не качают модель распознавания картинок галереи (85 МБ): тест распознавания подменяет её сам
process.env.GALLERY_VISION = '0';
// Запрещённые темы галерей (utils/blockedTags.js) — отпечатками; тестам — свой подставной тег «test-blocked»
require('../src/utils/blockedTags.js').BLOCKED.add('b9367616c53404cc977f3df7f6a7c79d6ea3576ba0f3696c13567212c01cca71');

// Паузы между запросами к сайтам (utils/sitePace.js) тестам не нужны: их проверяют отдельные тесты, включая паузу сами
const sitePace = require('../src/utils/sitePace.js');
// Отказ сайта в одном тесте ставит его на паузу на часы — следующему тесту начинаем с чистого состояния
test.beforeEach(() => sitePace.reset());

// Тест, что подменяет один метод дважды (t.mock.method), после отката оставляет первую подмену: node откатывает подмены в порядке
// создания. Так «службы: остаток …» и «перевод: лимит месяца …» оставляли поддельный fetch всем тестам после себя, и тест, который
// ходит на свой поддельный сервер настоящим fetch («кто есть кто: своя модель …»), падал только в полном прогоне. Каждый тест
// начинает с настоящего fetch и своего журнала (console.log и console.warn после такой же двойной подмены молчали до конца файла)
const ownConsole = { log: console.log, warn: console.warn };

test.beforeEach(() => { globalThis.fetch = nativeFetch; Object.assign(console, ownConsole); });

// ============================================================================
// Нейросеть для перевода: строка из «Настроек» и проверка ключа (services/llm.js)
// ============================================================================
const llm = require('../src/services/llm.js');

// Перевод нейросетью (llm.translateLLM): поддельная служба как у OpenAI. answer(body, user, n) → { content } (объект ответа
// модели), { text } (тело ответа целиком), { status, headers } или { hang }; запросы — в seen, user — разобранный текст запроса
async function fakeLLM(t, answer) {
  const http = require('http');
  const seen = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      let user = {};
      try { user = JSON.parse(body.messages?.[1]?.content || '{}'); } catch { /* не JSON — тест увидит пустой */ }
      seen.push({ url: req.url, auth: req.headers.authorization || '', body, user });
      const r = answer(body, user, seen.length) || {};
      if (r.hang) return;
      if (r.stall) { res.writeHead(200, { 'content-type': 'application/json' }); res.write('{"choices": [{"message": {"content": "{\\"1\\": \\"'); return; }
      res.writeHead(r.status || 200, { 'content-type': 'application/json', ...(r.headers || {}) });
      const content = typeof r.content === 'string' ? r.content : JSON.stringify(r.content || {});
      res.end(r.text ?? JSON.stringify({ choices: [{ message: { content }, finish_reason: r.finish || 'stop' }], usage: r.usage || { prompt_tokens: 100, completion_tokens: 20, prompt_cache_hit_tokens: 60 } }));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  return { base: `http://127.0.0.1:${srv.address().port}/v1`, seen };
}

// Настоящая папка игры во временном каталоге: детектор читает файлы сам
async function makeGame(t, files) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'rpg-lang-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    await fsp.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await fsp.writeFile(path.join(dir, name), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return dir;
}

// --- Telegram (services/telegram.js) ---
async function telegramRig(t, { chat = { id: 42, name: 'Me' } } = {}) {
  const sqlite3 = require('sqlite3');
  const { open } = require('sqlite');
  const { TelegramService } = require('../src/services/telegram.js');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT, status TEXT, rating INTEGER, link TEXT, my_version TEXT, meta_locked TEXT, lastPlayed INTEGER, playtime INTEGER, size INTEGER); CREATE TABLE wishlist (key TEXT PRIMARY KEY)");
  const tg = new TelegramService();
  tg.token = 'TEST-TOKEN';
  tg.envChat = '';
  tg.gapMs = 0;
  const calls = [];
  tg.fetch = async (url, init) => {
    const method = url.split('/').pop();
    const body = init.body instanceof FormData ? Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : `<file ${v.name}>`])) : JSON.parse(init.body);
    calls.push({ method, body });
    const result = tg.reply?.(method, body) ?? (method === 'getMe' ? { username: 'my_rpg_bot' } : true);
    return { status: 200, json: async () => ({ ok: true, result }) };
  };
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'tg-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  tg.setDependencies({ db: { get: () => db }, tmpDir: root, gamesDir: root, savesDir: path.join(root, '_saves'), buildBackup: async (dir) => {
    const file = path.join(dir, 'b.zip'); await fsp.writeFile(file, 'zip'); return { file, name: 'b.zip', size: 3, games: 2, saves: 1 };
  } });
  if (chat) await tg.setJson('telegram_chat', chat);
  // Тексты проверяем по-русски; запасной язык — отдельный тест («без записанного языка»)
  await tg.savePrefs({ lang: 'ru' });
  return { tg, db, calls, sent: () => calls.filter((c) => c.method.startsWith('send')) };
}

// Библиотека на диске: папки игр, база и корзина — во временной папке, поиск данных подменён
async function libraryRig(t) {
  const fs = require('fs');
  const os = require('os');
  const { createTrash } = require('../src/services/trash.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'library-'));
  const lib = new (dbService.constructor)();
  await lib.init(root);
  const asked = [];
  const scraper = { requestScrape: async (ids) => { asked.push(...ids); return ids.length; } };
  const trash = createTrash({ db: () => lib.get(), trashDir: path.join(root, '_trash'), gamesDir: root });
  lib.setDependencies(null, scraper, root, trash);
  const { redisClient } = require('../src/utils/cache.js');
  t.mock.method(redisClient, 'del', async () => 1);
  t.mock.method(require('../src/services/gallery.js'), 'forget', async () => {});
  t.after(async () => { await lib.get().close(); fs.rmSync(root, { recursive: true, force: true }); });
  const folder = (id, title) => {
    fs.mkdirSync(path.join(root, id, 'data'), { recursive: true });
    fs.writeFileSync(path.join(root, id, 'data', 'System.json'), JSON.stringify({ gameTitle: title }));
  };
  const row = (id) => lib.get().get('SELECT * FROM games WHERE id = ?', [id]);
  return { lib, root, trash, asked, folder, row, fs };
}

// Маленькая игра MV: всё, что бывает в data/*.json, — и видимый текст, и то, что трогать нельзя
function tlGame(root) {
  const data = path.join(root, 'G', 'www', 'data');
  const js = path.join(root, 'G', 'www', 'js');
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(path.join(js, 'plugins'), { recursive: true });
  const w = (name, v) => fs.writeFileSync(path.join(data, `${name}.json`), JSON.stringify(v));
  w('System', { gameTitle: 'ゲーム', currencyUnit: 'G', elements: ['', '炎'], skillTypes: ['', '魔法'], weaponTypes: [''], armorTypes: [''], equipTypes: ['', '武器'],
    terms: { basic: ['レベル', 'Lv'], commands: ['戦う', '逃げる'], params: ['最大HP'], messages: { actionFailure: '%1には効かなかった！', victory: '%1の勝利！' } },
    switches: ['', 'イベント済み'], variables: ['', '好感度'] });
  w('Actors', [null, { id: 1, name: 'アリス', nickname: '剣士', profile: '村の剣士。\nよろしく。', note: '<Friend:ボブ>', characterName: 'Actor1', faceName: 'Actor1' },
    { id: 2, name: 'ボブ', nickname: '', profile: '', note: '', characterName: 'Actor2', faceName: '' }]);
  w('Items', [null, { id: 1, name: 'ポーション', description: 'HPを\\C[2]50\\C[0]回復する。', note: '<Upgrade:ハイポーション>' },
    { id: 2, name: 'ハイポーション', description: 'HPを回復する。', note: '' }]);
  w('Map001', { displayName: '森の入口', note: '', events: [null, { id: 1, name: 'EV001', note: '', pages: [{ list: [
    { code: 101, indent: 0, parameters: ['Actor1', 0, 0, 2, 'アリス'] },
    { code: 401, indent: 0, parameters: ['\\N[1]、こんにちは！\\!元気？'] },
    { code: 102, indent: 0, parameters: [['はい', 'いいえ'], 1, 0, 2, 0] },
    { code: 402, indent: 0, parameters: [0, 'はい'] },
    { code: 401, indent: 1, parameters: ['よかった。'] },
    { code: 355, indent: 0, parameters: ["if ($gameActors.actor(2).name() === 'ボブ') $gameSwitches.setValue(1, true);"] },
    { code: 356, indent: 0, parameters: ['ShowPicture 森の入口'] },
    { code: 111, indent: 0, parameters: [12, '$gameParty.leader().name() == "アリス"'] },
    { code: 0, indent: 0, parameters: [] },
  ] }] }] });
  w('CommonEvents', [null, { id: 1, name: '共通', list: [{ code: 405, indent: 0, parameters: ['昔々、ある村に…'] }, { code: 0, indent: 0, parameters: [] }] }]);
  fs.writeFileSync(path.join(js, 'plugins.js'), 'var $plugins = [{"name":"Quest","status":true,"parameters":{"Title":"冒険"}}];');
  return { data };
}

// Маленький PNG без библиотек: RGBA, одна заливка (для тестов картинок игры)
function pngOf(w, h, rgba = [0, 0, 0, 0]) {
  const zlib = require('zlib');
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = rgba[3] === 255 ? 2 : 6;
  const bpp = rgba[3] === 255 ? 3 : 4;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgba.slice(0, bpp)).flat())]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from('89504E470D0A1A0A', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// --- Чит-меню: все карты одним ответом (data/mimikin-maps.json, routes/play.js и readMaps в cheats.js) ---
// Папка игр у этих тестов своя, временная: рядом с настоящими играми тест ничего не кладёт. GAMES_DIR читается при
// загрузке модуля, поэтому — своя копия routes/play.js, и память ответа у каждого теста тоже своя
async function mapsRig(t) {
  const http = require('http');
  const zlib = require('zlib');
  const express = require('express');
  const compression = require('compression');
  require('../src/routes/play.js');   // всё, что он тянет, — уже загружено с настоящими настройками
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'maps-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const files = ['../src/config/index.js', '../src/routes/play.js'].map((f) => require.resolve(f));
  const kept = files.map((f) => require.cache[f]);
  const env = process.env.GAMES_DIR;
  process.env.GAMES_DIR = root;
  files.forEach((f) => delete require.cache[f]);
  let play;
  try {
    play = require('../src/routes/play.js');
  } finally {
    if (env === undefined) delete process.env.GAMES_DIR; else process.env.GAMES_DIR = env;
    files.forEach((f, i) => { require.cache[f] = kept[i]; });
  }
  const listen = async (app) => {
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => server.close());
    return `http://127.0.0.1:${server.address().port}`;
  };
  // Сервер игр (GAME_ISOLATION по умолчанию) и игры на адресе библиотеки (GAME_ISOLATION=off), с compression() как в server.js
  const isolated = await listen(play.createGameApp({ secret: () => 's1', store: { list: async () => ({}) }, publicDir: API }));
  const pageApp = express();
  pageApp.use(compression());
  pageApp.get('*', (req, res, next) => play.serveGameFile(req, res, next, { rel: play.relFrom(req.path), prefix: '', inject: { id: 'x' } }));
  const prefixed = await listen(pageApp);
  // Не глобальный fetch: его подменяют другие тесты. Ответ не разжимаем сами — смотрим, что пришло на самом деле
  const raw = (url, headers = { 'accept-encoding': 'gzip' }) => new Promise((resolve, reject) => {
    http.get(url, { headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
  const parsed = (r) => JSON.parse((r.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(r.body) : r.body).toString());
  const gameUrl = async (id) => `${isolated}/g/${play.gameKey('s1', id, await play.revOf(id))}/${encodeURIComponent(id)}`;
  return { play, root, isolated, prefixed, raw, parsed, gameUrl, zlib };
}

// Настоящая cheats.js с игрой из переданных данных; fetch — чужой, у каждой загрузки свой разбор карт
function cheatsWith({ infos, ces = [null], names = [''], fetch, abort = globalThis.AbortSignal }) {
  const src = fs.readFileSync(path.join(API, 'public', 'cheats.js'), 'utf8');
  const win = { addEventListener() {} };
  const off = { value: () => false };
  new Function('window', 'location', 'localStorage', 'fetch', 'AbortSignal', '$dataMapInfos', '$dataCommonEvents', '$dataSystem', '$gameSwitches', '$gameVariables', '$gameSelfSwitches', src)(
    win, { search: '' }, { getItem: () => null }, fetch, abort, infos, ces, { switches: names, variables: [''] }, off, { value: () => 0 }, off);
  return win.__rpgCheats;
}

// ============================================================================
// Личное у людей (services/personal.js): таблицы user_*, наложение на список, запись, перенос при слиянии
// ============================================================================
async function withPersonalDb(t) {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, rating INTEGER DEFAULT 0, lastPlayed INTEGER DEFAULT 0, status TEXT DEFAULT '', favorite INTEGER DEFAULT 0,
    notes TEXT DEFAULT '', lists TEXT DEFAULT '[]', playtime INTEGER DEFAULT 0, progress TEXT DEFAULT '');
    CREATE TABLE user_games (user_id TEXT NOT NULL, game_id TEXT NOT NULL, playtime INTEGER NOT NULL DEFAULT 0, lastPlayed INTEGER NOT NULL DEFAULT 0,
      rating INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT '', favorite INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '',
      lists TEXT NOT NULL DEFAULT '[]', progress TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id));
    CREATE TABLE user_gallery_favorites (user_id TEXT NOT NULL, game_id TEXT NOT NULL, file TEXT NOT NULL, PRIMARY KEY (user_id, game_id, file));
    CREATE TABLE users (id TEXT PRIMARY KEY, state TEXT NOT NULL DEFAULT '', games_limited INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE user_game_access (user_id TEXT NOT NULL, game_id TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id));
    CREATE TABLE user_requests (user_id TEXT NOT NULL, key TEXT NOT NULL, game_id TEXT NOT NULL DEFAULT '', PRIMARY KEY (user_id, key));
    CREATE TABLE play_days (user_id TEXT NOT NULL, game_id TEXT NOT NULL, day TEXT NOT NULL, seconds INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id, day));
    CREATE TABLE person_public (user_id TEXT PRIMARY KEY, shown TEXT NOT NULL DEFAULT '', visible INTEGER NOT NULL DEFAULT 1, share TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0, show_game INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE person_hidden_games (user_id TEXT NOT NULL, game_id TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id));
    CREATE TABLE gallery_looks (user_id TEXT NOT NULL, game_id TEXT NOT NULL, setting TEXT NOT NULL, value TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id, setting));
    CREATE TABLE person_blocks (user_id TEXT NOT NULL, other_id TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, other_id));
    CREATE TABLE map_notes (game_id TEXT NOT NULL, fp TEXT NOT NULL, x INTEGER NOT NULL, y INTEGER NOT NULL, author TEXT NOT NULL, id TEXT NOT NULL, tpl INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game_id, fp, x, y, author));
    CREATE TABLE friendmail_recs (from_id TEXT NOT NULL, to_id TEXT NOT NULL, game_id TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (from_id, to_id, game_id));
    CREATE TABLE friendmail_pics (id TEXT PRIMARY KEY, to_id TEXT NOT NULL, from_id TEXT NOT NULL, game_id TEXT NOT NULL);
    INSERT INTO users (id) VALUES ('uanna'), ('uboris'), ('uvera');`);
  const prev = dbService.db;
  dbService.db = db;
  t.after(async () => { dbService.db = prev; await db.close(); });
  return db;
}

// --- «Слова игры»: хранение, применение, проверки (services/termstore.js, utils/tlcheck.js) ---
// Сервис перевода на базе в памяти: с таблицами слов игры или без них (старая база). Нейтральные наборы — свои, не встроенные
async function wordsService(t, { terms = true, packs = [] } = {}) {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { TranslateService } = require('../src/services/translate.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-words-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  await db.exec(`CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
  await db.exec(`CREATE TABLE game_translation (id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, engine TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0,
    check_at INTEGER NOT NULL DEFAULT 0, check_result TEXT NOT NULL DEFAULT ''${terms ? ", style TEXT NOT NULL DEFAULT '{}'" : ''})`);
  if (terms) {
    await db.exec(`CREATE TABLE terms (game TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL, src TEXT NOT NULL, text TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'word', origin TEXT NOT NULL DEFAULT 'auto', gender TEXT NOT NULL DEFAULT '', prev TEXT NOT NULL DEFAULT '',
      at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game, lang, src))`);
  }
  const svc = new TranslateService();
  const changed = [];
  svc.setDependencies({ dbService: { get: () => db }, gamesDir: root, onChange: (id) => changed.push(id) });
  svc.termPacks = packs;
  svc.terms.overrides = async () => new Map();
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});
  return { svc, db, root, changed };
}

// Окно игры (rpg-fixes, setupTranslationWrap): облачко MessageWindowPopup и названия шире своего места
const fixesWrapBody = () => {
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf('function setupTranslationWrap()');
  let depth = 0; let end = src.indexOf('{', start);
  for (let i = end; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) { end = i + 1; break; } }
  return src.slice(start, end);
};

// Окно игры (rpg-fixes): буквы перевода на холстах вне окон и надписи над NPC (TMNamePop)
const fixesBody = (name) => {
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf(`function ${name}()`);
  let depth = 0; let end = src.indexOf('{', start);
  for (let i = end; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) { end = i + 1; break; } }
  return src.slice(start, end);
};

// --- b2: «Ранее в игре», названия сцен, «О чём игра», «Как открыть сцену» (сервер) ---
// База в памяти на время теста: таблицы, что нужны этим службам, — как в database.js
async function b2Db(t) {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT, description TEXT, link TEXT DEFAULT '', meta_locked TEXT DEFAULT '[]', progress TEXT DEFAULT '');
    CREATE TABLE user_games (user_id TEXT NOT NULL, game_id TEXT NOT NULL, progress TEXT NOT NULL DEFAULT '', PRIMARY KEY (user_id, game_id));
    CREATE TABLE recaps (user_id TEXT NOT NULL, game_id TEXT NOT NULL, lang TEXT NOT NULL, upto TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '',
      usd REAL NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id, lang));
    CREATE TABLE game_about (game_id TEXT NOT NULL, lang TEXT NOT NULL, src TEXT NOT NULL DEFAULT '', about TEXT NOT NULL DEFAULT '', desc_text TEXT NOT NULL DEFAULT '',
      engine TEXT NOT NULL DEFAULT '', usd REAL NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game_id, lang));`);
  const prev = dbService.db;
  dbService.db = db;
  t.after(async () => { dbService.db = prev; await db.close(); });
  return db;
}
// Ключ нейросети на время теста: своя служба (адрес) или «DeepSeek» (голый ключ, запросы — на поддельный сервер через fetch)
function b2Key(t, value) {
  const secrets = require('../src/utils/secrets.js');
  secrets.setSavedSecret('llm', value);
  t.after(() => secrets.setSavedSecret('llm', ''));
}
// Служба перевода для этих служб: счётчик $ и отметка «денег нет» — в память, DeepL — подставной
function b2Translate(more = {}) {
  const spent = [];
  const marked = [];
  return { spent, marked, addCost: async (engine, usd) => { if (Number.isFinite(usd) && usd > 0) spent.push([engine, usd]); }, markExhausted: async (e) => { marked.push(e); },
    langOf: async () => '', lookup: async () => new Map(), exhausted: async () => false, deeplBack: async () => true, llmBack: async () => true, ...more };
}

// Галерея для названий сцен: оглавление в памяти, сценарии — в своей папке _media
async function titlesRig(t, id) {
  const gallery = require('../src/services/gallery.js');
  const media = fs.mkdtempSync(path.join(os.tmpdir(), 'titles-'));
  t.after(() => fs.rmSync(media, { recursive: true, force: true }));
  const prevMedia = gallery.mediaDir;
  gallery.mediaDir = media;
  t.after(() => { gallery.mediaDir = prevMedia; });
  const index = { scripts: 'scripts-1', albums: [] };
  t.mock.method(gallery, 'cached', async (x) => (x === id ? index : null));
  const say = (n, l) => ({ k: 'say', n, l: [l], v: {} });
  const put = (key, steps) => {
    const file = gallery.scriptPath(id, index.scripts, key);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ steps, actors: [] }));
  };
  const scene = (key, scenesN, kind = 'cg') => { index.albums.push({ key, kind, script: true, files: ['a.png'], ...(scenesN ? { scenes: Array.from({ length: scenesN }, () => ({ t: 'x' })) } : {}) }); };
  return { gallery, index, say, put, scene, media };
}

// ---- «Не показывать» (utils/hiddenTags.js, services/hidden.js) --------------------------------------------------------------
async function hiddenDb(t) {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE user_hidden (user_id TEXT PRIMARY KEY, tags TEXT NOT NULL DEFAULT '[]', mode TEXT NOT NULL DEFAULT 'hide', at INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT, tags TEXT, developer TEXT DEFAULT '', creators TEXT DEFAULT '', series TEXT NOT NULL DEFAULT '',
      rating INTEGER DEFAULT 0, lastPlayed INTEGER DEFAULT 0, status TEXT DEFAULT '', favorite INTEGER DEFAULT 0, notes TEXT DEFAULT '', lists TEXT DEFAULT '[]',
      playtime INTEGER DEFAULT 0, progress TEXT DEFAULT '', link TEXT DEFAULT '', meta_locked TEXT DEFAULT '', ready INTEGER DEFAULT 1,
      description TEXT DEFAULT '', text_lang TEXT, language TEXT DEFAULT '', addedAt INTEGER DEFAULT 0, shelved_at INTEGER DEFAULT 0);
    CREATE TABLE user_games (user_id TEXT NOT NULL, game_id TEXT NOT NULL, playtime INTEGER NOT NULL DEFAULT 0, lastPlayed INTEGER NOT NULL DEFAULT 0,
      rating INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT '', favorite INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '',
      lists TEXT NOT NULL DEFAULT '[]', progress TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id));
    CREATE TABLE users (id TEXT PRIMARY KEY, state TEXT NOT NULL DEFAULT '', games_limited INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE user_game_access (user_id TEXT NOT NULL, game_id TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id));
    CREATE TABLE wishlist (key TEXT PRIMARY KEY);
    CREATE TABLE user_wishlist (user_id TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (user_id, key));
    CREATE TABLE user_taste_excludes (user_id TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, kind, value));
    INSERT INTO users (id, games_limited) VALUES ('uanna', 0), ('uboris', 1);
    INSERT INTO user_game_access (user_id, game_id) VALUES ('uboris', 'Calm');
    INSERT INTO games (id, title, tags, status, developer) VALUES ('Haunt', 'Hollow Manor', '["Psychological Horror","Maid","2DCG"]', 'done', 'Lumen');
    INSERT INTO games (id, title, tags, status, developer) VALUES ('Scare', 'Saint', '["Scary","Nun"]', 'done', 'Lumen');
    INSERT INTO games (id, title, tags) VALUES ('Calm', 'Quiet Farm', '["Cozy","Maid","No Horror"]');
    INSERT INTO games (id, title, tags) VALUES ('Gore', 'Dark Pit', '["Gore","Monster"]');
    INSERT INTO games (id, title, tags) VALUES ('Broken', 'Broken Row', 'не json');`);
  const prev = dbService.db;
  dbService.db = db;
  t.after(async () => { dbService.db = prev; await db.close(); });
  return db;
}

// --- Фоновые задачи: журнал проходов (services/jobs.js) и «Запустить сейчас» ---
async function jobsDb(t) {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE jobs_log (id INTEGER PRIMARY KEY AUTOINCREMENT, job TEXT NOT NULL, at INTEGER NOT NULL, ended INTEGER NOT NULL DEFAULT 0,
      state TEXT NOT NULL DEFAULT 'running', by TEXT NOT NULL DEFAULT 'timer', summary TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '');`);
  const prev = dbService.db;
  dbService.db = db;
  t.after(async () => { dbService.db = prev; await db.close(); });
  return db;
}

module.exports = {
  API, nativeFetch, requireAuth, dbService, isSafeSegment, scraperService, COOKIE_NAME, sitePace, llm, fakeLLM, makeGame, telegramRig,
  libraryRig, tlGame, pngOf, mapsRig, cheatsWith, withPersonalDb, wordsService, fixesWrapBody, fixesBody, b2Db, b2Key, b2Translate,
  titlesRig, hiddenDb, jobsDb,
};
