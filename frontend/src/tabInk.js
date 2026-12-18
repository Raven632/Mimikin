import { useLayoutEffect, useRef } from 'react';
import { cssMs, reducedMotion } from './motion';

// Одна золотая черта на ряд вкладок: переезжает под новую вкладку, а не перескакивает (motion.css, .tabs-ink). Ряд — position: relative,
// последний его потомок — <span className="tabs-ink" />. Выбранная вкладка — первое совпадение sel. Отступы черты от краёв вкладки
// и её высоту ряд задаёт сам в CSS (--ink-inset). Первая постановка и подгонка под размер окна — без движения: ездит только смена вкладки
export function useTabInk(barRef, key, sel = '[aria-selected="true"]') {
  const placed = useRef(false);
  useLayoutEffect(() => {
    const bar = barRef.current;
    const ink = bar?.querySelector(':scope > .tabs-ink');
    if (!bar || !ink) return undefined;
    const put = (move) => {
      const tab = bar.querySelector(sel);
      if (!tab) { ink.style.opacity = '0'; return; }
      ink.style.opacity = '';
      const inset = parseFloat(getComputedStyle(ink).getPropertyValue('--ink-inset')) || 0;
      ink.classList.toggle('still', !(move && placed.current));
      // Без перерасчёта класс still и новое положение попали бы в один кадр — и «ехать» было бы нечему
      void ink.offsetWidth;
      ink.style.transform = `translateX(${tab.offsetLeft + inset}px) scaleX(${Math.max(1, tab.offsetWidth - 2 * inset)})`;
      placed.current = true;
    };
    put(true);
    // Первый вызов наблюдателя приходит сразу после observe: без пропуска он снимал бы переезд, едва начавшийся
    let first = true;
    const watch = new ResizeObserver(() => { if (first) { first = false; return; } put(false); });
    watch.observe(bar);
    // Вкладка вставилась перед выбранной (приходит «Кто есть кто»), а ширина ряда не изменилась: ResizeObserver молчит, сдвиг видит только состав ряда
    const kids = new MutationObserver(() => put(false));
    kids.observe(bar, { childList: true });
    return () => { watch.disconnect(); kids.disconnect(); };
  }, [barRef, key, sel]);
}

// Новое содержимое страницы или вкладки коротко проявляется (прозрачность, без выезда). Первый показ — без неё: ничего не сменилось
export function useFadeOnChange(ref, key, ms = '--t-fast') {
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    if (!ref.current || reducedMotion()) return;
    ref.current.animate([{ opacity: 0 }, { opacity: 1 }], { duration: cssMs(ms), easing: 'linear' });
  }, [ref, key, ms]);
}
