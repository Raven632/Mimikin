import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { WAITS, wait, whyNot, loadPicture, loadPart, Lost } from '../../src/galleryNet.js';
import { LOST_MS } from '../../src/netWaits.js';
import { uniqueKeys } from '../../src/uniqueKeys.js';
import { saveFav, FAV_MS } from '../../src/favSave.js';
import ru from '../../src/locales/ru.js';

// Картинка просмотра при сбое сети (galleryNet.js), сердечко (favSave.js) и ключи плиток (uniqueKeys.js) — без браузера: Image и fetch
// подставные

// Что ответит картинка: очередь исходов (true — открылась); 'hang' — не отвечает, пока не снимут адрес
let answers = [];
let made = [];
globalThis.Image = class {
  constructor() { made.push(this); this.how = answers.length ? answers.shift() : false; this.urls = []; }
  set src(v) { this.urls.push(v); if (!v) this.no?.(new Error('снята')); }
  decode() {
    if (this.how === 'hang') return new Promise((ok, no) => { this.no = no; });
    return this.how ? Promise.resolve() : Promise.reject(new Error('не открылась'));
  }
};
let heads = [];
let reply = () => new Response(null, { status: 503 });
globalThis.fetch = async (url, init = {}) => { heads.push([init.method || 'GET', url]); return reply(url, init); };
beforeEach(() => { answers = []; made = []; heads = []; reply = () => new Response(null, { status: 503 }); });

test('whyNot: файла нет (404, 410), сервер не ответил или ответил ошибкой, ответил — но не картинка; без тела', async () => {
  for (const [status, why] of [[404, 'gone'], [410, 'gone'], [500, 'net'], [503, 'net'], [401, 'net'], [200, 'bad']]) {
    reply = () => new Response(null, { status });
    assert.equal(await whyNot('/p.png'), why, String(status));
  }
  reply = () => { throw new TypeError('Failed to fetch'); };
  assert.equal(await whyNot('/p.png'), 'net');
  assert.ok(heads.every(([m]) => m === 'HEAD'));
  heads = [];
  assert.equal(await whyNot('blob:x'), 'bad', 'у адреса устройства спрашивать некого');
  assert.deepEqual(heads, []);
});

test('loadPicture: сбой сети повторяется с паузами и конечное число раз; пришла — та же картинка', async () => {
  answers = [false, false, true];
  assert.equal(await loadPicture('/p.png', { waits: [1, 1] }), made[2]);
  answers = [];
  made = [];
  await assert.rejects(loadPicture('/p.png', { waits: [1, 1] }), (e) => e.why === 'net');
  assert.equal(made.length, 3, 'первая попытка и два повтора');
  assert.equal(WAITS.length, 2);
});

test('loadPicture: 404 не повторяется; без повторов (сосед) сервер о причине не спрашивают', async () => {
  reply = () => new Response(null, { status: 404 });
  await assert.rejects(loadPicture('/p.png', { waits: [1, 1] }), (e) => e.why === 'gone');
  assert.equal(made.length, 1);
  heads = [];
  await assert.rejects(loadPicture('/p.png', { waits: [] }), (e) => e.why === 'net');
  assert.deepEqual(heads, []);
});

test('loadPicture: больше не нужна — загрузка обрывается, повторов нет; в паузе — тоже', async () => {
  answers = ['hang'];
  const ctl = new AbortController();
  const p = loadPicture('/p.png', { signal: ctl.signal });
  ctl.abort();
  await assert.rejects(p, (e) => e.name === 'AbortError');
  assert.deepEqual(made[0].urls, ['/p.png', ''], 'адрес снят — место в очереди браузера свободно');
  const two = new AbortController();
  const q = loadPicture('/p.png', { signal: two.signal, waits: [60000] });
  setTimeout(() => two.abort(), 20);
  await assert.rejects(q, (e) => e.name === 'AbortError');
  assert.equal(made.length, 2);
  await assert.rejects(wait(60000, two.signal), (e) => e.name === 'AbortError');
});

test('loadPart: длинная ветка сцены — сбой сети и ошибка сервера повторяются, конечное число раз; 404 — ветки больше нет, повторов нет', async () => {
  const steps = [{ k: 'say', text: 'L1' }];
  let n = 0;
  // Сначала сеть лежит, потом сервер отвечает ошибкой, потом — веткой
  reply = () => { n += 1; if (n === 1) throw new TypeError('Failed to fetch'); return n === 2 ? { ok: false, status: 502 } : { ok: true, status: 200, json: async () => ({ steps }) }; };
  assert.deepEqual(await loadPart('/x', [0, 0]), steps);
  assert.equal(n, 3);
  n = 0;
  reply = () => { n += 1; throw new TypeError('Failed to fetch'); };
  await assert.rejects(loadPart('/x', [0, 0]), { why: 'net' });
  assert.equal(n, 3);
  n = 0;
  reply = () => { n += 1; return { ok: false, status: 404 }; };
  await assert.rejects(loadPart('/x', [0, 0]), { why: 'gone' });
  assert.equal(n, 1);
  // Ответ без шагов — не ветка
  reply = () => ({ ok: true, status: 200, json: async () => ({ error: 'нет' }) });
  await assert.rejects(loadPart('/x', []), { why: 'net' });
});

test('Lost: пропавший из-за сети просим снова через LOST_MS, удалённый — никогда; «Ещё раз» забывает первых', () => {
  let t = 0;
  const lost = new Lost(() => t);
  lost.add('a', 'net');
  lost.add('b', 'gone');
  assert.deepEqual([lost.early('a'), lost.early('b'), lost.early('c')], [true, true, false]);
  t = LOST_MS;
  assert.deepEqual([lost.early('a'), lost.early('b'), lost.has('a')], [false, true, true]);
  assert.deepEqual([lost.why(['a', 'b']), lost.why(['b'])], ['net', 'gone']);
  lost.again();
  assert.deepEqual([lost.has('a'), lost.has('b')], [false, true]);
});

test('uniqueKeys: первый под своим именем, повторы — с номером, одинаковых нет', () => {
  assert.deepEqual(uniqueKeys(['a', 'b', 'a', 'a']), ['a', 'b', 'a\n#1', 'a\n#2']);
  assert.deepEqual(uniqueKeys([]), []);
});

const item = (file) => ({ game: 'g', file, kind: 'cg' });
test('сердечко: поставить и снять — своим запросом; ошибка — с кодом', async () => {
  reply = () => new Response('{}', { status: 200 });
  assert.deepEqual(await saveFav(ru, true, item('a b.png')), { ok: true, status: 200 });
  assert.deepEqual(await saveFav(ru, false, item('a b.png')), { ok: true, status: 200 });
  assert.deepEqual(heads, [['PUT', '/api/favorites'], ['DELETE', '/api/favorites?game=g&f=a%20b.png']]);
  reply = () => new Response('{}', { status: 500 });
  assert.deepEqual(await saveFav(ru, true, item('a')), { ok: false, status: 500 });
  reply = () => { throw new TypeError('Failed to fetch'); };
  assert.deepEqual(await saveFav(ru, true, item('a')), { ok: false, status: 0 });
});

test('сердечко: запрос завис — обрывается в срок, и то же сердечко снова нажимается; пока он идёт, второй такой же не уходит', async () => {
  reply = (url, init) => new Promise((ok, no) => { init.signal.addEventListener('abort', () => no(new DOMException('', 'AbortError'))); });
  const first = saveFav(ru, true, item('a'), { ms: 30 });
  assert.deepEqual(await saveFav(ru, false, item('a')), { ok: false, status: 0 });
  assert.equal(heads.length, 1);
  const other = saveFav(ru, true, item('b'), { ms: 30 });
  assert.equal(heads.length, 2, 'другая картинка не ждёт');
  assert.deepEqual(await first, { ok: false, status: 0 });
  await other;
  reply = () => new Response('{}', { status: 200 });
  assert.equal((await saveFav(ru, true, item('a'))).ok, true);
  assert.ok(FAV_MS >= 5000 && FAV_MS <= 10000);
});
