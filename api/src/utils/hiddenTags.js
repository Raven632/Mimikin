const map = require('../data/tagmap.json');
const WORDS = require('../services/galleryTagWords.json');
const { builtinTag } = require('./blockedTags.js');

// «Не показывать»: один список тегов человека на всё — игры библиотеки, карточки «Найти», картинки и сцены. Здесь только
// сравнение, без базы: запись списка разворачивается во все имена, под которыми тему знают словари, и дальше любой тег
// (канонический, сырой с сайта, тег разметчика картинок) сверяется одним поиском в таблице. Кто чей список читает и где
// он лежит — services/hidden.js.
//
// Имя в таблице — «простое»: маленькими буквами, пробелы вместо подчёркиваний. Так «mind_control» разметчика и
// «mind control» словаря игр — одно и то же.
const plain = (t) => String(t ?? '').toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

// hide — убрать совсем, blur — оставить размытым, с кнопкой «Показать»
const MODES = ['hide', 'blur'];
const MAX = 200;
const NAME_MAX = 100;

// Соседние теги: человек пишет «horror» и имеет в виду и страшное, и психологический хоррор — как «без хоррора» в поиске
// «Своими словами» (librarySearch.js берёт эту же таблицу). Сосед действует в одну сторону: скрыть «scary» — не значит скрыть horror.
// Последние имена в строках — как тему зовёт разметчик картинок
const NEAR_TAGS = {
    horror: ['scary', 'psychological horror', 'survival horror', 'jump scare'],
    gore: ['blood', 'severed limb', 'violence'],
    violence: ['gore', 'blood'],
    death: ['character death', 'corpse'],
    spiders: ['spider', 'insects', 'insect'],
    insects: ['bugs', 'insect', 'spider'],
    clowns: ['clown'],
    'boys love': ['bl', 'gay', 'male/male'],
    yuri: ['girls love', 'lesbian', 'female/female'],
    furry: ['furry female', 'furry male', 'anthro'],
};

// Канонический тег → как его пишут сайты («horror» → «хоррор», «ホラー»)
const RAW = new Map();
for (const [raw, canon] of Object.entries(map.canonical)) {
    for (const c of [].concat(canon)) {
        if (!RAW.has(c)) RAW.set(c, []);
        RAW.get(c).push(raw);
    }
}

// Русские и японские написания из словаря каталога (data/catalogtags.json): «zombie» прячет и карточку с тегом «зомби»
for (const [raw, canon] of Object.entries(require('../data/catalogtags.json').map)) {
    for (const c of [].concat(canon)) {
        if (typeof c !== 'string') continue;
        if (!RAW.has(c)) RAW.set(c, []);
        RAW.get(c).push(raw);
    }
}

// Запись списка → все имена темы. Порядок: сама запись, её канонический тег, соседи, сырые написания сайтов, теги
// разметчика из его словаря синонимов (galleryTagWords.json)
function expand(entry) {
    const key = plain(entry);
    const out = new Set();
    if (!key) return out;
    const canon = new Set([key, ...[].concat(map.canonical[key] || []).map(plain)]);
    for (const c of [...canon]) for (const n of NEAR_TAGS[c] || []) canon.add(n);
    for (const c of canon) {
        out.add(c);
        for (const r of RAW.get(c) || []) out.add(plain(r));
        for (const w of WORDS[c] || []) out.add(plain(w));
    }
    return out;
}

// Список человека → сверка. of — имя темы → запись, из-за которой оно скрыто (первая в списке): её и называем в подписи
// «скрыта по тегу X». Теги приходят строками и объектами { name }
function matcher(entries) {
    const of = new Map();
    for (const e of entries || []) {
        const entry = plain(e);
        for (const n of expand(e)) if (!of.has(n)) of.set(n, entry);
    }
    const tag = (t) => of.get(plain(t && typeof t === 'object' ? t.name || t.tag : t)) || '';
    const first = (tags) => {
        for (const t of Array.isArray(tags) ? tags : []) {
            const hit = tag(t);
            if (hit) return hit;
        }
        return '';
    };
    const names = [...of.keys()];
    return {
        size: of.size, of, tag, first, names,
        // Как имена зовёт разметчик картинок: с подчёркиваниями (gallery.js сверяет по своему списку тегов)
        pictures: names.map((n) => n.replace(/ /g, '_')),
        // Имя разметчика → запись
        picture: (name) => of.get(plain(name)) || '',
    };
}

// Строка tags из базы (JSON) или готовый список → запись, из-за которой игра скрыта, или ''
function gameHit(match, tags) {
    if (!match?.size) return '';
    let list = tags;
    if (typeof tags === 'string') { try { list = JSON.parse(tags || '[]'); } catch { list = []; } }
    return match.first(list);
}

// Что можно записать в список: строка в меру длины, не тема, которую библиотека и так не показывает никогда. Только встроенный запрет:
// список «Не показывать» пишется обратно в базу, и по списку владельца собственные записи человека пропали бы навсегда (и он мог бы
// выпытывать чужой список — какие записи не принимаются)
const clean = (list) => [...new Set((Array.isArray(list) ? list : []).filter((x) => typeof x === 'string' && x.length <= NAME_MAX).map(plain)
    .filter((x) => x && !builtinTag(x) && !builtinTag(x.replace(/ /g, '_'))))];

module.exports = { plain, expand, matcher, gameHit, clean, NEAR_TAGS, MODES, MAX };
