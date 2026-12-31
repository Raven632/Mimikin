// Что выбрано в Библиотеке: порядок, статус, жанр, язык и подборка. Выбранное руками — своё: переживает новую вкладку и перезапуск
// (localStorage). «Все» на Главной, подборка и тег из окна игры — разовый заход: показывает нужное, своего не затирает, а кончился —
// своё на месте. Раньше после одного «Все» у полки Библиотека так и открывалась с горсткой игр вместо всех
// now — что на экране; own — своё на время захода (null — захода нет, now и есть своё); n — номер захода: место в списке у каждого своё;
// aim — заход с фильтром (тег, подборка, «Не начато»), а не только с порядком
const KEYS = { sort: 'rpg_sort', status: 'rpg_status', tag: 'rpg_tag', lang: 'rpg_langf', list: 'rpg_list' };
export const NO_FILTERS = { status: 'all', tag: 'all', lang: 'all', list: '' };
// Чипы статуса и порядки, которые есть сейчас (Toolbar.jsx, LibraryList.jsx). Сохранённое прежней версией и не из списка — «Все» и «Новые»:
// иначе после обновления Библиотека открылась бы пустой, под фильтром, у которого больше нет чипа
const STATUSES = ['all', 'playing', 'new', 'done', 'dropped', 'wish', 'shelf'];
const SORTS = ['newest', 'oldest', 'recent', 'playtime', 'playtime_asc', 'rating_desc', 'rating_asc', 'name', 'name_desc', 'size_desc', 'size_asc',
  'version_desc', 'version_asc', 'status', 'status_rev'];

export function loadPick() {
  // Раз прочитанное из старого sessionStorage подхватываем
  const kept = (key) => { try { return localStorage.getItem(key) ?? sessionStorage.getItem(key); } catch { return null; } };
  const now = { sort: 'newest', ...NO_FILTERS };
  for (const [field, key] of Object.entries(KEYS)) now[field] = kept(key) || now[field];
  if (!STATUSES.includes(now.status)) now.status = 'all';
  if (!SORTS.includes(now.sort)) now.sort = 'newest';
  return { now, own: null, n: 0 };
}

export function savePick(mine) {
  // Приватное окно и запрет хранилища бросают исключение — выбор тогда просто не запоминается
  try { for (const [field, key] of Object.entries(KEYS)) localStorage.setItem(key, mine[field]); } catch { /* не запомнится — не страшно */ }
}

const filtered = (x) => Object.keys(NO_FILTERS).some((key) => x[key] !== undefined && x[key] !== NO_FILTERS[key]);

// Выбрал сам. Посреди захода — тоже своё, но только это поле: остальное на экране от захода. Снял тег или подборку, ради которых зашёл, —
// заход кончился: иначе Библиотека показывала бы всё, а после Главной — снова свой статус
export const choose = (s, patch) => {
  const next = { ...s, now: { ...s.now, ...patch }, own: s.own && { ...s.own, ...patch } };
  return s.aim && filtered(s.now) && !filtered(next.now) ? leave(next) : next;
};

// Разовый заход: прежние фильтры сняты, порядок — свой, если заход не просит другого. Второй подряд своего не теряет
export function visit(s, patch) {
  const own = s.own || s.now;
  return { now: { sort: own.sort, ...NO_FILTERS, ...patch }, own, n: s.n + 1, aim: filtered(patch) };
}

export const leave = (s) => (s.own ? { ...s, now: s.own, own: null } : s);

// Того, что было выбрано, больше нет (подборку переименовали или удалили) — ни на экране, ни в своём
export function swapPick(s, field, from, to) {
  const swap = (x) => (x?.[field] === from ? { ...x, [field]: to } : x);
  return { ...s, now: swap(s.now), own: swap(s.own) };
}
