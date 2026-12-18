import { useCallback, useEffect, useRef, useState } from 'react';
import StateView from './StateView';

const PAGE = 30;

// Деньги журнала — в центах, как на кнопках («0,4 ¢», «42 ¢»); от доллара — «$1,20» (те же правила, что у цен в locales).
// Знаков больше, чем на кнопке: «обещано» и «вышло» сверяют друг с другом, а у цены меньше цента разница сидит в хвосте.
// null — службу не знаем, цены нет
const money = (lang, x) => {
  if (!Number.isFinite(x)) return '—';
  if (x >= 1) return `$${x.toLocaleString(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const c = x * 100;
  const digits = c === 0 ? 0 : c < 0.1 ? 3 : c < 1 ? 2 : c < 100 ? 1 : 0;
  return `${c.toLocaleString(lang, { maximumFractionDigits: digits })}${lang === 'en' ? '' : ' '}¢`;
};

// «Настройки → Нейросеть»: расходы. Итоги сверху, потом дела по одному в строке, новые сверху — как бухгалтерская книга,
// а не карточки. Данные — api/src/services/spend.js; вид (translate, ask…) называется словами из set_spend.kinds
const LlmSpend = ({ t, lang }) => {
  const S = t.set_spend;
  const [kind, setKind] = useState('');
  const [data, setData] = useState(null);
  const [rows, setRows] = useState([]);
  const [more, setMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const seen = useRef(0);

  const load = useCallback(async (before = 0) => {
    const params = new URLSearchParams({ limit: String(PAGE), ...(kind ? { kind } : {}), ...(before ? { before: String(before) } : {}) });
    const res = await fetch(`/api/settings/llm/spend?${params}`);
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  }, [kind]);
  useEffect(() => {
    let alive = true;
    const mine = ++seen.current;
    load().then((d) => {
      if (!alive || mine !== seen.current) return;
      setData(d);
      setRows(d.rows);
      setMore(d.more);
      setFailed(false);
    }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [load, tick]);
  const next = async () => {
    setBusy(true);
    try {
      const d = await load(rows.at(-1)?.id);
      setRows((r) => [...r, ...d.rows]);
      setMore(d.more);
    } catch { setFailed(true); } finally { setBusy(false); }
  };

  const when = (at) => new Date(at).toLocaleString(lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const who = (r) => (r.user === 'owner' ? S.owner : r.user_name || r.user);
  return (
    <section className="set-section spend" data-section="llm-spend">
      <h3 className="set-title">{S.title}</h3>
      <p className="set-hint">{S.hint}</p>
      {failed && <p className="set-hint set-error" role="alert">{S.failed}</p>}
      {!data && !failed && <StateView kind="loading" />}
      {!data && failed && <div className="set-row"><button type="button" className="meta-status-btn" onClick={() => setTick((n) => n + 1)}>{S.refresh}</button></div>}
      {data && (
        <>
          <dl className="spend-totals">
            <div><dt>{S.today}</dt><dd data-total="today">{money(lang, data.today.usd)}</dd></div>
            <div><dt>{S.month}</dt><dd data-total="month">{money(lang, data.month.usd)}</dd></div>
          </dl>
          {/* Виды — и итог месяца, и фильтр: нажатие оставляет в списке только этот вид. Здесь все виды, что есть в книге:
              у вида без трат в этом месяце вместо нулей так и сказано, а прошлые его строки найти можно */}
          <div className="spend-kinds" role="group" aria-label={S.by_kind}>
            <button type="button" className={`spend-kind${kind ? '' : ' active'}`} aria-pressed={!kind} onClick={() => setKind('')}>
              <span>{S.all}</span><span>{S.jobs(data.month.jobs)}</span><span>{money(lang, data.month.usd)}</span>
            </button>
            {data.kinds.map((k) => (
              <button key={k.kind} type="button" data-kind={k.kind} className={`spend-kind${kind === k.kind ? ' active' : ''}`} aria-pressed={kind === k.kind} onClick={() => setKind(kind === k.kind ? '' : k.kind)}>
                <span>{S.kinds[k.kind] || k.kind}</span>
                {k.jobs ? <><span>{S.jobs(k.jobs)}</span><span>{money(lang, k.usd)}</span></> : <span className="spend-idle">{S.idle}</span>}
              </button>
            ))}
          </div>
          {rows.length === 0 ? <p className="set-status">{kind ? S.empty_kind : S.empty}</p> : (
            <div className="spend-table" role="table" aria-label={S.title}>
              <div className="spend-row spend-head" role="row">{S.cols.map((c) => <span key={c} role="columnheader">{c}</span>)}</div>
              {rows.map((r) => {
                const over = Number.isFinite(r.est) && Number.isFinite(r.usd) && r.usd > r.est;
                return (
                  <div key={r.id} className="spend-row" role="row" data-kind={r.kind}>
                    <span className="spend-when" role="cell">{when(r.at)}</span>
                    <span className="spend-what" role="cell">
                      {S.kinds[r.kind] || r.kind}
                      {r.game && <small>{r.game_title || r.game}</small>}
                      <small>{S.requests(r.requests)}{r.failed > 0 && <b className="spend-err">, {S.errors(r.failed)}</b>}</small>
                    </span>
                    <span className="spend-who" role="cell">{who(r)}<small>{r.model}</small></span>
                    <span className="spend-est" role="cell"><i className="spend-lbl">{S.promised} </i>
                      {/* Цену до начала называют не все кнопки: прочерк с пояснением, а не пустое место и не ноль */}
                      {Number.isFinite(r.est) ? money(lang, r.est) : <span className="spend-none" data-tip={S.no_est} aria-label={S.no_est}>—</span>}
                    </span>
                    <span className={`spend-usd${over ? ' over' : ''}`} role="cell" title={Number.isFinite(r.usd) ? undefined : S.unknown}><i className="spend-lbl">{S.actual} </i>{money(lang, r.usd)}</span>
                  </div>
                );
              })}
            </div>
          )}
          <div className="set-row">
            {more && <button type="button" className="meta-status-btn" disabled={busy} onClick={next}>{S.more}</button>}
            <button type="button" className="meta-status-btn subtle" onClick={() => setTick((n) => n + 1)}>{S.refresh}</button>
          </div>
        </>
      )}
    </section>
  );
};

export default LlmSpend;
