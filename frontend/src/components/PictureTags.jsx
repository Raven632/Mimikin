import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { planPlacement } from '../placePlan';
import { useFadeEdges } from '../fadeEdges';
import { useLayer } from '../layers';
import { useClosing } from '../useClosing';
import { panelKind, useSheetSwipe } from '../sheet';
import SheetHandle from './SheetHandle';
import { searchPictures, tagLabel, tagWords } from '../galleryView';
import { changeHidden, plainTag } from '../hiddenTags';
import { fitRows } from '../fitRows';
import SearchBox from './SearchBox';
import { TagGroupHead } from './TagGroups';
import { groupEntries, useOpenCats } from '../tagGroups';
import { IconBan, IconCheck, IconClose } from './icons';
import { frameTagsUrl } from '../apiUrl';

// Тегов у кадра в просмотре — самые уверенные: остальные слабее и только закрывали бы картинку
const STRIP = 16;
// Тегов в большой библиотеке — тысячи: все строки сразу делали каждый выбор секундным. Остальные дорисовываются при прокрутке
const ROWS_STEP = 120;

// Теги кадра в просмотре галереи (кнопка «Теги»): что разметчик увидел на картинке, самые уверенные первыми. Нажатие —
// поиск по картинкам с этим тегом во всех играх (searchPictures). Разметчик кадр ещё не прошёл — так и пишем; сервер не
// ответил — полосы нет. Пока идёт ответ про новый кадр, видны теги прежнего (приглушённо): панель не прыгает по высоте
export const TagStrip = ({ game, file, t }) => {
  const [res, setRes] = useState({ file: '', tags: null });
  useEffect(() => {
    const ctl = new AbortController();
    fetch(frameTagsUrl(game.id, file), { signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => setRes({ file, tags: d.tags || [] }), (e) => { if (e.name !== 'AbortError') setRes({ file, tags: null }); });
    return () => ctl.abort();
  }, [game.id, file]);
  const { tags } = res;
  const stripRef = useRef(null);
  useFadeEdges(stripRef, [tags?.length]);
  if (!tags) return null;
  return (
    <div ref={stripRef} className={`gallery-tags${res.file === file ? '' : ' stale'}`} onClick={(e) => e.stopPropagation()}>
      {tags.length ? tags.slice(0, STRIP).map((x) => (
        <button key={x.tag} type="button" className="chip" onClick={() => searchPictures(x.tag.replace(/_/g, ' '))} data-tip={t.gallery_tag_search}>{tagLabel(t, x.tag)}</button>
      )) : <span className="gallery-tags-none">{t.gallery_tags_none}</span>}
    </div>
  );
};

// Панель «Теги»: поиск, порядок, теги с числом кадров (или сцен). Выбор действует сразу, и числа считаются среди
// отобранного: тег, с которым ничего не останется, в списке не показываем, в пустоту не попасть. Строка — выбрать тег,
// значок справа — «без этого тега». counts и total — готовые числа: галерея считает их сама, окно «Сцены» получает с сервера.
// result — подпись числа на кнопке, none — что сказать, пока тегов нет. На телефоне — лист снизу. Esc, нажатие мимо, «назад»
// и кнопка внизу закрывают. under — панель открыта от кнопки-поля в ряду списков: ровно под ней и той же ширины, как они.
// onSearch — теги ищет сервер («Все игры»: тысячи имён, подсказки по-русски, по-японски и по-английски): панель отдаёт ему набранное, а
// присланный список (counts, уже в порядке совпадения) не отбирает и не пересортировывает. names — как назвать тег на этом языке: tag → имя.
// cats — { of(tag) → раздел, key }: теги по разделам («Сцены», «Одежда»…; TagGroups.jsx), выбранные — над ними; нет — плоский список
// plain — у тегов нет чисел (словарь сайта «Прямо с сайта»): строки без числа, порядок только по названию, переключателя порядка нет
export const TagPanel = ({ t, anchor, counts, total, picked, not, onPick, onNot, onReset, result, none: noneText, under = false, wide = false, busy = false, plain = false, onClose, onSearch = null, names = null, ns = null, cats = null }) => {
  const rootRef = useRef(null);
  // Уходит коротко: списком под кнопкой или листом вниз (motion.css); на телефоне тянется за ручку (sheet.js)
  const [closing, close] = useClosing(onClose, panelKind);
  useSheetSwipe(rootRef, close);
  // Что выбрано к открытию, стоит наверху; новый выбор остаётся на своей строке с галочкой — иначе строка уезжала из-под пальца,
  // и второе нажатие попадало в соседний тег. Наверх он поднимется при следующем открытии
  const [pinned] = useState(() => new Map([...picked.map((x) => [x, 2]), ...not.map((x) => [x, 1])]));
  const listRef = useRef(null);
  const [query, setQuery] = useState('');
  const [byName, setByName] = useState(false);
  const [limit, setLimit] = useState(ROWS_STEP);
  const [place, setPlace] = useState(null);
  const [openCats, toggleCat] = useOpenCats(cats?.key || 'tags');
  const fine = window.matchMedia?.('(pointer: fine)').matches;
  useLayer(rootRef, close, { trap: false, focus: fine ? '.tag-panel input' : 'self' });
  // Под кнопкой, по её правому краю; окно прокрутили или поменяли размер — считаем заново
  useLayoutEffect(() => {
    const put = (e) => {
      if (e?.target instanceof Node && rootRef.current?.contains(e.target)) return;
      const a = anchor.current?.getBoundingClientRect();
      if (!a) return;
      // На широком экране у страницы масштаб (--zoom): замер — в точках экрана, а стили панели — в своих
      const zoom = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
      const gap = under ? 6 : 8;
      const top = a.bottom / zoom + gap;
      const right = Math.max(12, document.documentElement.clientWidth - a.right / zoom);
      const left = a.left / zoom;
      const width = a.width / zoom;
      // То же правило места, что у списков (placement.js): не влезает вниз — над кнопкой; нигде — где больше, с потолком высоты.
      // Панель — fixed, поэтому считаем сами. На телефоне она лист снизу: там правило не нужно
      let up = null;
      const box = rootRef.current;
      const list = listRef.current;
      if (box && list && window.matchMedia?.('(min-width: 561px)').matches) {
        const head = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
        const vh = window.innerHeight / zoom;
        // Какой высоты панель хотела бы быть: содержимое списка, но не выше своего предела из стилей (520, 600, 680)
        const most = under ? (wide ? 680 : 520) : 600;
        const want = Math.min(box.offsetHeight - list.clientHeight + list.scrollHeight, most);
        const plan = planPlacement({ anchor: { top: a.top / zoom, bottom: a.bottom / zoom }, box: { width: 0, height: want, left: 0 }, view: { width: 0, height: vh, top: head / zoom, bottom: vh }, gap });
        if (plan.side === 'up') up = { bottom: vh - a.top / zoom + gap, cap: Math.floor(Math.min(plan.room, most)) };
      }
      setPlace((p) => (p && p.top === top && p.right === right && p.left === left && p.width === width && p.up?.bottom === up?.bottom && p.up?.cap === up?.cap ? p : { top, right, left, width, up }));
    };
    put();
    window.addEventListener('resize', put);
    window.addEventListener('scroll', put, true);
    // Выбор добавляет число на кнопке («Фильтры 1»), она становится шире и сдвигает свой левый край — панель идёт за ней
    const watch = typeof ResizeObserver === 'function' && anchor.current ? new ResizeObserver(() => put()) : null;
    watch?.observe(anchor.current);
    // Список подгрузился или сузился поиском — панель стала другой высоты, и вниз или вверх решаем заново
    if (watch && rootRef.current) watch.observe(rootRef.current);
    return () => { window.removeEventListener('resize', put); window.removeEventListener('scroll', put, true); watch?.disconnect(); };
  }, [anchor, under, wide]);
  // Нажатие мимо закрывает только панель: следующий за ним click глотаем, иначе открылась бы плитка под ней
  useEffect(() => {
    const down = (e) => {
      if (rootRef.current?.contains(e.target) || anchor.current?.contains(e.target)) return;
      const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
      document.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => document.removeEventListener('click', swallow, { capture: true }), 400);
      close();
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [anchor, close]);
  const rows = useMemo(() => {
    const n = new Map(counts.map((x) => [x.tag, x.n]));
    // Ищет сервер: выбранные теги, которых в ответе нет, не подмешиваем — они бы стояли сверху, не совпав с запросом
    const own = onSearch && query.trim() ? [] : [...picked, ...not];
    // ns — числа, которые панель узнала раньше (выбранный тег может не быть в нынешнем ответе): неизвестное число не рисуем нулём
    return [...new Set([...own, ...n.keys()])].map((tag) => ({ tag, n: n.get(tag) ?? ns?.[tag] ?? (onSearch || plain ? null : 0), name: names?.[tag] || tagLabel(t, tag) }));
  }, [counts, picked, not, t, names, ns, onSearch, plain, query]);
  const none = !rows.length && !query;
  const q = onSearch ? '' : query.trim().toLowerCase();
  // Сначала выбранные и исключённые, потом остальные: имена у всех английские, порядок на любом языке один
  const shown = useMemo(() => {
    const rank = (r) => pinned.get(r.tag) ?? 0;
    const collator = new Intl.Collator(t.lang_id);
    // Имя тега английское; набранное по-русски или по-немецки находит его по переводу
    const list = rows.filter((r) => !q || r.name.toLowerCase().includes(q) || r.tag.replace(/_/g, ' ').includes(q) || tagWords(t, r.tag).toLowerCase().includes(q));
    // Порядок сервера (по совпадению с запросом, потом по числу игр) — как пришёл, пока человек не выбрал «по названию»
    if (onSearch) return list.sort((a, b) => rank(b) - rank(a) || (byName ? collator.compare(a.name, b.name) : 0));
    return list.sort((a, b) => rank(b) - rank(a)
      || (byName ? 0 : (b.n ?? 0) - (a.n ?? 0)) || collator.compare(a.name, b.name));
  }, [rows, q, byName, pinned, t, onSearch]);
  // Выбор тега добавляет «Сбросить» внизу, и места у списка становится меньше
  const chosen = picked.length + not.length;
  // Нужные теги стоят сверху вне разделов; остальные — по разделам, пока нет поиска (с ним — плоско, у строки тихо подписан раздел)
  const entries = useMemo(() => {
    if (!cats) return shown.map((item) => ({ item }));
    return groupEntries(shown, { catOf: (r) => cats.of(r.tag), open: openCats, query: query.trim(), pinned: (r) => pinned.has(r.tag), chosen: (r) => picked.includes(r.tag) || not.includes(r.tag) });
  }, [shown, cats, openCats, query, pinned, picked, not]);
  useLayoutEffect(() => { if (place) fitRows(listRef.current); }, [place, entries.length, chosen]);
  const more = (e) => {
    const el = e.currentTarget;
    if (limit < entries.length && el.scrollHeight - el.scrollTop - el.clientHeight < 400) setLimit(limit + ROWS_STEP);
  };
  return (
    <>
      <div className={`tag-scrim${closing ? ' closing' : ''}`} aria-hidden="true" />
      <div ref={rootRef} className={`tag-panel${under ? ' under' : ''}${onSearch ? ' wide' : ''}${wide ? ' roomy' : ''}${closing ? ' closing' : ''}`} role="dialog" aria-label={t.gallery_tags} tabIndex={-1} onClick={(e) => e.stopPropagation()}
        style={place ? { '--top': `${place.top}px`, '--right': `${place.right}px`, '--left': `${place.left}px`, '--width': `${place.width}px`, ...(place.up ? { top: 'auto', bottom: `${place.up.bottom}px`, maxHeight: `${place.up.cap}px`, '--oy': '100%' } : {}) } : { visibility: 'hidden' }}>
        <SheetHandle />
        {!none && <div className="tag-panel-head">
          <SearchBox value={query} onChange={(v) => { setQuery(v); setLimit(ROWS_STEP); onSearch?.(v); }} placeholder={t.gallery_tags_find} clearLabel={t.search_clear} maxLength={60} />
          {!plain && <div className="tag-sort" role="group" aria-label={t.gallery_tags_sort}>
            <button type="button" className={byName ? '' : 'on'} aria-pressed={!byName} onClick={() => { setByName(false); setLimit(ROWS_STEP); }}>{t.gallery_tags_by_count}</button>
            <button type="button" className={byName ? 'on' : ''} aria-pressed={byName} onClick={() => { setByName(true); setLimit(ROWS_STEP); }}>{t.gallery_tags_by_name}</button>
          </div>}
        </div>}
        <div ref={listRef} className="tag-list" onScroll={more}>
          {entries.slice(0, limit).map((e) => {
            if (e.head) return <TagGroupHead key={`cat-${e.head.cat}`} head={e.head} name={t.tag_cats[e.head.cat]}
              onToggle={(cat, el) => { toggleCat(cat); requestAnimationFrame(() => el?.scrollIntoView?.({ block: 'nearest' })); }} />;
            const r = e.item;
            const on = picked.includes(r.tag);
            const no = not.includes(r.tag);
            return (
              <div key={r.tag} className={`tag-row${on ? ' on' : ''}${no ? ' no' : ''}`}>
                <button type="button" className="tag-row-main" aria-pressed={on} onClick={() => onPick(r.tag)}>
                  <span className="tag-row-mark" aria-hidden="true">{on && <IconCheck />}</span>
                  <span className="tag-row-name">{r.name}{e.quiet && <span className="tgrp-cat">{t.tag_cats[e.cat]}</span>}</span>
                  <span className="tag-row-n">{no || r.n == null ? '' : r.n.toLocaleString(t.lang_id)}</span>
                </button>
                <button type="button" className="tag-row-no" aria-pressed={no} aria-label={t.gallery_tags_without(r.name)} data-tip={t.gallery_tags_without(r.name)} onClick={() => onNot(r.tag)}><IconBan /><span className="tag-row-no-cap" aria-hidden="true">{t.gallery_tags_without_cap}</span></button>
              </div>
            );
          })}
          {!shown.length && <p className="tag-none">{none ? noneText : t.gallery_tags_missing}</p>}
        </div>
        {!none && <div className="tag-panel-foot">
          {/* Место под «Сбросить» держим всегда: с ним и без него «Показать N» не меняет ширину */}
          <button type="button" className="tag-reset" onClick={onReset} style={chosen === 0 ? { visibility: 'hidden' } : undefined} aria-hidden={chosen === 0 || undefined} tabIndex={chosen === 0 ? -1 : undefined}>{t.gallery_tags_reset}</button>
          <button type="button" className="gallery-play tag-apply" aria-busy={busy || undefined} onClick={close}>{t.gallery_tags_apply(result(total))}</button>
        </div>}
      </div>
    </>
  );
};

// Выбранные теги над сеткой: сколько осталось, у каждого — крестик, «Сбросить». Исключённые можно скрыть насовсем: они уходят в
// список «Не показывать» человека (hiddenTags.js; сам список — в Настройках). hidden — что в списке уже есть: записи там
// простым именем, без подчёркиваний, поэтому сверяем через plainTag
export const TagPicked = ({ t, picked, not, count, hidden, onPick, onNot, onReset, onHidden }) => {
  const [added, setAdded] = useState([]);
  const have = [...hidden, ...added].map(plainTag);
  const fresh = not.filter((tag) => !have.includes(plainTag(tag)));
  // «Скрывать всегда» — сильное действие, а на телефоне кнопка ничего не объясняет: после него тост с «Отменить» (тот же
  // список, что в «Настройках → Что показывать», только быстрее). Тост рисует App по событию: ему нужен один на всё окно
  const hide = () => changeHidden({ add: fresh }).then((now) => {
    setAdded(now.tags);
    onHidden?.(now.tags);
    const undo = () => changeHidden({ remove: fresh }).then((back) => { setAdded(back.tags); onHidden?.(back.tags); }, () => {});
    window.dispatchEvent(new CustomEvent('rpg-toast', { detail: { message: t.gallery_tags_hidden, type: 'success', action: { label: t.undo, onClick: undo } } }));
  }, () => {});
  return (
    <div className="tag-picked">
      <span className="tag-picked-n">{count}</span>
      {picked.map((tag) => (
        <button key={tag} type="button" className="chip active tag-picked-chip" onClick={() => onPick(tag)} aria-label={t.gallery_tags_remove(tagLabel(t, tag))}>
          {tagLabel(t, tag)}<IconClose />
        </button>
      ))}
      {not.map((tag) => (
        <button key={tag} type="button" className="chip active tag-picked-chip no" onClick={() => onNot(tag)} aria-label={t.gallery_tags_remove(tagLabel(t, tag))}>
          <IconBan />{tagLabel(t, tag)}<IconClose />
        </button>
      ))}
      <button type="button" className="tag-reset" onClick={onReset}>{t.gallery_tags_reset}</button>
      {fresh.length > 0 && <button type="button" className="tag-reset" onClick={hide} data-tip={t.gallery_tags_always_hint}>{t.gallery_tags_always}</button>}
    </div>
  );
};
