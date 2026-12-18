import { useEffect, useState } from 'react';
import { catsOf } from './pictureTagCats';

// Разделы тегов для списков, у которых теги приходят из своих данных (жанры в библиотеке).
// Один запрос на всё время работы страницы: карта «тег → раздел» маленькая и почти не меняется (api: GET /api/tag-cats)
let cache = null;
let pending = null;

export const useTagCats = (want) => {
  const [map, setMap] = useState(cache);
  useEffect(() => {
    if (!want || cache) return undefined;
    let alive = true;
    pending ||= fetch('/api/tag-cats').then((r) => (r.ok ? r.json() : null)).catch(() => null).then((d) => {
      pending = null;
      if (d?.map) cache = d.map;
      return cache;
    });
    pending.then((m) => { if (alive && m) setMap(m); });
    return () => { alive = false; };
  }, [want]);
  return map;
};

// Раздел тега библиотеки: имя там как в игре («Magical Girl»), в словаре — строчными, с пробелом или подчёркиванием
export const catOfName = (map, name) => {
  const k = String(name).trim().toLowerCase();
  return map[k] || map[k.replace(/ /g, '_')] || 'other';
};

// Теги картинок по разделам (TagGroups.jsx): одна раскладка в Ленте, Поиске и «Сценах» Галереи
export const PIC_CATS = { of: catsOf, key: 'pictures' };
