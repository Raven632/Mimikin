import { useState } from 'react';
import { cleanCode } from '../together';
import { IconClose, IconTogether } from './icons';

// «<Хозяин> зовёт играть: <игра>» (together.js, useTogetherInvite) — внизу экрана, как «Игра продолжена на телефоне»: позвать
// могут, пока человек в любом месте библиотеки. Живёт 2 минуты. «Присоединиться» — в обработчике нажатия (App): iPhone
// пускает звук только так
export const TogetherInvite = ({ invite, t, onJoin, onClose }) => {
  const T = t.together;
  return (
    <div className="handoff-bar handoff-away tg-invite" role="region" aria-label={T.title}>
      <span className="handoff-ic" aria-hidden="true"><IconTogether /></span>
      <p className="handoff-text">
        <span className="handoff-where">{invite.own ? T.invite_own : T.invite(invite.host)}</span>
        <b className="handoff-game">{invite.title}</b>
      </p>
      <button type="button" className="meta-status-btn handoff-go" onClick={onJoin}><IconTogether />{T.join}</button>
      <button type="button" className="handoff-close" onClick={onClose} aria-label={T.no} data-tip={T.no}><IconClose /></button>
    </div>
  );
};

// «Присоединиться по коду» в окне «Вместе» (TogetherHub): шесть знаков с экрана хозяина. Строчные, пробелы и дефисы — не ошибка.
// Своего окна у формы больше нет: заголовок раздела над ней называет её, поэтому подпись «Код» — только для диктора
export const JoinForm = ({ t, onJoin }) => {
  const T = t.together;
  const [code, setCode] = useState('');
  const ok = code.length === 6;
  return (
    <form className="tg-join-form" onSubmit={(e) => { e.preventDefault(); if (ok) onJoin(code); }} noValidate>
      <label className="tg-join-field">
        <span className="tg-join-label">{T.code_field}</span>
        <input type="text" inputMode="text" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={9}
          value={code} onChange={(e) => setCode(cleanCode(e.target.value))} aria-describedby="tg-join-hint" />
        {/* Шесть клеток под полем: видно, сколько осталось набрать */}
        <span className="tg-join-cells" aria-hidden="true">{Array.from({ length: 6 }, (_, i) => <span key={i} className={code[i] ? 'on' : ''}>{code[i] || ''}</span>)}</span>
      </label>
      <p id="tg-join-hint" className="set-hint">{T.join_code_hint}</p>
      <button type="submit" className="save-btn" disabled={!ok}><IconTogether />{T.join}</button>
    </form>
  );
};
