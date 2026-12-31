import test from 'node:test';
import assert from 'node:assert/strict';
import { fold, slotOf, heard, BGS_MAX, LOOPED, rate, volume } from '../../src/sceneFold.js';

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

test('fold: игра убрала картинку (gone) — она же, приглушённая, до следующей картинки или анимации; анимация — неподвижным кадром', () => {
  const steps = [
    { k: 'pic', i: 1, box: [1, 2, 3, 4] }, { k: 'say' }, { k: 'gone' }, { k: 'say' },
    { k: 'pic', i: 2 }, { k: 'say' },
    { k: 'anim', f: [3, 4, 5], d: [3, 3, 3], loop: true, r: 1 }, { k: 'gone' }, { k: 'say' },
    { k: 'anim', f: [6, 7], d: [3, 3], loop: false }, { k: 'gone' }, { k: 'say' },
    { k: 'anim', f: [3, 4], d: [3, 3], loop: true }, { k: 'say' },
  ];
  const at = (n) => { const to = steps.findLastIndex((s, j) => s.k === 'say' && steps.slice(0, j + 1).filter((x) => x.k === 'say').length === n); const st = fold(steps, to, 0); return [st.pic, st.gone, !!st.anim]; };
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(at), [
    [1, false, false], [1, true, false],   // реплики 1 и 2: та же картинка, под второй — приглушённая
    [2, false, false],                     // новая картинка — сразу светлая
    [4, true, false],                      // петля стоит первым кадром круга
    [7, true, false],                      // разовая — последним
    [7, false, true],                      // новая анимация — светлая и идёт
  ]);
  assert.deepEqual(fold(steps, 3, 0).box, [1, 2, 3, 4]);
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

// Плагины слоёного фона: у фона свой канал (ch), обычный — без него; stop гасит свой канал, с all — все, что с него начинаются
test('fold: фон в несколько слоёв — каждый канал сам по себе, stop гасит один, с all — все; старый сценарий без каналов — как раньше', () => {
  const bgs = (f, ch) => ({ k: 'snd', kind: 'bgs', f, ...(ch === undefined ? {} : { ch }) });
  const stop = (more) => ({ k: 'stop', kind: 'bgs', fade: 0, ...more });
  const steps = [{ k: 'snd', kind: 'bgm', f: 'm' }, bgs('rain'), bgs('wind', 2), bgs('fire', '+a'), bgs('sea', '+b'), bgs('storm', 2),
    stop({ ch: '+a' }), stop({ ch: '+', all: true }), bgs('fire', '+a'), stop({}), bgs('rain'), stop({ all: true })];
  const on = (to) => Object.values(fold(steps, to, 0).want).filter(Boolean).map((x) => x.f).sort().join(' ');
  assert.equal(on(5), 'fire m rain sea wind');
  assert.equal(on(6), 'fire m rain sea storm', 'новый звук на канале — вместо прежнего на нём же');
  assert.equal(on(7), 'm rain sea storm');
  assert.equal(on(8), 'm rain storm', '«все добавленные»: обычный фон и линии играют дальше');
  assert.equal(on(10), 'fire m storm', 'остановка без канала — обычный фон, как в старом сценарии');
  assert.equal(on(12), 'm', 'все фоны, музыка цела');
  assert.equal(slotOf({ kind: 'bgs' }), 'bgs');
  assert.deepEqual([fold([bgs('a'), bgs('b')], 2, 0).want.bgs.f, fold([bgs('a'), stop({})], 2, 0).want.bgs], ['b', null], 'без каналов фон один');
});

test('heard: фонов разом — не больше BGS_MAX, самые громкие; музыка, голоса и порядок не при чём, меньше предела — тот же объект', () => {
  const bgs = (vol) => ({ k: 'snd', kind: 'bgs', f: `${vol}`, vol });
  const few = { bgm: { kind: 'bgm', vol: 1 }, bgs: bgs(10), bgs2: null, bgs3: bgs(20) };
  assert.equal(heard(few), few);
  const many = { bgm: { kind: 'bgm', vol: 1 }, vloop0: { kind: 'vloop', vol: 1 }, bgs: bgs(10), ...Object.fromEntries(Array.from({ length: BGS_MAX }, (_, k) => [`bgs${k + 2}`, bgs(20 + k)])) };
  const got = heard(many);
  assert.deepEqual(Object.keys(got).filter((x) => !got[x]), ['bgs'], 'замолчал самый тихий');
  assert.equal(many.bgs.vol, 10, 'что хочет сцена — не тронуто');
  assert.equal(heard({ ...many, bgs3: null }).bgs.vol, 10, 'один остановился — тихий вернулся');
});
