import test from 'node:test';
import assert from 'node:assert/strict';
import ru from '../../src/locales/ru.js';
import en from '../../src/locales/en.js';
import de from '../../src/locales/de.js';
import { capRows, dayPlayOf, endingNumbers, ROWS_MAX, runName, runsVary, statsOf, switcherOf, viewOf } from '../../src/pathRuns.js';

const LINES = {
  now: 'r2',
  lines: [
    { id: 'r2', n: 2, from: 3000, to: 9000, playtime: 2400, count: 5 },
    { id: 'r1', n: 1, from: 1000, to: 2000, playtime: 50400, count: 5 },
    { id: 'legacy', n: 0, from: 100, to: 200, playtime: 0, count: 2 },
  ],
};
const e = (id, at, line, extra = {}) => ({ id, at, line, kind: 'map', label: `m${id}`, mapId: 1, ...extra });
const ITEMS = [
  e('a', 100, 'legacy'),
  e('s1', 1000, 'r1', { kind: 'start', how: 'new' }),
  e('b', 1100, 'r1', { mapId: 3 }),
  e('c', 1200, 'r1', { kind: 'scene', key: '3:5:40', playtime: 100 }),
  e('s2', 3000, 'r2', { kind: 'start', how: 'new' }),
  e('d', 3100, 'r2', { mapId: 3, again: true }),
  e('s3', 3500, 'r2', { kind: 'start', how: 'load', map: 'Sand City', playtime: 50400 }),
  e('g', 3600, 'ghost', { kind: 'start', how: 'boot' }),
  e('f', 3700, 'r2', { kind: 'scene', key: '3:5:40', again: true }),
];

test('Прохождения игрока: viewOf — «Это прохождение» берёт записи текущего с разрывами «Новая игра» и «Загружен сейв»', () => {
  const rows = viewOf(ITEMS, LINES, 'now');
  assert.deepEqual(rows.map((r) => r.id), ['s2', 'd', 's3', 'f']);
  assert.equal(rows[0].type, 'break');
  assert.equal(rows[0].how, 'new');
  assert.equal(rows[0].n, 2);
  assert.equal(rows[2].how, 'load');
  assert.equal(rows[2].place, 'Sand City');
});

test('Прохождения игрока: viewOf — «Все» с разрывами; start прохождения без номера скрыт; тихий разрыв при смене без start', () => {
  const rows = viewOf(ITEMS, LINES, 'all');
  assert.ok(!rows.some((r) => r.id === 'g'), 'boot без номера не виден');
  assert.deepEqual(rows.map((r) => r.id).filter((id) => id !== 'a'), ['s1', 'b', 'c', 's2', 'd', 's3', 'f']);
  // legacy → r1 без start между ними: тихий разрыв
  const q = rows.filter((r) => r.quiet);
  assert.equal(q.length, 0, 'у r1 есть start — тихий разрыв не нужен');
  const rows2 = viewOf([e('x', 1, 'legacy'), e('y', 2, 'r1')], LINES, 'all');
  assert.equal(rows2[1].quiet, true);
  assert.equal(rows2[1].n, 1);
});

test('Прохождения игрока: viewOf — выбранное прохождение по номеру; одно прохождение или нет /lines — лента без разрывов', () => {
  assert.deepEqual(viewOf(ITEMS, LINES, 'r1').map((r) => r.id), ['s1', 'b', 'c']);
  const one = { now: 'r1', lines: [LINES.lines[1]] };
  assert.ok(viewOf(ITEMS, one, 'now').every((r) => r.type === 'step'));
  assert.ok(viewOf(ITEMS, null, 'now').every((r) => r.type === 'step'));
  assert.equal(viewOf(ITEMS, null, 'now').length, ITEMS.filter((x) => x.kind !== 'start').length);
  // Текущее прохождение ещё без записей — пусто
  assert.deepEqual(viewOf(ITEMS, { ...LINES, now: 'new0' }, 'now'), []);
});

test('Прохождения игрока: switcherOf — только при двух и больше; текущего среди кнопок нет; «Раньше» последним', () => {
  assert.equal(switcherOf(null), null);
  assert.equal(switcherOf({ now: 'r1', lines: [LINES.lines[1]] }), null);
  assert.deepEqual(switcherOf(LINES).others.map((l) => l.id), ['r1', 'legacy']);
  // Текущее — «Раньше»: кнопки «Раньше» нет
  assert.deepEqual(switcherOf({ ...LINES, now: 'legacy' }).others.map((l) => l.id), ['r2', 'r1']);
});

test('Прохождения игрока: statsOf — разное, а не записи: карта в двух прохождениях одна, концовка дважды одна', () => {
  const rows = viewOf([
    e('1', 1, 'r1', { mapId: 3 }), e('2', 2, 'r2', { mapId: 3, again: true }), e('3', 3, 'r2', { mapId: 4 }),
    e('4', 4, 'r1', { kind: 'scene', key: '3:5:40' }), e('5', 5, 'r2', { kind: 'scene', key: '3:5:40', again: true }),
    e('6', 6, 'r1', { kind: 'ending', key: 'text:bad', label: 'BAD' }), e('7', 7, 'r2', { kind: 'ending', key: 'text:bad', label: 'BAD', again: true }),
    e('8', 8, 'r1', { kind: 'choice', label: 'Q', answer: 'A' }),
  ], LINES, 'all');
  assert.deepEqual(statsOf(rows), { places: 2, scenes: 1, choices: 1, endings: 1 });
});

test('Прохождения игрока: dayPlayOf — загрузка сейва на 14 ч и 40 мин новой игры дают 40 мин; скачок не быстрее часов на стене', () => {
  const step = (at, playtime, line) => ({ type: 'step', e: { at, playtime, line } });
  // Новая игра: 10 → 2400 с за 40 мин настоящего времени; потом загрузили сейв первого прохождения на 14 ч — другая линия
  assert.equal(dayPlayOf([step(0, 10, 'r2'), step(2_400_000, 2410, 'r2'), step(2_500_000, 50400, 'r1')]), 2400);
  // Тот же сейв догнали на более поздний: часы игры +10 000 с за минуту настоящего времени — засчитано 60 с
  assert.equal(dayPlayOf([step(0, 100, 'r1'), step(60_000, 10_100, 'r1')]), 60);
  // Шаг назад (загрузили более ранний сейв того же прохождения) не вычитается
  assert.equal(dayPlayOf([step(0, 5000, 'r1'), step(10_000, 1000, 'r1'), step(70_000, 1060, 'r1')]), 60);
  assert.equal(dayPlayOf([]), 0);
});

test('Прохождения игрока: endingNumbers — номер по ключу в порядке первой находки среди всех записей', () => {
  const m = endingNumbers([
    { id: 'a', kind: 'ending', key: 'text:x' }, { id: 'b', kind: 'map' }, { id: 'c', kind: 'ending', key: 'text:y' }, { id: 'd', kind: 'ending', key: 'text:x', again: true },
  ]);
  assert.equal(m.get('a'), 1);
  assert.equal(m.get('c'), 2);
  assert.equal(m.get('d'), 1);
});

test('Прохождения игрока: capRows — последние ROWS_MAX, «показать раньше» отдаёт всё; runsVary — только разные номера', () => {
  const rows = Array.from({ length: ROWS_MAX + 5 }, (_, i) => ({ i }));
  assert.equal(capRows(rows, false).length, ROWS_MAX);
  assert.equal(capRows(rows, false)[0].i, 5);
  assert.equal(capRows(rows, true).length, ROWS_MAX + 5);
  assert.equal(runsVary([{ r: 1 }, { r: 1 }, {}], (x) => x.r), false);
  assert.equal(runsVary([{ r: 1 }, { r: 0 }], (x) => x.r), true);
  assert.equal(runsVary([{ r: 2 }, {}], (x) => x.r), false);
});

test('Прохождения игрока: тексты — choices_runs, разрывы и имена на трёх языках', () => {
  assert.equal(ru.choices_runs([1]), 'в прохождении 1');
  assert.equal(ru.choices_runs([1, 3]), 'в прохождениях 1 и 3');
  assert.equal(ru.choices_runs([1, 2, 4]), 'в прохождениях 1, 2 и 4');
  assert.equal(ru.choices_runs([0]), 'раньше');
  assert.equal(ru.choices_runs([0, 2]), 'раньше и в прохождении 2');
  assert.equal(en.choices_runs([1, 3]), 'in playthroughs 1 and 3');
  assert.equal(en.choices_runs([0, 2]), 'earlier and in playthrough 2');
  assert.equal(de.choices_runs([2]), 'im Durchlauf 2');
  assert.equal(de.choices_runs([1, 2, 4]), 'in den Durchläufen 1, 2 und 4');
  assert.equal(de.choices_runs([0]), 'früher');
  assert.equal(runName(0, ru), 'Раньше');
  assert.equal(runName(2, en), 'Playthrough 2');
  assert.equal(ru.path_break_load('Sand City', '14 ч'), 'Загружен сейв: Sand City, 14 ч');
  assert.equal(ru.path_break_load('', ''), 'Загружен сейв');
  assert.equal(de.path_break_new(2), 'Neues Spiel: Durchlauf 2');
  for (const t of [ru, en, de]) {
    for (const k of ['path_runs', 'path_run_now', 'path_run_all', 'path_run', 'path_run_old', 'path_run_tip', 'path_run_old_tip', 'path_run_empty', 'path_break_new', 'path_break_load', 'path_again', 'path_more', 'choices_now', 'choices_runs', 'choices_from_run', 'saves_run']) assert.ok(t[k], k);
  }
  assert.equal(ru.choices_from_run(0), 'Откроет сейв из «Раньше»');
});
