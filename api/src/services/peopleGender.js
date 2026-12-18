const fsp = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const gallery = require('./gallery.js');
const { analysisOn } = require('./galleryModels.js');

// «Кто есть кто»: пол человека по его лицу — разметчик картинок (теги 1girl / 1boy). Только тем, кому пол не назвали ни «слова игры», ни
// владелец, ни нейросеть, и у кого есть что размечать: ячейка листа лиц или готовая вырезка «картинки в рост». Лицо из CG сцены заново
// не размечаем: группа лиц в peopleCg уже знает свою долю f и mm (pick.gender). Пиксельные спрайты и враги — мимо. Одна обрезка за раз,
// в очереди картинок галереи (pictureTurn) и с низким приоритетом; временный файл — в _media игры (рядом с игрой писать нельзя) и стирается
// сразу. Фоном и один раз на решение: GET ответа не ждёт, нет кеша — пол из других источников. В warmUp не ставится: это сотни игр на
// ноутбуке, а очередь картинок бывает занята разбором часами. Кеш — _media/<игра>/people-gender.json
const VERSION = 1;
const SURE = 0.6;
const NOT = 0.3;
// Сбой разметки — следующая попытка не раньше: окно спрашивает людей при каждом открытии
const RETRY_MS = 10 * 60 * 1000;
// Подмены для тестов: разметчик и очередь
const deps = { rate: null, turn: null };
const file = (id) => path.join(gallery.mediaDir, id, 'people-gender.json');
const memo = new Map();
const jobs = new Map();
const failedAt = new Map();

// Теги → пол: 'f', если 1girl ≥ 0,6 и 1boy < 0,3; 'm', если 1boy или male_focus ≥ 0,6 и 1girl < 0,3; иначе ''
function genderOf(t) {
    const g = (n) => t.get(n) || 0;
    if (g('1girl') >= SURE && g('1boy') < NOT) return 'f';
    if (Math.max(g('1boy'), g('male_focus')) >= SURE && g('1girl') < NOT) return 'm';
    return '';
}

async function cached(id, key) {
    let hit = memo.get(id);
    if (!hit) {
        try { hit = JSON.parse(await fsp.readFile(file(id), 'utf8')); } catch { hit = null; }
        if (hit && hit.v === VERSION) memo.set(id, hit); else hit = null;
    }
    return hit && hit.key === key ? hit.gender : null;
}

// ключ решения: проход, оглавление, версия разметчика
const keyOf = (w, index) => crypto.createHash('sha1').update(JSON.stringify([VERSION, gallery.tags.version, w.src, index?.builtAt || 0])).digest('hex').slice(0, 16);

// items — [{ id, cell: { sheet: Buffer, i } | crop: Buffer }] → { человек: 'f' | 'm' } (кого не вышло определить — нет в ответе)
async function decide(id, items) {
    const names = await gallery.tags.list();
    if (!names) return null;
    const rate = deps.rate || ((f, pre) => gallery.tags.rate(f, pre));
    const turn = deps.turn || ((fn) => gallery.pictureTurn(fn));
    const out = {};
    for (const it of items) {
        const tmp = path.join(gallery.mediaDir, id, `gender-${process.pid}-${crypto.randomBytes(4).toString('hex')}.png`);
        try {
            await fsp.mkdir(path.dirname(tmp), { recursive: true });
            await fsp.writeFile(tmp, it.cell ? it.cell.sheet : it.crop);
            // Лист лиц MV/MZ — 4×2 ячейки, i — номер ячейки
            const pre = it.cell ? `crop=iw/4:ih/2:iw*${it.cell.i % 4}/4:ih*${Math.floor(it.cell.i / 4)}/2,scale=128:128:flags=area,` : '';
            let rated;
            await turn(async () => { rated = await rate(tmp, pre).catch(() => undefined); return true; });
            if (!rated) continue;
            const pairs = gallery.tags.unpack(rated.tags);
            const t = new Map();
            for (let i = 0; i < pairs.length; i += 2) { const n = names[pairs[i]]; if (n) t.set(n, pairs[i + 1] / 255); }
            const gender = genderOf(t);
            if (gender) out[it.id] = gender;
        } finally {
            await fsp.rm(tmp, { force: true }).catch(() => {});
        }
    }
    return out;
}

// Фоном, один раз на решение. make() → { key, items } или null (нечего размечать). Возвращает готовое или null
function ensure(id, w, index, make) {
    if (!(deps.rate || (analysisOn() && gallery.tags.available))) return Promise.resolve(null);
    if (jobs.has(id) || Date.now() - (failedAt.get(id) || 0) < RETRY_MS) return jobs.get(id) || Promise.resolve(null);
    const key = keyOf(w, index);
    const job = (async () => {
        if ((await cached(id, key)) !== null) return null;
        const todo = await make();
        if (!todo || !todo.items.length) return null;
        const gender = await decide(id, todo.items);
        if (!gender) return null;
        const prev = memo.get(id);
        const saved = { v: VERSION, key, gender: { ...(prev && prev.key === key ? prev.gender : {}), ...gender } };
        const tmp = `${file(id)}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        await fsp.mkdir(path.dirname(tmp), { recursive: true });
        await fsp.writeFile(tmp, JSON.stringify(saved)).then(() => fsp.rename(tmp, file(id))).catch((e) => fsp.rm(tmp, { force: true }).then(() => { throw e; }));
        memo.set(id, saved);
        return gender;
    })().catch((e) => { failedAt.set(id, Date.now()); console.warn(`[Кто есть кто] ${id}: пол по лицу не определился: ${e.message}`); return null; }).finally(() => jobs.delete(id));
    jobs.set(id, job);
    return job;
}

const forget = (id) => { memo.delete(id); failedAt.delete(id); };
const drop = (id) => { forget(id); return fsp.rm(file(id), { force: true }); };

module.exports = { genderOf, cached, keyOf, decide, ensure, forget, drop, deps, VERSION };
