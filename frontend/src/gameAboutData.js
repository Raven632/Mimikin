import { useEffect, useState } from 'react';
import { httpError } from './apiError';

// «О чём игра» и перевод описания для окна игры (сервер: api/src/services/gameAbout.js). Ответ один на окно: описание читает «Обзор»
// (GameAbout), платную кнопку «Пересказать» — раздел «Описания» в «Подсказках» (AiTools); сделали там — «Обзор» видит сразу, без
// второго запроса. hold — ворота окна игры (createGate): пока окно летит, ответ ждёт посадки.
// → { data, ready, put(новый ответ) }: data — null, пока ответа нет, нет описания или сервер не ответил
export function useAbout(game, lang, hold) {
  const [state, setState] = useState({ key: '', data: null });
  const key = `${game.id}\n${lang}\n${game.description || ''}`;
  useEffect(() => {
    if (!game.description) return undefined;
    let alive = true;
    fetch(`/api/games/${encodeURIComponent(game.id)}/about?lang=${lang}`).then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive) hold(() => setState({ key, data: d || null })); }, () => { if (alive) hold(() => setState({ key, data: null })); });
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data: state.key === key ? state.data : null, ready: state.key === key, put: (d) => setState({ key, data: d }) };
}

// Сделать «О чём игра» (нейросеть) или перевод описания (DeepL) — чем сервер может. → новый ответ /about; отказ — ошибка с кодом
export async function makeAbout(id, lang) {
  const res = await fetch(`/api/games/${encodeURIComponent(id)}/about`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang }) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw httpError(res, d);
  return d;
}

// Чем ответить на отказ: нечем делать, кончился запас, служба молчит
export const aboutErrors = (A) => ({ byStatus: { 409: A.no_engine, 429: A.quota, 502: A.failed } });
