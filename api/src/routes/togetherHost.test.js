// «Играть вместе», сторона хозяина (public/together-host.js): правила нажатий гостя, сверка «что зажато», темп кадров и выбор
// частоты захвата. Без браузера: настоящий файл в vm с движком и WebRTC в миниатюре (внутренности он отдаёт, если тест
// заранее положил window.__rpgTogetherTest). Картинка и сеть по-настоящему — в tests/e2e/specs/together*.spec.js
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const CODE = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'together-host.js'), 'utf8');
const tick = () => new Promise((r) => setImmediate(r));

// Страница игры: движок MV в миниатюре (кнопки, касания, кадр), холст с записью captureStream, WebRTC без сети
function page({ ua = 'Mozilla/5.0 (X11; Linux x86_64)', gl = false, hook = true, requestFrame = true, render = true, engine = 'mv' } = {}) {
  let clock = 5000;
  const log = { replaced: [], captures: [], frames: 0, stopped: 0, touches: [], channels: [], tunes: [], posts: [], sent: [], configs: [], on: {} };
  const track = () => ({ kind: 'video', stop() { log.stopped++; }, ...(requestFrame ? { requestFrame() { log.frames++; } } : {}) });
  const canvas = {
    width: 816, height: 624,
    captureStream(n) { log.captures.push(n); return { getVideoTracks: () => [track()] }; },
    getContext(kind) { return kind === '2d' && !gl ? {} : null; },
  };
  class Scene_Map {}
  const win = {
    parent: { postMessage(m) { log.posts.push(m); } }, location: { search: '', ancestorOrigins: ['http://lib'] }, navigator: { userAgent: ua, platform: 'Linux', maxTouchPoints: 0 },
    performance: { now: () => clock },
    setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, requestAnimationFrame: () => 1, getComputedStyle: () => ({ display: 'block' }),
    KeyboardEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    MediaStream: class {},
    HTMLMediaElement: { prototype: { play() {} } },
    Input: { keyMapper: { 13: 'ok', 27: 'escape', 37: 'left', 39: 'right' }, _currentState: {} },
    TouchInput: { _screenPressed: false, _onTrigger(x, y) { log.touches.push(['down', x, y]); }, _onMove(x, y) { log.touches.push(['move', x, y]); }, _onRelease(x, y) { log.touches.push(['up', x, y]); } },
    Scene_Map,
    $gameMessage: { isBusy: () => false },
    SceneManager: { _scene: new Scene_Map(), updateInputData() {} },
    RTCPeerConnection: class {
      addTrack() { return { replaceTrack: async (t) => { log.replaced.push(t); }, getParameters: () => ({ encodings: [{}] }), setParameters: async (p) => { log.tunes.push(p.encodings[0].maxFramerate); } }; }
      createDataChannel(label, opts) { log.channels.push([label, opts]); return { readyState: 'open', send(x) { log.sent.push(JSON.parse(x)); } }; }
      async createOffer() { return { type: 'offer', sdp: '' }; }
      async setLocalDescription() { this.localDescription = { type: 'offer', sdp: '' }; }
      close() {}
      // Для «почему не подключился»: состояние и статистика задаёт тест (stats: null — пары кандидатов нет)
      get connectionState() { return win.__pcState || 'connecting'; }
      async getStats() { return win.__pcStats || new Map(); }
      getConfiguration() { return { iceServers: [], bundlePolicy: 'max-bundle' }; }
      setConfiguration(c) { log.configs.push(c); }
    },
    document: { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], dispatchEvent() {}, hidden: false },
    addEventListener(type, f) { (log.on[type] = log.on[type] || []).push(f); },
    __rpgTogetherTest: {},
  };
  // render как в rpg_core.js: пропуск при _skipCount > 0, _rendered — «нарисовано»; stage не нужен тесту — без него (null) не рисует
  const mvRender = function (stage) {
    if (this._skipCount > 0) { this._skipCount--; this._rendered = false; } else this._rendered = true;
  };
  if (engine === 'mz') win.Graphics = { _canvas: canvas, width: 816, height: 624, _app: { render() {} } };   // MZ: Graphics.render нет
  else if (engine === 'mv-old') win.Graphics = { _canvas: canvas, width: 816, height: 624, render() {} };   // без _rendered
  else if (hook) win.Graphics = { _canvas: canvas, width: 816, height: 624, _skipCount: 0, render: mvRender };
  else win.Graphics = { _canvas: canvas, width: 816, height: 624 };
  if (!render && win.Graphics) delete win.Graphics.render;
  win.window = win;
  const ctx = vm.createContext(win);
  vm.runInContext(CODE, ctx);
  const api = win.__rpgTogetherTest.api;
  const host = {
    log, api, win, canvas,
    advance: (ms, frames = 0) => { clock += ms; for (let i = 0; i < frames; i++) win.SceneManager.updateInputData(); },
    take: (m) => win.__rpgTogether.take({ type: 'rpg:tg', ...m }),
    join: async (id = 'g1', same = false) => { host.take({ what: 'peer', peer: id, same }); await tick(); await tick(); return api.peers.get(id); },
    input: (p, m, reliable) => api.onInput(p, JSON.stringify(m), reliable),
    state: () => win.Input._currentState,
  };
  host.take({ what: 'config', ice: [], fps60: true });
  return host;
}
const rules = (h, m) => h.take({ what: 'rules', mode: 'together', holder: 'host', guestMenu: false, ...m });

test('хозяин: сообщение с номером не больше уже принятого отбрасывается (быстрый канал), надёжный не отбрасывается, но продвигает номер', async () => {
  const h = page();
  const p = await h.join();
  h.input(p, { k: 39, d: 1, n: 5 });
  assert.ok(p.held.has(39));
  h.advance(100, 4);
  h.input(p, { k: 39, d: 0, n: 4 });      // опоздавшее «отпустил» — старее принятого
  assert.ok(p.held.has(39), 'старое отпускание не должно сработать');
  h.input(p, { k: 39, d: 0, n: 5 });      // тот же номер — тоже
  assert.ok(p.held.has(39));
  h.input(p, { k: 39, d: 0, n: 6 });
  assert.ok(!p.held.has(39));
  // Надёжный канал: «нажал палец» с номером ниже принятого всё равно доходит, а следующее быстрое старое — нет
  h.input(p, { t: 'down', x: 0.5, y: 0.5, n: 3 }, true);
  assert.ok(p.touch, 'касание по надёжному каналу не отбрасываем');
  h.input(p, { t: 'down', x: 0.5, y: 0.5, n: 20 }, true);
  assert.strictEqual(p.seq, 20);
  h.input(p, { t: 'move', x: 0.9, y: 0.9, n: 19 });
  assert.deepStrictEqual(h.log.touches.filter((t) => t[0] === 'move'), [], 'быстрое сообщение старше надёжного отброшено');
});

test('хозяин: сверка «что зажато» нажимает потерянное и отпускает лишнее', async () => {
  const h = page();
  const p = await h.join();
  h.input(p, { held: [39], touching: false, n: 1 });
  assert.ok(p.held.has(39), 'потерянное нажатие нажато сверкой');
  assert.strictEqual(h.state().right, true);
  h.advance(100, 4);
  h.input(p, { held: [13], touching: false, n: 2 });
  assert.ok(!p.held.has(39), 'лишнее отпущено');
  assert.ok(p.held.has(13));
  assert.strictEqual(h.state().right, false);
  // Не из белого списка — не нажимается
  h.input(p, { held: [80, 8, 'x', 13], touching: false, n: 3 });
  assert.deepStrictEqual([...p.held.keys()], [13]);
});

test('хозяин: «Только смотреть» и чужой ход — сверка ничего не нажимает, лишнее по-прежнему отпускает', async () => {
  const h = page();
  const p = await h.join();
  rules(h, { mode: 'watch' });
  h.input(p, { held: [39], touching: false, n: 1 });
  assert.strictEqual(p.held.size, 0);
  assert.notStrictEqual(h.state().right, true);
  rules(h, { mode: 'turns', holder: 'other' });
  h.input(p, { held: [39], touching: false, n: 2 });
  assert.strictEqual(p.held.size, 0, 'у гостя без хода сверка не нажимает');
  rules(h, { mode: 'turns', holder: 'g1' });
  h.input(p, { held: [39], touching: false, n: 3 });
  assert.ok(p.held.has(39), 'с ходом — нажимает');
  // Хозяину сейчас нельзя: по этому же ответу молчат его кнопки ответов (rpg-fixes, setupAnswers). Вышел последний гость — снова можно
  assert.strictEqual(h.win.__rpgTogether.mayPress(), false);
  // Клавиши хозяина в чужой ход до игры не доходят, но открытую «Рядом» или окно передачи Escape закрывает
  const key = (k, code) => { let taken = false; h.log.on.keydown.forEach((f) => f({ type: 'keydown', key: k, keyCode: code, isTrusted: true, target: null, cancelable: true, preventDefault() {}, stopImmediatePropagation() { taken = true; } })); return taken; };
  h.win.__rpgPanel = { top: () => 'near' };
  assert.deepStrictEqual([key('Escape', 27), key('ArrowRight', 39)], [false, true]);
  h.win.__rpgPanel = { top: () => '' };
  assert.strictEqual(key('Escape', 27), true);
  rules(h, { mode: 'watch' });          // управление ушло — зажатое отпущено
  assert.strictEqual(p.held.size, 0);
  assert.strictEqual(h.win.__rpgTogether.mayPress(), true);
  rules(h, { mode: 'turns', holder: 'g1' });
  h.take({ what: 'left', peer: 'g1' });
  assert.strictEqual(h.win.__rpgTogether.mayPress(), true);
});

test('хозяин: меню (Esc) без разрешения не открыть — ни клавишей по быстрому каналу, ни сверкой; со своего устройства и с разрешением можно', async () => {
  const h = page();
  const p = await h.join();
  h.input(p, { k: 27, d: 1, n: 1 });
  assert.ok(!p.held.has(27), 'Esc гостя на карте отброшен');
  h.input(p, { held: [27], touching: false, n: 2 });
  assert.ok(!p.held.has(27), 'и сверкой тоже');
  h.input(p, { k: 13, d: 1, n: 3 });
  assert.ok(p.held.has(13), 'обычная клавиша проходит');
  rules(h, { guestMenu: true });
  h.input(p, { k: 27, d: 1, n: 4 });
  assert.ok(p.held.has(27), 'хозяин разрешил — проходит');
  const own = await h.join('g2', true);
  h.input(own, { held: [27], touching: false, n: 1 });
  assert.ok(own.held.has(27));
  rules(h, { guestMenu: false });
  const own2 = h.api.peers.get('g2');
  h.advance(100, 4);
  h.input(own2, { held: [], touching: false, n: 2 });
  h.input(own2, { held: [27], touching: false, n: 3 });
  assert.ok(own2.held.has(27), 'своё устройство — меню всегда');
});

test('хозяин: потерянное «отпустил» палец — касание снимается следующей сверкой, а не висит', async () => {
  const h = page();
  const p = await h.join();
  h.input(p, { t: 'down', x: 0.5, y: 0.25, n: 1 }, true);
  assert.ok(p.touch);
  assert.strictEqual(h.win.TouchInput._screenPressed, true);
  h.input(p, { held: [], touching: true, n: 2 });
  assert.ok(p.touch, 'палец ещё на экране — касание держим');
  h.advance(300, 4);
  h.input(p, { held: [], touching: false, n: 3 });   // «отпустил» не дошло, зато сверка дошла
  assert.strictEqual(p.touch, null);
  assert.strictEqual(h.win.TouchInput._screenPressed, false);
  assert.deepStrictEqual(h.log.touches.filter((t) => t[0] === 'up'), [['up', 408, 156]]);
  h.input(p, { held: [], touching: false, n: 4 });
  assert.strictEqual(h.log.touches.filter((t) => t[0] === 'up').length, 1, 'второй раз не отпускаем');
  // Старая сверка (до «нажал») не должна снять свежее касание
  h.input(p, { t: 'down', x: 0.1, y: 0.1, n: 10 }, true);
  h.input(p, { held: [], touching: false, n: 9 });
  assert.ok(p.touch);
  // Гость без поля «touching» (старая страница) — касание не трогаем
  h.input(p, { held: [], n: 11 });
  assert.ok(p.touch);
});

test('хозяин: 60 движений пальца в секунду не съедают лимит нажатий; 61-е отбрасывается', async () => {
  const h = page();
  const p = await h.join();
  h.input(p, { t: 'down', x: 0.5, y: 0.5, n: 1 }, true);
  for (let i = 0; i < 70; i++) h.input(p, { t: 'move', x: 0.5, y: 0.5, n: 2 + i });
  assert.strictEqual(h.log.touches.filter((t) => t[0] === 'move').length, 60);
  for (let i = 0; i < 20; i++) { h.input(p, { k: 39, d: 1, n: 100 + i * 2 }); h.input(p, { k: 39, d: 0, n: 101 + i * 2 }); }
  assert.ok(p.n > 0 && p.n <= 241);
  h.input(p, { k: 13, d: 1, n: 500 });
  assert.ok(p.held.has(13), 'нажатие клавиши не потерялось среди движений');
});

test('хозяин: частота захвата — 60, пока есть гость напрямую; через посредника 30; телефон-хозяин 30, пока владелец не включил сам', async () => {
  const h = page();
  assert.strictEqual(h.api.fps(), 60, 'гостей нет — по настройке');
  const a = await h.join('a'), b = await h.join('b');
  assert.strictEqual(h.api.fps(), 30, 'путь связи ещё не известен — как посредник, 30');
  a.relay = false; b.relay = false;       // первая статистика: напрямую
  assert.strictEqual(h.api.fps(), 60);
  a.relay = true;
  assert.strictEqual(h.api.fps(), 60, 'один гость напрямую — 60');
  b.relay = true;
  assert.strictEqual(h.api.fps(), 30, 'все через посредника — 30');
  a.relay = false;
  assert.strictEqual(h.api.fps(), 60, 'сменился путь связи — частота пересчитана');
  h.take({ what: 'left', peer: 'a' });
  assert.strictEqual(h.api.fps(), 30, 'ушёл гость напрямую');
  const phone = page({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15' });
  await phone.join();
  phone.api.peers.get('g1').relay = false;
  assert.strictEqual(phone.api.fps(), 30, 'телефон-хозяин по умолчанию 30');
  phone.take({ what: 'config', ice: [], fps60: true, fps60Set: true });
  assert.strictEqual(phone.api.fps(), 60, 'владелец включил сам — 60');
  phone.take({ what: 'config', ice: [], fps60: false, fps60Set: true });
  assert.strictEqual(phone.api.fps(), 30, 'выключил — 30');
});

test('хозяин: переключатель «60 кадров» на лету — потолок кодера пересчитан у каждого гостя', async () => {
  const h = page();
  const a = await h.join('a'), b = await h.join('b');
  a.relay = false; b.relay = true;
  h.log.tunes.length = 0;
  h.take({ what: 'config', ice: [], fps60: false });
  await tick();
  assert.deepStrictEqual(h.log.tunes, [30, 30], 'выключили — оба на 30');
  h.log.tunes.length = 0;
  h.take({ what: 'config', ice: [], fps60: true });
  await tick();
  assert.deepStrictEqual(h.log.tunes, [60, 30], 'включили — напрямую 60, через посредника по-прежнему 30');
});

test('хозяин: кадр, который движок пропустил (_skipCount), гостям не уходит; следующий нарисованный — уходит', async () => {
  const h = page();
  await h.join();
  h.win.Graphics._skipCount = 2;
  h.win.Graphics.render({});
  h.advance(20);
  h.win.Graphics.render({});
  assert.strictEqual(h.log.frames, 0, 'пропуск — кадр не просим (буфер WebGL мог очиститься)');
  h.win.Graphics._skipCount = 0;
  h.advance(20);
  h.win.Graphics.render();
  assert.strictEqual(h.log.frames, 1);
});

test('хозяин: медленная игра (20 к/с) дублей кадров не получает; стоящая игра — один кадр в секунду, не чаще', async () => {
  const h = page();
  await h.join();
  for (let i = 0; i < 40; i++) {     // 2 секунды: рисунок каждые 50 мс, проверка «встала ли» — каждые 25
    h.advance(25); h.api.idleGrab();
    h.advance(25); h.win.Graphics.render(); h.api.idleGrab();
  }
  assert.strictEqual(h.log.frames, 40, 'ровно по кадру на каждую отрисовку, без дублей');
  h.log.frames = 0;
  for (let i = 0; i < 200; i++) { h.advance(25); h.api.idleGrab(); }   // 5 секунд тишины
  assert.ok(h.log.frames >= 4 && h.log.frames <= 6, `стоит: ${h.log.frames} кадров за 5 с`);
});

test('хозяин: кадры берёт сам (captureStream(0)); нет requestFrame или хука отрисовки — запасной путь, захват по таймеру браузера', async () => {
  const h = page();
  await h.join();
  assert.deepStrictEqual(h.log.captures, [0]);
  assert.strictEqual(h.log.stopped, 0);
  assert.deepStrictEqual(h.log.channels.map((c) => c[0]), ['input', 'fast']);
  assert.strictEqual(JSON.stringify(h.log.channels[1][1]), JSON.stringify({ ordered: false, maxPacketLifeTime: 150 }));

  const old = page({ requestFrame: false });
  await old.join();
  assert.deepStrictEqual(old.log.captures, [0, 60], 'сперва 0, у дорожки нет requestFrame — по таймеру; путь гостя ещё не известен — 60 (посреднику кодер сам режет)');
  assert.strictEqual(old.log.stopped, 1);
  old.advance(500);
  old.win.Graphics.render();
  old.api.idleGrab();
  assert.strictEqual(old.log.frames, 0, 'requestFrame не зовём: его нет');

  const foreign = page({ hook: false, render: false });   // чужой движок: у Graphics нет render
  await foreign.join();
  assert.deepStrictEqual(foreign.log.captures, [60], 'без хука отрисовки сразу по таймеру (путь гостя ещё не известен — 60)');
  foreign.advance(500);
  foreign.api.idleGrab();
  assert.strictEqual(foreign.log.frames, 0);
});

test('хозяин: кадр уходит после отрисовки игры; без отрисовки холст 2D держит частоту, WebGL — нет (иначе чёрные кадры)', async () => {
  const flat = page();
  await flat.join();
  flat.win.Graphics.render();
  assert.strictEqual(flat.log.frames, 1, 'первая отрисовка — кадр гостям');
  flat.advance(200);
  flat.api.idleGrab();
  assert.strictEqual(flat.log.frames, 2, '2D: игра не рисует 200 мс — кадр по таймеру');
  flat.api.idleGrab();
  assert.strictEqual(flat.log.frames, 2, 'и не чаще частоты');

  const gl = page({ gl: true });
  await gl.join();
  gl.win.Graphics.render();
  assert.strictEqual(gl.log.frames, 1);
  gl.advance(1000);
  gl.api.idleGrab();
  gl.api.idleGrab();
  assert.strictEqual(gl.log.frames, 1, 'WebGL: вне отрисовки кадров не просим');
});

test('хозяин: MZ (нет Graphics.render, есть _app.render) — кадры вручную по каждой отрисовке, частота по гостям', async () => {
  const h = page({ engine: 'mz' });
  const p = await h.join();
  assert.deepStrictEqual(h.log.captures, [0], 'captureStream(0), не запасной путь');
  p.relay = false;
  assert.strictEqual(h.api.fps(), 60, 'гость напрямую — 60');
  for (let i = 0; i < 5; i++) { h.advance(16); h.win.Graphics._app.render(); }
  assert.strictEqual(h.log.frames, 5, 'requestFrame на каждый нарисованный кадр');
  p.relay = true;
  assert.strictEqual(h.api.fps(), 30, 'через посредника — 30');
  // MZ без _app (рано/чужая сборка) — запасной путь
  const bare = page({ engine: 'mz' });
  delete bare.win.Graphics._app;
  await bare.join();
  assert.deepStrictEqual(bare.log.captures, [60]);
});

test('хозяин: MV — render без сцены или с _rendered=false кадр не отдаёт; старая сборка без _rendered — по _skipCount', async () => {
  const h = page();
  await h.join();
  h.win.Graphics.render(null);
  assert.strictEqual(h.log.frames, 0, 'сцены нет — ничего не нарисовано');
  h.win.Graphics.render({});
  assert.strictEqual(h.log.frames, 1);
  const old = page({ engine: 'mv-old' });
  await old.join();
  old.win.Graphics._skipCount = 1;
  old.win.Graphics.render({});
  assert.strictEqual(old.log.frames, 0, 'без _rendered: был пропуск — не отдаём');
  old.win.Graphics._skipCount = 0;
  old.advance(20);
  old.win.Graphics.render({});
  assert.strictEqual(old.log.frames, 1);
});

test('хозяин: страж хука — игра идёт, а _app.render не зовут (плагин подменил _onTick) → дорожка на таймер; здоровая и стоящая игра — не трогаем', async () => {
  const h = page({ engine: 'mz' });
  await h.join();
  assert.deepStrictEqual(h.log.captures, [0]);
  // Здоровая: кадры логики и отрисовка идут вместе — страж молчит
  for (let i = 0; i < 150; i++) { h.advance(16, 1); h.win.Graphics._app.render(); h.api.checkRender(); }
  assert.deepStrictEqual(h.log.captures, [0], 'здоровая игра: остаёмся на ручных кадрах');
  // Игра стоит целиком (вкладка скрыта: логика не крутится) — ложно не срабатывает
  h.advance(5000); h.api.checkRender();
  assert.deepStrictEqual(h.log.captures, [0], 'логика не идёт — не поломка хука');
  // Сцена грузится (isCurrentSceneStarted false): движок не рисует и логика идёт, но это не поломка хука
  let started = false;
  h.win.SceneManager.isCurrentSceneStarted = () => started;
  for (let i = 0; i < 300; i++) { h.advance(16, 1); h.api.checkRender(); }
  assert.deepStrictEqual(h.log.captures, [0], 'загрузка сцены дольше 2 с — страж молчит');
  started = true;
  // Плагин заменил _onTick: логика идёт, _app.render не зовётся
  const console_ = []; h.win.console = { warn: (m) => console_.push(m) };
  for (let i = 0; i < 100; i++) { h.advance(16, 1); h.api.checkRender(); }
  assert.deepStrictEqual(h.log.captures, [0], 'меньше 2 с без отрисовки — ждём');
  for (let i = 0; i < 40; i++) { h.advance(16, 1); h.api.checkRender(); }
  assert.deepStrictEqual(h.log.captures, [0, 60], 'больше 2 с — запасной путь по таймеру');
  assert.strictEqual(h.log.stopped, 1, 'старая дорожка остановлена');
  assert.strictEqual(h.log.replaced.length, 1, 'гостю подставлена новая дорожка');
  assert.strictEqual(console_.length, 1);
  for (let i = 0; i < 200; i++) { h.advance(16, 1); h.api.checkRender(); }
  assert.deepStrictEqual(h.log.captures, [0, 60], 'повторно не переключаем и не пишем в консоль');
  assert.strictEqual(console_.length, 1);
  // Новый гость — сразу по таймеру: ручной режим в этой странице не работает
  await h.join('g2');
  assert.deepStrictEqual(h.log.captures.length, 2, 'дорожка у нас уже одна — новая не создаётся');
});

test('хозяин: MZ пересоздал Graphics._app после хука — страж вешает хук на новый, ручные кадры идут, на таймер не уходим', async () => {
  const h = page({ engine: 'mz' });
  const p = await h.join();
  p.relay = false;
  h.win.Graphics._app = { render() {} };
  h.advance(16, 1); h.api.checkRender();
  assert.ok(h.win.Graphics._app.render.__tg, 'новый _app подхвачен');
  const f = h.log.frames;
  for (let i = 0; i < 150; i++) { h.advance(16, 1); h.win.Graphics._app.render(); h.api.checkRender(); }
  assert.ok(h.log.frames > f + 100, 'кадры по отрисовке нового _app');
  assert.deepStrictEqual(h.log.captures, [0]);
  // _app появился только после первого гостя: хук ставит tracks() сам (уже было), здесь — созданный позже заменой
  const late = page({ engine: 'mz' });
  const app0 = late.win.Graphics._app;
  late.win.Graphics._app = undefined;
  await late.join();
  assert.deepStrictEqual(late.log.captures, [60], '_app нет — запасной путь с самого начала');
  assert.ok(app0);
});

// Темп: игра рисует hz кадров в секунду (с дрожанием ±1 мс, как requestAnimationFrame), потолок захвата cap
function pace(hz, cap, seconds = 20) {
  const h = page();
  const f = h.api.makePacer();
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; };
  const emitted = [];
  const step = 1000 / hz;
  for (let t = 1000, i = 0; t < 1000 + seconds * 1000; i++, t = 1000 + i * step + rnd() * 2) if (f(t, 1000 / cap)) emitted.push(t);
  const gaps = emitted.slice(1).map((x, i) => x - emitted[i]);
  return { rate: emitted.length / seconds, max: Math.max(...gaps), min: Math.min(...gaps) };
}
test('темп кадров: игра 45/50/60/144 Гц при потолке 60 и 30 — частота близка к min(игра, потолок), шаги ровные, до половины не падает', () => {
  const cases = [
    [45, 60, 45, 45, 25], [50, 60, 50, 50, 23], [60, 60, 60, 60, 19], [144, 60, 60, 60, 23],
    [45, 30, 30, 30, 46], [50, 30, 30, 30, 42], [60, 30, 30, 30, 36], [144, 30, 30, 30, 43], [30, 60, 30, 30, 36],
  ];
  for (const [hz, cap, lo, hi, max] of cases) {
    const r = pace(hz, cap);
    if (process.env.PACE_LOG) console.log(`${hz} Гц, потолок ${cap}: ${r.rate.toFixed(1)} к/с, шаг ${r.min.toFixed(1)}–${r.max.toFixed(1)} мс`);
    assert.ok(r.rate >= lo * 0.97 && r.rate <= hi * 1.03, `${hz} Гц, потолок ${cap}: ${r.rate.toFixed(1)} кадров/с`);
    assert.ok(r.max <= max, `${hz} Гц, потолок ${cap}: самый большой шаг ${r.max.toFixed(1)} мс (допуск ${max})`);
  }
});

// ---- «Вдвоём» ----
// Движок MV в миниатюре: те же имена и правила, что в rpg_objects.js (Game_Follower.chaseCharacter, Game_Followers.updateMove/synchronize,
// Game_Player.canMove, canPass…) — ровно то, за что цепляется режим
function coopEngine(h, { party = 2, walls = [], events = [], plugins = [], name = 'MV' } = {}) {
    const w = h.win, W = 17, H = 13;
    const wall = new Set(walls.map(([x, y]) => `${x},${y}`));
    const dx = (d) => (d === 6 ? 1 : d === 4 ? -1 : 0), dy = (d) => (d === 2 ? 1 : d === 8 ? -1 : 0);
    const state = { running: false, busy: false };
    class Char {
        constructor(x, y, nm) { this._x = x; this._y = y; this._dir = 2; this._through = false; this._wait = 0; this._name = nm; this._idx = 0; this.transparent = false; }
        get x() { return this._x; }
        get y() { return this._y; }
        direction() { return this._dir; }
        setDirection(d) { if (d) this._dir = d; }
        isMoving() { return this._wait > 0; }
        isThrough() { return this._through; }
        isTransparent() { return this.transparent; }
        locate(x, y) { this._x = x; this._y = y; this._wait = 0; }
        canPass(x, y, d) {
            const x2 = x + dx(d), y2 = y + dy(d);
            if (x2 < 0 || y2 < 0 || x2 >= W || y2 >= H) return false;
            if (this.isThrough()) return true;
            if (wall.has(`${x2},${y2}`)) return false;
            return !events.some((e) => e.normal && e.x === x2 && e.y === y2);
        }
        moveStraight(d) { if (this.canPass(this._x, this._y, d)) { this._x += dx(d); this._y += dy(d); this._wait = 2; } this.setDirection(d); }
        chaseCharacter(c) {
            const sx = this._x - c.x, sy = this._y - c.y;
            if (sx !== 0) this.moveStraight(sx > 0 ? 4 : 6); else if (sy !== 0) this.moveStraight(sy > 0 ? 8 : 2);
        }
        findDirectionTo(gx, gy) { return this._x < gx ? 6 : this._x > gx ? 4 : this._y < gy ? 2 : this._y > gy ? 8 : 0; }
        characterName() { return this._name; }
        characterIndex() { return this._idx; }
        update() { if (this._wait > 0) this._wait--; }
    }
    const members = Array.from({ length: party }, (_, i) => ({ id: i + 1, characterName: () => `actor${i + 1}`, characterIndex: () => 0 }));
    class Follower extends Char {
        constructor(i) { super(0, 0, ''); this._i = i; this._through = true; }
        actor() { return members[this._i]; }
        characterName() { return this.actor() ? this.actor().characterName() : ''; }
    }
    class Followers {
        constructor() { this._data = [new Follower(1), new Follower(2), new Follower(3)]; this._visible = true; this._gathering = false; }
        follower(i) { return this._data[i]; }
        isVisible() { return this._visible; }
        areGathering() { return this._gathering; }
        updateMove() { for (let i = this._data.length - 1; i >= 0; i--) this._data[i].chaseCharacter(i > 0 ? this._data[i - 1] : w.$gamePlayer); }
        synchronize(x, y, d) { for (const f of this._data) { f.locate(x, y); f.setDirection(d); } }
        update() { if (this._gathering) { this.updateMove(); if (this._data.every((f) => f.x === w.$gamePlayer.x && f.y === w.$gamePlayer.y)) this._gathering = false; } for (const f of this._data) f.update(); }
    }
    class Player extends Char {
        constructor() { super(5, 5, 'hero'); this._followers = new Followers(); }
        followers() { return this._followers; }
        canMove() { return !state.running && !state.busy && !this._followers.areGathering(); }
        isTransferring() { return false; }
        isInVehicle() { return false; }
        moveStraight(d) { if (this.canPass(this._x, this._y, d)) this._followers.updateMove(); super.moveStraight(d); }
        update() { super.update(); this._followers.update(); }
    }
    class Ev {
        constructor(o) { Object.assign(this, { normal: true, trig: 0, cmds: [{ code: 101 }, { code: 0 }], started: 0, faced: null }, o); }
        isTriggerIn(a) { return a.includes(this.trig); }
        isNormalPriority() { return this.normal; }
        list() { return this.cmds; }
        start() { this.started++; state.running = true; }
        isStarting() { return this.started > 0; }
        turnTowardCharacter(c) { this.faced = c; }
    }
    const evs = events.map((e) => new Ev(e));
    events.length = 0;
    events.push(...evs);
    w.document.createElement = () => ({ style: {}, setAttribute() {}, remove() {} });
  w.document.body = { appendChild() {} };
  w.Utils = { RPGMAKER_NAME: name };
    w.$plugins = plugins;
    w.Game_Followers = Followers;
    w.Scene_Battle = class Scene_Battle {};
    w.$gameMessage = { isBusy: () => state.busy };
    w.$gameParty = { battleMembers: () => members.slice(0, 4) };
    w.$dataSystem = { optFollowers: true };
    w.$gamePlayer = new Player();
    w.$gameMap = {
        isEventRunning: () => state.running, isAnyEventStarting: () => evs.some((e) => e.started && state.running),
        eventsXy: (x, y) => evs.filter((e) => e.x === x && e.y === y), isCounter: () => false,
        roundXWithDirection: (x, d) => x + dx(d), roundYWithDirection: (y, d) => y + dy(d),
        adjustX: (x) => x, adjustY: (y) => y, screenTileX: () => 17, screenTileY: () => 13,
        canvasToMapX: (X) => Math.floor(X / 48), canvasToMapY: (Y) => Math.floor(Y / 48),
    };
    let actor = null;
    w.BattleManager = { actor: () => actor };
    w.Game_Follower = Follower;
    const e = {
        state, evs, members, p2: () => w.$gamePlayer.followers().follower(0), hero: () => w.$gamePlayer,
        setActor: (i) => { actor = i === null ? null : members[i]; },
        battle: () => { w.SceneManager._scene = new w.Scene_Battle(); },
        map: () => { w.SceneManager._scene = new w.Scene_Map(); },
        // Один кадр игры: ввод, потом обновление героя (как SceneManager.update → Scene_Map.update)
        frames: (n = 1) => { for (let i = 0; i < n; i++) { w.SceneManager.updateInputData(); w.$gamePlayer.update(); } },
    };
    return e;
}
const coopRules = (h, holder = 'g1', extra = {}) => h.take({ what: 'rules', mode: 'coop', holder, guestMenu: false, ...extra });

test('вдвоём: подходит ли игра — плагины со своим движением и боем на карте отсекают режим, неактивные плагины нет', () => {
  const h = page();
  const e = coopEngine(h, { plugins: [{ name: 'YEP_BattleEngineCore', status: true }, { name: 'SAN_AnalogMove', status: false }] });
  assert.deepStrictEqual({ ...h.api.coopCaps() }, { ok: true });
  for (const bad of ['SAN_AnalogMove', 'KRD_MZ_ActionRPG', 'QMovement', 'MOG_ABS', 'SRPG_Core']) {
    h.win.$plugins = [{ name: bad, status: true }];
    assert.deepStrictEqual({ ...h.api.coopCaps() }, { ok: false, why: 'plugin' }, bad);
  }
  h.win.$plugins = [{ name: 'YEP_AbsorbStates', status: true }];
  assert.strictEqual(h.api.coopCaps().ok, true, 'Absorb — не ABS');
  h.win.Utils.RPGMAKER_NAME = 'VX';
  assert.deepStrictEqual({ ...h.api.coopCaps() }, { ok: false, why: 'engine' });
  delete h.win.$plugins;
  h.win.Utils.RPGMAKER_NAME = 'MV';
  assert.strictEqual(h.api.coopCaps().ok, null, 'plugins.js ещё не прочитан — игра грузится');
});

test('вдвоём: включение — режим не подходит или игра грузится: «Вместе» и coop-off с причиной, ничего не навешено', async () => {
  const h = page();
  coopEngine(h, { plugins: [{ name: 'SAN_AnalogMove', status: true }] });
  const p = await h.join();
  coopRules(h, p.id);
  assert.ok(!h.api.coop.on);
  assert.deepStrictEqual(h.log.posts.filter((m) => m.what === 'coop-off').map((m) => m.why), ['plugin']);
  assert.strictEqual(h.api.rules().mode, 'together', 'гостей слышно как в «Вместе»');
  coopRules(h, p.id);                 // рамка ещё не успела вернуть «Вместе» — режим всё равно не включается
  assert.ok(!h.api.coop.on);
  h.take({ what: 'rules', mode: 'together', holder: 'host' });
  h.win.$plugins = [];
  coopRules(h, p.id);                 // вернули «Вместе», потом снова «Вдвоём»: теперь можно
  assert.ok(h.api.coop.on);
  h.take({ what: 'caps?' });
  assert.deepStrictEqual(h.log.posts.filter((m) => m.what === 'caps').map((m) => [m.coop, m.why]).at(-1), [true, '']);
});

test('вдвоём: клавиши второго идут к его герою, а не в Input; герой хозяина стоит; стена держит; Esc ставит рядом с хозяином', async () => {
  const h = page();
  const e = coopEngine(h, { walls: [[7, 5]] });
  const p = await h.join();
  coopRules(h, p.id);
  e.frames(2);
  const f = e.p2(), hero = e.hero();
  assert.ok(Object.prototype.hasOwnProperty.call(f, 'chaseCharacter'), 'второй отвязан от цепочки (свой, не прототипный хук)');
  assert.strictEqual(f.isThrough(), false, 'стены его держат');
  assert.ok(Math.abs(f.x - hero.x) + Math.abs(f.y - hero.y) === 1, 'при включении встал рядом с героем');
  // Правила проходимости — героя хозяина: у плагинов карты на спутников своих правил нет и их canPass может бросать ошибку
  let asked = 0;
  const heroCan = hero.canPass;
  hero.canPass = function (...a) { asked++; return heroCan.apply(this, a); };
  f.canPass(5, 5, 6);
  assert.strictEqual(asked, 1, 'второго спрашивает у героя');
  f.locate(5, 5);
  const start = [hero.x, hero.y];
  h.input(p, { k: 39, d: 1, n: 1 });
  assert.notStrictEqual(h.state().right, true, 'Input хозяина не тронут');
  e.frames(4);
  assert.deepStrictEqual([hero.x, hero.y], start, 'герой хозяина стоит');
  e.frames(12);
  assert.ok(f.x > 5, 'второй идёт вправо');
  // Стена на (7,5): дальше 6 не пройти
  e.frames(30);
  assert.ok(f.x <= 6, `стена держит (x=${f.x})`);
  h.input(p, { k: 39, d: 0, n: 2 });
  h.advance(100, 6);
  // Клавиши хозяина — только его герою: правая стрелка у хозяина
  h.win.Input._currentState.right = true;
  assert.strictEqual(h.api.coop.free, true);
  // Esc — «встать рядом»
  h.input(p, { k: 27, d: 1, n: 3 });
  e.frames(3);
  assert.ok(Math.abs(f.x - hero.x) + Math.abs(f.y - hero.y) <= 1, `рядом с хозяином (${f.x},${f.y})`);
  assert.ok(!p.held.has(27) || p.route.get(27) === 'pad');
  h.input(p, { k: 27, d: 0, n: 4 });
});

test('вдвоём: игра обновляет спутников только пока идёт герой — шаг второго всё равно доходит до конца, и не дважды за кадр', async () => {
  const h = page();
  const e = coopEngine(h);
  const p = await h.join();
  const f = e.p2(), proto = Object.getPrototypeOf(f), orig = proto.update;
  let updates = 0;
  proto.update = function () { if (this === f) updates++; return orig.apply(this, arguments); };   // считаем обновления второго (до включения режима)
  coopRules(h, p.id);
  e.frames(2);
  const fs = e.hero().followers();
  const engineUpdate = fs.update;
  fs.update = function () { /* как в играх, где спутники живут только за героем */ };
  f.locate(5, 5);
  h.input(p, { k: 39, d: 1, n: 1 });
  e.frames(3);
  assert.ok(f.x >= 6, 'шагнул');
  h.input(p, { k: 39, d: 0, n: 2 });
  h.advance(100, 6);
  e.frames(6);
  assert.ok(!f.isMoving(), 'шаг дошёл до конца без помощи игры');
  // Игра обновляет спутников сама (обычный случай): за кадр всё равно одно обновление
  fs.update = engineUpdate;
  updates = 0;
  e.frames(5);
  assert.strictEqual(updates, 5, 'один раз за кадр, а не дважды');
  proto.update = orig;
});

test('вдвоём: край экрана — дальше второй не уходит, а ушедший за край бежит к хозяину сквозь стены', async () => {
  const h = page();
  const e = coopEngine(h);
  const p = await h.join();
  coopRules(h, p.id);
  e.frames(2);
  const f = e.p2();
  f.locate(16, 5);
  e.frames(3);
  h.input(p, { k: 39, d: 1, n: 1 });
  h.advance(100, 6);
  e.frames(10);
  assert.strictEqual(f.x, 16, 'за правый край не шагает');
  h.input(p, { k: 39, d: 0, n: 2 });
  // Хозяин убежал: камера сдвинулась, второй оказался за краем
  h.win.$gameMap.adjustX = (x) => x + 10;
  e.frames(2);
  assert.strictEqual(h.api.coop.run, true);
  assert.strictEqual(f.isThrough(), true, 'бежит сквозь стены');
  for (let i = 0; i < 40; i++) e.frames(1);
  h.win.$gameMap.adjustX = (x) => x;
  e.frames(3);
  assert.strictEqual(h.api.coop.run, false);
});

test('вдвоём: действие второго запускает событие перед ним (NPC смотрит на него), но дверь и переход — нет', async () => {
  const h = page();
  const e = coopEngine(h, { events: [{ x: 8, y: 5 }, { x: 5, y: 8, cmds: [{ code: 201, parameters: [0, 3, 3, 3, 0, 0] }, { code: 0 }] }, { x: 3, y: 5, trig: 1 }] });
  const p = await h.join();
  coopRules(h, p.id);
  e.frames(2);
  const f = e.p2(), [npc, door, plate] = e.evs;
  f.locate(7, 5); f.setDirection(6);
  h.input(p, { k: 13, d: 1, n: 1 });
  e.frames(2);
  assert.strictEqual(npc.started, 1, 'разговор начался');
  assert.strictEqual(npc.faced, f, 'NPC повернулся ко второму');
  h.input(p, { k: 13, d: 0, n: 2 });
  e.state.running = false;
  h.advance(300, 6);
  // Дверь с переносом игрока — не запускается
  f.locate(5, 7); f.setDirection(2);
  h.input(p, { k: 13, d: 1, n: 3 });
  e.frames(2);
  assert.strictEqual(door.started, 0, 'перенос — только хозяин');
  h.input(p, { k: 13, d: 0, n: 4 });
  // «От касания» не запускается кнопкой второго
  f.locate(4, 5); f.setDirection(4);
  h.advance(300, 6);
  h.input(p, { k: 13, d: 1, n: 5 });
  e.frames(2);
  assert.strictEqual(plate.started, 0);
  // Перенос внутри общего события — тоже
  h.win.$dataCommonEvents = [null, { list: [{ code: 201, parameters: [] }] }];
  door.cmds = [{ code: 117, parameters: [1] }, { code: 0 }];
  assert.strictEqual(h.api.coop.on, true);
});

test('вдвоём: меню, сейв, магазин, перенос в скрипте и команде плагина — тоже только у хозяина; обычный разговор идёт', async () => {
  const h = page();
  const cases = [[351, []], [352, []], [353, []], [302, [0, 1, 0, 0, false]], [355, ['$gamePlayer.reserveTransfer(1, 2, 3, 0, 0)']], [356, ['SomePlugin teleport 3']], [355, ['$gameVariables.setValue(1, 5)']]];
  const e = coopEngine(h, { events: cases.map(([code, parameters], i) => ({ x: 8, y: 5, cmds: [{ code, parameters }, { code: 0 }] })) });
  const p = await h.join();
  coopRules(h, p.id);
  e.frames(2);
  const f = e.p2();
  let n = 0;
  for (const ev of e.evs) {
    f.locate(7, 5); f.setDirection(6);
    // остальные события снимаем с клетки, чтобы проверять по одному
    for (const o of e.evs) o.x = o === ev ? 8 : 15;
    h.input(p, { k: 13, d: 1, n: ++n });
    e.frames(2);
    h.input(p, { k: 13, d: 0, n: ++n });
    e.state.running = false;
    h.advance(300, 6);
  }
  assert.deepStrictEqual(e.evs.map((ev) => ev.started), [0, 0, 0, 0, 0, 0, 1], 'рискованные не запущены, обычный скрипт — запущен');
});

test('вдвоём: игра ещё грузится (перезапуск) — режим ждёт, а не выключается', async () => {
  const h = page();
  coopEngine(h);
  const p = await h.join();
  delete h.win.$plugins;
  coopRules(h, p.id);
  assert.ok(!h.log.posts.some((m) => m.what === 'coop-off'), 'coop-off не послан');
  assert.strictEqual(h.api.rules().mode, 'coop');
  assert.ok(!h.api.coop.on && h.api.coop.wait, 'ждёт загрузки');
});

test('вдвоём: сообщение и сцена — герой второго стоит; в сообщении его «дальше» листает вместе с хозяином, но два нажатия за 250 мс — одно', async () => {
  const h = page();
  const e = coopEngine(h);
  const p = await h.join();
  coopRules(h, p.id);
  e.frames(2);
  const f = e.p2();
  e.state.busy = true;
  e.state.running = true;
  e.frames(1);
  assert.strictEqual(h.api.coop.free, false, 'в сообщении второй стоит');
  h.input(p, { k: 13, d: 1, n: 1 });
  assert.strictEqual(p.route.get(13), 'input', 'в сообщении — обычный ввод игры');
  assert.strictEqual(h.state().ok, true);
  h.input(p, { k: 13, d: 0, n: 2 });
  h.advance(100, 4);
  assert.strictEqual(h.state().ok, false);
  // Хозяин только что нажал — нажатие второго отброшено
  h.api.coop.hostOk = h.win.performance.now() - 100;
  h.input(p, { k: 13, d: 1, n: 3 });
  assert.strictEqual(p.route.get(13), 'dead');
  assert.notStrictEqual(h.state().ok, true);
  h.input(p, { k: 13, d: 0, n: 4 });
  h.advance(100, 4);
  h.advance(400);
  h.api.coop.hostOk = h.win.performance.now() - 400;
  h.input(p, { k: 13, d: 1, n: 5 });
  assert.strictEqual(p.route.get(13), 'input', 'через 250 мс — снова считается');
  h.input(p, { k: 13, d: 0, n: 6 });
  h.advance(100, 4);
  // Меню игры (не карта) — ввод второго никуда
  e.state.busy = false; e.state.running = false;
  h.win.SceneManager._scene = {};
  h.input(p, { k: 13, d: 1, n: 7 });
  assert.strictEqual(p.route.get(13), 'dead');
});

test('вдвоём: бой — второму слоты 2 и 4, хозяину 1 и 3; чужой ход ввод не пускает; смена хода отпускает зажатое', async () => {
  const h = page();
  const e = coopEngine(h, { party: 4 });
  const p = await h.join();
  coopRules(h, p.id);
  e.frames(2);
  e.battle();
  const own = [0, 1, 2, 3].map((i) => (e.setActor(i), h.api.battleOwner()));
  assert.deepStrictEqual(own, ['host', 'p2', 'host', 'p2']);
  e.setActor(null);
  assert.strictEqual(h.api.battleOwner(), 'host', 'команды отряда — хозяин');
  // Ход хозяина: второй не слышен
  e.setActor(0);
  e.frames(1);
  h.input(p, { k: 13, d: 1, n: 1 });
  assert.strictEqual(p.route.get(13), 'dead');
  assert.notStrictEqual(h.state().ok, true);
  assert.deepStrictEqual(h.log.sent.filter((m) => m.coop).map((m) => m.coop), [], 'гостю «Ваш ход» нет');
  h.input(p, { k: 13, d: 0, n: 2 });
  h.advance(100, 4);
  // Ход второго: хозяина не слышно (его клавиша обнуляется на кадре), второго — слышно, и «Ход гостя» у хозяина
  e.setActor(1);
  h.win.Input._currentState.ok = true;          // хозяин жмёт OK
  e.frames(1);
  assert.strictEqual(h.state().ok, false, 'клавиша хозяина в чужой ход снята');
  h.input(p, { k: 39, d: 1, n: 3 });
  assert.strictEqual(p.route.get(39), 'input');
  e.frames(1);
  assert.strictEqual(h.state().right, true, 'ввод второго идёт в игру');
  assert.strictEqual(h.log.sent.filter((m) => m.coop).at(-1).coop, 'you', 'гость видит «Ваш ход»');
  // Ход вернулся к хозяину — зажатое вправо больше не идёт, пока второй не отпустит
  e.setActor(0);
  e.frames(1);
  assert.strictEqual(p.route.get(39), 'dead');
  assert.notStrictEqual(h.state().right, true);
  assert.strictEqual(h.log.sent.at(-1).coop, '', 'у гостя «Ваш ход» погас');
  h.input(p, { k: 39, d: 0, n: 4 });
  h.advance(100, 4);
  assert.strictEqual(p.held.size, 0);
});

test('вдвоём: остальные гости только смотрят; второго меняют списком; «Вместе» не затронут', async () => {
  const h = page();
  const e = coopEngine(h);
  const a = await h.join('g1'), b = await h.join('g2');
  coopRules(h, 'g1');
  e.frames(2);
  h.input(b, { k: 39, d: 1, n: 1 });
  assert.ok(!b.held.has(39), 'третий гость смотрит, нажатие не принято');
  h.input(a, { k: 39, d: 1, n: 1 });
  assert.ok(a.held.has(39));
  coopRules(h, 'g2');
  assert.ok(!a.held.has(39), 'бывшему второму зажатое отпущено');
  h.input(b, { k: 39, d: 1, n: 2 });
  assert.ok(b.held.has(39));
  // Обратно в «Вместе»: режим снят, второй стоит рядом с героем, цепочка как в игре
  const f = e.p2();
  h.take({ what: 'rules', mode: 'together', holder: 'host' });
  assert.ok(!h.api.coop.on);
  assert.ok(!Object.prototype.hasOwnProperty.call(f, 'chaseCharacter') && !Object.prototype.hasOwnProperty.call(f, 'isThrough') && !Object.prototype.hasOwnProperty.call(e.hero().followers(), 'updateMove'), 'хуки сняты');
  assert.deepStrictEqual([f.x, f.y], [e.hero().x, e.hero().y], 'встал на клетку героя, дальше его ведёт цепочка игры');
  assert.strictEqual(b.held.size, 0, 'зажатое при смене режима отпущено');
  h.input(a, { k: 39, d: 1, n: 3 });
  assert.strictEqual(h.state().right, true, 'в «Вместе» жмут все');
});

test('вдвоём: герой один — гость ходит «тенью» (картинка героя хозяина), хуки ничего не пишут в данные, а картинка возвращается при выходе', async () => {
  const h = page();
  const e = coopEngine(h, { party: 1 });
  const p = await h.join();
  const f = e.p2();
  assert.strictEqual(f.characterName(), '', 'без режима спутника нет');
  coopRules(h, p.id);
  e.frames(2);
  assert.strictEqual(f.characterName(), 'hero', 'тень — герой хозяина');
  assert.strictEqual(f.actor(), undefined, 'актёра не выдумываем');
  assert.deepStrictEqual(Object.keys(f).filter((k) => typeof f[k] !== 'function' && k !== '_x' && k !== '_y' && k !== '_wait' && k !== '_dir' && k !== '_through' && k !== '_name' && k !== '_idx' && k !== 'transparent' && k !== '_i'), [], 'своих данных на герое нет');
  assert.strictEqual(JSON.stringify(f).includes('coop'), false);
  h.take({ what: 'rules', mode: 'together', holder: 'host' });
  assert.strictEqual(f.characterName(), '');
});

test('вдвоём: ошибка в хуке — режим сам выключается, игра идёт как обычно, рамке уходит coop-off', async () => {
  const h = page();
  const e = coopEngine(h);
  const p = await h.join();
  coopRules(h, p.id);
  e.frames(2);
  h.win.$gameMap.screenTileX = () => { throw new Error('плагин сломал карту'); };
  e.frames(2);
  assert.ok(!h.api.coop.on);
  assert.deepStrictEqual(h.log.posts.filter((m) => m.what === 'coop-off').map((m) => m.why), ['error']);
  assert.strictEqual(h.api.rules().mode, 'together');
  assert.ok(!Object.prototype.hasOwnProperty.call(e.p2(), 'chaseCharacter'), 'хуки сняты');
  h.input(p, { k: 39, d: 1, n: 1 });
  assert.strictEqual(h.state().right, true, 'гости слышны как в «Вместе»');
});

test('вдвоём: сбор спутников — второй идёт как обычный спутник; не дошёл за 3 с — его ставят к герою', async () => {
  const h = page();
  const e = coopEngine(h);
  const p = await h.join();
  coopRules(h, p.id);
  e.frames(2);
  const f = e.p2(), fs = e.hero().followers();
  f.locate(12, 9);
  fs._gathering = true;
  e.frames(1);
  assert.strictEqual(h.api.coop.free, false, 'пока собирают — не свободен');
  assert.strictEqual(f.isThrough(), true, 'идёт сквозь стены как спутник');
  // Спутник «застрял» (через сорок кадров игра всё ещё ждёт) — прошло больше 3 с
  fs.updateMove = function () { /* никто не идёт */ };
  h.advance(3500);
  e.frames(1);
  assert.strictEqual(Math.abs(f.x - e.hero().x) + Math.abs(f.y - e.hero().y), 1, 'поставлен рядом с героем');
  assert.ok(!f.isMoving());
});

const mkPad = (index) => ({ connected: true, index, buttons: Array.from({ length: 16 }, () => ({ pressed: false })), axes: [0, 0] });
const padPosts = (h) => h.log.posts.filter((m) => m.what === 'pad').map((m) => m.s);

test('вдвоём: второй геймпад у компьютера ходит вторым героем и движку не виден, первый — героем хозяина', async () => {
  const h = page();
  const e = coopEngine(h);
  const seen = [];
  const pad0 = mkPad(0), pad1 = mkPad(1);
  h.win.Input._updateGamepadState = (g) => seen.push(g.index);
  h.win.navigator.getGamepads = () => [pad0, pad1];
  await h.join();                       // хук движка ставится по первому гостю
  coopRules(h, 'host');                 // второго гостя нет — «Вдвоём» для двоих за одним экраном
  assert.ok(h.api.coop.on, 'режим включается и без гостя');
  e.frames(2);
  const x0 = e.p2().x;
  pad1.buttons[15].pressed = true;      // крестовина вправо — геймпад ещё не вошёл: это и есть вход, героя не двигает
  e.frames(2);
  pad1.buttons[15].pressed = false;
  e.frames(2);
  assert.strictEqual(e.p2().x, x0, 'нажатие-вход героя не двигает');
  pad1.buttons[15].pressed = true;
  e.frames(2);
  h.advance(100, 4);
  e.frames(12);
  assert.ok(e.p2().x > x0, 'второй герой идёт');
  assert.notStrictEqual(h.state().right, true, 'в Input хозяина ничего');
  h.win.Input._updateGamepadState(pad1);
  h.win.Input._updateGamepadState(pad0);
  assert.deepStrictEqual(seen, [0], 'движку отдан только первый геймпад');
  pad1.buttons[15].pressed = false;
  e.frames(2);
  h.advance(100, 4);
  e.frames(2);
  h.take({ what: 'rules', mode: 'together', holder: 'host' });
  h.win.Input._updateGamepadState(pad1);
  assert.deepStrictEqual(seen, [0, 1], 'без режима второй геймпад снова обычный');
});

test('вдвоём: геймпад — какой второй, вход нажатием, отключение и возвращение, статус рамке', async () => {
  const h = page();
  const e = coopEngine(h);
  const pad0 = mkPad(0), pad1 = mkPad(1);
  let list = [pad0];
  h.win.navigator.getGamepads = () => list;
  await h.join();
  coopRules(h, 'host');
  e.frames(2);
  assert.deepStrictEqual(padPosts(h), ['none'], 'один геймпад — второго нет');
  assert.strictEqual(h.api.coop.padIdx, -1);
  // Первый геймпад ходит хозяином и второго героя не двигает
  const x0 = e.p2().x;
  pad0.buttons[15].pressed = true;
  e.frames(6);
  assert.strictEqual(e.p2().x, x0, 'первый геймпад второго героя не ведёт');
  assert.strictEqual(h.api.coop.couch.held.size, 0);
  pad0.buttons[15].pressed = false;
  // Второй подключили: ждёт входа; номер занят — движок его не слышит
  list = [pad0, pad1];
  e.frames(2);
  assert.deepStrictEqual(padPosts(h), ['none', 'wait']);
  assert.strictEqual(h.api.coop.padIdx, 1);
  pad1.buttons[0].pressed = true;       // A: вошёл
  e.frames(2);
  assert.deepStrictEqual(padPosts(h), ['none', 'wait', 'on']);
  assert.strictEqual(h.api.coop.couch.held.size, 0, 'вход не считается действием');
  pad1.buttons[0].pressed = false;
  e.frames(2);
  pad1.buttons[0].pressed = true;       // уже вошёл — A это «действие»
  e.frames(1);
  assert.ok(h.api.coop.couch.held.has(13));
  pad1.buttons[0].pressed = false;
  e.frames(1);
  // Отключили посреди нажатия: ничего не залипает; вернули — снова ждёт входа
  pad1.buttons[15].pressed = true;
  e.frames(1);
  assert.ok(h.api.coop.couch.held.has(39));
  list = [pad0];
  h.advance(100, 4);
  e.frames(3);
  assert.strictEqual(h.api.coop.couch.held.size, 0, 'отпущено');
  assert.strictEqual(h.api.coop.padIdx, -1);
  assert.strictEqual(padPosts(h).pop(), 'none');
  pad1.buttons[15].pressed = false;
  list = [pad0, pad1];
  e.frames(2);
  assert.strictEqual(padPosts(h).pop(), 'wait');
  // Гость взял второго героя — геймпад отпущен движку
  h.take({ what: 'rules', mode: 'coop', holder: 'guest-1' });
  e.frames(2);
  assert.strictEqual(h.api.coop.padIdx, -1, 'у гостя геймпад не занят');
});

test('вдвоём: геймпад — кнопки в клавиши, стик с мёртвой зоной и порогами', async () => {
  const h = page();
  const { padKeys } = h.api;
  const g = (btn = [], axes = [0, 0]) => { const p = mkPad(1); for (const b of btn) p.buttons[b].pressed = true; p.axes = axes; return p; };
  const sorted = (set) => [...set].sort((a, b) => a - b);
  assert.deepStrictEqual(sorted(padKeys(g([0, 1, 2]))), [13, 16, 88], 'A — действие, B — рядом, X — Shift');
  assert.deepStrictEqual(sorted(padKeys(g([3]))), [], 'Y — меню — второму не даём');
  assert.deepStrictEqual(sorted(padKeys(g([4, 5]))), [33, 34]);
  assert.deepStrictEqual(sorted(padKeys(g([12, 13, 14, 15]))), [37, 38, 39, 40]);
  assert.deepStrictEqual(sorted(padKeys(g([], [0.4, -0.3]))), [], 'мёртвая зона');
  assert.deepStrictEqual(sorted(padKeys(g([], [0.6, 0]))), [39]);
  assert.deepStrictEqual(sorted(padKeys(g([], [-0.9, 0.2]))), [37]);
  assert.deepStrictEqual(sorted(padKeys(g([], [0.2, 0.9]))), [40]);
  assert.deepStrictEqual(sorted(padKeys(g([], [0.7, -0.8]))), [38], 'диагональ — большая ось');
  // Гистерезис: зажатое отпускается ниже 0,35, а не ниже 0,5; новое — только за 0,5
  assert.deepStrictEqual(sorted(padKeys(g([], [0.4, 0]), new Set([39]))), [39]);
  assert.deepStrictEqual(sorted(padKeys(g([], [0.3, 0]), new Set([39]))), []);
  assert.deepStrictEqual(sorted(padKeys(g([], [0.4, 0]), new Set())), []);
  assert.deepStrictEqual(sorted(padKeys(g([], [NaN, undefined]))), [], 'мусор в осях');
  assert.deepStrictEqual(sorted(padKeys({ buttons: [], axes: [] })), []);
});

// Плашка хозяина в ход второго героя: гость — «Ход гостя», второй геймпад у компьютера — «Ход второго игрока»
function noteText(h, e, holder, labels) {
  const made = [];
  h.win.document.createElement = () => { const n = { style: {}, setAttribute() {}, remove() {} }; made.push(n); return n; };
  coopRules(h, holder, labels ? { labels } : {});
  e.frames(2);
  e.battle();
  e.setActor(1);
  e.frames(2);
  return made.map((n) => n.textContent);
}

test('вдвоём: плашка хозяина — «Ход гостя» у гостя и «Ход второго игрока» у второго геймпада', async () => {
  const labels = { turn: 'Ход гостя', turnPad: 'Ход второго игрока' };
  const h1 = page();
  const p1 = await h1.join();
  assert.deepStrictEqual(noteText(h1, coopEngine(h1, { party: 4 }), p1.id, labels), ['Ход гостя']);
  const h2 = page();
  await h2.join();
  assert.deepStrictEqual(noteText(h2, coopEngine(h2, { party: 4 }), 'host', labels), ['Ход второго игрока']);
  // Рамка подписи не прислала — своя запасная, не «гость»
  const h3 = page();
  await h3.join();
  assert.deepStrictEqual(noteText(h3, coopEngine(h3, { party: 4 }), 'host'), ["Second player's turn"]);
});

test('вдвоём: геймпад пропал из движка, держа кнопку — снимаются только его кнопки, клавиатура хозяина не дёргается', async () => {
  const h = page();
  const e = coopEngine(h);
  const pad0 = mkPad(0), pad1 = mkPad(1);
  let list = [pad0];
  h.win.navigator.getGamepads = () => list;
  // Движок в миниатюре: второй геймпад держит «ok» и «right», пока виден
  h.win.Input._updateGamepadState = (g) => { if (g.index === 1) { h.win.Input._currentState.ok = true; h.win.Input._currentState.right = true; } };
  await h.join();
  coopRules(h, 'host');
  e.frames(2);
  // Хозяин держит стрелку «right» на клавиатуре; второй геймпад подключён, но ещё виден движку и жмёт «ok»
  h.win.Input._currentState.right = true;
  h.win.Input._currentState.escape = true;
  list = [pad0, pad1];
  h.win.Input._updateGamepadState(pad1);
  assert.strictEqual(h.state().ok, true);
  e.frames(2);
  assert.strictEqual(h.api.coop.padIdx, 1);
  assert.strictEqual(h.state().ok, false, 'залипшая кнопка геймпада снята');
  assert.strictEqual(h.state().right, true, 'стрелка с клавиатуры хозяина осталась, хотя геймпад её тоже жал');
  assert.strictEqual(h.state().escape, true, 'кнопки, которых на геймпаде нет, не тронуты');
});

// ---- Почему гость не подключился ----
const TURN = [{ urls: ['turn:t.example:3478'], username: 'u', credential: 'c' }];
const cand = (type) => ({ candidate: `candidate:1 1 udp 1 1.2.3.4 3478 typ ${type}` });
const qualities = (h) => h.log.posts.filter((m) => m.what === 'quality').map(({ type, ...m }) => m);   // без служебного type

test('хозяин: без дороги 25 с — failed с причиной; раньше — ничего не сообщается', async () => {
  const h = page();
  const p = await h.join();
  await h.api.checkQuality();
  assert.deepStrictEqual(qualities(h).filter((m) => m.q === 'failed'), [], 'до 25 с — не сдаёмся');
  h.advance(24000);
  await h.api.checkQuality();
  assert.deepStrictEqual(qualities(h).filter((m) => m.q === 'failed'), []);
  h.advance(2000);
  await h.api.checkQuality();
  assert.deepStrictEqual(qualities(h).filter((m) => m.q === 'failed').map((m) => [m.peer, m.why]), [['g1', 'none']], 'посредника нет');
  assert.ok(p);
});

test('хозяин: причина — нет посредника / вход не выдан / отказал во входе / нет relay у нас / нет relay у гостя', async () => {
  const h = page();
  const p = await h.join();
  const why = () => h.api.whyOf(p);
  assert.strictEqual(why(), 'none');
  h.take({ what: 'config', ice: [], down: true });
  assert.strictEqual(why(), 'down');
  h.take({ what: 'config', ice: TURN });
  assert.strictEqual(why(), 'here', 'посредник есть, своего relay-кандидата нет');
  p.pc.onicecandidate({ candidate: { toJSON: () => ({}), ...cand('srflx') } });
  assert.strictEqual(why(), 'here');
  p.pc.onicecandidate({ candidate: { toJSON: () => ({}), ...cand('relay') } });
  assert.strictEqual(why(), 'there', 'у нас relay есть, от гостя не пришёл');
  h.take({ what: 'signal', from: 'g1', data: { candidate: cand('relay') } });
  await tick();
  assert.strictEqual(why(), 'unknown');
  p.pc.onicecandidateerror({ errorCode: 401 });
  assert.strictEqual(why(), 'auth');
  p.pc.onicecandidateerror({ errorCode: 701 });
  assert.strictEqual(why(), 'auth', 'другая ошибка кандидата отказ не снимает');
});

test('хозяин: сам failed от браузера уходит с причиной; closed — без неё', async () => {
  const h = page();
  const p = await h.join();
  h.take({ what: 'config', ice: [], down: true });
  h.win.__pcState = 'failed';
  p.pc.onconnectionstatechange();
  assert.deepStrictEqual(qualities(h).at(-1), { what: 'quality', peer: 'g1', q: 'failed', why: 'down' });
  h.win.__pcState = 'closed';
  p.pc.onconnectionstatechange();
  assert.deepStrictEqual(qualities(h).at(-1), { what: 'quality', peer: 'g1', q: 'closed' });
});

test('хозяин: связь есть, но пары нет и состояние connected — не failed даже через 25 с', async () => {
  const h = page();
  await h.join();
  h.win.__pcState = 'connected';
  h.advance(40000);
  await h.api.checkQuality();
  assert.deepStrictEqual(qualities(h).filter((m) => m.q === 'failed'), []);
});

test('хозяин: живой гость моргнул в disconnected без пары — 25 с считаем от последней связи, не от рождения', async () => {
  const h = page();
  await h.join();
  h.win.__pcState = 'connected';
  h.advance(3600000);
  await h.api.checkQuality();
  h.win.__pcState = 'disconnected';
  h.advance(5000);
  await h.api.checkQuality();
  assert.deepStrictEqual(qualities(h).filter((m) => m.q === 'failed'), [], 'час играл, моргнул на 5 с — дорога была');
  h.advance(21000);
  await h.api.checkQuality();
  assert.strictEqual(qualities(h).filter((m) => m.q === 'failed').length, 1, 'без связи больше 25 с — failed');
});

test('хозяин: новый config применяется к живым связям через setConfiguration и сохраняет остальные настройки', async () => {
  const h = page();
  await h.join('g1');
  await h.join('g2');
  h.take({ what: 'config', ice: TURN, down: false });
  assert.strictEqual(h.log.configs.length, 2, 'каждому гостю');
  assert.deepStrictEqual(h.log.configs[0].iceServers, TURN);
  assert.strictEqual(h.log.configs[0].bundlePolicy, 'max-bundle');
  assert.strictEqual(h.api.cfg().down, false);
});
