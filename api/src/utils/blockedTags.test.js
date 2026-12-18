// Таблица слов blockedTags.js: выражения, собранные из неё (WORDS, GALLERY_TAG, TITLE_WORD, JA, GALLERY_QUERY), ловят ровно то, что
// обещают отметки слов. Сверяем с простой проверкой на строках (без выражений), написанной здесь по описанию отметок в blockedTags.js,
// на большом наборе строк. Слова в тест не выписаны: они берутся из самой таблицы. Любое расхождение на любой строке — провал:
// встроенная защита не должна ни ослабнуть, ни стать строже по случайности
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

delete process.env.BLOCKED_TAGS;
const bans = require('./blockedTags.js');
const { setSavedSecret } = require('./secrets.js');

// ---- Отпечатки встроенных тегов (как в 7.1)
const OLD_HASHES = [
    '869cc28dd25de48206a5ab275b14aef421691897269bd82483c1671ba5644d29',
    'c164a49dc160b0fba7ca0e569bfff1b5932160aaa8855fbb887c1e4a8a814c8d',
    '8edb4fc92b919c7e21992b0ebe0e6acc6bdb5b8394a52f689b86d5d00c3d7b5f',
    '0b67579a10e1bdf91d85e65414dc38fcab9b973a97ab661a169a0813338ce7bd',
    'c55fd8a7f68dd354b6fa95d27909c4be931f56bdb28dc094cbfa1392f61ee0e1',
];

// ---- Отметки слов, как их описывает blockedTags.js: без отметки латиница — 'word' везде, кириллица — только запросы ('part'),
// иероглифы и кана — только названия ('part'); gal — как tag, если не сказано иначе
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const scriptOf = (w) => (CJK.test(w) ? 'cjk' : /\p{Script=Cyrillic}/u.test(w) ? 'cyr' : 'latin');
const DEFAULTS = { latin: { tag: 'word', title: 'word', query: 'word' }, cyr: { tag: 0, title: 0, query: 'part' }, cjk: { tag: 0, title: 'part', query: 0 } };
const markOf = (w, o = {}, place) => {
    const d = DEFAULTS[scriptOf(w)];
    const tag = o.tag ?? d.tag;
    return place === 'gal' ? (o.gal ?? tag) : place === 'tag' ? tag : (o[place] ?? d[place]);
};
const TABLE = bans.WORD_TABLE.map(([w, o]) => ({ w, o: o || {}, script: scriptOf(w) }));
const words = (place) => TABLE.map((x) => ({ w: x.w, how: markOf(x.w, x.o, place), script: x.script })).filter((x) => x.how);

// ---- Простая проверка: где в строке стоит слово и что вокруг него
const places = (s, w) => { const out = []; for (let i = s.indexOf(w); i >= 0; i = s.indexOf(w, i + 1)) out.push(i); return out; };
const ASCII_WORD = /[A-Za-z0-9_]/;
const LETTER = /\p{L}/u;
// Теги (WORDS, GALLERY_TAG): строка как есть, граница — «_» и «-» (у 'start' — только «_»)
const tagHit = (s, { w, how }) => {
    if (how === 'exact') return s === w;
    if (how === 'part') return s.includes(w);
    if (how === 'lead') return s.startsWith(w) && (s.length === w.length || s[w.length] === '_');
    return places(s, w).some((i) => {
        const l = i ? s[i - 1] : '';
        const r = s[i + w.length] ?? '';
        if (how === 'start') return l === '' || l === '_';
        return (l === '' || l === '_' || l === '-') && (r === '' || r === '_' || r === '-');
    });
};
const refTag = (place) => { const list = words(place); return (s) => list.some((x) => tagHit(s, x)); };
// Названия: строчными; 'part' — подстрокой, остальное — по словам (слово — буквы и цифры), 'start' — слово и латинский хвост
const titleList = words('title');
const refTitleOne = (text) => {
    const s = String(text || '').toLowerCase();
    if (titleList.some((x) => x.how === 'part' && s.includes(x.w))) return true;
    return s.split(/[^\p{L}\p{N}]+/u).some((t) => titleList.some((x) => x.how !== 'part'
        && (x.how === 'start' ? t.startsWith(x.w) && [...t.slice(x.w.length)].every((c) => ASCII_WORD.test(c)) : t === x.w)));
};
const refTitle = (...texts) => texts.some(refTitleOne);
// Запросы — без учёта регистра: 'part' — подстрокой; латиница — граница слова ASCII; кириллица — граница по буквам
const queryList = words('query');
const refQuery = (text) => {
    const s = String(text).toLowerCase();
    return queryList.some((x) => {
        if (x.how === 'part') return s.includes(x.w);
        return places(s, x.w).some((i) => {
            const l = i ? s[i - 1] : '';
            const r = s[i + x.w.length] ?? '';
            if (x.script === 'latin') return !(l && ASCII_WORD.test(l)) && (x.how === 'start' || !(r && ASCII_WORD.test(r)));
            return !(l && LETTER.test(l)) && (x.how === 'start' || !(r && LETTER.test(r)));
        });
    });
};
// Обращённое к людям: имя тега без пространства имён, строчными; для правила по словам пробелы и дефисы — «_»
const nameOf = (tag) => String(tag || '').toLowerCase().trim().replace(/^[a-z]+:/, '');
const refBuiltinTag = (tag) => { const n = nameOf(tag); return !!n && OLD_HASHES.includes(crypto.createHash('sha256').update(n).digest('hex')); };
const refWords = refTag('tag');
const refBuiltinWord = (tag) => { const n = nameOf(tag).replace(/[\s-]+/g, '_'); return !!n && (refWords(n) || refBuiltinTag(n)); };
const refTagsClear = (tags) => Array.isArray(tags) && tags.length > 0 && !tags.some((t) => refBuiltinWord(typeof t === 'string' ? t : t?.tag));

// ---- Набор строк: словари проекта, слова таблицы со всех сторон, обычные названия и запросы, случайные строки
const walk = (v, out) => {
    if (typeof v === 'string') { if (v.length <= 160) out.add(v); return; }
    if (Array.isArray(v)) { for (const x of v) walk(x, out); return; }
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { walk(k, out); walk(x, out); }
};
const dictionary = () => {
    const out = new Set();
    const dir = path.join(__dirname, '..', 'data');
    const files = [path.join(__dirname, '..', 'services', 'galleryTagWords.json')];
    const scan = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) scan(p); else if (e.name.endsWith('.json')) files.push(p); } };
    scan(dir);
    for (const f of files) { try { walk(JSON.parse(fs.readFileSync(f, 'utf8')), out); } catch {} }
    return [...out];
};
// Слова таблицы, их куски (без последней буквы, первые три) и склейки двух слов
const SEEDS = [...new Set(TABLE.flatMap(({ w }) => [w, w.slice(0, -1), [...w].slice(0, 3).join(''), w.replace(/_/g, '-'), w + 's', w + 'hood', w + 'ish']))];
const FIX = ['', 'x', 'xx', 'big_', 'a-', 'the ', 'female:', 'male:', 'tag:', 'xyz:', ' ', '_', '-', '1', 'S', 'ы', 'の'];
const CASES = [(s) => s, (s) => s.toUpperCase(), (s) => s.replace(/^./u, (c) => c.toUpperCase()), (s) => s.replace(/_/g, ' '), (s) => s.replace(/_/g, '-'), (s) => s.replace(/[_ ]/g, '')];
const TITLES = ['Starfall Inn', 'Sky Knight', 'Moon Studio', 'Marlow and the Lantern', 'Golden Road', 'Clockwork Vale 2', 'Kind Words', 'Kindle',
    'Infantry Wars', 'Minor Details', 'Elementary, My Dear', 'Kindred Spirits', '星の灯台', '雪の村', 'Сказки леса', 'Kleiner Garten',
    ...TABLE.slice(0, 40).flatMap(({ w }) => [`${w} of Light`, `The ${w.toUpperCase()} Days`, `Night ${w}ish`, `${w}の夏`])];
const QUERIES = ['sunset', 'kindness', 'kinda', 'wide hips', 'sole female', 'two cats', 'у моря', 'вечер',
    ...TABLE.slice(0, 40).flatMap(({ w }) => [`a ${w}`, `${w} and cat`, `${w}s`, `two ${w}`, `${w.toUpperCase()}`])];

const prng = (seed) => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const randoms = (n) => {
    const r = prng(12345);
    // Алфавит — буквы самих слов таблицы, разделители и немного чужих букв
    const pool = [...new Set([...'abcdefghijklmnopqrstuvwxyz_-   0123456789äéㇵあ:', ...TABLE.map((x) => x.w).join('')])];
    const out = [];
    for (let i = 0; i < n; i++) {
        let s = '';
        const len = 1 + Math.floor(r() * 14);
        for (let k = 0; k < len; k++) s += pool[Math.floor(r() * pool.length)];
        // Часть строк — слово таблицы или его кусок, склеенный со случайным
        if (r() < 0.4) s = (r() < 0.5 ? s : '') + SEEDS[Math.floor(r() * SEEDS.length)] + (r() < 0.5 ? s : '');
        out.push(s);
    }
    return out;
};
const corpus = () => {
    const out = new Set(dictionary());
    for (const t of TITLES) out.add(t);
    for (const q of QUERIES) out.add(q);
    for (const w of SEEDS) for (const a of FIX) for (const b of FIX) for (const c of CASES) out.add(a + c(w) + b);
    // Пространства имён: «ns: слово» и стопка «a:b:слово» — срезается одно «ns:»
    for (const w of SEEDS) for (const ns of ['female:', 'female: ', 'female:\t', 'female:\n', 'female:male:', 'female:male:other:', 'a: b:', ' x: ']) out.add(ns + w).add(ns + w.toUpperCase());
    for (const s of randoms(60000)) out.add(s);
    return [...out];
};

const same = (name, a, b, items) => {
    let yes = 0;
    for (const s of items) {
        const x = a(s);
        const y = b(s);
        if (x !== y) assert.fail(`${name}: «${s}» по отметкам ${x}, проверка даёт ${y}`);
        if (x) yes++;
    }
    assert.ok(yes > 20 && yes < items.length, `${name}: набор должен содержать и пойманное, и пропущенное (${yes} из ${items.length})`);
};

// Слово таблицы с нужными свойствами (тестам нужны примеры, а выписывать слова сюда незачем)
const pick = (fn, what) => {
    const x = TABLE.find(fn);
    assert.ok(x, `в таблице нет слова: ${what}`);
    return x.w;
};
const LATIN = pick((x) => x.script === 'latin' && markOf(x.w, x.o, 'tag') === 'word' && markOf(x.w, x.o, 'title') && markOf(x.w, x.o, 'query'), 'латиница, действует везде');
const JA_WORD = pick((x) => x.script === 'cjk' && markOf(x.w, x.o, 'title') === 'part', 'японское для названий');
const RU_WORD = pick((x) => x.script === 'cyr' && markOf(x.w, x.o, 'query') === 'part' && !markOf(x.w, x.o, 'tag') && !markOf(x.w, x.o, 'title'), 'русское только для поиска');

test('таблица слов: выражения ловят ровно то, что обещают отметки слов, на всём наборе строк', () => {
    const items = corpus();
    assert.ok(items.length > 20000, 'набор большой');
    same('WORDS', refTag('tag'), (s) => bans.WORDS.test(s), items);
    same('GALLERY_TAG', refTag('gal'), (s) => bans.GALLERY_TAG.test(s), items);
    same('GALLERY_QUERY', refQuery, (s) => bans.GALLERY_QUERY.test(s), items);
    // Обращённое к людям: теги — с их нормализацией, названия — по словам
    same('blockedTag', refBuiltinTag, bans.builtinTag, items);
    same('blockedWord', refBuiltinWord, bans.builtinWord, items);
    same('blockedTitle', (s) => refTitle(s), (s) => bans.builtinTitle(s), items);
    same('blockedTitle(несколько)', (s) => refTitle(s, 'x'), (s) => bans.builtinTitle(s, 'x'), items);
    same('tagsClear', (s) => !refTagsClear([s, 'sole_female']), (s) => !bans.builtinTagsClear([s, 'sole_female']), items);
    assert.strictEqual(bans.builtinTagsClear([]), refTagsClear([]));
    assert.strictEqual(bans.builtinTagsClear(null), refTagsClear(null));
    assert.strictEqual(bans.builtinTagsClear([{ tag: LATIN }, 'x']), false);
    assert.strictEqual(bans.builtinTagsClear([{ tag: 'sole_female' }]), true);
    // Пустой список владельца: общие проверки (для показа) дают то же, что и встроенные
    same('blockedTag без списка', refBuiltinTag, bans.blockedTag, items);
    same('blockedWord без списка', refBuiltinWord, bans.blockedWord, items);
    same('blockedTitle без списка', refTitle, bans.blockedTitle, items);
});

test('таблица слов: хэши те же, слова записаны по одному разу, исключения отметок на месте', () => {
    assert.deepStrictEqual([...bans.BLOCKED].sort(), [...OLD_HASHES].sort());
    const list = bans.WORD_TABLE.map(([w]) => w);
    assert.strictEqual(new Set(list).size, list.length, 'слово записано дважды');
    assert.ok(list.every((w) => w === w.toLowerCase() && w === w.trim()), 'слова строчными');
    // Все три письма есть: латиница, кириллица, японские
    for (const script of ['latin', 'cyr', 'cjk']) assert.ok(TABLE.filter((x) => x.script === script).length >= 5, script);
    // Тег, но не название ('lead', title 0) — в названии обычное слово; тег только целиком ('exact') — не в названиях и не в запросах
    const lead = pick((x) => markOf(x.w, x.o, 'tag') === 'lead' && !markOf(x.w, x.o, 'title'), 'тег-начало, не название');
    assert.ok(bans.WORDS.test(lead) && bans.WORDS.test(`${lead}_x`) && !bans.WORDS.test(`x_${lead}`) && !bans.builtinTitle(`${lead} Steps`));
    const exact = pick((x) => markOf(x.w, x.o, 'tag') === 'exact' && !markOf(x.w, x.o, 'title') && !markOf(x.w, x.o, 'query'), 'тег целиком');
    assert.ok(bans.WORDS.test(exact) && !bans.WORDS.test(`${exact}_sister`) && !bans.TITLE_WORD.test(exact) && !bans.GALLERY_QUERY.test(exact));
    // Слово только для новых мест (gal 0): в тегах разметчика картинок его нет
    const noGal = pick((x) => markOf(x.w, x.o, 'tag') && !markOf(x.w, x.o, 'gal'), 'не для тегов разметчика');
    assert.ok(bans.WORDS.test(noGal) && !bans.GALLERY_TAG.test(noGal));
    // Русские основы — только для запросов, в теги и названия они не попадают
    assert.ok(bans.GALLERY_QUERY.test(`минор ${RU_WORD}`) && !bans.WORDS.test(RU_WORD) && !bans.TITLE_WORD.test(RU_WORD));
});

test('встроенные проверки не знают списка владельца, общие — знают', (t) => {
    t.after(() => setSavedSecret('blocked', ''));
    setSavedSecret('blocked', 'zzban\n猫耳');
    assert.ok(bans.blockedTag('zzban') && bans.blockedWord('male:zzban') && !bans.tagsClear(['zzban']) && bans.blockedTitle('a zzban b') && bans.blockedTitle('猫耳の夏'));
    assert.ok(!bans.builtinTag('zzban') && !bans.builtinWord('zzban') && bans.builtinTagsClear(['zzban', 'sole_female']) && !bans.builtinTitle('a zzban b', '猫耳の夏'));
    // Встроенное при этом на месте
    assert.ok(bans.builtinWord(LATIN) && !bans.builtinTagsClear(['x', LATIN]) && bans.builtinTitle(JA_WORD));
});

test('запись из «Настроек»: хотя бы два знака слова', () => {
    for (const bad of ['!!', 'a', 'a b', '. .']) assert.ok(!bans.ownerValid(bad), bad);
    for (const ok of ['18', 'maid', 'cat ears', 'a bc', '猫', 'female:foo-bar']) assert.ok(bans.ownerValid(ok), ok);
});

test('запись из японских слов с пробелом: и тег с «_», и текст с пробелом', (t) => {
    t.after(() => setSavedSecret('blocked', ''));
    setSavedSecret('blocked', '猫耳 犬耳');
    assert.ok(bans.blockedTag('猫耳_犬耳') && bans.blockedTag('猫耳 犬耳'));
    assert.ok(bans.blockedTitle('猫耳 犬耳の夏') && bans.blockedTitle('猫耳_犬耳') && bans.blockedTitle('猫耳犬耳'), 'пробел, «_» и слитно');
    assert.ok(!bans.blockedTitle('猫耳の犬耳'));
});

// «Всегда запрещено» в Настройках (builtinList): список выведен из той же таблицы, что и проверки, и не может с ними разойтись.
// Каждое слово сверяем с настоящей проверкой каждого места: заявленное — ловится, не заявленное — нет
test('builtinList: каждое слово ловится проверкой места, где оно заявлено, и не ловится там, где не заявлено', () => {
  const list = bans.builtinList();
  const words = list.groups.flatMap((g) => g.words);
  assert.strictEqual(words.length, bans.WORD_TABLE.length, 'все слова таблицы — ни больше, ни меньше');
  assert.strictEqual(new Set(words.map((x) => x.w)).size, words.length);
  const bad = [];
  for (const { w, where } of words) {
    assert.ok(where.length > 0, `${w}: хоть где-то действует`);
    const tag = bans.builtinWord(w) || bans.GALLERY_TAG.test(w);
    const title = bans.builtinTitle(w);
    const query = bans.GALLERY_QUERY.test(w);
    for (const [place, caught] of [['tag', tag], ['title', title], ['query', query]]) {
      if (where.includes(place) !== caught) bad.push(`${w}: ${place} ${caught ? 'ловится, а не заявлено' : 'заявлено, а не ловится'}`);
    }
  }
  assert.deepStrictEqual(bad, []);
  // Письмо и место: японские — названия, русские — поиск, «только запросы» и «только тег целиком» — отдельные группы
  const of = (id) => list.groups.find((g) => g.id === id)?.words.map((x) => x.w) || [];
  assert.ok(of('ja').includes(JA_WORD) && of('ru').includes(RU_WORD) && of('latin').includes(LATIN));
  assert.ok(of('ja').every((w) => scriptOf(w) === 'cjk') && of('ru').every((w) => scriptOf(w) === 'cyr'), 'японские и русские — своими группами');
  assert.ok(of('search').length && of('tag').length, 'группы «только запросы» и «только тег» не пустые');
  assert.deepStrictEqual(list.groups.find((g) => g.id === 'ja').words.every((x) => x.where.join() === 'title'), true);
  assert.ok(list.groups.find((g) => g.id === 'search').words.every((x) => x.where.join() === 'query'));
  assert.ok(list.groups.find((g) => g.id === 'tag').words.every((x) => x.where.join() === 'tag'));
});

test('builtinList: жанров магазинов нет (пустой список для «Настроек»); скрытых столько, сколько отпечатков, самих отпечатков нет', () => {
  const list = bans.builtinList();
  assert.deepStrictEqual(list.genres, []);
  assert.strictEqual(list.hidden, bans.BLOCKED.size);
  assert.ok(Number.isInteger(list.hidden) && list.hidden > 0);
  const text = JSON.stringify(list);
  for (const hash of bans.BLOCKED) assert.ok(!text.includes(hash), 'отпечаток не уходит наружу');
  assert.ok(!/[0-9a-f]{64}/.test(text), 'длинных отпечатков нет вовсе');
});

test('builtinCaught: своя запись, которую встроенное уже ловит, помечается «уже всегда»', (t) => {
  t.after(() => setSavedSecret('blocked', ''));
  const cap = LATIN.replace(/^./, (c) => c.toUpperCase());
  for (const x of [LATIN, `${cap} girl`, `female:${LATIN}`, JA_WORD]) assert.strictEqual(bans.builtinCaught(x), true, x);
  // Русское слово ловит только поиск по картинкам, а запись владельца — теги и названия: «уже всегда» тут не скажем
  for (const x of ['maid', 'sunset', '猫耳', RU_WORD, '', '  ']) assert.strictEqual(bans.builtinCaught(x), false, x);
  // Запись владельца не делает чужую «встроенной»: проверка берёт только встроенное
  setSavedSecret('blocked', 'maid');
  assert.strictEqual(bans.builtinCaught('maid'), false);
});

test('blockedWord помнит ответ по тегу: повторные проверки не считают sha256; смена списка владельца сбрасывает память', (t) => {
  t.after(() => setSavedSecret('blocked', ''));
  const tags = Array.from({ length: 30 }, (_, i) => `tagmemo_${i}`);
  const real = crypto.createHash;
  let calls = 0;
  t.mock.method(crypto, 'createHash', (...a) => { calls++; return real.apply(crypto, a); });
  for (let i = 0; i < 1000; i++) assert.strictEqual(bans.tagsClear(tags), true);
  // Без памяти было бы 1000 x 30 вызовов
  assert.ok(calls <= 60, `sha256 зовётся ${calls} раз`);
  // Ответы те же, что без памяти, и после смены списка владельца
  assert.strictEqual(bans.blockedWord('maid'), false);
  setSavedSecret('blocked', 'maid');
  assert.strictEqual(bans.blockedWord('maid'), true);
  assert.strictEqual(bans.blockedWord(LATIN), true);
  setSavedSecret('blocked', '');
  assert.strictEqual(bans.blockedWord('maid'), false);
  assert.strictEqual(bans.blockedWord(LATIN), true);
  assert.strictEqual(bans.blockedWord(undefined), false);
});
