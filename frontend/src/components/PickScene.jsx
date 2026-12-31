import { useEffect, useMemo, useRef, useState } from 'react';
import { getCoverUrl, getMediaUrl, needsWhole } from '../coverUrl';
import { flightFrom } from '../windowFly';
import { IconDice, IconPlay } from './icons';
import CoverEmpty from './CoverEmpty';
import { useGameVeil } from '../hiddenTags';
import MetaLine from './MetaLine';
import RecentPlayed from './RecentPlayed';
import { sortTags } from '../tagOrder';

const SHOTS = 3;
// Справа — ещё четыре: столько строк входит в высоту сцены, как у «Недавно играли»
const MORE = 4;

// Главная того, кто ещё ничего не запускал: сцены «Продолжить» нет, и первым шёл ряд одинаковых плиток, а «Во что поиграть?»
// была серой пилюлей сбоку. Теперь на месте сцены — то, что выбрал подбор, в той же сцене: обложка, золотая «Играть», «Другую»;
// рядом ещё четыре на выбор. Порядок — у сервера (services/recommend.js), тот же, что в окне «Во что поиграть?».
// Подбор не ответил или выбирать не из чего — сцены нет, главная начинается с полки, как раньше
const PickScene = ({ games, t, lang, onOpen, onPlay, onShowAll }) => {
  const byId = useMemo(() => new Map(games.map((g) => [g.id, g])), [games]);
  // null — подбор ещё не ответил
  const [order, setOrder] = useState(null);
  const coverRef = useRef(null);
  // Вертикальную обложку и широкий баннер — целиком, как в сцене «Продолжить» (ContinueCard, там же порог)
  const [whole, setWhole] = useState(null);
  const veil = useGameVeil(t);
  useEffect(() => {
    const ctl = new AbortController();
    fetch('/api/recommend/library?length=any', { signal: ctl.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((answer) => setOrder((answer?.items || []).map((x) => x.id)))
      .catch(() => { if (!ctl.signal.aborted) setOrder([]); });
    return () => ctl.abort();
  }, []);

  // Пока подбор думает — пустая плита размером со сцену: иначе сцена появлялась бы потом и сдвигала полки вниз
  if (order === null) {
    return (
      <div className="home-top pick-scene" aria-hidden="true">
        <div className="home-continue"><div className="continue-strip"><div className="continue-cover" /><div className="continue-body" /></div></div>
      </div>
    );
  }
  const pool = order.filter((id) => byId.has(id));
  const game = pool.length ? byId.get(pool[0]) : null;
  if (!game) return null;
  const more = pool.slice(1, 1 + MORE).map((id) => byId.get(id));
  const name = game.displayTitle || game.title;
  const screens = game.screens || [];
  const cover = getCoverUrl(game, 720) || getMediaUrl(screens[0], 720);
  const firstShot = game.cover ? 0 : 1;
  const shots = screens.slice(firstShot, firstShot + SHOTS);
  const meta = [game.developer, sortTags(game.tags).slice(0, 3).join(', ')].filter(Boolean);
  const from = () => flightFrom(coverRef.current?.querySelector('img'));
  const open = (initial) => onOpen(game, initial, from());
  // «Другую»: эта — в конец очереди, на сцену следующая; так список идёт по кругу, как в окне подбора
  const another = () => setOrder((now) => [...now.filter((id) => id !== game.id), game.id]);

  return (
    <div className={`home-top pick-scene${more.length ? '' : ' solo'}`}>
      <div className="home-continue">
        <section className="continue-strip" aria-label={t.pick_title}>
          <div ref={coverRef} className={`continue-cover${whole === cover ? ' whole' : ''}`} onClick={() => open()} aria-hidden="true" {...veil(game)}>
            {cover ? <img src={cover} alt="" onLoad={(e) => setWhole(needsWhole(e.currentTarget, 1.3) ? cover : null)} /> : <CoverEmpty className="shelf-empty" size={64} />}
          </div>
          <div className="continue-body">
            <button type="button" className="continue-open" onClick={() => open()} data-tip={name}>
              <span className="continue-info">
                <span className="continue-where"><IconDice /><span>{t.pick_scene_where}</span></span>
                <span className="continue-title">{name}</span>
                {meta.length > 0 && <MetaLine className="continue-meta" parts={meta.map((part, i) => <span key={i} className="continue-meta-part">{part}</span>)} />}
                {game.description && <span className="continue-desc">{game.description}</span>}
              </span>
            </button>
            {shots.length > 0 && (
              <div className="continue-shots">
                {shots.map((src, i) => (
                  <button key={src} type="button" className="continue-shot" onClick={() => open(firstShot + i)}>
                    <img src={getMediaUrl(src, 360)} alt={`${name} — ${firstShot + i + 1}`} loading="lazy" />
                  </button>
                ))}
              </div>
            )}
            <div className="continue-actions">
              <button type="button" className="continue-btn" aria-label={`${t.play}: ${name}`} onClick={() => onPlay(game, from())}>
                <IconPlay /><span className="continue-btn-text">{t.play}</span>
              </button>
              {pool.length > 1 && (
                <div className="continue-more">
                  <button type="button" className="meta-status-btn" onClick={another} aria-label={t.pick_another}><IconDice /><span className="continue-more-text">{t.pick_another}</span></button>
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
      {more.length > 0 && (
        <RecentPlayed games={more} t={t} lang={lang} title={t.pick_scene_more} note={(g) => g.developer || ''} allLabel={t.pick_scene_all}
          onOpen={(g, at) => onOpen(g, undefined, at)} onPlay={onPlay} onShowAll={onShowAll} />
      )}
    </div>
  );
};

export default PickScene;
