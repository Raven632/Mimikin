import test from 'node:test';
import assert from 'node:assert/strict';
import { Lru, createStore, measure, sizeOf, wipe } from '../../src/galleryWork/store.js';
import { keepOf } from '../../src/galleryWork/work.js';

// Хранилище галереи на устройстве (galleryWork/store.js): учёт по давности, бюджет в байтах, сбой базы — без хранилища.
// IndexedDB в node нет: база — подделка в памяти с тем же видом, что idbBackend

function memoryBackend({ failOpen = false, failPut = false, exists = true, failClear = false } = {}) {
  const files = new Map(), meta = new Map();
  const calls = { get: 0, put: 0, del: 0, touch: 0, open: 0, clear: 0, close: 0 };
  return {
    files, meta, calls,
    async exists() { return exists; },
    async open() { calls.open++; if (failOpen) throw new Error('приватное окно'); },
    async clear() { calls.clear++; if (failClear) throw new Error('база закрыта'); files.clear(); meta.clear(); },
    close() { calls.close++; },
    async metas() { return [...meta].map(([key, m]) => ({ ...m, key })); },
    async get(key) { calls.get++; return files.get(key); },
    async put(key, value, m) {
      calls.put++;
      if (failPut) throw Object.assign(new Error('квота'), { name: 'QuotaExceededError' });
      files.set(key, structuredClone(value));
      meta.set(key, { ...m });
    },
    async del(keys) { calls.del++; for (const k of keys) { files.delete(k); meta.delete(k); } },
    async touch(list) { calls.touch++; for (const { key, meta: m } of list) meta.set(key, { ...m }); },
  };
}

const bytes = (n, fill = 1) => new Uint8Array(n).fill(fill).buffer;
let clock = 1000;
const now = () => ++clock;

test('Lru: порядок по давности, «брали» — в конец, выселение до цели', () => {
  const l = new Lru(100);
  l.add('a', { size: 40, at: 1 });
  l.add('b', { size: 40, at: 2 });
  l.add('c', { size: 40, at: 3 });
  assert.equal(l.total, 120);
  assert.deepEqual(l.overflow(), ['a']);
  l.touch('a', 4);
  assert.deepEqual(l.overflow(), ['b']);
  assert.deepEqual(l.overflow(50), ['b', 'c']);
  l.add('b', { size: 10, at: 5 });
  assert.equal(l.total, 90);
  assert.deepEqual([...l.items.keys()], ['c', 'a', 'b']);
  assert.equal(l.remove('zz'), null);
  assert.equal(l.touch('zz', 1), null);
});

test('createStore: значения — ArrayBuffer и тип; сверх бюджета уходит самое давнее (с запасом), взятое недавно остаётся', async () => {
  const be = memoryBackend();
  const st = createStore({ backend: be, budget: 1000, now, touchMs: 5 });
  await st.put('raw:g:1:a', { buf: bytes(90, 1), type: 'image/png' }, { game: 'g', v: '1' });
  await st.put('raw:g:1:b', { buf: bytes(90, 2), type: 'image/png' }, { game: 'g', v: '1' });
  for (let i = 0; i < 8; i++) await st.put(`raw:g:1:f${i}`, { buf: bytes(90, 3), type: 'image/webp' }, { game: 'g', v: '1' });
  assert.equal(st.lru.total, 900);
  // a взяли — b теперь самое давнее
  const a = await st.get('raw:g:1:a');
  assert.ok(a.buf instanceof ArrayBuffer);
  assert.equal(a.type, 'image/png');
  assert.equal(new Uint8Array(a.buf)[0], 1);
  await st.put('raw:g:1:big', { buf: bytes(95, 4), type: 'image/png' }, { game: 'g', v: '1' });
  await st.put('raw:g:1:big2', { buf: bytes(95, 4), type: 'image/png' }, { game: 'g', v: '1' });
  assert.ok(st.lru.total <= 1000);
  assert.ok(st.lru.total <= 900, 'чистим с запасом, а не по файлу');
  assert.equal(await st.get('raw:g:1:b'), null, 'b — самое давнее — ушло');
  assert.ok(await st.get('raw:g:1:a'), 'a брали недавно — осталось');
  assert.equal(be.files.has('raw:g:1:b'), false, 'из базы тоже');
  assert.equal(be.meta.has('raw:g:1:b'), false);
  // Отметка «брали» — пачкой в meta
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(be.calls.touch >= 1);
  assert.ok(be.meta.get('raw:g:1:a').at > be.meta.get('raw:g:1:f7').at);
});

test('createStore: файл больше десятой части бюджета не кладём; нет в учёте — в базу не ходим', async () => {
  const be = memoryBackend();
  const st = createStore({ backend: be, budget: 1000, now });
  await st.put('cg:g:1:@cg/x', { buf: bytes(101), type: 'image/png' }, { game: 'g', v: '1' });
  assert.equal(be.calls.put, 0);
  await st.ready;
  assert.equal(await st.get('cg:g:1:@cg/x'), null);
  assert.equal(be.calls.get, 0);
  await st.put('cg:g:1:@cg/y', { buf: bytes(0), type: 'image/png' });
  assert.equal(be.calls.put, 0, 'пустое не кладём');
});

test('createStore: учёт поднимается из базы при открытии и сразу ужимается под бюджет (на телефоне он меньше)', async () => {
  const be = memoryBackend();
  for (let i = 0; i < 10; i++) {
    be.files.set(`raw:g:1:${i}`, { buf: bytes(100), type: 'image/png', at: i, size: 100 });
    be.meta.set(`raw:g:1:${i}`, { size: 100, at: 100 - i, game: 'g', v: '1' });
  }
  const st = createStore({ backend: be, budget: 500, now });
  await st.ready;
  assert.ok(st.lru.total <= 500);
  // Самые давние по at — с большими номерами
  assert.ok(be.files.has('raw:g:1:0'));
  assert.equal(be.files.has('raw:g:1:9'), false);
  // Запись без файла (удалила другая вкладка) — промах и уход из учёта
  be.files.delete('raw:g:1:0');
  assert.equal(await st.get('raw:g:1:0'), null);
  await st.put('x', { buf: bytes(1), type: 'image/png' });
  assert.equal(st.lru.has('raw:g:1:0'), false);
});

test('createStore: пока учёт поднимается, get уже читает базу; «брали» попадает в учёт после', async () => {
  const be = memoryBackend();
  be.files.set('raw:g:1:a', { buf: bytes(10, 5), type: 'image/png', at: 1, size: 10 });
  be.meta.set('raw:g:1:a', { size: 10, at: 1, game: 'g', v: '1' });
  be.meta.set('raw:g:1:b', { size: 10, at: 2, game: 'g', v: '1' });
  be.files.set('raw:g:1:b', { buf: bytes(10, 6), type: 'image/png', at: 2, size: 10 });
  let release;
  const slow = new Promise((r) => { release = r; });
  const metas = be.metas;
  be.metas = async () => { await slow; return metas(); };
  const st = createStore({ backend: be, budget: 1000, now, touchMs: 5 });
  const got = await st.get('raw:g:1:a');
  assert.equal(new Uint8Array(got.buf)[0], 5, 'не дожидаясь учёта');
  assert.equal(await st.get('raw:g:1:zz'), null);
  assert.equal(st.lru.items.size, 0);
  release();
  await st.ready;
  await new Promise((r) => setTimeout(r, 0));
  // a брали — теперь она последняя по давности
  assert.deepEqual([...st.lru.items.keys()], ['raw:g:1:b', 'raw:g:1:a']);
  const n = be.calls.get;
  assert.equal(await st.get('raw:g:1:zz'), null);
  assert.equal(be.calls.get, n, 'учёт поднят — за тем, чего нет, в базу не ходим');
});

test('createStore: dropOther убирает прежние версии игры, чужие игры не трогает', async () => {
  const be = memoryBackend();
  const st = createStore({ backend: be, budget: 10000, now });
  await st.put('raw:g:1:a', { buf: bytes(10), type: 'image/png' }, { game: 'g', v: '1' });
  await st.put('raw:g:2:a', { buf: bytes(10), type: 'image/png' }, { game: 'g', v: '2' });
  await st.put('raw:h:1:a', { buf: bytes(10), type: 'image/png' }, { game: 'h', v: '1' });
  await st.dropOther('g', '2');
  assert.deepEqual([...be.files.keys()].sort(), ['raw:g:2:a', 'raw:h:1:a']);
  assert.equal(st.lru.total, 20);
});

test('createStore: база не открылась (приватное окно) или кончилась квота — без хранилища, без ошибок', async () => {
  const st = createStore({ backend: memoryBackend({ failOpen: true }), budget: 1000, now });
  await st.put('a', { buf: bytes(10), type: 'image/png' });
  assert.equal(await st.get('a'), null);
  assert.equal(st.isBroken(), true);
  const be = memoryBackend({ failPut: true });
  const full = createStore({ backend: be, budget: 1000, now });
  for (let i = 0; i < 5; i++) await full.put(`k${i}`, { buf: bytes(10), type: 'image/png' });
  assert.equal(be.calls.put, 3, 'после трёх сбоев подряд — больше не пробуем');
  assert.equal(full.isBroken(), true);
  assert.equal(await full.get('k0'), null);
  const none = createStore({ backend: null, budget: 1000 });
  assert.equal(await none.get('a'), null);
  await none.put('a', { buf: bytes(1), type: 'image/png' });
});

test('F2: dropOther с правилом work.js (keepOf): версия B~p2 оставляет файлы версии B, склейки прежних версий уходят', async () => {
  const be = memoryBackend();
  const st = createStore({ backend: be, budget: 10000, now });
  const put = (key, v, game = 'g') => st.put(key, { buf: bytes(10), type: 'image/png' }, { game, v });
  await put('raw:g:B:a', 'B');
  await put('tile:g:B:img/a.png', 'B');
  await put('cg:g:B:@cg/x', 'B');
  await put('tile:g:B:@cg/x', 'B');
  await put('cg:g:B~p1:@cg/x', 'B~p1');
  await put('cg:g:B~p2:@cg/x', 'B~p2');
  await put('tile:g:B~p2:@cg/x', 'B~p2');
  await put('raw:g:A:a', 'A');
  await put('cg:h:B~p1:@cg/x', 'B~p1', 'h');
  await st.dropOther('g', keepOf('B~p2'));
  assert.deepEqual([...be.files.keys()].sort(), ['cg:g:B~p2:@cg/x', 'cg:h:B~p1:@cg/x', 'raw:g:B:a', 'tile:g:B:img/a.png', 'tile:g:B~p2:@cg/x']);
  // Старый сервер (версия без «~») — правило то же, что прежняя строка: остаётся только эта версия
  await st.dropOther('g', keepOf('C'));
  assert.deepEqual([...be.files.keys()], ['cg:h:B~p1:@cg/x']);
});

test('clear: хранилище и учёт пусты; записанное до очистки уходит, после — остаётся и считается', async () => {
  const be = memoryBackend();
  const st = createStore({ backend: be, budget: 1000, now });
  await st.put('raw:g:1:a', { buf: bytes(90), type: 'image/png' }, { game: 'g', v: '1' });
  await st.put('raw:g:1:b', { buf: bytes(40), type: 'image/png' }, { game: 'g', v: '1' });
  // Запись другой вкладки: в базе есть, учёт этой вкладки её не знает — уходит тоже
  be.files.set('raw:h:1:z', { buf: bytes(30), type: 'image/png' });
  be.meta.set('raw:h:1:z', { size: 30, at: 1, game: 'h', v: '1' });
  assert.equal(await measure(be), 160);
  // Запись, поставленная в очередь до очистки, и запись после неё — по порядку очереди
  const early = st.put('raw:g:1:c', { buf: bytes(10), type: 'image/png' }, { game: 'g', v: '1' });
  const cleared = st.clear();
  const late = st.put('raw:g:1:d', { buf: bytes(20), type: 'image/png' }, { game: 'g', v: '1' });
  await Promise.all([early, cleared, late]);
  assert.deepEqual([...be.files.keys()], ['raw:g:1:d']);
  assert.equal(st.lru.total, 20);
  assert.deepEqual([...st.lru.items.keys()], ['raw:g:1:d']);
  assert.equal(await measure(be), 20);
  // Стёртое — null (картинка придёт с сервера), и его можно положить снова
  assert.equal(await st.get('raw:g:1:a'), null);
  await st.put('raw:g:1:a', { buf: bytes(90, 7), type: 'image/png' }, { game: 'g', v: '1' });
  assert.equal(new Uint8Array((await st.get('raw:g:1:a')).buf)[0], 7);
  assert.equal(st.lru.total, 110);
});

test('clear: другая вкладка очистила базу мимо учёта — get отдаёт null и забывает запись, учёт снова верный', async () => {
  const be = memoryBackend();
  const st = createStore({ backend: be, budget: 1000, now });
  await st.put('a', { buf: bytes(50), type: 'image/png' }, { game: 'g', v: '1' });
  await wipe(be);
  assert.equal(st.lru.total, 50, 'учёт этой вкладки ещё помнит');
  assert.equal(await st.get('a'), null);
  await st.put('b', { buf: bytes(10), type: 'image/png' }, { game: 'g', v: '1' });
  assert.equal(st.lru.has('a'), false);
  assert.equal(st.lru.total, 10);
});

test('measure и wipe: сумма размеров учёта; базы нет — 0 и её не открываем; не открылась — null; связь закрывают', async () => {
  assert.equal(sizeOf([{ key: 'a', size: 5 }, { key: 'b', size: 0 }, { size: 9 }, null, { key: 'c', size: -1 }, { key: 'd', size: 7 }]), 12);
  const none = memoryBackend({ exists: false });
  assert.equal(await measure(none), 0);
  await wipe(none);
  assert.equal(none.calls.open, 0, 'ради числа пустую базу не создаём');
  assert.equal(await measure(memoryBackend({ failOpen: true })), null);
  const be = memoryBackend();
  be.meta.set('k', { size: 300 });
  be.files.set('k', { buf: bytes(300) });
  assert.equal(await measure(be), 300);
  await wipe(be);
  assert.equal(await measure(be), 0);
  assert.equal(be.calls.open, be.calls.close);
  // Очистка не вышла — без ошибки, число покажет, что осталось
  const stuck = memoryBackend({ failClear: true });
  stuck.meta.set('k', { size: 8 });
  await wipe(stuck);
  assert.equal(await measure(stuck), 8);
  assert.equal(stuck.calls.open, stuck.calls.close);
});
