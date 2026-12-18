import test from 'node:test';
import assert from 'node:assert/strict';
import { avatarOf } from '../../src/avatarGrid.js';

// Пиксельный бюст «Кто есть кто»: тот же значок рисует и игра (api/public/rpg-fixes.js, avatarOf — копия этого файла: страница игры
// модулей библиотеки не видит). Один и тот же набор ожидаемых полос — здесь и в api/ingame.test.js: число полос и FNV-1a от их JSON.
// Поменяли рисунок — обновить набор в обоих тестах и копию в rpg-fixes, иначе бюст в игре и во вкладке разойдутся
const AVATAR_EXPECT = [['Vesna', 'f', { role: '', n: 35, h: 2854944808 }], ['衛兵', '', { role: 'guard', n: 32, h: 2448365679 }], ['Tobo', 'm', { role: '', n: 30, h: 2920499010 }]];
const fnvOf = (s) => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; } return h; };

test('пиксельный бюст: полосы на три имени — те же, что у копии в игре', () => {
  for (const [src, gender, want] of AVATAR_EXPECT) {
    const a = avatarOf(src, gender);
    assert.deepEqual({ role: a.role, n: a.rects.length, h: fnvOf(JSON.stringify(a.rects)) }, want, src);
  }
});

test('пиксельный бюст: роль по слову в имени — убор; одно имя — один значок', () => {
  assert.equal(avatarOf('Guard Captain', 'm').role, 'guard');
  assert.equal(avatarOf('シスター', 'f').role, 'robe');
  assert.deepEqual(avatarOf('Lira', 'f'), avatarOf('Lira', 'f'));
});
