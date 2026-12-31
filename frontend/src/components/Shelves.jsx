import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fitWide, getCoverUrl } from '../coverUrl';
import { formatPlaytime } from '../formatUnits';
import { timeAgo } from '../formatAgo';
import { effectiveStatus, unplayedOfDay } from '../gameStatus';
import { landingBusy } from '../landing';
import { pageZoom } from '../pageZoom';
import { flightFrom } from '../windowFly';
import MetaLine from './MetaLine';
import GameScore from './GameScore';
import { useShelfHead } from '../shelfHead';
import { useTabInk } from '../tabInk';
import { IconChevronLeft, IconChevronRight, IconDice, IconPlay } from './icons';
import CoverEmpty from './CoverEmpty';
import FriendCard from './FriendCard';
import { mailGames, unreadOf, useFriendMail } from '../friendMail';
import { useGameVeil } from '../hiddenTags';
import CoverPreview from './CoverPreview';
import { previewEnter, previewLeave } from '../coverPreview';
import { reducedMotion } from '../motion';

// Откуда лететь окну и «Играть»: обложка этой плитки (windowFly.js)
const coverFrom = (card) => flightFrom(card.querySelector('.shelf-cover img'));

// На полке — шесть: на компьютере они встают в ряд целиком, без обрезанной седьмой у края;
// остальное — по «Все» в библиотеке
const PER_SHELF = 6;
// Карточек «От друзей» — не больше: лента листается пальцем, а длинная очередь чужих советов — уже не «что дальше»
const MAX_FRIENDS = 12;
const newest = (m) => Math.max(0, ...m.recs.map((r) => r.at), ...m.pics.map((p) => p.at));
// «Не начаты» первыми: сыгранное — рядом, в сцене и списке над полкой. Но в новой библиотеке, где ещё ни во что не
// играли, первой открывается «Добавленные» — только что загруженные игры, а не все подряд «не начатые» (issue #17)
const TABS = ['unplayed', 'added'];
const TABS_NEW = ['added', 'unplayed'];
// Число на вкладке — только там, где ждёт дело: непрочитанное от друзей. «Не начато 49» рядом с ним
// читалось как ещё одно уведомление
const COUNTED = ['friends'];

// Какая подборка «Что дальше» была открыта — с неё и в следующий раз
const savedTab = () => {
  try {
    return localStorage.getItem('rpg_shelf') || '';
  } catch {
    return '';
  }
};

// Полка — лента карточек с прокруткой вбок. На компьютере листают стрелками (они есть, только когда
// лента не помещается), на телефоне пальцем. Над лентой — переключатель подборок: вкладки словами с золотой чертой
// под выбранной, как в окне игры, — ряд рамок-пилюль рядом с обложками выглядел рядом кнопок. Не влезли — лента вкладок листается.
// Карточка открывает окно игры, «Играть» при наведении — запускает сразу. «Все» — та же подборка
// целиком, в библиотеке. extra — кнопка в шапке рядом со «Все». render — своя карточка вместо обычной (вкладка «От друзей»).
// Без tabs — просто ряд с названием («Недавно играли», RecentShelf)
export const Shelf = ({ title, tabs = [], active, onTab, items, note, render, t, onOpen, onPlay, onShowAll, extra, landed }) => {
  // «Не показывать» при «размывать»: обложка закрыта до «Показать» (hiddenTags.js)
  const veil = useGameVeil(t);
  const rowRef = useRef(null);
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return undefined;
    // Другая подборка — с начала ленты
    row.scrollLeft = 0;
    const observer = new ResizeObserver(() => setOverflow(row.scrollWidth > row.clientWidth + 1));
    observer.observe(row);
    return () => observer.disconnect();
  }, [items.length, active]);
  const scroll = (dir) => rowRef.current?.scrollBy({ left: dir * rowRef.current.clientWidth * 0.8, behavior: 'smooth' });
  // Шапка раскладывается по месту (shelfHead.js); пересчёт — когда меняются подписи, числа и стрелки
  // Подписи у всех вкладок: не влезло в строку — лента листается вбок (затухание края), а не «значок и число» у невыбранных
  const { headRef, chipsRef, layout } = useShelfHead([tabs.map((x) => `${x.key}:${x.label}:${x.count}`).join('|'), active, overflow, !!extra]);
  // Черта одна на ряд и переезжает под новую вкладку (tabInk.js)
  useTabInk(chipsRef, active, '[aria-pressed="true"]');
  return (
    <section className={`shelf${tabs.length ? ' switch-shelf' : ''}`} aria-label={title}>
      <div className="shelf-head" ref={headRef} data-layout={layout}>
        <div className="hot-title-row">
          <h2 className="shelf-title">{title}</h2>
          {tabs.length > 0 && (
            <div className="shelf-tabs" role="group" aria-label={title} ref={chipsRef}>
              {tabs.map(({ key, label, count }) => (
                <button key={key} type="button" className={`shelf-tab${key === active ? ' active' : ''}`}
                  aria-pressed={key === active} aria-label={count > 0 ? `${label}: ${count}` : label} onClick={() => onTab(key)}>
                  <span className="shelf-tab-label">{label}</span>
                  {count > 0 && <span className="shelf-tab-count">{count}</span>}
                </button>
              ))}
              <span className="tabs-ink" aria-hidden="true" />
            </div>
          )}
        </div>
        <div className="shelf-tools">
          {extra}
          {overflow && (
            <div className="shelf-arrows">
              <button type="button" className="shelf-arrow" aria-label={t.shelf_prev} onClick={() => scroll(-1)}><IconChevronLeft /></button>
              <button type="button" className="shelf-arrow" aria-label={t.shelf_next} onClick={() => scroll(1)}><IconChevronRight /></button>
            </div>
          )}
          <button type="button" className="shelf-all" onClick={onShowAll}>{t.shelf_see_all}</button>
        </div>
      </div>
      <div className={`shelf-row${render ? ' friends' : ''}`} ref={rowRef}>
        {items.map((game) => {
          if (render) return render(game);
          const cover = getCoverUrl(game);
          const name = game.displayTitle || game.title;
          return (
            <div key={game.id} data-id={game.id} className={`shelf-card${landed?.includes(game.id) ? ' landed' : ''}`} role="button" tabIndex={0} onClick={(e) => onOpen(game, coverFrom(e.currentTarget))}
              // Предпросмотр на обложке, как у карточки библиотеки (coverPreview.js); на телефоне полка его не играет
              onClickCapture={() => previewLeave(`shelf:${game.id}`)}
              onPointerEnter={game.shelf ? undefined : (e) => previewEnter(e, `shelf:${game.id}`, game)} onPointerLeave={() => previewLeave(`shelf:${game.id}`)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                e.preventDefault();
                // Shift+Enter — сразу «Играть», как у карточки Библиотеки (GameCard). Удержанная клавиша второй раз не запускает
                if (e.key === 'Enter' && e.shiftKey) { if (!e.repeat && !game.shelf) onPlay(game, coverFrom(e.currentTarget)); return; }
                onOpen(game, coverFrom(e.currentTarget));
              }}>
              <div className="shelf-cover" {...veil(game)}>
                {cover ? <img src={cover} alt="" loading="lazy" onLoad={(e) => { e.currentTarget.classList.add('loaded'); fitWide(e, 1); }} /> : <CoverEmpty className="shelf-empty" />}
                <CoverPreview id={`shelf:${game.id}`} game={game} off={!!game.shelf || !!veil(game)} />
                <button type="button" className="card-play" tabIndex={-1} aria-hidden="true" data-tip={t.play} data-tip-key="Shift Enter"
                  onClick={(e) => { e.stopPropagation(); onPlay(game, coverFrom(e.currentTarget.closest('.shelf-card'))); }}>
                  <IconPlay />
                </button>
              </div>
              <div className="shelf-name" data-tip={name} data-tip-clipped="">{name}</div>
              <MetaLine className="shelf-note" parts={[GameScore({ game, t }), note(game)]} />
            </div>
          );
        })}
      </div>
    </section>
  );
};

// «Что дальше» на главной — одна полка с переключателем: не начатые, недавно добавленные, свои
// подборки. Было четыре полки друг под другом — пять рядов обложек, и глаза разбегались.
// Подборка без игр не показывается; выбранная запоминается. Сыгранное — над полкой: сцена и «Недавно играли»
// (App.jsx). Запомненная когда-то вкладка 'played' теперь просто не находится — откроется первая
const Shelves = ({ games: allGames, onStage, t, lang, onOpen, onPlay, onShowAll, onRandom }) => {
  const [chosen, setChosen] = useState(savedTab);
  // День ряда «Не начато» меняется, когда на страницу вернулись, а не в полночь под рукой: открыл игру из ряда, закрыл — а её там уже нет
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const onShow = () => { if (document.visibilityState === 'visible') setToday(new Date()); };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, []);
  const rootRef = useRef(null);
  // Игра из загрузки с плашкой встаёт на полку после финала плашки (landing.js): пока загрузка идёт, новые игры
  // придерживаем. known — что уже стояло или вправе появиться сразу (пришло без плашки: папка на сервере,
  // другое устройство); всё, чего в known нет, придержано до события rpg-landed
  const [known, setKnown] = useState(() => new Set(allGames.map((g) => g.id)));
  const held = allGames.filter((g) => !known.has(g.id));
  if (held.length && !landingBusy()) setKnown(new Set(allGames.map((g) => g.id)));
  const games = held.length ? allGames.filter((g) => known.has(g.id)) : allGames;
  // landing — только что севшие игры и где стояли карточки до этого: по ним двигаем соседей (FLIP) и рисуем рамку
  const [landing, setLanding] = useState(null);
  const latest = useRef({ allGames, known });
  useEffect(() => { latest.current = { allGames, known }; });
  const release = useCallback(() => {
    const { allGames: all, known: was } = latest.current;
    const ids = all.filter((g) => !was.has(g.id)).map((g) => g.id);
    if (!ids.length) return;
    const before = new Map([...(rootRef.current?.querySelectorAll('.shelf-card') || [])].map((el) => [el.dataset.id, el.getBoundingClientRect().left]));
    setKnown(new Set(all.map((g) => g.id)));
    setLanding({ ids, before });
  }, []);
  useEffect(() => {
    window.addEventListener('rpg-landed', release);
    return () => window.removeEventListener('rpg-landed', release);
  }, [release]);
  // Подстраховка: событие финала не пришло (вкладка уснула, загрузку оборвали) — игру не прячем дольше 10 с
  const heldCount = held.length;
  useEffect(() => {
    if (!heldCount) return undefined;
    const timer = setTimeout(release, 10000);
    return () => clearTimeout(timer);
  }, [heldCount, release]);
  // Соседи сдвигаются на 200 мс по --ease-out — только transform и только если новая игра видна в открытой
  // подборке: иначе полка стоит. Новая обложка в эти 200 мс прозрачна (library.css, .landed), потом рамка
  useLayoutEffect(() => {
    if (!landing) return undefined;
    const cards = [...(rootRef.current?.querySelectorAll('.shelf-card') || [])];
    const calm = reducedMotion();
    // Лента на телефоне листается вбок со scroll-snap: новая карточка встаёт первой, и Chrome прищёлкивает ленту к
    // прежней первой — новая оказывается за левым краем. Возвращаем ленту в начало до замера
    for (const el of cards) if (landing.ids.includes(el.dataset.id)) el.closest('.shelf-row')?.scrollTo({ left: 0, behavior: 'instant' });
    if (!calm && cards.some((el) => landing.ids.includes(el.dataset.id))) {
      const zoom = pageZoom();
      for (const el of cards) {
        const was = landing.before.get(el.dataset.id);
        if (was == null) continue;
        const dx = (was - el.getBoundingClientRect().left) / zoom;
        if (Math.abs(dx) >= 0.5) el.animate([{ transform: `translateX(${dx}px)` }, { transform: 'translateX(0)' }], { duration: 200, easing: 'cubic-bezier(.2, 0, 0, 1)' });
      }
    }
    const timer = setTimeout(() => setLanding(null), 900);
    return () => clearTimeout(timer);
  }, [landing]);
  // «От друзей»: игры, где лежит совет без ответа или картинка, которую ещё не открывали; свежие слева. Игры на полке не берём:
  // ни играть, ни советовать там нечего
  const mail = useFriendMail();
  const mailBy = mailGames(mail);
  const friendItems = games.filter((g) => !g.shelf && unreadOf(g.id, mail) > 0).sort((a, b) => newest(mailBy.get(b.id)) - newest(mailBy.get(a.id))).slice(0, MAX_FRIENDS);
  const friendCount = friendItems.reduce((n, g) => n + unreadOf(g.id, mail), 0);
  // Не начатые — их обычно больше половины; те же, что у статуса «Не начата» в библиотеке
  // («В планах» — у себя). onStage — игра на сцене: пока ни во что не играли, там стоит просто последняя запущенная, второй раз
  // под ней не повторяем
  const unplayedAll = games.filter((g) => effectiveStatus(g) === 'new' && g.id !== onStage);
  // Сначала игранные недавно, у остальных — новые
  const recent = (a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0) || (b.addedAt || 0) - (a.addedAt || 0);
  const lists = {
    unplayed: {
      label: t.tab_unplayed, count: unplayedAll.length, items: unplayedOfDay(unplayedAll, today).slice(0, PER_SHELF),
      // Открывали посмотреть — сколько наиграно, как в «Недавно играли»: по этому её и узнают
      note: (g) => formatPlaytime(g.playtime, t) || timeAgo(g.addedAt, lang),
    },
    added: {
      label: t.tab_added,
      items: games.filter((g) => g.addedAt).sort((a, b) => b.addedAt - a.addedAt).slice(0, PER_SHELF),
      note: (g) => timeAgo(g.addedAt, lang),
    },
  };
  if (friendItems.length) {
    lists.friends = {
      label: t.friendmail.shelf_tab, count: friendCount, items: friendItems, note: () => '',
      render: (g) => <FriendCard key={g.id} game={g} mail={mailBy.get(g.id)} t={t} onOpen={onOpen} />,
    };
  }
  // Свои подборки — такие же вкладки, после готовых
  const own = [...new Set(games.flatMap((g) => g.lists || []))].sort((a, b) => a.localeCompare(b));
  for (const name of own) {
    const all = games.filter((g) => g.lists?.includes(name));
    lists[`list:${name}`] = { label: name, count: all.length, items: [...all].sort(recent).slice(0, PER_SHELF), note: (g) => formatPlaytime(g.playtime, t) || timeAgo(g.addedAt, lang) };
  }
  // «От друзей» — первая по порядку, когда есть что показать; запомненную вкладку она не отбирает (active ниже берёт её, если она есть)
  const tabs = [...(lists.friends ? ['friends'] : []), ...(games.some((g) => g.lastPlayed) ? TABS : TABS_NEW), ...own.map((x) => `list:${x}`)].filter((key) => lists[key].items.length).map((key) => ({ key, label: lists[key].label, count: COUNTED.includes(key) ? lists[key].count : 0 }));
  if (!tabs.length) return null;
  const active = tabs.some((tab) => tab.key === chosen) ? chosen : tabs[0].key;
  const choose = (key) => {
    setChosen(key);
    try { localStorage.setItem('rpg_shelf', key); } catch { /* приватный режим — просто не запомним */ }
  };
  const { items, note, render } = lists[active];
  // «Во что поиграть?» — на любой вкладке: вопрос не зависит от того, какая подборка открыта. Сам выбор — из игр на диске.
  // Кубик — всегда, когда есть не начатая игра: других входов нет (у вещи одно место) — из меню пункт убран, а кто ещё ни во что
  // не играл, видит на месте сцены сцену подбора (PickScene). Прежний порог «от 10» стоял, пока подбор был и в меню
  const random = unplayedAll.length > 0 && onRandom;
  return (
    <div className="shelves" ref={rootRef}>
      <Shelf title={t.shelf_next_up} tabs={tabs} active={active} onTab={choose} items={items} note={note} render={render} landed={landing?.ids}
        t={t} onOpen={onOpen} onPlay={onPlay} onShowAll={() => onShowAll(active)}
        extra={random && (
          // Одним кубиком: рядом уже золотое «Все», а вопрос нужен редко — слово в подсказке
          <button type="button" className="shelf-all shelf-random" onClick={onRandom} aria-label={t.shelf_random} data-tip={t.shelf_random}>
            <IconDice />
          </button>
        )} />
    </div>
  );
};

export default Shelves;
