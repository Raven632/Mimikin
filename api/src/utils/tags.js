const map = require('../data/tagmap.json');
const drop = new Set(map.drop);
// Теги не по-английски (русские и японские написания) называются одним именем: если словаря игр мало, смотрим свой словарь
// (data/catalogtags.json). Подключаем сам файл, а не utils/catalogTags.js: он сам берёт normalizeTags
const own = require('../data/catalogtags.json');
const ownDrop = new Set(own.drop);
const NON_LATIN = /[^\x00-\x7f]/;
const ownName = (key) => {
    if (!NON_LATIN.test(key)) return undefined;
    const to = own.map[key];
    return to || undefined;
};

// Приводим теги источников к общему словарю
// становятся одним тегом. В базе оставляем оригинал, нормализуем на выдаче —
// поэтому словарь можно править когда угодно, без миграций и без потери данных.
function normalizeTags(tags) {
    const out = new Set();
    for (const raw of tags || []) {
        const key = String(raw).toLowerCase().trim();
        if (!key || drop.has(key) || (NON_LATIN.test(key) && ownDrop.has(key))) continue;
        const mapped = map.canonical[key] || ownName(key);
        // Один сырой тег может дать два канонических
        for (const tag of [].concat(mapped || key)) out.add(tag);
    }
    return [...out].sort();
}

// Слово человека («исэкай», набранное в «Не показывать» или отмеченное любимым) → английское имя тега, если словарь его знает ровно одним именем.
// Незнакомое слово остаётся как набрано: чужие слова не переводим
function englishTag(word) {
    const raw = String(word ?? '');
    if (!NON_LATIN.test(raw)) return raw;
    const one = normalizeTags([raw]);
    return one.length === 1 && !NON_LATIN.test(one[0]) ? one[0] : raw;
}

// На экране теги только по-английски (решение владельца 29.11.2026). Тег, которого нет в словаре и который остался не по-английски, не показываем:
// для поиска и ссылок он остаётся в данных, а здесь о нём один раз пишем в журнал, чтобы словарь пополнили. Раз за запуск и не больше 300 разных —
// выгрузка сайта с тысячами незнакомых слов не забьёт журнал
const warned = new Set();
function warnUnknown(tag, source) {
    if (warned.size >= 300 || warned.has(tag)) return;
    warned.add(tag);
    console.warn(`[Теги] Нет английского имени, на экране не показан: «${tag}» (${source || 'источник не назван'})`);
}
const shownTag = (tag, source) => {
    if (typeof tag !== 'string' || !NON_LATIN.test(tag)) return true;
    warnUnknown(tag, source);
    return false;
};
const forgetWarned = () => warned.clear();

module.exports = { normalizeTags, englishTag, shownTag, forgetWarned };
