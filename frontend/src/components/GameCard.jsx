import { shownStatus } from '../gameStatus';
import { formatPlaytime, fmtSize, fmtVersion } from '../formatUnits';

import { fitWide, getCoverUrl } from '../coverUrl';
import { bannerOn, fitBanner } from '../bannerFit';
import { languageKey, languageShort, languageLine } from '../formatLanguage';
import { flashStars } from '../pulse';
import { IconClock, IconHourglass, IconStarSolid, IconPlay, IconShelf, IconCheck, IconEyeOff, StarRow } from './icons';
import { flightFrom } from '../windowFly';
import { previewEnter, previewLeave } from '../coverPreview';
import { COVER_DRAG, coverDrag } from '../coverDrag';
import CoverEmpty from './CoverEmpty';
import CoverPreview from './CoverPreview';
import { hiddenTagOf, useHidden, veilOf } from '../hiddenTags';
import { usePlaying } from '../ghosts';
import PlayingNow from './PlayingNow';
import GameScore from './GameScore';

// Откуда лететь окну и «Играть»: обложка этой карточки (windowFly.js)
const coverFrom = (card) => flightFrom(card.querySelector('.card-cover img'));

// usualLang — язык большинства игр библиотеки. На их карточках плашки нет: «АНГЛИЙСКИЙ» на каждой
// карточке был шумом. Плашка — только у тех, что на другом языке, и коротко: «JP», «CN»
// look — вид вкладки «Библиотека» (LibraryLook.jsx): карточка одна, «Крупно» и «Список» только добавляют к ней сведения
// picking — режим выбора (librarySelect.js): нажатие отмечает игру, а не открывает её; picked — отмечена ли эта
// part — её место в серии (gameSeries.js): { at, of }
// why — почему игра подошла под запрос «Своими словами» (libraryWords.js): строка нейросети
// big — карточка крупная (libraryLook.js): копии в 360 точек ей мало
const GameCard = ({ game, onClick, onRate, onPlay, t, lang, usualLang, frames, look, big, picking, picked, onPick, part, why, cols }) => {
  // Тег из списка «Не показывать» (hiddenTags.js), из-за которого игра скрыта: при «размывать» обложка закрыта до «Показать»;
  // при «убирать» карточка здесь только потому, что игру нашли названием целиком, — и говорит почему
  const hid = useHidden();
  const hiddenBy = hiddenTagOf(game.tags, hid);
  const veil = veilOf(hid, hiddenBy, `game:${game.id}`, t);
  const badge = shownStatus(game);
  const playing = usePlaying(game.id);
  // «Описание» на широком окне растягивает обложку в баннер: копия в 360 точек стала бы мылом — берём картинку как есть (width 0)
  const banner = look === 'feat' && bannerOn();
  const coverUrl = getCoverUrl(game, banner ? 0 : big ? 720 : undefined);
  const name = game.displayTitle || game.title;
  // Пустая строка означает «меньше минуты» — тогда не рисуем даже значок
  const played = formatPlaytime(game.playtime, t);
  const langKey = languageKey(game);
  const language = langKey && langKey !== usualLang ? languageShort(game) : null;
  // «На полке»: файлов нет — обложка приглушена, «Играть» при наведении нет, вернуть — из окна игры
  const shelf = !!game.shelf;
  // Предпросмотр на обложке (coverPreview.js). В «Списке» обложка 76 точек — кадр не разглядеть; при выборе и «на полке» его нет
  const pvKey = `lib:${game.id}`;
  const canPreview = !!look && look !== 'list' && !picking && !shelf && !veil;

  const title = <h3 className="card-title" data-tip={game.latinTitle ? `${name} — ${game.latinTitle}` : name} data-tip-clipped={game.latinTitle ? undefined : ''}>{name}</h3>;

  return (
    <div
      className={`game-card${shelf ? ' shelved' : ''}${picked ? ' picked' : ''}`}
      data-game={game.id}
      // Открывают окно или запускают игру — сначала возвращаем обложку: окно летит от неё (coverFrom)
      onClickCapture={() => previewLeave(pvKey)}
      onClick={(e) => (picking ? onPick(game, e.shiftKey) : onClick(coverFrom(e.currentTarget)))}
      onPointerEnter={canPreview ? (e) => previewEnter(e, pvKey, game) : undefined}
      onPointerLeave={() => previewLeave(pvKey)}
      // Обложку можно уронить на мимика в шапке — он её глотает, и игра запускается. Игре на полке запускать нечего
      onDragStart={(e) => {
        if (!onPlay || shelf || picking) return;
        e.dataTransfer.setData(COVER_DRAG, game.id);
        e.dataTransfer.effectAllowed = 'copyMove';
        coverDrag.game = game;
        coverDrag.from = coverFrom(e.currentTarget);
      }}
      onDragEnd={() => { coverDrag.game = null; coverDrag.from = null; }}
      role="button"
      aria-pressed={picking ? !!picked : undefined}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        if (picking) { if (!e.repeat) onPick(game, e.shiftKey); return; }
        // Shift+Enter — сразу «Играть», как кнопка при наведении: у игры на полке её нет. Удержанная клавиша второй раз не запускает
        if (e.key === 'Enter' && e.shiftKey) { if (onPlay && !shelf && !e.repeat) onPlay(game, coverFrom(e.currentTarget)); return; }
        onClick(coverFrom(e.currentTarget));
      }}
    >
      {/* Ни корзины, ни звезды «Избранного» здесь больше нет: удаление — в окне игры,
          а избранным никто не пользовался */}

      {/* В «Списке» отметка — своя узкая колонка слева, а не на миниатюре впритык к краю */}
      {picking && look === 'list' && <span className="card-check" aria-hidden="true">{picked && <IconCheck />}</span>}
      <div className="card-cover" {...veil}>
        {picking && look !== 'list' && <span className="card-check" aria-hidden="true">{picked && <IconCheck />}</span>}
        {!picking && (
          <div className="card-rating">
            {[1, 2, 3, 4, 5].map(star => (
              <span 
                key={star} 
                className={`star ${star <= (game.rating || 0) ? 'active' : ''}`}
                onClick={(e) => { e.stopPropagation(); flashStars(e.currentTarget.parentElement, '.star', game.rating || 0, star); onRate(game.id, game.rating === star ? 0 : star); }}
              >
                <IconStarSolid />
              </span>
            ))}
          </div>
        )}

        {coverUrl ? (
          <img
            src={coverUrl} alt={name} loading="lazy"
            // Подгрузилась при прокрутке — проявляется, а не вспыхивает целиком (.loaded, index.css)
            // Мерим при любом виде: картинка загрузится один раз, а вид потом сменят. Где показывать целиком, решает CSS
            onLoad={(e) => { e.currentTarget.classList.add('loaded'); fitWide(e, 1); if (look === 'feat') fitBanner(e); }}
            onError={(e) => e.currentTarget.classList.add('loaded')}
          />
        ) : (
          <CoverEmpty className="cover-placeholder" name={game.id} size={48} />
        )}
        <CoverPreview id={pvKey} game={game} off={!canPreview} />
        {/* ▶ при наведении — как в Steam и GOG: запуск в один клик, без окна игры, с титула, как «Играть» в окне игры.
            Для мыши: с клавиатуры и на телефоне игру запускают из её окна (кнопка в кнопке — недопустима) */}
        {onPlay && !shelf && !picking && (
          <button type="button" className="card-play" tabIndex={-1} aria-hidden="true"
            data-tip={t.play} data-tip-key="Shift Enter" onClick={(e) => { e.stopPropagation(); onPlay(game, coverFrom(e.currentTarget.closest('.game-card'))); }}>
            <IconPlay />
          </button>
        )}
        {/* Выбран тег картинок: сколько таких кадров в игре */}
        {frames > 0 && <span className="card-frames">{t.lib_pic_frames(frames)}</span>}
        {/* На обложке оценки нет: пять звёзд при наведении (быстрая оценка из сетки) и одна звезда под названием */}
        {/* Язык по тексту самой игры; при наведении — все языки, как в окне игры */}
        {language && <span className="card-lang" data-tip={languageLine(game, t, lang)}>{language}</span>}
      </div>

      {/* Раньше здесь стояли «ТОМ 01» — номер по дате добавления, который менялся
          с каждой новой игрой, — и «Подробнее →», хотя открывает игру вся карточка.
          Теперь под названием то, что полезно видеть в сетке: версия, статус, время */}
      <div className="card-info">
        {/* Две обёртки нужны только «Сетке»: название и сведения встают в строки, общие со всем рядом (library.css, subgrid).
            В остальных видах их как будто нет (display: contents) */}
        <div className="card-name">
          {look === 'list'
            ? <div className="card-titlecell">{title}<PlayingNow n={playing} t={t} /></div>
            : title}
          {/* Название только японское — известное латиницей тихой второй строкой (сервер: utils/title.js, latinTitleOf). В списке —
              только подсказкой: там у строки свои столбцы */}
          {game.latinTitle && look !== 'list' && <p className="card-title-latin" lang="en">{game.latinTitle}</p>}
        </div>
        <div className="card-facts">
          <div className="card-meta">
            {/* Кто-то сейчас играет: первым в строке. В «Списке» на широком окне строки сведений нет — там то же стоит у названия */}
            <PlayingNow n={playing} t={t} />
            {shelf && <span className="card-shelf"><IconShelf /> {t.shelf_label}</span>}
            {game.version && <span className="card-version">{fmtVersion(game.version)}</span>}
            {/* Значок — вписанный статус или «Играю», найденный сам. «Не начата» не показываем:
                висел бы на половине карточек */}
            {badge && <span className={`status-badge ${badge}`}>{t[`status_${badge}`]}</span>}
            {played && <span className="card-playtime"><IconClock /> {played}</span>}
            <GameScore game={game} t={t} />
            {!game.scraped && <span className="card-pending" data-tip={t.meta_line_new}><IconHourglass /></span>}
          </div>
          {part && look && look !== 'wall' && <span className="card-part">{t.series_part(part.at, part.of)}</span>}
          {why && <p className="card-why">{why}</p>}
          {hiddenBy && hid.mode === 'hide' && <p className="card-why card-hidden"><IconEyeOff /> {t.hidden_game_note(hiddenBy)}</p>}
        </div>
        {look === 'feat' && game.description && <p className="card-desc">{game.description}</p>}
        {look === 'feat' && onPlay && !shelf && !picking && (
          <button type="button" className="btn2 card-feat-play" tabIndex={-1} aria-hidden="true"
            onClick={(e) => { e.stopPropagation(); onPlay(game, coverFrom(e.currentTarget.closest('.game-card'))); }}><IconPlay />{t.play}</button>
        )}
        {look === 'list' && (
          // Столбцы, где на этой странице есть данные (libraryLook.js, listCols); пустая ячейка среди заполненных — тихое «—»
          <div className="card-cols">
            {[
              ['version', game.version && fmtVersion(game.version)],
              ['status', badge && <span className={`status-badge ${badge}`}>{t[`status_${badge}`]}</span>],
              ['played', played],
              ['rating', game.rating > 0 && <StarRow n={game.rating} label={t.card_my_rating(game.rating)} />],
              ['size', game.size > 0 && fmtSize(game.size, t)],
              ['added', game.addedAt && new Date(game.addedAt).toLocaleDateString(lang, { day: 'numeric', month: 'short' })],
            ].filter(([key]) => !cols || cols.includes(key)).map(([key, value]) => (
              <span key={key} className={`${key === 'played' || key === 'size' ? 'num' : ''}${key === 'rating' ? ' card-col-stars' : ''}`}>
                {value || <span className="card-col-none" aria-hidden="true">—</span>}
              </span>
            ))}
          </div>
        )}
      </div>

    </div>
  );
};

export default GameCard;
