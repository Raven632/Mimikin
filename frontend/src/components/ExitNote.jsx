import { useEffect, useRef, useState } from 'react';
import Toggle from './SetToggle';

// «Заметка на следующий раз» (GameFrame): уходят из игры после долгой игры — над игрой, которая уже отправила сейвы, одно
// необязательное поле. В нём — заметка к игре, свежая с сервера (её же правят в окне игры и в «Подсказках» самой игры): человек
// дописывает и сохраняет, и её покажет «Ранее в игре», если не играть три дня. Escape, «Назад», «Выйти без заметки» или касание мимо — уйти,
// ничего не меняя; «Больше не спрашивать» — на этом устройстве (вернуть — в «Настройках»). Один раз на выход: рамка закрывается в
// любом случае. Написанное молча не теряется: поле изменили — касание мимо только убирает клавиатуру, а Escape и «Назад» сохраняют
// заметку и уходят. Без сохранения — только «Выйти без заметки». leaveRef — «Назад» из рамки (GameFrame) зовёт то же, что Escape
const NOTES_MAX = 5000;

const ExitNote = ({ game, t, lang, onDone, leaveRef, hidden = false }) => {
  const N = t.exit_note;
  const [text, setText] = useState(null);
  const [never, setNever] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const was = useRef('');
  const area = useRef(null);
  const busyRef = useRef(false);
  const doneRef = useRef(onDone);
  useEffect(() => { doneRef.current = onDone; });
  // Библиотеку заперли (PIN, автоблокировка): заметку прячем, а не убираем — набранное остаётся до разблокировки
  const hiddenRef = useRef(hidden);
  useEffect(() => { hiddenRef.current = hidden; }, [hidden]);
  useEffect(() => {
    let alive = true;
    fetch(`/api/recap/${encodeURIComponent(game.id)}?lang=${encodeURIComponent(lang || '')}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((d) => {
        if (!alive) return;
        // Прежнюю заметку прочитать не вышло — не спрашиваем вовсе: сохранение затёрло бы её одной новой строкой
        if (typeof d?.note !== 'string') { doneRef.current({ never: false }); return; }
        was.current = d.note;
        setText(d.note);
      });
    return () => { alive = false; };
  }, [game.id, lang]);
  const ready = text !== null;
  useEffect(() => { if (ready) area.current?.focus(); }, [ready]);
  const save = async () => {
    if (busyRef.current) return;
    const next = (text || '').slice(0, NOTES_MAX);
    if (next === was.current) return onDone({ never });
    busyRef.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const r = await fetch(`/api/games/${encodeURIComponent(game.id)}/meta`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ notes: next }) });
      if (!r.ok) throw new Error(String(r.status));
      onDone({ never, notes: next });
    } catch {
      busyRef.current = false;
      setBusy(false);
      setFailed(true);
    }
  };
  const changed = () => text !== null && text !== was.current;
  // Уйти: поле не трогали — без заметки, изменили — сохранив её
  const leave = () => (changed() ? save() : onDone({ never }));
  const leaveNow = useRef(leave);
  useEffect(() => {
    leaveNow.current = leave;
    if (leaveRef) leaveRef.current = leave;
  });
  useEffect(() => () => { if (leaveRef) leaveRef.current = null; }, [leaveRef]);
  // Escape — уйти; ловим раньше всех: слои под рамкой его не получат. Escape посреди набора иероглифов — набору
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.isComposing || hiddenRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      leaveNow.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  return (
    <div className="game-recap exit-note" style={hidden ? { display: 'none' } : undefined} inert={hidden ? true : undefined} onClick={() => { if (!changed()) onDone({ never }); }}>
      <div className="game-recap-box" role="dialog" aria-modal="true" aria-labelledby="exit-note-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="exit-note-title" className="game-recap-title">{N.title}</h2>
        <p className="exit-note-hint">{N.hint}</p>
        <textarea
          ref={area} className="exit-note-text" rows={4} maxLength={NOTES_MAX} value={text ?? ''} disabled={!ready || busy}
          placeholder={N.placeholder} aria-label={N.title}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } }}
        />
        {failed && <p className="exit-note-error" role="alert">{N.failed}</p>}
        <div className="exit-note-row">
          <button type="button" className="save-btn game-recap-go" disabled={!ready || busy} onClick={save}>{N.save}</button>
          <button type="button" className="exit-note-skip" disabled={busy} onClick={() => onDone({ never })}>{N.skip}</button>
        </div>
        <Toggle checked={never} onChange={setNever} label={N.never} />
      </div>
    </div>
  );
};

export default ExitNote;
