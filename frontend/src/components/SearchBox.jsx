import { useRef } from 'react';
import { IconClose, IconSearch } from './icons';
import { isNarrow } from '../headerSearch';

// Поле поиска — в библиотеке и в «Найти»: значок слева, крестик «очистить» справа, когда есть
// что очищать (на телефоне раньше стирали по букве). Escape в поле тоже очищает — и только его:
// окно вокруг не закрывается (preventDefault — знак стопке слоёв, layers.js). inputProps — роли списка подсказок (FindSearch.jsx)
// В шапке (.header-search): Escape на пустом поле снимает фокус, а ниже 1100 ✕ стирает текст и тоже снимает его — строка поиска закрывается
// сама (Header.jsx, focusout). Escape и ✕ в других местах как были
// onEnter(shift) — Enter в поле (библиотека: открыть первую найденную игру, с Shift — запустить); onDown — стрелка вниз (к первой
// карточке). Без них поле ведёт себя как раньше. После Enter на телефоне клавиатуру убираем: за ней не видно результата
const SearchBox = ({ value, onChange, placeholder, clearLabel, maxLength, inputRef, keyHint, inputProps, onEnter, onDown }) => {
  const ownRef = useRef(null);
  const ref = inputRef || ownRef;
  const inHeader = () => !!ref.current?.closest('.header-search');
  return (
    <div className={`search-box${value ? ' has-value' : ''}`}>
      <span className="search-icon" aria-hidden="true"><IconSearch /></span>
      <input
        ref={ref}
        type="text"
        placeholder={placeholder}
        aria-label={placeholder}
        aria-keyshortcuts={keyHint}
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        {...inputProps}
        value={value}
        maxLength={maxLength}
        onChange={(e) => onChange(e.target.value)}
        enterKeyHint={onEnter ? 'search' : undefined}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter' && onEnter && value.trim()) {
            e.preventDefault();
            onEnter(e.shiftKey);
            if (window.matchMedia?.('(pointer: coarse)').matches) ref.current?.blur();
            return;
          }
          if (e.key === 'ArrowDown' && onDown && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && onDown()) e.preventDefault();
          // Escape в окошке ввода (IME) отменяет набор, а не очищает поле
          if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
            if (value) { e.preventDefault(); onChange(''); } else if (inHeader()) { e.preventDefault(); ref.current?.blur(); }
          }
        }}
      />
      {value && (
        <button
          type="button"
          className="search-clear"
          aria-label={clearLabel}
          data-tip={clearLabel}
          onClick={() => { onChange(''); if (inHeader() && isNarrow()) ref.current?.blur(); else ref.current?.focus(); }}
        ><IconClose /></button>
      )}
    </div>
  );
};

export default SearchBox;
