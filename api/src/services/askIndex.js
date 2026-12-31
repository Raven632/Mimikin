// «Спросить игру» (services/ask.js): текст игры кусками для поиска по вопросу. Свой файл-кэш _media/ask-index.db, как у поиска по
// репликам сцен (sceneLines.js): его всегда можно стереть — соберётся заново из данных игры. Кусок знает, откуда он: событие на карте
// (страница со своими условиями — по ним решается, видел ли его человек), общее событие, предмет, место, концовка. Реплики события идут окнами до 900 знаков по сообщениям, соседние окна делят
// одно сообщение: ответ на стыке не теряется. Игра переведена Mimikin — рядом перевод (tr): поиск находит и по словам человека.
// Сцены галереи здесь не повторяем: их реплики уже в scene-lines.db, ask.js ищет там же (sceneLines.gameLines).
// Поиск — FTS5 unicode61 по той же форме, что и у реплик сцен (sceneLines.fold): знак CJK — отдельное слово. Папку игры только читаем
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const sqlite3 = require('sqlite3');
const { open } = require('sqlite');
const gallery = require('./gallery.js');
const scenes = require('./galleryScenes.js');
const speakers = require('./speakers.js');
const { fold } = require('./sceneLines.js');
const { pageNeeds, eventName } = require('./sceneUnlock.js');
const { endingPlaces } = require('../utils/endings.js');
const { readGameJson } = require('../utils/gameData.js');
const { placeName } = require('../utils/saveprogress.js');
const parseCache = require('../utils/parseCache.js');
const { compact, WAL_LIMIT } = require('../utils/sqliteCompact.js');

// Другая схема — файл стирается и строится заново; другие правила кусков — игры пересобираются по одной.
// 3 — говорящий по общему правилу подписи (utils/speaker.js, словарь игры)
const SCHEMA = 1;
const RULES = 3;
const FILE = 'ask-index.db';
const WINDOW = 900;
const BATCH = 2000;
// Перевод идёт по ходу игры и меняет строки постоянно: из-за него одного пересобираем не чаще раза в 10 минут, пока — по прежнему
const TL_MS = 10 * 60 * 1000;
const FAIL_MS = 10 * 60 * 1000;
const asArray = (v) => (Array.isArray(v) ? v : []);
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 20);
const flat = (s) => String(s || '').replace(/\s*\n\s*/g, ' ').trim();

// Подмены для тестов: служба перевода (язык перевода игры, переводы строк) и база
const deps = { translate: null, db: null };
const translate = () => deps.translate || require('./translate.js');
const libraryDb = () => (deps.db || require('../db/database.js')).get();

// Сообщения списка команд: [{ name, lines }] (101+401, 105+405) и [{ choice: [варианты] }] (102). Коды разбирает speech() потом
function messagesOf(list) {
    const out = [];
    const cmds = asArray(list);
    for (let i = 0; i < cmds.length; i++) {
        const c = cmds[i];
        if (!c || !Array.isArray(c.parameters)) continue;
        if (c.code === 101 || c.code === 105) {
            const next = c.code === 101 ? 401 : 405;
            const lines = [];
            while (cmds[i + 1] && cmds[i + 1].code === next) lines.push(String(cmds[++i].parameters?.[0] ?? ''));
            if (lines.length) out.push({ name: c.code === 101 ? String(c.parameters[4] || '') : '', lines });
        } else if (c.code === 102 && Array.isArray(c.parameters[0])) {
            const o = c.parameters[0].map((x) => String(x ?? '').trim()).filter(Boolean);
            if (o.length) out.push({ choice: o });
        }
    }
    return out;
}

// Сообщение строкой «Кто: реплика» (или «Выбор: да | нет»), оригинал и перевод. tr — Map(оригинал → перевод); dict — словарь подписей
// игры (проход людей, services/speakers.js): кто говорит — как в плеере сцен
function lineOf(m, actors, tr, dict = null) {
    if (m.choice) {
        const t = m.choice.map((o) => tr.get(o) ?? o);
        return { orig: `Choice: ${m.choice.join(' | ')}`, tr: t.some((x, i) => x !== m.choice[i]) ? `Choice: ${t.join(' | ')}` : '' };
    }
    const say = (lines, name) => {
        let s;
        try { s = scenes.speech(lines, name, {}, actors, dict); } catch { return ''; }
        const text = flat(s.text);
        return text ? `${s.who ? `${s.who}: ` : ''}${text}` : '';
    };
    const orig = say(m.lines, m.name);
    if (!orig || !tr.size) return { orig, tr: '' };
    const whole = tr.get(m.lines.join('\n'));
    const lines = whole ? whole.split('\n') : m.lines.map((l) => tr.get(l) ?? l);
    const t = say(lines, m.name ? tr.get(m.name) ?? m.name : '');
    return { orig, tr: t && t !== orig ? t : '' };
}
const stringsOf = (msgs) => msgs.flatMap((m) => (m.choice ? m.choice : [...m.lines, ...(m.lines.length > 1 ? [m.lines.join('\n')] : []), m.name].filter(Boolean)));

// Окна до WINDOW знаков по сообщениям; следующее окно начинается последним сообщением предыдущего
function windowsOf(rows, max = WINDOW) {
    const out = [];
    let cur = [];
    let len = 0;
    const size = (r) => Math.max(r.orig.length, r.tr.length) + 1;
    for (const raw of rows) {
        if (!raw.orig) continue;
        const r = { orig: raw.orig.slice(0, max), tr: raw.tr.slice(0, max) };
        if (cur.length && len + size(r) > max) {
            out.push(cur);
            const last = cur[cur.length - 1];
            cur = size(last) + size(r) <= max ? [last] : [];
            len = cur.reduce((n, x) => n + size(x), 0);
        }
        cur.push(r);
        len += size(r);
    }
    if (cur.length) out.push(cur);
    return out.map((w) => ({ text: w.map((r) => r.orig).join('\n'), tr: w.some((r) => r.tr) ? w.map((r) => r.tr || r.orig).join('\n') : '' }));
}

class AskIndex {
    constructor() {
        this.db = null;
        this.dbFile = '';
        this.opening = null;
        this.failedAt = 0;
        this.chain = Promise.resolve();
        this.jobs = new Map();
        this.failed = new Map();          // игра → когда сборка не вышла: снова не раньше чем через FAIL_MS
    }

    // Папка _media — у галереи (в тестах её подменяют): берём в момент открытия
    file() { return gallery.mediaDir ? path.join(gallery.mediaDir, FILE) : ''; }

    async open() {
        const file = this.file();
        if (this.db && this.dbFile === file) return this.db;
        if (this.db) await this.close();
        if (!file || Date.now() - this.failedAt < 60 * 1000) return null;
        if (!this.opening) this.opening = this.connect(file).finally(() => { this.opening = null; });
        return this.opening;
    }

    async connect(file) {
        for (let attempt = 0; attempt < 2; attempt++) {
            let db = null;
            try {
                await fsp.mkdir(path.dirname(file), { recursive: true });
                db = await open({ filename: file, driver: sqlite3.Database });
                // Без предела журнал WAL после сборки игры так и лежит на десятки МБ
                await db.exec(`PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL; PRAGMA journal_size_limit = ${WAL_LIMIT}`);
                const v = (await db.get('PRAGMA user_version')).user_version;
                if (v !== SCHEMA) {
                    if (v !== 0 || (await db.get('SELECT count(*) c FROM sqlite_master')).c) throw new Error(`схема ${v}`);
                    await db.exec('PRAGMA journal_mode = WAL');
                    await db.exec(`BEGIN;
                        CREATE TABLE game (id TEXT PRIMARY KEY, stamp TEXT, tl TEXT, at INTEGER);
                        CREATE TABLE chunk (id INTEGER PRIMARY KEY, game TEXT, kind TEXT, ref TEXT, map INTEGER, ev INTEGER, page INTEGER, ce INTEGER,
                            item INTEGER, title TEXT, text TEXT, tr TEXT, cond TEXT);
                        CREATE INDEX chunk_game ON chunk(game, map);
                        CREATE VIRTUAL TABLE chunk_fts USING fts5(body, content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 2');
                        PRAGMA user_version = ${SCHEMA};
                        COMMIT;`);
                }
                // Кто зовёт общие события (с правила 2): у файла первой сборки таблицы нет — добавляем, игры пересоберутся по RULES
                await db.exec(`CREATE TABLE IF NOT EXISTS call (game TEXT, ce INTEGER, map INTEGER, ev INTEGER, page INTEGER, from_ce INTEGER, cond TEXT);
                    CREATE INDEX IF NOT EXISTS call_game ON call(game);`);
                this.db = db;
                this.dbFile = file;
                // Журнал и пустое место, оставшиеся от прошлого раза. Не ждём: поиск при этом работает
                this.shrink(file);
                return db;
            } catch (e) {
                console.warn(`[Спросить игру] индекс не открылся (${e.message}) — строю заново`);
                await db?.close().catch(() => {});
                for (const f of [file, `${file}-wal`, `${file}-shm`]) await fsp.rm(f, { force: true }).catch(() => {});
            }
        }
        this.failedAt = Date.now();
        return null;
    }

    async close() {
        const db = this.db;
        this.db = null;
        this.dbFile = '';
        await db?.close().catch(() => {});
    }

    serial(job) {
        const run = this.chain.then(job);
        this.chain = run.catch(() => {});
        return run;
    }

    // Свести журнал в файл и сжать его, если пустого много: в очереди записи — на это время она стоит, поиск — нет
    shrink(file) { return this.serial(() => compact(file, '[Спросить игру]')); }

    // Отпечаток: данные игры (data/*.json — путь, размер, время, inode), тексты статей и правила кусков — data; язык перевода и
    // сколько его готово — tl. null — данных игры нет
    async stampOf(id) {
        const root = await gallery.contentRoot(id).catch(() => null);
        if (!root || !(await fsp.stat(path.join(root, 'data', 'System.json')).then(() => true, () => false))) return null;
        const tree = await parseCache.treeKey(path.join(root, 'data')).catch(() => null);
        if (!tree) return null;
        const lang = await translate().langOf(id).catch(() => '');
        const row = lang ? await libraryDb().get('SELECT done, at FROM game_translation WHERE id = ?', [id]).catch(() => null) : null;
        return { root, data: sha1(`${SCHEMA}|${RULES}|${tree}`), tl: lang ? `${lang}|${row?.done || 0}|${row?.at || 0}` : '', lang };
    }

    // Готов ли индекс игры. Нет его или данные игры сменились — собираем и ждём до wait мс; сменился только перевод — пересборка
    // фоном, не чаще TL_MS, а поиск идёт по прежнему. → { ready } | { ready: false, building: true } | { ready: false } (нет данных)
    async ensure(id, { wait = 20000 } = {}) {
        const db = await this.open();
        if (!db) return { ready: false };
        const st = await this.stampOf(id);
        if (!st) return { ready: false };
        const row = await db.get('SELECT stamp, tl, at FROM game WHERE id = ?', [id]);
        if (row && row.stamp === st.data && (row.tl === st.tl || Date.now() - row.at < TL_MS)) return { ready: true };
        if (Date.now() - (this.failed.get(id) || 0) < FAIL_MS) return { ready: !!row };
        const job = this.build(id, st);
        if (row && row.stamp === st.data) return { ready: true };
        let timer;
        const done = await Promise.race([job.then(() => true, () => false), new Promise((r) => { timer = setTimeout(() => r(null), wait); })]);
        clearTimeout(timer);
        if (done) return { ready: true };
        // Не успело: прежний индекс (игру обновили) лучше, чем ничего
        return row ? { ready: true } : { ready: false, building: done === null };
    }

    build(id, st) {
        if (!this.jobs.has(id)) {
            this.jobs.set(id, this.serial(() => this.write(id, st)).then((ok) => { this.failed.delete(id); this.shrink(this.file()); return ok; }, (e) => {
                if (this.failed.size > 500) this.failed.clear();
                this.failed.set(id, Date.now());
                console.warn(`[Спросить игру] ${id}: текст игры не собрался — ${e.message}`);
                throw e;
            }).finally(() => this.jobs.delete(id)));
        }
        return this.jobs.get(id);
    }

    // Куски игры: { rows: [{ kind, ref, map, ev, page, ce, item, title, text, tr, cond, place }], calls: [{ ce, map, ev, page, cond } |
    // { ce, from_ce }] }. place — только для тела поиска. calls — кто зовёт общие события и при каких условиях своей страницы: общее
    // событие человек видел, только если видел всех, кто его зовёт (ask.js, seenOf)
    async chunksOf(id, st) {
        const { root } = st;
        const read = (name) => readGameJson(root, path.join(root, 'data', name)).catch(() => null);
        const actors = asArray(await read('Actors.json')).map((a) => (a && a.name) || '');
        // Текст пишется в базу: словарь подписей ждём
        const dict = await speakers.dictWait(id).catch(() => null);
        const infos = asArray(await read('MapInfos.json'));
        const ces = asArray(await read('CommonEvents.json'));
        const items = asArray(await read('Items.json'));
        const raw = [];
        const calls = [];
        const callsIn = (list, from) => { for (const c of asArray(list)) if (c && c.code === 117 && Number.isInteger(c.parameters?.[0])) calls.push({ ce: c.parameters[0], ...from }); };
        const strings = new Set();
        for (const info of infos) {
            if (!info || !Number.isInteger(info.id)) continue;
            const map = await read(`Map${String(info.id).padStart(3, '0')}.json`);
            if (!map) continue;
            const place = placeName(map.displayName) || placeName(info.name) || '';
            strings.add(place);
            raw.push({ kind: 'map', ref: `m${info.id}`, map: info.id, title: place, text: [...new Set([placeName(map.displayName), placeName(info.name)].filter(Boolean))].join(' — '), place });
            for (const ev of asArray(map.events)) {
                if (!ev || !Number.isInteger(ev.id)) continue;
                asArray(ev.pages).forEach((pg, page) => {
                    if (!pg) return;
                    callsIn(pg.list, { map: info.id, ev: ev.id, page, cond: JSON.stringify(pageNeeds(pg.conditions)) });
                    const msgs = messagesOf(pg.list);
                    if (!msgs.length) return;
                    for (const s of stringsOf(msgs)) strings.add(s);
                    raw.push({ kind: 'event', ref: `m${info.id}e${ev.id}p${page}`, map: info.id, ev: ev.id, page, title: eventName(ev.name), msgs, cond: JSON.stringify(pageNeeds(pg.conditions)), place });
                });
            }
            await new Promise((done) => setImmediate(done));
        }
        for (const c of ces) {
            if (!c || !Number.isInteger(c.id)) continue;
            callsIn(c.list, { from_ce: c.id });
            const msgs = messagesOf(c.list);
            if (!msgs.length) continue;
            for (const s of stringsOf(msgs)) strings.add(s);
            raw.push({ kind: 'ce', ref: `ce${c.id}`, ce: c.id, title: eventName(c.name), msgs });
        }
        for (const x of items) {
            const name = flat(x?.name);
            if (!x || !Number.isInteger(x.id) || !name) continue;
            const desc = flat(x.description);
            strings.add(name);
            if (desc) strings.add(String(x.description));
            raw.push({ kind: 'item', ref: `i${x.id}`, item: x.id, title: name, desc: String(x.description || ''), text: desc ? `${name}: ${desc}` : name });
        }
        for (const p of await endingPlaces(root).catch(() => [])) {
            raw.push({ kind: 'ending', ref: `e:${p.label}`, map: p.map, ev: p.ev, ce: p.ce, title: p.label, text: [p.label, p.event].filter(Boolean).join(' — ') });
        }
        // Перевод Mimikin на язык игры — рядом: те же строки, что в игре
        const tr = st.lang ? await translate().lookup(id, [...strings].filter(Boolean)).catch(() => new Map()) : new Map();
        const out = [];
        for (const r of raw) {
            if (r.msgs) {
                for (const w of windowsOf(r.msgs.map((m) => lineOf(m, actors, tr, dict)))) out.push({ ...r, msgs: undefined, text: w.text, tr: w.tr });
                continue;
            }
            if (r.kind === 'item') {
                const t = [tr.get(r.title), r.desc ? tr.get(r.desc) : ''].map(flat);
                out.push({ ...r, desc: undefined, tr: t[0] || t[1] ? [t[0] || r.title, t[1]].filter(Boolean).join(': ') : '' });
                continue;
            }
            out.push({ ...r, tr: r.kind === 'map' && tr.get(r.place) ? tr.get(r.place) : '' });
        }
        return { rows: out, calls };
    }

    async write(id, st) {
        const db = await this.open();
        if (!db) return false;
        const { rows, calls } = await this.chunksOf(id, st);
        const sid = ((await db.get('SELECT max(id) m FROM chunk')).m || 0) + 1;
        await db.exec('BEGIN');
        try {
            await this.remove(db, id);
            for (let i = 0; i < rows.length; i += BATCH) {
                const part = rows.slice(i, i + BATCH).map((r, j) => [sid + i + j, id, r.kind, r.ref, r.map ?? null, r.ev ?? null, r.page ?? null, r.ce ?? null, r.item ?? null,
                    r.title || '', r.text || '', r.tr || '', r.cond ?? '']);
                await db.run(`INSERT INTO chunk SELECT value->>0, value->>1, value->>2, value->>3, value->>4, value->>5, value->>6, value->>7, value->>8, value->>9,
                    value->>10, value->>11, value->>12 FROM json_each(?)`, [JSON.stringify(part)]);
                const bodies = rows.slice(i, i + BATCH).map((r, j) => [sid + i + j, fold([r.title, r.place, r.site, r.text, r.tr].filter(Boolean).join('\n'), true)]);
                await db.run('INSERT INTO chunk_fts(rowid, body) SELECT value->>0, value->>1 FROM json_each(?)', [JSON.stringify(bodies)]);
            }
            for (let i = 0; i < calls.length; i += BATCH) {
                await db.run('INSERT INTO call SELECT ?, value->>0, value->>1, value->>2, value->>3, value->>4, value->>5 FROM json_each(?)',
                    [id, JSON.stringify(calls.slice(i, i + BATCH).map((c) => [c.ce, c.map ?? null, c.ev ?? null, c.page ?? null, c.from_ce ?? null, c.cond ?? '']))]);
            }
            await db.run('INSERT INTO game (id, stamp, tl, at) VALUES (?, ?, ?, ?)', [id, st.data, st.tl, Date.now()]);
            await db.exec('COMMIT');
        } catch (e) {
            await db.exec('ROLLBACK').catch(() => {});
            throw e;
        }
        console.log(`[Спросить игру] ${id}: текст игры собран — ${rows.length} кусков`);
        return true;
    }

    async remove(db, id) {
        await db.run('DELETE FROM call WHERE game = ?', [id]);
        await db.run('DELETE FROM chunk_fts WHERE rowid IN (SELECT id FROM chunk WHERE game = ?)', [id]);
        await db.run('DELETE FROM chunk WHERE game = ?', [id]);
        await db.run('DELETE FROM game WHERE id = ?', [id]);
    }

    // Куски по запросу FTS (слова через OR), лучшие первыми. Запрос не разобрался — пусто
    async search(id, match, limit = 300) {
        const db = await this.open();
        if (!db || !match) return [];
        try {
            return await db.all(`SELECT c.*, f.rank FROM chunk_fts f JOIN chunk c ON c.id = f.rowid WHERE chunk_fts MATCH ? AND c.game = ? ORDER BY f.rank LIMIT ${Number(limit) || 300}`, [match, id]);
        } catch {
            return [];
        }
    }

    // Кто зовёт общие события игры: Map(общее событие → [{ map, ev, page, cond } | { ce }]); cond — условия страницы (null — не разобрать)
    async callsOf(id) {
        const db = await this.open();
        const out = new Map();
        if (!db) return out;
        for (const r of await db.all('SELECT ce, map, ev, page, from_ce, cond FROM call WHERE game = ?', [id]).catch(() => [])) {
            let cond = null;
            try { cond = r.cond ? JSON.parse(r.cond) : null; } catch { cond = null; }
            if (!out.has(r.ce)) out.set(r.ce, []);
            out.get(r.ce).push(r.from_ce !== null ? { ce: r.from_ce } : { map: r.map, ev: r.ev, page: r.page, cond });
        }
        return out;
    }

    // Всё про одну карту (для «Застрял»): место и реплики её событий
    async ofMap(id, map) {
        const db = await this.open();
        if (!db) return [];
        return db.all("SELECT * FROM chunk WHERE game = ? AND map = ? AND kind IN ('map', 'event') ORDER BY ev, page, id", [id, map]);
    }

    // Игру убрали, обновили или поставили патч (gallery.onForget, server.js) — её кусков больше нет. Файла ещё нет (никто не
    // спрашивал) — и не заводим его ради пустого удаления
    dropGame(id) {
        return this.serial(async () => {
            if (this.dbFile !== this.file() && !(await fsp.stat(this.file()).then(() => true, () => false))) return false;
            const db = await this.open();
            if (!db) return false;
            await db.exec('BEGIN');
            try { await this.remove(db, id); await db.exec('COMMIT'); } catch (e) { await db.exec('ROLLBACK').catch(() => {}); throw e; }
            return true;
        });
    }
}

// Слова → запрос FTS: каждое слово — приставкой («ключ» находит «ключом»), подряд идущие знаки CJK — фразой. Через OR: вопрос
// человека не обязан совпасть с репликой целиком. Одна буква латиницей и кириллицей, одна кана — шум; один иероглиф — слово («鍵»)
const SOLID = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}ー々〆]/u;
const HAN = /\p{Script=Han}/u;
function orMatch(terms, max = 24) {
    const out = new Set();
    for (const t of asArray(terms)) {
        const folded = fold(String(t ?? '').slice(0, 60), true);
        let run = [];
        const flush = () => {
            if (run.length > 1 || (run.length === 1 && HAN.test(run[0]))) out.add(`"${run.join(' ')}"`);
            run = [];
        };
        for (const w of folded.split(/[^\p{L}\p{N}]+/u)) {
            if (!w) continue;
            if ([...w].length === 1 && SOLID.test(w)) { run.push(w); continue; }
            flush();
            if ([...w].length >= 2) out.add(`"${w}"*`);
        }
        flush();
    }
    return out.size ? [...out].slice(0, max).join(' OR ') : '';
}

// Имена целиком → запрос FTS: каждое — фразой («Training Grounds» — эти слова подряд). «Что делать дальше?» ищет, кто говорил о
// месте или человеке: слова имени по отдельности («room», «area», «hq») находят сотни кусков, и поиск шёл секунды (Hollow)
function phraseMatch(names, max = 8) {
    const out = new Set();
    for (const t of asArray(names)) {
        const words = fold(String(t ?? '').slice(0, 60), true).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
        if (words.length > 1 || (words.length === 1 && [...words[0]].length >= 3)) out.add(`"${words.join(' ')}"`);
    }
    return out.size ? [...out].slice(0, max).join(' OR ') : '';
}

module.exports = new AskIndex();
module.exports.AskIndex = AskIndex;
module.exports.orMatch = orMatch;
module.exports.phraseMatch = phraseMatch;
module.exports.messagesOf = messagesOf;
module.exports.windowsOf = windowsOf;
module.exports.deps = deps;
module.exports.SCHEMA = SCHEMA;
