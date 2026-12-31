// Чит-меню (public/cheats.js): отмена каждого действия, «Включено», наборы, сила врагов и частота боёв, правило для чисел,
// слова на трёх языках. Без страницы: настоящий cheats.js на движке в миниатюре. В dev-контейнере файл не примонтирован —
// перед прогоном: docker cp api/cheats.test.js <api-container>:/app/api/
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const CHEATS = fs.readFileSync(path.join(__dirname, 'public', 'cheats.js'), 'utf8');

// Движок в миниатюре: герои с полями _hp, _level, _exp…, отряд с деньгами и вещами, враги, игрок. store — localStorage страницы
function cheatsGame(store = new Map(), { lang = 'ru' } = {}) {
  class Game_BattlerBase {
    constructor() { this._hp = 10; this.mhp = 100; this._mp = 5; this._tp = 0; this._states = []; this._stateTurns = {}; this._stateSteps = {}; }
    setHp(v) { this._hp = v; } setMp(v) { this._mp = v; } setTp(v) { this._tp = v; } maxTp() { return 100; } get mmp() { return 50; }
    refresh() {} isAutoBattle() { return false; } paramRate() { return 1; }
  }
  class Game_Battler extends Game_BattlerBase { addState(id) { this._states.push(id); } deathStateId() { return 1; } recoverAll() { this._hp = this.mhp; this._mp = this.mmp; this._states = []; } }
  class Game_Actor extends Game_Battler {
    constructor(id) { super(); this.id = id; this._level = 5; this._exp = { 1: 100 }; this._paramPlus = [0, 0, 0, 0, 0, 0, 0, 0]; this._skills = []; }
    actorId() { return this.id; } maxLevel() { return 99; } get level() { return this._level; }
    changeLevel(l) { this._level = l; this._exp = { 1: l * 100 }; } currentExp() { return this._exp[1]; } changeExp(e) { this._exp = { 1: e }; }
    addParam(id, v) { this._paramPlus[id] += v; } clearStates() { this._states = []; }
  }
  class Game_Enemy extends Game_Battler {
    dropItemRate() { return 1; } isDead() { return this._hp === 0; } performCollapse() { this.collapsed = true; }
    // Как у движка: HP не выше максимума
    refresh() { this.mhp = 100 * this.paramRate(0); this._hp = Math.min(this._hp, this.mhp); }
  }
  class Game_Troop { expTotal() { return 101; } goldTotal() { return 37; } }
  class Game_Player {
    constructor() { this.x = 5; this.y = 7; this._speed = 4; this.moves = []; }
    canEncounter() { return true; } encounterProgressValue() { return 1; } isThrough() { return false; }
    setMoveSpeed(v) { this._speed = v; } moveSpeed() { return this._speed; } direction() { return 2; }
    reserveTransfer(...a) { this.moves.push(a); this.x = a[1]; this.y = a[2]; }
  }
  const hero = new Game_Actor(1);
  const friend = new Game_Actor(2);
  const enemies = [new Game_Enemy(), new Game_Enemy()];
  enemies.forEach((e) => { e._hp = 100; });
  const $gameTroop = Object.assign(new Game_Troop(), { _troopId: 7, members: () => enemies, aliveMembers: () => enemies.filter((e) => !e.isDead()) });
  const bag = {};
  const g = { gold: 1000 };
  // Классы — чтобы перехваты заморозки (на прототипах движка) было куда ставить
  class Game_Party {
    members() { return [hero, friend]; } inBattle() { return true; } gold() { return g.gold; } gainGold(n) { g.gold += n; } loseGold(n) { this.gainGold(-n); }
    numItems(it) { return bag[it.id] || 0; } gainItem(it, n) { bag[it.id] = Math.max(0, (bag[it.id] || 0) + n); }
    get _gold() { return g.gold; } set _gold(v) { g.gold = v; }
  }
  const $gameParty = new Game_Party();
  const vars = {};
  const switches = {};
  class Game_Variables { constructor() { this._data = vars; } value(id) { return vars[id]; } setValue(id, v) { vars[id] = v; } onChange() {} }
  const $gameVariables = new Game_Variables();
  // Кадр игры: updateScene — то, что каждый кадр зовёт движок
  const SceneManager = { frames: 0, updateScene() { this.frames++; } };
  const $gameSwitches = { value: (id) => !!switches[id], setValue(id, v) { switches[id] = v; } };
  const $gamePlayer = new Game_Player();
  const $gameMap = { mapId: () => 1 };
  const $gameSystem = { sys: 1 };
  const won = [];
  const BattleManager = { processVictory() { won.push($gameTroop._troopId); }, startBattle() { this.started = true; } };
  const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  const timers = [];
  const badge = [];
  const win = { addEventListener() {}, __RPG: { id: 'G' }, __rpgCheatsBadge: (on) => badge.push(on) };
  const names = ['Game_BattlerBase', 'Game_Battler', 'Game_Actor', 'Game_Enemy', 'Game_Troop', 'Game_Player', 'BattleManager', '$gameTroop', '$gameParty', '$gameVariables', '$gameSwitches', '$gamePlayer', '$gameMap', '$gameSystem', 'Game_Party', 'Game_Variables', 'SceneManager'];
  const values = [Game_BattlerBase, Game_Battler, Game_Actor, Game_Enemy, Game_Troop, Game_Player, BattleManager, $gameTroop, $gameParty, $gameVariables, $gameSwitches, $gamePlayer, $gameMap, $gameSystem, Game_Party, Game_Variables, SceneManager];
  new Function('window', 'location', 'localStorage', 'setInterval', 'clearInterval', 'setTimeout', ...names, CHEATS)(win, { search: `?lang=${lang}`, pathname: '/G/' }, localStorage,
    (fn) => { timers.push(fn); return timers.length; }, () => {}, () => 0, ...values);
  const c = win.__rpgCheats;
  return { c, a: c.actions, hero, friend, enemies, troop: $gameTroop, player: $gamePlayer, BattleManager, bag, g, vars, switches, store, timers, badge, $gameSystem, won, $gameVariables, $gameParty, SceneManager, win };
}

test('чит-меню: каждое действие возвращает отмену — герои, деньги, вещи, переменные, переключатели', () => {
  const { a, hero, friend, bag, g, vars, switches } = cheatsGame();
  // Бессмертие: флаг и здоровье, поднятое при включении
  hero._hp = 3;
  const god = a.setGod(hero, true);
  assert.deepStrictEqual([a.isGod(hero), hero._hp], [true, 100]);
  god();
  assert.deepStrictEqual([a.isGod(hero), hero._hp], [false, 3]);
  // Лечение и снятие состояний — по каждому герою
  hero._hp = 3; friend._hp = 4; hero._states = [5]; friend._states = [6, 7];
  const heal = a.heal();
  assert.deepStrictEqual([hero._hp, friend._hp, hero._states, friend._states], [100, 100, [], []]);
  heal();
  assert.deepStrictEqual([hero._hp, friend._hp, hero._states, friend._states], [3, 4, [5], [6, 7]]);
  const clear = a.clearStates();
  assert.deepStrictEqual([hero._states, friend._states, hero._hp], [[], [], 3]);
  clear();
  assert.deepStrictEqual([hero._states, friend._states], [[5], [6, 7]]);
  // Уровень и опыт — вернуть можно, плагины уровня не откатятся (warn)
  const lv = a.level(hero, 10);
  assert.deepStrictEqual([hero.level, lv.warn], [15, true]);
  lv();
  assert.deepStrictEqual([hero.level, hero._exp], [5, { 1: 100 }]);
  const ex = a.exp(hero, 900);
  assert.strictEqual(hero.currentExp(), 1000);
  ex();
  assert.strictEqual(hero.currentExp(), 100);
  // Характеристика
  const p = a.param(hero, 2, 10);
  assert.strictEqual(hero._paramPlus[2], 10);
  p();
  assert.strictEqual(hero._paramPlus[2], 0);
  // Деньги — через gainGold/loseGold, и вниз, и вверх
  const up = a.gold(500); assert.strictEqual(g.gold, 1500); up(); assert.strictEqual(g.gold, 1000);
  const down = a.gold(-300); assert.strictEqual(g.gold, 700); down(); assert.strictEqual(g.gold, 1000);
  // Вещи: вернуть — столько, сколько было (движок мог срезать до предела)
  const item = { id: 7 };
  bag[7] = 5;
  const give = a.give(item, 10);
  assert.strictEqual(bag[7], 15);
  give();
  assert.strictEqual(bag[7], 5);
  // Переменные: прежнее значение, а не было — 0
  vars[4] = 35;
  a.setVariable(4, '36')();
  assert.strictEqual(vars[4], 35);
  a.setVariable(9, 'Алиса')();
  assert.strictEqual(vars[9], 0, 'не было вовсе — ноль');
  const sw = a.toggleSwitch(3); assert.strictEqual(switches[3], true); sw(); assert.strictEqual(switches[3], false);
});

test('чит-меню: отмена режимов, боя и переноса; победа и поражение — без отмены', () => {
  const { a, c, enemies, player, hero, store } = cheatsGame();
  a.speed(6)();
  assert.deepStrictEqual([a.mode.speed, player._speed], [0, 4], 'скорость игрока вернулась');
  const keep = a.speed(5); const lock = a.lockSpeed(true);
  assert.deepStrictEqual([a.mode.speed, a.mode.lockSpeed], [5, true]);
  lock(); assert.strictEqual(a.mode.lockSpeed, false);
  keep(); assert.strictEqual(a.mode.speed, 0);
  a.noclip(true)(); assert.strictEqual(a.mode.noclip, false);
  a.autoBattle(true)(); assert.strictEqual(a.mode.autoBattle, false);
  a.rate('exp', 5)(); assert.strictEqual(a.mode.exp, 1);
  // Откат режима пишет и в хранилище: после перезапуска игры не воскресает
  const undo = a.rate('gold', 2);
  assert.strictEqual(JSON.parse(store.get('rpgCheatsModes_G')).gold, 2);
  undo();
  assert.strictEqual(JSON.parse(store.get('rpgCheatsModes_G')).gold, 1);
  // Легче бой: перемотка ставит и снимает
  a.easeTroop(7)(); assert.strictEqual(a.mode.easyTroop, 0);
  // Враги — 1 HP и обратно (облегчение пересчитало здоровье: возвращаем полное, как в новом бою)
  enemies.forEach((e) => e.refresh());
  enemies[1]._hp = 100;
  enemies[0]._hp = 60;
  const one = a.enemiesToOne();
  assert.deepStrictEqual(enemies.map((e) => e._hp), [1, 1]);
  one();
  assert.deepStrictEqual(enemies.map((e) => e._hp), [60, 100]);
  // Победа и поражение: бой кончился — вернуть нельзя (oneWay), вернуться можно только перемоткой
  const win = a.win();
  assert.strictEqual(win.oneWay, true);
  assert.ok(enemies.every((e) => e._hp === 0 && e.collapsed));
  assert.strictEqual(a.lose().oneWay, true);
  hero._hp = 1;
  // Перенос: «вернуть» ведёт на прежнее место (с прежним направлением), но события на новом могли сработать (warn)
  const tp = a.teleport(3, 10, 12);
  assert.deepStrictEqual(player.moves[0], [3, 10, 12, 2, 0]);
  assert.strictEqual(tp.warn, true);
  tp();
  assert.deepStrictEqual(player.moves[1], [1, 5, 7, 2, 0]);
  assert.strictEqual(typeof c.history, 'object');
});

test('чит-меню: «Включено» — что не как в игре; «снять всё» возвращает игру к обычной одной отменой', () => {
  const { c, a, hero, friend, player } = cheatsGame();
  const now = () => c.activeModes(a.mode, { godCount: a.mode.god.size, partySize: 2 }).map((x) => x.id);
  assert.deepStrictEqual(now(), [], 'ничего не включено — строки нет');
  a.setGod(hero, true); a.setGod(friend, true);
  a.noclip(true); a.rate('enc', 0.5); a.rate('exp', 2); a.rate('gold', 5); a.rate('drop', 2); a.autoBattle(true);
  a.speed(5); a.lockSpeed(true); a.enemy(0.5); a.easeTroop(7);
  assert.deepStrictEqual(now(), ['god', 'noclip', 'enc', 'autoBattle', 'exp', 'gold', 'drop', 'speed', 'enemy', 'easy']);
  const list = c.activeModes(a.mode, { godCount: 2, partySize: 2 });
  assert.strictEqual(list[0].text, 'Бессмертие — весь отряд');
  assert.strictEqual(c.activeModes(a.mode, { godCount: 1, partySize: 2 })[0].text, 'Бессмертие — героев: 1');
  assert.strictEqual(list.find((x) => x.id === 'enc').text, 'Случайные бои — реже');
  assert.strictEqual(list.find((x) => x.id === 'exp').text, 'Опыт за бой ×2');
  // Снять всё
  const undo = c.applyPreset('game');
  assert.deepStrictEqual(now(), []);
  assert.strictEqual(c.presetNow(), null, '«Как в игре» — состояние, а не набор');
  undo();
  assert.deepStrictEqual(now(), ['god', 'noclip', 'enc', 'autoBattle', 'exp', 'gold', 'drop', 'speed', 'enemy', 'easy']);
  assert.strictEqual(player._speed, 5);
});

test('чит-меню: наборы — «Только сюжет» и «Лёгкая игра»; presetNow подсвечивает точное совпадение; отмена одной записью', () => {
  const { c, a, hero, friend, store } = cheatsGame();
  hero._hp = 3;
  const story = c.applyPreset('story');
  assert.deepStrictEqual([a.mode.enc, a.mode.autoBattle, a.mode.speed, a.mode.lockSpeed, a.mode.god.size], [0, true, 5, true, 0]);
  assert.strictEqual(c.presetNow(), 'story');
  const saved = JSON.parse(store.get('rpgCheatsModes_G'));
  assert.deepStrictEqual([saved.enc, saved.autoBattle, saved.speed, saved.rates], [0, true, 5, true]);
  // Ещё один режим сверху — набор уже не «в точности»
  a.rate('exp', 2);
  assert.strictEqual(c.presetNow(), null);
  a.rate('exp', 1);
  assert.strictEqual(c.presetNow(), 'story');
  // «Лёгкая игра» сбрасывает остальное, бессмертие — всему отряду
  const easy = c.applyPreset('easy');
  assert.deepStrictEqual([a.mode.enc, a.mode.exp, a.mode.autoBattle, a.mode.lockSpeed, [...a.mode.god]], [0.5, 2, false, false, [1, 2]]);
  assert.strictEqual(c.presetNow(), 'easy');
  assert.strictEqual(hero._hp, 100);
  easy();
  assert.strictEqual(c.presetNow(), 'story', 'одна отмена вернула всё, включая здоровье');
  assert.strictEqual(hero._hp, 3);
  story();
  assert.strictEqual(c.presetNow(), null);
  assert.strictEqual(friend._hp, 10);
});

test('чит-меню: значок на ⚙ — __rpgCheatsBadge после каждого сохранения режимов; без функции (старый кэш) — тихо', () => {
  const { a, badge } = cheatsGame();
  a.noclip(true);
  a.rate('exp', 2);
  a.rate('exp', 1);
  a.noclip(false);
  assert.deepStrictEqual(badge, [true, true, true, false], 'включено — значок, всё снято — убран');
  // Бессмертие значок не зажигает: оно не запоминается (оно у героя)
  const g2 = cheatsGame();
  g2.a.setGod(g2.hero, true);
  assert.deepStrictEqual(g2.badge, []);
  // Страницы без функции: сохранение не падает
  const store = new Map();
  const g3 = cheatsGame(store);
  g3.c.actions.noclip(true);
  assert.ok(store.get('rpgCheatsModes_G').includes('true'));
});

test('чит-меню: случайные бои «нет / реже / как в игре / чаще»; старое «без случайных боёв» читается как «нет»', () => {
  const { a, player } = cheatsGame();
  assert.deepStrictEqual([player.canEncounter(), player.encounterProgressValue()], [true, 1]);
  a.rate('enc', 0);
  assert.strictEqual(player.canEncounter(), false);
  a.rate('enc', 0.5);
  assert.deepStrictEqual([player.canEncounter(), player.encounterProgressValue()], [true, 0.5]);
  a.rate('enc', 2);
  assert.strictEqual(player.encounterProgressValue(), 2);
  a.rate('enc', 3);
  assert.strictEqual(a.mode.enc, 2, 'числа не из списка не принимаются');
  // Старое имя действия
  a.noEncounters(true);
  assert.strictEqual(a.mode.enc, 0);
  a.noEncounters(false);
  assert.strictEqual(a.mode.enc, 1);
  // Старая запись в хранилище
  const store = new Map([['rpgCheatsModes_G', JSON.stringify({ noEncounters: true, enc: 1, rates: false })]]);
  const old = cheatsGame(store);
  assert.strictEqual(old.a.mode.enc, 0);
  assert.strictEqual(old.timers.length, 1, 'при запуске ждёт сцену игры, перехват ставится');
  // enc: 0 в новой записи — не путать с «нет значения»
  const fresh = new Map([['rpgCheatsModes_G', JSON.stringify({ enc: 0, rates: true })]]);
  assert.strictEqual(cheatsGame(fresh).a.mode.enc, 0);
});

test('чит-меню: сила врагов — «как в игре / вдвое слабее / 1 HP» на все бои и запоминается', () => {
  const store = new Map();
  const { a, enemies, BattleManager } = cheatsGame(store);
  a.enemy(0.5);
  enemies.forEach((e) => e.refresh());
  assert.deepStrictEqual(enemies.map((e) => e.mhp), [50, 50], 'вдвое меньше HP: paramRate × 0,5');
  assert.strictEqual(JSON.parse(store.get('rpgCheatsModes_G')).enemy, 0.5);
  assert.ok(store.get('rpgCheatsModes_G').includes('true'), 'флаг rates — чит-меню грузится при запуске');
  const back = a.enemy('one');
  assert.deepStrictEqual(enemies.map((e) => e._hp), [1, 1], 'посреди боя — сразу');
  assert.strictEqual(a.mode.enemy, 'one');
  // Следующий бой начинается с 1 HP: хук startBattle
  enemies.forEach((e) => { e._hp = 100; });
  BattleManager.startBattle();
  assert.deepStrictEqual(enemies.map((e) => e._hp), [1, 1]);
  back();
  assert.strictEqual(a.mode.enemy, 0.5);
  a.enemy(7);
  assert.strictEqual(a.mode.enemy, 0.5, 'значение не из списка не принимается');
  a.enemy(1);
  enemies.forEach((e) => e.refresh());
  assert.strictEqual(enemies[0].mhp, 100);
  // Перезапуск: режим на месте
  a.enemy('one');
  assert.strictEqual(cheatsGame(store).a.mode.enemy, 'one');
});

test('чит-меню: правило для чисел — clampStep: границы, шаг, «Макс», Infinity у движка MZ', () => {
  const { c } = cheatsGame();
  const clamp = c.clampStep;
  assert.strictEqual(clamp(13, 10, 1, 99), 23);
  assert.strictEqual(clamp(95, 10, 1, 99), 99, 'сверху — предел');
  assert.strictEqual(clamp(1, -10, 1, 99), 1, 'снизу — минимум (для уровня 1)');
  assert.strictEqual(clamp(0, -1, 0, 99), 0, '«−» на нуле некуда');
  assert.strictEqual(clamp('120', 0, 0, 99), 99, 'введённое число — тоже в границы');
  assert.strictEqual(clamp(5, 1000, 0, Infinity), 1005, 'MZ: у характеристики предела нет');
  assert.strictEqual(clamp(5, 1000, 0, undefined), 1005);
  assert.strictEqual(clamp('abc', 0, 3, 99), 3, 'не число — минимум');
  assert.strictEqual(clamp(2.6, 0, 0, 99), 3);
  assert.strictEqual(clamp(-5, 0, -3, 99), -3);
});

test('чит-меню: «Последние изменения» — запись, отмена, запись другого сейва не отменяется, не больше 20', () => {
  const { c, a, g, $gameSystem } = cheatsGame();
  c.change({ cid: 'gold', label: 'Деньги', read: () => g.gold, fn: () => a.gold(500) });
  assert.strictEqual(c.history.length, 1);
  const e = c.history[0];
  assert.deepStrictEqual([e.label, e.was, e.now, e.undone], ['Деньги', 1000, 1500, false]);
  c.undoEntry(e);
  assert.deepStrictEqual([g.gold, e.undone], [1000, true]);
  c.undoEntry(e);
  assert.strictEqual(g.gold, 1000, 'второй раз — ничего');
  // Запись без отмены (действие ничего не вернуло) в историю не попадает
  c.change({ label: 'ничего', fn: () => {} });
  assert.strictEqual(c.history.length, 1);
  // Победа — запись «вернуть нельзя»: кнопки нет, отмена не срабатывает
  c.change({ label: 'Победа', fn: () => a.win() });
  const win = c.history[0];
  assert.strictEqual(win.oneWay, true);
  c.undoEntry(win);
  assert.strictEqual(win.undone, false);
  // Другой сейв: запись помнит $gameSystem
  c.change({ label: 'Деньги', read: () => g.gold, fn: () => a.gold(100) });
  const old = c.history[0];
  old.sys = { sys: 2 };
  c.undoEntry(old);
  assert.deepStrictEqual([old.undone, g.gold], [false, 1100], 'в другом сейве — не отменяется');
  assert.ok($gameSystem);
  for (let i = 0; i < 30; i++) c.change({ label: `n${i}`, fn: () => a.gold(1) });
  assert.strictEqual(c.history.length, 20);
  assert.strictEqual(c.history[0].label, 'n29');
});

test('чит-меню: «+» пять раз подряд — одна запись, отмена ведёт к первому значению; другое число, другой сейв и позже — отдельные', () => {
  const { c, a, g, hero } = cheatsGame();
  const gold = () => c.change({ cid: 'gold', label: 'Деньги', read: () => g.gold, fn: () => a.gold(100) });
  for (let i = 0; i < 5; i++) gold();
  assert.deepStrictEqual(c.history.map((e) => [e.was, e.now]), [[1000, 1500]]);
  // Между нажатиями число поменяла игра — это уже другая правка
  g.gold = 1400;
  gold();
  assert.deepStrictEqual(c.history.map((e) => [e.was, e.now]), [[1400, 1500], [1000, 1500]]);
  // Уровень возвращается снимками героя, самый старый — последним
  const level = () => c.change({ cid: 'level:1', label: 'Уровень', read: () => hero._level, fn: () => a.level(hero, 1) });
  level(); level(); level();
  assert.deepStrictEqual([c.history.length, c.history[0].was, c.history[0].now], [3, 5, 8]);
  c.undoEntry(c.history[0]);
  assert.strictEqual(hero._level, 5);
  // Отменённую не продолжаем; прошло шесть секунд или загрузили другой сейв — тоже новая запись
  level();
  assert.strictEqual(c.history.length, 4);
  c.history[0].at -= 6001;
  level();
  c.history[0].sys = { sys: 2 };
  level();
  assert.deepStrictEqual(c.history.map((e) => e.was).slice(0, 3), [7, 6, 5]);
});

test('чит-меню: «Только сюжет» не снимает бессмертие, поставленное отдельно; снимает то, что поставила «Лёгкая игра»', () => {
  const { c, a, hero } = cheatsGame();
  a.setGod(hero, true);
  c.applyPreset('story');
  assert.deepStrictEqual([[...a.mode.god], c.presetNow()], [[1], 'story']);
  c.applyPreset('easy');
  assert.strictEqual(a.mode.god.size, 2);
  c.applyPreset('story');
  assert.deepStrictEqual([a.mode.god.size, c.presetNow()], [0, 'story']);
  a.setGod(hero, true);
  c.applyPreset('game');
  assert.strictEqual(a.mode.god.size, 0);
});

test('чит-меню: вкладки — «Герои» вместо «Отряда», пустой отряд закрывает только их', () => {
  class Scene_Title {} class Scene_Boot {} class Scene_Map {}
  const SceneManager = { _scene: new Scene_Map() };
  let members = [];
  const win = { addEventListener() {}, __RPG: { id: 'G' } };
  new Function('window', 'location', 'localStorage', 'setInterval', 'clearInterval', 'setTimeout', '$gameParty', '$gameSwitches', 'SceneManager', 'Scene_Title', 'Scene_Boot', CHEATS)(
    win, { search: '', pathname: '/G/' }, { getItem: () => null, setItem() {} }, () => 0, () => {}, () => 0, { members: () => members }, {}, SceneManager, Scene_Title, Scene_Boot);
  const lock = win.__rpgCheats.tabLock;
  assert.deepStrictEqual(['things', 'battle', 'map', 'scenes', 'tune'].map(lock), [null, null, null, null, null]);
  assert.ok(lock('heroes') && lock('heroes') === lock('party'));
  members = [{}];
  assert.strictEqual(lock('heroes'), null);
});

test('чит-меню: новые слова — на всех трёх языках, одни и те же', () => {
  const block = (lang, next) => {
    const from = CHEATS.indexOf(`        ${lang}: {\n`);
    return CHEATS.slice(from + 1 + `        ${lang}: {`.length, CHEATS.indexOf(next ? `        ${next}: {\n` : '    };\n    // Язык', from));
  };
  const keys = (text) => new Set([...text.replace(/^\s*\/\/.*$/gm, '').matchAll(/(?:^|[ ,{(])([a-z][a-z_0-9]*): /gm)].map((m) => m[1]));
  const ru = keys(block('ru', 'en'));
  const en = keys(block('en', 'de'));
  const de = keys(block('de', null));
  for (const key of ['tab_heroes', 'tab_things', 'tab_battle', 'tab_map', 'tab_tune', 'tab_tune_short', 'changes', 'changes_title', 'undo', 'presets', 'preset_story', 'preset_easy', 'on_now', 'clear_all', 'off_one', 'level_short',
    'enemy_power', 'enemy_words', 'enc_words', 'rewards', 'speed_words', 'scope_all', 'scope_one', 'heal_all', 'max', 'step', 'step_all', 'num_exact', 'num_done', 'was', 'one_way', 'other_save', 'sheet_toggle']) {
    for (const [name, set] of [['ru', ru], ['en', en], ['de', de]]) assert.ok(set.has(key), `${key} — нет в ${name}`);
  }
  // «Куда идти» — только в ⚙: строки в чит-меню больше нет
  for (const set of [ru, en, de]) assert.ok(!set.has('where_open') && !set.has('ease_hint'));
});

test('чит-меню: реестр — у каждого чита свой id и вкладка; вкладок по цели шесть, «Тонкая настройка» последней', () => {
  const code = CHEATS.replace(/^\s*\/\/.*$/gm, '');
  const ids = [...code.matchAll(/\{ id: '([a-z_]+)', tab: '(heroes|things|battle|map)'/g)].map((m) => m[1]);
  assert.ok(ids.length >= 14, ids.join(' '));
  assert.strictEqual(new Set(ids).size, ids.length, 'id не повторяются');
  for (const id of ['god', 'heal', 'level', 'exp', 'gold', 'win', 'enemy', 'auto_battle', 'exp_rate', 'enc', 'speed', 'noclip']) assert.ok(ids.includes(id), id);
  const tabs = [...code.matchAll(/\{ id: '(\w+)', icon: '\w+', label:/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['star', 'heroes', 'things', 'battle', 'map', 'scenes', 'tune'], '★ первой, «Тонкая настройка» последней');
  // Дублей нет: одно бессмертие, без «Врагам 1 HP» и «Облегчить этот бой», без «Куда идти»
  assert.strictEqual((code.match(/\{ id: 'god', tab:/g) || []).length, 1);
  assert.doesNotMatch(code, /\benemy_one\b|T\.ease\b|T\.where/);
});

test('чит-меню: правки лежат в «Включено» и на ⚙ только то, что запоминается; перехват ставится при запуске', () => {
  const store = new Map();
  const first = cheatsGame(store);
  first.a.rate('exp', 5);
  first.a.enemy('one');
  const saved = JSON.parse(store.get('rpgCheatsModes_G'));
  assert.deepStrictEqual(saved, { speed: 0, lockSpeed: false, noclip: false, autoBattle: false, exp: 5, gold: 1, drop: 1, enc: 1, enemy: 'one', frozen: { v: {}, gold: null }, rates: true });
  const second = cheatsGame(store);
  assert.deepStrictEqual([second.a.mode.exp, second.a.mode.enemy], [5, 'one']);
  assert.strictEqual(second.timers.length, 1);
});

test('чит-меню: «Найти число с экрана» — varFinder: eq, больше, меньше, другим, не изменилось; 35 и «35» — одно число', () => {
  const { c } = cheatsGame();
  const vars = { 1: 35, 2: '35', 3: 35, 4: 7, 5: 'abc', 8: 0 };
  const f = c.varFinder({ size: 10, value: (id) => vars[id] });
  assert.strictEqual(f.ids(), null);
  assert.deepStrictEqual(f.start(35), [1, 2, 3], 'число и строка с числом — одно и то же');
  vars[1] = 36; vars[3] = 34;
  assert.deepStrictEqual(f.next('more'), [1]);
  f.reset();
  vars[1] = 35; vars[3] = 35;
  f.start(35);
  vars[1] = 40; vars[3] = 30;
  assert.deepStrictEqual(f.next('less'), [3]);
  // Снимок обновился: теперь «не изменилось» — это относительно 30
  assert.deepStrictEqual(f.next('same'), [3]);
  vars[3] = 31;
  assert.deepStrictEqual(f.next('changed'), [3]);
  assert.deepStrictEqual(f.next('eq', 31), [3]);
  assert.deepStrictEqual(f.next('eq', 99), [], 'ни одной — игра считает число сама');
  // Не заданная в игре переменная — ноль: у «0» таких тысячи, интерфейс такой поиск не начинает
  const z = c.varFinder({ size: 30, value: (id) => vars[id] });
  assert.ok(z.start(0).length > 5);
});

test('чит-меню: заморозка — setValue не меняет, запись мимо setValue возвращается за кадр, деньги не меняются; помнится и снимается', () => {
  const store = new Map();
  const { a, c, vars, g, SceneManager, $gameVariables, $gameParty, $gameVariables: gv } = cheatsGame(store);
  vars[12] = 36;
  const freeze = a.freezeVar(12, true);
  assert.deepStrictEqual(a.mode.frozen.v, { 12: 36 });
  gv.setValue(12, 99);
  assert.strictEqual(vars[12], 36, 'игра не может поменять замороженное');
  vars[12] = 5;               // плагин пишет в _data напрямую
  SceneManager.updateScene();
  assert.strictEqual(vars[12], 36, 'за кадр вернулось');
  // Свою правку числа принимает заморозка: иначе строка «+» ничего не делала бы
  const undoSet = a.setVariable(12, '40');
  assert.deepStrictEqual([vars[12], a.mode.frozen.v[12]], [40, 40]);
  undoSet();
  assert.deepStrictEqual([vars[12], a.mode.frozen.v[12]], [36, 36]);
  // Деньги
  const money = a.freezeGold(true);
  assert.strictEqual(a.mode.frozen.gold, 1000);
  $gameParty.gainGold(500); $gameParty.loseGold(200);
  assert.strictEqual(g.gold, 1000, 'gainGold и loseGold молчат');
  g.gold = 3;
  SceneManager.updateScene();
  assert.strictEqual(g.gold, 1000);
  a.gold(250)();
  assert.strictEqual(g.gold, 1000, 'своя правка и её отмена — в замороженном числе');
  // В «Включено» и в хранилище — помним на игру
  const list = c.activeModes(a.mode, { nameOf: (id) => `№${id}` }).map((x) => x.id);
  assert.deepStrictEqual(list, ['freeze:v:12', 'freeze:gold']);
  const saved = JSON.parse(store.get('rpgCheatsModes_G'));
  assert.deepStrictEqual([saved.frozen, saved.rates], [{ v: { 12: 36 }, gold: 1000 }, true], 'флаг rates — чтобы rpg-fixes загрузил меню при запуске');
  const again = cheatsGame(store);
  assert.deepStrictEqual(again.a.mode.frozen, { v: { 12: 36 }, gold: 1000 }, 'после перезапуска заморозка на месте');
  assert.strictEqual(again.timers.length, 1);
  // Снять: по одной и всё сразу; набор «Как в игре» тоже снимает
  money();
  assert.strictEqual(a.mode.frozen.gold, null);
  freeze();
  assert.deepStrictEqual(a.mode.frozen.v, {});
  gv.setValue(12, 1);
  assert.strictEqual(vars[12], 1);
  a.freezeVar(12, true); a.freezeGold(true);
  assert.strictEqual(c.presetNow(), null);
  const off = c.applyPreset('game');
  assert.deepStrictEqual(c.activeModes(a.mode, {}), []);
  off();
  assert.strictEqual(c.activeModes(a.mode, {}).length, 2, 'и «снять всё» отменяется');
});

test('чит-меню: ★ — отметить, снять, помнить на игру; места из старого ключа переходят, старый ключ остаётся', () => {
  const store = new Map();
  store.set('rpgCheatsPlaces_G', JSON.stringify([{ m: 5, x: 1, y: 2 }, null, { m: 9, x: 3, y: 4 }]));
  const { c } = cheatsGame(store);
  assert.strictEqual(c.starCount(), 0);
  c.toggleStar('cheats', 'god');
  c.toggleStar('items', 'i12');
  c.toggleStar('vars', 7);
  c.toggleStar('maps', 3);
  assert.deepStrictEqual([c.isStarred('cheats', 'god'), c.isStarred('vars', '7'), c.isStarred('sw', 7), c.starCount()], [true, true, false, 4]);
  c.toggleStar('items', 'i12');
  assert.strictEqual(c.starCount(), 3, 'повторное нажатие снимает');
  const saved = JSON.parse(store.get('rpgCheatsStars_G'));
  assert.deepStrictEqual([saved.cheats, saved.vars, saved.maps], [['god'], [7], [3]]);
  // Шаг и вкладка живут рядом и друг друга не затирают
  assert.ok(!('step' in saved) || typeof saved.step === 'number');
  // Места
  const places = c.loadPlaces();
  assert.deepStrictEqual(places.filter(Boolean), [{ m: 5, x: 1, y: 2 }, { m: 9, x: 3, y: 4 }]);
  assert.ok(store.has('rpgCheatsPlaces_G'), 'старый ключ не удаляем');
  assert.deepStrictEqual(JSON.parse(store.get('rpgCheatsStars_G')).places.filter(Boolean).length, 2);
  c.savePlaces([{ m: 1, x: 0, y: 0 }]);
  assert.deepStrictEqual(c.loadPlaces(), [{ m: 1, x: 0, y: 0 }], 'теперь читаем уже из новой записи');
  // Свои подписи
  c.setOwnLabel('vars', 4, '  Любовь Селесты ');
  assert.deepStrictEqual(JSON.parse(store.get('rpgCheatsStars_G')).labels, { v: { 4: 'Любовь Селесты' }, s: {} });
  c.setOwnLabel('vars', 4, '');
  assert.deepStrictEqual(JSON.parse(store.get('rpgCheatsStars_G')).labels.v, {});
  // Отмеченная карта — среди «знакомых», в своей группе первой
  const infos = [{ id: 1, name: 'Лес', order: 1 }, { id: 2, name: 'Замок', order: 2 }, { id: 3, name: 'Порт', order: 3 }, { id: 4, name: 'Шахта', order: 4 }];
  const r = c.mapChoices({ infos, here: 1, places: [{ m: 2, x: 0, y: 0 }], starred: [3] });
  assert.deepStrictEqual(r.rows.map((x) => [x.id, x.group, !!x.star]), [[1, 'here', false], [3, 'known', true], [2, 'known', false], [4, 'all', false]]);
  const q = c.mapChoices({ infos, here: 1, starred: [4], query: 'ш' });
  assert.deepStrictEqual(q.rows.map((x) => x.id), [4]);
});

test('чит-меню: поиск по всему — читы с синонимами, вещи, переменные, переключатели, карты; порядок, NFKC, ★ выше, «ещё N»', () => {
  const { c } = cheatsGame();
  const cheats = [{ id: 'god', label: 'Бессмертие', words: 'god immortal неуязвимость' }, { id: 'gold', label: 'Деньги', words: 'gold money' }];
  const items = [{ key: 'i1', id: 1, kind: 'items', name: 'Зелье' }, { key: 'i2', id: 2, kind: 'items', name: 'Большое зелье' }, { key: 'w3', id: 3, kind: 'weapons', name: 'Меч' }];
  const vars = [null, 'Золото в сундуке', '----', '——素材——', 'ｱｲﾃﾑ', 'Любовь', 'Зелье крови'];
  const labels = { v: { 5: { t: 'Любовь Селесты' } }, s: {} };
  const maps = [null, { id: 1, name: 'Лес', parentId: 0 }, { id: 2, name: 'Гильдия, у стойки', parentId: 1 }];
  const run = (query, extra = {}) => c.searchAll({ query, cheats, items, vars, switches: [null, 'Дверь'], maps, labels, ...extra });
  const kinds = (r) => r.groups.map((g) => g.kind);
  // Синоним: «неуязвимость» → бессмертие; «money» → деньги
  assert.deepStrictEqual(run('неуязв').groups[0].rows.map((x) => x.id), ['god']);
  assert.deepStrictEqual(run('money').groups[0].rows.map((x) => x.id), ['gold']);
  // Начало слова выше, чем «внутри»: «зелье» — «Зелье» перед «Большое зелье»
  const potion = run('зелье');
  assert.deepStrictEqual(kinds(potion), ['items', 'vars']);
  assert.deepStrictEqual(potion.groups[0].rows.map((x) => x.id), [1, 2]);
  // Отмеченное — выше среди равных
  assert.deepStrictEqual(run('зелье', { stars: { items: ['i2'] } }).groups[0].rows.map((x) => x.id), [2, 1]);
  // Номер точно — первым и находит даже разделитель; «----» без номера не находится
  const byNum = run('2');
  assert.deepStrictEqual(byNum.groups.find((g) => g.kind === 'vars').rows.map((x) => [x.id, x.hit]), [[2, true]]);
  assert.ok(!run('----').groups.some((g) => g.kind === 'vars'), 'разделитель по тексту не ищется');
  assert.ok(!run('素材').groups.some((g) => g.kind === 'vars'));
  // Подпись находится; по имени автора — с пометкой by
  const love = run('селест').groups.find((g) => g.kind === 'vars').rows;
  assert.deepStrictEqual(love.map((x) => [x.id, x.by]), [[5, false]]);
  assert.deepStrictEqual(run('любовь').groups.find((g) => g.kind === 'vars').rows.map((x) => [x.id, x.by]), [[5, false]]);
  // NFKC: полуширинная катакана и цифры во всю ширину
  assert.deepStrictEqual(run('アイテム').groups.find((g) => g.kind === 'vars').rows.map((x) => x.id), [4]);
  assert.deepStrictEqual(run('１').groups.map((g) => g.kind).includes('items'), true);
  // Карты: по папке тоже; «ещё N»
  assert.deepStrictEqual(run('лес').groups.find((g) => g.kind === 'maps').rows.map((x) => [x.id, x.parent]), [[1, ''], [2, 'Лес']]);
  const many = c.searchAll({ query: 'а', items: Array.from({ length: 12 }, (_, i) => ({ key: `i${i + 1}`, id: i + 1, kind: 'items', name: `Аптечка ${i + 1}` })), limit: 8 });
  assert.deepStrictEqual([many.groups[0].rows.length, many.groups[0].more], [8, 4]);
  assert.deepStrictEqual(run('   ').groups, []);
  assert.deepStrictEqual(run('qwertyu').groups, []);
});

test('чит-меню: переменные без разделителей, служебные в конце, найденные по номеру помечены', () => {
  const { c } = cheatsGame();
  for (const d of ['----', '——素材——', '==Флаги==', '■■■', '＝＝＝']) assert.ok(c.isDivider(d), d);
  for (const n of ['Деньги', 'Флаг (сцена 3)', '「A」 B', 'Level-up']) assert.ok(!c.isDivider(n), n);
  const names = [null, 'Служебная', '----', 'Деньги', 'Любовь', '——素材——'];
  const labels = { 1: { t: 'Кадр', g: 'tech' }, 4: { t: 'Любовь Селесты', g: 'love' } };
  const all = c.varRows({ names, labels });
  assert.deepStrictEqual(all.rows.map((x) => x.id), [3, 4, 1], 'разделителей нет, служебная — после остальных');
  const byNum = c.varRows({ names, labels, query: '2' });
  assert.deepStrictEqual(byNum.rows.map((x) => [x.id, x.hit]), [[2, true]], 'по номеру разделитель находится');
  assert.deepStrictEqual(c.varRows({ names, labels, query: 'селест' }).rows.map((x) => [x.id, x.hit, x.by]), [[4, false, false]]);
});

test('чит-меню: слова шага 2 — на всех трёх языках; в «Включено» заморозка называется по-человечески', () => {
  const block = (lang, next) => {
    const from = CHEATS.indexOf(`        ${lang}: {\n`);
    return CHEATS.slice(from + 1 + `        ${lang}: {`.length, CHEATS.indexOf(next ? `        ${next}: {\n` : '    };\n    // Язык', from));
  };
  const keys = (text) => new Set([...text.replace(/^\s*\/\/.*$/gm, '').matchAll(/(?:^|[ ,{(])([a-z][a-z_0-9]*): /gm)].map((m) => m[1]));
  const sets = { ru: keys(block('ru', 'en')), en: keys(block('en', 'de')), de: keys(block('de', null)) };
  for (const key of ['tab_star', 'star_add', 'star_del', 'star_tip', 'find_ph', 'find_ph_short', 'g_cheats', 'g_items', 'g_vars', 'g_sw', 'g_maps', 'num_hit', 'num_hint', 'find_title', 'find_again',
    'find_hint', 'find_left', 'find_more', 'find_less', 'find_same', 'find_diff', 'find_one', 'find_none', 'find_zero', 'find_gold', 'find_name', 'freeze', 'unfreeze', 'freeze_hint',
    'act_frozen', 'act_frozen_gold', 'scenes_count', 'scenes_moment_note', 'scenes_more_btn', 'scenes_less_btn', 'scenes_unlock']) {
    for (const [name, set] of Object.entries(sets)) assert.ok(set.has(key), `${key} — нет в ${name}`);
  }
  // Одинаковые наборы: что есть в русском, есть и в двух других (для новых слов)
  for (const key of sets.ru) for (const lang of ['en', 'de']) assert.ok(sets[lang].has(key), `${key} — нет в ${lang}`);
  for (const lang of ['ru', 'en', 'de']) {
    const { c, a } = cheatsGame(new Map(), { lang });
    a.freezeVar(12, true);
    const t = c.activeModes(a.mode, { nameOf: () => 'X' })[0].text;
    assert.ok(t.includes('X'), `${lang}: ${t}`);
  }
  // Сцены: «Открыто 3 из 13», без предупреждения-абзаца
  assert.doesNotMatch(CHEATS, /\bscenes_warn\b/);
  const { c: ru } = cheatsGame();
  void ru;
});

test('чит-меню: отмена режима возвращает только его поля — три изменения, отменяем самое старое, остальные остаются', () => {
  const { c, a, hero, friend } = cheatsGame();
  c.change({ label: 'noclip', fn: () => a.noclip(true) });
  c.change({ label: 'exp', fn: () => a.rate('exp', 5) });
  c.change({ label: 'god', fn: () => { const u = [hero, friend].map((h) => a.setGod(h, true)); return () => u.forEach((f) => f()); } });
  assert.strictEqual(c.history.length, 3);
  // Самая старая запись — внизу списка (новые первыми)
  c.undoEntry(c.history[2]);
  assert.deepStrictEqual([a.mode.noclip, a.mode.exp, a.mode.god.size], [false, 5, 2], 'опыт и бессмертие на месте');
  c.undoEntry(c.history[1]);
  assert.deepStrictEqual([a.mode.exp, a.mode.god.size], [1, 2]);
  // Заморозка и множитель не мешают друг другу
  c.change({ label: 'frz', fn: () => a.freezeVar(5, true) });
  c.change({ label: 'gold', fn: () => a.rate('gold', 2) });
  c.undoEntry(c.history[1]);
  assert.deepStrictEqual([a.mode.gold, Object.keys(a.mode.frozen.v)], [2, []], 'множитель остался, заморозка снята своей отменой');
});

test('чит-меню: запись режима не привязана к сейву; запись героя — привязана', () => {
  const { c, a, hero, $gameSystem } = cheatsGame();
  c.change({ label: 'exp', fn: () => a.rate('exp', 2) });
  c.change({ label: 'lvl', fn: () => a.level(hero, 3) });
  assert.strictEqual(c.history[1].sys, null);
  assert.ok(c.history[0].sys);
  assert.ok($gameSystem);
});

test('чит-меню: отмена бессмертия и лечения не стирает прогресс героя', () => {
  const { a, hero } = cheatsGame();
  hero._hp = 3;
  const god = a.setGod(hero, true);
  // Герой играет: вырос, выучил навык, получил прибавку
  hero._level = 12; hero._exp = { 1: 1200 }; hero._skills = [4]; hero._paramPlus[2] = 5;
  god();
  assert.deepStrictEqual([hero._level, hero._skills, hero._paramPlus[2], hero._hp], [12, [4], 5, 3]);
  const heal = a.heal();
  hero._level = 20;
  heal();
  assert.strictEqual(hero._level, 20);
  const clear = a.clearStates();
  hero._level = 21;
  clear();
  assert.strictEqual(hero._level, 21);
});

test('чит-меню: «Как в игре» и «Снять: Скорость» возвращают скорость героя; набор не снимает заморозку и «Сквозь стены»', () => {
  const { c, a, player } = cheatsGame();
  c.applyPreset('story');
  assert.strictEqual(player._speed, 5);
  c.applyPreset('game');
  assert.deepStrictEqual([a.mode.speed, player._speed], [0, 4]);
  a.speed(6);
  assert.strictEqual(player._speed, 6);
  a.lockSpeed(true);
  c.change({ label: 'x', fn: () => a.noclip(true) });
  const off = a.speedOff();
  assert.deepStrictEqual([a.mode.speed, a.mode.lockSpeed, player._speed], [0, false, 4]);
  off();
  assert.deepStrictEqual([a.mode.speed, a.mode.lockSpeed], [6, true]);
  // Заморозка и «Сквозь стены» переживают наборы, «Как в игре» снимает всё
  a.freezeVar(5, true);
  c.applyPreset('easy');
  assert.deepStrictEqual([a.mode.noclip, Object.keys(a.mode.frozen.v)], [true, ['5']]);
  assert.strictEqual(c.presetNow(), 'easy', 'подсветка набора не гаснет от заморозки');
  c.applyPreset('game');
  assert.deepStrictEqual([a.mode.noclip, Object.keys(a.mode.frozen.v)], [false, []]);
});

test('чит-меню: отмена правки переменной не замораживает снятое заново', () => {
  const { a, vars } = cheatsGame();
  vars[5] = 35;
  a.freezeVar(5, true);
  const edit = a.setVariable(5, '40');
  a.freezeVar(5, false);
  edit();
  assert.deepStrictEqual(Object.keys(a.mode.frozen.v), []);
});

test('чит-меню: разделитель не виден в поиске вкладки, но находится по номеру', () => {
  const { c } = cheatsGame();
  const names = ['', 'Любовь', '——素材——', 'Золото'];
  assert.deepStrictEqual(c.varRows({ names, query: '素材' }).rows, []);
  assert.deepStrictEqual(c.varRows({ names, query: '2' }).rows.map((r) => r.id), [2]);
});

test('чит-меню: отмена переноса называется «Вернуться на прежнее место»', () => {
  const { a } = cheatsGame();
  assert.ok(a.teleport(2, 3, 4).undoText);
});

test('чит-меню: тексты — нет ссылок на «Моменты» и «Переменные», новые ключи в трёх языках', () => {
  for (const l of ['ru', 'en', 'de']) assert.ok(cheatsGame(new Map(), { lang: l }).win.__rpgCheats);
  for (const bad of [/\(меню игры → Моменты\)/, /Variables tab/, /Tab „Variablen“/, /вкладке «Переменные»/]) assert.ok(!bad.test(CHEATS), String(bad));
  for (const k of ['clear_q', 'undo_failed', 'place_at', 'place_have', 'place_saved', 'remember_here']) assert.strictEqual(CHEATS.split(`${k}:`).length, 4, k);
});

// Место П (rpg-fixes, __rpgPanel): чит-меню — та же полоса справа или шторка снизу, что карточка «Кто есть кто» и «Подсказки». Страницы
// в этом тесте нет, поэтому — по тексту файла; открытие с поиском и шаг «‹ Имя» на настоящей странице — e2e ingame-whois.spec.js (первый тест)
test('чит-меню в месте П: шторка — когда высота больше ширины, ширина — от замка, вырез справа не дважды; open({ query, step }) — поиск и шаг из карточки; Escape — шаг назад', () => {
  assert.ok(!/max-width: 760px|min-width: 761px/.test(CHEATS), 'раскладка — по ориентации, а не по ширине 760');
  assert.match(CHEATS, /const sheet = \(\) => typeof matchMedia === 'function' && matchMedia\('\(orientation: portrait\)'\)\.matches;/);
  assert.match(CHEATS, /width: calc\(var\(--rpg-pw, 440px\) \+ env\(safe-area-inset-right\)\); padding-right: env\(safe-area-inset-right\);/);
  assert.ok(!CHEATS.includes('window.innerWidth - r.left + 8'), 'полосу не меряем от панели: вырез вычитался дважды');
  const reserve = CHEATS.slice(CHEATS.indexOf('    function reserve() {'), CHEATS.indexOf('    function onViewport() {'));
  assert.match(reserve, /lock\.size\('cheats', sheetFull \? 0 : root\.getBoundingClientRect\(\)\.height\)/);
  const open = CHEATS.slice(CHEATS.indexOf('    function open(opts = {}) {'), CHEATS.indexOf('    const toggleOpen'));
  assert.match(open, /lock\.open\(\{ owner: 'cheats', label: T\.title, slot, leave: shut \}, \{ step: !!opts\.step \}\)/);
  assert.match(open, /Object\.assign\(state, \{ mapPick: 0, mapQuery: '', mapOpen: false, onOpen: false, stepOpen: false, query \}\);\s*qInput\.value = query;/);
  assert.match(open, /root\.classList\.toggle\('_find', !!query\);/);
  assert.match(open, /if \(lock && lock\.has && lock\.has\('cheats'\)\) lock\.close\(\);\s*else shut\(\);/, '× и C — закрыть всё');
  assert.match(open, /if \(lock && lock\.backOf && lock\.backOf\('cheats'\)\) lock\.back\(\);\s*else close\(\);/, '«‹» — к карточке');
  assert.match(CHEATS, /if \(view === 'history'\) \{ view = 'tabs'; render\(\); e\.stopPropagation\(\); return; \}\s*back\(\);/, 'Escape: из «Изменений» — к разделам, потом шаг назад');
});
