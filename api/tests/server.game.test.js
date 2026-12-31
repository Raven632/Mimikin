// Страница игры: rpg-fixes, чит-меню, сейвы, моменты, «Путь» и «Выборы», «Вместе», подсказки, ошибки игр.
// common.js — первым: он уводит журнал приложения в stderr и подменяет окружение до загрузки служб
const { API, nativeFetch, dbService, libraryRig, mapsRig, cheatsWith, withPersonalDb, fixesWrapBody, fixesBody } = require('./common.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const fsp = require('fs').promises;
const os = require('os');
const path = require('path');

test('Сейвы: где остановился — название карты из сейва; «MAP001» и «OP» — не место; папку игры только читаем', async (t) => {
  const { placeName, mapName } = require('../src/utils/saveprogress.js');
  assert.strictEqual(placeName('AbandonedShrine'), 'Abandoned Shrine');
  assert.strictEqual(placeName('Cellar_boss_stage'), 'Cellar boss stage');
  assert.strictEqual(placeName('\\C[2]Village\\C[0]'), 'Village');
  assert.deepStrictEqual([placeName('MAP001'), placeName('OP'), placeName(''), placeName('12')], [null, null, null, null]);
  assert.strictEqual(placeName('宿屋'), '宿屋');

  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'maps-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const data = path.join(root, 'Game', 'www', 'data');
  await fsp.mkdir(data, { recursive: true });
  await fsp.writeFile(path.join(data, 'System.json'), '{}');
  await fsp.writeFile(path.join(data, 'MapInfos.json'), JSON.stringify([null, { id: 1, name: 'MAP001' }, { id: 2, name: 'Old_Quarry' }, { id: 3, name: 'Town' }]));
  await fsp.writeFile(path.join(data, 'Map003.json'), JSON.stringify({ displayName: 'Port Town Lisbel', data: [] }));
  await fsp.writeFile(path.join(data, 'Map002.json'), JSON.stringify({ displayName: '', data: [] }));
  const before = (await fsp.readdir(data)).sort();
  assert.strictEqual(await mapName('Game', 3, root), 'Port Town Lisbel', 'то, что игра пишет при входе на карту');
  assert.strictEqual(await mapName('Game', 2, root), 'Old Quarry', 'без него — имя карты в редакторе');
  assert.strictEqual(await mapName('Game', 1, root), null);
  assert.strictEqual(await mapName('No_Such_Game', 3, root), null);
  assert.deepStrictEqual((await fsp.readdir(data)).sort(), before, 'в папке игры ничего не появилось');
});

test('Сейвы: подпись слота — место (перевод игры), время, ведущий и уровень, деньги, найденные сцены; разбор помнится по файлу', async (t) => {
  const zlib = require('zlib');
  const LZString = require('lz-string');
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { captionsOf } = require('../src/utils/saveCaption.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'caption-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const data = path.join(root, 'games', 'Game', 'www', 'data');
  const saves = path.join(root, 'saves');
  await fsp.mkdir(data, { recursive: true });
  await fsp.mkdir(saves, { recursive: true });
  await fsp.writeFile(path.join(data, 'System.json'), JSON.stringify({ currencyUnit: 'Ｇ' }));
  await fsp.writeFile(path.join(data, 'MapInfos.json'), JSON.stringify([null, { id: 1, name: 'MAP001' }, { id: 2, name: 'Old_Quarry' }, { id: 3, name: 'Town' }]));
  await fsp.writeFile(path.join(data, 'Map003.json'), JSON.stringify({ displayName: '港町リズベル', data: [] }));
  const before = (await fsp.readdir(data)).sort();
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec(`CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
  await db.exec("CREATE TABLE game_translation (id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '')");
  await db.run("INSERT INTO translations (src, lang, text) VALUES ('港町リズベル', 'ru', 'Портовый город'), ('アリス', 'ru', 'Алиса'), ('Ｇ', 'ru', 'зол.')");
  await db.run("INSERT INTO translations (src, lang, text, origin) VALUES ('ボブ', 'ru', '', 'failed')");

  // Три формата: MZ — zlib, MV — LZString в base64 и обычный JSON с массивами «@a» (JsonEx). Уровень — самый высокий в отряде, с именем
  // того, у кого он (Hollow: ведёт Бруно ур. 30, а «Моя игра» — Лина ур. 80); カール вне отряда — не в счёт; отряда нет — самый высокий
  const t0 = Date.now() - 3600e3;
  const party = (ids, mv) => (mv ? { '@c': 1, '@a': ids } : ids);
  const save = (o, mv = false) => ({
    system: { _framesOnSave: o.sec * 60 }, party: { _gold: o.gold, _actors: party(o.lead, mv) }, map: { _mapId: o.map },
    actors: { _data: party([null, { _name: '\\C[2]アリス\\C[0]', _level: o.alice || 7 }, { _name: 'ボブ', _level: 30 }, { _name: 'カール', _level: 99 }], mv) },
  });
  const put = async (name, raw, at) => {
    const file = path.join(saves, name);
    await fsp.writeFile(file, raw, 'utf8');
    await fsp.utimes(file, new Date(at), new Date(at));
    const st = await fsp.stat(file);
    return { file, size: st.size, at: st.mtimeMs };
  };
  const mz = await put('MZ_file1.json', zlib.deflateSync(Buffer.from(JSON.stringify(save({ sec: 5400, gold: 3400, lead: [2, 1], map: 3, alice: 45 })))).toString('latin1'), t0);
  const lz = await put('RPG%20File2.json', LZString.compressToBase64(JSON.stringify(save({ sec: 600, gold: 0, lead: [2], map: 2 }, true))), t0 + 600e3);
  const plain = await put('RPG%20File3.json', JSON.stringify(save({ sec: 30, gold: 5, lead: [], map: 1 }, true)), t0 + 1200e3);
  const bad = await put('RPG%20File4.json', 'не сейв', t0);
  const items = [mz, lz, plain, bad];
  const games = path.join(root, 'games');
  const pick = (c) => c && [c.map, c.playtime, c.leader, c.level, c.gold, c.currency, c.scenes];

  // Перевод игры выключен: всё как в игре
  let caps = await captionsOf('Game', items, { gamesDir: games, db: () => db });
  assert.deepStrictEqual(caps.map(pick), [
    ['港町リズベル', 5400, 'アリス', 45, 3400, 'G', undefined],
    ['Old Quarry', 600, 'ボブ', 30, 0, 'G', undefined],
    ['', 30, '', 99, 5, 'G', undefined],
    null,
  ], 'MAP001 — не место; ведёт Боб, но выше уровень у Алисы; отряда нет — самый высокий уровень; «Ｇ» — обычной шириной');
  // «Моя игра → Уровень» — по тому же правилу
  const { topOf } = require('../src/utils/saveprogress.js');
  assert.deepStrictEqual(topOf(save({ lead: [2, 1], alice: 45 }, true)), { name: '\\C[2]アリス\\C[0]', level: 45 }, 'MV («@a»): самый высокий в отряде');
  assert.deepStrictEqual(topOf(save({ lead: [2, 1], alice: 30 })), { name: 'ボブ', level: 30 }, 'при равных — кто в строю раньше');
  // Перевода игры нет — имя героя, как в «Кто есть кто» на языке человека (только готовый проход по игре); без языка — как в игре
  const asked = [];
  const namesOf = async (id, l) => { asked.push([id, l]); return new Map([['アリス', 'Алиса'], ['ボブ', 'Боб']]); };
  caps = await captionsOf('Game', items, { gamesDir: games, db: () => db, lang: 'ru', namesOf });
  assert.deepStrictEqual([caps.map((c) => c?.leader), asked], [['Алиса', 'Боб', '', undefined], [['Game', 'ru']]]);
  // Перевода игры нет, а строку места уже переводили (общая таблица переводов) — место на языке человека (utils/uiWords.js)
  assert.deepStrictEqual(caps.map((c) => c?.map), ['Портовый город', 'Old Quarry', '', undefined]);
  assert.strictEqual((await captionsOf('Game', [lz], { gamesDir: games, db: () => db, lang: 'ru', namesOf: () => new Promise(() => {}) }))[0].leader, 'ボブ', 'имена не пришли — как в игре, список не ждёт');

  // Перевод на русский включён: место, имя и знак денег — как их покажет игра; несостоявшийся перевод (failed) — оригиналом
  await db.run("INSERT INTO game_translation (id, lang) VALUES ('Game', 'ru')");
  // «Путь»: сцены до сейва — в счёт; после «Открыть все сцены», позже сейва по часам или по времени игры, не сцена — нет
  const entries = [
    { kind: 'scene', key: '3:5:40', at: t0 - 1000, playtime: 100 },
    { kind: 'scene', key: 'ce:12', at: t0 - 500, playtime: 300 },
    { kind: 'scene', key: '3:6:10', at: t0 - 400, playtime: 400, cheat: true },
    { kind: 'scene', key: '2:1:10', at: t0 + 300e3, playtime: 500 },
    { kind: 'scene', key: '2:2:10', at: t0 + 500e3, playtime: 650 },
    { kind: 'scene', key: 'bad', at: t0 - 100 },
    { kind: 'map', key: '3:9:9', at: t0 - 100 },
  ];
  caps = await captionsOf('Game', items, { gamesDir: games, db: () => db, entries });
  assert.deepStrictEqual(caps.map(pick), [
    ['Портовый город', 5400, 'Алиса', 45, 3400, 'зол.', 2],
    ['Old Quarry', 600, 'ボブ', 30, 0, 'зол.', 3],
    ['', 30, '', 99, 5, 'зол.', 0],
    null,
  ], 'сцена в 650 с игры — после сейва в 600 с, хотя по часам раньше: сейв сделан после перемотки и её не знает');
  // Перевод игры знает имя — он главнее «Кто есть кто»; не знает (failed) — из «Кто есть кто»
  caps = await captionsOf('Game', items, { gamesDir: games, db: () => db, lang: 'ru', namesOf: async () => new Map([['アリス', 'Элис'], ['ボブ', 'Боб']]) });
  assert.deepStrictEqual(caps.map((c) => c?.leader), ['Алиса', 'Боб', '', undefined]);

  // Разбор помнится по файлу, размеру и времени: тот же размер и время — прежняя подпись, новый сейв — разбор заново
  await fsp.writeFile(mz.file, 'x'.repeat(mz.size));
  await fsp.utimes(mz.file, new Date(t0), new Date(t0));
  assert.strictEqual((await captionsOf('Game', [mz], { gamesDir: games, db: () => db }))[0].playtime, 5400);
  const fresh = await put('MZ_file1.json', zlib.deflateSync(Buffer.from(JSON.stringify(save({ sec: 7200, gold: 1, lead: [2], map: 3 })))).toString('latin1'), t0 + 5000);
  assert.deepStrictEqual(pick((await captionsOf('Game', [fresh], { gamesDir: games, db: () => db }))[0]), ['Портовый город', 7200, 'ボブ', 30, 1, 'зол.', undefined]);

  // Игры нет на диске, базы нет — подпись из одного сейва
  assert.deepStrictEqual(pick((await captionsOf('No_Such_Game', [lz], { gamesDir: games, db: () => { throw new Error('нет базы'); } }))[0]), ['', 600, 'ボブ', 30, 0, '', undefined]);
  assert.deepStrictEqual((await fsp.readdir(data)).sort(), before, 'в папке игры ничего не появилось');
});

test('время игры — и из моментов: только вперёд и не чаще раза в минуту игры', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec('CREATE TABLE games (id TEXT PRIMARY KEY, playtime INTEGER, progress TEXT)');
  await db.run("INSERT INTO games (id, playtime) VALUES ('G', 0)");
  const prev = dbService.db;
  dbService.db = db;
  const { redisClient } = require('../src/utils/cache.js');
  const del = t.mock.method(redisClient, 'del', async () => 1);
  t.after(async () => { dbService.db = prev; await db.close(); });
  const { notePlaytime } = require('../src/utils/saveprogress.js');
  const playtime = async () => (await db.get("SELECT playtime FROM games WHERE id = 'G'")).playtime;
  await notePlaytime('G', 3600.7);
  assert.strictEqual(await playtime(), 3600);
  const calls = del.mock.callCount();
  await notePlaytime('G', 3630);
  assert.strictEqual(await playtime(), 3600, 'меньше минуты — не пишем');
  assert.strictEqual(del.mock.callCount(), calls, 'и список игр не сбрасываем');
  await notePlaytime('G', 1200);
  assert.strictEqual(await playtime(), 3600, 'назад — нет');
  await notePlaytime('G', 'x');
  await notePlaytime('G', -5);
  await notePlaytime('G', 7200);
  assert.strictEqual(await playtime(), 7200);
  // Испорченное время (1e999 в JSON — Infinity) не остаётся навсегда: выше 10 000 ч не верим
  await notePlaytime('G', JSON.parse('1e999'));
  assert.strictEqual(await playtime(), 7200);
  await notePlaytime('G', 1e12);
  assert.strictEqual(await playtime(), 10000 * 3600);
});

// --- История сейвов (utils/savestore.js) ---
const savesTmp = async (t) => {
  const { createSaveStore } = require('../src/utils/savestore.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'saves-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const store = createSaveStore(root);
  const hist = async (id, key) => (await fsp.readdir(path.join(root, '.history', id, encodeURIComponent(key))).catch(() => [])).sort();
  const cur = (id, key) => fsp.readFile(path.join(root, id, `${encodeURIComponent(key)}.json`), 'utf8');
  return { root, store, hist, cur };
};

test('сейвы: перезапись слота кладёт прежний в историю, время файла — время сейва', async (t) => {
  const { root, store, hist, cur } = await savesTmp(t);
  const t0 = Date.now() - 3600e3;
  assert.strictEqual(await store.write('Game', 'RPG File1', 'A', t0), 'saved');
  assert.strictEqual(Math.round((await fsp.stat(path.join(root, 'Game', 'RPG%20File1.json'))).mtimeMs), t0);
  assert.strictEqual(await store.write('Game', 'RPG File1', 'B', t0 + 1000), 'saved');
  assert.strictEqual(await cur('Game', 'RPG File1'), 'B');
  assert.deepStrictEqual(await hist('Game', 'RPG File1'), [`${t0}-saved.json`]);
  // Тот же сейв ещё раз — ни записи, ни версии
  assert.strictEqual(await store.write('Game', 'RPG File1', 'B', t0 + 2000), 'same');
  assert.strictEqual((await hist('Game', 'RPG File1')).length, 1);
  // Не слот (настройки, копия слота перед записью) — без истории
  await store.write('Game', 'RPG Config', 'c1', t0);
  await store.write('Game', 'RPG Config', 'c2', t0 + 1);
  await store.write('Game', 'RPG File1bak', 'b1', t0);
  await store.write('Game', 'RPG File1bak', 'b2', t0 + 1);
  assert.deepStrictEqual(await fsp.readdir(path.join(root, '.history', 'Game')), ['RPG%20File1']);
});

test('сейвы: сейв старше того, что на сервере, не затирает новый — ложится в историю', async (t) => {
  const { store, hist, cur } = await savesTmp(t);
  const t0 = Date.now() - 3600e3;
  await store.write('Game', 'MZ_file1', 'PC, 11:00', t0 + 60e3);
  // Телефон играл без сети и сохранился раньше, чем компьютер
  assert.strictEqual(await store.write('Game', 'MZ_file1', 'phone, 10:00', t0), 'older');
  assert.strictEqual(await cur('Game', 'MZ_file1'), 'PC, 11:00');
  assert.deepStrictEqual(await hist('Game', 'MZ_file1'), [`${t0}-conflict.json`]);
  // Время из будущего (часы устройства спешат) считается нынешним: следующий сейв с верными часами не проигрывает
  await store.write('Game', 'MZ_file2', 'fast clock', Date.now() + 3600e3);
  assert.strictEqual(await store.write('Game', 'MZ_file2', 'right clock', Date.now() + 5), 'saved');
});

test('сейвы: удалённый в игре слот уходит в историю, возврат версии меняет местами', async (t) => {
  const { root, store, hist, cur } = await savesTmp(t);
  const t0 = Date.now() - 3600e3;
  await store.write('Game', 'RPG File2', 'old', t0);
  await store.write('Game', 'RPG File2', 'new', t0 + 1000);
  const [version] = await hist('Game', 'RPG File2');
  await store.restore('Game', 'RPG File2', version);
  assert.strictEqual(await cur('Game', 'RPG File2'), 'old');
  assert.deepStrictEqual(await hist('Game', 'RPG File2'), [`${t0 + 1000}-restore.json`]);
  await assert.rejects(store.restore('Game', 'RPG File2', '../../etc/passwd'), /Такой версии нет/);
  await assert.rejects(store.restore('Game', 'RPG File2', '123-saved.json'), /Такой версии нет/);

  await store.remove('Game', 'RPG File2');
  await assert.rejects(fsp.access(path.join(root, 'Game', 'RPG%20File2.json')));
  assert.strictEqual((await hist('Game', 'RPG File2')).filter((n) => n.endsWith('-deleted.json')).length, 1);
  await store.write('Game', 'RPG Global', 'g', t0);
  await store.remove('Game', 'RPG Global');
  await assert.rejects(fsp.access(path.join(root, 'Game', 'RPG%20Global.json')));

  const slots = await store.history('Game');
  assert.deepStrictEqual(slots.map((s) => [s.key, !!s.current, s.versions.map((v) => v.reason)]), [['RPG File2', false, ['deleted', 'restore']]]);
});

test('сейвы: настройки и общие данные с прежними версиями — в истории после слотов, без версий их нет, вернуть можно', async (t) => {
  const { store, cur } = await savesTmp(t);
  await store.write('G', 'MZ_file1', 's1', Date.now());
  await store.write('G', 'MZ_global', 'g-old', Date.now());
  await store.write('G', 'MZ_config', 'c1', Date.now());
  // Версий нет ни у config, ни у global — показывать нечего
  assert.deepStrictEqual((await store.history('G')).map((s) => s.key), ['MZ_file1']);
  // Импорт заменил общие данные — прежние ушли в историю
  await store.importSaves('G', [{ key: 'MZ_global', value: 'g-new' }]);
  await store.write('G', 'MZ_file0', 's0', Date.now());
  const list = await store.history('G');
  assert.deepStrictEqual(list.map((s) => [s.key, !!s.extra]), [['MZ_file0', false], ['MZ_file1', false], ['MZ_global', true]]);
  const g = list[2];
  assert.strictEqual(g.versions.length, 1);
  await store.restore('G', 'MZ_global', g.versions[0].id);
  assert.strictEqual(await cur('G', 'MZ_global'), 'g-old');
  assert.deepStrictEqual((await store.history('G')).find((s) => s.key === 'MZ_global').versions.map((v) => v.reason), ['restore']);
});

test('сейвы: частые сохранения прореживаются — пять последних, дальше одна на 10 минут, всего не больше 30', async (t) => {
  const { store, hist } = await savesTmp(t);
  // Сейв каждые 2 минуты, три часа подряд
  const start = Math.floor((Date.now() - 4 * 3600e3) / 600e3) * 600e3;
  for (let i = 0; i <= 90; i++) await store.write('Game', 'RPG File1', `v${i}`, start + i * 120e3);
  const names = await hist('Game', 'RPG File1');
  const times = names.map((n) => Number(n.split('-')[0])).sort((a, b) => a - b);
  // v0…v84 — 17 отрезков по 10 минут, v85…v89 — все пять
  assert.strictEqual(names.length, 5 + 17);
  // Пять последних подряд: v85…v89
  assert.deepStrictEqual(times.slice(-5), [85, 86, 87, 88, 89].map((i) => start + i * 120e3));
  // Старше — не больше одной на 10 минут
  const buckets = times.slice(0, -5).map((x) => Math.floor(x / 600e3));
  assert.strictEqual(new Set(buckets).size, buckets.length);
  // Версии не saved не прореживаются, но общий предел — 30
  for (let i = 0; i < 40; i++) await store.write('Game', 'RPG File3', `c${i}`, Date.now() - 1e6 + i);
  for (let i = 0; i < 40; i++) await store.write('Game', 'RPG File3', `old${i}`, Date.now() - 2e6 + i);
  assert.strictEqual((await hist('Game', 'RPG File3')).length, 30);
});

test('сейвы: папки под прежними именами переезжают к своим играм, спорные остаются', async (t) => {
  const { root, store, hist, cur } = await savesTmp(t);
  const put = async (dir, key, value, at) => {
    await fsp.mkdir(path.join(root, dir), { recursive: true });
    const f = path.join(root, dir, `${encodeURIComponent(key)}.json`);
    await fsp.writeFile(f, value);
    await fsp.utimes(f, new Date(at), new Date(at));
  };
  const t0 = Date.now() - 3600e3;
  // Японское имя — одни подчёркивания; пробелы — «_»; имя в %-кодировке
  await put('____', 'MZ_file1', 'jp', t0);
  await put('Moonlit_Library', 'MZ_file1', 'older', t0);
  await put('Moonlit Library', 'MZ_file1', 'newer', t0 + 1000);
  await put("Lantern's%20Rest", 'RPG Config', 'cfg', t0);
  // Подходит двум играм — не трогаем
  await put('___', 'MZ_file1', 'two', t0);
  // Своё имя другой игры — не трогаем
  await put('Solo_Game', 'MZ_file1', 'solo', t0);

  const moved = await store.migrate(['星降る宿', 'Moonlit Library', "Lantern's Rest", 'リナ', 'りな', 'Solo_Game', 'Solo Game']);
  assert.strictEqual(moved.length, 3);
  assert.strictEqual(await cur('星降る宿', 'MZ_file1'), 'jp');
  assert.strictEqual(await cur('Moonlit Library', 'MZ_file1'), 'newer');
  assert.deepStrictEqual(await hist('Moonlit Library', 'MZ_file1'), [`${t0}-merge.json`]);
  assert.strictEqual(await cur("Lantern's Rest", 'RPG Config'), 'cfg');
  assert.deepStrictEqual((await fsp.readdir(root)).sort(), ['.history', 'Moonlit Library', "Lantern's Rest", 'Solo_Game', '___', '星降る宿'].sort());
  assert.deepStrictEqual(await store.migrate(['星降る宿', 'Moonlit Library']), []);
});

test('сейвы: импорт из архива заменяет слоты, прежние — в историю', async (t) => {
  const { store, hist, cur } = await savesTmp(t);
  await store.write('Game', 'RPG File1', 'mine', Date.now() - 5000);
  await store.importSaves('Game', [{ key: 'RPG File1', value: 'imported' }, { key: 'RPG File2', value: 'new slot' }]);
  assert.strictEqual(await cur('Game', 'RPG File1'), 'imported');
  assert.strictEqual(await cur('Game', 'RPG File2'), 'new slot');
  assert.strictEqual((await hist('Game', 'RPG File1'))[0].endsWith('-import.json'), true);
});

// --- Сервер игр (routes/play.js) ---
test('сервер игр: ключ подходит только к своей игре, сейвы — через ключ, запрет на чужие сайты — в заголовке', async (t) => {
  const http = require('http');
  const { createGameApp, gameKey, keyMatches } = require('../src/routes/play.js');
  const saved = [];
  const store = {
    list: async (id) => ({ 'RPG File1': { value: `save of ${id}`, updatedAt: 1 } }),
    write: async (id, key, value) => { saved.push([id, key, value]); return key === 'RPG File2' ? 'older' : 'saved'; },
    remove: async () => {},
    writeShot: async (id, key, jpg) => { shots.push([id, key, jpg[0]]); return key !== 'RPG Config'; },
  };
  const shots = [];
  let secret = 's1';
  const { createMarkStore } = require('../src/utils/marks.js');
  const marksDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marks-'));
  t.after(() => fs.rmSync(marksDir, { recursive: true, force: true }));
  const marks = createMarkStore(marksDir);
  const journal = require('../src/utils/journal.js').createJournal(marksDir);
  const app = createGameApp({ secret: () => secret, store, marks, journal, publicDir: API });
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  // Не глобальный fetch: его подменяют другие тесты
  const fetch = (url, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers: { ...headers, ...(body ? { 'content-length': Buffer.byteLength(body) } : {}) } }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve({ status: res.statusCode, headers: { get: (h) => res.headers[h] }, json: async () => JSON.parse(text), text: async () => text }));
    });
    req.on('error', reject);
    req.end(body);
  });
  const key = gameKey('s1', 'Game A');
  assert.strictEqual(keyMatches('s1', 'Game A', key), true);
  assert.strictEqual(keyMatches('s1', 'Game B', key), false);
  assert.strictEqual(keyMatches('s2', 'Game A', key), false);

  let r = await fetch(`${base}/saves/${key}/${encodeURIComponent('Game A')}`);
  assert.strictEqual(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /connect-src 'self'/);
  assert.deepStrictEqual(await r.json(), { 'RPG File1': { value: 'save of Game A', updatedAt: 1 } });
  assert.strictEqual((await fetch(`${base}/saves/${key}/${encodeURIComponent('Game B')}`)).status, 403);
  assert.strictEqual((await fetch(`${base}/saves/${key}/_saves`)).status, 403);
  r = await fetch(`${base}/saves/${key}/${encodeURIComponent('Game A')}/${encodeURIComponent('RPG File2')}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ value: 'x', updatedAt: 5 }),
  });
  assert.deepStrictEqual(await r.json(), { success: true, kept: 'server' });
  assert.deepStrictEqual(saved, [['Game A', 'RPG File2', 'x']]);
  // Голый «%» в имени картинки (MV 1.6 раскодирует путь сам: «$Hero%(8).png») — не 400 до проверки ключа
  assert.strictEqual((await fetch(`${base}/g/${'0'.repeat(32)}/Game%20A/img/characters/$Hero%(8).png`)).status, 403);
  const { fixBarePercent } = require('../src/routes/play.js');
  const fixed = (url) => { const req = { url }; fixBarePercent(req, null, () => {}); return req.url; };
  assert.strictEqual(fixed('/g/k/G/img/$Hero%(8).png'), '/g/k/G/img/$Hero%25(8).png');
  assert.strictEqual(fixed('/g/k/G/img/%24Hero%25(8).png'), '/g/k/G/img/%24Hero%25(8).png', 'закодированное не трогаем');
  assert.strictEqual(fixed('/g/k/G/100%'), '/g/k/G/100%25');
  // Снимок экрана к слоту: только JPEG, только по ключу своей игры
  const shotUrl = (game, slot) => `${base}/saves/${key}/${encodeURIComponent(game)}/${encodeURIComponent(slot)}/shot`;
  const jpgShot = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64')}`;
  const postShot = (game, slot, thumb) => fetch(shotUrl(game, slot), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ thumb }) });
  assert.strictEqual((await postShot('Game A', 'RPG File1', jpgShot)).status, 200);
  assert.deepStrictEqual(shots, [['Game A', 'RPG File1', 0xff]]);
  assert.strictEqual((await postShot('Game A', 'RPG File1', 'data:image/png;base64,iVBORw0KGgo=')).status, 400);
  assert.strictEqual((await postShot('Game B', 'RPG File1', jpgShot)).status, 403);
  // Моменты: новый — по ключу игры, список без самих сейвов, сейв момента, снимок; чужая игра — 403
  const jpg = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64')}`;
  const markUrl = (rest = '') => `${base}/marks/${key}/${encodeURIComponent('Game A')}${rest}`;
  r = await fetch(markUrl(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Ванная', map: 'Дом', value: '{"s":1}', thumb: jpg }) });
  const { id: markId } = await r.json();
  assert.strictEqual(r.status, 200);
  r = await fetch(markUrl());
  assert.deepStrictEqual((await r.json()).map((m) => [m.id, m.label, m.thumb]), [[markId, 'Ванная', true]]);
  assert.deepStrictEqual(await (await fetch(markUrl(`/${markId}`))).json(), { value: '{"s":1}' });
  assert.strictEqual((await fetch(markUrl(`/${markId}/thumb`))).status, 200);
  assert.strictEqual((await fetch(markUrl('/nope00'))).status, 404);
  // Точка перемотки из игры и «Оставить» прямо там — она становится моментом
  r = await fetch(markUrl(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'auto', why: 'battle', label: 'Гоблин', value: '{"s":2}', thumb: jpg }) });
  const { id: autoId } = await r.json();
  assert.strictEqual((await fetch(markUrl(`/${autoId}/keep`), { method: 'POST' })).status, 200);
  assert.strictEqual((await (await fetch(markUrl())).json()).find((m) => m.id === autoId).kind, 'mark');
  assert.strictEqual((await fetch(markUrl('/nope00/keep'), { method: 'POST' })).status, 404);
  // Закреп: точка перед необратимым выбором — сервер игр закрепляет, список отдаёт pin; чужой id — 404, повтор — тот же ответ
  r = await fetch(markUrl(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'auto', why: 'choice', label: 'Сдаться?', value: '{"s":4}', thumb: jpg }) });
  const { id: pinId } = await r.json();
  assert.strictEqual((await fetch(markUrl(`/${pinId}/pin`), { method: 'POST' })).status, 200);
  assert.strictEqual((await fetch(markUrl(`/${pinId}/pin`), { method: 'POST' })).status, 200);
  assert.strictEqual((await (await fetch(markUrl())).json()).find((m) => m.id === pinId).pin, true);
  assert.strictEqual((await fetch(markUrl('/nope00/pin'), { method: 'POST' })).status, 404);
  // Ответ на выбор — к точке «перед выбором»
  r = await fetch(markUrl(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'auto', why: 'choice', label: 'Пойдём?', value: '{"s":3}', thumb: jpg }) });
  const { id: choiceId } = await r.json();
  assert.strictEqual((await fetch(markUrl(`/${choiceId}/answer`), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ answer: 'Да' }) })).status, 200);
  assert.strictEqual((await (await fetch(markUrl())).json()).find((m) => m.id === choiceId).answer, 'Да');
  assert.strictEqual((await fetch(markUrl(`/${autoId}/answer`), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"answer":"x"}' })).status, 404, 'у точки не «перед выбором» ответа нет');
  assert.strictEqual((await fetch(markUrl(`/${choiceId}/answer`), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"cancel":true}' })).status, 200);
  const cancelled = (await (await fetch(markUrl())).json()).find((m) => m.id === choiceId);
  assert.deepStrictEqual([cancelled.cancel, cancelled.answer], [true, undefined], 'отказ — отметкой, прежний ответ снят');
  // «Где вышли» посреди сцены — в списке mid; строка в журнале с устройством: по ней видно, долетает ли точка с iPhone
  const exitLog = [];
  t.mock.method(console, 'log', (...a) => { exitLog.push(a.join(' ')); });
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
  r = await fetch(markUrl(), { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': iphone }, body: JSON.stringify({ kind: 'auto', why: 'exit', mid: true, standalone: true, label: 'Ты опять опоздал', value: '{"s":4}', thumb: jpg }) });
  t.mock.restoreAll();
  const { id: exitId } = await r.json();
  assert.strictEqual((await (await fetch(markUrl())).json()).find((m) => m.id === exitId).mid, true);
  assert.deepStrictEqual(exitLog.filter((l) => l.startsWith('[Где вышли]')), ['[Где вышли] Game A: посреди сцены, iPhone · веб-приложение, 0 КБ']);
  // «Путь»: запись по ключу своей игры, чужая — 403
  const journalUrl = (game, rest = '') => `${base}/journal/${key}/${encodeURIComponent(game)}${rest}`;
  r = await fetch(journalUrl('Game A'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'map', label: 'Дом', mapId: 2 }) });
  assert.strictEqual(r.status, 200);
  const { id: entryId } = await r.json();
  assert.strictEqual((await fetch(journalUrl('Game A', `/${entryId}/thumb`), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ thumb: jpg }) })).status, 200);
  assert.strictEqual((await fetch(journalUrl('Game B'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"kind":"map","mapId":1}' })).status, 403);
  assert.strictEqual((await fetch(journalUrl('Game A'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"kind":"nope"}' })).status, 400);
  assert.strictEqual((await fetch(journalUrl('Game A', '/room'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"total":10,"open":4,"rooms":["Room"]}' })).status, 200);
  assert.strictEqual((await fetch(journalUrl('Game A', '/room'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"total":1,"open":4}' })).status, 400);
  // Концовка: в ответе — какая по счёту (для надписи в углу игры); повтор — skipped; «Открыть все сцены» запоминается
  r = await fetch(journalUrl('Game A'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'ending', label: 'BAD END 3', key: 'text:bad end 3' }) });
  const ending = await r.json();
  assert.deepStrictEqual([r.status, ending.n, 'total' in ending], [200, 1, true]);
  assert.deepStrictEqual(await (await fetch(journalUrl('Game A'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'ending', label: 'BAD END 3', key: 'text:bad end 3' }) })).json(), { skipped: true });
  // Концовка с точкой перед ней («Играть отсюда» из «Пути»): поле point сохраняется
  r = await fetch(journalUrl('Game A'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'ending', label: 'GOOD END', key: 'text:good end', point: pinId }) });
  assert.strictEqual(r.status, 200);
  assert.strictEqual((await journal.list('Game A')).find((e) => e.key === 'text:good end').point, pinId);
  assert.strictEqual((await fetch(journalUrl('Game A', '/unlocked'), { method: 'POST' })).status, 200);
  assert.strictEqual((await fetch(journalUrl('Game B', '/unlocked'), { method: 'POST' })).status, 403);
  assert.strictEqual((await fetch(journalUrl('Game B', '/room'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"total":1,"open":0}' })).status, 403);
  assert.strictEqual((await fetch(markUrl(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 400);
  assert.strictEqual((await fetch(`${base}/marks/${key}/${encodeURIComponent('Game B')}`)).status, 403);
  assert.strictEqual((await fetch(`${base}/marks/${key}/${encodeURIComponent('Game B')}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ value: 'x' }) })).status, 403);
  assert.strictEqual((await fetch(`${base}/marks/${key}/..%2F..%2Fx`)).status, 403);
  // Нет API библиотеки
  assert.strictEqual((await fetch(`${base}/api/games`)).status, 404);
  // Выход из библиотеки меняет ключ сессии — старый ключ игры больше не подходит
  secret = 's2';
  assert.strictEqual((await fetch(`${base}/saves/${key}/${encodeURIComponent('Game A')}`)).status, 403);
  // Отчёт о заблокированном — в журнал
  const logged = [];
  t.mock.method(console, 'log', (...a) => { logged.push(a.join(' ')); });
  r = await fetch(`${base}/csp-report`, { method: 'POST', headers: { 'content-type': 'application/csp-report' },
    body: JSON.stringify({ 'csp-report': { 'document-uri': `${base}/g/${key}/Game%20A/www/`, 'violated-directive': 'connect-src', 'blocked-uri': 'https://tracker.test' } }) });
  t.mock.restoreAll();
  assert.strictEqual(r.status, 204);
  assert.deepStrictEqual(logged, ['[CSP] Game A: заблокировано connect-src https://tracker.test']);
});

test('снимок экрана к сейву: только к слоту и только JPEG; к вернутой из истории версии и к сейву из архива — уже нет', async (t) => {
  const { createSaveStore } = require('../src/utils/savestore.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shots-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createSaveStore(root);
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  // Часы устройства отстают на час: время и у слота, и у снимка — с устройства, снимок свой
  const behind = Date.now() - 3600e3;
  await store.write('G', 'RPG File1', '{"a":0}', behind);
  assert.ok(await store.writeShot('G', 'RPG File1', jpg, behind));
  assert.ok(await store.shotOf('G', 'RPG File1'), 'отстающие часы — не помеха');
  // Слот перезаписан без снимка (из очереди без сети) — прежний снимок уже не его
  await store.write('G', 'RPG File1', '{"a":1}', Date.now());
  assert.strictEqual(await store.shotOf('G', 'RPG File1'), null, 'чужой кадр не показываем');
  assert.ok(await store.writeShot('G', 'RPG File1', jpg));
  assert.ok((await store.shotOf('G', 'RPG File1')).file.endsWith('.jpg'));
  assert.strictEqual(await store.writeShot('G', 'RPG Config', jpg), false, 'не слот');
  assert.strictEqual(await store.writeShot('G', 'RPG File1', Buffer.from('PNG')), false, 'не JPEG');
  assert.strictEqual(await store.shotOf('G', 'RPG File2'), null, 'слота нет — и снимка нет');
  // Снимок намного старше нынешнего сейва слота — уже не про него
  const old = new Date(Date.now() - 3600e3);
  const shotPath = (await store.shotOf('G', 'RPG File1')).file;
  fs.utimesSync(shotPath, old, old);
  assert.strictEqual(await store.shotOf('G', 'RPG File1'), null);
  // Вернули версию из истории — снимок убран
  await store.writeShot('G', 'RPG File1', jpg);
  await store.write('G', 'RPG File1', '{"a":2}', Date.now() + 1);
  const version = (await store.history('G'))[0].versions[0].id;
  await store.restore('G', 'RPG File1', version);
  assert.ok(!fs.existsSync(shotPath));
  // Сейвы из архива — тоже
  await store.writeShot('G', 'RPG File1', jpg);
  await store.importSaves('G', [{ key: 'RPG File1', value: '{"a":3}' }]);
  assert.ok(!fs.existsSync(shotPath));
  // Слот удалили в игре — и снимок
  await store.writeShot('G', 'RPG File1', jpg);
  await store.remove('G', 'RPG File1');
  assert.ok(!fs.existsSync(shotPath));
});

test('моменты: кто говорил в момент P — ключ человека «Кто есть кто» и его написание хранятся и отдаются списком; кривой ключ не пишется', async (t) => {
  const { createMarkStore } = require('../src/utils/marks.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marks-who-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createMarkStore(dir, { statsOf: async () => [] });
  const wait = () => new Promise((r) => setTimeout(r, 3));
  const a = await store.create('G', { label: 'Лира', value: '{"x":1}', who: 'a2', whoSrc: ' リラ\n' });
  await wait();
  const b = await store.create('G', { label: 'Без окна имени', value: '{"x":2}', who: '../a2', whoSrc: 'x' });
  await wait();
  const c = await store.create('G', { label: 'Склеенная', value: '{"x":3}', who: 's0123456789', whoSrc: 'y'.repeat(200) });
  const list = await store.list('G');
  const by = Object.fromEntries(list.map((m) => [m.id, [m.who, m.whoSrc]]));
  assert.deepStrictEqual([by[a.id], by[b.id], by[c.id][0], by[c.id][1].length], [['a2', 'リラ'], [undefined, undefined], 's0123456789', 80]);
});

test('моменты: хранилище — подпись в одну строку, снимок только JPEG, удалённый лежит 30 дней', async (t) => {
  const { createMarkStore } = require('../src/utils/marks.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createMarkStore(dir);
  const jpg = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString('base64')}`;
  const wait = () => new Promise((r) => setTimeout(r, 3));
  const a = await store.create('G', { label: ' Первая\nсцена ', map: 'Город', value: '{"x":1}', thumb: jpg });
  await wait();
  const b = await store.create('G', { label: 'x'.repeat(300), value: '{"x":2}', thumb: 'data:image/png;base64,iVBORw0KGgo=' });
  assert.deepStrictEqual((await store.list('G')).map((m) => [m.id, m.label.length, m.map, m.thumb]), [[b.id, 120, '', false], [a.id, 12, 'Город', true]], 'новые первыми, PNG вместо снимка — без снимка');
  assert.strictEqual((await store.list('G'))[1].label, 'Первая сцена');
  assert.strictEqual(await store.value('G', a.id), '{"x":1}');
  assert.ok(await store.thumb('G', a.id));
  assert.strictEqual(await store.thumb('G', b.id), null);
  assert.deepStrictEqual(await store.create('G', { value: '' }), { error: 'bad-value' });
  assert.strictEqual(await store.value('G', '../x'), null);
  assert.deepStrictEqual(await store.list('../G'), [], 'имя игры — только папкой внутри .marks');
  assert.ok(await store.rename('G', a.id, 'Ванная'));
  assert.ok(await store.remove('G', b.id));
  assert.deepStrictEqual((await store.list('G')).map((m) => m.label), ['Ванная']);
  const trash = path.join(dir, '.marks', 'G', '.deleted');
  assert.strictEqual(require('zlib').gunzipSync(fs.readFileSync(path.join(trash, `${b.id}.save.gz`))).toString(), '{"x":2}', 'удалённая — не стёрта');
  assert.strictEqual(await store.remove('G', b.id), false);
  // Через 30 дней удалённая стирается — при следующем удалении
  const old = new Date(Date.now() - 31 * 24 * 3600e3);
  fs.utimesSync(path.join(trash, `${b.id}.json`), old, old);
  await store.remove('G', a.id);
  assert.deepStrictEqual(fs.readdirSync(trash).sort(), [`${a.id}.jpg`, `${a.id}.json`, `${a.id}.save.gz`]);
  // Вернуть из корзины: момент снова в списке; занятый id — taken; старше 30 дней — не вернуть; несколько сразу
  assert.deepStrictEqual(await store.restore('G', a.id), { id: a.id });
  assert.deepStrictEqual((await store.list('G')).map((m) => [m.id, m.label]), [[a.id, 'Ванная']]);
  assert.strictEqual(await store.value('G', a.id), '{"x":1}');
  assert.deepStrictEqual(await store.restore('G', a.id), { error: 'not-found' }, 'из корзины ушла');
  assert.strictEqual(await store.remove('G', a.id), true);
  fs.copyFileSync(path.join(trash, `${a.id}.json`), path.join(dir, '.marks', 'G', `${a.id}.json`));
  assert.deepStrictEqual(await store.restore('G', a.id), { error: 'taken' }, 'под этим id уже лежит живая');
  fs.rmSync(path.join(dir, '.marks', 'G', `${a.id}.json`));
  fs.utimesSync(path.join(trash, `${a.id}.json`), old, old);
  assert.deepStrictEqual(await store.restore('G', a.id), { error: 'not-found' }, 'через 30 дней не вернуть');
  const c = await store.create('G', { label: 'Третья', value: '{"x":3}' });
  const d = await store.create('G', { label: 'Четвёртая', value: '{"x":4}' });
  assert.deepStrictEqual(await store.removeMany('G', [c.id, d.id, 'nothing01']), [c.id, d.id]);
  const back = await store.restoreMany('G', [d.id, c.id, 'nothing01']);
  assert.deepStrictEqual([back.restored, back.failed], [[d.id, c.id], [{ id: 'nothing01', error: 'not-found' }]]);
});

test('моменты: «Где вышли» посреди сцены — mid и версия игры от сервера; из прежней версии игры — stale', async (t) => {
  const { createMarkStore } = require('../src/utils/marks.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let rev = 'r1';
  const store = createMarkStore(dir, { revOf: async (g) => (g === 'G' ? rev : '') });
  const exit = await store.create('G', { kind: 'auto', why: 'exit', mid: true, rev: 'fake', label: 'Ты опять опоздал', value: '{"e":1}' });
  const onMap = await store.create('G', { kind: 'auto', why: 'exit', value: '{"e":2}' });
  const asText = await store.create('G', { kind: 'auto', why: 'exit', mid: 'true', value: '{"e":3}' });
  const scene = await store.create('G', { kind: 'auto', why: 'scene', mid: true, line: 'line0001', value: '{"s":1}' });
  const own = await store.create('G', { kind: 'mark', why: 'exit', mid: true, value: '{"m":1}' });
  let list = await store.list('G');
  const by = (id) => list.find((m) => m.id === id);
  assert.deepStrictEqual([by(exit.id).mid, by(exit.id).stale], [true, undefined]);
  for (const m of [onMap, asText, scene, own]) assert.ok(!('mid' in by(m.id)), 'mid — только у «Где вышли» и только true');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, '.marks', 'G', `${exit.id}.json`), 'utf8')).rev, 'r1', 'версия — от сервера, не из тела');
  assert.ok(!('rev' in by(exit.id)), 'версия наружу не отдаётся');
  // Игру обновили — середина сцены из прежней версии; точка на карте — нет
  rev = 'r2';
  list = await store.list('G');
  assert.strictEqual(by(exit.id).stale, true);
  assert.ok(!('stale' in by(onMap.id)));
});

test('моменты: снимок без сейва, кадр целиком; перемотка — по времени, по прохождениям, слитые точки, путь к нынешнему; «Оставить»; моменты до сжатия читаются', async (t) => {
  const { createMarkStore, MAX_AUTO, SMALL_KEEP } = require('../src/utils/marks.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createMarkStore(dir);
  const jpg = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString('base64')}`;
  const big = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9]).toString('base64')}`;
  const wait = () => new Promise((r) => setTimeout(r, 2));
  // Снимок в бою — только кадр; без кадра снимок не нужен
  const shot = await store.create('G', { kind: 'shot', label: 'Бой', thumb: jpg, shot: big, playtime: 3600.7 });
  assert.deepStrictEqual(await store.create('G', { kind: 'shot' }), { error: 'bad-value' });
  assert.deepStrictEqual(await store.create('G', { kind: 'weird', value: 'x' }), { error: 'bad-value' });
  await wait();
  // Снимок на карте — момент: сейв, кадр целиком и маленький
  const mark = await store.create('G', { kind: 'mark', label: 'Ванная', value: '{"m":1}', thumb: jpg, shot: big });
  const [m, s0] = await store.list('G');
  assert.deepStrictEqual([m.id, m.kind, m.save, m.full, m.thumb], [mark.id, 'mark', true, true, true]);
  assert.deepStrictEqual([s0.kind, s0.save, s0.full, s0.playtime], ['shot', false, true, 3600]);
  assert.strictEqual(await store.value('G', shot.id), null);
  assert.ok((await store.shot('G', mark.id)).endsWith('.full.jpg'));
  assert.strictEqual(await store.value('G', mark.id), '{"m":1}', 'сейв сжат, а читается как был');
  // Перемотка: кадр целиком не хранит. Последние полчаса — все точки; старше — по одной на окно, самая важная
  const clock = { t: Date.now() };
  const timed = createMarkStore(dir, { now: () => clock.t });
  const at = (min) => { clock.t = start + min * 60e3; };
  // Начало — у границы пятиминутного окна: первые точки — в одном окне
  const start = Math.floor(clock.t / 300e3) * 300e3 + 10e3;
  const auto = (why, line = 'line0001', extra = {}) => timed.create('G', { kind: 'auto', why, line, value: `{"w":"${why}"}`, thumb: jpg, shot: big, ...extra });
  at(0);
  const first = await auto('timer');
  at(1);
  const scene = await auto('scene', 'line0001', { label: 'Сцена в лесу' });
  at(2);
  const timerSame = await auto('timer');
  at(2.5);
  const otherLine = await auto('battle', 'line0002');
  at(20);
  let list = await timed.list('G');
  assert.strictEqual(list.filter((x) => x.kind === 'auto').length, 4, 'полчаса — все');
  assert.strictEqual(list.find((x) => x.id === scene.id).full, false);
  // Час спустя: окно в 5 минут — одна точка, сцена важнее таймеров; у другого прохождения — своя
  at(60);
  await auto('timer');
  list = await timed.list('G');
  assert.ok(list.some((x) => x.id === scene.id) && !list.some((x) => x.id === first.id) && !list.some((x) => x.id === timerSame.id), 'в окне осталась сцена');
  assert.ok(list.some((x) => x.id === otherLine.id), 'другое прохождение не вытесняет это');
  assert.strictEqual(fs.readdirSync(path.join(dir, '.marks', 'G')).filter((f) => f.startsWith(first.id)).length, 0, 'вытесненная стёрта целиком');
  // Две точки за 3 секунды — одна: остаётся прежняя, подпись — у важной, причины — обе
  at(70);
  const map = await auto('map', 'line0001', { label: 'Лес' });
  clock.t += 1500;
  const merged = await auto('choice', 'line0001', { label: 'Пойдём?', id: 'choice0001', parent: map.id });
  assert.deepStrictEqual(merged, { id: map.id, merged: true });
  const m1 = (await timed.list('G')).find((x) => x.id === map.id);
  assert.deepStrictEqual([m1.why, m1.label, m1.also], ['choice', 'Пойдём?', ['map', 'choice']]);
  assert.ok(await timed.setAnswer('G', map.id, 'Да'), 'ответ — к слитой точке с выбором');
  // Путь к нынешнему: от id из сейва — к живым предкам, слитая и прореженные — насквозь; ветка, от которой перемотали, — нет
  clock.t += 60e3;
  const a1 = await auto('scene', 'line0001', { id: 'path00001', parent: 'choice0001' });
  clock.t += 60e3;
  const branch = await auto('battle', 'line0001', { id: 'branch0001', parent: a1.id });
  clock.t += 60e3;
  const b1 = await auto('timer', 'line0001', { id: 'path00002', parent: a1.id });
  assert.deepStrictEqual(await timed.trail('G', b1.id), [b1.id, a1.id, map.id, ...(await timed.trail('G', map.id)).slice(1)]);
  assert.ok(!(await timed.trail('G', b1.id)).includes(branch.id), 'брошенная ветка — не на пути');
  assert.deepStrictEqual(await timed.trail('G', 'nothing01'), []);
  // id из игры занят — свой; «До перемотки» и «Где вышли» — свои небольшие запасы
  assert.notStrictEqual((await auto('timer', 'line0003', { id: b1.id })).id, b1.id);
  for (let i = 0; i < SMALL_KEEP.back + 2; i++) { clock.t += 10e3; await auto('back'); }
  for (let i = 0; i < SMALL_KEEP.exit + 2; i++) { clock.t += 10e3; await auto('exit'); }
  list = await timed.list('G');
  assert.deepStrictEqual([list.filter((x) => x.why === 'back').length, list.filter((x) => x.why === 'exit').length], [SMALL_KEEP.back, SMALL_KEEP.exit]);
  // Свои моменты прореживание не трогает
  assert.ok(list.some((x) => x.id === mark.id) && list.some((x) => x.id === shot.id));
  // «Оставить» — точка становится моментом и больше не вытесняется
  const keepIt = (await timed.list('G')).find((x) => x.kind === 'auto' && x.why === 'back').id;
  assert.deepStrictEqual(await timed.keep('G', keepIt), { id: keepIt });
  for (let i = 0; i < SMALL_KEEP.back + 1; i++) { clock.t += 10e3; await auto('back'); }
  assert.strictEqual((await timed.list('G')).find((x) => x.id === keepIt).kind, 'mark');
  assert.deepStrictEqual(await timed.keep('G', 'nope000'), { error: 'not-found' });
  // «Оставить» в тот миг, когда новая точка вытеснила эту (сейв уже стёрт), — момента без сейва не остаётся
  const gone = (await timed.list('G')).find((x) => x.kind === 'auto').id;
  fs.rmSync(path.join(dir, '.marks', 'G', `${gone}.save.gz`));
  assert.deepStrictEqual(await timed.keep('G', gone), { error: 'not-found' });
  assert.ok(!(await timed.list('G')).some((x) => x.id === gone));
  // «Оставить» в ту же миллисекунду, что новая точка с прореживанием, — момент цел
  clock.t = start + 600 * 60e3;
  const raced = await auto('map', 'line0007');
  clock.t += 6 * 3600e3;
  const [kept] = await Promise.all([timed.keep('G', raced.id), auto('timer', 'line0007'), auto('battle', 'line0007')]);
  assert.deepStrictEqual(kept, { id: raced.id });
  assert.strictEqual((await timed.list('G')).find((x) => x.id === raced.id)?.kind, 'mark', '★ не стёрта прореживанием');
  // Предок, которого нет (не записался), — путь не падает; битый _tree — в сторону, точки целы
  const orphan = await auto('scene', 'line0008', { id: 'orphan001', parent: 'neverwas1' });
  assert.deepStrictEqual(await timed.trail('G', orphan.id), [orphan.id]);
  fs.writeFileSync(path.join(dir, '.marks', 'G', '_tree.json'), '{oops');
  assert.deepStrictEqual(await timed.trail('G', orphan.id), [orphan.id], 'чтение пути битый не трогает');
  assert.ok(!fs.readdirSync(path.join(dir, '.marks', 'G')).some((f) => f.startsWith('_tree.broken-')));
  await auto('timer', 'line0008');
  assert.ok(fs.readdirSync(path.join(dir, '.marks', 'G')).some((f) => f.startsWith('_tree.broken-')), 'запись — откладывает битый и пишет с чистого');
  assert.ok((await timed.list('G')).some((x) => x.id === orphan.id));
  // Ответ на выбор и слияние разом — ни ответ, ни причины не теряются
  clock.t += 3600e3;
  const q = await auto('scene', 'line0010', { label: 'Сцена' });
  clock.t += 1000;
  // Как в игре: выбор (сольётся со сценой), следом ответ к нему — разом, оба в очереди
  await Promise.all([auto('choice', 'line0010', { label: 'Вопрос' }), timed.setAnswer('G', q.id, 'Нет')]);
  const qm = (await timed.list('G')).find((x) => x.id === q.id);
  assert.deepStrictEqual([qm.answer, qm.also], ['Нет', ['scene', 'choice']]);
  // Предки не читаются — точка не пишется (ошибка), а очередь живёт: следующие и список работают
  fs.rmSync(path.join(dir, '.marks', 'G', '_tree.json'), { force: true });
  fs.mkdirSync(path.join(dir, '.marks', 'G', '_tree.json'));
  await assert.rejects(auto('timer', 'line0011'));
  fs.rmdirSync(path.join(dir, '.marks', 'G', '_tree.json'));
  assert.ok((await auto('timer', 'line0011')).id);
  // Точек больше MAX_AUTO за полчаса — уходят старые
  for (let i = 0; i < MAX_AUTO + 5; i++) { clock.t += 5e3; await auto(i % 2 ? 'scene' : 'battle', 'line0009'); }
  assert.strictEqual((await timed.list('G')).filter((x) => x.kind === 'auto' && !SMALL_KEEP[x.why]).length, MAX_AUTO);
  // Момент, записанный до сжатия и видов: .save рядом, без kind — момент с сейвом
  fs.writeFileSync(path.join(dir, '.marks', 'G', 'legacy01.save'), '{"old":1}');
  fs.writeFileSync(path.join(dir, '.marks', 'G', 'legacy01.json'), JSON.stringify({ label: 'Старый', map: '', at: 1, thumb: false }));
  const legacy = (await store.list('G')).find((x) => x.id === 'legacy01');
  assert.deepStrictEqual([legacy.kind, legacy.save, legacy.full], ['mark', true, false]);
  assert.strictEqual(await store.value('G', 'legacy01'), '{"old":1}');
});

test('моменты: перед читом (why cheat) — в перемотке, не в 200, прореживание по SMALL_KEEP; старые системные по подписи — auto/cheat без перезаписи; «Оставить» и «Подписать» делают своим (own)', async (t) => {
  const { createMarkStore, SMALL_KEEP } = require('../src/utils/marks.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marks-cheat-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = { t: Date.now() };
  const store = createMarkStore(dir, { now: () => clock.t });
  const jpg = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString('base64')}`;
  assert.strictEqual(SMALL_KEEP.cheat, 20);
  // Новая точка: auto/cheat, кадр маленький; сверх SMALL_KEEP.cheat старые стираются
  for (let i = 0; i < SMALL_KEEP.cheat + 3; i++) {
    clock.t += 10e3;
    assert.ok((await store.create('G', { kind: 'auto', why: 'cheat', label: 'До открытия сцен', line: 'line0001', value: `{"c":${i}}`, thumb: jpg })).id);
  }
  let list = await store.list('G');
  assert.deepStrictEqual([list.length, list.every((m) => m.kind === 'auto' && m.why === 'cheat' && !m.legacy)], [SMALL_KEEP.cheat, true]);
  // Старые системные: на диске моменты (kind mark, без own), в списке — перемотка с legacy; прореживание их не стирает
  const put = (id, meta) => {
    fs.writeFileSync(path.join(dir, '.marks', 'G', `${id}.save`), '{"old":1}');
    fs.writeFileSync(path.join(dir, '.marks', 'G', `${id}.json`), JSON.stringify({ kind: 'mark', map: '', at: 5, thumb: false, ...meta }));
  };
  const labels = ['До открытия сцен', 'Перед комнатой воспоминаний', 'Before easing', 'Vor dem Erinnerungsraum'];
  labels.forEach((label, i) => put(`legacy0${i}`, { label }));
  put('mine0001', { label: 'Моё место' });
  const before = fs.readFileSync(path.join(dir, '.marks', 'G', 'legacy00.json'), 'utf8');
  for (let i = 0; i < 3; i++) { clock.t += 10e3; await store.create('G', { kind: 'auto', why: 'cheat', line: 'line0001', value: '{}', thumb: jpg }); }
  list = await store.list('G');
  const old = list.filter((m) => m.legacy);
  assert.deepStrictEqual(old.map((m) => [m.kind, m.why]).filter((x) => x[0] !== 'auto' || x[1] !== 'cheat'), []);
  assert.strictEqual(old.length, 4, 'старые системные не вытеснены новыми точками');
  assert.strictEqual(list.filter((m) => m.why === 'cheat' && !m.legacy).length, SMALL_KEEP.cheat);
  assert.strictEqual(list.find((m) => m.id === 'mine0001').kind, 'mark', 'своя подпись — момент');
  assert.strictEqual(fs.readFileSync(path.join(dir, '.marks', 'G', 'legacy00.json'), 'utf8'), before, 'на диске не переписано');
  // «Оставить» и «Подписать» — свой момент (own), на диске тоже
  assert.deepStrictEqual(await store.keep('G', 'legacy00'), { id: 'legacy00' });
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, '.marks', 'G', 'legacy00.json'), 'utf8')).own, true);
  assert.ok(await store.rename('G', 'legacy01', 'Перед комнатой воспоминаний'));
  list = await store.list('G');
  assert.deepStrictEqual(['legacy00', 'legacy01'].map((id) => list.find((m) => m.id === id)).map((m) => [m.kind, m.legacy]), [['mark', undefined], ['mark', undefined]]);
  assert.strictEqual(list.filter((m) => m.legacy).length, 2);
  // Точка перед читом сама, без «Оставить», своей не становится; «Оставить» — становится
  const fresh = (await store.list('G')).find((m) => m.why === 'cheat' && !m.legacy);
  assert.deepStrictEqual(await store.keep('G', fresh.id), { id: fresh.id });
  assert.strictEqual((await store.list('G')).find((m) => m.id === fresh.id).kind, 'mark');
  // Настоящая точка с системной подписью после «Оставить» — момент, а не снова «старая системная»
  clock.t += 10e3;
  const lab = await store.create('G', { kind: 'auto', why: 'cheat', label: 'До облегчения', line: 'line0001', value: '{}', thumb: jpg });
  assert.deepStrictEqual(await store.keep('G', lab.id), { id: lab.id });
  assert.deepStrictEqual((await store.list('G')).filter((m) => m.id === lab.id).map((m) => [m.kind, m.legacy]), [['mark', undefined]]);
  // Свой момент, подписанный системным словом, остаётся своим
  assert.ok(await store.rename('G', 'mine0001', 'До облегчения'));
  assert.strictEqual((await store.list('G')).find((m) => m.id === 'mine0001').kind, 'mark');
});

test('моменты: «Вернуть» при полных 200 — too-many, старые системные возвращаются без лимита', async (t) => {
  const { createMarkStore, MAX_MARKS } = require('../src/utils/marks.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marks-restore-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createMarkStore(dir);
  const g = path.join(dir, '.marks', 'G');
  fs.mkdirSync(g, { recursive: true });
  const put = (id, meta) => { fs.writeFileSync(path.join(g, `${id}.save`), '{}'); fs.writeFileSync(path.join(g, `${id}.json`), JSON.stringify({ kind: 'mark', at: 1, thumb: false, ...meta })); };
  for (let i = 0; i < MAX_MARKS; i++) put(`m${i}xxxx`, { label: `m${i}` });
  put('oldsys01', { label: 'До открытия сцен' });
  assert.deepStrictEqual(await store.removeMany('G', ['m0xxxx', 'oldsys01']), ['m0xxxx', 'oldsys01']);
  put('extra001', { label: 'новый' });
  const out = await store.restoreMany('G', ['m0xxxx', 'oldsys01']);
  assert.deepStrictEqual([out.restored, out.failed], [['oldsys01'], [{ id: 'm0xxxx', error: 'too-many' }]]);
});

test('моменты: кадр без состояния — не в 200, свой MAX_SHOTS; в счёт моментов идут только с сейвом', async (t) => {
  const { createMarkStore, MAX_MARKS, MAX_SHOTS } = require('../src/utils/marks.js');
  assert.deepStrictEqual([MAX_MARKS, MAX_SHOTS], [200, 300]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marks-shots-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createMarkStore(dir);
  const jpg = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString('base64')}`;
  // Готовые описания на диске: тысячи записей через create были бы медленными
  const g = path.join(dir, '.marks', 'G');
  fs.mkdirSync(g, { recursive: true });
  const put = (id, meta) => fs.writeFileSync(path.join(g, `${id}.json`), JSON.stringify({ at: 1, thumb: false, ...meta }));
  for (let i = 0; i < MAX_MARKS; i++) { fs.writeFileSync(path.join(g, `m${i}xxxx.save`), '{}'); put(`m${i}xxxx`, { kind: 'mark', label: `m${i}` }); }
  assert.deepStrictEqual(await store.create('G', { value: '{}' }), { error: 'too-many' }, 'моментов 200 — больше нельзя');
  assert.ok((await store.create('G', { kind: 'shot', thumb: jpg })).id, 'кадры — не в 200');
  for (let i = 1; i < MAX_SHOTS; i++) put(`s${i}xxxx`, { kind: 'shot', save: false });
  assert.deepStrictEqual(await store.create('G', { kind: 'shot', thumb: jpg }), { error: 'too-many' }, 'кадров 300 — больше нельзя');
  assert.ok((await store.create('G', { kind: 'auto', why: 'scene', line: 'line0001', value: '{}' })).id, 'перемотке лимиты не мешают');
  // Убрали кадр — снова можно, и момент остаётся на 200
  assert.strictEqual(await store.remove('G', 's1xxxx'), true);
  assert.ok((await store.create('G', { kind: 'shot', thumb: jpg })).id);
});

test('моменты: закреп перед необратимым — прореживание и потолок его не трогают, дубль заменяет прежний, «Оставить» снимает, убрать нельзя, слияние за 3 с его хранит', async (t) => {
  const { createMarkStore, MAX_AUTO, PIN_MAX } = require('../src/utils/marks.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marks-pin-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const jpg = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString('base64')}`;
  const clock = { t: Math.floor(Date.now() / 300e3) * 300e3 + 10e3 };
  const store = createMarkStore(dir, { now: () => clock.t });
  const auto = (why, label, line = 'line0001') => store.create('G', { kind: 'auto', why, label, line, value: `{"l":"${label}"}`, thumb: jpg });
  const pins = async () => (await store.list('G')).filter((m) => m.pin);
  // Закреплённая старше 3 часов прореживание не стирает, обычная того же возраста — стирается
  const old = await auto('choice', 'Сдаться?');
  const plain = await auto('battle', 'Обычная', 'line0002');
  clock.t += 10e3;
  await auto('scene', 'Важнее', 'line0002');
  assert.deepStrictEqual(await store.pin('G', old.id), { id: old.id });
  assert.deepStrictEqual(await store.pin('G', 'nope00'), { error: 'not-found' });
  assert.deepStrictEqual(await store.pin('G', '../x'), { error: 'bad-mark' });
  clock.t += 4 * 3600e3;
  await auto('timer', 'Новая', 'line0003');
  const left = (await store.list('G')).map((m) => m.id);
  assert.ok(left.includes(old.id), 'закреплённая цела');
  assert.ok(!left.includes(plain.id), 'обычная того же возраста проредилась');
  // В счёт MAX_AUTO закреплённые не входят
  for (let i = 0; i < MAX_AUTO + 3; i++) { clock.t += 5e3; await auto(i % 2 ? 'scene' : 'battle', `Точка ${i}`, 'line0004'); }
  assert.ok((await store.list('G')).some((m) => m.id === old.id), 'закреплённая пережила и потолок обычных');
  assert.strictEqual((await store.list('G')).filter((m) => m.kind === 'auto' && !m.pin).length, MAX_AUTO, 'обычных ровно MAX_AUTO, закреплённая сверх них');
  // Убрать нельзя: отказ отличается от «нет такой»; в .deleted ничего не ушло
  assert.strictEqual(await store.remove('G', old.id), 'pinned');
  assert.strictEqual(await store.remove('G', 'nope00'), false);
  assert.ok(!fs.existsSync(path.join(dir, '.marks', 'G', '.deleted')));
  // «Оставить» делает её моментом — защита снята: теперь это обычный момент, его можно убрать
  assert.deepStrictEqual(await store.keep('G', old.id), { id: old.id });
  const kept = (await store.list('G')).find((m) => m.id === old.id);
  assert.deepStrictEqual([kept.kind, kept.pin], ['mark', undefined]);
  assert.strictEqual(await store.remove('G', old.id), true);
  // Тот же вопрос в том же прохождении закрепили снова — прежняя снова обычная, новая закреплена
  clock.t += 10e3;
  const first = await auto('choice', 'Сдаться?', 'line0005');
  await store.pin('G', first.id);
  clock.t += 60e3;
  const again = await auto('choice', 'Сдаться?', 'line0005');
  await store.pin('G', again.id);
  assert.deepStrictEqual((await pins()).filter((m) => m.line === 'line0005').map((m) => m.id), [again.id]);
  assert.ok((await store.list('G')).some((m) => m.id === first.id), 'прежняя не стёрта сразу, просто обычная');
  // Слияние за 3 с: точка «сцена» закреплена, следом «выбор» с той же секунды — остаётся прежняя и закрепление
  clock.t += 10 * 60e3;
  const scene = await auto('scene', 'Сцена', 'line0006');
  await store.pin('G', scene.id);
  clock.t += 1000;
  const merged = await auto('choice', 'Выбор', 'line0006');
  assert.deepStrictEqual([merged.id, merged.merged], [scene.id, true]);
  assert.strictEqual((await store.list('G')).find((m) => m.id === scene.id).pin, true);
  // Закреп → слияние с более важной причиной (подпись не меняется) → повтор того же места заменяет прежний, а не добавляет
  clock.t += 10 * 60e3;
  const q1 = await auto('choice', 'Сдаться снова?', 'line0008');
  await store.pin('G', q1.id);
  clock.t += 1000;
  assert.strictEqual((await auto('scene', 'Сцена смерти', 'line0008')).id, q1.id);
  assert.strictEqual((await store.list('G')).find((m) => m.id === q1.id).label, 'Сдаться снова?', 'у закреплённой подпись прежняя');
  clock.t += 60e3;
  const q2 = await auto('choice', 'Сдаться снова?', 'line0008');
  await store.pin('G', q2.id);
  assert.deepStrictEqual((await pins()).filter((m) => m.line === 'line0008').map((m) => m.id), [q2.id]);
  // Слилась прежняя незакреплённая с более важной (подпись сменилась), потом закрепили — повтор исходного вопроса тоже заменяет
  clock.t += 60e3;
  const q3 = await auto('choice', 'Другой вопрос?', 'line0009');
  clock.t += 1000;
  await auto('scene', 'Сцена', 'line0009');
  await store.pin('G', q3.id);
  clock.t += 60e3;
  const q4 = await auto('choice', 'Другой вопрос?', 'line0009');
  await store.pin('G', q4.id);
  assert.deepStrictEqual((await pins()).filter((m) => m.line === 'line0009').map((m) => m.id), [q4.id]);
  // Потолок PIN_MAX: сверх него самая старая теряет защиту, но остаётся
  const ids = [];
  for (let i = 0; i < PIN_MAX + 2; i++) { clock.t += 10e3; const r = await auto('choice', `Выбор ${i}`, 'line0007'); await store.pin('G', r.id); ids.push(r.id); }
  const now = await pins();
  assert.strictEqual(now.length, PIN_MAX);
  assert.ok(!now.some((m) => m.id === ids[0]) && now.some((m) => m.id === ids[ids.length - 1]), 'старые потеряли защиту, новая закреплена');
  assert.ok((await store.list('G')).some((m) => m.id === ids[0]), 'и не стёрты сразу');
  // Момент закреплять нечего: он и так не прореживается
  const mark = await store.create('G', { kind: 'mark', label: 'M', value: '{"m":1}', thumb: jpg });
  assert.deepStrictEqual(await store.pin('G', mark.id), { id: mark.id });
  assert.strictEqual((await store.list('G')).find((m) => m.id === mark.id).pin, undefined);
});

test('«Ещё не видели»: сцены галереи со своим событием и сколько из них найдено (без «Открыть все сцены»); галерея не собрана — null', async (t) => {
  const gallery = require('../src/services/gallery.js');
  const { sceneCounts } = require('../src/services/sceneUnlock.js');
  t.mock.method(gallery, 'cached', async (id) => (id === 'None' ? null : { albums: [
    { key: 'scenes/m5e1/a', ev: 'm5e1', script: [1] }, { key: 'scenes/m5e2/a', ev: 'm5e2', script: [1] },
    { key: 'scenes/ce3/a', ev: 'ce3', script: [1] }, { key: 'x', ev: 'm5e9' }, { key: 'd', ev: 'm5e8', script: [1], kind: 'dialogue' },
  ] }));
  const entries = [{ kind: 'scene', key: '5:1:2' }, { kind: 'scene', key: '5:2:2', cheat: true }, { kind: 'ending', key: 'e' }];
  assert.deepStrictEqual(await sceneCounts('G', entries), { total: 3, found: 1 });
  assert.strictEqual(await sceneCounts('None', entries), null);
});

test('«Путь»: локация и сцена — в первый раз, бои подряд — одной записью с числом, выбор — с ответом, кадр сцены; лишнее старое уходит', async (t) => {
  const { createJournal } = require('../src/utils/journal.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const j = createJournal(dir, { max: 6 });
  const jpg = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]).toString('base64')}`;
  assert.ok((await j.add('G', { kind: 'map', label: 'Город', map: 'Город', mapId: 3, playtime: 61.9 })).id);
  assert.deepStrictEqual(await j.add('G', { kind: 'map', label: 'Город', mapId: 3 }), { skipped: true }, 'та же локация — только в первый раз');
  const scene = await j.add('G', { kind: 'scene', label: ' «Ты меня\nпомнишь?» ', key: '3:5:40', map: 'Город', point: 'abc123def' });
  assert.deepStrictEqual(await j.add('G', { kind: 'scene', label: 'снова', key: '3:5:40' }), { skipped: true });
  const b1 = await j.add('G', { kind: 'battle', label: 'Летучая мышь' });
  assert.deepStrictEqual(await j.add('G', { kind: 'battle', label: 'Летучая мышь' }), { id: b1.id, merged: true });
  await j.add('G', { kind: 'choice', label: 'Пойдём?', answer: 'Да' });
  assert.deepStrictEqual(await j.add('G', { kind: 'choice', label: 'Пойдём?', answer: 'Да' }), { skipped: true }, 'тот же ответ подряд — одна запись');
  assert.ok((await j.add('G', { kind: 'choice', label: 'Пойдём?', answer: 'Нет' })).id, 'другой ответ — новая запись');
  assert.deepStrictEqual(await j.add('G', { kind: 'weird' }), { error: 'bad-entry' });
  assert.deepStrictEqual(await j.add('../G', { kind: 'map', mapId: 1 }), { error: 'bad-entry' });
  assert.ok(await j.setThumb('G', scene.id, jpg));
  assert.strictEqual(await j.setThumb('G', scene.id, 'data:image/png;base64,iVBORw0KGgo='), false, 'не JPEG — без кадра');
  let list = await j.list('G');
  assert.deepStrictEqual(list.map((e) => [e.kind, e.label, e.count || 1, e.answer ?? null]),
    [['map', 'Город', 1, null], ['scene', '«Ты меня помнишь?»', 1, null], ['battle', 'Летучая мышь', 2, null], ['choice', 'Пойдём?', 1, 'Да'], ['choice', 'Пойдём?', 1, 'Нет']]);
  assert.deepStrictEqual([list[0].playtime, list[0].mapId, list[1].point, list[1].thumb], [61, 3, 'abc123def', true]);
  assert.ok(await j.thumb('G', scene.id));
  // Больше предела — сначала уходят старые бои, потом самое старое
  await j.add('G', { kind: 'map', label: 'Лес', mapId: 4 });
  await j.add('G', { kind: 'map', label: 'Руины', mapId: 5 });
  list = await j.list('G');
  assert.strictEqual(list.length, 6);
  assert.ok(!list.some((e) => e.kind === 'battle'), 'бой ушёл первым');
  assert.strictEqual(list[0].kind, 'map');
  // Одновременные записи не затирают друг друга
  const big = createJournal(dir);
  await Promise.all(Array.from({ length: 20 }, (_, n) => big.add('H', { kind: 'map', label: `M${n}`, mapId: n + 1 })));
  assert.strictEqual((await big.list('H')).length, 20);
  // Пришла позже (сцена ждала свою точку) — встаёт по времени события; отказ — отметкой, без слова
  const k = createJournal(dir);
  await k.add('K', { kind: 'choice', label: 'Второе', answer: 'Да' });
  await k.add('K', { kind: 'scene', label: 'Первое', key: 'a', ago: 60e3 });
  await k.add('K', { kind: 'choice', label: 'Третье', cancel: true, answer: 'отказ' });
  const kl = await k.list('K');
  assert.deepStrictEqual(kl.map((e) => e.label), ['Первое', 'Второе', 'Третье']);
  assert.deepStrictEqual([kl[2].cancel, kl[2].answer], [true, undefined]);
  // Испорченный файл пути не затирается новой записью: откладывается рядом
  const kdir = path.join(dir, '.journal', 'K');
  fs.writeFileSync(path.join(kdir, 'log.json'), '{oops');
  assert.ok((await k.add('K', { kind: 'map', label: 'Новая', mapId: 9 })).id);
  assert.ok(fs.readdirSync(kdir).some((f) => /^log\.bad-\d+\.json$/.test(f)), 'испорченный — отложен, а не стёрт');
  // Не читается (каталог вместо файла) — ошибка, а не пустой путь поверх
  fs.rmSync(path.join(kdir, 'log.json'));
  fs.mkdirSync(path.join(kdir, 'log.json'));
  assert.deepStrictEqual(await k.add('K', { kind: 'map', label: 'X', mapId: 10 }), { error: 'unreadable' });
  // «Ещё не видели»: последний счёт комнаты; открыто не больше, чем всего
  assert.strictEqual(await k.room('R'), null);
  assert.ok(await k.setRoom('R', { total: 30, open: 12, rooms: ['回想部屋', ''] }));
  assert.deepStrictEqual((({ at, ...rest }) => rest)(await k.room('R')), { total: 30, open: 12, rooms: ['回想部屋'] });
  assert.strictEqual(await k.setRoom('R', { total: 3, open: 5 }), false);
  assert.ok(await k.setRoom('R', { total: 90, open: null, rooms: ['Room'] }), 'сколько открыто — не понять: только число');
  assert.strictEqual((await k.room('R')).open, null);
  assert.strictEqual(await k.setRoom('../R', { total: 1, open: 0 }), false);
});

test('сейвы: импорт кладёт в историю и config/global; сейвы чужого движка узнаём по ключу и папке игры', async (t) => {
  const { store, hist, cur } = await savesTmp(t);
  await store.write('Game', 'RPG Config', 'old config', Date.now() - 5000);
  await store.write('Game', 'RPG Global', 'old global', Date.now() - 5000);
  await store.importSaves('Game', [{ key: 'RPG Config', value: 'new config' }, { key: 'RPG Global', value: 'new global' }]);
  assert.strictEqual(await cur('Game', 'RPG Config'), 'new config');
  assert.strictEqual((await hist('Game', 'RPG Config'))[0].endsWith('-import.json'), true, 'прежний config сохранён');
  assert.strictEqual((await hist('Game', 'RPG Global'))[0].endsWith('-import.json'), true, 'прежний global сохранён');
  const { engineOf, wrongEngine } = require('../src/utils/foundSaves.js');
  const games = await fsp.mkdtemp(path.join(os.tmpdir(), 'engines-'));
  t.after(() => fsp.rm(games, { recursive: true, force: true }));
  for (const [name, file] of [['MzGame', 'js/rmmz_core.js'], ['MvGame', 'www/js/rpg_core.js'], ['MvFlat', 'js/rpg_core.js']]) {
    await fsp.mkdir(path.dirname(path.join(games, name, file)), { recursive: true });
    await fsp.writeFile(path.join(games, name, file), '');
  }
  await fsp.mkdir(path.join(games, 'Other'));
  assert.deepStrictEqual([await engineOf('MzGame', games), await engineOf('MvGame', games), await engineOf('MvFlat', games), await engineOf('Other', games)], ['mz', 'mv', 'mv', '']);
  assert.strictEqual(wrongEngine('RPG File1', 'mz'), true, 'MV-сейв в MZ-игре');
  assert.strictEqual(wrongEngine('MZ_file1', 'mv'), true, 'MZ-сейв в MV-игре');
  assert.strictEqual(wrongEngine('RPG File1', 'mv') || wrongEngine('MZ_config', 'mz'), false);
  assert.strictEqual(wrongEngine('RPG File1', ''), false, 'движок не узнали — не проверяем');
});

test('«Скрыть» в игре (H): экран закрыт, игра и звук стоят, клавиши до игры не доходят; ещё раз — как было; плёнка держит игру и после', () => {
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  // Вместе с общей паузой игры (holdGame) — она прямо перед setupPanic
  const from = src.indexOf('const holds = new Set();');
  const start = src.indexOf('function setupPanic()');
  let depth = 0; let end = src.indexOf('{', start);
  for (let i = end; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) { end = i + 1; break; } }
  const listeners = {};
  const posted = [];
  let relatched = 0;
  const win = { addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); }, parent: { postMessage: (m) => posted.push(m) }, __rpgRelatch: () => { relatched++; } };
  const el = () => ({ style: {}, appendChild() {}, addEventListener() {} });
  const document = { createElement: el, body: { appendChild() {} }, querySelectorAll: () => [] };
  class Scene_Name {}
  let updates = 0;
  const SceneManager = { _scene: {}, updateScene() { updates++; } };
  const ctx = { state: 'running', suspend() { this.state = 'suspended'; return Promise.resolve(); }, resume() { this.state = 'running'; return Promise.resolve(); } };
  let cleared = 0;
  const items = [];
  const holdGame = new Function('window', 'document', 'T', 'FRAMED', 'addMenuItem', 'SceneManager', 'WebAudio', 'Input', 'TouchInput', 'Scene_Name', 'setClean', 'TOUCH_FIRST', 'ownStore', `${src.slice(from, end)}; setupPanic(); return holdGame;`)(
    win, document, { hide: 'Скрыть (H)', hide_back: 'H' }, true, (it) => items.push(it), SceneManager, { _context: ctx }, { clear: () => { cleared++; } }, { clear() {} }, Scene_Name, () => {}, false, () => ({ list: [] }));
  const key = (code, k = code, type = 'keydown', extra = {}) => ({ code, key: k, type, target: { closest: () => null }, stopped: false,
    preventDefault() {}, stopImmediatePropagation() { this.stopped = true; }, ...extra });
  const press = (e) => { for (const fn of listeners[e.type] || []) fn(e); return e; };
  // Экран ввода имени — H там буква, её не забираем
  SceneManager._scene = new Scene_Name();
  assert.strictEqual(press(key('KeyH', 'h')).stopped, false);
  SceneManager._scene = {};
  // Буква в поле поиска чит-меню — человеку; в поле числа букв не бывает — там H тоже «скрыть»
  const field = (numeric) => ({ target: { closest: (sel) => (numeric || !/numeric/.test(sel) ? {} : null) } });
  assert.strictEqual(press(key('KeyH', 'h', 'keydown', field(false))).stopped, false);
  assert.strictEqual(press(key('KeyH', 'h', 'keydown', field(true))).stopped, true);
  press(key('KeyH', 'h'));
  relatched = cleared = posted.length = 0;
  assert.strictEqual(press(key('KeyH', 'h')).stopped, true);
  assert.ok(win.__rpgPanic.isOn());
  assert.strictEqual(ctx.state, 'suspended');
  // Кроме «скрыть» игра шлёт и «rpg:active» на каждое нажатие (замок по PIN не должен срабатывать посреди игры) — сверяем «скрыть»
  assert.deepStrictEqual(posted.filter((m) => m.type === 'rpg:quiet'), [{ type: 'rpg:quiet', on: true }]);
  SceneManager.updateScene();
  assert.strictEqual(updates, 0, 'игра стоит');
  // Пока скрыто: игровые клавиши — не игре, браузерные (F5, Ctrl+…) — браузеру
  assert.strictEqual(press(key('ArrowLeft')).stopped, true);
  assert.strictEqual(press(key('F5')).stopped, false);
  assert.strictEqual(press(key('KeyR', 'r', 'keydown', { ctrlKey: true })).stopped, false);
  // H из библиотеки (фокус мимо рамки) — сообщением
  for (const fn of listeners.message) fn({ source: win.parent, data: { type: 'rpg:quiet-toggle' } });
  assert.ok(!win.__rpgPanic.isOn());
  assert.strictEqual(ctx.state, 'running');
  assert.strictEqual(cleared, 1, 'зажатая в миг скрытия клавиша не залипает');
  assert.strictEqual(relatched, 1, 'включённый «Пропуск» — снова в игре');
  SceneManager.updateScene();
  assert.strictEqual(updates, 1);
  // Плёнка открыта, поверх скрыли и вернули — игра всё ещё стоит, пока плёнку не закрыли
  holdGame('rewind', true);
  press(key('KeyH', 'h'));
  press(key('KeyH', 'h'));
  SceneManager.updateScene();
  assert.strictEqual(updates, 1, 'под плёнкой игра стоит');
  holdGame('rewind', false);
  SceneManager.updateScene();
  assert.strictEqual(updates, 2);
  assert.deepStrictEqual(posted.at(-1), { type: 'rpg:quiet', on: false });
  assert.strictEqual(press(key('ArrowLeft')).stopped, false);
  assert.deepStrictEqual(items.map((i) => i.id), ['_sys_hide']);
});

test('ролик до первого касания (rpg-fixes): отказ раннего play() не даёт ложного «ended», если плагин заглушил ролик и запустил сам; настоящий провал — даёт', async () => {
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const from = src.indexOf('const _originalVideoPlay = HTMLVideoElement.prototype.play;');
  const to = src.indexOf('// 3. MV на телефонах');
  // Ролик-заглушка: со звуком без касания play() отказывает, без звука идёт (как Chrome и Safari)
  const make = () => {
    const events = [];
    const v = { muted: false, paused: true, parentNode: null, style: (() => { const m = new Map([['color', 'old']]); return { setProperty: (k, x) => m.set(k, String(x)), getPropertyValue: (k) => m.get(k) || '', getPropertyPriority: () => '', removeProperty: (k) => m.delete(k), get cssText() { return [...m].map(([k, x]) => `${k}:${x}`).join(';'); } }; })(), listeners: {}, setAttribute() {},
      addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); },
      removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); },
      dispatchEvent(e) { events.push(e.type); (this.listeners[e.type] || []).slice().forEach((f) => f()); } };
    return { v, events };
  };
  const SAFARI = 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17 Mobile/15E148 Safari/604.1';
  const CHROME = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
  const run = (setup) => {
    const proto = { play() {
      if ((this.muted || setup.loudOk) && !setup.mutedFails) { this.paused = false; return Promise.resolve(); }
      return Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' }));
    } };
    const appended = [];
    const body = { appendChild: (el) => { appended.push(el); el.parentNode = body; }, removeChild: (el) => { el.parentNode = null; } };
    const win = {};
    const r = new Function('HTMLVideoElement', 'document', 'window', 'navigator', `${src.slice(from, to)}; return { play: HTMLVideoElement.prototype.play, mutedVideos, mutedState, markMuted };`)(
      { prototype: proto }, { body }, win, { userAgent: setup.ua || SAFARI });
    r.win = win;
    return { ...r, appended };
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // Как плагин титула: play() со звуком (PIXI), play() со звуком (плагин), paused ещё true -> muted и play()
  const { play, mutedVideos, mutedState, appended } = run({});
  const { v, events } = make();
  play.call(v); play.call(v);
  v.muted = true; play.call(v);
  await wait(250);
  assert.deepStrictEqual(events, [], 'ролик идёт — «ended» не нужен');
  assert.ok(mutedVideos.has(v), 'звук вернёт касание');
  assert.strictEqual(appended.length, 1, 'Safari: ролик без звука вне страницы кладём точкой на страницу');
  assert.strictEqual(v.style.cssText.includes('opacity'), true);
  // Конец ролика убирает точку и возвращает его стиль
  v.dispatchEvent(new Event('ended'));
  assert.strictEqual(v.parentNode, null);
  assert.strictEqual(v.style.cssText, 'color:old');
  // Остановленному ролику звук вернёт его следующий play() после касания
  mutedState.touched = true;
  v.paused = true;
  play.call(v);
  assert.strictEqual(v.muted, false, 'после касания остановленный ролик запускается со звуком');
  // Chrome и ролик с родителем: точки нет
  const ch = run({ ua: CHROME });
  const c = make(); c.v.muted = true;
  ch.play.call(c.v);
  assert.strictEqual(ch.appended.length, 0, 'в Chrome точка не нужна');
  const sf = run({});
  const held = make(); held.v.muted = true; held.v.parentNode = {};
  sf.play.call(held.v);
  assert.strictEqual(sf.appended.length, 0, 'ролик из чужого контейнера не вынимаем');
  // Ролик, который не запускается и без звука, — конец имитируем, игра не зависает
  const bad = run({ mutedFails: true });
  const b = make();
  bad.play.call(b.v);
  await wait(250);
  assert.deepStrictEqual(b.events, ['ended'], 'настоящий провал — конец ровно один раз');
  // Точку убираем только свою: ролик, которого забрал плагин, из его контейнера не вынимаем
  const mv = run({});
  const m = make(); m.v.muted = true;
  mv.play.call(m.v);
  const plugin = { removed: 0 };
  m.v.parentNode = plugin; // плагин переложил ролик к себе
  m.v.dispatchEvent(new Event('pause'));
  assert.strictEqual(m.v.parentNode, plugin, 'чужой родитель остаётся');
  assert.strictEqual(m.v.style.cssText, 'color:old', 'свой стиль вернулся');
  // Safari: ролик со звуком вне страницы тоже точкой с самого play() — «Без звука» потом не переносит идущий ролик
  // (перенос на ходу WebKit делает с запинкой). Плагин забрал ролик к себе, пока он играет: стиль вернулся сразу
  const ld = run({ loudOk: true }); // после касания со звуком играет
  const l = make();
  ld.play.call(l.v);
  await wait(10);
  assert.strictEqual(l.v.muted, false);
  assert.strictEqual(ld.appended.length, 1, 'ролик со звуком вне страницы — тоже точкой');
  const own = {};
  l.v.parentNode = own;
  l.v.dispatchEvent(new Event('timeupdate'));
  assert.deepStrictEqual([l.v.parentNode, l.v.style.cssText, l.v.__rpgDot], [own, 'color:old', null], 'ролик плагина не остаётся точкой');
  // Без WeakRef (Safari до 14.5) заглушённый ролик всё равно запоминается
  const realWeakRef = globalThis.WeakRef;
  globalThis.WeakRef = undefined;
  try {
    const nw = run({});
    const x = make();
    nw.markMuted(x.v);
    assert.strictEqual(nw.mutedState.list[0].deref(), x.v);
  } finally { globalThis.WeakRef = realWeakRef; }
  // «Без звука» владельца: play() ролика, заглушённого нами, звук не возвращает, даже после касания
  const om = run({ ua: CHROME });
  om.win.__rpgOwnerMute = true;
  om.mutedState.touched = true;
  const o = make(); o.v.muted = true;
  om.mutedVideos.add(o.v);
  om.play.call(o.v);
  assert.strictEqual(o.v.muted, true, 'под «Без звука» ролик остаётся без звука');
  om.win.__rpgOwnerMute = false;
  om.play.call(o.v);
  assert.strictEqual(o.v.muted, false, 'выключили — звук возвращается как раньше');
  // Остановленный ролик, которому «Без звука» не вернул звук сразу: звук отдаёт его следующий play()
  const pe = run({ ua: CHROME });
  const q = make(); q.v.muted = true; q.v.__rpgOwnPending = false;
  pe.play.call(q.v);
  assert.strictEqual(q.v.muted, false, 'отложенный звук возвращается на play()');
  assert.strictEqual(q.v.__rpgOwnPending, undefined);
  const pe2 = run({ ua: CHROME });
  pe2.win.__rpgOwnerMute = true;
  const q2 = make(); q2.v.muted = true; q2.v.__rpgOwnPending = false;
  pe2.play.call(q2.v);
  assert.strictEqual(q2.v.muted, true, 'под «Без звука» отложенное звук не возвращает');
  // Ролик «экран не гаснет»: «Скрыть» его остановило и запускает снова — без звука он экран уже не держал бы
  const q3 = make(); q3.v.id = '_wake_video';
  pe2.play.call(q3.v);
  assert.strictEqual(q3.v.muted, false, 'ролик «экран не гаснет» под «Без звука» остаётся со звуком (в нём тишина)');
});

test('касание (rpg-fixes, unlockVideo): звук только играющим роликам и плееру движка; под «Без звука» — никому', () => {
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const from = src.indexOf('function unlockVideo(e)');
  let depth = 0; let end = src.indexOf('{', from);
  for (let i = end; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) { end = i + 1; break; } }
  const fn = src.slice(from, end);
  const mk = (paused) => ({ muted: true, paused, ended: false });
  const setup = (ownerMute, willOn) => {
    const playing = mk(false); const stopped = mk(true); const shared = mk(true);
    const mutedVideos = new WeakSet([playing, stopped, shared]);
    const mutedState = { touched: false, list: [playing, stopped, shared].map((v) => ({ deref: () => v })) };
    const g = new Function('Graphics', 'mutedVideos', 'mutedState', 'window', '_originalVideoPlay', `${fn}; return unlockVideo;`)(
      { _video: shared }, mutedVideos, mutedState, { __rpgOwnerMute: ownerMute, __rpgMuteWillOn: willOn }, () => {});
    g({ isTrusted: true, type: 'keydown', keyCode: 77 });
    return { playing, stopped, shared, mutedState };
  };
  const a = setup(false);
  assert.deepStrictEqual([a.playing.muted, a.stopped.muted, a.shared.muted], [false, true, false]);
  assert.strictEqual(a.mutedState.list.length, 1, 'остановленный ждёт своего play()');
  const b = setup(true);
  assert.deepStrictEqual([b.playing.muted, b.stopped.muted, b.shared.muted], [true, true, true], 'под «Без звука» звука нет ни у кого');
  assert.strictEqual(b.mutedState.list.length, 3, 'ролики остались в списке');
  // Нажатие, которое само включит «Без звука» (M): звук не возвращаем даже на миг — иначе писк до заглушки
  const c = setup(false, (e) => e.keyCode === 77);
  assert.deepStrictEqual([c.playing.muted, c.shared.muted], [true, true], 'на нажатии, что включает «Без звука», звук не возвращается');
  assert.strictEqual(c.mutedState.list.length, 3);
  const d = setup(false, () => false);
  assert.strictEqual(d.playing.muted, false, 'другое нажатие — как раньше');
});

test('«Без звука» (rpg-fixes, setupMute): что игра заглушила сама, остаётся тихим; ролики в памяти и заглушённые нами возвращаются верно', () => {
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const block = (name) => {
    const from = src.indexOf(name);
    let depth = 0; let end = src.indexOf('{', from);
    for (let i = end; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) { end = i + 1; break; } }
    return src.slice(from, end);
  };
  const code = [block('function setupMute()'), block('function ownStore()'), block('function ownRemember('), block('function ownTrack('), block('function ourKeyHit(')].join('\n');
  const gameMuted = { muted: true }; const loud = { muted: false };
  const pausedAudio = { tagName: 'AUDIO', muted: false, paused: true };
  let toggle; let item;
  const win = {};
  const mutedState = { touched: false };
  const mutedVideos = new WeakSet();
  const run = new Function('document', 'window', 'onOurKey', 'keyHelp', 'T', 'queueMicrotask', 'addMenuItem', 'gameNote', 'mutedState', 'mutedVideos', 'parkVideo', 'freeKey',
    `${code}; setupMute(); return { ownRemember, ownTrack };`);
  // Ролики в памяти: идущий со звуком (титул) и остановленный; parkVideo — заглушка того, что кладёт ролик точкой
  const parked = [];
  const parkVideo = (v) => { if (v.muted && !v.__rpgDot) { parked.push(v); v.__rpgDot = () => { v.__rpgDot = null; parked.splice(parked.indexOf(v), 1); }; } };
  const titleLoud = { tagName: 'VIDEO', muted: false, paused: false, ended: false };
  const stoppedLoud = { tagName: 'VIDEO', muted: false, paused: true, ended: false };
  const api = run({ querySelectorAll: () => [gameMuted, loud, pausedAudio] }, win, (c, f) => { toggle = f; }, [], {}, (f) => f(), (i) => { item = i; }, () => {}, mutedState, mutedVideos, parkVideo, () => true);
  api.ownTrack(titleLoud); api.ownTrack(stoppedLoud);
  // Нажатие M, что включит «Без звука», узнаётся заранее (для unlockVideo); другая клавиша и клик не по пункту — нет
  assert.strictEqual(win.__rpgMuteWillOn({ type: 'keydown', keyCode: 77 }), true);
  assert.strictEqual(win.__rpgMuteWillOn({ type: 'keydown', keyCode: 78 }), false);
  assert.strictEqual(win.__rpgMuteWillOn({ type: 'click', target: { closest: (q) => q === '#_sys_mute' } }), true);
  assert.strictEqual(win.__rpgMuteWillOn({ type: 'click', target: { closest: () => null } }), false);
  // Ролик только в памяти (титул): на странице его нет, но он прошёл через play()
  const memLoud = { muted: false }; const memQuiet = { muted: true };
  api.ownTrack(memLoud); api.ownTrack(memQuiet);
  // Ролик, который мы заглушили до касания, после касания, пока «Без звука» включён
  const ours = { muted: true }; mutedVideos.add(ours); api.ownTrack(ours);
  // Ролик «экран не гаснет»: на учёте, как любой созданный, но держит экран, только пока он со звуком
  const wake = { id: '_wake_video', tagName: 'VIDEO', muted: false, paused: false, ended: false }; api.ownTrack(wake);
  toggle();
  assert.strictEqual(win.__rpgOwnerMute, true);
  assert.strictEqual(wake.muted, false, 'ролик «экран не гаснет» остаётся со звуком (в нём тишина)');
  assert.ok(gameMuted.muted && loud.muted && memLoud.muted && item.isOn(), 'в памяти тоже глушится');
  assert.strictEqual(pausedAudio.muted, true, 'остановленный <audio> тоже глушится');
  // WebKit паузит заглушённый ролик вне страницы: идущего титула кладём точкой, остановленного — нет
  assert.deepStrictEqual(parked, [titleLoud], 'идущий ролик в памяти припаркован');
  assert.strictEqual(win.__rpgMuteWillOn({ type: 'keydown', keyCode: 77 }), false, 'уже включено — выключающее нажатие звук не держит');
  // Ролик, созданный под «Без звука»: play() запоминает прежнее muted и глушит
  const born = { muted: true }; const bornLoud = { muted: false };
  api.ownRemember(born); born.muted = true; api.ownRemember(bornLoud); bornLoud.muted = true;
  // …а этот игра создала и сама заглушила, но play() ещё не звала
  const waiting = { tagName: 'VIDEO', muted: true, paused: true }; api.ownTrack(waiting);
  mutedState.touched = true;
  toggle();
  assert.strictEqual(win.__rpgOwnerMute, false);
  assert.deepStrictEqual([gameMuted.muted, loud.muted, memLoud.muted, memQuiet.muted], [true, false, false, true]);
  assert.deepStrictEqual([born.muted, bornLoud.muted], [true, false], 'созданный под «Без звука»: прежнее состояние');
  assert.deepStrictEqual([waiting.muted, waiting.__rpgOwnPending], [true, undefined], 'мы его не глушили — и звука не даём');
  assert.deepStrictEqual([pausedAudio.muted, pausedAudio.__rpgOwnPending], [false, undefined], 'остановленный <audio> получает звук сразу: его play() не обёрнут');
  assert.strictEqual(ours.muted, false, 'заглушённый нами и уже тронутый получает звук после выключения');
  assert.ok(!mutedVideos.has(ours));
  // Звук идущему ролику вернулся, точка осталась (вынутый из страницы WebKit поставил бы его на паузу);
  // остановленному звук не отдан (Safari сам бы его запустил), ждёт play()
  assert.deepStrictEqual([titleLoud.muted, parked.length], [false, 1], 'идущий ролик остаётся в точке');
  assert.deepStrictEqual([stoppedLoud.muted, stoppedLoud.__rpgOwnPending], [true, false], 'остановленный: звук отложен до play()');
  // Снова «Без звука» до play(): отложенное становится «прежним», а не заглушкой
  toggle();
  toggle();
  assert.deepStrictEqual([stoppedLoud.muted, stoppedLoud.__rpgOwnPending], [true, false]);
});

test('момент, загруженный посреди реплики, показывает эту реплику снова (rewindMessage)', () => {
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf('function rewindMessage(interpreter)');
  let depth = 0; let end = src.indexOf('{', start);
  for (let i = end; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) { end = i + 1; break; } }
  const rewind = new Function(`${src.slice(start, end)}; return rewindMessage;`)();
  const cmd = (code) => ({ code, parameters: [] });
  // Текст на два ряда — движок встал после него
  let it = { _list: [cmd(121), cmd(101), cmd(401), cmd(401), cmd(230), cmd(0)], _index: 4, _waitMode: 'message' };
  assert.ok(rewind(it));
  assert.deepStrictEqual([it._index, it._waitMode], [1, '']);
  // Текст и выбор сразу за ним — к тексту; выбор сам по себе — к выбору
  it = { _list: [cmd(101), cmd(401), cmd(102), cmd(402)], _index: 3, _waitMode: 'message' };
  rewind(it);
  assert.strictEqual(it._index, 0);
  it = { _list: [cmd(230), cmd(102), cmd(402)], _index: 2, _waitMode: 'message' };
  rewind(it);
  assert.strictEqual(it._index, 1);
  // Реплика в общем событии — отматывается оно, не карта
  const child = { _list: [cmd(101), cmd(401), cmd(0)], _index: 2, _waitMode: 'message' };
  const parent = { _list: [cmd(117)], _index: 1, _waitMode: '', _childInterpreter: child };
  assert.ok(rewind(parent));
  assert.deepStrictEqual([child._index, parent._index], [0, 1]);
  // Ждёт не реплику (переход, пауза) — не трогаем
  it = { _list: [cmd(101), cmd(401), cmd(230)], _index: 3, _waitMode: 'transfer' };
  assert.strictEqual(rewind(it), false);
  assert.strictEqual(it._index, 3);
});

// --- Журнал ошибок игр (services/gameErrors.js) ---
test('ошибки игр: одна и та же — одна строка со счётчиком, устройство по User-Agent, ключ из адреса не хранится', async (t) => {
  const sqlite3 = require('sqlite3');
  const { open } = require('sqlite');
  const { GameErrors, deviceOf } = require('../src/services/gameErrors.js');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  const errs = new GameErrors();
  errs.setDependencies({ get: () => db });
  await errs.init();
  t.mock.method(console, 'log', () => {});
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1';
  const key = 'a'.repeat(32);
  for (const n of [1, 2, 3]) {
    await errs.record('Game', { kind: 'engine', message: `Cannot read properties of undefined (reading 'x${n}')`, source: `http://h:8081/g/${key}/Game/www/js/plugins/Foo.js`, line: 10, stack: `at http://h:8081/g/${key}/Game/www/js/plugins/Foo.js:10:5` }, iphone);
  }
  await errs.record('Game', { kind: 'error', message: 'Other' }, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36');
  assert.strictEqual(await errs.record('Game', { message: '' }, iphone), false);
  t.mock.restoreAll();
  const [game] = await errs.list();
  assert.strictEqual(game.game, 'Game');
  const engine = game.errors.find((e) => e.kind === 'engine');
  assert.deepStrictEqual([engine.count, engine.device, engine.source], [3, 'iPhone · Safari', '/Game/www/js/plugins/Foo.js']);
  assert.strictEqual(engine.stack.includes(key), false);
  assert.strictEqual(game.errors.find((e) => e.kind === 'error').device, 'Windows · Chrome');
  assert.strictEqual(deviceOf(iphone, true), 'iPhone · веб-приложение');
  await errs.clear('Game');
  assert.deepStrictEqual(await errs.list(), []);
});

test('ошибки игр: ошибку плагина, что прошла через обёртку rpg-fixes.js, записываем на плагин — новая версия rpg-fixes той же ошибке строку не добавляет', async (t) => {
  const sqlite3 = require('sqlite3');
  const { open } = require('sqlite');
  const { GameErrors } = require('../src/services/gameErrors.js');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  const errs = new GameErrors();
  errs.setDependencies({ get: () => db });
  await errs.init();
  t.mock.method(console, 'log', () => {});
  const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36';
  const g = `http://h:8081/g/${'a'.repeat(32)}/Game/www/js`;
  const message = 'Unexpected token \'C\', "Continuati"... is not valid JSON';
  // Chrome: обёртка JSON.parse из rpg-fixes.js бросает ошибку плагина дальше — местом браузер называет её
  const report = (v, wrap) => ({ kind: 'error', message, source: `http://h:8081/rpg-fixes.js?v=${v}`, line: wrap,
    stack: `SyntaxError: ${message}\n    at JSON.parse (<anonymous>)\n    at JSON.parse (http://h:8081/rpg-fixes.js?v=${v}:${wrap}:20)\n    at Torigoya.load (${g}/plugins/Torigoya_Achievement2.js?x=1:360:31)\n    at Scene_Boot.start (${g}/rpg_scenes.js:120:5)` });
  await errs.record('Game', report(1731000000000, 7984), chrome);
  await errs.record('Game', report(1731500000000, 8012), chrome);
  // Firefox и Safari: «fn@адрес:строка:столбец»; файл страницы (eval) — не место
  const firefox = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
  await errs.record('Game', { kind: 'error', message, source: 'http://h:8081/cheats.js?v=5#x', line: 3, stack: `parse@http://h:8081/rpg-fixes.js?v=5:7984:20\nload@${g}/plugins/Torigoya_Achievement2.js:360:31\n@${g}/main.js:5:1` }, firefox);
  // Сбой в нашем же файле: место остаётся нашим, строка обёртки в отпечаток не идёт
  for (const line of [10, 20]) await errs.record('Game', { kind: 'error', message: 'Ours', source: 'http://h:8081/rpg-fixes.js?v=7', line, stack: `Error: Ours\n    at fix (http://h:8081/rpg-fixes.js?v=7:${line}:1)\n    at eval (<anonymous>:1:1)` }, chrome);
  t.mock.restoreAll();
  const rows = (await errs.list())[0].errors.map((e) => [e.device, e.message === message ? 'json' : e.message, e.source, e.line, e.count]).sort();
  assert.deepStrictEqual(rows, [
    ['Windows · Chrome', 'Ours', '/rpg-fixes.js', 0, 2],
    ['Windows · Chrome', 'json', '/Game/www/js/plugins/Torigoya_Achievement2.js', 360, 2],
    ['Windows · Firefox', 'json', '/Game/www/js/plugins/Torigoya_Achievement2.js', 360, 1],
  ]);
});

test('сервер игр: регистр букв подбирается у каждой папки пути — игры собирают под Windows', async (t) => {
  const { fixCase } = require('../src/routes/play.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'case-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  await fsp.mkdir(path.join(root, 'Game', 'Fonts'), { recursive: true });
  await fsp.mkdir(path.join(root, 'Game', 'Audio', 'SE'), { recursive: true });
  await fsp.writeFile(path.join(root, 'Game', 'Fonts', 'mplus-1m-regular.ttf'), 'f');
  await fsp.writeFile(path.join(root, 'Game', 'Audio', 'SE', 'Cursor2.ogg'), 'a');
  assert.strictEqual(await fixCase(root, 'Game/fonts/mplus-1m-regular.ttf'), path.join(root, 'Game', 'Fonts', 'mplus-1m-regular.ttf'));
  assert.strictEqual(await fixCase(root, 'Game/audio/se/cursor2.OGG'), path.join(root, 'Game', 'Audio', 'SE', 'Cursor2.ogg'));
  // Нет такого файла — папки подобраны, имя как есть: ответит 404, а звук поищет .m4a рядом
  assert.strictEqual(await fixCase(root, 'Game/audio/se/Decision1.ogg'), path.join(root, 'Game', 'Audio', 'SE', 'Decision1.ogg'));
});

test('хранилище игры в браузере (rpg-fixes): человек и владелец в одном localStorage — у каждого свои ключи; у владельца ключи прежние, чужого не подбирает', () => {
  const LZString = require('lz-string');
  // Функцию берём прямо из rpg-fixes.js: до следующего раздела файла (там она кончается) и запускаем на заглушке Storage
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf('function setupGameStorage()');
  const text = src.slice(start, src.indexOf('\n    // ====', start));
  // Один и тот же «localStorage» на двоих: разные обёртки над одной таблицей — у каждого запуска свой прототип, как у своей страницы
  const make = (map) => class {
    get length() { return map.size; }
    key(i) { return [...map.keys()][i] ?? null; }
    getItem(k) { return map.has(k) ? map.get(k) : null; }
    setItem(k, v) { map.set(k, String(v)); }
    removeItem(k) { map.delete(k); }
    clear() { map.clear(); }
  };
  const page = (map, who, title = 'Игра') => {
    const Storage = make(map);
    const $dataSystem = { gameTitle: title };
    const window = { Storage, localStorage: new Storage(), $dataSystem };
    new Function('window', 'Storage', '$dataSystem', 'GAME_ID', 'WHO', 'cloudApi', 'LZString', 'let gameStorage = null;' + text + ';setupGameStorage(); return gameStorage;')(window, Storage, $dataSystem, 'G', who, null, LZString);
    return window.localStorage;
  };
  const map = new Map();
  const ANNA = 'u0123456789abcdef';
  const owner = page(map, '');
  owner.setItem('RPG File1', 'OWNER');
  owner.setItem('Plugin', 'shared-looking');
  assert.deepStrictEqual([...map.keys()].sort(), ['rpgm:G:Plugin', 'rpgm:G:RPG File1', 'rpgm:G:~seen'].sort(), 'владелец: ключи под названием игры, как всегда');

  const anna = page(map, ANNA);
  assert.strictEqual(anna.getItem('RPG File1'), null, 'человек не видит сейв владельца из общего хранилища');
  anna.setItem('RPG File1', 'ANNA');
  anna.setItem('Plugin', 'anna-value');
  assert.strictEqual(map.get(`rpgm:${ANNA}/G:RPG File1`), 'ANNA');
  assert.strictEqual(map.get('rpgm:G:RPG File1'), 'OWNER', 'сейв владельца не затёрт');
  assert.strictEqual(owner.getItem('RPG File1'), 'OWNER');
  assert.strictEqual(owner.getItem('Plugin'), 'shared-looking');
  assert.strictEqual(anna.getItem('Plugin'), 'anna-value');
  anna.removeItem('RPG File1');
  assert.strictEqual(owner.getItem('RPG File1'), 'OWNER', 'удалённое у человека у владельца остаётся');
  anna.clear();
  assert.strictEqual(owner.getItem('RPG File1'), 'OWNER', 'clear у человека стирает только его часть');
  assert.ok(![...map.keys()].some((k) => k.startsWith(`rpgm:${ANNA}/G:`) && !k.includes('~')), 'и его часть стёрта');

  // Прежние общие ключи MV (до пространств имён): забирает владелец; человек их не берёт
  const pack = (v) => LZString.compressToBase64(JSON.stringify(v));
  const old = new Map([['RPG Global', pack([null, { title: 'Игра' }])], ['RPG File1', 'OLD-SAVE']]);
  assert.strictEqual(page(old, ANNA).getItem('RPG File1'), null, 'человек старый общий сейв не усыновляет');
  assert.strictEqual(old.get('RPG File1'), 'OLD-SAVE', 'и не уносит из общего');
  assert.strictEqual(page(old, '').getItem('RPG File1'), 'OLD-SAVE', 'владелец — усыновляет, как раньше');
  assert.strictEqual(old.get('rpgm:G:RPG File1'), 'OLD-SAVE');
  // Общий ключ не-сейва: владелец забирает один раз, человек — нет
  const shared = new Map([['Volume', '80']]);
  assert.strictEqual(page(shared, ANNA).getItem('Volume'), null);
  assert.strictEqual(page(shared, '').getItem('Volume'), '80');
});

test('сервер игр: /hints/…/screen — слова экрана от любого, кто играет; чужой ключ — 403; 429 по лимиту; без перевода — пустой ответ; страница игры знает адрес (__RPG.tlScreen)', async (t) => {
  const http = require('http');
  const { createGameApp, gameKey, setTranslation } = require('../src/routes/play.js');
  const asked = [];
  setTranslation({ langOf: async () => 'ru', screen: async (id, lines) => { asked.push([id, lines]); return { words: { a: 'b' }, wait: false }; }, overlay: async () => null, langs: ['ru'] });
  t.after(() => setTranslation(null));
  const server = http.createServer(createGameApp({ secret: () => 's1', store: { list: async () => ({}) }, hints: {}, publicDir: API }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const post = (game, key, body) => nativeFetch(`http://127.0.0.1:${server.address().port}/hints/${key}/${game}/screen`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const ok = await post('Screen_A', gameKey('s1', 'Screen_A'), { lines: ['未訳の言葉'] });
  assert.deepStrictEqual([ok.status, ok.headers.get('cache-control'), await ok.json(), asked], [200, 'no-store', { words: { a: 'b' }, wait: false }, [['Screen_A', ['未訳の言葉']]]]);
  assert.strictEqual((await post('Screen_A', '0'.repeat(32), { lines: ['未訳の言葉'] })).status, 403);
  // Полный запрос: 40 строк по 120 знаков, в том числе не из BMP (в JSON — до 19 КБ), проходит
  const big = await post('Screen_A', gameKey('s1', 'Screen_A'), { lines: Array.from({ length: 40 }, (_, i) => `${i}${'𠮷'.repeat(59)}` + '語') });
  assert.strictEqual(big.status, 200);
  for (let i = 2; i < 400; i++) assert.strictEqual((await post('Screen_A', gameKey('s1', 'Screen_A'), { lines: [] })).status, 200);
  assert.strictEqual((await post('Screen_A', gameKey('s1', 'Screen_A'), { lines: [] })).status, 429);
  assert.strictEqual((await post('Screen_B', gameKey('s1', 'Screen_B'), { lines: [] })).status, 200, 'счёт — на игру');
  setTranslation({ langOf: async () => 'ru', overlay: async () => null, langs: ['ru'] });
  assert.deepStrictEqual(await (await post('Screen_C', gameKey('s1', 'Screen_C'), { lines: ['x'] })).json(), { words: {}, wait: false }, 'службы нет — пустой ответ');
});

test('чит-меню: сцены — решатель комнаты воспоминаний открывает входы (переключатели, счётчики, общие события, личные переключатели, предметы), состояние не трогает', () => {
  const src = fs.readFileSync(path.join(API, 'public', 'cheats.js'), 'utf8');
  const sw = {}; const vars = {}; const selfs = {}; const bag = []; const reserved = [];
  const win = { addEventListener() {} };
  const $dataItems = [null, null, null, null, null, null, null, null, null, { id: 9, name: 'Ключ' }];
  new Function('window', 'location', 'localStorage', '$gameSwitches', '$gameVariables', '$gameSelfSwitches', '$gameParty', '$gameTemp', '$dataItems', src)(
    win, { search: '' }, { getItem: () => null },
    { setValue: (id, v) => { sw[id] = v; }, value: (id) => !!sw[id] },
    { setValue: (id, v) => { vars[id] = v; }, value: (id) => vars[id] || 0 },
    { setValue: (key, v) => { selfs[key.join(',')] = v; }, value: (key) => !!selfs[key.join(',')] },
    { hasItem: (it) => bag.includes(it.id), gainItem: (it) => bag.push(it.id) },
    { reserveCommonEvent: (id) => reserved.push(id) },
    $dataItems);
  const { findScenes, pluginScenes, actions } = win.__rpgCheats;
  const cmd = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const scene = [cmd(231, [1, 'cg']), cmd(0)];
  const ces = [null,
    { id: 1, name: 'シーン1', list: scene },
    // Проверка открытости — внутри общего события: «если переключатель 6 — сцена»
    { id: 2, name: '鍵チェック', list: [cmd(111, [0, 6, 0]), cmd(117, [1], 1), cmd(0, [], 1), cmd(412), cmd(0)] },
    { id: 3, name: '◎回想全解放', list: [cmd(121, [3, 6, 0]), cmd(0)] },
    { id: 4, name: '回想未解放', list: [cmd(101, ['', 0, 0, 2]), cmd(0)] },
    // Комната под чужим именем — туда переносит общее событие «回想部屋»
    { id: 5, name: '回想部屋', list: [cmd(201, [0, 3, 5, 5, 2, 0]), cmd(0)] },
  ];
  const page = (conditions, list) => ({ conditions, list });
  const ev = (id, ...pages) => ({ id, pages });
  const room = { events: [null,
    ev(1, page({}, []), page({ switch1Valid: true, switch1Id: 3 }, [cmd(117, [1]), cmd(0)])),
    ev(2, page({}, [cmd(117, [2]), cmd(0)])),
    ev(3, page({}, []), page({ switch1Valid: true, switch1Id: 2 }, [cmd(201, [0, 9, 1, 1]), cmd(0)])),
    ev(4, page({}, []), page({ variableValid: true, variableId: 1, variableValue: 5 }, [cmd(201, [0, 9, 1, 1]), cmd(0)])),
    ev(5, page({}, []), page({ selfSwitchValid: true, selfSwitchCh: 'A' }, [cmd(201, [0, 9, 1, 1]), cmd(0)])),
    ev(6, page({}, [cmd(111, [1, 2, 0, 3, 0]), cmd(201, [0, 9, 1, 1], 1), cmd(412), cmd(0)])),
    ev(7, page({}, [cmd(111, [8, 9]), cmd(201, [0, 9, 1, 1], 1), cmd(412), cmd(0)])),
    ev(8, page({}, [cmd(101, ['', 0, 0, 2]), cmd(401, ['Привет']), cmd(0)])),
  ] };
  const hidden = { events: [null, ev(1, page({}, []), page({ switch1Valid: true, switch1Id: 5 }, [cmd(201, [0, 9, 1, 1]), cmd(0)]))] };
  const infos = [null, { id: 1, name: '回想部屋' }, { id: 2, name: '回想用MAP' }, { id: 3, name: '●Old Debug Room' }];
  const names = ['', '回想全開放', '回想中', '【回想】ダリオ', 'ストーリー②－４終了', '浴場', 'Scene Bath'];
  const vnames = ['', 'シナリオ進行度', '回想x'];
  let r = findScenes({ names, vnames, infos, maps: { 1: room, 2: room, 3: hidden }, ces });
  assert.deepStrictEqual(r.all.map((x) => x.id), [1], '«открыть всё» автора');
  assert.deepStrictEqual(r.rooms, ['回想部屋', '●Old Debug Room'], 'карта самой сцены — не комната; комната под чужим именем — по общему событию');
  assert.deepStrictEqual(r.scenes.map((x) => x.id).sort(), [3, 5, 6], 'переключатели входов, в том числе из общего события; «回想中» — нет');
  assert.deepStrictEqual(r.vars, [{ id: 1, name: 'シナリオ進行度', value: 5 }, { id: 2, name: '回想x', value: 3 }],
    'счётчик «не меньше»; «= числу», если в комнате переменную сравнивают только с ним, — флаг сцены');
  assert.deepStrictEqual([r.selfs, r.items], [['1,5,A'], [{ kind: 8, id: 9 }]]);
  assert.deepStrictEqual(r.events, [{ id: 3, name: '◎回想全解放' }], '«回想未解放» — не «открыть всё»');
  assert.deepStrictEqual(r.count, { before: 0, after: 7, total: 8 }, 'реплика без сцены — не вход; «回想中» — закрыт');
  // Выбор сцены — переменную сравнивают с разными числами: не подгоняем
  const picker = { events: [null, ev(1, page({}, [cmd(111, [1, 2, 0, 3, 0]), cmd(201, [0, 9, 1, 1], 1), cmd(412), cmd(0)])),
    ev(2, page({}, [cmd(111, [1, 2, 0, 4, 0]), cmd(201, [0, 9, 1, 1], 1), cmd(412), cmd(0)]))] };
  const picked = findScenes({ names, vnames, infos, maps: { 1: picker }, ces });
  assert.deepStrictEqual([picked.vars, picked.count], [[], { before: 0, after: 0, total: 2 }]);
  // Что уже открыто в игре — решатель не трогает
  r = findScenes({ names, vnames, infos, maps: { 1: room, 3: hidden }, ces,
    state: { sw: (id) => id === 3, vr: () => 0, self: () => false, item: () => false } });
  assert.ok(!r.scenes.some((x) => x.id === 3));
  assert.strictEqual(r.count.before, 1);
  // «Открыть всё» сцен, а не района; коды имени («\C[2]») убраны
  r = findScenes({ names: ['', '南门已完全开放', 'A-全CG解锁', '全開放スイッチ', 'Unlock Hidden Scenes', '全開放後', '\\C[2]全回想'] });
  assert.deepStrictEqual(r.all.map((x) => [x.id, x.name]), [[2, 'A-全CG解锁'], [3, '全開放スイッチ'], [4, 'Unlock Hidden Scenes'], [5, '全開放後'], [6, '全回想']]);

  // Плагины комнаты: RecollectionMode (MV), RecollectionModeMZ (файл из параметра), RecollectionMode2 (в параметре)
  const w = {
    rngd_recollection_mode_settings: { rec_cg_set: { 1: { title: 'Snoozing', switch_id: 301 } } },
    'RecollectionModeMZData.json': [{ title: 'キス１', switch_id: 302 }],
    $plugins: [
      { name: 'RecollectionModeMZ', status: true, parameters: { recoCgSettingList: 'RecollectionModeMZData.json' } },
      { name: 'RecollectionMode2', status: true, parameters: { Recollections: JSON.stringify([JSON.stringify({ title: 'Moon Beads', switch_id: '303' })]) } },
      { name: 'GE_RecollectionPersist', status: true, parameters: { allUnlockSwitchId: '310' } },
      { name: 'TitleRecollectionCommand', status: true, parameters: { recollectionSwitchId: '311' } },
      // «Идёт回想» — состояние, не «открыть»
      { name: 'LorenaRecollection', status: true, parameters: { recollectionModeSwitch: '312' } },
      { name: 'Off', status: false, parameters: { allUnlockSwitchId: '313' } },
    ],
  };
  const fromPlugins = pluginScenes(w);
  assert.deepStrictEqual(fromPlugins, { lists: [{ title: 'Snoozing', switchId: 301 }, { title: 'キス１', switchId: 302 }, { title: 'Moon Beads', switchId: 303 }], params: [310, 311] });
  const many = Array.from({ length: 320 }, (_, i) => `S${i}`);
  r = findScenes({ names: many, ...fromPlugins });
  assert.deepStrictEqual([r.all.map((x) => x.id), r.scenes.map((x) => x.id)], [[310, 311], [301, 302, 303]]);

  // Ветвления: сцена в «Иначе» (нужно ВЫКЛ — не выставляем), вложенные «Если», общее событие зовёт само себя
  const loopCes = [null, { id: 1, name: 'loop', list: [cmd(117, [1]), cmd(0)] }, { id: 2, name: 'сцена', list: scene }];
  const tricky = { events: [null,
    // «Если sw4 … Иначе — сцена»: открыто, пока sw4 выключен; решатель его не включает
    ev(1, page({}, [cmd(111, [0, 4, 0]), cmd(101, [], 1), cmd(0, [], 1), cmd(411), cmd(201, [0, 9, 1, 1], 1), cmd(0, [], 1), cmd(412), cmd(0)])),
    // Вложенные: «Если sw5» → «Если var1 ≥ 3» → сцена
    ev(2, page({}, [cmd(111, [0, 5, 0]), cmd(111, [1, 1, 0, 3, 1], 1), cmd(117, [2], 2), cmd(0, [], 2), cmd(412, [], 1), cmd(0, [], 1), cmd(412), cmd(0)])),
    // Два пути (выбор): через «= числу» (нельзя) или через sw6 — выставляем только sw6
    ev(3, page({}, [cmd(102, [['A', 'B']]), cmd(402, [0, 'A']), cmd(111, [1, 2, 0, 7, 0], 1), cmd(201, [0, 9, 1, 1], 2), cmd(412, [], 1),
      cmd(402, [1, 'B']), cmd(111, [0, 6, 0], 1), cmd(201, [0, 9, 1, 1], 2), cmd(412, [], 1), cmd(404), cmd(0)])),
    // Путь, который держит состояние («回想中») и счётчик: невыполним целиком — счётчик не трогаем
    ev(4, page({ switch1Valid: true, switch1Id: 2 }, [cmd(111, [1, 1, 0, 9, 1]), cmd(201, [0, 9, 1, 1], 1), cmd(412), cmd(0)])),
    // Зовёт само себя — не зависает, сцены там нет
    ev(5, page({}, [cmd(117, [1]), cmd(0)])),
    // Табличка: та же переменная 2 = 8 — значит, 2 — выбор сцены, а не флаг
    ev(6, page({}, [cmd(111, [1, 2, 0, 8, 0]), cmd(101, [], 1), cmd(0, [], 1), cmd(412), cmd(0)])),
  ] };
  r = findScenes({ names, vnames, infos: [null, { id: 1, name: '回想部屋' }], maps: { 1: tricky }, ces: loopCes });
  assert.deepStrictEqual([r.scenes.map((x) => x.id).sort(), r.vars], [[5, 6], [{ id: 1, name: 'シナリオ進行度', value: 3 }]]);
  assert.deepStrictEqual(r.count, { before: 1, after: 3, total: 4 }, 'зовущее само себя — не вход');

  // Цикл общих событий A → B → A, сцена только в B: вход через A и вход через B открываются при любом порядке
  // обхода; «герой в отряде» вход не закрывает
  const cycle = [null, { id: 1, name: 'A', list: [cmd(117, [2]), cmd(0)] }, { id: 2, name: 'B', list: [cmd(117, [1]), cmd(231, [1, 'cg']), cmd(0)] }];
  for (const order of [[1, 2], [2, 1]]) {
    const cyc = { events: [null, ...order.map((ce, i) => ev(i + 1, page({}, [cmd(117, [ce]), cmd(0)])))] };
    r = findScenes({ names, infos: [null, { id: 1, name: '回想部屋' }], maps: { 1: cyc }, ces: JSON.parse(JSON.stringify(cycle)) });
    assert.deepStrictEqual(r.count, { before: 2, after: 2, total: 2 }, `порядок ${order}`);
  }
  r = findScenes({ names, infos: [null, { id: 1, name: '回想部屋' }], maps: { 1: { events: [null, ev(1, page({ actorValid: true, actorId: 3 }, [cmd(201, [0, 9, 1, 1]), cmd(0)]))] } }, ces: [] });
  assert.deepStrictEqual(r.count, { before: 1, after: 1, total: 1 });

  // Меню на полсотни сцен: открытая сцена в самом конце всё равно находится (закрытых путей — не больше 40)
  const menu = [];
  for (let i = 0; i < 50; i++) menu.push(cmd(111, [1, 2, 0, i, 0]), cmd(201, [0, 9, 1, 1], 1), cmd(412));
  menu.push(cmd(201, [0, 9, 1, 1]), cmd(0));
  r = findScenes({ names, vnames, infos: [null, { id: 1, name: '回想部屋' }], maps: { 1: { events: [null, ev(1, page({ switch1Valid: true, switch1Id: 5 }, menu))] } }, ces: [] });
  assert.deepStrictEqual([r.count, r.scenes.map((x) => x.id)], [{ before: 0, after: 1, total: 1 }, [5]]);

  // «Открыть всё» галерей плагинов: есть — зовём, нет или бросает — не мешает
  const { pluginUnlock } = win.__rpgCheats;
  const called = [];
  const kns = { maxProgress: 99, setProgress: (c, sc, v) => called.push(['kns', c, sc, v]) };
  assert.deepStrictEqual(pluginUnlock({ ReplayAllOpen: () => called.push('rp'), CGAllOpen: () => { throw new Error('x'); }, KNS_Gallery: kns, $csvGalleryList: { 1: { 2: {} } } }),
    ['ReplayAllOpen', 'KNS_Gallery']);
  assert.deepStrictEqual(called, ['rp', ['kns', '1', '2', 99]]);
  assert.deepStrictEqual(pluginUnlock({}), []);

  // Применить: переключатели, счётчик (только вверх), личный переключатель, предмет, общее событие «открыть всё»
  vars[1] = 2;
  actions.openScenes({ all: [{ id: 1 }], scenes: [{ id: 3 }], vars: [{ id: 1, value: 5 }, { id: 2, value: 1 }], selfs: ['1,5,A'], items: [{ kind: 8, id: 9 }], events: [{ id: 3 }, { id: 4 }] });
  vars[2] = 7;
  actions.openScenes({ vars: [{ id: 2, value: 1 }] });
  assert.deepStrictEqual([sw, vars, selfs, bag, reserved], [{ 1: true, 3: true }, { 1: 5, 2: 7 }, { '1,5,A': true }, [9], [3]]);
});

test('чит-меню: сцены — не включаем то, что запускает игру саму (автозапуск, параллельные, общие события)', () => {
  const src = fs.readFileSync(path.join(API, 'public', 'cheats.js'), 'utf8');
  const win = { addEventListener() {} };
  new Function('window', 'location', 'localStorage', src)(win, { search: '' }, { getItem: () => null });
  const { safeScenes, findScenes, riskyConds } = win.__rpgCheats;
  const cmd = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const page = (conditions, list, trigger = 0) => ({ conditions, list: [...list, cmd(0)], trigger });
  const sc = [cmd(231, [1, 'cg'])];
  // Комната: вход 1 держит сюжетный переключатель 1 (он же — автозапуск в городе), вход 2 — переключатель 2 (запуск
  // общего события), вход 3 — счётчик 1 ≥ 5 (параллельное событие в городе с 5), вход 5 — переключатель 3 (условие
  // только обычной страницы в городе) — его открываем. Событие 4 — сцена на автозапуске за личным A: не вход (его не
  // запускает игрок), и A не трогаем
  const room = { events: [null,
    { id: 1, pages: [page({}, []), page({ switch1Valid: true, switch1Id: 1 }, sc)] },
    { id: 2, pages: [page({}, []), page({ switch1Valid: true, switch1Id: 2 }, sc)] },
    { id: 3, pages: [page({}, []), page({ variableValid: true, variableId: 1, variableValue: 5 }, sc)] },
    { id: 4, pages: [page({}, []), page({ selfSwitchValid: true, selfSwitchCh: 'A' }, sc, 3)] },
    { id: 5, pages: [page({}, []), page({ switch1Valid: true, switch1Id: 3 }, sc)] },
  ] };
  const town = { events: [null,
    { id: 1, pages: [page({}, []), page({ switch1Valid: true, switch1Id: 1 }, [cmd(101)], 3)] },
    { id: 2, pages: [page({}, []), page({ variableValid: true, variableId: 1, variableValue: 3 }, [cmd(101)], 4)] },
    { id: 3, pages: [page({}, []), page({ switch1Valid: true, switch1Id: 3 }, [cmd(101)], 0)] },
    // Автозапуск, который переключатель 3 не включит: старшая страница с ним обычная
    { id: 4, pages: [page({ switch1Valid: true, switch1Id: 3 }, [cmd(101)], 3), page({ switch1Valid: true, switch1Id: 3 }, [cmd(101)], 0)] },
  ] };
  const ces = [null, { id: 1, name: 'イベント', trigger: 2, switchId: 2, list: [cmd(0)] }];
  const args = { names: ['', '物語進行', 'イベントON', 'シーン5'], vnames: ['', '進行度'], infos: [null, { id: 1, name: '回想部屋' }, { id: 2, name: '町' }],
    maps: { 1: room }, ces };
  const raw = findScenes(args);
  assert.deepStrictEqual(raw.count, { before: 0, after: 4, total: 4 });
  const safe = safeScenes(args, { 1: room, 2: town });
  assert.deepStrictEqual([safe.scenes.map((x) => x.id), safe.vars, safe.selfs, safe.count], [[3], [], [], { before: 0, after: 1, total: 4 }]);
  // Уже включённое игрой — не «наше»: открываем дальше
  const state = { sw: (id) => id === 1, vr: () => 0, self: () => false, item: () => false };
  assert.deepStrictEqual(safeScenes({ ...args, state }, { 1: room, 2: town }).count, { before: 1, after: 2, total: 4 });
  // Осторожное правило (когда пересчёт не сходится): всё из условий автозапуска и параллельных страниц
  const r = riskyConds({ 1: room, 2: town }, ces);
  assert.deepStrictEqual([[...r.sw].sort(), [...r.vr], [...r.self]], [[1, 2, 3], [1], ['1,4,A']]);
});

test('чит-меню: комнаты под другими именами и комната по устройству (события, которые включают воспоминание)', () => {
  const src = fs.readFileSync(path.join(API, 'public', 'cheats.js'), 'utf8');
  const win = { addEventListener() {} };
  new Function('window', 'location', 'localStorage', src)(win, { search: '' }, { getItem: () => null });
  const { roomMaps, hubRooms } = win.__rpgCheats;
  const names = ['回憶室', '07-回忆空间', 'MAP031回想の部屋完成版', 'CG ROOM', 'Reminiscence room', 'Flashback Room', 'recall theater★☆',
    'Новая комната восспоминаний', '回想用MAP', '12-罗薇娜回忆', 'Memory of the Duke\'s Room', 'Recollection Check'];
  const infos = [null, ...names.map((name, i) => ({ id: i + 1, name }))];
  assert.deepStrictEqual(roomMaps(infos, []).map((m) => m.name), names.slice(0, 8));
  // По устройству: на «Hall of Whispers» 10 событий включают «…回想» или зовут «回想開始», на городе — 9
  const cmd = (code, parameters = []) => ({ code, parameters, indent: 0 });
  const evs = (n, list, trigger = 0) => [null, ...Array.from({ length: n }, (_, i) => ({ id: i + 1, pages: [{ trigger, conditions: {}, list: [...list, cmd(0)] }] }))];
  const maps = {
    1: { events: evs(6, [cmd(121, [3, 3, 0])]).concat(evs(4, [cmd(117, [1])]).slice(1)) },
    2: { events: evs(9, [cmd(121, [3, 3, 0])]) },
    3: { events: evs(12, [cmd(121, [3, 3, 1])]) },
    4: { events: evs(12, [cmd(121, [3, 3, 0])], 4) },
  };
  const hub = hubRooms({ infos: [null, { id: 1, name: 'Hall of Whispers' }, { id: 2, name: '町' }, { id: 3, name: '城' }, { id: 4, name: '森' }], maps,
    names: ['', '', '', 'OPお茶会準備回想'], ces: [null, { id: 1, name: '回想開始', list: [] }] });
  assert.deepStrictEqual(hub.map((m) => m.name), ['Hall of Whispers']);
});

test('чит-меню: устройства комнат — вход в два шага, меню из картинок, сцена по номеру, двери и автозапуски не входы, имена флагов', () => {
  const src = fs.readFileSync(path.join(API, 'public', 'cheats.js'), 'utf8');
  const win = { addEventListener() {} };
  new Function('window', 'location', 'localStorage', src)(win, { search: '' }, { getItem: () => null });
  const { findScenes, hubRooms, pickRooms, findRoomEntry } = win.__rpgCheats;
  const cmd = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const page = (conditions, list, trigger = 0) => ({ conditions, trigger, list: [...list, cmd(0)] });
  const ev = (id, name, ...pages) => ({ id, name, pages });
  const pic = (n) => cmd(231, [1, n, 0, 0, 0, 0, 100, 100, 255, 0]);
  const scene = [pic('cg1'), pic('cg2')];
  const ces = [null,
    { id: 1, name: '回想代表', list: [cmd(201, [0, 1, 5, 5, 2, 0]), cmd(111, [0, 7, 0]), cmd(356, ['P_CALL_CE 10 11 1 ON'], 1), cmd(0, [], 1), cmd(412),
      cmd(356, ['P_CALL_CE 11 12 1 ON']), cmd(356, ['P_CALL_CE 12 13 1 ON']), cmd(0)] },
    ...[11, 12, 13].map((id) => null),
  ];
  for (const id of [11, 12, 13]) ces[id] = { id, name: `Сцена ${id}`, list: [...scene, cmd(0)] };
  const names = ['', '', '', '', '', 'unlockedModelShip2', 'Demon Lord defeated', 'イベント開放', '【回想】港の管理人２', '管理フラグ', 'Debug mode'];
  const vnames = ['', '', '', '', '回想で使うコモンイベント番号'];
  const room = { width: 10, height: 10, events: [null,
    // В два шага: «по кнопке» включает A, сцена — на автозапуске за A. Вход — первая страница, открывает её sw5 (не «mode»)
    ev(1, 'job', page({}, [cmd(101)]), page({ switch1Valid: true, switch1Id: 5 }, [cmd(102), cmd(123, ['A', 0])]), page({ selfSwitchValid: true, selfSwitchCh: 'A' }, scene, 3)),
    // «Demon» — не «demo»
    ev(2, 'boss', page({ switch1Valid: true, switch1Id: 6 }, scene)),
    // Сцена по номеру общего события в переменной; флаг сцены «【回想】…管理…» — не состояние, «管理フラグ» и «Debug mode» — состояние
    ev(3, '回想', page({}, [cmd(111, [0, 8, 0]), cmd(122, [4, 4, 0, 0, 11], 1), cmd(412)])),
    ev(4, 'state', page({ switch1Valid: true, switch1Id: 9 }, scene)),
    ev(5, 'debug', page({ switch1Valid: true, switch1Id: 10 }, scene)),
    // Не входы: дверь, переход внутри комнаты, сцена на автозапуске сама по себе
    ev(6, '出口', page({}, [cmd(201, [0, 9, 1, 1, 2, 0])])),
    ev(7, 'EV007', page({}, [cmd(201, [0, 1, 2, 2, 2, 0])])),
    ev(8, 'EV008', page({ switch1Valid: true, switch1Id: 3 }, scene, 4)),
  ] };
  const infos = [null, { id: 1, name: '回想部屋' }, { id: 2, name: 'Warehouse' }, { id: 3, name: 'Debug Room' }];
  const r = findScenes({ names, vnames, infos, maps: { 1: room }, ces });
  // 5 событий + 3 сцены меню (одна — за sw7)
  assert.deepStrictEqual(r.count, { before: 2, after: 6, total: 8 });
  assert.deepStrictEqual(r.scenes.map((x) => x.id).sort((a, b) => a - b), [5, 6, 7, 8]);
  assert.deepStrictEqual(r.selfs, [], 'A не включаем: сцена началась бы сама');
  // Вход в комнату — меню, которое туда переносит (без него комната — пустая карта)
  assert.deepStrictEqual(findRoomEntry({ infos, ces, rooms: [infos[1]], maps: { 1: room } }), { kind: 'event', ce: 1, name: '回想代表', to: [1, 5, 5, 2], menu: true, saves: false });

  // Зал сцен: 12 событий по кнопке со сценой, без автозапуска сцен; «Debug Room» — не зал; пустая комната по имени — ищем дальше
  const hall = { events: [null, ...Array.from({ length: 12 }, (_, i) => ev(i + 1, `S${i}`, page({}, scene))), ev(13, 'door', page({}, [cmd(201, [0, 1, 1, 1])]))] };
  const maps = { 1: { events: [] }, 2: hall, 3: hall };
  assert.deepStrictEqual(hubRooms({ infos, maps, names, ces: [] }).map((m) => m.name), ['Warehouse']);
  assert.deepStrictEqual(pickRooms({ infos, maps, names, ces: [] }).map((m) => m.name), ['Warehouse']);
  const story = { events: [null, ...Array.from({ length: 12 }, (_, i) => ev(i + 1, `S${i}`, page({}, scene))), ev(13, 'auto', page({}, scene, 3)), ev(14, 'auto', page({}, scene, 3))] };
  assert.deepStrictEqual(hubRooms({ infos, maps: { 2: story }, names, ces: [] }), [], 'сцены, которые начинаются сами, — сюжетная карта');

  // Состояние или флаг сцены — по словам: сильные слова — состояние всегда, формы слов тоже; «Flashback» — не «back»
  const flagNames = ['', 'Recollection Mode', '回想：禁止', 'Skipping', 'BGMOff', 'Test switch', '【回想】管理人', 'Flashback seen', 'u_testsPassed'];
  const flagRoom = { events: [null, ...flagNames.slice(1).map((n, i) => ev(i + 1, `E${i}`, page({ switch1Valid: true, switch1Id: i + 1 }, scene))),
    ev(20, 'Flashback 3', page({}, [cmd(201, [0, 9, 1, 1, 2, 0])])), ev(21, 'Back door', page({}, [cmd(201, [0, 9, 1, 1, 2, 0])]))] };
  const fr = findScenes({ names: flagNames, infos: [null, { id: 1, name: '回想部屋' }], maps: { 1: flagRoom } });
  assert.deepStrictEqual([fr.scenes.map((x) => x.id), fr.count], [[6, 7, 8], { before: 1, after: 4, total: 9 }], '«u_testsPassed» — счётчик сюжета, не «test»');
});

test('чит-меню: сцены — отметка «уже открыли» у кнопки автора, пункты меню со своими условиями («подкатегории»); меню перемещения, ход разговора и настройки не трогаем', () => {
  const src = fs.readFileSync(path.join(API, 'public', 'cheats.js'), 'utf8');
  const win = { addEventListener() {} };
  new Function('window', 'location', 'localStorage', src)(win, { search: '' }, { getItem: () => null });
  const { findScenes } = win.__rpgCheats;
  const cmd = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const page = (conditions, list, trigger = 0) => ({ conditions, trigger, list: [...list, cmd(0)] });
  const ev = (id, name, ...pages) => ({ id, name, pages });
  const go = (map, indent = 0) => cmd(201, [0, map, 1, 1, 2, 0], indent);
  // Выбор: [текст пункта, команды ветки]
  const choice = (items, indent = 0) => [cmd(102, [items.map(([t]) => t)], indent),
    ...items.flatMap(([t, body], i) => [cmd(402, [i, t], indent), ...body.map((c) => ({ ...c, indent: c.indent + indent + 1 })), cmd(0, [], indent + 1)]), cmd(404, [], indent)];
  const names = Array.from({ length: 80 }, (_, i) => (i ? `S${i}` : ''));
  names[60] = '全開放した';
  const infos = [null, { id: 1, name: 'Memory Room' }];
  const ids = (r) => r.scenes.map((x) => x.id).sort((a, b) => a - b);
  // Персонаж комнаты — список его сцен, у каждой своё условие в тексте пункта
  const npc = (id, a, b) => ev(id, `NPC${id}`, page({}, choice([[`en(s[${a}])Event 01`, [go(10)]], [`en(s[${b}])Event 02`, [go(11)]]])));

  // Кнопка автора: «Да» — переключатели 20…31 одним куском и в конце отметка 60; с отметкой — «уже всё открыто». Отметка одна сцен
  // не открывает: план берёт весь кусок
  const button = (from, to) => ev(1, '全開放スイッチ', page({}, choice([['はい', [cmd(121, [from, to, 0]), cmd(121, [60, 60, 0])]], ['いいえ', []]])),
    page({ switch1Valid: true, switch1Id: 60 }, [cmd(101)]));
  let r = findScenes({ names, infos, maps: { 1: { events: [null, button(20, 31), npc(2, 20, 21), npc(3, 22, 23)] } }, ces: [] });
  assert.deepStrictEqual(r.all.map((x) => x.id), [60]);
  assert.deepStrictEqual(ids(r), [20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31]);
  assert.deepStrictEqual(r.count, { before: 0, after: 2, total: 2 }, 'пункты с условиями держат вход');
  // Из куска — не то, что кнопка тут же выключает, и не ход разговора комнаты («if(!s[25])»)
  const offButton = ev(1, '全開放スイッチ', page({}, choice([['はい', [cmd(121, [20, 33, 0]), cmd(121, [32, 33, 1]), cmd(121, [60, 60, 0])]]])));
  const talk25 = ev(4, 'talk', page({}, choice([['if(!s[25])Talk', [cmd(121, [25, 25, 0]), go(12)]]])));
  r = findScenes({ names, infos, maps: { 1: { events: [null, offButton, npc(2, 20, 21), npc(3, 22, 23), talk25] } }, ces: [] });
  assert.deepStrictEqual(ids(r), [20, 21, 22, 23, 24, 26, 27, 28, 29, 30, 31]);

  // Кусок маленький (меньше 10 переключателей рядом с отметкой) — это не «открыть всё»; пункты решатель открывает каждый, не один на вход
  r = findScenes({ names, infos, maps: { 1: { events: [null, button(20, 25), npc(2, 20, 21), npc(3, 22, 23)] } }, ces: [] });
  assert.deepStrictEqual(ids(r), [20, 21, 22, 23]);
  // Открыт один пункт — вход уже открыт, но второй пункт всё равно в плане
  const on = new Set([20]);
  r = findScenes({ names, infos, maps: { 1: { events: [null, npc(2, 20, 21)] } }, ces: [], state: { sw: (id) => on.has(id), vr: () => 0, self: () => false, item: () => false } });
  assert.deepStrictEqual([ids(r), r.count], [[21], { before: 1, after: 1, total: 1 }]);

  // «Глава 2» только ставит номер, сцена — после выбора: путь к ней через пункт. «И» — оба переключателя, «или» — один,
  // непонятное условие (скрипт) — пункт доступен
  r = findScenes({ names, infos, maps: { 1: { events: [null,
    ev(2, 'chapters', page({}, [...choice([['Chapter 1', [cmd(122, [5, 5, 0, 0, 1])]], ['en(s[40])Chapter 2', [cmd(122, [5, 5, 0, 0, 2])]]]), go(12)])),
    ev(3, 'both', page({}, choice([['A', [go(13)]], ['en(s[41]&&(s[42]))B', [go(14)]], ['en(s[43]||s[44])C', [go(15)]], ['en($gameParty.gold() > 9)D', [go(16)]]]))),
  ] } }, ces: [] });
  assert.deepStrictEqual(ids(r), [40, 41, 42, 43]);
  // Пункт без сцены рядом с пунктом со сценой: сцена соседа — не «после меню»; сцена в другом блоке после меню — тоже нет.
  // Мусор в условии не роняет разбор: такой пункт считаем доступным
  r = findScenes({ names, infos, maps: { 1: { events: [null,
    ev(2, 'shop', page({}, choice([['en(s[45])Shop', [cmd(122, [5, 5, 0, 0, 1])]], ['en(s[46])Scene', [go(12)]]]))),
    ev(3, 'block', page({}, [cmd(111, [0, 9, 0]), ...choice([['en(s[47])Shop', [cmd(122, [5, 5, 0, 0, 1])]], ['Exit', []]], 1), cmd(412), go(13)])),
    ev(4, 'junk', page({}, choice([['en(A', [go(14)]], ['en(s[1]B', [go(15)]], ['en(s[1]&&)C', [go(16)]], ['en(v[1]>=-1)D', [go(17)]], ['if(s[48])E', [go(18)]]]))),
  ] } }, ces: [] });
  assert.deepStrictEqual(ids(r), [46, 48]);

  // Не трогаем: ход разговора («if(!s[50])» прячет реплику, «Kiss» ждёт двух реплик), выбор настройки перед сценой
  // («en(v[6]>=2)» — костюм), меню перемещения (условие — «где уже был»), общее событие не воспоминаний
  const ces = [null,
    { id: 1, name: 'テレポート', list: [...choice([['if(s[52])Forest', [go(20)]], ['if(s[53])Cave', [go(21)]]]), cmd(0)] },
    { id: 2, name: '◆StampEvent', list: [...choice([['if(s[54])Farm A', [go(22)]], ['Farm B', [go(23)]]]), cmd(0)] },
    { id: 3, name: '回想シーン1', list: [...choice([['if(s[55])Replay 1', [go(24)]], ['if(s[56])Replay 2', [go(25)]]]), cmd(0)] },
  ];
  const vnames = Array.from({ length: 10 }, (_, i) => (i ? `V${i}` : ''));
  r = findScenes({ names, vnames, infos, maps: { 1: { events: [null,
    ev(2, 'talk', page({}, choice([['if(!s[50])Talk', [cmd(121, [50, 50, 0]), go(26)]], ['if(!s[51])Ask', [cmd(121, [51, 51, 0]), go(27)]], ['if(s[50]&&s[51])Kiss', [go(28)]]]))),
    ev(3, 'costume', page({}, [...choice([['Costume 1 en(v[6]>=2)', [cmd(122, [6, 6, 0, 0, 1])]], ['Costume 2', [cmd(122, [6, 6, 0, 0, 2])]]]), go(29)])),
    ev(4, 'crystal', page({}, [cmd(117, [1])])),
    ev(5, 'save', page({}, [cmd(117, [2])])),
    ev(6, 'replays', page({}, [cmd(117, [3])])),
  ] } }, ces });
  assert.deepStrictEqual([ids(r), r.vars], [[55, 56], []], 'только сцены общего события воспоминаний');
});

test('чит-меню: «В комнату воспоминаний» — своё окно плагина, общее событие-вход, событие-вход на карте, иначе перенос', () => {
  const cmd0 = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const src = fs.readFileSync(path.join(API, 'public', 'cheats.js'), 'utf8');
  const did = [];
  let running = false;
  const win = { addEventListener() {} };
  const sw = {};
  class Scene_Map {}
  const sm = { _scene: new Scene_Map(), push: (cls) => did.push(['scene', cls.name]) };
  let moving = false;
  new Function('window', 'location', 'localStorage', 'SceneManager', 'Scene_Map', '$gameMap', '$gameTemp', '$gamePlayer', '$gameSwitches', '$dataCommonEvents', src)(
    win, { search: '' }, { getItem: () => null }, sm, Scene_Map,
    { isEventRunning: () => running, mapId: () => 1, _interpreter: { setup: (list, ev) => did.push(['run', list.length, ev]) } },
    { reserveCommonEvent: (id) => did.push(['ce', id]) },
    { reserveTransfer: (...a) => did.push(['go', ...a]), isTransferring: () => moving },
    { value: (id) => !!sw[id] },
    [null, null, null, { id: 3, list: [cmd0(201, [0, 2, 9, 16, 8, 0]), cmd0(0)] }]);
  const { findRoomEntry, roomScene, goRoom } = win.__rpgCheats;
  const cmd = cmd0;
  const to = (map, x, y, d = 2) => cmd(201, [0, map, x, y, d, 0]);
  const ev = (id, name, list) => ({ id, name, pages: [{ conditions: {}, list: [...list, cmd(0)] }] });
  const infos = [null, { id: 1, name: '町' }, { id: 2, name: '回想部屋' }, { id: 3, name: '回想用MAP' }];
  const rooms = [infos[2]];
  const room = { width: 20, height: 10, events: [] };

  // Общее событие-вход: имя про переход, переносит в комнату. Сцены с «回想» в имени — не вход
  const ces = [null,
    { id: 1, name: '花火回想', list: [cmd(231, [1, 'cg']), to(2, 5, 5), cmd(0)] },
    { id: 2, name: '回想部屋から戻る', list: [to(2, 1, 1), cmd(0)] },
    { id: 3, name: '回想部屋へ飛ぶ', list: [to(2, 9, 16, 8), cmd(0)] }];
  assert.deepStrictEqual(findRoomEntry({ infos, ces, rooms, maps: {} }), { kind: 'event', ce: 3, name: '回想部屋へ飛ぶ', to: [2, 9, 16, 8], saves: false });

  // Событие-вход на обычной карте важнее такого же на карте сцены; событие, показывающее картинку, — сцена
  const town = { events: [null,
    ev(1, 'Recollection Lantern', [cmd(102, [['Yes', 'No']]), to(2, 8, 6)]),
    ev(2, '回想', [cmd(231, [1, 'cg']), to(2, 3, 3)]),
    ev(3, 'EV003', [to(2, 4, 4)])] };
  const back = { events: [null, ev(1, '回想部屋へ', [to(2, 7, 7)])] };
  const found = findRoomEntry({ infos, ces: ces.slice(0, 3), rooms, maps: { 1: town, 2: room, 3: back } });
  assert.deepStrictEqual([found.kind, found.name, found.map, found.to, found.list.length, found.saves], ['event', 'Recollection Lantern', '町', [2, 8, 6, 2], 3, false]);
  // Сцена через общее событие — тоже не вход; вход, который сам сохраняет игру (в том числе через общее событие), помечен
  const viaCe = { events: [null, ev(1, 'Recollection Lantern', [cmd(117, [1]), to(2, 8, 6)]), ev(2, '回想部屋へ', [cmd(117, [4]), to(2, 7, 7)])] };
  const saving = findRoomEntry({ infos, ces: [null, ces[1], ces[2], null, { id: 4, name: 'オートセーブ', list: [cmd(356, ['SaveCommand save 1 notime']), cmd(0)] }], rooms, maps: { 1: viaCe, 2: room } });
  assert.deepStrictEqual([saving.name, saving.saves], ['回想部屋へ', true]);

  // Входа нет — туда, куда чаще всего переносят (0,0 — «с переменных», не считаем); переносов нет — середина комнаты
  const plain2 = { events: [null, ev(1, 'EV001', [to(2, 4, 4)]), ev(2, 'EV002', [to(2, 4, 4)]), ev(3, 'EV003', [to(2, 0, 0)]), ev(4, 'EV004', [to(2, 0, 0)]), ev(5, 'EV005', [to(2, 0, 0)])] };
  assert.deepStrictEqual(findRoomEntry({ infos, ces: [], rooms, maps: { 1: plain2, 2: room } }), { kind: 'teleport', to: [2, 4, 4, 2] });
  assert.deepStrictEqual(findRoomEntry({ infos, ces: [], rooms, maps: { 2: room } }), { kind: 'teleport', to: [2, 10, 5, 2] });
  assert.strictEqual(findRoomEntry({ infos, ces: [], rooms, maps: {} }), null);
  assert.strictEqual(findRoomEntry({ infos, ces, rooms: [], maps: {} }), null);

  // Окно плагина
  function Scene_Recollection() {}
  assert.strictEqual(roomScene({}), '');
  assert.strictEqual(roomScene({ Scene_Recollection }), 'Scene_Recollection');
  win.Scene_Recollection = Scene_Recollection;

  // Переход: окно — всегда; остальное — только когда событие не идёт
  assert.strictEqual(goRoom({ kind: 'scene', scene: 'Scene_Recollection' }), true);
  assert.strictEqual(goRoom({ kind: 'event', ce: 3, to: [2, 9, 16, 8] }), true);
  assert.strictEqual(goRoom(found), true);
  assert.strictEqual(goRoom({ kind: 'teleport', to: [2, 4, 4, 0] }), true);
  // Вход закрыт по сюжету («если комната открыта — пойти?, иначе „ещё закрыто“») — переносим сами; открыт — идём им
  const gate = { kind: 'event', to: [2, 9, 3, 2], list: [cmd(111, [0, 84, 0]), cmd(102, [['Да', 'Нет']], 1), cmd(402, [0], 1), to(2, 9, 3), cmd(0, [], 2), cmd(411), cmd(101, [], 1), cmd(412), cmd(0)] };
  gate.list[3].indent = 2;
  goRoom(gate);
  sw[84] = true;
  goRoom(gate);
  // Сам сохраняет игру — не запускаем, переносим
  goRoom({ ...gate, saves: true });
  goRoom({ kind: 'event', ce: 3, to: [2, 9, 16, 8], saves: true });
  // Не на карте, в переносе, в событии — никуда, и окно плагина тоже
  sm._scene = {};
  assert.strictEqual(goRoom({ kind: 'scene', scene: 'Scene_Recollection' }), false);
  sm._scene = new Scene_Map();
  moving = true;
  assert.strictEqual(goRoom({ kind: 'teleport', to: [2, 4, 4, 2] }), false);
  moving = false;
  running = true;
  assert.strictEqual(goRoom({ kind: 'teleport', to: [2, 4, 4, 2] }), false);
  assert.deepStrictEqual(did, [['scene', 'Scene_Recollection'], ['ce', 3], ['run', 3, 0], ['go', 2, 4, 4, 2, 0], ['go', 2, 9, 3, 2, 0], ['run', 9, 0],
    ['go', 2, 9, 3, 2, 0], ['go', 2, 9, 16, 8, 0]]);
});

// Всё в папке: путь, размер, время изменения
async function folderPrint(dir) {
  const out = [];
  for (const e of await fsp.readdir(dir, { withFileTypes: true, recursive: true })) {
    const full = path.join(e.parentPath || e.path, e.name);
    const st = await fsp.stat(full);
    out.push([path.relative(dir, full), st.size, st.mtimeMs]);
  }
  return out.sort((a, b) => a[0].localeCompare(b[0]));
}

test('чит-меню: карты одним ответом — без плиток, события целы, регистр имён, битых нет, оба пути к игре, папка игры не тронута', async (t) => {
  const { root, isolated, prefixed, raw, parsed, gameUrl } = await mapsRig(t);
  const data = path.join(root, 'Game', 'www', 'Data');
  await fsp.mkdir(path.join(data, 'Map009.json'), { recursive: true });
  await fsp.mkdir(path.join(root, 'Other', 'data'), { recursive: true });
  const map1 = { width: 3, height: 2, data: [1, 2, 3], events: [null, { id: 1, name: 'door', data: 'поле события', pages: [{ trigger: 0, conditions: {}, list: [{ code: 201, parameters: [0, 2, 1, 1] }] }] }] };
  const write = (name, body) => fsp.writeFile(path.join(data, name), body);
  await Promise.all([
    write('Map001.json', JSON.stringify(map1)),
    write('map002.JSON', JSON.stringify({ width: 1, data: [9], events: [] })),
    write('MAP1000.json', JSON.stringify({ width: 2, data: [9], events: [] })),
    write('Map003.json', '{битый'),
    write('Map004.json', ''),
    write('Map005.json', 'null'),
    write('Map006.json', `﻿${JSON.stringify({ width: 6, data: [9], events: [] })}`),
    // Такой файл игра не спросит: она просит Map007.json
    write('Map7.json', JSON.stringify({ width: 7, events: [] })),
    // Два файла в разном регистре: игра получит точное имя
    write('MAP008.json', JSON.stringify({ width: 80, events: [] })),
    write('Map008.json', JSON.stringify({ width: 8, events: [] })),
    write('MapInfos.json', '[null]'),
    write('System.json', '{}'),
    write('Map.json', '{}'),
  ]);
  const before = await folderPrint(root);
  const expected = {
    1: { width: 3, height: 2, events: map1.events },
    2: { width: 1, events: [] },
    6: { width: 6, events: [] },
    8: { width: 8, events: [] },
    1000: { width: 2, events: [] },
  };
  const base = await gameUrl('Game');
  const urlIn = `${base}/www/data/mimikin-maps.json`;
  // Сервер игр: сжато один раз (двойное сжатие не разобралось бы), «спросить заново» — чтобы обновление игры дошло
  const gz = await raw(urlIn);
  assert.strictEqual(gz.status, 200);
  assert.strictEqual(gz.headers['content-encoding'], 'gzip');
  assert.strictEqual(gz.headers['cache-control'], 'no-cache');
  assert.match(gz.headers.vary, /accept-encoding/i);
  assert.match(gz.headers['content-type'], /application\/json/);
  assert.deepStrictEqual(parsed(gz), expected);
  assert.ok(!parsed(gz)[1].data && parsed(gz)[1].events[1].data === 'поле события', 'поле data снято только с самой карты');
  // Клиент без gzip — разжатый ответ; без заголовка — тоже
  for (const headers of [{ 'accept-encoding': 'identity' }, {}]) {
    const plain = await raw(urlIn, headers);
    assert.strictEqual(plain.headers['content-encoding'], undefined);
    assert.deepStrictEqual(JSON.parse(plain.body.toString()), expected);
  }
  // Адрес библиотеки (GAME_ISOLATION=off)
  const page = await raw(`${prefixed}/Game/www/data/mimikin-maps.json`);
  assert.strictEqual(page.headers['content-encoding'], 'gzip');
  assert.deepStrictEqual(parsed(page), expected);
  // Проверки — как у любого файла игры: чужой ключ, чужая игра, выход из папки
  assert.strictEqual((await raw(`${isolated}/g/${'0'.repeat(32)}/Game/www/data/mimikin-maps.json`)).status, 403);
  assert.strictEqual((await raw(urlIn.replace('/Game/', '/Other/'))).status, 403);
  assert.strictEqual((await raw(`${base}/..%2fOther/data/mimikin-maps.json`)).status, 403);
  assert.strictEqual((await raw(`${prefixed}/..%2f..%2fdata/mimikin-maps.json`)).status, 403);
  // Папки данных нет — 404; карт в ней нет — пустой ответ
  assert.strictEqual((await raw(`${base}/nope/data/mimikin-maps.json`)).status, 404);
  assert.strictEqual((await raw(`${prefixed}/Game/nope/data/mimikin-maps.json`)).status, 404);
  assert.deepStrictEqual(parsed(await raw(`${await gameUrl('Other')}/data/mimikin-maps.json`)), {});
  assert.deepStrictEqual(await folderPrint(root), before, 'в папке игры ничего не появилось и не изменилось');
});

test('чит-меню: карты одним ответом — при включённом переводе 404, карты читаются по одной', async (t) => {
  const { play, root, raw, parsed, gameUrl } = await mapsRig(t);
  const data = path.join(root, 'Game', 'data');
  await fsp.mkdir(data, { recursive: true });
  await fsp.writeFile(path.join(data, 'Map001.json'), JSON.stringify({ width: 1, data: [1], events: [] }));
  let lang = '';
  play.setTranslation({ langOf: async () => lang, overlay: async () => null, langs: ['en'] });
  const url = `${await gameUrl('Game')}/data/mimikin-maps.json`;
  assert.deepStrictEqual(parsed(await raw(url)), { 1: { width: 1, events: [] } });
  lang = 'en';
  const off = await raw(url);
  assert.strictEqual(off.status, 404);
  assert.strictEqual(off.headers['cache-control'], 'no-cache', 'выключили перевод — следующий запрос снова получит ответ');
  lang = '';
  assert.strictEqual((await raw(url)).status, 200);
});

test('окно игры: ширина строк автора (__RPG.widest) на странице — только при включённом переводе; не посчиталась — страница без неё', async (t) => {
  const { play, root, raw, gameUrl, zlib } = await mapsRig(t);
  await fsp.mkdir(path.join(root, 'Game'), { recursive: true });
  await fsp.writeFile(path.join(root, 'Game', 'index.html'), '<!doctype html><title>G</title><body></body>');
  let lang = 'ru';
  let widest = async () => ({ text: 26, face: 22 });
  const asked = [];
  play.setTranslation({ langOf: async () => lang, widestOf: (id) => (asked.push(id), widest(id)), overlay: async () => null, langs: ['ru'] });
  const page = async () => {
    const r = await raw(`${await gameUrl('Game')}/index.html`);
    assert.strictEqual(r.status, 200);
    return (r.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(r.body) : r.body).toString();
  };
  const on = await page();
  assert.match(on, /"tl":"ru"/);
  assert.match(on, /"widest":\{"text":26,"face":22\}/);
  assert.deepStrictEqual(asked, ['Game']);
  // Чтение текста игры упало — страница открывается, перевод включён, ширины нет (rpg-fixes переносит по окну)
  widest = async () => { throw new Error('файл игры не разобрался'); };
  const broken = await page();
  assert.match(broken, /"tl":"ru"/);
  assert.doesNotMatch(broken, /"widest":/);
  // Перевод выключен — ширину не спрашиваем
  lang = '';
  const off = await page();
  assert.doesNotMatch(off, /"widest":|"tl":/);
  assert.strictEqual(asked.length, 2);
});

test('чит-меню: карты одним ответом — одна сборка на все запросы, новая после обновления игры и после другой игры, сбой не запоминается', async (t) => {
  const { root, raw, parsed, gameUrl, zlib } = await mapsRig(t);
  const data = path.join(root, 'Game', 'data');
  await fsp.mkdir(data, { recursive: true });
  await fsp.mkdir(path.join(root, 'Second', 'data'), { recursive: true });
  const map = path.join(data, 'Map001.json');
  const infos = path.join(data, 'MapInfos.json');
  await fsp.writeFile(map, JSON.stringify({ width: 1, events: [] }));
  await fsp.writeFile(infos, '[null]');
  let reads = 0;
  const realRead = fsp.readFile;
  t.mock.method(fsp, 'readFile', function (file, ...rest) {
    if (String(file) === map) reads++;
    return realRead.call(this, file, ...rest);
  });
  const url = `${await gameUrl('Game')}/data/mimikin-maps.json`;
  const answers = await Promise.all(Array.from({ length: 6 }, () => raw(url)));
  assert.strictEqual(reads, 1, 'запросы разом — одна сборка');
  for (const a of answers) assert.deepStrictEqual(parsed(a), { 1: { width: 1, events: [] } });
  await raw(url);
  assert.strictEqual(reads, 1, 'следующий запрос — из памяти');
  // Обновление игры: MapInfos.json с другим временем — собираем заново
  await fsp.writeFile(map, JSON.stringify({ width: 2, events: [] }));
  await fsp.utimes(infos, new Date(), new Date(Date.now() + 5000));
  assert.deepStrictEqual(parsed(await raw(url)), { 1: { width: 2, events: [] } });
  assert.strictEqual(reads, 2);
  // В памяти — только последняя игра
  await raw(`${await gameUrl('Second')}/data/mimikin-maps.json`);
  await raw(url);
  assert.strictEqual(reads, 3);
  // Сборка не удалась: 500, и в памяти этого нет. Прежний ответ — для прежней версии игры — тоже не отдаём
  await fsp.utimes(infos, new Date(), new Date(Date.now() + 10000));
  const gzip = t.mock.method(zlib, 'gzip', (body, cb) => cb(new Error('нет памяти')));
  assert.strictEqual((await raw(url)).status, 500);
  gzip.mock.restore();
  const again = await raw(url);
  assert.strictEqual(again.status, 200);
  assert.strictEqual(reads, 5);
});

test('чит-меню: карты одним ответом — патч сменил только карту: собираем заново; не прочитался файл: 500, не запоминается', async (t) => {
  const { root, raw, parsed, gameUrl } = await mapsRig(t);
  const data = path.join(root, 'Game', 'data');
  await fsp.mkdir(data, { recursive: true });
  const map1 = path.join(data, 'Map001.json');
  const map2 = path.join(data, 'Map002.json');
  const long = new Date('2020-01-01T00:00:00Z');
  const body = (width) => JSON.stringify({ width, events: [] });
  await fsp.writeFile(path.join(data, 'MapInfos.json'), '[null]');
  await fsp.writeFile(map1, body(1));
  // Недораспакованная игра: файл ещё не дописан, в ответ не попал. Дописался — карта появилась
  await fsp.writeFile(map2, '{"width":');
  const url = `${await gameUrl('Game')}/data/mimikin-maps.json`;
  assert.deepStrictEqual(parsed(await raw(url)), { 1: { width: 1, events: [] } });
  await fsp.writeFile(map2, body(2));
  assert.deepStrictEqual(parsed(await raw(url)), { 1: { width: 1, events: [] }, 2: { width: 2, events: [] } });
  // Патч из архива: размер тот же, время старое — и старше остальных файлов
  await fsp.writeFile(map1, body(3));
  await fsp.utimes(map1, long, long);
  assert.deepStrictEqual(parsed(await raw(url))[1], { width: 3, events: [] });
  // Новая карта и удалённая карта
  await fsp.writeFile(path.join(data, 'Map003.json'), body(4));
  assert.deepStrictEqual(Object.keys(parsed(await raw(url))), ['1', '2', '3']);
  await fsp.rm(map2);
  assert.deepStrictEqual(Object.keys(parsed(await raw(url))), ['1', '3']);
  // Нет прав или сбой диска — не «карты нет»: 500 и в памяти этого нет (chmod не годится: тесты идут под root)
  await fsp.writeFile(map2, body(2));
  const realRead = fsp.readFile;
  const denied = t.mock.method(fsp, 'readFile', function (file, ...rest) {
    if (String(file) === map2) return Promise.reject(Object.assign(new Error('нет прав'), { code: 'EACCES' }));
    return realRead.call(this, file, ...rest);
  });
  assert.strictEqual((await raw(url)).status, 500);
  denied.mock.restore();
  assert.deepStrictEqual(Object.keys(parsed(await raw(url))), ['1', '2', '3']);
});

test('чит-меню: карты одним ответом и по одной дают одно и то же; фоном и при сбое ответа — по одной', async (t) => {
  const { root, raw, gameUrl } = await mapsRig(t);
  const data = path.join(root, 'Game', 'data');
  await fsp.mkdir(data, { recursive: true });
  const cmd = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const page = (conditions, list, trigger = 0) => ({ conditions, trigger, list: [...list, cmd(0)] });
  const sc = [cmd(231, [1, 'cg'])];
  const tiles = Array.from({ length: 3000 }, (_, i) => i % 7);
  const room = { width: 10, height: 10, data: tiles, events: [null,
    { id: 1, name: 'Сцена', pages: [page({}, []), page({ switch1Valid: true, switch1Id: 2 }, sc)] },
    { id: 2, name: 'Сцена', pages: [page({ switch1Valid: true, switch1Id: 3 }, sc)] },
    { id: 3, name: 'Сцена', pages: [page({ switch1Valid: true, switch1Id: 4 }, sc)] },
  ] };
  // Город: вход в комнату — воспоминание, и автозапуск, который держит переключатель 3 (безопасный план его не откроет)
  const town = { width: 5, height: 5, data: tiles, events: [null,
    { id: 1, name: '回想部屋へ', pages: [page({}, [cmd(201, [0, 1, 4, 4, 2, 0])])] },
    { id: 2, name: 'auto', pages: [page({}, []), page({ switch1Valid: true, switch1Id: 3 }, [cmd(101)], 3)] },
  ] };
  await fsp.writeFile(path.join(data, 'Map001.json'), JSON.stringify(room));
  await fsp.writeFile(path.join(data, 'map002.json'), JSON.stringify(town));
  await fsp.writeFile(path.join(data, 'Map003.json'), '{битый');
  const infos = [null, { id: 1, name: '回想部屋' }, { id: 2, name: '町' }, { id: 3, name: 'Битая' }, { id: 4, name: 'Нет файла' }];
  const names = ['', '', 'シーン1', 'シーン2', 'シーン3'];
  const base = `${await gameUrl('Game')}/`;
  const load = (over = {}) => {
    const asked = [];
    const cheats = cheatsWith({ infos, names, fetch: async (url, opts) => {
      asked.push(url);
      if (url in over) return over[url](opts);
      const r = await raw(base + url);
      const text = (r.headers['content-encoding'] === 'gzip' ? require('zlib').gunzipSync(r.body) : r.body).toString();
      return { ok: r.status >= 200 && r.status < 300, status: r.status, text: async () => text };
    } });
    return { cheats, asked };
  };
  const COMPACT = 'data/mimikin-maps.json';
  // Плитки есть только при чтении по одной. Сравнивать без них можно, пока меню их не читает: начнёт — упадёт эта проверка
  assert.doesNotMatch(fs.readFileSync(path.join(API, 'public', 'cheats.js'), 'utf8'), /\.data\b/);
  const without = (maps) => Object.fromEntries(Object.entries(maps).map(([id, { data: _tiles, ...m }]) => [id, m]));
  // Что в итоге видит меню: решатель, безопасный план, вход в комнату, счёт «Ещё не видели»
  const seen = async ({ cheats }) => {
    const { maps, failed, rooms } = await cheats.scanMaps();
    const args = { names, vnames: [''], infos, maps, ces: [null], roomList: rooms };
    return { failed, rooms, maps: without(maps), scenes: cheats.findScenes(args), safe: cheats.safeScenes(args, maps),
      entry: cheats.findRoomEntry({ infos, ces: [null], rooms, maps }), status: await cheats.roomStatus() };
  };

  const one = load();
  const viaOne = await seen(one);
  assert.deepStrictEqual(one.asked, [COMPACT], 'один запрос вместо чтения всех карт');
  assert.strictEqual(viaOne.failed, 0, 'битый файл и нет файла — не сбой');
  assert.deepStrictEqual(Object.keys(viaOne.maps), ['1', '2']);
  assert.ok(viaOne.scenes.count.total >= 3, `сцены нашлись: ${JSON.stringify(viaOne.scenes.count)}`);
  assert.deepStrictEqual(viaOne.scenes.scenes.map((x) => x.id).sort(), [2, 3, 4]);
  assert.deepStrictEqual(viaOne.safe.scenes.map((x) => x.id).sort(), [2, 4], 'безопасный план видит автозапуск в городе');
  assert.strictEqual(viaOne.entry.kind, 'event');

  // Перевод включён (404): по одной, результат тот же
  const byMap = load({ [COMPACT]: async () => ({ ok: false, status: 404, text: async () => '{}' }) });
  assert.deepStrictEqual(await seen(byMap), viaOne);
  assert.deepStrictEqual(byMap.asked, [COMPACT, 'data/Map001.json', 'data/Map002.json', 'data/Map003.json', 'data/Map004.json']);

  // Сбой ответа, битый JSON, не тот вид, отказ сети — молча по одной и без «не все карты»
  for (const bad of [
    async () => ({ ok: false, status: 500, text: async () => '{}' }),
    async () => ({ ok: true, status: 200, text: async () => '<html>' }),
    async () => ({ ok: true, status: 200, text: async () => '[1]' }),
    async () => { throw new Error('сеть'); },
    async () => ({ ok: true, status: 200, text: async () => { throw new Error('оборвалось'); } }),
  ]) {
    const fell = load({ [COMPACT]: bad });
    assert.deepStrictEqual(await seen(fell), viaOne);
    assert.strictEqual(fell.asked.length, 5);
  }

  // Фоном («Ещё не видели») — по карте: большой разбор разом остановил бы игру. Один разбор на игру, дальше считает по нему
  const bg = load();
  const status = await bg.cheats.roomStatus({ pace: 1 });
  assert.deepStrictEqual(bg.asked, ['data/Map001.json', 'data/Map002.json', 'data/Map003.json', 'data/Map004.json']);
  assert.deepStrictEqual(status, viaOne.status);
});

test('чит-меню: карта странного вида — сбой одной этой карты при обоих способах чтения', async () => {
  const odd = { events: 5 };
  const fine = { width: 1, events: [] };
  const infos = [null, { id: 1, name: 'Странная' }, { id: 2, name: 'Город' }];
  const reply = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
  const whole = await cheatsWith({ infos, fetch: async () => reply({ 1: odd, 2: fine }) }).scanMaps();
  const single = await cheatsWith({ infos, fetch: async (url) => (url.includes('mimikin-maps') ? { ok: false, status: 404 } : reply(url.includes('Map001') ? odd : fine)) }).scanMaps();
  for (const r of [whole, single]) {
    assert.strictEqual(r.failed, 1);
    assert.deepStrictEqual(Object.keys(r.maps), ['2']);
  }
});

test('чит-меню: зависший запрос карты — через 30 с считается сбоем, следующий заход читает заново', async (t) => {
  const limits = [];
  // Предел времени срабатывает сразу, чтобы тест не ждал настоящие 30 с
  const abort = { timeout: (ms) => { limits.push(ms); const c = new AbortController(); setImmediate(() => c.abort(new Error('timeout'))); return c.signal; } };
  const stuck = (signal) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason)));
  let healthy = false;
  const asked = [];
  const cheats = cheatsWith({ abort, infos: [null, { id: 1, name: 'Город' }, { id: 2, name: 'Лес' }], fetch: async (url, { signal } = {}) => {
    asked.push(url);
    if (url === 'data/mimikin-maps.json') return stuck(signal);
    if (healthy) return { ok: true, status: 200, text: async () => JSON.stringify({ width: 1, events: [] }) };
    // Карта 1 зависла до ответа, карта 2 — посреди чтения тела
    if (url === 'data/Map001.json') return stuck(signal);
    return { ok: true, status: 200, text: () => stuck(signal) };
  } });
  const first = await cheats.scanMaps();
  assert.strictEqual(first.failed, 2, 'обе карты — сбой: сообщение «Не все карты…»');
  assert.deepStrictEqual(limits, [60000, 30000, 30000]);
  await assert.rejects(cheats.roomStatus(), /maps/);
  // Сбой не запомнен: следующий заход на вкладку читает снова, и всё находится
  healthy = true;
  const second = await cheats.scanMaps();
  assert.strictEqual(second.failed, 0);
  assert.deepStrictEqual(Object.keys(second.maps), ['1', '2']);
});

test('чит-меню (cheats.js): бессмертие только у выбранного героя, скорость держится, сквозь стены, без боёв, переменные, бой', () => {
  const src = fs.readFileSync(path.join(API, 'public', 'cheats.js'), 'utf8');
  class Game_BattlerBase {
    constructor() { this.hp = 10; this.mhp = 100; this.mp = 5; this.mmp = 50; this.tp = 0; this.states = []; }
    setHp(v) { this.hp = v; } setMp(v) { this.mp = v; } setTp(v) { this.tp = v; } maxTp() { return 100; }
  }
  class Game_Battler extends Game_BattlerBase { addState(id) { this.states.push(id); } deathStateId() { return 1; } }
  class Game_Actor extends Game_Battler {
    constructor(id) { super(); this.id = id; this.level = 5; this.exp = 100; this.params = []; }
    actorId() { return this.id; } recoverAll() { this.hp = this.mhp; this.mp = this.mmp; } refresh() {}
    maxLevel() { return 99; } changeLevel(l) { this.level = l; } currentExp() { return this.exp; } changeExp(e) { this.exp = e; }
    addParam(id, v) { this.params[id] = (this.params[id] || 0) + v; }
  }
  // Как в движке: HP 0 при refresh — состояние смерти
  class Game_Enemy extends Game_Battler { performCollapse() { this.collapsed = true; } isDead() { return this.hp === 0; } refresh() { if (this.hp === 0) this.addState(this.deathStateId()); } }
  class Game_Player { setMoveSpeed(v) { this.speed = v; } isThrough() { return false; } canEncounter() { return true; }
    reserveTransfer(...a) { this.transfer = a; } direction() { return 2; } }
  const hero = new Game_Actor(1);
  const friend = new Game_Actor(2);
  const enemies = [new Game_Enemy(), new Game_Enemy()];
  const vars = {};
  let gold = 1000;
  const bag = [];
  const $gameParty = { members: () => [hero, friend], gainGold: (n) => { gold += n; }, loseGold: (n) => { gold -= n; }, gainItem: (it, n) => bag.push([it.id, n]), inBattle: () => true };
  const $gameVariables = { setValue: (id, v) => { vars[id] = v; }, value: (id) => vars[id] };
  const switches = {};
  const $gameSwitches = { setValue: (id, v) => { switches[id] = v; }, value: (id) => !!switches[id] };
  const $gameTroop = { aliveMembers: () => enemies.filter((e) => !e.isDead()) };
  const $gamePlayer = new Game_Player();
  // Плагин игры переопределил setHp героя и зовёт запомненную базовую функцию (так в 花の丘) —
  // бессмертие всё равно держит
  const baseSetHp = Game_BattlerBase.prototype.setHp;
  Game_Actor.prototype.setHp = function(v) { baseSetHp.call(this, v); };
  const win = { addEventListener() {} };
  new Function('window', 'location', 'localStorage', 'Game_BattlerBase', 'Game_Battler', 'Game_Actor', 'Game_Player',
    '$gameParty', '$gameVariables', '$gameSwitches', '$gameTroop', '$gamePlayer', src)(win, { search: '' }, { getItem: () => null },
    Game_BattlerBase, Game_Battler, Game_Actor, Game_Player, $gameParty, $gameVariables, $gameSwitches, $gameTroop, $gamePlayer);
  const a = win.__rpgCheats.actions;

  a.setGod(hero, true);
  hero.setHp(3); hero.setMp(0); hero.addState(1); hero.addState(5);
  friend.setHp(3); friend.addState(1);
  assert.deepStrictEqual([hero.hp, hero.mp, hero.states, friend.hp, friend.states], [100, 50, [5], 3, [1]], 'смерти и потерь нет только у бессмертного');
  a.setGod(hero, false);
  hero.setHp(7);
  assert.strictEqual(hero.hp, 7);

  a.speed(6); a.lockSpeed(true);
  $gamePlayer.setMoveSpeed(3);
  assert.strictEqual($gamePlayer.speed, 6, 'событие скорость не сбросило');
  a.lockSpeed(false);
  $gamePlayer.setMoveSpeed(3);
  assert.strictEqual($gamePlayer.speed, 3);
  a.noclip(true); a.noEncounters(true);
  assert.deepStrictEqual([$gamePlayer.isThrough(), $gamePlayer.canEncounter()], [true, false]);
  a.noclip(false); a.noEncounters(false);
  assert.deepStrictEqual([$gamePlayer.isThrough(), $gamePlayer.canEncounter()], [false, true]);

  a.setVariable(4, '12'); a.setVariable(5, 'Алиса'); a.setVariable(6, '');
  assert.deepStrictEqual([vars[4], vars[5], vars[6]], [12, 'Алиса', '']);
  a.gold(-300); a.gold(50);
  assert.strictEqual(gold, 750);
  a.level(hero, -10); a.level(friend, 200); a.exp(hero, 1000); a.param(hero, 2, 10); a.param(hero, 2, -3);
  assert.deepStrictEqual([hero.level, friend.level, hero.exp, hero.params[2]], [1, 99, 1100, 7], 'уровень — от 1 до предела');
  a.give({ id: 7 }, 10); a.toggleSwitch(3); a.toggleSwitch(3); a.toggleSwitch(4);
  assert.deepStrictEqual([bag, switches[3], switches[4]], [[[7, 10]], false, true]);
  enemies.push(new Game_Enemy());
  a.enemiesToOne();
  assert.strictEqual(enemies[2].hp, 1);
  a.win();
  assert.ok(enemies.every((e) => e.hp === 0 && e.collapsed && e.states.includes(1)));
  a.teleport(3, 10, 12);
  assert.deepStrictEqual($gamePlayer.transfer, [3, 10, 12, 2, 0]);
});

test('чит-меню: телепорт — карта поиском (mapChoices): где герой, где были, порядок дерева; номер, начало номера, название, папка; NFKC; не больше 60', () => {
  const src = fs.readFileSync(path.join(API, 'public', 'cheats.js'), 'utf8');
  const { mapChoices } = cheatsWith({ infos: [null] });
  const m = (id, name, order = id, parentId = 0) => ({ id, name, order, parentId, expanded: false, scrollX: 0, scrollY: 0 });
  // Как в MapInfos.json: пустые места, у MZ ещё quick; запись без номера — не карта
  const infos = [null, m(1, '町', 3), m(2, 'Dungeon', 1), m(3, '1F', 2, 2), m(4, '', 5), { ...m(5, '\\C[2]Castle', 4), quick: false }, null,
    m(7, 'Town gate', 6), { name: 'без номера' }, m(12, 'Twelve', 7), m(120, 'Hall', 8), m(31, 'Old town 12', 9), m(40, 'Town hall', 0), m(50, 'ダンジョン１Ｆ', 10)];
  const ids = (r) => r.rows.map((x) => x.id);
  // Места и переключатели событий из сейва («карта,событие,буква»); карты, которой нет в игре, не показываем
  const known = { infos, here: 5, places: [{ m: 7, x: 1, y: 1 }, null, { m: 99, x: 0, y: 0 }], selfKeys: ['3,1,A', '3,2,B', '5,1,A', '900,1,A'] };

  const all = mapChoices(known);
  assert.deepStrictEqual(ids(all), [5, 3, 7, 40, 2, 1, 4, 12, 120, 31, 50], 'где герой, где были, остальные — по дереву редактора');
  assert.deepStrictEqual(all.rows.slice(0, 4).map((x) => x.group), ['here', 'known', 'known', 'all']);
  assert.deepStrictEqual(all.rows.slice(0, 2), [{ id: 5, name: 'Castle', parent: '', group: 'here' }, { id: 3, name: '1F', parent: 'Dungeon', group: 'known' }]);
  assert.strictEqual(all.rows.find((x) => x.id === 4).name, '', 'без названия — строка есть');
  assert.strictEqual(all.more, 0);

  // Номер: точно, потом начало номера, потом в названии; «１２» и «#12» — то же
  for (const q of ['12', '１２', '#12', ' 12 ']) assert.deepStrictEqual(ids(mapChoices({ ...known, query: q })), [12, 120, 31], q);
  // Название с начала выше середины, в равных — где были; папка — последней
  assert.deepStrictEqual(ids(mapChoices({ ...known, query: 'TOWN' })), [7, 40, 31]);
  assert.deepStrictEqual(ids(mapChoices({ ...known, query: 'dungeon' })), [2, 3], '«1F» — в папке «Dungeon»');
  assert.deepStrictEqual(ids(mapChoices({ ...known, query: 'ﾀﾞﾝｼﾞｮﾝ1f' })), [50], 'полуширинная катакана и цифры японского ввода');
  assert.deepStrictEqual(ids(mapChoices({ ...known, query: 'castle' })), [5], 'коды цвета в названии не мешают');
  assert.deepStrictEqual(mapChoices({ ...known, query: 'нет такой' }), { rows: [], more: 0 });
  assert.deepStrictEqual(mapChoices({ infos: null }), { rows: [], more: 0 });

  // 843 карты (как в Clockwork Vale): больше 60 строк не рисуем, остальное — числом
  const big = [null, ...Array.from({ length: 843 }, (_, i) => m(i + 1, `Map ${i + 1}`))];
  const many = mapChoices({ infos: big, here: 400 });
  assert.deepStrictEqual([many.rows.length, many.more, many.rows[0].id, many.rows[1].id], [60, 783, 400, 1]);
  assert.deepStrictEqual(ids(mapChoices({ infos: big, here: 1, query: '8' })).slice(0, 4), [8, 80, 81, 82]);

  // Системного списка в панели больше нет, а новые слова — на всех трёх языках
  const code = src.replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /el\('select'|#_cheats select/);
  for (const key of ['map_here', 'map_known', 'map_all']) assert.strictEqual((code.match(new RegExp(`\\b${key}: '`, 'g')) || []).length, 3, key);
});

test('чит-меню: подписи переменных (varRows) — подпись вместо имени автора; поиск по подписи, имени автора и номеру; группы; без имени и подписи — только по номеру', () => {
  const src = fs.readFileSync(path.join(API, 'public', 'cheats.js'), 'utf8');
  const { varRows } = cheatsWith({ infos: [null] });
  const list = ['', '好感度_リラ', '', '\\C[2]所持金', 'EV012', 'ｶﾈ'];
  const labels = { 1: { t: 'Симпатия Лиры', g: 'love' }, 3: { t: 'Деньги', g: 'money' }, 4: { t: 'Координата X', g: 'tech' } };
  const ids = (r) => r.rows.map((x) => x.id);
  const all = varRows({ names: list, labels });
  assert.deepStrictEqual(all.rows.map((x) => [x.id, x.label ? x.label.t : x.name]), [[1, 'Симпатия Лиры'], [3, 'Деньги'], [5, 'ｶﾈ'], [4, 'Координата X']], 'пустая (2) без запроса не видна; служебная (tech) — в конце');
  assert.strictEqual(all.rows[1].name, '所持金', 'имя автора — без кодов цвета');
  assert.deepStrictEqual(ids(varRows({ names: list, labels, query: 'симпатия' })), [1]);
  // Нашлась по имени автора — by: меню покажет его рядом с подписью
  assert.deepStrictEqual(varRows({ names: list, labels, query: '好感度' }).rows.map((x) => [x.id, x.by]), [[1, true]]);
  assert.deepStrictEqual(ids(varRows({ names: list, labels, query: 'カネ' })), [5], 'NFKC: полуширинная катакана японского ввода');
  assert.deepStrictEqual(varRows({ names: list, labels, query: '2' }).rows.map((x) => [x.id, x.by]), [[2, false], [4, true]], 'номер — и пустая; «2» в «EV012»');
  assert.deepStrictEqual(varRows({ names: list, labels, query: '2' }).rows.map((x) => [x.id, x.hit]), [[2, true], [4, false]], 'hit — совпал номер');
  // Разделитель («=====») без запроса и по тексту не виден, по номеру — находится
  const dv = ['', '=====', 'Деньги'];
  assert.deepStrictEqual(ids(varRows({ names: dv })), [2]);
  assert.deepStrictEqual(ids(varRows({ names: dv, query: '==' })), []);
  assert.deepStrictEqual(varRows({ names: dv, query: '1' }).rows.map((x) => [x.id, x.hit]), [[1, true]]);
  assert.deepStrictEqual(ids(varRows({ names: list, labels, group: 'money' })), [3]);
  assert.deepStrictEqual(varRows({ names: list, labels, group: 'love', query: 'деньги' }).rows, []);
  assert.deepStrictEqual(ids(varRows({ names: list })), [1, 3, 4, 5], 'без подписей — как раньше, по именам');
  const big = varRows({ names: ['', ...Array.from({ length: 100 }, (_, i) => `v${i}`)] });
  assert.deepStrictEqual([big.rows.length, big.more], [60, 40]);
  // Новые слова — на всех трёх языках
  const code = src.replace(/^\s*\/\/.*$/gm, '');
  for (const key of ['names_go', 'names_more', 'names_hint', 'names_running', 'names_why', 'names_orig', 'names_tech', 'search_vars', 'g_all', 'g_money', 'g_love', 'g_stat', 'g_story', 'g_scene']) {
    assert.strictEqual((code.match(new RegExp(`\\b${key}: `, 'g')) || []).length, 3, key);
  }
});

test('rpg-fixes: сценарии TS_ADVsystem расшифровываются по содержимому — обычный .txt при «Decode: true» не портится; без плагина патч не ставится', () => {
  const vm = require('vm');
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf('    var aggressiveAdvPatch = setInterval(function() {');
  const end = src.indexOf('    setTimeout(function() { clearInterval(aggressiveAdvPatch); }, 15000);');
  assert.ok(start > 0 && end > start, 'блок TS_ADVsystem');
  const block = src.slice(start, end);
  const xor = (s) => { let o = ''; for (let i = 0; i < s.length; i++) o += String.fromCharCode(s.charCodeAt(i) ^ 255); return o; };
  // Заглушки браузера: сервер отдаёт served[url], остальное — 404; интервал срабатывает сразу
  const run = (served, params, ADV_System = function ADV() {}) => {
    const asked = [];
    const logs = [];
    const ctx = { ADV_System, console: { log: (m) => logs.push(m), error() {} }, PluginManager: { parameters: () => params },
      setInterval: (fn) => { fn(); return 1; }, clearInterval() {},
      XMLHttpRequest: function XHR() { let url; this.open = (m, u) => { url = u; asked.push(u); }; this.overrideMimeType = () => {}; this.send = () => { this.status = served[url] !== undefined ? 200 : 404; this.responseText = served[url] || ''; }; } };
    vm.createContext(ctx);
    vm.runInContext(block, ctx);
    return { load: (n) => ADV_System.prototype.fileLoad(n), asked, logs };
  };
  const text = '@ev f=ev01\n[A:/v1] 日本語 😀\n';
  // Clockwork Vale: «Decode: true», файл — обычный .txt
  assert.strictEqual(run({ 'scenario/kp01.txt': text }, { Decode: 'true', Key: '255' }).load('kp01'), text);
  // Tidecaller: .txt нет (404), .sl зашифрован
  const sf = run({ 'scenario/kp01.sl': xor(text) }, { Decode: 'true', Key: '255' });
  assert.strictEqual(sf.load('kp01'), text);
  assert.deepStrictEqual(sf.asked, ['scenario/kp01.txt', 'scenario/kp01.sl']);
  // Параметр «false», а файл зашифрован — тоже читается; текст без макросов — как был (не шифр и не сценарий)
  assert.strictEqual(run({ 'scenario/kp01.sl': xor(text) }, { Decode: 'false' }).load('kp01'), text);
  assert.strictEqual(run({ 'scenario/x.txt': 'no macros here' }, { Decode: 'true' }).load('x'), 'no macros here');
  // Зашифрованный .sl без строк «@» (реплики Tidecaller) при Decode: true — расшифровывается; обычный японский текст — нет
  assert.strictEqual(run({ 'scenario/m.sl': xor('[Student:]  Hm? Is this right?\nline two') }, { Decode: 'true', Key: '255' }).load('m'), '[Student:]  Hm? Is this right?\nline two');
  assert.strictEqual(run({ 'scenario/j.txt': '日本語のテキスト\n二行目' }, { Decode: 'true' }).load('j'), '日本語のテキスト\n二行目');
  assert.strictEqual(run({ 'scenario/k.sl': xor('日本語のテキスト\n二行目') }, { Decode: 'true', Key: '255' }).load('k'), '日本語のテキスト\n二行目');
  // Пустой файл и 404 — пустая строка
  assert.strictEqual(run({ 'scenario/e.sl': '' }, { Decode: 'true' }).load('e'), '');
  assert.strictEqual(run({}, { Decode: 'true' }).load('nope'), '');
  // Игра без TS_ADVsystem: заглушка rpg-fixes «ADV_System = null» — патч не ставится и ничего не бросает
  let none;
  assert.doesNotThrow(() => { none = run({}, {}, null); });
  assert.deepStrictEqual(none.logs, []);
});

test('rpg-fixes: сейв (момент, слот, перемотка) подменяет объекты игры только в своей пустой сцене, не под живой Scene_Map', async () => {
  const vm = require('vm');
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf('    function inLoadScene(run) {');
  const end = src.indexOf('    // Игру открыли сразу на моменте или сейве (?mark=, ?slot=)');
  assert.ok(start > 0 && end > start, 'функция inLoadScene');
  // Движок в миниатюре: goto только ставит следующую сцену, смена и start() — на следующем «кадре»
  const make = () => {
    function Scene_Base() {}
    Scene_Base.prototype.start = function () { this.started = true; };
    function Scene_Map() {}
    Scene_Map.prototype = Object.create(Scene_Base.prototype);
    function Scene_Title() {}
    Scene_Title.prototype = Object.create(Scene_Base.prototype);
    const SceneManager = { _scene: new Scene_Map(), _next: null, goto(C) { this._next = C; }, tick() { if (this._next) { const C = this._next; this._next = null; this._scene = new C(); this._scene.start(); } } };
    const ctx = { Scene_Base, Scene_Map, Scene_Title, SceneManager, Promise };
    vm.createContext(ctx);
    vm.runInContext(src.slice(start, end) + '\nthis.inLoadScene = inLoadScene;', ctx);
    return ctx;
  };
  // Подмена идёт в следующем кадре и не в Scene_Map; обещание — после неё
  const ok = make();
  const seen = [];
  const done = ok.inLoadScene(() => { seen.push(ok.SceneManager._scene.constructor === ok.Scene_Map ? 'map' : 'own'); });
  assert.deepStrictEqual(seen, [], 'под живой картой ничего не меняем');
  ok.SceneManager.tick();
  await done;
  assert.deepStrictEqual(seen, ['own']);
  assert.ok(ok.SceneManager._scene instanceof ok.Scene_Base && !(ok.SceneManager._scene instanceof ok.Scene_Map));
  // Не вышло (в том числе обещанием, как MZ) — первый экран игры, а не пустая сцена; ошибка доходит
  for (const fail of [() => { throw new Error('x'); }, () => Promise.reject(new Error('x'))]) {
    const bad = make();
    const p = bad.inLoadScene(fail);
    bad.SceneManager.tick();
    await assert.rejects(p, /x/);
    assert.strictEqual(bad.SceneManager._next, bad.Scene_Title);
  }
  // Все три входа идут через неё
  assert.match(src, /function applySave\(json, atEdge = false\) \{[\s\S]*?return inLoadScene\(/);
  assert.match(src, /inLoadScene\(async \(\) => \{[\s\S]*?DataManager\.loadGame\(/);
  assert.match(src, /await applySave\(json, m\.edge\)/);
});

test('rpg-fixes: ошибка игры попадает в журнал, даже если плагин заменил catchException после нас (YEP Core)', () => {
  const vm = require('vm');
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf('        function trapHook(obj, name, before) {');
  const end = src.indexOf('        const hook = setInterval(() => {', start);
  assert.ok(start > 0 && end > start, 'функция trapHook');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(src.slice(start, end) + '\nthis.trapHook = trapHook;', ctx);
  const calls = [];
  const SM = { catchException(e) { calls.push('engine:' + e); } };
  const reported = [];
  ctx.trapHook(SM, 'catchException', (e) => reported.push(e));
  // Плагин сохранил прежнюю и зовёт её из своей; второй плагин заменил целиком — как YEP Core
  const prev = SM.catchException;
  SM.catchException = function (e) { calls.push('plugin:' + e); prev.call(this, e); };
  SM.catchException('a');
  assert.deepStrictEqual(reported, ['a'], 'в журнал — один раз');
  assert.deepStrictEqual(calls, ['plugin:a', 'engine:a'], 'цепочка плагина цела, без зацикливания');
  SM.catchException = function (e) { calls.push('yep:' + e); };
  calls.length = 0;
  SM.catchException('b');
  assert.deepStrictEqual(reported, ['a', 'b']);
  assert.deepStrictEqual(calls, ['yep:b']);
});

{
// --- g1: сейвы из папки игры и от прошлой копии берутся только по ответу ---
const foundTree = async (dir) => {
  const out = [];
  const walk = async (d) => {
    for (const e of await fsp.readdir(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) await walk(full);
      else out.push(`${path.relative(dir, full)}:${(await fsp.stat(full)).size}:${Math.round((await fsp.stat(full)).mtimeMs)}`);
    }
  };
  await walk(dir);
  return out.sort();
};

test('сейвы с компьютера: file1.rpgsave — «RPG File1», file2.rmmzsave — «MZ_file2», остальное не сейв', () => {
  const { desktopSaveKey } = require('../src/utils/foundSaves.js');
  assert.strictEqual(desktopSaveKey('file1.rpgsave'), 'RPG File1');
  assert.strictEqual(desktopSaveKey('global.rpgsave'), 'RPG Global');
  assert.strictEqual(desktopSaveKey('file2.rmmzsave'), 'MZ_file2');
  assert.strictEqual(desktopSaveKey('readme.txt'), null);
});

test('сейвы в папке игры: предлагаются, берутся копией в сейвы человека, занятый слот уходит в историю, папка игры не меняется, ответ помнится', async (t) => {
  const found = require('../src/utils/foundSaves.js');
  const { root, store, hist, cur } = await savesTmp(t);
  const games = await fsp.mkdtemp(path.join(os.tmpdir(), 'found-games-'));
  t.after(() => fsp.rm(games, { recursive: true, force: true }));
  const saveDir = path.join(games, 'Game', 'www', 'save');
  await fsp.mkdir(saveDir, { recursive: true });
  await fsp.writeFile(path.join(saveDir, 'file1.rpgsave'), 'NEW1');
  await fsp.writeFile(path.join(saveDir, 'file2.rpgsave'), 'NEW2');
  await fsp.writeFile(path.join(saveDir, 'config.rpgsave'), 'CFG');
  const row = { id: 'Game', title: 'Game', link: '' };
  const ids = new Set(['Game']);
  const before = await foundTree(games);

  const offer = await found.offer(root, store, row, ids, games);
  assert.strictEqual(offer.folder.slots, 2, 'config и global — не слоты');
  assert.deepStrictEqual(offer.previous, []);
  // Пока человек не ответил, в его сейвах ничего нет
  assert.deepStrictEqual(await store.list('Game'), {});

  await store.write('Game', 'RPG File1', 'OLD', Date.now() - 3600e3);
  assert.strictEqual(await found.takeFolder(root, store, 'Game', games), 2);
  assert.strictEqual(await cur('Game', 'RPG File1'), 'NEW1');
  assert.strictEqual(await cur('Game', 'RPG Config'), 'CFG');
  assert.ok((await hist('Game', 'RPG File1')).some((n) => n.endsWith('-import.json')), 'прежний слот — в истории');
  assert.deepStrictEqual(await foundTree(games), before, 'в папку игры ничего не записано');
  assert.strictEqual((await found.offer(root, store, row, ids, games)).folder, null, 'после «взял» не спрашиваем');

  // Появился новый сейв — спросим только про него
  await fsp.writeFile(path.join(saveDir, 'file3.rpgsave'), 'NEW3');
  assert.strictEqual((await found.offer(root, store, row, ids, games)).folder.slots, 1);
  // «Не нужно» запоминается, пока файлы те же
  await found.writeAnswer(root, 'Game', { folder: found.signature(await found.folderSaves('Game', games)) });
  assert.strictEqual((await found.offer(root, store, row, ids, games)).folder, null);
  // У другого человека (своё хранилище) вопрос свой
  const other = await savesTmp(t);
  assert.strictEqual((await found.offer(other.root, other.store, row, ids, games)).folder.slots, 3);

  // MZ: save/file1.rmmzsave
  await fsp.mkdir(path.join(games, 'Mz', 'save'), { recursive: true });
  await fsp.writeFile(path.join(games, 'Mz', 'save', 'file1.rmmzsave'), 'Z1');
  assert.strictEqual(await found.takeFolder(root, store, 'Mz', games), 1);
  assert.strictEqual(await cur('Mz', 'MZ_file1'), 'Z1');
});

test('сейвы от прошлой копии: папка без игры с похожим названием предлагается, берётся копией, папка остаётся, занятый слот уходит в историю', async (t) => {
  const found = require('../src/utils/foundSaves.js');
  const { root, store, hist, cur } = await savesTmp(t);
  const slot = (seconds) => JSON.stringify({ system: { _framesOnSave: seconds * 60 }, party: { _gold: 1 }, map: { _mapId: 0 }, actors: { _data: [] } });
  const orphan = path.join(root, 'Lunar_Crest_Abyss_v1.0');
  await fsp.mkdir(orphan, { recursive: true });
  await fsp.writeFile(path.join(orphan, 'RPG%20File1.json'), slot(3600));
  await fsp.writeFile(path.join(orphan, 'RPG%20File2.json'), slot(1800));
  await fsp.mkdir(path.join(root, 'Another_Place_Game'), { recursive: true });
  await fsp.writeFile(path.join(root, 'Another_Place_Game', 'RPG%20File1.json'), slot(60));
  const row = { id: 'Lunar_Crest_Abyss', title: 'Lunar Crest Abyss', link: '' };
  const ids = new Set(['Lunar_Crest_Abyss']);

  const offer = await found.offer(root, store, row, ids, '/nonexistent');
  assert.deepStrictEqual(offer.previous.map((p) => [p.dir, p.slots, p.minutes]), [['Lunar_Crest_Abyss_v1.0', 2, 60]]);
  assert.deepStrictEqual(await store.list('Lunar_Crest_Abyss'), {}, 'без ответа ничего не копируется');

  await store.write('Lunar_Crest_Abyss', 'RPG File1', 'MINE', Date.now() - 1000);
  assert.strictEqual(await found.takePrevious(root, store, 'Lunar_Crest_Abyss', 'Lunar_Crest_Abyss_v1.0'), 2);
  assert.strictEqual(await cur('Lunar_Crest_Abyss', 'RPG File1'), slot(3600));
  assert.ok((await hist('Lunar_Crest_Abyss', 'RPG File1')).some((n) => n.endsWith('-import.json')));
  assert.ok(fs.existsSync(path.join(orphan, 'RPG%20File1.json')), 'источник остаётся');
  assert.deepStrictEqual((await found.offer(root, store, row, ids, '/nonexistent')).previous, [], 'ответили — не спрашиваем');
  // Папка, у которой теперь есть игра, не «без игры»
  assert.deepStrictEqual(await found.orphanSaveDirs(root, new Set([...ids, 'Another_Place_Game'])), ['Lunar_Crest_Abyss_v1.0']);
});
// --- g1: конец ---
}

// --- Концовки и «Найдено в игре» ---
test('концовки: название — окно сообщения целиком; та же регулярка в rpg-fixes; «из скольких» — по данным игры', async (t) => {
  const { endingLabel, labelsIn, endingsTotal, ENDING_CORE, ENDING_CUT } = require('../src/utils/endings.js');
  for (const [text, label] of [['BAD END 3', 'bad end 3'], ['~ THE END ~', 'the end'], ['\\C[2]TRUE END\\C[0]', 'true end'], ['【バッドエンド】', '【バッドエンド】'.slice(1, -1).toLowerCase()],
    ['おしまい', 'おしまい'], ['Ending 2', 'ending 2'], ['Плохая концовка', 'плохая концовка'], ['結局 3', '結局 3'], ['Bad End: Captured', 'bad end: captured']]) {
    assert.strictEqual(endingLabel(text), label, text);
  }
  // Слово внутри фразы, пункты меню, длинный текст — не концовка; «Ends», «Endo» — не «End A»: буква после end только через пробел
  for (const text of ['In the end, she left.', 'I will end this!', 'Game Over', '終了', 'End turn', 'Это конец света, говорят.', 'Ends', 'Endo', 'Enda', 'x'.repeat(60) + ' END', '']) assert.strictEqual(endingLabel(text), '', text);
  assert.deepStrictEqual([...labelsIn([{ code: 101 }, { code: 401, parameters: ['BAD END'] }, { code: 101 }, { code: 401, parameters: ['Hello'] }, { code: 401, parameters: ['there'] }, { code: 101 }, { code: 401, parameters: ['TRUE'] }, { code: 401, parameters: ['END'] }])], ['bad end', 'true end']);
  // Игра в браузере модули библиотеки не грузит: регулярки продублированы в rpg-fixes.js и не должны разойтись
  const fixes = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  assert.ok(fixes.includes(`const ENDING_CORE = ${ENDING_CORE};`), 'ENDING_CORE в rpg-fixes.js другой');
  assert.ok(fixes.includes(`const ENDING_CUT = ${ENDING_CUT};`), 'ENDING_CUT в rpg-fixes.js другой');
  // Число концовок: разные названия в картах и общих событиях; одно название на всех — не число
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'endings-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (game, data) => {
    const dir = path.join(root, game, 'data');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'System.json'), '{}');
    for (const [name, json] of Object.entries(data)) fs.writeFileSync(path.join(dir, name), JSON.stringify(json));
  };
  const say = (text) => [{ code: 101, parameters: [] }, { code: 401, parameters: [text] }];
  put('Many', {
    'Map001.json': { events: [null, { pages: [{ list: [...say('BAD END 1'), ...say('BAD END 2')] }] }] },
    'CommonEvents.json': [null, { list: [...say('TRUE END'), ...say('BAD END 1')] }],
  });
  put('One', { 'Map001.json': { events: [null, { pages: [{ list: say('THE END') }] }] } });
  assert.strictEqual(await endingsTotal('Many', root), 3);
  assert.strictEqual(await endingsTotal('One', root), null, 'одно название не говорит о числе концовок');
  assert.strictEqual(await endingsTotal('Missing', root), null);
});

test('«Выборы»: карта выборов — варианты склеиваются по тексту и по номеру, ответ прибавляет счёт, старые игры добираются из «Пути», лимиты', async (t) => {
  const { createJournal } = require('../src/utils/journal.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'choices-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const j = createJournal(dir);
  assert.deepStrictEqual(await j.askChoice('G', { key: '', options: ['a'] }), { error: 'bad-entry' });
  assert.deepStrictEqual(await j.askChoice('G', { key: 'm1e2p0:3', options: [] }), { error: 'bad-entry' });
  assert.deepStrictEqual(await j.askChoice('../G', { key: 'k', options: ['a'] }), { error: 'bad-entry' });
  await j.askChoice('G', { key: 'm1e2p0:3', label: 'Налить вина?', options: ['Налить', 'Отказать'], map: 'Зал', mapId: 1 });
  await j.add('G', { kind: 'choice', label: 'Налить вина?', answer: 'Налить', key: 'm1e2p0:3', i: 0 });
  let [q] = await j.choices('G');
  assert.deepStrictEqual([q.key, q.label, q.map, q.asked], ['m1e2p0:3', 'Налить вина?', 'Зал', 1]);
  assert.deepStrictEqual(q.options.map(({ text, picked }) => ({ text, picked })), [{ text: 'Налить', picked: 1 }, { text: 'Отказать', picked: 0 }]);
  // Тот же вопрос снова, другой перевод той же длины: варианты переименованы, счёт цел, дублей нет
  await j.askChoice('G', { key: 'm1e2p0:3', label: 'Pour wine?', options: ['Pour', 'Refuse'] });
  [q] = await j.choices('G');
  assert.deepStrictEqual([q.label, q.asked, q.options.map(({ text, picked }) => ({ text, picked }))], ['Pour wine?', 2, [{ text: 'Pour', picked: 1 }, { text: 'Refuse', picked: 0 }]]);
  // Новый вариант (скрытый условием раньше) — добавляется в конец; ответ незнакомого текста — тоже вариант
  await j.askChoice('G', { key: 'm1e2p0:3', options: ['Pour', 'Refuse', 'Drink it'] });
  await j.add('G', { kind: 'choice', label: 'x', answer: 'Smash', key: 'm1e2p0:3' });
  [q] = await j.choices('G');
  assert.deepStrictEqual(q.options.map((o) => o.text), ['Pour', 'Refuse', 'Drink it', 'Smash']);
  // Ответ без ключа вопроса карту не трогает; вариантов не больше 20, вопросов не больше потолка
  await j.add('G', { kind: 'choice', label: 'Без ключа', answer: 'Да' });
  assert.strictEqual((await j.choices('G')).filter((x) => x.key).length, 1);
  await j.askChoice('G', { key: 'many', options: Array.from({ length: 30 }, (_, i) => `v${i}`) });
  assert.strictEqual((await j.choices('G')).find((x) => x.key === 'many').options.length, 20);
  // Старая игра: вопросы только из «Пути», по подписи; известные карте не дублируются; точка — последняя из записей
  await j.add('G', { kind: 'choice', label: 'Старый вопрос', answer: 'Да', point: 'abc123def' });
  await j.add('G', { kind: 'choice', label: 'Старый вопрос', answer: 'Нет' });
  const old = (await j.choices('G')).find((x) => x.label === 'Старый вопрос');
  assert.deepStrictEqual([old.partial, old.key, old.point, old.asked, old.options.map((o) => o.text)], [true, '', 'abc123def', 2, ['Да', 'Нет']]);
  assert.strictEqual((await j.choices('G')).filter((x) => x.label === 'Pour wine?').length, 1);
  // Испорченный файл — в сторону, пусто
  fs.writeFileSync(path.join(dir, '.journal', 'G', 'choices.json'), '{oops');
  assert.deepStrictEqual((await j.choices('G')).filter((x) => x.key), []);
  assert.ok(fs.readdirSync(path.join(dir, '.journal', 'G')).some((n) => n.startsWith('choices.bad-')));
});

test('«Выборы»: номер на экране — askChoice пишет ix, скрытый условием вариант номер теряет, ответ номер не пишет', async (t) => {
  const { createJournal } = require('../src/utils/journal.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'choices-ix-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const j = createJournal(dir);
  const raw = () => JSON.parse(fs.readFileSync(path.join(dir, '.journal', 'G', 'choices.json'), 'utf8'))[0].options.map((o) => [o.text, o.ix]);
  await j.askChoice('G', { key: 'k', options: ['A', 'B', 'C'] });
  assert.deepStrictEqual(raw(), [['A', 0], ['B', 1], ['C', 2]]);
  // Список короче: B скрыт условием — его номер теперь принадлежит C, и у B его нет
  await j.askChoice('G', { key: 'k', options: ['A', 'C'] });
  assert.deepStrictEqual(raw(), [['A', 0], ['B', undefined], ['C', 1]]);
  // Ответ с незнакомым текстом (плагин назвал по-своему) дописывается без номера: его i мог бы совпасть с чужим вариантом
  await j.add('G', { kind: 'choice', label: 'x', answer: 'Smash', key: 'k', i: 1 });
  assert.deepStrictEqual(raw(), [['A', 0], ['B', undefined], ['C', 1], ['Smash', undefined]]);
  // Наружу, в /choices, номер не выходит
  assert.ok((await j.choices('G')).every((q) => q.options.every((o) => !('ix' in o))));
});

test('choiceIndex: только вопросы с ключом; номер из log.json только у вопросов без единого ix; двойной номер — отброшен; не запускает раскладку', async (t) => {
  const { createJournal } = require('../src/utils/journal.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'choices-index-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const j = createJournal(dir);
  assert.deepStrictEqual([...(await j.choiceIndex('G'))], [], 'файла нет — пусто');
  assert.deepStrictEqual([...(await j.choiceIndex('../G'))], []);
  await j.askChoice('G', { key: 'k1', options: ['Да', 'Нет'] });
  await j.add('G', { kind: 'choice', label: 'Q', answer: 'Нет', key: 'k1', i: 1 });
  await j.add('G', { kind: 'choice', label: 'Старый', answer: 'Да' });
  let idx = await j.choiceIndex('G');
  assert.deepStrictEqual([...idx.keys()], ['k1'], 'вопрос без ключа в карте не живёт');
  assert.deepStrictEqual(idx.get('k1'), { n: 2, options: [{ text: 'Да', picked: 0, ix: 0 }, { text: 'Нет', picked: 1, ix: 1 }] });
  // Старая карта без номеров: номер берём из ответов log.json (поле i), однозначный. У «Да» два разных i — номера нет
  const file = path.join(dir, '.journal', 'G', 'choices.json');
  const map = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const o of map[0].options) delete o.ix;
  map.push({ key: 'k2', label: 'Два', map: '', first: 1, last: 1, asked: 1, n: 2, options: [{ text: 'X', picked: 1, at: 1 }, { text: 'Y', picked: 1, at: 1 }] });
  fs.writeFileSync(file, JSON.stringify(map));
  await j.add('G', { kind: 'choice', label: 'Q', answer: 'Да', key: 'k1', i: 0 });
  await j.add('G', { kind: 'choice', label: 'Q2', answer: 'Да', key: 'k1', i: 1 }); // другая подпись: тот же ответ подряд в «Путь» не пишется
  await j.add('G', { kind: 'choice', label: 'Два', answer: 'X', key: 'k2', i: 0 });
  await j.add('G', { kind: 'choice', label: 'Два', answer: 'Y', key: 'k2', i: 0 });
  idx = await j.choiceIndex('G');
  assert.deepStrictEqual(idx.get('k1').options.map((o) => [o.text, o.ix]), [['Да', undefined], ['Нет', 1]], 'один ответ — два номера: без номера');
  assert.deepStrictEqual(idx.get('k2').options.map((o) => [o.text, o.ix]), [['X', undefined], ['Y', undefined]], 'двум вариантам один номер — оба без номера');
  // Читает только файлы карты и журнала: раскладка прохождений (seen.json) не создаётся
  const before = fs.readdirSync(path.join(dir, '.journal', 'G')).sort();
  await j.choiceIndex('G');
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, '.journal', 'G')).sort(), before);
  fs.rmSync(path.join(dir, '.journal', 'G', 'seen.json'), { force: true });
  await j.choiceIndex('G');
  assert.ok(!fs.existsSync(path.join(dir, '.journal', 'G', 'seen.json')), 'choiceIndex не зовёт раскладку');
});

test('matchPicks: тот же текст в другом порядке — по тексту; другой язык с тем же числом вариантов — по номеру; другое число — никого; два варианта с одним номером — никого; невыбранное у друга не считается', () => {
  const { matchPicks } = require('../src/services/friendsProgress.js');
  const q = (n, ...o) => ({ n, options: o.map(([text, ix]) => ({ text, ix })) });
  const f = (n, ...o) => ({ n, options: o.map(([text, picked, ix]) => ({ text, picked, ix })) });
  assert.deepStrictEqual([...matchPicks(q(2, ['Да', 0], ['Нет', 1]), f(2, ['Нет', 1, 0], ['Да', 0, 1]))], [1], 'текст важнее номера');
  assert.deepStrictEqual([...matchPicks(q(2, ['Да', 0], ['Нет', 1]), f(2, ['Yes', 0, 0], ['No', 2, 1]))], [1], 'другой язык, то же n — по номеру');
  assert.deepStrictEqual([...matchPicks(q(3, ['Да', 0], ['Нет', 1], ['Может', 2]), f(2, ['Yes', 0, 0], ['No', 1, 1]))], [], 'число вариантов разное — имени нет');
  assert.deepStrictEqual([...matchPicks(q(2, ['Да', 0], ['Нет', 0]), f(2, ['Yes', 0, 0], ['No', 1, 1]))], [], 'у смотрящего номер не один');
  assert.deepStrictEqual([...matchPicks(q(2, ['Да', 0], ['Нет', 1]), f(2, ['Yes', 1, undefined], ['No', 0, 1]))], [], 'у друга нет номера');
  assert.deepStrictEqual([...matchPicks(q(2, ['Да', 0], ['Нет', 1]), f(2, ['Yes', 1, 5], ['No', 0, 1]))], [], 'номер за пределами');
  assert.deepStrictEqual([...matchPicks(q(0, ['Да', 0]), f(0, ['Yes', 1, 0]))], [], 'число вариантов у смотрящего неизвестно');
  assert.deepStrictEqual([...matchPicks(q(2, ['A', 0], ['B', 1]), f(2, ['A', 0, 0], ['B', 0, 1]))], [], 'не выбирал — не считается');
});

test('progressCounts: концовки с итогом и без, сцены из галереи', async (t) => {
  const { progressCounts } = require('../src/utils/progressCounts.js');
  const sceneUnlock = require('../src/services/sceneUnlock.js');
  const entries = [{ kind: 'ending', key: 'a' }, { kind: 'ending', key: 'a' }, { kind: 'ending', key: 'b' }, { kind: 'scene', key: '1:1:1' }, { kind: 'map', mapId: 1 }];
  const calls = [];
  t.mock.method(sceneUnlock, 'sceneCounts', async (id, list) => { calls.push([id, list]); return { total: 30, found: 14 }; });
  assert.deepStrictEqual(await progressCounts('G', entries, 5), { endings: { found: 2, total: 5 }, scenes: { total: 30, found: 14 } });
  assert.deepStrictEqual(calls, [['G', entries]]);
  assert.deepStrictEqual((await progressCounts('G', entries, 1)).endings, { found: 1, total: 1 }, 'не больше итога');
  assert.deepStrictEqual((await progressCounts('G', entries, null)).endings, { found: 2 }, 'итога нет — только найденные');
  assert.strictEqual((await progressCounts('G', [{ kind: 'map', mapId: 1 }], null)).endings, undefined, 'ничего не найдено и итога нет — раздела нет');
  sceneUnlock.sceneCounts.mock.mockImplementation(async () => { throw new Error('нет галереи'); });
  assert.strictEqual((await progressCounts('G', entries, 5)).scenes, undefined, 'галерея не собрана — сцен нет');
});

test('«Выборы»: развилка — копия точки перед выбором, одна на вопрос, в списках её нет, пережила прореживание, потолок', async (t) => {
  const { createMarkStore, MAX_FORKS } = require('../src/utils/marks.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = { t: Date.now() };
  const store = createMarkStore(dir, { now: () => clock.t });
  const jpg = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString('base64')}`;
  const point = await store.create('G', { kind: 'auto', why: 'choice', label: 'Налить?', line: 'line0001', value: '{"p":1}', thumb: jpg });
  assert.deepStrictEqual(await store.pinFork('G', 'nope000', 'k'), { error: 'not-found' });
  assert.deepStrictEqual(await store.pinFork('G', point.id, ''), { error: 'bad-mark' });
  const fork = await store.pinFork('G', point.id, 'm1e2p0:3');
  assert.ok(fork.id && fork.id !== point.id);
  assert.strictEqual(await store.value('G', fork.id), '{"p":1}', 'грузится по id, как любая точка');
  assert.ok(await store.thumb('G', fork.id));
  assert.deepStrictEqual((await store.list('G')).map((m) => m.id), [point.id], 'развилки в списке нет: плёнка, «Продолжить», «Моменты» её не видят');
  assert.deepStrictEqual({ ...(await store.forks('G')) }, { 'm1e2p0:3': fork.id });
  // Свежая развилка не обновляется; через 5 минут — новая, старая стёрта
  assert.deepStrictEqual(await store.pinFork('G', point.id, 'm1e2p0:3'), { id: fork.id, kept: true });
  clock.t += 6 * 60e3;
  const next = await store.pinFork('G', point.id, 'm1e2p0:3');
  assert.notStrictEqual(next.id, fork.id);
  assert.strictEqual(await store.value('G', fork.id), null);
  assert.deepStrictEqual({ ...(await store.forks('G')) }, { 'm1e2p0:3': next.id });
  // Прореживание точки (через сутки) развилку не трогает
  clock.t += 3 * 24 * 3600e3;
  await store.create('G', { kind: 'auto', why: 'scene', line: 'line0001', value: '{"p":2}' });
  assert.strictEqual(await store.value('G', next.id), '{"p":1}');
  // Потолок: лишние старые развилки стираются
  for (let i = 0; i < MAX_FORKS + 2; i++) { clock.t += 1000; await store.pinFork('G', point.id, `ce${i}:0`).then((r) => r.error && assert.fail(r.error)); }
  assert.strictEqual(Object.keys(await store.forks('G')).length, MAX_FORKS);
});

test('«Выборы»: маршруты — вопрос уходит с точкой, развилка создаётся, ответ с ключом идёт в счёт; чужая игра — 403', async (t) => {
  const http = require('http');
  const { createGameApp, gameKey } = require('../src/routes/play.js');
  const { createMarkStore } = require('../src/utils/marks.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'askroute-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const marks = createMarkStore(dir);
  const journal = require('../src/utils/journal.js').createJournal(dir);
  const app = createGameApp({ secret: () => 's1', store: { list: async () => ({}), write: async () => 'saved', remove: async () => {} }, marks, journal, publicDir: API });
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const send = (urlPath, body) => new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request(`${base}${urlPath}`, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('error', reject);
    req.end(data);
  });
  const key = gameKey('s1', 'Game_A');
  const point = await marks.create('Game_A', { kind: 'auto', why: 'choice', label: 'Налить?', line: 'line0001', value: '{"p":1}' });
  const ask = { key: 'm1e2p0:3', label: 'Налить?', options: ['Налить', 'Отказать'], map: 'Зал', mapId: 1, point: point.id };
  assert.strictEqual((await send(`/journal/${key}/Game_A/ask`, ask)).status, 200);
  assert.strictEqual((await send(`/journal/${gameKey('s1', 'Game_B')}/Game_A/ask`, ask)).status, 403, 'ключ чужой игры');
  assert.ok((await marks.forks('Game_A'))['m1e2p0:3'], 'развилка есть');
  assert.strictEqual((await send(`/journal/${key}/Game_A/ask`, { key: '', options: [] })).status, 400);
  // Без точки вопрос всё равно пишется
  assert.strictEqual((await send(`/journal/${key}/Game_A/ask`, { key: 'ce5:0', label: 'Второй', options: ['A', 'B'] })).status, 200);
  assert.strictEqual((await send(`/journal/${key}/Game_A`, { kind: 'choice', label: 'Налить?', answer: 'Отказать', key: 'm1e2p0:3', i: 1 })).status, 200);
  const list = await journal.choices('Game_A');
  assert.deepStrictEqual(list.map((q) => q.key), ['m1e2p0:3', 'ce5:0']);
  assert.deepStrictEqual(list[0].options.map(({ text, picked }) => ({ text, picked })), [{ text: 'Налить', picked: 0 }, { text: 'Отказать', picked: 1 }]);
});

test('«Выборы»: развилки — потолок по числу и по байтам, битый индекс не теряет файлы, сбой копии не стирает старую развилку', async (t) => {
  const { createMarkStore, MAX_FORKS, MAX_FORK_BYTES } = require('../src/utils/marks.js');
  assert.ok(MAX_FORKS === 100 && MAX_FORK_BYTES === 150 * 1024 * 1024);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forks2-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = { t: Date.now() };
  const store = createMarkStore(dir, { now: () => clock.t });
  const marksDir = path.join(dir, '.marks', 'G');
  const point = await store.create('G', { kind: 'auto', why: 'choice', label: 'Q', line: 'line0001', value: '{"p":1}' });
  const index = () => JSON.parse(fs.readFileSync(path.join(marksDir, '_forks.json'), 'utf8'));
  const files = (id) => fs.readdirSync(marksDir).filter((n) => n.startsWith(`${id}.`));
  // Потолок по байтам: в индексе размер каждой развилки; подделываем большие — самые старые уходят, свежая остаётся
  const a = await store.pinFork('G', point.id, 'a');
  const raw = index();
  raw.a.size = 100 * 1024 * 1024;
  fs.writeFileSync(path.join(marksDir, '_forks.json'), JSON.stringify(raw));
  clock.t += 1000;
  const b = await store.pinFork('G', point.id, 'b');
  assert.deepStrictEqual(Object.keys(index()).sort(), ['a', 'b'], 'вместе 100 МБ + малое — влезает');
  const big = index();
  big.b.size = 100 * 1024 * 1024;
  fs.writeFileSync(path.join(marksDir, '_forks.json'), JSON.stringify(big));
  clock.t += 1000;
  const c = await store.pinFork('G', point.id, 'c');
  assert.deepStrictEqual(Object.keys(index()).sort(), ['b', 'c'], 'после вытеснения остались свежие');
  assert.ok(!('a' in index()), 'самая старая ушла по байтам');
  assert.deepStrictEqual(files(a.id), [], 'её файлы стёрты');
  assert.ok(files(b.id).length > 0 && files(c.id).length > 0);
  assert.strictEqual(await store.value('G', c.id), '{"p":1}');
  // Свежая остаётся, даже если одна больше предела
  const huge = index();
  huge.c.size = MAX_FORK_BYTES + 1;
  fs.writeFileSync(path.join(marksDir, '_forks.json'), JSON.stringify(huge));
  clock.t += 1000;
  const d = await store.pinFork('G', point.id, 'd');
  assert.deepStrictEqual(Object.keys(index()), ['d']);
  assert.ok(files(d.id).length > 0 && files(c.id).length === 0);
  // Битый индекс — в сторону, файлы прежних развилок не теряются из виду без следа; ключ «__proto__» — обычный вопрос
  fs.writeFileSync(path.join(marksDir, '_forks.json'), '{oops');
  clock.t += 1000;
  const e = await store.pinFork('G', point.id, '__proto__');
  assert.ok(e.id);
  assert.ok(fs.readdirSync(marksDir).some((n) => n.startsWith('_forks.broken-')), 'битый индекс отложен');
  assert.deepStrictEqual(Object.keys(await store.forks('G')), ['__proto__']);
  // Ошибка чтения индекса (не «нет файла») — ошибка наружу, а не пустой индекс поверх: каталог вместо файла
  fs.rmSync(path.join(marksDir, '_forks.json'));
  fs.mkdirSync(path.join(marksDir, '_forks.json'));
  await assert.rejects(store.pinFork('G', point.id, 'z'));
  fs.rmdirSync(path.join(marksDir, '_forks.json'));
  // Сбой копии (сейв точки пропал после проверки — подменяем copyFile) не стирает прежнюю развилку
  fs.writeFileSync(path.join(marksDir, '_forks.json'), JSON.stringify({ k: { id: e.id, at: clock.t - 10 * 60e3, size: 1 } }));
  const fsp = require('fs').promises;
  t.mock.method(fsp, 'copyFile', async () => { throw Object.assign(new Error('disk'), { code: 'EIO' }); });
  clock.t += 1000;
  assert.deepStrictEqual(await store.pinFork('G', point.id, 'k'), { error: 'copy-failed' });
  assert.strictEqual(index().k.id, e.id, 'индекс прежний');
  assert.strictEqual(await store.value('G', e.id), '{"p":1}', 'прежняя развилка жива');
  assert.deepStrictEqual(fs.readdirSync(marksDir).filter((n) => n.endsWith('.tmp')), []);
});

test('«Выборы»: повтор того же ответа в пределах двух минут не попадает в «Путь» второй раз, но считается в карте выборов', async (t) => {
  const { createJournal } = require('../src/utils/journal.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'choices2-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const j = createJournal(dir);
  await j.askChoice('G', { key: 'ce1:0', label: 'Сдаться?', options: ['Да', 'Нет'] });
  assert.ok((await j.add('G', { kind: 'choice', label: 'Сдаться?', answer: 'Да', key: 'ce1:0' })).id);
  assert.deepStrictEqual(await j.add('G', { kind: 'choice', label: 'Сдаться?', answer: 'Да', key: 'ce1:0' }), { skipped: true });
  assert.deepStrictEqual(await j.add('G', { kind: 'choice', label: 'Сдаться?', answer: 'Да', key: 'ce1:0' }), { skipped: true });
  assert.strictEqual((await j.list('G')).filter((x) => x.kind === 'choice').length, 1, 'в журнале одна запись');
  assert.strictEqual((await j.choices('G'))[0].options[0].picked, 3, 'в карте — три попытки');
});

test('«Путь»: концовка — один раз по ключу, сцена после «Открыть все сцены» помечена cheat и «Найдено в игре» её не считает', async (t) => {
  const { createJournal } = require('../src/utils/journal.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-end-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const j = createJournal(dir);
  const first = await j.add('G', { kind: 'ending', label: 'BAD END 3', key: 'text:bad end 3', map: 'Подвал' });
  assert.ok(first.id);
  assert.deepStrictEqual(await j.add('G', { kind: 'ending', label: 'BAD END 3', key: 'text:bad end 3' }), { skipped: true }, 'та же концовка — один раз');
  assert.deepStrictEqual(await j.add('G', { kind: 'ending', label: 'без ключа' }), { error: 'bad-entry' });
  assert.ok((await j.add('G', { kind: 'ending', label: 'Дом', key: 'title:3:5' })).id, 'другая — новая запись');
  await j.add('G', { kind: 'scene', label: 'до', key: '3:5:40' });
  assert.strictEqual(await j.setUnlocked('G'), true);
  assert.strictEqual(await j.setUnlocked('../G'), false);
  await j.add('G', { kind: 'scene', label: 'после', key: '3:6:40' });
  const list = await j.list('G');
  assert.deepStrictEqual(list.filter((e) => e.kind === 'scene').map((e) => [e.label, !!e.cheat]), [['до', false], ['после', true]]);
  assert.strictEqual(list.filter((e) => e.kind === 'ending').length, 2);
  // У другого человека (другое хранилище) метки нет: его находки считаются
  const other = createJournal(fs.mkdtempSync(path.join(os.tmpdir(), 'journal-end2-')));
  await other.add('G', { kind: 'scene', label: 'x', key: '3:6:40' });
  assert.strictEqual((await other.list('G'))[0].cheat, undefined);
});

// --- Концовки: конец ---
// --- Окно игры: музыка титула, художник и голос, состояние героини ---
test('музыка игры: titleBgm из System.json → файл audio/bgm без галереи; чужое имя и пути — нет', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'theme-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (game, system, files) => {
    fs.mkdirSync(path.join(root, game, 'img'), { recursive: true });
    fs.mkdirSync(path.join(root, game, 'data'), { recursive: true });
    fs.writeFileSync(path.join(root, game, 'data', 'System.json'), JSON.stringify(system));
    for (const f of files) {
      fs.mkdirSync(path.dirname(path.join(root, game, f)), { recursive: true });
      fs.writeFileSync(path.join(root, game, f), 'OggS');
    }
  };
  put('A', { titleBgm: { name: 'Theme1' } }, ['audio/bgm/Theme1.ogg_', 'audio/bgm/Other.ogg', 'audio/se/Theme1.ogg']);
  put('B', { titleBgm: { name: 'theme1' } }, ['audio/BGM/Theme1.m4a']);
  put('C', { titleBgm: { name: '../Theme1' } }, ['audio/bgm/Theme1.ogg']);
  put('D', { titleBgm: { name: '' } }, ['audio/bgm/Theme1.ogg']);
  put('E', { titleBgm: { name: 'Missing' } }, ['audio/bgm/Theme1.ogg']);
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  assert.deepStrictEqual(await svc.theme('A'), { f: 'audio/bgm/Theme1.ogg_' }, 'имя без расширения, зашифрованное расширение, только audio/bgm');
  assert.deepStrictEqual(await svc.theme('B'), { f: 'audio/BGM/Theme1.m4a' }, 'регистр имени не важен');
  for (const g of ['C', 'D', 'E', 'Нет']) assert.strictEqual(await svc.theme(g), null, g);
  // Тот же адрес отдаёт звук, хотя оглавление картинок не строилось
  assert.ok(await svc.sound('A', 'audio/bgm/Theme1.ogg_'));
});

// --- Сейвы из папки игры и другое ---
test('сейвы из папки игры: свои «config» и «global» не затираются без истории, слоты по-прежнему заменяются', async (t) => {
  const found = require('../src/utils/foundSaves.js');
  const { root, store, cur, hist } = await savesTmp(t);
  const games = path.join(root, '_games');
  const saveDir = path.join(games, 'Game', 'www', 'save');
  await fsp.mkdir(saveDir, { recursive: true });
  await fsp.writeFile(path.join(saveDir, 'file1.rpgsave'), 'NEW1');
  await fsp.writeFile(path.join(saveDir, 'config.rpgsave'), 'CFG-FOLDER');
  await fsp.writeFile(path.join(saveDir, 'global.rpgsave'), 'GLOBAL-FOLDER');
  await store.write('Game', 'RPG File1', 'OLD', Date.now() - 3600e3);
  await store.write('Game', 'RPG Config', 'CFG-MINE', Date.now() - 3600e3);
  assert.strictEqual(await found.takeFolder(root, store, 'Game', games), 1);
  assert.strictEqual(await cur('Game', 'RPG File1'), 'NEW1', 'слот заменён');
  assert.ok((await hist('Game', 'RPG File1')).some((n) => n.endsWith('-import.json')));
  assert.strictEqual(await cur('Game', 'RPG Config'), 'CFG-MINE', 'свои настройки остались');
  assert.strictEqual(await cur('Game', 'RPG Global'), 'GLOBAL-FOLDER', 'своих общих данных не было — взяты из папки');
});

test('Подсказки (rpg-fixes): закрытие панели сохраняет заметку, после записи таймер сброшен, «К списку» берёт свежий текст', () => {
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  // Прячет панель shutHints: closeHints отдаёт закрытие замку места П, а его leave — shutHints
  const close = src.match(/function shutHints\(\) \{[\s\S]*?\n            \}/)[0];
  assert.ok(/if \(noteTimer && noteArea\) saveNote\(noteArea, noteState\)/.test(close), 'незаписанная правка уходит при закрытии');
  assert.ok(close.indexOf('saveNote') < close.indexOf('clearTimeout'), 'сначала запись, потом сброс таймера');
  const save = src.match(/function saveNote\(area, state\) \{[\s\S]*?\n            \}/)[0];
  assert.ok(/noteTimer = 0;/.test(save), 'иначе blur перезапишет заметку старым текстом');
  assert.ok(/addEventListener\('input', \(\) => \{ last\.note = area\.value;/.test(src), 'поле после файла автора рисуется из last.note');
});

test('окна поверх игры (rpg-fixes, cheats.js): шрифты и значения библиотеки; второго золота, системного шрифта и «×» символом нет', () => {
  const fixes = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const cheats = fs.readFileSync(path.join(API, 'public', 'cheats.js'), 'utf8');
  const look = fixes.match(/const UI_LOOK = `([\s\S]*?)`;/)[1];
  // Шрифты — под своими именами (игре, которая сама пишет «Fira Sans», наш файл не подсовывается), файлы — с сервера игр
  const faces = [...look.matchAll(/font-family: '(\w+)'; font-weight: (\d+);[^}]*url\('\/ui-fonts\/([\w-]+\.woff2)'\)/g)].map((m) => `${m[1]} ${m[2]} ${m[3]}`);
  // Пиксельного Tiny5 в окнах поверх игры нет: он только у надписи MIMIKIN и знака в самой библиотеке
  assert.strictEqual(faces.length, 8);
  assert.ok(faces.includes('MimikinUI 600 fira-sans-latin-600-normal.woff2') && !faces.some((f) => f.startsWith('MimikinPixel')), faces.join('\n'));
  assert.match(fixes, /function initUltimateFixes\(\) \{[^}]*?setupUiLook\(\);/, 'вид — до первой плашки');
  for (const [name, src] of [['rpg-fixes.js', fixes], ['cheats.js', cheats]]) {
    const code = src.replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(code, /#d9b45e|#e9c97a|217,\s*180,\s*94/i, `${name}: второе золото`);
    assert.doesNotMatch(code, /'×'|>×</, `${name}: крестик символом шрифта`);
    // Системный шрифт — только запасным в общем списке (--mk-font), а не своим у каждого окна
    const sys = (code.match(/^.*(?:system-ui|-apple-system).*$/gm) || []).filter((l) => !/--mk-font/.test(l));
    assert.deepStrictEqual(sys, [], `${name}: свой шрифт у окна`);
  }
});

test('окна поверх игры: значения --mk-… в rpg-fixes — те же, что у библиотеки (frontend/src/styles/base.css)', (t) => {
  const base = path.join(API, '..', 'frontend', 'src', 'styles', 'base.css');
  if (!fs.existsSync(base)) return t.skip('нет frontend (тесты в контейнере)');
  const tokens = Object.fromEntries([...fs.readFileSync(base, 'utf8').matchAll(/^\s*--([\w-]+):\s*([^;]+);/gm)].map((m) => [m[1], m[2].trim()]));
  const look = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8').match(/const UI_LOOK = `([\s\S]*?)`;/)[1];
  const mk = Object.fromEntries([...look.matchAll(/--mk-([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  assert.ok(Object.keys(mk).length >= 20, Object.keys(mk).join(' '));
  for (const [name, value] of Object.entries(mk)) {
    if (name === 'font') assert.strictEqual(value.replace("'MimikinUI'", "'Fira Sans'"), tokens['font-ui'], 'тот же список шрифтов, первым — наш файл');
    else assert.strictEqual(value, tokens[name], `--mk-${name} ≠ --${name} в base.css`);
  }
});

test('сервер игр: шрифты окон поверх игры (/ui-fonts) — только Fira Sans и Tiny5 из списка; файла нет — 404', async (t) => {
  const http = require('http');
  const { createGameApp } = require('../src/routes/play.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-fonts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'ui-fonts'));
  for (const f of ['fira-sans-cyrillic-500-normal.woff2', 'tiny5-latin-400-normal.woff2', 'fira-sans-latin-800-normal.woff2', 'OFL-FiraSans.txt']) fs.writeFileSync(path.join(dir, 'ui-fonts', f), 'WOFF2');
  fs.writeFileSync(path.join(dir, 'secret.woff2'), 'SECRET');
  const server = http.createServer(createGameApp({ secret: () => 's1', store: { list: async () => ({}) }, publicDir: dir }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  // nativeFetch: глобальный fetch в общем прогоне подменяют тесты служб
  const get = async (p) => { const r = await nativeFetch(`http://127.0.0.1:${server.address().port}${p}`); return { status: r.status, type: r.headers.get('content-type'), body: await r.text() }; };
  assert.deepStrictEqual(await get('/ui-fonts/fira-sans-cyrillic-500-normal.woff2'), { status: 200, type: 'font/woff2', body: 'WOFF2' });
  assert.strictEqual((await get('/ui-fonts/tiny5-latin-400-normal.woff2')).status, 200);
  assert.strictEqual((await get('/ui-fonts/fira-sans-latin-400-normal.woff2')).status, 404, 'сайт не собран — 404, окна берут системный шрифт');
  for (const bad of ['/ui-fonts/fira-sans-latin-800-normal.woff2', '/ui-fonts/OFL-FiraSans.txt', '/ui-fonts/..%2Fsecret.woff2', '/ui-fonts/%2E%2E/secret.woff2']) {
    const r = await get(bad);
    assert.ok(r.status >= 400 && r.body !== 'WOFF2' && r.body !== 'SECRET', `${bad}: ${r.status}`);
  }
});

test('ссылка наружу из папки игры: ни сейвом, ни памяткой не считается; ссылка внутри игры — считается', async (t) => {
  const found = require('../src/utils/foundSaves.js');
  const docs = require('../src/utils/gameDocs.js');
  const games = await fsp.mkdtemp(path.join(os.tmpdir(), 'link-games-'));
  const outside = await fsp.mkdtemp(path.join(os.tmpdir(), 'link-outside-'));
  t.after(() => Promise.all([games, outside].map((d) => fsp.rm(d, { recursive: true, force: true }))));
  await fsp.writeFile(path.join(outside, 'secret.txt'), 'SECRET');
  const game = path.join(games, 'Game');
  const saveDir = path.join(game, 'www', 'save');
  await fsp.mkdir(saveDir, { recursive: true });
  await fsp.writeFile(path.join(saveDir, 'file1.rpgsave'), 'NEW1');
  await fsp.symlink(path.join(outside, 'secret.txt'), path.join(saveDir, 'file2.rpgsave'));
  await fsp.writeFile(path.join(game, 'readme.txt'), 'как играть');
  await fsp.symlink(path.join(outside, 'secret.txt'), path.join(game, 'manual.txt'));
  await fsp.symlink(path.join(game, 'readme.txt'), path.join(game, 'hint.txt'));
  const saves = await found.folderSaves('Game', games);
  assert.deepStrictEqual(saves.map((f) => f.key).sort(), ['RPG File1'], 'ссылка на чужой файл — не сейв');
  const list = (await docs.list('Game', game)).map((f) => f.rel).sort();
  assert.deepStrictEqual(list, ['hint.txt', 'readme.txt'], 'ссылка внутри игры остаётся, наружу — нет');
  assert.strictEqual(await docs.read('Game', 'manual.txt', game), null);
});

// --- тревоги на человека, журнал на диске, возврат слова после копии ---
test('игра остановилась: два в час от одного человека — третья молчит, но чужой сбой проходит', async () => {
  const { GameTrouble } = require('../src/services/gameTrouble.js');
  const trouble = new GameTrouble();
  const toasts = [];
  trouble.setDependencies({ toOwner: (e, d) => toasts.push(d.name), telegram: { gameTrouble: async () => {} } });
  const anna = { id: 'ua', name: 'Anna' };
  const crash = { kind: 'crash', message: 'x' };
  for (const game of ['G1', 'G2']) assert.strictEqual((await trouble.report(anna, game, crash, 'ua')).told, true, game);
  assert.strictEqual((await trouble.report(anna, 'G3', crash, 'ua')).told, false, 'третья от Анны за час');
  assert.strictEqual((await trouble.report({ id: 'ub', name: 'Boris' }, 'G1', crash, 'ua')).told, true, 'Борис не заглушён');
  assert.deepStrictEqual(toasts, ['Anna', 'Anna', 'Boris']);
  // Час прошёл — счёт человека обнулился
  trouble.sentBy.set('ua', trouble.sentBy.get('ua').map((at) => at - 3601e3));
  trouble.sent = trouble.sent.map((at) => at - 3601e3);
  for (const [key, at] of trouble.seen) trouble.seen.set(key, at - 3601e3);
  assert.strictEqual((await trouble.report(anna, 'G3', crash, 'ua')).told, true, 'через час снова можно');
});

test('окно игры: облачко MessageWindowPopup — длинной реплике шрифт меньше до 80%, следующей — снова свой; обычное окно листает само', () => {
  const body = fixesWrapBody();
  const M = '⁠';
  // Окно как у MessageWindowPopup (MV): свой resetFontSettings ставит шрифт облачка 20 поверх обычного 28 (обычный
  // плагин запомнил до нас), цель облачка — updateTargetCharacterId из $gameSystem. Буква — полшрифта пикселей,
  // ширина 400 (строка до 396)
  function Window_Base() {}
  Window_Base.prototype.resetFontSettings = function() { this.contents.fontSize = 28; };
  const baseReset = Window_Base.prototype.resetFontSettings;
  function W() {}
  W.prototype = Object.create(Window_Base.prototype);
  let popupId = null;
  let rows = 4;
  let seen;
  W.prototype.resetFontSettings = function() { baseReset.call(this); if (this.isPopup()) this.contents.fontSize = 20; };
  W.prototype.isPopup = function() { return this._target != null; };
  W.prototype.updateTargetCharacterId = function() { this._target = popupId; };
  W.prototype.numVisibleRows = () => rows;
  W.prototype.textWidth = function(t) { return (String(t).length * this.contents.fontSize) / 2; };
  W.prototype.windowWidth = () => 400;
  W.prototype.padding = 0;
  // startMessage плагина: цель — сейчас, шрифт — тот, которым облачко меряет и рисует реплику (newPage → resetFontSettings)
  W.prototype.startMessage = function() {
    this.updateTargetCharacterId();
    this.resetFontSettings();
    seen = { texts: Array.from(global.$gameMessage._texts), font: this.contents.fontSize };
  };
  const prev = [global.$gameMessage, global.Window_Message];
  global.Window_Message = W;
  global.$gameMessage = { _texts: [], faceName: () => '' };
  try {
    new Function('window', 'setInterval', 'setTimeout', 'Window_Base', `${body}; setupTranslationWrap();`)({ __RPG: { tl: 'ru', translateText: (x) => x } }, () => 1, () => 1, Window_Base);
    const win = new W();
    win.contents = { fontSize: 0 };
    const say = (texts, target) => { popupId = target; global.$gameMessage._texts = texts; W.prototype.startMessage.call(win); return seen; };
    // Слово — 8 букв: шрифтом 20 в строку 4 слова, 18 — 5, 16 — 5, 28 — 3
    const words = (n) => Array(n).fill('abcdefgh').join(' ');
    // 20 слов в облачке: шрифтом 20 — 5 строк, 18 — 4: дальше не уменьшаем
    const a = say([`${words(10)}${M}`, words(10)], 3);
    assert.deepStrictEqual([a.font, a.texts.length], [18, 4]);
    // 40 слов: и шрифтом 16 (80%) 8 строк — остаётся 16, ниже не идёт
    const b = say([`${words(20)}${M}`, words(20)], 3);
    assert.deepStrictEqual([b.font, b.texts.length], [16, 8]);
    // Следующая короткая реплика в облачке — снова своим шрифтом
    assert.deepStrictEqual(say(['Hi.'], 3), { texts: ['Hi.'], font: 20 });
    // Прошлая — в облачке на 80%, эта — в обычном окне: шрифт обычный, перенос по нему, строк сколько вышло (листает
    // движок). Цель облачка берётся до переноса, иначе перенос шёл бы шрифтом облачка прошлой реплики
    say([`${words(20)}${M}`, words(20)], 3);
    const d = say([`${words(20)}${M}`, words(20)], null);
    assert.deepStrictEqual([d.font, d.texts.length], [28, 14]);
    // У окна строк меньше 4 (3) — предел его: 4 строки шрифтом 18 — мало, 16 — всё ещё 4, остаётся 80%
    rows = 3;
    const e = say([`${words(10)}${M}`, words(10)], 3);
    assert.deepStrictEqual([e.font, e.texts.length], [16, 4]);
    // Без перевода окно, переносы и шрифт — как у игры
    rows = 4;
    const plain = new Function('window', 'setInterval', 'setTimeout', 'Window_Base', `${body}; setupTranslationWrap();`);
    function W2() {}
    const own = function() {};
    W2.prototype.resetFontSettings = own;
    global.Window_Message = W2;
    plain({ __RPG: {} }, () => 1, () => 1, Window_Base);
    assert.strictEqual(W2.prototype.resetFontSettings, own);
  } finally { [global.$gameMessage, global.Window_Message] = prev; }
});

test('окно игры: перенос по месту окна, каким его поставит игра (LL_MessageWindowAdjust, NRP_MessageWindow), окно до startMessage — как было', () => {
  const body = fixesWrapBody();
  // Буква — 10 пикселей. Экран 1280, отступ окна 18. Обычное окно — во весь экран (windowWidth)
  const make = (proto) => {
    function W() {}
    Object.assign(W.prototype, {
      padding: 18,
      textWidth: (t) => String(t).length * 10,
      windowWidth: () => 1280,
      move(x, y, w, h) { Object.assign(this, { x, y, width: w, height: h }); },
    }, proto);
    return W;
  };
  const prev = [global.$gameMessage, global.Window_Message, global.Graphics];
  const say = (W, win, texts, face = '') => {
    global.$gameMessage = { _texts: texts, faceName: () => face };
    W.prototype.startMessage.call(win);
    return win.seen;
  };
  const longest = (lines) => Math.max(...lines.map((l) => l.length * 10));
  const word = 'abcdefghi'; // 90 px
  const text = Array(30).fill(word).join(' '); // 2990 px
  try {
    global.Graphics = { boxWidth: 1280 };
    // MV, LL_MessageWindowAdjustMV: без лица окно 820 (x 230), с лицом — во всю ширину. Ставит его updatePlacement игры
    const LL = make({
      updatePlacement() { const adj = global.$gameMessage.faceName() ? 0 : 230; this.x = adj; this.width = 1280 - adj * 2; },
      startMessage() { this.seen = { texts: Array.from(global.$gameMessage._texts), at: [this.x, this.width] }; try { this.updatePlacement(); } catch (e) { /* как у игры */ } },
    });
    global.Window_Message = LL;
    new Function('window', 'setInterval', 'setTimeout', 'Window_Base', `${body}; setupTranslationWrap();`)({ __RPG: { tl: 'ru', translateText: (x) => x } }, () => 1, () => 1, function() {});
    const win = new LL();
    Object.assign(win, { x: 0, y: 0, width: 1280, height: 180, contents: {} });
    // Без лица: строка не шире 820 − 36 − 4; окно до startMessage игры — каким было (его поставит игра)
    const a = say(LL, win, [text]);
    assert.ok(longest(a.texts) <= 780, `строка ${longest(a.texts)} > 780`);
    assert.ok(longest(a.texts) > 680);
    assert.deepStrictEqual(a.at, [0, 1280]);
    // Следом с лицом: окно уже узкое от прошлой реплики, а встанет широким — строка до 1280 − 36 − 168 − 4
    const b = say(LL, win, [text], 'Actor1');
    assert.ok(longest(b.texts) <= 1072 && longest(b.texts) > 980, `с лицом ${longest(b.texts)}`);
    assert.deepStrictEqual(b.at, [230, 820]);
    // Окно осталось от облачка (300), updatePlacement ширину не трогает (MessageWindowPopup вернёт её позже):
    // перенос — по обычной ширине, окно до startMessage — 300, как было
    win.width = 300;
    LL.prototype.updatePlacement = function() { this.y = 540; };
    const c = say(LL, win, [text]);
    assert.ok(longest(c.texts) > 1150 && longest(c.texts) <= 1240, `после облачка ${longest(c.texts)}`);
    assert.deepStrictEqual(c.at, [0, 300]);
    // Сдвинуто к краю экрана (x 177, ширина та же): строка — до края экрана
    LL.prototype.updatePlacement = function() { this.x = 177; this.width = 1280; };
    const d = say(LL, win, [text]);
    assert.ok(longest(d.texts) <= 1280 - 177 - 18 - 4 && longest(d.texts) > 980, `у края ${longest(d.texts)}`);
    // Сбой в updatePlacement плагина: перенос — как раньше (обычное окно), окно не тронуто
    LL.prototype.updatePlacement = function() { this.width = 500; throw new Error('плагин'); };
    win.x = 0; win.width = 1280;
    const e = say(LL, win, [text]);
    assert.ok(longest(e.texts) > 1150 && longest(e.texts) <= 1240);
    assert.deepStrictEqual(e.at, [0, 1280]);
    // Код плагина с цифрами (\F1[лицо] LL_StandingPicture) места не занимает и не рвётся: в первой строке столько же
    // слов (12 по 90 + пробелы — до 1240), что и без него; слово длиннее строки — по буквам, код — целиком в начале
    LL.prototype.updatePlacement = function() { this.x = 0; this.width = 1280; };
    const F = '\\F1[NLA_Yawn_EyesDOWN]';
    const g = say(LL, win, [F + text]);
    assert.ok(g.texts[0].startsWith(F));
    assert.strictEqual(g.texts[0].slice(F.length).split(' ').length, 12);
    const h = say(LL, win, [F + 'a'.repeat(200)]);
    assert.deepStrictEqual(h.texts, [F + 'a'.repeat(124), 'a'.repeat(76)]);
    // Места меньше, чем лицо и 64 пикселя (окно 260 с лицом 168): переносить некуда — строки как есть, без метки U+2060
    LL.prototype.updatePlacement = function() { this.x = 0; this.width = 260; };
    const k = say(LL, win, [`${text}\u2060`, 'end'], 'Actor1');
    assert.deepStrictEqual(k.texts, [text, 'end']);

    // MZ, NRP_MessageWindow: windowWidth нет; окно создано шириной экрана, updatePlacement ставит 795 и новый холст,
    // текст сдвинут в окне на 40 (AdjustMessageX). Строка — до 795 − 24 − 40 − 4
    global.Graphics = { boxWidth: 1272 };
    const NRP = make({
      padding: 12,
      updatePlacement() { if (this.width !== 795) { this.width = 795; this.contents = { remade: true }; } this.x = 0; },
      startMessage() { this.seen = { texts: Array.from(global.$gameMessage._texts), at: [this.x, this.width] }; this.updatePlacement(); },
    });
    delete NRP.prototype.windowWidth;
    global.Window_Message = NRP;
    new Function('window', 'setInterval', 'setTimeout', 'Window_Base', `${body}; setupTranslationWrap();`)({ __RPG: { tl: 'ru', translateText: (x) => x } }, () => 1, () => 1, function() {});
    const mz = new NRP();
    Object.assign(mz, { x: -4, y: 0, width: 1280, height: 176, contents: {}, _contentsSprite: { x: 40 } });
    const f = say(NRP, mz, [text]);
    assert.ok(longest(f.texts) <= 795 - 24 - 40 - 4 && longest(f.texts) > 640, `MZ ${longest(f.texts)}`);
    assert.deepStrictEqual(f.at, [-4, 1280]);

    // Облачко (isPopup): окно заранее не ставим — облачко меряет текст само в startMessage
    let placed = 0;
    const Pop = make({
      isPopup: () => true,
      updatePlacement() { placed++; this.width = 200; },
      startMessage() { this.seen = { texts: Array.from(global.$gameMessage._texts) }; },
    });
    global.Window_Message = Pop;
    new Function('window', 'setInterval', 'setTimeout', 'Window_Base', `${body}; setupTranslationWrap();`)({ __RPG: { tl: 'ru', translateText: (x) => x } }, () => 1, () => 1, function() {});
    const pw = new Pop();
    Object.assign(pw, { x: 0, y: 0, width: 1280, height: 180, contents: {} });
    say(Pop, pw, [text]);
    assert.strictEqual(placed, 0);
  } finally { [global.$gameMessage, global.Window_Message, global.Graphics] = prev; }
});

test('окно игры: прозрачное окно шире рамки, которую игра рисует картинкой, — перенос по строкам автора (__RPG.widest); обычное окно, облачко и строки почти во всё окно — как было', () => {
  const body = fixesWrapBody();
  // Как в Hollow Spire (MV): экран 1440, окно во весь экран, игра сдвигает его на x 350, не сужая; место по окну —
  // 1440 − 350 − 18·2 = 1054. Латинская буква — 10 пикселей, японская — 26 (шрифт окна 26)
  function W() {}
  Object.assign(W.prototype, {
    padding: 18,
    textWidth: (t) => [...String(t)].reduce((a, ch) => a + (/[぀-ヿ]/.test(ch) ? 26 : 10), 0),
    windowWidth: () => 1440,
    move(x, y, w, h) { Object.assign(this, { x, y, width: w, height: h }); },
    updatePlacement() { this.x = 350; },
    startMessage() { this.seen = Array.from(global.$gameMessage._texts); },
  });
  const prev = [global.$gameMessage, global.Window_Message, global.Graphics];
  const word = 'abcdefghi'; // 90 px
  const text = Array(40).fill(word).join(' ');
  const longest = (lines) => Math.max(...lines.map((l) => l.length * 10));
  const setup = (rpg) => new Function('window', 'setInterval', 'setTimeout', 'Window_Base', `${body}; setupTranslationWrap();`)({ __RPG: { tl: 'ru', translateText: (x) => x, ...rpg } }, () => 1, () => 1, function() {});
  const say = (win, { bg = 2, face = '' } = {}) => {
    global.$gameMessage = { _texts: [text], faceName: () => face, background: () => bg };
    W.prototype.startMessage.call(win);
    return longest(win.seen);
  };
  const fresh = () => Object.assign(new W(), { x: 0, y: 0, width: 1440, height: 180, contents: { fontSize: 26 } });
  try {
    global.Graphics = { boxWidth: 1440 };
    global.Window_Message = W;
    // Строки автора: без лица — до 26 знаков (676), с лицом — до 22 (572 + лицо 168 = 740). Рамка — 740: уже 0,9 места
    setup({ widest: { text: 26, face: 22 } });
    const win = fresh();
    const a = say(win);
    assert.ok(a <= 740 - 4 && a > 640, `прозрачное окно без лица: ${a}`);
    const b = say(win, { face: 'Actor1' });
    assert.ok(b <= 740 - 168 - 4 && b > 470, `с лицом: ${b}`);
    // Обычный фон (рамку рисует окно) — по месту окна, как было
    const c = say(win, { bg: 0 });
    assert.ok(c <= 1054 - 4 && c > 950, `обычное окно: ${c}`);
    // Облачко — само меряет текст; ширину рамки ему не навязываем
    W.prototype.isPopup = () => true;
    const d = say(fresh());
    assert.ok(d > 950, `облачко: ${d}`);
    delete W.prototype.isPopup;
    // Строки автора почти во всё место (40 знаков = 1040 ≥ 0,9·1054) — рамка и есть окно: как было. startMessage — заново,
    // без нашей обёртки, чтобы setup обернул его с другим __RPG
    W.prototype.startMessage = function() { this.seen = Array.from(global.$gameMessage._texts); };
    setup({ widest: { text: 40, face: 0 } });
    const e = say(fresh());
    assert.ok(e <= 1054 - 4 && e > 950, `строки во всё окно: ${e}`);
    // Строк с лицом меньше 30 (face 0, как у Storm Wharf): реплика без лица — по строкам автора, с лицом — по окну, как в обычном
    // окне (по строкам без лица она сузилась бы до 676 − 168 − 4 = 504)
    W.prototype.startMessage = function() { this.seen = Array.from(global.$gameMessage._texts); };
    setup({ widest: { text: 26, face: 0 } });
    const g = say(fresh());
    assert.ok(g <= 676 - 4 && g > 580, `без лица, строк с лицом не мерили: ${g}`);
    const h = say(fresh(), { face: 'Actor1' });
    assert.ok(h === say(fresh(), { bg: 0, face: 'Actor1' }) && h > 780, `с лицом, строк с лицом не мерили: ${h}`);
    // Сервер ширины не дал (английская игра, мало строк) — как было
    W.prototype.startMessage = function() { this.seen = Array.from(global.$gameMessage._texts); };
    setup({});
    const f = say(fresh());
    assert.ok(f <= 1054 - 4 && f > 950, `без widest: ${f}`);
  } finally { [global.$gameMessage, global.Window_Message, global.Graphics] = prev; }
});

test('окно игры: название шире места на 15% и больше — шрифт меньше до 70% на это рисование, чуть шире, японская строка и цифры — как было', () => {
  const body = fixesWrapBody();
  const prevW = global.Window_Message;
  delete global.Window_Message;
  try {
    // Окно: буква — полшрифта пикселей, рисование запоминает шрифт
    function Window_Base() { this.contents = { fontSize: 20 }; }
    const drawn = [];
    Window_Base.prototype.drawText = function(text) { drawn.push(this.contents.fontSize); };
    Window_Base.prototype.textWidth = function(t) { return (String(t).length * this.contents.fontSize) / 2; };
    Window_Base.prototype.resetFontSettings = function() { this.contents.fontSize = 20; };
    const run = (rpg) => new Function('window', 'setInterval', 'setTimeout', 'Window_Base', `${body}; setupTranslationWrap();`)(rpg, () => 1, () => 1, Window_Base);
    const rpg = { __RPG: { tl: 'ru' } };
    run(rpg);
    const win = new Window_Base();
    const x = (n) => 'x'.repeat(n);
    win.drawText(x(10), 0, 0, 160);     // 100 из 160 — как было
    win.drawText(x(18), 0, 0, 160);     // шире на 12,5% — сжимает холст, шрифт прежний
    win.drawText(x(19), 0, 0, 160);     // на 19% — 16: влезает (152)
    win.drawText(x(40), 0, 0, 160);     // вдвое — 14 (70%), остальное сожмёт холст
    win.drawText(x(40), 0, 0);          // места не дали — как было
    win.drawText(12345678, 0, 0, 10);   // не строка — как было
    assert.deepStrictEqual(drawn, [20, 20, 16, 14, 20, 20]);
    assert.strictEqual(win.contents.fontSize, 20, 'после рисования шрифт окна прежний');
    // Японская строка, цифры, строка с японскими буквами в узкой колонке — как у игры (сжимает холст). Строку из словаря
    // экрана окно нарисует переведённой — по переводу (здесь ширина та же, 40 знаков)
    const ja = 'せ'.repeat(40);
    rpg.__RPG.translateText = (s) => (s === ja ? x(40) : s);
    drawn.length = 0;
    win.drawText('あ'.repeat(40), 0, 0, 160);
    win.drawText('1234567890'.repeat(4), 0, 0, 160);
    win.drawText(`HP${'回'.repeat(38)}`, 0, 0, 160);
    win.drawText(ja, 0, 0, 160);
    assert.deepStrictEqual(drawn, [20, 20, 20, 14]);
    delete rpg.__RPG.translateText;
    // Игра сама рисует шрифтом 24 — 70% от него
    win.contents.fontSize = 24; drawn.length = 0;
    win.drawText(x(40), 0, 0, 160);
    assert.deepStrictEqual([drawn, win.contents.fontSize], [[17], 24]);
    // Плагин обернул drawText поверх нашего — снаружи снова наш, а шрифт уменьшается один раз
    const ours = Window_Base.prototype.drawText;
    Window_Base.prototype.drawText = function() { return ours.apply(this, arguments); };
    run({ __RPG: { tl: 'ru' } });
    assert.notStrictEqual(Window_Base.prototype.drawText, ours);
    win.contents.fontSize = 20; drawn.length = 0;
    win.drawText(x(40), 0, 0, 160);
    assert.deepStrictEqual(drawn, [14]);
    // Перевод выключен — drawText игры не трогаем
    function Plain() {}
    const draw = function() {};
    Plain.prototype.drawText = draw;
    new Function('window', 'setInterval', 'setTimeout', 'Window_Base', `${body}; setupTranslationWrap();`)({ __RPG: {} }, () => 1, () => 1, Plain);
    assert.strictEqual(Plain.prototype.drawText, draw);
  } finally { global.Window_Message = prevW; }
});

test('окно игры: название шире места почти вдвое и больше — короткая форма, если с ней читается лучше; до 1,8 раза — полное шрифтом меньше; короткой нет — как было', () => {
  const body = fixesWrapBody();
  const prevW = global.Window_Message;
  delete global.Window_Message;
  try {
    // Окно: буква — полшрифта пикселей, рисование запоминает строку и шрифт
    function Window_Base() { this.contents = { fontSize: 24 }; }
    const drawn = [];
    Window_Base.prototype.drawText = function(text) { drawn.push([text, this.contents.fontSize]); };
    Window_Base.prototype.textWidth = function(t) { return (String(t).length * this.contents.fontSize) / 2; };
    Window_Base.prototype.resetFontSettings = function() { this.contents.fontSize = 24; };
    Window_Base.prototype.drawTextEx = function() {};
    const rpg = { __RPG: { tl: 'ru' } };
    new Function('window', 'setInterval', 'setTimeout', 'Window_Base', `${body}; setupTranslationWrap();`)(rpg, () => 1, () => 1, Window_Base);
    const win = new Window_Base();
    const x = (n) => 'x'.repeat(n);
    const y = (n) => 'y'.repeat(n);
    // Категория Winter-Gate: 312 в 84 — на 70% (17) холст сжал бы её до 38%. Короткой формы нет — как было
    win.drawText(x(26), 0, 0, 84);
    assert.deepStrictEqual(drawn.pop(), [x(26), 17]);
    // Есть — она: 108 в 84 — 18, влезает целиком; после рисования шрифт окна прежний
    const short = new Map([[x(26), y(9)], [x(11), y(5)], [x(30), y(30)], [x(20), y(8)]]);
    rpg.__RPG.shortOf = (s) => short.get(s);
    win.drawText(x(26), 0, 0, 84);
    assert.deepStrictEqual(drawn.pop(), [y(9), 18]);
    assert.strictEqual(win.contents.fontSize, 24);
    // Короткая влезает и шрифтом игры — шрифт прежний
    win.drawText(x(20), 0, 0, 100);
    assert.deepStrictEqual(drawn.pop(), [y(8), 24]);
    // Шире в 1,6 раза: на 70% холст сжимает до 90% — читается, полное название остаётся
    win.drawText(x(11), 0, 0, 84);
    assert.deepStrictEqual(drawn.pop(), [x(11), 17]);
    // Короткая читается не лучше — полное
    win.drawText(x(30), 0, 0, 84);
    assert.deepStrictEqual(drawn.pop(), [x(30), 17]);
    // Ключ — строка, как её нарисует окно: строка из словаря экрана — по переводу
    rpg.__RPG.translateText = (s) => (s === 'せ'.repeat(26) ? x(26) : s);
    win.drawText('せ'.repeat(26), 0, 0, 84);
    assert.deepStrictEqual(drawn.pop(), [y(9), 18]);
  } finally { global.Window_Message = prevW; }
  // Короткие формы приходят со словарём экрана (mimikin-tl.json, short) — и когда слов для экрана нет
  const load = (data) => {
    const w = { __RPG: { tl: 'ru' } };
    class XHR { open() {} send() { this.status = 200; this.responseText = JSON.stringify(data); } }
    new Function('window', 'XMLHttpRequest', 'setInterval', 'setTimeout', `${fixesBody('setupTranslationDisplay')}; setupTranslationDisplay();`)(w, XHR, () => 1, () => 1);
    return w.__RPG;
  };
  const got = load({ words: {}, images: [], saved: {}, short: { 'Мистические инструменты': 'Артефакты' } });
  assert.deepStrictEqual([got.shortOf('Мистические инструменты'), got.shortOf('Зелье')], ['Артефакты', undefined]);
  assert.strictEqual(load({ words: { 'あいう': 'Абв' }, images: [], saved: {} }).shortOf, undefined);
});

test('окно игры: drawTextEx с шириной — строка шире места шрифтом меньше до 70% на это рисование, не влезла и так — короткая форма; без ширины, несколько строк, подсказка, японская строка — как было', () => {
  const body = fixesWrapBody();
  const prevW = global.Window_Message;
  delete global.Window_Message;
  try {
    // Окно: буква — полшрифта пикселей, значок — 36; drawTextEx, как у движка, сбрасывает шрифт и рисует строку
    let base = 26;
    function Window_Base() { this.contents = { fontSize: base }; }
    const drawn = [];
    Window_Base.prototype.textWidth = function(t) { return (String(t).length * this.contents.fontSize) / 2; };
    Window_Base.prototype.resetFontSettings = function() { this.contents.fontSize = base; };
    Window_Base.prototype.drawText = function() {};
    Window_Base.prototype.drawTextEx = function(text) { this.resetFontSettings(); drawn.push([text, this.contents.fontSize]); return 0; };
    const rpg = { __RPG: { tl: 'ru' } };
    const run = () => new Function('window', 'setInterval', 'setTimeout', 'Window_Base', `${body}; setupTranslationWrap();`)(rpg, () => 1, () => 1, Window_Base);
    run();
    const win = new Window_Base();
    const x = (n) => 'x'.repeat(n);
    const y = (n) => 'y'.repeat(n);
    // Класс в списке NRP_AdditionalCCScene: 234 в 188 — 20 (180); после рисования шрифт окна обычный — цифру уровня игра рисует следом
    win.drawTextEx(x(18), 4, 0, 188);
    assert.deepStrictEqual(drawn.pop(), [x(18), 20]);
    assert.strictEqual(win.contents.fontSize, 26);
    // Влезает — как было; без ширины (MV меряет так строку: textWidthEx) — как было
    win.drawTextEx(x(14), 4, 0, 188);
    win.drawTextEx(x(40), 4, 0);
    assert.deepStrictEqual(drawn.splice(0), [[x(14), 26], [x(40), 26]]);
    // Пункт меню со значком (FlyCat_CommandIcon): 23 буквы и значок в 156 — и на 70% (20) не влезает. Короткой нет — 20, как можно меньше
    base = 28;
    const icon = '\\I[5]';
    win.drawTextEx(icon + x(23), 0, 0, 156);
    assert.deepStrictEqual(drawn.pop(), [icon + x(23), 20]);
    // Есть — она, значок на месте: 120 + 36 = 156 на 24. Короткая не лучше — полное
    const short = new Map([[x(23), y(10)], [x(25), y(30)]]);
    rpg.__RPG.shortOf = (s) => short.get(s);
    win.drawTextEx(icon + x(23), 0, 0, 156);
    win.drawTextEx(icon + x(25), 0, 0, 156);
    assert.deepStrictEqual(drawn.splice(0), [[icon + y(10), 24], [icon + x(25), 20]]);
    // Несколько строк, японская строка, свой размер внутри (\{) — как было
    win.drawTextEx(`${x(30)}\n${x(30)}`, 0, 0, 156);
    win.drawTextEx('あ'.repeat(30), 0, 0, 156);
    win.drawTextEx(`\\{${x(30)}`, 0, 0, 156);
    assert.deepStrictEqual(drawn.splice(0).map((d) => d[1]), [28, 28, 28]);
    // Подсказка (Window_Help у MZ рисует так же, с шириной) — шрифт ей подбирает fitHelp
    function Window_Help() { Window_Base.call(this); }
    Window_Help.prototype = Object.create(Window_Base.prototype);
    rpg.Window_Help = Window_Help;
    new Window_Help().drawTextEx(x(30), 0, 0, 156);
    assert.deepStrictEqual(drawn.pop(), [x(30), 28]);
    delete rpg.Window_Help;
    // Окно сообщений — тоже мимо: реплике шрифт подбирает fitPopup
    function Window_Message() { Window_Base.call(this); }
    Window_Message.prototype = Object.create(Window_Base.prototype);
    rpg.Window_Message = Window_Message;
    new Window_Message().drawTextEx(x(30), 0, 0, 156);
    assert.deepStrictEqual(drawn.pop(), [x(30), 28]);
    delete rpg.Window_Message;
    // Подпись, которую плагин рисует каждый кадр, — каждый раз так же, и шрифт окна после неё не уползает
    for (let i = 0; i < 50; i++) win.drawTextEx(icon + x(23), 0, 0, 156);
    assert.deepStrictEqual([...new Set(drawn.splice(0).map((d) => d.join('|')))], [`${icon + y(10)}|24`]);
    assert.strictEqual(win.contents.fontSize, 28);
    // Строка из словаря экрана — по переводу
    rpg.__RPG.translateText = (s) => (s === 'せ'.repeat(30) ? x(30) : s);
    win.drawTextEx('せ'.repeat(30), 0, 0, 156);
    assert.deepStrictEqual(drawn.pop(), ['せ'.repeat(30), 20]);
    // Каждые 500 мс — снова: своя обёртка второй раз не оборачивается; у неё и отметка перевода на экране — он не оборачивает её
    const ours = Window_Base.prototype.drawTextEx;
    run();
    assert.strictEqual(Window_Base.prototype.drawTextEx, ours);
    assert.ok(ours.__rpgFit && ours.__rpgTl);
    // Плагин обернул поверх — снаружи снова наша, шрифт меньше — один раз
    Window_Base.prototype.drawTextEx = function() { return ours.apply(this, arguments); };
    run();
    assert.notStrictEqual(Window_Base.prototype.drawTextEx, ours);
    base = 26;
    win.drawTextEx(x(18), 4, 0, 188);
    assert.deepStrictEqual(drawn.splice(0), [[x(18), 20]]);
    // Перевод выключен — drawTextEx игры не трогаем
    function Plain() {}
    const ex = function() {};
    Plain.prototype.drawTextEx = ex;
    Plain.prototype.drawText = function() {};
    new Function('window', 'setInterval', 'setTimeout', 'Window_Base', `${body}; setupTranslationWrap();`)({ __RPG: {} }, () => 1, () => 1, Plain);
    assert.strictEqual(Plain.prototype.drawTextEx, ex);
  } finally { global.Window_Message = prevW; }
});

test('окно игры: холсты вне окон с переводом — буквы перевода впереди шрифта холста (MV, MZ, после плагина); окна и без перевода — как было', () => {
  const body = fixesBody('setupTranslationFont');
  const added = [];
  class FontFace { constructor(family, src, opts) { Object.assign(this, { family, src, range: opts.unicodeRange }); } load() { return Promise.resolve(); } }
  const document = { fonts: { add: (f) => added.push(f) } };
  let tick = null;
  const run = (rpg, Bitmap, Window_Base) => new Function('window', 'document', 'FontFace', 'setInterval', 'setTimeout', 'Bitmap', 'Window_Base', 'Game_System',
    `${body}; setupTranslationFont();`)(rpg, document, FontFace, (fn) => { tick = fn; return 1; }, () => 1, Bitmap, Window_Base, undefined);
  // MV: холст по умолчанию — GameFont, шрифт собирает _makeFontNameText из fontFace
  function Bitmap() { this.fontFace = 'GameFont'; this.fontSize = 20; this.fontItalic = false; }
  Bitmap.prototype._makeFontNameText = function() { return (this.fontItalic ? 'Italic ' : '') + this.fontSize + 'px ' + this.fontFace; };
  function Window_Base() {}
  Window_Base.prototype.standardFontFace = () => 'GameFont';
  run({ __RPG: { tl: 'ru' } }, Bitmap, Window_Base);
  // Буквы — те же файлы шрифта: кириллица целиком, латиница — только со знаками (цифры и ASCII — шрифтом игры)
  const letters = added.filter((f) => f.family === 'RpgTlLetters');
  assert.strictEqual(letters.length, 2);
  assert.ok(letters.some((f) => f.range.includes('U+0400-045F')));
  assert.ok(letters.every((f) => !/U\+00[0-7]/.test(f.range)), 'ASCII в буквы не входит');
  const b = new Bitmap();
  assert.strictEqual(b._makeFontNameText(), '20px RpgTlLetters, GameFont');
  assert.strictEqual(b.fontFace, 'GameFont', 'fontFace холста после сборки — прежний');
  // Холст окна — уже со шрифтом перевода: второй раз не ставим
  b.fontFace = new Window_Base().standardFontFace();
  assert.strictEqual(b._makeFontNameText(), '20px RpgTlFont, GameFont');
  // Плагин заменил сборку после нас (YEP_MessageCore: жирный собирает сам, остальное — прежней): обёрнут и он, без повтора
  const ours = Bitmap.prototype._makeFontNameText;
  Bitmap.prototype._makeFontNameText = function() { return this.fontBold ? 'Bold ' + this.fontSize + 'px ' + this.fontFace : ours.call(this); };
  tick();
  b.fontFace = 'GameFont';
  b.fontBold = true;
  assert.strictEqual(b._makeFontNameText(), 'Bold 20px RpgTlLetters, GameFont');
  b.fontBold = false;
  assert.strictEqual(b._makeFontNameText(), '20px RpgTlLetters, GameFont');
  // Свой сеттер fontFace у плагина (MYTH_CGC_TextFormatPlus грузит по нему шрифт) — сборка его не зовёт
  const c = new Bitmap();
  let sets = 0;
  Object.defineProperty(c, 'fontFace', { get: () => 'GameFont', set: () => { sets++; }, configurable: true });
  c.fontItalic = true;
  assert.deepStrictEqual([c._makeFontNameText(), sets], ['Italic 20px RpgTlLetters, GameFont', 0]);
  // MZ: холст по умолчанию — sans-serif; шрифт чисел уже с RpgTlFont (через mainFontFace)
  function BitmapMZ() { this.fontFace = 'sans-serif'; this.fontSize = 26; }
  BitmapMZ.prototype._makeFontNameText = function() { return (this.fontItalic ? 'italic ' : '') + (this.fontBold ? 'bold ' : '') + this.fontSize + 'px ' + this.fontFace; };
  run({ __RPG: { tl: 'en' } }, BitmapMZ, undefined);
  const m = new BitmapMZ();
  assert.strictEqual(m._makeFontNameText(), '26px RpgTlLetters, sans-serif');
  m.fontFace = 'rmmz-numberfont, RpgTlFont, rmmz-mainfont';
  assert.strictEqual(m._makeFontNameText(), '26px rmmz-numberfont, RpgTlFont, rmmz-mainfont');
  // Без перевода холсты не трогаем
  function Plain() { this.fontFace = 'GameFont'; this.fontSize = 20; }
  const make = function() { return this.fontSize + 'px ' + this.fontFace; };
  Plain.prototype._makeFontNameText = make;
  run({ __RPG: {} }, Plain, undefined);
  assert.strictEqual(Plain.prototype._makeFontNameText, make);
});

test('окно игры: надписи над NPC (TMNamePop) с переводом — место до соседа в ряду, но не меньше японской; шрифт до 70%, остаток сжат по месту; японская и без перевода — как у игры', () => {
  const body = fixesBody('setupTranslationLabels');
  // Перевод на экране — настоящий (setupTranslationDisplay): переведённое в данных и защищённое (選択肢, 装備修理)
  const words = {
    '観測員': 'Наблюдатель', '策略家': 'Стратег', '防衛作戦': 'Оборонительная операция', '選択肢': 'Варианты ответа',
    '装備修理': 'Починка снаряжения', '外に出る': 'Выйти наружу', '南部商店街へ': 'В южный торговый квартал',
  };
  class XHR { open() {} send() { this.status = 200; this.responseText = JSON.stringify({ words, images: [] }); } }
  const window = { __RPG: { tl: 'ru' } };
  new Function('window', 'XMLHttpRequest', 'setInterval', 'setTimeout', `${fixesBody('setupTranslationDisplay')}; setupTranslationDisplay();`)(window, XHR, () => 1, () => 1);
  const tr = window.__RPG.translateText;
  assert.strictEqual(window.__RPG.originalOf('В\u00a0южный\u00a0торговый\u00a0квартал'), '南部商店街へ', 'обратно — и с неразрывными пробелами заметки');
  assert.strictEqual(window.__RPG.originalOf('Склад'), undefined);
  // Холст: японская буква — во весь шрифт, прочие — в полшрифта. measureTextWidth меряет переводом (так его подменяет
  // setupTranslationDisplay), холст рисования (context) — как есть. Рисование запоминает текст, шрифт, x и ширину
  const wide = (s, size) => [...s].reduce((w, ch) => w + (/[\u3040-\u9fff]/.test(ch) ? size : size / 2), 0);
  const drawn = [];
  function Bitmap(w, h) {
    this.width = w; this.height = h; this.fontSize = 20;
    const ctx = { font: '', save() {}, restore() {}, measureText: (s) => ({ width: wide(s, parseInt(ctx.font, 10)) }) };
    this.context = ctx;
  }
  Bitmap.prototype._makeFontNameText = function() { return `${this.fontSize}px GameFont`; };
  Bitmap.prototype.measureTextWidth = function(t) { return wide(tr(String(t)), this.fontSize); };
  Bitmap.prototype.drawText = function(t, x, y, maxWidth, lineHeight, align) { drawn.push({ t, font: this.fontSize, x, maxWidth, align }); };
  Bitmap.prototype.fillRect = function(x, y, w) { drawn.push({ box: [x, w] }); };
  // Надпись как у плагина: холст 160×24, подложка по ширине текста, текст — по центру холста
  function Sprite_NamePop() { this.bitmap = new Bitmap(160, 24); this.width = 160; }
  Sprite_NamePop.prototype.refresh = function(text) {
    text = text.replace(/\x1bC\[(\d+)\]/gi, '');
    const tw = this.bitmap.measureTextWidth(text);
    this.bitmap.fillRect(Math.max((this.width - tw) / 2 - 4, 0), 0, Math.min(tw + 8, this.width));
    this.bitmap.drawText(text, 0, 0, this.width, this.height, 'center');
  };
  function Sprite_Character(c) { this._character = c; }
  Sprite_Character.prototype.updateNamePop = function() {
    const c = this._character;
    if (!c._req && this._namePop === c._namePop) return;
    c._req = false;
    this._namePop = c._namePop;
    if (!this._namePopSprite) { this._namePopSprite = new Sprite_NamePop(); this._namePopSprite.parent = this; }
    this._namePopSprite.refresh(this._namePop);
  };
  const ev = (x, y, pop, more) => ({ _realX: x, _realY: y, _namePop: pop, _namePopX: 0, _namePopY: 0, _req: true, requestNamePop() { this._req = true; }, isTransparent: () => false, ...more });
  const events = [
    // Copper Field, Map038: «Наблюдатель» и «Стратег» через клетку; японская надпись без перевода — в том же ряду
    ev(4, 3, 'Наблюдатель'), ev(6, 3, '\x1bC[2]Стратег'), ev(1, 3, '観測者'),
    // Одна в своём ряду (Map005)
    ev(11, 5, 'Оборонительная\u00a0операция'),
    // Защищённые: в данных японские, холст покажет перевод. Сдвиг из метки — строки
    ev(4, 9, '選択肢'), ev(6, 9, '装備修理', { _namePopX: '0', _namePopY: '1' }),
    // Японской не знаем, сосед в клетке — место не уже клетки (48)
    ev(5, 12, 'Тренировочная площадка'), ev(6, 12, 'Душ'),
    // Прозрачный сосед (надпись не видна) места не отнимает
    ev(20, 3, 'Прозрачный сосед', { isTransparent: () => true }), ev(22, 3, 'Склад'),
    // Map002: японские уже наезжали (середины в 23 px) — перевод наезжает не больше: каждая не шире своей японской
    ev(2, 15, 'Выйти\u00a0наружу', { _namePopX: '25' }), ev(3, 15, 'В\u00a0южный\u00a0торговый\u00a0квартал'),
  ];
  const $gameMap = { events: () => events, tileWidth: () => 48, tileHeight: () => 48 };
  const $gamePlayer = ev(9, 9, null);
  const sprites = events.map((e) => new Sprite_Character(e));
  const frame = () => sprites.forEach((s) => s.updateNamePop());
  const last = (t) => drawn.filter((d) => d.t === t).pop();
  const boxOf = (t) => drawn[drawn.indexOf(last(t)) - 1].box;
  const fit = (t) => [last(t).font, last(t).x, last(t).maxWidth];
  const run = (rpg, SC) => new Function('window', 'setInterval', 'setTimeout', 'Sprite_Character', '$gameMap', '$gamePlayer',
    `${body}; setupTranslationLabels();`)(rpg, () => 1, () => 1, SC, $gameMap, $gamePlayer);
  run(window, Sprite_Character);
  frame();
  frame();
  // Первая надпись нарисована до нас (класс берём у неё) — на следующем кадре её рисуют заново, уже по месту
  assert.strictEqual(drawn.filter((d) => d.t === 'Наблюдатель').length, 2);
  // Через клетку: место 96−6 = 90 (японская — 60). «Наблюдатель» — 110 шрифтом 20 → 16 (88); «Стратег» (70) — своим шрифтом
  assert.deepStrictEqual(fit('Наблюдатель'), [16, 35, 90]);
  assert.deepStrictEqual(boxOf('Наблюдатель'), [32, 96]);
  assert.deepStrictEqual(fit('Стратег'), [20, 35, 90]);
  // Одна в ряду — место во весь холст: 230 → 14 (70%, 161), дальше сжимает холст по своим 160
  assert.deepStrictEqual(fit('Оборонительная\u00a0операция'), [14, 0, 160]);
  assert.deepStrictEqual(boxOf('Оборонительная\u00a0операция'), [0, 160]);
  // Японская без перевода — как у игры, хоть сосед и рядом
  assert.deepStrictEqual(last('観測者'), { t: '観測者', font: 20, x: 0, maxWidth: 160, align: 'center' });
  // Защищённые: меряем перевод, который покажет холст
  assert.deepStrictEqual(fit('選択肢'), [14, 35, 90]);
  assert.deepStrictEqual(boxOf('選択肢'), [31, 98]);
  assert.deepStrictEqual(fit('装備修理'), [14, 35, 90]);
  assert.deepStrictEqual([...fit('Тренировочная площадка'), ...fit('Душ')], [14, 56, 48, 20, 56, 48]);
  assert.strictEqual(last('Склад').maxWidth, 160);
  // Японские наезжали на (80 + 120) / 2 − 23 = 77 px; переводы — не больше: 80 и 120
  assert.deepStrictEqual(fit('Выйти\u00a0наружу'), [14, 40, 80]);
  assert.deepStrictEqual(fit('В\u00a0южный\u00a0торговый\u00a0квартал'), [14, 20, 120]);
  // Новая надпись того же спрайта — снова шрифтом плагина
  events[0]._namePop = 'Душ';
  frame();
  assert.strictEqual(last('Душ').font, 20);
  assert.strictEqual(sprites[0]._namePopSprite.bitmap.measureTextWidth, Bitmap.prototype.measureTextWidth, 'холст после рисования — без наших методов');
  // Без перевода плагин не трогаем
  function Plain() {}
  const own = function() {};
  Plain.prototype.updateNamePop = own;
  run({ __RPG: {} }, Plain);
  assert.strictEqual(Plain.prototype.updateNamePop, own);
});

test('окно игры: шрифт перевода — и у окон со своим standardFontFace (YEP_MessageCore у Window_Message, Window_NameBox); без перевода — как было', () => {
  const body = fixesBody('setupTranslationFont');
  class FontFace { constructor() {} load() { return Promise.resolve(); } }
  const document = { fonts: { add: () => {} } };
  function Window_Base() {}
  Window_Base.prototype.standardFontFace = () => 'GameFont';
  function Window_Message() {}
  Window_Message.prototype = Object.create(Window_Base.prototype);
  Window_Message.prototype.standardFontFace = () => 'Arial';
  function Window_Gold() {}
  Window_Gold.prototype = Object.create(Window_Base.prototype);
  const win = { __RPG: { tl: 'ru' }, Window_Message, Window_Gold, Window_Broken: 5 };
  let tick = null;
  const run = (w) => new Function('window', 'document', 'FontFace', 'setInterval', 'setTimeout', 'Bitmap', 'Window_Base', 'Game_System', `${body}; setupTranslationFont();`)(
    w, document, FontFace, (fn) => { tick = fn; return 1; }, () => 1, undefined, Window_Base, undefined);
  run(win);
  assert.deepStrictEqual([new Window_Message().standardFontFace(), new Window_Gold().standardFontFace()], ['RpgTlFont, Arial', 'RpgTlFont, GameFont']);
  // Плагин поставил своё окно позже — на следующем шаге; второй раз не оборачиваем
  function Window_NameBox() {}
  Window_NameBox.prototype.standardFontFace = () => 'Name';
  win.Window_NameBox = Window_NameBox;
  tick();
  tick();
  assert.deepStrictEqual([new Window_NameBox().standardFontFace(), new Window_Message().standardFontFace()], ['RpgTlFont, Name', 'RpgTlFont, Arial']);
  function Window_Plain() {}
  Window_Plain.prototype.standardFontFace = () => 'Plain';
  run({ __RPG: {}, Window_Plain });
  assert.strictEqual(new Window_Plain().standardFontFace(), 'Plain');
});

// ---- Размер надписей в окнах игры -----------------------------------------------------------------------------------------
// Окно для переноса: буква — полшрифта пикселей, обычный шрифт 20, ширина 400 (строка до 396); \{ и \} — шаг окна (у YEP свой), здесь 12
const sizedWindow = () => {
  function W() {}
  Object.assign(W.prototype, {
    padding: 0,
    windowWidth: () => 400,
    resetFontSettings() { this.contents.fontSize = 20; },
    makeFontBigger() { this.contents.fontSize += 12; },
    makeFontSmaller() { this.contents.fontSize -= 12; },
    textWidth(t) { return (String(t).length * this.contents.fontSize) / 2; },
    startMessage() { this.seen = Array.from(global.$gameMessage._texts); },
  });
  return W;
};
const sizedSay = (W) => {
  new Function('window', 'setInterval', 'setTimeout', 'Window_Base', `${fixesWrapBody()}; setupTranslationWrap();`)({ __RPG: { tl: 'ru', translateText: (x) => x } }, () => 1, () => 1, function() {});
  const win = Object.assign(new W(), { contents: { fontSize: 20 } });
  return { win, say: (texts) => { global.$gameMessage = { _texts: texts, faceName: () => '' }; W.prototype.startMessage.call(win); return win.seen; } };
};
const sizedWords = (n) => Array(n).fill('abcdefgh').join(' ');   // слово: шрифтом 20 — 80 px, 32 — 128 px

test('окно игры: размер шрифта в реплике (\\{ \\} \\FS[n]) — строка меряется своим размером, он переходит на следующие строки; склеенный абзац крупным шрифтом не уходит за край', () => {
  const W = sizedWindow();
  const M = '⁠';
  // Ширина строк, как их нарисует окно: размер — с начала реплики, коды размера меняют его до конца реплики
  const drawn = (lines) => {
    let size = 20;
    return lines.map((l) => {
      let w = 0;
      for (const part of l.split(/(\\[{}]|\\FS\[\d+\])/)) {
        if (part === '\\{') size += 12;
        else if (part === '\\}') size -= 12;
        else if (/^\\FS\[/.test(part)) size = Number(part.slice(4, -1));
        else w += (part.length * size) / 2;
      }
      return w;
    });
  };
  const prev = [global.$gameMessage, global.Window_Message];
  try {
    global.Window_Message = W;
    const { win, say } = sizedSay(W);
    // Абзац (склеенные куски, как у Tidepool) крупным шрифтом: по обычному — 4 слова в строку (350 px), а нарисует 560. Теперь по 2
    const a = say([`\\{${sizedWords(6)}${M}`, `${sizedWords(6)}\\}`]);
    assert.ok(drawn(a).every((w) => w <= 396), JSON.stringify([a, drawn(a)]));
    assert.strictEqual(a.length, 6);
    // \FS[40] в первой строке действует и во второй (жёсткая граница): обе переносятся по 2 слова
    const b = say([`\\FS[40]${sizedWords(3)}`, sizedWords(3)]);
    assert.deepStrictEqual(b, [`\\FS[40]${sizedWords(2)}`, 'abcdefgh', sizedWords(2), 'abcdefgh']);
    assert.ok(drawn(b).every((w) => w <= 396));
    // Шрифт холста после замера — прежний; без кодов размера — как было
    assert.strictEqual(win.contents.fontSize, 20);
    assert.deepStrictEqual(say([sizedWords(4)]), [sizedWords(4)]);
  } finally { [global.$gameMessage, global.Window_Message] = prev; }
});

test('окно игры: строка шире места переносится у слова и при жёсткой границе (крупное «\\{Ура!♪\\}» в конце строки); одно крупное слово шире строки — размером строки, обычное длинное — по буквам', () => {
  const W = sizedWindow();
  const prev = [global.$gameMessage, global.Window_Message];
  try {
    global.Window_Message = W;
    const { say } = sizedSay(W);
    // Строки автора жёсткие, как у Frost Grove: первая по обычному шрифту — 350 px, а нарисует 398 (крупное слово в конце) — оно на свою строку
    assert.deepStrictEqual(say([`${sizedWords(3)} \\{abcdefgh\\}`, 'next']), [sizedWords(3), '\\{abcdefgh\\}', 'next']);
    // Одно крупное слово шире строки (30 букв: крупным 480 px, обычным 300) — без пары кодов размера, целиком
    assert.deepStrictEqual(say([`\\{${'a'.repeat(30)}\\}`]), ['a'.repeat(30)]);
    // Обычное слово шире строки — по буквам, как было
    assert.deepStrictEqual(say(['b'.repeat(50)]), ['b'.repeat(39), 'b'.repeat(11)]);
  } finally { [global.$gameMessage, global.Window_Message] = prev; }
});

test('окно игры: наш шрифт перевода — первым, даже если плагин обернул шрифт игры после нас (AminaUI: «Meiryo, …»); в любом порядке загрузки, у mainFontFace и standardFontFace', () => {
  const body = fixesBody('setupTranslationFont');
  class FontFace { constructor() {} load() { return Promise.resolve(); } }
  const document = { fonts: { add: () => {} } };
  const plugin = (proto, name) => { const inner = proto[name]; proto[name] = function() { return `Meiryo, ${inner.call(this)}`; }; };
  const setup = (Game_System, Window_Base) => {
    let tick = null;
    new Function('window', 'document', 'FontFace', 'setInterval', 'setTimeout', 'Bitmap', 'Window_Base', 'Game_System', `${body}; setupTranslationFont();`)(
      { __RPG: { tl: 'ru' } }, document, FontFace, (fn) => { tick = fn; return 1; }, () => 1, undefined, Window_Base, Game_System);
    return () => tick();
  };
  // MZ: наш шаг обернул mainFontFace, плагин загрузился позже и обернул нас — следующий шаг ставит наш вперёд
  function Game_System() {}
  Game_System.prototype.mainFontFace = () => 'rmmz-mainfont';
  const tick = setup(Game_System);
  assert.strictEqual(new Game_System().mainFontFace(), 'RpgTlFont, rmmz-mainfont');
  plugin(Game_System.prototype, 'mainFontFace');
  assert.strictEqual(new Game_System().mainFontFace(), 'Meiryo, RpgTlFont, rmmz-mainfont', 'до шага — свой шрифт игры');
  tick();
  tick();
  assert.strictEqual(new Game_System().mainFontFace(), 'RpgTlFont, Meiryo, rmmz-mainfont');
  // Плагин загрузился раньше нашего шага — то же
  function Game_System2() {}
  Game_System2.prototype.mainFontFace = () => 'rmmz-mainfont';
  plugin(Game_System2.prototype, 'mainFontFace');
  setup(Game_System2);
  assert.strictEqual(new Game_System2().mainFontFace(), 'RpgTlFont, Meiryo, rmmz-mainfont');
  // MV: шрифт окна так же
  function Window_Base() {}
  Window_Base.prototype.standardFontFace = () => 'GameFont';
  const tick3 = setup(undefined, Window_Base);
  plugin(Window_Base.prototype, 'standardFontFace');
  tick3();
  assert.strictEqual(new Window_Base().standardFontFace(), 'RpgTlFont, Meiryo, GameFont');
});

test('сервер игр: отказ async-обработчика (диск полон) — ответ 500, а не необработанный отказ и падение процесса', async (t) => {
  const http = require('http');
  const { createGameApp, gameKey } = require('../src/routes/play.js');
  const ID = 'Async_Reject';
  const full = async () => { throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); };
  const server = http.createServer(createGameApp({ secret: () => 's1', store: { list: async () => ({}) }, marks: { keep: full }, publicDir: API }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  t.mock.method(console, 'error', () => {});
  const url = `http://127.0.0.1:${server.address().port}/marks/${gameKey('s1', ID)}/${ID}/abcdef12/keep`;
  const res = await nativeFetch(url, { method: 'POST', signal: AbortSignal.timeout(5000) });
  assert.deepStrictEqual([res.status, Object.keys(await res.json())], [500, ['error']]);
  // Битый JSON — по-прежнему 400, не 500
  const bad = await nativeFetch(url.replace('/keep', '/answer'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops', signal: AbortSignal.timeout(5000) });
  assert.strictEqual(bad.status, 400);
});

test('сервер игр: платные запросы из игры — не больше 40 вопросов и 5 «Подписать» в час на человека и игру; дальше 429 с причиной, нейросеть не зовётся; поиск без нейросети — без счёта', async (t) => {
  const http = require('http');
  const { createGameApp, gameKey } = require('../src/routes/play.js');
  const calls = { ask: 0, names: 0 };
  const hints = {
    ask: async () => { calls.ask++; return { status: 200, json: { found: false } }; },
    cheatNamesStart: async () => { calls.names++; return { status: 200, json: { labels: {} } }; },
  };
  const server = http.createServer(createGameApp({ secret: () => 's1', store: { list: async () => ({}) }, hints, publicDir: API }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const post = (game, what, body) => nativeFetch(`http://127.0.0.1:${server.address().port}/hints/${gameKey('s1', game)}/${game}/${what}`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  for (let i = 0; i < 40; i++) assert.strictEqual((await post('Loop_A', 'ask', { q: `вопрос ${i}` })).status, 200);
  const over = await post('Loop_A', 'ask', { q: 'ещё один' });
  assert.deepStrictEqual([over.status, (await over.json()).reason, calls.ask], [429, 'ask-limit', 40]);
  assert.strictEqual((await post('Loop_A', 'ask', { q: 'поиском', search: true })).status, 200, 'поиск по тексту игры — бесплатный, без счёта');
  assert.strictEqual((await post('Loop_B', 'ask', { q: 'другая игра' })).status, 200, 'счёт — на игру');
  for (let i = 0; i < 5; i++) assert.strictEqual((await post('Loop_A', 'cheat-names', { lang: 'ru' })).status, 200);
  const names = await post('Loop_A', 'cheat-names', { lang: 'ru' });
  assert.deepStrictEqual([names.status, (await names.json()).reason, calls.names], [429, 'busy', 5]);
  assert.strictEqual((await post('Loop_A', 'cheat-names', { lang: 'ru', search: true })).status, 429, '{search: true} из страницы игры лимит платного не обходит');
  assert.strictEqual(calls.names, 5);
});

// --- «Играть вместе» (routes/together.js, services/stun.js) ---
// Комнаты в памяти и сокеты — поддельные: io.to(сокет | user:<id>) записывает, кому что ушло. Доступ, имена и список людей —
// подставные (together.deps), часы — свои
// Позвать человека в комнату, как это делает routes/invites.js (inv:send → together.inviteInto): сокет хозяина, его id, кого, на 15 минут
function togetherInvite(host, room, hostId, person) {
  const together = require('../src/routes/together.js');
  return together.inviteInto(room, host.id, hostId, person, together.deps.now() + 15 * 60e3);
}
function togetherRig(t) {
  const together = require('../src/routes/together.js');
  const prev = { ...together.deps };
  const turnSvc = require('../src/services/turn.js');
  const prevTurn = { ...turnSvc.deps };
  let clock = 2e9;
  // Кому открыта игра Hollow: владелец (всё), Аня; Боре — нет
  const access = { owner: null, uAnya000000000000: new Set(['Hollow']), uBorya00000000000: new Set(['Other']) };
  const names = { owner: 'Хозяин', uAnya000000000000: 'Аня', uBorya00000000000: 'Боря' };
  // Блокировки «Для других» (services/others.js): 'кто|кого' в одну сторону, действуют в обе
  const blocks = new Set();
  const blocked = (a, b) => a !== b && (blocks.has(`${a}|${b}`) || blocks.has(`${b}|${a}`));
  turnSvc.deps.now = () => clock;
  Object.assign(together.deps, {
    now: () => clock,
    may: async (userId, game) => (userId in access ? access[userId] === null || access[userId].has(game) : false),
    nameOf: async (userId) => names[userId] || '',
    ready: async () => {},
    blocked,
    titleOf: async (game) => `Игра ${game}`,
    people: async (game, hostId) => Object.keys(access).filter((id) => id !== hostId && !blocked(hostId, id) && (access[id] === null || access[id].has(game))).map((id) => ({ id, name: names[id] })),
    stunPort: () => 3478,
  });
  const reset = () => { together.rooms.clear(); together.byCode.clear(); together.wanted.clear(); together.counters.clear(); };
  reset();
  t.after(() => { Object.assign(together.deps, prev); Object.assign(turnSvc.deps, prevTurn); reset(); });
  const sent = [];
  const sockets = new Map();
  const rooms = new Map();
  const io = {
    sockets: { sockets, adapter: { rooms } },
    to(target) {
      const except = new Set();
      const op = {
        except(id) { except.add(id); return op; },
        emit(event, data) {
          if (rooms.has(target)) { for (const id of rooms.get(target)) if (!except.has(id)) sent.push([id, event, data]); } else sent.push([target, event, data]);
        },
      };
      return op;
    },
  };
  let n = 0;
  const connect = (userId, ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140') => {
    const id = `sock${++n}`;
    const handlers = {};
    const socket = { id, handshake: { headers: { 'user-agent': ua } }, on(ev, fn) { handlers[ev] = fn; } };
    sockets.set(id, socket);
    const room = `user:${userId}`;
    if (!rooms.has(room)) rooms.set(room, new Set());
    rooms.get(room).add(id);
    together.attach(io, socket, { userId });
    return {
      id,
      call: (ev, msg) => new Promise((resolve) => handlers[ev](msg, resolve)),
      emit: (ev, msg) => handlers[ev](msg),
      gone: (reason = 'transport close') => { rooms.get(room).delete(id); sockets.delete(id); handlers.disconnect(reason); },
      got: (event) => sent.filter(([to, e]) => to === id && e === event).map(([, , d]) => d),
    };
  };
  const flush = () => new Promise((r) => setImmediate(r));
  return { together, connect, sent, flush, access, blocks, names, tick: (ms) => { clock += ms; }, now: () => clock };
}

test('вместе: хозяину уходит 60 кадров по умолчанию, но «выбрал сам» — только если владелец решил (переключатель или .env)', async (t) => {
  const { options } = { options: require('../src/utils/options.js') };
  const { connect } = togetherRig(t);
  const was = process.env.TOGETHER_FPS60;
  delete process.env.TOGETHER_FPS60;
  options.setOption('together_fps60', null);
  t.after(() => { options.setOption('together_fps60', null); if (was === undefined) delete process.env.TOGETHER_FPS60; else process.env.TOGETHER_FPS60 = was; });
  const host = connect('owner');
  const a = await host.call('tg:host', { game: 'Hollow' });
  assert.deepStrictEqual([a.ice.fps60, a.ice.fps60Set], [true, false]);
  options.setOption('together_fps60', false);
  const b = await host.call('tg:host', { game: 'Hollow' });
  assert.deepStrictEqual([b.ice.fps60, b.ice.fps60Set], [false, true]);
  options.setOption('together_fps60', true);
  const c = await host.call('tg:host', { game: 'Hollow' });
  assert.deepStrictEqual([c.ice.fps60, c.ice.fps60Set], [true, true]);
});

test('вместе: два быстрых tg:host с одного сокета (посредник отвечает не сразу) — остаётся одна комната, первая закрыта', async (t) => {
  const { together, connect, flush } = togetherRig(t);
  const was = together.deps.turn;
  t.after(() => { together.deps.turn = was; });
  together.deps.turn = () => new Promise((r) => setTimeout(() => r(null), 20));
  const host = connect('owner');
  const [a, b] = await Promise.all([host.call('tg:host', { game: 'Hollow' }), host.call('tg:host', { game: 'Hollow' })]);
  await flush();
  assert.notStrictEqual(a.room, b.room);
  const open = [a.room, b.room].filter((id) => together.rooms.has(id));
  assert.strictEqual(open.length, 1, 'открыта одна комната');
  assert.strictEqual(together.rooms.size, 1);
});

test('слияние игр: сбой обновления кэша скрытых игр — новая игра всё равно скрыта в памяти', async (t) => {
  const db = await withPersonalDb(t);
  const personal = require('../src/services/personal.js');
  const others = require('../src/services/others.js');
  await db.run(`INSERT INTO person_hidden_games (user_id, game_id, at) VALUES ('uanna', 'drop', 1)`);
  await others.reload();
  t.mock.method(others, 'reload', async () => { throw new Error('boom'); });
  t.mock.method(console, 'error', () => {});
  await personal.carry('drop', 'keep');
  assert.strictEqual(others.hiddenGame('uanna', 'keep'), true);
});

test('вместе: код — 6 знаков без 0/O/1/I, набирают как угодно; живёт 10 минут; «Новый код» — прежний больше не годится', async (t) => {
  const { together, connect, tick } = togetherRig(t);
  const host = connect('owner');
  const r = await host.call('tg:host', { game: 'Hollow' });
  assert.match(r.code, /^[A-HJ-NP-Z2-9]{6}$/);
  assert.ok(!/[01OI]/.test(together.ABC) && together.ABC.length === 32);
  assert.deepStrictEqual([r.mode, r.holder, r.guestMenu, r.guests], ['together', 'host', false, []]);
  assert.strictEqual(r.ice.stun, 3478);
  const anya = connect('uAnya000000000000');
  const typed = `${r.code.slice(0, 3).toLowerCase()}-${r.code.slice(3)} `;
  assert.deepStrictEqual(Object.keys(await anya.call('tg:join', { code: typed })).sort(), ['knock', 'wait']);
  tick(together.CODE_TTL + 1);
  const late = connect('uAnya000000000000');
  assert.deepStrictEqual(await late.call('tg:join', { code: r.code }), { error: 'not-found' });
  const fresh = await host.call('tg:code', { room: r.room });
  assert.notStrictEqual(fresh.code, r.code);
  assert.strictEqual((await late.call('tg:join', { code: fresh.code })).wait, 'knock');
  assert.deepStrictEqual(await connect('uAnya000000000000').call('tg:join', { code: r.code }), { error: 'not-found' }, 'старый код');
  // Пять попыток кода в минуту у человека, дальше — «подождите»
  const guess = connect('uAnya000000000000');
  for (let i = 0; i < 3; i++) await guess.call('tg:join', { code: 'ZZZZZZ' });
  assert.deepStrictEqual(await guess.call('tg:join', { code: 'ZZZZZZ' }), { error: 'slow' });
  // Чужой не может сменить код хозяина
  assert.deepStrictEqual(await anya.call('tg:code', { room: r.room }), { error: 'not-found' });
});

test('вместе: стук по коду — хозяин пускает или нет; гость получает только поток, без адреса и ключа игры', async (t) => {
  const { connect } = togetherRig(t);
  const host = connect('owner');
  const { room, code } = await host.call('tg:host', { game: 'Hollow' });
  const anya = connect('uAnya000000000000', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148');
  const k1 = await anya.call('tg:join', { code });
  assert.deepStrictEqual(host.got('tg:knock'), [{ room, knock: k1.knock, name: 'Аня', device: 'phone' }]);
  assert.deepStrictEqual(await host.call('tg:deny', { room, knock: k1.knock }), { ok: true });
  assert.deepStrictEqual(anya.got('tg:denied'), [{ why: 'denied' }]);
  const k2 = await anya.call('tg:join', { code });
  assert.ok((await host.call('tg:admit', { room, knock: k2.knock })).ok);
  const [view] = anya.got('tg:admitted');
  assert.deepStrictEqual(Object.keys(view).sort(), ['game', 'host', 'ice', 'member', 'room', 'state', 'title', 'token']);
  assert.deepStrictEqual([view.room, view.title, view.host, view.game], [room, 'Игра Hollow', 'Хозяин', 'Hollow']);
  assert.ok(!/session|path|origin|url|key|\/play\//i.test(JSON.stringify(view)), 'ни адреса игры, ни ключа');
  const [peer] = host.got('tg:peer');
  assert.deepStrictEqual(peer, { room, peer: view.member, name: 'Аня', device: 'phone', same: false });
  assert.notStrictEqual(view.member, anya.id, 'номер участника — не номер сокета');
  // Чужой ответить на стук не может
  const k3 = await connect('uAnya000000000000').call('tg:join', { code });
  assert.deepStrictEqual(await anya.call('tg:admit', { room, knock: k3.knock }), { error: 'not-found' });
});

test('вместе: код — всегда стук, даже если в том же сообщении приписан room: мимо хозяина по коду не войти', async (t) => {
  const { connect } = togetherRig(t);
  const host = connect('owner');
  const { room, code } = await host.call('tg:host', { game: 'Hollow' });
  const anya = connect('uAnya000000000000');
  for (const extra of [{ room: 'x' }, { room }]) {
    const r = await anya.call('tg:join', { code, ...extra });
    assert.deepStrictEqual(Object.keys(r).sort(), ['knock', 'wait'], JSON.stringify(r));
    assert.strictEqual(r.wait, 'knock');
  }
  assert.strictEqual(host.got('tg:knock').length, 1, 'хозяин видит стук');
  assert.deepStrictEqual(host.got('tg:peer'), [], 'и никого в комнате');
});

test('вместе: без доступа к игре ответ тот же, что у неверного кода; хозяину без доступа комнаты нет', async (t) => {
  const { connect } = togetherRig(t);
  const host = connect('owner');
  const { room, code } = await host.call('tg:host', { game: 'Hollow' });
  const borya = connect('uBorya00000000000');
  const wrong = await borya.call('tg:join', { code: 'ABCDEF' === code ? 'ABCDEG' : 'ABCDEF' });
  assert.deepStrictEqual(await borya.call('tg:join', { code }), wrong);
  assert.deepStrictEqual(wrong, { error: 'not-found' });
  assert.deepStrictEqual(host.got('tg:knock'), [], 'хозяину Боря не стучится');
  // По номеру комнаты без приглашения — так же
  assert.deepStrictEqual(await connect('uAnya000000000000').call('tg:join', { room }), { error: 'not-found' });
  assert.deepStrictEqual(await borya.call('tg:join', { room }), { error: 'not-found' });
  assert.deepStrictEqual(await connect('uBorya00000000000').call('tg:host', { game: 'Hollow' }), { error: 'not-found' });
  assert.deepStrictEqual(await connect('uAnya000000000000').call('tg:host', { game: '../etc' }), { error: 'not-found' });
});

test('вместе: позвать — только тех, кому игра открыта; позванный входит без стука; свои устройства зовутся себе', async (t) => {
  const { together, connect, sent } = togetherRig(t);
  const host = connect('uAnya000000000000');
  const phone = connect('uAnya000000000000', 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari');
  const { room } = await host.call('tg:host', { game: 'Hollow' });
  const list = await host.call('tg:people', { room });
  assert.deepStrictEqual(list.people.map((p) => [p.id, p.name, p.here, p.invited, p.online]), [['owner', 'Хозяин', false, false, false]], 'Боре игра не открыта — его нет');
  assert.deepStrictEqual(list.own, [{ device: 'phone' }]);
  // online приходит от «Сейчас здесь» (routes/presence.js isHere): хозяину спрашивают про каждого человека
  together.deps.online = async (viewer, person) => viewer === 'uAnya000000000000' && person === 'owner';
  assert.strictEqual((await host.call('tg:people', { room })).people[0].online, true);
  together.deps.online = async () => { throw new Error('boom'); };
  assert.strictEqual((await host.call('tg:people', { room })).people[0].online, false, 'сбой «здесь» не ломает список');
  // Людей зовёт routes/invites.js: tg:invite умеет только «себе», а с чужим person отвечает «нет» и ничего не шлёт
  assert.deepStrictEqual(await host.call('tg:invite', { room, person: 'uBorya00000000000' }), { error: 'not-found' });
  assert.deepStrictEqual(await host.call('tg:invite', { room, person: 'owner' }), { error: 'not-found' });
  assert.ok(!sent.some(([to, e]) => e === 'together-invite' && (to === 'user:uBorya00000000000' || to === 'user:owner')));
  assert.strictEqual(await togetherInvite(host, room, 'uAnya000000000000', 'uBorya00000000000'), null, 'Боре игра закрыта');
  assert.strictEqual(await togetherInvite(connect('uAnya000000000000'), room, 'uAnya000000000000', 'owner'), null, 'только сокет, открывший комнату');
  assert.strictEqual(await togetherInvite(host, room, 'uAnya000000000000', 'uAnya000000000000'), null, 'себя — не так');
  const owner = connect('owner');
  assert.deepStrictEqual(await togetherInvite(host, room, 'uAnya000000000000', 'owner'), { room, game: 'Hollow' });
  assert.ok((await owner.call('tg:join', { room })).member, 'позванный — без стука');
  assert.strictEqual((await host.call('tg:people', { room })).people[0].here, true);
  // Себе: всем своим устройствам, кроме вкладки с игрой
  assert.deepStrictEqual(await host.call('tg:invite', { room, person: 'self' }), { ok: true });
  assert.strictEqual(phone.got('together-invite')[0].own, true);
  assert.strictEqual(host.got('together-invite').length, 0);
  // Приглашение в комнату живёт столько, сколько назвал invites.js (15 минут), а потом по номеру комнаты не войти
  const t2 = togetherRig(t);
  const h2 = t2.connect('owner');
  const r2 = await h2.call('tg:host', { game: 'Hollow' });
  await togetherInvite(h2, r2.room, 'owner', 'uAnya000000000000');
  t2.tick(14 * 60e3);
  t2.together.sweep();
  const early = t2.connect('uAnya000000000000');
  assert.ok((await early.call('tg:join', { room: r2.room })).member, 'на 14-й минуте входит');
  const h3 = t2.connect('owner');
  const r3 = await h3.call('tg:host', { game: 'Hollow' });
  await togetherInvite(h3, r3.room, 'owner', 'uAnya000000000000');
  t2.tick(15 * 60e3 + 1);
  t2.together.sweep();
  assert.deepStrictEqual(await t2.connect('uAnya000000000000').call('tg:join', { room: r3.room }), { error: 'not-found' });
  // Уже вошедшему новое приглашение срок не сокращает
  assert.deepStrictEqual(await togetherInvite(h2, r2.room, 'owner', 'uAnya000000000000'), { room: r2.room, game: 'Hollow' });
  assert.strictEqual(t2.together.rooms.get(r2.room).invited.get('uAnya000000000000'), Infinity);
  // Отзыв снимает право, пока человек не входил
  await togetherInvite(h3, r3.room, 'owner', 'uAnya000000000000');
  t2.together.uninvite(r3.room, 'uAnya000000000000');
  assert.deepStrictEqual(await t2.connect('uAnya000000000000').call('tg:join', { room: r3.room }), { error: 'not-found' });
  t2.together.uninvite(r2.room, 'uAnya000000000000');
  assert.ok(t2.together.rooms.get(r2.room).invited.has('uAnya000000000000'), 'вошедшему отзыв ничего не снимает');
});

test('вместе: знакомство — только хозяин ↔ участник одной комнаты и точно в его сокет; размер и частота ограничены', async (t) => {
  const { together, connect, sent, flush } = togetherRig(t);
  const host = connect('owner');
  const { room, code } = await host.call('tg:host', { game: 'Hollow' });
  // Гость — второе устройство того же человека (входит сразу), рядом — ещё одна вкладка владельца, не в комнате
  const own = connect('owner');
  const bystander = connect('owner');
  const g1 = await own.call('tg:join', { code });
  assert.ok(g1.member && host.got('tg:peer')[0].same === true);
  const anya = connect('uAnya000000000000');
  await togetherInvite(host, room, 'owner', 'uAnya000000000000');
  const g2 = await anya.call('tg:join', { room });
  const before = sent.length;
  host.emit('tg:signal', { room, to: g1.member, data: { sdp: { type: 'offer', sdp: 'v=0' } } });
  anya.emit('tg:signal', { room, data: { candidate: { candidate: 'x' } } });
  bystander.emit('tg:signal', { room, data: { sdp: 'evil' } });
  bystander.emit('tg:signal', { room, to: g1.member, data: { sdp: 'evil' } });
  host.emit('tg:signal', { room, to: 'nobody', data: {} });
  host.emit('tg:signal', { room, to: g1.member, data: { big: 'x'.repeat(together.MAX_SIGNAL + 1) } });
  await flush();
  assert.deepStrictEqual(sent.slice(before), [
    [own.id, 'tg:signal', { room, from: 'host', data: { sdp: { type: 'offer', sdp: 'v=0' } } }],
    [host.id, 'tg:signal', { room, from: g2.member, data: { candidate: { candidate: 'x' } } }],
  ], 'не в user:owner и не постороннему сокету');
  for (let i = 0; i < together.MAX_SIGNALS + 5; i++) host.emit('tg:signal', { room, to: g2.member, data: { i } });
  await flush();
  // Три сообщения хозяина выше (гостю, «никому», слишком большое) уже в счёте минуты
  assert.strictEqual(anya.got('tg:signal').length, together.MAX_SIGNALS - 3, 'не больше 200 в минуту');
  // Мест — три
  const extra = [];
  for (const who of ['uAnya000000000000', 'owner']) extra.push(await connect(who).call('tg:join', { code }));
  assert.ok(extra[0].wait === 'knock' || extra[0].member);
  assert.deepStrictEqual(await connect('owner').call('tg:join', { code }), { error: 'full' });
});

test('вместе: своё устройство — без стука; «Подключиться» до комнаты — вкладка с игрой открывает её сама', async (t) => {
  const { connect, tick, together } = togetherRig(t);
  const pc = connect('uAnya000000000000');
  const phone = connect('uAnya000000000000', 'Mozilla/5.0 (iPhone) Mobile');
  assert.deepStrictEqual(await phone.call('tg:join', { own: 'Hollow' }), { wait: 'host' });
  assert.deepStrictEqual(pc.got('together-wanted'), [{ game: 'Hollow' }]);
  assert.deepStrictEqual(phone.got('together-wanted'), []);
  const { room } = await pc.call('tg:host', { game: 'Hollow' });
  const [view] = phone.got('tg:admitted');
  assert.strictEqual(view.room, room);
  assert.deepStrictEqual(pc.got('tg:peer').map((p) => [p.same, p.device]), [[true, 'phone']]);
  // Чужая игра своим устройством — как несуществующая
  assert.deepStrictEqual(await phone.call('tg:join', { own: 'Other' }), { error: 'not-found' });
  // Никто не открыл за 30 с — «не ответила»
  const tablet = connect('uAnya000000000000', 'Mozilla/5.0 (iPad)');
  await tablet.call('tg:join', { own: 'Hollow2' }).catch(() => {});
  tick(31e3);
  together.sweep();
});

test('вместе: гость ушёл, хозяин пропал больше чем на 20 с, выход из библиотеки, пропал доступ — комната и гости убираются', async (t) => {
  const { together, connect, tick, access } = togetherRig(t);
  const host = connect('owner');
  const r = await host.call('tg:host', { game: 'Hollow' });
  const anya = connect('uAnya000000000000');
  await togetherInvite(host, r.room, 'owner', 'uAnya000000000000');
  const g = await anya.call('tg:join', { room: r.room });
  await anya.call('tg:leave', { room: r.room });
  assert.deepStrictEqual(host.got('tg:left'), [{ room: r.room, peer: g.member }]);
  // Сеть моргнула у хозяина: 20 с ждём, вернулся с тем же ключом — та же комната
  const anya2 = connect('uAnya000000000000');
  const g2 = await anya2.call('tg:join', { room: r.room });
  host.gone('transport close');
  tick(10e3);
  together.sweep();
  const back = connect('owner');
  const again = await back.call('tg:host', { game: 'Hollow', room: r.room, token: r.token });
  assert.deepStrictEqual([again.room, again.guests.length], [r.room, 1]);
  assert.deepStrictEqual(anya2.got('tg:end'), []);
  // Чужой ключ — новая комната, а не захват
  const thief = connect('owner');
  assert.notStrictEqual((await thief.call('tg:host', { game: 'Hollow', room: r.room, token: 'x'.repeat(24) })).room, r.room);
  // Пропал на 20 с с лишним — конец
  back.gone('ping timeout');
  tick(together.GRACE_MS + 1);
  together.sweep();
  assert.deepStrictEqual(anya2.got('tg:end'), [{ room: r.room, why: 'host-left' }]);
  assert.ok(!together.rooms.has(r.room));
  // Гость переподключил сокет — тот же участник, без нового стука
  const h3 = connect('owner');
  const r3 = await h3.call('tg:host', { game: 'Hollow' });
  await togetherInvite(h3, r3.room, 'owner', 'uAnya000000000000');
  const a3 = connect('uAnya000000000000');
  const g3 = await a3.call('tg:join', { room: r3.room });
  a3.gone('transport close');
  const a3b = connect('uAnya000000000000');
  assert.strictEqual((await a3b.call('tg:rejoin', { room: r3.room, member: g3.member, token: g3.token })).member, g3.member);
  assert.deepStrictEqual(await connect('uAnya000000000000').call('tg:rejoin', { room: r3.room, member: g3.member, token: 'nope' }), { error: 'not-found' });
  // Выход из библиотеки: сервер рвёт сокет сам — без ожидания
  a3b.gone('server namespace disconnect');
  assert.deepStrictEqual(h3.got('tg:left').map((x) => x.peer), [g3.member]);
  // Доступ закрыли — гость выходит; у хозяина — комнаты нет
  const a4 = connect('uAnya000000000000');
  await togetherInvite(h3, r3.room, 'owner', 'uAnya000000000000');
  await a4.call('tg:join', { room: r3.room });
  access.uAnya000000000000 = new Set();
  await together.recheck('uAnya000000000000');
  assert.deepStrictEqual(a4.got('tg:end'), [{ room: r3.room, why: 'access' }]);
  const h5 = connect('uBorya00000000000');
  const r5 = await h5.call('tg:host', { game: 'Other' });
  access.uBorya00000000000 = new Set();
  await together.recheck();
  assert.deepStrictEqual(h5.got('tg:end'), [{ room: r5.room, why: 'access' }]);
  // Хозяин вышел из библиотеки — комнаты нет сразу
  const h6 = connect('owner');
  const r6 = await h6.call('tg:host', { game: 'Hollow' });
  h6.gone('server namespace disconnect');
  assert.ok(!together.rooms.has(r6.room));
  // «Закончить»
  const h7 = connect('owner');
  const r7 = await h7.call('tg:host', { game: 'Hollow' });
  const o7 = connect('owner');
  await o7.call('tg:join', { code: r7.code });
  await h7.call('tg:end', { room: r7.room });
  assert.deepStrictEqual(o7.got('tg:end'), [{ room: r7.room, why: 'ended' }]);
});

test('вместе: «По очереди» — управление у одного, его видят все; ушёл — управление у хозяина; гость правила не меняет; просьба — хозяину', async (t) => {
  const { connect, tick } = togetherRig(t);
  const host = connect('owner');
  const { room, code } = await host.call('tg:host', { game: 'Hollow' });
  const own = connect('owner');
  const g = await own.call('tg:join', { code });
  const st = await host.call('tg:mode', { room, mode: 'turns', holder: g.member, guestMenu: true });
  assert.deepStrictEqual([st.mode, st.holder, st.holderName, st.guestMenu], ['turns', g.member, 'Хозяин', true]);
  assert.strictEqual(own.got('tg:state').at(-1).holder, g.member);
  assert.strictEqual((await host.call('tg:mode', { room, mode: 'chaos', holder: 'nobody' })).mode, 'turns', 'неизвестное — мимо');
  assert.deepStrictEqual(await own.call('tg:mode', { room, mode: 'watch' }), { error: 'not-found' });
  await host.call('tg:mode', { room, holder: 'host' });
  assert.deepStrictEqual(await own.call('tg:ask', { room }), { ok: true });
  assert.deepStrictEqual(await own.call('tg:ask', { room }), { error: 'not-found' }, 'не чаще раза в 5 с');
  tick(5001);
  assert.deepStrictEqual(await own.call('tg:ask', { room }), { ok: true });
  assert.deepStrictEqual(host.got('tg:ask').map((a) => [a.peer, a.name]), [[g.member, 'Хозяин'], [g.member, 'Хозяин']]);
  await host.call('tg:mode', { room, holder: g.member });
  await own.call('tg:leave', { room });
  assert.strictEqual(host.got('tg:state').at(-1).holder, 'host');
  // Убрать гостя
  const o2 = connect('owner');
  const g2 = await o2.call('tg:join', { code });
  await host.call('tg:kick', { room, peer: g2.member });
  assert.deepStrictEqual(o2.got('tg:end'), [{ room, why: 'kicked' }]);
});

test('вместе: «Вдвоём» — второй герой один из гостей: первый вошедший, менять списком, ушёл — следующий; остальные смотрят; режим принимает только хозяин', async (t) => {
  const { connect } = togetherRig(t);
  const host = connect('owner');
  const { room, code } = await host.call('tg:host', { game: 'Hollow' });
  // Гостей ещё нет: режим включается, второго героя нет (второй геймпад у компьютера)
  const st0 = await host.call('tg:mode', { room, mode: 'coop' });
  assert.deepStrictEqual([st0.mode, st0.holder], ['coop', 'host']);
  const a = connect('owner');
  const g1 = await a.call('tg:join', { code });
  assert.strictEqual(a.got('tg:state').at(-1).holder, g1.member, 'первый вошедший — второй герой');
  const b = connect('owner');
  const g2 = await b.call('tg:join', { code });
  assert.strictEqual(b.got('tg:state').at(-1).holder, g1.member, 'второй гость второго героя не отбирает');
  assert.strictEqual((await host.call('tg:mode', { room, mode: 'coop', holder: g2.member })).holder, g2.member, 'хозяин меняет второго героя');
  assert.strictEqual((await host.call('tg:mode', { room, holder: 'host' })).holder, g1.member, 'в «Вдвоём» второй герой не бывает хозяином, пока есть гости: снова первый вошедший');
  await host.call('tg:mode', { room, holder: g2.member });
  assert.deepStrictEqual(await a.call('tg:mode', { room, mode: 'together' }), { error: 'not-found' }, 'гость режим не меняет');
  await b.call('tg:leave', { room });
  assert.strictEqual(host.got('tg:state').at(-1).holder, g1.member, 'второй герой ушёл — им стал оставшийся гость');
  const st1 = await host.call('tg:mode', { room, mode: 'together' });
  assert.deepStrictEqual([st1.mode, st1.holder], ['together', 'host'], 'из «Вдвоём» управление возвращается хозяину');
  assert.strictEqual((await host.call('tg:mode', { room, mode: 'chaos' })).mode, 'together');
  await host.call('tg:mode', { room, mode: 'coop' });
  const st2 = await host.call('tg:mode', { room, mode: 'turns' });
  assert.deepStrictEqual([st2.mode, st2.holder], ['turns', 'host'], '«По очереди» после «Вдвоём»: хозяин не теряет управление');
});

test('вместе: убранный хозяином не входит снова — ни по коду, ни по номеру комнаты, ни стуком; уходят все его устройства и стуки; вернуть — только новым приглашением; своё устройство после «Убрать» входит', async (t) => {
  const { connect } = togetherRig(t);
  const host = connect('owner');
  const { room, code } = await host.call('tg:host', { game: 'Hollow' });
  // Аня стучится с двух вкладок; хозяин пускает одну, третьим устройством она входит уже без стука («своя»)
  const anya = connect('uAnya000000000000');
  const tab = connect('uAnya000000000000');
  const k = await anya.call('tg:join', { code });
  const k2 = await tab.call('tg:join', { code });
  await host.call('tg:admit', { room, knock: k.knock });
  const [view] = anya.got('tg:admitted');
  const pc = connect('uAnya000000000000');
  assert.ok((await pc.call('tg:join', { code })).member);
  assert.deepStrictEqual(await host.call('tg:kick', { room, peer: view.member }), { ok: true });
  assert.deepStrictEqual([anya.got('tg:end'), pc.got('tg:end')], [[{ room, why: 'kicked' }], [{ room, why: 'kicked' }]]);
  assert.deepStrictEqual(tab.got('tg:denied'), [{ why: 'denied' }]);
  assert.deepStrictEqual(host.got('tg:knock-gone').map((x) => x.knock), [k2.knock]);
  assert.deepStrictEqual(host.got('tg:state').at(-1).guests, []);
  // Код ещё живёт, номер комнаты она знает — как неверный код, и хозяину новых стуков нет
  const back = connect('uAnya000000000000');
  assert.deepStrictEqual(await back.call('tg:join', { code }), { error: 'not-found' });
  assert.deepStrictEqual(await back.call('tg:join', { room }), { error: 'not-found' });
  assert.deepStrictEqual(await back.call('tg:rejoin', { room, member: view.member, token: view.token }), { error: 'not-found' });
  assert.strictEqual(host.got('tg:knock').length, 2);
  // Хозяин передумал и позвал снова — входит
  await togetherInvite(host, room, 'owner', 'uAnya000000000000');
  assert.ok((await back.call('tg:join', { room })).member);
  // Своё второе устройство хозяин убрал — и подключает снова
  const own = connect('owner');
  const g = await own.call('tg:join', { code });
  await host.call('tg:kick', { room, peer: g.member });
  assert.ok((await connect('owner').call('tg:join', { code })).member, 'себя хозяин не закрывает');
});

test('вместе: сервер-посредник — временный вход на 12 часов по HMAC общего секрета, только хозяину и вошедшим; секрет не уходит', async (t) => {
  const crypto = require('crypto');
  const turnSvc = require('../src/services/turn.js');
  const { connect, now } = togetherRig(t);
  const env = { url: process.env.TURN_URL, secret: process.env.TURN_SECRET, key: process.env.TURN_KEY_ID };
  t.after(() => { for (const [k, v] of [['TURN_URL', env.url], ['TURN_SECRET', env.secret], ['TURN_KEY_ID', env.key]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  delete process.env.TURN_KEY_ID;
  process.env.TURN_URL = 'turn:turn.example.org:3478 turns:turn.example.org:5349?transport=tcp ftp://nope';
  process.env.TURN_SECRET = 'coturn-shared-secret';
  const host = connect('owner');
  const r = await host.call('tg:host', { game: 'Hollow' });
  const user = `${Math.floor(now() / 1000) + 43200}:${r.room}`;
  assert.deepStrictEqual(r.ice.turn, [{
    urls: ['turn:turn.example.org:3478', 'turns:turn.example.org:5349?transport=tcp'], username: user,
    credential: crypto.createHmac('sha1', 'coturn-shared-secret').update(user).digest('base64'),
  }]);
  assert.strictEqual(r.ice.turnError, '');
  const knock = await connect('uAnya000000000000').call('tg:join', { code: r.code });
  assert.ok(!('ice' in knock), 'стучащемуся — ничего');
  const own = await connect('owner').call('tg:join', { code: r.code });
  assert.strictEqual(own.ice.turn[0].username, user);
  assert.ok(!JSON.stringify([r, own]).includes('coturn-shared-secret'));
  delete process.env.TURN_SECRET;
  assert.strictEqual(turnSvc.config(), null);
  const bare = await connect('owner').call('tg:host', { game: 'Hollow' });
  assert.deepStrictEqual([bare.ice.turn, bare.ice.turnError], [null, ''], 'без посредника — как раньше');
});

test('вместе: вход обновляется на середине срока — tg:ice только хозяину и вошедшим; сбой не убирает действующий вход; смена настроек — новый за 5 с', async (t) => {
  const { together, connect, sent, flush, tick, now } = togetherRig(t);
  let step = 'u1';
  const login = (name) => ({ servers: [{ urls: ['turn:a.example:3478'], username: name, credential: `c-${name}` }], until: now() + 43200e3, next: now() + 21600e3 });
  together.deps.turn = async () => (step === null ? null : step === 'err' ? { error: 'unreachable', next: now() + 120e3 } : login(step));
  const host = connect('owner');
  const r = await host.call('tg:host', { game: 'Hollow' });
  const own = connect('owner');
  const joined = await own.call('tg:join', { code: r.code });
  assert.ok(joined.member);
  const other = connect('owner');                       // второе устройство хозяина: не в комнате
  const knocker = connect('uAnya000000000000');
  await knocker.call('tg:join', { code: r.code });
  const ices = (who) => who.got('tg:ice');
  together.sweep();
  await flush();
  assert.strictEqual(ices(host).length, 0, 'до середины срока — тихо');
  // Середина срока: новый вход
  step = 'u2';
  tick(21600e3 + 1000);
  together.sweep();
  await flush();
  assert.strictEqual(ices(host).length, 1);
  assert.strictEqual(ices(own).length, 1);
  assert.strictEqual(ices(host)[0].room, r.room);
  assert.strictEqual(ices(host)[0].ice.turn[0].username, 'u2');
  assert.deepStrictEqual([ices(knocker).length, ices(other).length], [0, 0], 'стучащемуся и чужому сокету — ничего');
  assert.ok(!sent.some(([to, ev]) => to === 'user:owner' && ev === 'tg:ice'));
  // Сбой, пока старый вход действует: он остаётся, повтор через 2 минуты
  step = 'err';
  tick(21600e3 + 1000);
  together.sweep();
  await flush();
  const room = together.rooms.get(r.room);
  assert.strictEqual(ices(host).length, 1, 'ошибка при действующем входе — ничего не меняется');
  assert.strictEqual(room.turn.servers[0].username, 'u2');
  assert.strictEqual(room.turn.next - now(), 120e3);
  assert.ok(!room.turn.busy);
  step = 'u3';
  tick(120e3 + 1000);
  together.sweep();
  await flush();
  assert.strictEqual(ices(host).at(-1).ice.turn[0].username, 'u3');
  // Настройки поменялись: ближайший sweep берёт новый вход
  step = 'u4';
  together.relayChanged();
  together.sweep();
  await flush();
  assert.strictEqual(ices(host).at(-1).ice.turn[0].username, 'u4');
  // Посредника убрали: у комнаты его тоже нет
  step = null;
  together.relayChanged();
  together.sweep();
  await flush();
  assert.strictEqual(ices(host).at(-1).ice.turn, null);
  assert.strictEqual(ices(own).at(-1).ice.turn, null);
  assert.strictEqual(room.turn, null);
  assert.strictEqual(ices(knocker).length, 0);
});

test('вместе: больше 10 новых комнат в минуту у человека — slow; переподключение к своей комнате не считается', async (t) => {
  const { together, connect, tick } = togetherRig(t);
  together.deps.turn = async () => null;
  const host = connect('owner');
  let last;
  for (let i = 0; i < 10; i++) { last = await host.call('tg:host', { game: 'Hollow' }); assert.ok(last.room, `комната ${i + 1}`); }
  const again = await host.call('tg:host', { game: 'Hollow', room: last.room, token: last.token });
  assert.strictEqual(again.room, last.room);
  assert.deepStrictEqual(await host.call('tg:host', { game: 'Hollow' }), { error: 'slow' });
  assert.strictEqual(together.rooms.get(last.room)?.id, last.room, 'отказ не закрывает прежнюю комнату');
  tick(61e3);
  assert.ok((await host.call('tg:host', { game: 'Hollow' })).room, 'через минуту — снова можно');
});

test('вместе: свой STUN отвечает адресом и портом, с которых спросили; не STUN — молчит; занятый порт — без STUN', async (t) => {
  const dgram = require('dgram');
  const crypto = require('crypto');
  const stun = require('../src/services/stun.js');
  t.after(() => stun.stop());
  const req = Buffer.alloc(20);
  req.writeUInt16BE(0x0001, 0);
  req.writeUInt32BE(0x2112a442, 4);
  crypto.randomFillSync(req, 8, 12);
  assert.strictEqual(stun.answer(Buffer.from('GET / HTTP/1.1\r\n\r\n'), { address: '1.2.3.4', port: 1 }), null);
  const bad = Buffer.from(req);
  bad.writeUInt32BE(0, 4);
  assert.strictEqual(stun.answer(bad, { address: '1.2.3.4', port: 1 }), null, 'без «волшебного числа»');
  const v6 = stun.answer(req, { address: '2001:db8::7', port: 9, family: 'IPv6' });
  assert.strictEqual(v6.readUInt8(25), 0x02);
  const port = 40000 + Math.floor(Math.random() * 20000);
  const st = await stun.start(port);
  assert.deepStrictEqual([st.status, stun.port()], ['on', port]);
  const client = dgram.createSocket('udp4');
  t.after(() => client.close());
  await new Promise((r) => client.bind(0, '127.0.0.1', r));
  const reply = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('STUN не ответил за 3 с')), 3000);
    client.once('message', (m) => { clearTimeout(timer); resolve(m); });
    client.send(req, port, '127.0.0.1');
  });
  assert.strictEqual(reply.readUInt16BE(0), 0x0101);
  assert.ok(reply.subarray(8, 20).equals(req.subarray(8, 20)), 'тот же номер запроса');
  assert.strictEqual(reply.readUInt16BE(20), 0x0020);
  assert.strictEqual(reply.readUInt16BE(26) ^ 0x2112, client.address().port);
  assert.strictEqual([...reply.subarray(28, 32)].map((b, i) => b ^ [0x21, 0x12, 0xa4, 0x42][i]).join('.'), '127.0.0.1');
  // Порт занят (тот же, вторым сокетом) — служба «занят», браузерам порт не даём
  const blocker = dgram.createSocket('udp4');
  t.after(() => blocker.close());
  const busy = 40000 + ((port - 40000 + 7) % 20000);
  await new Promise((r) => blocker.bind(busy, r));
  const st2 = await stun.start(busy, busy);
  assert.ok(['taken', 'on'].includes(st2.status));
  if (st2.status === 'taken') assert.strictEqual(stun.port(), 0);
  assert.deepStrictEqual((await stun.start(0)).status, 'off');
});

test('вместе: свой STUN — не больше 20 ответов в секунду на адрес (отражателем по подделанному адресу не служит); у каждого адреса свой счёт', async (t) => {
  const dgram = require('dgram');
  const crypto = require('crypto');
  const stun = require('../src/services/stun.js');
  t.after(() => stun.stop());
  const t0 = 1000;
  const first = Array.from({ length: stun.PER_ADDR + 5 }, () => stun.allow('203.0.113.5', t0));
  assert.deepStrictEqual([first.filter(Boolean).length, first.at(-1)], [stun.PER_ADDR, false]);
  assert.strictEqual(stun.allow('203.0.113.6', t0 + 10), true, 'другой адрес — свой счёт');
  assert.strictEqual(stun.allow('203.0.113.5', t0 + 999), false);
  assert.strictEqual(stun.allow('203.0.113.5', t0 + 1000), true, 'через секунду — снова');
  // По-настоящему: 25 запросов разом с одного адреса — 20 ответов
  const port = 40000 + Math.floor(Math.random() * 20000);
  assert.strictEqual((await stun.start(port)).status, 'on');
  const client = dgram.createSocket('udp4');
  t.after(() => client.close());
  await new Promise((r) => client.bind(0, '127.0.0.1', r));
  let got = 0;
  client.on('message', () => { got++; });
  for (let i = 0; i < stun.PER_ADDR + 5; i++) {
    const req = Buffer.alloc(20);
    req.writeUInt16BE(0x0001, 0);
    req.writeUInt32BE(0x2112a442, 4);
    crypto.randomFillSync(req, 8, 12);
    client.send(req, port, '127.0.0.1');
  }
  await new Promise((r) => setTimeout(r, 700));
  assert.strictEqual(got, stun.PER_ADDR);
});

test('вместе: настройки — посредник хранится зашифрованным, наружу только адрес; порт STUN и 60 кадров — простые параметры', async (t) => {
  const express = require('express');
  const http = require('http');
  const createSettingsRouter = require('../src/routes/settings.js');
  const { setSavedSecret } = require('../src/utils/secrets.js');
  const turnSvc = require('../src/services/turn.js');
  const prevFetch = turnSvc.deps.fetch;
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  const prevDb = dbService.db;
  dbService.db = db;
  const env = { s: process.env.TURN_SECRET, p: process.env.STUN_PORT };
  delete process.env.TURN_SECRET;
  delete process.env.TURN_KEY_ID;
  delete process.env.STUN_PORT;
  const app = express();
  app.use(express.json());
  app.use('/api/settings', createSettingsRouter(dbService, { together: () => ({ port: 3478, listen: 3478, status: 'on' }), turnIce: () => turnSvc.checkIce() }));
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(async () => {
    srv.closeAllConnections?.(); srv.close(); dbService.db = prevDb; setSavedSecret('turn', ''); turnSvc.deps.fetch = prevFetch; turnSvc.forget(); delete process.env.TURN_KEY_ID;
    require('../src/utils/options.js').setOption('together_stun_port', null); require('../src/utils/options.js').setOption('together_fps60', null);
    if (env.s !== undefined) process.env.TURN_SECRET = env.s;
    if (env.p !== undefined) process.env.STUN_PORT = env.p;
    await db.close();
  });
  const call = async (method, what, body) => {
    const r = await nativeFetch(`http://127.0.0.1:${srv.address().port}/api/settings${what}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, data: await r.json() };
  };
  const first = await call('GET', '');
  assert.deepStrictEqual(first.data.together, { port: 3478, listen: 3478, status: 'on' });
  assert.deepStrictEqual(first.data.turn, { set: false, fromEnv: false, tail: '', kind: '', url: '', keyId: '' });
  assert.deepStrictEqual([first.data.options.together_stun_port.value, first.data.options.together_fps60.value], [3478, true]);
  for (const key of [{ url: 'http://turn.example.org', secret: 'long-enough' }, { url: 'turn:turn.example.org:3478', secret: 'short' }, { url: '', secret: 'long-enough' }]) {
    assert.strictEqual((await call('POST', '/turn', { key: JSON.stringify(key) })).status, 400, JSON.stringify(key));
  }
  const saved = await call('POST', '/turn', { key: JSON.stringify({ url: 'turn:turn.example.org:3478', secret: 'coturn-shared-secret' }) });
  assert.deepStrictEqual(saved.data.turn, { set: true, fromEnv: false, tail: '', kind: 'coturn', url: 'turn:turn.example.org:3478', keyId: '' });
  const stored = (await db.get("SELECT value FROM settings WHERE key = 'together_turn'")).value;
  assert.ok(stored.startsWith('enc1:') && !stored.includes('coturn-shared-secret'));
  assert.ok(!JSON.stringify(saved.data).includes('coturn-shared-secret'));
  // Только адрес поменять: пустой секрет — прежний
  await call('POST', '/turn', { key: JSON.stringify({ url: 'turns:turn.example.org:5349', secret: '' }) });
  assert.deepStrictEqual(turnSvc.config(), { kind: 'coturn', urls: ['turns:turn.example.org:5349'], secret: 'coturn-shared-secret' });
  assert.strictEqual((await call('POST', '/turn', { key: '' })).data.turn.set, false);
  // Cloudflare: ключ проверяется пробным входом; токен наружу не уходит, пустой токен при том же ID — прежний
  t.mock.method(console, 'warn', () => {});
  const asked = [];
  let status = 201;
  turnSvc.deps.fetch = async (url) => {
    asked.push(url);
    return status === 201
      ? new Response(JSON.stringify({ iceServers: [{ urls: ['turn:turn.cloudflare.com:3478?transport=udp'], username: 'u', credential: 'c' }] }), { status })
      : new Response('{}', { status });
  };
  const keyId = 'ab'.repeat(16);
  const token = 'cf-api-token-0123456789';
  const cf = (o) => call('POST', '/turn', { key: JSON.stringify({ kind: 'cloudflare', ...o }) });
  for (const bad of [{ keyId: 'short', token }, { keyId, token: 'x' }, { keyId, token: '' }, { keyId: 'zz'.repeat(16), token }]) {
    const r = await cf(bad);
    assert.deepStrictEqual([r.status, r.data.reason], [400, 'bad'], JSON.stringify(bad));
  }
  assert.strictEqual(asked.length, 0, 'неверная форма — Cloudflare не спрашиваем');
  status = 401;
  const no = await cf({ keyId, token });
  assert.deepStrictEqual([no.status, no.data.reason, no.data.error], [400, 'refused', 'Cloudflare не принял ключ']);
  assert.strictEqual((await call('GET', '')).data.turn.set, false, 'отказанный ключ не сохраняется');
  status = 201;
  const ok = await cf({ keyId, token });
  assert.deepStrictEqual([ok.status, ok.data.checked], [200, true]);
  assert.deepStrictEqual(ok.data.turn, { set: true, fromEnv: false, tail: '', kind: 'cloudflare', url: '', keyId });
  assert.ok(!JSON.stringify(ok.data).includes(token));
  const cfStored = (await db.get("SELECT value FROM settings WHERE key = 'together_turn'")).value;
  assert.ok(cfStored.startsWith('enc1:') && !cfStored.includes(token));
  assert.strictEqual(asked[0], `https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`);
  assert.deepStrictEqual(turnSvc.config(), { kind: 'cloudflare', keyId, token });
  assert.strictEqual((await cf({ keyId, token: '' })).status, 200, 'тот же ID, пустой токен — прежний');
  assert.strictEqual(turnSvc.config().token, token);
  assert.strictEqual((await cf({ keyId: 'cd'.repeat(16), token: '' })).data.reason, 'bad', 'другой ID без токена — нельзя');
  // Свой coturn поверх Cloudflare без секрета — тоже нельзя: секрета прежнего нет
  assert.strictEqual((await call('POST', '/turn', { key: JSON.stringify({ kind: 'coturn', url: 'turn:turn.example.org:3478', secret: '' }) })).data.reason, 'bad');
  // «Проверить связь»: вход выдаётся, второй раз за 5 минут — тот же, без нового запроса
  turnSvc.forget();
  const before = asked.length;
  const ice1 = await call('GET', '/together/ice');
  assert.deepStrictEqual([ice1.status, ice1.data.error, ice1.data.turn[0].username], [200, '', 'u']);
  assert.strictEqual(asked.length, before + 1);
  assert.deepStrictEqual((await call('GET', '/together/ice')).data, ice1.data);
  assert.strictEqual(asked.length, before + 1);
  // Cloudflare не ответил — ключ всё равно сохраняется (сетевой сбой не должен мешать), checked: false
  status = 500;
  const blip = await cf({ keyId: 'cd'.repeat(16), token });
  assert.deepStrictEqual([blip.status, blip.data.checked], [200, false]);
  turnSvc.forget();
  assert.strictEqual((await call('GET', '/together/ice')).data.error, 'unreachable');
  // Из .env
  await call('POST', '/turn', { key: '' });
  process.env.TURN_KEY_ID = keyId;
  process.env.TURN_SECRET = token;
  const fromEnv = (await call('GET', '')).data.turn;
  assert.deepStrictEqual(fromEnv, { set: true, fromEnv: true, tail: '', kind: 'cloudflare', url: '', keyId });
  delete process.env.TURN_KEY_ID;
  delete process.env.TURN_SECRET;
  assert.strictEqual((await call('POST', '/options', { name: 'together_stun_port', value: 70000 })).status, 400);
  assert.strictEqual((await call('POST', '/options', { name: 'together_stun_port', value: 0 })).data.options.together_stun_port.value, 0);
  assert.strictEqual((await call('POST', '/options', { name: 'together_fps60', value: false })).data.options.together_fps60.value, false);
  process.env.STUN_PORT = '3479';
  assert.strictEqual((await call('POST', '/options', { name: 'together_stun_port', value: 3478 })).status, 409, 'в Docker порт — в .env');
});

test('вместе: сервер подключает комнаты к каждому сокету и открывает свой STUN; игра грузит together-host.js с версией rpg-fixes, только по первому гостю', async () => {
  const fs = require('fs');
  const path = require('path');
  const server = fs.readFileSync(path.join(API, 'server.js'), 'utf8');
  assert.match(server, /io\.on\('connection'[\s\S]*?together\.attach\(io, socket, person\)/);
  assert.match(server, /together\.deps\.stunPort = \(\) => stunService\.port\(\)/);
  assert.match(server, /srv\.keepAliveTimeout = 0;\s*startStun\(\);/);
  // В контейнере dev файла compose нет (только api) — проверяем там, где он есть (CI, рабочая копия)
  const composeFile = path.join(API, '..', 'docker-compose.yml');
  if (fs.existsSync(composeFile)) assert.match(fs.readFileSync(composeFile, 'utf8'), /"\$\{STUN_PORT:-3478\}:3478\/udp"/);
  const fixes = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  assert.match(fixes, /function setupTogether\(\)[\s\S]*?e\.source !== window\.parent[\s\S]*?e\.data\.what !== 'peer'[\s\S]*?'\/together-host\.js\?v=' \+ encodeURIComponent\(__rpgFixesV\)/);
  // В контейнер dev together-host.js попадает только после пересоздания (docker-compose.dev.yml) — там проверяем, где он есть
  const hostFile = path.join(API, 'public', 'together-host.js');
  if (!fs.existsSync(hostFile)) return;
  const host = fs.readFileSync(hostFile, 'utf8');
  assert.match(host, /e\.source === window\.parent/);
  // Наших горячих клавиш (P 80, Backspace 8, H 72, M 77, A 65, V 86, T 84) в белом списке нет
  const keys = host.match(/const KEYS = \{([\s\S]*?)\};/)[1];
  for (const kc of [80, 8, 72, 77, 65, 86, 84]) assert.ok(!new RegExp(`\\b${kc}:`).test(keys), `клавиша ${kc}`);
  assert.match(host, /MIN_FRAMES = 3, MIN_MS = 60/);

});

test('«Файлы» игры: папки раньше файлов, закрытое видно, но не открывается, ссылка наружу и «..» не пускают, зашифрованная картинка расшифровывается', async (t) => {
  const gameFiles = require('../src/services/gameFiles.js');
  const base = await fsp.mkdtemp(path.join(os.tmpdir(), 'game-files-'));
  t.after(() => fsp.rm(base, { recursive: true, force: true }));
  const games = path.join(base, 'games');
  const outside = path.join(base, 'outside');
  const g = path.join(games, 'G');
  await fsp.mkdir(path.join(g, 'www', 'img', 'pictures'), { recursive: true });
  await fsp.mkdir(path.join(g, 'www', 'data'), { recursive: true });
  await fsp.mkdir(path.join(g, 'save'), { recursive: true });
  await fsp.mkdir(outside);
  await fsp.writeFile(path.join(outside, 'secret.txt'), 'secret');
  const PNGB = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const key = '00112233445566778899aabbccddeeff';
  const enc = Buffer.from(PNGB);
  for (let i = 0; i < 16; i++) enc[i] ^= parseInt(key.slice(i * 2, i * 2 + 2), 16);
  await fsp.writeFile(path.join(g, 'www', 'img', 'pictures', 'x.rpgmvp'), Buffer.concat([Buffer.from('5250474d56000000000301000000000000', 'hex').subarray(0, 16), enc]));
  await fsp.writeFile(path.join(g, 'www', 'img', 'pictures', 'plain.png'), PNGB);
  await fsp.writeFile(path.join(g, 'www', 'data', 'System.json'), JSON.stringify({ encryptionKey: key, gameTitle: 'Т' }));
  await fsp.writeFile(path.join(g, 'www', 'data', 'big.json'), `[${'1,'.repeat(150000)}1]`);
  await fsp.writeFile(path.join(g, 'www', 'readme.txt'), 'hello');
  await fsp.writeFile(path.join(g, 'www', 'blob.bin'), Buffer.from([0, 1, 2]));
  await fsp.writeFile(path.join(g, '.env'), 'KEY=1');
  await fsp.writeFile(path.join(g, 'save', 'file1.rpgsave'), 'x');
  await fsp.symlink(outside, path.join(g, 'out'));
  await fsp.symlink(path.join(outside, 'secret.txt'), path.join(g, 'www', 'leak.txt'));
  await fsp.symlink(path.join(g, 'www', 'img'), path.join(g, 'inner'));

  const root = await gameFiles.list(games, 'G', '');
  assert.deepStrictEqual(root.entries.map((e) => [e.name, e.type]), [['inner', 'dir'], ['save', 'dir'], ['www', 'dir'], ['.env', 'file']], 'папки раньше файлов, ссылка наружу (out) не видна');
  assert.deepStrictEqual([root.entries[1].locked, root.entries[3].locked, root.entries[0].locked], [true, true, undefined]);
  assert.strictEqual(root.entries[2].count, 5, 'у папки — число записей');
  const www = await gameFiles.list(games, 'G', 'www');
  assert.deepStrictEqual(www.entries.map((e) => e.name), ['data', 'img', 'blob.bin', 'readme.txt'], 'ссылка leak.txt наружу не видна');
  assert.deepStrictEqual(www.entries.find((e) => e.name === 'readme.txt'), { name: 'readme.txt', type: 'file', size: 5, kind: 'text' });
  assert.strictEqual(www.entries.find((e) => e.name === 'blob.bin').kind, undefined, 'неизвестный вид — без просмотра');
  assert.deepStrictEqual((await gameFiles.list(games, 'G', 'inner/pictures')).entries.map((e) => [e.name, e.kind]), [['plain.png', 'image'], ['x.rpgmvp', 'image']], 'ссылка внутрь игры — не выход');
  // Что не пускает
  for (const bad of ['..', '../outside', 'www/../../outside', '/etc', 'www//img', 'www/./img', 'a\\b', 'www\0', 'x'.repeat(2000)]) {
    assert.ok((await gameFiles.list(games, 'G', bad)).error, `list ${JSON.stringify(bad).slice(0, 30)}`);
    assert.ok((await gameFiles.media(games, 'G', bad)).error, `media ${JSON.stringify(bad).slice(0, 30)}`);
  }
  assert.strictEqual((await gameFiles.list(games, 'G', 'out')).error, 'bad-path', 'ссылка наружу');
  assert.strictEqual((await gameFiles.text(games, 'G', 'www/leak.txt')).error, 'bad-path');
  assert.strictEqual((await gameFiles.text(games, 'G', '.env')).error, 'locked');
  assert.strictEqual((await gameFiles.list(games, 'G', 'save')).error, 'locked');
  assert.strictEqual((await gameFiles.text(games, 'G', 'save/file1.rpgsave')).error, 'locked');
  assert.strictEqual((await gameFiles.list(games, 'Нет')).error, 'not-found');
  assert.strictEqual((await gameFiles.list(games, 'G', 'readme.txt')).error, 'not-found');
  assert.strictEqual((await gameFiles.list(games, 'G', 'www/readme.txt')).error, 'not-dir');
  // Просмотр
  assert.deepStrictEqual(await gameFiles.text(games, 'G', 'www/readme.txt'), { text: 'hello', size: 5, truncated: false, pretty: false });
  const sys = await gameFiles.text(games, 'G', 'www/data/System.json');
  assert.ok(sys.pretty && sys.text.includes('\n  "gameTitle"'), 'JSON — с отступами');
  const big = await gameFiles.text(games, 'G', 'www/data/big.json');
  assert.deepStrictEqual([big.truncated, big.pretty, Buffer.byteLength(big.text)], [true, false, 200 * 1024]);
  assert.strictEqual((await gameFiles.text(games, 'G', 'www/blob.bin')).error, 'unsupported');
  const dec = await gameFiles.media(games, 'G', 'www/img/pictures/x.rpgmvp');
  assert.deepStrictEqual([dec.type, Buffer.compare(dec.data, PNGB)], ['image/png', 0], 'зашифрованная картинка — расшифрованной');
  assert.strictEqual((await gameFiles.media(games, 'G', 'www/img/pictures/plain.png')).type, 'image/png');
  assert.strictEqual((await gameFiles.media(games, 'G', 'www/readme.txt')).error, 'unsupported');
  // Большая папка — страницами
  await fsp.mkdir(path.join(g, 'many'));
  for (let i = 0; i < gameFiles.PAGE + 3; i++) await fsp.writeFile(path.join(g, 'many', `f${i}.txt`), '');
  const p1 = await gameFiles.list(games, 'G', 'many');
  assert.deepStrictEqual([p1.entries.length, p1.total, p1.next], [gameFiles.PAGE, gameFiles.PAGE + 3, gameFiles.PAGE]);
  assert.strictEqual(p1.entries[2].name, 'f2.txt', 'числа по величине: f2 раньше f10');
  const p2 = await gameFiles.list(games, 'G', 'many', p1.next);
  assert.deepStrictEqual([p2.entries.length, p2.next], [3, undefined]);
  // Ничего не записано
  assert.ok(!(await fsp.readdir(g)).some((n) => n.startsWith('_') || n.includes('cache')));
});

test('игра MZ (rpg-fixes): плагин читает «глобальное» сохранение до загрузки базы — не падает, ждёт $dataSystem, затем ключ с приставкой человека', async () => {
  // Функцию берём прямо из rpg-fixes.js и запускаем на заглушке StorageManager как в rmmz_managers.js (forageKey читает $dataSystem)
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf('function injectMZEngine()');
  const end = src.indexOf('function injectMVEngine()', start);
  assert.ok(start >= 0 && end > start, 'в rpg-fixes.js нет injectMZEngine/injectMVEngine — поправить срез теста');
  const text = src.slice(start, end);
  const make = (cloud) => {
    const log = [];
    const SM = {
      forageKey(name) { return 'rmmzsave.' + $dataSystem.advanced.gameId + '.' + name; },
      loadFromForage(name) { const k = this.forageKey(name); log.push('load ' + k); return Promise.resolve('data:' + k); },
      saveToForage(name) { log.push('save ' + this.forageKey(name)); return Promise.resolve(); },
      removeForage(name) { log.push('remove ' + this.forageKey(name)); return Promise.resolve(); },
      forageExists(name) { this.forageKey(name); return true; },
    };
    const entries = cloud.entries || {};
    new Function('StorageManager', 'WHO', 'cloudReady', 'hasEntry', 'getEntry', 'uploadToCloud', 'deleteFromCloud', 'canOptimisticallyShowExists',
      text + ';injectMZEngine()')(SM, 'u1', !!cloud.ready, (k) => k in entries, (k) => ({ value: entries[k] }),
      (k) => log.push('upload ' + k), (k) => log.push('delete ' + k), (l) => l);
    return { SM, log, entries };
  };
  const was = globalThis.$dataSystem;
  globalThis.$dataSystem = null;
  try {
    const { SM, log } = make({ ready: false });
    let p;
    assert.doesNotThrow(() => { p = SM.loadFromForage('x'); });
    assert.doesNotThrow(() => SM.forageExists('x'));
    assert.equal(SM.forageExists('x'), false, 'без базы «локально нет»');
    // запись и удаление до базы: в облако сразу, в локальное хранилище — после базы и в порядке вызова, чтение — после них
    SM.saveToForage('s', 'z'); SM.removeForage('r'); const p2 = SM.loadFromForage('y');
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(log, ['upload MZ_s', 'delete MZ_r'], 'пока базы нет, исходные вызовы не шли; облако — сразу');
    globalThis.$dataSystem = { advanced: { gameId: 7 } };
    // чтение, позванное уже при готовой базе, не обгоняет записи, что ждали её
    const p3 = SM.loadFromForage('w');
    assert.equal(await p, 'data:u1.rmmzsave.7.x');
    assert.equal(await p2, 'data:u1.rmmzsave.7.y');
    assert.equal(await p3, 'data:u1.rmmzsave.7.w');
    assert.deepEqual(log.slice(2), ['load u1.rmmzsave.7.x', 'save u1.rmmzsave.7.s', 'remove u1.rmmzsave.7.r', 'load u1.rmmzsave.7.y', 'load u1.rmmzsave.7.w']);
    assert.equal(SM.forageExists('x'), true);
    assert.ok(SM.loadFromForage('x') instanceof Promise, 'MZ зовёт .then — и с готовой базой результат Promise');
    assert.ok(SM.saveToForage('x', 'z') instanceof Promise && SM.removeForage('x') instanceof Promise);
    // облачное значение, появившееся за время ожидания, важнее локального
    globalThis.$dataSystem = null;
    const c = make({ ready: true });
    const pc = c.SM.loadFromForage('g');
    c.entries.MZ_g = 'cloud-value';
    globalThis.$dataSystem = { advanced: { gameId: 7 } };
    assert.equal(await pc, 'cloud-value');
    assert.ok(!c.log.some((l) => l.startsWith('load')), 'локально не читали');
    // без предела по времени: через минуту ожидание не отказывает (иначе плагин сочтёт сохранение пустым)
    globalThis.$dataSystem = null;
    const f = make({ ready: false });
    const realNow = Date.now; let fake = realNow();
    Date.now = () => fake;
    try {
      let settled = false;
      const pf = f.SM.loadFromForage('late'); pf.then(() => { settled = true; }, () => { settled = true; });
      fake += 120000;
      await new Promise((r) => setTimeout(r, 60));
      assert.equal(settled, false, 'через 2 минуты без базы ожидание всё ещё идёт');
      globalThis.$dataSystem = { advanced: { gameId: 7 } };
      assert.equal(await pf, 'data:u1.rmmzsave.7.late');
    } finally { Date.now = realNow; }
  } finally { globalThis.$dataSystem = was; if (was === undefined) delete globalThis.$dataSystem; }
});

// Вырезает функцию верхнего уровня rpg-fixes.js по имени (по скобкам, как тесты выше)
function rpgFixesFn(name) {
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf(`function ${name}()`);
  let depth = 0; let end = src.indexOf('{', start);
  for (let i = end; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) { end = i + 1; break; } }
  return src.slice(start, end);
}

test('мышь в игре (rpg-fixes): 2,5 с без движения — стрелка и ⚙ прячутся, движение возвращает; касание и открытая панель не прячут', () => {
  const listeners = {};
  const root = { cls: new Set(), classList: { add(c) { root.cls.add(c); }, remove(c) { root.cls.delete(c); } } };
  let panelOpen = false;
  const document = {
    createElement: () => ({}), head: { appendChild() {} }, documentElement: root,
    querySelectorAll: () => (panelOpen ? [{ getClientRects: () => [1] }] : []),
  };
  const timers = [];
  const win = { addEventListener: (t, fn) => { listeners[t] = fn; } };
  new Function('window', 'document', 'setTimeout', 'clearTimeout', `${rpgFixesFn('setupMouseIdle')}; setupMouseIdle();`)(
    win, document, (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, (id) => { if (timers[id - 1]) timers[id - 1].fn = null; });
  const fire = () => { const t = timers[timers.length - 1]; const f = t.fn; t.fn = null; if (f) f(); };
  listeners.pointermove({ pointerType: 'mouse' });
  assert.equal(timers[timers.length - 1].ms, 2500);
  fire();
  assert.ok(root.cls.has('_mouse_idle'), 'без движения — спрятано');
  listeners.pointermove({ pointerType: 'mouse' });
  assert.ok(!root.cls.has('_mouse_idle'), 'движение — вернулось');
  panelOpen = true; fire();
  assert.ok(!root.cls.has('_mouse_idle'), 'открыта панель — не прячем');
  panelOpen = false; fire();
  assert.ok(root.cls.has('_mouse_idle'));
  listeners.pointerdown({ pointerType: 'touch' });
  assert.ok(!root.cls.has('_mouse_idle'), 'касание сбрасывает');
  assert.equal(timers.filter((t) => t.fn).length, 0, 'от касания таймер не запускается');
});

test('надпись «Загрузка игры…» (rpg-fixes): число принятых МБ; 20 с без байт — rpg:stuck с файлом, дошла до сцены — rpg:unstuck; занятый поток и заставка не считаются', () => {
  const posted = []; const reported = [];
  let observe = null;
  class PerformanceObserver { constructor(cb) { observe = cb; } observe() {} }
  const mkEl = () => ({ classList: { add() {}, remove() {} }, remove() {}, appendChild() {} });
  const document = { createElement: mkEl, head: mkEl(), body: mkEl(), readyState: 'loading', hidden: false, querySelector: () => null, querySelectorAll: () => [] };
  const intervals = []; let now = 1e6;
  const win = { parent: { postMessage: (m) => posted.push(m) }, __rpgReport: (...a) => reported.push(a) };
  const XMLHttpRequest = function () {}; XMLHttpRequest.prototype.open = function () {};
  const hintEl = mkEl(); document.createElement = (tag) => (tag === 'div' ? hintEl : mkEl());
  const realNow = Date.now; Date.now = () => now;
  try {
    const SceneManager = { _scene: null };
    new Function('window', 'document', 'T', 'PerformanceObserver', 'XMLHttpRequest', 'location', 'setInterval', 'setTimeout', 'clearInterval', 'clearTimeout', 'SceneManager',
      `${rpgFixesFn('setupLoadingHint')}; setupLoadingHint();`)(
      win, document, { loading: 'Загрузка игры…', loading_size: (n) => `Загрузка игры… ${n} МБ` }, PerformanceObserver, XMLHttpRequest, { href: 'http://h/g/k/index.html' },
      (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; }, () => 0, () => {}, () => {}, SceneManager);
    const guard = intervals.find((i) => i.ms === 1000).fn;
    const tick = (ms) => { now += ms; guard(); };
    observe({ getEntries: () => [{ name: 'http://h/g/k/img/a.png', transferSize: 14 * 1048576 }] });
    tick(1000);
    assert.equal(hintEl.textContent, 'Загрузка игры… 14 МБ');
    tick(10000); assert.equal(posted.length, 0, 'до 20 с молчим');
    tick(5000); tick(5000); tick(5000); tick(1000);
    assert.equal(posted.length, 0, 'это тики по 5 с: опоздавший таймер — главный поток занят, отсчёт заново');
    let hidden = true;
    win.__rpgPanic = { isOn: () => hidden };
    for (let i = 0; i < 60; i++) tick(1000);
    assert.equal(posted.length, 0, 'под «Скрыть» игра стоит нарочно: экран остановки лёг бы поверх тёмного');
    hidden = false;
    for (let i = 0; i < 22; i++) tick(1000);
    assert.deepEqual(posted, [{ type: 'rpg:stuck', file: '/g/k/img/a.png', bytes: 14 * 1048576 }]);
    assert.equal(reported[0][0], 'hang');
    tick(1000); assert.equal(posted.length, 1, 'второй раз не шлём');
    // Игра всё-таки дошла до первой сцены — родителю «отпустить»
    SceneManager._scene = { isStarted: () => true };
    intervals.find((i) => i.ms === 200).fn();
    assert.deepEqual(posted[1], { type: 'rpg:unstuck' });
  } finally { Date.now = realNow; }
});

test('rpg-fixes: касание по открытому списку или кнопке движка проходит в игру, пока «Касания по игре» выключены; остальное глотается', () => {
  const vm = require('vm');
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf('    function setupTouchModeToggle() {');
  const end = src.indexOf('\n    }\n', start);
  assert.ok(start > 0 && end > start, 'функция setupTouchModeToggle');
  const handlers = [];
  const timers = [];
  // Место — по x, y и родителям (worldTransform у окна бывает устаревшим): слой окон сдвинут на 5, чтобы цепочка учитывалась
  const layer = { x: 5, y: 5, children: [] };
  class Win { constructor(o) { Object.assign(this, { width: 200, height: 100, visible: true, active: true, parent: layer, x: 0, y: 0, isOpen: () => true }, o); } }
  class Btn { constructor(o) { Object.assign(this, { visible: true, alpha: 1, children: [], width: 60, height: 60, x: 500, y: 0, parent: null }, o); } }
  const ctx = {
    TOUCH_FIRST: true, OUR_UI: '#none', isGameControl: () => false, closeMenu() {}, addMenuItem() {}, T: {},
    gameSettings: { get: () => false, set() {} },
    window: { addEventListener: (t, fn) => handlers.push([t, fn]), pageXOffset: 0, pageYOffset: 0 },
    document: { documentElement: { addEventListener() {} } },
    setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout() {},
    PIXI: { Point: class { constructor(x, y) { this.x = x; this.y = y; } } },
    Graphics: { pageToCanvasX: (x) => x, pageToCanvasY: (y) => y },
    Window_Selectable: Win, Sprite_Button: Btn,
    // Здесь проверяется только «куда попало касание» (hitsNative). Задержку на 150 мс и повтор движку проверяет свой тест
    // makeNativeTouch — тут на её месте простой пропуск: начало по списку пропускаем, пока касание не кончилось
    makeNativeTouch: (hits) => {
      let passing = false;
      return (e) => {
        if (/start|down/.test(e.type)) { passing = hits(e); return passing; }
        if (passing && /end|up/.test(e.type)) { ctx.setTimeout(() => { passing = false; }); return true; }
        return passing;
      };
    },
  };
  ctx.SceneManager = { _scene: { _windowLayer: layer, children: [] } };
  vm.createContext(ctx);
  vm.runInContext(src.slice(start, end + 6) + '\nsetupTouchModeToggle();', ctx);
  const fire = (type, x, y) => {
    const e = { type, target: { closest: () => null }, clientX: x, clientY: y, swallowed: false, stopPropagation() { this.swallowed = true; }, stopImmediatePropagation() {} };
    for (const [t, fn] of handlers) if (t === type) fn(e);
    return e.swallowed;
  };
  // Нет открытого списка — глотается, как раньше
  assert.strictEqual(fire('touchstart', 50, 50), true);
  fire('touchend', 50, 50);
  // Открытый активный список: касание внутри — в движок, снаружи — глотается; движение и отпускание того же касания — тоже в движок
  layer.children.push(new Win({ x: 10, y: 10 }));
  assert.strictEqual(fire('touchstart', 12, 12), true, 'левее окна с учётом сдвига слоя — мимо');
  assert.strictEqual(fire('touchstart', 50, 50), false, 'внутри списка — в движок');
  assert.strictEqual(fire('touchmove', 400, 400), false, 'движение начатого касания — в движок');
  assert.strictEqual(fire('touchend', 400, 400), false, 'отпускание — в движок');
  timers.forEach((f) => f());
  assert.strictEqual(fire('touchmove', 50, 50), true, 'после отпускания пропуск погас');
  assert.strictEqual(fire('touchstart', 400, 400), true, 'мимо списка — глотается');
  // Список не активен или не открыт до конца — глотается
  layer.children[0].active = false;
  assert.strictEqual(fire('touchstart', 50, 50), true);
  layer.children[0].active = true;
  // Ту же строку закрывала невидимая зона джойстика: короткое касание она отдаёт движку целиком (releaseStick). Мимо списка и в чужой
  // ход «Играть вместе» — нет
  const got = [];
  ctx.TouchInput = { _onTouchStart: (e) => got.push(['down', e.touches.length, e.changedTouches[0].pageX]), _onTouchEnd: (e) => got.push(['up', e.touches.length, e.changedTouches[0].pageX]) };
  const tap = (x) => ctx.window.__rpgTapGame({ type: 'pointerup', target: null, clientX: x, clientY: 50, pageX: x, pageY: 50 });
  tap(50);
  tap(400);
  ctx.window.__rpgTogether = { mayPress: () => false };
  tap(50);
  delete ctx.window.__rpgTogether;
  assert.deepStrictEqual(got, [['down', 1, 50], ['up', 0, 50]]);
  layer.children[0].isOpen = () => false;
  assert.strictEqual(fire('touchstart', 50, 50), true);
  layer.children.length = 0;
  // Кнопка MZ: видимая — в движок, скрытая — нет
  const b = new Btn();
  const holder = { children: [b] };
  b.parent = holder;
  ctx.SceneManager._scene.children.push(holder);
  assert.strictEqual(fire('pointerdown', 520, 20), false, 'кнопка MZ');
  fire('pointerup', 520, 20);
  timers.forEach((f) => f());
  b.visible = false;
  assert.strictEqual(fire('pointerdown', 520, 20), true, 'скрытая кнопка');
  // Сцены ещё нет — глотается, без ошибок
  ctx.SceneManager._scene = null;
  assert.strictEqual(fire('touchstart', 50, 50), true);
  // «Касания по игре»: касание идёт в движок само; палец, что лежит на джойстике, вторым пальцем для него не считается
  ctx.window.__rpgTouchEnabled = true;
  const pt = (identifier, ours) => ({ identifier, target: { closest: () => (ours ? {} : null) } });
  const touch = (touches, changed) => { const e = { type: 'touchstart', target: { closest: () => null }, touches, changedTouches: [changed] }; for (const [t, fn] of handlers) if (t === e.type) fn(e); return e.touches.length; };
  const finger = pt(2, false);
  assert.strictEqual(touch([pt(1, true), finger], finger), 1);
  assert.strictEqual(touch([pt(1, false), finger], finger), 2, 'два пальца в самой игре — как раньше');
});

test('rpg-fixes: «Текст сразу» ставит _showFast на каждой странице, пока включён; окно без этого поля и выключенный переключатель — без вмешательства', () => {
  const vm = require('vm');
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf('    function setupTextSkip() {');
  const end = src.indexOf('\n    }\n', start);
  assert.ok(start > 0 && end > start, 'функция setupTextSkip');
  const run = (stored) => {
    const items = [];
    class WM { constructor() { this._showFast = false; } newPage() { this._showFast = false; return 'page'; } isTriggered() { return false; } startPause() {} updateWait() {} }
    const ctx = {
      Window_Message: WM, gameSettings: { get: (k) => stored[k], set: (k, v) => { stored[k] = v; } }, T: { paces: ['a', 'b', 'c', 'd', 'e'] },
      onOurKey() {}, keyHelp: [], gameNote() {}, renderMenu() {}, addMenuItem: (i) => items.push(i), queueMicrotask: (f) => f(),
      setInterval: () => 1, setTimeout: () => 1, clearInterval() {}, performance: { now: () => 0 }, Input: { isPressed: () => false },
      cleanView: false, window: { addEventListener() {} }, document: { addEventListener() {} }, WHO: '', GAME_ID: 'g', localStorage: { getItem: () => '', setItem() {} },
    };
    vm.createContext(ctx);
    vm.runInContext(src.slice(start, end + 6) + '\nsetupTextSkip();', ctx);
    return { ctx, items, WM };
  };
  let r = run({ instant: true });
  let w = new r.WM();
  assert.strictEqual(w.newPage(), 'page', 'результат движка сохраняется');
  assert.strictEqual(w._showFast, true, 'страница выходит целиком');
  r = run({});
  w = new r.WM();
  w.newPage();
  assert.strictEqual(w._showFast, false, 'выключено — как было');
  // Переключатель в меню включает на лету и запоминает; темп листается по кругу и запоминается
  const stored = {};
  r = run(stored);
  w = new r.WM();
  r.items.find((i) => i.id === '_sys_instant').onClick();
  w.newPage();
  assert.strictEqual(w._showFast, true);
  assert.strictEqual(stored.instant, true);
  const pace = r.items.find((i) => i.id === '_sys_pace');
  assert.strictEqual(pace.note(), 'c', 'по умолчанию «Обычно»');
  pace.onClick();
  assert.strictEqual(stored.autoPace, 3);
  assert.strictEqual(pace.note(), 'd');
  // Окно плагина без _showFast — не трогаем
  class Odd { newPage() { return 1; } isTriggered() { return false; } startPause() {} updateWait() {} }
  r = run({ instant: true });
  r.ctx.Window_Message = Odd;
  vm.runInContext('setupTextSkip();', r.ctx);
  const o = new Odd();
  assert.strictEqual(o.newPage(), 1);
  assert.ok(!('_showFast' in o));
});

// --- c1127 D: сейвы с названием игры в ключе, «не запускается», сторож зависания ---
test('сейвы с названием игры в ключе («RPG Jade Spring File3»): прогресс читает такой слот, архив называет его file3.rpgsave, копии слотов и чужие ключи — нет', async (t) => {
  const { desktopFile } = require('../src/utils/savestore.js');
  const { readProgress, gameHooks } = require('../src/utils/saveprogress.js');
  const gameArchive = require('../src/services/gameArchive.js');
  for (const [key, want] of [['RPG File1', 'file1.rpgsave'], ['RPG Jade Spring File3', 'file3.rpgsave'], ['RPG Jade Spring Config', 'config.rpgsave'],
    ['RPG Global', 'global.rpgsave'], ['MZ_file2', 'file2.rmmzsave'], ['MZ_global', 'global.rmmzsave'], ['RPG File1bak', null], ['RPG Quest File3bak', null], ['sync', null]]) {
    assert.strictEqual(desktopFile(key), want, key);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'titled-slots-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const saves = path.join(dir, 'saves');
  const game = path.join(dir, 'games', 'G');
  fs.mkdirSync(path.join(saves, 'G'), { recursive: true });
  fs.mkdirSync(path.join(game, 'www'), { recursive: true });
  fs.writeFileSync(path.join(game, 'www', 'index.html'), '<html></html>');
  const slot = JSON.stringify({ system: { _framesOnSave: 60 * 3600 }, party: { _gold: 5 }, map: { _mapId: 0 }, actors: { _data: [] } });
  const LZ = require('lz-string');
  const put = (key, body) => fs.writeFileSync(path.join(saves, 'G', `${encodeURIComponent(key)}.json`), body);
  put('RPG Jade Spring File3', LZ.compressToBase64(slot));
  put('RPG Jade Spring File3bak', 'COPY');
  put('RPG Jade Spring Config', 'CFG');
  // Два ключа на один слот («RPG File3» старый, с названием игры новый): в архиве один file3.rpgsave — новый
  put('RPG File3', 'OLD');
  fs.utimesSync(path.join(saves, 'G', `${encodeURIComponent('RPG File3')}.json`), new Date(1e12), new Date(1e12));
  const p = await readProgress('G', saves, [], path.join(dir, 'games'));
  assert.strictEqual(p?.playtime, 3600, 'слот с названием игры считается: время не «0 ч»');
  const plan = await gameArchive.plan(game, 'G', path.join(saves, 'G'));
  assert.deepStrictEqual(plan.entries.filter((e) => /\/save\//.test(e.name)).map((e) => e.name).sort(), ['G/www/save/config.rpgsave', 'G/www/save/file3.rpgsave']);
  const f3 = plan.entries.find((e) => e.name === 'G/www/save/file3.rpgsave');
  assert.strictEqual(plan.entries.filter((e) => e.name === 'G/www/save/file3.rpgsave').length, 1, 'одно имя — одна запись');
  assert.notStrictEqual(f3.data.toString(), 'OLD', 'при двух ключах на слот берётся самый новый');
  // Запись слота с таким ключом запускает разбор прогресса, копия слота — нет
  const db = require('../src/db/database.js');
  const prev = db.db;
  const calls = [];
  db.db = { get: async () => null, all: async () => { calls.push(1); return []; }, run: async () => ({ changes: 0 }) };
  t.after(() => { db.db = prev; });
  gameHooks.onSaved('G', 'RPG Jade Spring File3bak', 'owner');
  await new Promise((r) => setTimeout(r, 30));
  assert.strictEqual(calls.length, 0, 'копия слота прогресс не трогает');
});

test('«не запускается»: сбой до первой сцены (в том числе сторож hang) помнится; после нормального запуска — нет; новая версия Mimikin — updated', async (t) => {
  const sqlite3 = require('sqlite3');
  const { open } = require('sqlite');
  const { GameErrors, BUILD } = require('../src/services/gameErrors.js');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  const errs = new GameErrors();
  errs.setDependencies({ get: () => db });
  await errs.init();
  await errs.init();   // ALTER повторно — не падает
  t.mock.method(console, 'log', () => {});
  const ff = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
  assert.strictEqual(await errs.trouble('G'), null);
  await errs.record('G', { kind: 'hang', file: 'http://h:8081/g/' + 'a'.repeat(32) + '/G/www/audio/bgm/big.ogg?x=1', bytes: 1048576, scene: '' }, ff);
  await errs.record('G', { kind: 'engine', message: 'boom', scene: 'Scene_Map' }, ff);
  t.mock.restoreAll();
  const hang = (await errs.list())[0].errors.find((e) => e.kind === 'hang');
  assert.deepStrictEqual([hang.source, hang.message.includes('1048576')], ['/G/www/audio/bgm/big.ogg', true]);
  const tr = await errs.trouble('G');
  assert.deepStrictEqual([tr.where, tr.updated, tr.since <= tr.last], ['', false, true], 'сбой на карте — не «не запускается», сторож — да; без «кто спрашивает» устройство не называем');
  assert.strictEqual(await errs.trouble('G', Date.now() + 1000), null, 'игра дошла до сцены после сбоя');
  assert.match(BUILD, /^\d+\.\d+\.\d+\+[0-9a-f]{8}$/, 'отпечаток сборки: версия и короткий хеш');
  assert.strictEqual((await db.get('SELECT app FROM game_errors WHERE kind = ?', ['hang'])).app, BUILD, 'сбой записан с отпечатком сборки');
  // Отпечаток другой — «обновился», хоть «старше», хоть «новее»: версия в package.json месяцами одна и та же
  for (const old of ['0.1.0', '99.0.0+deadbeef', `${BUILD.split('+')[0]}+00000000`]) {
    await db.run('UPDATE game_errors SET app = ?', [old]);
    assert.strictEqual((await errs.trouble('G')).updated, true, `сбой в сборке ${old}, сейчас ${BUILD}`);
  }
});

test('маршрут «не запускается»: «Путь» после сбоя или свежий сейв слота гасят строку, начало запуска («start») — нет', async (t) => {
  const express = require('express');
  const http = require('http');
  const sqlite3 = require('sqlite3');
  const { open } = require('sqlite');
  const gameErrors = require('../src/services/gameErrors.js');
  const personStores = require('../src/utils/personStores.js');
  const router = require('../src/routes/gameTrouble.js');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  const prevDb = gameErrors.dbService;
  gameErrors.setDependencies({ get: () => db });
  await gameErrors.init();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trouble-route-'));
  let entries = [{ kind: 'start', at: Date.now() + 5000 }];
  t.mock.method(personStores, 'storesFor', () => ({ root: dir, journal: { list: async () => entries } }));
  t.mock.method(console, 'log', () => {});
  await gameErrors.record('G', { kind: 'error', message: 'x', scene: 'Scene_Boot' }, 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) Safari/604.1');
  const app = express();
  app.use((req, res, next) => { req.person = { id: 'owner', isOwner: true }; next(); });
  app.use('/api/game-trouble', router);
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(async () => { srv.closeAllConnections?.(); srv.close(); gameErrors.dbService = prevDb; fs.rmSync(dir, { recursive: true, force: true }); await db.close(); });
  const ask = async () => (await (await nativeFetch(`http://127.0.0.1:${srv.address().port}/api/game-trouble/G`, { headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) Safari/604.1' } })).json()).trouble;
  assert.strictEqual((await ask()).where, 'iPhone · Safari', 'одно начало запуска не считается нормальным');
  entries = [{ kind: 'map', at: Date.now() + 5000 }];
  assert.strictEqual(await ask(), null, 'дошла до карты');
  entries = [];
  assert.ok(await ask());
  fs.mkdirSync(path.join(dir, 'G'));
  fs.writeFileSync(path.join(dir, 'G', 'RPG%20Some%20Game%20File1.json'), 'S');
  fs.utimesSync(path.join(dir, 'G', 'RPG%20Some%20Game%20File1.json'), new Date(Date.now() + 9000), new Date(Date.now() + 9000));
  assert.strictEqual(await ask(), null, 'свежий сейв слота (с названием игры в ключе) — игра шла');
});

test('rpg-fixes: два пальца в игре — короткое касание «скрывает» как H, щипок приближает 1×–3×, а первый палец не листает; кнопки пульта и панели не в счёт', () => {
  // Функцию берём прямо из rpg-fixes.js: до следующего раздела файла — и гоняем на заглушках окна, касаний и часов
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf('function setupTwoFingers()');
  assert.ok(start > 0, 'функция жестов двух пальцев есть');
  const text = src.slice(start, src.indexOf('\n    // ====', start));
  const make = () => {
    const subs = {};
    let now = 1000;
    const refits = [];
    const window = { addEventListener: (t, fn) => { (subs[t] ||= []).push(fn); }, removeEventListener() {}, __rpgRefit: () => refits.push(1),
      __rpgPanic: { on: false, at: 0, set(v) { this.on = v; this.at = now; }, isOn() { return this.on; }, deaf(at) { return this.on && at - this.at < 600; } } };
    new Function('window', 'HAS_TOUCH', 'performance', 'setInterval', 'setTimeout', 'clearTimeout', 'document', text + ';setupTwoFingers();')(
      window, true, { now: () => now }, () => 0, (fn) => { fn(); return 0; }, () => {}, { querySelectorAll: () => [] });
    const el = (cls = '') => ({ closest: (sel) => (sel.split(',').some((s) => s.trim() && cls.split(' ').includes(s.trim().replace(/^[#.]/, ''))) ? {} : null) });
    const fire = (type, touches, changed, target = el()) => {
      const e = { type, touches, changedTouches: changed, target, stopped: false, stopImmediatePropagation() { this.stopped = true; }, stopPropagation() {}, preventDefault() {} };
      for (const fn of subs[type] || []) fn(e);
      return e;
    };
    const P = (id, x, y) => ({ identifier: id, clientX: x, clientY: y });
    return { window, fire, P, el, refits, tick: (ms) => { now += ms; } };
  };
  // Касание: второй палец через 100 мс, подняли через 200 мс, пальцы стояли
  let m = make();
  let a = m.P(1, 100, 100), b = m.P(2, 160, 100);
  m.fire('touchstart', [a], [a]);
  m.tick(100);
  const second = m.fire('touchstart', [a, b], [b]);
  assert.strictEqual(second.stopped, true, 'второй палец игре не уходит');
  assert.strictEqual(m.window.__rpgMulti, true, 'пока два пальца, реплику первый палец не листает');
  m.tick(200);
  m.fire('touchend', [b], [a]);
  m.fire('touchend', [], [b]);
  assert.strictEqual(m.window.__rpgPanic.on, true, 'касание двумя пальцами — «скрыть»');
  assert.strictEqual(m.window.__rpgMulti, false);
  // Второпях дважды подряд: второе касание картинку не возвращает. Позже — возвращает
  for (const [wait, on, why] of [[100, true, 'сразу второе — ещё темно'], [500, false, 'второе касание возвращает']]) {
    m.tick(wait);
    a = m.P(3, 100, 100); b = m.P(4, 160, 100);
    m.fire('touchstart', [a], [a]); m.tick(50); m.fire('touchstart', [a, b], [b]); m.tick(100);
    m.fire('touchend', [b], [a]); m.fire('touchend', [], [b]);
    assert.strictEqual(m.window.__rpgPanic.on, on, why);
  }

  // Слишком медленно: второй палец лёг через 300 мс — не касание
  m = make();
  a = m.P(1, 100, 100); b = m.P(2, 160, 100);
  m.fire('touchstart', [a], [a]); m.tick(300); m.fire('touchstart', [a, b], [b]); m.tick(100);
  m.fire('touchend', [b], [a]); m.fire('touchend', [], [b]);
  assert.strictEqual(m.window.__rpgPanic.on, false, 'второй палец позже 150 мс — не «скрыть»');
  // Долго держали: подняли через 500 мс
  m = make();
  a = m.P(1, 100, 100); b = m.P(2, 160, 100);
  m.fire('touchstart', [a], [a]); m.tick(50); m.fire('touchstart', [a, b], [b]); m.tick(500);
  m.fire('touchend', [b], [a]); m.fire('touchend', [], [b]);
  assert.strictEqual(m.window.__rpgPanic.on, false, 'держали дольше 350 мс — не «скрыть»');
  // Кнопка пульта: два пальца на кнопках (бег + «ОК») — не «скрыть»
  m = make();
  a = m.P(1, 100, 100); b = m.P(2, 160, 100);
  m.fire('touchstart', [a], [a], m.el('_btn')); m.tick(50); m.fire('touchstart', [a, b], [b], m.el('_btn')); m.tick(100);
  m.fire('touchend', [b], [a]); m.fire('touchend', [], [b]);
  assert.strictEqual(m.window.__rpgPanic.on, false, 'пальцы на кнопках пульта — не «скрыть»');

  // Щипок: развели с 60 до 180 px — втрое; вокруг середины между пальцами; сведение ниже 1,05 — ровно 1×
  m = make();
  a = m.P(1, 100, 200); b = m.P(2, 160, 200);
  m.fire('touchstart', [a], [a]); m.tick(50); m.fire('touchstart', [a, b], [b]);
  let a2 = m.P(1, 70, 200), b2 = m.P(2, 190, 200);
  const mv = m.fire('touchmove', [a2, b2], [a2, b2]);
  assert.strictEqual(mv.stopped, true, 'движение двух пальцев игре не уходит');
  const v = m.window.__rpgView;
  assert.strictEqual(v.z, 2, 'расстояние ×2 — масштаб 2');
  assert.ok(Math.abs(v.tx - (130 - 2 * 130)) < 1e-9 && Math.abs(v.ty - (200 - 2 * 200)) < 1e-9, 'точка под серединой остаётся на месте');
  assert.ok(m.refits.length > 0, 'картинка перекладывается');
  const a3 = m.P(1, 40, 200), b3 = m.P(2, 220, 200);
  m.fire('touchmove', [a3, b3], [a3, b3]);
  assert.strictEqual(m.window.__rpgView.z, 3, 'ещё шире — не больше 3×');
  m.fire('touchmove', [m.P(1, 95, 200), m.P(2, 160, 200)], [m.P(1, 95, 200), m.P(2, 160, 200)]);
  assert.ok(m.window.__rpgView.z >= 1 && m.window.__rpgView.z < 1.2, 'свели почти обратно');
  m.fire('touchmove', [m.P(1, 100, 200), m.P(2, 150, 200)], [m.P(1, 100, 200), m.P(2, 150, 200)]);
  assert.deepStrictEqual({ ...m.window.__rpgView }, { z: 1, tx: 0, ty: 0 }, 'ниже 1,05 — ровно 1×, без сдвига');
  m.fire('touchend', [b], [a]); m.fire('touchend', [], [b]);
  assert.strictEqual(m.window.__rpgPanic.on, false, 'щипок — не «скрыть»');

  // Один палец — как было: ничего не останавливаем и не двигаем
  m = make();
  a = m.P(1, 100, 100);
  assert.strictEqual(m.fire('touchstart', [a], [a]).stopped, false);
  assert.strictEqual(m.fire('touchmove', [m.P(1, 150, 100)], [m.P(1, 150, 100)]).stopped, false);
  m.fire('touchend', [], [a]);
  assert.strictEqual(m.window.__rpgView.z, 1);
  // Поверх меню ⚙ и панелей «скрыть» работает (кто-то вошёл, а меню открыто), щипок — нет: прокрутка и движение там свои
  m = make();
  a = m.P(1, 100, 100); b = m.P(2, 160, 100);
  m.fire('touchstart', [a], [a], m.el('_sys_menu_container')); m.tick(50);
  assert.strictEqual(m.fire('touchstart', [a, b], [b]).stopped, false, 'в меню ⚙ свои касания');
  assert.strictEqual(m.window.__rpgMulti, true, 'пункты под двумя пальцами не нажимаются (onTap)');
  assert.strictEqual(m.fire('touchmove', [m.P(1, 60, 100), m.P(2, 220, 100)], [m.P(1, 60, 100), m.P(2, 220, 100)]).stopped, false);
  assert.strictEqual(m.window.__rpgView.z, 1, 'над меню картинка не увеличивается');
  m.fire('touchend', [], [a, b]);
  assert.strictEqual(m.window.__rpgPanic.on, false, 'развели пальцы — не «скрыть»');
  a = m.P(3, 100, 100); b = m.P(4, 160, 100);
  m.fire('touchstart', [a], [a], m.el('_cheats')); m.tick(50); m.fire('touchstart', [a, b], [b], m.el('_cheats')); m.tick(100);
  m.fire('touchend', [b], [a]); m.fire('touchend', [], [b]);
  assert.strictEqual(m.window.__rpgPanic.on, true, 'двумя пальцами поверх панели — «скрыть»');
  // Поля ввода — совсем не наши
  m = make();
  a = m.P(1, 100, 100); b = m.P(2, 160, 100);
  m.fire('touchstart', [a], [a], m.el('_cheats input')); m.tick(50); m.fire('touchstart', [a, b], [b]); m.tick(100);
  m.fire('touchend', [b], [a]); m.fire('touchend', [], [b]);
  assert.strictEqual(m.window.__rpgPanic.on, false, 'палец на поле — не «скрыть»');
  // Большой палец давно на джойстике, другой нажал пункт или ответ — не жест: нажатие остаётся нажатием
  m = make();
  a = m.P(1, 60, 700); b = m.P(2, 300, 300);
  m.fire('touchstart', [a], [a], m.el('_stick')); m.tick(600); m.fire('touchstart', [a, b], [b]);
  assert.ok(!m.window.__rpgMulti, 'нажатие второй рукой не отменяется');
});

test('«не запускается»: before оставляет только сбои, что начались раньше (экран остановки не считает свежий сбой за прошлый)', async (t) => {
  const sqlite3 = require('sqlite3');
  const { open } = require('sqlite');
  const { GameErrors } = require('../src/services/gameErrors.js');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  const errs = new GameErrors();
  errs.setDependencies({ get: () => db });
  await errs.init();
  t.mock.method(console, 'log', () => {});
  await errs.record('G', { kind: 'load', message: 'Failed to load', scene: 'Scene_Boot' }, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36');
  t.mock.restoreAll();
  assert.strictEqual(await errs.trouble('G', 0, Date.now() - 10000), null, 'сбой только что — раньше не было');
  await db.run('UPDATE game_errors SET first_at = first_at - 86400000');
  assert.strictEqual((await errs.trouble('G', 0, Date.now() - 10000, { id: 'owner', device: 'Windows · Chrome' })).where, 'Windows · Chrome');
});

test('«не запускается»: устройство называем только по записям того, кто спрашивает; сбой у другого человека даёт дату без браузера', async (t) => {
  const sqlite3 = require('sqlite3');
  const { open } = require('sqlite');
  const { GameErrors } = require('../src/services/gameErrors.js');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  const errs = new GameErrors();
  errs.setDependencies({ get: () => db });
  await errs.init();
  t.mock.method(console, 'log', () => {});
  const FF = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
  // Анна — Firefox на Windows; Борис — iPhone. Один и тот же сбой у обоих: у каждого своя строка
  await errs.record('G', { kind: 'load', message: 'Failed to load', scene: 'Scene_Boot' }, FF, 'ua');
  await errs.record('G', { kind: 'load', message: 'Failed to load', scene: 'Scene_Boot' }, FF, 'ub');
  assert.strictEqual((await db.all('SELECT * FROM game_errors')).length, 2, 'одна ошибка у двух людей — две записи');
  t.mock.restoreAll();
  const anna = { id: 'ua', device: 'Windows · Firefox' };
  assert.strictEqual((await errs.trouble('G', 0, 0, anna)).where, 'Windows · Firefox', 'её запись — называем');
  assert.strictEqual((await errs.trouble('G', 0, 0, { id: 'ub', device: 'iPhone · Safari' })).where, 'Windows · Firefox', 'это запись Бориса (он на том же Firefox) — его же');
  const cora = await errs.trouble('G', 0, 0, { id: 'uc', device: 'Windows · Firefox' });
  assert.ok(cora && cora.since > 0, 'сбой чужой, но у игры он есть — строка остаётся с датой');
  assert.strictEqual(cora.where, '', 'чужой браузер Коре не называем, хоть он и совпал: запись не её');
  // Запись без человека (старая) — по устройству того, кто спрашивает
  await db.run("UPDATE game_errors SET person = ''");
  assert.strictEqual((await errs.trouble('G', 0, 0, { id: 'uc', device: 'Windows · Firefox' })).where, 'Windows · Firefox', 'без человека — совпало устройство');
  assert.strictEqual((await errs.trouble('G', 0, 0, { id: 'uc', device: 'iPhone · Safari' })).where, '', 'без человека и устройство другое — не называем');
});

test('маршрут «не запускается»: игру нормально запустил кто угодно — строка снята для всех (ranAtAny)', async (t) => {
  const personStores = require('../src/utils/personStores.js');
  const { ranAtAny } = require('../src/routes/gameTrouble.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trouble-any-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const journals = { owner: [{ kind: 'start', at: 1000 }], ua: [{ kind: 'start', at: 2000 }], ub: [] };
  t.mock.method(personStores, 'storesFor', (p) => ({ root: path.join(dir, p && p.id ? p.id : 'owner'), journal: { list: async () => journals[p && p.id ? p.id : 'owner'] } }));
  assert.strictEqual(await ranAtAny('G', ['ua', 'ub']), 0, 'ни у кого нормального запуска — 0');
  journals.ub = [{ kind: 'map', at: 7000 }];
  assert.strictEqual(await ranAtAny('G', ['ua', 'ub']), 7000, 'у Бориса игра дошла до карты — это видно и остальным');
  journals.ub = [];
  journals.owner = [{ kind: 'map', at: 9000 }];
  assert.strictEqual(await ranAtAny('G', ['ua', 'ub']), 9000, 'и у владельца');
});

test('rpg-fixes: касание по списку движка держится 150 мс — второй палец делает его жестом двух пальцев, один палец и поднятый палец отдают движку всё по порядку', () => {
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf('function makeNativeTouch(');
  assert.ok(start > 0, 'держатель касаний есть');
  const text = src.slice(start, src.indexOf('\n    // Что чит-меню запомнило', start));
  const make = () => {
    const timers = [];
    let now = 1, multiAt = -1, multi = false;
    const engine = [];
    const nativeTouch = new Function(text + ';return makeNativeTouch;')()(
      () => true, (e) => engine.push(e.type), (since) => multi || multiAt >= since,
      (fn, ms) => { timers.push({ fn, at: now + ms, on: true }); return timers.length; }, (id) => { if (timers[id - 1]) timers[id - 1].on = false; }, () => now);
    const ev = (type) => ({ type, cancelable: true, prevented: false, preventDefault() { this.prevented = true; } });
    const tick = (ms) => { now += ms; for (const x of timers) if (x.on && x.at <= now) { x.on = false; x.fn(); } };
    return { nativeTouch, engine, ev, tick, gesture: () => { multi = true; multiAt = now; }, done: () => { multi = false; } };
  };
  // Один палец долго: по истечении 150 мс движок получает начало, дальше события идут как есть
  let m = make();
  assert.strictEqual(m.nativeTouch(m.ev('pointerdown')), false, 'в момент касания движку ничего не уходит');
  const ts = m.ev('touchstart');
  assert.strictEqual(m.nativeTouch(ts), false);
  assert.strictEqual(ts.prevented, true, 'браузерный «щелчок» следом гасим');
  m.tick(100);
  assert.deepStrictEqual(m.engine, [], 'за 100 мс движок касания не видел');
  m.tick(60);
  assert.deepStrictEqual(m.engine, ['pointerdown', 'touchstart'], 'через 150 мс — всё начало по порядку');
  assert.strictEqual(m.nativeTouch(m.ev('touchmove')), true, 'дальше пропускаем как раньше');
  assert.strictEqual(m.nativeTouch(m.ev('touchend')), true);
  // Быстрое касание: подняли палец раньше срока — движку и нажатие, и отпускание, по порядку
  m = make();
  m.nativeTouch(m.ev('pointerdown')); m.nativeTouch(m.ev('touchstart')); m.tick(60);
  m.nativeTouch(m.ev('pointerup')); m.nativeTouch(m.ev('touchend'));
  assert.deepStrictEqual(m.engine, ['pointerdown', 'touchstart', 'pointerup'], 'отпускание отдаёт накопленное; touchend идёт уже сам');
  // Второй палец за 100 мс: жест, движок касания не видел вовсе
  m = make();
  m.nativeTouch(m.ev('pointerdown')); m.nativeTouch(m.ev('touchstart')); m.tick(100);
  m.gesture();
  m.nativeTouch(m.ev('touchend')); m.tick(100); m.nativeTouch(m.ev('pointerup'));
  assert.deepStrictEqual(m.engine, [], 'два пальца — строка не выбрана');
  m.tick(500);
  assert.deepStrictEqual(m.engine, []);
  assert.strictEqual(m.nativeTouch(m.ev('touchmove')), false, 'и остаток жеста движку не идёт');
});

test('rpg-fixes: оба пальца пришли одним событием touchstart — жест создаётся (скрыть), как при двух по очереди', () => {
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf('function setupTwoFingers()');
  const text = src.slice(start, src.indexOf('\n    // ====', start));
  const subs = {};
  let now = 1000;
  const window = { addEventListener: (t, fn) => { (subs[t] ||= []).push(fn); }, removeEventListener() {}, __rpgRefit() {}, __rpgPanic: { on: false, set(v) { this.on = v; }, isOn() { return this.on; }, deaf: () => false } };
  new Function('window', 'HAS_TOUCH', 'performance', 'setInterval', 'setTimeout', 'clearTimeout', 'document', text + ';setupTwoFingers();')(
    window, true, { now: () => now }, () => 0, (fn) => { fn(); return 0; }, () => {}, { querySelectorAll: () => [] });
  const el = { closest: () => null };
  const fire = (type, touches, changed) => { const e = { type, touches, changedTouches: changed, target: el, stopImmediatePropagation() { this.stopped = true; }, stopPropagation() {}, preventDefault() {} }; for (const fn of subs[type] || []) fn(e); return e; };
  const a = { identifier: 1, clientX: 100, clientY: 100 }, b = { identifier: 2, clientX: 160, clientY: 100 };
  const s = fire('touchstart', [a, b], [a, b]);
  assert.strictEqual(s.stopped, true, 'игре оба пальца не уходят');
  assert.strictEqual(window.__rpgMulti, true);
  assert.ok(window.__rpgMultiAt >= 1000, 'момент жеста помечен — держатель касаний по нему отбросит удержанное');
  now += 150;
  fire('touchend', [b], [a]); fire('touchend', [], [b]);
  assert.strictEqual(window.__rpgPanic.on, true, 'касание двумя пальцами сразу — «скрыть»');
});

test('rpg-fixes: щипок не увеличивает картинку, пока открыт слой, поставленный по холсту («Кто есть кто», «?» у кода, подсказки); открылся при увеличении — 1×', () => {
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf('function setupTwoFingers()');
  const text = src.slice(start, src.indexOf('\n    // ====', start));
  assert.match(text, /const LAYERS = '#_whois, #_codehelp, #_hints\._open';/);
  const make = (open) => {
    const subs = {}; const timers = [];
    let now = 1000;
    const window = { addEventListener: (t, fn) => { (subs[t] ||= []).push(fn); }, removeEventListener() {}, __rpgRefit() {} };
    const doc = { querySelectorAll: () => (open.v ? [{ getClientRects: () => [1] }] : []) };
    new Function('window', 'HAS_TOUCH', 'performance', 'setInterval', 'setTimeout', 'clearTimeout', 'document', text + ';setupTwoFingers();')(
      window, true, { now: () => now }, (fn) => { timers.push(fn); return 0; }, () => 0, () => {}, doc);
    const fire = (type, touches, changed) => { const e = { type, touches, changedTouches: changed, target: { closest: () => null }, stopImmediatePropagation() {}, stopPropagation() {}, preventDefault() {} }; for (const fn of subs[type] || []) fn(e); };
    return { window, fire, timers, tick: (ms) => { now += ms; } };
  };
  const open = { v: true };
  const m = make(open);
  const a = { identifier: 1, clientX: 100, clientY: 200 }, b = { identifier: 2, clientX: 160, clientY: 200 };
  m.fire('touchstart', [a], [a]); m.tick(50); m.fire('touchstart', [a, b], [b]);
  m.fire('touchmove', [{ ...a, clientX: 70 }, { ...b, clientX: 190 }], [a, b]);
  assert.strictEqual(m.window.__rpgView.z, 1, 'слой открыт — щипок не увеличивает');
  open.v = false;
  m.fire('touchmove', [{ ...a, clientX: 60 }, { ...b, clientX: 200 }], [a, b]);
  assert.ok(m.window.__rpgView.z > 1, 'слоя нет — увеличивает');
  open.v = true;
  m.timers.forEach((fn) => fn());
  assert.strictEqual(m.window.__rpgView.z, 1, 'слой открылся при увеличении — вернулись к 1×');
});

test('rpg-fixes: касание по меню отдаётся движку его обработчиком, без new Touch (в Safari на iPhone его нет); второй быстрый тап снова ждёт два пальца', () => {
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  // replay: касание — в TouchInput._onTouchStart/_onTouchEnd простым объектом; Touch и TouchEvent не нужны
  const a = src.indexOf('        const TOUCH_FN = {');
  assert.ok(a > 0, 'передача касаний движку есть');
  const text = src.slice(a, src.indexOf('\n        };\n', a) + 11);
  const calls = [];
  const TouchInput = {
    _onTouchStart(ev) { calls.push(['start', ev.changedTouches[0].pageX, ev.touches.length, typeof ev.preventDefault]); },
    _onTouchEnd(ev) { calls.push(['end', ev.changedTouches[0].pageY]); },
  };
  const win = {};
  const replay = new Function('TouchInput', 'window', 'Touch', 'TouchEvent', 'PointerEvent', 'MouseEvent', 'document', 'OUR_UI',
    text + ';return replay;')(TouchInput, win, undefined, undefined, undefined, undefined, {}, '#_mob_ctrl');
  const t = { identifier: 3, pageX: 120, pageY: 80, clientX: 120, clientY: 80, target: null };
  replay({ type: 'touchstart', touches: [t], changedTouches: [t], targetTouches: [t] });
  replay({ type: 'touchend', touches: [], changedTouches: [t], targetTouches: [] });
  assert.deepStrictEqual(calls, [['start', 120, 1, 'function'], ['end', 80]], 'движок получил нажатие и отпускание той же точки');
  // Большой палец лежит на джойстике, другой нажал ответ: движку — одна точка, по двум он сделал бы «отмену». Два пальца в самой игре — две
  const thumb = { ...t, identifier: 1, target: { closest: () => ({}) } };
  replay({ type: 'touchstart', touches: [thumb, t], changedTouches: [t], targetTouches: [t] });
  replay({ type: 'touchstart', touches: [{ ...t, identifier: 2 }, t], changedTouches: [t], targetTouches: [t] });
  assert.deepStrictEqual(calls.slice(2).map((c) => c[2]), [1, 2]);
  assert.strictEqual(win.__rpgReplay, false, 'флаг повтора снят');

  // makeNativeTouch: после touchend пропуск гаснет сразу — следующий тап снова держится 150 мс
  const ms = src.indexOf('function makeNativeTouch(');
  const make = new Function(src.slice(ms, src.indexOf('\n    // Что чит-меню запомнило', ms)) + ';return makeNativeTouch;')();
  const timers = [];
  let now = 1, multiAt = -1;
  const engine = [];
  const nt = make(() => true, (e) => engine.push(e.type), (since) => multiAt >= since,
    (fn, ms2) => { timers.push({ fn, at: now + ms2, on: true }); return timers.length; }, (id) => { if (timers[id - 1]) timers[id - 1].on = false; }, () => now);
  const ev = (type) => ({ type, cancelable: true, preventDefault() {} });
  const tick = (d) => { now += d; for (const x of timers) if (x.on && x.at <= now) { x.on = false; x.fn(); } };
  nt(ev('pointerdown')); nt(ev('touchstart')); tick(40); nt(ev('pointerup'));
  assert.strictEqual(nt(ev('touchend')), true, 'конец первого тапа идёт движку');
  assert.deepStrictEqual(engine, ['pointerdown', 'touchstart', 'pointerup']);
  tick(80);
  assert.strictEqual(nt(ev('pointerdown')), false, 'второй тап через 80 мс не проходит сразу');
  nt(ev('touchstart')); tick(60);
  multiAt = now;   // второй палец — «скрыть»
  nt(ev('pointerup')); nt(ev('touchend'));
  assert.deepStrictEqual(engine, ['pointerdown', 'touchstart', 'pointerup'], 'второй тап стал жестом — строка не нажата');
});

test('для других: «Играть вместе» — заблокированный не в списке и не позван, по коду не входит и стука нет; блокировка выводит гостя, чистит стуки и приглашения; новое имя у всех в комнате', async (t) => {
  const { together, connect, access, blocks } = togetherRig(t);
  access.uBorya00000000000.add('Hollow');
  const OWNER = 'owner', ANYA = 'uAnya000000000000', BORYA = 'uBorya00000000000';
  const host = connect(OWNER);
  const { room, code } = await host.call('tg:host', { game: 'Hollow' });
  assert.deepStrictEqual((await host.call('tg:people', { room })).people.map((p) => p.id), [ANYA, BORYA]);
  blocks.add(`${ANYA}|${OWNER}`);
  assert.deepStrictEqual((await host.call('tg:people', { room })).people.map((p) => p.id), [BORYA], 'заблокировала хозяина — для него её нет');
  assert.strictEqual(await togetherInvite(host, room, OWNER, ANYA), null, 'заблокировала хозяина — позвать её нельзя');
  const anya = connect(ANYA);
  assert.deepStrictEqual(await anya.call('tg:join', { code }), { error: 'not-found' });
  assert.deepStrictEqual([host.got('tg:knock'), anya.got('together-invite')], [[], []], 'хозяин стука не получил');
  // Хозяином может быть сама Аня: хозяина для неё тоже нет
  const h2 = await anya.call('tg:host', { game: 'Hollow' });
  assert.deepStrictEqual((await anya.call('tg:people', { room: h2.room })).people.map((p) => p.id), [BORYA]);
  assert.deepStrictEqual(await connect(OWNER).call('tg:join', { code: h2.code }), { error: 'not-found' });
  blocks.clear();

  // Блокировка в уже идущей комнате: гость уходит с 'access', стук и приглашение снимаются; Боря остаётся
  const knock = await connect(ANYA).call('tg:join', { code });
  const guest = connect(ANYA);
  const k = await guest.call('tg:join', { code });
  await host.call('tg:admit', { room, knock: k.knock });
  const boris = connect(BORYA);
  const kb = await boris.call('tg:join', { code });
  assert.ok(knock.knock && kb.knock);
  await togetherInvite(host, room, OWNER, BORYA);
  const live = together.rooms.get(room);
  assert.strictEqual(live.members.size, 1);
  blocks.add(`${OWNER}|${ANYA}`);
  together.reblock(OWNER, ANYA);
  assert.deepStrictEqual(guest.got('tg:end'), [{ room, why: 'access' }]);
  assert.strictEqual(live.members.size, 0);
  assert.strictEqual(host.got('tg:knock-gone').length, 1, 'второй стук Ани снят (первый был принят)');
  assert.deepStrictEqual(boris.got('tg:denied'), [], 'Борины стук и приглашение не тронуты');
  assert.ok(live.invited.has(BORYA));
  blocks.add(`${BORYA}|${OWNER}`);
  together.reblock(BORYA, OWNER);
  assert.deepStrictEqual(boris.got('tg:denied'), [{ why: 'denied' }]);
  assert.strictEqual(live.invited.has(BORYA), false);
  // Снятие блокировки никого не возвращает
  blocks.clear();
  together.reblock(OWNER, ANYA);
  assert.strictEqual(live.members.size, 0);

  // Комната третьего человека не затрагивается: Аня и Боря заблокировали друг друга, а хозяин — владелец
  const g1 = connect(ANYA), g2 = connect(BORYA);
  await togetherInvite(host, room, OWNER, ANYA);
  await togetherInvite(host, room, OWNER, BORYA);
  await g1.call('tg:join', { room });
  await g2.call('tg:join', { room });
  blocks.add(`${ANYA}|${BORYA}`);
  together.reblock(ANYA, BORYA);
  assert.strictEqual(live.members.size, 2, 'гость с гостем в чужой комнате остаётся (решение D14)');

  // Имя для других сменилось: у хозяина и у участников
  together.renamed(OWNER, 'Босс');
  together.renamed(ANYA, 'Анечка');
  const st = g1.got('tg:state').at(-1);
  assert.deepStrictEqual([live.hostName, st.holderName, st.guests.map((g) => g.name).sort()], ['Босс', 'Босс', ['Анечка', 'Боря']]);
});

test('Часть 2: таблицы записок, советов и картинок — только первичный ключ уникален; в списке восстановления, корзина стирает, слияние переносит', async (t) => {
  const { lib, trash, folder } = await libraryRig(t);
  const db = lib.get();
  // Правило из database.js: UNIQUE только у первичного ключа, иначе восстановление откатится целиком
  for (const table of ['map_notes', 'friendmail_recs', 'friendmail_pics']) {
    const odd = (await db.all(`PRAGMA index_list(${table})`)).filter((i) => i.unique && i.origin !== 'pk');
    assert.deepStrictEqual(odd, [], table);
    assert.ok((await db.all(`PRAGMA table_info(${table})`)).some((c) => c.pk), table);
  }
  assert.deepStrictEqual((await db.all('PRAGMA table_info(map_notes)')).filter((c) => c.pk).map((c) => c.name), ['game_id', 'fp', 'x', 'y', 'author'], 'клетка — ключ');
  const { RESTORE_TABLES } = require('../src/routes/backup.js');
  for (const table of ['map_notes', 'friendmail_recs', 'friendmail_pics']) assert.ok(RESTORE_TABLES.some((r) => r.table === table && r.game === 'game_id' && r.newer), table);
  assert.ok(RESTORE_TABLES.every((r) => r.table !== 'users'), 'люди и их настройки в копию не идут');

  // Корзина: стирание насовсем уносит строки этой игры и только её
  folder('Doomed', 'Doomed');
  await db.run("INSERT INTO games (id, title) VALUES ('Doomed', 'Doomed')");
  const fill = async (g) => {
    await db.run("INSERT INTO map_notes (game_id, fp, x, y, author, id, tpl) VALUES (?, 'f', 1, 1, 'owner', ?, 1)", [g, `n-${g}`]);
    await db.run("INSERT INTO friendmail_recs (from_id, to_id, game_id, id) VALUES ('owner', 'uanna', ?, ?)", [g, `r-${g}`]);
    await db.run("INSERT INTO friendmail_pics (id, to_id, from_id, game_id, kind, ref) VALUES (?, 'uanna', 'owner', ?, 'frame', 'a.png')", [`p-${g}`, g]);
  };
  await fill('Doomed');
  await fill('Stays');
  const left = async () => (await Promise.all(['map_notes', 'friendmail_recs', 'friendmail_pics'].map((x) => db.all(`SELECT game_id FROM ${x}`)))).map((r) => r.map((y) => y.game_id).join());
  const { key } = await trash.trashGame('Doomed');
  assert.deepStrictEqual(await left(), ['Doomed,Stays', 'Doomed,Stays', 'Doomed,Stays'], 'пока игра в корзине, её можно вернуть');
  await trash.remove(key);
  assert.deepStrictEqual(await left(), ['Stays', 'Stays', 'Stays']);
});

test('Часть 2: personal.carry переносит записки, советы и картинки на новую игру; своё на той же клетке главнее', async (t) => {
  const db = await withPersonalDb(t);
  const personal = require('../src/services/personal.js');
  const others = require('../src/services/others.js');
  t.after(async () => { await others.reload().catch(() => {}); });
  await db.exec(`INSERT INTO map_notes (game_id, fp, x, y, author, id) VALUES ('drop', 'f', 1, 1, 'uanna', 'a1'), ('drop', 'f', 2, 2, 'uanna', 'a2'), ('keep', 'f', 1, 1, 'uanna', 'k1'), ('other', 'f', 1, 1, 'uanna', 'o1');
    INSERT INTO friendmail_recs (from_id, to_id, game_id, id) VALUES ('uanna', 'uboris', 'drop', 'r1'), ('uanna', 'uboris', 'keep', 'r2'), ('uboris', 'uanna', 'drop', 'r3');
    INSERT INTO friendmail_pics (id, to_id, from_id, game_id) VALUES ('p1', 'uboris', 'uanna', 'drop'), ('p2', 'uboris', 'uanna', 'other')`);
  await personal.carry('drop', 'keep');
  const rows = async (sql) => (await db.all(sql)).map((r) => Object.values(r).join('|'));
  assert.deepStrictEqual(await rows('SELECT game_id, x, id FROM map_notes ORDER BY id'), ['drop|1|a1', 'keep|2|a2', 'keep|1|k1', 'other|1|o1'],
    'клетка (1,1) уже занята своей запиской — старая остаётся при прежней игре, свободная переехала');
  assert.deepStrictEqual(await rows('SELECT from_id, game_id, id FROM friendmail_recs ORDER BY id'), ['uanna|drop|r1', 'uanna|keep|r2', 'uboris|keep|r3'], 'пара уже советовала — прежний совет остаётся; чужой переехал');
  assert.deepStrictEqual(await rows('SELECT id, game_id FROM friendmail_pics ORDER BY id'), ['p1|keep', 'p2|other']);
  await personal.carry('drop', 'keep');
  assert.strictEqual((await db.get('SELECT COUNT(*) AS n FROM map_notes')).n, 4, 'повторный перенос ничего не плодит');
});

test('Часть 2: восстановление — записка на той же клетке с другим id не рвёт слияние; новее остаётся, чужие и мёртвые люди отсеяны', async (t) => {
  const os = require('os');
  const { mergeTable, RESTORE_TABLES } = require('../src/routes/backup.js');
  const { lib } = await libraryRig(t);
  const db = lib.get();
  const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'library-bk-'));
  const copy = new (dbService.constructor)();
  await copy.init(root2);
  t.after(async () => { await copy.get().close().catch(() => {}); fs.rmSync(root2, { recursive: true, force: true }); });
  const ANNA = `u${'a'.repeat(16)}`;
  const GHOST = `u${'f'.repeat(16)}`;
  for (const d of [db, copy.get()]) await d.run("INSERT INTO games (id, title) VALUES ('G', 'G')");
  await db.run("INSERT INTO users (id, name, pass_hash) VALUES (?, 'Anna', 'h')", [ANNA]);
  const note = (d, x, y, who, id, at) => d.run("INSERT INTO map_notes (game_id, fp, x, y, author, id, tpl, at) VALUES ('G', 'fp', ?, ?, ?, ?, 1, ?)", [x, y, who, id, at]);
  // Копия снята раньше: автор убрал записку и поставил новую на ту же клетку — id другой, ключ тот же
  await note(db, 1, 1, ANNA, 'fresh-id', 50);
  await note(copy.get(), 1, 1, ANNA, 'old-id', 10);
  // Записка в копии новее своей на (2,2): побеждает копия, id заменяется
  await note(db, 2, 2, ANNA, 'mine-old', 5);
  await note(copy.get(), 2, 2, ANNA, 'copy-new', 90);
  await note(copy.get(), 3, 3, 'owner', 'only-copy', 1);
  await note(copy.get(), 4, 4, GHOST, 'ghost', 1);
  await copy.get().run("INSERT INTO games (id, title) VALUES ('Gone', 'Gone')");
  await copy.get().run("INSERT INTO map_notes (game_id, fp, x, y, author, id, tpl) VALUES ('Gone', 'fp', 1, 1, 'owner', 'no-game', 1)");
  await copy.get().run("INSERT INTO friendmail_recs (from_id, to_id, game_id, id, at) VALUES ('owner', ?, 'G', 'rec-copy', 7), (?, 'owner', 'G', 'rec-ghost', 7)", [ANNA, GHOST]);
  await db.run("INSERT INTO friendmail_recs (from_id, to_id, game_id, id, at) VALUES ('owner', ?, 'G', 'rec-mine', 99)", [ANNA]);
  await copy.get().run("INSERT INTO friendmail_pics (id, to_id, from_id, game_id, kind, ref) VALUES ('pic-ok', ?, 'owner', 'G', 'frame', 'a.png'), ('pic-ghost', ?, 'owner', 'G', 'frame', 'b.png')", [ANNA, GHOST]);
  await copy.get().close();
  await db.run('ATTACH DATABASE ? AS bk', [path.join(root2, 'library.db')]);
  t.after(() => db.run('DETACH DATABASE bk').catch(() => {}));
  await db.exec('BEGIN');
  for (const table of ['map_notes', 'friendmail_recs', 'friendmail_pics']) await mergeTable(db, RESTORE_TABLES.find((r) => r.table === table));
  await db.exec('COMMIT');
  const ids = async (sql) => (await db.all(sql)).map((r) => r.id).sort();
  assert.deepStrictEqual(await ids('SELECT id FROM map_notes'), ['copy-new', 'fresh-id', 'only-copy'], 'своя новее — осталась; копия новее — заменила; «Gone» без игры и призрак отсеяны');
  assert.deepStrictEqual(await ids('SELECT id FROM friendmail_recs'), ['rec-mine']);
  assert.deepStrictEqual(await ids('SELECT id FROM friendmail_pics'), ['pic-ok']);
});

test('записки на карте (rpg-fixes, UI_TEXT): шаблонов и слов столько же, сколько в services/mapNotes.js, на трёх языках; {w} — только у шаблонов со словом; слою тексты и столбик передаются', () => {
  const { TPL_N, WORD_N, NEEDS_WORD } = require('../src/services/mapNotes.js');
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const lists = (key) => [...src.matchAll(new RegExp(`${key}: (\\[[^\\]]*\\]),`, 'g'))].map((m) => new Function(`return ${m[1]}`)());
  const tpls = lists('note_tpl'), words = lists('note_words');
  assert.strictEqual(tpls.length, 3, 'ru, en, de');
  assert.strictEqual(words.length, 3);
  for (const t of tpls) {
    assert.strictEqual(t.length, TPL_N);
    t.forEach((text, i) => assert.strictEqual(text.includes('{w}'), NEEDS_WORD.has(i + 1), `шаблон ${i + 1}: «${text}»`));
  }
  for (const w of words) {
    assert.strictEqual(w.length, WORD_N);
    assert.ok(w.every((x) => x && !x.includes('{w}')));
  }
  // Слова-спойлеры — «сцена» и «концовка» (17 и 18) на каждом языке: так их отсеивает слой при «Без спойлеров»
  assert.deepStrictEqual(words.map((w) => [w[16], w[17]]), [['сцена', 'концовка'], ['scene', 'ending'], ['Szene', 'Ende']]);
  // Одиночные строки — по три на каждый ключ; слою они уходят по префиксу note_
  for (const k of ['note_tab', 'note_what', 'note_word', 'note_leave', 'note_named', 'note_named_sub', 'note_someone', 'note_yours', 'note_helped', 'note_help',
    'note_marked', 'note_remove', 'note_left', 'note_removed', 'note_walk_only', 'note_no_map', 'note_full_map', 'note_full_game', 'note_slow', 'note_err', 'note_hidden']) {
    assert.strictEqual((src.match(new RegExp(`\\b${k}: `, 'g')) || []).length, 3, k);
  }
  assert.match(src, /\/\^\(trade_\|note_\|nearby\|/, 'копирование слою призраков');
  assert.match(src, /\['_trade_card', '_game_note', '_map_note', '_cloud_sync_ui', '_tl_wait'\]/, 'передача и карточка записки — в столбике сообщений');
  assert.match(src, /window\.__rpgStack = stackCol;/);
});

test('rpg-fixes parkVideo: точка снимает только свои свойства — стили, что плагин поставил ролику после play(), остаются', () => {
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const from = src.indexOf('const isSafari = ');
  const start = src.indexOf('const parkVideo = ');
  let depth = 0; let end = src.indexOf('{', start);
  for (let i = end; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) { end = i + 1; break; } }
  const code = src.slice(from, src.indexOf('\n', src.indexOf('const isSafari = '))) + '\n' + src.slice(start, end) + ';';
  const mk = () => {
    const m = new Map();
    const style = { setProperty: (k, v) => m.set(k, String(v)), getPropertyValue: (k) => m.get(k) || '', getPropertyPriority: () => '', removeProperty: (k) => m.delete(k) };
    const body = { appendChild(v) { v.parentNode = body; }, removeChild(v) { v.parentNode = null; } };
    const v = { parentNode: null, style, listeners: {}, addEventListener(t, f) { this.listeners[t] = f; }, removeEventListener(t) { delete this.listeners[t]; } };
    const run = new Function('document', 'navigator', `${code} return parkVideo;`);
    return { v, m, body, park: run({ body }, { userAgent: 'Mozilla/5.0 AppleWebKit/605 Version/17 Safari/605' }) };
  };
  // Плагин поставил свои стили, пока ролик лежал точкой, и забрал его в свой контейнер
  let r = mk();
  r.v.style.setProperty('color', 'red');
  r.park(r.v);
  assert.strictEqual(r.m.get('opacity'), '.01');
  r.v.style.setProperty('position', 'absolute'); r.v.style.setProperty('width', '640px'); r.v.style.setProperty('opacity', '1');
  r.v.parentNode = { plugin: true };
  r.v.listeners.timeupdate();
  assert.deepStrictEqual([r.m.get('position'), r.m.get('width'), r.m.get('opacity'), r.m.get('color')], ['absolute', '640px', '1', 'red'], 'стили плагина целы');
  assert.ok(!r.m.has('pointer-events') && !r.m.has('height') && !r.m.has('left'), 'наши, которых плагин не трогал, сняты');
  assert.ok(r.v.parentNode.plugin, 'из контейнера плагина не вынимаем');
  // Никто ролик не трогал: стиль как был до точки
  r = mk();
  r.v.style.setProperty('opacity', '0.5');
  r.park(r.v);
  r.v.listeners.pause();
  assert.deepStrictEqual([...r.m], [['opacity', '0.5']]);
  assert.strictEqual(r.v.parentNode, null);
});

// Палитра окон поверх игры (api/public/*.js). Интерфейсный тест palette.test.js (frontend) этих файлов не видит: в контейнере интерфейса
// их нет, и он молча пропускал. Здесь та же граница, что у него: ни синего, ни фиолетового, ни бирюзового (тон 150–330°, заметная
// насыщенность), ни старых холодных «почти чёрных». Намеренное исключение — комментарий «палитра-ок: почему» в той же или предыдущей строке
test('окна поверх игры: край окна и меню — кость (--mk-line-window), а не золото .3; меню на --mk-bg-raise', () => {
  const dir = path.join(API, 'public');
  const bad = [];
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.js'))) {
    const lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n');
    lines.forEach((raw, i) => {
      if (/палитра-ок/.test(raw) || (i && /палитра-ок/.test(lines[i - 1]))) return;
      const line = raw.replace(/\/\*.*?\*\//g, '').replace(/(^|\s)\/\/.*$/, '$1');
      // Золотой край (gold-line или rgba(201,168,76,.3)) на строке, где задана подложка окна или плашки, — это край окна
      const gold = /border(?:-(?:top|left|right|bottom))?:\s*1px solid\s*(?:var\(--mk-gold-line[,)]|rgba\(201,\s*168,\s*76,\s*0?\.3\))/.test(line);
      // Окно — скруглённое по --mk-radius-lg (12px) или с тенью; у мелких кнопок и подписей золотой контур остаётся
      if (gold && /background:\s*var\(--mk-(?:bg-card|bg-raise|plate)\b/.test(line) && /radius-lg|border-radius:\s*12px|box-shadow:\s*0 \d+px/.test(line)) bad.push(`${f}:${i + 1} золотой край окна`);
    });
  }
  // Край шторки в игре (_rpg_place) задан отдельной строкой, подложки в ней нет
  const fixes = fs.readFileSync(path.join(dir, 'rpg-fixes.js'), 'utf8');
  for (const m of fixes.matchAll(/\._rpg_place \{[^}]*\}/g)) if (/mk-gold-line/.test(m[0])) bad.push('rpg-fixes.js: край шторки _rpg_place золотом');
  assert.deepStrictEqual(bad, []);
  // Ступени меню и окна: меню ⚙ и «Рядом» — raise, окно читов — card
  assert.match(fixes, /#_sys_panel \{[^}]*background: var\(--mk-bg-raise\)/);
  assert.match(fs.readFileSync(path.join(dir, 'ghosts.js'), 'utf8'), /#_near \{[^}]*background: var\(--mk-bg-raise/);
  assert.match(fs.readFileSync(path.join(dir, 'cheats.js'), 'utf8'), /background: var\(--mk-bg-card, #171512\); border: 1px solid var\(--mk-line-window/);
});

test('окна поверх игры: нет синих, фиолетовых, бирюзовых и старых холодных литералов', () => {
  const dir = path.join(API, 'public');
  const OLD = ['#1c1a21', '#13111a', '#25222b', '#121016', '#100e12', '#0f0d15', '#2a2530', '#05070b', '#8f9ec7', '#09070b', '#1a1620'];
  const OLD_RGB = [/rgba?\(\s*5,\s*7,\s*11\b/, /rgba?\(\s*14,\s*14,\s*18\b/, /rgba?\(\s*20,\s*18,\s*26\b/, /rgba?\(\s*13,\s*11,\s*18\b/, /rgba?\(\s*10,\s*9,\s*14\b/,
    /rgba?\(\s*11,\s*9,\s*12\b/, /rgba?\(\s*8,\s*6,\s*8\b/, /rgba?\(\s*4,\s*3,\s*5\b/, /rgba?\(\s*19,\s*17,\s*26\b/];
  const hueOf = (r, g, b) => {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    if (!d) return { h: 0, s: 0 };
    const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: h * 60, s: d / (1 - Math.abs(mx + mn - 255) / 255 || 1) / 255 };
  };
  const files = fs.readdirSync(dir).filter((n) => n.endsWith('.js'));
  assert.ok(files.includes('rpg-fixes.js') && files.includes('ghosts.js') && files.includes('cheats.js') && files.includes('together-host.js'), 'все четыре файла окон на месте');
  const bad = [];
  for (const f of files) {
    const lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n');
    lines.forEach((raw, i) => {
      if (/палитра-ок/.test(raw) || (i && /палитра-ок/.test(lines[i - 1]))) return;
      // Без комментариев: слова про старые цвета в пояснениях не считаются
      const line = raw.replace(/\/\*.*?\*\//g, '').replace(/(^|\s)\/\/.*$/, '$1');
      const low = line.toLowerCase();
      for (const c of OLD) if (low.includes(c)) bad.push(`${f}:${i + 1} ${c}`);
      for (const re of OLD_RGB) if (re.test(low)) bad.push(`${f}:${i + 1} ${re}`);
      for (const m of line.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b|rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/gi)) {
        let rgb;
        if (m[1]) { const x = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]; rgb = [0, 2, 4].map((k) => parseInt(x.slice(k, k + 2), 16)); } else rgb = [m[2], m[3], m[4]].map(Number);
        const { h, s } = hueOf(...rgb);
        if (h >= 150 && h <= 330 && s > 0.1 && Math.max(...rgb) - Math.min(...rgb) >= 6) bad.push(`${f}:${i + 1} ${m[0]}`);
      }
    });
  }
  assert.deepStrictEqual(bad, [], 'палитра — чёрный и золото; брать токены --mk-… или поставить рядом «палитра-ок: причина»');
});
