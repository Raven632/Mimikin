import test from 'node:test';
import assert from 'node:assert/strict';
import { readRecent, pushRecent, clearRecent, RECENT_MAX } from '../../src/recentPics.js';

// Хранилище браузера — подставное: в node его нет
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };

test('недавние запросы: новый наверху, тот же запрос не двоится (без учёта регистра и лишних пробелов)', () => {
  clearRecent();
  pushRecent('red hair');
  pushRecent('горничная');
  assert.deepEqual(pushRecent('  Red   Hair '), ['Red Hair', 'горничная']);
});

test('недавние запросы: не больше RECENT_MAX, слишком короткое слово не запоминается', () => {
  clearRecent();
  for (let i = 0; i < RECENT_MAX + 3; i++) pushRecent(`запрос ${i}`);
  assert.equal(readRecent().length, RECENT_MAX);
  assert.equal(readRecent()[0], `запрос ${RECENT_MAX + 2}`);
  const before = readRecent();
  assert.deepEqual(pushRecent('a'), before);
});

test('недавние запросы: испорченное хранилище — пустой список, очистка пуста', () => {
  store.set('mimikin_pic_recent', '{не json');
  assert.deepEqual(readRecent(), []);
  store.set('mimikin_pic_recent', '{"a":1}');
  assert.deepEqual(readRecent(), []);
  pushRecent('abc');
  assert.deepEqual(clearRecent(), []);
  assert.deepEqual(readRecent(), []);
});
