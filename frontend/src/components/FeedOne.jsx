import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getCoverUrl } from '../coverUrl';
import { similarPictures } from '../galleryView';
import { flash } from '../pulse';
import { useHidden, veilOf } from '../hiddenTags';
import { useSceneTitles } from '../sceneTitles';
import { useLookMark } from '../tasteLog';
import { LAND_Q, slideKey, swipeOf, tapOf } from '../feedOne';
import { IconClose, IconHeart, IconHeartLine, IconScene, IconRows, IconSimilar } from './icons';
import { reducedMotion } from '../motion';
import { deviceOn, useDeviceViewer, feedOnDevice, fullPicture, makeStill, serverPicture } from '../galleryDevice';
import { galleryUrl } from '../apiUrl';

const url = (what, game, file) => galleryUrl(game, what, file);
// Картинки держим только у слайдов рядом с текущим; полные грузим заранее у следующих двух и предыдущего
const NEAR = 2;
const subscribeLand = (fn) => { const m = window.matchMedia(LAND_Q); m.addEventListener('change', fn); return () => m.removeEventListener('change', fn); };
const landNow = () => window.matchMedia(LAND_Q).matches;
const reduced = reducedMotion;

// Один кадр на весь слайд: сначала миниатюра, потом полная (как кадр в столбце, PictureFeed). Закрытый «Не показывать» кадр при
// «размывать» полную картинку не грузит до «Показать», под H — до снятия H
// dev — картинки готовит это устройство (galleryDevice.js): полная — адрес blob:, не вышло — с сервера
const OneSlide = ({ game, frame, t, near, dev, hidden }) => {
  const [sharp, setSharp] = useState('');    // адрес загруженной полной картинки
  const veil = veilOf(useHidden(), frame.veil, `pic:${game}:${frame.file}`, t);
  useEffect(() => {
    if (!near || sharp || veil || hidden) return undefined;
    const ctl = new AbortController();
    fullPicture(game, frame.file, { dev, signal: ctl.signal }).then((u) => setSharp(u), () => {});
    return () => ctl.abort();
  }, [near, sharp, veil, hidden, game, frame.file, dev]);
  if (!near) return null;
  return (
    <div className="one-pic" {...veil}>
      {/* Адрес устройства отпустили (память страницы) или не открылся — с сервера */}
      <img src={sharp || url('thumb', game, frame.file)} alt="" decoding="async" draggable={false}
        onError={() => { if (sharp.startsWith('blob:')) setSharp(serverPicture(game, frame.file)); }} />
    </div>
  );
};

// «По одному» (Лента на телефоне): один кадр целиком между строкой игры сверху и строкой кнопок снизу; стоя — две строки, лёжа — полоса
// справа. Поверх кадра не лежит ничего, касание ничего не прячет. Свайп вверх — следующий кадр, вниз — предыдущий (браузер: scroll-snap,
// ровно один кадр на свайп); вбок (не от края) — альбом этой игры; двойной тап — сердечко ставится и снимается, как кнопкой. Двумя пальцами
// и H кадр размывает окно (App.jsx): жест не наш. Слайды — кадры игр подряд, в конце «весь круг» с «Ещё круг»
// slides — slidesOf; start — с какого слайда; games — id → игра; favs — Set «игра\nфайл»
const FeedOne = ({ slides, start, games, favs, t, hidden, more, onFav, onOpen, onScene, onMore, onRestart, onColumn, onClose }) => {
  const trackRef = useRef(null);
  const heartRef = useRef(null);
  const [cur, setCur] = useState(Math.min(start, Math.max(0, slides.length - 1)));
  const curRef = useRef(cur);
  const land = useSyncExternalStore(subscribeLand, landNow);
  const hid = useHidden();
  const slide = slides[cur] || slides[slides.length - 1];
  const isFrame = slide?.kind === 'frame';
  const game = isFrame ? games.get(slide.game) : null;
  const faved = isFrame && favs.has(`${slide.game}\n${slide.frame.file}`);
  const veiled = isFrame && !!veilOf(hid, slide.frame.veil, `pic:${slide.game}:${slide.frame.file}`, t);
  // Журнал вкуса: кадр на экране и его смотрят — четыре секунды подряд
  useLookMark(isFrame ? slide.game : '', isFrame ? slide.frame.file : '', isFrame && !veiled && !hidden);
  // Название сцены — только человеческое, из «Назвать сцены»; сырых «807_806の文章» не показываем
  const titles = useSceneTitles(isFrame ? slide.game : '', t.lang_id, isFrame, false);
  const sceneTitle = isFrame && slide.frame.scene ? titles.rows?.[`${slide.frame.scene.key}\n${slide.frame.scene.n}`]?.t || '' : '';

  // Старт — на нужном кадре до первой отрисовки; поворот телефона меняет высоту дорожки — остаёмся на том же слайде
  useLayoutEffect(() => {
    const el = trackRef.current;
    if (el) { el.scrollTop = curRef.current * el.clientHeight; el.focus({ preventScroll: true }); }
  }, []);
  useEffect(() => {
    const el = trackRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => { el.scrollTop = curRef.current * el.clientHeight; });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Текущий слайд — по прокрутке, раз в кадр
  const raf = useRef(0);
  const onScroll = () => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      const el = trackRef.current;
      if (!el || !el.clientHeight) return;
      const next = Math.max(0, Math.min(slides.length - 1, Math.round(el.scrollTop / el.clientHeight)));
      if (next !== curRef.current) { curRef.current = next; setCur(next); }
    });
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  // Полные картинки следующих кадров заранее: свайп не ждёт сеть
  // На устройстве — готовим их заранее (в очереди после того, что на экране)
  const [dev] = useState(deviceOn);
  useDeviceViewer(dev);
  useEffect(() => {
    for (const i of [cur + 1, cur + 2, cur - 1]) {
      const s = slides[i];
      if (s?.kind !== 'frame' || s.frame.veil) continue;
      if (feedOnDevice(dev, s.frame.file)) makeStill(s.game, s.frame.file, { priority: 'low' }).catch(() => {});
      else new Image().src = url('image', s.game, s.frame.file);
    }
  }, [cur, slides, dev]);

  const go = useCallback((to) => {
    const el = trackRef.current;
    const at = Math.max(0, Math.min(slides.length - 1, to));
    if (el) el.scrollTo({ top: at * el.clientHeight, behavior: reduced() ? 'auto' : 'smooth' });
  }, [slides.length]);
  const heart = useCallback(() => {
    const s = slides[curRef.current];
    if (s?.kind !== 'frame') return;
    // Двойной тап — как кнопка: ставит и снимает (раньше только ставил, и снять двойным тапом не выходило). Вспышка — на обе стороны
    // Вспышка — от подтверждённого ответа сервера: при сбое сердце не меняется, и вспыхивать нечему (тост покажет причину)
    Promise.resolve(onFav(s.game, s.frame)).then((ok) => { if (ok !== false) flash([heartRef.current]); });
  }, [slides, onFav]);

  // Жесты. Больше одного пальца — не наш (двумя пальцами прячет окно, App.jsx); вертикаль ведёт браузер (touch-action: pan-y)
  const g = useRef({ pointers: new Set(), multi: false, x0: 0, y0: 0, moved: 0, prev: null });
  const down = (e) => {
    const s = g.current;
    s.pointers.add(e.pointerId);
    if (s.pointers.size > 1) { s.multi = true; return; }
    s.multi = false; s.x0 = e.clientX; s.y0 = e.clientY; s.moved = 0;
  };
  const move = (e) => {
    const s = g.current;
    s.moved = Math.max(s.moved, Math.hypot(e.clientX - s.x0, e.clientY - s.y0));
  };
  const up = (e) => {
    const s = g.current;
    s.pointers.delete(e.pointerId);
    if (s.multi) { if (!s.pointers.size) s.multi = false; return; }
    const dx = e.clientX - s.x0;
    const dy = e.clientY - s.y0;
    const sl = slides[curRef.current];
    if (sl?.kind !== 'frame') return;
    if (swipeOf({ dx, dy, x0: s.x0, vw: window.innerWidth }) === 'album') { s.prev = null; onOpen(sl.game, sl.frame); return; }
    const tap = { at: e.timeStamp, x: e.clientX, y: e.clientY, moved: s.moved };
    if (tapOf(s.prev, tap) === 'double') { s.prev = null; if (!veiled) heart(); } else s.prev = tap.moved <= 10 ? tap : null;
  };
  const cancel = (e) => { g.current.pointers.delete(e.pointerId); if (!g.current.pointers.size) g.current.multi = false; };
  const key = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); go(curRef.current + 1); }
    else if (e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); go(curRef.current - 1); }
    else if (e.key === 'Enter' && isFrame) { e.preventDefault(); onOpen(slide.game, slide.frame); }
    else if ((e.key === 'p' || e.key === 'P') && isFrame) { e.preventDefault(); heart(); }
  };

  const cover = game ? getCoverUrl(game) : null;
  const name = game ? game.displayTitle || game.title || slide.game : '';
  const pos = isFrame ? t.feed_one_pos(slide.pos, slide.of) : '';
  const actions = isFrame && (
    <>
      {slide.frame.scene && (
        <button type="button" className="gallery-play one-scene" onClick={() => onScene(slide.game, slide.frame)} aria-label={t.pics_scene}><IconScene /><span>{t.pics_scene}</span></button>
      )}
      <button type="button" className="one-btn" onClick={() => similarPictures(slide.game, slide.frame.file)} aria-label={t.pics_similar} data-tip={t.pics_similar}><IconSimilar /></button>
      <button ref={heartRef} type="button" className={`one-btn one-heart${faved ? ' on' : ''}`} aria-pressed={faved} onClick={() => onFav(slide.game, slide.frame)}
        aria-label={faved ? t.favs_remove : t.favs_add}>{faved ? <IconHeart /> : <IconHeartLine />}</button>
    </>
  );
  const list = <button type="button" className="one-btn" onClick={() => onColumn(cur)} aria-label={t.feed_one_list} data-tip={t.feed_one_list}><IconRows /></button>;
  const close = <button type="button" className="one-btn" onClick={onClose} aria-label={t.close} data-tip={t.close}><IconClose /></button>;

  return (
    <div className={`feed-one${land ? ' land' : ''}`} role="group" aria-label={t.feed_one}>
      {!land && (
        <div className="one-top">
          {cover && <img className="one-cover" src={cover} alt="" />}
          <b className="one-name">{name}</b>
          <span className="one-pos">{pos}</span>
          {list}{close}
        </div>
      )}
      <div ref={trackRef} className="one-track" tabIndex={-1} onScroll={onScroll} onKeyDown={key}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}>
        {slides.map((s, i) => (
          <div key={slideKey(s)} className="one-slide">
            {s.kind === 'frame'
              ? <OneSlide game={s.game} frame={s.frame} t={t} near={Math.abs(i - cur) <= NEAR} dev={dev} hidden={hidden} />
              : (
                <div className="one-end">
                  <p className="one-end-t">{t.feed_end}</p>
                  <div className="one-end-acts">
                    <button type="button" className="gallery-play" disabled={more} onClick={onMore}>{t.feed_more}</button>
                    <button type="button" className="feed-restart" onClick={onRestart}>{t.feed_restart}</button>
                  </div>
                </div>
              )}
          </div>
        ))}
      </div>
      {!land && <div className="one-bot"><span className="one-scene-name">{sceneTitle}</span>{actions}</div>}
      {land && (
        <div className="one-rail">
          <div className="one-rail-group">{close}{list}</div>
          <div className="one-rail-game">
            {cover && <img className="one-cover" src={cover} alt="" />}
            <small>{pos}</small>
          </div>
          <div className="one-rail-group">{actions}</div>
        </div>
      )}
    </div>
  );
};

export default FeedOne;
