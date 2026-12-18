import { useEffect, useRef } from 'react';
import { cssMs } from './motion';
import { dragStarts } from './sheetDrag';

// Панель тегов и лист «Все теги»: до 560 px — лист снизу (уходит как лист), выше — список под кнопкой (уходит как список)
export const panelKind = () => (window.matchMedia?.('(max-width: 560px)').matches ? 'sheet' : 'pop');

// Один жест закрытия для всех листов снизу (теги, «Фильтры», «Все теги», «Где найти», меню «⋯» окна игры): потянули за ручку
// (.sheet-handle), за шапку (data-sheet-grip) или за любое место листа (см. touchstart ниже) вниз — лист идёт за пальцем; отпустили дальше 80 px или резким броском — закрывается
// (close вызовет обычное закрытие листа: уход, слой, «назад»), иначе возвращается на место.
// on — лист сейчас в разметке: ref до первого показа пуст, слушатели ставим, когда он появился
const FAR = 80;
const FLICK = 0.5; // px/мс
const TOUCH_SLOP = 8; // px: меньше — это нажатие, а не жест
// Между пальцем и окном есть полоса, листаемая вбок (лента кадров, ряд картинок): её жест главнее
const scrollsSideways = (node, root) => {
  for (let n = node; n && n.nodeType === 1; n = n.parentNode) {
    if (n.scrollWidth > n.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(n).overflowX)) return true;
    if (n === root) break;
  }
  return false;
};
// zone — для окна во весь экран (окно игры на телефоне): без ручки; тянут только за обложку и шапку (селектор zone) и только при
// прокрутке до верха. Окно уходит вниз и закрывается; если закрытие отклонили («Сохранить изменения?»), возвращается на место
export function useSheetSwipe(ref, close, on = true, zone = '') {
  const closeRef = useRef(close);
  useEffect(() => { closeRef.current = close; });
  useEffect(() => {
    const el = ref.current;
    if (!el || !on) return undefined;
    let s = null;
    const down = (e) => {
      const grip = e.target.closest?.('[data-sheet-grip]');
      // На компьютере ручка скрыта (display: none) — тогда и жеста нет
      // Кнопка в шапке (крестик) — не захват: иначе её нажатие уйдёт шапке
      // Мышью лист не тянут: жест только для пальца и пера
      if (e.pointerType === 'mouse' || !grip || !el.contains(grip) || e.target.closest('button, a, input, select, textarea') || (e.pointerType === 'mouse' && e.button !== 0) || getComputedStyle(grip).display === 'none') return;
      s = { id: e.pointerId, y: e.clientY, at: performance.now(), dy: 0 };
      grip.setPointerCapture?.(e.pointerId);
    };
    const move = (e) => {
      if (!s || e.pointerId !== s.id) return;
      s.dy = Math.max(0, e.clientY - s.y);
      el.style.transition = 'none';
      el.style.transform = `translateY(${s.dy}px)`;
    };
    // Отпустили: дальше FAR или резкий бросок — закрыть, иначе вернуть на место
    const release = (dy, at, cancelled) => {
      const speed = dy / Math.max(1, performance.now() - at);
      if (!cancelled && zone && (dy > FAR || (dy > 24 && speed > FLICK))) {
        const ms = cssMs('--t-sheet-out');
        el.style.transition = `transform ${ms}ms var(--ease-in)`;
        el.style.transform = 'translateY(100%)';
        // Окно остаётся внизу за экраном: закрытие запускает свой уход, и сброс на месте мигнул бы им. Вернуть его надо, только
        // если закрытие отклонили («Сохранить изменения?») — об этом сообщит keep, уже с плавным возвратом
        setTimeout(() => {
          closeRef.current(() => {
            el.style.transition = 'transform var(--t-fast) var(--ease-out)';
            el.style.transform = '';
            setTimeout(() => { el.style.transition = ''; }, cssMs('--t-fast') + 30);
          });
        }, ms);
        return;
      }
      if (!cancelled && (dy > FAR || (dy > 24 && speed > FLICK))) {
        // Уход начинается оттуда, где отпустили (--sheet-drag в motion.css); класс ставим сразу, чтобы лист не мигнул на месте
        el.style.setProperty('--sheet-drag', `${dy}px`);
        el.classList.add('closing');
        el.style.transition = '';
        el.style.transform = '';
        closeRef.current();
      } else if (dy > 0) {
        el.style.transition = 'transform var(--t-fast) var(--ease-out)';
        el.style.transform = '';
        setTimeout(() => { el.style.transition = ''; }, cssMs('--t-fast') + 30);
      }
    };
    const up = (e) => {
      if (!s || e.pointerId !== s.id) return;
      const { dy, at } = s;
      s = null;
      release(dy, at, e.type === 'pointercancel');
    };
    // Лист тянется и за любое место, не только за ручку: палец пошёл вниз, а прокручиваемое под ним уже в самом верху (scrollTop 0) —
    // лист идёт за пальцем, как листы iOS. Иначе (список прокручен, палец вбок или вверх) — обычная прокрутка, а касание по пункту
    // остаётся нажатием: лист трогаем только после порога TOUCH_SLOP. Ручку и шапку ведёт pointer-жест выше; мышью — никак
    let t = null;
    const onSheet = () => { if (zone) return !!window.matchMedia?.('(max-width: 700px) and (pointer: coarse)').matches; const h = el.querySelector(':scope > .sheet-handle'); return !!h && getComputedStyle(h).display !== 'none'; };
    // Прокручен ли вниз кто-то между пальцем и листом: его прокрутка главнее жеста
    const scrolledBelow = (node) => {
      // Окно целиком: шапка с кнопками — не внутри прокручиваемой части, поэтому смотрим её отдельно
      if (zone && el.querySelector('.modal-header')?.scrollTop > 0) return true;
      for (let n = node; n && n.nodeType === 1; n = n.parentNode) {
        if (n.scrollTop > 0) return true;
        if (n === el) break;
      }
      return false;
    };
    // В поле текста слегка потянуть вниз — это выделение или прокрутка поля («Найти жанр…»), лист не тянем
    const tstart = (e) => {
      if (e.touches.length !== 1 || !onSheet() || (zone && !e.target.closest?.(zone)) || e.target.closest?.('[data-sheet-grip], .sheet-handle, input[type="range"], input:not([type]), input[type="text"], input[type="search"], input[type="number"], input[type="email"], input[type="url"], input[type="tel"], input[type="password"], textarea, select, [contenteditable=""], [contenteditable="true"]') || scrolledBelow(e.target) || (zone && scrollsSideways(e.target, el))) { t = null; return; }
      t = { x: e.touches[0].clientX, y: e.touches[0].clientY, at: performance.now(), drag: false, dy: 0 };
    };
    const tmove = (e) => {
      if (!t) return;
      const dx = e.touches[0].clientX - t.x;
      const dy = e.touches[0].clientY - t.y;
      if (!t.drag) {
        if (Math.abs(dx) < TOUCH_SLOP && Math.abs(dy) < TOUCH_SLOP) return;
        // Вбок или вверх — не наш жест: до конца касания не вмешиваемся (лента чипов листается, список едет вверх)
        if (!dragStarts(dx, dy, !!zone)) { t = null; return; }
        t.drag = true;
        t.y = e.touches[0].clientY;
        t.at = performance.now();
      }
      // Браузер не должен ещё и прокручивать страницу под листом
      if (e.cancelable) e.preventDefault();
      t.dy = Math.max(0, e.touches[0].clientY - t.y);
      el.style.transition = 'none';
      el.style.transform = `translateY(${t.dy}px)`;
    };
    const tend = (e) => {
      if (!t) return;
      const { dy, at, drag } = t;
      t = null;
      if (drag) release(dy, at, e.type === 'touchcancel');
    };
    el.addEventListener('touchstart', tstart, { passive: true });
    el.addEventListener('touchmove', tmove, { passive: false });
    el.addEventListener('touchend', tend);
    el.addEventListener('touchcancel', tend);
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('touchstart', tstart);
      el.removeEventListener('touchmove', tmove);
      el.removeEventListener('touchend', tend);
      el.removeEventListener('touchcancel', tend);
    };
  }, [ref, on, zone]);
}
