import test from 'node:test';
import assert from 'node:assert/strict';
import { whoLabel, hoursText, toHere, pickedBy } from '../../src/friendsText.js';
import ru from '../../src/locales/ru.js';
import en from '../../src/locales/en.js';
import de from '../../src/locales/de.js';

test('whoLabel: до двух имён подряд, дальше «+N», имя длиннее 10 знаков режется, полный список — для чтения с экрана', () => {
  assert.deepEqual(whoLabel(['Анна']), { text: 'Анна', all: 'Анна' });
  assert.deepEqual(whoLabel(['Анна', 'Ваня']), { text: 'Анна, Ваня', all: 'Анна, Ваня' });
  const four = whoLabel(['Анна', 'Ваня', 'Боря', 'Ира']);
  assert.equal(four.text, 'Анна, Ваня +2');
  assert.equal(four.all, 'Анна, Ваня, Боря, Ира');
  assert.equal(whoLabel(['Александрийская', 'Ваня']).text, 'Александр…, Ваня');
  assert.deepEqual(whoLabel([]), { text: '', all: '' });
  assert.deepEqual(whoLabel(null), { text: '', all: '' });
});

test('hoursText: до часа — минуты, дальше — целые часы, пусто — пустая строка', () => {
  for (const [t, h, m] of [[ru, 'ч', 'мин'], [en, 'h', 'm'], [de, de.unit_h, de.unit_min]]) {
    assert.equal(hoursText(45, t), `45 ${m}`);
    assert.equal(hoursText(59, t), `59 ${m}`);
    assert.equal(hoursText(60, t), `1 ${h}`);
    assert.equal(hoursText(121, t), `2 ${h}`);
    assert.equal(hoursText(0, t), '');
    assert.equal(hoursText(undefined, t), '');
  }
});

test('toHere: берёт только числа и известный статус, чужие поля не пропускает, пустой ответ — null', () => {
  assert.equal(toHere(null), null);
  const d = toHere({
    me: { share: 'on' }, offer: false,
    friends: [{ name: 'Анна', minutes: 720, endings: { found: 2, total: 5 }, scenes: { found: 14, total: 30 }, rating: 5, status: 'done', id: 'x', notes: 'секрет' },
      { name: 'Ваня', minutes: 40, rating: 0, status: 'bogus' }, { name: '', minutes: 5 }],
  });
  assert.equal(d.share, 'on');
  assert.equal(d.friends.length, 2);
  assert.deepEqual(d.friends[0], { name: 'Анна', minutes: 720, endings: { found: 2, total: 5 }, scenes: { found: 14, total: 30 }, rating: 5, status: 'done' });
  assert.deepEqual(d.friends[1], { name: 'Ваня', minutes: 40, endings: null, scenes: null, rating: 0, status: '' });
  assert.equal(toHere({ me: { share: 'zzz' }, friends: 'x' }).share, '');
});

test('pickedBy: имена по номерам сервера; нет вопроса, варианта или имени — пусто', () => {
  const picks = { people: ['Анна', 'Ваня'], picks: { q1: { 1: [0, 1], 2: [1, 9] } } };
  assert.deepEqual(pickedBy(picks, 'q1', 1), ['Анна', 'Ваня']);
  assert.deepEqual(pickedBy(picks, 'q1', 2), ['Ваня']);
  assert.deepEqual(pickedBy(picks, 'q1', 0), []);
  assert.deepEqual(pickedBy(picks, 'zz', 1), []);
  assert.deepEqual(pickedBy(null, 'q1', 1), []);
});

test('тексты друзей есть во всех трёх языках с одним набором ключей', () => {
  const keys = (F) => Object.keys(F).sort().join();
  assert.equal(keys(ru.friends), keys(en.friends));
  assert.equal(keys(ru.friends), keys(de.friends));
  assert.equal(Object.keys(ru.friends.status).join(), Object.keys(de.friends.status).join());
  assert.equal(ru.friends.endings(2, 5), 'концовки 2 из 5');
  assert.equal(ru.friends.endings(2, 0), 'концовки: 2');
});
