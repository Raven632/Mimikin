import { useEffect, useState } from 'react';
import { cssMs } from '../motion';

// Раскрытие блока на месте: высота и проявление (правила .reveal в controls.css). Тело монтируется при первом открытии и
// остаётся в разметке — закрытое спрятано (display: none) и сверх того inert, поэтому ни Tab, ни чтение экрана его не
// видят. Блок внутри (со своими отступами и классами) — ребёнок; обёртка сама отступов не имеет, чтобы закрытый блок не
// оставлял следа. Когда раскрылся до конца, обрезка внутри снимается (.settled): иначе она резала бы выпадающие списки
const settleMs = () => cssMs('--t-reveal') + 40;

// eager — тело стоит в разметке и до первого открытия (там состояние, которое не должно появляться только после нажатия)
export default function Reveal({ open, className, eager, children }) {
  const [seen, setSeen] = useState(!!open || !!eager);
  const [settled, setSettled] = useState(false);
  const [was, setWas] = useState(!!open);
  if (open && !seen) setSeen(true);
  // Открылся или закрылся — обрезка снова нужна (на ходе); снимется, когда ход кончится
  if (!!open !== was) { setWas(!!open); setSettled(false); }
  useEffect(() => {
    if (!open) return undefined;
    const timer = setTimeout(() => setSettled(true), settleMs());
    return () => clearTimeout(timer);
  }, [open]);
  return (
    <div className={['reveal', open && 'open', open && settled && 'settled', className].filter(Boolean).join(' ')} inert={open ? undefined : true}>
      <div className="reveal-in">{seen && children}</div>
    </div>
  );
}
