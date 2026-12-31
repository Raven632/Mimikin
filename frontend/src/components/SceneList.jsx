import { useEffect, useRef, useState } from 'react';
import { useHidden, veilOf } from '../hiddenTags';
import RetryImg from './RetryImg';
import UnlockHint from './UnlockHint';
import BrandMark from './BrandMark';
import TileCap from './TileCap';
import { IconPlay, IconSound, IconFilm, IconLoop, IconFork, IconLock, IconKey } from './icons';
import { peekFrames } from '../galleryView';
import { reducedMotion } from '../windowFly';
import { tidyTitle, isNameless } from '../sceneName';
import { uniqueKeys } from '../uniqueKeys';

// Разделы «Сцены» и «Диалоги» галереи: плитки в той же сетке, что и альбомы. Название сверху (под ним — говорящие), внизу
// слева значки (голос, выбор, ролик, анимация), внизу справа золотая пилюля «▶ N реплик»: нажатие сразу открывает плеер
// (GameGallery, onOpen). У плитки нет своего файла, поэтому ни сердечка, ни просмотра картинок. src — адрес миниатюры.
// У диалога портрет почти всегда один и тот же, поэтому он затемнён, а главное на плитке — первая реплика (sum.f);
// без неё — название по центру. Сводки (sum) нет у старого оглавления: тогда только название и «▶»

// Живая плитка: при наведении, а на телефоне при долгом нажатии кадры сцены сменяют друг друга, и видно, что внутри.
// Следующий кадр показываем, только когда он уже загружен: иначе плитка мигала бы пустотой. Палец сдвинулся — браузер
// листает страницу и шлёт pointercancel: это не нажатие
const rowId = (r) => `${r.album.key}\n${r.n}`;
const HOVER_MS = 250;
const PRESS_MS = 350;
const STEP_MS = 650;
const usePeek = (src) => {
  const [peek, setPeek] = useState(null);   // { id, file } — плитка и её кадр сейчас
  const run = useRef({ wait: 0, step: 0, touch: false, pressed: false });
  const stop = () => {
    clearTimeout(run.current.wait);
    clearInterval(run.current.step);
    run.current.touch = false;
    setPeek(null);
  };
  useEffect(() => () => { clearTimeout(run.current.wait); clearInterval(run.current.step); }, []);
  const start = (id, frames, touch, delay) => {
    stop();
    if (frames.length < 2 || reducedMotion()) return;
    run.current.touch = touch;
    run.current.wait = setTimeout(() => {
      run.current.pressed = touch;
      const ready = new Set();
      for (const f of frames) { const img = new Image(); img.onload = () => ready.add(f); img.src = src('thumb', f); }
      let at = 0;
      run.current.step = setInterval(() => {
        const list = frames.filter((f) => ready.has(f));
        if (list.length) setPeek({ id, file: list[at++ % list.length] });
      }, STEP_MS);
    }, delay);
  };
  const bind = (id, frames) => ({
    onPointerEnter: (e) => { if (e.pointerType === 'mouse') start(id, frames, false, HOVER_MS); },
    onPointerLeave: stop,
    onPointerDown: (e) => { if (e.pointerType === 'touch') { run.current.pressed = false; start(id, frames, true, PRESS_MS); } },
    onPointerUp: (e) => { if (e.pointerType === 'touch') stop(); },
    // Отмена — листают: клика после неё не будет, следующий клик настоящий
    onPointerCancel: () => { run.current.pressed = false; stop(); },
    // Долгое нажатие на телефоне — не меню браузера над картинкой
    onContextMenu: (e) => { if (run.current.touch) e.preventDefault(); },
  });
  // Отпустили после долгого нажатия: сцену не открываем, человек только смотрел
  const pressed = () => { const was = run.current.pressed; run.current.pressed = false; return was; };
  return { peek, bind, pressed };
};

// foundOf — встретил ли человек сцену в игре (true / false / null — не знаем); veiledOf(r) — закрыта ли плитка «Без спойлеров» (правило —
// у GameGallery, там же по нему отсеивает поиск): у закрытой — размытая миниатюра без названия, нажатие её открывает.
// unlockOf(r) — событие сцены для «Как открыть» (UnlockHint, game — чья): у невстреченной плитки ключ в углу. Кнопка внутри кнопки
// плитки — не по правилам (и экранный диктор её не найдёт), поэтому такая плитка — в обёртке, ключ рядом с ней, а не в ней.
// У строки с человеческим названием (sceneTitles.js) r.gist — одна строка о сцене: подсказкой при наведении, у закрытой — нет.
// lock — «Без спойлеров» этой игры: «Как открыть» не называет мест, где человек ещё не был; met(ключ) — встречен ли человек (люди окна
// игры): имя условия, которое «Кто есть кто» перевёл само, под замком показывается переводом, только если в нём лишь встреченные
const SceneList = ({ rows, t, src, spineCover, foundOf = null, veiledOf = null, onOpen, game = null, unlockOf = null, lock = false, met = null }) => {
  const s = t.scene_list;
  const hid = useHidden();
  const { peek, bind, pressed } = usePeek(src);
  // Открытая подсказка «Как открыть»: { id, ev }; ключ — якорь листа
  const [hint, setHint] = useState(null);
  const keyRef = useRef(null);
  // Плитка ушла из списка (поиск, теги, другое имя) — её подсказка тоже
  if (hint && !rows.some((r) => rowId(r) === hint.id)) setHint(null);
  const ids = uniqueKeys(rows.map(rowId));
  return (
    <div className="gallery-grid">
      {rows.map((r, i) => {
        const m = r.sum;
        const talk = r.album.kind === 'dialogue';
        // Кто говорит: из таблицы «Кто в сцене» (r.w, GameGallery), без неё — из оглавления
        const w = r.w !== undefined ? r.w : m?.w;
        const who = w ? w.join(', ') : '';
        // Название диалога часто и есть его первая реплика, поэтому над репликой — говорящие (нет их — название), а не то же самое дважды.
        // Название — чистым (sceneName.js): без переносов, «(2)» и оборванного слова
        const name = tidyTitle(r.title);
        const top = talk ? (m?.f ? who || name : '') : name;
        const sub = talk ? '' : who;
        // «118 реплик»: на самом узком экране слово убираем, остаётся «▶ 118»
        const [num, ...word] = m?.l ? s.lines(m.l).split(' ') : [];
        const found = foundOf ? foundOf(r) : null;
        const hidden = !!veiledOf && veiledOf(r);
        // Сцена с тегом из списка «Не показывать» при «размывать» (r.veil — запись списка): закрыта до «Показать» (hiddenTags.js)
        const veil = hidden ? null : veilOf(hid, r.veil, `scene:${r.vk || game?.id || ''}:${rowId(r)}`, t);
        // «Выбор» — только у сцены с настоящими кнопками (b — выборы с ветками); список вариантов без веток выбрать не даёт.
        // «Анимация» — и когда у события сцены есть анимация (r.anim, galleryView sceneRows), хоть сценарий проходит её круг один раз
        const badges = [m?.v && ['voice', IconSound, s.voice], m?.b && ['choice', IconFork, s.choice], m?.m && ['video', IconFilm, s.video], (m?.a || r.anim) && ['anim', IconLoop, s.anim]].filter(Boolean);
        const ev = found === false && unlockOf && game ? unlockOf(r) : '';
        // Сменили вид героини (LookPick) — у плитки только другая картинка: swap держит прежнюю, пока новая не пришла
        const cover = r.look?.cover || r.cover;
        const tile = (
          <button key={ids[i]} type="button" className={`gallery-tile scene-tile${talk ? ' talk' : ''}${found ? ' found' : ''}${hidden ? ' veiled' : ''}`} aria-label={hidden ? `${found === false ? s.unseen : s.unknown}. ${s.reveal}` : [top, sub].filter(Boolean).join(', ') || undefined}
            data-tip={!hidden && r.gist ? r.gist : undefined} onClick={() => { if (!pressed()) onOpen(i); }} {...bind(rowId(r), hidden || veil ? [] : peekFrames(r))} {...veil}>
            {/* Набор Spine: обложка — кадр, снятый при первом просмотре (хранилище браузера); пока его нет — пустая плитка с названием */}
            {r.album.spine || r.album.live2d ? (spineCover(r.album) ? <img src={spineCover(r.album)} alt="" className="loaded" /> : <span className="gallery-tile-empty rig" aria-hidden="true"><BrandMark size={48} /></span>)
              : cover ? <RetryImg swap src={src('thumb', cover)} alt="" loading={i < 12 ? undefined : 'lazy'} fallback={<span className="gallery-tile-empty" aria-hidden="true" />} /> : <span className="gallery-tile-empty" aria-hidden="true" />}
            {/* Закрытая плитка: размытая миниатюра (css) и «Показать»; нажатие открывает её, второе — играет */}
            {hidden && <span className="tile-lock" aria-hidden="true"><IconLock /><span className="tile-reveal">{s.reveal}</span></span>}
            {peek?.id === rowId(r) && <img src={src('thumb', peek.file)} alt="" className="tile-peek loaded" />}
            {talk && <span className="tile-quote"><span>{m?.f || name}</span></span>}
            <span className="gallery-count play">
              <IconPlay />
              {m && (m.l ? <span>{num}<span className="lines-w"> {word.join(' ')}</span></span> : <span>{s.no_lines}</span>)}
            </span>
            {badges.length > 0 && (
              <span className="tile-badges">
                {badges.map(([k, Ic, label]) => <span key={k} className={`gallery-badge ${k}`} aria-label={label} data-tip={label}><Ic /></span>)}
              </span>
            )}
          </button>
        );
        // Название и говорящие — под плиткой (TileCap); пилюля «▶ N реплик» и значки остаются на кадре
        const cap = <TileCap name={top} sub={sub} bare={isNameless(top)} veiled={hidden} />;
        if (!ev) return <div key={ids[i]} className="scene-cell">{tile}{cap}</div>;
        const open = hint?.id === rowId(r);
        return (
          <div key={ids[i]} className="scene-cell">
            {tile}
            {cap}
            <button type="button" className="tile-key" aria-haspopup="dialog" aria-expanded={open} aria-label={t.unlock.key} data-tip={t.unlock.key}
              onClick={(e) => { keyRef.current = e.currentTarget; setHint(open ? null : { id: rowId(r), ev }); }}><IconKey /></button>
          </div>
        );
      })}
      {hint && <UnlockHint game={game} ev={hint.ev} anchor={keyRef} t={t} lock={lock} met={met} onClose={() => setHint(null)} />}
    </div>
  );
};

export default SceneList;
