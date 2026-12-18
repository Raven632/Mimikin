import test from 'node:test';
import assert from 'node:assert/strict';
import { isHomeHost, gameOrigin, coreSourceUrl } from '../../src/gameOrigin.js';

test('isHomeHost: домашние адреса — IP, localhost, .local/.lan/.internal/.home.arpa, IPv6 в скобках', () => {
  for (const h of ['192.168.1.30', '10.0.0.5', 'localhost', 'LOCALHOST', 'nas.local', 'nas.lan', 'box.internal', 'box.home.arpa', '[::1]', '::1', 'fd00::1']) {
    assert.equal(isHomeHost(h), true, h);
  }
});

test('isHomeHost: не домашние — публичное имя, имя без точки (compose-хост), пустое', () => {
  for (const h of ['example.com', 'games.example.org', 'rpg-library', 'locallan.com', 'internal.example.com', '', undefined, null]) {
    assert.equal(isHomeHost(h), false, String(h));
  }
});

test('gameOrigin: http с домашнего адреса — прямо порт игр; GAME_ORIGIN не нужен', () => {
  const loc = { protocol: 'http:', hostname: '192.168.1.30' };
  assert.equal(gameOrigin({ origin: 'https://games.example.com', port: 8081 }, loc), 'http://192.168.1.30:8081');
  assert.equal(gameOrigin({ port: 8081 }, { protocol: 'http:', hostname: 'nas.local' }), 'http://nas.local:8081');
});

test('gameOrigin: http с публичного имени и любой https — адрес из GAME_ORIGIN, порт 443 не пишется', () => {
  const data = { origin: 'https://games.example.com:443', port: 8081 };
  assert.equal(gameOrigin(data, { protocol: 'http:', hostname: 'library.example.com' }), 'https://games.example.com');
  assert.equal(gameOrigin(data, { protocol: 'https:', hostname: '192.168.1.30' }), 'https://games.example.com', 'https с домашнего IP: прокси нужен');
});

test('gameOrigin: GAME_ORIGIN не задан — тот же хост, порт игр', () => {
  assert.equal(gameOrigin({ port: 3001 }, { protocol: 'https:', hostname: 'library.example.com' }), 'https://library.example.com:3001');
});

test('coreSourceUrl: исходники ядра XP / VX / VX Ace — на адресе игр рядом с ядром; без ядра или изоляции — пусто', () => {
  const srv = { isolation: true, rgssCore: '74bfef919aef', gamePort: 8081, gameOrigin: 'https://games.example.com' };
  assert.equal(coreSourceUrl(srv, { protocol: 'http:', hostname: '10.0.0.5' }), 'http://10.0.0.5:8081/rgss/core/74bfef919aef/SOURCE.md');
  assert.equal(coreSourceUrl(srv, { protocol: 'https:', hostname: 'library.example.com' }), 'https://games.example.com/rgss/core/74bfef919aef/SOURCE.md');
  for (const bad of [{ ...srv, rgssCore: '' }, { ...srv, isolation: false }, { ...srv, rgssCore: '../../etc' }, { ...srv, gamePort: undefined, gameOrigin: 'not a url' }, null]) {
    assert.equal(coreSourceUrl(bad, { protocol: 'https:', hostname: 'library.example.com' }), '', JSON.stringify(bad));
  }
});
