import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMedia } from './useMedia';

// Где на экране панель «Играть вместе» (GameFrame, TogetherPanel). Телефон стоя — 'bottom': шторка снизу, картинка игры поднимается над
// ней. Телефон лёжа — 'right': полоса справа во всю высоту, как у «Подсказок». Компьютер и планшет лёжа — '': окно под ⚙, игру не
// двигаем. Панель рисует рамка, а место ей даёт игра: по rpg:tg-panel с place она кладёт панель в своё место П (rpg-fixes, setupTogether)
// и сама закрывает то, что там стояло. Умеет ли страница игры это, она говорит первой (rpg:place, как только её код запустился): ждать
// ответа не нужно, и панель сразу встаёт куда надо. Не сказала до конца загрузки (старая страница) — окно под ⚙.
// Полоса — до 499 px высоты: ниже 500 место П шириной 320 (PANEL_W_LOW), и столько же в together.css (.strip)
const SHEET = '(orientation: portrait)';
const STRIP = '(orientation: landscape) and (max-height: 499px)';
const LATE = 600; // мс

// run — номер запуска игры, loaded — страница этого запуска загрузилась; open — панель открыта и место ей нужно (под меню ⚙ она спрятана,
// но место держит: иначе картинка прыгала бы вниз и обратно); shown — видна: тогда Escape игра отдаёт ей.
// → { dock, tall }: tall — сколько игра уже отдала под шторку. Ниже она не становится, пока открыта: кнопки под пальцем не ездят
export function useTogetherDock({ frameRef, panelRef, origin, run, loaded, open, shown }) {
  const sheet = useMedia(SHEET);
  const strip = useMedia(STRIP);
  // n растёт с каждой страницей игры: перезагрузилась сама — место просим заново
  const [able, setAble] = useState({ run: -1, n: 0 });
  const [tall, setTall] = useState(0);
  const [h, setH] = useState(0);
  const runRef = useRef(run);
  useEffect(() => { runRef.current = run; }, [run]);
  useEffect(() => {
    const onMessage = (e) => {
      if (e.origin !== origin || e.source !== frameRef.current?.contentWindow) return;
      if (e.data?.type === 'rpg:place') setAble((a) => ({ run: runRef.current, n: a.n + 1 }));
      if (e.data?.type === 'rpg:panel') setTall(e.data.open && e.data.own ? Math.max(0, Math.min(4000, Number(e.data.bottom) || 0)) : 0);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [frameRef, origin]);
  const alive = able.run === run;
  const dock = !alive && loaded ? '' : sheet ? 'bottom' : strip ? 'right' : '';

  // Высота шторки в точках игры: сколько её лежит на рамке. Низ экрана ниже рамки на полосу «домой» (frame.css) — игре она не нужна
  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!open || dock !== 'bottom' || !el) return undefined;
    // Первое открытие: пока нет кода и людей (aria-busy), шторка растёт в три приёма, и картинка уменьшалась бы вслед за ней. Ждём
    // последнего, но не дольше LATE: сервер молчит — отдаём место под то, что есть
    let late = false;
    const measure = () => {
      const f = frameRef.current;
      if (!f || (!late && el.getAttribute('aria-busy') === 'true')) return;
      const home = f.parentElement.getBoundingClientRect().bottom - f.getBoundingClientRect().bottom;
      setH(Math.round(el.getBoundingClientRect().height - home));
    };
    measure();
    const size = new ResizeObserver(measure);
    size.observe(el);
    const busy = new MutationObserver(measure);
    busy.observe(el, { attributeFilter: ['aria-busy'] });
    const timer = setTimeout(() => { late = true; measure(); }, LATE);
    return () => { size.disconnect(); busy.disconnect(); clearTimeout(timer); setH(0); };
  }, [open, dock, panelRef, frameRef]);

  const ask = open && !(dock === 'bottom' && !h) ? dock : '';
  useEffect(() => {
    if (alive || loaded) frameRef.current?.contentWindow?.postMessage({ type: 'rpg:tg-panel', on: shown, place: ask, h }, origin);
  }, [shown, ask, h, able, alive, loaded, frameRef, origin]);
  return { dock, tall };
}
