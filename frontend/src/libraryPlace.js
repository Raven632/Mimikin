import { useEffect, useLayoutEffect, useRef } from 'react';

// Место в списке Библиотеки. Ушёл на Главную или в «Найти», iPhone выгрузил страницу — вернулся туда же, а не к первой игре. key —
// всё, от чего зависит состав и порядок списка: у каждого набора место своё, и разовый заход («Все» с Главной) прежнее не затирает.
// Набор сменился прямо в списке (поиск, статус, порядок) — начало: нужное теперь первым, а было бы спрятано над экраном.
// on — список на экране; page, setPage — сколько страниц уже нарисовано: без них до места не хватило бы высоты. own — это свой список, а не
// разовый заход: перезагрузку переживает только место в своём, заход после неё всё равно кончился
const KEPT = 'rpg_libplace';
const load = () => {
  try {
    const { key, y, page } = JSON.parse(sessionStorage.getItem(KEPT));
    return new Map([[key, { key, y, page }]]);
  } catch { return new Map(); }
};

export function useLibraryPlace({ on, key, own, page, setPage }) {
  const places = useRef(null);
  const here = useRef(null);   // { key, own, page, y } — что на экране; null — списка нет
  const back = useRef(null);   // куда встать, когда нарисуются нужные страницы

  useLayoutEffect(() => {
    places.current ||= load();
    const was = here.current;
    const same = on && was?.key === key;
    if (was && !same) keep(places.current, was);
    here.current = on ? { key, own, page, y: same ? was.y : 0 } : null;
    if (!on) return;
    if (!same) back.current = (!was && places.current.get(key)) || { y: 0, page: 1 };
    const to = back.current;
    if (!to) return;
    if (page < to.page) { setPage(to.page); return; }
    back.current = null;
    const put = () => { if (here.current?.key === key) window.scrollTo({ top: to.y, behavior: 'instant' }); };
    put();
    // Значки ряда встают в него вторым заходом, и список под ним сдвигается: тем же кадром ставим место ещё раз. После перезагрузки то же
    // делает шрифт — с запасным названия длиннее. Шрифт шёл дольше секунды — человек уже листает, не дёргаем
    const from = performance.now();
    requestAnimationFrame(put);
    if (to.y > 0) document.fonts?.ready.then(() => { if (performance.now() - from < 1000) put(); });
  }, [on, key, own, page, setPage]);

  useEffect(() => {
    // Место берём из прокрутки, а не в миг ухода: «Назад» браузера к этому времени может уже сдвинуть страницу
    const onScroll = () => { if (here.current) here.current.y = window.scrollY; };
    // Свернули или закрыли: iPhone выгружает страницу без предупреждения
    const onHide = () => { if (document.hidden && here.current) keep(places.current, here.current); };
    const onLeave = () => { if (here.current) keep(places.current, here.current); };
    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onLeave);
    // Вышел один человек, входит другой (me.js, forgetPreferences): страница сейчас перезагрузится, и pagehide записал бы место и слова прежнего снова
    const onForget = () => { places.current = null; here.current = null; };
    window.addEventListener('rpg-forget', onForget);
    return () => { window.removeEventListener('scroll', onScroll); document.removeEventListener('visibilitychange', onHide); window.removeEventListener('pagehide', onLeave); window.removeEventListener('rpg-forget', onForget); };
  }, []);

  // Место ставим сами, без браузера: на «Назад» из «Найти» он ставил своё, случайное. Обычным эффектом: «Найти» при уходе возвращает 'auto'
  useEffect(() => { if (on && 'scrollRestoration' in window.history) window.history.scrollRestoration = 'manual'; }, [on]);
}

function keep(places, at) {
  places.set(at.key, at);
  if (!at.own) return;
  try { sessionStorage.setItem(KEPT, JSON.stringify(at)); } catch { /* без хранилища место живёт до перезагрузки */ }
}
