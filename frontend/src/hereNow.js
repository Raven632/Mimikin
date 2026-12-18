import { useEffect, useSyncExternalStore } from 'react';
import { socket } from './socket';
import { ghostsOn } from './ghosts';

// «Сейчас здесь» (сервер: api/src/routes/presence.js): кто ещё держит библиотеку открытой на экране с включёнными призраками.
// Страница сама говорит серверу «я здесь» (pr:here) и получает список (pr:list). Отдельный сигнал нужен потому, что по
// призракам этого не узнать: сокет призраков живёт, только пока открыта карточка или окно игры (ghosts.js).
//
// «Здесь» — это видимая вкладка (свёрнутая считается ещё 2 минуты) и нажатие за последние 10 минут; в игре нажатием считается
// rpg-active (GameFrame). Без этого открытый и забытый ноутбук всю ночь числился бы «здесь» и подтверждал бы приглашения как
// «показано». Не видно тебя самого (выключено «Меня видно другим», призраки на устройстве выключены, H, замок) — не слать вовсе:
// список тогда получают только те, кого видно самих.
const ACTIVE_MS = 10 * 60e3;
const HIDDEN_MS = 2 * 60e3;
const TICK_MS = 30e3;
const ID_RE = /^[\w.-]{1,200}$/;

let list = [];
const subs = new Set();
const setList = (next) => {
  if (list.length === 0 && next.length === 0) return;
  list = next;
  for (const f of subs) f();
};
export const useHereNow = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => list);

// Последнее нажатие страницы. Слушатели — на весь срок страницы: по ним же приглашение решает, показывать ли «показано» (invites.js)
let lastInput = Date.now();
const wake = new Set();
const onInput = () => {
  const was = Date.now() - lastInput >= ACTIVE_MS;
  lastInput = Date.now();
  if (was) for (const f of wake) f();
};
if (typeof window !== 'undefined') {
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart', 'rpg-active']) window.addEventListener(ev, onInput, { capture: true, passive: true });
}
// Видна ли страница человеку и нажимал ли он недавно: «показано» у позвавшего — только при этом
export const isActiveNow = () => document.visibilityState === 'visible' && Date.now() - lastInput < ACTIVE_MS;
// Кто-то ждёт, пока человек вернётся к странице: вызывается на нажатие после паузы и когда вкладку показали
export const onBecameActive = (fn) => {
  const onShow = () => { if (isActiveNow()) fn(); };
  document.addEventListener('visibilitychange', onShow);
  wake.add(fn);
  return () => { document.removeEventListener('visibilitychange', onShow); wake.delete(fn); };
};

// Один раз в App. Шлёт pr:here {on}, только когда ответ на «здесь ли я» меняется, и заново после переподключения
export function useHereDriver({ authed, me, locked }) {
  const shared = !!me?.shared;
  useEffect(() => {
    if (!authed || !shared) { setList([]); return undefined; }
    let sent = null;            // что сервер знает о нас; null — неизвестно, спросить заново
    let quiet = false;          // игра скрыта на H
    let hiddenAt = 0;
    let hiddenTimer = 0;
    const want = () => {
      const shown = document.visibilityState === 'visible' || (hiddenAt > 0 && Date.now() - hiddenAt < HIDDEN_MS);
      return !locked && !quiet && shown && Date.now() - lastInput < ACTIVE_MS && ghostsOn();
    };
    const evaluate = () => {
      const on = want();
      if (!on && list.length) setList([]);
      if (on === sent || !socket.connected) return;
      sent = on;
      // Лимит или «выключено» (сервер знает человека скрытым, страница ещё нет) — повторим на ближайшем такте, а не будем считать сказанным
      socket.emit('pr:here', { on }, (res) => { if (res?.error === 'slow' || res?.error === 'off') sent = null; });
    };
    const onList = (m) => {
      if (!want() || !Array.isArray(m?.people)) return;
      setList(m.people
        .filter((p) => p && typeof p.id === 'string' && p.id.length <= 40 && typeof p.name === 'string')
        .map((p) => ({ id: p.id, name: p.name.slice(0, 40), ...(typeof p.game === 'string' && ID_RE.test(p.game) ? { game: p.game } : {}) })));
    };
    const onQuiet = (e) => { quiet = e.detail === true; evaluate(); };
    const onVisible = () => {
      clearTimeout(hiddenTimer);
      if (document.visibilityState === 'visible') hiddenAt = 0;
      else { hiddenAt = Date.now(); hiddenTimer = setTimeout(evaluate, HIDDEN_MS + 500); }
      evaluate();
    };
    const onConnect = () => { sent = null; evaluate(); };
    const onDrop = () => { sent = null; };
    socket.on('pr:list', onList);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDrop);
    window.addEventListener('rpg-quiet', onQuiet);
    window.addEventListener('rpg-ghosts', evaluate);
    window.addEventListener('rpg-others', evaluate);
    document.addEventListener('visibilitychange', onVisible);
    wake.add(evaluate);
    const tick = setInterval(evaluate, TICK_MS);
    onVisible();
    return () => {
      clearInterval(tick);
      clearTimeout(hiddenTimer);
      wake.delete(evaluate);
      socket.off('pr:list', onList);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDrop);
      window.removeEventListener('rpg-quiet', onQuiet);
      window.removeEventListener('rpg-ghosts', evaluate);
      window.removeEventListener('rpg-others', evaluate);
      document.removeEventListener('visibilitychange', onVisible);
      if (sent && socket.connected) socket.emit('pr:here', { on: false }, () => {});
      setList([]);
    };
  }, [authed, shared, locked]);
}
