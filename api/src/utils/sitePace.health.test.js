// Сайты в «Задачах»: когда последний раз ответил нормально и последняя ошибка (utils/sitePace.js, noteHealth)
const { test } = require('node:test');
const assert = require('node:assert');
const sitePace = require('./sitePace.js');

const row = async (site) => (await sitePace.status()).find((x) => x.site === site);
const reply = (status) => async () => ({ ok: status >= 200 && status < 300, status, headers: new Headers() });

test('сайт: удачный ответ — lastOk, таймаут — lastError и failingSince, снова удачный — сбой подряд кончился, ошибка осталась', async () => {
  sitePace.reset();
  await sitePace.fetch('https://itch.io/games', {}, { send: reply(200) });
  const a = await row('itch');
  assert.ok(a.lastOk > 0 && !a.failingSince && a.lastError === null);
  const timeout = async () => { const e = new Error('The operation timed out'); e.name = 'TimeoutError'; throw e; };
  await assert.rejects(sitePace.fetch('https://itch.io/games', {}, { send: timeout }));
  const b = await row('itch');
  assert.strictEqual(b.lastError.what, 'timeout');
  assert.ok(b.failingSince > 0);
  await sitePace.fetch('https://itch.io/games', {}, { send: reply(500) });
  const c = await row('itch');
  assert.strictEqual(c.lastError.what, '500');
  assert.strictEqual(c.failingSince, b.failingSince, 'сбои подряд считаются с первого');
  await sitePace.fetch('https://itch.io/games', {}, { send: reply(200) });
  const d = await row('itch');
  assert.strictEqual(d.failingSince, 0);
  assert.strictEqual(d.lastError.what, '500', 'последняя ошибка остаётся');
  // 404 — ответ без сбоя и не «нормально»: состояние не меняется
  await sitePace.fetch('https://itch.io/nope', {}, { send: reply(404) });
  const e = await row('itch');
  assert.deepStrictEqual([e.lastOk, e.failingSince, e.lastError], [d.lastOk, d.failingSince, d.lastError]);
  sitePace.reset();
});
