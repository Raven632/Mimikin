import { useEffect, useRef, useState } from 'react';
import { IconLock } from './icons';
import { markPinForgotten, markPinSignedOut, unlock, verifyPin } from '../privacy';

// Экран замка (privacy.js): стоит ВМЕСТО библиотеки — пока заперто, её в странице нет вовсе, а игра в рамке скрыта и на паузе
// (GameFrame). Ни названия библиотеки, ни имени человека здесь нет: экран видит тот, от кого запирали.
// Неверный PIN — сервер говорит, сколько попыток осталось; после десятой вход закрыт и нужен пароль.
// «Забыли PIN» — выйти и войти паролем: отметка (markPinForgotten) дойдёт до формы входа, и сервер сотрёт PIN
const PIN_OK = /^\d{4,8}$/;

const LockScreen = ({ t, onMe }) => {
  const P = t.priv;
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // 'pin' — ввод, 'forgot' — что будет, если выйти
  const [step, setStep] = useState('pin');
  const [shake, setShake] = useState(0);
  const inputRef = useRef(null);
  useEffect(() => { if (step === 'pin') inputRef.current?.focus(); }, [step]);
  // Страница под экраном не прокручивается
  useEffect(() => {
    const was = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = was; };
  }, []);

  // Замок здесь не снимаем: его снимает вход паролем (LoginModal), а без входа страница и так покажет форму входа.
  // Иначе выход, что не дошёл до сервера, оставлял бы живой вход без замка
  const toLogin = () => window.location.reload();
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!PIN_OK.test(pin)) { setError(P.pin_form); return; }
    setBusy(true);
    setError('');
    const res = await verifyPin(pin);
    setBusy(false);
    // PIN стёрт входом с паролем на другом устройстве: сверять не с чем, замка у человека больше нет
    if (res.ok || res.reason === 'pin-none') { if (!res.ok) onMe?.(); unlock(); return; }
    setPin('');
    if (res.reason === 'pin-wrong') { setError(P.pin_wrong(res.left)); setShake((n) => n + 1); inputRef.current?.focus(); }
    // Вход закрыт (десятый неверный PIN или кончился сам): дальше — страница входа, она и скажет почему
    else if (res.reason === 'pin-signed-out' || res.reason === 'signed-out') { markPinSignedOut(res.reason === 'pin-signed-out'); toLogin(); }
    else setError(res.reason === 'too-many' ? P.too_many : t.srv_lost);
  };
  const forget = async () => {
    setBusy(true);
    setError('');
    // Дальше — только если сервер вход закрыл (или его уже нет, 401). Нет сети, сервер перезапускается (502 от прокси) —
    // вход жив, и после перезагрузки библиотека была бы открыта: остаёмся на замке и говорим, что связи нет
    let out = false;
    try {
      const res = await fetch('/api/logout', { method: 'POST' });
      out = res.ok || res.status === 401;
    } catch { /* нет связи */ }
    if (!out) { setBusy(false); setError(t.srv_lost); return; }
    markPinForgotten(true);
    toLogin();
  };

  return (
    // Escape здесь ничего не закрывает — и до страницы под экраном (layers.js) не доходит
    <div className="lock-screen" role="dialog" aria-modal="true" aria-labelledby="lock-title" onKeyDown={(e) => { if (e.key === 'Escape') e.preventDefault(); }}>
      <div className="lock-box">
        <span className="lock-mark" aria-hidden="true"><IconLock /></span>
        {step === 'pin' && (
          <form className="lock-form" onSubmit={submit} noValidate>
            <h1 id="lock-title" className="lock-title">{P.ls_title}</h1>
            {/* key — неверный PIN: поле вздрагивает заново при каждом отказе */}
            <input
              key={shake} ref={inputRef} className={`lock-pin${shake ? ' shake' : ''}`} type="password" inputMode="numeric" pattern="[0-9]*" maxLength={8}
              autoComplete="off" aria-label={P.ls_pin} aria-invalid={!!error} value={pin} disabled={busy}
              onChange={(e) => { setPin(e.target.value.replace(/\D/g, '').slice(0, 8)); setError(''); }}
            />
            <div className="lock-error" role="alert" aria-live="assertive">{error}</div>
            <button type="submit" className="save-btn lock-open" disabled={busy || !pin} aria-busy={busy || undefined}>{P.ls_open}</button>
            <button type="button" className="lock-link" onClick={() => { setError(''); setStep('forgot'); }}>{P.ls_forgot}</button>
          </form>
        )}
        {step === 'forgot' && (
          <div className="lock-form">
            <h1 id="lock-title" className="lock-title">{P.ls_forgot}</h1>
            <p className="lock-text">{P.ls_forgot_text}</p>
            <div className="lock-error" role="alert" aria-live="assertive">{error}</div>
            <button type="button" className="save-btn lock-open" disabled={busy} aria-busy={busy || undefined} onClick={forget}>{P.ls_forgot_go}</button>
            <button type="button" className="lock-link" disabled={busy} onClick={() => { setError(''); setStep('pin'); }}>{P.ls_back}</button>
          </div>
        )}
      </div>
    </div>
  );
};

export default LockScreen;
