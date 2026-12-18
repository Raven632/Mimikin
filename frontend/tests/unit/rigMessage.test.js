import test from 'node:test';
import assert from 'node:assert/strict';
import { readRigMessage, rigInfoWhy, usedAnims } from '../../src/rigMessage.js';

// Рамка проигрывателя Spine или Live2D — на адресе игр, в ней работает проигрыватель игры (чужой код): библиотека берёт от неё только своё и проверенное

test('readRigMessage: ready, fail, synced — в своём виде; чужое и битое — null', () => {
  assert.deepEqual(readRigMessage({ t: 'ready', pixi: '5.3.12' }), { t: 'ready', pixi: '5.3.12' });
  assert.deepEqual(readRigMessage({ t: 'ready', pixi: 'x'.repeat(500) }).pixi.length, 20);
  assert.deepEqual(readRigMessage({ t: 'fail', why: 'webgl' }), { t: 'fail', why: 'webgl' });
  // Неизвестная причина — как «нет рантайма»: строка в галерее не возьмёт чужой текст
  assert.deepEqual(readRigMessage({ t: 'fail', why: '<b>hi</b>' }), { t: 'fail', why: 'runtime' });
  assert.deepEqual(readRigMessage({ t: 'synced', token: 7 }), { t: 'synced', token: 7 });
  for (const bad of [null, 'ready', 5, [], {}, { t: 1 }, { t: 'synced', token: '7' }, { t: 'synced', token: 1.5 }, { t: 'eval', code: 'x' }, { t: 'snap', id: 'a', url: '' }]) {
    assert.equal(readRigMessage(bad), null, JSON.stringify(bad));
  }
});

test('readRigMessage: снимок — только JPEG в base64 не больше 256 КБ, иначе url: null', () => {
  const ok = `data:image/jpeg;base64,${btoa('jpeg')}`;
  assert.deepEqual(readRigMessage({ t: 'snap', id: 1, url: ok }), { t: 'snap', id: 1, url: ok });
  const big = `data:image/jpeg;base64,${'A'.repeat(Math.ceil((256 * 1024) / 3) * 4 + 4)}`;
  for (const url of [big, 'data:image/png;base64,AAAA', 'data:image/jpeg;base64,AA"><script>', 'javascript:alert(1)', null, 12]) {
    assert.deepEqual(readRigMessage({ t: 'snap', id: 2, url }), { t: 'snap', id: 2, url: null }, String(url).slice(0, 40));
  }
});

test('usedAnims: анимации каждого набора в сцене без повторов; выключение слоя и чужие шаги не в счёт', () => {
  const steps = [
    { k: 'pic', i: 0 }, { k: 'spine', id: 'p1', s: 0, a: ['idle', 'go'] }, { k: 'spine', id: 'p1', s: 0, a: ['go'] },
    { k: 'spine', id: 'p2', s: 1, a: ['wave'] }, { k: 'spine', id: 'p1', off: true }, { k: 'l2d', id: 'p3', s: 0, a: ['x'] }, { k: 'spine', id: 'p4', s: 2 },
  ];
  assert.deepEqual(usedAnims(steps), { 0: ['idle', 'go'], 1: ['wave'], 2: [] });
  assert.deepEqual(usedAnims(undefined), {});
});

test('rigInfoWhy: рамка только на сервере игр; без изоляции игр (GAME_ISOLATION=off) — isolation, без рантайма — none', () => {
  const frame = { mode: 'frame', port: '8081', base: '/g/k/Game/', page: '/rig/spine.html?v=1', runtime: { scripts: ['js/libs/pixi.js'] } };
  assert.equal(rigInfoWhy(frame), '');
  assert.equal(rigInfoWhy({ mode: 'page', runtime: null, why: 'isolation' }), 'isolation');
  // Сервер старой версии прислал адрес на адресе библиотеки — рамку всё равно не открываем: там у неё был бы вход библиотеки
  assert.equal(rigInfoWhy({ ...frame, mode: 'page', base: '/Game/' }), 'isolation');
  assert.equal(rigInfoWhy({ ...frame, runtime: null }), 'none');
  // Своего проигрывателя у игры нет, а загруженный владельцем есть — играет он
  assert.equal(rigInfoWhy({ ...frame, runtime: null, spare: { driver: 'pld', scripts: ['js/libs/pixi.js'] } }), '');
  assert.equal(rigInfoWhy({ ...frame, mode: 'page', runtime: null, spare: { scripts: [] } }), 'isolation');
  assert.equal(rigInfoWhy({ ...frame, base: 5 }), 'none');
  assert.equal(rigInfoWhy(null), 'none');
});
