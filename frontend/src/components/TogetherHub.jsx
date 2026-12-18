import { useRef } from 'react';
import { useLayer } from '../layers';
import { useClosing } from '../useClosing';
import { panelKind, useSheetSwipe } from '../sheet';
import { ghostsOn } from '../ghosts';
import HereList from './HereList';
import SheetHandle from './SheetHandle';
import { JoinForm } from './TogetherInvite';
import { IconClose, IconPhone } from './icons';

// «Вместе» (меню человека → «Вместе»): всё, что про других людей и свои устройства, в одном окне. Раньше это были «Сейчас здесь» над
// пунктами меню, «Присоединиться по коду» и «Открыть на телефоне» отдельными пунктами, а настройки — в двух разделах. Здесь:
// - «Сейчас здесь» и «Позвать» — только когда в библиотеке есть другие люди (me.shared);
// - вход по коду — у каждого: им же подключают своё второе устройство;
// - «Открыть на телефоне» — у владельца и только с мышью: код сканируют с экрана компьютера, а адрес сервера — его дело;
// - «Что видят другие» ведёт в «Настройки → Для других»: имя, призраки, обмен прогрессом, блокировки.
// В окне игры своей кнопки нет: «Ещё → Вместе…» (GameModal) зовёт в эту игру, а одиночке лишняя кнопка мешала бы.
// На телефоне окно — лист снизу (тот же вид и жест, что у «Позвать», invites.css)
const leaveKind = () => (panelKind() === 'sheet' ? 'sheet' : 'win');

const TogetherHub = ({ t, shared, owner, here, out, onInvite, onOpenGame, onJoin, onPhone, onOthers, onClose }) => {
  const T = t.together;
  const H = t.here;
  const ref = useRef(null);
  const [closing, close] = useClosing(onClose, leaveKind);
  useSheetSwipe(ref, close);
  // Фокус на само окно, не в поле кода: на телефоне поле сразу подняло бы клавиатуру поверх списка людей
  useLayer(ref, close, { focus: 'self' });
  return (
    <div className={`modal-overlay active pop inv-overlay${closing ? ' closing' : ''}`} onClick={close}>
      <div ref={ref} className="stats-content inv-sheet tg-hub" role="dialog" aria-modal="true" aria-labelledby="tg-hub-title" tabIndex={-1} data-together-hub onClick={(e) => e.stopPropagation()}>
        <SheetHandle />
        <div className="modal-actions-top"><button type="button" className="modal-close" aria-label={t.close} data-tip={t.close} onClick={close}><IconClose /></button></div>
        <h2 id="tg-hub-title" className="stats-title">{T.hub}</h2>
        {shared && (
          <section className="tg-hub-sec" data-hub="here" aria-labelledby="tg-hub-here">
            <h3 id="tg-hub-here" className="tg-sub">{H.title}</h3>
            {here.length > 0
              ? <HereList here={here} out={out} t={t} onInvite={onInvite} onOpenGame={onOpenGame} />
              // Пусто, потому что не видно вас самих (призраки выключены здесь или «Меня видно другим» выключено): список тогда
              // не приходит вовсе (hereNow.js), и «никого нет» было бы неправдой
              : <p className="tg-hint" data-hub="here-empty">{ghostsOn() ? H.none : H.unseen}</p>}
          </section>
        )}
        <section className="tg-hub-sec" data-hub="join" aria-labelledby="tg-hub-join">
          <h3 id="tg-hub-join" className="tg-sub">{T.join_code}</h3>
          <JoinForm t={t} onJoin={onJoin} />
        </section>
        {owner && (
          <div className="tg-hub-line tg-hub-phone" data-hub="phone">
            <span className="tg-sub">{t.phone_title}</span>
            <button type="button" className="meta-status-btn" onClick={onPhone}><IconPhone />{T.show_code}</button>
          </div>
        )}
        {shared && <button type="button" className="others-link tg-hub-others" data-hub="others" onClick={onOthers}>{T.others_link}</button>}
      </div>
    </div>
  );
};

export default TogetherHub;
