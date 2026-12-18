import test from 'node:test';
import assert from 'node:assert/strict';
import { Gate, Shared } from '../../src/galleryWork/work.js';

// Очередь работы на устройстве (galleryWork/work.js): картинку, которую готовили заранее ('low'), начинает ждать экран — она
// переходит вперёд очереди, а не стоит за остальными «заранее» (телефон: реплика до 6 с стояла над прежней CG)

const tick = () => new Promise((done) => setTimeout(done, 0));

test('Gate.up: ждущая работа «заранее» с этим ключом встаёт в «сейчас» и идёт раньше других «заранее»', async () => {
  const gate = new Gate(1);
  const order = [];
  let free;
  const busy = gate.run(() => new Promise((done) => { free = done; }));
  const job = (name, priority) => gate.run(() => { order.push(name); }, { priority, key: name });
  const all = [job('a', 'low'), job('b', 'low'), job('c', 'low'), job('now', 'high')];
  gate.up('c');
  gate.up('нет такого');
  await tick();
  free();
  await busy;
  await Promise.all(all);
  assert.deepEqual(order, ['now', 'c', 'a', 'b']);
});

test('Gate.up: отмена работы, перенесённой в «сейчас», убирает её из очереди', async () => {
  const gate = new Gate(1);
  let free;
  const busy = gate.run(() => new Promise((done) => { free = done; }));
  const ctl = new AbortController();
  let ran = false;
  const p = gate.run(() => { ran = true; }, { priority: 'low', key: 'x', signal: ctl.signal });
  gate.up('x');
  ctl.abort();
  await assert.rejects(p, (e) => e.name === 'AbortError');
  free();
  await busy;
  await tick();
  assert.equal(ran, false);
});

test('Shared: ту же работу, начатую «заранее», попросили «сейчас» — up один раз; начатую «сейчас» — без up', async () => {
  const shared = new Shared();
  let ups = 0;
  let finish;
  const start = () => new Promise((done) => { finish = done; });
  const a = shared.run('k', start, null, { priority: 'low', up: () => ups++ });
  await tick();
  const b = shared.run('k', start, null, { priority: 'low' });
  assert.equal(ups, 0);
  const c = shared.run('k', start, null, { priority: 'high' });
  const d = shared.run('k', start, null);
  assert.equal(ups, 1);
  finish('ok');
  assert.deepEqual(await Promise.all([a, b, c, d]), ['ok', 'ok', 'ok', 'ok']);
  let ups2 = 0;
  const e = shared.run('m', () => Promise.resolve(1), null, { up: () => ups2++ });
  shared.run('m', () => Promise.resolve(1), null, { priority: 'high' });
  await e;
  assert.equal(ups2, 0);
});
