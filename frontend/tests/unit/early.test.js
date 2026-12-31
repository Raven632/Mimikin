import test from 'node:test';
import assert from 'node:assert/strict';
import { early, forgetEarly } from '../../src/early.js';

// Ответы, которые страница попросила до кода (vite.config.js, mimikin-early): каждый — один раз, при сбое и после входа — обычный запрос
const page = (t, asked) => {
  const sent = [];
  const was = globalThis.fetch;
  globalThis.fetch = async (url) => { sent.push(url); return `свежий ${url}`; };
  globalThis.window = { __early: asked };
  t.after(() => { globalThis.fetch = was; delete globalThis.window; });
  return sent;
};

test('готовый ответ отдаётся один раз, дальше — обычный запрос', async (t) => {
  const sent = page(t, { '/api/me': Promise.resolve('ранний') });
  assert.equal(await early('/api/me'), 'ранний');
  assert.deepEqual(sent, []);
  assert.equal(await early('/api/me'), 'свежий /api/me');
  assert.equal(await early('/api/games'), 'свежий /api/games', 'чего заранее не просили');
  assert.deepEqual(sent, ['/api/me', '/api/games']);
});

test('ранний запрос упал — спрашиваем заново', async (t) => {
  const failed = Promise.reject(new TypeError('Failed to fetch'));
  failed.catch(() => {});
  page(t, { '/api/games': failed });
  assert.equal(await early('/api/games'), 'свежий /api/games');
});

test('после входа ответы, спрошенные без входа, не берутся; на dev-сервере их нет вовсе', async (t) => {
  page(t, { '/api/me': Promise.resolve('401') });
  forgetEarly();
  assert.equal(await early('/api/me'), 'свежий /api/me');
  delete globalThis.window.__early;
  assert.equal(await early('/api/me'), 'свежий /api/me');
});
