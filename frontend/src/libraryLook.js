import { useLayoutEffect, useRef, useState } from 'react';
import { GROUPS } from './libraryGroups';
import { shownStatus } from './gameStatus';
import { formatPlaytime } from './formatUnits';
import { useMedia } from './useMedia';

// Вид вкладки «Библиотека»: сетка, крупно, список, стена, и размер плиток. Размер «Авто» идёт от числа игр: мало — крупно, с описанием,
// много — плотно. Считаем по всей библиотеке, а не по найденному: иначе от каждого фильтра сетка меняла бы размер под рукой
export const VIEWS = ['grid', 'feat', 'list', 'wall'];
const SIZES = ['auto', 's', 'm', 'l'];
const SIZE_PX = { s: [160, 120], m: [220, 180], l: [320, 280] };
const PHONE = 560;
const CARD_TEXT = 66; // название в две строки и сведения под обложкой; в одну строку — --card-text из library.css
const GAP = 16;

// low — телефон лёжа: карточка как стоя, в две колонки. С обычной наименьшей шириной в ряд вставало три крупных, и на экране было три игры
const autoOf = (n, low = false) => (n >= 1 && n <= 4 ? { view: 'feat', min: 320, wall: 300 }
  : n <= 12 ? { min: 320, wall: 280 }
    : n <= 40 ? { min: 240, wall: 210 }
      : { min: low ? 160 : 190, wall: 150 });

// Столбцы вида «Список» после названия и их ширины. Столбец, где ни у одной игры страницы нет значения, не рисуем вовсе —
// ни ячейки, ни заголовка: «Статус», «В игре» и «Оценка» у большинства пусты, и между версией и размером была пустыня
const LIST_COLS = [['version', 76], ['status', 110], ['played', 96], ['rating', 84], ['size', 84], ['added', 84]];
const LIST_HAS = {
  version: (g) => !!g.version,
  status: (g) => !!shownStatus(g),
  played: (g, t) => !!formatPlaytime(g.playtime, t),
  rating: (g) => g.rating > 0,
  size: (g) => g.size > 0,
  added: (g) => !!g.addedAt,
};
export const listCols = (games, t) => LIST_COLS.filter(([key]) => games.some((g) => LIST_HAS[key](g, t))).map(([key]) => key);
// Сетка строки списка: название и столбцы с данными
export const listTemplate = (cols) => `minmax(0, 2fr) ${LIST_COLS.filter(([key]) => cols.includes(key)).map(([, w]) => `${w}px`).join(' ')}`.trim();

const read = (key, allowed, fallback) => {
  try { const v = localStorage.getItem(key); return allowed.includes(v) ? v : fallback; } catch { return fallback; }
};
const save = (key, value) => { try { localStorage.setItem(key, value); } catch { /* вид просто не запомнится */ } };
const NO_SHUT = [];
const readShut = () => {
  try {
    const v = JSON.parse(localStorage.getItem('rpg_libshut'));
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
};

// Первый ряд должен быть виден целиком: в «Авто» карточка не выше места, что осталось под шапкой. Колонок становится больше, а не
// наоборот. Пишем в стиль напрямую: пересчёт при изменении окна не должен перерисовывать всю страницу
function fit(el, total, size) {
  // Над первым рядом может стоять заголовок группы: ряд должен войти вместе с ним
  const head = el.querySelector(':scope > .lib-group');
  const room = window.innerHeight - (el.getBoundingClientRect().top + window.scrollY) - 14 - (head ? head.offsetHeight + GAP : 0);
  const auto = autoOf(total, window.innerHeight <= 500);
  const [min, wall] = SIZE_PX[size] || [auto.min, auto.wall];
  el.style.setProperty('--wall-min', `${wall}px`);
  el.style.setProperty('--feat-w', `${Math.max(220, (room - 30) * 1.6)}px`);
  if (size !== 'auto' || window.innerWidth <= PHONE) return el.style.setProperty('--card-min', `${min}px`);
  const css = getComputedStyle(el);
  const width = el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
  const most = Math.max(150, (room - (parseFloat(css.getPropertyValue('--card-text')) || CARD_TEXT)) * 1.6);
  let n = Math.max(1, Math.floor((width + GAP) / (min + GAP)));
  let w = (width - (n - 1) * GAP) / n;
  while (w > most) { n += 1; w = (width - (n - 1) * GAP) / n; }
  return el.style.setProperty('--card-min', `${Math.floor(w)}px`);
}

// locked — список упорядочен по тегу картинок: группы в это время не действуют, запомненный выбор не трогаем
export function useLibraryLook(total, locked) {
  // Узел сетки — состоянием: пока список грузится, вместо него другой элемент, а вернувшийся — новый узел, и мерить надо его
  const [el, setEl] = useState(null);
  const [view, setViewNow] = useState(() => read('rpg_libview', VIEWS, 'grid'));
  const [size, setSizeNow] = useState(() => read('rpg_libsize', SIZES, 'auto'));
  // Высота строк у видов и размеров разная: держим карточку, на которую смотрели, а не точки прокрутки — был у 69-й игры, оказывался
  // у 99-й. Карточка — первая, у которой из-под липкой полосы видно хотя бы половину
  const watched = useRef(null);
  const holdPlace = () => {
    const top = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    watched.current = window.scrollY > 0 ? [...(el?.querySelectorAll('.game-card') || [])].find((c) => { const r = c.getBoundingClientRect(); return r.top + r.height / 2 > top; }) : null;
  };
  const setSize = (v) => { holdPlace(); setSizeNow(v); save('rpg_libsize', v); };
  const [titles, setTitlesNow] = useState(() => read('rpg_libtitles', ['1'], '') === '1');
  const setTitles = (on) => { holdPlace(); setTitlesNow(on); save('rpg_libtitles', on ? '1' : ''); };
  const [groupPick, setGroupNow] = useState(() => read('rpg_libgroup', GROUPS, 'none'));
  const setGroup = (v) => { setGroupNow(v); save('rpg_libgroup', v); };
  const group = locked ? 'none' : groupPick;
  // Свёрнутые группы — у каждого способа свои
  const [shutAll, setShutAll] = useState(readShut);
  const shut = Array.isArray(shutAll[group]) ? shutAll[group] : NO_SHUT;
  const toggleShut = (key) => {
    const next = { ...shutAll, [group]: shut.includes(key) ? shut.filter((x) => x !== key) : [...shut, key] };
    setShutAll(next);
    save('rpg_libshut', JSON.stringify(next));
  };
  const auto = autoOf(total);
  const shown = view === 'grid' && size === 'auto' && auto.view ? auto.view : view;
  // Карточка во всю ширину телефона — одна колонка в library.css (.roomy, .size-l, «Описание»)
  const phone = useMedia(`(max-width: ${PHONE}px)`);
  const roomy = size === 'auto' && total <= 12;
  const big = phone && (shown === 'feat' || (shown === 'grid' && (roomy || size === 'l')));
  // «Средне» на телефоне — те же колонки, что «Авто», пока игр больше двенадцати: кнопка ничего не меняла
  const sizes = phone && total > 12 ? SIZES.filter((k) => k !== 'm') : SIZES;
  const setView = (v) => {
    holdPlace();
    setViewNow(v);
    save('rpg_libview', v);
    // Просит сетку там, где «Авто» показывает крупно: значит, хочет именно сетку
    if (v === 'grid' && size === 'auto' && auto.view) setSize('l');
  };
  useLayoutEffect(() => {
    if (!el) return undefined;
    const measure = () => fit(el, total, size);
    measure();
    window.addEventListener('resize', measure);
    document.fonts?.ready.then(measure);
    // Над сеткой меняется высота: раскрыли фильтры, чипы перенеслись, сменился язык, открылась строка поиска в шапке (она липкая и выше сетки)
    const above = new ResizeObserver(measure);
    for (const node of document.querySelectorAll('header, .library-bar, .lib-words-host')) above.observe(node);
    return () => { window.removeEventListener('resize', measure); above.disconnect(); };
  }, [el, total, size, shown, group]);
  // После размеров плиток (эффект выше): карточка — тот же узел в любом виде. Без фокуса: на ней появилась бы золотая рамка
  useLayoutEffect(() => {
    watched.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
    watched.current = null;
  }, [shown, size, titles]);
  const className = `library look-${shown} size-${size}${roomy ? ' roomy' : ''}${titles && shown === 'wall' ? ' wall-titles' : ''}`;
  return { setEl, view, size: sizes.includes(size) ? size : 'auto', sizes, big, shown, titles, setView, setSize, setTitles, className, groupPick, setGroup, group, shut, toggleShut };
}
