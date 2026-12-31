import test from 'node:test';
import assert from 'node:assert/strict';
import * as status from '../../src/gameStatus.js';

const DAY = 24 * 3600 * 1000;
const now = Date.parse('2026-12-26T12:00:00Z');
const save = { level: 1, savedAt: now - DAY };

test('«играл по-настоящему»: от 10 минут, с сейвом — от трёх; автосейв на первой минуте не в счёт', () => {
  for (const [game, want] of [
    [{ playtime: 60, progress: save }, false], [{ playtime: 179, progress: save }, false], [{ playtime: 180, progress: save }, true],
    [{ playtime: 599, progress: null }, false], [{ playtime: 600, progress: null }, true], [{ progress: save }, false], [{}, false],
    // Вписал «Играю» сам — играет: иначе такой игры не было бы на Главной нигде. «Пройдено» — не про «продолжить»
    [{ playtime: 60, status: 'playing' }, true], [{ playtime: 60, status: 'done' }, false],
  ]) assert.equal(status.playedForReal(game), want, JSON.stringify(game));
});

test('статус сам по себе: открыли на минуту — всё ещё «Не начато»; «Играю» — играли по-настоящему и запускали за две недели', () => {
  for (const [game, want] of [
    [{ lastPlayed: 0, playtime: 0 }, 'new'],
    [{ lastPlayed: now - DAY, playtime: 60, progress: save }, 'new'],
    [{ lastPlayed: now - DAY, playtime: 300, progress: save }, 'playing'],
    [{ lastPlayed: now - 13 * DAY, playtime: 900 }, 'playing'],
    [{ lastPlayed: now - 15 * DAY, playtime: 900 }, ''],
    // Время пришло из сейва, в Mimikin игру не запускали
    [{ lastPlayed: 0, playtime: 900, progress: save }, ''],
  ]) assert.equal(status.autoStatus(game, now), want, JSON.stringify(game));
  assert.equal(status.effectiveStatus({ status: 'done', playtime: 0 }, now), 'done');
});

test('шестёрка дня: весь день одна, назавтра другая, за месяц видно всех; ни разу не запущенные — раньше открытых давно', () => {
  const games = Array.from({ length: 60 }, (_, i) => ({ id: `Game ${i}`, lastPlayed: i < 5 ? now - (90 + i) * DAY : 0, playtime: i < 5 ? 60 : 0 }));
  const six = (at, list = games) => status.unplayedOfDay(list, at).slice(0, 6).map((g) => g.id);
  const day = (n, hour = 10) => new Date(2026, 11, 1 + n, hour);

  const today = six(day(0));
  assert.deepEqual(six(day(0, 23), [...games].reverse()), today, 'час и порядок списка состава не меняют');
  // Добавили игру: она встаёт на своё место, остальные не перетасовываются
  assert.equal(today.filter((id) => !six(day(0), [...games, { id: 'New one' }]).includes(id)).length <= 1, true);
  assert.deepEqual(status.unplayedOfDay(games, day(0)).slice(-5).map((g) => g.id).sort(), games.slice(0, 5).map((g) => g.id));

  let same = 0;
  const seen = new Set();
  for (let n = 0; n < 30; n++) {
    const now6 = six(day(n)), next = six(day(n + 1));
    assert.notDeepEqual([...now6].sort(), [...next].sort());
    same += now6.filter((id) => next.includes(id)).length;
    now6.forEach((id) => seen.add(id));
  }
  assert.ok(same / 30 < 1.5, `изо дня в день повторяется в среднем ${same / 30} из 6`);
  assert.ok(seen.size >= 50, `за месяц показано ${seen.size} из 55`);
});

test('шестёрка дня: первой — открытая посмотреть последней, две недели; остальные открытые — в конце', () => {
  const at = (days) => now - days * DAY;
  const games = [{ id: 'never' }, { id: 'old', lastPlayed: at(5), playtime: 300 }, { id: 'last', lastPlayed: at(1), playtime: 120 }, { id: 'also never' }, { id: 'imported', lastPlayed: 0, playtime: 60 }];
  const ids = (when) => status.unplayedOfDay(games, new Date(when)).map((g) => g.id);
  const row = ids(now);
  assert.equal(row[0], 'last');
  assert.deepEqual(row.slice(1, 3).sort(), ['also never', 'never']);
  assert.deepEqual(row.slice(3).sort(), ['imported', 'old']);
  // Прошло две недели — в общую очередь
  assert.deepEqual(ids(at(1) + 14 * DAY).slice(0, 2).sort(), ['also never', 'never']);
  // День ряда считают с возврата на страницу, а игру открыли уже после него
  assert.equal(ids(at(2))[0], 'last');
});
