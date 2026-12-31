import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import SceneList from './SceneList';
import SceneView from './SceneView';
import StateView from './StateView';
import { TagPanel, TagPicked } from './PictureTags';
import { PIC_CATS } from '../picCats';
import { IconPlay, IconShuffle, IconSliders, IconTag } from './icons';
import { FiltersSheet } from './FindFilters';
import { useMedia } from '../useMedia';
import { readSpeed, readSpineCover } from '../galleryView';
import { useNoSpoilers } from '../foundScenes';
import { spoilQuery } from '../spoilQuery';
import { useFadeEdges } from '../fadeEdges';
import { galleryUrl } from '../apiUrl';
import { createPortal } from 'react-dom';

// Плиток у игры до «Ещё N сцен» — один ряд, как его сложит .gallery-grid (от 220 px, зазор 12) в колонке, где он стоит: меряем колонку, а не
// окно (в окне 2000 px колонка уже, и второй ряд из двух плиток торчал). На телефоне — два ряда по две
const perRow = (width) => (window.matchMedia('(max-width: 560px)').matches ? 4 : Math.min(12, Math.max(2, Math.floor((width + 12) / 232))));

// Окно «Сцены» без запроса: все сцены библиотеки по играм (сервер: /api/scenes, services/libraryScenes.js). Чипы
// «Сцены» и «Диалоги» — как вкладки галереи игры, «С голосом» и «С анимацией» — отбор; у каждой игры ряд плиток и
// «Ещё N сцен». «Смотреть подряд» и «Вперемешку» — очередь с сервера, сцены идут одна за другой по всей
// библиотеке. Плитка — та сцена, плеер поверх окна; закрыли — снова окно. «Без спойлеров» — общий выбор и замки игр уходят с запросом (spoilQuery.js): сервер не отдаёт
// ненайденные сцены начатых игр ни в списке, ни в очереди; сколько закрыто — строка под счётом.
// putTools — куда положить кнопки раздела на компьютере: в ряд вкладок окна (toolsSlot.js); без окна — на месте
const LibraryScenes = ({ titleOf, t, hidden, lang = 'en', putTools = (node) => node }) => {
  const s = t.scenes_lib;
  const [kind, setKind] = useState('scenes');
  const [voice, setVoice] = useState(false);
  const [anim, setAnim] = useState(false);
  const [noSpoil, setNoSpoil] = useNoSpoilers();
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  const [extra, setExtra] = useState({});      // игра → все строки после «Ещё N сцен»; null — грузятся
  const [play, setPlay] = useState(null);       // { list: [{ game, key, ev, n, title }], at, chain, random, more } — more: «подряд» ещё не кончился
  const [chainAuto, setChainAuto] = useState(false);
  const [speed] = useState(readSpeed);
  const probe = useRef(null);
  const [per, setPer] = useState(0);            // 0 — колонку ещё не измерили, список не просим
  useLayoutEffect(() => {
    const el = probe.current;
    if (!el) return undefined;
    const measure = () => { const n = perRow(el.clientWidth); setPer((was) => (was === n ? was : n)); };
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [tagYes, setTagYes] = useState([]);     // теги панели «Теги»: только сцены с ними…
  const [tagNo, setTagNo] = useState([]);       // …и без этих
  const [tagPanel, setTagPanel] = useState(false);
  const tagBtn = useRef(null);
  const chipsRef = useRef(null);   // чипы: на компьютере рядом с кнопками
  // Телефон: чипы и «Без спойлеров» уходят в лист «Фильтры» (тот же, что в «Найти» и Библиотеке) — над сеткой остаётся один ряд кнопок,
  // первая сцена поднимается с 359 до ~224 px. Лист применяет выбор сразу, «Показать N» его закрывает
  const phone = useMedia('(max-width: 560px)');
  const [sheet, setSheet] = useState(false);
  const query = `kind=${kind}${voice ? '&voice=1' : ''}${anim ? '&anim=1' : ''}${spoilQuery(noSpoil)}${tagYes.map((x) => `&tag=${encodeURIComponent(x)}`).join('')}${tagNo.map((x) => `&no=${encodeURIComponent(x)}`).join('')}`;

  useEffect(() => {
    if (!per) return undefined;
    let alive = true;
    fetch(`/api/scenes?${query}&per=${per}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => { if (alive) { setData({ query, ...d }); setError(false); } }, () => { if (alive) setError(true); });
    return () => { alive = false; };
  }, [query, reload, per]);
  const fresh = data && data.query === query ? data : null;
  const tagN = tagYes.length + tagNo.length;
  const pickTag = (tag) => { setTagYes(tagYes.includes(tag) ? tagYes.filter((x) => x !== tag) : [...tagYes, tag]); setTagNo(tagNo.filter((x) => x !== tag)); };
  const notTag = (tag) => { setTagNo(tagNo.includes(tag) ? tagNo.filter((x) => x !== tag) : [...tagNo, tag]); setTagYes(tagYes.filter((x) => x !== tag)); };
  const resetTags = () => { setTagYes([]); setTagNo([]); };

  const showMore = (id) => {
    setExtra((x) => ({ ...x, [id]: null }));
    fetch(`/api/scenes?${query}&game=${encodeURIComponent(id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setExtra((x) => ({ ...x, [id]: d?.games?.[0] ? { query, rows: d.games[0].rows } : undefined })), () => setExtra((x) => ({ ...x, [id]: undefined })));
  };
  const queue = (random) => {
    fetch(`/api/scenes?${query}&queue=${random ? 'random' : 'order'}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.queue?.length) { setChainAuto(false); setPlay({ list: d.queue, at: 0, chain: true, random: !!random, more: !!d.more, query }); } }, () => {});
  };
  // «Подряд» дошёл до конца порции — следующая порция с сервера, плеер идёт дальше; не пришла — конец
  const nextPart = () => {
    const p = play;
    fetch(`/api/scenes?${p.query}&queue=order&from=${p.list.length}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setPlay(d?.queue?.length ? { ...p, list: [...p.list, ...d.queue], at: p.at + 1, more: !!d.more } : null), () => setPlay(null));
  };

  const chip = (on, label, onClick, count) => (
    <button type="button" className={`chip${on ? ' active' : ''}`} aria-pressed={on} onClick={onClick}>
      {label}{count !== undefined && <span className="chip-count">{count === null ? <span aria-hidden="true" style={{ visibility: 'hidden' }}>000</span> : Number(count).toLocaleString(lang)}</span>}
    </button>
  );
  useFadeEdges(chipsRef, [phone]);
  // Число на кнопке «Фильтры» — только отличия от обычного вида (сцены без отбора); «Без спойлеров» включён у всех по умолчанию и не считается
  const setN = (kind === 'dialogue' ? 1 : 0) + (voice ? 1 : 0) + (anim ? 1 : 0);
  const resetSheet = () => { setKind('scenes'); setVoice(false); setAnim(false); };
  const tools = (
    <div className="gallery-tools">
      {/* Кнопки на месте с первого кадра (бледные, пока ответа нет): ряд не меняет ширину, когда пришли числа */}
      <button type="button" className="gallery-play" disabled={!(fresh?.total > 0)} onClick={() => queue(false)} aria-label={t.scene_list.all}><IconPlay /><span className="tool-label">{t.scene_list.all}</span></button>
      <button type="button" className="gallery-play" disabled={!(fresh?.total > 0)} onClick={() => queue(true)} aria-label={s.shuffle}><IconShuffle /><span className="tool-label">{s.shuffle}</span></button>
      <button ref={tagBtn} type="button" className="gallery-play tag-tool" aria-haspopup="dialog" aria-expanded={tagPanel} aria-pressed={tagN > 0} onClick={() => setTagPanel((on) => !on)} aria-label={t.gallery_tags}>
        <IconTag /><span className="tool-label">{t.gallery_tags}</span>{tagN > 0 && <span className="tag-tool-n">{tagN}</span>}
      </button>
    </div>
  );
  const bar = phone ? (
    <>
      <div className="gallery-lv2 lib-scenes-bar lib-scenes-phone">
        <button type="button" className={`btn2 find-filters-btn lib-scenes-filters${setN ? ' set' : ''}`} aria-haspopup="dialog" aria-expanded={sheet} onClick={() => setSheet(true)}>
          <IconSliders /><span className="filters-label">{t.filters}</span>{setN > 0 && <span className="filters-count">{setN}</span>}
        </button>
        {tools}
      </div>
    </>
  ) : (
    <div className="gallery-lv2 lib-scenes-bar">
      <div ref={chipsRef} className="gallery-tabs" role="group" aria-label={s.filter}>
        {chip(kind === 'scenes', t.gallery_tabs.scenes, () => setKind('scenes'), fresh ? fresh.counts.scenes : null)}
        {chip(kind === 'dialogue', t.gallery_tabs.dialogue, () => setKind('dialogue'), fresh ? fresh.counts.dialogue : null)}
        <span className="lib-scenes-sep" aria-hidden="true" />
        {chip(voice, s.voice, () => setVoice(!voice))}
        {chip(anim, s.anim, () => setAnim(!anim))}
      </div>
      {putTools(tools)}
    </div>
  );

  let state = null;
  if (error) state = <StateView kind="error" title={s.failed} onRetry={() => { setError(false); setReload((n) => n + 1); }} retryLabel={t.retry} />;
  else if (!fresh) state = <StateView kind="loading" title={s.loading} />;
  else if (!fresh.total) state = tagN ? <StateView title={t.gallery_tags_nothing} hint={t.gallery_tags_nothing_hint} /> : voice || anim ? <StateView title={s.none_title} hint={s.none} /> : <StateView title={s.empty_title} hint={s.empty} />;

  const cur = play && play.list[play.at];
  const next = !play?.chain ? null : play.at + 1 < play.list.length ? () => setPlay({ ...play, at: play.at + 1 }) : play.more ? nextPart : null;
  return (
    <>
      <div ref={probe} aria-hidden="true" />
      {bar}
      {phone && sheet && createPortal(
        <FiltersSheet t={t} over count={fresh ? fresh.total : null} applyLabel={fresh ? s.show(t.lines_scenes(fresh.total)) : ''} onApply={() => setSheet(false)} onClose={() => setSheet(false)} onReset={resetSheet}>
          <fieldset className="find-fgroup">
            <legend>{s.show_what}</legend>
            <div className="find-fchips" role="group" aria-label={s.filter}>
              {chip(kind === 'scenes', t.gallery_tabs.scenes, () => setKind('scenes'), fresh ? fresh.counts.scenes : null)}
              {chip(kind === 'dialogue', t.gallery_tabs.dialogue, () => setKind('dialogue'), fresh ? fresh.counts.dialogue : null)}
              {chip(voice, s.voice, () => setVoice(!voice))}
              {chip(anim, s.anim, () => setAnim(!anim))}
            </div>
          </fieldset>
          <label className="catalog-check find-fmine">
            <span>{t.scene_list.nospoil}{noSpoil && fresh?.closed > 0 && <span className="find-fsub">{s.closed_now(t.lines_scenes(fresh.closed))}</span>}</span>
            <input type="checkbox" role="switch" checked={noSpoil} onChange={(e) => setNoSpoil(e.target.checked)} />
          </label>
        </FiltersSheet>, document.body)}
      {tagN > 0 && <TagPicked t={t} picked={tagYes} not={tagNo} count={fresh ? t.lines_scenes(fresh.total) : ''} hidden={fresh?.hidden || data?.hidden || []} onPick={pickTag} onNot={notTag} onReset={resetTags} onHidden={() => setReload((n) => n + 1)} />}
      {tagPanel && data && (
        <TagPanel t={t} anchor={tagBtn} counts={data.tags || []} total={data.total || 0} picked={tagYes} not={tagNo} onPick={pickTag} onNot={notTag} onReset={resetTags} cats={PIC_CATS} result={t.lines_scenes} none={s.tags_none} onClose={() => setTagPanel(false)} />
      )}
      {state}
      {!error && fresh && !fresh.total && fresh.closed > 0 && (
        <p className="pics-covered lib-scenes-shut">
          {s.shut(t.lines_scenes(fresh.closed))}
          {noSpoil && <button type="button" className="shelf-all line-more" onClick={() => setNoSpoil(false)}>{s.shut_off}</button>}
        </p>
      )}
      {!state && (
        <>
          <p className="pics-covered">{s.found(fresh.total, fresh.games.length)}</p>
          {fresh.closed > 0 && (
            <p className="pics-covered lib-scenes-shut lib-scenes-shut-in">
              {s.shut(t.lines_scenes(fresh.closed))}
              {noSpoil && <button type="button" className="shelf-all line-more" onClick={() => setNoSpoil(false)}>{s.shut_off}</button>}
            </p>
          )}
          {fresh.games.map((g) => {
            const more = extra[g.id];
            const rows = (more && more.query === query ? more.rows : g.rows).map((r) => ({ ...r, vk: g.id, album: { key: r.key, kind: r.kind, spine: r.spine, live2d: r.live2d } }));
            return (
              <section key={g.id} className="line-group">
                <h3 className="line-group-title">{titleOf(g.id)}<span className="shelf-count">{t.lines_scenes(g.count)}</span></h3>
                <SceneList rows={rows} t={t} src={(what, f) => galleryUrl(g.id, what, f)} spineCover={(a) => readSpineCover(g.id, a.key) || undefined}
                  onOpen={(i) => setPlay({ list: rows.map((r) => ({ game: g.id, key: r.key, ev: r.aev, n: r.n, title: r.title })), at: i, chain: false })} />
                {g.count > rows.length && (
                  <button type="button" className="shelf-all line-more" disabled={more === null} onClick={() => showMore(g.id)}>{t.lines_more(g.count - rows.length)}</button>
                )}
              </section>
            );
          })}
        </>
      )}
      {cur && (
        <SceneView key={`${play.at}\n${cur.game}\n${cur.key}\n${cur.n}`} game={{ id: cur.game }} t={t} album={{ key: cur.key, ev: cur.ev }} n={cur.n} title={cur.title}
          speed={speed} hidden={hidden} auto0={play.chain && chainAuto} onAuto={play.chain ? setChainAuto : null} pickRandom={!!play.random} fresh={!!play.chain || !!play.random} onNext={next} onClose={() => setPlay(null)} />
      )}
    </>
  );
};

export default LibraryScenes;
