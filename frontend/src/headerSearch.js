// Поле поиска в шапке (Header.jsx, .header-search): общие мелочи для шапки, SearchBox и страниц.
// Без React context, по образцу openUploadRef: страница лишь просит «открыть строку» и получает поле

// Ниже 1100 поля в шапке нет: его открывает лупа, и оно стоит строкой под рядом разделов. Дробная граница — ширина при масштабе бывает и такой
export const NARROW = '(max-width: 1099.98px)';
export const isNarrow = () => window.matchMedia(NARROW).matches;

// Header регистрирует сюда свою функцию «открыть строку и поставить фокус» (вернуть поле или null, если страница поля не дала)
let opener = null;
export const setHeaderSearchOpener = (fn) => { opener = fn; };
export const openHeaderSearch = () => (opener ? opener() : null);
