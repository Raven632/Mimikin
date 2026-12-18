// Слова игры на языке интерфейса — для того, что Mimikin пишет сам, вне игры: названия состояния героини (heroineStats.js), место
// «Где остановился» и в подписях сейвов (saveprogress.js, saveCaption.js). Ни нейросети, ни служб перевода — только то, что уже
// есть, по порядку:
//   1. перевод игр: «Слова игры» (таблица terms — правка для этой игры, потом для всех) и готовые переводы строк (translations —
//      одна таблица на все игры, ключ — исходная строка: «星の村度», переведённое в одной игре, годится и другой);
//   2. наборы слов (data/terms: меню, фэнтези, JRPG);
//   3. короткий словарь известных слов, если его дал вызывающий (у чисел персонажа — statWords.json, names).
// Обрамление («[月の郵便局]星の村度», «★星の村度», «【村の記録】(128)探索回数») снимаем и ищем слово внутри; имя впереди
// («小雪：星の村度», «シズクの好感度») остаётся впереди — переводом, если он есть. Не нашлось — слова в ответе нет: показываем как в игре
const { lineTerm } = require('./terms.js');
const { displayText } = require('./gametext.js');

const LANGS = ['en', 'ru', 'de'];
const CJK = /[぀-ヿ㐀-鿿ｦ-ﾟ]/;
const MAX_TEXT = 48;
// Значки и стрелки по краям: «★星の村度», «シズクの好感度↓»
const MARKS = /^[★☆◆◇■□●○▼▽▲△♪♥♡・*＊※\s]+|[★☆◆◇■□●○▼▽▲△♪♥♡・*＊※↓↑→←\s]+$/gu;
// Те же значки, только впереди: номер и значок перед именем условия снимает peopleTl.bare, хвост («…♥») — часть названия
const LEAD_MARKS = /^[★☆◆◇■□●○▼▽▲△♪♥♡・*＊※\s]+/u;
// Ярлык группы впереди: «[月の郵便局]», «【村の記録】(128)», «<Ｓ>» — с числами в скобках за ним
const GROUP = /^(?:\s*[[【［〔<＜(（][^\]】］〕>＞)）]{1,16}[\]】］〕>＞)）])+[\s\d０-９]*/u;
// Имя впереди: «小雪：星の村度» — до двоеточия; «シズクの好感度» — имя катаканой и «の»
const HEAD_COLON = /^([^:：]{1,10})[:：]\s*(.+)$/u;
const HEAD_NO = /^([\p{sc=Katakana}ー]{2,10})の(.+)$/u;

const norm = (s) => String(s || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
// Перевод — одной строкой, без кодов окна; длинное или пустое не годится. max — у названий «Кто есть кто» свой: место до 60 знаков,
// условие до 80 (peopleTl.js), остальным — прежние 48
const tidy = (s, max = MAX_TEXT) => {
    const t = displayText(String(s || '')).replace(/\\[A-Za-z_]+\[[^\]]*\]/g, '').replace(/\\[{}!.|^<>$]/g, '').replace(/\s+/g, ' ').trim();
    return t && t.length <= max ? t : '';
};

// Что искать у строки: { head, core } — имя впереди (или '') и само слово без обрамления
function partsOf(src) {
    const s = norm(src).replace(GROUP, '').replace(MARKS, '').trim();
    const m = HEAD_COLON.exec(s) || HEAD_NO.exec(s);
    if (m && CJK.test(m[2])) return { head: m[1].trim(), core: m[2].replace(MARKS, '').trim() };
    return { head: '', core: s };
}

// Строки из базы по списку ключей — кусками: в SQLite не больше 999 подстановок
async function rowsOf(db, sql, keys, extra) {
    const out = [];
    for (let i = 0; i < keys.length; i += 300) {
        const part = keys.slice(i, i + 300);
        out.push(...await db.all(sql(part.map(() => '?').join(',')), [...extra, ...part]));
    }
    return out;
}

// Переводы из базы: Map(язык → Map(ключ → перевод)). Сначала правки «Слов игры» (своя игра сильнее общей), потом готовые строки
async function storedOf(gameId, keys, db, max = MAX_TEXT) {
    const out = new Map(LANGS.map((l) => [l, new Map()]));
    if (!keys.length) return out;
    const put = (lang, src, text) => {
        const t = tidy(text, max);
        const m = out.get(lang);
        if (t && m && !m.has(src) && t !== src) m.set(src, t);
    };
    try {
        const terms = await rowsOf(db, (q) => `SELECT game, lang, src, text FROM terms WHERE game IN (?, '') AND text != '' AND src IN (${q})`, keys, [String(gameId)]);
        terms.sort((a, b) => (a.game ? 0 : 1) - (b.game ? 0 : 1));
        for (const r of terms) put(r.lang, norm(r.src), r.text);
    } catch (e) {
        // Таблицы terms нет (старая база, тесты) — без «Слов игры»
    }
    try {
        const lines = await rowsOf(db, (q) => `SELECT src, lang, text FROM translations WHERE origin != 'failed' AND text != '' AND src IN (${q})`, keys, []);
        for (const r of lines) put(r.lang, norm(r.src), r.text);
    } catch (e) {
        // Нет таблицы или база занята — дальше по наборам
    }
    return out;
}

// strings — строки как в игре; known — { слово: { en, ru, de } } или null. Ответ — Map(строка → { en?, ru?, de? }) только для
// японских и китайских строк, у которых хоть что-то нашлось. any: true — и для латиницы и кириллицы («Кто есть кто»: английские места
// для ru и de, peopleTl.needsTl). Такие строки зовущий отбирает сам: иначе английское место у читателя en сменила бы чужая запись
// («SHOP» → «Shop»). max — предел длины перевода (tidy)
// db — здесь, а не вверху: хранилища моментов (utils/marks.js) тянут этот файл раньше, чем готова база
// partial: false — для мест: «城下町：宿屋» без перевода «城下町» не отдаём вовсе. Половина по-японски («城下町: Inn») хуже
// английской догадки целиком (mapEn, cachedEnglish), а у состояния героини имя впереди как в игре — обычное дело
async function uiWords(gameId, strings, { db = () => require('../db/database.js').get(), known = null, partial = true, any = false, max = MAX_TEXT } = {}) {
    const list = [...new Set((strings || []).filter((s) => typeof s === 'string' && (any ? /\p{L}/u.test(s) : CJK.test(s))))];
    const out = new Map();
    if (!list.length) return out;
    const parts = new Map(list.map((s) => [s, partsOf(s)]));
    const keys = [...new Set(list.flatMap((s) => [norm(s), parts.get(s).core, parts.get(s).head]).filter(Boolean))];
    // В базе ключ — строка как в игре; NFKC делает из «１» и «：» обычные, поэтому спрашиваем и так, и так
    const asked = [...new Set([...keys, ...list])];
    let stored;
    try { stored = await storedOf(gameId, asked, db(), max); } catch (e) { stored = new Map(LANGS.map((l) => [l, new Map()])); }
    const find = (key, lang) => stored.get(lang).get(key) || tidy(lineTerm(key, lang), max) || tidy(known?.[key]?.[lang], max) || '';
    for (const s of list) {
        const { head, core } = parts.get(s);
        const tr = {};
        for (const lang of LANGS) {
            const whole = find(norm(s), lang);
            if (whole) { tr[lang] = whole; continue; }
            // Целиком не нашлось — слово без обрамления и имени
            const word = core && core !== norm(s) ? find(core, lang) : '';
            if (!word) continue;
            const who = head && (find(head, lang) || (partial ? head : ''));
            if (head && !who) continue;
            tr[lang] = head ? `${who}: ${word}` : word;
        }
        if (Object.keys(tr).length) out.set(s, tr);
    }
    return out;
}

module.exports = { uiWords, partsOf, LANGS, GROUP, LEAD_MARKS, MAX_TEXT };
