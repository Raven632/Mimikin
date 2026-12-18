require('dotenv').config({ quiet: true });   // без рекламных подсказок dotenv в журнале при каждом старте
const path = require('path');

const GAMES_DIR = process.env.GAMES_DIR || path.join(__dirname, '..', '..', '..', 'games');

// Теперь любую системную папку можно переопределить через .env!
const EXTRACT_TMP = process.env.EXTRACT_TMP || path.join(GAMES_DIR, '_tmp_uploads'); 
const UPLOAD_TMP = EXTRACT_TMP; 
const SAVES_DIR = process.env.SAVES_DIR || path.join(GAMES_DIR, '_saves');
const AUDIOCACHE = process.env.AUDIOCACHE || path.join(GAMES_DIR, '.audio-cache');
// Прежние версии игр, отложенные при обновлении (services/uploads.js), — пока человек их не удалит
const OLD_DIR = process.env.OLD_DIR || path.join(GAMES_DIR, '_old');
// Корзина: удалённые игры и база до восстановления из копии — 30 дней (services/trash.js)
const TRASH_DIR = process.env.TRASH_DIR || path.join(GAMES_DIR, '_trash');
// «Входящие»: архив, положенный сюда (JDownloader, торрент-клиент, по сети), библиотека принимает сама (services/inbox.js)
const INBOX_DIR = process.env.INBOX_DIR || path.join(GAMES_DIR, '_inbox');
// Копии библиотеки (services/backups.js): ежедневные архивы базы и сейвов, 7 дней, 4 недели, 12 месяцев. Папку создаёт первая копия
const BACKUPS_DIR = process.env.BACKUPS_DIR || path.join(GAMES_DIR, '_backups');

// OFFLINE=1 — сервер не ходит в интернет сам: не ищет данные игр, не проверяет обновления программы, ленты
// сайтов пусты (utils/offline.js). Для автотестов и демо-библиотеки (scripts/demo-library.js): там нечего искать,
// а тесты не должны зависеть от чужих сайтов
const OFFLINE = process.env.OFFLINE === '1';

// SITE_CHECKS=off — по расписанию на сайты не ходим: ни проверка обновлений, ни очередь поиска данных, ни галереи, ни
// списки сайтов, ни скидки и оценки. Нужно второй установке с тем же адресом (одному адресу достаточно одного
// опросчика) и тестовой. Что человек нажал сам, работает по-прежнему
const SITE_CHECKS = process.env.SITE_CHECKS !== 'off';

// Служебные папки рядом с играми: это не игры, в библиотеку их не берём
const SYSTEM_DIRS = ['_saves', '_tmp_uploads', '_media', '_old', '_trash', '_inbox', '_backups', 'node_modules', '.audio-cache'];

module.exports = {
    GAMES_DIR,
    EXTRACT_TMP,
    UPLOAD_TMP,
    SAVES_DIR,
    AUDIOCACHE,
    OLD_DIR,
    INBOX_DIR,
    TRASH_DIR,
    BACKUPS_DIR,
    SYSTEM_DIRS,
    OFFLINE,
    SITE_CHECKS,
};
