// Сторож (services/watchdog.js): без адреса ничего не уходит, с адресом — пустой GET, ошибка — коротким словом без адреса
const { test } = require('node:test');
const assert = require('node:assert');
const { setSavedSecret, describeSecret } = require('../utils/secrets.js');
const { WatchdogService } = require('./watchdog.js');

test('сторож: адреса нет — запроса нет', async (t) => {
  t.after(() => setSavedSecret('watchdog', ''));
  const w = new WatchdogService();
  let calls = 0;
  w.fetch = async () => { calls++; return { ok: true, status: 200 }; };
  assert.deepStrictEqual(await w.ping(), { ok: false, reason: 'off' });
  assert.strictEqual(calls, 0);
  assert.strictEqual(w.status().set, false);
});

test('сторож: отметка — GET на адрес без данных; сбой — слово, а не текст с адресом', async (t) => {
  t.after(() => setSavedSecret('watchdog', ''));
  const w = new WatchdogService();
  setSavedSecret('watchdog', 'https://hc-ping.example/abc-secret-uuid');
  const seen = [];
  w.fetch = async (url, init) => { seen.push([url, init.method, init.body, Object.keys(init.headers)]); return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(0) }; };
  const ok = await w.ping();
  assert.strictEqual(ok.ok, true);
  assert.deepStrictEqual(seen, [['https://hc-ping.example/abc-secret-uuid', 'GET', undefined, ['User-Agent']]]);
  w.fetch = async () => { const e = new Error('fetch failed https://hc-ping.example/abc-secret-uuid'); e.name = 'TimeoutError'; throw e; };
  const bad = await w.ping();
  assert.deepStrictEqual([bad.ok, bad.error], [false, 'timeout']);
  assert.ok(!JSON.stringify(w.status()).includes('abc-secret'), 'адрес в состоянии не светится');
  w.fetch = async () => ({ ok: false, status: 502, arrayBuffer: async () => new ArrayBuffer(0) });
  assert.strictEqual((await w.ping()).status, 502);
  assert.strictEqual(describeSecret('watchdog').tail, '', 'хвост адреса не показываем');
});
