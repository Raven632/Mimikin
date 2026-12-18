import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { hideOnLeave } from './coversHidden';

// «Замок и маскировка» (Настройки → Основные): три вещи для общего компьютера, каждая включается отдельно, все выключены.
//  1. Замок по PIN — экран вместо библиотеки после N минут без действий и по «Заблокировать» в меню. Сам PIN у человека
//     на сервере (api/src/routes/auth.js, /api/lock/*), сюда приходит только «задан ли» (me.pin).
//  2. Маскировка — нейтральные подпись и значок вкладки: всегда или только пока заперто или скрыто (H).
//  3. «Прятать, когда ухожу со страницы»: окно потеряло фокус — обложки, кадры, галерея и игра размыты до нажатия по возвращении;
//     вкладку свернули — скрыто, как от H (coversHidden.js, App.jsx). Один переключатель пишет оба выбора (PrivacySettings).
// Включено ли и на сколько минут — выбор устройства (localStorage): на своём телефоне замок
// не нужен, на общем компьютере нужен. Это ширма от взгляда через плечо, а не шифрование: вход остаётся открытым
export const IDLE_CHOICES = [1, 5, 15, 60];
export const PRESETS = ['notes', 'docs', 'mail'];
export const DISGUISE_MODES = ['off', 'hidden', 'always'];

const KEY = {
  lock: 'rpg_lock_on', idle: 'rpg_lock_idle', at: 'rpg_lock_at', locked: 'rpg_locked', forgot: 'rpg_pin_forgot',
  disguise: 'rpg_disguise', as: 'rpg_disguise_as', away: 'rpg_blur_away',
};
const get = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const put = (key, value) => {
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, String(value)); } catch { /* без хранилища выбор живёт до перезагрузки */ }
};

const readSettings = () => {
  const idle = Number(get(KEY.idle));
  const disguise = get(KEY.disguise);
  const as = get(KEY.as);
  return {
    lock: get(KEY.lock) === '1',
    idle: IDLE_CHOICES.includes(idle) ? idle : 5,
    disguise: DISGUISE_MODES.includes(disguise) ? disguise : 'off',
    as: PRESETS.includes(as) ? as : 'docs',
    // Один переключатель на два прежних ключа (coversHidden.js, hideOnLeave): включён любой — включено
    blurAway: get(KEY.away) === '1' || get('rpg_hide_leave') === '1',
  };
};
const lastActive = () => Number(get(KEY.at)) || 0;

// Заперто ли при открытии: осталось запертым с прошлого раза или с последнего действия прошло больше выбранного.
// Считается до первой отрисовки: библиотека не должна мелькнуть перед экраном замка
const lockedAtStart = () => {
  const s = readSettings();
  if (!s.lock) return false;
  if (get(KEY.locked) === '1') return true;
  const at = lastActive();
  return at > 0 && Date.now() - at >= s.idle * 60e3;
};

let state = { ...readSettings(), locked: lockedAtStart() };
const listeners = new Set();
const emit = (next) => { state = next; for (const fn of listeners) fn(); };
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
// Другая вкладка этого браузера заперла, открыла или сменила настройку — эта делает то же
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key && !Object.values(KEY).includes(e.key)) return;
    emit({ ...readSettings(), locked: readSettings().lock && get(KEY.locked) === '1' });
  });
}

export const usePrivacy = () => useSyncExternalStore(subscribe, () => state);
export const privacyNow = () => state;

export function setPrivacy(patch) {
  if ('lock' in patch) { put(KEY.lock, patch.lock ? '1' : '0'); if (patch.lock) touch(true); else put(KEY.locked, null); }
  if ('idle' in patch) put(KEY.idle, patch.idle);
  if ('disguise' in patch) put(KEY.disguise, patch.disguise);
  if ('as' in patch) put(KEY.as, patch.as);
  if ('blurAway' in patch) put(KEY.away, patch.blurAway ? '1' : '0');
  emit({ ...state, ...patch, ...(patch.lock === false ? { locked: false } : {}) });
}

// Действие человека: отсчёт минут начинается заново. В хранилище пишем не чаще раза в 5 секунд — движение мыши шло бы туда сотнями
let touchedAt = 0;
export function touch(force = false) {
  const now = Date.now();
  if (!force && now - touchedAt < 5000) return;
  touchedAt = now;
  put(KEY.at, now);
}
export function lockNow() {
  put(KEY.locked, '1');
  if (!state.locked) emit({ ...state, locked: true });
}
// PIN подошёл, или человек вошёл паролем: пароль сильнее PIN, запертым после него оставлять нечего
export function unlock() {
  put(KEY.locked, null);
  touch(true);
  if (state.locked) emit({ ...state, locked: false });
}

// «Забыли PIN»: отметка переживает выход и перезагрузку — форма входа отправит её вместе с паролем, и сервер сотрёт PIN
export const pinForgotten = () => get(KEY.forgot) === '1';
export const markPinForgotten = (on) => put(KEY.forgot, on ? '1' : null);
// Десятый неверный PIN: сервер закрыл вход. Страница входа скажет почему (LoginModal) — отметка живёт до удачного входа
const OUT = 'rpg_pin_out';
export const pinSignedOut = () => { try { return sessionStorage.getItem(OUT) === '1'; } catch { return false; } };
export const markPinSignedOut = (on) => { try { if (on) sessionStorage.setItem(OUT, '1'); else sessionStorage.removeItem(OUT); } catch { /* без хранилища — без пояснения */ } };

// Запросы замка. Ответ — { ok } или { reason, left, status }: экран замка и настройки сами решают, что сказать
async function lockCall(method, url, body) {
  try {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    const data = await res.json().catch(() => ({}));
    if (res.ok) return { ok: true, ...data };
    return { ok: false, status: res.status, reason: data.reason || (res.status === 401 ? 'signed-out' : res.status === 429 ? 'too-many' : 'failed'), left: data.left };
  } catch {
    return { ok: false, status: 0, reason: 'offline' };
  }
}
export const verifyPin = (pin) => lockCall('POST', '/api/lock/verify', { pin });
export const savePin = (pin, current) => lockCall('POST', '/api/lock/pin', { pin, current });
export const removePin = (current) => lockCall('DELETE', '/api/lock/pin', { current });

// ============================================================================
// Маскировка вкладки: три значка в плоском стиле — листок заметок, документ, конверт. Свои, без чужих логотипов
// ============================================================================
const svg = (body) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${body}</svg>`)}`;
export const DISGUISE_ICONS = {
  notes: svg('<rect x="5" y="3" width="22" height="26" rx="3" fill="#e9c15a"/><rect x="5" y="3" width="22" height="7" rx="3" fill="#b98a22"/><rect x="5" y="7" width="22" height="3" fill="#b98a22"/><path d="M10 15h12M10 19.5h12M10 24h7" stroke="#6b4d0c" stroke-width="2" stroke-linecap="round"/>'),
  docs: svg('<path d="M7 3h12l7 7v17a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" fill="#4c78c9"/><path d="M19 3l7 7h-5a2 2 0 0 1-2-2z" fill="#a9c1ec"/><path d="M10 15h12M10 19.5h12M10 24h8" stroke="#fff" stroke-width="2" stroke-linecap="round"/>'),
  mail: svg('<rect x="3" y="7" width="26" height="18" rx="2.5" fill="#5d6b7c"/><path d="M4.5 9.5L16 18l11.5-8.5" fill="none" stroke="#e8ecf1" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>'),
};

// Подпись вкладки. hidden — заперто или скрыто (H, игра под «Скрыть»): без маскировки там прежняя нейтральная подпись
export function tabTitle(t, settings, hidden) {
  const on = settings.disguise === 'always' || (settings.disguise === 'hidden' && hidden);
  if (on) return t.priv.as[settings.as];
  return hidden ? t.quiet_title : 'Mimikin';
}

// Значки страницы (index.html: svg и два png) — на время маскировки все три показывают одно и то же; потом возвращаем как было
let favicons = null;
export function applyFavicon(preset) {
  if (!favicons) {
    favicons = [...document.querySelectorAll('link[rel="icon"]')].map((link) => ({ link, href: link.getAttribute('href'), type: link.getAttribute('type'), sizes: link.getAttribute('sizes') }));
  }
  for (const f of favicons) {
    if (preset) {
      f.link.setAttribute('href', DISGUISE_ICONS[preset]);
      f.link.setAttribute('type', 'image/svg+xml');
      f.link.removeAttribute('sizes');
    } else {
      f.link.setAttribute('href', f.href);
      if (f.type) f.link.setAttribute('type', f.type);
      if (f.sizes) f.link.setAttribute('sizes', f.sizes);
    }
  }
}

// ============================================================================
// Страж страницы (App.jsx): заперто ли сейчас и размыто ли из-за ухода. me — кто вошёл: без PIN у человека замка нет,
// даже если на устройстве он включён (устройством пользуются и другие)
// ============================================================================
const gameFocused = () => document.activeElement?.tagName === 'IFRAME';

export function usePrivacyGuard(me, signedIn = !!me) {
  const settings = usePrivacy();
  const armed = settings.lock && !!me?.pin && !me.mustChange;
  // Вход есть (библиотека пришла), а /api/me не ответил: PIN у человека неизвестен. Запертое с прошлого раза (rpg_locked)
  // остаётся запертым — иначе сбой одного запроса открывал бы библиотеку без PIN. Экран замка сам спросит сервер
  const unknown = signedIn && !me && settings.lock && settings.locked && get(KEY.locked) === '1';
  const locked = (armed && settings.locked) || unknown;

  // Минуты без действий. Действия в игре (она в рамке с другого адреса, её нажатия сюда не доходят) присылает rpg-fixes:
  // rpg:active → GameFrame зовёт touch(). Время берём из хранилища: действие в соседней вкладке — тоже действие
  useEffect(() => {
    if (!armed || locked) return undefined;
    // Страницу открыли, замок включили, PIN только что задан: отсчёт — с этого мига, а не с прошлой недели
    touch(true);
    const onAct = () => touch();
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];
    for (const type of events) window.addEventListener(type, onAct, { capture: true, passive: true });
    const timer = setInterval(() => {
      if (Date.now() - Math.max(lastActive(), touchedAt) >= privacyNow().idle * 60e3) lockNow();
    }, 5000);
    return () => {
      for (const type of events) window.removeEventListener(type, onAct, { capture: true });
      clearInterval(timer);
    };
  }, [armed, locked]);

  // Размытие при уходе. Вкладку свернули или переключили — visibilitychange; окно потеряло фокус — blur. Нажатие в игру —
  // тоже blur страницы (фокус ушёл в рамку), его не считаем; а уход из самой игры в другое окно сюда события не шлёт вовсе —
  // на это раз в секунду спрашиваем document.hasFocus() (у страницы с фокусом в рамке он true)
  const [away, setAway] = useState(false);
  const refocus = useRef(false);
  const blurAway = settings.blurAway;
  useEffect(() => {
    if (!blurAway) return undefined;
    // Вкладку свернули: библиотека скрыта насовсем, как от H, а игра, запущенная с hide=1, прячется сама (rpg-fixes.js) — завеса
    // лишняя, иначе, вернувшись, человек снимал бы её нажатием, а потом ещё и H. Игру запустили до того, как включили, — сама она
    // не спрячется, и её закрывает завеса. Окно просто потеряло фокус (вкладка видна) — завеса, как раньше
    const selfHides = () => { const f = document.querySelector('.game-frame iframe'); return !f || /[?&]hide=1/.test(f.getAttribute('src') || ''); };
    const leave = () => setAway(!(document.hidden && hideOnLeave() && selfHides()));
    const onVisible = () => { if (document.hidden) leave(); };
    const onBlur = () => setTimeout(() => { if (!gameFocused() || !document.hasFocus()) leave(); }, 0);
    const timer = setInterval(() => { if (!document.hasFocus()) leave(); }, 1000);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('blur', onBlur);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('blur', onBlur);
    };
  }, [blurAway]);
  // Вернулся: первое нажатие или клавиша снимают размытие (сами дальше не идут — нажимали вслепую). Фокус был в игре —
  // забираем его на страницу, иначе клавишу получила бы игра, и возвращаем обратно, когда размытие снято
  useEffect(() => {
    if (!away) return undefined;
    if (gameFocused()) { refocus.current = true; document.querySelector('.away-veil')?.focus(); }
    const back = (e) => {
      e.preventDefault();
      e.stopPropagation();
      setAway(false);
      if (refocus.current) { refocus.current = false; document.querySelector('.game-frame iframe')?.focus(); }
    };
    // click, а не pointerdown: завеса (.away-veil) должна дожить до отпускания кнопки, иначе нажатие досталось бы тому, что под ней
    window.addEventListener('click', back, true);
    window.addEventListener('keydown', back, true);
    return () => {
      window.removeEventListener('click', back, true);
      window.removeEventListener('keydown', back, true);
    };
  }, [away]);

  return { settings, armed, locked, away: away && blurAway && !locked };
}
