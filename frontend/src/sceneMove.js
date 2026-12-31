// Движение картинки сцены (поле mv шага pic, services/galleryScenes.js, moveOf): кадры движения для el.animate. Готовый кадр под ним
// уже стоит, движение только ведёт к нему, поэтому снять его можно в любой миг.
// Без at прежний кадр растворяется над новым; at — картинка едет: место в начале [x, y, ширина, высота] в долях готового кадра, to —
// в конце (нет — готовый кадр), o — с какой прозрачности. Меняются только transform и opacity: их телефон двигает без перерисовки
const SOFT = { 1: 'cubic-bezier(0.3333, 0, 0.6667, 0.3333)', 2: 'cubic-bezier(0.3333, 0.6667, 0.6667, 1)' };  // квадратичные разгон и торможение MZ
const READY = [0, 0, 1, 1];
const pct = (v) => `${Math.round(v * 1e4) / 100}%`;
const placed = ([x, y, w, h]) => `translate(${pct(x)}, ${pct(y)}) scale(${w}, ${h})`;
export const moveFrames = ({ at, to, o, e }) => {
  const look = (k) => (at
    ? { transform: placed(at.map((v, j) => v + ((to || READY)[j] - v) * k)), ...(o === undefined ? {} : { opacity: o + (1 - o) * k }) }
    : { opacity: 1 - k });
  // Разгон и торможение сразу (3) одной кривой не выходит: до середины — разгон, после — торможение
  if (e === 3) return [{ ...look(0), easing: SOFT[1] }, { ...look(0.5), easing: SOFT[2] }, look(1)];
  return [{ ...look(0), easing: SOFT[e] || 'linear' }, look(1)];
};
// Сколько мс идут d кадров игры (их 60 в секунду)
export const frameMs = (d, speed) => (Math.max(0, d || 0) * 1000) / 60 / speed;
