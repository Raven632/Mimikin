import { useEffect, useMemo, useState } from 'react';

// Сортировка по алфавиту: столбец букв у правого края. Диакритику снимаем: «Ё» стоит в сортировке рядом с «Е», «É» — рядом с «E»,
// и своя буква разбила бы группу. Цифры, знаки, японское и китайское — вместе, под «…»
// Буквы со штрихом не раскладываются, а в сортировке стоят за своей основой: их группа — там же, иначе «…» вела бы в середину алфавита
const STROKED = { Ø: 'O', Ł: 'L', Æ: 'A', Œ: 'O', Đ: 'D' };
const groupOf = (name) => {
  const first = [...String(name).trim().normalize('NFD')][0]?.toUpperCase() || '';
  if (STROKED[first]) return STROKED[first];
  return /^[A-ZА-Я]$/.test(first) ? first : '…';
};

const LibraryLetters = ({ games, onJump, t }) => {
  const letters = useMemo(() => {
    const seen = new Map();
    games.forEach((game, index) => {
      const group = groupOf(game.displayTitle || game.title || game.id);
      if (!seen.has(group)) seen.set(group, index);
    });
    return [...seen];
  }, [games]);
  // Колонка стоит ниже шапки с картинкой, а не на ней: мелкие буквы терялись на светлом кадре. Шапка ушла вверх — колонка занимает
  // обычное место под липкой полосой. Положение пишем сюда, а не в CSS: от прокрутки зависит только оно
  const [place, setPlace] = useState(null);
  useEffect(() => {
    const check = () => {
      const mast = document.querySelector('.lib-mast');
      const root = document.documentElement;
      const stuck = parseFloat(getComputedStyle(root).getPropertyValue('--sticky-total')) || 0;
      const bar = parseFloat(getComputedStyle(root).getPropertyValue('--select-bar')) || 0;
      const mastEnd = mast ? mast.getBoundingClientRect().bottom + 8 : 0;
      const top = Math.max(stuck + 8, mastEnd);
      const room = (from) => Math.max(120, Math.round(window.innerHeight - from - 16 - bar));
      const next = { top: Math.round(top), max: room(top), low: room(Math.max(stuck + 8, mastEnd + window.scrollY)) };
      setPlace((was) => (was && Object.keys(next).every((k) => was[k] === next[k]) ? was : next));
    };
    check();
    window.addEventListener('scroll', check, { passive: true });
    window.addEventListener('resize', check);
    return () => { window.removeEventListener('scroll', check); window.removeEventListener('resize', check); };
  }, []);
  // В низком окне буквы ниже, чтобы алфавит был виден весь: столбец обрывался на середине, а что он листается, не видно. Высоту считаем по
  // месту в начале страницы, под шапкой: дальше места больше, и буквы росли бы под рукой
  return (
    <nav className="lib-letters" aria-label={t.lib_letters} style={place ? { top: place.top, maxHeight: place.max, '--letter-h': `${Math.min(22, Math.max(15, Math.floor(place.low / letters.length)))}px` } : undefined}>
      {letters.map(([letter, index]) => (
        <button key={letter} type="button" aria-label={letter === '…' ? t.lib_letter_other : t.lib_letter(letter)} onClick={() => onJump(index)}>{letter}</button>
      ))}
    </nav>
  );
};

export default LibraryLetters;
