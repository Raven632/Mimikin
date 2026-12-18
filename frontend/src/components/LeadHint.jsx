import { HelpMark } from './Help';
import { useHelp } from '../useHelp';
import { useNarrow } from '../useNarrow';
import { firstSentence } from '../richTip';
import Reveal from './Reveal';

// Вступление раздела «Настроек». На телефоне длинное вступление выталкивало сами настройки на второй экран: там остаётся
// первое предложение, остальное — за «?», как у заголовков с пояснением (Help.jsx). На компьютере текст целиком
export default function LeadHint({ t, text, className = 'set-hint' }) {
  const help = useHelp();
  const narrow = useNarrow();
  const full = String(text).trim();
  const first = firstSentence(full);
  const rest = narrow ? full.slice(first.length).trim() : '';
  if (!rest) return <p className={className}>{full}</p>;
  return (
    <>
      <p className={className}>{first}<HelpMark help={help} t={t} /></p>
      <Reveal open={help.open}><p className={className} id={help.id}>{rest}</p></Reveal>
    </>
  );
}
