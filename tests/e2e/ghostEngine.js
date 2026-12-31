// Подставной движок MV для теста «Призраков» (specs/ghosts.spec.js). Демо-игры библиотеки — не проекты RPG Maker, поэтому то, что
// читает и дополняет api/public/ghosts.js, кладём в страницу игры сами: Scene_Map и Spriteset_Map с обновлением по кадрам, героя
// ($gamePlayer) с плавным шагом в 16 кадров на клетку, Game_Character и Sprite_Character с теми методами, которыми пользуется
// слой, Bitmap с подписью и холст, на котором всё видно. Настоящий движок этим не проверяется
export function installStubEngine(opts) {
  const TS = 48, W = 17, H = 13;
  const canvas = document.createElement('canvas');
  canvas.id = 'stub-map';
  canvas.width = W * TS; canvas.height = H * TS;
  canvas.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;z-index:1;background:#14110c';
  document.body.appendChild(canvas);
  const g = canvas.getContext('2d');

  window.Utils = { RPGMAKER_NAME: 'MV' };
  window.$dataSystem = { versionId: 4242 };
  window.$dataMap = { width: W, height: H, tilesetId: 1 };
  window.$gameMessage = { isBusy: () => false };
  const map = { id: opts.map, running: false, loop: false };
  // Шары (Balloon.png): у героя requestBalloon, как в MV; что показано — в __stub.balloons()
  const balloons = [];
  const lastBalloon = new Map();
  // Плитки 48 px и прокрутки нет: экранная клетка равна клетке карты (по ним слой ставит знаки записок)
  window.$gameMap = { mapId: () => map.id, isEventRunning: () => map.running, isLoopHorizontal: () => map.loop, isLoopVertical: () => false, tileWidth: () => TS, tileHeight: () => TS, adjustX: (x) => x, adjustY: (y) => y };

  // Герой: ходит по клеткам, как у движка — _realX/_realY тянутся к _x/_y за 16 кадров
  const P = { _x: opts.x, _y: opts.y, _realX: opts.x, _realY: opts.y, d: 2, name: opts.sprite || 'Actor1', transfer: false };
  window.$gamePlayer = {
    get _realX() { return P._realX; }, get _realY() { return P._realY; }, get x() { return P._x; }, get y() { return P._y; },
    direction: () => P.d, isMoving: () => P._x !== P._realX || P._y !== P._realY, isTransparent: () => false,
    isInVehicle: () => false, vehicle: () => null, characterName: () => P.name, characterIndex: () => 0,
    isTransferring: () => P.transfer,
    requestBalloon: (id) => { balloons.push({ who: 'я', id }); lastBalloon.set(P, id); P.balloonUntil = performance.now() + 1200; },
  };

  // Сумка отряда и базы предметов, как в MV: $gameParty.items()/weapons()/armors(), numItems, gainItem/loseItem, maxItems. Надетого в сумке нет.
  // Названия — со знаками разметки: слой обязан показать их текстом
  const DATA = {
    i: [null, { id: 1, name: 'Зелье', itypeId: 1, note: '' }, { id: 2, name: 'Ключ от башни', itypeId: 2, note: '' }, { id: 3, name: 'Бомба', itypeId: 1, note: '<no trade>' }, { id: 4, name: '<b>Эликсир</b>', itypeId: 1, note: '' }],
    w: [null, { id: 1, name: 'Меч', note: '' }],
    a: [null, { id: 1, name: 'Щит', note: '' }],
  };
  window.$dataItems = DATA.i; window.$dataWeapons = DATA.w; window.$dataArmors = DATA.a;
  const bag = { i: { 1: 5, 2: 1, 3: 2, 4: 1 }, w: { 1: 1 }, a: {}, ...(opts.items || {}) };
  const kindOf = (it) => ['i', 'w', 'a'].find((k) => DATA[k].includes(it));
  const listOf = (k) => Object.keys(bag[k]).filter((id) => bag[k][id] > 0).map((id) => DATA[k][id]);
  window.$gameParty = {
    items: () => listOf('i'), weapons: () => listOf('w'), armors: () => listOf('a'),
    numItems: (it) => (bag[kindOf(it)] || {})[it.id] || 0, maxItems: () => 99,
    gainItem: (it, n) => { const k = kindOf(it); bag[k][it.id] = Math.min(99, (bag[k][it.id] || 0) + n); },
    loseItem: (it, n) => { const k = kindOf(it); bag[k][it.id] = Math.max(0, (bag[k][it.id] || 0) - n); },
  };

  function Bitmap(w, h) { this.width = w; this.height = h; this.fontSize = 16; this._canvas = document.createElement('canvas'); this._canvas.width = w; this._canvas.height = h; }
  Bitmap.prototype.measureTextWidth = function (t) { const c = this._canvas.getContext('2d'); c.font = `${this.fontSize}px sans-serif`; return c.measureText(t).width; };
  Bitmap.prototype.drawText = function (t, x, y, w, h) {
    this._text = t;
    const c = this._canvas.getContext('2d');
    c.font = `${this.fontSize}px sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.lineWidth = this.outlineWidth || 0; c.strokeStyle = this.outlineColor || '#000'; c.strokeText(t, x + w / 2, y + h / 2);
    c.fillStyle = this.textColor || '#fff'; c.fillText(t, x + w / 2, y + h / 2);
  };
  Bitmap.prototype.fillRect = function (x, y, w, h, color) { const c = this._canvas.getContext('2d'); c.fillStyle = color; c.fillRect(x, y, w, h); };
  Bitmap.prototype.drawCircle = function (x, y, r, color) { const c = this._canvas.getContext('2d'); c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); };
  // Листы героев игры: слой спрашивает у сервера игры HEAD на img/characters/<имя>.png; чего в списке нет — 404
  const sheets = new Set(opts.sheets || ['Actor1', 'Actor2']);
  const realFetch = window.fetch.bind(window);
  window.fetch = (url, o) => {
    const m = /img\/characters\/(.+)\.(png|rpgmvp|png_)$/.exec(String(url));
    if (m && o && o.method === 'HEAD') return Promise.resolve({ ok: m[2] === 'png' && sheets.has(decodeURIComponent(m[1])) });
    // Лист шаров: в игре без него эмоций нет (opts.noBalloon)
    if (/img\/system\/Balloon\.png$/.test(String(url)) && o && o.method === 'HEAD') return Promise.resolve({ ok: !opts.noBalloon });
    return realFetch(url, o);
  };
  window.Bitmap = Bitmap;
  // Лист шаров как у движка: 8 кадров по 48 px в ряд, десять рядов; на каждом кадре — номер ряда, чтобы было что отличать
  const sheet = new Bitmap(384, 480);
  { const c = sheet._canvas.getContext('2d'); c.font = '24px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    for (let r = 0; r < 10; r++) for (let f = 0; f < 8; f++) { c.fillStyle = `hsl(${r * 36}, 60%, 60%)`; c.fillRect(f * 48 + 2, r * 48 + 2, 44, 44); c.fillStyle = '#000'; c.fillText(String(r + 1), f * 48 + 24, r * 48 + 24); } }
  sheet.isReady = () => true; sheet.isError = () => false;
  window.ImageManager = { loadSystem: (n) => { if (n !== 'Balloon') throw new Error('стенд: только Balloon'); return sheet; } };

  function Sprite(bitmap) { this.bitmap = bitmap; this.children = []; this.anchor = { x: 0, y: 0 }; this.x = 0; this.y = 0; this.parent = null; this.visible = true; }
  Sprite.prototype.addChild = function (c) { this.children.push(c); c.parent = this; return c; };
  Sprite.prototype.removeChild = function (c) { this.children = this.children.filter((x) => x !== c); };
  window.Sprite = Sprite;

  function Game_Character() {}
  Game_Character.prototype.initialize = function () { this._x = 0; this._y = 0; this._realX = 0; this._realY = 0; this._direction = 2; this._pattern = 1; this._opacity = 255; this._characterName = ''; this._characterIndex = 0; };
  Game_Character.prototype.setImage = function (n, i) { this._characterName = n; this._characterIndex = i; };
  Game_Character.prototype.requestBalloon = function (id) { this._balloonId = id; };
  Game_Character.prototype.locate = function (x, y) { this._x = x; this._y = y; this._realX = x; this._realY = y; };
  window.Game_Character = Game_Character;

  // Спрайт героя: 48 на 48, якорь внизу по центру, как у Sprite_Character
  function Sprite_Character(character) { Sprite.call(this, null); this._character = character; this.anchor = { x: 0.5, y: 1 }; }
  Sprite_Character.prototype = Object.create(Sprite.prototype);
  Sprite_Character.prototype.patternHeight = () => TS;
  Sprite_Character.prototype.update = function () {
    // Как ImageManager.isReady настоящего движка: лист, которого нет, — ошибка, и игра встала бы
    const n = this._character._characterName;
    if (n && !sheets.has(n)) throw new Error('Failed to load: img/characters/' + n + '.png');
    this.x = this._character._realX * TS + TS / 2; this.y = (this._character._realY + 1) * TS;
    // Шар, как updateBalloon в MV: запрос героя превращается в шар над спрайтом на 1,2 с
    const id = this._character._balloonId;
    if (id > 0) { this._character._balloonId = 0; this.balloon = { id, until: performance.now() + 1200 }; balloons.push({ who: (this._character._peer && this._character._peer.name) || '?', id }); }
    if (this.balloon && performance.now() > this.balloon.until) this.balloon = null; };
  window.Sprite_Character = Sprite_Character;

  const tilemap = new Sprite(null);
  // Спрайт своего героя, как у движка: лежит в _characterSprites (над ним слой ставит плашку фразы); в тайловую карту его не кладём —
  // свой герой нарисован на холсте стенда отдельно
  const ownSprite = { _character: window.$gamePlayer, x: 0, y: 0, patternHeight: () => TS };
  function Spriteset_Map() { this._tilemap = tilemap; this._characterSprites = [ownSprite]; }
  Spriteset_Map.prototype.update = function () {
    ownSprite.x = P._realX * TS + TS / 2; ownSprite.y = (P._realY + 1) * TS;
    for (const c of [...this._tilemap.children]) if (c.update) c.update();
  };
  window.Spriteset_Map = Spriteset_Map;

  function Scene_Map() { this.spriteset = this._spriteset = new Spriteset_Map(); }
  Scene_Map.prototype.start = function () {};
  Scene_Map.prototype.stop = function () {};
  Scene_Map.prototype.update = function () {
    for (const k of ['_realX', '_realY']) {
      const to = k === '_realX' ? P._x : P._y;
      const step = 1 / 16;
      if (Math.abs(P[k] - to) <= step) P[k] = to; else P[k] += Math.sign(to - P[k]) * step;
    }
  };
  window.Scene_Map = Scene_Map;

  function Scene_Title() {}
  Scene_Title.prototype.create = function () {};
  Scene_Title.prototype.start = function () {};
  window.Scene_Title = Scene_Title;

  // Меню и бой: у движка это Scene_MenuBase и Scene_Battle; следующая сцена назначена (_nextScene) к моменту, когда зовётся Scene_Map.stop
  function Scene_MenuBase() {}
  function Scene_Battle() {}
  window.Scene_MenuBase = Scene_MenuBase; window.Scene_Battle = Scene_Battle;

  const mapScene = new Scene_Map();
  mapScene.start();
  // _sceneStarted — как у MV после старта сцены. Без него надпись «Загрузка игры…» (rpg-fixes) ждёт сцену вечно, и через 20 с
  // без новых байт её сторож закрывает игру экраном «Игра не догружается» — если стенд поставлен раньше, чем она (раз в 200 мс)
  // увидела страницу без движка
  window.SceneManager = { _scene: mapScene, _sceneStarted: true };

  const draw = () => {
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.strokeStyle = '#2a2418';
    for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) g.strokeRect(x * TS, y * TS, TS, TS);
    g.fillStyle = '#6b5a2a'; g.font = '14px sans-serif'; g.fillText(`стенд: карта ${map.id}, ${opts.me}`, 8, 18);
    const sprites = SceneManager._scene instanceof Scene_Map ? tilemap.children.filter((s) => s._character) : [];
    const plates = SceneManager._scene instanceof Scene_Map ? tilemap.children.filter((s) => !s._character && s.bitmap && s.visible) : [];
    const own = { x: P._realX * TS, y: P._realY * TS };
    // Свой герой — сплошной; чужие — по их непрозрачности
    g.globalAlpha = 1; g.fillStyle = '#c9a84c'; g.fillRect(own.x + 8, own.y + 4, TS - 16, TS - 8);
    g.fillStyle = '#000'; g.fillText('я', own.x + TS / 2 - 4, own.y + TS / 2 + 4);
    for (const s of sprites) {
      g.globalAlpha = (s._character._opacity || 255) / 255; g.fillStyle = '#8fb4d9';
      g.fillRect(s.x - TS / 2 + 8, s.y - TS + 4, TS - 16, TS - 8);
      for (const c of s.children) if (c.bitmap && c.visible) { g.drawImage(c.bitmap._canvas, s.x - c.bitmap.width / 2, s.y + c.y - c.bitmap.height); }
    }
    g.globalAlpha = 1;
    // Шары: свой — над героем, чужие — над призраками
    g.font = '20px sans-serif'; g.textAlign = 'center';
    const bubble = (x, y, id) => { g.fillStyle = '#fff'; g.fillRect(x - 16, y - 34, 32, 30); g.fillStyle = '#000'; g.fillText(String(id), x, y - 12); };
    const mine = lastBalloon.get(P);
    if (mine && performance.now() < (P.balloonUntil || 0)) bubble(own.x + TS / 2, own.y, mine);
    for (const s of sprites) if (s.balloon) bubble(s.x, s.y - TS, s.balloon.id);
    // Плашки фраз (спрайты слоя с z = 8): как они лежат в тайловой карте
    for (const s of plates) g.drawImage(s.bitmap._canvas, s.x - s.bitmap.width / 2, s.y - s.bitmap.height);
  };
  const frame = () => {
    try {
      if (SceneManager._scene instanceof Scene_Map) { SceneManager._scene.update(); SceneManager._scene.spriteset.update(); }
    } catch (e) { window.__stubError = e.message; }
    draw();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  // Что видно в тесте: чужие герои на карте — ник, клетка (дробная), непрозрачность
  window.__stub = {
    ghosts: () => (SceneManager._scene instanceof Scene_Map ? tilemap.children.filter((s) => s._character) : []).map((s) => ({ name: s.children[0]?.bitmap?._text, x: s._character._realX, y: s._character._realY, opacity: s._character._opacity, sprite: s._character._characterName, silhouette: !!s.children[1]?.visible, labelW: s.children[0]?.bitmap?.width, labelSize: s.children[0]?.bitmap?.fontSize })),
    walk: (dx, dy) => { P._x += dx; P._y += dy; P.d = dx > 0 ? 6 : dx < 0 ? 4 : dy > 0 ? 2 : 8; },
    // Перейти на другую карту, как «Передача игрока»: карта и герой меняются разом
    transfer: (id, x, y, loop) => { map.id = id; map.loop = !!loop; P._x = P._realX = x; P._y = P._realY = y; },
    // Меню или бой: сцена уже не Scene_Map (stop вызывает движок)
    toMenu: () => { SceneManager._nextScene = new Scene_MenuBase(); mapScene.stop(); SceneManager._scene = SceneManager._nextScene; SceneManager._nextScene = null; },
    toBattle: () => { SceneManager._nextScene = new Scene_Battle(); mapScene.stop(); SceneManager._scene = SceneManager._nextScene; SceneManager._nextScene = null; },
    // Выход на титульный экран: движок зовёт create() у Scene_Title
    toTitle: () => { mapScene.stop(); const t = new Scene_Title(); SceneManager._scene = t; t.create(); },
    toMap: () => { SceneManager._scene = mapScene; mapScene.start(); },
    at: () => ({ x: P._x, y: P._y }),
    // Знаки записок в тайловой карте (z = 1, картинка 24 на 24): клетка, где стоит, и видна ли
    signs: () => tilemap.children.filter((s) => !s._character && s.z === 1 && s.bitmap && s.bitmap.width === 24).map((s) => ({ x: Math.round((s.x - TS / 2) / TS), y: Math.round((s.y + 2) / TS) - 1, visible: !!s.visible })),
    real: () => ({ x: P._realX, y: P._realY }),
    // Шары, что игра показала: свой («я») и над призраками (номер шара; у призрака — ник из подписи)
    balloons: () => balloons.map((b) => ({ ...b })),
    shownOnGhost: () => tilemap.children.filter((s) => s._character).map((s) => s.balloon && s.balloon.id).filter(Boolean),
    // Событие игры идёт: шары не показываются
    setEvent: (on) => { map.running = !!on; },
    // Что в сумке: { i: {id: число}, w: …, a: … } — только то, чего больше нуля
    inventory: () => Object.fromEntries(['i', 'w', 'a'].map((k) => [k, Object.fromEntries(Object.entries(bag[k]).filter(([, n]) => n > 0))])),
    setItem: (k, id, n) => { bag[k][id] = n; },
  };
}
