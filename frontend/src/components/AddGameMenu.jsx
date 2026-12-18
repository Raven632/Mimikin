import { useEffect, useId, useRef, useState } from 'react';
import { useLayer } from '../layers';
import { usePlacement } from '../placement';
import { useClosing } from '../useClosing';
import { useSheetSwipe } from '../sheet';
import { jdRefused, refreshJobs } from '../jdJobs';
import SheetHandle from './SheetHandle';
import { IconClose, IconLink, IconUpload } from './icons';

// «Добавить игру» у владельца: файлы или архив с компьютера — или ссылка (MEGA, gofile, страница сайта…), её качает MyJDownloader.
// Тот же вызов, что поле «Ссылка на файл» в окне игры «Найти»: POST /api/downloads { url } — сервер сам разбирает, что за ссылка, и
// отказывает понятной причиной. Скачанное само встаёт игрой в библиотеку. У человека с правом загрузки меню нет: ссылки — не его
// (сервер их ему и не откроет, utils/access.js), кнопка сразу просит файлы.
// Выбор файлов открываем сразу, в самом нажатии: после ухода окошка браузер уже не посчитал бы его жестом человека (iOS не откроет выбор).
// Сервер после скачивания сам спросит, если архив похож на новую версию игры из библиотеки
// anchor — узел кнопки в шапке (узла нет — где кнопки нет: плитка пустой библиотеки, меню шапки): окошко тогда стоит на месте кнопки
// (free), а на телефоне всегда шторка (sheet)
const AddGameMenu = ({ t, mode, anchor, onFiles, onClose: leave, onOpenSettings, showToast }) => {
  const ref = useRef(null);
  const sheet = mode === 'sheet';
  const [closing, close] = useClosing(leave, sheet ? 'sheet' : 'pop');
  usePlacement(ref);
  useSheetSwipe(ref, close);
  useLayer(ref, close, sheet ? { focus: 'self' } : { history: false, trap: false, focus: false, modal: false });
  useEffect(() => {
    if (sheet) return undefined;
    const down = (e) => { if (!ref.current?.contains(e.target) && !anchor?.current?.contains(e.target)) close(); };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [sheet, anchor, close]);

  // MyJDownloader подключён? Ответ ещё не пришёл (null) — поле как обычно: отказ всё равно придёт с причиной «off»
  const [jdOn, setJdOn] = useState(null);
  useEffect(() => {
    let alive = true;
    fetch('/api/settings').then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive && d) setJdOn(!!d.myjd?.set); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  // Меню могли закрыть, пока запрос шёл: ошибку тогда показываем сообщением, иначе её никто не увидит
  const gone = useRef(false);
  useEffect(() => () => { gone.current = true; }, []);
  const errId = useId();
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const send = async (e) => {
    e.preventDefault();
    let link = url.trim();
    if (!link || busy) return;
    // Без схемы («mega.nz/file/…») браузер своим пузырём не пропустил бы поле: дописываем сами
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(link)) link = `https://${link}`;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/downloads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: link }) });
      const d = await res.json().catch(() => ({}));
      if (res.ok) {
        // Ход — в списке загрузок в шапке: сервер записал загрузку сразу
        refreshJobs();
        showToast?.(t.jd_panel.started);
        close();
        return;
      }
      // Не взялось: причина под полем, ссылка остаётся — её можно поправить
      const why = jdRefused(t, d, res.status);
      if (gone.current) showToast?.(why, 'error'); else setError(why);
    } catch {
      if (gone.current) showToast?.(t.err_net, 'error'); else setError(t.err_net);
    } finally {
      setBusy(false);
    }
  };

  const body = (
    <>
      <button type="button" className="header-menu-item" onClick={() => { onFiles(); close(); }}>
        <span className="header-menu-icon"><IconUpload /></span>
        <span>{t.add_files}</span>
      </button>
      <div className="header-menu-sep" />
      <div className="add-link">
        <div className="header-menu-item add-link-name">
          <span className="header-menu-icon"><IconLink /></span>
          <span>{t.add_by_link}</span>
        </div>
        {jdOn === false ? (
          <p className="cat-code-note">{t.add_jd_off} <button type="button" className="state-action" onClick={() => { leave(); onOpenSettings?.('downloads'); }}>{t.find_jd_settings}</button></p>
        ) : (
          <form className="cat-link-form" onSubmit={send} noValidate>
            <input type="url" inputMode="url" value={url} onChange={(e) => { setUrl(e.target.value); setError(''); }} maxLength={2000}
              placeholder={t.add_link_placeholder} aria-label={t.cat_link} aria-invalid={!!error} aria-describedby={error ? errId : undefined}
              autoComplete="off" spellCheck={false} />
            <button type="submit" className="btn2" disabled={!url.trim() || busy}>{t.jd_download}</button>
          </form>
        )}
        {error && <p id={errId} className="set-status add-link-bad" role="alert">{error}</p>}
      </div>
    </>
  );

  if (!sheet) {
    return <div ref={ref} className={`find-fpop add-pop${mode === 'free' ? ' free' : ''}${closing ? ' closing' : ''}`} role="dialog" aria-label={t.add_game} tabIndex={-1}>{body}</div>;
  }
  return (
    <>
      <div className={`find-fscrim${closing ? ' closing' : ''}`} aria-hidden="true" onClick={close} />
      <div ref={ref} className={`find-fsheet add-sheet${closing ? ' closing' : ''}`} role="dialog" aria-modal="true" aria-label={t.add_game} tabIndex={-1}>
        <SheetHandle />
        <div className="find-fsheet-head" data-sheet-grip>
          <h3>{t.add_game}</h3>
          <button type="button" className="find-fsheet-x" onClick={close} aria-label={t.close}><IconClose /></button>
        </div>
        <div className="find-fsheet-body">{body}</div>
      </div>
    </>
  );
};

export default AddGameMenu;
