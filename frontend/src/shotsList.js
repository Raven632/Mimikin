import { useEffect, useState } from 'react';
import { useGameClosed } from './resumePoint';

// Моменты, перемотка, кадры и сейвы игры (api/src/routes/marks.js, /api/saves/history) — для вкладки «Моменты» (ShotsPanel),
// строки «Продолжить» (ContinueFrom), «Пути» и числа на вкладке: один запрос на всех. Ответ — тут же; перечитать — reload().
// refresh сменился (открыли вкладку) — спросить заново: после игры там новые точки. Из игры вернулись — тоже.
// limit и shotsLimit — сколько своих моментов и кадров можно (заголовки X-Marks-Limit, X-Shots-Limit); сервер их не прислал
// (старый) — прежние 200 и 300. lang — для подписей сейвов (имя героя, как в «Кто есть кто»).
// hold — ворота окна (flyGate.js): ответ ждёт посадки окна с карточки, чтобы не перерисовывать его посреди полёта; без ворот — сразу
const LIMIT = 200;
const SHOTS_LIMIT = 300;
const EMPTY = { id: null, items: null, slots: [], limit: LIMIT, shotsLimit: SHOTS_LIMIT, failed: false };

const ok = (r) => (r.ok ? r : Promise.reject(new Error(String(r.status))));

export function useShots(gameId, refresh, hold, lang = '') {
  const run = hold || ((fn) => fn());
  const [state, setState] = useState(EMPTY);
  const [turn, setTurn] = useState(0);
  // Повтор при сбое — один на игру: окно может перейти на другую (серия), у неё свой первый запрос
  const [again, setRetry] = useState({ id: gameId, n: 0 });
  const retry = again.id === gameId ? again.n : 0;
  const closed = useGameClosed();
  useEffect(() => {
    let alive = true;
    let timer = 0;
    const marks = fetch(`/api/marks/${encodeURIComponent(gameId)}`).then(ok).then(async (r) => ({
      items: await r.json(),
      limit: Number(r.headers.get('X-Marks-Limit')) || LIMIT,
      shotsLimit: Number(r.headers.get('X-Shots-Limit')) || SHOTS_LIMIT,
    })).catch(() => null);
    const saves = fetch(`/api/saves/history/${encodeURIComponent(gameId)}${lang ? `?lang=${encodeURIComponent(lang)}` : ''}`).then(ok).then((r) => r.json()).catch(() => null);
    Promise.all([marks, saves]).then(([m, h]) => {
      if (!alive) return;
      run(() => setState((s) => {
        // Не ответил один из двух (429, сеть моргнула) — это не «пусто»: что уже прочитано, не затираем
        const prev = s.id === gameId ? s : EMPTY;
        return {
          id: gameId,
          items: m ? (Array.isArray(m.items) ? m.items : []) : prev.items ?? [],
          slots: h ? (h.slots || []).filter((x) => x.current).sort((a, b) => b.current.at - a.current.at) : prev.slots,
          limit: m ? m.limit : prev.limit,
          shotsLimit: m ? m.shotsLimit : prev.shotsLimit,
          failed: !m || !h,
        };
      }));
      // Один из ответов не пришёл — спросить ещё раз чуть позже (один раз): строка «Продолжить» не должна пропасть из-за одного сбоя
      if ((!m || !h) && retry === 0) timer = setTimeout(() => setRetry({ id: gameId, n: 1 }), 1500);
    });
    return () => { alive = false; clearTimeout(timer); };
  }, [gameId, turn, refresh, closed, retry, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = state.id === gameId ? state : null;
  return {
    items: cur ? cur.items : null,
    slots: cur ? cur.slots : [],
    limit: cur ? cur.limit : LIMIT,
    shotsLimit: cur ? cur.shotsLimit : SHOTS_LIMIT,
    failed: !!cur && cur.failed,
    reload: () => setTurn((n) => n + 1),
  };
}
