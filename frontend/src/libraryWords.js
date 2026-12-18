import { useCallback, useEffect, useRef, useState } from 'react';

// «Искать по смыслу» (сервер: api/src/services/librarySearch.js) — запрос к нейросети по тому, что набрано в поиске шапки. Только по
// кнопке, не по буквам: каждый поиск стоит денег, и платит владелец. Найденное заменяет поиск по названию и порядок сортировки;
// фильтры (жанр, язык, статус) работают поверх. Меняется текст в поиске — найденное сбрасывается (App.jsx): оно ответ на тот запрос.
// info — ответ GET: можно ли и почём ({ allowed, reason, usd, peak, owner, capLeft }); null — сервер не ответил или ещё не спросили
export function useLibraryWords({ active, lang }) {
  const [info, setInfo] = useState(null);
  const [asked, setAsked] = useState(false);
  // q — запрос, что сейчас ищется или найден: по нему App понимает, что текст в поиске уже другой
  const [q, setQ] = useState('');
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Ответ, что пришёл после «Сбросить» или следующего поиска, уже никому не нужен
  const run = useRef(0);

  const ask = useCallback(() => fetch(`/api/library-search?lang=${encodeURIComponent(lang)}`)
    .then((r) => (r.ok ? r.json() : null)).catch(() => null).then((d) => { setInfo(d); setAsked(true); }), [lang]);
  useEffect(() => { if (active) ask(); }, [active, ask]);

  // Кнопка видна, когда искать можно, и когда на сегодня кончилось: пусть человек знает, почему не ищет
  const shown = asked && !!info && (info.allowed || info.reason === 'ask-cap' || info.reason === 'ask-limit');

  const clear = useCallback(() => {
    run.current += 1;
    setQ('');
    setRes(null);
    setBusy(false);
    setError('');
  }, []);

  const search = useCallback(async (query) => {
    const text = query.trim();
    if (!text || busy) return;
    const mine = ++run.current;
    setQ(text);
    setRes(null);
    setBusy(true);
    setError('');
    let r;
    let d = null;
    try {
      r = await fetch('/api/library-search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q: text, lang }) });
      d = await r.json().catch(() => null);
    } catch { r = null; }
    if (mine !== run.current) return;
    setBusy(false);
    // n — номер поиска: тот же запрос с тем же числом игр — всё равно новое найденное, страницы с начала (App.jsx, filterKey)
    if (r?.ok && d && Array.isArray(d.items)) setRes({ q: text, ...d, n: mine });
    else setError(d?.reason || 'failed');
    // Цена и остаток на сегодня после поиска другие
    ask();
  }, [busy, lang, ask]);

  return { info, shown, q, res, busy, error, search, clear };
}
