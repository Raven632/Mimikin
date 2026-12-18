import { useSyncExternalStore } from 'react';
import { getCoverUrl, getMediaUrl } from './coverUrl';
import { readGameLock, readGameOpen, readNoSpoilers } from './foundScenes';
import { layersOpen } from './layers';
import { reducedMotion } from './windowFly';
import { galleryUrl } from './apiUrl';

// Предпросмотр на обложке, «Кадры по кругу»: задержали мышь на карточке — вместо обложки по очереди идут кадры самой игры,
// внизу чёрточки по числу кадров. На телефоне наведения нет: играет карточка, что остановилась ближе всех к середине экрана.
// Кадры — те же, что «Из игры» в окне игры (сервер: services/gameCg.js — персонажи и сцены, «Без спойлеров», скрытые теги);
// галереи у игры нет или разметчик её ещё не прошёл — сохранённые кадры магазина, как «Из магазина» в окне игры.
// Состояние одно на страницу, а не у каждой карточки: играет всегда одна, и сетка из сотен карточек не перерисовывается —
// о смене кадра узнают только та, что играла, и та, что начала (CoverPreview.jsx). До первого наведения ни одного запроса
export const PREVIEW_HOVER = 300;
export const PREVIEW_REST = 500;
export const PREVIEW_STEP = 1200;
export const PREVIEW_MAX = 6;

// Выбор этого устройства, как «Скрывать обложки»; по умолчанию включено
const KEY = 'rpg_cover_preview';
export const previewOn = () => {
  try { return localStorage.getItem(KEY) !== '0'; } catch { return true; }
};
export const setPreviewOn = (on) => {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* без хранилища выбор живёт до перезагрузки */ }
  if (!on) stop();
};
// «Экономия трафика» в браузере или системе: кадры — это до шести лишних картинок на карточку
const dataSaver = () => !!navigator.connection?.saveData || !!window.matchMedia?.('(prefers-reduced-data: reduce)').matches;
const touchOnly = () => !!window.matchMedia?.('(hover: none)').matches;

let playing = null;   // { key, slides: [адрес | null — сама обложка], at } — новый объект на каждую смену
let run = null;       // { key, el, timer, ctl, watch }
let pending = null;   // наведение, которое ещё не выждало своё: { key, timer }
const subs = new Set();
const emit = () => subs.forEach((f) => f());
const subscribe = (f) => { subs.add(f); return () => subs.delete(f); };

// Что играет на карточке key; null — ничего
export const usePreview = (key) => useSyncExternalStore(subscribe, () => (playing?.key === key ? playing : null));

// Можно ли играть на этой карточке прямо сейчас. Под «Скрыть» (H) кадров нет совсем: их даже не спрашиваем
// Обложку закрыл список «Не показывать» (hiddenTags.js, data-veil) — тоже нет: кадры игры выдали бы то, что закрыто
const canPlay = (el) => el.isConnected && !document.hidden && !layersOpen() && !el.closest('.covers-hidden') && !el.querySelector('[data-veil]')
  && previewOn() && !reducedMotion() && !dataSaver();

export function stop() {
  if (pending) { clearTimeout(pending.timer); pending = null; }
  if (!run) return;
  clearTimeout(run.timer);
  run.ctl.abort();
  run.watch?.disconnect();
  run = null;
  if (playing) { playing = null; emit(); }
}

// Ответ подбора — в памяти до перезагрузки страницы: второй раз карточка начинает сразу. Кадры магазина в него не кладём:
// они приходят со списком игр и после поиска данных меняются
const picked = new Map();
// Список «Не показывать» поменяли — кадры подбираются заново
export const forgetPreviewFrames = () => picked.clear();
async function framesOf(game, signal) {
  // «Без спойлеров» — как у CG карточки (GameCardPics): общий выбор закрывает начатую игру, замок этой игры, включённый руками, — и не
  // начатую (force)
  const byHand = readGameLock(game.id);
  const nospoil = (readNoSpoilers() && !readGameOpen(game.id)) || byHand;
  const key = `${game.id}|${nospoil ? 1 : 0}${byHand ? 'f' : ''}`;
  let got = picked.get(key);
  if (!got) {
    const res = await fetch(`/api/gallery/${encodeURIComponent(game.id)}/picks${nospoil ? `?nospoil=1${byHand ? '&force=1' : ''}` : ''}`, { signal });
    if (!res.ok) return [];
    const data = await res.json();
    // own — у игры есть свои картинки, но показать сейчас нечего («Без спойлеров» — сцены не найдены; разметчик отсёк игру):
    // кадрами магазина их не подменяем
    // Кадр с пометкой veil закрыт списком «Не показывать» при «размывать»: сам по себе он на обложке не появляется
    // tagged: false — разметчик игру ещё не прошёл, и в подбор попадают фоны (море, занавес): берём кадры магазина
    got = data.tagged === false ? { files: [], own: false }
      : { files: (data.frames || []).filter((f) => !f.veil).map((f) => f.file), own: !!data.held || !!data.barred };
    picked.set(key, got);
  }
  if (got.files.length) return got.files.map((f) => galleryUrl(game.id, 'thumb', f));
  return got.own ? [] : (game.screens || []).map((src) => getMediaUrl(src, 360));
}

async function start(key, el, game) {
  if (run?.key === key) return;
  stop();
  if (!canPlay(el)) return;
  const mine = { key, el, timer: 0, ctl: new AbortController(), watch: null };
  run = mine;
  const frames = await framesOf(game, mine.ctl.signal).catch(() => null);
  if (run !== mine) return;
  // Первый кадр круга — сама обложка: она уже на экране, и чёрточки появляются сразу, пока грузится следующий
  const list = getCoverUrl(game) ? [null, ...(frames || []).slice(0, PREVIEW_MAX - 1)] : (frames || []).slice(0, PREVIEW_MAX);
  if (list.filter(Boolean).length < 1) { stop(); return; }
  // Нажали H, пока кадры идут, — обложка возвращается сразу, а не со следующим кадром
  const root = el.closest('.app-container');
  if (root) {
    mine.watch = new MutationObserver(() => { if (run === mine && !canPlay(el)) stop(); });
    mine.watch.observe(root, { attributes: true, attributeFilter: ['class'] });
  }
  // Кадр показываем, когда он уже загружен: иначе обложка мигала бы пустотой. Каждый грузим один раз
  const loads = new Map();
  const load = (src) => {
    if (!src) return Promise.resolve(true);
    if (!loads.has(src)) {
      loads.set(src, new Promise((done) => {
        const img = new Image();
        img.onload = () => done(true);
        img.onerror = () => done(false);
        img.src = src;
      }));
    }
    return loads.get(src);
  };
  let at = -1;
  const next = async () => {
    for (;;) {
      if (run !== mine) return;
      if (!canPlay(el)) { stop(); return; }
      const to = (at + 1) % list.length;
      if (await load(list[to])) { at = to; break; }
      if (run !== mine) return;
      // Битый кадр выбрасываем; остался один — листать нечего
      list.splice(to, 1);
      if (to < at) at -= 1;
      if (list.length < 2) { stop(); return; }
    }
    if (run !== mine) return;
    playing = { key, slides: list.slice(), at };
    emit();
    // Пока этот кадр на экране, следующий уже грузится
    if (list.length > 1) load(list[(at + 1) % list.length]);
    mine.timer = setTimeout(next, PREVIEW_STEP);
  };
  next();
}

// Мышь: карточка зовёт это из onPointerEnter и onPointerLeave. Палец наведения не даёт — у телефона свой путь ниже
export function previewEnter(e, key, game) {
  if (e.pointerType !== 'mouse' || touchOnly()) return;
  const el = e.currentTarget;
  if (pending) clearTimeout(pending.timer);
  pending = { key, timer: setTimeout(() => { pending = null; start(key, el, game); }, PREVIEW_HOVER) };
}
export function previewLeave(key) {
  if (pending?.key === key) { clearTimeout(pending.timer); pending = null; }
  if (run?.key === key) stop();
}

// Телефон: карточки библиотеки называют себя (CoverPreview.jsx), и после остановки прокрутки играет та, чья обложка ближе
// всех к середине экрана; две в одном ряду — левая. Слушаем прокрутку страницы, только пока на ней есть такие карточки
const cards = new Map();   // key → game
let rest = 0;
function nearest() {
  if (layersOpen() || !cards.size) return;
  const midY = window.innerHeight / 2, midX = window.innerWidth / 2;
  let best = null;
  for (const el of document.querySelectorAll('.library .game-card[data-game]')) {
    const key = `lib:${el.dataset.game}`;
    if (!cards.has(key)) continue;
    const r = (el.querySelector('.card-cover') || el).getBoundingClientRect();
    if (r.bottom <= 0 || r.top >= window.innerHeight) continue;
    const dy = Math.abs(r.top + r.height / 2 - midY), dx = Math.abs(r.left + r.width / 2 - midX);
    // Ряд важнее места в ряду: два пикселя разницы по высоте — тот же ряд
    if (!best || dy < best.dy - 2 || (Math.abs(dy - best.dy) <= 2 && (dx < best.dx - 2 || (Math.abs(dx - best.dx) <= 2 && r.left < best.left)))) {
      best = { el, key, dy, dx, left: r.left };
    }
  }
  if (best) start(best.key, best.el, cards.get(best.key));
}
function onScroll() {
  // Листают дальше — обложка возвращается сразу
  if (run?.key.startsWith('lib:')) stop();
  clearTimeout(rest);
  rest = setTimeout(nearest, PREVIEW_REST);
}
export function registerCard(key, game) {
  if (!touchOnly()) return () => {};
  if (!cards.size) window.addEventListener('scroll', onScroll, { passive: true });
  cards.set(key, game);
  return () => {
    cards.delete(key);
    if (!cards.size) { window.removeEventListener('scroll', onScroll); clearTimeout(rest); }
  };
}
