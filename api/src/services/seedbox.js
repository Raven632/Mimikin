const crypto = require('crypto');
const fsp = require('fs').promises;
const path = require('path');
const { Client, utils } = require('ssh2');
const { secret, setSavedSecret, seal, SECRETS } = require('../utils/secrets.js');
const inbox = require('./inbox.js');
const { ARCHIVE } = inbox;
const { backoff, Said } = require('../utils/quiet.js');
const dbService = require('../db/database.js');

// Seedbox: удалённый сервер, куда качает JDownloader (или торрент-клиент). Раз в минуту забираем оттуда по SFTP готовые
// архивы во «Входящие» и удаляем их там — дальше их берёт библиотека (services/inbox.js). Без rclone и cron: человек
// вписывает в «Настройках» адрес, логин, пароль и папку, остальное делаем сами.
// Пароль нужен один раз: заводим свой ключ (ed25519) в ~/.ssh/authorized_keys на сервере, хранится ключ, а не пароль.
// Отпечаток сервера запоминаем при настройке: подменённый сервер ключ не получит и архивы не подсунет
const EVERY_MS = 60 * 1000;
// Дольше этого после сбоя таймер не молчит (как «слишком много запросов» у MyJDownloader, services/myjd.js)
const MAX_PAUSE_MS = 15 * 60 * 1000;
// Моложе — ещё могут дописывать (торрент-клиент пишет в файл с окончательным именем; JDownloader — в «….part»)
const MIN_AGE_MS = 2 * 60 * 1000;
// JDownloader сам сказал «готово» (services/myjd.js, ready): файл уже собран, ждём только, чтобы размер перестал меняться
const READY_AGE_MS = 20 * 1000;
const READY_CHECK_MS = 3 * 1000;
// Нет ни байта дольше этого — связь мертва, хоть и не закрыта: рвём её сами (см. lostOf)
const IDLE_MS = 60 * 1000;
// Окно параллельных чтений: 64 запроса по 32 КБ в пути — потолок канала, один за другим выходит ~1 МБ/с
const CHUNK = 32768;
const WINDOW = 64;
// Недокачанный временный файл ждёт продолжения столько; старше — убираем при старте
const KEEP_TMP_MS = 6 * 60 * 60 * 1000;
// Имя в наборе «готово» живёт столько: не пришедшее за это время не должно ускорять другой архив с тем же именем
const HURRY_MS = 30 * 60 * 1000;
const TMP = /^\..+\.[0-9a-f]{8}\.seedbox$/;
const DEPTH = 3;
// Поиск настоящей папки JDownloader (см. findJd): глубже, больше запросов и больших папок не касаемся; после пустого
// поиска следующий — через 5 минут, потом 10, 20… до часа, и только пока загрузка ждёт переноса
// Пять уровней: «downloads/jdownloader2/Games/Mimikin» и ещё подпапка пакета под ней
const FIND_DEPTH = 5;
const FIND_CALLS = 150;
const FIND_BIG = 300;
const FIND_EVERY_MS = 5 * 60 * 1000;
const FIND_MAX_MS = 60 * 60 * 1000;
// Ключ подписан «mimikin-<id установки>»: при перенастройке убираем только свой прежний, не ключ соседней установки
const COMMENT = 'mimikin';

// ssh2 изредка (около 4 ключей из 1000) пишет ed25519-ключ, который сама же не читает: «Malformed OpenSSH private key».
// С таким вход по ключу не работает никогда — берём другой
function newKey(comment) {
    for (let i = 0; i < 10; i++) {
        const pair = utils.generateKeyPairSync('ed25519', { comment });
        if (!(utils.parseKey(pair.private) instanceof Error)) return pair;
    }
    throw new Error('не вышло создать ключ SSH');
}
// Имя файла с сервера — только имя: «/», «\», «..» и NUL не выпустят запись за пределы «Входящих»
const SAFE_NAME = (n) => !!n && !/[/\\\0]/.test(n) && n !== '..' && !n.startsWith('.');
// Папка второй установки (services/relay.js): «.<имя>»
const BOX_DIR = /^\.[a-z0-9_-]{1,32}$/;

// reason и params — та же причина кодом: «Настройки» пишут её на языке человека (frontend apiError.js, passWhy)
const fail = (message, reason = '', params = undefined) => Object.assign(new Error(message), { seedbox: true, reason, params });

// Сохранённая настройка: JSON { host, port, user, folder, key, hostKey }
function settings() {
    try {
        const v = JSON.parse(secret('seedbox') || 'null');
        return v?.host && v?.user && v?.key ? v : null;
    } catch { return null; }
}

// Папка на сервере — от домашней, как её показывает SFTP: «downloads/jdownloader2/Games/Mimikin»
const cleanFolder = (f) => String(f || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').replace(/^~\//, '');
// Папка обязательна и внутри домашней: пустая — это весь дом, и забирались бы все архивы оттуда
const folderError = (f) => (!f ? 'Укажите папку на сервере' : f.startsWith('/') ? 'Папка — от домашней, без «/» в начале'
    : f.split('/').includes('..') ? 'В пути к папке не должно быть «..»' : '');

// Одна неудача прохода для «Настроек»: text — на случай, если кода нет (ответ самого сервера SSH, он по-английски)
const problemOf = (e) => ({ reason: e.reason || '', params: e.params, text: e.message });

class SeedboxService {
    constructor() {
        this.dir = '';
        this.Client = Client;
        // waiting — архивы, которые ждут места на диске: имя → { need, free } (ход загрузки «Загрузить», services/myjd.js)
        this.state = { last: 0, error: '', problems: [], current: null, pulled: 0, waiting: {} };
        this.pulling = null;
        this.kept = new Set(); // забрали, а удалить на сервере не вышло — второй раз не забираем
        this.told = new Set(); // ждущие места, о которых уже написали в журнал: раз на файл, а не каждую минуту
        // Сбой, что тянется: в журнал — одна строка, пока он не прошёл, а таймер после него ждёт всё дольше (1, 2, 4, 8, 15 мин).
        // Ручной «Проверить сейчас» и сохранение настроек ждать не заставляют: backoff смотрит только таймер
        this.said = new Said();
        this.fails = 0;
        this.retryAt = 0;
        this.uploads = null;
        this.forced = async () => false;
        this.waits = {};
        // Откуда спросить, какие загрузки JDownloader ждут переноса: async () => [{ folder, names }] (services/myjd.js)
        this.waitingJobs = null;
        this.finds = 0;
        this.findAt = 0;
        // Архивы, про которые JDownloader сказал «готово» (имя → забираем раньше обычного); again — один из них ещё слишком
        // свеж, проход повторим через readyRetryMs. sleep, idleMs — для тестов
        this.hurry = new Set();
        this.hurryAt = new Map();
        // Забрали, а удалить на сервере не вышло из-за обрыва связи: удалим на следующем проходе (remote → размер)
        this.unlinkLater = new Map();
        this.again = false;
        this.readyRetryMs = 10 * 1000;
        this.idleMs = IDLE_MS;
        this.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    }

    // JDownloader закончил загрузку (services/myjd.js, advance): не ждём две минуты «чтобы не дописывали», берём сразу —
    // с проверкой, что размер не меняется (fetch)
    ready(names) {
        for (const n of names || []) { this.hurry.add(String(n).normalize('NFC')); this.hurryAt.set(String(n).normalize('NFC'), Date.now()); }
        // Проход уже идёт и этого архива мог не увидеть: без повтора он ждал бы минутного тика
        if (this.pulling) this.again = true;
        return this.pull(true);
    }

    watch(fn) { this.waitingJobs = fn; }

    // uploads — проверка места (room): архив, который не влезет вместе с игрой, не качаем, а ждём место — иначе он
    // качался бы до конца диска каждую минуту. forced(name) — «Скачать всё равно» у его загрузки (services/myjd.js)
    setDependencies({ dir, uploads = null, forced = null }) {
        this.dir = dir;
        this.uploads = uploads;
        if (forced) this.forced = forced;
    }

    // Вход: { password } или { privateKey }. Отпечаток сервера — sha256 его ключа; известен — сверяем
    connect(cfg, auth) {
        return new Promise((resolve, reject) => {
            const conn = new this.Client();
            let seen = '';
            // setNoDelay: без него ssh2 шлёт каждый пакет кусками, а сервер по Nagle ждёт ~40 мс на каждый запрос списка
            conn.on('ready', () => conn.sftp((e, sftp) => (e ? (conn.end(), reject(e)) : (conn.setNoDelay(true), resolve({ conn, sftp, hostKey: seen })))))
                // Пароль у некоторых серверов спрашивается «с клавиатуры» — отвечаем тем же паролем
                .on('keyboard-interactive', (name, instr, lang, prompts, finish) => finish(prompts.map(() => auth.password || '')))
                .on('error', reject)
                .connect({
                    // keepalive: оборванная посреди скачивания связь — ошибка через минуту, а не проход, висящий вечно
                    host: cfg.host, port: cfg.port || 22, username: cfg.user, readyTimeout: 20000, keepaliveInterval: 15000, keepaliveCountMax: 4,
                    tryKeyboard: !!auth.password, ...auth,
                    hostVerifier: (key) => {
                        seen = crypto.createHash('sha256').update(key).digest('base64');
                        return !cfg.hostKey || cfg.hostKey === seen;
                    },
                });
        });
    }

    // Настройка из «Настроек» (routes/settings.js, проверка seedbox): пароль → свой ключ на сервере → папка.
    // { ok: true, value } — value без пароля, его и сохраняем; { ok: false, message } — что не так. null не отдаём:
    // «не ответил» сохранило бы введённое как есть, с паролем
    async setup(raw) {
        try {
            return await this.configure(raw);
        } catch (e) {
            return { ok: false, message: e.message };
        }
    }

    async configure(raw) {
        let o;
        try { o = JSON.parse(raw); } catch { return { ok: false, message: 'Непонятная настройка' }; }
        const cfg = { host: o.host, port: o.port, user: o.user, folder: cleanFolder(o.folder) };
        if (folderError(cfg.folder)) return { ok: false, message: folderError(cfg.folder) };
        // id установки — прежний, если уже настраивали: тогда заменится свой старый ключ
        const id = settings()?.id || crypto.randomBytes(4).toString('hex');
        const { private: key, public: pub } = newKey(`${COMMENT}-${id}`);
        let session;
        try {
            session = await this.connect(cfg, { password: o.password });
        } catch (e) {
            return { ok: false, message: /authentication/i.test(e.message) ? 'Сервер не пустил: неверный логин или пароль' : `Сервер не ответил: ${e.message}` };
        }
        try {
            await this.addKey(session.sftp, pub, `${COMMENT}-${id}`);
            // Вписанной папки на сервере нет, а JDownloader скачивает в другую (MyJDownloader уже подключён) — берём его
            // папку, какой её видно по SFTP: человек путей руками не вводит. Вписанная и существующая (пусть пустая) — его
            const exists = await call(session.sftp, 'stat', cfg.folder).then(() => true, (e) => e.code !== 2);
            if (!exists) {
                const saveTo = (() => { try { return JSON.parse(secret('myjd') || 'null')?.folder || ''; } catch { return ''; } })();
                const there = saveTo && pickJd(await walk(session.sftp), saveTo, [], cfg.folder, 2);
                if (there) cfg.folder = there;
            }
            await this.mkdirs(session.sftp, cfg.folder);
        } catch (e) {
            return { ok: false, message: `Вошли, но настроить не вышло: ${e.message}` };
        } finally {
            session.conn.end();
        }
        const saved = { ...cfg, id, key, hostKey: session.hostKey };
        // Ключ мог не подойти (сервер пускает только по паролю) — проверяем сразу, а не через минуту
        try {
            (await this.connect(saved, { privateKey: key })).conn.end();
        } catch (e) {
            return { ok: false, message: `Сервер не принял ключ: ${e.message}` };
        }
        return { ok: true, value: JSON.stringify(saved) };
    }

    // Чужие ключи в authorized_keys — вход человека на его сервер: не прочитали файл (кроме «нет такого») — не пишем.
    // Пишем во временный и переименовываем: оборвись запись — прежний файл цел
    async addKey(sftp, pub, comment) {
        await call(sftp, 'mkdir', '.ssh', { mode: 0o700 }).catch(() => {});
        const file = '.ssh/authorized_keys';
        const exists = await call(sftp, 'stat', file).then(() => true, (e) => { if (e.code === 2) return false; throw e; });
        const text = exists ? await readText(sftp, file) : '';
        const lines = text.split('\n').filter((l) => l.trim() && !l.trim().endsWith(` ${comment}`));
        lines.push(pub);
        const tmp = `${file}.${comment}.tmp`;
        await writeText(sftp, tmp, `${lines.join('\n')}\n`);
        // Переименование поверх — расширение OpenSSH; без него — удалить старый и переименовать (окно в миг)
        const swapped = await call(sftp, 'ext_openssh_rename', tmp, file).then(() => true, () => false);
        if (!swapped) {
            if (exists) await call(sftp, 'unlink', file);
            await call(sftp, 'rename', tmp, file);
        }
        await call(sftp, 'chmod', file, 0o600).catch(() => {});
        await call(sftp, 'chmod', '.ssh', 0o700).catch(() => {});
    }

    async mkdirs(sftp, folder) {
        let cur = '';
        for (const part of folder.split('/').filter(Boolean)) {
            cur = cur ? `${cur}/${part}` : part;
            await call(sftp, 'mkdir', cur).catch(() => {});
        }
        await call(sftp, 'stat', folder).catch(() => { throw fail(`Нет папки ${folder}`, 'seedbox-no-folder', { folder }); });
    }

    // Один проход: готовые архивы — во «Входящие», с сервера — долой. Распакованное (папки игр) не трогаем
    // Ручной проход («Проверить сейчас», сохранение настроек) поиск папки не откладывает; таймер — по паузе
    pull(timer = false) {
        if (!timer) { this.finds = 0; this.findAt = 0; }
        this.pulling ??= this.pass().finally(() => { this.pulling = null; });
        return this.pulling;
    }

    async pass() {
        const cfg = settings();
        if (!cfg || !this.dir || folderError(cfg.folder)) return;
        // Другой сервер или папка — прежние неудачные поиски не в счёт
        const sig = `${cfg.host}|${cfg.port}|${cfg.user}|${cfg.folder}`;
        if (this.sig !== sig) { this.sig = sig; this.finds = 0; this.findAt = 0; }
        let session;
        let bad = false; // «ждёт места» — не сбой: диск освободят, и пойдёт
        this.said.begin();
        let watch = null;
        let lost = false;
        const wasLost = this.state.problems.find((p) => p.reason === 'seedbox-lost');
        try {
            session = await this.connect(cfg, { privateKey: cfg.key });
            // Связь оборвалась — ssh2 больше не отвечает ни на readdir, ни на чтение (закрывает канал мёртвой связи и
            // ждёт ответа). Поэтому каждый запрос к серверу ждём наперегонки с обрывом связи (watch.race)
            watch = lostOf(session.conn, this.idleMs);
            const { race } = watch;
            await this.unlinkPending(session.sftp, race);
            let files = await race(this.archives(session.sftp, cfg.folder, 0));
            // Папки вторых установок, «.<имя>» (services/relay.js): JDownloader качал для них — переносим в такие же папки
            // у себя, «Входящие» их не берут, оттуда архивы забирает сама вторая. Только связанные — у них папка во
            // «Входящих» уже есть (её заводит «Связать»); чужие скрытые (.cache, .local) на сервере не трогаем
            for (const e of await race(call(session.sftp, 'readdir', cfg.folder))) {
                if (!e.attrs.isDirectory() || !BOX_DIR.test(e.filename) || !(await fsp.stat(path.join(this.dir, e.filename)).catch(() => null))?.isDirectory()) continue;
                files.push(...(await race(this.archives(session.sftp, `${cfg.folder}/${e.filename}`, 0))).map((f) => ({ ...f, box: e.filename })));
            }
            if (!files.length) files = await race(this.relocate(session.sftp, cfg));
            // Один плохой архив (права, диск) не держит остальные: ошибку запоминаем, идём дальше. Обрыв связи — конец прохода
            const errors = [];
            this.waits = {};
            for (const f of files) {
                await this.fetch(session.sftp, f, watch).catch((e) => {
                    if (e.lost) throw e;
                    errors.push(e);
                    if (e.quiet) return;
                    bad = true;
                    this.said.say(`${f.remote}\n${e.message}`, '[Seedbox]', e.message);
                });
            }
            this.state.error = errors.map((e) => e.message).join('; ');
            this.state.problems = errors.map(problemOf);
            this.state.waiting = this.waits;
        } catch (e) {
            this.state.error = e.message;
            // После обрыва первая же попытка связаться может не удаться: строку «пробую снова» не стираем ошибкой подключения
            this.state.problems = [!session && wasLost ? { ...wasLost, text: e.message } : problemOf(e)];
            lost = !!e.lost;
            bad = true;
            this.said.say(`pass\n${e.message}`, '[Seedbox]', e.message);
        } finally {
            watch?.off();
            session?.conn.end();
            this.said.end();
            this.settle(bad, lost);
            this.state.last = Date.now();
            this.state.current = null;
            // Скачанное только-только JDownloader'ом ещё не «созрело» — глянем снова, не дожидаясь минуты
            if (this.again) { this.again = false; setTimeout(() => this.pull(true), this.readyRetryMs).unref(); }
        }
    }

    // Ничего не нашли, а загрузка JDownloader ждёт переноса: частая причина — в «Настройках» папка из самого JDownloader
    // («/output/Games/Mimikin» в его контейнере), а по SFTP та же папка лежит иначе («downloads/jdownloader2/Games/Mimikin»).
    // Ищем её сами; нашлась одна — забираем оттуда и запоминаем. Архивы возвращаем, как archives()
    async relocate(sftp, cfg) {
        if (!this.waitingJobs || Date.now() < this.findAt) return [];
        const jobs = await this.waitingJobs().catch(() => []);
        if (!jobs.length) { this.finds = 0; return []; }
        // Один обход на все ждущие загрузки: запросов к серверу — не больше FIND_CALLS за проход
        const tree = await walk(sftp);
        if (tree.error) this.said.say(`find\n${tree.error}`, '[Seedbox] поиск папки JDownloader:', tree.error);
        let found = '';
        for (const j of jobs) {
            found = pickJd(tree, j.folder, j.names || [], cfg.folder);
            if (found) break;
        }
        if (!found) {
            this.finds += 1;
            this.findAt = Date.now() + backoff(this.finds, FIND_EVERY_MS, FIND_MAX_MS);
            return [];
        }
        this.finds = 0;
        await this.adopt(cfg, found);
        return this.archives(sftp, found, 0);
    }

    // Новая папка — в настройку (зашифрованной, как routes/settings.js) и в память; хост, логин и ключ — те же.
    // Пока искали, человек мог сохранить другой seedbox: тогда его настройку не трогаем, архивы просто забираем
    async adopt(cfg, folder) {
        const now = settings();
        if (!now || ['host', 'port', 'user', 'key', 'hostKey', 'folder'].some((k) => now[k] !== cfg[k])) return;
        console.log(`[Seedbox] папка JDownloader найдена: ${cfg.folder} → ${folder}`);
        const next = JSON.stringify({ ...cfg, folder });
        try {
            const key = SECRETS.seedbox.setting;
            await dbService.get().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, seal(next, key)]);
        } catch (e) {
            console.error('[Seedbox]', e.message);
        }
        setSavedSecret('seedbox', next);
    }

    // Итог прохода: сколько неудач подряд и когда таймеру можно пробовать снова
    // Обрыв связи — не сбой сервера: счёт неудач не растёт, повтор через обычную минуту (иначе три минуты без Wi-Fi
    // растягивались бы на пять-шесть)
    settle(bad, lost = false) {
        const was = this.fails;
        this.fails = lost ? this.fails : bad ? this.fails + 1 : 0;
        this.retryAt = Date.now() + (lost ? EVERY_MS / 2 : backoff(this.fails, EVERY_MS, MAX_PAUSE_MS));
        if (was && !this.fails) console.log('[Seedbox] снова работает');
    }

    // Архивы в папке и в подпапках пакетов (JDownloader кладёт пакет в свою). В папку, где лежат не только архивы
    // (распакованная игра: Game.exe, www/…), не заходим — её data.zip не наш
    async archives(sftp, dir, depth) {
        const out = [];
        for (const n of [...this.hurry]) if (Date.now() - (this.hurryAt.get(n) || Date.now()) > HURRY_MS) { this.hurry.delete(n); this.hurryAt.delete(n); }
        const list = (await call(sftp, 'readdir', dir)).filter((e) => SAFE_NAME(e.filename));
        // Распакованная игра — по её же списку, до спуска: иначе обход лез бы на три уровня в каждую такую папку (сотни запросов)
        if (depth > 0 && list.some((e) => !e.attrs.isDirectory() && !ARCHIVE.test(e.filename) && !/\.part$/i.test(e.filename))) return [];
        for (const e of list) {
            const p = `${dir}/${e.filename}`;
            if (e.attrs.isDirectory()) {
                if (depth < DEPTH) out.push(...await this.archives(sftp, p, depth + 1));
            } else if (ARCHIVE.test(e.filename) && !this.kept.has(`${p}\n${e.attrs.size}`)) {
                const age = Date.now() - e.attrs.mtime * 1000;
                const early = age < MIN_AGE_MS && this.hurry.has(e.filename.normalize('NFC'));
                if (early && age < READY_AGE_MS) this.again = true;
                if (age >= MIN_AGE_MS || (early && age >= READY_AGE_MS)) out.push({ remote: p, name: e.filename, size: e.attrs.size, mtime: e.attrs.mtime, early });
            }
        }
        return out;
    }

    // Сначала во временный «.…» (его «Входящие» не берут), потом сверка размера и переименование, и только тогда —
    // удаление на сервере. Связь оборвалась — временный файл остаётся (в нём начало без дыр), следующий проход докачает
    // с его размера; на сервере архив изменился (другой размер или время) — имя временного другое, качаем заново
    async fetch(sftp, f, watch) {
        const dir = f.box ? path.join(this.dir, f.box) : this.dir;
        await fsp.mkdir(dir, { recursive: true });
        const dest = path.join(dir, path.basename(f.name.normalize('NFC')));
        if (await fsp.stat(dest).catch(() => null)) return; // такой уже ждёт во «Входящих» — не затираем
        // Места нет — архив остаётся на сервере, следующий проход проверит снова
        const name = f.name.normalize('NFC');
        const key = crypto.createHash('sha1').update(`${f.remote}\n${f.size}\n${f.mtime}`).digest('hex').slice(0, 8);
        const tmp = path.join(dir, `.${path.basename(f.name)}.${key}.seedbox`);
        await inbox.dropOrphans(dir, path.basename(f.name), tmp);
        // Уже скачанное временным файлом занимает диск: докачка не должна ждать места, как новая загрузка
        const have = await fsp.stat(tmp).then((st) => st.size, () => 0);
        const room = this.uploads ? await this.uploads.room({ size: f.size, have: have < f.size ? have : 0, force: await this.forced(name), name }).catch(() => null) : null;
        if (room && !room.ok) {
            this.waits[name] = { need: room.need, free: room.free };
            if (!this.told.has(f.remote)) { this.told.add(f.remote); console.warn(`[Seedbox] ${f.name}: ждёт места — ${room.text}`); }
            throw Object.assign(fail(`Ждёт места: ${f.name} — ${room.text}`, 'pull-space', { name: f.name }), { quiet: true });
        }
        this.told.delete(f.remote);
        // «Готово» от JDownloader, а файл моложе двух минут: пока размер не стоит на месте, не берём
        if (f.early) {
            await this.sleep(READY_CHECK_MS);
            const now = await watch.race(call(sftp, 'stat', f.remote)).catch((e) => { if (e.lost) throw e; return null; });
            if (!now || now.size !== f.size || now.mtime !== f.mtime) { this.again = true; return; }
        }
        // Продолжаем с целого куска: хвост последней записи при падении процесса мог не дописаться
        const from = have > f.size ? 0 : have - (have % CHUNK);
        this.state.current = { name, got: from, total: f.size };
        const ctl = new AbortController();
        const run = readTo(sftp, f.remote, tmp, from, f.size, ctl.signal, (got) => { watch.poke(); if (this.state.current) this.state.current.got = got; });
        run.catch(() => {});
        let keep = false;
        try {
            watch.poke();
            try { await watch.race(run); } catch (e) {
                keep = !!e.lost; // оборвалась связь, а не файл: начало годится для докачки
                ctl.abort(e);
                await run.catch(() => {}); // дописывать в файл больше некому — только тогда он «свободен»
                throw e;
            }
            watch.quiet();
            const st = await fsp.stat(tmp);
            if (st.size !== f.size) throw fail(`${f.name}: пришло ${st.size} байт из ${f.size}`, 'pull-short', { name: f.name, got: st.size, size: f.size });
            // Пока качали, файл на сервере могли дописать или заменить: взяли бы обрезанное, а целое удалили бы
            const now = await watch.race(call(sftp, 'stat', f.remote)).catch((e) => { if (e.lost) throw e; return null; });
            if (!now || now.size !== f.size || now.mtime !== f.mtime) {
                this.again = true;
                await fsp.rm(tmp, { force: true });
                return;
            }
            await fsp.rename(tmp, dest);
        } catch (e) {
            watch.quiet();
            if (!keep) await fsp.rm(tmp, { force: true });
            throw e;
        }
        this.hurry.delete(name);
        this.hurryAt.delete(name);
        // Пришёл целым, сверенный по размеру: «Входящим» не ждать, пока он «уляжется» (services/inbox.js, vouch)
        if (!f.box) inbox.vouch(dest);
        this.state.pulled += 1;
        // Не удалился — помним до перезапуска, иначе после импорта он пришёл бы снова и встал в библиотеку второй раз
        await watch.race(call(sftp, 'unlink', f.remote)).catch((e) => {
            if (e.code === 2) return; // уже нет (JDownloader сам убрал после распаковки) — это и нужно
            this.kept.add(`${f.remote}\n${f.size}`);
            // Обрыв после переименования: архив уже во «Входящих» и скоро уйдёт в библиотеку — второй раз не качаем,
            // а удалить на сервере попробуем на следующем проходе
            if (e.lost) { this.unlinkLater.set(f.remote, f.size); throw e; }
            throw fail(`${f.name}: забран, но на сервере не удалён (${e.message}) — удалите его там сами`, 'seedbox-kept', { name: f.name });
        });
        console.log(`[Seedbox] ${f.name}: во «Входящих», ${Math.round(f.size / 1048576)} МБ${from ? ` (докачано с ${Math.round(from / 1048576)} МБ)` : ''}`);
    }

    // Временные «.…seedbox» старше KEEP_TMP_MS — хвосты оборванных переносов (их уже не докачать): во «Входящих» и в папках вторых установок
    async sweep() {
        if (!this.dir) return;
        const dirs = [this.dir];
        for (const e of await fsp.readdir(this.dir, { withFileTypes: true }).catch(() => [])) if (e.isDirectory() && BOX_DIR.test(e.name)) dirs.push(path.join(this.dir, e.name));
        for (const d of dirs) {
            for (const n of await fsp.readdir(d).catch(() => [])) {
                if (!TMP.test(n)) continue;
                const st = await fsp.stat(path.join(d, n)).catch(() => null);
                if (st?.isFile() && Date.now() - st.mtimeMs > KEEP_TMP_MS) await fsp.rm(path.join(d, n), { force: true });
            }
        }
    }

    // Забранные при обрыве связи, но не удалённые на сервере (unlinkLater): повторяем удаление. Нет такого — и хорошо
    async unlinkPending(sftp, race) {
        for (const remote of [...this.unlinkLater.keys()]) {
            const ok = await race(call(sftp, 'unlink', remote)).then(() => true, (e) => { if (e.lost) throw e; return e.code === 2; });
            if (ok) this.unlinkLater.delete(remote);
        }
    }

    status() {
        const cfg = settings();
        return { set: !!cfg, host: cfg?.host || '', port: cfg?.port || 22, user: cfg?.user || '', folder: cfg?.folder || '', ...this.state };
    }

    start() {
        setInterval(() => { if (Date.now() >= this.retryAt) this.pull(true); }, EVERY_MS).unref();
        // Сначала уборка: иначе старый временный файл мог бы удалиться прямо под докачкой первого прохода
        setTimeout(async () => { await this.sweep().catch(() => {}); this.pull(true); }, 10 * 1000).unref();
    }
}

// Обход домашней папки по SFTP: путь → список записей. Не глубже FIND_DEPTH и не больше FIND_CALLS запросов; скрытые и
// огромные папки не открываем. Первая ошибка сервера — в error (молча вернуть «не нашли» значило бы скрыть причину)
async function walk(sftp) {
    const dirs = new Map();
    let error = '';
    let calls = 0;
    let level = [''];
    for (let depth = 0; depth <= FIND_DEPTH && level.length; depth++) {
        const next = [];
        for (const dir of level) {
            if (calls >= FIND_CALLS) break;
            calls += 1;
            let list;
            try { list = await call(sftp, 'readdir', dir || '.'); } catch (e) { error ||= e.message; continue; }
            if (list.length > FIND_BIG) continue;
            dirs.set(dir, list);
            if (depth < FIND_DEPTH) for (const e of list) if (e.attrs.isDirectory() && SAFE_NAME(e.filename)) next.push(dir ? `${dir}/${e.filename}` : e.filename);
        }
        level = next;
    }
    return { dirs, error };
}

// Папка JDownloader (saveTo, как он её видит у себя) — какая она по SFTP от домашней. Берём папки, чей путь кончается
// хвостом путей saveTo («Games/Mimikin»), самый длинный хвост главнее; с names — в ней (или в подпапке пакета) лежит один
// из этих архивов, без names — папка не пуста и хвост из minTail частей. Одна подходящая — её имя, несколько или ни одной —
// '' (гадать не будем)
function pickJd({ dirs }, saveTo, names, skip, minTail = 1) {
    const want = String(saveTo || '').replace(/\\/g, '/').split('/').filter((x) => x && !/^[A-Za-z]:$/.test(x));
    if (!want.length) return '';
    const tailOf = (p) => {
        const got = p.split('/');
        let k = 0;
        while (k < got.length && k < want.length && got[got.length - 1 - k] === want[want.length - 1 - k]) k++;
        return k;
    };
    const wanted = new Set(names.map((n) => n.normalize('NFC')));
    const best = new Map(); // папка → длина хвоста
    for (const [dir, list] of dirs) {
        const files = list.filter((e) => !e.attrs.isDirectory());
        if (!(wanted.size ? files.some((e) => wanted.has(e.filename.normalize('NFC'))) : files.length)) continue;
        // Архив в подпапке пакета: папка JDownloader — на уровень выше
        const here = dir ? tailOf(dir) : 0;
        const up = here ? dir : dir.split('/').slice(0, -1).join('/');
        const k = here || (up ? tailOf(up) : 0);
        if (k >= minTail && up && up !== skip) best.set(up, k);
    }
    const top = Math.max(0, ...best.values());
    const tops = [...best].filter(([, k]) => k === top).map(([p]) => p);
    return tops.length === 1 ? tops[0] : '';
}

// Обрыв связи или тишина дольше idleMs → lost отклоняется (и связь рвём сами). ssh2 после обрыва присылает ошибку
// (Keepalive timeout), но запросы в пути не отпускает — без этого проход висел до перезапуска.
// race(p) — ждать p, но не дольше обрыва; poke — «байты идут» (сброс таймера простоя); quiet — таймер простоя не нужен
function lostOf(conn, idleMs = 0) {
    let timer = null;
    let gone = () => {};
    const lost = new Promise((_, reject) => {
        gone = (why) => reject(Object.assign(fail(`Связь с сервером оборвалась (${why})`, 'seedbox-lost', { why }), { lost: true }));
    });
    lost.catch(() => {});
    const onClose = () => gone('close');
    const onError = (e) => gone(e.message);
    conn.once('close', onClose);
    conn.on('error', onError);
    const quiet = () => clearTimeout(timer);
    return {
        lost,
        quiet,
        poke: () => {
            if (!idleMs) return;
            quiet();
            timer = setTimeout(() => { gone(`нет данных ${Math.round(idleMs / 1000)} с`); conn.destroy?.(); }, idleMs);
        },
        // Каждый запрос — под таймером простоя: связь «жива», а SFTP молчит — тоже обрыв (чтение продлевает его через poke)
        race: async (p) => {
            if (idleMs) { quiet(); timer = setTimeout(() => { gone(`нет данных ${Math.round(idleMs / 1000)} с`); conn.destroy?.(); }, idleMs); }
            try { return await Promise.race([p, lost]); } finally { quiet(); }
        },
        off: () => { quiet(); conn.off('close', onClose); conn.off('error', onError); },
    };
}

// Файл с сервера своим циклом: окно параллельных чтений, но пишем строго по порядку — на диске всегда начало файла без
// дыр, поэтому оборванное докачивается с его размера. fastGet из ssh2 пишет вразнобой и после обрыва не отвечает.
// signal отменяет: после отмены в файл больше не пишем
async function readTo(sftp, remote, tmp, from, size, signal, step) {
    // После обрыва связи ssh2 на open уже не ответит: ждём открытие наперегонки с отменой
    if (signal.aborted) throw signal.reason || new Error('отменено');
    const handle = await new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason || new Error('отменено')), { once: true });
        sftp.open(remote, 'r', (e, h) => (e ? reject(e) : resolve(h)));
    });
    const fd = await fsp.open(tmp, from ? 'r+' : 'w');
    let tail = Promise.resolve();
    try {
        await fd.truncate(from);
        await new Promise((resolve, reject) => {
            const got = new Map(); // позиция → кусок, ждёт своей очереди на запись
            const redo = []; // недочитанные хвосты кусков: [позиция, длина]
            let next = from;
            let written = from;
            let flying = 0;
            let writing = false;
            let over = false;
            const end = (e) => { if (over) return; over = true; signal.removeEventListener('abort', onAbort); e ? reject(e) : resolve(); };
            const onAbort = () => end(signal.reason || new Error('отменено'));
            const pump = () => {
                while (!over && flying < WINDOW && (redo.length || (next < size && next - written < WINDOW * CHUNK))) {
                    let pos; let len;
                    if (redo.length) [pos, len] = redo.shift();
                    else { pos = next; len = Math.min(CHUNK, size - next); next += len; }
                    const buf = Buffer.allocUnsafe(len);
                    flying += 1;
                    sftp.read(handle, buf, 0, len, pos, (e, n) => {
                        flying -= 1;
                        if (over) return;
                        if (e) return end(e);
                        if (!n) return end(fail(`пришло ${written} байт из ${size}`, 'pull-short', { name: path.basename(remote), got: written, size }));
                        got.set(pos, buf.subarray(0, n));
                        if (n < len) redo.push([pos + n, len - n]);
                        flush();
                        pump();
                    });
                }
            };
            const flush = () => {
                if (writing) return;
                writing = true;
                tail = (async () => {
                    try {
                        while (!over && got.has(written)) {
                            const b = got.get(written);
                            got.delete(written);
                            await fd.write(b, 0, b.length, written);
                            written += b.length;
                            step(written);
                            pump();
                        }
                        if (!over && written >= size) end();
                    } catch (e) { end(e); } finally { writing = false; }
                })();
            };
            signal.addEventListener('abort', onAbort, { once: true });
            flush();
            pump();
        });
    } finally {
        await tail;
        await fd.close();
        // Закрыть ручку на сервере: мёртвая связь не ответит — не ждём
        try { sftp.close(handle, () => {}); } catch { /* связь уже закрыта */ }
    }
}

const call = (sftp, method, ...args) => new Promise((resolve, reject) => sftp[method](...args, (e, r) => (e ? reject(e) : resolve(r))));

const readText = (sftp, file) => new Promise((resolve, reject) => {
    let text = '';
    sftp.createReadStream(file, { encoding: 'utf8' }).on('data', (d) => { text += d; }).on('end', () => resolve(text)).on('error', reject);
});

const writeText = (sftp, file, text) => new Promise((resolve, reject) => {
    const s = sftp.createWriteStream(file, { mode: 0o600 });
    s.on('close', resolve).on('error', reject);
    s.end(text);
});

module.exports = new SeedboxService();
module.exports.SeedboxService = SeedboxService;
module.exports.cleanFolder = cleanFolder;
module.exports.newKey = newKey;
