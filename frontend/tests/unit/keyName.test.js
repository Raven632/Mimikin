import test from 'node:test';
import assert from 'node:assert/strict';
import { keyName, TECH_NAME } from '../../src/keyName.js';

// Название альбома из ключа (строки «Сцен», подпись плитки) — как у сервера (api/src/utils/keyName.js, galleryRound3.test.js)

test('пометки сервера из букв срезаются, имя события «#693» остаётся', () => {
  assert.equal(keyName('a/b/#693'), '#693');
  // Номер после имени — пометка двойника, не имя
  assert.equal(keyName('a/b#693'), 'b');
  assert.equal(keyName('x#par'), 'x');
  assert.equal(keyName('x#693#par'), 'x');
  assert.equal(keyName('events/00012/#693#par'), '#693');
  assert.equal(keyName('scenes/m106e66/Ada-Walk#sprite2'), 'Ada-Walk');
  assert.equal(keyName('img/pictures/hm01#parts'), 'hm01');
  assert.equal(keyName('scenes/ce3/Сцена#2'), 'Сцена');
  assert.equal(keyName('scenes/ce1/Bath'), 'Bath');
});

test('подпись плитки прячет служебные имена, в том числе «#693», и оставляет человеческие', () => {
  for (const n of ['EV010s', 'a3', 'pic_12', keyName('scenes/m1e33/#693'), keyName('events/00012/#12#par')]) assert.ok(TECH_NAME.test(n), n);
  for (const n of ['Bath', keyName('scenes/ce1/Bath#par'), 'Ada-Walk', 'Сцена', '#693 Bath']) assert.ok(!TECH_NAME.test(n), n);
});
