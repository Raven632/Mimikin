// Сейвы, которые лежат не там, где игра их ищет: свои файлы сейвов в папке игры (из архива, сделанного на компьютере) и
// папка сейвов от прошлой копии игры (игру удалили или добавили заново под другим именем). Сами по себе они игре не
// видны, а человек их ждёт. Берём только по ответу человека: копируем в хранилище сейвов того, кто ответил
// (utils/personStores.js), занятый слот уходит в историю слотов (savestore.importSaves), источник остаётся как был.
// В папку игры ничего не пишем — только читаем.
const fsp = require('fs').promises;
const path = require('path');
const { within } = require('./within.js');
const crypto = require('crypto');
const { GAMES_DIR } = require('../config/index.js');
const { isSlotKey } = require('./savestore.js');
const zlib = require('zlib');
const { readProgress, parseSave, isRgssRaw, rgssSaveTime } = require('./saveprogress.js');
const { sameGame } = require('./audit.js');

// В архиве с компьютера сейвы называются так, как их пишет сама игра: file1.rpgsave
// у MV и file1.rmmzsave у MZ. Движок же в браузере спрашивает сейв по своему ключу —
// «RPG File1» у MV и «MZ_file1» у MZ, — а мы храним файл под этим ключом. Без
// переименования импортированные сейвы в игре просто не появлялись, а файлы MZ
// вдобавок удалялись как посторонние. Содержимое у файла и у браузерного хранилища
// одинаковое, поэтому достаточно правильно назвать.
function desktopSaveKey(file) {
    const m = file.match(/^(.+)\.(rpgsave|rmmzsave)$/i);
    if (!m) return null;
    const [, name, ext] = m;
    return ext.toLowerCase() === 'rmmzsave'
        ? `MZ_${name}`
        : `RPG ${name.charAt(0).toUpperCase()}${name.slice(1)}`;
}

// На каком движке игра: MZ — js/rmmz_core.js, MV — js/rpg_core.js (в корне или в www). 'mv' | 'mz' | '' (не узнали — не проверяем)
async function engineOf(gameId, gamesDir = GAMES_DIR) {
    const root = path.join(gamesDir, path.basename(gameId));
    const has = (...p) => fsp.access(path.join(root, ...p)).then(() => true, () => false);
    if (await has('js', 'rmmz_core.js') || await has('www', 'js', 'rmmz_core.js')) return 'mz';
    if (await has('js', 'rpg_core.js') || await has('www', 'js', 'rpg_core.js')) return 'mv';
    return '';
}
// Сейв чужого движка: ключ MZ («MZ_file1») у MV-игры и «RPG File1» у MZ-игры. Игра его не прочтёт, а заменит им свои config/global
const wrongEngine = (key, engine) => (engine === 'mv' && /^MZ_/i.test(key)) || (engine === 'mz' && /^RPG /i.test(key));

// Где сама игра на компьютере держит сейвы: у MV — www/save, у MZ — save
const FOLDER_SAVES = [['www', 'save'], ['save']];
// Ответы человека («взял», «не нужно») — рядом с его сейвами. Точка в начале: это не игра, ревизия такую папку не считает
const ANSWERS_DIR = '.found';

const decodeName = (name) => { try { return decodeURIComponent(name); } catch { return name; } };

// Файлы сейвов в папке игры → [{ key, file, at }]. Пока в слотах пусто (одни config/global) — вопрос задавать не о чем
async function folderSaves(gameId, gamesDir = GAMES_DIR) {
    for (const rel of FOLDER_SAVES) {
        const dir = path.join(gamesDir, path.basename(gameId), ...rel);
        const found = [];
        for (const name of await fsp.readdir(dir).catch(() => [])) {
            const key = desktopSaveKey(name);
            if (!key) continue;
            const file = path.join(dir, name);
            const st = await fsp.stat(file).catch(() => null);
            // Ссылка наружу (из архива) — не сейв: иначе «Взять» прочитало бы чужой файл в сейв человека
            if (st && st.isFile() && await within(path.join(gamesDir, path.basename(gameId)), file)) found.push({ key, file, at: st.mtimeMs, size: st.size });
        }
        if (found.some((f) => isSlotKey(f.key))) return found;
    }
    return [];
}

// Слот меньше этого времени игры — заглушка: сейв из архива сборщика или автосейв (MZ «file0») от первого запуска «проверить, работает ли».
// По 18 играм владельца заглушки были до 10 минут, настоящие — от 13. Предлагать такое — значит каждой новой игре
// показывать «Найдены сейвы» ни о чём
const REAL_SLOT_SECONDS = 15 * 60;

// Сколько наиграно в слоте, секунды; null — прочитать не вышло (чужой формат, битый файл, нет счётчика). Такой слот
// считаем настоящим: лучше спросить лишний раз, чем потерять чужой сейв. key — имя слота («Save01.rvdata2» у RGSS: от него зависит частота кадров)
function slotSeconds(raw, key) {
    try {
        if (isRgssRaw(raw)) return rgssSaveTime(raw, key);
        const frames = parseSave(raw)?.system?._framesOnSave;
        return Number.isFinite(frames) ? Math.max(0, Math.floor(frames / 60)) : null;
    } catch {
        return null;
    }
}
const isReal = (seconds) => seconds === null || seconds >= REAL_SLOT_SECONDS;

// Файл сейва с компьютера как текст. MZ пишет его сжатым zlib (байты, не текст): как utf8 он не прочитается, поэтому
// распаковываем из буфера. Не вышло — читаем как текст
async function readSaveText(file) {
    const buf = await fsp.readFile(file).catch(() => null);
    if (!buf) return null;
    if (buf[0] === 0x78) {
        try { return zlib.inflateSync(buf).toString('utf8'); } catch {}
    }
    return buf.toString('utf8');
}

// Подпись набора файлов: сменились сейвы — вопрос задаём заново
const signature = (files) => crypto.createHash('sha1')
    .update(files.map((f) => `${f.key}:${f.size}:${Math.round(f.at)}`).sort().join('\n')).digest('hex').slice(0, 16);

const answersFile = (root, gameId) => path.join(root, ANSWERS_DIR, `${encodeURIComponent(path.basename(gameId))}.json`);

async function readAnswers(root, gameId) {
    try {
        const a = JSON.parse(await fsp.readFile(answersFile(root, gameId), 'utf8'));
        return { folder: typeof a.folder === 'string' ? a.folder : '', previous: Array.isArray(a.previous) ? a.previous.map(String) : [] };
    } catch {
        return { folder: '', previous: [] };
    }
}

async function writeAnswer(root, gameId, { folder, previous }) {
    const now = await readAnswers(root, gameId);
    if (folder) now.folder = folder;
    if (previous && !now.previous.includes(previous)) now.previous.push(previous);
    const file = answersFile(root, gameId);
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, JSON.stringify(now), 'utf8');
}

// Папки сейвов без игры в хранилище root. ids — все игры библиотеки (и на полке: их сейвы ждут игру)
async function orphanSaveDirs(root, ids) {
    const entries = await fsp.readdir(root, { withFileTypes: true }).catch(() => []);
    return entries.filter((e) => e.isDirectory() && !e.name.startsWith('.') && !ids.has(e.name)).map((e) => e.name);
}

// Что в папке сейвов без игры: слотов, сколько наиграно (по самому «продвинутому» слоту), когда сохранялись
async function orphanInfo(root, dir) {
    const names = (await fsp.readdir(path.join(root, dir)).catch(() => [])).filter((n) => n.endsWith('.json'));
    const slots = names.filter((n) => isSlotKey(decodeName(n.slice(0, -5)))).length;
    if (!slots) return null;
    const progress = await readProgress(dir, root).catch(() => null);
    let at = progress?.savedAt || 0;
    if (!at) for (const n of names) at = Math.max(at, (await fsp.stat(path.join(root, dir, n)).catch(() => ({ mtimeMs: 0 }))).mtimeMs);
    return { dir, slots, minutes: Math.round((progress?.playtime || 0) / 60), at: Math.round(at) };
}

// Настоящие слоты папки сейвов без игры: [{ name, seconds }] — по файлам *.json, которые isSlotKey считает слотами
async function realSlotsOf(root, dir) {
    const out = [];
    for (const name of await fsp.readdir(path.join(root, dir)).catch(() => [])) {
        if (!name.endsWith('.json')) continue;
        const key = decodeName(name.slice(0, -5));
        if (!isSlotKey(key)) continue;
        const raw = await fsp.readFile(path.join(root, dir, name), 'utf8').catch(() => null);
        if (raw === null) continue;
        const seconds = slotSeconds(raw, key);
        if (isReal(seconds)) out.push({ name, seconds });
    }
    return out;
}

// Подходит ли папка к игре: то же название без версии, тот же код игры (audit.sameGame). Папка названа по игре,
// у которой имя папки могло быть и «Game_v1.0», и просто кодом
const matches = (row, dir) => sameGame({ id: row.id, title: row.title, link: row.link }, { id: dir, title: dir, link: '' })
    || sameGame({ id: row.id, title: row.id, link: '' }, { id: dir, title: dir, link: '' });

// Что предложить человеку для игры row: сейвы в её папке (если ещё не взяты и не отклонены) и подходящие папки без игры
async function offer(root, store, row, ids, gamesDir = GAMES_DIR) {
    const answers = await readAnswers(root, row.id);
    let folder = null;
    const files = await folderSaves(row.id, gamesDir);
    if (files.length && signature(files) !== answers.folder) {
        const mine = await store.list(row.id);
        const fresh = [];
        for (const f of files) {
            if ((await fsp.readFile(f.file, 'utf8').catch(() => null)) !== mine[f.key]?.value) fresh.push(f);
        }
        // Всё это у человека уже лежит в тех же слотах — спрашивать нечего
        const slots = [];
        for (const f of fresh.filter((x) => isSlotKey(x.key))) {
            f.seconds = slotSeconds(await readSaveText(f.file), f.key);
            if (isReal(f.seconds)) slots.push(f);
        }
        // Только настоящие слоты: заглушки в число и в «сколько наиграно» не идут
        if (slots.length) folder = { slots: slots.length, seconds: Math.max(0, ...slots.map((f) => f.seconds || 0)), at: Math.round(Math.max(...slots.map((f) => f.at))) };
    }
    const previous = [];
    for (const dir of await orphanSaveDirs(root, ids)) {
        if (answers.previous.includes(dir) || !matches(row, dir)) continue;
        const info = await orphanInfo(root, dir);
        if (!info) continue;
        // «Ревизия» показывает сироту целиком (orphanInfo.slots), а предлагаем только настоящие слоты: нет их — нет и строки
        const real = await realSlotsOf(root, dir);
        if (real.length) previous.push({ ...info, slots: real.length, seconds: Math.max(0, ...real.map((r) => r.seconds || 0)) });
    }
    return { folder, previous: previous.sort((a, b) => b.at - a.at) };
}

// Настройки и общие данные игры («config», «global») у человека уже могут быть свои. Слот при замене уходит в историю, эти —
// нет, откатить нельзя, а спрашивали мы только про слоты: поэтому чужие не-слоты берём, лишь когда своих нет
async function withoutOwn(store, gameId, saves) {
    const mine = await store.list(gameId);
    return saves.filter((s) => isSlotKey(s.key) || !mine[s.key]);
}

// Взять сейвы из папки игры. → сколько слотов
async function takeFolder(root, store, gameId, gamesDir = GAMES_DIR) {
    const files = await folderSaves(gameId, gamesDir);
    const saves = [];
    for (const f of files) {
        const value = await fsp.readFile(f.file, 'utf8').catch(() => null);
        if (value === null) continue;
        // Заглушки не берём: человеку предлагали только настоящие слоты, их и копируем
        if (isSlotKey(f.key) && !isReal(slotSeconds(await readSaveText(f.file), f.key))) continue;
        saves.push({ key: f.key, value });
    }
    // Одни config/global без слота — брать нечего
    if (!saves.some((s) => isSlotKey(s.key))) return 0;
    await store.importSaves(gameId, await withoutOwn(store, gameId, saves));
    await writeAnswer(root, gameId, { folder: signature(files) });
    return saves.filter((s) => isSlotKey(s.key)).length;
}

// Скопировать сейвы из папки dir (без игры) в сейвы игры gameId. Папка dir остаётся. → сколько слотов
async function takePrevious(root, store, gameId, dir) {
    const base = path.join(root, dir);
    const saves = [];
    for (const name of await fsp.readdir(base).catch(() => [])) {
        if (!name.endsWith('.json')) continue;
        const full = path.join(base, name);
        const st = await fsp.stat(full).catch(() => null);
        if (!st || !st.isFile()) continue;
        const key = decodeName(name.slice(0, -5));
        const value = await fsp.readFile(full, 'utf8');
        // Как и в папке игры: заглушки (меньше 15 минут) не берём
        if (isSlotKey(key) && !isReal(slotSeconds(value, key))) continue;
        saves.push({ key, value });
    }
    if (!saves.some((s) => isSlotKey(s.key))) return 0;
    await store.importSaves(gameId, await withoutOwn(store, gameId, saves));
    await writeAnswer(root, gameId, { previous: dir });
    return saves.filter((s) => isSlotKey(s.key)).length;
}

module.exports = { REAL_SLOT_SECONDS, slotSeconds, desktopSaveKey, engineOf, wrongEngine, folderSaves, signature, readAnswers, writeAnswer, orphanSaveDirs, orphanInfo, matches, offer, takeFolder, takePrevious };
