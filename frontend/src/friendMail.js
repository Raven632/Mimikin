import { useSyncExternalStore } from 'react';
import { socket } from './socket';
import { currentMe } from './me';

// Советы и картинки друзьям (сервер: api/src/routes/friendMail.js). Здесь — ящик человека: советы, на которые он ещё не ответил, и
// картинки, которые ему прислали. Картинки приходят ссылками: у закрытых «Не показывать» сервер не даёт адреса (hidden) или
// даёт запись veil. Ящик читается, только когда человек в общей библиотеке (me.shared): в своей одной сервер его не ведёт
const NONE = { recs: [], pics: [], loaded: false };
let state = NONE;
const subs = new Set();
const set = (next) => { state = next; for (const f of subs) f(); };
export const useFriendMail = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);

const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const ID_RE = /^[\w.-]{1,200}$/;
const toRec = (r) => (r && typeof r.id === 'string' && ID_RE.test(r.id) && typeof r.game === 'string' && ID_RE.test(r.game)
  ? { id: r.id, game: r.game, name: str(r.from?.name, 40), line: str(r.line, 100), at: Number(r.at) || 0 }
  : null);
const toPic = (p) => (p && typeof p.id === 'string' && ID_RE.test(p.id) && typeof p.game === 'string' && ID_RE.test(p.game)
  ? {
    id: p.id, game: p.game, kind: p.kind === 'frame' ? 'frame' : 'mark', name: str(p.from?.name, 40), caption: str(p.caption, 100), at: Number(p.at) || 0, seen: !!p.seen,
    thumb: str(p.thumb, 1200), full: str(p.full, 1200), veil: p.veil || null, hidden: !!p.hidden,
  }
  : null);

let loading = null;
let again = false;
// Один запрос за раз; пришло ещё одно «изменилось», пока шёл этот, — читаем снова: иначе поздний ответ затёр бы свежий
export function loadMail() {
  if (!currentMe()?.shared) { if (state.loaded || state.recs.length || state.pics.length) set({ ...NONE }); return Promise.resolve(); }
  if (loading) { again = true; return loading; }
  loading = fetch('/api/friendmail/inbox').then((r) => (r.ok ? r.json() : null)).then((d) => {
    if (!d) return;
    const prev = state;
    const next = { recs: (d.recs || []).map(toRec).filter(Boolean), pics: (d.pics || []).map(toPic).filter(Boolean), loaded: true };
    set(next);
    for (const f of arrivals) f(newSince(prev, next));
  }).catch(() => {}).finally(() => {
    loading = null;
    if (again) { again = false; loadMail(); }
  });
  return loading;
}

// Что пришло нового: первая загрузка ничего не «приносит» — человек не должен получать тост про то, что лежало с прошлого раза
export function newSince(prev, next) {
  if (!prev.loaded) return { recs: [], pics: [] };
  const had = new Set([...prev.recs, ...prev.pics].map((x) => x.id));
  return { recs: next.recs.filter((x) => !had.has(x.id)), pics: next.pics.filter((x) => !had.has(x.id)) };
}

const arrivals = new Set();
const answers = new Set();
const onChanged = () => { loadMail(); };
const onAnswer = (m) => { if (m && typeof m.game === 'string') for (const f of answers) f({ game: m.game, name: str(m.name, 40), answer: str(m.answer, 12) }); };
// Один раз в App, пока человек вошёл. onNew({recs, pics}) — пришедшее новым; onAnswer({game, name, answer}) — друг ответил на мой совет
export function attachFriendMail({ onNew, onAnswer: onReply }) {
  if (onNew) arrivals.add(onNew);
  if (onReply) answers.add(onReply);
  socket.on('friendmail-changed', onChanged);
  socket.on('friendmail-answer', onAnswer);
  socket.on('connect', onChanged);
  socket.on('library-changed', onChanged);
  loadMail();
  return () => {
    arrivals.delete(onNew);
    answers.delete(onReply);
    socket.off('friendmail-changed', onChanged);
    socket.off('friendmail-answer', onAnswer);
    socket.off('connect', onChanged);
    socket.off('library-changed', onChanged);
    set({ ...NONE });
  };
}
// ---- Что в ящике ----
// игра → { recs, pics }; игры без советов и картинок нет
export function mailGames(s = state) {
  const out = new Map();
  const of = (id) => { if (!out.has(id)) out.set(id, { recs: [], pics: [] }); return out.get(id); };
  for (const r of s.recs) of(r.game).recs.push(r);
  for (const p of s.pics) of(p.game).pics.push(p);
  return out;
}
// Непрочитанное: совет без ответа и картинка, которую человек ещё не открывал
export const unreadOf = (id, s = state) => s.recs.filter((r) => r.game === id).length + s.pics.filter((p) => p.game === id && !p.seen).length;
export const unreadTotal = (s = state) => s.recs.length + s.pics.filter((p) => !p.seen).length;

// ---- Действия: запрос, потом ящик перечитывается ----
async function call(method, url, body) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, ...data, reason: data.reason || (res.ok ? '' : 'failed') };
}
const enc = encodeURIComponent;

// Люди, которым эта игра открыта; в режиме совета — ещё кому я уже советовал и что ответили
export async function loadPeople(game) {
  const r = await fetch(`/api/friendmail/people?game=${enc(game)}`);
  return r.ok ? r.json() : null;
}
export async function loadSent(game) {
  const r = await fetch(`/api/friendmail/sent?game=${enc(game)}`);
  return r.ok ? r.json() : [];
}
// { ok } | { reason: 'already' | 'slow' | 'not-found' | 'bad' | 'failed' }
export const recommend = (game, to, line) => call('POST', '/api/friendmail/recommend', { game, to, line });
export const withdraw = (game, to) => call('DELETE', `/api/friendmail/recommend?game=${enc(game)}&to=${enc(to)}`);
// Ответ на все ещё не отвеченные советы этой игры (карточка одна на игру) или только на один (only — строка одного человека в окне игры)
export async function answer(game, what, only) {
  const ids = state.recs.filter((r) => r.game === game && (!only || r.id === only)).map((r) => r.id);
  // Совет уходит из ящика сразу: ждать сервер незачем, а при сбое следующая загрузка вернёт его
  set({ ...state, recs: state.recs.filter((r) => !ids.includes(r.id)) });
  const done = await Promise.all(ids.map((id) => call('POST', `/api/friendmail/recommend/${enc(id)}/answer`, { answer: what })));
  await loadMail();
  return done.every((d) => d.ok);
}
// pic: { kind: 'mark' | 'frame', ref } → { ok, id } | { reason }
export const sendPicture = (game, to, pic, caption) => call('POST', '/api/friendmail/picture', { game, to, kind: pic.kind, ref: pic.ref, caption });
export const undoPicture = (id) => call('DELETE', `/api/friendmail/picture/${enc(id)}`);
export async function removePictures(ids) {
  set({ ...state, pics: state.pics.filter((p) => !ids.includes(p.id)) });
  await Promise.all(ids.map((id) => call('DELETE', `/api/friendmail/picture/${enc(id)}`)));
  await loadMail();
}
export async function markSeen(game) {
  if (!state.pics.some((p) => p.game === game && !p.seen)) return;
  set({ ...state, pics: state.pics.map((p) => (p.game === game ? { ...p, seen: true } : p)) });
  await call('POST', '/api/friendmail/seen', { game });
}

// Записки на карте (api/src/services/mapNotes.js): сколько моих и «убрать все»
export const notesCount = () => fetch('/api/map-notes/mine').then((r) => (r.ok ? r.json() : null)).then((d) => (Number.isInteger(d?.n) ? d.n : null)).catch(() => null);
export const clearNotes = () => call('DELETE', '/api/map-notes/mine');
