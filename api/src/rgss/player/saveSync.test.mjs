// Сейвы страницы плеера RGSS (saveSync.js): base64 больших файлов, очередь до отправки, keepalive только у малых тел,
// «на сервере новее», переполненный localStorage, 403 страницей HTML, слияние с очередью при старте, повторы
import { test } from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { RGSS_SAVE_FILE_RE, createSaveSync, toBase64, fromBase64, chooseNewer } from './saveSync.js';

const require = createRequire(import.meta.url);

// localStorage в памяти; full — бросает при записи, как переполненный
function memStorage({ full = false } = {}) {
  const m = new Map();
  return {
    m,
    full,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem(k, v) { if (this.full) throw new Error('QuotaExceededError'); m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}
const json = (status, body, { html = false } = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => { if (html) throw new SyntaxError('Unexpected token <'); return body; },
});
const noWait = async () => {};
const QKEY = '_rpg_offline_queue_g1';

test('saveSync: регулярка файлов сейвов — та же, что в rgssGame.js', () => {
  const { RGSS_SAVE_FILE_RE: server } = require('../../utils/rgssGame.js');
  assert.strictEqual(RGSS_SAVE_FILE_RE.source, server.source);
  assert.strictEqual(RGSS_SAVE_FILE_RE.flags, server.flags);
});

test('saveSync: base64 туда и обратно на 1 МБ — кусками, без RangeError', () => {
  const data = new Uint8Array(crypto.randomBytes(1024 * 1024 + 7));
  const b64 = toBase64(data);
  assert.strictEqual(b64, Buffer.from(data).toString('base64'));
  assert.deepStrictEqual(Buffer.from(fromBase64(b64)), Buffer.from(data));
  assert.strictEqual(toBase64(new Uint8Array(0)), '');
  assert.deepStrictEqual(chooseNewer({ updatedAt: 5 }, { updatedAt: 3 }), { updatedAt: 5 });
  assert.deepStrictEqual(chooseNewer(null, { updatedAt: 3 }), { updatedAt: 3 });
});

test('saveSync: сейв сначала в очереди, потом POST; ответ ok — из очереди вон; чужие имена не шлём', async () => {
  const storage = memStorage();
  const calls = [];
  const sync = createSaveSync({
    base: '/saves/k', id: 'g1', storage, now: () => 1000, wait: noWait,
    fetchImpl: async (url, init) => {
      calls.push({ url, init, queued: storage.getItem(QKEY) });
      return json(200, { success: true });
    },
  });
  await sync.push([{ name: 'Save01.rvdata2', data: new Uint8Array([4, 8, 1]) }, { name: 'RPG File1', data: new Uint8Array([1]) }, { name: '../x.rvdata2', data: new Uint8Array([1]) }]);
  assert.strictEqual(calls.length, 1, 'только файл сейва RGSS');
  assert.strictEqual(calls[0].url, '/saves/k/g1/Save01.rvdata2');
  assert.deepStrictEqual(JSON.parse(calls[0].init.body), { value: 'BAgB', updatedAt: 1000 });
  assert.deepStrictEqual(JSON.parse(calls[0].queued), { 'Save01.rvdata2': { value: 'BAgB', updatedAt: 1000 } }, 'в очереди до запроса');
  assert.strictEqual(storage.getItem(QKEY), null, 'дошло — очередь пуста');
});

test('saveSync: keepalive только у малых тел; браузер его отклонил — тот же запрос сразу без него', async () => {
  const seen = [];
  const sync = createSaveSync({
    base: '/saves/k', id: 'g1', storage: memStorage(), wait: noWait,
    fetchImpl: async (url, init) => {
      seen.push(!!init.keepalive);
      if (init.keepalive && seen.length === 1) throw new TypeError('keepalive limit');
      return json(200, { success: true });
    },
  });
  await sync.push([{ name: 'Save01.rvdata2', data: new Uint8Array(1000) }]);
  assert.deepStrictEqual(seen, [true, false]);
  seen.length = 0;
  await sync.push([{ name: 'Save02.rvdata2', data: new Uint8Array(200 * 1024) }]);
  assert.deepStrictEqual(seen, [false], 'большое тело — без keepalive');
});

test('saveSync: на сервере новее — conflict; 403 страницей HTML не роняет и оставляет сейв в очереди', async () => {
  const states = [];
  const storage = memStorage();
  let answer = json(200, { success: true, kept: 'server' });
  const sync = createSaveSync({ base: '/saves/k', id: 'g1', storage, wait: noWait, onState: (s) => states.push(s), fetchImpl: async () => answer });
  await sync.push([{ name: 'Save01.rvdata2', data: new Uint8Array([1, 2]) }]);
  assert.deepStrictEqual(states, ['conflict']);
  answer = json(403, null, { html: true });
  await sync.push([{ name: 'Save01.rvdata2', data: new Uint8Array([3]) }]);
  assert.deepStrictEqual(states, ['conflict', 'error']);
  assert.ok(JSON.parse(storage.getItem(QKEY))['Save01.rvdata2'], 'не принят — ждёт в очереди');
});

test('saveSync: localStorage полон — lost, сейв в памяти вкладки и уходит при досылке', async () => {
  const states = [];
  const storage = memStorage({ full: true });
  let online = false;
  const posted = [];
  const sync = createSaveSync({
    base: '/saves/k', id: 'g1', storage, wait: noWait, onState: (s) => states.push(s),
    fetchImpl: async (url, init) => {
      if (!online) throw new TypeError('Failed to fetch');
      posted.push(url);
      return json(200, { success: true });
    },
  });
  await sync.push([{ name: 'Save03.rvdata2', data: new Uint8Array([9]) }]);
  assert.deepStrictEqual(states, ['lost', 'lost']);
  online = true;
  await sync.resend();
  assert.deepStrictEqual(posted, ['/saves/k/g1/Save03.rvdata2']);
  posted.length = 0;
  await sync.resend();
  assert.deepStrictEqual(posted, [], 'дошло — в памяти больше нет');
});

test('saveSync: удалённый файл — DELETE и вон из очереди', async () => {
  const storage = memStorage();
  storage.setItem(QKEY, JSON.stringify({ 'Save04.rvdata2': { value: 'AA==', updatedAt: 1 } }));
  const calls = [];
  const sync = createSaveSync({ base: '/saves/k', id: 'g1', storage, wait: noWait, fetchImpl: async (url, init) => { calls.push([init.method, url]); return json(200, {}); } });
  await sync.push([{ name: 'Save04.rvdata2', data: null }]);
  assert.deepStrictEqual(calls, [['DELETE', '/saves/k/g1/Save04.rvdata2']]);
  assert.strictEqual(storage.getItem(QKEY), null);
});

test('saveSync: старт — сервер и очередь, кто новее; чужие ключи мимо; очередь досылается; время файла — updatedAt', async () => {
  const storage = memStorage();
  const who = 'u0123456789abcdef';
  const key = `_rpg_offline_queue_${who}_g1`;
  storage.setItem(key, JSON.stringify({ 'Save01.rvdata2': { value: toBase64(new Uint8Array([7, 7])), updatedAt: 900 }, 'RPG File1': { value: 'x', updatedAt: 999 } }));
  const posts = [];
  const sync = createSaveSync({
    base: '/saves/k', id: 'g1', who, storage, wait: noWait,
    fetchImpl: async (url, init) => {
      if (init.method === 'GET') {
        assert.match(url, /^\/saves\/k\/g1\?_t=/);
        return json(200, {
          'Save01.rvdata2': { value: toBase64(new Uint8Array([1])), updatedAt: 500 },
          'Save02.rvdata2': { value: toBase64(new Uint8Array([2])), updatedAt: 800 },
          'Global.rvdata2': { value: '!!не base64', updatedAt: 1 },
          'RPG File1': { value: 'mv', updatedAt: 1 },
        });
      }
      posts.push([url, JSON.parse(init.body)]);
      return json(200, { success: true });
    },
  });
  const files = await sync.load();
  assert.deepStrictEqual(files.map((f) => [f.name, [...f.data], f.mtime]), [
    ['Save01.rvdata2', [7, 7], 900],
    ['Save02.rvdata2', [2], 800],
  ]);
  await sync.flush(1000);
  assert.deepStrictEqual(posts.map((p) => [p[0], p[1].updatedAt]), [['/saves/k/g1/Save01.rvdata2', 900]], 'новое из очереди ушло со своим временем');
  assert.deepStrictEqual(Object.keys(JSON.parse(storage.getItem(key))), ['RPG File1'], 'чужое в очереди не трогаем');
});

test('saveSync: сервер не отвечает — после повторов отказ; «играть без них» — только очередь', async () => {
  const storage = memStorage();
  storage.setItem(QKEY, JSON.stringify({ 'Save05.rvdata2': { value: 'AQ==', updatedAt: 3 } }));
  const waits = [];
  let gets = 0;
  const sync = createSaveSync({
    base: '/saves/k', id: 'g1', storage, wait: async (ms) => { waits.push(ms); },
    fetchImpl: async (url, init) => { if (init.method === 'GET') gets++; throw new TypeError('Failed to fetch'); },
  });
  await assert.rejects(sync.load());
  assert.deepStrictEqual(waits, [1000, 3000, 6000]);
  assert.strictEqual(gets, 4);
  assert.deepStrictEqual(sync.queued().map((f) => [f.name, [...f.data], f.mtime]), [['Save05.rvdata2', [1], 3]]);
});
