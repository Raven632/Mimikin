import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLayer } from '../layers';
import { useCoversHidden } from '../coversHidden';
import { getCoverUrl } from '../coverUrl';
import { readSpeed, shuffled, similarPictures } from '../galleryView';
import { justify } from '../feedRows';
import { recallFeed, rememberFeed } from '../feedMemory';
import { feedUrl, readTaste, seenOf, writeTaste, progressOf, readOff, writeOff } from '../tasteFeed';
import { FRAME_PICKS } from '../framePicks';
import { readOne, slidesOf, writeOne } from '../feedOne';
import { useHidden, veilOf } from '../hiddenTags';
import StateView from './StateView';
import { showToastNow } from './toastStore';
import TasteWhy from './TasteWhy';
import FeedOne from './FeedOne';
import { tagQuery, usePictureTagFilter } from './PictureTagFilter';
import { useToolsSlot } from '../toolsSlot';
import { IconClose, IconScene, IconHeart, IconHeartLine, IconSimilar, IconImage } from './icons';
import { deviceOn, useDeviceViewer, fullPicture, serverPicture } from '../galleryDevice';
import { galleryUrl } from '../apiUrl';

const GameGallery = lazy(() => import('./GameGallery'));
const SceneView = lazy(() => import('./SceneView'));
const url = (what, game, file) => galleryUrl(game, what, file);
const WIDE = 900;      // с этой ширины кадры идут ровными рядами (css: @media min-width)
const COLUMN = 1240;   // ширина колонки ленты на большом экране вне страницы (css: .feed-game); на странице колонка — вся ширина полей страницы
// Глав на экране сразу (у главы до 4 кадров — около сотни картинок); остальные дорисовываются, когда до конца нарисованного
// остаётся пара экранов. Сотня игр разом — сотни кадров с обложками и подписями: телефон долго строил ленту, прежде чем её показать
const CHAPTERS = 25;
const favKey = (game, file) => `${game}\n${file}`;
// Сколько глав круга — по вкусу и сколько наугад (для листа «почему» и строки конца круга)
const roundOf = (round) => ({ taste: round.filter((g) => g.pick === 'taste').length, random: round.filter((g) => g.pick === 'random').length });

// Кадр ленты. На весь экран телефона миниатюры мало, а полных картинок в ленте сотни: миниатюра грузится, когда кадр близко к
// экрану, и только после неё — полная. Размер до загрузки нужен всегда: кадр нулевой высоты браузер считает видимым и грузит все сразу.
// size — размер в ряду на большом экране: кадр вписан в свою клетку целиком, поэтому картинка не прыгает и не обрезается.
// Сердечко, «Похожие» и «Сцена» — на кадре: на компьютере появляются под мышью, на телефоне всегда, значками
// dev — полную картинку готовит это устройство (galleryDevice.js): адрес blob:, не вышло — с сервера
const FeedFrame = ({ game, frame, t, size, faved, onFav, onOpen, onScene, dev, hidden }) => {
  const [sharp, setSharp] = useState('');    // адрес загруженной полной картинки
  const asked = useRef(false);
  const near = useRef(false);                // миниатюра загрузилась — кадр близко к экрану
  // Кадр с пометкой veil закрыт списком «Не показывать» при «размывать» (hiddenTags.js): до «Показать» полную картинку не грузим
  const veil = veilOf(useHidden(), frame.veil, `pic:${game}:${frame.file}`, t);
  // Под H полную тоже не грузим: под размытием её не видно. Сняли H — догружаем те, что рядом
  const load = () => {
    near.current = true;
    if (sharp || veil || hidden || asked.current) return;
    asked.current = true;
    fullPicture(game, frame.file, { dev, priority: 'low' }).then((u) => setSharp(u), () => { asked.current = false; });
  };
  useEffect(() => { if (!hidden && near.current) load(); }, [hidden]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={`feed-frame${size ? ' sized' : ''}`} data-game={game} data-file={frame.file} style={size ? { width: Math.floor(size.w), height: Math.floor(size.h) } : undefined}>
      <button type="button" className="feed-open" onClick={(e) => onOpen(frame, e.currentTarget)} {...veil}>
        {/* Адрес устройства отпустили (память страницы) или не открылся — с сервера */}
        <img src={sharp || url('thumb', game, frame.file)} alt="" loading="lazy" decoding="async" width={frame.w || 16} height={frame.h || 9} onLoad={load}
          onError={() => { if (sharp.startsWith('blob:')) setSharp(serverPicture(game, frame.file)); }} />
      </button>
      <div className="pic-acts">
        {frame.scene && <button type="button" className="pic-act" onClick={() => onScene(frame)} aria-label={t.pics_scene}><IconScene /><span>{t.pics_scene}</span></button>}
        <button type="button" className="pic-act" onClick={() => similarPictures(game, frame.file)} aria-label={t.pics_similar}><IconSimilar /><span>{t.pics_similar}</span></button>
        <button type="button" className={`pic-act feed-heart${faved ? ' on' : ''}`} aria-pressed={faved} onClick={() => onFav(frame)} aria-label={faved ? t.favs_remove : t.favs_add}>
          {faved ? <IconHeart /> : <IconHeartLine />}
        </button>
      </div>
    </div>
  );
};

// «Лента картинок»: игра за игрой, в случайном порядке, у каждой несколько разных рисунков (сервер: /api/pictures/feed). Игра —
// глава: название с обложкой и числом картинок прилипает к верху, пока идут её кадры, поэтому лента не выглядит случайной смесью.
// На большом экране кадры — ровные ряды одной высоты (feedRows.js), на телефоне — по одному на всю ширину. Кадр открывает
// просмотр на нём, и Esc возвращает в ленту на то же место; «Сцена» — плеер с этого кадра.
// Лента не кончается тупиком: «Ещё круг» дописывает ниже новый круг в другом порядке, «Начать заново» — сначала.
// tabs — шапка общего окна «Галерея» (LibraryGallery): вкладки вместо заголовка; away — вкладка не на виду, но остаётся в памяти
// (место и порядок ленты сохраняются); onSettings — «Открыть настройки». sel и setSel — отбор по тегам (кнопка «Теги»): один на
// ленту и поиск, держит окно «Галерея»; лента показывает только подходящие кадры и перестраивается, когда отбор поменяли.
// «По вкусу» (переключатель слева во втором ряду шапки, помнит устройство): сервер ставит впереди главы, похожие на кадры, которые
// человек смотрел подольше, открывал в «Похожих» или отметил сердечком (taste.js); у главы метка «по вкусу» или «наугад» — по
// касанию лист «почему». В этой версии без строгого отбора кадров его нет (framePicks.js): переключателя нет, лента обычная, а
// запомненное на устройстве «По вкусу» не включается. «По одному» (телефон, столбиком): один кадр целиком на экран, FeedOne
// field — строка поиска окна «Галерея», когда она не в шапке страницы (своего текста у ленты нет: ввод ведёт в поиск по картинкам).
// onImage — «По картинке» рядом с «Тегами»: выбрать свою картинку и искать похожие (файл выбирает и отдаёт поиску LibraryGallery)
const PictureFeed = ({ games, t, sel, setSel, field = null, tabs = null, away = false, onSettings = null, onImage = null, onClose }) => {
  // Круги: у каждого свой порядок игр. Повторный вход показывает ленту из памяти сразу (feedMemory.js), свежая ложится в память тихо
  const [rounds, setRounds] = useState(() => { const m = recallFeed(feedUrl({ tagQuery: tagQuery(sel), taste: FRAME_PICKS && readTaste() })); return m ? [m] : null; });
  const [error, setError] = useState(false);
  const [off, setOff] = useState(readOff);   // разбор кадров выключен: новых в ленте не будет
  const [dev] = useState(deviceOn);          // полные картинки ленты готовит это устройство (galleryDevice.js)
  useDeviceViewer(dev);
  const [reload, setReload] = useState(0);
  const [more, setMore] = useState(false);    // «Ещё круг» грузится
  const [open, setOpen] = useState(null);     // { game, file, key } — открытая галерея
  const [scene, setScene] = useState(null);   // { game, file, key, n, title } — открытая сцена
  const [favs, setFavs] = useState(() => new Set());
  const [box, setBox] = useState({ w: 0, h: 0, col: 0 });   // ширина окна ленты, ширина её содержимого (без полей) и высота экрана — для рядов
  const [speed] = useState(readSpeed);
  const [taste, setTaste] = useState(() => FRAME_PICKS && readTaste());   // режим «По вкусу»
  const [one, setOne] = useState(readOne);          // режим «По одному» (только узкий экран)
  const [info, setInfo] = useState(null);           // ответ сервера о вкусе: ready, marks, need, remember
  const [why, setWhy] = useState(null);             // { key, g, round } — открытый лист «почему эта глава»
  const [oneAt, setOneAt] = useState(0);            // с какого слайда начать «По одному»
  const [limit, setLimit] = useState(CHAPTERS);     // сколько глав нарисовано (CHAPTERS, дальше — по прокрутке)
  const tail = useRef(null);                        // метка после последней нарисованной главы
  const whyRef = useRef(null);
  const back = useRef(null);                        // кадр, к которому вернуться, когда «По одному» выключили
  const hidden = useCoversHidden();
  const rootRef = useRef(null);
  const putTools = useToolsSlot(rootRef, !!tabs);
  const gen = useRef(0);   // номер ленты: ответ «Ещё круга» на прежнюю ленту не дописываем в новую
  useLayer(rootRef, onClose, { active: !away });
  // «Похожие» и поиск по тегу из открытого кадра (из просмотра игры, не только из ленты) уводят на вкладку «Поиск»: просмотр закрываем, чтобы он не
  // висел поверх шапки приложения, и запоминаем кадр — вернулись на «Ленту», он открывается снова на том же месте
  const held = useRef(null);
  useEffect(() => {
    const like = (e) => { if (e.detail && open) { held.current = open; setOpen(null); } };
    window.addEventListener('rpg-pictures', like);
    return () => window.removeEventListener('rpg-pictures', like);
  }, [open]);
  useEffect(() => {
    if (!away && held.current) { setOpen(held.current); held.current = null; }
  }, [away]);
  // Открыли другой кадр (лента так и не ушла на «Поиск») — запомненный уже не нужен, позже сам не откроется
  useEffect(() => { if (open) held.current = null; }, [open]);
  const tags = usePictureTagFilter(t, sel, setSel, !away, { feed: true });
  // Отбор могли поменять на вкладке «Поиск», пока лента спрятана: заново строим её, когда на неё вернулись
  const tq = tagQuery(sel);
  const [applied, setApplied] = useState(tq);
  if (!away && applied !== tq) setApplied(tq);
  const fetchFeed = useCallback((seen = []) => fetch(feedUrl({ tagQuery: applied, taste, seen })).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))), [applied, taste]);
  const lastKey = useRef(null);
  useEffect(() => {
    let alive = true;
    gen.current++;
    const key = feedUrl({ tagQuery: applied, taste });
    // «Начать заново» (reload > 0) просит новую ленту, память ему не годится. При первом входе память уже в rounds (useState выше),
    // а сменили «По вкусу» или теги — показываем память другого ключа сразу
    const mem = reload === 0 ? recallFeed(key) : null;
    if (mem && lastKey.current !== null && lastKey.current !== key) { setLimit(CHAPTERS); setRounds([mem]); }
    lastKey.current = key;
    // В режиме «По вкусу» порядок задаёт сервер (его главы по вкусу стоят на своих местах), перемешивать нельзя
    fetchFeed().then((d) => {
      const games = d.taste ? d.games : shuffled(d.games);
      rememberFeed(key, games);
      if (!alive) return;
      setOff(!!d.off); writeOff(!!d.off); setInfo(d.taste || null);
      // Лента из памяти уже перед глазами: свежую не подставляем, она откроется при следующем входе. Пустая или «разбор выключен» —
      // исключение: прежние кадры были бы ложью, показываем состояние
      if (!mem || d.off || !games.length) { setLimit(CHAPTERS); setRounds([games]); }
    }, () => { if (alive && !mem) setError(true); });
    return () => { alive = false; };
  }, [reload, fetchFeed]); // eslint-disable-line react-hooks/exhaustive-deps
  // Что уже в избранном: сердечко на кадре показывает это и меняет
  useEffect(() => {
    let alive = true;
    fetch('/api/favorites').then((r) => (r.ok ? r.json() : [])).then((list) => {
      if (alive && Array.isArray(list)) setFavs(new Set(list.map((x) => favKey(x.game, x.file))));
    }, () => {});
    return () => { alive = false; };
  }, []);
  // До первой отрисовки: иначе в первом кадре ширина нулевая — «По одному» мелькает на компьютере, ряды строятся столбцом
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    // На странице Галереи у корня поля колонки страницы (gallery.css, .lib-tab): ряды считаем по ширине внутри них, без потолка COLUMN.
    // Класс страницы ставит App уже после первого замера, поэтому следим и за ним
    const measure = () => {
      const cs = getComputedStyle(el);
      const page = document.documentElement.classList.contains('lib-gallery-page') && el.classList.contains('lib-tab');
      const col = page ? el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) : Math.min(COLUMN, el.clientWidth);
      setBox((b) => (b.w === el.clientWidth && b.h === window.innerHeight && b.col === col ? b : { w: el.clientWidth, h: window.innerHeight, col }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const mo = new MutationObserver(measure);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => { ro.disconnect(); mo.disconnect(); };
  }, []);
  const byId = useMemo(() => new Map(games.map((g) => [g.id, g])), [games]);
  const shownRounds = (rounds || []).map((r) => r.filter((g) => byId.has(g.id)));
  const first = shownRounds[0] || [];
  // Главы всех кругов подряд; на экране — первые limit
  const chapters = shownRounds.flatMap((round, ri) => round.map((g) => ({ ri, g, round })));
  const drawn = chapters.slice(0, limit);
  const whole = drawn.length >= chapters.length;
  // Метка после последней нарисованной главы подошла к экрану ближе чем на пару экранов — рисуем следующие главы
  useEffect(() => {
    const root = rootRef.current;
    const el = tail.current;
    if (whole || away || !root || !el || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver((list) => { if (list.some((x) => x.isIntersecting)) setLimit((n) => n + CHAPTERS); }, { root, rootMargin: '0px 0px 200% 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [whole, away, limit, rounds]);

  // Сердечко из кнопки и двойного тапа — одна очередь: быстрые нажатия идут по одному, и каждое читает итог прежнего (favsNow),
  // а не снимок состояния рендера: иначе два тапа подряд оба видели «нет» и ставили сердечко дважды, а снять не выходило
  const favsNow = useRef(favs);
  useEffect(() => { favsNow.current = favs; }, [favs]);
  const favQueue = useRef(Promise.resolve());
  const toggleFavRequest = async (game, frame) => {
    const k = favKey(game, frame.file);
    const on = !favsNow.current.has(k);
    const r = await fetch(on ? '/api/favorites' : `/api/favorites?game=${encodeURIComponent(game)}&f=${encodeURIComponent(frame.file)}`, on
      ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ game, file: frame.file, kind: 'cg' }) }
      : { method: 'DELETE' }).catch(() => null);
    // Сеть или сервер не ответили: сердце не меняется молча — тихий тост говорит почему; false — вспышку двойного тапа не показываем
    if (!r?.ok) { showToastNow(t.err_net, 'error'); return false; }
    const next = new Set(favsNow.current);
    if (on) next.add(k); else next.delete(k);
    favsNow.current = next;
    setFavs(next);
    return true;
  };
  const toggleFav = (game, frame) => {
    favQueue.current = favQueue.current.then(() => toggleFavRequest(game, frame), () => toggleFavRequest(game, frame));
    return favQueue.current;
  };
  const nextRound = () => {
    const mine = gen.current;
    setMore(true);
    fetchFeed(seenOf(rounds)).then((d) => { if (mine === gen.current) { setRounds((r) => [...(r || []), d.taste ? d.games : shuffled(d.games)]); setInfo(d.taste || null); } }, () => {}).finally(() => { if (mine === gen.current) setMore(false); });
  };
  const restart = () => {
    rootRef.current?.scrollTo?.({ top: 0 });
    // Старые круги убираем сразу: если новая лента не загрузится, ошибка не должна висеть над ними
    gen.current++;
    setRounds(null);
    setMore(false);
    setReload((n) => n + 1);
  };

  // Переключили «По вкусу» — лента строится заново с начала, как «Начать заново»
  const chooseTaste = (on) => {
    writeTaste(on);
    setTaste(on);
    setWhy(null);
    rootRef.current?.scrollTo?.({ top: 0 });
    gen.current++;
    setRounds(null);
    setMore(false);
  };
  // «По одному»: начинаем с первого кадра, который виден в столбце; «Лента столбиком» ставит столбец на тот же кадр
  const wide = box.w >= WIDE;
  const slides = useMemo(() => slidesOf(shownRounds), [rounds, byId]); // eslint-disable-line react-hooks/exhaustive-deps
  const chooseOne = (on) => {
    if (on) {
      const first = [...(rootRef.current?.querySelectorAll('.feed-frame[data-file]') || [])].find((el) => el.getBoundingClientRect().bottom > 120);
      const at = first ? slides.findIndex((x) => x.kind === 'frame' && x.game === first.dataset.game && x.frame.file === first.dataset.file) : 0;
      setOneAt(Math.max(0, at));
    }
    writeOne(on);
    setOne(on);
  };
  const toColumn = (i) => {
    const s = slides[i];
    if (s?.kind === 'frame') {
      back.current = { game: s.game, file: s.frame.file };
      // Кадр дальше нарисованных глав — дорисовываем до него, иначе столбцу не на что встать
      const at = chapters.findIndex((c) => c.ri === s.round && c.g.id === s.game);
      if (at >= limit) setLimit(at + 1);
    }
    chooseOne(false);
  };
  useEffect(() => {
    if (one || !back.current) return;
    const { game, file } = back.current;
    back.current = null;
    const el = [...(rootRef.current?.querySelectorAll('.feed-frame[data-file]') || [])].find((x) => x.dataset.game === game && x.dataset.file === file);
    el?.scrollIntoView({ block: 'center' });
  }, [one]);
  // Ряды: на большом экране — ровные, высота — крупная, но не выше трёх четвертей экрана; иначе — по одному
  const colW = box.col;
  const target = Math.max(260, Math.min(Math.round(box.h * 0.7), 720));
  const state = (node) => <div className="feed-state">{node}</div>;

  return createPortal(
    <div ref={rootRef} className={`gallery feed${tabs ? ' lib-tab' : ''}${hidden ? ' covers-hidden' : ''}${away ? ' gallery-away' : ''}`} inert={away || undefined} role="dialog" aria-modal="true" aria-label={t.feed_title} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
      <div className="gallery-head">
        {tabs || <h2>{t.feed_title}</h2>}
        <button type="button" className="gallery-close" onClick={onClose} aria-label={t.close} data-tip={t.close}><IconClose /></button>
        {field && <div className="pics-search">{field}</div>}
        <div className="gallery-lv2">
          {/* Разбор выключен или нет строгого отбора (framePicks.js) — режима нет вовсе: нечем подбирать */}
          {FRAME_PICKS && !off && (
            <label className="catalog-check feed-switch">
              <span>{t.feed_taste}</span>
              <input type="checkbox" role="switch" checked={taste} onChange={(e) => chooseTaste(e.target.checked)} />
            </label>
          )}
          {!off && taste && info?.ready && <span className="feed-switch-note">{t.feed_taste_note(info.marks)}</span>}
          {putTools(
            <div className="gallery-tools">
              {/* Разбор выключен — искать похожее не по чему */}
              {onImage && !off && (
                <button type="button" className="gallery-play pics-image" onClick={onImage} aria-label={t.pics_image} data-tip={t.pics_image_hint_touch}>
                  <IconImage /><span className="tool-label">{t.pics_image}</span>
                </button>
              )}
              {tags.button}
              {!wide && (
                <label className="catalog-check feed-switch">
                  <span>{t.feed_one}</span>
                  <input type="checkbox" role="switch" checked={one} onChange={(e) => chooseOne(e.target.checked)} />
                </label>
              )}
            </div>,
          )}
        </div>
      </div>
      {tags.picked}
      {tags.panel}
      {taste && info && !info.ready && !off && rounds && (
        <div className="taste-wait">
          <h3>{t.taste.wait_title}</h3>
          <p>{info.remember ? t.taste.wait_text : t.taste.wait_off}</p>
          {(() => {
            const pr = progressOf(info.marks, info.need);
            return (
              <div className="taste-prog">
                <span className="taste-line"><span className="taste-fill" style={{ width: `${pr.share * 100}%` }} /><span className="taste-gem" style={{ left: `${pr.share * 100}%` }} /></span>
                <span className="taste-num">{t.taste.progress(pr.n, pr.of)}</span>
              </div>
            );
          })()}
        </div>
      )}
      {error && state(<StateView kind="error" title={t.feed_error} onRetry={() => { setError(false); setReload((n) => n + 1); }} retryLabel={t.retry} />)}
      {!error && !rounds && state(<StateView kind="loading" title={t.feed_title} />)}
      {rounds && !first.length && state(tags.n > 0 && !off
        ? <StateView title={t.gallery_tags_nothing} hint={t.gallery_tags_nothing_hint} />
        : off
        ? (
          <StateView title={t.pics_off} hint={t.feed_off_hint}>
            {onSettings && <button type="button" className="state-action feed-state-btn" onClick={onSettings}>{t.feed_settings}</button>}
          </StateView>
        )
        : <StateView title={t.feed_none} hint={t.feed_none_hint} onRetry={() => setReload((n) => n + 1)} retryLabel={t.retry} />)}
      {drawn.map(({ ri, g, round }) => {
        const game = byId.get(g.id);
        const name = game.displayTitle || game.title || g.id;
        const cover = getCoverUrl(game);
        const all = () => setOpen({ game: g.id, file: '', key: '' });
        const frame = (f, size) => (
          <FeedFrame key={f.file} game={g.id} frame={f} t={t} size={size} dev={dev} hidden={hidden} faved={favs.has(favKey(g.id, f.file))}
            onFav={(x) => toggleFav(g.id, x)} onOpen={(x, tile) => setOpen({ game: g.id, file: x.file, key: x.key || '', direct: true, from: tile })} onScene={(x) => setScene({ game: g.id, file: x.file, ...x.scene })} />
        );
        return (
          <section key={`${ri}:${g.id}`} className="feed-game">
            <div className={`feed-title${g.pick ? ' has-mark' : ''}`} onClick={all}>
              <button type="button" className="feed-title-go" onClick={(e) => { e.stopPropagation(); all(); }}>
                {cover && <img className="feed-cover" src={cover} alt="" loading="lazy" />}
                <span className="feed-name">{name}</span>
              </button>
              {g.pick && (
                <button type="button" ref={why?.key === `${ri}:${g.id}` ? whyRef : undefined} className={`taste-mark${g.pick === 'random' ? ' rnd' : ''}${why?.key === `${ri}:${g.id}` ? ' open' : ''}`}
                  aria-expanded={why?.key === `${ri}:${g.id}`}
                  onClick={(e) => { e.stopPropagation(); setWhy(why?.key === `${ri}:${g.id}` ? null : { key: `${ri}:${g.id}`, g, round: roundOf(round) }); }}>
                  {g.pick === 'taste' && <span className="taste-gem-mark" />}
                  {g.pick === 'taste' ? t.feed_taste_mark : t.feed_taste_random}
                </button>
              )}
              <span className="feed-n">{t.feed_count(g.total || g.frames.length)}</span>
            </div>
            <div className="feed-frames">
              {wide && colW
                ? justify(g.frames, colW, target).map((row, k) => (
                  <div key={k} className={`feed-row${row.fill ? '' : ' short'}`} style={{ height: Math.floor(row.h) }}>
                    {row.items.map((it) => frame(it.frame, { w: it.w, h: row.h }))}
                  </div>
                ))
                : g.frames.map((f) => frame(f))}
            </div>
            <button type="button" className="feed-all" onClick={all}>{t.feed_all}</button>
          </section>
        );
      })}
      {!whole && <div ref={tail} className="feed-tail" aria-hidden="true" />}
      {rounds && first.length > 0 && whole && (
        <div className="feed-end">
          <p className="feed-count">{taste && info?.ready ? t.feed_taste_end(roundOf(first).taste, roundOf(first).random) : t.feed_games(first.length, games.length)}</p>
          {!(taste && info?.ready) && games.length > first.length && <p className="feed-note">{t.feed_games_note}</p>}
          <p className="feed-note">{t.feed_end}</p>
          <div className="feed-end-acts">
            <button type="button" className="gallery-play" aria-busy={more || undefined} onClick={() => { if (!more) nextRound(); }}>{t.feed_more}</button>
            <button type="button" className="feed-restart" onClick={restart}>{t.feed_restart}</button>
          </div>
        </div>
      )}
      {why && <TasteWhy anchor={whyRef} chapter={why.g} round={why.round} t={t} onClose={() => setWhy(null)} />}
      {one && !wide && slides.length > 0 && (
        <FeedOne slides={slides} start={oneAt} games={byId} favs={favs} t={t} hidden={hidden} more={more}
          onFav={(game, f) => toggleFav(game, f)} onOpen={(game, f) => setOpen({ game, file: f.file, key: f.key || '', direct: true })}
          onScene={(game, f) => setScene({ game, file: f.file, ...f.scene })} onMore={nextRound} onRestart={restart} onColumn={toColumn} onClose={onClose} />
      )}
      {open && byId.has(open.game) && (
        <Suspense fallback={null}>
          <GameGallery game={byId.get(open.game)} t={t} initialFile={open.file} initialAlbum={open.key} direct={!!open.direct} from={open.from} onClose={() => setOpen(null)} />
        </Suspense>
      )}
      {scene && (
        <Suspense fallback={null}>
          <SceneView key={`${scene.game}\n${scene.key}\n${scene.n}\n${scene.file}`} game={{ id: scene.game }} t={t} album={{ key: scene.key }} n={scene.n} title={scene.title}
            atFile={scene.file} speed={speed} hidden={hidden} onClose={() => setScene(null)} />
        </Suspense>
      )}
    </div>,
    document.body,
  );
};

export default PictureFeed;
