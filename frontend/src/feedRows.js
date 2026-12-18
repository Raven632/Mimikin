// Ряды ленты картинок на большом экране: в ряду одна высота, а ширина кадра — по его пропорции, поэтому дыр нет и
// размеры известны до загрузки (кадр не прыгает, когда приходит картинка). Телефон — по одному кадру, сюда не доходит.
const MIN_AR = 0.5;      // пропорция уже вытянутой полосы не берём: ряд из таких кадров стал бы стеной
const MAX_AR = 2.6;      // очень широкий кадр занимает ряд один
const GAP = 2;

export const aspectOf = (f) => {
  const ar = f.w > 0 && f.h > 0 ? f.w / f.h : 16 / 9;
  return Math.min(MAX_AR, Math.max(MIN_AR, ar));
};

// frames — кадры игры по порядку, width — ширина колонки, target — желаемая высота ряда (крупная: кадр должен смотреться),
// → [{ h, fill, items: [{ frame, w }] }]. Ряд берёт столько кадров (до 4), чтобы его высота вышла ближе всего к желаемой;
// любой ряд, у которого высота вышла больше желаемой на четверть, остаётся не во всю ширину (по центру)
export function justify(frames, width, target) {
  const rows = [];
  let at = 0;
  while (at < frames.length) {
    const left = frames.length - at;
    let best = null;
    for (let n = 1; n <= Math.min(4, left); n++) {
      const part = frames.slice(at, at + n);
      const sum = part.reduce((s, f) => s + aspectOf(f), 0);
      const h = (width - GAP * (n - 1)) / sum;
      // Очень широкий кадр — только один в ряду
      if (n > 1 && part.some((f) => aspectOf(f) >= MAX_AR)) break;
      if (!best || Math.abs(h - target) < Math.abs(best.h - target)) best = { n, h };
    }
    // Ряд выше желаемого на четверть не растягиваем во всю ширину: одинокий высокий кадр иначе вышел бы выше экрана
    const cap = target * 1.25;
    const fill = best.h <= cap;
    const h = Math.min(best.h, cap);
    rows.push({ h, fill, items: frames.slice(at, at + best.n).map((frame) => ({ frame, w: h * aspectOf(frame) })) });
    at += best.n;
  }
  return rows;
}
