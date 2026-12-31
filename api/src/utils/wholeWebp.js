// Картинки кэша галереи (_media: миниатюры, склейки, кадры листов, лёгкие копии) — WebP. «Файл есть» ещё не значит «файл годен»:
// питание пропало сразу после rename, пока байты лежали в памяти системы, — и файл остаётся нужной длины из одних нулей или
// пустой. Такая картинка отдавалась бы вечно: по имени она готова. Поэтому готовность — по началу файла, а на место встаёт
// только то, что уже на диске
const fsp = require('fs').promises;

// Начало head и длина файла size — целого WebP: подпись и длина из заголовка RIFF. Хвост за RIFF браузеры пропускают, и мы тоже:
// анимированный WebP игры сам себе миниатюра (makeThumb), и лишнее в нём — не наше дело
const isWebp = (head, size) => head.length >= 12 && head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP' && head.readUInt32LE(4) + 8 <= size;

// Готов ли файл кэша: нет файла и битый файл — одинаково «нет», его сделают заново поверх
async function wholeWebp(file) {
    const fh = await fsp.open(file).catch(() => null);
    if (!fh) return false;
    try {
        const { buffer, bytesRead } = await fh.read(Buffer.alloc(12), 0, 12, 0);
        return isWebp(buffer.subarray(0, bytesRead), (await fh.stat()).size);
    } catch { return false; } finally { await fh.close().catch(() => {}); }
}

// Временный файл — на место: сначала байты на диск, потом имя. Сетевая папка fsync может не уметь — тогда как раньше, без него
async function settleFile(tmp, file) {
    const fh = await fsp.open(tmp, 'r+');
    try {
        await fh.sync().catch((e) => { if (['EIO', 'ENOSPC', 'EDQUOT'].includes(e.code)) throw e; });
    } finally { await fh.close(); }
    await fsp.rename(tmp, file);
}

module.exports = { isWebp, wholeWebp, settleFile };
