import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RGSS, isRgss, engineName } from '../../src/engine.js';

test('isRgss: XP, VX, VX Ace — да; MV/MZ (пустое поле), чужое и пустая игра — нет', () => {
  for (const engine of ['xp', 'vx', 'vxace']) assert.equal(isRgss({ engine }), true, engine);
  for (const game of [{ engine: '' }, {}, { engine: 'renpy' }, { engine: 'VXACE' }, null, undefined]) assert.equal(isRgss(game), false);
});

test('engineName: полное название движка; неизвестный — пусто', () => {
  assert.equal(engineName('vxace'), 'RPG Maker VX Ace');
  assert.equal(engineName('vx'), 'RPG Maker VX');
  assert.equal(engineName('xp'), 'RPG Maker XP');
  assert.equal(engineName(''), '');
  assert.equal(engineName('constructor'), '');
});

// Список и названия — те же, что на сервере (api/src/utils/rgssGame.js); сервер в контейнере фронта может не лежать — тогда мимо
const serverFile = new URL('../../../api/src/utils/rgssGame.js', import.meta.url);
let server = '';
try { server = readFileSync(serverFile, 'utf8'); } catch { /* нет api рядом */ }
test('движки и названия совпадают с сервером', { skip: !server && 'api/src рядом нет' }, () => {
  assert.match(server, new RegExp(`const RGSS_ENGINES = \\[${RGSS.map((e) => `'${e}'`).join(', ')}\\];`));
  for (const e of RGSS) assert.ok(server.includes(`${e}: '${engineName(e)}'`), e);
});
