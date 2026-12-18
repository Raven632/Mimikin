const fsp = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { promisify } = require('util');
const heroineStats = require('./heroineStats.js');

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

// Моменты и снимки игры (rpg-fixes, setupSceneMarks): что запомнили в игре — с сейвом целиком, как у слота, но не в
// списке слотов игры. Вернуться к ним можно из игры и из окна игры в библиотеке (вкладка «Скриншоты»). Вида три:
//   mark — момент: «Запомнить момент» или снимок (F8) на карте — сейв, кадр целиком и маленький;
//   shot — снимок там, где сейва не сделать (бой, меню): только кадр; в лимит моментов не входит, у него свой — MAX_SHOTS;
//   auto — точка перемотки: игра ставит её сама (перед сценой, перед выбором, перед боем, на новой карте, раз в 10
//          минут игры), «до перемотки», «перед читом» и «где вышли» — сейв и маленький кадр. Хранятся по времени (thin): последние
//          полчаса — все, дальше реже, в каждом окне — самая важная; у каждого прохождения отдельно. Две точки за
//          3 секунды — одна (вход на карту, сразу сцена, сразу выбор). «Оставить» делает точку моментом.
//          pin — точка перед необратимым (ответ на Game Over, концовка): сама не стирается, из интерфейса и по API
//          её не убрать; на игру их не больше PIN_MAX — сверх самая старая снова обычная и уйдёт в прореживание
//   fork — развилка: копия точки «перед выбором», по одной на вопрос, не больше MAX_FORKS и MAX_FORK_BYTES на игру (карта выборов, вкладка «Выборы»). Прореживание
//          точек стирает выбор двухчасовой давности, а «Попробовать другой ответ» нужен и через неделю. В списках её нет
//          (list пропускает), поэтому плёнка, «Продолжить» и «Моменты» её не видят; грузится по id, как любая точка.
//          Индекс — _forks.json: вопрос → { id, at }
// Прохождение и путь: в сейве точки — её id и прохождение (rpg-fixes: $gameSystem._rpgLast, _rpgLine); описание помнит
// прохождение (line) и предка (parent). _tree.json — предки всех точек, и стёртых: по ним лента находит путь к нынешнему
// состоянию (trail), даже если середину проредили, — и не путает его с веткой, от которой перемотали
// Лежат рядом с сейвами и вместе с ними попадают в резервные копии:
//   _saves/.marks/<игра>/<id>.json — вид, подпись, карта, время;
//   <id>.save.gz — сам сейв, сжатый (строка, как её пишет движок: JsonEx); у моментов до сжатия — <id>.save;
//   <id>.jpg — кадр для списков; <id>.full.jpg — кадр целиком.
// Удалённый момент или снимок не стирается сразу: уходит в .deleted/ своей игры и лежит там 30 дней
const MAX_MARKS = 200;
// Кадры без состояния (kind 'shot') считаются отдельно от моментов: кадр целиком до 8 МБ, обычно около 1 МБ, а сейва у него нет
const MAX_SHOTS = 300;
// Кого оставить в окне прореживания: сцену — раньше выбора, выбор — раньше боя и т. д.
const PRIORITY = { scene: 5, choice: 4, battle: 3, map: 2, timer: 1 };
// Окна: моложе 30 минут — все; до 3 часов — одна на 5 минут; до суток — на полчаса; старше — на 3 часа
const THIN = [[30 * 60e3, 0], [3 * 3600e3, 5 * 60e3], [24 * 3600e3, 30 * 60e3], [Infinity, 3 * 3600e3]];
const MAX_AUTO = 150;
const PIN_MAX = 60;
// «До перемотки» и «Где вышли» — не история, а страховка: последние несколько; cheat — «перед читом» (чит-меню и
// «До облегчения»): сверх числа стираются, как любая точка перемотки
const SMALL_KEEP = { back: 5, exit: 3, cheat: 20 };
// Развилок на игру не больше; свежая развилка вопроса не обновляется чаще раза в 5 минут (меню-выбор идёт каждую минуту)
const MAX_FORKS = 100;
const MAX_FORK_BYTES = 150 * 1024 * 1024;
const FORK_FRESH_MS = 5 * 60e3;
const MERGE_MS = 3000;
const MAX_VALUE = 45 * 1024 * 1024;
const MAX_THUMB = 400 * 1024;
const MAX_SHOT = 8 * 1024 * 1024;
const KINDS = ['mark', 'shot', 'auto'];
// Системные моменты, какими их записывали чит-меню и игра, пока точки «перед читом» не стали отдельной причиной
// (cheats.js, rpg-fixes.js: ru, en, de). list() показывает такие как перемотку (auto, why 'cheat', legacy), а на диске они
// так и лежат моментами: ничего не переписываем, thin() их не стирает
const SYS_LABELS = new Set([
    'До открытия сцен', 'Перед комнатой воспоминаний', 'До облегчения',
    'Before unlocking scenes', 'Before the recollection room', 'Before easing',
    'Vor dem Freischalten', 'Vor dem Erinnerungsraum', 'Vor der Erleichterung',
]);
// Записи до снимков — без kind, это тоже моменты. Подписанную или оставленную человеком (own) не трогаем
const isLegacy = (meta) => (meta.kind === 'mark' || !meta.kind) && !meta.own && SYS_LABELS.has(String(meta.label || '').trim());
// back — «До перемотки»: где был перед тем, как перемотать (передумал — вернуться); exit — где вышли из игры
const WHY = [...Object.keys(PRIORITY), ...Object.keys(SMALL_KEEP)];
const FILES = ['json', 'save', 'save.gz', 'jpg', 'full.jpg'];
const KEEP_DELETED_MS = 30 * 24 * 3600 * 1000;
const ID = /^[0-9a-z]{6,32}$/;
const LABEL_MAX = 120;

// Кто говорил в момент P: ключ человека «Кто есть кто» (как PID в routes/people.js) и написание до WHO_SRC_MAX знаков
const WHO = /^(?:a\d{1,6}|s[0-9a-f]{10})$/;
const WHO_SRC_MAX = 80;
// Подпись — одна строка без управляющих знаков
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

// data:image/jpeg;base64,… → Buffer, если это JPEG не больше max; иначе null — без картинки: момент важнее неё
function jpegOf(data, max) {
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(data || ''));
    if (!m) return null;
    const jpg = Buffer.from(m[1], 'base64');
    return jpg.length <= max && jpg[0] === 0xff && jpg[1] === 0xd8 ? jpg : null;
}

async function writeAtomic(file, data) {
    const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fsp.writeFile(tmp, data);
    await fsp.rename(tmp, file);
}

// now — часы (в тестах свои). revOf(game) — версия папки игры (строка, routes/marks.js: её inode): у «Где вышли»
// посреди сцены (mid) она запоминается, а в списке такая точка из прежней версии игры — stale. Её список команд
// события мог поменяться: «Играть» сам с неё не продолжит (frontend resumePoint.js)
// statsOf(game, сейв) — состояние героини для момента (в тестах своё)
function createMarkStore(savesDir, { now: clock = () => Date.now(), revOf = async () => '', statsOf = heroineStats.momentStats } = {}) {
    // Игра — имя папки, без путей и без точки в начале (там служебное: .deleted)
    const validGame = (game) => { const g = String(game || ''); return !!g && g === path.basename(g) && !g.startsWith('.'); };
    const dirOf = (game) => path.join(savesDir, '.marks', String(game));
    const fileOf = (game, id, ext) => path.join(dirOf(game), `${id}.${ext}`);
    const validId = (id) => ID.test(String(id || ''));
    const valid = (game, id) => validGame(game) && validId(id);
    const treeFile = (game) => path.join(dirOf(game), '_tree.json');
    // Запись точки, прореживание и предки — по очереди в пределах игры: две точки разом не потеряют друг друга в _tree
    const queues = new Map();
    const queued = (game, fn) => {
        const run = (queues.get(game) || Promise.resolve()).then(fn, fn);
        queues.set(game, run.catch(() => {}));
        return run;
    };
    // Нет файла — путей ещё нет. Битый — в сторону (_tree.broken-<время>.json) и с чистого: точки целы, путь начнётся
    // заново. Не прочитался (права, диск) — ошибка: иначе следующая запись затёрла бы всех предков одной строкой
    // repair — только в очереди (запись точки): чтение пути битый файл не трогает, иначе отложило бы и свежий, только
    // что записанный очередью
    const readTree = async (game, { repair = false } = {}) => {
        let text;
        try { text = await fsp.readFile(treeFile(game), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
        try {
            const tree = JSON.parse(text);
            if (tree && typeof tree === 'object' && !Array.isArray(tree)) return tree;
        } catch { /* ниже */ }
        if (repair) await fsp.rename(treeFile(game), path.join(dirOf(game), `_tree.broken-${Date.now()}.json`)).catch(() => {});
        return {};
    };
    // shortcut: _tree растёт на ~40 байт за точку и не чистится — сотни часов игры дают сотни КБ; чистить, если вырастет
    const linkTree = async (game, id, parent) => {
        const tree = await readTree(game, { repair: true });
        tree[id] = parent;
        await writeAtomic(treeFile(game), JSON.stringify(tree));
    };

    async function readMeta(game, id) {
        try {
            const meta = JSON.parse(await fsp.readFile(fileOf(game, id, 'json'), 'utf8'));
            return meta && typeof meta === 'object' ? { ...meta, id } : null;
        } catch {
            return null;
        }
    }

    // Новые — первыми
    async function list(game) {
        if (!validGame(game)) return [];
        const names = await fsp.readdir(dirOf(game)).catch(() => []);
        const out = [];
        // Версию игры спрашиваем один раз и только если есть с чем сравнить
        let rev = null;
        const revNow = async () => { if (rev === null) rev = String(await revOf(game).catch(() => '')); return rev; };
        for (const name of names) {
            const id = name.endsWith('.json') ? name.slice(0, -5) : '';
            if (!validId(id)) continue;
            const meta = await readMeta(game, id);
            if (!meta || meta.kind === 'fork') continue;
            // Записанные до снимков и перемотки — моменты с сейвом
            const legacy = isLegacy(meta);
            const kind = legacy ? 'auto' : KINDS.includes(meta.kind) ? meta.kind : 'mark';
            out.push({
                id, kind, why: legacy ? 'cheat' : meta.why || '', label: meta.label || '', map: meta.map || '', at: Number(meta.at) || 0,
                thumb: !!meta.thumb, full: !!meta.full, save: meta.save !== false, playtime: Number(meta.playtime) || 0,
                line: meta.line || '', ...(meta.also?.length ? { also: meta.also } : {}),
                ...(meta.who ? { who: meta.who, ...(meta.whoSrc ? { whoSrc: meta.whoSrc } : {}) } : {}),
                ...(meta.answer ? { answer: meta.answer } : {}), ...(meta.cancel ? { cancel: true } : {}),
                ...(meta.stats?.length ? { stats: meta.stats } : {}),
                ...(meta.pin ? { pin: true } : {}), ...(legacy ? { legacy: true } : {}),
                ...(meta.mid ? { mid: true } : {}), ...(meta.mid && meta.rev !== (await revNow()) ? { stale: true } : {}),
            });
        }
        return out.sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1));
    }

    async function value(game, id) {
        if (!valid(game, id)) return null;
        const packed = await fsp.readFile(fileOf(game, id, 'save.gz')).catch(() => null);
        if (packed) return (await gunzip(packed)).toString('utf8');
        return fsp.readFile(fileOf(game, id, 'save'), 'utf8').catch(() => null);
    }

    async function picture(game, id, ext) {
        if (!valid(game, id)) return null;
        const file = fileOf(game, id, ext);
        return fsp.access(file).then(() => file, () => null);
    }
    const thumb = (game, id) => picture(game, id, 'jpg');
    // Кадр целиком; у моментов до снимков его нет — маленький
    const shotFile = async (game, id) => (await picture(game, id, 'full.jpg')) || thumb(game, id);

    // Свои моменты (с сейвом) — до MAX_MARKS; перемотка и кадры без состояния в этот счёт не входят
    const ownCount = async (game) => (await list(game)).filter((m) => m.kind === 'mark' && m.save).length;
    const shotCount = async (game) => (await list(game)).filter((m) => m.kind === 'shot').length;

    // Прореживание точек: стираем сразу — их ставила сама игра, это не то, что человек сохранил. В _tree они остаются
    // предками: путь к нынешнему состоянию через них не рвётся
    async function thin(game) {
        // Закреплённые прореживание не трогает: ни окна, ни MAX_AUTO их не касаются
        // Старые системные (legacy) на диске — моменты: в счёт SMALL_KEEP они не идут, иначе вытеснили бы свежие точки
        const autos = (await list(game)).filter((m) => m.kind === 'auto' && !m.pin && !m.legacy);
        const doomed = [];
        for (const [why, keep] of Object.entries(SMALL_KEEP)) doomed.push(...autos.filter((m) => m.why === why).slice(keep));
        const lines = new Map();
        for (const m of autos.filter((x) => !SMALL_KEEP[x.why])) lines.set(m.line, [...(lines.get(m.line) || []), m]);
        const t = clock();
        const kept = [];
        for (const points of lines.values()) {
            const best = new Map();
            // Новые — первыми: при равной важности в окне остаётся самая свежая
            for (const m of points) {
                const step = THIN.find(([upTo]) => t - m.at < upTo)[1];
                if (!step) { kept.push(m); continue; }
                const key = `${step}:${Math.floor(m.at / step)}`;
                const have = best.get(key);
                if (have && (PRIORITY[m.why] || 0) <= (PRIORITY[have.why] || 0)) { doomed.push(m); continue; }
                if (have) doomed.push(have);
                best.set(key, m);
            }
            kept.push(...best.values());
        }
        doomed.push(...kept.sort((a, b) => b.at - a.at).slice(MAX_AUTO));
        for (const m of doomed) {
            // Пока решали, её сделали моментом («Оставить») — её больше не трогаем
            const now = await readMeta(game, m.id);
            if (now?.kind !== 'auto' || now.pin) continue;
            for (const ext of FILES) await fsp.rm(fileOf(game, m.id, ext), { force: true });
        }
    }

    // Та же игра, то же прохождение, предыдущая точка истории моложе MERGE_MS — новая с ней одна: остаётся прежняя
    // (из неё сыграется и то, что было следом), подпись — у более важной, причины — обе
    async function merge(game, line, why, label) {
        if (!line || !PRIORITY[why]) return null;
        const prev = (await list(game)).find((m) => m.kind === 'auto' && PRIORITY[m.why] && m.line === line);
        if (!prev || clock() - prev.at >= MERGE_MS) return null;
        const meta = await readMeta(game, prev.id);
        if (!meta) return null;
        const { id: _, ...rest } = meta;
        const also = [...new Set([...(rest.also || []), rest.why, why].filter(Boolean))];
        // У закреплённой точки подпись и причина не меняются: по ним pinNow узнаёт повтор того же места
        const upgrade = !rest.pin && (PRIORITY[why] || 0) > (PRIORITY[rest.why] || 0);
        // pin прежней точки остаётся в rest; если закреплять придётся новую (pinNow сразу после), она придёт сюда же
        await writeAtomic(fileOf(game, prev.id, 'json'), JSON.stringify({ ...rest, also, ...(upgrade ? { why, label: clean(label, LABEL_MAX) || rest.label, ask: rest.ask ?? rest.label } : {}) }));
        return prev.id;
    }

    // value — строка сейва (у снимка без сейва — нет); thumb — кадр для списков, shot — целиком (data:image/jpeg;base64,…,
    // необязательно); kind, why — что это и почему (см. выше); playtime — время игры, с. id — какой дала игра (он уже в
    // сейве: следующие точки пойдут от него), parent — предок, line — прохождение. Ответ — { id }, { id, merged } (точка
    // слита с предыдущей — её id) или { error }
    function create(game, body = {}) {
        return validGame(game) ? queued(game, () => createNow(game, body)) : Promise.resolve({ error: 'bad-value' });
    }
    async function createNow(game, { label, map, value: data, thumb: small, shot: big, kind = 'mark', why = '', playtime = 0, id: wanted, parent, line, mid, who, whoSrc } = {}) {
        if (!KINDS.includes(kind)) return { error: 'bad-value' };
        const saved = typeof data === 'string' && data.length > 0;
        if ((kind !== 'shot' && !saved) || (saved && data.length > MAX_VALUE)) return { error: 'bad-value' };
        const jpg = jpegOf(small, MAX_THUMB);
        const full = kind === 'auto' ? null : jpegOf(big, MAX_SHOT);
        if (kind === 'shot' && !full && !jpg) return { error: 'bad-value' };
        if (kind === 'mark' && (await ownCount(game)) >= MAX_MARKS) return { error: 'too-many' };
        if (kind === 'shot' && (await shotCount(game)) >= MAX_SHOTS) return { error: 'too-many' };
        const now = clock();
        const taken = validId(wanted) && (await fsp.access(fileOf(game, wanted, 'json')).then(() => true, () => false));
        const id = validId(wanted) && !taken ? String(wanted) : `${now.toString(36)}${crypto.randomBytes(3).toString('hex')}`;
        const from = validId(parent) && parent !== id ? String(parent) : '';
        const run = validId(line) ? String(line) : '';
        await fsp.mkdir(dirOf(game), { recursive: true });
        // Предки не читаются (права, диск) — ошибка до записи файлов, а не точка без пути и без прореживания
        if (saved) await readTree(game, { repair: true });
        if (kind === 'auto') {
            const into = await merge(game, run, why, label);
            if (into) {
                await linkTree(game, id, into);
                return { id: into, merged: true };
            }
        }
        if (saved) await writeAtomic(fileOf(game, id, 'save.gz'), await gzip(Buffer.from(data, 'utf8')));
        if (jpg) await writeAtomic(fileOf(game, id, 'jpg'), jpg);
        if (full) await writeAtomic(fileOf(game, id, 'full.jpg'), full);
        // Состояние героини в этот миг (heroineStats.js): только у моментов — точек перемотки много, а разбирать каждую дорого
        const stats = kind === 'mark' && saved ? await statsOf(game, data).catch(() => []) : [];
        // Описание — последним: по нему момент виден в списке, а без сейва и кадров его не должно быть
        await writeAtomic(fileOf(game, id, 'json'), JSON.stringify({
            ...(stats.length ? { stats } : {}),
            kind, why: WHY.includes(why) ? why : '', label: clean(label, LABEL_MAX), map: clean(map, 80), at: now,
            thumb: !!jpg, full: !!full, save: saved, playtime: Math.max(0, Math.floor(Number(playtime) || 0)), line: run, parent: from,
            // Кто говорил в этот миг (окно имени, «Кто есть кто» игры): ключ человека и его написание — «Ваши моменты с ней» на её странице.
            // Ключ меняется (склейка, новая версия прохода) — окно свяжет по прежним ключам (ids) или по написанию. Кривое — не пишем
            ...(typeof who === 'string' && WHO.test(who) ? { who, ...(typeof whoSrc === 'string' && clean(whoSrc, WHO_SRC_MAX) ? { whoSrc: clean(whoSrc, WHO_SRC_MAX) } : {}) } : {}),
            // «Где вышли» посреди сцены — с версией игры (rev — только от сервера, не из тела)
            ...(kind === 'auto' && why === 'exit' && mid === true ? { mid: true, rev: String(await revOf(game).catch(() => '')) } : {}),
        }));
        if (saved) await linkTree(game, id, from);
        if (kind === 'auto') await thin(game);
        return { id };
    }

    // Путь к нынешнему состоянию: from — последняя точка его истории (из сейва игры); живые точки этого пути, от новой
    // к старой. Ветки, от которых перемотали, сюда не попадают: их точки — не предки
    async function trail(game, from) {
        if (!valid(game, from)) return [];
        const tree = await readTree(game);
        const alive = new Set((await list(game)).filter((m) => m.save).map((m) => m.id));
        const out = [];
        const seen = new Set();
        for (let cur = String(from); cur && !seen.has(cur) && seen.size < 10000; cur = tree[cur]) {
            seen.add(cur);
            if (alive.has(cur)) out.push(cur);
        }
        return out;
    }

    // Что ответили на выбор после точки «перед выбором» — плёнка покажет его у точки
    // cancel — отказались выбирать (слово — на языке, на котором покажут)
    // Правки описания — в той же очереди, что запись и прореживание: «Оставить» посреди прореживания не потеряет точку,
    // ответ на выбор и слияние не затрут друг друга
    const inQueue = (fn, bad) => (game, ...args) => (validGame(game) ? queued(game, () => fn(game, ...args)) : Promise.resolve(bad));
    async function setAnswerNow(game, id, answer, cancel = false) {
        if (!valid(game, id)) return false;
        const meta = await readMeta(game, id);
        if (!meta || (meta.why !== 'choice' && !(meta.also || []).includes('choice'))) return false;
        const { id: _, answer: __, cancel: ___, ...rest } = meta;
        await writeAtomic(fileOf(game, id, 'json'), JSON.stringify({ ...rest, ...(cancel ? { cancel: true } : { answer: clean(answer, 80) }) }));
        // Пока писали, новая точка вытеснила эту (trimAuto стёр сейв) — описание без сейва не оставляем
        if (!(await value(game, id).catch(() => null))) {
            await fsp.rm(fileOf(game, id, 'json'), { force: true });
            return false;
        }
        return true;
    }

    // «Оставить» точку перемотки — станет моментом и не сменится новой
    async function keepNow(game, id) {
        if (!valid(game, id)) return { error: 'bad-mark' };
        const meta = await readMeta(game, id);
        if (!meta) return { error: 'not-found' };
        // Оставленная точка — момент человека (own): иначе подпись из SYS_LABELS снова сделала бы её «старой системной»
        if (meta.kind !== 'auto' && !isLegacy(meta)) return { id };
        if ((await ownCount(game)) >= MAX_MARKS) return { error: 'too-many' };
        const { id: _, ...rest } = meta;
        await writeAtomic(fileOf(game, id, 'json'), JSON.stringify({ ...rest, kind: 'mark', pin: undefined, own: true }));
        // Пока писали, новая точка вытеснила эту (trimAuto стёр сейв) — описание без сейва не оставляем
        if (!(await value(game, id).catch(() => null))) {
            await fsp.rm(fileOf(game, id, 'json'), { force: true });
            return { error: 'not-found' };
        }
        return { id };
    }

    // Закрепить точку перемотки: перед необратимым выбором или концовкой. Дубль (то же прохождение, та же подпись)
    // заменяет прежнюю — она снова обычная; сверх PIN_MAX самая старая теряет защиту, но не стирается сразу.
    // Ответ — { id } или { error }
    async function pinNow(game, id) {
        if (!valid(game, id)) return { error: 'bad-mark' };
        const meta = await readMeta(game, id);
        if (!meta || !(await value(game, id).catch(() => null))) return { error: 'not-found' };
        if (meta.kind !== 'auto') return { id };
        const { id: _, ...rest } = meta;
        if (!rest.pin) await writeAtomic(fileOf(game, id, 'json'), JSON.stringify({ ...rest, pin: true }));
        const pinned = (await list(game)).filter((m) => m.kind === 'auto' && m.pin && m.id !== id);
        const unpin = async (m) => {
            const old = await readMeta(game, m.id);
            if (!old?.pin) return;
            const { id: __, pin: ___, ...other } = old;
            await writeAtomic(fileOf(game, m.id, 'json'), JSON.stringify(other));
        };
        // Место — прохождение и подпись, какой точка была до слияния с более важной (ask): иначе повтор не узнать.
        // Новые — первыми: list() уже по времени
        const spot = (x) => `${x.line || ''}\n${x.ask ?? x.label ?? ''}`;
        const mine = spot(rest);
        const same = [];
        const left = [];
        for (const m of pinned) {
            const old = await readMeta(game, m.id);
            (rest.line && (rest.ask ?? rest.label) && old && spot(old) === mine ? same : left).push(m);
        }
        for (const m of same) await unpin(m);
        for (const m of left.slice(PIN_MAX - 1)) await unpin(m);
        return { id };
    }

    // Развилка: копия точки перед выбором (сейв и маленький кадр) под новым id. Старая развилка этого вопроса уходит, но
    // не раньше, чем новая готова. Свежая (моложе FORK_FRESH_MS) остаётся. Ответ — { id } | { id, kept } | { error }
    const forkFile = (game) => path.join(dirOf(game), '_forks.json');
    // Не прочитался (права, диск) — ошибка: запись поверх осиротила бы файлы прежних развилок. Битый — в сторону
    // (_forks.broken-<время>.json), как _tree; repair — только в очереди записи. Ключи — без прототипа: вопрос «__proto__» не особый
    const readForks = async (game, { repair = false } = {}) => {
        const idx = Object.create(null);
        let text;
        try { text = await fsp.readFile(forkFile(game), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return idx; throw e; }
        try {
            const data = JSON.parse(text);
            if (data && typeof data === 'object' && !Array.isArray(data)) return Object.assign(idx, data);
        } catch { /* ниже */ }
        if (repair) await fsp.rename(forkFile(game), path.join(dirOf(game), `_forks.broken-${Date.now()}.json`)).catch(() => {});
        return idx;
    };
    const dropFork = async (game, id) => { for (const ext of FILES) await fsp.rm(fileOf(game, id, ext), { force: true }); };
    async function pinForkNow(game, id, key) {
        const k = clean(key, 80);
        if (!valid(game, id) || !k) return { error: 'bad-mark' };
        const idx = await readForks(game, { repair: true });
        const cur = idx[k];
        if (cur && clock() - cur.at < FORK_FRESH_MS && (await value(game, cur.id).catch(() => null))) return { id: cur.id, kept: true };
        const meta = await readMeta(game, id);
        if (!meta || !(await value(game, id).catch(() => null))) return { error: 'not-found' };
        const now = clock();
        const copy = `${now.toString(36)}${crypto.randomBytes(3).toString('hex')}`;
        // Копия не вышла (диск) — недоделанное стираем, а прежняя развилка этого вопроса остаётся: её убирают только после новой
        let size = 0;
        try {
            for (const ext of ['save.gz', 'save', 'jpg']) {
                try { await fsp.copyFile(fileOf(game, id, ext), fileOf(game, copy, ext)); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
                size += (await fsp.stat(fileOf(game, copy, ext))).size;
            }
            if (!(await value(game, copy))) throw new Error('fork copy has no save');
            // Описание — последним, как у точки: без сейва развилки не должно быть
            const { id: _, pin: __, also: ___, ...rest } = meta;
            await writeAtomic(fileOf(game, copy, 'json'), JSON.stringify({ ...rest, kind: 'fork', fork: k, at: now }));
        } catch (e) {
            await dropFork(game, copy);
            return { error: 'copy-failed' };
        }
        idx[k] = { id: copy, at: now, size };
        // Новые — первыми: сверх числа и сверх байтов на игру уходят самые старые (это не моменты человека, их можно стереть);
        // свежая остаётся всегда
        const old = cur ? [cur.id] : [];
        let bytes = 0;
        let n = 0;
        for (const [oldKey, f] of Object.entries(idx).sort((a, b) => b[1].at - a[1].at)) {
            bytes += Number(f.size) || 0;
            if (++n > 1 && (n > MAX_FORKS || bytes > MAX_FORK_BYTES)) { old.push(f.id); delete idx[oldKey]; }
        }
        await writeAtomic(forkFile(game), JSON.stringify(idx));
        for (const gone of old) await dropFork(game, gone);
        return { id: copy };
    }
    // Живые развилки: вопрос → id (нет файла сейва — развилки нет). withLine — вопрос → { id, line }: прохождение точки,
    // чтобы кнопка «Попробовать другой ответ» честно сказала, какое прохождение откроет
    async function forks(game, { withLine = false } = {}) {
        if (!validGame(game)) return {};
        const out = Object.create(null);
        for (const [k, f] of Object.entries(await readForks(game))) {
            if (!(validId(f?.id) && (await value(game, f.id).catch(() => null)))) continue;
            out[k] = withLine ? { id: f.id, line: (await readMeta(game, f.id))?.line || '' } : f.id;
        }
        return out;
    }

    async function renameNow(game, id, label) {
        if (!valid(game, id)) return false;
        const meta = await readMeta(game, id);
        if (!meta) return false;
        const { id: _, ...rest } = meta;
        // Подписал человек — значит момент его (own), даже если подпись совпала с системной; точку перемотки подпись не трогает
        await writeAtomic(fileOf(game, id, 'json'), JSON.stringify({ ...rest, label: clean(label, LABEL_MAX), ...(meta.kind === 'mark' || !meta.kind ? { own: true } : {}) }));
        return true;
    }

    // В .deleted/ на 30 дней; старше — стираем при следующем удалении
    async function removeNow(game, id) {
        const meta = !valid(game, id) ? null : await readMeta(game, id);
        if (!meta) return false;
        // Закреплённую не убрать: она «не удаляется» — отказ отличается от «нет такой» (маршрут отвечает 409)
        if (meta.pin && meta.kind === 'auto') return 'pinned';
        const trash = path.join(dirOf(game), '.deleted');
        await fsp.mkdir(trash, { recursive: true });
        const now = Date.now();
        for (const ext of FILES) {
            await fsp.rename(fileOf(game, id, ext), path.join(trash, `${id}.${ext}`)).catch(() => {});
        }
        // Время удаления — время файла описания в .deleted
        const when = new Date(now);
        await fsp.utimes(path.join(trash, `${id}.json`), when, when).catch(() => {});
        for (const name of await fsp.readdir(trash).catch(() => [])) {
            if (!name.endsWith('.json')) continue;
            const st = await fsp.stat(path.join(trash, name)).catch(() => null);
            if (!st || now - st.mtimeMs < KEEP_DELETED_MS) continue;
            const old = name.slice(0, -5);
            for (const ext of FILES) await fsp.rm(path.join(trash, `${old}.${ext}`), { force: true });
        }
        return true;
    }

    // Вернуть из .deleted: живой момент под этим id (taken), лимит (too-many), старше 30 дней или нет такого (not-found).
    // Описание — последним, как в createNow: без сейва и кадров момента в списке быть не должно
    async function restoreNow(game, id, counts) {
        if (!valid(game, id)) return { error: 'not-found' };
        const trash = path.join(dirOf(game), '.deleted');
        const st = await fsp.stat(path.join(trash, `${id}.json`)).catch(() => null);
        if (!st || clock() - st.mtimeMs >= KEEP_DELETED_MS) return { error: 'not-found' };
        if (await fsp.access(fileOf(game, id, 'json')).then(() => true, () => false)) return { error: 'taken' };
        let meta = null;
        try { meta = JSON.parse(await fsp.readFile(path.join(trash, `${id}.json`), 'utf8')); } catch { /* ниже */ }
        if (!meta || typeof meta !== 'object') return { error: 'not-found' };
        // counts — счёт моментов и кадров, посчитанный один раз на пачку (restoreMany): list() на каждый id слишком долог
        const kindOf = meta.kind === 'shot' ? 'shots' : meta.kind !== 'auto' && !isLegacy(meta) ? 'marks' : null;
        if (kindOf) {
            const have = counts ? counts[kindOf] : await (kindOf === 'shots' ? shotCount(game) : ownCount(game));
            if (have >= (kindOf === 'shots' ? MAX_SHOTS : MAX_MARKS)) return { error: 'too-many' };
        }
        for (const ext of FILES.filter((e) => e !== 'json')) {
            await fsp.rename(path.join(trash, `${id}.${ext}`), fileOf(game, id, ext)).catch(() => {});
        }
        await fsp.rename(path.join(trash, `${id}.json`), fileOf(game, id, 'json'));
        if (counts && kindOf) counts[kindOf]++;
        return { id };
    }
    // Несколько сразу — одним заходом в очередь игры. Закреплённые и несуществующие в removed не попадают
    const removeMany = (game, ids) => (validGame(game) ? queued(game, async () => {
        const removed = [];
        for (const id of ids) if ((await removeNow(game, id)) === true) removed.push(id);
        return removed;
    }) : Promise.resolve([]));
    const restoreMany = (game, ids) => (validGame(game) ? queued(game, async () => {
        const restored = [];
        const failed = [];
        const all = await list(game);
        const counts = { marks: all.filter((m) => m.kind === 'mark' && m.save).length, shots: all.filter((m) => m.kind === 'shot').length };
        for (const id of ids) {
            const r = await restoreNow(game, id, counts);
            if (r.error) failed.push({ id, error: r.error }); else restored.push(id);
        }
        return { restored, failed };
    }) : Promise.resolve({ restored: [], failed: [] }));

    const pin = inQueue(pinNow, { error: 'bad-mark' });
    const keep = inQueue(keepNow, { error: 'bad-mark' });
    const setAnswer = inQueue(setAnswerNow, false);
    const pinFork = inQueue(pinForkNow, { error: 'bad-mark' });
    const rename = inQueue(renameNow, false);
    const remove = inQueue(removeNow, false);
    const restore = inQueue(restoreNow, { error: 'not-found' });
    return { removeMany, restoreMany, restore, list, value, thumb, shot: shotFile, create, keep, pin, pinFork, forks, setAnswer, rename, remove, trail, validId };
}

// Версия игры для revOf — inode её папки: обновление и патч кладут папку заново (два переименования, services/uploads.js
// swapIn), inode новый; включение перевода папку не трогает. Папки нет — ''
const folderRev = (gamesDir) => (game) => fsp.stat(path.join(gamesDir, String(game))).then((s) => String(s.ino), () => '');

// Прохождения живых точек (и развилок) для раскладки старого «Пути» (utils/runs.js layoutOld): только чтение, .deleted не трогаем.
// → { meta: Map<id, { line, at, playtime, parent }>, tree: { id: родитель } }
async function readPointLines(savesDir, game) {
    const dir = path.join(savesDir, '.marks', String(game));
    const meta = new Map();
    for (const name of await fsp.readdir(dir).catch(() => [])) {
        const id = name.endsWith('.json') ? name.slice(0, -5) : '';
        if (!ID.test(id)) continue;
        try {
            const m = JSON.parse(await fsp.readFile(path.join(dir, name), 'utf8'));
            if (m && typeof m === 'object') meta.set(id, { line: String(m.line || ''), at: Number(m.at) || 0, playtime: Number(m.playtime) || 0, parent: String(m.parent || '') });
        } catch { /* битое описание — точки нет */ }
    }
    let tree = {};
    try {
        const t = JSON.parse(await fsp.readFile(path.join(dir, '_tree.json'), 'utf8'));
        if (t && typeof t === 'object' && !Array.isArray(t)) tree = t;
    } catch { /* путей нет */ }
    return { meta, tree };
}

module.exports = { createMarkStore, folderRev, readPointLines, MAX_MARKS, MAX_SHOTS, MAX_AUTO, PIN_MAX, SMALL_KEEP, MAX_FORKS, MAX_FORK_BYTES };
