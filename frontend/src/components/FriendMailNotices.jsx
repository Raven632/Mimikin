import { useEffect, useState } from 'react';
import { answer, markSeen, removePictures, useFriendMail } from '../friendMail';
import { useGameLock, useNoSpoilers } from '../foundScenes';
import { useHidden, veilOf } from '../hiddenTags';
import { lockOf } from '../peopleView';
import { Notice } from './GameNotice';
import PicViewer from './PicViewer';
import { IconSend } from './icons';

// Строки окна игры: советы друзей (по одной на человека, с тремя ответами) и картинки (одна строка на игру, раскрывается в ленту
// плиток). Картинки приходят ссылками; кому и что закрыто, решается так: «Не показывать» — сервером (hidden без адреса или veil для
// размытия), «Без спойлеров» — здесь, потому что сервер не знает, начата ли игра и что выбрано в этом браузере (только для кадров
// галереи: момент отправитель выбрал сам). Открытая лента помечает картинки просмотренными — бейдж «От друзей» гаснет
const ANSWERS = ['thanks', 'played', 'nope'];
const unique = (list) => [...new Set(list)];

const Tile = ({ pic, game, t, hid, locked, shown, onShow, onView }) => {
  const F = t.friendmail;
  const src = pic.thumb || pic.full;
  if (pic.hidden || !src) return <span className="fm-tile gone" data-fm="gone">{F.hidden_pic}</span>;
  // Свой замок страницы: размыто, пока человек не нажал «Показать» (до перезагрузки)
  if (pic.kind === 'frame' && locked && !shown) {
    return (
      <button type="button" className="fm-tile spoil" data-fm="spoil" data-label={t.hidden_show} data-tip={F.spoil_tip} aria-label={`${t.hidden_show}: ${F.spoil_tip}`} onClick={onShow}>
        <img src={src} alt="" loading="lazy" />
      </button>
    );
  }
  const veil = veilOf(hid, pic.veil, `fm:${pic.id}`, t);
  return (
    <button type="button" className="fm-tile" data-fm="tile" {...(veil || {})} aria-label={game.displayTitle || game.title} onClick={veil ? undefined : onView}>
      <img src={src} alt="" loading="lazy" />
    </button>
  );
};

const PicStrip = ({ game, pics, t, started }) => {
  const F = t.friendmail;
  const hid = useHidden();
  const [noSpoil] = useNoSpoilers();
  const [byHand, , gameOpen] = useGameLock(game.id);
  const locked = lockOf({ noSpoil, started, byHand, open: gameOpen });
  const [shown, setShown] = useState(() => new Set());
  const [at, setAt] = useState(null);
  // Открыли ленту — картинки этой игры просмотрены
  useEffect(() => { markSeen(game.id); }, [game.id, pics.length]);
  // Что открывается крупно: не закрытое ни «Без спойлеров», ни «Не показывать»
  const open = (p) => !p.hidden && (p.thumb || p.full) && !(p.kind === 'frame' && locked && !shown.has(p.id)) && !veilOf(hid, p.veil, `fm:${p.id}`, t);
  const viewable = pics.filter(open);
  return (
    <div data-fm="pics">
      <div className="fm-strip" role="list">
        {pics.map((p) => (
          <div key={p.id} className="fm-item" role="listitem" data-pic={p.id}>
            <Tile pic={p} game={game} t={t} hid={hid} locked={locked} shown={shown.has(p.id)}
              onShow={() => setShown((s) => new Set(s).add(p.id))} onView={() => setAt(viewable.indexOf(p))} />
            <span className="fm-from">{p.name}</span>
            {p.caption && <span className="fm-cap">{p.caption}</span>}
            <button type="button" className="fm-del" data-fm="remove" onClick={() => removePictures([p.id])}>{F.remove}</button>
          </div>
        ))}
      </div>
      {pics.length > 1 && <button type="button" className="btn3 fm-all" data-fm="remove-all" onClick={() => removePictures(pics.map((p) => p.id))}>{F.remove_all}</button>}
      {at !== null && at >= 0 && viewable.length > 0 && (
        <PicViewer pics={viewable.map((p) => p.full || p.thumb)} at={Math.min(at, viewable.length - 1)} title={game.displayTitle || game.title} t={t} onClose={() => setAt(null)} />
      )}
    </div>
  );
};

const FriendMailNotices = ({ game, t, started, autoOpen }) => {
  const F = t.friendmail;
  const mail = useFriendMail();
  const recs = mail.recs.filter((r) => r.game === game.id);
  const pics = mail.pics.filter((p) => p.game === game.id);
  const names = unique(pics.map((p) => p.name));
  return (
    <>
      {recs.map((r) => (
        <Notice key={`rec-${r.id}`} kind="friend" t={t} icon={<IconSend />} text={r.line ? F.rec_line(r.name, r.line) : F.rec_plain(r.name)}
          action={ANSWERS.map((a) => <button key={a} type="button" className="btn3" data-answer={a} onClick={() => answer(game.id, a, r.id)}>{F.answers[a]}</button>)} />
      ))}
      {pics.length > 0 && (
        <Notice key={`pics-${game.id}`} kind="friend" t={t} icon={<IconSend />} autoOpen={autoOpen} moreLabel={F.pic_view}
          text={names.length > 1 ? F.pic_friends(pics.length) : pics.length > 1 ? F.pic_many(names[0], pics.length) : F.pic_one(names[0])}>
          <PicStrip game={game} pics={pics} t={t} started={started} />
        </Notice>
      )}
    </>
  );
};

export default FriendMailNotices;
