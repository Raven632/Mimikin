import { useRef, useState } from 'react';
import { WIDE_BANNER, getCoverUrl, getMediaUrl } from '../coverUrl';
import { formatPlaytime } from '../formatUnits';
import { launchGame, launchSignal, withIntro, enterGameFullscreen, takeOverGame } from '../launchGame';
import { flightFrom } from '../windowFly';
import { errorText } from '../apiError';
import { levelOf, placeOf } from '../playProgress';
import { IconImage, IconPin, IconPlay } from './icons';
import CoverEmpty from './CoverEmpty';
import { useGameVeil } from '../hiddenTags';
import { latestOf, launchPoint, loadResume, useResumePoint } from '../resumePoint';
import { isRgss } from '../engine';
import MetaLine from './MetaLine';

// Скриншотов на сцене — до трёх
const SHOTS = 3;
// Уже этого (ширина к высоте) — вертикальная обложка: в кадр 16:10 она встаёт целиком, а не отрезанной серединой
const PORTRAIT = 1.3;

// Последняя запущенная игра — сцена наверху главной: слева обложка целиком, справа название, где остановился,
// сколько наиграно, скриншоты и «Продолжить». Обложка и название открывают окно игры (сведения, сейвы, правка);
// «Продолжить» — сразу в игру. Жанров здесь нет: они в окне игры, а сцена отвечает на «на чём я остановился».
// Когда играли, тоже нет: это и так последняя игра. onOpen(game, initial) — окно игры сразу с галереей ('gallery') или
// раскрытым скриншотом (его номер). «Моменты» отсюда убраны: «Продолжить» и так берёт самый свежий, остальные — вкладка окна игры.
// Обложки нет — кадром становится первый скриншот (и в ряду его уже нет); нет и скриншотов — заглушка, как на полке.
// Кнопка здесь — «Продолжить»: игра открывается сразу на самом свежем сейве или моменте (resumePoint.js), без
// титульного экрана; с чего именно — в подсказке на кнопке (место уже стоит под названием, строка под кнопкой его повторяла).
// Нет ни того, ни другого — «Играть», как обычно, с титула. Слово говорит, что будет: продолжает только эта карточка,
// а «Играть» везде (окно игры, ▶ на карточках и полках) — с титула
const ContinueCard = ({ game, t, lang, onUpdateGame, showToast, onOpen }) => {
  // Перечитать, когда игру снова запускали (lastPlayed): после неё — новые сейвы. undefined — ответа ещё нет.
  // Игре на RPG Maker XP, VX или VX Ace продолжать не с чего (место и моменты — только у MV/MZ): кнопка — «Играть», с титула
  const rgss = isRgss(game);
  const point = useResumePoint(game?.id, t, game?.lastPlayed || 0, rgss);
  const coverRef = useRef(null);
  const veil = useGameVeil(t);
  // Какую картинку показать целиком (вертикальная или широкий баннер): пропорции известны только после загрузки
  const [whole, setWhole] = useState(null);
  if (!game) return null;
  const screens = game.screens || [];
  // 720 — кадр шире плитки полки: 360 на сцене было бы мылом
  const cover = getCoverUrl(game, 720) || getMediaUrl(screens[0], 720);
  // Номера скриншотов — как в окне игры: первый мог уйти в кадр
  const firstShot = game.cover ? 0 : 1;
  const name = game.displayTitle || game.title;
  const played = formatPlaytime(game.playtime, t);
  // Где остановился: место из сейва и уровень
  // «Продолжить» ведёт в момент или «Где вышли», что свежее сейва: место берём из точки, а уровень не показываем (в точке его нет)
  const fresher = point && point.kind !== 'save' && point.map && point.at > (game.progress?.savedAt || 0);
  const where = fresher ? [point.map] : [placeOf(game, lang), levelOf(game) && t.where_level(levelOf(game))].filter(Boolean);
  const playedText = played && t.continue_played(played);
  const meta = [playedText].filter(Boolean);
  const shots = screens.slice(firstShot, firstShot + SHOTS);
  // Откуда лететь окну и игре: обложка этой карточки (windowFly.js). Нет обложки — без полёта
  const from = () => flightFrom(coverRef.current?.querySelector('img'));
  const open = (initial) => onOpen?.(game, initial, from());
  // Пока ответа нет, слово — по тому, играли ли в неё: сыгранную почти всегда есть с чего продолжить, и кнопка не меняет
  // слово на глазах. Нажали раньше ответа — точку спрашиваем тут же, а не запускаем с титула молча
  const resume = point === undefined ? !!game.lastPlayed : !!point;
  const label = resume ? t.continue_label : t.play;
  const play = () => { enterGameFullscreen(); return withIntro(game, from(), async () => {
    await takeOverGame(game, launchSignal());
    const at = point === undefined ? latestOf(await loadResume(game.id, launchSignal()), t) : point;
    await launchGame(game, onUpdateGame, launchPoint(at));
  }).catch((e) => showToast?.(errorText(t, e), 'error')); };

  return (
    <section className="continue-strip" aria-label={t.continue_label}>
      {/* Вне кнопки названия, тот же клик; с клавиатуры открывает кнопка с названием */}
      <div ref={coverRef} className={`continue-cover${whole === cover ? ' whole' : ''}`} onClick={() => open()} aria-hidden="true" {...veil(game)}>
        {cover
          ? <img src={cover} alt="" onLoad={(e) => { const { naturalWidth: w, naturalHeight: h } = e.currentTarget; setWhole(h && (w / h < PORTRAIT || w / h >= WIDE_BANNER) ? cover : null); }} />
          : <CoverEmpty className="shelf-empty" size={64} />}
      </div>
      <div className="continue-body">
        <button type="button" className="continue-open" onClick={() => open()} disabled={!onOpen}>
          <span className="continue-info">
            {/* Название видно целиком — повторять его подсказкой нечего: она нужна, только пока оно обрезано */}
            <span className="continue-title" data-tip={name} data-tip-clipped="">{name}</span>
            {where.length > 0 && <span className="continue-where" data-tip={t.where_title}><IconPin /><MetaLine parts={where} /></span>}
            {meta.length > 0 && (
              <MetaLine className="continue-meta" parts={meta.map((part, i) => <span key={i} className="continue-meta-part">{part}</span>)} />
            )}
            {game.notes && <span className="continue-note">{game.notes}</span>}
          </span>
        </button>
        {shots.length > 0 && (
          <div className="continue-shots">
            {shots.map((src, i) => (
              <button key={src} type="button" className="continue-shot" onClick={() => open(firstShot + i)} disabled={!onOpen}>
                <img src={getMediaUrl(src, 360)} alt={`${name} — ${firstShot + i + 1}`} loading="lazy" />
              </button>
            ))}
          </div>
        )}
        <div className="continue-actions">
          <button type="button" className="continue-btn" aria-label={`${label}: ${name}${point ? ` — ${t.resume_from(point.kind, point.name)}` : ''}`} data-tip={point ? t.resume_from(point.kind, point.name) : undefined}
            onClick={play}>
            <IconPlay /><span className="continue-btn-text">{label}</span>
          </button>
          {/* «Кадры» ведут в галерею — у игры RGSS её нет */}
          {onOpen && !rgss && (
            <div className="continue-more">
              <button type="button" className="btn4" onClick={() => open('gallery')} aria-label={t.frames_btn} data-tip={t.frames_btn}><IconImage /><span className="btn4-word continue-more-text">{t.frames_btn}</span></button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};

export default ContinueCard;
