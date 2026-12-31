import { useEffect, useRef, useState } from 'react';
import { dropTop, pushOver, useLayer } from '../layers';
import { useDelayedShow } from '../useDelayedShow';
import { IconClose } from './icons';
import { STUCK_MS } from './LaunchIntro';
import MimicLoader from './MimicLoader';

// Окно открыли, а его код ещё едет (laterView.jsx). Выйти из ожидания можно, как из самого окна: Escape, «назад», крестик, нажатие мимо.
// Слоем оно становится вместе с мимиком: до него окно обычно уже на месте, и второе нажатие по той же карточке его не отменяет
export function WindowWait({ t, onClose }) {
  const ref = useRef(null);
  const { show } = useDelayedShow(true);
  const close = () => onClose();
  useLayer(ref, close, { active: show });
  return (
    <div ref={ref} className={`window-wait${show ? ' on' : ''}`} onClick={show ? close : undefined}>
      <MimicLoader size={64}><button type="button" className="modal-close" aria-label={t.close} data-tip={t.close}><IconClose /></button></MimicLoader>
    </div>
  );
}

// Рамка игры ждёт так же, как сама ждёт игру (GameFrame.jsx): чёрный экран, а не библиотека, мелькнувшая после перехода «Играть».
// Запись в истории и «?play=» — тоже её: приедет и возьмёт их себе, а перезагрузится страница — игра откроется сама. «Назад» выходит
// сразу, Escape и нажатие — через STUCK_MS, как из перехода (LaunchIntro.jsx)
export function FrameWait({ game, holdLoader, locked, onClose }) {
  const ref = useRef(null);
  const [stuck, setStuck] = useState(false);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  const mine = () => window.history.state?.rpgPlay === game.id;
  const leave = () => {
    if (!stuck) return;
    if (mine()) dropTop();
    onClose();
  };
  useLayer(ref, leave, { history: false, focus: 'self' });
  useEffect(() => {
    const timer = setTimeout(() => setStuck(true), STUCK_MS);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    const put = () => {
      const params = new URLSearchParams(window.location.search);
      // Заперто — адрес игру не называет
      if (locked) params.delete('play'); else params.set('play', game.id);
      const url = `${window.location.pathname}${params.size ? `?${params}` : ''}`;
      if (mine()) window.history.replaceState(window.history.state, '', url);
      else if (!locked) pushOver({ rpgPlay: game.id }, url);
    };
    put();
    // Шаг не человека (layers.js): окно под игрой закрылось вместе с запуском («Вместе») и сняло и нашу запись
    const onPop = (e) => { if (e.ownStep === 'last') put(); else if (!e.ownStep && !mine()) closeRef.current(); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [game.id, locked]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={ref} className={`game-frame${holdLoader ? ' intro holding' : ''}`} tabIndex={-1} onClick={leave}>
      {!holdLoader && <div className="game-frame-wait"><MimicLoader size={64} /></div>}
    </div>
  );
}
