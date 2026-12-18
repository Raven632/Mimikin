const { test, describe, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const sp = require('./gallerySprites.js');
const { charCell } = require('./mapFloor.js');
const { cellFilter } = require('./sceneCompose.js');

// Игра для тестов — во временной папке: данные карт и пустые листы (размер листа отдаёт sizeOf теста, файлы не читаются)
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sprites-test-'));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const R = (code, ...parameters) => ({ code, parameters });
const route = (list, repeat = false) => ({ list: [...list, R(0)], repeat, skippable: false, wait: true });
const cmd205 = (char, r) => ({ code: 205, indent: 0, parameters: [char, r] });
const page = (o = {}) => ({
    conditions: { switch1Valid: false, switch2Valid: false, variableValid: false, selfSwitchValid: false, itemValid: false, actorValid: false },
    image: { tileId: 0, characterName: '', characterIndex: 0, direction: 2, pattern: 1 }, moveType: 0, moveSpeed: 4, moveRoute: route([]),
    stepAnime: false, directionFix: false, walkAnime: true, trigger: 0, list: [{ code: 0, indent: 0, parameters: [] }], ...o,
    ...(o.image ? { image: { tileId: 0, characterIndex: 0, direction: 2, pattern: 1, ...o.image } } : {}),
});
const ev = (id, name, pages) => ({ id, name, x: id, y: 1, pages });
const end = { code: 0, indent: 0, parameters: [] };

// Круг кадров по четырём рядам листа: поворот и ожидание wait
const turns = (wait) => [R(16), R(15, wait), R(17), R(15, wait), R(18), R(15, wait), R(19), R(15, wait)];

describe('правила движка', () => {
    test('маршрут-кадры: повороты и смена картинки с короткими ожиданиями, без шагов', () => {
        assert.equal(sp.frameRoute(route(turns(4))), true);
        assert.equal(sp.frameRoute(route([R(1), ...turns(4)])), false, 'шаг вниз — человек идёт');
        assert.equal(sp.frameRoute(route([R(16), R(15, 60), R(17), R(15, 60), R(18)])), false, 'оглядывается секундами');
        assert.equal(sp.frameRoute(route([R(16), R(17), R(18)])), false, 'без ожиданий — поворот разом');
    });

    test('шаг на месте: кадр меняется раз в (9 − скорость)·3 кадров игры, 3 показывается как 1', () => {
        const ch = sp.newChar(page({ image: { characterName: '$A' }, stepAnime: true, moveSpeed: 4 }), false);
        const seen = [];
        for (let t = 1; t <= 60; t++) { sp.tick(ch, () => {}); if (t % 15 === 0) seen.push(ch.pattern < 3 ? ch.pattern : 1); }
        assert.deepEqual(seen, [2, 1, 0, 1]);
    });

    test('ожидание в маршруте держит N кадров игры, повтор идёт по кругу до конца списка', () => {
        const ch = sp.newChar(page({ image: { characterName: '$A' } }), false);
        ch.route = route([R(16), R(15, 5), R(17)]);
        const dirs = [];
        for (let t = 0; t < 8; t++) { sp.tick(ch, () => {}); dirs.push(ch.dir); }
        assert.deepEqual(dirs, [2, 2, 2, 2, 2, 2, 4, 4]);
        assert.equal(ch.route, null, 'конец «Задать маршрут» — маршрута больше нет');
        const loop = sp.newChar(page({ image: { characterName: '$A' }, moveType: 3, moveRoute: route([R(16), R(15, 1), R(17), R(15, 1)], true) }), false);
        const d = [];
        for (let t = 0; t < 8; t++) { sp.tick(loop, () => {}); d.push(loop.dir); }
        assert.deepEqual(d, [2, 2, 4, 4, 2, 2, 4, 4]);
    });

    test('страница события: последняя, чьи условия выполнены; переменные неизвестны', () => {
        const e = ev(1, 'x', [page(), page({ conditions: { ...page().conditions, selfSwitchValid: true, selfSwitchCh: 'A' } }),
            page({ conditions: { ...page().conditions, variableValid: true } })]);
        assert.equal(sp.properPage(e, new Set(), new Set()), 0);
        assert.equal(sp.properPage(e, new Set(), new Set(['1A'])), 1);
    });

    test('клетка листа: «$» — один персонаж 3×4, иначе 8 персонажей 12×8', () => {
        assert.deepEqual(charCell('$Big', 5, 6, 2), { big: true, cols: 3, rows: 4, col: 2, row: 2 });
        assert.deepEqual(charCell('!$Obj', 0, 8, 0), { big: true, cols: 3, rows: 4, col: 0, row: 3 });
        assert.deepEqual(charCell('People', 5, 8, 0), { big: false, cols: 12, rows: 8, col: 3, row: 7 });
    });
});

describe('круги и правила альбома', () => {
    const k = (name, dir, pat = 1) => `${name}\n0\n${dir}\n${pat}`;
    const rhythm = (name, times) => Array.from({ length: times }, () => [2, 4, 6, 8].map((d) => [k(name, d), 5])).flat();

    test('круг по рядам листа: три раза подряд — ритм, дверь открывается один раз', () => {
        assert.equal(sp.loops(rhythm('$A', 3)), 3);
        assert.equal(sp.loops([[k('!Door', 2), 4], [k('!Door', 4), 4], [k('!Door', 6), 4], [k('!Door', 8), 30]]), 1);
        // Шаг на месте в одном ряду (огонь, кристалл) — не круг сцены
        const flame = Array.from({ length: 6 }, () => [0, 1, 2, 1].map((p) => [k('!Flame', 2, p), 15])).flat();
        assert.equal(sp.loops(flame), 1);
        assert.equal(sp.stagesOf(flame), 1);
        const two = [...flame, ...Array.from({ length: 4 }, () => [0, 1, 2, 1].map((p) => [k('!Flame', 4, p), 9])).flat()];
        assert.equal(sp.stagesOf(two), 2);
    });

    test('повторы одного круга сжимаются до LOOP_KEEP', () => {
        const runs = rhythm('$A', 10);
        assert.equal(sp.squeeze(runs).length, sp.LOOP_KEEP * 4);
    });

    test('accept: мало клеток, коротко, крупнее людей, без кругов — мимо; ритм крупного спрайта — альбом', () => {
        const size = (n) => ({ '$A': { cw: 96, ch: 80 }, '$Huge': { cw: 300, ch: 300 }, '!Lever': { cw: 48, ch: 48 } }[n] || null);
        const framed = { framed: true, images: 0 };
        const six = [...rhythm('$A', 3), [k('$A', 2, 0), 120], [k('$A', 4, 0), 120]];
        assert.equal(sp.accept(six, framed, size, 48), '');
        assert.match(sp.accept(rhythm('$A', 1).slice(0, 3), framed, size, 48), /клеток/);
        assert.match(sp.accept(six.map(([key]) => [key, 1]), framed, size, 48), /кадров игры/);
        assert.match(sp.accept(six.map(([key, n]) => [key.replace('$A', '$Huge'), n]), framed, size, 48), /крупнее людей/);
        assert.match(sp.accept(six, { framed: false, images: 0 }, size, 48), /без маршрута-кадров/);
        // Рычаг: восемь клеток, две картинки, но кадры подряд один раз
        const lever = [2, 4, 6, 8].flatMap((d) => [[k('!Lever', d, 0), 30], [k('!Lever', d, 2), 30]]);
        assert.match(sp.accept(lever, { framed: true, images: 2 }, size, 48), /кругов 1/);
        assert.match(sp.accept(six.map(([key, n]) => [key.replace('$A', '!Lever'), n]), framed, size, 48), /мелкий/);
    });
});

describe('альбомы игры', () => {
    const root = path.join(TMP, 'game');
    const sizes = { '$Couple': [288, 320], '$Couple2': [288, 320], '!Door': [144, 192], '!Lever': [144, 192], 'People': [576, 384], '!Torch': [144, 192], 'Hero': [576, 384] };
    const couple = (name) => route([R(41, name, 0), ...turns(10)]);
    const map = {
        events: [null,
            // Сцена: два маршрута-кадра по три раза, между ними реплика
            ev(1, 'Couple', [page({ image: { characterName: '$Couple' }, list: [cmd205(0, couple('$Couple')), cmd205(0, couple('$Couple')), cmd205(0, couple('$Couple')),
                { code: 101, indent: 0, parameters: ['', 0, 0, 2] }, { code: 401, indent: 0, parameters: ['...'] },
                cmd205(0, couple('$Couple2')), cmd205(0, couple('$Couple2')), cmd205(0, couple('$Couple2')), end] })]),
            // Дверь: открылась и закрылась
            ev(2, 'Door', [page({ image: { characterName: '!Door' }, list: [cmd205(0, route([R(36), R(17), R(15, 3), R(18), R(15, 3), R(19)])), cmd205(0, route([R(18), R(15, 3), R(17), R(15, 3), R(16)])), end] })]),
            // Человек бродит по карте; сцена другого события вертит его теми же кадрами
            ev(3, 'Walker', [page({ image: { characterName: 'People', characterIndex: 2 }, moveType: 1 })]),
            ev(4, 'Talk', [page({ list: [cmd205(3, route([R(41, 'People', 2), ...turns(10)])), cmd205(3, route(turns(10))), cmd205(3, route(turns(10))), cmd205(3, route(turns(10))), end] })]),
            // Рычаг: две картинки, восемь клеток, долго стоит в конце — кадры один раз
            ev(5, 'Lever', [page({ image: { characterName: '!Lever' }, list: [cmd205(0, route([R(41, '!Lever', 0), ...turns(8), R(41, '!Lever', 1), ...turns(8)])), { code: 230, indent: 0, parameters: [300] }, end] })]),
            // Факел крутится сам: повороты без смены картинки, его лист ни одна сцена не показывала
            ev(6, 'Torch', [page({ image: { characterName: '!Torch' }, stepAnime: true, moveType: 3, moveRoute: route(turns(5), true) })]),
            // Та же пара стоит и крутится сама на другой странице: лист из семьи, которую уже показала сцена
            ev(7, 'Couple idle', [page({ image: { characterName: '$Couple' }, stepAnime: true, moveType: 3, moveRoute: route(turns(5), true) })]),
        ],
    };
    fs.mkdirSync(path.join(root, 'data'), { recursive: true });
    fs.mkdirSync(path.join(root, 'img', 'characters'), { recursive: true });
    fs.writeFileSync(path.join(root, 'data', 'System.json'), JSON.stringify({ screenWidth: 816, screenHeight: 624 }));
    fs.writeFileSync(path.join(root, 'data', 'MapInfos.json'), JSON.stringify([null, { id: 1, name: 'Room', order: 1, parentId: 0 }]));
    fs.writeFileSync(path.join(root, 'data', 'Map001.json'), JSON.stringify(map));
    fs.writeFileSync(path.join(root, 'data', 'CommonEvents.json'), JSON.stringify([null]));
    fs.writeFileSync(path.join(root, 'data', 'Actors.json'), JSON.stringify([null, { id: 1, characterName: 'Hero', characterIndex: 0 }]));
    for (const n of Object.keys(sizes)) fs.writeFileSync(path.join(root, 'img', 'characters', `${n}.png`), '');
    const sizeOf = async (rel) => { const [w, h] = sizes[path.basename(rel, '.png')]; return { w, h }; };

    test('сцена и её пара на месте — альбомы; дверь, рычаг, человек и факел — нет', async () => {
        const albums = await sp.spriteAlbums(root, { screen: { w: 816, h: 624 }, sizeOf, tile: 48 });
        const of = (id) => albums.filter((a) => a.key.startsWith(`scenes/m1e${id}/`));
        assert.equal(albums.length, 2, albums.map((a) => a.key).join(', '));
        assert.equal(of(1).length, 1);
        assert.equal(of(7).length, 1);
        const a = of(1)[0];
        assert.match(a.key, /#sprite$/);
        // Клетка 96×80 на экране 816×624 — увеличение 4 (не больше ZOOM_MAX), окно 384×320
        assert.equal(a.w, 384);
        assert.equal(a.h, 320);
        assert.equal(a.frames.length, 8, 'по четыре ряда двух листов');
        const l = a.frames[0][0];
        assert.equal(l.rel, 'img/characters/$Couple.png');
        assert.deepEqual(l.cell, { i: 1, n: 12, dir: 'g3x4k4' });
        assert.deepEqual(l.crop, [0, 0, 384, 320]);
        assert.deepEqual(a.seq.slice(0, 5), [0, 1, 2, 3, 0], 'порядок показа с повторами');
        assert.equal(a.delays.length, a.seq.length);
        assert.ok(a.delays.every((d) => d > 0));
        assert.ok(a.fps >= 2 && a.fps <= 30);
    });
});

describe('нарезка листа', () => {
    test('сетка g3x2k4: клетки по рядам слева направо, увеличены в 4 раза без смешения цветов', () => {
        assert.equal(cellFilter(5, 'g3x2k4'), null, 'клеток не столько, сколько в сетке');
        assert.equal(cellFilter(6, 'g3x2k9'), null);
        assert.equal(cellFilter(4, 'h'), 'crop=trunc(iw/4)*4:ih:0:0,untile=4x1');
        const colors = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255], [0, 0, 0], [255, 255, 0]];
        const raw = Buffer.alloc(12 * 4 * 4);
        for (let y = 0; y < 4; y++) for (let x = 0; x < 12; x++) raw.set([...colors[Math.floor(y / 2) * 3 + Math.floor(x / 4)], 255], (y * 12 + x) * 4);
        const dir = fs.mkdtempSync(path.join(TMP, 'cells-'));
        const r = spawnSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '12x4', '-i', 'pipe:0', '-vf', `format=rgba,${cellFilter(6, 'g3x2k4')}`,
            '-fps_mode', 'passthrough', '-start_number', '0', '-c:v', 'png', '-f', 'image2', path.join(dir, 'c_%03d.png')], { input: raw });
        assert.equal(r.status, 0, String(r.stderr));
        for (let i = 0; i < 6; i++) {
            const out = spawnSync('ffmpeg', ['-v', 'error', '-i', path.join(dir, `c_${String(i).padStart(3, '0')}.png`), '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
            assert.equal(out.status, 0);
            assert.equal(out.stdout.length, 16 * 8 * 3, 'клетка 4×2 стала 16×8');
            assert.deepEqual([...out.stdout.subarray(0, 3)], colors[i]);
            assert.deepEqual([...out.stdout.subarray(out.stdout.length - 3)], colors[i]);
        }
    });
});

describe('листы плагинов кадров (MoreCharacterFrames, GALV_CharacterFrames, StepSpeed)', () => {
    const plugins = (list) => `var $plugins =\n${JSON.stringify(list)};\n`;
    const on = (name, parameters = {}) => ({ name, status: true, description: '', parameters });

    test('правила плагинов: сетка листа и кадров в ряду — по включённому плагину и имени листа', () => {
        const mcf = sp.frameRules([on('MoreCharacterFrames')]);
        assert.equal(sp.framesOf(mcf, '$dance[8 8 8 8]', 4), 8);
        assert.equal(sp.framesOf(mcf, '$odd[4 6 8 2]', 6), 8, 'у каждого направления своё число');
        assert.deepEqual(sp.gridOf(mcf, '$fusuma[16 16 16 16]'), { cols: 16, rows: 4, f: 16 });
        assert.equal(sp.gridOf(mcf, '$odd[4 6 8 2]'), null, 'разные ряды сеткой не режутся');
        assert.equal(sp.gridOf(mcf, 'people[8 8 8 8]'), null, 'без «$» плагин режет лист вкривь');
        assert.deepEqual(sp.gridOf(mcf, '$Actor'), { cols: 3, rows: 4, f: 0 }, 'обычный лист — как раньше');
        assert.equal(sp.frameRules([{ ...on('MoreCharacterFrames'), status: false }]), null, 'выключенный плагин — правил нет');
        const galv = sp.frameRules([on('GALV_CharacterFrames', { 'Frame Speed Modifier': 'f * 0.8' })]);
        assert.deepEqual(sp.gridOf(galv, '!dot%(8)'), { cols: 32, rows: 8, f: 8 }, 'лист из восьми персонажей: 4n столбцов');
        assert.deepEqual(sp.gridOf(galv, '$hand%(5)'), { cols: 5, rows: 4, f: 5 });
        const galvMz = sp.frameRules([on('GALV_CharacterFramesMZ', { fSpeedMod: 'f / 2', fileSymbol: '#' })]);
        assert.equal(sp.framesOf(galvMz, '$hand#(6)', 2), 6, 'символ — из параметра MZ');
        assert.equal(sp.framesOf(galvMz, '$hand%(6)', 2), 0);
        // Клетка: столбец — кадр в ряду персонажа, строка — направление
        assert.deepEqual(charCell('$dance[8 8 8 8]', 0, 6, 5, 8), { big: true, cols: 8, rows: 4, col: 5, row: 2 });
        assert.deepEqual(charCell('!dot%(8)', 5, 8, 3, 8), { big: false, cols: 32, rows: 8, col: 11, row: 7 });
    });

    test('круг кадров 0…f−1 и темп: StepSpeed умножает ожидание, Galv вычитает f · 0,8', () => {
        const rule = sp.frameRules([on('MoreCharacterFrames'), on('StepSpeed')]);
        const pg = page({ image: { characterName: '$dance[8 8 8 8]', direction: 4, pattern: 0 }, stepAnime: true, moveSpeed: 3 });
        const ch = sp.newChar(pg, false, rule, sp.stepMulOf({ note: '<StepSpeed:0.5>' }));
        assert.equal(sp.animWait(ch, 8), 9, '(9 − 3)·3 · 0,5');
        const shown = [];
        for (let t = 1; t <= 9 * 10; t++) { sp.tick(ch, () => {}); if (t % 9 === 0) shown.push(Number(sp.cellKey(ch).split('\n')[3])); }
        assert.deepEqual(shown, [1, 2, 3, 4, 5, 6, 7, 0, 1, 2], 'по кругу, без хода назад');
        const galv = sp.frameRules([on('GALV_CharacterFrames', { 'Frame Speed Modifier': 'f * 0.8' })]);
        const g = sp.newChar(page({ image: { characterName: '$dot%(8)' }, stepAnime: true, moveSpeed: 3 }), false, galv);
        assert.equal(sp.animWait(g, 8), 18 - 6.4);
        assert.equal(sp.stepMulOf({ note: '<足踏み速度:0.7>' }), 0.7);
        assert.equal(sp.stepMulOf({ note: '<StepSpeed:2><足踏み速度:0.7>' }), 2, 'английская метка главнее, как в плагине');
        assert.equal(sp.stepMulOf({ note: '' }), 1);
    });

    const root = path.join(TMP, 'mcf');
    // Листы — разные байты (одинаковые файлы — один лист под двумя именами), размер — из sizes
    const sizes = { '$dance[8 8 8 8]': [384, 384], '$bed[8 8 8 8]': [384, 384], '$lamp[8 8 8 8]': [512, 512], '$walker[8 8 8 8]': [384, 384],
        '!$door[8 8 8 8]': [384, 384], '$door[8 8 8 8]': [384, 384], '$still[8 8 8 8]': [384, 384], '$shadow[16 16 16 16]': [3840, 748], '$dragon[8 8 8 8]': [4160, 1344], Hero: [576, 384] };
    const sw1 = { ...page().conditions, switch1Valid: true, switch1Id: 5 };
    const evs = [null,
        // Сцена на карте-сцене: без условий, шаг на месте, медленнее вдвое (StepSpeed)
        { ...ev(1, 'ダンス', [page({ image: { characterName: '$dance[8 8 8 8]', direction: 4, pattern: 0 }, stepAnime: true, moveSpeed: 3 })]), note: '<StepSpeed:0.5>' },
        // Кровать по стадиям: страница без условия и страница по переключателю — один альбом, два клипа
        ev(2, '布団', [page({ image: { characterName: '$bed[8 8 8 8]', direction: 2, pattern: 0 }, stepAnime: true, moveSpeed: 3 }),
            page({ conditions: sw1, image: { characterName: '$bed[8 8 8 8]', direction: 8, pattern: 0 }, stepAnime: true, moveSpeed: 5 })]),
        // Ходит по карте — человек
        ev(3, 'walker', [page({ image: { characterName: '$walker[8 8 8 8]', pattern: 0 }, stepAnime: true, moveType: 1 })]),
        // Та же дверь под двумя именами — одна петля
        ev(4, 'door', [page({ image: { characterName: '!$door[8 8 8 8]', direction: 2, pattern: 0 }, stepAnime: true })]),
        ev(5, 'door2', [page({ image: { characterName: '$door[8 8 8 8]', direction: 2, pattern: 0 }, stepAnime: true })]),
        // Без шага на месте — стоит, не анимация
        ev(6, 'still', [page({ image: { characterName: '$still[8 8 8 8]', direction: 2, pattern: 0 } })]),
        // Тени за дверью: клетка 240×187 — крупнее людей, но меньше экрана
        ev(7, 'fusuma', [page({ image: { characterName: '$shadow[16 16 16 16]', direction: 2, pattern: 0 }, stepAnime: true, moveSpeed: 4 })]),
        // Дракон 520×336 — крупнее сцены (босс)
        ev(8, 'dragon', [page({ image: { characterName: '$dragon[8 8 8 8]', direction: 2, pattern: 0 }, stepAnime: true })]),
        // Фонарь на каждой улице — декорация
        ...Array.from({ length: sp.SPREAD_MAX }, (_, k) => ev(10 + k, '街灯', [page({ image: { characterName: '$lamp[8 8 8 8]', direction: 6, pattern: 0 }, stepAnime: true })])),
    ];
    fs.mkdirSync(path.join(root, 'data'), { recursive: true });
    fs.mkdirSync(path.join(root, 'img', 'characters'), { recursive: true });
    fs.mkdirSync(path.join(root, 'js'), { recursive: true });
    fs.writeFileSync(path.join(root, 'data', 'MapInfos.json'), JSON.stringify([null, { id: 1, name: 'Room', order: 1, parentId: 0 }]));
    fs.writeFileSync(path.join(root, 'data', 'Map001.json'), JSON.stringify({ events: evs }));
    fs.writeFileSync(path.join(root, 'data', 'CommonEvents.json'), JSON.stringify([null]));
    fs.writeFileSync(path.join(root, 'data', 'Actors.json'), JSON.stringify([null, { id: 1, characterName: 'Hero', characterIndex: 0 }]));
    for (const n of Object.keys(sizes)) fs.writeFileSync(path.join(root, 'img', 'characters', `${n}.png`), /door/.test(n) ? 'door' : n);
    const sizeOf = async (rel) => { const [w, h] = sizes[path.basename(rel, '.png')]; return { w, h }; };
    const build = (list) => {
        fs.writeFileSync(path.join(root, 'js', 'plugins.js'), plugins(list));
        return sp.spriteAlbums(root, { screen: { w: 1200, h: 768 }, sizeOf, tile: 48 });
    };

    test('страница с шагом на месте на листе плагина — альбом-петля по кругу кадров; ходячие, стоячие, фонари, босс и вторая копия листа — нет', async () => {
        const albums = await build([on('MoreCharacterFrames'), on('StepSpeed')]);
        const of = (id) => albums.filter((a) => a.key.startsWith(`scenes/m1e${id}/`));
        assert.deepEqual(albums.map((a) => a.key.split('/')[1]).sort(), ['m1e1', 'm1e2', 'm1e4', 'm1e7'], albums.map((a) => a.key).join(', '));
        const dance = of(1)[0];
        assert.match(dance.key, /#sprite$/);
        assert.equal(dance.frames.length, 8);
        assert.deepEqual(dance.seq, [0, 1, 2, 3, 4, 5, 6, 7], 'один круг 0…7 с исходного кадра');
        assert.deepEqual([...new Set(dance.delays)], [150], '(9 − 3)·3 · 0,5 = 9 кадров игры');
        assert.equal(dance.clips, undefined, 'одна петля — без клипов');
        // Клетка 48×96: ряд «влево» (2-й), кадры 0…7; увеличение 4 (не больше ZOOM_MAX)
        assert.deepEqual(dance.frames.map((f) => f[0].cell.i), [8, 9, 10, 11, 12, 13, 14, 15]);
        assert.deepEqual(dance.frames[0][0].cell, { i: 8, n: 32, dir: 'g8x4k4' });
        assert.deepEqual([dance.w, dance.h], [192, 384]);
        const bed = of(2)[0];
        assert.deepEqual(bed.clips, [0, 8], 'две стадии — два клипа');
        assert.deepEqual(bed.frames.map((f) => f[0].cell.i), [0, 1, 2, 3, 4, 5, 6, 7, 24, 25, 26, 27, 28, 29, 30, 31]);
        assert.deepEqual([...new Set(bed.delays.slice(0, 8))], [300]);
        assert.deepEqual([...new Set(bed.delays.slice(8))], [200], 'у второй стадии свой темп');
        const shadow = of(7)[0];
        assert.equal(shadow.frames.length, 16);
        assert.deepEqual(shadow.frames[0][0].cell, { i: 0, n: 64, dir: 'g16x4k4' });
        assert.deepEqual([shadow.w, shadow.h], [960, 748], 'клетка 240×187 увеличена в 4 раза');
    });

    test('без плагина кадров такие листы не берутся (сетка их не та)', async () => {
        assert.deepEqual(await build([on('StepSpeed')]), []);
    });

    test(`лист на ${sp.SPREAD_MAX - 1} событиях — ещё сцена, на ${sp.SPREAD_MAX} — декорация`, async () => {
        const map = path.join(root, 'data', 'Map001.json');
        try {
            fs.writeFileSync(map, JSON.stringify({ events: evs.slice(0, -1) }));
            const lamps = (await build([on('MoreCharacterFrames')])).filter((a) => /^scenes\/m1e(?:1\d|2\d)\//.test(a.key));
            assert.equal(lamps.length, 1, 'одинаковые петли разных событий — один альбом');
        } finally { fs.writeFileSync(map, JSON.stringify({ events: evs })); }
    });
});

describe('только StepSpeed (без плагина кадров)', () => {
    // Плагин умножает Game_CharacterBase.animationWait на метку события — у любого листа, но только у события с меткой
    const on = (name) => ({ name, status: true, description: '', parameters: {} });
    const run = (ch, ticks) => { const keys = []; for (let t = 0; t < ticks; t++) { sp.tick(ch, () => {}); keys.push(sp.cellKey(ch)); } return keys; };
    const pg = () => page({ image: { characterName: '$A', pattern: 0 }, stepAnime: true, moveSpeed: 4 });

    test('обычный лист без метки — темп и кадры как без плагина', () => {
        const rule = sp.frameRules([on('StepSpeed')]);
        assert.deepEqual([rule.mcf, rule.galv, rule.stepSpeed], [false, null, true]);
        assert.deepEqual(sp.gridOf(rule, '$A'), { cols: 3, rows: 4, f: 0 });
        assert.deepEqual(run(sp.newChar(pg(), false, rule, sp.stepMulOf({ note: '' })), 200), run(sp.newChar(pg(), false), 200));
    });

    test('обычный лист с меткой — каждый кадр стоит в метку раз дольше, порядок тот же (0 1 2 1)', () => {
        const rule = sp.frameRules([on('StepSpeed')]);
        const plain = run(sp.newChar(pg(), false), 300);
        const slow = run(sp.newChar(pg(), false, rule, sp.stepMulOf({ note: '<StepSpeed:2>' })), 600);
        assert.equal(sp.animWait(sp.newChar(pg(), false, rule, 2), 0), 30, '(9 − 4)·3 · 2');
        assert.deepEqual(slow.filter((_, i) => i % 2 === 1), plain);
    });
});

describe('петли маршрута на обычных листах', () => {
    // Как в Marble Vale: событие стоит на листе «$», своя страница крутит его маршрутом «повернуть → ждать N» по кругу, кадр —
    // ряд листа в столбце pattern, стадия — другая страница по переключателю. Плагинов кадров нет
    const root = path.join(TMP, 'route');
    const sw = (id) => ({ ...page().conditions, switch1Valid: true, switch1Id: id });
    const loopPage = (name, list, o = {}) => page({ image: { characterName: name, pattern: 0 }, moveType: 3, moveRoute: route(list, true), ...o });
    const two = (wait) => [R(16), R(15, wait), R(19), R(15, wait)];
    const se = { name: 'Clap', volume: 90, pitch: 100, pan: 0 };
    const sizes = { '$Pair(Pose1)': [288, 256], '$Slow': [288, 256], '$Blink': [144, 192], '$Blink2': [144, 192], '$Fountain': [144, 192], People: [576, 384],
        '$Walker': [144, 192], '!Flame': [576, 384], '$Arrow': [144, 192], '$Note': [72, 96], '$Mill': [864, 1152], '$Couple': [288, 320], '$Couple2': [288, 320],
        '$Couple3': [288, 320], '!$dance[8 8 8 8]': [288, 256], '$士樱': [288, 256], '$Stage5': [288, 256], Hero: [576, 384] };
    const couple = (name) => route([R(41, name, 0), ...turns(10)]);
    // Три стадии ванны: столбец 0 ждать 20, он же быстрее (ждать 14), столбец 1 ждать 18 со звуком; четвёртая страница — точный повтор первой
    const bath = () => ev(1, 'Bath', [
        loopPage('$Pair(Pose1)', turns(20), { conditions: sw(11) }),
        loopPage('$Pair(Pose1)', turns(14), { conditions: sw(12) }),
        loopPage('$Pair(Pose1)', [R(16), R(44, se), R(15, 18), R(17), R(15, 18), R(18), R(15, 18), R(19), R(15, 18)], { conditions: sw(13), image: { characterName: '$Pair(Pose1)', pattern: 1 } }),
        loopPage('$Pair(Pose1)', turns(20), { conditions: sw(14) }),
    ]);
    const map1 = [null,
        bath(),
        // Быстрая стадия и медленная 2-кадровая без условия (столбец 2) — клипы одного альбома
        // Быстрая 2-кадровая с условием (столбец 1) — тоже стадия этого события
        ev(2, 'Slow', [loopPage('$Slow', turns(14), { conditions: sw(21) }), loopPage('$Slow', two(40), { image: { characterName: '$Slow', pattern: 2 } }),
            loopPage('$Slow', two(10), { conditions: sw(22), image: { characterName: '$Slow', pattern: 1 } })]),
        // Мигалки сами по себе: медленная без условия и быстрая с условием — по 2 клетки
        ev(3, 'Blink', [loopPage('$Blink', two(40))]),
        ev(4, 'Blink2', [loopPage('$Blink2', two(10), { conditions: sw(41) })]),
        // Мусор: фонтан без условия, NPC на листе из восьми персонажей, лист, который ходит на другой карте, огонь с шагом на месте,
        // нота 24×24, ветряк 288×288
        ev(5, 'Fountain', [loopPage('$Fountain', turns(10))]),
        ev(6, 'NPC', [loopPage('People', turns(10), { conditions: sw(61), image: { characterName: 'People', characterIndex: 1, pattern: 0 } })]),
        ev(7, 'Walker', [loopPage('$Walker', turns(10), { conditions: sw(71) })]),
        // Сцена (альбом сцены) и на другой странице того же события — петля
        ev(8, 'Couple', [page({ image: { characterName: '$Couple' }, list: [cmd205(0, couple('$Couple')), cmd205(0, couple('$Couple')), cmd205(0, couple('$Couple')),
            cmd205(0, couple('$Couple2')), cmd205(0, couple('$Couple2')), cmd205(0, couple('$Couple2')), end] }), loopPage('$Couple3', turns(14), { conditions: sw(81) })]),
        ev(9, 'Dance', [loopPage('!$dance[8 8 8 8]', turns(10), { conditions: sw(91) })]),
        ev(10, 'Kohana', [loopPage('$士樱', turns(10), { conditions: sw(101) })]),
        // Длинный маршрут: два круга медленно, два быстрее — круг в 16 показов дольше обычного прогона
        ev(11, 'Stage', [loopPage('$Stage5', [...turns(26), ...turns(26), ...turns(16), ...turns(16)], { conditions: sw(111) })]),
        ev(12, 'Flame', [loopPage('!Flame', turns(5), { conditions: sw(121), stepAnime: true })]),
        ev(13, 'Note', [loopPage('$Note', turns(10), { conditions: sw(131) })]),
        ev(14, 'Mill', [loopPage('$Mill', turns(10), { conditions: sw(141) })]),
    ];
    // Копия карты (ночь): та же ванна — второго альбома нет; тут лист $Walker ходит
    const map2 = [null, bath(), ev(2, 'Walker', [page({ image: { characterName: '$Walker' }, moveType: 1 })])];
    // Стрелка выхода на SPREAD_MAX событиях
    const map3 = [null, ...Array.from({ length: sp.SPREAD_MAX }, (_, k) => ev(k + 1, 'Exit', [loopPage('$Arrow', turns(10), { conditions: sw(200 + k) })]))];
    fs.mkdirSync(path.join(root, 'data'), { recursive: true });
    fs.mkdirSync(path.join(root, 'img', 'characters'), { recursive: true });
    fs.writeFileSync(path.join(root, 'data', 'MapInfos.json'), JSON.stringify([null, ...['Inn', 'Inn (night)', 'Town'].map((name, k) => ({ id: k + 1, name, order: k + 1, parentId: 0 }))]));
    [map1, map2, map3].forEach((events, k) => fs.writeFileSync(path.join(root, 'data', `Map00${k + 1}.json`), JSON.stringify({ events })));
    fs.writeFileSync(path.join(root, 'data', 'CommonEvents.json'), JSON.stringify([null]));
    fs.writeFileSync(path.join(root, 'data', 'Actors.json'), JSON.stringify([null, { id: 1, characterName: 'Hero', characterIndex: 0 }]));
    // Листы — разные байты: одинаковые файлы были бы одним листом под двумя именами
    for (const n of Object.keys(sizes)) fs.writeFileSync(path.join(root, 'img', 'characters', `${n}.png`), n);
    const sizeOf = async (rel) => { const [w, h] = sizes[path.basename(rel, '.png')]; return { w, h }; };
    let built = null;
    const build = () => (built ||= sp.spriteAlbums(root, { screen: { w: 816, h: 624 }, sizeOf, tile: 48 }));
    const of = async (m, e) => (await build()).filter((a) => a.key.startsWith(`scenes/m${m}e${e}/`));

    test('свой маршрут-петля: повтор, повороты, короткие ожидания; шаг, без повтора, долгое ожидание, один поворот — нет', () => {
        assert.equal(sp.routeLoop(loopPage('$A', turns(14)), sp.FRAME_WAIT), true);
        assert.equal(sp.routeLoop(loopPage('$A', [R(1), ...turns(14)]), sp.FRAME_WAIT), false, 'шаг — человек');
        assert.equal(sp.routeLoop(page({ moveType: 3, moveRoute: route(turns(14)) }), sp.FRAME_WAIT), false, 'без повтора — дверь');
        assert.equal(sp.routeLoop(loopPage('$A', turns(45)), sp.FRAME_WAIT), false);
        assert.equal(sp.routeLoop(loopPage('$A', turns(45)), sp.STAGE_WAIT), true, 'медленная стадия');
        assert.equal(sp.routeLoop(loopPage('$A', [R(16), R(15, 14)]), sp.STAGE_WAIT), false, 'один поворот');
        assert.equal(sp.routeLoop(page({ moveType: 0, moveRoute: route(turns(14), true) }), sp.FRAME_WAIT), false, 'маршрут не свой');
        // Кадров игры на круг: команда — кадр, ожидание N — N кадров, ожидание 0 — кадр
        assert.equal(sp.routeTicks(route(turns(14), true)), 60);
        assert.equal(sp.routeTicks(route([...turns(14), R(44, se), R(15, 0)], true)), 62);
    });

    test('стадии события — один альбом, страница — клип: порядок страниц, ряды вниз → влево → вправо → вверх, темп (N + 1)/60 с', async () => {
        const [a, ...more] = await of(1, 1);
        assert.equal(more.length, 0);
        assert.equal(a.key, 'scenes/m1e1/Pair(Pose1)#sprite');
        assert.deepEqual(a.clips, [0, 4, 8], 'точный повтор четвёртой страницы — без своего клипа');
        assert.deepEqual(a.src.pages, [0, 1, 2]);
        // Клетка — столбец pattern страницы: 3 столбца × 4 ряда, номер = ряд · 3 + столбец
        assert.deepEqual(a.frames.map((f) => f[0].cell.i), [0, 3, 6, 9, 1, 4, 7, 10]);
        assert.deepEqual(a.frames[0][0].cell, { i: 0, n: 12, dir: 'g3x4k4' });
        assert.deepEqual(a.seq, [0, 1, 2, 3, 0, 1, 2, 3, 4, 5, 6, 7], 'тот же круг быстрее — своя стадия');
        // Ждать 20 — 21 кадр игры, 14 — 15, 18 — 19; звук в маршруте — ещё кадр у своей клетки
        assert.deepEqual(a.delays, [350, 350, 350, 350, 250, 250, 250, 250, 333, 317, 317, 317]);
        assert.deepEqual([a.w, a.h], [384, 256], 'клетка 96×64 увеличена в 4 раза');
        assert.equal((await of(2, 1)).length, 0, 'та же ванна на копии карты — второго альбома нет');
    });

    test('2-кадровые страницы — клипы внутри события с петлей, одни — не альбомы', async () => {
        const [a] = await of(1, 2);
        assert.deepEqual(a.clips, [0, 4, 6]);
        assert.deepEqual(a.seq.slice(4), [4, 5, 6, 7]);
        assert.deepEqual(a.frames.slice(4).map((f) => f[0].cell.i), [2, 11, 1, 10], 'столбец 2 и столбец 1: вниз, вверх');
        assert.deepEqual(a.delays.slice(4), [683, 683, 183, 183], 'ждать 40 и ждать 10');
        assert.equal((await of(1, 3)).length, 0, 'медленная мигалка без своего события-анимации');
        assert.equal((await of(1, 4)).length, 0, 'быстрая мигалка из 2 клеток с условием — тоже');
    });

    test('мусор — не альбомы: без условия, лист без «$», лист ходит, огонь, стрелка на многих событиях, мелкий, огромный', async () => {
        const keys = (await build()).map((a) => a.key.split('/')[1]);
        assert.deepEqual(keys, ['m1e1', 'm1e2', 'm1e8', 'm1e8', 'm1e9', 'm1e10', 'm1e11'], (await build()).map((a) => a.key).join(', '));
        const log = [];
        await sp.spriteAlbums(root, { screen: { w: 816, h: 624 }, sizeOf, tile: 48, log: (s) => log.push(s), debug: true });
        const why = (m, e) => log.filter((s) => s.includes(`петля m${m}e${e}p`)).join('; ');
        assert.match(why(1, 5), /стадия без события-анимации/, 'фонтан без условия');
        assert.equal(why(1, 6), '', 'лист из восьми персонажей петлёй маршрута не берётся');
        assert.match(why(1, 7), /ходит/);
        assert.equal(why(1, 12), '', 'огонь — обычный лист');
        assert.match(why(3, 1), new RegExp(`на ${sp.SPREAD_MAX} событиях`));
        assert.match(why(1, 13), /мельче клетки/);
        assert.match(why(1, 14), /крупнее сцены/);
    });

    test('длинный маршрут — прогон на пять его кругов: круг целиком, в темпе маршрута', async () => {
        const [a] = await of(1, 11);
        assert.deepEqual(a.seq, [0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3]);
        assert.deepEqual(a.delays, [...Array(8).fill(450), ...Array(8).fill(283)]);
        assert.equal(a.clips, undefined);
    });

    test('ключи: у альбома сцены прежний «#sprite», петля того же события — «#sprite2»; заготовка «альбомы игры» — прежние ключи', async () => {
        assert.deepEqual((await of(1, 8)).map((a) => a.key), ['scenes/m1e8/Couple#sprite', 'scenes/m1e8/Couple3#sprite2']);
        const was = { '$Couple': [288, 320], '$Couple2': [288, 320], '!Door': [144, 192], '!Lever': [144, 192], People: [576, 384], '!Torch': [144, 192], Hero: [576, 384] };
        const old = await sp.spriteAlbums(path.join(TMP, 'game'), { screen: { w: 816, h: 624 }, tile: 48,
            sizeOf: async (rel) => { const [w, h] = was[path.basename(rel, '.png')]; return { w, h }; } });
        assert.deepEqual(old.map((a) => a.key), ['scenes/m1e1/Couple#sprite', 'scenes/m1e7/Couple idle#sprite']);
    });

    test('название петли — имя листа без «!$» и разметки плагинов; меньше трёх букв — как у сцен', async () => {
        assert.equal((await of(1, 9))[0].title, 'dance');
        assert.equal((await of(1, 1))[0].title, 'Pair(Pose1)');
        assert.equal((await of(1, 10))[0].title, 'Kohana');
    });
});
