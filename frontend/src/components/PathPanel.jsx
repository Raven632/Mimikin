import { useEffect, useRef, useState } from 'react';
import { formatPlaytime } from '../formatUnits';
import { useFadeEdges } from '../fadeEdges';
import { IconBattle, IconCheck, IconChoice, IconEnding, IconImage, IconPin, IconPlay, IconScene } from './icons';
import StateView from './StateView';
import MetaLine from './MetaLine';
import { journalThumbUrl, markUrl } from '../apiUrl';
import { capRows, dayPlayOf, endingNumbers, runName, statsOf, switcherOf, viewOf } from '../pathRuns';
import ChoicesPanel from './ChoicesPanel';

// Вкладка «Путь» в окне игры: что человек в игре прошёл, по дням — новые локации, сцены (с кадром), выборы с его
// ответом, бои, свои снимки. Пишет сама игра (rpg-fixes, setupSceneMarks → api/src/utils/journal.js). Это история, а не
// сейвы: «Играть отсюда» — только пока жива точка перемотки этой сцены (shots — список вкладки «Скриншоты»).
// Справа — «Ещё не видели»: сколько концовок и сцен найдено, на скольких картах есть невиденные сцены (числа по «Пути»
// и галерее, GET /unseen) и сколько сцен комнаты воспоминаний открыто (считает игра, cheats.js roomStatus). Невиденное —
// без картинок и названий: без спойлеров
// Прохождений может быть несколько (GET /lines, pathRuns.js): переключатель «Это прохождение / Все / Прохождение N / Раньше»
// над цифрами, в ленте — разрывы «Новая игра» и «Загружен сейв», у повторов из другого прохождения — «снова»
// Отбор «Выборы» показывает не ленту ответов, а карту выборов (ChoicesPanel, GET /choices): все вопросы игры с ответами, выбранными и
// нет. Раньше это была своя вкладка — вторая про те же выборы, а пустая показывала одну строку
const api = (id, rest = '') => `/api/journal/${encodeURIComponent(id)}${rest}`;

const ICON = { map: IconPin, scene: IconScene, choice: IconChoice, battle: IconBattle, shot: IconImage, ending: IconEnding };
const FILTERS = ['all', 'scene', 'choice', 'battle', 'ending'];
// «Отметить пройденной?» один раз на игру: ответили «не сейчас» — больше не спрашиваем (выбор этого браузера)
const askKey = (id) => `rpg_ending_ask:${id}`;
const readAsked = (id) => { try { return localStorage.getItem(askKey(id)) === '1'; } catch { return false; } };

const dayKey = (at) => new Date(at).toDateString();
const timeOf = (at, lang) => new Date(at).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });

function dayLabel(at, t, lang) {
  const d = new Date(at);
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return t.shots_today;
  if (d.toDateString() === yesterday.toDateString()) return t.shots_yesterday;
  return d.toLocaleDateString(lang, { day: 'numeric', month: 'long', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
}

// Плиток не больше стольких: у комнаты бывает за сотню сцен
const TILES = 60;

// Строка «найдено из всего» с полоской
function UnseenLine({ text, found, total }) {
  return (
    <>
      <p>{text}</p>
      <div className="path-room-bar" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={found}>
        <i style={{ width: `${total ? (found / total) * 100 : 0}%` }} />
      </div>
    </>
  );
}

// room — комната воспоминаний (может не быть), unseen — числа по игре (может не быть); хотя бы одно из двух есть
// open: null — сколько открыто, по этой игре не понять (сцены закрывает плагин): только число, без хода
function RoomPanel({ room, unseen, t, lang }) {
  const shown = room ? Math.min(room.total, TILES) : 0;
  const known = !!room && room.open !== null && room.open !== undefined;
  const open = known ? Math.min(room.open, shown) : 0;
  return (
    <aside className="path-room" aria-label={t.path_room_title}>
      <h4>{t.path_room_title}</h4>
      {unseen?.endings && <UnseenLine text={t.path_unseen_endings(unseen.endings.found, unseen.endings.total)} found={unseen.endings.found} total={unseen.endings.total} />}
      {unseen?.scenes && <UnseenLine text={t.path_unseen_scenes(unseen.scenes.found, unseen.scenes.total)} found={unseen.scenes.found} total={unseen.scenes.total} />}
      {unseen?.places > 0 && <p>{t.path_unseen_places(unseen.places)}</p>}
      {room && <>
      <p>{known ? t.path_room_text(room.open, room.total, room.rooms?.[0] || '') : t.path_room_unknown(room.total, room.rooms?.[0] || '')}</p>
      {known && (
        <div className="path-room-bar" role="progressbar" aria-valuemin={0} aria-valuemax={room.total} aria-valuenow={room.open}>
          <i style={{ width: `${room.total ? (room.open / room.total) * 100 : 0}%` }} />
        </div>
      )}
      <div className="path-room-tiles" aria-hidden="true">
        {Array.from({ length: shown }, (_, i) => <span key={i} className={i < open ? 'open' : ''}>{i < open ? <IconCheck /> : '?'}</span>)}
      </div>
      {room.total > TILES && <small>{t.path_room_more(room.total - TILES)}</small>}
      {room.at > 0 && <small>{t.path_room_when(new Date(room.at).toLocaleDateString(lang, { day: 'numeric', month: 'long' }))}</small>}
      </>}
    </aside>
  );
}

// Подсказка у кнопки прохождения: «Прохождение 1: с 20 октября, 14 ч игры»; у «Раньше» — что это за записи
const runTip = (l, t, lang) => {
  if (l.n === 0) return t.path_run_old_tip;
  const from = l.from ? new Date(l.from).toLocaleDateString(lang, { day: 'numeric', month: 'long' }) : '';
  return t.path_run_tip(runName(l.n, t), from, formatPlaytime(l.playtime, t));
};

// Разрыв на линии времени: «Новая игра: прохождение 2» или «Загружен сейв: Sand City, 14 ч». В «Все» у загрузки мелко дописано, в какое
// прохождение; тихий разрыв (старые данные: прохождение сменилось без start) — только имя прохождения
function Break({ r, t, lang, all }) {
  const name = runName(r.n, t);
  const text = r.quiet ? name : r.how === 'load' ? t.path_break_load(r.place, formatPlaytime(r.playtime, t)) : t.path_break_new(r.n);
  return (
    <li className={`path-break${r.quiet ? ' quiet' : ''}`}>
      <span>{text}{all && r.how === 'load' && <small className="path-break-run">{name}</small>}</span>
      <i aria-hidden="true" />
      <small>{timeOf(r.at, lang)}</small>
    </li>
  );
}

// Концовки: найденные игрой по тексту END или возврату на титул (rpg-fixes, endingFound); «из скольких» — по данным игры (utils/endings.js)
const PathPanel = ({ game, t, lang, shots, shared = false, onPlay, onStatus }) => {
  const [state, setState] = useState({ id: null, items: null, failed: false });
  const [choices, setChoices] = useState({ id: null, items: null, failed: false });
  const [room, setRoom] = useState({ id: null, data: null });
  const [unseen, setUnseen] = useState({ id: null, data: null });
  const [filter, setFilter] = useState('all');
  const [endingsTotal, setEndingsTotal] = useState({ id: null, total: null });
  const [asked, setAsked] = useState({ id: null, yes: false });
  const [runs, setRuns] = useState({ id: null, data: null });
  const [pick, setPick] = useState({ id: null, sel: 'now' });
  const [older, setOlder] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch(api(game.id)).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((items) => { if (alive) setState({ id: game.id, items: Array.isArray(items) ? items : [], failed: false }); })
      .catch(() => { if (alive) setState({ id: game.id, items: [], failed: true }); });
    fetch(api(game.id, '/endings')).then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive) setEndingsTotal({ id: game.id, total: d && d.total >= 2 ? d.total : null }); }, () => {});
    fetch(api(game.id, '/room')).then((r) => (r.ok ? r.json() : null)).then((data) => { if (alive) setRoom({ id: game.id, data }); }, () => {});
    // Старый сервер без /lines (404) — прежний вид, одна лента
    fetch(api(game.id, '/lines')).then((r) => (r.ok ? r.json() : null)).then((data) => { if (alive) setRuns({ id: game.id, data }); }, () => { if (alive) setRuns({ id: game.id, data: null }); });
    fetch(api(game.id, '/unseen')).then((r) => (r.ok ? r.json() : null)).then((data) => { if (alive) setUnseen({ id: game.id, data }); }, () => {});
    // Карта выборов — сразу с вкладкой: по ней же видно, включать ли отбор «Выборы» (ответов в ленте может не быть, а вопросы есть)
    fetch(api(game.id, '/choices')).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((list) => { if (alive) setChoices({ id: game.id, items: Array.isArray(list) ? list : [], failed: false }); })
      .catch(() => { if (alive) setChoices({ id: game.id, items: null, failed: true }); });
    return () => { alive = false; };
  }, [game.id]);
  const items = state.id === game.id ? state.items : null;
  const choiceList = choices.id === game.id ? choices : { items: null, failed: false };
  const total = endingsTotal.id === game.id ? endingsTotal.total : null;
  const dismissed = asked.id === game.id ? asked.yes : readAsked(game.id);
  const lines = runs.id === game.id ? runs.data : null;
  const picker = switcherOf(lines);
  // На телефоне оба ряда листаются вбок: затухание края подсказывает, что там есть ещё
  const runsRef = useRef(null);
  const chipsRef = useRef(null);
  useFadeEdges(runsRef, [items, lines]);
  useFadeEdges(chipsRef, [items]);
  const roomData = room.id === game.id && room.data && room.data.total > 0 ? room.data : null;
  // Строки «Ещё не видели» — те, что известны; блок есть, если известна хоть одна или есть комната
  const u = unseen.id === game.id && unseen.data ? unseen.data : null;
  const unseenData = u && (u.endings || u.scenes || u.places > 0) ? u : null;
  const sidebar = roomData || unseenData;
  // Мимик через 250 мс (StateView), как в остальных окнах: строка мигала на быстром ответе
  if (items === null) return <StateView kind="loading" title={t.shots_loading} />;
  if (state.failed) return <p className="shots-wait" role="alert">{t.path_failed}</p>;
  if (!items.length) {
    return (
      <div className={sidebar ? 'path-cols' : ''}>
        <StateView kind="empty" title={t.path_empty} hint={t.path_empty_hint} />
        {sidebar && <RoomPanel room={roomData} unseen={unseenData} t={t} lang={lang} />}
      </div>
    );
  }

  // Точки перемотки, что ещё живы, — по ним «Играть отсюда»
  const alive = new Set((shots.items || []).filter((m) => m.save).map((m) => m.id));
  // Выбранное прохождение; пропавшее (записи ушли при урезании) — снова «Это прохождение»
  const want = pick.id === game.id ? pick.sel : 'now';
  const sel = !picker || want === 'now' || want === 'all' || picker.others.some((l) => l.id === want) ? want : 'now';
  const allRows = viewOf(items, lines, picker ? sel : 'all');
  const stepRows = allRows.filter((r) => r.type === 'step');
  const stats = statsOf(allRows);
  // У «Выборов» в счёт идут и вопросы карты: она показывает и те, на которые ещё не отвечали
  const count = (kind) => stepRows.filter((r) => r.e.kind === kind).length + (kind === 'choice' ? choiceList.items?.length || 0 : 0);
  const choicesOn = filter === 'choice';
  const shownRows = filter === 'all' ? allRows : allRows.filter((r) => r.type === 'break' || r.e.kind === filter);
  const capped = capRows(shownRows, older);
  const days = [];
  for (const r of capped) {
    const last = days[days.length - 1];
    if (last && last.key === dayKey(r.at)) last.rows.push(r);
    else days.push({ key: dayKey(r.at), rows: [r] });
  }
  // Сколько игры за день — шаги вперёд по часам игры, не быстрее настоящего времени (pathRuns.dayPlayOf)
  const dayPlay = (list) => { const s = dayPlayOf(list); return s > 0 ? formatPlaytime(s, t) : ''; };
  // Наиграно: у одного прохождения — его наибольшие часы, у «Все» и без переключателя — по игре
  const lineNow = sel === 'all' || !picker ? null : (sel === 'now' ? lines.lines.find((l) => l.id === lines.now) : lines.lines.find((l) => l.id === sel));
  const played = formatPlaytime(lineNow ? lineNow.playtime : game.playtime, t);

  // Номер концовки — по ключу, в порядке первой находки среди всех записей
  const endingNo = endingNumbers(items);
  const askDone = !endingNo.size || game.status === 'done' || dismissed || !onStatus;
  const answer = (yes) => {
    try { localStorage.setItem(askKey(game.id), '1'); } catch { /* без хранилища */ }
    setAsked({ id: game.id, yes: true });
    if (yes) onStatus('done');
  };
  const again = (e) => (e.again ? <span className="path-again">{t.path_again}</span> : '');

  const text = (e) => {
    if (e.kind === 'ending') {
      return <>{t.path_ending(endingNo.get(e.id), total || 0)}: <b title={e.label || undefined}>{e.label || '…'}</b><MetaLine as="small" parts={[e.key?.startsWith('title:') ? t.path_ending_title : '', e.map, again(e), timeOf(e.at, lang)]} /></>;
    }
    if (e.kind === 'map') return <>{e.label || e.map || '—'}<MetaLine as="small" parts={[e.again ? again(e) : t.path_new_place, timeOf(e.at, lang)]} /></>;
    if (e.kind === 'choice') {
      return (
        <>
          {t.quote(e.label || '…')}{e.answer || e.cancel ? <> — <em>{e.cancel ? t.path_cancel : e.answer}</em></> : null}
          <MetaLine as="small" parts={[e.map, timeOf(e.at, lang)]} />
        </>
      );
    }
    if (e.kind === 'battle') return <>{t.path_battle(e.label || '—', e.count || 1)}<MetaLine as="small" parts={[e.map, timeOf(e.at, lang)]} /></>;
    if (e.kind === 'shot') return <>{e.label || t.path_shot}<MetaLine as="small" parts={[t.path_shot, e.map, timeOf(e.at, lang)]} /></>;
    return <>{e.label ? t.quote(e.label) : t.path_scene}<MetaLine as="small" parts={[e.map, again(e), timeOf(e.at, lang)]} /></>;
  };
  const pic = (e) => {
    if ((e.kind === 'scene' || e.kind === 'ending') && e.thumb) return <img className="path-thumb" src={journalThumbUrl(game.id, e.id)} alt="" loading="lazy" onError={(ev) => { ev.currentTarget.style.display = 'none'; }} />;
    if (e.kind === 'shot' && e.mark) return <img className="path-thumb" src={markUrl(game.id, e.mark, 'thumb')} alt="" loading="lazy" onError={(ev) => { ev.currentTarget.style.display = 'none'; }} />;
    return null;
  };
  const playFrom = (e) => {
    const id = e.kind === 'shot' ? e.mark : e.point;
    return id && alive.has(id) ? id : '';
  };

  return (
    <div className="path">
      <div className="path-top">
        {picker && (
          <div ref={runsRef} className="path-runs" role="group" aria-label={t.path_runs}>
            <button type="button" className="path-run" aria-pressed={sel === 'now'} onClick={() => { setPick({ id: game.id, sel: 'now' }); setOlder(false); }}>{t.path_run_now}</button>
            <button type="button" className="path-run" aria-pressed={sel === 'all'} onClick={() => { setPick({ id: game.id, sel: 'all' }); setOlder(false); }}>{t.path_run_all}</button>
            {picker.others.map((l) => (
              <button key={l.id} type="button" className="path-run" aria-pressed={sel === l.id} data-tip={runTip(l, t, lang)}
                onClick={() => { setPick({ id: game.id, sel: l.id }); setOlder(false); }}>
                {runName(l.n, t)}{l.n > 0 && formatPlaytime(l.playtime, t) && <small>{formatPlaytime(l.playtime, t)}</small>}
              </button>
            ))}
          </div>
        )}
        <div className="path-stats">
          {played && <span><b>{played}</b>{t.path_played}</span>}
          <span><b>{stats.places}</b>{t.path_places(stats.places)}</span>
          <span><b>{stats.scenes}</b>{t.path_scenes(stats.scenes)}</span>
          <span><b>{stats.choices}</b>{t.path_choices(stats.choices)}</span>
          {stats.endings > 0 && <span><b>{stats.endings}</b>{t.path_endings(stats.endings)}</span>}
        </div>
        <div ref={chipsRef} className="path-chips" role="group" aria-label={t.shots_filter}>
          {FILTERS.map((f) => (
            <button key={f} type="button" className={`chip${filter === f ? ' active' : ''}`} aria-pressed={filter === f} onClick={() => setFilter(f)}
              disabled={f !== 'all' && !count(f)}>
              {t.path_filter[f]}
            </button>
          ))}
        </div>
      </div>
      {!askDone && (
        <div className="path-ask" role="group" aria-label={t.path_ending_ask}>
          <span>{t.path_ending_ask}</span>
          <button type="button" className="meta-status-btn" onClick={() => answer(true)}>{t.path_ending_yes}</button>
          <button type="button" className="meta-status-btn" onClick={() => answer(false)}>{t.path_ending_no}</button>
        </div>
      )}
      <div className={sidebar ? 'path-cols' : ''}>
      <div>
      {choicesOn && <ChoicesPanel t={t} gameId={game.id} shared={shared} items={choiceList.items} failed={choiceList.failed} onPlay={onPlay} />}
      {!choicesOn && picker && !stepRows.length && <p className="path-run-empty">{t.path_run_empty}</p>}
      {!choicesOn && shownRows.length > capped.length && <button type="button" className="path-play path-more" onClick={() => setOlder(true)}>{t.path_more}</button>}
      {!choicesOn && days.map((day) => (
        <section key={day.key}>
          <div className="path-day"><h4>{dayLabel(day.rows[0].at, t, lang)}</h4>{dayPlay(day.rows) && <span>{t.shots_playtime(dayPlay(day.rows))}</span>}</div>
          <ol className="path-line">
            {day.rows.map((r) => {
              if (r.type === 'break') return <Break key={r.id} r={r} t={t} lang={lang} all={sel === 'all'} />;
              const e = r.e;
              const Icon = ICON[e.kind] || IconPin;
              const from = playFrom(e);
              return (
                <li key={e.id} className={`path-step ${e.kind === 'scene' ? 'path-scene' : e.kind}`}>
                  <span className="path-ic"><Icon /></span>
                  {pic(e)}
                  <span className="path-txt">{text(e)}</span>
                  {from && onPlay && <button type="button" className="path-play" onClick={() => onPlay({ mark: from })}><IconPlay />{t.shots_play}</button>}
                </li>
              );
            })}
          </ol>
        </section>
      ))}
      </div>
      {sidebar && <RoomPanel room={roomData} unseen={unseenData} t={t} lang={lang} />}
      </div>
    </div>
  );
};

export default PathPanel;
