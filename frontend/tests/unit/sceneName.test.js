import test from 'node:test';
import assert from 'node:assert/strict';
import { tidyTitle, optionName, isNameless } from '../../src/sceneName.js';

// Названия сцен при показе. Примеры выдуманы по образцу настоящих

test('tidyTitle: перенос строки — пробел, номер двойника «(N)» убран', () => {
  assert.equal(tidyTitle('Ch: Lantern: Act 3: \nTwo-person dinner \n(watching harvest ceremony)'), 'Ch: Lantern: Act 3: Two-person dinner (watching harvest ceremony)');
  assert.equal(tidyTitle('Scene Tobin 1 (2)'), 'Scene Tobin 1');
  assert.equal(tidyTitle("Old Man Tobin — Tobin's Home (7)"), "Old Man Tobin — Tobin's Home");
  // Номер, которым галерея различает одинаковые названия вкладки, остаётся
  assert.equal(tidyTitle('Herb Doctor 3'), 'Herb Doctor 3');
});

test('tidyTitle: первая реплика, обрезанная сервером на 60-м знаке, кончается на границе слова многоточием', () => {
  const raw = 'Welcome to the reading room of the Lantern Hall... How may\nw';
  assert.equal(raw.length, 60);
  assert.equal(tidyTitle(raw), 'Welcome to the reading room of the Lantern Hall... How may…');
  assert.equal(tidyTitle('"Hah, hah... My legs feel fine, but the old bridge feels wei'), '"Hah, hah... My legs feel fine, but the old bridge feels…');
  // Обрезали сразу после запятой — слово целое
  assert.equal(tidyTitle("The clerk looks up and silently, as ever, shuts Mira's book,"), "The clerk looks up and silently, as ever, shuts Mira's book…");
  // Кончилось на конце фразы — как есть
  assert.equal(tidyTitle("(The bells rang twice across the bay... It's nearly\nnoon!..."), "(The bells rang twice across the bay... It's nearly noon!...");
  // Без пробелов (японский): режем по знаку, многоточие в конце
  const ja = 'あ'.repeat(60);
  assert.equal(tidyTitle(ja), `${ja}…`);
  // Тот же обрезанный кусок с номером галереи
  assert.equal(tidyTitle(`${raw} 2`), 'Welcome to the reading room of the Lantern Hall... How may… 2');
});

test('tidyTitle: название с местом, обрезанное на 80-м знаке, — обе части по словам', () => {
  const raw = "Good evening, crew. Captain Marsh speaking. We set off at da — Harbour Office Ba";
  assert.equal(raw.length, 80);
  assert.equal(tidyTitle(raw), "Good evening, crew. Captain Marsh speaking. We set off at… — Harbour Office…");
  assert.equal(tidyTitle("[EV] Lighthouse lamp repair: SideStory early and late shift — Pier C_keeper's ho"), "Lighthouse lamp repair: SideStory early and late shift — Pier C_keeper's…");
});

test('tidyTitle: служебный код в начале и пометка «(代碼)» убраны, пока остаётся само название', () => {
  assert.equal(tidyTitle('EV005 花屋醬 (代碼)'), '花屋醬');
  assert.equal(tidyTitle('EV005魔女醬 (2)'), '魔女醬');
  assert.equal(tidyTitle('[EV91_07]灯台の見張り4(前半)'), '灯台の見張り4(前半)');
  assert.equal(tidyTitle('[318]ミラ — After the Fair (Puppet Theatre) (2)'), 'ミラ — After the Fair (Puppet Theatre)');
  assert.equal(tidyTitle('101:勉強中の魔法使い (2)'), '勉強中の魔法使い');
  // Не код: время, скобка со словами, код без названия
  assert.equal(tidyTitle('12:00 meeting'), '12:00 meeting');
  assert.equal(tidyTitle('[Lantern C-4] Room 6'), '[Lantern C-4] Room 6');
  assert.equal(tidyTitle('EV007'), 'EV007');
  assert.equal(tidyTitle(''), '');
});

test('tidyTitle: скобка и число в начале — код, только когда похожи на код; имя и год — часть названия', () => {
  // Прежнее правило срезало любую короткую скобку и любое «число:»
  assert.equal(tidyTitle('[Maria] Bath'), '[Maria] Bath');
  assert.equal(tidyTitle('[Prologue] The first night'), '[Prologue] The first night');
  assert.equal(tidyTitle('2024: A Space Odyssey'), '2024: A Space Odyssey');
  assert.equal(tidyTitle('[CG] Bath scene'), 'Bath scene');
  assert.equal(tidyTitle('[EV91_07] Name'), 'Name');
  assert.equal(tidyTitle('079: Night walk'), 'Night walk');
  assert.equal(tidyTitle('05:30 alarm'), '05:30 alarm');
});

test('tidyTitle: название без места ровно в 80 знаков — слово через границу убрано; не 60 и не 80 — как есть', () => {
  const raw = 'The knight and the princess spend a quiet evening by the fire in an old castle h';
  assert.equal(raw.length, 80);
  assert.equal(tidyTitle(raw), 'The knight and the princess spend a quiet evening by the fire in an old castle…');
  // Короче 80 (и не 60) — сервер не резал: последнее слово целое, многоточия нет
  assert.equal(tidyTitle(raw.slice(0, 78)), raw.slice(0, 78));
  assert.equal(tidyTitle(raw.slice(0, 61)), raw.slice(0, 61));
});

test('optionName: кнопка-картинка «имя|x|y» — имя без места и подчёркиваний, без букв — по номеру; остальные подписи — как есть', () => {
  const s = { choice_nth: (n) => `Вариант ${n}` };
  assert.equal(optionName('Tea_Menu|640|410', 0, s), 'Tea Menu');
  assert.equal(optionName('Door_1|-20|0', 0, s), 'Door 1');
  assert.equal(optionName('012|300|60', 2, s), 'Вариант 3');
  for (const x of ['Да', 'Wait_here', 'HP|100', 'Go|left|now', '1|2', '']) assert.equal(optionName(x, 0, s), x);
});

test('isNameless: служебное слово с номером, код и номер — своего названия нет; настоящее название с номером — есть', () => {
  for (const x of ['Сцена 12', 'Scene 3', 'Szene 104', 'Scene 2 3', 'Self Event1', 'Common Event 3', 'Event', 'シーン2', 'コモンイベント', '段階1', 'EV007', 'EV012 2', '#8', '12']) assert.equal(isNameless(x), true, x);
  for (const x of ['Herb Doctor 3', 'Разговор на крыше', 'Scene 3 — Beach', 'Сцена у моря', 'Day 3', 'Eventide', '勉強中の魔法使い']) assert.equal(isNameless(x), false, x);
});
