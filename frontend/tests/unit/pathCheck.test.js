import test from 'node:test';
import assert from 'node:assert/strict';
import { FAIL_MS, checkPath, pathWhy, typeOf } from '../../src/pathCheck.js';

const S = (...a) => new Set(a);

test('pathWhy: причина по тому, что видно у соединения', () => {
  // посредника нет вовсе / задан, но вход не выдан
  assert.equal(pathWhy({ relay: false, down: false, auth: false, local: S(), remote: S() }), 'none');
  assert.equal(pathWhy({ relay: false, down: true, auth: false, local: S(), remote: S() }), 'down');
  // посредник отказал во входе
  assert.equal(pathWhy({ relay: true, down: false, auth: true, local: S(), remote: S() }), 'auth');
  // у нас нет relay-кандидата — посредник не отвечает из этой сети; у нас есть, у другого нет — из его сети
  assert.equal(pathWhy({ relay: true, down: false, auth: false, local: S('host', 'srflx'), remote: S('relay') }), 'here');
  assert.equal(pathWhy({ relay: true, down: false, auth: false, local: S('relay'), remote: S('host') }), 'there');
  assert.equal(pathWhy({ relay: true, down: false, auth: false, local: S('relay'), remote: S('relay') }), 'unknown');
  assert.equal(FAIL_MS, 25000);
});

test('typeOf: тип кандидата из строки Chrome и Firefox; пусто — пустая строка', () => {
  assert.equal(typeOf({ candidate: 'candidate:842163049 1 udp 1677729535 203.0.113.7 51372 typ srflx raddr 10.0.0.2 rport 51372 generation 0' }), 'srflx');
  assert.equal(typeOf({ candidate: 'candidate:0 1 UDP 41819903 198.51.100.4 3478 typ relay raddr 0.0.0.0 rport 0' }), 'relay');
  assert.equal(typeOf({ candidate: '' }), '');
  assert.equal(typeOf(null), '');
});

// Поддельный RTCPeerConnection: сценарий задаёт, что случится при createDataChannel
function fake({ open = false, errorCode = 0, relay = false } = {}) {
  const made = [];
  globalThis.RTCPeerConnection = class {
    constructor(cfg) { this.cfg = cfg; this.closed = false; made.push(this); }
    createDataChannel() { this.dc = {}; return this.dc; }
    async createOffer() { return { type: 'offer', sdp: 'o' }; }
    async createAnswer() { return { type: 'answer', sdp: 'a' }; }
    async setLocalDescription(d) {
      this.localDescription = d;
      // только «первый» (с каналом) шлёт события: ищет посредника
      if (this.dc) setTimeout(() => {
        if (errorCode) this.onicecandidateerror?.({ errorCode });
        if (relay) this.onicecandidate?.({ candidate: { candidate: 'candidate:1 1 udp 1 1.2.3.4 3478 typ relay' } });
        if (open) this.dc.onopen?.();
      }, 5);
    }
    async setRemoteDescription() {}
    async addIceCandidate() {}
    close() { this.closed = true; }
  };
  return made;
}
const TURN = [{ urls: ['turn:t.example:3478'], username: 'u', credential: 'c' }];

test('checkPath: канал открылся — ok; оба соединения закрыты и идут только через посредника', async () => {
  const made = fake({ open: true, relay: true });
  assert.equal(await checkPath(TURN, 500), 'ok');
  assert.equal(made.length, 2);
  assert.ok(made.every((pc) => pc.closed && pc.cfg.iceTransportPolicy === 'relay'));
});

test('checkPath: 401 — auth; relay есть, канал не открылся — data; ничего — unreachable', async () => {
  fake({ errorCode: 401 });
  assert.equal(await checkPath(TURN, 60), 'auth');
  fake({ relay: true });
  assert.equal(await checkPath(TURN, 60), 'data');
  fake({});
  assert.equal(await checkPath(TURN, 60), 'unreachable');
});

test('checkPath: нет адреса turn: — none, соединение даже не создаётся', async () => {
  const made = fake({ open: true });
  assert.equal(await checkPath([{ urls: 'stun:x:1' }], 60), 'none');
  assert.equal(await checkPath([], 60), 'none');
  assert.equal(made.length, 0);
});
