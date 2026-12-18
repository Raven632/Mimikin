import test from 'node:test';
import assert from 'node:assert/strict';
import { putFirst, readGalleryAt, writeGalleryAt, readSceneAt, writeSceneAt, forgetSceneAt, sigOf, MIN_STOP } from '../../src/viewResume.js';

// Хранилище браузера на время теста
const store = () => {
  const m = new Map();
  globalThis.localStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  return m;
};

test('putFirst: новая запись впереди, прежняя о том же месте заменена, лишние старые уходят', () => {
  const same = (x) => x.k === 'b';
  assert.deepEqual(putFirst([{ k: 'a' }, { k: 'b', v: 1 }], { k: 'b', v: 2 }, same), [{ k: 'b', v: 2 }, { k: 'a' }]);
  const many = Array.from({ length: 60 }, (_, i) => ({ k: `x${i}` }));
  const out = putFirst(many, { k: 'new' }, (x) => x.k === 'new');
  assert.equal(out.length, 50);
  assert.equal(out[0].k, 'new');
  assert.equal(out.at(-1).k, 'x48', 'самые старые — хвост — уходят');
});

test('галерея: раздел, чип и кадр запоминаются по игре; чужая игра и битая запись — ничего', () => {
  const m = store();
  assert.equal(readGalleryAt('g1'), null);
  writeGalleryAt('g1', { sec: 'pics', tab: 'cg', at: { tab: 'cg', key: 'cg/a', i: 3 } });
  writeGalleryAt('g2', { sec: 'scenes', tab: 'dialogue' });
  assert.deepEqual(readGalleryAt('g1'), { sec: 'pics', tab: 'cg', at: { tab: 'cg', key: 'cg/a', i: 3 } });
  assert.deepEqual(readGalleryAt('g2'), { sec: 'scenes', tab: 'dialogue', at: null }, 'без кадра — только вкладка');
  m.set('rpg_gallery_at', '{не json');
  assert.equal(readGalleryAt('g1'), null, 'битая запись — как будто ничего не помним');
  m.set('rpg_gallery_at', JSON.stringify([{ g: 'g1', sec: 'pics', tab: 'cg', at: { tab: 'cg', key: 5, i: -1 } }]));
  assert.equal(readGalleryAt('g1').at, null, 'кадр с чужим видом отбрасывается, вкладка остаётся');
});

test('сцена: реплика и выбранные варианты запоминаются по игре, альбому и номеру; «забыть» стирает', () => {
  store();
  writeSceneAt('g', 'events/m1e2', 0, { stop: 7, picks: [[3, 1], [9, 0]], sig: sigOf('abc') });
  writeSceneAt('g', 'events/m1e2', 1, { stop: 4, picks: [], sig: 5 });
  assert.deepEqual(readSceneAt('g', 'events/m1e2', 0), { stop: 7, picks: [[3, 1], [9, 0]], sig: sigOf('abc') });
  assert.equal(readSceneAt('g', 'events/m1e2', 1).stop, 4, 'другая сцена того же альбома — своя запись');
  assert.equal(readSceneAt('other', 'events/m1e2', 0), null);
  writeSceneAt('g', 'events/m1e2', 0, { stop: 9, picks: [], sig: 1 });
  assert.equal(readSceneAt('g', 'events/m1e2', 0).stop, 9, 'новая запись заменяет прежнюю');
  forgetSceneAt('g', 'events/m1e2', 0);
  assert.equal(readSceneAt('g', 'events/m1e2', 0), null);
  assert.equal(readSceneAt('g', 'events/m1e2', 1).stop, 4);
});

test('сцена, закрытая на первых репликах, начинается сначала: её только приоткрыли', () => {
  store();
  writeSceneAt('g', 'k', 0, { stop: MIN_STOP - 1, picks: [], sig: 0 });
  assert.equal(readSceneAt('g', 'k', 0), null);
  writeSceneAt('g', 'k', 0, { stop: MIN_STOP, picks: [], sig: 0 });
  assert.equal(readSceneAt('g', 'k', 0).stop, MIN_STOP);
});

test('сцены: помним последние 50', () => {
  store();
  for (let i = 0; i < 60; i++) writeSceneAt('g', 'k', i, { stop: 3, picks: [], sig: 0 });
  assert.equal(readSceneAt('g', 'k', 59).stop, 3);
  assert.equal(readSceneAt('g', 'k', 9), null, 'десятая от конца уже забыта');
  assert.equal(readSceneAt('g', 'k', 10).stop, 3);
});

test('без хранилища — тихо, ничего не помним', () => {
  delete globalThis.localStorage;
  assert.equal(readGalleryAt('g'), null);
  assert.doesNotThrow(() => writeSceneAt('g', 'k', 0, { stop: 3, picks: [], sig: 0 }));
  assert.equal(readSceneAt('g', 'k', 0), null);
});

test('sigOf: одинаковые шаги — одинаковый отпечаток, другие — другой', () => {
  assert.equal(sigOf('[["say"]]'), sigOf('[["say"]]'));
  assert.notEqual(sigOf('[["say"]]'), sigOf('[["say"],["say"]]'));
});
