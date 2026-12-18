// Предпросмотр «с переводом» на экране «Картинки» — как рисует игра (api/public/rpg-fixes.js, relabel и fitLabel):
// заплатка заменяет пиксели надписи, перевод — шрифтом перевода (M PLUS Rounded 1c; шрифта самой игры здесь нет) с цветом,
// обводкой и размером подписи; не влезает — шрифт меньше, до половины, две строки в высоту надписи, сжатие не сильнее 80%;
// не влезло и так — подпись остаётся как в оригинале. Заливка почти как фон после стирания — белая с тёмной обводкой
export const FONT = 'MimikinTl';
const FACES = [
  ['mplus-rounded-1c-latin-500.woff2', 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+2074, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD'],
  ['mplus-rounded-1c-cyrillic-500.woff2', 'U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116'],
];

let fontReady = null;
export function loadFont() {
  if (!fontReady) {
    fontReady = Promise.all(FACES.map(([file, range]) => {
      try {
        const face = new FontFace(FONT, `url(/fonts/${file})`, { unicodeRange: range });
        document.fonts.add(face);
        return face.load().catch(() => null);
      } catch {
        return null;
      }
    }));
  }
  return fontReady;
}

export function loadImage(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

// Заплатка — картинка вдвое выше места надписи: сверху новые пиксели, снизу маска «где заменить»
export function applyPatch(ctx, img, [px, py, pw, ph]) {
  const c = document.createElement('canvas');
  c.width = pw;
  c.height = ph * 2;
  const cx = c.getContext('2d', { willReadFrequently: true });
  cx.drawImage(img, 0, 0);
  const src = cx.getImageData(0, 0, pw, ph * 2).data;
  const cur = ctx.getImageData(px, py, pw, ph);
  const d = cur.data;
  const n = pw * ph * 4;
  for (let i = 0; i < n; i += 4) {
    if (src[n + i + 3] > 127) {
      d[i] = src[i]; d[i + 1] = src[i + 1]; d[i + 2] = src[i + 2]; d[i + 3] = src[i + 3];
    }
  }
  ctx.putImageData(cur, px, py);
  // Цвет фона под надписью после стирания — среднее заменённых пикселей
  let r = 0; let g = 0; let b = 0; let a = 0; let k = 0;
  for (let i = 0; i < n; i += 4) {
    if (src[n + i + 3] > 127) { r += src[i]; g += src[i + 1]; b += src[i + 2]; a += src[i + 3]; k++; }
  }
  return k ? [r / k, g / k, b / k, a / k] : null;
}

const rgbOf = (c) => (/^#[0-9a-f]{6}$/i.test(String(c)) ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : null);
const lumOf = (c) => {
  const v = c.slice(0, 3).map((u) => { const t = u / 255; return t <= 0.03928 ? t / 12.92 : ((t + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
};
const contrastOf = (x, y) => { const [lo, hi] = [lumOf(x), lumOf(y)].sort((p, q) => p - q); return (hi + 0.05) / (lo + 0.05); };

// Как в игре (rpg-fixes, fitLabel), но без короткой формы названия (её знает только игра): где здесь «не влезает», игра может
// нарисовать короткую форму. → { lines, size } или null — не влезает
const FIT_MIN = 0.5;
const FIT_SQUEEZE = 0.8;
const LINE = 1.15;
export function fitLabel(measure, text, { width, height, size0, two = true }) {
  const min = Math.min(size0, Math.max(8, Math.ceil(size0 * FIT_MIN)));
  let one = null;
  for (let s = size0; s >= min && !one; s--) if (measure(text, s) <= width) one = { lines: [text], size: s };
  let pair = null;
  const words = text.split(' ');
  if (two && words.length > 1 && height >= 2 * LINE * min) {
    let best = null;
    for (let i = 1; i < words.length; i++) {
      const p = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
      const w = Math.max(measure(p[0], size0), measure(p[1], size0));
      if (!best || w < best.w) best = { p, w };
    }
    for (let s = Math.min(size0, Math.floor(height / (2 * LINE))); s >= min && !pair; s--) {
      if (Math.max(measure(best.p[0], s), measure(best.p[1], s)) <= width) pair = { lines: best.p, size: s };
    }
    if (!pair && Math.max(measure(best.p[0], min), measure(best.p[1], min)) * FIT_SQUEEZE <= width) pair = { lines: best.p, size: min };
  }
  if (one && (!pair || one.size >= pair.size)) return one;
  if (pair) return pair;
  return measure(text, min) * FIT_SQUEEZE <= width ? { lines: [text], size: min } : null;
}

const fontOf = (l, s) => `${l.bold ? 'bold ' : ''}${s}px ${FONT}, sans-serif`;
const roomOf = (l) => l.maxW || (l.vertical ? l.h : l.w);

// Сколько и как рисовать перевод подписи: { lines, size } или null — не влезает (тогда подпись не трогаем вовсе)
export function planLabel(ctx, l, text) {
  const measure = (t, s) => { ctx.font = fontOf(l, s); return ctx.measureText(t).width; };
  const size0 = l.size || Math.max(10, Math.round(l.h * 0.95));
  return fitLabel(measure, text, { width: roomOf(l), height: l.vertical ? l.w : l.h, size0, two: !l.vertical });
}

// Перевод на месте подписи — как Bitmap.drawText движка: строка по центру высоты, обводка под заливкой. tone — фон после стирания
export function drawLabel(ctx, l, fit, tone = null) {
  const width = roomOf(l);
  const size = fit.size;
  let color = l.color || '#ffffff';
  let stroke = l.outline || 'rgba(0, 0, 0, 0.85)';
  let outline = l.outline === null ? 0 : l.outlineWidth ?? 4;
  const fill = rgbOf(color);
  if (tone && tone[3] >= 128 && fill && contrastOf(fill, tone) < 3) {
    color = '#ffffff';
    stroke = 'rgba(0, 0, 0, 0.85)';
    outline = Math.max(outline, 4);
  }
  ctx.font = fontOf(l, size);
  ctx.save();
  const lh = Math.round(size * LINE);
  const rows = fit.lines.map((t, j) => {
    if (l.vertical) return [t, 0, Math.round(size * 0.35)];
    const left = l.align === 'center' ? l.x - (width - l.w) / 2 : l.x;
    const tx = l.align === 'center' ? left + width / 2 : left;
    const mid = fit.lines.length === 1 ? l.y + l.h / 2 : l.y + l.h / 2 - lh / 2 + j * lh;
    return [t, tx, Math.round(mid + size * 0.35)];
  });
  if (l.vertical) {
    ctx.translate(l.x + l.w / 2, l.y + l.h / 2);
    ctx.rotate(Math.PI / 2);
  }
  ctx.textAlign = l.vertical || l.align === 'center' ? 'center' : 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  for (const [t, tx, ty] of rows) {
    if (outline > 0) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = outline;
      ctx.strokeText(t, tx, ty, width);
    }
    ctx.fillStyle = color;
    ctx.fillText(t, tx, ty, width);
  }
  ctx.restore();
}
