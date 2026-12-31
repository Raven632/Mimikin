import test from 'node:test';
import assert from 'node:assert/strict';
import { isChunkError, loadChunk, reloadOnce, setPlaying, STALE_EVENT, buildOf, wakeChunks } from '../../src/chunkReload.js';

test('ошибка старого куска после выкладки узнаётся в Chrome, Firefox и Safari', () => {
  assert.ok(isChunkError(new TypeError('Failed to fetch dynamically imported module: https://x/assets/a.js')));
  assert.ok(isChunkError(new TypeError('error loading dynamically imported module')));
  assert.ok(isChunkError(new TypeError('Importing a module script failed.')));
  assert.ok(isChunkError({ name: 'ChunkLoadError', message: '' }));
  assert.ok(!isChunkError(new Error('Cannot read properties of undefined')));
  assert.ok(!isChunkError(null));
});

test('перезагрузка один раз в минуту, а не по кругу', () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  let n = 0;
  const reload = () => { n++; };
  assert.equal(reloadOnce(1e9, storage, reload), true);
  assert.equal(reloadOnce(1e9 + 5e3, storage, reload), false);
  assert.equal(n, 1);
  assert.equal(reloadOnce(1e9 + 61e3, storage, reload), true);
  assert.equal(n, 2);
  assert.equal(reloadOnce(2e9, { getItem() { throw new Error('x'); }, setItem() {} }, reload), false, 'без хранилища не рискуем циклом');
});

test('во время игры страница не перезагружается: вместо этого событие для строки «Вышла новая версия»', () => {
  const got = [];
  globalThis.window = { dispatchEvent: (e) => got.push(e.type) };
  let n = 0;
  setPlaying(true);
  assert.equal(reloadOnce(5e9, { getItem: () => null, setItem() {} }, () => { n++; }), true);
  assert.equal(n, 0, 'игру не трогаем');
  assert.deepEqual(got, [STALE_EVENT]);
  setPlaying(false);
  assert.equal(reloadOnce(6e9, { getItem: () => null, setItem() {} }, () => { n++; }), true);
  assert.equal(n, 1);
  delete globalThis.window;
});

test('buildOf: главный скрипт сборки из страницы; без хэша (dev) — пусто', () => {
  assert.equal(buildOf('<head><script type="module" crossorigin src="/assets/index-AbC123.js"></script></head>'), '/assets/index-AbC123.js');
  assert.equal(buildOf('<script type="module" src="/src/main.jsx"></script>'), '');
  assert.equal(buildOf(null), '');
});

test('окно догружается само (laterView): без сети ждём и просим снова, а не перезагружаем; сервер отвечает, а куска нет — ошибка тому, кто ждёт', async () => {
  let online = false, asked = 0;
  const waits = [];
  const sleep = async (ms) => { waits.push(ms); if (waits.length === 3) online = true; };
  const load = async () => { asked++; if (!online) throw new TypeError('Failed to fetch dynamically imported module: /assets/GameModal-1.js'); return 'окно'; };
  assert.equal(await loadChunk(load, { answers: async () => online, sleep }), 'окно');
  assert.equal(asked, 4);
  assert.deepEqual(waits, [1000, 2000, 4000]);
  // Новая версия: старого куска на сервере уже нет
  const gone = async () => { throw new TypeError('Failed to fetch dynamically imported module: /assets/GameModal-1.js'); };
  await assert.rejects(loadChunk(gone, { answers: async () => true, sleep }), isChunkError);
});

test('окно открыли, пока идёт пауза, — кусок просят сразу, а не досыпают её', async () => {
  let asked = 0;
  const got = loadChunk(async () => { if (!asked++) throw new TypeError('Failed to fetch dynamically imported module: /assets/GameModal-1.js'); return 'окно'; }, { answers: async () => false });
  const from = performance.now();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(asked, 1);
  wakeChunks();
  assert.equal(await got, 'окно');
  assert.ok(performance.now() - from < 500);
});
