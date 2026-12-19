import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText, httpError } from '../apiError';
import { usePhone } from '../findData';
import { IconChevronRight } from './icons';
import SearchBox from './SearchBox';
import StateView from './StateView';

// Раздел «Слова игры» в окне перевода (сервер: services/termstore.js, маршруты /translation/words и /translation/style).
// Слева — слова по видам, справа (на телефоне — под выбранной строкой) выбранное слово целиком: как его перевели в
// строках, поле, пол, «Для всех игр» и что стоит применить. Список только читается, правка — в одном месте.
// Группа «Кто есть кто» (сервер: services/peopleTl.js, маршрут /api/people/:id/words, whoBase) — места и имена условий, которые вкладка
// «Кто есть кто» показывает на языке игры и переводит сама. Она на языке интерфейса (whoLang), даже если игра переводится на другой
// (whoNamed — тогда язык в заголовке группы), и открывается без перевода игры: base нет — только она. Правка такой строки — сразу в
// окне и в игре, без строк перевода и цены. onSaved — правка легла (любая строка): окно игры перечитывает «Кто есть кто» этой игры
const GROUPS = ['names', 'places', 'items', 'skills', 'enemies', 'other'];
const GROUP_OF = { name: 'names', speaker: 'names', place: 'places', item: 'items', skill: 'skills', state: 'skills', enemy: 'enemies' };
const PERSON = ['name', 'speaker'];
const OWN = ['game', 'all'];
// Своя строка-слово (правка в «Строках») тоже «твоё», но слово здесь не правится: она главнее любой правки слова
const YOURS = ['own', ...OWN];

const call = async (url, method, body) => {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw httpError(res, data);
  return data;
};

// Как слово разошлось по строкам: [{ text, n, cur?, none? }] — нынешний перевод, другие написания и строки без слова
const spellings = (x) => {
  const others = x.others || [];
  const rest = Math.max(0, x.differ - others.reduce((n, o) => n + o.n, 0));
  return [
    { text: x.text, n: Math.max(0, x.lines - x.differ), cur: true },
    ...others,
    ...(rest > 0 ? [{ n: rest, none: true }] : []),
  ];
};

// Строки «Кто есть кто» (GET /api/people/:id/words: { items: [{ src, kind: place | flag, what?, also?, text, from }] }) помечены who: у
// них нет строк перевода (lines), и правка уходит в свой маршрут. text '' — окно показывает строку как в игре. Предмет из условия сервер
// отдаёт видом flag с what: item — подписываем его предметом, а не переключателем
const whoOf = (d) => ({ items: (Array.isArray(d?.items) ? d.items : []).filter((x) => x && typeof x.src === 'string' && x.src)
  .map((x) => ({ ...x, kind: x.what === 'item' ? 'item' : x.kind, text: typeof x.text === 'string' ? x.text : '', who: true, lines: 0 })) });

const WordsPanel = ({ base, whoBase = '', whoLang = '', whoNamed = false, t, notify, busy: outer, onRedo, onSaved = null }) => {
  const W = t.tl_words;
  const phone = usePhone();
  const [data, setData] = useState(null);
  // «Кто есть кто»: null — ещё читаем, false — нет (старый сервер, сбой) — группы просто нет
  const [whoData, setWhoData] = useState(null);
  const [failed, setFailed] = useState('');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [sel, setSel] = useState(null);
  const [draft, setDraft] = useState('');
  const [gender, setGender] = useState('');
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const resultRef = useRef(null);
  // Итог под полем может оказаться ниже края окна (на телефоне — почти всегда): подводим к нему, чтобы кнопка «Перевести эти строки» была на виду
  useEffect(() => { if (result) resultRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [result]);

  const load = useCallback(async () => {
    try {
      const d = await call(`${base}/words?limit=2000`, 'GET');
      setData(d);
      setFailed('');
      return d;
    } catch (e) {
      setFailed(errorText(t, e, { fallback: W.error }));
      return null;
    }
  }, [base, t, W.error]);
  const whoUrl = whoBase && `${whoBase}?lang=${encodeURIComponent(whoLang)}`;
  const loadWho = useCallback(async () => {
    if (!whoUrl) return null;
    try {
      const d = whoOf(await call(whoUrl, 'GET'));
      setWhoData(d);
      return d;
    } catch {
      setWhoData(false);
      return null;
    }
  }, [whoUrl]);
  // Первое чтение — своим запросом: setState внутри вызова load() эффект считает синхронным
  useEffect(() => {
    if (!base) return undefined;
    let alive = true;
    call(`${base}/words?limit=2000`, 'GET').then((d) => { if (alive) setData(d); }).catch((e) => { if (alive) setFailed(errorText(t, e, { fallback: W.error })); });
    return () => { alive = false; };
  }, [base, t, W.error]);
  useEffect(() => {
    if (!whoUrl) return undefined;
    let alive = true;
    call(whoUrl, 'GET').then((d) => { if (alive) setWhoData(whoOf(d)); }).catch(() => { if (alive) setWhoData(false); });
    return () => { alive = false; };
  }, [whoUrl]);

  const items = data?.items || [];
  const whoItems = whoData ? whoData.items : [];
  // Выбранное — вид списка и слово: одно и то же слово может стоять и в словах перевода, и в «Кто есть кто» на другом языке
  const item = (sel?.who ? whoItems : items).find((x) => x.src === sel?.src) || null;
  const isSel = (x) => !!sel && sel.who === !!x.who && sel.src === x.src;
  const pick = (x) => {
    setSel({ who: !!x.who, src: x.src });
    setDraft(x.text);
    setGender(x.gender || '');
    setAll(false);
    setResult(null);
  };
  // После правки слово читается заново — поле и пол берём у него: это то, что теперь действует
  const settle = (d, src) => {
    const x = d?.items.find((y) => y.src === src);
    if (!x) { setSel(null); return; }
    setDraft(x.text);
    setGender(x.gender || '');
  };

  // what — что идёт: «Сохраняю…» пишет только «Сохранить», а не она же во время «Вернуть» или «Не закреплять»
  const run = async (body, { keep = true, what = true } = {}) => {
    setBusy(what);
    try {
      if (item.who) {
        // «Кто есть кто»: правка сразу действует в окне и в игре — итог одной строкой «Сохранено», строк перевода у неё нет. Слова
        // перевода — тоже заново: правка места может лечь и туда
        await call(whoBase, 'PUT', { lang: whoLang, src: item.src, scope: all ? 'all' : 'game', ...body });
        onSaved?.();
        setResult(keep ? {} : null);
        if (base) load();
        settle(await loadWho(), item.src);
        setAll(false);
        return;
      }
      const r = await call(`${base}/words`, 'PUT', { src: item.src, scope: all ? 'all' : 'game', ...body });
      // Слово перевода тоже берёт «Кто есть кто» (места — первым источником), если языки совпали
      onSaved?.();
      setResult(keep ? r : null);
      settle(await load(), item.src);
      setAll(false);
    } catch (e) {
      notify(errorText(t, e, { fallback: W.error }), 'error');
    } finally {
      setBusy(false);
    }
  };
  const person = item && PERSON.includes(item.kind);
  const textChanged = item && draft.trim() !== '' && draft.trim() !== item.text;
  const genderChanged = item && person && gender !== (item.gender || '');
  const save = () => run({ ...(textChanged ? { text: draft.trim() } : {}), ...(genderChanged ? { gender: gender } : {}) }, { what: 'save' });
  const revert = () => run({ revert: true, scope: item.from === 'all' ? 'all' : 'game' });
  // «Не закреплять» всегда для этой игры: пустая правка для всех игр ничего не отключает, а правку игры стёрла бы
  const unpin = () => run({ text: '', scope: 'game' }, { keep: false });
  const setStyle = async (keep) => {
    setBusy(true);
    try {
      await call(`${base}/style`, 'PUT', { honorifics: keep ? 'keep' : 'drop' });
      setResult(null);
      const d = await load();
      if (!sel?.who) settle(d, sel?.src);
    } catch (e) {
      notify(errorText(t, e, { fallback: W.error }), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (failed) return <p className="set-hint">{failed}</p>;
  // Мимик через 250 мс (StateView), как в остальных окнах: быстрый ответ не мигает строкой. Без перевода игры ждём только «Кто есть
  // кто»; с ним — слова перевода, а группа «Кто есть кто» встанет, когда придёт
  if (base ? !data : whoData === null) return <StateView kind="loading" title={W.loading} />;
  // Без перевода игры и без строк «Кто есть кто» — ничего: над панелью и так сказано, когда появятся слова
  if (!base && !whoItems.length) return null;
  if (!items.length && !whoItems.length && !q && filter === 'all') return <p className="set-hint">{W.none}</p>;

  const needle = q.trim().toLowerCase();
  const fits = (x) => (filter === 'all' || (filter === 'differ' ? x.differ > 0 : YOURS.includes(x.from)))
    && (!needle || x.src.toLowerCase().includes(needle) || x.text.toLowerCase().includes(needle));
  const shown = items.filter(fits);
  const whoShown = whoItems.filter(fits);
  const every = [...items, ...whoItems];
  const counts = { all: every.length, differ: every.filter((x) => x.differ > 0).length, own: every.filter((x) => YOURS.includes(x.from)).length };
  // Слово набора, которое человек не правил, — в свёрнутой группе набора; поправленное — среди слов своего вида
  const inPack = (x) => x.pack && !YOURS.includes(x.from);
  const byGroup = Object.fromEntries(GROUPS.map((g) => [g, shown.filter((x) => !inPack(x) && (GROUP_OF[x.kind] || 'other') === g)]));
  const searching = !!needle || filter !== 'all';
  const lang = t.lang_id;

  const row = (x) => {
    const on = isSel(x);
    const others = x.others || [];
    // «Кто есть кто» без перевода — строка так и стоит в окне, как в игре: тихо, без «слова»
    return (
      <div key={x.src} className="tl-wb-entry">
        <button type="button" className={`tl-wb-item${on ? ' active' : ''}`} disabled={busy} aria-current={on ? 'true' : undefined} onClick={() => pick(x)}>
          <span className="tl-wb-ja" lang={x.who ? undefined : 'ja'}>{x.src}</span>
          <span className={`tl-wb-tr${YOURS.includes(x.from) ? ' own' : ''}${x.who && !x.text ? ' none' : ''}`}>
            {x.who && !x.text ? W.who_none : x.text}
            {others.length > 0 && <small>{W.also(others.map((o) => o.text).join(', '))}</small>}
            {x.unchecked && <small>{W.unchecked}</small>}
          </span>
          <span className="tl-wb-n">{x.who ? '' : x.lines}</span>
        </button>
        {on && phone && pane(true)}
      </div>
    );
  };

  const pane = (inline) => {
    if (!item) return inline ? null : <aside className="tl-wb-pane"><p className="set-hint">{W.pick}</p></aside>;
    const vars = item.lines > 0 ? spellings(item) : [];
    const rest = result?.rest > 0 ? result : null;
    const mine = item.from === 'own';
    const Tag = inline ? 'div' : 'aside';
    // Откуда перевод строки «Кто есть кто»: правка — как у слов, перевод службы — «переведено само», нет — «как в игре»
    const from = item.who ? (!item.text ? W.who_none : item.from === 'machine' ? W.who_machine : W.from[item.from] || '') : W.from[item.from] || '';
    return (
      <Tag className={`tl-wb-pane${inline ? ' inline' : ''}`} aria-label={inline ? undefined : `${W.field} ${item.src}`}>
        <div className="tl-wb-head">
          <span className="tl-wb-word" lang={item.who ? undefined : 'ja'}>{item.src}</span>
          <span className="tl-wb-kind">{W.kind[item.kind] || W.kind.word}{item.who ? '' : `, ${W.lines(item.lines)}`}</span>
          <span className="tl-wb-kind">{from}{item.unchecked ? `, ${W.unchecked}` : ''}</span>
        </div>
        {item.unchecked && <p className="tl-wb-note">{W.unchecked_note}</p>}
        {vars.length > 0 && (
          <div className="tl-wb-vars">
            <span className="tl-wb-label">{W.now}</span>
            {vars.map((v) => {
              const w = `${Math.round((v.n / item.lines) * 100)}%`;
              const inner = [
                <span key="t">{v.none ? W.nothing : v.text}</span>,
                <span key="n" className="n">{v.n}</span>,
                <span key="b" className="bar"><i style={{ '--w': w }} /></span>,
              ];
              return v.none
                ? <div key="none" className="tl-wb-var none">{inner}</div>
                : <button key={v.text} type="button" className={`tl-wb-var${v.cur ? ' cur' : ''}`} disabled={!!busy} onClick={() => setDraft(v.text)}>{inner}</button>;
            })}
          </div>
        )}
        <div>
          <label className="tl-wb-label" htmlFor="tl-wb-field">{W.field}</label>
          <div className="tl-wb-field">
            {/* Пока правка уходит, поле, написания, пол и «Для всех игр» заперты: после ответа слово читается заново (settle) и затёрло бы
                набранное за это время. readOnly, а не disabled, — фокус остаётся в поле после Enter */}
            <input id="tl-wb-field" className="tl-wb-input" value={draft} maxLength={200} disabled={mine} readOnly={!!busy} onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && (textChanged || genderChanged) && !busy) save(); }} />
            {person && !mine && (
              <span className="tl-wb-gender" role="radiogroup" aria-label={W.gender_label}>
                {['f', 'm', ''].map((g) => (
                  <button key={g || 'none'} type="button" role="radio" aria-checked={gender === g} aria-label={W.gender_names[g]} data-tip={W.gender_names[g]}
                    className={gender === g ? 'active' : ''} disabled={!!busy} onClick={() => setGender(g)}>{W.gender[g]}</button>
                ))}
              </span>
            )}
          </div>
          {mine && <p className="tl-wb-note">{W.own_note}</p>}
          {person && !mine && <p className="tl-wb-note">{W.gender_note}</p>}
        </div>
        <label className="catalog-check">
          <input type="checkbox" role="switch" checked={all} disabled={!!busy} onChange={(e) => setAll(e.target.checked)} />
          <span>{W.all_games}</span>
        </label>
        {all && item.from === 'game' && <p className="tl-wb-note">{W.all_replaces}</p>}
        <div className="tl-wb-actions">
          <button type="button" className="save-btn" disabled={busy || outer || mine || !(textChanged || genderChanged)} onClick={save}>{busy === 'save' ? t.saving : W.save}</button>
          {OWN.includes(item.from) && <button type="button" className="meta-status-btn subtle" disabled={busy || outer} onClick={revert}>{W.revert(item.prev)}</button>}
          {!item.who && item.kind === 'word' && (item.from === 'auto' || item.from === 'machine') && (
            <button type="button" className="meta-status-btn subtle" disabled={busy || outer} onClick={unpin}>{W.unpin}</button>
          )}
        </div>
        {result && (
          <div ref={resultRef} className="tl-wb-result" role="status">
            {result.changed + result.swapped > 0 || rest
              ? <p>{W.changed(result.changed + result.swapped)}{rest && <span>{W.rest(rest.rest, rest.estimate ? rest.estimate.chars.toLocaleString(lang) : '…', rest.estimate?.engine && ({ deepl: 'DeepL', microsoft: 'Microsoft', google: 'Google', libre: 'LibreTranslate' }[rest.estimate.engine] || rest.estimate.engine))}</span>}</p>
              : <p>{W.saved}</p>}
            {result.shared && <p><span>{W.shared}</span></p>}
            {rest && <button type="button" className="meta-status-btn" disabled={busy || outer} onClick={async () => { if (await onRedo(rest.lines)) setResult(null); }}>{W.redo(rest.rest)}</button>}
          </div>
        )}
      </Tag>
    );
  };

  const whoGroup = whoShown.length > 0 && (
    <div className="tl-wb-group who">
      <div className="tl-wb-group-head">
        <span className="tl-wb-group-name">{W.groups.who}</span><span className="tl-wb-group-n">{whoShown.length}</span>
        {whoNamed && <span className="tl-wb-pack-note">{t.tl_names[whoLang] || whoLang}</span>}
      </div>
      {whoShown.map(row)}
    </div>
  );
  return (
    <section className="set-section tl-words">
      <p className="set-hint">{base ? W.hint : W.who_hint}</p>
      <div className="tl-wb-tools">
        <SearchBox value={q} onChange={setQ} placeholder={W.search} clearLabel={W.clear} maxLength={100} />
        <div className="filter-chips" role="radiogroup" aria-label={W.which}>
          {['all', 'differ', 'own'].map((k) => (
            <button key={k} type="button" role="radio" aria-checked={filter === k} className={`chip${filter === k ? ' active' : ''}`} onClick={() => setFilter(k)}>
              {W.filter[k]}<span className="chip-count">{counts[k]}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="tl-wb">
        <div className="tl-wb-list">
          {shown.length === 0 && whoShown.length === 0 && <p className="set-hint">{W.empty}</p>}
          {GROUPS.filter((g) => byGroup[g].length > 0).map((g) => (
            <div key={g} className="tl-wb-group">
              <div className="tl-wb-group-head">
                <span className="tl-wb-group-name">{W.groups[g]}</span><span className="tl-wb-group-n">{byGroup[g].length}</span>
                {g === 'names' && (
                  <label className="catalog-check">
                    <input type="checkbox" role="switch" checked={data.style.honorifics === 'keep'} disabled={busy || outer} onChange={(e) => setStyle(e.target.checked)} />
                    <span>{W.honorifics}</span>
                  </label>
                )}
              </div>
              {byGroup[g].map(row)}
            </div>
          ))}
          {whoGroup}
          {(data?.packs || []).map((p) => {
            const list = shown.filter((x) => x.pack === p.id && inPack(x));
            if (!list.length) return null;
            return (
              <details key={`${p.id}${searching}`} className="tl-wb-group pack" open={searching}>
                <summary>
                  <span className="set-sum-chev" aria-hidden="true"><IconChevronRight /></span>
                  <span className="tl-wb-group-name">{p.title?.[lang] || p.title?.en || p.id}</span><span className="tl-wb-group-n">{list.length}</span>
                  <span className="tl-wb-pack-note">{p.unchecked ? W.unchecked : W.pack_note}</span>
                </summary>
                {list.map(row)}
              </details>
            );
          })}
        </div>
        {!phone && pane(false)}
      </div>
    </section>
  );
};

export default WordsPanel;
