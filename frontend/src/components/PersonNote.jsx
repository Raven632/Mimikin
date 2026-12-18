import { useEffect, useRef, useState } from 'react';
import { copyText } from '../copyText';
import { noteAddresses, noteText } from '../personNote';
import QrCode from './QrCode';
import StateView from './StateView';

// Записка для входа: адреса, логин и пара подсказок, которые владелец вставляет в мессенджер. Пароля в тексте нет:
// pass приходит только сразу после «Добавить» (владелец сам его вводил) и живёт лишь здесь, в памяти — отдельной кнопкой
const PersonNote = ({ t, name, shown, fallback, pass, showToast }) => {
  const P = t.set_people;
  // null — адреса ещё читаются: код не должен меняться на глазах, пока владелец на него смотрит
  const [saved, setSaved] = useState(null);
  const [done, setDone] = useState('');
  const timer = useRef(0);

  useEffect(() => {
    let live = true;
    // Не ответил сервер — остаётся адрес страницы: записка всё равно годится
    fetch('/api/users/addresses').then((r) => (r.ok ? r.json() : null), () => null)
      .then((d) => { if (live) setSaved(Array.isArray(d?.addresses) ? d.addresses : []); });
    return () => { live = false; clearTimeout(timer.current); };
  }, []);

  if (!saved) return <StateView kind="loading" />;
  const addresses = noteAddresses(`${window.location.origin}/`, saved);
  const text = noteText(t, { name, shown, fallback, addresses });

  const copy = async (what, value) => {
    if (!(await copyText(value))) { showToast(P.note_copy_failed, 'error'); return; }
    setDone(what);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setDone(''), 2000);
  };

  return (
    <div className={`person-note${addresses.length ? '' : ' solo'}`} data-section="note-body">
      {addresses.length > 0
        ? (
          <div className="phone-link-side">
            <QrCode text={addresses[0].url} label={t.phone_code_label} />
            <p className="phone-link-address">{addresses[0].url}</p>
          </div>
        )
        : <p className="set-hint">{P.note_no_address}</p>}
      <div>
        <p className="person-note-text" data-note-text>{text}</p>
        <div className="person-note-actions">
          <button type="button" className="meta-status-btn" onClick={() => copy('note', text)}>{done === 'note' ? P.note_copied : P.note_copy}</button>
          {pass && <button type="button" className="meta-status-btn" onClick={() => copy('pass', pass)}>{done === 'pass' ? P.note_pass_copied : P.note_copy_pass}</button>}
        </div>
      </div>
    </div>
  );
};

export default PersonNote;
