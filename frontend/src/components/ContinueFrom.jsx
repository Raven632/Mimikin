import { timeAgo } from '../formatAgo';
import { getCoverUrl } from '../coverUrl';
import { saveFacts } from '../saveSlots';
import { latestOf, pickResume } from '../resumePoint';
import { IconPlay } from './icons';
import MetaLine from './MetaLine';
import { tipOf } from '../richTip';
import DoneMark from './DoneMark';
import { markUrl, saveShotUrl } from '../apiUrl';

// Снимок слота: v — время сейва, перезаписали слот — браузер берёт новый снимок, а не прежний из кэша
const shotApi = (id, s) => saveShotUrl(id, s.key, Math.round(s.current.at));

// Строка «Продолжить» под рядом действий окна игры.
//   «Играть» (GameModal) — всегда с титульного экрана. Продолжают здесь: строка — снимок того места, куда попадёшь, «Продолжить: Слот 1,
//   Город» и мелко — когда, сколько наиграно, кто ведёт отряд (у момента и «Где вышли» — сначала, что это). Место — самое свежее: сейв, момент или «Где вышли» (latestOf, как
//   карточка «Продолжить» на главной). Нажал — onContinue: GameModal спрашивает точку заново в миг нажатия.
//   «Другое место…» справа — вкладка «Моменты» с полками (ShotsPanel): сейвы игры, свои моменты, перемотка. Отдельного списка здесь
//   больше нет: быстрый путь — строка, полный выбор — вкладка, и ничего между ними.
// shots — ответ useShots (общий с вкладками): моменты, «Где вышли» и слоты читаются один раз на всё окно.
// Нет ни сейвов, ни моментов — строки нет. busy — игра уже запускается: второе нажатие её второй раз не запускает (как и «Играть»)
const ContinueFrom = ({ game, t, lang, shots, busy = false, launchOf = '', launched = false, onContinue, onOther }) => {
  const { items, slots: got } = shots;
  // Пока ответа нет — у игры с сейвом место под строку занято (невидимой строкой той же высоты): вкладки ниже не прыгают, когда
  // она появится. «Играли, а сейвов нет» (lastPlayed без progress) место не держит: строка там не появится, и резерв 44 px
  // исчезал бы скачком в 52 px, когда сервер ответил
  if (!items) {
    return game.progress ? (
      <div className="continue-line ghost" aria-hidden="true">
        <span className="continue-line-go"><span className="continue-line-shot" /><span className="continue-line-text"><span className="continue-line-what">&nbsp;</span><span className="continue-line-sub">&nbsp;</span></span></span>
      </div>
    ) : null;
  }
  const { slots, marks } = pickResume(got, items);
  const point = latestOf({ slots, marks }, t);
  // Нечего продолжать — строки нет
  if (!point) return null;

  // Строка «Продолжить»: самое свежее место (latestOf) — снимок, что это, и мелко: когда, сколько наиграно, кто ведёт отряд
  // (у момента — где он). Слово впереди всегда короткое — «Продолжить:», а момент это или «Где вышли» — первым в мелкой строке:
  // длинное «Продолжить с места, где вышли:» на телефоне занимало всю строку, и самого места не было видно
  const slot = point.slot ? slots.find((x) => x.key === point.slot) : null;
  const mark = point.mark ? marks.find((x) => x.id === point.mark) : null;
  const shot = slot ? (slot.shot ? shotApi(game.id, slot) : '') : mark?.thumb ? markUrl(game.id, mark.id, 'thumb') : '';
  const cover = shot ? '' : getCoverUrl(game, 180);
  const sub = slot ? [timeAgo(point.at, lang), ...saveFacts(slot.current.summary, t, lang, { place: false }).filter(Boolean).slice(0, 2)]
    : [mark && t.resume_from(point.kind), timeAgo(point.at, lang), mark && mark.map !== point.name ? mark.map : ''];

  return (
    <div className="continue-line">
      <button type="button" className="continue-line-go" onClick={onContinue} disabled={busy} aria-busy={launchOf === 'continue' || undefined}
        {...tipOf(t.continue_label, t.feel.tip.continue_go)}>
        <span className="continue-line-shot">{shot ? <img src={shot} alt="" /> : cover && <img className="cover" src={cover} alt="" />}<DoneMark done={launched === 'continue'}><IconPlay /></DoneMark></span>
        <span className="continue-line-text">
          <span className="continue-line-what"><b>{t.continue_label}{point.name ? ':' : ''}</b>{point.name ? ` ${point.name}` : ''}</span>
          <MetaLine className="continue-line-sub" parts={sub} />
        </span>
      </button>
      <button type="button" className="continue-line-other" onClick={onOther} {...tipOf(t.continue_other, t.feel.tip.continue_other)}>
        <span>{t.continue_other}</span>
      </button>
    </div>
  );
};

export default ContinueFrom;
