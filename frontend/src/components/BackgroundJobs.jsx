import { useCallback, useEffect, useState } from 'react';
import { confirmDialog } from '../confirm';
import { timeAgoShort } from '../formatAgo';
import { blockText, duration, everyText, resultLine, split, stateOf } from '../jobsView';
import { IconChevronRight, IconRefresh } from './icons';
import Reveal from './Reveal';
import StateView from './StateView';

const POLL_MS = 5000;
const PAGE = 30;

// Знак состояния и слово рядом: цвет только подкрепляет слово
const Gem = ({ kind, small }) => <i className={`job-gem ${kind}${small ? ' sm' : ''}`} aria-hidden="true" />;
const Word = ({ kind, S, hidden }) => (hidden
  ? <span className="sr-only">{S.states[kind]}</span>
  : <span className={`job-word ${kind}`}><Gem kind={kind} />{S.states[kind]}</span>);

// «Настройки → Задачи»: что сервер делает сам и чем кончился каждый проход. Данные — api/src/services/jobs.js; список
// обновляется раз в пять секунд, пока вкладка открыта (сокет не нужен). «Запустить сейчас» зовёт тот же проход, что и таймер службы;
// платное и долгое — только после окна с цифрами от самой службы (GET …/info), а не из шаблона
// children — что стоит под списком (строка «Запросы к сайтам»): появляется, когда список ответил, а не вставляется над ней потом
const BackgroundJobs = ({ t, lang, showToast, onTotals, onOpenAudit, goTab, children }) => {
  const S = t.set_jobs;
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const [open, setOpen] = useState(null);
  const [hist, setHist] = useState(null);
  const [busy, setBusy] = useState('');

  useEffect(() => {
    let alive = true;
    fetch('/api/settings/jobs').then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then((d) => { if (alive) { setData(d); setFailed(false); } })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [tick]);
  // Итоги — наверх, в список разделов на телефоне («1 с ошибкой»)
  useEffect(() => { if (data) onTotals?.(data.totals); }, [data, onTotals]);
  // Скрытая вкладка браузера не нужна: список там никто не видит
  useEffect(() => {
    const id = setInterval(() => { if (!document.hidden) setTick((n) => n + 1); }, POLL_MS);
    return () => clearInterval(id);
  }, []);

  // История раскрытой задачи: первая страница заново, когда у задачи появился новый проход (last)
  const job = data?.jobs.find((j) => j.id === open);
  const lastKey = job ? `${job.last?.id ?? ''}:${job.last?.state ?? ''}:${job.last?.at ?? ''}` : '';
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    fetch(`/api/settings/jobs/${open}/history?limit=${PAGE}`).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then((d) => { if (alive) setHist({ id: open, rows: d.rows, more: d.more }); })
      .catch(() => { if (alive) setHist({ id: open, rows: [], more: false, failed: true }); });
    return () => { alive = false; };
  }, [open, lastKey]);
  const more = async () => {
    const before = hist.rows.at(-1)?.id;
    try {
      const d = await fetch(`/api/settings/jobs/${open}/history?limit=${PAGE}&before=${before}`).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); });
      setHist((h) => ({ ...h, rows: [...h.rows, ...d.rows], more: d.more }));
    } catch { showToast(S.failed, 'error'); }
  };

  const run = useCallback(async (j) => {
    setBusy(j.id);
    try {
      let confirmed = false;
      if (j.mode === 'confirm') {
        const info = (await fetch(`/api/settings/jobs/${j.id}/info`).then((r) => (r.ok ? r.json() : null)).catch(() => null))?.info;
        if (!info) { showToast(S.info_failed, 'error'); return; }
        const text = S.confirm[j.id]?.(info, lang);
        if (!(await confirmDialog({ title: S.confirm_title(S.names[j.id]), text, confirmLabel: S.run }))) return;
        confirmed = true;
      }
      const res = await fetch(`/api/settings/jobs/${j.id}/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirmed }) });
      const body = await res.json().catch(() => ({}));
      if (res.ok) showToast(S.started(S.names[j.id]), 'info');
      else showToast((body.reason === 'paused' ? S.blocked.paused(new Date(body.until).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })) : S.blocked[body.reason]) || S.run_failed, 'error');
    } finally {
      setBusy('');
      setTick((n) => n + 1);
    }
  }, [S, lang, showToast]);

  const when = (at) => new Date(at).toLocaleString(lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const ago = (at) => timeAgoShort(at, lang, data?.now);

  const item = (j) => {
    const s = stateOf(j);
    const isOpen = open === j.id;
    const row = j.last;
    // Вторая строка — только когда есть что сказать: ошибка, «частично», «пропущено», «оборвано», идущее. Спокойное «Готово» — в одну линию
    let line = '';
    let tone = '';
    if (s === 'running') { line = S.running_line(S.by[j.running.by]); tone = 'running'; }
    else if (['error', 'partial', 'skipped', 'interrupted'].includes(s)) { line = resultLine(row, S, lang); tone = s; }
    else if (s === 'off') line = S.why[j.off];
    let side;
    if (s === 'running') side = <><Word kind="running" S={S} /><span className="jl-when">{duration((data.now - j.running.at) / 1000, S, t) || S.just}</span></>;
    else if (s === 'off') side = <Word kind="off" S={S} />;
    else if (s === 'none') side = <span className="jl-when">{j.next ? S.starts(timeAgoShort(j.next, lang, data.now)) : S.states.none}</span>;
    else side = <><Word kind={s} S={S} hidden={s === 'ok'} /><span className="jl-when">{ago(row.ended || row.at)}</span></>;
    const why = blockText(j, S, lang);
    const nextText = j.running ? '—' : j.next ? S.in(timeAgoShort(j.next, lang, data.now)) : S.manual_only;
    return (
      <div key={j.id} className={`jl-item${isOpen ? ' open' : ''}`} data-id={j.id}>
        <button type="button" className="jl-head" aria-expanded={isOpen} aria-controls={`job-${j.id}`} onClick={() => setOpen(isOpen ? null : j.id)}>
          <Gem kind={s === 'running' ? 'ok' : s} />
          <span className="jl-main">
            <span className="jl-name">{S.names[j.id]}</span>
            {line && <span className={`jl-line${tone ? ` ${tone}` : ''}`}>{line}</span>}
          </span>
          <span className="jl-side">{side}</span>
          <span className="jl-chev" aria-hidden="true"><IconChevronRight /></span>
        </button>
        <Reveal open={isOpen}>
          <div className="jl-body" id={`job-${j.id}`}>
            <p className="jl-about">{S.desc[j.id]}</p>
            <dl className="jl-facts">
              <div><dt>{S.f_last}</dt><dd>{row ? `${ago(row.ended || row.at)}${row.ended > row.at ? `, ${duration((row.ended - row.at) / 1000, S, t)}` : ''}` : S.states.none}</dd></div>
              <div><dt>{S.f_next}</dt><dd>{nextText}</dd></div>
              <div><dt>{S.f_every}</dt><dd>{everyText(j.every, S)}{j.paid ? `, ${S.paid}` : j.mode === 'confirm' ? `, ${S.long}` : ''}</dd></div>
            </dl>
            <div className="jl-acts">
              {(j.mode === 'btn' || j.mode === 'confirm') && (
                <button type="button" className="meta-status-btn" disabled={!!why || busy === j.id} data-tip={why || undefined} aria-describedby={why ? `job-why-${j.id}` : undefined} onClick={() => run(j)}>{S.run}</button>
              )}
              {j.mode === 'check' && <button type="button" className="state-action" onClick={onOpenAudit}>{S.check_all}</button>}
              {s === 'error' && <button type="button" className="state-action" onClick={() => goTab('journal')}>{S.to_journal}</button>}
              {why && <span id={`job-why-${j.id}`} className="sr-only">{why}</span>}
            </div>
            {j.strip.length > 0 && (
              <div className="jl-rhythm"><span>{S.strip}</span><span className="jl-gems">{j.strip.map((x, i) => <Gem key={i} kind={x} small />)}</span></div>
            )}
            {hist?.id === j.id && hist.rows.length > 0 && (
              <ul className="jl-hist">
                {hist.rows.map((x) => (
                  <li key={x.id}>
                    <span className="t">{when(x.at)}<span className="by">{S.by[x.by]}</span></span>
                    <span className="st"><Word kind={x.state === 'running' ? 'running' : x.state} S={S} /></span>
                    <span className="s">{x.state === 'running' ? '' : resultLine(x, S, lang)}</span>
                    <span className="d">{x.ended > x.at ? duration((x.ended - x.at) / 1000, S, t) : ''}</span>
                  </li>
                ))}
              </ul>
            )}
            {hist?.id === j.id && hist.rows.length === 0 && !hist.failed && <p className="set-hint">{S.no_history}</p>}
            {hist?.id === j.id && hist.more && <button type="button" className="meta-status-btn subtle jl-more" onClick={more}>{S.more}</button>}
          </div>
        </Reveal>
      </div>
    );
  };

  const parts = data ? split(data.jobs) : null;
  const fresh = data && data.totals.runs === 0 && !data.jobs.some((j) => j.last);
  return (
    <>
    <section className="set-section jobs" data-section="jobs">
      <h3 className="set-title">{S.title}</h3>
      {failed && <p className="set-hint set-error" role="alert">{S.failed}</p>}
      {!data && !failed && <StateView kind="loading" />}
      {!data && failed && <div className="set-row"><button type="button" className="btn3" onClick={() => setTick((n) => n + 1)}><IconRefresh />{S.refresh}</button></div>}
      {data && (
        <>
          <dl className="spend-totals">
            <div><dt>{S.t_running}</dt><dd data-total="running">{data.totals.running}</dd></div>
            <div><dt>{S.t_error}</dt><dd data-total="error" className={data.totals.error ? 'jobs-bad' : undefined}>{data.totals.error}</dd></div>
            <div><dt>{S.t_runs}</dt><dd data-total="runs">{data.totals.runs.toLocaleString(lang)}</dd></div>
          </dl>
          {fresh && <StateView kind="empty" title={S.fresh_title} hint={S.fresh_hint} />}
          {parts.now.length > 0 && (
            <>
              <h4 className="jl-cap">{S.now}</h4>
              <div className="jl-items">{parts.now.map(item)}</div>
            </>
          )}
          {parts.groups.map(([g, list]) => (
            <div key={g} className="jl-group" data-group={g}>
              <h4 className="jl-cap">{S.groups[g]}</h4>
              <div className="jl-items">{list.map(item)}</div>
            </div>
          ))}
          {data.polls.length > 0 && (
            <>
              <h4 className="poll-cap">{S.polls_title}</h4>
              <ul className="poll-list">
                {data.polls.map((p) => (
                  <li key={p.id} data-poll={p.id}>
                    <Gem kind={p.on ? 'ok' : 'none'} />
                    <span className="poll-name">{S.polls[p.id]}</span>
                    <span className="poll-every">{S.poll_every(p.every)}{!p.on && S.poll_why[p.id] && <small>{S.poll_why[p.id]}</small>}</span>
                    <span className={`poll-state${p.on ? '' : ' wait'}`}>{p.on ? S.poll_on : S.poll_wait}</span>
                  </li>
                ))}
              </ul>
              <p className="set-hint">{S.polls_hint}</p>
            </>
          )}
          <p className="set-hint jobs-foot">{S.foot}</p>
          <div className="set-row"><button type="button" className="btn3" onClick={() => setTick((n) => n + 1)}><IconRefresh />{S.refresh}</button></div>
        </>
      )}
    </section>
    {(data || failed) && children}
    </>
  );
};

export default BackgroundJobs;
