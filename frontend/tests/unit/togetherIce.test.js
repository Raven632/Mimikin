import test from 'node:test';
import assert from 'node:assert/strict';

// iceServers смотрит на window.location: даём заглушку и грузим модуль после неё
globalThis.window = { location: { hostname: '192.168.1.5' } };
const { iceServers } = await import('../../src/iceServers.js');

test('iceServers: сервер-посредник приходит списком записей и попадает в RTCPeerConnection', () => {
  const turn = [{ urls: ['turn:t.example:3478'], username: 'u', credential: 'c' }, { urls: ['turns:t.example:5349'], username: 'u2', credential: 'c2' }];
  const list = iceServers({ stun: 3478, turn });
  assert.deepEqual(list, [{ urls: 'stun:192.168.1.5:3478' }, ...turn]);
});

test('iceServers: старая форма — одна запись-объект — тоже читается; пусто и null не ломают', () => {
  assert.deepEqual(iceServers({ turn: { urls: ['turn:x:1'], username: 'u', credential: 'c' } }), [{ urls: ['turn:x:1'], username: 'u', credential: 'c' }]);
  assert.deepEqual(iceServers({ turn: [] }), []);
  assert.deepEqual(iceServers({ turn: [{ urls: [] }, null] }), []);
  assert.deepEqual(iceServers(null), []);
});
