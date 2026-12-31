// Эталон склейки кадра (@cg) для тестов: картинки, нарисованные кодом, рецепты и готовый кадр, посчитанный по формулам движка
// RPG Maker (PIXI). С одним эталоном сверяются обе склейки — сервер (ffmpeg, sceneCompose.test.js) и браузер (canvas,
// tests/e2e/specs/gallery-golden.spec.js): сверка друг с другом общей для обеих ошибки не ловит. Без зависимостей: тот же файл
// берёт e2e-раннер, он смонтирован туда как /runner/composeFixture.cjs (как rgssFixture.js).
// Рисунки — плавные переходы: у них верное растягивание считается без оглядки на то, каким фильтром тянет ffmpeg или canvas.
const zlib = require('zlib');

const SCREEN = { w: 96, h: 64 };

// Рисунок w×h: paint(x, y) → [r, g, b, a], всё 0…255
function draw(w, h, paint) {
    const px = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set(paint(x, y).map((v) => Math.max(0, Math.min(255, Math.round(v)))), (y * w + x) * 4);
    return { w, h, px };
}
const PICS = {
    // Сплошной фон: ни чёрного, ни белого — видно и затемнение, и осветление
    'img/pictures/base.png': draw(96, 64, (x, y) => [60 + x * 1.5, 70 + y * 2, 200 - x, 255]),
    // Пятно со всеми степенями прозрачности — от нуля слева до сплошного справа
    'img/pictures/soft.png': draw(40, 30, (x, y) => [230 - y * 2, 90 + y * 3, 60 + x, x * 255 / 39]),
    // Ровная полупрозрачность, чётный размер — для масштаба
    'img/pictures/veil.png': draw(24, 16, (x, y) => [40 + x * 4, 200 - y * 4, 120, 180]),
    // Нечётный размер
    'img/pictures/odd.png': draw(31, 21, (x, y) => [250 - x * 4, 60 + y * 5, 30 + x * 2, 255]),
};
const layer = (name, extra = {}) => ({ rel: `img/pictures/${name}.png`, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255, ...extra });

// Рецепты: [название, слои]. b — режим наложения из команды «Показать картинку»: 1 — сложение, 2 — умножение, 3 — экран
const FRAMES = [
    ['обычный слой со всеми степенями прозрачности', [layer('base'), layer('soft', { x: 20, y: 10 })]],
    ['непрозрачность слоя 50 %', [layer('base'), layer('soft', { x: 20, y: 10, op: 128 })]],
    ['нечётный размер: стороны слоя — чётные', [layer('base'), layer('odd', { x: 31, y: 17 })]],
    ['масштаб 200 % и центр', [layer('base'), layer('veil', { x: 48, y: 32, o: 1, zx: 200, zy: 200 })]],
    ['масштаб 50 % и край за экраном', [layer('base'), layer('soft', { x: -8, y: 50, zx: 50, zy: 50 })]],
    // Поворота в рецепте нет, зеркало склейка снимает: слой ложится прямо у обеих сторон
    ['поворот и зеркало не рисуются', [layer('base'), layer('soft', { x: 30, y: 20, zx: -100, a: 90, rotation: 90 })]],
    ['врезка', [layer('base', { crop: [10, 8, 60, 40] }), layer('soft', { x: 20, y: 10 })]],
    ['сложение', [layer('base'), layer('soft', { x: 20, y: 10, b: 1 })]],
    ['умножение', [layer('base'), layer('soft', { x: 20, y: 10, b: 2 })]],
    ['экран', [layer('base'), layer('soft', { x: 20, y: 10, b: 3 })]],
    ['сложение, непрозрачность слоя 63 %', [layer('base'), layer('soft', { x: 20, y: 10, op: 160, b: 1 })]],
    ['умножение, непрозрачность слоя 63 %', [layer('base'), layer('soft', { x: 20, y: 10, op: 160, b: 2 })]],
    ['экран, непрозрачность слоя 63 %', [layer('base'), layer('soft', { x: 20, y: 10, op: 160, b: 3 })]],
    ['умножение в 200 %, от центра', [layer('base'), layer('veil', { x: 48, y: 32, o: 1, zx: 200, zy: 200, b: 2 })]],
    ['сложение за краем экрана, поверх — обычный слой, всё во врезке', [layer('base', { crop: [0, 24, 60, 40] }), layer('soft', { x: -8, y: 40, b: 1 }), layer('odd', { x: 20, y: 30, op: 200 })]],
    ['умножение на пустом чёрном экране — чёрный экран', [layer('base', { b: 2 }), layer('veil', { x: 10, y: 10 })]],
    ['режим не из 1–3 — обычный слой', [layer('base'), layer('soft', { x: 20, y: 10, b: 30 }), layer('veil', { x: 60, y: 30, b: '2' })]],
];

// Кадр по рецепту: { w, h, px } — RGB. Размер и место слоя — правила склейки (чётные стороны, центр, масштаб по модулю), точки —
// формулы движка, a — прозрачность точки × непрозрачность слоя: 0: фон·(1−a) + слой·a; 1: фон + слой·a; 2: фон·(слой·a + 1 − a);
// 3: фон + слой·a − фон·слой·a
function golden(layers, screen = SCREEN) {
    const out = new Float64Array(screen.w * screen.h * 3);
    for (const l of layers) {
        const pic = PICS[l.rel];
        const w = Math.max(2, Math.trunc(pic.w * Math.abs(l.zx) / 200) * 2), h = Math.max(2, Math.trunc(pic.h * Math.abs(l.zy) / 200) * 2);
        const left = l.x - (l.o === 1 ? w / 2 : 0), top = l.y - (l.o === 1 ? h / 2 : 0);
        // Точка рисунка между четырьмя соседями; за краем — крайняя
        const at = (x, y, c) => pic.px[(Math.max(0, Math.min(pic.h - 1, y)) * pic.w + Math.max(0, Math.min(pic.w - 1, x))) * 4 + c];
        const sample = (x, y, c) => { const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0; return (at(x0, y0, c) * (1 - fx) + at(x0 + 1, y0, c) * fx) * (1 - fy) + (at(x0, y0 + 1, c) * (1 - fx) + at(x0 + 1, y0 + 1, c) * fx) * fy; };
        for (let y = Math.max(0, top); y < Math.min(screen.h, top + h); y++) {
            for (let x = Math.max(0, left); x < Math.min(screen.w, left + w); x++) {
                const sx = (x - left + 0.5) * pic.w / w - 0.5, sy = (y - top + 0.5) * pic.h / h - 0.5;
                const a = sample(sx, sy, 3) / 255 * (l.op / 255);
                for (let c = 0; c < 3; c++) {
                    const i = (y * screen.w + x) * 3 + c;
                    const s = sample(sx, sy, c) / 255 * a, d = out[i] / 255;
                    out[i] = 255 * Math.min(1, l.b === 1 ? d + s : l.b === 2 ? d * (s + 1 - a) : l.b === 3 ? d + s - d * s : d * (1 - a) + s);
                }
            }
        }
    }
    const c = layers[0].crop;
    const [cx, cy, w, h] = c || [0, 0, screen.w, screen.h];
    const px = Buffer.alloc(w * h * 3);
    for (let y = 0; y < h; y++) for (let x = 0; x < w * 3; x++) px[y * w * 3 + x] = Math.round(out[((cy + y) * screen.w + cx) * 3 + x]);
    return { w, h, px };
}

// Насколько кадр (RGB) расходится с эталоном: самая большая разница канала и средняя
function differ(got, want) {
    if (got.length !== want.length) return { max: 255, mean: 255 };
    let max = 0, sum = 0;
    for (let i = 0; i < want.length; i++) { const d = Math.abs(got[i] - want[i]); sum += d; if (d > max) max = d; }
    return { max, mean: sum / want.length };
}

function png({ w, h, px }) {
    const raw = Buffer.concat(Array.from({ length: h }, (_, y) => Buffer.concat([Buffer.from([0]), px.subarray(y * w * 4, (y + 1) * w * 4)])));
    const chunk = (type, data) => {
        const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
        const out = Buffer.alloc(td.length + 8);
        out.writeUInt32BE(data.length, 0);
        td.copy(out, 4);
        out.writeUInt32BE(zlib.crc32(td), td.length + 4);
        return out;
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

module.exports = { SCREEN, PICS, FRAMES, golden, differ, png };
