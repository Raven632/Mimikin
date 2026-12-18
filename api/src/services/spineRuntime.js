// Проигрыватель Spine из самой игры. Своего рантайма Spine у библиотеки нет: у pixi-spine лицензия Spine Runtimes License, а не
// открытая, и раздавать его в открытом выпуске нельзя (THIRD_PARTY_NOTICES.md). Игра со Spine везёт его сама — pixi-spine рядом
// с pixi.js игры (js/libs) или внутри её плагина. Наборы галереи и врезки сцен играет он, в рамке на адресе игр
// (api/src/rig/spine.js, frontend spineFrame.js). Здесь — где он лежит, что грузить перед ним и какие версии наборов он читает.
// Код игры не исполняем: только читаем текст файлов. Правило общее для всех игр, без имён игр и плагинов
const fsp = require('fs').promises;
const path = require('path');
const { pluginEntries } = require('../utils/pluginEntries.js');

const PIXI_FILE = /^js\/libs\/pixi(?:\.min)?\.js$/i;
// Движок RPG Maker MZ / MV: rmmz_core.js… / rpg_core.js…. Порядок по умолчанию — как в main.js и index.html самих движков
const ENGINE_FILE = /^js\/(?:rmmz|rpg)_[a-z]+\.js$/i;
const ENGINE_MZ = ['core', 'managers', 'objects', 'scenes', 'sprites', 'windows'].map((n) => `js/rmmz_${n}.js`);
const ENGINE_MV = ['core', 'managers', 'objects', 'scenes', 'sprites', 'windows'].map((n) => `js/rpg_${n}.js`);
// Плагин со встроенным pixi-spine весит сотни килобайт (сам рантайм — от 400 КБ): плагины меньше не читаем — их у игры сотни
const PLUGIN_MIN = 100 * 1024;
// Больше этого файл не читаем целиком: pixi-spine со всеми версиями — около 1,2 МБ
const TEXT_MAX = 8 * 1024 * 1024;

// Путь из списка скриптов игры → «js/…» от папки игры: без «./», без ?версии и #; с «..» или адресом сайта — не наш
function cleanRel(src) {
    const s = String(src || '').trim().replace(/[?#].*$/, '').replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
    if (!s || /^[a-z]+:|^\/\//i.test(s) || s.startsWith('/') || s.split('/').includes('..')) return '';
    return s;
}

// Скрипты, которые грузит игра, по порядку: MZ — scriptUrls в js/main.js, MV — <script src> в index.html. Не разобрать — []
async function scriptList(root) {
    const main = await fsp.readFile(path.join(root, 'js', 'main.js'), 'utf8').catch(() => '');
    const m = /\bscriptUrls\s*=\s*\[([\s\S]*?)\]/.exec(main);
    if (m) return [...m[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map((x) => cleanRel(x[1])).filter(Boolean);
    const html = await fsp.readFile(path.join(root, 'index.html'), 'utf8').catch(() => '');
    return [...html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)].map((x) => cleanRel(x[1])).filter(Boolean);
}

// Текст — pixi-spine (любой ветки): пространство имён pixi_spine, ставится в PIXI.spine, внутри разбор скелетов JSON
function isRuntime(text) {
    return /\bSkeletonJson\b/.test(text) && /PIXI\.spine\s*=\s*pixi_spine\b|Object\.assign\(\s*(?:this\.)?PIXI\.spine\s*,\s*pixi_spine\s*\)/.test(text);
}

// Какие версии наборов читает рантайм — по его коду. Сборка на несколько версий (pixi-spine 3.x) выбирает разбор по
// detectSpineVersion и знает свои VER37…VER41. Одна версия: skins — массив (root.skins.length) — формат 3.8; skins — объект
// (for … in root.skins) — 3.7 и старее. binary — умеет ли .skel
function readsOf(text) {
    let reads = [];
    if (/\bdetectSpineVersion\b/.test(text)) {
        for (const [mark, v] of [['VER37', '3.7'], ['VER38', '3.8'], ['VER40', '4.0'], ['VER41', '4.1']]) if (new RegExp(`\\b${mark}\\b`).test(text)) reads.push(v);
    }
    if (!reads.length) {
        if (/\broot\.skins\.length\b/.test(text)) reads = ['3.8'];
        else if (/\bin\s+root\.skins\b/.test(text)) reads = ['3.7'];
    }
    return { reads, binary: /\bSkeletonBinary\b/.test(text) };
}

// «3.8.99», «4.1-from-4.2.43» → «3.8», «4.1»
const minorOf = (v) => /^(\d+\.\d+)/.exec(String(v || ''))?.[1] || '';

async function readText(file, min = 0) {
    const st = await fsp.stat(file).catch(() => null);
    if (!st || !st.isFile() || st.size < min || st.size > TEXT_MAX) return '';
    return fsp.readFile(file, 'utf8').catch(() => '');
}
const exists = (file) => fsp.stat(file).then((s) => s.isFile(), () => false);

// Рантайм для игры в папке root (корень с img/ — у игр в www это www). versions — версии наборов Spine игры: из нескольких
// кандидатов берём тот, что читает больше их. → { scripts, plugin?, pixi, reads, binary } или null (нет pixi или pixi-spine).
// scripts — что грузить по порядку от root; plugin — имя плагина со встроенным pixi-spine: перед ним рамка ставит его параметры
// из js/plugins.js (PluginManager.setParameters), без них такой плагин не стартует
// pixi.js игры: { rel, version } — из списка скриптов игры; список не разобрался (свой загрузчик) — лежащий на обычном месте.
// Нет — null. Версия — из шапки файла («pixi.js - v5.3.12»), не нашлась — ''
async function gamePixi(root, scripts) {
    const rel = (scripts || await scriptList(root)).find((s) => PIXI_FILE.test(s)) || ((await exists(path.join(root, 'js', 'libs', 'pixi.js'))) ? 'js/libs/pixi.js' : '');
    if (!rel) return null;
    const head = (await readText(path.join(root, rel))).slice(0, 4096);
    return { rel, version: /pixi\.js\s*-\s*v(\d+\.\d+\.\d+)/i.exec(head)?.[1] || '' };
}

// Движок RPG Maker игры по порядку: из её списка скриптов, иначе стандартный набор MZ или MV, если он весь на месте. Нет — []
async function gameEngine(root, scripts) {
    const engine = scripts.filter((s) => ENGINE_FILE.test(s));
    if (engine.length) return engine;
    for (const set of [ENGINE_MZ, ENGINE_MV]) {
        const have = await Promise.all(set.map((f) => exists(path.join(root, f))));
        if (have.every(Boolean)) return set;
    }
    return [];
}

async function find(root, versions = []) {
    const scripts = await scriptList(root);
    const gp = await gamePixi(root, scripts);
    if (!gp) return null;
    const pixi = gp.rel;
    const pixiVer = gp.version;

    // Включённые плагины игры: в их тексте ищем имя файла библиотеки (PictureSpine подключает js/libs/pixi-spine.js сам) и
    // встроенный рантайм
    const list = pluginEntries(await fsp.readFile(path.join(root, 'js', 'plugins.js'), 'utf8').catch(() => '')) || [];
    const enabled = list.filter((p) => p.status === true && typeof p.name === 'string' && p.name && !/[\\/]/.test(p.name) && !p.name.startsWith('.'));
    const texts = new Map();
    for (const p of enabled) texts.set(p.name, await readText(path.join(root, 'js', 'plugins', `${p.name}.js`)));

    const candidates = [];
    // 1. Рантайм внутри включённого плагина: перед ним — движок игры и plugins.js (плагину нужны Utils, PluginManager…)
    for (const p of enabled) {
        const text = texts.get(p.name);
        if (text.length < PLUGIN_MIN || !isRuntime(text)) continue;
        const engine = await gameEngine(root, scripts);
        if (!engine.length) continue;
        candidates.push({ scripts: [pixi, ...engine, 'js/plugins.js', `js/plugins/${p.name}.js`], plugin: p.name, ...readsOf(text) });
    }
    // 2. Отдельная библиотека js/libs/*spine*.js: подключённая (её зовёт включённый плагин или страница игры) — раньше запасной
    const libs = (await fsp.readdir(path.join(root, 'js', 'libs')).catch(() => [])).filter((n) => /spine/i.test(n) && /\.js$/i.test(n)).sort();
    const lib = [];
    for (const name of libs) {
        const text = await readText(path.join(root, 'js', 'libs', name));
        if (!isRuntime(text)) continue;
        const rel = `js/libs/${name}`;
        const used = scripts.some((s) => s.toLowerCase() === rel.toLowerCase()) || [...texts.values()].some((t) => t.includes(name));
        lib.push({ used, run: { scripts: [pixi, rel], ...readsOf(text) } });
    }
    candidates.push(...lib.filter((x) => x.used).map((x) => x.run), ...lib.filter((x) => !x.used).map((x) => x.run));
    if (!candidates.length) return null;

    // Один рантайм на рамку (в одной странице живёт один PIXI): первый из читающих больше всего наборов игры
    const want = versions.map(minorOf).filter(Boolean);
    const score = (c) => want.filter((v) => c.reads.includes(v)).length;
    const best = candidates.reduce((a, c) => (score(c) > score(a) ? c : a), candidates[0]);
    return { ...best, pixi: pixiVer };
}

// По ревизии папки игры (routes/play.js, revOf): обновление игры кладёт другую папку — рантайм ищется заново. Ищем только по
// запросу рамки (GET /api/gallery/:id/rig-frame), оглавление галереи не трогаем
const memo = new Map();
const MEMO_MAX = 64;
function runtimeFor(key, root, versions = []) {
    const k = `${key}\n${root}\n${[...new Set(versions)].sort().join(',')}`;
    let p = memo.get(k);
    if (p) return p;
    p = find(root, versions).catch(() => null);
    memo.set(k, p);
    if (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value);
    return p;
}

module.exports = { find, runtimeFor, scriptList, isRuntime, readsOf, minorOf, cleanRel, gamePixi, gameEngine, readText, exists, PLUGIN_MIN, TEXT_MAX };
