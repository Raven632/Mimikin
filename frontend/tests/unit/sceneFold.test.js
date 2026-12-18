import test from 'node:test';
import assert from 'node:assert/strict';
import { fold, slotOf, LOOPED, rate, volume } from '../../src/sceneFold.js';

// Свёртка вынесена из SceneView без изменений: тест защищает её, пока ей пользуются плеер сцены и «Как кино»
test('fold: петли звука к реплике, остановка петли и голоса, голос только своей реплики', () => {
  const steps = [
    { k: 'snd', kind: 'bgm', f: 'a.ogg' },
    { k: 'snd', kind: 'vloop', ch: 1, f: 'v.ogg' },
    { k: 'snd', kind: 'voice', f: 'say1.ogg' },
    { k: 'say', text: '1' },
    { k: 'stop', kind: 'voice' },
    { k: 'snd', kind: 'bgm', f: 'b.ogg' },
    { k: 'say', text: '2' },
  ];
  const first = fold(steps, 3, 0);
  assert.equal(first.want.bgm.f, 'a.ogg');
  assert.equal(first.want.vloop1.f, 'v.ogg');
  assert.equal(first.voice.f, 'say1.ogg', 'голос в отрезке этой реплики звучит вместе с ней');
  const second = fold(steps, 6, 5);
  assert.equal(second.want.bgm.f, 'b.ogg');
  assert.equal(second.want.vloop1, null, 'stop voice глушит и голос по кругу');
  assert.equal(second.voice, null);
  assert.equal(fold(steps, 3, 3).voice, null, 'голос из прошлого отрезка уже отзвучал');
});

test('fold: картинка, затемнение, ролики без повтора после vwait', () => {
  const st = fold([
    { k: 'pic', i: 2, box: [1, 2, 3, 4] },
    { k: 'fx', t: 'fade', o: 0.5 },
    { k: 'vid', v: [{ s: 1, f: 'v.webm', keep: true }] },
    { k: 'vwait', s: 1 },
  ], 4, 0);
  assert.equal(st.pic, 2);
  assert.deepEqual(st.box, [1, 2, 3, 4]);
  assert.equal(st.dark.o, 0.5);
  assert.deepEqual(st.ends, [1]);
});

test('slotOf, LOOPED, rate, volume', () => {
  assert.equal(slotOf({ kind: 'vloop', ch: 3 }), 'vloop3');
  assert.equal(slotOf({ kind: 'bgm' }), 'bgm');
  assert.equal(LOOPED({ kind: 'bgs' }), true);
  assert.equal(LOOPED({ kind: 'voice' }), false);
  assert.equal(rate(300), 2);
  assert.equal(rate(), 1);
  assert.equal(volume(), 0.9);
  assert.equal(volume(150), 1);
});
