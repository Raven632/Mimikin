import { useEffect, useRef, useState } from 'react';
import { confirmDialog } from '../confirm';
import { copyText } from '../copyText';
import { fmtSize } from '../formatUnits';
import { libFits, libKind } from '../rigLibs';
import { forgetRigInfo } from './rigFrame';
import { IconCopy, IconTrash, IconChevronRight } from './icons';

// «Разбор» → «Spine и Live2D» (только владелец): свои запасные проигрыватели. Анимацию играет проигрыватель самой игры; нет его или
// он не открылся — загруженный здесь, иначе неподвижный кадр. Сайт сам ничего не скачивает (правило о стороннем коде): файл берёт
// владелец с официальной страницы и принимает её лицензию. Сервер определяет вид по тексту и не исполняет файл
// (api/src/services/rigLibs.js); получает его только рамка проигрывателя на адресе игр
const WHERE = [
  ['spine', 'https://github.com/pixijs/spine/releases', 'github.com/pixijs/spine'],
  ['core', 'https://www.live2d.com/en/sdk/download/web/', 'live2d.com'],
  ['l2d', 'https://github.com/guansss/pixi-live2d-display/releases', 'github.com/guansss/pixi-live2d-display'],
  ['pixi', 'https://github.com/pixijs/pixijs/releases', 'github.com/pixijs/pixijs'],
];

const RigLibs = ({ t, showToast }) => {
  const L = t.rig_libs;
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef(null);
  useEffect(() => {
    let alive = true;
    fetch('/api/rig-libs').then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive && d) setSt(d); }, () => {});
    return () => { alive = false; };
  }, []);
  if (!st) return null;

  const why = (reason) => (reason === 'too-many' ? L.err.too_many(st.max) : L.err[reason.replace('-', '_')] || L.err.failed);
  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/rig-libs?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'Content-Type': 'text/javascript' }, body: file });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setError(why(d.reason || '')); return; }
      setSt(d);
      // Галерея помнит ответ сервера о рамке несколько минут: новый файл должен сыграть сразу
      forgetRigInfo();
      showToast?.(L.added(d.lib?.name || file.name), 'success');
    } catch {
      setError(t.srv_lost);
    } finally {
      setBusy(false);
    }
  };
  const remove = async (lib) => {
    if (!(await confirmDialog({ title: L.remove_q, name: lib.name, text: L.remove_text, confirmLabel: L.remove_go, danger: true }))) return;
    try {
      const res = await fetch(`/api/rig-libs/${lib.sha256}`, { method: 'DELETE' });
      const d = await res.json().catch(() => null);
      if (res.ok && d) { setSt(d); forgetRigInfo(); }
    } catch { showToast?.(t.srv_lost, 'error'); }
  };
  const copy = async (sha) => { if (await copyText(sha)) showToast?.(L.sha_copied, 'success'); };

  return (
    <section className="set-section rig-libs" data-section="rig-libs">
      <p className="set-hint">{L.lead}</p>
      {!st.isolated && <p className="set-status bad">{L.isolation}</p>}
      <input ref={fileRef} className="set-file" type="file" accept=".js,text/javascript,application/javascript" onChange={pick} />
      <button type="button" className="meta-status-btn" disabled={busy || st.libs.length >= st.max} onClick={() => fileRef.current?.click()}>{busy ? L.busy : L.pick}</button>
      <p className="set-hint">{L.pick_hint}</p>
      <div className="auth-error" role="alert" aria-live="assertive">{error}</div>
      {st.libs.length > 0 && (
        <div className="rig-libs-list">
          {st.libs.map((lib) => (
            <div className="rig-lib" key={lib.sha256}>
              <div className="rig-lib-main">
                <span className="rig-lib-kind">{libKind(L, lib)}</span>
                <span className="rig-lib-name">{lib.name}</span>
                {libFits(L, lib) && <span className="rig-lib-fits">{libFits(L, lib)}</span>}
              </div>
              <span className="rig-lib-size">{fmtSize(lib.size, t)}</span>
              {/* Начало хеша: им файл сверяют с релизом; весь хеш — по нажатию в буфер */}
              <button type="button" className="rig-lib-sha" data-tip={L.sha_copy} aria-label={L.sha_copy} onClick={() => copy(lib.sha256)}>
                <code>{lib.sha256.slice(0, 12)}</code><IconCopy />
              </button>
              <button type="button" className="rig-lib-del" data-tip={L.remove(lib.name)} aria-label={L.remove(lib.name)} onClick={() => remove(lib)}><IconTrash /></button>
            </div>
          ))}
        </div>
      )}
      <details className="set-terms rig-where">
        <summary><span className="set-sum-chev" aria-hidden="true"><IconChevronRight /></span>{L.where}</summary>
        <div className="rig-where-body">
          {WHERE.map(([k, href, label]) => (
            <p key={k} className="rig-where-row">
              <b>{L.where_name[k]}</b>
              <a href={href} target="_blank" rel="noopener noreferrer">{label}</a>
              <span>{L.where_text[k]}</span>
            </p>
          ))}
        </div>
      </details>
    </section>
  );
};

export default RigLibs;
