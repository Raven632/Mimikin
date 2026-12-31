import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { choose, leave, loadPick, NO_FILTERS, savePick, swapPick, visit } from '../../src/libraryPick.js';

const mine = { sort: 'name', status: 'playing', tag: 'puzzle', lang: 'ja', list: 'Вечер' };
const start = (now = mine) => ({ now, own: null, n: 0 });
// Что запомнится (localStorage) — своё, а не показанное заходом
const kept = (s) => s.own || s.now;

test('разовый заход показывает своё, а выбор человека не трогает и возвращает', () => {
  const s = visit(start(), { status: 'new', sort: 'newest' });
  assert.deepEqual(s.now, { ...NO_FILTERS, status: 'new', sort: 'newest' });
  assert.deepEqual(kept(s), mine);
  assert.deepEqual(leave(s).now, mine);
  assert.equal(leave(s).own, null);
});

test('заход без своего порядка (тег, подборка) идёт в порядке человека, а не прошлого захода', () => {
  const s = visit(visit(start(), { sort: 'recent' }), { tag: 'rpg' });
  assert.deepEqual(s.now, { ...NO_FILTERS, tag: 'rpg', sort: 'name' });
  assert.deepEqual(leave(s).now, mine, 'второй заход подряд своего не теряет');
  assert.equal(s.n, 2, 'у каждого захода свой номер — и своё место в списке');
});

test('выбранное руками посреди захода — своё, но только это поле', () => {
  const s = choose(visit(start(), { status: 'new', sort: 'newest' }), { sort: 'size_desc' });
  assert.equal(s.now.status, 'new');
  assert.deepEqual(kept(s), { ...mine, sort: 'size_desc' });
  const reset = choose(s, NO_FILTERS);
  assert.deepEqual(leave(reset).now, { ...NO_FILTERS, sort: 'size_desc' }, '«Сбросить фильтры» — тоже выбор');
  assert.deepEqual(choose(start(), { tag: 'all' }).now, { ...mine, tag: 'all' });
});

test('снял то, ради чего зашёл (тег, подборку), — заход кончился: сразу своё, а не всё подряд до Главной', () => {
  const s = visit(start({ ...mine, tag: 'all', lang: 'all', list: '' }), { tag: 'rpg' });
  const off = choose(s, { tag: 'all' });
  assert.equal(off.own, null);
  assert.deepEqual(off.now, { ...NO_FILTERS, sort: 'name', status: 'playing' });
  // Снял тег, а другой фильтр выбрал тут же — заход идёт дальше
  assert.equal(choose(s, { tag: 'all', lang: 'en' }).now.status, 'all');
  // Заход только с порядком («Недавно играли → Все»): выбрал статус и вернул «Все» — порядок захода на месте
  const recent = choose(choose(visit(start(), { sort: 'recent' }), { status: 'done' }), { status: 'all' });
  assert.equal(recent.now.sort, 'recent');
});

test('захода нет — уходить не от чего: тот же объект, лишней отрисовки нет', () => {
  const s = start();
  assert.equal(leave(s), s);
});

test('подборку удалили или переименовали: и на экране, и в своём — а чужое поле не трогаем', () => {
  const s = swapPick(visit(start(), { list: 'Вечер' }), 'list', 'Вечер', '');
  assert.equal(s.now.list, '');
  assert.equal(s.own.list, '');
  const list = swapPick(visit(start(), { list: 'Утро' }), 'list', 'Утро', 'Рассвет');
  assert.equal(list.now.list, 'Рассвет');
  assert.equal(list.own.list, 'Вечер', 'переименовали подборку захода — своя подборка прежняя');
});

test('хранилище: прочитали, что записали; статус и порядок прежних версий — «Все» и «Новые»; запрет хранилища — выбор по умолчанию', (t) => {
  const store = (seed = {}) => { const m = new Map(Object.entries(seed)); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };
  t.after(() => { delete globalThis.localStorage; delete globalThis.sessionStorage; });
  const put = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  put('localStorage', store());
  put('sessionStorage', store());
  savePick(mine);
  assert.deepEqual(loadPick(), start());
  for (const [status, sort] of [['fav', 'newest'], ['updates', 'score'], ['updates', 'constructor']]) {
    put('localStorage', store({ rpg_status: status, rpg_sort: sort }));
    assert.deepEqual(loadPick().now, { ...NO_FILTERS, sort: 'newest' }, `${status}, ${sort}`);
  }
  // Всё, что можно выбрать, остаётся: чипы, список порядков и столбцы списка
  const src = (f) => readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8');
  const sorts = new Set([...src('App.jsx').matchAll(/^ +case '(\w+)': +return .*byId\(a, b\)|^ +case '(\w+)': +return (?:nameOf|filled)/gm)].map((m) => m[1] || m[2]));
  assert.ok(sorts.size >= 15, [...sorts].join());
  for (const sort of sorts) {
    put('localStorage', store({ rpg_status: 'shelf', rpg_sort: sort }));
    assert.deepEqual([loadPick().now.sort, loadPick().now.status], [sort, 'shelf']);
  }
  put('localStorage', { getItem() { throw new Error('запрещено'); }, setItem() { throw new Error('запрещено'); } });
  assert.deepEqual(loadPick().now, { ...NO_FILTERS, sort: 'newest' });
  savePick(mine);
});
