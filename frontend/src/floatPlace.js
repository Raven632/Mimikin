// Место всплывающей плашки (подсказка Tip, списки «Сцены» и «Как открыть», записка телефона). Одно правило:
// плашка встаёт у мыши, хвостик смотрит на неё, у краёв экрана плашка прижимается внутрь, а хвостик остаётся у мыши.
// Масштаб страницы (base.css: на широком экране html { zoom }) берём у самой плашки: getBoundingClientRect, мышь и
// innerWidth — в точках экрана, а style.left/top, offsetWidth — в точках вёрстки. Делим всё на k = экранная ширина / вёрсточная,
// и это верно в любом браузере, где бы ни стоял масштаб

const within = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.min(Math.max(v, lo), hi));
const GAP = 9; // от края элемента до плашки: хвостик 8 px торчит на 5
const EDGE = 8; // не ближе к краю экрана
const NEAR = 32; // у большого элемента плашка не дальше от мыши

// Во сколько раз экран крупнее вёрстки у этой плашки
export const floatScale = (box) => {
  const w = box.offsetWidth;
  return w ? box.getBoundingClientRect().width / w || 1 : 1;
};

// target — getBoundingClientRect() элемента, at — { x, y } мыши в точках экрана (без неё, с клавиатуры, — середина элемента).
// Возвращает true, если встала
export const placeNear = (box, target, { at = null } = {}) => {
  const k = floatScale(box);
  const r = { left: target.left / k, right: target.right / k, top: target.top / k, bottom: target.bottom / k };
  const vw = window.innerWidth / k;
  const vh = window.innerHeight / k;
  const m = at ? { x: at.x / k, y: at.y / k } : null;
  const w = box.offsetWidth;
  const h = box.offsetHeight;
  const ax = m ? within(m.x, r.left + 12, r.right - 12) : (r.left + r.right) / 2;
  const down = m ? Math.min(r.bottom, m.y + NEAR) : r.bottom;
  const up = m ? Math.max(r.top, m.y - NEAR) : r.top;
  const below = down + GAP + h <= vh - EDGE;
  const left = within(ax - w / 2, EDGE, vw - w - EDGE);
  box.style.left = `${left}px`;
  box.style.top = `${below ? down + GAP : Math.max(EDGE, up - GAP - h)}px`;
  box.style.setProperty('--ax', `${within(ax - left, 12, w - 12)}px`);
  box.classList.toggle('up', !below);
  box.style.visibility = 'visible';
  return true;
};
