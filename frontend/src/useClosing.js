import { useCallback, useEffect, useRef, useState } from 'react';
import { cssMs, reducedMotion } from './motion';

// Закрыть окно не мгновенно, а коротким исчезновением — как окно игры. close() ставит closing
// (у окна — класс .closing, windows.css) и зовёт onClose, когда исчезновение доиграло.
// Уход всегда быстрее входа, поэтому его длительность — свой токен: окно --t-win-out, список и меню --t-pop-out, лист --t-sheet-out
const OUT = { win: '--t-win-out', pop: '--t-pop-out', sheet: '--t-sheet-out' };

// kind — 'win' | 'pop' | 'sheet' или функция, которая выбирает вид в момент закрытия (панель тегов: на телефоне лист, на компьютере список)
export const leaveMs = (kind = 'win') => {
  if (reducedMotion()) return 0;
  return cssMs(OUT[typeof kind === 'function' ? kind() : kind] || OUT.win);
};

// closeWith(...args) — то же, но onClose получит args: окну подтверждения нужен ответ («да», «нет»). close не берёт аргументов:
// его ставят в onClick, и событие не должно попасть в onClose
export function useClosing(onClose, kind = 'win') {
  const [closing, setClosing] = useState(false);
  const timer = useRef(null);
  const onCloseRef = useRef(onClose);
  const kindRef = useRef(kind);
  useEffect(() => { onCloseRef.current = onClose; kindRef.current = kind; });
  useEffect(() => () => clearTimeout(timer.current), []);
  const closeWith = useCallback((...args) => {
    if (timer.current) return;
    setClosing(true);
    // timer сбрасываем после срабатывания: окно, которое осталось в разметке, должно закрываться снова
    timer.current = setTimeout(() => { timer.current = null; onCloseRef.current(...args); }, leaveMs(kindRef.current));
  }, []);
  const close = useCallback(() => closeWith(), [closeWith]);
  return [closing, close, closeWith];
}

// Список или меню, которое рисуется по флагу open: React убирает его сразу, а уходить оно должно доигрывать. Пока идёт уход,
// show остаётся true, а leaving — true (класс .leaving: быстрое исчезновение, нажатия сквозь него не ловятся)
export function usePresence(open, kind = 'pop') {
  const [kept, setKept] = useState(open);
  const kindRef = useRef(kind);
  useEffect(() => { kindRef.current = kind; });
  // Открыли — держим в разметке; убрать — по таймеру после ухода (setState в таймере, а не в самом эффекте)
  if (open && !kept) setKept(true);
  useEffect(() => {
    if (open) return undefined;
    const timer = setTimeout(() => setKept(false), leaveMs(kindRef.current));
    return () => clearTimeout(timer);
  }, [open]);
  // «Меньше движения»: уходить нечему — пропадает сразу
  const leaving = !open && kept && !reducedMotion();
  return [open || leaving, leaving];
}
