import { lazy, Suspense, useEffect, useState } from 'react';
import { formatRetry } from '../formatRetry';
import { timeAgo } from '../formatAgo';
import { fmtSize } from '../formatUnits';
import LibraryCheck from './LibraryCheck';
import MergeCopies from './MergeCopies';
import AttachSaves from './AttachSaves';
import StateView from './StateView';
import { IconTrash } from './icons';

const GameGallery = lazy(() => import('./GameGallery'));


// Раздел показываем только если в нём что-то есть: пустые заголовки создают
// ощущение, что проверка не отработала
const Section = ({ title, hint, count, children }) => {
  if (!count) return null;
  return (
    <>
      <h3 className="stats-section">{title} <span className="audit-count">{count}</span></h3>
      {hint && <div className="audit-hint">{hint}</div>}
      {children}
    </>
  );
};

// Ревизия библиотеки: то, чего по списку игр не видно. Считает сервер, здесь —
// только показ и переход к игре, чтобы найденное можно было сразу починить.
// Вкладка окна «Статистика и ревизия» (LibraryModal): окно, крестик и Escape — там.
// Сверху — полная проверка (LibraryCheck): сервер проверяет и сам, понемногу, а она — все игры сразу
const AuditPanel = ({ t, lang, games = [], onOpenGame, check, onStartCheck, onCancelCheck, onChanged }) => {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  // «Ещё раз» после ошибки — собрать ревизию заново
  const [reload, setReload] = useState(0);
  // Итог кнопки «Искать ещё раз» по каждой группе: null → ещё не жали, число → поставлено
  const [retried, setRetried] = useState({});
  // Полная проверка закончилась, пока окно открыто, — ревизию собираем заново: данные игр изменились
  const checkFinished = check?.finishedAt || 0;

  useEffect(() => {
    // Окно могут закрыть раньше, чем придёт ответ: тогда setState уже некуда писать
    let alive = true;
    (async () => {
      try {
        const res = await fetch('/api/games/audit');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const json = await res.json();
        if (alive) { setData(json); setFailed(false); }
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => { alive = false; };
  }, [checkFinished, reload]);

  const openGame = (id) => onOpenGame(id);
  // Устройство приходит от сервера как «Linux · Chrome» (deviceOf) с русскими словами «веб-приложение» и «другое»: в окне — «Chrome, Linux» на языке интерфейса
  const deviceLine = (device) => {
    const [os = '', browser = ''] = String(device || '').split(' · ');
    return [browser === 'веб-приложение' ? t.audit_errors_web_app : browser, os === 'другое' ? '' : os].filter(Boolean).join(', ');
  };

  // Пара копий, которую склеивают (окно MergeCopies), и что вышло у прошлой склейки
  const [merging, setMerging] = useState(null);
  const [merged, setMerged] = useState(null);
  // Папка сейвов без игры, которую привязывают к игре (AttachSaves), и что вышло
  const [attaching, setAttaching] = useState(null);
  const [attached, setAttached] = useState(null);
  const [dismissFailed, setDismissFailed] = useState(false);
  // Ответ храним на сервере; пара уходит из списка, когда он это подтвердил, а не раньше
  const dismissPair = async (pair) => {
    const [a, b] = pair.games.map((g) => g.id);
    const res = await fetch('/api/games/duplicates/dismiss', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ a, b }),
    }).catch(() => null);
    setDismissFailed(!res?.ok);
    if (res?.ok) setReload((n) => n + 1);
  };

  // Ошибки в играх с настоящих устройств (rpg-fixes присылает, services/gameErrors.js хранит)
  const [gameErrors, setGameErrors] = useState([]);
  useEffect(() => {
    let alive = true;
    fetch('/api/errors').then((r) => r.json()).then((d) => { if (alive) setGameErrors(d.games || []); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const clearErrors = async (id) => {
    await fetch(`/api/errors/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
    setGameErrors((prev) => prev.filter((g) => g.game !== id));
  };
  // «Кадр собран неправильно» (brokenFrame.js, services/brokenFrames.js): убранные у всех кадры — список для будущих правок
  const [brokenFrames, setBrokenFrames] = useState([]);
  const [looking, setLooking] = useState(null);
  // Список создан для возврата кадров: остаток под «…и ещё N» открывается по нажатию
  const [brokenCap, setBrokenCap] = useState(30);
  useEffect(() => {
    let alive = true;
    fetch('/api/pictures/broken').then((r) => (r.ok ? r.json() : null)).then((j) => { if (alive && Array.isArray(j?.frames)) setBrokenFrames(j.frames); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const putBack = async (f) => {
    const res = await fetch('/api/pictures/broken', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ game: f.game, file: f.file, broken: false }) }).catch(() => null);
    if (res?.ok) setBrokenFrames((prev) => prev.filter((x) => x.game !== f.game || x.file !== f.file));
  };
  const titleOf = (id) => {
    const g = games.find((x) => x.id === id);
    return g ? g.displayTitle || g.title || id : id;
  };

  const list = (items, limit = 12) => (
    <>
      <div className="audit-list">
        {items.slice(0, limit).map(item => (
          <button key={item.id} type="button" className="audit-item" onClick={() => openGame(item.id)}>
            <span className="audit-item-name">{item.title || item.id}</span>
            {item.size > 0 && <span className="audit-item-size">{fmtSize(item.size, t)}</span>}
          </button>
        ))}
      </div>
      {items.length > limit && <div className="audit-more">{t.audit_more(items.length - limit)}</div>}
    </>
  );

  // Что будет с игрой дальше: когда следующая попытка, или что автопоиск сдался
  const metaNote = (item) => {
    const parts = [];
    if (item.status === 'error' && item.error) parts.push(t.meta_failed(item.error));
    parts.push(item.retryAt ? t.meta_next(formatRetry(item.retryAt, lang)) : t.meta_stopped);
    return parts.join(', ');
  };

  const metaList = (items, limit = 12) => (
    <>
      <div className="audit-list">
        {items.slice(0, limit).map(item => (
          <button key={item.id} type="button" className="audit-item" onClick={() => openGame(item.id)}>
            <span className="audit-item-name">{item.title || item.id}</span>
            <span className="audit-item-size">{metaNote(item)}</span>
          </button>
        ))}
      </div>
      {items.length > limit && <div className="audit-more">{t.audit_more(items.length - limit)}</div>}
    </>
  );

  // Поиск заново для всей группы: срок у игр «подходит» сразу, воркер берёт их по одной
  const retry = async (scope) => {
    setRetried(prev => ({ ...prev, [scope]: 'busy' }));
    try {
      const res = await fetch('/api/games/rescan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope }),
      });
      const json = await res.json();
      setRetried(prev => ({ ...prev, [scope]: res.ok ? (json.queued || 0) : null }));
    } catch {
      setRetried(prev => ({ ...prev, [scope]: null }));
    }
  };

  const retryButton = (scope, count, label = t.audit_retry_all) => {
    const state = retried[scope];
    if (typeof state === 'number') return <div className="audit-retry-done">{t.rescan_queued(state)}</div>;
    return (
      <button type="button" className="audit-retry" disabled={state === 'busy'} onClick={() => retry(scope)}>
        {label(count)}
      </button>
    );
  };

  // Чего не хватает игре: «нет описания · нет ссылки»
  const gapList = (items, limit = 12) => (
    <>
      <div className="audit-list">
        {items.slice(0, limit).map(item => (
          <button key={item.id} type="button" className="audit-item" onClick={() => openGame(item.id)}>
            <span className="audit-item-name">{item.title || item.id}</span>
            <span className="audit-item-size">{item.gaps.map(g => t.audit_gap[g]).join(', ')}</span>
          </button>
        ))}
      </div>
      {items.length > limit && <div className="audit-more">{t.audit_more(items.length - limit)}</div>}
    </>
  );

  const improvable = data?.improvable || [];
  const dupePairs = (data?.duplicates || []).flatMap((group) => group.pairs);
  const nothing = data
    && !data.broken.length && !data.duplicates.length && !data.missing.length
    && !data.partial.length && !improvable.length && !data.never.length && !data.orphans.length && !gameErrors.length;

  return (
    <>
        {onStartCheck && (
          <LibraryCheck check={check} onStart={onStartCheck} onCancel={onCancelCheck} games={games} t={t} lang={lang} onOpenGame={openGame} />
        )}

        {!data && !failed && <StateView kind="loading" title={t.audit_loading} />}
        {failed && <StateView kind="error" title={t.audit_error} onRetry={() => { setFailed(false); setReload((n) => n + 1); }} retryLabel={t.retry} />}

        {data && (
          <>
            <div className="audit-hint">{t.audit_checked(data.total)}</div>
            {/* Насколько библиотека покрыта данными: ссылки на страницы Steam, VNDB и itch.io */}
            {data.coverage && <div className="audit-hint audit-coverage">{t.audit_coverage(data.coverage, data.total)}</div>}
            {data.pending > 0 && <div className="audit-hint">{t.audit_pending(data.pending)}</div>}
            {nothing && <StateView kind="done" title={t.audit_clean} />}

            <Section title={t.audit_errors} hint={t.audit_errors_hint} count={gameErrors.length}>
              <div className="audit-errors">
                {gameErrors.map((g) => (
                  <div key={g.game} className="audit-error-game">
                    <div className="audit-error-head">
                      <button type="button" className="audit-item" onClick={() => openGame(g.game)}>
                        <span className="audit-item-name">{titleOf(g.game)}</span>
                        <span className="audit-item-size">{timeAgo(g.lastAt, lang)}</span>
                      </button>
                      <button type="button" className="btn3 audit-error-clear" onClick={() => clearErrors(g.game)}><IconTrash />{t.audit_errors_clear}</button>
                    </div>
                    {g.errors.slice(0, 5).map((e) => (
                      <details key={e.id} className="audit-error">
                        <summary>
                          <span className="audit-error-device">{deviceLine(e.device)}</span>
                          <span className="audit-error-msg">{e.message}</span>
                          {e.count > 1 && <span className="audit-error-count">×{e.count}</span>}
                        </summary>
                        <pre>{[e.source ? `${e.source}${e.line ? `:${e.line}` : ''}` : '', e.scene ? `${t.audit_errors_scene}: ${e.scene}` : '', e.stack].filter(Boolean).join('\n')}</pre>
                      </details>
                    ))}
                    {g.errors.length > 5 && <div className="audit-more">{t.audit_more(g.errors.length - 5)}</div>}
                  </div>
                ))}
              </div>
            </Section>

            <Section title={t.broken_frames} hint={t.broken_frames_hint} count={brokenFrames.length}>
              <div className="audit-list">
                {brokenFrames.slice(0, brokenCap).map((f) => (
                  <div key={`${f.game}\n${f.file}`} className="audit-item audit-item-static">
                    <span className="audit-item-name">{titleOf(f.game)}</span>
                    <span className="audit-item-size">{timeAgo(f.at, lang)}</span>
                    <button type="button" className="found-btn" onClick={() => setLooking(f)}>{t.broken_frames_open}</button>
                    <button type="button" className="found-btn" onClick={() => putBack(f)}>{t.broken_frames_restore}</button>
                  </div>
                ))}
              </div>
              {brokenFrames.length > brokenCap && <button type="button" className="audit-more found-btn" onClick={() => setBrokenCap(Infinity)}>{t.audit_more(brokenFrames.length - brokenCap)}</button>}
            </Section>

            <Section title={t.audit_broken} hint={t.audit_broken_hint} count={data.broken.length}>
              {list(data.broken)}
            </Section>

            {merged && <div className="audit-retry-done" role="status">{t.merge_done(merged)}</div>}
            <Section title={t.audit_dupes} hint={t.audit_dupes_hint} count={dupePairs.length}>
              {dismissFailed && <div className="audit-hint" role="alert">{t.audit_dupes_dismiss_failed}</div>}
              {dupePairs.map(pair => (
                <div key={pair.games.map(g => g.id).join('|')} className="audit-group">
                  <div className="audit-group-why">{pair.why.map(w => t.audit_dupes_why[w]).join(', ')}</div>
                  {pair.games.map(item => (
                    <button key={item.id} type="button" className="audit-item" onClick={() => openGame(item.id)}>
                      <span className="audit-item-name">{item.title || item.id}</span>
                      <span className="audit-item-size">{item.size > 0 ? fmtSize(item.size, t) : item.id}</span>
                    </button>
                  ))}
                  <div className="audit-pair-actions">
                    <button type="button" className="audit-retry" onClick={() => { setMerged(null); setMerging(pair); }}>{t.audit_dupes_merge}</button>
                    <button type="button" className="audit-retry" onClick={() => dismissPair(pair)}>{t.audit_dupes_dismiss}</button>
                  </div>
                </div>
              ))}
            </Section>

            <Section title={t.audit_missing} hint={t.audit_missing_hint} count={data.missing.length}>
              {metaList(data.missing)}
              {retryButton('missing', data.missing.length)}
            </Section>

            <Section title={t.audit_partial} hint={t.audit_partial_hint} count={data.partial.length}>
              {metaList(data.partial)}
              {retryButton('partial', data.partial.length)}
            </Section>

            <Section title={t.audit_improvable} hint={t.audit_improvable_hint} count={improvable.length}>
              {gapList(improvable)}
              {retryButton('improvable', improvable.length, t.audit_improve_all)}
            </Section>

            <Section title={t.audit_orphans} hint={t.audit_orphans_hint} count={data.orphans.length}>
              <div className="audit-list">
                {data.orphans.map(o => (
                  <div key={`${o.kind}:${o.id}`} className="audit-item audit-item-static">
                    <span className="audit-item-name">{o.id}</span>
                    <span className="audit-item-size">{{ saves: t.audit_orphan_saves, media: t.audit_orphan_media, old: t.audit_orphan_old }[o.kind]}</span>
                    {o.kind === 'saves' && o.slots > 0 && (
                      <button type="button" className="found-btn" onClick={() => setAttaching(o)}>{t.audit_orphan_attach}</button>
                    )}
                  </div>
                ))}
              </div>
              {attached && <div className="audit-retry-done" role="status">{t.attach_done(attached)}</div>}
            </Section>

            <Section title={t.audit_never} count={data.never.length}>
              {list(data.never)}
            </Section>

            <Section title={t.audit_heavy} count={data.heavy.length}>
              {list(data.heavy, 10)}
            </Section>
          </>
        )}
        {looking && <Suspense fallback={null}><GameGallery game={{ id: looking.game, title: titleOf(looking.game) }} t={t} initialFile={looking.file} direct onClose={() => setLooking(null)} /></Suspense>}
        {attaching && (
          <AttachSaves
            orphan={attaching} games={games} t={t}
            onClose={() => setAttaching(null)}
            onDone={(title) => { setAttaching(null); setAttached(title); }}
          />
        )}
        {merging && (
          <MergeCopies
            pair={merging} t={t}
            onClose={() => setMerging(null)}
            onDone={(title) => { setMerging(null); setMerged(title); setReload((n) => n + 1); onChanged?.(); }}
          />
        )}
    </>
  );
};

export default AuditPanel;
