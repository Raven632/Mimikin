import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import ru from '../../src/locales/ru.js';
import en from '../../src/locales/en.js';
import de from '../../src/locales/de.js';
import { timeAgoShort } from '../../src/formatAgo.js';
import { blockText, duration, everyText, resultLine, split, stateOf } from '../../src/jobsView.js';

const NOW = Date.UTC(2026, 10, 15, 12, 0, 0);

test('краткая форма времени: «22 мин. назад» вместо «22 минуты назад», будущее — «через …»', () => {
  assert.equal(timeAgoShort(NOW - 22 * 60e3, 'ru', NOW), '22 мин. назад');
  assert.equal(timeAgoShort(NOW + 20 * 60e3, 'ru', NOW), 'через 20 мин.');
  assert.equal(timeAgoShort(NOW - 3 * 3600e3, 'ru', NOW), '3 ч назад');
  assert.equal(timeAgoShort(NOW - 22 * 60e3, 'en', NOW), '22 min. ago');
  assert.match(timeAgoShort(NOW - 22 * 60e3, 'de', NOW), /22 Min\./);
  assert.equal(timeAgoShort(NOW - 5e3, 'ru', NOW), 'сейчас');
  assert.equal(timeAgoShort(0, 'ru', NOW), '');
});

test('состояние строки: идущее важнее прошлого, выключенное и ещё не шедшее — своими словами', () => {
  assert.equal(stateOf({ running: { at: 1 }, last: { state: 'error' } }), 'running');
  assert.equal(stateOf({ running: null, off: 'offline', last: null }), 'off');
  assert.equal(stateOf({ running: null, off: '', last: null }), 'none');
  assert.equal(stateOf({ running: null, off: '', last: { state: 'partial' } }), 'partial');
});

test('«Сейчас» — идущее и упавшее; остальные по группам, пустые группы не показываются', () => {
  const jobs = [
    { id: 'a', group: 'sites', running: { at: 1 }, last: null },
    { id: 'b', group: 'sites', running: null, last: { state: 'error' } },
    { id: 'c', group: 'sites', running: null, last: { state: 'ok' } },
    { id: 'd', group: 'service', running: null, last: null },
  ];
  const { now, groups } = split(jobs);
  assert.deepEqual(now.map((j) => j.id), ['a', 'b']);
  assert.deepEqual(groups.map(([g, list]) => [g, list.map((j) => j.id)]), [['sites', ['c']], ['service', ['d']]]);
});

for (const [name, t] of [['ru', ru], ['en', en], ['de', de]]) {
  test(`${name}: итог, срок и длительность читаются словами языка`, () => {
    const S = t.set_jobs;
    assert.equal(resultLine({ state: 'ok', summary: { updates: 2, checked: 342 } }, S, name), `${S.sum.checked(342)}, ${S.sum.updates(2)}`, 'порядок слов не зависит от порядка ключей');
    assert.equal(resultLine({ state: 'error', error: 'HTTP 502' }, S, name), 'HTTP 502');
    assert.equal(resultLine({ state: 'error', error: '' }, S, name), S.error_unknown);
    assert.equal(resultLine({ state: 'skipped', summary: { why: 'cap' } }, S, name), S.skip_cap);
    assert.match(resultLine({ state: 'skipped', summary: { why: 'paused', until: NOW } }, S, name), /\d/);
    assert.ok(resultLine({ state: 'partial', summary: { checked: 3 } }, S, name).endsWith(S.partial_hint));
    assert.ok(resultLine({ state: 'interrupted', summary: null }, S, name).startsWith(S.interrupted));
    assert.equal(resultLine(null, S, name), '');
    assert.equal(duration(64, S, t), `1 ${t.unit_min} 4 ${S.unit_s}`);
    assert.equal(duration(7560, S, t), `2 ${t.unit_h} 6 ${t.unit_min}`);
    assert.equal(duration(0, S, t), '');
    assert.equal(everyText(0, S), S.manual_only);
    assert.equal(everyText(86400e3, S), S.every_day);
    assert.equal(everyText(3600e3, S), S.every_hour);
    assert.equal(everyText(3 * 3600e3, S), S.every_hours(3));
    assert.equal(everyText(30 * 60e3, S), S.every_min(30));
    assert.equal(blockText({ running: { at: 1 } }, S, name), S.blocked.running);
    assert.equal(blockText({ blocked: 'no-key' }, S, name), S.blocked['no-key']);
    assert.equal(blockText({ blocked: '', off: '' }, S, name), '');
  });

  test(`${name}: у каждой задачи сервера есть название и описание, а у каждой причины и вида — слова`, () => {
    const S = t.set_jobs;
    const ids = ['lookup', 'full', 'lines', 'tlr', 'tgd', 'tgb', 'bkp', 'bkc', 'trash', 'tlc', 'tmp', 'pics'];
    for (const id of ids) assert.ok(S.names[id] && S.desc[id], id);
    for (const k of ['running', 'ok', 'partial', 'error', 'skipped', 'interrupted', 'none', 'off']) assert.ok(S.states[k], k);
    for (const k of ['timer', 'manual', 'check', 'event']) assert.ok(S.by[k], k);
    for (const k of ['running', 'busy', 'offline', 'site-checks-off', 'no-key', 'option-off', 'lookup-paused', 'cap']) assert.ok(S.blocked[k], k);
    for (const k of ['asked', 'checked', 'found', 'updates', 'fresh', 'errors', 'resumed', 'removed', 'indexed', 'galleries', 'sent', 'steps', 'made']) assert.equal(typeof S.sum[k], 'function', k);
    assert.ok(t.set_tab_jobs && t.feel.tip.set.jobs && t.set_state.jobs_error(2) && t.set_state.jobs_running(1));
  });

  // Каталог сервера — источник правды: новая задача без названия в окне показалась бы голым id. Файл API есть не везде
  // (в контейнере интерфейса его нет), тогда сверка пропускается, а список выше остаётся
  test(`${name}: каждая задача из каталога сервера названа и описана`, (ctx) => {
    const file = new URL('../../../api/src/services/jobs.js', import.meta.url);
    if (!existsSync(file)) { ctx.skip('нет api/src/services/jobs.js рядом'); return; }
    const block = readFileSync(file, 'utf8').match(/const CATALOG = \{([\s\S]*?)\n\};/)?.[1] || '';
    const ids = [...block.matchAll(/^\s{4}(\w+): \{/gm)].map((m) => m[1]);
    assert.ok(ids.length > 8 && ids.includes('bkp') && ids.includes('bkc'), 'каталог разобран');
    for (const id of ids) assert.ok(t.set_jobs.names[id] && t.set_jobs.desc[id], id);
  });

  test(`${name}: окна подтверждения называют настоящие цифры из ответа службы`, () => {
    const S = t.set_jobs;
    const q = S.confirm.lookup({ due: 12, left: 30, limit: 30 });
    assert.ok(q.includes('12') && q.includes('30') && q.includes('10'), 'очередь: сколько ждёт, сколько кредитов осталось');
    assert.ok(!/\d/.test(S.confirm.lookup({ due: 0, left: 30, limit: 30 })), 'ждать нечего — цифр нет');
  });
}
