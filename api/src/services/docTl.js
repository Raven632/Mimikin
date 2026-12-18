// Перевод памяток автора («はじめにお読みください.txt», управление, условия сцен, коды) в ⚙ «Подсказки» → «От автора» (rpg-fixes) на язык
// человека. Переводит только нейросеть: службы строк (DeepL и другие) ломают названия клавиш и цифры кодов. Нажимает и платит владелец
// (кнопка с ценой, как «Подписать» у чит-меню); людям отдаётся уже готовое. Перевод один на текст файла и язык — таблица doc_tl по
// отпечатку текста, а не по игре: одинаковая памятка в двух играх, повторное нажатие, файл, что не менялся, второй раз не оплачиваются.
// Из папки игры только читаем (utils/gameDocs.js); перевод лежит в базе. Читаем не больше DOC_MAX знаков файла — длиннее это
// обычно журнал или словарь; перевод такого файла помечен «переведено начало».
// Строка, в которой пропал код (число от трёх цифр), остаётся оригиналом: потерянная цифра замка хуже непереведённой строки
const crypto = require('crypto');
const dbService = require('../db/database.js');
const llm = require('./llm.js');
const spend = require('./spend.js');
const gameDocs = require('../utils/gameDocs.js');
const { secret } = require('../utils/secrets.js');
const { descLang } = require('./gameAbout.js');

const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u;
// Не на языке человека? Язык узнан — сравниваем. Не узнан: иероглифы и кана — переводим; короткая латиница (меньше 20 слов разбор
// по языкам не узнаёт) — почти всегда английский: английскому её не переводим, остальным — переводим
function needs(text, lang) {
    if (!text) return false;
    const l = descLang(text);
    if (l) return l !== lang;
    return CJK.test(text) || lang !== 'en';
}

const LANGS = ['ru', 'en', 'de'];
const DOC_MAX = 30000;
// Кусок: строки подряд, чтобы столбцы и списки остались целыми, а ответ той же длины легко проверить
const CHUNK_CHARS = 2500;
const CHUNK_LINES = 60;
// Подряд сбоев, после которых проход встаёт («занято»)
const FAILS_MAX = 3;
// Версия правил: сменили подсказку или проверки — старый перевод не считаем готовым (отпечаток другой)
const RULES = 1;
// Оценка, как у storeDesc.RATE: японский ≈ 1 токен на знак на входе и 1,1 на выходе, латиница и кириллица ≈ 0,3 и 0,5
const RATE = { base: 350, cjkIn: 1, latinIn: 0.3, cjkOut: 1.1, latinOut: 0.5, sec: 6 };

const deps = { translate: null, fetch: null, timeout: 0, backoff: null };
const translate = () => deps.translate || require('./translate.js');
const llmOf = () => llm.llmConfig(secret('llm'));
const jobs = new Map();       // игра → { lang, done, total, promise }
const lastError = new Map();  // игра → почему встал прошлый раз (key, quota, busy)

const CJK_ALL = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/gu;
const langOf = (l) => (LANGS.includes(l) ? l : 'en');
const srcOf = (text) => crypto.createHash('sha1').update(`${RULES}\n${text}`).digest('hex').slice(0, 20);
const rowOf = (src, lang) => dbService.get().get('SELECT text, skipped, cut, engine FROM doc_tl WHERE src = ? AND lang = ?', [src, lang]);

// Текст файла для перевода: первые DOC_MAX знаков по границе строки; cut — файл длиннее
function capped(text) {
    const t = String(text || '').replace(/\r\n?/g, '\n');
    if (t.length <= DOC_MAX) return { text: t, cut: false };
    const head = t.slice(0, DOC_MAX);
    const nl = head.lastIndexOf('\n');
    return { text: nl > DOC_MAX / 2 ? head.slice(0, nl) : head, cut: true };
}

// Числа от трёх цифр («4821», «４８２１» → «4821»): из них состоят коды замков. В переводе они могут быть с разделителем тысяч
const codesOf = (s) => String(s).normalize('NFKC').match(/\d{3,}/g) || [];
const flatDigits = (s) => String(s).normalize('NFKC').replace(/(?<=\d)[ ,. '](?=\d)/g, '');
function lineOk(src, out, lang) {
    if (typeof out !== 'string' || !out.trim()) return false;
    if (llm.REFUSAL.some((re) => re.test(out) && !re.test(src))) return false;
    // Иероглифы остаются только в скобках как оригинал термина: строка почти из них — не перевод
    const hanzi = (out.match(CJK_ALL) || []).length;
    if (hanzi && hanzi * 2 > (out.match(/\p{L}/gu) || []).length) return false;
    const flat = flatDigits(out);
    return codesOf(src).every((n) => flat.includes(n));
}

// Строки текста → куски [{ at: [номера строк], send: [строки без отступа] }]; пустые строки не шлём
function chunksOf(text) {
    const lines = text.split('\n');
    const out = [];
    let cur = null;
    let size = 0;
    lines.forEach((l, i) => {
        if (!l.trim()) return;
        if (cur && (cur.at.length >= CHUNK_LINES || size + l.length > CHUNK_CHARS)) cur = null;
        if (!cur) { cur = { at: [], send: [] }; out.push(cur); size = 0; }
        cur.at.push(i);
        cur.send.push(l.trim());
        size += l.length;
    });
    return { lines, chunks: out };
}

function systemPrompt(lang) {
    const name = llm.LANG_NAME[lang];
    return [
        `You translate the author's notes of a game (controls, how to play, scene conditions, codes, credits) into ${name}.`,
        'Input: a JSON object {"lines": ["…", …]} — consecutive lines of one text file.',
        'Output: only a JSON object {"lines": ["…", …]} with exactly as many lines as the input, line for line. Never merge, split, drop or reorder lines.',
        'Rules:',
        `- Faithful and complete, natural ${name}; never refuse or moralize; no summaries, notes or warnings.`,
        '- Numbers, codes, passwords, key and button names (Z, X, Shift, Enter, F12), file names, links and symbols stay exactly as written.',
        `- A game term is translated; its original may stay in brackets at the first mention only. Names of people and places${lang === 'ru' ? ' in Cyrillic' : ' romanized (Hepburn)'}.`,
        '- Never state or guess anyone\'s age.',
        '- Lines drawn from symbols (frames, ruled lines, ASCII art) stay as they are.',
    ].join('\n');
}

// ---- Цена --------------------------------------------------------------------------------------------------------------
function priceOf(chars, requests, c) {
    const cjk = (String(chars.sample || '').match(CJK_ALL) || []).length;
    const rest = chars.total - cjk;
    const prompt = Math.round(requests * RATE.base + cjk * RATE.cjkIn + rest * RATE.latinIn);
    const completion = Math.round(cjk * RATE.cjkOut + rest * RATE.latinOut);
    const { usd, sec } = llm.estimateAsk({ requests, prompt, cached: 0, completion, sec: RATE.sec }, c);
    const p = llm.priceOf(c);
    const peak = !!(p && llm.PRICES[c.model] && p.miss === llm.PRICES[c.model].miss);
    return { usd: usd ? usd[peak ? 1 : 0] : null, sec };
}

// Памятки автора игры, что надо перевести на lang: [{ rel, name, text, cut, src, row }]. row — готовый перевод, если есть
async function todoOf(game, lang, only = '') {
    const out = [];
    for (const f of await gameDocs.list(game)) {
        if (f.other || (only && f.rel !== only)) continue;
        const doc = await gameDocs.read(game, f.rel).catch(() => null);
        if (!doc) continue;
        const { text, cut } = capped(doc.text);
        if (!text.trim() || !needs(text, lang)) continue;
        const src = srcOf(text);
        out.push({ rel: f.rel, name: f.name, text, cut, src, row: await rowOf(src, lang) });
    }
    return out;
}

// Для панели → { docs: { rel: { need, done } }, state: 'idle' | 'running', done, total, price?, error? }. price ({ files, chars, usd, sec })
// и error — только владельцу, пока есть что переводить; reason 'no-engine' — ключа нейросети нет
async function state(game, lang, { owner = false } = {}) {
    lang = langOf(lang);
    const job = jobs.get(game);
    const mine = !!job && job.lang === lang;
    const out = { docs: {}, state: mine ? 'running' : 'idle', done: mine ? job.done : 0, total: mine ? job.total : 0 };
    const list = await todoOf(game, lang);
    for (const f of list) out.docs[f.rel] = { need: true, done: !!f.row };
    if (!owner) return out;
    const todo = list.filter((f) => !f.row);
    if (!todo.length && !mine) return out;
    const c = llmOf();
    if (!c) { out.reason = 'no-engine'; return out; }
    const chunks = todo.reduce((n, f) => n + chunksOf(f.text).chunks.length, 0);
    out.price = { files: todo.length, chars: todo.reduce((n, f) => n + f.text.length, 0), ...priceOf({ total: todo.reduce((n, f) => n + f.text.length, 0), sample: todo.map((f) => f.text).join('') }, chunks, c) };
    const err = !job && lastError.get(game);
    if (err) out.error = err;
    return out;
}

// ---- Ход ---------------------------------------------------------------------------------------------------------------
async function askChunk(chunk, lang, c, book) {
    for (let attempt = 0; attempt < 2; attempt++) {
        const r = await llm.askJSON({ system: systemPrompt(lang), user: { lines: chunk.send, answer_language: llm.LANG_NAME[lang] }, maxTokens: 4000 }, c,
            { fetch: deps.fetch || undefined, timeout: deps.timeout || undefined, backoff: deps.backoff || undefined }).catch(async (e) => { await book.add(e); throw e; });
        await book.add(r);
        const got = r.json?.lines;
        if (Array.isArray(got) && got.length === chunk.send.length) return got;
    }
    return null;
}

async function run(game, lang, list, c, job) {
    let fails = 0;
    let stop = '';
    for (const f of list) {
        if (stop) break;
        const { lines, chunks } = chunksOf(f.text);
        const out = [...lines];
        let skipped = 0;
        let sent = 0;
        const spent = job.book.row.usd;
        for (const chunk of chunks) {
            if (stop) break;
            let got = null;
            try {
                got = await askChunk(chunk, lang, c, job.book);
                fails = 0;
            } catch (e) {
                if (e.status === 401 || e.status === 403) stop = 'key';
                else if (e.status === 402 || e.quota) { stop = 'quota'; await translate().markExhausted('llm').catch(() => {}); } else if (++fails >= FAILS_MAX) stop = 'busy';
            }
            chunk.at.forEach((i, k) => {
                const o = got && lineOk(chunk.send[k], got[k], lang) ? String(got[k]).replace(/\s*\n\s*/g, ' ').trim() : null;
                if (o === null) skipped++;
                else out[i] = lines[i].match(/^\s*/)[0] + o;
            });
            sent += chunk.at.length;
            job.done++;
        }
        // Файл не дошёл до конца (ключ, деньги) — не пишем: половина перевода выглядела бы готовым. Не вышло ни строки — тоже:
        // иначе сбой сети остался бы «переводом» навсегда, а повторное нажатие нашло бы его готовым
        if (stop) break;
        if (sent && skipped >= sent) { stop = stop || 'busy'; break; }
        const usd = job.book.row.usd - spent;
        await dbService.get().run(`INSERT INTO doc_tl (src, lang, text, skipped, cut, engine, usd, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(src, lang) DO UPDATE SET text = excluded.text, skipped = excluded.skipped, cut = excluded.cut, engine = excluded.engine, usd = excluded.usd, at = excluded.at`,
        [f.src, lang, out.join('\n'), skipped, f.cut ? 1 : 0, c.model || 'llm', Number.isFinite(usd) ? usd : 0, Date.now()]);
    }
    if (stop) lastError.set(game, stop);
    console.log(`[Заметки автора] ${game}: ${stop ? `остановлено (${stop})` : `переведено файлов: ${list.length}`}`);
}

// Перевести то, что осталось (only — один файл). Фоном; ответ — как state владельца. Проход один на игру: второе нажатие в эти доли
// секунды не начнёт второй, платный
async function start(game, lang, { only = '' } = {}) {
    lang = langOf(lang);
    if (jobs.has(game)) return state(game, lang, { owner: true });
    const c = llmOf();
    if (!c) throw Object.assign(new Error('Нейросеть не настроена'), { status: 409, reason: 'no-engine' });
    const job = { lang, done: 0, total: 0 };
    jobs.set(game, job);
    let list;
    try {
        list = (await todoOf(game, lang, only)).filter((f) => !f.row);
    } catch (e) { jobs.delete(game); throw e; }
    if (!list.length) { jobs.delete(game); return state(game, lang, { owner: true }); }
    job.total = list.reduce((n, f) => n + chunksOf(f.text).chunks.length, 0);
    lastError.delete(game);
    const chunks = job.total;
    job.book = spend.tab({ kind: 'notes', game, model: c.model, est: priceOf({ total: list.reduce((n, f) => n + f.text.length, 0), sample: list.map((f) => f.text).join('') }, chunks, c).usd,
        pay: (usd) => translate().addCost('llm', usd) });
    job.promise = run(game, lang, list, c, job).catch((e) => { lastError.set(game, 'busy'); console.error(`[Заметки автора] ${game}:`, e.message); })
        .finally(() => { jobs.delete(game); return job.book.close(); });
    return state(game, lang, { owner: true });
}

// Готовый перевод файла для /doc: { text, skipped, cut, engine } или null. text — текст файла, как его отдаёт gameDocs.read
async function lookup(text, lang) {
    if (!LANGS.includes(lang)) return null;
    const c = capped(text);
    if (!c.text.trim()) return null;
    const row = await rowOf(srcOf(c.text), lang);
    return row ? { text: row.text, skipped: row.skipped, cut: !!row.cut, engine: row.engine } : null;
}

// Тестам: дождаться фонового прохода
const running = (game) => jobs.get(game)?.promise || Promise.resolve();

module.exports = { state, start, lookup, running, systemPrompt, lineOk, chunksOf, capped, deps, RATE, DOC_MAX };
