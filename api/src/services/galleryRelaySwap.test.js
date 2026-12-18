const { test } = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { runList, analyze, clipsOf } = require('./galleryScenes.js');
const drillFrames = require('./drillFrames.js');

// Правки после проверки Drill_up по библиотеке: страница-посредник и счёт картинок сквозь диспетчера, мигание значка и смена
// двух картинок, что забирает всю сцену (анимация, сцена — со сценарием), предзагрузка у события, где CG видна, повторы списков
// кадров Drill. Маленькие списки команд без игры на диске
const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
const show = (n, name, op = 255, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, op, 0], indent);
const say = (text, indent = 0) => [c(101, ['', 0, 0, 2], indent), c(401, [text], indent)];
const wait = (n, indent = 0) => c(230, [n], indent);
const swap = (a, b, n, w, indent = 0) => Array.from({ length: n }, (_, i) => [show(1, i % 2 ? b : a, 255, indent), wait(w, indent)]).flat();

test('значок, что гаснет и загорается поверх того же фона, — мигание, а не смена двух картинок', () => {
  const frames = (list) => runList(list, []).frames;
  const blink = [show(1, 'bg'), ...Array.from({ length: 6 }, (_, i) => [show(2, 'icon', i % 2 ? 0 : 255), wait(15)]).flat(), ...say('x'), c(0)];
  assert.deepStrictEqual(clipsOf(frames(blink)), []);
  // Настоящая смена поверх того же фона — по-прежнему анимация
  const real = [show(1, 'bg'), ...Array.from({ length: 6 }, (_, i) => [show(2, i % 2 ? 'p_b' : 'p_a'), wait(15)]).flat(), ...say('x'), c(0)];
  const clips = clipsOf(frames(real));
  assert.strictEqual(clips.length, 1);
  assert.ok(clips[0].swap);
});

test('смена двух картинок, что забрала бы все картинки сцены, — анимация, а сцена с репликами остаётся со сценарием', () => {
  const kinds = { p_a: 'cg', p_b: 'cg', p_c: 'cg', p_d: 'cg', p_e: 'cg', p_f: 'cg' };
  const kind = (n) => kinds[n] || null;
  const names = Object.keys(kinds);
  // Вся сцена — поршень, версии по веткам «Если»: каждая смена — своя анимация, сцена со сценарием не пропадает (сценарий
  // сборка отдаёт альбому анимации, gallery.js)
  const piston = [...say('начало'), c(111, [0, 11, 0]), ...swap('p_a', 'p_b', 6, 15, 1), ...say('a', 1), c(0, [], 1), c(411),
    ...swap('p_c', 'p_d', 6, 15, 1), ...say('c', 1), c(0, [], 1), c(412), ...say('конец'), c(0)];
  const one = analyze([{ id: 'ce5', name: 'Сцена', where: '', list: piston }], [], kind, () => false, names);
  assert.deepStrictEqual(one.clips.map((k) => [k.swap, k.finished.map((f) => f.name).sort()]), [[true, ['p_a', 'p_b']], [true, ['p_c', 'p_d']]]);
  const own = one.groups.find((g) => g.id === 'ce5');
  assert.ok(own && own.script, JSON.stringify(one.groups));
  // У сцены есть и свои CG под репликами — смена тоже анимация, свои CG остаются сцене
  const mixed = [show(1, 'p_e'), ...say('e'), show(1, 'p_f'), ...say('f'), ...swap('p_a', 'p_b', 6, 15), ...say('x'), c(0)];
  const two = analyze([{ id: 'ce6', name: 'Сцена', where: '', list: mixed }], [], kind, () => false, names);
  assert.strictEqual(two.clips.length, 1);
  assert.deepStrictEqual(two.clips[0].finished.map((f) => f.name).sort(), ['p_a', 'p_b']);
  const lone = [show(1, 'p_e'), ...say('e'), ...swap('p_a', 'p_b', 6, 15), ...say('x'), c(0)];
  const three = analyze([{ id: 'ce7', name: 'Сцена', where: '', list: lone }], [], kind, () => false, names);
  assert.deepStrictEqual(three.clips.map((k) => k.finished.map((f) => f.name).sort()), [['p_a', 'p_b']]);
  assert.ok(three.groups.some((g) => g.id === 'ce7' && g.finished.some((f) => f.name === 'p_e')));
});

test('сквозь диспетчера картинки не считает только страница-посредник; места, откуда зовут сцену, — только прямые вызовы', () => {
  const kinds = { s6_a: 'cg', s6_b: 'cg', s7_a: 'cg', s7_b: 'cg', bg: 'cg' };
  const kind = (n) => kinds[n] || null;
  const sceneCe = (id, p) => ({ id, list: [show(1, `${p}_a`), ...say(`${p} 1`), show(1, `${p}_b`), ...say(`${p} 2`), ...say(`${p} 3`), c(0)] });
  const dispatcher = { id: 5, list: [c(111, [0, 11, 0]), c(117, [6], 1), c(0, [], 1), c(412), c(111, [0, 12, 0]), c(117, [7], 1), c(0, [], 1), c(412), c(0)] };
  const ces = [null, null, null, null, null, dispatcher, sceneCe(6, 's6'), sceneCe(7, 's7')];
  const scenes = [{ id: 'ce6', name: 'Сцена 6', where: '', list: ces[6].list }, { id: 'ce7', name: 'Сцена 7', where: '', list: ces[7].list }];
  // Четырнадцать посредников (роутер боя): сцена за ним не «вспомогательная», её CG — её
  const relays = Array.from({ length: 14 }, (_, e) => ({ id: `m9e${e + 1}p0`, name: 'Бой', where: '', list: [c(117, [5]), c(0)] }));
  const out = analyze([...scenes, ...relays], ces, kind, () => false, Object.keys(kinds));
  assert.strictEqual(out.uses.get('s6_a'), 1);
  assert.deepStrictEqual(out.groups.map((g) => g.id), ['ce6', 'ce7']);
  // Страница со своей картинкой (фон под сценой), что зовёт сцены через диспетчера, считает, как раньше: склейка «фон + CG» — её
  const own = Array.from({ length: 3 }, (_, e) => ({ id: `m8e${e + 1}p0`, name: 'Своя', where: '', list: [show(2, 'bg'), c(117, [5]), c(235, [2]), c(0)] }));
  const out2 = analyze([...scenes, ...own], ces, kind, () => false, Object.keys(kinds));
  assert.strictEqual(out2.uses.get('s6_a'), 4);
});

test('предзагрузка с непрозрачностью 0 у события, где видна CG, — показ: копия концовки, что проявила не всё, — та же сцена', () => {
  const kinds = { ed01: 'cg', ed02: 'cg' };
  const kind = (n) => kinds[String(n).toLowerCase()] || null;
  const copy = (id) => ({ id, name: id, where: '', list: [show(1, 'ED01'), show(2, 'ED02', 0), ...say('конец'), c(0)] });
  const scene = { id: 'm13e1p0', name: 'Концовка', where: '', list: [show(1, 'ED01'), ...say('1'), show(1, 'ED02'), ...say('2'), c(0)] };
  const out = analyze([copy('m2e1p0'), copy('m3e1p0'), copy('m4e1p0'), scene], [], kind, () => false, ['ED01', 'ED02']);
  assert.strictEqual(out.uses.get('ED02'), 4);
});

test('Drill: списки кадров из тех же файлов — один альбом, остаётся более длинный (с повторами кадров)', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'drill-dup-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  await fsp.mkdir(path.join(root, 'js', 'plugins'), { recursive: true });
  await fsp.writeFile(path.join(root, 'js', 'plugins', 'Drill_LayerGif.js'), '/*:\n * @plugindesc gif\n */\n/*~struct~DrillLayerGif:\n * @param 资源-GIF\n * @require 1\n * @dir img/Map__layer_gif/\n * @type file[]\n */\n');
  const j = (x) => JSON.stringify(x);
  const gif = (label, frames) => j({ 标签: label, '资源-GIF': j(frames), 帧间隔: '4', 是否倒放: 'false' });
  const plugins = [{ name: 'Drill_LayerGif', status: true, description: '', parameters: {
    'GIF层-1': gif('walk', ['Hall_0', 'Hall_1', 'Hall_2']),
    'GIF层-2': gif('rest', ['Hall_0', 'Hall_1', 'Hall_0', 'Hall_2', 'Hall_1']),
    'GIF层-3': gif('back', ['Hall_2', 'Hall_1', 'Hall_0']),
  } }];
  const rels = ['Hall_0', 'Hall_1', 'Hall_2'].map((n) => `img/Map__layer_gif/${n}.png`);
  const out = await drillFrames.plan(root, plugins, rels);
  assert.strictEqual(out.lists.length, 1, JSON.stringify(out.lists));
  assert.deepStrictEqual(out.lists[0].rels.map((r) => path.posix.basename(r, '.png')), ['Hall_0', 'Hall_1', 'Hall_0', 'Hall_2', 'Hall_1']);
});
