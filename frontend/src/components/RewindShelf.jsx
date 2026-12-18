import { useEffect, useState } from 'react';
import { timeAgo } from '../formatAgo';
import { runRows, whyOf, whyTitle } from '../momentShelves';
import { IconBack, IconBattle, IconChevronLeft, IconChoice, IconClock, IconExit, IconLock, IconPin, IconPlay, IconScene, IconStarSolid, IconWand } from './icons';
import { markUrl } from '../apiUrl';

const WHY_ICON = { scene: IconScene, battle: IconBattle, choice: IconChoice, map: IconPin, timer: IconClock, back: IconBack, exit: IconExit, pin: IconLock, cheat: IconWand };

// Телефон показывает три кадра в ряд, компьютер — пять: больше в ряд не поместилось бы целиком
const useNarrow = () => {
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 640px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)');
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
};

// Полка «Перемотка» во вкладке «Моменты»: точки, которые игра ставит сама, рядами по прохождениям. Время — в одну сторону,
// как на плёнке в игре: старое слева, справа конец ряда («вышли», а нет «Где вышли» — «сейчас»). Ряд показывает последние
// кадры, «раньше N» раскрывает остальные. Нажатый кадр открывается строкой под рядом: что это, «Играть отсюда» и «Оставить»
// (у закреплённой точки вместо «Оставить» — пометка). Нажатие на уже выбранный кадр открывает его крупно (onOpen)
// sel — id выбранной точки; onSelect, onPlay, onKeep, onOpen — от ShotsPanel (onPlay нет — игру с этого окна не запускают)
const RewindShelf = ({ game, t, lang, rewind, sel, busy, onSelect, onPlay, onKeep, onOpen }) => {
  const narrow = useNarrow();
  const per = narrow ? 2 : 5;
  const [open, setOpen] = useState(() => new Set());
  const rows = runRows(rewind);
  if (!rows.length) return <p className="continue-from-empty">{t.shots_rewind_empty}</p>;
  const toggle = (run) => setOpen((s) => { const n = new Set(s); if (n.has(run)) n.delete(run); else n.add(run); return n; });
  return (
    <div className="shots-rewind-shelf">
      {rows.map((r) => {
        const expanded = open.has(r.run);
        const hidden = expanded ? 0 : Math.max(0, r.points.length - per);
        const shown = hidden ? r.points.slice(r.points.length - per) : r.points;
        const picked = r.points.find((m) => m.id === sel);
        const Why = picked && WHY_ICON[whyOf(picked)];
        return (
          <section key={r.run} className="shots-run" aria-label={r.current ? t.shots_run_now : r.run ? t.path_run(r.run) : t.path_run_old}>
            <div className="shots-day-head"><h4>{r.current ? t.shots_run_now : r.run ? t.path_run(r.run) : t.path_run_old}</h4><span>{r.points.length}</span></div>
            <div className="shots-tl">
              {r.points.length > per && (
                <button type="button" className="shots-tl-more" aria-expanded={expanded} onClick={() => toggle(r.run)}>
                  <IconChevronLeft />{expanded ? t.shots_tl_less : <>{t.shots_tl_earlier}<b>{hidden}</b></>}
                </button>
              )}
              <div className="shots-tl-tiles" style={{ '--n': per }}>
                {shown.map((m) => {
                  const Icon = WHY_ICON[whyOf(m)];
                  return (
                    <button key={m.id} type="button" className={`shots-rw${m.id === sel ? ' on' : ''}`} aria-pressed={m.id === sel}
                      onClick={() => (m.id === sel ? onOpen(m.id) : onSelect(m.id))} data-tip={whyTitle(m, t)}>
                      <span className="shots-rw-pic">{m.thumb ? <img src={markUrl(game.id, m.id, 'thumb')} alt="" loading="lazy" /> : <span className="shots-ph" />}</span>
                      <span className="shots-rw-cap">
                        <span className="shots-rw-why"><Icon /></span>
                        <span className="shots-rw-txt"><span className="shots-rw-name">{m.label || m.map || t.shots_why_short[whyOf(m)]}</span><small>{timeAgo(m.at, lang)}</small></span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {/* Черта конца ряда: «вышли» — ряд кончается «Где вышли»; «сейчас» — у нынешнего прохождения без неё; у прошлого без выхода черты нет */}
              {(r.ended || r.current) && <div className={`shots-tl-end${r.ended ? ' ended' : ''}`}><span>{r.ended ? t.shots_ended : t.shots_now}</span><i /></div>}
            </div>
            {picked && (
              <div className="shots-detail">
                <span className="shots-detail-text">
                  <b><Why />{whyTitle(picked, t)}</b>
                  <small>{[picked.map && picked.map !== picked.label ? picked.map : '', timeAgo(picked.at, lang)].filter(Boolean).join(', ')}</small>
                </span>
                {picked.save && onPlay && <button type="button" className="save-btn" disabled={!!busy} onClick={() => onPlay({ mark: picked.id })}><IconPlay />{t.shots_play}</button>}
                {picked.pin
                  ? <span className="meta-status-btn subtle shots-pin-note"><IconLock />{t.shots_pin_note}</span>
                  : <button type="button" className="meta-status-btn" disabled={!!busy} onClick={() => onKeep(picked)} data-tip={t.shots_keep_hint}><IconStarSolid />{t.shots_keep}</button>}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
};

export default RewindShelf;
