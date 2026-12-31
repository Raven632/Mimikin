import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PHONE, useMedia } from '../useMedia';
import { FiltersPop } from './FindFilters';
import MenuSheet from './MenuSheet';
import { VIEWS } from '../libraryLook';
import { GROUPS } from '../libraryGroups';
import { tipOf } from '../richTip';
import { IconView, IconCheck, IconTriangleUp, IconTriangleDown } from './icons';

// Столбцы списка: первое нажатие — то, что ждёшь от столбца (название от А, остальное — сверху большее и новое), второе — наоборот.
// Значения те же, что у сортировки в панели (App.jsx)
const COLUMNS = [
  ['name', 'name', 'name_desc', 'ascending'],
  ['version', 'version_desc', 'version_asc', 'descending'],
  ['status', 'status', 'status_rev', 'ascending'],
  ['played', 'playtime', 'playtime_asc', 'descending'],
  ['rating', 'rating_desc', 'rating_asc', 'descending'],
  ['size', 'size_desc', 'size_asc', 'descending'],
  ['added', 'newest', 'oldest', 'descending'],
];
const flipped = (dir) => (dir === 'ascending' ? 'descending' : 'ascending');

// locked — список упорядочен по тегу картинок: сортировка в это время скрыта и в панели. byMatch — найденное поиском стоит по совпадению:
// столбцы нажимаются, но стрелки нет — даты под ней шли бы вразнобой
export const ListHead = ({ sort, setSort, locked, byMatch, t, cols }) => (
  <div role="table" aria-label={t.lib_view_list}>
    <div role="row" className="lib-list-head">
      {COLUMNS.filter(([key]) => key === 'name' || cols.includes(key)).map(([key, first, second, dir]) => {
        const now = locked || byMatch ? null : (sort === first && dir) || (sort === second && flipped(dir)) || null;
        return (
          <span key={key} role="columnheader" aria-sort={now || 'none'} className={key === 'played' || key === 'size' ? 'num' : undefined}>
            <button type="button" className={now ? 'on' : ''} disabled={locked} onClick={() => setSort(sort === first ? second : first)}>
              {t[`lib_col_${key}`]}
              {now && (now === 'ascending' ? <IconTriangleUp /> : <IconTriangleDown />)}
            </button>
          </span>
        );
      })}
    </div>
  </div>
);

// «Вид»: значок в ряду над играми, как «Фильтры» и «Порядок». Меню — окошко под кнопкой на компьютере и лист снизу на телефоне, в нём всё,
// что относится к показу: вид, размер, стена, группировка и «Выбрать игры». «Выбрать игры» закрывает меню всегда; на телефоне его закрывает и выбор
// вида (лист закрывает половину сетки — смотреть на результат). Окошко компьютера сетку не закрывает: размер и группировку в нём пробуют по очереди, а выбор вида закрывает и его —
// пока окошко открыто, оно держит слой, и стрелки по карточкам не работают до Escape.
// group — «Группировать»: { value, onChange, locked, lists }, locked — порядок задаёт тег картинок, lists — у человека есть подборки
export const LookSwitch = ({ look, t, select, group }) => {
  const [open, setOpen] = useState(false);
  const phone = useMedia(PHONE);
  const btnRef = useRef(null);
  const ids = useId();
  const sizeOff = look.shown === 'list' || (look.shown === 'feat' && look.view === 'feat');
  // «По подборке» без подборок — пустой выбор; но если он уже выбран (подборки удалили), прячем его только когда он не нужен
  const groups = GROUPS.filter((v) => v !== 'list' || group.lists || group.value === 'list');
  const opt = (key, label, pressed, onClick, extra, cls = '') => (
    <button key={key} type="button" className={`look-opt${cls}`} aria-pressed={pressed} onClick={onClick} {...extra}>{label}</button>
  );
  // Закрыли окошко с клавиатуры (фокус был в нём) — фокус на значок, а не в пустоту; нажатием мимо фокус не отбираем
  const closePop = () => {
    const inside = !!document.activeElement?.closest?.('.lib-vpop');
    setOpen(false);
    // Через кадр фокус могли уже поставить дальше (стрелка, Tab, щелчок по карточке) — его не отнимаем. Кадр может прийти и раньше,
    // чем React уберёт окошко: тогда фокус ещё в нём, и его тоже переносим на значок
    if (inside) requestAnimationFrame(() => { const a = document.activeElement; if (!a || a === document.body || a.closest('.lib-vpop')) btnRef.current?.focus(); });
  };
  const body = (leave) => (
    <div className="look-row lib-vmenu">
      <div className="look-grp g-view" role="group" aria-labelledby={`${ids}-view`}>
        <span id={`${ids}-view`} className="look-cap">{t.lib_view_how}</span>
        <div className="look-opts">
          {VIEWS.map((k) => opt(k, <><IconView name={k} />{t[`lib_view_${k}`]}</>, look.shown === k, () => { look.setView(k); leave(); }, undefined, ' look-vrow'))}
        </div>
      </div>
      {/* Размер и стена — только там, где они что-то делают: в «Списке» и «Описании» размера нет, вне стены нет подписей на плитках */}
      {!sizeOff && (
        <div className="look-grp g-size" role="group" aria-labelledby={`${ids}-size`}>
          <span id={`${ids}-size`}>{t.lib_size}</span>
          <div className="look-opts" data-n={look.sizes.length}>
            {look.sizes.map((k) => opt(k, t[`lib_size_${k}`], look.size === k, () => look.setSize(k), k === 'auto' ? { 'data-tip': t.lib_size_auto_hint } : undefined))}
          </div>
        </div>
      )}
      {look.shown === 'wall' && (
        <div className="look-grp g-wall" role="group" aria-labelledby={`${ids}-wall`}>
          <span id={`${ids}-wall`}>{t.lib_wall}</span>
          <div className="look-opts one">
            {opt('titles', t.lib_titles_always, look.titles, () => look.setTitles(!look.titles))}
          </div>
        </div>
      )}
      <div className="look-grp g-group" role="group" aria-labelledby={`${ids}-group`} aria-describedby={group.locked ? `${ids}-why` : undefined}>
        <span id={`${ids}-group`}>{t.lib_group}</span>
        <div className="look-opts" data-n={groups.length}>
          {groups.map((v) => opt(v, v === 'none' ? t.lib_group_off : t[`lib_group_${v}`], (group.locked ? v === 'none' : group.value === v), () => group.onChange(v), { disabled: group.locked, 'data-group': v }))}
        </div>
        {/* Выключено — не спрятано: человек видит, что группировка есть, и почему сейчас недоступна */}
        {group.locked && <small id={`${ids}-why`}>{t.lib_group_locked}</small>}
      </div>
      {select && (
        <div className="look-grp g-select" role="group" aria-label={t.lib_select_games}>
          <div className="look-opts one">
            {opt('select', <><IconCheck />{t.lib_select_games}</>, select.on, () => { leave(); (select.on ? select.exit : select.enter)(); }, { disabled: select.busy }, ' look-vrow')}
          </div>
        </div>
      )}
    </div>
  );
  return (
    <div className="find-fwrap look-wrap">
      <button ref={btnRef} type="button" className={`btn2 look-btn${open ? ' open' : ''}${select?.on ? ' set' : ''}`} aria-haspopup="dialog" aria-expanded={open}
        aria-label={`${t.lib_view}: ${t[`lib_view_${look.shown}`]}`} onClick={() => setOpen((v) => !v)} {...tipOf(t.feel.tip.view_name, t.feel.tip.view)}>
        <IconView name={look.shown} />
      </button>
      {/* Подложка, как у «Порядка» (Picker.jsx): нажатие мимо только закрывает окошко, а не открывает игру под курсором */}
      {open && !phone && <div className="picker-backdrop" />}
      {open && !phone && <FiltersPop t={t} label={t.lib_view} anchor={btnRef} onClose={closePop} className="lib-vpop">{body(() => setOpen(false))}</FiltersPop>}
      {open && phone && createPortal(<MenuSheet title={t.lib_view} closeLabel={t.close} className="lib-vsheet" onClose={() => setOpen(false)}>{body}</MenuSheet>, document.body)}
    </div>
  );
};
