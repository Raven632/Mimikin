import { getCoverUrl, getMediaUrl } from '../coverUrl';
import { formatPlaytime } from '../formatUnits';
import { timeAgo } from '../formatAgo';
import { flightFrom } from '../windowFly';
import { IconPlay } from './icons';
import CoverEmpty from './CoverEmpty';
import Veiled from './Veiled';
import { Shelf } from './Shelves';

// Откуда лететь окну и «Играть»: картинка этой строки (windowFly.js)
const thumbFrom = (row) => flightFrom(row.querySelector('img'));

// Список строк рядом со сценой подбора (PickScene) — «Ещё на выбор».
// Как плитка полки: строка открывает окно игры, золотая отметка — сразу в игру. Обложки нет — первый скриншот, как на сцене
const RecentPlayed = ({ games, t, lang, onOpen, onPlay, onShowAll, title, note, allLabel }) => (
  <section className="home-recent" aria-label={title}>
    <div className="home-recent-in">
      <h2 className="shelf-title">{title}</h2>
      <div className="recent-rows">
        {games.map((game) => {
          const name = game.displayTitle || game.title;
          const thumb = getCoverUrl(game) || getMediaUrl(game.screens?.[0], 360);
          return (
            <div key={game.id} data-id={game.id} className="recent-row" role="button" tabIndex={0} onClick={(e) => onOpen(game, thumbFrom(e.currentTarget))}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(game, thumbFrom(e.currentTarget)); } }}>
              <Veiled as="span" className="recent-thumb" game={game} t={t}>{thumb ? <img src={thumb} alt="" loading="lazy" /> : <CoverEmpty className="shelf-empty" size={16} />}</Veiled>
              <span className="recent-text">
                <span className="recent-name" data-tip={name} data-tip-clipped="">{name}</span>
                <span className="recent-note">{note ? note(game) : formatPlaytime(game.playtime, t) || timeAgo(game.lastPlayed, lang)}</span>
              </span>
              <button type="button" className="recent-play" tabIndex={-1} aria-hidden="true" data-tip={t.play}
                onClick={(e) => { e.stopPropagation(); onPlay(game, thumbFrom(e.currentTarget.closest('.recent-row'))); }}>
                <IconPlay />
              </button>
            </div>
          );
        })}
      </div>
      <button type="button" className="recent-all" onClick={onShowAll}>{allLabel}</button>
    </div>
  </section>
);

// «Недавно играли» на Главной — ряд обложек под сценой, той же карточкой, что «Что дальше» (Shelf). Колонка строк рядом со
// сценой отнимала у неё ширину, а на телефоне лента плашек обрезалась на полуслове. Под обложкой — сколько наиграно, а не
// наигравшим — когда запускали; mark — тихая отметка вместо этого (новый пост кружка)
export const RecentShelf = ({ games, t, lang, onOpen, onPlay, onShowAll, mark }) => (
  <div className="shelves recent-shelf">
    <Shelf title={t.tab_played} items={games} t={t} onOpen={onOpen} onPlay={onPlay} onShowAll={onShowAll}
      note={(game) => {
        const news = mark?.(game);
        return news ? <span className="recent-new">{news}</span> : formatPlaytime(game.playtime, t) || timeAgo(game.lastPlayed, lang);
      }} />
  </div>
);

export default RecentPlayed;
