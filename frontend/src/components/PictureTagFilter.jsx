import { useEffect, useRef, useState } from 'react';
import { TagPanel, TagPicked } from './PictureTags';
import { PIC_CATS } from '../tagCats';
import { IconTag } from './icons';

// Отбор по тегам для Ленты и Поиска окна «Галерея»: один на обе вкладки (держит LibraryGallery), у «Сцен» свой. sel — { yes, no }:
// теги, которые должны быть на картинке, и которых быть не должно
export const NO_TAGS = { yes: [], no: [] };
// Хвост адреса для сервера: &tag=…&no=…
export const tagQuery = (sel) => `${sel.yes.map((x) => `&tag=${encodeURIComponent(x)}`).join('')}${sel.no.map((x) => `&no=${encodeURIComponent(x)}`).join('')}`;

// Кнопка «Теги», панель и выбранные теги над картинками. Числа для панели — с сервера (/api/pictures/tags), и только пока
// вкладка на виду (live) и панель открыта или что-то выбрано: вкладка, спрятанная в памяти, сервер не гоняет.
// feed — числа по рисункам, которые может показать Лента (у неё не все кадры: только CG с людьми), иначе — по всем, где ищет Поиск.
// → { n, button, panel, picked }: кнопку кладут в шапку, остальное — под неё
export const usePictureTagFilter = (t, sel, setSel, live, { feed = false } = {}) => {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);       // { query, total, tags, hidden } — ответ на отбор query
  const [reload, setReload] = useState(0);
  const btn = useRef(null);
  const query = tagQuery(sel);
  const n = sel.yes.length + sel.no.length;
  useEffect(() => {
    if (!live || !(open || n)) return undefined;
    let alive = true;
    fetch(`/api/pictures/tags?${feed ? 'for=feed' : ''}${query}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => { if (alive) setData({ query, ...d }); }, () => {});
    return () => { alive = false; };
  }, [live, open, n, query, reload, feed]);
  const fresh = data && data.query === query ? data : null;
  const toggle = (own, other) => (tag) => setSel((p) => ({ [own]: p[own].includes(tag) ? p[own].filter((x) => x !== tag) : [...p[own], tag], [other]: p[other].filter((x) => x !== tag) }));
  const pick = toggle('yes', 'no');
  const not = toggle('no', 'yes');
  const reset = () => setSel(NO_TAGS);
  const button = (
    <button ref={btn} type="button" className="gallery-play tag-tool" aria-haspopup="dialog" aria-expanded={open} aria-pressed={n > 0} aria-busy={(open && !data) || undefined} onClick={() => setOpen((on) => !on)} aria-label={t.gallery_tags}>
      <IconTag /><span className="tool-label">{t.gallery_tags}</span>{n > 0 && <span className="tag-tool-n">{n}</span>}
    </button>
  );
  const panel = open && data && (
    <TagPanel t={t} anchor={btn} counts={data.tags || []} total={data.total || 0} picked={sel.yes} not={sel.no} onPick={pick} onNot={not} onReset={reset}
      busy={!fresh} cats={PIC_CATS} result={t.lines_pictures} none={t.scenes_lib.tags_none} onClose={() => setOpen(false)} />
  );
  const picked = n > 0 && (
    <TagPicked t={t} picked={sel.yes} not={sel.no} count={fresh ? t.lines_pictures(fresh.total) : ''} hidden={fresh?.hidden || data?.hidden || []}
      onPick={pick} onNot={not} onReset={reset} onHidden={() => setReload((x) => x + 1)} />
  );
  return { n, button, panel, picked };
};
