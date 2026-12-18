import test from 'node:test';
import assert from 'node:assert/strict';
import { LOOK_MS, RESEND_MS, markKey, shouldSend, quiet, tasteMark } from '../../src/tasteLog.js';
import { FRAME_PICKS } from '../../src/framePicks.js';

test('журнал вкуса: просмотр засчитывается с четырёх секунд', () => {
  assert.equal(LOOK_MS, 4000);
});

test('журнал вкуса: тот же кадр раньше десяти минут не шлём, позже — шлём', () => {
  const sent = new Map();
  const key = markKey('look', 'G', 'a.png');
  assert.equal(shouldSend(sent, key, 1000), true);
  sent.set(key, 1000);
  assert.equal(shouldSend(sent, key, 1000 + RESEND_MS - 1), false);
  assert.equal(shouldSend(sent, key, 1000 + RESEND_MS), true);
  assert.notEqual(markKey('similar', 'G', 'a.png'), key, 'другой вид — другой ключ');
  assert.notEqual(markKey('look', 'G', 'b.png'), key);
});

test('журнал вкуса: тишина при H, двух пальцах и уходе со вкладки', () => {
  const doc = (hidden, covered) => ({ hidden, querySelector: (q) => (covered && q === '.app-container.covers-hidden' ? {} : null) });
  assert.equal(quiet(doc(false, false)), false);
  assert.equal(quiet(doc(true, false)), true, 'ушёл со вкладки');
  assert.equal(quiet(doc(false, true)), true, 'картинки скрыты');
});

test('журнал вкуса: без «По вкусу» (framePicks.js) окно не шлёт ни «Похожие», ни просмотр', (t) => {
  assert.equal(FRAME_PICKS, false);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (...args) => { calls.push(args); return new Response('{}'); });
  tasteMark('similar', 'G', 'a.png');
  tasteMark('look', 'G', 'b.png');
  assert.deepEqual(calls, []);
});
