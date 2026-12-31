import { expect, openLibrary } from './fixtures.js';

// Подставной движок MV для вкладки «Реплики» перемотки (specs/ingame-lines*.spec.js). Демо-игры библиотеки — не проекты RPG Maker,
// поэтому кладём в страницу игры сами то, что читает перемотка: сообщения ($gameMessage, Window_Message), карту, сейв и его загрузку.
// Сейв здесь — номер реплики, на которой его сделали: по нему видно, куда вернулись. Панель, стили и rpg-fixes — настоящие
export const FRAME = '.game-frame iframe';
const GAME = 'Ember_and_Frost';

export async function startTalk(page, { tap = false } = {}) {
  const now = Date.now(), writes = [];
  // По точке в каждую вкладку: это прохождение (m1 — на пути), другое и свой момент; с «Репликами» вкладок четыре — больше не бывает
  const marks = [['m1', 'auto', 'map', 'Деревня у озера', 52], ['m2', 'auto', 'battle', 'Слизень', 12], ['o1', 'mark', '', 'У пекарни', 30]]
    .map(([id, kind, why, label, min]) => ({ id, kind, save: true, why, label, map: 'Деревня у озера', at: now - min * 60e3, thumb: false }));
  await page.route(new RegExp(`:3001/marks/[^/]+/${GAME}(/[^?]*)?(\\?.*)?$`), (route) => {
    const req = route.request();
    if (req.method() !== 'GET') { writes.push([new URL(req.url()).pathname.split(`/${GAME}`)[1], req.postDataJSON()]); return route.fulfill({ json: { id: `p${writes.length}` } }); }
    const rest = new URL(req.url()).pathname.split(`/${GAME}`)[1];
    if (rest.startsWith('/trail/')) return route.fulfill({ json: { trail: ['m1'] } });
    return rest ? route.fulfill({ status: 404, json: { error: 'not-found' } }) : route.fulfill({ json: marks });
  });
  await openLibrary(page);
  const press = (el) => (tap ? el.tap() : el.click());
  await press(page.locator('.library > .game-card').filter({ hasText: 'Ember & Frost' }).first().locator('.card-title'));
  await press(page.locator('#modal-play-btn'));
  const game = page.frameLocator(FRAME);
  await expect(game.locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
  const frame = await (await page.locator(FRAME).elementHandle()).contentFrame();
  await frame.evaluate(() => {
    const cv = Object.assign(document.createElement('canvas'), { id: 'GameCanvas', width: 816, height: 624 });
    document.body.append(cv);
    document.getElementById('demo-game').style.display = 'none';
    const st = window.__talk = { said: 0, loaded: [] };
    class Game_Message {
      constructor() { this.clear(); }
      clear() { this._texts = []; this._who = ''; }
      add(t) { this._texts.push(t); }
      allText() { return this._texts.join('\n'); }
      speakerName() { return this._who; }
      hasText() { return this._texts.length > 0; }
      isBusy() { return this.hasText(); }
      isChoice() { return false; }
      isNumberInput() { return false; }
      isItemChoice() { return false; }
    }
    class Window_Message { startMessage() {} }
    // Функцией, как в движке: сцену загрузки rpg-fixes создаёт через Scene_Base.apply
    function Scene_Base() {}
    Scene_Base.prototype.start = function () {};
    class Scene_Map extends Scene_Base { constructor() { super(); this._messageWindow = new Window_Message(); } }
    const hero = { name: () => 'Лира' };
    Object.assign(window, {
      Graphics: { width: 816, height: 624, _canvas: cv }, Game_Message, Window_Message, Scene_Base, Scene_Map, Scene_Battle: class extends Scene_Base {}, Scene_Gameover: class extends Scene_Base {},
      SceneManager: { _scene: null, _nextScene: null, _sceneStarted: true, snap: () => ({ canvas: cv }), goto(Cls) { const s = this._scene = new Cls(); s.start(); }, clearStack() {} },
      DataManager: { makeSaveContents: () => ({ at: st.said }), createGameObjects() {}, extractSaveContents(c) { st.loaded.push(c.at); st.said = c.at; } },
      JsonEx: { stringify: JSON.stringify, parse: JSON.parse },
      $gameMap: { mapId: () => 1, displayName: () => 'Деревня у озера', isEventRunning: () => true, _interpreter: { _eventId: 1, _list: [] } },
      $gamePlayer: { isTransferring: () => false, x: 2, y: 5 }, $gameSystem: { playtime: () => 60, _saveCount: 0, _rpgLast: 'm1' },
      $gameActors: { actor: (n) => (n === 1 ? hero : null) }, $gameParty: { members: () => [hero] }, $gameVariables: { value: (n) => (n === 2 ? 30 : 0) },
      $gameMessage: new Game_Message(),
    });
    window.SceneManager._scene = new Scene_Map();
    // Одна реплика, как в игре: прежняя закрылась (clear), новая началась
    window.__say = (who, ...lines) => {
      const m = window.$gameMessage;
      m.clear();
      m._who = who;
      for (const t of lines) m.add(t);
      window.SceneManager._scene._messageWindow.startMessage();
      st.said++;
    };
  });
  await frame.waitForFunction(() => window.Window_Message.prototype.startMessage.__rpgRewind && window.Game_Message.prototype.clear.__rpgRewind, null, { timeout: 5000 });
  const say = (list) => frame.evaluate((all) => { for (const line of all) window.__say(...line); }, list);
  return { frame, game, writes, say, loaded: () => frame.evaluate(() => window.__talk.loaded) };
}

// Что видно в списке: сколько реплик целиком, что выбрано, где прокрутка, кнопка, вкладки и крестик
export const talkLook = (frame) => frame.evaluate(() => {
  const rw = document.getElementById('_rewind'), strip = rw.querySelector('._rw_strip'), s = strip.getBoundingClientRect(), cards = [...strip.querySelectorAll('._rw_card')];
  const box = (sel) => { const b = rw.querySelector(sel).getBoundingClientRect(); return { l: Math.round(b.left), t: Math.round(b.top), r: Math.round(innerWidth - b.right), b: Math.round(innerHeight - b.bottom), w: Math.round(b.width), h: Math.round(b.height) }; };
  const whole = (e) => { const b = e.getBoundingClientRect(); return b.top >= s.top - 1 && b.bottom <= s.bottom + 1 && b.left >= 0 && b.right <= innerWidth && e.scrollWidth <= e.clientWidth + 1; };
  return { whole: cards.filter(whole).length, on: cards.findIndex((c) => c.classList.contains('_on')), seen: whole(strip.querySelector('._on')), top: Math.round(strip.scrollTop), go: box('._rw_go'), tabs: box('._rw_tabs'), x: box('._rw_x'), strip: box('._rw_strip'), last: Math.round(cards.at(-1).getBoundingClientRect().bottom),
    minRow: Math.min(...cards.map((c) => Math.round(c.getBoundingClientRect().height))) };
});
