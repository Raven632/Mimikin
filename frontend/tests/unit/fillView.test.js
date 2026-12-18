import test from 'node:test';
import assert from 'node:assert/strict';
import { fillBy, faceMiddle, fillPlan, FILL_MIN } from '../../src/fillView.js';

test('fillBy: широкий кадр в окне стоя вырастет по высоте; окно по форме кадра — нет', () => {
  // Телефон 400×800, кадр 1600×900: вписан по ширине (400×225), на всю высоту — в 3,56 раза
  assert.ok(Math.abs(fillBy({ w: 400, h: 800 }, { w: 1600, h: 900 }) - 800 / 225) < 1e-9);
  assert.equal(fillBy({ w: 1600, h: 900 }, { w: 1600, h: 900 }), 1, 'окно той же формы — расти некуда');
  assert.equal(fillBy({ w: 1000, h: 500 }, { w: 400, h: 800 }), 1, 'кадр выше окна вписан по высоте');
  assert.equal(fillBy(null, { w: 1, h: 1 }), 1);
  assert.equal(fillBy({ w: 1, h: 1 }, null), 1);
  assert.ok(fillBy({ w: 400, h: 600 }, { w: 1600, h: 1200 }) >= FILL_MIN === (600 / 300 >= FILL_MIN), 'порог кнопки');
});

test('faceMiddle: середина лиц, пока все влезают в окно; лиц нет — null', () => {
  const c = { x: 0, y: 100, w: 400, h: 225 };         // кадр 1600 в точках → вписан 400: k = 0,25
  assert.equal(faceMiddle([[400, 0, 200, 200]], c, 1600, 400), 125, 'лицо 400…600 → 100…150 → середина 125');
  assert.equal(faceMiddle([[0, 0, 200, 200], [1400, 0, 200, 200]], c, 1600, 100), 25, 'второе лицо не влезает — только первое');
  assert.equal(faceMiddle([], c, 1600, 400), null);
  assert.equal(faceMiddle(null, c, 1600, 400), null);
});

test('fillPlan: во всю высоту, лицо посередине; лица нет — середина кадра, дальше — где смотрели', () => {
  const c = { x: 0, y: 287.5, w: 400, h: 225 };       // окно 400×800, кадр 400×225 посередине
  const first = fillPlan({ W: 400, H: 800, c, faces: [[800, 0, 200, 200]], nw: 1600, first: true, zoomed: false, cur: { scale: 1, x: 0 } });
  const s = 800 / 225;
  assert.ok(Math.abs(first.s - s) < 1e-9);
  assert.ok(Math.abs(first.y - -s * 287.5) < 1e-9, 'верх кадра — к верху окна');
  // лицо 800…1000 → 200…250 → середина 225; ставим её на середину окна (200)
  assert.ok(Math.abs(first.x - (200 - s * 225)) < 1e-9);
  assert.equal(first.keep, first.s);
  const mid = fillPlan({ W: 400, H: 800, c, faces: null, nw: 1600, first: true, zoomed: false, cur: { scale: 1, x: 0 } });
  assert.ok(Math.abs(mid.x - (200 - s * 200)) < 1e-9, 'без лица — середина кадра');
  const kept = fillPlan({ W: 400, H: 800, c, faces: null, nw: 1600, first: false, zoomed: true, cur: { scale: s, x: -300 } });
  assert.ok(Math.abs(kept.x - -300) < 1e-9, 'уже стоим — остаёмся там же');
  assert.equal(fillPlan({ W: 0, H: 800, c, faces: null, nw: 1600 }), null, 'не измерено');
  const tall = fillPlan({ W: 400, H: 800, c: { x: 0, y: 0, w: 400, h: 800 }, faces: null, nw: 400, first: true, zoomed: false, cur: { scale: 1, x: 0 } });
  assert.equal(tall.keep, 1, 'кадр и так во всю высоту — масштаб 1');
});
