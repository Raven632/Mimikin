// Разбор игры для перевода (services/translate.js, readGameText) — на диске. Большая игра разбирается 4–15 с, а ждут разбора и
// страница игры, и каждый её файл. В памяти разбор живёт 10 минут: после перезапуска сервера или перерыва игрока он шёл заново.
// Файл на игру — <папка>/<sha1 игры>.gz: строка заголовка (JSON: формат, версия кода, отпечаток папки игры), за ней
// gzip(v8.serialize(разбор)). v8, а не JSON: Map, Set и RegExp он хранит сам и читается вдвое быстрее (замер 11.11: 0,7 с против
// 1,5 с у Seven Keys). Заголовок не сошёлся или файл не читается — файла нет, разбор заново. Пишем через *.tmp и rename, как
// уменьшенные копии (utils/thumbs.js): оборванная запись не оставит половину файла. В папку игры не пишем ничего
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const v8 = require('v8');
const { promisify } = require('util');

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

// Меняется, когда меняется сам вид файла
const FORMAT = 1;
// Сколько всего места под разборы: большая игра — до 15 МБ (Seven Keys). Сверх — давние (по времени последнего открытия)
const MAX_BYTES = 512 * 1024 * 1024;
// *.tmp старше этого — от оборванной записи (перезапуск посреди записи). Моложе — может писаться сейчас
const TMP_MS = 10 * 60 * 1000;
// Папки картинок, звуков и видео: разбор берёт из них только имена (translate.js, fileNames — до шести папок вглубь)
const MEDIA = new Set(['img', 'audio', 'movies']);
const MEDIA_DEPTH = 6;
// Картинка, звук, видео — по расширению, и зашифрованные тоже. Остальное в этих папках (csv, json) — целиком: его может читать плагин
const MEDIA_EXT = /\.(?:png|jpe?g|gif|bmp|webp|svg|ico|ogg|m4a|mp3|wav|aac|flac|opus|midi?|webm|mp4|ogv|avi|mkv|mov|wmv|rpgmv[pom]|png_|jpe?g_|webp_|ogg_|m4a_|mp4_|webm_)$/i;
// Остальные папки игры — не глубже этого
const DEPTH = 12;

const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');
const nameOf = (id) => `${sha1(String(id))}.gz`;
const fileOf = (dir, id) => path.join(dir, nameOf(id));

// Файлы и модули, что они зовут через require('./…') и require('../…'), — по цепочке: новый помощник разбора попадёт в версию кода
// сам. Модули из node_modules и встроенные — нет: их версия — в версии Node
function requireChain(files) {
    const out = [];
    const seen = new Set();
    const add = (f) => {
        f = path.resolve(f);
        if (seen.has(f)) return;
        seen.add(f);
        out.push(f);
        let src = '';
        try { src = fs.readFileSync(f, 'utf8'); } catch (e) { return; }
        for (const m of src.matchAll(/require\(\s*['"](\.\.?\/[^'"]+)['"]\s*\)/g)) {
            try { add(require.resolve(path.resolve(path.dirname(f), m[1]))); } catch (e) { /* модуля нет — версия без него */ }
        }
    };
    for (const f of files) add(f);
    return out;
}

// Версия кода разбора: содержимое файлов, .json из папок (наборы слов, разметки картинок), версия v8 (вид v8.serialize) и FORMAT.
// Пути — от base: в dev и на сервере код лежит в разных местах
function codeKey(files, dirs = [], base = '/') {
    const h = crypto.createHash('sha1').update(`${FORMAT}\n${process.versions.v8}\n`);
    const all = [...files];
    for (const d of dirs) {
        const names = (() => { try { return fs.readdirSync(d).filter((f) => f.endsWith('.json')).sort(); } catch (e) { return []; } })();
        all.push(...names.map((f) => path.join(d, f)));
    }
    for (const f of [...new Set(all.map((f) => path.resolve(f)))].sort()) {
        let src = '';
        try { src = fs.readFileSync(f); } catch (e) { /* нет файла — так и запишем */ }
        h.update(`${path.relative(base, f)}\n${sha1(src)}\n`);
    }
    return h.digest('hex');
}

// Отпечаток папки игры (root — папка с data/ и js/): всё, что читает разбор, лежит под ней — data/*.json, js/plugins.js, плагины,
// файлы реплик и таблицы языков. Файл — путь, размер, время и inode (заменили копией с тем же временем — inode другой). Картинки,
// звуки и видео — только имена: их десятки тысяч, а разбор смотрит лишь на имена. Ярлык в этих папках — тоже имя, как у fileNames.
// base — где data/ (www/data или data): от него тоже зависит, что разбирается
async function treeKey(root, base = '') {
    const h = crypto.createHash('sha1').update(`${base}\n`);
    for (const e of await treeEntries(root)) h.update(`${e.join('\t')}\n`);
    return h.digest('hex');
}

async function treeEntries(root) {
    const out = [];
    const list = async (dir) => (await fsp.readdir(dir, { withFileTypes: true }).catch((e) => {
        if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return [];
        throw e;
    })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    // Ярлык в никуда, петля ярлыков, нет прав — разбор этот файл тоже не прочтёт: так и запишем. Сбой диска — отпечатка нет
    const stat = (p, rel) => fsp.stat(p).catch((e) => {
        if (!['ENOENT', 'ELOOP', 'EACCES', 'EPERM'].includes(e.code)) throw e;
        out.push(['?', rel, e.code]);
        return null;
    });
    // Как fileNames: в папку — по isDirectory (ярлык на папку — имя), не глубже MEDIA_DEPTH
    const media = async (dir, rel, depth) => {
        for (const e of await list(dir)) {
            const r = `${rel}/${e.name}`;
            if (e.isDirectory()) {
                out.push(['d', r]);
                if (depth < MEDIA_DEPTH) await media(path.join(dir, e.name), r, depth + 1);
                continue;
            }
            if (!e.isFile() || MEDIA_EXT.test(e.name)) { out.push(['n', r]); continue; }
            const st = await stat(path.join(dir, e.name), r);
            if (st) out.push(['f', r, st.size, st.mtimeMs, st.ino]);
        }
    };
    const walk = async (dir, rel, depth) => {
        for (const e of await list(dir)) {
            const p = path.join(dir, e.name);
            const r = rel ? `${rel}/${e.name}` : e.name;
            const st = await stat(p, r);
            if (!st) continue;
            if (st.isDirectory()) {
                out.push(['d', r]);
                if (!rel && MEDIA.has(e.name)) await media(p, r, 0);
                else if (depth < DEPTH) await walk(p, r, depth + 1);
                continue;
            }
            out.push(['f', r, st.size, st.mtimeMs, st.ino]);
        }
    };
    await walk(root, '', 0);
    return out;
}

// Разбор с диска (что положил write) или null. meta — { code, tree } (можно обещанием: отпечаток папки считается, пока читается файл).
// Не сошёлся или не читается — файл долой: следующий разбор положит новый
async function read(dir, id, meta) {
    const file = fileOf(dir, id);
    const buf = await fsp.readFile(file).catch(() => null);
    const want = await meta;
    // Отпечатка нет (сбой диска) — сверить не с чем, а файл, может, и годный: не трогаем
    if (!buf || !want?.tree) return null;
    try {
        const nl = buf.indexOf(10);
        if (nl < 0) throw new Error('нет заголовка');
        const head = JSON.parse(buf.subarray(0, nl).toString('utf8'));
        if (head.format !== FORMAT || head.id !== String(id) || head.code !== want.code || head.tree !== want.tree) {
            await remove(dir, id);
            return null;
        }
        return v8.deserialize(await gunzip(buf.subarray(nl + 1)));
    } catch (e) {
        console.warn(`[Перевод] ${id}: разбор на диске не читается — ${e.message}`);
        await remove(dir, id);
        return null;
    }
}

// Положить разбор. body сериализуется сразу, до первого await: разбор потом дополняют (textMaps, displaySet, reverse — там и
// обещание, которого v8 не сохранит), а в файл идёт таким, каким его собрал readGameText. Не сериализуется — бросает сразу
let seq = 0;
function write(dir, id, meta, body) {
    const raw = v8.serialize(body);
    const head = Buffer.from(`${JSON.stringify({ format: FORMAT, id: String(id), code: meta.code, tree: meta.tree })}\n`);
    return (async () => {
        const file = fileOf(dir, id);
        const tmp = `${file}.${process.pid}.${++seq}.tmp`;
        try {
            const gz = await gzip(raw);
            await fsp.mkdir(dir, { recursive: true });
            await fsp.writeFile(tmp, Buffer.concat([head, gz]));
            await fsp.rename(tmp, file);
            return file;
        } finally {
            await fsp.rm(tmp, { force: true }).catch(() => {});
        }
    })();
}

// Разбор открыли — время файла сейчас: чистка сверх предела убирает давно не открытые
const touch = (dir, id, now = new Date()) => fsp.utimes(fileOf(dir, id), now, now).catch(() => {});
const remove = (dir, id) => fsp.rm(fileOf(dir, id), { force: true }).catch(() => {});

// Чистка: разборы игр не из keep (корзина, полка; null — не знаем, не трогаем), *.tmp оборванных записей и давние сверх max.
// Сколько файлов убрано
async function prune(dir, { keep = null, max = MAX_BYTES, now = Date.now() } = {}) {
    const names = await fsp.readdir(dir).catch(() => []);
    const kept = keep && new Set([...keep].map(nameOf));
    const files = [];
    let removed = 0;
    const rm = async (p) => { await fsp.rm(p, { force: true }).catch(() => {}); removed++; };
    for (const n of names) {
        const p = path.join(dir, n);
        const st = await fsp.stat(p).catch(() => null);
        if (!st?.isFile()) continue;
        if (n.endsWith('.tmp')) { if (now - st.mtimeMs > TMP_MS) await rm(p); continue; }
        if (!n.endsWith('.gz')) continue;
        if (kept && !kept.has(n)) { await rm(p); continue; }
        files.push({ p, size: st.size, at: st.mtimeMs });
    }
    files.sort((a, b) => b.at - a.at);
    let total = 0;
    for (const f of files) {
        total += f.size;
        if (total > max) await rm(f.p);
    }
    return removed;
}

module.exports = { FORMAT, MAX_BYTES, MEDIA_EXT, nameOf, fileOf, requireChain, codeKey, treeKey, treeEntries, read, write, touch, remove, prune };
