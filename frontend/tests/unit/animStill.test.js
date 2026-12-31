import test from 'node:test';
import assert from 'node:assert/strict';
import { animLinks, sceneHasAnim, animCover, cgHidden } from '../../src/animStill.js';

// Анимация той же сцены в CG и «Сценах» (поцелуи Dusk River): альбом CG — кадр анимации того же события — в сетке CG
// становится анимацией; строка сцены получает значок; обложка анимации с сырой основой — первая склейка

const RAW = 'img/pictures/kiss_0001.png';
const KISS = { key: 'scenes/ce341/■ナミと花火', kind: 'animation', anim: true, w: 1200, h: 768, fps: 20,
  files: [RAW, '@cg/a1', '@cg/a2', '@cg/a3'], cover: RAW, seq: [0, 1, 2, 3, 2], delays: [33, 50, 50, 50, 50] };
// Неподвижный кадр той же сцены в CG: сцена без реплик (тот же круг один раз)
const STILL = { key: 'events/00012/■ナミと花火', kind: 'cg', w: 1200, h: 768, files: ['@cg/a2'], ev: 'ce341', cover: '@cg/a2', script: true, sum: { l: 0, p: 13 } };

test('кадр анимации в CG — сама анимация под ключом, событием и сценой альбома CG; обложка — его кадр', () => {
  const albums = [STILL, KISS];
  const s = animLinks(albums).stills.get(STILL);
  assert.ok(s);
  assert.deepEqual([s.key, s.kind, s.anim, s.files, s.seq, s.delays, s.cover, s.ev, s.script, s.sum, s.of],
    [STILL.key, 'cg', true, KISS.files, KISS.seq, KISS.delays, '@cg/a2', 'ce341', true, { l: 0, p: 13 }, KISS.key]);
  assert.equal(animLinks(albums), animLinks(albums), 'связи считаются один раз на оглавление');
  // Подпись плитки (название сцены с сервера) — тоже альбома CG
  const named = { ...STILL, label: 'Поцелуй' };
  assert.equal(animLinks([named, KISS]).stills.get(named).label, 'Поцелуй');
});

test('не подменяем: CG со своими кадрами, со сценой с репликами или без сводки, «Отдельные картинки», ролик-петля', () => {
  const own = { ...STILL, files: ['@cg/a2', '@cg/x'] };
  const talk = { ...STILL, sum: { l: 12, p: 3 } };
  const choice = { ...STILL, sum: { l: 0, p: 3, c: 1 } };
  const old = { ...STILL, sum: undefined };
  const guests = { ...STILL, scenes: [{ t: 'a', f: [0], sum: { l: 0 } }] };
  const loose = { ...STILL, loose: true, script: false };
  const movie = { key: 'scenes/ce9/x#loop', kind: 'animation', w: 0, h: 0, files: ['movies/a.webm', 'movies/b.webm'] };
  const inMovie = { key: 'events/00001/y', kind: 'cg', files: ['movies/a.webm'] };
  const { stills } = animLinks([own, talk, choice, old, guests, loose, KISS, movie, inMovie]);
  assert.equal(stills.size, 0);
  // Без сцены вовсе — подменяем (кадр из той же анимации, событие не нужно)
  const bare = { key: 'img/pictures/kiss', kind: 'cg', files: [RAW, '@cg/a1'] };
  assert.equal(animLinks([bare, KISS]).stills.get(bare)?.of, KISS.key);
});

test('анимация из кругов: подмена — круг, где лежат все кадры CG; кадры в разных кругах — нет', () => {
  const rounds = { key: 'scenes/m19e3/Maren', kind: 'animation', anim: true, files: ['@cg/p1', '@cg/p2', '@cg/q1', '@cg/q2'], cover: '@cg/p1', clips: [0, 2], once: [1] };
  const one = { key: 'events/00111/Maren', kind: 'cg', files: ['@cg/q2'] };
  const both = { key: 'events/00112/Maren', kind: 'cg', files: ['@cg/p1', '@cg/q1'] };
  const { stills } = animLinks([one, both, rounds]);
  const s = stills.get(one);
  assert.deepEqual([s.files, s.clips, s.once, s.key], [['@cg/q1', '@cg/q2'], undefined, true, one.key]);
  assert.equal(stills.has(both), false);
});

test('значок анимации у сцены: то же событие или два кадра одной анимации; у гостя — только по кадрам', () => {
  const links = animLinks([STILL, KISS]);
  assert.equal(sceneHasAnim('ce341', ['@cg/zz'], links), true, 'событие');
  assert.equal(sceneHasAnim('ce7', ['@cg/a1', '@cg/a3'], links), true, 'два кадра анимации');
  assert.equal(sceneHasAnim('ce7', ['@cg/a1', '@cg/zz'], links), false, 'один общий кадр — нет');
  assert.equal(sceneHasAnim('', ['@cg/a1', '@cg/a1'], links), false, 'тот же кадр дважды — один');
  assert.equal(sceneHasAnim('', [], links), false);
});

test('обложка анимации: сырой первый кадр под склейками — первая склейка; иначе — как была', () => {
  assert.equal(animCover(KISS.files), '@cg/a1');
  assert.equal(animCover(KISS.files, RAW), '@cg/a1');
  assert.equal(animCover(KISS.files, '@cg/a2'), '@cg/a2', 'обложку выбрали иначе — не трогаем');
  assert.equal(animCover(['a.png', 'b.png', 'c.png']), 'a.png', 'кадры — файлы');
  assert.equal(animCover(['a.png', '@cg/b', 'c.png']), 'a.png', 'не все склейки');
  assert.equal(animCover(['@cg/a', '@cg/b']), '@cg/a', 'новая сборка: первый кадр — уже склейка');
  assert.equal(animCover(['a.png']), 'a.png');
});

test('«N скрыто» в CG: у кадра анимации — одна плитка, сколько бы её кадров ни было скрыто; у альбома CG — скрытые кадры', () => {
  const hidden = new Set(['@cg/a1', '@cg/a2', '@cg/a3', '@cg/x']);
  const hiddenIn = (files) => (files.some((f) => hidden.has(f)) ? 'tag' : '');
  const s = animLinks([STILL, KISS]).stills.get(STILL);
  assert.equal(cgHidden(s, hiddenIn), 1, 'три скрытых кадра анимации — одна убранная плитка');
  assert.equal(cgHidden({ ...s, files: [RAW, '@cg/b1'] }, hiddenIn), 0);
  assert.equal(cgHidden({ key: 'events/1/x', kind: 'cg', files: ['@cg/a1', '@cg/x', '@cg/y'] }, hiddenIn), 2, 'кадры альбома CG уходят по одному');
});
