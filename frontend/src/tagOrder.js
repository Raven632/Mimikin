// Теги одной игры — по алфавиту, цифры первыми (владелец, 11.12.2026: «в карточках на рандоме»). Порядок сайта ничего не значит:
// одни сайты отдают теги по алфавиту, другие — как попало. Сравниваем то, что на экране (английское имя), без регистра; числа — как числа: «2dcg» раньше «10 heroines». Знаки (#, +, _) Collator ставит ещё раньше цифр,
// буквы других алфавитов — после латиницы
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const textOf = (tag) => (typeof tag === 'string' ? tag : tag?.name || '');

// Копия списка по алфавиту. Теги — строки или { name }; nameOf — имя на экране. first(tag) — группа впереди
// (любимые: золото с сердцем, видны до «Ещё»), внутри неё тоже алфавит
export function sortTags(list, { nameOf = textOf, first = null } = {}) {
  const byName = (a, b) => collator.compare(nameOf(a) || '', nameOf(b) || '');
  return [...(list || [])].sort(first ? (a, b) => Number(!!first(b)) - Number(!!first(a)) || byName(a, b) : byName);
}
