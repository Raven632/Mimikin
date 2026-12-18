import { IconChevronDown } from './icons';

// Шапка раздела в списках тегов; логика разделов (откуда, как строится список, что запоминается) — в ../tagGroups.js

// Внутренность шапки: имя, число тегов, сколько выбрано (золотом) и стрелка. Отдельно — для списка Picker, где шапка сама строка <li>
export const TagGroupFace = ({ head, name }) => (
  <>
    <span className="tgrp-name">{name}</span>
    <span className="tgrp-n">{head.n.toLocaleString()}</span>
    {head.chosen > 0 && <span className="tgrp-sel">{head.chosen}</span>}
    <span className={`tgrp-caret${head.open ? ' open' : ''}`} aria-hidden="true"><IconChevronDown /></span>
  </>
);

export const TagGroupHead = ({ head, name, onToggle }) => (
  <button type="button" className={`tgrp-head${head.open ? ' open' : ''}`} aria-expanded={head.open} onClick={(e) => onToggle(head.cat, e.currentTarget)}>
    <TagGroupFace head={head} name={name} />
  </button>
);
