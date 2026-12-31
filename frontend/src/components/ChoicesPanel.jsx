import { useState } from 'react';
import { IconCheck, IconPlay, IconTogether } from './icons';
import StateView from './StateView';
import { runsVary } from '../pathRuns';
import { pickedBy, useFriendPicks, whoLabel } from '../friendsHere';

// Вкладка «Выборы» в окне игры: карта выборов деревом. Золотой ствол — время, место — ромб, вопрос — точка (закрашена, когда
// пробованы все ответы), от вопроса ветви к ответам: сплошная линия и галочка — выбирали, пунктир — ещё нет. Данные — GET
// /api/journal/<игра>/choices (api/src/utils/journal.js): игра сама шлёт каждый вопрос со всеми вариантами, поэтому
// непробованные видны сразу. «Играть отсюда» — открыть игру на развилке, копии точки перед этим выбором
// (api/src/utils/marks.js); у вопросов, где точка стёрта, кнопка неактивна. Вопросы игр, сыгранных до карты (partial), — с одним
// известным ответом; остальные узнаем при следующей встрече
// Прохождений может быть несколько: прогресс общий, а у ответа сервер даёт runs (в каких прохождениях выбирали; 0 — «Раньше») и
// now (выбран в нынешнем). Номера у ответа видны, только если среди всех вопросов их больше одного; «сейчас» золотом — если у вопроса
// пробовано больше одного ответа
// Имена друзей у ответа — те, кто показывает свой прогресс и выбирал его; сервер сопоставляет по тексту, а при смене языка по номеру
// (api/src/services/friendsProgress.js) и присылает только вопросы, которые встречал сам человек. Без числа и без их слов
const hasFresh = (q) => !q.partial && q.options.some((o) => !o.picked);
const isDone = (q) => !q.partial && q.options.length > 0 && q.options.every((o) => o.picked);

// Подряд идущие вопросы с одним местом — под одним ромбом
function byPlace(list) {
  const groups = [];
  for (const q of list) {
    const last = groups[groups.length - 1];
    if (last && last.map === (q.map || '')) last.items.push(q);
    else groups.push({ map: q.map || '', items: [q] });
  }
  return groups;
}

const ChoicesPanel = ({ t, items, failed, onPlay, gameId, shared }) => {
  const [fresh, setFresh] = useState(false);
  // Хуки — до ранних выходов; читаем один раз на открытие вкладки, нет согласия или сбой — имён просто нет
  const picks = useFriendPicks(gameId, !!shared && !!gameId);
  if (items === null && !failed) return <StateView kind="loading" title={t.shots_loading} />;
  if (items === null) return <p className="shots-wait" role="alert">{t.choices_failed}</p>;
  if (!items.length) {
    return (
      <StateView kind="empty" title={t.choices_empty} hint={t.choices_empty_hint} />
    );
  }

  // Ответы старых игр (partial) в счёт не идут: «пробовано 3 из 3» там неправда, остальных ответов мы не знаем
  const known = items.filter((q) => !q.partial);
  const all = known.reduce((n, q) => n + q.options.length, 0);
  const tried = known.reduce((n, q) => n + q.options.filter((o) => o.picked).length, 0);
  const shown = fresh ? items.filter(hasFresh) : items;
  const showNums = runsVary(items.flatMap((q) => q.options.flatMap((o) => o.runs || [])), (n) => n);

  return (
    <div className="path br-wrap">
      <div className="br-top">
        <div className="br-prog">
          <p>{t.choices_progress(tried, all)}</p>
          <div className="path-room-bar" role="progressbar" aria-valuemin={0} aria-valuemax={all} aria-valuenow={tried}>
            <i style={{ width: `${all ? (tried / all) * 100 : 0}%` }} />
          </div>
        </div>
        <label className="set-toggle br-only">
          <span className="set-label">{t.choices_only}</span>
          <input type="checkbox" role="switch" checked={fresh} onChange={(e) => setFresh(e.target.checked)} />
        </label>
      </div>
      {!shown.length ? <p className="br-none">{t.choices_none_fresh}</p> : (
        <ul className="br">
          {byPlace(shown).map((g, gi) => (
            <li key={`${gi}-${g.map}`} className="br-group">
              {g.map && <h4 className="br-place">{g.map}</h4>}
              <ul className="br-qs">
                {g.items.map((q) => <Question key={q.key || `l:${q.label}`} q={q} t={t} onPlay={onPlay} showNums={showNums} picks={picks} />)}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

// «сейчас» у ответа нынешнего прохождения, у остальных — «в прохождении 1», «раньше»
function runsText(o, showNow, showNums, t) {
  if (showNow && o.now) return t.choices_now;
  return showNums && o.runs?.length ? t.choices_runs(o.runs) : '';
}

function Question({ q, t, onPlay, showNums, picks }) {
  const can = !!q.point;
  const showNow = q.options.filter((o) => o.picked).length > 1 && q.options.some((o) => o.now);
  // Развилка из другого прохождения: кнопка откроет его, а не нынешнее
  const fromRun = Number.isInteger(q.pointRun) ? q.pointRun : null;
  return (
    <li className={`br-q${isDone(q) ? ' done' : ''}${showNow ? ' has-now' : ''}`}>
      <div className="br-qc">
        <div className="br-qt">{t.quote(q.label || '…')}</div>
        {q.asked > 0 && <div className="br-qm">{t.choices_asked(q.asked)}</div>}
        {onPlay && (
          <button type="button" className="path-play br-play" disabled={!can} onClick={() => onPlay({ mark: q.point })}>
            <IconPlay />{t.choices_try}
          </button>
        )}
        {onPlay && can && <p className="br-note">{fromRun !== null ? t.choices_from_run(fromRun) : t.choices_before}</p>}
        {onPlay && !can && <p className="br-note">{t.choices_no_point}</p>}
        {q.partial && <p className="br-note">{t.choices_partial}</p>}
      </div>
      <ul className="br-ans">
        {q.options.map((o, j) => {
          const who = q.partial ? [] : pickedBy(picks, q.key, j);
          return (
          <li key={o.text} className={`br-a ${o.picked ? 'tried' : q.partial ? 'plain' : 'fresh'}${showNow && o.now ? ' now' : ''}${who.length ? ' has-who' : ''}`} title={o.picked ? t.choices_picked : t.choices_fresh}>
            <span className="br-ln" />
            {o.picked > 0 && <IconCheck />}
            {o.text}
            {o.picked > 1 && <i>×{o.picked}</i>}
            {runsText(o, showNow, showNums, t) && <span className="br-runs">{runsText(o, showNow, showNums, t)}</span>}
            {who.length > 0 && <span className="br-who" data-choice-who aria-label={t.friends.picked_by(whoLabel(who).all)}><IconTogether />{whoLabel(who).text}</span>}
          </li>
          );
        })}
        {q.partial && <li className="br-a unknown"><span className="br-ln" /><em>?</em>{t.choices_unknown}</li>}
      </ul>
    </li>
  );
}

export default ChoicesPanel;
