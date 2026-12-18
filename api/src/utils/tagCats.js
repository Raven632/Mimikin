const { namesOf, plain } = require('./catalogTags.js');
const data = require('../data/tagcats.json');

// Группы тегов для длинных списков («Сцены», «Персонажи», «Внешность»…): человеку проще открыть одну группу, чем листать пятьсот тегов.
// Порядок групп — как в интерфейсе (ru/en/de t.tag_cats). Какому имени какая группа — data/tagcats.json, правится руками
const CATS = data.cats;
const OTHER = 'other';
const MAP = new Map();
for (const [cat, list] of Object.entries(data.tags)) for (const n of list) MAP.set(n, cat);

// Тега в файле нет — группа по слову в названии, иначе «Прочее»
const WORDS = [
    [/\bears?\b|ушаст|уши\b|ушки\b/, 'body'],
    [/heroine|girl|woman|mother|sister|brother|boy\b|protagonist/, 'character'],
    [/uniform|swimsuit|socks|stockings|clothes|dress/, 'clothes'],
    [/hair|skin/, 'body'],
    [/game|sim\b|simulation|visual novel|novel|\brpg\b|\bcg\b|ending/, 'game'],
    [/school|office|outdoor|train\b|beach/, 'place'],
];

// Группа одного тега (имя словаря). Неизвестный — «other», пустой ответ не бывает
function categoryOf(tag) {
    const key = plain(tag);
    return MAP.get(key) || WORDS.find(([re]) => re.test(key))?.[1] || OTHER;
}

// Группа жанра по названию: имя словаря, иначе «Прочее»
function genreCategory(en) {
    const tag = namesOf(en)[0];
    return tag ? categoryOf(tag) : OTHER;
}

// Все имена, которым группа задана поимённо
const known = () => [...MAP.keys()];

module.exports = { CATS, categoryOf, genreCategory, known };
