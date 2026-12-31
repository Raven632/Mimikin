// Проигрыватель Live2D из самой игры. Своего у библиотеки нет: рисовальщик Cubism Framework идёт под Live2D Open Software License,
// и открытому выпуску его возить нельзя (THIRD_PARTY_NOTICES.md), а ядро Cubism — под закрытой лицензией. Игра с Live2D везёт всё
// сама. Модели галереи и сцен играет её проигрыватель в рамке на адресе игр (api/src/rig/live2d.js, frontend rigFrame.js), а не
// страница библиотеки: файл из папки игры там получил бы вход владельца. Здесь — что грузить и в каком порядке. Два вида:
//   pld  — сборка pixi-live2d-display в игре (у Live2DInterfaceMZ это cubism4ForMZ.js): pixi → ядро → сборка, движок не нужен;
//   pl2d — плагин со своим рисовальщиком PIXI.Live2D (PictureLive2D): pixi → дополнения PIXI → движок → plugins.js → ядро → плагин.
// Код игры не исполняем: только читаем текст файлов. Правило общее для всех игр, без имён игр и плагинов
const fsp = require('fs').promises;
const path = require('path');
const { pluginEntries } = require('../utils/pluginEntries.js');
const { readAgain } = require('../utils/trouble.js');
const { scriptList, gamePixi, gameEngine, readText, PLUGIN_MIN } = require('./spineRuntime.js');

// Ядро игры: самое новое по MocVersion_NN в файле (найденное не по имени: у игр их несколько, старое лежит рядом и не
// грузится). Равные — больший файл. moc — в номерах формата moc3 (gallery.js, mocVersion): 30→1, 33→2, 40→3, 42→4, 50→5,
// дальше (60…) по порядку
const MOC_OF = { 30: 1, 33: 2, 40: 3, 42: 4, 50: 5 };
const mocOfText = (text) => Math.max(0, ...[...String(text).matchAll(/MocVersion_(\d+)/g)].map((m) => +m[1]).map((n) => MOC_OF[n] || (n > 50 ? 5 + Math.round((n - 50) / 10) : 0)));
// Самая новая версия Cubism, чьи модели ядро читает: MocVersion_50 → «5.0»
const cubismOfText = (text) => {
    const n = Math.max(0, ...[...String(text).matchAll(/MocVersion_(\d+)/g)].map((m) => +m[1]));
    return n ? `${Math.floor(n / 10)}.${n % 10}` : '';
};
async function live2dCore(root) {
    const cores = [];
    const walk = async (rel, depth) => {
        for (const e of await readAgain(rel, () => fsp.readdir(path.join(root, rel), { withFileTypes: true })).catch(() => [])) {
            const r = `${rel}/${e.name}`;
            if (e.isDirectory() && depth < 3) await walk(r, depth + 1);
            else if (e.isFile() && /^live2dcubismcore.*\.js$/i.test(e.name)) {
                try {
                    const text = await readAgain(r, () => fsp.readFile(path.join(root, r), 'latin1'));
                    cores.push({ rel: r, moc: mocOfText(text), size: text.length });
                } catch { /* нечитаемое ядро пропускаем */ }
            }
        }
    };
    await walk('js', 0);
    cores.sort((a, b) => b.moc - a.moc || b.size - a.size || (a.rel < b.rel ? -1 : 1));
    return cores[0] ? { rel: cores[0].rel, moc: cores[0].moc } : null;
}

// Сборка pixi-live2d-display (cubism4): модель Live2DModel, настройки Cubism4ModelSettings, ставится в PIXI.live2d (у сборок webpack —
// root["PIXI"]["live2d"]). Плагин игры, который сам читает параметры, — не сборка
function isPld(text) {
    return /\bLive2DModel\b/.test(text) && /\bCubism4ModelSettings\b/.test(text) && /PIXI\.live2d\b|\[\s*["']live2d["']\s*\]/.test(text);
}
// Версия сборки: «VERSION = "0.3.0"» в коде (у сборок с GitHub — «VERSION="v0.5.0-beta"») или шапка «pixi-live2d-display v0.4.0»
function pldVersion(text) {
    return /\bVERSION\s*=\s*["']v?(\d+\.\d+\.\d+[^"']*)["']/.exec(text)?.[1] || /pixi-live2d-display[^\n]{0,20}?v?(\d+\.\d+\.\d+)/i.exec(text.slice(0, 4096))?.[1] || '';
}
// Какой PIXI нужен сборке: 0.3 написана под PIXI 5, 0.4 — под 6, 0.5 — под 7. Не знаем — 0
function pldPixi(version) {
    const m = /^0\.(\d+)\./.exec(String(version || ''));
    return m ? ({ 3: 5, 4: 6, 5: 7 }[m[1]] || 0) : 0;
}
const major = (v) => Number(/^(\d+)\./.exec(String(v || ''))?.[1] || 0);

// Плагин со своим рисовальщиком: объявляет PIXI.Live2D и звено загрузчика PIXI, которое разбирает model3.json (FileReferences)
function isPl2d(text) {
    return /PIXI\.Live2D\s*=/.test(text) && /\bFileReferences\b/.test(text) && /\bregisterPlugin\b|\baddPixiMiddleware\b/.test(text);
}
// Параметры-списки из шапки плагина (@type string[], file[] …). Рамка ставит им [], иначе плагин сам начнёт грузить все модели игры
function listParams(text) {
    const out = new Set();
    for (const block of String(text).slice(0, 64 * 1024).match(/\/\*:[\s\S]*?\*\//g) || []) {
        for (const part of block.split(/@param\s+/).slice(1)) {
            const name = /^([^\n*]+)/.exec(part)?.[1].trim();
            const type = /@type\s+(\S+)/.exec(part.split(/\n\s*\*\s*@param\b/)[0])?.[1] || '';
            if (name && /\[\]$/.test(type)) out.add(name);
        }
    }
    return [...out];
}

// Дополнения PIXI из списка игры, которые грузятся до движка (у MV rpg_core.js без pixi-tilemap.js падает на загрузке)
const PIXI_ADDON = /^js\/libs\/pixi-(?:tilemap|picture)[\w.-]*\.js$/i;

// Проигрыватель для игры в папке root (корень с img/; у игр в www это www). need — самая новая версия moc моделей альбомов: ядро
// игры должно её читать. → { driver: 'pld'|'pl2d', scripts, plugin?, empty?, pixi, lib?, moc } или null.
// scripts — что грузить по порядку от root; plugin — имя плагина, перед ним рамка ставит его параметры из js/plugins.js
// (PluginManager.setParameters) с пустыми empty
async function find(root, need = 0) {
    const core = await live2dCore(root);
    if (!core || core.moc < need) return null;
    const scripts = await scriptList(root);
    const gp = await gamePixi(root, scripts);
    if (!gp) return null;

    const list = pluginEntries(await fsp.readFile(path.join(root, 'js', 'plugins.js'), 'utf8').catch(() => '')) || [];
    const enabled = list.filter((p) => p.status === true && typeof p.name === 'string' && p.name && !/[\\/]/.test(p.name) && !p.name.startsWith('.'));
    const texts = new Map();
    for (const p of enabled) texts.set(p.name, await readText(path.join(root, 'js', 'plugins', `${p.name}.js`)));

    // pl2d: включённый плагин с PIXI.Live2D; перед ним движок игры и plugins.js (плагину нужны PluginManager, Sprite_Picture…)
    const pl2d = [];
    for (const p of enabled) {
        const text = texts.get(p.name);
        if (!text || !isPl2d(text)) continue;
        const engine = await gameEngine(root, scripts);
        if (!engine.length) continue;
        const addons = scripts.filter((s) => PIXI_ADDON.test(s));
        pl2d.push({ driver: 'pl2d', scripts: [gp.rel, ...addons, ...engine, 'js/plugins.js', core.rel, `js/plugins/${p.name}.js`], plugin: p.name, empty: listParams(text) });
    }

    // pld: сборка в js/plugins или js/libs (сотни килобайт, как сам рантайм). Берём, только если она для PIXI той же версии, что у игры
    const pld = [];
    for (const dir of ['js/plugins', 'js/libs']) {
        const names = (await fsp.readdir(path.join(root, dir)).catch(() => [])).filter((n) => /\.js$/i.test(n)).sort();
        for (const name of names) {
            const st = await fsp.stat(path.join(root, dir, name)).catch(() => null);
            if (!st || !st.isFile() || st.size < PLUGIN_MIN) continue;
            const text = await readText(path.join(root, dir, name));
            if (!isPld(text)) continue;
            const version = pldVersion(text);
            const want = pldPixi(version);
            if (want && major(gp.version) && want !== major(gp.version)) continue;
            const rel = `${dir}/${name}`;
            const stem = name.replace(/\.js$/i, '');
            // Подключённая: включённый плагин с этим именем, страница игры или текст включённого плагина её зовёт
            const used = (dir === 'js/plugins' && enabled.some((p) => p.name === stem)) || scripts.some((s) => s.toLowerCase() === rel.toLowerCase()) || [...texts.values()].some((t) => t.includes(name));
            pld.push({ used, run: { driver: 'pld', scripts: [gp.rel, core.rel, rel], lib: version } });
        }
    }

    const best = pld.find((x) => x.used)?.run || pl2d[0] || pld[0]?.run || null;
    return best ? { ...best, pixi: gp.version, moc: core.moc } : null;
}

// По ревизии папки игры (routes/play.js, revOf): обновление игры кладёт другую папку — проигрыватель ищется заново. Ищем только по
// запросу рамки (GET /api/gallery/:id/rig-frame?kind=live2d), оглавление галереи не трогаем
const memo = new Map();
const MEMO_MAX = 64;
function runtimeFor(key, root, need = 0) {
    const k = `${key}\n${root}\n${need}`;
    let p = memo.get(k);
    if (p) return p;
    p = find(root, need).catch(() => null);
    memo.set(k, p);
    if (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value);
    return p;
}

module.exports = { find, runtimeFor, live2dCore, mocOfText, cubismOfText, isPld, pldVersion, pldPixi, isPl2d, listParams, major };
