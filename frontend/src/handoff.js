import { useCallback, useEffect, useState } from 'react';
import { socket } from './socket';

// «Продолжить на телефоне» (сервер: api/src/routes/handoff.js). Рамка игры раз в минуту говорит серверу «у меня открыта эта
// игра», другое устройство того же человека видит это на главной (HandoffBar) и просит игру себе. Номер вкладки — свой у каждой
// загрузки страницы, а не в sessionStorage: «Дублировать вкладку» копирует sessionStorage, и две вкладки с одним номером
// не отличили бы свои события от чужих. Перезагрузили страницу посреди игры — прежний номер сервер забудет сам (3 минуты)
const TAB = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-6);
export const tabId = () => TAB;

// Какое это устройство — для подписи на другом: «Сейчас на компьютере», «…на телефоне». Палец и узкий экран — телефон
export function deviceKind() {
  if (!window.matchMedia?.('(pointer: coarse)').matches) return 'computer';
  return Math.min(window.screen?.width || 0, window.screen?.height || 0) < 600 ? 'phone' : 'tablet';
}

export const handoffPost = (what, body, { keepalive = false } = {}) => fetch(`/api/handoff/${what}`, {
  method: 'POST', keepalive, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, tab: TAB }),
});

// Раз в минуту, пока рамка открыта: сервер забывает вкладку через 3 минуты молчания (закрыли, компьютер уснул). Фоновая
// вкладка таймер не теряет — браузер лишь сдвигает его до раза в минуту. Закрыли рамку или страницу — «больше не играю»
const BEAT_MS = 60e3;
export function useHandoffBeat(gameId) {
  useEffect(() => {
    const send = (game) => handoffPost('now', { game, device: deviceKind() }, { keepalive: !game }).catch(() => {});
    send(gameId);
    const timer = setInterval(() => send(gameId), BEAT_MS);
    const onShow = () => { if (document.visibilityState === 'visible') send(gameId); };
    const onHide = () => send(null);
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('pagehide', onHide);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onShow);
      window.removeEventListener('pagehide', onHide);
      send(null);
    };
  }, [gameId]);
}

// Что у этого человека открыто на другом устройстве: { game, place, device } или null. Спрашиваем, пока on (Главная на экране): сразу,
// по событиям сервера, вернувшись на вкладку и раз в минуту — вкладку, закрытую молча, сервер забывает сам (3 минуты без «я здесь») и
// никому не говорит. Ушли с Главной и вернулись — до нового ответа стоит прежний, и страница не прыгает.
// clear — игру забрали сюда: там её уже нет, даже если та вкладка не ответила
const POLL_MS = 60e3;
const same = (a, b) => a?.game === b?.game && a?.device === b?.device && a?.place === b?.place;
export function useHandoffNow(on) {
  const [now, setNow] = useState(null);
  useEffect(() => {
    if (!on) return undefined;
    // Ответы приходят вразнобой: слушаем только последний вопрос, иначе опоздавшее «играет» вернуло бы уже закрытую там игру
    let asked = 0;
    const load = () => {
      const n = ++asked;
      fetch(`/api/handoff/now?tab=${TAB}`).then((r) => (r.ok ? r.json() : null))
        .then((d) => { if (n === asked) setNow((was) => (d?.game ? (same(was, d) ? was : d) : null)); }, () => {});
    };
    // Своё «я здесь» (эта же вкладка играла) — не новость
    const onNow = (d) => { if (d?.tab !== TAB) load(); };
    const onShow = () => { if (document.visibilityState === 'visible') load(); };
    load();
    const timer = setInterval(onShow, POLL_MS);
    socket.on('handoff-now', onNow);
    socket.on('handoff-ready', onNow);
    socket.on('connect', load);
    document.addEventListener('visibilitychange', onShow);
    return () => {
      asked = -1;
      clearInterval(timer);
      socket.off('handoff-now', onNow);
      socket.off('handoff-ready', onNow);
      socket.off('connect', load);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [on]);
  const clear = useCallback(() => setNow(null), []);
  return [now, clear];
}

// Ждать, пока вкладка с игрой выйдет из неё (handoff-ready на наш номер) — не дольше ms: компьютер уснул или игра не
// ответила — продолжаем с последней точки, какая есть
// signal — отмена запуска (Escape) не должна ждать конца срока: ждущий получает false сразу
export function waitReady(game, ms, signal) {
  return new Promise((resolve) => {
    const done = (ok) => { clearTimeout(timer); socket.off('handoff-ready', onReady); signal?.removeEventListener('abort', onAbort); resolve(ok); };
    const onAbort = () => done(false);
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) { queueMicrotask(onAbort); }
    const onReady = (d) => { if (d?.game === game && (!d.to || d.to === TAB)) done(true); };
    const timer = setTimeout(() => done(false), ms);
    socket.on('handoff-ready', onReady);
  });
}
