// «Кадр собран неправильно» (только владелец): CG без лица, с лишним поверх или не на том фоне. Одно нажатие убирает кадр из Ленты,
// «По вкусу», «Дальше похожие», «Как кино» и «Показа» у всех, а сам кадр остаётся в списке для будущих правок (Ревизия, owner).
// Ничего не стираем: «вернуть» только снимает отметку (off = 1), строка и время остаются. Список мал (единицы–сотни кадров), поэтому
// держим его в памяти целиком и читаем из базы один раз. Адрес склейки «@cg/…» меняется, если разбор сцен изменился, — тогда отметка
// на старом адресе просто ничего не находит (как у сердечек); перенос тут не нужен: кадр, собранный заново, может быть уже правильным.
// Класс не переназначать: модуль отдаёт готовый экземпляр
const dbService = require('../db/database.js');

class BrokenFrames {
    constructor(getDb = () => dbService.get()) {
        this.getDb = getDb;
        this.rows = null;        // Map "игра\nфайл" → { game, file, at, off }
        this.loading = null;
    }

    async load() {
        if (this.rows) return this.rows;
        this.loading = this.loading || (async () => {
            // База не ответила — показ идёт без отметок, но пустым списком не запоминаем: следующий вызов спросит снова
            let list;
            try { list = await this.getDb().all('SELECT game_id AS game, file, at, off FROM broken_frames'); } catch { return new Map(); }
            const rows = new Map(list.map((r) => [`${r.game}\n${r.file}`, { game: r.game, file: r.file, at: Number(r.at) || 0, off: !!r.off }]));
            this.rows = rows;
            return rows;
        })().finally(() => { this.loading = null; });
        return this.loading;
    }

    // Файлы игры, убранные из показа
    async files(game) {
        const out = new Set();
        for (const r of (await this.load()).values()) if (r.game === game && !r.off) out.add(r.file);
        return out;
    }

    async has(game, file) { const r = (await this.load()).get(`${game}\n${file}`); return !!r && !r.off; }

    // Строки без убранных кадров; ничего не отмечено — тот же массив
    async without(rows, gameOf = (r) => r.game, fileOf = (r) => r.file) {
        const all = await this.load();
        if (![...all.values()].some((r) => !r.off)) return rows;
        return rows.filter((r) => !all.get(`${gameOf(r)}\n${fileOf(r)}`) || all.get(`${gameOf(r)}\n${fileOf(r)}`).off);
    }

    // Список для Ревизии: убранные из показа, самые свежие сверху (возвращённые в нём не нужны — строка в базе остаётся)
    async list() {
        return [...(await this.load()).values()].filter((r) => !r.off).sort((a, b) => b.at - a.at);
    }

    async mark(game, file, broken) {
        const all = await this.load();
        const at = Date.now();
        await this.getDb().run(`INSERT INTO broken_frames (game_id, file, at, off) VALUES (?, ?, ?, ?)
            ON CONFLICT(game_id, file) DO UPDATE SET at = excluded.at, off = excluded.off`, [game, file, at, broken ? 0 : 1]);
        all.set(`${game}\n${file}`, { game, file, at, off: !broken });
    }
}

module.exports = new BrokenFrames();
module.exports.BrokenFrames = BrokenFrames;
