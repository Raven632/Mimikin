import { useEffect, useRef, useState } from 'react';
import { personStats } from '../heroineStats';
import { useNextUnlock } from '../peopleData';
import { factsShown, firstShown, mannerShown, momentsWith, needMet, nextList, genderKey, spoiled, tlName, whereOf } from '../peopleView';
import { IconChevronRight, IconKey } from './icons';
import { Facts, Shot } from './PeopleBits';
import { markUrl } from '../apiUrl';

// Блоки «Её страницы» (WhoPage, вариант «разделы»): страница только расставляет их по разделам «Сцены / О ней / Где встретить».
// Каждый блок сам решает, есть ли ему что показать, и под замком «Без спойлеров» прячет своё по одному правилу (peopleView)

const locale = (lang) => (lang === 'en' ? 'en-US' : lang === 'de' ? 'de-DE' : 'ru-RU');

// «Дальше с ней» — под цифрами шапки: ближайшая ненайденная сцена в порядке галереи и первое невыполненное условие словами листа «Как
// открыть сцену» («Салемский лес: уровень Люси от 4, у вас 3»). Названия сцены нет никогда; место под замком — только если человек там был
// (at.seen). Всё уже выполнено — строка начинается с «Можно открыть сейчас». Разбор не уверен — строки нет. Нажатие — тот же лист «Как
// открыть сцену» у этой строки (onOpen(ev, строка)), своего вида нет. Под замком у того, кого человек не встретил, а раскрыл сам («Ещё
// не встретили» → «Показать»), строки нет и разбор не спрашиваем — то же правило, что у золотой точки: его сцены и «Дальше» — спойлер.
// words — отметка перевода мест и условий (ответ списка): сменилась — строка спрашивает заново, место и условие встают на языке
// человека без нового открытия. Имя условия из перевода под замком — по правилу «Как открыть» (peopleView.tlName, met — кто встречен)
export function NextRow({ game, p, rows, t, lock, met = null, words = 0, onOpen }) {
  const Q = t.people.page;
  const U = t.unlock;
  const got = useNextUnlock(game.id, lock && !p.met ? [] : nextList(rows).map((s) => s.ev), t.lang_id, words);
  const next = got?.ev ? got : null;
  const data = got?.data;
  if (!next || !data?.sure) return null;
  const place = data.at?.map && (!lock || data.at.seen === true) ? data.at.map : '';
  const first = (data.need || []).find((n) => !needMet(n));
  const need = first && { ...first, name: tlName(first, lock, met) };
  const what = need ? [U.need[need.kind]?.(need) || U.need.other(need), need.now !== null && need.now !== undefined && need.kind !== 'self' ? U.now(need) : ''].filter(Boolean).join(', ') : '';
  return (
    <button type="button" className={`wh-next${need ? '' : ' now'}`} aria-haspopup="dialog" onClick={(e) => onOpen(next.ev, e.currentTarget)}>
      <IconKey />
      <span className="wh-next-t">
        <small>{Q.next_h[genderKey(p)]}</small>
        {need ? <>{place && `${place}: `}<b>{what}</b></> : <><b>{Q.next_now}</b>{place && `: ${place}`}</>}
      </span>
      <IconChevronRight />
    </button>
  );
}

// «О ней»: «С начала», «Дальше по сюжету» (под замком — только увиденное, остальное числом), «Как говорит» (под замком — только когда
// видна хоть одна строка «Дальше»), «Из игры» строками, как в игре. Пусто — блока нет
export function PageAbout({ p, t, lock, onScene }) {
  const P = t.people;
  const Q = P.page;
  const [open, setOpen] = useState(null);
  const later = factsShown(p.full, lock);
  const manner = mannerShown(p, lock);
  if (!p.start.length && !later.shown.length && !later.hidden && !manner && !p.profile) return null;
  return (
    <div className="wh-about">
      {p.start.length > 0 && <><h5>{Q.start_h}</h5><Facts list={p.start} refs={p.refs} t={t} lock={lock} open={open} onOpen={setOpen} onScene={onScene} /></>}
      {later.shown.length > 0 && <><h5>{P.later}</h5><Facts list={later.shown} refs={p.refs} t={t} lock={lock} open={open} onOpen={setOpen} onScene={onScene} /></>}
      {later.hidden > 0 && <p className="whois-edited">{P.later_hidden(later.hidden)}</p>}
      {manner && <><h5>{Q.manner}</h5><p className="wh-manner">{manner}</p></>}
      {p.profile && <><h5>{P.from_game}</h5><p className="wh-game">{p.profile}</p></>}
    </div>
  );
}

// «Числа персонажа» — переменные игры с его именем (heroineStats.personStats) из того же сейва, что «Моя игра»: число и изменение с
// начала. В окне они не нажимаются (поменять число можно только в игре, кнопка, которая лишь подсказывает, была бы обманкой) — ниже тихая
// строка, откуда числа и где их менять. Своё из своего сейва — не спойлер. Нет слов состояния (statWords.json) — сервер не привязывает
// ничего, и блока нет. Название, которое «Кто есть кто» перевёл само (у p.stats — spoil), под замком — как в игре, если оно похоже на
// название сцены или в нём человек, которого он ещё не встретил (peopleView.spoiled, met — кто встречен)
export function PageNums({ game, p, t, lock = false, met = null }) {
  const Q = t.people.page;
  // Подпись чит-меню (label) — не перевод: она остаётся
  const own = new Map((Array.isArray(p.stats) ? p.stats : []).map((s) => [s.name, s]));
  const list = personStats(game, p, t.lang_id).map((x) => {
    const s = own.get(x.orig);
    return s && !s.label && spoiled(s.spoil, lock, met) ? { ...x, name: x.orig } : x;
  });
  if (!list.length) return null;
  const loc = locale(t.lang_id);
  const at = game.progress?.savedAt;
  const date = at ? new Date(at).toLocaleDateString(loc, { day: 'numeric', month: 'long' }) : '';
  return (
    <div className="wh-block">
      <h5 className="wh-sect">{Q.nums_h[genderKey(p)]}</h5>
      <div className="wh-nums">
        {list.map((x) => (
          <div key={x.orig} className="wh-num" data-tip={x.name !== x.orig ? x.orig : undefined}>
            <b>{x.value.toLocaleString(loc)}{x.delta !== 0 && <em className={x.delta < 0 ? 'down' : undefined}>{x.delta > 0 ? '+' : '−'}{Math.abs(x.delta).toLocaleString(loc)}</em>}</b>
            <span>{x.name}</span>
          </div>
        ))}
      </div>
      <p className="wh-nums-note">{Q.nums_note(date)}</p>
    </div>
  );
}

// «Ваши моменты с ней» — свои кадры 4:3 (P в игре), где говорила она; касание — игра с этого момента, как во вкладке «Моменты».
// Без onMoment (игра на полке, файлов нет) — блока нет
export function PageMoments({ game, p, t, moments, onMoment }) {
  const Q = t.people.page;
  const mine = momentsWith(moments, p);
  if (!mine.length || !onMoment) return null;
  return (
    <div className="wh-block">
      <h5 className="wh-sect">{Q.moments_h[genderKey(p)]}<span className="n">{mine.length}</span></h5>
      <div className="wh-moms">
        {mine.map((m) => (
          <button key={m.id} type="button" className="wh-mom" aria-label={m.label ? `${Q.moment_play}: ${m.label}` : Q.moment_play} data-tip={Q.moment_play} onClick={() => onMoment(m)}>
            {m.thumb || m.full ? <img src={markUrl(game.id, m.id, 'thumb')} alt="" loading="lazy" /> : <span className="shots-ph" />}
          </button>
        ))}
      </div>
    </div>
  );
}

// «Где встретить» — её места по порядку сюжета, первое подписано «впервые: событие». Квадрат залит — человек там был. Под замком — только
// места, где был, дальше ровная тёмная полоса без числа. Ничего здесь не нажимается
export function PageWhere({ t, lock, where, first }) {
  const P = t.people;
  const Q = P.page;
  const { list, rest } = whereOf(where, lock);
  const f = firstShown(first, lock);
  const isFirst = (x) => !!f && ((f.map !== undefined && x.map === f.map) || (!f.map && f.place && x.name === f.place));
  const firstAt = list.findIndex(isFirst);
  return (
    <div className="wh-where">
      {!lock && <span className="wh-legend"><i />{P.visited}</span>}
      <ol className={`wh-route${list.length === 1 ? ' one' : ''}`} aria-label={Q.secs.where}>
        {list.map((x, i) => (
          <li key={`${x.map ?? x.name}-${i}`} className={x.seen ? 'seen' : undefined}>
            <i aria-hidden="true" />
            <span>{x.name}{x.seen && <span className="sr-only">, {P.visited}</span>}{i === firstAt && <small>{Q.first_at(f.event)}</small>}</span>
          </li>
        ))}
      </ol>
      {rest && <div className="wh-where-rest" role="img" aria-label={Q.where_rest} />}
    </div>
  );
}

// Сетка всех сцен «Её страницы»: 5 в ряд на компьютере и лёжа, 2 на телефоне. У Ивены их 139, поэтому рисуем по STEP и добавляем ещё,
// когда последняя плитка подходит к краю прокрутки страницы. Плитки «ещё N» нет: сетка — это и есть все сцены
const STEP = 24;
export function PageGrid({ game, tiles, t, lock, hid, cols, picking, mainK, onOpen }) {
  const [limit, setLimit] = useState(STEP);
  const lastRef = useRef(null);
  const more = limit < tiles.length;
  useEffect(() => {
    const el = lastRef.current;
    if (!el || !more) return undefined;
    const io = new IntersectionObserver((list) => { if (list.some((e) => e.isIntersecting)) setLimit((n) => n + STEP); },
      { root: el.closest('.wh-page-scroll'), rootMargin: '0px 0px 600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [limit, more]);
  const shown = tiles.slice(0, limit);
  return (
    <div className="wh-grid wh-page-grid" style={{ '--cols': cols }}>
      {shown.map((s, i) => {
        // В режиме выбора кадра — только открытые плитки с кадром и без тега «Размывать»: такой кадр наверх не идёт (keyFrameOf)
        const can = picking && !(lock && s.f === false) && !!s.c && !s.v;
        return (
          <div key={s.k} className="wh-cell" ref={i === shown.length - 1 ? lastRef : undefined}>
            <Shot game={game} s={s} n={i + 1} lock={lock} t={t} hid={hid} pick={can ? (mainK === s.k ? 'main' : 'can') : ''} onOpen={onOpen} />
          </div>
        );
      })}
    </div>
  );
}
