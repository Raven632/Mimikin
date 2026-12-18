import { useEffect, useState } from 'react';
import { confirmDialog } from '../confirm';
import Toggle from './SetToggle';
import { IconTrash } from './icons';

// «Настройки → Приватность → Вкус ленты»: журнал, по которому работают «По вкусу» в Ленте и «Дальше похожие». Он только этого
// человека (сервер: services/taste.js): в копию библиотеки не идёт и никуда не уходит. Здесь его можно не вести и стереть.
// onSum — сводка наверх: строка состояния под названием раздела в списке
const TasteSettings = ({ t, lang, showToast, onSum }) => {
  const W = t.taste;
  const [sum, setSum] = useState(null);
  const [busy, setBusy] = useState(false);
  const take = (d) => { setSum(d); onSum?.(d); };
  useEffect(() => {
    let alive = true;
    fetch('/api/taste').then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive && d) take(d); }, () => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onSum приходит новой функцией на каждый показ окна, а читать сводку надо один раз
  }, []);
  const remember = async (on) => {
    setBusy(true);
    try {
      const r = await fetch('/api/taste', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ remember: on }) });
      if (r.ok) take({ ...sum, remember: (await r.json()).remember });
    } catch { /* сервер не ответил — переключатель остаётся как был */ } finally { setBusy(false); }
  };
  const erase = async () => {
    if (!(await confirmDialog({ title: W.erase_q, text: W.erase_text(sum.total), confirmLabel: W.erase, danger: true }))) return;
    setBusy(true);
    try {
      const r = await fetch('/api/taste', { method: 'DELETE' });
      if (r.ok) {
        take({ ...sum, marks: { look: 0, similar: 0, heart: 0 }, total: 0, first: 0, top: [] });
        showToast?.(W.erased, 'success');
      }
    } catch { /* без ответа числа остаются, как были */ } finally { setBusy(false); }
  };
  if (!sum) return null;
  const date = sum.first ? new Date(sum.first).toLocaleDateString(lang, { day: 'numeric', month: 'long' }) : '';
  return (
    <>
      <section className="set-section" data-section="taste">
        <p className="set-hint">{W.intro}</p>
        <Toggle checked={sum.remember} onChange={remember} busy={busy} label={W.remember} hint={W.remember_hint} t={t} />
      </section>
      <section className="set-section" data-section="taste-have">
        <h3 className="set-title">{W.have}</h3>
        {sum.total > 0 ? (
          <>
            <div className="taste-tally">
              {[['look', W.looks], ['similar', W.similar], ['heart', W.hearts]].map(([kind, word]) => (
                <div key={kind}><b>{sum.marks[kind]}</b><span>{word(sum.marks[kind])}</span></div>
              ))}
            </div>
            <p className="set-hint">{[date && W.first(date), sum.top.length > 0 && W.top(sum.top.map((g) => g.title).join(', '))].filter(Boolean).join(' ')}</p>
          </>
        ) : <p className="set-hint">{W.none}</p>}
      </section>
      <section className="set-section" data-section="taste-erase">
        <h3 className="set-title">{W.erase_title}</h3>
        <p className="set-hint">{W.erase_hint}</p>
        <button type="button" className="meta-status-btn danger" disabled={busy || sum.total === 0} onClick={erase}><IconTrash /> {W.erase}</button>
      </section>
    </>
  );
};

export default TasteSettings;
