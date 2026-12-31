// Склейка кадра (@cg) на устройстве: те же числа, что у сервера (api/src/services/sceneCompose.js — clean, cropOf, frameSize,
// thumbSize, cellFilter и правило масштаба в graph), только вместо строки фильтров ffmpeg — план для Canvas 2D. Чистые функции:
// их зовут и рабочий поток (work.js), и тесты (tests/unit/galleryWorkCompose.test.js сверяет их с сервером).
// Причуды сервера оставлены нарочно — иначе кадр на устройстве разошёлся бы с тем же кадром, пришедшим с сервера (в «Избранном»,
// в миниатюре, на другом устройстве в режиме «сервер»):
//   - стороны слоя после масштаба чётные, trunc(iw·z/200)·2: нечётный слой при 100 % сжимается на точку;
//   - зеркало (минус у масштаба в MV) снято — масштаб по модулю;
//   - центр слоя — началом отсчёта только при o === 1 (числом);
//   - непрозрачность — op/255, округлённая до тысячных (так её получает ffmpeg);
//   - режим наложения b — только числа 1–3, остальное — обычный слой;
//   - под слоями чёрный экран; врезка — окно первого слоя, даже если сам слой не прочитался

export const CG_PREFIX = '@cg/';
// Пол из карты (mapFloor на сервере): готовый PNG, слой 0 кадра
export const FLOOR_PREFIX = '@floor/';
// Ролик слоем склейки не бывает: сервер такой слой пропускает (gallery.js image() → null)
export const VIDEO = /\.(webm|mp4|m4v|ogv)$/i;
export const THUMB_WIDTH = 360;

// Режим наложения слоя: сложение, умножение, экран — и та же операция холста. Экран под слоями непрозрачный, поэтому формулы
// холста сходятся с движком игры и с ffmpeg сервера
export const COMPOSITE = { 1: 'lighter', 2: 'multiply', 3: 'screen' };
export const blendOf = (p) => (Number.isInteger(p?.b) && COMPOSITE[p.b] ? p.b : 0);

// Номер правил рисования (planOf, placeOf, COMPOSITE): стоит в версии склеек у хранилища (work.js, norm). Меняешь правила — подними.
// Вкладка, открытая до обновления, рисует новый рецепт по-старому и кладёт кадр под ту же версию сервера: без номера новый код взял
// бы его готовым, и неверный кадр жил бы до смены склеек
export const DRAW_RULES = 1;

const num = (v, d, lo, hi) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : d);

// Числа слоя из данных игры: не число или чужой размах — значение по умолчанию. Масштаб 5–1000 % по модулю, непрозрачность
// 0…1 (из 0–255), положение в пределах ±20000
export function clean(p) {
  const zx = num(Math.abs(Number(p.zx ?? 100)), 100, 5, 1000), zy = num(Math.abs(Number(p.zy ?? 100)), 100, 5, 1000);
  const op = num(p.op, 255, 0, 255) / 255;
  const x = Math.round(num(p.x, 0, -20000, 20000)), y = Math.round(num(p.y, 0, -20000, 20000));
  return { zx, zy, op, x, y, b: blendOf(p) };
}

// Кадр листа анимации: слой с cell берёт n-й кадр листа
export const cellOf = (p) => (p.cell && Number.isInteger(p.cell.n) && p.cell.n > 1 ? p.cell : null);
// Номер кадра в листе. Дробный номер сервер не находит среди файлов кадров — такой кадр не склеивается (cellRect → null)
export const cellIndex = (c) => Math.max(0, Math.min(c.n - 1, Number(c.i) || 0));
// Ключ источника слоя: картинка целиком или её кадр в листе
export const srcKey = (p) => { const c = cellOf(p); return c ? `${p.rel}#${cellIndex(c)}/${c.n}${c.dir}` : p.rel; };

// Кусок листа под кадр c: { sx, sy, sw, sh, k } — прямоугольник в листе iw×ih и увеличение ближайшим соседом. Как нарезка сервера
// (cellFilter): 'h' — в ряд, «g<столбцы>x<ряды>k<увеличение>» — сетка листа персонажа, клетки по рядам слева направо, остальное —
// в столбец. Остаток листа, не кратный числу кадров, отрезается. null — сетка не сходится с n, лист меньше числа кадров,
// дробный номер: сервер такой кадр не склеивает
export function cellRect(c, iw, ih) {
  const i = cellIndex(c);
  if (!Number.isInteger(i)) return null;
  const n = c.n;
  const dir = String(c.dir);
  const g = /^g(\d{1,2})x(\d{1,2})k([1-8])$/.exec(dir);
  let r;
  if (g) {
    const cols = Number(g[1]), rows = Number(g[2]);
    if (cols * rows !== n) return null;
    const sw = Math.trunc(iw / cols), sh = Math.trunc(ih / rows);
    r = { sx: (i % cols) * sw, sy: Math.floor(i / cols) * sh, sw, sh, k: Number(g[3]) };
  } else if (dir.startsWith('g')) return null;
  else if (c.dir === 'h') { const sw = Math.trunc(iw / n); r = { sx: i * sw, sy: 0, sw, sh: ih, k: 1 }; }
  else { const sh = Math.trunc(ih / n); r = { sx: 0, sy: i * sh, sw: iw, sh, k: 1 }; }
  return r.sw > 0 && r.sh > 0 ? r : null;
}

// Непрозрачность, как её видит ffmpeg: colorchannelmixer=aa=<op.toFixed(3)>
export const alphaOf = (op) => Number(op.toFixed(3));

// Размер слоя после масштаба: scale=max(2,trunc(iw*zx/200)*2):max(2,trunc(ih*zy/200)*2) — чётные стороны
export const scaledSize = (iw, ih, zx, zy) => ({ w: Math.max(2, Math.trunc(iw * zx / 200) * 2), h: Math.max(2, Math.trunc(ih * zy / 200) * 2) });

// Куда ляжет слой (числа уже из clean) с источником iw×ih: левый верхний угол, размер и непрозрачность. Центр (o === 1) —
// половина чётной стороны, то есть целое число
export function placeOf(l, iw, ih) {
  const { w, h } = scaledSize(iw, ih, l.zx, l.zy);
  return { x: l.x - (l.o === 1 ? w / 2 : 0), y: l.y - (l.o === 1 ? h / 2 : 0), w, h, alpha: alphaOf(l.op) };
}

// Врезка — по окну первого слоя: чётные размеры, в пределах экрана, не меньше 16. null — кадр целиком
export function cropOf(layers, screen) {
  const c = Array.isArray(layers[0]?.crop) ? layers[0].crop.map((v) => Math.max(0, Math.round(Number(v) || 0))) : null;
  if (!c || c[2] < 16 || c[3] < 16) return null;
  const w = Math.min(c[2], screen.w - c[0]) & ~1, h = Math.min(c[3], screen.h - c[1]) & ~1;
  return w >= 16 && h >= 16 ? { x: c[0], y: c[1], w, h } : null;
}

// Размер готового кадра: окно врезки или весь экран
export function frameSize(layers, screen) {
  const c = cropOf(layers, screen);
  return c ? { w: c.w, h: c.h } : { w: screen.w, h: screen.h };
}

// Миниатюра: ширина не больше THUMB_WIDTH, высота чётная (как scale=…:-2 у сервера)
export function thumbSize(w, h) {
  const tw = Math.min(THUMB_WIDTH, w);
  return { w: tw, h: 2 * Math.floor((tw * h + w) / (2 * w)) };
}

const side = (v) => Number.isInteger(v) && v > 0 && v <= 32767;

// План кадра из рецепта сервера (POST /api/gallery/:id/frames: { screen, layers }, разрешение CG и пол уже учтены):
// { w, h, crop, layers } — слои по порядку, с очищенными числами. Слой без файла и ролик сервер пропускает — их нет и здесь.
// floor — слой пола: без его файла сервер кадр не склеивает (как и без кадра листа). Негодный рецепт — ошибка
export function planOf(recipe) {
  const screen = { w: Number(recipe?.screen?.w), h: Number(recipe?.screen?.h) };
  if (!side(screen.w) || !side(screen.h) || !Array.isArray(recipe.layers)) throw new Error('рецепт кадра без экрана или слоёв');
  const crop = cropOf(recipe.layers, screen);
  const layers = [];
  for (const p of recipe.layers) {
    if (!p || typeof p.rel !== 'string' || !p.rel) continue;
    const cell = cellOf(p);
    if (!cell && VIDEO.test(p.rel)) continue;
    layers.push({ rel: p.rel, key: srcKey(p), cell, floor: p.rel.startsWith(FLOOR_PREFIX), o: p.o === 1 ? 1 : 0, ...clean(p) });
  }
  return { w: crop ? crop.w : screen.w, h: crop ? crop.h : screen.h, crop, screen, layers };
}
