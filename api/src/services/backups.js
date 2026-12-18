const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const util = require('util');
const sqlite3 = require('sqlite3');
const { open } = require('sqlite');
const dbService = require('../db/database.js');
const jobs = require('./jobs.js');
const { GAMES_DIR, EXTRACT_TMP, BACKUPS_DIR } = require('../config/index.js');
const { secret } = require('../utils/secrets.js');
const { option } = require('../utils/options.js');

// Копии библиотеки по расписанию: раз в сутки архив базы и сейвов в GAMES_DIR/_backups и, если владелец подключил, во второе
// место — другой диск или сетевую папку (от поломки диска, на котором библиотека). Хранится 7 дней, 4 недели и 12 месяцев
// (keepCopies). Раз в неделю новейшую копию проверяем: открывается ли и цела ли база. Сам архив собирает routes/backup.js
// (buildBackup) — тот же, что «Скачать резервную копию» и копия в Telegram.
// Копию, лежащую в списке, не стирает ничто, кроме этой ротации и только по своему шаблону имени в своих двух папках

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const MB = 1024 * 1024;
const NAME_RE = /^mimikin-backup_(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})(?:-(\d+))?\.(zip|7z)$/;
const MARK_FILE = '.mimikin-place';
const PART_RE = /^mimikin-backup_.*\.part$/;
// Новую копию делаем, когда новейшей уже 20 часов: расписание сдвигается само, а не прыгает на «ровно в три ночи»
const EVERY_MS = 20 * HOUR;
const CHECK_EVERY_MS = 7 * DAY;
const CHECK_RETRY_MS = DAY;
// Первая копия не раньше чем через 10 минут после старта: откат на версию без этой работы иначе сделал бы из _backups карточку игры
const FIRST_MS = 10 * 60e3;
const SPARE_MB = 200;

// Что подменяют тесты: сокет владельца, сообщение в Telegram, «это точка монтирования», часы, «папка отвечает» и срок ответа.
// mark — отпечаток изменений библиотеки (server.js: telegramService.changeMark): по нему Telegram узнаёт, что в копии есть всё нынешнее
const deps = {
    emit: () => {},
    notify: async () => {},
    mark: null,
    isMount: null,
    probe: null,
    probeMs: 5000,
    now: () => Date.now(),
};

// --- Разбор имени и ротация ---

// Время — из имени (UTC): файл, скопированный с другого диска, меняет дату изменения, а имя остаётся
function parseName(name) {
    const m = NAME_RE.exec(String(name || ''));
    if (!m) return null;
    const [y, mo, d, h, mi] = m.slice(1, 6).map(Number);
    const at = Date.UTC(y, mo - 1, d, h, mi);
    if (new Date(at).getUTCMonth() !== mo - 1) return null;
    return { at, day: `${m[1]}-${m[2]}-${m[3]}`, month: `${m[1]}-${m[2]}`, n: Number(m[6] || 0), ext: m[7] };
}

// ISO-неделя («2026-W46») по UTC
function isoWeek(at) {
    const d = new Date(at);
    const day = (d.getUTCDay() + 6) % 7;
    const thursday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day + 3));
    const first = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4));
    const week = 1 + Math.round(((thursday - first) / DAY - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
    return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

// Какие копии оставить: 7 последних дней, 4 последние недели и 12 последних месяцев, в которых копии ЕСТЬ (пауза в 20 дней
// не стирает ничего), из каждого дня, недели и месяца — самая поздняя. Новейшая и новейшая проверенная не стираются никогда.
// Чужие имена, недописанные .part и копии «из будущего» (часы сбились) в расчёт не входят и не трогаются. Повторный проход
// лишнего не стирает. pinned — копия, которую только что сделали: если часы ушли назад, по имени она «старше» лежащих и без
// этой отметки ротация стёрла бы её же. copies: [{ name, verified?, pinned? }] → { keep: [имена], drop: [имена] }
function keepCopies(copies, now = deps.now()) {
    const all = copies.map((c) => ({ ...c, p: parseName(c.name) })).filter((c) => c.p && c.p.at <= now + DAY);
    all.sort((a, b) => b.p.at - a.p.at || b.p.n - a.p.n);
    const keep = new Set();
    if (all.length) keep.add(all[0].name);
    const verified = all.find((c) => c.verified);
    if (verified) keep.add(verified.name);
    for (const c of all) if (c.pinned) keep.add(c.name);
    const [days, weeks, months] = [new Set(), new Set(), new Set()];
    for (const c of all) {
        const week = isoWeek(c.p.at);
        if (days.size < 7 && !days.has(c.p.day)) { days.add(c.p.day); keep.add(c.name); }
        if (weeks.size < 4 && !weeks.has(week)) { weeks.add(week); keep.add(c.name); }
        if (months.size < 12 && !months.has(c.p.month)) { months.add(c.p.month); keep.add(c.name); }
    }
    return { keep: all.filter((c) => keep.has(c.name)).map((c) => c.name), drop: all.filter((c) => !keep.has(c.name)).map((c) => c.name) };
}

// Имя новой копии: минута по UTC, а если за эту минуту копия уже есть (в том числе под другим расширением) — с номером на один
// больше самого большого: ротация считает «поздней» ту, чей номер больше, и новая не должна оказаться «старше» оставшейся.
// Пароль есть — 7z, нет — zip
function copyName(at, password, taken = new Set()) {
    const base = `mimikin-backup_${new Date(at).toISOString().slice(0, 16).replace('T', '_').replace(':', '-')}`;
    let top = -1;
    for (const t of taken) {
        const m = new RegExp(`^${base}(?:-(\\d+))?\\.(zip|7z)$`).exec(t);
        if (m) top = Math.max(top, Number(m[1] || 0));
    }
    return `${base}${top + 1 ? `-${top + 1}` : ''}.${password ? '7z' : 'zip'}`;
}

// --- Настройки и состояние (таблица settings) ---

const sql = () => dbService.get();
async function getJson(key, fallback) {
    const row = await sql().get('SELECT value FROM settings WHERE key = ?', [key]).catch(() => null);
    try { return row ? { ...fallback, ...JSON.parse(row.value) } : fallback; } catch { return fallback; }
}
const setJson = (key, value) => sql().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, JSON.stringify(value)]);

const placeConfig = async () => getJson('backup_place', { path: '', on: false, mark: '' });
const stateOf = async () => getJson('backup_state', { last: { at: 0, ok: true, why: '', name: '', second: null }, verified: [], meta: {} });
const placePath = (cfg) => process.env.BACKUP_PLACE || cfg.path || '/backups';

// --- Замок: копия, проверка и восстановление не идут одновременно ---

let busy = '';
async function exclusive(kind, fn) {
    if (busy) throw Object.assign(new Error('Копия уже делается или восстанавливается'), { status: 409, reason: 'backup-busy' });
    busy = kind;
    try { return await fn(); } finally { busy = ''; }
}

// --- 7-Zip ---

// Ошибку 7zz нельзя отдавать как есть: в её тексте стоит вся командная строка, а в ней — пароль копий
async function run7z(args, { password = '', threads = 2, maxBuffer = 16 * MB } = {}) {
    const argv = [...args];
    if (threads) argv.unshift(`-mmt=${threads}`);
    const p = util.promisify(require('child_process').execFile)('7zz', argv, { maxBuffer });
    // Архив собирают рядом с игрой, которую кто-то играет, и разбором картинок: добрый приоритет
    try { os.setPriority(p.child.pid, 10); } catch { /* процесс уже кончился */ }
    try {
        return await p;
    } catch (e) {
        const clean = (s) => (password ? String(s || '').split(password).join('***') : String(s || ''));
        const text = clean(`${e.stdout || ''}${e.stderr || ''}`);
        const tail = text.trim().split('\n').filter(Boolean).slice(-3).join(' ').slice(0, 300);
        throw Object.assign(new Error(`7zz: ${tail || clean(e.message).slice(0, 200)}`), { text, code: e.code });
    }
}
const pwArg = (password) => `-p${password || 'no-password'}`;

// --- Места ---

async function mountPoints() {
    const text = await fsp.readFile('/proc/self/mountinfo', 'utf8').catch(() => '');
    // В пути пробел и подобное записаны восьмеричным: «\040»
    return text.split('\n').map((l) => l.split(' ')[4]).filter(Boolean).map((p) => p.replace(/\\([0-7]{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8))));
}
async function isMount(dir) {
    if (deps.isMount) return deps.isMount(dir);
    try { return (await mountPoints()).includes(await fsp.realpath(dir)); } catch { return false; }
}

// Метка — маленький обычный файл: ссылку, папку или огромный файл на её месте не читаем (и не ждём чужого устройства)
async function readMark(dir) {
    const file = path.join(dir, MARK_FILE);
    try {
        if (!(await fsp.lstat(file)).isFile()) return '';
        // Между lstat и open файл могли подменить: ссылку не открываем (O_NOFOLLOW), канала не ждём (O_NONBLOCK)
        const fd = await fsp.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
        try {
            const buf = Buffer.alloc(64);
            const { bytesRead } = await fd.read(buf, 0, 64, 0);
            return buf.toString('utf8', 0, bytesRead).trim();
        } finally {
            await fd.close();
        }
    } catch { return ''; }
}

// Сетевая папка, которая повисла (NFS «hard», NAS выключили), держит каждый обратившийся к ней поток libuv навсегда; четыре таких
// потока — и встают база, сейвы и раздача файлов. Поэтому прежде чем обращаться к месту, спрашиваем у него отдельным процессом
// (stat -f) с ограничением по времени и выхода процесса не ждём: он может зависнуть насовсем и не умирать даже от SIGKILL.
// Нет ответа — место считаем неподключённым и не трогаем
function reachable(dir) {
    if (deps.probe) return Promise.race([Promise.resolve(deps.probe(dir)), new Promise((r) => setTimeout(() => r(false), deps.probeMs).unref())]);
    return new Promise((resolve) => {
        let child;
        const timer = setTimeout(() => { try { child?.kill('SIGKILL'); } catch { /* уже нет */ } resolve(false); }, deps.probeMs);
        timer.unref();
        try {
            child = require('child_process').spawn('stat', ['-f', '--', dir], { stdio: 'ignore' });
        } catch { clearTimeout(timer); resolve(true); return; }
        child.unref();
        // Нет самой команды stat — это не повод считать диск неподключённым
        child.on('error', (e) => { clearTimeout(timer); resolve(e.code === 'ENOENT'); });
        child.on('exit', (code) => { clearTimeout(timer); resolve(code === 0); });
    });
}

// Папка есть, отвечает и сама является точкой монтирования
async function placeUp(dir) {
    if (!(await reachable(dir))) return false;
    return !!(await fsp.stat(dir).catch(() => null))?.isDirectory() && isMount(dir);
}

async function listDir(dir) {
    const out = [];
    for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (!e.isFile() || !NAME_RE.test(e.name)) continue;
        const st = await fsp.stat(path.join(dir, e.name)).catch(() => null);
        if (st) out.push({ name: e.name, size: st.size });
    }
    return out;
}

// Второе место: путь из .env (BACKUP_PLACE), из «Настроек» или /backups — куда Docker кладёт папку хоста (docker-compose.yml).
// Состояние — одно слово, по порядку проверок; ничего не пишет:
//   not-mounted — путь не каталог или не точка монтирования (диск не подключён: писать в пустую папку на диске библиотеки
//   незачем); foreign-mark — в папке метка другой библиотеки; missing-mark — метка была, а в папке её нет (диск не на месте);
//   off — не включено; needs-password — копии без пароля во второе место не идут; not-writable; no-space; ok.
// Папка на том же диске, что и библиотека, и не включённая владельцем (./backups из docker-compose по умолчанию) — тоже
// not-mounted, спокойно: это не второе место. Включил сам — пишем, а sameDisk остаётся предупреждением.
// password — пароль, которым собрана копия (не нынешний): копию без пароля туда не кладём, даже если пароль задали, пока она собиралась
async function placeInfo({ need = 0, password } = {}) {
    const cfg = await placeConfig();
    const dir = placePath(cfg);
    const out = { path: dir, hostPath: process.env.BACKUP_HOST_DIR || '', on: !!cfg.on, state: 'not-mounted', free: 0, sameDisk: false };
    if (!(await reachable(dir))) return out;
    const st = await fsp.stat(dir).catch(() => null);
    if (!st?.isDirectory() || !(await isMount(dir))) return out;
    try {
        const fsStat = await fsp.statfs(dir);
        out.free = fsStat.bavail * fsStat.bsize;
        out.sameDisk = st.dev === (await fsp.stat(GAMES_DIR)).dev;
    } catch { /* цифры — для показа */ }
    if (out.sameDisk && !cfg.on) return out;
    const mark = await readMark(dir);
    if (mark && mark !== cfg.mark) out.state = 'foreign-mark';
    else if (!mark && cfg.mark) out.state = 'missing-mark';
    else if (!cfg.on) out.state = 'off';
    else if (!(password === undefined ? secret('backup') : password)) out.state = 'needs-password';
    else if (!(await fsp.access(dir, fs.constants.W_OK).then(() => true, () => false))) out.state = 'not-writable';
    else if (out.free && out.free < 1.5 * need + SPARE_MB * MB) out.state = 'no-space';
    else out.state = 'ok';
    return out;
}

// Метка папки: случайный номер, записанный и в «Настройках», и в файл. Совпали — это наше место. Папка без метки, куда мы
// пишем впервые, получает её сейчас; метка другой библиотеки без «Взять эту папку» не перезаписывается
async function claimPlace(cfg, dir) {
    if (await readMark(dir)) return cfg;
    const mark = cfg.mark || crypto.randomBytes(12).toString('hex');
    await fsp.writeFile(path.join(dir, MARK_FILE), `${mark}\n`, { flag: 'wx' });
    await setJson('backup_place', { ...cfg, mark });
    return { ...cfg, mark };
}

// --- Список ---

async function list() {
    const [here, cfg, st] = [await listDir(BACKUPS_DIR), await placeConfig(), await stateOf()];
    const dir = placePath(cfg);
    // Читаем всегда, когда место подключено, и без метки: новая установка после поломки сразу видит копии прежней
    const second = (await placeUp(dir)) ? await listDir(dir) : [];
    const verified = new Set(st.verified);
    const byName = new Map();
    for (const [where, files] of [['here', here], ['second', second]]) {
        for (const f of files) {
            const p = parseName(f.name);
            if (!p) continue;
            const c = byName.get(f.name) || { name: f.name, at: p.at, size: f.size, here: false, second: false, locked: p.ext === '7z', verified: verified.has(f.name) };
            c[where] = true;
            if (where === 'here' || !c.here) c.size = f.size;
            byName.set(f.name, c);
        }
    }
    return [...byName.values()].sort((a, b) => b.at - a.at || (a.name < b.name ? 1 : -1));
}

// Путь к файлу копии для скачивания и восстановления; имя — строго по шаблону, из своей папки
async function fileOf(name, from = '') {
    if (!NAME_RE.test(String(name)) || path.basename(name) !== name) return null;
    const cfg = await placeConfig();
    const places = from === 'second' ? [placePath(cfg)] : from === 'here' ? [BACKUPS_DIR] : [BACKUPS_DIR, placePath(cfg)];
    for (const dir of places) {
        if (dir !== BACKUPS_DIR && !(await reachable(dir))) continue;
        const file = path.join(dir, name);
        if ((await fsp.stat(file).catch(() => null))?.isFile()) return file;
    }
    return null;
}

async function snapshot() {
    const [copies, place, st, check] = [await list(), await placeInfo(), await stateOf(), getJson('backup_check', { at: 0, name: '', ok: true, why: '', games: 0, live: 0 })];
    return { auto: !!option('backup_auto'), password: !!secret('backup'), copies, place, last: st.last, check: await check };
}

// --- Запись ---

// Файл в папку dir под именем name: rename (одна файловая система — мгновенно и целиком), иначе копия в .part и rename
async function install(src, dir, name) {
    await fsp.mkdir(dir, { recursive: true });
    const dst = path.join(dir, name);
    try {
        await fsp.rename(src, dst);
    } catch (e) {
        if (e.code !== 'EXDEV') throw e;
        const part = `${dst}.part`;
        try { await fsp.copyFile(src, part); await fsp.rename(part, dst); } catch (err) { await fsp.rm(part, { force: true }); throw err; }
        await fsp.rm(src, { force: true });
    }
    return dst;
}

const sha = (file) => new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
});

// Во второе место: <имя>.part, fsync, сверка размера и sha256 с исходным, rename. Недописанное имя копии не носит
async function writeSecond(src, name, dir) {
    const part = path.join(dir, `${name}.part`);
    try {
        // Пробный файл: чем «нет записи» (только чтение, чужой владелец) отличить от «нет места», заранее не узнать
        const probe = path.join(dir, `.probe-${crypto.randomBytes(4).toString('hex')}`);
        await fsp.writeFile(probe, 'x');
        await fsp.rm(probe, { force: true });
        // Остаток прошлой попытки убираем и пишем в новый файл: не по чужой ссылке и не поверх чего-то, что туда положили
        await fsp.rm(part, { force: true });
        await fsp.copyFile(src, part, fs.constants.COPYFILE_EXCL);
        const fd = await fsp.open(part, 'r+');
        try { await fd.sync(); } finally { await fd.close(); }
        const [a, b] = [await fsp.stat(src), await fsp.stat(part)];
        if (a.size !== b.size || (await sha(src)) !== (await sha(part))) throw Object.assign(new Error('Копия во втором месте не совпала с исходной'), { why: 'mismatch' });
        await fsp.rename(part, path.join(dir, name));
        return { ok: true, why: '' };
    } catch (e) {
        await fsp.rm(part, { force: true }).catch(() => {});
        if (!e.why && !['EACCES', 'EROFS', 'EPERM', 'ENOSPC'].includes(e.code)) console.error('[Копии] Второе место:', e.message);
        const why = e.why || (['EACCES', 'EROFS', 'EPERM'].includes(e.code) ? 'not-writable' : e.code === 'ENOSPC' ? 'no-space' : 'error');
        return { ok: false, why };
    }
}

// Ротация папки — после успешной записи в неё. Только наши имена, только обычные файлы
async function rotate(dir, verified, pinned = '') {
    const files = await listDir(dir);
    const { drop } = keepCopies(files.map((f) => ({ name: f.name, verified: verified.has(f.name), pinned: f.name === pinned })));
    for (const name of drop) {
        if (path.basename(name) !== name || !NAME_RE.test(name)) continue;
        await fsp.rm(path.join(dir, name), { force: true }).catch(() => {});
    }
    return drop.length;
}

// Недописанные .part старше суток — наши, остались от оборванной записи
async function cleanParts(dir) {
    for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (!e.isFile() || !PART_RE.test(e.name)) continue;
        const st = await fsp.stat(path.join(dir, e.name)).catch(() => null);
        if (st && deps.now() - st.mtimeMs > DAY) await fsp.rm(path.join(dir, e.name), { force: true }).catch(() => {});
    }
}

// Одна копия: собрать, проверить архив (7zz t), положить в _backups, потом — если второе место готово — и туда. Сбой второго
// места копию не отменяет: она в _backups есть, причина — в «last.second» и одно сообщение в Telegram
async function makeCopy({ by = 'timer' } = {}) {
    return exclusive('copy', async () => {
        const password = secret('backup');
        await fsp.mkdir(EXTRACT_TMP, { recursive: true });
        const dir = await fsp.mkdtemp(path.join(EXTRACT_TMP, 'bkp_'));
        const started = deps.now();
        try {
            const taken = new Set((await list()).map((c) => c.name));
            const { buildBackup } = require('../routes/backup.js');
            // Отпечаток изменений — до сборки: что изменится за время сборки, в копию могло не попасть, и отпечаток тогда разойдётся
            const mark = await deps.mark?.();
            const b = await buildBackup(dir, { password, name: copyName(started, password, taken) });
            await run7z(['t', pwArg(password), b.file], { password, threads: 1 });
            const here = await install(b.file, BACKUPS_DIR, b.name);
            const st = await stateOf();
            st.verified = st.verified.filter((n) => taken.has(n));
            await rotate(BACKUPS_DIR, new Set(st.verified), b.name);
            let second = null;
            const info = await placeInfo({ need: b.size, password });
            if (info.state === 'ok') {
                let cfg = await placeConfig();
                try { cfg = await claimPlace(cfg, info.path); second = await writeSecond(here, b.name, info.path); } catch (e) { second = { ok: false, why: e.code === 'EEXIST' ? 'foreign-mark' : 'error' }; }
                if (second.ok) await rotate(info.path, new Set(st.verified), b.name);
            } else if (info.on) {
                second = { ok: false, why: info.state };
            }
            if (second && !second.ok) deps.notify('place_failed', { why: second.why, path: info.path }).catch(() => {});
            st.meta = { ...Object.fromEntries(Object.entries(st.meta || {}).slice(-30)), [b.name]: { games: b.games, saves: b.saves, mark } };
            st.last = { at: deps.now(), ok: true, why: '', name: b.name, second };
            await setJson('backup_state', st);
            console.log(`[Копии] ${b.name}, ${Math.round(b.size / 1024)} КБ${second ? `, второе место: ${second.ok ? 'записано' : second.why}` : ''} (${by})`);
            return { name: b.name, size: b.size, games: b.games, saves: b.saves, second };
        } catch (e) {
            const st = await stateOf().catch(() => null);
            if (st) await setJson('backup_state', { ...st, last: { at: deps.now(), ok: false, why: String(e.message).slice(0, 200), name: '', second: null } }).catch(() => {});
            throw e;
        } finally {
            await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
        }
    });
}

// --- Проверка ---

// Новейшая копия во втором месте (если оно включено и готово), иначе в _backups: архив читается (7zz t) текущим паролем,
// в нём есть целая база (integrity_check), таблицы games и settings, нет ключа входа и хэшей паролей. Только эти два файла
// распаковываем: проверка не должна занимать диск и процессор на полный разбор
async function checkNow() {
    return exclusive('check', async () => {
        const copies = await list();
        const info = await placeInfo();
        const onSecond = info.state === 'ok' ? copies.find((c) => c.second) : null;
        const pick = onSecond || copies.find((c) => c.here) || copies[0];
        const result = { at: deps.now(), name: pick?.name || '', ok: false, why: '', games: 0, live: 0, people: 0, saves: 0 };
        if (!pick) {
            result.why = 'no-copies';
            await setJson('backup_check', result);
            return result;
        }
        const archive = await fileOf(pick.name, onSecond ? 'second' : '');
        const password = secret('backup');
        await fsp.mkdir(EXTRACT_TMP, { recursive: true });
        const dir = await fsp.mkdtemp(path.join(EXTRACT_TMP, 'check_'));
        try {
            if (!archive) throw Object.assign(new Error('gone'), { why: 'gone' });
            const sevenError = (e) => Object.assign(new Error(e.message), { why: /password|encrypted/i.test(e.text || '') ? 'password' : 'archive' });
            await run7z(['t', pwArg(password), archive], { password, threads: 1 }).catch((e) => { throw sevenError(e); });
            const { stdout } = await run7z(['l', '-ba', '-slt', pwArg(password), archive], { password, threads: 1, maxBuffer: 64 * MB }).catch((e) => { throw sevenError(e); });
            const paths = stdout.split('\n').filter((l) => l.startsWith('Path = ')).map((l) => l.slice(7).trim());
            result.saves = paths.filter((p) => p.startsWith('_saves/') && p.endsWith('.json')).length;
            await run7z(['x', '-y', '-bso0', '-bsp0', pwArg(password), `-o${dir}`, archive, 'library.db', 'games.txt'], { password, threads: 1 }).catch((e) => { throw sevenError(e); });
            const file = path.join(dir, 'library.db');
            if (!(await fsp.stat(file).catch(() => null))) throw Object.assign(new Error('no-db'), { why: 'no-db' });
            const db = await open({ filename: file, driver: sqlite3.Database, mode: sqlite3.OPEN_READONLY });
            try {
                const ok = await db.get('PRAGMA integrity_check').catch(() => null);
                if (ok?.integrity_check !== 'ok') throw Object.assign(new Error('integrity'), { why: 'integrity' });
                const has = async (t) => !!(await db.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", [t]));
                if (!(await has('games')) || !(await has('settings'))) throw Object.assign(new Error('no-tables'), { why: 'no-tables' });
                result.games = (await db.get('SELECT COUNT(*) AS n FROM games')).n;
                if (await has('users')) result.people = (await db.get('SELECT COUNT(*) AS n FROM users')).n;
                const leaked = await db.get("SELECT 1 FROM settings WHERE key IN ('session_secret', 'admin_pass')");
                const hashes = (await has('users')) ? await db.get("SELECT 1 FROM users WHERE COALESCE(pass_hash, '') != ''").catch(() => null) : null;
                if (leaked || hashes) throw Object.assign(new Error('secrets'), { why: 'secrets' });
            } finally {
                await db.close();
            }
            result.live = (await sql().get('SELECT COUNT(*) AS n FROM games').catch(() => ({ n: 0 }))).n;
            result.ok = true;
        } catch (e) {
            result.why = e.why || 'error';
            if (!e.why) console.error('[Копии] Проверка:', e.message);
        } finally {
            await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
        }
        await setJson('backup_check', result);
        if (result.ok) {
            const st = await stateOf();
            await setJson('backup_state', { ...st, verified: [...new Set([...st.verified, result.name])].slice(-30) });
        } else if (result.why !== 'no-copies') {
            deps.notify('check_failed', { name: result.name, why: result.why }).catch(() => {});
        }
        return result;
    });
}

// --- Место: путь, включить, взять папку ---

async function setPlace({ path: next, on, adopt } = {}) {
    let cfg = await placeConfig();
    if (next !== undefined) {
        if (process.env.BACKUP_PLACE) throw Object.assign(new Error('Путь задан в .env (BACKUP_PLACE)'), { status: 409, reason: 'backup-place-env' });
        const p = String(next || '').trim();
        if (p && (!path.isAbsolute(p) || p.length > 500 || p.includes('\0'))) throw Object.assign(new Error('Нужен полный путь к папке'), { status: 400, reason: 'backup-place-path' });
        // Другая папка — другая метка: прежняя принадлежала прежнему диску
        if (p !== cfg.path) cfg = { ...cfg, path: p, mark: '' };
    }
    if (on !== undefined) cfg = { ...cfg, on: !!on };
    if (adopt) {
        const dir = placePath(cfg);
        if (!(await placeUp(dir))) throw Object.assign(new Error('Папка не подключена'), { status: 400, reason: 'backup-no-mark' });
        if (await readMark(dir)) {
            // Чужую метку не перенимаем: тогда две живые библиотеки считали бы папку своей и ротацией стирали копии друг друга.
            // Пишем свою новую, прежняя библиотека увидит чужую метку и перестанет сюда писать и чистить
            cfg = { ...cfg, mark: crypto.randomBytes(12).toString('hex') };
            await fsp.rm(path.join(dir, MARK_FILE), { force: true });
            await fsp.writeFile(path.join(dir, MARK_FILE), `${cfg.mark}\n`, { flag: 'wx' });
        } else {
            // Метки нет (новый или заменённый диск на прежнем месте): забываем старую, claimPlace поставит новую при записи
            cfg = { ...cfg, mark: '' };
        }
    }
    await setJson('backup_place', cfg);
    // Включили, а папка готова — метку ставим сразу, не дожидаясь копии: так «диск не на месте» заметно с первого дня
    if (cfg.on && secret('backup') && (await placeInfo()).state === 'ok') await claimPlace(cfg, placePath(cfg)).catch(() => {});
    return placeInfo();
}

// --- Для Telegram ---

// Тот же файл, что лежит в списке: Telegram не собирает вторую копию, если новейшая свежая, собрана тем же способом (с паролем
// или без), открывается нынешним паролем и в ней есть всё нынешнее — отпечаток изменений на момент копии равен нынешнему (mark).
// Иначе (в том числе автокопии выключены или нажали «Отправить сейчас») — собираем во временную папку dir, как раньше
async function forTelegram(dir, { password = '', fresh = false, mark } = {}) {
    if (!fresh && option('backup_auto') && typeof mark === 'string') {
        const newest = (await list()).find((c) => c.here && c.at <= deps.now() + DAY);
        const meta = (await stateOf()).meta?.[newest?.name];
        const file = newest && meta && meta.mark === mark && newest.locked === !!password && deps.now() - newest.at < EVERY_MS + 6 * HOUR ? await fileOf(newest.name, 'here') : null;
        // Пароль могли сменить после копии: такой архив адресат не откроет. Спрашиваем дёшево — только список файлов
        const opens = file && (!password || await run7z(['l', '-ba', pwArg(password), file], { password, threads: 1 }).then(() => true, () => false));
        if (opens) return { file, name: newest.name, size: newest.size, games: meta.games, saves: meta.saves };
    }
    return require('../routes/backup.js').buildBackup(dir, { password });
}

// --- Раз в час ---

async function tick({ force = false } = {}) {
    if (busy) return null;
    await cleanParts(BACKUPS_DIR);
    // Свои недописанные .part во втором месте — когда оно готово и метка своя (чужую папку не трогаем)
    const place = await placeInfo();
    if (place.state === 'ok') await cleanParts(place.path);
    let made = null;
    if (force || option('backup_auto')) {
        // Копия «из будущего» (часы скакнули вперёд и вернулись) не считается новейшей: иначе новых не будет, пока дата не наступит
        const newest = (await list()).find((c) => c.here && c.at <= deps.now() + DAY);
        if (force || !newest || deps.now() - newest.at >= EVERY_MS) made = await makeCopy({ by: force ? 'manual' : 'timer' });
    }
    // Недельная проверка — сразу после копии; неудачную повторяем через сутки
    const check = await getJson('backup_check', { at: 0, ok: true });
    if (made && deps.now() - (check.at || 0) >= (check.ok === false ? CHECK_RETRY_MS : CHECK_EVERY_MS)) await runners.check?.().catch(() => {});
    return made ? { made: 1 } : null;
}

const runners = {};
let started = false;
// Две строки в «Задачах»: «Копия библиотеки» (раз в час) и «Проверка копии» (после копии, раз в неделю или по кнопке)
function start() {
    if (started) return;
    started = true;
    const check = jobs.wrap('bkc', async () => {
        const r = await checkNow();
        // Проверка не прошла — строка в «Задачах» красная, а причину видно в «Копиях»
        if (!r.ok && r.why !== 'no-copies') throw new Error(r.why);
        return { checked: r.ok ? 1 : 0 };
    });
    runners.check = () => check();
    const opts = { every: HOUR, first: FIRST_MS };
    const copy = jobs.wrap('bkp', () => tick(), opts);
    // «Запустить сейчас» — копию делаем, даже если новейшей нет и суток
    jobs.runner('bkp', (by) => jobs.track('bkp', by, () => tick({ force: by === 'manual' }), opts));
    const run = () => copy().catch((e) => console.error('[Копии]', e.message));
    setTimeout(run, FIRST_MS).unref();
    setInterval(run, HOUR).unref();
}

module.exports = {
    deps, start, tick, makeCopy, checkNow, list, snapshot, fileOf, placeInfo, setPlace, forTelegram, exclusive,
    keepCopies, parseName, copyName, isoWeek, rotate, run7z, pwArg, NAME_RE, MARK_FILE, BACKUPS_DIR,
};
