import { useLayoutEffect, useRef } from 'react';
import { cssMs, reducedMotion } from './motion';

// Плавная смена высоты там, где CSS её не анимирует: текст с обрезкой по строкам (line-clamp) разворачивается «Читать полностью»
// сразу на всю высоту. Следим за флагом open: поменялся — берём высоту до и после и ведём элемент между ними (WAAPI, обрезка на
// время хода). getEl — функция, потому что элемент бывает внутри чужой разметки. Сокращение движения — без хода
export function useHeightTween(getEl, open) {
  const last = useRef({ open, h: null });
  useLayoutEffect(() => {
    const el = getEl();
    if (!el) return;
    const now = el.offsetHeight;
    const was = last.current;
    last.current = { open, h: now };
    if (was.open === open || was.h == null || was.h === now || reducedMotion()) return;
    const prev = el.style.overflow;
    el.style.overflow = 'hidden';
    const run = el.animate([{ height: `${was.h}px` }, { height: `${now}px` }], { duration: cssMs('--t-reveal'), easing: 'cubic-bezier(.2, 0, 0, 1)' });
    const done = () => { el.style.overflow = prev; };
    run.onfinish = done;
    run.oncancel = done;
  });
}
