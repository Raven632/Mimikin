import { useEffect, useRef } from 'react';
import { useLayer } from '../layers';
import { usePlacement } from '../placement';
import { useClosing } from '../useClosing';
import { useSheetSwipe } from '../sheet';
import SheetHandle from './SheetHandle';
import { useHelp } from '../useHelp';
import { HelpMark } from './Help';
import Reveal from './Reveal';
import { IconClose, IconSliders } from './icons';

// «Фильтры» «Всех игр»: движок, язык, статус, «Обновлены», «Скрыть мои». Один набор — на компьютере выпадающим окошком под кнопкой (значения
// применяются сразу), на телефоне шторкой снизу: выбранное копится и применяется кнопкой «Показать N», закрыли иначе — прежнее остаётся
// groups — [{ key, label, options: [{ value, label }] }], value — { engine, lang, status, updated, mine }
// Тот же набор — у «Прямо с сайта» (SiteFeed.jsx): ключи и значения там свои (days, price, lang…), поэтому значения сравниваем как строки, а отдаём как были

// Группа выбора: пустое значение («Любой…») — первое; нажатие по выбранному чипу возвращает его
export const Group = ({ group, value, onChange }) => (
  <fieldset className="find-fgroup">
    <legend>{group.label}</legend>
    <div className="find-fchips">
      {group.options.map((o) => (
        <button key={o.value} type="button" className={`chip${String(value[group.key] ?? '') === String(o.value) ? ' active' : ''}`} aria-pressed={String(value[group.key] ?? '') === String(o.value)}
          onClick={() => onChange({ ...value, [group.key]: o.value })}>{o.label}</button>
      ))}
    </div>
  </fieldset>
);

// note — заголовок листа («Фильтры сцен»: чьи это фильтры), more — пояснение за «?» под ним; mineOff — «Скрыть мои» не показывать (библиотека пуста)
const Body = ({ t, groups, value, onChange, note = '', more = '', mineOff = false }) => {
  const help = useHelp();
  return (
    <>
      {note && (
        <div className="find-fnote">
          <p className="find-fnote-title">{note}{more && <HelpMark help={help} t={t} hint={more} />}</p>
          {more && <Reveal open={help.open}><p className="find-fnote-long" id={help.id}>{more}</p></Reveal>}
        </div>
      )}
      {groups.map((g) => <Group key={g.key} group={g} value={value} onChange={onChange} />)}
      {!mineOff && (
        <label className="catalog-check find-fmine">
          <span>{t.cat_hide_owned}</span>
          <input type="checkbox" role="switch" checked={!!value.mine} onChange={(e) => onChange({ ...value, mine: e.target.checked ? '1' : '' })} />
        </label>
      )}
    </>
  );
};

// Кнопка «Фильтры» (ступень 2) — одна у «Нашего каталога» и «Прямо с сайта». Число — только выбранное человеком; золото — когда оно есть
export const FiltersButton = ({ t, btnRef, open, count, expanded, onClick }) => (
  <button ref={btnRef} type="button" className={`btn2 find-filters-btn${open ? ' open' : ''}${count ? ' set' : ''}`} onClick={onClick} aria-haspopup="dialog" aria-expanded={expanded}>
    <IconSliders />
    <span className="filters-label">{t.filters}</span>
    {count > 0 && <span className="filters-count">{count}</span>}
  </button>
);

// Компьютер: окошко под кнопкой; закрывает Escape и нажатие мимо
// children — свои строки вместо набора groups (Библиотека, LibFilters.jsx); className — свой вид окошка; label — название окошка, если это не «Фильтры»
export const FiltersPop = ({ t, groups, value, onChange, onClose: leave, anchor, children = null, className = '', label = '', ...rest }) => {
  const ref = useRef(null);
  // Закрывается коротким уходом (motion.css), а не за кадр
  const [closing, onClose] = useClosing(leave, 'pop');
  usePlacement(ref);
  useLayer(ref, onClose, { history: false, trap: false, focus: false, modal: false });
  useEffect(() => {
    const down = (e) => { if (!ref.current?.contains(e.target) && !anchor.current?.contains(e.target)) onClose(); };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [anchor, onClose]);
  return (
    <div ref={ref} className={`find-fpop${className ? ` ${className}` : ''}${closing ? ' closing' : ''}`} role="dialog" aria-label={label || t.filters} tabIndex={-1}>
      {children || <Body t={t} groups={groups} value={value} onChange={onChange} {...rest} />}
    </div>
  );
};

// Телефон: шторка поверх выдачи. count — сколько игр даст выбранное (null — ещё считается); «назад» закрывает шторку без применения
// children — свои строки вместо набора groups (Библиотека: LibFilters.jsx, Сцены: чипы); over — шторка выше окна Галереи (слой 2500)
// steady — шторка всегда одной высоты: со списком, что сжимается от поиска (жанры Библиотеки), её верхний край иначе прыгал бы под пальцем
// applyLabel — своя надпись кнопки («Показать 10 374 сцены»), когда счёт не в играх; без неё — «Показать N»
export const FiltersSheet = ({ t, groups, value, onChange, count, onApply, onClose: leave, onReset, children = null, over = false, steady = false, applyLabel = '', ...rest }) => {
  const ref = useRef(null);
  // Лист уходит вниз, а не пропадает; «Показать N» применяет выбор, когда лист ушёл. Тянуть за ручку и шапку — sheet.js
  const [closing, , closeWith] = useClosing((how) => (how === 'apply' ? onApply() : leave()), 'sheet');
  const onClose = () => closeWith('close');
  useSheetSwipe(ref, onClose);
  // Слой стопки (layers.js): «назад» и Escape закрывают шторку, Tab ходит внутри, фокус — на саму шторку (клавиатура на телефоне не выскочит)
  useLayer(ref, onClose, { focus: 'self' });
  const none = count === 0;
  return (
    <>
      <div className={`find-fscrim${over ? ' over' : ''}${closing ? ' closing' : ''}`} aria-hidden="true" onClick={onClose} />
      <div ref={ref} className={`find-fsheet${over ? ' over' : ''}${steady ? ' steady' : ''}${closing ? ' closing' : ''}`} role="dialog" aria-modal="true" aria-label={t.filters} tabIndex={-1}>
        <SheetHandle />
        <div className="find-fsheet-head" data-sheet-grip>
          <h3>{t.filters}</h3>
          <button type="button" className="find-fsheet-x" onClick={onClose} aria-label={t.close}><IconClose /></button>
        </div>
        <div className="find-fsheet-body">
          {children || <Body t={t} groups={groups} value={value} onChange={onChange} {...rest} />}
        </div>
        <div className="find-fsheet-foot">
          <button type="button" className="tag-reset" onClick={onReset}>{t.gallery_tags_reset}</button>
          <button type="button" className="gallery-play tag-apply find-fshow" disabled={none} onClick={() => closeWith('apply')}>{none ? t.all_sheet_zero : applyLabel || t.all_sheet_show(count)}</button>
        </div>
      </div>
    </>
  );
};
