import test from 'node:test';
import assert from 'node:assert/strict';
import { tidyTitle } from '../../src/sceneName.js';

// Названия сцен при показе (12.12.2026). Примеры выдуманы по образцу настоящих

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
  assert.equal(tidyTitle("The man approaches and without warning, grabs Mira's basket,"), "The man approaches and without warning, grabs Mira's basket…");
  // Кончилось на конце фразы — как есть
  assert.equal(tidyTitle("(I heard the sound of the door locking... It's about\ntime..."), "(I heard the sound of the door locking... It's about time...");
  // Без пробелов (японский): режем по знаку, многоточие в конце
  const ja = 'あ'.repeat(60);
  assert.equal(tidyTitle(ja), `${ja}…`);
  // Тот же обрезанный кусок с номером галереи
  assert.equal(tidyTitle(`${raw} 2`), 'Welcome to the reading room of the Lantern Hall... How may… 2');
});

test('tidyTitle: название с местом, обрезанное на 80-м знаке, — обе части по словам', () => {
  const raw = "Hello, everyone. My name is Tobin Marsh. I'm here today to s — Merchants Guild H";
  assert.equal(raw.length, 80);
  assert.equal(tidyTitle(raw), "Hello, everyone. My name is Tobin Marsh. I'm here today to… — Merchants Guild…");
  assert.equal(tidyTitle("[EV] Automatic execution: MainStory morning and afternoon — Route B_janitor's ro"), "Automatic execution: MainStory morning and afternoon — Route B_janitor's…");
});

test('tidyTitle: служебный код в начале и пометка «(代碼)» убраны, пока остаётся само название', () => {
  assert.equal(tidyTitle('EV005 花屋醬 (代碼)'), '花屋醬');
  assert.equal(tidyTitle('EV005魔女醬 (2)'), '魔女醬');
  assert.equal(tidyTitle('[EV09_04]ダンジョン探索4(前半)'), 'ダンジョン探索4(前半)');
  assert.equal(tidyTitle('[259]ミラ — Post-Event Map (Minigame Hall) (2)'), 'ミラ — Post-Event Map (Minigame Hall)');
  assert.equal(tidyTitle('101:勉強中の魔法使い (2)'), '勉強中の魔法使い');
  // Не код: время, скобка со словами, код без названия
  assert.equal(tidyTitle('12:00 meeting'), '12:00 meeting');
  assert.equal(tidyTitle('[Nightmare B-2] Area 8'), '[Nightmare B-2] Area 8');
  assert.equal(tidyTitle('EV007'), 'EV007');
  assert.equal(tidyTitle(''), '');
});

test('tidyTitle: скобка и число в начале — код, только когда похожи на код; имя и год — часть названия', () => {
  // Ревью 12.12: прежнее правило срезало любую короткую скобку и любое «число:»
  assert.equal(tidyTitle('[Maria] Bath'), '[Maria] Bath');
  assert.equal(tidyTitle('[Prologue] The first night'), '[Prologue] The first night');
  assert.equal(tidyTitle('2024: A Space Odyssey'), '2024: A Space Odyssey');
  assert.equal(tidyTitle('[CG] Bath scene'), 'Bath scene');
  assert.equal(tidyTitle('[EV09_04] Name'), 'Name');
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
