import test from 'node:test';
import assert from 'node:assert/strict';
import { gameLocked, setGameSpoil, startedOf, readGameOpen, readGameLock } from '../../src/foundScenes.js';
import { lockOf } from '../../src/peopleView.js';

// Хранилище браузера — подставное: в node его нет
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };

test('игра получает nospoil=1 и тогда, когда общий выбор выключен, а замок этой игры включён руками (иначе карточка в игре показала бы невстреченных)', () => {
  store.set('rpg_scenes_nospoil', '0');
  assert.equal(gameLocked('G'), false);
  store.set('rpg_scenes_nospoil_game:G', '1');
  assert.equal(gameLocked('G'), true);
  assert.equal(gameLocked('Other'), false, 'замок — только этой игры');
  store.set('rpg_scenes_nospoil', '1');
  assert.equal(gameLocked('Other'), true, 'общий выбор — для всех игр');
});

test('не начатая игра: вкладку (lockOf) закрывает только замок этой игры, а запуск игры (gameLocked) — общий выбор: запускают — значит, начата', () => {
  store.clear();
  store.set('rpg_scenes_nospoil', '1');
  assert.equal(lockOf({ noSpoil: true, started: false, byHand: false }), false, 'не начата — общий выбор не закрывает');
  assert.equal(gameLocked('G'), true, 'запуск — игра уже начата');
  assert.equal(lockOf({ noSpoil: true, started: true, byHand: false }), true);
  assert.equal(lockOf({ noSpoil: true, started: undefined, byHand: false }), true, 'Путь не пришёл — закрыто');
  assert.equal(lockOf({ noSpoil: false, started: false, byHand: true }), true, 'замок этой игры — всегда');
});

test('раскрытые невстреченные помнятся по игре в этом браузере; кривое значение — как пусто', async () => {
  const { readShown, writeShown } = await import('../../src/foundScenes.js');
  store.clear();
  assert.deepEqual(readShown('G'), new Set());
  writeShown('G', new Set(['a5', 's12']));
  assert.deepEqual(readShown('G'), new Set(['a5', 's12']));
  assert.deepEqual(readShown('Other'), new Set(), 'только этой игры');
  store.set('rpg_whois_shown:G', '{не json');
  assert.deepEqual(readShown('G'), new Set());
  store.set('rpg_whois_shown:G', '[1,"a1"]');
  assert.deepEqual(readShown('G'), new Set(['a1']));
});

test('«Без спойлеров» снимается с одной игры: общий выбор и другие игры остаются закрытыми; вернули — снова закрыта; при выключенном общем выборе «вкл» ставит замок игры', () => {
  store.clear();
  globalThis.window = { dispatchEvent() {} };
  globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
  store.set('rpg_scenes_nospoil', '1');
  setGameSpoil('A', false, { noSpoil: true, started: true });
  assert.equal(readGameOpen('A'), true);
  assert.equal(gameLocked('A'), false, 'эта игра открыта');
  assert.equal(gameLocked('B'), true, 'остальные закрыты');
  assert.equal(lockOf({ noSpoil: true, started: true, byHand: false, open: true }), false);
  setGameSpoil('A', true, { noSpoil: true, started: true });
  assert.equal(readGameOpen('A'), false);
  assert.equal(readGameLock('A'), false, 'общий выбор и так закрывает — замок руками не нужен');
  assert.equal(gameLocked('A'), true);
  store.set('rpg_scenes_nospoil', '0');
  setGameSpoil('A', true, { noSpoil: false, started: true });
  assert.equal(readGameLock('A'), true);
  assert.equal(gameLocked('A'), true);
});

test('startedOf: короткий запуск (старт и пара карт) игрой не считается', () => {
  assert.equal(startedOf([]), false);
  assert.equal(startedOf([{ kind: 'start' }, { kind: 'map' }, { kind: 'map' }]), false);
  assert.equal(startedOf([{ kind: 'scene' }]), true);
  assert.equal(startedOf([{ kind: 'map' }, { kind: 'map' }, { kind: 'map' }]), true);
});
