// Зашифрованные архивы RPG Maker: .rgssad (XP) и .rgss2a (VX) — формат 1, .rgss3a (VX Ace) — формат 3. Читаем так же,
// как ядро (mkxp-z, src/crypto/rgssad.cpp), но только чтобы знать, где что лежит: сами файлы игре расшифровывает ядро.
// Серверу это нужно для загрузки по запросу (rgss/lazyIndex.js):
//   - у формата 1 заголовок стоит перед каждым файлом, и ядро при монтировании проходит их все по всему архиву. Диапазоны
//     заголовков страница получает заранее одним ответом (pre), иначе архив на 2 ГБ скачивался бы почти весь до титула;
//   - у формата 3 таблица лежит в начале — pre это она одна;
//   - имена и места файлов внутри — для стартового набора, фоновой догрузки и списков «что нужно карте».
// Архив чужой: каждую длину проверяем, испорченный дальше испорченного места не читаем (partial), исключений наружу нет.
// Только чтение; без зависимостей.
const fs = require('fs');
const fsp = fs.promises;

const HEAD = Buffer.from('RGSSAD\0', 'latin1');
const V1_MAGIC = 0xDEADCAFE;
// У ядра буфер имени — 512 байт: имя длиннее ядро прочесть не может, и такой архив мы дальше не разбираем
const NAME_MAX = 511;
// O_NONBLOCK: канал вместо файла не повесит открытие; O_NOFOLLOW — ссылку не открываем
const OPEN_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);

// Следующее значение ключа: magic * 7 + 3 по модулю 2^32 (у формата 1 — после каждого поля и каждого байта имени,
// у данных обоих форматов — после каждых 4 байт)
const advance = (m) => (Math.imul(m, 7) + 3) >>> 0;

// Чтение через окно: заголовки формата 1 идут вразброс, но мелкие файлы лежат рядом — одно чтение окна берёт несколько
// заголовков сразу. Окно небольшое: у крупных файлов на каждый заголовок всё равно своё чтение, и 64 КБ на 40 байт
// заголовка у архива в 20 тыс. файлов — это 1,3 ГБ чтения вместо 160 МБ
function windowed(fh, size, win = 8 * 1024) {
    let start = 0;
    let buf = null;
    return async (pos, len) => {
        if (pos < 0 || pos >= size || len <= 0) return Buffer.alloc(0);
        const want = Math.min(len, size - pos);
        if (!buf || pos < start || pos + want > start + buf.length) {
            const n = Math.min(Math.max(win, want), size - pos);
            const b = Buffer.allocUnsafe(n);
            const { bytesRead } = await fh.read(b, 0, n, pos);
            buf = b.subarray(0, bytesRead);
            start = pos;
        }
        return buf.subarray(pos - start, Math.min(pos - start + want, buf.length));
    };
}

// Имя внутри архива: байты как есть в UTF-8 (так их отдаёт PhysFS), «\» → «/», как у ядра
const nameOf = (buf) => buf.toString('utf8').replace(/\\/g, '/');

// Оглавление архива: { ver: 1 | 3, size, entries: [{ name, off, size, magic }], pre: [[смещение, длина]], preData, partial }.
// pre — что ядро прочтёт из архива при монтировании (заголовки или таблица), по возрастанию, без пересечений; preData — их
// байты подряд (собраны тем же обходом: второй проход по 20 тыс. заголовков стоил бы ещё секунды).
// partial — дальше какого-то места не разобрали (испорченный архив, срок deadline, больше maxEntries): тогда остаток ядро
// дочитает по сети само, как без подсказки. Не архив RGSS — null
async function readIndex(file, { deadline = Infinity, maxEntries = 500000 } = {}) {
    let fh;
    try {
        fh = await fsp.open(file, OPEN_FLAGS);
        const st = await fh.stat();
        if (!st.isFile()) return null;
        const at = windowed(fh, st.size);
        const head = await at(0, 8);
        if (head.length < 8 || !head.subarray(0, 7).equals(HEAD)) return null;
        const ver = head[7];
        if (ver === 1) return { ver, size: st.size, ...await walkV1(at, st.size, deadline, maxEntries) };
        if (ver === 3) return { ver, size: st.size, ...await walkV3(at, st.size, deadline, maxEntries) };
        return null;
    } catch {
        return null;
    } finally {
        await fh?.close().catch(() => {});
    }
}

// Формат 1 (rgssad.cpp, RGSS_openArchive): за 8 байтами заголовка подряд записи «длина имени, имя, размер, данные»; длина,
// каждый байт имени и размер XOR с ключом, который сдвигается после каждого из них. Ядро читает запись за записью до конца файла
async function walkV1(at, size, deadline, maxEntries) {
    const entries = [];
    const pre = [[0, 8]];
    const data = [Buffer.from(await at(0, 8))];
    let partial = false;
    let pos = 8;
    let magic = V1_MAGIC;
    while (pos < size) {
        if (entries.length >= maxEntries || Date.now() > deadline) { partial = true; break; }
        const h = await at(pos, 4 + NAME_MAX + 4);
        // Хвост короче 4 байт ядро тоже попробует прочесть — пусть он будет в подсказке
        if (h.length < 4) { pre.push([pos, h.length]); data.push(Buffer.from(h)); break; }
        const nameLen = (h.readUInt32LE(0) ^ magic) >>> 0;
        magic = advance(magic);
        if (nameLen > NAME_MAX || 8 + nameLen > h.length) { partial = true; pre.push([pos, h.length]); data.push(Buffer.from(h)); break; }
        const name = Buffer.allocUnsafe(nameLen);
        for (let i = 0; i < nameLen; i++) {
            name[i] = h[4 + i] ^ (magic & 0xff);
            magic = advance(magic);
        }
        const len = (h.readUInt32LE(4 + nameLen) ^ magic) >>> 0;
        magic = advance(magic);
        const off = pos + 8 + nameLen;
        entries.push({ name: nameOf(name), off, size: len, magic });
        pre.push([pos, 8 + nameLen]);
        data.push(Buffer.from(h.subarray(0, 8 + nameLen)));
        pos = off + len;
    }
    // Размер записи за концом файла — архив обрезан: что ядро сделает дальше, не знаем
    if (pos > size) partial = true;
    // Подряд идущие заголовки (между ними пустые файлы) — одним диапазоном: байты у них и так подряд
    return { entries, pre: merge(pre), preData: Buffer.concat(data), partial };
}

// Формат 3 (rgssad.cpp, RGSS3_openArchive): ключ = байты 8..11 * 9 + 3, дальше таблица записей по 16 байт + имя, все поля
// XOR с ключом, байты имени — с байтом ключа по кругу; нулевое смещение — конец таблицы (ядро читает и его)
async function walkV3(at, size, deadline, maxEntries) {
    const entries = [];
    const k = await at(8, 4);
    if (k.length < 4) return { entries, pre: [[0, Math.min(size, 12)]], preData: Buffer.from(await at(0, Math.min(size, 12))), partial: true };
    const key = (Math.imul(k.readUInt32LE(0), 9) + 3) >>> 0;
    let partial = false;
    let pos = 12;
    for (;;) {
        if (entries.length >= maxEntries || Date.now() > deadline) { partial = true; break; }
        const h = await at(pos, 16 + NAME_MAX);
        if (h.length < 4) { partial = true; pos += h.length; break; }
        const off = (h.readUInt32LE(0) ^ key) >>> 0;
        if (off === 0) { pos += 4; break; }
        if (h.length < 16) { partial = true; pos += h.length; break; }
        const len = (h.readUInt32LE(4) ^ key) >>> 0;
        const magic = (h.readUInt32LE(8) ^ key) >>> 0;
        const nameLen = (h.readUInt32LE(12) ^ key) >>> 0;
        if (nameLen > NAME_MAX || 16 + nameLen > h.length) { partial = true; pos += h.length; break; }
        const name = Buffer.allocUnsafe(nameLen);
        for (let i = 0; i < nameLen; i++) name[i] = h[16 + i] ^ ((key >>> (8 * (i % 4))) & 0xff);
        entries.push({ name: nameOf(name), off, size: len, magic });
        pos += 16 + nameLen;
    }
    const end = Math.min(pos, size);
    return { entries, pre: [[0, end]], preData: Buffer.from(await at(0, end)), partial };
}

// Стык в стык — в один диапазон (порядок и байты не меняются: preData остаётся верной)
function merge(ranges) {
    const out = [];
    for (const [off, len] of ranges) {
        if (len <= 0) continue;
        const last = out[out.length - 1];
        if (last && off === last[0] + last[1]) last[1] += len;
        else out.push([off, len]);
    }
    return out;
}

// Расшифровать данные записи (оба формата одинаково, RGSS_ioRead): каждые 4 байта XOR с ключом записи, ключ сдвигается
// после каждых 4 байт; хвост короче 4 байт — с младшими байтами ключа. buf — данные с начала записи
function decrypt(buf, magic) {
    const out = Buffer.allocUnsafe(buf.length);
    let m = magic >>> 0;
    for (let i = 0; i < buf.length; i += 4) {
        for (let k = 0; k < 4 && i + k < buf.length; k++) out[i + k] = buf[i + k] ^ ((m >>> (8 * k)) & 0xff);
        m = advance(m);
    }
    return out;
}

// Файл из архива расшифрованным (карты, Tilesets, System — их разбирает сервер); больше max — null
async function readEntry(file, entry, max = 8 * 1024 * 1024) {
    if (!entry || entry.size > max) return null;
    let fh;
    try {
        fh = await fsp.open(file, OPEN_FLAGS);
        const buf = Buffer.alloc(entry.size);
        const { bytesRead } = await fh.read(buf, 0, entry.size, entry.off);
        return bytesRead === entry.size ? decrypt(buf, entry.magic) : null;
    } catch {
        return null;
    } finally {
        await fh?.close().catch(() => {});
    }
}

module.exports = { readIndex, readEntry, decrypt, merge, advance, V1_MAGIC, NAME_MAX };
