import test from 'node:test';
import assert from 'node:assert/strict';
import { fitBar, nextStep, wordW, ICON_W, BAR_MAX } from '../../src/viewerBar.js';

// Панель просмотра на телефоне — не больше пяти кнопок в одну строку; что не влезло слева, уходит в «Ещё»
const btn = (key, rank, word) => ({ key, rank, w: word ? wordW(word) : ICON_W });

test('компьютер: всё слева остаётся, «Ещё» — только если есть строки', () => {
  assert.deepEqual([...fitBar([btn('scene', 0, 'Смотреть сцену'), btn('play', 1, 'Проиграть'), btn('show', 2, 'Показ')], 3, 0, false).keep], ['scene', 'play', 'show']);
  assert.equal(fitBar([btn('show', 0, 'Показ')], 1, 0, false).more, false);
  assert.equal(fitBar([btn('show', 0, 'Показ')], 1, 2, false).more, true);
});

test('телефон: картинка — «Показ», «Заполнить», сердце, «Ещё»', () => {
  const r = fitBar([btn('show', 0, 'Показ')], 2, 4, true);
  assert.deepEqual([...r.keep], ['show']);
  assert.equal(r.more, true);
});

test('телефон: анимация со сценой — «Сцена» и «Пауза», «Показ» уходит в меню (и без «Заполнить» тоже: не влезает по ширине)', () => {
  const left = [btn('scene', 0, 'Сцена'), btn('play', 1, 'Проиграть'), btn('show', 2, 'Показ')];
  for (const right of [1, 2]) {
    const r = fitBar(left, right, 3, true);
    assert.deepEqual([...r.keep].sort(), ['play', 'scene']);
    assert.equal(r.more, true);
    assert.ok(r.keep.size + right + 1 <= BAR_MAX);
  }
});

test('телефон: немецкие слова длиннее — вторая кнопка со словом уходит в меню, а не за край', () => {
  const r = fitBar([btn('play', 1, 'Abspielen'), btn('show', 2, 'Diashow')], 2, 3, true);
  assert.deepEqual([...r.keep], ['play']);
});

test('телефон: идёт показ — первыми он и его секунды, «Сцена» уходит в меню', () => {
  const r = fitBar([btn('scene', 2, 'Сцена'), btn('show', 0, 'Показ'), btn('step', 1)], 2, 1, true);
  assert.deepEqual([...r.keep].sort(), ['show', 'step']);
});

test('телефон: строк меню нет, но слева не влезло — «Ещё» появляется и занимает место', () => {
  const r = fitBar([btn('scene', 2, 'Сцена'), btn('play', 3, 'Пауза'), btn('show', 0, 'Показ'), btn('step', 1)], 2, 0, true);
  assert.equal(r.more, true);
  assert.deepEqual([...r.keep].sort(), ['show', 'step']);
});

test('телефон: ролик — «Показ» и сердце, «Ещё» не нужна', () => {
  const r = fitBar([btn('show', 0, 'Показ')], 1, 0, true);
  assert.deepEqual([...r.keep], ['show']);
  assert.equal(r.more, false);
});

test('секунды показа по кругу', () => {
  const STEPS = [3, 5, 10, 20];
  assert.equal(nextStep(3, STEPS), 5);
  assert.equal(nextStep(5, STEPS), 10);
  assert.equal(nextStep(20, STEPS), 3);
  assert.equal(nextStep(7, STEPS), 3);
});
