const { test } = require('node:test');
const assert = require('node:assert/strict');
const { namesOf, cyrillicOf } = require('./catalogTags.js');
const { CATS, categoryOf, genreCategory, known } = require('./tagCats.js');
const data = require('../data/tagcats.json');

// Группы тегов (utils/tagCats.js): у каждого тега каталога — одна из восьми групп, неизвестный — «other»

test('группы: восемь, в порядке интерфейса; в файле нет чужих групп и повторов имён', () => {
    assert.deepEqual(CATS, ['scene', 'character', 'body', 'clothes', 'place', 'story', 'game', 'other']);
    const seen = new Map();
    for (const [cat, list] of Object.entries(data.tags)) {
        assert.ok(CATS.includes(cat), `группа ${cat}`);
        for (const n of list) { assert.equal(seen.get(n), undefined, `«${n}» в двух группах`); seen.set(n, cat); }
    }
});

test('примеры: персонаж, внешность, одежда, место, сюжет, игра; неизвестное — «Прочее»', () => {
    const want = { maid: 'character', 'female protagonist': 'character', 'cat ears': 'body', 'long hair': 'body', kimono: 'clothes', uniform: 'clothes',
        school: 'place', train: 'place', romance: 'story', isekai: 'story', sandbox: 'game', 'visual novel': 'game', zzz_unknown: 'other' };
    for (const [tag, cat] of Object.entries(want)) assert.equal(categoryOf(tag), cat, tag);
    assert.equal(categoryOf('Cat_Ears'), 'body', 'регистр и подчёркивание не мешают');
    assert.equal(categoryOf(''), 'other');
    assert.equal(categoryOf(undefined), 'other');
});

test('тега нет в файле групп — группа по слову в названии, иначе «Прочее»', () => {
    const want = { 'blue hair': 'body', 'dark skin': 'body', 'fox ears': 'body', 'brave heroine': 'character', 'old woman': 'character', 'school swimsuit': 'clothes',
        'white socks': 'clothes', 'idle game': 'game', 'good ending': 'game', 'beach': 'place', 'outdoor': 'place', 'quiet evening': 'other' };
    for (const [tag, cat] of Object.entries(want)) assert.equal(categoryOf(tag), cat, tag);
    // Русское слово тоже: «ушастые» — внешность
    assert.equal(categoryOf('ушастые'), 'body');
    assert.equal(data.tags.other.filter((t) => t !== 'other').length, 0, 'в «Прочее» по имени ничего не лежит');
});

test('жанр магазина получает группу по имени словаря; незнакомый — «Прочее»', () => {
    assert.equal(genreCategory('Fantasy'), 'game');
    assert.equal(genreCategory('Romance'), 'story');
    assert.equal(genreCategory('Twins'), 'character');
    assert.equal(genreCategory('zzz unknown genre'), 'other');
});

test('имя темы в интерфейсе не повторяется: у двух разных тегов не бывает одного русского и одного немецкого имени', () => {
    const LABELS = require('../data/catalogtags.json').labels;
    const names = Object.values(data.tags).flat();
    for (const [lang, name] of [['ru', (t) => LABELS.ru[t] || cyrillicOf(t)], ['de', (t) => LABELS.de[t]]]) {
        const seen = new Map();
        for (const t of names) {
            const label = String(name(t) || '').toLowerCase();
            if (!label) continue;
            assert.equal(seen.get(label), undefined, `${lang}: «${label}» у «${seen.get(label)}» и «${t}»`);
            seen.set(label, t);
        }
    }
});

test('русское и японское написание той же темы склеивается с английским, а не живёт вторым тегом', () => {
    const same = { 'эльфы': 'elf', 'близнецы': 'twins', 'зомби': 'zombie', 'цундере': 'tsundere', 'ロマンス': 'romance', '異世界転生': 'isekai', '執事': 'butler',
        'elf / fairy': 'elf', 'time stopping': 'time stop', 'nekomimi (cat ears)': 'cat ears' };
    for (const [raw, tag] of Object.entries(same)) assert.deepEqual(namesOf(raw), [tag], raw);
    // Одно написание — две темы
    assert.deepEqual(namesOf('bikini').sort(), ['bikini', 'swimwear']);
});

test('known: все имена из файла групп, для /api/catalog/tag-cats', () => {
    assert.ok(known().includes('school') && known().includes('romance'));
    assert.equal(known().length, Object.values(data.tags).flat().length);
});
