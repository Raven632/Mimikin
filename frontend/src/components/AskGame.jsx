import { lazy, Suspense, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { readSpeed } from '../galleryView';
import { isOwner } from '../me';
import { useLockedGame } from '../foundScenes';
import StateView from './StateView';
import { tipOf } from '../richTip';
import { IconChevronRight, IconPlay, IconSend } from './icons';
import { kept } from '../askKept';

const SceneView = lazy(() => import('./SceneView'));

// «Спросить игру» (сервер: api/src/services/ask.js) — в начале вкладки «Подсказки»: вопрос своими словами, короткий ответ только по
// тексту игры, с местом, откуда он взят, и «Открыть сцену», где ответ из сцены галереи. По умолчанию — только то, что человек видел
// сам («Можно спойлеры» выключено, выбор не запоминается: каждый вопрос заново безопасен). Цена — рядом с кнопкой; людям — сколько
// владелец разрешил на сегодня. Нейросети нет или людям нельзя — «Поиск по игре»: те же куски без ответа. «Что делать дальше?» — тот
// же вопрос кнопкой, по новому сейву и «Пути» (в самой игре — по живой игре, ⚙ «Подсказки»): 1–3 предложения о следующем шаге, цена —
// на самой кнопке; без нейросети — списком, куда отсюда и с кем не говорили.
// Имя человека в ответе (источник «человек» и «Здесь ещё не говорили») ведёт к нему во вкладку «Кто есть кто» (onPerson, окно игры):
// pid сервер ставит только встреченным, так что ссылка не выдаёт невстреченного
const SOURCE_TEXT = 220;

// Имя — переход к человеку: строка со «›», без рамки
const PersonLink = ({ pid, name, A, onPerson }) => (
  <button type="button" className="ask-person" onClick={() => onPerson(pid)} aria-label={A.who(name)} data-tip={A.who(name)}>{name}<IconChevronRight /></button>
);

function sourceLabel(A, s) {
  const f = A.src[s.kind];
  if (!f) return s.place || s.event || s.title || '';
  return f({ place: s.place || '', event: s.event || '', title: s.title || '' });
}

function Source({ s, A, onScene, onPerson }) {
  const label = sourceLabel(A, s);
  return (
    <li className={`ask-source${s.spoiler ? ' later' : ''}`}>
      <span className="ask-source-n" aria-hidden="true">{s.n}</span>
      <div className="ask-source-body">
        <p className="ask-source-where">
          {s.kind === 'person' && s.pid && onPerson && label ? <PersonLink pid={s.pid} name={label} A={A} onPerson={onPerson} /> : label}
          {/* «дальше по игре» — у кусков игры; невиденное впереди и так названо «Ещё не видели» */}
          {s.spoiler && s.kind !== 'ahead' && <small>{A.later}</small>}
        </p>
        {s.text && <p className="ask-source-text">{s.text.length > SOURCE_TEXT ? `${s.text.slice(0, SOURCE_TEXT)}…` : s.text}</p>}
        {s.scene && (
          <button type="button" className="meta-status-btn subtle ask-open" onClick={() => onScene(s.scene)}>
            <IconPlay />{A.open_scene}
          </button>
        )}
      </div>
    </li>
  );
}

// «Застрял» без нейросети — списком: куда отсюда можно пройти, с кем здесь ещё не говорили, сколько здесь невиденных сцен
function StuckList({ st, A, onPerson }) {
  return (
    <div className="ask-stuck-list">
      {st.place && <p className="ask-here">{A.stuck_here(st.place)}</p>}
      {st.exits?.length > 0 && (
        <>
          <h4>{A.stuck_exits}</h4>
          <ul>{st.exits.map((x) => <li key={x.name}>{x.name}{!x.visited && <small className="ask-new">{A.stuck_new}</small>}</li>)}</ul>
        </>
      )}
      {st.todo?.length > 0 && (
        <>
          <h4>{A.stuck_todo}</h4>
          <ul>{st.todo.map((x, i) => (
            <li key={i}>
              {x.pid && x.event && onPerson ? <PersonLink pid={x.pid} name={x.event} A={A} onPerson={onPerson} /> : x.event || A.stuck_someone}
              {x.line && <small className="ask-line">{x.line}</small>}
            </li>
          ))}</ul>
        </>
      )}
      {st.scenes > 0 && <p className="guides-hint">{A.stuck_scenes(st.scenes)}</p>}
      {!st.exits?.length && !st.todo?.length && !st.scenes && <p className="guides-hint">{A.stuck_nothing}</p>}
    </div>
  );
}

export default function AskGame({ game, t, lang, onPerson = null }) {
  const A = t.ask;
  const id = game.id;
  const [price, setPrice] = useState({ id: '', d: null });
  const [q, setQ] = useState(() => kept.get(id)?.q || '');
  // Спойлеры в ответе — наоборот «Без спойлеров» окна игры (ряд вкладок): общий выбор или замок этой игры (useLockedGame). На «начата ли»
  // не смотрим: ответ платный, а спрашивают как раз о том, во что ещё не играли. Прежнее «Можно спойлеры» нигде не хранилось.
  // «Показать со спойлерами» разрешает их до закрытия окна; переключение «Без спойлеров» это снимает (forced помнит, при каком значении нажали)
  const [noSpoil] = useLockedGame(game.id);
  const [forced, setForced] = useState(() => kept.get(id)?.forced ?? null);
  const spoil = !noSpoil || forced === noSpoil;
  const [res, setRes] = useState(() => kept.get(id)?.res || null);
  const [busy, setBusy] = useState(false);
  const [scene, setScene] = useState(null);
  useEffect(() => {
    let alive = true;
    fetch(`/api/ask/${encodeURIComponent(id)}/price`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((d) => { if (alive) setPrice({ id, d }); });
    return () => { alive = false; };
  }, [id]);
  // Ответ с этим вопросом запоминаем вместе с forced (иначе ответ со спойлерами вернулся бы под включённым замком); «ищем» и сбой не храним
  useEffect(() => {
    if (res?.kind === 'done') kept.set(id, { q, res, forced }); else if (!res) kept.delete(id);
  }, [id, q, res, forced]);
  const p = price.id === id ? price.d : null;
  // Нет данных RPG Maker MV/MZ — спрашивать не о чем
  if (!p || p.reason === 'no-data') return null;
  const searchOnly = !p.allowed;
  // Ключ задают в «Настройках» — это владельцу; остальным — что ответы словами не включены
  const why = p.reason === 'no-engine' && !isOwner() ? 'ask-off' : p.reason;

  const send = async (body, { search = searchOnly } = {}) => {
    setBusy(true);
    setRes(null);
    let r;
    let d = null;
    try {
      r = await fetch(`/api/ask/${encodeURIComponent(id)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, lang, spoilers: body.spoilers ?? spoil, ...(search ? { search: true } : {}) }) });
      d = await r.json().catch(() => null);
    } catch { r = null; }
    setBusy(false);
    // Нельзя (выключили, кончился день) — дальше поиском, и сразу ответ поиском на тот же вопрос
    if (r && (r.status === 403 || r.status === 429) && !search && d?.reason) {
      setPrice({ id, d: { allowed: false, reason: d.reason, usd: null } });
      return send(body, { search: true });
    }
    if (r?.status === 202) return setRes({ kind: 'building' });
    if (!r || !r.ok || !d) return setRes({ kind: 'failed' });
    setRes({ kind: 'done', d, body: { ...body, spoilers: body.spoilers ?? spoil } });
    return undefined;
  };
  const ask = (e) => {
    e.preventDefault();
    const text = q.trim();
    if (text && !busy) send({ q: text });
  };
  const usd = p.usd ? p.usd[p.peak ? 1 : 0] : null;
  // Цена «дальше» — на кнопке, владельцу (людям платит он, у них — сколько осталось на сегодня)
  const nextUsd = !searchOnly && p.owner && p.next ? p.next[p.peak ? 1 : 0] : null;
  const d = res?.kind === 'done' ? res.d : null;
  const more = d?.more?.game > 0 ? d.more : null;

  return (
    <section className="ask" aria-labelledby={`ask-${id}`}>
      <h3 className="ask-title" id={`ask-${id}`}>{searchOnly ? A.search_title : A.title}</h3>
      <form className="ask-form" onSubmit={ask}>
        <input type="text" className="ask-input" value={q} maxLength={300} onChange={(e) => setQ(e.target.value)}
          placeholder={searchOnly ? A.search_ph : A.ph} aria-label={searchOnly ? A.search_title : A.title} enterKeyHint="send" />
        <button type="submit" className="ask-send" disabled={busy || !q.trim()} aria-label={searchOnly ? A.search_go : A.send}><IconSend /></button>
      </form>
      <div className="ask-bar">
        <button type="button" className="meta-status-btn sm" disabled={busy} onClick={() => send({ stuck: {} })}
          {...tipOf(A.next, t.feel.tip.p_ask_next, nextUsd !== null ? { paid: t.feel.paid(t.feel.cents(nextUsd)) } : undefined)}>{nextUsd !== null ? A.next_price(nextUsd) : A.next}</button>
        {!searchOnly && (p.owner ? usd !== null && <span className="ask-price">{A.price(usd)}</span> : <span className="ask-price">{A.people_left(p.capLeft)}</span>)}
      </div>
      {searchOnly && <p className="guides-hint ask-why">{A.why[why] || A.why['no-engine']}</p>}

      {busy && <StateView kind="loading" title={A.busy} />}
      {res?.kind === 'building' && <p className="guides-hint" role="status">{A.building}</p>}
      {res?.kind === 'failed' && <p className="ask-error" role="alert">{A.failed}</p>}
      {d && (
        <div className="ask-result" role="status">
          {d.reason === 'no-place' && <p className="guides-hint">{A.no_place}</p>}
          {d.found && <p className="ask-answer">{d.answer}</p>}
          {d.found === false && d.reason !== 'no-place' && !d.stuck && <p className="ask-none">{res.body.spoilers ? A.none_all : A.none}</p>}
          {d.stuck && !d.found && <StuckList st={d.stuck} A={A} onPerson={onPerson} />}
          {d.search && (
            <>
              {(d.reason === 'quota' || d.reason === 'key' || d.reason === 'busy') && <p className="ask-error">{A.why_llm[d.reason]}</p>}
              {!d.stuck && (d.search.length ? <h4 className="ask-sub">{A.search_found}</h4> : <p className="ask-none">{res.body.spoilers ? A.none_all : A.none}</p>)}
            </>
          )}
          {((d.found && d.sources?.length) || (d.search?.length && !d.stuck)) ? (
            <ol className="ask-sources">
              {(d.found ? d.sources : d.search).map((s) => <Source key={`${s.n}-${s.kind}`} s={s} A={A} onScene={(x) => setScene(x)} onPerson={onPerson} />)}
            </ol>
          ) : null}
          {more && !res.body.spoilers && (
            <p className="ask-more">
              <span>{A.more(more.game)}</span>
              <button type="button" className="meta-status-btn" disabled={busy} onClick={() => { setForced(noSpoil); send({ ...res.body, spoilers: true }); }}>{A.more_go}</button>
            </p>
          )}
          {d.found && d.usd > 0 && p.owner && <p className="ask-cost">{A.cost(d.usd)}</p>}
        </div>
      )}
      {scene && createPortal(
        // Окно сцены — в body, но события React идут по дереву компонентов до фона окна игры, а нажатие по фону его закрывает
        <div onClick={(e) => e.stopPropagation()}>
          <Suspense fallback={null}>
            <SceneView key={`${scene.key}\n${scene.n}\n${scene.stop}`} game={{ id }} t={t} album={{ key: scene.key, ev: scene.ev }} n={scene.n} at0={scene.stop || 0}
              speed={readSpeed()} hidden={false} onClose={() => setScene(null)} />
          </Suspense>
        </div>,
        document.body,
      )}
    </section>
  );
}
