// «Отменить» в «Запретных темах» возвращает только свою запись, а не весь список, каким он был: добавили «A», потом «B», отменили «A» —
// «B» остаётся. Работает с тем списком, что на сервере сейчас (а не со снимком на момент действия)
const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

// Отмена добавления: текущий список без добавленных записей
export const undoAdd = (current, added) => current.filter((x) => !added.some((a) => same(a, x)));

// Отмена удаления: текущий список и убранная запись в конце (если её уже вернули руками — не дублируем)
export const undoRemove = (current, word) => (current.some((x) => same(x, word)) ? current : [...current, word]);
