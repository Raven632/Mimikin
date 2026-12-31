// Окно ответов RPG Maker для теста «Ответы в игре» (specs/ingame-answers.phone.spec.js). Демо-игры библиотеки — не проекты RPG Maker,
// поэтому то, за что цепляется rpg-fixes (setupAnswers), кладём в страницу игры сами: имена, порядок вызовов и правила касания — как в
// стандартных rpg_core.js / rpg_windows.js (MV) и rmmz_core.js / rmmz_windows.js (MZ). Главная разница движков: MV отвечает, когда палец
// нажал (processTouch → onTouch), MZ — когда поднял (isTriggered → onTouchSelect, isClicked → onTouchOk). Функция самодостаточна: её
// запускает frame.evaluate. Настоящие игры этим не проверяются
export function installChoiceEngine({ mz = false, side = 'right' } = {}) {
  const W = 816, H = 624, LINE = 36, PAD = mz ? 12 : 18, ROW = mz ? LINE + 8 : LINE;
  const canvas = document.createElement('canvas');
  canvas.id = 'GameCanvas'; canvas.width = W; canvas.height = H;
  // Место и масштаб холсту с этим id даёт сам rpg-fixes (applyScale): посередине экрана, снизу — чёрное поле с пультом
  document.body.appendChild(canvas);
  const demo = document.getElementById('demo-game');
  if (demo) demo.style.display = 'none';
  const g = canvas.getContext('2d');
  // Что вышло: ответы (номер или -2 — ветка отмены), сколько раз листнули реплику, звуки
  const log = window.__log = { answers: [], reads: 0, cursor: 0, ok: 0, buzzer: 0 };

  const rect = () => canvas.getBoundingClientRect();
  window.Graphics = { width: W, height: H, boxWidth: W, boxHeight: H, _canvas: canvas, frameCount: 0,
    pageToCanvasX: (x) => Math.round((x - rect().left) * W / rect().width), pageToCanvasY: (y) => Math.round((y - rect().top) * H / rect().height),
    isInsideCanvas: (x, y) => x >= 0 && x < W && y >= 0 && y < H };
  window.SoundManager = { playCursor() { log.cursor++; }, playOk() { log.ok++; }, playBuzzer() { log.buzzer++; }, playCancel() {} };
  const Input = window.Input = {
    keyMapper: { 13: 'ok', 90: 'ok', 27: 'escape', 88: 'escape', 38: 'up', 40: 'down', 17: 'control' }, _currentState: {}, _previousState: {}, _hit: '',
    clear() { this._currentState = {}; this._previousState = {}; this._hit = ''; },
    update() { this._hit = ''; for (const n in this._currentState) { if (this._currentState[n] && !this._previousState[n]) this._hit = n; this._previousState[n] = this._currentState[n]; } },
    isPressed(n) { return !!this._currentState[n]; }, isTriggered(n) { return this._hit === n || (n === 'cancel' && this._hit === 'escape'); }, isRepeated(n) { return this.isTriggered(n); },
  };
  for (const [type, on] of [['keydown', true], ['keyup', false]]) document.addEventListener(type, (e) => { const n = Input.keyMapper[e.keyCode]; if (n) Input._currentState[n] = on; });

  // ------------------------------------------------------------ TouchInput
  const T = window.TouchInput = {
    clear() { this._mousePressed = this._screenPressed = this._moved = this._clicked = false; this._pressedTime = 0; this._new = {}; this._now = {}; this._x = this._y = this._tx = this._ty = 0; },
    update() { this._now = this._new; this._new = {}; this._clicked = !!this._now.released && !this._moved; if (this.isPressed()) this._pressedTime++; },
    isPressed() { return this._mousePressed || this._screenPressed; }, isTriggered() { return !!this._now.triggered; }, isRepeated() { return this.isPressed() && this.isTriggered(); },
    isCancelled() { return !!this._now.cancelled; }, isReleased() { return !!this._now.released; },
    get x() { return this._x; }, get y() { return this._y; },
    _onTrigger(x, y) { this._new.triggered = true; this._x = this._tx = x; this._y = this._ty = y; this._moved = false; },
    _onCancel(x, y) { this._new.cancelled = true; this._x = x; this._y = y; },
    _onMove(x, y) { if (mz && Math.abs(x - this._tx) <= 10 && Math.abs(y - this._ty) <= 10 && !this._moved) return; this._moved = true; this._x = x; this._y = y; },
    _onRelease(x, y) { this._new.released = true; this._x = x; this._y = y; },
    _onTouchStart(e) { for (const t of e.changedTouches) { const x = Graphics.pageToCanvasX(t.pageX), y = Graphics.pageToCanvasY(t.pageY); if (!Graphics.isInsideCanvas(x, y)) continue; this._screenPressed = true; this._pressedTime = 0; if (e.touches.length >= 2) this._onCancel(x, y); else this._onTrigger(x, y); e.preventDefault(); } },
    _onTouchMove(e) { for (const t of e.changedTouches) this._onMove(Graphics.pageToCanvasX(t.pageX), Graphics.pageToCanvasY(t.pageY)); },
    _onTouchEnd(e) { for (const t of e.changedTouches) { this._screenPressed = false; this._onRelease(Graphics.pageToCanvasX(t.pageX), Graphics.pageToCanvasY(t.pageY)); } },
    _onTouchCancel() { this._screenPressed = false; },
    _onMouseDown(e) { const x = Graphics.pageToCanvasX(e.pageX), y = Graphics.pageToCanvasY(e.pageY); if (e.button === 0 && Graphics.isInsideCanvas(x, y)) { this._mousePressed = true; this._onTrigger(x, y); } },
    _onMouseUp(e) { if (e.button === 0) { this._mousePressed = false; this._onRelease(Graphics.pageToCanvasX(e.pageX), Graphics.pageToCanvasY(e.pageY)); } },
  };
  T.clear();
  // Как у движка: обработчики привязаны при запуске, раньше обёрток
  for (const [type, fn] of [['touchstart', '_onTouchStart'], ['touchmove', '_onTouchMove'], ['touchend', '_onTouchEnd'], ['touchcancel', '_onTouchCancel'], ['mousedown', '_onMouseDown'], ['mouseup', '_onMouseUp']]) document.addEventListener(type, T[fn].bind(T), { passive: false });

  // ------------------------------------------------------------ окна
  const vars = window.__vars = { 1: 3 };
  class Window_Selectable {
    constructor(x, y, w, h) { Object.assign(this, { x, y, width: w, height: h, padding: PAD, openness: 255, active: false, visible: true, parent: null, _index: -1, _touching: false, _doubleTouch: false, _stayCount: 0, _opening: false, _closing: false, _handlers: {} }); }
    get worldTransform() { return { tx: this.x, ty: this.y, applyInverse: (p) => ({ x: p.x - this.x, y: p.y - this.y }) }; }
    isOpen() { return this.openness >= 255; } open() { this._opening = true; this._closing = false; } close() { this._closing = true; this._opening = false; }
    activate() { this.active = true; } deactivate() { this.active = false; } index() { return this._index; } select(i) { this._index = i; this._stayCount = 0; }
    itemHeight() { return ROW; } maxItems() { return 0; } isOpenAndActive() { return this.isOpen() && this.active; } isCursorMovable() { return this.isOpenAndActive() && this.maxItems() > 0; }
    convertEscapeCharacters(t) { return String(t).replace(/\\/g, '\x1b').replace(/\x1b\x1b/g, '\\').replace(/\x1bV\[(\d+)\]/gi, (m, n) => vars[n]); }
    canvasToLocalX(x) { return x - this.x; } canvasToLocalY(y) { return y - this.y; }
    hitTest(x, y) { const cx = x - PAD, cy = y - PAD; if (cx < 0 || cy < 0 || cx >= this.width - PAD * 2 || cy >= this.height - PAD * 2) return -1; const i = Math.floor(cy / this.itemHeight()); return i < this.maxItems() ? i : -1; }
    isTouchedInsideFrame() { const x = this.canvasToLocalX(T.x), y = this.canvasToLocalY(T.y); return x >= 0 && y >= 0 && x < this.width && y < this.height; }
    isOkEnabled() { return true; } isCancelEnabled() { return false; } isCurrentItemEnabled() { return true; }
    processOk() { if (this.isCurrentItemEnabled()) { SoundManager.playOk(); Input.update(); T.update(); this.deactivate(); this.callOkHandler(); } else SoundManager.playBuzzer(); }
    processCancel() { Input.update(); T.update(); this.deactivate(); this.callCancelHandler(); }
    processHandling() { if (!this.isOpenAndActive()) return; if (Input.isTriggered('down')) this.select((this._index + 1) % this.maxItems()); if (Input.isTriggered('up')) this.select((this._index + this.maxItems() - 1) % this.maxItems()); if (this.isOkEnabled() && Input.isTriggered('ok')) this.processOk(); else if (this.isCancelEnabled() && Input.isTriggered('cancel')) this.processCancel(); }
    update() { if (this._opening && (this.openness = Math.min(255, this.openness + 32)) === 255) this._opening = false; if (this._closing && (this.openness = Math.max(0, this.openness - 32)) === 0) this._closing = false; this.processHandling(); this.processTouch(); this._stayCount++; }
    drawText() {}
  }
  // У MZ нет своих processTouch/onTouch MV и наоборот — кладём только родные движку
  Object.assign(Window_Selectable.prototype, mz ? {
    processTouch() { if (!this.isOpenAndActive()) return; if (T.isTriggered()) this.onTouchSelect(true); if (T.isClicked()) this.onTouchOk(); else if (T.isCancelled() && this.isCancelEnabled()) this.processCancel(); },
    hitIndex() { const p = this.worldTransform.applyInverse({ x: T.x, y: T.y }); return this.hitTest(p.x, p.y); },
    onTouchSelect(trigger) { this._doubleTouch = false; if (!this.isCursorMovable()) return; const last = this.index(), hit = this.hitIndex(); if (hit >= 0) { if (hit === this.index()) this._doubleTouch = true; this.select(hit); } if (trigger && this.index() !== last) SoundManager.playCursor(); },
    onTouchOk() { if (this.isTouchOkEnabled() && this.hitIndex() >= 0) this.processOk(); },
    isTouchOkEnabled() { return this.isOkEnabled() && this._doubleTouch; },
  } : {
    processTouch() {
      if (!this.isOpenAndActive()) { this._touching = false; return; }
      if (T.isTriggered() && this.isTouchedInsideFrame()) { this._touching = true; this.onTouch(true); } else if (T.isCancelled() && this.isCancelEnabled()) this.processCancel();
      if (this._touching) { if (T.isPressed()) this.onTouch(false); else this._touching = false; }
    },
    onTouch(triggered) { const last = this.index(), hit = this.hitTest(this.canvasToLocalX(T.x), this.canvasToLocalY(T.y)); if (hit >= 0) { if (hit === this.index()) { if (triggered && this.isTouchOkEnabled()) this.processOk(); } else if (this.isCursorMovable()) this.select(hit); } if (this.index() !== last) SoundManager.playCursor(); },
    isTouchOkEnabled() { return this.isOkEnabled(); },
  });
  if (mz) T.isClicked = function () { return this._clicked; };
  class Window_Command extends Window_Selectable {
    makeCommandList() {} refresh() { this._list = []; this.makeCommandList(); } addCommand(name, enabled = true) { this._list.push({ name, enabled }); }
    maxItems() { return this._list ? this._list.length : 0; } commandName(i) { return this._list[i].name; } isCommandEnabled(i) { return this._list[i].enabled; } isCurrentItemEnabled() { return this.isCommandEnabled(this.index()); }
  }
  class Window_ChoiceList extends Window_Command {
    constructor(message) { super(0, 0, 0, 0); this._messageWindow = message; this.openness = 0; }
    start() { this.updatePlacement(); this.refresh(); this.select($gameMessage.choiceDefaultType()); this.open(); this.activate(); }
    updatePlacement() { const n = $gameMessage.choices().length; this.width = 300; this.height = Math.min(n, 8) * ROW + PAD * 2; this.x = side === 'left' ? 0 : W - this.width; this.y = this._messageWindow.y - this.height; }
    makeCommandList() { $gameMessage.choices().forEach((c, i) => this.addCommand(c, !($gameMessage._off || []).includes(i))); }
    isCancelEnabled() { return $gameMessage.choiceCancelType() !== -1; }
    callOkHandler() { $gameMessage.onChoice(this.index()); this._messageWindow.terminateMessage(); this.close(); }
    callCancelHandler() { $gameMessage.onChoice($gameMessage.choiceCancelType()); this._messageWindow.terminateMessage(); this.close(); }
  }
  Object.assign(window, { Window_Selectable, Window_Command, Window_ChoiceList });

  // ------------------------------------------------------------ сообщение и сцена
  window.$gameMessage = {
    clear() { this._text = ''; this._choices = []; this._cancel = -1; this._off = []; }, _text: '', _choices: [], _cancel: -1,
    isBusy() { return !!this._text || this.isChoice(); }, hasText() { return !!this._text; }, allText() { return this._text; }, isChoice() { return this._choices.length > 0; }, isNumberInput: () => false, isItemChoice: () => false,
    choices() { return this._choices; }, choiceDefaultType: () => 0, choiceCancelType() { return this._cancel; }, onChoice(n) { log.answers.push(n); },
  };
  const queue = [];
  const message = { x: 0, y: H - 180, width: W, height: 180, openness: 255, visible: true, pause: true, terminateMessage() { $gameMessage.clear(); } };
  const choice = message._choiceWindow = new Window_ChoiceList(message);
  const layer = { children: [choice], visible: true };
  choice.parent = layer;
  class Scene { constructor() { this._windowLayer = layer; layer.parent = this; this._messageWindow = message; }
    update() {
      if (window.__logOpen) return;
      for (const w of [...layer.children]) w.update();
      if (choice.active) return;
      if ($gameMessage.isChoice()) { choice.start(); return; }
      // Реплика ждёт «дальше»: OK или касание
      if ($gameMessage._text) { if (Input.isRepeated('ok') || T.isRepeated()) { log.reads++; $gameMessage.clear(); } return; }
      const next = queue.shift();
      if (next) Object.assign($gameMessage, { _text: next.text || 'Which way?', _choices: next.list || [], _cancel: next.cancel === undefined ? -1 : next.cancel, _off: next.off || [] });
    } }
  window.SceneManager = { _scene: new Scene(), updateScene() { this._scene.update(); } };
  // Вопросы и реплики по очереди: { list, cancel, off } или { text }
  window.__ask = (...items) => { queue.push(...items); };
  window.__choice = choice;
  // Журнал реплик самой игры поверх вопроса. scene — свой экран, а окна возвращаются в новую сцену карты (DarkPlasma_TextLog); без него —
  // та же сцена, окно ответов только выключено (YEP_X_MessageBacklog). start() второй раз не зовёт ни тот, ни другой
  window.__journal = (on, scene) => {
    window.__logOpen = on;
    if (scene) window.SceneManager._scene = on ? { _windowLayer: { children: [] }, update() {} } : new Scene();
    if (on) choice.deactivate(); else choice.activate();
  };
  window.__newScene = () => { queue.length = 0; $gameMessage.clear(); layer.children = []; window.SceneManager._scene = new Scene(); };
  // Середина строки на странице
  window.__row = (i) => { const r = rect(), k = r.width / W; return [r.left + (choice.x + choice.width / 2) * k, r.top + (choice.y + PAD + ROW * (i + 0.5)) * k]; };
  const loop = () => {
    Graphics.frameCount++;
    Input.update(); T.update(); window.SceneManager.updateScene();
    g.clearRect(0, 0, W, H);
    for (const w of [message, ...layer.children]) {
      if (w.openness < 255 || !w.width || (w === message && !$gameMessage.isBusy())) continue;
      g.fillStyle = 'rgba(12,22,64,.85)'; g.fillRect(w.x, w.y, w.width, w.height); g.fillStyle = '#fff'; g.font = '26px sans-serif';
      if (w === message) g.fillText($gameMessage._text, 18, w.y + 48);
      else for (let i = 0; i < w.maxItems(); i++) { if (i === w.index()) { g.fillStyle = 'rgba(200,220,255,.3)'; g.fillRect(w.x + PAD, w.y + PAD + i * ROW, w.width - PAD * 2, ROW); } g.fillStyle = '#fff'; g.fillText(w.commandName(i), w.x + PAD + 6, w.y + PAD + i * ROW + 26); }
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
