// Последние запросы поиска по картинкам («Галерея» → «Поиск»): под пустой строкой — нажал и снова ищется. Только на этом устройстве
// (localStorage), несколько штук: список нужен как напоминание, а не как история
const KEY = 'mimikin_pic_recent';
export const RECENT_MAX = 6;

export const readRecent = () => {
  try {
    const a = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x).slice(0, RECENT_MAX) : [];
  } catch { return []; }
};

const write = (list) => {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* без хранилища список живёт до перезагрузки — не беда */ }
  return list;
};

// Запрос, на который нашлись кадры, — наверх; тот же запрос (без учёта регистра) не двоится
export const pushRecent = (q) => {
  const text = q.trim().replace(/\s+/g, ' ');
  if (text.length < 2) return readRecent();
  const rest = readRecent().filter((x) => x.toLowerCase() !== text.toLowerCase());
  return write([text, ...rest].slice(0, RECENT_MAX));
};

export const clearRecent = () => write([]);
