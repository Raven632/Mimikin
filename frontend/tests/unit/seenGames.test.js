import test from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
const { markSeen, seenAt, recentSeen, resetSeen } = await import('../../src/seenGames.js');

test('открытая игра помнится со временем; повторное открытие поднимает её вперёд', () => {
  resetSeen(); mem.clear();
  markSeen({ key: 'itch:1', title: 'One' }, 1000);
  markSeen({ key: 'itch:2', titleTr: 'Два', title: 'Two' }, 2000);
  markSeen({ key: 'itch:1', title: 'One' }, 3000);
  assert.equal(seenAt('itch:1'), 3000);
  assert.equal(seenAt('itch:9'), 0);
  assert.deepEqual(recentSeen().map((x) => x.title), ['One', 'Two']);
  assert.deepEqual(recentSeen().map((x) => x.shown), [undefined, 'Два'], 'показываем перевод, ищем по исходному');
  assert.equal(recentSeen(1).length, 1);
});

test('память переживает перезагрузку страницы и не растёт без конца', () => {
  for (let i = 0; i < 250; i++) markSeen({ key: `k${i}`, title: `T${i}` }, 5000 + i);
  resetSeen();
  assert.equal(seenAt('k249'), 5249);
  assert.equal(seenAt('k0'), 0, 'старые вытеснены');
  assert.equal(JSON.parse(mem.get('mimikin.seen')).length, 200);
});
