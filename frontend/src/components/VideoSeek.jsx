import { useEffect, useRef, useState } from 'react';
import { clock } from '../videoControl';

// Своя полоса перемотки вместо системных <video controls> и <input type=range>: у них серая панель Chromium и белый
// ползунок. Дорожка 3 точки с прямыми концами, пройденное — золотом, бегунок — самоцвет, как отметки состояний
// в Настройках (.svc-gem). Это slider без <input>: тянется мышью и пальцем (pointer events), с клавиатуры — ←/→ на
// step секунд, Home/End, пробел отдаёт onToggle (пауза). onSeek получает секунды. Необязательные: valueText — что читает
// экранный диктор (иначе время), onCommit — полосу отпустили или перешли с клавиатуры (плеер сцены переходит на строку
// только тогда, а пока тянут — лишь показывает её), marks — засечки в тех же единицах, что value (плеер сцены — выборы), cue — одна
// засечка крупнее (плеер сцены — реплика, с которой видна первая CG), blur — отпустили
// мышью или пальцем — фокус с полосы снимается (просмотр галереи: иначе ←/→ после перетаскивания двигали бы полосу, а не листали)
export const SeekLine = ({ value, max, onSeek, onToggle, onCommit, label, valueText, step = 5, className = '', marks = null, cue = null, blur = false }) => {
  const box = useRef(null);
  const drag = useRef(false);
  const last = useRef(0);
  const frac = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const at = (e) => {
    const r = box.current.getBoundingClientRect();
    last.current = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * max;
    return last.current;
  };
  // Касание на iOS кончается и pointercancel — это тоже «отпустили»
  const release = () => { if (!drag.current) return; drag.current = false; onCommit?.(last.current); if (blur) box.current?.blur(); };
  return (
    <span
      ref={box} className={`seek-line ${className}`} role="slider" tabIndex={0} aria-label={label}
      aria-valuemin={0} aria-valuemax={Math.round(max)} aria-valuenow={Math.round(value)} aria-valuetext={valueText ?? `${clock(value)} / ${clock(max)}`}
      onPointerDown={(e) => { if (!(max > 0)) return; drag.current = true; e.currentTarget.setPointerCapture(e.pointerId); onSeek(at(e)); }}
      onPointerMove={(e) => { if (drag.current) onSeek(at(e)); }}
      onPointerUp={release}
      onPointerCancel={release}
      onKeyDown={(e) => {
        const to = e.key === 'ArrowRight' ? value + step : e.key === 'ArrowLeft' ? value - step : e.key === 'Home' ? 0 : e.key === 'End' ? max : null;
        if (to !== null) { e.preventDefault(); const v = Math.min(max, Math.max(0, to)); onSeek(v); onCommit?.(v); }
        else if (e.key === ' ' && onToggle) { e.preventDefault(); onToggle(); }
      }}
    >
      <span className="seek-fill" style={{ width: `${frac * 100}%` }} />
      {max > 0 && marks?.map((m) => <span key={m} className="seek-mark" style={{ left: `${(m / max) * 100}%` }} aria-hidden="true" />)}
      {max > 0 && cue !== null && <span className="seek-mark seek-cue" style={{ left: `${(cue / max) * 100}%` }} aria-hidden="true" />}
      <span className="seek-gem" style={{ left: `${frac * 100}%` }} aria-hidden="true" />
    </span>
  );
};

// Та же строка у анимации из кадров: по краям номер кадра и сколько их, полоса — по кадрам. Пока полосу тянут, анимация
// стоит (onSeek — номер кадра), отпустили — onCommit, плеер идёт дальше с этого кадра
export const FrameSeek = ({ index, count, onSeek, onCommit, onToggle, label }) => {
  const to = (v) => Math.min(count - 1, Math.max(0, Math.round(v)));
  return (
    <div className="vseek" onClick={(e) => e.stopPropagation()}>
      <span className="seek-time cur">{index + 1}</span>
      <SeekLine value={index} max={count - 1} step={1} onSeek={(v) => onSeek(to(v))} onCommit={() => onCommit()} onToggle={onToggle} label={label} valueText={`${index + 1} / ${count}`} blur />
      <span className="seek-time">{count}</span>
    </div>
  );
};

// Строка перемотки под роликом: время по краям, полоса между ними. Лежит над короткой панелью просмотра; на светлом
// ролике у неё полупрозрачная тёмная подложка, на телефоне — чёрное поле под кадром
export const VideoSeek = ({ el, onSeek, onToggle, label }) => {
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(NaN);
  useEffect(() => {
    if (!el) return undefined;
    const sync = () => { setTime(el.currentTime); setDuration(el.duration); };
    const on = ['timeupdate', 'durationchange', 'loadedmetadata', 'seeked'];
    on.forEach((n) => el.addEventListener(n, sync));
    sync();
    return () => on.forEach((n) => el.removeEventListener(n, sync));
  }, [el]);
  const max = Number.isFinite(duration) ? duration : 0;
  const seek = (v) => { onSeek(v); setTime(v); };
  return (
    <div className="vseek" onClick={(e) => e.stopPropagation()}>
      <span className="seek-time cur">{clock(time)}</span>
      <SeekLine value={Math.min(time, max)} max={max} onSeek={seek} onToggle={onToggle} label={label} blur />
      <span className="seek-time">{clock(duration)}</span>
    </div>
  );
};
