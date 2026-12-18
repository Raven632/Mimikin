import { useEffect, useRef, useState } from 'react';
import { checkPath } from '../pathCheck';

// «Проверить связь» — в настройках («Играть вместе») и в панели хозяина («Через интернет»). source даёт { turn, error }:
// вход посредника (настройки спрашивают сервер, панель берёт вход своей комнаты). Сама проверка — настоящая, в этом браузере
// (pathCheck.js): сервер не скажет, достучится ли до посредника сеть этого человека
export default function PathCheck({ t, source, owner, variant }) {
  const T = t.together.check;
  const [state, setState] = useState({ busy: false, result: '' });
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const run = async () => {
    setState({ busy: true, result: '' });
    let result;
    try {
      const { turn, error } = await source();
      if (error === 'refused') result = 'refused';
      else if (error === 'unreachable') result = 'down';
      else if (error === 'none' || !turn?.length) result = 'none';
      else result = await checkPath(turn);
    } catch { result = 'down'; }
    if (alive.current) setState({ busy: false, result });
  };
  const { busy, result } = state;
  const ok = result === 'ok';
  const line = result && (variant === 'settings'
    ? <p className={`set-status${ok ? ' ok' : ''}`} role="status" data-check={result}>{T[result]}</p>
    : <p className={ok ? 'tg-hint' : 'tg-warn'} role="status" data-check={result}>{T[result]}</p>);
  return (
    <div className={variant === 'settings' ? 'set-form' : 'tg-check'}>
      <div className={variant === 'settings' ? 'set-row' : 'tg-row'}>
        <button type="button" className="meta-status-btn subtle" disabled={busy} onClick={run} data-check-run>{busy ? T.busy : T.run}</button>
      </div>
      {line}
      {!owner && result && !ok && <p className="tg-hint">{T.tell}</p>}
    </div>
  );
}
