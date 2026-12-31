import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLayer } from '../layers';
import { useKeydown } from '../useKeydown';
import { useCoversHidden } from '../coversHidden';
import { confirmDialog } from '../confirm';
import { formatPlaytime } from '../formatUnits';
import { IconCheck, IconChevronLeft, IconChevronRight, IconClose, IconDownload, IconEdit, IconImage, IconLock, IconPlay, IconRewind, IconSave, IconSelect, IconSend, IconStarLine, IconStarSolid, IconTrash } from './icons';
import StateView from './StateView';
import { runsVary } from '../pathRuns';
import MetaLine from './MetaLine';
import { markUrl } from '../apiUrl';
import StatLine from './StatLine';
import RewindShelf from './RewindShelf';
import SavesShelf from './SavesShelf';
import { momentStatNames, statsOfMoment } from '../heroineStats';
import { firstShelf, shelvesOf, whyTitle } from '../momentShelves';

// Вкладка «Моменты» в окне игры: что запомнили в самой игре (rpg-fixes, setupSceneMarks; хранит utils/marks.js) и сейвы игры.
// Три полки вкладками, у каждой своя роль:
//   «Мои моменты» — свои (P на компьютере, кнопка «Момент» на телефоне, «Оставить» в перемотке): кадры по дням, не стираются,
//                   можно подписать; счётчик «143 из 200», «Выбрать» нескольких и «Убрать» с «Вернуть» в той же строке;
//   «Перемотка»   — точки, которые игра ставит сама, рядами по прохождениям (RewindShelf);
//   «Сейвы игры»  — слоты самой игры (SavesShelf).
// Кадры без состояния (снимок в бою или в меню) — внизу «Моих» отдельной свёрнутой полкой: играть с них нельзя.
// Нажатие на момент открывает кадр целиком: играть отсюда, подписать, убрать; на телефоне — страницей во весь экран.
// «Убрать» кладёт в корзину сервера (30 дней), «Вернуть» достаёт обратно — поэтому подтверждение одно, а не на каждый кадр
const api = (id, rest = '') => `/api/marks/${encodeURIComponent(id)}${rest}`;
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

const dayKey = (at) => new Date(at).toDateString();

function dayLabel(at, t, lang) {
  const d = new Date(at);
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return t.shots_today;
  if (d.toDateString() === yesterday.toDateString()) return t.shots_yesterday;
  return d.toLocaleDateString(lang, { day: 'numeric', month: 'long', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
}

const timeOf = (at, lang) => new Date(at).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });

const days = (list) => {
  const out = [];
  for (const m of list) {
    const last = out[out.length - 1];
    if (last && last.key === dayKey(m.at)) last.items.push(m);
    else out.push({ key: dayKey(m.at), at: m.at, items: [m] });
  }
  return out;
};

// Сколько занято: 20 клеток, каждая — двадцатая часть лимита; у самого лимита (с 90%) клетки теплеют
const Meter = ({ n, limit, t }) => (
  <span className={`shots-meter${n >= limit * 0.9 ? ' near' : ''}`}>
    <span className="shots-meter-cells" aria-hidden="true">
      {Array.from({ length: 20 }, (_, k) => {
        const v = n - k * (limit / 20);
        return <i key={k} className={v >= limit / 20 ? 'f' : v > 0 ? 'h' : ''} />;
      })}
    </span>
    <span><b>{n}</b> {t.shots_of} {limit}</span>
  </span>
);

// onCover — обложка у игры одна на всех: ставит её владелец, у остальных людей кнопки нет
// onHistory — «История сейвов» (внизу полки «Сейвы игры»)
// start — с какой полки открыть (кнопка «Сейвы» на главной — 'saves'); не задана — первая, где что-то есть: «Мои», если они есть
const ShotsPanel = ({ game, t, lang, shots, start = null, notify, onPlay, onCover, onHistory, onSend }) => {
  const { items: got, slots, limit, shotsLimit, failed, reload } = shots;
  // Место момента — на языке интерфейса, если сервер его знает (routes/marks.js, mapTr); подпись, равная месту, — тоже
  const items = got && got.map((m) => {
    const place = m.mapTr?.[lang];
    return place ? { ...m, map: place, label: m.label === m.map ? place : m.label } : m;
  });
  const [shelf, setShelf] = useState(start);       // 'mine' | 'rewind' | 'saves'; null — первая, где что-то есть
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState(() => new Set());
  const [framesOpen, setFramesOpen] = useState(false);
  const [rw, setRw] = useState(null);              // выбранная точка перемотки
  const [view, setView] = useState(null);          // { list: 'own' | 'pictures' | 'rewind', at }
  const [editing, setEditing] = useState(null);    // подпись открытого кадра
  const [undo, setUndo] = useState(null);          // { ids, moments, frames } — только что убранное: «Вернуть»
  const [busy, setBusy] = useState('');
  const viewRef = useRef(null);
  // Кадр целиком рисуется в body, вне контейнера с covers-hidden (клавиша H): размывает себя сам
  const hidden = useCoversHidden();
  const touch = useRef(null);

  const sh = shelvesOf(items, slots);
  const { own, saves, rewind, pictures } = sh;
  const cur = shelf || firstShelf(sh);
  // Состояние героини у моментов (api/src/utils/heroineStats.js): названия те же, что в окне игры
  const statNames = momentStatNames(game, own);
  // «Прохождение N» у момента — когда среди них несколько разных
  const runs = runsVary([...own, ...pictures], (m) => m.run);
  const list = view ? (view.list === 'rewind' ? rewind : view.list === 'pictures' ? pictures : own) : [];
  // Удалили открытый — на месте следующего; список кончился — просмотр закрыт
  const at = view && list.length ? Math.min(view.at, list.length - 1) : -1;
  const current = at >= 0 ? list[at] : null;

  const close = () => { setView(null); setEditing(null); };
  const go = (d) => setView((v) => (v && list.length ? { ...v, at: (at + d + list.length) % list.length } : v));
  useLayer(viewRef, close, { active: !!current, focus: 'self' });
  useKeydown((e) => {
    if (!current || editing) return;
    if (e.key === 'ArrowRight') go(1);
    else if (e.key === 'ArrowLeft') go(-1);
  });

  const act = async (name, work) => {
    setBusy(name);
    try { await work(); } catch { notify(t.shots_failed, 'error'); }
    setBusy('');
  };
  // Кадр открыли кнопкой «Подписать» — поле подписи сразу, но после того, как окно кадра заняло фокус (useLayer): иначе фокус
  // ушёл бы с поля, и подпись закрылась бы, не начавшись
  const editFrom = (list, i, m) => {
    setView({ list, at: i });
    setTimeout(() => setEditing(m.label || ''), 0);
  };
  const play = (m) => { close(); onPlay({ mark: m.id }); };
  const keep = (m) => act('keep', async () => {
    const r = await fetch(api(game.id, `/${m.id}/keep`), { method: 'POST' });
    if (r.status === 409) { notify(t.shots_full, 'error'); return; }
    if (!r.ok) throw new Error(String(r.status));
    notify(t.shots_kept);
    close();
    setRw(null);
    reload();
  });
  // Обложка — тот же путь, что «Своя обложка» в «Изменить» (routes/games.js): кадр уходит файлом
  const cover = (m) => act('cover', async () => {
    const blob = await fetch(markUrl(game.id, m.id, 'shot')).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))));
    const form = new FormData();
    form.append('cover', blob, 'shot.jpg');
    const r = await fetch(`/api/games/${encodeURIComponent(game.id)}/cover`, { method: 'POST', body: form });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || String(r.status));
    onCover(data.coverPath);
    notify(t.shots_cover_done);
  });
  const rename = (m, label) => act('rename', async () => {
    setEditing(null);
    if (label.trim() === (m.label || '')) return;
    const r = await fetch(api(game.id, `/${m.id}`), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label }) });
    if (!r.ok) throw new Error(String(r.status));
    reload();
  });
  // Убрать один или несколько: одно подтверждение, потом в корзину сервера и «Вернуть» в строке инструментов
  const remove = async (ms) => {
    const one = ms.length === 1 ? ms[0] : null;
    if (!(await confirmDialog({
      title: one ? (one.save ? t.shots_remove_moment : t.shots_remove_shot) : t.shots_remove_many(ms.length),
      text: one ? one.label || one.map || '' : '', confirmLabel: t.shots_remove, danger: true,
    }))) return;
    await act('remove', async () => {
      const r = await post(api(game.id, '/remove'), { ids: ms.map((m) => m.id) });
      if (!r.ok) throw new Error(String(r.status));
      const d = await r.json().catch(() => ({}));
      const gone = new Set(Array.isArray(d.removed) ? d.removed : ms.map((m) => m.id));
      const done = ms.filter((m) => gone.has(m.id));
      // Второе «Убрать» подряд не стирает возможность вернуть первое: пока строка открыта, убранное складывается
      setUndo((u) => ({ ids: [...(u?.ids || []), ...gone], moments: (u?.moments || 0) + done.filter((m) => m.save).length, frames: (u?.frames || 0) + done.filter((m) => !m.save).length }));
      // Полку держим, где были: список перечитается, своих может не остаться, и «первая с чем-то» увела бы на другую — без «Вернуть»
      setShelf(cur);
      setPicked(new Set());
      setSelecting(false);
      close();
      reload();
    });
  };
  const restore = () => act('restore', async () => {
    const r = await post(api(game.id, '/restore'), { ids: undo.ids });
    const d = await r.json().catch(() => ({}));
    setUndo(null);
    reload();
    // Живых уже 200 — вернуть больше нельзя: сервер отвечает too-many (409, если не вернулось ни одного)
    if (!r.ok || d.failed?.length) notify(r.status === 409 || d.failed?.some((f) => f.error === 'too-many') ? t.shots_restore_full : t.shots_restore_failed, 'error');
  });

  const pickShelf = (key) => { setShelf(key); setSelecting(false); setPicked(new Set()); setRw(null); };
  const togglePick = (m) => setPicked((s) => { const n = new Set(s); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n; });
  const pickedList = [...own, ...pictures].filter((m) => picked.has(m.id));

  // Мимик через 250 мс (StateView), как в остальных окнах: строка мигала на быстром ответе
  if (items === null) return <StateView kind="loading" title={t.shots_loading} />;

  // Кадр моего момента: подпись под кадром (своя подпись — строкой, место и время — мелко), по наведению вместо неё — действия
  // (они в разметке раньше подписи: наложенные, они встают на её место, а не под неё)
  const tile = (m, listName, i, canPlay) => (
    <div key={m.id} className={`shots-item${picked.has(m.id) ? ' on' : ''}`}>
      <button type="button" className="shots-card" aria-pressed={selecting ? picked.has(m.id) : undefined}
        onClick={() => (selecting ? togglePick(m) : setView({ list: listName, at: i }))}>
        {m.thumb || m.full ? <img src={markUrl(game.id, m.id, m.full ? 'shot' : 'thumb')} alt="" loading="lazy" /> : <span className="shots-ph" />}
      </button>
      {!selecting && (
        <div className="shots-act">
          {canPlay && <button type="button" className="save-btn" onClick={() => play(m)}><IconPlay />{t.shots_play}</button>}
          <button type="button" className="shots-act-sq" aria-label={t.shots_rename} data-tip={t.shots_rename} onClick={() => editFrom(listName, i, m)}><IconEdit /></button>
          <button type="button" className="shots-act-sq" aria-label={t.shots_remove} data-tip={t.shots_remove} onClick={() => remove([m])}><IconTrash /></button>
        </div>
      )}
      <div className="shots-cap" onClick={selecting ? () => togglePick(m) : undefined}>
        {selecting && <span className="shots-chk" aria-hidden="true"><IconCheck /></span>}
        <span className="shots-cap-txt">
          <span className={`shots-cap-name${m.label ? '' : ' plain'}`}>{m.label || m.map || '—'}</span>
          <MetaLine as="small" parts={[m.label && m.map && m.map !== m.label ? m.map : '', runs && Number.isInteger(m.run) ? t.saves_run(m.run) : '', timeOf(m.at, lang)]} />
        </span>
      </div>
      {/* Числа героини — под кадром: внизу кадра окно текста игры, поверх него они не читались */}
      {statsOfMoment(m, statNames).length > 0 && <div className="shots-stats"><StatLine list={statsOfMoment(m, statNames, game, lang)} lang={lang} /></div>}
    </div>
  );
  // --n — кадров в дне: короткий день занимает столько же мест в ряду и делит его с соседями (shots.css, .shots-days)
  const dayList = (src, listName) => src.length > 0 && (
    <div className="shots-days">
      {days(src).map((day) => (
        <section key={day.key} className="shots-day" style={{ '--n': day.items.length }}>
          <div className="shots-day-head"><h4>{dayLabel(day.at, t, lang)}</h4><span>{day.items.length}</span></div>
          <div className="shots-grid">{day.items.map((m) => tile(m, listName, src.indexOf(m), !!(m.save && onPlay)))}</div>
        </section>
      ))}
    </div>
  );

  const undoText = undo && (undo.moments && !undo.frames ? t.shots_undo_moments(undo.moments) : undo.frames && !undo.moments ? t.shots_undo_frames(undo.frames) : t.shots_undo_total(undo.moments + undo.frames));
  const tabs = [
    ['mine', IconStarLine, t.shots_shelf_mine, t.shots_shelf_mine_short, own.length],
    ['rewind', IconRewind, t.shots_rewind, t.shots_rewind, rewind.length],
    ['saves', IconSave, t.shots_shelf_saves, t.shots_shelf_saves_short, saves.length],
  ];
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  // Узкий экран: «1 из 143» стоит в полосе сверху страницы кадра, второй раз под подписью не нужно
  const narrow = window.matchMedia('(max-width: 640px)').matches;
  const strip = current && view.list !== 'rewind' ? list.map((m, i) => ({ m, i })).filter((x) => dayKey(x.m.at) === dayKey(current.at)) : [];
  const shelfName = view?.list === 'rewind' ? t.shots_rewind : view?.list === 'pictures' ? t.shots_frames : t.shots_shelf_mine;

  return (
    <div className="shots">
      <div className="shots-shelfbar">
        <div className="shots-seg" role="tablist" aria-label={t.shots_shelves}>
          {tabs.map(([key, Icon, full, short, n]) => (
            <button key={key} type="button" role="tab" aria-selected={cur === key} className={cur === key ? 'on' : ''} onClick={() => pickShelf(key)}>
              <Icon /><span className={`sw sw-full sw-${key}`}>{full}</span><span className={`sw sw-short sw-${key}`}>{short}</span> <span className="n">{n}</span>
            </button>
          ))}
        </div>
        {(cur === 'mine' || undo) && (
          <div className="shots-tools">
            {cur === 'mine' && selecting ? (
              <>
                <span className="shots-sel-n">{t.shots_picked(picked.size)}</span>
                <button type="button" className="shots-danger" disabled={!picked.size || !!busy} onClick={() => remove(pickedList)}><IconTrash />{t.shots_remove}</button>
                <button type="button" className="shots-plain" onClick={() => { setSelecting(false); setPicked(new Set()); }}>{t.shots_cancel}</button>
              </>
            ) : undo ? (
              <div className="shots-undo" role="status">
                <span className="shots-undo-t">{undoText}<small>{t.shots_undo_hint}</small></span>
                <button type="button" className="save-btn" disabled={!!busy} onClick={restore}>{t.shots_restore}</button>
                <button type="button" className="shots-act-sq" aria-label={t.close} onClick={() => setUndo(null)}><IconClose /></button>
              </div>
            ) : (
              <>
                {own.length > 0 && <Meter n={own.length} limit={limit} t={t} />}
                <button type="button" className="meta-status-btn shots-select" disabled={!own.length && !pictures.length} onClick={() => { setSelecting(true); setUndo(null); }}><IconSelect />{t.shots_select}</button>
              </>
            )}
          </div>
        )}
      </div>

      {failed && <p className="shots-wait" role="alert">{t.shots_load_failed}</p>}

      {cur === 'mine' && (
        <>
          <p className="shots-note">{coarse ? t.shots_mine_note_touch : t.shots_mine_note}</p>
          {!failed && own.length === 0 && pictures.length === 0 && <StateView kind="empty" title={rewind.length ? t.shots_empty_own : t.shots_empty} hint={rewind.length ? undefined : (window.matchMedia?.('(pointer: coarse)').matches ? t.shots_empty_hint_touch : t.shots_empty_hint)} />}
          {!failed && own.length === 0 && pictures.length > 0 && <p className="shots-note">{t.shots_empty_own}</p>}
          {dayList(own, 'own')}
          {pictures.length > 0 && (
            <section className="shots-frames">
              <button type="button" className="shots-frames-head" aria-expanded={framesOpen} onClick={() => setFramesOpen((v) => !v)} data-tip={t.shots_frames_hint}>
                <IconChevronRight /><b>{t.shots_frames}</b><span>{pictures.length} {t.shots_of} {shotsLimit}</span>
              </button>
              {framesOpen && <p className="shots-note">{t.shots_frames_hint}</p>}
              {framesOpen && dayList(pictures, 'pictures')}
            </section>
          )}
        </>
      )}
      {cur === 'rewind' && (
        <RewindShelf game={game} t={t} lang={lang} rewind={rewind} sel={rw} busy={busy} onSelect={setRw} onPlay={onPlay} onKeep={keep}
          onOpen={(id) => setView({ list: 'rewind', at: rewind.findIndex((m) => m.id === id) })} />
      )}
      {cur === 'saves' && <SavesShelf game={game} t={t} lang={lang} slots={saves} onPlay={onPlay} onHistory={onHistory} />}

      {current && createPortal(
        <div
          ref={viewRef} className={`gallery-view shots-view${hidden ? ' covers-hidden' : ''}`} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t.modal_tab.shots} onClick={close}
          onTouchStart={(e) => { touch.current = e.touches[0].clientX; }}
          onTouchEnd={(e) => {
            const dx = e.changedTouches[0].clientX - (touch.current ?? e.changedTouches[0].clientX);
            if (Math.abs(dx) > 40 && !editing) { e.preventDefault(); go(dx < 0 ? 1 : -1); }
          }}
        >
          {/* Телефон: полоса сверху — назад на полку, «1 из 143» и стрелки; на компьютере её нет (там крестик и стрелки по краям) */}
          <div className="shots-view-top" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="shots-view-back" onClick={close}><IconChevronLeft />{shelfName}</button>
            <span className="shots-view-pos">{t.shots_position(at + 1, list.length)}</span>
            {list.length > 1 && <>
              <button type="button" className="shots-act-sq" aria-label={t.shelf_prev} onClick={() => go(-1)}><IconChevronLeft /></button>
              <button type="button" className="shots-act-sq" aria-label={t.shelf_next} onClick={() => go(1)}><IconChevronRight /></button>
            </>}
          </div>
          <img key={current.id} src={markUrl(game.id, current.id, current.full ? 'shot' : 'thumb')} alt="" onClick={(e) => { e.stopPropagation(); go(1); }} />
          {list.length > 1 && <>
            <button type="button" className="lightbox-nav prev" aria-label={t.shelf_prev} onClick={(e) => { e.stopPropagation(); go(-1); }}><IconChevronLeft /></button>
            <button type="button" className="lightbox-nav next" aria-label={t.shelf_next} onClick={(e) => { e.stopPropagation(); go(1); }}><IconChevronRight /></button>
          </>}
          <button type="button" className="lightbox-close" aria-label={t.close} onClick={(e) => { e.stopPropagation(); close(); }}><IconClose /></button>
          <div className="shots-view-bar" onClick={(e) => e.stopPropagation()}>
            <div className="shots-view-cap">
              {editing !== null ? (
                <input
                  className="shots-view-input" autoFocus value={editing} maxLength={120} aria-label={t.shots_rename}
                  onChange={(e) => setEditing(e.target.value)} onBlur={() => rename(current, editing)}
                  onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.stopPropagation(); setEditing(null); } }}
                />
              ) : (
                <b>{current.kind === 'auto' ? whyTitle(current, t) : current.label || current.map || '—'}</b>
              )}
              <MetaLine as="small" parts={[current.kind !== 'auto' && current.map && current.map !== current.label ? current.map : '',
                runs && Number.isInteger(current.run) ? t.saves_run(current.run) : '',
                `${dayLabel(current.at, t, lang)}, ${timeOf(current.at, lang)}`,
                formatPlaytime(current.playtime, t) ? t.shots_playtime(formatPlaytime(current.playtime, t)) : '',
                view.list === 'rewind' || narrow ? '' : t.shots_position(at + 1, list.length)]} />
              {statsOfMoment(current, statNames).length > 0 && <StatLine list={statsOfMoment(current, statNames, game, lang)} lang={lang} />}
            </div>
            {strip.length > 1 && (
              <div className="shots-view-strip">
                <span>{dayLabel(current.at, t, lang)} <small>{strip.length}</small></span>
                <div>
                  {strip.map(({ m, i }) => (
                    <button key={m.id} type="button" className={m.id === current.id ? 'on' : ''} aria-label={m.label || m.map || timeOf(m.at, lang)} onClick={() => setView({ ...view, at: i })}>
                      <img src={markUrl(game.id, m.id, m.full ? 'shot' : 'thumb')} alt="" loading="lazy" />
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="shots-view-actions">
              {current.save && onPlay && <button type="button" className="save-btn shots-view-play" disabled={!!busy} onClick={() => play(current)}><IconPlay />{t.shots_play}</button>}
              {current.kind !== 'auto' && <button type="button" className="meta-status-btn" disabled={!!busy} onClick={() => setEditing(current.label || '')}><IconEdit />{t.shots_rename}</button>}
              {current.kind !== 'auto' && <button type="button" className="meta-status-btn" disabled={!!busy} onClick={() => remove([current])}><IconTrash />{t.shots_remove}</button>}
              {current.kind === 'auto' && current.pin && <span className="meta-status-btn subtle shots-pin-note"><IconLock />{t.shots_pin_note}</span>}
              {current.kind === 'auto' && !current.pin && <button type="button" className="meta-status-btn" disabled={!!busy} onClick={() => keep(current)} data-tip={t.shots_keep_hint}><IconStarSolid />{t.shots_keep}</button>}
              {/* Другу — ссылкой на этот момент (не копией): убрали момент — пропал и у него. Точки перемотки не отправляются */}
              {onSend && (current.full || current.thumb) && current.kind !== 'auto' && (
                <button type="button" className="meta-status-btn" disabled={!!busy} data-fm="send-moment" onClick={() => onSend(current)}><IconSend />{t.friendmail.send}</button>
              )}
              {onCover && (current.full || current.thumb) && current.kind !== 'auto' && (
                <button type="button" className="meta-status-btn subtle" disabled={!!busy} onClick={() => cover(current)}><IconImage />{t.shots_cover}</button>
              )}
              {(current.full || current.thumb) && (
                <a className="meta-status-btn subtle" href={markUrl(game.id, current.id, current.full ? 'shot' : 'thumb')} download={`${game.id}-${current.id}.jpg`}><IconDownload />{t.shots_download}</a>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
};

export default ShotsPanel;
