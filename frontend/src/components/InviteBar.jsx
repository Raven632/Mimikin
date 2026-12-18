import { useEffect } from 'react';
import { ghostsDevice } from '../ghosts';
import { markSeen } from '../invites';
import { othersNow } from '../others';
import { IconClose, IconPeople, IconTogether } from './icons';

// «<Имя> зовёт играть рядом: <игра>» (invites.js) — внизу экрана на любой вкладке библиотеки, как «Игра продолжена на телефоне»
// и приглашение к «Играть вместе» (TogetherInvite). Если зовут несколько, на экране самое новое. «Открыть» (рядом) продолжает игру
// с вашего же места — от позвавшего ничего не берётся; призраки на этом устройстве выключены — кнопка так и называется и
// включает их сама, молча ничего не переключается. Крестик — «Не сейчас»: позвавший это увидит. onOpen / onJoin вызываются
// в самом нажатии (App): iPhone пускает звук и полный экран только оттуда
const InviteBar = ({ invite, t, onOpen, onJoin, onNotNow }) => {
  const I = t.invite;
  const together = invite.kind === 'together';
  const name = invite.from.name;
  // «Показано» уйдёт позвавшему, когда эта полоса на видимой странице; страница в фоне — когда человек вернётся
  useEffect(() => { markSeen(invite.id); }, [invite.id]);
  const hidden = !together && othersNow().visible === false;
  const needGhosts = !together && !ghostsDevice();
  return (
    <div className="handoff-bar handoff-away inv-bar" role="region" aria-label={I.title} data-invite={invite.id}>
      <span className="handoff-ic" aria-hidden="true">{together ? <IconTogether /> : <IconPeople />}</span>
      <p className="handoff-text">
        <span className="handoff-where">{together ? I.bar.together(name) : I.bar.nearby(name)}</span>
        <b className="handoff-game">{invite.title}</b>
        {hidden && <span className="inv-line">{I.you_hidden(name)}</span>}
      </p>
      <button type="button" className="meta-status-btn handoff-go" data-inv="go" onClick={() => (together ? onJoin(invite) : onOpen(invite, needGhosts))}>
        {together ? t.together.join : needGhosts ? I.open_ghosts : I.open}
      </button>
      <button type="button" className="handoff-close" onClick={() => onNotNow(invite)} aria-label={I.not_now} data-tip={I.not_now} data-inv="no"><IconClose /></button>
    </div>
  );
};

export default InviteBar;
