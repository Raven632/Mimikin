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
    let at = '';
    const put = (move) => {
      const tab = bar.querySelector(sel);
      if (!tab) { ink.style.opacity = '0'; at = ''; return; }
      const inset = parseFloat(getComputedStyle(ink).getPropertyValue('--ink-inset')) || 0;
      const to = `translateX(${tab.offsetLeft + inset}px) scaleX(${Math.max(1, tab.offsetWidth - 2 * inset)})`;
      // Вкладка стоит, где стояла, — черту не трогаем: первый вызов наблюдателя приходит сразу после observe и снял бы переезд, едва
      // начавшийся. Пропускать его не глядя нельзя: бывает, что шрифт пришёл как раз перед ним, и черта оставалась шире слова
      if (to === at) return;
      at = to;
      ink.style.opacity = '';
      ink.classList.toggle('still', !(move && placed.current));
      // Без перерасчёта класс still и новое положение попали бы в один кадр — и «ехать» было бы нечему
      void ink.offsetWidth;
      ink.style.transform = to;
      placed.current = true;
    };
    put(true);
    const again = () => put(false);
    const watch = new ResizeObserver(again);
    watch.observe(bar);
    // Вкладка вставилась перед выбранной (приходит «Кто есть кто»), а ширина ряда не изменилась: ResizeObserver молчит, сдвиг видит только состав ряда
    const kids = new MutationObserver(again);
    kids.observe(bar, { childList: true });
    // И поздний шрифт меняет ширину слов, а не ряда, который растянут на всю строку
    let alive = true;
    document.fonts?.ready.then(() => { if (alive) again(); });
    return () => { alive = false; watch.disconnect(); kids.disconnect(); };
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
