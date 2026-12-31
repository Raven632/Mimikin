// Обёртка ядра (rgss-player.js) под сборку 2 (без Asyncify, звук rwebaudio): что она пишет в retroarch.cfg. Сеть, меню и горячие
// клавиши сверяет routes/rgssPlay.test.js; здесь — звук и цикл кадров, без которых сборка 2 рвёт звук или крутит главный поток
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { retroarchConfig, catchUpAllowed, httpFail, loadGame, zipDirs, chooseCore, JSPI_FAILURE, jspiRefusable, startRgss } from './rgss-player.js';
import { pathToFileURL } from 'node:url';

const lines = (cfg) => new Set(cfg.trim().split('\n'));

test('retroarch.cfg: звук — rwebaudio с очередью 128 мс и синхронизацией по звуку; цикл без снов (сон в сборке 2 — занятый поток)', () => {
  for (const xp of [false, true]) {
    const got = lines(retroarchConfig(xp));
    for (const [k, v] of Object.entries({
      audio_driver: 'rwebaudio', audio_latency: '128', audio_sync: 'true',
      video_swap_interval: '1', video_frame_delay: '0', video_frame_delay_auto: 'false', vrr_runloop_enable: 'false',
    })) assert.ok(got.has(`${k} = "${v}"`), `${xp ? 'XP' : 'VX'}: ${k} = "${v}"`);
  }
});

test('retroarch.cfg: очередь звука для проб задаётся вторым аргументом, ключ один', () => {
  const cfg = retroarchConfig(false, 96);
  assert.ok(lines(cfg).has('audio_latency = "96"'));
  assert.strictEqual(cfg.split('\n').filter((l) => l.startsWith('audio_latency ')).length, 1);
});

// Темп «По звуку» узнаёт цикл ядра по имени функции Emscripten: после пересборки с другим именем лишние проходы молча
// пропали бы (isMain всегда false), и темп стал бы прежним
test('ядро: цикл Emscripten называется MainLoop_runner, и обёртка ищет именно это имя', () => {
  const core = readFileSync(new URL('../core/mkxp-z_libretro.js', import.meta.url), 'utf8');
  assert.match(core, /function MainLoop_runner\(/);
  const wrapper = readFileSync(new URL('./rgss-player.js', import.meta.url), 'utf8');
  assert.match(wrapper, /cb\.name === 'MainLoop_runner'/);
});

test('лишний проход звука: пределы очереди и времени кадра', () => {
  assert.strictEqual(catchUpAllowed(null, 128, 0), false, 'очередь неизвестна');
  assert.strictEqual(catchUpAllowed(50, 128, 2), true, 'очередь ниже цели');
  assert.strictEqual(catchUpAllowed(88, 128, 2), false, 'очередь уже у цели (lat − 40)');
  assert.strictEqual(catchUpAllowed(95, 100, 2), false, 'после прохода очередь подошла бы к пределу');
  assert.strictEqual(catchUpAllowed(60, 128, 11), false, 'бюджет 10 мс вышел');
  assert.strictEqual(catchUpAllowed(30, 128, 12), true, 'при малой очереди бюджет 14 мс');
  assert.strictEqual(catchUpAllowed(30, 128, 15), false);
});

// Звуковой шрифт нужен ядру (mkxp.json на него указывает, запасного нет): ошибка его скачивания не гасится
test('системные файлы: ошибка загрузки SoundFonts/ не гасится', () => {
  const wrapper = readFileSync(new URL('./rgss-player.js', import.meta.url), 'utf8');
  assert.doesNotMatch(wrapper, /SoundFonts\/\.test/);
  assert.doesNotMatch(wrapper, /list\.filter\(Boolean\)/);
});

// Текст ошибки загрузки уходит в журнал ошибок, рамке и в «Скопировать отчёт»: адреса игры там быть не должно — в нём ключ доступа.
// 413 несёт причину и числа (страница говорит словами), «HTTP 429» остаётся — по нему страница повторяет запуск
test('ошибка загрузки: только имя файла, без адреса и ключа; 413 — причина и числа', async () => {
  const res = (status, body) => ({ status, json: async () => body });
  const big = await httpFail('/g/SECRETKEY123/Big_Game/mimikin-0123456789.mkxpz', res(413, { error: 'x', reason: 'rgss-too-big', params: { size: 1884, limit: 500 } }));
  assert.strictEqual(big.message, 'mimikin-0123456789.mkxpz: HTTP 413');
  assert.deepStrictEqual([big.reason, big.params], ['rgss-too-big', { size: 1884, limit: 500 }]);
  const busy = await httpFail('/g/SECRETKEY123/Big_Game/mimikin-0123456789.mkxpz?x=1', res(429, null));
  assert.match(busy.message, /HTTP 429\b/);
  assert.doesNotMatch(busy.message + big.message, /SECRETKEY|Big_Game|\/g\//);
  assert.strictEqual((await httpFail('/rgss/core/abc/mkxp-z_libretro.wasm', res(404, null))).message, 'mkxp-z_libretro.wasm: HTTP 404');
  const wrapper = readFileSync(new URL('./rgss-player.js', import.meta.url), 'utf8');
  assert.doesNotMatch(wrapper, /`\$\{(?:url|opts\.core\.wasm|opts\.game\.url)\}[^`]*HTTP/, 'адрес в тексте ошибки');
});

// Сейв уходит, когда игра закрыла файл, — обёртка FS.close; без защиты наше же чтение сейва снова звало бы её
test('сейвы: FS.close ядра обёрнут, с защитой от повторного входа', () => {
  const wrapper = readFileSync(new URL('./rgss-player.js', import.meta.url), 'utf8');
  assert.match(wrapper, /FS\.close = function closeAndSave/);
  assert.match(wrapper, /if \(!savingNow && writing && watchDir/);
  assert.match(wrapper, /savingNow = true;\s*try \{ flushSaves\(\); \} finally \{ savingNow = false; \}/);
});

// Файлы по запросу не поднялись (оглавление или стартовый набор) — запасной пакет. Но пакет ограничен 500 МБ, а файлы по запросу —
// 8 ГБ: большая игра получала 413 «Игра — 1944 МБ, в браузере до 500 МБ», хотя «Играть» её пустил. Теперь наверх
// уходит отказ файлов по запросу — какой файл не дошёл
test('loadGame: отказ файлов по запросу — пакет; пакет «слишком большой» — настоящая причина, а не его предел', async (t) => {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  const asked = [];
  let pkg = () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'Content-Length': '3' } });
  globalThis.fetch = async (url) => { asked.push(url); return pkg(); };
  const lazyOf = (err) => {
    const l = { stopped: false, stop() { l.stopped = true; }, async prepare() { if (err) throw err; } };
    return l;
  };
  const opts = (lazy) => ({ lazy, game: { url: '/g/SECRETKEY123/Big/mimikin-0123456789.mkxpz' } });
  const lost = { path: 'Data/Actors.rvdata2', status: 0, kind: 'network' };
  const fb = () => Object.assign(new Error('mimikin.idx: boot 0'), { fallback: true, lost });

  // Всё пришло — пакета нет
  const ok = lazyOf(null);
  assert.deepStrictEqual(await loadGame(opts(ok), () => {}), { lazy: ok, bytes: null });
  assert.deepStrictEqual(asked, []);
  // Отказ с fallback — пакет; файлы по запросу остановлены
  const a = lazyOf(fb());
  const got = await loadGame(opts(a), () => {});
  assert.deepStrictEqual([got.lazy, [...got.bytes], a.stopped, asked.length], [null, [1, 2, 3], true, 1]);
  // Пакет больше своего предела — наверх отказ файлов по запросу с файлом, без «413» и без адреса
  pkg = () => new Response(JSON.stringify({ error: 'x', reason: 'rgss-too-big', params: { size: 1944, limit: 500 } }), { status: 413 });
  const e = await loadGame(opts(lazyOf(fb())), () => {}).catch((x) => x);
  assert.deepStrictEqual(e.lost, lost);
  assert.ok(!e.reason, 'не rgss-too-big');
  assert.doesNotMatch(e.message, /413|SECRETKEY|\/g\//);
  // Пакет занят — его отказ как есть: страница повторит запуск по «HTTP 429»
  pkg = () => new Response('', { status: 429 });
  assert.match((await loadGame(opts(lazyOf(fb())), () => {}).catch((x) => x)).message, /HTTP 429\b/);
  // Без fallback (файл изменился на сервере, 413 оглавления) — пакет и не просим
  asked.length = 0;
  const changed = Object.assign(new Error('mimikin.idx: boot 404'), { lost: { path: 'Data/Map001.rvdata2', status: 404, kind: 'changed' } });
  assert.strictEqual(await loadGame(opts(lazyOf(changed)), () => {}).catch((x) => x), changed);
  const big = Object.assign(new Error('mimikin.idx: HTTP 413'), { reason: 'rgss-too-big', params: { size: 9000, limit: 8192 } });
  assert.strictEqual(await loadGame(opts(lazyOf(big)), () => {}).catch((x) => x), big);
  assert.deepStrictEqual(asked, []);
});

// Страница: файл до старта не дошёл — экран «не догружается» с именем файла (rpg:stuck), а не текст ошибки; упала игра —
// из-за куска, только если он не дошёл недавно
test('страница: отказ с lost — экран «не догружается»; давний сбой куска падение игры себе не берёт', () => {
  const page = readFileSync(new URL('./page.js', import.meta.url), 'utf8');
  assert.match(page, /if \(e && e\.lost && e\.lost\.path\) \{ crash\(lostText\(e\.lost\), e\.lost\); return; \}/);
  assert.match(page, /const lost = lostInfo \|\| lazy\?\.failedWithin\(LOST_MS\) \|\| null;/);
  assert.doesNotMatch(page, /lazy\?\.failure\b/);
});

// Папки игры в папке сейвов (шапка rgss-player.js): движок не создаёт там папку для перезаписи файла игры во вложенной
// папке, и игра падает с «Permission denied @ rb_sysopen - Extra/Flags.rvdata2». У пакета папки берутся из каталога zip,
// а сервер собирает пакет всегда в ZIP64 — его и разбираем, тем же кодом сервера
test('папки игры из пакета ZIP64, как его собирает сервер: вложенные, пустые, без корня', async () => {
  const require = createRequire(import.meta.url);
  const archive = require('../../services/gameArchive.js');
  const dir = mkdtempSync(join(tmpdir(), 'rgss-dirs-'));
  try {
    for (const rel of ['Game.ini', 'Extra/Flags.rvdata2', 'Graphics/Pictures/a.png']) {
      mkdirSync(join(dir, dirname(rel)), { recursive: true });
      writeFileSync(join(dir, rel), rel);
    }
    mkdirSync(join(dir, 'Graphics/Empty'));
    const chunks = [];
    for await (const c of archive.stream(await archive.plan(dir, ''))) chunks.push(c);
    const zip = new Uint8Array(Buffer.concat(chunks));
    assert.deepStrictEqual(zipDirs(zip).sort(), ['Extra', 'Graphics/Empty', 'Graphics/Pictures']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const wrapper = readFileSync(new URL('./rgss-player.js', import.meta.url), 'utf8');
  assert.match(wrapper, /const placeSavesNow = \(dir\) => \{[^]*?FS\.writeFile\(file, s\.data\)[^]*?for \(const d of gameDirs\) \{\n\s+try \{ FS\.mkdirTree\(dir \+ '\/' \+ d\); \}/, 'папки — в той же раскладке, что и сейвы, после них');
  assert.match(wrapper, /gameDirs = lazy\.dirs\(\);/);
  assert.match(wrapper, /gameDirs = zipDirs\(gameBytes\);/);
});

// Вид страницы — как у окон поверх игр MV и самой библиотеки (page.css, шапка): значения --mk-… те же, что в
// frontend/src/styles/base.css без приставки, шрифт — Fira Sans библиотеки с сервера игр, а не свой у каждой кнопки
test('страница: значения --mk-… в page.css — те же, что у библиотеки (base.css); шрифт — наш файл', (t) => {
  const css = readFileSync(new URL('./page.css', import.meta.url), 'utf8');
  const faces = [...css.matchAll(/font-family: 'MimikinUI'; font-weight: (\d+);[^}]*url\('\/ui-fonts\/(fira-sans-(?:latin|cyrillic)-\d00-normal\.woff2)'\)/g)];
  assert.deepStrictEqual([...new Set(faces.map((m) => m[1]))], ['400', '500', '600']);
  // Системный шрифт — только запасным в общем списке (--mk-font)
  const sys = (css.replace(/\/\*[^]*?\*\//g, '').match(/^.*(?:system-ui|-apple-system).*$/gm) || []).filter((l) => !/--mk-font:/.test(l));
  assert.deepStrictEqual(sys, [], 'свой шрифт у элемента');
  const base = new URL('../../../../frontend/src/styles/base.css', import.meta.url);
  if (!existsSync(base)) return t.skip('нет frontend (тесты в контейнере)');
  const tokens = Object.fromEntries([...readFileSync(base, 'utf8').matchAll(/^\s*--([\w-]+):\s*([^;]+);/gm)].map((m) => [m[1], m[2].trim()]));
  const mk = Object.fromEntries([...css.matchAll(/--mk-([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  assert.ok(Object.keys(mk).length >= 15, Object.keys(mk).join(' '));
  for (const [name, value] of Object.entries(mk)) {
    if (name === 'font') assert.strictEqual(value.replace("'MimikinUI'", "'Fira Sans'"), tokens['font-ui'], 'тот же список шрифтов, первым — наш файл');
    else assert.strictEqual(value, tokens[name], `--mk-${name} ≠ --${name} в base.css`);
  }
  return undefined;
});

// ---- сборка 3 (JSPI) ----
const W2 = '/rgss/core/74bfef919aef/mkxp-z_libretro';
const W3 = '/rgss/core/0123456789ab/mkxp-z_libretro';
const CFG = { core: { js: `${W2}.js`, wasm: `${W2}.wasm`, bytes: 42 }, coreJspi: { js: `${W3}.js`, wasm: `${W3}.wasm`, bytes: 43 } };
const JSPI_WA = { Suspending: function Suspending() {}, promising: () => {} };

test('ядро: сборка 3 (JSPI) — только если сервер её дал, браузер умеет JSPI и на этом устройстве она не отказала; иначе сборка 2', () => {
  assert.deepStrictEqual(chooseCore(CFG, {}, JSPI_WA), { js: `${W3}.js`, wasm: `${W3}.wasm`, bytes: 43, jspi: true });
  const b2 = { js: `${W2}.js`, wasm: `${W2}.wasm`, bytes: 42, jspi: false };
  assert.deepStrictEqual(chooseCore(CFG, {}, {}), b2, 'нет WebAssembly.Suspending (iOS 26, старый Chrome) — сборка 2');
  assert.deepStrictEqual(chooseCore(CFG, {}, { Suspending: JSPI_WA.Suspending }), b2, 'нужны оба: Suspending и promising');
  assert.deepStrictEqual(chooseCore(CFG, {}, null), b2, 'нет WebAssembly вовсе');
  assert.deepStrictEqual(chooseCore(CFG, { noJspi: true }, JSPI_WA), b2, 'сборка 3 уже не поднялась на этом устройстве');
  assert.deepStrictEqual(chooseCore({ core: CFG.core, coreJspi: null }, {}, JSPI_WA), b2, 'сервер сборку 3 не дал (RGSS_JSPI=0, нет пина)');
  assert.strictEqual(chooseCore({ core: null, coreJspi: null }, {}, JSPI_WA), null, 'ядра нет — «движок не установлен»');
  assert.strictEqual(chooseCore({}, {}, JSPI_WA), null);
});

test('ядро: сбой «стек не остановился» узнаётся по текстам Chromium и WebKit, обычный сбой игры — нет', () => {
  for (const text of [
    'abort: SuspendError: trying to suspend without WebAssembly.promising',
    'RuntimeError: trying to suspend JS frames',
    'abort: JavaScript frames found between WebAssembly.Suspending and WebAssembly.promising',
  ]) assert.match(text, JSPI_FAILURE, text);
  for (const text of ['abort: RuntimeError: unreachable', 'abort: memory access out of bounds', 'core exited (1)']) assert.doesNotMatch(text, JSPI_FAILURE, text);
});

// Сборка 3 не поднялась: страница берёт сборку 2, а отказ запоминает только когда не поднялось само ядро. Обрыв скачивания,
// ответ сервера, незагрузившийся скрипт ядра — связь (net): следующий запуск снова пробует сборку 3
test('ядро: сбой сборки 3 — обрыв и неполный файл, ответ сервера, скрипт не загрузился — net (отказ не запоминается); файл целый, ядро не собралось или без JSPI — отказ', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rgss-core-'));
  // Фабрика ядра, как у Emscripten: просит instantiateWasm и ждёт receive
  const js = join(dir, 'core.mjs');
  writeFileSync(js, 'export default (M) => new Promise((ok) => { M.instantiateWasm({}, () => ok(M)); });');
  const saved = { window: globalThis.window, fetch: globalThis.fetch };
  globalThis.window = globalThis;
  t.after(() => { globalThis.window = saved.window; globalThis.fetch = saved.fetch; rmSync(dir, { recursive: true, force: true }); });
  const WASM = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]); // пустой модуль: собирается
  const start = async (wasm, coreJs = pathToFileURL(js).href) => {
    globalThis.fetch = async (url) => (String(url).endsWith('.wasm') ? wasm() : new Response('', { status: 404 }));
    try {
      await startRgss({ canvas: {}, core: { js: coreJs, wasm: 'http://x/core.wasm', jspi: true }, game: { url: 'http://x/game', fileName: 'game.mkxpz' }, saves: [] });
    } catch (e) {
      return e;
    }
    return null;
  };
  const net = [
    ['обрыв посреди файла', () => new Response(new ReadableStream({ start(c) { c.enqueue(WASM.slice(0, 4)); c.error(new TypeError('network error')); } }), { headers: { 'Content-Length': '1000' } })],
    ['связь закрылась раньше Content-Length', () => new Response(WASM.slice(0, 6), { headers: { 'Content-Length': '1000' } })],
    ['ответ сервера', () => new Response('', { status: 502 })],
    ['нет связи вовсе', () => { throw new TypeError('Failed to fetch'); }],
  ];
  for (const [name, wasm] of net) {
    const e = await start(wasm);
    assert.ok(e, name);
    assert.strictEqual(e.phase, 'core', name);
    assert.strictEqual(e.net, true, name);
    assert.strictEqual(jspiRefusable(e), false, name);
  }
  const noScript = await start(() => new Response(WASM), pathToFileURL(join(dir, 'missing.mjs')).href);
  assert.strictEqual(noScript.phase, 'core');
  assert.strictEqual(jspiRefusable(noScript), false, 'скрипт ядра не загрузился — тоже связь');
  // Файл пришёл целиком, но это не wasm — само ядро: устройство запоминает отказ
  const bad = await start(() => new Response(new Uint8Array([1, 2, 3, 4]), { headers: { 'Content-Length': '4' } }));
  assert.strictEqual(bad.phase, 'core');
  assert.ok(!bad.net);
  assert.strictEqual(jspiRefusable(bad), true);
  // Поток ещё идёт (не закрыт), но браузер уже отказал сборке (CompileError) — это ядро, а не связь:
  // отказ запоминается, иначе каждый запуск снова качал бы часть сборки 3
  // Node не отказывает потоку раньше конца, а браузер — да: подменяем instantiateStreaming, как отказал бы Chrome
  const realStreaming = WebAssembly.instantiateStreaming;
  WebAssembly.instantiateStreaming = async () => { throw new WebAssembly.CompileError('bad header'); };
  let early;
  try {
    early = await start(() => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1, 2, 3, 4])); } }), { headers: { 'Content-Length': '1000' } }));
  } finally {
    WebAssembly.instantiateStreaming = realStreaming;
  }
  assert.strictEqual(early.phase, 'core');
  assert.ok(!early.net, 'CompileError — не связь');
  assert.strictEqual(jspiRefusable(early), true);
  // Ядро собралось и поднялось, но без JS-библиотеки ожидания (не сборка 3) — тоже отказ
  const noLz = await start(() => new Response(WASM, { headers: { 'Content-Length': String(WASM.length) } }));
  assert.match(String(noLz.message), /no JSPI support/);
  assert.strictEqual(jspiRefusable(noLz), true);
  // Страница: refuseJspi после сбоя запуска — только через jspiRefusable
  const page = readFileSync(new URL('./page.js', import.meta.url), 'utf8');
  assert.match(page, /if \(jspiRefusable\(e\)\) refuseJspi\(\);/);
  assert.strictEqual(page.match(/refuseJspi\(\)/g).length, 3, 'объявление, сбой стека (onExit) и сбой запуска');
});

// Ожидание файла, начатое до первой картинки и не кончившееся к ней: строка «Жду файл…» появляется с первой картинкой
test('страница: «Жду файл…» — и когда ожидание началось до первой картинки', () => {
  const page = readFileSync(new URL('./page.js', import.meta.url), 'utf8');
  const first = /function onFirstPicture\(\) \{[^}]*\}/.exec(page);
  assert.ok(first && /showWait\(\)/.test(first[0]));
  assert.match(page, /function onWait\(info\) \{\s*waitNow = info \|\| null;\s*showWait\(\);/);
});

// Дом стоит там, где у игр MV ⚙: во время игры он спрашивает, а упавшая игра и просьба рамки уходят без вопроса. Само поведение —
// tests/e2e/specs/play.rgss.spec.js; здесь — что слова есть на трёх языках и помещаются, а белых подписей поверх тёплой палитры нет
test('страница: вопрос перед выходом и строка «Скрыто» для телефона — на трёх языках; цвета кнопок — из палитры библиотеки', () => {
  const page = readFileSync(new URL('./page.js', import.meta.url), 'utf8');
  for (const key of ['unsaved', 'hide_back_touch']) {
    const texts = [...page.matchAll(new RegExp(`^    ${key}: '([^']+)',$`, 'gm'))].map((m) => m[1]);
    assert.strictEqual(new Set(texts).size, 3, key);
    for (const s of texts) assert.ok(s.length <= 40, s);
  }
  const home = page.slice(page.indexOf("home.addEventListener('click'"));
  assert.match(home, /^home\.addEventListener\('click', \(e\) => \{\s*if \(crashed\) \{ toLibrary\(\); return; \}/);
  const css = readFileSync(new URL('./page.css', import.meta.url), 'utf8').replace(/\/\*[^]*?\*\//g, '');
  assert.doesNotMatch(css, /rgba\(255, ?255, ?255|#fff\b|#0d0d10/i);
});

// JS-библиотека ядра сборки 3 (tools/rgss-core-kit/kit/jspi) на поддельном ядре: «кадр» — async-функция, как кадр из
// WebAssembly.promising (идёт синхронно до первой остановки и отдаёт Promise), обёртка чтения — как mimikin_lazy_wrap.c.
// Набор сборки лежит в репозитории рядом; в образе приложения его нет — там тест молча пропускается
const LIB = new URL('../../../../tools/rgss-core-kit/kit/jspi/library_mimikin_lazy.js', import.meta.url);
const EIO = 29;
function fakeCore() {
  const src = readFileSync(LIB, 'utf8').replace(/\{\{\{\s*cDefs\.EIO\s*\}\}\}/g, String(EIO));
  const pre = [];
  const Module = {};
  const streams = new Map();
  const table = new Map();
  let iter = null;
  const env = {
    Module,
    FS: { getStream: (fd) => streams.get(fd) || null },
    registerPreMainLoop: (f) => pre.push(f),
    setMainLoop: (f) => { iter = f; },
    getWasmTableEntry: (ptr) => table.get(ptr),
  };
  const names = Object.keys(env);
  // Свой файл из репозитория, как его соберёт emcc: внутренние имена Emscripten — параметры, postset — тем же способом
  const lib = new Function(...names, `var LZ; var lib; function addToLibrary(o) { lib = o; LZ = o.$LZ; }\n${src}\nreturn lib;`)(...names.map((n) => env[n]));
  new Function('LZ', ...names, lib.$LZ__postset)(lib.$LZ, ...names.map((n) => env[n]));
  // Обёртка чтения (mimikin_lazy_wrap.c): спросить, при промахе ждать (не больше 3 раз), потом читать
  const reads = [];
  async function read(fd, offset, len) {
    for (let i = 0; i < 3 && lib.mimikin_lazy_need(fd, offset, len) === 1; i++) {
      const e = await lib.mimikin_lazy_wait();
      lib.mimikin_lazy_resumed();
      if (e) { reads.push(['EIO', fd]); return -e; }
    }
    reads.push(['read', fd]);
    return len;
  }
  // Цикл, как MainLoop.runIter: кадр не начинается, пока крючок перед кадром говорит false
  const runIter = () => (pre.every((f) => f() !== false) ? (iter(), true) : false);
  return { lib, LZ: Module.LZ, Module, streams, table, read, reads, runIter, setLoop: (ptr) => lib.emscripten_set_main_loop(ptr, 0, 0) };
}
const deferred = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const tick = () => new Promise((r) => setImmediate(r));

test('JSPI на поддельном ядре: промах в кадре — стек ждёт, новых кадров нет, чужой вызов не ждёт; пришло — кадр дочитывает, нажатия — после', { skip: !existsSync(LIB) && 'набора сборки рядом нет' }, async () => {
  const c = fakeCore();
  assert.strictEqual(c.Module.LZ, c.LZ, 'библиотека отдаёт себя странице: Module.LZ');
  let want = null;
  const node = { lazyNeed: (pos, len) => { node.asked = [pos, len]; return want; } };
  c.streams.set(5, { node, position: 300 });
  c.streams.set(6, { node: {}, position: 0 }); // не файл игры по запросу (сейв, mkxp.json)
  let frames = 0;
  c.table.set(7, async () => { frames++; await c.read(5, -1, 1000); await c.read(6, -1, 10); });
  c.setLoop(7);
  let idle = 0;
  c.Module.onLazyIdle = () => { idle++; };
  // Байты есть — кадр кончается сразу, как в сборке 2
  assert.ok(c.runIter());
  assert.strictEqual(c.LZ.busy, false);
  assert.deepStrictEqual(node.asked, [300, 1000], 'позиция потока и длина чтения');
  await tick();
  assert.deepStrictEqual(c.reads.splice(0), [['read', 5], ['read', 6]]);
  // Промах: кадр стоит, следующий проход цикла пропускается (ядро не входит само в себя)
  const d = deferred();
  want = d.promise;
  assert.ok(c.runIter());
  assert.strictEqual(c.LZ.busy, true);
  assert.strictEqual(c.runIter(), false, 'пока кадр ждёт — кадров нет');
  assert.strictEqual(frames, 2);
  // Обработчик события (не из promising) читает тот же файл: ждать ему нельзя — 2, узел возьмёт кусок синхронно
  assert.strictEqual(c.lib.mimikin_lazy_need(5, -1, 10), 2);
  assert.strictEqual(c.LZ.stats().outside, 1);
  want = null;
  d.resolve();
  for (let i = 0; i < 5 && c.LZ.busy; i++) await tick();
  assert.strictEqual(c.LZ.busy, false);
  assert.deepStrictEqual(c.reads.splice(0), [['read', 5], ['read', 6]], 'кадр дочитал после прихода байтов');
  assert.strictEqual(idle, 1, 'кадр кончился — страница отдаёт отложенные нажатия');
  assert.ok(c.runIter(), 'дальше кадры идут');
  assert.strictEqual(c.LZ.stats().suspends, 1);
  // Не пришло — ядро получает EIO, кадр не падает
  const e = deferred();
  want = e.promise;
  c.runIter();
  want = null;
  e.reject(new Error('net'));
  for (let i = 0; i < 5 && c.LZ.busy; i++) await tick();
  assert.deepStrictEqual(c.reads.splice(0).slice(-2), [['EIO', 5], ['read', 6]]);
});

test('JSPI на поддельном ядре: пауза держит пришедшие байты; main ждёт файл; сбой посреди кадра — onAbort и кадров больше нет, выход игры — без него', { skip: !existsSync(LIB) && 'набора сборки рядом нет' }, async () => {
  const c = fakeCore();
  const d = deferred();
  const node = { lazyNeed: () => d.promise };
  c.streams.set(3, { node, position: 0 });
  // main ждёт файл: LZ.call отдаёт Promise, который исполнится, когда main кончится
  let mainDone = false;
  const main = c.LZ.call(async () => { await c.read(3, 0, 10); mainDone = true; return 0; });
  assert.strictEqual(c.LZ.busy, true);
  // Пауза: байты пришли, но шаг игра сделает только после её снятия
  const gate = deferred();
  c.Module.lazyGate = () => gate.promise;
  node.lazyNeed = () => null;
  d.resolve();
  for (let i = 0; i < 5; i++) await tick();
  assert.strictEqual(mainDone, false, 'на паузе стек стоит');
  gate.resolve();
  await main;
  assert.strictEqual(mainDone, true);
  assert.strictEqual(c.LZ.busy, false);
  c.Module.lazyGate = null;
  // Сбой ядра после остановки — onAbort с текстом; кадров больше нет
  const aborts = [];
  c.Module.onAbort = (t) => aborts.push(t);
  const f = deferred();
  node.lazyNeed = () => f.promise;
  c.table.set(9, async () => { await c.read(3, 0, 10); throw new WebAssembly.RuntimeError('unreachable'); });
  c.setLoop(9);
  c.runIter();
  node.lazyNeed = () => null;
  f.resolve();
  for (let i = 0; i < 5 && c.LZ.busy; i++) await tick();
  assert.deepStrictEqual(aborts, ['unreachable']);
  assert.strictEqual(c.runIter(), false, 'ядро упало — кадров нет');
  // Штатный выход игры внутри кадра (ExitStatus; onExit уже вызван ядром) — не сбой
  const g = fakeCore();
  const a2 = [];
  g.Module.onAbort = (t) => a2.push(t);
  g.table.set(1, async () => { throw Object.assign(new Error('Program terminated with exit(0)'), { name: 'ExitStatus' }); });
  g.setLoop(1);
  g.runIter();
  await tick();
  assert.deepStrictEqual(a2, []);
  assert.ok(g.runIter(), 'выход — не сбой: крючок кадров не закрыт (цикл гасит само ядро)');
});
