import { useEffect, useRef, useState } from 'react';
import { levelOf, placeOf } from '../playProgress';
import { IconChoice, IconEnding, IconImage, IconPin, IconScene } from './icons';
import MetaLine from './MetaLine';
import PeopleFace from './PeopleFace';
import { gameKeysOf } from '../recap';
import { useLockedGame } from '../foundScenes';
import { journalThumbUrl, markUrl } from '../apiUrl';

// «Ранее в игре» поверх загружающейся игры (GameFrame), когда человек вернулся после перерыва в три дня и больше: пересказ
// нейросетью того, что он уже видел (recap.js), а без него — последние записи «Пути» с кадрами сцен. Игра тем временем грузится
// под плашкой. «Продолжить», Enter, Escape или касание где угодно — убрать плашку и играть.
// Ниже — своя заметка человека к этой игре (recap.note, свежая с сервера) и клавиши самой игры, что она прислала в прошлый раз
// (rpg:keys → recap.js, gameKeysOf): за неделю их забывают первыми.
// «С кем вы были» — лица тех, кого встретили в последний заход (сервер: people.recentOf, только встреченные): касание убирает плашку и
// открывает карточку человека в самой игре (onPerson → GameFrame → rpg:whois-card). Вкладку «Кто есть кто» отсюда не открыть: окно
// игры лежит под рамкой
const api = (id, rest = '') => `/api/journal/${encodeURIComponent(id)}${rest}`;
const ICON = { map: IconPin, scene: IconScene, choice: IconChoice, shot: IconImage, ending: IconEnding };
// Бои в пересказ не идут: десять «Бой: Слизень» подряд не напомнят, на чём остановились
const SHOWN = 5;
const PEOPLE_MS = 1500;

const RecapPlate = ({ game, t, lang, recap, onClose, onPerson = null }) => {
  const R = t.recap;
  const ref = useRef(null);
  const [path, setPath] = useState(null);
  const [people, setPeople] = useState(null);
  const [noSpoil] = useLockedGame(game.id);
  // Лица ждём не дольше PEOPLE_MS: на холодной большой игре сервер сперва проходит её целиком (секунды), а плашка до тех пор пустая.
  // Не успел — плашка без лиц (поздние лица её бы сдвинули); проход сервер доделает и запомнит — в следующий раз ответ обычно быстрый
  useEffect(() => {
    let alive = true;
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), PEOPLE_MS);
    fetch(`/api/people/${encodeURIComponent(game.id)}/recent?lang=${encodeURIComponent(lang || '')}`, { signal: stop.signal }).then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive) setPeople(Array.isArray(d?.people) ? d.people.filter((p) => p && typeof p.id === 'string' && p.name).slice(0, 6) : []); },
        () => { if (alive) setPeople([]); })
      .finally(() => clearTimeout(timer));
    return () => { alive = false; clearTimeout(timer); stop.abort(); };
  }, [game.id, lang]);
  // Плашка прячет тело, пока не пришёл «Путь»: лента появляется сразу на месте, высота не прыгает. Кнопку в скрытом теле не сфокусировать — ждём
  // Лента «Пути» — и под пересказом нейросети: кадры напоминают лучше слов
  useEffect(() => {
    let alive = true;
    fetch(api(game.id, '?line=now')).then((r) => (r.ok ? r.json() : [])).then((list) => {
      // Сцены после «Открыть все сцены» (cheat) прогнала комната воспоминаний, а не человек — как и в пересказе, их нет
      if (alive) setPath((Array.isArray(list) ? list : []).filter((e) => ICON[e.kind] && (e.label || e.map) && !(e.kind === 'scene' && e.cheat)).slice(-SHOWN));
    }, () => { if (alive) setPath([]); });
    return () => { alive = false; };
  }, [game.id]);
  // Лента открыта на последнем шаге: на телефоне она листается вбок, и «здесь остановились» должно быть видно сразу
  // Кадры грузятся позже разметки и растягивают ленту (scrollWidth растёт), поэтому — и после каждой картинки, пока человек сам не листал
  useEffect(() => {
    const ol = ref.current?.querySelector('.game-recap-path');
    if (!ol) return undefined;
    let touched = false;
    const end = () => { if (!touched) ol.scrollLeft = ol.scrollWidth; };
    const mine = () => { touched = true; };
    end();
    ol.addEventListener('load', end, true);
    ol.addEventListener('pointerdown', mine);
    ol.addEventListener('wheel', mine, { passive: true });
    return () => { ol.removeEventListener('load', end, true); ol.removeEventListener('pointerdown', mine); ol.removeEventListener('wheel', mine); };
  }, [path]);
  // Лица тоже ждём: пришли бы позже ленты — плашка подпрыгнула бы
  const ready = path !== null && people !== null;
  // preventScroll: кнопка внизу листа, и фокус прокручивал длинный пересказ в конец — лист открывался без заголовка
  useEffect(() => { if (ready) ref.current?.querySelector('.game-recap-go')?.focus({ preventScroll: true }); }, [ready]);
  // Клавиши — только плашке: ловим раньше всех (window, захват), иначе тот же Escape или Enter достался бы слоям под ней
  // (layers.js, рамка игры)
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Enter' && e.key !== 'Escape' && e.key !== ' ') return;
      // Enter и пробел на лице — нажатие этого лица (карточка в игре), а не «Играть»
      if (e.key !== 'Escape' && e.target.closest?.('.game-recap-face')) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  const line = (e) => {
    if (e.kind === 'map') return <>{e.label || e.map}<MetaLine as="small" parts={[t.path_new_place]} /></>;
    if (e.kind === 'choice') return <>{t.quote(e.label)}{e.answer || e.cancel ? <> — <em>{e.cancel ? t.path_cancel : e.answer}</em></> : null}<MetaLine as="small" parts={[e.map]} /></>;
    if (e.kind === 'shot') return <>{e.label || t.path_shot}<MetaLine as="small" parts={[e.map]} /></>;
    return <>{e.label ? t.quote(e.label) : t.path_scene}<MetaLine as="small" parts={[e.map]} /></>;
  };
  const pic = (e) => {
    if ((e.kind === 'scene' || e.kind === 'ending') && e.thumb) return <img className="game-recap-thumb" src={journalThumbUrl(game.id, e.id)} alt="" onError={(ev) => { ev.currentTarget.style.display = 'none'; }} />;
    if (e.kind === 'shot' && e.mark) return <img className="game-recap-thumb" src={markUrl(game.id, e.mark, 'thumb')} alt="" onError={(ev) => { ev.currentTarget.style.display = 'none'; }} />;
    return null;
  };
  const level = levelOf(game);
  const [keys] = useState(() => gameKeysOf(game.id));
  const note = typeof recap.note === 'string' ? recap.note.trim() : '';
  return (
    <div className="game-recap" ref={ref} onClick={onClose}>
      <div className={`game-recap-box${ready ? '' : ' game-recap-wait'}`} role="dialog" aria-modal="true" aria-labelledby="game-recap-title">
        <h2 id="game-recap-title" className="game-recap-title">{R.when(recap.away)}</h2>
        {recap.text && (
          <>
            <p className="game-recap-text">{recap.text}</p>
            <small className="game-recap-sign">{R.sign}</small>
          </>
        )}
        {path?.length ? (
          <ol className="game-recap-path" aria-label={R.path}>
            {path.map((e, i) => {
              // Вид записи — data-kind, не класс: .scene — это плеер сцен на весь экран (gallery.css)
              const Icon = ICON[e.kind];
              return (
                <li key={e.id} className="game-recap-step" data-kind={e.kind}>
                  {pic(e) || <span className="path-ic"><Icon /></span>}
                  <span className="game-recap-txt">{line(e)}{i === path.length - 1 && <span className="game-recap-here">{R.here}</span>}</span>
                </li>
              );
            })}
          </ol>
        ) : null}
        {people?.length > 0 && onPerson && (
          <div className="game-recap-people">
            <span className="game-recap-label">{R.people}</span>
            <ul>
              {people.map((p) => (
                <li key={p.id}>
                  <button type="button" className="game-recap-face" aria-label={R.person(p.name)} onClick={(e) => { e.stopPropagation(); onPerson(p.id); }}>
                    <PeopleFace game={game} person={p} noSpoil={noSpoil} size="sm" />
                    <span className="game-recap-face-name">{p.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {note && (
          <div className="game-recap-note">
            <span className="game-recap-label">{R.note}</span>
            <p>{note}</p>
          </div>
        )}
        {keys.length > 0 && (
          <div className="game-recap-keys">
            <span className="game-recap-label">{R.keys}</span>
            <ul>{keys.map((k) => <li key={`${k.k}-${k.c}`}><kbd>{k.k}</kbd>{k.c}</li>)}</ul>
          </div>
        )}
        <MetaLine as="p" className="game-recap-where" parts={[placeOf(game, lang), level && t.where_level(level)]} />
        <div className="game-recap-act">
          <button type="button" className="save-btn game-recap-go" onClick={(e) => { e.stopPropagation(); onClose(); }}>{R.go}</button>
          <kbd className="game-recap-enter">Enter</kbd>
        </div>
      </div>
    </div>
  );
};

export default RecapPlate;
