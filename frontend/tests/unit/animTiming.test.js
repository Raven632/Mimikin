import test from 'node:test';
import assert from 'node:assert/strict';
import { playOrder, playLength, frameAt, delayAt, posOf, timingOf } from '../../src/animTiming.js';

// Темп покадровой анимации: порядок показа и задержки Drill_up; без них — как раньше, подряд по fps

test('без seq и delays: показ — это кадр, темп — fps', () => {
  const a = { files: ['a', 'b', 'c'], fps: 8 };
  assert.equal(playOrder(a), null);
  assert.equal(playLength(a, 3), 3);
  assert.equal(frameAt(a, 2), 2);
  assert.equal(delayAt(a, 1, 8, 3), 125);
  assert.equal(posOf(a, 2, undefined), 2);
  assert.deepEqual(timingOf(a), {});
});

test('seq с повторами и задержки на каждый показ (лодка Drill: 000, 001, 000, 007)', () => {
  const a = { files: ['000', '001', '007'], seq: [0, 1, 0, 2], delays: [400, 600, 500, 700], fps: 1.8 };
  assert.equal(playLength(a, 3), 4);
  assert.deepEqual([0, 1, 2, 3, 4].map((p) => frameAt(a, p)), [0, 1, 0, 2, 0], 'по кругу');
  assert.deepEqual([0, 1, 2, 3].map((p) => delayAt(a, p, a.fps, 4)), [400, 600, 500, 700]);
  // Кадр, который стоит в круге дважды: прежняя позиция остаётся, иначе — первый показ
  assert.equal(posOf(a, 0, 2), 2);
  assert.equal(posOf(a, 0, 1), 0);
  assert.equal(posOf(a, 2, undefined), 3);
  assert.deepEqual(timingOf(a), { seq: a.seq, delays: a.delays });
});

test('задержки на кадр без seq; чужая длина задержек — темп по fps', () => {
  const a = { files: ['a', 'b'], delays: [150, 1500], fps: 1.2 };
  assert.equal(delayAt(a, 1, a.fps, 2), 1500);
  assert.equal(delayAt({ ...a, delays: [150] }, 1, 4, 2), 250, 'задержек меньше, чем показов, — не верим им');
  assert.equal(playOrder({ seq: [0] }), null, 'из одного показа порядка нет');
});

// Клипы: альбом события из нескольких кругов играет по одному, как в игре
import { clipCount, clipAt, clipView, clipOf } from '../../src/animTiming.js';

test('clips: кадры подряд — клип режет files и delays, once берётся из номера клипа', () => {
  const a = { files: ['a', 'b', 'c', 'd', 'e'], clips: [0, 2], once: [1], delays: [100, 110, 120, 130, 140], fps: 8, anim: true };
  assert.equal(clipCount(a), 2);
  assert.deepEqual([0, 1, 2, 4].map((p) => clipAt(a, p)), [0, 0, 1, 1]);
  const v0 = clipView(a, 0);
  assert.deepEqual(v0.files, ['a', 'b']);
  assert.deepEqual(v0.delays, [100, 110]);
  assert.equal(v0.once, false);
  assert.equal(v0.clips, undefined);
  assert.equal(v0.anim, true);
  const v1 = clipView(a, 1);
  assert.deepEqual(v1.files, ['c', 'd', 'e']);
  assert.deepEqual(v1.delays, [120, 130, 140]);
  assert.equal(v1.once, true);
  // Таймер играет клип как обычный альбом
  assert.equal(playLength(v1, v1.files.length), 3);
  assert.equal(delayAt(v1, 1, 8, 3), 130);
});

test('clips: seq с повторами пересчитывается под кадры клипа, задержки — по показам', () => {
  // Круг 1: показы 0..3 (a b a c), круг 2: показы 4..6 (d d e — кадр d дважды)
  const a = { files: ['a', 'b', 'c', 'd', 'e'], seq: [0, 1, 0, 2, 3, 3, 4], delays: [1, 2, 3, 4, 5, 6, 7], clips: [0, 4] };
  const v0 = clipView(a, 0);
  assert.deepEqual(v0.files, ['a', 'b', 'c']);
  assert.deepEqual(v0.seq, [0, 1, 0, 2]);
  assert.deepEqual(v0.delays, [1, 2, 3, 4]);
  const v1 = clipView(a, 1);
  assert.deepEqual(v1.files, ['d', 'e']);
  assert.deepEqual(v1.seq, [0, 0, 1]);
  assert.deepEqual(v1.delays, [5, 6, 7]);
  assert.deepEqual([0, 1, 2, 3].map((p) => frameAt(v1, p)), [0, 0, 1, 0]);
  // Кадры клипа не по порядку номеров: порядок первого показа
  const b = { files: ['a', 'b', 'c'], seq: [2, 0, 1, 2], clips: [0, 2] };
  assert.deepEqual(clipView(b, 0).files, ['c', 'a']);
  assert.equal(clipView(b, 0).seq, undefined);
  assert.deepEqual(clipView(b, 1).files, ['b', 'c']);
});

test('clips: нет поля, одно число или негодный список — альбом как раньше', () => {
  const files = ['a', 'b', 'c'];
  for (const clips of [undefined, [], [0], [1, 2], [0, 0], [0, 3], [0, 2, 1], 'x']) {
    const a = { files, clips };
    assert.equal(clipCount(a), 0);
    assert.equal(clipView(a, 0), a);
  }
  const ok = { files, clips: [0, 1] };
  assert.equal(clipView(ok, 2), ok, 'номер вне списка');
  assert.equal(clipOf({ files }, 'a'), null);
});

test('clips: clipOf находит клип и номер кадра; клип из одного кадра — картинка', () => {
  const a = { files: ['a', 'b', 'c', 'd'], clips: [0, 1, 3] };
  assert.deepEqual(clipOf(a, 'c'), { clip: 1, index: 1 });
  assert.deepEqual(clipOf(a, 'd'), { clip: 2, index: 0 });
  assert.equal(clipOf(a, 'zzz'), null);
  assert.deepEqual(clipView(a, 0).files, ['a']);
});
