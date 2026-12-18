// Лента «По вкусу» (PictureFeed.jsx): запоминание переключателя на этом устройстве и чистые помощники
const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* без хранилища переключатель живёт до перезагрузки */ } };
export const readTaste = () => read('rpg_feed_taste') === '1';
export const writeTaste = (on) => write('rpg_feed_taste', on ? '1' : '0');
// Разбор кадров выключен (ответ сервера): помним с прошлого раза, чтобы «По вкусу» не мигало в первом кадре шапки
export const readOff = () => read('rpg_feed_off') === '1';
export const writeOff = (on) => write('rpg_feed_off', on ? '1' : '0');

// Игры прошлых кругов — чтобы «Ещё круг» принёс другие: уникальные, по порядку, последние 60 (как на сервере)
export const SEEN_MAX = 60;
export const seenOf = (rounds) => {
  const out = [];
  for (const round of rounds || []) for (const g of round) if (!out.includes(g.id)) out.push(g.id);
  return out.slice(-SEEN_MAX);
};

// Адрес ленты: tagQuery — уже собранный «&tag=…&no=…» панели «Теги» (или пусто)
export const feedUrl = ({ tagQuery = '', taste = false, seen = [] } = {}) => {
  const parts = [];
  if (taste) parts.push('taste=1');
  if (taste && seen.length) parts.push(`seen=${seen.slice(-SEEN_MAX).map(encodeURIComponent).join(',')}`);
  const tags = tagQuery.replace(/^[?&]/, '');
  if (tags) parts.push(tags);
  return `/api/pictures/feed${parts.length ? `?${parts.join('&')}` : ''}`;
};

// Какой вид отметки в «почему» назвать: тот, которого среди кадров больше; при равенстве — сердечко, потом «Похожие», потом просмотр
const ORDER = ['heart', 'similar', 'look'];
export const whyKind = (why) => {
  const n = { heart: 0, similar: 0, look: 0 };
  for (const w of why || []) if (w.kind in n) n[w.kind]++;
  return ORDER.reduce((best, k) => (n[k] > n[best] ? k : best), 'heart');
};

// Сколько отметок из нужных (черта хода «3 из 12»): не больше самого числа
export const progressOf = (marks, need) => ({ n: Math.min(marks || 0, need), of: need, share: need ? Math.min(1, (marks || 0) / need) : 0 });
