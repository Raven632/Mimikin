import test from 'node:test';
import assert from 'node:assert/strict';
import { writeGameLock, writeNoSpoilers } from '../../src/foundScenes.js';
import { handLocked, spoilQuery } from '../../src/spoilQuery.js';

// Хранилище браузера — подставное: в node его нет
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k),
  get length() { return store.size; }, key: (i) => [...store.keys()][i] ?? null,
};
globalThis.window = { dispatchEvent: () => true };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

test('«Без спойлеров» в окне «Сцены»: общий выбор и замки игр, закрытые руками, уходят с запросом; замок пишет сама галерея (foundScenes), ключ тот же', () => {
  store.clear();
  assert.equal(spoilQuery(false), '');
  assert.equal(spoilQuery(true), '&nospoil=1');
  writeGameLock('A', true);
  writeGameLock('B_2', true);
  store.set('rpg_scenes_nospoil_game:C', '0');
  store.set('rpg_scenes_nospoil', '1');
  assert.deepEqual(handLocked().sort(), ['A', 'B_2'], 'только включённые, чужие ключи не в счёт');
  assert.equal(spoilQuery(true), `&nospoil=1&lock=${encodeURIComponent('A,B_2')}&open=C`);
  writeGameLock('A', false);
  assert.equal(spoilQuery(false), '&lock=B_2', 'выключили общий выбор — замок игры остаётся');
});

test('открытые по одной игры уходят с запросом при общем выборе, а общий переключатель «вкл» сбрасывает их', () => {
  store.clear();
  store.set('rpg_scenes_nospoil_game:C', '0');
  store.set('rpg_scenes_nospoil_game:D', '1');
  assert.equal(spoilQuery(false), '&lock=D', 'без общего выбора открывать нечего');
  assert.equal(spoilQuery(true), '&nospoil=1&lock=D&open=C');
  writeNoSpoilers(false);
  assert.equal(store.get('rpg_scenes_nospoil_game:C'), '0', 'выключили — исключения на месте');
  writeNoSpoilers(true);
  assert.equal(store.has('rpg_scenes_nospoil_game:C'), false, 'включили — исключение снято');
  assert.equal(store.get('rpg_scenes_nospoil_game:D'), '1', 'замок руками остаётся');
});
