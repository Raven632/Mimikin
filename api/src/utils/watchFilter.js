const fs = require('fs');
const path = require('path');
const { SYSTEM_DIRS } = require('../config/index.js');

// Watcher (server.js) следит за папкой игр, но в ней лежат и служебные файлы: база library.db со своими -wal и -shm и
// журнал сервера. Каждая запись в базу или в журнал будила полную сверку библиотеки через 5 секунд (на prod — 96 сверок
// за 3 часа). Игра — это папка, поэтому файл в корне сверку не просит. Имена базы и журнала проверяем ещё и по названию:
// -wal и -shm при закрытии базы исчезают, и по диску уже не понять, что это было
const SERVICE_FILE = /^(?:library\.db(?:-wal|-shm|-journal)?|server-journal\.log(?:\.1)?)$/;

// Нужна ли сверка после события fs.watch. Папка (в том числе только что удалённая или переименованная) — да:
// это игра пришла или ушла. Файл — нет
function shouldSync(gamesDir, filename) {
    if (!filename) return false;
    const name = String(filename);
    if (SYSTEM_DIRS.includes(name) || SERVICE_FILE.test(name)) return false;
    try {
        return fs.statSync(path.join(gamesDir, name)).isDirectory();
    } catch {
        return true;
    }
}

module.exports = { shouldSync, SERVICE_FILE };
