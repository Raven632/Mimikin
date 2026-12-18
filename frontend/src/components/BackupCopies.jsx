import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { confirmDialog } from '../confirm';
import { errorText, httpError, serverWords } from '../apiError';
import { fmtSize } from '../formatUnits';
import { getCoverUrl } from '../coverUrl';
import { saveResponse } from '../saveFile';
import { standPlan } from '../restoreStand';
import { layersDepth } from '../layers';
import StateView from './StateView';
import Toggle from './SetToggle';
import BrandMark from './BrandMark';
import HelpTitle from './Help';
import DoneMark from './DoneMark';
import { IconChevronDown, IconShelf } from './icons';
import { useMedia } from '../useMedia';
import { reducedMotion } from '../motion';

async function call(method, url, body) {
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw httpError(res, data);
  return data;
}

// Время в мс; сервер может прислать и секунды
const atMs = (at) => (at && at < 1e12 ? at * 1000 : at || 0);
const fmtAt = (at, lang) => new Date(atMs(at)).toLocaleString(lang, { day: 'numeric', month: 'short', year: new Date(atMs(at)).getFullYear() === new Date().getFullYear() ? undefined : 'numeric', hour: '2-digit', minute: '2-digit' });

// Состояния второго места, при которых диска просто нет. Спокойный случай, только пока место и не включено (второго диска ещё нет);
// включено, а диска нет — уже поломка, её показываем
const NOT_CONNECTED = ['not-mounted', ''];

// Причина словами: код из своей таблицы (проверки, второго места), иначе текст сервера как есть (на чужом языке — «в журнале»)
const whyWord = (t, why, words) => (typeof words?.[why] === 'string' ? words[why] : serverWords(t, why || '', ''));

// Стойка после восстановления: по гнезду на игру копии. Играют только ряды, видные без прокрутки (restoreStand.js); остальные
// появляются разом, пока счёт добегает до общего числа. Стойка не листается сама — прокрутка включается после конца.
// Esc и «Пропустить» — сразу в конец. Только transform и opacity
export const RestoreStand = ({ t, items, onLibrary }) => {
  const total = items.length;
  const present = items.map((it) => !!it.there);
  const on = present.filter(Boolean).length;
  const off = total - on;
  const rackRef = useRef(null);
  const boxRef = useRef(null);
  const nRef = useRef(null);
  const onRef = useRef(null);
  const offRef = useRef(null);
  const barOn = useRef(null);
  const barOff = useRef(null);
  const [phase, setPhase] = useState(total ? 'play' : 'done');
  const [plan, setPlan] = useState(null);
  const [restIn, setRestIn] = useState(false);
  const [only, setOnly] = useState(false);
  const skipRef = useRef(null);
  const reduced = useRef(reducedMotion()).current;

  // Сколько игр в ряду и сколько рядов видно без прокрутки — меряем один раз, до первого кадра
  useLayoutEffect(() => {
    const rack = rackRef.current;
    if (!rack || !total) return;
    const slots = rack.children;
    const cols = Math.max(1, getComputedStyle(rack).gridTemplateColumns.split(' ').length);
    const rowH = slots[cols] ? slots[cols].offsetTop - slots[0].offsetTop : slots[0].offsetHeight + 8;
    const rows = Math.max(1, Math.floor((rack.clientHeight + 8) / Math.max(1, rowH)));
    setPlan(standPlan({ present, cols, rows, reduced }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    if (!plan || phase !== 'play') return undefined;
    const rack = rackRef.current;
    let dead = false;
    let raf = 0;
    const anims = [];
    const add = (el, frames, opts) => {
      const a = el.animate(frames, { fill: 'backwards', ...opts });
      // Заведена, но стоит на нуле, пока не загрузятся обложки: все тронутся в один миг
      a.pause();
      a.currentTime = 0;
      anims.push(a);
    };
    const EASE = 'cubic-bezier(.2, 0, 0, 1)';
    plan.slots.forEach((s, i) => {
      const el = rack.children[i];
      const img = el.querySelector('img, .rb-nocover');
      const edge = el.querySelector('.rb-edge');
      const mark = el.querySelector('.rb-mark');
      if (reduced) {
        [img, edge, mark].filter(Boolean).forEach((x) => add(x, [{ opacity: 0 }, { opacity: 1 }], { delay: s.at, duration: s.dur }));
        return;
      }
      // Входит сверху в гнездо, на 4 % проходит дальше и садится
      if (img) add(img, [{ transform: 'translateY(-104%)', easing: EASE }, { transform: 'translateY(4%)', offset: 0.75, easing: 'ease-out' }, { transform: 'translateY(0)' }], { delay: s.at, duration: s.dur });
      // Кромка загорается тремя кадрами по 80 мс и остаётся золотой
      if (edge) add(edge, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { delay: s.seat, duration: 240, easing: 'steps(3, end)' });
      if (mark) add(mark, [{ opacity: 0 }, { opacity: 1 }], { delay: s.seat + 60, duration: 120 });
    });

    const paint = (n, nOn) => {
      if (nRef.current) nRef.current.textContent = n;
      if (onRef.current) onRef.current.textContent = nOn;
      if (offRef.current) offRef.current.textContent = n - nOn;
      if (barOn.current) barOn.current.style.width = `${(nOn / total) * 100}%`;
      if (barOff.current) barOff.current.style.width = `${((n - nOn) / total) * 100}%`;
    };
    const finish = () => {
      if (dead) return;
      dead = true;
      cancelAnimationFrame(raf);
      anims.forEach((a) => a.cancel());
      setRestIn(true);
      setPhase('done');
    };
    skipRef.current = finish;
    paint(0, 0);
    // Один рывок к стойке до начала, дальше она стоит на месте
    boxRef.current?.scrollIntoView?.({ block: 'nearest' });

    // Ждём обложки только первых рядов, и недолго: без них гнёзда въехали бы пустыми
    const imgs = [...rack.querySelectorAll('img')].slice(0, plan.vis).filter((im) => !im.complete);
    const ready = Promise.race([Promise.allSettled(imgs.map((im) => im.decode?.() ?? Promise.resolve())), new Promise((r) => setTimeout(r, 700))]);
    ready.then(() => {
      if (dead) return;
      const t0 = performance.now();
      anims.forEach((a) => a.play());
      let shown = false;
      const tick = (now) => {
        if (dead) return;
        const at = now - t0;
        const { n, on: nOn } = plan.countAt(at);
        paint(n, nOn);
        if (!shown && plan.rest && at >= plan.restAt) { shown = true; setRestIn(true); }
        if (at >= plan.end) { finish(); return; }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    });
    return () => { dead = true; cancelAnimationFrame(raf); anims.forEach((a) => a.cancel()); skipRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan]);

  // Esc, пока идёт стойка, только пропускает её: окно настроек остаётся (слой Esc уважает отменённое событие).
  // Но если поверх стойки открылось своё окно («Где найти», подтверждение), Esc закрывает его, а стойку не трогает
  useEffect(() => {
    if (phase !== 'play') return undefined;
    const depth = layersDepth();
    const key = (e) => {
      if (e.key !== 'Escape' || !skipRef.current || layersDepth() > depth) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      skipRef.current();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [phase]);

  const playing = phase === 'play';
  const hint = !total ? t.rs_empty : !on ? t.rs_none_there : off ? t.rs_hint : t.rs_all_there;
  return (
    <div className="rb-stand" ref={boxRef}>
      <div className="rb-tally">
        <div className="rb-big" aria-hidden="true"><b ref={nRef}>{playing ? 0 : total}</b><span>{t.rs_of} {total}</span></div>
        <div className="rb-split" aria-hidden="true">
          <span className="on">{t.rs_there}<b ref={onRef}>{playing ? 0 : on}</b></span>
          <span className="off">{t.rs_gone}<b ref={offRef}>{playing ? 0 : off}</b></span>
        </div>
        <div className="rb-bar" aria-hidden="true"><i className="on" ref={barOn} style={playing ? undefined : { width: `${(on / total) * 100}%` }} /><i className="off" ref={barOff} style={playing ? undefined : { width: `${(off / total) * 100}%` }} /></div>
      </div>
      {total > 0 && (
        <div ref={rackRef} className={`rb-rack${playing ? ' rb-play' : ''}${restIn ? ' rb-rest-in' : ''}${only ? ' only' : ''}`} role="group" aria-label={t.rs_rack}>
          {items.map((it, i) => {
            const cover = it.cover ? getCoverUrl(it) : null;
            const art = cover ? <img src={cover} alt="" loading="lazy" decoding="async" /> : <span className="rb-nocover"><BrandMark size={18} /></span>;
            // Остальные скрыты до общего проявления; плавно — только неполный ряд, выглядывающий снизу: сотни переходов разом ничего не добавят
            const rest = playing && plan && i >= plan.vis ? (i < plan.vis + plan.cols ? ' rest peek' : ' rest') : '';
            return it.there
              ? <div key={it.id} className={`rb-slot on${rest}`} title={it.title}>{art}<i className="rb-edge" /></div>
              : <div key={it.id} className={`rb-slot off${rest}`} title={t.rs_slot_off(it.title)}>
                {art}<span className="rb-mark"><IconShelf /></span>
              </div>;
          })}
        </div>
      )}
      <p className="set-hint rb-end" role="status">{playing ? '' : hint}</p>
      <div className="rb-foot">
        {off > 0 && <Toggle checked={only} onChange={(v) => { setOnly(v); if (rackRef.current) rackRef.current.scrollTop = 0; }} label={t.rs_only} busy={playing} />}
        {playing
          ? <button type="button" className="meta-status-btn" onClick={() => skipRef.current?.()}>{t.rs_skip}</button>
          : <button type="button" className="continue-btn" onClick={onLibrary}>{t.rs_library}</button>}
      </div>
    </div>
  );
};

// Итог восстановления: строка «Готово…» сразу, стойка — когда ответ пришёл. Нет списка игр (старый ответ) — перечень серых, как раньше
export const RestoreResult = ({ t, result, onLibrary, Summary }) => (
  <div className="set-result">
    <p role="status">{t.restore_done(result.games, result.shelved?.length || 0, result.saves)}</p>
    {result.items
      ? <RestoreStand t={t} items={result.items} onLibrary={onLibrary} />
      : result.shelved?.length > 0 && (
        <details>
          <Summary>{t.restore_shelved}</Summary>
          {result.shelved.join(', ')}
        </details>
      )}
  </div>
);

// Где лежит копия: здесь, во втором месте или в обоих
const placeOf = (copy) => (copy.here && copy.second ? 'both' : copy.second ? 'second' : 'here');

// open/onToggle — только на телефоне: строка нажимается целиком и раскрывает под собой «Восстановить» и «Скачать». Рядом по две плиты
// на каждую из десятка копий превращали экран в стену одинаковых кнопок. showWhere — слово «здесь» пишем, лишь когда копии лежат
// в разных местах: иначе оно в каждой строке говорит одно и то же
const CopyRow = ({ t, lang, copy, busy, restoring, ask, error, onRestore, onDownload, phone, open, onToggle, showWhere }) => {
  const [pass, setPass] = useState('');
  const info = (
    <>
      <span className="bk-date">{fmtAt(copy.at, lang)}</span>
      <span className="bk-size">{fmtSize(copy.size, t)}</span>
      {showWhere && <span className="bk-where">{t.bk_where[placeOf(copy)]}</span>}
      {copy.locked && <span className="bk-flag" data-tip={t.bk_locked_tip}>{t.bk_locked}</span>}
      <span className={`bk-flag${copy.verified ? ' ok' : ''}`}>{copy.verified ? t.bk_verified : t.bk_unverified}</span>
    </>
  );
  const acts = (
    <span className="bk-row-act">
      <button type="button" className="meta-status-btn" disabled={busy} onClick={() => onRestore(copy, ask ? pass : undefined, !!ask)}>
        {restoring ? t.restore_busy : t.bk_restore}
      </button>
      <button type="button" className="meta-status-btn subtle" disabled={busy} onClick={() => onDownload(copy)}>{t.bk_download}</button>
    </span>
  );
  // Пароль просят после попытки восстановить — строка к этому моменту раскрыта, но пусть остаётся раскрытой и дальше
  const shown = open || ask || restoring;
  return (
    <li className="bk-row" data-copy={copy.name}>
      {phone ? (
        <>
          <button type="button" className="bk-row-main bk-row-tap" aria-expanded={shown} onClick={onToggle}>
            {info}
            <span className="bk-caret" aria-hidden="true"><IconChevronDown /></span>
          </button>
          {shown && acts}
        </>
      ) : (
        <div className="bk-row-main">{info}{acts}</div>
      )}
      {ask && (
        <label className="auth-field bk-pass">
          <span className="auth-label">{t.bk_pass_label}</span>
          <input type="password" autoComplete="off" value={pass} onChange={(e) => setPass(e.target.value)} aria-describedby={`bk-pass-why-${copy.name}`} />
          <span className="set-hint" id={`bk-pass-why-${copy.name}`}>{t.bk_pass_why}</span>
        </label>
      )}
      {/* Ошибка восстановления — у той копии, которую восстанавливали, а не наверху вкладки */}
      {error && <div className="auth-error" role="alert">{error}</div>}
    </li>
  );
};

const PlaceSection = ({ t, place, reload, showToast, how }) => {
  const [busy, setBusy] = useState(false);
  const [path, setPath] = useState('');
  const act = async (body) => {
    setBusy(true);
    try { await call('POST', '/api/backup/place', body); await reload(); } catch (err) { showToast?.(errorText(t, err, { offline: t.srv_lost }), 'error'); } finally { setBusy(false); }
  };
  const st = place?.state || '';
  const lost = NOT_CONNECTED.includes(st);
  const calm = lost && !place?.on;
  const state = t.bk_place_state[st] || st;
  return (
    <section className="set-section" data-section="backup-place">
      <HelpTitle t={t} title={t.bk_place_title} hint={t.bk_place_hint} />
      {calm ? (
        <div className="bk-calm">
          <p className="set-hint"><b>{t.bk_place_none}</b> {t.bk_place_calm}</p>
          {/* BACKUP_HOST_DIR и docker compose — в README: в окне одна фраза и ссылка (how) */}
          <p className="set-hint">{t.bk_place_docker} {how}</p>
          {/* Папка по умолчанию на том же диске, что библиотека: класть туда можно, но только если человек сам включит */}
          {place?.sameDisk && <Toggle checked={false} onChange={(v) => act({ on: v })} busy={busy} label={t.bk_place_on} hint={t.bk_same_disk} />}
        </div>
      ) : (
        <>
          <dl className="bk-facts">
            <dt>{t.bk_place_state_label}</dt><dd className={st === 'ok' ? 'bk-good' : st === 'off' ? undefined : 'bk-warn'}>{state}</dd>
            {place.path && <><dt>{t.bk_place_path}</dt><dd><code>{place.path}</code></dd></>}
            {place.hostPath && <><dt>{t.bk_place_host}</dt><dd><code>{place.hostPath}</code></dd></>}
            {place.free > 0 && <><dt>{t.bk_place_free}</dt><dd>{fmtSize(place.free, t)}</dd></>}
          </dl>
          {lost && <p className="set-hint bk-warn" role="status">{t.bk_place_lost}</p>}
          {place.sameDisk && <p className="set-hint bk-warn">{t.bk_same_disk}</p>}
          <Toggle checked={!!place.on} onChange={(v) => act({ on: v })} busy={busy} label={t.bk_place_on} hint={t.bk_place_on_hint} />
          {/* Чужая метка — взять папку себе; метки нет совсем (новый или заменённый диск на том же пути) — начать копии здесь */}
          {(st === 'foreign-mark' || st === 'missing-mark') && (
            <div>
              <p className="set-hint">{st === 'foreign-mark' ? t.bk_place_foreign : t.bk_place_newdisk}</p>
              <button type="button" className="meta-status-btn" disabled={busy} onClick={() => act({ adopt: true })}>{st === 'foreign-mark' ? t.bk_place_adopt : t.bk_place_adopt_new}</button>
            </div>
          )}
        </>
      )}
      {/* Без Docker путь задают прямо здесь; в Docker он приходит из .env (BACKUP_HOST_DIR) */}
      {!place?.hostPath && (
        <form className="bk-path" onSubmit={(e) => { e.preventDefault(); if (path.trim()) act({ path: path.trim() }); }}>
          <label className="auth-field">
            <span className="auth-label">{t.bk_place_set}</span>
            <input type="text" value={path} placeholder={place?.path || '/mnt/backup'} onChange={(e) => setPath(e.target.value)} />
          </label>
          <button type="submit" className="meta-status-btn" disabled={busy || !path.trim()}>{t.bk_place_save}</button>
        </form>
      )}
    </section>
  );
};

const BackupCopies = ({ t, lang, showToast, onLibraryChanged, onToLibrary, onData, Summary, how = null }) => {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState('');
  const [restoring, setRestoring] = useState('');
  const [ask, setAsk] = useState('');
  // Раскрытая строка копии на телефоне — одна за раз
  const [opened, setOpened] = useState('');
  const phone = useMedia('(max-width: 560px)');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  // Ошибка восстановления из списка: { name, text } — показывается в строке этой копии
  const [rowError, setRowError] = useState(null);
  const [done, setDone] = useState('');

  // Строка «Копии» в обзоре настроек берёт новейшую копию и итоги проверок отсюда, пока вкладка открыта
  useEffect(() => { if (data) onData?.(data); }, [data, onData]);

  const reload = useCallback(async () => {
    try { setData(await call('GET', '/api/backup/copies')); setFailed(''); } catch (err) { setFailed(errorText(t, err, { offline: t.srv_lost })); }
  }, [t]);
  useEffect(() => {
    let alive = true;
    call('GET', '/api/backup/copies').then((d) => { if (alive) setData(d); }, (err) => { if (alive) setFailed(errorText(t, err, { offline: t.srv_lost })); });
    return () => { alive = false; };
  }, [t]);

  // Копия и проверка идут под одним замком: пока одна идёт, вторая получит 409
  const run = async (kind, fn) => {
    setBusy(kind); setError(''); setRowError(null); setDone('');
    try { await fn(); await reload(); setDone(kind); setTimeout(() => setDone((d) => (d === kind ? '' : d)), 1800); } catch (err) {
      setError(err.status === 409 ? t.bk_busy : errorText(t, err, { offline: t.srv_lost }));
    } finally { setBusy(''); }
  };
  const makeNow = () => run('make', () => call('POST', '/api/backup/copies'));
  const check = () => run('check', () => call('POST', '/api/backup/check'));
  const setAuto = (v) => run('auto', () => call('POST', '/api/settings/options', { name: 'backup_auto', value: v }));

  const download = async (copy) => {
    setBusy('dl');
    try {
      const res = await fetch(`/api/backup/copies/${encodeURIComponent(copy.name)}?from=${copy.here ? 'here' : 'second'}`);
      if (!res.ok) throw httpError(res, await res.json().catch(() => ({})));
      await saveResponse(res, copy.name);
    } catch (err) { showToast?.(errorText(t, err, { offline: t.srv_lost }), 'error'); } finally { setBusy(''); }
  };

  // Спрашиваем один раз; пароль нужен, только если копия под другим паролем (400 backup-password) — тогда строка просит его
  const restore = async (copy, password, confirmed) => {
    if (!confirmed && !(await confirmDialog({ title: t.restore_q, name: copy.name, text: t.restore_text, confirmLabel: t.restore_go }))) return;
    setRestoring(copy.name); setError(''); setRowError(null); setResult(null);
    try {
      const data = await call('POST', `/api/backup/copies/${encodeURIComponent(copy.name)}/restore`, { from: copy.here ? 'here' : 'second', ...(password ? { password } : {}) });
      setAsk('');
      setResult(data);
      onLibraryChanged?.();
      reload();
    } catch (err) {
      if (err.reason === 'backup-password') setAsk(copy.name);
      setRowError({ name: copy.name, text: errorText(t, err, { fallback: t.restore_err, offline: t.srv_lost }) });
    } finally { setRestoring(''); }
  };

  if (failed) return <section className="set-section"><div className="auth-error" role="alert">{failed}</div></section>;
  // Слово «здесь» — только если копии лежат в разных местах
  const mixed = new Set((data?.copies || []).map(placeOf)).size > 1;
  if (!data) return <section className="set-section" data-section="backup-copies"><StateView kind="loading" /></section>;
  const last = data.last;
  const chk = data.check;
  const checkLine = !chk?.at ? t.bk_check_none
    // «Копий ещё нет» — не сбой проверки
    : chk.why === 'no-copies' ? t.bk_check_nocopies
      : chk.ok === false ? t.bk_check_bad(fmtAt(chk.at, lang), whyWord(t, chk.why, t.bk_check_why))
        : t.bk_check_ok(fmtAt(chk.at, lang), chk.games);
  return (
    <>
      <section className="set-section" data-section="backup-auto">
        <HelpTitle t={t} title={t.bk_auto_title} hint={t.bk_auto_hint} />
        <Toggle checked={!!data.auto} onChange={setAuto} busy={!!busy || !!restoring} label={t.bk_auto_on} />
        <p className="set-hint">
          {last?.at ? (last.ok === false ? t.bk_last_fail(fmtAt(last.at, lang), whyWord(t, last.why, t.bk_check_why)) : t.bk_last(fmtAt(last.at, lang))) : t.bk_last_none}
          {' '}
          {checkLine}
        </p>
        {last?.second?.ok === false && <p className="set-hint bk-warn">{t.bk_second_fail(whyWord(t, last.second.why, t.bk_second_why))}</p>}
        {!data.password && <p className="set-hint bk-note">{t.bk_nopass}</p>}
        <div className="bk-actions">
          <button type="button" className="save-btn set-submit" disabled={!!busy} aria-busy={busy === 'make' || undefined} data-done={done === 'make' ? '' : undefined} onClick={makeNow}>
            <DoneMark done={done === 'make'} word>{busy === 'make' ? t.bk_making : t.bk_make}</DoneMark>
          </button>
          <button type="button" className="meta-status-btn" disabled={!!busy} aria-busy={busy === 'check' || undefined} onClick={check}>{busy === 'check' ? t.bk_checking : t.bk_check}</button>
        </div>
        <div className="auth-error" role="alert" aria-live="assertive">{error}</div>
      </section>
      <section className="set-section" data-section="backup-list">
        <HelpTitle t={t} title={t.bk_all_title} hint={t.bk_all_hint} />
        {data.copies?.length ? (
          <ul className="bk-list">
            {data.copies.map((c) => (
              <CopyRow key={c.name} t={t} lang={lang} copy={c} phone={phone} open={opened === c.name} onToggle={() => setOpened(opened === c.name ? '' : c.name)} showWhere={mixed} busy={!!busy || !!restoring} restoring={restoring === c.name} ask={ask === c.name} error={rowError?.name === c.name ? rowError.text : ''}
                onRestore={restore} onDownload={download} />
            ))}
          </ul>
        ) : <p className="set-hint">{t.bk_all_none}</p>}
        {result && <RestoreResult t={t} result={result} onLibrary={onToLibrary} Summary={Summary} />}
      </section>
      <PlaceSection t={t} place={data.place} reload={reload} showToast={showToast} how={how} />
    </>
  );
};

export default BackupCopies;
