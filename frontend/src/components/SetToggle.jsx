import { HelpMark } from './Help';
import { useHelp } from '../useHelp';
import { useNarrow } from '../useNarrow';
import { firstSentence } from '../richTip';

// Строка «переключатель + подпись + пояснение» — как в настройках телефона.
// busy — сервер ещё сохраняет: переключатель тускнеет, нажатие его не двигает (раньше ручка дёргалась туда и обратно),
// фокус остаётся на месте. На экране по-прежнему то, что ответил сервер
// Длинное пояснение на телефоне — первая фраза и «?», как во вступлениях (LeadHint); на компьютере текст целиком.
// Открытое «?» разворачивает тот же текст на месте: пояснение стоит в одной строке сетки, второй рядом не нужно.
// Сворачивают только те, кому передали t: у предупреждений («только на этом диске», замок) пояснение должно быть на виду целиком.
// Кнопка внутри label не переключает выключатель: нажатие на интерактивный элемент метка не пересылает
// disabled — недоступно, пока выключено другое (например, «Показывать, во что играю» при «Меня видно другим» выключенном): тускнеет вся строка (подпись и пояснение тоже, как .film-row.none) и не нажимается
const Toggle = ({ checked, onChange, label, hint, busy = false, disabled = false, t = null }) => {
  const help = useHelp();
  const narrow = useNarrow();
  const first = t && narrow && typeof hint === 'string' ? firstSentence(hint) : '';
  const fold = first && first !== hint.trim();
  return (
    <label className={`set-toggle${busy ? ' busy' : ''}${disabled ? ' off' : ''}`}>
      <span className="set-toggle-text">
        <span className="set-label">{label}</span>
        {hint && <span className="set-hint" id={fold && help.open ? help.id : undefined}>{fold && !help.open ? first : hint}{fold && <HelpMark help={help} t={t} />}</span>}
      </span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled || undefined} aria-busy={busy || undefined}
        onClick={busy ? (e) => e.preventDefault() : undefined} onChange={(e) => { if (!busy) onChange(e.target.checked); }} />
    </label>
  );
};

export default Toggle;
