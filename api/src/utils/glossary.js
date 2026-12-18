// Стандартные слова RPG Maker MV/MZ: команды меню, характеристики, настройки, типы снаряжения и стихии —
// во всех играх японские одинаковые, и переводиться должны одинаково, а не как решит служба в этот раз
// («攻撃力» то «Сила атаки», то «Атака»). Сами слова лежат в наборах (data/terms/*.json), правила поиска —
// в utils/terms.js; здесь осталась прежняя обёртка, чтобы остальной код и тесты не менялись.
// Такие строки в службу не уходят (лимит не тратится); свой перевод, загруженный файлом, главнее
const { norm, defaultPacks, lineTerm, enTerm, entryOf, isMenuTerm } = require('./terms.js');

// Слова меню: японское → [en, ru, de] (то, что показывает «Словарь терминов» в настройках)
const TERMS = {};
const menu = defaultPacks().flatMap((pack) => pack.terms.filter((t) => t.menu));
for (const t of menu) TERMS[Array.isArray(t.ja) ? t.ja[0] : t.ja] = [t.en || '', t.ru || '', t.de || ''];
const MENU_PACKS = [{ id: 'menu', title: {}, unchecked: [], terms: menu }];

// Перевод стандартного слова меню или undefined. Только слова меню: остальное (сообщения боя, состояния, слова
// других наборов) отдаёт terms.lineTerm — прежние вызовы termOf не должны вдруг начать переводить больше.
// overrides — словарь терминов из переведённых игр библиотеки (services/termlib.js: Map(norm(японский) → перевод))
function termOf(src, lang, overrides) {
    return lineTerm(src, lang, { overrides, packs: MENU_PACKS });
}

// То же по английскому слову меню («Guard», «To Title») — для английского выпуска (terms.enTerm)
function enTermOf(src, lang, overrides) {
    return enTerm(src, lang, { overrides, packs: MENU_PACKS });
}

// Запись слова меню (по японскому) или undefined: подпись на картинке «攻撃» — это «Attack» набора
function menuEntryOf(src) {
    return entryOf(src, MENU_PACKS)?.term;
}

module.exports = { termOf, enTermOf, menuEntryOf, norm, TERMS, isMenuTerm };
