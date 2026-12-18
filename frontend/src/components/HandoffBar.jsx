import { useEffect, useState } from 'react';
import { socket } from '../socket';
import { deviceKind, handoffPost, tabId, waitReady } from '../handoff';
import { IconClose, IconMonitor, IconPhone, IconPlay, IconTogether } from './icons';
import { markTaken } from '../launchGame';
import MimicLoader from './MimicLoader';

// Сколько ждать, пока вкладка с игрой выйдет из неё: она сама ждёт сейвы до 6 с (GameFrame, LEAVE_WAIT_MS), плюс дорога
const TAKE_WAIT_MS = 10000;
// Вкладку с игрой сервер забывает молча (3 минуты без «я здесь»): спрашиваем и сами, раз в минуту, пока эта страница на экране
const POLL_MS = 60e3;

// «Сейчас на компьютере: <игра>, <место>» на главной другого устройства того же человека (api/src/routes/handoff.js).
// «Играть здесь» просит ту вкладку выйти из игры (сейвы и «Где вышли» долетают, как по «В библиотеку»), ждёт её ответа
// и запускает игру здесь с того же места (onPlay — тот же запуск, что у «Играть»: самый свежий сейв, момент или «Где вышли»).
// Крестик убирает строку для этой игры, пока на той вкладке не откроют другую.
// «Подключиться» (onJoin) — «Играть вместе» со своим же устройством: игра остаётся там, а здесь — её картинка и кнопки
export const HandoffBar = ({ games, t, onPlay, onJoin }) => {
  const H = t.handoff;
  const [now, setNow] = useState(null);
  const [hidden, setHidden] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = () => fetch(`/api/handoff/now?tab=${tabId()}`).then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive) setNow(d?.game ? d : null); }, () => {});
    // Своё «я здесь» (эта же вкладка играла) — не новость
    const onNow = (d) => { if (d?.tab !== tabId()) load(); };
    const onShow = () => { if (document.visibilityState === 'visible') load(); };
    load();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, POLL_MS);
    socket.on('handoff-now', onNow);
    socket.on('handoff-ready', onNow);
    socket.on('connect', load);
    document.addEventListener('visibilitychange', onShow);
    return () => {
      alive = false;
      clearInterval(timer);
      socket.off('handoff-now', onNow);
      socket.off('handoff-ready', onNow);
      socket.off('connect', load);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, []);
  const game = now && games.find((g) => g.id === now.game && !g.shelf);
  if (!game || hidden === now.game) return null;
  const take = async () => {
    setBusy(true);
    try {
      // Ждать начинаем до просьбы: ответ может прийти раньше, чем закончится POST
      const ready = waitReady(game.id, TAKE_WAIT_MS);
      const res = await handoffPost('take', { game: game.id, device: deviceKind() }).catch(() => null);
      // Той вкладки уже нет (закрыли только что) — ждать некого: продолжаем с последней точки сразу
      if (res?.ok) await ready;
      markTaken(game.id);
      setNow(null);
      await onPlay(game);
    } finally {
      setBusy(false);
    }
  };
  const name = game.displayTitle || game.title;
  return (
    <div className="handoff-bar" role="region" aria-label={H.label}>
      <span className="handoff-ic" aria-hidden="true">{now.device === 'computer' ? <IconMonitor /> : <IconPhone />}</span>
      <p className="handoff-text">
        <span className="handoff-where">{H.now[now.device] || H.now.computer}</span>
        <b className="handoff-game">{name}</b>
        {now.place && <span className="handoff-place">{now.place}</span>}
      </p>
      {busy ? (
        <span className="handoff-wait" role="status"><MimicLoader size={24}><span>{H.taking}</span></MimicLoader></span>
      ) : (
        <>
          <button type="button" className="meta-status-btn handoff-go" onClick={take}><IconPlay />{H.take}</button>
          {onJoin && <button type="button" className="meta-status-btn handoff-go tg-connect" onClick={() => onJoin(game)} data-tip={t.together.connect_hint}><IconTogether />{t.together.connect}</button>}
          <button type="button" className="handoff-close" onClick={() => setHidden(now.game)} aria-label={H.hide} data-tip={H.hide}><IconClose /></button>
        </>
      )}
    </div>
  );
};

// На устройстве, отдавшем игру: она продолжена на телефоне. «Вернуть сюда» — обычный запуск с самого свежего места (там же
// окажется и то, что сыграли на телефоне, когда он выйдет из игры). Внизу экрана, поверх окон: игру могли открыть из окна игры
export const HandoffAway = ({ game, device, t, onBack, onClose }) => {
  const H = t.handoff;
  return (
    <div className="handoff-bar handoff-away" role="status">
      <span className="handoff-ic" aria-hidden="true">{device === 'computer' ? <IconMonitor /> : <IconPhone />}</span>
      <p className="handoff-text">
        <span className="handoff-where">{H.away[device] || H.away.phone}</span>
        <b className="handoff-game">{game.displayTitle || game.title}</b>
      </p>
      <button type="button" className="meta-status-btn handoff-go" onClick={onBack}><IconPlay />{H.back}</button>
      <button type="button" className="handoff-close" onClick={onClose} aria-label={t.close} data-tip={t.close}><IconClose /></button>
    </div>
  );
};

