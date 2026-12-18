import { useEffect, useRef, useSyncExternalStore } from 'react';
import { socket } from './socket';
import { showToastNow } from './components/toastStore';
import { othersNow, hiddenGame } from './others';

// «Призраки» (сервер: api/src/routes/ghosts.js, у игры: api/public/ghosts.js): другие люди библиотеки в той же игре и на той же
// карте видны как полупрозрачные герои с ником. Игра в рамке сама говорит, где её герой (postMessage rpg:gh), а эта страница
// только пересылает это серверу по сокету и обратно — напрямую из игры к сокету не подключиться (CSP сервера игр). Название игры
// для сервера берём у себя, а не у рамки: код игры чужой и своё имя подставить не должен.
//
// Выбор человека — на этом устройстве (localStorage), как «Меньше движения»: кто не выбирал, тот включён («призраки — это игра вместе»,
// по умолчанию они есть). Выключено — страница ничего серверу не шлёт, и сервер о человеке не знает; выбор «выключено» хранится
// явно ('off'), иначе он не отличался бы от «не выбирал». Свои другие устройства по умолчанию не показываются (mine — для проверки
// в одиночку)
const KEY = 'rpg_ghosts';
const read = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
// Включено ли у человека вообще: выбор этого устройства И выключатель аккаунта «Меня видно другим» («Для других»). Выключатель
// аккаунта действует на всех устройствах и в обе стороны: не видно тебя — и ты никого не видишь. Устройство может только
// выключить, включить за аккаунт оно не может
export const ghostsOn = () => read() !== 'off' && othersNow().visible !== false;
// Только выбор этого устройства — для переключателя в «Виде»: аккаунт выключен, а своё решение устройства помнится
export const ghostsDevice = () => read() !== 'off';
export const ghostsMine = () => read() === 'mine';
// '' — выключено, 'on' — включено, 'mine' — включено и видны свои устройства
export const setGhosts = (mode) => {
  try { localStorage.setItem(KEY, mode || 'off'); } catch { /* без хранилища выбор живёт до перезагрузки */ }
  window.dispatchEvent(new Event('rpg-ghosts'));
};

// «Сейчас играют»: сколько людей держат игру открытой (сервер: gh:playing). Подписка живёт, пока на экране есть хоть одна карточка или
// окно игры, и только при включённых призраках; обрыв сокета подписку не теряет — на connect просим заново
let counts = {};
const subs = new Set();
const setCounts = (n) => { counts = n; for (const f of subs) f(); };
const onPlaying = (d) => { if (ghostsOn()) setCounts(d?.n && typeof d.n === 'object' ? d.n : {}); };
const watch = () => {
  if (!ghostsOn()) { if (Object.keys(counts).length) setCounts({}); if (socket.connected) socket.emit('gh:watch', { on: false }); return; }
  if (socket.connected) socket.emit('gh:watch', { on: true, mine: ghostsMine() });
};
// Отписку откладываем: при смене вида или страницы список на миг пустеет, а сервер даёт лишь 20 включений в минуту —
// без задержки быстрые переходы упёрлись бы в лимит и счёт молча пропал
const UNWATCH_MS = 2000;
let attached = false, offTimer = null;
const detach = () => {
  offTimer = null;
  attached = false;
  socket.off('gh:playing', onPlaying);
  socket.off('connect', watch);
  window.removeEventListener('rpg-ghosts', watch);
  if (socket.connected) socket.emit('gh:watch', { on: false });
  counts = {};
};
const subscribe = (f) => {
  subs.add(f);
  if (offTimer) { clearTimeout(offTimer); offTimer = null; }
  if (!attached) {
    attached = true;
    socket.on('gh:playing', onPlaying);
    socket.on('connect', watch);
    window.addEventListener('rpg-ghosts', watch);
    watch();
  }
  return () => {
    subs.delete(f);
    if (!subs.size && !offTimer) offTimer = setTimeout(detach, UNWATCH_MS);
  };
};
export const usePlaying = (gameId) => useSyncExternalStore(subscribe, () => counts[gameId] || 0);

const ask = (event, data, ms = 6000) => new Promise((resolve) => {
  socket.timeout(ms).emit(event, data, (err, res) => resolve(err ? { error: 'timeout' } : res || {}));
});

export function useGhosts({ game, frameRef, origin, t }) {
  const tRef = useRef(t);
  useEffect(() => { tRef.current = t; });
  useEffect(() => {
    let quiet = false;
    let joined = false;
    let asked = false;      // вход отправлен, ответа ещё нет: выйти надо и из него
    let told = false;
    // В этой игре человека видно: призраки включены и игру он не скрыл от других (скрытая игра и не входит в комнату, и не считается)
    const here = () => ghostsOn() && !hiddenGame(game.id);
    const toFrame = (m) => frameRef.current?.contentWindow?.postMessage({ type: 'rpg:gh', ...m }, origin);
    const hello = () => (here() ? toFrame({ what: 'on' }) : toFrame({ what: 'off' }));
    // «Игра открыта» (для счёта «играют» у других): не комната карты, поэтому и титульный экран с меню считаются. Скрытый (H) — не считается
    const opened = () => { if (here() && !quiet && socket.connected) socket.emit('gh:open', { game: game.id, on: true, mine: ghostsMine() }); };
    const closed = () => { if (socket.connected) socket.emit('gh:open', { game: game.id, on: false }); };
    const leave = () => { if (joined || asked) { joined = false; asked = false; socket.emit('gh:leave', {}); } };
    const onMessage = async (e) => {
      if (e.origin !== origin || e.source !== frameRef.current?.contentWindow || e.data?.type !== 'rpg:gh') return;
      const d = e.data;
      // Игра загрузила слой и ждёт, включено ли у человека
      if (d.what === 'ready') return hello();
      if (!here() || quiet) return;
      // Слой игры сам выключился (плагин мешает): один тихий намёк за открытие игры
      if (d.what === 'broken') {
        if (!told) { told = true; showToastNow(tRef.current?.ghosts_broken, 'info'); }
        return;
      }
      if (d.what === 'join') {
        asked = true;
        const r = await ask('gh:join', { ...d.state, room: String(d.room || ''), game: game.id, on: true, mine: ghostsMine() });
        joined = !r.error && asked;
        toFrame(r.error ? { what: 'refused', why: r.error } : { what: 'peers', me: r.me, list: r.peers || [] });
      } else if (d.what === 'st' && joined) {
        socket.emit('gh:st', d.state);
      } else if (d.what === 'emote' && joined) {
        // Шар (b) или фраза (p) — одно из двух, номером: текст фразы каждый читает на своём языке. Сервер держит общий предел в 2 с
        if (Number.isInteger(d.b) && d.b >= 1 && d.b <= 10) socket.emit('gh:emote', { b: d.b });
        else if (Number.isInteger(d.p) && d.p >= 1 && d.p <= 10) socket.emit('gh:emote', { p: d.p });
      } else if (d.what === 'block') {
        // «Заблокировать» из списка «Люди»: ключ человека (не номер призрака — он есть только у тех, кто на этой же карте)
        const k = String(d.k || '').slice(0, 16);
        const r = await ask('gh:block', { k });
        toFrame({ what: 'block-ack', k, ...r });
      } else if (d.what === 'offer' && joined) {
        // Передача предмета (сервер ведёт сделку): предложение ждёт ответа сервера, остальное — короткие сообщения туда и обратно
        const r = await ask('gh:offer', { to: d.to, k: d.k, id: d.id, n: d.n });
        toFrame({ what: 'offer-ack', ...r });
      } else if (d.what === 'offer') {
        // Не в комнате (ещё не вошли, вышли): предложение уйти не может — игре скажем сразу, а не оставим карточку без конца
        toFrame({ what: 'offer-ack', error: 'off' });
      } else if (d.what === 'cancel') socket.emit('gh:cancel', {});
      else if (d.what === 'answer') {
        // Сервер сделку не знает или она уже закрыта (none, late): итога не будет — закрываем просьбу у игры сами
        const r = await ask('gh:answer', { offerId: d.offerId, yes: d.yes === true, full: d.full === true });
        if (r.error === 'none' || r.error === 'late') toFrame({ what: 'result', offerId: d.offerId, r: 'cancel' });
      }
      else if (d.what === 'taken') socket.emit('gh:taken', { offerId: d.offerId, ok: d.ok === true });
      else if (d.what === 'given') socket.emit('gh:given', { offerId: d.offerId, ok: d.ok === true, why: d.why === 'full' ? 'full' : '' });
      else if (d.what === 'check') socket.emit('gh:check', { offerId: d.offerId });
      else if (d.what === 'leave') leave();
    };
    const relay = (what) => (data) => toFrame({ what, ...data });
    const onPeer = relay('peer'), onGone = relay('gone'), onMoves = relay('moves'), onEmote = relay('emote'), onRoster = relay('roster');
    const onOffered = relay('offered'), onTake = relay('take'), onGive = relay('give'), onResult = relay('result');
    // Подключились заново (сеть, перезапуск сервера): комнату сервер забыл — игра войдёт снова со своим состоянием
    const onConnect = () => { opened(); if (joined) toFrame({ what: 'rejoin' }); };
    const onHide = () => { leave(); closed(); };
    // «Скрыть» (H) и замок — призрак исчезает у других сразу
    const onQuiet = (e) => {
      quiet = !!e.detail;
      // Призраки выключены — игре и говорить нечего: «выключено» значит ни одного сообщения
      if (!here()) return;
      if (quiet) { leave(); closed(); toFrame({ what: 'off' }); } else { opened(); hello(); }
    };
    const onChoice = () => { if (!here()) { leave(); closed(); } else opened(); hello(); };
    // Сервер убрал из комнаты (доступ к игре закрыли): игре — выключиться, пока человек не включит заново
    const onEnd = () => { joined = false; toFrame({ what: 'off' }); };
    window.addEventListener('message', onMessage);
    window.addEventListener('pagehide', onHide);
    window.addEventListener('rpg-quiet', onQuiet);
    window.addEventListener('rpg-ghosts', onChoice);
    socket.on('gh:peer', onPeer);
    socket.on('gh:gone', onGone);
    socket.on('gh:moves', onMoves);
    socket.on('gh:emote', onEmote);
    socket.on('gh:roster', onRoster);
    socket.on('gh:offered', onOffered);
    socket.on('gh:take', onTake);
    socket.on('gh:give', onGive);
    socket.on('gh:result', onResult);
    socket.on('gh:end', onEnd);
    socket.on('connect', onConnect);
    opened();
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('rpg-quiet', onQuiet);
      window.removeEventListener('rpg-ghosts', onChoice);
      socket.off('gh:peer', onPeer);
      socket.off('gh:gone', onGone);
      socket.off('gh:moves', onMoves);
      socket.off('gh:emote', onEmote);
      socket.off('gh:roster', onRoster);
      socket.off('gh:offered', onOffered);
      socket.off('gh:take', onTake);
      socket.off('gh:give', onGive);
      socket.off('gh:result', onResult);
      socket.off('gh:end', onEnd);
      socket.off('connect', onConnect);
      leave();
      closed();
    };
  }, [game.id, frameRef, origin]);
}
