// «Кто есть кто»: то, что вкладка показывает на языке игры, — переводом сам, в фоне, один раз на игру и язык. Это места (карты, где
// говорят, сцены галереи, места из «Как открыть»), имена переключателей, переменных и предметов в условиях «Как открыть» / «Дальше с
// ней» и названия «Её чисел». Сначала бесплатное — тем же кодом, что показывает окно (people.placeNamer, uiWords, подписи читов, «Слова
// игры»); остаток — той службе, что переводит игры (translate.pickEngine), с именами людей «Кто есть кто». Итог — в общую таблицу
// translations: её читают и окно (uiWords), и сама игра (словарь перевода, displayName карты), так одно название в игре и в окне.
// Очередь одна на сервер, одна игра за раз, с паузой после игры, где была работа. Платит владелец: нейросеть — из дневного предела
// «Кто есть кто» (people_daily_cents, не больше половины: вторая — коротким описаниям людей, peopleNotes), DeepL и прочие — не больше
// dailyChars знаков в сутки и не дальше 60 % месячного лимита службы (перевод игр не должен упереться в лимит из-за фона); своя модель
// денег не стоит, но держит машину — тоже под dailyChars. Ключа нет — ничего не собираем и не шлём: окно показывает как в игре
const crypto = require('crypto');
const fsp = require('fs').promises;
const path = require('path');
const dbService = require('../db/database.js');
const llm = require('./llm.js');
const spend = require('./spend.js');
const notes = require('./peopleNotes.js');
const { inside } = require('./termstore.js');
const { option } = require('../utils/options.js');
const { decodeEntities } = require('../utils/html.js');
const { lineTerm } = require('../utils/terms.js');
const { uiWords, GROUP, LEAD_MARKS } = require('../utils/uiWords.js');

// people.js подключает этот файл сам — прямой require дал бы круг
const people = () => require('./people.js');
const gallery = () => require('./gallery.js');
const sceneUnlock = () => require('./sceneUnlock.js');

// 1 — первая сборка. Новая версия — все игры соберут набор заново, но платят только за строки, которых ещё нет в translations
const TL_VERSION = 1;
const LANGS = ['ru', 'en', 'de'];
// Перевод условия длиннее — не годится (окно показывает его в строке «Нужно…»); у места — 60: столько оставляет placeName
const TEXT_MAX = 80;
const PLACE_MAX = 60;
// Языки людей для прогрева: кого видели за столько дней (settings.people_langs)
const LANG_DAYS = 30;
const LANG_EVERY = 3600e3;
const QUEUE_MAX = 1000;
// Строк в запросе к DeepL и остальным (у DeepL предел 50, как в storeDesc); у нейросети — её пачка (llm.BATCH)
const LINES = 40;
const LLM_PIECES = llm.BATCH.pieces;
// Доля дневного предела «Кто есть кто» в центах, что берёт перевод, и доля месячного лимита службы со знаками, дальше которой не идём
const CENTS_SHARE = 0.5;
const MONTH_SHARE = 0.6;
// Лимит DeepL Free, пока /v2/usage его не назвал (tl_limit_deepl)
const DEEPL_FREE = 500000;
const MONTHLY = new Set(['deepl', 'microsoft', 'google']);
const CHARS_KEEP_DAYS = 7;
const MEMO = 2000;
const SETS_MEMO = 16;
// Подставляют тесты: пауза 0, свой час повтора и предел знаков
const tuning = { pauseMs: 5000, retryMs: 3600e3, dailyChars: 20000 };

// Подсказка нейросети на кусок и подсказка DeepL на пачку (context знаками не оплачивается): что это за строка
const HINTS = {
    place: 'Name of a place or map in a video game; keep it short',
    flag: 'Name of a story switch or variable in a video game, shown to the player as a condition; keep it short',
    item: 'Name of an item in a video game, shown to the player as a condition; keep it short',
    stat: "Name of a character's stat in a video game; keep it short",
};
const CONTEXT = {
    place: 'Names of places and maps in a video game',
    flag: 'Names of story flags in a video game',
    item: 'Names of items in a video game',
    stat: 'Names of character stats in a video game',
};

const asArray = (v) => (Array.isArray(v) ? v : []);
const keyOf = (id, lang) => `${lang}\n${id}`;
const markKey = (id, lang) => `people_tl_${lang}_${id}`;
const sha = (v) => crypto.createHash('sha1').update(JSON.stringify(v)).digest('hex').slice(0, 20);
const parseJson = (s, def) => { try { const v = JSON.parse(s || ''); return v && typeof v === 'object' ? v : def; } catch { return def; } };
const dayOf = (now) => new Date(now).toISOString().slice(0, 10);
const nextDay = (now) => { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1); };
const remember = (map, k, v, max) => { map.delete(k); if (map.size >= max) map.delete(map.keys().next().value); map.set(k, v); return v; };
const db = () => dbService.get();

// ---- Чистые правила ---------------------------------------------------------------------------------------------------

const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u;
const KANA = /[\p{sc=Hiragana}\p{sc=Katakana}]/u;
const CYR = /\p{sc=Cyrillic}/u;
const LAT = /\p{sc=Latin}/u;

// Метка автора, а не слово для человека: только ASCII и «_» внутри, всё большими буквами и цифрами или короткая с цифрой
// («SW_SCENE», «flag01», «EV_A3»). То же правило, что отсеяло 152 строки в замере. Только у условий: у мест «Inn 2F»
// и «House 1» — настоящие названия
const codeLike = (s) => {
    const t = String(s || '');
    return /^[\x20-\x7e]+$/.test(t) && (t.includes('_') || /^[A-Z0-9 \-.]+$/.test(t) || (/\d/.test(t) && t.length <= 12 && !/[a-z]{3,}\s+[a-z]{3,}/i.test(t)));
};

// Не прочтёт ли человек строку сам: решаем по строке, а не по игре — японские имена карт в «русской» игре он тоже не прочтёт.
// Иероглифы и кана — всегда; кириллица — если он читает не по-русски; латиница — если не по-английски и игра не на его языке
// (main — games.text_lang.main). flag — имя условия: метка автора (codeLike) переводом не станет
function needsTl(s, lang, main = '', { flag = false } = {}) {
    const t = String(s || '');
    if (!/\p{L}/u.test(t)) return false;
    if (CJK.test(t)) return true;
    if (CYR.test(t)) return lang !== 'ru';
    if (LAT.test(t)) return lang !== 'en' && main !== lang && !(flag && codeLike(t));
    return false;
}

// Что уходит в службу вместо имени условия: без номера и значков впереди («⑦－シュンが道に迷い中» — «シュンが道に迷い中», «【5】湖畔夜话»,
// «16_1_Bath»), \N[n] — имя героя, как его пишет «Кто есть кто» (heroName), коды окна — прочь. Ключ записи — имя целиком, как в
// System.json: так его находит uiWords. Номер, слитый со словом («27ループ»), — смысл, он остаётся. Без букв после снятия — строка целиком
const CIRCLED = /^[\u2776-\u277f\u2780-\u2793][\s\-_.:・、)]*/u;
// Номер берётся целиком (опережающая проверка не отступает): иначе у «③－４終了» («3-4終了» после NFKC) снялось бы «3-», и в службу ушло
// бы «4終了» — «4-й конец» вместо «3-4 пройдено». Номер без разделителя за ним — часть слова, его не снимаем
const NUMBER = /^(?=(\d{1,6}(?:[-_.]\d{1,4})*))\1[\s\-_.:・、)]+/u;
// Разделитель, что остался впереди после ярлыка с номером («[EV]13-3-3_…»: ярлык GROUP забирает «[EV]13»)
const LEAD_SEP = /^[\-_.:・、)]+/u;
function bare(s, heroName = () => '') {
    const full = String(s || '').replace(/\\N\[(\d+)\]/gi, (m, n) => heroName(Number(n)) || '')
        .replace(/\\[A-Za-z_]+\[[^\]]*\]/g, '').replace(/\\[{}!.|^<>$]/g, '').normalize('NFKC').replace(/\s+/g, ' ').trim();
    let t = full;
    for (let prev = ''; prev !== t;) {
        prev = t;
        t = t.replace(GROUP, '').replace(LEAD_MARKS, '').replace(LEAD_SEP, '').replace(CIRCLED, '').replace(NUMBER, '').trim();
    }
    return /\p{L}/u.test(t) ? t : full;
}

// Имя человека в строке — для спойлеров (people.spoilerOf): латиница и кириллица — целым словом (у русского имени ещё и с окончанием:
// «Миры» у «Мира»), иероглифы и кана — внутри, но не из середины другого слова катаканой (termstore.inside: «アン» не в «アンナ»)
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function nameHit(text, name) {
    const t = String(text || '').normalize('NFKC');
    const n = String(name || '').normalize('NFKC').trim();
    if ([...n].length < 2 || !/\p{L}/u.test(n) || !t) return false;
    if (CJK.test(n)) return inside(t, n);
    if (new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(n)}(?![\\p{L}\\p{N}])`, 'iu').test(t)) return true;
    return CYR.test(n) && [...n].length >= 4 && new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(n.slice(0, -1))}\\p{L}{0,3}(?![\\p{L}\\p{N}])`, 'iu').test(t);
}

// Где имя стоит само по себе — только там DeepL получает вместо него метку: короткое «マリ» внутри «マリンの浜» резало бы слово, и служба
// переводила бы обломок. Имя каной — от 3 знаков и без катаканы и «ー» рядом; с иероглифом на краю — без иероглифа рядом с этим краем;
// латиница и кириллица — целым словом
const KATA_CH = /[\p{sc=Katakana}ー]/u;
const HAN_CH = /\p{sc=Han}/u;
const WORD_CH = /[\p{L}\p{N}]/u;
function nameSpans(text, name) {
    const out = [];
    const len = [...name].length;
    const kana = /^[\p{sc=Hiragana}\p{sc=Katakana}ー]+$/u.test(name);
    if (len < 2 || (kana && len < 3)) return out;
    const word = !CJK.test(name);
    const chars = [...name];
    for (let i = text.indexOf(name); i >= 0; i = text.indexOf(name, i + 1)) {
        const before = [...text.slice(0, i)].pop() || '';
        const after = [...text.slice(i + name.length)][0] || '';
        if (word ? WORD_CH.test(before) || WORD_CH.test(after)
            : kana ? KATA_CH.test(before) || KATA_CH.test(after)
                : (HAN_CH.test(chars[0]) && HAN_CH.test(before)) || (HAN_CH.test(chars[len - 1]) && HAN_CH.test(after))) continue;
        out.push(i);
    }
    return out;
}
// Имена — метками <x i="N"/> (DeepL их не трогает: ignore_tags), длинные первыми; глоссарий DeepL в фоне не заводим: при отказе
// createGlossary стёр бы глоссарий идущего перевода игры. → { text, names: [имя на языке по номеру метки] }
const PH = /\uE000(\d+)\uE001/g;
function markNames(text, names) {
    const used = [];
    let t = text;
    for (const [src, name] of names) {
        const at = nameSpans(t, src);
        if (!at.length) continue;
        let k = used.indexOf(name);
        if (k < 0) { k = used.length; used.push(name); }
        for (const i of at.reverse()) t = `${t.slice(0, i)}\uE000${k}\uE001${t.slice(i + src.length)}`;
    }
    const esc = t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(PH, '<x i="$1"/>');
    return { text: esc, names: used };
}
// Метка в ответе — тем же разбором, что gametext.restore: DeepL и LibreTranslate отдают <x i="0"/>, Google и Microsoft закрывают её
// отдельным тегом (<x i="0"></x>), пробелы внутри — как придётся. Метки не те, что ушли (потерялась, лишняя, другой номер), — это сбой
// разметки, а не плохой перевод: null, и send спросит кусок ещё раз без меток. Иначе строка навсегда ушла бы в tried
const TAG = /<x\s+i\s*=\s*"(\d+)"\s*\/?>(?:\s*<\/x>)?/g;
const tagsOf = (s) => [...s.matchAll(TAG)].map((x) => x[1]).sort().join();
function unmark(out, m) {
    const s = decodeEntities(String(out ?? ''));
    if (tagsOf(s) !== tagsOf(m.text)) return null;
    const t = s.replace(TAG, (x, k) => m.names[Number(k)] ?? '');
    return /<\/?x\b/.test(t) ? null : t;
}

// Вид письма в ответе — как llm.verdict у нейросети (у DeepL и остальных его никто не проверяет): ни иероглифов, ни каны; по-русски —
// не одна латиница; по-английски и по-немецки — без кириллицы, если её не было в оригинале
function scriptOk(orig, out, lang) {
    if (CJK.test(out)) return false;
    if (lang === 'ru') return !(/[A-Za-z]{3,}/.test(out) && !CYR.test(out));
    return !(CYR.test(out) && !CYR.test(orig));
}
// Годен ли ответ: буквы есть, не тот же текст, вид письма, длина. Место — ещё и так, как его покажет окно (people.cleanPlace: «Contest
// Hall» у читателя en окно отбросит как служебную карту) — иначе запись лежала бы непоказанной. → текст или ''
function answerOf(piece, raw, lang) {
    const t = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (!/\p{L}/u.test(t) || t === piece.text || t.normalize('NFKC') === piece.text.normalize('NFKC') || !scriptOk(piece.text, t, lang)) return '';
    if (piece.kind === 'place') return t.length <= PLACE_MAX && people().cleanPlace(t) ? t : '';
    return t.length <= TEXT_MAX ? t : '';
}

// Язык оригинала для нейросети: кана — японский, иероглифы без каны — китайский у китайской игры, иначе японский
const sourceOf = (t, main) => (KANA.test(t) ? 'ja' : CJK.test(t) ? (main === 'zh' ? 'zh' : main === 'ko' ? 'ko' : 'ja') : CYR.test(t) ? 'ru' : 'en');

// ---- Состояние ------------------------------------------------------------------------------------------------------

// queue — [{ id, lang }]; queued — те же ключи и то, что идёт сейчас (одна игра и язык — один раз); failedAt — сбой: снова не раньше
// retryMs; noEngine — у языка нет службы (ключ, лимит); blocked — язык ждёт следующих суток UTC (предел дня); marks — отметки из
// settings в памяти (null — отметки нет); gen — поколение игры: forget поднимает, начатое до него дело итог выбрасывает; sets — наборы
const state = {
    queue: [], queued: new Set(), running: null, working: false, drain: null, stopped: false,
    failedAt: new Map(), noEngine: new Map(), blocked: new Map(), marks: new Map(), gen: new Map(), sets: new Map(), keys: new Map(),
    langs: null, wake: null, timer: null,
};
const genOf = (id) => state.gen.get(id) || 0;

// ---- Отметка, набор, языки --------------------------------------------------------------------------------------------

async function markOf(id, lang) {
    const k = keyOf(id, lang);
    if (state.marks.has(k)) return state.marks.get(k);
    const row = await db().get('SELECT value FROM settings WHERE key = ?', [markKey(id, lang)]).catch(() => null);
    return remember(state.marks, k, parseJson(row?.value, null), MEMO);
}
async function writeMark(id, lang, mark) {
    await db().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [markKey(id, lang), JSON.stringify(mark)]);
    remember(state.marks, keyOf(id, lang), mark, MEMO);
}

// Отпечаток набора строк игры: версия правил, версия прохода людей (новая VERSION может поменять src и raw), отметка System.json и
// события сцен галереи. Не папка «scripts-…» оглавления: она новая при каждой сборке галереи, и вся библиотека собирала бы набор заново
// и снова слала отклонённое. Патч одних карт отметку не меняет — его ловит forget (gallery.onForget → people.dropGame)
const SCENE_EV = /^(?:m\d+e\d+p\d+|ce\d+)$/;
const sceneAlbums = (index) => asArray(index?.albums).filter((a) => a && a.script && a.kind !== 'dialogue');
// Событие сцены — так, как окно спрашивает «Как открыть» (people.uevOf, GameGallery.unlockOf): у альбома со страницей — со страницей.
// Без страницы answerOf взял бы первую со сценой, а у другой страницы условия другие
const evOfAlbum = (a) => { const ev = sceneUnlock().eventOfAlbum(a); return ev && SCENE_EV.test(a.ev || '') ? a.ev : ev; };
const scenesOfIndex = (index) => [...new Set(sceneAlbums(index).map(evOfAlbum).filter(Boolean))].sort();
const fingerprint = (w, index) => sha([TL_VERSION, w.v, w.stamp, scenesOfIndex(index)]);

const setFile = (id) => path.join(gallery().mediaDir, id, 'people-tl.json');
async function readSet(id) {
    try { return parseJson(await fsp.readFile(setFile(id), 'utf8'), null); } catch { return null; }
}
// Через временный файл, как people.json: прерванная запись не оставит половину
async function saveSet(id, set) {
    const file = setFile(id);
    const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
        await fsp.mkdir(path.dirname(file), { recursive: true });
        await fsp.writeFile(tmp, JSON.stringify(set));
        await fsp.rename(tmp, file);
    } catch (e) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw e;
    }
}

// Что «Кто есть кто» может показать на языке игры (от языка человека не зависит). Места — карты прохода с названием, кроме отладочных:
// где говорят, где сцена галереи (своя карта или карты понятных путей к общему событию — sceneUnlock.sceneMapsOf, одно правило с «Как
// открыть» и «Местами» во view: комната воспоминаний не место), что назвал «Как открыть».
// Ключ места — сырое экранное имя (raw), его же переводит сама игра (displayName): одна запись — одно название в игре и в окне; нет raw —
// src. Условия — уверенные ответы «Как открыть» по каждой сцене без сейва (unlock(…, null, null)): переключатели, переменные и предметы,
// кроме «#N» (похожие на название сцены там уже заменены номером). Числа — «Её числа» (people.statVarsOf)
async function buildSet(id, w, index) {
    const P = people();
    const SU = sceneUnlock();
    const maps = new Set(Object.entries(w.maps).filter(([, m]) => m.src && Object.keys(m.ev || {}).length).map(([n]) => Number(n)));
    const evs = scenesOfIndex(index);
    const ceMaps = await SU.sceneMapsOf(id).catch(() => null) || new Map();
    for (const ev of evs) {
        const m = /^m(\d+)e/.exec(ev);
        const ce = /^ce(\d+)$/.exec(ev);
        for (const n of m ? [Number(m[1])] : ce ? ceMaps.get(Number(ce[1])) || [] : []) maps.add(n);
    }
    const flags = new Map();
    for (const ev of evs) {
        const a = await SU.unlock(id, ev, null, null).catch(() => null);
        // Разбор игры — чтение всех карт: отдаём ход запросам между сценами
        await new Promise((done) => setImmediate(done));
        if (!a?.sure) continue;
        for (const spot of [a.at, ...asArray(a.need).flatMap((n) => asArray(n.where))]) if (Number.isInteger(spot?.id)) maps.add(spot.id);
        for (const n of asArray(a.need)) {
            if (!['sw', 'var', 'item'].includes(n.kind) || typeof n.name !== 'string' || !n.name || /^#\d+$/.test(n.name)) continue;
            const k = `${n.kind}:${n.id}`;
            if (!flags.has(k)) flags.set(k, { kind: n.kind, id: n.id, name: n.name });
        }
    }
    const places = [];
    const keys = new Set();
    for (const n of [...maps].sort((a, b) => a - b)) {
        const m = w.maps[n];
        if (!m?.src || P.DEBUG_MAP.test(m.src) || P.DEBUG_MAP.test(m.raw || '')) continue;
        const key = m.raw || m.src;
        if (keys.has(key)) continue;
        keys.add(key);
        places.push({ n, key, ...(m.raw ? { also: m.src } : {}) });
    }
    const byPerson = await P.statVarsOf(id, w, index).catch(() => new Map());
    const stats = [...new Map([...byPerson.values()].flat().map((x) => [x.v, { v: x.v, name: x.name }])).values()];
    return { places, flags: [...flags.values()], stats };
}

// Набор: с диска по отпечатку, иначе собрать и записать; одна сборка на игру (общее обещание: GET «Слов игры» и очередь — одна работа).
// tried — строки, на которые служба уже дала негодный ответ: переносятся в новый набор, пока TL_VERSION тот же, иначе оплачивались бы снова
// на каждой новой версии игры. wrote — что записали в translations (наши строки там не отличить от перевода игры): по нему можно откатить.
// → { set, built } — built: собрали заново (работа процессора, после неё пауза)
function setOf(id, w, index, fp = fingerprint(w, index)) {
    const hit = state.sets.get(id);
    if (hit && hit.key === fp) return hit.job;
    const g = genOf(id);
    const job = (async () => {
        const old = await readSet(id);
        if (old && old.key === fp) return { set: old, built: false };
        const made = await buildSet(id, w, index);
        const set = { v: TL_VERSION, key: fp, ...made, tried: old?.v === TL_VERSION ? old.tried || {} : {}, wrote: old?.wrote || {} };
        if (genOf(id) === g) await saveSet(id, set).catch((e) => console.warn(`[Кто есть кто] ${id}: набор мест и условий не записан: ${e.message}`));
        return { set, built: true };
    })();
    remember(state.sets, id, { key: fp, job }, SETS_MEMO);
    job.then(({ set }) => remember(state.keys, id, keysOf(set), SETS_MEMO), () => { if (state.sets.get(id)?.job === job) state.sets.delete(id); });
    return job;
}
const keysOf = (set) => [...new Set([...asArray(set.places).flatMap((p) => [p.key, ...(p.also ? [p.also] : [])]), ...asArray(set.flags).map((f) => f.name), ...asArray(set.stats).map((s) => s.name)])];

// Языки людей: { ru: время, de: время } (settings.people_langs). Записи ещё нет — засеять из того, на каких языках уже открывали
// «Кто есть кто» (game_people). Язык записывает только явный ?lang= маршрута (view, seen): пустой превращается в en,
// и один такой запрос (старое окно, curl) после перезапуска перевёл бы весь каталог на английский
function langsRecord() {
    if (!state.langs) {
        state.langs = (async () => {
            const row = await db().get("SELECT value FROM settings WHERE key = 'people_langs'");
            if (row) return parseJson(row.value, {});
            const rec = {};
            for (const r of await db().all('SELECT DISTINCT lang FROM game_people').catch(() => [])) if (LANGS.includes(r.lang)) rec[r.lang] = Date.now();
            await db().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['people_langs', JSON.stringify(rec)]).catch(() => {});
            return rec;
        })().catch(() => { state.langs = null; return {}; });
    }
    return state.langs;
}
async function langs(now = Date.now()) {
    const rec = await langsRecord();
    return LANGS.filter((l) => now - (Number(rec[l]) || 0) < LANG_DAYS * 86400e3);
}
// Язык человека увидели: нового в записи нет — пишем сразу, иначе не чаще раза в час
function seen(lang, now = Date.now()) {
    if (!LANGS.includes(lang)) return Promise.resolve();
    return langsRecord().then(async (rec) => {
        if (rec[lang] && now - rec[lang] < LANG_EVERY) return;
        rec[lang] = now;
        await db().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['people_langs', JSON.stringify(rec)]);
    }).catch(() => {});
}

// ---- Пределы ----------------------------------------------------------------------------------------------------------

async function charsToday(now = Date.now()) {
    const row = await db().get('SELECT value FROM settings WHERE key = ?', [`people_tl_chars_${dayOf(now)}`]).catch(() => null);
    return Number(row?.value) || 0;
}
// Одним запросом, как addUsage: два дела разом не потеряют знаки друг друга. Дни старше недели — прочь
async function addChars(n, now = Date.now()) {
    if (!(n > 0)) return;
    await db().run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + ?', [`people_tl_chars_${dayOf(now)}`, String(n), n]).catch(() => {});
    await db().run("DELETE FROM settings WHERE key >= 'people_tl_chars_' AND key < ?", [`people_tl_chars_${dayOf(now - CHARS_KEEP_DAYS * 86400e3)}`]).catch(() => {});
}
// Предел дня выбран? Нейросеть с ценой — половина people_daily_cents вместе с тем, что это дело уже потратило (строка журнала пишется в
// конце дела). Своя модель и службы со знаками — dailyChars в сутки; DeepL, Microsoft и Google — ещё и не дальше 60 % месяца
async function overLimit(engine, c, now = Date.now(), jobUsd = 0) {
    const tl = people().translate();
    if (engine === 'llm' && c && !llm.isLocal(c.base)) {
        return ((await notes.spentToday(now)) + jobUsd) * 100 >= option('people_daily_cents') * CENTS_SHARE;
    }
    if ((await charsToday(now)) >= tuning.dailyChars) return true;
    if (MONTHLY.has(engine)) {
        let limit = engine === 'deepl' ? (Number(await Promise.resolve(tl.deeplLimit?.()).catch(() => 0)) || DEEPL_FREE) : Number(tl.FREE?.[engine]) || 0;
        let used = Number(await Promise.resolve(tl.usage?.(engine, now)).catch(() => 0)) || 0;
        // У DeepL — его собственное число (/v2/usage, бесплатно, не чаще раза в 5 минут: quota.deeplCached), как у вопроса «перевести?»:
        // ключ бывает общим у двух установок, а наш счётчик видит только свои знаки. Не max с нашим: наш считает календарный месяц, а
        // DeepL Free обновляется в свой день — после обновления фон стоял бы до 1-го числа. Не ответил — наш счёт и лимит, что он называл
        if (engine === 'deepl' && tl.quota?.deeplCached) {
            const q = await tl.quota.deeplCached().catch(() => null);
            if (q?.ok && q.limit > 0) [limit, used] = [q.limit, Number(q.used) || 0];
        }
        if (limit && used >= limit * MONTH_SHARE) return true;
    }
    return false;
}

// ---- Очередь ----------------------------------------------------------------------------------------------------------

const canRun = (lang, now = Date.now()) => !state.stopped && !(state.blocked.get(lang) > now) && !(now - (state.noEngine.get(lang) || 0) < tuning.retryMs);

// Дешёвое — всё здесь, ничего не ждёт: отметка (из памяти, иначе из settings) и отпечаток. Нет службы с ключом (ключа никто
// не вписал) — очереди нет вовсе. Сбой за последний час — не ставим. front — в начало (окно и игра открыли список людей), иначе в конец
// (прогрев, «Как открыть»). pending — только если дело может идти сейчас: очередь, что спит до следующих суток, или язык без службы окно
// 3 минуты опрашивало бы впустую. → { pending, at } — at: время отметки (0 — нет)
async function maybe(id, lang, w, index, { front = false, now = Date.now() } = {}) {
    if (!LANGS.includes(lang) || !w || !id) return { pending: false, at: 0 };
    const tl = people().translate();
    const mark = await markOf(id, lang);
    const at = Number(mark?.at) || 0;
    if (typeof tl.pickEngine !== 'function' || typeof tl.availableEngines !== 'function' || !asArray(tl.availableEngines(lang)).length) return { pending: false, at };
    if (mark?.key === fingerprint(w, index)) return { pending: false, at };
    // Проверка и место в очереди — одним куском без await: две вкладки в одну долю секунды поставят дело один раз
    const key = keyOf(id, lang);
    if (state.queued.has(key)) {
        if (front) {
            const i = state.queue.findIndex((x) => keyOf(x.id, x.lang) === key);
            if (i > 0) state.queue.unshift(...state.queue.splice(i, 1));
        }
        // Очередь могла уснуть до завтра, а сутки уже сменились: будим (идёт — ничего не делает)
        kick();
        return { pending: canRun(lang, now), at };
    }
    if (state.stopped || now - (state.failedAt.get(key) || 0) < tuning.retryMs || state.queue.length >= QUEUE_MAX) return { pending: false, at };
    state.queued.add(key);
    if (front) state.queue.unshift({ id, lang }); else state.queue.push({ id, lang });
    kick();
    return { pending: canRun(lang, now), at };
}

function kick() {
    if (state.working || state.stopped) return state.drain || Promise.resolve();
    state.working = true;
    state.drain = (async () => {
        try {
            while (!state.stopped) {
                const now = Date.now();
                const i = state.queue.findIndex((x) => !(state.blocked.get(x.lang) > now));
                if (i < 0) break;
                const [item] = state.queue.splice(i, 1);
                const key = keyOf(item.id, item.lang);
                state.running = item;
                let worked = false;
                try {
                    worked = await work(item);
                } catch (e) {
                    worked = true;
                    state.failedAt.set(key, Date.now());
                    console.warn(`[Кто есть кто] ${item.id} (${item.lang}): места и условия не перевелись: ${e.message}`);
                } finally {
                    state.running = null;
                    if (!state.queue.some((x) => keyOf(x.id, x.lang) === key)) state.queued.delete(key);
                }
                if (worked && tuning.pauseMs && !state.stopped && state.queue.length) {
                    await new Promise((done) => { state.wake = done; setTimeout(done, tuning.pauseMs).unref(); });
                }
            }
        } finally {
            state.working = false;
            // Остались только языки, что ждут следующих суток: проснуться тогда
            clearTimeout(state.timer);
            const until = Math.min(...state.queue.map((x) => state.blocked.get(x.lang) || Infinity));
            if (!state.stopped && state.queue.length && Number.isFinite(until)) {
                state.timer = setTimeout(kick, Math.max(1000, until - Date.now()));
                state.timer.unref?.();
            }
        }
    })();
    return state.drain;
}

// Тестам: очередь пуста (или ждёт следующих суток)
async function idle() {
    while (state.working) await state.drain;
}
// Сервер закрывается (people.stopWarm): паузу прерываем, новую игру не берём; начатая запись дописывается
function stop() {
    state.stopped = true;
    state.wake?.();
    clearTimeout(state.timer);
}
// Тестам: с нуля, как после запуска. Начатое дело (working, drain) доходит само: второй проход очереди рядом с ним не нужен
function reset() {
    stop();
    for (const k of ['queued', 'failedAt', 'noEngine', 'blocked', 'marks', 'gen', 'sets', 'keys']) state[k].clear();
    Object.assign(state, { queue: [], running: null, stopped: false, langs: null, wake: null, timer: null });
}

// Игру обновили или поставили патч одних карт: отметки и набор — прочь (отпечаток при патче карт тот же), tried и wrote остаются. Дело,
// что идёт сейчас, своё не допишет (поколение)
async function forget(id) {
    state.gen.set(id, genOf(id) + 1);
    state.sets.delete(id);
    state.keys.delete(id);
    for (const lang of LANGS) { state.marks.delete(keyOf(id, lang)); state.failedAt.delete(keyOf(id, lang)); }
    // Базы ещё нет (ранний запуск, тесты) — отметок там и нет
    try { await db().run(`DELETE FROM settings WHERE key IN (${LANGS.map(() => '?').join(', ')})`, LANGS.map((l) => markKey(id, l))); } catch { /* см. выше */ }
    const old = await readSet(id);
    if (old) await saveSet(id, { ...old, key: '' }).catch(() => {});
}

const pending = (id, lang) => state.queued.has(keyOf(id, lang)) && canRun(lang);

// ---- Одна игра и язык -------------------------------------------------------------------------------------------------

// Имена людей для службы: написание → имя, как в окне (people.shownNames, с правкой владельца). Пары, где написание от 2 знаков, имя
// другое, с буквами и без иероглифов; длинные первыми (метки DeepL)
const namesOf = (shown) => [...shown].filter(([src, name]) => [...src].length >= 2 && name && name !== src && /\p{L}/u.test(name) && !CJK.test(name))
        .sort((a, b) => b[0].length - a[0].length);

// Какие строки набора уже где-то есть для этого языка: в translations (не «не вышло») или в «Словах игры» — даже если окно их не
// показывает (место, что cleanPlace отбросил бы). Иначе на каждом новом отпечатке они уходили бы в службу снова, а запись не ложилась бы
async function recordsOf(id, lang, keys) {
    const out = new Set();
    for (let i = 0; i < keys.length; i += 300) {
        const part = keys.slice(i, i + 300);
        const q = part.map(() => '?').join(',');
        for (const r of await db().all(`SELECT src FROM translations WHERE lang = ? AND origin != 'failed' AND text != '' AND src IN (${q})`, [lang, ...part]).catch(() => [])) out.add(r.src);
        for (const r of await db().all(`SELECT src FROM terms WHERE lang = ? AND game IN ('', ?) AND text != '' AND src IN (${q})`, [lang, id, ...part]).catch(() => [])) out.add(r.src);
    }
    return out;
}

// Что из набора окно сейчас показывает на языке игры и чего нигде нет — проверка тем же кодом, что показывает окно. Место —
// placeNamer вернул как в игре; условие и число — нет ни правки «Слов игры», ни подписи читов (подпись сцены или служебная — строку не
// переводим совсем: окно показывает её как в игре, иначе «Сцена в кузнице пройдена» выдала бы сцену), ни перевода в uiWords.
// Одинаковый кусок у разных ключей («①－X» и «④－X») — один раз в службу. → [{ text, kind, keys }]
async function todoOf(id, lang, w, set, main, heroName) {
    const P = people();
    const tried = new Set(asArray(set.tried?.[lang]));
    const have = await recordsOf(id, lang, keysOf(set));
    const out = [];
    const places = asArray(set.places).filter((p) => w.maps[p.n]);
    if (places.length) {
        const mapIds = places.map((p) => p.n);
        const { names } = await P.namesFor(id, lang, [...new Set(mapIds.flatMap((n) => [w.maps[n].src, w.maps[n].raw].filter(Boolean)))], w);
        const row = await P.rowOf(id, lang);
        const placeAs = await P.placeNamer(id, lang, w, mapIds, names, row?.data?.places?.items || {});
        for (const p of places) {
            if (placeAs(p.n) !== w.maps[p.n].src || !needsTl(p.key, lang, main) || have.has(p.key) || tried.has(p.key)) continue;
            out.push({ key: p.key, kind: 'place', text: p.key });
        }
    }
    const conds = [...asArray(set.flags).map((f) => ({ ...f, what: f.kind === 'item' ? 'item' : 'flag' })), ...asArray(set.stats).map((s) => ({ kind: 'var', id: s.v, name: s.name, what: 'stat' }))];
    if (conds.length) {
        const labels = (await require('./cheatNames.js').state(id, lang).catch(() => null))?.labels || {};
        const asks = [...new Set(conds.map((f) => f.name).filter((s) => needsTl(s, lang, main, { flag: true })))];
        const ui = asks.length ? await uiWords(id, asks, { known: require('../utils/heroineStats.js').knownWords, partial: false, any: true, max: TEXT_MAX }).catch(() => new Map()) : new Map();
        const seen = new Set();
        for (const f of conds) {
            if (f.kind !== 'item' && labels[f.kind === 'var' ? 'v' : 's']?.[f.id]?.t) continue;
            if (seen.has(f.name) || !needsTl(f.name, lang, main, { flag: true }) || ui.get(f.name)?.[lang] || have.has(f.name) || tried.has(f.name)) continue;
            seen.add(f.name);
            out.push({ key: f.name, kind: f.what, text: bare(f.name, heroName) });
        }
    }
    const pieces = new Map();
    for (const x of out) {
        const k = `${x.kind === 'place' ? 'p' : 'c'}\n${x.text}`;
        if (pieces.has(k)) pieces.get(k).keys.push(x.key);
        else pieces.set(k, { text: x.text, kind: x.kind, keys: [x.key] });
    }
    return [...pieces.values()];
}

// Готовую запись не трогаем никогда: свой перевод, словарь и перевод игры главнее; «не вышло» перевода игры — заменяем. Писать — только
// через translate.writeMany: у него общий замок с идущим переводом игры. «Не вышло» сами не пишем: перевод игры счёл бы строку пробованной
// и не взял бы её никогда (displayName остался бы непереведённым и в игре)
const WRITE_SQL = `INSERT INTO translations (src, lang, text, engine, origin, at) VALUES (?, ?, ?, ?, 'machine', ?)
    ON CONFLICT(src, lang) DO UPDATE SET text = excluded.text, engine = excluded.engine, origin = 'machine', at = excluded.at WHERE translations.origin = 'failed'`;
// Почему кусок нейросети не вышел (llm.verdict): это ответ, и он негоден — в tried. Остальное (http, не JSON) — сбой службы
const ANSWER_FAULTS = new Set(['missing', 'script', 'tags', 'looped', 'note', 'refused']);
const isQuota = (e) => !!e && (e.quota || e.status === 402 || e.constructor?.name === 'QuotaError');
// Цена ответа нейросети: своя модель — 0; служба без цены (OpenRouter, свой адрес) — null, тогда в предел идёт обещанная est
const costOf = (usage, c, at) => (!usage ? null : llm.isLocal(c.base) ? 0 : llm.costOf(usage, c, at));
// Обещанная цена — вилка [вне пика, в пик]; у службы без цены — по цене deepseek-flash: иначе строка журнала шла бы в предел как 1 ¢
const estOf = (chars, c) => (llm.isLocal(c.base) ? null : llm.estimateOf({ chars }, c).usd || llm.estimateOf({ chars }, { base: llm.DEEPSEEK.base, model: llm.DEEPSEEK.model }).usd);

// Служба по пачкам; перед каждой — снова предел. Записанное до сбоя остаётся: повтор найдёт его бесплатно.
// → { asked, got, usd, wrote, tried, stop: '' | 'limit' | 'error' | 'stop', error? }
async function send(ctx) {
    const { id, lang, engine, c, pieces, main, names } = ctx;
    const P = people();
    const tl = P.translate();
    const res = { asked: pieces.length, got: 0, usd: 0, wrote: [], tried: [], stop: '' };
    const write = async (rows) => {
        if (!rows.length) return;
        const changes = await tl.writeMany(WRITE_SQL, rows);
        // Счётчик общий на все игры: каждый подъём заставляет словарь открытой игры перечитаться — только когда что-то легло
        if (changes > 0) tl.version++;
    };
    const take = async (chunk, answer) => {
        const rows = [];
        const now = Date.now();
        chunk.forEach((p, k) => {
            const raw = answer(k);
            if (raw === undefined) return;
            const text = answerOf(p, raw, lang);
            if (!text) { res.tried.push(...p.keys); return; }
            res.got++;
            for (const key of p.keys) { rows.push([key, lang, text, engine, now]); res.wrote.push(key); }
        });
        await write(rows);
    };
    if (engine === 'llm') {
        const chars = pieces.reduce((n, p) => n + p.text.length, 0);
        const book = spend.tab({ kind: 'people_tl', game: id, model: c.model, est: estOf(chars, c), pay: (usd) => tl.addCost?.('llm', usd) });
        try {
            const groups = new Map();
            for (const p of pieces) { const from = sourceOf(p.text, main); (groups.get(from) || groups.set(from, []).get(from)).push(p); }
            for (const [from, list] of groups) {
                for (let i = 0; i < list.length; i += LLM_PIECES) {
                    if (state.stopped) { res.stop = 'stop'; return res; }
                    if (await overLimit(engine, c, Date.now(), res.usd)) { res.stop = 'limit'; return res; }
                    const chunk = list.slice(i, i + LLM_PIECES);
                    const size = chunk.reduce((n, p) => n + p.text.length, 0);
                    const items = chunk.map((p, k) => ({ id: String(k), text: p.text, hint: HINTS[p.kind] }));
                    const at = Date.now();
                    let r;
                    try {
                        // Не через translate.send('llm'): пока идёт перевод другой игры, его $ лёг бы в её строку журнала. «Размышление» —
                        // выключено: с ним в 6–7 раз дороже
                        r = await llm.translateLLM(items, { from, to: lang, base: c.base, model: c.model, key: c.key, names, thinking: false, parallel: 1,
                            fetch: P.deps.fetch || undefined, backoff: P.deps.backoff || undefined, timeout: P.deps.timeout || undefined });
                    } catch (e) {
                        const cost = costOf(e.partial?.usage, c, at);
                        if (Number.isFinite(cost)) res.usd += cost;
                        await book.add(Object.assign(e, { usage: e.partial?.usage || e.usage, cost }));
                        if (e.partial) await take(chunk, (k) => e.partial.out.get(String(k)));
                        if (isQuota(e)) await P.translate().markExhausted('llm').catch(() => {});
                        return Object.assign(res, { stop: 'error', error: e });
                    }
                    const cost = costOf(r.usage, c, at);
                    const est = estOf(size, c);
                    res.usd += Number.isFinite(cost) ? cost : Array.isArray(est) ? est[1] : 0;
                    await book.add({ usage: r.usage, cost });
                    await Promise.resolve(tl.addUsage?.('llm', size)).catch(() => {});
                    // Счёт знаков дня — только своей модели: платную держат центы, а её знаки в общем счёте остановили бы DeepL другого
                    // языка (ru нейросетью за пол-предела — около 20 тыс. знаков, и de ждал бы следующих суток)
                    if (llm.isLocal(c.base)) await addChars(size);
                    // Негодный ответ на кусок — в tried; ответа нет вовсе (400, не JSON) — сбой службы: дело встаёт, кусок спросим в повторе
                    const bad = new Set(asArray(r.failed).filter((f) => ANSWER_FAULTS.has(f.why)).map((f) => String(f.id)));
                    await take(chunk, (k) => (r.out.has(String(k)) ? r.out.get(String(k)) : bad.has(String(k)) ? '' : undefined));
                    if (asArray(r.failed).some((f) => !ANSWER_FAULTS.has(f.why))) return Object.assign(res, { stop: 'error', error: new Error(`нейросеть не ответила: ${r.failed.find((f) => !ANSWER_FAULTS.has(f.why)).why}`) });
                }
            }
        } finally {
            await book.close();
        }
        return res;
    }
    // DeepL, Microsoft, Google, LibreTranslate: по виду строк (своя подсказка DeepL), пачками; знаки месяца считает сам send, знаки дня —
    // ask. → ответ на кусок без меток или null (метки не сошлись)
    const ask = async (list, withNames, kind) => {
        const marked = list.map((p) => markNames(p.text, withNames));
        const batch = list.map((p) => p.text);
        const texts = marked.map((m) => m.text);
        let got;
        try {
            got = await tl.send(engine, batch, texts, lang, { context: CONTEXT[kind] });
        } catch (e) {
            // DeepL ответил 400 на подсказку — та же пачка без неё (как translate.js у перевода игры)
            if (isQuota(e) || !/ответил (400|403)\b/.test(e.message)) throw e;
            got = await tl.send(engine, batch, texts, lang);
        }
        if (!Array.isArray(got) || got.length !== list.length) throw new Error('служба перевода ответила не на все строки');
        await addChars(Number.isFinite(got.charged) ? got.charged : batch.reduce((n, s) => n + s.length, 0));
        return got.map((x, k) => unmark(x, marked[k]));
    };
    const fail = async (e) => {
        if (isQuota(e)) await Promise.resolve(tl.markExhausted?.(engine)).catch(() => {});
        return Object.assign(res, { stop: 'error', error: e });
    };
    const kinds = new Map();
    for (const p of pieces) (kinds.get(p.kind) || kinds.set(p.kind, []).get(p.kind)).push(p);
    for (const [kind, list] of kinds) {
        for (let i = 0; i < list.length; i += LINES) {
            if (state.stopped) { res.stop = 'stop'; return res; }
            if (await overLimit(engine, null, Date.now())) { res.stop = 'limit'; return res; }
            const chunk = list.slice(i, i + LINES);
            let got;
            try { got = await ask(chunk, names, kind); } catch (e) { return fail(e); }
            await take(chunk, (k) => got[k] ?? undefined);
            // Метки не сошлись — те же куски ещё раз без меток (имя служба переведёт сама); снова не то — ответ негоден, в tried
            const lost = chunk.filter((p, k) => got[k] === null);
            if (!lost.length) continue;
            try { got = await ask(lost, [], kind); } catch (e) { return fail(e); }
            await take(lost, (k) => got[k] ?? '');
        }
    }
    return res;
}

// Работа над одной игрой и языком — по шагам, каждый дешевле следующего. → была ли работа (процессор или служба): после неё пауза
async function work({ id, lang }, again = false) {
    const P = people();
    const tl = P.translate();
    const now = Date.now();
    const g0 = genOf(id);
    const w = await P.walkOf(id).catch(() => null);
    if (!w) return false;
    const index = await gallery().cached(id).catch(() => null);
    const fp = fingerprint(w, index);
    if ((await markOf(id, lang))?.key === fp) return false;
    // Службы нет (ключа нет, лимит): набор даже не собираем — процессор тратить незачем
    const engine = await Promise.resolve(tl.pickEngine(lang)).catch(() => null);
    const c = engine === 'llm' ? P.llmOf() : null;
    if (!engine || (engine === 'llm' && !c)) {
        state.failedAt.set(keyOf(id, lang), now);
        state.noEngine.set(lang, now);
        return false;
    }
    state.noEngine.delete(lang);
    // Предел дня выбран: игра остаётся в очереди, язык ждёт следующих суток UTC
    if (await overLimit(engine, c, now)) {
        hold({ id, lang }, now);
        return false;
    }
    const { set, built } = await setOf(id, w, index, fp);
    if (genOf(id) !== g0) return built;
    const main = await P.textLangOf(id);
    const shown = await P.shownNames(id, lang).catch(() => new Map());
    const heroName = (n) => { const p = w.people.find((x) => asArray(x.actors).includes(n)); return p ? shown.get(p.src) || p.src : ''; };
    const pieces = await todoOf(id, lang, w, set, main, heroName);
    if (genOf(id) !== g0) return built;
    if (!pieces.length) {
        await writeMark(id, lang, { key: fp, at: Date.now(), asked: 0, got: 0 });
        return built;
    }
    const res = await send({ id, lang, engine, c, pieces, main, names: namesOf(shown) });
    if (genOf(id) !== g0) return true;
    if (res.tried.length || res.wrote.length) {
        set.tried = { ...set.tried, [lang]: [...new Set([...asArray(set.tried?.[lang]), ...res.tried])] };
        set.wrote = { ...set.wrote, [lang]: [...new Set([...asArray(set.wrote?.[lang]), ...res.wrote])] };
        await saveSet(id, set).catch(() => {});
    }
    const usd = res.usd ? `, ≈$${res.usd.toFixed(4)}` : '';
    if (res.stop === 'limit') {
        hold({ id, lang }, Date.now());
        console.log(`[Кто есть кто] ${id} (${lang}): места и условия — предел дня, переведено ${res.got} из ${res.asked}${usd}; дальше — завтра`);
        return true;
    }
    if (res.stop) {
        if (res.stop === 'error') {
            state.failedAt.set(keyOf(id, lang), Date.now());
            console.warn(`[Кто есть кто] ${id} (${lang}): места и условия — переведено ${res.got} из ${res.asked}${usd}, дальше не вышло: ${res.error?.message || ''}`);
            // Служба сказала «лимит» (её отметка уже стоит): остаток — сразу следующей, а не в следующем проходе. Выбор и согласие на
            // платную нейросеть — те же, что в начале работы (pickEngine, people_llm); раз за вызов, чтобы не ходить по кругу
            if (!again && isQuota(res.error) && (await Promise.resolve(tl.pickEngine(lang)).catch(() => null))) {
                state.failedAt.delete(keyOf(id, lang));
                return work({ id, lang }, true);
            }
        }
        return true;
    }
    await writeMark(id, lang, { key: fp, at: Date.now(), asked: res.asked, got: res.got });
    console.log(`[Кто есть кто] ${id} (${lang}): места и условия — переведено ${res.got} из ${res.asked}${usd}`);
    return true;
}
// Игра — обратно в начало очереди, язык — ждать следующих суток UTC
function hold(item, now) {
    state.blocked.set(item.lang, nextDay(now));
    state.queued.add(keyOf(item.id, item.lang));
    if (!state.queue.some((x) => keyOf(x.id, x.lang) === keyOf(item.id, item.lang))) state.queue.unshift(item);
}

// ---- Окно: «Слова игры» и отметка правок -------------------------------------------------------------------------------

// Перевод в окне пришёл или поправлен: наибольшее из времени отметки и последней правки «Слов игры» этой игры (и общих правок слов её
// набора) — окно держит «Её страницу» и «Дальше с ней» по этому числу и спросит их заново
async function wordsAt(id, lang, at = 0) {
    let best = Number(at) || 0;
    // Правка и её откат (origin 'gone'): закрепления перевода игры (auto) окну ничего нового не несут
    const r = await db().get("SELECT MAX(at) AS at FROM terms WHERE lang = ? AND game = ? AND origin IN ('user', 'gone')", [lang, id]).catch(() => null);
    best = Math.max(best, Number(r?.at) || 0);
    const keys = state.keys.get(id) || [];
    for (let i = 0; i < keys.length; i += 300) {
        const part = keys.slice(i, i + 300);
        const x = await db().get(`SELECT MAX(at) AS at FROM terms WHERE lang = ? AND game = '' AND origin IN ('user', 'gone') AND src IN (${part.map(() => '?').join(',')})`, [lang, ...part]).catch(() => null);
        best = Math.max(best, Number(x?.at) || 0);
    }
    return best;
}

// Группа «Кто есть кто» в «Словах игры»: строки набора не на языке человека и что окно показывает сейчас. Набора нет — собираем здесь,
// без службы (общее обещание с очередью): правка нужна и без ключа, и при пределе дня. Строки, что уже есть в обычных группах включённого
// перевода на этот язык (экранные имена карт, предметы — text.terms), сюда не кладём: одно слово — одна строка правки.
// → { items: [{ src, kind: 'place' | 'flag', what?: 'sw' | 'var' | 'item' | 'stat', also?, text, from }] }; from: game | all (правка),
// machine (готовый перевод, подпись читов), pack (набор слов) или '' — показывается как в игре
async function listOf(id, lang) {
    const P = people();
    const w = await P.walkOf(id).catch(() => null);
    if (!w || !LANGS.includes(lang)) return { items: [] };
    const index = await gallery().cached(id).catch(() => null);
    const { set } = await setOf(id, w, index);
    const main = await P.textLangOf(id);
    const tl = P.translate();
    let inGame = new Set();
    if (await Promise.resolve(tl.langOf?.(id)).catch(() => '') === lang) {
        const text = await Promise.resolve(tl.gameText?.(id)).catch(() => null);
        inGame = new Set(asArray(text?.terms).filter((x) => x && (x.kind === 'place' || x.kind === 'item')).map((x) => x.src));
    }
    const rows = asArray(await Promise.resolve(tl.words?.rowsOf?.(id, lang)).catch(() => []));
    const edit = (s) => { const own = rows.find((r) => r.origin === 'user' && r.text && r.game && r.src === s); const all = rows.find((r) => r.origin === 'user' && r.text && !r.game && r.src === s); return own ? ['game', own.text] : all ? ['all', all.text] : null; };
    const have = await recordsOf(id, lang, keysOf(set));
    const fromOf = (s, text) => { const e = edit(s); return e ? e[0] : !text ? '' : have.has(s) ? 'machine' : lineTerm(s, lang) ? 'pack' : 'machine'; };
    const items = [];
    const places = asArray(set.places).filter((p) => w.maps[p.n] && needsTl(p.key, lang, main) && !inGame.has(p.key));
    if (places.length) {
        const mapIds = places.map((p) => p.n);
        const { names } = await P.namesFor(id, lang, [...new Set(mapIds.flatMap((n) => [w.maps[n].src, w.maps[n].raw].filter(Boolean)))], w);
        const row = await P.rowOf(id, lang);
        const placeAs = await P.placeNamer(id, lang, w, mapIds, names, row?.data?.places?.items || {});
        for (const p of places) {
            const shown = placeAs(p.n);
            const text = shown && shown !== w.maps[p.n].src ? shown : '';
            const e = edit(p.key) || (p.also ? edit(p.also) : null);
            items.push({ src: p.key, kind: 'place', ...(p.also ? { also: p.also } : {}), text, from: e ? e[0] : fromOf(p.key, text) });
        }
    }
    const conds = [...asArray(set.flags).map((f) => ({ ...f, what: f.kind })), ...asArray(set.stats).map((s) => ({ kind: 'var', id: s.v, name: s.name, what: 'stat' }))]
        .filter((f, i, all) => all.findIndex((x) => x.name === f.name) === i && needsTl(f.name, lang, main, { flag: true }) && !inGame.has(f.name));
    if (conds.length) {
        const labels = (await require('./cheatNames.js').state(id, lang).catch(() => null))?.labels || {};
        const ui = await uiWords(id, conds.map((f) => f.name), { known: require('../utils/heroineStats.js').knownWords, partial: false, any: true, max: TEXT_MAX }).catch(() => new Map());
        for (const f of conds) {
            const e = edit(f.name);
            const label = f.kind !== 'item' ? labels[f.kind === 'var' ? 'v' : 's']?.[f.id] : null;
            // Подпись сцены или служебная окно не показывает — там имя как в игре
            const text = e ? e[1] : label?.t ? (['scene', 'tech'].includes(label.g) ? '' : label.t) : ui.get(f.name)?.[lang] || '';
            items.push({ src: f.name, kind: 'flag', what: f.what, text, from: e ? e[0] : label?.t ? (text ? 'machine' : '') : fromOf(f.name, text) });
        }
    }
    return { items };
}

// Правка строки группы «Кто есть кто»: в «Слова игры» (terms) — так она главнее любого источника и в окне, и в игре. У места с also —
// оба ключа (сырое экранное имя и src). scope по умолчанию — эта игра; «все игры» — осознанный выбор владельца. Перевод игры включать не
// нужно. → обновлённая строка или null
async function setWord(id, lang, { src, text, scope = 'game', revert = false }) {
    const list = await listOf(id, lang);
    const item = list.items.find((x) => x.src === src);
    if (!item) throw Object.assign(new Error('Такой строки нет в «Кто есть кто» этой игры'), { status: 404 });
    const words = people().translate().words;
    if (!words?.set) throw Object.assign(new Error('«Слова игры» недоступны'), { status: 409 });
    const kind = item.kind === 'place' ? 'place' : item.what === 'item' ? 'item' : 'word';
    for (const s of [item.src, ...(item.also ? [item.also] : [])]) await words.set(id, lang, { src: s, text, scope, kind, revert });
    return (await listOf(id, lang)).items.find((x) => x.src === src) || null;
}

module.exports = {
    maybe, seen, langs, pending, idle, stop, reset, forget, listOf, setWord, wordsAt,
    bare, needsTl, codeLike, nameHit, markNames, unmark, answerOf, fingerprint,
    state, tuning, WRITE_SQL, TL_VERSION, TEXT_MAX, PLACE_MAX, LANG_DAYS, QUEUE_MAX,
};
