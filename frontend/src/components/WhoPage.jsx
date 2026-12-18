import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useCoversHidden } from '../coversHidden';
import { useHidden, veilOf } from '../hiddenTags';
import { layersDepth, useLayer } from '../layers';
import { picUrl, useCastTable, useScreen } from '../peopleData';
import { personStats } from '../heroineStats';
import { byAlbum, costarsOf, factsShown, keyFrameOf, mannerShown, momentsWith, numsOf, genderKey } from '../peopleView';
import { IconChevronLeft, IconClose, IconFilm, IconPlay } from './icons';
import PeopleFace from './PeopleFace';
import UnlockHint from './UnlockHint';
import { NextRow, PageAbout, PageGrid, PageMoments, PageNums, PageWhere } from './WhoBlocks';
import { galleryUrl } from '../apiUrl';

// «Её страница» (вариант «разделы»): окно поверх окна игры. Шапка — главный кадр (нажатие — его сцена), имя, числа, «Смотреть подряд»
// и «Дальше с ней»; под шапкой липкая полоса разделов «Сцены / О ней / Где встретить» (←/→ с клавиатуры). Галерея и плеер открываются
// поверх страницы, а она остаётся под ними на том же разделе и прокрутке: закрыли — страница на месте. Плитка с замком и «Дальше с ней» —
// лист «Как открыть сцену» у нажатого. Владелец меняет главный кадр режимом выбора («Сменить кадр» под кадром): на картинках ничего не
// лежит, Escape выходит из режима, а не со страницы. Телефон — во весь экран, сверху «‹ Кто есть кто»; лёжа — кадр слева, разделы в
// шапке справа и прилипают к верху при прокрутке. Страница — портал в body, вне контейнера библиотеки: H и сворачивание
// (useCoversHidden) она слушает сама, как галерея. words — отметка перевода мест и условий из ответа списка (PeoplePanel): по ней «Дальше
// с ней» спрашивает заново. Имена условий и чисел, переведённые «Кто есть кто», под замком решает met — кто из людей встречен
const imageUrl = (id, f) => galleryUrl(id, 'image', f);
const SECS = ['scenes', 'about', 'where'];

export default function WhoPage({ game, p, byId, t, lock, owner, scenes, words = 0, moments = null, onClose, onGallery, onScene, onMoment = null, onMain, showToast }) {
  const P = t.people;
  const Q = P.page;
  const hid = useHidden();
  const covered = useCoversHidden();
  const screen = useScreen();
  const ref = useRef(null);
  const scrollRef = useRef(null);
  const secsRef = useRef(null);
  const [sec, setSec] = useState('scenes');
  const [withId, setWithId] = useState('');
  const [picking, setPicking] = useState(false);
  const [stuck, setStuck] = useState(false);
  // Лист «Как открыть сцену»: { ev, anchor } — у плитки с замком или у строки «Дальше с ней»
  const [hint, setHint] = useState(null);
  // Главный кадр: выбор владельца с сервера (scenes.main); после нажатия — он же, пока не пришёл новый ответ (undefined — как на сервере)
  const [mainSet, setMainSet] = useState(undefined);
  useLayer(ref, onClose, { focus: '.wh-close, .wh-back' });
  // Escape в режиме выбора — только выход из режима: страница остаётся (layers.js пропускает обработанный Escape). Слушаем документ, а не
  // страницу: после «Вернуть по умолчанию» кнопка исчезает, и фокус уходит из страницы. Но только пока страница — верхний слой: галерея
  // или плеер поверх неё («Её сцены», главный кадр) закрываются своим Escape, а режим под ними остаётся. Открыт лист «Как открыть» — Escape его
  useEffect(() => {
    if (!picking || hint) return undefined;
    const depth = layersDepth();
    const esc = (e) => { if (e.key === 'Escape' && !e.defaultPrevented && layersDepth() <= depth) { e.preventDefault(); setPicking(false); } };
    document.addEventListener('keydown', esc, true);
    return () => document.removeEventListener('keydown', esc, true);
  }, [picking, hint]);
  // Лёжа разделы стоят в шапке справа от кадра; прокрутили так, что они прилипли к верху, — полоса во всю ширину (класс stuck)
  useEffect(() => {
    const box = scrollRef.current;
    const bar = secsRef.current;
    if (!box || !bar || screen !== 'land') return undefined;
    const on = () => setStuck(box.scrollTop > 0 && bar.getBoundingClientRect().top - box.getBoundingClientRect().top < 1);
    box.addEventListener('scroll', on, { passive: true });
    return () => box.removeEventListener('scroll', on);
  }, [screen]);
  const gender = genderKey(p);
  const met = (id) => !!byId.get(id)?.met;
  const rows = scenes ? scenes.rows : p.strip || [];
  const table = useCastTable(game.id, true);
  const costars = costarsOf(p, [...byId.values()], rows, table, { lock });
  const wanted = withId ? rows.filter((s) => costars.of.get(s.k)?.has(withId)) : rows;
  const tiles = byAlbum(wanted);
  const main = mainSet !== undefined ? mainSet : scenes?.main || null;
  const key = keyFrameOf(rows, scenes?.cg, { lock, main });
  const cast = p.cast || [];
  const nums = numsOf(p, scenes, wanted, { lock, filtered: !!withId });
  const chips = costars.chips.filter((x) => byId.has(x.id) && (!lock || byId.get(x.id).met));
  const stand = p.tall || (p.face ? p.stand || p.pic : null);
  const standU = stand && (lock ? stand.u0 || (!stand.spoil && stand.u) : stand.u);
  const subtitle = p.lead ? P.lead[gender] : p.role;
  const desk = screen === 'desk';
  // Разделы: «О ней» — если есть что сказать, «Где встретить» — если сервер знает её места
  const later = factsShown(p.full, lock);
  const hasAbout = p.start.length > 0 || later.shown.length > 0 || later.hidden > 0 || !!mannerShown(p, lock) || !!p.profile
    || personStats(game, p, t.lang_id).length > 0 || (!!onMoment && momentsWith(moments, p).length > 0);
  const secs = SECS.filter((k) => k === 'scenes' || (k === 'about' ? hasAbout : scenes?.where?.length > 0));
  const current = secs.includes(sec) ? sec : 'scenes';
  // Подпись под кадром: кто ещё в этой сцене и сколько в ней кадров — не кнопка, а текст. Под замком — только встреченные, как у чипов:
  // найденная сцена не выдаёт по имени того, кого человек ещё не встретил
  const keyWho = key ? [...(costars.of.get(key.k) || [])].map((id) => byId.get(id)).filter((q) => q && (!lock || q.met)).map((q) => q.name).slice(0, 2) : [];
  const keyN = key ? (scenes?.cg || []).filter((x) => x.k === key.k).length : 0;
  const canPick = owner && !!key && rows.some((s) => !(lock && s.f === false) && s.c && !s.v);
  const setKey = async (frame) => {
    const r = await onMain(p.id, frame);
    if (!r) { showToast?.(t.err_net, 'error'); return; }
    setMainSet(r.main);
    showToast?.(frame ? Q.key_done : Q.key_reset_done, 'success');
  };
  const startPick = () => {
    setPicking(true);
    setSec('scenes');
    setWithId('');
  };
  const open = (s, locked, el) => {
    if (picking) {
      if (!locked && s.c && !s.v) setKey({ f: s.c, k: s.k });
      return;
    }
    // Замок: сцена со своим событием — «Как открыть» у плитки; гость альбома (события нет) — галерея с ней, как раньше. Раскрытому вручную
    // невстреченному условия — спойлер (как и «Дальше с ней»), поэтому ему тоже галерея
    if (locked && s.ev && (!lock || p.met)) { setHint({ ev: s.ev, anchor: { current: el } }); return; }
    onGallery(locked ? { cast, pid: p.id } : { cast, row: s.k, pid: p.id });
  };
  const onSecsKey = (e) => {
    const at = secs.indexOf(current);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = secs[(to + secs.length) % secs.length];
    setSec(next);
    secsRef.current?.querySelector(`[data-sec="${next}"]`)?.focus();
  };
  // «Смотреть подряд» играет то, что видно в сетке: с чипом «с кем» — только сцены, где они вместе (keys — ключи плиток сетки). Числа шапки
  // («1 сцена») и кнопка так говорят одно и то же
  const play = (nums.found > 0 || !lock) && nums.scenes > 0 && (
    <button type="button" className="gallery-play" onClick={() => onGallery({ cast, play: true, pid: p.id, ...(withId ? { keys: wanted.map((s) => s.k) } : {}) })}><IconPlay /><span className="tool-label">{Q.play}</span></button>
  );
  const cells = [[nums.scenes, Q.stat_scenes(nums.scenes)], ...(lock ? [[nums.found, Q.stat_found]] : []), ...(nums.cg != null ? [[nums.cg, lock ? Q.stat_cg_found : Q.stat_cg]] : [])];
  return createPortal(
    <div className={`wh-over${covered ? ' covers-hidden' : ''}`} onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} className={`wh-page ${screen}`} role="dialog" aria-modal="true" aria-label={Q.label(p.name)} tabIndex={-1}>
        {desk
          ? <button type="button" className="wh-close" onClick={onClose} aria-label={Q.close}><IconClose /></button>
          : <div className="wh-page-top"><button type="button" className="wh-back" onClick={onClose}><IconChevronLeft />{Q.back}</button></div>}
        <div ref={scrollRef} className="wh-page-scroll">
          <div className={`wh-head${key ? '' : ' nokey'}${desk && standU ? ' tall' : ''}`}>
            {key && (
              <div className="wh-keybox">
                {/* Главный кадр — его сцена в плеере поверх страницы. Кадр сцены с тегом из «Размывать» (других открытых нет) закрыт до «Показать» */}
                <button type="button" className="wh-key" aria-label={Q.key_play} onClick={() => onGallery({ cast, row: key.k, pid: p.id })}
                  {...veilOf(hid, key.v, `scene:${game.id}:${key.k}`, t)}>
                  <img src={imageUrl(game.id, key.f)} alt="" />
                </button>
                <div className="wh-keycap">
                  <span>{Q.key_cap(keyWho.join(Q.key_and), keyN)}</span>
                  {canPick && !picking && <button type="button" className="wh-link" onClick={startPick}>{Q.key_pick}</button>}
                </div>
              </div>
            )}
            <div className="wh-id">
              <div className="wh-idline">
                {desk && !standU && <PeopleFace game={game} person={p} noSpoil={lock} size="md" t={t} />}
                <div className="wh-nameblock">
                  <h3>{p.name}</h3>
                  {subtitle && <span className="wh-role">{subtitle}</span>}
                </div>
              </div>
              <div className="wh-srow">
                <div className="wh-stats">{cells.map(([n, label]) => <div key={label} className="wh-stat"><b>{n}</b><span>{label}</span></div>)}</div>
                {play}
              </div>
              <NextRow game={game} p={p} rows={rows} t={t} lock={lock} met={met} words={words} onOpen={(ev, el) => setHint({ ev, anchor: { current: el } })} />
            </div>
            {desk && standU && <span className="wh-tall" role="img" aria-label={Q.stand}><img src={picUrl(game.id, standU)} alt="" loading="lazy" /></span>}
          </div>
          <div ref={secsRef} className={`wh-secs${stuck ? ' stuck' : ''}`} role="tablist" aria-label={Q.secs_label} onKeyDown={onSecsKey}>
            {secs.map((k) => (
              <button key={k} type="button" role="tab" data-sec={k} aria-selected={current === k} tabIndex={current === k ? 0 : -1} className={`wh-sec${current === k ? ' on' : ''}`} onClick={() => setSec(k)}>
                {k === 'about' ? Q.secs.about[gender] : Q.secs[k]}
              </button>
            ))}
          </div>
          <div className="wh-body" role="tabpanel">
            {current === 'scenes' && (
              <>
                {picking && (
                  <div className="wh-pickbar" role="status">
                    <span>{Q.key_pick_hint}</span>
                    {main && <button type="button" className="wh-link" onClick={() => setKey(null)}>{Q.key_reset}</button>}
                    <button type="button" className="meta-status-btn" onClick={() => setPicking(false)}>{Q.key_pick_done}</button>
                  </div>
                )}
                <div className="wh-withrow">
                  {chips.length > 0 && !picking ? (
                    <div className="wh-with" role="group" aria-label={Q.with_label}>
                      <button type="button" className={`chip face-less${withId ? '' : ' active'}`} aria-pressed={!withId} onClick={() => setWithId('')}>{Q.all}<span className="n">{scenes?.total ?? p.scenes}</span></button>
                      {chips.map((x) => (
                        <button key={x.id} type="button" className={`chip${withId === x.id ? ' active' : ''}`} aria-pressed={withId === x.id} onClick={() => setWithId(withId === x.id ? '' : x.id)}>
                          <PeopleFace game={game} person={byId.get(x.id)} noSpoil={lock} size="xs" />{byId.get(x.id).name}<span className="n">{x.n}</span>
                        </button>
                      ))}
                    </div>
                  ) : <span className="wh-grow" />}
                  <button type="button" className="wh-galbtn" onClick={() => onGallery({ cast, pid: p.id })}><IconFilm />{Q.scenes_btn[gender]}</button>
                </div>
                {scenes === null && <p className="whois-note" role="status">{Q.loading}</p>}
                {/* Сцены страницы не пришли — плитки из ленты списка (не все), и об этом сказано */}
                {scenes === false && <p className="whois-note warn" role="status">{Q.failed}</p>}
                {lock && nums.found === 0 && !withId && rows.length > 0 && <p className="wh-empty">{Q.key_empty[gender]}</p>}
                {!rows.length && scenes !== null && <p className="whois-note">{Q.none}</p>}
                <PageGrid key={withId} game={game} tiles={tiles} t={t} lock={lock} hid={hid} cols={screen === 'phone' ? 2 : 5} picking={picking} mainK={key?.k} onOpen={open} />
              </>
            )}
            {current === 'about' && (
              <div className="wh-about-grid">
                <PageAbout p={p} t={t} lock={lock} onScene={onScene} />
                <div className="wh-aside">
                  <PageNums game={game} p={p} t={t} lock={lock} met={met} />
                  <PageMoments game={game} p={p} t={t} moments={moments} onMoment={onMoment} />
                </div>
              </div>
            )}
            {current === 'where' && <PageWhere t={t} lock={lock} where={scenes?.where} first={scenes?.first} />}
          </div>
        </div>
      </div>
      {hint && <UnlockHint game={game} ev={hint.ev} anchor={hint.anchor} t={t} lock={lock} met={met} onClose={() => setHint(null)} />}
    </div>,
    document.body,
  );
}
