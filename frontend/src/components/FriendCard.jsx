import { useState } from 'react';
import { getCoverUrl } from '../coverUrl';
import { answer } from '../friendMail';
import { useGameVeil } from '../hiddenTags';
import { reducedMotion } from '../motion';
import { flightFrom } from '../windowFly';
import CoverEmpty from './CoverEmpty';

// Карточка «От друзей» на полке «Что дальше»: одна на игру. Совет — три тихие кнопки ответа (ответ касается всех непрочитанных советов
// этой игры); картинки — «Посмотреть», окно игры откроется со строкой картинок. Обложка и название открывают окно игры; кнопки ответа
// не должны открывать его вместе с ответом, поэтому они сами останавливают нажатие
const ANSWERS = ['thanks', 'played', 'nope'];
const LEAVE_MS = 200;

const unique = (list) => [...new Set(list)];

// Подпись над строкой: кто советует. Несколько людей — первый и «и ещё N»
const byLine = (F, names) => (names.length > 1 ? F.rec_by_more(names[0], names.length - 1) : F.rec_by(names[0]));
// Что сказано о картинках: один человек и одна — «делится картинкой»; один и несколько — с числом; разные люди — «от друзей»
const picsLine = (F, pics) => {
  const names = unique(pics.map((p) => p.name));
  if (names.length > 1) return F.pic_friends(pics.length);
  return pics.length > 1 ? F.pic_many(names[0], pics.length) : F.pic_one(names[0]);
};

const FriendCard = ({ game, mail, t, onOpen }) => {
  const F = t.friendmail;
  const veil = useGameVeil(t);
  const [leaving, setLeaving] = useState(false);
  const recs = mail.recs;
  const fresh = mail.pics.filter((p) => !p.seen);
  const name = game.displayTitle || game.title;
  const cover = getCoverUrl(game, 160);
  const line = recs.find((r) => r.line)?.line || '';
  const open = (e) => onOpen(game, flightFrom(e.currentTarget.closest('.friend-card').querySelector('.fc-cover img')), 'friendmail');
  const reply = (what) => {
    // Карточка уходит за короткое исчезновение, как соседи на полке; остаётся она, только если есть непросмотренные картинки
    if (fresh.length || reducedMotion()) { answer(game.id, what); return; }
    setLeaving(true);
    setTimeout(() => answer(game.id, what), LEAVE_MS);
  };
  return (
    <div className={`friend-card${leaving ? ' leaving' : ''}`} data-id={game.id} data-friend-card role="group" aria-label={name}>
      <button type="button" className="fc-cover" onClick={open} aria-label={name} {...veil(game)}>
        {cover ? <img src={cover} alt="" loading="lazy" onLoad={(e) => e.currentTarget.classList.add('loaded')} /> : <CoverEmpty className="shelf-empty" />}
      </button>
      <div className="fc-text">
        <button type="button" className="fc-name" onClick={open} data-tip={name} data-tip-clipped="">{name}</button>
        {recs.length > 0 && <span className="fc-by">{byLine(F, unique(recs.map((r) => r.name)))}</span>}
        {line && <q className="fc-line">{line}</q>}
        {recs.length === 0 && fresh.length > 0 && <span className="fc-by">{picsLine(F, fresh)}</span>}
      </div>
      <div className="fc-acts">
        {recs.length > 0 && ANSWERS.map((a) => (
          <button key={a} type="button" className="btn3 fc-answer" data-answer={a} disabled={leaving} onClick={(e) => { e.stopPropagation(); reply(a); }}>{F.answers[a]}</button>
        ))}
        {fresh.length > 0 && (
          <button type="button" className="btn3 more fc-view" data-fm="view" onClick={(e) => { e.stopPropagation(); open(e); }}>{F.pic_view}</button>
        )}
      </div>
    </div>
  );
};

export default FriendCard;
