// Общее для тестов чит-меню: демо-игра — не RPG Maker, поэтому движок в миниатюре кладём в страницу сами (герои, вещи,
// карты, бой, переменные); панель, её стили и cheats.js — настоящие. Файл не спек: Playwright его не запускает
import { expect, openLibrary, openGame } from '../fixtures.js';

export const FRAME = '.game-frame iframe';

// Открыть демо-игру и положить в страницу движок. opts.battle — идёт бой; opts.maps — число карт
export async function startCheats(page, viewport, opts = {}) {
  await openLibrary(page);
  await openGame(page, 'Ember & Frost');
  await page.locator('#modal-play-btn').click();
  await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
  await page.setViewportSize(viewport);
  const frame = await (await page.locator(FRAME).elementHandle()).contentFrame();
  await frame.evaluate(async (o) => {
    // Записи чит-меню лежат у игры на сервере и доехали бы из прошлого теста: каждый тест начинает с чистого
    for (const k of ['Modes', 'Stars', 'Places']) { try { localStorage.removeItem(`rpgCheats${k}_${(window.__RPG && window.__RPG.id) || location.pathname}`); } catch (e) { /* без хранилища */ } }
    const list = (n, name, extra = () => ({})) => [null, ...Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `${name} ${i + 1}`, ...extra(i + 1) }))];
    const names = (n, name) => ['', ...Array.from({ length: n }, (_, i) => `${name} ${i + 1}`)];
    // Герои: уровень, HP, опыт, характеристики — как у движка, с отдельным «сколько добавили»
    const heroes = [['Лира', 13, 483, 520], ['Селеста', 11, 402, 440], ['Нэму', 10, 355, 390], ['Миа', 9, 298, 330]].map(([name, level, hp, mhp], i) => {
      const a = {
        _id: i + 1, _level: level, _hp: hp, _mp: 140, _tp: 0, _exp: { 1: level * 1400 }, _paramPlus: [0, 0, 0, 0, 0, 0, 0, 0], _states: [], _skills: [],
        actorId() { return this._id; }, name() { return name; }, maxLevel() { return 99; },
        get level() { return this._level; }, get hp() { return this._hp; }, get mhp() { return mhp; }, get mp() { return this._mp; }, get mmp() { return 140; },
        param(id) { return [mhp, 140, 64, 48, 30, 28, 22, 18][id] + this._paramPlus[id]; }, paramMax() { return id => (id < 2 ? 9999 : 999); },
        currentExp() { return this._exp[1]; }, expForLevel(l) { return l * 1400; }, nextRequiredExp() { return (this._level + 1) * 1400 - this._exp[1]; },
        changeLevel(l) { this._level = l; this._exp[1] = l * 1400; }, changeExp(e) { this._exp[1] = e; this._level = Math.max(1, Math.floor(e / 1400)); },
        addParam(id, v) { this._paramPlus[id] += v; }, recoverAll() { this._hp = mhp; this._states = []; }, clearStates() { this._states = []; }, refresh() {},
        states() { return this._states.map((id) => ({ id, name: 'Яд' })); },
      };
      a.paramMax = (id) => (id < 2 ? 9999 : 999);
      return a;
    });
    const enemies = [1, 2, 3].map(() => ({ _hp: 100, setHp(v) { this._hp = v; }, refresh() {}, isDead() { return this._hp === 0; } }));
    const bag = { i: {}, w: {}, a: {} };
    const gameParty = {
      _gold: 12450, members: () => heroes, gold() { return this._gold; }, maxGold: () => 99999999,
      gainGold(n) { this._gold += n; }, loseGold(n) { this._gold = Math.max(0, this._gold - n); },
      numItems(it) { return (bag[it._k] || {})[it.id] || 0; }, maxItems: () => 99, hasItem: () => false,
      gainItem(it, n) { bag[it._k][it.id] = Math.max(0, Math.min(99, (bag[it._k][it.id] || 0) + n)); },
      inBattle: () => !!window.__battle,
    };
    const tag = (arr, k) => arr.map((it) => (it ? Object.assign(it, { _k: k }) : it));
    const data = new Map();
    const store = (v) => ({ _data: data, value: (id) => (data.has(`${v}${id}`) ? data.get(`${v}${id}`) : (v === 's' ? false : 0)), setValue: (id, x) => { data.set(`${v}${id}`, x); } });
    Object.assign(window, {
      $dataItems: tag(list(24, 'Item', (i) => ({ description: i === 1 ? 'Вернёт 500 HP одному' : 'Снимет яд' })), 'i'), $dataWeapons: tag(list(5, 'Sword'), 'w'), $dataArmors: tag(list(5, 'Armor'), 'a'),
      $dataSystem: { variables: names(300, 'Var'), switches: names(300, 'Switch') },
      $dataMapInfos: [null, { id: 1, name: 'Town', order: 1, parentId: 0 }, { id: 2, name: 'Forest', order: 2, parentId: 0 }, { id: 3, name: 'Guild', order: 3, parentId: 0 }, ...Array.from({ length: (o.maps || 3) }, (_, i) => ({ id: i + 4, name: `Map ${i + 4}`, order: i + 4, parentId: 0 }))],
      $dataCommonEvents: [null], $gameParty: gameParty, $gameSystem: { sys: 1 },
      $gameVariables: Object.assign(store('v'), { setValue(id, x) { data.set(`v${id}`, x); } }), $gameSwitches: store('s'),
      $gameMap: { mapId: () => 1, isEventRunning: () => false }, $gamePlayer: { x: 5, y: 7, _speed: 4, moveSpeed() { return this._speed; }, setMoveSpeed(v) { this._speed = v; }, direction: () => 2,
        reserveTransfer: (...a) => window.__moves.push(a) },
      $gameTroop: { aliveMembers: () => (window.__battle ? enemies : []), members: () => enemies },
    });
    window.__moves = [];
    window.__bag = bag;
    window.Scene_Map = window.Scene_Map || class {};
    window.SceneManager = window.SceneManager || { _scene: new window.Scene_Map() };
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/cheats.js';
      script.onload = resolve;
      script.onerror = reject;
      document.body.appendChild(script);
    });
    window.__rpgCheats.open();
  }, opts);
  // Первые 0,35 с панель не принимает щелчки: это щелчок пальца, которым её открыли (cheats.js, build)
  await page.waitForTimeout(400);
  return { frame, panel: page.frameLocator(FRAME).locator('#_cheats') };
}

// Прошло время: «Отменить» своё отстояло, не ждём его 6 секунд. Панель увидит это при следующей перерисовке (касание вкладки)
export const later = (frame, ms = 7000) => frame.evaluate((d) => { const now = Date.now.bind(Date); Date.now = () => now() + d; }, ms);

// Комната воспоминаний на карте 1 (сервер игры отдаёт карты одним файлом): n сцен, у каждой свой переключатель 201… —
// событие запускает сцену (перенос на другую карту), когда переключатель включён. open — сколько уже открыто
export async function roomScenes(page, frame, n, open) {
  const cmd = (code, parameters) => ({ code, indent: 0, parameters });
  const events = [null, ...Array.from({ length: n }, (_, i) => ({ id: i + 1, pages: [{ conditions: {}, list: [] },
    { conditions: { switch1Valid: true, switch1Id: 201 + i }, list: [cmd(201, [0, 3, 1, 1]), cmd(0, [])] }] }))];
  await page.route('**/data/mimikin-maps.json', (route) => route.fulfill({ json: { 1: { width: 20, height: 15, events } } }));
  await frame.evaluate(([count, on]) => {
    window.$dataMapInfos[1].name = '回想部屋';
    for (let i = 0; i < count; i++) { window.$dataSystem.switches[201 + i] = `Scene Bath ${i + 1}`; window.$gameSwitches.setValue(201 + i, i < on); }
  }, [n, open]);
}
