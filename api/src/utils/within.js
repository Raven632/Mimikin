const fsp = require('fs').promises;
const path = require('path');

// Лежит ли файл на самом деле внутри папки: оба пути разыменовываются. Ссылка внутри игры на чужой файл
// (save/file1.rpgsave → /app/.env в архиве) иначе читалась бы как свой. Саму папку игры тоже разыменовываем:
// в dev игры — ссылки на прод. Нет файла или папки — false
async function within(root, file) {
    try {
        const [r, f] = await Promise.all([fsp.realpath(root), fsp.realpath(file)]);
        return f === r || f.startsWith(r + path.sep);
    } catch { return false; }
}

module.exports = { within };
