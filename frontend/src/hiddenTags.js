import { useSyncExternalStore } from 'react';
import { httpError } from './apiError';
import { forgetFindAnswers } from './findData';
import { forgetPreviewFrames } from './coverPreview';
import { forgetFeeds } from './feedMemory';

// «Не показывать» (сервер: services/hidden.js, /api/hide-tags): список тегов человека и способ — убрать совсем (hide) или
// оставить размытым с «Показать» (blur). Одно хранилище на всё окно: библиотека, полки Главной, «Найти», галерея и ленты
// спрашивают отсюда, поэтому правка в «Настройках» или в окне игры действует везде сразу.
//
// of — таблица «имя темы → запись списка», её считает сервер по словарям тегов: «хоррор» в списке — это и horror, и
// «ホラー» с сайта, и scary. Окну остаётся привести тег к простому виду и посмотреть в таблицу.
// shown — что человек открыл нажатием «Показать»: до перезагрузки страницы, в базу не пишется
const EMPTY = { tags: [], mode: 'hide', of: {}, shown: new Set() };
let snap = EMPTY;
const subs = new Set();
const set = (next) => { snap = { ...snap, ...next }; subs.forEach((fn) => fn()); };

export const plainTag = (tag) => String((tag && typeof tag === 'object' ? tag.name || tag.tag : tag) ?? '').toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

const take = (d) => {
  const next = { tags: d.tags || [], mode: d.mode === 'blur' ? 'blur' : 'hide', of: d.of || {} };
  // Тот же список — тот же объект: библиотека не пересчитывается при каждой загрузке
  if (JSON.stringify([next.tags, next.mode]) !== JSON.stringify([snap.tags, snap.mode])) set(next);
};

export async function loadHidden() {
  try {
    const res = await fetch('/api/hide-tags');
    if (res.ok) take(await res.json());
  } catch { /* нет связи — как без списка: ничего не прячем */ }
}

// { add, remove, mode } → новый список. Подбор на «Найти» и на Главной игр со скрытым тегом не показывает: его ответы устарели
export async function changeHidden(body) {
  const res = await fetch('/api/hide-tags', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw httpError(res, data);
  take(data);
  forgetFindAnswers();
  forgetPreviewFrames();
  forgetFeeds();   // лента из памяти (feedMemory.js) собрана со старым списком: прятала бы не то
  return snap;
}

export const useHidden = () => useSyncExternalStore((fn) => { subs.add(fn); return () => subs.delete(fn); }, () => snap);
export const hiddenNow = () => snap;

// Запись списка, из-за которой это скрыто, или ''. Теги — строки (библиотека, «Найти», теги картинок) и объекты { name }
export function hiddenTagOf(tags, hid = snap) {
  if (!hid.tags.length || !Array.isArray(tags)) return '';
  for (const tag of tags) {
    const hit = hid.of[plainTag(tag)];
    if (hit) return hit;
  }
  return '';
}

// Убрать ли совсем: способ «убирать» и тег из списка
export const isGone = (tags, hid = snap) => hid.mode === 'hide' && !!hiddenTagOf(tags, hid);

// «Показать» — открыть одну закрытую вещь (key) до перезагрузки страницы
export function reveal(key) {
  if (snap.shown.has(key)) return;
  set({ shown: new Set([...snap.shown, key]) });
}

// Свойства для блока с картинкой при «размывать»: hit — запись списка (от hiddenTagOf или от сервера, поле veil), key — что
// это за вещь. Пусто — закрывать нечего или человек уже нажал «Показать». Размытие и подпись рисует CSS по data-veil
// (styles/library.css), нажатие ловит один обработчик ниже — блоку ничего своего писать не надо
export function veilOf(hid, hit, key, t) {
  if (!hit || hid.mode !== 'blur' || hid.shown.has(key)) return null;
  return { 'data-veil': key, 'data-veil-label': t.hidden_show, 'data-tip': t.hidden_by(hit) };
}

// Нажатие на закрытое — «Показать», а не то, что блок делает обычно (открыть игру, кадр, сцену): на захвате, раньше его
// собственных обработчиков. С клавиатуры кнопка шлёт тот же click
if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    const el = e.target instanceof Element ? e.target.closest('[data-veil]') : null;
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    reveal(el.dataset.veil);
  }, true);
}

// То же для обложки игры библиотеки: const veil = useGameVeil(t); <div className="cover" {...veil(game)}>
export const useGameVeil = (t) => {
  const hid = useHidden();
  return (game) => (game ? veilOf(hid, hiddenTagOf(game.tags, hid), `game:${game.id}`, t) : null);
};
