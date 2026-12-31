// Распознавание картинок тут не нужно: его фоновая пересборка звала бы подменённый разбор из соседнего теста
process.env.GALLERY_VISION = '0';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { GalleryService } = require('./gallery.js');
const scenes = require('./galleryScenes.js');

// Сцены, которые игра показывает, а «Сцены» теряли: та же анимация у нескольких событий, CG в копиях одного события, разговор в ветке
// «Если … иначе». Возвращаем их гостями того же альбома, и только если в них от десяти своих реплик. Игра во временной папке
const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
const show = (n, name, indent = 0, op = 255) => c(231, [n, name, 0, 0, 0, 0, 100, 100, op, 0], indent);
const erase = (n, indent = 0) => c(235, [n], indent);
const wait = (n) => c(230, [n]);
const line = (s, indent = 0) => [c(101, ['', 0, 0, 2], indent), c(401, [s], indent)];
const say = (who, n, indent = 0) => Array.from({ length: n }, (_, i) => line(`${who}: реплика номер ${i + 1}`, indent)).flat();
// Раскадровка «Показать картинку» + «Ждать», под последним кадром — реплики
const film = (p, ...rest) => [...[1, 2, 3, 4].flatMap((i) => [show(1, `${p}_${i}`), wait(5)]), ...rest];

// events: [название, список команд] → общие события по порядку; pics — файлы: имя → [ширина, высота]; dull — картинки, про которые
// распознавание ответило «не сцена»; pages — страницы одного события на карте 1: [условия, список команд]
async function build(t, events, pics, dull = [], pages = []) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-guests-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures', 'data', 'js']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = (w, h) => { const b = Buffer.alloc(200000); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b[24] = 8; b[25] = 2; b.write('IDAT', 37, 'latin1'); b.writeUInt32BE(++uniq, 199996); return b; };
  for (const [n, [w, h]] of Object.entries(pics)) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png(w, h));
  await fsp.writeFile(path.join(game, 'js', 'plugins.js'), 'var $plugins = [];\n');
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), JSON.stringify([null, ...(pages.length ? [{ id: 1, name: 'Карта', order: 1, parentId: 0 }] : [])]));
  const none = { switch1Valid: false, switch1Id: 1, switch2Valid: false, switch2Id: 1, variableValid: false, variableId: 1, variableValue: 0, selfSwitchValid: false, selfSwitchCh: 'A' };
  if (pages.length) await fsp.writeFile(path.join(game, 'data', 'Map001.json'), JSON.stringify({ width: 20, height: 15, tilesetId: 1, data: [], events: [null, { id: 1, name: 'Встреча', x: 1, y: 1, pages: pages.map(([cond, list]) => ({ conditions: { ...none, ...cond }, trigger: 0, image: {}, moveRoute: { list: [] }, list: [...list, c(0)] })) }] }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, ...events.map(([name, list], i) => ({ id: i + 1, name, trigger: 0, switchId: 1, list: [...list, c(0)] }))]));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  if (dull.length) svc.visionRead = async () => Object.fromEntries(dull.map((n) => [svc.visionKey(`img/pictures/${n}.png`, 200000), 0]));
  const log = t.mock.method(console, 'log', () => {});
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  const said = log.mock.calls.map((x) => x.arguments.join(' '));
  log.mock.restore();
  // Все сцены игры: [альбом, название, первая реплика, сколько реплик]
  const rows = [];
  const all = [];
  for (const a of index.albums) {
    if (!a.script) continue;
    for (let n = 0; n < (a.scenes ? a.scenes.length : 1); n++) {
      const list = (await svc.scene('G', a.key, null, a.scenes ? { n } : null)).steps;
      const steps = list.filter((x) => x.k === 'say');
      all.push(list);
      rows.push([a.kind, a.scenes ? a.scenes[n].t : null, steps[0].text.split(':')[0], steps.length]);
    }
  }
  return { index, rows, said, steps: all, of: (who) => rows.filter((r) => r[2] === who) };
}
// Кто говорит в сцене, по порядку
const speakers = (steps) => [...new Set(steps.filter((x) => x.k === 'say').map((x) => x.text.split(':')[0]))];
const full = (...names) => Object.fromEntries(names.map((n) => [n, [816, 624]]));
const four = (p) => [1, 2, 3, 4].map((i) => `${p}_${i}`);
const iff = (p, yes, no) => [c(111, p), ...yes, c(0, [], 1), c(411), ...no, c(0, [], 1), c(412)];
const choice = (names, bodies) => [c(102, [names, -1, 0, 2, 0]), ...bodies.flatMap((b, k) => [c(402, [k, names[k]]), ...b, c(0, [], 1)]), c(404)];

test('та же анимация у нескольких событий: каждая сцена со своим разговором — в списке сцен её альбома', async (t) => {
  const { index, rows, of } = await build(t, [
    ['Первая', film('run', ...say('а', 12))],
    ['Вторая', film('run', ...say('б', 12))],
    ['Третья', film('run', ...say('в', 10))],
    ['Копия', film('run', ...say('б', 12))],
    ['Короткая', film('run', ...say('г', 9))],
    ['Длинная', film('run', ...say('м', 60))],
    // Почти весь разговор прежний, а свои двенадцать реплик — в хвосте: та же сцена ещё раз
    ['Длинная с хвостом', film('run', ...say('м', 60), ...say('н', 12))],
    // Картинка анимации осталась под разговором со стоячей фигурой: в игре на неё не смотрят
    ['Разговор', film('run', show(5, 'tachie_1'), ...say('д', 12))],
    // После анимации — разговор под картинками во весь экран, которые распознавание сценой не считает (лицо говорящего): сцена — три реплики
    ['Лица', film('run', ...say('п', 3), show(1, 'mood_1'), ...say('р', 6), show(1, 'mood_2'), ...say('с', 6))],
  ], { ...full(...four('run'), 'mood_1', 'mood_2'), tachie_1: [300, 600] }, ['mood_1', 'mood_2']);
  const film0 = index.albums.filter((a) => a.anim);
  assert.equal(film0.length, 1, 'альбом анимации один, ключ прежний');
  assert.deepEqual(rows.filter((r) => r[0] === film0[0].kind), [['animation', 'Первая', 'а', 12], ['animation', 'Вторая', 'б', 12], ['animation', 'Третья', 'в', 10], ['animation', 'Длинная', 'м', 60]]);
  for (const who of ['г', 'д', 'п']) assert.deepEqual(of(who).filter((r) => r[0] !== 'dialogue'), [], who);
});

test('CG показывают больше трёх событий, но это копии одной сцены: сцена есть и одна; разные разговоры у общей картинки — не сцены', async (t) => {
  const story = [show(1, 'big_1'), ...say('а', 6), show(1, 'big_2'), ...say('б', 6), erase(1)];
  const { rows, of } = await build(t, [
    ...['Сцена', 'Сцена', 'Сцена', 'Сцена', 'Сцена'].map((n) => [n, story]),
    // Одна картинка на весь экран — место, где говорят пять разных событий
    ...['е', 'ж', 'з', 'и', 'к'].map((who) => [`Место ${who}`, [show(1, 'place_1'), ...say(who, 12), show(1, 'place_2'), ...say(who, 3), erase(1)]]),
    // Полупрозрачная поверх карты — не картинка сцены
    ...['Туман', 'Туман', 'Туман', 'Туман', 'Туман'].map((n) => [n, [show(1, 'haze_1', 0, 120), ...say('л', 6), show(1, 'haze_2', 0, 120), ...say('л', 12), erase(1)]]),
  ], full('big_1', 'big_2', 'place_1', 'place_2', 'haze_1', 'haze_2'));
  assert.deepEqual(of('а').map((r) => [r[0], r[3]]), [['cg', 12]], JSON.stringify(rows));
  for (const who of ['е', 'ж', 'з', 'и', 'к', 'л']) assert.deepEqual(of(who).filter((r) => r[0] !== 'dialogue'), [], who);
});

test('разговор в «иначе»: от десяти своих реплик — вторая сцена того же альбома; меньше — прежняя одна', async (t) => {
  const either = (p, yes, no) => [show(1, `${p}_1`), ...say(`${p}-до`, 2), c(111, [0, 50, 0]), show(1, `${p}_2`, 1), ...say(`${p}-да`, yes, 1), c(0, [], 1), c(411), show(1, `${p}_3`, 1), ...say(`${p}-нет`, no, 1), c(0, [], 1), c(412), erase(1)];
  const { of } = await build(t, [['Встреча', either('meet', 12, 11)], ['Прощание', either('part', 12, 9)]], full('meet_1', 'meet_2', 'meet_3', 'part_1', 'part_2', 'part_3'));
  assert.deepEqual(of('meet-до').map((r) => [r[0], r[3]]), [['cg', 14], ['cg', 13]]);
  assert.deepEqual(of('part-до').map((r) => [r[0], r[3]]), [['cg', 14]], 'девять своих реплик — не вторая сцена');
});

test('сцена, которую разобрали без веток выбора, получает их вместе с местом: главный путь прежний', async (t) => {
  const ask = [c(102, [['Да', 'Нет'], 1, 0, 2, 0]), c(402, [0, 'Да']), ...say('а-да', 3, 1), c(0, [], 1), c(402, [1, 'Нет']), ...say('а-нет', 4, 1), c(0, [], 1), c(404)];
  const story = [show(1, 'big_1'), ...say('а', 6), show(1, 'big_2'), ...say('б', 6), ...ask, erase(1)];
  const { rows, steps } = await build(t, ['Сцена', 'Сцена', 'Сцена', 'Сцена', 'Сцена'].map((n) => [n, story]), full('big_1', 'big_2'));
  assert.deepEqual(rows.map((r) => r[3]), [15], 'главный путь — разговор и «Да»');
  // Ветки: null — сразу главный путь («Да»), «Нет» — свои четыре реплики
  assert.deepEqual((steps[0].find((x) => x.k === 'choice').b || []).map((b) => b && b.filter((x) => x.k === 'say').length), [null, 4]);
});

// «Другой ход сцены» — ход, который в игре бывает: он начинается с условий самой страницы, а о чём разбор не знает, то неизвестно и ему
test('другой ход сцены не показывает того, чего в игре не бывает: условия страницы выполнены, посчитанное и записанное раньше — в силе', async (t) => {
  // Реплик в «иначе» хватает на сцену, но условие «Если» в этом месте всегда верно
  const never = (cond, ...before) => [show(1, 'a_1'), ...say('общее', 2), ...before, ...iff(cond, [show(1, 'a_2', 1), ...say('да', 12, 1)], [show(1, 'a_3', 1), ...say('нет', 12, 1)]), erase(1)];
  const pics = full('a_1', 'a_2', 'a_3');
  const page = (cond, list) => build(t, [], pics, [], [[{}, [c(0)]], [cond, list]]);
  const event = (list, ...more) => build(t, [['Встреча', list], ...more], pics);
  const cases = {
    'страница по переключателю': page({ switch1Valid: true, switch1Id: 7 }, never([0, 7, 0])),
    'страница по переменной': page({ variableValid: true, variableId: 5, variableValue: 3 }, never([1, 5, 0, 1, 1])),
    'страница по самопереключателю': page({ selfSwitchValid: true, selfSwitchCh: 'B' }, never([2, 'B', 0])),
    'счётчик, который сцена прибавила': event(never([1, 5, 0, 1, 1], c(122, [5, 5, 1, 0, 1]))),
    'переменная из данных игры': event(never([1, 5, 0, 1, 1], c(122, [5, 5, 0, 3, 7, 2, 0]))),
    'переменная из скрипта, которого мы не посчитали': event(never([1, 5, 0, 1, 1], c(122, [5, 5, 0, 4, '$gameParty.steps() + 1']))),
    // Цепочка общих событий глубже, чем разбор открывает: что она включила переключатель, он знает, а чем кончилось — нет
    'переключатель, который скрипт записал в обход setValue': event(never([0, 7, 0], c(355, ['$gameSwitches._data[7] = true']))),
    'самопереключатель из скрипта': event(never([2, 'A', 0], c(355, ["$gameSelfSwitches.setValue([this._mapId, this._eventId, 'A'], true)"]))),
    // Бросок от 1 до 3 нуля не даёт
    'бросок': event(never([1, 5, 0, 1, 1], c(122, [5, 5, 0, 2, 1, 3]))),
    'бросок прибавили к числу': event(never([1, 5, 0, 1, 1], c(122, [5, 5, 0, 0, 3]), c(122, [5, 5, 1, 2, 1, 3]))),
    'переключатель из события, которое не открыли': event(never([0, 7, 0], c(117, [2])), ...[3, 4, 5].map((n) => ['Дальше', [c(117, [n])]]), ['Счёт', [c(121, [7, 7, 0])]]),
  };
  for (const [name, one] of Object.entries(cases)) assert.deepEqual((await one).rows.map((r) => [r[0], r[2], r[3]]), [['cg', 'общее', 14]], name);
  // А что в игре бывает — остаётся: другой переключатель у той же страницы, число, которое вводит игрок
  const real = await page({ switch1Valid: true, switch1Id: 7 }, never([0, 8, 0]));
  assert.deepEqual(real.rows.map((r) => r[3]), [14, 14]);
  assert.deepEqual((await event(never([1, 5, 0, 3, 0], c(103, [5, 1])))).rows.map((r) => r[3]), [14, 14]);
  // Из цепочки «выпало 1, 2, 3, иначе» второй ход — выпавшее число, а не «иначе»
  const deeper = (list) => list.map((x) => ({ ...x, indent: x.indent + 1 }));
  const rolled = [[1, 'один'], [2, 'два'], [3, 'три']].reduceRight((rest, [n, who]) => iff([1, 5, 0, n, 0], [show(1, 'a_2', 1), ...say(who, 12, 1)], deeper(rest)), [show(1, 'a_3'), ...say('никогда', 12)]);
  const chain = await event([show(1, 'a_1'), ...say('общее', 2), c(122, [5, 5, 0, 2, 1, 3]), ...rolled, erase(1)]);
  assert.deepEqual(chain.steps.map(speakers), [['общее', 'один'], ['общее', 'три']]);
});

test('другой ход сцены остаётся своим: главный не встаёт на его место ни из-за пустого выбора в начале, ни когда запас веток кончился', async (t) => {
  const asks = (who, n, d = 0) => choice(Array.from({ length: n }, (_, k) => `Ответ ${k}`), Array.from({ length: n }, (_, k) => say(`${who}-${k}`, 3, 1))).map((x) => ({ ...x, indent: x.indent + d }));
  // Оба ответа ничего не делают: у другого хода выбор остаётся без веток, а у главного дальше есть и настоящий
  const { steps, index } = await build(t, [['Встреча', [show(1, 'a_1'), ...say('общее', 2), ...choice(['Дальше', 'Подождать'], [[], []]),
    ...iff([0, 50, 0], [show(1, 'a_2', 1), ...say('было', 12, 1), ...asks('было', 2, 1)], [show(1, 'a_3', 1), ...say('впервые', 12, 1)]), erase(1)]]], full('a_1', 'a_2', 'a_3'));
  assert.deepEqual(steps.map(speakers), [['общее', 'было', 'было-0'], ['общее', 'впервые']]);
  // «Путь» помнит событие, а не ход: другому ходу его не пишем, иначе «Без спойлеров» открыл бы невиденный разговор вместе с виденным
  assert.deepEqual(index.albums.find((x) => x.scenes).scenes.map((s) => s.ev), [undefined, undefined]);
  const { analyze } = scenes;
  t.mock.method(scenes, 'analyze', (...args) => { args[8] = { ...args[8], gameRoutes: 7 }; return analyze(...args); });
  const either = (who) => [show(1, `${who}_1`), ...say(who, 2), ...asks(who, 3), ...iff([0, 50, 0], [show(1, `${who}_2`, 1), ...say(`${who}-было`, 12, 1)], [show(1, `${who}_3`, 1), ...say(`${who}-впервые`, 12, 1), ...asks(`${who}-и`, 5, 1)]), erase(1)];
  const tight = await build(t, ['б', 'в', 'г'].map((who) => [`Сцена ${who}`, either(who)]), full(...['б', 'в', 'г'].flatMap((x) => [1, 2, 3].map((k) => `${x}_${k}`))));
  assert.deepEqual(tight.steps.map((s) => speakers(s).some((x) => x.endsWith('-впервые'))), [false, true, false, true, false, true]);
});

test('битые данные и сбой одной сцены не уносят остальные', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const plain = (who) => [show(1, `${who}_1`), ...say(who, 12), show(1, `${who}_2`), ...say(who, 3), erase(1)];
  // Общее событие, которое зовёт сцена, — без списка команд
  const { writeFile } = fsp;
  for (const list of [{}, 'x']) {
    const spoil = t.mock.method(fsp, 'writeFile', (f, d, ...rest) => {
      if (String(f).endsWith('CommonEvents.json')) { const all = JSON.parse(d); all[3].list = list; d = JSON.stringify(all); }
      return writeFile.call(fsp, f, d, ...rest);
    });
    const { rows } = await build(t, [['Первая', [...plain('а'), c(117, [3])]], ['Вторая', plain('б')], ['Пустая', []]], full('а_1', 'а_2', 'б_1', 'б_2'));
    spoil.mock.restore();
    assert.deepEqual(rows.map((r) => [r[2], r[3]]), [['а', 15], ['б', 15]], JSON.stringify(list));
  }
  // Один шаг второго хода сцены «в» не разобрать: нет только его, у остальных сцен и ветки выбора на месте
  const either = (who) => [show(1, `${who}_1`), ...say(who, 2), ...choice(['Да', 'Нет'], ['да', 'нет'].map((x) => say(`${who}-${x}`, 6, 1))),
    ...iff([0, 50, 0], [show(1, `${who}_2`, 1), ...say(`${who}-было`, 12, 1)], [show(1, `${who}_3`, 1), ...say(`${who}-впервые`, 12, 1)]), erase(1)];
  const { analyze } = scenes;
  t.mock.method(scenes, 'analyze', (...args) => {
    const res = analyze(...args);
    const { dress } = res;
    res.dress = (id, base, values, ...rest) => { const s = dress(id, base, values, ...rest); if (id === 'ce2' && values === scenes.FRESH && s) s.push({ k: 'anim', d: [1] }); return s; };
    return res;
  });
  const { rows, steps, index } = await build(t, ['б', 'в', 'г'].map((who) => [`Сцена ${who}`, either(who)]), full(...['б', 'в', 'г'].flatMap((x) => [1, 2, 3].map((k) => `${x}_${k}`))));
  assert.deepEqual(rows.map((r) => r[2]), ['б', 'б', 'в', 'г', 'г']);
  assert.deepEqual(steps.map((s) => s.filter((x) => x.k === 'choice').map((x) => (x.b || []).filter(Boolean).length)), [[1], [1], [1], [1], [1]]);
  assert.match(String(index.health.fails), /поздняя сцена/, 'сборка неполная — повторит');
  assert.ok(warn.mock.calls.some((x) => /«Сцена в \(2\)» не разобралась/.test(x.arguments.join(' '))));
});

test('другой ход сцены: ветки выбора считаем только у сцены, которая подошла, и запас веток у таких сцен общий', async (t) => {
  const asks = (who) => choice(['Да', 'Нет', 'Уйти'], ['да', 'нет', 'уйти'].map((x) => say(`${who}-${x}`, 6, 1)));
  const plain = (who) => [show(1, `${who}_1`), ...say(who, 3), show(1, `${who}_2`), ...asks(who), erase(1)];
  const either = (who) => [show(1, `${who}_1`), ...say(who, 2), ...asks(who), ...iff([0, 50, 0], [show(1, `${who}_2`, 1), ...say(`${who}-было`, 12, 1)], [show(1, `${who}_3`, 1), ...say(`${who}-впервые`, 12, 1)]), erase(1)];
  const list = [['Без «Если»', plain('а')], ['Первая', either('б')], ['Вторая', either('в')]];
  const pics = full('а_1', 'а_2', ...['б', 'в'].flatMap((x) => [1, 2, 3].map((k) => `${x}_${k}`)));
  const { analyze } = scenes;
  const calls = [];
  let opts = {};
  t.mock.method(scenes, 'analyze', (...args) => {
    args[8] = { ...args[8], ...opts };
    const res = analyze(...args);
    const { dress } = res;
    res.dress = (id, base, ...rest) => { calls.push([id, base.some((x) => x.routes)]); return dress(id, base, ...rest); };
    return res;
  });
  const branches = (r) => r.steps.map((steps) => steps.filter((x) => x.k === 'choice').map((x) => (x.b || []).filter(Boolean).length));
  const free = await build(t, list, pics);
  assert.deepEqual(free.rows.map((r) => r[2]), ['а', 'б', 'б', 'в', 'в'], JSON.stringify(free.rows));
  assert.deepEqual(calls.filter(([id]) => id === 'ce1'), [['ce1', false]], 'свой разговор прежний — веток второй раз не считаем');
  assert.deepEqual(branches(free), [[2], [2], [2], [2], [2]]);
  // Запаса хватает основному разбору (по две ветки на сцену) и одной сцене второго хода: у следующей выбор остаётся без веток, сцена — на месте
  opts = { gameRoutes: 3 };
  const tight = await build(t, list, pics);
  assert.deepEqual(tight.rows.map((r) => [r[2], r[3]]), free.rows.map((r) => [r[2], r[3]]));
  const second = branches(tight).filter((_, k) => k === 2 || k === 4).map(([n]) => n);
  assert.ok(second[0] > 0 && second[1] < second[0], `ветки вторых ходов: ${second}`);
});

test('плитка строки — картинка самой сцены: у сцены альбома его обложка, у гостя — первая из альбома, что он показывает', async (t) => {
  const cg = (who, ...names) => names.flatMap((n) => [show(1, n), ...say(who, 6)]);
  // Первый файл альбома — едва проступившая фигура: обложкой ей не быть
  const { index } = await build(t, [
    ['Первая', [show(1, 'dusk'), show(2, 'dawn', 0, 20), ...say('а', 6), erase(2), ...cg('а', 'noon', 'dusk', 'night')]],
    ['Вторая', cg('б', 'dusk', 'night')],
  ], full('dawn', 'noon', 'dusk', 'night'));
  const a = index.albums.find((x) => x.scenes);
  assert.notEqual(a.cover, a.files[0]);
  const [own, guest] = a.scenes.map((s) => a.files[s.f[0]]);
  assert.equal(own, a.cover);
  assert.equal(guest, 'img/pictures/dusk.png');
  assert.ok(a.scenes.every((s) => new Set(s.f).size === a.files.length), 'остальные картинки альбома на месте');
});

test('гость альбома: своё событие; кому не хватило места — в журнале', async (t) => {
  const { index } = await build(t, [
    ['Первая', film('run', ...say('а', 12))],
  ], full(...four('run')), [], [[{}, film('run', ...say('в', 12))]]);
  const a = index.albums.find((x) => x.scenes);
  assert.deepEqual(a.scenes.map((s) => s.ev), [undefined, 'm1e1p0'], 'первая — сцена самого альбома');
  const crowd = await build(t, Array.from({ length: 43 }, (_, k) => [`Сцена ${k}`, film('run', ...say(`н${k}`, 12))]), full(...four('run')));
  assert.equal(crowd.index.albums.find((x) => x.scenes).scenes.length, 41, 'своя сцена и сорок гостей');
  assert.equal(crowd.index.health.limits['сцены альбома'], 2);
  assert.ok(crowd.said.some((x) => /уже 40 сцен-гостей, не вошло: 2/.test(x)));
});
