import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLayer } from '../layers';
import { floatScale } from '../floatPlace';
import { IconClose } from './icons';
import MimicLoader from './MimicLoader';
import { guessAt, tlName } from '../peopleView';

// «Как открыть сцену» (сервер: api/src/services/sceneUnlock.js) — у плитки сцены, которую человек ещё не встретил в игре: где игра
// её ставит (событие и карта) и какие условия нужны, со значением из его самого свежего сейва. Не разобрать (плагин, длинная
// цепочка) — «условие сложное». Название сцены здесь не пишем никогда: подсказка открывается только по нажатию на ключ, и так она
// годится и под «Без спойлеров». Маленький чёрный лист под ключом, как выбор сцены (ScenePick); Escape и нажатие мимо закрывают.
// Тот же лист открывают плитка с замком и строка «Дальше с ней» на её странице (PeoplePanel): anchor — то, что нажали.
// lock — «Без спойлеров» этой игры: место сцены и места условий называем, только если человек там был (seen по его «Пути», сервер);
// вместо остальных — «в месте, где вы ещё не были». У места условия без карты (общее событие, бой) seen нет — его тоже не называем.
// Имя условия, которое «Кто есть кто» перевёл само, под замком — как в игре, если оно похоже на название сцены или в нём человек,
// которого он ещё не встретил (peopleView.tlName); met(ключ) — встречен ли, его знает её страница. Без met (лист из галереи) не
// встречен никто: перевод такого имени под замком не показываем
const PLACES = 4;

// Где ставится условие: «Бар», «Спальня» — по картам; у общего события и боя карты нет — их имя
const placesOf = (where) => [...new Set((where || []).map((w) => w.map || w.event).filter(Boolean))];
// Уже выполнено по сейву — строка тише и «есть» зелёным: ждать осталось другого. Сейва нет (now null) — не знаем
const metOf = (n) => (n.now === null || n.now === undefined ? false
  : n.kind === 'var' ? (n.eq ? n.now === n.want : n.now >= n.want) : n.kind === 'item' ? n.now >= 1 : n.now === n.want);

const UnlockHint = ({ game, ev, anchor, t, onClose, lock = false, met = null }) => {
  const U = t.unlock;
  const rootRef = useRef(null);
  const [data, setData] = useState(null);
  const [place, setPlace] = useState(null);
  useLayer(rootRef, onClose, { history: false, trap: false, focus: '.unlock-close' });
  useEffect(() => {
    let alive = true;
    fetch(`/api/gallery/${encodeURIComponent(game.id)}/unlock?ev=${encodeURIComponent(ev)}&lang=${t.lang_id}`).then((r) => (r.ok ? r.json() : { sure: false }))
      .then((d) => { if (alive) setData(d?.sure || d?.at ? d : { sure: false }); }, () => { if (alive) setData({ sure: false }); });
    return () => { alive = false; };
  }, [game.id, ev, t.lang_id]);
  // Под ключом; у нижнего края — над ним. Ширина окна сменилась — заново
  useLayoutEffect(() => {
    const put = () => {
      const box = rootRef.current;
      const raw = anchor.current?.getBoundingClientRect();
      if (!raw || !box) return;
      // Ключ — в точках экрана, лист ставится в точках вёрстки: на широком экране страница увеличена (floatPlace.js)
      const k = floatScale(box);
      const a = { right: raw.right / k, top: raw.top / k, bottom: raw.bottom / k };
      const vw = window.innerWidth / k;
      const vh = window.innerHeight / k;
      const w = box.offsetWidth;
      const left = Math.max(12, Math.min(vw - w - 12, a.right - w));
      const below = a.bottom + 8 + box.offsetHeight < vh - 12;
      setPlace(below ? { left, top: a.bottom + 8 } : { left, bottom: vh - a.top + 8 });
    };
    put();
    window.addEventListener('resize', put);
    return () => window.removeEventListener('resize', put);
  }, [anchor, data]);
  // Нажатие мимо — закрыть; сам клик дальше не идёт: иначе он открыл бы плитку под пальцем
  useEffect(() => {
    const down = (e) => {
      if (rootRef.current?.contains(e.target) || anchor.current?.contains(e.target)) return;
      const swallow = (x) => { x.stopPropagation(); x.preventDefault(); };
      document.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => document.removeEventListener('click', swallow, { capture: true }), 400);
      onClose();
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [anchor, onClose]);
  // Под замком прячем места, где человек не был: само условие и число остаются, они не выдают, куда ведёт сюжет
  const veil = lock;
  const need = (x, i) => {
    const n = { ...x, name: tlName(x, lock, met) };
    const open = veil ? (n.where || []).filter((w) => w.seen === true) : n.where;
    const unseen = veil && open.length < (n.where || []).length;
    const places = placesOf(open);
    const shown = places.slice(0, PLACES).map((p) => t.quote(p)).join(', ');
    const more = !unseen && (n.many || places.length > PLACES);
    // Все места условия — там, где он не был: «Включается: в местах, где вы ещё не были»; часть — «…: «Бар» и в местах, где вы не были»
    const tail = unseen ? (shown ? U.unseen_more : U.unseen_all) : more ? U.more : '';
    return (
      <li key={i} className={metOf(n) ? 'met' : undefined}>
        <span>{U.need[n.kind]?.(n) || U.need.other(n)}</span>
        {n.now !== null && n.now !== undefined && n.kind !== 'self' && <span className="unlock-now">{U.now(n)}</span>}
        {(shown || unseen) && <small>{U.where[n.kind] || U.where.other}: {shown}{shown && tail ? ' ' : ''}{tail}</small>}
      </li>
    );
  };
  // Место самой сцены: под замком и там, где человек не был, — без названия карты и события
  // Предмет и бой — не «событие»: имя предмета или отряда и карта боя (sceneUnlock, at.how)
  const atText = (at) => (veil && at?.seen === false ? U.unseen_place
    : at?.how === 'item' ? U.at_item(tlName({ ...at, name: at.event }, lock, met) || '')
      : at?.how === 'battle' ? U.at_battle(tlName({ ...at, name: at.event }, lock, met) || '', at.map || '')
        : at?.map ? U.at_map(at.event, at.map) : U.at_event(at?.event || ''));
  // Разбор не уверен, но место сцены известно: «Сцена — на карте «Бар»», под замком — как у уверенного ответа
  const guessText = (at) => { const g = guessAt(at, veil); return g && (g.unseen ? U.unseen_place : U.at_guess(g.map, g.many)); };
  return (
    <div ref={rootRef} className="unlock-hint" role="dialog" aria-label={U.title} style={place || { visibility: 'hidden' }} onClick={(e) => e.stopPropagation()}>
      <div className="unlock-head">
        <span>{U.title}</span>
        <button type="button" className="unlock-close" onClick={onClose} aria-label={t.close}><IconClose /></button>
      </div>
      {!data ? (
        <MimicLoader size={24}><span>{U.loading}</span></MimicLoader>
      ) : data.sure ? (
        <>
          <p className="unlock-at">{atText(data.at)}{data.at?.how && U.how[data.at.how] ? <small>{U.how[data.at.how]}</small> : null}</p>
          {data.need?.length > 0 ? <ul className="unlock-need">{data.need.map(need)}</ul> : <p className="unlock-free">{U.no_need}</p>}
        </>
      ) : (
        <>
          {guessText(data.at) && <p className="unlock-at">{guessText(data.at)}</p>}
          <p className="unlock-at">{U.hard}<small>{U.hard_hint}</small></p>
        </>
      )}
    </div>
  );
};

export default UnlockHint;
