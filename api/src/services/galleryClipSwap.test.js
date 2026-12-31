const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runList, analyze, clipsOf } = require('./galleryScenes.js');

// Смена двух картинок (поршень) после второй проверки Drill_up: мигание судят по готовым кадрам, затемнение и вспышка — не
// поршень, кадр без паузы и без реплики смену не рвёт. Маленькие списки команд без игры на диске
const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
const show = (n, name, op = 255, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, op, 0], indent);
const erase = (n) => c(235, [n]);
const say = (text, indent = 0) => [c(101, ['', 0, 0, 2], indent), c(401, [text], indent)];
const wait = (n, indent = 0) => c(230, [n], indent);
const kinds = { p_a: 'cg', p_b: 'cg', p_e: 'cg' };
const kind = (n) => kinds[n] || null;
const names = Object.keys(kinds);
const shownNames = (clip) => clip.finished.map((f) => f.name).sort();

test('плотная CG, что проявляется и гаснет поверх другой, — поршень; прозрачная поверх той же CG — мигание', () => {
  const list = [show(1, 'p_e'), ...say('e'), show(1, 'p_a'), ...Array.from({ length: 6 }, (_, i) => [i % 2 ? erase(2) : show(2, 'p_b'), wait(15)]).flat(), ...say('x'), c(0)];
  // По одним именам картинок кадр «p_a» входит в «p_a + p_b» — было бы миганием
  assert.deepStrictEqual(clipsOf(runList(list, []).frames), []);
  const dense = analyze([{ id: 'ce9', name: 'Сцена', where: '', list }], [], kind, () => false, names);
  assert.deepStrictEqual(dense.clips.map(shownNames), [['p_a', 'p_b']]);
  const thin = analyze([{ id: 'ce9', name: 'Сцена', where: '', list }], [], kind, (n) => n === 'p_b', names);
  assert.deepStrictEqual(thin.clips, []);
});

test('смена с картинкой заметно темнее другой — затемнение, а не анимация; без замера яркости — анимация и просьба замерить', () => {
  const list = [show(1, 'p_e'), ...say('e'), ...Array.from({ length: 6 }, (_, i) => [show(1, i % 2 ? 'p_b' : 'p_a'), wait(15)]).flat(), ...say('x'), c(0)];
  const run = (tones) => analyze([{ id: 'ce8', name: 'Сцена', where: '', list }], [], kind, () => false, names, null, () => false, null,
    { figure: { tone: (n) => (n in tones ? tones[n] : null) } });
  assert.deepStrictEqual(run({ p_a: 120, p_b: 20 }).clips, []);
  assert.deepStrictEqual(run({ p_a: 120, p_b: 100 }).clips.map(shownNames), [['p_a', 'p_b']]);
  const unknown = run({});
  assert.deepStrictEqual(unknown.clips.map(shownNames), [['p_a', 'p_b']]);
  assert.deepStrictEqual([...unknown.figAsk].sort(), ['p_a', 'p_b']);
});

test('кадр без паузы и без реплики посреди смены её не рвёт; тот же кадр с репликой или с паузой — рвёт', () => {
  const fr = (name, w, msg) => ({ pics: [{ n: 1, name, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255 }], wait: w, ...(msg ? { msg: true } : {}) });
  const seq = ['p_a', 'p_c', 'p_b', 'p_a', 'p_c', 'p_b', 'p_a', 'p_b', 'p_a'];
  const names = (clip) => clip.map((f) => f.pics[0].name);
  // Снимок «p_c» на конце ветки «Если» игрок не видит
  const quick = clipsOf(seq.map((n) => fr(n, n === 'p_c' ? 0 : 15)));
  assert.deepStrictEqual(quick.map((k) => [!!k.swap, names(k)]), [[true, ['p_a', 'p_b', 'p_a', 'p_b', 'p_a', 'p_b', 'p_a']]]);
  // С репликой «p_c» виден: смена — только хвост после него
  const talk = clipsOf(seq.map((n) => fr(n, n === 'p_c' ? 0 : 15, n === 'p_c')));
  assert.deepStrictEqual(talk.map(names), [['p_b', 'p_a', 'p_b', 'p_a']]);
  // С паузой — три картинки: обычный клип, а не смена двух; медленнее предела (ANIM_WAIT) — и не клип
  assert.deepStrictEqual(clipsOf(seq.map((n) => fr(n, 15))).map((k) => [!!k.swap, k.length]), [[false, 9]]);
  assert.deepStrictEqual(clipsOf(seq.map((n) => fr(n, 21))), []);
});

test('сердечко склейки «CG + фигуры поверх» уходит на кадр с той же CG, а не на одни фигуры, даже если те стоят в оглавлении раньше', () => {
  const { movedFrames } = require('./gallery.js');
  const L = (rel) => ({ rel, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255 });
  const before = { old: [L('cg1'), L('fig1'), L('fig2')] };
  const after = { figs: [L('fig1'), L('fig2')], cgfig: [L('cg1'), L('fig1')] };
  const kindOf = (rel) => (rel === 'cg1' ? 'cg' : 'layer');
  assert.deepStrictEqual(movedFrames(before, after, ['figs', 'cgfig'], {}, null, kindOf), { old: 'cgfig' });
  // Без видов картинок — как раньше: первая в оглавлении
  assert.deepStrictEqual(movedFrames(before, after, ['figs', 'cgfig']), { old: 'figs' });
});
