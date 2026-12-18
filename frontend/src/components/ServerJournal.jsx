import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLayer } from '../layers';
import { useClosing } from '../useClosing';
import { copyText } from '../copyText';
import { IconExternal, IconRefresh } from './icons';
import StateView from './StateView';
import Toggle from './SetToggle';
import LeadHint from './LeadHint';

const ISSUE_URL = 'https://github.com/Raven632/Mimikin/issues/new?template=bug_report.md';

// Окно отчёта: человек видит ровно то, что уйдёт в буфер. Поле — обычный текст: на HTTP буфер браузер может и не дать,
// а отсюда скопировать можно руками. Поверх окна настроек — через портал: внутри него окно обрезала бы его анимация
const ReportWindow = ({ t, text, onClose: leave, showToast }) => {
  const J = t.set_journal;
  const ref = useRef(null);
  const box = useRef(null);
  const [refused, setRefused] = useState(false);
  // Закрывается коротким уходом, а не за кадр (motion.css)
  const [closing, onClose] = useClosing(leave);
  useLayer(ref, onClose, { focus: '.confirm-ok' });
  const copy = async () => {
    if (await copyText(text)) {
      setRefused(false);
      showToast(J.copied, 'info');
      return;
    }
    setRefused(true);
    box.current?.focus();
    box.current?.select();
  };
  return createPortal(
    <div className={`modal-overlay active pop confirm-overlay${closing ? ' closing' : ''}`} onClick={onClose}>
      <div ref={ref} className="confirm-box report-box" role="dialog" aria-modal="true" aria-labelledby="report-title" aria-describedby="report-text" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <h2 id="report-title" className="confirm-title">{J.win}</h2>
        <p id="report-text" className="confirm-text">{J.win_text}</p>
        <textarea ref={box} className="report-text" readOnly spellCheck={false} value={text} aria-label={J.win} onFocus={(e) => e.target.select()} />
        {refused && <p className="set-hint set-error" role="alert">{J.copy_failed}</p>}
        <a className="set-ext" href={ISSUE_URL} target="_blank" rel="noopener noreferrer">{J.issue} <IconExternal /></a>
        <div className="confirm-actions">
          <button type="button" className="confirm-cancel" onClick={onClose}>{t.close}</button>
          <button type="button" className="confirm-ok" onClick={copy}>{J.copy}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

const POLL_MS = 5000;
const LEVELS = ['error', 'warn', 'all'];

// Вкладка «Журнал»: что сервер писал с запуска, новые строки сверху. Всё приходит с сервера уже очищенным (services/problemReport.js):
// здесь — мягко (секретов нет, названия игр и пути видны: владелец читает своё), в отчёте для GitHub — целиком.
// Фильтры (уровень, метка, поиск) считает сервер: строк в запасе до полутора тысяч, а ответ — не больше трёхсот
const ServerJournal = ({ t, lang, showToast }) => {
  const J = t.set_journal;
  const [level, setLevel] = useState('warn');
  const [tag, setTag] = useState('');
  const [find, setFind] = useState('');
  const [q, setQ] = useState('');
  const [auto, setAuto] = useState(false);
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [report, setReport] = useState(null);
  const [showPrev, setShowPrev] = useState(false);
  const [tick, setTick] = useState(0);

  // Поиск уходит на сервер не с каждой буквой
  useEffect(() => {
    const id = setTimeout(() => setQ(find.trim()), 300);
    return () => clearTimeout(id);
  }, [find]);
  useEffect(() => {
    let alive = true;
    const params = new URLSearchParams({ level, ...(tag ? { tag } : {}), ...(q ? { q } : {}) });
    fetch(`/api/settings/journal?${params}`).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then((d) => { if (alive) { setData(d); setFailed(false); } }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [level, tag, q, tick]);
  useEffect(() => {
    if (!auto) return undefined;
    const id = setInterval(() => setTick((n) => n + 1), POLL_MS);
    return () => clearInterval(id);
  }, [auto]);

  // Для GitHub — заново, а не из загруженного: отчёт должен быть про то, что есть сейчас
  const openReport = () => fetch('/api/settings/problem-report').then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
    .then((d) => setReport(d.report)).catch(() => showToast(J.failed, 'error'));
  const clock = (at) => new Date(at).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const day = (at) => new Date(at).toLocaleDateString(lang, { day: 'numeric', month: 'short' });
  const when = (at) => new Date(at).toLocaleString(lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  // Копия — по порядку записи, как читают журнал сверху вниз; время с датой и поясом
  const copyLines = async () => {
    const text = [...(data?.lines || [])].reverse().map((l) => `${new Date(l.at).toISOString().slice(0, 19)}Z ${l.level.toUpperCase()} ${l.text}`).join('\n');
    showToast((await copyText(text)) ? J.lines_copied : J.copy_failed, 'info');
  };
  const prev = data?.previous;
  const line = (l, i) => (
    <div key={`${l.at}-${i}`} className={`set-journal-line ${l.level}`}>
      <time dateTime={new Date(l.at).toISOString()} title={day(l.at)}>{clock(l.at)}</time>
      {J.words[l.level] && <span className="set-journal-level">{J.words[l.level]}</span>}
      {l.text}
    </div>
  );
  const none = data && !data.lines.length;
  return (
    <>
      <section className="set-section" data-section="journal">
        <h3 className="set-title">{J.title}</h3>
        <LeadHint t={t} text={J.hint} />
        <div className="jr-bar">
          <div className="jr-levels" role="group" aria-label={J.level_label}>
            {LEVELS.map((x) => (
              <button key={x} type="button" className={`chip${level === x ? ' active' : ''}`} aria-pressed={level === x} onClick={() => { setLevel(x); setTag(''); }}>
                {J.levels[x]}{data && x !== 'all' && data.counts ? ` ${x === 'error' ? data.counts.error : data.counts.error + data.counts.warn}` : ''}
              </button>
            ))}
          </div>
          <label className="auth-field jr-search">
            <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder={J.search} aria-label={J.search}
              autoComplete="off" spellCheck={false} autoCapitalize="none" />
          </label>
        </div>
        {data?.tags?.length > 0 && (
          <div className="jr-tags" role="group" aria-label={J.tags}>
            {data.tags.map((x) => (
              <button key={x.tag} type="button" className={`chip${tag === x.tag ? ' active' : ''}`} aria-pressed={tag === x.tag} onClick={() => setTag(tag === x.tag ? '' : x.tag)}>
                {x.tag} {x.n}
              </button>
            ))}
          </div>
        )}
        {failed && <p className="set-hint set-error" role="alert">{J.failed}</p>}
        {!data && !failed && <StateView kind="loading" />}
        {data && (none
          ? <p className="set-status">{level === 'error' && !q && !tag ? J.empty : J.none}</p>
          : <div className="set-journal jr-list" role="log" tabIndex={0} aria-label={J.title}>{data.lines.map(line)}</div>)}
        {data && !none && data.matched > data.lines.length && <p className="set-hint">{J.shown(data.lines.length, data.matched)}</p>}
        <Toggle checked={auto} onChange={setAuto} label={J.auto} hint={J.auto_hint} t={t} />
        <div className="set-row">
          <button type="button" className="meta-status-btn" onClick={copyLines} disabled={none || !data}>{J.copy_lines}</button>
          <button type="button" className="meta-status-btn" onClick={openReport}>{J.open}</button>
          <button type="button" className="btn3" onClick={() => setTick((n) => n + 1)}><IconRefresh />{J.refresh}</button>
        </div>
      </section>
      {prev && (
        <section className="set-section set-journal-prev">
          <p className="set-status">{(prev.clean ? J.prev_clean : J.prev_cut)(prev.endedAt ? when(prev.endedAt) : '?')}</p>
          {prev.lines.length > 0
            ? <button type="button" className="meta-status-btn" aria-expanded={showPrev} onClick={() => setShowPrev((v) => !v)}>{showPrev ? J.prev_hide : J.prev_show(prev.lines.length)}</button>
            : <p className="set-hint">{J.prev_none}</p>}
          {showPrev && <div className="set-journal" role="log" tabIndex={0} aria-label={J.title}>{[...prev.lines].reverse().map(line)}</div>}
        </section>
      )}
      {report !== null && <ReportWindow t={t} text={report} onClose={() => setReport(null)} showToast={showToast} />}
    </>
  );
};

export default ServerJournal;
