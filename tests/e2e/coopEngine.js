// Подставной движок MV для теста «Вдвоём» (specs/together-coop.spec.js). Демо-игры библиотеки — не проекты RPG Maker, поэтому то, за что
// цепляется режим (api/public/together-host.js), кладём в страницу игры сами, с теми же именами и правилами, что в rpg_objects.js:
// Game_Follower/Game_Followers (chaseCharacter, updateMove, synchronize, gather), Game_Player (canMove, moveStraight), события с
// «кнопкой действия», сообщение с двумя страницами, переход на другую карту, бой с командой по героям и BattleManager.actor().
// Настоящие MV и MZ этим не проверяются — см. tests/compat/check-coop.mjs. Функция самодостаточна: её запускает frame.evaluate
export function installCoopEngine(opts) {
  const TS = 48, VW = 17, VH = 13, MW = opts.width || 30;
  const W = VW * TS, H = VH * TS;
  const dx = (d) => (d === 6 ? 1 : d === 4 ? -1 : 0), dy = (d) => (d === 2 ? 1 : d === 8 ? -1 : 0);
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H; canvas.id = 'tg-fake'; canvas.tabIndex = 0;
  canvas.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;z-index:1';
  document.body.appendChild(canvas);
  const g = canvas.getContext('2d');
  const actx = new AudioContext();
  const master = actx.createGain();
  master.gain.value = 0.05;
  master.connect(actx.destination);
  const osc = actx.createOscillator();
  osc.connect(master);
  osc.start();
  document.addEventListener('pointerdown', () => actx.resume(), true);
  window.WebAudio = { _context: actx, _masterGainNode: master };

  window.Utils = { RPGMAKER_NAME: 'MV' };
  window.$plugins = opts.plugins || [];
  window.$dataSystem = { optFollowers: opts.followers !== false };
  window.$dataCommonEvents = [null, { list: [{ code: 201, parameters: [] }, { code: 0 }] }];
  window.Input = { keyMapper: { 13: 'ok', 32: 'ok', 90: 'ok', 27: 'escape', 88: 'escape', 37: 'left', 38: 'up', 39: 'right', 40: 'down', 16: 'shift', 17: 'control' }, _currentState: {} };
  window.TouchInput = { _screenPressed: false, _onTrigger() {}, _onMove() {}, _onRelease() {} };
  const own = (down) => (e) => { const n = window.Input.keyMapper[e.keyCode]; if (n) window.Input._currentState[n] = down; };
  document.addEventListener('keydown', own(true));
  document.addEventListener('keyup', own(false));

  const state = { running: false, text: '', pages: [], page: 0, transfers: 0, msgPress: 0, started: [], battle: [], battleDone: 0, mapName: 'A' };
  window.__co = state;
  const wall = new Set((opts.walls || []).map(([x, y]) => `${x},${y}`));
  const camera = () => Math.max(0, Math.min(MW - VW, hero.x - 8));

  class Char {
    constructor(x, y, nm) { this._x = x; this._y = y; this._realX = x; this._realY = y; this._dir = 2; this._through = false; this._wait = 0; this._name = nm; this._idx = 0; this._transparent = false; }
    get x() { return this._x; }
    get y() { return this._y; }
    direction() { return this._dir; }
    setDirection(d) { if (d) this._dir = d; }
    isMoving() { return this._wait > 0; }
    isThrough() { return this._through; }
    isTransparent() { return this._transparent; }
    setTransparent(v) { this._transparent = v; }
    locate(x, y) { this._x = x; this._y = y; this._realX = x; this._realY = y; this._wait = 0; }
    canPass(x, y, d) {
      const x2 = x + dx(d), y2 = y + dy(d);
      if (x2 < 0 || y2 < 0 || x2 >= MW || y2 >= VH) return false;
      if (this.isThrough()) return true;
      if (wall.has(`${x2},${y2}`)) return false;
      return !evs.some((e) => e.normal && e.x === x2 && e.y === y2);
    }
    moveStraight(d) {
      if (this.canPass(this._x, this._y, d)) { this._x += dx(d); this._y += dy(d); this._wait = 8; }
      this.setDirection(d);
    }
    chaseCharacter(c) {
      const sx = this._x - c.x, sy = this._y - c.y;
      if (sx !== 0) this.moveStraight(sx > 0 ? 4 : 6); else if (sy !== 0) this.moveStraight(sy > 0 ? 8 : 2);
    }
    findDirectionTo(gx, gy) { return this._x < gx ? 6 : this._x > gx ? 4 : this._y < gy ? 2 : this._y > gy ? 8 : 0; }
    turnTowardCharacter(c) { const sx = this._x - c.x, sy = this._y - c.y; this._dir = Math.abs(sx) > Math.abs(sy) ? (sx > 0 ? 4 : 6) : (sy > 0 ? 8 : 2); }
    characterName() { return this._name; }
    characterIndex() { return this._idx; }
    update() {
      if (this._wait > 0) this._wait--;
      this._realX += (this._x - this._realX) * 0.35;
      this._realY += (this._y - this._realY) * 0.35;
    }
  }
  const members = Array.from({ length: opts.party || 3 }, (_, i) => ({ id: i + 1, name: `Герой ${i + 1}`, characterName: () => `actor${i + 1}`, characterIndex: () => 0 }));
  class Follower extends Char {
    constructor(i) { super(0, 0, ''); this._i = i; this._through = true; }
    actor() { return members[this._i]; }
    characterName() { return this.actor() && this.isVisible() ? this.actor().characterName() : ''; }
    isVisible() { return !!this.actor() && $gamePlayer.followers().isVisible(); }
    update() { super.update(); this.setTransparent($gamePlayer.isTransparent()); }
  }
  class Followers {
    constructor() { this._data = [new Follower(1), new Follower(2), new Follower(3)]; this._visible = $dataSystem.optFollowers; this._gathering = false; }
    follower(i) { return this._data[i]; }
    isVisible() { return this._visible; }
    areGathering() { return this._gathering; }
    gather() { this._gathering = true; }
    updateMove() { for (let i = this._data.length - 1; i >= 0; i--) this._data[i].chaseCharacter(i > 0 ? this._data[i - 1] : $gamePlayer); }
    synchronize(x, y, d) { for (const f of this._data) { f.locate(x, y); f.setDirection(d); } }
    visibleFollowers() { return this._data.filter((f) => f.isVisible()); }
    update() {
      if (this._gathering) {
        if (!this.visibleFollowers().some((f) => f.isMoving())) this.updateMove();
        if (this.visibleFollowers().every((f) => !f.isMoving() && f.x === $gamePlayer.x && f.y === $gamePlayer.y)) this._gathering = false;
      }
      for (const f of this._data) f.update();
    }
  }
  class Player extends Char {
    constructor() { super(4, 6, 'hero'); this._followers = new Followers(); }
    followers() { return this._followers; }
    canMove() { return !state.running && !state.text && !this._followers.areGathering(); }
    isTransferring() { return false; }
    isInVehicle() { return false; }
    moveStraight(d) { if (this.canPass(this._x, this._y, d)) this._followers.updateMove(); super.moveStraight(d); }
    update() { super.update(); this._followers.update(); }
  }
  class Ev {
    constructor(o) { Object.assign(this, { normal: true, trig: 0, cmds: [{ code: 101 }, { code: 0 }], faced: 0, pages: ['Здравствуй!', 'До встречи.'] }, o); this._starting = false; }
    isTriggerIn(a) { return a.includes(this.trig); }
    isNormalPriority() { return this.normal; }
    list() { return this.cmds; }
    isStarting() { return this._starting; }
    start() { this._starting = true; state.started.push(this.id); }
    turnTowardCharacter(c) { this.faced = c === window.$gamePlayer ? 'hero' : 'p2'; }
  }
  const evs = (opts.events || []).map((e) => new Ev(e));

  class Scene_Map { isBusy() { return false; } }
  class Scene_Battle {}
  window.Scene_Map = Scene_Map;
  window.Scene_Battle = Scene_Battle;
  window.Game_Followers = Followers;
  window.Game_Follower = Follower;
  window.$gameMessage = { isBusy: () => !!state.text };
  window.$gameParty = { battleMembers: () => members.slice(0, 4) };
  const hero = window.$gamePlayer = new Player();
  hero.setTransparent(false);
  window.$gameMap = {
    isEventRunning: () => state.running, isAnyEventStarting: () => evs.some((e) => e._starting),
    eventsXy: (x, y) => evs.filter((e) => e.x === x && e.y === y), isCounter: () => false,
    roundXWithDirection: (x, d) => x + dx(d), roundYWithDirection: (y, d) => y + dy(d),
    adjustX: (x) => x - camera(), adjustY: (y) => y, screenTileX: () => VW, screenTileY: () => VH,
    canvasToMapX: (X) => Math.floor(X / TS + camera()), canvasToMapY: (Y) => Math.floor(Y / TS),
  };
  let actor = -1;
  window.BattleManager = { actor: () => (actor >= 0 ? members[actor] : null) };
  hero.followers().synchronize(hero.x, hero.y, 2);

  // Игровой кадр: после updateInputData (там наши хуки) — события, ходьба героя хозяина по Input, сообщение, бой
  let prevOk = false;
  const edgeOk = () => { const v = !!window.Input._currentState.ok; const e = v && !prevOk; prevOk = v; return e; };
  const door = (ev) => ev.cmds.some((c) => c.code === 201);
  const startEvents = () => {
    for (const ev of evs) {
      if (!ev._starting) continue;
      ev._starting = false;
      state.running = true;
      if (door(ev)) {
        state.transfers++;
        hero.locate(3, 3); hero.followers().synchronize(3, 3, 2);
        state.running = false;
        state.mapName = state.mapName === 'A' ? 'B' : 'A';
      } else {
        state.pages = ev.pages; state.page = 0; state.text = ev.pages[0];
      }
    }
  };
  window.__coStart = (kind) => {
    if (kind === 'battle') { window.SceneManager._scene = new Scene_Battle(); actor = 0; state.battle = []; state.battleDone = 0; }
  };
  window.__coMap = () => { window.SceneManager._scene = new Scene_Map(); actor = -1; };
  const frame = () => {
    window.SceneManager.updateInputData();
    const sc = window.SceneManager._scene;
    const ok = edgeOk();
    if (sc instanceof Scene_Map) {
      hero.update();
      if (state.text) {
        if (ok) {
          state.msgPress++;
          state.page++;
          if (state.page >= state.pages.length) { state.text = ''; state.running = false; } else state.text = state.pages[state.page];
        }
      } else if (!state.running) {
        const st = window.Input._currentState;
        if (!hero.isMoving() && hero.canMove()) {
          const d = st.down ? 2 : st.up ? 8 : st.left ? 4 : st.right ? 6 : 0;
          if (d) hero.moveStraight(d);
        }
        if (ok && hero.canMove()) {
          // Кнопка действия героя хозяина: событие перед ним (запуск 0, 1, 2), включая двери
          const x2 = hero.x + dx(hero.direction()), y2 = hero.y + dy(hero.direction());
          for (const ev of window.$gameMap.eventsXy(x2, y2)) if (ev.isTriggerIn([0, 1, 2])) { ev.start(); ev.turnTowardCharacter(hero); }
        }
      }
      startEvents();
    } else if (sc instanceof Scene_Battle) {
      if (ok && actor >= 0) {
        state.battle.push(actor);
        actor++;
        if (actor >= members.length || actor >= 4) { actor = -1; state.battleDone++; window.__coMap(); }
      }
    }
    window.Graphics.render();
    requestAnimationFrame(frame);
  };
  // Второй герой стоит, когда он на карте и за ним ходит игра; картинка простая: хозяин — золото, второй — синий, остальные — серые
  const draw = () => {
    const cam = camera();
    g.fillStyle = '#14110c'; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#2a2418';
    for (let x = 0; x < VW; x++) for (let y = 0; y < VH; y++) g.strokeRect(x * TS, y * TS, TS, TS);
    g.fillStyle = '#4a3f28';
    for (const k of wall) { const [x, y] = k.split(',').map(Number); g.fillRect((x - cam) * TS, y * TS, TS, TS); }
    for (const e of evs) { g.fillStyle = door(e) ? '#8a3a2a' : '#6a8a4a'; g.fillRect((e.x - cam) * TS + 8, e.y * TS + 8, TS - 16, TS - 16); }
    if (window.SceneManager._scene instanceof Scene_Battle) {
      g.fillStyle = '#c9a84c'; g.font = '20px sans-serif'; g.fillText(`бой: ходит герой ${actor + 1}`, 20, 40);
    } else {
      const f = hero.followers().follower(0);
      g.fillStyle = '#7f8aa0'; hero.followers().follower(2) && g.fillRect((hero.followers().follower(2)._realX - cam) * TS + 12, hero.followers().follower(2)._realY * TS + 12, TS - 24, TS - 24);
      g.fillStyle = '#5b86c8'; if (f.characterName()) g.fillRect((f._realX - cam) * TS + 10, f._realY * TS + 10, TS - 20, TS - 20);
      g.fillStyle = '#c9a84c'; g.fillRect((hero._realX - cam) * TS + 8, hero._realY * TS + 6, TS - 16, TS - 10);
      if (state.text) { g.fillStyle = 'rgba(0,0,0,.8)'; g.fillRect(40, H - 120, W - 80, 90); g.fillStyle = '#fff'; g.font = '24px sans-serif'; g.fillText(state.text, 60, H - 70); }
    }
  };
  window.Graphics = { _canvas: canvas, width: W, height: H, render: () => draw() };
  // _sceneStarted, как у MV после старта сцены: иначе сторож загрузки rpg-fixes через 20 с закрывает игру «Игра не догружается»
  window.SceneManager = { _scene: new Scene_Map(), _sceneStarted: true, updateInputData() {} };
  window.__coP2 = () => { const f = hero.followers().follower(0); return { x: f.x, y: f.y, through: f.isThrough(), name: f.characterName() }; };
  window.__coHero = () => ({ x: hero.x, y: hero.y });
  window.__coFollower = (i) => { const f = hero.followers().follower(i); return { x: f.x, y: f.y }; };
  window.__coFaced = (id) => (evs.find((e) => e.id === id) || {}).faced;
  window.__coGather = () => hero.followers().gather();
  window.__coSave = () => JSON.stringify({ player: hero, followers: hero.followers() });
  requestAnimationFrame(frame);
}
