import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLayer } from '../layers';
import { useClosing } from '../useClosing';
import { panelKind, useSheetSwipe } from '../sheet';
import { floatScale } from '../floatPlace';
import { lookCols, lookErrText, lookFrom } from '../lookPick';
import RetryImg from './RetryImg';
import SheetHandle from './SheetHandle';

// «Внешность» над списком сцен (lookPick.js): образцы видов героини. Нажали — вид меняется сразу во всех сценах, окно не закрывается: список
// за ним видно и можно листать, на телефоне это невысокий лист снизу без затемнения. sets — настройки (lookSets), ar — форма экрана игры,
// src(файл) — адрес образца; shut(настройка) — образцы закрыты («Без спойлеров», «Не показывать»), onShow их открывает
const LookPick = ({ t, sets, busy, err, ar, src, anchor, shut, onShow, onPick, onAgain, onClose }) => {
  const L = t.look;
  const rootRef = useRef(null);
  const listRef = useRef(null);
  const [closing, close] = useClosing(onClose, panelKind);
  useSheetSwipe(rootRef, close);
  useLayer(rootRef, close, { trap: false, focus: '.look-item input:checked' });
  // Образец — кадр сцены, то есть лежачий; у игры, где это портрет во весь рост, — высокая плитка, верх без обрезки
  const [tall, setTall] = useState(false);
  const [place, setPlace] = useState(null);
  // Под кнопкой, по её правому краю; не влезает вниз — выше, поверх неё. Телефону место не нужно: лист стоит внизу (gallery.css)
  useLayoutEffect(() => {
    const put = () => {
      const a = anchor.current?.getBoundingClientRect();
      const box = rootRef.current;
      if (!a || !box) return;
      // Масштаб — у галереи, а не у самого окна: оно в этот миг вырастает (pop-in), и место вышло бы на пару десятков точек в стороне
      const k = floatScale(box.parentElement);
      const want = box.offsetHeight - listRef.current.clientHeight + listRef.current.scrollHeight;
      // Ширина страницы (без полосы прокрутки) — тоже в точках экрана: не поделить — на широком экране окно уезжает влево, на 4K — за край
      const vw = document.documentElement.clientWidth / k;
      const right = Math.min(vw - a.right / k, vw - box.offsetWidth - 12);
      setPlace({ '--top': `${Math.round(Math.max(12, Math.min(a.bottom / k + 8, window.innerHeight / k - want - 12)))}px`, '--right': `${Math.round(Math.max(12, right))}px` });
    };
    put();
    window.addEventListener('resize', put);
    return () => window.removeEventListener('resize', put);
  }, [anchor, tall, err]);
  // Мимо — закрыть, и только: плитка под пальцем не открывается. Слушаем click, а не pointerdown, как «Теги»: список под окном листают, глядя,
  // как меняются обложки
  useEffect(() => {
    const away = (e) => {
      if (rootRef.current?.contains(e.target) || anchor.current?.contains(e.target)) return;
      e.stopPropagation();
      e.preventDefault();
      close();
    };
    document.addEventListener('click', away, true);
    return () => document.removeEventListener('click', away, true);
  }, [anchor, close]);
  const from = lookFrom(sets);
  const [cols, narrow] = lookCols(sets);
  const closed = (s) => s.options.some((o) => o.file) && shut(s);
  const reveal = (s) => <button type="button" className="tag-reset" onClick={() => onShow(s)}>{t.scene_list.reveal}</button>;
  // Настройка одна и без имени — своей строки у неё нет, «Показать» стоит в шапке; «во всех сценах» тогда уступает место двум кнопкам
  const veil = sets.length === 1 && !sets[0].name && closed(sets[0]);
  // Кнопка после нажатия уходит — фокус остаётся в окне: следующий Tab ведёт к отмеченному виду
  const reset = () => { rootRef.current.focus({ preventScroll: true }); onPick(null); };
  return (
    <div ref={rootRef} className={`look-pick${closing ? ' closing' : ''}`} role="dialog" aria-label={L.title} aria-busy={busy || undefined} tabIndex={-1}
      onClick={(e) => e.stopPropagation()} style={{ '--cols': cols, '--cols-s': narrow, '--look-ar': ar, ...(place || { visibility: 'hidden' }) }}>
      <SheetHandle />
      <div className="look-head">
        <b>{L.title}</b>{(from || !veil) && <span>{from ? L[from] : L.all}</span>}
        {veil && reveal(sets[0])}
        {sets.some((s) => s.from === 'pick') && <button type="button" className="tag-reset" onClick={reset}>{L.as_game}</button>}
      </div>
      <div ref={listRef} className={`look-sets${tall ? ' tall' : ''}`}>
        {sets.map((s) => {
          const pics = s.options.some((o) => o.file);
          const dark = closed(s);
          const own = from === null && s.from !== 'pick' ? L[s.from] : '';
          const n = s.options.length;
          return (
            <div key={s.id} className={`look-set${dark ? ' shut' : ''}`} role="radiogroup" aria-label={s.name || L.title} style={{ '--n': Math.min(n, cols), '--n-s': Math.min(n, narrow) }}>
              {(s.name || own) && (
                <div className="look-set-head">
                  <span>{s.name}{own && <small>{own}</small>}</span>
                  {dark && reveal(s)}
                </div>
              )}
              {s.options.map((o) => (
                <label key={o.id} className="look-item">
                  {/* Нажали на отмеченный — вид закреплён: дальше он не меняется вместе с сохранением */}
                  <input type="radio" name={`look-${s.id}`} checked={o.id === s.value} onChange={() => onPick({ [s.id]: o.id })}
                    onClick={() => { if (o.id === s.value && s.from !== 'pick') onPick({ [s.id]: o.id }); }} />
                  {pics && <span className="look-pic">{o.file && <RetryImg src={src(o.file)} alt="" draggable={false} onLoad={(e) => { if (e.currentTarget.naturalHeight > e.currentTarget.naturalWidth) setTall(true); }} />}</span>}
                  <span className="look-name">{o.name}</span>
                </label>
              ))}
            </div>
          );
        })}
      </div>
      {err && (
        <p className="look-err" role="alert">
          <span>{lookErrText(t, err)}</span>
          <button type="button" className="tag-reset" onClick={onAgain}>{t.retry}</button>
        </p>
      )}
    </div>
  );
};

export default LookPick;
