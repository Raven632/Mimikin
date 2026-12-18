// Таблицы языков в плагинах игры. Плагин держит имена и описания базы на нескольких языках в своём файле и по ходу игры
// пишет их в $dataItems и др. по номеру — поверх перевода из data/*.json, и в меню снова оригинал. ROC_MultiLanguage —
// languages/<язык>.json целиком как база (при запуске, новой игре и загрузке), CSV-таблицы «id, jp, en, cn, desc_jp…»
// (data/lang/*.csv: на карте, в меню, в бою). Поэтому перевод кладём и в таблицу (services/translate.js, overlayTable):
// той же строке — тот же перевод из общего словаря, по тексту, а не по номеру — номер у таблицы и базы может разойтись.
// Ключи (id, «hint_001»), заметки (note), реплики ROC (talks — их ищут по оригиналу) и разметку файла не трогаем: CSV тот же
// байт в байт, кроме переведённых ячеек. Здесь — без диска и сети
const { eachShown } = require('./gametext.js');

// ROC: ключ таблицы → файл базы, поля — как у data/*.json (gametext, DATABASE). Отряды плагин берёт только по имени — не трогаем
const ROC_BASE = { actors: 'Actors', classes: 'Classes', skills: 'Skills', items: 'Items', weapons: 'Weapons', armors: 'Armors', enemies: 'Enemies', states: 'States' };
const ROC_SYSTEM = ['elements', 'skillTypes', 'weaponTypes', 'armorTypes', 'equipTypes', 'terms'];

// Видимые строки таблицы ROC: visit(строка, set) — тем же обходом, что data/*.json
function eachRoc(obj, visit) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
    for (const [key, name] of Object.entries(ROC_BASE)) if (Array.isArray(obj[key])) eachShown(name, obj[key], visit);
    // Термины и типы лежат в таблице сверху — собираем их в «System» теми же массивами: set пишет прямо в таблицу
    const sys = {};
    for (const key of ROC_SYSTEM) if (obj[key] && typeof obj[key] === 'object') sys[key] = obj[key];
    eachShown('System', sys, visit);
}

const parseJson = (s) => { try { return JSON.parse(String(s).replace(/^﻿/, '')); } catch (e) { return null; } };

function rocStrings(raw) {
    const out = [];
    eachRoc(parseJson(raw), (s) => out.push(s));
    return out;
}

// tr(строка) → перевод для экрана или undefined. Ничего не перевелось — null (отдаём файл как есть)
function overlayRoc(raw, tr) {
    const obj = parseJson(raw);
    let changed = 0;
    eachRoc(obj, (s, set) => { const t = tr(s); if (t !== undefined) { set(t); changed++; } });
    return changed ? JSON.stringify(obj) : null;
}

// ---- CSV ----
// Столбец языка: «jp», «en», «desc_jp», «msg1_cn», «name_en», «profile_cn». Группа — что за поле, код — язык
const LANG_COL = /^(?:([a-z][a-z0-9]*)_)?(jp|ja|en|cn|zh|tw|tc|sc|ko|kr|th|ru|de|fr|es|pt|vi)$/;
const FAMILY = { jp: 'ja', ja: 'ja', cn: 'zh', zh: 'zh', tw: 'zh', tc: 'zh', sc: 'zh', ko: 'ko', kr: 'ko' };
const clean = (s) => String(s).replace(/^﻿/, '').trim();
// Как ячейку читает плагин: пробелы по краям срезает, «\n» буквами — перевод строки
const shownOf = (v) => clean(v).replace(/\\n/g, '\n');

// Ячейки с местом в тексте: { row, start, end, value }. Разбор — как у плагинов таблиц: кавычка открывает и закрывает где
// угодно, "" в кавычках — сама кавычка, перевод строки в кавычках — часть ячейки, «\r\n» и «\n» — конец строки
function csvCells(text) {
    const cells = [];
    let row = 0, start = 0, quoted = false, value = '';
    for (let i = 0; i <= text.length; i++) {
        const ch = text[i];
        if (i < text.length && ch === '"') {
            if (quoted && text[i + 1] === '"') { value += '"'; i++; } else quoted = !quoted;
            continue;
        }
        if (i === text.length || (!quoted && (ch === ',' || ch === '\n' || ch === '\r'))) {
            cells.push({ row, start, end: i, value });
            value = '';
            if (ch === '\r' && text[i + 1] === '\n') i++;
            if (ch === '\n' || (ch === '\r' && text[i] === '\n')) row++;
            start = i + 1;
            continue;
        }
        value += ch;
    }
    return cells;
}

// Таблица: части (у таблицы героев — «[actors]», «[classes]») со своей шапкой. Таблица языков — шапка с «id» и хотя бы двумя
// языками в одной группе; иначе это не наш вид (реплики Hendrix — «Original», реплики CSV-диалогов — без шапки) — null
function csvTable(text) {
    const rows = [];
    for (const c of csvCells(String(text))) (rows[c.row] ||= []).push(c);
    const parts = [];
    let head = null;
    for (const r of rows) {
        if (!r) continue;
        const first = clean(r[0].value);
        if (r.length === 1 && /^\[[^\]]*\]$/.test(first)) { head = null; continue; }
        if (r.length === 1 && !first) continue;
        if (!head) {
            const names = r.map((c) => clean(c.value).toLowerCase());
            const cols = names.map((n, index) => { const m = n.match(LANG_COL); return m ? { index, group: m[1] || '', code: m[2] } : null; }).filter(Boolean);
            const id = names.indexOf('id');
            const langs = new Map();
            for (const c of cols) (langs.get(c.group) || langs.set(c.group, new Set()).get(c.group)).add(c.code);
            head = { id, cols, rows: [], ok: id >= 0 && [...langs.values()].some((s) => s.size >= 2) };
            parts.push(head);
            continue;
        }
        if (r[head.id] && clean(r[head.id].value)) head.rows.push(r);
    }
    return parts.length && parts.every((p) => p.ok) ? parts : null;
}

// Ячейки столбцов языка code: { cell, text }
function* csvShown(parts, code) {
    for (const p of parts) {
        const at = p.cols.filter((c) => c.code === code).map((c) => c.index);
        for (const r of p.rows) for (const i of at) {
            const text = r[i] && shownOf(r[i].value);
            if (text) yield { cell: r[i], text };
        }
    }
}

// Язык оригинала таблицы: столбцы, больше всего строк которых есть в тексте игры (known); ни одной — по языку игры (source:
// 'ja', 'zh', null — английская). Не угадали — null: такую таблицу не трогаем
function csvSource(parts, known, source) {
    const codes = [...new Set(parts.flatMap((p) => p.cols.map((c) => c.code)))];
    let best = null, most = 0;
    for (const code of codes) {
        let n = 0;
        for (const x of csvShown(parts, code)) if (known(x.text)) n++;
        if (n > most) { most = n; best = code; }
    }
    if (best) return best;
    const want = source || 'en';
    return codes.find((c) => (FAMILY[c] || c) === want) || null;
}

// Перевод ячейки назад в CSV: перевод строки — как у оригинала ячейки («\n» буквами или настоящий в кавычках; у однострочной —
// пробел), запятая, кавычка и пробел по краям — в кавычках
function csvCell(t, raw) {
    const literal = /\\n/.test(raw);
    const real = /[\r\n]/.test(raw);
    let v = String(t).replace(/\r?\n/g, literal ? '\\n' : real ? '\n' : ' ');
    return /[",\r\n]/.test(v) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

function overlayCsv(text, tr, code) {
    text = String(text);
    const parts = csvTable(text);
    if (!parts) return null;
    const edits = [];
    for (const { cell, text: s } of csvShown(parts, code)) {
        const t = tr(s);
        if (t !== undefined) edits.push([cell.start, cell.end, csvCell(t, cell.value)]);
    }
    if (!edits.length) return null;
    let out = text;
    for (const [a, b, v] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + v + out.slice(b);
    return out;
}

// Какие файлы могут быть таблицами языков: по включённым плагинам и их параметрам, без имени игры. ROC_MultiLanguage — его
// languages/languages.list; CSV — путь «….csv», который называет код включённого плагина или его параметр (DestinationLang,
// csvPath). Таблица ли это на самом деле, решает её шапка (csvTable). list — $plugins из js/plugins.js, sources — Map(имя → код)
const CSV_LITERAL = /['"`]([^'"`\n]{1,120}\.csv)['"`]/gi;
function tableFiles(list, sources) {
    const out = { roc: false, csv: new Set() };
    // Путь внутри папки игры: без «..», корня, подстановок и адресов
    const ok = (rel) => !!rel && !/\.\.|^[\\/]|\$\{|^[a-z][a-z0-9+.-]*:/i.test(rel);
    for (const p of Array.isArray(list) ? list : []) {
        if (!p || p.status !== true || typeof p.name !== 'string') continue;
        if (p.name.split('/').pop() === 'ROC_MultiLanguage') out.roc = true;
        for (const m of String(sources?.get(p.name) || '').matchAll(CSV_LITERAL)) if (ok(m[1].replace(/^\.\//, ''))) out.csv.add(m[1].replace(/^\.\//, ''));
        for (const v of Object.values(p.parameters || {})) {
            const rel = typeof v === 'string' ? v.trim().replace(/^\.\//, '') : '';
            if (/^[^\n]{1,120}\.csv$/i.test(rel) && ok(rel)) out.csv.add(rel);
        }
    }
    return out;
}

module.exports = { tableFiles, eachRoc, rocStrings, overlayRoc, csvCells, csvTable, csvShown, csvSource, csvCell, overlayCsv, LANG_COL };
