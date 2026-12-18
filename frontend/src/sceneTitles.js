import { useEffect, useState } from 'react';

// Человеческие названия сцен (сервер: api/src/services/sceneTitles.js): «Лина у колодца» вместо «SelfEvent12» и
// одна строка о сцене. Что уже названо на языке человека — rows: { «ключ альбома\nn»: { t, g, th? } }. Назвать — кнопка
// владельца с ценой (GameGallery); пока идёт проход, спрашиваем раз в 2 с. Оценка (сколько осталось и почём) — только владельцу:
// людям POST закрыт (utils/access.js), кнопки у них нет
const POLL_MS = 2000;
const base = (id) => `/api/gallery/${encodeURIComponent(id)}/titles`;
const getJson = (url) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);

export function useSceneTitles(id, lang, on, owner) {
  const [st, setSt] = useState({ key: '', data: null, est: null });
  const [tick, setTick] = useState(0);
  const key = `${id}\n${lang}`;
  useEffect(() => {
    if (!on) return undefined;
    let alive = true;
    let timer = null;
    const load = async () => {
      const [data, est] = await Promise.all([getJson(`${base(id)}?lang=${lang}`), owner ? getJson(`${base(id)}/estimate?lang=${lang}`) : null]);
      if (!alive) return;
      setSt({ key, data, est });
      if (data?.state === 'running') timer = setTimeout(() => setTick((n) => n + 1), POLL_MS);
    };
    load();
    return () => { alive = false; clearTimeout(timer); };
  }, [key, on, owner, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const data = st.key === key ? st.data : null;
  const est = st.key === key ? st.est : null;
  // Запустить проход; ответ — то же, что GET (state 'running'). Ошибка — { error: причина } для строки под кнопкой
  const start = async () => {
    const res = await fetch(base(id), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang }) }).catch(() => null);
    const d = res ? await res.json().catch(() => null) : null;
    if (!res?.ok) return { error: d?.reason || (res ? 'busy' : 'offline') };
    setSt((cur) => ({ ...cur, key, data: d }));
    setTick((n) => n + 1);
    return d;
  };
  // loaded — ответ пришёл (хоть и пустой): галерея из «Кто есть кто» ждёт его, чтобы открыть плеер уже с названием сцены
  return { rows: data?.rows || null, loaded: st.key === key, running: data?.state === 'running', done: data?.done || 0, total: data?.total || 0, error: data?.error || '', est, start };
}

// Совпадает ли строка списка сцен с поиском: название, строка о сцене, темы и кто говорит. Закрытая «Без спойлеров» плитка не
// находится ничем — иначе по выдаче было бы видно, о чём невиденная сцена
export function sceneMatches(row, q, hidden) {
  if (!q) return true;
  if (hidden) return false;
  const who = row.w !== undefined ? row.w : row.sum?.w;
  return [row.title, row.gist, ...(row.themes || []), ...(who || [])].some((s) => String(s || '').toLowerCase().includes(q));
}
