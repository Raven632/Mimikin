import { useEffect, useRef, useState } from 'react';
import { IconChevronRight } from './icons';
import PeopleFace from './PeopleFace';

// «Связи» во вкладке «Кто есть кто»: кто с кем бывает вместе — по общим сценам (вес вдвое) и разговорам в одном событии
// (сервер: services/people.js). В центре — тот, у кого связей больше всех (обычно героиня), остальные — по кругу, самые близкие к
// нему — сверху. Чем толще и ярче линия, тем больше общего. Нажатие (или наведение, фокус) на человеке — его линии ярче и под схемой с
// кем он и сколько; выбор держится, пока не выбрали другого. Под схемой — строки со «›»: он сам и те, с кем он связан; строка ведёт к человеку во вкладке «Люди» (onPick). У лица на
// схеме второго смысла нет: «первое нажатие — в центр, второе — выбрать» запутало бы. Кого человек не встретил (при «Без спойлеров»),
// сюда не приходит вовсе — PeoplePanel отбирает заранее. На телефоне в кольце 6 ближайших: 12 там не помещаются без наложений
const NODES_MAX = 12;
const NODES_PHONE = 7;
// Подписи пар без наведения — только у самых крепких: иначе подписи ложатся друг на друга
const LABELS_SHOWN = 3;
// Наведение выбирает лицо не сразу: по дороге к строкам под схемой мышь проходит над другими лицами (сверху вниз — через центр), и
// выбор не должен меняться от пролёта
const HOVER_MS = 200;

const PeopleLinks = ({ game, people, links, t, noSpoil, phone = false, onPick = null }) => {
  const P = t.people;
  // Выбранный держится, пока не выбрали другого: нажатием, фокусом или наведением (задержавшись на лице). Уход мыши его не снимает —
  // иначе строки под схемой пропадали бы, пока мышь идёт к ним, а на телефоне касание строки снимало бы фокус с лица раньше нажатия
  const [pinned, setPinned] = useState(null);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const hoverOn = (k) => { clearTimeout(timer.current); timer.current = setTimeout(() => setPinned(k), HOVER_MS); };
  const hoverOff = () => clearTimeout(timer.current);
  const pin = (k) => { clearTimeout(timer.current); setPinned(k); };
  const byId = new Map(people.map((p) => [p.id, p]));
  // Выбранный ушёл из схемы (включили «Без спойлеров») — как будто никого не выбрали
  const focus = pinned && byId.has(pinned) ? pinned : null;
  const shown = links.filter((l) => byId.has(l.a) && byId.has(l.b));
  const weight = new Map();
  for (const l of shown) for (const k of [l.a, l.b]) weight.set(k, (weight.get(k) || 0) + l.w);
  const order = [...weight].sort((a, b) => b[1] - a[1]).slice(0, phone ? NODES_PHONE : NODES_MAX).map(([k]) => k);
  if (!order.length) return null;
  const [center, ...ring] = order;
  const toCenter = (k) => shown.find((l) => (l.a === center && l.b === k) || (l.b === center && l.a === k))?.w || 0;
  ring.sort((a, b) => toCenter(b) - toCenter(a));
  const at = new Map([[center, { x: 50, y: 50 }]]);
  ring.forEach((k, i) => {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / ring.length;
    at.set(k, { x: 50 + 38 * Math.cos(angle), y: 50 + 38 * Math.sin(angle) });
  });
  const lines = shown.filter((l) => at.has(l.a) && at.has(l.b));
  const top = Math.max(...lines.map((l) => l.w), 1);
  const labelled = new Set(lines.filter((l) => l.label).sort((a, b) => b.w - a.w).slice(0, LABELS_SHOWN));
  const mine = focus ? lines.filter((l) => l.a === focus || l.b === focus).sort((a, b) => b.w - a.w) : [];
  return (
    <div className="whois-links-wrap">
      <div className="whois-links">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {lines.map((l) => {
            const a = at.get(l.a);
            const b = at.get(l.b);
            const k = l.w / top;
            const lit = !focus || l.a === focus || l.b === focus;
            return <line key={`${l.a}|${l.b}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={lit ? 'lit' : 'dim'}
              style={{ strokeWidth: 1 + k * 4, opacity: lit ? 0.3 + k * 0.6 : 0.08 }} vectorEffect="non-scaling-stroke" />;
          })}
        </svg>
        {lines.filter((l) => l.label && (focus ? l.a === focus || l.b === focus : labelled.has(l))).map((l) => {
          const a = at.get(l.a);
          const b = at.get(l.b);
          return <span key={`${l.a}|${l.b}`} className="whois-link-label" style={{ left: `${(a.x + b.x) / 2}%`, top: `${(a.y + b.y) / 2}%` }}>{l.label}</span>;
        })}
        {order.map((k) => {
          const p = byId.get(k);
          const { x, y } = at.get(k);
          return (
            <button key={k} type="button" className={`whois-node${k === center ? ' center' : ''}${focus === k ? ' on' : ''}`} style={{ left: `${x}%`, top: `${y}%` }}
              onMouseEnter={() => hoverOn(k)} onMouseLeave={hoverOff} onFocus={() => pin(k)} onClick={() => pin(k)} aria-label={p.name} aria-pressed={focus === k}>
              <PeopleFace game={game} person={p} noSpoil={noSpoil} size={k === center ? 'md' : 'sm'} />
              <span className="whois-node-name">{p.name}</span>
            </button>
          );
        })}
      </div>
      <div className="whois-links-note" aria-live="polite">
        {focus ? (
          <ul>
            {/* Он сам — первой строкой той же формы: одно действие «к человеку» — одна форма */}
            {onPick && <li className="self"><button type="button" className="whois-link-row" onClick={() => onPick(focus)}><b>{byId.get(focus).name}</b><IconChevronRight /></button></li>}
            {mine.map((l) => {
              const other = byId.get(l.a === focus ? l.b : l.a);
              const text = <><b>{other.name}</b>{l.label && <span className="whois-role">{l.label}</span>}<span>{P.link_counts(l.scenes, l.events)}</span></>;
              return <li key={other.id}>{onPick ? <button type="button" className="whois-link-row" onClick={() => onPick(other.id)}>{text}<IconChevronRight /></button> : text}</li>;
            })}
          </ul>
        ) : <p>{P.links_hint}</p>}
      </div>
    </div>
  );
};

export default PeopleLinks;
