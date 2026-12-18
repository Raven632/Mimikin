import { cssMs, reducedMotion } from './motion';

// Просмотр кадра из Ленты и Поиска: открывается из плитки, на которую нажали, и уходит обратно в неё (как окно игры из карточки).
// Слой просмотра — на весь экран; сжимаем его до формы плитки (масштаб поровну по обеим осям + обрезка по окну плитки), чтобы
// картинка не растягивалась. Нет плитки на экране или включено «меньше движения» — просто проявление/исчезание
// Сроки — токены движения из base.css: вход --t-win, уход --t-win-out (уход быстрее)
const ease = () => getComputedStyle(document.documentElement).getPropertyValue('--ease-out').trim() || 'ease-out';

const pose = (el, rect) => {
  const box = el.getBoundingClientRect();
  if (!rect || !box.width || !box.height || reducedMotion()) return { opacity: 0 };
  const s = Math.max(rect.width / box.width, rect.height / box.height, 0.01);
  const dx = rect.left + rect.width / 2 - (box.left + box.width / 2);
  const dy = rect.top + rect.height / 2 - (box.top + box.height / 2);
  const ix = Math.max(0, (box.width - rect.width / s) / 2);
  const iy = Math.max(0, (box.height - rect.height / s) / 2);
  return { transform: `translate(${dx}px, ${dy}px) scale(${s})`, clipPath: `inset(${iy}px ${ix}px)`, opacity: 0.4 };
};
const whole = { transform: 'none', clipPath: 'inset(0px)', opacity: 1 };

const run = (el, keys, token, fill) => {
  if (typeof el?.animate !== 'function') return Promise.resolve();
  const a = el.animate(keys, { duration: cssMs(token), easing: ease(), fill });
  return a.finished.then(() => {}, () => {});
};
// rect — плитка на экране (getBoundingClientRect) или null
export const flyIn = (el, rect) => run(el, [pose(el, rect), whole], '--t-win', 'none');
export const flyOut = (el, rect) => run(el, [whole, pose(el, rect)], '--t-win-out', 'forwards');
// Плитка, куда можно вернуться: на месте и хоть частью на экране
export const tileRect = (tile) => {
  if (!tile?.isConnected) return null;
  const r = tile.getBoundingClientRect();
  const on = r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
  return on ? r : null;
};
