// Рамка Live2D (rig.js + live2d.js) без браузера: окно, PIXI и проигрыватели обоих видов — поддельные, в vm, часы — свои. Здесь то,
// чего не увидеть на настоящих играх: модель, не загрузившаяся за срок, не создаётся позже и не остаётся в памяти; дыхание модели pl2d
// не копится от кадра к кадру. Настоящих проигрывателей Live2D в тестах нет
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RIG = fs.readFileSync(path.join(__dirname, 'rig.js'), 'utf8');
const L2D = fs.readFileSync(path.join(__dirname, 'live2d.js'), 'utf8');
const LOAD_MS = 30000; // live2d.js: срок загрузки модели
const FROM = 'https://lib.test';
const flush = () => new Promise((ok) => setImmediate(ok));

// Рамка в vm. install(win, src) — «скрипт» проигрывателя: ставит поддельные PIXI, ядро, сборку
function frame(install) {
  let now = 0;
  let seq = 0;
  const timers = new Map();
  const later = (fn, ms) => { const id = ++seq; timers.set(id, { at: now + Math.max(0, Number(ms) || 0), fn }); return id; };
  // Часы вперёд на ms: срабатывают все таймеры до этой отметки, и поставленные по дороге тоже
  async function advance(ms) {
    const end = now + ms;
    for (;;) {
      await flush();
      const next = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      timers.delete(next[0]);
      now = next[1].at;
      next[1].fn();
    }
    now = end;
    await flush();
  }
  const posted = [];
  const handlers = [];
  const parent = { postMessage: (m) => posted.push(m) };
  const win = {
    parent,
    location: { search: `?from=${encodeURIComponent(FROM)}`, href: 'https://games.test/rig/live2d.html', origin: 'https://games.test' },
    addEventListener: (type, fn) => { if (type === 'message') handlers.push(fn); },
    matchMedia: () => ({ matches: false }),
    devicePixelRatio: 1, innerWidth: 800, innerHeight: 600,
    setTimeout: later, clearTimeout: (id) => timers.delete(id), performance: { now: () => now },
    URL, URLSearchParams, encodeURIComponent, decodeURIComponent,
  };
  win.window = win;
  win.document = {
    createElement: () => ({}),
    body: { appendChild() {} },
    head: { appendChild: (s) => later(() => { install(win, s.src); s.onload(); }, 0) },
  };
  vm.createContext(win);
  vm.runInContext(RIG, win);
  vm.runInContext(L2D, win);
  const send = (data) => handlers.forEach((h) => h({ source: parent, origin: FROM, data }));
  // Ответы рамки — объекты из vm (другие прототипы): сравниваем их копии
  const fails = () => JSON.parse(JSON.stringify(posted.filter((m) => m.t === 'fail')));
  return { win, posted, send, advance, timers, fails };
}

// Поддельный PIXI: приложение без WebGL, загрузчик, у которого ответ задаёт тест
function fakePixi(win, loads) {
  const point = () => ({ set() {} });
  class Loader {
    constructor() { this.items = []; this.resets = 0; loads.loaders.push(this); }
    pre() {}
    add(name, url) { this.items.push([name, url]); }
    load(cb) { win.setTimeout(() => cb(this, { [this.items[0][0]]: { live2dData: loads.data } }), loads.delay || 0); }
    reset() { this.resets++; }
  }
  class Application {
    constructor() {
      this.view = { width: 800, height: 600, addEventListener() {} };
      this.renderer = { gl: { getParameter: () => 16384 }, resize() {}, screen: { width: 800, height: 600 } };
      this.stage = { addChild() {}, removeChild() {} };
      this.ticker = { add() {} };
    }
  }
  win.PIXI = { VERSION: '5.3.12', Loader, Application, point };
  win.Live2DCubismCore = { Version: { csmGetLatestMocVersion: () => 5 }, Memory: { initializeAmountOfMemory() {} } };
}

// Модель pl2d (PIXI.Live2D плагина). update — как у версии плагина, которая НЕ возвращает параметры к значениям движений в начале
// кадра: всё, что прибавили за кадр, остаётся. inside — параметры, какими их видит ядро в этом кадре
function pl2dRuntime(loads, made) {
  return (win, src) => {
    if (/pixi\.js$/.test(src)) { fakePixi(win, loads); return; }
    win.PIXI.Live2D = class {
      constructor(data) {
        made.push(this);
        this.data = data;
        this.model = { canvasinfo: { CanvasWidth: 100, CanvasHeight: 200 }, parameters: { ids: ['ParamAngleX', 'ParamBreath', 'ParamEyeLOpen'], values: [0, 0, 1] } };
        this.animation = { tracks: [], motions: [], setAutoEyeBlink() {}, setTimeScale() {}, clearAnimation() {} };
        this.direction = { setExpression() {}, clearExpression() {} };
        this.pivot = win.PIXI.point(); this.scale = win.PIXI.point(); this.position = win.PIXI.point();
        this.visible = true;
        this.inside = [];
      }
      applyDirection() {}
      update() {
        this.applyDirection(0.25);
        this.inside.push([...this.model.parameters.values]);
      }
      destroy() { this.destroyed = true; }
    };
  };
}
const PL2D = { driver: 'pl2d', scripts: ['js/libs/pixi.js', 'js/plugins/PictureLive2D.js'], plugin: 'PictureLive2D' };
const PLD = { driver: 'pld', scripts: ['js/libs/pixi.js', 'js/plugins/cubism4ForMZ.js'] };
const init = (runtime) => ({ t: 'init', mode: 'view', base: '/g/key/game/', runtime, sets: [{ model: 'live2d/a/a.model3.json', moc: 5 }], anim: 'idle', loop: true });

test('рамка Live2D, pl2d: файлы модели не догрузились за срок — «files», а модель потом не создаётся, загрузчик и листы отпущены', async () => {
  const loads = { loaders: [], data: { loading: 1, Textures: [{ destroy() { this.gone = true; } }] } };
  const made = [];
  const f = frame(pl2dRuntime(loads, made));
  f.send(init(PL2D));
  await f.advance(0);
  assert.ok(f.posted.some((m) => m.t === 'ready'), 'проигрыватель встал');
  await f.advance(LOAD_MS);
  assert.deepStrictEqual(f.fails(), [{ t: 'fail', why: 'files' }]);
  assert.strictEqual(loads.loaders[0].resets, 1, 'загрузчик сброшен');
  assert.ok(loads.data.Textures[0].gone, 'пришедший лист текстуры освобождён');
  // Файлы пришли после срока: модель уже никто не ждёт — её не создают, опрос не идёт
  loads.data.loading = 0;
  await f.advance(5000);
  assert.strictEqual(made.length, 0);
  assert.strictEqual(f.timers.size, 0, 'ожидание файлов остановлено');
});

test('рамка Live2D, pl2d: загрузчик ответил после срока — модели нет, листы из этого ответа отпущены', async () => {
  const loads = { loaders: [], delay: LOAD_MS + 1000, data: { loading: 0, Textures: [{ destroy() { this.gone = true; } }] } };
  const made = [];
  const f = frame(pl2dRuntime(loads, made));
  f.send(init(PL2D));
  await f.advance(LOAD_MS);
  assert.deepStrictEqual(f.fails(), [{ t: 'fail', why: 'files' }]);
  await f.advance(2000);
  assert.strictEqual(made.length, 0);
  assert.ok(loads.data.Textures[0].gone, 'лист из позднего ответа освобождён');
});

test('рамка Live2D, pld: модель пришла после срока — закрыта (с заглушкой масок), а не брошена', async () => {
  let late = null;
  const loads = { loaders: [], data: null };
  const f = frame((win, src) => {
    if (/pixi\.js$/.test(src)) { fakePixi(win, loads); return; }
    win.PIXI.live2d = {
      Live2DModel: { from: () => new Promise((ok) => { late = ok; }) },
      Cubism4ModelSettings: class { constructor(json) { this.json = json; } },
      MotionPriority: { FORCE: 3 },
    };
  });
  f.win.fetch = async () => ({ ok: true, json: async () => ({ Version: 3, FileReferences: {} }) });
  f.send(init(PLD));
  await f.advance(0);
  assert.ok(f.posted.some((m) => m.t === 'ready'));
  await f.advance(LOAD_MS);
  assert.deepStrictEqual(f.fails(), [{ t: 'fail', why: 'files' }]);
  const model = { internalModel: { renderer: {}, originalWidth: 100, originalHeight: 200 }, destroy() { this.destroyed = true; } };
  late(model);
  await f.advance(0);
  assert.ok(model.destroyed, 'поздняя модель закрыта');
  assert.ok(model.internalModel.renderer._clippingManager, 'заглушка масок стоит до закрытия: без неё сборка падает при закрытии модели без масок');
});

test('рамка Live2D, pl2d: дыхание идёт в кадре и снимается после него — не копится, даже если плагин не возвращает параметры', async () => {
  const loads = { loaders: [], data: { loading: 0, Textures: [] } };
  const made = [];
  const f = frame(pl2dRuntime(loads, made));
  f.send(init(PL2D));
  await f.advance(0);
  assert.strictEqual(made.length, 1, 'модель открыта');
  assert.deepStrictEqual(f.fails(), []);
  const m = made[0];
  for (let i = 0; i < 40; i++) m.update();
  assert.deepStrictEqual(m.model.parameters.values, [0, 0, 1], 'после кадра — значения движений, без прибавки');
  const breath = m.inside.map((v) => v[1]);
  assert.ok(breath.every((v) => v >= 0 && v <= 0.5), `дыхание в пределах размаха: ${breath.join(' ')}`);
  assert.ok(Math.max(...breath) - Math.min(...breath) > 0.1, 'дыхание движется');
  assert.ok(m.inside.every((v) => v[2] === 1), 'чужие параметры не тронуты');
});
