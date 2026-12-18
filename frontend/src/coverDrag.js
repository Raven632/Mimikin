// Обложку карточки можно потащить на мимика в шапке: он глотает её, и игра запускается (Header, GameCard).
// Тащит один человек за раз: что тащат, помнит этот модуль. Тип данных — свой: чужая картинка или файл мимика не заводят
export const COVER_DRAG = 'application/x-mimikin-game';
export const coverDrag = { game: null, from: null };
