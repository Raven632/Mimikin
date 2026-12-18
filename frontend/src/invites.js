import { useEffect, useSyncExternalStore } from 'react';
import { socket } from './socket';
import { isActiveNow, onBecameActive } from './hereNow';
import { showToastNow } from './components/toastStore';

// «Позвать играть» (сервер: api/src/routes/invites.js): приглашения живут только в памяти сервера, 15 минут. Здесь два списка:
// in — кто зовёт меня (новое сверху), out — кого зову я и что с приглашением. Статус у позвавшего честный: «показано» приходит,
// когда страница получателя действительно показала приглашение на видимом экране; «пока не дошло» — если за 15 секунд этого не было.
// Скрытому получателю сервер до ответа говорит только «отправлено» — ничего другого страница не выдумывает.
// Ответ сервера по сокету, не дольше ms (та же, что в together.js: оттуда не берём, чтобы модули не ссылались друг на друга по кругу)
const ask = (event, data, ms = 8000) => new Promise((resolve) => {
  socket.timeout(ms).emit(event, data, (err, res) => resolve(err ? { error: 'timeout' } : res || {}));
});
const FINAL = new Set(['yes', 'no', 'expired', 'ended', 'cancelled', 'replaced']);
// Конец приглашения остаётся на экране ещё две минуты: «Не сейчас» должно быть прочитано, а не мелькнуть
const KEEP_MS = 2 * 60e3;
const TOAST = new Set(['seen', 'none', 'yes', 'no']);
const ID_RE = /^[\w.-]{1,200}$/;

let state = { in: [], out: [] };
const subs = new Set();
const set = (next) => { state = next; for (const f of subs) f(); arm(); };
export const useInvites = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);

let T = null;                     // t.invite — тексты тостов
let timer = 0;
// Ближайший срок: приглашение истекло само (сервер скажет inv:gone, но связь могла моргнуть) или пора убрать конец из списка
function arm() {
  clearTimeout(timer);
  const now = Date.now();
  const marks = [...state.in.map((i) => i.until), ...state.out.map((o) => (o.endAt || o.until))].filter((x) => x > now);
  if (!marks.length) return;
  timer = setTimeout(() => {
    const at = Date.now();
    const keep = (o) => (o.endAt ? o.endAt > at : o.until > at - 1000);
    if (state.in.some((i) => i.until <= at) || state.out.some((o) => !keep(o))) set({ in: state.in.filter((i) => i.until > at), out: state.out.filter(keep) });
    else arm();
  }, Math.min(...marks) - now + 50);
}

// Всё, что пришло с сервера, чистим: строки короткие, номер игры — как у игр
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const toIn = (m) => (m && typeof m.id === 'string' && ID_RE.test(m.id) && typeof m.game === 'string' && ID_RE.test(m.game) && (m.kind === 'nearby' || m.kind === 'together')
  ? { id: m.id, from: { id: str(m.from?.id, 40), name: str(m.from?.name, 40) }, game: m.game, title: str(m.title, 200), kind: m.kind, room: str(m.room, 80), until: Number(m.until) || Date.now() + 15 * 60e3 }
  : null);
const toOut = (m) => (m && typeof m.id === 'string' && ID_RE.test(m.id) && typeof m.to === 'string' && typeof m.game === 'string' && ID_RE.test(m.game)
  ? { id: m.id, to: str(m.to, 40), name: str(m.name, 40), game: m.game, title: str(m.title, 200), kind: m.kind === 'together' ? 'together' : 'nearby', room: str(m.room, 80), until: Number(m.until) || Date.now() + 15 * 60e3, status: str(m.status, 20) || 'sending' }
  : null);
const withEnd = (o) => (FINAL.has(o.status) ? { ...o, endAt: o.endAt || Date.now() + KEEP_MS } : o);

// Тост — только на смене статуса на «показано», «не дошло», «идёт», «не сейчас»
function toast(o) {
  const L = T?.toast;
  if (!L || !TOAST.has(o.status) || !L[o.status]) return;
  showToastNow(o.status === 'yes' ? L.yes(o.name, o.title) : L[o.status](o.name), 'success');
}

function putOut(raw) {
  const o = toOut(raw);
  if (!o) return null;
  const before = state.out.find((x) => x.id === o.id);
  const next = withEnd(o);
  set({ ...state, out: before ? state.out.map((x) => (x.id === o.id ? next : x)) : [next, ...state.out] });
  if (!before || before.status !== o.status) toast(o);
  return next;
}

const onNew = (m) => {
  const inv = toIn(m);
  if (!inv) return;
  // Новое от того же человека заменяет прежнее: на экране не бывает двух полос от одного
  set({ ...state, in: [inv, ...state.in.filter((i) => i.id !== inv.id && i.from.id !== inv.from.id)] });
};
const onGone = (m) => { if (m && typeof m.id === 'string') set({ ...state, in: state.in.filter((i) => i.id !== m.id) }); };
const onStatus = (m) => { putOut(m); };
const sync = () => ask('inv:list', {}).then((r) => {
  if (r.error) return;
  set({ in: (r.in || []).map(toIn).filter(Boolean), out: (r.out || []).map(toOut).filter(Boolean).map(withEnd) });
});

// Один раз в App, пока человек вошёл. Возвращает отписку
export function attachInvites(t) {
  T = t.invite;
  socket.on('inv:new', onNew);
  socket.on('inv:gone', onGone);
  socket.on('inv:status', onStatus);
  socket.on('connect', sync);
  if (socket.connected) sync();
  return () => {
    socket.off('inv:new', onNew);
    socket.off('inv:gone', onGone);
    socket.off('inv:status', onStatus);
    socket.off('connect', sync);
    clearTimeout(timer);
    set({ in: [], out: [] });
  };
}
// Язык сменили — тосты на новом
export const setInviteTexts = (t) => { T = t.invite; };

// «Показано»: один раз на приглашение, и только пока человек у страницы (видимая вкладка, нажатие за 10 минут). Иначе ждём его возвращения
const seen = new Set();
const waiting = new Set();
let stopWaiting = null;
export function markSeen(id) {
  if (seen.has(id)) return;
  if (isActiveNow()) { seen.add(id); socket.emit('inv:seen', { id }); return; }
  waiting.add(id);
  if (!stopWaiting) {
    stopWaiting = onBecameActive(() => {
      if (!isActiveNow()) return;
      for (const w of waiting) markSeen(w);
      waiting.clear();
      stopWaiting?.();
      stopWaiting = null;
    });
  }
}

// ---- Действия ----
// Позвать. Ответ сервера: { ok, invite } | { error: 'not-found' | 'slow' | 'bad' | 'timeout' }
export async function sendInvite({ to, game, kind, room }) {
  const r = await ask('inv:send', { to, game, kind, ...(room ? { room } : {}) });
  if (r.ok && r.invite) putOut(r.invite);
  return r;
}
export async function answerInvite(id, yes) {
  const r = await ask('inv:answer', { id, yes: !!yes });
  // Ответ не дошёл (связь моргнула) — сервер держит приглашение до 15 минут, строку оставляем, чтобы можно было нажать ещё раз
  if (r.error === 'timeout' || r.error === 'slow') { sync(); return r; }
  // Ответили — приглашения у нас больше нет (остальные устройства получат inv:gone от сервера)
  set({ ...state, in: state.in.filter((i) => i.id !== id) });
  return r;
}
export async function cancelInvite(id) {
  const r = await ask('inv:cancel', { id });
  // Отозвано: строка сразу говорит «Отменено» (сервер пришлёт то же слово) и снова даёт позвать
  if (r.ok) set({ ...state, out: state.out.map((o) => (o.id === id ? withEnd({ ...o, status: 'cancelled' }) : o)) });
  return r;
}
// { people: [{ id, name, here }] } | { error }
export const invitePeople = (game) => ask('inv:people', { game });

// Что у позвавшего с этим человеком: самое новое приглашение, по игре, если она названа
export const outFor = (out, to, game) => out.find((o) => o.to === to && (!game || o.game === game)) || null;
export const isFinal = (status) => FINAL.has(status);

// Для компонентов, которым нужно только подключение к спискам (App): подписка на сокет живёт, пока человек вошёл
export function useAttachInvites(authed, t) {
  useEffect(() => (authed ? attachInvites(t) : undefined), [authed]); // eslint-disable-line react-hooks/exhaustive-deps -- язык меняется отдельно (setInviteTexts)
  useEffect(() => { setInviteTexts(t); }, [t]);
}
