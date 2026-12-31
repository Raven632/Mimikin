// Помощь в самой игре (api/public/rpg-fixes.js и cheats.js): значки у вариантов выбора «Что будет, если…» и помощники
// гринда в чит-меню (автобой, множители опыта, денег и добычи, частота случайных боёв, облегчённый бой). Код страницы
// игры берём прямо из файлов и запускаем на заглушках движка — без браузера
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const FIXES = fs.readFileSync(path.join(__dirname, 'public', 'rpg-fixes.js'), 'utf8');
const CHEATS = fs.readFileSync(path.join(__dirname, 'public', 'cheats.js'), 'utf8');
const GHOSTS = fs.readFileSync(path.join(__dirname, 'public', 'ghosts.js'), 'utf8');

// Раздел «ЧТО БУДЕТ, ЕСЛИ…» в rpg-fixes — до следующего раздела файла: чистые функции без страницы
function badgeSection() {
  const start = FIXES.indexOf('    const BADGE_RANK = ');
  assert.ok(start > 0, 'раздел значков выбора в rpg-fixes.js');
  const text = FIXES.slice(start, FIXES.indexOf('\n    // ====', start));
  return new Function(`${text}; return { choiceBadges, badgeShown, BADGE_PATH, BADGE_FILL, BADGE_RANK };`)();
}

// Команды события, как в Map*.json: [indent, code, ...parameters]
const ev = (rows) => rows.map(([indent, code, ...parameters]) => ({ code, indent, parameters }));
// Выбор из вариантов с ветками: branches — команды каждой ветки на уровне indent + 1 (и глубже)
const choice = (labels, branches, { cancel = null, indent = 0 } = {}) => ev([
  [indent, 101, '', 0, 0, 2], [indent, 401, 'Что делать?'],
  [indent, 102, labels, -1, 0, 2, 0],
  ...branches.flatMap((rows, i) => [[indent, 402, i, labels[i]], ...rows.map(([d, ...r]) => [indent + 1 + d, ...r]), [indent + 1, 0]]),
  ...(cancel ? [[indent, 403, 6, null], ...cancel.map(([d, ...r]) => [indent + 1 + d, ...r]), [indent + 1, 0]] : []),
  [indent, 404], [indent, 0],
]);

test('значки выбора (rpg-fixes, choiceBadges): прямо в ветке — конец игры, титул, бой, другая карта; в условии и после выхода — нет', () => {
  const { choiceBadges } = badgeSection();
  const list = choice(['Сдаться', 'Драться', 'Уйти в лес', 'Уйти в дом', 'Поговорить', 'Спросить', 'К титулу'], [
    [[0, 101, '', 0, 0, 2], [0, 401, 'Конец.'], [0, 353]],
    [[0, 301, 0, 12, true, false]],
    [[0, 201, 0, 5, 3, 4, 2, 0]],
    // Перенос по этой же карте — не «другое место»; по переменной — не знаем куда
    [[0, 201, 0, 1, 7, 7, 2, 0], [0, 201, 1, 3, 4, 5, 2, 0]],
    // Конец игры внутри условия — решает игра
    [[0, 111, 0, 5, 0], [1, 353], [0, 412]],
    // Выход из события в условии — команды после него могут и не пойти
    [[0, 111, 0, 5, 0], [1, 115], [0, 412], [0, 301, 0, 3, false, false]],
    [[0, 354]],
  ]);
  const at = list.findIndex((c) => c.code === 102);
  assert.deepStrictEqual(choiceBadges(list, at, [], { mapId: 1 }), ['over', 'battle', 'move', null, null, null, 'title']);
  assert.deepStrictEqual(choiceBadges(list, at - 1, [], {}), [], 'не 102 — значков нет');
  assert.deepStrictEqual(choiceBadges(null, 0, [], {}), []);
});

test('значки выбора: общее событие — на два уровня, сцена — по альбому сервера или по самим командам; вложенный выбор и «Отмена» не путают ветки', () => {
  const { choiceBadges } = badgeSection();
  const ces = [null,
    { id: 1, list: ev([[0, 117, 2], [0, 0]]) },
    { id: 2, list: ev([[0, 354], [0, 0]]) },
    // Третий уровень — уже не раскрываем
    { id: 3, list: ev([[0, 117, 4], [0, 0]]) },
    { id: 4, list: ev([[0, 117, 5], [0, 0]]) },
    { id: 5, list: ev([[0, 353], [0, 0]]) },
    // Конец игры в общем событии — в условии
    { id: 6, list: ev([[0, 111, 0, 1, 0], [1, 353], [0, 412], [0, 0]]) },
    { id: 7, list: ev([[0, 101, '', 0, 0, 2], [0, 401, 'Привет'], [0, 0]]) },
    // Выход из общего события — кончается только оно, ветка идёт дальше
    { id: 8, list: ev([[0, 111, 0, 1, 0], [1, 115], [0, 412], [0, 353], [0, 0]]) },
  ];
  const scene = (cmds) => cmds.filter((c) => c.code === 101).length >= 4;
  const talk = [[0, 101, '', 0, 0, 2], [0, 401, 'а'], [0, 101, '', 0, 0, 2], [0, 401, 'б'], [0, 101, '', 0, 0, 2], [0, 401, 'в'], [0, 101, '', 0, 0, 2], [0, 401, 'г']];
  const list = choice(['A', 'B', 'C', 'D', 'E', 'F', 'G'], [
    [[0, 117, 1]],
    [[0, 117, 3]],
    [[0, 117, 6]],
    [[0, 117, 7]],
    talk,
    // Вложенный выбор: его ветки глубже — не наши
    [[0, 102, ['x', 'y'], -1, 0, 2, 0], [0, 402, 0, 'x'], [1, 353], [1, 0], [0, 402, 1, 'y'], [1, 0], [0, 404]],
    [[0, 117, 8], [0, 301, 0, 1, false, false]],
  ], { cancel: [[0, 353]] });
  const at = list.findIndex((c) => c.code === 102);
  assert.deepStrictEqual(choiceBadges(list, at, ces, { sceneCes: [7], isScene: scene, mapId: 1 }), ['title', null, null, 'scene', 'scene', null, 'battle']);
  // Без альбома сервера общее событие с одной репликой — не сцена
  assert.deepStrictEqual(choiceBadges(list, at, ces, { isScene: scene, mapId: 1 })[3], null);
  // Выбор внутри ветки другого события (отступ 2): ветки — на своём уровне
  const inner = ev([[0, 111, 0, 1, 0], ...choice(['P', 'Q'], [[[0, 301, 0, 2, false, false]], []], { indent: 1 }).map((c) => [c.indent, c.code, ...c.parameters]), [0, 412], [0, 0]]);
  const at2 = inner.findIndex((c) => c.code === 102);
  assert.deepStrictEqual(choiceBadges(inner, at2, ces, {}), ['battle', null]);
});

test('значки выбора: «уже выбирали» — слабее остальных; уровни: выкл, опасные (без сюжета), все', () => {
  const { choiceBadges, badgeShown, BADGE_PATH, BADGE_RANK } = badgeSection();
  const list = choice(['Да', 'Нет', 'Может'], [[[0, 353]], [], [[0, 201, 0, 9, 1, 1, 2, 0]]]);
  const at = list.findIndex((c) => c.code === 102);
  const seen = new Set([0, 1, 2]);
  assert.deepStrictEqual(choiceBadges(list, at, [], { mapId: 1, seen: (i) => seen.has(i) }), ['over', 'seen', 'move']);
  assert.deepStrictEqual(['over', 'title', 'battle', 'scene', 'move', 'seen'].map((k) => badgeShown(k, 'danger')), [true, true, true, false, false, false], 'по умолчанию — только опасное');
  assert.ok(['over', 'scene', 'move', 'seen'].every((k) => badgeShown(k, 'all')));
  assert.ok(['over', 'title', 'battle'].every((k) => !badgeShown(k, 'off')));
  assert.strictEqual(badgeShown(null, 'all'), false);
  // У каждого вида — свой значок линией (путь холста), без заливки и символов шрифта
  for (const kind of BADGE_RANK) assert.match(BADGE_PATH[kind], /^M[\d.\s,MLHVCSQTAZmlhvcsqtaz-]+$/, kind);
});

test('значки выбора и «Сцена рядом» (rpg-fixes): уровень и «Сцена рядом» запоминаются на игру; значки — по 102 до ухода интерпретатора, сцена рядом — раз на карту', () => {
  // Слова — на всех трёх языках
  const code = FIXES.replace(/^\s*\/\/.*$/gm, '');
  for (const key of ['hints_ingame', 'badges_label', 'badges', 'badges_hint', 'near_label', 'near_hint', 'scene_near', 'ease', 'ease_sub', 'ease_moment', 'ease_done', 'ease_no_moment', 'ease_failed']) {
    assert.strictEqual((code.match(new RegExp(`\\b${key}: [{'(]`, 'g')) || []).length, 3, key);
  }
  // Где 102 — в обёртке setupChoices до вызова игры (после неё интерпретатор уйдёт дальше)
  const setup = FIXES.match(/hook\(Game_Interpreter\.prototype, 'setupChoices', \(orig\) => function \(\) \{[\s\S]*?\n {12}\}\);/)[0];
  assert.ok(setup.indexOf('badgeAt = {') < setup.indexOf('orig.apply'), 'место выбора — до orig');
  // Окно выбора: значки до start игры (ширина окна считается там), прибавка ширины и рисование — один раз при двойной обёртке
  assert.match(FIXES, /hook\(W, 'start', \(orig\) => function \(\) \{\s+try \{ this\.__rpgBadges = badgesNow\(\);/);
  assert.match(FIXES, /if \(this\.__rpgBadgeW\) return orig\.apply\(this, arguments\);/);
  assert.match(FIXES, /if \(this\.__rpgBadgeD\) return orig\.apply\(this, arguments\);/);
  // Настройки — gameSettings этой игры; по умолчанию «Опасные», «Сцена рядом» выключена
  assert.match(FIXES, /gameSettings\.set\('choiceBadges', level\)/);
  assert.match(FIXES, /const badgeLevel = \(\) => \{ const v = gameSettings\.get\('choiceBadges'\); return v === 'off' \|\| v === 'all' \? v : 'danger'; \};/);
  assert.match(FIXES, /gameSettings\.get\('sceneNear'\) !== true \|\| !hintState\.unseenMaps\.has\(mapId\) \|\| nearShown\.has\(mapId\)/);
  // Чит-меню с одними множителями грузится при запуске: rpg-fixes смотрит в записи (cheatsKept) на любое включённое поле — cheats.js пишет флаг rates
  assert.match(FIXES, /cheatsBadge = cheatsKept\(kept\);\s*if \(cheatsBadge\) document\.addEventListener\('DOMContentLoaded', \(\) => load\(false\)\);/);
  assert.match(CHEATS, /autoBattle: mode\.autoBattle, exp: mode\.exp, gold: mode\.gold, drop: mode\.drop, enc: mode\.enc, enemy: mode\.enemy, frozen: mode\.frozen, rates \}/);
});

test('значки выбора: сердце — сцена по отметке сервера (общее событие или вариант, который он назвал); без отметки — обычная сцена; видно уже на «Опасных»', () => {
  const { choiceBadges, badgeShown, BADGE_PATH, BADGE_FILL, BADGE_RANK } = badgeSection();
  const talk = [[0, 101, '', 0, 0, 2], [0, 401, 'а'], [0, 101, '', 0, 0, 2], [0, 401, 'б'], [0, 101, '', 0, 0, 2], [0, 401, 'в'], [0, 101, '', 0, 0, 2], [0, 401, 'г']];
  const ces = [null, { id: 1, list: ev([...talk, [0, 0]]) }, { id: 2, list: ev([[0, 117, 1], [0, 0]]) }];
  const scene = (cmds) => cmds.filter((c) => c.code === 101).length >= 4;
  const list = choice(['Лечь', 'Сказать', 'Драться', 'Сдаться', 'Позвать', 'В условии'], [
    [[0, 117, 1]],
    [[0, 101, '', 0, 0, 2], [0, 401, 'Иди сюда']],
    // Бой и сцена в одной ветке — сердце; конец игры — всё равно важнее
    [[0, 301, 0, 1, false, false], [0, 117, 1]],
    [[0, 117, 1], [0, 353]],
    // Общее событие зовёт сцену — второй уровень
    [[0, 117, 2]],
    // В условии — решает игра, как и у других значков
    [[0, 111, 0, 1, 0], [1, 117, 1], [0, 412]],
  ]);
  const at = list.findIndex((c) => c.code === 102);
  const server = { sceneCes: [1], heartCes: [1], heart: (i) => i === 1, isScene: scene, mapId: 1 };
  assert.deepStrictEqual(choiceBadges(list, at, ces, server), ['heart', 'heart', 'heart', 'over', 'heart', null]);
  // Сервер сердца не прислал — те же сцены обычные
  assert.deepStrictEqual(choiceBadges(list, at, ces, { sceneCes: [1], isScene: scene, mapId: 1 }), ['scene', null, 'battle', 'over', 'scene', null]);
  assert.deepStrictEqual(['off', 'danger', 'all'].map((level) => badgeShown('heart', level)), [false, true, true], 'на «Опасных» (по умолчанию) — тоже');
  assert.ok(BADGE_RANK.indexOf('heart') < BADGE_RANK.indexOf('battle') && BADGE_RANK.indexOf('heart') > BADGE_RANK.indexOf('title'));
  // Залитое сердце: на 16 точках его не спутать с контурными значками
  assert.ok(BADGE_PATH.heart && BADGE_FILL.heart);
});

test('значки выбора: где стоит выбор (placeOf) — общее событие или страница события карты, как ev альбома; подписи к сердцу в самой игре нет', () => {
  const src = FIXES.match(/const placeOf = \(it\) => \{[\s\S]*?\n {8}\};/);
  assert.ok(src, 'placeOf в rpg-fixes');
  const ceList = [{ code: 0 }];
  const pageList = [{ code: 0 }];
  const ces = [null, { list: [] }, { list: ceList }];
  const map = { mapId: () => 7, event: (id) => (id === 3 ? { _pageIndex: 1, page: () => ({ list: pageList }) } : null) };
  const placeOf = new Function('$dataCommonEvents', '$gameMap', `${src[0]}; return placeOf;`)(ces, map);
  assert.strictEqual(placeOf({ _list: ceList, _eventId: 3 }), 'ce2', 'общее событие, позванное событием карты, — само общее событие');
  assert.strictEqual(placeOf({ _list: pageList, _eventId: 3 }), 'm7e3p1');
  assert.strictEqual(placeOf({ _list: [], _eventId: 0 }), '', 'бой, чужой список — не знаем');
});

test('значки выбора: сердце у варианта, что назвал сервер, — на странице события карты как в данных игры (вторая страница, выбор не первой командой); подпись под уровнями — от сервера', () => {
  const start = FIXES.indexOf('        let badgeAt = null;');
  const end = FIXES.indexOf('        const badgeSize = ', start);
  const setup = FIXES.match(/hook\(Game_Interpreter\.prototype, 'setupChoices', \(orig\) => function \(\) \{[\s\S]*?\n {12}\}\);/);
  const sStart = FIXES.indexOf('            function settingsBlock() {');
  const sEnd = FIXES.indexOf('            function closeHints() {', sStart);
  assert.ok(start > 0 && end > start && setup && sStart > 0 && sEnd > sStart, 'значки выбора, setupChoices и settingsBlock в rpg-fixes');
  const { choiceBadges, badgeShown } = badgeSection();
  // Map007.json: у события 5 две страницы, на второй перед выбором ожидание — номер 102 там 3, на первой 2
  const asks = (pre = []) => [...ev(pre), ...choice(['Да', 'Нет'], [[[0, 101, '', 0, 0, 2], [0, 401, '…']], []])];
  const $dataMap = { events: [null, null, null, null, null, { id: 5, pages: [{ list: asks() }, { list: asks([[0, 230, 30]]) }] }, { id: 6, pages: [{ list: asks() }] }] };
  // Как у движка: страница — по _pageIndex, интерпретатор получает сам list страницы (Game_Event.list → Game_Interpreter.setup)
  class Game_Event {
    constructor(id, pageIndex) { this._eventId = id; this._pageIndex = pageIndex; }
    event() { return $dataMap.events[this._eventId]; }
    page() { return this.event().pages[this._pageIndex]; }
    list() { return this.page().list; }
  }
  const events = { 5: new Game_Event(5, 1), 6: new Game_Event(6, 0) };
  const $gameMap = { mapId: () => 7, event: (id) => events[id] };
  const $gameMessage = { _choices: [], setChoices(c) { this._choices = c; }, choices() { return this._choices; }, isChoice() { return this._choices.length > 0; } };
  class Game_Interpreter {
    setup(list, eventId) { this._list = list; this._eventId = eventId || 0; this._index = 0; }
    setupChoices(params) { $gameMessage.setChoices(params[0]); }
  }
  const hintState = { chosen: new Set(), sceneCes: new Set(), unseenMaps: new Set(), heartCes: new Set(), heartChoices: new Set(), heartHint: '' };
  const settings = new Map();
  const gameSettings = { get: (k) => settings.get(k), set: (k, v) => settings.set(k, v) };
  const T = { choice_n: (n) => `#${n}`, badges: { off: 'Выкл', danger: 'Опасные', all: 'Все' }, badges_hint: { off: 'выкл.', danger: 'опасные', all: 'все' } };
  // Элемент страницы в миниатюре: settingsBlock только собирает кнопки и пишет подпись
  const make = (tag, cls = '', text = '') => ({ tag, cls, textContent: text, children: [], dataset: {}, on: {}, classList: { toggle() {} },
    setAttribute() {}, append(...xs) { this.children.push(...xs); }, addEventListener(type, fn) { this.on[type] = fn; } });
  const keep = (s) => s;
  const { badgesNow, settingsBlock } = new Function('hook', 'Game_Interpreter', '$gameMessage', '$gameMap', '$dataCommonEvents', 'gameSettings', 'hintState',
    'choiceBadges', 'badgeShown', 'sceneOf', 'labelNow', 'short', 'plainText', 'T', 'pairKey', 'setTimeout', 'autoPoint', 'make', 'redrawBadges',
    `let lastChoice = null; ${FIXES.slice(start, end)}; ${setup[0]}; ${FIXES.slice(sStart, sEnd)}; return { badgesNow, settingsBlock };`)(
    (obj, name, wrap) => { obj[name] = wrap(obj[name]); }, Game_Interpreter, $gameMessage, $gameMap, [null], gameSettings, hintState,
    choiceBadges, badgeShown, () => null, () => '', keep, keep, T, (q, a) => `${q}\n${a}`, () => 0, () => null, make, () => {});
  // Игра доходит до 102 события и ставит выбор
  const reach = (id) => {
    const it = new Game_Interpreter();
    it.setup($gameMap.event(id).list(), id);
    it._index = it._list.findIndex((c) => c.code === 102);
    it.setupChoices(it._list[it._index].parameters);
    return badgesNow();
  };
  hintState.heartChoices = new Set(['m7e5p1:3:0']);
  assert.deepStrictEqual(reach(5), ['heart', null], 'вторая страница события 5, 102 под номером 3');
  assert.strictEqual(reach(6), null, 'то же место в другом событии — не тот выбор');
  events[5]._pageIndex = 0;
  assert.strictEqual(reach(5), null, 'первая страница того же события — другое место');
  hintState.heartChoices = new Set(['m7e5p0:2:1']);
  assert.deepStrictEqual(reach(5), [null, 'heart']);
  // Подпись под уровнями: с подписью сервера — после своей, на «Выкл» и без неё — своя
  const sub = () => settingsBlock().children.find((c) => c.tag === 'small');
  assert.strictEqual(sub().textContent, 'опасные', 'сервер подписи не прислал');
  hintState.heartHint = 'Сердце — подпись сервера';
  const box = settingsBlock();
  const line = box.children.find((c) => c.tag === 'small');
  assert.strictEqual(line.textContent, 'опасные. Сердце — подпись сервера');
  const seg = box.children.find((c) => c.tag === 'div' && c.children.length === 3);
  seg.children.find((b) => b.dataset.level === 'off').on.click();
  assert.strictEqual(line.textContent, 'выкл.');
  seg.children.find((b) => b.dataset.level === 'all').on.click();
  assert.strictEqual(line.textContent, 'все. Сердце — подпись сервера');
});

test('карта выборов (rpg-fixes): вопрос уходит на сервер с ключом «место:номер 102», вариантами и точкой; ответ несёт key и i и ждёт, пока сервер примет вопрос', async () => {
  const start = FIXES.indexOf('        let badgeAt = null;');
  const end = FIXES.indexOf('        const badgeSize = ', start);
  const setup = FIXES.match(/hook\(Game_Interpreter\.prototype, 'setupChoices', \(orig\) => function \(\) \{[\s\S]*?\n {12}\}\);/)[0];
  const answer = FIXES.match(/hook\(Game_Message\.prototype, 'onChoice', \(orig\) => function \(n\) \{[\s\S]*?\n {12}\}\);/)[0];
  const pageList = [{ code: 102, parameters: [['Да', 'Нет']] }, { code: 0 }];
  const $gameMap = { mapId: () => 7, event: () => ({ _pageIndex: 2, page: () => ({ list: pageList }) }) };
  const $gameMessage = { _choices: [], setChoices(c) { this._choices = c; }, choices() { return this._choices; }, isChoice() { return this._choices.length > 0; } };
  class Game_Interpreter {
    setup(list) { this._list = list; this._eventId = 5; this._index = 0; }
    setupChoices(params) { $gameMessage.setChoices(params[0]); }
  }
  class Game_Message { constructor() { this._choices = ['Да', 'Нет']; } onChoice() {} }
  const sent = [];
  const calls = [];
  let release;
  const slow = new Promise((r) => { release = r; });
  const sendJson = (to, body) => { sent.push([to, body]); return to.endsWith('/ask') ? slow : Promise.resolve({}); };
  const journalEntries = [];
  const hintState = { chosen: new Set() };
  const T = { choice_n: (n) => `#${n}` };
  const keep = (x) => x;
  const run = new Function('hook', 'Game_Interpreter', 'Game_Message', '$gameMessage', '$gameMap', '$dataCommonEvents', 'T', 'plainText', 'short', 'labelNow', 'pinWanted',
    'autoPoint', 'pinPoint', 'JOURNAL', 'sendJson', 'jurl', 'snapshot', 'journal', 'hintState', 'pairKey', 'url', 'NONE', 'setTimeout', 'SceneManager',
    'gameSettings', 'choiceBadges', 'badgeShown', 'sceneOf', 'redrawBadges',
    `let lastChoice = null; ${FIXES.slice(start, end)}; ${setup}; ${answer}; return { fire: (n) => new Game_Message().onChoice(n) };`)(
    (obj, name, wrap) => { obj[name] = wrap(obj[name]); }, Game_Interpreter, Game_Message, $gameMessage, $gameMap, [null], T, keep, keep, () => 'Налить?', () => false,
    (why, label, key) => { calls.push([why, label, key]); return Promise.resolve('pt1'); }, () => {}, '/journal/k', sendJson, (rest) => `/journal/k/G${rest || ''}`,
    () => ({ t: Date.now(), map: 'Зал', mapId: 7, playtime: 0 }), (entry) => { journalEntries.push(entry); return Promise.resolve({}); }, hintState,
    (q, a) => `${q}\n${a}`, (rest) => `/marks/k/G${rest}`, Promise.resolve(null), (fn, ms) => (ms === 450 ? fn() : 0), {},
    { get: () => undefined }, () => [null, null], () => false, () => null, () => {});
  const it = new Game_Interpreter();
  it.setup(pageList);
  it.setupChoices(pageList[0].parameters);
  await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(calls, [['choice', 'Налить?', 'm7e5p2:0']], 'ключ точки — ключ вопроса');
  assert.deepStrictEqual(sent[0], ['/journal/k/G/ask', { key: 'm7e5p2:0', label: 'Налить?', options: ['Да', 'Нет'], map: 'Зал', mapId: 7, point: 'pt1' }]);
  // Ответ уходит в «Путь» только после того, как сервер принял вопрос
  run.fire(1);
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(journalEntries.length, 0, 'вопрос ещё не принят');
  release({ key: 'm7e5p2:0' });
  await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(journalEntries[0], { kind: 'choice', label: 'Налить?', answer: 'Нет', key: 'm7e5p2:0', i: 1, point: 'pt1' });
  // Не ждём сервер дольше 6 с; варианты режем как сервер (20 по 80 знаков); сбой pinWanted не отменяет вопрос; всё — по тексту
  assert.match(setup, /let wanted = false;\s+try \{ wanted = pinWanted\(\); \} catch \(e\) \{ wanted = false; \}/);
  assert.match(setup, /choices\(\)\.slice\(0, 20\)\.map\(\(c, i\) => answerOf\(c, i\)\.slice\(0, 80\)\)/);
  assert.match(answer, /Promise\.race\(\[fresh\.sent, new Promise\(\(done\) => setTimeout\(done, 6000\)\)\]\)/);
});

// --- Чит-меню: гринд --------------------------------------------------------------------------------------------
// Движок в миниатюре: только то, что трогают помощники. Таймеры — свои: запомненные режимы ждут сцену игры (setInterval)
function cheatsGame(store = new Map()) {
  class Game_BattlerBase {
    constructor() { this.hp = 10; this.mhp = 100; this.states = []; }
    setHp(v) { this.hp = v; } refresh() {}
    isAutoBattle() { return false; }
    paramRate() { return 1; }
  }
  class Game_Battler extends Game_BattlerBase { addState(id) { this.states.push(id); } deathStateId() { return 1; } recoverAll() { this.setHp(this.mhp); } }
  class Game_Actor extends Game_Battler { constructor(id) { super(); this.id = id; } actorId() { return this.id; } }
  class Game_Enemy extends Game_Battler {
    dropItemRate() { return 1; }
    isDead() { return this.hp === 0; }
    // Как у движка: HP не выше максимума
    refresh() { this.mhp = 100 * this.paramRate(0); this.hp = Math.min(this.hp, this.mhp); }
  }
  class Game_Troop { expTotal() { return 101; } goldTotal() { return 37; } }
  class Game_Player { canEncounter() { return true; } encounterProgressValue() { return 1; } }
  const enemies = [new Game_Enemy(), new Game_Enemy()];
  enemies.forEach((e) => { e.hp = 100; });
  const $gameTroop = Object.assign(new Game_Troop(), { _troopId: 7, members: () => enemies, aliveMembers: () => enemies.filter((e) => !e.isDead()) });
  const won = [];
  const party = [];
  const BattleManager = { processVictory() { won.push($gameTroop._troopId); } };
  const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  const timers = [];
  const win = { addEventListener() {}, __RPG: { id: 'G' } };
  new Function('window', 'location', 'localStorage', 'setInterval', 'clearInterval', 'setTimeout', 'Game_BattlerBase', 'Game_Battler', 'Game_Actor', 'Game_Enemy',
    'Game_Troop', 'Game_Player', 'BattleManager', '$gameTroop', '$gameParty', CHEATS)(win, { search: '', pathname: '/G/' }, localStorage,
    (fn) => { timers.push(fn); return timers.length; }, () => {}, () => 0, Game_BattlerBase, Game_Battler, Game_Actor, Game_Enemy, Game_Troop, Game_Player,
    BattleManager, $gameTroop, { members: () => party, inBattle: () => true });
  return { a: win.__rpgCheats.actions, party, hero: new Game_Actor(1), enemies, troop: $gameTroop, player: new Game_Player(), BattleManager, won, store, timers };
}

test('чит-меню (cheats.js): автобой — родной у движка; опыт, деньги, добыча ×2/×5 и частота боёв — только из списка', () => {
  const { a, hero, enemies, troop, player } = cheatsGame();
  a.autoBattle(true);
  assert.strictEqual(hero.isAutoBattle(), true, 'герой ходит сам');
  a.autoBattle(false);
  assert.strictEqual(hero.isAutoBattle(), false, 'выключили — как у игры');
  assert.deepStrictEqual([troop.expTotal(), troop.goldTotal(), enemies[0].dropItemRate(), player.encounterProgressValue()], [101, 37, 1, 1], 'по умолчанию — как в игре');
  a.rate('exp', 2); a.rate('gold', 5); a.rate('drop', 2); a.rate('enc', 0.5);
  assert.deepStrictEqual([troop.expTotal(), troop.goldTotal(), enemies[0].dropItemRate(), player.encounterProgressValue()], [202, 185, 2, 0.5]);
  a.rate('exp', 5); a.rate('enc', 2);
  assert.deepStrictEqual([troop.expTotal(), player.encounterProgressValue()], [505, 2]);
  // Чисел не из списка не бывает
  a.rate('exp', 3); a.rate('enc', 10); a.rate('hp', 2);
  assert.deepStrictEqual([a.mode.exp, a.mode.enc, a.mode.hp], [5, 2, undefined]);
});

test('чит-меню: облегчённый бой — только этот отряд, только HP, атака и магия, до победы над ним', () => {
  const { a, enemies, troop, BattleManager, won } = cheatsGame();
  a.easeTroop(7);
  assert.deepStrictEqual([0, 1, 2, 3, 4, 5, 6, 7].map((id) => enemies[0].paramRate(id)), [0.5, 1, 0.5, 1, 0.5, 1, 1, 1]);
  assert.deepStrictEqual(enemies.map((e) => [e.mhp, e.hp]), [[50, 50], [50, 50]], 'посреди боя — HP сразу не выше нового максимума');
  assert.strictEqual(a.isEased(), true);
  troop._troopId = 8;
  assert.strictEqual(enemies[0].paramRate(0), 1, 'другой отряд — как в игре');
  troop._troopId = 7;
  BattleManager.processVictory();
  assert.deepStrictEqual(won, [7], 'победа — у игры');
  assert.deepStrictEqual([a.mode.easyTroop, enemies[0].paramRate(0)], [0, 1], 'после победы следующий такой бой — обычный');
  // Победа над другим отрядом облегчение не снимает
  a.easeTroop(7);
  troop._troopId = 9;
  BattleManager.processVictory();
  assert.strictEqual(a.mode.easyTroop, 7);
  a.easeTroop(0);
  troop._troopId = 7;
  assert.strictEqual(enemies[0].paramRate(2), 1, 'сняли — как было');
});

test('чит-меню: «Проиграть сразу» роняет отряд (даже с бессмертием) и оставляет поражение движку; бессмертие потом на месте', () => {
  const { a, party, hero } = cheatsGame();
  const other = new (hero.constructor)(2);
  party.push(hero, other);
  a.setGod(other, true);
  assert.strictEqual(other.hp, 100, 'бессмертие держит HP');
  a.lose();
  assert.deepStrictEqual([hero.hp, other.hp], [0, 0], 'оба упали: до processDefeat и «Игры окончена» доходит сам движок');
  assert.strictEqual(a.isGod(other), true, 'бессмертие вернулось');
  assert.strictEqual(a.isGod(hero), false);
});

test('чит-меню: «Проиграть сразу» и «Победить сразу» в фазе ввода команд зовут проверку конца боя самого движка; посреди события отряда, сообщения и хода — нет', (t) => {
  const { a, party, hero, troop, BattleManager } = cheatsGame();
  party.push(hero);
  // В настоящем бою (MV с YEP Battle Engine Core, MZ) движок в фазе ввода конец боя не проверяет: без этого бой висел
  const checks = [];
  BattleManager.checkBattleEnd = () => { checks.push(BattleManager._phase); BattleManager._phase = 'battleEnd'; return true; };
  let event = false;
  let busy = false;
  troop.isEventRunning = () => event;
  const target = { active: true, shown: true, deactivate() { this.active = false; }, hide() { this.shown = false; } };
  const idle = { active: false, shown: true, deactivate() { this.active = false; }, hide() { this.shown = false; } };
  // $gameMessage и SceneManager код чит-меню берёт со страницы — здесь это глобальные заглушки на время теста
  globalThis.$gameMessage = { isBusy: () => busy };
  globalThis.SceneManager = { _scene: { _enemyWindow: target, _skillWindow: idle } };
  t.after(() => { delete globalThis.$gameMessage; delete globalThis.SceneManager; });
  for (const [phase, ev, msg] of [['turn', false, false], ['action', false, false], ['input', true, false], ['input', false, true]]) {
    BattleManager._phase = phase; event = ev; busy = msg;
    a.lose();
    a.win();
  }
  assert.deepStrictEqual(checks, [], 'ход, действие, событие отряда, сообщение — конец боя движок проверит сам, когда дойдёт');
  BattleManager._phase = 'input'; event = false; busy = false;
  a.lose();
  assert.deepStrictEqual(checks, ['input'], 'фаза ввода — проверка движка, один раз');
  assert.deepStrictEqual([target.active, target.shown, idle.shown], [false, false, true], 'открытое окно выбора цели закрыто, остальные не тронуты');
  a.lose();
  assert.strictEqual(checks.length, 1, 'бой уже кончается — второй раз не зовём');
  BattleManager._phase = 'input';
  a.win();
  assert.strictEqual(checks.length, 2, '«Победить сразу» — тем же путём');
});

test('чит-меню: автобой и множители запоминаются на игру; rpg-fixes грузит чит-меню при запуске и с одними множителями', () => {
  const store = new Map();
  const first = cheatsGame(store);
  first.a.rate('exp', 5);
  const saved = store.get('rpgCheatsModes_G');
  assert.ok(saved.includes('true'), `одни числа — флаг для injectCheats: ${saved}`);
  assert.deepStrictEqual(JSON.parse(saved), { speed: 0, lockSpeed: false, noclip: false, autoBattle: false, exp: 5, gold: 1, drop: 1, enc: 1, enemy: 1, frozen: { v: {}, gold: null }, rates: true });
  first.a.autoBattle(true);
  first.a.easeTroop(7);
  assert.strictEqual(JSON.parse(store.get('rpgCheatsModes_G')).easyTroop, undefined, 'облегчение — про один бой, не запоминается');

  // Перезапуск игры: режимы на месте, перехват ставится, когда игра загрузила плагины (ждёт сцену)
  const second = cheatsGame(store);
  assert.deepStrictEqual([second.a.mode.exp, second.a.mode.autoBattle, second.a.mode.easyTroop], [5, true, 0]);
  assert.strictEqual(second.timers.length, 1, 'ждёт сцену игры');
  // Всё как в игре — флага нет, чит-меню при запуске не грузится
  second.a.rate('exp', 1);
  second.a.autoBattle(false);
  assert.ok(!store.get('rpgCheatsModes_G').includes('true'), store.get('rpgCheatsModes_G'));
  // Число не из списка (правили руками) — как в игре
  store.set('rpgCheatsModes_G', JSON.stringify({ exp: 3, gold: 2, enc: 0.5, rates: true }));
  const third = cheatsGame(store);
  assert.deepStrictEqual([third.a.mode.exp, third.a.mode.gold, third.a.mode.enc], [1, 2, 0.5]);
});

test('чит-меню: новые слова — на всех трёх языках', () => {
  const code = CHEATS.replace(/^\s*\/\/.*$/gm, '');
  for (const key of ['auto_battle', 'auto_battle_hint', 'enemy_power', 'enemy_power_hint', 'enemy_words', 'exp_rate', 'gold_rate', 'drop_rate', 'encounters', 'enc_how', 'enc_words']) {
    assert.strictEqual((code.match(new RegExp(`\\b${key}: ['\\[]`, 'g')) || []).length, 3, key);
  }
});

// Запуск на моменте или сейве (?mark=, ?slot=): загрузка ждёт первый экран игры. Заставка плагина (Galv_AnimatedSplashScreens) — ещё
// не он: пока она не доиграла, плагин подменяет SceneManager.goto, и загрузка в WILLOW GLEN тихо превращалась в ещё одну заставку
test('чит-меню: вкладки открывает начатая игра, а не отряд — пустой отряд на карте закрывает только «Отряд», титул с отрядом закрыт', () => {
  class Scene_Title {} class Scene_Boot {} class Scene_Map {}
  const SceneManager = { _scene: new Scene_Map() };
  let members = [];
  const win = { addEventListener() {}, __RPG: { id: 'G', lang: 'en' } };
  new Function('window', 'location', 'localStorage', 'setInterval', 'clearInterval', 'setTimeout', '$gameParty', '$gameSwitches', 'SceneManager', 'Scene_Title', 'Scene_Boot', CHEATS)(
    win, { search: '', pathname: '/G/' }, { getItem: () => null, setItem() {} }, () => 0, () => {}, () => 0, { members: () => members }, {}, SceneManager, Scene_Title, Scene_Boot);
  const lock = win.__rpgCheats.tabLock;
  // Игра с пустым отрядом в прологе: предметы, переменные и мир открыты, у «Отряда» — своя строка
  assert.deepStrictEqual(['items', 'vars', 'world', 'scenes'].map(lock), [null, null, null, null]);
  assert.ok(lock('party') && lock('party') !== lock('vars'), 'пустой отряд — своя короткая строка');
  members = [{}];
  assert.strictEqual(lock('party'), null);
  // Титульный экран: отряд уже собран движком (setupNewGame), но менять там нечего — «Новая игра» всё выбросит
  SceneManager._scene = new Scene_Title();
  const texts = ['party', 'items', 'vars', 'world'].map(lock);
  assert.ok(texts.every((t) => t && t === texts[0]), JSON.stringify(texts));
  assert.ok(lock('scenes') && lock('scenes') !== texts[0], 'у сцен — свой текст');
  const code = CHEATS.replace(/^\s*\/\/.*$/gm, '');
  for (const key of ['not_started', 'party_empty']) assert.strictEqual((code.match(new RegExp(`\\b${key}: '`, 'g')) || []).length, 3, key);
  assert.ok(!/not_started: '[^']*(геро|hero|Held)/i.test(code), 'текст не про героев: отряд бывает пуст и в игре');
});

test('хранилище игры (rpg-fixes, setupGameStorage): ключи плагинов идут на сервер, очередь аналитики (GA::…) и её проба — только в браузере', () => {
  const start = FIXES.indexOf('function setupGameStorage()');
  const text = FIXES.slice(start, FIXES.indexOf('\n    // ====', start));
  const map = new Map();
  class Storage {
    get length() { return map.size; }
    key(i) { return [...map.keys()][i] ?? null; }
    getItem(k) { return map.has(k) ? map.get(k) : null; }
    setItem(k, v) { map.set(k, String(v)); }
    removeItem(k) { map.delete(k); }
    clear() { map.clear(); }
  }
  const cloud = new Map();
  const calls = [];
  const cloudApi = { engineKey: () => false, ready: () => true, keys: () => [...cloud.keys()], get: (k) => (cloud.has(k) ? cloud.get(k) : null),
    put: (k, v) => { calls.push(['put', k]); cloud.set(k, v); }, remove: (k) => { calls.push(['remove', k]); cloud.delete(k); } };
  const window = { Storage, localStorage: new Storage() };
  new Function('window', 'Storage', 'GAME_ID', 'WHO', 'cloudApi', 'let gameStorage = null;' + text + ';setupGameStorage();')(window, Storage, 'G', '', cloudApi);
  const ls = window.localStorage;
  ls.setItem('RPG Common', 'shared');
  ls.setItem('GA::abc123::ga_event', '[1]');
  ls.setItem('GA::abc123::ga_session', '{}');
  ls.setItem('testingLocalStorage', 'x');
  ls.removeItem('testingLocalStorage');
  ls.removeItem('GA::abc123::ga_session');
  assert.deepStrictEqual(calls, [['put', 'LS:RPG Common']], 'на сервер — только ключ плагина');
  assert.strictEqual(ls.getItem('GA::abc123::ga_event'), '[1]', 'в браузере очередь аналитики на месте — игра работает как раньше');
  // Что уже лежит на сервере от прежних запусков, игре не подсовываем: читает своё из браузера
  cloud.set('LS:GA::abc123::ga_event', 'OLD');
  assert.strictEqual(ls.getItem('GA::abc123::ga_event'), '[1]');
  assert.strictEqual(ls.getItem('RPG Common'), 'shared');
});

test('вёрстка на телефоне (rpg-fixes): лёжа строки меню ⚙ — по содержимому, «Ещё» не наезжает на плитки; в «Перемотке» текст шапки не доходит до ⌨ и ⚙', () => {
  const low = FIXES.slice(FIXES.indexOf('@media (max-height: 500px) and (min-width: 560px) {'));
  assert.match(low.slice(0, low.indexOf('\n                }')), /#_sys_panel\._open \{[^}]*grid-template-rows: max-content max-content 1fr;/);
  // Кнопки занимают 88 px от правого края (12 + 40 + 8 + 40), крестик с отступами — 74 (18 + 40 + 16): тексту нужен запас
  const pad = FIXES.match(/@media \(hover: none\) \{ #_rewind \._rw_head > div:first-child \{ padding-right: (\d+)px; \} \}/);
  assert.ok(pad && 74 + Number(pad[1]) >= 88 + 6, 'отступ текста шапки «Перемотки»');
});

test('запуск на моменте (rpg-fixes, whenGameShown): заставку плагина пережидаем — грузим на титуле; заставка дольше 30 с — грузим всё равно; isDatabaseLoaded игры не зовём; файл базы, что не приходит, ждём не дольше 15 с', () => {
  const start = FIXES.indexOf('    function whenGameShown(fn) {');
  const end = FIXES.indexOf('    function dropLaunchParam', start);
  assert.ok(start > 0 && end > start, 'whenGameShown в rpg-fixes.js');
  class Scene_Boot {}
  class Scene_SplashScreens {}
  class Scene_Title {}
  const run = (sceneOf, loadedAt = 0) => {
    let clock = 0;
    let tick = null;
    const SceneManager = { _sceneStarted: true, _nextScene: null, get _scene() { return sceneOf(clock); } };
    // Как YEP_ElementAbsorb: плагин повесил на isDatabaseLoaded разбор заметок, после загрузки в $dataWeapons пустые места —
    // любой вызов роняет игру (Winter-Gate). Файлы базы — в window, $dataWeapons приходит в loadedAt
    let asked = 0;
    const DataManager = { _databaseFiles: [{ name: '$dataActors' }, { name: '$dataWeapons' }], isDatabaseLoaded() { asked++; throw new TypeError("Cannot read properties of null (reading 'note')"); } };
    const window = { $dataActors: [null], get $dataWeapons() { return clock >= loadedAt ? [null] : null; } };
    const whenGameShown = new Function('SceneManager', 'DataManager', 'Scene_Boot', 'cloudApi', 'setInterval', 'clearInterval', 'setTimeout', 'Date', 'window',
      `${FIXES.slice(start, end)}; return whenGameShown;`)(SceneManager, DataManager, Scene_Boot, null, (f) => { tick = f; return 1; }, () => { tick = null; }, () => 0, { now: () => clock }, window);
    let calledAt = null;
    whenGameShown(() => { calledAt = clock; });
    for (; clock <= 60000 && tick; clock += 100) tick();
    assert.strictEqual(asked, 0, 'DataManager.isDatabaseLoaded() игры не зовём');
    return calledAt;
  };
  // Загрузка, заставка 4 с, потом титул
  assert.strictEqual(run((t) => (t < 500 ? new Scene_Boot() : t < 4500 ? new Scene_SplashScreens() : new Scene_Title())), 4500);
  // Заставка, которая не уходит, — не ждём вечно
  assert.strictEqual(run((t) => (t < 500 ? new Scene_Boot() : new Scene_SplashScreens())), 30000);
  // Без заставки — сразу на первом экране
  assert.strictEqual(run((t) => (t < 300 ? new Scene_Boot() : new Scene_Title())), 300);
  // Первая сцена не Scene_Boot (своя у плагина), а база ещё грузится — ждём файлы базы
  assert.strictEqual(run(() => new Scene_Title(), 1200), 1200);
  // Плагин дописал в список базы файл, а переменную под него так и не заполнил: после Scene_Boot база готова и так; без неё —
  // ждём файл не дольше 15 с, а не до конца (120 с) — иначе «Играть отсюда» молча открыло бы титул
  assert.strictEqual(run((t) => (t < 300 ? new Scene_Boot() : new Scene_Title()), Infinity), 300);
  assert.strictEqual(run(() => new Scene_Title(), Infinity), 15100);
});

// «Где вышли» (rpg-fixes, setupSceneMarks): capture, applySave и exitPoint — прямо из файла, движок и отправка — заглушки
function exitRig() {
  const piece = (from, to) => {
    const s = FIXES.indexOf(from);
    const e = FIXES.indexOf(to, s);
    assert.ok(s > 0 && e > s, `кусок rpg-fixes.js: ${from.trim().slice(0, 40)}`);
    return FIXES.slice(s, e);
  };
  const code = [
    piece('        const newId = () =>', '        // Отправка — по очереди'),
    piece('        function applySave(json, atEdge = false) {', '        // Дата — на языке меню игры'),
    piece('        let exitAt = 0;', '        leaveHooks.push(() => exitPoint());'),
  ].join('\n');
  const clock = { now: 1000 };
  const sent = [];
  const env = {
    Date: { now: () => clock.now },
    Input: { date: 0 },
    TouchInput: { date: 0 },
    $gameSystem: { playtime: () => 0 },
    $gameMap: { isEventRunning: () => true, mapId: () => 1, _interpreter: null },
    onMapNow: () => true,
    sceneCanvas: () => ({ toDataURL: () => '' }),
    scaledCanvas: (c) => c,
    jpegOf: () => Promise.resolve(''),
    saveNow: () => '{}',
    labelNow: () => 'Пропустить пролог?',
    mapName: () => 'Деревня',
    short: (s) => s,
    sayNow: () => 'Пропустить пролог?',
    hidden: () => false,
    leaving: true,
    NONE: Promise.resolve(null),
    send: (body) => { sent.push(body); return Promise.resolve({ id: `exit${sent.length}` }); },
    navigator: {},
    matchMedia: () => ({ matches: false }),
    JsonEx: { parse: (s) => JSON.parse(s) },
    inLoadScene: (run) => Promise.resolve(run()),
    DataManager: { createGameObjects() {}, extractSaveContents() {} },
    rewindMessage: () => false,
    lastAt: {},
    lastAny: 0,
    lastMapId: 0,
    enterLoadedGame: () => {},
  };
  const names = Object.keys(env);
  const api = new Function(...names, `${code}\nreturn { capture, applySave, exitPoint };`)(...names.map((k) => env[k]));
  // Клавиша в миг at, потом часы — на after позже
  const press = (at) => { env.Input.date = at; clock.now = at; };
  return { ...api, env, clock, sent, press };
}

test('«Где вышли» (rpg-fixes): точки, что ставит сама игра (выбор, сцена, карта, бой), не отменяют её — кто читает вопрос и уходит, продолжит с него; после загрузки, своего момента и прошлой «Где вышли» без игры — нет', async () => {
  const r = exitRig();
  const left = () => r.exitPoint() !== r.env.NONE;
  // Клавиша открыла вопрос, через 450 мс игра поставила точку выбора; человек читает и отдаёт игру телефону (WILLOW GLEN)
  r.press(2000);
  r.clock.now = 2450;
  assert.ok(r.capture({ kind: 'auto', why: 'choice', label: 'Пропустить пролог?' }));
  r.clock.now = 5000;
  assert.ok(left(), 'после точки выбора — «Где вышли»');
  assert.deepStrictEqual(r.sent.map((b) => [b.kind, b.why, b.mid, b.label]), [['auto', 'exit', true, 'Пропустить пролог?']]);
  // Свернули ещё раз без игры — та же точка, второй не надо
  r.clock.now = 8000;
  assert.ok(!left(), 'вторая «Где вышли» без игры');
  // Сцена, новая карта, бой — тоже точки самой игры
  for (const why of ['scene', 'map', 'battle', 'timer']) {
    r.press(r.clock.now + 1000);
    r.clock.now += 500;
    assert.ok(r.capture({ kind: 'auto', why, label: why }));
    r.clock.now += 2000;
    assert.ok(left(), `после точки «${why}» — «Где вышли»`);
  }
  // Загрузили (момент, точку, свой слот) и ушли, ничего не нажав, — «Продолжить» не должно предлагать загруженное
  r.press(r.clock.now + 1000);
  r.clock.now += 100;
  await r.applySave('{}');
  r.clock.now += 2000;
  assert.ok(!left(), 'после загрузки без игры');
  // Свой момент (P) — «Играть» начнёт с него сам
  r.press(r.clock.now + 1000);
  r.clock.now += 300;
  assert.ok(r.capture({ kind: 'mark' }));
  r.clock.now += 2000;
  assert.ok(!left(), 'после своего момента без игры');
  // Поиграли после — снова есть
  r.press(r.clock.now + 1000);
  r.clock.now += 2000;
  assert.ok(left(), 'поиграли после момента');
  // Загрузка своим меню игры — тот же счёт (хук extractSaveContents)
  assert.match(FIXES, /hook\(DataManager, 'extractSaveContents', \(orig\) => function \(\) \{\s*const r = orig\.apply\(this, arguments\);\s*stateAt = keptAt = Date\.now\(\);/);
});

// Меню ⚙ «Пульт» (rpg-fixes, MENU_LAYOUT): место и порядок пунктов — одним списком по id. Пункт, которого в списке нет, молча
// ушёл бы под «Ещё»: новый пункт должен встать в список сам
test('меню ⚙ (rpg-fixes, MENU_LAYOUT): у каждого пункта своё место, лишних в списке нет; плитки — в порядке макета; короткие подписи и разделы — на трёх языках', () => {
  const start = FIXES.indexOf('const MENU_LAYOUT = ');
  assert.ok(start > 0, 'MENU_LAYOUT в rpg-fixes.js');
  const layout = new Function(`return ${FIXES.slice(start + 'const MENU_LAYOUT = '.length, FIXES.indexOf('};', start) + 1)};`)();
  // «Отведи меня» (_sys_walk) — пункт, что добавляется и убирается вместе с меткой: объявлен как const menuItem
  const added = [...FIXES.matchAll(/(?:addMenuItem\(|menuItem = )\{\s*id: '(_sys_\w+)'/g)].map((m) => m[1]);
  const placed = Object.values(layout).flat();
  assert.deepStrictEqual([...placed].sort(), [...new Set(added)].sort());
  assert.strictEqual(new Set(placed).size, placed.length, 'пункт — в одном месте');
  assert.deepStrictEqual(layout.tiles, ['_sys_shot', '_sys_rewind', '_sys_clean', '_sys_hide', '_sys_hints', '_sys_walk', '_sys_cheat', '_sys_together']);
  assert.ok(layout.more.includes('_sys_keys'), 'справка по клавишам — под «Ещё»: девятая плитка дала бы третий ряд');
  assert.deepStrictEqual(layout.foot, ['_sys_home', '_sys_restart']);
  const code = FIXES.replace(/^\s*\/\/.*$/gm, '');
  for (const key of ['shot_short', 'rewind_short', 'clean_short', 'restart_short', 'menu_game', 'menu_screen', 'menu_more']) {
    assert.strictEqual((code.match(new RegExp(`\\b${key}: '`, 'g')) || []).length, 3, key);
  }
});

// Жесты на телефоне и мышь (rpg-fixes, setupTapToRead и setupMouseReading): код — прямо из файла, окно, движок и время —
// заглушки. События идут по слушателям в порядке подписки, stopImmediatePropagation останавливает следующих, как в браузере
function readingRig({ touchFirst = true, plugins = [] } = {}) {
  const start = FIXES.indexOf('    const BACKLOG_PLUGIN = ');
  const end = FIXES.indexOf('    // Без звука: M', start);
  assert.ok(start > 0 && end > start, 'жесты и мышь в rpg-fixes.js');
  const listeners = {};
  const calls = [];
  const state = { talking: true, open: false, clean: false, lists: [] };
  let clock = 1000;
  const timers = [];
  class Window_Selectable {}
  const window = { addEventListener: (t, f) => (listeners[t] = listeners[t] || []).push(f), $plugins: plugins, __rpgTouchEnabled: false, __rpgRelatch: () => calls.push('relatch') };
  const env = {
    window,
    // Круг джойстика — в левом нижнем углу, как на телефоне: 96×96 с 20 px от краёв
    document: { getElementById: (id) => (id === '_stick' ? { getBoundingClientRect: () => ({ left: 20, right: 116, top: 728, bottom: 824, width: 96, height: 96 }) } : null), addEventListener: () => {} },
    TOUCH_FIRST: touchFirst,
    OUR_UI: '#_sys_menu_container, #_mob_ctrl', OUR_LAYERS: '#_rewind, #_keys, #_hints, #_codehelp, #_whois, #_shot, #_goal, #_game_note',
    getComputedStyle: () => ({ pointerEvents: state.noStick ? 'none' : 'auto' }),
    isGameControl: () => false,
    talking: () => state.talking,
    asking: () => !!state.asking,
    cleanView: false,
    setClean: (on, note) => calls.push(['clean', on, note === undefined ? true : note]),
    linesBack: () => calls.push('back'),
    linesForward: () => calls.push('forward'),
    rewindShown: () => state.open,
    rewindTalk: () => state.open && state.talk,
    Input: { _currentState: {}, update() {} },
    requestAnimationFrame: () => 0,
    setTimeout: (f, ms) => { timers.push({ f, at: clock + ms }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].f = null; },
    setInterval: () => 0,
    clearInterval: () => {},
    performance: { now: () => clock },
    localStorage: { getItem: () => '1', setItem() {} },
    gameNote: (t) => calls.push(['note', t]),
    T: {},
    innerWidth: 800,
    SceneManager: { _scene: { _messageWindow: {}, _windowLayer: { get children() { return state.lists; } } } },
    Window_Selectable,
  };
  const names = Object.keys(env);
  const api = new Function(...names, `${FIXES.slice(start, end)}; return { touchGesture, wheelStep, setupTapToRead, setupMouseReading, listOpen, gamePlugin, BACKLOG_PLUGIN, HIDE_PLUGIN };`)(...names.map((k) => env[k]));
  api.setupMouseReading();
  api.setupTapToRead();
  // Время вперёд: таймеры, чей срок пришёл, срабатывают
  const wait = (ms) => {
    const until = clock + ms;
    for (const t of timers) if (t.f && t.at <= until) { clock = t.at; const f = t.f; t.f = null; f(); }
    clock = until;
  };
  const fire = (type, props = {}) => {
    const e = { type, isPrimary: true, pointerId: 1, pointerType: 'touch', button: 0, clientX: 400, clientY: 300, deltaX: 0, deltaY: 0, deltaMode: 0,
      target: { closest: () => null }, prevented: false, stopped: false, ...props };
    e.preventDefault = () => { e.prevented = true; };
    e.stopImmediatePropagation = () => { e.stopped = true; };
    for (const f of listeners[type] || []) { f(e); if (e.stopped) break; }
    return e;
  };
  // Палец: лёг в (x, y), через ms поднялся в (x2, y2)
  const finger = (x, y, x2, y2, ms) => {
    fire('pointerdown', { clientX: x, clientY: y });
    wait(ms);
    fire('pointermove', { clientX: x2, clientY: y2 });
    fire('pointerup', { clientX: x2, clientY: y2 });
  };
  return { ...api, env, state, calls, fire, finger, wait, Window_Selectable };
}

test('жесты (rpg-fixes, touchGesture): касание — короткое и на месте; вверх — заметно и почти отвесно; влево — не от самого правого края (там «Назад» Android); медленно или вкось — не жест', () => {
  const { touchGesture } = readingRig();
  const d = { x: 400, y: 300, at: 0 };
  assert.strictEqual(touchGesture(d, 405, 305, 200, 800), 'tap');
  assert.strictEqual(touchGesture(d, 405, 305, 500, 800), '', 'долгое касание — не «дальше» (его ведёт удержание)');
  assert.strictEqual(touchGesture(d, 410, 200, 300, 800), 'up');
  assert.strictEqual(touchGesture(d, 470, 230, 300, 800), '', 'вкось — не вверх');
  assert.strictEqual(touchGesture(d, 400, 200, 900, 800), '', 'медленно — не жест');
  assert.strictEqual(touchGesture(d, 400, 260, 300, 800), '', 'чуть-чуть — не жест');
  assert.strictEqual(touchGesture({ x: 600, y: 300, at: 0 }, 500, 310, 300, 800), 'left');
  assert.strictEqual(touchGesture({ x: 740, y: 300, at: 0 }, 640, 310, 300, 800), 'left', 'в 60 px от края — ещё наш');
  assert.strictEqual(touchGesture({ x: 790, y: 300, at: 0 }, 700, 310, 300, 800), '', 'от самого края — жест «Назад» системы, не наш');
  assert.strictEqual(touchGesture({ x: 600, y: 300, at: 0 }, 520, 380, 300, 800), '', 'влево вкось — не жест');
  assert.strictEqual(touchGesture({ x: 600, y: 300, at: 0 }, 610, 240, 300, 800), 'up', 'вверх — вверх');
});

test('колесо (rpg-fixes, wheelStep): мышь — шаг на щелчок; тачпад — один шаг на жест, с хвостом инерции; вбок — не шаг; Firefox — строками', () => {
  const { wheelStep } = readingRig();
  const s = { last: 0, sum: 0, done: false, stepAt: 0 };
  // Колесо мыши Chrome: deltaY 100, wheelDeltaY 120 — щелчок за щелчком
  assert.strictEqual(wheelStep(s, { deltaY: -100, wheelDeltaY: 120, deltaMode: 0 }, 1000), -1);
  assert.strictEqual(wheelStep(s, { deltaY: -100, wheelDeltaY: 120, deltaMode: 0 }, 1150), -1);
  assert.strictEqual(wheelStep(s, { deltaY: -100, wheelDeltaY: 120, deltaMode: 0 }, 1180), 0, 'свободный ход — не чаще 80 мс');
  assert.strictEqual(wheelStep(s, { deltaY: 100, wheelDeltaY: -120, deltaMode: 0 }, 1400), 1);
  // Тачпад: wheelDeltaY = −3 × deltaY, мелкие события подряд и инерция — шаг один
  const p = { last: 0, sum: 0, done: false, stepAt: 0 };
  const pad = (dy, at) => wheelStep(p, { deltaY: dy, wheelDeltaY: -3 * dy, deltaMode: 0 }, at);
  assert.strictEqual(pad(-4.5, 5000), 0, 'мелочь — ещё не шаг');
  assert.strictEqual(pad(-12, 5016), 0);
  assert.strictEqual(pad(-20, 5032), -1, 'набралось — шаг');
  let more = 0;
  for (let t = 5048; t < 6500; t += 16) more += Math.abs(pad(-25, t));
  assert.strictEqual(more, 0, 'хвост того же жеста — без шагов');
  assert.strictEqual(pad(-40, 7000), -1, 'после паузы — новый жест, новый шаг');
  assert.strictEqual(wheelStep(p, { deltaY: -5, deltaX: 40, wheelDeltaY: 15, deltaMode: 0 }, 9000), 0, 'вбок — не шаг');
  // Firefox: без wheelDeltaY; колесо — строками
  const f = { last: 0, sum: 0, done: false, stepAt: 0 };
  assert.strictEqual(wheelStep(f, { deltaY: -3, deltaMode: 1 }, 1000), -1);
});

test('жесты на телефоне (rpg-fixes, setupTapToRead): касание — «дальше», палец держат — пропуск, пока держат, вверх — картинка без текста, влево — прошлые реплики; не на реплике и вторым пальцем — ничего', () => {
  const r = readingRig();
  const cs = r.env.Input._currentState;
  r.finger(400, 300, 403, 302, 120);
  assert.strictEqual(cs.ok, true, 'короткое касание — «ОК»');
  cs.ok = false;
  // Держат: через 450 мс — пропуск, отпустили — снят, кнопка «Пропуск» (если включена) — снова
  r.fire('pointerdown', { clientX: 400, clientY: 300 });
  r.wait(300);
  assert.notStrictEqual(cs.rpgSkip, true, 'до 450 мс — ещё не пропуск');
  r.wait(200);
  assert.strictEqual(cs.rpgSkip, true, 'держат — пропуск');
  assert.ok(!('control' in cs), 'Ctrl игры не жмём: у неё на нём бывает своё (Saltmarsh прячет окно текста)');
  r.wait(3000);
  r.fire('pointerup', { clientX: 404, clientY: 301 });
  assert.strictEqual(cs.rpgSkip, false, 'отпустили — пропуск снят');
  assert.notStrictEqual(cs.ok, true, 'отпускание после удержания — не «дальше»');
  assert.ok(r.calls.includes('relatch'));
  // Вверх и влево
  r.finger(400, 400, 405, 300, 200);
  assert.deepStrictEqual(r.calls.at(-1), ['clean', true, true]);
  r.finger(700, 300, 600, 305, 200);
  assert.strictEqual(r.calls.at(-1), 'back');
  // Не на реплике (карта, выбор) — ни «дальше», ни жестов, ни пропуска
  const before = r.calls.length;
  r.state.talking = false;
  r.finger(400, 300, 402, 301, 100);
  r.finger(400, 400, 405, 300, 200);
  r.fire('pointerdown');
  r.wait(600);
  r.fire('pointerup');
  assert.strictEqual(r.calls.length, before);
  assert.notStrictEqual(cs.ok, true);
  assert.notStrictEqual(cs.rpgSkip, true);
  r.state.talking = true;
  // Второй палец — жест не наш (два пальца — свои жесты)
  r.fire('pointerdown', { clientX: 400, clientY: 400 });
  r.fire('pointerdown', { clientX: 500, clientY: 400, isPrimary: false, pointerId: 2 });
  r.wait(500);
  r.fire('pointerup', { clientX: 405, clientY: 300 });
  assert.strictEqual(r.calls.length, before);
  assert.notStrictEqual(cs.rpgSkip, true, 'второй палец до 450 мс — не пропуск');
  // «Касания по игре» включены — касания у самой игры
  r.env.window.__rpgTouchEnabled = true;
  r.finger(400, 300, 402, 301, 100);
  r.finger(400, 400, 405, 300, 200);
  assert.strictEqual(r.calls.length, before);
  assert.notStrictEqual(cs.ok, true);
});

test('жесты на телефоне (rpg-fixes, setupTapToRead): на круге джойстика и рядом (24 px) — только касание «дальше»: палец там лежит и толкает его; вся остальная его зона — экран со всеми жестами', () => {
  const r = readingRig();
  const cs = r.env.Input._currentState;
  const stick = { closest: (sel) => (sel.includes('#_stick_zone') ? {} : null) };
  // Короткое касание по джойстику — «дальше», как раньше
  r.fire('pointerdown', { clientX: 68, clientY: 776, target: stick });
  r.wait(120);
  r.fire('pointerup', { clientX: 70, clientY: 777, target: stick });
  assert.strictEqual(cs.ok, true);
  cs.ok = false;
  // Большой палец лежит на джойстике (или в 16 px над ним) во время реплики — пропуск не включается
  for (const clientY of [776, 712]) {
    r.fire('pointerdown', { clientX: 68, clientY, target: stick });
    r.wait(2000);
    assert.notStrictEqual(cs.rpgSkip, true, 'держат на джойстике — не пропуск');
    r.fire('pointerup', { clientX: 69, clientY, target: stick });
  }
  // Толкнули вверх или влево — не «без текста» и не перемотка
  const before = r.calls.length;
  r.fire('pointerdown', { clientX: 68, clientY: 776, target: stick });
  r.wait(200);
  r.fire('pointerup', { clientX: 70, clientY: 656, target: stick });
  r.fire('pointerdown', { clientX: 130, clientY: 776, target: stick });
  r.wait(200);
  r.fire('pointerup', { clientX: 10, clientY: 780, target: stick });
  assert.strictEqual(r.calls.length, before);
  assert.notStrictEqual(cs.ok, true);
  // Невидимая зона джойстика накрывает почти половину картинки: там те же жесты, что справа
  r.fire('pointerdown', { clientX: 120, clientY: 420, target: stick });
  r.wait(500);
  assert.strictEqual(cs.rpgSkip, true, 'держат слева на картинке — пропуск');
  r.fire('pointerup', { clientX: 121, clientY: 420, target: stick });
  r.fire('pointerdown', { clientX: 120, clientY: 420, target: stick });
  r.wait(200);
  r.fire('pointerup', { clientX: 124, clientY: 320, target: stick });
  assert.deepStrictEqual(r.calls.at(-1), ['clean', true, true], 'вверх слева — картинка без текста');
  cs.rpgSkip = false;
  // Вне джойстика держать — по-прежнему пропуск
  r.fire('pointerdown', { clientX: 600, clientY: 300 });
  r.wait(500);
  assert.strictEqual(cs.rpgSkip, true);
  r.fire('pointerup', { clientX: 600, clientY: 300 });
  // Вопрос ещё печатается: касание дописывает его, а «ОК» не жмёт — в том же кадре он ответил бы на открывшийся выбор
  r.state.asking = true;
  cs.ok = false;
  r.finger(600, 300, 600, 300, 100);
  assert.deepStrictEqual([cs.ok, r.env.SceneManager._scene._messageWindow._showFast], [false, true]);
  r.state.asking = false;
  // Реплика на полной картинке: джойстика не видно — и его угол такой же экран, как всё остальное
  r.state.noStick = true;
  cs.rpgSkip = false;
  r.fire('pointerdown', { clientX: 68, clientY: 776 });
  r.wait(500);
  assert.strictEqual(cs.rpgSkip, true);
  r.fire('pointerup', { clientX: 68, clientY: 776 });
});

test('мышь в игре (rpg-fixes, setupMouseReading): на реплике колесо вверх — прошлые реплики, правая кнопка — картинка без текста, пока держат; вниз, список, бэклог или «спрятать окно» игры — её', () => {
  const r = readingRig({ touchFirst: false });
  const up = r.fire('wheel', { deltaY: -100, wheelDeltaY: 120 });
  assert.strictEqual(r.calls.at(-1), 'back');
  assert.ok(up.prevented && up.stopped, 'колесо вверх игре не уходит');
  const down = r.fire('wheel', { deltaY: 100, wheelDeltaY: -120 });
  assert.ok(!down.prevented && !down.stopped, 'вниз — игре');
  // Плёнка открыта — колесо листает её; вниз — вперёд
  r.state.open = true;
  r.wait(300);
  r.fire('wheel', { deltaY: 100, wheelDeltaY: -120 });
  assert.strictEqual(r.calls.at(-1), 'forward');
  // «Реплики» списком: щелчок колеса — на реплику, тачпад прокручивает сам, а хвост жеста, который перемотку открыл, гасится
  const pad = () => r.fire('wheel', { deltaY: -40, wheelDeltaY: 120 });
  r.state.open = false;
  r.state.talk = true;
  r.wait(300);
  assert.ok(pad().stopped);
  assert.strictEqual(r.calls.at(-1), 'back', 'жест тачпада открыл');
  r.state.open = true;
  const opened = r.calls.length;
  for (let i = 0; i < 20; i++) { r.wait(16); assert.ok(pad().prevented, 'хвост того же жеста список не уводит'); }
  r.wait(300);
  for (let i = 0; i < 5; i++) { assert.ok(!pad().prevented, 'новый жест — прокрутка браузера'); r.wait(16); }
  assert.strictEqual(r.calls.length, opened);
  r.fire('wheel', { deltaY: -100, wheelDeltaY: 120 });
  assert.strictEqual(r.calls.at(-1), 'back', 'колесо мыши — по реплике');
  r.state.open = r.state.talk = false;
  // Правая кнопка: картинка без текста без подсказки внизу (отпустят — вернётся); касание и левая — не она
  const rmb = r.fire('pointerdown', { pointerType: 'mouse', button: 2 });
  assert.deepStrictEqual(r.calls.at(-1), ['clean', true, false]);
  assert.ok(rmb.stopped, 'правая кнопка игре не уходит');
  const n = r.calls.length;
  r.fire('pointerdown', { pointerType: 'mouse', button: 0 });
  r.fire('pointerdown', { pointerType: 'touch', button: 2 });
  assert.strictEqual(r.calls.length, n);
  // Активный список на экране — колесо и кнопка его
  const list = new r.Window_Selectable();
  Object.assign(list, { active: true, visible: true, isOpen: () => true });
  r.state.lists = [list];
  r.wait(300);
  assert.ok(!r.fire('wheel', { deltaY: -100, wheelDeltaY: 120 }).stopped);
  assert.ok(!r.fire('pointerdown', { pointerType: 'mouse', button: 2 }).stopped);
  list.active = false;
  // Не реплика — игре
  r.state.talking = false;
  r.wait(300);
  assert.ok(!r.fire('wheel', { deltaY: -100, wheelDeltaY: 120 }).stopped);
  assert.strictEqual(r.calls.length, n);
  // Свой журнал реплик у игры — колесо её; «спрятать окно» — правая кнопка её
  const g = readingRig({ touchFirst: false, plugins: [{ name: 'DarkPlasma_TextLog', status: true }, { name: 'MessageWindowHidden', status: true }, { name: 'MPP_MessageBacklog', status: false }] });
  assert.ok(!g.fire('wheel', { deltaY: -100, wheelDeltaY: 120 }).stopped);
  assert.ok(!g.fire('pointerdown', { pointerType: 'mouse', button: 2 }).stopped);
  for (const name of ['MPP_MessageBacklog', 'YEP_X_MessageBacklog', 'TMLogWindowMZ', 'NRP_MessageLog']) assert.match(name, g.BACKLOG_PLUGIN, name);
  for (const name of ['YEP_BattleEngineCore', 'BattleLogWindow', 'YEP_MessageCore']) assert.doesNotMatch(name, g.BACKLOG_PLUGIN, name);
  for (const name of ['MessageWindowHidden', 'HideMessageWindow']) assert.match(name, g.HIDE_PLUGIN, name);
  assert.doesNotMatch('YEP_MessageCore', g.HIDE_PLUGIN);
});

// «Экран не гаснет» без HTTPS (rpg-fixes, setupWakeLock): ролик с тишиной из касания — со звуком и без loop (иначе экран не
// держат), стоит, пока играет ролик игры, и через 10 минут без касаний; браузер не смог — строка в меню ⚙
function wakeRig({ wakeLock = null, touchFirst = true, play = () => Promise.resolve(), body = true } = {}) {
  const start = FIXES.indexOf('    function setupWakeLock() {');
  const end = FIXES.indexOf('\n    }\n', start) + 6;
  assert.ok(start > 0 && end > start, 'setupWakeLock в rpg-fixes.js');
  const win = {};
  const doc = {};
  const media = [];
  const menu = [];
  let tick = null;
  let clock = 1000;
  const video = { paused: true, ended: false, style: {}, attrs: {}, on: {}, plays: 0, currentTime: 0,
    setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(t, f) { this.on[t] = f; }, pause() { this.paused = true; } };
  const listen = (o) => (t, f) => (o[t] = o[t] || []).push(f);
  const env = {
    navigator: wakeLock ? { wakeLock } : {},
    TOUCH_FIRST: touchFirst,
    gameSettings: { get: () => false },
    talking: () => false,
    Input: { date: 0 },
    TouchInput: { date: 0 },
    Date: { now: () => clock },
    document: { visibilityState: 'visible', body: body ? { appendChild: (el) => media.push(el) } : null, createElement: () => video,
      querySelectorAll: () => media, addEventListener: listen(doc) },
    window: { addEventListener: listen(win) },
    _originalVideoPlay: function () { this.plays++; const p = play(); p.then(() => { this.paused = false; }, () => {}); return p; },
    addMenuItem: (item) => menu.push(item),
    closeMenu: () => {},
    gameNote: () => {},
    T: { awake_off: 'Экран может гаснуть', awake_why: 'почему' },
    setInterval: (f) => { tick = f; return 1; },
    setTimeout: (f) => f(),
  };
  const names = Object.keys(env);
  new Function(...names, `${FIXES.slice(start, end)}; setupWakeLock();`)(...names.map((k) => env[k]));
  const touch = () => (win.touchend || []).forEach((f) => f({ type: 'touchend', isTrusted: true }));
  return { video, media, menu, win, doc, touch, tick: () => tick && tick(), at: (ms) => { clock = ms; } };
}

test('экран не гаснет (rpg-fixes, setupWakeLock): без wakeLock на телефоне — ролик с тишиной из касания, со звуком и без loop; ролик игры и 10 минут без касаний его останавливают; не вышло — строка «Экран может гаснуть»', async () => {
  // При запуске — попытка без касания: браузер отказал (звук только из касания) — это ещё не «не может»
  const refused = () => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' }));
  let first = true;
  const r = wakeRig({ play: () => (first ? (first = false, refused()) : Promise.resolve()) });
  assert.strictEqual(r.video.plays, 1);
  await new Promise((res) => setImmediate(res));
  assert.deepStrictEqual(r.menu, [], 'отказ без касания — без строки в меню');
  r.touch();
  assert.strictEqual(r.video.plays, 2);
  assert.match(r.video.src, /^data:video\/mp4;base64,/);
  assert.ok(!r.video.muted && !r.video.loop, 'со звуком (в нём тишина) и без loop — иначе Safari экран не держит');
  assert.ok('playsinline' in r.video.attrs);
  await Promise.resolve();
  assert.strictEqual(r.video.paused, false);
  // По кругу — перемоткой
  r.video.currentTime = 0.6;
  r.video.on.timeupdate();
  assert.strictEqual(r.video.currentTime, 0);
  // Заиграл ролик игры — наш стоит; пока он идёт, касание наш не запускает
  const game = { paused: false, ended: false };
  r.media.push(game);
  r.doc.play.forEach((f) => f({ target: game }));
  assert.strictEqual(r.video.paused, true);
  r.touch();
  assert.strictEqual(r.video.plays, 2);
  game.paused = true;
  r.touch();
  assert.strictEqual(r.video.plays, 3);
  await Promise.resolve();
  // 10 минут без касаний — стоит
  r.at(1000 + 10 * 60e3 + 1);
  r.tick();
  assert.strictEqual(r.video.paused, true);
  assert.deepStrictEqual(r.menu, []);
  // Браузер отказал ролику и в касании — строка в меню ⚙ (под «Ещё»), один раз
  const no = wakeRig({ play: () => Promise.reject(Object.assign(new Error('x'), { name: 'NotSupportedError' })) });
  no.touch();
  await new Promise((res) => setImmediate(res));
  no.touch();
  await new Promise((res) => setImmediate(res));
  assert.deepStrictEqual(no.menu.map((i) => [i.id, i.label]), [['_sys_awake', 'Экран может гаснуть']]);
  // Страница ещё без body (rpg-fixes в head) — запуск не падает, ролик — с касанием
  const early = wakeRig({ body: false });
  assert.strictEqual(early.video.plays, 0);
  // Компьютер без wakeLock — ролика нет; с wakeLock — как раньше, без ролика
  const pc = wakeRig({ touchFirst: false });
  pc.touch();
  assert.strictEqual(pc.video.plays, 0);
  let asked = 0;
  const native = wakeRig({ wakeLock: { request: () => { asked++; return Promise.resolve({ addEventListener() {}, release: () => Promise.resolve() }); } } });
  native.touch();
  assert.ok(asked >= 1);
  assert.strictEqual(native.video.plays, 0);
});

test('жесты, мышь и «экран не гаснет» (rpg-fixes): новые слова — на трёх языках', () => {
  const code = FIXES.replace(/^\s*\/\/.*$/gm, '');
  for (const key of ['keys_touch', 'keys_touch_hide', 'clean_back_touch', 'hide_back_touch', 'keys_touch_hold', 'keys_touch_up', 'keys_touch_edge', 'keys_wheel', 'keys_rmb', 'gestures_hint', 'awake_off', 'awake_why']) {
    assert.strictEqual((code.match(new RegExp(`\\b${key}: '`, 'g')) || []).length, 3, key);
  }
  // В карточке «Клавиши» клавиша — рамкой: до « — » не длиннее 24 знаков
  for (const m of code.matchAll(/\bkeys_(?:wheel|rmb): '([^']+)'/g)) assert.match(m[1], /^[^—:]{1,24}? — /, m[1]);
});

test('закреп перед необратимым (rpg-fixes, noReturn): конец игры — всегда, титул — только в сцене, бой, сердце, сцена и переход не закрепляют; не зависит от уровня значков', () => {
  const line = /const noReturn = [^\n]*/.exec(FIXES);
  assert.ok(line, 'noReturn в rpg-fixes.js');
  const noReturn = new Function(`${line[0]}; return noReturn;`)();
  assert.strictEqual(noReturn(['over', null], false), true);
  assert.strictEqual(noReturn([null, 'title'], false), false, 'титул из меню — не закреп');
  assert.strictEqual(noReturn([null, 'title'], true), true, 'титул из сцены — закреп');
  for (const kind of ['battle', 'heart', 'scene', 'move', 'seen']) assert.strictEqual(noReturn([kind, null], true), false, kind);
  assert.strictEqual(noReturn(null, true), false);
  // Значки «Выкл» закреп не отключают: kinds считаются без учёта уровня, а badgesNow на «Выкл» молчит
  const hook = FIXES.slice(FIXES.indexOf('function pinWanted()'), FIXES.indexOf('const badgeSize = '));
  assert.match(hook, /choiceKindsNow\(\)/);
  assert.doesNotMatch(hook, /badgeLevel/);
  assert.match(FIXES, /wanted = pinWanted\(\);[\s\S]{0,900}autoPoint\('choice', question, key, wanted\)[\s\S]{0,120}if \(wanted\) lastChoice\.point\.then\(\(id\) => id && pinPoint\(id\)\);/);
  // Повторная смерть с тем же вопросом: отсечки по паузе и по тому же ключу для закрепа обойдены
  const auto = FIXES.slice(FIXES.indexOf('function autoPoint('), FIXES.indexOf('const point = post(body)'));
  assert.match(auto, /!force && now - \(lastAt\[why\] \|\| 0\) < GAP\[why\]/);
  assert.match(auto, /!force && key && lastKey\[why\] === key/);
});

test('закреп перед необратимым (rpg-fixes): новые слова — на трёх языках', () => {
  const code = FIXES.replace(/^\s*\/\/.*$/gm, '');
  for (const key of ['why_pin', 'why_pin_short', 'rewind_pinned', 'pin_saved']) {
    assert.strictEqual((code.match(new RegExp(`\\b${key}: '`, 'g')) || []).length, 3, key);
  }
  assert.strictEqual((code.match(/rewind_group: \{ lines: '/g) || []).length, 3, 'вкладки плёнки');
});

// Кодовые замки (rpg-fixes, раздел до setupCodeHelp): чистые функции — прямо из файла
function codeSection() {
  const start = FIXES.indexOf('    const LOCK_LOOK = ');
  const end = FIXES.indexOf('    function setupCodeHelp()', start);
  assert.ok(start > 0 && end > start, 'раздел кодовых замков в rpg-fixes.js');
  return new Function(`${FIXES.slice(start, end)}; return { lockCode, digitsIn, codeForms, codeHits };`)();
}

test('кодовые замки (rpg-fixes, lockCode): ввод числа, а рядом условие «равно» или «не равно» числу от трёх цифр, другой переменной или в скрипте, и через общее событие; короткое число, «больше», чужая переменная, далёкое условие и второй ввод — не замок', () => {
  const { lockCode } = codeSection();
  const list = ev([[0, 101, '', 0, 0, 2], [0, 401, 'Введите код'], [0, 103, 5, 4], [0, 111, 1, 5, 0, 4821, 0], [1, 401, 'Открыто'], [0, 411], [1, 401, 'Нет'], [0, 412], [0, 0]]);
  assert.deepStrictEqual(lockCode(list, 2), { varId: 5, digits: 4, want: 4821 });
  assert.strictEqual(lockCode(list, 1), null, 'не 103');
  const one = (...rows) => lockCode(ev([[0, 103, 5, 4], ...rows]), 0, [null, { id: 1, list: ev([[0, 111, 1, 5, 0, 1234, 0], [0, 0]]) }]);
  assert.deepStrictEqual(one([0, 111, 1, 5, 0, 4821, 5]), { varId: 5, digits: 4, want: 4821 }, '«не равно» — тоже проверка кода');
  assert.deepStrictEqual(one([0, 111, 1, 5, 1, 9, 0]), { varId: 5, digits: 4, ref: 9 }, 'код в другой переменной — берём в миг нажатия');
  assert.deepStrictEqual(one([0, 111, 12, '$gameVariables.value(5) === 712']), { varId: 5, digits: 4, want: 712 });
  assert.deepStrictEqual(one([0, 111, 12, '712 == $gameVariables.value( 5 )']), { varId: 5, digits: 4, want: 712 });
  assert.deepStrictEqual(one([0, 230, 30], [0, 117, 1]), { varId: 5, digits: 4, want: 1234 }, 'проверка в общем событии сразу после ввода');
  for (const [why, rows, digits = 4] of [
    ['число меньше трёх цифр', [[0, 111, 1, 5, 0, 42, 0]]],
    ['ввод на две цифры', [[0, 111, 1, 5, 0, 42, 0]], 2],
    ['число длиннее ввода', [[0, 111, 1, 5, 0, 48210, 0]]],
    ['«больше или равно» — не код', [[0, 111, 1, 5, 0, 4821, 1]]],
    ['другая переменная', [[0, 111, 1, 6, 0, 4821, 0]]],
    ['в скрипте — другая переменная', [[0, 111, 12, '$gameVariables.value(15) === 4821']]],
    ['условие дальше двенадцати команд', [...Array(13).fill([0, 401, '…']), [0, 111, 1, 5, 0, 4821, 0]]],
    ['второй ввод числа раньше условия', [[0, 103, 6, 4], [0, 111, 1, 5, 0, 4821, 0]]],
  ]) assert.strictEqual(lockCode(ev([[0, 103, 5, digits], ...rows]), 0, []), null, why);
});

test('кодовые замки: цифры в тексте — числа от трёх цифр, с разделителями, широкие и группы длинного номера; запись журнала находится и в виде окна ввода (нули впереди), и как пишут; новые — первыми', () => {
  const { digitsIn, codeForms, codeHits } = codeSection();
  assert.deepStrictEqual(digitsIn('Код от сейфа: 4821.'), ['4821']);
  assert.deepStrictEqual(digitsIn('Номер ４８２１'), ['4821']);
  assert.deepStrictEqual(digitsIn('Нажми 4-8-2-1, потом 07 12'), ['4821', '0712']);
  assert.ok(['1234', '5678'].every((n) => digitsIn('Тел. 090-1234-5678').includes(n)));
  assert.deepStrictEqual(digitsIn('Возьми 12 яблок и 5 груш'), []);
  assert.deepStrictEqual(codeForms(4, 712), ['0712', '712']);
  assert.deepStrictEqual(codeForms(4, 4821), ['4821']);
  const log = [{ n: ['0712'], t: 'старая' }, { n: ['999'], t: 'другая' }, { n: ['712'], t: 'новая' }, null];
  assert.deepStrictEqual(codeHits(log, codeForms(4, 712)).map((x) => x.t), ['новая', 'старая']);
  assert.deepStrictEqual(codeHits(null, ['1']), []);
});

test('клавиши игры для «Ранее в игре» (rpg-fixes, ownGameKeys): действия её плагинов с подписями экранной панели; стандартные, наши, буквы «всей клавиатуры» и инструменты разработчика — нет', () => {
  const caps = FIXES.indexOf('    const KEY_CAPTION = ');
  const capsEnd = FIXES.indexOf('    function setupTouchControls()', caps);
  const start = FIXES.indexOf('    const KEY_NAMES = ');
  const end = FIXES.indexOf('    function setupKeysRelay()', start);
  assert.ok(caps > 0 && capsEnd > caps && start > 0 && end > start, 'подписи клавиш и ownGameKeys в rpg-fixes.js');
  const T = { cap_auto: 'авто', cap_skip: 'пропуск', cap_log: 'журнал', cap_hide: 'скрыть' };
  const Input = { keyMapper: { 13: 'ok', 32: 'msgHide', 65: 'messageAuto', 67: 'copy', 80: 'shot', 82: 'backlog', 83: 'quickSave', 87: 'W', 120: 'debug', 113: 'menu2' } };
  const keyHelp = [{ keyCode: 65 }];
  const own = new Function('T', 'Input', 'keyHelp', `${FIXES.slice(caps, capsEnd)}${FIXES.slice(start, end)}; return ownGameKeys;`)(T, Input, keyHelp);
  assert.deepStrictEqual(own(), [{ k: 'Space', c: 'скрыть' }, { k: 'R', c: 'журнал' }, { k: 'S', c: 'quick save' }]);
  // Экранная панель берёт те же подписи, а не свою копию
  assert.ok(/const CAPTION = KEY_CAPTION;/.test(FIXES) && /const STANDARD = KEY_STANDARD;/.test(FIXES));
});

// «Кто есть кто» в игре (rpg-fixes, setupWhois): код — прямо из файла; окно имени, данные и страница — заглушки
// --- «Кто есть кто» в игре и место П (rpg-fixes: setupPanelPlace, setupWhois) ---
// Куски прямо из файла, страница — маленькая подделка: элементы со своими классами, детьми и слушателями, окно с размерами
function fakePage({ width = 1440, height = 900, portrait = false } = {}) {
  const mk = (tag, className = '', text) => {
    const cls = new Set(String(className).split(' ').filter(Boolean));
    const on = {};
    let txt = text === undefined ? '' : String(text);
    const el = {
      tag, kids: [], style: {}, attrs: {}, on, isConnected: true, hidden: false, scrollHeight: 0, clientHeight: 0, clientWidth: 400, scrollTop: 0,
      classList: {
        contains: (c) => cls.has(c), add: (...c) => c.forEach((x) => cls.add(x)), remove: (...c) => c.forEach((x) => cls.delete(x)),
        toggle: (c, v) => { const want = v === undefined ? !cls.has(c) : !!v; if (want) cls.add(c); else cls.delete(c); return want; },
      },
      append(...k) { el.kids.push(...k.filter((x) => x !== null && x !== undefined)); },
      appendChild(x) { el.kids.push(x); return x; },
      prepend(...k) { el.kids.unshift(...k); },
      setAttribute(k, v) { el.attrs[k] = String(v); },
      getAttribute: (k) => el.attrs[k],
      addEventListener(t, f) { (on[t] = on[t] || []).push(f); },
      remove() { el.isConnected = false; },
      contains: () => false,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 440, height: 360, right: 440, bottom: 360 }),
    };
    Object.defineProperty(el, 'className', { get: () => [...cls].join(' '), set: (v) => { cls.clear(); String(v).split(' ').filter(Boolean).forEach((x) => cls.add(x)); } });
    Object.defineProperty(el, 'textContent', {
      get: () => txt + el.kids.map((k) => (typeof k === 'object' ? k.textContent : String(k))).join(''),
      set: (v) => { txt = String(v); el.kids = []; },
    });
    Object.defineProperty(el, 'innerHTML', { get: () => el.html || '', set: (v) => { el.html = String(v); el.kids = []; txt = ''; } });
    Object.defineProperty(el, 'firstChild', { get: () => el.kids[0] || null });
    return el;
  };
  // Найти потомков по классу; кнопку — по тексту
  const all = (el, c) => (typeof el !== 'object' || !el ? [] : [...(el.classList.contains(c) ? [el] : []), ...el.kids.flatMap((k) => all(k, c))]);
  const click = (el) => (el.on.click || []).forEach((f) => f({ target: el }));
  const listeners = {};
  const posted = [];
  const reserved = [];
  const html = { classList: mk('html').classList, style: { props: {}, setProperty(k, v) { this.props[k] = v; }, getPropertyValue(k) { return this.props[k] || ''; } } };
  const body = mk('body');
  const win = {
    innerWidth: width, innerHeight: height, __RPG: { hints: true },
    matchMedia: (q) => ({ matches: /portrait/.test(q) ? portrait : false }),
    addEventListener: (t, f) => (listeners[t] = listeners[t] || []).push(f),
    parent: { postMessage: (m) => posted.push(m) },
    __rpgReserve: (r) => reserved.push(r),
  };
  const doc = {
    createElement: (tag) => mk(tag), createTextNode: (x) => String(x),
    head: mk('head'), body: { appendChild: (el) => { body.kids.push(el); el.isConnected = true; } }, documentElement: html,
    getElementById: () => null, querySelector: () => null,
  };
  const fire = (type, props = {}) => {
    const e = { type, isPrimary: true, button: 0, cancelable: true, clientX: 150, clientY: 420, target: { closest: () => null }, stopped: false, ...props };
    e.preventDefault = () => {};
    e.stopImmediatePropagation = () => { e.stopped = true; };
    for (const f of listeners[type] || []) { f(e); if (e.stopped) break; }
    return e;
  };
  return { mk, all, click, listeners, posted, reserved, html, body, win, doc, fire };
}
// Замок места П как в файле: от «const PANEL_W» до setupModernViewport
function panelLock(page, { framed = false } = {}) {
  const start = FIXES.indexOf('    const PANEL_W = 440;');
  const end = FIXES.indexOf('    function setupModernViewport() {', start);
  assert.ok(start > 0 && end > start, 'место П в rpg-fixes.js');
  // upper — сколько слоёв (перемотка, меню ⚙) лежит поверх панели; menus — сколько раз закрывали меню
  const env = { window: page.win, document: page.doc, FRAMED: framed, closeMenu: () => { page.menus = (page.menus || 0) + 1; }, closeUpper: () => (page.upper > 0 ? !!page.upper-- : false) };
  const names = Object.keys(env);
  new Function(...names, `${FIXES.slice(start, end)}; setupPanelPlace();`)(...names.map((k) => env[k]));
  return page.win.__rpgPanel;
}

test('место П (rpg-fixes, __rpgPanel): одна панель за раз — новая закрывает прежнюю, шаг прячет её и возвращает; полоса 440 справа, на низком экране 320, шторка — по самой высокой, во весь экран игру не трогает', () => {
  const page = fakePage();
  const lock = panelLock(page, { framed: true });
  const log = [];
  const entry = (owner) => ({ owner, label: owner.toUpperCase(), leave: () => log.push(`leave ${owner}`), hide: () => log.push(`hide ${owner}`), show: () => log.push(`show ${owner}`) });
  lock.open(entry('cheats'));
  assert.deepStrictEqual(page.reserved.at(-1), { right: 440 }, 'компьютер — полоса 440');
  assert.ok(page.html.classList.contains('_rpg_pstrip'), 'полоса — ⚙, ⌨ и пульт спрятаны');
  assert.deepStrictEqual(page.posted.at(-1), { type: 'rpg:panel', open: true, right: 440, bottom: 0, own: false, full: false }, 'рамке — где панель');
  lock.open(entry('whois-card'));
  assert.deepStrictEqual(log, ['leave cheats'], 'новая панель закрывает прежнюю');
  assert.strictEqual(page.reserved.length, 1, 'место не дёргается: та же ширина');
  lock.open(entry('cheats'), { step: true });
  assert.strictEqual(lock.backOf('cheats'), 'WHOIS-CARD', '«‹ Имя» у шага');
  assert.deepStrictEqual(log.slice(1), ['hide whois-card']);
  assert.ok(lock.back());
  assert.deepStrictEqual(log.slice(2), ['leave cheats', 'show whois-card'], '«‹» — назад к карточке');
  assert.ok(lock.close());
  assert.deepStrictEqual(page.reserved.at(-1), {}, '× — место пустое');
  assert.ok(!page.html.classList.contains('_rpg_pstrip'));
  assert.strictEqual(lock.back(), false, 'закрывать нечего');
  // «Играть вместе» рисует рамка: она узнаёт, что панель в месте — её, и тогда, когда ширина та же, что у прежней
  lock.open(entry('hints'));
  lock.open(entry('together'));
  assert.deepStrictEqual(page.posted.at(-1), { type: 'rpg:panel', open: true, right: 440, bottom: 0, own: true, full: false }, 'на месте «Подсказок» — панель рамки');
  lock.close();
  // «Рядом» окошком на компьютере: места у картинки не просит, а рамка узнаёт, что угол под ⚙ занят
  lock.open({ ...entry('near'), over: () => true, corner: () => 372 });
  assert.deepStrictEqual(page.reserved.at(-1), {}, 'картинка на месте');
  assert.deepStrictEqual(page.posted.at(-1), { type: 'rpg:panel', open: true, right: 372, bottom: 0, own: false, full: false });
  // Окно передачи — поверх всего, без места и без угла: рамке всё равно знать, что панель открыта (стук ждёт числом)
  lock.open({ ...entry('trade'), over: () => true });
  assert.deepStrictEqual(page.posted.at(-1), { type: 'rpg:panel', open: true, right: 0, bottom: 0, own: false, full: false });
  lock.close();
  assert.strictEqual(page.posted.at(-1).open, false);
  // Escape при перемотке или меню ⚙ поверх панели — им, а панель остаётся; под ними никого — клавишу слушают сами панели
  lock.open(entry('cheats'));
  page.upper = 1;
  assert.ok(page.fire('keydown', { key: 'Escape' }).stopped && lock.top() === 'cheats', 'сняли верхнее');
  assert.ok(!page.fire('keydown', { key: 'Escape' }).stopped, 'дальше — панели');
  lock.close();
  // Телефон лёжа: полоса 320; стоя — шторка, высота — по самой высокой из открытых, во весь экран (0) — игру не трогаем
  page.win.innerWidth = 844; page.win.innerHeight = 390;
  lock.open(entry('hints'));
  assert.deepStrictEqual(page.reserved.at(-1), { right: 320 });
  lock.close();
  const tall = fakePage({ width: 390, height: 844, portrait: true });
  const lk = panelLock(tall, { framed: true });
  lk.open(entry('hints'));
  lk.size('hints', 422);
  assert.deepStrictEqual(tall.reserved.at(-1), { bottom: 422 });
  assert.ok(tall.html.classList.contains('_rpg_psheet'));
  lk.open(entry('whois-card'), { step: true });
  lk.size('whois-card', 362);
  assert.deepStrictEqual(tall.reserved.at(-1), { bottom: 422 }, 'шаг ниже — шторка той же высоты: игра не прыгает');
  lk.size('whois-card', 0);
  assert.deepStrictEqual(tall.reserved.at(-1), {}, 'во весь экран — игру не трогаем');
  assert.strictEqual(tall.posted.at(-1).full, true, 'рамке — тоже: её значок прячется, как ⚙');
  // Клавиатура подняла шторку: ⚙ и значок спрятаны, пока она у этой панели; закрылась панель с клавиатурой — у прежней ⚙ на месте
  lk.size('whois-card', 362);
  lk.cover(true);
  assert.deepStrictEqual([tall.html.classList.contains('_rpg_pfull'), tall.posted.at(-1).full, tall.posted.at(-1).bottom], [true, true, 422]);
  lk.back();
  assert.deepStrictEqual([lk.top(), tall.html.classList.contains('_rpg_pfull'), tall.posted.at(-1).full], ['hints', false, false]);
  // Другая панель вместо прежних — место по её высоте, а не по самой высокой из закрытых
  lk.open({ ...entry('near'), h: 170 });
  assert.deepStrictEqual(tall.reserved.at(-1), { bottom: 170 });
  // Меню ⚙ над шторкой и поворот: шторка стала полосой — меню под ней не видно, закрыто. Панель рамки просит место и при повороте, а
  // полосой становится не всегда: место П меню при ней не трогает
  const turn = (portrait) => { Object.assign(tall.win, { innerWidth: portrait ? 390 : 844, innerHeight: portrait ? 844 : 390, matchMedia: () => ({ matches: portrait }) }); tall.fire('resize'); };
  const was = tall.menus;
  turn(false);
  assert.ok(tall.menus > was && tall.html.classList.contains('_rpg_pstrip'));
  const menus = tall.menus;
  lk.open(entry('together'));
  turn(true);
  turn(false);
  assert.strictEqual(tall.menus, menus);
});

// Снятие кодов окна (msgText) — настоящее, из файла: лист героини несёт \C[2] и \V[n]
const MSG_TEXT = new Function(`${FIXES.match(/^ {4}const msgText = .*$/m)[0]}; return msgText;`)();
// setupWhois на подделке: люди — ответ сервера, окно имени — с именем name, реплика допечатана (typing: false).
// clock — свои часы и таймеры (runTimers): повторы picsPending без настоящих 2 с; ответ сервера тогда — новые записи, как по сети
function whoisRig({ people, name = 'リゼ', noSpoil = false, typing = false, settings = {}, lock = true, vars = {}, next = null, picsPending = 0, framed = true, map = 12, clock = null } = {}) {
  const start = FIXES.indexOf('    // --- Пиксельный бюст вместо силуэта ---');
  const end = FIXES.indexOf('    // --- Клавиши самой игры', start);
  assert.ok(start > 0 && end > start, 'setupWhois в rpg-fixes.js');
  const page = fakePage();
  const panel = lock ? panelLock(page) : null;
  const intervals = [];
  const asked = [];
  const notes = [];
  const store = { ...settings };
  const nameWin = { _name: name };
  const msg = { _textState: typing ? {} : null };
  // Окно ответов слева: лежит там же, где имя
  class Window_Selectable {}
  const list = Object.assign(new Window_Selectable(), { active: false });
  const T = new Proxy({ whois: 'Who', close: 'Close', hints_back: 'Hints', goal_show: 'Show the way', whois_loading: '…', whois_all_title: 'All people', whois_met_title: 'Met',
    whois_all_link: 'All', whois_grp: { main: 'Main', scenes: 'With scenes', minor: 'Minor' }, whois_roles: (n) => `Unnamed: ${n}`, whois_more: (n) => `and ${n} more`,
    whois_unmet: (n) => `Not met: ${n}`, whois_empty: 'Nobody yet', whois_scenes: (n) => `${n} scenes`, whois_found: (n) => `${n} found`, whois_nums: { f: 'Her numbers', m: 'His', x: 'Numbers' },
    whois_next_h: { f: 'Next with her', m: 'Next with him', x: 'Next' }, whois_next_at: (p, n) => `Next scene — ${p}: ${n}`, whois_next: (n) => `Next scene: ${n}`, whois_next_free: 'just go',
    whois_need: { var: (n) => `${n.name} from ${n.want}`, other: (n) => n.name }, whois_now: (v) => `you have ${v}`, whois_here_map: { f: 'She is here', m: 'He is here', x: 'Here' },
    whois_scenes_btn: { f: 'Her scenes', m: 'His scenes', x: 'Scenes' }, whois_no_found: { f: 'None found', m: 'None found', x: 'None found' },
    whois_speaking: 'speaking', whois_new: { f: 'new', m: 'new', x: 'new' }, whois_ready: { f: 'ready', m: 'ready', x: 'ready' }, whois_tap_hint: 'Tap the name', whois_start: 'From the start', whois_from_game: 'From the game' }, { get: (t, k) => (k in t ? t[k] : String(k)) });
  const goalSet = [];
  page.win.__rpgGoal = { can: (s) => s.map === map, set: (s) => { goalSet.push(s); return true; } };
  page.win.__rpgOpenCheats = (o) => { page.cheats = o; };
  const env = {
    GAME_ID: 'G', window: page.win, location: { search: noSpoil ? '?nospoil=1' : '' }, UI_TEXT: { en: T }, T,
    hintsGet: async (u) => {
      asked.push(u);
      if (/\/next\?/.test(u)) return next || { none: true };
      return { people: clock ? JSON.parse(JSON.stringify(people)) : people, ...(asked.filter((x) => /^\/people\?/.test(x)).length <= picsPending ? { picsPending: true } : {}) };
    },
    hintsUrl: (u) => u, msgText: MSG_TEXT,
    SceneManager: { _scene: { _nameBoxWindow: nameWin, _messageWindow: msg, _windowLayer: { children: [list] } } }, Window_Selectable,
    winShown: (w) => w === nameWin || w === list,
    pageRectOf: () => ({ left: 100, top: 400, width: 56, height: 29 }),
    $gameMessage: { speakerName: () => '', faceName: () => '', faceIndex: () => 0, allText: () => 'Huff... Huff...' },
    $gameVariables: { value: (v) => vars[v] },
    $gameMap: { mapId: () => map },
    mkEl: page.mk, styleCodeWhois: () => {}, icon: (n) => n, keepInside: () => {}, document: page.doc,
    setInterval: (f) => { intervals.push(f); return intervals.length; }, clearInterval: () => {}, requestAnimationFrame: (f) => f(),
    OUR_UI: '#_sys_menu_container, #_mob_ctrl', OUR_LAYERS: '#_rewind, #_keys, #_hints, #_codehelp, #_whois, #_shot, #_goal, #_game_note', uppers: [], FRAMED: framed, cleanView: false,
    gameSettings: { get: (k) => store[k], set: (k, v) => { store[k] = v; } }, gameNote: (t) => notes.push(t), hintWaits: () => !!page.waits, sheetDrag: () => {},
    Graphics: { width: 816 }, localStorage: { getItem: () => null, setItem: () => {} },
  };
  const timers = [];
  if (clock) Object.assign(env, { setTimeout: (f) => { timers.push(f); return timers.length; }, clearTimeout: () => {}, Date: { now: () => clock.now } });
  const keys = Object.keys(env);
  new Function(...keys, `${FIXES.slice(start, end)}; setupWhois();`)(...keys.map((k) => env[k]));
  const flush = async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r)); };
  const tick = async () => { intervals.forEach((f) => f()); await new Promise((r) => setImmediate(r)); };
  // Сработать всем таймерам, что стоят сейчас (новые, что они поставят, ждут следующего раза)
  const runTimers = async () => { timers.splice(0).forEach((f) => f()); await flush(); };
  const shell = () => page.body.kids.find((k) => k.attrs && k.id === '_whois') || page.body.kids.find((k) => k.classList && k.classList.contains('_rpg_place'));
  const open = () => { const p = shell(); return !!p && p.style.display !== 'none'; };
  const press = (target, at = {}) => { const down = page.fire('pointerdown', { ...(target ? { target } : {}), ...at }); page.fire('pointerup', { ...(target ? { target } : {}), ...at }); return down; };
  return { page, panel, intervals, asked, notes, store, nameWin, msg, list, goalSet, tick, flush, runTimers, timers, shell, open, press, W: page.win.__rpgWhois };
}
const texts = (page, el, c) => page.all(el, c).map((x) => x.textContent);

test('«Кто есть кто» в игре (rpg-fixes, setupWhois): окно имени над допечатанной репликой открывает карточку в месте П; печатается — касание игре; наши окна поверх и зона джойстика — как раньше; цель от 44 px; выключатель гасит', async () => {
  const people = [{ id: 'a', src: 'リゼ', name: 'Lise', met: true, gender: 'f' }];
  const rig = whoisRig({ people });
  await rig.tick();
  // Окно имени 56×29 — касание чуть выше него (зона 44 px растёт вверх) всё равно открывает карточку, а игре не уходит
  assert.ok(rig.press(null, { clientY: 390 }).stopped, 'зона 44 px');
  assert.ok(rig.open(), 'карточка открыта');
  assert.strictEqual(rig.panel.top(), 'whois-card');
  assert.deepStrictEqual(rig.page.reserved.at(-1), { right: 440 }, 'игра уменьшилась под карточку');
  // Касание по игре закрывает быструю карточку и реплику не листает
  assert.ok(rig.press().stopped);
  assert.ok(!rig.open());
  assert.deepStrictEqual(rig.page.reserved.at(-1), {});
  // Наши окна поверх окна имени: перемотка, «?» у числа, клавиши — нажатие им
  const over = (id) => ({ closest: (sel) => (sel.split(', ').includes(id) ? {} : null) });
  for (const id of ['#_rewind', '#_codehelp', '#_keys', '#_hints', '#_sys_menu_container']) {
    assert.ok(!rig.press(over(id)).stopped, `${id}: нажатие — ему`);
    assert.ok(!rig.open(), `${id}: карточка под ним не открылась`);
  }
  // Зона джойстика (на телефоне она над окном имени) — это игра
  assert.ok(rig.press({ closest: (sel) => (/#_mob_ctrl|#_stick_zone/.test(sel) ? {} : null) }).stopped);
  assert.ok(rig.open());
  // Enter при быстрой карточке — закрыть, не листать
  const enter = rig.page.fire('keydown', { key: 'Enter', code: 'Enter' });
  assert.ok(enter.stopped && !rig.open());
  // Реплика ещё печатается — касание игре (дописать)
  rig.msg._textState = {};
  assert.ok(!rig.press().stopped);
  assert.ok(!rig.open());
  rig.msg._textState = null;
  // Ответы слева лежат поверх окна имени — касание строки им, а не карточке
  rig.list.active = true;
  assert.ok(!rig.press().stopped);
  assert.ok(!rig.open());
  rig.list.active = false;
  // Выключатель «Нажатие на имя открывает карточку»
  rig.store.nameTap = false;
  assert.ok(!rig.press().stopped);
  assert.ok(!rig.open());
});

test('«Кто есть кто» в игре: окно имени узнаёт все написания, мысли и голос — и он встречен; картинки ещё собираются — второй запрос через 2 с', async () => {
  const people = [
    { id: 'a', src: 'リゼ', name: 'Lise', met: false, spell: ['Lisé'], gender: 'f' },
    { id: 'b', src: 'ケイン', name: 'Kain', met: false, aka: [{ src: 'ケインの心の声', name: 'Kain (thoughts)', how: 'thought' }], gender: 'f' },
    { id: 'c', src: 'トボ', name: 'Tobo', met: false, spell: ['Herb DoctorTobo'], gender: 'm' },
  ];
  const rig = whoisRig({ people, name: 'ケインの心の声', picsPending: 1 });
  await rig.tick();
  await rig.tick();
  assert.deepStrictEqual(rig.page.win.__rpgWhoNow(), { id: 'b', src: 'ケイン' }, 'мысли — её');
  for (const [said, id] of [['Lisé', 'a'], ['Herb Doctor Tobo', 'c'], ['LISE', 'a']]) {
    rig.nameWin._name = said;
    assert.strictEqual(rig.page.win.__rpgWhoNow().id, id, said);
  }
  const before = rig.asked.filter((u) => /^\/people\?/.test(u)).length;
  await new Promise((r) => setTimeout(r, 2100));
  assert.strictEqual(rig.asked.filter((u) => /^\/people\?/.test(u)).length, before + 1, 'picsPending — переспросили');
  // «Все люди»: встреченные по окну имени — уже не силуэтом
  rig.W.openList();
  await rig.tick();
  const faces = rig.page.all(rig.shell(), '_w_face');
  assert.ok(faces.length >= 3 && faces.every((f) => f.classList.contains('_px')), 'кто говорил — встречен: бюст, не силуэт');
});

test('«Кто есть кто» в игре: список — «Все люди игры» с группами и безымянными одной строкой, без «Пока никого»; под замком — «Кого встретили», только встреченные и сколько ещё нет', async () => {
  const people = [
    { id: 'a', src: 'Greta', name: 'Greta', met: true, group: 'main', scenes: 200 },
    { id: 'b', src: 'Vesna', name: 'Vesna', met: true, group: 'main', scenes: 43 },
    { id: 'c', src: 'Hanamori', name: 'Hanamori', met: false, group: 'scenes', scenes: 25 },
    { id: 'd', src: 'Tobo', name: 'Tobo', met: false, group: 'minor' },
    { id: 'e', src: '兵士', name: 'Soldier', met: true, nameless: true },
    { id: 'f', src: '村人', name: 'Villager', met: false, nameless: true },
  ];
  const rig = whoisRig({ people });
  rig.W.openList();
  await rig.tick();
  const shell = rig.shell();
  assert.deepStrictEqual(texts(rig.page, shell, '_w_ltitle'), ['All people4'], 'без замка — все, число без безымянных');
  assert.deepStrictEqual(texts(rig.page, shell, '_w_grp'), ['Main2', 'With scenes1', 'Minor1']);
  assert.deepStrictEqual(texts(rig.page, shell, '_w_sub'), [], '«Пока никого» и «Ещё не встретили» без замка не нужны');
  const roles = rig.page.all(shell, '_w_roles');
  assert.strictEqual(roles.length, 1);
  assert.match(roles[0].textContent, /^Unnamed: 2Soldier, Villager/);
  const locked = whoisRig({ people, noSpoil: true });
  locked.W.openList();
  await locked.tick();
  const box = locked.shell();
  assert.deepStrictEqual(texts(locked.page, box, '_w_ltitle'), ['Met2']);
  assert.deepStrictEqual(texts(locked.page, box, '_w_grp'), ['Main2'], 'невстреченных нет и в группах');
  assert.deepStrictEqual(texts(locked.page, box, '_w_sub'), ['Not met: 3']);
  // Строка — к карточке шагом «‹ All»
  locked.panel.open({ owner: 'hints', label: 'Hints' });
  locked.W.openList();
  await locked.tick();
  locked.page.click(locked.page.all(locked.shell(), '_w_row')[0]);
  assert.strictEqual(locked.panel.top(), 'whois-card');
  assert.strictEqual(locked.panel.backOf('whois-card'), 'Met');
  assert.ok(locked.panel.back());
  assert.strictEqual(locked.panel.top(), 'whois-list', '«‹» — к списку');
});

// Пиксельный бюст: копия frontend/src/avatarGrid.js в rpg-fixes. Один и тот же набор ожидаемых полос — здесь и во
// frontend/tests/unit/avatarGrid.test.js: число полос и FNV-1a от их JSON. Разошлись копии — падают оба теста
const AVATAR_EXPECT = [['Vesna', 'f', { role: '', n: 35, h: 2854944808 }], ['衛兵', '', { role: 'guard', n: 32, h: 2448365679 }], ['Tobo', 'm', { role: '', n: 30, h: 2920499010 }]];
const fnvOf = (s) => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; } return h; };
test('пиксельный бюст (rpg-fixes, avatarOf): копия avatarGrid.js библиотеки — те же полосы на три имени', () => {
  const start = FIXES.indexOf('    const avatarOf = (() => {');
  const end = FIXES.indexOf('    // --- «Кто есть кто» прямо в игре ---', start);
  assert.ok(start > 0 && end > start);
  const avatarOf = new Function(`${FIXES.slice(start, end)}; return avatarOf;`)();
  for (const [src, gender, want] of AVATAR_EXPECT) {
    const a = avatarOf(src, gender);
    assert.deepStrictEqual({ role: a.role, n: a.rects.length, h: fnvOf(JSON.stringify(a.rects)) }, want, src);
  }
});

test('«Кто есть кто» в игре: карточка — числа персонажа живые из $gameVariables с изменением, строка — чит-меню шагом с её именем; «Что дальше с ней» и одна «Показать путь»; «Её сцены» — галерея над игрой', async () => {
  const p = { id: 'm', src: 'Vesna', name: 'Весна', met: true, gender: 'f', role: 'спутница', scenes: 43, found: 5, start: ['Сбежала из тюрьмы.'],
    stats: [{ v: 25, name: 'Trust (Vesna)', label: 'Доверие' }, { v: 26, name: 'Gold (Vesna)', label: 'Деньги' }, { v: 27, name: 'Friendship (Vesna)', label: 'Дружба' }], at: ['m3e1', 'm12e7'] };
  const vars = { 25: 2, 26: 40 };
  const rig = whoisRig({ people: [p], name: 'Vesna', vars, next: { ev: 'm12e3p1', sure: true, at: { map: 'Больница', id: 12, event: 'Врач', seen: true }, need: [{ kind: 'var', name: 'доверие', want: 3, now: 2 }] } });
  await rig.tick();
  rig.press();
  await rig.tick();
  const shell = rig.shell();
  assert.deepStrictEqual(texts(rig.page, shell, '_w_name'), ['Vesna'], 'имя — как в окне имени');
  assert.deepStrictEqual(texts(rig.page, shell, '_w_count'), ['43 scenes, 5 found']);
  assert.deepStrictEqual(texts(rig.page, shell, '_w_ftext'), ['Сбежала из тюрьмы.']);
  vars[25] = 3;
  rig.intervals.at(-1)();
  const nums = rig.page.all(shell, '_w_num');
  assert.deepStrictEqual(nums.map((n) => n.textContent), ['Доверие3+1', 'Деньги40', 'Дружба'], 'живые и с изменением; значения ещё нет — одна подпись');
  vars[26] = 45;
  rig.intervals.at(-1)();
  assert.strictEqual(nums[1].textContent, 'Деньги45+5', 'второе число — тоже живое');
  rig.page.click(nums[0]);
  assert.deepStrictEqual(rig.page.cheats, { query: 'Vesna', step: true });
  assert.deepStrictEqual(texts(rig.page, shell, '_w_ntext'), ['Next scene — Больница: доверие from 3, you have 2']);
  assert.ok(rig.asked.some((u) => u === '/people/m/next?lang=en'));
  const path = rig.page.all(shell, '_w_path');
  assert.strictEqual(path.length, 1, 'одна «Показать путь»');
  rig.page.click(path[0]);
  assert.deepStrictEqual(rig.goalSet, [{ map: 12, ev: 3, name: 'Врач' }], 'к событию сцены на этой карте');
  assert.ok(!rig.open(), 'цель встала — карточка закрылась');
  rig.press();
  await rig.tick();
  rig.page.click(rig.page.all(rig.shell(), '_w_main')[0]);
  assert.deepStrictEqual(rig.page.posted.at(-1), { type: 'rpg:gallery-open', id: 'm', name: 'Vesna', line: 'Huff... Huff...', cast: ['Vesna', 'Весна'] });
  // Под «Без спойлеров» и «найдено 0» — строка вместо кнопки; сцены нет на этой карте, но она здесь — путь к ней самой, своей строкой
  const none = whoisRig({ people: [{ ...p, found: 0 }], name: 'Vesna', vars, noSpoil: true, next: { ev: 'm40e1', sure: true, at: { map: 'Подвал', id: 40, seen: false }, need: [] } });
  await none.tick();
  none.press();
  await none.tick();
  assert.deepStrictEqual(texts(none.page, none.shell(), '_w_none'), ['None found']);
  const rows = none.page.all(none.shell(), '_w_nrow');
  assert.deepStrictEqual(rows.map((r) => none.page.all(r, '_w_ntext')[0].textContent), ['Next scene: just go', 'She is here'], 'где не были — место не называем; «Она здесь» — отдельно');
  assert.deepStrictEqual(rows.map((r) => none.page.all(r, '_w_path').length), [0, 1], '«Показать путь» — у строки, куда ведёт');
  none.page.click(none.page.all(none.shell(), '_w_path')[0]);
  assert.deepStrictEqual(none.goalSet, [{ map: 12, ev: 7, name: 'Vesna' }], 'к ней самой на этой карте');
});

test('«Кто есть кто» в игре: карточка другого человека, пока в окне имени чужое имя, — цель подписана её именем; «Её сцены» — имя того, кто говорит реплику', async () => {
  const people = [
    { id: 'm', src: 'Vesna', name: 'Vesna', met: true, gender: 'f', at: ['m12e7'] },
    { id: 'h', src: 'アイビー', name: 'Ivy', met: true, gender: 'f', scenes: 2, found: 0, at: ['m12e9'] },
  ];
  const rig = whoisRig({ people, name: 'Vesna' });
  await rig.tick();
  assert.strictEqual(rig.page.win.__rpgWhoNow().id, 'm', 'говорит Vesna');
  rig.W.openCard('h', 'list');
  await rig.flush();
  assert.deepStrictEqual(texts(rig.page, rig.shell(), '_w_name'), ['Ivy']);
  rig.page.click(rig.page.all(rig.shell(), '_w_main')[0]);
  assert.deepStrictEqual(rig.page.posted.at(-1), { type: 'rpg:gallery-open', id: 'h', name: 'Vesna', line: 'Huff... Huff...', cast: ['アイビー', 'Ivy'] }, 'пауза — на реплике Vesna, галерея — Ivy');
  rig.page.click(rig.page.all(rig.shell(), '_w_path')[0]);
  assert.deepStrictEqual(rig.goalSet, [{ map: 12, ev: 9, name: 'Ivy' }], 'цель — её именем');
});

test('«Кто есть кто» в игре: картинки собираются (picsPending) — один повтор раз в 2 с на всех, не дольше минуты; лица встают на место, панель не рисуется заново; /next — один раз', async () => {
  const people = [
    { id: 'm', src: 'Vesna', name: 'Vesna', met: true, gender: 'f', scenes: 3, found: 1, at: ['m12e7'] },
    { id: 'g', src: 'Tobo', name: 'Tobo', met: true, gender: 'm' },
  ];
  const clock = { now: 1e6 };
  const rig = whoisRig({ people, name: 'Vesna', picsPending: 99, clock });
  const asks = (re) => rig.asked.filter((u) => re.test(u)).length;
  rig.W.openList();
  await rig.flush();
  assert.strictEqual(asks(/^\/people\?/), 1);
  assert.strictEqual(rig.timers.length, 1, 'повтор поставлен');
  // Ещё кто-то спросил людей («Кто здесь», окно имени) — второй цепочки нет
  await rig.W.load(true);
  await rig.W.load(true);
  await rig.flush();
  assert.strictEqual(rig.timers.length, 1, 'повтор — один на всех');
  const row = rig.page.all(rig.shell(), '_w_row')[0];
  const face = rig.page.all(row, '_w_face')[0];
  assert.ok(face.classList.contains('_px'), 'пока без картинки — бюст');
  for (let i = 0; i < 5; i++) {
    if (i === 2) people[0].pic = { u: 'mel.png' };
    clock.now += 2000;
    await rig.runTimers();
  }
  assert.strictEqual(asks(/^\/people\?/), 3 + 5, 'раз в 2 с — по одному запросу');
  assert.strictEqual(rig.page.all(rig.shell(), '_w_row')[0], row, 'список не рисовался заново: прокрутка и «⌄» на месте');
  assert.ok(!face.classList.contains('_px'));
  assert.deepStrictEqual(face.kids.map((k) => [k.tag, k.src]), [['img', '/people/pic/mel.png']], 'картинка встала в то же лицо');
  // Карточка: /next — один раз, сколько бы ни приходили картинки и сколько бы раз её ни показывали снова
  rig.page.click(row);
  await rig.flush();
  const card = rig.page.all(rig.shell(), '_w_card')[0];
  for (let i = 0; i < 3; i++) { clock.now += 2000; await rig.runTimers(); }
  assert.strictEqual(rig.page.all(rig.shell(), '_w_card')[0], card, 'карточка не рисовалась заново');
  rig.W.openCard('g', 'list');
  rig.W.openCard('m', 'list');
  await rig.flush();
  assert.strictEqual(asks(/\/people\/m\/next/), 1, '/next — один раз на человека, пока карточка открыта');
  // Минута прошла — больше не спрашиваем
  clock.now += 60e3;
  await rig.runTimers();
  await rig.runTimers();
  assert.strictEqual(rig.timers.length, 0, 'не дольше минуты');
});

test('«Кто есть кто» в игре: «Кто здесь» — тот, кто говорит, первым и встреченные с событием на этой карте; невстреченных нет; «новая» — после прошлого открытия', async () => {
  const people = [
    { id: 'a', src: 'Lise', name: 'Lise', met: false, at: ['m5e1'] },
    { id: 'b', src: 'Lira', name: 'Lira', met: true, at: ['m12e2'], gender: 'f' },
    { id: 'c', src: 'Tarn', name: 'Tarn', met: false, at: ['m12e4'] },
    { id: 'd', src: 'Mia', name: 'Mia', met: true, at: ['m120e1'] },
    { id: 'e', src: 'Nemu', name: 'Nemu', met: true, at: ['m12e9'], gender: 'f', ready: true },
  ];
  const rig = whoisRig({ people, name: 'Lise', settings: { whoSeen: ['b'] } });
  await rig.tick();
  const here = rig.W.here(5);
  // Говорящая — первой и «говорит» (а не «новая», хотя тоже впервые); невстреченный Tarn с событием на карте — не показан
  assert.deepStrictEqual(here.map((x) => [x.p.id, !!x.speaking, !!x.fresh]), [['a', true, true], ['b', false, false], ['e', false, true]]);
  assert.deepStrictEqual(texts(rig.page, rig.W.hereFace(here[0]), '_w_hs'), ['speaking']);
  assert.deepStrictEqual(rig.store.whoSeen.sort(), ['a', 'b', 'd', 'e'], 'запомнили, кого видели');
  const face = rig.W.hereFace(here[2]);
  assert.strictEqual(rig.page.all(face, '_w_dot').length, 1, 'золотая точка: сцену можно открыть');
  assert.deepStrictEqual(texts(rig.page, face, '_w_hs'), ['new']);
  // Лицо открывает карточку шагом «‹ Подсказки»
  rig.panel.open({ owner: 'hints', label: 'Hints' });
  rig.page.click(face);
  assert.strictEqual(rig.panel.top(), 'whois-card');
  assert.strictEqual(rig.panel.backOf('whois-card'), 'Hints');
  // Касание по игре при карточке шагом — игре, панель остаётся
  assert.ok(!rig.press({ closest: () => null }, { clientY: 100 }).stopped);
  assert.strictEqual(rig.panel.top(), 'whois-card');
});

test('«Кто есть кто» в игре: тихая строка «Нажмите на имя» — один раз, при узнанном человеке и включённом нажатии', async () => {
  const people = [{ id: 'a', src: 'リゼ', name: 'Lise', met: true }];
  const rig = whoisRig({ people });
  await rig.tick();
  await rig.tick();
  await rig.tick();
  assert.deepStrictEqual(rig.notes, ['Tap the name']);
  const off = whoisRig({ people, settings: { nameTap: false } });
  await off.tick();
  await off.tick();
  assert.deepStrictEqual(off.notes, []);
  // Место занято (записка о жестах, карточка клавиш, меню ⚙) — ждёт своей очереди, а не стирает чужую строку
  const busy = whoisRig({ people });
  busy.page.waits = true;
  await busy.tick();
  await busy.tick();
  assert.deepStrictEqual(busy.notes, []);
  busy.page.waits = false;
  await busy.tick();
  assert.deepStrictEqual(busy.notes, ['Tap the name']);
});

test('«Назад» в библиотеке (rpg-fixes, rpg:leave-request): why back при открытой панели, меню ⚙ или перемотке снимает слой и отвечает rpg:stay; передача на другое устройство и старая рамка — уход', () => {
  const start = FIXES.indexOf('    function closeLayer() {');
  const end = FIXES.indexOf('    // «Выход» из самой игры', start);
  assert.ok(start > 0 && end > start);
  const listeners = [];
  const posted = [];
  let left = 0;
  let backs = 0;
  let menuOpen = true;
  const parent = { postMessage: (m) => posted.push(m) };
  const win = { parent, addEventListener: (t, f) => listeners.push(f), __rpgPanel: { back: () => (backs++ < 1) }, __rpgRewindShut: () => false };
  const env = {
    window: win, leaving: false, toLibrary: () => { left++; }, closeMenu: () => { menuOpen = false; },
    document: { getElementById: () => ({ classList: { contains: () => menuOpen } }) },
  };
  // «Картинка без текста» — поверх всего, а журнал подтормаживаний — ниже панелей
  let cleaned = 0;
  let logs = 0;
  Object.assign(env, { cleanView: true, setClean: () => { cleaned++; } });
  const names = Object.keys(env);
  const cut = new Function(...names, `${FIXES.slice(start, end)}; shutLog = () => window.shutLog(); return { textBack: () => { cleanView = false; } };`)(...names.map((k) => env[k]));
  win.shutLog = () => logs++ < 1;
  const ask = (why) => listeners.forEach((f) => f({ source: parent, data: { type: 'rpg:leave-request', ...(why ? { why } : {}) } }));
  ask('back');
  assert.deepStrictEqual([cleaned, menuOpen, posted.length, left], [1, true, 1, 0], 'текст вернулся, остальное на месте');
  cut.textBack();
  posted.length = 0;
  ask('back');
  assert.deepStrictEqual([menuOpen, posted.length, left], [false, 1, 0], 'меню ⚙ закрыто, игра осталась');
  ask('back');
  assert.deepStrictEqual([backs, posted.map((m) => m.type), left], [1, ['rpg:stay', 'rpg:stay'], 0], 'панель — шаг назад');
  ask('back');
  assert.deepStrictEqual([logs, left], [1, 0], 'журнал — последним');
  ask('back');
  assert.strictEqual(left, 1, 'закрывать нечего — уход');
  ask('handoff');
  ask();
  assert.strictEqual(left, 3, 'передача и старая рамка без why — уход, как раньше');
  // «Играть вместе» на виду: каждый Escape — ей (шаг назад, потом свернуть), пока рамка не скажет, что свернулась; дальше — игре
  posted.length = 0;
  const shown = (on) => listeners.forEach((f) => f({ source: parent, data: { type: 'rpg:tg-panel', on } }));
  const esc = () => { let taken = false; listeners.forEach((f) => f({ key: 'Escape', isTrusted: true, preventDefault() {}, stopImmediatePropagation() { taken = true; } })); return taken; };
  shown(true);
  assert.deepStrictEqual([esc(), esc(), posted.map((m) => m.type)], [true, true, ['rpg:tg-close', 'rpg:tg-close']]);
  shown(false);
  assert.strictEqual(esc(), false);
});

test('«Её сцены» (rpg-fixes, rpg:hold): галерея над игрой держит игру и звук, закрыли — отпускает; «Скрыть» поверх не включает звук раньше времени', () => {
  const start = FIXES.indexOf('    const holds = new Set();');
  const end = FIXES.indexOf('    // ============================================================================\n    // «СКРЫТЬ»', start);
  assert.ok(start > 0 && end > start);
  const listeners = [];
  const ctx = { state: 'running', calls: [], suspend() { this.calls.push('suspend'); this.state = 'suspended'; return Promise.resolve(); }, resume() { this.calls.push('resume'); this.state = 'running'; return Promise.resolve(); } };
  let frames = 0;
  let reads = 0;
  // __tg — хук комнаты встал раньше нашей обёртки (гость ждал перезапуска игры): она отдаёт его метку, иначе он встал бы второй раз
  const SceneManager = { updateScene() { frames++; }, updateInputData: Object.assign(() => { reads++; }, { __tg: true }) };
  // Ролик картинкой (MoviePicture): на странице его нет, а идёт он сам (autoplay)
  const film = { paused: false, pause() { this.paused = true; }, play() { this.paused = false; } };
  const parent = {};
  const env = {
    window: { parent, addEventListener: (t, f) => listeners.push(f) }, SceneManager, WebAudio: { _context: ctx }, ownStore: () => ({ list: [{ deref: () => film }, { deref: () => undefined }] }),
    document: { querySelectorAll: () => [] }, Input: { clear() {} }, TouchInput: { clear() {} },
  };
  const names = Object.keys(env);
  const api = new Function(...names, `${FIXES.slice(start, end)}; setupLibraryHold(); return { muteAll };`)(...names.map((k) => env[k]));
  const send = (on) => listeners.forEach((f) => f({ source: parent, data: { type: 'rpg:hold', on } }));
  send(true);
  SceneManager.updateScene();
  assert.deepStrictEqual([frames, ctx.calls, film.paused], [0, ['suspend'], true], 'кадр стоит, звук и ролик на паузе');
  assert.strictEqual(SceneManager.updateInputData.__tg, true);
  api.muteAll('panic', true);
  send(false);
  SceneManager.updateScene();
  assert.deepStrictEqual([frames, ctx.calls], [1, ['suspend']], 'игра идёт, но «Скрыть» ещё держит звук');
  api.muteAll('panic', false);
  assert.deepStrictEqual([ctx.calls, film.paused], [['suspend', 'resume'], false]);
  // Ввод между двумя кадрами сцены читается один раз, сколько бы раз его ни звали (пара плагинов на iPhone зовёт дважды)
  reads = 0;
  for (let i = 0; i < 3; i++) { SceneManager.updateInputData(); SceneManager.updateInputData(); SceneManager.updateScene(); }
  assert.strictEqual(reads, 3);
  // Комната («Играть вместе») ставит свой хук поверх, потом игру снова держат и отпускают — ввод до игры по-прежнему доходит
  const under = SceneManager.updateInputData;
  SceneManager.updateInputData = function () { return under.apply(this, arguments); };
  send(true);
  send(false);
  SceneManager.updateScene();
  reads = 0;
  for (let i = 0; i < 3; i++) { SceneManager.updateInputData(); SceneManager.updateScene(); }
  assert.strictEqual(reads, 3, 'ввод жив и под хуком комнаты');
});

test('«Ранее в игре» над игрой (rpg-fixes, rpg:hold с when: play): загрузку, титул и вход в сейв не держим, встаёт карта или бой; лист убрали — игра пошла', () => {
  const start = FIXES.indexOf('    const holds = new Set();');
  const end = FIXES.indexOf('    // ============================================================================\n    // «СКРЫТЬ»', start);
  const listeners = [];
  let frames = 0, tick = null;
  class Scene_Map {} class Scene_Battle {} class Scene_Title {}
  const scene = (C) => Object.assign(new C(), { _active: true });
  const SceneManager = { updateScene() { frames++; }, _scene: null, _nextScene: null };
  const parent = {}, location = { search: '' };
  const env = {
    window: { parent, addEventListener: (t, f) => listeners.push(f) }, SceneManager, WebAudio: { _context: null }, location, Scene_Map, Scene_Battle,
    document: { querySelectorAll: () => [] }, Input: { clear() {} }, TouchInput: { clear() {} }, ownStore: () => ({ list: [] }),
    setInterval: (f) => { tick = f; return 1; }, clearInterval: () => { tick = null; },
  };
  const names = Object.keys(env);
  new Function(...names, `${FIXES.slice(start, end)}; setupLibraryHold();`)(...names.map((k) => env[k]));
  const send = (on) => listeners.forEach((f) => f({ source: parent, data: { type: 'rpg:hold', on, when: 'play' } }));
  const runs = () => { const was = frames; if (tick) tick(); SceneManager.updateScene(); return frames > was; };
  send(true);
  assert.ok(runs(), 'движок ещё не поднялся');
  SceneManager._scene = scene(Scene_Title);
  assert.ok(runs(), 'титул');
  location.search = '?slot=file3';
  SceneManager._scene = scene(Scene_Map);
  assert.ok(runs(), 'адрес ещё просит сейв: это не та карта');
  location.search = '';
  SceneManager._scene._active = false;
  assert.ok(runs(), 'карта ещё не началась');
  SceneManager._scene._active = true;
  assert.ok(!runs(), 'карта стоит');
  send(false);
  assert.ok(runs(), 'лист убрали');
  // Убрали раньше карты — ждать больше нечего
  SceneManager._scene = scene(Scene_Title);
  send(true);
  send(false);
  SceneManager._scene = scene(Scene_Battle);
  assert.ok(runs(), 'листа нет — бой идёт');
  send(true);
  assert.ok(!runs(), 'бой стоит');
});

test('кодовые замки и «Кто есть кто» в игре (rpg-fixes): новые слова — на трёх языках; их окна — среди своих для касаний и колеса; пункта ⚙ нет — список в «Подсказках»; окно имени ловится раньше всех; P пишет, кто говорил', () => {
  const code = FIXES.replace(/^\s*\/\/.*$/gm, '');
  for (const key of ['code_help', 'code_seen', 'code_looking', 'code_none', 'code_reveal', 'code_warn', 'code_yes', 'code_no', 'code_answer', 'code_days',
    'whois', 'whois_scenes', 'whois_found', 'whois_from_game', 'whois_start', 'whois_unmet', 'whois_empty', 'whois_loading', 'whois_all_title', 'whois_met_title', 'whois_all_link',
    'whois_grp', 'whois_roles', 'whois_more', 'whois_here', 'whois_speaking', 'whois_new', 'whois_ready', 'whois_tap_set', 'whois_tap_hint', 'whois_ingame_sub', 'whois_nums',
    'whois_next_h', 'whois_next', 'whois_next_at', 'whois_next_free', 'whois_need', 'whois_now', 'whois_here_map', 'whois_scenes_btn', 'whois_no_found', 'where_sub']) {
    assert.strictEqual((code.match(new RegExp(`\\b${key}: [\`'({]`, 'g')) || []).length, 3, key);
  }
  for (const [lang, back, show] of [['ru', 'Подсказки', 'Показать путь'], ['en', 'Hints', 'Show the way'], ['de', 'Hinweise', 'Weg zeigen']]) {
    const part = FIXES.slice(FIXES.indexOf(`        ${lang}: {`));
    assert.ok(part.includes(`hints_back: '${back}'`) && part.includes(`goal_show: '${show}'`), `${lang}: «‹ Подсказки» и «Показать путь» — одно имя на действие`);
  }
  const layers = /const OUR_LAYERS = '([^']+)'/.exec(FIXES)[1].split(', ');
  for (const id of ['#_rewind', '#_keys', '#_hints', '#_codehelp', '#_whois', '#_shot', '#_goal', '#_game_note']) assert.ok(layers.includes(id), id);
  assert.ok(FIXES.includes('e.target.closest(OUR_LAYERS)'), 'колесо и правая кнопка');
  assert.ok(FIXES.includes('t.closest(OUR_LAYERS)'), 'касание — «дальше»');
  const start = FIXES.indexOf('const MENU_LAYOUT = ');
  const layout = new Function(`return ${FIXES.slice(start + 'const MENU_LAYOUT = '.length, FIXES.indexOf('};', start) + 1)};`)();
  assert.ok(!Object.values(layout).flat().includes('_sys_people'), '«Кто есть кто» — не пункт ⚙');
  const init = FIXES.slice(FIXES.indexOf('    function initUltimateFixes() {'));
  assert.ok(init.indexOf('setupPanelPlace();') < init.indexOf('setupWhois();'), 'место П — раньше панелей');
  assert.ok(init.indexOf('setupWhois();') < init.indexOf('setupWakeLock();') && init.indexOf('setupWhois();') < init.indexOf('setupTapToRead();'), 'раньше слушателей касаний');
  assert.strictEqual((init.match(/setupCodeHelp\(\);/g) || []).length, 1);
  assert.ok(init.indexOf('setupCodeHelp();') < init.indexOf('setupTouchModeToggle();') && init.indexOf('setupCodeHelp();') < init.indexOf('setupWhois();'), 'раньше перехватчика касаний');
  // P: кто говорил — в обоих ответах capture
  const cap = FIXES.slice(FIXES.indexOf('        function capture({'), FIXES.indexOf('        const lost = new Map();'));
  assert.match(cap, /window\.__rpgWhoNow \? window\.__rpgWhoNow\(\) : null/);
  assert.strictEqual((cap.match(/\.\.\.chain, \.\.\.whoOf \}/g) || []).length, 2);
  // Авто-текст ждёт при любой панели места П и при меню ⚙
  assert.match(FIXES, /cleanView \|\| menuShown\(\) \|\| \(window\.__rpgPanel && window\.__rpgPanel\.top\(\)\)\) \{ win\._rpgAutoAt = 0; return false; \}/);
});


// «Показать путь» (rpg-fixes, setupGoal): чистые функции раздела — поиск пути по клеткам, решение ходьбы на кадр, клетка и край экрана
function goalSection() {
  const start = FIXES.indexOf('        const GOAL_DIRS = ');
  const end = FIXES.indexOf('        function setupGoal() {', start);
  assert.ok(start > 0 && end > start, 'раздел «Показать путь» в rpg-fixes.js');
  return new Function(`${FIXES.slice(start, end)}; return { goalPath, goalWalk, goalCell, goalEdge };`)();
}
// Карта из строк: '#' — стена, 'D' — дверь (событие по касанию: наступать нельзя), 'N' — человек (твёрдый), '.' — пол
const goalMap = (rows, extra = {}) => {
  const h = rows.length, w = rows[0].length;
  const at = (x, y) => rows[y][x];
  const delta = { 2: [0, 1], 4: [-1, 0], 6: [1, 0], 8: [0, -1] };
  return {
    w, h, loopX: false, loopY: false, ...extra,
    canPass: (x, y, d) => { const nx = x + delta[d][0], ny = y + delta[d][1]; return nx >= 0 && ny >= 0 && nx < w && ny < h && !'#N'.includes(at(nx, ny)); },
    blocked: (x, y) => at(x, y) === 'D',
  };
};

test('показать путь: путь в четыре стороны до клетки, с которой цель впереди; дверь по касанию обходится, нет пути — null', () => {
  const { goalPath } = goalSection();
  const m = goalMap(['.....', '.#.#.', '.#N#.', '.#.#.', '.....']);
  // Человек в (2,2), в колодце стен: подойти можно только сверху или снизу
  const p = goalPath({ ...m, from: { x: 0, y: 0 }, to: { x: 2, y: 2 } });
  assert.deepStrictEqual(p.dirs, [6, 6, 2], 'до (2,1) — и цель ниже');
  assert.strictEqual(p.face, 2, 'лицом к цели');
  assert.deepStrictEqual(p.cells[p.cells.length - 1], { x: 2, y: 1 });
  // Уже рядом: идти некуда, только повернуться
  assert.deepStrictEqual(goalPath({ ...m, from: { x: 2, y: 1 }, to: { x: 2, y: 2 } }), { dirs: [], cells: [{ x: 2, y: 1 }], face: 2 });
  // Дверь по касанию на пути — идём вокруг (наступить на неё значило бы войти)
  const door = goalMap(['.....', '.D...', '.....', '.....']);
  const around = goalPath({ ...door, from: { x: 0, y: 1 }, to: { x: 4, y: 1 } });
  assert.ok(around.cells.every((c) => !(c.x === 1 && c.y === 1)), 'на двери не стоим');
  // Закрыто со всех сторон — пути нет
  assert.strictEqual(goalPath({ ...goalMap(['..#..', '..#N.', '..#..']), from: { x: 0, y: 0 }, to: { x: 3, y: 1 } }), null);
  // Карта по кругу: до края слева быстрее через правый край
  const loop = goalPath({ ...goalMap(['......'], { loopX: true }), canPass: () => true, from: { x: 0, y: 0 }, to: { x: 4, y: 0 } });
  assert.deepStrictEqual(loop.dirs, [4], 'через край: клетка (5,0) уже рядом с целью');
});

test('показать путь: ходьба — шаг за шагом, пауза на сообщении, остановка по вводу, по застрявшему шагу и по тихим кадрам (бой)', () => {
  const { goalWalk } = goalSection();
  const mk = () => ({ dirs: [6, 6], cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }], face: 6, i: 0, lastTick: 0, pausedAt: 0, issuedI: -1, issuedAt: 0 });
  const p = (o) => ({ now: 1000, moving: false, canMove: true, input: false, pos: { x: 0, y: 0 }, canPass: () => true, ...o });
  const s = mk();
  assert.deepStrictEqual(goalWalk(s, p({})), { act: 'step', dir: 6 });
  assert.deepStrictEqual(goalWalk(s, p({ now: 1016, moving: true, pos: { x: 1, y: 0 } })), { act: 'wait' }, 'идёт — ждём');
  assert.deepStrictEqual(goalWalk(s, p({ now: 1200, pos: { x: 1, y: 0 } })), { act: 'step', dir: 6 });
  assert.deepStrictEqual(goalWalk(s, p({ now: 1400, pos: { x: 2, y: 0 } })), { act: 'done' });
  // Сообщение: пауза, потом снова идём; затянулось — стоп
  const t = mk();
  goalWalk(t, p({}));
  assert.deepStrictEqual(goalWalk(t, p({ now: 1100, canMove: false, pos: { x: 1, y: 0 } })), { act: 'wait' });
  assert.deepStrictEqual(goalWalk(t, p({ now: 1500, pos: { x: 1, y: 0 } })), { act: 'step', dir: 6 }, 'сообщение кончилось — идём');
  const u = mk();
  goalWalk(u, p({}));
  goalWalk(u, p({ now: 1100, canMove: false, pos: { x: 1, y: 0 } }));
  assert.deepStrictEqual(goalWalk(u, p({ now: 2700, canMove: false, pos: { x: 1, y: 0 } })), { act: 'stop', why: 'late' }, 'кадров не было (бой, меню)');
  const v = mk();
  goalWalk(v, p({}));
  goalWalk(v, p({ now: 1100, canMove: false, pos: { x: 1, y: 0 } }));
  goalWalk(v, p({ now: 2000, canMove: false, pos: { x: 1, y: 0 } }));
  assert.deepStrictEqual(goalWalk(v, p({ now: 2700, canMove: false, pos: { x: 1, y: 0 } })), { act: 'stop', why: 'pause' }, 'событие затянулось');
  // Ввод — стоп; сдвинули с пути — стоп
  assert.deepStrictEqual(goalWalk(mk(), p({ input: true })), { act: 'stop', why: 'input' });
  assert.deepStrictEqual(goalWalk(mk(), p({ pos: { x: 0, y: 3 } })), { act: 'stop', why: 'off' });
  // Клетка впереди занята: шага не делаем (движок счёл бы его касанием двери), секунду ждём, потом «не пройти»
  const w = mk();
  assert.deepStrictEqual(goalWalk(w, p({ canPass: () => false })), { act: 'wait' });
  assert.deepStrictEqual(goalWalk(w, p({ now: 1500, canPass: () => false })), { act: 'wait' });
  assert.deepStrictEqual(goalWalk(w, p({ now: 2100, canPass: () => false })), { act: 'stop', why: 'blocked' });
});

test('показать путь: клетка и край экрана — по размеру холста на странице (на телефоне он уже игры), за кадром метка на краю', () => {
  const { goalCell, goalEdge } = goalSection();
  // Холст 816×624 игры, на телефоне 390 пикселей шириной: k ≈ 0,478, плитка 48 → 23 пикселя
  const r = { left: 0, top: 100, width: 390, height: 298, right: 390, bottom: 398 };
  const k = 390 / 816;
  const c = goalCell(r, k, 48, 48, 5, 3);
  assert.deepStrictEqual([Math.round(c.w), c.inside, Math.round(c.cx), Math.round(c.cy)], [23, true, 126, 180]);
  const off = goalCell(r, k, 48, 48, 30, 3);
  assert.strictEqual(off.inside, false);
  const e = goalEdge(off, 44);
  assert.ok(Math.abs(e.x - (r.right - 44)) < 1e-6 && e.y > r.top && e.y < r.bottom, 'на правом краю с отступом');
  assert.ok(Math.abs(e.deg) < 20, 'цель справа — стрелка вправо');
  const up = goalEdge(goalCell(r, k, 48, 48, 8, -9), 44);
  assert.ok(up.deg < -60 && up.deg > -120 && Math.abs(up.y - (r.top + 44)) < 1e-6, 'цель сверху');
});

test('показать путь: слова на трёх языках; ходьба не зовёт движковые маршруты и ставится в try/catch; метка и таймеры снимаются', () => {
  const code = FIXES.replace(/^\s*\/\/.*$/gm, '');
  for (const key of ['goal_show', 'goal_show_name', 'goal_take', 'goal_stop', 'goal_again', 'goal_clear', 'goal_target', 'goal_steps', 'goal_away', 'goal_walk',
    'goal_walk_key', 'goal_walk_touch', 'goal_here', 'goal_here_sub', 'goal_stuck', 'goal_stuck_sub', 'goal_event', 'goal_event_sub', 'goal_far', 'goal_far_sub',
    'goal_where', 'goal_list', 'where_title', 'where_sub', 'where_nothing', 'where_notmap', 'where_nobtn']) {
    assert.strictEqual((code.match(new RegExp(`\\b${key}: [\`'(]`, 'g')) || []).length, 3, key);
  }
  const start = FIXES.indexOf('        function setupGoal() {');
  const sec = FIXES.slice(start, FIXES.indexOf('\n        // ====', start));
  // Встроенная ходьба движка («по касанию») и принудительные маршруты не годятся: ищут на 12 клеток, жмут «действие», отнимают ввод
  assert.doesNotMatch(sec.replace(/^\s*\/\/.*$/gm, ''), /requestMoveRoute|forceMoveRoute|setDestination|triggerAction|triggerButtonAction/);
  assert.match(sec, /return orig\.apply\(this, arguments\);/);
  assert.match(sec, /try \{ handled = tick\(this\); \} catch \(e\) \{ stop\('idle'\); \}/);
  assert.match(sec, /cancelAnimationFrame\(raf\)[\s\S]*clearTimeout\(doneTimer\)|clearTimeout\(doneTimer\)[\s\S]*cancelAnimationFrame\(raf\)/);
  // Скрытие (H), окна библиотеки и смена карты посреди ходьбы — стоп; шаги при ходьбе не считаются
  assert.match(sec, /if \(hidden\(\) \|\| panelOpen\(\) \|\| \$gameMap\.mapId\(\) !== walk\.map\) \{ stop\('idle'\); return false; \}/);
  assert.match(sec, /walk = \{ map: \$gameMap\.mapId\(\),/);
  assert.match(sec, /if \(hidden\(\) && mode === 'walk'\) stop\('idle'\);/);
  assert.match(sec, /const stepsNow = \(\) => \(mode === 'walk' \? -1 : steps\(\)\);/);
  assert.doesNotMatch(sec, /plate\(steps\(\)\)|const n = steps\(\)/);
  // «Показать» — только у строк панели, где цель на этой карте
  assert.match(FIXES, /if \(!goal\.can\(spec\)\) return;/);
});

// «Куда идти» (rpg-fixes, setupGoal/setupHints; cheats.js): плитка ⚙ есть всегда, список бесплатный, причина «не дойти» названа, читы останавливают ходьбу
test('куда идти: плитка ⚙ всегда, список — запросом search: true без нейросети, строка-шаг «Куда идти ›» в «Подсказках», причина остановки', () => {
  const start = FIXES.indexOf('        function setupGoal() {');
  const sec = FIXES.slice(start, FIXES.indexOf('\n        // ====', start));
  // Плитка добавляется при создании раздела, а не вместе с меткой; метка меняет только подпись
  assert.match(sec, /menuItem = \{ id: '_sys_walk', icon: 'route', label: T\.goal_where, onClick: \(\) => \{ closeMenu\(\); if \(goal\) start\(\); else if \(api\.where\) api\.where\(\); \} \};/);
  assert.match(sec, /addMenuItem\(menuItem\);\s*return api;/);
  assert.doesNotMatch(sec, /menuItems\.splice|if \(!menuItems\.includes\(menuItem\)\)/);
  assert.match(sec, /menuItem\.label = goal \? T\.goal_take : T\.goal_where/);
  // На плашке метки — кнопка списка рядом с «Отведи меня»
  assert.match(sec, /data-act="list">\$\{T\.goal_list\}/);
  assert.match(sec, /b\.dataset\.act === 'list'\) \{ if \(api\.where\) api\.where\(\); \}/);
  // Причина: событие по касанию на дороге (путь без него есть) или пути нет совсем; шаги при этом не показываются
  assert.match(sec, /const whyNot = \(\) => \(pathNow\(true\) \? 'event' : 'far'\);/);
  assert.match(sec, /why: p \? '' : whyNot\(\)/);
  assert.match(sec, /if \(!p\) \{ stuckWhy = whyNot\(\); setMode\('stuck'\); return; \}/);
  assert.match(sec, /why === 'event' \? \[T\.goal_event, T\.goal_event_sub\] : why === 'far' \? \[T\.goal_far, T\.goal_far_sub\]/);
  assert.match(sec, /const sub = n >= 0 \? T\.goal_away\(n\) : why === 'event' \? T\.goal_event : why === 'far' \? T\.goal_far : '';/);
  // Читы открыты — ходьба стоит
  assert.match(sec, /const ch = document\.getElementById\('_cheats'\);[\s\S]*\(!!ch && ch\.style\.display !== 'none'\)/);
  // Список — тот же запрос «Что делать дальше?», но search: true; на первом экране — строкой-шагом под вопросом, не второй кнопкой
  // рядом с платной; пустые случаи объяснены
  const hints = FIXES.slice(FIXES.indexOf('            function askBlock() {'), FIXES.indexOf('            function closeHints() {'));
  assert.match(hints, /row\.append\(stuck\);/);
  assert.match(hints, /box\.append\(make\('h3', '', T\.ask_title\), form, row, note, out, tog\);/);
  assert.match(FIXES, /navs\.append\(stepRow\(T\.goal_where, T\.where_sub, openWhereStep\), stepRow\(T\.hints_ingame, T\.whois_ingame_sub, openIngame\)\);/);
  assert.match(hints, /send\(stuckBody\(\), true\);/);
  assert.match(hints, /stuck\.addEventListener\('click', \(\) => \{ whereMode = false; send\(stuckBody\(\)\); \}\);/, 'платная кнопка — без search');
  assert.match(hints, /if \(!onMapNow\(\)\) \{ out\.append\(make\('p', '_h_dim', T\.where_notmap\)\); return; \}/);
  assert.match(hints, /whereMode \? T\.where_nothing : T\.ask_nothing/);
  assert.match(hints, /if \(whereMode && !btns && st && /);
  assert.match(FIXES, /goal\.where = openWhere;\s*window\.__rpgWhere = openWhere;/);
  assert.match(FIXES, /#_hints\._where \._h_ask > :not\(\._h_ans\) \{ display: none; \}/);
  // В чит-меню строки «Куда идти» больше нет — список открывает только плитка ⚙ и кнопка «Подсказок»
  const cheats = fs.readFileSync(path.join(__dirname, 'public', 'cheats.js'), 'utf8');
  assert.doesNotMatch(cheats, /T\.where_open|whereOpen\(\)|\bwhere_hint: '/);
});

// --- Прохождения игрока (кусок «игра»): номер в записях «Пути», разрывы start, проверка игры ---
// Куски setupSceneMarks из rpg-fixes.js (номер, applySave, snapshot, хуки загрузки и «Новой игры», Scene_Map.start) на заглушках движка.
// Хуки ставятся как в игре: hook(owner, name, wrap)
function runsRig() {
  const piece = (from, to) => {
    const s = FIXES.indexOf(from);
    const e = FIXES.indexOf(to, s);
    assert.ok(s > 0 && e > s, `кусок rpg-fixes.js: ${from.trim().slice(0, 40)}`);
    return FIXES.slice(s, e);
  };
  const code = [
    piece('        const newId = () =>', '        // Отправка — по очереди'),
    piece('        function applySave(json, atEdge = false) {', '        // Дата — на языке меню игры'),
    piece('        function snapshot() {', '        function journal(entry, snap = snapshot()) {'),
    piece("            if (typeof DataManager !== 'undefined') hook(DataManager, 'extractSaveContents'", "            if (typeof Window_Message !== 'undefined') {"),
    piece("            if (typeof Scene_Map !== 'undefined') hook(Scene_Map.prototype, 'start'", '            // Проиграли — сразу предлагаем перемотку'),
  ].join('\n');
  const timers = [];
  const env = {
    Date,
    Input: { date: 0 },
    TouchInput: { date: 0 },
    $gameSystem: { playtime: () => 0 },
    $gameMap: { mapId: () => 1, _interpreter: null },
    $gameScreen: { brightness: () => 255 },
    onMapNow: () => true,
    mapName: () => 'Деревня',
    nearScene: () => {},
    autoPoint: () => {},
    forgetLines: () => {},
    restoringLine: false,
    lastMapId: 0,
    lastAt: {},
    lastAny: 0,
    JsonEx: { parse: (s) => JSON.parse(s) },
    inLoadScene: (run) => new Promise((done) => done(run())),
    rewindMessage: () => false,
    enterLoadedGame: () => {},
    NONE: Promise.resolve(null),
    send: () => Promise.resolve({}),
    sendJson: () => Promise.resolve({}),
    journal: null,
    hook: (owner, name, wrap) => { if (owner && typeof owner[name] === 'function') owner[name] = wrap(owner[name]); },
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    DataManager: null,
    Scene_Title: null,
    Scene_Map: null,
    SceneManager: { _scene: null },
  };
  // Сцены и движок: setupNewGame готовит $gameSystem, extractSaveContents кладёт в него то, что в сейве
  let save = {};
  const resetSystem = () => { for (const k of Object.keys(env.$gameSystem)) delete env.$gameSystem[k]; env.$gameSystem.playtime = () => 0; };
  env.DataManager = {
    createGameObjects() {},
    // Тот же объект, что видит код куска (он получил его параметром): меняем содержимое, а не подменяем
    setupNewGame() { resetSystem(); },
    extractSaveContents(c) { if (c && c.broken) throw new Error('битый сейв'); resetSystem(); Object.assign(env.$gameSystem, c); save = c; },
  };
  env.Scene_Title = function () {};
  env.Scene_Title.prototype.commandNewGame = function () { env.DataManager.setupNewGame(); };
  env.Scene_Map = function () {};
  env.Scene_Map.prototype.start = function () {};
  const sent = [];
  const waits = [];
  // Ответ на запись можно придержать: так видно, что запись о карте ждёт разрыв
  env.journal = (entry, snap = api.snapshot()) => {
    const { t, ...where } = snap;
    const body = { ...where, ...entry };
    sent.push(body);
    return new Promise((done) => waits.push(() => done({ id: `e${sent.length}` })));
  };
  const names = Object.keys(env);
  const tail = `
    return { get startNote() { return startNote; }, get knownLine() { return knownLine; }, get ownLoad() { return ownLoad; }, snapshot, applySave, lineNow,
      installed: install, setRestoring(v) { restoringLine = v; }, setLastMapId(v) { lastMapId = v; } };`;
  // Хуки лежат внутри install: оборачиваем кусок в функцию и зовём её
  const hookAt = "            if (typeof DataManager !== 'undefined') hook(DataManager, 'extractSaveContents'";
  const wrapped = code.replace(hookAt, `        const install = () => {\n${hookAt}`) + '\n        };';
  // eslint-disable-next-line no-new-func
  const api = new Function(...names, `${wrapped}${tail}`)(...names.map((k) => env[k]));
  api.installed();
  const mapStart = () => { const s = new env.Scene_Map(); env.SceneManager._scene = s; env.Scene_Map.prototype.start.call(s); return s; };
  // Не спред: геттеры api (startNote, knownLine) должны оставаться живыми
  return Object.assign(api, { env, sent, waits, timers, mapStart });
}

test('Прохождения игрока (rpg-fixes): «Новая игра» на титуле — новый номер сразу и start/new; setupNewGame при запуске без кнопки — start/boot; «Продолжить» после запуска — start/load вместо boot', () => {
  // Кнопка титула
  const a = runsRig();
  a.env.DataManager.setupNewGame();
  assert.deepStrictEqual(a.startNote, { how: 'boot' }, 'движок сам зовёт setupNewGame при запуске — без кнопки это boot');
  const boot = a.env.$gameSystem._rpgLine;
  assert.match(boot, /^[0-9a-z]{6,32}$/);
  assert.strictEqual(a.knownLine, boot);
  new a.env.Scene_Title().commandNewGame();
  assert.deepStrictEqual(a.startNote, { how: 'new' }, 'кнопка «Новая игра» — start/new');
  assert.notStrictEqual(a.env.$gameSystem._rpgLine, boot, 'новое прохождение — новый номер сразу');
  assert.strictEqual(a.env.$gameSystem._rpgLast, '');
  // Флаг кнопки не залипает: следующий setupNewGame мимо кнопки снова boot
  a.env.DataManager.setupNewGame();
  assert.deepStrictEqual(a.startNote, { how: 'boot' });
  // «Продолжить» после запуска: загрузка перезаписывает boot на load
  a.env.DataManager.extractSaveContents({ _rpgLine: 'mhq1w2e3r4t5y6' });
  assert.deepStrictEqual(a.startNote, { how: 'load' });
  assert.strictEqual(a.knownLine, 'mhq1w2e3r4t5y6');
  // Кнопка бросила исключение — флаг всё равно снят
  assert.match(FIXES, /try \{ return orig\.apply\(this, arguments\); \} finally \{ newGameAsked = false; \}/);
});

test('Прохождения игрока (rpg-fixes): сейв без номера — legacy, дважды тот же; своя загрузка того же прохождения (перемотка) — без разрыва, другого — start/load; битый сейв в applySave не оставляет ownLoad; запись «Пути» несёт line из snapshot', async () => {
  const r = runsRig();
  r.env.DataManager.extractSaveContents({});
  assert.strictEqual(r.env.$gameSystem._rpgLine, 'legacy', 'сейв без номера — общее «Раньше»');
  assert.deepStrictEqual(r.startNote, { how: 'load' });
  r.env.DataManager.extractSaveContents({});
  assert.strictEqual(r.env.$gameSystem._rpgLine, 'legacy', 'и во второй раз тот же, а не новый случайный');
  // Запись «Пути» несёт номер из snapshot
  r.env.DataManager.extractSaveContents({ _rpgLine: 'mi1a2b3cxy12ab' });
  assert.strictEqual(r.snapshot().line, 'mi1a2b3cxy12ab');
  // Своя загрузка: то же прохождение — без разрыва, другое — с разрывом
  r.mapStart();
  r.timers.splice(0).forEach((f) => f());
  r.waits.splice(0).forEach((f) => f());
  assert.strictEqual(r.startNote, null, 'разрыв ушёл вместе с картой');
  await r.applySave(JSON.stringify({ _rpgLine: 'mi1a2b3cxy12ab' }));
  assert.strictEqual(r.startNote, null, 'перемотка внутри прохождения — не разрыв');
  assert.strictEqual(r.ownLoad, false);
  await r.applySave(JSON.stringify({ _rpgLine: 'mh3k2x9a5f1c2d' }));
  assert.deepStrictEqual(r.startNote, { how: 'load' }, 'момент из другого прохождения — разрыв');
  // Загрузка из меню игры того же прохождения — разрыв (его лишний отбросит сервер, П3)
  r.mapStart();
  r.timers.splice(0).forEach((f) => f());
  r.env.DataManager.extractSaveContents({ _rpgLine: 'mh3k2x9a5f1c2d' });
  assert.deepStrictEqual(r.startNote, { how: 'load' });
  // Битый сейв: исключение пролетает, а ownLoad не залипает
  await assert.rejects(r.applySave(JSON.stringify({ broken: true })), /битый сейв/);
  assert.strictEqual(r.ownLoad, false, 'ownLoad снят в finally');
  // Перемотка (restoringLine) разрыва не даёт даже с другим номером
  const q = runsRig();
  q.setRestoring(true);
  q.env.DataManager.extractSaveContents({ _rpgLine: 'mi1a2b3cxy12ab' });
  assert.strictEqual(q.startNote, null);
});

test('Прохождения игрока (rpg-fixes): разрыв раньше записи о карте — map уходит после ответа на start', async () => {
  const r = runsRig();
  r.env.DataManager.extractSaveContents({ _rpgLine: 'mi1a2b3cxy12ab' });
  r.mapStart();
  r.timers.splice(0).forEach((f) => f());
  assert.deepStrictEqual(r.sent.map((s) => s.kind), ['start'], 'пока сервер не ответил на разрыв, карта не уходит');
  assert.strictEqual(r.sent[0].how, 'load');
  assert.strictEqual(r.sent[0].label, 'Деревня');
  assert.strictEqual(r.sent[0].line, 'mi1a2b3cxy12ab');
  r.env.$gameMap.mapId = () => 2;
  r.waits.shift()();
  await new Promise((done) => setImmediate(done));
  assert.deepStrictEqual(r.sent.map((s) => s.kind), ['start', 'map']);
  assert.strictEqual(r.sent[1].line, 'mi1a2b3cxy12ab', 'снимок взят сразу');
  assert.strictEqual(r.sent[1].mapId, 1, 'карта из снимка в миг check, а не после ответа');
  // Без разрыва карта уходит сразу
  r.setLastMapId(0);
  r.mapStart();
  r.timers.splice(0).forEach((f) => f());
  await new Promise((done) => setImmediate(done));
  assert.deepStrictEqual(r.sent.map((s) => s.kind), ['start', 'map', 'map']);
});

test('Прохождения игрока (rpg-fixes): проверка игры (?mimikin-check=1) не пишет journal и marks', async () => {
  const m = FIXES.match(/\(function blockWritesInCheck\(\) \{[\s\S]*?\n    \}\)\(\);/);
  assert.ok(m, 'blockWritesInCheck');
  const calls = [];
  const win = { fetch: (u) => { calls.push(String(u)); return Promise.resolve({ ok: true }); } };
  class XHR { open() {} send() { calls.push('xhr'); } }
  const run = new Function('location', 'window', 'Storage', 'XMLHttpRequest', 'navigator', 'Response', m[0]);
  run({ search: '?mimikin-check=1' }, win, function () {}, XHR, {}, class { constructor(b) { this.b = b; } });
  const post = { method: 'POST' };
  for (const url of ['/api/journal/G', '/api/marks/G', '/api/saves/G', '/api/errors/G']) {
    calls.length = 0;
    await win.fetch(url, post);
    assert.deepStrictEqual(calls, [], `${url}: запись глушится`);
  }
  await win.fetch('/api/journal/G');
  assert.deepStrictEqual(calls, ['/api/journal/G'], 'чтение идёт');
});

test('Прохождения игрока (rpg-fixes): концовка снова — закреп и кадр есть, строки «Концовка N из M» нет; повторная сцена не обновляет подсказки', () => {
  const ending = FIXES.slice(FIXES.indexOf('        function endingFound(label, key) {'), FIXES.indexOf('        function endingInText(raw) {'));
  assert.match(ending, /if \(point\) \{ try \{ pinPoint\(point, true\); \}/, 'закреп точки остаётся');
  assert.match(ending, /if \(!r\.again\) gameNote\(T\.ending_found/, 'строка в углу — только для новой концовки');
  assert.match(ending, /sendJson\(jurl\(`\/\$\{encodeURIComponent\(r\.id\)\}\/thumb`\), \{ thumb \}\)/, 'кадр снимается всегда');
  const scene = FIXES.slice(FIXES.indexOf('        function sceneJournal(label, key, point) {'), FIXES.indexOf('        // --- Концовки'));
  assert.match(scene, /if \(!r\.again\) reloadHintState\(\);/);
  assert.match(scene, /sendJson\(jurl\(`\/\$\{encodeURIComponent\(r\.id\)\}\/thumb`\)/, 'кадр у второго прохождения свой');
});
test('Прохождения игрока (cheats): «Открыть все сцены» шлёт прохождение из игры (_rpgLine), без него сервер берёт текущее', () => {
  const fn = CHEATS.slice(CHEATS.indexOf('    const markUnlocked = () => {'), CHEATS.indexOf('    const placesKey = () =>'));
  assert.match(fn, /line = \$gameSystem\._rpgLine \|\| ''/, 'прохождение берётся из $gameSystem');
  assert.match(fn, /body: JSON\.stringify\(\{ line \}\)/, 'и уходит в теле');
  assert.match(fn, /'Content-Type': 'application\/json'/, 'заголовок json — иначе express.json тело не разберёт');
});
// --- Прохождения игрока: конец ---

// --- Читы и моменты, в игре: перемотка тремя вкладками, плашка после P, P в бою, кнопки пульта, клавиша C ---
// Чистые функции перемотки — до раздела «МОМЕНТЫ» rpg-fixes: вкладка точки и одна «Где вышли» на прохождение
function rewindSection() {
  const start = FIXES.indexOf('    const SIDE_WHY = ');
  const end = FIXES.indexOf('    // ====', start);
  assert.ok(start > 0 && end > start, 'rewindTab в rpg-fixes.js');
  return new Function(`${FIXES.slice(start, end)}; return { rewindTab, lastExits, SIDE_WHY };`)();
}

test('перемотка (rpg-fixes, rewindTab): «Где вышли», «До перемотки» и «Перед читом» своего прохождения — в «Это прохождение», чужого — в «Других»; реплики — своя вкладка', () => {
  const { rewindTab, SIDE_WHY } = rewindSection();
  assert.deepStrictEqual(SIDE_WHY, ['back', 'exit', 'cheat']);
  const run = new Set(['a', 'b']);
  // Точка сбоку на путь не встаёт — свою её делает только номер прохождения
  for (const why of SIDE_WHY) {
    assert.strictEqual(rewindTab({ id: 'x', kind: 'auto', why, line: 'L1' }, run, 'L1'), 'run', `${why} этого прохождения`);
    assert.strictEqual(rewindTab({ id: 'x', kind: 'auto', why, line: 'L2' }, run, 'L1'), 'other', `${why} другого прохождения`);
    assert.strictEqual(rewindTab({ id: 'x', kind: 'auto', why, line: '' }, run, 'L1'), 'other', `${why} без номера`);
  }
  // Обычная точка — по пути; сцена с тем же номером, но не на пути (ветка, от которой перемотали) — чужая
  assert.strictEqual(rewindTab({ id: 'a', kind: 'auto', why: 'scene', line: 'L2' }, run, 'L1'), 'run');
  assert.strictEqual(rewindTab({ id: 'z', kind: 'auto', why: 'scene', line: 'L1' }, run, 'L1'), 'other');
  assert.strictEqual(rewindTab({ id: 'l1', kind: 'line' }, run, 'L1'), 'lines');
});

test('«Реплики» (rpg-fixes, spokenNow): имя и слова — как на экране: окно имени, «\\n<…>», подпись первой строкой, герой и переменная — значениями, перевод имени; четыре строки целиком, предел 400 знаков', () => {
  const cut = (from, to) => { const a = FIXES.indexOf(from), b = FIXES.indexOf(to, a); assert.ok(a > 0 && b > a, from); return FIXES.slice(a, b); };
  const code = `${cut('    const speakerLine = (() => {', '    // --- «Кто есть кто» прямо в игре ---')}${cut('        const plainText = (s) =>', '        const mapName = ')}${cut('        const sayRaw = ', '        const hidden = ')}`;
  const msg = {}, window = { __RPG: {} }, hero = { name: () => 'Лира' };
  const spoken = new Function('window', '$gameMessage', '$gameActors', '$gameParty', '$gameVariables', `${code}; return spokenNow;`)(window, msg, { actor: (n) => (n === 1 ? hero : null) }, { members: () => [hero] }, { value: (n) => ({ 2: 30, 3: '酒場' })[n] });
  const say = (who, ...rows) => { Object.assign(msg, { speakerName: () => who, allText: () => rows.join('\n') }); return spoken(); };
  assert.deepStrictEqual(say('Мирта', '\\C[2]Доброе\\C[0] утро, \\N[1]!\\.\\^'), { who: 'Мирта', text: 'Доброе утро, Лира!' });
  assert.deepStrictEqual(say('\\N[1]', 'Идём.'), { who: 'Лира', text: 'Идём.' });
  assert.deepStrictEqual(say('', '\\n<Тарн>Осталось \\V[2] шагов.'), { who: 'Тарн', text: 'Осталось 30 шагов.' }, 'окно имени плагина MV');
  assert.deepStrictEqual(say('', '【Тарн】', 'Идём.'), { who: 'Тарн', text: 'Идём.' }, 'подпись первой строкой');
  assert.deepStrictEqual(say('', 'Часы пробили девять: пора.'), { who: '', text: 'Часы пробили девять: пора.' }, 'рассказчик');
  // Одна подпись без слов — это и есть вся реплика; пустое окно не записываем
  assert.deepStrictEqual(say('', '【Тарн】'), { who: '', text: '【Тарн】' });
  assert.strictEqual(say('Тарн', '\\C[2]').text, '');
  assert.strictEqual(say('', '\\-(тихо)\\- Мы \\_здесь\\_, \\#идём.').text, '(тихо) Мы здесь, идём.', 'значки плагинов (Ember & Frost): в окне их не видно');
  // Перевод из словаря — и у имени, и у слова из переменной: окно рисует их уже переведёнными
  window.__RPG.translateText = (s) => ({ ミルタ: 'Мирта', 酒場: 'таверна' })[s] || s;
  assert.deepStrictEqual(say('ミルタ', 'Там \\V[3].'), { who: 'Мирта', text: 'Там таверна.' });
  const rows = ['Вчера вернулся почтальон. Говорит, тропа', 'чистая до самой сторожки, а дальше снег', 'по колено, и ветер сбивает с ног.', 'Он ждал там два дня, пока не стихло.'];
  assert.strictEqual(say('Мирта', ...rows).text, rows.join(' '));
  assert.strictEqual(say('Мирта', 'о'.repeat(900)).text.length, 400);
  // Имя не разобрать (старый движок, объектов ещё нет) — реплика всё равно есть
  Object.assign(msg, { speakerName: () => { throw new Error('нет'); }, allText: () => 'Идём.' });
  assert.deepStrictEqual(spoken(), { who: '', text: 'Идём.' });
});

test('перемотка (rpg-fixes, lastExits): «Где вышли» — одна, самая свежая, на каждое прохождение; остальные точки на месте', () => {
  const { lastExits } = rewindSection();
  const list = [
    { id: 'e1', kind: 'auto', why: 'exit', line: 'L1', at: 100 }, { id: 'e2', kind: 'auto', why: 'exit', line: 'L1', at: 300 }, { id: 'e3', kind: 'auto', why: 'exit', line: 'L1', at: 200 },
    { id: 'o1', kind: 'auto', why: 'exit', line: 'L2', at: 50 }, { id: 'p', kind: 'auto', why: 'scene', line: 'L1', at: 10 }, { id: 'm', kind: 'mark', why: '', line: 'L1', at: 20 },
  ];
  assert.deepStrictEqual(lastExits(list).map((m) => m.id).sort(), ['e2', 'm', 'o1', 'p']);
});

test('перемотка и плашка после P (rpg-fixes): новые слова — на трёх языках; «Играть отсюда» — одно слово действия, «Вернуться сюда» нет', () => {
  const code = FIXES.replace(/^\s*\/\/.*$/gm, '');
  for (const key of ['moment_saved', 'shot_frame', 'frame_battle', 'frame_battle_none', 'frame_menu', 'moment_sign', 'moment_undo', 'moment_sign_title', 'moment_sign_ph', 'moment_sign_ok',
    'moment_sign_cancel', 'moment_undone', 'moment_signed', 'moment_full', 'moment_full_sub', 'moment_full_hint', 'frame_undone', 'frame_undone_battle', 'moment_undo_failed', 'moment_sign_failed', 'shots_full', 'moment_tip', 'moment_tip_touch', 'pad_moment', 'pad_rewind', 'day_today', 'day_yesterday',
    'why_cheat', 'why_cheat_short', 'keys_cheats', 'cheats_on', 'rewind_group_short']) {
    assert.strictEqual((code.match(new RegExp(`\\b${key}: `, 'g')) || []).length, 3, key);
  }
  for (const key of ['shot_saved', 'shot_moment', 'shot_only', 'shot_where', 'rewind_here']) assert.ok(!new RegExp(`\\b${key}: `).test(code), `${key} убран`);
  const go = [...code.matchAll(/\brewind_go: '([^']+)'/g)].map((m) => m[1]);
  assert.deepStrictEqual(go, ['Играть отсюда', 'Play from here', 'Von hier spielen']);
  assert.strictEqual((code.match(/rewind_group: \{ lines: '[^']+', run: '[^']+', own: '[^']+', other: '[^']+' \}/g) || []).length, 3);
  // Чит-меню в ⚙ — с клавишей в скобках, как «Турбо ×3 (T)»
  assert.deepStrictEqual([...code.matchAll(/\bcheats: '([^']+)'/g)].map((m) => m[1]), ['Чит-меню (C)', 'Cheat menu (C)', 'Cheat-Menü (C)']);
});

// P (takeShot) и «перед боем»: код — прямо из файла, движок и отправка — заглушки
function shotRig({ saveable = false, inBattle = true, battle = true, troop = 5, other = 5, keepStatus = 200, postError = null } = {}) {
  const start = FIXES.indexOf('        let shooting = false;');
  const end = FIXES.indexOf('        // --- Перемотка: точки ставит сама игра ---', start);
  assert.ok(start > 0 && end > start, 'takeShot в rpg-fixes.js');
  const toasts = [];
  const notes = [];
  const fetched = [];
  const T = { shot_failed: 'нет кадра', frame_battle: 'бой: начало — момент', frame_battle_none: 'в бою нельзя', frame_menu: 'в меню нельзя', mark_full: 'много', shots_full: 'много кадров', mark_failed: 'сбой' };
  const env = {
    hidden: () => false,
    SceneManager: { _scene: {} },
    toast: {},
    buildToast: () => {},
    capture: () => ({ kind: saveable ? 'mark' : 'shot', label: '', map: 'Cellar', id: 'p1', thumb: Promise.resolve('data:image/jpeg;base64,AA'), shot: Promise.resolve('') }),
    flash: () => {},
    post: async () => { if (postError) throw postError; return { id: 's1' }; },
    journal: () => {},
    gameNote: (t) => notes.push(t),
    shotToast: (pic, o) => toasts.push(o),
    mimicBite: () => {},
    T,
    battlePoint: battle ? { at: Date.now(), troop, point: Promise.resolve('b1') } : null,
    $gameParty: { inBattle: () => inBattle },
    $gameTroop: { _troopId: other },
    url: (rest) => `/m${rest || ''}`,
    fetch: async (u, o) => { fetched.push([u, o && o.method]); return { ok: keepStatus === 200, status: keepStatus }; },
    marksLimit: 200,
    keptAt: 7,
    Date,
  };
  const names = Object.keys(env);
  const { takeShot } = new Function(...names, `${FIXES.slice(start, end)}; return { takeShot };`)(...names.map((k) => env[k]));
  return { takeShot, toasts, notes, fetched, T };
}

test('P (rpg-fixes, takeShot): в бою — кадр, а точка «перед боем» этого боя становится моментом; другой бой, нет точки, мест нет — только кадр', async () => {
  let r = shotRig();
  await r.takeShot();
  assert.deepStrictEqual(r.fetched, [['/m/b1/keep', 'POST']], 'точка перед боем — в «Оставить»');
  assert.deepStrictEqual(r.toasts.map((o) => [o.kind, o.note, o.id, o.battleKept]), [['frame', r.T.frame_battle, 's1', true]]);
  // Другой бой — чужая точка не нужна
  r = shotRig({ other: 9 });
  await r.takeShot();
  assert.deepStrictEqual(r.fetched, []);
  assert.deepStrictEqual(r.toasts.map((o) => [o.kind, o.note]), [['frame', r.T.frame_battle_none]]);
  // Точки нет (пауза 30 с между точками боя)
  r = shotRig({ battle: false });
  await r.takeShot();
  assert.deepStrictEqual([r.fetched.length, r.toasts[0].note], [0, r.T.frame_battle_none]);
  // Момент не удалось сделать моментом — мест нет
  r = shotRig({ keepStatus: 409 });
  await r.takeShot();
  assert.strictEqual(r.toasts[0].note, r.T.mark_full);
  // В меню: не бой — «В меню игру сохранить нельзя»
  r = shotRig({ inBattle: false });
  await r.takeShot();
  assert.deepStrictEqual([r.fetched.length, r.toasts[0].kind, r.toasts[0].note], [0, 'frame', r.T.frame_menu]);
});

test('P (rpg-fixes, takeShot): на карте — момент с id и местом; мест нет — плашка «не сохранён» с лимитом из ответа сервера, у кадра — строка', async () => {
  let r = shotRig({ saveable: true });
  await r.takeShot();
  assert.deepStrictEqual(r.toasts.map((o) => [o.kind, o.id, o.place, o.note, o.prevKept]), [['moment', 's1', 'Cellar', '', 7]], 'prevKept — чтобы «Отменить» вернул keptAt');
  assert.deepStrictEqual(r.fetched, [], 'на карте точка перед боем не нужна');
  r = shotRig({ saveable: true, postError: Object.assign(new Error('full'), { full: true, limit: 150 }) });
  await r.takeShot();
  assert.deepStrictEqual(r.toasts.map((o) => o.kind), ['full']);
  r = shotRig({ postError: Object.assign(new Error('full'), { full: true }) });
  await r.takeShot();
  assert.deepStrictEqual([r.toasts.length, r.notes], [0, [r.T.shots_full]], 'кадру вместо плашки — строка про кадры, не про моменты');
  r = shotRig({ saveable: true, postError: new Error('500') });
  await r.takeShot();
  assert.deepStrictEqual([r.toasts.length, r.notes], [0, [r.T.mark_failed]]);
});

test('плашка после P (rpg-fixes): «Подписать» — PATCH с подписью, «Отменить» — DELETE; пустая подпись и Esc ничего не шлют; сбой — строка; касания плашки — не игре', async () => {
  const start = FIXES.indexOf('        async function toastCall(');
  const end = FIXES.indexOf('        // Вспышка, как у фотоаппарата', start);
  assert.ok(start > 0 && end > start, 'toastCall в rpg-fixes.js');
  const calls = [];
  const notes = [];
  let hidden = 0;
  let ok = true;
  let value = '  Перед покупкой меча ';
  const env = {
    toast: { _id: 'm 9', querySelector: () => ({ value }) },
    url: (rest) => `/marks/k/G${rest}`,
    fetch: async (u, o) => { calls.push([u, o.method, o.body]); if (!ok) throw new Error('offline'); return { ok: true }; },
    hideToast: () => { hidden++; },
    gameNote: (t) => notes.push(t),
    T: { moment_signed: 'подписано', moment_undone: 'убран', moment_undo_failed: 'не убралось', moment_sign_failed: 'подпись не записалась', frame_undone: 'кадр убран', frame_undone_battle: 'кадр убран, бой остался' },
    keptAt: 100, signing: Promise.resolve(), inTime: () => ({}), uppers: [],
  };
  const names = Object.keys(env);
  const { signDone, toastUndo, kept } = new Function(...names, `${FIXES.slice(start, end)}; return { signDone, toastUndo, kept: () => keptAt };`)(...names.map((k) => env[k]));
  await signDone(true);
  assert.deepStrictEqual(calls, [['/marks/k/G/m%209', 'PATCH', '{"label":"Перед покупкой меча"}']]);
  assert.deepStrictEqual(notes, ['подписано']);
  calls.length = 0;
  await signDone(false);
  value = '   ';
  await signDone(true);
  assert.deepStrictEqual(calls, [], 'Esc и пустая подпись — без запроса');
  // Плашка уходит сразу, до ответа: второе касание «Отменить» убирало уже убранное и говорило «Не убралось»
  const was = hidden;
  const undone = toastUndo();
  assert.strictEqual(hidden, was + 1);
  await undone;
  assert.deepStrictEqual(calls, [['/marks/k/G/m%209', 'DELETE', undefined]]);
  assert.strictEqual(notes.at(-1), 'убран');
  env.toast._kind = 'moment';
  env.toast._prevKept = 40;
  await toastUndo();
  assert.strictEqual(kept(), 40, 'момент убран — «Где вышли» снова пишется (keptAt как до P)');
  // Кадр: свои слова, keptAt не трогаем
  env.toast._kind = 'frame';
  env.toast._prevKept = 1;
  await toastUndo();
  assert.strictEqual(notes.at(-1), 'кадр убран');
  env.toast._battleKept = true;
  await toastUndo();
  assert.deepStrictEqual([notes.at(-1), kept()], ['кадр убран, бой остался', 40]);
  ok = false;
  await toastUndo();
  assert.strictEqual(notes.at(-1), 'не убралось', 'нет связи — не «убран» и не «не запомнилось»');
  value = 'Подпись';
  await signDone(true);
  assert.strictEqual(notes.at(-1), 'подпись не записалась');
  assert.ok(hidden >= 4, 'плашка закрывается');
  // Касания и клавиши внутри плашки — ей: как у чит-меню, иначе игра приняла бы их за ход
  const build = FIXES.slice(FIXES.indexOf('        function buildToast() {'), FIXES.indexOf('        function hideToast() {'));
  assert.match(build, /for \(const type of \['mousedown', 'mouseup', 'touchstart', 'touchmove', 'touchend', 'pointerdown', 'pointerup', 'click', 'wheel', 'contextmenu'\]\) \{\s*toast\.addEventListener\(type, \(e\) => \{ e\.stopPropagation\(\)/);
  assert.match(build, /input\.addEventListener\('keydown', \(e\) => \{\s*e\.stopPropagation\(\);/);
});

test('плашка после P (rpg-fixes): инструкция — только первые два раза, счёт в rpgfix_moment_tips; плашка стоит под ⚙, 5 секунд, в полосе сбоку от игры — на её ширину', () => {
  const src = FIXES.slice(FIXES.indexOf('        // kind: moment — момент сохранён;'), FIXES.indexOf('        function signOpen() {'));
  assert.match(src, /const tip = kind === 'moment' && tips < TIPS_SHOWN;/);
  assert.match(src, /localStorage\.setItem\(TIPS_KEY, String\(tips \+ 1\)\)/);
  assert.match(FIXES, /const TIPS_KEY = 'rpgfix_moment_tips';\s*const TIPS_SHOWN = 2;/);
  assert.match(src, /armToast\(kind === 'full' \? 8000 : tip \? 8000 : 5000\)/);
  const place = FIXES.slice(FIXES.indexOf('        function placeToast() {'), FIXES.indexOf('        // kind: moment — момент сохранён;'));
  assert.match(place, /gr\.bottom \+ 8/, 'под ⚙');
  assert.match(place, /const col = bar >= 100;/, 'полоса сбоку');
  assert.match(place, /Math\.min\(bar - 16, 240\)/, 'в ширину полосы');
  // Без тени у плашки: картинку игры закрывать нельзя
  assert.ok(!/#_shot \{[^}]*box-shadow/.test(FIXES), 'у плашки нет тени');
});

test('пульт на телефоне (rpg-fixes): «момент» и «перемотка» спрятаны, пока нет сервера моментов; мост __rpgMarkPad показывает их; перемотка открывается и идёт назад, пока палец на кнопке', () => {
  assert.match(FIXES, /<button type="button" id="_btn_moment" class="_btn _glass _mkbtn" hidden /);
  assert.match(FIXES, /<button type="button" id="_btn_rewind" class="_btn _glass _mkbtn" hidden /);
  // Без data-kc и data-act: bindButton их не берёт, у них свои обработчики
  assert.ok(!/id="_btn_(?:moment|rewind)"[^>]*data-(?:kc|act)/.test(FIXES));
  assert.match(FIXES, /window\.__rpgMarkPad = \{ shot: takeShot, rewindDown, rewindUp: \(\) => holdBack\(false\) \};/);
  assert.match(FIXES, /for \(const id of \['_btn_moment', '_btn_rewind'\]\) \{ const b = document\.getElementById\(id\); if \(b\) b\.hidden = false; \}/);
  // «Скрыть» на пульте — не из моментов: видна всегда, и сервер моментов ей не нужен
  assert.match(FIXES, /<button type="button" id="_btn_hide" class="_btn _glass _mkbtn" aria-label/);
  // Цель не меньше 44 px; прячутся вместе с пультом (они внутри #_mob_ctrl)
  assert.match(FIXES, /\._mkbtn \{[^}]*width: max\(44px, calc\(var\(--u\) \* 0\.8\)\); height: max\(44px, calc\(var\(--u\) \* 0\.8\)\)/);
  assert.match(FIXES, /<div id="_pad">[\s\S]*id="_btn_moment"[\s\S]*<\/div>\s*<button type="button" id="_btn_keys"/);
  // rewindDown: открывает как Backspace и держит; закрытую плёнку не держит (уже открыта — закрывает)
  const start = FIXES.indexOf('        const rewindDown = () => {');
  const rd = FIXES.slice(start, FIXES.indexOf('        window.addEventListener(\'keydown\', (e) => {\n            const action = KEY_ACTION', start));
  const calls = [];
  const mk = (open, hide = false) => new Function('hidden', 'rewind', 'doAction', 'holdBack', `${rd}; return rewindDown;`)(() => hide, open ? { style: { display: 'flex' } } : { style: { display: 'none' } }, (a) => calls.push(a), (on) => calls.push(`hold:${on}`));
  mk(false)();
  assert.deepStrictEqual(calls.splice(0), ['rewind', 'hold:true']);
  mk(true)();
  assert.deepStrictEqual(calls.splice(0), ['rewind'], 'открытую — закрывает, как Backspace');
  mk(false, true)();
  assert.deepStrictEqual(calls, [], 'под «Скрыть» кнопка молчит');
});

test('кнопки пульта: раньше моста пульт собрался — кнопки появятся сами; без моста — спрятаны; нажатие зовёт мост', () => {
  const tc = FIXES.slice(FIXES.indexOf("        document.getElementById('_btn_moment').addEventListener('pointerdown'"), FIXES.indexOf('        // --- Панель остальных клавиш ---'));
  assert.match(tc, /window\.__rpgMarkPad\.shot\(\)/);
  assert.match(tc, /window\.__rpgMarkPad\.rewindDown\(\)/);
  assert.match(tc, /window\.__rpgMarkPad\.rewindUp\(\)/);
  assert.match(tc, /\['pointerup', 'pointercancel', 'lostpointercapture'\]/, 'отпустили, ушли с кнопки, отменили касание — перемотка стоит');
  assert.match(tc, /if \(window\.__rpgMarkPad\) \{ document\.getElementById\('_btn_moment'\)\.hidden = false; rewindBtn\.hidden = false; window\.__rpgRefit\(\); \}/);
});

// Чит-меню из игры: клавиша C, мост __rpgOpenCheats, значок на ⚙. injectCheats и cheatsKept — прямо из файла
function cheatsRig({ stored = '', free = true } = {}) {
  const start = FIXES.indexOf('    function cheatsKept(raw) {');
  const end = FIXES.indexOf('    // Момент запомнен: кадр уезжает', start);
  assert.ok(start > 0 && end > start, 'injectCheats в rpg-fixes.js');
  const items = [];
  const keys = [];
  const ours = [];
  const appended = [];
  const listeners = {};
  const classes = new Set();
  let renders = 0;
  const win = { addEventListener: (t, f) => (listeners[t] = listeners[t] || []).push(f), parent: {} };
  const body = { appendChild: (el) => { appended.push(el); } };
  const docListeners = {};
  const document = {
    createElement: () => ({}), body,
    addEventListener: (t, f) => (docListeners[t] = docListeners[t] || []).push(f),
    getElementById: (id) => (id === '_sys_btn' ? { classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } } : null),
  };
  const state = { free };
  const env = {
    addMenuItem: (i) => items.push(i), keyHelp: keys, onOurKey: (kc, fn) => ours.push([kc, fn]), freeKey: () => state.free,
    window: win, document, localStorage: { getItem: () => stored }, location: { pathname: '/g' }, __rpgFixesV: '7',
    T: { cheats: 'Чит-меню (C)', cheats_on: 'включено', keys_cheats: 'C — чит-меню' }, renderMenu: () => { renders++; },
  };
  const names = Object.keys(env);
  const api = new Function(...names, `let cheatsBadge = false; ${FIXES.slice(start, end)}; injectCheats(); return { cheatsKept, badge: () => cheatsBadge };`)(...names.map((k) => env[k]));
  return { ...api, items, keys, ours, appended, listeners, classes, win, docListeners, state, renders: () => renders };
}

test('чит-меню из игры (rpg-fixes, cheatsKept): включённое с прошлого раза — по любому полю записи, в том числе новому формату; «как в игре» и пусто — нет', () => {
  const { cheatsKept } = cheatsRig();
  assert.strictEqual(cheatsKept(''), false);
  assert.strictEqual(cheatsKept(JSON.stringify({ speed: 4, exp: 1 })), false);
  assert.strictEqual(cheatsKept(JSON.stringify({ noclip: true })), true, 'сквозь стены');
  assert.strictEqual(cheatsKept(JSON.stringify({ on: true })), true, 'старый флаг');
  assert.strictEqual(cheatsKept(JSON.stringify({ rates: true, exp: 5 })), true, 'множители');
  assert.strictEqual(cheatsKept(JSON.stringify({ enc: 0 })), true, 'случайных боёв нет');
  assert.strictEqual(cheatsKept(JSON.stringify({ enc: 1, enemy: 1, frozen: { v: {}, gold: null } })), false, 'всё как в игре');
  assert.strictEqual(cheatsKept(JSON.stringify({ enemy: 0.5 })), true);
  assert.strictEqual(cheatsKept(JSON.stringify({ enemy: 'one' })), true);
  assert.strictEqual(cheatsKept(JSON.stringify({ frozen: { v: { 12: 100 }, gold: null } })), true, 'заморожена переменная');
  assert.strictEqual(cheatsKept(JSON.stringify({ frozen: { v: {}, gold: 5000 } })), true, 'заморожены деньги');
  assert.strictEqual(cheatsKept('{"noEncounters": true'), true, 'не разобралась запись — по слову true');
  assert.strictEqual(cheatsKept('{"noEncounters": '), false);
});

test('чит-меню из игры (rpg-fixes, injectCheats): C открывает, если свободна; сообщение rpg:key из библиотеки — так же; пункт ⚙ «Чит-меню (C)»; значок на ⚙ — из записи и из __rpgCheatsBadge', () => {
  const r = cheatsRig({ stored: JSON.stringify({ rates: true }) });
  assert.strictEqual(r.items.length, 1);
  assert.strictEqual(r.items[0].id, '_sys_cheat');
  assert.strictEqual(r.items[0].label, 'Чит-меню (C)');
  assert.deepStrictEqual(r.keys, [{ keyCode: 67, text: 'C — чит-меню' }], 'строка в «Клавишах»; не свободна — карточка её скроет по freeKey');
  assert.deepStrictEqual(r.ours.map(([kc]) => kc), [67]);
  // Включено с прошлого раза: значок и грузится при запуске
  assert.strictEqual(r.badge(), true);
  assert.strictEqual(r.items[0].note(), 'включено');
  assert.strictEqual(r.docListeners.DOMContentLoaded.length, 1, 'чит-меню грузится при запуске');
  // C: первый раз грузит скрипт и открывает, потом — переключает
  assert.strictEqual(r.appended.length, 0);
  r.ours[0][1]();
  assert.strictEqual(r.appended.length, 1);
  assert.strictEqual(r.appended[0].src, '/cheats.js?v=7');
  const calls = [];
  r.win.__rpgCheats = { open: () => calls.push('open'), toggle: () => calls.push('toggle') };
  r.appended[0].onload();
  assert.deepStrictEqual(calls, ['open']);
  r.ours[0][1]();
  r.win.__rpgOpenCheats();
  assert.deepStrictEqual(calls, ['open', 'toggle', 'toggle']);
  // Сообщение из библиотеки: C, нажатая мимо рамки игры. Своя — открывает; занята игрой — нет; чужое сообщение — нет
  const msg = (action, type = 'rpg:key', source = r.win.parent) => r.listeners.message.forEach((f) => f({ source, data: { type, action } }));
  msg('cheats');
  assert.strictEqual(calls.length, 4);
  r.state.free = false;
  msg('cheats');
  r.state.free = true;
  msg('shot');
  msg('cheats', 'other');
  msg('cheats', 'rpg:key', {});
  assert.strictEqual(calls.length, 4, 'занятая игрой C, чужое и не то действие — не открывают');
  // Значок на ⚙ ставит и снимает чит-меню
  r.win.__rpgCheatsBadge(false);
  assert.strictEqual(r.badge(), false);
  assert.ok(!r.classes.has('_cheats_on'));
  assert.strictEqual(r.items[0].note(), '');
  r.win.__rpgCheatsBadge(true);
  assert.ok(r.classes.has('_cheats_on'));
  assert.ok(r.renders() >= 2, 'меню перерисовывается');
  // Без включённого с прошлого раза — ни значка, ни загрузки при запуске
  const none = cheatsRig({ stored: JSON.stringify({ speed: 4 }) });
  assert.strictEqual(none.badge(), false);
  assert.strictEqual(none.docListeners.DOMContentLoaded, undefined);
});

test('игра под панелью (rpg-fixes, __rpgReserve): полоса справа — игра по центру остальной площади; шторка снизу — игра к верху, под ⚙; пустой вызов — как было', () => {
  const start = FIXES.indexOf('        const reserve = { right: 0, bottom: 0 };');
  const end = FIXES.indexOf('        const resizeObserver', start);
  assert.ok(start > 0 && end > start, '__rpgReserve в rpg-fixes.js');
  const win = { innerWidth: 1000, innerHeight: 600, devicePixelRatio: 1 };
  let scaled = 0;
  let forced = 0;
  let row = null;   // «момент» на пульте: { offsetWidth, top }
  const document = { getElementById: () => row && { offsetWidth: 44, getBoundingClientRect: () => ({ top: row }) }, documentElement: { style: { setProperty() {} } } };
  const env = { window: win, document, safeInsets: () => ({ left: 0, right: 0, top: 0 }), isStretched: false, applyScale: () => { scaled++; }, forceScaleUpdate: () => { forced++; } };
  const names = Object.keys(env);
  const { fit } = new Function(...names, `${FIXES.slice(start, end)}; return { fit };`)(...names.map((k) => env[k]));
  const full = fit(800, 600);
  assert.deepStrictEqual([full.sx, full.left], [1, 100]);
  win.__rpgReserve({ right: 320 });
  const right = fit(800, 600);
  assert.ok(Math.abs(right.sx - 680 / 800) < 1e-9 && right.sx === right.sy, 'справа 320 — игра уже, картинка целиком');
  assert.strictEqual(right.left, 0, 'и стоит в оставшейся площади');
  win.__rpgReserve({ bottom: 300 });
  const sheet = fit(800, 600);
  assert.deepStrictEqual([sheet.sy, sheet.top], [0.4, 60], 'шторка 300 — игра у верха под ⚙ (12 + 48) и ниже на столько, сколько осталось');
  win.__rpgReserve({ right: -5, bottom: 'abc' });
  assert.strictEqual(fit(800, 600).sx, 1, 'мусор вместо числа — не уменьшает');
  win.__rpgReserve({ right: 320 });
  win.__rpgReserve({});
  assert.deepStrictEqual([fit(800, 600).sx, scaled, forced], [1, 5, 5], '{} возвращает как было; каждый вызов пересчитывает без перезагрузки сцены');
  // Телефон стоя: картинка не заходит на «момент» и «перемотку»; высокому экрану место прежнее, а выше ряда ⚙ она не уходит
  const top = (w, h, at) => { Object.assign(win, { innerWidth: w, innerHeight: h }); row = at; return fit(816, 624).top; };
  assert.deepStrictEqual([top(390, 664, null), top(390, 664, 461)].map(Math.round), [183, 155]);
  assert.strictEqual(top(390, 844, 641), top(390, 844, null));
  assert.strictEqual(top(390, 420, 200), 60);
});

// Столбик С (colTop, stackCol, gameNote) на подделке страницы: прямоугольник плашки — из её style.top и ширины, по центру области игры
function colRig({ width = 390, height = 844, safeTop = 0, cx = width / 2, gear = true, menu = false } = {}) {
  const start = FIXES.indexOf('    // Столбик сообщений (место С)');
  const end = FIXES.indexOf('    // Снимок экрана игры, JPEG', start);
  assert.ok(start > 0 && end > start, 'столбик С в rpg-fixes.js');
  const els = [];
  const rect = (left, top, w, h) => ({ left, top, width: w, height: h, right: left + w, bottom: top + h });
  const mk = (w, h, { id = '', at = null, cls = [] } = {}) => {
    const c = new Set(cls);
    const e = {
      id, nodeType: 1, parentElement: null, isConnected: true, offsetWidth: w, offsetHeight: h, style: {},
      classList: { contains: (x) => c.has(x), add: (x) => c.add(x), remove: (x) => c.delete(x), toggle: (x, v) => (v ? c.add(x) : c.delete(x)) },
      getBoundingClientRect: () => (e.style.display === 'none' ? rect(0, 0, 0, 0) : at || rect(cx - w / 2, parseFloat(e.style.top) || 15, w, h)),
    };
    els.push(e);
    return e;
  };
  const nextW = [];
  const doc = {
    documentElement: { id: 'html' }, body: { appendChild: () => {} },
    createElement: () => { const [w, h] = nextW.shift() || [200, 32]; return mk(w, h); },
    getElementById: (id) => els.find((e) => e.id === id && e.isConnected) || null,
    querySelectorAll: () => els.filter((e) => e.id === 'plate' || e.id === '_spike_panel'),
    querySelector: (sel) => els.find((e) => e.id === { '#_goal ._g_plate': 'plate', '#_rewind ._rw_head': 'rwhead', '#_mob_ctrl._row_top #_btn_hide': 'padrow' }[sel]) || null,
  };
  const cs = (n) => ({ visibility: 'visible', display: n.style ? n.style.display || 'block' : 'block', opacity: '1', paddingTop: n.id === '_safe_area_probe' ? `${safeTop}px` : '0px', getPropertyValue: (k) => (k === '--rpg-cx' ? String(cx) : '') });
  mk(0, 0, { id: '_safe_area_probe' });
  // Ряд ⌨ ⚙ справа вверху: top = max(12, safe.top), кнопки 44
  const row = Math.max(12, safeTop);
  const gearEl = mk(44, 44, { id: '_sys_btn', at: rect(width - 12 - 44, row, 44, 44) });
  const keysEl = mk(44, 44, { id: '_btn_keys', at: rect(width - 12 - 44 - 8 - 44, row, 44, 44) });
  if (!gear) { gearEl.style.display = 'none'; keysEl.style.display = 'none'; }
  // Страница в рамке: границы столбика уходят окну Mimikin (rpg:col), чтобы плашка приглашения встала под ним
  const posted = [];
  const env = { window: { innerWidth: width, innerHeight: height, __rpgPanic: null, parent: { postMessage: (m) => posted.push(m) } }, document: doc, FRAMED: true, getComputedStyle: cs, setTimeout: () => 0, clearTimeout: () => {}, flipping: menu, menuShown: () => menu };
  const names = Object.keys(env);
  const api = new Function(...names, `${FIXES.slice(start, end)}; return { colTop, stackCol, gameNote };`)(...names.map((k) => env[k]));
  return { ...api, mk, nextW, rect, gearEl, keysEl, posted, byId: doc.getElementById };
}
const cross = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

test('столбик С (rpg-fixes, colTop и stackCol): на iPhone стоя короткая строка — ниже выреза; плашка цели, сообщение и «Ждём перевод» — одно под другим, не на ⌨ ⚙', () => {
  // Шторка открыта, ⌨ спрятан: «Нажмите на имя — кто это» (~260 px) ряда не задевает — но и под «островок» не встаёт
  const sheet = colRig({ safeTop: 47, gear: false });
  assert.strictEqual(sheet.colTop(260), 55, 'safe.top 47 + 8');
  assert.strictEqual(colRig({ safeTop: 0, gear: false }).colTop(260), 15, 'без выреза — как раньше');
  // Плашка цели, сообщение, облачный сейв и «Ждём перевод» сразу
  const col = colRig({ width: 844, height: 390, cx: 262 });
  const plate = col.mk(420, 50, { id: 'plate' });
  plate.style.top = `${col.colTop(420, { goal: false })}px`;
  col.nextW.push([300, 32]);
  col.gameNote('Moment saved', 4000);
  const sync = col.mk(220, 32, { id: '_cloud_sync_ui' });
  sync.style.display = 'block';
  const wait = col.mk(180, 34, { id: '_tl_wait', cls: ['_show'] });
  col.stackCol();
  const note = col.byId('_game_note');
  const boxes = [plate, note, sync, wait].map((e) => e.getBoundingClientRect());
  assert.deepStrictEqual(boxes.map((r) => r.top), [15, 73, 113, 153], 'сверху вниз: цель, сообщение, сейв, «Ждём перевод»');
  // Окну Mimikin — края и низ столбика вместе с плашкой цели: круг «Вместе» ложился на её крестик; одно и то же второй раз не шлётся
  assert.deepStrictEqual(col.posted.at(-1), { type: 'rpg:col', on: true, left: 52, right: 472, bottom: 187 });
  const sent = col.posted.length;
  col.stackCol();
  assert.strictEqual(col.posted.length, sent, 'без изменений — без нового сообщения');
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) assert.ok(!cross(boxes[i], boxes[j]), `${i} и ${j} не друг на друге`);
    for (const btn of [col.gearEl, col.keysEl]) assert.ok(!cross(boxes[i], btn.getBoundingClientRect()), `${i} не на ⌨ ⚙`);
  }
  // Сообщение ушло — остальные поднимаются
  note.style.display = 'none';
  col.stackCol();
  assert.deepStrictEqual([sync, wait].map((e) => e.getBoundingClientRect().top), [73, 113]);
  assert.strictEqual(col.posted.at(-1).bottom, 147, 'столбик стал короче — окно знает');
  sync.style.display = 'none'; wait.classList.remove('_show'); wait.style.display = 'none';
  col.stackCol();
  assert.deepStrictEqual(col.posted.at(-1), { type: 'rpg:col', on: true, left: 52, right: 472, bottom: 65 }, 'осталась плашка цели');
  plate.style.display = 'none';
  col.stackCol();
  assert.deepStrictEqual(col.posted.at(-1), { type: 'rpg:col', on: false }, 'пусто — плашка возвращается наверх');
  // Журнал подтормаживаний: на телефоне вверху — круг под ним, на компьютере внизу — ни при чём
  const log = col.mk(480, 100, { id: '_spike_panel', at: col.rect(10, 68, 480, 100) });
  col.stackCol();
  assert.strictEqual(col.posted.at(-1).bottom, 168);
  log.getBoundingClientRect = () => col.rect(10, 240, 480, 140);
  col.stackCol();
  assert.deepStrictEqual(col.posted.at(-1), { type: 'rpg:col', on: false });
  // Широкая плашка на телефоне стоя задевает ряд ⌨ ⚙ — весь столбик под ним
  const tall = colRig({ safeTop: 47 });
  tall.nextW.push([300, 32]);
  tall.gameNote('A longer message about the cloud save');
  assert.strictEqual(tall.byId('_game_note').getBoundingClientRect().top, 47 + 44 + 14);
});

test('столбик С (rpg-fixes, colTop): телефон лёжа, картинка на весь экран — под ⚙ второй ряд кнопок пульта: длинная строка встаёт под ним, короткая между ними и краем не прыгает', () => {
  const col = colRig({ width: 844, height: 390 });
  assert.strictEqual(col.colTop(520), 15, 'второго ряда нет: до ⌨ строка не достаёт');
  col.mk(44, 44, { id: 'padrow', at: col.rect(844 - 116 - 44, 64, 44, 44) });
  assert.strictEqual(col.colTop(520), 64 + 44 + 14, 'под рядом');
  assert.strictEqual(col.colTop(300), 15, 'короткой ряд не мешает');
});

test('столбик С (rpg-fixes, colTop): открытая полоска ⌨ — ещё один ряд, а раскрытая клавиатура A–Z — нет; при перемотке строка под её шапкой, плашка цели на месте; на переключатель в меню ⚙ — ни строки', () => {
  const col = colRig();
  const strip = col.mk(300, 40, { id: '_keys_panel', at: col.rect(45, 72, 300, 40) });
  assert.strictEqual(col.colTop(200), 72 + 40 + 14, 'под полоской');
  strip.classList.add('_abc');
  assert.strictEqual(col.colTop(200), 12 + 44 + 14, 'клавиатура в треть экрана: строка под ней легла бы на картинку');
  col.mk(390, 120, { id: 'rwhead', at: col.rect(0, 0, 390, 120) });
  assert.strictEqual(col.colTop(200), 128, 'перемотка: под шапкой с вкладками');
  assert.strictEqual(col.colTop(200, { goal: false }), 70, 'плашка цели — под перемоткой, её место прежнее');
  // Ответ о передаче застыл под перемоткой — сообщению о точке он не мешает
  col.mk(390, 120, { id: '_rewind', at: col.rect(0, 0, 390, 844) });
  const card = col.mk(300, 42, { id: '_trade_card' });
  card.style.display = 'flex';
  col.nextW.push([200, 32]);
  col.gameNote('Kept');
  assert.strictEqual(col.byId('_game_note').getBoundingClientRect().top, 128, 'сразу под шапкой, а не под спрятанной карточкой');
  const menu = colRig({ menu: true });
  menu.gameNote('Auto text is on');
  assert.strictEqual(menu.byId('_game_note'), null, 'ответ — сам переключатель');
});

test('слои в игре (rpg-fixes, cheats.js): явные z-index по одной таблице — стрелка, пульт, Л, П, меню ⚙, С и Т, перемотка, сообщение над ней, «Скрыть»', () => {
  const z = (src, re, what) => { const m = re.exec(src); assert.ok(m, what); return Number(m[1]); };
  const layers = [
    ['стрелка цели (И)', z(FIXES, /#_goal \{[^}]*z-index: (\d+)/, '#_goal')],
    ['пульт', z(FIXES, /#_mob_ctrl \{[^}]*z-index: (\d+)/, '#_mob_ctrl')],
    ['счётчик кадров (Л)', z(FIXES, /monitor\.style\.cssText = `[^`]*z-index: (\d+)/, '#_fps_monitor')],
    ['место П', z(FIXES, /\._rpg_place \{[^}]*z-index: (\d+)/, '._rpg_place')],
    ['меню ⚙ (М)', z(FIXES, /#_sys_menu_container \{[^}]*z-index: (\d+)/, '#_sys_menu_container')],
    ['плашка после P (Т)', z(FIXES, /#_shot \{[^}]*z-index: (\d+)/, '#_shot')],
    ['перемотка', z(FIXES, /#_rewind \{[^}]*z-index: (\d+)/, '#_rewind')],
    // Сообщение — над плёнкой: «Оставлено» и «Этой точки уже нет» говорят о ней, а под ней их не прочесть
    ['сообщение (С)', z(FIXES, /el\.style\.zIndex = '(\d+)';\s*el\.style\.display = 'block';/, '#_game_note')],
    ['«Скрыть»', z(FIXES, /cover\.id = '_panic';\s*cover\.style\.cssText = '[^']*z-index:(\d+)/, '#_panic')],
  ];
  for (let i = 1; i < layers.length; i++) assert.ok(layers[i - 1][1] < layers[i][1], `${layers[i - 1][0]} ниже, чем ${layers[i][0]}`);
  const P = layers[3][1], C = layers[5][1];
  // Журнал подтормаживаний — в слое счётчика: выше меню ⚙ он закрывал пункт, которым его выключают
  assert.strictEqual(z(FIXES, /panel\.id = '_spike_panel';[\s\S]{0,900}?z-index: (\d+)/, '#_spike_panel'), layers[2][1]);
  // Все панели П — в одном слое; строки С, кроме сообщения, и плашка после P (Т) — в одном
  assert.strictEqual(z(FIXES, /#_whois \{ z-index: (\d+)/, '#_whois'), P);
  // Карточка записки с карты — ниже панелей и меню ⚙: на телефоне она ложилась на плитки открытого меню
  assert.ok(z(GHOSTS, /#_map_note \{[^}]*z-index: (\d+)/, '#_map_note') < P, '#_map_note ниже места П и меню ⚙');
  assert.strictEqual(z(CHEATS, /#_cheats \{[^}]*z-index: (\d+)/, '#_cheats'), P);
  assert.strictEqual(z(FIXES, /syncDiv\.style\.cssText = '[^']*z-index:(\d+)/, '#_cloud_sync_ui'), C, 'облачный сейв — не выше «Скрыть»');
  assert.strictEqual(z(FIXES, /#_tl_wait \{[^}]*z-index: (\d+)/, '#_tl_wait'), C);
  // Столбик С — по центру области игры, а не окна
  assert.match(FIXES, /syncDiv\.style\.cssText = '[^']*left:var\(--rpg-cx, 50%\)/);
});

test('мост точек для чит-меню (rpg-fixes): rememberPoint — auto/cheat без «side», id или false; loadPoint ставит «До перемотки» и на 404 даёт false', async () => {
  const start = FIXES.indexOf('        async function rememberPoint(');
  const end = FIXES.indexOf('        async function fetchValue(', start);
  assert.ok(start > 0 && end > start, 'rememberPoint/loadPoint в rpg-fixes.js');
  const posted = [];
  const notes = [];
  const applied = [];
  let postResult = { id: 'c1' };
  let value = { s: 1 };
  let capturing = true;
  const env = {
    capture: (o) => (capturing ? { ...o, tag: 'cap' } : null),
    post: async (b) => { posted.push(b); if (postResult instanceof Error) throw postResult; return postResult; },
    fetchValue: async () => { if (!value) throw new Error('404'); return value; },
    applySave: async (j) => { applied.push(j); },
    gameNote: (t) => notes.push(t),
    T: { rewind_gone: 'нет точки', mark_load_failed: 'не загрузилось' },
  };
  const names = Object.keys(env);
  const { rememberPoint, loadPoint } = new Function(...names, `${FIXES.slice(start, end)}; return { rememberPoint, loadPoint };`)(...names.map((k) => env[k]));
  assert.strictEqual(await rememberPoint('До облегчения'), 'c1');
  assert.deepStrictEqual([posted[0].kind, posted[0].why, posted[0].label, posted[0].side], ['auto', 'cheat', 'До облегчения', undefined], 'точка перед читом: не «сторонняя», не момент');
  postResult = new Error('500');
  assert.strictEqual(await rememberPoint('x'), false);
  capturing = false;
  assert.strictEqual(await rememberPoint('x'), false, 'нечего снять (бой, меню) — false');
  capturing = true;
  posted.length = 0;
  assert.strictEqual(await loadPoint('c1'), true);
  assert.deepStrictEqual(applied, [{ s: 1 }]);
  assert.deepStrictEqual([posted.length, posted[0].why, posted[0].side], [1, 'back', true], 'несохранённое не пропадает: «До перемотки»');
  value = null;
  posted.length = 0;
  assert.strictEqual(await loadPoint('gone'), false);
  assert.deepStrictEqual([notes.at(-1), posted.length], ['нет точки', 0], 'на 404 страховка не пишется и игра не трогается');
});

test('точка перед боем (rpg-fixes): BattleManager.setup запоминает battlePoint, endBattle сбрасывает', () => {
  assert.match(FIXES, /hook\(BattleManager, 'setup', \(orig\) => function \(troopId\) \{[\s\S]{0,600}battlePoint = \{ at: Date\.now\(\), troop: Number\(troopId\) \|\| 0, point: autoPoint\('battle', enemies\) \};/);
  assert.match(FIXES, /hook\(BattleManager, 'endBattle', \(orig\) => function \(\) \{\s*battlePoint = null;/);
});

test('плашка после P (rpg-fixes): касание мимо плашки при подписи — записать; цели от 44 px на телефоне; лёжа плашка без места и подсказки; «включено» словом у пункта ⚙', () => {
  assert.match(FIXES, /toast\.querySelector\('\._t_catch'\)\.addEventListener\('click', \(e\) => \{\s*signDone\(true\);/);
  assert.match(FIXES, /@media \(pointer: coarse\) \{ #_shot button, #_shot \._t_edit input \{ min-height: 44px; \} \}/);
  assert.match(FIXES, /#_shot, #_shot \* \{ box-sizing: border-box; \}/, 'ширина плашки — вместе с рамкой и полями');
  assert.match(FIXES, /max-height: 520px\) \{ #_shot\[data-kind="moment"\] \._s1/);
  assert.match(FIXES, /\$\{shown\}\$\{note \? `: <span class="_sys_note">\$\{note\}<\/span>` : ''\}/, 'значение пункта с выбором — текстом в строке, без точки');
  assert.ok(!/_sys_item\._noted/.test(FIXES), 'золотой точки у пункта ⚙ нет');
});

// --- «Кто есть кто» в игре: кто говорит (setupWhois — окно имени по общему признаку, подпись первой строкой, лицо, указатель more) ---
// Реплика на подделке: окно имени (или его нет), окно сообщения с первой строкой, лицо; люди — ответ сервера (people + more).
// extra — ещё окна, что считаются открытыми (второе окно сообщений FTKR и его окно имени); vars — $gameVariables; asked — адреса
// запросов к серверу; tick — шаг таймеров setupWhois (заранний запрос людей) без ready()
function speakerRig({ people, more = [], box = null, lines = [], face = { f: '', i: 0 }, speakerName = '', noSpoil = false, msgExtra = {}, actors = {}, vars = {}, settings = {} } = {}) {
  const start = FIXES.indexOf('    // --- Пиксельный бюст вместо силуэта ---');
  const end = FIXES.indexOf('    // --- Клавиши самой игры', start);
  const page = fakePage();
  const panel = panelLock(page);
  const intervals = [];
  const store = { ...settings };
  const extra = [];
  const asked = [];
  // Окно сообщения 816×180 на странице с (0, 500); текст с newLineX (4 без лица, 168 с лицом), шрифт — 20 px на знак
  const msg = { _textState: null, pause: false, padding: 12, width: 816, height: 180, isOpen: () => true, newLineX: () => (face.f ? 168 : 4), textWidth: (t) => String(t).length * 20, lineHeight: () => 36, ...msgExtra };
  const scene = { _nameBoxWindow: box && !box.plugin ? box : null, _messageWindow: msg, _windowLayer: { children: [msg] } };
  if (box && box.plugin) msg[box.plugin] = box;
  const T = new Proxy({ whois_scenes: (n) => `${n} scenes`, whois_found: (n) => `${n} found`, whois_nums: { f: 'Her numbers', m: 'His', x: 'Numbers' }, whois_next_h: { f: 'Next', m: 'Next', x: 'Next' },
    whois_scenes_btn: { f: 'Her scenes', m: 'His scenes', x: 'Scenes' }, whois_grp: { main: 'Main', scenes: 'With scenes', minor: 'Minor' } }, { get: (t, k) => (k in t ? t[k] : String(k)) });
  class Window_Message {}
  Object.setPrototypeOf(msg, Window_Message.prototype);
  const gm = { speakerName: () => speakerName, faceName: () => face.f, faceIndex: () => face.i, allText: () => gm._texts.join('\n'), _texts: lines, hasText: () => gm._texts.length > 0 };
  const env = {
    GAME_ID: 'G', window: page.win, location: { search: noSpoil ? '?nospoil=1' : '' }, UI_TEXT: { en: T }, T,
    hintsGet: async (u) => { asked.push(u); return /\/next\?/.test(u) ? { none: true } : { people, more }; },
    hintsUrl: (u) => u, msgText: MSG_TEXT, Window_Message,
    SceneManager: { _scene: scene },
    winShown: (w) => !!w && w.shown !== false && (w === msg || w === box || extra.includes(w)),
    pageRectOf: (w) => (w === msg ? { left: 0, top: 500, width: 816, height: 180 } : { left: 100, top: 400, width: 56, height: 29 }),
    $gameMessage: gm,
    $gameActors: { actor: (n) => (actors[n] ? { name: () => actors[n] } : null) }, $gameParty: { members: () => [] },
    $gameVariables: { value: (n) => (n in vars ? vars[n] : 0) }, $gameMap: { mapId: () => 1 },
    mkEl: page.mk, styleCodeWhois: () => {}, icon: (n) => n, keepInside: () => {}, document: page.doc,
    setInterval: (f) => { intervals.push(f); return intervals.length; }, clearInterval: () => {}, requestAnimationFrame: (f) => f(),
    OUR_UI: '#_sys_menu_container, #_mob_ctrl', OUR_LAYERS: '#_rewind, #_keys, #_hints, #_codehelp, #_whois, #_shot, #_goal, #_game_note', uppers: [], FRAMED: true, cleanView: false,
    gameSettings: { get: (k) => store[k], set: (k, v) => { store[k] = v; } }, gameNote: () => {}, sheetDrag: () => {},
    Graphics: { width: 816 }, localStorage: { getItem: () => '1', setItem: () => {} },
  };
  const keys = Object.keys(env);
  new Function(...keys, `${FIXES.slice(start, end)}; setupWhois();`)(...keys.map((k) => env[k]));
  const settle = async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r)); };
  const ready = async () => { await page.win.__rpgWhois.load(true); await settle(); };
  const tick = async () => { intervals.slice().forEach((f) => f()); await settle(); };
  const press = (at) => { const down = page.fire('pointerdown', at); page.fire('pointerup', at); return down; };
  const shell = () => page.body.kids.find((k) => k.attrs && k.id === '_whois') || page.body.kids.find((k) => k.classList && k.classList.contains('_rpg_place'));
  const open = () => { const p = shell(); return !!p && p.style.display !== 'none'; };
  return { page, panel, msg, scene, gm, store, extra, asked, Window_Message, ready, settle, tick, press, open, shell, who: () => page.win.__rpgWhoNow(), W: page.win.__rpgWhois };
}
// Где на странице подпись первой строкой (0 + 12 + 4, 500 + 12) и лицо (12…180 по x)
const AT_LABEL = { clientX: 30, clientY: 520 };
const AT_FACE = { clientX: 60, clientY: 580 };
const AT_BOX = { clientX: 120, clientY: 415 };

test('ingame-speaker: имя первой строкой без окна имени («Tsurumi» ⏎ «"…"», «Лорена:», «【Daichi】», «Tsurumi: текст») — это она: карточка с первой строки, P и «Кто здесь»; «Tsurumi!» без кавычки и незнакомое «Haruki: текст» — не подпись', async () => {
  const people = [{ id: 'i', src: 'Tsurumi', name: 'Tsurumi', met: true, gender: 'f', scenes: 3 }, { id: 's', src: 'Лорена', name: 'Lorena', met: true, gender: 'f' }, { id: 'r', src: 'Daichi', name: 'Daichi', met: true, gender: 'm' }];
  const rig = speakerRig({ people, lines: ['Tsurumi', '"... Huff!... Huff!..."'] });
  await rig.ready();
  assert.deepStrictEqual(rig.who(), { id: 'i', src: 'Tsurumi' }, 'P знает, кто говорит');
  assert.strictEqual(rig.W.here()[0] && rig.W.here()[0].p.id, 'i', '«Кто здесь»: говорит она');
  assert.ok(rig.press(AT_LABEL).stopped, 'касание по подписи — карточке');
  assert.ok(rig.open(), 'карточка открыта');
  rig.panel.close();
  assert.ok(!rig.press({ clientX: 600, clientY: 600 }).stopped, 'мимо подписи — игре (листать)');
  for (const [lines, id] of [[['Лорена:\\m[1]', 'Ну что?'], 's'], [['\\C[2]【Daichi】\\C[0]', 'Пошли.'], 'r'], [['Tsurumi!', 'Wait for me!'], null], [['Tsurumi: Hi there', ''], 'i'], [['Haruki: Hi there', ''], null]]) {
    const r2 = speakerRig({ people, lines });
    await r2.ready();
    assert.strictEqual((r2.who() || {}).id, id || undefined, lines[0]);
  }
});

test('ingame-speaker: окно имени — таким, каким оно нарисовано: «\\N[1]» MZ — имя героя, «\\c» без скобок (Yanfly) не оставляет букву', async () => {
  const people = [{ id: 'r', src: 'Garret', name: 'Garret', met: true, gender: 'm' }, { id: 'z', src: 'リゼ', name: 'Lise', met: true, gender: 'f' }];
  const box = { _name: '\\N[1]', shown: true, openness: 255, convertEscapeCharacters: (t) => t.replace(/\\N\[1\]/gi, 'Garret') };
  const rig = speakerRig({ people, box, lines: ['Hey.'] });
  await rig.ready();
  assert.deepStrictEqual(rig.who(), { id: 'r', src: 'Garret' });
  assert.ok(rig.press(AT_BOX).stopped && rig.open(), 'нажатие на окно имени — карточка');
  const yep = speakerRig({ people, box: { _text: '\x1bc[27]リゼ\x1bc', shown: true, openness: 255, convertEscapeCharacters: (t) => t }, lines: ['…'] });
  await yep.ready();
  assert.deepStrictEqual(yep.who(), { id: 'z', src: 'リゼ' }, '«リゼc» — не имя');
});

test('ingame-speaker: окно имени плагина находится по общему признаку (Drill: messageWindow._drill_DNB_nameWindow, текст в _drill_text); окно названия карты — не окно имени', async () => {
  const people = [{ id: 'l', src: 'イルメラ', name: 'Irmela', met: true, gender: 'f' }];
  const box = { plugin: '_drill_DNB_nameWindow', _drill_text: '\\fn[TitleFont]\\c[24]イルメラ', shown: true, openness: 255, convertEscapeCharacters: (t) => t.replace(/\\/g, '\x1b') };
  const rig = speakerRig({ people, box, lines: ['……'] });
  await rig.ready();
  assert.deepStrictEqual(rig.who(), { id: 'l', src: 'イルメラ' });
  assert.ok(rig.press(AT_BOX).stopped && rig.open());
  const map = speakerRig({ people, box: { plugin: '_mapNameWindow', _text: 'イルメラ', shown: true, openness: 255 }, lines: ['……'] });
  await map.ready();
  assert.strictEqual(map.who(), null, 'имя карты — не говорящий');
});

test('ingame-speaker: имя с украшением сводится, как у сервера (sceneCast.norm): «Mila (lv.12)» — Mila, «Man 1» — Man', async () => {
  const people = [{ id: 'u', src: 'Mila', name: 'Mila', met: true, gender: 'f' }, { id: 'm', src: 'Man', name: 'Man', met: true, nameless: true }];
  for (const [said, id] of [['Mila (lv.12)', 'u'], ['Man 1', 'm'], ['Mila', 'u']]) {
    const rig = speakerRig({ people, box: { _name: said, shown: true, openness: 255 }, lines: ['…'] });
    await rig.ready();
    assert.strictEqual(rig.who() && rig.who().id, id, said);
  }
});

test('ingame-speaker: пауза «\\!» посреди реплики — не печать: нажатие на окно имени открывает карточку; пока печатается — игре', async () => {
  const people = [{ id: 's', src: 'Sister', name: 'Sister', met: true, gender: 'f' }];
  const rig = speakerRig({ people, box: { _name: 'Sister', shown: true, openness: 255 }, lines: ['Wait...\\! Listen.'], msgExtra: { _textState: {}, pause: true } });
  await rig.ready();
  assert.ok(rig.press(AT_BOX).stopped && rig.open(), 'на паузе — карточка');
  rig.panel.close();
  rig.msg.pause = false;
  assert.ok(!rig.press(AT_BOX).stopped, 'печатается — касание игре');
});

test('ingame-speaker: имени нет — говорящий по лицу (своя клетка или лист человека от сервера, cells); показанное незнакомое имя лицо не перебивает; «Без спойлеров» — только встреченного', async () => {
  const nako = { id: 's', src: 'Nako', name: 'Nako', met: true, gender: 'f', face: { f: '1Nako1', i: 0 }, cells: ['1Nako1#*'] };
  const rig = speakerRig({ people: [nako], lines: ['……'], face: { f: '1Nako1', i: 3 } });
  await rig.ready();
  assert.deepStrictEqual(rig.who(), { id: 's', src: 'Nako' }, 'весь лист — её');
  assert.ok(rig.press(AT_FACE).stopped && rig.open(), 'нажатие на лицо — карточка');
  const lil = { id: 'l', src: 'Lilith', name: 'Lilith', met: false, gender: 'f', face: { f: 'Lil', i: 0 }, cells: ['Lil#0'] };
  const masked = speakerRig({ people: [lil], box: { _name: 'Veiled Lady', shown: true, openness: 255 }, lines: ['…'], face: { f: 'Lil', i: 0 } });
  await masked.ready();
  assert.strictEqual(masked.who(), null, 'игра назвала её иначе — лицо не раскрывает');
  const q = speakerRig({ people: [lil], box: { _name: '???', shown: true, openness: 255 }, lines: ['…'], face: { f: 'Lil', i: 0 }, noSpoil: true });
  await q.ready();
  assert.strictEqual(q.who(), null, '«???» под замком: не встречена — не по лицу');
  const q2 = speakerRig({ people: [{ ...lil, met: true }], box: { _name: '???', shown: true, openness: 255 }, lines: ['…'], face: { f: 'Lil', i: 0 }, noSpoil: true });
  await q2.ready();
  assert.strictEqual(q2.who() && q2.who().id, 'l', 'встречена — по лицу');
});

test('ingame-speaker: говорящий вне списка из 40 (указатель more) — карточка по окну имени и P; в списке «Все люди» его нет', async () => {
  const people = [{ id: 'a', src: 'Ivena', name: 'Ivena', met: true, gender: 'f', scenes: 30 }];
  const more = [{ id: 'e', src: 'Henrietta', spell: ['Henrietta', 'ヘンリエッタ'], msgs: 186, cells: [] }];
  const rig = speakerRig({ people, more, box: { _name: 'ヘンリエッタ', shown: true, openness: 255 }, lines: ['…'] });
  await rig.ready();
  assert.deepStrictEqual(rig.who(), { id: 'e', src: 'Henrietta' });
  assert.ok(rig.press(AT_BOX).stopped && rig.open(), 'карточка открылась');
  assert.strictEqual(rig.W.counts(), 1, 'в списке — только люди списка');
});

test('ingame-speaker: подпись первой строкой в игре — то же правило, что у сервера (speaker.parse): имя, форма, строки и «строка целиком подпись»; неоднозначное решает note; служебные слова и заголовки — те же', () => {
  const start = FIXES.indexOf('    // --- Подпись первой строкой');
  const end = FIXES.indexOf('    // --- «Кто есть кто» прямо в игре ---', start);
  assert.ok(start > 0 && end > start, 'speakerLine в rpg-fixes.js');
  const copy = new Function(`${FIXES.slice(start, end)}; return speakerLine;`)();
  const speaker = require('./src/utils/speaker.js');
  const sceneCast = require('./src/services/sceneCast.js');
  const actors = { 1: 'Garret', 2: 'Bria' };
  const vars = { 5: 'Edmund', 7: '\x1bN[2]', 13: '12' };
  const env = { actorOf: (n) => actors[n], partyOf: (n) => actors[n], varOf: (n) => vars[n] };
  const known = new Set(['Haruki', 'Marta', 'Kiri', '伊尔梅拉', 'Male sailor 1', 'Daichi', 'Stella', 'Female baker']);
  // Все формы правила: однозначные, неоднозначные, украшения, коды перед подписью, значения, служебные слова, заголовки, окно MZ
  const cases = [
    ['', ['Лорена:\\m[1]', 'Ну?']], ['', ['\\C[17]【River Halfling】 \\C[0]', 'Хм.']], ['', ['Tsurumi', '"... Huff!"']], ['', ['◆Heroｔ', '「…」']],
    ['', ['\\C[2]Лира\\C[0]:', 'Привет']], ['', ['\x1bC[2]Лира\x1bC[0]:', 'Привет']], ['', ['\\n<Лира>Привет', '']], ['', ['\\n <Kohana>', 'Hi']],
    ['', ['\\nc<\\V[5]>', '…']], ['', ['\\n<Commander (lv.\\V[13])>Halt', '']], ['', ['\\F[kiri_smile]\\AA[1]\\n<Kiri>', 'Hehe.']],
    ['', ['Hm?', '"…"']], ['', ['ええと', '（…）']], ['', ['お姉さん', '「…」']], ['', ['Stella: Well, then', '']], ['', ['Haruki: Hm, fine.', '']],
    ['', ['Extra Task accepted: Find Haruki', '']], ['', ['HP: 10', '']], ['', ['Well then:', 'x']], ['', ['Old Man:', 'Yes']],
    ['', ['Male sailor 1:', '"Hey!"']], ['', ['Male sailor 1:', 'Hey!']], ['', ['Female baker', '"Sit down."']], ['', ['\\V[12]', '"…"']],
    ['', ['\\V[5]:', 'Hello.']], ['', ['【\\V[7]】', '…']], ['', ['【Daichi】Пошли.', '']], ['', ['【当前目标】前往城镇', '']], ['', ['【？？？】', '……']],
    ['', ['Edda「Hello」', '']], ['', ['伊尔梅拉「你好」', '']], ['', ['获得了「灯笼7」', '']], ['', ['\\C[3]Marta\\C[0]', "We are staying here tonight?"]],
    ['', ['\\F[kiri_smile]\\AA[1]Kiri', 'Hehehe.']], ['', ['Tsurumi & Maria', '"Yes!"']], ['', ['Dr. Sherry:', 'Next.']], ['', ['Unlock Condition', '"…"']],
    ['', ['View: Hall', '']], ['', ['BAD END 4', '"…"']], ['', ['■Dice roll result:', '4 or less = fail']], ['', ['Yui, Erin, Hisame:', 'Hi!']],
    ['', ['\\N[1]:', 'Let us go.']], ['', ['\\P[2]', '「…」']], ['', ['Tsurumi::', 'Typo.']], ['', ['Tsurumi!', 'Wait for me!']], ['', ['Lira\nHi there', '']],
    ['\\N[1]', ['Hey.']], ['Mila', ['\\n<Mia>Hi']], ['', ['', '']], ['', []],
  ];
  for (const [nm, note] of [['да', () => true], ['нет', () => false], ['по людям', (form, name) => known.has(name)]]) {
    for (const [box, lines] of cases) {
      const a = speaker.parse(box, lines, { ...env, note });
      const b = copy.parse(box, lines, { ...env, note });
      assert.deepStrictEqual({ who: b.who, how: b.how, label: b.label, rows: b.rows }, { who: a.who, how: a.how, label: a.label, rows: a.rows }, `${nm}: ${box}|${lines.join(' ⏎ ')}`);
    }
  }
  // Неоднозначное без note (людей ещё нет) — не подпись, однозначное — подпись
  assert.strictEqual(copy.parse('', ['Haruki: Hm, fine.'], env).who, '');
  assert.strictEqual(copy.parse('', ['Haruki:', 'Hm.'], env).who, 'Haruki');
  assert.deepStrictEqual([...copy.SERVICE_WORDS].sort(), [...speaker.SERVICE_WORDS].sort(), 'служебные слова — тот же список');
  for (const w of ['View', 'Unlock Condition', 'For TEST', 'Quest Innkeeper', '開放条件', '系统', 'Guide', 'Status 2', 'Lira']) assert.strictEqual(copy.serviceName(w), speaker.serviceName(w), w);
  for (const w of ['BAD END 4', 'TRUE END', 'Lantern End', 'Tutorial', 'Подсказка 2', '【ヒント】', 'Lira', 'Endo']) assert.strictEqual(copy.notName(w), sceneCast.notName(w), w);
});

test('ingame-speaker: мишень подписи первой строкой — по ширине самой подписи, от 44 px, растёт вверх (под ней реплика — игре); безымянная роль и незнакомое имя — касание игре; выключатель гасит и подпись, и лицо', async () => {
  const people = [{ id: 's', src: 'Лорена', name: 'Lorena', met: true, gender: 'f' }, { id: 'g', src: 'Guard', name: 'Guard', met: true, nameless: true },
    { id: 'n', src: 'Nako', name: 'Nako', met: true, gender: 'f', face: { f: 'Nako', i: 0 }, cells: ['Nako#0'] }];
  const more = [{ id: 'm', src: 'Man', name: 'Man', nameless: true, msgs: 40 }];
  // «Лорена:» нарисована шириной 7 знаков (140 px): касание по двоеточию — карточке; первая строка 512…548, вторая — с 548
  const rig = speakerRig({ people, lines: ['Лорена:', 'Ну что?'] });
  await rig.ready();
  assert.ok(rig.press({ clientX: 150, clientY: 530 }).stopped && rig.open(), 'по «:» в конце подписи');
  rig.panel.close();
  assert.ok(rig.press({ clientX: 30, clientY: 506 }).stopped, 'строка 36 px — зона 44 px растёт вверх');
  rig.panel.close();
  assert.ok(!rig.press({ clientX: 30, clientY: 552 }).stopped, 'вторая строка — игре: листать');
  assert.ok(!rig.press({ clientX: 200, clientY: 530 }).stopped, 'правее подписи — игре');
  // Безымянная роль: P знает, кто говорит, а касание по подписи — игре; в окне имени роль из списка открывает карточку, как раньше
  const guard = speakerRig({ people, lines: ['Guard:', 'Halt!'] });
  await guard.ready();
  assert.strictEqual(guard.who() && guard.who().id, 'g', 'P: говорит роль');
  assert.ok(!guard.press(AT_LABEL).stopped, 'подпись безымянной роли — игре');
  const boxed = speakerRig({ people, box: { _name: 'Guard', shown: true, openness: 255 }, lines: ['Halt!'] });
  await boxed.ready();
  assert.ok(boxed.press(AT_BOX).stopped, 'окно имени роли из списка — её карточка');
  const man = speakerRig({ people, more, box: { _name: 'Man', shown: true, openness: 255 }, lines: ['Hey.'] });
  await man.ready();
  assert.strictEqual(man.who() && man.who().id, 'm', 'P: роль из указателя');
  assert.ok(!man.press(AT_BOX).stopped, 'у роли из указателя карточки нет — касание игре');
  const stranger = speakerRig({ people, lines: ['Haruki:', 'Hm.'] });
  await stranger.ready();
  assert.ok(!stranger.press(AT_LABEL).stopped, 'незнакомое имя — игре');
  // Выключатель «Нажатие на имя или лицо» гасит и подпись, и лицо
  const off = speakerRig({ people, lines: ['Лорена:', 'Ну что?'], settings: { nameTap: false } });
  await off.ready();
  assert.ok(!off.press(AT_LABEL).stopped, 'подпись — выключено');
  const offFace = speakerRig({ people, lines: ['……'], face: { f: 'Nako', i: 0 }, settings: { nameTap: false } });
  await offFace.ready();
  assert.strictEqual(offFace.who() && offFace.who().id, 'n', 'P по лицу работает и без касаний');
  assert.ok(!offFace.press(AT_FACE).stopped, 'лицо — выключено');
});

test('ingame-speaker: окна имени плагинов ищутся при новой реплике, а не на каждый вопрос «кто говорит»; второе окно сообщений (FTKR) и его окно имени — находятся', async () => {
  const people = [{ id: 'l', src: 'イルメラ', name: 'Irmela', met: true, gender: 'f' }, { id: 'k', src: 'Greta', name: 'Greta', met: true, gender: 'f' }];
  const box = { _text: 'イルメラ', shown: true, openness: 255 };
  const rig = speakerRig({ people, lines: ['……'] });
  let reads = 0;
  Object.defineProperty(rig.msg, '_drill_DNB_nameWindow', { get: () => { reads++; return box; }, enumerable: true, configurable: true });
  rig.extra.push(box);
  await rig.ready();
  for (let i = 0; i < 5; i++) assert.strictEqual(rig.who() && rig.who().id, 'l');
  assert.strictEqual(reads, 1, 'одна реплика — один обход');
  rig.gm._texts = [];
  rig.who();
  rig.gm._texts.push('Next line.');
  rig.who();
  rig.who();
  assert.strictEqual(reads, 3, 'новая реплика (новый список строк и он наполнился) — обход заново');
  // FTKR: второе окно сообщений в слое со своим окном имени; первое окно имени закрылось
  box.shown = false;
  const mw2 = Object.create(rig.Window_Message.prototype);
  const box2 = { _text: 'Greta', shown: true, openness: 255 };
  Object.assign(mw2, { _nameWindow: box2, _mapNameWindow: { _text: 'Town', shown: true, openness: 255 } });
  rig.extra.push(mw2, box2);
  rig.scene._windowLayer.children.push(mw2);
  assert.strictEqual(rig.who() && rig.who().id, 'k', 'окно прибавилось в слое — найдено');
});

test('ingame-speaker: неоднозначная подпись («Имя: текст», «【Имя】текст», имя строкой без кавычки, «Имя「» по-китайски) — говорящий, только если имя ведёт к человеку списка или указателя; \\V[n] в подписи — значение переменной сейчас', async () => {
  const people = [{ id: 'k', src: 'Haruki', name: 'Haruki', met: true, gender: 'm' }, { id: 'r', src: 'Daichi', name: 'Daichi', met: true, gender: 'm' }];
  const more = [{ id: 'm', src: 'Marta', name: 'Marta', msgs: 12 }, { id: 'l', src: '伊尔梅拉', name: 'Irmela', msgs: 30 }, { id: 's', src: 'Edmund', name: 'Edmund', msgs: 5 }];
  for (const [lines, id] of [
    [['Haruki: Hm, fine.'], 'k'], [['Stella: Well, then'], null], [['Extra Task accepted: Haruki'], null], [['HP: 10'], null],
    [['【Daichi】Пошли.'], 'r'], [['【当前目标】前往城镇'], null],
    [['\\C[3]Marta\\C[0]', "We are staying here tonight?"], 'm'], [['Stella', "We are staying here tonight?"], null],
    [['伊尔梅拉「你好」'], 'l'], [['获得了「灯笼7」'], null],
    [['\\V[5]:', 'Hello.'], 's'], [['\\V[6]:', 'Hello.'], null],
  ]) {
    const rig = speakerRig({ people, more, lines, vars: { 5: 'Edmund', 6: 'Stella' } });
    await rig.ready();
    assert.strictEqual((rig.who() || {}).id, id || undefined, lines.join(' ⏎ '));
  }
  // Неоднозначная строка с чужим именем — не подпись и не мешает лицу: говорит та, чьё лицо
  const nako = { id: 'n', src: 'Nako', name: 'Nako', met: true, gender: 'f', face: { f: 'Nako', i: 0 }, cells: ['Nako#0'] };
  const byFace = speakerRig({ people: [...people, nako], lines: ['Stella: Well, then'], face: { f: 'Nako', i: 0 } });
  await byFace.ready();
  assert.strictEqual((byFace.who() || {}).id, 'n', '«Stella: …» — не подпись, говорит лицо');
  // Мишень «Имя: текст» — только само имя (5 знаков, 100 px от 16): правее — реплика, касание игре
  const rig = speakerRig({ people, lines: ['Haruki: Hm, fine.'] });
  await rig.ready();
  assert.ok(rig.press(AT_LABEL).stopped && rig.open(), 'по имени — карточка');
  rig.panel.close();
  assert.ok(!rig.press({ clientX: 200, clientY: 530 }).stopped, 'по реплике за именем — игре');
});

test('ingame-speaker: люди заранее при реплике без окна имени — тихо (quiet=1: перевод мест в очередь не встаёт); окно имени, карточка, список и «Подсказки» — обычным запросом, как раньше', async () => {
  const people = [{ id: 'i', src: 'Tsurumi', name: 'Tsurumi', met: true, gender: 'f', scenes: 3, found: 3 }];
  const asks = (rig) => rig.asked.filter((u) => /^\/people\?/.test(u));
  const rig = speakerRig({ people, lines: ['Tsurumi', '"… Huff!"'] });
  await rig.tick();
  assert.deepStrictEqual(asks(rig), ['/people?lang=en&quiet=1'], 'реплика без окна имени — тихий запрос');
  await rig.tick();
  assert.strictEqual(asks(rig).length, 1, 'люди уже есть — второй раз не спрашивает');
  assert.deepStrictEqual(rig.who(), { id: 'i', src: 'Tsurumi' }, 'тихого ответа хватает, чтобы узнать её');
  assert.ok(rig.press(AT_LABEL).stopped && rig.open(), 'карточка с подписи');
  await rig.settle();
  assert.deepStrictEqual(asks(rig), ['/people?lang=en&quiet=1', '/people?lang=en'], 'открыли карточку — обычный запрос');
  // Окно имени — обычный запрос сразу; появилось после тихого ответа — ещё один обычный, как было раньше при первом окне имени
  const boxed = speakerRig({ people, box: { _name: 'Tsurumi', shown: true, openness: 255 }, lines: ['…'] });
  await boxed.tick();
  assert.deepStrictEqual(asks(boxed), ['/people?lang=en'], 'окно имени — как раньше');
  const later = speakerRig({ people, box: { _name: 'Tsurumi', shown: false, openness: 255 }, lines: ['Tsurumi', '"… Huff!"'] });
  await later.tick();
  later.scene._nameBoxWindow.shown = true;
  await later.tick();
  await later.tick();
  assert.deepStrictEqual(asks(later), ['/people?lang=en&quiet=1', '/people?lang=en'], 'окно имени после тихого ответа — обычный запрос, один раз');
  // Список и «Подсказки» (мост __rpgWhois.load) после тихого ответа — обычный запрос
  const list = speakerRig({ people, lines: ['Tsurumi', '"… Huff!"'] });
  await list.tick();
  await list.W.load();
  assert.deepStrictEqual(asks(list), ['/people?lang=en&quiet=1', '/people?lang=en'], '«Подсказки» — обычный запрос');
  await list.W.load();
  assert.strictEqual(asks(list).length, 2, 'после обычного — из памяти');
});

test('ingame-speaker: лицо — голова из её сцены, а «Без спойлеров» — спрайт карты крупными пикселями (px0); запись-спрайт (px) — пиксели и под замком', async () => {
  const head = { id: 'h', src: 'Kanon', name: 'Kanon', met: true, gender: 'f', scenes: 4, pic: { u: 'h', u0: 's', spoil: 1, cg: 1, px0: 1 } };
  const sprite = { id: 'p', src: 'Wren', name: 'Wren', met: true, gender: 'f', pic: { u: 's2', px: 1 } };
  for (const [noSpoil, p, want] of [[false, head, { px: false, src: '/people/pic/h' }], [true, head, { px: true, src: '/people/pic/s' }],
    [true, sprite, { px: true, src: '/people/pic/s2' }], [false, sprite, { px: true, src: '/people/pic/s2' }]]) {
    const rig = speakerRig({ people: [p], noSpoil, lines: ['…'] });
    await rig.ready();
    rig.W.openCard(p.id, 'hints');
    const el = rig.page.all(rig.shell(), '_w_face')[0];
    const img = el && el.kids.find((k) => k.tag === 'img');
    assert.deepStrictEqual({ px: !!el && el.classList.contains('_px'), src: img && img.src }, want, `${p.src}${noSpoil ? ', без спойлеров' : ''}`);
  }
});

test('ingame-speaker: карточка человека из указателя (more) — короткая: лицо, имя и «говорит», без сцен, чисел и «Дальше»; о «Дальше» сервер не спрашивают', async () => {
  const people = [{ id: 'a', src: 'Ivena', name: 'Ivena', met: true, gender: 'f', scenes: 30, found: 1 }];
  const more = [{ id: 'e', src: 'Henrietta', name: 'Henrietta', spell: ['ヘンリエッタ'], msgs: 186, cells: ['Edda#0'], met: true, face: { f: 'Edda', i: 0 } }];
  const rig = speakerRig({ people, more, box: { _name: 'ヘンリエッタ', shown: true, openness: 255 }, lines: ['…'] });
  await rig.ready();
  assert.ok(rig.press(AT_BOX).stopped && rig.open(), 'карточка с окна имени');
  await rig.settle();
  const card = rig.shell();
  assert.ok(card.textContent.includes('ヘンリエッタ') && card.textContent.includes('whois_speaking'), 'имя как в окне и «говорит»');
  assert.strictEqual(rig.page.all(card, '_w_face').length, 1, 'лицо');
  assert.strictEqual(rig.page.all(card, '_w_count').length + rig.page.all(card, '_w_main').length + rig.page.all(card, '_w_nums').length, 0, 'ни сцен, ни чисел');
  assert.ok(!rig.asked.some((u) => /\/next\?/.test(u)), '«Дальше» не спрашивали');
  // Человек списка с окна имени — обычная карточка, без «говорит»
  const ivena = speakerRig({ people, more, box: { _name: 'Ivena', shown: true, openness: 255 }, lines: ['…'] });
  await ivena.ready();
  assert.ok(ivena.press(AT_BOX).stopped && ivena.open());
  await ivena.settle();
  assert.ok(!ivena.shell().textContent.includes('whois_speaking') && ivena.page.all(ivena.shell(), '_w_count').length === 1, 'человек списка — с числом сцен');
});

test('заглушка Steam (rpg-fixes): объект OrangeGreenworks после плагина отвечает «куплено», остальные его поля целы', () => {
  const start = FIXES.indexOf('(function () {\n    var _og;');
  assert.ok(start > 0, 'блок OrangeGreenworks в rpg-fixes.js');
  const text = FIXES.slice(start, FIXES.indexOf('})();', start) + 5);
  const win = {};
  new Function('window', 'Object', `${text}`)(win, Object);
  // плагин без настоящего Steam: isSubscribedApp:false, назначение глобальной переменной в конце файла
  win.OrangeGreenworks = { isSubscribedApp: () => false, isDLCInstalled: () => false, initialized: false, marker: 7 };
  assert.strictEqual(win.OrangeGreenworks.isSubscribedApp(9000001), true);
  assert.strictEqual(win.OrangeGreenworks.isDLCInstalled(1), true);
  assert.strictEqual(win.OrangeGreenworks.initialized, false, 'облако и достижения не включаем');
  assert.strictEqual(win.OrangeGreenworks.marker, 7);
});

test('звук (rpg-fixes): WebAudio-объект без класса — правки класса звука пропускаются без ошибки; у класса MV _load заменяется, как раньше', () => {
  const start = FIXES.indexOf('        const fallbackTimer = setInterval(');
  const end = FIXES.indexOf('\n        }, 50);', start);
  assert.ok(start > 0 && end > start, 'блок fallbackTimer в rpg-fixes.js');
  const run = (WebAudio) => {
    let tick = null;
    new Function('WebAudio', 'window', 'setInterval', 'clearInterval', `${FIXES.slice(start, end)}\n        }, 50);`)(WebAudio, {}, (f) => { tick = f; return 1; }, () => {});
    tick();
  };
  // Так WebAudio задают сборки на HTML и подставные игры тестов: только _context и _masterGainNode
  assert.doesNotThrow(() => run({ _context: {} }));
  function WebAudioMV() {}
  const load = function () {};
  WebAudioMV.prototype._load = load;
  run(WebAudioMV);
  assert.notStrictEqual(WebAudioMV.prototype._load, load);
  assert.strictEqual(WebAudioMV.prototype.__loadPatched, true);
});

test('ошибки страницы (rpg-fixes): «ResizeObserver loop…» не доходит до слушателя игры — MV/MZ не останавливаются; настоящая ошибка доходит', () => {
  const start = FIXES.indexOf('            const origAddListener = window.addEventListener;');
  const end = FIXES.indexOf('\n            // 2. Бронируем декодер', start);
  assert.ok(start > 0 && end > start, 'блок слушателей ошибок в rpg-fixes.js');
  const added = [];
  const win = { addEventListener: (type, f) => added.push({ type, f }), removeEventListener: () => {} };
  new Function('window', FIXES.slice(start, end))(win);
  // Так слушает движок: SceneManager.initialize → window.addEventListener('error', this.onError)
  const got = [];
  win.addEventListener('error', (e) => got.push(e.message));
  const fire = (event) => added[0].f.call(win, event);
  const ev = (message, error) => ({ message, error, preventDefault() {}, stopPropagation() {} });
  fire(ev('ResizeObserver loop completed with undelivered notifications.'));
  fire(ev('ResizeObserver loop limit exceeded'));
  assert.deepStrictEqual(got, [], 'предупреждение браузера игру не останавливает');
  fire(ev('TypeError: x is undefined', new TypeError('x is undefined')));
  assert.deepStrictEqual(got, ['TypeError: x is undefined']);
});
