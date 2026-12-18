import test from 'node:test';
import assert from 'node:assert/strict';
import { enterAt, stepTo, playsAt } from '../../src/galleryStep.js';

// Шаг стрелки в просмотре галереи (владелец 11.12: у всех анимаций стрелка ведёт к следующей). Место — анимация из кадров
// целиком, круг альбома из кругов, файл (вариант CG, движущийся файл, движение Spine/Live2D)

const CG = { key: 'cg', kind: 'cg', files: ['c1.png', 'c2.png', 'c3.png'] };
const ANIM = { key: 'anim', kind: 'cg', anim: true, fps: 10, files: ['a1.png', 'a2.png', 'a3.png'] };
const SEQ = { key: 'seq', kind: 'animation', anim: true, fps: 8, files: ['s0.png', 's1.png', 's2.png'], seq: [0, 1, 0, 2] };
const CLIPS = { key: 'clips', kind: 'cg', anim: true, fps: 10, files: ['p1.png', 'p2.png', 'p3.png', 'p4.png', 'p5.png', 'p6.png'], clips: [0, 3], once: [1] };
const MOVES = { key: 'loop', kind: 'animation', files: ['m1.png', 'm2.png'] };
const SPINE = { key: 'rig', kind: 'animation', spine: { atlas: 'r.atlas', skeleton: 'r.json', pages: ['r.png'] }, files: ['r.json#idle', 'r.json#walk', 'r.json#run'] };
const L2D = { key: 'l2d', kind: 'animation', live2d: { name: 'Girl', motions: [['idle', ''], ['tap', '']], exps: [] }, files: ['m.model3.json#0', 'm.model3.json#1'] };

test('CG: стрелка — по вариантам, через границу альбома — первый вариант следующего, назад — последний прошлого', () => {
  const albums = [CG, CG];
  assert.deepEqual(stepTo(albums, { album: 0, index: 0 }, 1), { album: 0, index: 1 });
  assert.deepEqual(stepTo(albums, { album: 0, index: 2 }, 1), { album: 1, index: 0 });
  assert.deepEqual(stepTo(albums, { album: 1, index: 0 }, -1), { album: 0, index: 2 });
  assert.deepEqual(stepTo(albums, { album: 1, index: 2 }, -1), { album: 1, index: 1 });
});

test('анимация из кадров — одно место: → следующий альбом (не кадр 2), ← в прошлую анимацию — с первого кадра', () => {
  const albums = [CG, ANIM, ANIM];
  assert.deepEqual(stepTo(albums, { album: 1, index: 0 }, 1), { album: 2, index: 0 });
  // С любого кадра играющей анимации — тоже к следующему альбому
  assert.deepEqual(stepTo(albums, { album: 1, index: 2, pos: 2 }, 1), { album: 2, index: 0 });
  assert.deepEqual(stepTo(albums, { album: 2, index: 1 }, -1), { album: 1, index: 0 });
  // Назад из анимации — последний вариант CG
  assert.deepEqual(stepTo(albums, { album: 1, index: 1 }, -1), { album: 0, index: 2 });
  assert.deepEqual(enterAt(albums, 1, -1), { album: 1, index: 0 });
});

test('анимация с порядком показа (seq) — тоже одно место, а не файл за файлом', () => {
  const albums = [SEQ, CG];
  assert.deepEqual(stepTo(albums, { album: 0, index: 0 }, 1), { album: 1, index: 0 });
  assert.deepEqual(stepTo(albums, { album: 0, index: 1, pos: 1 }, 1), { album: 1, index: 0 });
  assert.deepEqual(stepTo(albums, { album: 1, index: 0 }, -1), { album: 0, index: 0 });
});

test('альбом из кругов: место — круг; с последнего — следующий альбом; назад в него — последний круг с первого кадра', () => {
  const albums = [ANIM, CLIPS, CG];
  assert.deepEqual(stepTo(albums, { album: 1, index: 0, clip: 0 }, 1), { album: 1, clip: 1, index: 0 });
  // Круг открыт без clip (из сетки первым кругом) — это круг 0
  assert.deepEqual(stepTo(albums, { album: 1, index: 2 }, 1), { album: 1, clip: 1, index: 0 });
  assert.deepEqual(stepTo(albums, { album: 1, index: 2, clip: 1 }, 1), { album: 2, index: 0 });
  assert.deepEqual(stepTo(albums, { album: 1, index: 0, clip: 0 }, -1), { album: 0, index: 0 });
  // Назад в альбом из кругов: последний круг, кадр 0 (круг «один раз» иначе сразу стоял бы на последнем кадре)
  assert.deepEqual(stepTo(albums, { album: 2, index: 0 }, -1), { album: 1, clip: 1, index: 0 });
  assert.deepEqual(enterAt(albums, 1, 1), { album: 1, clip: 0, index: 0 });
});

test('файлы, которые движутся сами (GIF/APNG, петли): место — файл; назад в альбом — последний файл', () => {
  const albums = [MOVES, CG];
  assert.deepEqual(stepTo(albums, { album: 0, index: 0 }, 1), { album: 0, index: 1 });
  assert.deepEqual(stepTo(albums, { album: 0, index: 1 }, 1), { album: 1, index: 0 });
  assert.deepEqual(stepTo(albums, { album: 1, index: 0 }, -1), { album: 0, index: 1 });
});

test('Spine и Live2D: место — движение', () => {
  const albums = [SPINE, L2D];
  assert.deepEqual(stepTo(albums, { album: 0, index: 0 }, 1), { album: 0, index: 1 });
  assert.deepEqual(stepTo(albums, { album: 0, index: 2 }, 1), { album: 1, index: 0 });
  assert.deepEqual(stepTo(albums, { album: 1, index: 1 }, -1), { album: 1, index: 0 });
  assert.deepEqual(stepTo(albums, { album: 1, index: 0 }, -1), { album: 0, index: 2 });
});

test('концы: дальше некуда — null (стрелка ничего не делает); пустой список и чужой номер — тоже null', () => {
  const albums = [CG, ANIM, CLIPS];
  assert.equal(stepTo(albums, { album: 0, index: 0 }, -1), null);
  assert.equal(stepTo(albums, { album: 2, index: 0, clip: 1 }, 1), null);
  assert.equal(stepTo([ANIM], { album: 0, index: 1 }, 1), null);
  assert.equal(stepTo([ANIM], { album: 0, index: 1 }, -1), null);
  assert.equal(stepTo([], { album: 0, index: 0 }, 1), null);
  // Назад в альбом из одного файла — этот файл
  assert.deepEqual(enterAt([{ kind: 'cg', files: ['x.png'] }], 0, -1), { album: 0, index: 0 });
});

test('playsAt: анимация из кадров и круг играют сами; CG, петли, движущиеся файлы, Spine — без таймера', () => {
  const albums = [CG, ANIM, SEQ, CLIPS, MOVES, SPINE, L2D, { key: 'v', kind: 'animation', files: ['w1.webm#loop'] }];
  assert.deepEqual(albums.map((_, i) => playsAt(albums, { album: i, index: 0 })), [false, true, true, true, false, false, false, false]);
  assert.equal(playsAt(albums, null), false);
});
