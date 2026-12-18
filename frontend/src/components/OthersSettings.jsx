import { useEffect, useRef, useState } from 'react';
import { errorText } from '../apiError';
import { confirmDialog } from '../confirm';
import { clearNotes, notesCount } from '../friendMail';
import { ghostsDevice, setGhosts } from '../ghosts';
import { block, loadOthers, saveOthers, setGameHidden, unblock } from '../others';
import useDone from '../useDone';
import DoneMark from './DoneMark';
import StateView from './StateView';
import Toggle from './SetToggle';

// «Для других» (Настройки → Приватность): как видят человека другие люди библиотеки. Имя вместо логина, выключатель «Меня видно
// другим», скрытые игры, блокировки, прогресс и честный список «что о вас видно». Сервер: api/src/services/others.js; состояние
// самого человека лежит ещё и в me.others (others.js), а здесь — полный ответ GET /api/account/others со списками.
// Другие части этого списка («Сейчас здесь», записки, советы) дописывают свои строки в «Что о вас видно» сами
const OthersSettings = ({ t, showToast, me }) => {
  const O = t.others;
  const [d, setD] = useState(null);
  const [failed, setFailed] = useState(false);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState('');
  // Что сейчас сохраняется: 'name', 'visible', 'share' или id игры/человека — переключатель тускнеет до ответа сервера
  const [busy, setBusy] = useState('');
  const [picking, setPicking] = useState(false);
  // Сколько записок на картах оставил человек; null — пока не пришло (строки нет)
  const [notes, setNotes] = useState(null);
  const [done, markDone] = useDone();
  const named = useRef('');
  // Призраки (ghosts.js) — выбор этого устройства: видеть других в той же игре на той же карте и быть видимым им. Стоят под «Меня
  // видно другим» (раньше — в «Вид и игра»): тот выключен — призраков нет на всех устройствах, и переключатель тусклый и выключен, как
  // «Показывать, во что играю». Выбор устройства при этом помнится и снова действует, когда аккаунт включат. «Видеть и свои
  // устройства» — проверка в одиночку, она в «Для проверки» (SettingsModal, GhostsMine)
  const [ghostsHere, setGhostsHere] = useState(ghostsDevice);
  const pickGhosts = (v) => { setGhosts(v ? 'on' : ''); setGhostsHere(v); };

  const load = () => loadOthers().then((r) => { setD(r); setFailed(false); }, () => setFailed(true));
  useEffect(() => {
    notesCount().then(setNotes);
    load();
    // Изменили с другого устройства или в окне игры («Скрыть игру от других»): список перечитывается
    window.addEventListener('rpg-others', load);
    return () => window.removeEventListener('rpg-others', load);
  }, []);
  // Поле следует за сервером, пока человек в нём ничего не менял: иначе его набор затёрся бы фоновым обновлением
  useEffect(() => {
    if (d && name === named.current) setName(d.name);
    if (d) named.current = d.name;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- только смена имени на сервере
  }, [d?.name]);

  const run = async (key, fn, onError) => {
    setBusy(key);
    try { return await fn(); } catch (err) {
      if (onError) onError(err); else showToast?.(errorText(t, err, { offline: t.srv_lost }), 'error');
      return undefined;
    } finally { setBusy(''); }
  };

  if (failed && !d) return <StateView kind="error" title={O.load_error} onRetry={load} retryLabel={t.retry} />;
  if (!d) return <StateView kind="loading" />;

  const trimmed = name.trim();
  const saveName = (e) => {
    e.preventDefault();
    setNameError('');
    return run('name', async () => {
      const own = await saveOthers({ name: trimmed });
      markDone();
      showToast?.(O.name_saved(own.name || own.fallback), 'success');
      await load();
    }, (err) => setNameError(err.reason === 'shown-taken' ? O.name_taken : err.reason === 'shown-bad' ? O.name_bad : errorText(t, err, { offline: t.srv_lost })));
  };

  const setVisible = (v) => run('visible', async () => { await saveOthers({ visible: v }); await load(); });
  const setShowGame = (v) => run('showGame', async () => { await saveOthers({ showGame: v }); await load(); });
  const setShare = (v) => run('share', async () => { await saveOthers({ share: v }); await load(); });
  const showGame = (g) => run(g.id, async () => { await setGameHidden(g.id, false); await load(); });
  const unblocking = (p) => run(p.id, async () => { await unblock(p.id); await load(); });
  const blocking = async (p) => {
    setPicking(false);
    if (!(await confirmDialog({ title: O.block_q(p.name), text: O.block_text, confirmLabel: O.block_go, danger: true }))) return;
    await run(p.id, async () => { await block(p.id); showToast?.(O.block_done(p.name), 'success'); await load(); });
  };

  const clearAll = async () => {
    if (!(await confirmDialog({ title: t.friendmail.notes_confirm_title, text: t.friendmail.notes_confirm_text, confirmLabel: t.friendmail.notes_erase, danger: true }))) return;
    await run('notes', async () => {
      const r = await clearNotes();
      if (!r.ok) throw new Error('notes');
      setNotes(0);
      showToast?.(t.friendmail.notes_cleared, 'success');
    });
  };

  const sharing = d.share === 'on';
  const owner = !!me?.isOwner;

  return (
    <>
      <form className="set-section set-form" onSubmit={saveName} noValidate data-section="others-name">
        <h3 className="set-title">{O.name_title}</h3>
        <label className="auth-field">
          <input type="text" name="others-name" autoComplete="off" spellCheck={false} maxLength={24} aria-label={O.name_title}
            value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!nameError} />
          <span className="auth-hint">{O.name_hint}</span>
        </label>
        {!d.name && <p className="set-hint" data-others="unset">{O.name_unset(d.fallback)}</p>}
        <div className="auth-error" role="alert" aria-live="assertive">{nameError}</div>
        <button type="submit" className="save-btn set-submit" disabled={busy === 'name' || trimmed === d.name} aria-busy={busy === 'name' || undefined} data-done={done ? '' : undefined}>
          <DoneMark done={done} word>{busy === 'name' ? t.saving : O.name_save}</DoneMark>
        </button>
      </form>

      <section className="set-section" data-section="others-games">
        <h3 className="set-title">{O.games_title}</h3>
        <Toggle checked={d.visible} onChange={setVisible} busy={busy === 'visible'} label={O.visible} hint={O.visible_hint} t={t} />
        <Toggle checked={d.visible && ghostsHere} onChange={pickGhosts} disabled={!d.visible} label={t.set_ghosts} hint={t.set_ghosts_hint} t={t} />
        {/* Название игры в «Сейчас здесь» — по умолчанию не показывается; при выключенном «Меня видно другим» вас там нет вовсе */}
        <Toggle checked={d.visible && !!d.showGame} onChange={setShowGame} busy={busy === 'showGame'} disabled={!d.visible} label={t.here.show_game} hint={t.here.show_game_hint} t={t} />
        {d.hidden.length > 0 && (
          <div className="others-list" data-others="hidden">
            <h4 className="set-subtitle">{O.hidden_title}</h4>
            <ul>
              {d.hidden.map((g) => (
                <li key={g.id} className="others-row" data-game={g.id}>
                  <span className="others-who">{g.title}</span>
                  <button type="button" className="meta-status-btn" disabled={busy === g.id} onClick={() => showGame(g)}>{O.hidden_show}</button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {notes > 0 && (
        <section className="set-section" data-section="others-notes">
          <div className="others-row" data-others="notes">
            <span className="others-who" data-others="notes-count">{t.friendmail.notes_count(notes)}</span>
            <button type="button" className="meta-status-btn danger" disabled={busy === 'notes'} onClick={clearAll}>{t.friendmail.notes_erase}</button>
          </div>
        </section>
      )}

      <section className="set-section" data-section="others-progress">
        <h3 className="set-title">{O.progress_title}</h3>
        <Toggle checked={sharing} onChange={setShare} busy={busy === 'share'} label={O.share} hint={O.share_hint} t={t} />
        {/* Прогресс закрыт и в ту, и в другую сторону, пока вас не видно; переключатель своё значение помнит */}
        {sharing && !d.visible && <p className="set-hint" data-others="share-hidden">{O.share_hidden}</p>}
      </section>

      <section className="set-section" data-section="others-blocked">
        <h3 className="set-title">{O.blocked_title}</h3>
        {d.blocked.length > 0 && (
          <ul className="others-list" data-others="blocked">
            {d.blocked.map((p) => (
              <li key={p.id} className="others-row" data-person={p.id}>
                <span className="others-who">{p.name}</span>
                <button type="button" className="meta-status-btn" disabled={busy === p.id} onClick={() => unblocking(p)}>{O.unblock}</button>
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="meta-status-btn" aria-expanded={picking} onClick={() => setPicking((v) => !v)}>{O.block_add}</button>
        {picking && (
          d.people.length
            ? (
              <ul className="others-pick" data-others="pick">
                {d.people.map((p) => (
                  <li key={p.id}><button type="button" className="meta-status-btn" data-person={p.id} onClick={() => blocking(p)}>{p.name}</button></li>
                ))}
              </ul>
            )
            : <p className="set-hint" data-others="pick-none">{O.block_none}</p>
        )}
      </section>

      <section className="set-section" data-section="others-seen">
        <h3 className="set-title">{O.seen_title}</h3>
        <div className="others-seen" data-others="seen-people">
          <h4 className="set-subtitle">{O.seen_people}</h4>
          <ul>
            {O.seen_people_items.map((text) => <li key={text}>{text}</li>)}
            <li data-others="seen-here">{t.here.about_here}</li>
            <li data-others="seen-game">{d.showGame ? t.here.about_game_on : t.here.about_game}</li>
            <li data-others="seen-invite">{t.here.about_invite}</li>
            <li data-others="seen-notes">{t.friendmail.privacy_notes}</li>
            <li data-others="seen-mail">{t.friendmail.privacy_mail}</li>
            <li data-others="seen-progress">{sharing ? O.seen_progress_on : O.seen_progress_off}</li>
          </ul>
        </div>
        {!owner && (
          <div className="others-seen" data-others="seen-owner">
            <h4 className="set-subtitle">{O.seen_owner}</h4>
            <ul>{O.seen_owner_items.map((text) => <li key={text}>{text}</li>)}</ul>
          </div>
        )}
      </section>
    </>
  );
};

export default OthersSettings;
