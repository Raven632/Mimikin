import test from 'node:test';
import assert from 'node:assert/strict';
import { firstSure, pollOf, retryAuto, wantAuto } from '../../src/peopleData.js';

test('описание само: просим один раз на игру и язык, но если запрос не дошёл — можно снова', () => {
  assert.equal(wantAuto('g\nru'), true);
  assert.equal(wantAuto('g\nru'), false);
  assert.equal(wantAuto('g\nde'), true, 'другой язык — свой запрос');
  retryAuto('g\nru');
  assert.equal(wantAuto('g\nru'), true);
  assert.equal(wantAuto('g\nru'), false);
});

test('опрос списка: перевод мест и условий — раз в 5 с, не дольше 3 мин; идёт описание или картинки — один таймер с их шагом', () => {
  const t0 = 1_000_000;
  let r = pollOf({ wordsPending: true }, {}, t0);
  assert.deepEqual(r, { ms: 5000, since: { words: t0 } });
  r = pollOf({ wordsPending: true }, r.since, t0 + 179e3);
  assert.equal(r.ms, 5000);
  r = pollOf({ wordsPending: true }, r.since, t0 + 181e3);
  assert.equal(r.ms, 0, 'дольше 3 минут — дальше по открытию вкладки');
  // Ожидание кончилось — его время забыто; начнётся снова — отсчёт заново
  r = pollOf({ wordsPending: false }, r.since, t0 + 200e3);
  assert.deepEqual(r, { ms: 0, since: {} });
  r = pollOf({ wordsPending: true }, r.since, t0 + 300e3);
  assert.deepEqual(r, { ms: 5000, since: { words: t0 + 300e3 } });
  // Описание идёт (кнопкой или само) — его опрос несёт и картинки, и перевод: второго таймера нет, шаг — его
  assert.equal(pollOf({ state: 'running', wordsPending: true }, {}, t0).ms, 3000);
  assert.equal(pollOf({ auto: true, picsPending: true, wordsPending: true }, {}, t0).ms, 3000);
  assert.equal(pollOf({ picsPending: true, wordsPending: true }, {}, t0).ms, 2000);
  // Картинки ждут дольше своего предела, а перевод ещё нет — спрашиваем шагом перевода
  assert.equal(pollOf({ picsPending: true, wordsPending: true }, { pics: t0 - 61e3, words: t0 - 10e3 }, t0).ms, 5000);
  // Описание шло, кончилось — картинки и перевод больше не ждут его опроса
  assert.equal(pollOf({ state: 'idle', wordsPending: true }, { run: t0 - 5e3, words: t0 - 5e3 }, t0).ms, 5000);
  // Ответа нет или ждать нечего
  assert.deepEqual(pollOf(null, { words: t0 }, t0), { ms: 0, since: {} });
  assert.equal(pollOf(false, {}, t0).ms, 0);
  assert.equal(pollOf({ state: 'idle' }, {}, t0).ms, 0);
});

test('«Дальше с ней»: сцена-догадка не останавливает строку — берётся первая уверенная, а если все догадки — { ev: "" }', async () => {
  const asked = [];
  const ask = async (ev) => { asked.push(ev); return ev === 'c' ? { sure: true, at: { map: 'Бар' } } : { sure: false, at: { map: 'Таверна' } }; };
  assert.deepEqual(await firstSure(['a', 'b', 'c', 'd'], ask), { ev: 'c', data: { sure: true, at: { map: 'Бар' } } });
  assert.deepEqual(asked, ['a', 'b', 'c'], 'после уверенной не спрашиваем');
  assert.deepEqual(await firstSure(['a', 'b'], ask), { ev: '', data: { sure: false } });
  assert.equal(await firstSure(['a'], ask, () => false), null, 'окно закрыли — ответа нет');
});
