import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { catsOf, TAG_CAT_IDS } from '../../src/pictureTagCats.js';

// Ключи названий тегов читаем из файла как текст: в нём один тег на строку
const keys = [...readFileSync(new URL('../../src/locales/tags.ru.js', import.meta.url), 'utf8').matchAll(/^\s*"([^"]+)":/gm)].map((m) => m[1]);

test('каждый тег из tags.ru.js попадает в известный раздел, «Прочее» — меньше 10%', () => {
  assert.ok(keys.length > 100);
  const other = keys.filter((k) => catsOf(k) === 'other');
  for (const k of keys) assert.ok(TAG_CAT_IDS.includes(catsOf(k)), k);
  assert.ok(other.length < keys.length * 0.1, `прочее: ${other.length} из ${keys.length}: ${other.join(' ')}`);
});

test('неизвестный и пустой тег — «other»; пробелы и регистр не мешают', () => {
  assert.equal(catsOf('zzz_unknown'), 'other');
  assert.equal(catsOf(''), 'other');
  assert.equal(catsOf(undefined), 'other');
  assert.equal(catsOf('Long Hair'), 'body');
  assert.equal(catsOf('zzz_unknown_tag'), 'other');
  assert.equal(catsOf('Red Dress'), 'clothes');
  assert.equal(catsOf('school'), 'place');
});

// Теги разметчика, которых нет в списках: раздел по слову в имени (pictureTagCats.js, RULES)
test('тег без имени в списках получает раздел по слову: одежда, тело, место, персонаж, предметы, игра', () => {
  const want = {
    red_dress: 'clothes', white_shirt: 'clothes', winter_coat: 'clothes', leather_boots: 'clothes', straw_hat: 'clothes',
    drill_hair: 'body', multicolored_hair: 'body', red_eyes: 'body', city_street: 'place', outdoors: 'place', indoors: 'place',
    '2girls': 'character', '2boys': 'character', old_man: 'character', glass: 'items', visual_novel: 'game', zzz_odd: 'other',
  };
  for (const [tag, cat] of Object.entries(want)) assert.equal(catsOf(tag), cat, tag);
});

// Один и тот же тег в жанрах игр (api/src/data/tagcats.json) и в Галерее лежит в одном разделе: иначе человек видит разную раскладку.
// dark — осознанно разный: у игр мрачный сюжет, у картинок тёмный кадр.
// В контейнере dev-frontend папки api нет (там только frontend) — тест пропускается, в полной копии репозитория идёт
const API_CATS = new URL('../../../api/src/data/tagcats.json', import.meta.url);
test('общие теги игр и картинок в одних и тех же разделах', { skip: !existsSync(API_CATS) && 'нет api/ рядом с frontend/' }, () => {
  const api = JSON.parse(readFileSync(API_CATS, 'utf8')).tags;
  const same = new Set(['dark']);
  let shared = 0;
  for (const [cat, list] of Object.entries(api)) {
    for (const name of list) {
      const mine = catsOf(name);
      if (mine === 'other' || same.has(name)) continue;
      shared += 1;
      assert.equal(mine, cat, `«${name}»: в играх ${cat}, в картинках ${mine}`);
    }
  }
  assert.ok(shared > 20, `общих тегов всего ${shared}`);
});

// Выборка — обычные теги разметчика (те же, что в api/src/data/picture-tags.json): «Прочее» — единицы процентов, а не треть.
// Раньше в «Прочее» уходило 40% словаря: позы, лица, предметы и приёмы кадра раздела не имели
const SAMPLE = readFileSync(new URL('./pictureTagSample.txt', import.meta.url), 'utf8').split('\n').filter(Boolean);
test('выборка тегов разметчика: «Прочее» меньше 5%', () => {
  assert.ok(SAMPLE.length > 100);
  const other = SAMPLE.filter((k) => catsOf(k) === 'other');
  assert.ok(other.length < SAMPLE.length * 0.05, `прочее: ${other.length} из ${SAMPLE.length}: ${other.join(' ')}`);
});

test('новые разделы: поза, лицо, предметы, кадр', () => {
  const want = {
    sitting: 'pose', kneeling: 'pose', crossed_arms: 'pose', lying: 'pose', arms_up: 'pose',
    smile: 'face', blush: 'face', looking_at_viewer: 'face', closed_eyes: 'face', laughing: 'face',
    holding_sword: 'items', holding_cup: 'items', wine_glass: 'items', weapon: 'items', candle: 'items', smartphone: 'items', holding_hat: 'items',
    monochrome: 'frame', dutch_angle: 'frame', blue_theme: 'frame', simple_background: 'frame', english_text: 'frame',
    '1girl': 'character', multiple_girls: 'character', solo: 'character', sisters: 'character', wolf: 'character',
    pointy_ears: 'body', freckles: 'body',
  };
  for (const [tag, cat] of Object.entries(want)) assert.equal(catsOf(tag), cat, tag);
});

test('все разделы из списка есть в названиях на трёх языках', async () => {
  for (const lang of ['ru', 'en', 'de']) {
    const text = readFileSync(new URL(`../../src/locales/${lang}.js`, import.meta.url), 'utf8');
    const line = text.match(/^\s*tag_cats: \{([^\n]*)\},$/m)[1];
    for (const id of TAG_CAT_IDS) assert.match(line, new RegExp(`\\b${id}: "`), `${lang}: нет «${id}»`);
  }
});
