import { useCallback, useState } from 'react';
import { TAG_CAT_IDS } from './pictureTagCats';

// Теги по разделам («Сцены», «Персонажи», «Внешность»…) — общее для всех списков тегов: «Все теги» в Рекомендациях, «Теги» в Галерее
// и «Жанр» в библиотеке. Тегов сотни, одним списком в них не найти нужное: раздел закрыт,
// пока его не открыли, а в шапке видно, сколько в нём тегов и сколько из них выбрано. Список строит groupEntries, каждый список рисует
// строки по-своему (у всех они разные), а шапку раздела — TagGroupHead: вид у всех один.
// Раздел у тега приходит с сервера (cat; api: /api/tag-cats) или из pictureTagCats.js; неизвестный — «Прочее».

// Меньше стольких тегов — разделы только мешают: список короткий, его видно целиком
export const GROUPS_MIN = 15;

const KEY = 'mimikin.tagcats.';
const read = (key) => {
  try { const v = JSON.parse(sessionStorage.getItem(KEY + key)); return new Set(Array.isArray(v) ? v : []); } catch { return new Set(); }
};

// Какие разделы открыты в этом списке. Помним на время вкладки (sessionStorage): закрыли окно с тегами и открыли снова — на том же месте.
// Открытыми могут быть несколько сразу
export const useOpenCats = (key) => {
  const [open, setOpen] = useState(() => read(key));
  const toggle = useCallback((cat) => setOpen((prev) => {
    const next = new Set(prev);
    if (!next.delete(cat)) next.add(cat);
    try { sessionStorage.setItem(KEY + key, JSON.stringify([...next])); } catch { /* память вкладки закрыта — разделы просто не запомнятся */ }
    return next;
  }), [key]);
  return [open, toggle];
};

// Список → записи для показа: { head: { cat, n, chosen, open } } — шапка раздела, { item, cat, quiet } — строка.
// pinned(item) — строки, которые остаются сверху вне разделов («Ваши», выбранные теги); в числах раздела они учтены.
// chosen(item) — что считать выбранным для золотого числа в шапке раздела (по умолчанию то же, что pinned).
// С поиском (query) или когда тегов мало — один плоский список; при поиске у строки тихо подписан её раздел (quiet)
export const groupEntries = (items, { catOf, open, pinned = () => false, chosen = pinned, query = '', ids = TAG_CAT_IDS, min = GROUPS_MIN }) => {
  const cat = (x) => { const c = catOf(x); return ids.includes(c) ? c : 'other'; };
  if (query || items.length < min) return items.map((item) => ({ item, cat: cat(item), quiet: !!query }));
  const out = items.filter(pinned).map((item) => ({ item, cat: cat(item), quiet: false }));
  for (const id of ids) {
    const own = items.filter((x) => cat(x) === id);
    if (!own.length) continue;
    const isOpen = open.has(id);
    out.push({ head: { cat: id, n: own.length, chosen: own.filter(chosen).length, open: isOpen } });
    if (isOpen) for (const item of own) if (!pinned(item)) out.push({ item, cat: id, quiet: false });
  }
  return out;
};
