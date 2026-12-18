import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLayer } from '../layers';
import { useClosing } from '../useClosing';
import { formatPlaytime } from '../formatUnits';
import { errorText } from '../apiError';

// «Привязать к игре…» у папки сейвов без игры (ревизия, «Папки без игры»). Только владелец: окно ревизии его. Сейвы
// копируются в игру, занятый слот уходит в историю сейвов, сама папка остаётся — убрать её можно потом, когда
// убедились. Выбор не отмечен заранее: подходящие по названию стоят первыми, а остальные игры — по кнопке
const AttachSaves = ({ orphan, games, t, onClose: leave, onDone }) => {
  const ref = useRef(null);
  const [pick, setPick] = useState('');
  const [all, setAll] = useState(!orphan.suggest?.length);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  // Закрывается коротким уходом, а не за кадр (motion.css)
  const [closing, onClose] = useClosing(leave);
  useLayer(ref, () => { if (!busy) onClose(); }, { focus: '.confirm-cancel' });

  const named = (g) => g.displayTitle || g.title || g.id;
  const onDisk = games.filter((g) => !g.shelf);
  const suggested = onDisk.filter((g) => orphan.suggest?.includes(g.id));
  const rest = all ? onDisk.filter((g) => !suggested.includes(g)).sort((a, b) => named(a).localeCompare(named(b))) : [];

  const attach = async () => {
    setBusy(true);
    setFailed('');
    const res = await fetch(`/api/saves/found/${encodeURIComponent(pick)}/take`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'previous', dir: orphan.id }),
    }).catch(() => null);
    setBusy(false);
    if (res?.ok) { onDone(named(games.find((g) => g.id === pick))); return; }
    const body = await res?.json().catch(() => ({}));
    setFailed(errorText(t, res ? { status: res.status, error: body?.error, reason: body?.reason } : {}, { fallback: t.found_failed }));
  };

  const row = (g) => (
    <button key={g.id} type="button" role="radio" aria-checked={pick === g.id} className={`set-choice-btn${pick === g.id ? ' active' : ''}`}
      disabled={busy} onClick={() => setPick(g.id)}>
      <span className="merge-copy-title">{named(g)}</span>
    </button>
  );

  return createPortal(
    <div className={`modal-overlay active pop confirm-overlay${closing ? ' closing' : ''}`} onClick={(e) => { e.stopPropagation(); if (!busy) onClose(); }}>
      <div ref={ref} className="confirm-box merge-box" role="dialog" aria-modal="true" aria-labelledby="attach-title" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <h2 id="attach-title" className="confirm-title">{t.attach_title}</h2>
        <div className="confirm-name">{orphan.id}</div>
        <p className="confirm-text">{t.attach_info(orphan.slots || 0, formatPlaytime((orphan.minutes || 0) * 60, t))}</p>
        <div className="set-choice merge-choice attach-list" role="radiogroup" aria-label={t.attach_title}>
          {suggested.map(row)}
          {rest.map(row)}
        </div>
        {!all && <button type="button" className="found-btn dim" onClick={() => setAll(true)}>{t.attach_all}</button>}
        <p className="confirm-text">{t.attach_note}</p>
        {failed && <p className="confirm-text" role="alert">{failed}</p>}
        <div className="confirm-actions">
          <button type="button" className="confirm-cancel" disabled={busy} onClick={onClose}>{t.cancel}</button>
          <button type="button" className="confirm-ok" disabled={!pick || busy} onClick={attach}>{t.attach_go}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default AttachSaves;
