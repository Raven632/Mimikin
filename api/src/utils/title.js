// ——— Подсказки клавиш в названии ———
// Автор игры иногда пишет в заголовок окна управление: `Игра ~ β7 - "A" Auto Text - "S" Fast Text - "M" Open Map`.
// Для показа это мусор, а в запросе к сайтам (у itch.io страница стоит кредитов) он ломает совпадение.
// Режем только хвост из кусков-подсказок и только когда уверены: две подсказки или одна с настоящим именем клавиши.
// Alt, Space, Tab, Enter — слова обычного языка («Witch - Alt: Ending»): они считаются лишь рядом с другой подсказкой
const KEY_STRONG = '(?:F(?:[1-9]|1[0-2])|ctrl|control|shift|page\\s?up|page\\s?down|pgup|pgdn|backspace|esc|escape|(?:left|right|middle)[\\s-]?click|click|mouse|wheel|[A-Za-z0-9]キー|[右左]クリック)';
const KEY_WEAK = '(?:alt|space(?:bar)?|tab|enter|return)';
const KEY_ANY = `(?:${KEY_STRONG}|${KEY_WEAK}|[A-Za-z0-9])`;
const HINT_PARTS = [
    // "A" Auto Text
    { re: /^["“”„]\s?[A-Za-z0-9]\s?["“”]\s+\S/, strong: false },
    // Press F1 for options
    { re: new RegExp(`^press\\s+(?:the\\s+)?(${KEY_ANY})(?![\\w])`, 'i'), keyIn: 1 },
    // Z: Confirm
    { re: new RegExp(`^(${KEY_ANY})\\s*[:：]\\s*\\S`, 'i'), keyIn: 1 },
    // Dash: Shift. Одиночную букву или цифру справа не берём: «Act: 1», «Mode: B», «Route: A» — не клавиши
    { re: new RegExp(`^[^:：]{1,30}?\\s*[:：]\\s*(${KEY_STRONG}|${KEY_WEAK})$`, 'i'), keyIn: 1 },
];
const KEY_STRONG_RE = new RegExp(`^${KEY_STRONG}$`, 'i');
function hintKind(chunk) {
    for (const { re, keyIn } of HINT_PARTS) {
        const m = chunk.match(re);
        if (!m) continue;
        return { strong: keyIn ? KEY_STRONG_RE.test(m[keyIn]) : false };
    }
    return null;
}
// Куски разделены « - », « – », « | », «｜» или двойным пробелом
const HINT_SEP = /\s+[-–—|]\s+|\s*｜\s*|\s{2,}/g;
function stripKeyHints(raw) {
    const s = String(raw || '');
    const cuts = [];
    let last = 0;
    for (const m of s.matchAll(HINT_SEP)) {
        cuts.push({ from: last, sepAt: m.index, to: m.index + m[0].length });
        last = m.index + m[0].length;
    }
    const chunks = cuts.map((c) => ({ text: s.slice(c.from, c.sepAt), cutAt: c.sepAt })).concat([{ text: s.slice(last) }]);
    let count = 0, strong = false, cutAt = -1;
    // С конца; самый первый кусок — название, его не режем
    for (let i = chunks.length - 1; i >= 1; i--) {
        const kind = hintKind(chunks[i].text.trim());
        if (!kind) break;
        count++;
        if (kind.strong) strong = true;
        cutAt = chunks[i - 1].cutAt;
    }
    if (cutAt < 0 || !(count >= 2 || strong)) return s;
    const left = s.slice(0, cutAt).trim();
    return (left.match(/\p{L}/gu) || []).length >= 2 ? left : s;
}

// Дата сборки вместо номера версии: «Golden_Pass_2-2026-12-16», «Game 20261216», «Game 2026.12.16». Только полная дата
// год-месяц-день (19xx–20xx, месяц 01–12, день 01–31), разделитель между частями один и тот же или его нет: «Station 2077»,
// «Summer 2024», «1.20.10» — не даты. Без своих скобок-групп: вставляется в другие выражения
const MONTH = '(?:0[1-9]|1[0-2])';
const DATE_STAMP = `(?<!\\d)(?:19|20)\\d{2}(?:-${MONTH}-|\\.${MONTH}\\.|_${MONTH}_| ${MONTH} |${MONTH})(?:0[1-9]|[12]\\d|3[01])(?!\\d)`;
// Дата в конце названия — как хвост версии
const DATE_TAIL = new RegExp(`[\\s\\-–—,~]*${DATE_STAMP}[\\s\\-–—,~]*$`);

// Поисковые API ищут по названию буквально: «v1.02», «| TL: Marlow» или подчёркивания
// из имени папки убивают совпадение. Приводим название к виду, пригодному для поиска.
function cleanTitle(raw) {
    let t = stripKeyHints(raw);
    // Скобки раньше «|»: иначе «[Hide Window: Z | …]» рвётся пополам и в запросе остаётся «[Hide Window: Z». Широкие ［…］ — только
    // с «|» внутри: без него это часть названия или отличие выпуска («Re:quiem［Aster］» и «［life］»), и ключ дублей (audit.js)
    // стал бы одним на разные игры. Круглые и «～…～» не трогаем: для поиска это слишком широко
    t = t.replace(/\[[^\]]*\]|［[^］|｜]*[|｜][^］]*］|【[^】]*】/g, ' ');
    t = t.split('|')[0];                                   // «… | TL: Marlow», «… | Перевод: …»
    t = t.replace(/~[^~]+~/g, ' ');                        // японские подзаголовки в тильдах
    t = t.replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ');
    t = t.replace(/【[^】]*】/g, ' ');                      // метки изданий: 【English.ver】, 【繁体中文版】
    t = t.replace(/_+/g, ' ');                             // названия, собранные из имени папки

    // Метки версий и релизов срезаем ТОЛЬКО с хвоста: «Trial» в середине — часть названия.
    // «Version 1.3», «Production Version 1.4», «Complete» — тоже хвосты: срезаются за
    // два прохода цикла ниже (сначала число, потом слово). «Ver-1.2.2» — целиком: раньше
    // уходил только номер, и «Ver» оставался в запросе, которого в каталоге нет.
    const TAIL = /(?:[\s\-–—,~]+)?(?:\b(?:o?v(?:er)?\.?[\s-]?\d[\w.]*|\d+(?:\.\d+)+|(?:product(?:ion)?\s+)?version|complete|final|full|dlcs?|compressed|repack|steam|dev|demo|patched?|tl|eng(?:lish)?|win(?:dows)?\s*(?:32|64)(?:[\s-]?bit)?|x(?:64|86)|64[\s-]?bit)\b|[αβ]\.?\s?\d[\w.]*)[\s\-–—,~]*$/i;
    // Стадия разработки в хвосте: игра зовёт себя «Moonlit Keeper Alpha», а страница в каталоге —
    // «Moonlit Keeper», и каталог, которому нужны все слова запроса, её не находил. Срезаем,
    // только если остаётся хотя бы два слова: «Project Alpha» — это название
    const STAGE = /[\s\-–—,:~]+(?:alpha|beta|prototype|preview|early[\s-]+access|pre-?release|trial(?:\s+version)?)[\s\-–—,~]*$/i;
    let prev;
    do {
        prev = t;
        t = t.replace(TAIL, '').trim();
        const bare = t.replace(STAGE, '').trim();
        if (bare.split(/\s+/).length >= 2) t = bare;
        // Дата сборки — тоже хвост, если без неё остаётся название, а не одни цифры
        const undated = t.replace(DATE_TAIL, '').trim();
        if (/\p{L}/u.test(undated)) t = undated;
    } while (t !== prev);

    return t.replace(/\s{2,}/g, ' ').trim();
}

// ——— Название для показа в библиотеке ———
// Для поиска выше срезаем всё подряд, а здесь только мусор: версии, «| TL: …»,
// «(Перевод: …)», «Steam 09/23/2341». Подзаголовок в тильдах — часть названия, он остаётся.

// Версия может стоять и в середине: «Звёздный трактир 2.4 ov1.2.0 | Перевод…»,
// «Moonlit Harbor 2.4.1 Steam 09/23/2341». После неё идёт только служебное
// «EN2.03» — версия английского издания; «3.1.0v» — буква v после номера, а не часть его. Дата сборки (DATE_STAMP) — тоже версия:
// «Clockwork Vale 2-2026-12-16» показывается как «Clockwork Vale 2», а версия у неё «2026-12-16»
const VERSION_AT = new RegExp(`(?:^|[\\s\\-–—,~(（])(?:o?v(?:er)?\\.?[\\s-]?(\\d+(?:\\.\\d+)*[a-uw-z]?)|(?:en|eng|jp|jpn|ru|rus|cn)?(\\d+(?:\\.\\d+)+[a-uw-z]?)|[αβ]\\.?\\s?(\\d+(?:\\.\\d+)*)|(${DATE_STAMP}))(?=$|[\\s\\-–—,~)）]|v\\b)`, 'i');
const DISPLAY_TAIL = /[\s\-–—,~:]*\b(?:(?:product(?:ion)?\s+)?version|steam|compressed|repack|win(?:dows)?\s*(?:32|64)(?:[\s-]?bit)?|x(?:64|86)|64[\s-]?bit|windows|win|pc|eng(?:lish)?|rus|full|complete|final|dev|tl|patched?|dlcs?)\s*$/i;
const EDGES = /^[\s\-–—,:|・]+|[\s\-–—,:|・]+$/g;

function tidyTitle(raw) {
    const source = String(raw || '');
    // Подсказки клавиш в хвосте («- "A" Auto Text - "S" Fast Text») — раньше всего остального
    raw = stripKeyHints(raw);
    // Скобки в названиях игр здесь всегда служебные: «（ver2.08）», «(TL by Marlow)»,
    // а у некоторых игр в квадратных — подсказки управления вместо названия
    let t = String(raw || '').replace(/\[[^\]]*\]|［[^］]*］|\([^)]*\)|（[^）]*）|【[^】]*】/g, ' ');
    t = t.split('|')[0];
    t = t.replace(/_/g, ' ');
    const cut = t.search(VERSION_AT);
    if (cut >= 0) t = t.slice(0, cut);
    let prev;
    do { prev = t; t = t.replace(DISPLAY_TAIL, ''); } while (t !== prev);
    // «Tessa s Tea Room»: апостроф пропал ещё в имени папки (Tessa_s)
    t = t.replace(/(\p{L}) s\b/gu, "$1's");
    t = t.replace(/\s{2,}/g, ' ').replace(EDGES, '').trim();
    // Тильда в конце — либо закрывает подзаголовок «~Where the River Bends…~» (тогда их чётное
    // число, оставляем), либо осталась висеть после отрезанной версии
    if (/[~～]$/.test(t) && (t.match(/[~～]/g) || []).length % 2) t = t.replace(/[\s~～]+$/, '');
    return t || source.trim();
}

// Иероглифы без единого латинского слова — такое название большинству не прочесть.
// «・» и «ー» встречаются и в английских названиях японских игр, их не считаем
const isCjkOnly = (s) => /[぀-ゟ゠-ヺ一-鿿가-힯]/.test(s) && !/[A-Za-zА-Яа-яЁё]{3}/.test(s);

// Имя папки обычно английское: «Echoes_of_the_Old_Lighthouse_v2.31-Final»
function titleFromFolderName(folder) {
    let f = String(folder || '').replace(/_/g, ' ');
    // Папка-слаг «starfall-inn-4.10-rus» — дефисы вместо пробелов
    if (!/\s/.test(f.trim())) f = f.replace(/-/g, ' ');
    const t = tidyTitle(f);
    return t === t.toLowerCase() ? t.replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase()) : t;
}

// title — что показывать; original — японское название, если его заменили английским
function presentTitle(raw, { folder = '' } = {}) {
    const tidy = tidyTitle(raw);
    if (isCjkOnly(tidy)) {
        const english = titleFromFolderName(folder);
        if (english && !isCjkOnly(english)) return { title: english, original: tidy };
    }
    // Игра называет себя сокращённо («Lantern» вместо «The Lantern Keeper of the
    // Northern Isles…»), а полное название осталось в имени папки
    if (!/\s/.test(tidy) && tidy.length <= 8) {
        const fromFolder = titleFromFolderName(folder);
        if (fromFolder.split(' ').length >= 3 && new RegExp(`\\b${tidy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(fromFolder)) {
            return { title: fromFolder, original: '' };
        }
    }
    // Слитно и сокращённо («LampLighter», «TinyQuest3»), а в имени архива — полное:
    // «LampLighter_TheGlassOrchard_2.1_EN031b», «TinyQuest3_-_English_Release_by_Marlow»
    if (!/\s/.test(tidy)) {
        const full = splitWords(stripRelease(titleFromFolderName(folder)));
        if (full.split(' ').length >= 3 && normTitle(full).startsWith(normTitle(tidy))) return { title: full, original: '' };
    }
    return { title: tidy, original: '' };
}

// Название игры для показа по строке из базы: вписанное руками в «Изменить» — как есть,
// иначе очищенное presentTitle
function shownTitle(row) {
    let locked = [];
    try { locked = JSON.parse(row.meta_locked || '[]') || []; } catch (e) {}
    return locked.includes('title')
        ? { title: row.title, original: '' }
        : presentTitle(row.title || row.id, { folder: row.id });
}

// «…Moonrisever2.10» — «ver» прилип к слову, разделителя перед ним нет. Только в самом конце и только номер с точкой:
// иначе «Silver», «Forever2» читались бы как версия. Хвост _a1b2c3 — у папки игры, загруженной человеком (services/uploads.js)
const GLUED_VER = /\p{L}ver\.?(\d+(?:\.\d+)+[a-z]?)(?:_[0-9a-f]{6})?$/iu;

// Версия для плашки: из названия, а если там нет — из имени папки. «v1» из названия
// уступает «1.03» из папки: номер с точкой почти всегда точнее
function extractVersion(title, folder) {
    // После «|» у переводов идёт своя версия («Версия перевода: 1.0») — это не версия игры
    const found = [String(title || '').split('|')[0], folder].map((s) => {
        const m = String(s || '').replace(/_/g, ' ').match(VERSION_AT);
        return m ? (m[1] || m[2] || m[3] || m[4]) : (String(s || '').match(GLUED_VER) || [])[1] || '';
    }).filter(Boolean);
    return found.find((v) => v.includes('.')) || found[0] || '';
}

// ——— Названия для поиска и сверки ———

// Слова, слепленные вместе: «LampLighter» — «Sky Knight», «TinyQuest3» — «Tiny Quest 3»,
// «RPGMaker» — «RPG Maker». Каталоги ищут по словам, и слитное название там не находится
function splitWords(raw) {
    return String(raw || '')
        .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
        .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2')
        .replace(/([A-Za-z])(\d)/g, '$1 $2')
        .replace(/\s{2,}/g, ' ')
        .trim();
}

// Хвост релиза в имени архива: «TinyQuest3 - English Release by Marlow», «… TL by Marlow»
const RELEASE_TAILS = [
    /[\s\-–—,:]+(?:english|eng|en|russian|rus|translated)\s+(?:release|translation|version|ver|edition|tl|patch)\b.*$/i,
    /[\s\-–—,:]+(?:release|translation|translated|tl|patch)\s+(?:by|from)\s+.+$/i,
];
function stripRelease(raw) {
    let t = String(raw || '');
    for (const re of RELEASE_TAILS) t = t.replace(re, '');
    return t.trim();
}

// Буквы и цифры любого письма — японские названия тоже сравниваются. Диакритику
// у латиницы снимаем («Pokémon» = «Pokemon»), японские знаки остаются целыми
const normTitle = (s) => String(s || '').normalize('NFKD').replace(/([a-z])\p{M}+/giu, '$1').normalize('NFKC')
    .toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// Сходство названий: 1 — совпали, 0 — ничего общего. Нужен, чтобы автопоиск не приписал
// игре чужие теги: поиск на непонятный запрос охотно отдаёт «что-то похожее»
function titleSimilarity(a, b) {
    const x = normTitle(a), y = normTitle(b);
    if (!x || !y) return 0;
    if (x === y) return 1;

    // Название игры часто короче названия на странице: «Clockwork Garden» против
    // «Clockwork Garden -The Inventor's Daughter and the Brass Fox». Для таких случаев
    // вхождение надёжнее Дайса, который штрафует за разницу в длине.
    const shorter = x.length <= y.length ? x : y;
    const longer = x.length <= y.length ? y : x;
    if (shorter.length >= 8 && longer.startsWith(shorter)) return 0.95;
    if (shorter.length >= 12 && longer.includes(shorter)) return 0.9;
    // Коэффициент Дайса по парам знаков: устойчив к перестановкам и мелким опечаткам
    const grams = (s) => {
        const m = new Map();
        const chars = [...s];
        for (let i = 0; i < chars.length - 1; i++) {
            const g = chars[i] + chars[i + 1];
            m.set(g, (m.get(g) || 0) + 1);
        }
        return m;
    };
    const gx = grams(x), gy = grams(y);
    let hits = 0;
    for (const [g, n] of gx) if (gy.has(g)) hits += Math.min(n, gy.get(g));
    const total = ([...x].length - 1) + ([...y].length - 1);
    return total > 0 ? (2 * hits) / total : 0;
}

// Под какими названиями искать игру и по каким проверять найденное. names — названия из
// разных мест: из самой игры (System.json), из имени папки (обычно это имя архива), из readme.
// Название, которое лишь начало другого («LampLighter» при «LampLighter TheGlassOrchard»),
// для проверки не годится: под него подходит и чужая «Lamp Lighter Quest». Искать по нему
// можно — после полного.
//   search — запросы по порядку: полные раньше коротких, слова раздельно раньше слитных
//   verify — с чем сверять найденное
// Названия, одинаковые без знаков, но с другими границами слов, — тоже запросы: «Grandpa-s Saga» с
// Steam и «Grandpas Saga» из папки для сверки одно, а каталог ищет по словам и находит только первое
const wordsOf = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function searchNames(names) {
    const all = [];
    const twins = [];
    for (const raw of names) {
        const t = cleanTitle(stripRelease(raw));
        if (normTitle(t).length < 3) continue;
        const same = all.find((x) => normTitle(x) === normTitle(t));
        if (!same) all.push(t);
        else if (wordsOf(same) !== wordsOf(t) && !twins.some((x) => wordsOf(x) === wordsOf(t))) twins.push(t);
    }
    const extendsOther = (a, b) => { const x = normTitle(a), y = normTitle(b); return x.length > y.length && x.startsWith(y); };
    const partial = (t) => all.some((o) => o !== t && extendsOther(o, t));
    const verify = all.filter((t) => !partial(t));
    const search = [];
    for (const t of [...verify, ...all.filter(partial)]) {
        const own = twins.filter((x) => normTitle(x) === normTitle(t));
        for (const v of [splitWords(t), t, ...own]) if (!search.includes(v)) search.push(v);
    }
    return { search, verify };
}

// Насколько найденное название подходит игре — лучшее совпадение с её названиями.
// Найденное сравниваем и целиком, и без подзаголовков и версий
function bestSimilarity(found, verify) {
    let best = 0;
    for (const name of verify) best = Math.max(best, titleSimilarity(name, found), titleSimilarity(name, cleanTitle(found)));
    return best;
}

module.exports = {
    DATE_STAMP, cleanTitle, tidyTitle, stripKeyHints, presentTitle, shownTitle, extractVersion,
    splitWords, stripRelease, normTitle, titleSimilarity, searchNames, bestSimilarity,
};
