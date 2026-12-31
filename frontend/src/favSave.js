import { errorText, httpError } from './apiError.js';
import { showToastNow } from './components/toastStore.js';

// Сервер принимает сердечко мгновенно; не ответил за столько мс — связи нет. Без срока зависший запрос держал кнопку до перезагрузки
export const FAV_MS = 8000;

// Сердечки в пути: «игра\nфайл». Второе нажатие того же (P, P) ждёт ответа — иначе оба прочли бы старое состояние и поставили бы дважды;
// сердечко другой картинки не ждёт никого
const going = new Set();

// Сердечко открытого кадра (GameGallery, «Избранное», «Дальше похожие», плеер сцены): on — поставить, иначе снять. item — { game, file,
// kind, frames?, fps? }. Ответ — { ok, status }; не сохранилось — тост говорит почему, иначе человек гадал бы, отчего сердечко не
// сменилось. quiet — коды ответа, о которых окно скажет само
export async function saveFav(t, on, item, { quiet = [], ms = FAV_MS } = {}) {
  const key = `${item.game}\n${item.file}`;
  if (going.has(key)) return { ok: false, status: 0 };
  going.add(key);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(on ? '/api/favorites' : `/api/favorites?game=${encodeURIComponent(item.game)}&f=${encodeURIComponent(item.file)}`, {
      ...(on ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(item) } : { method: 'DELETE' }),
      signal: ctl.signal,
    }).catch(() => null);
    if (!r?.ok && !quiet.includes(r?.status)) showToastNow(errorText(t, r ? httpError(r, await r.json().catch(() => null)) : null), 'error');
    return { ok: !!r?.ok, status: r?.status || 0 };
  } finally { // при любом исходе: оставшийся ключ глушил бы это сердечко до перезагрузки
    clearTimeout(timer);
    going.delete(key);
  }
}
