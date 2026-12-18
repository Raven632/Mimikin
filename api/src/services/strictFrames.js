// Годные кадры игры по строгому правилу (вопрос 17) для «Дальше похожие», «Как кино» и «По вкусу». Один ответ на вопрос «можно ли
// этот кадр в новых местах»: правило про героинь и долю детских кадров по игре считает стена (heroines.strictOf), здесь —
// отбор кадров поверх него: кадр размечен, на нём люди, нет детского тега, его нет в bad, альбом целиком, рамка лица.
// Методы не переназначать: модуль отдаёт готовый экземпляр
const fsp = require('fs/promises');
const tagsLib = require('./galleryTags.js');
const peopleCg = require('./peopleCg.js');
const { blockedWord, onOwnerChange, ownerGen } = require('../utils/blockedTags.js');
const brokenFrames = require('./brokenFrames.js');

// Сколько игр держим в памяти: рамка и ключ альбома на каждый годный кадр — десятки байт, но игр сотни
const KEEP_GAMES = 200;

class StrictFrames {
    constructor() {
        this.deps = null;
        this.memo = new Map();   // игра → { stamp, map, at }
        // Цепочка «Дальше похожие» спрашивает все игры каждые 2–3 с: запись стены и stat файлов чаще раза в FRESH мс на игру не нужны
        this.fresh = 3000;
    }

    setDependencies(deps) { this.deps = deps; this.memo.clear(); }

    // Есть ли отбор вообще: без правила по героиням (стена лиц) годных кадров нет ни у одной игры. Журнал вкуса без него не пишется
    // (server.js, noteTaste): «По вкусу» тогда нет, и копить отметки, которых человек не видит и не может стереть, незачем
    ready() { return !!(this.deps?.gallery && this.deps?.heroines); }

    // Рамка лица кадра: сначала женское лицо (по тегам лица), потом самое уверенное. Лица берутся как у плеера сцены (sceneFaces):
    // строки [x, y, w, h, уверенность, теги…] в точках кадра. Теги лица не прочитались — просто самое уверенное
    faceOf(rows, cg) {
        if (!Array.isArray(rows) || !rows.length) return null;
        const list = rows.filter((r) => Array.isArray(r) && r.length >= 4 && r.slice(0, 4).every(Number.isFinite));
        if (!list.length) return null;
        const genderOf = (r) => { try { return peopleCg.describe(r, cg).gender; } catch { return ''; } };
        const by = (a, b) => (b[4] || 0) - (a[4] || 0);
        const women = cg ? list.filter((r) => genderOf(r) === 'f').sort(by) : [];
        const best = women[0] || [...list].sort(by)[0];
        return Int16Array.from(best.slice(0, 4).map((x) => Math.round(x)));
    }

    // → Map<файл, { a: ключ альбома, face: Int16Array(4) | null, loose?: true }> | null. null — новым местам такую игру не
    // показывать (нет разбора, оглавления, записи стены). Пустая Map — стена признала игру детской (ok: false)
    // Кадры, которые владелец отметил «собран неправильно» (brokenFrames.js), для новых мест не годятся
    async of(id) {
        const map = await this.build(id);
        if (!map?.size) return map;
        const gone = await brokenFrames.files(id).catch(() => null);
        if (!gone?.size || ![...gone].some((f) => map.has(f))) return map;
        return new Map([...map].filter(([f]) => !gone.has(f)));
    }

    async build(id) {
        const { gallery, heroines } = this.deps || {};
        if (!gallery || !heroines) return null;
        const gen = ownerGen();
        const hot = this.memo.get(id);
        if (hot && Date.now() - hot.at < this.fresh) return hot.map;
        const strict = await heroines.strictOf(id);
        if (!strict) { this.memo.delete(id); return null; }
        if (!strict.ok) return new Map();
        const stamp = async (f) => (await fsp.stat(f).catch(() => null))?.mtimeMs || 0;
        const tagsAt = await stamp(gallery.tagsPath(id));
        if (!tagsAt) { this.memo.delete(id); return null; }
        const at = `${tagsAt},${await stamp(gallery.facesPath(id))},${await stamp(gallery.indexPath(id))},${strict.stamp}`;
        const hit = this.memo.get(id);
        if (hit?.stamp === at) { hit.at = Date.now(); return hit.map; }
        const names = await gallery.tags.list();
        const index = names ? await gallery.cached(id).catch(() => null) : null;
        if (!index) return null;
        const tagged = await gallery.passLoad(gallery.tagsPath(id), gallery.tags.version);
        const sure = Math.ceil(tagsLib.SURE * 255);
        // Размечен ли кадр, есть ли на нём люди и не детский ли он. Ключей у кадра бывает два (файл заменили): как на стене, побеждает
        // последняя запись, пустая отменяет прежнюю — иначе теги старого файла (детский, no_humans) жили бы после переразметки
        const last = new Map();
        for (const [key, value] of Object.entries(tagged.items)) {
            const name = key.split('\n')[0];
            last.delete(name);
            if (value) last.set(name, value);
        }
        const marked = new Set();
        const people = new Set();
        const child = new Set();
        for (const [name, value] of last) {
            const pairs = tagsLib.unpack(value);
            const have = [];
            for (let k = 0; k < pairs.length; k += 2) if (pairs[k + 1] >= sure) have.push(names[pairs[k]]);
            marked.add(name);
            if (have.some((n) => n && (gallery.tags.blocked(n) || blockedWord(n)))) child.add(name);
            if (!have.includes('no_humans')) people.add(name);
        }
        const faces = await gallery.passLoad(gallery.facesPath(id), `${gallery.faces?.version}.${gallery.tags.version}`).catch(() => ({ items: {} }));
        const faceRows = new Map();
        for (const [k, v] of Object.entries(faces.items)) if (Array.isArray(v) && v.length) faceRows.set(k.slice(0, k.lastIndexOf('\n')), v);
        const cg = { unpack: tagsLib.unpack, names, blocked: (n) => gallery.tags.blocked(n) };
        const bad = (f) => child.has(f) || strict.bad.has(f);
        const map = new Map();
        for (const a of index.albums) {
            if (a.kind !== 'cg' || a.panel || a.anim) continue;
            const files = [...new Set([a.cover, ...a.files])].filter(Boolean);
            // Не россыпь — одно CG с вариантами: один плохой кадр убирает весь альбом. Россыпь — кадры сами по себе
            if (!a.loose && files.some(bad)) continue;
            const good = files.filter((f) => marked.has(f) && people.has(f) && !bad(f));
            const around = a.loose ? null : this.faceOf(files.map((f) => faceRows.get(f)).find((r) => r) || null, cg);
            for (const f of good) {
                map.set(f, { a: a.key, face: this.faceOf(faceRows.get(f), cg) || around, ...(a.loose ? { loose: true } : {}) });
            }
        }
        // Недописанный файл тегов не запоминаем: дойдёт разбор — ответ изменится. Список владельца сменился за расчёт — итог по старому
        // не кладём, но и чужое не трогаем: запись в памяти могла появиться уже по новому списку
        if (tagged.broken) this.memo.delete(id);
        else if (gen === ownerGen()) {
            this.memo.delete(id);
            this.memo.set(id, { stamp: at, map, at: Date.now() });
            while (this.memo.size > KEEP_GAMES) this.memo.delete(this.memo.keys().next().value);
        }
        return map;
    }

    // Ответ GET /api/gallery/:id/film: { файл: [] | [x, y, w, h] } — годные кадры и рамка лица (пусто — лица нет, наезд в середину)
    async film(id) {
        const map = await this.of(id);
        const out = {};
        if (map) for (const [f, v] of map) out[f] = v.face ? Array.from(v.face) : [];
        return out;
    }
}

module.exports = new StrictFrames();
onOwnerChange(() => module.exports.memo.clear());
module.exports.StrictFrames = StrictFrames;
