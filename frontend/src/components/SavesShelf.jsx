import { timeAgo } from '../formatAgo';
import { saveParts, slotName } from '../saveSlots';
import { runsVary } from '../pathRuns';
import { IconClock, IconHistory, IconPerson, IconPlay, IconScene } from './icons';
import CoverEmpty from './CoverEmpty';
import { saveShotUrl } from '../apiUrl';

// Снимок слота: v — время сейва, перезаписали слот — браузер берёт новый снимок, а не прежний из кэша
const shotApi = (id, s) => saveShotUrl(id, s.key, Math.round(s.current.at));

// Полка «Сейвы игры» во вкладке «Моменты»: слоты, которые сохранила сама игра (её меню, автосохранение) — самое надёжное место,
// откуда играть. Строка: снимок экрана, где был и когда сохранился. Нажал строку — игра открывается сразу там (onPlay({ slot })).
// Прежние версии слотов — «История сейвов» внизу (onHistory)
const SavesShelf = ({ game, t, lang, slots, onPlay, onHistory }) => {
  // «Прохождение N» у сейва — только когда в списке их несколько разных
  const runs = runsVary(slots, (s) => s.current.summary?.run);
  return (
    <div className="saves-shelf">
      <p className="shots-note">{t.saves_note}</p>
      {slots.length === 0 && <p className="continue-from-empty">{t.saves_none_short}</p>}
      {/* Строка сейва: место — главной строкой (в две строки, если длинное, без многоточия); справа штамп — какой слот и когда;
          ниже — факты, каждый со своим значком: время в игре, герой с уровнем, найденные сцены. Деньги в строку не идут —
          они в «Истории сейвов». Места в сейве нет — главной строкой имя слота */}
      {slots.map((s) => {
        const p = saveParts(s.current.summary, t) || {};
        const name = slotName(s.key, t);
        const facts = [
          runs && Number.isInteger(s.current.summary?.run) && <span key="run" className="save-row-fact save-row-run">{t.saves_run(s.current.summary.run)}</span>,
          p.play && <span key="play" className="save-row-fact"><IconClock />{p.play}</span>,
          (p.hero || p.level > 0) && <span key="hero" className="save-row-fact"><IconPerson />{p.hero}{p.hero && p.level > 0 && ' '}{p.level > 0 && <span className="save-row-level">{t.saves_level(p.level)}</span>}</span>,
          p.scenes > 0 && <span key="scenes" className="save-row-fact"><IconScene />{t.saves_scene_count(p.scenes)}</span>,
        ].filter(Boolean);
        return (
          <button key={s.key} type="button" className="save-row" onClick={() => onPlay({ slot: s.key })} data-tip={t.shots_play}>
            {s.shot ? <img className="save-row-shot" src={shotApi(game.id, s)} alt="" loading="lazy" /> : <CoverEmpty className="save-row-shot" size={16} />}
            <span className="save-row-place">{p.place || name}</span>
            <span className="save-row-stamp">
              {p.place && <><span className="save-row-slot">{name}</span>, </>}
              <span className="save-row-ago">{timeAgo(s.current.at, lang)}</span>
            </span>
            {/* Пробелы между фактами — для чтения вслух и копирования; раскладку держит gap */}
            {facts.length > 0 && <span className="save-row-facts">{facts.flatMap((f, i) => (i ? [' ', f] : [f]))}</span>}
            <span className="save-row-go" aria-hidden="true"><IconPlay /></span>
          </button>
        );
      })}
      <button type="button" className="continue-from-all" onClick={onHistory}><IconHistory /> {t.saves_history}</button>
    </div>
  );
};

export default SavesShelf;
