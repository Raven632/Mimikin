// Свои проигрыватели владельца (Настройки → «Разбор» → «Spine и Live2D»): запасные файлы PixiJS, pixi-spine, ядра Live2D и
// pixi-live2d-display. Библиотека их не везёт — у Spine и Live2D лицензии не открытые (THIRD_PARTY_NOTICES.md); владелец сам
// берёт их с официальных страниц. Порядок для анимации: проигрыватель игры → загруженный здесь → неподвижный кадр. В игру ничего
// не кладём («главное не меняй игру»): файлы лежат в GAMES_DIR/_media/.rig-libs/<sha256>.js, список — index.json там же.
// Вид файла определяем по тексту, файл не исполняем. Отдаёт его только сервер игр рамке проигрывателя (routes/rigFrame.js,
// /rig/lib) по ключу игры: на адресе библиотеки этот код получил бы её вход
const fsp = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const { isRuntime, readsOf, minorOf, gamePixi } = require('./spineRuntime.js');
const live2dRuntime = require('./live2dRuntime.js');

const SIZE_MAX = 8 * 1024 * 1024; // pixi-spine со всеми версиями — около 1,2 МБ, ядро Live2D — до 0,6 МБ
const COUNT_MAX = 24;
const SHA = /^[0-9a-f]{64}$/;

let dir = '';
// Список: читаем с диска один раз, дальше держим в памяти (пишет его только этот процесс)
let cache = null;
function setDependencies({ mediaDir }) { dir = path.join(mediaDir, '.rig-libs'); cache = null; }

// Имя только для показа: без путей и странных знаков
const cleanName = (name) => String(name || '').replace(/^.*[\\/]/, '').replace(/[^\w .+-]+/g, '').trim().slice(0, 120) || 'file.js';

// Что за файл — по тексту. → { kind, version, pixi, … } или { reason }: plugin — плагин игры (читает свои параметры), его рантайм
// без движка игры не встанет; unknown — ни один из четырёх видов.
// Ядро и сборку pixi-live2d-display узнаём раньше, чем плагин: сборку для RPG Maker могут обернуть кодом плагина со словами
// PluginManager, и отказ «это плагин» был бы непонятен. Не встанет такая без движка — рамка покажет неподвижный кадр, как без
// проигрывателя. pixi-spine внутри плагина (как PictureSpine) без движка не стартует — плагин проверяем раньше него. В PixiJS этих
// слов нет, ему порядок не важен
function kindOf(text) {
    const head = text.slice(0, 4096);
    const plugin = /\bPluginManager\s*\.\s*(?:parameters|setParameters|registerCommand)\b/.test(text);
    // Ядро Cubism: шапка Live2D, глобальное имя и версии moc, которые оно читает
    if (/Live2D Cubism Core/i.test(head) && /\bLive2DCubismCore\b/.test(text) && /MocVersion_\d+/.test(text)) {
        return { kind: 'core', version: live2dRuntime.cubismOfText(text), moc: live2dRuntime.mocOfText(text) };
    }
    if (live2dRuntime.isPld(text)) {
        const version = live2dRuntime.pldVersion(text);
        // Те же слова пишет и обычный плагин, который только зовёт сборку; у настоящей сборки в обёртке плагина есть своя версия
        if (version || !plugin) return { kind: 'l2d', version, pixi: live2dRuntime.pldPixi(version) };
    }
    if (plugin) return { reason: 'plugin' };
    if (isRuntime(text)) {
        // Для какого PIXI: шапка «pixi-spine - vN» (1 — PIXI 4, 2 — 5, 3 — 6, 4 — 7), иначе по API загрузчика
        const v = /pixi-spine\s*-\s*v(\d+\.\d+\.\d+)/i.exec(head)?.[1] || '';
        const pixi = { 1: 4, 2: 5, 3: 6, 4: 7 }[live2dRuntime.major(v)] || (/PIXI\.Loader\.registerPlugin/.test(text) ? 5 : /PIXI\.loaders\b/.test(text) ? 4 : 0);
        const { reads, binary } = readsOf(text);
        return { kind: 'spine', version: v, pixi, reads, binary };
    }
    const pv = /pixi\.js\s*-\s*v(\d+\.\d+\.\d+)/i.exec(head)?.[1];
    if (pv && /\bPIXI\b/.test(text)) return { kind: 'pixi', version: pv, pixi: live2dRuntime.major(pv) };
    return { reason: 'unknown' };
}

async function list() {
    if (cache) return cache;
    try {
        const d = JSON.parse(await fsp.readFile(path.join(dir, 'index.json'), 'utf8'));
        cache = Array.isArray(d?.libs) ? d.libs.filter((x) => x && SHA.test(x.sha256)) : [];
    } catch { cache = []; }
    return cache;
}
async function save(libs) {
    await fsp.mkdir(dir, { recursive: true });
    const tmp = path.join(dir, `index.json.${process.pid}.tmp`);
    await fsp.writeFile(tmp, JSON.stringify({ libs }, null, 1));
    await fsp.rename(tmp, path.join(dir, 'index.json'));
    cache = libs;
}

// Записи списка — по одной: две загрузки разом не должны потерять друг друга
let chain = Promise.resolve();
const queued = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

// Загрузить файл. → запись; отказ — исключение с reason: too-big, not-js, unknown, plugin, same, too-many
const add = (name, buf) => queued(() => addNow(name, buf));
async function addNow(name, buf) {
    const fail = (reason) => Object.assign(new Error(reason), { reason });
    if (!Buffer.isBuffer(buf) || !buf.length) throw fail('not-js');
    if (buf.length > SIZE_MAX) throw fail('too-big');
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { throw fail('not-js'); }
    if (text.includes('\0')) throw fail('not-js');
    const kind = kindOf(text);
    if (kind.reason) throw fail(kind.reason);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const libs = await list();
    if (libs.some((x) => x.sha256 === sha256)) throw fail('same');
    if (libs.length >= COUNT_MAX) throw fail('too-many');
    await fsp.mkdir(dir, { recursive: true });
    const file = path.join(dir, `${sha256}.js`);
    const tmp = `${file}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, buf);
    await fsp.rename(tmp, file);
    const entry = { sha256, name: cleanName(name), size: buf.length, ...kind, added: Date.now() };
    await save([...libs, entry]);
    return entry;
}

// Удалить. Это копия общедоступного файла — его можно скачать снова, поэтому без корзины. → true, если был
const remove = (sha) => queued(() => removeNow(sha));
async function removeNow(sha) {
    if (!SHA.test(String(sha))) return false;
    const libs = await list();
    if (!libs.some((x) => x.sha256 === sha)) return false;
    await save(libs.filter((x) => x.sha256 !== sha));
    await fsp.rm(path.join(dir, `${sha}.js`), { force: true });
    return true;
}

// Путь файла для сервера игр — только из списка
async function file(sha) {
    if (!SHA.test(String(sha))) return null;
    return (await list()).some((x) => x.sha256 === sha) ? path.join(dir, `${sha}.js`) : null;
}

const newest = (a, b) => String(b.version || '').localeCompare(String(a.version || ''), undefined, { numeric: true }) || b.added - a.added;
// PIXI нужного major: у игры, если её подходит, иначе загруженный. → строка пути игры, { lib: sha } или null
function pixiFor(want, gp, libs) {
    if (gp && (!want || live2dRuntime.major(gp.version) === want)) return { script: gp.rel, version: gp.version };
    const up = libs.filter((x) => x.kind === 'pixi' && (!want || x.pixi === want)).sort(newest)[0];
    return up ? { script: { lib: up.sha256 }, version: up.version } : null;
}

// Запасной проигрыватель Spine из загруженного для игры в root: pixi-spine, читающий больше версий наборов игры, и PIXI для него.
// → { scripts, reads, binary, pixi, spare: true } (формат как у spineRuntime.find) или null
async function spareSpine(root, versions = []) {
    const libs = await list();
    const spines = libs.filter((x) => x.kind === 'spine');
    if (!spines.length) return null;
    const gp = root ? await gamePixi(root).catch(() => null) : null;
    const want = versions.map(minorOf).filter(Boolean);
    const score = (x) => want.filter((v) => (x.reads || []).includes(v)).length;
    for (const sp of [...spines].sort((a, b) => score(b) - score(a) || newest(a, b))) {
        const px = pixiFor(sp.pixi, gp, libs);
        if (px) return { scripts: [px.script, { lib: sp.sha256 }], reads: sp.reads || [], binary: !!sp.binary, pixi: px.version, spare: true };
    }
    return null;
}

// Запасной проигрыватель Live2D (вид pld): загруженная сборка pixi-live2d-display, ядро (у игры, если читает модели, иначе
// загруженное) и PIXI для сборки. need — самая новая версия moc моделей. → { driver: 'pld', scripts, pixi, lib, moc, spare: true }
async function spareLive2D(root, need = 0) {
    const libs = await list();
    const builds = libs.filter((x) => x.kind === 'l2d').sort(newest);
    if (!builds.length) return null;
    const gp = root ? await gamePixi(root).catch(() => null) : null;
    const gc = root ? await live2dRuntime.live2dCore(root).catch(() => null) : null;
    const core = gc && gc.moc >= need ? { script: gc.rel, moc: gc.moc }
        : (() => { const up = libs.filter((x) => x.kind === 'core' && x.moc >= need).sort((a, b) => b.moc - a.moc || newest(a, b))[0]; return up ? { script: { lib: up.sha256 }, moc: up.moc } : null; })();
    if (!core) return null;
    for (const b of builds) {
        const px = pixiFor(b.pixi, gp, libs);
        if (px) return { driver: 'pld', scripts: [px.script, core.script, { lib: b.sha256 }], pixi: px.version, lib: b.version, moc: core.moc, spare: true };
    }
    return null;
}

module.exports = { setDependencies, kindOf, list, add, remove, file, spareSpine, spareLive2D, cleanName, SIZE_MAX, COUNT_MAX };
