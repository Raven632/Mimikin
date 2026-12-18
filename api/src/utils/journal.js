const fsp = require('fs').promises;
const { constants: fsConstants } = require('fs');
const path = require('path');
const crypto = require('crypto');
const runs = require('./runs.js');
const { readPointLines } = require('./marks.js');

const { LEGACY, NEW_RUN_PLAYTIME, LOAD_BACK, canon } = runs;

// «Путь» по игре (вкладка в окне игры): что человек в ней прошёл — новые локации, сцены, выборы с его ответом, бои,
// свои снимки. Пишет сама игра (rpg-fixes, setupSceneMarks), по записи. Это не сейвы: вернуться — по точке перемотки
// (utils/marks.js), запись лишь помнит её id (point), пока та жива, и id снимка (mark).
//   _saves/.journal/<игра>/log.json — записи по порядку; <id>.jpg — маленький кадр сцены.
//   _saves/.journal/<игра>/choices.json — карта выборов: каждый вопрос, что игра встретила, со ВСЕМИ вариантами и счётом,
//   сколько раз выбирали каждый (вкладка «Выборы»). Ответ игры (kind:'choice' с key) прибавляет счёт, показ вопроса (askChoice)
//   добавляет варианты. Точка «перед выбором» живёт не здесь, а в моментах (utils/marks.js, развилка).
// Концовка (ending) — в первый раз по ключу (название из текста игры или «title:карта:событие»), с кадром, как сцена.
// Сцена, впервые показанная после «Открыть все сцены» (комната воспоминаний гоняет их сама), помечена cheat: «Найдено в игре»
// её не считает. Без повторов: локация и сцена — только в первый раз (у сцены — по ключу события), бои подряд с теми же врагами —
// одна запись с числом, тот же вопрос с тем же ответом подряд — одна. Больше MAX — уходят старые бои, потом всё старое
//
// Прохождения (utils/runs.js — чистые функции, здесь диск). Правила записи, их проверяют тесты «Прохождения игрока: …»:
//  П1. Прохождение записи — line из тела; нет его (старая вкладка) — прохождение точки point (поле line её описания в .marks),
//      нет и его — текущее (П9), нет и его — legacy («Раньше», номер 0). Двойник (same в таблице) заменяется своим.
//  П2. «Прохождение N» — номер по порядку появления; его получает первая настоящая запись (не start) и он не меняется. Прохождение
//      без записей номера не имеет и нигде не видно. Запуск без «Новой игры» (boot) получает номер с записью на другой карте,
//      чем первая (m0), или со временем игры от BOOT_RUN_PLAYTIME.
//  П3. Новое прохождение начинается «Новой игрой» (start/new) или boot, когда он получил номер. Загрузка сейва возвращает в прохождение
//      сейва. start/load текущего прохождения отбрасывается, если часы сейва не меньше наибольших в нём минус LOAD_BACK («Продолжить»
//      при каждом заходе, перезагрузка после смерти); другого прохождения — пишется всегда; тот же start чаще раза в 10 с — отбрасывается.
//  П4. Локация, сцена и концовка пишутся раз на прохождение (seen.json, поле in). Было в другом прохождении с номером — запись с again.
//  П5. Бои подряд и тот же ответ подряд за 2 мин — одна запись, если прохождение то же.
//  П6. seen.json хранит всё, что человек видел в любом прохождении, без лимита log.json: карты (запись любого вида с mapId), сцены
//      (честные и после читов отдельно), концовки, пары «вопрос → ответ». Игра начата, когда есть прохождение с номером: до этого
//      seenEntries пуст, запуск игры до титула её не начинает.
//  П7. «Открыть все сцены» — метка прохождения. Сцены после неё в этом прохождении — cheat, в других честные. Исключение: сцена
//      на карте комнаты воспоминаний — cheat, если метка стоит в любом прохождении и она раньше записи (комната держит открытие
//      в общих данных игры, а не в сейве).
//  П8. Счёт выбора picked общий; у варианта lines — когда его выбирали в каждом прохождении (30 свежих). Ответ текущего — самый свежий в нём.
//  П9. Текущее — прохождение последней записи, у которого есть номер или которое начато «Новой игрой». boot без номера им не бывает.
//  П10. Записи без line раскладывает ensureRuns (первая строка каждой работы очереди): по точкам перемотки, по соседям, остальное — «Раньше».
//      Копии *.before-runs.json пишутся один раз. Нет seen.json — собирается заново; битый откладывается в seen.bad-…; не читается
//      (диск) — ошибка без записи, читающие отдают прежний вид по log.json. Записи новее upto докатываются в seen (копия из бэкапа).
//  П11. Больше MAX: сначала старые бои, потом записи boot без номера, потом again из нетекущих прохождений, потом самые старые.
//  П12. Незнакомый номер: свой, если пришёл со start/new, start/boot или в первую минуту игры (NEW_RUN_PLAYTIME); иначе двойник «Раньше»
//      (сейв со старым случайным номером, чужой, скачанный).
//  П13. start/boot заводит прохождение без номера (m0 — карта первой записи): в «Пути» его нет, текущим оно не станет, урезается первым.
const MAX = 3000;
const KINDS = ['map', 'scene', 'choice', 'battle', 'shot', 'ending', 'start'];
const HOWS = ['new', 'load', 'boot'];
const START_REPEAT_MS = 10e3;
const MAX_RUN_PICKS = 30;
const MAX_THUMB = 200 * 1024;
const ID = /^[0-9a-z]{6,32}$/;
const BATTLE_MERGE_MS = 15 * 60e3;
const CHOICE_REPEAT_MS = 2 * 60e3;
// Карта выборов (choices.json): вопросов на игру, вариантов у вопроса, знаков в варианте
const MAX_QUESTIONS = 1500;
const MAX_OPTIONS = 20;

const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

async function writeAtomic(file, data) {
    const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fsp.writeFile(tmp, data);
    await fsp.rename(tmp, file);
}

// max — сколько записей держать (тесты ставят поменьше)
function createJournal(savesDir, { max = MAX } = {}) {
    const validGame = (game) => { const g = String(game || ''); return !!g && g === path.basename(g) && !g.startsWith('.'); };
    const dirOf = (game) => path.join(savesDir, '.journal', String(game));
    const logOf = (game) => path.join(dirOf(game), 'log.json');
    const thumbOf = (game, id) => path.join(dirOf(game), `${id}.jpg`);
    // Записи одной игры — по очереди: игра шлёт их подряд, и две одновременные затёрли бы друг друга
    const queues = new Map();
    const queued = (game, work) => {
        const run = (queues.get(game) || Promise.resolve()).then(work);
        queues.set(game, run.catch(() => {}));
        return run;
    };

    // Файла нет — путь пуст. Не прочитался (диск) — ошибка: запись поверх стёрла бы весь путь. Испорчен — откладываем
    // рядом (log.bad-<время>.json), а не затираем: человек его не писал, но и терять его нельзя
    async function read(game) {
        let text;
        try {
            text = await fsp.readFile(logOf(game), 'utf8');
        } catch (e) {
            if (e.code === 'ENOENT') return [];
            throw e;
        }
        try {
            const list = JSON.parse(text);
            if (Array.isArray(list)) return list;
        } catch { /* испорчен */ }
        await fsp.rename(logOf(game), path.join(dirOf(game), `log.bad-${Date.now()}.json`)).catch(() => {});
        return [];
    }

    // seen.json: null — нет файла (или битый: в очереди он уходит в seen.bad-…), ошибка диска — наружу
    const seenFile = (game) => path.join(dirOf(game), 'seen.json');
    async function readSeen(game, { repair = false } = {}) {
        let text;
        try {
            text = await fsp.readFile(seenFile(game), 'utf8');
        } catch (e) {
            if (e.code === 'ENOENT') return null;
            throw e;
        }
        try {
            const raw = JSON.parse(text);
            if (raw && typeof raw === 'object' && !Array.isArray(raw)) return runs.normalizeSeen(raw);
        } catch { /* испорчен */ }
        if (repair) {
            const bad = path.join(dirOf(game), `seen.bad-${Date.now()}.json`);
            await fsp.rename(seenFile(game), bad).then(() => console.error(`[Путь] ${game}: seen.json испорчен, отложен в ${bad}`), () => {});
        }
        return null;
    }
    const saveSeen = async (game, seen) => {
        await fsp.mkdir(dirOf(game), { recursive: true });
        await writeAtomic(seenFile(game), JSON.stringify(seen));
    };

    // Старый вид unlocked.json — { at } на всю игру: метка уходит прохождению последней записи до неё, нет такой — «Раньше»
    const unlockedOf = (game) => path.join(dirOf(game), 'unlocked.json');
    async function readUnlocked(game, entries) {
        let raw = null;
        try { raw = JSON.parse(await fsp.readFile(unlockedOf(game), 'utf8')); } catch { /* нет метки */ }
        const at = Number(raw?.at) || 0;
        const lines = Object.create(null);
        const given = raw?.lines && typeof raw.lines === 'object' ? raw.lines : null;
        if (given) for (const [k, v] of Object.entries(given)) { if (Number(v) > 0) lines[k] = Number(v); }
        else if (at > 0) {
            let line = LEGACY;
            for (const e of entries) if (e.at <= at && e.line) line = e.line;
            lines[line] = at;
        }
        return { at, lines, old: at > 0 && !given };
    }

    // Честное чтение для list/seen/…: записи и «увиденное». Старые записи без line или нет seen.json — раскладка в очереди и повтор.
    // seen.json не читается — прежний вид по log.json (пустая таблица), ничего не пишем
    async function view(game) {
        if (!validGame(game)) return { entries: [], seen: runs.emptySeen() };
        let entries = await read(game).catch(() => []);
        let seen;
        try { seen = await readSeen(game); } catch { return { entries, seen: runs.emptySeen() }; }
        if (entries.length && (!seen || entries.some((e) => !e.line))) {
            try {
                await queued(game, () => ensureRuns(game));
                entries = await read(game).catch(() => entries);
                seen = await readSeen(game);
            } catch { return { entries, seen: seen || runs.emptySeen() }; }
        }
        return { entries, seen: seen || runs.emptySeen() };
    }
    const visible = (seen, e) => !runs.hidden(seen, e.line) && !(e.kind === 'start' && runs.numberOf(seen, e.line) === undefined);

    // line: не задана — все записи (кроме boot без номера); 'now' — текущее прохождение (П9); иначе — это прохождение
    async function list(game, { line } = {}) {
        const { entries, seen } = await view(game);
        const shown = entries.filter((e) => visible(seen, e));
        if (line === undefined) return shown;
        const target = line === 'now' ? runs.currentOf(entries, seen) : canon(seen.lines, String(line));
        return target ? shown.filter((e) => canon(seen.lines, e.line || LEGACY) === target) : [];
    }
    async function current(game) {
        const { entries, seen } = await view(game);
        return runs.currentOf(entries, seen);
    }
    // { now, lines: [{ id, n, from, to, playtime, count }] }: только с номером и записями; новые первыми, «Раньше» последним
    async function lines(game) {
        const { entries, seen } = await view(game);
        const now = runs.currentOf(entries, seen);
        const by = new Map();
        for (const e of entries) {
            if (!visible(seen, e)) continue;
            const id = canon(seen.lines, e.line || LEGACY);
            const n = runs.numberOf(seen, id);
            if (n === undefined) continue;
            let r = by.get(id);
            if (!r) { r = { id, n, from: e.at, to: e.at, playtime: 0, count: 0 }; by.set(id, r); }
            r.from = Math.min(r.from, e.at);
            r.to = Math.max(r.to, e.at);
            r.playtime = Math.max(r.playtime, Number(e.playtime) || 0);
            if (e.kind !== 'start') r.count++;
        }
        return { now, lines: [...by.values()].filter((r) => r.count > 0).sort((a, b) => b.n - a.n) };
    }
    // Номер каждого прохождения, двойники — номером своего (сейвы и моменты подписывают «Прохождение N»)
    async function runsOf(game) {
        const { seen } = await view(game);
        const out = new Map([[LEGACY, 0]]);
        for (const id of Object.keys(seen.lines)) { const n = runs.numberOf(seen, id); if (n !== undefined) out.set(id, n); }
        return out;
    }
    // Увиденное целиком (П6): множества для тех, кто спрашивает «видел ли когда-нибудь»
    async function seenOf(game) {
        const { seen } = await view(game);
        const mapNum = (o) => new Set(Object.keys(o).map(Number));
        return {
            maps: mapNum(seen.maps), scenes: new Set(Object.keys(seen.scenes)), cheat: new Set(Object.keys(seen.cheat)),
            endings: new Set(Object.keys(seen.endings)), pairs: new Map(Object.entries(seen.pairs)),
            started: Object.values(seen.lines).some((r) => Number.isInteger(r?.n)),
        };
    }
    // «Увиденное» в форме записей «Пути» — для «Кто есть кто», «Ещё не видели», подсказок; пусто, пока игра не начата
    async function seenEntries(game) {
        const { seen } = await view(game);
        return runs.seenEntriesOf(seen);
    }

    // Карта выборов: тот же порядок, что у log.json — нет файла: пусто, не прочитался: ошибка, испорчен: в сторону
    const choicesOf = (game) => path.join(dirOf(game), 'choices.json');
    async function readChoices(game) {
        let text;
        try {
            text = await fsp.readFile(choicesOf(game), 'utf8');
        } catch (e) {
            if (e.code === 'ENOENT') return [];
            throw e;
        }
        try {
            const list = JSON.parse(text);
            if (Array.isArray(list)) return list;
        } catch { /* испорчен */ }
        await fsp.rename(choicesOf(game), path.join(dirOf(game), `choices.bad-${Date.now()}.json`)).catch(() => {});
        return [];
    }
    const saveChoices = async (game, list) => {
        await fsp.mkdir(dirOf(game), { recursive: true });
        await writeAtomic(choicesOf(game), JSON.stringify(list));
    };
    // Вариант ищем по тексту, потом — по номеру, если список той же длины: смена перевода не плодит дубли
    const optionIn = (q, text, i, sameLength) => {
        const byText = q.options.find((o) => o.text === text);
        if (byText) return byText;
        return sameLength && Number.isInteger(i) && q.options[i] ? q.options[i] : null;
    };
    // Ответ на вопрос: счёт варианта растёт. Показ вопроса (askChoice) уже сверил варианты с переводом; не нашли такого
    // (плагин выбора назвал по-своему) — добавляем
    function pickIn(list, key, answer, at, line) {
        const q = list.find((x) => x.key === key);
        if (!q) return false;
        const text = clean(answer, 80);
        if (!text) return false;
        let o = q.options.find((x) => x.text === text);
        if (!o) {
            if (q.options.length >= MAX_OPTIONS) return false;
            o = { text, picked: 0, at: 0 };
            q.options.push(o);
        }
        o.picked = (o.picked || 0) + 1;
        o.at = at;
        q.last = at;
        if (line) addLine(o, line, at);
        return true;
    }
    // Когда вариант выбирали в каждом прохождении (П8): храним 30 самых свежих прохождений
    function addLine(o, line, at) {
        const ls = o.lines && typeof o.lines === 'object' ? o.lines : (o.lines = {});
        if (!(ls[line] >= at)) ls[line] = at;
        const keys = Object.keys(ls);
        if (keys.length > MAX_RUN_PICKS) for (const k of keys.sort((a, b) => ls[a] - ls[b]).slice(0, keys.length - MAX_RUN_PICKS)) delete ls[k];
    }

    // Показ вопроса: { key, label, options: [текст…], map, mapId } — варианты склеиваются с прежними
    function askChoice(game, raw = {}) {
        const key = clean(raw.key, 80);
        const texts = (Array.isArray(raw.options) ? raw.options : []).map((x) => clean(x, 80)).filter(Boolean).slice(0, MAX_OPTIONS);
        if (!validGame(game) || !key || !texts.length) return Promise.resolve({ error: 'bad-entry' });
        return queued(game, async () => {
            await ensureRuns(game);
            const list = await readChoices(game);
            const now = Date.now();
            let q = list.find((x) => x.key === key);
            if (!q) {
                if (list.length >= MAX_QUESTIONS) return { skipped: true };
                q = { key, label: '', map: '', first: now, last: now, asked: 0, n: 0, options: [] };
                list.push(q);
                const mapId = Number(raw.mapId) || 0;
                if (mapId > 0) q.mapId = mapId;
                q.map = clean(raw.map, 80);
            }
            q.label = clean(raw.label, 120) || q.label;
            q.asked = (q.asked || 0) + 1;
            q.last = now;
            // Тот же вопрос с тем же числом вариантов: незнакомый текст — переименованный вариант (другой перевод)
            const same = q.options.length === texts.length && q.n === texts.length;
            // ix — номер варианта на экране в последний раз (по нему «Выборы» друзей сверяют людей с разными языками). Варианту, которого
            // в этот раз не было (скрыт условием), номер снимаем: иначе его номер уже принадлежит другому варианту
            const shown = new Set();
            texts.forEach((text, i) => {
                let o = optionIn(q, text, i, same);
                if (!o) { o = { text, picked: 0, at: 0 }; q.options.push(o); } else if (o.text !== text) o.text = text;
                o.ix = i;
                shown.add(o);
            });
            for (const o of q.options) if (!shown.has(o)) delete o.ix;
            if (q.options.length > MAX_OPTIONS) q.options.length = MAX_OPTIONS;
            q.n = texts.length;
            await saveChoices(game, list);
            return { key };
        }).catch((err) => {
            console.error(`[Выборы] ${game}:`, err.message);
            return { error: 'unreadable' };
        });
    }

    // «Что выбрали друзья»: вопросы с ключом — n (сколько вариантов было на экране в последний раз) и варианты в порядке карты:
    // текст, счёт, номер на экране ix. Номер пишет askChoice; у вопроса, где его ещё нет ни у одного варианта (карта старше номеров),
    // — номер ответа из log.json (поле i), и только однозначный. Без раскладки прохождений (view не зовём): чужой «Путь» не перекладываем
    async function choiceIndex(game) {
        const out = new Map();
        if (!validGame(game)) return out;
        const list = await readChoices(game);
        if (!list.length) return out;
        let said = null;
        const backfill = async () => {
            if (said) return said;
            said = new Map();
            for (const e of await read(game).catch(() => [])) {
                if (e?.kind !== 'choice' || !e.key || !e.answer || !Number.isInteger(e.i)) continue;
                const k = `${e.key}\n${e.answer}`;
                // Один ответ с разными номерами (условный список сдвигал) — номера нет
                said.set(k, said.has(k) && said.get(k) !== e.i ? -1 : e.i);
            }
            return said;
        };
        for (const q of list) {
            if (!q?.key || !Array.isArray(q.options)) continue;
            let options = q.options.map((o) => ({ text: o.text, picked: o.picked || 0, ...(Number.isInteger(o.ix) ? { ix: o.ix } : {}) }));
            if (!options.some((o) => 'ix' in o)) {
                const m = await backfill();
                options = options.map((o) => { const i = m.get(`${q.key}\n${o.text}`); return i >= 0 ? { ...o, ix: i } : o; });
                // Двум вариантам один номер — оба теряют его
                const count = new Map();
                for (const o of options) if ('ix' in o) count.set(o.ix, (count.get(o.ix) || 0) + 1);
                options = options.map((o) => { if (!('ix' in o) || count.get(o.ix) === 1) return o; const { ix, ...rest } = o; return rest; });
            }
            out.set(q.key, { n: Number(q.n) || 0, options });
        }
        return out;
    }

    // Вопросы с вариантами — для GET /api/journal/<игра>/choices; для игр, сыгранных до карты, добор из log.json: вопрос по
    // подписи, известен только данный ответ (partial). Уже известные по карте вопросы из log.json не дублируются.
    // У варианта runs — номера прохождений, где его выбирали (0 — «Раньше»), now — это ответ текущего прохождения (П8)
    async function choices(game) {
        if (!validGame(game)) return [];
        const { entries, seen } = await view(game);
        const nowLine = runs.currentOf(entries, seen);
        const numsOf = (ls) => {
            const set = new Set();
            for (const l of Object.keys(ls || {})) { const n = runs.numberOf(seen, l); if (n !== undefined) set.add(n); }
            return [...set].sort((a, b) => a - b);
        };
        // Ответ текущего прохождения — самый свежий в нём; один на вопрос
        const markNow = (options) => {
            let best = null;
            for (const o of options) { const at = o.lines?.[nowLine]; if (nowLine && at && (!best || at > best.lines[nowLine])) best = o; }
            return options.map((o) => ({ text: o.text, picked: o.picked || 0, runs: numsOf(o.lines), ...(o === best ? { now: true } : {}) }));
        };
        const mapped = (await readChoices(game).catch(() => [])).map((q) => ({
            key: q.key, label: q.label, map: q.map, first: q.first, last: q.last, asked: q.asked || 0, options: markNow(q.options),
        }));
        const known = new Set(mapped.map((q) => q.label));
        const old = new Map();
        for (const e of entries) {
            if (e.kind !== 'choice' || e.key || !e.label || known.has(e.label) || !visible(seen, e)) continue;
            let q = old.get(e.label);
            if (!q) { q = { key: '', label: e.label, map: e.map || '', first: e.at, last: e.at, asked: 0, options: [], partial: true, point: '' }; old.set(e.label, q); }
            q.asked++;
            q.last = e.at;
            if (e.point) q.point = e.point;
            if (e.answer) {
                let o = q.options.find((x) => x.text === e.answer);
                if (!o) { o = { text: e.answer, picked: 0 }; q.options.push(o); }
                o.picked++;
                addLine(o, canon(seen.lines, e.line || LEGACY), e.at);
            }
        }
        const partial = [...old.values()].map((q) => ({ ...q, options: markNow(q.options) }));
        return [...mapped, ...partial].sort((a, b) => a.first - b.first);
    }

    // Лишнее сверх MAX (П11): сначала старые бои, потом записи запуска без номера, потом повторы нетекущих прохождений, потом
    // всё старое; их кадры — тоже
    async function trim(game, entries, seen) {
        if (entries.length <= max) return entries;
        let over = entries.length - max;
        const drop = new Set();
        const now = runs.currentOf(entries, seen);
        const take = (test) => { for (const e of entries) { if (over && !drop.has(e.id) && test(e)) { drop.add(e.id); over--; } } };
        take((e) => e.kind === 'battle');
        take((e) => runs.hidden(seen, e.line));
        take((e) => e.again && canon(seen.lines, e.line || LEGACY) !== now);
        take(() => true);
        for (const id of drop) await fsp.rm(thumbOf(game, id), { force: true });
        return entries.filter((e) => !drop.has(e.id));
    }

    // Раскладка старого «Пути» по прохождениям и докатка «увиденного» (П10). Первая строка каждой работы очереди игры: люди играют
    // раньше, чем открывают «Путь», и первое событие после выкатки не должно создать seen.json с одним ключом поверх несобранного.
    // → { entries, seen }; записать seen/log решает вызывающий только для того, что сам изменил (здесь пишется всё, что изменила раскладка).
    // Порядок записи — choices, unlocked, seen, log: признак «сделано» (у всех записей есть line) ставится последним, и сбой
    // посередине повторяет шаги
    async function ensureRuns(game, preset) {
        let entries = preset || await read(game);
        let seen = await readSeen(game, { repair: true });
        const rebuilt = !seen;
        if (rebuilt) {
            if (!entries.length) return { entries, seen: runs.emptySeen() };
            seen = runs.emptySeen();
        }
        const orphan = entries.some((e) => !e.line);
        let laid = new Set();
        if (rebuilt || orphan) {
            const res = runs.layoutOld(entries, await readPointLines(savesDir, game), seen.lines);
            entries = res.entries;
            seen.lines = res.lines;
            laid = res.laid;
        }
        let dirty = rebuilt;
        if (laid.size) {
            for (const name of ['log.json', 'choices.json', 'unlocked.json']) {
                const ext = name.replace('.json', '.before-runs.json');
                await fsp.copyFile(path.join(dirOf(game), name), path.join(dirOf(game), ext), fsConstants.COPYFILE_EXCL)
                    .catch((e) => { if (e.code !== 'ENOENT' && e.code !== 'EEXIST') throw e; });
            }
            const map = await readChoices(game).catch(() => null);
            if (map && map.length) {
                for (const e of entries) {
                    if (e.kind !== 'choice' || !e.key || !e.answer || !laid.has(e.id)) continue;
                    const q = map.find((x) => x.key === e.key);
                    const o = q && q.options.find((x) => x.text === e.answer);
                    if (o) addLine(o, canon(seen.lines, e.line), e.at);
                }
                await saveChoices(game, map);
            }
            const ul = await readUnlocked(game, entries);
            if (ul.old) await writeAtomic(unlockedOf(game), JSON.stringify({ at: ul.at, lines: ul.lines }));
            dirty = true;
        }
        const todo = entries.filter((e) => rebuilt || laid.has(e.id) || e.at > seen.upto).sort((a, b) => a.at - b.at);
        for (const e of todo) if (runs.absorb(seen, { ...e, line: canon(seen.lines, e.line || LEGACY) })) dirty = true;
        if (dirty) await saveSeen(game, seen);
        if (laid.size) await writeAtomic(logOf(game), JSON.stringify(entries));
        return { entries, seen };
    }

    // Прохождение точки: поле line её описания в .marks (П1 для старой вкладки игры)
    async function pointLine(game, id) {
        try {
            const m = JSON.parse(await fsp.readFile(path.join(savesDir, '.marks', String(game), `${id}.json`), 'utf8'));
            return ID.test(String(m?.line || '')) ? String(m.line) : '';
        } catch { return ''; }
    }

    // { kind, label, map, mapId, key, answer, point, mark, playtime, line, how } →
    // { id } | { id, again } | { id, merged } | { skipped } | { error }
    function add(game, raw = {}) {
        if (!validGame(game) || !KINDS.includes(raw.kind)) return Promise.resolve({ error: 'bad-entry' });
        if (raw.kind === 'start' && !HOWS.includes(raw.how)) return Promise.resolve({ error: 'bad-entry' });
        return queued(game, async () => {
            const { entries, seen } = await ensureRuns(game);
            const now = Date.now();
            // ago — сколько прошло в игре с события до отправки (сцена ждёт свою точку перемотки): время — события, не прихода
            const at = now - Math.min(Math.max(Number(raw.ago) || 0, 0), 10 * 60e3);
            const e = { id: `${now.toString(36)}${crypto.randomBytes(3).toString('hex')}`, at, kind: raw.kind, label: clean(raw.label, 120), map: clean(raw.map, 80) };
            const mapId = Number(raw.mapId) || 0;
            if (mapId > 0) e.mapId = mapId;
            const key = clean(raw.key, 80);
            if (key) e.key = key;
            // Отказ (отмена выбора) — отметкой, а не словом: слово — на языке библиотеки при показе
            if (raw.kind === 'choice' && Number.isInteger(raw.i) && raw.i >= 0 && raw.i < 100) e.i = raw.i;
            if (raw.kind === 'choice' && raw.cancel === true) e.cancel = true;
            else if (raw.kind === 'choice' && raw.answer != null) e.answer = clean(raw.answer, 80);
            if (ID.test(String(raw.point || ''))) e.point = String(raw.point);
            if (ID.test(String(raw.mark || ''))) e.mark = String(raw.mark);
            const playtime = Math.floor(Number(raw.playtime) || 0);
            if (playtime > 0) e.playtime = playtime;
            if (e.kind === 'start') e.how = raw.how;

            // П1 и П12: прохождение записи
            let line = ID.test(String(raw.line || '')) ? String(raw.line) : '';
            if (!line && e.point) line = await pointLine(game, e.point);
            if (!line) line = runs.currentOf(entries, seen) || LEGACY;
            line = canon(seen.lines, line);
            let table = false;
            if (line !== LEGACY && !seen.lines[line]) {
                const starts = e.kind === 'start' && e.how !== 'load';
                if (!starts && playtime > NEW_RUN_PLAYTIME) { seen.lines[line] = { same: LEGACY }; line = LEGACY; table = true; }
            }
            e.line = line;
            // Отказ записи: таблица прохождений (новое без start/new) всё равно сохраняется, иначе номер пропадёт
            const skip = async () => { if (table) await saveSeen(game, seen); return { skipped: true }; };
            const save = async (list) => {
                const dirty = runs.absorb(seen, e);
                if (table || dirty) await saveSeen(game, seen);
                await fsp.mkdir(dirOf(game), { recursive: true });
                await writeAtomic(logOf(game), JSON.stringify(list));
            };

            const last = entries[entries.length - 1];
            if (e.kind === 'start') {
                const prev = [...entries].reverse().find((x) => x.kind === 'start');
                if (prev && canon(seen.lines, prev.line || LEGACY) === line && prev.how === e.how && now - prev.at < START_REPEAT_MS) return skip();
                // П3: «Продолжить» при каждом заходе и перезагрузка после смерти — не разрыв
                if (e.how === 'load' && runs.currentOf(entries, seen) === line) {
                    const top = entries.reduce((m, x) => (canon(seen.lines, x.line || LEGACY) === line ? Math.max(m, Number(x.playtime) || 0) : m), 0);
                    if (playtime >= top - LOAD_BACK) return skip();
                }
                const next = [...entries, e].sort((a, b) => a.at - b.at);
                await save(await trim(game, next, seen));
                return { id: e.id };
            }
            if (e.kind === 'ending' && !key) return { error: 'bad-entry' };
            // П7: метка «Открыть все сцены» стоит на прохождении; сцена комнаты воспоминаний — на любом
            if (e.kind === 'scene') {
                const ul = await readUnlocked(game, entries);
                const marks = Object.entries(ul.lines);
                if (marks.some(([l, t]) => canon(seen.lines, l) === line && t <= at)) e.cheat = true;
                else if (marks.some(([, t]) => t <= at)) {
                    const rooms = await room(game);
                    if (runs.roomsOf([...entries, e], rooms?.rooms || [])(e)) e.cheat = true;
                }
            }
            // П4: раз на прохождение; в другом уже было — запись с again
            if (e.kind === 'map' && !mapId) return skip();
            if (['map', 'scene', 'ending'].includes(e.kind) && (e.kind !== 'scene' || key)) {
                const rep = runs.repeatOf(seen, e);
                if (rep.skip) return skip();
                if (rep.again) e.again = true;
            }
            // Ответ с ключом вопроса — в счёт карты выборов ДО отсева повтора: повторные смерти с тем же выбором — тоже попытки
            if (e.kind === 'choice' && key && e.answer) {
                const map = await readChoices(game).catch(() => null);
                if (map && pickIn(map, key, e.answer, at, line)) await saveChoices(game, map).catch(() => {});
            }
            const sameRun = last && canon(seen.lines, last.line || LEGACY) === line;
            if (e.kind === 'choice' && sameRun && last.kind === 'choice' && last.label === e.label && last.answer === e.answer && !!last.cancel === !!e.cancel && now - last.at < CHOICE_REPEAT_MS) return skip();
            if (e.kind === 'battle' && sameRun && last.kind === 'battle' && last.label === e.label && now - last.at < BATTLE_MERGE_MS) {
                last.count = (last.count || 1) + 1;
                last.at = now;
                await save(entries);
                return { id: last.id, merged: true };
            }
            // Пришла позже следующей (сцена ждала точку) — встаёт на своё место по времени
            const next = [...entries, e].sort((a, b) => a.at - b.at);
            await save(await trim(game, next, seen));
            return e.again ? { id: e.id, again: true } : { id: e.id };
        }).catch((err) => {
            console.error(`[Путь] ${game}:`, err.message);
            return { error: 'unreadable' };
        });
    }

    // Кадр сцены — чуть позже записи: в первую секунду сцены на экране ещё карта
    function setThumb(game, id, dataUrl) {
        if (!validGame(game) || !ID.test(String(id || ''))) return Promise.resolve(false);
        const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
        const jpg = m ? Buffer.from(m[1], 'base64') : null;
        if (!jpg || jpg.length > MAX_THUMB || jpg[0] !== 0xff || jpg[1] !== 0xd8) return Promise.resolve(false);
        return queued(game, async () => {
            const entries = (await ensureRuns(game).catch(() => null))?.entries;
            const e = entries && entries.find((x) => x.id === id);
            if (!e) return false;
            await writeAtomic(thumbOf(game, id), jpg);
            e.thumb = true;
            await writeAtomic(logOf(game), JSON.stringify(entries));
            return true;
        });
    }

    // «Ещё не видели»: сколько сцен комнаты воспоминаний открыто — считает игра (cheats.js, roomStatus); последнее — здесь
    const roomOf = (game) => path.join(dirOf(game), 'room.json');
    // open: null — сколько открыто, по этой игре не понять (cheats.js, roomStatus): покажем только число сцен
    async function setRoom(game, raw = {}) {
        const total = Math.floor(Number(raw.total));
        const open = raw.open === null ? null : Math.floor(Number(raw.open));
        if (!validGame(game) || !(total >= 0 && total <= 5000) || !(open === null || (open >= 0 && open <= total))) return false;
        const rooms = (Array.isArray(raw.rooms) ? raw.rooms : []).map((r) => clean(r, 60)).filter(Boolean).slice(0, 3);
        await fsp.mkdir(dirOf(game), { recursive: true });
        await writeAtomic(roomOf(game), JSON.stringify({ total, open, rooms, at: Date.now() }));
        return true;
    }
    // «Открыть все сцены» нажали: с этого момента показ сцен в этом прохождении не значит, что человек их нашёл (П7). Метка
    // одна на прохождение, первая; прохождение — из тела запроса, без него — текущее
    function setUnlocked(game, lineIn) {
        if (!validGame(game)) return Promise.resolve(false);
        return queued(game, async () => {
            const { entries, seen } = await ensureRuns(game);
            const given = ID.test(String(lineIn || '')) && seen.lines[lineIn] ? canon(seen.lines, lineIn) : '';
            const line = given || runs.currentOf(entries, seen) || LEGACY;
            const ul = await readUnlocked(game, entries);
            if (ul.lines[line]) return true;
            ul.lines[line] = Date.now();
            await fsp.mkdir(dirOf(game), { recursive: true });
            await writeAtomic(unlockedOf(game), JSON.stringify({ at: ul.at || ul.lines[line], lines: ul.lines }));
            return true;
        }).catch(() => false);
    }
    async function room(game) {
        if (!validGame(game)) return null;
        try { return JSON.parse(await fsp.readFile(roomOf(game), 'utf8')); } catch { return null; }
    }

    async function thumb(game, id) {
        if (!validGame(game) || !ID.test(String(id || ''))) return null;
        const file = thumbOf(game, id);
        return fsp.access(file).then(() => file, () => null);
    }

    return { list, current, lines, runs: runsOf, seen: seenOf, seenEntries, add, askChoice, choices, choiceIndex, setThumb, thumb, setRoom, room, setUnlocked, validId: (id) => ID.test(String(id || '')) };
}

module.exports = { createJournal, MAX: MAX, KINDS };
