import { early } from './early';

// Кто вошёл: ответ GET /api/me, страница спрашивает его до первой отрисовки и после входа. Владелец видит всё, остальные
// люди — библиотеку, свои сейвы и заметки (api/src/utils/access.js); кнопки, которых для них нет, не рисуем, а
// запросы, на которые сервер ответит отказом, не шлём.
// Нет ответа (вход не выполнен, сервер не ответил) — считаем владельцем: показывать там всё равно нечего, а урезанный
// интерфейс у владельца после сбоя связи был бы хуже лишней кнопки, которую сервер всё равно не пропустит
let current = null;

export const currentMe = () => current;
export const isOwner = () => !current || current.isOwner;
// Четыре права человека (api/src/routes/auth.js). У владельца и без ответа — все, как и в isOwner
const ALL_RIGHTS = { request: true, download: true, upload: true, view: true };
export const rights = () => (isOwner() ? ALL_RIGHTS : current.rights || {});

export async function loadMe() {
  try {
    // Без срока зависший ответ оставил бы белый экран: main.jsx ждёт его до первой отрисовки
    const res = await early('/api/me', { signal: AbortSignal.timeout(8000) });
    current = res.ok ? await res.json() : null;
  } catch {
    current = null;
  }
  return current;
}

// В другой вкладке этого же браузера мог войти другой человек: кука одна на всех вкладок, а эта страница ещё показывает
// прежнего и отправила бы его заметку в чужую строку. Спрашиваем сервер, не трогая current: нет ответа — считаем, что тот же
export async function personChanged() {
  if (!current) return false;
  try {
    const res = await fetch('/api/me');
    if (!res.ok) return false;
    const now = await res.json();
    return !!now?.id && now.id !== current.id;
  } catch {
    return false;
  }
}

// Выход на этом устройстве — в меню, в «Настройках» и на экране замка. true — только если сервер вход закрыл или его уже нет (401).
// Нет сети, сервер перезапускается (502 от прокси) — вход жив, и после обновления страницы библиотека была бы открыта:
// тогда false, и вызвавший остаётся на месте, ничего не стирает и говорит, что связи нет
let closing = false;
let closed = false;
export async function signOut() {
  closing = true;
  closed = false;
  try {
    // Срок — чтобы нажатие не осталось без ответа на минуты, когда сеть есть, а сервер молчит
    const res = await fetch('/api/logout', { method: 'POST', signal: AbortSignal.timeout(8000) });
    return closed || res.ok || res.status === 401;
  } catch {
    return closed;
  } finally {
    closing = false;
  }
}

// Закрывая вход, сервер сначала рвёт веб-сокет и только потом отвечает на выход. Соединения разные, и ответ бывает позже
// разрыва: перезагрузка по разрыву (App.jsx) оборвала бы его, и удавшийся выход выглядел бы потерянной связью. Пока свой выход
// идёт, такой разрыв — уже подтверждение; true — страницу не перезагружать, дальше её ведёт вызвавший signOut
export const closedBySignOut = () => {
  closed = closing;
  return closing;
};

// Запомненное страницей (поиск, вид, подборка, тег, статус, открытый хостинг) лежит в браузере одно на всех, кто в нём
// входит. Пока человек один, оно нужно как есть — «как оставил, так и застал». Когда рядом есть другие, при входе и
// выходе его стираем: иначе поиск одного оказывался бы в строке другого
const KEPT = ['rpg_search', 'rpg_view', 'rpg_libview', 'rpg_libsize', 'rpg_libtitles', 'rpg_libgroup', 'rpg_libshut', 'rpg_libplace', 'rpg_libviewrow', 'rpg_list', 'rpg_tag', 'rpg_langf', 'rpg_status', 'rpg_fullscreen', 'rpg_gallery_at', 'rpg_gallery_fill', 'rpg_scene_at'];
export function forgetPreferences() {
  if (!current?.shared) return;
  for (const store of [localStorage, sessionStorage]) {
    for (const key of KEPT) {
      try { store.removeItem(key); } catch { /* закрытое хранилище — нечего стирать */ }
    }
  }
  window.dispatchEvent(new Event('rpg-forget'));
}
