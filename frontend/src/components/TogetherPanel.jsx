import { useEffect, useRef, useState } from 'react';
import { copyText } from '../copyText';
import { useSheetSwipe } from '../sheet';
import PersonMark from './PersonMark';
import { IconChevronDown, IconChevronLeft, IconChevronRight, IconClose, IconCopy, IconMonitor, IconPhone, IconRefresh, IconTogether } from './icons';
import MimicLoader from './MimicLoader';
import PathCheck from './PathCheck';
import { isOwner } from '../me';
import { cancelInvite, isFinal, useInvites } from '../invites';
import { showToastNow } from './toastStore';

// «Играть вместе» у хозяина (together.js, useTogetherHost): короткая панель поверх игры, сворачивается в тёмный круг под ⚙ с числом
// гостей. На первом экране — что нужно, пока играют: код и ссылка, чей ход, гости и те, кого позвать, «Закончить» в шапке. Остальное —
// шагом «Настройки комнаты» (step 'more'). Стук и просьба управления видны и при свёрнутой панели — плашкой под кругом.
// hush — у игры открыта своя панель (место П): плашки ждут, на круге — сколько их. place — { right, top } в точках экрана игры:
// куда встать, пока справа полоса панели или вверху плашка после P (GameFrame, tgPlace); null — обычное место под ⚙. dock, tall —
// панель на телефоне: шторка снизу или полоса справа (togetherDock.js)
const DEVICE_ICON = { phone: <IconPhone />, tablet: <IconPhone />, computer: <IconMonitor /> };
const MODES = ['together', 'turns', 'watch', 'coop'];
// Кому передать — список раскрывается под строкой, а в короткой шторке это уже за краем: подкручиваем, чтобы имена было видно
const showPick = (el) => el?.scrollIntoView({ block: 'nearest' });

// Сколько минут ещё живёт код; раз в 20 секунд пересчитываем
function useMinutesLeft(until) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 20e3);
    return () => clearInterval(timer);
  }, []);
  return until ? Math.ceil((until - now) / 60e3) : 0;
}

const Plates = ({ T, tg }) => (
  <>
    {tg.knocks.map((k) => (
      <div key={k.knock} className="tg-plate" role="alert">
        <span className="tg-plate-text">{T.knock(k.name)}</span>
        <span className="tg-plate-btns">
          <button type="button" className="meta-status-btn tg-yes" onClick={() => tg.admit(k.knock)}>{T.admit}</button>
          <button type="button" className="meta-status-btn subtle" onClick={() => tg.deny(k.knock)}>{T.no}</button>
        </span>
      </div>
    ))}
    {tg.asks.map((a) => (
      <div key={a.peer} className="tg-plate" role="alert">
        <span className="tg-plate-text">{T.ask(a.name)}</span>
        <span className="tg-plate-btns">
          <button type="button" className="meta-status-btn tg-yes" onClick={() => tg.give(a.peer)}>{T.give_yes}</button>
          <button type="button" className="meta-status-btn subtle" onClick={() => tg.dismissAsk(a.peer)}>{T.no}</button>
        </span>
      </div>
    ))}
    {/* Своё устройство входит без стука — короткая строка, что оно здесь */}
    {tg.joined.map((j) => (
      <div key={j.peer} className="tg-plate tg-plate-own" role="status"><span className="tg-plate-text">{T.own_joined[j.device] || T.own_joined.phone}</span></div>
    ))}
  </>
);

const TogetherPanel = ({ t, tg, open, onOpen, onCollapse, hush = false, place = null, extra = null, dock = '', tall = 0, panelRef = null, step = '', onStep }) => {
  const T = t.together;
  const I = t.invite;
  const room = tg.room;
  const st = tg.st;
  const guests = st?.guests || [];
  const [people, setPeople] = useState(null);
  const [called, setCalled] = useState({});
  const [copied, setCopied] = useState(false);
  const { out } = useInvites();
  const [picking, setPicking] = useState(false);
  const left = useMinutesLeft(room?.codeUntil);
  const bodyRef = useRef(null);
  useSheetSwipe(panelRef, onCollapse, open && dock === 'bottom');

  const roomId = room?.room;
  // Игра, которая так и не ответила, подходит ли она «Вдвоём» (свой движок, зависла): через минуту «загружается» меняем на «недоступно»
  const [coopStuck, setCoopStuck] = useState(false);
  const coopWaiting = !!roomId && tg.coop.ok === null;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- ответ пришёл: «недоступно» снимается сразу, не по таймеру
    if (!coopWaiting) { setCoopStuck(false); return undefined; }
    const timer = setTimeout(() => setCoopStuck(true), 60e3);
    return () => clearTimeout(timer);
  }, [coopWaiting]);
  // Кого позвать — когда панель открыта, и снова, когда кто-то пришёл или ушёл
  const count = guests.length;
  const loadPeople = tg.people;
  useEffect(() => {
    if (!roomId || !open) return undefined;
    let alive = true;
    // Не ответили — список пуст, но панель уже не «занята» (aria-busy): шторка своей высоты, стук читается вслух
    const load = () => loadPeople().then((r) => { if (alive) setPeople((was) => (r.error ? was || {} : r)); });
    load();
    const timer = setInterval(load, 15e3);
    return () => { alive = false; clearInterval(timer); };
  }, [roomId, open, count]); // eslint-disable-line react-hooks/exhaustive-deps

  // «Себя» зовёт tg:invite, людей — inv:send (invites.js): статус приходит оттуда же, где и в «Сейчас здесь»
  const call = async (person) => {
    setCalled((c) => ({ ...c, [person]: true }));
    const r = await tg.invite(person);
    if (r.error) {
      setCalled((c) => ({ ...c, [person]: false }));
      if (person !== 'self') showToastNow(r.error === 'slow' ? I.slow : I.failed, 'error');
    }
  };
  const copyLink = async () => {
    if (!room?.code) return;
    await copyText(`${window.location.origin}/?join=${room.code}`).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Точки экрана игры → CSS: рамка в масштабе 1/--zoom, панель — в масштабе страницы (together.css, .placed)
  const at = place ? { className: ' placed', style: { '--tg-right': `${place.right}px`, '--tg-top': `${place.top}px` } } : { className: '', style: undefined };
  const waits = hush ? tg.knocks.length + tg.asks.length : 0;
  if (!open) {
    return (
      <div className={`tg-dock${at.className}`} style={at.style}>
        {/* Круг — первым: плашки встают под ним, и он не прыгает из-под пальца */}
        {room && (
          <button type="button" className={`tg-badge${guests.length || waits ? ' on' : ''}`} onClick={onOpen} aria-label={`${T.badge(guests.length)}${waits ? `. ${T.waiting(waits)}` : ''}`}>
            <IconTogether />
            {waits > 0 && <span className="tg-badge-n wait" aria-hidden="true">{waits}</span>}
            {guests.length > 0 && <span className="tg-badge-n" aria-hidden="true">{guests.length}</span>}
          </button>
        )}
        {extra}
        {!hush && <Plates T={T} tg={tg} />}
      </div>
    );
  }

  const mode = st?.mode || 'together';
  const more = step === 'more';
  const others = guests.filter((g) => g.id !== st?.holder);
  // Кого можно позвать: гость уже стоит строкой выше, а кто стучится — на плашке. По имени тоже: список людей приходит позже гостя, и
  // он мелькал бы в двух строках, а шторка подросла бы под лишнюю
  const free = (people?.people || []).filter((p) => !p.here && ![...guests, ...tg.knocks].some((k) => k.name === p.name));
  const own = people?.own || [];
  const pick = (give) => picking && others.length > 0 && (
    <ul ref={showPick} className="tg-list tg-pick">
      {others.map((g) => <li key={g.id}><button type="button" className="tg-pick-btn" onClick={() => { setPicking(false); give(g.id); }}>{g.name}</button></li>)}
    </ul>
  );
  const view = dock === 'bottom' ? { className: ' sheet', style: { '--tg-tall': `${tall}px` } } : dock === 'right' ? { className: ' strip', style: undefined } : at;
  return (
    <aside ref={panelRef} className={`tg-panel${view.className}`} style={view.style} aria-label={T.title} aria-busy={!tg.error && (!room || !people)}>
      {dock === 'bottom' && <div className="sheet-handle tg-grip" data-sheet-grip aria-hidden="true" />}
      <header className="tg-head" data-sheet-grip>
        {more
          ? <button type="button" className="tg-back" autoFocus onClick={() => onStep('')}><IconChevronLeft /><span>{T.room}</span></button>
          : <h2 className="tg-title">{T.title}</h2>}
        {/* Вопрос встаёт первой плашкой: список мог быть прокручен */}
        {room && !step && <button type="button" className="meta-status-btn subtle tg-end" onClick={() => { onStep('end'); if (bodyRef.current) bodyRef.current.scrollTop = 0; }}>{T.end}</button>}
        {/* Без всплывающей подписи: стрелка встаёт туда, где только что нажали круг, и подпись вставала бы сама — на срок кода */}
        <button type="button" className="tg-x" onClick={onCollapse} aria-label={T.collapse}>{dock === 'bottom' ? <IconChevronDown /> : <IconChevronRight />}</button>
      </header>
      <div ref={bodyRef} className={`tg-body${more ? ' more' : ''}`}>
        {extra}
        {!room && (tg.error
          ? <p className="tg-error" role="alert">{T.error[tg.error] || T.error.failed}</p>
          : <div className="tg-wait"><MimicLoader size={32}><span>{T.opening}</span></MimicLoader></div>)}
        {room && <Plates T={T} tg={tg} />}
        {room && step === 'end' && (
          <div className="tg-plate" role="alertdialog" aria-label={T.end_q} data-end-q>
            <span className="tg-plate-text"><b>{T.end_q}</b> {T.end_text}</span>
            <span className="tg-plate-btns">
              <button type="button" className="meta-status-btn tg-stop" onClick={() => { tg.end(); onCollapse(); }}>{T.end}</button>
              <button type="button" className="meta-status-btn subtle" onClick={() => onStep('')}>{T.no}</button>
            </span>
          </div>
        )}
        {room && tg.coop.notice && mode !== 'coop' && <p className="tg-warn" role="alert" data-coop-fell={tg.coop.notice}>{T.coop_fell[tg.coop.notice] || T.coop_fell.error}</p>}

        {room && !more && (
          <>
            <section className="tg-sec tg-invite-by" aria-label={T.code_label}>
              <div className="tg-line"><h3 className="tg-sub">{T.code_label}</h3><p className="tg-hint">{left > 0 ? T.code_left(left) : T.code_old}</p></div>
              <div className={`tg-code${left <= 0 ? ' old' : ''}`} data-code={room.code}>{[...room.code].map((c, i) => <span key={i}>{c}</span>)}</div>
              <div className="tg-row">
                <button type="button" className="meta-status-btn" onClick={copyLink}><IconCopy />{copied ? T.copied : T.copy_link}</button>
                <button type="button" className="meta-status-btn subtle" onClick={tg.newCode}><IconRefresh />{T.code_new}</button>
              </div>
            </section>
            {guests.length > 0 && <p className="tg-warn">{T.stay_visible}</p>}

            {/* Чей ход и передать его — дело самой игры, а не настройка: на первом экране, над списком */}
            {mode === 'turns' && (
              <section className="tg-sec tg-turns">
                <div className="tg-line">
                  <p className="tg-holder" data-holder={st.holder}>{st.holder === 'host' ? T.holder_you : T.holder(st.holderName || '')}</p>
                  <div className="tg-row">
                    {others.length > 0 && <button type="button" className="meta-status-btn" aria-expanded={picking} onClick={() => setPicking((v) => !v)}>{T.give}</button>}
                    {st.holder !== 'host' && <button type="button" className="meta-status-btn" onClick={() => { setPicking(false); tg.takeBack(); }}>{T.take_back}</button>}
                  </div>
                </div>
                {pick(tg.give)}
              </section>
            )}
            {mode === 'coop' && (
              <section className="tg-sec tg-turns">
                <div className="tg-line">
                  <p className="tg-holder" data-holder={st.holder}>{st.holder === 'host' ? T.coop_nobody : T.coop_second(st.holderName || '')}</p>
                  {guests.length > 1 && <div className="tg-row"><button type="button" className="meta-status-btn" aria-expanded={picking} onClick={() => setPicking((v) => !v)}>{T.coop_change}</button></div>}
                </div>
                {st.holder === 'host' && tg.coop.pad && <p className="tg-hint" data-pad={tg.coop.pad}>{T.coop_pad[tg.coop.pad]}</p>}
                {pick((id) => tg.setMode({ mode: 'coop', holder: id }))}
              </section>
            )}

            <section className="tg-sec tg-who">
              {guests.length + own.length + free.length > 0 ? (
                <ul className="tg-list">
                  {guests.map((g) => {
                    const q = tg.quality[g.id] || 'connecting';
                    const why = q === 'failed' ? tg.why[g.id] : '';
                    return (
                      <li key={g.id} className="tg-item" data-guest={g.id}>
                        <span className="tg-ic">{DEVICE_ICON[g.device] || DEVICE_ICON.computer}</span>
                        <span className="tg-name">{g.name}</span>
                        {mode === 'turns' && st?.holder === g.id && <span className="tg-holds" role="img" aria-label={T.holder(g.name)} data-tip={T.holder(g.name)} />}
                        <span className={`tg-q ${['ok', 'weak', 'relay'].includes(q) ? q : 'wait'}`}>{T.quality[q] || q}</span>
                        <button type="button" className="tg-kick" onClick={() => tg.kick(g.id)} aria-label={`${T.kick}: ${g.name}`} data-tip={T.kick}><IconClose /></button>
                        {/* Причина одной строкой под строкой гостя: «there» у хозяина — сеть гостя */}
                        {why && <p className="tg-hint tg-why" data-why={why}>{why === 'there' ? T.no_path.there_guest : T.no_path[why]}</p>}
                      </li>
                    );
                  })}
                  {/* Свои устройства зовутся все сразу: позвать — значит «себя» */}
                  {own.length > 0 && (
                    <li className="tg-item" data-own>
                      <span className="tg-ic">{DEVICE_ICON[own[0].device]}</span>
                      <span className="tg-name">{[...new Set(own.map((d) => T.device[d.device] || d.device))].join(', ')}</span>
                      <button type="button" className="meta-status-btn tg-call" disabled={!!called.self} onClick={() => call('self')}>{called.self ? T.called : T.call}</button>
                    </li>
                  )}
                  {free.map((p) => {
                    // Приглашение этой комнаты: слово статуса и «Отозвать», пока оно живо; кончилось — снова «Позвать»
                    const o = out.find((x) => x.to === p.id && x.room === roomId);
                    const live = o && !isFinal(o.status);
                    return (
                      <li key={p.id} className="tg-item" data-person={p.id}>
                        <PersonMark person={{ name: p.name, isOwner: p.id === 'owner' }} size={24} crown={false} />
                        {p.online && <span className="inv-on" role="img" aria-label={I.online} data-tip={I.online} />}
                        <span className="tg-name">{p.name}</span>
                        {live ? (
                          <>
                            <span className={`inv-st ${['seen', 'yes'].includes(o.status) ? 'ok' : 'dim'}`} data-inv-status={o.status}>{I.status[o.status] || o.status}</span>
                            <button type="button" className="tg-kick" onClick={() => cancelInvite(o.id)} aria-label={`${I.cancel}: ${p.name}`} data-tip={I.cancel}><IconClose /></button>
                          </>
                        ) : (
                          <button type="button" className="meta-status-btn tg-call" disabled={!o && (!!called[p.id] || p.invited)} onClick={() => call(p.id)}>{!o && (called[p.id] || p.invited) ? T.called : T.call}</button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : <p className="tg-hint">{T.guests_none}</p>}
            </section>
          </>
        )}

        {room && more && (
          <>
            <section className="tg-sec">
              <h3 className="tg-sub">{T.mode_title}</h3>
              <div className="tg-modes" role="radiogroup" aria-label={T.mode_title}>
                {MODES.map((m) => (
                  // «Вдвоём» — только в игре, где он возможен (ok), и пока она не сказала «нет»
                  <button key={m} type="button" role="radio" aria-checked={st?.mode === m} className={`tg-mode${st?.mode === m ? ' on' : ''}`}
                    disabled={m === 'coop' && st?.mode !== 'coop' && tg.coop.ok !== true} data-mode={m}
                    onClick={() => { tg.clearCoopNotice(); setPicking(false); tg.setMode(m === 'turns' ? { mode: m, holder: st?.mode === 'coop' ? 'host' : st?.holder || 'host' } : m === 'coop' ? { mode: m, holder: 'host' } : { mode: m }); }}>{T.modes[m]}</button>
                ))}
              </div>
              <p className="tg-hint">{T.mode_hint[mode]}</p>
              {tg.coop.ok === null && mode !== 'coop' && (coopStuck ? <p className="tg-hint" data-coop-stuck>{T.coop_stuck}</p> : <p className="tg-hint" data-coop-wait>{T.coop_loading}</p>)}
              {tg.coop.ok === false && mode !== 'coop' && <p className="tg-hint" data-coop-off={tg.coop.why}>{T.coop_off[tg.coop.why] || T.coop_off.engine}</p>}
              <label className="set-toggle tg-toggle">
                <span className="set-toggle-text">
                  <span className="set-label">{T.guest_menu}</span>
                  <span className="set-hint">{T.guest_menu_hint}</span>
                </span>
                <input type="checkbox" role="switch" checked={!!st?.guestMenu} onChange={(e) => tg.setMode({ guestMenu: e.target.checked })} />
              </label>
            </section>

            {/* Вход посредника — свой у этой комнаты (room.ice); сервер не смог его выдать — результат сразу, без проверки в браузере */}
            <section className="tg-sec" data-check-sec>
              <h3 className="tg-sub">{T.check.title}</h3>
              <PathCheck t={t} variant="panel" owner={isOwner()}
                source={async () => ({ turn: room.ice?.turn, error: room.ice?.turnError || (room.ice?.turn?.length ? '' : 'none') })} />
            </section>
            <p className="tg-hint">{T.limits}</p>
          </>
        )}
      </div>
      {room && !more && (
        <button type="button" className="tg-more" onClick={() => onStep('more')}><span>{T.room}</span><b>{T.modes[mode]}</b><IconChevronRight /></button>
      )}
    </aside>
  );
};

export default TogetherPanel;
