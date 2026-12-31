import RetryImg from './RetryImg';
import { IconFork } from './icons';
import { shownParts } from '../lineSearch';
import { galleryUrl } from '../apiUrl';

// Найденная реплика (полка «В репликах» и окно «Поиск по репликам»): кадр, который на экране к этой реплике, затемнён, а
// поверх — сама реплика, как у плитки диалога в «Сценах» (SceneList). Найденные слова — золотом с тонким подчёркиванием.
// label — подпись сверху (игра или сцена), tip — полное название сцены. Выбор — значок, как бейдж в «Сценах»
const LineTile = ({ scene, line, label, tip, t, onOpen }) => {
  const file = line.pic || scene.cover;
  const empty = <span className="gallery-tile-empty" aria-hidden="true" />;
  return (
    <button type="button" className="gallery-tile line-tile" data-tip={tip || undefined} onClick={onOpen}>
      {file ? <RetryImg src={galleryUrl(scene.game, 'thumb', file)} alt="" loading="lazy" fallback={empty} /> : empty}
      <span className="tile-quote">
        <span>
          {line.who && <span className="line-who">{line.who} </span>}
          {shownParts(line, t.scene).map((p, i) => (p.hit ? <mark key={i} className="line-hit">{p.text}</mark> : p.text))}
        </span>
      </span>
      {label && <span className="gallery-name">{label}</span>}
      {line.choice && (
        <span className="tile-badges">
          <span className="gallery-badge choice" aria-label={t.lines_choice} data-tip={t.lines_choice}><IconFork /></span>
        </span>
      )}
    </button>
  );
};

export default LineTile;
