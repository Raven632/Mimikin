import { useState } from 'react';
import Toggle from './SetToggle';
import { setHideOnLeave } from '../coversHidden';
import { DISGUISE_ICONS, DISGUISE_MODES, IDLE_CHOICES, PRESETS, markPinSignedOut, removePin, savePin, setPrivacy, tabTitle, usePrivacy } from '../privacy';

// «Замок и маскировка» в «Настройках → Приватность» (privacy.js) — у каждого человека, не только у владельца.
// Включено ли — выбор этого устройства; сам PIN один у человека на всех устройствах и живёт на сервере.
// Сменить и убрать PIN можно только с прежним; забытый стирается входом с паролем (экран замка, «Забыли PIN?»)
const PIN_OK = /^\d{4,8}$/;
const digits = (v) => v.replace(/\D/g, '').slice(0, 8);

const PinField = ({ label, hint, value, onChange, invalid, autoFocus }) => (
  <label className="auth-field">
    <span className="auth-label">{label}</span>
    <input type="password" inputMode="numeric" pattern="[0-9]*" maxLength={8} autoComplete="off" autoFocus={autoFocus}
      value={value} onChange={(e) => onChange(digits(e.target.value))} aria-invalid={invalid} />
    {hint && <span className="auth-hint">{hint}</span>}
  </label>
);

// form: 'set' — первый PIN (включают замок), 'change', 'remove'
const PinForm = ({ t, form, onDone, onCancel }) => {
  const P = t.priv;
  const [current, setCurrent] = useState('');
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (form !== 'remove') {
      if (!PIN_OK.test(pin)) { setError(P.pin_form); return; }
      if (pin !== again) { setError(P.pin_mismatch); return; }
    }
    setBusy(true);
    setError('');
    const res = form === 'remove' ? await removePin(current) : await savePin(pin, form === 'change' ? current : undefined);
    setBusy(false);
    if (res.ok) { onDone(form); return; }
    // Десятый неверный PIN закрывает вход и здесь: дальше — страница входа
    if (res.reason === 'pin-signed-out' || res.reason === 'signed-out') { markPinSignedOut(res.reason === 'pin-signed-out'); window.location.reload(); return; }
    setCurrent('');
    setError(res.reason === 'pin-wrong' ? P.pin_wrong(res.left) : res.reason === 'pin-form' ? P.pin_form : res.reason === 'too-many' ? P.too_many : t.srv_lost);
  };
  return (
    <form className="set-form priv-pin" onSubmit={submit} noValidate data-pin-form={form}>
      {form !== 'set' && <PinField label={P.pin_current} value={current} onChange={setCurrent} invalid={!!error} autoFocus />}
      {form !== 'remove' && (
        <>
          <PinField label={P.pin_new} hint={P.pin_form} value={pin} onChange={setPin} invalid={!!error} autoFocus={form === 'set'} />
          <PinField label={P.pin_again} value={again} onChange={setAgain} invalid={!!error} />
        </>
      )}
      <div className="auth-error" role="alert" aria-live="assertive">{error}</div>
      <div className="set-row">
        <button type="submit" className="save-btn set-submit" disabled={busy} aria-busy={busy || undefined}>{form === 'remove' ? P.pin_remove : P.pin_save}</button>
        <button type="button" className="meta-status-btn" disabled={busy} onClick={onCancel}>{t.cancel}</button>
      </div>
      {form !== 'set' && <p className="set-hint">{P.forgot_note}</p>}
    </form>
  );
};

const PrivacySettings = ({ t, me, onMe, showToast }) => {
  const P = t.priv;
  const s = usePrivacy();
  const [form, setForm] = useState(null);
  const hasPin = !!me?.pin;
  const lockOn = s.lock && hasPin;

  const toggleLock = (on) => {
    if (!on) { setForm(null); setPrivacy({ lock: false }); return; }
    if (hasPin) setPrivacy({ lock: true });
    else setForm('set');
  };
  const done = async (what) => {
    setForm(null);
    await onMe?.();
    if (what === 'remove') setPrivacy({ lock: false });
    else if (what === 'set') setPrivacy({ lock: true });
    showToast?.(what === 'remove' ? P.pin_removed : what === 'change' ? P.pin_changed : P.pin_saved, 'success');
  };

  return (
    <section className="set-section" data-section="privacy">
      {/* Название раздела — над окном (SettingsModal), «только на этом устройстве» — меткой у него: сразу к делу */}
      <Toggle checked={lockOn || form === 'set'} onChange={toggleLock} label={P.lock} hint={P.lock_hint} />
      {form === 'set' && <PinForm t={t} form="set" onDone={done} onCancel={() => setForm(null)} />}
      {lockOn && (
        <div className="priv-sub">
          <div className="priv-line">
            <span className="set-label" id="priv-idle">{P.idle}</span>
            <div className="set-choice" role="radiogroup" aria-labelledby="priv-idle">
              {IDLE_CHOICES.map((n) => (
                <button key={n} type="button" role="radio" aria-checked={s.idle === n} className={`set-choice-btn${s.idle === n ? ' active' : ''}`} onClick={() => setPrivacy({ idle: n })}>{P.idle_n(n)}</button>
              ))}
            </div>
          </div>
          {form && form !== 'set'
            ? <PinForm key={form} t={t} form={form} onDone={done} onCancel={() => setForm(null)} />
            : (
              <div className="set-row">
                <button type="button" className="meta-status-btn" onClick={() => setForm('change')}>{P.pin_change}</button>
                <button type="button" className="meta-status-btn" onClick={() => setForm('remove')}>{P.pin_remove}</button>
              </div>
            )}
        </div>
      )}

      <div className="priv-line">
        <span className="set-toggle-text">
          <span className="set-label" id="priv-disguise">{P.disguise}</span>
          <span className="set-hint">{P.disguise_hint}</span>
        </span>
        <div className="set-choice rows" role="radiogroup" aria-labelledby="priv-disguise">
          {DISGUISE_MODES.map((m) => (
            <button key={m} type="button" role="radio" aria-checked={s.disguise === m} className={`set-choice-btn${s.disguise === m ? ' active' : ''}`} onClick={() => setPrivacy({ disguise: m })}>{P.mode[m]}</button>
          ))}
        </div>
        {s.disguise !== 'off' && (
          <div className="priv-as">
            <div className="priv-presets" role="radiogroup" aria-label={P.as_label}>
              {PRESETS.map((p) => (
                <button key={p} type="button" role="radio" aria-checked={s.as === p} className={`priv-preset${s.as === p ? ' active' : ''}`} onClick={() => setPrivacy({ as: p })}>
                  <img src={DISGUISE_ICONS[p]} alt="" width="20" height="20" />{P.as[p]}
                </button>
              ))}
            </div>
            {/* Как это будет на панели вкладок: значок и подпись — те же, что получит вкладка */}
            <div className="priv-tab" aria-hidden="true">
              <img src={DISGUISE_ICONS[s.as]} alt="" width="16" height="16" />
              <span>{tabTitle(t, { ...s, disguise: 'always' }, false)}</span>
              <b>×</b>
            </div>
          </div>
        )}
      </div>

      {/* «Прятать, когда ухожу со страницы» — один переключатель вместо двух почти одинаковых: пишет оба выбора. Окно потеряло
          фокус — размытие до нажатия (privacy.js, blurAway); вкладку свернули — скрыто, как от H, и игра открывается скрытой
          (coversHidden.js, App.jsx). Включён хоть один из прежних — включены оба (s.blurAway читает и ключ hideOnLeave) */}
      <Toggle checked={s.blurAway} onChange={(v) => { setHideOnLeave(v); setPrivacy({ blurAway: v }); }} label={P.away} hint={P.away_hint} t={t} />
    </section>
  );
};

export default PrivacySettings;
