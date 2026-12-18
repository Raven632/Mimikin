const tagmap = require('../data/tagmap.json');
const { normalizeTags } = require('./tags.js');
const own = require('../data/catalogtags.json');

// Теги из разных источников: одна тема — одно имя. Источники называют её по-разному («Isekai», «異世界転生», «исэкай»).
// Своё имя — как в словаре библиотеки (utils/tags.js, data/tagmap.json), для остального — data/catalogtags.json
// (русские и японские написания, которых в словаре игр нет). В базе лежит оригинал, имя считаем при выдаче, поэтому словарь
// можно править без миграций
const MAX_LEN = 60;
const DROP = new Set(own.drop);
const FORMAT = new Set(own.format);
// «Простой» вид — как в «Не показывать» (utils/hiddenTags.js): маленькие буквы, пробелы вместо подчёркиваний
const plain = (t) => String(t ?? '').toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

// Один тег источника → имена словаря (обычно одно; пусто — служебная метка)
function namesOf(raw) {
    if (typeof raw !== 'string') return [];
    const key = plain(raw);
    if (!key || key.length > MAX_LEN || DROP.has(key) || own.dropPrefix.some((p) => key.startsWith(p))) return [];
    const en = key;
    const mine = own.map[key] ?? own.map[plain(en)];
    // Слияние синонимов («цундере» → tsundere) должно сработать и тогда, когда имя пришло из словаря игр (normalizeTags выше), а не из самого тега
    return normalizeTags([].concat(mine ?? en)).map(plain).map((n) => (mine === undefined && typeof own.map[n] === 'string' ? plain(own.map[n]) : n)).filter((n) => n && !DROP.has(n));
}

// Теги строки каталога → отсортированный список без повторов
function catalogTags(tags) {
    const out = new Set();
    for (const raw of Array.isArray(tags) ? tags : []) for (const n of namesOf(raw)) out.add(n);
    return [...out].sort();
}

// Другие написания темы (имя словаря → строчные написания источников и переводов), для подсказок: набрали «исэкай» — нашли isekai.
// Собираем один раз из словарей: ключи tagmap и свои
let ALIASES = null;
function aliasesOf(name) {
    if (!ALIASES) {
        ALIASES = new Map();
        const add = (raw) => { for (const n of namesOf(raw)) { const a = plain(raw); if (a !== n) (ALIASES.get(n) || ALIASES.set(n, new Set()).get(n)).add(a); } };
        for (const raw of [...Object.keys(tagmap.canonical), ...Object.keys(own.map)]) add(raw);
    }
    return ALIASES.get(name) || [];
}

// Русское имя темы — самое короткое из русских написаний словаря; нет — пусто
const CYR = /[а-яё]/;
const cyrillicOf = (name) => [...aliasesOf(name)].filter((a) => CYR.test(a)).sort((a, b) => a.length - b.length || (a < b ? -1 : 1))[0] || '';

module.exports = { namesOf, catalogTags, plain, aliasesOf, cyrillicOf, isFormat: (name) => FORMAT.has(name) };
