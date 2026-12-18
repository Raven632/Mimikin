// Чистка перевода после ответа службы: то, что служба делает с обращениями, кодами
// цвета и знаками сама и одинаково при любых настройках, и её неверные написания слов. Чистые функции без базы и сети:
// перевод игры (services/translate.js) зовёт polish одной строкой после restore — для любой службы (DeepL, Microsoft, Google,
// Libre), поэтому всё здесь — по тексту ответа и оригинала, без подсказок службе
const { defaultPacks, defaultHonorifics, norm } = require('./terms.js');
const { ENDINGS } = require('./gametext.js');

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Имена игры из того, что дал вызывающий: Map(оригинал → перевод или { text }), массив [{ src | ja, text }] или объект
function nameList(names) {
    if (!names) return [];
    const pairs = names instanceof Map ? [...names] : Array.isArray(names) ? names.map((n) => [n?.src ?? n?.ja, n?.text ?? n]) : Object.entries(names);
    return pairs.map(([ja, v]) => [ja, typeof v === 'string' ? v : v?.text])
        .filter(([ja, text]) => typeof ja === 'string' && ja && typeof text === 'string' && text.trim());
}

// ---- П7: обращения после имени ----------------------------------------------------------------------------------
// ru и de по умолчанию убирают обращения (решение владельца), а служба всё равно пишет «Амину-чан», «Гарио-сама»: суффикс
// после имени с большой буквы — долой, имя остаётся в том падеже, что выбрала служба. «Я сама создала» не трогаем: нет имени
// и чёрточки. Флаг i здесь нельзя: с ним \p{Lu} ловит и строчные — поэтому оба регистра суффикса перечислены
const SUFFIX = {
    ru: /(\p{Lu}[\p{Ll}\p{M}]*)[-‐‑](чан|тян|сан|сама|кун|тан|доно)(?:а|у|ом|е|ы|ой)?(?![\p{L}\p{M}])/gu,
    latin: /(\p{Lu}[\p{Ll}\p{M}]*)[-‐‑]([Cc]han|[Ss]an|[Ss]ama|[Kk]un|[Tt]an|[Dd]ono)(?![\p{L}\p{M}])/gu,
};
const ROMAN_RU = { чан: 'chan', тян: 'chan', сан: 'san', сама: 'sama', кун: 'kun', тан: 'tan', доно: 'dono' };
// en оставляет обращения: имя с суффиксом — одним куском. Служба же делает из «トルムさん» «Mr. Torum», из «様» — «Lord»
const ROMAJI = [['さん', 'san'], ['ちゃん', 'chan'], ['くん', 'kun'], ['君', 'kun'], ['たん', 'tan'], ['様', 'sama'], ['さま', 'sama'], ['殿', 'dono'],
    ['サン', 'san'], ['チャン', 'chan'], ['クン', 'kun'], ['タン', 'tan'], ['サマ', 'sama'], ['ドノ', 'dono']];
const EN_TITLE = '(?:Mrs?|Ms|Mister|Miss|Sir|Lord|Lady|Master|Mistress|Madame?|Dame)\\.?';
// Суффикс убираем, только если обращение есть в оригинале строки — японское или им же латиницей (английская игра): иначе
// это часть слова или имени игры («Афган-тан»), а не то, что служба дописала к имени
const honorificIn = (src, romaji) => ROMAJI.some(([h, r]) => r === romaji && src.includes(h)) ||
    new RegExp(`[-‐‑]${romaji}(?![\\p{L}\\p{M}])`, 'iu').test(src);

function suffixes(t, src, lang, names, style) {
    if (style === 'drop') {
        return t.replace(lang === 'ru' ? SUFFIX.ru : SUFFIX.latin, (m, name, suf) => (honorificIn(src, ROMAN_RU[suf] || suf.toLowerCase()) ? name : m));
    }
    if (lang !== 'en') return t;
    for (const [ja, text] of names) {
        for (const [h, romaji] of ROMAJI) {
            if (!src.includes(ja + h)) continue;
            const re = new RegExp(`(?<![\\p{L}\\p{M}])${EN_TITLE}\\s+${escapeRe(text.trim())}(?![\\p{L}\\p{M}])`, 'gu');
            t = t.replace(re, `${text.trim()}-${romaji}`);
        }
    }
    return t;
}

// ---- П9: коды цвета и знаки --------------------------------------------------------------------------------------

// Тире в конце цвета — наружу: «\C[3]Сила атаки —\C[0] 40» → «\C[3]Сила атаки\C[0] — 40» (в оригинале «\C[3]攻撃力\C[0]─40»).
// Только когда в оригинале тире стоит за цветом: украшение внутри цвета («\C[2]――第一章――\C[0]») остаётся целым
const DASH_IN = /([^\s\]])([ \t]*)([─―—–])([ \t]*)\\C\[0\]([ \t]*)/gu;
const DASH_AFTER_COLOUR = /\\C\[0\][ \t　]*[─―—–ー－-]/;
// Пробел перед закрытием цвета: перед знаком или концом — не нужен («таверны \C[0]…?»), перед словом или тире — после кода;
// пробелы с обеих сторон («силу \C[0] и» — на экране два пробела) — один, после кода
const SPACE_CLOSE_PUNCT = /[ \t]+(\\C\[0\])(?=$|[.,!?…:;»"”)\]」』%\n])/gu;
const SPACE_CLOSE_WORD = /[ \t]+(\\C\[0\])(?=[\p{L}\p{N}─―—–])/gu;
const SPACE_CLOSE_BOTH = /[ \t]+(\\C\[0\])[ \t]+/gu;
// Пробел сразу за кодом цвета, которого в оригинале нет: «\C[17] не мог» → «\C[17]не мог»; перед кодом слово — пробел туда
const SPACE_OPEN = /(^|[\s\S])(\\C\[[1-9]\d*\])[ \t]+(?=\S)/gu;
// Закрытие цвета посреди слова: «та\C[0]верну». Кусок до кода в одну–три строчные буквы — обрывок слова: код — в конец слова
// («таверну\C[0]»); за кодом окончание («\C[3]Меч\C[0]ом», «Ryan\C[0]s», gametext ENDINGS) — тоже: пробел оторвал бы его от
// слова; иначе слово целое, не хватает пробела («Name\C[0] и»). Одна заглавная в цвете («\C[2]H\C[0]ealth») — буквица автора:
// не трогаем, пробел разорвал бы слово. Пробел, который служба (или restore) уже поставила, здесь не угадать: «та\C[0] верну»
// и «яд\C[0] змеи» выглядят одинаково — такие не трогаем
const CUT = /(^|[^\p{L}\p{M}])([\p{L}\p{M}]+)\\C\[0\](\p{Ll}[\p{L}\p{M}]*)/gu;

function colours(t, src) {
    let out = DASH_AFTER_COLOUR.test(String(src || '')) ? t.replace(DASH_IN, (m, ch, s1, dash, s2, s3) => `${ch}\\C[0]${s1}${dash}${s2 || s3}`) : t;
    out = out.replace(SPACE_CLOSE_PUNCT, '$1').replace(SPACE_CLOSE_WORD, '$1 ').replace(SPACE_CLOSE_BOTH, '$1 ');
    if (!/\\C\[[1-9]\d*\][ \t　]/.test(src)) {
        out = out.replace(SPACE_OPEN, (m, before, code) => (before && /[\p{L}\p{N}.,!?…:;»"”)]/u.test(before) ? `${before} ${code}` : `${before}${code}`));
    }
    return out.replace(CUT, (m, lead, frag, next) => {
        if (/^\p{Lu}$/u.test(frag)) return m;
        return ([...frag].length <= 3 && /^\p{Ll}+$/u.test(frag)) || ENDINGS.has(next) ? `${lead}${frag}${next}\\C[0]` : `${lead}${frag}\\C[0] ${next}`;
    });
}

// Цвет уехал: служба отдала пару цвета не тем словам. Чисткой это не поправить — вызывающий (translate.js) шлёт кусок ещё раз
// плоскими метками. Признаки — по тексту ответа и оригинала (сверено на 1 328 строках Copper Field с цветом, 06.11):
// - пара начинается с союза или держит одни союзы: «\C[4]и\C[0] силой атаки», «Газера \C[6]и Газера\C[0]»;
// - пара начинается с закрывающей кавычки или кончается открывающей: ««\C[6]» с высоким запасом здоровья, «\C[0]»» — цвет
//   снаружи слова, слово пустое;
// - доля букв в цвете в ответе в разы меньше или больше, чем в оригинале. Доля, а не число слов: в японском слов не видно, а в
//   цвете обычно название из иероглифов — в переводе оно длиннее остальной фразы, поэтому «больше» — ещё и на треть текста
//   («\C[3]Теперь можно установить декоративные столбы (синие)\C[0]!» при цвете только на столбах)
const FIRST_CONJ = new Set(['и', 'или', 'либо', 'and', 'or', 'nor', 'und', 'oder', 'sowie']);
const ONLY_CONJ = new Set([...FIRST_CONJ, 'а', 'но', 'также', 'but', 'also', 'aber', 'auch']);
const QUOTE_OUTSIDE = /^\s*[»”」』)）]|[«„「『(（]\s*$/u;
const COLOUR_PAIR = /\\C\[[1-9]\d*\]((?:(?!\\C\[)[\s\S])*?)\\C\[0\]/gi;
const ANY_CODE = /\\[A-Za-z]+(?:\[[^\]\n]*\])?|\\[{}!.|^<>$\\]|<[^<>\n]{1,60}>|%\d+/g;
// Вес букв: иероглиф в переводе — слово в 3–4 буквы («報酬» — «Вознаграждение»), кана — полторы, остальное — одна. Без веса
// «\C[3]報酬\C[0]─１０００G» → «\C[3]Вознаграждение\C[0]— 1000 G» выглядел бы сдвигом
const lettersOf = (s) => (String(s).replace(ANY_CODE, '').match(/[\p{L}\p{N}]/gu) || [])
    .reduce((n, ch) => n + (/\p{sc=Han}/u.test(ch) ? 3 : /[\p{sc=Hiragana}\p{sc=Katakana}]/u.test(ch) ? 1.5 : 1), 0);
const wordsOf = (s) => String(s).replace(ANY_CODE, ' ').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
// Во столько раз доля цвета может разойтись с оригиналом: меньше — SHRINK; больше — GROW и не меньше чем на GROW_GAP
const SHRINK = 3;
const GROW = 2.5;
const GROW_GAP = 0.3;
function colourParts(s) {
    const pairs = [...String(s).matchAll(COLOUR_PAIR)].map((m) => m[1]).filter((x) => lettersOf(x) > 0);
    const all = lettersOf(s);
    return { pairs, share: all ? pairs.reduce((n, x) => n + lettersOf(x), 0) / all : 0 };
}
const badPair = (inner) => {
    const w = wordsOf(inner);
    return FIRST_CONJ.has(w[0]) || w.every((x) => ONLY_CONJ.has(x)) || QUOTE_OUTSIDE.test(inner.replace(ANY_CODE, ''));
};
function colourShifted(src, out) {
    if (typeof src !== 'string' || typeof out !== 'string') return false;
    const a = colourParts(src);
    const b = colourParts(out);
    if (!a.pairs.length || !b.pairs.length) return false;
    // Так же было у автора (английская игра красит «and») — не сдвиг
    if (b.pairs.some(badPair) && !a.pairs.some(badPair)) return true;
    return b.share * SHRINK < a.share || (b.share > a.share * GROW && b.share - a.share >= GROW_GAP);
}

// 【】 из оригинала служба превращает в [] — вернуть столько пар, сколько было. Скобки кодов («\C[3]», «\V[1]», «\F1[SLN]») не трогаем
const SQUARE = /(?<!\\[A-Za-z]+\d*)[[［]\s*([^[\]［］\n]{1,40}?)\s*[\]］]/gu;
function brackets(t, src) {
    const want = (src.match(/【/g) || []).length;
    if (!want || t.includes('【')) return t;
    let n = 0;
    return t.replace(SQUARE, (m, inner) => (n++ < want ? `【${inner}】` : m));
}

// Разметка, которой в оригинале нет: «*The Legend…*», «**слово**», «_слово_»
function emphasis(t, src) {
    let out = t;
    if (!src.includes('*')) out = out.replace(/\*{1,3}([^*\n]+?)\*{1,3}/g, '$1');
    if (!src.includes('_')) out = out.replace(/(?<![\p{L}\p{N}_\\])_([^_\n]+?)_(?![\p{L}\p{N}_])/gu, '$1');
    return out;
}

// Кавычки вокруг всего ответа, если в оригинале их нет: служба любит оформлять реплику как цитату. Коды и пробелы по краям
// остаются на месте; кавычки внутри (цитата в реплике) не трогаем
const QUOTE_PAIRS = [['«', '»'], ['"', '"'], ['“', '”'], ['„', '“'], ['„', '”'], ['「', '」'], ['『', '』'], ['‘', '’']];
const EDGE_CODES = String.raw`(?:\\[A-Za-z]+(?:\[[^\]\n]*\])?|\\[{}!.|^<>$\\]|\s)*`;
const EDGES = new RegExp(`^(${EDGE_CODES})([\\s\\S]*?)(${EDGE_CODES})$`);
const SRC_QUOTE = /^[「『"“«„'‘(（]|[」』"”»“'’)）]$/u;
function outerQuotes(t, src) {
    const plain = src.replace(/\\[A-Za-z]+(?:\[[^\]\n]*\])?|\\[{}!.|^<>$\\]|<[^<>\n]{1,60}>/g, '').trim();
    if (SRC_QUOTE.test(plain)) return t;
    const [, head, body, tail] = t.match(EDGES);
    for (const [open, close] of QUOTE_PAIRS) {
        if (body.length < 2 || !body.startsWith(open) || !body.endsWith(close)) continue;
        const inner = body.slice(open.length, body.length - close.length);
        if (inner.includes(open) || inner.includes(close) || !inner.trim()) continue;
        return head + inner + tail;
    }
    return t;
}

// Половина цитаты: строка оригинала открывает 「 (『) и не закрывает — служба всё равно закрывает кавычку в конце ответа, а строка
// с одной «」» получает ещё и открывающую в начале. Реплика по строкам выходила «Ну хватит уже...» ⏎ М-м…» (замер 06.11).
// Лишняя кавычка уходит, если в ответе у неё есть пара: «"Could I get…?"» → «Could I get…?"»
const PLAIN_CODES = /\\[A-Za-z]+(?:\[[^\]\n]*\])?|\\[{}!.|^<>$\\]|<[^<>\n]{1,60}>/g;
function halfQuotes(t, src) {
    const plain = src.replace(PLAIN_CODES, '');
    const opens = (plain.match(/[「『]/g) || []).length;
    const closes = (plain.match(/[」』]/g) || []).length;
    if (!opens === !closes) return t;
    const [, head, body, tail] = t.match(EDGES);
    if (body.length < 2) return t;
    for (const [open, close] of QUOTE_PAIRS) {
        if (opens && body.endsWith(close) && body.slice(0, -close.length).includes(open)) return head + body.slice(0, -close.length).trimEnd() + tail;
        if (closes && body.startsWith(open) && body.slice(open.length).includes(close)) return head + body.slice(open.length).trimStart() + tail;
    }
    return t;
}

// Половина скобки — так же: строка «（ここから先は…言ってたっけ» без «）» (мысли на две строки, реплика по строкам) — служба всё равно
// закрывает скобку в конце: «(Дальше … монстры.)»; строка с одной «）» получает «(» в начале. Лишняя уходит, только если открытые
// (закрытые) скобки оригинала в ответе все на месте, а незакрытых меньше: «(синие)» внутри фразы и ответ, где служба потеряла
// открывающую, остаются как есть
const opensOf = (s) => (s.match(/[（(]/g) || []).length;
const closesOf = (s) => (s.match(/[）)]/g) || []).length;
function halfParens(t, src) {
    const plain = src.replace(PLAIN_CODES, '');
    const need = opensOf(plain) - closesOf(plain);
    if (!need) return t;
    const [, head, body, tail] = t.match(EDGES);
    if (body.length < 2) return t;
    const has = opensOf(body) - closesOf(body);
    if (need > 0 && has < need && opensOf(body) >= opensOf(plain) && /[）)]$/.test(body)) return head + body.slice(0, -1).trimEnd() + tail;
    if (need < 0 && has > need && closesOf(body) >= closesOf(plain) && /^[（(]/.test(body)) return head + body.slice(1).trimStart() + tail;
    return t;
}

// Пара скобок разной ширины: нейросеть открывает широкой из оригинала, а закрывает узкой — «（Лиан смотрит в окно.)» (117 из
// 1 022 строк со скобками на китайской игре CLOCKWORK VALLEY) или наоборот. Такую пару — обе узкие: в русском, английском и немецком
// широкой скобки нет. Пара одной ширины (и широкая, как у автора) и скобка без пары — как есть
function mixedParens(t) {
    if (!/[（）]/.test(t) || !/[()]/.test(t)) return t;
    const open = [];
    const fix = new Set();
    for (let i = 0; i < t.length; i++) {
        const c = t[i];
        if (c === '(' || c === '（') open.push(i);
        else if ((c === ')' || c === '）') && open.length) {
            const o = open.pop();
            if ((t[o] === '（') !== (c === '）')) { fix.add(o); fix.add(i); }
        }
    }
    return fix.size ? t.replace(/[（）]/g, (c, i) => (fix.has(i) ? (c === '（' ? '(' : ')') : c)) : t;
}

// Знак в начале строки: с подсказкой описаний DeepL ставит точку после метки строки, и вторая строка начинается с «. »
// («…в «Мюген-тей»⏎. Его аромат…», Storm Wharf). Точка, запятая, «!» и «?» уходят в конец прошлой строки (там уже есть знак — просто
// долой). Многоточие в начале строки — не трогаем; строки оригинала, что сами начинаются со знака, — тоже
const LEAD_MARK = /([^\n])[ \t]*\n[ \t]*((?:[,.](?![.,\d]))|[!?]+)[ \t]*(?=\S)/g;
function lineLeads(t, src) {
    if (!t.includes('\n') || /\n[ \t　]*[、。，．,.!?！？]/.test(src)) return t;
    return t.replace(LEAD_MARK, (m, last, mark) => `${last}${/[.,!?…:;]$/.test(last) ? '' : mark}\n`);
}

// ---- П10: неверные написания слов наборов ------------------------------------------------------------------------
// У записи набора поле wrong: { ru: { "мисрил": "мифрил" } } — основа неверного написания и верная основа. Правится, только
// если в оригинале строки есть само слово, с окончанием служба уже справилась: «мисрила» → «мифрила». Первая буква — как у
// службы (или своя заглавная у имени: «Иггдрасиль»)
const fixIndex = new WeakMap();
function fixesOf(packs, lang) {
    let byLang = fixIndex.get(packs);
    if (!byLang) fixIndex.set(packs, (byLang = new Map()));
    if (byLang.has(lang)) return byLang.get(lang);
    const list = [];
    for (const pack of packs) {
        for (const term of pack.terms) {
            const wrong = term.wrong?.[lang];
            if (!wrong || typeof wrong !== 'object') continue;
            const ja = (Array.isArray(term.ja) ? term.ja : [term.ja]).map((s) => norm(s));
            for (const [bad, right] of Object.entries(wrong)) {
                if (!bad || typeof right !== 'string' || !right) continue;
                list.push({ ja, right, re: new RegExp(`(?<![\\p{L}\\p{M}])${escapeRe(bad)}(\\p{Ll}*)(?![\\p{L}\\p{M}])`, 'giu') });
            }
        }
    }
    byLang.set(lang, list);
    return list;
}
function spellings(t, src, lang, packs = defaultPacks()) {
    const fixes = fixesOf(packs, lang);
    if (!fixes.length) return t;
    const plain = norm(src);
    let out = t;
    for (const f of fixes) {
        if (!f.ja.some((ja) => plain.includes(ja))) continue;
        out = out.replace(f.re, (m, ending) => {
            const word = /^\p{Lu}/u.test(m) ? capital(f.right) : f.right;
            return word + ending;
        });
    }
    return out;
}

// Чистка ответа службы. out — перевод после restore (коды игры на месте), src — оригинал, lang — en | ru | de, names — имена
// игры (Map(оригинал → перевод), для en: «Mr. Torum» → «Torum-san»). opts.honorifics — стиль игры (keep | drop, по умолчанию
// по языку), opts.packs — наборы слов (тесты дают свои)
function polish(out, src, lang, names, { honorifics = defaultHonorifics(lang), packs = defaultPacks() } = {}) {
    if (typeof out !== 'string' || !out.trim() || typeof src !== 'string') return out;
    let t = suffixes(out, src, lang, nameList(names), honorifics);
    t = colours(t, src);
    t = brackets(t, src);
    t = emphasis(t, src);
    t = mixedParens(halfParens(halfQuotes(outerQuotes(t, src), src), src));
    return spellings(lineLeads(t, src), src, lang, packs);
}

// spellings — и для готовых строк: проверка перевода может чинить ими прежние машинные переводы бесплатно; colourShifted —
// повод для повтора плоскими метками (translate.js)
module.exports = { polish, fixSpellings: spellings, colourShifted };
