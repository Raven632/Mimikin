// Какие игры «Найти» человек уже открывал на этом устройстве: тихая отметка «открывал 3.12» на карточке и недавно открытые в
// подсказках поиска. Только localStorage (общий для устройств вариант потребовал бы сервера); старые записи вытесняются
const KEY = 'mimikin.seen';
const MAX = 200;

let cache = null;
const load = () => {
  if (cache) return cache;
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    cache = Array.isArray(list) ? list.filter((x) => x && typeof x.key === 'string' && x.at > 0).slice(0, MAX) : [];
  } catch { cache = []; }
  return cache;
};

// Новейшая в начало; повторное открытие переносит запись вперёд и меняет время
export function markSeen(item, now = Date.now()) {
  if (!item?.key) return;
  // title — исходное название: по нему ищут на сайтах; shown — как показано человеку (перевод), если он есть
  const title = String(item.title || item.titleTr || '').slice(0, 200);
  const shown = item.titleTr && item.titleTr !== title ? String(item.titleTr).slice(0, 200) : '';
  cache = [{ key: item.key, title, ...(shown && { shown }), at: now }, ...load().filter((x) => x.key !== item.key)].slice(0, MAX);
  try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* приватный режим: отметки живут до перезагрузки */ }
}

// Когда открывали (мс) или 0
export const seenAt = (key) => load().find((x) => x.key === key)?.at || 0;

// Последние открытые: { key, title, at }
export const recentSeen = (n = 10) => load().filter((x) => x.title).slice(0, n);

// Для тестов
export const resetSeen = () => { cache = null; };
