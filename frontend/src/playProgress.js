// «Где остановился» — для «Продолжить» на главной и окна игры.
// Место — название карты из последнего сейва (сервер читает его из файлов игры). У японских и китайских игр — на языке
// интерфейса, если его знают перевод игр или наборы слов (progress.place), иначе английская догадка (mapEn).
// Уровень 1 ничего не говорит — его не показываем
export const placeOf = (game, lang) => (lang && game.progress?.place?.[lang]) || game.progress?.mapEn || game.progress?.map || '';
export const levelOf = (game) => (game.progress?.level > 1 ? game.progress.level : null);
