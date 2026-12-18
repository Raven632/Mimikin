import { useRef } from 'react';
import { useLayer } from '../layers';
import { useClosing } from '../useClosing';
import { IconClose } from './icons';

// Окно «Клавиши» — по «?», как на GitHub и в Gmail. Только то, что уже работает в библиотеке. Кроме клавиш — колесо, правая
// кнопка и касание двумя пальцами: у них подпись словами (NAMES)
const NAMES = { Space: 'key_space_name', Wheel: 'key_wheel_name', RightClick: 'key_rclick_name', TwoFingers: 'key_two_fingers_name' };
const ROWS = [
  [['/'], 'key_search'],
  [['Esc'], 'key_escape'],
  [['←', '→'], 'key_arrows'],
  [['↑', '↓'], 'key_albums'],
  [['+', '−'], 'key_zoom'],
  [['Space'], 'key_space'],
  [['P'], 'key_fav'],
  [['Wheel'], 'key_scene_wheel'],
  [['RightClick'], 'key_scene_rclick'],
  [['1–9'], 'key_scene_choice'],
  [['F'], 'key_fullscreen'],
  [['Enter'], 'key_view_scene'],
  [['↑', '↓', 'Enter'], 'key_lists'],
  [['←', '→', '↑', '↓'], 'key_cards'],
  [['Shift', 'Enter'], 'key_card_play'],
  [['Tab'], 'key_tab'],
  [['H'], 'key_hide'],
  [['TwoFingers'], 'key_hide_touch'],
  [['?'], 'key_help'],
];

const ShortcutsHelp = ({ t, onClose }) => {
  const ref = useRef(null);
  const [closing, close] = useClosing(onClose);
  useLayer(ref, close);
  return (
    <div className={`modal-overlay active pop${closing ? ' closing' : ''}`} onClick={close}>
      <div ref={ref} className="stats-content keys-content" role="dialog" aria-modal="true" aria-labelledby="keys-title" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <div className="modal-actions-top"><button type="button" className="modal-close" aria-label={t.close} data-tip={t.close} onClick={close}><IconClose /></button></div>
        <h2 id="keys-title" className="stats-title">{t.keys_title}</h2>
        <dl className="keys-list">
          {ROWS.map(([keys, label]) => (
            <div key={label} className="keys-row">
              <dt>{keys.map((k) => <kbd key={k}>{NAMES[k] ? t[NAMES[k]] : k}</kbd>)}</dt>
              <dd>{t[label]}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
};

export default ShortcutsHelp;
