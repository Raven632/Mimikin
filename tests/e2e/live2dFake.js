// Поддельный проигрыватель Live2D (вид pld — сборка pixi-live2d-display) для тестов рамки api/src/rig/live2d.js. Это не Live2D и не
// pixi: наш короткий код, который повторяет только то, чем пользуется рамка, — ядро с версией moc, PIXI.live2d.Live2DModel.from(настройки),
// motionManager (loadMotion, setIsLoop, isFinished, motionFinish), expression, update(dt), anchor. Рисует прямоугольник цвета движения
// на обычном холсте (снимок обложки получается непустым) и рассказывает тестам, что играет: window.__rig.state() в рамке.
// PIXI — тот же поддельный, что у Spine (spineFake.js), с тикером и пределом текстуры. Настоящие проигрыватели игр проверяются на играх
export { FAKE_PIXI } from './spineFake.js';

// Ядро: только версия moc, которую оно читает (рамка сверяет её с моделью), и память
export const FAKE_CORE = `window.Live2DCubismCore = { Version: { csmGetLatestMocVersion: function () { return 5; } }, Memory: { initializeAmountOfMemory: function () {} } };`;

export const FAKE_L2D = `(function () {
  if (!window.Live2DCubismCore) throw new Error('core first');
  var PIXI = window.PIXI, rig = window.__rig;
  rig.textures = [];
  // У поддельного PIXI нет тикера и WebGL: тикер — на кадрах браузера, предел текстуры — как у настольной видеокарты
  var Base = PIXI.Application;
  PIXI.Application = class extends Base {
    constructor(o) {
      super(o);
      var app = this;
      this.renderer.gl = { MAX_TEXTURE_SIZE: 3379, getParameter: function () { return 16384; } };
      this.ticker = { add: function (fn) { var loop = function () { if (!app.dead) { fn(); requestAnimationFrame(loop); } }; requestAnimationFrame(loop); } };
    }
  };
  var COLORS = { go: '#c8a04a', walk: '#4a8ac8', idle: '#c84a4a' };
  var nameOf = function (file) { return String(file || '').replace(/^.*\\//, '').replace(/\\.motion3\\.json$/, ''); };
  function Anchor() { this.x = 0; this.y = 0; }
  Anchor.prototype.set = function (x, y) { this.x = x; this.y = y === undefined ? x : y; };
  class Cubism4ModelSettings { constructor(json) { this.json = json; this.url = json.url; } resolveURL(p) { return p; } }
  class Live2DModel extends PIXI.Container {
    static from(settings) {
      var refs = settings.json.FileReferences || {};
      var urls = (refs.Textures || []).map(function (p) { return settings.resolveURL(p); });
      rig.textures.push.apply(rig.textures, urls);
      return Promise.all(urls.map(function (u) { return fetch(u).then(function (r) { if (!r.ok) throw new Error('texture'); }); }))
        .then(function () { return new Live2DModel(settings); });
    }
    constructor(settings) {
      super();
      var me = this, motions = settings.json.FileReferences.Motions || {}, heard = [];
      this.anchor = new Anchor();
      this.time = 0;
      this.exp = -1;
      this.cur = null;
      this.loaded = {};
      this.internalModel = {
        originalWidth: 200, originalHeight: 400, renderer: { _clippingManager: {} },
        motionManager: {
          loadMotion: function (g, i) {
            var mo = motions[g] && motions[g][i];
            if (!mo) return Promise.resolve(undefined);
            var m = { name: nameOf(mo.File), loop: false, setIsLoop: function (v) { this.loop = v; } };
            me.loaded[g + ':' + i] = m;
            return Promise.resolve(m);
          },
          // Движение без повтора кончается через 0,3 с своего времени — тогда motionFinish, как у сборки
          isFinished: function () { return !me.cur; },
          stopAllMotions: function () { me.cur = null; },
          on: function (e, f) { if (e === 'motionFinish') heard.push(f); },
          off: function (e, f) { var k = heard.indexOf(f); if (k >= 0) heard.splice(k, 1); },
          expressionManager: { resetExpression: function () { me.exp = -1; } },
        },
      };
      this.finish = function () { me.cur = null; heard.slice().forEach(function (f) { f(); }); };
    }
    motion(g, i) { this.cur = this.loaded[g + ':' + i] || null; this.started = this.time; this.exp = -1; return Promise.resolve(!!this.cur); }
    expression(i) { this.exp = i; return Promise.resolve(true); }
    update(dt) {
      this.time += dt;
      if (this.cur && !this.cur.loop && this.time - this.started > 300) this.finish();
    }
    draw(g, r) {
      var w = 200 * this.scale.x, h = 400 * this.scale.y;
      g.globalAlpha = this.alpha;
      g.fillStyle = COLORS[this.cur ? this.cur.name : ''] || '#888888';
      g.fillRect((this.x - this.anchor.x * w) * r, (this.y - this.anchor.y * h) * r, w * r, h * r);
      g.globalAlpha = 1;
    }
    destroy() { this.destroyed = true; }
  }
  PIXI.live2d = { Live2DModel: Live2DModel, Cubism4ModelSettings: Cubism4ModelSettings, MotionPriority: { FORCE: 3 }, config: { logLevel: 0, LOG_LEVEL_ERROR: 1 } };
  // Что играет сейчас: модели на сцене рамки по порядку
  rig.state = function () {
    return (rig.app ? rig.app.stage.children : []).map(function (m) {
      return { motion: m.cur ? m.cur.name : '', loop: !!(m.cur && m.cur.loop), exp: m.exp, x: Math.round(m.x), y: Math.round(m.y), k: Math.round(m.scale.x * 1000) / 1000,
        anchor: m.anchor.x, alpha: m.alpha, visible: m.visible, time: Math.round(m.time) };
    });
  };
})();
`;

export const MODEL = JSON.stringify({ Version: 3, FileReferences: { Moc: 'm.moc3', Textures: ['m.2048/texture_00.png'],
  Motions: { Idle: [{ File: 'motions/go.motion3.json' }, { File: 'motions/walk.motion3.json' }] }, Expressions: [{ Name: 'smile', File: 'smile.exp3.json' }] } });
