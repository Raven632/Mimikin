import test from 'node:test';
import assert from 'node:assert/strict';
import { Gate, Shared, Bitmaps, deviceOf, limitsOf, abortError } from '../../src/galleryWork/work.js';
import { windowOf, windowSize, timingOf, makePlayer } from '../../src/galleryWork/player.js';
import { Urls } from '../../src/galleryWork/index.js';

// Очередь сети, общая работа, память разобранных картинок, окно кадров и плеер анимации (galleryWork) — без браузера

const MB = 1024 * 1024;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('deviceOf и бюджеты: телефон — iPhone, iPad (и iPadOS под видом Mac), Android; остальное — компьютер', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1';
  // Chrome на iPhone (CriOS) — WebKit, не Chromium
  assert.deepEqual(deviceOf(iphone, 5), { phone: true, appleTouch: true, blink: false, webkit: true });
  assert.deepEqual(deviceOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', 5), { phone: true, appleTouch: true, blink: false, webkit: true });
  assert.deepEqual(deviceOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', 0), { phone: false, appleTouch: false, blink: false, webkit: true });
  assert.deepEqual(deviceOf('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36', 5), { phone: true, appleTouch: false, blink: true, webkit: false });
  assert.deepEqual(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0', 0), { phone: false, appleTouch: false, blink: true, webkit: false });
  assert.deepEqual(deviceOf('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0', 0), { phone: false, appleTouch: false, blink: false, webkit: false });
  assert.equal(limitsOf(true).store, 300 * MB);
  assert.equal(limitsOf(false).store, 1024 * MB);
  assert.equal(limitsOf(true).player, 150 * MB);
  assert.equal(limitsOf(false).player, 600 * MB);
});

test('Gate: не больше max сразу, «high» раньше «low», отменённое уходит из очереди', async () => {
  const gate = new Gate(2);
  let now = 0, max = 0;
  const order = [];
  const job = (name) => async () => { now++; max = Math.max(max, now); order.push(name); await sleep(5); now--; return name; };
  const ctl = new AbortController();
  const all = [
    gate.run(job('a')), gate.run(job('b')),
    gate.run(job('low1'), { priority: 'low' }), gate.run(job('c')),
    gate.run(job('gone'), { priority: 'low', signal: ctl.signal }), gate.run(job('low2'), { priority: 'low' }),
  ];
  ctl.abort();
  const res = await Promise.allSettled(all);
  assert.equal(max, 2);
  assert.deepEqual(order, ['a', 'b', 'c', 'low1', 'low2']);
  assert.equal(res[4].reason.name, 'AbortError');
  assert.equal(gate.busy, 0);
  // Ошибка работы не держит место
  await assert.rejects(gate.run(async () => { throw new Error('сбой'); }), /сбой/);
  assert.equal(await gate.run(async () => 'ещё'), 'ещё');
});

test('Shared: одна работа на всех ждущих; ушёл один — работа идёт, ушли все — отменяется', async () => {
  const shared = new Shared();
  let started = 0, aborted = 0;
  const start = (sig) => { started++; return new Promise((resolve, reject) => { const t = setTimeout(() => resolve('готово'), 20); sig.addEventListener('abort', () => { clearTimeout(t); aborted++; reject(abortError()); }); }); };
  const c1 = new AbortController(), c2 = new AbortController();
  const p1 = shared.run('k', start, c1.signal);
  const p2 = shared.run('k', start, c2.signal);
  c1.abort();
  await assert.rejects(p1, (e) => e.name === 'AbortError');
  assert.equal(await p2, 'готово');
  assert.equal(started, 1);
  assert.equal(aborted, 0);
  // Ушли все, пока работа шла, — она отменена
  const c3 = new AbortController(), c4 = new AbortController();
  const p3 = shared.run('k2', start, c3.signal);
  const p4 = shared.run('k2', start, c4.signal);
  await sleep(2);
  c3.abort();
  c4.abort();
  await Promise.allSettled([p3, p4]);
  await sleep(1);
  assert.equal(started, 2);
  assert.equal(aborted, 1);
  // Ушли все, пока работа ещё не началась, — и не начиналась
  const c5 = new AbortController();
  const p5 = shared.run('k3', start, c5.signal);
  c5.abort();
  await assert.rejects(p5, (e) => e.name === 'AbortError');
  await sleep(1);
  assert.equal(started, 2);
  // После отмены — новая работа с нуля
  assert.equal(await shared.run('k2', start), 'готово');
  assert.equal(started, 3);
});

test('Bitmaps: сверх бюджета закрываются самые давние, кроме тех, что рисуются; новый не закрывается сразу', () => {
  const img = () => ({ closed: false, close() { this.closed = true; } });
  const b = new Bitmaps(100 * 4 * 3);   // три картинки 10×10
  const e1 = b.add('1', img(), 10, 10), e2 = b.add('2', img(), 10, 10), e3 = b.add('3', img(), 10, 10);
  e2.pins++;
  b.get('1');
  const e4 = b.add('4', img(), 10, 10);
  assert.equal(e3.closed, true, 'самый давний и не закреплён');
  assert.equal(e3.img.closed, true);
  assert.equal(e1.closed || e2.closed || e4.closed, false);
  const big = b.add('big', img(), 100, 100);
  assert.equal(big.closed, false, 'один больше бюджета — всё равно живёт, пока его ждут');
  assert.equal(e2.closed, false, 'закреплённый не тронут');
  assert.equal(e1.closed && e4.closed, true);
  b.trim(0);
  assert.equal(big.closed, true);
  assert.equal(b.total, 400);
});

test('окно кадров: по кругу показа, без повторов, первым — текущий; размер — из бюджета', () => {
  assert.deepEqual(windowOf({}, 8, 10, 4), [8, 9, 0, 1]);
  const a = { seq: [0, 1, 0, 2, 0, 3] };
  assert.deepEqual(windowOf(a, 1, 6, 3), [1, 0, 2]);
  assert.deepEqual(windowOf(a, 0, 6, 10), [0, 1, 2, 3]);
  assert.equal(windowSize(150 * MB, 1280 * 720 * 4), 42);
  assert.equal(windowSize(150 * MB, 5712 * 4284 * 4), 2, 'не меньше двух');
  assert.equal(windowSize(600 * MB, 64 * 64 * 4), 240, 'не больше 240');
  assert.equal(windowSize(150 * MB, 0), 3, 'размер ещё неизвестен');
  assert.deepEqual(timingOf({ seq: [0, 5, 1] }, 3), {});
  assert.deepEqual(timingOf({ seq: [0, 2, 1], delays: [1, 2, 3] }, 3), { seq: [0, 2, 1], delays: [1, 2, 3] });
});

// Подделка работы: кадр — «ImageBitmap» w×h с номером, приходит через ms; считаем живые (не закрытые) кадры. down(номер) — сбой сети
function fakeWork({ w = 100, h = 100, ms = 1, fail = null, never = null, down = null } = {}) {
  const live = new Set();
  const st = { live, max: 0, asked: [], recipes: 0 };
  st.call = (op, args, signal) => {
    if (op === 'recipes') { st.recipes++; return Promise.resolve(args.files.length); }
    st.asked.push(args.rel);
    return new Promise((resolve, reject) => {
      if (args.rel === never) return;
      const t = setTimeout(() => {
        if (args.rel === fail) { reject(new Error('не склеилось')); return; }
        if (down?.(Number(args.rel.split('/').pop()))) { reject(Object.assign(new Error('нет сети'), { net: true })); return; }
        const b = { width: w, height: h, i: Number(args.rel.split('/').pop()), close() { live.delete(b); } };
        live.add(b);
        st.max = Math.max(st.max, live.size);
        resolve(b);
      }, ms);
      signal?.addEventListener('abort', () => { clearTimeout(t); reject(abortError()); });
    });
  };
  return st;
}
const fakeCanvas = () => {
  // ops — что делали с холстом по порядку: стирание прежнего кадра должно идти перед каждым рисованием того же размера
  const c = { width: 0, height: 0, drawn: [], ops: [] };
  c.getContext = () => ({ drawImage: (b) => { c.drawn.push(b.i); c.ops.push('draw'); }, clearRect: () => c.ops.push('clear') });
  return c;
};
const frames = (n, cg = false) => Array.from({ length: n }, (_, i) => (cg ? `@cg/${i}` : `img/pictures/a/${i}`));

test('плеер: первый кадр сразу и на паузе, дальше по кругу в темпе; разобранных не больше окна; destroy закрывает всё', async () => {
  const work = fakeWork({ w: 100, h: 100 });
  const canvas = fakeCanvas();
  // Бюджет — на 4 кадра 100×100
  const p = makePlayer(canvas, { game: 'g', v: '1', files: frames(20), fps: 100 }, { call: work.call, budget: 100 * 100 * 4 * 4 });
  await sleep(30);
  assert.deepEqual(canvas.drawn, [0]);
  assert.equal(canvas.width, 100);
  p.play();
  await sleep(400);
  p.pause();
  const seen = canvas.drawn;
  assert.ok(seen.length >= 12, `кадров показано ${seen.length}`);
  // Кадр с прозрачностью не ложится на прошлый: первый рисуется на новом холсте (смена размера стёрла его), каждый следующий — после стирания
  assert.deepEqual(canvas.ops, ['draw', ...seen.slice(1).flatMap(() => ['clear', 'draw'])], 'перед каждым кадром холст стёрт');
  seen.forEach((f, k) => { if (k) assert.equal(f, (seen[k - 1] + 1) % 20, 'кадры подряд, по кругу'); });
  assert.ok(work.max <= 4, `разобрано сразу ${work.max}`);
  p.destroy();
  await sleep(10);
  assert.equal(work.live.size, 0);
});

test('плеер: порядок seq и задержки delays; seek — номер кадра; скорость делит задержки', async () => {
  const work = fakeWork();
  const canvas = fakeCanvas();
  const seq = [0, 1, 0, 2, 0, 3];
  const p = makePlayer(canvas, { game: 'g', files: frames(4), seq, delays: [10, 10, 10, 10, 10, 10], fps: 1 }, { call: work.call, budget: 10 * MB });
  p.play();
  await sleep(200);
  p.pause();
  const seen = canvas.drawn;
  assert.ok(seen.length >= 8, `показов ${seen.length}`);
  seen.forEach((f, k) => assert.equal(f, seq[k % seq.length]));
  // fps 1 без своих задержек ждали бы секунду; seek ставит выбранный кадр сразу
  const qc = fakeCanvas();
  const q = makePlayer(qc, { game: 'g', files: frames(4), seq, fps: 1 }, { call: work.call, budget: 10 * MB });
  await sleep(20);
  q.seek(3);
  assert.equal(qc.drawn.at(-1), 3);
  q.setSpeed(50);
  q.play();
  await sleep(150);
  q.destroy();
  assert.ok(qc.drawn.length >= 5, `при скорости ×50 показов ${qc.drawn.length}`);
  assert.deepEqual(qc.drawn.slice(2, 5), [0, 1, 0], 'после seek(3) — дальше по seq');
  p.destroy();
});

test('плеер: seek с показом — кадр с повторами в seq встаёт на выбранный показ, а не на первый', async () => {
  const work = fakeWork();
  const seq = [0, 1, 0, 2, 0, 3];
  const frames4 = frames(4);
  const at = [];
  const c = fakeCanvas();
  const p = makePlayer(c, { game: 'g', files: frames4, seq, fps: 1, onFrame: (i, pos) => at.push([i, pos]) }, { call: work.call, budget: 10 * MB });
  await sleep(20);
  // Показ 4 — кадр 0 (третий его показ): дальше идёт показ 5 (кадр 3), а не показ 1 (кадр 1)
  p.seek(0, 4);
  assert.deepEqual(at.at(-1), [0, 4]);
  p.setSpeed(50);
  p.play();
  await sleep(60);
  p.pause();
  assert.deepEqual(at[at.findIndex(([, pos]) => pos === 4) + 1], [3, 5]);
  // Показ не того кадра — как без него: первый показ кадра
  p.seek(2, 4);
  assert.deepEqual(at.at(-1), [2, 3]);
  p.destroy();
});

test('плеер: следующего кадра нет — onStall(true), пришёл — onStall(false); кадр не склеился — onError и пауза', async () => {
  const stalls = [];
  const work = fakeWork({ never: 'img/pictures/a/2' });
  const p = makePlayer(fakeCanvas(), { game: 'g', files: frames(5), fps: 100, onStall: (on) => stalls.push(on) }, { call: work.call, budget: 10 * MB });
  await sleep(20);
  p.play();
  await sleep(150);
  assert.deepEqual(stalls, [true]);
  p.destroy();
  const errors = [];
  const warned = [];
  const bad = fakeWork({ fail: 'img/pictures/a/1' });
  const canvas = fakeCanvas();
  const q = makePlayer(canvas, { game: 'g', files: frames(5), fps: 100, onError: (e, i) => errors.push(i) }, { call: bad.call, budget: 10 * MB, warn: (g) => warned.push(g) });
  q.play();
  await sleep(100);
  assert.deepEqual(errors, [1]);
  assert.deepEqual(warned, ['g']);
  assert.deepEqual(canvas.drawn, [0], 'встал на последнем готовом');
  q.destroy();
});

test('плеер: один кадр не приходит из-за сети — повторы с паузой, потом анимация идёт мимо него; вернулся — снова на месте', async (t) => {
  let gone = true;
  const work = fakeWork({ down: (i) => gone && i === 2 });
  const canvas = fakeCanvas();
  const errors = [];
  const p = makePlayer(canvas, { game: 'g', files: frames(5), fps: 100, onError: (e, i) => errors.push(i) }, { call: work.call, budget: 10 * MB });
  t.after(() => p.destroy());
  p.play();
  await sleep(200);
  // Повтор ещё ждёт паузу: анимация стоит перед пропавшим кадром
  assert.deepEqual(canvas.drawn, [0, 1]);
  await sleep(2400);
  assert.deepEqual(errors, []);
  const asked = work.asked.filter((r) => r.endsWith('/2')).length;
  assert.ok(asked >= 3, `кадр просили ${asked}`);
  assert.deepEqual(canvas.drawn.slice(0, 8), [0, 1, 3, 4, 0, 1, 3, 4], 'на его месте — прежний');
  gone = false;
  await sleep(300);
  assert.ok(canvas.drawn.slice(-12).includes(2), 'вернулся');
});

test('плеер: сеть пропала совсем — onError после повторов, один раз, и при коротком альбоме; закрыли в паузе — ничего не просит', async (t) => {
  const run = (n, down) => {
    const st = { errors: [], work: fakeWork({ down }), canvas: fakeCanvas() };
    st.p = makePlayer(st.canvas, { game: 'g', files: frames(n), fps: 100, w: 100, h: 100, onError: (e) => st.errors.push(!!e.net) }, { call: st.work.call, budget: 10 * MB });
    t.after(() => st.p.destroy());
    return st;
  };
  let up = true;
  // Длинная и короткая с самого начала; длинная, у которой связь пропала на ходу
  const all = [run(20, () => true), run(5, () => true), run(2, () => true), run(600, () => !up)];
  all.forEach((x) => x.p.play());
  await sleep(300);
  up = false;
  assert.deepEqual(all.map((x) => x.errors), [[], [], [], []], 'короткий обрыв ещё не ошибка');
  await sleep(6500);
  assert.deepEqual(all.map((x) => x.errors), [[true], [true], [true], [true]]);
  assert.ok(all[3].canvas.drawn.length > 200, 'что успело прийти — показано');
  const asked = all.map((x) => x.work.asked.length);
  const shut = run(20, () => true);
  await sleep(50);
  shut.p.destroy();
  const n = shut.work.asked.length;
  await sleep(700);
  assert.equal(shut.work.asked.length, n);
  assert.deepEqual(all.map((x) => x.work.asked.length), asked, 'вставший плеер сеть больше не трогает');
});

// Кадры большие (в памяти помещается шесть), отказы вразброс, анимация длинная: впереди всегда есть кадр, который только что спросили, —
// «впереди нет ни одного» не наступало бы никогда, и плеер молча стоял бы минутами
test('плеер: длинная анимация из больших кадров, связь пропала на ходу — onError за секунды, а не через круг', async (t) => {
  let up = true;
  const work = fakeWork({ down: () => !up });
  const call = async (op, args, signal) => { if (!up) await sleep(Math.random() * 300); return work.call(op, args, signal); };
  const errors = [];
  const p = makePlayer(fakeCanvas(), { game: 'g', files: frames(600), fps: 25, w: 2000, h: 2000, onError: (e) => errors.push(!!e.net) }, { call, budget: 100 * MB });
  t.after(() => p.destroy());
  p.play();
  await sleep(300);
  up = false;
  for (let i = 0; i < 120 && !errors.length; i++) await sleep(100);
  assert.deepEqual(errors, [true]);
});

test('плеер на паузе: выбрали пропавший кадр — его просят снова, а не пришёл — onError (на экране был бы чужой кадр)', async (t) => {
  let gone = true;
  const work = fakeWork({ down: (i) => gone && i === 2 });
  const canvas = fakeCanvas();
  const errors = [];
  const p = makePlayer(canvas, { game: 'g', files: frames(5), fps: 100, onError: (e, i) => errors.push(i) }, { call: work.call, budget: 10 * MB });
  t.after(() => p.destroy());
  p.play();
  await sleep(2500);
  p.pause();
  assert.ok(!canvas.drawn.includes(2) && canvas.drawn.length > 4, 'идёт мимо пропавшего');
  gone = false;
  p.seek(2);
  await sleep(50);
  assert.equal(canvas.drawn.at(-1), 2, 'пришёл — на экране');
  assert.deepEqual(errors, []);
  gone = true;
  const q = makePlayer(fakeCanvas(), { game: 'g', files: frames(5), fps: 100, onError: (e, i) => errors.push(i) }, { call: work.call, budget: 10 * MB });
  t.after(() => q.destroy());
  q.seek(2);
  await sleep(2500);
  assert.deepEqual(errors, [2]);
});

test('плеер: экран обновляется реже кадров — на холст ложится только последний кадр к обновлению, onFrame — на каждый', async () => {
  const slow = 40;
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, slow);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  try {
    const work = fakeWork();
    const canvas = fakeCanvas();
    const shown = [];
    const p = makePlayer(canvas, { game: 'g', files: frames(50), fps: 200, onFrame: (i) => shown.push(i) }, { call: work.call, budget: 10 * MB });
    await sleep(20);
    // Первый кадр — сразу: размер холста нужен окну в onFrame
    assert.deepEqual(canvas.drawn, [0]);
    assert.equal(canvas.width, 100);
    p.play();
    await sleep(300);
    p.pause();
    assert.ok(shown.length >= 20, `onFrame ${shown.length}`);
    assert.ok(canvas.drawn.length <= Math.ceil(300 / slow) + 2, `на холст ${canvas.drawn.length} из ${shown.length}`);
    // Закрыли до обновления экрана — последний кадр всё равно на холсте
    p.seek(7);
    p.destroy();
    assert.equal(canvas.drawn.at(-1), 7);
  } finally {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  }
});

test('плеер склеек: рецепты заранее пачками, а не по запросу на кадр', async () => {
  const work = fakeWork();
  const p = makePlayer(fakeCanvas(), { game: 'g', files: frames(600, true), fps: 1000 }, { call: work.call, budget: 10 * MB });
  await sleep(20);
  assert.equal(work.recipes, 2, 'первые 256 и следующие — заранее');
  p.destroy();
});

test('Urls: тот же адрес на тот же ключ; сверх бюджета давние адреса отпускаются — не сразу и не с экрана', () => {
  const revoked = [];
  const real = URL.revokeObjectURL;
  URL.revokeObjectURL = (u) => { revoked.push(u); real.call(URL, u); };
  try {
    let t = 0;
    const onScreen = new Set();
    const urls = new Urls(10, { now: () => t, holdMs: 1000, shown: (u) => onScreen.has(u) });
    const a = urls.add('a', new Blob(['12345']));
    assert.equal(urls.add('a', new Blob(['12345'])), a);
    assert.equal(urls.get('a'), a);
    const b = urls.add('b', new Blob(['12345']));
    urls.get('a');
    const c = urls.add('c', new Blob(['123']));
    // Вытеснен — но адрес только что могли отдать окну: живёт ещё holdMs
    assert.deepEqual(revoked, []);
    assert.equal(urls.get('b'), '');
    assert.ok(urls.get('a') && urls.get('c') && c);
    // Отлежал своё — отозван; тот, что на экране, — нет, пока его там видно
    onScreen.add(a);
    t = 2000;
    urls.add('d', new Blob(['12345']));
    assert.deepEqual(revoked, [b]);
    t = 4000;
    urls.sweep();
    assert.deepEqual(revoked, [b]);
    onScreen.delete(a);
    urls.sweep();
    assert.deepEqual(revoked, [b, a]);
    clearTimeout(urls.timer);
  } finally {
    URL.revokeObjectURL = real;
  }
});

test('плеер: клип «один раз» встаёт на последнем кадре и зовёт onEnd; клип из одного кадра — картинка без таймера', async () => {
  const work = fakeWork();
  const canvas = fakeCanvas();
  let ended = 0;
  const p = makePlayer(canvas, { game: 'g', files: frames(4), fps: 200, once: true, onEnd: () => { ended++; } }, { call: work.call, budget: 10 * MB });
  p.play();
  await sleep(200);
  assert.deepEqual(canvas.drawn, [0, 1, 2, 3], 'один круг и стоп');
  assert.equal(ended, 1);
  p.destroy();
  const still = fakeCanvas();
  const q = makePlayer(still, { game: 'g', files: frames(1), fps: 200 }, { call: work.call, budget: 10 * MB });
  q.play();
  await sleep(80);
  assert.deepEqual(still.drawn, [0], 'кадр один раз, без перерисовки по кругу');
  q.destroy();
});

test('плеер: клип «один раз» с порядком A B A после остановки играется заново — seek(0, 0) возвращает на первый показ', async () => {
  const work = fakeWork();
  const canvas = fakeCanvas();
  let ended = 0;
  // Первый и последний показ — один файл: без явного «at» seek оставил бы плеер на последней позиции, и play() сразу встал бы
  const p = makePlayer(canvas, { game: 'g', files: frames(2), seq: [0, 1, 0], delays: [1, 1, 1], fps: 200, once: true, onEnd: () => { ended++; } }, { call: work.call, budget: 10 * MB });
  p.play();
  await sleep(200);
  assert.deepEqual(canvas.drawn, [0, 1, 0]);
  assert.equal(ended, 1);
  p.seek(0, 0);
  p.play();
  await sleep(200);
  assert.deepEqual(canvas.drawn, [0, 1, 0, 0, 1, 0], 'второй круг целиком');
  assert.equal(ended, 2);
  p.destroy();
});

test('Urls: окна закрыли — отпускаются все, кроме того, что ещё на экране; вытесненный адрес окну больше не отдаётся', () => {
  const revoked = [];
  const real = URL.revokeObjectURL;
  URL.revokeObjectURL = (u) => { revoked.push(u); real.call(URL, u); };
  try {
    let t = 0;
    const onScreen = new Set();
    const urls = new Urls(100, { now: () => t, holdMs: 1000, shown: (u) => onScreen.has(u) });
    const [a, b] = ['a', 'b'].map((k) => urls.add(k, new Blob(['12345'])));
    assert.deepEqual([urls.alive(a), urls.alive('blob:чужой')], [true, false]);
    onScreen.add(b);
    urls.clear();
    assert.deepEqual([urls.total, urls.get('a'), urls.alive(a)], [0, '', false]);
    assert.deepEqual(revoked, [], 'картинка ещё гаснет');
    t = 1000;
    urls.sweep();
    assert.deepEqual(revoked, [a]);
    // Открыли снова — новый адрес, со старым не путается
    const again = urls.add('a', new Blob(['12345']));
    assert.ok(again !== a && urls.alive(again));
    onScreen.clear();
    urls.sweep();
    assert.deepEqual(revoked, [a, b]);
  } finally {
    URL.revokeObjectURL = real;
  }
});
