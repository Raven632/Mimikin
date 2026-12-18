import { useEffect, useState } from 'react';
import { confirmDialog } from '../confirm';
import { errorText } from '../apiError';
import { tipOf } from '../richTip';
import { aboutErrors, makeAbout } from '../gameAboutData';

// «Описания» во вкладке «Подсказки»: платные кнопки нейросети, что пишут карточку игры, — «Пересказать» («О чём игра» на «Обзоре»,
// gameAbout.js) и «Описать людей» («Кто есть кто», peopleNotes.js). Раньше они стояли каждая в своей вкладке, и окно игры выглядело
// витриной нейросети; теперь всё платное окна — в «Подсказках», рядом со «Спросить игру» и «Разложить по сценам». Цена — на кнопке,
// после — короткий итог. Только владельцу: платит он. about — ответ /about окна (useAbout), people — список людей окна (usePeople)

// Пересказ: пусто или описание сменилось (stale), а нейросеть есть (цена в долларах; перевод DeepL — у самого описания, GameAbout)
const aboutPrice = (data) => (data?.price?.usd != null && (data.stale || (!data.about && !data.desc)) ? data.price : null);

function AboutMake({ game, t, lang, about, price, made, onMade, showToast }) {
  const A = t.about_game;
  const [busy, setBusy] = useState(false);
  const data = about.data;
  // Итог — одной строкой на месте кнопки, с ценой с кнопки: сам пересказ встал на «Обзор». made — сколько стоило (оценка до запроса:
  // сервер списанное в ответе не присылает)
  if (made != null) return <span className="whois-note ai-done" role="status">{A.made(made)}</span>;
  const make = async () => {
    setBusy(true);
    try {
      about.put(await makeAbout(game.id, lang));
      onMade(price.usd);
    } catch (e) {
      showToast?.(errorText(t, e, aboutErrors(A)), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className="meta-status-btn about-make" disabled={busy} aria-busy={busy || undefined} onClick={make}
      {...tipOf(A.title, t.feel.tip.p_about, { paid: t.feel.paid(t.feel.usd(price.usd)) })}>
      {busy ? A.making : A.make_llm(price.usd, data.stale && !!data.about)}
    </button>
  );
}

// Описать людей: платная кнопка одна, с ценой — «Описать людей» (что-то уже описано — «Описать остальных», игра сменилась — «Описать
// заново»); описания пишут и имена, поэтому в её окне цены это сказано, а дешёвый путь «только имена» — тихой ссылкой там же. Описывать
// нечего, а безымянные остались — «Перевести имена». Пока идёт — сколько описано
const peopleOf = (data) => {
  const est = data?.estimate;
  const left = est ? (est.todo || 0) + (est.places || 0) + (est.pairs || 0) : 0;
  const nm = est?.names;
  const out = { est, describe: !!(est?.engine && left > 0 && est.usd), namesLeft: nm && nm.left > 0 && nm.usd ? nm : null };
  out.shown = !!data && ((data.state === 'running' && !data.auto) || out.describe || !!out.namesLeft || !!data.error || !!data.stale);
  return out;
};

function PeopleMake({ game, t, people, tool }) {
  const P = t.people;
  const { data } = people;
  const [busy, setBusy] = useState(false);
  const [namesBusy, setNamesBusy] = useState(false);
  const [why, setWhy] = useState('');
  const { est, describe, namesLeft } = tool;
  const nm = namesLeft;
  const reason = why || data.error;
  const runNames = async () => {
    setNamesBusy(true);
    const r = await people.names();
    setNamesBusy(false);
    setWhy(r.error || '');
  };
  const make = async () => {
    const ok = await confirmDialog({ title: P.ask_title, name: game.displayTitle || game.title, text: P.ask_text(est.todo, est.places || 0, est.sec, !!namesLeft), confirmLabel: P.ask_go, confirmNote: P.price(est.usd),
      ...(namesLeft ? { otherLabel: P.names_only(namesLeft.usd), otherQuiet: true } : {}) });
    if (ok === 'other') { await runNames(); return; }
    if (!ok) return;
    setBusy(true);
    const r = await people.start();
    setBusy(false);
    setWhy(r.error || '');
  };
  const makeNames = async () => {
    const ok = await confirmDialog({ title: P.names_title, name: game.displayTitle || game.title, text: P.names_text(nm.left, 0), confirmLabel: P.names_go, confirmNote: P.price(nm.usd) });
    if (ok) await runNames();
  };
  return (
    <div className="whois-tool">
      {data.state === 'running' ? <span role="status">{P.running(data.done, data.total)}</span> : (
        <>
          {describe ? (
            <button type="button" className="meta-status-btn" disabled={busy || namesBusy} aria-busy={busy || namesBusy || undefined} onClick={make}
              {...tipOf(t.modal_tab.people, t.feel.tip.p_people, { paid: t.feel.paid(t.feel.usd(est.usd)) })}>
              {(data.stale ? P.make_again : data.made ? P.make_more : P.make)(est.usd)}
            </button>
          ) : namesLeft && (
            <button type="button" className="meta-status-btn" disabled={namesBusy} aria-busy={namesBusy || undefined} onClick={makeNames}
              {...tipOf(P.names_go, t.feel.tip.p_people_names, { paid: t.feel.paid(t.feel.usd(namesLeft.usd)) })}>{P.names_make(namesLeft.usd)}</button>
          )}
          {/* Сколько уже описано — тихо, рядом с ценой: видно, за что платить */}
          {describe && <span className="whois-note">{P.made_note(data.people.filter((p) => p.start.length > 0 || p.full.length > 0).length, data.people.length)}</span>}
          {data.stale && <span className="whois-note">{P.stale}</span>}
          {reason && <span className="whois-note warn" role="status">{P.why[reason] || P.why.busy}</span>}
        </>
      )}
    </div>
  );
}

export default function AiTools({ game, t, lang, about, people, peopleOn, showToast }) {
  const [done, setDone] = useState(null); // { id, usd } — пересказ сделан здесь, в этой игре
  const { wantPrice } = people;
  const engine = peopleOn && !!people.data?.engine;
  // Цену описаний сервер считает только по просьбе — когда открыли эту вкладку
  useEffect(() => { if (engine) wantPrice(); }, [engine, wantPrice]);
  const price = game.description ? aboutPrice(about.data) : null;
  const made = done?.id === game.id ? done.usd : null;
  const tool = peopleOn ? peopleOf(people.data) : { shown: false };
  // Нечего делать ни там, ни там — раздела нет: заголовок без кнопок был бы пустым местом
  if (!price && made == null && !tool.shown) return null;
  return (
    <section className="ai-tools" aria-labelledby={`ai-tools-${game.id}`}>
      <h3 className="guides-title" id={`ai-tools-${game.id}`}>{t.ai_tools_title}</h3>
      {(price || made != null) && <AboutMake key={game.id} game={game} t={t} lang={lang} about={about} price={price} made={made} onMade={(usd) => setDone({ id: game.id, usd })} showToast={showToast} />}
      {tool.shown && <PeopleMake key={`p-${game.id}`} game={game} t={t} people={people} tool={tool} />}
    </section>
  );
}
