import { useEffect, useRef, useState } from 'react';
import { answer, setConfirmHost } from '../confirm';
import { useLayer } from '../layers';
import { useClosing } from '../useClosing';

// Окно подтверждения (см. confirm.js): заголовок-вопрос, название и обложка игры, что именно
// случится, и две кнопки. Фокус сразу на «Отмена»: Enter по привычке игру не удалит. Escape,
// жест «назад» и клик мимо окна — тоже «Отмена». single — окно только с одной кнопкой (сообщение, не вопрос): фокус на ней
// more — вопрос о цене (перевод, TranslateBar): цена прямо на кнопках (confirmNote, otherNote), кнопки одна под другой во
// всю ширину, подробности свёрнуты под moreLabel, «Отмена» — тихой кнопкой в углу. Абзац на 20 строк с ценами вдали от
// кнопок читали по диагонали. otherQuiet — третий ответ тихой ссылкой под кнопками, а не кнопкой: дешёвый путь для тех, кому основное
// не нужно («Только имена — около $X» под «Описать»), не спорит с главной кнопкой
const ConfirmDialog = ({ request, t }) => {
  const ref = useRef(null);
  const moreRef = useRef(null);
  const [more, setMore] = useState(false);
  // Ответ уходит, когда окно доиграло исчезновение (motion.css): ответ — первым аргументом
  const [closing, , reply] = useClosing(answer);
  const cancel = () => reply(false);
  // Ответили — окно ещё доигрывает исчезновение, но слой уже не его: Escape, Tab и «назад» сразу после ответа
  // достаются окну под ним (нажатия сквозь уходящее окно и так проходят — pointer-events: none у .closing)
  useLayer(ref, cancel, { active: !closing, focus: request.single ? '.confirm-ok' : '.confirm-cancel' });
  // Раскрытые подробности могут уйти ниже края окна (на телефоне — почти всегда): подводим к ним
  useEffect(() => { if (more) moreRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [more]);
  const price = request.more != null;
  // Подпись и цена на кнопке — двумя строками; пробел между ними — для чтения с экрана, раскладку он не трогает
  const label = (text, note) => (note ? <><span>{text}</span> <small className="confirm-note">{note}</small></> : text);
  const ok = (
    <button type="button" className={`confirm-ok${request.danger ? ' danger' : ''}`} onClick={() => reply(true)}>
      {label(request.confirmLabel || t.confirm_ok, request.confirmNote)}
    </button>
  );
  const other = request.otherLabel && !request.otherQuiet && (
    <button type="button" className="confirm-other" onClick={() => reply('other')}>{label(request.otherLabel, request.otherNote)}</button>
  );
  const quiet = request.otherLabel && request.otherQuiet && (
    <button type="button" className="confirm-link" onClick={() => reply('other')}>{request.otherLabel}</button>
  );
  const cancelBtn = !request.single && <button type="button" className="confirm-cancel" onClick={cancel}>{request.cancelLabel || t.cancel}</button>;
  return (
    <div className={`modal-overlay active pop confirm-overlay${closing ? ' closing' : ''}`} onClick={cancel}>
      <div
        ref={ref}
        className={`confirm-box${price ? ' price-box' : ''}${request.text?.length > 110 ? ' long' : ''}`}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby={request.text ? 'confirm-text' : undefined}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        {request.cover && <img className="confirm-cover" src={request.cover} alt="" />}
        <h2 id="confirm-title" className="confirm-title">{request.title}</h2>
        {request.name && <div className="confirm-name">{request.name}</div>}
        {request.text && <p id="confirm-text" className="confirm-text">{request.text}</p>}
        {price ? (
          <>
            <div className="confirm-actions price-actions">{ok}{other}</div>
            <div className="price-foot">
              <button type="button" className="confirm-more" aria-expanded={more} aria-controls="confirm-more" onClick={() => setMore((v) => !v)}>
                {request.moreLabel}
              </button>
              {cancelBtn}
            </div>
            <p ref={moreRef} id="confirm-more" className="confirm-more-text" hidden={!more}>{request.more}</p>
          </>
        ) : (
          <div className={`confirm-actions${other ? ' with-other' : ''}`}>
            {cancelBtn}{ok}{other}
          </div>
        )}
        {quiet}
      </div>
    </div>
  );
};

// Стоит в App один раз и показывает вопросы из confirm.js по одному
const ConfirmHost = ({ t }) => {
  const [request, setRequest] = useState(null);
  useEffect(() => {
    setConfirmHost(setRequest);
    return () => setConfirmHost(null);
  }, []);
  return request ? <ConfirmDialog key={request.id} request={request} t={t} /> : null;
};

export default ConfirmHost;
