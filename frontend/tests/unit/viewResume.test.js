import test from 'node:test';
import assert from 'node:assert/strict';
import { putFirst, readGalleryAt, writeGalleryAt, readSceneAt, writeSceneAt, forgetSceneAt, sigOf, albumAt, frameOf, MIN_STOP } from '../../src/viewResume.js';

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

test('сцена: прежняя запись, где ответ меню один на все разы, отдаётся с отметкой once; новая — без неё', () => {
  const m = store();
  m.set('rpg_scene_at', JSON.stringify([{ g: 'g', k: 'k', n: 0, stop: 7, picks: [['m1:4', 2]], sig: 5 }]));
  assert.deepEqual(readSceneAt('g', 'k', 0), { stop: 7, picks: [['m1:4', 2]], sig: 5, once: true });
  writeSceneAt('g', 'k', 0, { stop: 8, picks: [['m1:4', 2]], sig: 5 });
  assert.deepEqual(readSceneAt('g', 'k', 0), { stop: 8, picks: [['m1:4', 2]], sig: 5 });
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

// Старое оглавление → новое: альбомов стало больше, номера в ключах events/NNNNN сдвинулись, и под прежним ключом лежит другая сцена
const OLD = [{ key: 'events/00001/Разговор', ev: 'm1e2p0', files: ['a', 'b'] }, { key: 'events/00002/Встреча', ev: 'm3e4p0', files: ['c', 'd', 'e'] }, { key: 'img/pictures/cg01', files: ['f'] }];
const NEW = [{ key: 'events/00001/Новая', ev: 'm1e1p0', files: ['n'] }, { key: 'events/00002/Разговор', ev: 'm1e2p0', files: ['a', 'b'] },
  { key: 'events/00003/Встреча', ev: 'm9e9p0', files: ['x', 'y', 'z'] }, { key: 'events/00004/Встреча', ev: 'm3e4p0', files: ['c', 'c2', 'd', 'e'] }, { key: 'img/pictures/cg01', files: ['f'] }];

test('«Дальше с кадра» после пересборки: альбом находится по событию, кадр — по файлу', () => {
  const at = { tab: 'cg', key: OLD[1].key, ev: OLD[1].ev, i: 1, f: 'd' };
  assert.equal(albumAt(NEW, at), 3, 'тот же альбом под новым номером, а не тёзка');
  assert.equal(frameOf(NEW[3], at), 2, 'кадр сдвинулся — нашли по файлу');
  assert.equal(frameOf(NEW[3], { i: 1, f: 'пропал' }), 1, 'файла больше нет — по номеру');
  assert.equal(albumAt(NEW, { tab: 'cg', key: 'img/pictures/cg01', i: 0 }), 4, 'альбом по имени — как раньше, по ключу');
  assert.equal(albumAt(OLD, at), 1, 'пересборки не было — тот же ключ');
  // Записано до того, как запоминали событие
  assert.equal(albumAt(NEW, { tab: 'cg', key: OLD[0].key, i: 1 }), 1, 'без события — по названию, если такое одно');
  assert.equal(albumAt(NEW, { tab: 'cg', key: 'events/00009/Встреча', i: 1 }), -1, 'две одинаково подходящих — не гадаем');
});

test('сцена после пересборки: место находится по событию, у прежней записи — по названию и шагам', () => {
  store();
  const sig = sigOf('шаги');
  writeSceneAt('g', OLD[1].key, 0, { stop: 7, picks: [], sig }, OLD[1].ev);
  assert.equal(readSceneAt('g', NEW[3].key, 0, NEW[3].ev, sig)?.stop, 7);
  assert.equal(readSceneAt('g', NEW[2].key, 0, NEW[2].ev, sig), null, 'тёзка с другим событием — не она');
  // Запись прежней версии: ни события, ни нового ключа
  writeSceneAt('g', OLD[0].key, 0, { stop: 5, picks: [], sig });
  assert.equal(readSceneAt('g', NEW[1].key, 0, NEW[1].ev, sigOf('другие шаги')), null, 'шаги другие — место не годится');
  assert.equal(readSceneAt('g', NEW[1].key, 0, NEW[1].ev, sig)?.stop, 5);
  forgetSceneAt('g', NEW[1].key, 0, NEW[1].ev);
  assert.equal(readSceneAt('g', NEW[1].key, 0, NEW[1].ev, sig), null, 'досмотрели — прежняя запись не всплывает');
  // Две сцены с одним названием, номера сдвинулись на один: под новым ключом первой лежит прежняя запись второй
  writeSceneAt('g', 'events/00007/Ночь', 0, { stop: 8, picks: [], sig: 1 });
  writeSceneAt('g', 'events/00008/Ночь', 0, { stop: 9, picks: [], sig: 2 });
  assert.equal(readSceneAt('g', 'events/00008/Ночь', 0, 'm7e1p0', 1)?.stop, 8);
  assert.equal(readSceneAt('g', 'events/00009/Ночь', 0, 'm7e2p0', 2)?.stop, 9);
  // Два разговора с одним названием: место у каждого своё
  writeSceneAt('g', 'dialogue/00001/Беседа', 0, { stop: 4, picks: [], sig });
  writeSceneAt('g', 'dialogue/00002/Беседа', 0, { stop: 6, picks: [], sig });
  assert.equal(readSceneAt('g', 'dialogue/00001/Беседа', 0, '', sig).stop, 4);
  assert.equal(readSceneAt('g', 'dialogue/00002/Беседа', 0, '', sig).stop, 6);
});
