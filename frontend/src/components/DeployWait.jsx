import { useEffect, useState } from 'react';
import { confirmDialog } from '../confirm';

// Полоса под шапкой владельца, пока обновление ждёт, что в библиотеке перестанут играть (api/src/services/deployWait.js).
// Видно, чего ждём и до какого часа; «Установить сейчас» не ждёт и честно говорит, что оборвётся. Состояние приходит сокетом
// (deploy-wait) и при открытии страницы; после нажатия страница смотрит, не перезапустился ли сервер (bootedAt), и обновляется
const DeployWait = ({ t, lang, socket }) => {
  const D = t.deploy_wait;
  const [st, setSt] = useState(null);
  const [pressed, setPressed] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = () => fetch('/api/deploy/state').then((r) => (r.ok ? r.json() : null)).catch(() => null).then((d) => { if (alive && d) setSt(d); });
    load();
    const on = (d) => { if (alive && d) setSt(d); };
    socket?.on('deploy-wait', on);
    return () => { alive = false; socket?.off('deploy-wait', on); };
  }, [socket]);
  // После «Установить сейчас» сервер перезапустится в течение минуты-двух: ждём новый bootedAt и обновляем страницу
  useEffect(() => {
    if (!pressed || !st) return undefined;
    const was = st.bootedAt;
    const t0 = Date.now();
    const timer = setInterval(() => {
      // Перезапуска нет десять минут — скрипт не сработал: убираем «начнётся» и возвращаем полосу как была
      if (Date.now() - t0 > 600000) { setPressed(false); return; }
      fetch('/api/deploy/state').then((r) => (r.ok ? r.json() : null)).catch(() => null).then((d) => { if (d && d.bootedAt !== was) window.location.reload(); });
    }, 5000);
    return () => clearInterval(timer);
  }, [pressed, st]);
  if (!st || (!st.waiting && !pressed)) return null;
  const what = st.busy.map((b) => D.busy[b.kind](b.n)).join(', ');
  // Срок скрипт не прислал или прислал нелепый (сервер его отбросил) — без часа
  const until = st.deadline ? new Date(st.deadline).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' }) : '';
  const press = async () => {
    if (!(await confirmDialog({ title: D.confirm_title, text: D.confirm_text(what), confirmLabel: D.now, danger: true }))) return;
    const r = await fetch('/api/deploy/now', { method: 'POST' }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    if (r) { setSt(r); setPressed(true); }
  };
  return (
    <div className="deploy-wait" role="status">
      <span>{pressed ? D.starting : D.waiting(what, until)}</span>
      {!pressed && <button type="button" className="deploy-wait-btn" onClick={press}>{D.now}</button>}
    </div>
  );
};

export default DeployWait;
