const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { version: APP_VERSION } = require('../../package.json');

// Журнал ошибок игр с настоящих устройств: их присылает rpg-fixes.js (ошибки страницы, движка и
// «Failed to load»), показывает «Ревизия». Одна и та же ошибка на одном устройстве — одна строка
// со счётчиком. На игру — не больше 50 строк, старше 60 дней — забываем
const PER_GAME = 50;
const KEEP_MS = 60 * 24 * 3600e3;
// hang — сторож зависания: загрузка встала, а ошибки нет (rpg-fixes.js, setupLoadingHint); file и bytes идут в source и текст
const KINDS = new Set(['error', 'rejection', 'engine', 'load', 'hang']);
// Что считаем «игра не запускается»: сбой до первой сцены (сцены нет или это загрузочная)
const BOOT_SCENES = ['', 'Scene_Boot'];

// «iPhone · Safari», «Windows · Chrome» — чтобы было видно, где падает
function deviceOf(ua = '', standalone = false) {
    const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (/Macintosh/.test(ua) && /Mobile/.test(ua)) ? 'iPad'
        : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'другое';
    const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /CriOS|Chrome\//.test(ua) ? 'Chrome'
        : /Safari\//.test(ua) ? 'Safari' : '';
    return [os, standalone ? 'веб-приложение' : browser].filter(Boolean).join(' · ');
}

// Адрес файла — от папки игры: ключ сервера игр и сам адрес сервера в журнале не нужны. Хвост «?v=…» тоже: с каждой
// версией rpg-fixes.js та же ошибка становилась бы новой строкой
function shortSource(src = '') {
    return String(src).replace(/[?#].*$/, '').replace(/^[a-z]+:\/\/[^/]+/i, '').replace(/^\/g\/(?:u[0-9a-f]{16})?[0-9a-f]{32}\//, '/').slice(0, 300);
}

// Наши скрипты оборачивают функции игры (JSON.parse, загрузку) и бросают её ошибку дальше: браузер называет местом
// rpg-fixes.js и строку обёртки, хотя виноват плагин ниже по стеку. Берём первый кадр стека с файлом игры —
// «at fn (адрес:строка:столбец)» у Chrome, «fn@адрес:строка:столбец» у Firefox и Safari. Нет такого — null
const OURS = /^\/(?:rpg-fixes|cheats)\.js$/;
function gameFrame(stack = '') {
    for (const row of String(stack).split('\n')) {
        const m = /(?:\(|@|\bat\s+)([^\s()@]+):(\d+):\d+\)?\s*$/.exec(row);
        if (!m) continue;
        const source = shortSource(m[1]);
        // <anonymous> (eval, new Function) и native — не файл: по ним плагин не найти
        if (!source.startsWith('/') || OURS.test(source)) continue;
        return { source, line: Number(m[2]) || 0 };
    }
    return null;
}

// Отпечаток сборки: версия и короткий хеш того, что решает, запустится ли игра (rpg-fixes.js и routes/play.js). Версия в
// package.json месяцами одна, поэтому по ней «Mimikin обновился» почти не появлялось. Считаем один раз при старте сервера
function buildId() {
    const h = crypto.createHash('sha1');
    for (const f of [path.join(__dirname, '../../public/rpg-fixes.js'), path.join(__dirname, '../routes/play.js')]) {
        try { h.update(fs.readFileSync(f)); } catch { h.update(f); }
    }
    return `${APP_VERSION}+${h.digest('hex').slice(0, 8)}`;
}
const BUILD = buildId();

class GameErrors {
    constructor() {
        this.dbService = null;
        this.recent = new Map();        // игра → [время отчёта] за последнюю минуту
    }

    setDependencies(dbService) { this.dbService = dbService; }
    db() { return this.dbService.get(); }

    async init() {
        await this.db().exec(`CREATE TABLE IF NOT EXISTS game_errors (
            id INTEGER PRIMARY KEY AUTOINCREMENT, game TEXT NOT NULL, sig TEXT NOT NULL, device TEXT DEFAULT '',
            kind TEXT DEFAULT '', message TEXT DEFAULT '', source TEXT DEFAULT '', line INTEGER DEFAULT 0,
            stack TEXT DEFAULT '', scene TEXT DEFAULT '', count INTEGER DEFAULT 1, first_at INTEGER, last_at INTEGER,
            UNIQUE(game, sig))`);
        // Сборка Mimikin (BUILD), в которой ошибку видели в последний раз: «Mimikin обновился — попробуйте снова» (trouble);
        // person — чья это ошибка (id человека, пусто — не знаем): «То же было 27.11 в Firefox» говорим только о его записях
        try { await this.db().exec("ALTER TABLE game_errors ADD COLUMN app TEXT NOT NULL DEFAULT ''"); } catch (e) {}
        try { await this.db().exec("ALTER TABLE game_errors ADD COLUMN person TEXT NOT NULL DEFAULT ''"); } catch (e) {}
    }

    // Отчёт от игры. Больше 20 в минуту от одной игры — лишние не пишем (игра в цикле ошибок)
    async record(game, body = {}, ua = '', person = '') {
        const now = Date.now();
        const times = (this.recent.get(game) || []).filter((t) => now - t < 60e3);
        if (times.length >= 20) return false;
        times.push(now);
        this.recent.set(game, times);

        const kind = KINDS.has(body.kind) ? body.kind : 'error';
        let message = String(body.message || '').slice(0, 500).trim();
        let source = shortSource(body.source);
        if (kind === 'hang') {
            // Файл, что не пришёл, и сколько пришло до того: в текст, чтобы владелец прочёл без разбора полей
            source = shortSource(body.file);
            const bytes = Math.max(0, Math.floor(Number(body.bytes)) || 0);
            message = message || `Игра не догружается: ${source || 'файл неизвестен'}, пришло ${bytes} байт`;
        }
        if (!message) return false;
        let line = Number(body.line) || 0;
        if (OURS.test(source)) {
            // Строка обёртки ничего не говорит и меняется с каждой правкой нашего файла: без кадра игры — 0
            const frame = gameFrame(body.stack);
            source = frame ? frame.source : source;
            line = frame ? frame.line : 0;
        }
        const device = deviceOf(ua, !!body.standalone);
        // Числа в тексте (номера, координаты) не делают ошибку другой
        // У каждого человека своя строка: одна и та же ошибка у двоих — две записи, иначе чужая затёрла бы «чья она»
        const who = String(person || '').slice(0, 40);
        const sig = crypto.createHash('sha1').update([kind, message.replace(/\d+/g, '#'), source, line, device, ...(who ? [who] : [])].join('\n')).digest('hex');
        const stack = String(body.stack || '').replace(/[a-z]+:\/\/[^/\s]+\/g\/(?:u[0-9a-f]{16})?[0-9a-f]{32}/gi, '').slice(0, 2000);
        const res = await this.db().run(
            `INSERT INTO game_errors (game, sig, device, kind, message, source, line, stack, scene, count, first_at, last_at, app, person)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
             ON CONFLICT(game, sig) DO UPDATE SET count = count + 1, last_at = excluded.last_at, scene = excluded.scene, app = excluded.app`,
            [game, sig, device, kind, message, source, line, stack, String(body.scene || '').slice(0, 60), now, now, BUILD, who]
        );
        const row = await this.db().get('SELECT count FROM game_errors WHERE game = ? AND sig = ?', [game, sig]);
        // В журнал сервера — первый раз и на 10-й, 100-й повтор
        if ([1, 10, 100].includes(row?.count)) {
            console.log(`[Ошибка в игре] ${game} (${device})${row.count > 1 ? ` ×${row.count}` : ''}: ${message}${source ? ` — ${source}${line ? `:${line}` : ''}` : ''}`);
        }
        if (res.changes && row?.count === 1) {
            await this.db().run(
                `DELETE FROM game_errors WHERE game = ? AND id NOT IN (SELECT id FROM game_errors WHERE game = ? ORDER BY last_at DESC LIMIT ${PER_GAME})`,
                [game, game]
            );
        }
        return true;
    }

    // Для «Ревизии»: игры с ошибками, свежие первыми
    async list() {
        await this.db().run('DELETE FROM game_errors WHERE last_at < ?', [Date.now() - KEEP_MS]);
        const rows = await this.db().all('SELECT id, game, device, kind, message, source, line, stack, scene, count, first_at, last_at FROM game_errors ORDER BY last_at DESC');
        const games = new Map();
        for (const r of rows) {
            if (!games.has(r.game)) games.set(r.game, { game: r.game, lastAt: r.last_at, errors: [] });
            games.get(r.game).errors.push(r);
        }
        return [...games.values()];
    }

    // «Не запускается»: сбои до первой сцены, после которых игра ни разу не дошла до сцены (ranAt — когда она в последний раз
    // шла как надо: запись «Пути» не из загрузки или свежий сейв слота; считает маршрут, у него хранилища человека).
    // Ответ: { since, last, where, updated } или null. updated — сборка Mimikin с тех пор другая (не «новее»: откат тоже меняет
    // её), пора пробовать снова. Журнал общий для всех людей: даты — по всем сбоям (игра не запускается у кого-то — это свойство
    // игры), а устройство называем только из записей того, кто спрашивает (me = { id, device }): по его id, а у записи без человека —
    // по тому же устройству. Иначе «в Firefox на Windows» было бы чужим браузером; нет такой записи — where пустой
    // before — только сбои, что начались раньше этого момента: экран остановки спрашивает «а раньше такое было?», и сбой,
    // из-за которого он открылся, не в счёт (повтор того же сбоя на том же устройстве — тот же ряд, у него first_at старый)
    async trouble(game, ranAt = 0, before = 0, me = null) {
        const rows = await this.db().all(
            `SELECT device, first_at, last_at, app, person FROM game_errors
             WHERE game = ? AND kind IN ('error', 'rejection', 'engine', 'load', 'hang') AND scene IN (${BOOT_SCENES.map(() => '?').join(',')}) AND last_at > ?
             ${Number(before) > 0 ? 'AND first_at < ?' : ''} ORDER BY ${Number(before) > 0 ? 'first_at' : 'last_at'} DESC`,
            [game, ...BOOT_SCENES, Number(ranAt) || 0, ...(Number(before) > 0 ? [Number(before)] : [])]);
        if (!rows.length) return null;
        const last = rows[0];
        const mine = me ? rows.find((r) => (r.person ? r.person === me.id : r.device === me.device)) : null;
        return {
            since: Math.min(...rows.map((r) => r.first_at)),
            last: Math.max(...rows.map((r) => r.last_at)),
            where: mine ? mine.device : '',
            updated: !!last.app && last.app !== BUILD,
        };
    }

    async clear(game) {
        await this.db().run('DELETE FROM game_errors WHERE game = ?', [game]);
    }
}

module.exports = new GameErrors();
module.exports.GameErrors = GameErrors;
module.exports.deviceOf = deviceOf;
module.exports.BUILD = BUILD;
