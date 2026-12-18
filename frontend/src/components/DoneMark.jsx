// Отметка «готово» вместо значка кнопки (useDone.js). Нарисована по клеткам 8×8, как знак мимика: обычная галочка рядом
// с пиксельными значками выглядела чужой. Размер берёт у значка, который заменяет (правило кнопки для svg), поэтому
// кнопка не меняет ширину.
// <DoneMark done={done}><IconPlay /></DoneMark> — значок или отметка; у кнопки без значка: <DoneMark done={done} word>Найти</DoneMark> —
// слово на секунду прячется (место остаётся за ним), отметка встаёт по центру.
// Для читалок экрана ничего не меняется: подпись кнопки прежняя, об итоге говорит строка состояния рядом
const Check = () => (
  <svg className="done-mark" viewBox="0 0 8 8" aria-hidden="true" data-done-mark="">
    <path d="M6 1h1v2H6zM5 2h1v2H5zM4 3h1v2H4zM1 3h1v1H1zM2 4h1v2H2zM3 4h1v2H3z" />
  </svg>
);

const DoneMark = ({ done, word = false, children = null }) => {
  if (word) return done ? <span className="done-swap"><span className="done-word">{children}</span><Check /></span> : children;
  return done ? <Check /> : children;
};

export default DoneMark;
