import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLayer } from '../layers';
import { useClosing } from '../useClosing';
import { etaText } from '../pictureQueue';
import { IconChevronRight, IconClose, IconEyeOff, IconMonitor, IconServer } from './icons';
import { galleryUrl } from '../apiUrl';

// «Очередь разбора» в «Настройках → Разбор» (api/src/services/pictureQueue.js, маршрут GET /api/pictures/queue — только владелец):
// лента кадров под строкой состояния, по нажатию — окно с сеткой по играм. Миниатюры сервер не создаёт: у кадра флаг thumb,
// нет её — плитка пустая. Скрытое «Не показывать» приходит уже размеченным: veil 'gone' — значок вместо кадра, 'blur' — размыто
const thumb = (game, file) => galleryUrl(game, 'thumb', file);
const KIND_ORDER = ['tags', 'embeds', 'faces', 'scenes', 'prep'];

const kindsText = (Q, kinds = []) => {
  const names = KIND_ORDER.filter((k) => kinds.includes(k)).map((k) => Q.kinds[k]);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} ${Q.and} ${names.at(-1)}` : names[0] || '';
};

// Кадр: state — done | work | wait. Скрытый — значок в пунктирной рамке или размытие; без миниатюры — пустая плитка
const Tile = ({ f, state, big = false, server = false, Q }) => {
  const cls = `pq-t ${state}${big ? ' big' : ''}`;
  const badge = server ? <span className="pq-on" title={Q.on_server}><IconServer /></span> : null;
  if (f?.veil === 'gone') return <span className={`${cls} gone`}><IconEyeOff />{badge}</span>;
  if (!f?.thumb) return <span className={`${cls} blank`}>{badge}</span>;
  return <span className={`${cls}${f.veil ? ' veil' : ''}`}><img src={thumb(f.game, f.file)} alt="" decoding="async" />{badge}</span>;
};

const Bar = ({ done, total }) => <span className="pq-bar"><i style={{ width: `${total ? Math.min(100, (100 * done) / total) : 0}%` }} /></span>;

const gameName = (Q, g) => (g.hidden ? Q.hidden_game : g.name);

// Кто сейчас считает: «Помощник Игровой ПК взял 12» (кадры в его арендах: считает он несколько сразу, остальные ждут у него)
// и «Этот сервер в работе 1»
const Who = ({ q, Q, lang, className }) => {
  const n = (x) => x.toLocaleString(lang);
  const helpers = (q.helpers || []).filter((h) => q.by?.[h.id] > 0);
  if (!helpers.length && !q.by?.server) return null;
  return (
    <div className={className}>
      {helpers.map((h) => (
        <span key={h.id} className="pq-where" data-where="helper"><IconMonitor /><span>{Q.helper}</span>{' '}<b>{h.name}</b>{' '}<span>{Q.took(n(q.by[h.id]))}</span></span>
      ))}
      {q.by?.server > 0 && <span className="pq-where" data-where="server"><IconServer /><b>{Q.server}</b>{' '}<span>{Q.busy(n(q.by.server))}</span></span>}
    </div>
  );
};

const Fold = ({ label, count, open, onClick, id }) => (
  <button type="button" className={`pq-fold${open ? ' open' : ''}`} aria-expanded={open} aria-controls={id} onClick={onClick}>
    <IconChevronRight /><span>{label}</span>{' '}<span className="n">{count}</span>
  </button>
);

const GameList = ({ games, Q, lang, id }) => (
  <ul className="pq-list" id={id}>
    {games.map((g, i) => (
      <li key={g.id || `h${i}`} className={g.now ? 'now' : ''}>
        <span className="nm">{gameName(Q, g)}</span>
        {g.total != null && <span className="num">{g.done.toLocaleString(lang)} / {g.total.toLocaleString(lang)}</span>}
        {g.total != null && <Bar done={g.done} total={g.total} />}
      </li>
    ))}
  </ul>
);

// Кадр в работе — у своей игры. Скрытый «убирать» (по игре или по тегу кадра) приходит без игры: такие — к текущей, как и готовые
// (сопоставить их не с чем, а показать игру нельзя)
const ofGame = (f, id) => f.game === undefined || f.game === id;

// Окно «Очередь разбора»: текущая игра — готовые, в работе, следующие; две ждущие — их первыми кадрами без ответа; кадры в работе
// у других игр (векторы на следующей, лица, распознавание) — в группах своих игр; остальные игры и готовые этим проходом — списками
// под строкой. Поверх окна настроек, через портал
const QueueWindow = ({ t, lang, q, onClose: leave }) => {
  const Q = t.set_pictures.queue;
  const ref = useRef(null);
  const [more, setMore] = useState(false);
  const [done, setDone] = useState(false);
  // Закрывается коротким уходом, а не за кадр (motion.css)
  const [closing, onClose] = useClosing(leave);
  useLayer(ref, onClose, { focus: '.pq-close' });
  const n = (x) => x.toLocaleString(lang);
  const now = q.games.find((g) => g.now);
  const waiting = q.games.filter((g) => !g.now);
  const lead = waiting.slice(0, 2);
  const rest = waiting.slice(2);
  // Готовые — кадры текущей игры (скрытые «убирать» без названия игры — тоже: они всё равно её)
  const past = (now ? q.recent.filter((f) => f.veil === 'gone' || f.game === now.id) : []).slice(0, 9).reverse();
  const mine = now ? q.work.filter((f) => ofGame(f, now.id)) : [];
  const nowWork = q.workNow ?? mine.length;
  // «ещё N» у текущей: не готово, не в работе и не среди показанных следующих; плюс её кадры в работе сверх показанных
  const tilesLeft = now && now.total != null ? Math.max(0, now.total - now.done - nowWork - q.next.length) : 0;
  const extra = Math.max(0, nowWork - mine.length);
  const left = q.work.filter((f) => !now || !ofGame(f, now.id));
  // У скрытой ждущей игры в «убирать» нет id, а у скрытых кадров — игры: их не сопоставляем
  const workOf = (id) => (id === undefined ? [] : left.filter((f) => f.game === id));
  // Кадры в работе у игр, которых нет ни среди текущей, ни среди двух ждущих, — группой на игру, по порядку кадров
  const others = [];
  for (const f of left) {
    if (f.game !== undefined && lead.some((g) => g.id === f.game)) continue;
    const key = f.game ?? 'hidden';
    const g = others.find((x) => x.key === key) || others[others.push({ key, name: f.name, hidden: f.hidden || f.game === undefined, frames: [] }) - 1];
    g.frames.push(f);
  }
  const group = (g, tiles, tail, isNow, key) => (
    <div className={`pq-group${isNow ? ' now' : ''}`} key={key}>
      <div className="pq-head"><span className="pq-name">{gameName(Q, g)}</span>{g.total != null && <span className="pq-num">{n(g.done)} / {n(g.total)}</span>}</div>
      <div className="pq-grid">{tiles}{tail > 0 && <span className="pq-t more">{Q.more(n(tail))}</span>}</div>
    </div>
  );
  const workTiles = (list, prefix) => list.map((f, i) => <Tile key={`${prefix}${i}`} f={f} state="work" server={f.where === 'server'} Q={Q} />);
  return createPortal(
    <div className={`modal-overlay active pop confirm-overlay${closing ? ' closing' : ''}`} onClick={onClose}>
      <div ref={ref} className="confirm-box pq-win" role="dialog" aria-modal="true" aria-labelledby="pq-title" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <div className="pq-top">
          <div>
            <h2 id="pq-title" className="confirm-title">{Q.title}</h2>
            <p className="pq-sub">{Q.left(n(q.left), etaText(t.set_pictures, q.eta))}</p>
          </div>
          <button type="button" className="modal-close pq-close" onClick={onClose} aria-label={t.close}><IconClose /></button>
        </div>
        <div className="pq-legend">
          <span><span className="pq-t done blank" />{Q.done}</span>
          <span><span className="pq-t work blank" />{Q.work}</span>
          <span><span className="pq-t wait blank" />{Q.wait}</span>
          <span><span className="pq-t work blank"><span className="pq-on"><IconServer /></span></span>{Q.on_server}</span>
        </div>
        <Who q={q} Q={Q} lang={lang} className="pq-who" />
        {now && group(now, [
          ...past.map((f, i) => <Tile key={`d${i}`} f={f} state="done" Q={Q} />),
          ...workTiles(mine, 'w'),
          ...q.next.map((f, i) => <Tile key={`n${i}`} f={f} state="wait" Q={Q} />),
        ], tilesLeft + extra, true, 'now')}
        {lead.map((g, gi) => {
          const busy = workOf(g.id);
          const frames = (g.frames || []).filter((f) => f.file === undefined || !busy.some((w) => w.file === f.file)).slice(0, 8);
          // «ещё N» — кадры игры без ответа сверх показанных, а не все её кадры
          const tail = g.total != null ? Math.max(0, g.total - g.done - busy.length - frames.length) : 0;
          return group(g, [...workTiles(busy, 'w'), ...frames.map((f, i) => <Tile key={i} f={f} state="wait" Q={Q} />)], tail, false, `l${gi}`);
        })}
        {others.map((g, gi) => group(g, workTiles(g.frames, 'w'), 0, false, `o${gi}`))}
        <div className="pq-folds">
          {rest.length > 0 && <Fold label={Q.more_games} count={n(Math.max(rest.length, q.gamesCount - 1 - lead.length))} open={more} onClick={() => setMore((v) => !v)} id="pq-more" />}
          {more && <GameList games={rest} Q={Q} lang={lang} id="pq-more" />}
          {q.finishedCount > 0 && <Fold label={Q.finished} count={n(q.finishedCount)} open={done} onClick={() => setDone((v) => !v)} id="pq-done" />}
          {done && (
            <ul className="pq-list pq-finished" id="pq-done">
              {q.finished.map((g, i) => <li key={g.id || `f${i}`}><span className="nm">{gameName(Q, g)}</span>{g.total != null && <span className="num">{n(g.total)}</span>}</li>)}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
};

// Лента: готовые, текущий в золотой рамке (за ним тонкие рамки — в работе ещё несколько), следующие приглушены
const PictureQueue = ({ t, lang, q }) => {
  const Q = t.set_pictures.queue;
  const [win, setWin] = useState(false);
  const [open, setOpen] = useState(false);
  if (!q) return null;
  const now = q.games.find((g) => g.now);
  const cur = q.work[0];
  const past = q.recent.slice(0, 4).reverse();
  const next = q.next.slice(0, 4);
  const what = cur ? kindsText(Q, cur.kinds) : '';
  // Подпись — игра кадра в рамке: обычно текущая, но в работе может быть и другая (лица, векторы на следующей игре)
  const shown = cur && (cur.name || cur.hidden) ? cur : now;
  return (
    <div className="pq" data-queue="strip">
      <button type="button" className="pq-strip" aria-label={Q.open} onClick={() => setWin(true)}>
        <span className="pq-side past">{past.map((f, i) => <Tile key={`${f.game}${f.file}${i}`} f={f} state="done" Q={Q} />)}</span>
        <span className="pq-now">
          {q.workTotal > 2 && <span className="stack s2" />}
          {q.workTotal > 1 && <span className="stack s1" />}
          <Tile f={cur} state="work" big server={cur?.where === 'server'} Q={Q} />
        </span>
        <span className="pq-side next">{next.map((f, i) => <Tile key={`${f.game}${f.file}${i}`} f={f} state="wait" Q={Q} />)}</span>
      </button>
      <div className="pq-cap">
        {shown && <span className="pq-game">{gameName(Q, shown)}{what && <> — <span className="pq-kinds">{what}</span></>}</span>}
        <Who q={q} Q={Q} lang={lang} className="pq-who" />
      </div>
      {q.gamesCount > 0 && <Fold label={Q.games} count={q.gamesCount.toLocaleString(lang)} open={open} onClick={() => setOpen((v) => !v)} id="pq-games" />}
      {open && <GameList games={q.games} Q={Q} lang={lang} id="pq-games" />}
      {win && <QueueWindow t={t} lang={lang} q={q} onClose={() => setWin(false)} />}
    </div>
  );
};

export default PictureQueue;
