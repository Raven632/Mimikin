import { useEffect, useRef, useState } from 'react';
import { useLayer } from '../layers';
import { useKeydown } from '../useKeydown';
import { saveFav } from '../favSave';
import { loadPicture, usePictureRetry } from '../galleryNet';
import PictureNote from './PictureNote';
import { useCoversHidden } from '../coversHidden';
import { IconClose, IconChevronLeft, IconChevronRight, IconHeart, IconHeartLine, IconExpand, IconPause, IconScene, IconFilm, IconBan } from './icons';
import { STEPS, readStep, writeStep, useZoom, useGalleryImage, useAutoHide } from '../galleryView';
import { flash } from '../pulse';
import { tipOf } from '../richTip';
import FilmBar from './FilmBar';
import SceneView from './SceneView';
import { useFilmOn, setFilmOn, useGallerySound, useFilmMotion, useFilmSound, FILM_FADE_MS } from '../film';
import { driftBody, carried, remember } from '../drift';
import { useKeepAwake } from '../keepAwake';
import { useBrokenMark } from '../brokenFrame';
import ViewerMore from './ViewerMore';
import { BAR_PHONE, fitBar, nextStep, wordW, ICON_W } from '../viewerBar';
import { useMedia } from '../useMedia';
import { live, deviceOn, useDeviceViewer, makeStill, markFailed, useDeviceStill } from '../galleryDevice';
import { galleryUrl } from '../apiUrl';

const mine = (e) => e.stopPropagation();
const imageUrl = (game, file) => galleryUrl(game, 'image', file);

// «Дальше похожие»: слой поверх просмотра. Кадры идут сами с шагом показа, каждый следующий похож на прошлый (сервер:
// services/drift.js, только кадры строгого отбора). start — кадр, с которого нажали: { game, file, title, scene?, film? }.
// Пробел и кнопка паузы — стоп: onLand(кадр) закрывает слой и открывает этот кадр в альбоме его игры. Esc и крестик — onClose
// (обратно, откуда открыли первый кадр). Показанные кадры серверу не повторяются (drift.js, SEEN_MAX)
const DriftView = ({ t, start, onLand, onClose }) => {
  const d = t.drift;
  const [chain, setChain] = useState([start]);
  const [at, setAt] = useState(0);
  // Следующий кадр цепочки: null — спрашиваем или ещё не спрашивали, 'end' — похожих больше нет, 'off' — разбор выключен,
  // 'error' — не вышло, иначе кадр { game, file, title, scene?, film }
  const [next, setNext] = useState(null);
  const [seconds, setSeconds] = useState(readStep);
  const [favs, setFavs] = useState(() => new Map());   // игра → Set файлов с сердечком
  const [scene, setScene] = useState(false);
  const film = useFilmOn();
  const soundOn = useGallerySound();
  const hidden = useCoversHidden();
  const viewRef = useRef(null);
  const touch = useRef(null);
  // Показанные прежней цепочкой, остановленной на этом кадре: считаются показанными и здесь
  const [before] = useState(() => carried(start.game, start.file));
  const cur = chain[at];
  // Убранные кадры: если дальше кадра ещё нет, этот остаётся на экране, но кнопка уже не нужна
  const [gone, setGone] = useState(() => new Set());
  const ahead = at < chain.length - 1 ? chain[at + 1] : typeof next === 'object' && next ? next : null;
  // Картинки готовит это устройство (galleryDevice.js): кадр цепочки — адрес blob:, не вышло — сервер. «игра\nфайл» → готовый адрес
  const [dev] = useState(deviceOn);
  useDeviceViewer(dev);
  const devUrls = useRef(new Map());
  const [, setRedo] = useState(0);
  const picOf = (f) => (dev && live(devUrls.current.get(`${f.game}\n${f.file}`))) || imageUrl(f.game, f.file);

  // Следующий кадр: спрашиваем, когда стоим на последнем кадре цепочки, и сразу грузим картинку, чтобы смена не ждала
  useEffect(() => {
    if (at !== chain.length - 1 || next !== null) return undefined;
    let alive = true;
    const body = driftBody([...before.map(([game, file]) => ({ game, file })), ...chain], before.length + at);
    fetch('/api/pictures/drift', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then((r) => r.json().then((j) => ({ r, j })))
      .then(({ r, j }) => {
        if (!alive) return;
        if (r.status === 503 && j?.off) { setNext('off'); return; }
        if (!r.ok) { setNext('error'); return; }
        if (!j.next) { setNext('end'); return; }
        // Не пришла и после повторов — всё равно встаёт в цепочку: о сбое скажет сам кадр (PictureNote)
        const decode = (url) => loadPicture(url).catch(() => {}).then(() => { if (alive) setNext(j.next); });
        if (!dev) { decode(imageUrl(j.next.game, j.next.file)); return; }
        makeStill(j.next.game, j.next.file).then((url) => { devUrls.current.set(`${j.next.game}\n${j.next.file}`, url); decode(url); }, () => decode(imageUrl(j.next.game, j.next.file)));
      })
      .catch(() => { if (alive) setNext('error'); });
    return () => { alive = false; };
  }, [at, chain.length, next]); // eslint-disable-line react-hooks/exhaustive-deps

  const forward = () => {
    if (at < chain.length - 1) setAt(at + 1);
    else if (next && typeof next === 'object') { setChain([...chain, next]); setAt(at + 1); setNext(null); }
  };
  const back = () => { if (at > 0) setAt(at - 1); };
  const land = () => { remember(chain, at); onLand(cur); };

  // Увеличили картинку (колесо, щипок) — цепочка ждёт, пока смотрят
  // На устройстве: пока кадр готовится, на экране прежний (следующий обычно уже готов — его ждали, прежде чем перейти); у первого — его миниатюра
  const devStill = useDeviceStill(cur.game, cur.file, dev);
  const ready1 = !dev || devStill === null ? imageUrl(cur.game, cur.file) : devStill;
  const [lastPic, setLastPic] = useState('');
  if (ready1 && ready1 !== lastPic) setLastPic(ready1);
  const wantSrc = ready1 || lastPic || galleryUrl(cur.game, 'thumb', cur.file);
  const neighbor = (dir) => (dir > 0 ? (ahead ? picOf(ahead) : null) : at > 0 ? picOf(chain[at - 1]) : null);
  const { shown, swipe, took } = useGalleryImage(wantSrc, viewRef, {
    neighbor, go: (dir) => (dir > 0 ? forward() : back()), blocked: () => zoom.blocks(), fade: film ? FILM_FADE_MS : undefined,
  });
  // Кадр с сервера не пришёл — ещё попытки, потом строка «Ещё раз» (galleryNet.js)
  const fullUrl = imageUrl(cur.game, cur.file);
  const picTry = usePictureRetry(shown === fullUrl ? fullUrl : '');
  const zoom = useZoom(shown || '', viewRef, { wheel: 'ctrl' });
  const ui = useAutoHide(viewRef, { on: true });
  const still = hidden || zoom.zoomed || scene;
  // Кадры идут сами — экран не гаснет (keepAwake.js)
  useKeepAwake(!still && !!ahead, !(film && soundOn));
  const [moreOpen, setMoreOpen] = useState(false);   // открыто «⋯»: цепочка ждёт, иначе строка меню досталась бы следующему кадру
  useEffect(() => {
    if (still || moreOpen || !ahead) return undefined;
    const timer = setTimeout(forward, seconds * 1000);
    return () => clearTimeout(timer);
  }, [at, ahead, still, moreOpen, seconds]); // eslint-disable-line react-hooks/exhaustive-deps

  useFilmMotion(viewRef, { on: film && !still, face: cur.film, ms: seconds * 1000 + FILM_FADE_MS, src: shown });
  const sound = useFilmSound({ on: film && soundOn && !still, load: film, game: cur.game, scene: cur.scene, file: cur.file });

  // Сердечко кадра: его игры. Что уже в избранном — по разу на игру
  useEffect(() => {
    if (favs.has(cur.game)) return undefined;
    let alive = true;
    fetch(`/api/favorites?game=${encodeURIComponent(cur.game)}`).then((r) => (r.ok ? r.json() : []))
      .then((list) => { if (alive) setFavs((m) => new Map(m).set(cur.game, new Set((Array.isArray(list) ? list : []).map((x) => x.file)))); }, () => {});
    return () => { alive = false; };
  }, [cur.game]); // eslint-disable-line react-hooks/exhaustive-deps
  const faved = !!favs.get(cur.game)?.has(cur.file);
  const toggleFav = async () => {
    const on = !faved;
    if (on) flash([document.querySelector('.gallery-view.drift .gallery-fav')]);
    const r = await saveFav(t, on, { game: cur.game, file: cur.file, kind: 'cg' });
    if (!r.ok) return;
    setFavs((m) => { const s = new Set(m.get(cur.game) || []); if (on) s.add(cur.file); else s.delete(cur.file); return new Map(m).set(cur.game, s); });
  };

  useKeydown((e) => {
    if (scene || (e.ctrlKey || e.metaKey || e.altKey)) return;
    if (e.target instanceof Element && e.target.closest('.film-pop, .viewer-more .modal-more-list')) return;
    if (e.key === 'ArrowRight') forward();
    else if (e.key === 'ArrowLeft') back();
    else if (e.key === ' ') { e.preventDefault(); land(); }
    else if (e.code === 'KeyP' && !e.repeat) { e.preventDefault(); toggleFav(); }
  });
  useLayer(viewRef, onClose, { focus: 'self' });
  // Панель на телефоне — не больше пяти кнопок в одну строку (viewerBar.js), остальное в «Ещё»
  const phone = useMedia(BAR_PHONE);
  const brokenMark = useBrokenMark();
  const fullscreen = () => {
    const el = viewRef.current;
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    else el?.requestFullscreen?.().catch(() => {});
  };

  // Нижняя панель — та же, что в галерее игры (GameGallery, viewerBar.js): слева «Сцена», стоп цепочки и секунды, справа звук кино, сердце,
  // на компьютере «На весь экран», «Ещё» крайней. На телефоне не больше пяти кнопок: «Сцена» уступает стопу и секундам
  const curKey = `${cur.game}\n${cur.file}`;
  const barLeft = [cur.scene && { key: 'scene', rank: 2, w: wordW(t.scene.watch_short) }, { key: 'land', rank: 0, w: ICON_W }, { key: 'step', rank: 1, w: ICON_W }].filter(Boolean);
  const full = !phone && document.fullscreenEnabled;
  const barMenu = [
    { key: 'film', group: 0, icon: IconFilm, label: t.film.label, checked: film, keep: true },
    phone && document.fullscreenEnabled && { key: 'full', group: 0, icon: IconExpand, label: t.favs_fullscreen, hint: 'F' },
    // Убранный кадр: если дальше кадра ещё нет, он остаётся на экране, но строка уже не нужна
    brokenMark.can && !gone.has(curKey) && { key: 'broken', group: 2, icon: IconBan, label: t.broken_frame, disabled: brokenMark.busy },
  ].filter(Boolean);
  const fit = fitBar(barLeft, (film ? 1 : 0) + 1, barMenu.length, phone);
  const barItems = [cur.scene && !fit.keep.has('scene') && { key: 'scene', group: 0, icon: IconScene, label: t.scene.watch }, ...barMenu].filter(Boolean);
  const barAct = (key) => {
    if (key === 'scene') setScene(true);
    else if (key === 'film') setFilmOn(!film);
    else if (key === 'full') fullscreen();
    else if (key === 'broken') brokenMark.mark(cur.game, cur.file, () => { setGone((g) => new Set(g).add(curKey)); if (ahead) forward(); });
  };

  // Строка в углу: «Дальше похожие, 2-й кадр», пока ищется следующий — «…ищу», конец — тихая строка, скрыто — подсказка
  const state = next === null && at === chain.length - 1 ? d.seeking : next === 'end' && !ahead ? d.end : next === 'off' && !ahead ? d.off : next === 'error' && !ahead ? d.error : '';
  const hush = film && hidden;
  const fav = (on) => (on ? t.favs_remove : t.favs_add);
  return (
    <div
      ref={viewRef} className={`gallery-view drift${film ? ' film' : ''}${ui.off ? ' ui-off' : ''}`} role="dialog" aria-modal="true" aria-label={d.go} tabIndex={-1}
      onClick={onClose} {...swipe}
      onTouchStart={(e) => { touch.current = e.touches[0].clientX; }}
      onTouchEnd={(e) => {
        if (took()) { e.preventDefault(); return; }
        if (e.target.closest?.('.gallery-bar') || zoom.blocks()) return;
        const dx = e.changedTouches[0].clientX - (touch.current ?? e.changedTouches[0].clientX);
        if (Math.abs(dx) > 40) { e.preventDefault(); if (dx < 0) forward(); else back(); }
      }}
    >
      <img
        key={picTry.n ? `${shown}#${picTry.n}` : shown} src={shown} alt="" {...zoom.props}
        // Приготовленная устройством не открылась — этот кадр с сервера
        onError={(e) => { if (dev && shown === devStill) { markFailed(cur.game, cur.file); setRedo((n) => n + 1); } else picTry.failed(e.currentTarget); }}
        onClick={(e) => { e.stopPropagation(); if (ui.firstTap()) return; if (!zoom.blocks()) forward(); }}
      />
      <PictureNote t={t} why={picTry.why} onAgain={picTry.again} />
      <button type="button" className="lightbox-nav prev" aria-label={t.shelf_prev} onClick={(e) => { e.stopPropagation(); back(); }}><IconChevronLeft /></button>
      <button type="button" className="lightbox-nav next" aria-label={t.shelf_next} onClick={(e) => { e.stopPropagation(); forward(); }}><IconChevronRight /></button>
      {/* Плеер — внутри слоя: его нажатия и свайпы сюда не пускаем, иначе касание сцены закрывало бы весь просмотр, а сдвиг листал цепочку под ней */}
      {scene && cur.scene && <div onClick={mine} onPointerDown={mine} onTouchEnd={mine}><SceneView game={{ id: cur.game, title: cur.title }} t={t} album={{ key: cur.scene.key, ev: cur.scene.ev, script: true }} n={cur.scene.n} title={cur.scene.title} atFile={cur.file} speed={1} hidden={hidden} onClose={() => setScene(false)} /></div>}
      <div className="gallery-bar" onClick={(e) => e.stopPropagation()}>
        {/* Название игры — на компьютере в панели; на телефоне — шапка листа «Ещё» */}
        <span className="gallery-where"><span className="gallery-where-name">{cur.title}</span></span>
        <div className="bar-btns">
          {fit.keep.has('scene') && <button type="button" className="gallery-play" onClick={() => setScene(true)}><IconScene /> {phone ? t.scene.watch_short : t.scene.watch}</button>}
          {/* Стоп цепочки: на телефоне без подписи — что идёт, и так написано в углу («Дальше похожие, 2-й кадр») */}
          <button type="button" className="gallery-play" aria-pressed="true" aria-label={d.go} onClick={land} {...tipOf(d.go, d.tip)}><IconPause /><span className="bar-label">{d.go}</span></button>
          {/* Секунды — одной кнопкой: нажатие меняет 3 → 5 → 10 → 20 */}
          <button type="button" className="gallery-play fav-step on" onClick={() => { const s2 = nextStep(seconds, STEPS); setSeconds(s2); writeStep(s2); }} data-tip={t.favs_step_hint}>{t.favs_step(seconds)}</button>
          <span className="bar-gap" aria-hidden="true" />
          {film && <FilmBar t={t} sound={sound} title={cur.scene?.title || ''} />}
          <button type="button" className={`gallery-play gallery-fav${faved ? ' on' : ''}`} aria-pressed={faved} onClick={toggleFav} aria-label={fav(faved)} {...tipOf(fav(faved), t.feel.tip.v_fav)}>
            {faved ? <IconHeart /> : <IconHeartLine />}
          </button>
          {full && <button type="button" className="gallery-play" onClick={fullscreen} aria-label={t.favs_fullscreen} data-tip={t.favs_fullscreen}><IconExpand /></button>}
          <ViewerMore t={t} items={barItems} onPick={barAct} title={phone ? cur.title : ''} onOpen={setMoreOpen} />
        </div>
      </div>
      {hush
        ? <span className="gallery-where-pos gallery-counter film-hid">{(window.matchMedia?.('(pointer: coarse)').matches ? t.film.hidden_touch : (soundOn ? t.film.hidden_sound : t.film.hidden))} {!window.matchMedia?.('(pointer: coarse)').matches && <><b>H</b> {t.film.back}</>}</span>
        : <span className="gallery-where-pos gallery-counter" aria-live="off"><b>{d.go}</b>, {d.nth(at + 1)}{state ? `, ${state}` : ''}</span>}
      <button type="button" className="lightbox-close gallery-view-close" onClick={(e) => { e.stopPropagation(); onClose(); }} aria-label={t.gallery_back} data-tip={t.gallery_back} data-tip-key="Esc"><IconClose /></button>
    </div>
  );
};

export default DriftView;
