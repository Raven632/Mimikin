// «Файлы» в окне игры: только чтение папки игры — список по папкам, картинка, звук, ролик, текст. Ничего не пишем.
// Защита: путь собирается из сегментов (без «..», пустых и «\0»), потом realpath проверяется на выход за настоящую папку игры:
// ссылка, ведущая наружу, не открывается и в списке её нет. Сама папка игры бывает ссылкой (игры на другом диске) — это не выход.
// Закрытое: .env и ключи, сейвы (.rpgsave, save/) — в списке они видны, но смотреть их нельзя (locked)
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const gallery = require('./gallery.js');
const { mediaKey } = require('../utils/gameData.js');
const rpgCrypt = require('../utils/rpgCrypt.js');

const PAGE = 500;                    // записей папки за раз
const TEXT_MAX = 200 * 1024;         // сколько текста читаем
const MEDIA_MAX = 64 * 1024 * 1024;  // картинку и зашифрованный звук расшифровываем в памяти — больше не берём
const COUNT_DIRS = 200;              // число записей считаем у первых столько папок страницы: у тысячи папок это тысяча readdir

// Закрытые имена: и сам файл, и всё внутри такой папки
const LOCKED = /^(?:\.env.*|.*\.(?:pem|key|p12|pfx)|.*\.(?:rpgsave|rmmzsave|sav)|save|saves|_saves)$/i;

const EXT = {
    image: /\.(?:png|jpe?g|gif|webp|bmp|rpgmvp|(?:png|jpe?g|webp)_)$/i,
    audio: /\.(?:ogg|m4a|mp3|wav|flac|rpgmvo|rpgmvm|(?:ogg|m4a)_)$/i,
    video: /\.(?:mp4|webm|m4v|ogv)$/i,
    text: /\.(?:json|js|css|txt|md|html?|csv|tsv|xml|ya?ml|ini|log|cfg)$/i,
};
const kindOf = (name) => Object.keys(EXT).find((k) => EXT[k].test(name)) || '';
const AUDIO_TYPE = { ogg: 'audio/ogg', rpgmvo: 'audio/ogg', m4a: 'audio/mp4', rpgmvm: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac' };
const VIDEO_TYPE = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg' };
const extOf = (name) => name.split('.').pop().toLowerCase().replace(/_$/, '');

// Сегменты пути внутри игры; null — путь негодный
function segments(rel) {
    if (rel === '' || rel === undefined) return [];
    if (typeof rel !== 'string' || rel.length > 1000 || rel.includes('\0') || rel.includes('\\')) return null;
    const parts = rel.split('/');
    return parts.every((p) => p && p !== '.' && p !== '..' && Buffer.byteLength(p) <= 255) ? parts : null;
}

const inside = (root, abs) => abs === root || abs.startsWith(root + path.sep);

// Папка игры и путь внутри неё → { root, abs, st, parts } или { error: 'bad-path' | 'not-found' | 'locked' }
async function locate(gamesDir, id, rel) {
    const parts = segments(rel);
    if (!parts) return { error: 'bad-path' };
    let root;
    try { root = await fsp.realpath(path.join(gamesDir, id)); } catch { return { error: 'not-found' }; }
    let abs;
    try { abs = await fsp.realpath(path.join(root, ...parts)); } catch { return { error: 'not-found' }; }
    if (!inside(root, abs)) return { error: 'bad-path' };
    if (parts.some((p) => LOCKED.test(p))) return { error: 'locked', root, abs, parts };
    const st = await fsp.stat(abs).catch(() => null);
    return st ? { root, abs, st, parts } : { error: 'not-found' };
}

// Где у игры img и data (RPG Maker MV/MZ кладёт их в www/ или рядом): ключ шифрования читается оттуда, как в галерее
async function contentRoot(root) {
    for (const dir of [path.join(root, 'www'), root]) {
        if (await fsp.stat(path.join(dir, 'img')).then((s) => s.isDirectory(), () => false)) return dir;
    }
    return null;
}

// Страница папки: сначала папки, потом файлы, по имени без учёта регистра и с числами по величине (2 раньше 10)
async function list(gamesDir, id, rel, offset = 0) {
    const at = await locate(gamesDir, id, rel);
    if (at.error === 'locked' || at.error) return { error: at.error };
    if (!at.st.isDirectory()) return { error: 'not-dir' };
    const names = await fsp.readdir(at.abs, { withFileTypes: true });
    const rows = [];
    for (const d of names) {
        // Ссылка наружу в списке не нужна: открыть её всё равно нельзя
        const abs = path.join(at.abs, d.name);
        let st = null;
        if (d.isSymbolicLink()) {
            const real = await fsp.realpath(abs).catch(() => null);
            if (!real || !inside(at.root, real)) continue;
            st = await fsp.stat(real).catch(() => null);
        } else if (d.isDirectory() || d.isFile()) st = d.isFile() ? await fsp.stat(abs).catch(() => null) : { isDirectory: () => true };
        if (!st) continue;
        rows.push({ name: d.name, dir: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, abs });
    }
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    rows.sort((a, b) => (a.dir === b.dir ? collator.compare(a.name, b.name) : a.dir ? -1 : 1));
    const from = Math.max(0, Math.floor(Number(offset)) || 0);
    const page = rows.slice(from, from + PAGE);
    let counted = 0;
    const entries = [];
    for (const r of page) {
        const e = { name: r.name, type: r.dir ? 'dir' : 'file' };
        if (LOCKED.test(r.name)) e.locked = true;
        if (r.dir) {
            if (counted++ < COUNT_DIRS && !e.locked) e.count = await fsp.readdir(r.abs).then((x) => x.length, () => null);
        } else {
            e.size = r.size;
            const kind = e.locked ? '' : kindOf(r.name);
            if (kind) e.kind = kind;
        }
        entries.push(e);
    }
    return { dir: at.parts.join('/'), entries, total: rows.length, ...(from + PAGE < rows.length ? { next: from + PAGE } : {}) };
}

// Текст: первые 200 КБ; JSON, если он целиком влез и разобрался, — с отступами
async function text(gamesDir, id, rel) {
    const at = await locate(gamesDir, id, rel);
    if (at.error) return { error: at.error };
    const name = at.parts[at.parts.length - 1] || '';
    if (!at.st.isFile() || kindOf(name) !== 'text') return { error: 'unsupported' };
    const fh = await fsp.open(at.abs, 'r');
    try {
        const buf = Buffer.alloc(Math.min(at.st.size, TEXT_MAX));
        const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
        const head = buf.subarray(0, bytesRead);
        if (head.includes(0)) return { error: 'unsupported' };
        let body = head.toString('utf8').replace(/^﻿/, '');
        const truncated = at.st.size > TEXT_MAX;
        let pretty = false;
        if (!truncated && /\.json$/i.test(name)) {
            try { body = JSON.stringify(JSON.parse(body), null, 2); pretty = true; } catch { /* не JSON — как есть */ }
        }
        return { text: body, size: at.st.size, truncated, pretty };
    } finally { await fh.close(); }
}

// Файл для просмотра: { data, type } (картинка, расшифрованная; зашифрованный звук) или { file, type } (отдаёт sendFile, с Range)
async function media(gamesDir, id, rel) {
    const at = await locate(gamesDir, id, rel);
    if (at.error) return { error: at.error };
    const name = at.parts[at.parts.length - 1] || '';
    const kind = at.st.isFile() ? kindOf(name) : '';
    if (!kind || kind === 'text') return { error: 'unsupported' };
    if (kind === 'video') return { file: at.abs, type: VIDEO_TYPE[extOf(name)] };
    if (at.st.size > MEDIA_MAX) return { error: 'too-big' };
    const raw = await fsp.readFile(at.abs);
    const encrypted = rpgCrypt.headOf(raw) > 0;
    if (kind === 'audio' && !encrypted) return { file: at.abs, type: AUDIO_TYPE[extOf(name)] };
    const base = encrypted ? await contentRoot(at.root) : null;
    const data = encrypted ? gallery.decrypt(raw, base ? await mediaKey(base) : '') : raw;
    if (kind === 'audio') return { data, type: AUDIO_TYPE[extOf(name)] };
    // Тип — по содержимому: в репаках под именем .png бывает WebP
    const magic = data.subarray(0, 12).toString('latin1');
    const type = magic.startsWith('RIFF') && magic.endsWith('WEBP') ? 'image/webp'
        : magic.startsWith('GIF8') ? 'image/gif'
            : magic.startsWith('BM') ? 'image/bmp'
                : data[0] === 0xff && data[1] === 0xd8 ? 'image/jpeg' : 'image/png';
    return { data, type };
}

module.exports = { list, text, media, PAGE, TEXT_MAX };
