// Текстовые файлы автора в папке игры (управление, подсказки, readme) — для пункта «Подсказки» в меню ⚙ игры. Из папки
// игры только читаем, ничего не пишем. Файл больше 200 КБ не берём: это не памятка, а лог или словарь.
// Кодировка у авторов разная: японские игры почти всегда в Shift_JIS, переводы и README.md — в UTF-8, изредка UTF-16 с меткой.
const fsp = require('fs').promises;
const path = require('path');
const { within } = require('./within.js');
const { GAMES_DIR, SYSTEM_DIRS } = require('../config/index.js');
const { isSafeSegment } = require('./validate.js');

const isGameId = (id) => isSafeSegment(id) && !id.startsWith('.') && !SYSTEM_DIRS.includes(id);

const MAX_BYTES = 200 * 1024;
const MAX_FILES = 12;
// Корень игры и один уровень вниз («readme/はじめに.txt»). Глубже — служебное
const MAX_DEPTH = 1;
const EXT = /\.(?:txt|md|text)$/i;
// Папки движка и ресурсов: в них лежат лицензии плагинов, реплики (text/message.txt) и данные, а не памятки автора
const SKIP_DIRS = /^(?:www|js|data|img|audio|movies|fonts|lib|libs|locales|node_modules|save|saves|_saves|gameupdate|text|steam_settings|\..*)$/i;
// Файлы-шум: лицензии и благодарности, журнал обновлений, настройки заплаток и Steam, словари
const SKIP_FILES = /licen[sc]e|credit|クレジット|thanks|謝辞|素材|更新|アップデート|update|changelog|patch|vocab|steam|depots|languages|sha\b|ofl\b|bundled/i;
// Что похоже на памятку для игрока — идёт первым
const USEFUL = /read\s*me|お読み|はじめ|初め|操作|説明|ヒント|攻略|遊び方|ルール|manual|guide|hint|how\s*to|control|keys|notes?|tl\s*notes/i;

// Байты → текст: метка UTF-16/UTF-8; иначе строгий UTF-8 (в Shift_JIS он почти никогда не сходится); иначе Shift_JIS
function decode(buf) {
    if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2));
    if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.subarray(2));
    if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return new TextDecoder('utf-8').decode(buf.subarray(3));
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { /* не UTF-8 */ }
    return new TextDecoder('shift_jis').decode(buf);
}

// README с таким началом — памятка заплатки перевода (её пишет переводчик, а не автор игры)
const PATCH_README = /patch|translat|翻訳|перевод|übersetz/i;
const isReadme = (name) => /read\s*me/i.test(name);

const folderOf = (game) => (isGameId(game) ? path.join(GAMES_DIR, game) : null);

// [{ rel, name, size, other }] — памятки автора, полезные первыми. rel — путь от папки игры с «/»
async function list(game, root = folderOf(game)) {
    if (!root) return [];
    const out = [];
    const walk = async (dir, depth) => {
        let items;
        try { items = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
        for (const it of items) {
            const full = path.join(dir, it.name);
            let st = null;
            // Игры в dev — символьные ссылки на прод: stat идёт по ссылке
            try { st = await fsp.stat(full); } catch { continue; }
            if (st.isDirectory()) {
                if (depth < MAX_DEPTH && !SKIP_DIRS.test(it.name)) await walk(full, depth + 1);
            } else if (st.isFile() && EXT.test(it.name) && !SKIP_FILES.test(it.name) && st.size > 0 && st.size <= MAX_BYTES) {
                // Ссылка наружу (readme.txt → /etc/passwd в архиве) в памятки не идёт
                if (!(await within(root, full))) continue;
                out.push({ rel: path.relative(root, full).split(path.sep).join('/'), name: it.name, size: st.size });
            }
        }
    };
    await walk(root, 0);
    // Читаем только начало README: заплатки (Apply Patch, translation tool) идут после памяток самой игры
    for (const f of out) {
        f.other = false;
        if (!isReadme(f.name)) continue;
        try {
            const fh = await fsp.open(path.join(root, f.rel), 'r');
            try {
                const buf = Buffer.alloc(Math.min(f.size, 1500));
                await fh.read(buf, 0, buf.length, 0);
                f.other = PATCH_README.test(decode(buf));
            } finally { await fh.close(); }
        } catch { /* не прочитался — считаем памяткой автора */ }
    }
    out.sort((a, b) => Number(a.other) - Number(b.other) || Number(USEFUL.test(b.name)) - Number(USEFUL.test(a.name)) || a.rel.localeCompare(b.rel));
    return out.slice(0, MAX_FILES);
}

// Текст одного файла из списка. Путь берём не из запроса, а ищем в списке: «..» и чужие файлы так не откроются
async function read(game, rel, root = folderOf(game)) {
    const hit = (await list(game, root)).find((f) => f.rel === rel);
    if (!hit) return null;
    const buf = await fsp.readFile(path.join(root, hit.rel));
    if (buf.length > MAX_BYTES) return null;
    return { name: hit.name, text: decode(buf).replace(/\r\n?/g, '\n') };
}

module.exports = { list, read, decode, MAX_BYTES };
