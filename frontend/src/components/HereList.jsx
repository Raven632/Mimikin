import PersonMark from './PersonMark';
import { isFinal, outFor } from '../invites';

// «Сейчас здесь» в окне «Вместе» (TogetherHub): один ряд на человека — знак, имя и, если он сам включил «Показывать, во что играю» и
// игра вам открыта, название игры второй строкой (нажатие на имя с игрой открывает окно этой игры). Справа «Позвать»; уже позвали —
// слово статуса вместо кнопки, пока приглашение живо (то же, что в окне приглашения). Знаки только буквами: аватары других закрыты.
// Раньше список стоял в меню человека; заголовок теперь у раздела окна, поэтому здесь только строки
const HereList = ({ here, out, t, onInvite, onOpenGame }) => {
  const H = t.here;
  return (
    <ul className="here-group" data-here="list">
      {here.map((p) => {
        const sent = outFor(out, p.id);
        return (
          <li key={p.id} className="here-row" data-here-person={p.id}>
            <PersonMark person={{ name: p.name }} size={28} crown={false} />
            {p.title
              ? (
                <button type="button" className="here-who" data-here="game" data-tip={H.open_game} onClick={() => onOpenGame(p.game)}>
                  <span className="here-name">{p.name}</span>
                  <span className="here-sub">{p.title}</span>
                </button>
              )
              : <span className="here-who"><span className="here-name">{p.name}</span></span>}
            {sent && !isFinal(sent.status)
              ? <span className={`inv-st ${['seen', 'yes'].includes(sent.status) ? 'ok' : 'dim'}`} data-inv-status={sent.status}>{t.invite.status[sent.status]}</span>
              : <button type="button" className="meta-status-btn here-invite" data-here="invite" onClick={() => onInvite(p)}>{H.invite}</button>}
          </li>
        );
      })}
    </ul>
  );
};

export default HereList;
