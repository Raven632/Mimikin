// Поиск в библиотеке. Клавиатура iPhone ставит ’ вместо ', а названия длинные: «tessa’s» и «lantern house tessa» должны найти
// «Tessa's Quiet Lantern House». Прежнее сравнение «строка внутри строки» остаётся первым, слова в любом порядке — вторым

// Любые «умные» апострофы и обратный штрих — обычный '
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
export const plain = memo((s) => s.normalize('NFKC').toLowerCase().replace(/[’‘ʼ´`′]/g, "'"));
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
