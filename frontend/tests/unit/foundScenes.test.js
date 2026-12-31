import test from 'node:test';
import assert from 'node:assert/strict';
import { gameLocked, setGameSpoil, startedOf, readGameOpen, readGameLock, rowEvent } from '../../src/foundScenes.js';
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

test('событие строки сцен: у гостя альбома — своё, у первой сцены — события альбома; гость прежней сборки и диалог — без события', () => {
  const album = { key: 'events/1/A', ev: 'm5e1p0', scenes: [{ t: 'A' }, { t: 'Б', ev: 'm6e2p1' }, { t: 'В', ev: 'ce3' }, { t: 'Г' }] };
  assert.deepEqual([0, 1, 2, 3].map((n) => rowEvent({ album, n })), ['m5e1', 'm6e2', 'ce3', '']);
  // Своей сцены у альбома нет — и первая строка гостя
  assert.equal(rowEvent({ album: { key: 'pictures/p', scenes: [{ t: 'Д', ev: 'm7e1p0' }] }, n: 0 }), 'm7e1');
  assert.equal(rowEvent({ album: { key: 'pictures/p' }, n: 0 }), '');
  // Событие у альбома есть, а первая его строка — гость: событие у неё своё
  assert.equal(rowEvent({ album: { key: 'events/3/C', ev: 'm8e1p0', scenes: [{ t: 'Е', ev: 'm9e2p0' }] }, n: 0 }), 'm9e2');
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
