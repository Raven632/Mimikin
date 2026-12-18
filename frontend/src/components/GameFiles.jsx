import { useCallback, useEffect, useRef, useState } from 'react';
import { IconChevronRight } from './icons';
import StateView from './StateView';
import { gameFileUrl } from '../apiUrl';

// «Файлы» в окне игры (только владельцу): дерево папки игры, только чтение. Папки открываются по одной (сервер:
// services/gameFiles.js, до 500 записей за раз), файл — предпросмотр рядом: картинка (в том числе зашифрованная RPG Maker),
// звук, ролик, текст. Ничего не пишется и не загружается. «Скрыть» (H) размывает картинки и ролики, как везде
const api = gameFileUrl;
const join = (dir, name) => (dir ? `${dir}/${name}` : name);

const fmtBytes = (n, t) => {
  const u = t.gf_units;
  const f = (v) => v.toLocaleString(t.lang_id, { maximumFractionDigits: v >= 10 ? 0 : 1 });
  if (n >= 1024 ** 3) return `${f(n / 1024 ** 3)} ${u.gb}`;
  if (n >= 1024 ** 2) return `${f(n / 1024 ** 2)} ${u.mb}`;
  if (n >= 1024) return `${f(n / 1024)} ${u.kb}`;
  return `${n} ${u.b}`;
};

const Preview = ({ id, file, t }) => {
  const [text, setText] = useState({ path: '', data: null, failed: false });
  const isText = file.kind === 'text';
  useEffect(() => {
    if (!isText) return undefined;
    const ctl = new AbortController();
    fetch(api(id, 'text', file.path), { signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('failed'))))
      .then((data) => setText({ path: file.path, data, failed: false }), (e) => { if (e.name !== 'AbortError') setText({ path: file.path, data: null, failed: true }); });
    return () => ctl.abort();
  }, [id, file.path, isText]);
  const src = api(id, 'raw', file.path);
  return (
    <div className="gf-preview" data-testid="gf-preview">
      <div className="gf-preview-head">
        <span className="gf-preview-name">{file.path}</span>
        <span className="gf-dim">{fmtBytes(file.size, t)}</span>
        {file.kind && !isText && <a className="gf-open" href={src} target="_blank" rel="noreferrer">{t.gf_open}</a>}
      </div>
      {file.locked && <p className="gf-note">{t.gf_locked}</p>}
      {!file.locked && !file.kind && <p className="gf-note">{t.gf_unsupported}</p>}
      {!file.locked && file.kind === 'image' && <img className="gf-image" src={src} alt={file.path} decoding="async" />}
      {!file.locked && file.kind === 'audio' && <audio className="gf-media" controls preload="metadata" src={src} />}
      {!file.locked && file.kind === 'video' && <video className="gf-media" controls preload="metadata" src={src} />}
      {!file.locked && isText && text.path !== file.path && !text.failed && <StateView kind="loading" />}
      {!file.locked && isText && text.failed && <StateView kind="error" title={t.gf_error} />}
      {!file.locked && isText && text.path === file.path && text.data && (
        <>
          <pre className="gf-text">{text.data.text}</pre>
          {text.data.truncated && <p className="gf-note">{t.gf_truncated(fmtBytes(text.data.size, t))}</p>}
        </>
      )}
    </div>
  );
};

const GameFiles = ({ game, t }) => {
  const id = game.id;
  // Папка → { status, entries, total, next }; '' — корень
  const [dirs, setDirs] = useState({});
  const [open, setOpen] = useState(() => new Set(['']));
  const [sel, setSel] = useState(null);
  const previewRef = useRef(null);

  // Ответ папки в состояние: ok или ошибка. Страница дописывается к уже показанным (offset > 0)
  const apply = useCallback((dir, offset, p) => p.then((d) => setDirs((m) => ({ ...m, [dir]: { status: 'ok', entries: [...(offset ? m[dir]?.entries || [] : []), ...d.entries], total: d.total, next: d.next } })),
    () => setDirs((m) => ({ ...m, [dir]: { ...(m[dir] || { entries: [], total: 0 }), status: 'error' } }))), []);
  const fetchDir = useCallback((dir, offset) => fetch(api(id, 'list', dir, offset ? `&offset=${offset}` : '')).then((r) => (r.ok ? r.json() : Promise.reject(new Error('failed')))), [id]);
  const load = (dir, offset = 0) => {
    setDirs((m) => ({ ...m, [dir]: { ...(m[dir] || { entries: [], total: 0 }), status: 'loading' } }));
    apply(dir, offset, fetchDir(dir, offset));
  };
  useEffect(() => { apply('', 0, fetchDir('', 0)); }, [apply, fetchDir]);

  const toggle = (dir) => {
    const was = open.has(dir);
    setOpen((s) => { const n = new Set(s); if (was) n.delete(dir); else n.add(dir); return n; });
    if (!was && !dirs[dir]) load(dir);
  };
  const pick = (dir, e) => {
    setSel({ path: join(dir, e.name), size: e.size, kind: e.kind || '', locked: !!e.locked });
    // На телефоне предпросмотр над деревом: подводим к нему окно
    previewRef.current?.scrollIntoView({ block: 'nearest' });
  };

  const rows = [];
  const walk = (dir, depth) => {
    const d = dirs[dir];
    if (!d) return;
    for (const e of d.entries) {
      const path = join(dir, e.name);
      if (e.type === 'dir') {
        const isOpen = open.has(path);
        rows.push(
          <button key={path} type="button" className={`gf-row gf-dir${isOpen ? ' open' : ''}${e.locked ? ' locked' : ''}`} style={{ paddingLeft: 8 + depth * 16 }}
            onClick={() => (e.locked ? pick(dir, { ...e, size: 0 }) : toggle(path))} aria-expanded={e.locked ? undefined : isOpen}>
            <span className="gf-chev"><IconChevronRight /></span>
            <span className="gf-name">{e.name}</span>
            {e.count != null && <span className="gf-dim">{t.gf_items(e.count)}</span>}
          </button>,
        );
        if (isOpen && !e.locked) walk(path, depth + 1);
      } else {
        rows.push(
          <button key={path} type="button" className={`gf-row gf-file${sel?.path === path ? ' active' : ''}${e.locked ? ' locked' : ''}`} style={{ paddingLeft: 8 + depth * 16 + 20 }} onClick={() => pick(dir, e)}>
            <span className="gf-name">{e.name}</span>
            <span className="gf-dim">{fmtBytes(e.size, t)}</span>
          </button>,
        );
      }
    }
    if (d.status === 'loading' && dir) rows.push(<div key={`${dir}!l`} className="gf-note" style={{ paddingLeft: 8 + depth * 16 + 20 }}>…</div>);
    if (d.status === 'error') rows.push(<div key={`${dir}!e`} style={{ paddingLeft: 8 + depth * 16 + 20 }}><StateView kind="error" title={t.gf_error} onRetry={() => load(dir, d.entries.length)} retryLabel={t.retry} /></div>);
    else if (d.status === 'ok' && !d.entries.length) rows.push(<div key={`${dir}!0`} className="gf-note" style={{ paddingLeft: 8 + depth * 16 + 20 }}>{t.gf_empty}</div>);
    if (d.next) rows.push(<button key={`${dir}!m`} type="button" className="gf-row gf-more" style={{ paddingLeft: 8 + depth * 16 + 20 }} disabled={d.status === 'loading'} onClick={() => load(dir, d.next)}>{t.gf_more(d.total - d.entries.length)}</button>);
  };
  walk('', 0);

  const root = dirs[''];
  return (
    <div className="gf" data-testid="game-files">
      <p className="gf-hint">{t.gf_hint}</p>
      <div className="gf-layout">
        <div className="gf-side" ref={previewRef}>
          {sel ? <Preview id={id} file={sel} t={t} /> : <p className="gf-note gf-pick">{t.gf_pick}</p>}
        </div>
        <nav className="gf-tree" aria-label={t.gf_root}>
          {!root || (root.status === 'loading' && !root.entries.length) ? <StateView kind="loading" /> : null}
          {rows}
        </nav>
      </div>
    </div>
  );
};

export default GameFiles;
