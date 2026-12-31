import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useGameLock, useNoSpoilers, useShown } from '../foundScenes';
import { useCoversHidden } from '../coversHidden';
import { readSpeed } from '../galleryView';
import { useFadeEdges } from '../fadeEdges';
import { IconCheck, IconChevronLeft, IconChevronRight, IconChevronUp, IconChevronDown, IconEdit, IconPlay, IconSearch } from './icons';
import StateView from './StateView';
import { useHidden } from '../hiddenTags';
import PeopleLinks from './PeopleLinks';
import PeopleFace from './PeopleFace';
import Picker from './Picker';
import SearchBox from './SearchBox';
import { FirstSeen, Facts, Shot } from './PeopleBits';
import WhoPage from './WhoPage';
import { useReady, usePersonScenes, useScreen } from '../peopleData';
import { akaShown, byAlbum, factsShown, firstShown, lockOf, pickedOf, railOf, rowOf, genderKey } from '../peopleView';

const SceneView = lazy(() => import('./SceneView'));

// Вкладка «Кто есть кто» окна игры (сервер: api/src/services/people.js) — оглавление людей игры. Одна строка сверху: разделы «Люди /
// Места / Связи», лупа (касание раскрывает поиск по имени и роли) и «Без спойлеров». Ниже — полоса лиц по группам («Главные», «Со
// сценами», «Эпизодические»; безымянные роли одной свёрнутой записью); героиня выбрана заранее, золотая точка у лица — её сцену уже
// можно открыть по сейву. Под полосой — карточка выбранного: крупное лицо, имя, кто это, «с начала» (у каждого предложения — номера
// реплик игры, раскрывается место и «Смотреть с этой реплики»), числа и «Смотреть подряд», а под ними один ряд сцен и плитка «ещё N —
// её страница» — единственный вход на «Её страницу» (WhoPage): там всё о ней. У эпизодического без сцен страницы нет — у него здесь
// же «Впервые», первая реплика и «Дальше по сюжету». «Без спойлеров» — правило галереи (peopleView.lockOf): кого человек ещё не
// встретил, того нет в полосе; «Ещё не встретили: N» раскрывает ряд силуэтов, и одного можно раскрыть по вопросу. Места и «Связи» —
// своими разделами, лицо там ведёт к человеку. Описание пишет нейросеть сама при первом открытии вкладки (если владелец не выключил в
// настройках) или по кнопке владельца с ценой — она в конце вкладки; без ключа — только то, что есть в игре. H, «Прятать, когда
// сворачиваю» и касание двумя пальцами (App.jsx) размывают и «Её страницу», и плеер «Смотреть с этой реплики», как галерею
const SEGMENTS = ['people', 'places', 'links'];
// Связей меньше — смотреть не на что: вид «Связи» не показываем
const LINKS_MIN = 3;

// Правка владельца: кто это, «с начала», «полностью», пол. Пустое поле — вернуть написанное нейросетью. Склеенный из двух написаний
// одного имени или соединённый вручную (also) — переключатель «тот же человек» на каждое: выключил — проход по игре разделит их (и
// снова склеит, если включить). «Соединить с…» — превращения и другие облики, которых сам проход не склеил: выбрали человека — он
// вливается в этого сразу, под выбором — «Отменить» (PeoplePanel.join)
function EditPerson({ person, others, t, onSave, onJoin, onClose }) {
  const P = t.people;
  const [f0] = useState(() => ({ name: person.edited.includes('name') ? person.name : '', role: person.role, start: person.start.map((x) => x.t).join(' '), full: person.full.map((x) => x.t).join(' '),
    gender: person.genderFrom === 'edit' ? person.gender : '' }));
  const [f, setF] = useState(f0);
  const also = person.also || [];
  const [same, setSame] = useState(() => Object.fromEntries(also.map((x) => [x.id, !x.apart])));
  const [busy, setBusy] = useState(false);
  // Открылась — видна целиком: на телефоне карандаш у имени, а форма ниже края экрана
  const formRef = useRef(null);
  useEffect(() => { formRef.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  // Только то, что поменяли: нетронутое «с начала» осталось бы правкой без номеров строк
  const save = async (e) => {
    e.preventDefault();
    const changed = Object.fromEntries(Object.entries(f).filter(([k, v]) => v !== f0[k]));
    if ('gender' in changed) changed.gender = changed.gender || null;
    const flipped = also.filter((x) => same[x.id] === !!x.apart);
    const apart = Object.fromEntries(flipped.filter((x) => !x.joined).map((x) => [x.id, !same[x.id]]));
    const join = Object.fromEntries(flipped.filter((x) => x.joined).map((x) => [x.id, false]));
    if (Object.keys(apart).length) changed.apart = apart;
    if (Object.keys(join).length) changed.join = join;
    if (!Object.keys(changed).length) { onClose(); return; }
    setBusy(true);
    const ok = await onSave(changed);
    setBusy(false);
    if (ok) onClose();
  };
  const field = (k, rows) => (
    <label className="whois-edit-field">
      <span>{P.f[k]}</span>
      {rows ? <textarea rows={rows} value={f[k]} maxLength={600} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
        : <input type="text" value={f[k]} maxLength={k === 'name' ? 40 : 80} placeholder={k === 'name' ? person.name : ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}
    </label>
  );
  const joinTo = async (id) => {
    if (!id) return;
    setBusy(true);
    const ok = await onJoin(others.find((x) => x.id === id));
    setBusy(false);
    if (ok) onClose();
  };
  const options = [{ value: '', label: P.join_pick }, ...others.map((x) => ({ value: x.id, label: x.role ? `${x.name}, ${x.role}` : x.name }))];
  return (
    <form ref={formRef} className="whois-edit" onSubmit={save}>
      {field('name')}
      {field('role')}
      {field('start', 3)}
      {field('full', 4)}
      <p className="whois-edit-hint">{P.edit_hint}</p>
      <div className="whois-edit-field" role="group" aria-label={P.gender_label}>
        <span>{P.gender_label}</span>
        <div className="whois-edit-gender">
          {[['f', P.gender.f], ['m', P.gender.m], ['', P.gender.auto]].map(([k, label]) => (
            <button key={k || 'auto'} type="button" className={`chip${f.gender === k ? ' active' : ''}`} aria-pressed={f.gender === k} onClick={() => setF({ ...f, gender: k })}>{label}</button>
          ))}
        </div>
        <p className="whois-edit-hint">{P.gender_hint}</p>
      </div>
      {also.length > 0 && (
        <div className="whois-edit-same">
          {also.map((x) => (
            <label key={x.id} className="catalog-check">
              <input type="checkbox" role="switch" checked={same[x.id]} onChange={(e) => setSame({ ...same, [x.id]: e.target.checked })} />
              <span>{P.same_person(x.src)}</span>
            </label>
          ))}
          <p className="whois-edit-hint">{P.same_hint}</p>
        </div>
      )}
      {others.length > 0 && (
        <div className="whois-edit-join">
          <span>{P.join_label}</span>
          <Picker options={options} value="" onChange={joinTo} label={P.join_label} searchable searchPlaceholder={P.join_search} emptyText={P.join_none} disabled={busy} />
          <p className="whois-edit-hint">{P.join_hint}</p>
        </div>
      )}
      <div className="whois-edit-actions">
        <button type="submit" className="meta-status-btn" disabled={busy}>{P.save}</button>
        <button type="button" className="meta-status-btn subtle" onClick={onClose}>{P.cancel}</button>
      </div>
    </form>
  );
}

// Ряд сцен выбранного: 4 на компьютере и лёжа, 2 на телефоне (CSS — --cols) и плитка «ещё N — её страница». Берём все сцены с сервера
// (usePersonScenes), пока их нет или не пришли — ленту из ответа списка. Под замком в ряду только найденные; не нашли ничего — так и
// сказано, а плитка страницы остаётся
function SceneRow({ game, p, t, lock, scenes, cols, onGallery, onPage }) {
  const Q = t.people.page;
  const hid = useHidden();
  // Части одного события — одна плитка с числом (как на её странице); пока полного списка нет — лента из ответа списка (она и так по
  // одной плитке с альбома). «ещё N» — в сценах, тем же счётом, что числа карточки: сцен всего минус показанные
  const rows = scenes ? scenes.rows : null;
  const list = rows ? byAlbum(rows) : p.strip || [];
  const row = rowOf(list, { total: scenes?.total ?? p.scenes, lock, cols });
  const cast = p.cast || [];
  const gender = genderKey(p);
  return (
    <>
      {lock && !row.shots.length && <p className="wh-empty">{Q.key_empty[gender]}</p>}
      <div className="wh-row" style={{ '--cols': cols }}>
        {row.shots.map((s, i) => <Shot key={s.k} game={game} s={s} n={i + 1} lock={lock} t={t} hid={hid} onOpen={() => onGallery({ cast, row: s.k, pid: p.id })} />)}
        <button type="button" className="wh-more" onClick={() => onPage(p.id)}>
          {row.rest > 0 && <><small>{Q.more_word}</small><b>{row.rest}</b></>}
          <small className="pg">{Q.more_page[gender]}</small>
        </button>
      </div>
    </>
  );
}

// Карточка выбранного (вариант «карточка с лицом»): крупное лицо — не кнопка; рядом имя с карандашом владельца, кто это, «она же» и «с
// начала»; справа числа и «Смотреть подряд» — главная кнопка вкладки. На телефоне «Смотреть подряд» во всю ширину под лицом, «с начала»
// — под ней. Ниже — ряд сцен. У человека без сцен вместо ряда — «Впервые» и первая реплика, «Из игры» и «Дальше по сюжету»: страницы у
// него нет, и всё о нём — здесь
function PickedCard({ game, p, t, lock, owner, screen, scenes, others, editing, onEditing, onEdit, onJoin, onScene, onGallery, onPage }) {
  const P = t.people;
  const Q = P.page;
  const [ref, setRef] = useState(null);
  const [more, setMore] = useState(false);
  const phone = screen === 'phone';
  const scened = p.scenes > 0;
  const gender = genderKey(p);
  const aka = akaShown(p.aka, lock);
  const later = factsShown(p.full, lock);
  const first = firstShown(scenes?.first, lock);
  const subtitle = p.lead ? P.lead[gender] : p.role;
  const cg = lock ? p.cgFound : p.cg;
  const play = scened && (p.found > 0 || !lock) && (
    <button type="button" className="gallery-play" onClick={() => onGallery({ cast: p.cast || [], play: true, pid: p.id })}><IconPlay /><span className="tool-label">{Q.play}</span></button>
  );
  const start = p.start.length > 0 && (
    <div className="wh-start">
      <span className="wh-lbl">{Q.start_h}</span>
      <Facts list={p.start} refs={p.refs} t={t} lock={lock} open={ref} onOpen={setRef} onScene={onScene} />
    </div>
  );
  const nameTip = p.name !== p.src ? { 'data-tip': P.name_tip(p.src, P.name_from[p.nameFrom] || ''), tabIndex: 0 } : {};
  return (
    <div className="wh-pick">
      <div className="wh-card">
        <span className="wh-big"><PeopleFace game={game} person={p} noSpoil={lock} size="lg" t={t} /></span>
        <div className="wh-who">
          <div className="wh-nameline">
            <h4 className={`whois-name${p.nameFrom === 'translit' ? ' translit' : ''}`} lang={p.name === p.src ? undefined : t.lang_id} {...nameTip}>{p.name}</h4>
            {owner && !editing && <button type="button" className="whois-edit-btn" onClick={() => onEditing(true)} aria-label={P.edit(p.name)} data-tip={P.edit(p.name)}><IconEdit /></button>}
          </div>
          {subtitle && <span className="wh-role">{subtitle}</span>}
          {aka.length > 0 && <p className="whois-aka"><span>{Q.aka[gender]}</span>{aka.map((a) => a.name).join(', ')}</p>}
          {phone && scened && <span className="wh-count">{P.scenes(p.scenes)}{lock && <>, <b>{P.found(p.found)}</b></>}</span>}
          {!phone && !editing && start}
        </div>
        {!phone && scened && (
          <div className="wh-side">
            <div className="wh-stats sm">
              <div className="wh-stat"><b>{p.scenes}</b><span>{Q.stat_scenes(p.scenes)}</span></div>
              {lock && <div className="wh-stat"><b>{p.found}</b><span>{Q.stat_found}</span></div>}
              {cg > 0 && <div className="wh-stat"><b>{cg}</b><span>{lock ? Q.stat_cg_found : Q.stat_cg}</span></div>}
            </div>
            {play}
          </div>
        )}
      </div>
      {phone && play && <div className="wh-play-wide">{play}</div>}
      {editing ? <EditPerson person={p} others={others} t={t} onSave={(f) => onEdit(p.id, f)} onJoin={(o) => onJoin(p, o)} onClose={() => onEditing(false)} /> : (
        <div className="whois-details">
          {phone && start}
          {!scened && (
            <>
              {first && <FirstSeen first={first} t={t} lock={lock} onScene={onScene} />}
              {!p.start.length && p.profile && <p className="whois-profile"><span>{P.from_game}</span>{p.profile}</p>}
              {p.full.length > 0 && (
                <>
                  <button type="button" className="whois-more" aria-expanded={more} onClick={() => setMore(!more)}>
                    {more ? <IconChevronUp /> : <IconChevronDown />}{more ? P.later_hide : P.later}
                  </button>
                  {more && (
                    <>
                      <Facts list={later.shown} refs={p.refs} t={t} lock={lock} open={ref} onOpen={setRef} onScene={onScene} />
                      {later.hidden > 0 && <p className="whois-edited">{P.later_hidden(later.hidden)}</p>}
                    </>
                  )}
                </>
              )}
            </>
          )}
          {p.edited.length > 0 && <small className="whois-edited">{P.edited}</small>}
        </div>
      )}
      {scened && <SceneRow game={game} p={p} t={t} lock={lock} scenes={scenes || null} cols={phone ? 2 : 4} onGallery={onGallery} onPage={onPage} />}
    </div>
  );
}

// Лицо в полосе: нажатие выбирает человека; выбранный — золотая рамка и метка под лицом. Золотая точка у угла рамки (не на лице) — его
// ближайшую сцену уже можно открыть по сейву (/ready); точка не нажимается, на компьютере — подсказка при наведении. Имя в одно слово
// не рвётся посередине, а кончается многоточием; из нескольких слов — переносится по словам
function RailFace({ game, p, on, lock, t, onPick, roles = 0, dot = false }) {
  const P = t.people;
  const name = roles ? P.roles_name : p.name;
  return (
    <button type="button" className={`wh-face${on ? ' on' : ''}${roles ? ' roles' : ''}`} aria-pressed={on} onClick={onPick} data-id={roles ? undefined : p.id}>
      {roles ? <span className="whois-face">+{roles}</span> : <PeopleFace game={game} person={p} noSpoil={lock} />}
      {dot && <span className="wh-dot" role="img" aria-label={P.ready[genderKey(p)]} data-tip={P.ready[genderKey(p)]} />}
      <span className="wh-mark" />
      <span className={`nm${/\s/.test(name.trim()) ? '' : ' one'}`}>{name}</span>
    </button>
  );
}

// «Ещё не встретили: N ⌄» под замком — раскрывает на месте ряд силуэтов без имён (в нейтральном порядке, railOf), поэтому «⌄» в конце,
// а не «›» перехода. Касание силуэта —
// вопрос строкой под рядом; «Показать» открывает лицо, имя и «с начала» этого одного человека для этой игры в этом браузере
// (foundScenes.useShown) и выбирает его. Его сцены остаются под замком, общий переключатель не меняется
function UnmetRow({ game, list, t, onReveal }) {
  const P = t.people;
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState('');
  const ghostsRef = useRef(null);
  useFadeEdges(ghostsRef, [open, list.length]);
  return (
    <div className="whois-unmet wh-unmet">
      <button type="button" className={`wh-unmet-btn${open ? ' open' : ''}`} aria-expanded={open} onClick={() => { setOpen(!open); setAsk(''); }}>
        {P.unmet_more(list.length)}<IconChevronDown />
      </button>
      {open && (
        <>
          <div ref={ghostsRef} className="wh-ghosts" role="group" aria-label={P.unmet_more(list.length)}>
            {list.map((p, i) => (
              <button key={p.id} type="button" className={`wh-ghost${ask === p.id ? ' on' : ''}`} aria-label={P.unmet_face(i + 1)} aria-pressed={ask === p.id} onClick={() => setAsk(ask === p.id ? '' : p.id)}>
                <PeopleFace game={game} person={p} veiled size="sm" />
              </button>
            ))}
          </div>
          {ask && (
            <div className="wh-ask" role="group" aria-label={P.reveal_q}>
              <span>{P.reveal_q}</span>
              <button type="button" className="meta-status-btn" onClick={() => { onReveal(ask); setAsk(''); setOpen(false); }}>{P.reveal_go}</button>
              <button type="button" className="wh-link quiet" onClick={() => setAsk('')}>{P.reveal_no}</button>
              <small>{P.reveal_note}</small>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// Место: название, «вы были здесь» и описание — текст. Лица — кнопки: выбирают человека в «Людях». На телефоне под лицом имя (наведения
// нет), на компьютере имя — подсказкой
function PlaceRow({ game, pl, byId, t, noSpoil, phone, onPick }) {
  const P = t.people;
  const who = pl.people.map((id) => byId.get(id)).filter((p) => p && (!noSpoil || p.met));
  return (
    <li className="whois-place">
      <div className="whois-head">
        <h4 className="whois-name" lang={pl.name === pl.src ? undefined : t.lang_id}>{pl.name}</h4>
        {pl.visited && <span className="whois-visited"><IconCheck />{P.visited}</span>}
      </div>
      {pl.line && <p className="whois-place-line">{pl.line}</p>}
      {(pl.scenes > 0 || who.length > 0) && (
        <div className="whois-place-meta">
          {pl.scenes > 0 && <span className="whois-count">{P.scenes(pl.scenes)}{pl.found > 0 && <>, <b>{P.found(pl.found)}</b></>}</span>}
          {who.length > 0 && (
            <span className="whois-place-who">
              {who.map((p) => (
                <button key={p.id} type="button" className="whois-place-face" aria-label={P.place_pick(p.name)} data-tip={phone ? undefined : p.name} onClick={() => onPick(p.id)}>
                  <PeopleFace game={game} person={p} noSpoil={noSpoil} size="xs" />{phone && <span>{p.name}</span>}
                </button>
              ))}
            </span>
          )}
        </div>
      )}
    </li>
  );
}

// people — usePeople (peopleData.js): окно игры спрашивает при открытии, вкладка видна, только если людей нашлось. Кто выбран и чья
// страница открыта, хранит окно игры (GameModal): так вкладку можно открыть сразу на человеке (галерея, «Спросить игру»), а после
// смены вкладки выбор не теряется. picked/onPick(pid), page/onPage(pid | '') — выбранный и открытая страница. onGallery({ cast, row?,
// play?, pid }) — галерея игры на сценах человека (GameModal → GameGallery, initialWho); play — сразу «Смотреть подряд». moments — свои
// моменты (useShots), onMoment(m) — играть с момента. showToast — для «Отменить» после «Соединить с…» и «Главный кадр выбран»
const PeoplePanel = ({ game, t, people, owner, picked = '', onPick, page = '', onPage, moments = null, onMoment = null, onGallery = null, showToast = null }) => {
  const P = t.people;
  const { data } = people;
  const covered = useCoversHidden();
  const screen = useScreen();
  const phone = screen === 'phone';
  const [seg, setSeg] = useState('people');
  const [noSpoil] = useNoSpoilers();
  const [byHand, , open] = useGameLock(game.id);
  const [shown, reveal] = useShown(game.id);
  const [scene, setScene] = useState(null);
  const { tabOpen } = people;
  const [query, setQuery] = useState('');
  const [finding, setFinding] = useState(false);
  const [rolesOpen, setRolesOpen] = useState(false);
  const [editing, setEditing] = useState('');
  const railRef = useRef(null);
  const findRef = useRef(null);
  // Замок — по тому же правилу, что переключатель «Без спойлеров» в ряду вкладок окна игры (foundScenes.useLockedGame): он один на игру
  const lock = lockOf({ noSpoil, started: data?.started, byHand, open });
  const rail = railOf(data ? data.people : [], { lock, query, shown });
  const who = pickedOf(rail, picked);
  // Её страница открыта — сцены берём для неё, иначе для выбранного; ответы помнятся по человеку. Спрашиваем у любого: людям без сцен
  // сервер отдаёт «Впервые» и первую реплику. words — отметка перевода мест и условий: сменилась — «Где встретить» и «Впервые» приходят
  // заново, уже на языке человека
  const pageFor = data?.people.find((p) => p.id === page && p.scenes > 0) || null;
  const target = pageFor || who;
  const words = data?.words || 0;
  const scenes = usePersonScenes(game.id, target?.id, people.lang, !!target, words);
  const ready = useReady(game.id, people.lang, !!data?.people?.length);
  useFadeEdges(railRef, [rail, rolesOpen]);
  // Вкладку открыли — описания сами (auto=1) просятся теперь, а не при открытии окна игры
  useEffect(() => { tabOpen?.(); }, [tabOpen]);
  // Выбранный виден в полосе: полоса листается только сама, вбок. scrollIntoView прокрутил бы и все окна вокруг — печать в поиске
  // уводила окно игры к шапке
  useEffect(() => {
    const box = railRef.current;
    const el = box?.querySelector('.wh-face.on');
    if (!box || !el) return;
    const a = el.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (a.left < b.left) box.scrollLeft -= b.left - a.left + 8;
    else if (a.right > b.right) box.scrollLeft += a.right - b.right + 8;
  }, [who?.id]);
  // Лупа раскрылась — сразу в поле
  useEffect(() => { if (finding) findRef.current?.focus(); }, [finding]);
  if (data === null) return <StateView kind="loading" title={P.loading} />;
  if (data === false) return <StateView kind="error" title={P.failed} onRetry={people.reload} retryLabel={t.retry} />;
  const byId = new Map(data.people.map((p) => [p.id, p]));
  const places = data.places.filter((pl) => !lock || pl.visited);
  const placesHidden = data.places.length - places.length;
  const links = data.links.filter((l) => !lock || (byId.get(l.a)?.met && byId.get(l.b)?.met));
  // «Места» — только если у мест есть описания: иначе это длинный список названий, а места человека — на её странице («Где встретить»)
  const tabs = SEGMENTS.filter((k) => k !== 'links' || data.links.length >= LINKS_MIN).filter((k) => k !== 'places' || data.places.some((pl) => pl.line));
  const current = tabs.includes(seg) ? seg : 'people';
  // «Соединить с…»: человек вливается в выбранного; под тостом — «Отменить» (PUT с join: false)
  const join = async (p, other) => {
    const ok = await people.edit(p.id, { join: { [other.id]: true } });
    if (ok) showToast?.(P.join_done(p.name, other.name), 'success', { label: t.undo, onClick: () => people.edit(p.id, { join: { [other.id]: false } }) });
    return ok;
  };
  const go = (s) => setScene({ ...s, at: Date.now() });
  const gallery = onGallery || (() => {});
  const others = who ? data.people.filter((p) => p.id !== who.id && (!lock || p.met)) : [];
  // Из «Мест» и «Связей» — к человеку в «Людях»: раздел меняется, поиск снимается, чтобы он был виден в полосе
  const pickFrom = (id) => { setQuery(''); setFinding(false); setSeg('people'); onPick(id); };
  const railFace = (p) => <RailFace key={p.id} game={game} p={p} on={who?.id === p.id} lock={lock} t={t} dot={!!ready[p.id] && (!lock || !!p.met)} onPick={() => onPick(p.id)} />;
  const searching = current === 'people' && (finding || !!query);
  // Одного-двух искать незачем: лупа стояла бы над ними своей строкой
  const canFind = searching || (current === 'people' && data.people.length > 2);
  return (
    <div className="whois">
      {(tabs.length > 1 || canFind) && <div className={`whois-bar${searching ? ' finding' : ''}`}>
        {tabs.length > 1 && (
          <div className="whois-tabs" role="tablist" aria-label={t.modal_tab.people}>
            {tabs.map((k) => (
              <button key={k} type="button" role="tab" aria-selected={current === k} className={`whois-seg${current === k ? ' on' : ''}`} onClick={() => setSeg(k)}>
                {P.seg[k]}{k === 'people' && <span className="whois-seg-n">{data.people.length}</span>}{k === 'places' && <span className="whois-seg-n">{data.places.length}</span>}
              </button>
            ))}
          </div>
        )}
        {canFind && (searching ? (
          <div className="wh-find">
            <SearchBox value={query} onChange={setQuery} placeholder={P.find} clearLabel={P.find_clear} maxLength={60} inputRef={findRef}
              inputProps={{ onBlur: (e) => { if (!e.currentTarget.value) setFinding(false); } }} />
          </div>
        ) : (
          <button type="button" className="wh-find-btn" aria-label={P.find_open} data-tip={P.find_open} onClick={() => setFinding(true)}><IconSearch /></button>
        ))}
      </div>}
      {data.auto && <p className="whois-note whois-auto" role="status">{P.auto_running}</p>}
      {current === 'people' && (
        <>
          {!data.people.length && <StateView kind="empty" title={P.none} />}
          {data.people.length > 0 && (
            <>
              <div className="wh-rail-wrap">
              <div ref={railRef} className="wh-rail" role="group" aria-label={P.rail}>
                {rail.query ? (
                  <div className="wh-rail-group"><div>{rail.found.map(railFace)}</div></div>
                ) : (
                  <>
                    {rail.groups.map((g, i) => (
                      <div key={g.key} className="wh-rail-part">
                        {i > 0 && <span className="wh-rail-sep" />}
                        <div className="wh-rail-group">
                          <small>{P.grp[g.key]}<b>{g.list.length}</b></small>
                          <div>{g.list.map(railFace)}</div>
                        </div>
                      </div>
                    ))}
                    {rail.roles.length > 0 && (
                      <div className="wh-rail-part">
                        <span className="wh-rail-sep" />
                        <div className="wh-rail-group">
                          <small>{P.roles_title}<b>{rail.roles.length}</b></small>
                          <div><RailFace game={game} p={rail.roles[0]} on={rolesOpen} lock={lock} t={t} roles={rail.roles.length} onPick={() => setRolesOpen(!rolesOpen)} /></div>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
              <button type="button" className="wh-rail-arrow left" tabIndex={-1} aria-label={P.rail_left} onClick={() => railRef.current?.scrollBy({ left: -railRef.current.clientWidth * 0.8, behavior: 'smooth' })}><IconChevronLeft /></button>
              <button type="button" className="wh-rail-arrow right" tabIndex={-1} aria-label={P.rail_right} onClick={() => railRef.current?.scrollBy({ left: railRef.current.clientWidth * 0.8, behavior: 'smooth' })}><IconChevronRight /></button>
              </div>
              {rolesOpen && !rail.query && rail.roles.length > 0 && (
                <ul className="wh-roles">
                  {rail.roles.map((p) => (
                    <li key={p.id}><button type="button" className={`wh-role-btn${who?.id === p.id ? ' on' : ''}`} onClick={() => onPick(p.id)}>
                      <PeopleFace game={game} person={p} noSpoil={lock} size="xs" />{p.name}{p.scenes > 0 && <span className="n">{p.scenes}</span>}
                    </button></li>
                  ))}
                  <li><button type="button" className="whois-more" onClick={() => setRolesOpen(false)}><IconChevronUp />{P.roles_hide}</button></li>
                </ul>
              )}
              {rail.unmet.length > 0 && !rail.query && <UnmetRow game={game} list={rail.unmet} t={t} onReveal={(pid) => { reveal(pid); onPick(pid); }} />}
              {rail.query && !rail.found.length && <p className="whois-note" role="status">{P.find_none}</p>}
              {who && (
                <PickedCard key={who.id} game={game} p={who} t={t} lock={lock} owner={owner} screen={screen} scenes={target === who ? scenes : null} others={others}
                  editing={editing === who.id} onEditing={(on) => setEditing(on ? who.id : '')} onEdit={people.edit} onJoin={join} onScene={go} onGallery={gallery} onPage={onPage} />
              )}
            </>
          )}
        </>
      )}
      {current === 'places' && (
        <>
          <ul className="whois-list">
            {places.map((pl) => <PlaceRow key={pl.id} game={game} pl={pl} byId={byId} t={t} noSpoil={lock} phone={phone} onPick={pickFrom} />)}
          </ul>
          {placesHidden > 0 && <p className="whois-unmet">{P.places_unseen(placesHidden)}</p>}
        </>
      )}
      {current === 'links' && (
        links.length >= LINKS_MIN
          ? <PeopleLinks game={game} people={data.people.filter((p) => !lock || p.met)} links={links} t={t} noSpoil={lock} phone={phone} onPick={pickFrom} />
          : <StateView kind="empty" title={P.links_few} hint={lock ? P.links_few_spoil : undefined} />
      )}
      {/* «Описать людей» с ценой — в «Подсказках» (AiTools.jsx), со всем платным окна игры; здесь — только ход, пока описывает */}
      {owner && data.state === 'running' && !data.auto && <p className="whois-note" role="status">{P.running(data.done, data.total)}</p>}
      {pageFor && (
        <WhoPage key={pageFor.id} game={game} p={pageFor} byId={byId} t={t} lock={lock} owner={owner} scenes={scenes} words={words} moments={moments} showToast={showToast}
          onClose={() => onPage('')} onGallery={gallery} onScene={go} onMoment={onMoment} onMain={people.setMain} />
      )}
      {scene && createPortal(
        // Окно сцены — в body, но события React идут по дереву компонентов до фона окна игры, а нажатие по фону его закрывает.
        // Вне галереи плеер размывает себя сам: H и сворачивание — класс на обёртке (whois.css)
        <div className={`wh-scene${covered ? ' covers-hidden' : ''}`} onClick={(e) => e.stopPropagation()}>
          <Suspense fallback={null}>
            <SceneView key={`${scene.key}\n${scene.n}\n${scene.at}`} game={{ id: game.id }} t={t} album={{ key: scene.key, ev: scene.ev }} n={scene.n} at0={scene.from || 0} fromLine={scene.line || ''} speed={readSpeed()} hidden={covered} onClose={() => setScene(null)} />
          </Suspense>
        </div>,
        document.body,
      )}
    </div>
  );
};

export default PeoplePanel;
