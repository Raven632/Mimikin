import { useRef } from 'react';
import { useClosing } from '../useClosing';
import { useLayer } from '../layers';
import { useSheetSwipe } from '../sheet';
import SheetHandle from './SheetHandle';
import { IconClose } from './icons';

// Меню ряда над играми на телефоне («Вид», «Порядок»): лист снизу, как «Фильтры» (FindFilters.jsx), но без «Показать N» — выбор действует сразу.
// Рисуют его порталом в body: ряд над играми — свой слой (z-index), и сетка ниже по странице лежала бы поверх листа.
// focus — кому клавиши (layers.js): списку «Порядка» — сразу, иначе стрелки в узком окне компьютера молчат
const MenuSheet = ({ title, closeLabel, className = '', focus = 'self', onClose: leave, children }) => {
  const ref = useRef(null);
  const [closing, close] = useClosing(leave, 'sheet');
  // children — функция: выбор внутри закрывает лист тем же уходом, а не обрывает его
  useSheetSwipe(ref, close);
  useLayer(ref, close, { focus });
  return (
    <>
      <div className={`find-fscrim${closing ? ' closing' : ''}`} aria-hidden="true" onClick={close} />
      <div ref={ref} className={`find-fsheet ${className}${closing ? ' closing' : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <SheetHandle />
        <div className="find-fsheet-head" data-sheet-grip>
          <h3>{title}</h3>
          <button type="button" className="find-fsheet-x" onClick={close} aria-label={closeLabel}><IconClose /></button>
        </div>
        <div className="find-fsheet-body">{children(close)}</div>
      </div>
    </>
  );
};

export default MenuSheet;
