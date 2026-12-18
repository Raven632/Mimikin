const path = require('path');
const { readGameText } = require('../utils/gameData.js');
const { pluginList } = require('../utils/gametext.js');

// Кадры «連番» (кадры-файлы) плагина PictureAnimation: из какой папки плагин игры их берёт и как считает номера.
// Стандартный плагин (Triacontane): кадр 0 — сама показанная картинка, кадр i — имя без последних цифр (столько, сколько
// цифр в числе кадров) и номер i, всё из img/pictures. Переделки меняют и то и другое: одна (Thornfield) берёт все кадры,
// и первый тоже, из img/pictureAnimations/ и считает от номера в имени (anff01 → anff01…anff30, а стандартное правило дало бы
// anff01, anff01…anff29); другие берут ширину номера из хвоста имени. Правило читаем из кода включённого плагина, который
// задаёт loadAnimationBitmap: последний в списке и действует. Код плагина только читаем как текст, не выполняем
const DEFAULT = Object.freeze({ dir: 'img/pictures/', rule: 'tail', all: false });
const PLUGIN_MAX = 2 * 1024 * 1024;   // байт на файл плагина: сборки всего кода игры в один файл (main.js) не читаем
const PLUGINS_MAX = 400;              // включённых плагинов: дальше не ищем

// Тело функции loadAnimationBitmap (до парной скобки) без комментариев; нет такой — null
function bodyOf(src) {
    const m = /(?:\.|\b)_?loadAnimationBitmap\s*=\s*function\s*\([^)]*\)\s*\{/.exec(src);
    if (!m) return null;
    let depth = 0;
    for (let i = m.index + m[0].length - 1; i < src.length && i < m.index + 20000; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}' && --depth === 0) return src.slice(m.index, i + 1).replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
    }
    return null;
}

// Правило по телу функции. Папка — строка «img/…/» в нём (или параметр плагина с такой папкой, если строки нет); все кадры из
// неё, и нулевой, — если массив кадров не начинается с картинки сцены («[this.bitmap]»), а цикл идёт с нуля; номер от числа
// в имени — разбор числа (parseInt) и прибавка номера кадра; ширина номера по хвосту имени — регулярка «\d+$» в коде
function ruleOf(body, params = {}) {
    if (!body) return null;
    const lit = /['"`](img\/[^'"`\s]+?\/)['"`]/.exec(body);
    let dir = lit ? lit[1] : null;
    if (!dir) for (const v of Object.values(params || {})) if (typeof v === 'string' && /^img\/[^/\s]+\/?$/.test(v.trim())) { dir = v.trim().replace(/\/?$/, '/'); break; }
    const loopVar = /for\s*\(\s*(?:var|let|const)?\s*([A-Za-z_$][\w$]*)\s*=\s*(\d+)\s*;/.exec(body);
    const all = !/\[\s*this\.bitmap\s*\]/.test(body) && !!loopVar && loopVar[2] === '0';
    const iv = loopVar ? loopVar[1].replace(/\$/g, '\\$') : 'i';
    const count = /parseInt\s*\(/.test(body) && new RegExp(`[\\w$\\])]\\s*\\+\\s*${iv}\\b(?!\\s*\\.)`).test(body);
    const suffix = /\\d\+\)?\$\//.test(body);
    return { dir: dir || DEFAULT.dir, rule: count ? 'count' : suffix ? 'suffix' : 'tail', all };
}

// Правило игры: { dir, rule, all }. Нет плагина, файл не читается, правило стандартное — DEFAULT
async function paCells(root) {
    let list;
    try { list = pluginList(await readGameText(root, path.join(root, 'js', 'plugins.js')))?.list; } catch { return DEFAULT; }
    let out = DEFAULT;
    for (const p of (Array.isArray(list) ? list : []).filter((x) => x && x.status === true && typeof x.name === 'string').slice(0, PLUGINS_MAX)) {
        const file = path.join(root, 'js', 'plugins', `${p.name}.js`);
        let src;
        try { src = await readGameText(root, file); } catch { continue; }
        if (src.length > PLUGIN_MAX || !src.includes('loadAnimationBitmap')) continue;
        const r = ruleOf(bodyOf(src), p.parameters);
        if (r) out = r;
    }
    return out.dir === DEFAULT.dir && out.rule === DEFAULT.rule && !out.all ? DEFAULT : Object.freeze(out);
}

// Имя кадра i (как имя картинки в команде: путь от img/pictures без расширения) или null — кадр и есть показанная картинка.
// rule — ответ paCells (нет — стандартный). Кадры из другой папки — через «../»: так их назвал бы и сам движок
function cellFile(rule, name, cells, i) {
    const r = rule || DEFAULT;
    if (!i && !r.all) return null;
    name = String(name ?? '');
    cells = Math.max(1, Math.round(Number(cells) || 1));
    const m = /^(.*?)(\d+)$/.exec(name);
    let file;
    if (r.rule === 'count' && m) file = m[1] + String(Number(m[2]) + i).padStart(m[2].length, '0');
    else if (r.rule === 'count') file = name + String(i).padStart(String(cells).length, '0');
    else if (r.rule === 'suffix' && m) file = m[1] + String(i).padStart(m[2].length, '0');
    else { const digits = String(cells).length; file = name.slice(0, Math.max(0, name.length - digits)) + String(i).padStart(digits, '0'); }
    return r.dir === DEFAULT.dir ? file : `${prefixOf(r)}${file}`;
}
// Приставка имён кадров из папки плагина: путь от img/pictures («../pictureAnimations/»)
const prefixOf = (rule) => `${path.posix.relative('img/pictures', String(rule.dir).replace(/\/+$/, ''))}/`;

module.exports = { paCells, cellFile, prefixOf, ruleOf, bodyOf, DEFAULT };
