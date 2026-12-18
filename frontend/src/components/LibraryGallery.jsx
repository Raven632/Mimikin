import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { closeOver, useLayer } from '../layers';
import { NO_TAGS } from './PictureTagFilter';
import StateView from './StateView';
import SearchBox from './SearchBox';
import { useFadeEdges } from '../fadeEdges';
import { IconClose } from './icons';

// Код вкладок: каждая — свой кусок. Ленту просим сразу с этим окном (она первая; само окно App.jsx просит, когда открыли меню)
const load = {
  feed: () => import('./PictureFeed'),
  favs: () => import('./FavoritesGallery'),
  scenes: () => import('./LineSearch'),
  search: () => import('./PictureSearch'),
};
load.feed().catch(() => {});

const TABS = ['feed', 'favs', 'scenes', 'search'];

// Ряд вкладок (strip — какие видны). На телефоне он не влезает и листается вбок: выбранная вкладка сама встаёт целиком в видимую часть
// (с отступом), и при касании, и когда окно открыли сразу на ней. scrollLeft, а не scrollIntoView: тот двигает и само окно по высоте
const TabStrip = ({ t, tab, strip, names, onPick }) => {
  const ref = useRef(null);
  useFadeEdges(ref);
  useLayoutEffect(() => {
    const row = ref.current;
    const el = row?.querySelector('[aria-selected="true"]');
    if (!row || !el) return;
    const [r, e] = [row.getBoundingClientRect(), el.getBoundingClientRect()];
    const left = e.left - r.left + row.scrollLeft;
    const pad = 16;
    if (left - pad < row.scrollLeft) row.scrollLeft = Math.max(0, left - pad);
    else if (left + e.width + pad > row.scrollLeft + row.clientWidth) row.scrollLeft = left + e.width + pad - row.clientWidth;
  }, [tab]);
  return (
    <div ref={ref} className="lib-tabs" role="tablist" aria-label={t.gallery_win}>
      {strip.map((k) => (
        <button key={k} type="button" role="tab" aria-selected={tab === k} className={`chip${tab === k ? ' active' : ''}`} onClick={() => onPick(k)}>{names[k]}</button>
      ))}
    </div>
  );
};

// Рамка окна, пока не пришёл код ни одной вкладки (первое открытие на медленной сети): на месте окна — оно само с «Загружаю», а
// не пустота с библиотекой позади. Esc закрывает и её; своей записи в истории у неё нет — её сменит вкладка
const Shell = ({ t, tabs, onClose }) => {
  const ref = useRef(null);
  useLayer(ref, onClose, { history: false });
  return createPortal(
    <div ref={ref} className="gallery gallery-shell lib-tab" role="dialog" aria-modal="true" aria-label={t.gallery_win} tabIndex={-1}>
      <div className="gallery-head">
        {tabs}
        <button type="button" className="gallery-close" onClick={onClose} aria-label={t.close} data-tip={t.close}><IconClose /></button>
      </div>
      <div className="feed-state"><StateView kind="loading" title={t.gallery_win} /></div>
    </div>,
    document.body,
  );
};

// Окно «Галерея»: картинки всей библиотеки одним местом — «Лента / Избранное / Сцены». Каждая вкладка — прежнее окно
// (PictureFeed, FavoritesGallery, LineSearch с сетью сцен), которому вместо заголовка отдана полоса вкладок;
// поиск по картинкам (PictureSearch) — не вкладка, а «Лента» с текстом в строке поиска, «Похожими» или своей картинкой: своей вкладки у
// него нет (владелец 12.12: вкладка повторяла поле в шапке), в ряду тогда подчёркнута «Лента».
// своей работы у этого окна нет. Прежние входы («Похожие» из кадра, «Все» под поиском) открывают нужную вкладку:
// req — { tab, q, like, query, n }: q и like — для поиска картинок, query — для сцен, n растёт с каждым новым запросом.
// Лента и поиск, раз открытые, остаются в памяти и только прячутся: лента → «Похожие» → назад возвращает на то же место
// и в том же порядке. Отбор по тегам (кнопка «Теги») один на ленту и поиск и живёт здесь, пока окно открыто; у «Сцен» свой.
// «Избранное» и «Сцены» открываются заново, но текст в строке поиска у каждой вкладки свой и живёт, пока окно открыто (qs).
// Строка поиска одна на все вкладки: на странице (searchEl) она стоит в шапке, иначе её рисует показанная вкладка в своей голове (field).
// onSettings — «Открыть настройки», когда разбор выключен. onTab — какая вкладка открыта сейчас (App помнит её для следующего входа с шапки)
const LibraryGallery = ({ games, t, req, lang = 'en', searchEl = null, onSettings = null, onTab = null, onClose }) => {
  const [seen, setSeen] = useState(req.n);
  const [tab, setTab] = useState(TABS.includes(req.tab) ? req.tab : 'feed');
  const [sel, setSel] = useState(NO_TAGS);
  // Текст поиска каждой вкладки. Новый запрос (req.n: «Похожие», тег, «Все» под поиском) задаёт его для «Сцен» и «Поиска» заново
  const [qs, setQs] = useState(() => ({ scenes: req.query || '', search: req.q || '', favs: '' }));
  const inputRef = useRef(null);
  // «По картинке» в «Ленте»: файл выбирают здесь, ищет поиск по картинкам (image.n — новый выбор). Выбор файла — в том же нажатии, иначе
  // браузер его не откроет
  const imageRef = useRef(null);
  const [image, setImage] = useState({ file: null, n: 0 });
  const [kept, setKept] = useState(() => new Set([TABS.includes(req.tab) ? req.tab : 'feed']));
  // Шапка запоминает вкладку: следующий вход в «Галерею» открывается там, где закончили
  useEffect(() => { onTab?.(tab); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  const show = (k) => { setTab(k); setKept((p) => (p.has(k) ? p : new Set(p).add(k))); };
  const pickImage = (file) => { if (!file) return; setImage((p) => ({ file, n: p.n + 1 })); show('search'); };
  const pick = (k) => show(k);
  // Новый запрос при открытом окне («Похожие» из ленты): та же вкладка-окно, другая вкладка внутри
  if (req.n !== seen) {
    setSeen(req.n);
    // Поиск с новым ключом открывается заново: прежняя своя картинка ему уже не задание
    setImage((p) => ({ file: null, n: p.n }));
    setQs((p) => ({ ...p, scenes: req.query || '', search: req.q || '' }));
    show(TABS.includes(req.tab) ? req.tab : 'feed');
  }
  // Код вкладок, что уже пришёл, — весь сразу, пока человек смотрит первую: переключение не ждёт сети. Без React.lazy и Suspense:
  // у каждой вкладки была своя граница с пустой заглушкой, и пока код вкладки догружался, на месте окна не было ничего — сквозь
  // него мелькала библиотека. Теперь прежняя вкладка стоит, пока не пришёл код новой
  const [mods, setMods] = useState({});
  useEffect(() => {
    let alive = true;
    for (const k of TABS) load[k]().then((m) => { if (alive) setMods((p) => (p[k] ? p : { ...p, [k]: m.default })); }, () => {});
    return () => { alive = false; };
  }, []);
  // На экране — выбранная вкладка, а пока её код не пришёл, прежняя. null — ещё ни одной: рамка окна
  const [shown, setShown] = useState(null);
  if (mods[tab] && shown !== tab) setShown(tab);
  const strip = ['feed', 'favs', 'scenes'];
  const names = { feed: t.gallery_tab_feed, favs: t.gallery_tab_favs, scenes: t.gallery_tab_scenes };
  const tabs = (
    <>
      <h2>{t.gallery_win}</h2>
      <TabStrip t={t} tab={tab === 'search' ? 'feed' : tab} strip={strip} names={names} onPick={pick} />
      {/* Место справа от вкладок для кнопок самой вкладки (toolsSlot.js); пустое — только продолжает линию под вкладками */}
      <div className="lib-tools" />
    </>
  );
  // Строка поиска. У «Ленты» своего текста нет: первый же знак ведёт в поиск по картинкам с этим текстом, а поле остаётся тем же (в шапке — тот же узел,
  // фокус и каретка не теряются). Ввод закрывает окна поверх страницы («Кадры» игры): иначе запрос менялся бы молча под ними
  const type = (v) => {
    if (searchEl) closeOver((root) => !!root.querySelector(':scope > .gallery-head > .lib-tabs'));
    if (tab === 'feed') { setQs((p) => ({ ...p, search: v })); show('search'); return; }
    setQs((p) => ({ ...p, [tab]: v }));
  };
  const clearQ = (k) => setQs((p) => ({ ...p, [k]: '' }));
  const holders = { feed: t.head_search.feed, favs: t.head_search.favs, scenes: t.head_search.scenes, search: t.pics_placeholder };
  const field = (
    <SearchBox value={tab === 'feed' ? '' : qs[tab]} onChange={type} placeholder={holders[tab]} clearLabel={t.search_clear} maxLength={100} inputRef={inputRef}
      keyHint={searchEl ? '/' : undefined} onEnter={tab === 'feed' ? undefined : () => {}} />
  );
  // Курсор в строке сразу — как у «Сцен» и «Поиска» было всегда, но не на телефоне: там клавиатура закрыла бы пол-окна, едва вкладку открыли
  useEffect(() => {
    if ((shown === 'scenes' || shown === 'search') && window.matchMedia?.('(pointer: fine)').matches) inputRef.current?.focus();
  }, [shown]);
  const inHead = (k) => (!searchEl && shown === k ? field : null);
  const portal = searchEl ? createPortal(field, searchEl) : null;
  if (!shown) return <>{portal}<Shell t={t} tabs={tabs} onClose={onClose} /></>;
  const { feed: Feed, favs: Favs, scenes: Scenes, search: Search } = mods;
  // Ключи у соседей — разные: с одинаковым (req.n) React путал «Сцены» и «Поиск», ушедшее окно «Сцен» оставалось висеть
  // поверх всего порталом (Esc и × уже ничего не закрывали), и с каждой перерисовкой таких окон становилось больше
  return (
    <>
      {portal}
      {/* Перечень типов, а не image/*: iPhone тогда отдаёт снимок как JPEG, а не HEIC (как в PictureSearch) */}
      <input ref={imageRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => { pickImage(e.target.files?.[0]); e.target.value = ''; }} />
      {kept.has('feed') && Feed && <Feed games={games} t={t} sel={sel} setSel={setSel} tabs={tabs} field={inHead('feed')} away={shown !== 'feed'} onSettings={onSettings} onImage={() => imageRef.current?.click()} onClose={onClose} />}
      {shown === 'favs' && <Favs games={games} t={t} q={qs.favs} onClearQ={() => clearQ('favs')} field={inHead('favs')} tabs={tabs} onFeed={() => pick('feed')} onClose={onClose} />}
      {shown === 'scenes' && <Scenes key={`scenes-${req.n}`} games={games} t={t} lang={lang} q={qs.scenes} field={inHead('scenes')} tabs={tabs} onClose={onClose} />}
      {kept.has('search') && Search && <Search key={`search-${req.n}`} games={games} t={t} sel={sel} setSel={setSel} q={qs.search} like0={req.like} image={image} field={inHead('search')} focusSearch={() => inputRef.current?.focus()} onQuery={type} tabs={tabs} away={shown !== 'search'} onClose={onClose} />}
    </>
  );
};

export default LibraryGallery;
