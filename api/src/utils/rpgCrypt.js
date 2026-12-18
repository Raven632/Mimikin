// Зашифрованные картинки и звуки RPG Maker MV/MZ (.rpgmvp, .png_, .rpgmvo, .ogg_ …). Шифр один: заголовок, потом начало файла,
// сложенное по XOR с ключом, дальше файл как есть. Видов два, различаются заголовком:
//   RPGM — штатный: 16 байт «RPGMV…», сложены первые 16 байт, ключ — 16 байт из System.json (encryptionKey)
//   ART  — плагин «Art Encrypter» (Arthran, бесплатная версия; так зашифрована Cobalt Reach): 32 байта
//          «ART\0ENCRYPTER100FREE\0VERSION\0\0\0\0», сложены первые 32 байта, ключ — MD5 от encryptionKey и тот же MD5 задом
//          наперёд. Штатный Decrypter игра подменяет своим, и без этого вида в галерее у такой игры нет ни одной картинки
// Платная версия плагина пишет другой заголовок — её не знаем, такой файл остаётся как есть
const crypto = require('crypto');

const ART = Buffer.from('ART\0ENCRYPTER100FREE\0VERSION\0\0\0\0', 'latin1');
// Первые 16 байт любого PNG: подпись и начало блока IHDR
const PNG_HEAD = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

// Длина заголовка — она же сколько байт за ним сложено с ключом; 0 — файл не зашифрован
function headOf(buf) {
    if (!buf || buf.length < 4) return 0;
    if (buf.subarray(0, 4).toString('latin1') === 'RPGM') return 16;
    return buf.length >= ART.length && buf.subarray(0, ART.length).equals(ART) ? 32 : 0;
}

const bytesOf = (hex) => (hex || '').match(/../g)?.map((x) => parseInt(x, 16)) || [];
const halves = (k) => Buffer.concat([k, Buffer.from(k).reverse()]);

// Ключ из самой зашифрованной картинки (hex): её первые 16 байт — PNG_HEAD. У ART этого хватает на весь ключ — вторая половина
// та же задом наперёд. '' — не зашифрована или слишком короткая
function pngKey(buf) {
    const n = headOf(buf);
    if (!n || buf.length < n + 16) return '';
    const k = Buffer.from(buf.subarray(n, n + 16).map((b, i) => b ^ PNG_HEAD[i]));
    return (n === 32 ? halves(k) : k).toString('hex');
}

// Ключ вида ART из encryptionKey игры (Utils.transformEncryptionKey плагина: MD5 строки ключа)
const artKey = (systemKey) => halves(crypto.createHash('md5').update(String(systemKey), 'utf8').digest()).toString('hex');

// Расшифровать файл целиком или его начало. keyHex — ключ игры (utils/gameData.js mediaKey): у RPGM без него снимается только
// заголовок, как раньше. Картинке ART ключ не нужен — он в ней самой (pngKey); звуку ART — нужен
function decrypt(buf, keyHex) {
    const n = headOf(buf);
    if (!n) return buf;
    const out = Buffer.from(buf.subarray(n));
    let key = bytesOf(keyHex);
    if (n === 32 && key.length !== 32) key = bytesOf(pngKey(buf));
    if (key.length) for (let i = 0; i < n && i < out.length; i++) out[i] ^= key[i % key.length];
    return out;
}

module.exports = { headOf, decrypt, pngKey, artKey, PNG_HEAD, ART };
