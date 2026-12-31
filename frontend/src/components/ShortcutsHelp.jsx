import { useRef } from 'react';
import { useLayer } from '../layers';
import { useClosing } from '../useClosing';
import { IconClose } from './icons';

// Окно «Клавиши» — по «?», как на GitHub и в Gmail. Только то, что уже работает в библиотеке. Кроме клавиш — колесо, правая
// кнопка и касание двумя пальцами: у них подпись словами (NAMES)
const NAMES = { Space: 'key_space_name', Wheel: 'key_wheel_name', RightClick: 'key_rclick_name', TwoFingers: 'key_two_fingers_name' };
// По месту действия (t.keys_groups): одни и те же стрелки в библиотеке, в картинках и в списках делают разное
const GROUPS = {
  all: [
    [['Esc'], 'key_escape'],
    [['H'], 'key_hide'],
    [['Tab'], 'key_tab'],
    [['↑', '↓', 'Enter'], 'key_lists'],
    [['?'], 'key_help'],
  ],
  library: [
    [['/'], 'key_search'],
    [['←', '→', '↑', '↓'], 'key_cards'],
    [['Shift', 'Enter'], 'key_card_play'],
  ],
  pictures: [
    [['←', '→'], 'key_arrows'],
    [['↑', '↓'], 'key_albums'],
    [['+', '−'], 'key_zoom'],
    [['F'], 'key_fullscreen'],
    [['P'], 'key_fav'],
    [['Space'], 'key_space'],
    [['Enter'], 'key_view_scene'],
  ],
  scene: [
    [['Wheel'], 'key_scene_wheel'],
    [['RightClick'], 'key_scene_rclick'],
    [['1–9'], 'key_scene_choice'],
  ],
  phone: [
    [['TwoFingers'], 'key_hide_touch'],
  ],
};

const ShortcutsHelp = ({ t, onClose }) => {
  const ref = useRef(null);
  const [closing, close] = useClosing(onClose);
  useLayer(ref, close);
  return (
    <div className={`modal-overlay active pop${closing ? ' closing' : ''}`} onClick={close}>
      <div ref={ref} className="stats-content keys-content" role="dialog" aria-modal="true" aria-labelledby="keys-title" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <div className="modal-actions-top"><button type="button" className="modal-close" aria-label={t.close} data-tip={t.close} onClick={close}><IconClose /></button></div>
        <h2 id="keys-title" className="stats-title">{t.keys_title}</h2>
        {Object.entries(GROUPS).map(([group, rows]) => (
          <section key={group} aria-labelledby={`keys-${group}`}>
            <h3 id={`keys-${group}`} className="sub-head">{t.keys_groups[group]}</h3>
            <dl className="keys-list">
              {rows.map(([keys, label]) => (
                <div key={label} className="keys-row">
                  <dt>{keys.map((k) => <kbd key={k}>{NAMES[k] ? t[NAMES[k]] : k}</kbd>)}</dt>
                  <dd>{t[label]}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </div>
  );
};

export default ShortcutsHelp;
