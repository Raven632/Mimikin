const fsp = require('fs').promises;
const path = require('path');
const zlib = require('zlib');

// Та же игра уже лежит в библиотеке? Сверяем список файлов архива (7zz l -slt: путь, размер, CRC) с папкой игры, не
// распаковывая архив. Опора на папки, а не на записанные отпечатки: так ловятся и игры, добавленные давно (их архивов уже нет),
// и ничего не устаревает, когда игру обновили, залатали или вернули прежнюю версию

const MIN_FILES = 20;      // меньше — мало, чтобы поручиться: лучше распаковать как раньше
const SAME_SHARE = 0.99;   // доля файлов с совпавшими путём и размером, с обеих сторон
const SMALL = 1024 * 1024; // у файлов не больше этого сверяем CRC: скрипты и данные — именно они меняются между версиями

const slash = (p) => String(p).replace(/\\/g, '/');
// Что игра правит сама и что не считается содержимым: сейвы, настройки, кэш проводника. Размер у них свой в каждой папке
const OWN = /(^|\/)(save|saves)\/|\.rpgsave$|\.rmmzsave$|(^|\/)(thumbs\.db|desktop\.ini|\.ds_store)$/i;

// Файлы архива под корнем игры: корень — там, где data/System.json (как у findGameFolder: www или папка с игрой).
// Путь внутри игры → { size, crc }. null — это не игра на MV/MZ (или без System.json)
function archiveFiles(entries) {
    const files = entries.filter((e) => !e.dir && e.path).map((e) => ({ ...e, path: slash(e.path) }));
    const roots = files.filter((e) => /(^|\/)data\/system\.json$/i.test(e.path)).map((e) => e.path.slice(0, e.path.length - 'data/System.json'.length));
    if (!roots.length) return null;
    // Несколько System.json (вложенные папки) — берём самый короткий путь: это корень игры
    const prefix = roots.sort((x, y) => x.length - y.length)[0];
    const out = new Map();
    for (const e of files) if (e.path.startsWith(prefix)) out.set(e.path.slice(prefix.length), e);
    return out;
}

async function diskFiles(root) {
    const out = new Map();
    const walk = async (dir, rel, depth) => {
        let items = [];
        try { items = await fsp.readdir(dir, { withFileTypes: true }); } catch (e) { return; }
        for (const item of items) {
            const full = path.join(dir, item.name);
            const name = rel ? `${rel}/${item.name}` : item.name;
            if (item.isDirectory() && depth < 12) { await walk(full, name, depth + 1); continue; }
            // Ссылка на файл — как файл
            const st = item.isFile() || item.isSymbolicLink() ? await fsp.stat(full).catch(() => null) : null;
            if (st?.isFile()) out.set(name, { size: st.size, full });
            else if (st?.isDirectory() && depth < 12) await walk(full, name, depth + 1);
        }
    };
    // В dev игры — ссылки на папки прода: идём по настоящему пути, пишем туда нигде и никогда
    await walk(await fsp.realpath(root).catch(() => root), '', 0);
    return out;
}

// Сумма размеров файлов игры в архиве — чтобы отобрать папки-кандидаты по размеру
function unpackedSize(entries) {
    const files = archiveFiles(entries);
    return files ? [...files.values()].reduce((sum, e) => sum + e.size, 0) : 0;
}

// true — это та же игра. Любая недоказанность (нет CRC, мало файлов, расхождение) — false: ошибка в эту сторону
// безопасна, игра просто распакуется как раньше
async function matchFolder(entries, folder) {
    const inArchive = archiveFiles(entries);
    if (!inArchive || inArchive.size < MIN_FILES) return false;
    const onDisk = await diskFiles(folder);
    if (onDisk.size < MIN_FILES) return false;
    // Один и тот же путь с другим размером — другая версия (хотфикс меняет несколько скриптов и карт, а их доля меньше 1% файлов):
    // допуск на «лишние» файлы с одной стороны этого не прикрывает
    for (const [name, e] of inArchive) {
        const d = onDisk.get(name);
        if (d && d.size !== e.size && !OWN.test(name)) return false;
    }
    const same = [...inArchive].filter(([name, e]) => onDisk.get(name)?.size === e.size);
    if (same.length < inArchive.size * SAME_SHARE || same.length < onDisk.size * SAME_SHARE) return false;
    let checked = 0;
    for (const [name, e] of same) {
        if (e.size === 0 || e.size > SMALL) continue;
        // Нет CRC (часть rar5, zip с AES) — не доказано
        if (!e.crc) return false;
        const buf = await fsp.readFile(onDisk.get(name).full).catch(() => null);
        if (!buf || zlib.crc32(buf) !== parseInt(e.crc, 16)) return false;
        checked++;
    }
    return checked > 0;
}

// Какая из игр библиотеки совпала с архивом: id или null. games — строки { id, size } (size 0 — ещё не посчитан в фоне)
async function findSame(entries, games, gamesDir) {
    const total = unpackedSize(entries);
    if (!total) return null;
    for (const g of games) {
        if (g.size && Math.abs(g.size - total) > total * 0.1) continue;
        if (await matchFolder(entries, path.join(gamesDir, g.id))) return g.id;
    }
    return null;
}

module.exports = { matchFolder, findSame, unpackedSize };
