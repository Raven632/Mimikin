import { useEffect, useState } from 'react';
import { markSeen } from '../invites';
import PersonMark from './PersonMark';

// То же приглашение поверх идущей игры (GameFrame): страница рисует плашку в колонке «Играть вместе» под ⚙, в самой игре её нет.
// Через FOLD_MS плашка сворачивается в маленький квадрат с буквой позвавшего, чтобы не лежать на CG; нажатие разворачивает.
// «После игры» только прячет плашку: приглашение ждёт и покажется полосой в библиотеке (InviteBar). Ту же игру, да ещё «рядом»,
// можно принять тут же — «Хорошо». Уйти из игры по приглашению плашка не предлагает: выход — решение самого игрока.
// hidden — слой рамки сейчас не виден (игра скрыта, без текста, меню ⚙): приглашение не показано, и 8 секунд не идут
const FOLD_MS = 8000;
const InvitePlate = ({ invite, t, sameGame, hidden = false, onAfter, onOkay, onNotNow }) => {
  const I = t.invite;
  const [folded, setFolded] = useState(false);
  useEffect(() => { if (!hidden) markSeen(invite.id); }, [invite.id, hidden]);
  // Новое приглашение — плашка снова развёрнута; развёрнутая сворачивается сама
  useEffect(() => {
    setFolded(false); // eslint-disable-line react-hooks/set-state-in-effect -- новое приглашение встаёт развёрнутым
  }, [invite.id]);
  useEffect(() => {
    if (folded || hidden) return undefined;
    const timer = setTimeout(() => setFolded(true), FOLD_MS);
    return () => clearTimeout(timer);
  }, [folded, hidden, invite.id]);
  const name = invite.from.name;
  if (folded) {
    return (
      <button type="button" className="inv-fold" onClick={() => setFolded(false)} aria-label={I.fold(name)} data-tip={I.fold(name)} data-invite-fold={invite.id}>
        <PersonMark person={{ name }} size={28} crown={false} />
      </button>
    );
  }
  const okay = sameGame && invite.kind === 'nearby';
  return (
    <div className="tg-plate inv-plate" role="alert" data-invite={invite.id}>
      <span className="tg-plate-text">{invite.kind === 'together' ? I.bar.together(name) : I.bar.nearby(name)} <b>{invite.title}</b></span>
      <span className="tg-plate-btns">
        {okay
          ? <button type="button" className="meta-status-btn tg-yes" data-inv="okay" onClick={() => onOkay(invite)}>{I.okay}</button>
          : <button type="button" className="meta-status-btn tg-yes" data-inv="after" onClick={() => onAfter(invite)}>{I.after}</button>}
        <button type="button" className="meta-status-btn subtle" data-inv="no" onClick={() => onNotNow(invite)}>{I.not_now}</button>
      </span>
    </div>
  );
};

export default InvitePlate;
