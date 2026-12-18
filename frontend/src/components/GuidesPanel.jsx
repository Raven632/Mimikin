import { guideUrl } from '../gameLinks';
import AskGame from './AskGame';

// «Подсказки»: «Спросить игру» и поиск прохождения в интернете.
// onPerson(ключ) — имя в ответе «Спросить игру» открывает вкладку «Кто есть кто» на этом человеке (GameModal).
// «Без спойлеров» — один на игру, в ряду вкладок окна (GameModal).
// tools — раздел «Описания» (AiTools): платные кнопки нейросети, что пишут карточку игры, — в конце вкладки
export default function GuidesPanel({ game, t, lang, onPerson = null, tools = null }) {
  return (
    <div className="guides">
      <AskGame game={game} t={t} lang={lang} onPerson={onPerson} />
      <a className="guides-search" href={guideUrl(game)} target="_blank" rel="noopener noreferrer">{t.guide_search}</a>
      {tools}
    </div>
  );
}
