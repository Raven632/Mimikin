// Поиск в библиотеке. Клавиатура iPhone ставит ’ вместо ', а названия длинные: «tessa’s» и «lantern house tessa» должны найти
// «Tessa's Quiet Lantern House». Прежнее сравнение «строка внутри строки» остаётся первым, слова в любом порядке — вторым

// Любые «умные» апострофы и обратный штрих — обычный ', «ё» — «е»: её почти не набирают
// Каждое нажатие в поле прогоняет через поиск названия, теги и заметки всех игр, а строки между нажатиями те же: помним готовое
// (потолок — чтобы память не росла от разных запросов к чужим строкам)
const MEMO_MAX = 60000;
const memo = (fn) => {
  const m = new Map();
  return (s) => {
    const key = String(s ?? '');
    if (key.length > 400) return fn(key); // длинные заметки не копим
    let v = m.get(key);
    if (v === undefined) {
      if (m.size >= MEMO_MAX) m.clear();
      v = fn(key);
      m.set(key, v);
    }
    return v;
  };
};
export const plain = memo((s) => s.normalize('NFKC').toLowerCase().replace(/[’‘ʼ´`′]/g, "'").replace(/ё/g, 'е'));
// Для слов: без апострофов, остальные знаки — пробелы («Tessa's» → «tessas», «Be-Long (v2)» → «be long v2»)
const loose = memo((s) => plain(s).replace(/'/g, '').replace(/[^\p{L}\p{N}]+/gu, ' '));

// Запрос готовим один раз на весь список
export function prepare(query) {
  const raw = plain(query);
  const words = loose(query).split(' ').filter(Boolean);
  return { raw, words };
}

// Строка подходит: запрос целиком внутри неё или каждое слово запроса — где-то в ней
export function hit(text, q) {
  if (!text || !q.raw) return false;
  if (plain(text).includes(q.raw)) return true;
  const hay = loose(text);
  return q.words.length > 0 && q.words.every((w) => hay.includes(w));
}

const namesOf = (g) => [g.displayTitle, g.originalTitle, g.title, g.id].filter(Boolean);

// Игры по набранному: название — показанное и исходное (японское, версия и имя папки тоже находят игру) —, теги, студия (помнят
// часто её, а не название) и своя заметка. hidden — скрытые «Не показывать» (Map по id, null — таких нет): они находятся только
// названием целиком
export function findGames(games, q, hidden = null) {
  const whole = q.raw.trim();
  return games.filter((g) => (hidden?.has(g.id)
    ? namesOf(g).some((s) => plain(s).trim() === whole)
    : [...namesOf(g), ...(g.tags || []), g.developer, g.notes].some((s) => hit(s, q))));
}

// Насколько игра та самая: 0 — набрано название целиком, 1 — название начинается с набранного, 2 — набранное есть в названии, 3 — нашлась по
// тегу, студии или заметке. Целиком — отдельно: иначе Enter после «Lantern Keeper» открывал вторую часть, добавленную позже
export function nameRank(game, q) {
  const names = namesOf(game), typed = q.raw.trim();
  if (names.some((s) => plain(s).trim() === typed)) return 0;
  if (names.some((s) => plain(s).startsWith(typed))) return 1;
  return names.some((s) => hit(s, q)) ? 2 : 3;
}

// Забытая раскладка: те же клавиши, другие буквы («дфтеукт» — это lantern). Обе стороны разом: каждая буква — в свою пару
const LATIN = "`qwertyuiop[]asdfghjkl;'zxcvbnm,.";
const RUSSIAN = 'ёйцукенгшщзхъфывапролджэячсмитьбю';
const OTHER = new Map([...LATIN].flatMap((c, i) => [[c, RUSSIAN[i]], [RUSSIAN[i], c]]));
export const otherLayout = (s) => [...String(s).toLowerCase()].map((c) => OTHER.get(c) || c).join('');

// Слова отличаются не больше чем на одну ошибку: лишняя, пропущенная или другая буква, две соседние переставлены
function oneOff(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i);
  if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
  return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}
// С началом слова — тоже: набирают не до конца, а окончания разные («мояк» — «маяка»). Последняя буква при этом должна быть на месте,
// иначе «лист» находил бы «лисицу». Слова до трёх букв и числа — только как есть: с ошибкой они похожи на что угодно
const startsAlike = (word, w) => [w.length - 1, w.length, w.length + 1].some((n) => {
  const head = word.slice(0, n);
  return n < word.length && (head.at(-1) === w.at(-1) || head.at(-2) === w.at(-1)) && oneOff(w, head);
});
const alike = (word, w) => word.includes(w) || (/^\p{L}{4,}$/u.test(w) && (oneOff(w, word) || startsAlike(word, w)));
const alikeName = (g, q) => q.words.length > 0 && namesOf(g).some((s) => { const words = loose(s).split(' '); return q.words.every((w) => words.some((x) => alike(x, w))); });

// Не нашлось ничего, а набрано от четырёх букв: та же строка в другой раскладке, а если и её нет — названия с одной ошибкой на слово.
// → { list, query }, query — чем нашли. Короче — не угадываем: похожим оказалось бы всё
export function nearGames(games, typed) {
  const query = prepare(typed);
  const other = prepare(otherLayout(typed));
  const [mine, theirs] = [typed, other.raw].map((s) => (s.match(/\p{L}/gu) || []).length);
  if (Math.max(mine, theirs) < 4) return { list: [], query };
  // Букв стало меньше — это не забытая раскладка: «жаба» на латинских клавишах — «;f,f», и по одиноким «f» нашлась бы вся библиотека
  const swapped = theirs >= mine;
  const list = swapped ? findGames(games, other) : [];
  if (list.length) return { list, query: other };
  return { list: games.filter((g) => alikeName(g, query) || (swapped && alikeName(g, other))), query };
}
