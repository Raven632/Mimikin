// Позы, которые игра собирает кодом из деталей (папка вроде «img/<персонаж>/attack» — сотни прозрачных деталей на холсте
// во весь экран). Правильную стопку для каждого состояния персонажа знает только код игры, но порядок слоёв и приставки имён
// в нём записаны явно, и по ним можно собрать «стоячую» заготовку позы: тело, лицо, волосы, руки.
//
// Что читаем из плагинов (без запуска игры):
//   const LAYER_TYPE_BODY = 20; //body_            — приставка имён файла у слоя;
//   const POSE_ATTACK_FOLDERNAME = 'attack';       — папка позы;
//   case POSE_ATTACK: return this.getLayerLoadout_Attack();   — какой список слоёв у позы;
//   getLayerLoadout_Attack = function() { … [LAYER_TYPE_HAT, … LAYER_TYPE_BODY] … }  — слои сверху вниз (игра рисует с конца).
// Нет таких объявлений (другая игра, свой формат) — порядок по имени слоя: фиксированный список «задник, тело, ноги, … лицо,
// волосы, шапка, передний план»; слои, которых в нём нет, не берём, а меньше трёх известных слоёв — позы нет.
//
// Что есть: одна заготовка «как одет по умолчанию». Что нет: выражений, смены одежды, пятен и вторых персонажей в том виде,
// как их ставит состояние игры (это ~300 КБ её кода).

const fsp = require('fs').promises;
const path = require('path');
const { readGameText } = require('../utils/gameData.js');

// Плагин больше этого — не читаем (сборники в десятки мегабайт): код поз — сотни килобайт
const PLUGIN_MAX = 6 * 1024 * 1024;
// И все плагины вместе — не больше этого: код ищем строками по тексту, а у игр с сотней сборников это секунды на сборку
const CODE_MAX = 16 * 1024 * 1024;
// Слои-добавки: пятна, следы, пот, слёзы — на «чистой» заготовке их нет
const EXTRA_ID = /STRAY|WET|TOY|DROOL|SWEAT|STAIN|DIRT|TEAR/i;
const EXTRA_NAME = /^(?:stray|wet|toy[a-z]?|drool|sweat|stain|dirt|tears?)$/i;
// Копия-двойник «x_cen», «x_mosaic» — тот же рисунок, что у оригинала «x»: берём оригинал
const TWIN = new Set(['cen', 'mosaic']);
// Порядок слоёв по имени без объявлений в коде, снизу вверх
const SLOT_ORDER = [/^(?:back|rear|behind)/, /^(?:body|torso)$/, /^(?:legs?|foot|feet|thighs?)/, /^(?:hips?)$/, /^(?:chest|bust)/,
    /arms?$|^hands?$/, /^(?:head|face)$/, /^eyebrows?$/, /^eyes?$/, /^mouth$/, /^hair/, /^(?:hat|hood|cap)$/, /^(?:front|fore)/];

// Тексты всех плагинов игры одной строкой; нечитаемый файл пропускаем
async function pluginCode(root) {
    const dir = path.join(root, 'js', 'plugins');
    let names = [];
    try { names = (await fsp.readdir(dir)).filter((n) => /\.js$/i.test(n)).sort(); } catch { return ''; }
    const out = [];
    let total = 0;
    for (const n of names) {
        try {
            const size = (await fsp.stat(path.join(dir, n))).size;
            if (size > PLUGIN_MAX || total + size > CODE_MAX) continue;
            out.push(await readGameText(root, path.join(dir, n)));
            total += size;
        } catch { /* следующий */ }
    }
    return out.join('\n');
}

// Объявления из кода игры: приставки слоёв, папки поз, списки слоёв
function readDeclared(code) {
    const prefixOf = new Map();
    for (const m of code.matchAll(/\b(?:const|let|var)\s+(\w+)\s*=\s*\d+\s*;\s*\/\/\s*([A-Za-z0-9]+_)\s*$/gm)) prefixOf.set(m[1], m[2]);
    const folderOf = new Map();
    for (const m of code.matchAll(/\b(\w+?)_FOLDERNAME\s*=\s*['"]([^'"]+)['"]/g)) folderOf.set(m[1], m[2]);
    const fnOf = new Map();
    for (const m of code.matchAll(/\bcase\s+(\w+)\s*:\s*return\s+this\.(\w+)\s*\(\s*\)/g)) if (!fnOf.has(m[1])) fnOf.set(m[1], m[2]);
    const loadout = (fn) => {
        const at = code.search(new RegExp(`\\b${fn}\\s*=\\s*function\\s*\\(`));
        if (at < 0) return [];
        const open = code.indexOf('{', at);
        let depth = 0, end = open;
        for (; end < code.length; end++) {
            if (code[end] === '{') depth++;
            else if (code[end] === '}' && --depth === 0) break;
        }
        const ids = [];
        for (const m of code.slice(open, end).matchAll(/\b[A-Z][A-Z0-9_]+\b/g)) if (prefixOf.has(m[0]) && !ids.includes(m[0])) ids.push(m[0]);
        return ids;
    };
    return { prefixOf, folderOf, fnOf, loadout };
}

// Слова имени после приставки: «confident_smile_1» → слова confident, smile; числа отдельно; «mae1» — слово mae и число 1
function partsOf(rest) {
    const words = [], nums = [];
    for (const t of rest.split('_')) {
        const m = /^(.*?)(\d*)$/.exec(t);
        if (m[1]) words.push(m[1].toLowerCase());
        if (m[2]) nums.push(Number(m[2]));
    }
    return { words, nums };
}

// Сколько раз в коде встречается подстрока (без split: он на каждое слово строит массив из всех кусков кода)
function countIn(code, needle) {
    let n = 0;
    for (let at = code.indexOf(needle); at >= 0; at = code.indexOf(needle, at + needle.length)) n++;
    return n;
}

// Заготовки позы: dir — папка, files — [{ rel, name }] (name — имя без расширения), code — тексты плагинов игры.
// declared и freq — разбор кода и счёт слов, один на игру: у игры десятки папок поз, а код у всех один.
// Возвращает [{ layers: [{ rel, x, y }] }], слои снизу вверх
function poseFrames(dir, files, code, declared = readDeclared(code), freq = new Map()) {
    const folder = dir.split('/').pop();
    const pose = [...declared.folderOf].filter(([, f]) => f === folder).map(([k]) => k).find((k) => declared.fnOf.has(k));
    const ids = pose ? declared.loadout(declared.fnOf.get(pose)) : [];
    const lower = files.map((f) => ({ ...f, low: f.name.toLowerCase() }));
    // Слои сверху вниз: из кода игры или по имени
    let slots = [];
    if (ids.length >= 3) {
        const all = [...declared.prefixOf.values()].map((p) => p.toLowerCase());
        const seen = new Set();
        for (const id of ids) {
            const prefix = declared.prefixOf.get(id).toLowerCase();
            if (seen.has(prefix)) continue;
            seen.add(prefix);
            // Приставка длиннее: «hair_» не берёт файлы «hair_back_…», если «hair_back_» — отдельный слой
            const longer = all.filter((p) => p !== prefix && p.startsWith(prefix));
            slots.push({ id, prefix, extra: EXTRA_ID.test(id), cands: lower.filter((f) => f.low.startsWith(prefix) && !longer.some((p) => f.low.startsWith(p))) });
        }
    } else {
        const byWord = new Map();
        for (const f of lower) {
            const w = f.low.split('_')[0].replace(/\d+$/, '');
            if (!byWord.has(w)) byWord.set(w, []);
            byWord.get(w).push(f);
        }
        const found = [...byWord].map(([w, cands]) => ({ w, rank: SLOT_ORDER.findIndex((re) => re.test(w)), cands })).filter((s) => s.rank >= 0 && !EXTRA_NAME.test(s.w));
        if (found.length < 3 || !found.some((s) => SLOT_ORDER[1].test(s.w))) return [];
        slots = found.sort((a, b) => b.rank - a.rank || a.w.localeCompare(b.w)).map((s) => ({ id: s.w, prefix: `${s.w}_`, extra: false, cands: s.cands }));
    }
    slots = slots.filter((s) => !s.extra && s.cands.length);
    if (slots.length < 3) return [];
    // Слова и числа — у копии файла своего слоя: один файл бывает кандидатом двух слоёв с разной приставкой, общий объект
    // получил бы слова последнего из них
    for (const s of slots) s.cands = s.cands.map((f) => ({ ...f, ...partsOf(f.low.slice(f.low.startsWith(s.prefix) ? s.prefix.length : f.low.split('_')[0].length + 1)) }));
    // Слово из кода игры: чем чаще оно там в кавычках, тем «обычнее» вариант (нейтральное лицо встречается чаще «сердечек»)
    const seenIn = (w) => {
        if (!freq.has(w)) freq.set(w, countIn(code, `'${w}'`) + countIn(code, `"${w}"`));
        return freq.get(w);
    };
    const cost = (f) => f.words.filter((w) => TWIN.has(w)).length * 100 + f.words.length;
    const cmp = (votes) => (a, b) => {
        const ca = cost(a), cb = cost(b);
        if (ca !== cb) return ca - cb;
        const va = a.words.reduce((n, w) => n + (votes.get(w) || 0), 0), vb = b.words.reduce((n, w) => n + (votes.get(w) || 0), 0);
        if (va !== vb) return vb - va;
        const fa = a.words.reduce((n, w) => n + seenIn(w) + seenIn(`${w}${a.nums[0] ?? ''}`), 0), fb = b.words.reduce((n, w) => n + seenIn(w) + seenIn(`${w}${b.nums[0] ?? ''}`), 0);
        if (fa !== fb) return fb - fa;
        for (let i = 0; i < Math.max(a.nums.length, b.nums.length); i++) if ((a.nums[i] ?? 0) !== (b.nums[i] ?? 0)) return (a.nums[i] ?? 0) - (b.nums[i] ?? 0);
        return a.low.localeCompare(b.low);
    };
    const build = () => {
        let chosen = slots.map((s) => [...s.cands].sort(cmp(new Map()))[0]);
        // Согласие вариантов: слова, что выбрали у других слоёв («confident» у тела — и у бёдер), решают ничьи
        for (let round = 0; round < 2; round++) {
            const votes = new Map();
            for (const f of chosen) for (const w of f.words) votes.set(w, (votes.get(w) || 0) + 1);
            chosen = slots.map((s, i) => {
                const mine = new Map(votes);
                for (const w of chosen[i].words) mine.set(w, mine.get(w) - 1);
                return [...s.cands].sort(cmp(mine))[0];
            });
        }
        // Слои снизу вверх; нет двух одинаковых файлов
        return [...new Set(chosen.map((f) => f.rel))].reverse().map((rel) => ({ rel, x: 0, y: 0 }));
    };
    const layers = build();
    return layers.length >= 3 ? [{ layers }] : [];
}

module.exports = { poseFrames, readDeclared, pluginCode };
