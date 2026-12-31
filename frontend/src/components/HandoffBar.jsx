import { useState } from 'react';
import { deviceKind, handoffPost, waitReady } from '../handoff';
import { isRgss } from '../engine';
import { IconClose, IconMonitor, IconPhone, IconPlay, IconTogether } from './icons';
import { markTaken } from '../launchGame';
import MimicLoader from './MimicLoader';

// Сколько ждать, пока вкладка с игрой выйдет из неё: она сама ждёт сейвы до 6 с (GameFrame, LEAVE_WAIT_MS), плюс дорога
const TAKE_WAIT_MS = 10000;

const DeviceIcon = ({ device }) => (device === 'computer' ? <IconMonitor /> : <IconPhone />);
const nowOn = (H, device) => H.now[device] || H.now.computer;

// То же в сцене «Продолжить» (ContinueCard), когда на другом устройстве открыта эта же игра: строка вместо «наиграно…» и «Вместе»
// рядом с «Кадрами». Забирает игру сама кнопка сцены
export const HandoffLine = ({ device, t }) => <span className="continue-now"><DeviceIcon device={device} />{nowOn(t.handoff, device)}</span>;
export const HandoffJoin = ({ t, ...rest }) => (
  <button type="button" className="btn4" aria-label={`${t.together.hub}: ${t.together.connect_hint}`} data-tip={t.together.connect_hint} {...rest}>
    <IconTogether /><span className="btn4-word continue-more-text">{t.together.hub}</span>
  </button>
);

// «Сейчас на компьютере: <игра>, <место>» на Главной другого устройства того же человека (handoff.js, useHandoffNow). Эта же игра в
// «Продолжить» — полосы нет: то же самое говорит и делает сама сцена. Другая — полоса под сценой, чтобы сцена не съезжала из-под пальца.
// «Играть здесь» просит ту вкладку выйти из игры (сейвы и «Где вышли» долетают, как по «В библиотеку»), ждёт её ответа
// и запускает игру здесь с того же места (onPlay — тот же запуск, что у «Играть»: самый свежий сейв, момент или «Где вышли»).
// onTaken — игра уже здесь. Крестик убирает строку для этой игры, пока на той вкладке не откроют другую.
// «Подключиться» (onJoin) — «Играть вместе» со своим же устройством: игра остаётся там, а здесь — её картинка и кнопки. У игр
// на RPG Maker XP, VX и VX Ace её нет: комнату понимает только движок MV/MZ
export const HandoffBar = ({ now, games, t, onTaken, onPlay, onJoin }) => {
  const H = t.handoff;
  const [hidden, setHidden] = useState('');
  const [busy, setBusy] = useState(false);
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
      // Просьба не дошла (сеть моргнула) — не отмечаем: запуск попросит сам (takeOverGame), а не откроет игру со старого места
      if (res?.ok || res?.status === 404) markTaken(game.id);
      onTaken();
      await onPlay(game);
    } finally {
      setBusy(false);
    }
  };
  const name = game.displayTitle || game.title;
  return (
    <div className="handoff-bar" role="region" aria-label={H.label}>
      <span className="handoff-ic" aria-hidden="true"><DeviceIcon device={now.device} /></span>
      <p className="handoff-text">
        <span className="handoff-where">{nowOn(H, now.device)}:</span>
        <b className="handoff-game">{name}</b>
        {now.place && <span className="handoff-place">{now.place}</span>}
      </p>
      {busy ? (
        <span className="handoff-wait" role="status"><MimicLoader size={24}><span>{H.taking}</span></MimicLoader></span>
      ) : (
        <>
          <button type="button" className="meta-status-btn handoff-go" onClick={take}><IconPlay />{H.take}</button>
          {!isRgss(game) && <button type="button" className="meta-status-btn handoff-go tg-connect" onClick={() => onJoin(game)} data-tip={t.together.connect_hint}><IconTogether />{t.together.connect}</button>}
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
      <span className="handoff-ic" aria-hidden="true"><DeviceIcon device={device} /></span>
      <p className="handoff-text">
        <span className="handoff-where">{H.away[device] || H.away.phone}</span>
        <b className="handoff-game">{game.displayTitle || game.title}</b>
      </p>
      <button type="button" className="meta-status-btn handoff-go" onClick={onBack}><IconPlay />{H.back}</button>
      <button type="button" className="handoff-close" onClick={onClose} aria-label={t.close} data-tip={t.close}><IconClose /></button>
    </div>
  );
};

