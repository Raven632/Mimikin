import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fitRows } from '../fitRows';
import { IconChevronDown } from './icons';
import { TagGroupFace } from './TagGroups';
import { groupEntries, useOpenCats } from '../tagGroups';
import { usePresence } from '../useClosing';
import { usePlacement } from '../placement';
import MenuSheet from './MenuSheet';

// Окошко под кнопкой. children — функция, как у листа (MenuSheet.jsx): получает, чем закрыть
const PickerPop = ({ boxRef, className, close, search, children }) => <div ref={boxRef} className={className}>{search}{children(close)}</div>;

// Выпадающий список в стиле библиотеки — для жанров, языков и сортировки.
// Системный <select> у жанров раскрывался на весь экран (около сотни строк без
// поиска), а у каждой платформы он ещё и свой: три списка в одной строке выглядели
// по-разному. Этот одинаковый везде.
// searchable — поле поиска сверху: нужно, где вариантов много (жанры). У коротких
// списков его нет, стрелками и Enter управляет сам список.
// Первый вариант («Все жанры», «Все языки») остаётся при любом поиске — им сбрасывают выбор.
// У варианта может быть alt — второе написание для поиска (жанр по-русски и по-английски).
// caption — маленькая подпись над значением внутри кнопки: там, где одно слово («Сейчас», «Место») само не говорит, что именно выбирают.
// face — своя надпись на кнопке вместо выбранного значения: в тесном ряду («Порядок», «Сайт») значение видно чипом над сеткой
// tip — подсказка к кнопке для широкого экрана; на телефоне её нет, поэтому главное пишут в подпись или в «?» страницы
// plate — кнопка-список ступени 2 (.btn2-list): «Порядок: новые ⌄», имя (name) тускло, значение светло; highlight — значение не по умолчанию.
// cats — { key, names }: варианты с полем cat раскладываются по разделам с шапками, которые открывают и закрывают (TagGroups.jsx); без cat — как раньше.
//   Варианты без cat (первый «Все…» и те, что вверху под своей group) стоят сверху вне разделов; с поиском или когда вариантов мало — плоско
// iconOnly — кнопка одним значком (ряд над играми в Библиотеке): имя и выбранное значение — в aria-label и подсказке, золотая метка — когда выбрано не по умолчанию
// sheet — { title, close }: список выезжает листом снизу, а не падает из-под кнопки («Порядок» Библиотеки на телефоне); close — подпись крестика
// icon — значок на кнопке, valueless — без выбранного значения на ней, badge — число выбранных
const Picker = ({
  options, value, onChange, label,
  searchable = false, searchPlaceholder = '', emptyText = '',
  highlight = false, className = '', disabled = false, caption = '', tip = '', face = '', plate = false, name = '', icon = null, valueless = false, badge = 0, cats = null, iconOnly = false, sheet = null,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [alignRight, setAlignRight] = useState(false);
  const buttonRef = useRef(null);
  const listRef = useRef(null);
  const popRef = useRef(null);
  const id = useId();
  // Список уходит коротко, а не пропадает за кадр (motion.css); пока уходит, он ещё в разметке, но нажатий не ловит
  const [mounted, leaving] = usePresence(open);

  const q = query.trim().toLowerCase();
  const [openCats, toggleCat] = useOpenCats(cats?.key || 'picker');
  // Записи списка: { opt } — вариант, { head } — шапка раздела (у неё свои клавиши: Enter открывает и закрывает)
  const buildShown = (qq) => {
    const list = qq ? options.filter((o, i) => i === 0 || o.label.toLowerCase().includes(qq) || o.alt?.toLowerCase().includes(qq)) : options;
    if (!cats) return list.map((opt) => ({ opt }));
    const [first, ...rest] = list;
    const grouped = groupEntries(rest.filter((o) => o.cat), { catOf: (o) => o.cat, open: openCats, query: qq, pinned: (o) => o.value === value });
    return [{ opt: first }, ...rest.filter((o) => !o.cat).map((opt) => ({ opt })), ...grouped.map((e) => (e.head ? e : { opt: e.item, cat: e.cat, quiet: e.quiet }))];
  };
  const shown = useMemo(() => buildShown(q), [options, q, cats?.key, openCats, value]); // eslint-disable-line react-hooks/exhaustive-deps
  const current = options.find(o => o.value === value);

  const openPicker = () => {
    setQuery('');
    setActive(Math.max(0, buildShown('').findIndex((e) => e.opt?.value === value)));
    // У правого края окошко раскрываем влево, иначе на телефоне оно уедет за экран
    const r = buttonRef.current?.getBoundingClientRect();
    setAlignRight(!!r && r.left > window.innerWidth / 2);
    setOpen(true);
  };
  const close = (refocus = false) => {
    setOpen(false);
    // preventScroll — здесь и ниже: список открыли из середины страницы, и она не должна уехать из-под него
    if (refocus) buttonRef.current?.focus({ preventScroll: true });
  };
  // leave — как закрыть: у окошка close, у листа — его уход (фокус на кнопку лист вернёт сам, layers.js)
  const choose = (v, leave) => {
    onChange(v);
    leave(true);
  };

  const sectioned = shown.some((e) => e.head);
  // Без поля поиска клавиши слушает сам список — ему и фокус
  useEffect(() => {
    if (open && !searchable) listRef.current?.focus({ preventScroll: true });
  }, [open, searchable]);

  // Лист показывает строки сколько влезет и листается сам
  const inSheet = !!sheet;
  useLayoutEffect(() => {
    if (open && !inSheet) fitRows(listRef.current);
  }, [open, inSheet, shown]);

  // Вниз, вверх или в бок — где окошко помещается целиком (placement.js); он же возвращает за край уехавшее вбок
  usePlacement(popRef, mounted);

  // Строка под стрелками всегда в видимой части списка. Крутим сам список, а не scrollIntoView: тот двигал и страницу под ним
  useEffect(() => {
    const list = listRef.current;
    const row = open ? list?.children[active] : null;
    if (!row) return;
    const box = inSheet ? list.parentElement : list;
    const top = row.offsetTop - box.offsetTop;
    box.scrollTop = Math.max(top + row.offsetHeight - box.clientHeight, Math.min(box.scrollTop, top));
  }, [open, active, inSheet]);

  const onKeyDown = (e, leave = close) => {
    if (e.key === 'ArrowDown') setActive(i => Math.min(i + 1, shown.length - 1));
    else if (e.key === 'ArrowUp') setActive(i => Math.max(i - 1, 0));
    else if (e.key === 'Home') setActive(0);
    else if (e.key === 'End') setActive(shown.length - 1);
    else if (e.key === 'Enter' || (e.key === ' ' && !searchable)) { const row = shown[active]; if (row?.head) toggleCat(row.head.cat); else if (row) choose(row.opt.value, leave); }
    else if (e.key === 'Escape') leave(true);
    else if (e.key === 'Tab' && !inSheet) { close(); return; }
    else return;
    e.preventDefault();
  };

  const optionId = (i) => `${id}-opt-${i}`;

  const rows = (leave) => (
    <ul
      id={`${id}-list`}
      role="listbox"
      aria-label={label}
      className="picker-list"
      ref={listRef}
      // В листе Tab ходит по кругу (layers.js): список — его остановка
      tabIndex={searchable ? undefined : inSheet ? 0 : -1}
      aria-activedescendant={searchable ? undefined : optionId(active)}
      onKeyDown={searchable ? undefined : (e) => onKeyDown(e, leave)}
    >
      {shown.map((e, i) => {
        if (e.head) {
          // Шапка раздела: строка списка, а не вариант — нажатие открывает и закрывает раздел, окно остаётся
          return (
            <li key={`cat-${e.head.cat}`} id={optionId(i)} role="option" aria-selected="false" aria-expanded={e.head.open}
              className={`picker-opt tgrp-head${i === active ? ' active' : ''}${e.head.open ? ' open' : ''}`}
              onMouseEnter={() => setActive(i)} onMouseDown={(ev) => ev.preventDefault()} onClick={() => toggleCat(e.head.cat)}>
              <TagGroupFace head={e.head} name={cats.names[e.head.cat]} />
            </li>
          );
        }
        const o = e.opt;
        const label = !sectioned || !o.cat;
        return (
          <li
            key={o.value}
            id={optionId(i)}
            role="option"
            aria-selected={value === o.value}
            // group — подпись группы над первым её вариантом (например, «Формат» в жанрах); в разделах её нет — раздел сам группа
            className={`picker-opt${i === active ? ' active' : ''}${value === o.value ? ' selected' : ''}${o.group && label ? ' group-start' : ''}${sectioned && o.cat ? ' in-cat' : ''}`}
            data-group={(label && o.group) || undefined}
            onMouseEnter={() => setActive(i)}
            onMouseDown={(ev) => ev.preventDefault()}
            onClick={() => choose(o.value, leave)}
          >
            <span className="picker-name">{o.label}{e.quiet && <span className="tgrp-cat">{cats.names[e.cat]}</span>}</span>
            {o.count != null && <span className="picker-count">{o.count}</span>}
          </li>
        );
      })}
      {q && !shown.some((e, i) => i > 0 && !e.head) && <li className="picker-empty">{emptyText}</li>}
    </ul>
  );

  return (
    <div className={`picker ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        className={plate
          ? `btn2 btn2-list picker-btn picker-plate${valueless ? ' plate-bare' : ''}${iconOnly ? ' plate-icon' : ''}${highlight ? ' set' : ''}${open ? ' open' : ''}`
          : `sort-box picker-btn ${highlight ? 'has-value' : ''}${caption ? ' has-caption' : ''}`}
        data-tip={tip || (iconOnly ? `${name} ${face || current?.label}` : undefined)}
        aria-label={iconOnly ? `${name} ${face || current?.label}` : undefined}
        aria-haspopup={inSheet ? 'dialog' : 'listbox'}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => (open ? close() : openPicker())}
      >
        {plate
          ? iconOnly
            ? icon
            : <>{icon}<span className="btn2-name">{name}</span>{!valueless && ' '}{!valueless && <span className="btn2-val">{face || current?.label}</span>}{badge > 0 && <span className="tag-tool-n">{badge}</span>}<span className="btn2-caret"><IconChevronDown /></span></>
          : caption
            ? <><span className="picker-cap">{caption}</span><span className="picker-val">{current?.label}</span></>
            : face || current?.label}
      </button>

      {/* Клик мимо окошка только закрывает его — как у системного списка. Без подложки
          тот же клик проходил дальше и открывал игру, на которую пришёлся */}
      {open && !inSheet && <div className="picker-backdrop" onClick={() => close()} />}

      {open && inSheet && createPortal(<MenuSheet title={sheet.title} closeLabel={sheet.close} className="picker-sheet" focus=".picker-list" onClose={() => setOpen(false)}>{rows}</MenuSheet>, document.body)}

      {mounted && !inSheet && (
        <PickerPop
          boxRef={popRef} close={close} className={`picker-pop ${alignRight ? 'right' : ''}${leaving ? ' leaving' : ''}`}
          search={searchable && (
            <input
              className="picker-search"
              type="text"
              autoFocus
              role="combobox"
              aria-expanded="true"
              aria-controls={`${id}-list`}
              aria-activedescendant={optionId(active)}
              placeholder={searchPlaceholder}
              value={query}
              // Набрали — под стрелкой первое совпадение, а не «Все…» сверху: иначе
              // Enter после набора сбрасывал выбор вместо того, чтобы выбрать найденное
              onChange={(e) => { setQuery(e.target.value); setActive(e.target.value.trim() ? 1 : 0); }}
              onKeyDown={onKeyDown}
            />
          )}
        >{rows}</PickerPop>
      )}
    </div>
  );
};

export default Picker;
