// «Заполнить»: широкий кадр на телефоне стоя — во всю высоту экрана, лицом посередине. Одно правило для плеера сцены (SceneView)
// и просмотра галереи (GameGallery); сам сдвиг и масштаб ставит useZoom (galleryView.js)
export const FILL_MIN = 1.3;     // во сколько раз «Заполнить» должно увеличить кадр, чтобы кнопка была: меньше — поля и так узкие
const FILL_MAX = 5;              // как предел увеличения в useZoom

// Во сколько раз кадр вырастет по высоте: окно box { w, h }, кадр nat { w, h } вписан в него целиком. 1 — вырасти некуда
export const fillBy = (box, nat) => (box?.w && nat?.w ? box.h / Math.min(box.h, (box.w * nat.h) / nat.w) : 1);

// Середина лиц кадра по ширине, в точках элемента: самое уверенное лицо и следующие, пока все вместе влезают в view точек. faces —
// [[x, y, w, h]] в точках кадра шириной nw, c — где кадр в элементе. Лиц нет — null
export const faceMiddle = (faces, c, nw, view) => {
  const k = c.w / nw;
  let lo = Infinity;
  let hi = -Infinity;
  for (const [x, , w] of faces || []) {
    const a = c.x + x * k;
    const b = c.x + (x + w) * k;
    if (lo !== Infinity && Math.max(hi, b) - Math.min(lo, a) > view) break;
    lo = Math.min(lo, a);
    hi = Math.max(hi, b);
  }
  return lo === Infinity ? null : (lo + hi) / 2;
};

// Куда поставить кадр: элемент W×H, кадр в нём — c ({ x, y, w, h }), nw — ширина кадра в его точках, faces — лица (faceMiddle).
// Лиц нет — при первом нажатии (first) или пока не увеличено середина кадра, дальше — где смотрели (cur: { scale, x } — как сейчас (zoom из useZoom)):
// соседние кадры обычно тот же рисунок. Ответ { s, x, y, keep }: масштаб и сдвиг для zoom.place, keep — масштаб, который мы
// поставили (человек увеличил сам по-другому — дальше кадр по лицу не ведём). null — кадр не измерен
export function fillPlan({ W, H, c, faces, nw, first, zoomed, cur }) {
  if (!c?.h || !W || !H) return null;
  const s = Math.min(FILL_MAX, H / c.h);
  const face = nw ? faceMiddle(faces, c, nw, W / s) : null;
  const cx = face ?? (first || !zoomed ? c.x + c.w / 2 : (W / 2 - cur.x) / cur.scale);
  return { s, x: W / 2 - s * cx, y: -s * c.y, keep: Math.max(1, s) };
}
