import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLayer } from '../layers';
import { useKeydown } from '../useKeydown';
import { useCoversHidden } from '../coversHidden';
import { errorText, httpError } from '../apiError';
import { saveFav } from '../favSave';
import { Lost, loadPicture, usePictureRetry } from '../galleryNet';
import PictureNote from './PictureNote';
import StateView from './StateView';
import { IconClose, IconChevronLeft, IconChevronRight, IconHeart, IconExpand, IconShuffle, IconPlay, IconPause, IconFilm, IconLoop, IconSimilar, IconScene, IconSlides, IconDrift, IconSound, IconMute, IconFillHeight, IconBan } from './icons';
import { CANVAS_PIC, STEPS, readStep, writeStep, shuffled, useZoom, useGalleryImage, similarPictures, useAutoHide, useFill } from '../galleryView';
import { live, deviceOn, useDeviceViewer, makeStill, markFailed, useDeviceStill, makePlayer, asPicture } from '../galleryDevice';
import { containIn } from '../sceneFold';
import MetaLine from './MetaLine';
import { tipOf } from '../richTip';
import { VideoSeek, FrameSeek } from './VideoSeek';
import { useVideoControl } from '../videoControl';
import FilmBar from './FilmBar';
import { useFilmOn, setFilmOn, useGallerySound, useFilmMotion, useFilmSound, nextFilmItem, FILM_FADE_MS } from '../film';
import { useLookMark, tasteMark } from '../tasteLog';
import { FRAME_PICKS } from '../framePicks';
import { useFadeEdges } from '../fadeEdges';
import { useKeepAwake } from '../keepAwake';
import { useBrokenMark } from '../brokenFrame';
import ViewerMore from './ViewerMore';
import { BAR_PHONE, fitBar, nextStep, wordW, ICON_W } from '../viewerBar';
import { useMedia } from '../useMedia';
import TileCap from './TileCap';
import { playLength, frameAt, delayAt, timingOf, RETRY_MS } from '../animTiming';
import { galleryUrl } from '../apiUrl';

// «Дальше похожие» и кадр, на котором цепочку остановили, — как в GameGallery
const DriftView = lazy(() => import('./DriftView'));
const GameGallery = lazy(() => import('./GameGallery'));
// «Смотреть сцену» кадра (Enter): плеер тот же, что в галерее; тяжёлый, грузится, когда понадобился
const SceneView = lazy(() => import('./SceneView'));

const isVideo = (f) => /\.(webm|mp4|m4v|ogv)$/i.test(f || '');
const api = galleryUrl;
// Сколько кадров анимации грузим вперёд (как в GameGallery)
const PRELOAD = 8;

// «Избранное»: картинки и ролики, отмеченные сердечком в галереях разных игр (GameGallery), — одним альбомом.
// Можно смотреть по одной игре, показом с таймером (по порядку или вперемешку), на весь экран. Ролик со звуком
// в показе играет до конца, петля, анимация и картинка — сколько выбрано секунд. Анимация из кадров, отмеченная
// целиком (frames, fps), играет сама. q — слова из строки окна «Галерея» (LibraryGallery): оставляют игры с таким названием; field — сама
// строка, когда она не в шапке страницы; onClearQ — «Сбросить» под пустым ответом
const FavoritesGallery = ({ games, t, q = '', onClearQ = null, field = null, tabs = null, onFeed = null, onClose }) => {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [fullSrc, setFullSrc] = useState('');     // адрес картинки, которая в просмотре догрузилась целиком
  const [onView, setOnView] = useState('');       // открытое уже на экране (ключ): только теперь очередь соседей
  const [reload, setReload] = useState(0);
  const [only, setOnly] = useState('');          // игра; '' — все
  const [view, setView] = useState(null);        // номер в показываемом списке
  const [playing, setPlaying] = useState(false);
  const [step, setStep] = useState(readStep);
  const pickStep = (s) => { setStep(s); writeStep(s); };
  const hidden = useCoversHidden();
  const rootRef = useRef(null);
  const chipsRef = useRef(null);   // ряд чипов игр: на телефоне листается вбок, край затухает
  const viewRef = useRef(null);
  const touch = useRef(null);
  // Картинки готовит это устройство (Настройки, galleryDevice.js) — выбор на всё время окна
  const [dev] = useState(deviceOn);
  const [animBroken, setAnimBroken] = useState(() => new Set());   // анимации, которые плеер устройства не доиграл: кадрами, как раньше
  const [, setRedo] = useState(0);

  useEffect(() => {
    let alive = true;
    // film=1 — у кадров сцена и рамка лица для «Как кино» и «Дальше похожие» (сервер считает их только по этой просьбе). Без отбора
    // (framePicks.js) не просим: у кадров нет film, и кино с цепочкой не предлагаются
    fetch(FRAME_PICKS ? '/api/favorites?film=1' : '/api/favorites')
      .then((r) => r.json().then((d) => { if (!r.ok) throw httpError(r, d); return d; }))
      .then((d) => { if (alive) setItems(Array.isArray(d) ? d : []); })
      .catch((e) => { if (alive) setError(errorText(t, e)); });
    return () => { alive = false; };
  }, [t, reload]);

  const titleOf = useMemo(() => {
    const map = new Map(games.map((g) => [g.id, g.displayTitle || g.title || g.id]));
    return (id) => map.get(id) || id;
  }, [games]);
  // Слова строки — по названию игры; чипы игр и счёт считаются уже по отобранному
  const [kept, found] = useMemo(() => {
    const w = q.trim().toLocaleLowerCase();
    return [w ? (items || []).filter((it) => titleOf(it.game).toLocaleLowerCase().includes(w)) : items || [], !!w];
  }, [items, q, titleOf]);
  // Игры с избранным — чипами, по числу отмеченного
  const byGame = useMemo(() => {
    const count = new Map();
    for (const it of kept) count.set(it.game, (count.get(it.game) || 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1]);
  }, [kept]);
  useFadeEdges(chipsRef, [byGame.length]);
  // Вперемешку (galleryView.js, shuffled)
  const [order, setOrder] = useState(null);     // ключи в перемешанном порядке
  const keyOf = (it) => `${it.game}\n${it.file}`;
  const list = useMemo(() => {
    const base = kept.filter((it) => !only || it.game === only);
    if (!order) return base;
    const rank = new Map(order.map((k, i) => [k, i]));
    return [...base].sort((a, b) => (rank.get(keyOf(a)) ?? 0) - (rank.get(keyOf(b)) ?? 0));
  }, [kept, only, order]);
  const toggleShuffle = () => {
    setOrder(order ? null : shuffled((items || []).map(keyOf)));
    setView(null);
  };

  const current = view !== null ? list[view] : null;
  // Окно просмотра «Избранного» — само окно, а не вкладка с сеткой: закрыли его — устройство отпускает разобранные слои
  useDeviceViewer(dev && view !== null);
  // Ролик со звуком — под своим плеером (пауза, звук, перемотка), а не системными <video controls>; петля плеера не имеет
  const [attachVideo, vid] = useVideoControl();
  const plain = !!current && isVideo(current.file) && current.kind !== 'animation';
  // «Как кино»: годный кадр — тот, у которого сервер дал рамку (film: [] или [x, y, w, h]); остальные показ пропускает
  const filmItem = (it) => Array.isArray(it.film) && !it.frames && !isVideo(it.file);
  const filmOn = useFilmOn();
  const soundOn = useGallerySound();
  const filmable = list.some(filmItem);
  const filmActive = playing && filmable && filmOn;
  // Экран не гаснет, пока кадры листаются сами (keepAwake.js); своего звука у показа нет, когда выключен «Как кино» или его звук
  useKeepAwake(playing && !!current, !(filmActive && soundOn));
  const [drift, setDrift] = useState(null);
  const [landed, setLanded] = useState(null);
  const [scene, setScene] = useState(false);          // плеер сцены открытого кадра (Enter, кнопка «Смотреть сцену»)
  const go = (dir) => setView((v) => (v === null || !list.length ? v : (v + dir + list.length) % list.length));
  // Показ в кино идёт по годным кадрам; дошли до самих себя или годных нет — как обычный. Листание рукой кино не касается
  const advance = () => setView((v) => {
    if (v === null || !list.length) return v;
    const to = filmActive ? nextFilmItem(list, v, filmItem) : null;
    return to !== null ? to : (v + 1) % list.length;
  });
  const close = () => {
    // Сетка возвращается к плитке кадра, на котором закрыли (не к той, с которой открыли): фокус и прокрутка. Снятый сердечком кадр
    // из списка уходит — тогда на его месте встаёт следующая плитка
    const at = view;
    const key = current ? keyOf(current) : '';
    setPlaying(false); setView(null); flushDropped();
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    if (at !== null) requestAnimationFrame(() => requestAnimationFrame(() => {
      const tiles = [...document.querySelectorAll('.favorites .gallery-grid .gallery-tile')];
      const tile = tiles.find((x) => x.dataset.fkey === key) || tiles[Math.min(at, tiles.length - 1)];
      if (!tile) return;
      tile.focus({ preventScroll: true });
      tile.scrollIntoView({ block: 'center', behavior: 'auto' });
    }));
  };

  // Анимация из кадров: по кругу в своём темпе. Следующий кадр — когда браузер его загрузил (кадры из слоёв сервер
  // склеивает не сразу): без ожидания она мигала бы пустыми кадрами. Вперёд грузим PRELOAD кадров, не все сотни разом
  const [frame, setFrame] = useState({ of: null, i: 0 });
  const frameNo = frame.of === current ? frame.i : 0;
  const asked = useRef(new Set());
  const loaded = useRef(new Set());
  // Кадры (адреса), которые не пришли и после повторов: анимация идёт мимо них, как в GameGallery
  const lost = useRef(new Lost());
  const [animLost, setAnimLost] = useState(null);   // анимация встала: { key, why } — не приходит ни один кадр впереди
  const [round, setRound] = useState(0);            // «Ещё раз»: анимация — сначала
  // Ушли к другой картинке — забыто: вернутся — анимация начнётся сначала
  if (animLost && animLost.key !== (current ? keyOf(current) : '')) setAnimLost(null);
  const pos = useRef(0);          // показ, на котором стоит анимация: полоса двигает его, таймер идёт от него
  const held = useRef(false);     // полосу тянут — таймер стоит
  // pos и frame.i — номер показа: у анимации Drill кадры идут в своём порядке, с повторами и своими задержками (seq, delays:
  // animTiming.js); без них показ и есть кадр, темп — fps
  // Анимация из кадров в режиме «это устройство» — на холсте, плеером устройства (ниже); этот таймер — для пути сервера
  const onCanvas = dev && !!current?.frames?.length && !animBroken.has(keyOf(current));
  useEffect(() => {
    const frames = current?.frames;
    if (!frames || onCanvas) return undefined;
    const len = playLength(current, frames.length);
    const url = (k) => api(current.game, 'image', frames[frameAt(current, k % len)]);
    // Ушли дальше или закрыли — недогруженные кадры не нужны
    const ctl = new AbortController();
    const want = (k) => {
      const u = url(k);
      if (asked.current.has(u) || lost.current.early(u)) return;
      asked.current.add(u);
      loadPicture(u, { signal: ctl.signal }).then(() => { loaded.current.add(u); lost.current.delete(u); }, (err) => {
        asked.current.delete(u);
        if (err?.name !== 'AbortError') lost.current.add(u, err?.why);
      });
    };
    lost.current.again();
    const ahead = (from) => { for (let k = 0; k < Math.min(len, PRELOAD); k++) want(from + k); };
    ahead(0);
    pos.current = 0;
    held.current = false;
    // Таймер — на каждый показ заново: задержка у показов своя. row — какие кадры пропали подряд
    let timer = 0;
    let row = [];
    const wait = () => delayAt(current, pos.current, current.fps || 8, len);
    const tick = () => {
      // Полосу тянут — стоим. После перемотки впереди могут быть ещё не запрошенные кадры: просим их (повторно не уйдёт — asked).
      // Пока стоим, проверяем часто (RETRY_MS): задержка показа бывает долгой
      let moved = false;
      if (!held.current) {
        const next = url(pos.current + 1);
        if (lost.current.has(next)) {
          // Пропал один кадр — прежний стоит за него; столько подряд, сколько просим заранее, — это связь: стоим и говорим об этом
          row.push(next);
          if (row.length >= Math.min(len, PRELOAD) - 1) { setAnimLost({ key: keyOf(current), why: lost.current.why(row) }); return; }
          pos.current = (pos.current + 1) % len; ahead(pos.current); moved = true;
        } else if (!loaded.current.has(next)) ahead(pos.current);
        else { row = []; pos.current = (pos.current + 1) % len; ahead(pos.current); setFrame({ of: current, i: pos.current }); moved = true; }
      }
      timer = setTimeout(tick, moved ? wait() : Math.min(wait(), RETRY_MS));
    };
    timer = setTimeout(tick, wait());
    return () => { clearTimeout(timer); ctl.abort(); };
  }, [current, onCanvas, round]);
  const shownFile = current?.frames ? current.frames[frameAt(current, frameNo)] : current?.file;
  // Картинка на экране появляется после img.decode() и плывёт наплывом; на телефоне идёт за пальцем (galleryView.js).
  // Кадры анимации сменяются как в GIF, без наплыва. На устройстве (useDeviceStill): пока готовится, на экране прежняя, у первой —
  // миниатюра; не вышло — сервер. Анимация, которую плеер устройства не доиграл (animBroken), — целиком путь сервера: его кадры
  // таймер выше берёт с сервера
  const stillFile = current && !isVideo(current.file) && !onCanvas ? shownFile : '';
  const devStill = useDeviceStill(current?.game, stillFile, dev && !current?.frames);
  const ready1 = !stillFile ? '' : devStill === null ? api(current.game, 'image', stillFile) : devStill;
  const [lastPic, setLastPic] = useState('');
  if (!stillFile) { if (lastPic) setLastPic(''); } else if (ready1 && ready1 !== lastPic) setLastPic(ready1);
  const holder = stillFile && !ready1 && !lastPic ? api(current.game, 'thumb', stillFile) : '';
  // Без картинки (ролик, холст, окно закрыто) — пусто сразу: lastPic в этом же проходе ещё прежний
  const wantSrc = onCanvas ? `${CANVAS_PIC}${keyOf(current)}` : stillFile ? ready1 || lastPic || holder : '';
  // Готовые устройством соседи (для ленты свайпа): «игра\nфайл» → адрес blob:
  const devUrls = useRef(new Map());
  const neighbor = (dir) => {
    if (view === null || list.length < 2) return null;
    const it = list[(view + dir + list.length) % list.length];
    return isVideo(it.file) ? '' : dev ? live(devUrls.current.get(keyOf(it))) || api(it.game, 'thumb', it.file) : api(it.game, 'image', it.file);
  };
  const { shown, swipe, took } = useGalleryImage(wantSrc, viewRef, { instant: !!current?.frames, neighbor, go, blocked: () => zoom.blocks(), fade: filmActive ? FILM_FADE_MS : undefined });
  // Картинка с сервера не пришла — ещё попытки, потом строка «Ещё раз» (galleryNet.js); пропавшие кадры анимации обходит таймер выше
  const fullUrl = stillFile && !current.frames ? api(current.game, 'image', stillFile) : '';
  const picTry = usePictureRetry(fullUrl && shown === fullUrl ? fullUrl : '', () => setOnView(keyOf(current)));
  const picWhy = picTry.why || (current && animLost?.key === keyOf(current) ? animLost.why : '');
  const picAgain = () => {
    if (picTry.why) { picTry.again(); return; }
    setAnimLost(null);
    setAnimBroken((set) => { const next = new Set(set); next.delete(keyOf(current)); return next; });
    setRound((n) => n + 1);
  };
  // Ctrl + колесо и щипок — к курсору; простое колесо не листает и не увеличивает (тачпад пролистал бы десяток кадров)
  // content — где кадр внутри окна: сдвиг «Заполнить» не уводит за картинку
  const zoom = useZoom(shown && current ? (current.frames ? `${current.game}\n${current.file}` : shown) : '', viewRef, {
    wheel: 'ctrl', keys: !drift && !landed, content: (el) => (el.naturalWidth ? containIn(el, el.naturalWidth, el.naturalHeight) : null),
  });
  // «Заполнить» (galleryView.js, useFill): размер кадра и окна — с загрузки картинки и при повороте телефона
  const [seen, setSeen] = useState(null);
  const measure = (el) => { const v = viewRef.current; if (v && el?.naturalWidth) setSeen({ src: el.getAttribute('src') || el.currentSrc, nat: { w: el.naturalWidth, h: el.naturalHeight }, win: { w: v.clientWidth, h: v.clientHeight } }); };
  useEffect(() => {
    const onSize = () => { const el = viewRef.current?.querySelector(':scope > img:not(.gallery-layer), :scope > canvas.gallery-canvas'); if (el?.complete) measure(el); };
    window.addEventListener('resize', onSize);
    return () => window.removeEventListener('resize', onSize);
  }, []);
  const fill = useFill(zoom, { canFill: !!current && !isVideo(current.file) && !!shown, seen: seen?.src === shown ? seen : null, face: current?.film });
  // Панель прячется сама, как в галерее игры (useAutoHide); касание, вернувшее её, картинку не листает
  const ui = useAutoHide(viewRef, { on: !!current, hold: plain });

  // Плеер устройства на холсте (onCanvas): свой на каждую анимацию; показ, который он нарисовал, — на полосе. Холст — в ref увеличения
  const playerRef = useRef(null);
  const [painted, setPainted] = useState('');     // анимация, у которой на холсте уже есть кадр: миниатюра под ним больше не нужна
  useEffect(() => {
    const el = zoom.props.ref.current;
    if (!onCanvas || !(el instanceof HTMLCanvasElement)) return undefined;
    const it = current;
    const name = `${CANVAS_PIC}${keyOf(it)}`;
    const c = asPicture(el, name);
    let first = true;
    held.current = false;
    const p = makePlayer(c, it.game, {
      files: it.frames, ...timingOf(it), fps: it.fps || 8, w: it.w, h: it.h,
      onFrame: (i, at) => {
        if (first) { first = false; setPainted(name); setOnView(keyOf(it)); measure(c); }
        pos.current = at;
        setFrame({ of: it, i: at });
      },
      onError: () => setAnimBroken((set) => new Set(set).add(keyOf(it))),
    });
    playerRef.current = p;
    p.play();
    return () => {
      p.destroy();
      if (playerRef.current === p) playerRef.current = null;
      c.width = 0;
      c.height = 0;
    };
  }, [current, onCanvas]); // eslint-disable-line react-hooks/exhaustive-deps

  const [moreOpen, setMoreOpen] = useState(false);   // открыто «⋯»: показ ждёт, иначе строка меню досталась бы следующему кадру
  // Показ: картинка и петля — step секунд, ролик со звуком — до конца (onEnded ниже)
  useEffect(() => {
    if (!playing || !current || (isVideo(current.file) && current.kind !== 'animation')) return undefined;
    // Скрыли (H, два пальца) или увеличили — показ в кино стоит, вернули — идёт с полного шага
    if (moreOpen || (filmActive && (hidden || zoom.zoomed))) return undefined;
    const timer = setTimeout(advance, step * 1000);
    return () => clearTimeout(timer);
  }, [playing, current, step, filmActive, hidden, zoom.zoomed, moreOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Кино на этом кадре: наезд на лицо и звук его сцены (после useGalleryImage — ему нужен слой прежнего кадра)
  const frameFilm = filmActive && !!current && filmItem(current);
  useFilmMotion(viewRef, { on: frameFilm && !zoom.zoomed && !hidden, face: current?.film, ms: step * 1000 + FILM_FADE_MS, src: shown });
  const filmSound = useFilmSound({ on: frameFilm && soundOn && !hidden, load: frameFilm, game: current?.game || '', scene: frameFilm ? current.scene : null, file: current?.file || '' });
  // Журнал вкуса (tasteLog.js): кадр открыт и смотрят его, а не листают показом или цепочкой; кадр, снятый сердечком, уже не «в избранном»
  useLookMark(current?.game || '', current?.file || '', !!current && !isVideo(current.file) && !current.frames && !playing && !hidden && !drift && !landed);

  // Нажатие листает вперёд, быстрые нажатия — тоже; увеличивают Ctrl+колесо, щипок и «+»/«−» (как в GameGallery)
  const lastTap = useRef(0);
  const pictureClick = (e) => {
    e.stopPropagation();
    if (ui.firstTap()) return;
    const now = performance.now();
    const dbl = now - lastTap.current < 320;
    lastTap.current = now;
    // «Заполнить»: сдвиг пальцем вбок — это сдвиг; чистое нажатие листает, как всегда
    if (zoom.blocks() && !(fill.on && zoom.zoomed && !zoom.moved())) { if (dbl && zoom.zoomed) zoom.reset(); return; }
    go(1);
  };

  // Следующие картинки — заранее, но после открытой: пока её нет на экране, соседи не просятся (как в GameGallery)
  useEffect(() => {
    if (view === null || !current || (!isVideo(current.file) && onView !== keyOf(current))) return undefined;
    const ctl = new AbortController();
    const { signal } = ctl;
    // Два вперёд и один назад; раскодированы заранее — к показу кадр готов
    const decode = (url) => { loadPicture(url, { signal, waits: [] }).catch(() => {}); };
    [list[view + 1], list[view + 2], list[view - 1]].filter((it) => it && !isVideo(it.file)).forEach((it) => {
      if (!dev) { decode(api(it.game, 'image', it.file)); return; }
      // На устройстве: анимации — первым кадром, как в сетке; не вышло — с сервера
      const f = it.frames?.[0] || it.file;
      makeStill(it.game, f, { priority: 'low', signal }).then((url) => { devUrls.current.set(keyOf(it), url); decode(url); }, (err) => { if (err?.name !== 'AbortError') decode(api(it.game, 'image', f)); });
    });
    // Ушли дальше — недогруженное обрываем, быстрое листание не копит запросов. Не сразу: среди него может быть та, что открыли, — её
    // работу в этом же проходе подхватывает экран
    return () => { setTimeout(() => ctl.abort(), 0); };
  }, [view, list, onView]); // eslint-disable-line react-hooks/exhaustive-deps

  // Сердечко открытого кадра (кнопка и P) переключается туда и обратно: снятый кадр остаётся в просмотре с пустым сердечком, и
  // случайное P исправляется вторым P. Из списка снятые уходят, когда просмотр закрыт
  const [dropped, setDropped] = useState(() => new Set());
  // Снятые — ещё и в ref: быстрое P, P должно видеть итог первого нажатия, а не прежний снимок состояния
  const droppedRef = useRef(dropped);
  // Сердечки в пути: ключ → запрос. Второе нажатие того же ждёт его конца (иначе P, P шлют два DELETE, а ответы могут прийти в обратном порядке)
  const favBusy = useRef(new Map());
  const toggleFav = (it) => {
    const k = keyOf(it);
    if (favBusy.current.has(k)) return;
    const off = !droppedRef.current.has(k);
    // Ждём не вечно: у запроса есть срок, а не вышло — скажет тост (favSave.js)
    favBusy.current.set(k, saveFav(t, !off, { game: it.game, file: it.file, kind: it.kind, ...(it.frames ? { frames: it.frames, fps: it.fps, ...timingOf(it) } : {}) })
      .then((r) => {
        if (!r.ok) return;
        const next = new Set(droppedRef.current);
        if (off) next.add(k); else next.delete(k);
        droppedRef.current = next;
        setDropped(next);
      })
      .finally(() => { favBusy.current.delete(k); }));
  };
  // Закрыли просмотр — снятые кадры уходят из списка. Сердечко ещё в пути (P и сразу Esc) — сначала его ответ, иначе список
  // разойдётся с сервером
  const flushDropped = () => {
    const run = () => {
      const gone = droppedRef.current;
      if (!gone.size) return;
      const rest = (items || []).filter((x) => !gone.has(keyOf(x)));
      setItems(rest);
      droppedRef.current = new Set();
      setDropped(droppedRef.current);
      if (only && !rest.some((x) => x.game === only)) setOnly('');
    };
    if (favBusy.current.size) Promise.all(favBusy.current.values()).then(run); else run();
  };
  // «Смотреть сцену»: ролик и показ ждут, пока плеер закрыт
  const watchScene = () => {
    if (!current?.scene) return;
    setPlaying(false);
    document.querySelectorAll('.gallery-view video').forEach((v) => v.pause());
    setScene(true);
  };
  // Панель на телефоне — не больше пяти кнопок в одну строку (viewerBar.js), остальное в «Ещё»
  const phone = useMedia(BAR_PHONE);
  const brokenMark = useBrokenMark();
  const fullscreen = () => {
    const el = viewRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    else el.requestFullscreen?.().catch(() => {});
  };

  useKeydown((e) => {
    if (view === null || drift || landed || scene) return;
    // Полоса перемотки ролика разбирает ←/→ и пробел сама; в меню «Ещё» пробел и Enter — его строк
    if (e.target instanceof Element && e.target.closest('.vseek, .viewer-more .modal-more-list')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'ArrowRight') go(1);
    else if (e.key === 'ArrowLeft') go(-1);
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); setPlaying(false); setView(e.key === 'End' ? list.length - 1 : 0); }
    // Пробел: у ролика под плеером — его пауза, у остальных — показ
    else if (e.key === ' ') { e.preventDefault(); if (plain) vid.toggle(); else setPlaying((p) => !p); }
    // F — весь экран и обратно, как в плеере сцены; там, где браузер так не умеет (iPhone), клавиши нет
    else if (e.code === 'KeyF' && !e.repeat && document.fullscreenEnabled) { e.preventDefault(); fullscreen(); }
    // Enter на кадре со сценой — «Смотреть сцену»; на кнопке, ссылке и в поле Enter — их
    else if (e.key === 'Enter' && !e.repeat && list[view]?.scene && !(e.target instanceof Element && e.target.closest('button, a, input, select, textarea, [role="button"]'))) { e.preventDefault(); watchScene(); }
    // P — сердечко открытого кадра (как кнопка-сердце), второе нажатие возвращает; по коду клавиши, чтобы работало и в русской раскладке
    else if (e.code === 'KeyP' && !e.repeat && list[view]) { e.preventDefault(); toggleFav(list[view]); }
  });

  useLayer(rootRef, onClose);
  useLayer(viewRef, close, { active: !!current, focus: 'self' });

  const ready = items !== null;
  // Нижняя панель — та же, что в галерее игры (GameGallery, viewerBar.js): слева «Сцена», «Показ» и его секунды, справа «Заполнить» или звук
  // кино, сердце, на компьютере «На весь экран», «Ещё» крайней. На телефоне не больше пяти кнопок; пока идёт показ, первыми — он и секунды
  const barLeft = !current ? [] : [
    current.scene && { key: 'scene', rank: playing ? 2 : 0, w: wordW(t.scene.watch_short) },
    { key: 'show', rank: playing ? 0 : 1, w: wordW(t.favs_show) },
    playing && { key: 'step', rank: 1, w: ICON_W },
  ].filter(Boolean);
  const slot = !current ? '' : filmActive ? 'film' : fill.show ? 'fill' : '';
  const full = !phone && document.fullscreenEnabled;
  const barMenu = !current ? [] : [
    playing && filmable && { key: 'film', group: 0, icon: IconFilm, label: t.film.label, checked: filmOn, keep: true },
    !playing && filmItem(current) && { key: 'drift', group: 0, icon: IconDrift, label: t.drift.go },
    slot === 'film' && fill.show && { key: 'fill', group: 0, icon: IconFillHeight, label: t.scene.fill, checked: zoom.zoomed },
    phone && document.fullscreenEnabled && { key: 'full', group: 0, icon: IconExpand, label: t.favs_fullscreen, hint: 'F' },
    !isVideo(current.file) && { key: 'similar', group: 1, icon: IconSimilar, label: t.pics_similar },
    brokenMark.can && !isVideo(current.file) && !current.frames && current.kind === 'cg' && { key: 'broken', group: 2, icon: IconBan, label: t.broken_frame, disabled: brokenMark.busy },
  ].filter(Boolean);
  const fit = fitBar(barLeft, (slot ? 1 : 0) + 1, barMenu.length, phone);
  const barAway = !current ? [] : [
    current.scene && !fit.keep.has('scene') && { key: 'scene', group: 0, icon: IconScene, label: t.scene.watch, hint: 'Enter' },
    !fit.keep.has('show') && { key: 'show', group: 0, icon: playing ? IconPause : IconSlides, label: t.favs_show },
  ].filter(Boolean);
  const barItems = [...barAway, ...barMenu].sort((a, b) => a.group - b.group);
  const barAct = (key) => {
    if (key === 'scene') watchScene();
    else if (key === 'show') setPlaying((p) => !p);
    else if (key === 'film') setFilmOn(!filmOn);
    else if (key === 'drift') { tasteMark('similar', current.game, current.file); setPlaying(false); setDrift({ game: current.game, file: current.file, title: titleOf(current.game), scene: current.scene, film: current.film }); }
    else if (key === 'fill') fill.toggle();
    else if (key === 'full') fullscreen();
    else if (key === 'similar') similarPictures(current.game, current.file);
    else if (key === 'broken') {
      const gone = keyOf(current);
      brokenMark.mark(current.game, current.file, () => {
        setItems((prev) => (prev || []).filter((it) => keyOf(it) !== gone));
        setView(list.length <= 1 ? null : view >= list.length - 1 ? 0 : view);
      });
    }
  };
  return createPortal(
    <div ref={rootRef} className={`gallery favorites${tabs ? ' lib-tab' : ''}${hidden ? ' covers-hidden' : ''}`} role="dialog" aria-modal="true" aria-label={t.favs_title} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
      <div className="gallery-head">
        {tabs || <h2>{t.favs_title}</h2>}
        <button type="button" className="gallery-close" onClick={onClose} aria-label={t.close} data-tip={t.close}><IconClose /></button>
        {field && <div className="pics-search">{field}</div>}
        {byGame.length > 1 && (
          <div ref={chipsRef} className="gallery-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={!only} className={`chip${!only ? ' active' : ''}`} onClick={() => setOnly('')}>{t.favs_all} {kept.length}</button>
            {byGame.map(([id, n]) => (
              <button key={id} type="button" role="tab" aria-selected={only === id} className={`chip${only === id ? ' active' : ''}`} onClick={() => setOnly(id)}>{titleOf(id)} {n}</button>
            ))}
          </div>
        )}
        {ready && list.length > 0 && (
          <div className="fav-tools">
            <button type="button" className="gallery-play" onClick={() => { setView(0); setPlaying(true); }}><IconSlides /> {t.favs_show}</button>
            <button type="button" className="gallery-play" aria-pressed={!!order} onClick={toggleShuffle}><IconShuffle /> {t.favs_shuffle}</button>
          </div>
        )}
      </div>

      {error && <StateView kind="error" title={error} onRetry={() => { setError(''); setReload((n) => n + 1); }} retryLabel={t.retry} />}
      {ready && !error && list.length === 0 && (found
        ? <StateView title={t.head_search.none}>{onClearQ && <button type="button" className="shelf-all line-more" onClick={onClearQ}>{t.search_clear}</button>}</StateView>
        : (
          <StateView title={t.favs_empty_title} hint={t.favs_empty}>
            {onFeed && <button type="button" className="state-action feed-state-btn" onClick={onFeed}>{t.favs_to_feed}</button>}
          </StateView>
        ))}

      {ready && list.length > 0 && (
        <div className="gallery-grid">
          {list.map((it, i) => (
            <div key={keyOf(it)} className="tile-cell">
              <button type="button" data-fkey={keyOf(it)} className={`gallery-tile ${it.kind}`} aria-label={only ? undefined : titleOf(it.game)} onClick={() => { setPlaying(false); setView(i); }}>
                <img src={api(it.game, 'thumb', it.file)} alt="" loading="lazy" />
                {(isVideo(it.file) || it.kind === 'animation') && <span className="tile-badges"><span className={`gallery-badge ${it.kind}`}>{it.kind === 'animation' ? <IconLoop /> : <IconFilm />}</span></span>}
              </button>
              {!only && <TileCap name={titleOf(it.game)} />}
            </div>
          ))}
        </div>
      )}

      {current && (
        <div
          ref={viewRef} className={`gallery-view${plain || current.frames?.length >= 2 ? ' has-vseek' : ''}${filmActive ? ' film' : ''}${ui.off ? ' ui-off' : ''}`} role="dialog" aria-modal="true" aria-label={t.gallery_viewer} tabIndex={-1} onClick={close} {...swipe}
          onTouchStart={(e) => { touch.current = e.touches[0].clientX; }}
          onTouchEnd={(e) => {
            // Уже пролистано за пальцем (useGalleryImage): второй раз не листаем, а нажатие после жеста отменяем
            if (took()) { e.preventDefault(); return; }
            if (e.target.closest?.('.vseek') || zoom.blocks()) return;
            const dx = e.changedTouches[0].clientX - (touch.current ?? e.changedTouches[0].clientX);
            if (Math.abs(dx) > 40) { e.preventDefault(); go(dx < 0 ? 1 : -1); }
          }}
        >
          {isVideo(current.file) ? (
            current.kind === 'animation'
              ? <video key={current.file} src={api(current.game, 'video', current.file)} autoPlay loop muted playsInline onClick={(e) => { e.stopPropagation(); go(1); }} />
              : <video key={current.file} src={api(current.game, 'video', current.file)} ref={attachVideo} autoPlay playsInline onClick={(e) => { e.stopPropagation(); vid.toggle(); }} onEnded={() => { if (playing) go(1); }} />
          ) : onCanvas ? (
            // Анимация на холсте плеера устройства: тот же ящик и увеличение, что у картинки; до первого кадра — миниатюра из сетки
            <canvas
              key={keyOf(current)} {...zoom.props} className="gallery-canvas"
              style={painted === `${CANVAS_PIC}${keyOf(current)}` ? zoom.props.style
                : { ...zoom.props.style, backgroundImage: `url("${api(current.game, 'thumb', current.file)}")`, backgroundPosition: 'center', backgroundSize: 'contain', backgroundRepeat: 'no-repeat' }}
              onClick={pictureClick}
            />
          ) : (
            <img
              key={current.frames ? current.file : picTry.n ? `${shown}#${picTry.n}` : shown} src={shown} alt="" {...zoom.props}
              // Миниатюра из сетки лежит под картинкой, пока та грузится целиком; снимаем по загрузке (прозрачная иначе просвечивала бы)
              style={shown === wantSrc && shownFile === current.file && fullSrc !== shown
                ? { ...zoom.props.style, backgroundImage: `url("${api(current.game, 'thumb', current.file)}")`, backgroundPosition: 'center', backgroundSize: 'contain', backgroundRepeat: 'no-repeat' }
                : zoom.props.style}
              // Кадры анимации сменяются в одном img: пропавший оставил бы его пустым (galleryNet.js, pic-lost)
              onLoad={(e) => { e.currentTarget.classList.remove('pic-lost'); setFullSrc(shown); if (shown === ready1) setOnView(keyOf(current)); if (shown !== holder) measure(e.currentTarget); }}
              // Приготовленная устройством не открылась (браузер не разобрал файл) — эта картинка с сервера
              onError={(e) => { if (dev && shown === devStill) { markFailed(current.game, stillFile); setRedo((n) => n + 1); } else picTry.failed(e.currentTarget); }}
              onClick={pictureClick}
            />
          )}
          <PictureNote t={t} why={picWhy} onAgain={picAgain} />
          <button type="button" className="lightbox-nav prev" aria-label={t.shelf_prev} onClick={(e) => { e.stopPropagation(); go(-1); }}><IconChevronLeft /></button>
          <button type="button" className="lightbox-nav next" aria-label={t.shelf_next} onClick={(e) => { e.stopPropagation(); go(1); }}><IconChevronRight /></button>
          <div className="gallery-bar fav-bar" onClick={(e) => e.stopPropagation()}>
            {plain && <VideoSeek el={vid.el} onSeek={vid.seek} onToggle={vid.toggle} label={t.gallery_sounds.seek} />}
            {current.frames?.length >= 2 && (
              <FrameSeek index={frameNo} count={playLength(current, current.frames.length)} label={t.gallery_sounds.seek}
                onSeek={(i) => { held.current = true; pos.current = i; setFrame({ of: current, i }); playerRef.current?.pause(); playerRef.current?.seek(frameAt(current, i), i); }}
                onCommit={() => { held.current = false; playerRef.current?.play(); }} />
            )}
            {plain && (
              <>
                <button type="button" className="gallery-play bar-vctl" onClick={vid.toggle} aria-label={vid.paused ? t.gallery_play : t.gallery_pause} data-tip={vid.paused ? t.gallery_play : t.gallery_pause}>
                  {vid.paused ? <IconPlay /> : <IconPause />}
                </button>
                <button type="button" className="gallery-play bar-vctl" aria-pressed={!vid.muted} onClick={vid.toggleMute} aria-label={vid.muted ? t.gallery_sound_on : t.gallery_sound_off} data-tip={vid.muted ? t.gallery_sound_on : t.gallery_sound_off}>
                  {vid.muted ? <IconMute /> : <IconSound />}
                </button>
              </>
            )}
            {/* Название игры — на компьютере в панели; на телефоне — шапка листа «Ещё» */}
            <MetaLine className="fav-where" parts={[titleOf(current.game)]} />
            <div className="bar-btns">
              {fit.keep.has('scene') && <button type="button" className="gallery-play" onClick={watchScene}><IconScene /> {phone ? t.scene.watch_short : t.scene.watch}</button>}
              {fit.keep.has('show') && (
                <button type="button" className="gallery-play" aria-pressed={playing} onClick={() => setPlaying((p) => !p)}>
                  {playing ? <IconPause /> : <IconSlides />} {t.favs_show}
                </button>
              )}
              {/* Секунды показа — одной кнопкой: нажатие меняет 3 → 5 → 10 → 20 */}
              {fit.keep.has('step') && <button type="button" className="gallery-play fav-step on" onClick={() => pickStep(nextStep(step, STEPS))} data-tip={t.favs_step_hint}>{t.favs_step(step)}</button>}
              <span className="bar-gap" aria-hidden="true" />
              {slot === 'film' && <FilmBar t={t} sound={filmSound} title={current.scene?.title || ''} />}
              {slot === 'fill' && (
                <button type="button" className="gallery-play" aria-pressed={zoom.zoomed} aria-label={t.scene.fill} onClick={(e) => { e.stopPropagation(); e.currentTarget.blur(); fill.toggle(); }} {...tipOf(t.scene.fill, `${t.scene.fill_hint}.`)}><IconFillHeight /></button>
              )}
              <button type="button" className={`gallery-play gallery-fav${dropped.has(keyOf(current)) ? '' : ' on'}`} aria-pressed={!dropped.has(keyOf(current))} onClick={() => toggleFav(current)} aria-label={dropped.has(keyOf(current)) ? t.favs_add : t.favs_remove} data-tip={dropped.has(keyOf(current)) ? t.favs_add : t.favs_remove}><IconHeart /></button>
              {full && <button type="button" className="gallery-play" onClick={fullscreen} aria-label={t.favs_fullscreen} data-tip={t.favs_fullscreen}><IconExpand /></button>}
              <ViewerMore t={t} items={barItems} onPick={barAct} title={phone ? titleOf(current.game) : ''} onOpen={setMoreOpen} />
            </div>
          </div>
          {filmActive && hidden
            ? <span className="gallery-where-pos gallery-counter film-hid">{window.matchMedia?.('(pointer: coarse)').matches ? t.film.hidden_touch : <>{soundOn ? t.film.hidden_sound : t.film.hidden} <b>H</b> {t.film.back}</>}</span>
            : <span className="gallery-where-pos gallery-counter" aria-live={playing ? 'off' : 'polite'}>{t.favs_position(view + 1, list.length)}</span>}
          <button type="button" className="lightbox-close gallery-view-close" onClick={(e) => { e.stopPropagation(); close(); }} aria-label={t.gallery_back} data-tip={t.gallery_back}><IconClose /></button>
        </div>
      )}
      {scene && current?.scene && <Suspense fallback={null}><SceneView game={{ id: current.game, title: titleOf(current.game) }} t={t} album={{ key: current.scene.key, ev: current.scene.ev, script: true }} n={current.scene.n} title={current.scene.title} atFile={current.file} speed={1} hidden={hidden} onClose={() => setScene(false)} /></Suspense>}
      {drift && <Suspense fallback={null}><DriftView t={t} start={drift} onLand={(f) => { setDrift(null); setLanded(f); }} onClose={() => { setDrift(null); close(); }} /></Suspense>}
      {landed && <Suspense fallback={null}><GameGallery game={{ id: landed.game, title: landed.title }} t={t} initialFile={landed.file} direct onClose={() => setLanded(null)} /></Suspense>}
    </div>,
    document.body,
  );
};

export default FavoritesGallery;
