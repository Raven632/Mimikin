const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

// Кэш картинок слоёв на помощнике: сервер присылает каждую картинку один раз (по sha256 содержимого), а помощник называет
// в запросе аренды, что у него уже есть (protocol.encodeHave). Файлы лежат в tmpfs, ffmpeg читает их прямо оттуда.
// Закреплённое (pin) вытеснять нельзя: картинки, названные в запросе аренды, нужны, пока не разобран ответ, а картинки заданий —
// пока кадр не склеен. Предел мягкий для закреплённого: лучше чуть выйти за него, чем потерять нужное и получить error 'source'
class SourceCache {
    constructor({ dir, limitBytes }) {
        this.dir = dir;
        this.limit = limitBytes;
        this.items = new Map();    // sha256 → { size, use }; порядок вставки не важен, свежесть — в use
        this.pins = new Map();     // метка → Set sha256
        this.total = 0;
        this.tick = 0;
    }

    pathOf(sha) { return path.join(this.dir, `${sha}.src`); }

    pinned(sha) {
        for (const set of this.pins.values()) if (set.has(sha)) return true;
        return false;
    }

    pin(token, shas) {
        const set = this.pins.get(token) || new Set();
        for (const sha of shas) set.add(sha);
        this.pins.set(token, set);
    }

    unpin(token) { this.pins.delete(token); }

    // Свободное место: выбросить давно не нужные незакреплённые, пока вместе с новым не влезем в предел
    async evict(need) {
        const old = [...this.items].filter(([sha]) => !this.pinned(sha)).sort((a, b) => a[1].use - b[1].use);
        for (const [sha, it] of old) {
            if (this.total + need <= this.limit) break;
            await this.drop(sha, it);
        }
    }

    async drop(sha, it = this.items.get(sha)) {
        if (!it) return;
        this.items.delete(sha);
        this.total -= it.size;
        await fsp.rm(this.pathOf(sha), { force: true });
    }

    // Положить картинку. false — хеш не сошёлся с названным в подписанной шапке или файл не записался даже после уборки
    async put(sha, bytes) {
        if (crypto.createHash('sha256').update(bytes).digest('hex') !== sha) return false;
        const have = this.items.get(sha);
        if (have) { have.use = ++this.tick; return true; }
        const write = async () => {
            const tmp = `${this.pathOf(sha)}.${crypto.randomBytes(3).toString('hex')}.tmp`;
            // Папка — здесь же: полный tmpfs не даёт и её, а исключение отсюда бросало бы всю аренду, которую сервер уже считает взятой
            await fsp.mkdir(this.dir, { recursive: true });
            try { await fsp.writeFile(tmp, bytes); await fsp.rename(tmp, this.pathOf(sha)); } catch (e) { await fsp.rm(tmp, { force: true }); throw e; }
        };
        await this.evict(bytes.length);
        try { await write(); } catch {
            // tmpfs полон раньше предела (рядом лежат кадры ffmpeg): выбросить всё незакреплённое и одна попытка
            await this.evict(Infinity);
            try { await write(); } catch { return false; }
        }
        // Две одновременные записи одной картинки (две аренды) пишут один и тот же файл; считаем её один раз
        if (!this.items.has(sha)) { this.items.set(sha, { size: bytes.length, use: ++this.tick }); this.total += bytes.length; }
        return true;
    }

    // Путь к файлу или null. Заодно «свежее»: кадры, которые нужны сейчас, вытесняются последними
    file(sha) {
        const it = this.items.get(sha);
        if (!it) return null;
        it.use = ++this.tick;
        return this.pathOf(sha);
    }

    // Что лежит, свежие первыми, не больше max
    have(max) {
        return [...this.items].sort((a, b) => b[1].use - a[1].use).slice(0, max).map(([sha]) => sha);
    }

    async clear() {
        this.items.clear();
        this.pins.clear();
        this.total = 0;
        await fsp.rm(this.dir, { recursive: true, force: true });
    }
}

module.exports = { SourceCache };
