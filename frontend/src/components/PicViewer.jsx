import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLayer } from '../layers';
import { useClosing } from '../useClosing';
import { useCoversHidden } from '../coversHidden';
import { useGalleryImage, useZoom } from '../galleryView';
import { IconChevronLeft, IconChevronRight, IconClose } from './icons';

// Картинки игры крупно, поверх страницы: окно игры в «Найти» (обложка и кадры со страницы игры) и кадры из магазина в окне игры библиотеки
// (GameModal). Вид — .lightbox: чёрный фон без размытия (оно тормозит на телефоне), стрелки по бокам, счёт внизу. Жесты — как в галереях: картинка идёт за
// пальцем (useGalleryImage), щипок, Ctrl+колесо, «+»/«−» и двойное нажатие увеличивают (useZoom). Escape, «назад»
// на телефоне, свайп вниз и нажатие мимо картинки закрывают (слой — layers.js, фокус потом — на кадре, с которого открыли).
// Меньше трёх картинок — по кругу не листаем: «дальше» со второй из двух вело бы обратно к первой.
// Картинки сайтов — без Referer, как в окне игры
const PicViewer = ({ pics, at, title, t, onClose: onClosed }) => {
  // Уход — коротким исчезновением (как у окон), а не рывком: onClosed зовётся, когда оно доиграло
  const [closing, onClose] = useClosing(onClosed);
  const n = pics.length;
  const [pos, setPos] = useState(at);
  const i = Math.min(pos, n - 1);
  const hidden = useCoversHidden();
  const viewRef = useRef(null);
  const stripRef = useRef(null);
  const touch = useRef(null);
  const lastTap = useRef(0);

  // Номер картинки на dir шагов от k; null — туда некуда
  const step = (k, dir) => {
    const j = k + dir;
    if (n >= 3) return (j + n) % n;
    return j >= 0 && j < n ? j : null;
  };
  const go = (dir) => setPos((k) => step(Math.min(k, n - 1), dir) ?? k);
  const url = (k) => pics[k];

  // Эта и соседние — заранее (две вперёд, одна назад): к перелистыванию картинка уже в кэше браузера.
  // Окно игры собирает список заново при каждой отрисовке — ждём смены самих адресов, а не массива
  const list = pics.join('\n');
  useEffect(() => {
    for (const k of [i, step(i, 1), step(i, -1), step(i, 2)]) {
      if (k === null) continue;
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      img.src = pics[k];
    }
  }, [i, list]); // eslint-disable-line react-hooks/exhaustive-deps

  const neighbor = (dir) => { const k = step(i, dir); return k === null ? null : url(k); };
  const { shown, swipe, took } = useGalleryImage(url(i), viewRef, { neighbor, go, blocked: () => zoom.blocks() });
  // Ключ — сама картинка: при смене картинки увеличение сбрасывается
  const zoom = useZoom(pics[i], viewRef, { wheel: 'ctrl' });

  useLayer(viewRef, onClose, { focus: 'self' });
  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  // Полоска картинок внизу (только на компьютере, game.css): открытая — посередине полоски
  useEffect(() => {
    const strip = stripRef.current;
    const b = strip?.children[i];
    if (b && strip.scrollWidth > strip.clientWidth) strip.scrollLeft = b.offsetLeft - (strip.clientWidth - b.offsetWidth) / 2;
  }, [i]);

  // img растянут на весь просмотр (contain): попало ли нажатие в саму картинку, а не на поля вокруг неё
  const onPicture = (e) => {
    const el = e.currentTarget;
    if (!el.naturalWidth || !el.naturalHeight) return true;
    const r = el.getBoundingClientRect();
    const k = Math.min(r.width / el.naturalWidth, r.height / el.naturalHeight);
    return Math.abs(e.clientX - r.left - r.width / 2) <= (el.naturalWidth * k) / 2 && Math.abs(e.clientY - r.top - r.height / 2) <= (el.naturalHeight * k) / 2;
  };
  // Двойное нажатие — увеличить к пальцу или снова целиком; одно мимо картинки — закрыть, как по фону.
  // Жест, который двигал или увеличивал картинку, нажатием не считается
  const pictureClick = (e) => {
    e.stopPropagation();
    if (zoom.moved()) return;
    const now = performance.now();
    const dbl = now - lastTap.current < 320;
    lastTap.current = dbl ? 0 : now;
    if (dbl) {
      if (zoom.zoomed) zoom.reset();
      else zoom.by(2.5, e.clientX, e.clientY);
    } else if (!zoom.zoomed && !onPicture(e)) onClose();
  };

  return createPortal(
    <div
      ref={viewRef} className={`lightbox pic-view${closing ? ' closing' : ''}${hidden ? ' covers-hidden' : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
      onClick={(e) => { e.stopPropagation(); onClose(); }} {...swipe}
      onTouchStart={(e) => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
      onTouchEnd={(e) => {
        // Уже пролистано за пальцем: второй раз не листаем, а нажатие после жеста (оно закрыло бы просмотр) отменяем
        if (took()) { e.preventDefault(); return; }
        const from = touch.current;
        if (!from || e.touches.length || zoom.blocks()) return;
        const dx = e.changedTouches[0].clientX - from.x;
        const dy = e.changedTouches[0].clientY - from.y;
        // Вниз — закрыть, как в просмотре фото на телефоне; вбок — листать, если лента за пальцем не взялась
        if (dy > 60 && dy > Math.abs(dx)) { e.preventDefault(); onClose(); }
        else if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) { e.preventDefault(); go(dx < 0 ? 1 : -1); }
      }}
    >
      <img key={shown} src={shown} alt={t.cat_pic_alt(title, i + 1, n)} referrerPolicy="no-referrer" {...zoom.props} onClick={pictureClick} />
      {step(i, -1) !== null && (
        <button type="button" className="lightbox-nav prev" aria-label={t.cat_pic_prev} onClick={(e) => { e.stopPropagation(); go(-1); }}><IconChevronLeft /></button>
      )}
      {step(i, 1) !== null && (
        <button type="button" className="lightbox-nav next" aria-label={t.cat_pic_next} onClick={(e) => { e.stopPropagation(); go(1); }}><IconChevronRight /></button>
      )}
      {/* Счёт стоит между стрелками (на телефоне): промах мимо стрелки по нему просмотр не закрывает */}
      {n > 1 && <div className="lightbox-counter" onClick={(e) => e.stopPropagation()}>{i + 1} / {n}</div>}
      {n > 1 && (
        <div ref={stripRef} className="pic-strip" onClick={(e) => e.stopPropagation()}>
          {pics.map((src, k) => (
            <button key={src} type="button" className={k === i ? 'on' : undefined} aria-current={k === i || undefined} aria-label={t.cat_pic_open(k + 1)} onClick={() => setPos(k)}>
              <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" draggable={false} />
            </button>
          ))}
        </div>
      )}
      <button type="button" className="lightbox-close" aria-label={t.close} onClick={(e) => { e.stopPropagation(); onClose(); }}><IconClose /></button>
    </div>,
    document.body,
  );
};

export default PicViewer;
