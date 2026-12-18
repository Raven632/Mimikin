// Длительности движения — из токенов в base.css (--t-*), чтобы мера была одна и не расходилась с CSS
export const cssMs = (name) => {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const n = parseFloat(raw) || 0;
  return raw.endsWith('ms') ? n : n * 1000;
};

// «Меньше движения»: системная настройка или свой переключатель в Настройках (на этом устройстве, класс html.calm). Правило для
// стилей одно — в styles/motion.css; этим вызывают скрипты, которые двигают что-то сами (полёт окна, прокрутка, мимик)
const CALM_KEY = 'rpg_calm';
const root = () => document.documentElement;
export const calmChosen = () => { try { return localStorage.getItem(CALM_KEY) === '1'; } catch { return false; } };
export const reducedMotion = () => root().classList.contains('calm') || !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
export const setCalm = (on) => {
  try { localStorage.setItem(CALM_KEY, on ? '1' : '0'); } catch { /* без хранилища выбор живёт до перезагрузки */ }
  root().classList.toggle('calm', on);
  window.dispatchEvent(new Event('rpg-calm'));
};
// Подписка на смену: и системной настройки, и переключателя. Зовёт fn при любой; возвращает отписку
export const onCalmChange = (fn) => {
  const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  mq?.addEventListener('change', fn);
  window.addEventListener('rpg-calm', fn);
  return () => { mq?.removeEventListener('change', fn); window.removeEventListener('rpg-calm', fn); };
};
// До первой отрисовки: класс стоит уже при загрузке, иначе первые движения шли бы в полную силу
if (typeof document !== 'undefined' && calmChosen()) root().classList.add('calm');
