import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLayer } from '../layers';
import { useClosing } from '../useClosing';
import { panelKind, useSheetSwipe } from '../sheet';
import { loadPeople, loadSent, recommend, sendPicture, undoPicture, withdraw } from '../friendMail';
import { hideToastNow, showToastNow } from './toastStore';
import PersonMark from './PersonMark';
import SheetHandle from './SheetHandle';
import StateView from './StateView';
import { IconClose } from './icons';

// «Посоветовать игру» и «Отправить картинку»: одно окно в двух видах. Людей даёт сервер — только те, кому игра открыта (и не
// заблокированные). Совет уходит один раз на человека и игру: у кого он уже есть, строка показывает ответ или «ждёт ответа» с «Отозвать» и
// не выбирается. Картинка — ссылка на момент или кадр, не копия (pic: { kind: 'mark' | 'frame', ref, src })
const LINE_MAX = 100;
const COUNT_FROM = 80;

// На телефоне окно — лист снизу (уходит вниз и тянется за ручку), на компьютере гаснет как окно
const leaveKind = () => (panelKind() === 'sheet' ? 'sheet' : 'win');

const FriendSend = ({ game, mode, pic, t, onClose }) => {
  const F = t.friendmail;
  const ref = useRef(null);
  const [closing, close] = useClosing(onClose, leaveKind);
  useSheetSwipe(ref, close);
  useLayer(ref, close, { focus: 'self' });
  const picture = mode === 'picture';
  const [people, setPeople] = useState(null);
  // Список не пришёл (сервер ответил ошибкой или нет связи) — это ошибка с повтором, а не «некому отправить»
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [sent, setSent] = useState([]);
  const [to, setTo] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const gameId = game.id;
  const loadRows = () => (picture ? Promise.resolve([]) : loadSent(gameId));
  useEffect(() => {
    let alive = true;
    loadPeople(gameId).then((p) => { if (!alive) return; if (p) setPeople(p); else setFailed(true); }, () => { if (alive) setFailed(true); });
    loadRows().then((s) => { if (alive) setSent(s); });
    return () => { alive = false; };
  }, [gameId, picture, attempt]); // eslint-disable-line react-hooks/exhaustive-deps -- loadRows зависит только от picture
  const sentOf = (id) => sent.find((s) => s.to === id);
  const person = people?.find((p) => p.id === to);

  const go = async () => {
    if (!person || busy) return;
    setBusy(true);
    const r = picture ? await sendPicture(gameId, person.id, pic, text.trim()) : await recommend(gameId, person.id, text.trim());
    setBusy(false);
    if (r.ok) {
      if (picture) showToastNow(F.pic_sent(person.name), 'success', { label: t.undo, onClick: () => { hideToastNow(); undoPicture(r.id); } }, 10000);
      else showToastNow(F.rec_sent(person.name), 'success');
      close();
      return;
    }
    // Уже советовали (с другого устройства): строки перечитываются, и там появится «ждёт ответа»
    if (r.reason === 'already') { setTo(''); loadRows().then(setSent); }
    showToastNow(r.reason === 'slow' ? (picture ? F.pic_slow : F.rec_slow) : F.send_failed, 'error');
  };
  const unsend = async (p) => {
    await withdraw(gameId, p.id);
    setSent(await loadRows());
  };

  const title = picture ? F.pic_title : F.rec_title;
  const left = LINE_MAX - text.length;
  // В body, а не внутрь окна игры: у него свой слой (backdrop-filter), и окно оказалось бы под просмотром момента и галереи
  return createPortal(
    <div className={`modal-overlay active pop fs-overlay${closing ? ' closing' : ''}`} onClick={close}>
      <div ref={ref} className="stats-content fs-sheet" role="dialog" aria-modal="true" aria-labelledby="fs-title" tabIndex={-1} data-friend-send={mode} onClick={(e) => e.stopPropagation()}>
        <SheetHandle />
        <div className="modal-actions-top"><button type="button" className="modal-close" aria-label={t.close} data-tip={t.close} onClick={close}><IconClose /></button></div>
        <h2 id="fs-title" className="stats-title">{title}</h2>
        {picture && pic?.src && <div className="fs-pic"><img src={pic.src} alt="" /></div>}
        {people === null && !failed && <StateView kind="loading" />}
        {people === null && failed && <StateView kind="error" title={t.together.people_error} onRetry={() => { setFailed(false); setAttempt((n) => n + 1); }} retryLabel={t.retry} />}
        {people && people.length === 0 && (
          <div data-fm="empty">
            <h3 className="tg-sub">{F.empty_title}</h3>
            <p className="set-hint">{F.empty_text}</p>
          </div>
        )}
        {people && people.length > 0 && (
          <>
            <ul className="fs-list" role="group" aria-label={title}>
              {people.map((p) => {
                const s = sentOf(p.id);
                return (
                  <li key={p.id} className={`fs-row${to === p.id ? ' on' : ''}`} data-person={p.id}>
                    <button type="button" className="fs-pick" aria-pressed={to === p.id} disabled={!!s} onClick={() => setTo(p.id)}>
                      <PersonMark person={{ name: p.name }} size={28} crown={false} />
                      <span className="fs-name">{p.name}</span>
                    </button>
                    {s && <span className={`fs-st${s.answer ? ' ok' : ''}`} data-fm="status">{s.answer ? F.status_answer(F.answers[s.answer] || s.answer) : F.status_wait}</span>}
                    {s && !s.answer && <button type="button" className="btn3" data-fm="withdraw" onClick={() => unsend(p)}>{F.withdraw}</button>}
                  </li>
                );
              })}
            </ul>
            <label className="fs-field">
              <span className="tg-sub">{picture ? F.caption_label : F.line_label}</span>
              <input type="text" className="inv-find" value={text} maxLength={LINE_MAX} onChange={(e) => setText(e.target.value)} placeholder={picture ? F.caption_ph : F.line_ph} autoComplete="off" data-fm="line"
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } }} />
              {text.length >= COUNT_FROM && <span className="auth-hint">{F.left(left)}</span>}
            </label>
            <button type="button" className="save-btn fs-go" disabled={!person || busy} data-fm="send" onClick={go}>{picture ? F.send : F.rec_send}</button>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
};

export default FriendSend;
