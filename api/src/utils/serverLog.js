const fs = require('fs');
const path = require('path');
const util = require('util');

// Журнал сервера для «О программе»: docker rm стирает журнал контейнера, а достать его человеку на Windows или NAS
// трудно. Держим в памяти последние предупреждения и ошибки с запуска. Память ограничена: 500 записей по 2000 знаков.
// Наружу строки идут только через services/problemReport.js: здесь они как есть, с ключами и именами игр
const MAX_LINES = 500;
const MAX_CHARS = 2000;
const lines = [];
let total = 0;
// Обычные сообщения (console.log) — для вкладки «Журнал»: отдельный запас, чтобы они не вытесняли предупреждения из отчёта, и без
// записи на диск: с них за день набегают мегабайты. seq — общий порядок записей двух запасов
const MAX_INFO = 1000;
const INFO_CHARS = 1000;
const infos = [];
// Повторы одинаковой строки: «уровень\nтекст» → запись в кольце; keyOf — обратно, чтобы убрать из карты вытесненную запись
const REPEAT_MS = 60 * 60e3;
const byText = new Map();
const keyOf = new WeakMap();
let seq = 0;
let busy = false;

function remember(level, args) {
    // Свой inspect у объекта может сам что-то написать в console: второй раз сюда не входим
    if (busy) return;
    busy = true;
    try {
        const text = util.stripVTControlCharacters(util.formatWithOptions({ depth: 2, maxArrayLength: 20, maxStringLength: MAX_CHARS, breakLength: Infinity }, ...args));
        if (level === 'info') {
            infos.push({ at: Date.now(), seq: ++seq, level, text: text.slice(0, INFO_CHARS), cut: text.length > INFO_CHARS });
            if (infos.length > MAX_INFO) infos.shift();
            return;
        }
        const now = Date.now();
        const cut = text.slice(0, MAX_CHARS);
        // Одна и та же строка снова и снова (служба раз в минуту жалуется на одно и то же) не должна заполнять всё кольцо и
        // вытеснять настоящие предупреждения: повтор в течение часа — не новая запись, а счётчик у прежней
        const key = `${level}\n${cut}`;
        const same = byText.get(key);
        if (same && now - (same.last || same.at) < REPEAT_MS && lines.includes(same)) {
            same.count = (same.count || 1) + 1;
            same.last = now;
            total++;
            toDisk(same, key);
            return;
        }
        const entry = { at: now, seq: ++seq, level, text: cut, cut: text.length > MAX_CHARS };
        lines.push(entry);
        byText.set(key, entry);
        keyOf.set(entry, key);
        if (lines.length > MAX_LINES) {
            const old = lines.shift();
            const oldKey = keyOf.get(old);
            if (byText.get(oldKey) === old) byText.delete(oldKey);
        }
        total++;
        toDisk(entry, key);
    } catch {
        // Журнал не должен ломать саму запись в консоль
    } finally {
        busy = false;
    }
}

// Обёртка не зависит от this и зовёт прежний метод с теми же аргументами: так .catch(console.error) и подмены console
// в тестах работают как раньше. Второй вызов ничего не делает. Потоки (dlaFilesWorker) пишут в свой console — их тут нет
let wrapped = false;
function capture() {
    if (wrapped) return;
    wrapped = true;
    for (const [method, level] of [['warn', 'warn'], ['error', 'error'], ['log', 'info'], ['info', 'info']]) {
        const original = console[method];
        console[method] = (...args) => {
            remember(level, args);
            return original.apply(console, args);
        };
    }
}

// Память живёт до перезапуска, а пересоздают контейнер как раз после сбоя. Поэтому те же строки пишем в файл рядом с базой
// (по строке JSON на запись) и при следующем запуске читаем, что было в прошлый раз. Два файла по кругу: по 1 МБ, старый
// затирается. Файл лежит в папке игр, но не папка и не игра: Watcher его пропускает (utils/watchFilter.js), а сервер игр
// и библиотека отдают только пути внутри папки игры. Наружу строки уходят лишь через problemReport.js, как и из памяти
const FILE = 'server-journal.log';
const FILE_MAX = 1024 * 1024;
const BEAT_MS = 10 * 60e3;
const FLUSH_MS = 500;
const WEEK_MS = 7 * 24 * 3600e3;
const WEEK_LINES = 400;
let file = '';
let pending = [];
let flushTimer = null;
let beatTimer = null;
let size = 0;
let previousRun = null;

// Запись на диске не должна ломать сервер: нет места или права — журнал остаётся только в памяти. Сюда не пишем в console
function write(text) {
    try {
        if (size > FILE_MAX) {
            fs.renameSync(file, `${file}.1`);
            size = 0;
        }
        fs.appendFileSync(file, text, { mode: 0o600 });
        size += Buffer.byteLength(text);
    } catch {
        // Журнал в память остаётся
    }
}

function flush() {
    clearTimeout(flushTimer);
    flushTimer = null;
    if (!pending.length) return;
    const rows = pending;
    pending = [];
    write(rows.map((x) => `${JSON.stringify(clean(x, secretsNow()))}\n`).join(''));
}

// Файл лежит на диске месяцами и попадает в чужие руки вместе с папкой данных: ключи, адреса, пути и имена в нём
// не нужны. Чистим теми же правилами, что и отчёт о проблеме (services/problemReport.js), а не своими: две копии правил
// разойдутся. Модуль подключаем при записи, а не наверху: он сам читает serverLog. Правила мягкие (soft), как во вкладке
// «Журнал»: ключи, токены, куки и пароли уходят, а причина сбоя («[Seedbox] …») остаётся читаемой; строгая очистка
// превращала её в <hidden>. Имена и пути в файле остаются, как и в самой папке данных, а отчёт для GitHub чистит их
// строго ещё раз. Не получилось почистить — пишем <hidden>: лучше дыра в журнале, чем ключ в файле
function secretsNow() {
    try { return require('../services/problemReport.js').knownSecrets(); } catch { return []; }
}

function clean(x, secrets) {
    if (typeof x.text !== 'string') return x;
    try {
        return { ...x, text: require('../services/problemReport.js').redactLine(x.text, { secrets, soft: true }) };
    } catch {
        return { ...x, text: '<hidden>' };
    }
}

// Та же строка на диск — не чаще раза в 10 минут и с числом повторов: иначе за пару суток весь файл (2 МБ) — одна строка.
// Ключи держим не больше DISK_KEYS: старые выбрасываются, память не растёт
const DISK_REPEAT_MS = 10 * 60e3;
const DISK_KEYS = 200;
const diskAt = new Map();
function toDisk(entry, key) {
    if (!file) return;
    const repeat = (entry.count || 1) > 1;
    if (repeat) {
        const last = diskAt.get(key) || 0;
        if (entry.last - last < DISK_REPEAT_MS) return;
    }
    if (key) {
        diskAt.delete(key);
        diskAt.set(key, entry.last || entry.at);
        if (diskAt.size > DISK_KEYS) diskAt.delete(diskAt.keys().next().value);
    }
    pending.push({ at: repeat ? entry.last : entry.at, level: entry.level, text: entry.text, cut: entry.cut || undefined, repeat: repeat ? entry.count : undefined });
    if (!flushTimer) {
        flushTimer = setTimeout(flush, FLUSH_MS);
        flushTimer.unref?.();
    }
}

// Что было в файлах до этого запуска. Как кончился последний запуск (метка {run} … конец) — по нему clean/endedAt: метка
// {stop} в конце — остановили сами (SIGTERM, markStop); иначе оборвался, а время — последняя запись или отметка {beat},
// они идут раз в 10 минут. Строки — за неделю по всем запускам: выкладка перезапускает сервер раз в несколько часов, и
// вчерашний сбой иначе уже не виден. Читаем один раз при старте: это «неделя до этого запуска», текущий запуск виден в самом журнале. Объём держат два файла по 1 МБ и потолок WEEK_LINES
function readPrevious(dir) {
    const records = [];
    for (const name of [`${FILE}.1`, FILE]) {
        let text = '';
        try { text = fs.readFileSync(path.join(dir, name), 'utf8'); } catch { continue; }
        for (const row of text.split('\n')) {
            if (!row) continue;
            try { const x = JSON.parse(row); if (x && typeof x === 'object') records.push(x); } catch { /* оборванная строка */ }
        }
    }
    if (!records.length) return null;
    const mine = records.slice(Math.max(0, records.findLastIndex((x) => x.run)));
    const startedAt = mine[0]?.run || null;
    const stop = mine.findLast((x) => x.stop);
    const lastAt = Math.max(...mine.map((x) => Number(x.at || x.run || x.stop || x.beat) || 0));
    // Строка с repeat — «та же ещё N раз»: сама строка уже есть выше, второй раз её не показываем
    const since = Date.now() - WEEK_MS;
    const rows = records.filter((x) => (x.level === 'warn' || x.level === 'error') && typeof x.text === 'string' && !x.repeat && Number(x.at) >= since);
    const endedAt = stop ? stop.stop : lastAt || null;
    return {
        startedAt,
        clean: !!stop && mine.at(-1) === stop,
        endedAt,
        // Сколько сервер простоял до этого запуска (у оборванного endedAt — последняя отметка {beat}, точность 10 минут)
        downMs: endedAt ? Math.max(0, Date.now() - endedAt) : null,
        lines: rows.slice(-WEEK_LINES).map((x) => ({ at: Number(x.at) || 0, level: x.level, text: x.text.slice(0, MAX_CHARS), cut: !!x.cut })),
    };
}

// Вызывает server.js при настоящем запуске (не в тестах): dir — папка с library.db. Строки, что набрались до этого, уже в памяти — дописываем
function persist(dir) {
    if (file || !dir) return;
    try {
        previousRun = readPrevious(dir);
        file = path.join(dir, FILE);
        try { size = fs.statSync(file).size; } catch { size = 0; }
    } catch {
        file = '';
        return;
    }
    write(`${JSON.stringify({ run: Date.now() })}\n`);
    pending = lines.map((l) => ({ at: l.at, level: l.level, text: l.text, cut: l.cut || undefined }));
    flush();
    beatTimer = setInterval(() => write(`${JSON.stringify({ beat: Date.now() })}\n`), BEAT_MS);
    beatTimer.unref?.();
}

// Остановка по сигналу — «остановлен нормально». Синхронно: процесс сразу выходит
function markStop() {
    if (!file) return;
    flush();
    write(`${JSON.stringify({ stop: Date.now() })}\n`);
    file = '';
    clearInterval(beatTimer);
}

const recent = () => ({ lines: [...lines], total });
// Для вкладки «Журнал»: и предупреждения с ошибками, и обычные сообщения, по порядку записи
const everything = () => [...lines, ...infos].sort((a, b) => a.seq - b.seq);
const previous = () => previousRun;

module.exports = { capture, recent, everything, remember, persist, markStop, previous, MAX_LINES, MAX_CHARS, FILE };
