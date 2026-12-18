// Поддельный «рантайм» для тестов рамки проигрывателя Spine (api/src/rig/spine.js). Это не Spine и не pixi: наш короткий код, который
// повторяет только то, чем пользуется рамка, — PIXI.Application, загрузчик с metadata.spineAtlasFile и PIXI.spine.Spine с state и
// skeleton. Рисует прямоугольник цвета анимации на обычном холсте (снимок обложки получается непустым) и рассказывает тестам,
// что играет: window.__rig.state() в рамке. Настоящий рантайм игры проверяется руками на играх (frontend spineFrame.js)
export const FAKE_PIXI = `(function () {
  var rig = window.__rig = { apps: 0, loads: [], disposed: 0, app: null };
  function Point() { this.x = 0; this.y = 0; }
  Point.prototype.set = function (x, y) { this.x = x; this.y = y === undefined ? x : y; };
  class Container {
    constructor() { this.children = []; this.parent = null; this.position = new Point(); this.scale = new Point(); this.scale.set(1); this.alpha = 1; this.visible = true; }
    get x() { return this.position.x; } set x(v) { this.position.x = v; }
    get y() { return this.position.y; } set y(v) { this.position.y = v; }
    addChild(c) { this.children.push(c); c.parent = this; return c; }
    removeChild(c) { this.children = this.children.filter(function (x) { return x !== c; }); c.parent = null; return c; }
    destroy() { this.destroyed = true; }
  }
  class Application {
    constructor(o) {
      rig.apps++;
      rig.app = this;
      var app = this, res = o.resolution || 1;
      this.view = document.createElement('canvas');
      this.stage = new Container();
      this.renderer = {
        resolution: res, screen: { width: 0, height: 0 },
        resize: function (w, h) { this.screen = { width: w, height: h }; app.view.width = w * res; app.view.height = h * res; app.view.style.width = w + 'px'; app.view.style.height = h + 'px'; },
        render: function () { app.draw(); },
      };
      this.renderer.resize(o.width, o.height);
      var tick = function () { if (!app.dead) { app.draw(); requestAnimationFrame(tick); } };
      requestAnimationFrame(tick);
    }
    draw() {
      var g = this.view.getContext('2d'), r = this.renderer.resolution;
      g.clearRect(0, 0, this.view.width, this.view.height);
      this.stage.children.forEach(function (s) { if (s.visible && s.draw) s.draw(g, r); });
    }
    destroy() { this.dead = true; }
  }
  class Loader {
    constructor() { this.items = []; }
    add(name, url, opts) { this.items.push({ name: name, url: url, atlas: opts && opts.metadata && opts.metadata.spineAtlasFile }); return this; }
    load(cb) {
      var self = this, res = {};
      Promise.all(this.items.map(function (it) {
        rig.loads.push(it.url, it.atlas);
        return Promise.all([fetch(it.url), fetch(it.atlas)]).then(function (r) {
          if (!r[0].ok || !r[1].ok) { res[it.name] = { error: new Error('404') }; return null; }
          return r[0].json().then(function (json) {
            res[it.name] = { spineData: window.PIXI.spine.dataOf(json), spineAtlas: { dispose: function () { rig.disposed++; } } };
          });
        });
      })).then(function () { cb(self, res); }, function () { cb(self, res); });
    }
    reset() {}
  }
  window.PIXI = { VERSION: '0.0.0-fake', Application: Application, Loader: Loader, Container: Container, utils: { skipHello: function () {} } };
})();
`;

export const FAKE_SPINE = `(function () {
  var PIXI = window.PIXI, rig = window.__rig;
  var COLORS = { idle: '#c8a04a', walk: '#4a8ac8', go: '#c84a4a' };
  class Skin { constructor(name) { this.name = name; this.parts = []; } addSkin(s) { this.parts.push(s.name); } }
  function dataOf(json) {
    var animations = Object.keys(json.animations || {}).map(function (name) { return { name: name, duration: 1 }; });
    var skins = ['default'].concat(Object.keys(json.skins || {})).map(function (n) { return new Skin(n); });
    return { version: json.skeleton.spine, animations: animations, skins: skins,
      findAnimation: function (n) { return animations.find(function (a) { return a.name === n; }) || null; },
      findSkin: function (n) { return skins.find(function (s) { return s.name === n; }) || null; } };
  }
  class Spine extends PIXI.Container {
    constructor(d) {
      super();
      var me = this;
      this.autoUpdate = true;
      this.skeleton = { data: d, setToSetupPose: function () {}, setSkin: function (s) { me.skin = s.parts ? s.parts.join('+') : s.name; },
        setSkinByName: function (n) { me.skin = n; }, setSlotsToSetupPose: function () {} };
      var entry = function (name, loop) { return { animation: d.findAnimation(name), loop: loop, timeScale: 1 }; };
      this.state = { timeScale: 1, tracks: [], queue: [],
        setAnimation: function (t, n, loop) { var e = entry(n, loop); this.tracks[t] = e; this.queue = []; return e; },
        addAnimation: function (t, n, loop) { var e = entry(n, loop); if (this.tracks[t]) this.queue.push(e); else this.tracks[t] = e; return e; },
        clearTracks: function () { this.tracks = []; this.queue = []; } };
    }
    update() {}
    getLocalBounds() { return { x: -50, y: -100, width: 100, height: 100 }; }
    draw(g, r) {
      var cur = this.state.tracks[0];
      g.globalAlpha = this.alpha;
      g.fillStyle = COLORS[cur && cur.animation ? cur.animation.name : ''] || '#888888';
      g.fillRect((this.x - 50 * this.scale.x) * r, (this.y - 100 * this.scale.y) * r, 100 * this.scale.x * r, 100 * this.scale.y * r);
      g.globalAlpha = 1;
    }
  }
  PIXI.spine = { Spine: Spine, Skin: Skin, dataOf: dataOf };
  // Что играет сейчас: слои на сцене рамки по порядку
  rig.state = function () {
    return (rig.app ? rig.app.stage.children : []).map(function (s) {
      var cur = s.state.tracks[0];
      return { anim: cur && cur.animation ? cur.animation.name : '', queue: s.state.queue.map(function (e) { return e.animation && e.animation.name; }),
        ts: s.state.timeScale, alpha: s.alpha, visible: s.visible, skin: s.skin || '', x: Math.round(s.x), y: Math.round(s.y), k: Math.round(s.scale.x * 100) / 100 };
    });
  };
})();
`;

export const SKELETON = JSON.stringify({ skeleton: { spine: '3.8.87' }, skins: { red: {}, hat: {} }, animations: { idle: {}, walk: {}, go: {} } });
export const ATLAS = '\na.png\nsize: 64,64\nformat: RGBA8888\n';
