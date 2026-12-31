import { httpError } from './apiError';
import { confirmDialog } from './confirm';
import { hideOnLeave } from './coversHidden';
import { layersOpen } from './layers';
import { mood } from './mimicMood';
import { locale, savedLang } from './locales';
import { isOwner } from './me';
import { reportTrouble } from './gameTrouble';
import { gameLocked } from './foundScenes';
import { isHomeHost, gameOrigin } from './gameOrigin';
import { deviceKind, handoffPost, tabId, waitReady } from './handoff';
import { isRgss } from './engine';

// Запуск игры: отмечаем время и открываем игру.
// Общий код для модалки и блока «Продолжить»: иначе отметка времени
// разойдётся между ними при первой же правке.
//
// Игра живёт на своём адресе (сервер игр, api/src/routes/play.js): её код чужой и не должен
// работать с входом библиотеки. Адрес с ключом этой игры даёт сервер; открывает его рамка на весь
// экран (GameFrame) — событием rpg-play, его слушает App. Так страница-приложение на айфоне
// остаётся собой: переход на другой адрес открыл бы игру во встроенном браузере с его панелью.
// По-старому (GAME_ISOLATION=off) сервер отвечает mode: 'page' — переходим на страницу игры.
// Не вышло — ошибка с кодом ответа: текст для человека по ней делает errorText (apiError.js)
// mark — открыть сразу на моменте (rpg-fixes, setupSceneMarks), slot — на сейве игры (ключ слота, setupSlotLaunch):
// игра загрузит его вместо титула. Включено «Прятать, когда ухожу со страницы» — игра открывается уже скрытой (hide=1)
// Запрос на запуск, который можно оборвать (withIntro / cancelLaunch): сервер завис, а человек смотрит в чёрный экран
let launchAbort = null;

// Сколько ждать ответа сервера игр. Обычно это миллисекунды; порт, закрытый брандмауэром, браузер ждал бы минуту
const GAME_CHECK_MS = 5000;

// isHomeHost и gameOrigin — в gameOrigin.js: чистые функции, их проверяют быстрые тесты без браузера
export { isHomeHost, gameOrigin };

// Эта ли библиотека отвечает на адресе игр (routes/play.js, /ready). Запуск отменили (Escape) — ошибка отмены идёт выше
async function gameServerAnswers(url, signal) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), GAME_CHECK_MS);
  const cancel = () => ctl.abort();
  signal?.addEventListener('abort', cancel);
  try {
    const res = await fetch(url, { signal: ctl.signal, credentials: 'omit', cache: 'no-store' });
    return res.ok && (await res.json()).mimikin === true;
  } catch (e) {
    if (signal?.aborted) throw e;
    return false;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

// Можно ли открывать рамку. Не та библиотека на адресе игр — вместо белой страницы окно: какой адрес пробовали и что
// поправить. «Открыть всё равно» — на случай, когда проверке мешает прокси со своим входом, а сама игра откроется
export async function gameServerReady(data, signal, gameId = '') {
  if (!data.check) return true;
  const origin = gameOrigin(data);
  if (await gameServerAnswers(`${origin}${data.check}`, signal)) return true;
  // Чёрный слой запуска под окном не оставляем
  window.dispatchEvent(new Event('rpg-intro-end'));
  const t = locale(savedLang());
  // Человеку — спокойное сообщение: порт и .env ему не поправить. Владельцу тост и строка в Telegram; кто видит это окно,
  // получает ответ сразу, а «Открыть всё равно» остаётся хозяину библиотеки
  if (!isOwner()) {
    if (gameId) reportTrouble(gameId, { kind: 'unreachable', origin });
    // Единственная кнопка — «Закрыть», не «Открыть всё равно»: её ответ true рамку открывать не должен
    await confirmDialog({ single: true, title: t.game_server.person_title, text: t.game_server.person_text, confirmLabel: t.close });
    return false;
  }
  let hint = t.game_server.port(data.port);
  // Подсказка — про тот адрес, что пробовали: с домашнего адреса по http это порт игр, даже если GAME_ORIGIN задан
  if (data.origin && new URL(data.origin).origin === origin) hint = t.game_server.origin;
  else if (window.location.protocol === 'https:') hint = t.game_server.https;
  return confirmDialog({ title: t.game_server.title, name: origin, text: hint, confirmLabel: t.game_server.open_anyway, cancelLabel: t.close });
}

// «Во весь экран» помнится: выбор меняет только переключатель ⚙ в игре (rpg-fixes, _sys_fs шлёт rpg:fullscreen). Выход по Esc
// выбор не сбрасывает: браузер выходит сам, а игра на Esc зовёт своё меню. Ключ в KEPT (me.js): у каждого человека свой выбор
const FS_KEY = 'rpg_fullscreen';
const IS_IOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const fsOn = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
export const fullscreenWanted = () => {
  try { return localStorage.getItem(FS_KEY) === '1'; } catch { return false; }
};
export const rememberFullscreen = (on) => {
  try { localStorage.setItem(FS_KEY, on ? '1' : '0'); } catch { /* без хранилища */ }
};
// Вошли в полный экран мы (а не человек сам) — при закрытии игры только тогда и выходим
let enteredByUs = false;
// Вызывать СИНХРОННО в обработчике нажатия, до первого await: после него у страницы уже нет «действия человека» и браузер
// откажет. Рамки игры ещё нет — берём всю страницу; рамка потом лежит внутри и остаётся на весь экран
export function enterGameFullscreen() {
  if (!fullscreenWanted() || IS_IOS() || !document.fullscreenEnabled || fsOn()) return;
  const el = document.documentElement;
  const req = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!req) return;
  enteredByUs = true;
  try { req.call(el)?.catch?.(() => { enteredByUs = false; }); } catch { enteredByUs = false; }
}
export function leaveGameFullscreen() {
  if (!enteredByUs) return;
  enteredByUs = false;
  if (!fsOn()) return;
  try { (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {}); } catch { /* уже вышли */ }
}

// Эта же игра открыта на другом устройстве человека (api/src/routes/handoff.js, TTL 3 мин) — забираем её, как «Играть здесь»
// в HandoffBar: просим ту вкладку выйти (сейвы и «Где вышли» долетают) и ждём её ответа. Не дождались (уснувший ноутбук) —
// запускаем всё равно. Метка на 20 с: resumeGame зовёт это до loadResume, а launchGame — ещё раз, второй раз спрашивать не надо.
// Отменили на чёрном экране или сервер не ответил — метку снимаем: следующее нажатие должно дождаться сейва, а не открыть игру со старого
// места. known — «Играть здесь» в сцене: что игра там, уже известно. Не спрашиваем, сразу просим. Просьба не дошла — ошибка, а не запуск
const TAKE_WAIT_MS = 10000;
let takenAt = { id: '', at: 0 };
// «Играть здесь» в HandoffBar забирает игру сам (просьба и ожидание) и потом зовёт обычный запуск: отметить, что она уже
// наша, иначе запуск спросил бы ту вкладку второй раз и ждал бы ещё до 10 с
export const markTaken = (id) => { takenAt = { id, at: Date.now() }; };
export async function takeOverGame(game, signal, known = false) {
  if (takenAt.id === game.id && Date.now() - takenAt.at < 20e3) return;
  takenAt = { id: game.id, at: Date.now() };
  // «Готово» шлём только после «Ждём»: иначе любой запуск гасит чужой тост (App слушает done и прячет тост)
  let waited = false;
  try {
    if (!known) {
      const ask = async () => {
        const res = await fetch(`/api/handoff/now?tab=${tabId()}`, { signal, cache: 'no-store' });
        if (!res.ok) throw httpError(res);
        return res.json();
      };
      // Сеть моргнула — спрашиваем ещё раз: иначе об игре узнал бы только launchGame, забрал бы её оттуда и открыл с места, прочитанного до этого
      const now = await ask().catch((e) => { if (signal?.aborted) throw e; return ask(); });
      if (now.game !== game.id) return;
      known = true;
    }
    window.dispatchEvent(new Event('rpg-handoff-wait'));
    waited = true;
    const ready = waitReady(game.id, TAKE_WAIT_MS, signal);
    const took = await handoffPost('take', { game: game.id, device: deviceKind() });
    // 404 — той вкладки уже нет, ждать некого
    if (took.ok) await ready;
    else if (took.status !== 404) throw httpError(took);
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  } catch (e) {
    takenAt = { id: '', at: 0 };
    if (signal?.aborted || known) throw e;
  } finally {
    if (waited) window.dispatchEvent(new Event('rpg-handoff-done'));
  }
}

// together — «Играть вместе»: рамка откроется сразу с панелью комнаты (GameFrame, TogetherPanel); invite — кого позвать в комнату, как только она
// откроется («Начать и позвать», InviteSheet). cheat — игра откроет чит-меню с этим
// поиском, когда карта на экране (rpg-fixes; «Её числа» — по её имени)
// Игру на RPG Maker XP, VX или VX Ace открывает своя страница-плеер: место, момент, читы и комнату «Играть вместе» понимает только
// движок MV/MZ. Кто бы ни позвал запуск (строка «Продолжить» с прежним сейвом, ?play= после перезагрузки, приглашение), такая
// игра идёт с титула и без панели комнаты, а не с пустой панелью над игрой, которая о ней не знает
export async function launchGame(game, onUpdate, options = {}) {
  const { mark = '', slot = '', together = false, invite = '', cheat = '' } = isRgss(game) ? {} : options;
  const lastPlayed = Date.now();
  // Полный экран — до любого await (нажатие ещё «свежее»); потом забираем игру с другого устройства
  enterGameFullscreen();
  await takeOverGame(game, launchAbort?.signal);
  // Тот же сигнал на отметку времени и на запуск: сервер завис на любом из них — Escape обрывает
  const signal = launchAbort?.signal;
  try {
    await fetch(`/api/games/${encodeURIComponent(game.id)}/meta`, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lastPlayed })
    });
    onUpdate?.({ ...game, lastPlayed });
  } catch {
    // Не смогли отметить — это не повод не запускать игру
  }

  // Язык меню в игре: у сервера игр своё хранилище, выбранного языка там не видно. И «Без спойлеров» (nospoil) — по нему
  // «Кто есть кто» в игре прячет тех, кого ещё не встретили (rpg-fixes, setupWhois): общий выбор или замок этой игры, включённый
  // руками (peopleView.lockOf), — иначе вкладка прятала бы невстреченных, а карточка в игре показывала
  const lang = savedLang();
  const res = await fetch(`/api/play/${encodeURIComponent(game.id)}`, { method: 'POST', signal });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw httpError(res, data);

  if (data.mode === 'frame') {
    if (!(await gameServerReady(data, signal, game.id))) return;
    const origin = gameOrigin(data);
    const url = `${origin}${data.path}?lang=${lang}&lib=${encodeURIComponent(`${window.location.origin}/`)}${mark ? `&mark=${encodeURIComponent(mark)}` : ''}${slot ? `&slot=${encodeURIComponent(slot)}` : ''}${cheat ? `&cheat=${encodeURIComponent(cheat)}` : ''}${hideOnLeave() ? '&hide=1' : ''}${gameLocked(game.id) ? '&nospoil=1' : ''}${data.session ? `&s=${data.session}` : ''}`;
    window.dispatchEvent(new CustomEvent('rpg-play', { detail: { game, url, origin, together, invite } }));
    return;
  }

  // В dev страницу отдаёт Vite (:5173), а игры — бэкенд на своём порту
  window.location.href = import.meta.env.DEV
    ? `${window.location.protocol}//${window.location.hostname}:${import.meta.env.VITE_BACKEND_PORT}${data.path}?lang=${lang}`
    : data.path;
}

// «Играть»: обложка растёт в экран игры (LaunchIntro, App) параллельно с запросом — сразу на нажатии, пока
// сервер ещё думает. Не вышло — слой убираем тут же, ошибку показывает тот, кто вызвал. Обложки не видно
// (нет картинки, она за краем) — запуск как раньше, без перехода. run — всё, что идёт до открытия игры
export async function withIntro(game, from, run) {
  if (!from) return run();
  // Мимик в шапке глотает: захлопнулся и прикрыл. Открыто окно (игры, «Во что поиграть?») — шапка под затемнением, не глотает
  mood.gulp(layersOpen());
  const ctl = new AbortController();
  launchAbort = ctl;
  window.dispatchEvent(new CustomEvent('rpg-intro', { detail: { game, from } }));
  try {
    return await run();
  } catch (e) {
    window.dispatchEvent(new Event('rpg-intro-end'));
    // Человек сам отменил (Escape на чёрном экране) — это не ошибка, тост не нужен
    if (ctl.signal.aborted) return undefined;
    throw e;
  } finally {
    if (launchAbort === ctl) launchAbort = null;
  }
}

// Отменить запуск, который ещё ждёт ответа сервера
export const cancelLaunch = () => launchAbort?.abort();
// Сигнал текущего запуска: loadResume до launchGame тоже должен обрываться
export const launchSignal = () => launchAbort?.signal;
