// Что на самом деле лежит в картинке игры. Имя не всегда правда: под .rpgmvp и .png_ (и под .png) бывает JPEG — браузер
// показывает его как есть, и игра работает, а «размер из IHDR» у такого файла — мусор (у JPEG с Exif байты 16–23 дают
// 8×65810, и полноэкранная CG становилась «портретом»). Здесь — проверка, что начало файла — настоящий IHDR, размер JPEG
// по маркеру SOF (utils/jpegSize.js) и прозрачность PNG по блоку tRNS
const fsp = require('fs').promises;
const rpgCrypt = require('./rpgCrypt.js');
const { jpegSize } = require('./jpegSize.js');

// Больше не дочитываем: маркер SOF стоит до данных картинки, а Exif, профиль цвета и миниатюра — десятки килобайт
const JPEG_READ_MAX = 1024 * 1024;

// Поля IHDR (байты 24–28), какие PNG допускает: глубина 1–16, тип цвета 0/2/3/4/6, сжатие и фильтр 0, чересстрочность 0/1.
// У зашифрованного RPG Maker с ключом сложены только первые 16 байт — поля видны и без ключа. Начала короче — не судим
function ihdrOk(b) {
    if (b.length < 29) return true;
    return [1, 2, 4, 8, 16].includes(b[24]) && [0, 2, 3, 4, 6].includes(b[25]) && b[26] === 0 && b[27] === 0 && b[28] <= 1;
}

const isJpeg = (b) => !!b && b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

// Размер JPEG по началу файла (уже расшифрованному): { w, h } или null — маркера SOF в прочитанном нет
function jpegHead(b) {
    const s = jpegSize(b);
    return s.width && s.height ? { w: s.width, h: s.height } : null;
}

// Есть ли у PNG блок tRNS до данных картинки: у палитры это прозрачные цвета, у серого и RGB (типы 0 и 2) — цвет-ключ,
// который становится прозрачным. IHDR всегда первый и всегда 13 байт — следующий блок с 33-го байта; длины блоков у
// зашифрованного не сложены с ключом. null — до данных картинки не дочитали (блоки длиннее прочитанного)
function hasTrns(b) {
    for (let at = 33; at + 8 <= b.length;) {
        const type = b.subarray(at + 4, at + 8).toString('latin1');
        if (type === 'tRNS') return true;
        if (type === 'IDAT' || type === 'IEND') return false;
        at += 12 + b.readUInt32BE(at);
    }
    return null;
}

// Размер JPEG из файла, когда по началу его не узнать: у зашифрованного первые байты сложены с ключом (без ключа не видно
// ни подписи, ни длины первого блока), у простого .jpg Exif бывает длиннее прочитанного. keyHex — ключ игры
// (utils/gameData.js mediaKey); head — уже прочитанное начало. Ответ — { w, h, jpeg: true } или null (не JPEG, нет SOF)
async function jpegFileSize(file, keyHex, head = null) {
    const open = (buf) => rpgCrypt.decrypt(buf, keyHex);
    if (head) {
        const b = open(head);
        if (!isJpeg(b)) return null;
        const got = jpegHead(b);
        if (got) return { ...got, jpeg: true };
    }
    const fh = await fsp.open(file, 'r');
    try {
        const { size } = await fh.stat();
        const n = Math.min(size, JPEG_READ_MAX);
        const buf = Buffer.alloc(n);
        const { bytesRead } = await fh.read(buf, 0, n, 0);
        const b = open(buf.subarray(0, bytesRead));
        if (!isJpeg(b)) return null;
        const got = jpegHead(b);
        return got ? { ...got, jpeg: true } : null;
    } finally {
        await fh.close();
    }
}

module.exports = { ihdrOk, isJpeg, jpegHead, hasTrns, jpegFileSize, JPEG_READ_MAX };
