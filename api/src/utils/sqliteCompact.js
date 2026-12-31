const fsp = require('fs').promises;
const path = require('path');
const sqlite3 = require('sqlite3');
const { open } = require('sqlite');

// Файлы-кэши SQLite — реплики сцен, «Спросить игру» — сами не уменьшаются: место стёртых строк остаётся в файле, а журнал WAL
// после большой записи так и лежит на сотни МБ. Здесь журнал сводится в файл, а файл, где пустого много, сжимается (VACUUM).
// Зовут из очереди записи службы: пишет в файл в это время только VACUUM
const WAL_LIMIT = 8 * 1024 * 1024;   // PRAGMA journal_size_limit у пишущих соединений: до этого журнал обрезается сам
const FREE_SHARE = 0.25;             // сжимаем, когда пустого больше четверти: каждое сжатие переписывает файл целиком
const FREE_MIN = 8 * 1024 * 1024;
// PRAGMA application_id — отметка в заголовке файла «уже сжимали». Без неё четверти не ждём: файл прежних версий правился месяцами и лежит
// на диске тысячами кусков (btrfs — в полтора раза больше своего размера), VACUUM заодно собирает его заново
const DONE = 1;
const DISK_SPARE = 1024 ** 3;        // сверх самого сжатия на диске должно остаться столько
// Временную копию SQLite кладёт не рядом с файлом, а в первую из этих папок
const TMP_DIRS = [process.env.SQLITE_TMPDIR, process.env.TMPDIR, '/var/tmp', '/usr/tmp', '/tmp'];

// Подмена для тестов
const deps = { free: async (dir) => { const st = await fsp.statfs(dir); return st.bavail * st.bsize; } };

async function freeFor(file) {
    const dirs = [path.dirname(file)];
    for (const dir of TMP_DIRS) if (dir && await fsp.access(dir).then(() => true, () => false)) { dirs.push(dir); break; }
    return Math.min(...await Promise.all(dirs.map((dir) => deps.free(dir))));
}

// → true — файл сжат. Не бросает: не вышло (место, занятый файл) — файл остаётся прежним, VACUUM меняет его целиком или никак, и обрыв
// питания посреди него — тоже. Соединение своё: на соединении службы VACUUM держал бы и поиск, а так поиск читает прежний файл
async function compact(file, label) {
    let db = null, done = false;
    try {
        db = await open({ filename: file, driver: sqlite3.Database, mode: sqlite3.OPEN_READWRITE });
        const pragma = async (name) => Object.values(await db.get(`PRAGMA ${name}`))[0];
        await pragma('busy_timeout = 5000');
        await pragma('wal_checkpoint(TRUNCATE)');
        const [page, all, empty] = [await pragma('page_size'), await pragma('page_count'), await pragma('freelist_count')];
        const first = await pragma('application_id') !== DONE;
        if (empty * page < FREE_MIN || (!first && empty < all * FREE_SHARE)) return false;
        // Копия во временной папке, она же в журнале и она же поверх файла: btrfs и zfs пишут новое, не трогая старого, пока не кончат
        const need = 3 * (all - empty) * page + DISK_SPARE;
        const free = await freeFor(file);
        const mb = (n) => Math.round(n / 1e6);
        if (free < need) {
            console.log(`${label} файл не сжат: свободно ${mb(free)} МБ, нужно ${mb(need)}`);
            return false;
        }
        const from = Date.now();
        await db.exec('VACUUM');
        done = true;   // дальше сбой уже не отменяет: файл переписан
        if (first) await db.exec(`PRAGMA application_id = ${DONE}`);
        await pragma('wal_checkpoint(TRUNCATE)');
        console.log(`${label} файл сжат: ${mb(all * page)} → ${mb(await pragma('page_count') * page)} МБ за ${((Date.now() - from) / 1000).toFixed(1)} с`);
        return true;
    } catch (e) {
        // Место кончилось посреди сжатия: журнал на весь файл сам не ушёл бы до следующей записи, а писать на диск уже некуда
        if (!done) await db?.exec('PRAGMA wal_checkpoint(TRUNCATE)').catch(() => {});
        console.warn(done ? `${label} файл сжат, но журнал не сведён (${e.message})` : `${label} файл не сжался (${e.message}) — остаётся прежним`);
        return done;
    } finally {
        await db?.close().catch(() => {});
    }
}

module.exports = { compact, WAL_LIMIT, deps };
