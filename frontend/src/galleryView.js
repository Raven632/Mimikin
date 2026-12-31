import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { pageZoom } from './pageZoom';
import { reducedMotion } from './motion';
import { isPinch, TAP_MOVE } from './twoFinger';
import { tasteMark } from './tasteLog';
import { containIn } from './sceneFold';
import { fillBy, fillPlan, FILL_MIN } from './fillView';
import { keyName } from './keyName';
import { animLinks, sceneHasAnim } from './animStill';
import { sceneEvent } from './foundScenes';
import { DEMO } from './demoHooks';

// Общее у просмотра галереи игры (GameGallery) и «Избранного» (FavoritesGallery). Выборы человека — одни на все игры
// и помнятся между заходами; без хранилища (приватное окно) — как по умолчанию
const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, String(value)); } catch { /* без хранилища */ } };

// Звук роликов-петель. По умолчанию выключен — петли крутятся по кругу, и со звуком они мешали бы, пока человек сам не захочет
export const readSound = () => read('rpg_gallery_sound') === '1';
export const writeSound = (on) => write('rpg_gallery_sound', on ? '1' : '0');
// Плеер сцены (SceneView): звук — смысл самой сцены, поэтому пока человек не выбрал, он включён. Выбор свой: раньше он был общим
// с кнопкой петель и с «Как кино», и звук, выключенный у петли, глушил все сцены
export const readSceneSound = () => read('rpg_scene_sound') !== '0';
export const writeSceneSound = (on) => write('rpg_scene_sound', on ? '1' : '0');
// Язык реплик сцены — свой на каждую игру: у одной есть перевод на китайский, у другой на русский. 'orig' — оригинал
export const readSceneLang = (gameId) => read(`rpg_scene_lang:${gameId}`);
export const writeSceneLang = (gameId, code) => write(`rpg_scene_lang:${gameId}`, code);
// Есть ли у ролика звук — по метке сервера: у альбома (audio: true) или списком файлов со звуком
export const hasSound = (audio, file) => (Array.isArray(audio) ? audio.includes(file) : !!audio);

// Темп «Авто» в плеере сцены: во сколько раз время на чтение реплики длиннее обычного (2 — очень медленно, 0.45 — очень
// быстро). Один на все игры, как скорость анимаций
export const AUTO_PACES = [2, 1.5, 1, 0.7, 0.45];
export const readAutoPace = () => { const v = Number(read('rpg_scene_auto_pace')); return AUTO_PACES.includes(v) ? v : 1; };
export const writeAutoPace = (v) => write('rpg_scene_auto_pace', v);
// Сам «Авто» помнится так же: включили раз — следующие сцены и «Смотреть подряд» листаются сами, выключили — стоят
export const readSceneAuto = () => read('rpg_scene_auto') === '1';
export const writeSceneAuto = (on) => write('rpg_scene_auto', on ? '1' : '0');
// «Текст сразу» в плеере сцены: реплика встаёт целиком, без печати по буквам. Один на все игры, как темп «Авто»
// Теги под картинкой в просмотре галереи (кнопка «Теги»): включены ли — на этом браузере
export const readTagsOn = () => read('rpg_gallery_tags') === '1';
export const writeTagsOn = (on) => write('rpg_gallery_tags', on ? '1' : '0');
// Название тега картинки (теги Danbooru от разметчика) — английское, как на Danbooru и сайтах игр, без подчёркиваний
// (теги везде по-английски). Перевод из locales/tags.*.js — только для поиска: набранное «лес» находит forest
export const tagLabel = (t, name) => name.replace(/_/g, ' ');
// Слово на языке интерфейса, по которому тег ещё находится в поиске (или пусто)
export const tagWords = (t, name) => t.tag_names?.[name] || '';
// Поиск по картинкам по тегу — из любого окна: App открывает окно поиска с этими словами
export const searchPictures = (q) => window.dispatchEvent(new CustomEvent('rpg-pictures', { detail: { q } }));
// «Похожие» на этот кадр — из любого окна: то же окно поиска, сразу с результатом
export const similarPictures = (game, file) => {
  tasteMark('similar', game, file);   // каждые «Похожие» — отметка журнала вкуса (tasteLog.js)
  window.dispatchEvent(new CustomEvent('rpg-pictures', { detail: { like: { game, file } } }));
};
export const readSceneWhole = () => read('rpg_scene_whole') === '1';
export const writeSceneWhole = (on) => write('rpg_scene_whole', on ? '1' : '0');
// «Заполнить» в просмотре галереи (широкий кадр на телефоне стоя — во всю высоту): включено, пока человек не выключит, и следующие
// кадры открываются так же. Один на все игры. В плеере сцены своё, на одну сцену
export const readFill = () => read('rpg_gallery_fill') === '1';
export const writeFill = (on) => write('rpg_gallery_fill', on ? '1' : '0');

// Скорость анимаций (кадры, петли): кнопка перебирает по кругу
export const SPEEDS = [1, 2, 0.5];
export const readSpeed = () => { const v = Number(read('rpg_gallery_speed')); return SPEEDS.includes(v) ? v : 1; };
export const writeSpeed = (v) => write('rpg_gallery_speed', v);

// Кто готовит картинки галереи: 'device' — этот браузер сам расшифровывает и склеивает кадры из
// файлов игры (galleryWork/), 'server' — как раньше, готовые картинки сервера. Свой выбор у каждого устройства: телефону по
// мобильной сети может быть выгоднее сервер. Без выбора: по http в домашней сети — устройство, по https (через интернет: Cloudflare,
// свой прокси) — сервер. Там узкое место — домашний канал, а устройство берёт оригиналы: анимация за 22 с — 114 МБ против 21 МБ у
// сервера, сетка из 48 плиток — 44 МБ против 0,1 (замер)
const remoteOrigin = () => !!globalThis.isSecureContext && !/^(localhost|127\.[\d.]+|\[::1\])$/.test(globalThis.location?.hostname || '');
// В демо — всегда сервер: «это устройство» берёт файлы игры (/raw) из рабочего потока, мимо ответов демо, а в записи их нет
export const readGalleryWork = () => {
  if (DEMO) return 'server';
  const v = read('rpg_gallery_work');
  return v === 'server' || v === 'device' ? v : remoteOrigin() ? 'server' : 'device';
};
export const writeGalleryWork = (mode) => write('rpg_gallery_work', mode === 'server' ? 'server' : 'device');

// Сколько секунд показывать картинку в показе
export const STEPS = [3, 5, 10, 20];
export const readStep = () => { const v = Number(read('rpg_fav_step')); return STEPS.includes(v) ? v : 5; };
export const writeStep = (v) => write('rpg_fav_step', v);

// Обложка плитки набора Spine — кадр, снятый при первом просмотре (SpineView): сервер Spine не рисует, а страница атласа —
// россыпь частей тела. Живёт в этом браузере: в другом плитка пустая, пока набор там не откроют
const coverKey = (game, key) => `rpg_spine_cover:${game}/${key}`;
export const readSpineCover = (game, key) => read(coverKey(game, key));
export const writeSpineCover = (game, key, url) => write(coverKey(game, key), url);

// Вперемешку: порядок перемешивается один раз при включении, чтобы «назад» вело к тому, что уже было
export const shuffled = (keys) => {
  const out = [...keys];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
};

const MAX_ZOOM = 5;
const WHOLE = { s: 1, x: 0, y: 0 };
// Сдвиг по оси — в пределах картинки: где увеличенная картинка больше окна, её край не уезжает внутрь; где меньше — она
// посередине. size — окно по оси, c0 и c1 — где в нём картинка без увеличения (у плеера сцены кадр вписан с полями)
const axis = (s, t, size, c0, c1) => (s * (c1 - c0) >= size ? Math.min(-s * c0, Math.max(size - s * c1, t)) : size / 2 - (s * (c0 + c1)) / 2);
// c — где картинка внутри элемента ({ x, y, w, h }); без него — весь элемент
const fit = (s, x, y, w, h, c = null) => (s <= 1 ? WHOLE : { s, x: axis(s, x, w, c ? c.x : 0, c ? c.x + c.w : w), y: axis(s, y, h, c ? c.y : 0, c ? c.y + c.h : h) });

// Увеличение картинки в просмотре: колесо мыши, «+» и «−» («0» — снова целиком), на телефоне — двумя пальцами; увеличенную
// двигают мышью или пальцем. Другая картинка (key) — снова целиком. Пока увеличено или жест двигал картинку, нажатие и
// свайп не листают (blocks). Сдвиг — в точках вёрстки, мышь и касания — в точках экрана (pageZoom).
// Два пальца — щипок, только когда расстояние между ними изменилось больше TAP_MOVE: тихое касание двумя пальцами — «скрыть»
// (twoFinger.js), и дрожь пальцев не должна чуть увеличивать картинку. Палец, сдвинутый не дальше TAP_MOVE, — ещё нажатие.
// Плеер сцены (SceneView) увеличивает весь экран сцены: target — свой ref элемента, content(el) — где в нём картинка,
// wheel: 'ctrl' — колесо листает реплики, а увеличивает Ctrl + колесо (щипок тачпада), keys: false — клавиши ведёт он сам
export function useZoom(key, viewRef, { target = null, content = null, wheel = 'plain', keys = true } = {}) {
  const [state, setState] = useState({ key, ...WHOLE });
  // Другая картинка — целиком; вернулись к прежней — тоже целиком, а не как её оставили
  if (state.key !== key) setState({ key, ...WHOLE });
  const z = state.key === key ? state : { key, ...WHOLE };
  const own = useRef(null);
  const img = target || own;
  // id → { x, y — где палец сейчас, x0, y0 — где лёг }
  const pointers = useRef(new Map());
  // Расстояние между пальцами, когда лёг второй, и пошёл ли уже щипок
  const pinch = useRef({ d0: 0, on: false });
  // Картинка, которую жест двигал или увеличивал: её отпускание — не «нажатие»; у следующей картинки — снова нажатие
  const used = useRef(null);

  // Точка экрана — в точках вёрстки относительно картинки без увеличения
  const box = (cx, cy) => {
    const el = img.current;
    if (!el?.offsetParent) return null;
    const k = pageZoom();
    const r = el.offsetParent.getBoundingClientRect();
    return { x: (cx - r.left) / k - el.offsetLeft, y: (cy - r.top) / k - el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
  };
  const area = () => (content && img.current ? content(img.current) : null);
  const zoomAt = (cx, cy, factor) => setState((prev) => {
    const cur = prev.key === key ? prev : { key, ...WHOLE };
    const b = box(cx, cy);
    if (!b) return cur;
    const s = Math.min(MAX_ZOOM, Math.max(1, cur.s * factor));
    // Точка под мышью (между пальцами) остаётся на месте
    return { key, ...fit(s, b.x - (b.x - cur.x) * (s / cur.s), b.y - (b.y - cur.y) * (s / cur.s), b.w, b.h, area()) };
  });
  const middle = () => { const r = img.current?.getBoundingClientRect(); return r ? [r.left + r.width / 2, r.top + r.height / 2] : [0, 0]; };

  useEffect(() => {
    const view = viewRef.current;
    if (!view || !key) return undefined;
    const onWheel = (e) => {
      if (wheel === 'ctrl' ? !e.ctrlKey : e.target !== img.current) return;
      e.preventDefault();
      // Щипок тачпада шлёт много мелких шагов: увеличение — по величине шага, но не больше щелчка колеса
      const f = wheel === 'ctrl' ? Math.min(1.25, Math.max(0.8, Math.exp(-e.deltaY / 100))) : e.deltaY < 0 ? 1.25 : 0.8;
      zoomAt(e.clientX, e.clientY, f);
    };
    const onKey = (e) => {
      if (!keys || !img.current || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === '+' || e.key === '=') zoomAt(...middle(), 1.25);
      else if (e.key === '-') zoomAt(...middle(), 0.8);
      else if (e.key === '0') setState({ key, ...WHOLE });
    };
    view.addEventListener('wheel', onWheel, { passive: false });
    document.addEventListener('keydown', onKey);
    return () => { view.removeEventListener('wheel', onWheel); document.removeEventListener('keydown', onKey); };
  });

  const end = (e) => { pointers.current.delete(e.pointerId); if (pointers.current.size < 2) pinch.current.on = false; };
  return {
    blocks: () => z.s > 1 || used.current === key,
    // Последний жест двигал или увеличивал картинку: его отпускание — не нажатие
    moved: () => used.current === key,
    zoomed: z.s > 1,
    scale: z.s,
    x: z.x,
    // Увеличить в f раз вокруг точки экрана (без неё — вокруг середины картинки), целиком, поставить как есть (вписывается в края)
    by: (f, cx, cy) => (cx === undefined ? zoomAt(...middle(), f) : zoomAt(cx, cy, f)),
    reset: () => setState({ key, ...WHOLE }),
    place: (s, x, y) => { const el = img.current; if (el) setState({ key, ...fit(Math.min(MAX_ZOOM, s), x, y, el.offsetWidth, el.offsetHeight, area()) }); },
    // Окно или картинка поменяли размер: тот же масштаб, снова в краях
    refit: () => setState((prev) => { const el = img.current; return prev.key !== key || prev.s <= 1 || !el ? prev : { key, ...fit(prev.s, prev.x, prev.y, el.offsetWidth, el.offsetHeight, area()) }; }),
    props: {
      ref: img,
      // Иначе мышь тащит саму картинку (перетаскивание файла), и движения до сдвига не доходят
      draggable: false,
      style: z.s > 1 ? { transform: `translate(${z.x}px, ${z.y}px) scale(${z.s})`, transformOrigin: '0 0', cursor: 'grab' } : undefined,
      onPointerDown: (e) => {
        if (!pointers.current.size) used.current = null;
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
        if (pointers.current.size === 2) {
          const [a, b] = [...pointers.current.values()];
          pinch.current = { d0: Math.hypot(a.x - b.x, a.y - b.y), on: false };
        }
        if (z.s > 1 || pointers.current.size > 1) e.currentTarget.setPointerCapture?.(e.pointerId);
      },
      onPointerMove: (e) => {
        const p = pointers.current.get(e.pointerId);
        if (!p) return;
        // Кнопку отпустили за краем картинки — отпускания она не видела: мышь без кнопки больше не тащит
        if (e.pointerType === 'mouse' && !e.buttons) { pointers.current.delete(e.pointerId); return; }
        if (pointers.current.size === 2) {
          const other = [...pointers.current.entries()].find(([id]) => id !== e.pointerId)[1];
          const before = Math.hypot(p.x - other.x, p.y - other.y);
          const now = Math.hypot(e.clientX - other.x, e.clientY - other.y);
          if (!pinch.current.on && isPinch(pinch.current.d0, now)) pinch.current.on = true;
          if (pinch.current.on) {
            if (before > 0) zoomAt((e.clientX + other.x) / 2, (e.clientY + other.y) / 2, now / before);
            used.current = key;
          }
        } else if (z.s > 1 && (e.clientX !== p.x || e.clientY !== p.y)) {
          const k = pageZoom();
          setState((prev) => {
            const cur = prev.key === key ? prev : { key, ...WHOLE };
            const el = img.current;
            return el ? { key, ...fit(cur.s, cur.x + (e.clientX - p.x) / k, cur.y + (e.clientY - p.y) / k, el.offsetWidth, el.offsetHeight, area()) } : cur;
          });
          if (Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > TAP_MOVE) used.current = key;
        }
        pointers.current.set(e.pointerId, { ...p, x: e.clientX, y: e.clientY });
      },
      onPointerUp: end,
      onPointerCancel: end,
    },
  };
}

// «Заполнить» в просмотре (GameGallery, FavoritesGallery): широкий кадр на телефоне стоя — во всю высоту, лицом посередине, сдвиг
// пальцем вбок (сам сдвиг — useZoom). Режим помнится (readFill): следующие кадры открываются так же, пока человек не выключит.
// zoom — результат useZoom; canFill — открыта картинка (не ролик); seen — { src, nat, win } последнего измерения кадра (размер
// кадра и окна, нужен для «есть ли что увеличивать») или null, пока кадр не загрузился; face — рамка лица кадра [x, y, w, h] или null.
// Ответ: on — режим включён, show — кнопку рисовать, toggle — нажатие кнопки
export function useFill(zoom, { canFill, seen, face }) {
  const [on, setOn] = useState(readFill);
  // Масштаб, который поставили мы: человек увеличил сам по-другому — режим снят; 0 — для этого кадра ничего не ставили
  const mine = useRef(0);
  const gain = seen ? fillBy(seen.win, seen.nat) : 1;
  const place = (first) => {
    const el = zoom.props.ref.current;
    if (!el?.naturalWidth) return false;
    const c = containIn(el, el.naturalWidth, el.naturalHeight);
    const plan = fillPlan({ W: el.offsetWidth, H: el.offsetHeight, c, faces: face?.length ? [face] : null, nw: el.naturalWidth, first, zoomed: zoom.zoomed, cur: zoom });
    if (!plan) return false;
    mine.current = plan.keep;
    zoom.place(plan.s, plan.x, plan.y);
    return true;
  };
  const set = (v) => { setOn(v); writeFill(v); };
  // Кадр открыт (или окно повернули) — режим ставит его заново, до отрисовки: кадр не мигнёт целым. Кадру, которому увеличивать
  // нечего (повернули телефон), «Заполнить» ждёт, а поставленное ранее убираем
  useLayoutEffect(() => {
    if (!on || !canFill || !seen) return;
    if (gain >= FILL_MIN) place(false);
    else { if (mine.current && Math.abs(zoom.scale - mine.current) < 0.01) zoom.reset(); mine.current = 0; }
  }, [on, seen]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (on && mine.current && zoom.zoomed && Math.abs(zoom.scale - mine.current) > 0.01) { mine.current = 0; set(false); }
  }, [zoom.scale]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = () => {
    if (zoom.zoomed) { zoom.reset(); mine.current = 0; set(false); } else if (place(true)) set(true);
  };
  return { on, show: canFill && (gain >= FILL_MIN || zoom.zoomed), toggle };
}

// Панель просмотра прячется сама: кадр — первое, поверх него ничего, пока человек не двинул мышь или не коснулся. Как в плеере
// сцен (bar-off). Не прячется, пока мышь над самой панелью, на ней клавиатурный фокус или в ней раскрыт список (aria-expanded);
// hold — пока что-то ещё держит её (ролик под своим плеером). Первое касание, вернувшее панель, не листает (firstTap).
// force — «только картинка» (iPhone без полного экрана): всё скрыто до касания или движения мыши
export function useAutoHide(viewRef, { on, hold = false, ms = 2500 }) {
  const [off, setOff] = useState(false);
  const offRef = useRef(false);
  const tapWoke = useRef(false);
  const timer = useRef(0);
  const last = useRef({ x: -1, y: -1 });
  const set = (v) => { offRef.current = v; setOff(v); };
  useEffect(() => {
    const view = viewRef.current;
    if (!on || !view || hold) { set(false); if (!on || !view) return undefined; }
    const keepOpen = () => !!view.querySelector('.gallery-bar [aria-expanded="true"], .gallery-bar :focus-visible');
    const arm = () => {
      clearTimeout(timer.current);
      if (hold) return;
      timer.current = setTimeout(function tick() { if (keepOpen()) timer.current = setTimeout(tick, ms); else set(true); }, ms);
    };
    const wake = (e) => {
      set(false);
      // Над самой панелью не гасим: человек целится в кнопку
      if (e?.type === 'pointermove' && e.target instanceof Element && e.target.closest('.gallery-bar, .lightbox-nav, .lightbox-close')) clearTimeout(timer.current);
      else arm();
    };
    const inBar = (e) => e.target instanceof Element && !!e.target.closest('.gallery-bar');
    let fingerOn = false;   // палец лёг на панель и ещё не поднят (листает теги, тянет полосу перемотки)
    let mouseOn = false;    // мышь над панелью
    const move = (e) => {
      // Палец, ведущий картинку, панель не возвращает: касание — по нажатию (click), а свайп листает без неё
      if (e.pointerType !== 'mouse') return;
      mouseOn = inBar(e);
      // Движение без движения (браузер сам шлёт mousemove после перерисовки) панель не возвращает
      if (e.clientX === last.current.x && e.clientY === last.current.y) return;
      last.current = { x: e.clientX, y: e.clientY };
      wake(e);
    };
    // Нажатие (после свайпа его нет): панель была спрятана — оно только возвращает её
    const tap = (e) => { tapWoke.current = offRef.current && e.pointerType !== 'mouse'; wake(e); };
    const key = (e) => { if (e.key === 'Tab' || e.code === 'KeyP') wake(); };
    // Палец листает полосу тегов на самой панели: ни click, ни движения мыши тут нет, и панель гасла посреди прокрутки.
    // Пока палец на панели, она не гаснет (и если он замер на ползунке); отпустил — погаснет через ms. Прокрутка по инерции
    // после этого отсчёт продлевает; под мышью — не трогает (над панелью таймер стоит, wake). Скрытую не трогаем:
    // прокрутка спрятанной полосы бывает только от браузера
    // Касания — событиями touch, а не pointer: начав сам прокручивать полосу, браузер шлёт pointercancel, хотя палец ещё на ней
    const touch = (e) => { if (!offRef.current && inBar(e)) { fingerOn = true; clearTimeout(timer.current); } };
    const lift = (e) => { if (fingerOn && !e.touches.length) { fingerOn = false; arm(); } };
    const scroll = (e) => { if (!offRef.current && inBar(e) && !fingerOn && !mouseOn) arm(); };
    view.addEventListener('pointermove', move);
    view.addEventListener('touchstart', touch, { capture: true, passive: true });
    document.addEventListener('touchend', lift, true);
    document.addEventListener('touchcancel', lift, true);
    view.addEventListener('scroll', scroll, true);
    view.addEventListener('click', tap, true);
    document.addEventListener('keydown', key);
    arm();
    return () => {
      clearTimeout(timer.current);
      view.removeEventListener('pointermove', move);
      view.removeEventListener('touchstart', touch, { capture: true });
      document.removeEventListener('touchend', lift, true);
      document.removeEventListener('touchcancel', lift, true);
      view.removeEventListener('scroll', scroll, true);
      view.removeEventListener('click', tap, true);
      document.removeEventListener('keydown', key);
    };
  }, [on, hold, ms]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    off,
    // Скрыть всё сразу («только картинка»); вернёт касание или движение мыши
    hide: () => { clearTimeout(timer.current); set(true); },
    // Касание, которое только вернуло панель: картинку им не листаем
    firstTap: () => { const v = tapWoke.current; tapWoke.current = false; return v; },
  };
}

// Маленький кадр игры растягиваем на экран, как игра. Пиксель-арт (палитра, мало цветов) — целым множителем без сглаживания:
// k = floor(min(ширина·dpr/w, высота·dpr/h)), иначе пиксели «плывут». Нарисованный кадр — обычным гладким растяжением.
// Целый множитель оставляет поля, поэтому берём его, только если кадр выходит не меньше 70% вписанного гладко: иначе
// 816×624 на 1920×1080 стал бы окошком. Возвращает { w, h } в точках вёрстки или null (гладко, как есть)
const colorSeen = new Map();
const fewColors = (img) => {
  if (colorSeen.has(img.currentSrc)) return colorSeen.get(img.currentSrc);
  let few = false;
  try {
    const n = 96;
    const c = document.createElement('canvas');
    c.width = n; c.height = n;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingEnabled = false;
    g.drawImage(img, 0, 0, n, n);
    const px = g.getImageData(0, 0, n, n).data;
    const seen = new Set();
    for (let i = 0; i < px.length && seen.size <= 128; i += 4) if (px[i + 3] > 127) seen.add((px[i] << 16) | (px[i + 1] << 8) | px[i + 2]);
    few = seen.size <= 128;
  } catch { /* картинка с другого адреса — не читаем, остаётся гладко */ }
  if (colorSeen.size >= 200) colorSeen.delete(colorSeen.keys().next().value);
  colorSeen.set(img.currentSrc, few);
  return few;
};
// pixel — альбом спрайтов карты (gallerySprites.js на сервере): кадр уже увеличен ближайшим соседом, а WebP с потерями даёт ему
// лишние оттенки, и подсчёт цветов его не узнал бы. Такой кадр — всегда целым множителем, хоть 1: чёткость важнее размера
export function pixelFit(img, box, pixel = false) {
  const w = img?.naturalWidth;
  const h = img?.naturalHeight;
  if (!w || !h || w > 900 || !box.w || !box.h) return null;
  const dpr = window.devicePixelRatio || 1;
  const fitted = Math.min(box.w * dpr / w, box.h * dpr / h);
  const k = Math.floor(fitted);
  if (pixel) return k >= 1 ? { w: (w * k) / dpr, h: (h * k) / dpr } : null;
  if (k < 2 || k < fitted * 0.7 || !fewColors(img)) return null;
  return { w: (w * k) / dpr, h: (h * k) / dpr };
}

// Смена кадра в просмотре (GameGallery и «Избранное»): наплыв 140 мс, а на телефоне — картинка идёт за пальцем.
// Двигаем только transform и opacity; «Уменьшить движение» — смена сразу, за пальцем идёт, но не доезжает
const FADE_MS = 140;
const GAP = 16;                          // зазор между картинками в ленте свайпа, точек вёрстки
const EASE = 'cubic-bezier(.2, 0, 0, 1)';
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// Анимация на холсте плеера устройства (режим «это устройство», galleryDevice.js) — та же «картинка» просмотра: свайп двигает холст
const imgOf = (viewRef) => viewRef.current?.querySelector(':scope > img:not(.gallery-layer), :scope > canvas.gallery-canvas') || null;
// want вида «canvas:<альбом>» — кадр на холсте, а не адрес: у него нет копии для наплыва, смена — сразу
export const CANVAS_PIC = 'canvas:';

// Копия кадра рядом с настоящим: тот же ящик, что у img (в точках вёрстки — getBoundingClientRect даёт точки экрана).
// Картинка уже в кэше браузера, поэтому появляется сразу. Кладём перед img: прежний кадр лежит под новым.
// Грузится так же, как img: картинки сайтов (просмотр в окне игры «Найти») идут без Referer — с ним сайт может не отдать
function layerOf(view, img, src) {
  const k = pageZoom();
  const r = img.getBoundingClientRect();
  const v = view.getBoundingClientRect();
  const el = document.createElement('img');
  el.className = 'gallery-layer';
  el.alt = '';
  el.draggable = false;
  el.referrerPolicy = img.referrerPolicy;
  Object.assign(el.style, { left: `${(r.left - v.left) / k}px`, top: `${(r.top - v.top) / k}px`, width: `${r.width / k}px`, height: `${r.height / k}px` });
  el.src = src;
  img.before(el);
  return el;
}
// Снять слой наплыва (fx) или ленты свайпа (strip): остановить движение и убрать копии
function drop(st, name) {
  const x = st[name];
  if (!x) return;
  st[name] = null;
  x.anims.forEach((a) => a.cancel());
  x.layers.forEach((l) => l.remove());
  if (x.img) x.img.style.transform = '';
}

// want — адрес картинки, которую надо показать ('' — картинки нет: ролик, Spine, Live2D, ничего не открыто). Возвращает
// { shown, swipe }: shown — адрес, который лежит на экране (новая картинка занимает место только после img.decode(), старая
// остаётся, пока та не готова); swipe — props для окна просмотра. instant — без наплыва и ожидания (кадры анимации).
// neighbor(dir) — для свайпа: null — туда листать нельзя, '' — можно, но там не картинка, иначе адрес соседней;
// go(dir) — перелистнуть; blocked() — жест сейчас не листает (картинка увеличена); fade — длина наплыва, мс («Как кино» — долгий)
export function useGalleryImage(want, viewRef, { instant = false, neighbor, go, blocked, fade = FADE_MS } = {}) {
  const [shown, setShown] = useState(want);
  // Изменяемое состояние жестов и слоёв: живёт между отрисовками, на отрисовку не влияет (читаем его только в обработчиках и эффектах)
  const ref = useRef(null);
  if (ref.current === null) ref.current = { seq: 0, last: -1e9, fx: null, strip: null, swap: null, cut: false, drag: null, took: false, settle: 0 };
  // Не с чего плыть (первый показ, ролик, Spine), кадры анимации или холст — сразу
  const direct = !want || !shown || instant || want.startsWith(CANVAS_PIC) || shown.startsWith(CANVAS_PIC);
  if (direct && shown !== want) setShown(want);

  useEffect(() => {
    const st = ref.current;
    const my = ++st.seq;
    const now = performance.now();
    // Шаги чаще раза в 140 мс (держат клавишу) меняют кадр без наплыва; свайп уже проехал — наплыв не нужен
    const quick = now - st.last < FADE_MS || st.cut;
    // Отсчёт — от прошлого шага между картинками: открытие просмотра шагом не считается
    const stepping = !direct && want !== shown;
    if (stepping) st.last = now;
    st.cut = false;
    // Новое нажатие сразу доводит прежний наплыв до конца: слоёв не больше двух
    drop(st, 'fx');
    if (!stepping) return undefined;
    let open = true;
    const probe = new Image();
    // Как сам img (без Referer у картинок сайтов, см. layerOf): иначе проба просила бы картинку второй раз и могла получить отказ
    probe.referrerPolicy = imgOf(viewRef)?.referrerPolicy || '';
    probe.src = want;
    (probe.decode ? probe.decode() : Promise.resolve()).catch(() => { /* не открылась — покажем как есть, ошибку увидит сам img */ }).then(() => {
      open = false;
      // Пока ждали, нажали ещё: этот кадр уже не нужен
      if (my !== st.seq) return;
      const el = imgOf(viewRef);
      st.swap = { from: shown, to: want, quick, was: el?.naturalHeight ? el.naturalWidth / el.naturalHeight : 0, now: probe.naturalHeight ? probe.naturalWidth / probe.naturalHeight : 0 };
      setShown(want);
    });
    // Пролистали раньше, чем он загрузился, — загрузку обрываем: иначе быстрое листание копит их, и последний кадр ждёт за всеми
    return () => { if (open) probe.src = ''; };
  }, [want, instant]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const st = ref.current;
    // Новый кадр на месте: копии свайпа (соседа, под ним лежал новый) больше не нужны
    const s = st.strip;
    drop(st, 'strip');
    // Лента ещё доезжала к соседу, а её снял новый кадр играющей анимации (или догрузившаяся картинка): доезд оборван, done()
    // не придёт — листаем сразу, иначе быстрый свайп по анимации терялся
    if (s && s.dir && !s.committed) { s.committed = true; st.cut = true; go(s.dir); }
    const sw = st.swap;
    st.swap = null;
    const view = viewRef.current;
    const el = imgOf(viewRef);
    if (!sw || sw.to !== shown || !view || !el || sw.quick || reducedMotion()) return;
    const old = layerOf(view, el, sw.from);
    const anims = [el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: fade, easing: 'linear' })];
    // Другая пропорция: края старого кадра не прикрыты новым — гасим и его, иначе они пропадут за один кадр
    if (sw.was && sw.now && Math.abs(sw.was - sw.now) > 0.01) anims.push(old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: fade, easing: 'linear', fill: 'forwards' }));
    st.fx = { anims, layers: [old] };
    const mine = st.fx;
    Promise.all(anims.map((a) => a.finished)).then(() => { if (st.fx === mine) drop(st, 'fx'); }, () => { /* оборвали новым нажатием */ });
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { drop(ref.current, 'fx'); drop(ref.current, 'strip'); }, []);
  // Картинку сняли с экрана недогруженной (быстро листают варианты, закрыли просмотр): браузер продолжал бы её качать, и следующая
  // ждала бы места в очереди. Адрес снимаем — загрузка обрывается, событий у снятой картинки уже нет
  useEffect(() => {
    const el = imgOf(viewRef);
    return () => { if (el instanceof HTMLImageElement && !el.isConnected && !el.complete) el.removeAttribute('src'); };
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps

  const edge = (dx) => (neighbor && neighbor(dx > 0 ? -1 : 1) === null ? dx / 3 : dx);   // у края списка палец тянет втрое слабее
  const slide = (x) => { const s = ref.current.strip; if (s) { s.img.style.transform = `translateX(${x}px)`; s.layers.forEach((l) => { l.style.transform = `translateX(${x + l.off}px)`; }); } };

  // Отпустили: доезд к соседу или возврат. v — скорость пальца, точек вёрстки в мс
  const release = (x0, dx, v) => {
    const st = ref.current;
    const s = st.strip;
    if (!s) return;
    let dir = 0;
    if (dx < -s.step / 4 || v < -0.4) dir = 1;
    if (dx > s.step / 4 || v > 0.4) dir = -1;
    if (dir && neighbor?.(dir) === null) dir = 0;
    const x1 = -dir * s.step;
    const rem = Math.abs(x1 - x0);
    const vt = v * Math.sign(x1 - x0);      // > 0 — палец шёл туда же, куда едет картинка
    let ms = dir ? 220 : 180;
    let easing = EASE;
    if (vt > 0.2 && rem > 1) {
      // После взмаха картинка продолжает со скоростью пальца и дальше только тормозит: наклон кривой в начале m — скорость
      // пальца в долях пути за время, опорные точки на трети по x
      ms = clamp((2.3 * rem) / vt, 140, 300);
      const m = Math.min(3, (vt * ms) / rem);
      easing = `cubic-bezier(.333, ${(m / 3).toFixed(3)}, .667, 1)`;
    }
    const my = ++st.settle;
    const done = () => {
      if (my !== st.settle || st.strip !== s) return;
      // Ушли к соседу: копии остаются, пока на их месте не встанет настоящий кадр (layout-эффект выше), без наплыва
      if (dir) {
        s.committed = true;
        st.cut = true;
        go(dir);
        // Кадр так и не сменился (тот же адрес, картинка не открылась) — не оставляем ленту висеть за краем
        setTimeout(() => { if (st.strip === s) drop(st, 'strip'); }, 4000);
      } else drop(st, 'strip');
    };
    if (reducedMotion()) { slide(x1); done(); return; }
    // Куда едет лента: снимет её новый кадр посреди доезда — layout-эффект выше долистает сам
    s.dir = dir;
    const move = (el, off) => el.animate([{ transform: `translateX(${x0 + off}px)` }, { transform: `translateX(${x1 + off}px)` }], { duration: ms, easing, fill: 'forwards' });
    s.anims = [move(s.img, 0), ...s.layers.map((l) => move(l, l.off))];
    Promise.all(s.anims.map((a) => a.finished)).then(done, () => { /* схватили посреди доезда */ });
  };

  const swipe = {
    onPointerDown: (e) => {
      const st = ref.current;
      // Касание кнопки, панели или полосы перемотки — не жест ленты, даже пока лента ещё доезжает после свайпа: «разобран лентой»
      // от прошлого свайпа к нему не относится, иначе touchend отменил бы нажатие крестика или стрелки как «нажатие после жеста»
      if (e.target.closest?.('.gallery-bar, .vseek, button')) { if (!st.drag) st.took = false; return; }
      // Только палец: мышь нажатием листает и тянет увеличенную картинку. Жест на панели, на полосе перемотки и на увеличенной
      // картинке картинку не листает
      if (e.pointerType === 'mouse' || !shown || !go || blocked?.()) return;
      if (st.strip?.committed) return;   // уже перелистнули, ждём новый кадр
      if (st.drag) { st.drag.multi = true; return; }   // второй палец — это увеличение, не листание
      const img = imgOf(viewRef);
      if (!img) return;
      st.took = false;
      let base = 0;
      const grab = !!st.strip;
      // Схватили картинку посреди доезда — тянем с того места, где она сейчас
      if (grab) {
        base = new DOMMatrixReadOnly(getComputedStyle(st.strip.img).transform).m41;
        st.settle += 1;
        st.strip.anims.forEach((a) => a.cancel());
        st.strip.anims = [];
        st.strip.dir = 0;
        slide(base);
        st.took = true;
      }
      st.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, base, axis: grab ? 'x' : null, step: grab ? st.strip.step : 0, pts: [{ x: 0, t: performance.now() }], multi: false };
    },
    onPointerMove: (e) => {
      const st = ref.current;
      const d = st.drag;
      if (!d || e.pointerId !== d.id) return;
      const rx = e.clientX - d.x;
      if (!d.axis) {
        // Ось выбираем один раз, после 10 точек: вбок — листаем кадры, вверх-вниз — альбомы (старый жест, touchend)
        if (Math.hypot(rx, e.clientY - d.y) < 10) return;
        if (Math.abs(e.clientY - d.y) > Math.abs(rx)) { st.drag = null; return; }
        d.axis = 'x';
        st.took = true;
        const view = viewRef.current;
        const img = imgOf(viewRef);
        if (!view || !img) { st.drag = null; return; }
        drop(st, 'fx');
        const step = img.getBoundingClientRect().width / pageZoom() + GAP;
        const layers = [];
        for (const dir of [-1, 1]) {
          const src = neighbor?.(dir);
          if (src) { const l = layerOf(view, img, src); l.off = dir * step; layers.push(l); }
        }
        st.strip = { img, layers, anims: [], step, committed: false };
        // Ширина шага — и в самом жесте: ленту может снять новый кадр играющей анимации (end ниже)
        d.step = step;
      }
      const dx = rx / pageZoom();
      d.pts.push({ x: dx, t: performance.now() });
      if (d.pts.length > 8) d.pts.shift();
      slide(d.base + edge(dx));
    },
    onPointerUp: (e) => end(e),
    onPointerCancel: (e) => end(e),
  };
  function end(e) {
    const st = ref.current;
    const d = st.drag;
    if (!d || e.pointerId !== d.id) return;
    st.drag = null;
    if (d.axis !== 'x') return;
    const dx = (e.clientX - d.x) / pageZoom();
    const now = performance.now();
    // Скорость — по точкам последних 100 мс; палец стоял дольше — 0
    const p0 = d.pts.find((p) => now - p.t <= 100);
    const v = e.type === 'pointercancel' || d.multi ? 0 : p0 && now - p0.t > 0 ? (dx - p0.x) / (now - p0.t) : 0;
    const moved = e.type === 'pointercancel' || d.multi ? 0 : dx;
    if (!st.strip) {
      // Ленту снял новый кадр играющей анимации (у кадра с сервера свой адрес на каждый показ — layout-эффект выше): жест всё равно
      // листает, только без доезда. Иначе свайп по анимации в режиме «сервер» не делал ничего, а touchend не листает — took()
      if (!d.step) return;
      // Как в release: назад важнее (взмах вправо в конце жеста перебивает путь влево)
      const x = d.base + moved;
      let dir = x > d.step / 4 || v > 0.4 ? -1 : x < -d.step / 4 || v < -0.4 ? 1 : 0;
      if (dir && neighbor?.(dir) === null) dir = 0;
      if (dir) { st.cut = true; go(dir); }
      return;
    }
    release(d.base + edge(moved), d.base + moved, v);
  }
  // took() — жест разобран здесь: touchend не листает второй раз, а нажатие после него (click) отменяет
  return { shown: direct ? want : shown, swipe, took: () => ref.current.took };
}

// Строки вкладок «Сцены» и «Диалоги»: одна на каждую сцену, которую можно смотреть. Альбом со сценарием — своя строка, а у
// альбома со сценами-гостями (album.scenes) — по строке на гостя (открывается с его номером n). dialogue — альбомы «dialogue»
// (диалоги без своих картинок), иначе все остальные со сценарием. Порядок — как в игре. Одинаковые названия внутри вкладки
// нумеруем здесь, по порядку («Herb Doctor 3»): в игре их много, а сервер их не различает. Сводка (album.sum) есть только у
// оглавления после пересборки — без неё строка просто покажет название. o — место сцены: список самой игры, номера, порядок сюжета,
// концовки в конце (сервер, sceneOrder.js); у прежнего оглавления его нет — порядок альбомов. anim — у события сцены есть анимация (animStill.js)
const placeOf = (x) => (Number.isInteger(x.o) ? { o: x.o } : {});
// look — { cover, peek }: обложка и кадры живой плитки в нынешнем виде героини (lookPick.js), у сцены, которую он меняет. SceneList берёт их
// вместо обычных
const lookOf = (x) => (x.look ? { look: x.look } : {});
export const sceneRows = (albums, dialogue) => {
  const rows = [];
  const links = dialogue ? null : animLinks(albums);
  // Событие — как у «Найдено в игре» (rowEvent)
  const anim = (a, n, files, sum) => !!links && !sum?.a && sceneHasAnim(sceneEvent(a, n), files, links);
  for (const a of albums) {
    if (!a.script || (a.kind === 'dialogue') !== dialogue) continue;
    // Название сцены — последняя часть ключа; «#par», «#loop» и подобное — пометки сервера, а не имя
    const name = a.title || keyName(a.key);
    if (Array.isArray(a.scenes) && a.scenes.length) {
      a.scenes.forEach((g, n) => rows.push({ album: a, n, title: g.t || name, sum: g.sum, cover: a.files[g.f?.[0]] || a.cover || a.files[0], ...lookOf(g),
        ...placeOf(g), ...(anim(a, n, (g.f || []).map((i) => a.files[i]), g.sum) ? { anim: true } : {}) }));
    } else rows.push({ album: a, n: 0, ...placeOf(a), title: name, sum: a.sum, cover: a.cover || a.files[0], ...lookOf(a), ...(anim(a, 0, a.files, a.sum) ? { anim: true } : {}) });
  }
  if (rows.every((r) => Number.isInteger(r.o))) rows.sort((a, b) => a.o - b.o);
  const total = new Map();
  for (const r of rows) total.set(r.title, (total.get(r.title) || 0) + 1);
  const seen = new Map();
  return rows.map((r) => {
    if (total.get(r.title) < 2) return r;
    const no = (seen.get(r.title) || 0) + 1;
    seen.set(r.title, no);
    return { ...r, title: `${r.title} ${no}` };
  });
};

// Теги всей игры (сервер: gallery.js, gameTags): { of: кадр → его теги, has: тег → его кадры }. null — ещё не пришли или
// сервер не ответил: кнопки «Теги» нет. Пусто — разметчик игру ещё не прошёл: кнопка есть, панель говорит почему
export const useTagIndex = (id, on) => {
  const [res, setRes] = useState({ id: '', index: null });
  useEffect(() => {
    if (!on) return undefined;
    let alive = true;
    fetch(`/api/gallery/${encodeURIComponent(id)}/tags`).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((d) => {
      if (!alive || !d) return;
      const of = new Map();
      const has = new Map();
      for (const { tag, f } of d.tags || []) {
        const files = f.map((i) => d.files[i]);
        has.set(tag, new Set(files));
        for (const file of files) (of.get(file) || of.set(file, []).get(file)).push(tag);
      }
      setRes({ id, index: { of, has, hidden: d.hidden || [] } });
    });
    return () => { alive = false; };
  }, [id, on]);
  return res.id === id ? res.index : null;
};

// Кадры сцены — строки вкладок «Сцены» и «Диалоги» (galleryView.js, sceneRows)
export const rowFiles = (r) => (r.album.scenes?.length ? (r.album.scenes[r.n]?.f || []).map((i) => r.album.files[i]) : r.album.files).filter(Boolean);

// Кадры живой плитки сцены (SceneList): до 5 равномерно по сцене; то же считает сервер для окна «Сцены» (libraryScenes.js,
// r.peek). У наборов Spine и Live2D и у диалогов менять нечего
export const peekFrames = (r) => {
  if (r.look && r.album.kind !== 'dialogue') return r.look.peek || [];
  if (r.peek) return r.peek;
  if (!r.album.files || r.album.spine || r.album.live2d || r.album.kind === 'dialogue') return [];
  const files = rowFiles(r);
  const n = Math.min(5, files.length);
  return n < 2 ? [] : Array.from({ length: n }, (_, k) => files[Math.floor((k * files.length) / n)]);
};

// Подходит ли набор кадров (один кадр или вся сцена): на нём есть все выбранные теги (у сцены — хоть на разных кадрах) и нет
// ни одного из исключённых
export const hasTags = (files, picked, index, not = []) => picked.every((tag) => files.some((f) => index.has.get(tag)?.has(f)))
  && !not.some((tag) => files.some((f) => index.has.get(tag)?.has(f)));

// Числа для панели «Теги»: сколько наборов подходит и сколько из них с каждым тегом. → { counts: [{ tag, n }], total }
export const tagCounts = (items, picked, not, index) => {
  const fit = items.filter((files) => hasTags(files, picked, index, not));
  const seen = new Map();
  for (const files of fit) {
    for (const tag of new Set(files.flatMap((f) => index.of.get(f) || []))) seen.set(tag, (seen.get(tag) || 0) + 1);
  }
  return { counts: [...seen].map(([tag, n]) => ({ tag, n })), total: fit.length };
};
