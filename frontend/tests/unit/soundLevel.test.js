import test from 'node:test';
import assert from 'node:assert/strict';

// Среда без браузера: подставляем window, document, location, localStorage и AudioContext. Модуль читает среду при загрузке
// (volumeLocked, слушатели жестов), поэтому каждый вариант среды — своя копия модуля (?v=…)
const setup = ({ locked }) => {
  const handlers = {};
  const made = [];
  class Param {
    constructor() { this.value = 1; this.calls = []; }
    cancelScheduledValues(t) { this.calls.push(['cancel', t]); }
    setValueAtTime(v, t) { this.value = v; this.calls.push(['set', v, t]); }
    linearRampToValueAtTime(v, t) { this.calls.push(['ramp', v, t]); }
  }
  class Ctx {
    constructor() { this.state = 'suspended'; this.currentTime = 0; this.gains = []; made.push(this); }
    resume() { this.state = 'running'; return Promise.resolve(); }
    createGain() { const gain = { gain: new Param(), connected: true, connect() {}, disconnect() { this.connected = false; } }; this.gains.push(gain); return gain; }
    createMediaElementSource() { return { connect() {}, disconnect() { this.off = true; } }; }
    get destination() { return {}; }
  }
  const store = new Map();
  globalThis.location = { href: 'http://lib.local/', origin: 'http://lib.local' };
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  globalThis.document = {
    hidden: false,
    addEventListener() {},
    createElement: () => { let v = 1; return { get volume() { return v; }, set volume(x) { if (!locked) v = x; } }; },
  };
  globalThis.window = { AudioContext: Ctx, addEventListener: (type, fn) => { handlers[type] = fn; } };
  let n = 0;
  // Элемент: свой адрес, volume — как у Safari на iPhone (locked) или обычный
  const audio = (src = 'http://lib.local/a.mp3') => {
    let v = 1;
    n++;
    return { id: n, currentSrc: src, getAttribute: () => src, get volume() { return v; }, set volume(x) { if (!locked) v = x; } };
  };
  return { handlers, made, audio };
};

let seq = 0;
const load = async (opts) => {
  const env = setup(opts);
  const mod = await import(`../../src/soundLevel.js?v=${++seq}`);
  return { ...env, ...mod };
};

test('баланса «Голос / Музыка» нет: сохранённый rpg_sound_mix стирается при загрузке модуля', async () => {
  const env = setup({ locked: false });
  globalThis.localStorage.setItem('rpg_sound_mix', '-1');
  const mod = await import(`../../src/soundLevel.js?v=${++seq}`);
  assert.equal(globalThis.localStorage.getItem('rpg_sound_mix'), null);
  assert.equal(mod.mixOf, undefined);
  assert.ok(env);
});

test('громкость работает (компьютер): setLevel ставит volume, граф не нужен; затухание доходит до конца и зовёт done', async () => {
  const { setLevel, levelOf, fadeLevel, audio, made } = await load({ locked: false });
  const el = audio();
  setLevel(el, 0.4);
  assert.equal(el.volume, 0.4);
  assert.equal(levelOf(el), 0.4);
  setLevel(el, 7);
  assert.equal(el.volume, 1, 'выше 1 — режем');
  setLevel(el, Number.NaN);
  assert.equal(el.volume, 1, 'не число — полная громкость');
  assert.equal(made.length, 0, 'контекст Web Audio не создавался');
  await new Promise((ok) => { fadeLevel(el, 0, 120, ok); });
  assert.equal(el.volume, 0);
});

test('затухание на компьютере: «стоп» посреди — громкость остаётся где была, done не зовётся', async () => {
  const { setLevel, fadeLevel, audio } = await load({ locked: false });
  const el = audio();
  setLevel(el, 1);
  let done = 0;
  const stop = fadeLevel(el, 0, 400, () => { done++; });
  await new Promise((ok) => setTimeout(ok, 120));
  stop();
  const kept = el.volume;
  assert.ok(kept < 1 && kept > 0, `посреди затухания: ${kept}`);
  await new Promise((ok) => setTimeout(ok, 150));
  assert.equal(el.volume, kept);
  assert.equal(done, 0);
});

test('новое затухание посреди прежнего прерывает его: громкость идёт только в новую сторону, done — только у нового', async (t) => {
  for (const locked of [false, true]) {
    const { setLevel, levelOf, fadeLevel, handlers, made, audio } = await load({ locked });
    // Свои часы: шаг таймера, время страницы и контекста идут вместе
    let now = 0;
    t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
    const clock = t.mock.method(performance, 'now', () => now);
    const run = (ms) => { const way = []; for (let k = 0; k < ms; k += 50) { now += 50; if (made[0]) made[0].currentTime = now / 1000; t.mock.timers.tick(50); way.push(levelOf(el)); } return way; };
    if (locked) handlers.pointerdown();
    const el = audio();
    setLevel(el, 0);
    const done = [];
    fadeLevel(el, 1, 500, () => done.push('вверх'));
    assert.ok(Math.abs(run(200).at(-1) - 0.4) < 1e-9);
    fadeLevel(el, 0, 800, () => done.push('вниз'));
    const way = run(1000);
    assert.deepEqual(way, [...way].sort((x, y) => y - x), locked ? 'iPhone' : 'компьютер');
    assert.deepEqual([way.at(-1), done], [0, ['вниз']]);
    clock.mock.restore();
    t.mock.timers.reset();
  }
});

test('iPhone (volume только для чтения): без жеста элемент не подключаем, после жеста — узел громкости', async () => {
  const { setLevel, levelOf, handlers, made, audio } = await load({ locked: true });
  const el = audio();
  setLevel(el, 0.5);
  assert.equal(made.length, 0, 'контекст — только из жеста');
  assert.equal(levelOf(el), 0.5, 'просили 0,5 — помним, хоть volume и не слушается');
  assert.equal(el.volume, 1);
  handlers.pointerdown();
  assert.equal(made.length, 1);
  const el2 = audio();
  setLevel(el2, 0.5);
  assert.equal(made[0].gains.length, 1, 'узел громкости создан один');
  assert.equal(made[0].gains[0].gain.value, 0.5);
  assert.equal(el2.volume, 1, 'через узел, а не volume');
  assert.equal(levelOf(el2), 0.5);
  // Полная громкость подключённому — через его узел
  setLevel(el2, 1);
  assert.equal(levelOf(el2), 1);
});

test('iPhone: чужой адрес и поток не подключаем — они остаются на volume', async () => {
  const { setLevel, handlers, made, audio } = await load({ locked: true });
  handlers.pointerdown();
  const foreign = audio('http://cdn.other.net/a.mp3');
  setLevel(foreign, 0.3);
  assert.equal(foreign.volume, 1);
  const stream = audio();
  stream.srcObject = {};
  setLevel(stream, 0.3);
  assert.equal(stream.volume, 1);
  assert.equal(made[0].gains.length, 0, 'ни одного узла');
});

test('iPhone: затухание узла — ход громкости по времени контекста; «стоп» посреди оставляет уровень там, где застал', async () => {
  const { setLevel, levelOf, fadeLevel, handlers, made, audio } = await load({ locked: true });
  handlers.pointerdown();
  const el = audio();
  setLevel(el, 0.8);
  let done = 0;
  const stop = fadeLevel(el, 0, 1000, () => { done++; });
  assert.equal(levelOf(el), 0.8);
  made[0].currentTime = 0.5; // половина затухания
  assert.ok(Math.abs(levelOf(el) - 0.4) < 1e-9, `${levelOf(el)}`);
  stop();
  assert.ok(Math.abs(levelOf(el) - 0.4) < 1e-9, 'после «стоп» — где застало');
  await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(done, 0, 'остановленное затухание done не зовёт');
});

test('iPhone: setLevel посреди затухания отменяет его; release отключает узлы, дальше элемент на volume', async () => {
  const { setLevel, levelOf, fadeLevel, release, handlers, made, audio } = await load({ locked: true });
  handlers.pointerdown();
  const el = audio();
  setLevel(el, 0.8);
  fadeLevel(el, 0, 1000, () => {});
  made[0].currentTime = 0.25;
  setLevel(el, 0.9);
  assert.equal(levelOf(el), 0.9, 'затухание отменено');
  release(el);
  assert.equal(levelOf(el), 0.9);
  // После release узел не вернуть (второй createMediaElementSource бросает): звук идёт мимо графа, volume не ломается
  setLevel(el, 0.2);
  assert.equal(el.volume, 1);
  release(el); // повторный release — без ошибки
});
