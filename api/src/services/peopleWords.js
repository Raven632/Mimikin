const dbService = require('../db/database.js');
const sceneCast = require('./sceneCast.js');
const termsLib = require('../utils/terms.js');
const { uiWords } = require('../utils/uiWords.js');
const ROLES = require('../data/roleWords.json');

// «Кто есть кто»: безымянные роли («Male Student», «村人B», «Guard A», «Горожанин») и перевод описания героя из игры — без нейросети,
// путём «слов игры» (utils/uiWords.js: «Слова игры» → готовые переводы строк → наборы слов). Словарь ролей (data/roleWords.json) — только
// то, что реально встречается у игр; японские слова, что уже есть в наборах (村人, 衛兵, 兵士), своего перевода в нём не имеют: ru и de
// им даёт набор, иначе два словаря разошлись бы («Селянин» и «Горожанин»)

const LANGS = ['en', 'ru', 'de'];
const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u;
const low = (s) => String(s ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase().replace(/ё/g, 'е');
// Роль целиком (любой из четырёх языков) → запись словаря
const byName = new Map();
const heads = new Set();
for (const e of ROLES) {
    for (const k of [...e.ja, ...e.en, e.ru, e.de, e.en_out]) if (k && !byName.has(low(k))) byName.set(low(k), e);
    for (const k of [...e.en, e.ru, e.de]) if (k) { const t = low(k).split(' ').pop(); if (t.length >= 3 && !CJK.test(t)) heads.add(t); }
}

// Решает последнее слово: «Priest Orlen» — имя с должностью, «Grumpy Old Man» — роль
// Часть имени после norm: «Guard A» → «Guard», «村人B» → «村人»
const coreOf = (src) => sceneCast.norm(src) || String(src ?? '').trim();

// Безымянная роль: имя целиком в словаре или в наборах слов (класс, должность); или несколько слов, и последнее — роль («Grumpy
// Receptionist», «Grumpy Old Man», «Hilltop Male Student»); буква или номер на конце («Guard A», «村人B») не мешают. Имя и роль («Priest
// Orlen», «Guard Bram») — имя. Герой Actors.json и главный — человек всегда: решает вызывающий (isRole знает только строку)
function isRole(src) {
    const core = coreOf(src);
    if (!core) return false;
    if (byName.has(low(core))) return true;
    const t = termsLib.entryOf(core);
    if (t && ['class', 'word'].includes(t.term.kind)) return true;
    if (CJK.test(core)) return false;
    const words = core.split(/\s+/);
    if (words.length < 2 || words.length > 4) return false;
    const last = low(words[words.length - 1]);
    return heads.has(last);
}

// Пол роли по словарю: Male Student → 'm', Maid → 'f'; приставки Male/Female и «Old Man» — тоже. '' — не известно
function roleGender(src) {
    const core = coreOf(src);
    const e = byName.get(low(core));
    if (e?.gender) return e.gender;
    const words = low(core).split(' ');
    const w = words[0];
    if (words.length > 1) {
        if (['male', 'мужчина'].includes(w)) return 'm';
        if (['female'].includes(w)) return 'f';
        const last = byName.get(words[words.length - 1]);
        if (last?.gender) return last.gender;
    }
    return '';
}

// Перевод слова из словаря ролей на язык; нет в записи — из набора слов по английскому названию («Guard» → «Стражник»)
const termsByEn = new Map();
for (const pack of termsLib.loadPacks()) for (const term of pack.terms) if (['class', 'word'].includes(term.kind) && term.en) termsByEn.set(low(term.en), term);
function wordOf(e, lang) {
    if (lang === 'en') return e.en_out || '';
    return e[lang] || termsByEn.get(low(e.en[0]))?.[lang] || '';
}

// srcs → Map(src → { name, from }): словарь ролей (точное имя без буквы на конце, буква остаётся: «Guard A» → «Стражник A»); японские и
// китайские — «слова игры» (как есть, словарь ролей идёт им последним); латиница не на английском — только «слова игры» этой игры
// и готовый перевод от двух слов («Guard» в готовых переводах — боевая команда «Защита», одно слово не берём). Не нашлось — в Map нет
async function rolesFor(id, lang, srcs, { db = () => dbService.get() } = {}) {
    const out = new Map();
    const cjk = [];
    for (const src of srcs) {
        if (!isRole(src)) continue;
        const core = coreOf(src);
        const tail = String(src).startsWith(core) ? String(src).slice(core.length).trim() : '';
        if (CJK.test(core)) { cjk.push(src); continue; }
        if (lang === 'en') continue;
        const e = byName.get(low(core));
        const word = e && wordOf(e, lang);
        if (word) { out.set(src, { name: tail ? `${word} ${tail}` : word, from: 'roles' }); continue; }
        if (core.split(/\s+/).length < 2) continue;
        const row = await db().get("SELECT text FROM translations WHERE src = ? AND lang = ? AND origin != 'failed' AND text != ''", [core, lang]).catch(() => null);
        if (row?.text && row.text !== core && !CJK.test(row.text) && [...row.text].length <= 40) out.set(src, { name: tail ? `${row.text} ${tail}` : row.text, from: 'tr' });
    }
    if (cjk.length) {
        const known = {};
        for (const e of ROLES) for (const ja of e.ja) known[ja] = Object.fromEntries(LANGS.map((l) => [l, wordOf(e, l)]).filter(([, v]) => v));
        const got = await uiWords(id, cjk.map((s) => coreOf(s)), { known, db }).catch(() => new Map());
        for (const src of cjk) {
            const core = coreOf(src);
            const tr = got.get(core)?.[lang];
            const tail = String(src).startsWith(core) ? String(src).slice(core.length).trim() : '';
            if (tr && !CJK.test(tr)) out.set(src, { name: tail ? `${tr} ${tail}` : tr, from: 'roles' });
        }
    }
    return out;
}

// Описание героя из игры (прозвище и профиль Actors.json) на языке. Ищем сырые строки файла: их ищет перевод игры и готовые переводы;
// обработанный текст (коды подставлены, перенос сжат, обрезано) почти никогда не совпадает. → { nickname, profile, from: 'tr' | '' } —
// переведённые строки или null, коды окна в них остаются (подставляет вызывающий)
async function profileTr(id, lang, raw, { lookup = null, db = () => dbService.get() } = {}) {
    const keys = [raw.nickname, raw.profile].filter(Boolean);
    if (!keys.length) return null;
    const got = new Map();
    if (lookup) for (const [a, b] of (await lookup(keys).catch(() => new Map())) || []) if (b) got.set(a, b);
    for (const k of keys) {
        if (got.has(k)) continue;
        const row = await db().get("SELECT text FROM translations WHERE src = ? AND lang = ? AND origin != 'failed' AND text != ''", [k, lang]).catch(() => null);
        if (row?.text && row.text !== k) got.set(k, row.text);
    }
    if (!got.size) return null;
    return { nickname: got.get(raw.nickname) || '', profile: got.get(raw.profile) || '' };
}

module.exports = { isRole, roleGender, rolesFor, profileTr, coreOf };
