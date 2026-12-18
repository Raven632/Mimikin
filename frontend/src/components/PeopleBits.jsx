import { Fragment } from 'react';
import { readSpineCover } from '../galleryView';
import { veilOf } from '../hiddenTags';
import RetryImg from './RetryImg';
import { galleryUrl, rigCoverUrl } from '../apiUrl';
import { IconChevronDown, IconLock, IconPin, IconPlay } from './icons';

// Части «Кто есть кто», общие для вкладки (PeoplePanel) и «Её страницы» (WhoPage): предложения с номерами реплик, плитка сцены,
// «Впервые» у эпизодического

// Предложения «с начала» и «Дальше по сюжету». Предложение с номерами реплик — кнопка целиком: касание раскрывает под ним, откуда
// строка (место и событие), и «Смотреть с этой реплики». Номера — золотые цифры без рамки, в конце «⌄»: нажимается всё предложение,
// а не цифра (раньше цифра была мишенью в пару точек). Номера сквозные у человека, поэтому раскрытое помним по первому номеру — так у
// «с начала» и «дальше» одно общее состояние. Под замком «Без спойлеров» ненайденную сцену (scene.f === false) не открываем: строки
// «с начала» замок не прячет, а сцена из них — спойлер. Правка владельца приходит без номеров — простым текстом
export function Facts({ list, refs, t, lock, open, onOpen, onScene }) {
  const P = t.people;
  if (!list?.length) return null;
  return (
    <div className="whois-text">
      {list.map((x, i) => {
        const mine = (x.r || []).filter((r) => refs?.[r]);
        if (!mine.length) return <p key={i} className="whois-sent plain">{x.t}</p>;
        const id = mine[0];
        const on = open === id;
        // Последнее слово, номера и «⌄» не разрываются переносом: номер не уезжает один на новую строку
        const cut = x.t.lastIndexOf(' ');
        return (
          <Fragment key={i}>
            <button type="button" className={`whois-sent${on ? ' on' : ''}`} aria-expanded={on} onClick={() => onOpen(on ? null : id)}>
              {x.t.slice(0, cut + 1)}
              <span className="whois-nb">{x.t.slice(cut + 1)}<span className="whois-refs" aria-hidden="true">{mine.map((r) => <b key={r}>{r + 1}</b>)}</span><IconChevronDown /></span>
            </button>
            {on && (
              <div className="whois-src">
                {mine.map((r) => {
                  const scene = refs[r].scene;
                  const canPlay = !!scene && !(lock && scene.f === false);
                  return (
                    <p key={r}>
                      {mine.length > 1 && <b className="whois-src-n">{r + 1}</b>}
                      <span>{P.ref(refs[r])}</span>
                      {canPlay && <button type="button" className="whois-src-play" onClick={() => onScene(scene)}><IconPlay />{P.open_scene}</button>}
                    </p>
                  );
                })}
              </div>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}

// Картинка плитки — как у плитки галереи: миниатюра обложки; у набора Spine и Live2D — кадр, снятый этим браузером, иначе тот, что на
// сервере (rig); нет ни того, ни другого — пустая плитка
const thumbUrl = (id, f) => galleryUrl(id, 'thumb', f);
const shotSrc = (id, s) => {
  if (s.c) return thumbUrl(id, s.c);
  const key = s.k.slice(0, s.k.lastIndexOf('\n'));
  return readSpineCover(id, key) || (s.rig ? rigCoverUrl(id, key) : '');
};

// Плитка сцены 16:9 (ряд во вкладке и сетка «Её страницы»). Закрытая («Без спойлеров», сцена не найдена) — пунктир с замком, кадр не
// просим вовсе. Сцена с тегом из списка «Не показывать» при «размывать» закрыта до «Показать» (hiddenTags.js). Части события — число
// на плитке (parts). Название сцены — подсказкой при наведении, на картинке ничего нет. pick — режим выбора главного кадра (владелец):
// 'can' — рамка выбора, 'main' — нынешний главный. onOpen(s, locked, плитка) — плитка нужна листу «Как открыть сцену»
export function Shot({ game, s, n, lock, t, hid, onOpen, pick = '' }) {
  const P = t.people;
  const locked = lock && s.f === false;
  const src = locked ? '' : shotSrc(game.id, s);
  const parts = s.parts || 1;
  return (
    <button type="button" className={`wh-shot${locked ? ' locked' : ''}${pick ? ` pick ${pick}` : ''}`} aria-label={locked ? t.scene_list.unseen : pick ? P.page.key_make : s.t || P.page.open_n(n)}
      aria-pressed={pick ? pick === 'main' : undefined} data-tip={!locked && !pick && s.t ? s.t : undefined}
      onClick={(e) => onOpen(s, locked, e.currentTarget)} {...(locked || pick ? null : veilOf(hid, s.v, `scene:${game.id}:${s.k}`, t))}>
      {locked ? <span className="tile-lock" aria-hidden="true"><IconLock /></span> : src && <RetryImg src={src} alt="" loading="lazy" />}
      {parts > 1 && !locked && <span className="wh-parts" data-tip={P.page.parts(parts)}>{parts}</span>}
    </button>
  );
}

// «Впервые» и первая реплика (/:pid/scenes, first) — у человека без сцен страницы нет, и без этого его лицо в полосе было бы тупиком.
// Под замком окно передаёт first, только если его место человек видел (peopleView.firstShown). «Смотреть с этой реплики» — когда
// сервер нашёл реплику в сцене галереи (first.scene, как у номеров строк), ненайденную под замком не открываем
export function FirstSeen({ first, t, lock, onScene }) {
  const P = t.people;
  const at = [first.place, first.event].filter(Boolean).join(', ');
  const scene = first.scene;
  const canPlay = !!scene && !(lock && scene.f === false);
  if (!at && !first.line?.text) return null;
  return (
    <div className="wh-first">
      {at && <p className="wh-first-at"><IconPin /><span>{P.first_h}</span> {at}</p>}
      {first.line?.text && (
        <div className="whois-src wh-first-line">
          <small>{P.first_line}</small>
          <q>{first.line.text}</q>
          {canPlay && <button type="button" className="whois-src-play" onClick={() => onScene(scene)}><IconPlay />{P.open_scene}</button>}
        </div>
      )}
    </div>
  );
}
