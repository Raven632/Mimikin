import test from 'node:test';
import assert from 'node:assert/strict';
import ru from '../../src/locales/ru.js';
import en from '../../src/locales/en.js';
import de from '../../src/locales/de.js';
import { firstShelf, isOwn, runRows, shelvesOf, whyOf, whyTitle } from '../../src/momentShelves.js';

const m = (id, at, extra = {}) => ({ id, at, kind: 'mark', save: true, label: '', map: '', ...extra });
const auto = (id, at, why, extra = {}) => ({ id, at, kind: 'auto', why, save: true, label: '', map: '', ...extra });

test('Полки: свои — только kind mark с сейвом; точки перемотки и кадры без сейва — не свои', () => {
  const items = [m('a', 3), auto('r', 2, 'scene'), { id: 's', at: 1, kind: 'shot', save: false }, m('o', 4, { kind: 'own' })];
  const sh = shelvesOf(items, []);
  assert.deepEqual(sh.own.map((x) => x.id), ['o', 'a']);
  assert.deepEqual(sh.pictures.map((x) => x.id), ['s']);
  assert.deepEqual(sh.rewind.map((x) => x.id), ['r']);
  // Ответ без поля save (старые записи) — момент с сейвом; save: false — кадр
  assert.equal(isOwn({ id: 'x', at: 1, kind: 'mark' }), true);
  assert.equal(isOwn({ id: 'x', at: 1, kind: 'mark', save: false }), false);
});

test('Полки: системная точка «перед читом» (в том числе старая, legacy) — в перемотке, не среди своих', () => {
  const sh = shelvesOf([auto('c', 5, 'cheat', { label: 'До открытия сцен' }), auto('l', 4, 'cheat', { legacy: true })], []);
  assert.equal(sh.own.length, 0);
  assert.deepEqual(sh.rewind.map((x) => x.id), ['l', 'c']);
  assert.equal(whyOf(sh.rewind[1]), 'cheat');
});

test('Полки: «Где вышли» — одна, самая свежая, на прохождение; остальные выходы того же прохождения не показываем', () => {
  const items = [
    auto('e1', 10, 'exit', { run: 2 }), auto('e2', 30, 'exit', { run: 2 }), auto('e3', 20, 'exit', { run: 2 }),
    auto('x1', 5, 'exit', { run: 1 }), auto('t', 25, 'timer', { run: 2 }),
  ];
  const sh = shelvesOf(items, []);
  assert.deepEqual(sh.exits.map((x) => x.id), ['e2', 'x1']);
  assert.deepEqual(sh.rewind.map((x) => x.id), ['x1', 't', 'e2']);
});

test('Перемотка — от старых к новым, ряды по прохождениям: «нынешнее» первым, «Раньше» (без номера) последним', () => {
  const sh = shelvesOf([
    auto('a', 10, 'timer', { run: 1 }), auto('b', 30, 'scene', { run: 2 }), auto('c', 20, 'timer', { run: 2 }),
    auto('d', 5, 'timer'), auto('e', 40, 'exit', { run: 2 }),
  ], []);
  const rows = runRows(sh.rewind);
  assert.deepEqual(rows.map((r) => r.run), [2, 1, 0]);
  assert.deepEqual(rows[0].points.map((x) => x.id), ['c', 'b', 'e']);
  assert.deepEqual(rows.map((r) => r.current), [true, false, false]);
  // Ряд кончается «Где вышли» — черта справа подписана «вышли», иначе «сейчас»
  assert.deepEqual(rows.map((r) => r.ended), [true, false, false]);
});

test('Нынешнее прохождение — то, где самая свежая точка, а не самый большой номер', () => {
  const rows = runRows(shelvesOf([auto('a', 10, 'timer', { run: 1 }), auto('b', 50, 'scene', { run: 1 }), auto('c', 30, 'timer', { run: 2 })], []).rewind);
  assert.deepEqual(rows.map((r) => r.run), [1, 2]);
  assert.deepEqual(rows.map((r) => r.current), [true, false]);
});

test('Перемотка без номеров прохождений — один ряд, он и есть нынешний', () => {
  const rows = runRows(shelvesOf([auto('a', 1, 'timer'), auto('b', 2, 'timer')], []).rewind);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].current, true);
});

test('С какой полки открыть: «Мои», если есть; иначе сейвы; иначе перемотка', () => {
  const at = (items, slots) => firstShelf(shelvesOf(items, slots));
  assert.equal(at([m('a', 1), auto('r', 2, 'timer')], [{ key: 'slot1' }]), 'mine');
  assert.equal(at([auto('r', 2, 'timer')], [{ key: 'slot1' }]), 'saves');
  assert.equal(at([auto('r', 2, 'timer')], []), 'rewind');
  // Кадры без сейва лежат внизу «Моих» — окно открывается на них, а не на «Сейвах»
  assert.equal(at([{ id: 's', at: 1, kind: 'shot', save: false }], [{ key: 'slot1' }]), 'mine');
  assert.equal(at(null, null), 'mine');
});

test('Подпись точки перемотки: причина и что за ней; «перед читом» — своя подпись', () => {
  const t = ru;
  assert.equal(whyTitle(auto('a', 1, 'battle', { label: 'Слизни' }), t), 'Перед боем: Слизни');
  assert.equal(whyTitle(auto('b', 1, 'cheat', { label: 'До облегчения' }), t), 'До облегчения');
  assert.equal(whyTitle(auto('c', 1, 'cheat'), t), t.shots_why.cheat);
  assert.equal(whyTitle(auto('d', 1, 'exit', { mid: true, label: 'Ты опять опоздал' }), t), 'Где вышли: Ты опять опоздал');
});

test('Тексты вкладки «Моменты» есть на трёх языках, старые слова «Продолжить» ушли с точек входа', () => {
  const keys = ['shots_shelf_mine', 'shots_shelf_mine_short', 'shots_shelf_saves', 'shots_shelf_saves_short', 'shots_of', 'shots_select', 'shots_cancel',
    'shots_picked', 'shots_remove_many', 'shots_undo_moments', 'shots_undo_frames', 'shots_undo_total', 'shots_undo_hint', 'shots_restore', 'shots_restore_full',
    'shots_mine_note', 'shots_mine_note_touch', 'shots_run_now', 'shots_ended', 'shots_now', 'shots_frames', 'saves_note', 'continue_other', 'choices_before'];
  for (const [name, t] of [['ru', ru], ['en', en], ['de', de]]) {
    for (const k of keys) assert.ok(t[k] !== undefined && t[k] !== '', `${name}: ${k}`);
    // «Перемотка» — рабочий экран: абзаца-вступления над точками больше нет (12.12)
    assert.equal(t.shots_rewind_note, undefined, `${name}: вступление «Перемотки» удалено`);
    assert.ok(t.shots_why.cheat && t.shots_why_short.cheat, `${name}: причина cheat`);
    assert.equal(t.continue_pick, undefined, `${name}: «Выбрать сейв» удалён`);
    assert.equal(typeof t.shots_picked(3), 'string');
  }
  assert.equal(ru.shots_play, 'Играть отсюда');
  assert.equal(ru.choices_try, ru.shots_play);
  assert.equal(en.choices_try, en.shots_play);
  assert.equal(de.choices_try, de.shots_play);
  assert.equal(ru.handoff.take, 'Играть здесь');
  assert.equal(ru.recap.go, 'Играть');
  // Экран падения говорит то же слово, что главная строка (GameCrash берёт continue_label), а своего ключа у него нет
  for (const t of [ru, en, de]) assert.equal(t.game_crash.resume, undefined);
  assert.equal(en.continue_label, 'Continue');
  assert.equal(de.continue_label, 'Weiterspielen');
  assert.match(ru.shots_undo_moments(3), /^Убрано 3 момента$/);
  assert.match(ru.shots_undo_moments(5), /моментов$/);
});
