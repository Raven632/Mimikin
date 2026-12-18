// Слова игры: наборы стандартных слов (api/src/data/terms/*.json), поиск слов в тексте и правила, по которым
// слово собирается в строку без службы перевода. Чистые функции без базы и сети — их зовут и перевод игры
// (services/translate.js), и словарь слов, и проверка перевода, и тесты со своими наборами.
//
// Набор — файл { id, title, unchecked, terms: [{ ja, kind, match, en, ru, de, alt, menu, check, pattern, wrong }] }:
// ja — слово или список написаний; match: 'line' — только целая (или украшенная) строка, 'word' — ещё и во
// фразах; menu — слово меню, его не защищает код плагинов (isMenuTerm); alt — что ещё верно при проверке;
// unchecked — языки набора, которые носитель ещё не проверил; check — то же для одного слова; pattern — шаблон с %1,
// который событие пишет своими словами («ポーションを手に入れた！» — тот же «%1を手に入れた！», compose); wrong — неверные
// написания службы по языкам { ru: { основа: верная основа } } (utils/polish.js).
// Нет папки или файла — нет набора, битый файл — предупреждение и дальше без него (как imageLabelSets)
const fs = require('fs');
const path = require('path');

const TERMS_DIR = path.join(__dirname, '..', 'data', 'terms');
const LANGS = ['en', 'ru', 'de'];
// Наборы, что идут первыми: на одинаковое слово побеждает более ранний набор
const FIRST = ['rpgmaker', 'jrpg'];

// Ключ: японские игры пишут то «ＨＰ», то «HP», то с пробелом — сравниваем в одном виде (NFKC, без пробелов
// по краям; «BGM 音量» и «BGM音量» — одно)
const norm = (s) => String(s).normalize('NFKC').trim().replace(/\s+/g, ' ');
const flatOf = (s) => norm(s).replace(/ /g, '');

// Одна запись набора годится, если у неё есть слово и хотя бы один перевод; остальное мы читаем осторожно
function validTerm(t) {
    if (!t || typeof t !== 'object') return false;
    const ja = Array.isArray(t.ja) ? t.ja : [t.ja];
    return ja.length > 0 && ja.every((s) => typeof s === 'string' && s) && LANGS.some((l) => typeof t[l] === 'string' && t[l]);
}

// Читает наборы из папки: [{ id, title, unchecked, terms }]. Порядок: rpgmaker, jrpg, дальше по имени файла.
// dir — папка (по умолчанию data/terms; тесты дают свою), warn — куда сообщить о битом файле
function loadPacks(dir = TERMS_DIR, warn = (...a) => console.warn(...a)) {
    let files;
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch (e) { return []; }
    const packs = [];
    for (const f of files) {
        try {
            const pack = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8').replace(/^﻿/, ''));
            if (!pack || typeof pack.id !== 'string' || !Array.isArray(pack.terms)) throw new Error('нет id или terms');
            packs.push({
                id: pack.id, title: pack.title || {}, unchecked: Array.isArray(pack.unchecked) ? pack.unchecked : [],
                terms: pack.terms.filter(validTerm),
            });
        } catch (e) { warn(`[Перевод] набор слов ${f} не читается:`, e.message); }
    }
    const rank = (p) => { const i = FIRST.indexOf(p.id); return i < 0 ? FIRST.length : i; };
    return packs.sort((a, b) => rank(a) - rank(b) || (a.id < b.id ? -1 : 1));
}

// Встроенные наборы читаем один раз; тесты и службы, которым нужны свои, передают packs сами
let builtin = null;
function defaultPacks() {
    if (!builtin) builtin = loadPacks();
    return builtin;
}

// Индекс набора для поиска по целой строке: ключ (норма и без пробелов) → { term, pack }. Считается один раз на
// список наборов
const indexes = new WeakMap();
function indexOf(packs) {
    let ix = indexes.get(packs);
    if (ix) return ix;
    ix = new Map();
    for (const pack of packs) {
        for (const term of pack.terms) {
            for (const ja of Array.isArray(term.ja) ? term.ja : [term.ja]) {
                const hit = { term, pack };
                for (const key of [norm(ja), flatOf(ja)]) if (!ix.has(key)) ix.set(key, hit);
            }
        }
    }
    indexes.set(packs, ix);
    return ix;
}

// Индекс по английскому слову набора (en) для языка lang: ключ (норма, строчными) → { term, pack }. Нужен английскому выпуску
// японской игры: слова меню там уже английские («Guard», «To Title»), и по японскому их не найти. Одно en с разным переводом на
// этом языке — ключ не берём: какое из двух верное, не знаем («Attack» у 攻撃 и 攻撃力 — одно «Атака», его берём)
const enIndexes = new WeakMap();
function enIndexOf(packs, lang) {
    let byLang = enIndexes.get(packs);
    if (!byLang) enIndexes.set(packs, (byLang = new Map()));
    let ix = byLang.get(lang);
    if (ix) return ix;
    ix = new Map();
    const split = new Set();
    for (const pack of packs) {
        for (const term of pack.terms) {
            if (typeof term.en !== 'string' || !term.en || typeof term[lang] !== 'string' || !term[lang]) continue;
            const key = norm(term.en).toLowerCase();
            const have = ix.get(key);
            if (!have) ix.set(key, { term, pack });
            else if (have.term[lang] !== term[lang]) split.add(key);
        }
    }
    for (const key of split) ix.delete(key);
    byLang.set(lang, ix);
    return ix;
}

// Перевод целой английской строки по слову набора или undefined. Правка слова для всех игр (overrides — по японскому) главнее
// набора, как у lineTerm
function enTerm(src, lang, { packs = defaultPacks(), overrides } = {}) {
    if (!LANGS.includes(lang) || lang === 'en' || typeof src !== 'string') return undefined;
    const hit = enIndexOf(packs, lang).get(norm(src).toLowerCase());
    if (!hit) return undefined;
    for (const ja of Array.isArray(hit.term.ja) ? hit.term.ja : [hit.term.ja]) {
        const own = overrides?.get(norm(ja)) ?? overrides?.get(flatOf(ja));
        if (own) return own;
    }
    return hit.term[lang];
}

// Запись набора для слова или undefined
function entryOf(src, packs = defaultPacks()) {
    if (typeof src !== 'string') return undefined;
    const ix = indexOf(packs);
    return ix.get(norm(src)) || ix.get(flatOf(src));
}

// Перевод целой строки или undefined. Порядок: слово этой игры (game) → словарь библиотеки (overrides, Map:
// norm(японский) → перевод) → набор. game и overrides — Map или любой объект с get
function lineTerm(src, lang, { packs = defaultPacks(), overrides, game } = {}) {
    if (!LANGS.includes(lang) || typeof src !== 'string') return undefined;
    const key = norm(src);
    const flat = key.replace(/ /g, '');
    return game?.get(key) ?? game?.get(flat) ?? overrides?.get(key) ?? overrides?.get(flat) ?? (entryOf(src, packs)?.term[lang] || undefined);
}

// Слово меню (команды, характеристики, настройки, типы, Lv): только его не защищает код плагина — плагин
// сравнивает с ним строку, а перевод всё равно подставляется на экране. Состояния и прочие слова защищены
function isMenuTerm(src, packs = defaultPacks()) {
    return !!entryOf(src, packs)?.term.menu;
}

// ---- Сборка строки из слова (без службы) ----------------------------------------------------------------------

// Что в строке — украшение, а не слово: коды цвета, значка и размера, скобки, двоеточие, чёрточки, плюс, процент,
// цифры, пробелы. «・» снимается только в начале. Знаки речи «！？…。» — нет: «炎！» остаётся фразой
const DECO = String.raw`(?:\\(?:C|I|FS)\[\d+\]|\\[{}]|[【】「」『』()（）\[\]:：─―+＋%％\d０-９\s])`;
const DECO_HEAD = new RegExp(`^(?:・|${DECO})*`, 'i');
const DECO_TAIL = new RegExp(`${DECO}*$`, 'i');
const ASCII_DECO = { '：': ':', '（': '(', '）': ')' };
const asciiDeco = (s) => s.replace(/[：（）]/g, (c) => ASCII_DECO[c]);
const COMPOSE_MAX = 120;

// Слово по тому, что ищет вызывающий: функция или Map (norm(японский) → перевод)
function wordFn(lookup) {
    const f = typeof lookup === 'function' ? lookup : (w) => lookup?.get?.(w);
    return (w) => f(w) || f(norm(w)) || undefined;
}

// Разбор «украшения + слово + украшения»: { head, core, tail } или null, если от слова ничего не осталось или хвост режет код
// игры пополам: у «ピップ\F[tpp06]» (код лица) хвостом вышло бы «06]», а словом — «ピップ\F[tpp»; такое слово DeepL переводил
// «Пип \F [tpp», и подпись показывала «[tpp06]» текстом без лица (Storm Wharf). Такие куски — и не слова игры (coreOf)
function splitDeco(src) {
    const head = src.match(DECO_HEAD)[0];
    const rest = src.slice(head.length);
    const tail = rest.match(DECO_TAIL)[0];
    const core = rest.slice(0, rest.length - tail.length);
    return core && !/\\[A-Za-z]+\[[^\]]*$/.test(core) ? { head, core, tail } : null;
}

// Шаблоны наборов (pattern: true) с одной подстановкой %1: [{ ja, head, tail }] — что до и после неё. Считается раз на список
const patterns = new WeakMap();
function patternsOf(packs) {
    let list = patterns.get(packs);
    if (list) return list;
    list = [];
    for (const pack of packs || []) {
        for (const term of pack.terms) {
            if (!term.pattern) continue;
            for (const ja of Array.isArray(term.ja) ? term.ja : [term.ja]) {
                const parts = norm(ja).split('%1');
                if (parts.length === 2 && !/%\d/.test(parts.join(''))) list.push({ ja, head: parts[0], tail: parts[1] });
            }
        }
    }
    patterns.set(packs, list);
    return list;
}

// Строка события по шаблону: «<слово>を手に入れた！» → перевод шаблона («Получено: %1!») с переводом слова в его украшениях
// («\C[17]ポーション\C[0]» → «\C[17]Зелье\C[0]»). Цвет вокруг всей строки («\C[17]…を入手した！\C[0]») — снаружи. Слова нет
// среди известных («ついに伝説の剣», фраза) — null: такую строку переводит служба
function patterned(src, find, decorated, packs) {
    const tries = [['', src, '']];
    const p = splitDeco(src);
    if (p && (p.head || p.tail)) tries.push([asciiDeco(p.head), p.core, asciiDeco(p.tail)]);
    for (const [head, core, tail] of tries) {
        const s = core.normalize('NFKC');
        for (const pat of patternsOf(packs)) {
            if (s.length <= pat.head.length + pat.tail.length || !s.startsWith(pat.head) || !s.endsWith(pat.tail)) continue;
            const word = decorated(s.slice(pat.head.length, s.length - pat.tail.length).trim());
            const t = word && find(pat.ja);
            if (typeof t === 'string' && t.includes('%1')) return head + t.replace('%1', word) + tail;
        }
    }
    return null;
}

// Слово на месте %1 в строке события по шаблону набора: «\C[3]シンプルひよこ\C[0]を手に入れた！» → «シンプルひよこ», или null.
// Только имя предмета: в цвете или скобках, а без них — без хираганы. «ついに伝説の剣を手に入れた！» — фраза, её переводит служба
function patternWord(src, packs = defaultPacks()) {
    if (typeof src !== 'string' || src.length > COMPOSE_MAX) return null;
    const s = src.normalize('NFKC');
    for (const pat of patternsOf(packs)) {
        if (s.length <= pat.head.length + pat.tail.length || !s.startsWith(pat.head) || !s.endsWith(pat.tail)) continue;
        const p = splitDeco(s.slice(pat.head.length, s.length - pat.tail.length).trim());
        const core = p?.core.trim() || '';
        const marked = /\\C\[\d+\]|[【「『]/i.test(p?.head || '');
        const n = [...core].length;
        if (n >= 2 && n <= 20 && !/[\s。、，！？!?…「」『』%\\]/.test(core) && (marked || !/\p{sc=Hiragana}/u.test(core))) return core;
    }
    return null;
}

// Собирает перевод строки из слова. lookup — как найти перевод слова (функция или Map); machine — перевод строки
// службой, если уже есть. Четыре случая: целая строка = слово; «украшения + слово + украшения» — те же украшения
// вокруг перевода слова; строка события по шаблону набора («ポーションを手に入れた！»); «голова: остаток» — голова из
// слова, остаток от службы (только если и там двоеточие). Иначе null — строку переводит служба, как раньше.
// packs — чьи шаблоны пробовать (по умолчанию встроенные; перевод шаблона всё равно ищет lookup)
function compose(src, lookup, machine, { packs = defaultPacks() } = {}) {
    if (typeof src !== 'string' || !src || src.length > COMPOSE_MAX) return null;
    const find = wordFn(lookup);
    const decorated = (s) => {
        const p = splitDeco(s);
        const t = p && find(p.core);
        return t ? asciiDeco(p.head) + t + asciiDeco(p.tail) : null;
    };
    const whole = decorated(src);
    if (whole !== null) return whole;
    const built = patterned(src, find, decorated, packs);
    if (built !== null) return built;
    const at = src.search(/[:：]/);
    if (at <= 0 || typeof machine !== 'string') return null;
    if (!src.slice(at + 1).trim()) return null;
    const label = decorated(src.slice(0, at));
    const cut = machine.search(/[:：]/);
    if (label === null || cut < 0) return null;
    const rest = machine.slice(cut + 1);
    return `${label}:${/^\s/.test(rest) ? '' : ' '}${rest}`;
}

// ---- Поиск слов во фразе ---------------------------------------------------------------------------------------

const KATAKANA = '\\p{sc=Katakana}\\u30FC';
const KATA_ONLY = new RegExp(`^[${KATAKANA}]+$`, 'u');
const KATA_CHAR = new RegExp(`[${KATAKANA}]`, 'u');
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Одна регулярка на список слов: самое длинное раньше (ヒールモス раньше ヒール). items — строки или объекты
// с полем src. Слова из одной буквы во фразах не ищем: одна буква — только целая строка
function makeMatcher(items) {
    const map = new Map();
    for (const item of items || []) {
        const src = typeof item === 'string' ? item : item?.src;
        if (typeof src !== 'string') continue;
        const key = src.normalize('NFKC').trim();
        if ([...key].length >= 2 && !map.has(key)) map.set(key, item);
    }
    const keys = [...map.keys()].sort((a, b) => b.length - a.length);
    return { map, re: keys.length ? new RegExp(keys.map(escapeRe).join('|'), 'gu') : null };
}

// Слова из matcher в тексте: [{ src, item, index, end }] слева направо, без пересечений. Индексы — в тексте после
// NFKC. Катакана не берётся из середины другой катаканы (虹の村 не в カタリナ, а в 虹の村ちゃん — да)
function findTerms(text, matcher) {
    const out = [];
    if (!matcher?.re || typeof text !== 'string') return out;
    const t = text.normalize('NFKC');
    const re = new RegExp(matcher.re.source, 'gu');
    for (let m = re.exec(t); m; m = re.exec(t)) {
        const end = m.index + m[0].length;
        if (KATA_ONLY.test(m[0])) {
            // Соседние символы берём по индексу: копировать весь префикс на каждое слово — квадратичная работа на больших играх
            const lo = t.charCodeAt(m.index - 1);
            const before = m.index > 0 ? t.slice(lo >= 0xDC00 && lo <= 0xDFFF && m.index > 1 ? m.index - 2 : m.index - 1, m.index) : '';
            const after = end < t.length ? String.fromCodePoint(t.codePointAt(end)) : '';
            if ((before && KATA_CHAR.test(before)) || (after && KATA_CHAR.test(after))) { re.lastIndex = m.index + 1; continue; }
        }
        out.push({ src: m[0], item: matcher.map.get(m[0]), index: m.index, end });
    }
    return out;
}

// ---- Кандидаты в слова игры ------------------------------------------------------------------------------------

// Таблицы базы и вид слова из них (описания и сообщения — не слова)
const DB_KINDS = {
    Actors: [['name', 'name'], ['nickname', 'name']], Classes: [['name', 'class']], Items: [['name', 'item']],
    Weapons: [['name', 'item']], Armors: [['name', 'item']], Skills: [['name', 'skill']], States: [['name', 'state']],
    Enemies: [['name', 'enemy']],
};
const CODES = String.raw`(?:\\(?:C|I|FS)\[\d+\]|\\[{}])`;
const TEXT_CODES = /\\[A-Za-z]+\[\d*\]|\\[{}.|!<>^$]/g;
// Подпись «Имя:» — и из двух-трёх слов через пробел, каждое следующее — с заглавной или не латиницей («Old Man:», «Suspicious Woman:»):
// в английских выпусках их тысячи, и без них подпись клеилась к речи, а говорящего и пол модель не знала (18 игр, проверка 07.11).
// Строчное слово после пробела («Well then:») — начало фразы, не подпись
const LABEL_CHAR = '[^\\\\\\s:：【】「」『』()（）。！？!?…]';
// Без флага i: строчную букву после пробела надо отличать от заглавной; коды — в любом регистре («\\c[2]»)
const CODES_ANY = String.raw`(?:\\(?:[Cc]|[Ii]|[Ff][Ss])\[\d+\]|\\[{}])`;
const LABEL_NAME = new RegExp(`^${CODES_ANY}*(${LABEL_CHAR}{1,16}(?: (?![a-z])${LABEL_CHAR}{1,16}){0,2})${CODES_ANY}*[:：]`);
// «【Имя】» — и с кодами перед скобкой («\\C[17]【River Halfling】 \\C[0]», Clockwork Moor — 844 реплики); английское имя длиннее японского
const LABEL_BRACKET = new RegExp(`^${CODES}*【([^】。！？!?…]{1,24})】`, 'i');
// Коды оформления внутри окна имени: цвет («\n<\c[27]リゼ\c>» — \c без числа сбрасывает цвет), значок, шрифт и размер
// («\n<\fn[TitleFont]\c[24]莉莉安>», «\nc<\fs[20]…>»), жирный, курсив, обводка. Имя — текст между ними. Коды со значением
// (\N[1], \V[3]) — не оформление: такое окно остаётся кодом (utils/gametext.js: NAME_LEAD, PAIR)
const BOX_CODES = String.raw`(?:\\(?:C|I|FS|FN|FB|FI|OC|OW)(?:\[[^\]\n]*\]|(?![A-Za-z[]))|\\[{}])`;
const LABEL_WINDOW = new RegExp(String.raw`^(?:\\[A-Za-z]+\[\d*\])*\\n[cr]?<${BOX_CODES}*([^>]{1,20}?)${BOX_CODES}*>`, 'i');
const EVENT_LISTS = /^Map\d+$|^CommonEvents$|^Troops$/;

// Все события игры с их списками команд: [{ id, lists: [команды] }]. id — файл и номер, чтобы считать «в скольких
// событиях» встретилось слово
function eventsOf(name, data) {
    if (/^Map\d+$/.test(name)) return (data?.events || []).map((e, i) => e && { id: `${name}#${i}`, lists: (e.pages || []).map((p) => p.list || []) }).filter(Boolean);
    if (name === 'CommonEvents') return (data || []).map((e, i) => e && { id: `${name}#${i}`, lists: [e.list || []] }).filter(Boolean);
    if (name === 'Troops') return (data || []).map((e, i) => e && { id: `${name}#${i}`, lists: (e.pages || []).map((p) => p.list || []) }).filter(Boolean);
    return [];
}

// Слово без украшений и цифр: «【好感度】3» и «\C[3]好感度\C[0]─5» → «好感度»
const coreOf = (s) => splitDeco(s.normalize('NFKC'))?.core || '';

// Что игра называет своими словами, из данных игры. parsed — [[имя файла без .json, данные]]; opts.strings и
// opts.extra — все видимые строки (для «повторяющегося ядра»); opts.packs — наборы, чьи слова `word` в тексте
// игры тоже кандидаты. Результат: [{ src, kind, n? }], вид: name place speaker item skill state enemy class series word
function candidatesOf(parsed, { strings = [], extra = [], packs = null } = {}) {
    const out = new Map();
    const add = (src, kind, n) => {
        const s = typeof src === 'string' ? src.trim() : '';
        if (s && !out.has(s)) out.set(s, n === undefined ? { src: s, kind } : { src: s, kind, n });
    };
    // 1. База: имена вместе с защищёнными кодом — их тоже надо держать одинаково
    const series = new Map();
    for (const [name, data] of parsed) {
        for (const [key, kind] of DB_KINDS[name] || []) {
            const prefixes = new Map();
            for (const row of Array.isArray(data) ? data : []) {
                const s = typeof row?.[key] === 'string' ? row[key].trim() : '';
                if (!s) continue;
                add(s, kind);
                const cut = s.search(/[:：]/);
                if (cut > 0 && cut <= 8) prefixes.set(s.slice(0, cut), (prefixes.get(s.slice(0, cut)) || 0) + 1);
            }
            for (const [p, n] of prefixes) series.set(p, (series.get(p) || 0) + n);
        }
        if (/^Map\d+$/.test(name) && typeof data?.displayName === 'string') add(data.displayName, 'place');
    }
    // 2. Говорящие: 101 (MZ), подпись «Имя:» и «【Имя】» в первой строке (повтор от двух раз — иначе это просто
    // начало фразы), окно имени \n<…> — оно явное, хватает одного
    const labels = new Map();
    const kata = new Map();
    for (const [name, data] of parsed) {
        if (!EVENT_LISTS.test(name)) continue;
        for (const ev of eventsOf(name, data)) {
            for (const list of ev.lists) {
                let first = false;
                for (const cmd of list) {
                    const p = cmd?.parameters;
                    if (cmd?.code === 101) {
                        first = true;
                        if (typeof p?.[4] === 'string') add(p[4], 'speaker');
                        continue;
                    }
                    if (cmd?.code !== 401 && cmd?.code !== 405) { first = false; continue; }
                    const line = typeof p?.[0] === 'string' ? p[0] : '';
                    if (first) {
                        first = false;
                        const w = line.match(LABEL_WINDOW);
                        if (w) add(w[1], 'speaker');
                        else {
                            const m = line.match(LABEL_NAME) || line.match(LABEL_BRACKET);
                            if (m) labels.set(m[1], (labels.get(m[1]) || 0) + 1);
                        }
                    }
                    // 3. Катакана из реплик: слово, не повтор слога и не прилагательное или глагол («…して»)
                    const plain = line.replace(TEXT_CODES, ' ').normalize('NFKC');
                    const seen = new Set();
                    for (const m of plain.matchAll(new RegExp(`[${KATAKANA}]{3,}`, 'gu'))) {
                        const w = m[0];
                        if (/^(.{2})\1$/u.test(w) || new Set(w).size < 2 || seen.has(w)) continue;
                        if (/^[なにしすっ]/.test(plain.slice(m.index + w.length))) continue;
                        seen.add(w);
                        const rec = kata.get(w) || { lines: 0, events: new Set() };
                        rec.lines++;
                        rec.events.add(ev.id);
                        kata.set(w, rec);
                    }
                }
            }
        }
    }
    for (const [label, n] of labels) if (n >= 2) add(label, 'speaker', n);
    // 2б. Предмет из строки события по шаблону набора («\C[3]シンプルひよこ\C[0]を手に入れた！»): слово игры, тогда строка собирается
    // «Получено: …!» из его перевода (compose), а не уходит службе целой фразой («Я приобрел «Simple Hiyoko»!»)
    if (packs) for (const s of new Set(strings)) { const w = patternWord(s, packs); if (w) add(w, 'item'); }
    // 4. Серии: общий префикс до двоеточия у трёх названий; корень говорящих «корень + буква/цифра» (客A, 客B)
    const roots = new Map();
    for (const c of out.values()) {
        if (c.kind !== 'speaker') continue;
        const m = c.src.match(/^(.{1,8}?)[A-ZＡ-Ｚa-z0-9０-９]$/u);
        if (m) roots.set(m[1], (roots.get(m[1]) || 0) + 1);
    }
    for (const [root, n] of roots) if (n >= 2) add(root, 'series', n);
    for (const [p, n] of series) if (n >= 3) add(p, 'series', n);
    // 5. Катакана: ≥5 строк, ≥2 событий, не больше 300 (частые раньше)
    [...kata].filter(([, r]) => r.lines >= 5 && r.events.size >= 2).sort((a, b) => b[1].lines - a[1].lines).slice(0, 300)
        .forEach(([w, r]) => add(w, 'word', r.lines));
    // 6. Повторяющееся ядро: одно слово в ≥3 разных строках, отличающихся лишь украшениями и цифрами
    const cores = new Map();
    for (const s of new Set([...strings, ...extra])) {
        if (typeof s !== 'string' || s.length > 40 || /[。！？!?…]/.test(s)) continue;
        const core = coreOf(s);
        if ([...core].length < 2 || [...core].length > 20) continue;
        (cores.get(core) || cores.set(core, new Set()).get(core)).add(s);
    }
    for (const [core, set] of cores) if (set.size >= 3) add(core, 'word', set.size);
    // 7. Слова наборов, встреченные в тексте этой игры
    if (packs) {
        const words = packs.flatMap((p) => p.terms.filter((t) => t.match === 'word').flatMap((t) => (Array.isArray(t.ja) ? t.ja : [t.ja])));
        const text = [...strings, ...extra].join('\n');
        for (const hit of findTerms(text, makeMatcher(words))) add(hit.src, 'word');
    }
    return [...out.values()];
}

// ---- Основа слова, расстояние, сверка перевода ------------------------------------------------------------------

const RU_ENDINGS = ['ами', 'ями', 'ого', 'его', 'ому', 'ему', 'ыми', 'ими', 'ой', 'ей', 'ом', 'ем', 'ах', 'ях', 'ов', 'ев', 'ам', 'ям', 'ый', 'ий', 'ая', 'яя', 'ое', 'ее', 'ую', 'юю', 'ою', 'ею', 'ые', 'ие', 'ых', 'их', 'а', 'я', 'ы', 'и', 'у', 'ю', 'е', 'о', 'ь'];
const DE_ENDINGS = ['es', 'en', 'er', 'e', 's', 'n'];
const EN_ENDINGS = ['es', 's'];
const ENDINGS = { ru: RU_ENDINGS, de: DE_ENDINGS, en: EN_ENDINGS };
const WORDS = /\p{L}[\p{L}\p{M}]*/gu;
const lower = (s) => s.toLowerCase().replace(/ё/g, 'е');

// Основа одного слова: нижний регистр, ё → е, одно окончание (у слов от 4 букв, основа — не короче трёх)
function stemWord(word, lang) {
    const w = lower(word);
    if ([...w].length < 4) return w;
    const end = (ENDINGS[lang] || []).find((e) => w.endsWith(e) && [...w].length - e.length >= 3);
    return end ? w.slice(0, w.length - end.length) : w;
}

// Основы всех слов выражения по порядку: «Village Chief» → ['village', 'chief']
function stemOf(text, lang) {
    return (String(text).match(WORDS) || []).map((w) => stemWord(w, lang));
}

// Есть ли слово (или одно из alt) в переводе — по основам, по порядку слов. de: основа может сидеть внутри
// сложного слова («Schwertkämpfer» держит «Kämpfer»)
function hasTerm(text, word, lang, alt = []) {
    const tokens = (String(text).match(WORDS) || []).map((w) => ({ stem: stemWord(w, lang), raw: lower(w) }));
    const found = (variant) => {
        const stems = stemOf(variant, lang);
        if (!stems.length) return false;
        let from = 0;
        for (const s of stems) {
            const i = tokens.findIndex((t, k) => k >= from && (t.stem === s || (lang === 'de' && s.length >= 4 && t.raw.includes(s))));
            if (i < 0) return false;
            from = i + 1;
        }
        return true;
    };
    return [word, ...alt].some((v) => typeof v === 'string' && found(v));
}

// Расстояние Левенштейна; max — выше него можно не считать (вернёт max + 1)
function levenshtein(a, b, max = Infinity) {
    const x = [...String(a)];
    const y = [...String(b)];
    if (Math.abs(x.length - y.length) > max) return max + 1;
    let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
    for (let i = 1; i <= x.length; i++) {
        const cur = [i];
        for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
        if (Math.min(...cur) > max) return max + 1;
        prev = cur;
    }
    return prev[y.length];
}

// Какими словами игра переводит слово src: голосование по строкам. pairs — [{ src, text }] (оригинал и перевод
// строки). Слово в переводе — то, что часто есть в строках со src и редко в остальных. Результат:
// [{ text, n, forms }] по убыванию n; n — число строк, forms — формы слова (по основе). opts.capital (по умолчанию
// да) — только слова с заглавной: так ищем имена
function variantsOf(src, pairs, { lang = 'en', capital = true, minCount = 2 } = {}) {
    const key = src.normalize('NFKC');
    const withLines = [];
    const without = [];
    for (const p of pairs || []) {
        if (typeof p?.src !== 'string' || typeof p.text !== 'string') continue;
        (p.src.normalize('NFKC').includes(key) ? withLines : without).push(p.text);
    }
    const count = (lines) => {
        const groups = new Map();
        for (const line of lines) {
            const seen = new Set();
            for (const w of line.match(WORDS) || []) {
                if ([...w].length < 2 || (capital && w[0] === w[0].toLowerCase())) continue;
                const stem = stemWord(w, lang);
                if (seen.has(stem)) continue;
                seen.add(stem);
                const g = groups.get(stem) || { n: 0, forms: new Map() };
                g.n++;
                g.forms.set(w, (g.forms.get(w) || 0) + 1);
                groups.set(stem, g);
            }
        }
        return groups;
    };
    const mine = count(withLines);
    const rest = count(without);
    const out = [];
    for (const [stem, g] of mine) {
        const f1 = g.n / withLines.length;
        const f0 = without.length ? (rest.get(stem)?.n || 0) / without.length : 0;
        if (g.n < minCount || f1 < 3 * f0) continue;
        const forms = [...g.forms].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).map(([w]) => w);
        out.push({ text: forms[0], n: g.n, forms });
    }
    return out.sort((a, b) => b.n - a.n || a.text.length - b.text.length);
}

// ---- Слово для закрепления: подпись, голосование, отсев ---------------------------------------------------------
// Засев готовой игры (services/termstore.js, seed) и глоссарий DeepL держат одно слово на всю игру — ошибка в нём ломает каждую
// подпись. На Copper Field голосование по октябрьским строкам дало «Восточного», «Член», «Тип», «Это»

// Служебные слова: местоимения, частицы, союзы, предлоги — голосование находит их в начале фраз («Это», «Вот», «The»),
// а сдвинутая подпись начинается с них («для детей»). Общие слова — подлежащее фразы вместо самой роли («Член» из «Член
// отряда…», «Тип» из «Тип засмеялся»). Слово игры из одного такого слова — не слово
const FUNCTION_WORDS = {
    ru: 'это этот эта эти этого этой этом этим тот та то те того той там тут здесь вот вон так как что кто где куда когда чем чего '
        + 'он она оно они его её ее их ему ей им ним ней нём нем мы вы ты я меня тебя себя нас вас мне тебе нам вам мой моя моё мое мои '
        + 'твой твоя наш наша ваш ваша свой своя все всё весь вся и а но да нет не ни ну же ли бы уже ещё еще тоже также только '
        + 'если или для из в во на с со к ко по о об от до за под над при про без через у',
    en: 'the a an this that these those it its he she they them his her their we us our you your i me my there here what who '
        + 'where when why how and but or so oh well yes no not just now then also only if for from in on at to of with by',
    de: 'der die das den dem des ein eine einen einem einer dies diese dieser dieses es er sie ihn ihm ihr ihre wir uns du dich dir ich '
        + 'mich mir und aber oder so ja nein nicht nur auch jetzt dann hier da dort was wer wo wie wann für von in im an am auf zu mit bei aus',
};
const GENERIC_WORDS = { ru: 'член тип парень штука один одна', en: 'member guy type thing one', de: 'mitglied typ kerl ding' };
const wordSet = (table) => Object.fromEntries(Object.entries(table).map(([l, s]) => [l, new Set(s.split(' '))]));
const FUNCTION = wordSet(FUNCTION_WORDS);
const GENERIC = wordSet(GENERIC_WORDS);

// Одно служебное или общее слово («Это», «Член», «The»)
function isStopWord(text, lang) {
    const w = lower(String(text).trim());
    return !!(FUNCTION[lang]?.has(w) || GENERIC[lang]?.has(w));
}

// Одно слово в косвенном падеже прилагательного или множественного («Восточного», «Северных», «Антону»): так имя или роль в
// подписи не стоит. Окончания, под которые попадают и имена, не берём: -их (Генрих), -им (Максим), -ей (Андрей), -ой (Рой);
// -его — только у длинных слов (Диего); -ами, -ями, -ими, -ыми — от 7 букв: японские имена так кончаются (Наками, Юкими, Мисами)
function obliqueWord(text, lang) {
    if (lang !== 'ru') return false;
    const w = lower(String(text).trim());
    if (!/^\p{L}[\p{L}-]*$/u.test(w)) return false;
    const n = [...w].length;
    return (n >= 5 && /(?:ого|ому|ему|ых)$/u.test(w)) || (n >= 6 && /его$/u.test(w)) || (n >= 7 && /(?:ыми|ими|ами|ями)$/u.test(w));
}

// Имя ли это человека, по оригиналу: герой из базы (name) — да; говорящий (speaker) — только если кончается именем катаканой от двух
// букв (アリス, 伝令兵ライアン, 物知りなモーガン; обращение после имени не мешает). Роль без имени (村長, おじさん, 東門警備兵) и роль
// при месте (オルダン家の執事, タレナ領兵) — не имя: в глоссарии DeepL она получает большую букву посреди фразы («для Старосты»),
// в подсказке — «Mentioned: Староста»
function personal(src, kind) {
    if (kind === 'name') return true;
    if (kind !== 'speaker') return false;
    const s = String(src).normalize('NFKC').replace(/\s+/g, '').replace(/(?:さん|ちゃん|くん|君|たん|様|さま|殿)$/u, '');
    const tail = s.match(/[\p{sc=Katakana}ー・=]+$/u)?.[0] || '';
    return tail.replace(/[ー・=]/g, '').length >= 2;
}

// Сколько букв ждать от перевода японского слова: кана — около буквы (маленькая и ー — ноль), иероглиф — две-три (村長 → «Староста»)
function expectedLength(src) {
    let n = 0;
    for (const ch of String(src).normalize('NFKC')) {
        if (/\p{sc=Han}/u.test(ch)) n += 2.5;
        else if (/[ァィゥェォャュョッヮヵヶぁぃぅぇぉゃゅょっゎー]/u.test(ch)) continue;
        else if (/\p{L}/u.test(ch)) n += 1;
    }
    return n;
}

// Можно ли закрепить перевод слова, найденный не службой (подпись, голосование): не японский, не одно служебное слово, не косвенный
// падеж, ru — кириллицей (латиница в русской строке — непереведённое «Simple Hiyoko», если в оригинале латиницы нет)
function pinnable(src, text, lang) {
    const t = String(text || '').trim();
    if (!t || /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u.test(t)) return false;
    if (isStopWord(t, lang) || obliqueWord(t, lang)) return false;
    return !(lang === 'ru' && !/\p{sc=Cyrillic}/u.test(t) && !/[A-Za-z]/.test(String(src).normalize('NFKC')));
}

// Подпись говорящего из перевода строки: коды, украшения, пустые кавычки (след сдвинутого цвета «Ведьма «\C[0]»:»), запятая в
// начале («\C[6]\C[0], дворецкий:») — долой, первая буква — большая. Начинается со служебного слова («для детей») или похоже на
// фразу — null: такую подпись служба сдвинула, слово переведёт пачка слов
function cleanLabel(text, lang) {
    let t = String(text ?? '').replace(TEXT_CODES, '').replace(/«\s*»|“\s*”|„\s*“|"\s*"/g, '');
    const trim = (x) => (splitDeco(x)?.core || '').replace(/^[\s,.;、，—–-]+|[\s,.;、，—–-]+$/g, '');
    t = trim(t);
    if (/^[«"“„]/.test(t) && /[»"”“]$/.test(t)) t = trim(t.slice(1, -1));
    if ((t.match(/[«“„]/g) || []).length !== (t.match(/[»”]/g) || []).length) t = trim(t.replace(/[«»“”„"]/g, ''));
    t = t.replace(/\s+/g, ' ');
    if (!t || [...t].length > 60 || /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}.!?…。！？№#%<>{}[\]\\]/u.test(t)) return null;
    const first = t.match(WORDS)?.[0];
    if (!first || FUNCTION[lang]?.has(lower(first))) return null;
    return t[0].toUpperCase() + t.slice(1);
}

// Как игра уже подписывала слова: Map(слово → { text, weight }) по строкам-подписям. pairs — [{ src, text }] (строка и её перевод),
// words — какие слова ищем. Строка — само слово в украшениях («\C[9]伝令兵ライアン\C[0]：» → «Глашатай Райан», «【好感度】3»),
// «Имя：текст» (перевод до двоеточия) или «【Имя】текст». Подпись целой строкой весит вдвое: в ней ничего, кроме слова. Чаще
// встреченная — главнее; weight — её вес. Обрывки разбора («体力\C[0]─10or», «Gですぅ» — ядра со скобками, кодом, латиницей
// посреди японского) не ищем: их «подпись» — кусок фразы. Цифр в подписи нет, если их нет в слове: «2000 G» — не слово
function labelsOf(pairs, words, lang) {
    const want = new Map();
    for (const w of words || []) {
        const k = typeof w === 'string' ? norm(w) : '';
        if (k && !/[\\()（）]/.test(k) && !(/[A-Za-z]/.test(k) && /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u.test(k))) want.set(k, w);
    }
    const votes = new Map();
    const vote = (key, t, weight) => {
        const w = want.get(norm(key));
        if (!w || !t || (/\d/.test(t) && !/\d/.test(norm(w)))) return;
        const m = votes.get(w) || votes.set(w, new Map()).get(w);
        m.set(t, (m.get(t) || 0) + weight);
    };
    for (const p of pairs || []) {
        if (typeof p?.src !== 'string' || typeof p.text !== 'string') continue;
        const s = p.src.normalize('NFKC');
        const whole = splitDeco(s);
        if (whole && want.has(norm(whole.core))) { vote(whole.core, cleanLabel(p.text, lang), 2); continue; }
        const m = s.match(LABEL_NAME);
        if (m && want.has(norm(m[1]))) {
            const cut = p.text.search(/[:：]/);
            if (cut > 0) vote(m[1], cleanLabel(p.text.slice(0, cut), lang), 1);
            continue;
        }
        const b = s.match(LABEL_BRACKET);
        const head = b && p.text.replace(TEXT_CODES, '').match(/^\s*[【[]([^】\]]{1,60})[】\]]/);
        if (head) vote(b[1], cleanLabel(head[1], lang), 1);
    }
    const out = new Map();
    for (const [w, m] of votes) {
        const [text, weight] = [...m].sort((a, b) => b[1] - a[1])[0];
        out.set(w, { text, weight });
    }
    return out;
}

// Форма слова из группы голосования (variantsOf, forms — по частоте): ru — именительный, если он есть среди форм («Райана» и
// «Райан» → «Райан», «Тарены» и «Тарена» → «Тарена»); одна форма в косвенном падеже — null. en, de — без «s» на конце
function formOf(forms, lang) {
    if (!forms?.length) return null;
    if (lang === 'ru') {
        const CASE = /(?:ого|его|ому|ему|ыми|ими|ых|их|ым|им|ой|ей|ою|ею|ом|ем|ам|ям|ами|ями|ах|ях|у|ю|е|ы|и)$/u;
        // Из форм без падежного окончания — короткая: «Антон», а не «Антона»
        const plain = forms.filter((f) => !CASE.test(lower(f))).sort((a, b) => [...a].length - [...b].length)[0];
        if (plain) return plain;
        // Одна форма на -ы — родительный («Тарены» за タレナ): имя так не кончается. На -и, -у, -е бывает (Мими, Мию, Рене)
        return obliqueWord(forms[0], lang) || /^\p{L}{3,}ы$/u.test(lower(forms[0])) ? null : forms[0];
    }
    const bare = forms.find((f) => forms[0].endsWith('s') && f === forms[0].slice(0, -1));
    return bare || forms[0];
}

// Голосование по строкам — только для имени катаканой одним словом (ヴェルディア, ライアン): у роли (東門警備兵) и составного имени
// (セイベル・フォン・オルダン) оно находит одно слово из нескольких. pairs — строки со словом и строки без него (для сравнения:
// «Это» есть везде). Слово должно стоять хотя бы в двух строках из пяти со src (иначе это сосед по фразе), быть именительным, не
// служебным и не в разы короче оригинала («Ян» за マクシミリアン). Ответ — { text, share } (в какой доле строк со src оно стоит)
// или undefined
function voteWord(src, pairs, lang) {
    const key = norm(src);
    if (!/^[\p{sc=Katakana}ー]{2,}$/u.test(key)) return undefined;
    const v = variantsOf(src, pairs, { lang })[0];
    const withSrc = (pairs || []).filter((p) => typeof p?.src === 'string' && p.src.normalize('NFKC').includes(src.normalize('NFKC'))).length;
    if (!v || v.n < 0.4 * withSrc) return undefined;
    const t = formOf(v.forms, lang);
    if (!t || !pinnable(src, t, lang) || [...t.replace(/[\s-]/g, '')].length < 0.5 * expectedLength(src)) return undefined;
    return { text: t, share: withSrc ? v.n / withSrc : 0 };
}

// Заменяет в переводе один вариант слова другим целым словом, заглавная в начале фразы сохраняется. en и de —
// всегда; ru — только когда оба варианта склоняются одинаково (одно окончание: Адина → Амина, Адину → Амину),
// иначе null: такую строку надо переводить заново. Нечего заменять — текст как есть
function swapVariant(text, from, to, lang) {
    if (typeof text !== 'string' || !from || !to || from === to) return text;
    const cap = (w, like) => (like[0] !== like[0].toLowerCase() && w[0] === w[0].toLowerCase() ? w[0].toUpperCase() + w.slice(1) : w);
    if (lang !== 'ru') {
        const re = new RegExp(`(?<![\\p{L}\\p{M}])${escapeRe(from)}(?![\\p{L}\\p{M}])`, 'giu');
        return text.replace(re, (m) => cap(to, m));
    }
    const one = (w) => /^\p{L}+$/u.test(w);
    if (!one(from) || !one(to)) return null;
    const split = (w) => {
        const stem = stemWord(w, 'ru');
        return { stem, ending: lower(w).slice(stem.length) };
    };
    const a = split(from);
    const b = split(to);
    if (a.ending !== b.ending) return null;
    return text.replace(WORDS, (m) => {
        const w = lower(m);
        if (!w.startsWith(a.stem) || !(w === a.stem || RU_ENDINGS.includes(w.slice(a.stem.length)))) return m;
        // Исходное написание «ё» в окончании не трогаем: берём хвост слова как есть
        return cap(to.slice(0, to.length - b.ending.length), m) + m.slice(a.stem.length);
    });
}

// ---- Обращения -------------------------------------------------------------------------------------------------

// Обращения после имени. kind: 'plain' — суффикс (-тян), 'title' — титул по полу (様/さま/殿)
const HONORIFICS = [
    { ja: 'さん', romaji: '-san', ru: '-сан' }, { ja: 'ちゃん', romaji: '-chan', ru: '-тян' }, { ja: 'くん', romaji: '-kun', ru: '-кун' },
    { ja: '君', romaji: '-kun', ru: '-кун' }, { ja: 'たん', romaji: '-tan', ru: '-тан' },
    { ja: '様', romaji: '-sama', ru: '-сама', title: true }, { ja: 'さま', romaji: '-sama', ru: '-сама', title: true },
    { ja: '殿', romaji: '-dono', ru: '-доно', title: true },
];
const TITLES = { en: { f: 'Lady', m: 'Lord' }, ru: { f: 'госпожа', m: 'господин' }, de: { f: 'Frau', m: 'Herr' } };
// Китайская игра: обращения после имени свои. 大人 — как 様 (титул по полу), 小姐 и 先生 — сами говорят пол: «госпожа» и
// «господин». Японского суффикса для них нет, поэтому и при keep — как при drop: «艾丝妲大人» без этих пар DeepL писал «Ваше
// Превосходительство Айсида» (362 строки CLOCKWORK VALLEY). В японской игре 先生 — «учитель», его переводит служба (выше)
const HONORIFICS_ZH = [{ ja: '大人', title: true }, { ja: '小姐', gender: 'f' }, { ja: '先生', gender: 'm' }];
const ADDRESS_ZH = { en: { f: 'Miss', m: 'Mr.' }, ru: TITLES.ru, de: TITLES.de };

// Умолчание по языку (решение владельца): английский оставляет обращения, русский и немецкий убирают
const defaultHonorifics = (lang) => (lang === 'en' ? 'keep' : 'drop');

// Сочетания «имя + обращение» для глоссария и сборки: [{ ja, text }]. ja — японское имя, text — его перевод.
// keep: «Amina-chan», ru «Амина-тян»; drop: просто имя, а 様/さま/殿 по полу (gender 'f' | 'm') — «Lady Amina»,
// «госпожа Амина», «Frau Amina»; без пола — имя. 先輩/先生 здесь нет: их переводит служба. source 'zh' — китайские обращения
// (HONORIFICS_ZH): 大人 по полу («госпожа Эста», без пола — имя), 小姐 и 先生 — «госпожа» и «господин» всегда
function honorificForms(ja, text, { lang = 'en', style = defaultHonorifics(lang), gender = '', source = '' } = {}) {
    if (!ja || !text) return [];
    if (source === 'zh') {
        return HONORIFICS_ZH.map((h) => {
            const ownGender = h.gender || gender;
            const title = (h.gender ? ADDRESS_ZH : TITLES)[lang]?.[ownGender];
            return { ja: `${ja}${h.ja}`, text: title ? `${title} ${text}` : text };
        });
    }
    return HONORIFICS.map((h) => {
        let tr = text;
        if (style === 'keep') tr = `${text}${lang === 'ru' ? h.ru : h.romaji}`;
        else if (h.title && TITLES[lang]?.[gender]) tr = `${TITLES[lang][gender]} ${text}`;
        return { ja: `${ja}${h.ja}`, text: tr };
    });
}

module.exports = {
    norm, loadPacks, defaultPacks, entryOf, lineTerm, enTerm, isMenuTerm, compose, makeMatcher, findTerms, candidatesOf,
    stemOf, hasTerm, levenshtein, variantsOf, honorificForms, defaultHonorifics, swapVariant, TERMS_DIR,
    LABEL_NAME, LABEL_BRACKET, LABEL_WINDOW, BOX_CODES, patternWord, labelsOf, cleanLabel, voteWord, formOf, pinnable, isStopWord, obliqueWord,
    personal, expectedLength,
};
