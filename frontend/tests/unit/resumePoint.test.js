import test from 'node:test';
import assert from 'node:assert/strict';
import ru from '../../src/locales/ru.js';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { latestOf, launchPoint, pickResume, useResumePoint } from '../../src/resumePoint.js';

const slot = (key, at, extra = {}) => ({ key, current: { at, summary: { map: 'Hall' } }, ...extra });
const m = (id, at, extra = {}) => ({ id, at, kind: 'mark', save: true, label: id, map: 'Hall', ...extra });
const auto = (id, at, why, extra = {}) => ({ id, at, kind: 'auto', why, save: true, label: id, map: 'Hall', ...extra });

test('pickResume: точки перемотки, «перед читом» и кадры без сейва — не откуда продолжить', () => {
  const { marks } = pickResume([], [auto('c', 9, 'cheat'), auto('t', 8, 'timer'), { id: 's', at: 7, kind: 'shot', save: false }, m('own', 1)]);
  assert.deepEqual(marks.map((x) => x.id), ['own']);
});

test('pickResume: «Где вышли» берётся, только если свежее всех сейвов и своих моментов', () => {
  const exit = auto('e', 100, 'exit');
  assert.deepEqual(pickResume([slot('slot1', 50)], [exit, m('own', 60)]).marks.map((x) => x.id), ['e', 'own']);
  assert.equal(pickResume([slot('slot1', 150)], [exit]).marks.length, 0);
  assert.equal(pickResume([], [exit, m('own', 120)]).marks[0].id, 'own');
  assert.equal(pickResume([], [exit]).marks[0].exit, true);
});

test('pickResume: середина сцены из прежней версии игры (stale) сама не берётся; свежий выход из нескольких — самый новый', () => {
  assert.equal(pickResume([], [auto('e', 100, 'exit', { mid: true, stale: true })]).marks.length, 0);
  assert.equal(pickResume([], [auto('e1', 10, 'exit'), auto('e2', 90, 'exit')]).marks[0].id, 'e2');
});

test('pickResume: слоты без нынешнего сейва отбрасываются, свежие первыми', () => {
  const { slots } = pickResume([slot('a', 10), { key: 'b' }, slot('c', 30)], []);
  assert.deepEqual(slots.map((s) => s.key), ['c', 'a']);
});

test('latestOf: самое свежее — сейв или момент; «Где вышли» называется местом; launchPoint', () => {
  const t = ru;
  const mark = latestOf(pickResume([slot('slot1', 10)], [m('own', 20, { label: 'Перед боссом' })]), t);
  assert.equal(mark.kind, 'moment');
  assert.equal(mark.name, 'Перед боссом');
  assert.deepEqual(launchPoint(mark), { mark: 'own' });
  const save = latestOf(pickResume([slot('slot2', 30)], [m('own', 20)]), t);
  assert.equal(save.kind, 'save');
  assert.deepEqual(launchPoint(save), { slot: 'slot2' });
  assert.equal(latestOf(pickResume([], [auto('t', 9, 'timer')]), t), null);
  assert.deepEqual(launchPoint(null), {});
});

// Игра на RPG Maker XP, VX или VX Ace (off): продолжать не с чего — сразу null («Играть» с титула), а не undefined
// («ответа ещё нет»: карточка ждала бы его и спросила точку при нажатии). Эффекты при отрисовке на сервере не идут — запросов нет
test('useResumePoint: off — сразу null, без него до ответа — undefined', () => {
  const asked = [];
  const fetchBefore = globalThis.fetch;
  globalThis.fetch = (url) => { asked.push(url); return new Promise(() => {}); };
  try {
    const Probe = ({ off }) => String(useResumePoint('Game', ru, 0, off));
    assert.equal(renderToStaticMarkup(createElement(Probe, { off: true })), 'null');
    assert.equal(renderToStaticMarkup(createElement(Probe, { off: false })), 'undefined');
    assert.deepEqual(asked, []);
  } finally {
    globalThis.fetch = fetchBefore;
  }
});
