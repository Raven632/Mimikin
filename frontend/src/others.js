import { useSyncExternalStore } from 'react';
import { currentMe } from './me';
import { httpError } from './apiError';

// «Для других» на странице (сервер: api/src/services/others.js): как видят человека другие и что он скрыл. Своё состояние
// приходит в /api/me (me.others) и после каждой правки берётся из ответа сервера, а не из того, что человек нажал: на экране
// всегда то, что сервер записал. 'rpg-others' — событие «это изменилось» для всех, кто рисует или решает по этим данным;
// 'rpg-ghosts' (ghosts.js) — только когда меняется то, от чего зависит, в комнате ли человек
const SAFE = Object.freeze({ name: '', fallback: '', share: '', visible: true, hidden: [] });
let cache = { from: undefined, view: SAFE };

// share — строка сервера: '' (не выбирал, действует как «выключено»), 'on', 'off'. Переключатель — это share === 'on'.
// Нет ответа (me.others — null, сервер не прочитал) — «видно, ничего не скрыто»: сервер всё равно решает сам, а страница
// не должна из-за сбоя чтения выключить призраков
export function othersNow() {
  const raw = currentMe()?.others || null;
  if (cache.from !== raw) cache = { from: raw, view: raw ? { ...SAFE, ...raw, hidden: Array.isArray(raw.hidden) ? raw.hidden : [] } : SAFE };
  return cache.view;
}
export const hiddenGame = (id) => othersNow().hidden.includes(id);

const subscribe = (fn) => {
  window.addEventListener('rpg-others', fn);
  return () => window.removeEventListener('rpg-others', fn);
};
export const useOthers = () => useSyncExternalStore(subscribe, othersNow);

// От чего зависит комната призраков: человека видно и какие игры скрыты. Остальное (имя, прогресс) призраков не трогает —
// лишний «rpg-ghosts» заставил бы игру входить заново, а сервер пускает 20 раз в минуту
export const ghostKey = () => { const o = othersNow(); return `${o.visible}|${o.hidden.join()}`; };

// Сказать всем, что состояние могло измениться. before — ghostKey() до обновления: призраки перезапускаются, только если он другой
export function announceOthers(before) {
  window.dispatchEvent(new Event('rpg-others'));
  if (before !== undefined && before !== ghostKey()) window.dispatchEvent(new Event('rpg-ghosts'));
}

async function call(method, url, body) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw httpError(res, data);
  return data;
}

// Ответ сервера кладём в me.others и сообщаем: шапка, настройки и призраки перечитывают то, что им нужно
function accept(others) {
  const before = ghostKey();
  const me = currentMe();
  if (me && others) me.others = others;
  announceOthers(before);
  return others;
}

// patch: { name?, visible?, share?: boolean }
export const saveOthers = async (patch) => accept((await call('PUT', '/api/account/others', patch)).others);
export const setGameHidden = async (id, hidden) => accept((await call('PUT', `/api/account/others/games/${encodeURIComponent(id)}`, { hidden })).others);
// Блокировка живёт на сервере и в списке настроек; в me её нет, поэтому только событие и список из ответа
export async function block(id) {
  const { blocked } = await call('PUT', `/api/account/blocks/${encodeURIComponent(id)}`);
  announceOthers();
  return blocked;
}
export async function unblock(id) {
  const { blocked } = await call('DELETE', `/api/account/blocks/${encodeURIComponent(id)}`);
  announceOthers();
  return blocked;
}
export const loadOthers = () => call('GET', '/api/account/others');
