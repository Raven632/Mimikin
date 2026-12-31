import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookCols, lookErrText, lookFrom, lookSets } from '../../src/lookPick.js';
import ru from '../../src/locales/ru.js';
import en from '../../src/locales/en.js';
import de from '../../src/locales/de.js';

const set = (id, names, more = {}) => ({ id, name: '', value: '0', from: 'start', options: names.map((name, i) => ({ id: String(i), name, file: `k${i}.png` })), ...more });
const words = (looks, t = ru, want) => lookSets(t, looks, want).map((s) => [s.name, ...s.options.map((o) => o.name)]);

test('«Внешность»: имена игры — как есть, пустые — «Вид N»; у единственной настройки имени нет, у нескольких — «Внешность N»', () => {
  assert.deepEqual(words([set('v6', ['Плащ', 'Доспех', ''])]), [['', 'Плащ', 'Доспех', 'Вид 3']]);
  assert.deepEqual(words([set('v6', ['', ''], { name: 'Цвет плаща' })]), [['Цвет плаща', 'Вид 1', 'Вид 2']]);
  assert.deepEqual(words([set('v1', ['A', 'B', 'C'], { name: 'Hat Size' }), set('v2', ['', ''])]), [['Hat Size', 'A', 'B', 'C'], ['Внешность 2', 'Вид 1', 'Вид 2']]);
  assert.deepEqual(words([set('v2', ['', ''])], en), [['', 'Look 1', 'Look 2']]);
  assert.deepEqual(words([set('v2', ['', '']), set('v3', ['', ''])], de)[1], ['Aussehen 2', 'Variante 1', 'Variante 2']);
});

test('«Внешность»: пара из лавки «убрать — вернуть» — предмет, «Нет» и «Есть»; решают названия, а не положение переключателя', () => {
  assert.deepEqual(words([set('s6', ['Long Beard Remover', 'Long Beard Cream'])]), [['Long Beard', 'Нет', 'Есть']]);
  assert.deepEqual(words([set('s6', ['Long Beard Cream', 'Long Beard Remover'])]), [['Long Beard', 'Есть', 'Нет']]);
  assert.deepEqual(words([set('s5', ['Hornseraser', 'Hornserizer'])], en), [['Horns', 'Without', 'With']]);
  assert.deepEqual(words([set('s1', ['Снять шляпу', 'Надеть шляпу'])]), [['Шляпу', 'Нет', 'Есть']]);
  assert.deepEqual(words([set('s1', ['No hat', 'Red hat'])]), [['Hat', 'Нет', 'Есть']]);
  assert.deepEqual(words([set('s1', ['髭の除去', '髭の'])]), [['髭の', 'Нет', 'Есть']]);
});

test('«Внешность»: не пара — названия игры не трогаем', () => {
  // Второй о другом; убирают оба; слово «норка» — не «no»; трёх вариантов пара не бывает
  for (const names of [['Beard Remover', 'Scarf'], ['Beard Remover', 'Beard Eraser'], ['Nova hat', 'Red hat'], ['Beard Remover', 'Beard', 'Big Beard'], ['Remover', 'Cream'], ['', 'Raincoat']]) {
    assert.deepEqual(words([set('s1', names)])[0].slice(1), names.map((x, i) => x || `Вид ${i + 1}`), names.join());
  }
});

test('«Внешность»: нажатое отмечено до ответа сервера и считается выбором человека; остальные настройки как были', () => {
  const looks = [set('v1', ['A', 'B', 'C'], { from: 'save' }), set('v2', ['D', 'E'], { from: 'save' })];
  const now = lookSets(ru, looks, { v1: '2' });
  assert.deepEqual(now.map((s) => [s.value, s.from]), [['2', 'pick'], ['0', 'save']]);
  assert.deepEqual(lookSets(ru, looks).map((s) => [s.value, s.from]), [['0', 'save'], ['0', 'save']]);
});

test('«Внешность»: кадр альбома, с которого сняты образцы, доходит до окна — по нему решают, размыть ли их', () => {
  assert.equal(lookSets(ru, [set('v1', ['A', 'B'], { like: 's0.png' })])[0].like, 's0.png');
});

test('«Внешность»: откуда вид — одно слово на все настройки, если оно у них общее', () => {
  const from = (...list) => lookFrom(list.map((x) => ({ from: x })));
  assert.equal(from('save', 'save'), 'save');
  assert.equal(from('start'), 'start');
  assert.equal(from('pick', 'pick'), '');
  assert.equal(from('pick', 'save'), null);
  assert.equal(from('start', 'save'), null);
});

test('«Внешность»: образцов в ряд — на компьютере и на телефоне', () => {
  const cols = (...n) => lookCols(n.map((k) => ({ options: Array(k).fill({}) })));
  assert.deepEqual([cols(2), cols(3), cols(4), cols(6)], [[2, 2], [3, 3], [4, 2], [3, 3]]);
  assert.deepEqual(cols(3, 2, 2, 2), [4, 3]);
});

test('«Внешность»: не вышло — что именно и почему; ответ сервера без своего текста причиной не считается', () => {
  assert.equal(lookErrText(ru, { kind: 'save', why: new TypeError('Failed to fetch') }), 'Вид не сменился. Нет связи с сервером.');
  assert.equal(lookErrText(ru, { kind: 'save', why: Object.assign(new Error('look-failed'), { status: 500 }) }), 'Вид не сменился.');
  assert.equal(lookErrText(en, { kind: 'save', why: Object.assign(new Error(''), { status: 401 }) }), `${en.look.not_saved} ${en.err_status[401]}.`);
  assert.equal(lookErrText(de, { kind: 'list', why: null }), de.look.not_shown);
});

test('«Внешность»: тексты есть на трёх языках', () => {
  const keys = Object.keys(ru.look);
  for (const t of [en, de]) assert.deepEqual(Object.keys(t.look), keys);
});
