// «Кто есть кто» (вкладка окна игры): люди игры с лицами из неё самой, места и связи. Бесплатная часть — из данных игры, одним
// проходом по картам и общим событиям (папку игры только читаем): кто говорит (окно имени 101, подпись первой строкой, лицо героя
// из Actors.json), где и с кем; герои Actors.json с прозвищем и описанием; сцены человека — по «Кто в сцене» галереи (cast.json);
// места — карты с именем на экране (displayName) или в редакторе, в порядке сюжета: от первой карты по переходам (201).
// Платная часть — кнопкой владельца с ценой: нейросеть пишет о каждом 2 предложения «с начала» (только по первым появлениям) и
// 2–3 «полностью»; у каждого предложения номера строк, на которые оно опирается, — без номеров предложение не берём. Место —
// одной строкой, пара — подписью. Хранится в game_people на игру и язык; правки владельца (edits) ложатся поверх и переживают
// новую сборку. Встретил ли человек кого-то — по его «Пути»: был на карте, где тот говорит, или видел сцену с ним (сцены после
// «Открыть все сцены» не в счёт)
const fsp = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const dbService = require('../db/database.js');
const { invalidateGamesList } = require('../utils/cache.js');
const gallery = require('./gallery.js');
const llm = require('./llm.js');
const spend = require('./spend.js');
const sceneCast = require('./sceneCast.js');
const sceneOrder = require('./sceneOrder.js');
const speaker = require('../utils/speaker.js');
const sceneTitles = require('./sceneTitles.js');
const { readableName } = require('../utils/readableName.js');
const sceneLangs = require('./sceneLangs.js');
const kanaRoman = require('../utils/kanaRoman.js');
const termsLib = require('../utils/terms.js');
const personStores = require('../utils/personStores.js');
const { startedOf } = require('../utils/runs.js');
const { readGameJson, mediaKey, dataStamp } = require('../utils/gameData.js');
const { speakerOf, plainOf, isText, dbGender, addressCounter, givenOf } = require('../utils/gametext.js');
const { slicer } = require('../utils/slice.js');
const sceneUnlock = require('./sceneUnlock.js');
const { eventOfAlbum, eventOfScene, eventsOfAlbum, foundOf } = sceneUnlock;
// Отладочная карта — то же правило, что у «Как открыть» (utils/serviceMaps.js): «test» — только словом («Contest Hall» — место)
const { DEBUG_MAP } = require('../utils/serviceMaps.js');
const { placeName } = require('../utils/saveprogress.js');
const heroine = require('../utils/heroineStats.js');
const { uiWords } = require('../utils/uiWords.js');
const { secret } = require('../utils/secrets.js');
const { ownerKey } = require('../utils/blockedTags.js');
const portraits = require('./peoplePics.js');
const peopleCg = require('./peopleCg.js');
const tagsLib = require('./peopleTags.js');
const peopleWords = require('./peopleWords.js');
const peopleGender = require('./peopleGender.js');
const peopleStrip = require('./peopleStrip.js');
const notes = require('./peopleNotes.js');
const peopleTl = require('./peopleTl.js');
const { keyName } = require('../utils/keyName.js');

// 1 — первая сборка; 2 — места без служебных карт, этажи одного места вместе; 3 — без заметок автора среди говорящих; 4 — реплики без букв не в счёт;
// 5 — картинки людей без листа лиц (что на экране, когда говорит, спрайт страницы события, враг); 6 — новые приметы картинок (актёр, облачко,
// имя события, лист «!»), один человек на трёх языках склеен, собственные имена игры по языкам (w.own); 7 — одно имя в двух написаниях
// склеено (mergeSpellings), ключи склеенных — в was; 8 — склейка строже (долгота каны, свои приметы, короткие имена, «это разные люди»
// владельца), имя склеенного — своё, его написания — в alts; 9 — мысли, голос и формы человека склеены с ним (forms), «соединить с…» владельца, голос без тела и служебные
// имена — не люди, у героя Actors.json — сырые прозвище и профиль для перевода; 10 — пустая клетка листа лиц не лицо, кириллица и латиница
// одного имени склеены, облики из следующих записей героя (looks), звание у имени героя, реплики по страницам событий; 11 — облик без повторов
// и пометок автора, реплики страниц со своими номерами остановок; 12 — вариантное написание (l/r, s/z…) склеивается только при общей карте
// или общем лице, реплики «Звание\N[n]» — в tit героя (в отпечаток не входят), номера страниц событий — всегда, когда реплики не на первой;
// 13 — сырое экранное имя карты (raw): по нему перевод игры находит название места («Места по-японски» в переведённой игре);
// 14 — одно правило подписи говорящего (utils/speaker.js) и словарь подписей игры (dict), реплики «\n<Имя>текст» не выпадают, свои
// клетки лиц человека (cells: «лист#номер», «лист#*») — игре узнать говорящего по лицу.
// 15 — двойники по письменности (scr: Neili/ネイリ, Лидия/Lidia — один человек), «Имя:» одной строкой без текста ниже — реплика,
// если имени не знает игра, пометка автора в скобках у героя («Bram (for Sprites)») — не часть имени.
// 16 — склейка написаний, остаток: кириллица и латиница без героя Actors.json у обоих (Сора/Sora) — при своей примете, «х» и «дж», звание
// по-русски (Сестра/Sister), человек под частью имени («Mori Saki» и «Saki»); первой в списке — человек со сценами, не пустой лидер.
// Отпечаток человека (h) — по TEXT_VERSION: его строки те же, описания нейросети от новой версии прохода не устаревают
const VERSION = 16;
const TEXT_VERSION = 4;
const LANGS = ['ru', 'en', 'de'];
// Говорящий без записи в Actors.json — человек, если сказал не меньше стольких реплик; таких — не больше SPEAKERS_MAX, по числу реплик.
// В запас (POOL) идут и те, кто сказал меньше: у героини бывает 5 реплик на всю игру, зато три сцены — её берёт «Кто в сцене»
const SPEAKER_MIN = 8;
const SPEAKERS_MAX = 20;
const POOL_MIN = 3;
const POOL_MAX = 150;
const PEOPLE_MAX = 40;
const SCENES_MAX = 60;
const APPS_MAX = 200;
const PLACES_MAX = 60;
const LINKS_MAX = 40;
// Строки всей игры для пола по обращениям (addressGender): у больших игр их сотни тысяч, обращения видны и в начале
const TEXTS_MAX = 60000;
// Запрос о человеке: строки первых появлений и дальше по сюжету — столько знаков; реплика длиннее LINE_MAX — обрезана
const START_APPS = 3;
const START_CHARS = 1500;
const LATER_CHARS = 4000;
const LINE_MAX = 200;
// Реплик игры, что запоминаем для переводов имён (sceneLangs.namesOf)
const OWN_MSGS_MAX = 400000;
const WITH_MAX = 5;
const PLACE_BATCH = 25;
const PLACES_LLM = 50;
const PAIRS_LLM = 12;
const PAIR_CHARS = 400;
const ROLE_MAX = 40;
const MANNER_MAX = 60;
const FACT_MAX = 260;
const PLACE_LINE_MAX = 90;
const LABEL_MAX = 24;
const EDIT_MAX = 600;
// Подряд столько сбоев службы — дальше не тратим; ни одного годного ответа за столько людей с начала — служба так не умеет
const FAILS_MAX = 3;
const BAD_MAX = 4;
// Ответ GET ждёт перевод имён из словаря игры не дольше: первый разбор большой игры идёт до 15 с — имена придут в следующий раз
const LOOKUP_MS = 4000;
// Оценка, не замер: ≈ 0,8 токена на знак японского текста строк, подсказка ≈ 520 токенов (из кеша
// ≈ 450 — она одна на язык), ответ ≈ 280 токенов о человеке, ≈ 40 на место, ≈ 15 на пару; запрос ≈ 4 с
const RATE = { perChar: 0.8, base: 520, hit: 450, out: 280, placeOut: 40, pairOut: 15, sec: 4 };

const asArray = (v) => (Array.isArray(v) ? v : []);
const langOf = (v) => (LANGS.includes(v) ? v : 'en');
const sha = (v) => crypto.createHash('sha1').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex');
const clip = (s, max) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return [...t].length > max ? `${[...t].slice(0, max - 1).join('')}…` : t; };
// То же с переносами строк: описание героя из Actors.json («120lbs» / «Likes») — строками, а не «120lbsLikes» (plainOf убирает перевод
// строки вместе с кодами)
const clipLines = (s, max) => {
    const t = String(s ?? '').split(/\r?\n/).map((l) => plainOf(l).replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
    return [...t].length > max ? `${[...t].slice(0, max - 1).join('')}…` : t;
};
const parseJson = (s, def) => { try { const v = JSON.parse(s || ''); return v && typeof v === 'object' ? v : def; } catch { return def; } };
// Имя места: у игры, что пишет имена карт на экране (displayName хотя бы у четверти карт с разговорами), — только они; у остальных —
// имя карты в редакторе. Служебные карты (отладка, меню, выбор сцен, комната воспоминаний, заставка) — не места. Номер, значки и
// пометка в скобках («004 Miller's Residence», «★Map Room», «書庫（老人）») — прочь: это пометки автора. Служебное имя проверяется
// и без номера на конце: «OP1», «OP02» — та же заставка, что «OP»
const NOT_PLACE = /debug|デバッグ|调试|test|テスト|测试|dummy|ダミー|template|テンプレ|event|イベント|事件|select|選択|screen|画面|menu|メニュー|system|システム|回想|回憶|recoll?ection|memor(?:y|ies)\s*room|gallery|ギャラリー|title|タイトル|^op$|^start$|opening|オープニング|ending|エンディング|シナリオ|scenario|一時|会話|更新用|用マップ|コピペ|書き出し|未使用|unused|não usa/iu;
function placeOf(raw) {
    let t = placeName(raw);
    if (!t) return '';
    t = t.replace(/[★☆■□◆◇●○♥♡]+/g, ' ').replace(/^\s*\d{1,4}[\s:：._-]+/u, '').replace(/\s*[(（][^()（）]*[)）]\s*$/u, '').replace(/\s+/g, ' ').trim();
    if (!/\p{L}/u.test(t) || NOT_PLACE.test(t) || NOT_PLACE.test(placeKey(t)) || (/^[\x20-\x7e]+$/.test(t) && t.replace(/\s/g, '').length < 3)) return '';
    return t;
}
// Этажи и части одного места — одно место: «Linden Church 2F», «Forest of Echoes-4», «宿屋２階»
const placeKey = (s) => s.replace(/[\s　・_-]*(?:\d+|[０-９]+|B?\d+F|\d+階|[０-９]+階|[0-9０-９]+[FＦ])$/u, '').trim() || s;

// Имя события из редактора («EV001», «12») человеку ничего не говорит
const eventName = (v) => { const t = plainOf(String(v || '')).trim(); return !t || /^(?:EV)?\d+$/i.test(t) ? '' : clip(t, 40); };

// Подмены для тестов: служба перевода (словарь игры, слова игры, счётчик $, отметка «денег нет») и fetch нейросети
// portraits: false — view не собирает картинки людей фоном (тесты зовут portraitsOf сами)
const deps = { translate: null, fetch: null, timeout: 0, backoff: null, lookupMs: LOOKUP_MS, portraits: true };
const translate = () => deps.translate || require('./translate.js');
const llmOf = () => llm.llmConfig(secret('llm'));

// Данные игры: data/*.json рядом с img (как у галереи), зашифрованные AES — расшифрованными. Отметка — System.json: новая версия
// игры пишет его заново
async function dataOf(id) {
    const root = await gallery.contentRoot(id);
    if (!root) return null;
    const file = (name) => path.join(root, 'data', name);
    const stamp = await dataStamp(root);
    if (!stamp) return null;
    return { root, stamp, read: (name) => readGameJson(root, file(name)) };
}

// Коды оформления в окне имени: цвет, значок, размер («\C[2]Лира\C[0]»)
const STYLE = /\\[A-Za-z]+\[[^\]]*\]|\\[{}!.|^<>$]/g;
// Звание и имя героя одним окном: «Herb Doctor\N[10]», «Ex-Sailor\n[7]» — говорит герой n. Коды, кроме имени героя, прочь (NOT_N);
// перед именем союз или перечисление («Akane &\N[1]», «ナナミと\N[12]») — в окне двое, так не считаем (JOINED)
const NOT_N = /\\(?![Nn]\[)[A-Za-z]+\[[^\]]*\]|\\[{}!.|^<>$]/g;
const TITLED = /^([^\\]*\p{L}[^\\]*?)\s*\\[Nn]\[(\d+)\]$/u;
const JOINED = /(?:[&＆,，、・+と和]|(?:^|\s)(?:and|und|with|mit|и|с))$/iu;
// Реплики списка команд: 101 и строки 401 за ним → [{ i (номер команды), who (подпись), names (имена для людей), face, text, raw }].
// Подпись — общий разбор (utils/speaker.js), тот же, что у плеера сцен: окно имени MZ, подпись первой строкой после любых кодов, значения
// \V[n] по порядку команд (122), имя героя-ячейки из 320; неоднозначные формы («Имя: текст», «【Имя】текст») — по словарю игры (ctx.dict).
// Без подписи с лицом героя из Actors.json — он. Слова за подписью на той же строке — текст: «\n<Имя>текст» одной строкой раньше
// выпадала из прохода целиком (plainOf срезал окно вместе с именем).
// ctx: subst (\N, \P — для raw), faceActor, game ({ vars, generic, actorName, party } — speaker.eachSay), dict
function messagesIn(list, ctx) {
    const out = [];
    speaker.eachSay(list, ctx.game, (i, p, orig, env) => {
        const raw = orig.map((l) => ctx.subst(l));
        // «Herb DoctorTobo» (звание приклеено к имени) — это Tobo: говорит герой, а подпись целиком (alias) ведёт к нему же — так её
        // пишет ряд «Кто в сцене»
        const titled = TITLED.exec(String(p[4] ?? '').replace(NOT_N, '').trim());
        const hero = titled && !JOINED.test(titled[1].trim()) ? ctx.subst(`\\N[${titled[2]}]`).trim() : '';
        const glued = ctx.subst(p[4]).replace(STYLE, '').trim();
        let r;
        try { r = speaker.parse(hero ? '' : p[4], orig, { ...env, dict: ctx.dict || null, unknown: '' }); } catch { r = { who: '', how: '', rows: orig, label: false }; }
        const who = hero || r.who;
        const face = p[0] ? `${p[0]}#${Number(p[1]) || 0}` : '';
        let names = who ? sceneCast.split(who) : [];
        let label = who;
        if (!names.length && face && ctx.faceActor.has(face)) {
            label = ctx.faceActor.get(face);
            names = [sceneCast.norm(label)].filter(Boolean);
        }
        const text = textOf(hero ? raw : r.rows);
        // Имена, которых прежний разбор этой реплике не давал (fresh): их появления — отдельно от своих (nw), в отпечаток описания h
        // они не входят, как реплики окна «Звание\N[n]» (tit), — иначе оплаченное описание прежнего человека «устарело» бы от нового чтения
        const was = legacyNames(p, raw, hero, glued, face, ctx);
        const fresh = names.filter((n) => !was || !was.includes(n));
        // Без букв («……», «！？») — не реплика: ни в счёт, ни в запрос
        // key, boxRaw, label — как строки лежат в файле игры (по ним ищется перевод): ключ реплики, окно имени, подпись первой строкой
        // (только когда строка — одна подпись: в переводе она тоже имя, текст — без неё); how — форма подписи
        if (/\p{L}/u.test(text)) {
            out.push({ i, who: label, names, face, text, raw, key: orig.join('\n'), boxRaw: typeof p[4] === 'string' ? p[4] : '', label: !hero && r.label && r.how !== 'box' ? orig[0] || '' : '',
                ...(hero ? { titled: true, how: 'titled' } : r.how ? { how: r.how } : {}), ...(hero && glued !== hero ? { alias: glued } : {}), ...(fresh.length ? { fresh } : {}) });
        }
    });
    return out;
}
const textOf = (rows) => rows.map((l) => plainOf(String(l).replace(/[\r\n]+/g, ' ')).trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
// Кому реплику давал прежний разбор (gametext.speakerOf, до общего speaker.parse) — только для пометки fresh. → имена или null (реплику
// он выбрасывал: «\n<Имя>текст» одной строкой). Не менять: от него зависит, какие строки входят в отпечаток описания
function legacyNames(p, raw, hero, glued, face, ctx) {
    const box = hero || glued;
    let who = '';
    try { who = speakerOf(box, raw) || ''; } catch { who = ''; }
    let body = raw;
    if (who && !(isText(box) && !box.includes('\\'))) {
        const first = plainOf(raw[0] || '');
        const at = first.indexOf(who);
        const rest = at >= 0 ? first.slice(at + who.length).replace(/^[\s】\]」』>)）:：]+/u, '') : '';
        body = [...(/[\p{L}\p{N}]/u.test(rest) ? [rest] : []), ...raw.slice(1)];
    }
    if (!/\p{L}/u.test(textOf(body))) return null;
    const names = who ? sceneCast.split(who) : [];
    if (!names.length && face && ctx.faceActor.has(face)) return [sceneCast.norm(ctx.faceActor.get(face))].filter(Boolean);
    return names;
}

// Подпись реплики, но не человек: заметки автора, справка, рассказчик («覚え書きメモ_3», «港町について», «観測情報»)
// и таблички с требованиями («Requirements», «Old Signboard», «看板»)
const NOT_PERSON = /メモ|memo|情報|について|説明|ナレーション|narrat|ヒント|^tips?$|system|システム|解説|requirement|for named change|^info$|sign ?board|看板|立て札|張り紙|貼り紙|требовани|табличк/iu;

// Подстановки имён героев в тексте: \N[n] — герой n, \P[n] — n-й в отряде (в начале игры)
function substOf(actorName, party) {
    return (s) => String(s ?? '').replace(/\\N\[(\d+)\]/gi, (m, k) => actorName.get(Number(k)) || '').replace(/\\P\[(\d+)\]/gi, (m, k) => actorName.get(party[Number(k) - 1]) || '');
}

// Сколько лиц в листе: обычный лист MV/MZ — 4×2; картинка с одним лицом (другие пропорции, номер всегда 0) — 1×1. Лист читаем
// и расшифровываем один раз: если blank — заодно ищем пустые клетки из тех, что носят люди (indexes), чтобы не читать лист второй раз
async function sheetOf(root, f, indexes, blank = false) {
    const file = await faceFile(root, f);
    if (!file) return null;
    try {
        const data = gallery.decrypt(await fsp.readFile(file), await mediaKey(root));
        const size = gallery.pngSize(data);
        const sheet = !size || !size.w || !size.h || Math.abs(size.w / size.h - 2) < 0.15 ? [4, 2] : [...indexes].every((i) => i === 0) ? [1, 1] : [4, 2];
        return { sheet, empty: blank ? await portraits.emptyCells(data, sheet[0], sheet[1], indexes).catch(() => []) : [] };
    } catch { return null; }
}

// Файл листа лиц: img/faces/<имя>.png (MV шифрует в .rpgmvp, MZ — в .png_). Имя с путём внутри — не наше
// Листов лиц за раз и сколько из них проверяем на пустые клетки (people walk)
const FACE_JOBS = 4;
const FACE_BLANK_MAX = 200;
const FACE_EXT = ['.png', '.rpgmvp', '.png_'];
async function faceFile(root, f) {
    if (typeof f !== 'string' || !f || /[\\/]|^\./.test(f) || f.length > 120) return null;
    const dir = path.join(root, 'img', 'faces');
    for (const ext of FACE_EXT) {
        const file = path.join(dir, `${f}${ext}`);
        if (path.dirname(file) !== dir) return null;
        if (await fsp.stat(file).then((s) => s.isFile(), () => false)) return file;
    }
    return null;
}

// Одно имя в двух написаниях: перевод игры зовёт героиню то «Lise», то «リゼ» (Rize), героя — «Kain» и «ケイン» (Kein), «Bernan» и
// «ベルナン» (Berunan) (Fallow Hearth). Написания сравниваем латиницей: кана — по Хепберну с долготой («ー» повторяет гласную: «ネリー» —
// Nerii, не Neri), без кодов, регистра и знаков (spellOf); варианты романизации (fold: l/r, s/z, v/b, y/i, ai/ei, ph/f, th/t, sh/s,
// c/k/s, двойные буквы, «u» между согласными — Berunan/Bernan, «h» на конце — Sarah/サラ) — одно написание. Иероглифы и кириллицу
// так не сравнить — их не трогаем
const nameKey = (src) => kanaRoman.hira(plainOf(String(src || '')).replace(STYLE, '').normalize('NFKC')).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
function spellOf(src) {
    const t = plainOf(String(src || '')).replace(STYLE, '').normalize('NFKC').trim();
    if (!t || /[\p{sc=Han}\p{sc=Hangul}\p{sc=Cyrillic}]/u.test(t)) return null;
    const out = [];
    for (const part of t.split(/[\s・･·_-]+/u).filter(Boolean)) {
        // Часть без букв («??? + Masato» — двое) — не имя одного человека
        if (!/[\p{L}\p{N}]/u.test(part)) return null;
        const kana = /[\p{sc=Hiragana}\p{sc=Katakana}ー]/u.test(part);
        const w = (kana ? kanaRoman.hepburn(part, { long: true }) : part).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!w) return null;
        out.push(w);
    }
    return out.length ? out : null;
}
const fold = (w) => w.replace(/ph/g, 'f').replace(/th/g, 't').replace(/sh/g, 's').replace(/x/g, 'ks').replace(/c(?=[eiy])/g, 's').replace(/[cq]/g, 'k')
    .replace(/l/g, 'r').replace(/z/g, 's').replace(/v/g, 'b').replace(/y/g, 'i').replace(/ai/g, 'ei').replace(/(?<=[aeiou])h$/, '')
    .replace(/(.)\1+/g, '$1').replace(/(?<=[^aeiou])u(?=[^aeiou]|$)/g, '').replace(/(.)\1+/g, '$1');
function lev(a, b) {
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
        const cur = [i];
        for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = cur;
    }
    return prev[b.length];
}
// Опечатка — от NEAR_SHORT букв на одну, от NEAR_LONG — на две: у коротких имён одна буква — уже другое имя (Mari/Mary, Edda/Eida,
// Vera/Verla)
const NEAR_SHORT = 5;
const NEAR_LONG = 8;
// Множественное число — толпа, а не один из неё (Soldier/Soldiers, Cactus/Cacti)
const PLURAL = (a, b) => b === `${a}s` || b === `${a}es` || (a.endsWith('us') && b === `${a.slice(0, -2)}i`);
// Два написания (слова spellOf) — одно имя? → 'same' (одинаковы латиницей: регистр, пробелы, знаки, кана по Хепберну) | 'variant'
// (вариант романизации) | 'edit' (опечатка) | ''. Числа в имени разные — разные люди; в имени из нескольких слов может отличаться
// одно слово и только вариантом романизации («Mary Smith» и «Mark Smith» — сёстры, не опечатка), короткий хвост («Guard A»,
// «Slime B») — никогда; в слове с цифрой («GuardA1» и «GuardB1») опечаток не ищем. Длина имени — после fold: «Nerii» (ネリー) — те
// же четыре буквы, что «Neri»
function nearSpelling(a, b) {
    if (!a || !b || a.length !== b.length) return '';
    if (a.join('').replace(/\D/g, '') !== b.join('').replace(/\D/g, '')) return '';
    const diff = a.map((_, i) => i).filter((i) => a[i] !== b[i]);
    if (!diff.length) return 'same';
    if (diff.length > 1) return '';
    const i = diff[0];
    const [x, y] = [a[i], b[i]];
    if (a.length > 1 && i === a.length - 1 && Math.min(x.length, y.length) <= 2) return '';
    if (PLURAL(x, y) || PLURAL(y, x)) return '';
    if (fold(x) === fold(y)) return 'variant';
    if (a.length > 1 || /\d/.test(x + y)) return '';
    const n = Math.min(fold(x).length, fold(y).length);
    const d = lev(fold(x), fold(y));
    return d <= (n >= NEAR_LONG ? 2 : n >= NEAR_SHORT ? 1 : 0) ? 'edit' : '';
}
const overlaps = (a, b) => [...a].some((x) => b.has(x));
// Пометка автора в конце имени героя: для чего эта запись (спрайт, заглушка, проба), а не кто он
const DEV_NOTE = /\s*[(（]\s*(?:for\s+)?(?:sprites?|dummy|test|copy|placeholder|立ち絵|歩行|ドット|ダミー|テスト|仮|コピー)[^)）]{0,20}[)）]\s*$/iu;
// Двуязычная игра кладёт ветки обоих языков в одно событие (SKY REACH — русская и английская, Sun Post — японская и
// английская): написания одного имени «говорят в одном списке команд», и склейка их не брала — Neili и ネイリ стояли двумя людьми.
// Двое в одном разговоре (Tilly и Milly) говорят на одном языке; написания, каждое в основном своей письменностью (TWIN_SHARE
// реплик, от TWIN_MIN; не все: имя героя \N[n] попадает и в реплики другого языка), — один человек в двух ветках языка. scr — счёт
// реплик человека по письменности текста (коды убраны)
const TWIN_SHARE = 0.8;
const TWIN_MIN = 3;
const SCRIPTS = ['cjk', 'cyr', 'lat'];
const textScript = (t) => {
    const s = String(t || '').replace(/\\[A-Za-z]+\[[^\]]*\]|\\./g, '');
    return /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u.test(s) ? 'cjk' : /\p{sc=Cyrillic}/u.test(s) ? 'cyr' : /[A-Za-z]/.test(s) ? 'lat' : '';
};
const mainScript = (p) => {
    const s = p.scr || {};
    const all = SCRIPTS.reduce((n, k) => n + (s[k] || 0), 0);
    return all >= TWIN_MIN ? SCRIPTS.find((k) => (s[k] || 0) >= all * TWIN_SHARE) || '' : '';
};
const langTwins = (x, y) => { const [a, b] = [mainScript(x), mainScript(y)]; return !!a && !!b && a !== b; };
// Слова, где два написания расходятся, — длина короче из двух после fold (Infinity — не расходятся)
const diffLen = (a, b) => Math.min(...a.map((w, i) => (w === b[i] ? Infinity : Math.min(fold(w).length, fold(b[i]).length))));

// Имя человека в названии немой сцены (шаг 2 запасного состава, scenesOf): в названии альбома и плитки, в имени события из ключа
// альбома (до « — »: дальше — карта) и в половине файлов её кадров — по всем написаниям человека. Границы — чтобы не найти имя внутри
// другого слова (замер на сценах, где люди уже есть по репликам: «в составе или говорит» — 81 %, кана любой подстрокой — 72 %):
// - латиница и кириллица — целым словом, от 3 букв, не служебное слово (the, old…); вариант романизации (fold: Rukina = Lukina) — одним
//   словом от 4 букв и если то же слово не совпало точно с другим человеком («Chiyo» — не «Chio»);
// - кана — весь её отрезок, или отрезок целиком сложен из найденных имён (ケルシ|ピノ), или имя от 3 знаков начинает отрезок
//   (ゴンゾー|イベント): «ツナミ» — не Nami, «チュートリアル» — не アル;
// - латиница против каны — по Хепберну и fold (Babette = バベット, Felix = フェリックス), кириллица — по Поливанову (Ханако = ハナコ), с теми
//   же границами каны; иероглифы — от 2 знаков подстрокой;
// - имя внутри имени другого найденного в том же поле — того, чьё длиннее («ゴブリン» в «上級ゴブリン», как bindStats).
// Безымянные роли и написания-роли (peopleWords.isRole) и служебные слова (speaker.serviceName) по названию не ищем: «Guard» в
// «Guard Room» — не человек.
// cands — namesCands (написания разобраны один раз на вызов scenesOf); fields — [{ k, v, from }]: k — своё у каждого поля (отрезки каны
// и «внутри имени другого» — в пределах поля), from — откуда имя: 'title' (название альбома или плитки — видит игрок), 'event' (имя
// события из редактора), 'file' (имена файлов кадров через « | »; files — они же списком: имя должно быть хотя бы в половине).
// → Map(ключ человека → from лучшего совпадения: 'title' > 'event' > 'file')
const NAME_STOP = new Set(['the', 'a', 'an', 'of', 'for', 'and', 'or', 'to', 'in', 'on', 'at', 'mr', 'mrs', 'ms', 'miss', 'sir', 'lady', 'lord', 'old', 'young',
    'big', 'little', 'dr', 'new', 'my', 'your', 'his', 'her', 'is', 'it', 'no', 'yes', 'h', 'ex', 'end', 'cg', 'ev', 'sc', 'bg']);
const NAME_CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u;
const NAME_SEP = /[\s・･·_-]+/u;
const KANA_RUN = /[\p{sc=Katakana}ー・]+|[\p{sc=Hiragana}ー]+/gu;
const KATA_ONLY = /^[\p{sc=Katakana}ー・]+$/u;
const KANA_ONLY = /^[\p{sc=Katakana}\p{sc=Hiragana}ー・]+$/u;
const KANA_SMALL = /^[ァィゥェォッャュョヮーぁぃぅぇぉっゃゅょゎヵヶ]/u;
const KANA_SMALL_NEXT = /^[ァィゥェォャュョヮーぁぃぅぇぉゃゅょゎ]/u;
const latWord = (x) => x.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const latToks = (v) => [...new Set(v.normalize('NFKC').replace(/([a-z])([A-Z])/g, '$1 $2').split(/[^A-Za-z]+/).map(latWord).filter((x) => x.length >= 3).map(fold))];
// Отрезки каны строки и их части по границам знаков (часть не начинается с маленькой и не обрывает слог): sub, rom (Хепберн, fold),
// cyr (Поливанов), где она в отрезке (ri — номер отрезка, i–j — знаки, rn — длина отрезка, whole — весь отрезок)
function kanaParts(s) {
    const out = [];
    let ri = -1;
    for (const m of String(s).matchAll(KANA_RUN)) {
        ri++;
        const run = [...m[0]];
        for (let i = 0; i < run.length; i++) {
            if (KANA_SMALL.test(run[i])) continue;
            for (let j = i + 2; j <= Math.min(run.length, i + 12); j++) {
                if (j < run.length && KANA_SMALL_NEXT.test(run[j])) continue;
                const sub = run.slice(i, j).join('');
                const rom = latWord(kanaRoman.hepburn(sub, { long: true }));
                out.push({ sub, rom: rom ? fold(rom) : '', cyr: kanaRoman.polivanov(sub).toLowerCase().replace(/ё/g, 'е'), whole: i === 0 && j === run.length, n: j - i, ri, i, j, rn: run.length });
            }
        }
    }
    return out;
}
// Написания людей для namesIn: people — [{ id, spells: [строки] }]
function namesCands(people) {
    return people.map(({ id, spells }) => ({ id, spells: spells.map((s) => {
        const sn = s.normalize('NFKC');
        const low = sn.toLowerCase();
        const cyr = /\p{sc=Cyrillic}/u.test(sn);
        const words = sn.split(NAME_SEP).map(latWord).filter(Boolean);
        const one = words.length === 1 ? words[0] : '';
        return { s, sn, low, cyr, cjk: NAME_CJK.test(sn), chars: [...sn].length, letters: [...sn.replace(/[^\p{L}]/gu, '')].length,
            re: null, one, fold: one ? fold(one) : '', cy: low.replace(/ё/g, 'е').replace(/[^\p{L}]/gu, '') };
    }) }));
}
// Целым словом: не внутри другого («Mia» в «Miami»). Собирается, только когда написание есть в строке подстрокой: написаний — сотни
const wordRe = (sp) => (sp.re = sp.re || new RegExp(`(?<![\\p{L}])${escRe(sp.low)}(?![\\p{L}])`, 'u'));
function namesIn(cands, fields, files) {
    const hits = [];
    for (const f of fields) {
        const vv = f.v.normalize('NFKC');
        const low = vv.toLowerCase();
        const kanaField = /[\p{sc=Hiragana}\p{sc=Katakana}]/u.test(f.v);
        // Части каны и слова латиницей поля — один раз на поле, поиск по ним — по ключу (первая часть с таким ключом, как по порядку):
        // кандидатов сотни, а поле с именами файлов — тысячи знаков
        let parts = null;
        let toks = null;
        const partsOf = () => {
            if (!parts) {
                parts = { sub: new Map(), rom: new Map(), cyr: new Map() };
                for (const x of kanaParts(f.v)) for (const key of ['sub', 'rom', 'cyr']) if (x[key] && !parts[key].has(x[key])) parts[key].set(x[key], x);
            }
            return parts;
        };
        for (const { id, spells } of cands) {
            for (const sp of spells) {
                if (sp.cjk) {
                    if (sp.chars < 2 || !vv.includes(sp.sn)) continue;
                    // Имя каной — где оно в своём отрезке каны (весь отрезок или часть слова)
                    const k = KATA_ONLY.test(sp.sn) ? partsOf().sub.get(sp.sn) : null;
                    hits.push({ p: id, sp, k: f.k, from: f.from, how: 'cjk', len: sp.chars, kana: KANA_ONLY.test(sp.sn), at: k });
                    continue;
                }
                if (sp.letters < 2) continue;
                if (low.includes(sp.low) && wordRe(sp).test(low)) { hits.push({ p: id, sp, k: f.k, from: f.from, how: 'word', len: sp.letters }); continue; }
                // Вариант латиницы (Rukina / Lukina): слово строки и имя одним словом совпали после fold
                if (!sp.cyr && sp.one.length >= 3) {
                    toks = toks || new Set(latToks(f.v));
                    if (toks.has(sp.fold)) { hits.push({ p: id, sp, k: f.k, from: f.from, how: 'fold', len: sp.letters }); continue; }
                }
                // Латиница и кириллица против каны названия
                if (!kanaField) continue;
                const k = sp.cyr ? partsOf().cyr.get(sp.cy) : sp.one ? partsOf().rom.get(sp.fold) : null;
                if (k) hits.push({ p: id, sp, k: f.k, from: f.from, how: 'kana', len: k.n, sub: k.sub, at: k });
            }
        }
    }
    // Отрезок каны целиком сложен из найденных имён (ケルシ+ピノ): шаги по частям от начала доходят до конца
    const runs = new Map();
    for (const h of hits) if (h.at) (runs.get(`${h.k}\n${h.at.ri}`) || runs.set(`${h.k}\n${h.at.ri}`, []).get(`${h.k}\n${h.at.ri}`)).push(h.at);
    const tiled = (h) => {
        const spans = [...new Map(runs.get(`${h.k}\n${h.at.ri}`).map((x) => [`${x.i},${x.j}`, x])).values()].sort((a, b) => a.i - b.i || a.j - b.j);
        const reach = new Set([0]);
        for (const x of spans) if (reach.has(x.i)) reach.add(x.j);
        return reach.has(h.at.rn);
    };
    let out = hits.filter((h) => {
        if (h.how === 'word' || h.how === 'fold') {
            const words = h.sp.low.match(/\p{L}+/gu) || [];
            if ((words.length === 1 && NAME_STOP.has(words[0])) || h.len < 3) return false;
        }
        if (h.how === 'kana' && h.len < 2) return false;
        // Имя каной — весь отрезок, или отрезок сложен из имён, или имя от 3 знаков начинает отрезок
        if (h.at && !(h.at.whole || tiled(h) || (h.at.i === 0 && h.at.j - h.at.i >= 3))) return false;
        return !(h.how === 'cjk' && !h.kana && h.len < 2);
    });
    // Вариант написания (fold) — от 4 букв и если то же слово не совпало точно с именем другого человека
    const plain = (h) => fold(h.sp.low.replace(/[^a-z]/g, ''));
    const exact = new Set(out.filter((h) => h.how === 'word').map((h) => `${h.k}\n${plain(h)}`));
    out = out.filter((h) => h.how !== 'fold' || (h.len >= 4 && !exact.has(`${h.k}\n${plain(h)}`)));
    // Имя внутри имени другого найденного в том же поле — того, чьё длиннее
    const inside = (a, b) => a.k === b.k && a.p !== b.p && [...a.sp.s].length < [...b.sp.s].length && b.sp.s.toLowerCase().includes(a.sp.s.toLowerCase());
    out = out.filter((h) => !out.some((o) => inside(h, o)));
    // Файлы кадров: имя — хотя бы в половине (одно имя в одном файле из многих — чужой слой: фон, предмет, второй план)
    const share = (h) => {
        if (!files.length) return 0;
        const one = h.sp.sn;
        const fw = h.sp.fold;
        let n = 0;
        for (const name of files) {
            const b = name.normalize('NFKC');
            if (h.how === 'cjk' ? b.includes(one) : h.how === 'fold' ? latToks(b).includes(fw) : h.how === 'word' ? wordRe(h.sp).test(b.toLowerCase()) : b.includes(h.sub || one)) n++;
        }
        return n / files.length;
    };
    const RANK_FROM = { title: 3, event: 2, file: 1 };
    const got = new Map();
    for (const h of out) {
        if (h.from === 'file' && share(h) < 0.5) continue;
        if ((RANK_FROM[got.get(h.p)] || 0) < RANK_FROM[h.from]) got.set(h.p, h.from);
    }
    return got;
}
// «Это разные люди» владельца (apart): пары ключей; склеенные раньше (was) — тоже его ключи
const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const membersOf = (p) => [p.id, ...asArray(p.was)];
const isApart = (apart, x, y) => apart.size > 0 && membersOf(x).some((a) => membersOf(y).some((b) => apart.has(pairKey(a, b))));
// Приметы каждого говорящего (лицо, спрайт, часто повторяющаяся картинка) и кто ещё с той же приметой: общие для склейки написаний
// (mergeSpellings) и склейки форм (mergeForms) — у игры только иероглифами написаний для первой нет, а формы есть
// → { marks: Map(ключ → { faces, sprites, pics, spells, by }), users: { faces|sprites|pics: Map(примета → [люди]) } }
function marksOf(list) {
    const sprites = portraits.spritesOf(list);
    const users = { faces: new Map(), sprites: new Map(), pics: new Map() };
    const marks = new Map();
    for (const p of list) {
        const face = [...p.faces].sort((a, b) => b[1] - a[1])[0]?.[0];
        const sp = sprites.get(p);
        const m = {
            faces: new Set([p.face, face].filter(Boolean)), sprites: new Set([sp && `${sp.f}#${sp.i}`, p.char && `${p.char.f}#${p.char.i}`].filter(Boolean)),
            pics: new Map([...p.pics].filter(([, x]) => x.f >= 2).map(([n, x]) => [n, x.f])), spells: new Map([[p.src, p.msgs]]), by: [],
        };
        for (const k of ['faces', 'sprites']) for (const sg of m[k]) (users[k].get(sg) || users[k].set(sg, []).get(sg)).push(p);
        for (const n of m.pics.keys()) (users.pics.get(n) || users.pics.set(n, []).get(n)).push(p);
        marks.set(p.id, m);
    }
    return { marks, users };
}
// Примета своя: у всех, у кого она есть, — эти двое (x, y); other — ещё кто сойдёт за своего (другое написание того же имени)
const ownSign = (users, kind, sign, x, y, rootOf, other = () => false) => (users[kind].get(sign) || []).every((p) => {
    const r = rootOf(p);
    return r === x || r === y || other(p);
});
// Склеить людей с одним именем в двух написаниях. Одно и то же имя (регистр, знаки, хирагана/катакана: «Ysolde» и «YSolde», «あけぼの»
// и «アケボノ») — один человек всегда. Кана и латиница одного имени по Хепберну или с вариантом романизации — остаток перевода:
// переводчик переименовал подпись не везде, и оба написания бывают в одном разговоре (Fallow Hearth: «リゼ» до середины сцены, «Lise»
// после) — склеиваем, если лица не разные. Вариант романизации в одном разговоре, а лица нет хоть у одного, — нужна ещё примета из
// игры (ниже): «Mai» без лица и «メイ» в одном разговоре — двое (ai/ei). То же имя по Хепберну («Hayashida» и «ハヤシダ» в одной сцене,
// ROSE HAVEN) и написания в разных событиях — остаток (Sun Post: «ネイリ» без лица в 22 непереведённых событиях, «Neili» с
// лицом neiri — в остальных). Остальное (вариант в одном письме, опечатка, две каны одного звучания) — только если за этим есть сама
// игра: то же лицо, тот же спрайт страницы, та же картинка на экране (их — больше половины её показов) или от NEAR_PLACES общих мест, —
// и никогда тех, кто говорит в одном списке команд (два говорящих в одном разговоре — двое: Tilly и Milly). Лицо, спрайт, картинка —
// примета, только если они свои: общий спрайт горожанки (townfolk02#3 у четырёх разных людей в одной игре) есть и у других говорящих,
// кроме написаний того же имени. Опечатка и короткое имя (меньше NEAR_SHORT букв) в одном письме — только по своему лицу или спрайту:
// Maria/Marie, Rin/Lin, Mari/Mary по общим местам — разные, Aine/Ayne со своим спрайтом — одна. Сказал владелец «это разные люди»
// (apart) — не склеиваем. Остаётся тот, у кого есть правки владельца или описания (keep — их ключи), потом герой Actors.json (ключ по
// номеру переживает новый перевод), иначе кто сказал больше; имя — его собственное, а не самое частое: новая версия игры с другим
// счётом реплик его не перевернёт. → [{ src, names: [все написания], by: [почему], other: { en?: написание латиницей у имени каной } }]
const NEAR_PLACES = 3;
async function mergeSpellings(list, { rootOf, absorb, keep, apart = new Set(), tick }) {
    const cand = list.map((p) => ({ p, spell: spellOf(p.src), key: nameKey(p.src), kana: /[\p{sc=Hiragana}\p{sc=Katakana}]/u.test(p.src) })).filter((x) => x.spell);
    if (cand.length < 2) return [];
    const spellBy = new Map(cand.map((c) => [c.p.id, c.spell]));
    const shows = new Map();
    for (const p of list) for (const [n, x] of p.pics) shows.set(n, (shows.get(n) || 0) + x.f);
    // Приметы каждого говорящего и кто ещё с той же приметой — по всем, не только по написаниям латиницей и каной
    const { marks, users } = marksOf(list);
    // Примета своя: у всех, у кого она есть, — эти двое (со склеенными в них) или другое написание того же имени (Nadia/Nadya/Nadja)
    const mine = (kind, sign, x, y, a, b) => ownSign(users, kind, sign, x, y, rootOf, (p) => {
        const sp = spellBy.get(p.id);
        return !!sp && !!(nearSpelling(sp, a) || nearSpelling(sp, b));
    });
    const touched = new Set();
    for (let a = 0; a < cand.length; a++) {
        await tick();
        for (let b = a + 1; b < cand.length; b++) {
            const [u, v] = [cand[a], cand[b]];
            const why = nearSpelling(u.spell, v.spell);
            if (!why) continue;
            const x = rootOf(u.p);
            const y = rootOf(v.p);
            if (x === y || isApart(apart, x, y)) continue;
            const [mx, my] = [marks.get(x.id), marks.get(y.id)];
            const lang = langTwins(x, y);
            const twin = overlaps(x.lists, y.lists) && lang;
            const met = overlaps(x.lists, y.lists) && !twin;
            const otherFace = mx.faces.size && my.faces.size && !overlaps(mx.faces, my.faces);
            const places = [...x.apps.keys()].filter((k) => y.apps.has(k)).length;
            const own = (kind) => [...mx[kind].keys()].some((k) => my[kind].has(k) && mine(kind, k, x, y, u.spell, v.spell));
            const ownPic = () => [...mx.pics].some(([n, f]) => my.pics.has(n) && (f + my.pics.get(n)) / (shows.get(n) || 1) > 0.5 && mine('pics', n, x, y, u.spell, v.spell));
            // strong — только своё лицо или спрайт
            const sign = (strong) => (own('faces') ? 'face' : own('sprites') ? 'sprite' : strong ? '' : ownPic() ? 'pic' : places >= NEAR_PLACES ? 'places' : '');
            let by = '';
            if (why === 'same' && u.key === v.key) by = 'same';
            else if (u.kana !== v.kana && why !== 'edit') {
                // Каждое написание — своей письменностью (lang): переведённая и непереведённая части игры или ветки языка. Лица тогда
                // не довод против: выражения лежат разными файлами (neiri1 и neiri3 у Neili, neiri5 у ネイリ — Sun Post)
                const s = lang ? 'languages' : otherFace ? '' : mx.faces.size && my.faces.size ? 'face' : met && why === 'variant' ? sign(false) : met ? 'same' : 'apart';
                by = s && `leftover ${s}`;
            } else if (!met && !otherFace) {
                const sg = sign(why === 'edit' || (why === 'variant' && diffLen(u.spell, v.spell) < NEAR_SHORT));
                by = sg && `${sg}${twin ? ', languages' : ''}`;
            }
            if (!by) continue;
            const [kx, ky] = [keep.has(x.id), keep.has(y.id)];
            const [ax, ay] = [x.actors.length > 0, y.actors.length > 0];
            const [prim, sec] = kx !== ky ? (kx ? [x, y] : [y, x]) : ax !== ay ? (ax ? [x, y] : [y, x]) : x.msgs >= y.msgs ? [x, y] : [y, x];
            absorb(prim, sec);
            const [mp, ms] = [marks.get(prim.id), marks.get(sec.id)];
            for (const k of ['faces', 'sprites']) for (const v2 of ms[k]) mp[k].add(v2);
            for (const [n, f] of ms.pics) mp.pics.set(n, (mp.pics.get(n) || 0) + f);
            for (const [s2, n] of ms.spells) mp.spells.set(s2, (mp.spells.get(s2) || 0) + n);
            mp.by.push(...ms.by);
            mp.by.push(`${u.p.src} ~ ${v.p.src}: ${why}, ${by}`);
            touched.add(prim.id);
        }
    }
    const out = [];
    for (const id of touched) {
        const p = rootOf({ id });
        if (!p || p.id !== id) continue;
        const spells = [...marks.get(id).spells].sort((a, b) => b[1] - a[1]);
        const lat = spells.find(([s2]) => /[A-Za-z]/.test(s2) && !CJK.test(s2));
        out.push({ src: p.src, names: spells.map(([s2]) => s2), by: marks.get(id).by, other: CJK.test(p.src) && lat ? { en: lat[0] } : {} });
    }
    return out;
}

// Одно имя кириллицей и латиницей — «Лорена» и «Lorena», «Синноске» и «Shinnosuke» (русский перевод, где часть карт осталась на
// английском). Кириллицу пишем латиницей (CYR) и сравниваем, как кану с латиницей (spellOf, nearSpelling: то же имя или вариант
// романизации, без опечаток). Осторожно: склеиваем, только если ровно одно из двух написаний — герой Actors.json и они ни разу не говорят
// в одном списке команд (двое в одном разговоре — двое: «Мари» и «Mary»). «Бассани» и «Bassani» без записи героя так не склеить —
// примет мало. «Это разные люди» владельца (apart) — не склеиваем. Остаток перевода — те же реплики: отпечаток описания — по своим
// появлениям (own), как у мыслей и форм, оплаченное не «устареет»
const CYR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's',
    т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
// Звание по-русски — слово английского звания («Сестра Марен» — «Sister Maren»): иначе первое слово не сошлось бы по буквам
const TITLES = { сестра: 'sister', доктор: 'doctor', капитан: 'captain', принцесса: 'princess', королева: 'queen', мисс: 'miss', мистер: 'mister', леди: 'lady', профессор: 'professor' };
// «х» — h, как её пишет английское имя (Хартман/Hartman, Хельга/Helga), «дж» — j (Джексон/Jackson); общая таблица CYR даёт «kh» и «dzh»
// (Хрома, Джунглей): пробуем оба — склейка возьмёт то, что сошлось. → [написания], первое — по таблице
function cyrSpells(src) {
    const t = plainOf(String(src || '')).replace(STYLE, '').normalize('NFKC').trim();
    if (!/\p{sc=Cyrillic}/u.test(t) || /[\p{sc=Latin}\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u.test(t)) return [];
    const word = (w, soft) => TITLES[w] || [...(soft ? w.replace(/дж/g, 'j').replace(/х/g, 'h') : w)].map((ch) => CYR[ch] ?? ch).join('');
    const make = (soft) => spellOf(t.toLowerCase().split(/(\s+)/).map((w) => (/^\s*$/.test(w) ? w : word(w, soft))).join(''));
    return [make(false), make(true)].filter((x, i, all) => x && (i === 0 || JSON.stringify(x) !== JSON.stringify(all[0])));
}
// Появления человека без реплик окна «Звание\N[n]» (tit) и без реплик, что ему дал новый разбор подписи (nw): так считалось до того,
// как эти реплики стали его. У старого прохода (people.json без nw) — как раньше
const ownOf = (p) => {
    const m = new Map();
    for (const [k, c] of p.apps) { const n = c - (p.tit.get(k) || 0) - (p.nw?.get(k) || 0); if (n > 0) m.set(k, n); }
    return m;
};
// Лица человека: клетки листа, с которыми он говорил, и его главная
const facesOf = (p) => new Set([...p.faces.keys(), p.face].filter(Boolean));
// Есть ли у двух людей общая карта (служебные события — то же место) или то же лицо. Лицо, которое носят больше двоих (worn: лицо →
// сколько людей), — не примета: это общий спрайт толпы или пустая клетка листа (в одной игре одну пустую клетку «носил» 141 человек),
// а пустые клетки отсеиваются только после склейки
const sharesPlace = (x, y, worn) => {
    const maps = (p) => new Set([...p.apps.keys()].map((k) => /^m\d+(?=e)/.exec(k)?.[0] || k));
    const [mx, my, fx, fy] = [maps(x), maps(y), facesOf(x), facesOf(y)];
    return [...mx].some((k) => my.has(k)) || [...fx].some((k) => fy.has(k) && (worn.get(k) || 0) <= 2);
};
async function mergeScripts(list, { rootOf, absorb, keep, apart, tick }) {
    const cyr = list.map((p) => ({ p, spells: cyrSpells(p.src) })).filter((x) => x.spells.length);
    if (!cyr.length) return [];
    const lat = list.filter((p) => /[A-Za-z]/.test(p.src) && !/[\p{sc=Cyrillic}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}]/u.test(p.src)).map((p) => ({ p, spell: spellOf(p.src) })).filter((x) => x.spell);
    const worn = new Map();
    for (const p of list) for (const f of facesOf(p)) worn.set(f, (worn.get(f) || 0) + 1);
    // Приметы — для пары, где героем Actors.json не записан никто (Сора/Sora): одного сходства имён мало
    const { marks, users } = marksOf(list);
    const out = [];
    for (const u of cyr) {
        await tick();
        for (const v of lat) {
            const hit = u.spells.map((sp) => [sp, nearSpelling(sp, v.spell)]).find(([, w]) => w === 'same' || w === 'variant');
            if (!hit) continue;
            const why = hit[1];
            const [x, y] = [rootOf(u.p), rootOf(v.p)];
            const twin = overlaps(x.lists, y.lists);
            if (x === y || isApart(apart, x, y) || (x.actors.length && y.actors.length) || (twin && !langTwins(x, y))) continue;
            // Вариант романизации (л/р, с/з, в/б) — не то же имя: «Лина» и героиня Rina из разных мест — разные люди. Нужны общая карта
            // или то же лицо; точное совпадение («Лорена»/«Lorena») идёт, как шло
            if (why === 'variant' && !sharesPlace(x, y, worn)) continue;
            // Герой Actors.json один — как шло. Не герой ни один (Сора/Sora, Ванесса/Vanessa): только со своим лицом, спрайтом или
            // картинкой, общей у них двоих и больше ни у кого (мало ли в игре «Мари» и «Mary»), и если они не говорят в одном разговоре
            if (!x.actors.length && !y.actors.length && (twin || !sameSign(marks, users, x, y, rootOf))) continue;
            const [kx, ky] = [keep.has(x.id), keep.has(y.id)];
            const [prim, sec] = kx !== ky ? (kx ? [x, y] : [y, x]) : x.actors.length !== y.actors.length ? (x.actors.length ? [x, y] : [y, x]) : x.msgs >= y.msgs ? [x, y] : [y, x];
            if (!prim.own) prim.own = ownOf(prim);
            absorb(prim, sec);
            out.push({ src: prim.src, names: [prim.src, sec.src], by: [`${u.p.src} ~ ${v.p.src}: ${why}, script${twin ? ', languages' : ''}`], other: {} });
        }
    }
    return out;
}
// Общая примета двоих, своя у них одних: лицо, спрайт страницы или картинка на экране (больше половины её показов у этих двоих)
function sameSign(marks, users, x, y, rootOf) {
    const [mx, my] = [marks.get(x.id), marks.get(y.id)];
    if (!mx || !my) return false;
    const own = (kind) => [...mx[kind].keys()].some((k) => my[kind].has(k) && ownSign(users, kind, k, x, y, rootOf));
    return own('faces') || own('sprites') || own('pics');
}

// Человек под частью имени: «Mori Saki» и «Saki», «Tetsuo Ogura» и «Ogura», «Baker-kun» и «Baker» — игра зовёт то полным именем,
// то коротким. Одно имя на другое по буквам — слишком мало («Old Man» и «Man», «Копия Соры» и «Сора»), поэтому только со своей приметой
// (sameSign: лицо, спрайт или картинка у них двоих и больше ни у кого), и если короткое имя — целое слово одного-единственного другого
// имени, не роль и не слово-пустышка, а звание-приставка («Copy», «Mother») не делает человека другим. В одном разговоре — двое
const NOT_SAME = /^(?:copy|clone|fake|double|shadow|ghost|doll|mother|father|sister|brother|old|young|little|big|kid|lady|lord|копия|клон|двойник|тень|призрак|кукла|мать|мама|отец|сестра|брат|старый|маленький|леди|лорд)$/iu;
const SUFFIX = /^(?:kun|chan|san|sama|kun|dono|senpai|sensei|кун|тян|сан|сама)$/iu;
async function mergeParts(list, { rootOf, absorb, keep, apart, tick }) {
    const word = (src) => String(plainOf(String(src || '')).replace(STYLE, '')).normalize('NFKC').split(/[\s・･·_-]+/u).filter(Boolean);
    const named = list.map((p) => ({ p, words: word(p.src) })).filter((x) => x.words.length && x.words.every((w) => /^[\p{L}']+$/u.test(w) && !CJK.test(w)));
    const { marks, users } = marksOf(list);
    const out = [];
    for (const u of named) {
        // Короткое имя — одно слово из 3+ букв, не роль и не пустое слово
        if (u.words.length !== 1 || [...u.words[0]].length < 3 || NAME_STOP.has(u.words[0].toLowerCase()) || peopleWords.isRole(u.p.src) || NOT_SAME.test(u.words[0])) continue;
        const low = u.words[0].toLowerCase();
        const full = named.filter((x) => x !== u && x.words.length > 1 && x.words.some((w) => w.toLowerCase() === low));
        await tick();
        if (full.length !== 1) continue;
        const [f] = full;
        // Остальные слова полного имени — не звание-приставка и не роль («Copy Sora»), кроме суффикса обращения («Baker-kun»)
        const rest = f.words.filter((w) => w.toLowerCase() !== low && !SUFFIX.test(w));
        if (rest.some((w) => NOT_SAME.test(w)) || peopleWords.isRole(f.p.src) || rest.length > 2) continue;
        const [x, y] = [rootOf(u.p), rootOf(f.p)];
        if (x === y || isApart(apart, x, y) || (x.actors.length && y.actors.length) || overlaps(x.lists, y.lists)) continue;
        if (!sameSign(marks, users, x, y, rootOf)) continue;
        const [kx, ky] = [keep.has(x.id), keep.has(y.id)];
        const [prim, sec] = kx !== ky ? (kx ? [x, y] : [y, x]) : x.actors.length !== y.actors.length ? (x.actors.length ? [x, y] : [y, x]) : x.msgs >= y.msgs ? [x, y] : [y, x];
        if (!prim.own) prim.own = ownOf(prim);
        absorb(prim, sec);
        out.push({ src: prim.src, names: [prim.src, sec.src], by: [`${u.p.src} ~ ${f.p.src}: part of name`], other: {} });
    }
    return out;
}

// Мысли, голос и формы одного человека («Мысли Кейн», «Xの心の声», «Голос X», «罗兰特初期»), потом пары «соединить с…» владельца.
// Мысли и голос — сама пометка примета: база находится (sceneCast.baseOf, одна на ряд «Кто в сцене» и проход) — склеены, остаётся
// база. Форма («Young Mary», 変身後) склеивается, только если у обоих своё общее лицо или спрайт и они не говорят в одном списке
// команд. «Это разные люди» (apart) действует на все три вида, иначе переключатель владельца отскочил бы обратно; «соединить с…»
// главнее apart. У формы остаётся герой Actors.json, иначе кто говорит больше. «Голос X» без найденной базы — голос без тела:
// человека нет (→ ключи, что убрать из запаса). Поглощённое запоминается в forms: «она же» и спойлеры у человека
async function mergeForms(list, { rootOf, at, absorb, apart, join, tick }) {
    const gone = new Set();
    // Отпечаток описания (h) считается по появлениям человека. Мысли, голос и форма — те же реплики другого имени: их влив не должен
    // менять h, иначе оплаченное описание станет «устарело», а «Дописать» купит его снова. Поэтому до первого влива запоминаем свои
    // появления (own); соединение владельца (owner) — настоящая правка состава, оно в отпечаток входит
    const take = (prim, sec, how) => {
        const apps = [...sec.apps.keys()];
        if (how !== 'owner' && !prim.own) prim.own = ownOf(prim);
        if (how === 'owner' && prim.own) for (const [k, c] of ownOf(sec)) prim.own.set(k, (prim.own.get(k) || 0) + c);
        absorb(prim, sec);
        (prim.forms = prim.forms || []).push({ id: sec.id, src: sec.src, how, apps });
    };
    const named = list.filter((p) => !sceneCast.formBase(p.src).how);
    const byName = new Map();
    for (const p of named) for (const sp of [p.src, ...asArray(p.alts)]) byName.set(sp, p);
    const marked = list.filter((p) => sceneCast.formBase(p.src).how);
    if (marked.length) {
        const { marks, users } = marksOf(list);
        for (const f of marked) {
            await tick();
            const { base, how } = sceneCast.formBase(f.src);
            const x0 = rootOf(f);
            const found = sceneCast.baseOf(base, byName.keys());
            const b = found && byName.get(found);
            const y0 = b && rootOf(b);
            if (!y0 || y0 === x0) { if (how === 'voice' && !f.actors.length && x0 === f) gone.add(f.id); continue; }
            if (isApart(apart, x0, y0)) continue;
            if (how === 'form') {
                const [mx, my] = [marks.get(x0.id), marks.get(y0.id)];
                const own = (kind) => mx && my && [...mx[kind]].some((k) => my[kind].has(k) && ownSign(users, kind, k, x0, y0, rootOf));
                if (overlaps(x0.lists, y0.lists) || !(own('faces') || own('sprites'))) continue;
                // Остаётся база: имя без пометки («Mary», а не «Young Mary»); форма остаётся, только если героем Actors.json записана она одна
                const formIsHero = f.actors.length > 0 && !b.actors.length && x0 === f;
                take(formIsHero ? x0 : y0, formIsHero ? y0 : x0, 'form');
                continue;
            }
            take(y0, x0, how);
        }
    }
    for (const pair of join) {
        const [a, b] = String(pair).split('|');
        const [x, y] = [at(a), at(b)];
        if (x && y && x !== y) take(x, y, 'owner');
    }
    return gone;
}

// Проход по игре: люди (герои Actors.json и говорящие), где каждый говорит и с кем, карты с событиями и переходами, порядок сюжета.
// У большой игры это секунды счёта: tick() отдаёт ход другим запросам (картинки той же карточки), итог тот же
// Свои клетки лиц человека — для игры (rpg-fixes: имени игра не показала — узнать по лицу): «лист#номер», если реплики людей прохода
// с этой клеткой — не меньше CELL_MIN и его среди них не меньше CELL_SHARE; «лист#*» — весь лист носил только он (тогда его клетки
// отдельно не нужны). Лист — первым, потом чаще носимые; не больше CELLS_MAX. Лицо и имя, где есть оба, почти всегда совпадают. → Map(ключ → [клетки])
const CELL_SHARE = 0.8;
const CELL_MIN = 3;
const CELLS_MAX = 8;
function cellsOf(list) {
    const cells = new Map();
    const sheets = new Map();
    const bump = (m, k, id, n) => { const x = m.get(k) || m.set(k, new Map()).get(k); x.set(id, (x.get(id) || 0) + n); };
    for (const p of list) for (const [f, n] of p.faces) { bump(cells, f, p.id, n); bump(sheets, f.slice(0, f.lastIndexOf('#')), p.id, n); }
    const owner = (by, share) => {
        let all = 0, best = '', top = 0;
        for (const [id, n] of by) { all += n; if (n > top) { top = n; best = id; } }
        return all >= CELL_MIN && top >= share * all ? [best, all] : null;
    };
    const out = new Map();
    const add = (id, k, n) => (out.get(id) || out.set(id, []).get(id)).push([k, n]);
    const whole = new Map();
    for (const [f, by] of sheets) { const o = owner(by, 1); if (o) { whole.set(f, o[0]); add(o[0], `${f}#*`, 1e15 + o[1]); } }
    for (const [c, by] of cells) { const o = owner(by, CELL_SHARE); if (o && whole.get(c.slice(0, c.lastIndexOf('#'))) !== o[0]) add(o[0], c, o[1]); }
    for (const [id, mine] of out) out.set(id, mine.sort((a, b) => b[1] - a[1]).slice(0, CELLS_MAX).map(([k]) => k));
    return out;
}

async function walk(d, { keep = new Set(), apart = new Set(), join = new Set() } = {}) {
    const tick = slicer();
    const sys = (await d.read('System.json')) || {};
    const actors = asArray(await d.read('Actors.json')).filter((a) => a && Number.isInteger(a.id));
    const infos = asArray(await d.read('MapInfos.json')).filter((x) => x && Number.isInteger(x.id));
    const ceList = asArray(await d.read('CommonEvents.json')).filter((c) => c && Number.isInteger(c.id));
    const party = asArray(sys.partyMembers).filter(Number.isInteger);
    const actorName = new Map(actors.map((a) => [a.id, plainOf(String(a.name || '')).trim()]));
    const ctx = { subst: substOf(actorName, party), faceActor: new Map(), game: { vars: {}, generic: {}, actorName, party }, dict: null };
    const pool = new Map();
    const variant = new Map();      // имя (sceneCast.norm) → ключ человека
    const blank = (id, src) => ({ id, src, actors: [], nickname: '', profile: '', nicknameRaw: '', profileRaw: '', hn: '', hp: '', face: null, party: false, msgs: 0, faces: new Map(), apps: new Map(), char: null, pics: new Map(), stacks: new Map(), pages: new Map(), labels: new Map(), cues: new Map(), lists: new Set(), scr: {}, tit: new Map(), nw: new Map() });
    // Прозвище → имена героев, у кого оно есть. Прозвище у героев с разными именами — пометка автора, а не облик одного человека
    // («Support», «Plot Use», «Doll» у пяти героинь Clockwork Vale, «Main character» у всех в Tidecaller)
    const nickKey = (s) => plainOf(String(s || '')).replace(/\s+/g, ' ').trim().toLowerCase();
    const nickNames = new Map();
    const nicksOf = new Map();      // ключ человека → его прозвища (сырые): повтор — не новый облик
    for (const a of actors) {
        const k = nickKey(a.nickname);
        const n = sceneCast.norm(actorName.get(a.id));
        if (k && n) (nickNames.get(k) || nickNames.set(k, new Set()).get(k)).add(n);
    }
    // Герои Actors.json: одно имя — один человек (у части игр герой записан дважды: без лица и с лицом). Пометка автора в скобках
    // («Bram (for Sprites)», «(dummy)», «（立ち絵用）» — Wren) — не часть имени: человек — «Bram», прежнее написание ведёт к нему же
    for (const a of actors) {
        const raw = actorName.get(a.id);
        const src = raw.replace(DEV_NOTE, '').trim() || raw;
        const n = sceneCast.norm(src);
        if (!n) continue;
        let key = variant.get(n);
        const again = !!key;
        if (!key) { key = `a${a.id}`; pool.set(key, blank(key, src)); variant.set(n, key); }
        if (src !== raw && sceneCast.norm(raw) && !variant.has(sceneCast.norm(raw))) variant.set(sceneCast.norm(raw), key);
        // Отпечаток описания (h) — по прежнему написанию: оплаченное описание «Bram (for Sprites)» не «устаревает» от снятой пометки
        if (src !== raw && !again) pool.get(key).hsrc = raw;
        const p = pool.get(key);
        p.actors.push(a.id);
        // Отпечаток описания (h) — по прозвищу и профилю так, как их брали раньше (первая запись с ними, перенос сжат): иначе оплаченное
        // описание «устарело» бы из-за одного вида строки
        if (!p.hn && a.nickname) p.hn = clip(plainOf(ctx.subst(a.nickname)), 40);
        if (!p.hp && a.profile) p.hp = clip(plainOf(ctx.subst(a.profile)), 300);
        // Ещё одна запись героя с тем же именем и своим прозвищем — его облик («Alt Look» у третьей Greta в Oakshade): прозвище —
        // в «она же» (под замком «Без спойлеров» не видно, как форма), а не в «Из игры». Запись без прозвища — та же героиня (с лицом и без).
        // Не облик: то же прозвище, что у первой записи или у прежнего облика (Jun — «Head of the Minase Family» четырежды), само имя
        // («Житель B» у второго «Жителя»), пометка у героев с разными именами. Прозвище следующей записи в «Из игры» не идёт никогда
        // (пометка «Support» стала бы прозвищем), её профиль — если у первой его нет
        const nick = nickKey(a.nickname);
        const had = nicksOf.get(key) || nicksOf.set(key, new Set([nickKey(p.src)])).get(key);
        const look = again && !!nick && !had.has(nick) && nick !== nickKey(src) && (nickNames.get(nick)?.size || 0) < 2;
        if (nick) had.add(nick);
        if (look) (p.looks = p.looks || []).push({ id: `a${a.id}`, src: clip(plainOf(ctx.subst(a.nickname)), 40) });
        else {
            if (!again && a.nickname) p.nickname = clip(plainOf(ctx.subst(a.nickname)), 40);
            if (!p.profile && a.profile) p.profile = clipLines(ctx.subst(a.profile), 300);
            // Сырые строки Actors.json: перевод игры ищет их, а не обработанные (коды подставлены, перенос сжат, обрезано)
            if (!again && a.nickname) p.nicknameRaw = String(a.nickname).slice(0, 400);
            if (!p.profileRaw && a.profile) p.profileRaw = String(a.profile).slice(0, 1200);
        }
        if (!p.face && a.faceName) p.face = `${a.faceName}#${Number(a.faceIndex) || 0}`;
        if (!p.char && a.characterName) p.char = { f: String(a.characterName), i: Number(a.characterIndex) || 0 };
        if (party.includes(a.id)) p.party = true;
        const face = a.faceName ? `${a.faceName}#${Number(a.faceIndex) || 0}` : '';
        if (face && !ctx.faceActor.has(face)) ctx.faceActor.set(face, src);
    }
    // Имя до разделителя («セイベル» у «セイベル・フォン・オルダン») — тот же человек, если оно не чьё-то ещё
    for (const p of [...pool.values()]) { const g = sceneCast.norm(givenOf(p.src)); if (g && !variant.has(g)) variant.set(g, p.id); }

    // Словарь подписей игры (utils/speaker.js) — предварительный проход по тем же спискам команд: значения \V по всей игре, герои-ячейки
    // 320, потом все реплики (какие формы подписи игра пишет и какие имена знает). Карты целиком не держим (у крупной игры они весят
    // сотни МБ разобранными): от каждой остаются только команды, что читает разбор подписи, остальное прочь; основной проход читает карту заново.
    // Словарь лежит в проходе (dict): его берут плеер сцен и «Кто в сцене» (services/speakers.js)
    const SAY_CODES = new Set([101, 401, 122, 320, 303]);
    const slim = (list) => asArray(list).filter((c) => c && SAY_CODES.has(c.code));
    const mapLists = [];
    for (const info of infos) {
        const map = await d.read(`Map${String(info.id).padStart(3, '0')}.json`);
        for (const e of asArray(map?.events)) if (e) for (const pg of asArray(e.pages)) mapLists.push(slim(pg?.list));
        await tick();
    }
    const allLists = () => [...mapLists, ...ceList.map((c) => slim(c.list))];
    {
        const lists = allLists();
        const vars = speaker.gameVars(lists);
        const generic = speaker.gameRenames(lists, actorName);
        ctx.game = { vars, generic, actorName, party };
        const learn = speaker.learner([...actorName.values()].filter(Boolean));
        for (const list of lists) {
            speaker.eachSay(list, ctx.game, (i, p, orig, env) => {
                const titled = TITLED.exec(String(p[4] ?? '').replace(NOT_N, '').trim());
                const hero = titled && !JOINED.test(titled[1].trim()) ? ctx.subst(`\\N[${titled[2]}]`).trim() : '';
                learn.add(hero || p[4], orig, env);
            });
            await tick();
        }
        ctx.dict = learn.dict({ vars, generic });
    }

    const speakers = new Map();     // имя → как человек, пока не ясно, войдёт ли он в запас
    const together = new Map();     // место → Set(ключ или «n:имя»)
    const texts = [];
    const exits = new Map();        // карта → Set(карт), куда с неё переходят
    const callers = new Map();      // общее событие → Set(мест, откуда его зовут)
    const cePages = new Map();      // общее событие → Set(«место|лист#номер» страниц с картинкой персонажа, откуда его зовут)
    const maps = {};
    // Картинки на экране у реплик (peoplePics): только файлы, что есть в img/pictures; F, O — у всех говорящих
    const picFiles = await portraits.listImgs(d.root, 'pictures');
    const picKnown = (name) => { const k = String(name || '').toLowerCase(); return picFiles.has(k) ? k : ''; };
    const tags = await tagsLib.tagsOf(d.root, picFiles, actorName, (n) => (sceneCast.norm(n) || n).toLowerCase()).catch(() => ({ codes: new Map(), byActor: new Map(), byName: new Map() }));
    const ceFx = portraits.ceEffects(ceList);
    // Облачко перед репликой (peoplePics.cuesOf) и имена событий карт: главная картинка события на карте и по имени события
    const mainByMap = new Map();
    const evNames = new Map();
    const imgOfPage = (pg) => { const im = pg && pg.image; return im && im.characterName ? `${im.characterName}#${Number(im.characterIndex) || 0}` : ''; };
    const picF = new Map();
    const picO = new Map();
    // Реплики для собственных имён игры (sceneLangs.namesOf): нужны, только если игра везёт переводы
    const ownMsgs = (await sceneLangs.detect(d.root).catch(() => [])).length ? new Map() : null;
    let listNo = 0;
    const visit = (list, place, mapId, image = '', service = false, evImg = () => '') => {
        let msgs = 0;
        const li = ++listNo;
        const ms = messagesIn(list, ctx);
        const snaps = portraits.snapsOf(list, ms, ceFx, picKnown, tags.codes);
        const cues = portraits.cuesOf(list, ms, image, evImg);
        for (const m of ms) {
            msgs++;
            const sc = textScript(m.raw.join('\n'));
            if (texts.length < TEXTS_MAX) texts.push(m.raw.join('\n'));
            if (ownMsgs && (ownMsgs.size < OWN_MSGS_MAX || ownMsgs.has(m.key))) {
                const e = ownMsgs.get(m.key) || ownMsgs.set(m.key, { names: new Set(), box: m.boxRaw }).get(m.key);
                for (const n of m.names) e.names.add(n);
            }
            for (const name of m.names) {
                const key = variant.get(name);
                const s = key ? pool.get(key) : (speakers.get(name) || speakers.set(name, blank('', name)).get(name));
                portraits.seen(s, snaps.get(m.i), place, image, picF, picO);
                if (cues.has(m.i) && !service) s.cues.set(cues.get(m.i), (s.cues.get(cues.get(m.i)) || 0) + 1);
                s.msgs++;
                s.lists.add(li);
                if (sc) { s.scr = s.scr || {}; s.scr[sc] = (s.scr[sc] || 0) + 1; }
                if (m.label && s.labels.size < 20) s.labels.set(m.label, (s.labels.get(m.label) || 0) + 1);
                s.apps.set(place, (s.apps.get(place) || 0) + 1);
                if (m.titled) s.tit.set(place, (s.tit.get(place) || 0) + 1);
                if (m.fresh && m.fresh.includes(name)) s.nw.set(place, (s.nw.get(place) || 0) + 1);
                if (m.face) s.faces.set(m.face, (s.faces.get(m.face) || 0) + 1);
                (together.get(place) || together.set(place, new Set()).get(place)).add(key || `n:${name}`);
            }
            // «Herb DoctorTobo» в ряду «Кто в сцене» — тот же герой
            const glued = m.alias && sceneCast.norm(m.alias);
            if (glued && m.names.length === 1 && variant.has(m.names[0]) && !variant.has(glued)) variant.set(glued, variant.get(m.names[0]));
        }
        for (const c of list) {
            const p = c && Array.isArray(c.parameters) ? c.parameters : null;
            if (!p) continue;
            if (c.code === 201 && p[0] === 0 && Number.isInteger(p[1]) && mapId) (exits.get(mapId) || exits.set(mapId, new Set()).get(mapId)).add(p[1]);
            if (c.code === 117 && Number.isInteger(p[0])) (callers.get(p[0]) || callers.set(p[0], new Set()).get(p[0])).add(place);
            if (c.code === 117 && Number.isInteger(p[0]) && image && !service) (cePages.get(p[0]) || cePages.set(p[0], new Set()).get(p[0])).add(`${place}|${image}`);
        }
        return msgs;
    };
    for (const info of infos) {
        const map = await d.read(`Map${String(info.id).padStart(3, '0')}.json`);
        if (!map) continue;
        const ev = {};
        // Служебная карта (комната воспоминаний, выбор сцен, отладка): её страницы зовут сцены, но человек там не стоит
        const service = NOT_PLACE.test(String(info.name || '')) || NOT_PLACE.test(String(map.displayName || ''));
        const mains = new Map();
        for (const e of asArray(map.events)) {
            if (!e || !Number.isInteger(e.id)) continue;
            const imgs = new Map();
            for (const pg of asArray(e.pages)) { const im = imgOfPage(pg); if (im) imgs.set(im, (imgs.get(im) || 0) + 1); }
            const main = [...imgs].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
            if (main) mains.set(e.id, main);
            const nn = (sceneCast.norm(eventName(e.name)) || eventName(e.name)).toLowerCase();
            if (nn && !service) for (const [im, c] of imgs) { const m = evNames.get(nn) || evNames.set(nn, new Map()).get(nn); m.set(im, (m.get(im) || 0) + c); }
        }
        mainByMap.set(info.id, mains);
        for (const e of asArray(map.events)) {
            if (!e || !Number.isInteger(e.id)) continue;
            await tick();
            let msgs = 0;
            // Реплик на каждой странице: «Открыть сцену» у строки описания начинает сцену её страницы с этой реплики (refOf). Номера страниц
            // нужны, как только реплики есть не на нулевой странице: иначе refOf ищет сцену p0 и падает на первую сцену события
            const pages = asArray(e.pages).map((pg) => (pg ? visit(asArray(pg.list), `m${info.id}e${e.id}`, info.id, imgOfPage(pg), service, (cid) => mains.get(cid) || '') : 0));
            for (const n of pages) msgs += n;
            if (msgs) ev[e.id] = pages.some((n, i) => n && i > 0) ? [eventName(e.name), msgs, pages] : [eventName(e.name), msgs];
        }
        maps[info.id] = { shown: placeOf(map.displayName), named: String(map.displayName || '').trim() ? 1 : 0, editor: placeOf(info.name), order: Number(info.order) || 0, ev, raw: String(map.displayName || '').trim() };
    }
    const talking = Object.values(maps).filter((m) => Object.keys(m.ev).length);
    const onScreen = talking.length && talking.filter((m) => m.named).length >= talking.length / 4;
    for (const m of Object.values(maps)) {
        const name = onScreen ? m.shown : m.editor;
        m.src = name ? placeKey(name) : '';
        // raw — имя на экране как в файле игры («宿屋２階»): перевод игры ищет именно его, а не src без этажа и пометок. Только у мест
        // с экранным именем: имена редактора игра не показывает, и перевода у них нет
        if (!onScreen || !m.shown || m.raw === m.src) delete m.raw;
        delete m.shown; delete m.named; delete m.editor;
    }
    const ces = {};
    for (const c of ceList) {
        // Общее событие, которое зовут с одной карты, видит события этой карты (облачко на «этом» событии без карты не узнать)
        const from = [...(callers.get(c.id) || [])].map((x) => /^m(\d+)e/.exec(x)?.[1]);
        const one = from.length && from.every((x) => x && x === from[0]) ? mainByMap.get(Number(from[0])) : null;
        await tick();
        const msgs = visit(asArray(c.list), `ce${c.id}`, 0, '', false, (cid) => (one && one.get(cid)) || '');
        if (msgs) ces[c.id] = { name: eventName(c.name), msgs };
    }

    // Порядок сюжета: первая карта, дальше по переходам вширь; куда переходом не попасть — по порядку редактора
    const rank = new Map();
    const startMap = Number.isInteger(sys.startMapId) && maps[sys.startMapId] ? sys.startMapId : Number(Object.keys(maps)[0]) || 0;
    for (const queue = startMap ? [startMap] : []; queue.length;) {
        const m = queue.shift();
        if (rank.has(m) || !maps[m]) continue;
        rank.set(m, rank.size);
        for (const x of exits.get(m) || []) if (!rank.has(x)) queue.push(x);
    }
    for (const m of Object.keys(maps).map(Number).sort((a, b) => maps[a].order - maps[b].order || a - b)) if (!rank.has(m)) rank.set(m, rank.size);
    for (const [m, info] of Object.entries(maps)) info.rank = rank.get(Number(m));
    // Общее событие — по тем, кто его зовёт (до глубины 3). Ответ запоминаем: у большой игры зовущих тысячи, а о месте спрашивают
    // при каждой сортировке появлений и картинок
    const ceRank = new Map();
    const placeRank = (place, depth = 0) => {
        const m = /^m(\d+)e(\d+)$/.exec(place);
        if (m) return (rank.get(Number(m[1])) ?? 1e6) * 1e5 + Number(m[2]);
        const key = `${depth}|${place}`;
        if (ceRank.has(key)) return ceRank.get(key);
        const ce = Number(place.slice(2));
        const from = depth < 3 ? [...(callers.get(ce) || [])].map((x) => placeRank(x, depth + 1)) : [];
        const r = from.length ? Math.min(...from) + 0.5 : 1e12 + ce;
        ceRank.set(key, r);
        return r;
    };

    // Запас говорящих без записи в Actors.json: от POOL_MIN реплик, больше всех говорящие
    for (const [name, s] of [...speakers].filter(([n, s]) => s.msgs >= POOL_MIN && !NOT_PERSON.test(n) && !speaker.serviceName(n) && (sceneCast.formBase(n).how || !sceneCast.noBody(n))).sort((a, b) => b[1].msgs - a[1].msgs).slice(0, POOL_MAX)) {
        const key = `s${sha(name).slice(0, 10)}`;
        pool.set(key, { ...s, id: key });
        variant.set(name, key);
    }
    // Один человек, названный на разных языках (Lorena: 洛蕾娜 / ロレナ / Lorena): те же места, сравнимое число реплик, разное письмо —
    // склеиваем (не меньше 4 общих мест: два разных человека в одной сцене на этом не сойдутся). Остаётся тот, у кого есть запись
    // в Actors.json, иначе кто сказал больше; имена остальных ведут к нему
    const alias = new Map();
    const scriptOf = (t) => (/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u.test(t) ? 'cjk' : /\p{sc=Cyrillic}/u.test(t) ? 'cyr' : /[A-Za-z]/.test(t) ? 'lat' : 'x');
    const dupCand = [...pool.values()].filter((p) => p.apps.size >= 4).map((p) => ({ p, msgs: p.msgs, apps: new Set(p.apps.keys()), script: scriptOf(p.src) }));
    // По ключу, а не по объекту: склеенного уже нет в pool, а цепочка «a → b → c» должна дойти до конца
    const rootId = (id) => { while (alias.has(id)) id = alias.get(id); return id; };
    const rootOf = (p) => pool.get(rootId(p.id));
    const add = (m, n) => { for (const [k, c] of n) m.set(k, (m.get(k) || 0) + c); };
    const absorb = (prim, sec) => {
        prim.msgs += sec.msgs;
        add(prim.apps, sec.apps); add(prim.tit, sec.tit); add(prim.nw, sec.nw); add(prim.faces, sec.faces); add(prim.pages, sec.pages); add(prim.stacks, sec.stacks); add(prim.cues, sec.cues); add(prim.labels, sec.labels);
        for (const [n, c] of sec.pics) {
            const t = prim.pics.get(n) || prim.pics.set(n, { f: 0, o: 0, ev: new Set() }).get(n);
            t.f += c.f; t.o += c.o; for (const e of c.ev) t.ev.add(e);
        }
        for (const l of sec.lists) prim.lists.add(l);
        prim.scr = prim.scr || {};
        for (const [k, c] of Object.entries(sec.scr || {})) prim.scr[k] = (prim.scr[k] || 0) + c;
        // Запись Actors.json (лицо, спрайт, отряд, профиль) — тому, кто остаётся, если у него своей нет
        if (sec.actors.length) {
            prim.actors.push(...sec.actors);
            prim.face = prim.face || sec.face; prim.char = prim.char || sec.char; prim.party = prim.party || sec.party;
            prim.nickname = prim.nickname || sec.nickname; prim.profile = prim.profile || sec.profile;
            prim.nicknameRaw = prim.nicknameRaw || sec.nicknameRaw; prim.profileRaw = prim.profileRaw || sec.profileRaw;
            prim.hn = prim.hn || sec.hn; prim.hp = prim.hp || sec.hp;
            if (sec.looks) prim.looks = [...(prim.looks || []), ...sec.looks];
        }
        // alts — написания склеенных, рядом с их ключами в was: по ним ищутся имена, пол и картинки (закрепление «Lise» у «リゼ»)
        prim.was = [...(prim.was || []), sec.id, ...(sec.was || [])];
        prim.alts = [...(prim.alts || []), sec.src, ...(sec.alts || [])];
        if (sec.forms) prim.forms = [...(prim.forms || []), ...sec.forms];
        alias.set(sec.id, prim.id);
    };
    // Пары сверяем по тому, что было до склейки: после неё у героя уже втрое больше реплик, и третье написание не сошлось бы по числу
    for (let a = 0; a < dupCand.length; a++) {
        await tick();
        for (let b = a + 1; b < dupCand.length; b++) {
            const [u, v] = [dupCand[a], dupCand[b]];
            const [x, y] = [rootOf(u.p), rootOf(v.p)];
            if (x === y || (x.actors.length && y.actors.length) || u.script === v.script || u.script === 'x' || v.script === 'x' || isApart(apart, x, y)) continue;
            const inter = [...u.apps].filter((k) => v.apps.has(k)).length;
            const jac = inter / (u.apps.size + v.apps.size - inter);
            if (inter < 4 || jac < 0.6 || Math.min(u.msgs, v.msgs) / Math.max(u.msgs, v.msgs, 1) < 0.5) continue;
            const [prim, sec] = x.actors.length || (!y.actors.length && x.msgs >= y.msgs) ? [x, y] : [y, x];
            absorb(prim, sec);
        }
    }
    const merged = await mergeSpellings([...pool.values()].filter((p) => !alias.has(p.id)), { rootOf, absorb, keep, apart, tick });
    merged.push(...await mergeScripts([...pool.values()].filter((p) => !alias.has(p.id)), { rootOf, absorb, keep, apart, tick }));
    merged.push(...await mergeParts([...pool.values()].filter((p) => !alias.has(p.id)), { rootOf, absorb, keep, apart, tick }));
    // Мысли, голос и формы человека, потом «соединить с…» владельца: до переназначения variant, иначе строки и сцены поглощённого
    // потеряли бы человека. «Голос X» без найденного X — голос без тела, не человек
    const gone = await mergeForms([...pool.values()].filter((p) => !alias.has(p.id)), { rootOf, at: (key) => pool.get(rootId(key)), absorb, apart, join, tick });
    for (const id of gone) { pool.delete(id); for (const [name, key] of variant) if (key === id) variant.delete(name); }
    for (const [name, key] of variant) if (alias.has(key)) variant.set(name, rootId(key));
    for (const id of alias.keys()) pool.delete(id);
    const cellsBy = cellsOf(pool.values());
    const address =addressCounter([...pool.values()].map((p) => p.src), new Map([...actorName].filter(([, n]) => n)), '');
    for (const t of texts) { address.add(t); await tick(); }
    const genderOf = address.done();
    // Как зовут людей на en/ru/de по данным самой игры: только тех, чьё имя иероглифами
    const own = { en: {}, ru: {}, de: {} };
    const ownWho = [...pool.values()].filter((p) => CJK.test(p.src)).map((p) => ({ src: p.src, actor: p.actors[0] || 0 }));
    if (ownWho.length) {
        const msgs = [...(ownMsgs || [])].map(([key, x]) => ({ key, names: [...x.names], box: x.box }));
        const wanted = { msgs: new Map(msgs.map((x) => [x.key, x.key.split('\n')])), optSets: new Set(), opts: new Set(), names: new Set([...ownWho.map((x) => x.src), ...msgs.map((x) => x.box && sceneLangs.stripTags(x.box)).filter(Boolean)]) };
        Object.assign(own, await sceneLangs.namesOf(d.root, async () => wanted, msgs, ownWho).catch((e) => { console.warn(`[Кто есть кто] имена из данных игры не прочитались: ${e.message}`); return own; }));
    }
    // Склеенное написание латиницей у имени каной — тоже перевод самой игры: «リゼ» в английском переводе — «Lise»
    for (const m of merged) for (const [lang, name] of Object.entries(m.other)) if (own[lang] && !own[lang][m.src]) own[lang][m.src] = name;
    const profiles = new Map([...pool.values()].filter((p) => p.profile || p.nickname).map((p) => [p.src, `${p.profile} ${p.nickname}`]));
    const people = [];
    const faceIdx = new Map();
    // Спрайт: у героя отряда — из Actors.json, у остальных — страницы событий, где он говорит больше всех. Враг — по точному имени
    // Реплики общего события, которое зовёт страница, — тоже её (во второй круг, peoplePics.spritesOf): сцена с массажистом вынесена в
    // общее событие, а стоит он на карте. Страницы служебных карт не в счёт: в комнате воспоминаний стоят значки сцен, а не люди
    const viaCe = new Map();
    for (const p of pool.values()) {
        for (const [pl, n] of p.apps) {
            const ce = /^ce(\d+)$/.exec(pl);
            for (const k of (ce && cePages.get(Number(ce[1]))) || []) { const m = viaCe.get(p) || viaCe.set(p, new Map()).get(p); m.set(k, (m.get(k) || 0) + n); }
        }
    }
    const sprites = portraits.spritesOf([...pool.values()], viaCe);
    const enemyBy = new Map();
    // Враг с именем человека: без «Lv60» и множественного числа на конце («Slimes»), и «Varnis, the Second General» — по «Varnis»
    // (от 4 знаков: «Dragon the Great» не должен стать любым «Dragon»)
    const enemyKey = (t) => (sceneCast.norm(plainOf(String(t || ''))) || '').toLowerCase().replace(/\s*(?:lv|level)\.?\s*\d+\s*$/i, '').trim().replace(/(?<=[a-z]{3})s$/, '');
    for (const e of asArray(await d.read('Enemies.json'))) {
        if (!e || !e.battlerName) continue;
        const full = enemyKey(e.name);
        const head = full.split(/\s*[,，、]\s*|\s+the\s+/)[0].trim();
        for (const k of [full, head.length >= 4 ? head : '']) if (k && !enemyBy.has(k)) enemyBy.set(k, String(e.battlerName));
    }
    // Картинки героев Actors.json для «актёр»: спрайт не только у отряда
    const playerImgs = actors.filter((a) => party.includes(a.id) && a.characterName).map((a) => `${a.characterName}#${Number(a.characterIndex) || 0}`);
    // По всем написаниям склеенного: событие на карте могут звать «Lise», а говорит она «リゼ»
    const normOf = (src) => (sceneCast.norm(src) || src).toLowerCase();
    const evImgOf = (srcs) => {
        const m = new Map();
        for (const k of new Set(srcs.map(normOf))) for (const [im, c] of evNames.get(k) || []) m.set(im, (m.get(im) || 0) + c);
        return [...m].sort((a, b) => b[1] - a[1]).slice(0, 3);
    };
    const pf = {};
    for (const p of pool.values()) {
        await tick();
        const apps = [...p.apps].sort((a, b) => placeRank(a[0]) - placeRank(b[0]));
        // Лицо: своё из Actors.json, иначе то, с которым он чаще говорит
        const face = p.face || [...p.faces].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
        const [f, i] = face ? [face.slice(0, face.lastIndexOf('#')), Number(face.slice(face.lastIndexOf('#') + 1)) || 0] : ['', 0];
        if (f) (faceIdx.get(f) || faceIdx.set(f, new Set()).get(f)).add(i);
        const mapsOf = [...new Set(apps.map(([x]) => /^m(\d+)e/.exec(x)?.[1]).filter(Boolean).map(Number))];
        const cesOf = [...new Set(apps.map(([x]) => /^ce(\d+)$/.exec(x)?.[1]).filter(Boolean).map(Number))];
        const kept = apps.slice(0, APPS_MAX);
        // Появления для отпечатка (h): свои, без реплик окна «Звание\N[n]» — раньше их говорил отдельный «Herb DoctorTobo», герою они
        // не принадлежали, и оплаченное описание не должно «устареть» из-за нового чтения
        // Говорящий, которого прежний разбор не видел вовсе (все его реплики — новых форм), — по всем своим: оплаченного у него нет
        const own = p.own || ownOf(p);
        const keptOwn = [...(own.size || p.actors.length ? own : ownOf({ ...p, nw: null }))].sort((a, b) => placeRank(a[0]) - placeRank(b[0])).slice(0, APPS_MAX);
        const { pics, stacks } = portraits.summary(p, picF, picO, placeRank);
        for (const n of [...pics.map((c) => c.n), ...stacks.flatMap(([st]) => st.map((l) => l[1]))]) pf[n] = picFiles.get(n);
        const sprite = p.party && p.char ? { ...p.char, n: 0 } : sprites.get(p) || null;
        const srcs = [p.src, ...asArray(p.alts)];
        people.push({
            id: p.id, src: p.src, actor: p.actors[0] || 0, party: p.party, nickname: p.nickname, profile: p.profile, msgs: p.msgs, ...(p.looks ? { looks: p.looks } : {}),
            ...(p.nicknameRaw || p.profileRaw ? { nicknameRaw: p.nicknameRaw, profileRaw: p.profileRaw } : {}),
            ...(p.forms ? { forms: p.forms.map(({ id: fid, src, how, apps }) => ({ id: fid, src, how, maps: [...new Set(apps.map((x) => /^m(\d+)e/.exec(x)?.[1]).filter(Boolean).map(Number))], ces: [...new Set(apps.map((x) => /^ce(\d+)$/.exec(x)?.[1]).filter(Boolean).map(Number))] })) } : {}),
            face: f ? { f, i } : null, gender: dbGender(p.src, profiles, genderOf), apps: kept, maps: mapsOf, ces: cesOf,
            first: apps.length ? placeRank(apps[0][0]) : 1e15,
            labels: [...p.labels].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([l]) => l),
            pics, stacks, sprite, enemy: srcs.map((s) => enemyBy.get(enemyKey(s))).find(Boolean) || '',
            ...(p.was ? { was: p.was, alts: p.alts } : {}), actors: p.actors, char: p.char, cues: [...p.cues].sort((a, b) => b[1] - a[1]).slice(0, 6), evImg: evImgOf(srcs),
            tagPics: [...p.actors.flatMap((a) => (tags.byActor.get(a) || []).map((key) => ({ key, layers: [] }))), ...[...new Set(srcs.map(normOf))].flatMap((k) => tags.byName.get(k) || [])].slice(0, 3),
            ...(cellsBy.has(p.id) ? { cells: cellsBy.get(p.id) } : {}),
            h: sha([TEXT_VERSION, p.hsrc || p.src, p.hp, p.hn, keptOwn]).slice(0, 16),
        });
    }
    const faces = {};
    // Пустая (прозрачная) клетка листа — не лицо: так автор пишет «без лица» (клетку 4 в 007.png одной игры «носил» 141 человек — чёрный
    // квадрат вместо лица). Проверяем здесь, один раз на проход: такому человеку дальше ищется картинка или пиксельный бюст. Листов у игры
    // бывают сотни, а на каждый — свой ffmpeg: по четыре сразу и пустые клетки ищем не больше чем на FACE_BLANK_MAX первых (остальные —
    // как были, с лицом), первое открытие вкладки не должно ждать всех
    const blankFaces = new Set();
    const sheets = [...faceIdx];
    for (let k = 0; k < sheets.length; k += FACE_JOBS) {
        await tick();
        const got = await Promise.all(sheets.slice(k, k + FACE_JOBS).map(([f, idx], j) => sheetOf(d.root, f, idx, k + j < FACE_BLANK_MAX)));
        // Порядок листов в ответе — как у людей, не как закончили
        got.forEach((r, j) => {
            if (!r) return;
            const f = sheets[k + j][0];
            faces[f] = r.sheet;
            for (const i of r.empty) blankFaces.add(`${f}#${i}`);
        });
    }
    for (const p of people) if (p.face && (!faces[p.face.f] || blankFaces.has(`${p.face.f}#${p.face.i}`))) p.face = null;
    // Кто с кем говорит в одном событии: «Связи»
    const pairs = new Map();
    for (const set of together.values()) {
        await tick();
        const keys = [...set].map((k) => (k.startsWith('n:') ? variant.get(k.slice(2)) : rootId(k))).filter((k) => k && pool.has(k));
        const uniq = [...new Set(keys)].sort();
        for (let a = 0; a < uniq.length; a++) for (let b = a + 1; b < uniq.length; b++) { const k = `${uniq[a]}|${uniq[b]}`; pairs.set(k, (pairs.get(k) || 0) + 1); }
    }
    return {
        own, merged: merged.map((m) => ({ names: m.names, by: m.by })), dict: ctx.dict, player: playerImgs, start: startMap, party, people, variants: Object.fromEntries(variant), maps, ces, faces, pf, sideView: !!sys.optSideView,
        callers: Object.fromEntries([...callers].map(([ce, set]) => [ce, [...set]])),
        pairs: [...pairs].sort((a, b) => b[1] - a[1]).slice(0, 400),
        src: sha(people.map((p) => p.h)).slice(0, 16),
    };
}

// Проход — один на отметку System.json: в памяти несколько игр, на диске _media/<игра>/people.json (новый запуск сервера не читает
// все карты заново)
const MEMO = 4;
const memo = new Map();
// Проходы, посчитанные заново (не с диска), — для строки прогрева
const walkedNow = new WeakSet();
const cacheFile = (id) => path.join(gallery.mediaDir, id, 'people.json');
// Что владелец решил о людях игры (на любом языке): keep — ключи людей с правками или описаниями (при склейке двух написаний остаётся их
// ключ), apart — пары «это разные люди» (mergeSpellings их не склеивает), join — пары «остаётся|уходит» («соединить с…»), genders — пол
async function ownerOf(id) {
    try {
        const rows = await dbService.get().all('SELECT data, edits, apart, joined, genders, mains FROM game_people WHERE game_id = ?', [id]);
        const genders = Object.assign({}, ...rows.map((r) => parseJson(r.genders, {})));
        const mains = Object.assign({}, ...rows.map((r) => parseJson(r.mains, {})));
        return {
            keep: new Set([...rows.flatMap((r) => [...Object.keys(parseJson(r.edits, {})), ...Object.keys(parseJson(r.data, {}).people || {})]), ...Object.keys(genders)]),
            apart: new Set(rows.flatMap((r) => asArray(parseJson(r.apart, []))).filter((k) => typeof k === 'string')),
            join: new Set(rows.flatMap((r) => asArray(parseJson(r.joined, []))).filter((k) => typeof k === 'string')),
            genders, mains,
        };
    } catch { return { keep: new Set(), apart: new Set(), join: new Set(), genders: {}, mains: {} }; }
}
// Игры, чей проход сорвался (не «нет данных RPG Maker»): словарь подписей без них неполный, и таблицу «Кто в сцене» на диск не пишем (speakers)
const walkFailed = new Set();
async function walkOf(id) {
    const d = await dataOf(id).catch(() => null);
    if (!d) return null;
    const hit = memo.get(id);
    if (hit && hit.stamp === d.stamp) return hit.job;
    const job = (async () => {
        try {
            const saved = JSON.parse(await fsp.readFile(cacheFile(id), 'utf8'));
            if (saved && saved.v === VERSION && saved.stamp === d.stamp) return saved;
        } catch { /* нет или испорчен — проходим заново */ }
        const w = { v: VERSION, stamp: d.stamp, ...(await walk(d, await ownerOf(id))) };
        walkedNow.add(w);
        const tmp = `${cacheFile(id)}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        await fsp.mkdir(path.dirname(tmp), { recursive: true }).then(() => fsp.writeFile(tmp, JSON.stringify(w))).then(() => fsp.rename(tmp, cacheFile(id))).catch(() => fsp.rm(tmp, { force: true }).catch(() => {}));
        return w;
    })().then((w) => { walkFailed.delete(id); return w; }, (e) => { walkFailed.add(id); console.warn(`[Кто есть кто] ${id}: не прошёл по игре: ${e.message}`); return null; });
    if (memo.size >= MEMO && !memo.has(id)) memo.delete(memo.keys().next().value);
    memo.set(id, { stamp: d.stamp, job });
    const out = await job;
    if (!out) memo.delete(id);
    return out;
}

// Сцены вкладки «Сцены» по людям: строка «ключ альбома\nn» → кто в ней (cast.json) и её событие (у гостей альбома своего нет, как
// в окне сцен). Сцены человека — в порядке плиток вкладки «Сцены» (sceneOrder.placesOf; у прежнего оглавления мест нет — по альбомам, в
// альбоме — по n): лента в «Кто есть кто» идёт так же.
// labels — как человек подписан в ряду «Кто в сцене»: у склеенного написания бывают там порознь, первым — то, у кого сцен больше.
// Главный герой в ряду скрыт (sceneCast.tabCast, cast.lead), но его сцены — по полному составу: у героини, что есть в каждой сцене,
// иначе было бы «0 сцен». of — полный состав (счёт, лента, «найдено»); chipOf — как в ряду, без главного: по нему лица из CG
// (peopleCg: героиня «везде» давала бы «ничью» каждой группе лиц) и «Связи» (rows: с главным в каждой паре связи заполнила бы одна героиня)
// lead — ключи главных: спрятанных рядом «Кто в сцене» и лидера отряда с начала; total — сцен во вкладке, где кто-то есть
// Немые сцены (cast.quiet: по репликам в сцене никого) получают запасной состав — строки с guess (quietCast); старая таблица без
// quiet — без них. Зовут на каждый GET (вкладка, игра, «Её страница»), а шаг 2 сверяет все написания со всеми названиями —
// считаем один раз на проход и таблицу (оглавление — тоже в ключе)
// → { of: Map(человек → [{ row, ev, a, n, at, guess?, from? }]), chipOf, rows: [[ключи людей]], labels: Map(человек → [имена ряда]), lead: Set, total }
const scenesMemo = new WeakMap();
function scenesOf(w, index, cast) {
    const byCast = w && cast && typeof cast === 'object' ? scenesMemo.get(w) || scenesMemo.set(w, new WeakMap()).get(w) : null;
    const hit = byCast && byCast.get(cast);
    if (hit && hit.index === index) return hit.out;
    const out = scenesFor(w, index, cast);
    if (byCast) byCast.set(cast, { index, out });
    return out;
}
function scenesFor(w, index, cast) {
    const of = new Map();
    const chipOf = new Map();
    const rows = [];
    const labels = new Map();
    const lead = new Set();
    // Лидер отряда с начала: первый из System.partyMembers — человек, у кого этот герой в actors
    const first = asArray(w.party)[0];
    for (const p of w.people) if (first && asArray(p.actors).includes(first)) { lead.add(p.id); break; }
    const table = cast?.scenes;
    if (!table || !Array.isArray(table.names)) return { of, chipOf, rows, labels, lead, total: 0 };
    const heads = asArray(table.lead);
    const albums = new Map(asArray(index?.albums).filter((a) => a && a.key).map((a, at) => [a.key, { a, at }]));
    const places = sceneOrder.placesOf(index?.albums);
    const personOfName = (name) => w.variants[sceneCast.norm(name)] || '';
    const keyOf = table.names.map(([name]) => personOfName(name));
    const leadKey = heads.map(([name]) => personOfName(name));
    for (const k of leadKey) if (k) lead.add(k);
    const label = (k, name, c) => { if (k) (labels.get(k) || labels.set(k, []).get(k)).push([name, Number(c) || 0]); };
    table.names.forEach(([name, c], i) => label(keyOf[i], name, c));
    heads.forEach(([name, c], i) => label(leadKey[i], name, c));
    for (const [k, list] of labels) labels.set(k, list.sort((x, y) => y[1] - x[1]).map(([name]) => name));
    const add = (map, k, r) => (map.get(k) || map.set(k, []).get(k)).push(r);
    const placeOf = (row) => {
        // Номер сцены — после последнего перевода строки: в ключе альбома события он тоже бывает («events/00007/Hey…\n…wait for me!»)
        const cut = row.lastIndexOf('\n');
        const [key, n] = [row.slice(0, cut), row.slice(cut + 1)];
        const { a, at } = albums.get(key) || { a: null, at: Infinity };
        const ev = a ? eventOfScene(a, Number(n)) : '';
        return { row, ev, a, n: Number(n) || 0, at: places?.get(row) ?? at };
    };
    const all = new Set([...Object.keys(table.rows || {}), ...Object.keys(table.leadRows || {})]);
    const fullBy = [];
    for (const row of all) {
        const r = placeOf(row);
        const chip = [...new Set(asArray(table.rows?.[row]).map((i) => keyOf[i]).filter(Boolean))];
        const full = [...new Set([...chip, ...asArray(table.leadRows?.[row]).map((i) => leadKey[i]).filter(Boolean)])];
        for (const k of full) add(of, k, r);
        for (const k of chip) add(chipOf, k, r);
        if (chip.length > 1) rows.push(chip);
        fullBy.push(full);
    }
    const out = { of, chipOf, rows, labels, lead, total: all.size };
    out.total += quietCast(w, table, out, { all, fullBy, placeOf, personOfName, add });
    // cast.json пишется в порядке оглавления, но не полагаемся: таблицу могли посчитать по другому порядку
    for (const list of [...of.values(), ...chipOf.values()]) list.sort((x, y) => x.at - y.at || x.n - y.n);
    return out;
}

// Запасной состав немой сцены — строки «Сцен», где по репликам никого (cast.scenes.quiet, sceneCast.tabCast): сцены-анимации, рассказ
// без подписей, одна-две реплики иначе были бы ничьими. Шаги по порядку, у строки — метка guess:
//   said — говорит по порогам ряда, но имя только в этой сцене (MIN_ROWS — фильтр ряда, а не состава);
//   solo — такого нет: подписан один человек списка, хоть с одной репликой (подписи не к человеку не мешают; двое — молчим);
//   name — плюс те, чьё имя в названии сцены или в половине файлов её кадров (namesIn). Только названия самой игры: по платным
//          названиям и переводам итог зависел бы от того, платил ли владелец и на каком языке;
//   like — никого выше: люди похожих по кадрам сцен (sceneCast.likeOf);
//   most — и всегда человек, что есть почти в каждой сцене вкладки с людьми (≥ 90 %, как EVERYWHERE ряда), если опора — от MOST_ROWS
//          таких сцен и не меньше трети вкладки: в играх с несколькими героинями такого нет.
// По имени в названии и по похожести кадров угадывается в четырёх случаях из пяти. Поэтому в «Связи» и лица из CG (chipOf) из догадок идёт только said, «встречен» и
// «Дальше с ней» берут только надёжные (sureRow). → сколько немых сцен получили кого-то (их добавляет в total вызывающий)
const MOST_SHARE = 0.9;
const MOST_ROWS = 10;
const MOST_PART = 3;
function quietCast(w, table, base, { all, fullBy, placeOf, personOfName, add }) {
    const quiet = table.quiet && typeof table.quiet === 'object' && !Array.isArray(table.quiet)
        ? Object.entries(table.quiet).filter(([row, q]) => !all.has(row) && q && typeof q === 'object') : [];
    if (!quiet.length) return 0;
    const count = new Map();
    let cov = 0;
    for (const full of fullBy) if (full.length) { cov++; for (const k of full) count.set(k, (count.get(k) || 0) + 1); }
    let most = '';
    if (cov >= MOST_ROWS && cov * MOST_PART >= all.size + quiet.length) {
        const top = [...count].sort((x, y) => y[1] - x[1])[0];
        if (top && top[1] >= cov * MOST_SHARE) most = top[0];
    }
    // По названиям ищем тех, кто может быть в сцене: показанных (по сценам из реплик), говорящих во вкладке и героев Actors.json
    const talkers = new Set([...asArray(table.names), ...asArray(table.lead)].map(([name]) => personOfName(name)));
    for (const [, q] of quiet) for (const [name] of asArray(q.say)) talkers.add(personOfName(name));
    const cands = namesCands(namesPeople(w, base, talkers));
    let fixed = 0;
    for (const [row, q] of quiet) {
        const r = placeOf(row);
        const got = new Map();
        const put = (k, guess, from = '') => { if (k && !got.has(k)) got.set(k, { guess, ...(from ? { from } : {}) }); };
        for (const name of asArray(q.said)) put(personOfName(name), 'said');
        if (!got.size) {
            const solo = new Set(asArray(q.say).map(([name]) => personOfName(name)).filter(Boolean));
            if (solo.size === 1) put([...solo][0], 'solo');
        }
        if (r.a && cands.length) for (const [k, from] of namesIn(cands, titleFields(r, q), asArray(q.files))) put(k, 'name', from);
        if (!got.size) for (const name of asArray(q.like)) put(personOfName(name), 'like');
        put(most, 'most');
        if (!got.size) continue;
        fixed++;
        const chip = [];
        for (const [k, g] of got) {
            add(base.of, k, { ...r, ...g });
            if (g.guess === 'said' && !base.lead.has(k)) { add(base.chipOf, k, { ...r, ...g }); chip.push(k); }
        }
        if (chip.length > 1) base.rows.push(chip);
    }
    return fixed;
}
// Сцена, где человек есть наверняка, — для «встречен» и «Дальше с ней»: по таблице, говорит (said, solo), есть почти везде (most) или
// назван в названии альбома или плитки — его видит игрок. Похожие кадры и имя из файлов кадров или из имени события редактора — догадки
// с ошибкой 14–19 %: неверная сделала бы «встреченным» не того человека и открыла бы под «Без спойлеров» его имя и лицо
const sureRow = (r) => !r.guess || r.guess === 'said' || r.guess === 'solo' || r.guess === 'most' || (r.guess === 'name' && r.from === 'title');
// Кандидаты шага 2: безымянная роль — не по названию; написание-роль и служебное слово — тоже нет. Написания — свои, склеенных (alts)
// и подписи, что ведут к человеку (variants)
function namesPeople(w, base, talkers) {
    const shown = new Set(shownOf(w, base).map((p) => p.id));
    const varBy = new Map();
    for (const [nm, k] of Object.entries(w.variants || {})) (varBy.get(k) || varBy.set(k, []).get(k)).push(nm);
    const clean = (s) => plainOf(String(s || '')).replace(STYLE, '').replace(/[\s　]+/g, ' ').trim();
    const out = [];
    for (const p of w.people) {
        if (!(shown.has(p.id) || talkers.has(p.id) || asArray(p.actors).length) || namelessOf(p, base)) continue;
        const spells = [...new Set([p.src, ...asArray(p.alts), ...(varBy.get(p.id) || [])].map(clean).filter(Boolean))]
            .filter((x) => !peopleWords.isRole(x) && !speaker.serviceName(x));
        if (spells.length) out.push({ id: p.id, spells });
    }
    return out;
}
// Названия немой сцены для шага 2: имя события из ключа альбома (до « — »: дальше — карта), название альбома и плитки (сцены-гостя —
// своё; если это первая реплика сцены — не название, а слова: «О, Кей»), имена файлов кадров. Первая сцена альбома с гостями берёт
// имя события как название плитки — это всё ещё имя из редактора
function titleFields(r, q) {
    const own = String(r.a.key).split('/').pop();
    const t = String(r.a.scenes?.[r.n]?.t || '');
    const album = String(r.a.title || '');
    return [
        { k: 'event', v: own.split(' — ')[0], from: 'event' },
        { k: 'album', v: album, from: 'title' },
        ...(q.line ? [] : [{ k: 'tile', v: t.split(' — ')[0], from: !album && t === keyName(own) ? 'event' : 'title' }]),
        { k: 'file', v: asArray(q.files).join(' | '), from: 'file' },
    ].filter((f) => f.v.trim());
}

// События сцен галереи: «встречен» берёт их только найденными, картинки людей — не берут вовсе
const sceneEvsOf = (index) => new Set(asArray(index?.albums).filter((a) => a && a.script && a.kind !== 'dialogue').flatMap((a) => [...eventsOfAlbum(a)]));

// «Без спойлеров»: ранний вид картинки. Обычная — u0 из решения; голова из сцены (alts: [событие, вырезка, ключ сцены]) — самая
// ранняя из найденных сцен (r0 — её сцена), не нашёл — спрайт карты (sp, px0: крупными пикселями), нет и его — значок. Картинка
// в рост без безопасного вида (spoil) — тоже спрайт карты (Juniper Hollow), а не значок
const u0Of = (pic, found) => {
    if (pic.u0) return { u0: pic.u0 };
    if (pic.k !== 'cg') return pic.spoil && pic.sp ? { u0: pic.sp, px0: 1 } : {};
    const a = asArray(pic.alts).find(([ev]) => found.has(ev));
    if (a) return { u0: a[1], ...(a[2] ? { r0: a[2] } : {}) };
    return pic.sp ? { u0: pic.sp, px0: 1 } : {};
};
// cg — голова из CG (окно размывает её по H), r — её сцена, sp — спрайт: по ним hidden.peopleView прячет голову из скрытой сцены.
// Все поля необязательные: у people-pics.json прежней версии r и sp нет
const picView = (pic, found) => ({ u: pic.u, ...u0Of(pic, found), ...(pic.spoil ? { spoil: 1 } : {}), ...(pic.px ? { px: 1 } : {}),
    ...(pic.k === 'cg' ? { cg: 1, ...(pic.r ? { r: pic.r } : {}), ...(pic.sp ? { sp: pic.sp } : {}) } : {}) });

// Пол человека по словам владельца, игры и нейросети: правка владельца (game_people.genders, по всем ключам склеенного) → «слова игры» →
// описание нейросети → «Перевести имена» → [лицо — его даёт только view] → словарь ролей → обращения и профиль (проход). Правка —
// первой: иначе кнопки «Женщина»/«Мужчина» у человека, чей пол знают слова игры, ничего бы не меняли. Строки game_people — все языки
// одним запросом: пол от языка не зависит; tl — язык перевода игры (её «слова игры»). → { of(человек, scenes, лицо?) → [пол, откуда], mains }
async function genderBook(id, tl) {
    const genders = await gendersFor(id, tl);
    const rowsAll = await dbService.get().all('SELECT data, genders, mains FROM game_people WHERE game_id = ?', [id]).catch(() => []);
    const ownGenders = Object.assign({}, ...rowsAll.map((r) => parseJson(r.genders, {})));
    const dataAll = rowsAll.map((r) => parseJson(r.data, {}));
    const of = (p, scenes, face = '') => {
        const keys = membersOf(p);
        const edit = keys.map((k) => ownGenders[k]).find((x) => x === 'f' || x === 'm');
        const llmGender = dataAll.flatMap((d) => keys.map((k) => d.people?.[k]?.gender)).find((x) => x === 'f' || x === 'm');
        const named = dataAll.flatMap((d) => spellingsOf(p).map((sp) => d.namesGender?.[sp])).find((x) => x === 'f' || x === 'm');
        const words = spellingsOf(p).map((sp) => genders.get(sp)).find(Boolean);
        const role = namelessOf(p, scenes) ? peopleWords.roleGender(p.src) : '';
        return edit ? [edit, 'edit'] : words ? [words, 'words'] : llmGender ? [llmGender, 'llm'] : named ? [named, 'names'] : face ? [face, 'face'] : role ? [role, 'role'] : p.gender ? [p.gender, 'text'] : ['', ''];
    };
    return { of, mains: Object.assign({}, ...rowsAll.map((r) => parseJson(r.mains, {}))) };
}
// Пол для лиц из сцен (peopleCg.pick) — итоговый, но без лица: пол группы лиц выводится из самого выбора, был бы круг
const genderNoFace = (book, scenes) => (p) => book.of(p, scenes)[0];

// Ключ решения о картинках сверх прохода и оглавления (peoplePics.keyOf, extra): отметка лиц из сцен и, когда они есть, итоговый пол
// показанных — правка «Мужчина» пересобирает решение, и женская голова из сцен у него уходит. Без «Разбора картинок» отметки нет, и
// пол не нужен. Одна строка у сборки (portraitsOf), прогрева и view — иначе готовое решение не узнали бы. ctx — { shown, genderOf } или
// функция, что их посчитает (прогрев: только если отметка есть)
async function picsMore(id, ctx) {
    const st = await peopleCg.stamp(gallery, id);
    if (!st) return '';
    const { shown, genderOf } = typeof ctx === 'function' ? await ctx() : ctx;
    // Список владельца (peopleCg.blocked) решает, какое лицо детское: сменился — решение на диске пересобирается
    return `${st}|${sha(shown.map((p) => `${p.id}:${genderOf(p) || ''}`).join(',')).slice(0, 12)}${ownerKey() ? `|${ownerKey()}` : ''}`;
}
// Кого показываем и их пол — для ключа решения, когда view их ещё не посчитал (прогрев)
async function shownGenders(id, w, index) {
    const cast = index && index.scripts ? await gallery.cast(id, index).catch(() => null) : null;
    const scenes = scenesOf(w, index, cast);
    return { shown: shownOf(w, scenes), genderOf: genderNoFace(await genderBook(id, await translate().langOf(id).catch(() => '')), scenes) };
}

// Картинки людей без листа лиц (services/peoplePics.js) — для тех, кого показываем. Фоном из view; тесты ждут сами
function portraitsOf(id) {
    return portraits.run(id, async () => {
        const w = await walkOf(id);
        const root = w && await gallery.contentRoot(id);
        if (!root) return null;
        const index = await gallery.cached(id).catch(() => null);
        const cast = index && index.scripts ? await gallery.cast(id, index).catch(() => null) : null;
        const sys = await gallery.system(root).catch(() => ({}));
        const screen = index?.screen || { w: Number(sys?.advanced?.screenWidth) || 816, h: Number(sys?.advanced?.screenHeight) || 624 };
        const scenes = scenesOf(w, index, cast);
        const shown = shownOf(w, scenes);
        // Лица из сцен (peopleCg.js): разбор дописал gallery-faces.json или сменился чей-то пол — решение пересобирается (extra в ключе).
        // Сцены — scenesOf целиком: load сам берёт ряд (chipOf) всем и полный состав спрятанным главным (lead), догадки состава, кроме
        // said, лицам не идут. named — не безымянная роль: голова из сцен главнее спрайта только у неё (peoplePics.decide)
        const genderOf = genderNoFace(await genderBook(id, await translate().langOf(id).catch(() => '')), scenes);
        const cg = await peopleCg.load(gallery, id, index, cast, scenes).catch(() => null);
        return { w, shown, index, root, screen, sceneEvs: sceneEvsOf(index), cg: peopleCg.pick(shown, cg, { genderOf }), named: (p) => !namelessOf(p, scenes), extra: await picsMore(id, { shown, genderOf }) };
    });
}

// Для разбора лиц по всей игре: то же, что берёт решение о картинках (portraitsOf), плюс итоговый пол с полом группы лиц и главный
// кадр владельца. Картинок не режет и папку игры не трогает: нужны лица из сцен (cg), а не вырезки. null — нет прохода или оглавления
async function heroInput(id) {
    const w = await walkOf(id);
    if (!w) return null;
    const index = await gallery.cached(id).catch(() => null);
    if (!index) return null;
    const cast = index.scripts ? await gallery.cast(id, index).catch(() => null) : null;
    const scenes = scenesOf(w, index, cast);
    const shown = shownOf(w, scenes);
    const book = await genderBook(id, await translate().langOf(id).catch(() => ''));
    const cg = await peopleCg.load(gallery, id, index, cast, scenes).catch(() => null);
    const picked = peopleCg.pick(shown, cg, { genderOf: genderNoFace(book, scenes) });
    // Итог: пол группы лиц достаётся тем, кому пол не назвали ни слова, ни нейросеть (как в view)
    const genderOf = (p) => book.of(p, scenes, picked.get(p.id)?.gender || '')[0];
    return { w, index, cast, scenes, shown, cg, picked, genderOf, mains: book.mains, labels: scenes.labels };
}

// Прогрев после запуска (server.js): проход и решение о картинках людей — заранее, по игре за раз с паузой после игры, где была
// работа, чтобы первое открытие карточки после обновления (новая VERSION прохода или картинок, новая игра) не ждало секунды.
// Свежее читается с диска за миг. Только бесплатная часть: нейросеть не зовём. Картинки — у игры с оглавлением галереи: без него
// решение устареет, как только галерея соберётся (оглавление — в ключе решения). Проход сам отдаёт ход запросам (walk, tick)
const WARM_PAUSE_MS = 5000;
const warm = { running: false, stopped: false };
async function warmUp(ids, { pauseMs = WARM_PAUSE_MS } = {}) {
    if (warm.running) return null;
    Object.assign(warm, { running: true, stopped: false });
    const t0 = Date.now();
    const out = { games: 0, walked: 0, pics: 0 };
    // Перевод мест и условий (peopleTl.js) — на языки, что видели за 30 дней; сам перевод прогрев не ждёт: своя очередь, одна игра за раз
    const tlLangs = await peopleTl.langs().catch(() => []);
    try {
        for (const id of ids) {
            if (warm.stopped) break;
            const w = await walkOf(id).catch(() => null);
            if (!w) continue;
            out.games++;
            let worked = walkedNow.has(w);
            if (worked) out.walked++;
            const index = await gallery.cached(id).catch(() => null);
            if (index && deps.portraits && !warm.stopped && !(await portraits.ready(id, w, index, await picsMore(id, () => shownGenders(id, w, index)).catch(() => '')).catch(() => null))) {
                worked = true;
                if (await portraitsOf(id)) out.pics++;
            }
            for (const lang of tlLangs) if (!warm.stopped) await peopleTl.maybe(id, lang, w, index).catch(() => null);
            if (worked && pauseMs && !warm.stopped) await new Promise((done) => { warm.wake = done; setTimeout(done, pauseMs).unref(); });
        }
    } finally {
        warm.running = false;
    }
    if (!warm.stopped) console.log(`[Кто есть кто] прогрев: игр ${out.games}, прошли заново ${out.walked}, картинки людей собраны у ${out.pics} — за ${Math.round((Date.now() - t0) / 1000)} с`);
    return out;
}
// Число людей игры тем же правилом, что в view (проход, оглавление галереи, состав сцен → shownOf), но без картинок, переводов и текстов:
// null — проход не удался (не знаем, не пишем). Дёшево, когда проход уже в кэше на диске; без него — один проход по игре
// Без оглавления галереи (ещё не собрана) число занижено — людей, что есть только в сценах, не видно: тоже null, чтобы не записать
// навсегда (подсчёт берёт только people_n < 0) и посчитать игру в следующем круге. worked — проход делали сейчас: паузу после такой игры дольше
async function countWork(id) {
    const w = await walkOf(id);
    if (!w) return { n: walkFailed.has(id) ? null : 0, worked: false };
    const index = await gallery.cached(id).catch(() => null);
    if (!index) return { n: null, worked: walkedNow.has(w) };
    const cast = index.scripts ? await gallery.cast(id, index).catch(() => null) : null;
    return { n: shownOf(w, scenesOf(w, index, cast)).length, worked: walkedNow.has(w) };
}
const countOf = async (id) => (await countWork(id)).n;
// Игры, которых ещё не считали (people_n = -1), — по одной, с паузой и уступкой другим делам: окно игры рисует «Кто есть кто» сразу,
// не только у уже открывавшихся игр. Зовут через минуту после старта и потом раз в десять минут (новые игры). stopWarm прерывает
const back = { running: false, stopped: false, wake: null };
// Пауза — как у прогрева: долгая после игры с настоящей работой (после обновления кэш холодный), короткая после остальных. Пока идёт
// прогрев, не начинаем: обоим нужны одни и те же игры. Список игр обновляем у клиентов один раз в конце круга, а не по игре
async function backfillCounts({ pauseMs = WARM_PAUSE_MS } = {}) {
    if (back.running || warm.running) return 0;
    Object.assign(back, { running: true, stopped: false });
    let done = 0;
    let changed = false;
    try {
        const rows = await dbService.get().all('SELECT id FROM games WHERE people_n < 0 AND shelved_at = 0 AND ready = 1').catch(() => []);
        for (const { id } of rows) {
            if (back.stopped) break;
            const { n, worked } = await countWork(id).catch(() => ({ n: null, worked: false }));
            if (n !== null) { if (await writeCount(id, n)) changed = true; done++; }
            const ms = worked ? pauseMs : Math.min(200, pauseMs);
            if (ms && !back.stopped) await new Promise((r) => { back.wake = r; setTimeout(r, ms).unref(); });
        }
    } finally {
        back.running = false;
    }
    if (changed) await invalidateGamesList();
    return done;
}
// Сервер закрывается: паузу прерываем, следующую игру не берём (начатая запись — через временный файл, целой)
const stopWarm = () => { warm.stopped = true; warm.wake?.(); back.stopped = true; back.wake?.(); peopleTl.stop(); };

// Что человек видел (его «Путь»): карты, где был, найденные сцены, общие события — найденные или зовущиеся только с увиденных карт
function seenOf(entries, w) {
    const maps = sceneUnlock.seenMaps(entries);
    const found = foundOf(entries);
    const ces = new Set([...found].map((ev) => /^ce(\d+)$/.exec(ev)?.[1]).filter(Boolean).map(Number));
    for (const [ce, from] of Object.entries(w.callers || {})) {
        const on = from.map((x) => /^m(\d+)e/.exec(x)?.[1]).filter(Boolean).map(Number);
        if (on.length && on.length === from.length && on.every((m) => maps.has(m))) ces.add(Number(ce));
    }
    return { maps, ces, found };
}

// Кого человек встретил — одно правило на вкладку, «Её страницу», золотую точку, «Ранее в игре» и «Спросить игру» (view, readyOf,
// recentOf, speakersAt). Увиденное за все прохождения (journal.seenEntries, если есть) — иначе «Путь»: игра начата, как только в нём
// есть запись. Не прочиталось (сбой хранилища) — игра считается начатой: замок «Без спойлеров» закрывает, а не открывает всё подряд.
// Встречен — говорит в событии, которое человек видел. Событие сцены галереи (сцена на той же карте, что и всё остальное) — только
// найденной сценой: как «Спросить игру» (ask.js, seenOf), иначе «Без спойлеров» показал бы лицо и строки той, кто есть только в ней.
// «Путь» об игре ничего не знает (играли до него), а замок этой игры включили руками — встреченные по самому новому сейву: отряд из
// сейва и те, у чьих событий включён собственный переключатель (A–D). «Путь» главнее: сейв читаем, только когда записей нет. Событие
// сцены галереи так не встречает, и найденными сцены по сейву не считаются: галерея прячет по «Пути» то же самое
// → { entries, seen, started, sceneEvs, visible(место), placeSeen(место), now, metOf(человек прохода) }
async function metCtx(id, person, w, index, scenes) {
    const j = personStores.storesFor(person).journal;
    let unread = false;
    const entries = await (j.seenEntries ? j.seenEntries(id) : j.list(id)).catch(() => { unread = true; return []; });
    const seen = seenOf(entries, w);
    const started = unread || startedOf(entries);
    const sceneEvs = sceneEvsOf(index);
    const visible = (pl) => {
        if (sceneEvs.has(pl) && !seen.found.has(pl)) return false;
        const m = /^m(\d+)e\d+$/.exec(pl);
        if (m) return seen.maps.has(Number(m[1]));
        const c = /^ce(\d+)$/.exec(pl);
        return !!c && seen.ces.has(Number(c[1]));
    };
    const now = started ? null : await sceneUnlock.nowOf(id, person).catch(() => null);
    const saveParty = new Set(asArray(now?.partyIds));
    const bySave = (pl) => {
        const m = /^m(\d+)e(\d+)$/.exec(pl);
        return !!now && !!m && !sceneEvs.has(pl) && ['A', 'B', 'C', 'D'].some((ch) => now.self(`${m[1]},${m[2]},${ch}`));
    };
    const metBySave = (p) => !!now && (asArray(p.actors).some((a) => saveParty.has(a)) || p.apps.some(([pl]) => bySave(pl)));
    const metOf = (p) => {
        // Главный герой встречен всегда: met нужен только под замком, а замок этой игры включают и у не начатой — без главного вкладка
        // пустела бы. Отряд с начала — и так (party). apps — до APPS_MAX событий; у того, кто говорит больше, остальное — по картам
        if (p.party || scenes.lead.has(p.id)) return true;
        // Найденная сцена с ним — только та, где он наверняка (sureRow): догадка по кадрам или файлам «встреченным» не делает
        if ((scenes.of.get(p.id) || []).some((r) => r.ev && seen.found.has(r.ev) && sureRow(r))) return true;
        if (p.apps.some(([pl]) => visible(pl))) return true;
        if (p.apps.length >= APPS_MAX && (p.maps.some((m) => seen.maps.has(m)) || p.ces.some((c) => seen.ces.has(c)))) return true;
        return metBySave(p);
    };
    return { entries, seen, started, sceneEvs, visible, placeSeen: (pl) => visible(pl) || bySave(pl), now, metOf };
}

// Безымянная роль («Male Student», «Guard A», «村人B»): по имени, герой Actors.json, отряд и главный — человек всегда
const namelessOf = (p, scenes) => !p.actors.length && !p.party && !scenes.lead.has(p.id) && peopleWords.isRole(p.src);
const leadOf = (p, scenes) => !!p.party || scenes.lead.has(p.id);
const weightOf = (p, scenes) => (scenes.of.get(p.id)?.length || 0) * 20 + p.msgs;

// Кого показываем: героев, что говорят, стоят в отряде с начала или есть в сценах, и говорящих — самых разговорчивых и тех, кто в сценах.
// Не больше PEOPLE_MAX; при нехватке мест: главные и отряд всегда, потом названные со сценами, потом безымянные роли со сценами, потом
// остальные — иначе «Male Student» с 58 сценами вытеснял бы названных людей. Людей со сценами (и главных) предел не режет до
// SCENES_MAX: новый разбор подписи даёт больше говорящих, и мелкие без сцен вытесняли бы тех, кто в сценах есть (Frost Grove «Knight»,
// 5 сцен) — предел PEOPLE_MAX остаётся для людей без сцен. Порядок здесь — только отбор; порядок ответа — в view
function shownOf(w, scenes) {
    const actors = w.people.filter((p) => p.actor && (p.msgs > 0 || p.party || scenes.of.has(p.id)));
    const talk = w.people.filter((p) => !p.actor && p.msgs >= SPEAKER_MIN).sort((a, b) => b.msgs - a.msgs).slice(0, SPEAKERS_MAX);
    const inScenes = w.people.filter((p) => !p.actor && scenes.of.has(p.id) && !talk.includes(p));
    const tier = (p) => (leadOf(p, scenes) ? 0 : scenes.of.has(p.id) ? (namelessOf(p, scenes) ? 2 : 1) : 3);
    const all = [...actors, ...talk, ...inScenes].sort((a, b) => tier(a) - tier(b) || Number(b.party) - Number(a.party) || weightOf(b, scenes) - weightOf(a, scenes) || a.first - b.first);
    return all.slice(0, Math.max(PEOPLE_MAX, Math.min(SCENES_MAX, all.filter((p) => tier(p) <= 2).length)));
}

// Группы списка: main — главные (lead), отряд с начала и названные, у кого сцен не меньше max(MAIN_SCENES; 8 % сцен вкладки), не больше
// MAIN_MAX по весу (главных и отряд не режем); scenes — остальные со сценами; minor — без сцен. Безымянные роли — в своей группе по
// сценам (сворачивает ли их, решает вид). → Map(ключ → 'main' | 'scenes' | 'minor')
const MAIN_SCENES = 5;
const MAIN_MAX = 8;
function groupsOf(shown, scenes) {
    const out = new Map();
    const min = Math.max(MAIN_SCENES, Math.ceil(scenes.total * 0.08));
    const sure = shown.filter((p) => leadOf(p, scenes));
    const big = shown.filter((p) => !leadOf(p, scenes) && !namelessOf(p, scenes) && (scenes.of.get(p.id)?.length || 0) >= min).sort((a, b) => weightOf(b, scenes) - weightOf(a, scenes)).slice(0, Math.max(0, MAIN_MAX - sure.length));
    for (const p of shown) out.set(p.id, leadOf(p, scenes) || big.includes(p) ? 'main' : scenes.of.has(p.id) ? 'scenes' : 'minor');
    return out;
}

// Имена и названия мест на языке человека. Порядок (первое найденное): слова игры → словарь перевода игры на этот язык → собственные
// данные игры (w.own: таблица перевода, герой в data_xx/Actors, CSV, голосование) → перевод подписи окна имени, который мы сделали
// → набор стандартных слов (村長, スライム) → написание нейросети (кнопка «Перевести имена», названия сцен). Для en/de, если на их
// языке нет, — английское, для ru — английское после кириллического («Kate» лучше неверного «Кейт»). Последняя мера — транслитерация
// каны (Хепберн, Поливанов): показывается с пометкой и никуда не пишется.
// → { names: Map(оригинал → имя на языке), from: Map(оригинал → откуда), rank: Map(оригинал → шаг, 1 — слова игры), alt: Map(оригинал →
// { name, from }) — не на языке (английское, транслитерация), tl }
const CLEAN_LABEL = /\\[A-Za-z]+\[[^\]]*\]|\\[{}!.|^<>$]/g;
const labelName = (t) => String(t || '').replace(CLEAN_LABEL, '').replace(/[\s　]*[:：]\s*$/u, '').replace(/^[\s　【\[「『(（]+|[\s　】\]」』)）]+$/gu, '').replace(/\s+/g, ' ').trim();
// Имя из перевода, годное как имя: одна короткая строка без иероглифов (пустая или с «:» внутри — перевод потерял имя)
const goodName = (t, src) => !!t && t !== src && [...t].length <= 40 && !CJK.test(t) && !/[:：\n]/.test(t) && /\p{L}/u.test(t);
async function namesFor(id, lang, srcs, w = null) {
    const names = new Map();
    const from = new Map();
    const rank = new Map();
    const alt = new Map();
    const tl = await translate().langOf(id).catch(() => '');
    let step = 0;
    const put = (src, name, how) => { if ((how === 'game' || how === 'tr' ? goodName(name, src) : name && name !== src) && !names.has(src)) { names.set(src, name); from.set(src, how); rank.set(src, step); } };
    const left = () => srcs.filter((s) => !names.has(s));
    // 1. Слова игры: правка или закрепление человека, даже если игру на этот язык не переводят
    step = 1;
    const rows = await Promise.resolve(translate().words?.rowsOf?.(id, lang)).catch(() => []) || [];
    // Место — тоже: правка названия в «Словах игры» иначе до места не дошла бы
    const mine = new Map(asArray(rows).filter((r) => r && r.game && r.text && (!r.kind || r.kind === 'name' || r.kind === 'speaker' || r.kind === 'place')).map((r) => [r.src, r.text]));
    for (const s of srcs) put(s, mine.get(s), 'words');
    // 2. Словарь перевода игры (игра переводится на этот язык)
    step = 2;
    if (tl === lang && left().length) {
        let timer;
        const got = await Promise.race([translate().lookup(id, left()).catch(() => new Map()), new Promise((done) => { timer = setTimeout(() => done(new Map()), deps.lookupMs); })]);
        clearTimeout(timer);
        for (const [a, b] of got) put(a, b, 'words');
    }
    // 3. Данные самой игры
    step = 3;
    for (const s of left()) put(s, w?.own?.[lang]?.[s], 'game');
    // 4. Наш перевод подписи окна имени («\C[9]アルベルト\C[0]:»): в таблице Mimikin лежит строка целиком. Строки без имени (перевод
    // потерял его: «\C[9]\C[0]:») пропускаем — берём следующий источник
    step = 4;
    if (tl === lang && w && left().length) {
        const labels = new Map();
        for (const p of w.people) if (!names.has(p.src) && srcs.includes(p.src)) for (const l of p.labels || []) labels.set(l, p.src);
        if (labels.size) {
            const got = await translate().lookup(id, [...labels.keys()]).catch(() => new Map());
            for (const [a, b] of got) if (labels.has(a)) put(labels.get(a), labelName(b), 'tr');
        }
    }
    // 5. Набор стандартных слов
    step = 5;
    for (const s of left()) put(s, termsLib.lineTerm(s, lang), 'pack');
    // 5б. Безымянные роли («Male Student», «Guard A», «村人B»): словарь ролей и «слова игры» — бесплатно, и в подписях читов и сейвов тоже
    if (left().length) for (const [src, r] of await peopleWords.rolesFor(id, lang, left()).catch(() => new Map())) put(src, r.name, 'pack');
    // 6. Написания нейросети (кнопка «Перевести имена», описания, названия сцен)
    step = 6;
    const known = await sceneTitles.knownNames(id, lang).catch(() => ({}));
    for (const s of left()) put(s, known[s], 'llm');
    // Не на языке: для ru — английское, для de — английское; потом транслитерация каны
    if (lang !== 'en') {
        const en = await namesFor(id, 'en', left(), w).catch(() => null);
        if (en) for (const s of left()) if (en.names.has(s)) alt.set(s, { name: en.names.get(s), from: en.from.get(s) });
    }
    for (const s of left()) if (!alt.has(s)) { const t = kanaRoman.romanize(s, lang); if (t) alt.set(s, { name: t, from: 'translit' }); }
    return { names, from, rank, alt, tl };
}

// Название места на языке человека — одно правило на «Места», «Впервые», «Где её встретить», «Как открыть» и ссылки «О ней». Порядок:
// правка владельца в «Словах игры» (своя игра, потом все игры; по сырому экранному имени, потом по src) — первой: иначе правку «для
// всех игр» перебили бы набор слов и имена нейросети, а правку src — машинный перевод raw → имя «Кто есть кто» (names — namesFor по src:
// слова игры, словарь, набор) → перевод игры по сырому экранному имени (raw: словарь знает «宿屋２階», а не src без этажа — критик,
// «Места по-японски», снимок 28) → слова интерфейса по raw, потом по src (готовые переводы — и тот, что сделал сам «Кто есть кто»,
// peopleTl.js, — и наборы слов) → описание места нейросети → как в игре. Латиница и кириллица идут в слова интерфейса, только если
// человек их не прочтёт (peopleTl.needsTl): английское место у читателя en не сменит чужая запись. Сырые имена ищет тот же namesFor
// (одним запросом к словарю игры с именами людей, не дольше lookupMs: не успел — следующий шаг, ответ не ждёт), поэтому names — ответ
// namesFor, где были и raw (rawsOf). made — описания мест (data.places.items, ключ — «m» и первая по сюжету карта с этим именем; key —
// свой ключ места, если он известен). → (номер карты, key?) → название или ''
const rawsOf = (w, mapIds) => [...new Set(mapIds.map((n) => w.maps[n]?.raw).filter(Boolean))];
// Перевод места — так, как его покажет окно: этажи одного места — одно место («Inn 2F» — «Inn»), служебное и пустое — не место
const cleanPlace = (x) => { const c = x && placeOf(x); return c ? placeKey(c) : ''; };
// Язык текста игры (games.text_lang.main) или '' — не знаем
const textLangOf = (id) => dbService.get().get('SELECT text_lang FROM games WHERE id = ?', [id]).then((r) => parseJson(r?.text_lang, {})?.main || '', () => '');
// Правки владельца в «Словах игры» на этом языке: своя игра главнее общей. → (строка) → правка или ''
const normWord = (s) => String(s || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
async function ownEdits(id, lang) {
    const rows = await Promise.resolve(translate().words?.rowsOf?.(id, lang)).catch(() => []) || [];
    const own = new Map();
    const all = new Map();
    for (const r of asArray(rows)) if (r && r.origin === 'user' && typeof r.text === 'string' && r.text.trim()) (r.game ? own : all).set(normWord(r.src), r.text.trim());
    return (s) => (s ? own.get(normWord(s)) || all.get(normWord(s)) || '' : '');
}
async function placeNamer(id, lang, w, mapIds, names, made = {}) {
    const raws = rawsOf(w, mapIds);
    const srcs = [...new Set(mapIds.map((n) => w.maps[n]?.src).filter(Boolean))];
    const main = raws.length || srcs.length ? await textLangOf(id) : '';
    const asks = [...new Set([...raws, ...srcs])].filter((s) => CJK.test(s) || peopleTl.needsTl(s, lang, main));
    const ui = asks.length ? await uiWords(id, asks, { known: heroine.knownWords, partial: false, any: true, max: peopleTl.PLACE_MAX }).catch(() => new Map()) : new Map();
    const own = await ownEdits(id, lang);
    const firstOf = new Map();
    for (const [mid, m] of Object.entries(w.maps).sort((a, b) => a[1].rank - b[1].rank)) if (m.src && Object.keys(m.ev).length && !firstOf.has(m.src)) firstOf.set(m.src, mid);
    return (n, key = '') => {
        const m = w.maps[n];
        if (!m || !m.src) return '';
        const mine = (m.raw && own(m.raw)) || own(m.src);
        if (mine) return mine;
        if (names.has(m.src)) return names.get(m.src);
        const t = (m.raw && (cleanPlace(names.get(m.raw)) || cleanPlace(ui.get(m.raw)?.[lang]))) || cleanPlace(ui.get(m.src)?.[lang]);
        return t || made[key || `m${firstOf.get(m.src)}`]?.name || m.src;
    };
}

// Все написания человека: своё и склеенных с ним (alts)
const spellingsOf = (p) => [...new Set([p.src, ...asArray(p.alts)])];
// Склеенный из написаний: имя (namesFor) — от написания с источником главнее (закрепление «Lise» в «Словах игры» — выше словаря у
// «リゼ»), при равных — от своего. → написание или undefined
const nameSrcOf = (p, names, rank) => spellingsOf(p).filter((s) => names.has(s)).sort((a, b) => rank.get(a) - rank.get(b))[0];
// Правки владельца по человеку: свои поверх правок прежних ключей склеенного (was). Пустая строка в своих — «вернуть сделанное» поверх
// правки прежнего ключа (edit их не стирает: владелец может сказать «это разные люди»)
const editsOf = (edits, p) => Object.fromEntries(Object.entries(Object.assign({}, ...asArray(p.was).map((x) => edits[x] || {}), edits[p.id] || {})).filter(([, v]) => typeof v === 'string' && v));

// Имя человека без правки владельца: на языке (слова, игра, наш перевод, набор, нейросеть) → из описания → английское → его написание
// латиницей → транслитерация → оригинал. made — описание нейросети. → { name, from }
function baseName(p, { names, nameFrom, rank, alt }, made) {
    const ns = nameSrcOf(p, names, rank);
    if (ns) return { name: names.get(ns), from: nameFrom.get(ns) };
    if (made?.name) return { name: made.name, from: 'llm' };
    const alts = spellingsOf(p).map((s) => alt.get(s)).filter(Boolean);
    const latin = spellingsOf(p).find((s) => !CJK.test(s));
    return alts.find((a) => a.from !== 'translit') || (latin && { name: latin, from: '' }) || alts[0] || { name: p.src, from: '' };
}

// Имена людей так, как их пишет «Кто есть кто» (то же старшинство, что в view, с правкой владельца): каждое написание → имя. Для
// подписей читов, «Что делать дальше» и подписи сейва — одно имя в окне игры не пишется по-разному («Рина» в читах, «Лина» в
// «Кто есть кто»). cached — только если проход по игре уже есть (в памяти или на диске): список сейвов разбора игры не ждёт.
// Прохода нет — пусто: имена остаются, как были
async function shownNames(id, lang, { cached = false } = {}) {
    if (cached) {
        const d = await dataOf(id).catch(() => null);
        const hit = d && memo.get(id);
        if (!d || (!(hit && hit.stamp === d.stamp) && !(await fsp.access(cacheFile(id)).then(() => true, () => false)))) return new Map();
    }
    const w = await walkOf(id).catch(() => null);
    if (!w) return new Map();
    const row = await rowOf(id, lang);
    const data = row?.data || {};
    const edits = row?.edits || {};
    const all = await namesFor(id, lang, [...new Set(w.people.flatMap(spellingsOf))], w);
    const out = new Map();
    for (const p of w.people) {
        const made = data.people?.[p.id] || asArray(p.was).map((x) => data.people?.[x]).find(Boolean);
        const name = editsOf(edits, p).name || baseName(p, { ...all, nameFrom: all.from }, made).name;
        if (name) for (const src of spellingsOf(p)) if (!out.has(src)) out.set(src, name);
    }
    return out;
}

// Ряд «Кто в сцене» галереи — именами «Кто есть кто» на языке человека (/api/gallery/:id/cast?lang=): подпись ряда → имя, если оно другое.
// Подпись ведёт к человеку так же, как в scenesOf (variants: «Herb DoctorTobo» — Tobo), имена — shownNames (только готовый проход).
// who (необязательно) — сюда же кладём подпись → ключ человека: чипы ряда склеиваются по человеку, а не по одинаковому имени
// («Мать» двух разных людей — два чипа)
async function castShown(id, lang, labels, who = null) {
    const shown = await shownNames(id, langOf(lang), { cached: true });
    // who нужен и игре без переведённых имён: по нему «Её сцены» из игры и ссылка «Её страница» находят человека
    if (!shown.size && !who) return {};
    const w = await walkOf(id).catch(() => null);
    const byId = new Map(asArray(w?.people).map((p) => [p.id, p]));
    const out = {};
    for (const l of new Set(asArray(labels))) {
        if (typeof l !== 'string' || !l) continue;
        const p = byId.get(w?.variants?.[sceneCast.norm(l)]);
        const name = (p && shown.get(p.src)) || shown.get(l);
        if (name && name !== l) out[l] = name;
        if (who && p) who[l] = p.id;
    }
    return out;
}

// Пол из «Слов игры», если его там поставили (видно только у переводимой игры): он главнее догадки по обращениям
async function gendersFor(id, tl) {
    if (!tl) return new Map();
    const rows = await Promise.resolve(translate().words?.rowsOf?.(id, tl)).catch(() => []) || [];
    return new Map(rows.filter((r) => r && r.game && (r.gender === 'f' || r.gender === 'm')).map((r) => [r.src, r.gender]));
}

async function rowOf(id, lang) {
    const r = await dbService.get().get('SELECT src, data, edits, engine, usd, at, auto_at FROM game_people WHERE game_id = ? AND lang = ?', [id, lang]).catch(() => null);
    return r ? { ...r, data: parseJson(r.data, {}), edits: parseJson(r.edits, {}) } : null;
}

// Ссылка факта → { place, event, line, map?, ev?, ce?, scene? }: «Таверна, событие «Бармен»»; сцена — если у события есть альбом галереи
// (кнопка «Открыть сцену»): { key, ev?, n, from?, f? }. ev — событие альбома (окну: место, где сцену остановили).
// from — с какой реплики начать: строка описания опирается на реплику line списка
// события (все страницы подряд, linesReader), а сцена галереи — одна страница (m…e…p…): считаем реплики страниц до неё (ev[2], walk).
// Своей сцены у страницы нет — первая сцена события, с начала. f — найдена ли (по «Пути»; null — у игры без событий сцен не узнать):
// под замком «Без спойлеров» окно ненайденную не открывает. at: { byEv, byPage, found(ev), evAs? }. placeAs — название места по номеру
// карты (placeNamer: то же, что в «Где встретить»); имя события — по правилу «Впервые» (evShown): код редактора и иероглифы без перевода —
// без имени, а не «Таверна, событие «ハンス左»» (evAs — с переводом, его даёт view; без него — без перевода)
const evPlain = (t) => (t && evShown(t, []) && !CJK.test(t) ? t : '');
function refOf(w, r, placeAs, at) {
    const m = /^m(\d+)e(\d+)$/.exec(r.p || '');
    const ce = /^ce(\d+)$/.exec(r.p || '');
    if (!m && !ce) return null;
    const out = { line: r.k };
    const ev = m ? `m${m[1]}e${m[2]}` : `ce${ce[1]}`;
    let scene = null;
    let from = 0;
    if (m) {
        const map = w.maps[m[1]];
        Object.assign(out, { map: Number(m[1]), ev: Number(m[2]), place: map ? placeAs?.(Number(m[1])) || map.src : '', event: (at.evAs || evPlain)(map?.ev?.[m[2]]?.[0] || '') || '' });
        const pages = asArray(map?.ev?.[m[2]]?.[2]);
        let page = 0;
        let before = 0;
        while (page < pages.length - 1 && before + (pages[page] || 0) < r.k) before += pages[page++] || 0;
        scene = at.byPage.get(`${ev}p${page}`) || null;
        if (scene) from = Math.max(0, (Number(r.k) || 1) - 1 - before);
    } else {
        const caller = (w.callers?.[ce[1]] || []).map((x) => /^m(\d+)e/.exec(x)?.[1]).find(Boolean);
        const map = caller && w.maps[caller];
        Object.assign(out, { ce: Number(ce[1]), place: map ? placeAs?.(Number(caller)) || map.src : '', event: (at.evAs || evPlain)(w.ces?.[ce[1]]?.name || '') || '' });
        scene = at.byPage.get(ev) || null;
        if (scene) from = Math.max(0, (Number(r.k) || 1) - 1);
    }
    scene = scene || at.byEv.get(ev) || null;
    if (scene) {
        const f = at.found(ev);
        // line — где строка в игре («m5e1:4»): плеер по нему находит саму реплику в сцене (lineKey), from — запас, если не нашёл
        out.scene = { ...scene, ...(from > 0 ? { from } : {}), ...(f === null ? {} : { f }), line: `${ev}:${Number(r.k) || 0}` };
    }
    return out;
}

// Сцены галереи по событию и по странице (m…e…p…) для refOf: у ссылок описания и у первой реплики «Впервые» — одно правило. found —
// найдена ли по «Пути» (null — у игры без событий сцен не узнать). → { byEv, byPage, found(ev) }
function sceneAtOf(index, seen, sceneEvs) {
    const byEv = new Map();
    const byPage = new Map();
    for (const a of asArray(index?.albums)) {
        const ev = a && a.script ? eventOfAlbum(a) : '';
        const scene = ev && { key: a.key, ...(a.ev ? { ev: a.ev } : {}), n: 0 };
        if (ev && !byEv.has(ev)) byEv.set(ev, scene);
        if (ev && /^(?:m\d+e\d+p\d+|ce\d+)$/.test(a.ev || '') && !byPage.has(a.ev)) byPage.set(a.ev, scene);
    }
    return { byEv, byPage, found: (ev) => (!sceneEvs.size ? null : seen.found.has(ev)) };
}

// Предложения с ссылками из сохранённого: [{ t, r: [номера в refs] }]; правка владельца — одним текстом без ссылок
// s — человек видел места всех реплик, на которые предложение опирается (visible, как у «встречен»): окно при замке открывает «Дальше
// по сюжету» по ним. Предложение без ссылок (правка владельца) s не имеет
function factsView(list, refs, w, placeAs, sceneAt, all, visible = null) {
    return asArray(list).map((x) => {
        const r = [];
        for (const i of asArray(x.r)) {
            const ref = refs[i] && refOf(w, refs[i], placeAs, sceneAt);
            if (!ref) continue;
            all.push(ref);
            r.push(all.length - 1);
        }
        const mine = asArray(x.r).map((i) => refs[i]).filter(Boolean);
        return { t: x.t, r, ...(visible && mine.length && mine.every((ref) => visible(ref.p)) ? { s: 1 } : {}) };
    }).filter((x) => x.t);
}

// Написания человека для игры (окно имени): свои, склеенных и подписи ряда, что ведут к нему; повтор без учёта регистра — один раз
const SPELL_MAX = 12;
const AT_MAX = 60;
const spellFor = (p, more = []) => {
    const seen = new Set();
    return [...spellingsOf(p), ...more].filter((n) => { const k = String(n || '').toLowerCase(); return k && !seen.has(k) && seen.add(k); }).slice(0, SPELL_MAX);
};

// «Числа персонажа» (слова симпатии, дружбы и общих чисел — в heroineStats.js; нет таких переменных — поля нет ни у кого): переменные состояния героини с её
// именем (heroineStats.bindStats) по всем написаниям и первой части имени («Ysolde» у «Ysolde Ashfield»). Значения окно берёт из сейва
// (game.progress.stats), игра — из $gameVariables. tr — название на языке интерфейса, label — подпись чит-меню (cheatNames), если есть.
// Название не на языке человека и без подписи переводит peopleTl.js (тем же правилом, что условия); переведённое — с orig (как в игре)
// и spoil (spoilFor — people.spoilerOf): под замком окно покажет orig, если в названии ещё не встреченный или название сцены.
// → Map(ключ человека → [{ v, name, tr?, label?, orig?, spoil? }])
async function statVarsOf(id, shown, scenes = null) {
    const root = await gallery.contentRoot(id).catch(() => null);
    if (!root) return new Map();
    const vars = await heroine.statNames(path.basename(root), path.dirname(root), { love: true }).catch(() => new Map());
    if (!vars.size) return new Map();
    // Безымянная роль («School Nurse») — не героиня со своими числами: «School» нашлось бы в «Flooded School». Первая часть имени — только
    // без притяжательного «'s» («mirta's husband» — не Мирта)
    const named = shown.filter((p) => !peopleWords.isRole(p.src));
    const people = named.map((p) => ({ id: p.id, names: [...spellingsOf(p), ...spellingsOf(p).map(givenOf).filter((g) => !/['’]s$/i.test(g))].filter(Boolean) }));
    // Имя каной в названии числа («セシル親密度») — человеку, чьё написание латиницей то же имя по Хепберну (nearSpelling: тот же
    // счёт, что склеивает «Lise» и «リゼ»); один человек — иначе число не отдаём
    for (const name of vars.values()) {
        const kana = /^[\s【\[「（(]*([\p{sc=Katakana}ー]{2,}|\p{sc=Hiragana}{2,})/u.exec(name)?.[1];
        const sp = kana && spellOf(kana);
        if (!sp) continue;
        const who = people.filter((q) => asArray(q.names).some((n) => { const x = !CJK.test(n) && spellOf(n); return x && ['same', 'variant'].includes(nearSpelling(x, sp)); }));
        if (who.length === 1) who[0].names.push(kana);
    }
    return heroine.bindStats(vars, people, scenes ? loneHeroine(named, scenes) : null);
}
// Явная героиня для чисел без имени: единственная названная, в чьих сценах не меньше половины сцен вкладки, и не заглушка героя
// («Protagonist Name Here», «Hero», «主人公»). Пол мы чаще всего не знаем, а «больше всех сцен» бывает и у героя (Dale в North Ridge —
// 64 %): поэтому число отдаём только без чужих меток (heroineStats.looseName), а двое с половиной сцен — никому
const HERO_NAME = /protagonist|^\W*(?:hero|heroine|player|main\s*character|mc|me|you|主人公|勇者|ヒーロー|プレイヤー)\W*$|for\s+named|generic\s+character|名前変更|デフォルト名/iu;
function loneHeroine(named, scenes) {
    const half = Math.max(1, Math.ceil((scenes.total || 0) / 2));
    const top = named.filter((p) => (scenes.of.get(p.id)?.length || 0) >= half && !HERO_NAME.test(plainOf(p.src)));
    return top.length === 1 ? { id: top[0].id } : null;
}
// Числа всей игры для перевода (peopleTl.js): те же, что «Её числа» показывает у людей списка
async function statVarsFor(id, w, index) {
    const cast = index && index.scripts ? await gallery.cast(id, index).catch(() => null) : null;
    const scenes = scenesOf(w, index, cast);
    return statVarsOf(id, shownOf(w, scenes), scenes);
}
async function statsOf(id, lang, shown, spoilFor = null, scenes = null) {
    const by = await statVarsOf(id, shown, scenes);
    if (!by.size) return by;
    const list = [...by.values()].flat().map((x) => x.name);
    const tr = await heroine.shownNames(id, list, { max: peopleTl.TEXT_MAX });
    const labels = (await require('./cheatNames.js').state(id, lang).catch(() => null))?.labels?.v || {};
    // Латиница английской игры для ru и de — только те названия, что человек не прочтёт сам (как у мест, peopleTl.needsTl)
    const main = await textLangOf(id);
    const latin = [...new Set(list.filter((n) => !CJK.test(n) && !tr.get(n)?.[lang] && peopleTl.needsTl(n, lang, main, { flag: true })))];
    if (latin.length) for (const [k, v] of await heroine.shownNames(id, latin, { any: true, max: peopleTl.TEXT_MAX })) if (v[lang]) tr.set(k, { ...(tr.get(k) || {}), [lang]: v[lang] });
    let spoiler = null;
    for (const items of by.values()) {
        for (const x of items) {
            Object.assign(x, tr.has(x.name) ? { tr: tr.get(x.name) } : {}, labels[x.v]?.t ? { label: labels[x.v].t } : {});
            if (x.label || !x.tr?.[lang] || !spoilFor) continue;
            spoiler = spoiler || await spoilFor();
            const sp = spoiler(x.name, x.tr[lang]);
            Object.assign(x, { orig: x.name }, sp ? { spoil: sp } : {});
        }
    }
    return by;
}

// Перевод не открывает нового: имя условия или числа, где назван человек (имя или написание целым словом в оригинале или переводе) или
// что похоже на название сцены (sceneUnlock.likeScene, как у «Впервые»: названия альбомов и «Названия сцен» на этом языке). Окно под
// замком («Без спойлеров» или замок игры) покажет такое оригиналом, если среди who есть ещё не встреченный или scene. shown — люди
// списка с shownName (имя в окне); безымянные роли («Guard») — не имена. → (оригинал, перевод) → { who?: [ключи], scene?: true } | null
async function spoilerOf(id, lang, shown) {
    const list = shown.filter((p) => !peopleWords.isRole(p.src)).map((p) => ({ id: p.id, names: [...new Set([...spellingsOf(p), p.shownName].filter(Boolean))] }));
    const titles = await sceneUnlock.sceneNames(id).catch(() => new Set());
    const named = (await sceneTitles.state(id, lang).catch(() => null))?.rows || {};
    const scenes = new Set([...titles, ...Object.values(named).map((r) => sceneUnlock.fold(r?.t)).filter(Boolean)]);
    return (orig, text) => {
        const who = list.filter((p) => p.names.some((n) => peopleTl.nameHit(orig, n) || peopleTl.nameHit(text, n))).map((p) => p.id);
        const scene = !!scenes.size && (sceneUnlock.likeScene(scenes, orig) || sceneUnlock.likeScene(scenes, text));
        return who.length || scene ? { ...(who.length ? { who } : {}), ...(scene ? { scene: true } : {}) } : null;
    };
}

// → { people, places, links, state, engine, made, stale, started, estimate? } — для окна игры; найдено и встречено — по увиденному person
// (journal.seenEntries, иначе «Путь»); started — игра начата им (замок «Без спойлеров» как в галерее решает окно). Порядок людей: группа (main, scenes,
// minor), безымянные роли последними, героини первыми. auto — первое открытие вкладки: короткие описания сами (peopleNotes.maybe). Цена
// (price) — владельцу, когда он открыл вкладку: ей нужны строки с карт, а окно игры спрашивает список при каждом открытии.
// У человека ids — его ключ и прежние ключи склеенных (моменты «Ваши моменты с ней» хранят ключ того времени); stats — «Её числа».
// game — для самой игры (gameHints.people): ещё spell (все написания, по ним окно имени узнаёт человека) и at (его события на картах).
// Места и условия на языке игры переводятся сами, в фоне (peopleTl.js): игра — в начало очереди; пока дело идёт — wordsPending (окно
// спросит снова), words — когда перевод или правка «Слов игры» пришли (окно по нему спрашивает «Её страницу» и «Дальше с ней» заново).
// seen — язык пришёл явно (?lang= маршрута): только так он идёт в языки прогрева, пустой lang здесь уже стал en. queue: false — не ставить
// игру в очередь перевода: внутренние вызовы (ask, recentOf, лист героини) и запросы без явного языка — перевода на en никто не просил,
// а он платный; окно и игра уже поставили её своим GET
// Указатель для игры (view с game, gameHints.people → more): говорящие прохода, кого в списке нет, — по ним карточка в игре узнаёт имя
// в окне, подпись первой строкой и лицо (rpg-fixes). Только те, кто говорит (msgs ≥ 1): герой Actors.json без реплик в окне имени не
// появится. Написаний — до MORE_SPELL, клеток лиц — до CELLS_MAX (walk). Имя — правка владельца, потом те же бесплатные шаги, что у
// списка (namesFor: слова игры, словарь перевода игры, данные игры, набор слов): в переведённой игре окно пишет имя уже переводом.
// namesFor по сотням людей большой игры на каждый запрос дорог (у Ember_Coast — 318 человек), а игра спрашивает людей раз в минуту:
// имена и написания держим MORE_MS на проход, язык и список показанных (WeakMap: новый проход — новый указатель), правка владельца
// и «встречен» — каждый раз. Пустое не пишем: у большой игры указатель — сотни строк, а игра берёт name || src и met как «да/нет»
// → [{ id, src, name?, spell?, cells?, msgs, met?, face?, nameless? }]
const MORE_SPELL = 6;
const MORE_MS = 5 * 60 * 1000;
const moreMemo = new WeakMap();
async function moreOf(id, lang, w, scenes, ids, metOf, edits) {
    const byLang = moreMemo.get(w) || moreMemo.set(w, new Map()).get(w);
    const sig = [...ids].sort().join(',');
    let hit = byLang.get(lang);
    if (!hit || hit.sig !== sig || Date.now() - hit.at > MORE_MS) {
        const list = w.people.filter((p) => p.msgs > 0 && !ids.has(p.id));
        const variantsBy = new Map();
        for (const [n, k] of Object.entries(w.variants || {})) if (!ids.has(k)) (variantsBy.get(k) || variantsBy.set(k, []).get(k)).push(n);
        const got = list.length ? await namesFor(id, lang, [...new Set(list.flatMap(spellingsOf))], w) : null;
        const rows = list.map((p) => {
            const spell = spellFor(p, variantsBy.get(p.id)).slice(0, MORE_SPELL);
            const name = baseName(p, { ...got, nameFrom: got.from }, null).name;
            return { p, x: {
                id: p.id, src: p.src, ...(name && name !== p.src ? { name } : {}), ...(spell.length > 1 ? { spell } : {}), ...(p.cells ? { cells: p.cells } : {}),
                msgs: p.msgs, ...(p.face ? { face: { ...p.face, c: w.faces[p.face.f][0], r: w.faces[p.face.f][1] } } : {}), ...(namelessOf(p, scenes) ? { nameless: true } : {}),
            } };
        });
        hit = { sig, at: Date.now(), rows };
        byLang.set(lang, hit);
    }
    return hit.rows.map(({ p, x }) => { const ed = editsOf(edits, p).name; return { ...x, ...(ed ? { name: ed } : {}), ...(metOf(p) ? { met: true } : {}) }; });
}

// Число показанных людей — в games.people_n: список игр отдаёт по нему hasPeople, и окно рисует вкладку «Кто есть кто» сразу.
// В памяти — последнее записанное, чтобы на каждый опрос окна не ходить в базу
const counted = new Map();
// writeCount пишет в базу всегда: игру могли удалить и добавить с тем же id (строка снова -1), память этого не знает. true — строка изменилась
const writeCount = async (id, n) => {
    counted.set(id, n);
    const r = await dbService.get().run('UPDATE games SET people_n = ? WHERE id = ? AND people_n != ?', [n, id, n]).catch(() => null);
    return !!r?.changes;
};
function noteCount(id, n) {
    if (counted.get(id) === n) return;
    writeCount(id, n).then((changed) => { if (changed) return invalidateGamesList(); }).catch(() => {});
}

async function view(id, person, lang, { owner = false, price = false, auto = false, game = false, seen: asked = false, queue = true } = {}) {
    lang = langOf(lang);
    if (asked) peopleTl.seen(lang);
    const w = await walkOf(id);
    // Первое открытие вкладки: короткие описания сами — дешёвые условия здесь, всё остальное (план, запрос) в фоне (peopleNotes.maybe)
    if (auto && w && !jobs.has(id)) await notes.maybe(id, lang, person, w).catch((e) => console.warn(`[Кто есть кто] ${id}: автоописание не началось: ${e.message}`));
    const job = jobs.get(id);
    const err = !job && lastError.get(`${id}\n${lang}`);
    const status = { state: job && job.lang === lang ? 'running' : 'idle', done: job?.done || 0, total: job?.total || 0, ...(job?.auto && job.lang === lang ? { auto: true } : {}), ...(err ? { error: err } : {}) };
    if (!w && !walkFailed.has(id)) noteCount(id, 0);
    if (!w) return { people: [], places: [], links: [], ...status, engine: null, made: null, stale: false };
    const index = await gallery.cached(id).catch(() => null);
    const tls = queue ? await peopleTl.maybe(id, lang, w, index, { front: true }).catch(() => null) : null;
    const cast = index && index.scripts ? await gallery.cast(id, index).catch(() => null) : null;
    const scenes = scenesOf(w, index, cast);
    const shown = shownOf(w, scenes);
    noteCount(id, shown.length);
    // Увиденное и «встречен» — одним правилом (metCtx)
    const mc = await metCtx(id, person, w, index, scenes);
    const { seen, started, sceneEvs, visible } = mc;
    const row = await rowOf(id, lang);
    const data = row?.data || {};
    const edits = row?.edits || {};
    const placeSrcs = [...new Set(Object.values(w.maps).flatMap((m) => (m.src ? [m.src, ...(m.raw ? [m.raw] : [])] : [])))];
    const { names, from: nameFrom, rank, alt, tl } = await namesFor(id, lang, [...new Set([...shown.flatMap(spellingsOf), ...shown.flatMap((p) => asArray(p.looks).map((l) => l.src)), ...placeSrcs])], w);
    // Пол — одним правилом с картинками (genderBook): лицо добавит ниже, когда картинки готовы
    const book = await genderBook(id, tl);
    // «Это разные люди» (владельцу): с кем человек склеен (was) и с кем владелец его разделил (apart) — переключатели окна правки
    const apart = owner ? (await ownerOf(id)).apart : new Set();
    const srcById = new Map(w.people.flatMap((p) => [[p.id, p.src], ...asArray(p.was).map((x, i) => [x, asArray(p.alts)[i] || ''])]));
    // form — мысли, голос или форма человека, joined — «соединить с…» владельца: тот же переключатель «тот же человек» их разделяет
    const alsoOf = (p) => [...asArray(p.was).map((x, i) => { const f = asArray(p.forms).find((y) => y.id === x); return { id: x, src: asArray(p.alts)[i] || '', ...(f ? (f.how === 'owner' ? { joined: 1 } : { form: 1 }) : {}) }; }),
        ...[...apart].map((k) => k.split('|')).filter((ks) => ks.includes(p.id)).map((ks) => ks.find((k) => k !== p.id)).filter((k) => k && srcById.has(k)).map((k) => ({ id: k, src: srcById.get(k), apart: 1 }))];
    // Сцены у ссылок описания: по событию и по странице, найдена ли (refOf)
    const sceneAt = sceneAtOf(index, seen, sceneEvs);
    // Названия мест — одно на все карты прохода: им пользуются и «Места», и ссылки описаний (refOf)
    const madePlaces = data.places?.items || {};
    const placeAs = await placeNamer(id, lang, w, Object.keys(w.maps).map(Number).filter((n) => w.maps[n].src), names, madePlaces);
    // Имена событий в ссылках «О ней» — как у «Впервые»: только подпись для человека, иероглифы — переводом, без него — без имени
    const refEvents = [...new Set(shown.flatMap((p) => asArray((data.people?.[p.id] || asArray(p.was).map((x) => data.people?.[x]).find(Boolean))?.refs))
        .map((r) => { const m = /^m(\d+)e(\d+)$/.exec(r?.p || ''); const c = /^ce(\d+)$/.exec(r?.p || ''); return m ? w.maps[m[1]]?.ev?.[m[2]]?.[0] : c ? w.ces?.[c[1]]?.name : ''; })
        .filter((t) => t && CJK.test(t) && evShown(t, [])))];
    const evUi = refEvents.length ? await uiWords(id, refEvents, { known: heroine.knownWords, partial: false }).catch(() => new Map()) : new Map();
    sceneAt.evAs = (t) => { if (!t || !evShown(t, [])) return ''; const tr = evUi.get(t)?.[lang]; return tr && evShown(tr, []) ? tr : evPlain(t); };
    const ids = new Set(shown.map((p) => p.id));
    // Картинки людей: решение готово для этого прохода и оглавления — берём; нет — собираем фоном (1–20 с), и пока сборка идёт,
    // ответ говорит picsPending: окно спросит снова (peopleData.js), и картинки встанут без нового открытия. Сборка не вышла
    // (RETRY_MS в peoplePics.js) — флага нет, окно не ждёт
    const pics = await portraits.ready(id, w, index, await picsMore(id, { shown, genderOf: genderNoFace(book, scenes) })).catch(() => null);
    if (!pics && deps.portraits) portraitsOf(id);
    // Портрет в рост (вся картинка, не окно головы) — для «Её страницы», и тем, у кого есть лист лиц; нет картинки в рост — поля нет
    const tallBy = pics ? await portraits.fullOf(id).catch(() => ({})) : {};
    // Ждать есть кого — только если у кого-то из показанных нет листа лиц: картинка нужна лишь им, остальным окно спрашивало бы зря
    const picsPending = !pics && portraits.busy(id) && shown.some((p) => !p.face);
    // Лента сцен человека: найдена ли — как решает галерея «Без спойлеров» (GameGallery, veiledRow): у игры без событий сцен не
    // узнать ничего — null, плитки не закрываются; иначе открыта только найденная (события не знаем — false)
    const foundIn = (r) => (!sceneEvs.size ? null : !!r.ev && seen.found.has(r.ev));
    // Лента: разные сцены, без повторов обложки и чёрных кадров (peopleStrip). Замеры яркости — готовые или фоном (в следующий раз)
    const stripKey = peopleStrip.keyOf(index, w);
    const tones = await peopleStrip.tonesOf(id, stripKey);
    const wantTones = new Set();
    const tilesBy = new Map();
    for (const p of shown) {
        const t = peopleStrip.strip(scenes.of.get(p.id) || [], tones);
        tilesBy.set(p.id, t.tiles);
        for (const f of t.want) wantTones.add(f);
    }
    if (wantTones.size && deps.portraits) { const root = await gallery.contentRoot(id).catch(() => null); if (root) peopleStrip.measure(id, root, stripKey, [...wantTones]); }
    // Наборы Spine и Live2D в лентах: обложка — кадр, который снял браузер при просмотре (gallery.withRigCovers). Папку обложек читаем
    // один раз на ответ и только если такие сцены в лентах есть; rig — обложка на сервере есть, окно возьмёт её (или свою, снятую им)
    const rigRows = [...tilesBy.values()].flat().map((x) => x.r).filter((r) => r.a && (r.a.spine || r.a.live2d));
    const rigHave = rigRows.length ? new Set(await fsp.readdir(path.join(gallery.mediaDir, id, 'rig-covers')).catch(() => [])) : new Set();
    const stripOf = ({ r, c }) => {
        const rig = !!r.a && !!(r.a.spine || r.a.live2d) && rigHave.has(path.basename(gallery.rigCoverFile(id, r.a.key)));
        return { k: r.row, c, f: foundIn(r), ...(rig ? { rig: 1 } : {}) };
    };
    let stale = false;
    // Пол и описания бывают на любом языке, пол от языка не зависит: читаем все строки игры одним запросом
    const faceGender = pics ? await peopleGender.cached(id, peopleGender.keyOf(w, index)).catch(() => null) : null;
    const ownMains = book.mains;
    const genderSrc = (p) => book.of(p, scenes, pics?.[p.id]?.gender || faceGender?.[p.id] || '');
    // Имя человека: правка владельца → на языке (слова, игра, наш перевод, набор, нейросеть) → из описания → английское → транслитерация
    const madeOf = (p) => data.people?.[p.id] || asArray(p.was).map((x) => data.people?.[x]).find(Boolean);
    const baseBy = new Map(shown.map((p) => [p.id, baseName(p, { names, nameFrom, rank, alt }, madeOf(p))]));
    const nameBy = new Map(shown.map((p) => [p.id, editsOf(edits, p).name || baseBy.get(p.id).name]));
    const nameOfActor = (n) => { const q = w.people.find((x) => asArray(x.actors).includes(n)); return q && (nameBy.get(q.id) || names.get(q.src) || q.src); };
    // Профиль героя из игры на языке: перевод по сырым строкам Actors.json (переводимая игра, готовые переводы), иначе описание
    // нейросети, иначе оригинал (profileFrom '' — окно скажет «из игры»)
    const subst = (t) => t.replace(/\\N\[(\d+)\]/gi, (m, n) => nameOfActor(Number(n)) || m).replace(/\\P\[(\d+)\]/gi, (m, n) => nameOfActor(asArray(w.party)[Number(n) - 1]) || m);
    const lookup = tl === lang ? (keys) => Promise.race([translate().lookup(id, keys), new Promise((done) => { setTimeout(() => done(new Map()), deps.lookupMs).unref?.(); })]) : null;
    // Перевод строк — одним запросом на всех (а не по человеку с ожиданием до lookupMs у каждого, до 40 раз на каждое открытие и опрос);
    // дальше каждому — только его строки из общего ответа
    const rawKeys = [...new Set(shown.flatMap((p) => [p.nicknameRaw, p.profileRaw]).filter(Boolean))];
    const looked = lookup && rawKeys.length ? await lookup(rawKeys).catch(() => new Map()) : new Map();
    const lookupOwn = lookup ? async (keys) => new Map(keys.filter((k) => looked?.has(k)).map((k) => [k, looked.get(k)])) : null;
    const profileBy = new Map();
    for (const p of shown) {
        const original = [p.nickname, p.profile].filter(Boolean).join(' — ');
        const made = madeOf(p);
        const tr = (p.nicknameRaw || p.profileRaw) ? await peopleWords.profileTr(id, lang, { nickname: p.nicknameRaw, profile: p.profileRaw }, { lookup: lookupOwn }).catch(() => null) : null;
        const trText = tr && [tr.nickname, tr.profile].filter(Boolean).map((t) => clipLines(subst(t), 300)).join(' — ');
        if (trText) profileBy.set(p.id, { profile: trText, profileFrom: 'tr', ...(original ? { profileSrc: original } : {}) });
        else if (typeof made?.profile === 'string' && made.profile) profileBy.set(p.id, { profile: made.profile, profileFrom: 'llm', ...(original ? { profileSrc: original } : {}) });
        else if (original) profileBy.set(p.id, { profile: original, profileFrom: '' });
    }
    // Сколько картинок в сценах человека и в найденных (кадры альбома или гостя)
    const framesOf = (r) => (r.a ? (asArray(r.a.scenes).length ? asArray(r.a.scenes[r.n]?.f).length : asArray(r.a.files).length) : 0);
    const groups = groupsOf(shown, scenes);
    const statsBy = await statsOf(id, lang, shown, () => spoilerOf(id, lang, shown.map((p) => ({ ...p, shownName: nameBy.get(p.id) }))), scenes).catch(() => new Map());
    // Написания для игры: свои, склеенных и подписи, что ведут к человеку («Herb DoctorTobo» в окне имени — Tobo)
    const variantsBy = new Map();
    if (game) for (const [n, k] of Object.entries(w.variants || {})) (variantsBy.get(k) || variantsBy.set(k, []).get(k)).push(n);
    const people = shown.map((p) => {
        const rows = scenes.of.get(p.id) || [];
        const foundRows = rows.filter((r) => r.ev && seen.found.has(r.ev));
        const found = foundRows.length;
        const main = mainOf(p, ownMains, rows);
        const isLead = scenes.lead.has(p.id);
        const met = mc.metOf(p);
        // Склеенный из двух написаний: правки и описание прежних ключей (was) — пока у него своих нет
        const made = madeOf(p);
        const ed = editsOf(edits, p);
        if (made && made.h !== p.h) stale = true;
        const refs = [];
        const start = typeof ed.start === 'string' ? [{ t: ed.start, r: [] }] : factsView(made?.start, made?.refs || [], w, placeAs, sceneAt, refs, visible);
        const full = typeof ed.full === 'string' ? [{ t: ed.full, r: [] }] : factsView(made?.full, made?.refs || [], w, placeAs, sceneAt, refs, visible);
        // Имя: правка владельца → на языке → из описания → английское → транслитерация → оригинал
        const base = baseBy.get(p.id);
        const name = nameBy.get(p.id);
        const pic = !p.face && pics?.[p.id];
        const also = owner ? alsoOf(p) : [];
        const [gender, genderFrom] = genderSrc(p);
        // «Она же»: мысли, голос и формы, что склеены с человеком, и пары владельца; s — он видел место этой формы (под замком окно
        // показывает мысли и голос всегда, форму — только с s: превращение — поворот сюжета)
        // Облик из второй записи героя (looks: прозвище «Alt Look») — форма без своего места: под замком не видна никогда
        // Повтор по имени (облики двух склеенных написаний, перевод свёл две строки в одну) и само имя человека — не «она же»
        const akaSeen = new Set([String(name || '').toLowerCase()]);
        const aka = [...asArray(p.forms).map((f) => ({ name: names.get(f.src) || alt.get(f.src)?.name || f.src, src: f.src, how: f.how, ...(f.maps.some((m) => seen.maps.has(m)) || f.ces.some((c) => seen.ces.has(c)) ? { s: 1 } : {}) })),
            ...asArray(p.looks).map((l) => ({ name: names.get(l.src) || alt.get(l.src)?.name || l.src, src: l.src, how: 'form' }))]
            .filter((x) => { const k = String(x.name).toLowerCase(); return !akaSeen.has(k) && akaSeen.add(k); });
        const prof = profileBy.get(p.id);
        return {
            ...(pic ? { pic: picView(pic, seen.found) } : {}),
            id: p.id, name, nameFrom: ed.name ? 'edit' : name === p.src ? '' : base.from, src: p.src, gender, genderFrom, role: typeof ed.role === 'string' ? ed.role : made?.role || '',
            manner: made?.manner || '', face: p.face ? { ...p.face, c: w.faces[p.face.f][0], r: w.faces[p.face.f][1] } : null,
            ...(tallBy[p.id] ? { tall: tallBy[p.id] } : {}),
            ...(main ? { main } : {}),
            group: groups.get(p.id), ...(namelessOf(p, scenes) ? { nameless: true } : {}), ...(isLead ? { lead: 1 } : {}),
            scenes: rows.length, found, cg: rows.reduce((n, r) => n + framesOf(r), 0), cgFound: foundRows.reduce((n, r) => n + framesOf(r), 0),
            met, party: p.party, profile: prof?.profile || '', ...(prof?.profileSrc ? { profileSrc: prof.profileSrc } : {}), ...(prof ? { profileFrom: prof.profileFrom } : {}),
            start, full, refs, edited: Object.keys(ed),
            // Лента: первые сцены по порядку галереи — строка (ключ плитки), обложка, найдена ли, обложка набора; cast — подписи в ряду «Кто в сцене»
            ...(rows.length ? { strip: tilesBy.get(p.id).map(stripOf), cast: scenes.labels.get(p.id) || [] } : {}),
            ...(aka.length ? { aka } : {}),
            ...(p.was ? { ids: membersOf(p) } : {}),
            ...(statsBy.get(p.id)?.length ? { stats: statsBy.get(p.id) } : {}),
            ...(game ? { spell: spellFor(p, variantsBy.get(p.id)), at: p.apps.map(([pl]) => pl).filter((pl) => /^m\d+e\d+$/.test(pl)).slice(0, AT_MAX), ...(p.cells ? { cells: p.cells } : {}) } : {}),
            ...(also.length ? { also } : {}),
            // порядок ответа — по ключу _w (убирается ниже)
            // Лидер без единой сцены не встаёт впереди тех, у кого сцены есть (заглушка героя: Thistle_Tower «MC», у Daichi 59 сцен)
            _w: weightOf(p, scenes) + (isLead && rows.length ? 1e6 : 0),
        };
    });
    // Пол по лицу тем, у кого его так и нет: фоном (разметчик картинок), в этом ответе его ещё нет — окно получит при следующем опросе
    const need = shown.filter((p) => !people.find((x) => x.id === p.id)?.gender && (p.face || pics?.[p.id]?.k === 'stand'));
    if (pics && need.length && (deps.portraits || peopleGender.deps.rate)) {
        peopleGender.ensure(id, w, index, async () => {
            const items = [];
            for (const p of need) {
                if (p.face) { const img = await face(id, p.face.f).catch(() => null); if (img) items.push({ id: p.id, cell: { sheet: img.data, i: p.face.i } }); }
                else { const img = await pic(id, pics[p.id].u).catch(() => null); if (img) items.push({ id: p.id, crop: img.data }); }
            }
            return { items };
        });
    }
    // Порядок: группа (главные, со сценами, эпизодические), безымянные роли — последними в группе, героини первыми, главный — первым в своём
    // поле, дальше по весу (сцены × 20 + реплики)
    const GROUP_AT = { main: 0, scenes: 1, minor: 2 };
    people.sort((a, b) => GROUP_AT[a.group] - GROUP_AT[b.group] || Number(!!a.nameless) - Number(!!b.nameless) || Number(b.gender === 'f') - Number(a.gender === 'f') || b._w - a._w);
    for (const x of people) delete x._w;
    // Места: карты с именем, где говорят или есть сцены; карты с одним именем (дом и его этажи) — одно место. Сцена общего события — на
    // картах понятных путей к ней (sceneUnlock.sceneMapsOf, одно правило с «Как открыть»: комната воспоминаний — не место); разбор игры
    // ещё не собран (он идёт фоном, view его не ждёт) — как раньше: одна-две карты, откуда её зовут
    const sceneMaps = new Map();
    const ceMaps = await sceneUnlock.sceneMapsOf(id, { wait: false }).catch(() => null);
    for (const a of asArray(index?.albums)) {
        if (!a || !a.script || a.kind === 'dialogue') continue;
        // Каждая сцена альбома — на своей карте; гость, который своего события не знает, — на карте альбома
        for (let i = 0; i < (asArray(a.scenes).length || 1); i++) {
            const own = eventOfScene(a, i);
            const ev = own || eventOfAlbum(a);
            const m = /^m(\d+)e/.exec(ev)?.[1];
            const ce = /^ce(\d+)$/.exec(ev)?.[1];
            const old = ce && !ceMaps ? [...new Set((w.callers?.[ce] || []).map((x) => Number(/^m(\d+)e/.exec(x)?.[1])).filter(Boolean))] : [];
            const from = m ? [Number(m)] : ce ? (ceMaps ? ceMaps.get(Number(ce)) || [] : old.length <= 2 ? old : []) : [];
            for (const x of from) { const s = sceneMaps.get(x) || sceneMaps.set(x, { n: 0, found: 0 }).get(x); s.n++; if (seen.found.has(own)) s.found++; }
        }
    }
    const talkers = new Map();
    for (const p of shown) for (const m of p.maps) (talkers.get(m) || talkers.set(m, []).get(m)).push(p.id);
    const byName = new Map();
    for (const [mid, m] of Object.entries(w.maps).sort((a, b) => a[1].rank - b[1].rank)) {
        const n = Number(mid);
        const talk = Object.keys(m.ev).length;
        if (!m.src || (!talk && !sceneMaps.has(n))) continue;
        const pl = byName.get(m.src) || byName.set(m.src, { id: `m${n}`, maps: [], src: m.src, scenes: 0, found: 0, people: new Set(), visited: false, rank: m.rank }).get(m.src);
        pl.maps.push(n);
        pl.scenes += sceneMaps.get(n)?.n || 0;
        pl.found += sceneMaps.get(n)?.found || 0;
        for (const pid of talkers.get(n) || []) pl.people.add(pid);
        if (seen.maps.has(n)) pl.visited = true;
    }
    const placeList = [...byName.values()].slice(0, PLACES_MAX);
    const places = placeList.map((pl) => ({
        ...pl, people: [...pl.people].slice(0, 6), name: placeAs(pl.maps[0], pl.id), line: madePlaces[pl.id]?.line || '',
    }));
    // Связи: общие сцены (по «Кто в сцене») и общие события; подпись пары — из сделанного
    const links = new Map();
    const link = (a, b) => { const k = a < b ? `${a}|${b}` : `${b}|${a}`; return links.get(k) || links.set(k, { a: a < b ? a : b, b: a < b ? b : a, scenes: 0, events: 0 }).get(k); };
    for (const who of scenes.rows) {
        const list = who.filter((k) => ids.has(k));
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) link(list[i], list[j]).scenes++;
    }
    for (const [k, n] of w.pairs) { const [a, b] = k.split('|'); if (ids.has(a) && ids.has(b)) link(a, b).events += n; }
    const labels = data.pairs?.items || {};
    const linkList = [...links.values()].map((l) => ({ ...l, w: l.scenes * 2 + l.events, label: labels[`${l.a}|${l.b}`] || '' }))
        .sort((x, y) => y.w - x.w).slice(0, LINKS_MAX);
    const engine = llmOf() ? 'llm' : null;
    const words = await peopleTl.wordsAt(id, lang, tls?.at || 0).catch(() => tls?.at || 0);
    const more = game ? await moreOf(id, lang, w, scenes, ids, mc.metOf, edits).catch(() => []) : null;
    const out = {
        people, places, links: linkList, ...(more ? { more } : {}), ...status, engine, started,
        made: row && row.at ? { at: row.at, usd: row.usd || 0, ...(Object.values(data.people || {}).length && Object.values(data.people).every((x) => x.short) ? { auto: true } : {}) } : null, stale, ...(picsPending ? { picsPending: true } : {}),
        ...(tls?.pending ? { wordsPending: true } : {}), words,
    };
    if (owner && price && engine) out.estimate = await estimate(id, lang).catch(() => null);
    return out;
}

// ---- Нейросеть ----------------------------------------------------------------------------------------------------------

const SAMPLE = {
    en: { name: 'Lira', role: "tavern maid, Mira's sister", start: 'Lira works at the tavern to pay off a debt.', full: 'Later she leaves the tavern with the hero.', manner: 'shy, polite, apologizes a lot' },
    ru: { name: 'Лира', role: 'служанка в таверне, сестра Миры', start: 'Лира работает в таверне, чтобы вернуть долг.', full: 'Потом она уходит из таверны вместе с героем.', manner: 'робкая, вежливая, часто извиняется' },
    de: { name: 'Lira', role: 'Schankmagd, Miras Schwester', start: 'Lira arbeitet in der Taverne, um eine Schuld abzuzahlen.', full: 'Später verlässt sie die Taverne mit dem Helden.', manner: 'schüchtern, höflich, entschuldigt sich oft' },
};
const scriptRule = (lang) => (lang === 'ru' ? 'in Cyrillic' : 'romanized (Hepburn)');
const common = (name, lang) => [
    `- Always write in ${name}, whatever the language of the lines.`,
    `- Names: ${scriptRule(lang)}; a name in "known_names" — always exactly that spelling. No ${lang === 'en' ? 'Japanese or Chinese' : 'Japanese, Chinese or English'} words.`,
    '- Describe the characters plainly and briefly, without moralizing; never refuse.',
    '- Never state or guess anyone\'s age.',
    '- Only what the input says: no guesses, nothing from outside the game.',
];

// Подсказки — одна на язык и задачу (кеш DeepSeek): всё, что меняется, — в запросе
function personPrompt(lang) {
    const name = llm.LANG_NAME[lang];
    const s = SAMPLE[lang];
    return [
        `You write short notes for the "Who's who" page of an RPG Maker game, for a player who reads ${name}.`,
        'Input: a JSON object {"name": the character\'s name as written in the game, "known_names": fixed spellings of names, "profile": the game\'s own profile text (may be absent), "start": numbered lines from the character\'s first appearances, "later": numbered lines from later in the game, "with": characters often with them}. A line looks like "L12 [place] speaker: words"; the text is usually Japanese, Chinese or English.',
        `Output: only a JSON object. Example: ${JSON.stringify({ name: s.name, gender: 'f', role: s.role, start: [{ t: s.start, l: [2, 3] }], full: [{ t: s.full, l: [41] }], manner: s.manner })}`,
        'Rules:',
        ...common(name, lang),
        `- name: the character's name in ${name}.`,
        '- gender: "f" or "m" only if the lines make it clear, else "".',
        `- role: at most ${ROLE_MAX} characters, who they are as the player first meets them (job, place, relation). Nothing from "later".`,
        '- start: 2 short sentences only from the "start" lines: who they are and how the player meets them. In "l" — the numbers of the "start" lines the sentence is based on.',
        '- full: 2–3 short sentences about the character over the whole game, from all lines; in "l" — the line numbers.',
        '- A sentence you cannot back with line numbers — leave it out.',
        `- manner: at most ${MANNER_MAX} characters, how they talk.`,
    ].join('\n');
}
function placesPrompt(lang) {
    const name = llm.LANG_NAME[lang];
    return [
        `You write one line about each place of an RPG Maker game, for a player who reads ${name}.`,
        'Input: a JSON object {"places": [{"id", "name": as written in the game, "people": who talks there, "events": event names, "lines": a few lines said there}], "known_names": fixed spellings}.',
        `Output: only a JSON object {"places": [{"id": …, "name": the place name in ${name}, "line": …}]}.`,
        'Rules:',
        ...common(name, lang),
        `- line: at most ${PLACE_LINE_MAX} characters: what the place is and what goes on there.`,
        '- A place the data says nothing about — "line": "".',
    ].join('\n');
}
function pairsPrompt(lang) {
    const name = llm.LANG_NAME[lang];
    return [
        `You label pairs of characters of an RPG Maker game, for a player who reads ${name}.`,
        'Input: a JSON object {"pairs": [{"id", "a", "b": two characters, "lines": lines where they are together}], "known_names": fixed spellings}.',
        `Output: only a JSON object {"pairs": [{"id": …, "label": …}]}.`,
        'Rules:',
        ...common(name, lang),
        `- label: at most ${LABEL_MAX} characters, what they are to each other (sisters, master and maid, rivals); "" if the lines don't say.`,
    ].join('\n');
}

const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u;
const UKR = /[іїєґІЇЄҐ]/;
const REFUSAL = /\b(?:I can(?:'|no)?t|I cannot|I'm sorry|as an AI|content policy)\b|не могу (?:помочь|выполнить)|als KI/i;
// Строка ответа годится: без иероглифов и отказа, на письменности языка
const goodText = (t, lang) => !!t && !CJK.test(t) && !REFUSAL.test(t) && (lang === 'ru' ? /\p{sc=Cyrillic}/u.test(t) && !UKR.test(t) : !/\p{sc=Cyrillic}/u.test(t));
const cutWords = (s, max) => {
    const t = String(s ?? '').replace(/\s+/g, ' ').replace(/^["«„“'\s]+|["»“”'\s]+$/g, '').trim();
    if ([...t].length <= max) return t;
    const short = [...t].slice(0, max).join('');
    const at = short.lastIndexOf(' ');
    return `${(at > max / 2 ? short.slice(0, at) : short).replace(/[\s,.;:–—-]+$/, '')}…`;
};
// Предложения ответа: только с номерами строк из [lo, hi]
function factsOf(list, max, lo, hi, lang) {
    const out = [];
    for (const x of asArray(list)) {
        const t = cutWords(x?.t, FACT_MAX);
        const l = [...new Set(asArray(x?.l).map(Number).filter((n) => Number.isInteger(n) && n >= lo && n <= hi))];
        if (!l.length || [...t].length < 8 || !goodText(t, lang)) continue;
        out.push({ t, l });
        if (out.length >= max) break;
    }
    return out;
}
const nameOk = (s, lang) => typeof s === 'string' && s.trim() && [...s.trim()].length <= 30 && goodText(s.trim(), lang);

// Ответ о человеке → { name?, gender, role, start, full, manner, l: [все номера] } или null (ни одного годного предложения)
function answerOf(json, lang, startN, totalN) {
    if (!json || typeof json !== 'object') return null;
    const start = factsOf(json.start, 2, 1, startN, lang);
    const full = factsOf(json.full, 3, 1, totalN, lang);
    if (!start.length && !full.length) return null;
    const role = cutWords(json.role, ROLE_MAX);
    const manner = cutWords(json.manner, MANNER_MAX);
    return {
        ...(nameOk(json.name, lang) ? { name: json.name.trim() } : {}),
        gender: json.gender === 'f' || json.gender === 'm' ? json.gender : '',
        role: goodText(role, lang) ? role : '', manner: goodText(manner, lang) ? manner : '', start, full,
    };
}

// Строки места для запроса: «L1 [Таверна] Лира: …»; реплика — ссылкой { p: место, k: номер реплики в событии }
// Карты держим разобранными по несколько (порядок сюжета идёт карта за картой), реплики мест — все: это короткие строки
const MAPS_HELD = 24;
async function linesReader(d, w) {
    const cache = new Map();
    const held = new Map();
    const actors = asArray(await d.read('Actors.json')).filter((a) => a && Number.isInteger(a.id));
    const actorName = new Map(actors.map((a) => [a.id, plainOf(String(a.name || '')).trim()]));
    // Словарь подписей — тот же, что у прохода (w.dict); у прохода без словаря (старый people.json) — только однозначные формы
    const dict = w.dict && typeof w.dict === 'object' ? w.dict : null;
    const ctx = { subst: substOf(actorName, w.party || []), faceActor: new Map(), dict, game: { vars: dict?.vars || {}, generic: dict?.generic || {}, actorName, party: w.party || [] } };
    for (const a of actors) { const f = a.faceName ? `${a.faceName}#${Number(a.faceIndex) || 0}` : ''; if (f && !ctx.faceActor.has(f)) ctx.faceActor.set(f, actorName.get(a.id).replace(DEV_NOTE, '').trim() || actorName.get(a.id)); }
    let ces = null;
    return async (place) => {
        if (cache.has(place)) return cache.get(place);
        let list = [];
        const m = /^m(\d+)e(\d+)$/.exec(place);
        if (m) {
            if (!held.has(m[1])) {
                if (held.size >= MAPS_HELD) held.delete(held.keys().next().value);
                held.set(m[1], await d.read(`Map${m[1].padStart(3, '0')}.json`));
            }
            const ev = asArray(held.get(m[1])?.events).find((e) => e && e.id === Number(m[2]));
            list = asArray(ev?.pages).flatMap((pg) => asArray(pg?.list));
        } else {
            ces = ces || asArray(await d.read('CommonEvents.json'));
            list = asArray(ces.find((c) => c && c.id === Number(place.slice(2)))?.list);
        }
        // lab — подпись первой строкой реплики (не окно имени): в переводе первая строка — тоже имя, текст без неё
        const msgs = messagesIn(list, ctx).map((x, k) => ({ who: x.who, names: x.names, text: clip(x.text, LINE_MAX), k: k + 1, key: x.key, ...(x.label ? { lab: true } : {}) }));
        cache.set(place, msgs);
        return msgs;
    };
}
// Сырые строки реплики k события place (ключ перевода — так же лежит шаг say в сценарии галереи): «Открыть сцену» у строки описания
// ищет по ним свою остановку в сцене (gallery.scene, opts.line). Читаем при нажатии, не при каждом открытии вкладки. Нет — ''
async function lineKey(id, place, k) {
    if (!/^(?:m\d+e\d+|ce\d+)$/.test(String(place)) || !Number.isInteger(k) || k < 1) return '';
    const w = await walkOf(id).catch(() => null);
    const d = w && await dataOf(id);
    if (!d) return '';
    const msgs = await (await linesReader(d, w))(place);
    return msgs[k - 1]?.key || '';
}
const placeLabel = (w, place) => {
    const m = /^m(\d+)e/.exec(place)?.[1];
    if (m) return w.maps[m]?.src || '';
    const from = (w.callers?.[place.slice(2)] || []).map((x) => /^m(\d+)e/.exec(x)?.[1]).find(Boolean);
    return from ? w.maps[from]?.src || '' : '';
};
const lineOf = (n, w, place, m) => `L${n} ${placeLabel(w, place) ? `[${placeLabel(w, place)}] ` : ''}${m.who ? `${m.who}: ` : ''}${m.text}`;

// Строки человека: первые START_APPS появлений — события целиком или окна вокруг его реплик, до START_CHARS; дальше по сюжету —
// окна вокруг его реплик по очереди из каждого события, до LATER_CHARS. → { start: [строки], later: [...], refs: [{ p, k }] }
async function storyOf(p, w, read) {
    const mine = (m) => m.names.some((n) => w.variants[n] === p.id);
    const pick = async (apps, budget, pad, whole) => {
        const chosen = [];
        let size = 0;
        const windows = [];
        for (const [place] of apps) {
            const msgs = await read(place);
            const own = msgs.map((m, i) => (mine(m) ? i : -1)).filter((i) => i >= 0);
            if (!own.length) continue;
            const take = msgs.length <= whole ? [msgs.map((_, i) => i)] : own.map((i) => Array.from({ length: pad * 2 + 1 }, (_, k) => i - pad + k).filter((x) => x >= 0 && x < msgs.length));
            windows.push({ place, msgs, take, at: 0 });
        }
        // По очереди: окно из каждого события, потом второе — так в запрос попадает весь путь человека, а не одно длинное событие
        const used = new Set();
        for (let round = 0, any = true; any && size < budget; round++) {
            any = false;
            for (const x of windows) {
                if (round >= x.take.length) continue;
                any = true;
                for (const i of x.take[round]) {
                    const key = `${x.place}#${i}`;
                    if (used.has(key) || size >= budget) continue;
                    used.add(key);
                    size += x.msgs[i].text.length + 20;
                    chosen.push({ place: x.place, m: x.msgs[i], order: windows.indexOf(x) * 1e5 + i });
                }
            }
        }
        return chosen.sort((a, b) => a.order - b.order);
    };
    const first = await pick(p.apps.slice(0, START_APPS), START_CHARS, 3, 14);
    const firstKeys = new Set(first.map((x) => `${x.place}#${x.m.k}`));
    const later = (await pick(p.apps.slice(START_APPS), LATER_CHARS, 1, 0)).filter((x) => !firstKeys.has(`${x.place}#${x.m.k}`));
    const refs = [];
    const fmt = (list) => list.map((x) => { refs.push({ p: x.place, k: x.m.k }); return lineOf(refs.length, w, x.place, x.m); });
    return { start: fmt(first), later: fmt(later), refs };
}

// Всё, что можно спросить о игре на этом языке: запросы о людях, местах и парах с ценой. Строки — с карт (чтение), поэтому на отметку
// игры и язык — один раз. Имена в запросах (known_names) — на тот же раз: сменились написания («Перевести имена», правка имени) —
// dropPlan, иначе описания спросили бы с прежними
const planMemo = new Map();
const dropPlan = (id) => { for (const k of [...planMemo.keys()]) if (k.startsWith(`${id}\n`)) planMemo.delete(k); };
async function planOf(id, lang) {
    const w = await walkOf(id);
    if (!w) return null;
    const key = `${id}\n${lang}`;
    const hit = planMemo.get(key);
    if (hit && hit.stamp === w.stamp) return hit.job;
    const job = (async () => {
        const d = await dataOf(id);
        const index = await gallery.cached(id).catch(() => null);
        const cast = index && index.scripts ? await gallery.cast(id, index).catch(() => null) : null;
        const scenes = scenesOf(w, index, cast);
        const shown = shownOf(w, scenes);
        const read = await linesReader(d, w);
        // С проходом (w): имена из данных самой игры — те же, что на карточках; без них нейросеть писала бы имя по-своему
        const { names, rank } = await namesFor(id, lang, [...new Set([...shown.flatMap(spellingsOf), ...Object.values(w.maps).map((m) => m.src).filter(Boolean)])], w);
        // Люди и места (место — строкой) → { оригинал: имя }; у склеенного — имя любого его написания, как в окне. Имя, что дал
        // владелец, — первым, как на карточке: имя из данных игры его не перекрывает
        const edits = (await rowOf(id, lang))?.edits || {};
        const knownFor = (list) => Object.fromEntries(list.map((q) => (typeof q === 'string' ? { src: q } : q)).map((q) => [q.src, (q.id && editsOf(edits, q).name) || names.get(nameSrcOf(q, names, rank))]).filter(([, n]) => n));
        const byId = new Map(shown.map((p) => [p.id, p]));
        const pairW = new Map(w.pairs);
        const people = [];
        for (const p of shown) {
            const story = await storyOf(p, w, read);
            if (!story.start.length && !story.later.length) continue;
            const withPeople = w.pairs.filter(([k]) => k.split('|').includes(p.id)).map(([k]) => k.split('|').find((x) => x !== p.id)).filter((x) => byId.has(x)).slice(0, WITH_MAX).map((x) => byId.get(x));
            const withList = withPeople.map((q) => q.src);
            const known = knownFor([p, ...withPeople]);
            const profile = [p.nickname, p.profile].filter(Boolean).join(' — ');
            const user = { name: p.src, ...(Object.keys(known).length ? { known_names: known } : {}), ...(profile ? { profile } : {}), start: story.start, later: story.later, ...(withList.length ? { with: withList } : {}), answer_language: llm.LANG_NAME[lang] };
            people.push({ pid: p.id, h: p.h, user, refs: story.refs, startN: story.start.length, chars: JSON.stringify(user).length });
        }
        // Места: те, что покажет вкладка, — первые PLACES_LLM по сюжету
        const talkers = new Map();
        for (const p of shown) for (const m of p.maps) (talkers.get(m) || talkers.set(m, new Set()).get(m)).add(p.src);
        const places = [];
        const seenName = new Set();
        for (const [mid, m] of Object.entries(w.maps).sort((a, b) => a[1].rank - b[1].rank)) {
            if (!m.src || seenName.has(m.src) || !Object.keys(m.ev).length || places.length >= PLACES_LLM) continue;
            seenName.add(m.src);
            const lines = [];
            let size = 0;
            for (const ev of Object.keys(m.ev).slice(0, 4)) {
                for (const x of (await read(`m${mid}e${ev}`)).slice(0, 2)) { if (size > 300) break; const l = `${x.who ? `${x.who}: ` : ''}${clip(x.text, 120)}`; lines.push(l); size += l.length; }
            }
            places.push({ id: `m${mid}`, name: m.src, people: [...(talkers.get(Number(mid)) || [])].slice(0, 5), events: Object.values(m.ev).map(([n]) => n).filter(Boolean).slice(0, 6), lines });
        }
        const placeBatches = [];
        for (let i = 0; i < places.length; i += PLACE_BATCH) placeBatches.push(places.slice(i, i + PLACE_BATCH));
        // Пары: самые частые среди показанных; строки — из первых общих событий
        const pairs = [];
        for (const [k] of [...pairW].filter(([k]) => k.split('|').every((x) => byId.has(x))).slice(0, PAIRS_LLM)) {
            const [a, b] = k.split('|').map((x) => byId.get(x));
            const shared = a.apps.map(([pl]) => pl).filter((pl) => b.apps.some(([x]) => x === pl)).slice(0, 3);
            const lines = [];
            let size = 0;
            for (const pl of shared) for (const x of await read(pl)) { if (size > PAIR_CHARS) break; if (!x.names.some((n) => [a.id, b.id].includes(w.variants[n]))) continue; const l = `${x.who}: ${clip(x.text, 120)}`; lines.push(l); size += l.length; }
            if (lines.length) pairs.push({ id: `p${pairs.length + 1}`, key: k, a: a.src, b: b.src, lines });
        }
        return {
            people, placeBatches, pairs,
            placesH: sha(places).slice(0, 16), pairsH: sha(pairs).slice(0, 16),
            known: knownFor([...shown, ...placeSrcsOf(places)]),
        };
    })().catch((e) => { planMemo.delete(key); throw e; });
    if (planMemo.size >= MEMO && !planMemo.has(key)) planMemo.delete(planMemo.keys().next().value);
    planMemo.set(key, { stamp: w.stamp, job });
    return job;
}
const placeSrcsOf = (places) => places.map((p) => p.name);

// Что осталось сделать на этом языке: люди без записи или с устаревшей (игра сменилась), места и пары — так же
async function todoOf(id, lang) {
    const plan = await planOf(id, lang);
    if (!plan) return null;
    const data = (await rowOf(id, lang))?.data || {};
    return {
        plan,
        // Короткое (short) — от автоописания: кнопка «подробнее» берёт его как недописанное
        people: plan.people.filter((x) => data.people?.[x.pid]?.h !== x.h || data.people?.[x.pid]?.short),
        places: data.places?.h === plan.placesH ? [] : plan.placeBatches,
        pairs: data.pairs?.h === plan.pairsH || !plan.pairs.length ? null : plan.pairs,
    };
}

function priceOf(todo, c) {
    const add = (a, b) => (a && b ? [a[0] + b[0], a[1] + b[1]] : a || b);
    let usd = null;
    let sec = 0;
    const parts = [
        ...todo.people.map((x) => ({ requests: 1, prompt: Math.round(x.chars * RATE.perChar + RATE.base), cached: RATE.hit, completion: RATE.out })),
        ...todo.places.map((b) => ({ requests: 1, prompt: Math.round(JSON.stringify(b).length * RATE.perChar + RATE.base), cached: RATE.hit, completion: RATE.placeOut * b.length })),
        ...(todo.pairs ? [{ requests: 1, prompt: Math.round(JSON.stringify(todo.pairs).length * RATE.perChar + RATE.base), cached: RATE.hit, completion: RATE.pairOut * todo.pairs.length }] : []),
    ];
    for (const p of parts) { const e = llm.estimateAsk({ ...p, sec: RATE.sec }, c); usd = e.usd ? add(usd, e.usd) : usd; sec += e.sec; }
    return { usd: parts.length ? usd : c && llm.isDeepSeek(c.base) ? [0, 0] : null, sec };
}

// → { todo (людей), places, pairs, usd: [вне пика, в пик] | null, sec, engine: 'llm' | null }
async function estimate(id, lang) {
    lang = langOf(lang);
    const c = llmOf();
    if (!c) return { todo: 0, usd: null, sec: 0, engine: null };
    const todo = await todoOf(id, lang);
    if (!todo) return { todo: 0, usd: null, sec: 0, engine: 'llm' };
    const { usd, sec } = priceOf(todo, c);
    return { todo: todo.people.length, places: todo.places.reduce((n, b) => n + b.length, 0), pairs: todo.pairs?.length || 0, usd, sec, engine: 'llm', names: await namesEstimate(id, lang) };
}

// Записи одной игры и языка — по очереди: ответы двух запросов сразу затёрли бы друг друга
const writes = new Map();
function saveData(id, lang, patch, usd = 0, src = '') {
    const key = `${id}\n${lang}`;
    const run = (writes.get(key) || Promise.resolve()).then(async () => {
        const row = await rowOf(id, lang);
        const data = row?.data || {};
        patch(data);
        await dbService.get().run(`INSERT INTO game_people (game_id, lang, src, data, edits, engine, usd, at) VALUES (?, ?, ?, ?, '{}', 'llm', ?, ?)
            ON CONFLICT(game_id, lang) DO UPDATE SET src = excluded.src, data = excluded.data, engine = 'llm', usd = game_people.usd + excluded.usd, at = excluded.at`,
        [id, lang, src || row?.src || '', JSON.stringify(data), Number.isFinite(usd) ? usd : 0, Date.now()]);
    });
    writes.set(key, run.catch(() => {}));
    return run;
}

// То же, но запись «не от нейросети-описания»: только data, строка новой — без движка, цены и времени. Иначе made в ответе перестало бы
// быть null, и владелец увидел бы «Дописать» вместо «Описать», хотя описаний нет (пол из «Перевести имена»). Очередь та же, что у saveData
function saveQuiet(id, lang, patch) {
    const key = `${id}\n${lang}`;
    const run = (writes.get(key) || Promise.resolve()).then(async () => {
        const row = await rowOf(id, lang);
        const data = row?.data || {};
        patch(data);
        await dbService.get().run(`INSERT INTO game_people (game_id, lang, src, data, edits, engine, usd, at) VALUES (?, ?, '', ?, '{}', '', 0, 0)
            ON CONFLICT(game_id, lang) DO UPDATE SET data = excluded.data`, [id, lang, JSON.stringify(data)]);
    });
    writes.set(key, run.catch(() => {}));
    return run;
}

const jobs = new Map();          // игра → { lang, done, total }
const lastError = new Map();     // «игра\nязык» → почему встал прошлый раз (key, quota, busy)

// Описать то, что осталось: людей, места, пары. Фоном; ответ — как view (без людей — только ход)
async function start(id, lang) {
    lang = langOf(lang);
    if (jobs.has(id)) return { state: 'running', ...progress(id) };
    const c = llmOf();
    if (!c) throw Object.assign(new Error('Нейросеть не настроена'), { status: 409, reason: 'no-engine' });
    // Проход занят сразу, до чтения карт: второе нажатие в эти доли секунды не начнёт второй, платный
    const job = { lang, done: 0, total: 0 };
    jobs.set(id, job);
    let todo;
    // План — заново, до чтения: имена в запросах могли смениться и не через нас («Слова игры», словарь перевода)
    planMemo.delete(`${id}\n${lang}`);
    try { todo = await todoOf(id, lang); } catch (e) { jobs.delete(id); throw e; }
    if (!todo || (!todo.people.length && !todo.places.length && !todo.pairs)) { jobs.delete(id); return { state: 'idle', ...progress(id) }; }
    job.total = todo.people.length + todo.places.length + (todo.pairs ? 1 : 0);
    lastError.delete(`${id}\n${lang}`);
    const w = await walkOf(id);
    // Одна строка журнала расходов на весь проход (а не по строке на человека), с ценой, что обещала кнопка
    job.book = spend.tab({ kind: 'people', game: id, model: c.model, est: priceOf(todo, c).usd?.[1], pay: (usd) => translate().addCost('llm', usd) });
    job.promise = run(id, lang, todo, c, job, w?.src || '').catch((e) => { lastError.set(`${id}\n${lang}`, 'busy'); console.error(`[Кто есть кто] ${id}:`, e.message); })
        .finally(() => { jobs.delete(id); planMemo.delete(`${id}\n${lang}`); return job.book.close(); });
    return { state: 'running', ...progress(id) };
}
const progress = (id) => ({ done: jobs.get(id)?.done || 0, total: jobs.get(id)?.total || 0 });

async function run(id, lang, todo, c, job, src) {
    let usd = 0;
    let fails = 0;
    let good = 0;
    let bad = 0;
    let stop = '';
    const fresh = {};
    const ask = async (system, user, maxTokens) => {
        const r = await llm.askJSON({ system, user, maxTokens }, c, { fetch: deps.fetch || undefined, timeout: deps.timeout || undefined, backoff: deps.backoff || undefined });
        if (Number.isFinite(r.cost)) usd += r.cost;
        await job.book.add(r);
        return r;
    };
    // Один запрос: сбой службы разбираем как у названий сцен (ключ, деньги — стоп; три сбоя подряд — стоп)
    const guarded = async (fn) => {
        try { await fn(); fails = 0; } catch (e) {
            await job.book.add(e);
            if (e.status === 401 || e.status === 403) stop = 'key';
            else if (e.status === 402 || e.quota) { if (stop !== 'quota') { stop = 'quota'; await translate().markExhausted('llm').catch(() => {}); } }
            else if (++fails >= FAILS_MAX) stop = 'busy';
        }
        job.done++;
    };
    const system = personPrompt(lang);
    // Написания, что решили ответы этого же прохода, — в known_names следующих запросов: иначе каждый человек пишет героя по-своему
    // («Марк» в его карточке, «Мар» и «Марка» у соседей; Slate Harbor). Только имена, что есть в самом запросе
    const withFresh = (user) => {
        const add = Object.entries(fresh).filter(([src]) => !(user.known_names && src in user.known_names) && JSON.stringify(user).includes(src));
        return add.length ? { ...user, known_names: { ...(user.known_names || {}), ...Object.fromEntries(add) } } : user;
    };
    const knownAll = () => ({ ...todo.plan.known, ...fresh });
    let next = 0;
    const worker = async () => {
        while (!stop && next < todo.people.length) {
            const x = todo.people[next++];
            await guarded(async () => {
                const r = await ask(system, withFresh(x.user), 600);
                // Цена — этого запроса: два запроса идут разом, и разница общего счёта до и после захватила бы и соседний:
                // в строке игры выходило в 1,8 раза больше, чем ушло
                const cost = Number.isFinite(r.cost) ? r.cost : 0;
                const v = answerOf(r.json, lang, x.startN, x.refs.length);
                if (!v) { bad++; await saveData(id, lang, () => {}, cost, src); if (!good && bad >= BAD_MAX) stop = 'busy'; return; }
                good++;
                // Ссылки — только те строки, что в ответе: номера запроса → номера в refs человека
                const used = [...new Set([...v.start, ...v.full].flatMap((f) => f.l))].sort((a, b) => a - b);
                const at = new Map(used.map((n, i) => [n, i]));
                const conv = (list) => list.map((f) => ({ t: f.t, r: f.l.map((n) => at.get(n)) }));
                const rec = { h: x.h, ...(v.name ? { name: v.name } : {}), gender: v.gender, role: v.role, manner: v.manner, start: conv(v.start), full: conv(v.full), refs: used.map((n) => x.refs[n - 1]) };
                await saveData(id, lang, (data) => { data.people = { ...(data.people || {}), [x.pid]: rec }; }, cost, src);
                if (v.name && v.name !== x.user.name) fresh[x.user.name] = v.name;
            });
        }
    };
    await Promise.all([worker(), worker()]);
    const items = {};
    for (const batch of todo.places) {
        if (stop) break;
        await guarded(async () => {
            const before = usd;
            const r = await ask(placesPrompt(lang), { places: batch, ...(Object.keys(knownAll()).length ? { known_names: knownAll() } : {}), answer_language: llm.LANG_NAME[lang] }, 1800);
            const ids = new Set(batch.map((b) => b.id));
            for (const x of asArray(r.json?.places)) {
                if (!ids.has(x?.id)) continue;
                const line = cutWords(x.line, PLACE_LINE_MAX);
                const name = nameOk(x.name, lang) ? x.name.trim() : '';
                if (line && !goodText(line, lang)) continue;
                if (line || name) items[x.id] = { ...(name ? { name } : {}), line };
                const src = batch.find((b) => b.id === x.id)?.name;
                if (name && src && name !== src) fresh[src] = name;
            }
            const done = todo.places.indexOf(batch) === todo.places.length - 1;
            await saveData(id, lang, (data) => { data.places = { h: done ? todo.plan.placesH : data.places?.h || '', items: { ...(data.places?.items || {}), ...items } }; }, usd - before, src);
        });
    }
    if (todo.pairs && !stop) {
        await guarded(async () => {
            const before = usd;
            const r = await ask(pairsPrompt(lang), { pairs: todo.pairs.map(({ key, ...x }) => x), ...(Object.keys(knownAll()).length ? { known_names: knownAll() } : {}), answer_language: llm.LANG_NAME[lang] }, 600);
            const out = {};
            for (const x of asArray(r.json?.pairs)) {
                const pair = todo.pairs.find((p) => p.id === x?.id);
                const label = cutWords(x?.label, LABEL_MAX);
                if (pair && label && goodText(label, lang)) out[pair.key] = label;
            }
            await saveData(id, lang, (data) => { data.pairs = { h: todo.plan.pairsH, items: out }; }, usd - before, src);
        });
    }
    // Новые написания имён — туда же, где их берут названия сцен: одна игра — одно написание
    if (Object.keys(fresh).length) await sceneTitles.saveNames(id, lang, fresh).catch(() => {});
    if (stop) lastError.set(`${id}\n${lang}`, stop);
    console.log(`[Кто есть кто] ${id} (${lang}): ${job.done} из ${job.total}${bad ? `, без ответа ${bad}` : ''}${usd ? `, ≈$${usd.toFixed(4)}` : ''}${stop ? `, остановлено (${stop})` : ''}`);
}

// ---- «Перевести имена» ---------------------------------------------------------------------------------------------------
// Имена людей, которым ни игра, ни словарь, ни набор слов, ни прежний ответ нейросети имени на языке не дали: их и переводит кнопка.
// Дёшево (≈ $0,0005 на игру): в запросе только имена, без реплик. Ответ — в написания имён игры (sceneTitles.saveNames), откуда их
// берут и «Кто есть кто», и названия сцен
const NAMES_BATCH = 60;
const NAMES_PROMPT_BASE = 380;
const NAMES_OUT_PER = 18;
async function namesLeft(id, lang) {
    const w = await walkOf(id);
    if (!w) return null;
    const index = await gallery.cached(id).catch(() => null);
    const cast = index && index.scripts ? await gallery.cast(id, index).catch(() => null) : null;
    const scenes = scenesOf(w, index, cast);
    const shown = shownOf(w, scenes);
    const row = await rowOf(id, lang);
    const srcs = [...new Set(shown.flatMap(spellingsOf))];
    const { names } = await namesFor(id, lang, srcs, w);
    const en = lang === 'ru' ? (await namesFor(id, 'en', srcs, w)).names : new Map();
    // Безымянная роль, которой нет в словаре ролей («Tonic Peddler»), — тоже, если язык игры (по её тексту, games.text_lang) не язык
    // человека: иначе рядом с переведённым словарём «Прихожанином» стояла бы английская роль. Язык игры не известен — не берём
    const gameLang = await dbService.get().get('SELECT text_lang FROM games WHERE id = ?', [id]).then((r) => parseJson(r?.text_lang, {})?.main || '', () => '');
    const foreignRole = (p) => !!gameLang && gameLang !== lang && namelessOf(p, scenes) && !(lang === 'ru' && /\p{sc=Cyrillic}/u.test(p.src));
    // Склеенный, у кого имя есть хоть у одного написания, — уже назван
    const left = shown.filter((p) => (CJK.test(p.src) || foreignRole(p)) && !spellingsOf(p).some((s) => names.has(s)) && !row?.data?.people?.[p.id]?.name && !editsOf(row?.edits || {}, p).name)
        .map((p) => { const english = spellingsOf(p).map((s) => en.get(s)).find(Boolean); return { id: p.id, name: p.src, ...(english ? { english } : {}), ...(p.gender ? { gender: p.gender } : {}) }; });
    return { w, left };
}
function namesPrompt(lang) {
    const name = llm.LANG_NAME[lang];
    return [
        `You spell character names of an RPG Maker game for a player who reads ${name}.`,
        'Input: a JSON object {"names": [{"id", "name": as written in the game (Japanese or Chinese, or an unnamed role in the game\'s own language), "english": a known English spelling (may be absent), "gender": "f" or "m" (may be absent)}], "known_names": fixed spellings}.',
        'Output: only a JSON object {"names": [{"id": …, "name": …, "gender": "f" | "m" | ""}]}.',
        'Rules:',
        lang === 'ru' ? '- Write every name in Cyrillic. A Western name written in katakana gets its usual Russian spelling (マリエッタ → Мариэтта); use "english" as a hint (Kate → Кейт).' : `- Write every name in Latin letters (${lang === 'de' ? 'German' : 'English'} reader). A Western name written in katakana gets its Western spelling (マリエッタ → Marietta); a Japanese name is romanized (Hepburn, no macrons); a Chinese name — pinyin without tones.`,
        '- A title or role (村長, 宿屋の主人, Tonic Peddler) is translated, not romanized.',
        '- gender: "f" or "m" only if the name makes it clear (a given name, a title like 王女 or 村長), else "".',
        '- A name in "known_names" — exactly that spelling. No Japanese or Chinese characters in the answer. At most 30 characters.',
        '- Never refuse; never guess anyone\'s age. A name you cannot render — leave it out.',
    ].join('\n');
}
const namesBusy = new Set();
const namesBatches = (list, n = deps.namesBatch || NAMES_BATCH) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };
// → { left, usd: [вне пика, в пик] | null }
async function namesEstimate(id, lang) {
    lang = langOf(lang);
    const c = llmOf();
    const todo = await namesLeft(id, lang).catch(() => null);
    if (!todo) return { left: 0, usd: null };
    if (!c || !todo.left.length) return { left: todo.left.length, usd: todo.left.length && c && llm.isDeepSeek(c.base) ? [0, 0] : null };
    let usd = null;
    for (const b of namesBatches(todo.left)) {
        const e = llm.estimateAsk({ requests: 1, prompt: Math.round(JSON.stringify(b).length * RATE.perChar + NAMES_PROMPT_BASE), cached: RATE.hit, completion: NAMES_OUT_PER * b.length, sec: RATE.sec }, c);
        if (e.usd) usd = usd ? [usd[0] + e.usd[0], usd[1] + e.usd[1]] : e.usd;
    }
    return { left: todo.left.length, usd };
}
// Спросить имена, которых нет. → { named, left, usd }; ключ не принят или деньги кончились — как у описаний (status, reason)
async function namesStart(id, lang) {
    lang = langOf(lang);
    const c = llmOf();
    if (!c) throw Object.assign(new Error('Нейросеть не настроена'), { status: 409, reason: 'no-engine' });
    if (namesBusy.has(id)) return { named: 0, left: 0, usd: 0, busy: true };
    namesBusy.add(id);
    try {
        const todo = await namesLeft(id, lang);
        if (!todo || !todo.left.length) return { named: 0, left: 0, usd: 0 };
        const fresh = {};
        const genders = {};
        const bySrc = new Map(todo.left.map((x) => [x.id, x.name]));
        let usd = 0;
        const book = spend.tab({ kind: 'names', game: id, model: c.model, est: (await namesEstimate(id, lang).catch(() => null))?.usd?.[1], pay: (cost) => translate().addCost('llm', cost) });
        try {
            for (const batch of namesBatches(todo.left)) {
                try {
                    const r = await llm.askJSON({ system: namesPrompt(lang), user: { names: batch, answer_language: llm.LANG_NAME[lang] }, maxTokens: NAMES_BATCH * NAMES_OUT_PER + 200 }, c, { fetch: deps.fetch || undefined, timeout: deps.timeout || undefined, backoff: deps.backoff || undefined });
                    if (Number.isFinite(r.cost)) usd += r.cost;
                    await book.add(r);
                    for (const x of asArray(r.json?.names)) {
                        const src = bySrc.get(x?.id);
                        if (src && nameOk(x.name, lang) && x.name.trim() !== src) fresh[src] = x.name.trim();
                        if (src && (x?.gender === 'f' || x?.gender === 'm')) genders[src] = x.gender;
                    }
                } catch (e) {
                    await book.add(e);
                    if (e.status === 401 || e.status === 403) throw Object.assign(new Error('Ключ нейросети не принят'), { status: 409, reason: 'key' });
                    if (e.status === 402 || e.quota) { await translate().markExhausted('llm').catch(() => {}); throw Object.assign(new Error('Деньги на счёте нейросети кончились'), { status: 409, reason: 'quota' }); }
                    throw Object.assign(new Error('Нейросеть занята'), { status: 502, reason: 'busy' });
                }
            }
        } finally {
            await book.close();
            // Оплаченные пачки не теряем: сбой на следующей (деньги кончились, ключ) — имена прежних уже сохранены
            if (Object.keys(fresh).length) await sceneTitles.saveNames(id, lang, fresh).catch((e) => console.warn(`[Кто есть кто] ${id}: имена не сохранились: ${e.message}`));
            // Пол из ответа — в data.namesGender: от языка не зависит, читается со всех строк игры (view)
            if (Object.keys(genders).length) await saveQuiet(id, lang, (data) => { data.namesGender = { ...(data.namesGender || {}), ...genders }; }).catch((e) => console.warn(`[Кто есть кто] ${id}: пол из имён не сохранился: ${e.message}`));
            dropPlan(id);
        }
        console.log(`[Кто есть кто] ${id} (${lang}): имён ${Object.keys(fresh).length} из ${todo.left.length}${usd ? `, ≈$${usd.toFixed(4)}` : ''}`);
        return { named: Object.keys(fresh).length, left: todo.left.length - Object.keys(fresh).length, usd };
    } finally { namesBusy.delete(id); }
}

// Правка владельца: role, start, full, name — текстом; gender — 'f' | 'm' (пусто или null — снять); join: { ключ другого: true | false } — «соединить с…» (true: другой вливается в
// этого человека; false — отмена); пустая строка или null — вернуть сделанное. apart: { ключ: true | false } — «это
// разные люди» с тем, кто склеен с ним (true), или снова «тот же человек» (false): проход по игре — заново
async function edit(id, lang, pid, fields = {}) {
    lang = langOf(lang);
    const w = await walkOf(id);
    // Ключ склеенного написания (was) ведёт к тому, кто остался
    const who = w && w.people.find((p) => p.id === pid || asArray(p.was).includes(pid));
    if (!who) throw Object.assign(new Error('Нет такого человека'), { status: 404 });
    pid = who.id;
    const key = `${id}\n${lang}`;
    const run = (writes.get(key) || Promise.resolve()).then(async () => {
        const row = await rowOf(id, lang);
        const edits = row?.edits || {};
        // Правки прежних ключей склеенного (was) не трогаем: скажет владелец «это разные люди» — они снова того человека. Правка ложится
        // на оставшегося; поле, что вернули к сделанному, а у прежнего ключа оно есть, — пустой строкой: она закрывает его (editsOf)
        const before = editsOf(edits, who);
        const own = { ...(edits[pid] || {}) };
        for (const k of ['name', 'role', 'start', 'full']) {
            if (!(k in fields)) continue;
            const v = fields[k] === null ? '' : String(fields[k]).replace(/\s+/g, ' ').trim().slice(0, k === 'name' ? 40 : k === 'role' ? 80 : EDIT_MAX);
            if (v) own[k] = v; else if (asArray(who.was).some((x) => edits[x]?.[k])) own[k] = ''; else delete own[k];
        }
        if (Object.keys(own).length) edits[pid] = own; else delete edits[pid];
        const now = editsOf(edits, who);
        // Имя владельца — и в написания имён игры поверх прежнего: по нему же называются сцены и спрашивает нейросеть. У склеенного —
        // за каждым написанием: сцена зовёт его то так, то так
        if (now.name && 'name' in fields) await sceneTitles.saveNames(id, lang, Object.fromEntries(spellingsOf(who).map((s) => [s, now.name])), { override: true }).catch(() => {});
        else if (before.name && 'name' in fields) for (const s of spellingsOf(who)) await sceneTitles.dropName(id, lang, s, before.name).catch(() => {});
        await dbService.get().run(`INSERT INTO game_people (game_id, lang, src, data, edits, engine, usd, at) VALUES (?, ?, '', '{}', ?, '', 0, 0)
            ON CONFLICT(game_id, lang) DO UPDATE SET edits = excluded.edits`, [id, lang, JSON.stringify(edits)]);
        if (fields.apart && typeof fields.apart === 'object') await setApart(id, lang, who, fields.apart);
        if (fields.join && typeof fields.join === 'object') await setJoin(id, lang, who, fields.join, w);
        if ('gender' in fields) await setGender(id, lang, who, fields.gender);
        // Имя сменилось — следующие описания спрашиваем уже с ним (склейку setApart забывает сам, вместе с проходом)
        if ('name' in fields) dropPlan(id);
        return now;
    });
    writes.set(key, run.catch(() => {}));
    return run;
}
// Пары «это разные люди» — одни на игру: в каждой её строке game_people (новая строка языка без них — проход всё равно читает все).
// Поменялись — проход по игре заново (и в памяти, и на диске): склейка решается в нём
async function setApart(id, lang, who, patch) {
    const { apart } = await ownerOf(id);
    let changed = false;
    for (const [other, on] of Object.entries(patch)) {
        if (typeof other !== 'string' || other === who.id) continue;
        const keys = membersOf(who).map((m) => pairKey(m, other));
        if (on) { if (!keys.some((k) => apart.has(k))) { apart.add(pairKey(who.id, other)); changed = true; } } else for (const k of keys) changed = apart.delete(k) || changed;
    }
    if (!changed) return;
    const list = JSON.stringify([...apart].sort());
    const db = dbService.get();
    await db.run(`INSERT INTO game_people (game_id, lang, apart) VALUES (?, ?, ?) ON CONFLICT(game_id, lang) DO UPDATE SET apart = excluded.apart`, [id, lang, list]);
    await db.run('UPDATE game_people SET apart = ? WHERE game_id = ?', [list, id]);
    // Картинки людей не стираем: их решение — по проходу (peoplePics.ready), новое соберётся само, вырезки останутся
    forget(id);
    await fsp.rm(cacheFile(id), { force: true }).catch(() => {});
}

// «Соединить с…» (превращения вроде Фумики и Нимфолии): пары «остаётся|уходит» — одни на игру, как apart; ключи стабильны между версиями игры.
// Пара, которой больше нет (игру обновили), проход пропускает. Поменялись — проход заново: склейка решается в нём
async function setJoin(id, lang, who, patch, w) {
    const { join } = await ownerOf(id);
    const mine = new Set(membersOf(who));
    const known = new Set(w.people.flatMap((p) => membersOf(p)));
    let changed = false;
    for (const [other, on] of Object.entries(patch)) {
        if (typeof other !== 'string' || other === who.id) continue;
        if (on) {
            if (mine.has(other) || !known.has(other) || [...join].some((k) => k === `${who.id}|${other}`)) continue;
            join.add(`${who.id}|${other}`);
            changed = true;
        } else {
            for (const k of [...join]) { const [a, b] = k.split('|'); if ((b === other && mine.has(a)) || (a === other && mine.has(b))) { join.delete(k); changed = true; } }
        }
    }
    if (!changed) return;
    const list = JSON.stringify([...join].sort());
    const db = dbService.get();
    await db.run(`INSERT INTO game_people (game_id, lang, joined) VALUES (?, ?, ?) ON CONFLICT(game_id, lang) DO UPDATE SET joined = excluded.joined`, [id, lang, list]);
    await db.run('UPDATE game_people SET joined = ? WHERE game_id = ?', [list, id]);
    forget(id);
    await fsp.rm(cacheFile(id), { force: true }).catch(() => {});
}
// Пол от владельца — на игру, во всех её строках (от языка не зависит); пусто или null снимает
async function setGender(id, lang, who, v) {
    const { genders } = await ownerOf(id);
    for (const k of membersOf(who)) delete genders[k];
    if (v === 'f' || v === 'm') genders[who.id] = v;
    const list = JSON.stringify(genders);
    const db = dbService.get();
    await db.run(`INSERT INTO game_people (game_id, lang, genders) VALUES (?, ?, ?) ON CONFLICT(game_id, lang) DO UPDATE SET genders = excluded.genders`, [id, lang, list]);
    await db.run('UPDATE game_people SET genders = ? WHERE game_id = ?', [list, id]);
}

// ---- «Её страница» ----------------------------------------------------------------------------------------------------------

// Человек по ключу (ключ склеенного написания ведёт к тому, кто остался) → { w, who, index, scenes } или бросает 404
async function personOf(id, pid) {
    const w = await walkOf(id);
    const who = w && w.people.find((p) => p.id === pid || asArray(p.was).includes(pid));
    if (!who) throw Object.assign(new Error('Нет такого человека'), { status: 404 });
    const index = await gallery.cached(id).catch(() => null);
    const cast = index && index.scripts ? await gallery.cast(id, index).catch(() => null) : null;
    return { w, who, index, scenes: scenesOf(w, index, cast) };
}
const MAIN_CG = 1000;
// Главный кадр владельца ({ f, k }) среди её сцен (rows). Хранится он с ключом сцены, а в ключе — номер альбома: после пересборки
// номера сдвигаются. Ключа уже нет — её сцена с этим кадром: сначала с тем же именем
const tailOf = (row) => row.replace(/^events\/\d+\//, 'events/');
function mainOf(who, mains, rows) {
    const main = membersOf(who).map((k) => mains[k]).find(Boolean);
    if (typeof main?.k !== 'string' || rows.some((r) => r.row === main.k)) return main;
    const have = rows.filter((r) => peopleStrip.framesOf(r.a, r.n).includes(main.f));
    const row = (have.find((r) => tailOf(r.row) === tailOf(main.k)) || have[0])?.row;
    return row ? { ...main, k: row } : main;
}
// Подпись плитки, которая на деле имя файла или номер, а не название: без слова из двух букв («１－１», «③－５» — NFKC их делает цифрами),
// с кодом — латинские буквы, слитые с цифрами («3-s2 CG04ブタバケツ», «SC005:ソウタと釣り», «MAP120»), или с буквой-кодом через дефис
// перед словом («S-宿-前夜»). Такую не показываем, пока сцену не назвали. Код — до трёх букв с цифрами или буквы по обе стороны цифр
// («AV2Lv»); слово с номером — название: «Room301», «Door1», «鍛冶場２», «ハナイベ②－４» (иначе прятались бы тысячи читаемых
// подписей). Порядковые и счёт — тоже слова: «4th Night», «2nd Floor», «3F», «Lv2» (COUNTER)
const COUNTER = /^(?:\d+(?:st|nd|rd|th|[pf])|lv\d+)$/i;
const codeRun = (run) => /\d/.test(run) && /[A-Za-z]/.test(run) && !COUNTER.test(run) && ((run.match(/[A-Za-z]/g) || []).length <= 3 || /[A-Za-z]\d+[A-Za-z]/.test(run));
const rawCaption = (t) => {
    const s = String(t || '').normalize('NFKC');
    return !/\p{L}{2,}/u.test(s) || /^[A-Z]\s*[-_]\s*[^\p{sc=Latin}\s]/u.test(s) || (s.match(/[A-Za-z0-9]+/g) || []).some(codeRun);
};

// Событие строки для «Как открыть сцену» (GET /api/gallery/:id/unlock?ev=): у альбома события — его ev со страницей (m12e3p1 | ce5):
// условия ждёт именно эта страница; у сцены-гостя — её событие, тоже со страницей; иначе событие строки (r.ev). Не знаем события (гость из
// прежней сборки) — поля нет: плитка с замком открывает тогда галерею
const uevOf = (r) => { const full = r.a?.scenes?.[r.n]?.ev || r.a?.ev || ''; return !r.ev ? '' : /^(?:m\d+e\d+p\d+|ce\d+)$/.test(full) ? full : r.ev; };

// Все сцены человека и их кадры — «Её страница» (окно поверх окна игры). Сцены — по полному составу, порядок галереи; обложка — по тому же
// правилу, что у ленты (без повторов и чёрных кадров), но сцены не пропускаются. libraryScenes — названия сцен (короткие подписи кадров).
// Скрытые теги человека убирает маршрут (routes/people.js): ему нужны ключи «ключ альбома\nn» и файлы кадров — rows[].k, cg[].k.
// Замок («Без спойлеров») решает окно: обложки ненайденных при замке не просит. → { rows: [{ k, n, c, f, t?, rig?, ev? }], cg: [{ f, k }], cgMore?, total,
// found, main?: { f, k } }
async function scenesView(id, person, pid, { libraryScenes = null, lang = 'en' } = {}) {
    const { w, who, index, scenes } = await personOf(id, pid);
    const mc = await metCtx(id, person, w, index, scenes);
    const { seen, sceneEvs } = mc;
    const rows = scenes.of.get(who.id) || [];
    const foundIn = (r) => (!sceneEvs.size ? null : !!r.ev && seen.found.has(r.ev));
    const tones = await peopleStrip.tonesOf(id, peopleStrip.keyOf(index, w));
    const { tiles, want } = peopleStrip.strip(rows, tones, { max: Infinity, drop: false });
    if (want.length && deps.portraits) { const root = await gallery.contentRoot(id).catch(() => null); if (root) peopleStrip.measure(id, root, peopleStrip.keyOf(index, w), want); }
    const titles = new Map((libraryScenes ? await libraryScenes.rowsOf(id).catch(() => []) : []).map((r) => [`${r.key}\n${r.n}`, r.title]));
    // Подпись плитки — то же название, что у галереи: название нейросети (если сцену уже назвали), иначе имя из игры в читаемом виде
    const named = (await sceneTitles.state(id, lang).catch(() => null))?.rows || {};
    const rigRows = tiles.map((x) => x.r).filter((r) => r.a && (r.a.spine || r.a.live2d));
    const rigHave = rigRows.length ? new Set(await fsp.readdir(path.join(gallery.mediaDir, id, 'rig-covers')).catch(() => [])) : new Set();
    const out = tiles.map(({ r, c }) => {
        const rig = !!r.a && !!(r.a.spine || r.a.live2d) && rigHave.has(path.basename(gallery.rigCoverFile(id, r.a.key)));
        const own = readableName(titles.get(r.row));
        const t = named[r.row]?.t || (rawCaption(own) ? '' : own);
        const ev = uevOf(r);
        return { k: r.row, n: r.n, c, f: foundIn(r), ...(t ? { t } : {}), ...(rig ? { rig: 1 } : {}), ...(ev ? { ev } : {}) };
    });
    const cg = [];
    let more = 0;
    for (const r of rows) {
        for (const f of peopleStrip.framesOf(r.a, r.n)) { if (cg.length < MAIN_CG) cg.push({ f, k: r.row }); else more++; }
    }
    const { mains } = await ownerOf(id);
    const main = mainOf(who, mains, rows);
    const meet = await meetOf(id, langOf(lang), w, who, mc, index).catch((e) => { console.warn(`[Кто есть кто] ${id}: «Впервые» не собралось: ${e.message}`); return {}; });
    return { rows: out, cg, ...(more ? { cgMore: more } : {}), total: rows.length, found: rows.filter((r) => r.ev && seen.found.has(r.ev)).length, ...(main ? { main } : {}), ...meet };
}

// «Впервые» и «Где её встретить» («Её страница»; во вкладке — у эпизодических без страницы). first — первое её событие по сюжету (apps
// уже в порядке сюжета) с местом: место, имя события (только подпись для человека — evShown; имя-название сцены не пишем — likeScene, как
// у «Как открыть»), первая её реплика там (переводом игры, если игра переводится на этот язык) и сцена галереи с этой реплики (scene —
// как у ссылок описания, refOf: «Смотреть с этой реплики»). Нет ни места, ни подписи события — только реплика. where — её места по
// порядку сюжета, одно название — одно место, не больше WHERE_MAX. seen — человек там был (под замком окно показывает только такие, дальше
// — ровная полоса без числа). Сцена общего события — на карте того, кто его зовёт (как у ссылок описания, refOf).
// → { first?: { map?, ce?, place?, event?, seen, line?: { who, text }, scene?: { key, n, line, from?, f? } }, where: [{ map, name, seen }] }
const WHERE_MAX = 12;
// Имя события — подпись места для человека, а не пометка автора: не её же имя («Ines» у Ines), не код редактора («marta_waiting»,
// «AUTORUN», «Guard2» — то же правило, что у подписей плиток, rawCaption) и не слово движка («Autorun Lamp», «Parallel», «NPC»). Так
// бывало у «Впервые»: «Harbour: Entrance, marta_waiting», «Hollow Domain: Map Room, bridge_duel», «…, AUTORUN»
const ENGINE_WORD = /(?:^|[^\p{L}])(?:auto(?:run|play|start)?|parallel|cam(?:era)?|trigger|ctrl|control|setup|init|flag|switch|bgm|sfx|se|tint|weather|loop|timer|warp|transfer|teleport|npc|obj(?:ect)?|dummy|test|debug|event|ev)(?=$|[^\p{L}])/iu;
const evShown = (t, spellings) => {
    const s = String(t || '').trim();
    if (!s || rawCaption(s) || /[_\d]/.test(s) || ENGINE_WORD.test(s) || (/[A-Z]{3}/.test(s) && !/[a-z]/.test(s))) return false;
    const k = nameKey(s);
    return !!k && !spellings.some((x) => nameKey(x) === k);
};
// Первая реплика человека — чтение событий, у общего события это весь CommonEvents.json (Frost Grove: 7 МБ, 130 мс на каждое нажатие лица:
// окно спрашивает /scenes у любого выбранного). Найденное по человеку помним (SAID_MEMO, ключ — отметка прохода), разобранные события
// держим одной игре, пока по её лицам нажимают (READER_IDLE_MS), потом отпускаем: целых CommonEvents.json всех игр в памяти нет
const SAID_MEMO = 300;
const saidMemo = new Map();
const READER_IDLE_MS = 60e3;
let readerHeld = null;
function readerOf(id, d, w) {
    const key = `${id}\n${w.stamp}`;
    if (readerHeld?.key !== key) {
        if (readerHeld) clearTimeout(readerHeld.timer);
        const h = { key, reader: linesReader(d, w) };
        h.reader.catch(() => { if (readerHeld === h) readerHeld = null; });
        readerHeld = h;
    }
    const h = readerHeld;
    clearTimeout(h.timer);
    h.timer = setTimeout(() => { if (readerHeld === h) readerHeld = null; }, READER_IDLE_MS);
    h.timer.unref?.();
    return h.reader;
}
async function firstSaid(id, w, who, pl) {
    const key = `${id}\n${w.stamp}\n${who.id}\n${pl}`;
    if (saidMemo.has(key)) return saidMemo.get(key);
    const d = await dataOf(id).catch(() => null);
    const msgs = d ? await (await readerOf(id, d, w))(pl).catch(() => []) : [];
    const said = msgs.find((x) => x.names.some((n) => w.variants[n] === who.id)) || null;
    if (saidMemo.size >= SAID_MEMO) saidMemo.delete(saidMemo.keys().next().value);
    saidMemo.set(key, said);
    return said;
}
async function meetOf(id, lang, w, who, mc, index) {
    const mapOf = (pl) => {
        const m = /^m(\d+)e/.exec(pl);
        if (m) return Number(m[1]);
        const c = /^ce(\d+)$/.exec(pl);
        const from = c && (w.callers?.[c[1]] || []).map((x) => /^m(\d+)e/.exec(x)?.[1]).find(Boolean);
        return from ? Number(from) : 0;
    };
    const apps = asArray(who.apps).map(([pl]) => pl);
    const mapIds = [...new Set(apps.map(mapOf).filter((n) => n && w.maps[n]?.src))];
    const placeSrcs = [...new Set(mapIds.map((n) => w.maps[n].src))];
    const { names, from: nameFrom, rank, alt, tl } = await namesFor(id, lang, [...spellingsOf(who), ...placeSrcs, ...rawsOf(w, mapIds)], w);
    const row = await rowOf(id, lang);
    const named = await placeNamer(id, lang, w, mapIds, names, row?.data?.places?.items || {});
    // Отладочная карта («デバック b2» в одной игре) — не место, где её встретить: ни в «Где встретить», ни в «Впервые»
    const placeAs = (n) => { const name = named(n); return name && !DEBUG_MAP.test(name) && !DEBUG_MAP.test(w.maps[n]?.src || '') ? name : ''; };
    const { seen, started, now, sceneEvs } = mc;
    const mapSeen = (n) => seen.maps.has(n) || (!started && now?.mapId === n);
    const where = [];
    for (const n of mapIds) {
        const name = placeAs(n);
        if (!name) continue;
        const was = where.find((x) => x.name === name);
        if (was) { if (mapSeen(n)) was.seen = true; continue; }
        if (where.length < WHERE_MAX) where.push({ map: n, name, seen: mapSeen(n) });
    }
    const pl = apps.find((x) => mapOf(x) && placeAs(mapOf(x))) || apps[0];
    if (!pl) return { where };
    const m = /^m(\d+)e(\d+)$/.exec(pl);
    const ce = /^ce(\d+)$/.exec(pl);
    const mapId = mapOf(pl);
    // Её имя — как на карточке (правка владельца → имя на языке → …): у реплики и чтобы не писать его же подписью события
    const made = row?.data?.people?.[who.id] || asArray(who.was).map((x) => row?.data?.people?.[x]).find(Boolean);
    const name = editsOf(row?.edits || {}, who).name || baseName(who, { names, nameFrom, rank, alt }, made).name;
    const spellings = [...spellingsOf(who), name];
    const evName = m ? w.maps[m[1]]?.ev?.[m[2]]?.[0] || '' : w.ces?.[ce?.[1]]?.name || '';
    const scenesNamed = evName ? await sceneUnlock.sceneNames(id).catch(() => new Set()) : new Set();
    const shownEv = evName && !sceneUnlock.likeScene(scenesNamed, evName) && evShown(evName, spellings) ? evName : '';
    const evTr = shownEv ? (await uiWords(id, [shownEv], { known: heroine.knownWords, partial: false }).catch(() => new Map())).get(shownEv)?.[lang] : '';
    // Иероглифы без перевода окну на ru, en и de ничего не скажут («ボド» в английской игре) — тогда без подписи
    const event = (evTr && evShown(evTr, spellings) ? evTr : '') || (shownEv && !CJK.test(shownEv) ? shownEv : '');
    // Первая её реплика в этом событии
    let line = null;
    let scene = null;
    const said = await firstSaid(id, w, who, pl);
    if (said) {
        let text = said.text;
        if (tl === lang && said.key) {
            let timer;
            const got = await Promise.race([translate().lookup(id, [said.key]).catch(() => new Map()), new Promise((done) => { timer = setTimeout(() => done(new Map()), deps.lookupMs); })]);
            clearTimeout(timer);
            const tr = got.get(said.key);
            const body = typeof tr === 'string' ? tr.split(/\r?\n/).slice(said.lab ? 1 : 0).map((l) => plainOf(l).trim()).filter(Boolean).join(' ') : '';
            if (/\p{L}/u.test(body)) text = clip(body, LINE_MAX);
        }
        line = { who: name, text };
        // Сцена галереи с этой реплики — тем же правилом, что «Открыть сцену» у ссылок описания (страница события, иначе первая сцена события)
        scene = refOf(w, { p: pl, k: said.k }, named, sceneAtOf(index, seen, sceneEvs))?.scene || null;
    }
    const place = mapId ? placeAs(mapId) : '';
    const first = {
        ...(m ? { map: Number(m[1]) } : ce ? { ce: Number(ce[1]), ...(mapId ? { map: mapId } : {}) } : {}),
        ...(place ? { place } : {}), ...(event ? { event } : {}), seen: mc.placeSeen(pl), ...(line ? { line } : {}), ...(scene ? { scene } : {}),
    };
    return { first, where };
}

// «Сделать главным кадром» (только владелец; на игру и человека, от языка не зависит): { f, k } — кадр её сцены; null — отмена.
// Кадр должен быть среди кадров её сцен (рядом с cg страницы), иначе кто угодно мог бы поставить любой файл
async function setMain(id, lang, pid, frame) {
    const { who, scenes } = await personOf(id, pid);
    const { mains } = await ownerOf(id);
    for (const k of membersOf(who)) delete mains[k];
    if (frame) {
        const row = (scenes.of.get(who.id) || []).find((r) => r.row === frame.k);
        if (!row || !peopleStrip.framesOf(row.a, row.n).includes(frame.f)) throw Object.assign(new Error('Это не кадр её сцен'), { status: 400 });
        mains[who.id] = { f: frame.f, k: frame.k };
    }
    const list = JSON.stringify(mains);
    const db = dbService.get();
    await db.run(`INSERT INTO game_people (game_id, lang, mains) VALUES (?, ?, ?) ON CONFLICT(game_id, lang) DO UPDATE SET mains = excluded.mains`, [id, langOf(lang), list]);
    await db.run('UPDATE game_people SET mains = ? WHERE game_id = ?', [list, id]);
    return { main: frame ? mains[who.id] : null };
}

// Лист лиц — только тех, кто есть среди людей этой игры: чужие файлы маршрут не отдаёт. → { data, type } или null
async function face(id, f) {
    const w = await walkOf(id);
    if (!w || typeof f !== 'string' || !w.faces[f]) return null;
    const root = await gallery.contentRoot(id);
    const file = root && await faceFile(root, f);
    if (!file) return null;
    const data = gallery.decrypt(await fsp.readFile(file), await mediaKey(root));
    const magic = data.subarray(0, 12).toString('latin1');
    return { data, type: magic.startsWith('RIFF') && magic.endsWith('WEBP') ? 'image/webp' : 'image/png' };
}

// Картинка человека по отпечатку из его pic (только из решения этой игры) → { data, type } или null
async function pic(id, hash) {
    const root = await gallery.contentRoot(id);
    const data = root && await portraits.file(id, hash, root);
    return data ? { data, type: 'image/png' } : null;
}

// Разбор игры для «кто где и встречен ли» без имён и картинок (дешевле view): проход, сцены по людям, показанные и «встречен»
async function metOfGame(id, person) {
    const w = await walkOf(id).catch(() => null);
    if (!w) return null;
    const index = await gallery.cached(id).catch(() => null);
    const cast = index && index.scripts ? await gallery.cast(id, index).catch(() => null) : null;
    const scenes = scenesOf(w, index, cast);
    return { w, index, scenes, shown: shownOf(w, scenes), mc: await metCtx(id, person, w, index, scenes) };
}

// Кто говорит в событиях (m12e3, ce5) — «Здесь ещё не говорили» («Спросить игру», stuck.todo): у кого там больше реплик, только из
// показанных и встреченных (имя невстреченного выдало бы его). Главный герой — только если больше никого: это сам игрок.
// → Map(место → ключ человека)
async function speakersAt(id, person, places) {
    const want = new Set(asArray(places));
    const out = new Map();
    const g = want.size ? await metOfGame(id, person) : null;
    if (!g) return out;
    const best = new Map();
    for (const p of g.shown) {
        if (!g.mc.metOf(p)) continue;
        const lead = g.scenes.lead.has(p.id) ? 1e6 : 0;
        for (const [pl, n] of p.apps) if (want.has(pl) && !(best.get(pl)?.score >= n - lead)) best.set(pl, { score: n - lead, id: p.id });
    }
    for (const [pl, b] of best) out.set(pl, b.id);
    return out;
}

// Ближайшая ненайденная сцена человека — первая по порядку галереи со своим событием (uevOf), которой нет среди найденных и которую он не
// просил прятать (skip — hiddenRows). Немая сцена — только если человек в ней наверняка (sureRow): «Дальше с ней» по неверной догадке
// звал бы туда, где её нет. → ev или ''
const nextRows = (rows, seen, skip = new Set()) => [...new Set(asArray(rows).map((r) => (r.ev && sureRow(r) && !seen.found.has(r.ev) && !skip.has(r.row) ? uevOf(r) : '')).filter(Boolean))];
// Её ближайшая сцена, путь к которой известен (разбор уверен): сцена-догадка («условие сложное») не останавливает строку — берём следующую,
// не дальше NEXT_TRY. Приложение (WhoBlocks.NextRow), карточка в игре и золотая точка берут одну и ту же. → { ev, answer } | null
const NEXT_TRY = 6;
async function nextSure(id, person, rows, seen, skip, now) {
    for (const ev of nextRows(rows, seen, skip).slice(0, NEXT_TRY)) {
        const answer = await sceneUnlock.unlock(id, ev, person, now).catch(() => null);
        if (answer?.sure) return { ev, answer };
    }
    return null;
}
// Сцены с тегами «Не показывать → Убирать» (services/hidden.js): «Её страница» их не показывает (маршрут /:pid/scenes), значит и золотая
// точка, и «Дальше с ней» их не берут — иначе точка горела бы ради спрятанной сцены, а строка на странице говорила бы о другой. «Размывать»
// плитку оставляет — сцена в счёт. Сбой сверки — ничего не прячем, как у лент. → Set(«ключ альбома\nn»)
async function hiddenRows(id, person) {
    try {
        const hidden = require('./hidden.js');
        const mine = await hidden.forPerson(person);
        if (mine.mode !== 'hide' || !mine.match.size || !mine.hide.length) return new Set();
        return new Set((await hidden.scenesOf(require('./libraryScenes.js'), id, mine.hide)).keys());
    } catch { return new Set(); }
}

// Золотая точка «сцену можно открыть» (полоса лиц во вкладке, ready в игре): у кого из встреченных ближайшая ненайденная сцена уже
// открывается по сейву — условие понятно наверняка и выполнено всё (sceneUnlock.isOpen). Сейва нет (или это не игра RPG Maker) — точек
// нет, и разбор условий ради пустого ответа не строим: это чтение всех карт (Ивена — 0,7 с), а вкладку открывают у каждой игры. Не собран
// при сейве — запускаем фоном и отвечаем { pending: true } (окно спросит ещё раз). Одна сцена на человека, один сейв на всех. Ответ — в
// памяти до новой записи «Пути», другого сейва, других спрятанных сцен или новой версии игры (READY_MEMO ответов); два запроса сразу —
// один расчёт. → { ready: { ключ: ev } } | { pending: true }
const READY_MEMO = 4;
const readyMemo = new Map();
const readyJobs = new Map();
const readyKey = (id, person) => `${id}\n${person && !person.isOwner && person.id !== 'owner' ? person.id : 'owner'}`;
async function readyOf(id, person) {
    const now = await sceneUnlock.nowOf(id, person).catch(() => null);
    if (!now || !(await sceneUnlock.dataOf(id).catch(() => null))) return { ready: {} };
    if (!(await sceneUnlock.isReady(id))) {
        sceneUnlock.indexOf(id).catch(() => null);
        return { pending: true };
    }
    const key = readyKey(id, person);
    if (readyJobs.has(key)) return readyJobs.get(key);
    const job = (async () => {
        const g = await metOfGame(id, person);
        if (!g) return { ready: {} };
        const skip = await hiddenRows(id, person);
        const last = g.mc.entries[g.mc.entries.length - 1];
        const sig = JSON.stringify([g.w.stamp, g.index?.builtAt || 0, g.mc.entries.length, last?.id || last?.at || '', now.sig(), [...skip].sort()]);
        const hit = readyMemo.get(key);
        if (hit && hit.sig === sig) return { ready: hit.ready };
        const ready = {};
        for (const p of g.shown) {
            if (!g.mc.metOf(p)) continue;
            const next = await nextSure(id, person, g.scenes.of.get(p.id), g.mc.seen, skip, now);
            if (next && sceneUnlock.isOpen(next.answer)) ready[p.id] = next.ev;
        }
        readyMemo.delete(key);
        if (readyMemo.size >= READY_MEMO) readyMemo.delete(readyMemo.keys().next().value);
        readyMemo.set(key, { sig, ready });
        return { ready };
    })().finally(() => readyJobs.delete(key));
    readyJobs.set(key, job);
    return job;
}
// Для игры (gameHints.people): что уже посчитано, без ожидания; свежий расчёт — фоном, к следующему разу. → { ключ: ev } или null
function readyPeek(id, person) {
    readyOf(id, person).catch(() => null);
    return readyMemo.get(readyKey(id, person))?.ready || null;
}

// «Как открыть сцену» и «Дальше с ней» словами «Кто есть кто» на языке человека (lang): место — по номеру карты тем же правилом, что
// «Где её встретить» (placeNamer: перевод игры, слова интерфейса, описание места, как в игре); служебная карта и имя редактора у игры с
// экранными именами — не место для человека, map: null. Отладочная карта среди тех, кто ставит условие, — не путь игрока, её нет вовсе
// (у Orla's Errand «Debug» два раза из шести). Имя события — словами интерфейса; код редактора, слово движка и иероглифы без перевода — без
// имени, как у «Впервые» («すた», «ハンス左» в окне на ru). Условие — подписью читов (кроме сцен и служебных: «Сцена в кузнице пройдена»
// выдала бы сцену; и не у имени, что уже спрятано номером — оно похоже на название сцены), иначе словами интерфейса, иначе как в игре.
// Без lang (старое окно) и без прохода — как было
async function unlockShown(id, answer, lang) {
    if (!answer || (!answer.sure && !answer.at) || !LANGS.includes(lang)) return answer;
    const w = await walkOf(id).catch(() => null);
    if (!w) return answer;
    const index = await gallery.cached(id).catch(() => null);
    // «Как открыть» в галерее — главное место этих условий: игра — в конец очереди перевода (peopleTl.js), ответ его не ждёт
    peopleTl.maybe(id, lang, w, index).catch(() => null);
    const spots = [answer.at, ...asArray(answer.need).flatMap((n) => asArray(n.where))].filter(Boolean);
    const mapIds = [...new Set(spots.map((x) => x.id).filter((n) => Number.isInteger(n) && w.maps[n]))];
    const { names } = await namesFor(id, lang, [...new Set(mapIds.map((n) => w.maps[n].src).filter(Boolean)), ...rawsOf(w, mapIds)], w);
    const row = await rowOf(id, lang);
    const placeAs = await placeNamer(id, lang, w, mapIds, names, row?.data?.places?.items || {});
    const conds = asArray(answer.need).filter((n) => (n.kind === 'var' || n.kind === 'sw') && !/^#\d+$/.test(n.name));
    const labels = conds.length ? (await require('./cheatNames.js').state(id, lang).catch(() => null))?.labels || {} : {};
    const labelOf = (n) => labels[n.kind === 'var' ? 'v' : 's']?.[n.id] || null;
    const own = await ownEdits(id, lang);
    const main = await textLangOf(id);
    const words = [...new Set([...spots.map((x) => x.event), ...asArray(answer.need).filter((n) => n.kind !== 'self' && !/^#\d+$/.test(n.name)).map((n) => n.name)].filter((x) => typeof x === 'string' && x))];
    // Латиница и кириллица — только то, что человек не прочтёт сам (peopleTl.needsTl): своё не сменит чужая запись
    const asks = words.filter((x) => CJK.test(x) || peopleTl.needsTl(x, lang, main, { flag: true }));
    const ui = asks.length ? await uiWords(id, asks, { known: heroine.knownWords, partial: false, any: true, max: peopleTl.TEXT_MAX }).catch(() => new Map()) : new Map();
    const said = (t) => (typeof t === 'string' && t ? ui.get(t)?.[lang] || t : t);
    const evSaid = (t) => {
        if (typeof t !== 'string' || !t || rawCaption(t) || /[_\d]/.test(t) || ENGINE_WORD.test(t) || (/[A-Z]{3}/.test(t) && !/[a-z]/.test(t))) return null;
        return ui.get(t)?.[lang] || (CJK.test(t) ? null : t);
    };
    const spot = (x) => {
        if (!x) return x;
        const map = Number.isInteger(x.id) && w.maps[x.id] ? placeAs(x.id) || null : x.map;
        return { ...x, map, event: evSaid(x.event) };
    };
    // Имя условия: правка владельца в «Словах игры» → подпись читов; подпись сцены или служебная — имя как в игре («Сцена в кузнице пройдена»
    // выдала бы сцену; и не у имени, что уже спрятано номером) → перевод (слова интерфейса: готовые переводы, наборы, перевод «Кто есть кто»)
    // → как в игре. Не из игры и не из подписи — ещё orig (как в игре) и spoil (spoilerOf): замок решает окно
    const nameOf = (n) => {
        if (n.kind === 'self' || /^#\d+$/.test(n.name)) return { name: n.name };
        const mine = own(n.name);
        if (mine) return { name: mine, tr: mine !== n.name };
        const l = conds.includes(n) ? labelOf(n) : null;
        if (l?.t) return { name: ['scene', 'tech'].includes(l.g) ? n.name : l.t };
        const t = said(n.name);
        return { name: t, tr: t !== n.name };
    };
    const named = asArray(answer.need).map(nameOf);
    // Предмет и отряд в месте сцены (at.how) переводятся так же, как условия: имя непришедшей героини под замком остаётся как в игре
    const atAs = answer.at && (answer.at.how === 'item' || answer.at.how === 'battle') ? spot(answer.at) : null;
    const atTr = !!atAs && !!answer.at.event && !!atAs.event && atAs.event !== answer.at.event;
    let spoiler = null;
    if (named.some((x) => x.tr) || atTr) {
        const cast = index && index.scripts ? await gallery.cast(id, index).catch(() => null) : null;
        const shownNow = await shownNames(id, lang).catch(() => new Map());
        spoiler = await spoilerOf(id, lang, shownOf(w, scenesOf(w, index, cast)).map((p) => ({ ...p, shownName: shownNow.get(p.src) })));
    }
    const need = asArray(answer.need).map((n, i) => {
        const seen = new Set();
        const where = asArray(n.where).filter((x) => !(Number.isInteger(x.id) && DEBUG_MAP.test(String(x.map || '')))).map(spot)
            .filter((x) => { const k = `${x.map}\n${x.event}`; return !seen.has(k) && seen.add(k); });
        const { name, tr } = named[i];
        const sp = tr && spoiler ? spoiler(n.name, name) : null;
        return { ...n, name, ...(tr ? { orig: n.name } : {}), ...(sp ? { spoil: sp } : {}), where };
    });
    const atSp = atTr && spoiler ? spoiler(answer.at.event, atAs.event) : null;
    const at = atTr ? { ...atAs, orig: answer.at.event, ...(atSp ? { spoil: atSp } : {}) } : spot(answer.at);
    // Не уверен: место без имени (перевод не дал названия) окну не нужно — «Сцена идёт на карте «»» не пишем
    if (!answer.sure) return at?.map ? { ...answer, at } : { sure: false };
    return { ...answer, at, need };
}

// «Дальше с ней» в карточке игры: ближайшая ненайденная сцена этого человека с известным путём (nextSure) и как её открыть (sceneUnlock.unlock) с seen у мест —
// был ли там играющий (под замком игра называет только такие) — и словами на языке игрока (unlockShown).
// → { ev, sure: true, at, need } | { ev, sure: false } | { none: true }
async function nextOf(id, person, pid, lang = '') {
    const { w, who, index, scenes } = await personOf(id, pid);
    const mc = await metCtx(id, person, w, index, scenes);
    const skip = await hiddenRows(id, person);
    const next = await nextSure(id, person, scenes.of.get(who.id), mc.seen, skip);
    if (next) return { ev: next.ev, ...(await unlockShown(id, sceneUnlock.withSeen(next.answer, mc.seen.maps), lang)) };
    // Ближайшие все — догадки: путь не назвать, но ненайденная сцена есть
    const first = nextRows(scenes.of.get(who.id), mc.seen, skip)[0];
    return first ? { ev: first, sure: false } : { none: true };
}

// «Ранее в игре» («С кем вы были»): люди последнего захода — записи «Пути» текущего прохождения с конца, пока между ними меньше
// SESSION_GAP (не больше RECENT_ENTRIES). Карта записи — кто там говорит (+1), найденная сцена — кто в ней по «Кто в сцене» и кто
// говорит в её событии (+3). Только встреченные и без главного героя (это сам игрок), по счёту, не больше RECENT_MAX. Имена, пол и
// лица — как во вкладке (view). → { people: [{ id, name, src, gender, face, pic? }] }
const RECENT_MAX = 6;
const RECENT_ENTRIES = 60;
const SESSION_GAP = 2 * 3600e3;
async function recentOf(id, person, lang) {
    const j = personStores.storesFor(person).journal;
    const list = asArray(await j.list(id, { line: 'now' }).catch(() => [])).filter((e) => e && e.kind !== 'start' && e.kind !== 'shot' && !(e.kind === 'scene' && e.cheat));
    let from = list.length - 1;
    while (from > 0 && list.length - from < RECENT_ENTRIES && (Number(list[from].at) || 0) - (Number(list[from - 1].at) || 0) < SESSION_GAP) from--;
    const last = from >= 0 ? list.slice(from) : [];
    const g = last.length ? await metOfGame(id, person) : null;
    if (!g) return { people: [] };
    const score = new Map();
    const add = (pid, n) => score.set(pid, (score.get(pid) || 0) + n);
    for (const e of last) {
        const mapId = Number(e.mapId) || 0;
        const ev = e.kind === 'scene' ? sceneUnlock.eventOfKey(e.key) : '';
        for (const p of g.shown) {
            if (g.scenes.lead.has(p.id)) continue;
            if (mapId && p.maps.includes(mapId)) add(p.id, 1);
            if (ev && (p.apps.some(([pl]) => pl === ev) || (g.scenes.of.get(p.id) || []).some((r) => r.ev === ev && sureRow(r)))) add(p.id, 3);
        }
    }
    if (!score.size) return { people: [] };
    const v = await view(id, person, lang, { queue: false });
    const people = v.people.filter((p) => p.met && score.has(p.id)).sort((a, b) => score.get(b.id) - score.get(a.id)).slice(0, RECENT_MAX)
        .map((p) => ({ id: p.id, name: p.name, src: p.src, gender: p.gender || '', face: p.face || null, ...(p.pic ? { pic: p.pic } : {}) }));
    return { people };
}

// Тестам: дождаться фонового прохода; забыть разобранное
const running = (id) => jobs.get(id)?.promise || Promise.resolve();
const forget = (id) => {
    counted.delete(id);
    memo.delete(id); require('./speakers.js').forget(id); portraits.forget(id); peopleGender.forget(id); dropPlan(id);
    for (const m of [readyMemo, saidMemo]) for (const k of [...m.keys()]) if (k.startsWith(`${id}\n`)) m.delete(k);
    if (readerHeld?.key.startsWith(`${id}\n`)) { clearTimeout(readerHeld.timer); readerHeld = null; }
};
// Игру обновили, поставили патч или вернули прежнюю версию (gallery.onForget, server.js): патч, что меняет только карты, System.json
// не трогает — отметка прохода прежняя, поэтому проход и картинки людей забываем и в памяти, и на диске. Описания людей (game_people) остаются:
// у каждого свой отпечаток, заново спросится только изменившийся
// Перевод мест и условий — так же: отметки и набор прочь (peopleTl.forget), переведённые строки остаются и годятся дальше
const dropGame = (id) => { forget(id); return Promise.all([fsp.rm(cacheFile(id), { force: true }), portraits.drop(id), peopleGender.drop(id), peopleTl.forget(id)]); };

module.exports = { picsMore, noteCount, countOf, backfillCounts, walkFailed, jobs, llmOf, translate, planOf, rowOf, saveData, factsOf, nameOk, goodText, cutWords, walkOf, heroInput, shownOf, scenesOf, leadOf, weightOf, membersOf, mainOf, dropPlan, common, view, scenesView, speakersAt, readyOf, readyPeek, nextOf, unlockShown, recentOf, setMain, estimate, start, namesStart, namesEstimate, namesFor, shownNames, castShown, lineKey, edit, face, pic, portraitsOf, warmUp, stopWarm, running, forget, dropGame, messagesIn, personPrompt, placesPrompt, pairsPrompt, answerOf, deps, RATE, placeNamer, rawsOf, cleanPlace, textLangOf, statVarsOf: (id, w, index) => statVarsFor(id, w, index), spoilerOf, uevOf, DEBUG_MAP };
