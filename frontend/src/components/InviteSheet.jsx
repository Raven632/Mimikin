import { useEffect, useMemo, useRef, useState } from 'react';
import { useLayer } from '../layers';
import { useClosing } from '../useClosing';
import { panelKind, useSheetSwipe } from '../sheet';
import { getCoverUrl } from '../coverUrl';
import { cancelInvite, invitePeople, isFinal, outFor, sendInvite, useInvites } from '../invites';
import { showToastNow } from './toastStore';
import PersonMark from './PersonMark';
import SheetHandle from './SheetHandle';
import StateView from './StateView';
import { IconClose } from './icons';

// «Позвать играть»: одно окно с двух входов. Из окна игры (game) — кого позвать в эту игру; из «Сейчас здесь» (person) — в какую игру
// звать этого человека. Два вида приглашения: «Рядом» (каждый в своей игре, встретитесь призраками; уходит сразу, игру запускать
// не нужно) и «Вместе» (ваша игра с комнатой «Играть вместе»: «Начать и позвать» закрывает окно и запускает её — приглашение уйдёт,
// как только комната откроется, TogetherPanel). Доступ проверяет сервер; чужие «нет» одинаковы (inv:send → not-found)
const SEARCH_MAX = 20;
const RECENT = 6;
const titleOf = (g) => g.displayTitle || g.title || g.id;

// Слово статуса и, пока приглашение живо, «Отменить»: общее для строк людей и для человека в шапке окна
const Status = ({ o, t }) => {
  const I = t.invite;
  if (!o) return null;
  return <span className={`inv-st ${['seen', 'yes'].includes(o.status) ? 'ok' : 'dim'}`} data-inv-status={o.status}>{I.status[o.status] || o.status}</span>;
};
const Withdraw = ({ o, t }) => (o && !isFinal(o.status)
  ? <button type="button" className="tg-kick inv-x" onClick={() => cancelInvite(o.id)} aria-label={t.invite.cancel} data-tip={t.invite.cancel} data-inv="cancel"><IconClose /></button>
  : null);

// На телефоне окно — лист снизу (уходит вниз и тянется за ручку), на компьютере гаснет как окно
const leaveKind = () => (panelKind() === 'sheet' ? 'sheet' : 'win');

const InviteSheet = ({ t, games, game = null, person = null, onClose, onStartTogether }) => {
  const I = t.invite;
  const ref = useRef(null);
  const [closing, close] = useClosing(onClose, leaveKind);
  useSheetSwipe(ref, close);
  useLayer(ref, close, { focus: 'self' });
  const { out } = useInvites();
  const [kind, setKind] = useState('nearby');
  const [busy, setBusy] = useState('');
  // Из окна игры: люди, которым она открыта (сервер), «в библиотеке» — первыми
  const [people, setPeople] = useState(null);
  // Не загрузился список: это не «никому не открыта», а ошибка с повтором. Уже показанный список при сбое фонового обновления не трогаем
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const gameId = game?.id;
  useEffect(() => {
    if (!gameId) return undefined;
    let alive = true;
    const load = () => invitePeople(gameId).then((r) => {
      if (!alive) return;
      if (r.error) { setFailed(true); return; }
      setFailed(false);
      setPeople(r.people || []);
    });
    load();
    const timer = setInterval(load, 20e3);
    return () => { alive = false; clearInterval(timer); };
  }, [gameId, attempt]);
  // Из «Сейчас здесь»: игра — её нынешняя (если она её показывает), ваши последние шесть (добор — остальные), а по строке поиска — вся библиотека
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState(null);
  const list = useMemo(() => {
    if (!person) return [];
    const mine = games.filter((g) => !g.shelf);
    const term = q.trim().toLocaleLowerCase();
    if (term) return mine.filter((g) => titleOf(g).toLocaleLowerCase().includes(term)).slice(0, SEARCH_MAX);
    const hers = person.game ? mine.find((g) => g.id === person.game) : null;
    const recent = mine.filter((g) => g.lastPlayed && g.id !== hers?.id).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, RECENT);
    // Мало сыгранных — добираем остальными, чтобы список не был пустым в свежей библиотеке
    const head = hers ? [hers, ...recent] : recent;
    const have = new Set(head.map((g) => g.id));
    return [...head, ...mine.filter((g) => !have.has(g.id))].slice(0, Math.max(RECENT, head.length));
  }, [games, person, q]);
  const chosen = person ? (picked ? games.find((g) => g.id === picked) : null) : game;

  const fail = (r, name) => showToastNow(r.error === 'slow' ? I.slow : r.error === 'not-found' ? I.no_game(name) : I.failed, 'error');
  const send = async (to, name, g) => {
    if (kind === 'together') {
      // Игра запускается в этом же нажатии (App: полный экран и звук только отсюда); приглашение уйдёт из комнаты
      onStartTogether(g, to);
      close();
      return;
    }
    setBusy(to);
    const r = await sendInvite({ to, game: g.id, kind: 'nearby' });
    setBusy('');
    if (r.error) fail(r, name);
  };

  const sendLabel = kind === 'together' ? I.send_start : I.send;
  const own = person ? outFor(out, person.id) : null;
  return (
    <div className={`modal-overlay active pop inv-overlay${closing ? ' closing' : ''}`} onClick={close}>
      <div ref={ref} className="stats-content inv-sheet" role="dialog" aria-modal="true" aria-labelledby="inv-title" tabIndex={-1} data-invite-sheet onClick={(e) => e.stopPropagation()}>
        <SheetHandle />
        <div className="modal-actions-top"><button type="button" className="modal-close" aria-label={t.close} data-tip={t.close} onClick={close}><IconClose /></button></div>
        <h2 id="inv-title" className="stats-title">{I.title}</h2>
        {person
          ? (
            <div className="inv-who">
              <PersonMark person={{ name: person.name }} size={28} crown={false} />
              <span className="inv-who-name">{person.name}</span>
              <Status o={own} t={t} /><Withdraw o={own} t={t} />
            </div>
          )
          : <p className="inv-sub">{titleOf(game)}</p>}

        <div className="tg-modes" role="radiogroup" aria-label={I.title}>
          {['nearby', 'together'].map((k) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} className={`tg-mode${kind === k ? ' on' : ''}`} data-kind={k} onClick={() => setKind(k)}>{I.kind[k]}</button>
          ))}
        </div>
        <p className="set-hint">{I.kind_hint[kind]}</p>

        {game && (
          <section className="inv-sec" aria-label={I.whom}>
            <h3 className="tg-sub">{I.whom}</h3>
            {!people && !failed && <StateView kind="loading" />}
            {!people && failed && <StateView kind="error" title={t.together.people_error} onRetry={() => { setFailed(false); setAttempt((n) => n + 1); }} retryLabel={t.retry} />}
            {people && people.length === 0 && <p className="tg-hint" data-inv="none">{t.together.people_none}</p>}
            {people && people.length > 0 && (
              <ul className="tg-list">
                {people.map((p) => {
                  const o = outFor(out, p.id, game.id);
                  const live = o && !isFinal(o.status);
                  return (
                    <li key={p.id} className="tg-item inv-item" data-person={p.id}>
                      <PersonMark person={{ name: p.name }} size={28} crown={false} />
                      <span className="tg-name">{p.name}</span>
                      {p.here && <span className="inv-here">{I.online}</span>}
                      {o && <Status o={o} t={t} />}
                      <Withdraw o={o} t={t} />
                      {!live && <button type="button" className="meta-status-btn tg-call inv-send" disabled={busy === p.id} data-inv="send" onClick={() => send(p.id, p.name, game)}>{sendLabel}</button>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {person && (
          <section className="inv-sec" aria-label={I.game}>
            <h3 className="tg-sub">{I.game}</h3>
            <input type="search" className="inv-find" value={q} onChange={(e) => setQ(e.target.value)} placeholder={I.find} aria-label={I.find} autoComplete="off" spellCheck={false} />
            <ul className="inv-games" role="radiogroup" aria-label={I.game}>
              {list.map((g) => (
                <li key={g.id}>
                  <button type="button" role="radio" aria-checked={picked === g.id} className={`inv-game${picked === g.id ? ' on' : ''}`} data-game={g.id} onClick={() => setPicked(g.id)}>
                    <img src={getCoverUrl(g, 80)} alt="" width="40" height="40" loading="lazy" draggable={false} />
                    <span className="inv-game-title">{titleOf(g)}</span>
                  </button>
                </li>
              ))}
            </ul>
            {!(own && !isFinal(own.status)) && (
              <button type="button" className="save-btn inv-go" disabled={!chosen || busy === person.id} data-inv="send" onClick={() => send(person.id, person.name, chosen)}>{sendLabel}</button>
            )}
          </section>
        )}
      </div>
    </div>
  );
};

export default InviteSheet;
