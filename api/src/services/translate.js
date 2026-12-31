// Машинный перевод игр RPG Maker MV/MZ — «как MTool», но на сервере: на любом устройстве и без правки игры.
// Текст берём из data/*.json (utils/gametext.js — что переводить и что защищено), переводим через службы
// со своими ключами из «Настроек», храним в базе (таблица translations: оригинал → перевод, общий для всех
// игр — одинаковые строки переводятся один раз), а подставляем на лету, когда сервер игр отдаёт файл
// (overlay). Выключили перевод — игра снова оригинальная: на диске она не менялась.
//
// Службы — по порядку качества; у каждой месячный бесплатный лимит (знаки оригинала). Лимит кончился —
// дальше следующая, до начала месяца эта не спрашивается:
//   deepl     — DeepL API Free (ключ с «:fx»): лимит свой у ключа (500 тыс. или 1 млн) — его отдаёт /v2/usage; Pro — без лимита
//   microsoft — Microsoft Translator F0: 2 млн
//   google    — Google Cloud Translation: 500 тыс. (кредит $10 в месяц)
//   libre     — LibreTranslate на своём сервере: без лимита, японский слабее
//   llm       — нейросеть (services/llm.js, DeepSeek): платная, по счёту; понимает сцену целиком. Для русского — первая (её
//               перевод лучше DeepL), для английского и немецкого — сразу после DeepL. Без ключа очередь как была
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');
const path = require('path');
const { secret } = require('../utils/secrets.js');
const spend = require('./spend.js');
const { lostText, commandLists, eachShown, codeStrings, commandTexts, softJoin, guardSets, guardFrom, protect, codeSet, restore, CODE, isText, pluginTexts, overlayPlugins, displayText, pluginParamTypes, pluginLiterals, pluginDisplayTexts, pluginTemplates, numberTemplate, numbersBack,
    messageOf, messagesOf, splitsOf, storedSplit, joinsOf, joinParts, unitSource, unitBack, unitPieces, unitFit, unitShown, shownAt, nameBoxOf, dbGender, givenOf, notesOf, messageText, sounds, plainOf, widestLines, bareName, pluginList,
    noteKindsOf, noteKeys, varRefs, latinVars } = require('../utils/gametext.js');
const { termOf, enTermOf, menuEntryOf, norm, TERMS } = require('../utils/glossary.js');
const { tableFiles, rocStrings, overlayRoc, csvTable, csvShown, csvSource, overlayCsv } = require('../utils/langtables.js');
const { parseFile, eventsOf, knsOwner, KNS_FILES } = require('../utils/externText.js');
const { candidatesOf, isMenuTerm, lineTerm, defaultPacks, honorificForms, compose, makeMatcher, findTerms, personal, isStopWord, obliqueWord } = require('../utils/terms.js');
const { TermLibrary } = require('./termlib.js');
const { decodeEntities } = require('../utils/html.js');
const { checkGame, checkTerms, layoutOf } = require('../utils/tlcheck.js');
const { WordStore, sameName, inside } = require('./termstore.js');
const llm = require('./llm.js');
const { shortMax, shortOk, labelLike } = require('../utils/shortforms.js');
const parseCache = require('../utils/parseCache.js');
// Чистка ответа после restore: обращения после имени по стилю игры, оформление (\C[0] на границе слова, 【】, *…*). Модуль целиком:
// colourShifted (цвет уехал на другое слово) читается при вызове — его может не быть
const polishing = require('../utils/polish.js');
const { polish } = polishing;

const LANGS = ['en', 'ru', 'de'];
const ENGINES = ['deepl', 'llm', 'microsoft', 'google', 'libre'];
// Очередь служб по языку перевода: русский нейросеть переводит лучше DeepL (23,98 против 23,09 из 25 на нашем наборе оценки), английский —
// вровень, немецкий не мерили. Язык не задан — общий порядок ENGINES
const ORDER = { ru: ['llm', 'deepl', 'microsoft', 'google', 'libre'] };
// Сколько строк и знаков за один запрос: у служб свои пределы (DeepL — 50 строк, Google — 128). Нейросеть — одна пачка
// translateLLM (llm.BATCH): ответ на запрос — одна сцена, а сбой пачки не тратит токены соседних
const BATCH = { deepl: { lines: 50, chars: 30000 }, microsoft: { lines: 100, chars: 45000 }, google: { lines: 100, chars: 25000 }, libre: { lines: 40, chars: 20000 },
    llm: { lines: llm.BATCH.pieces, chars: llm.BATCH.chars } };
// Волна слов игры у нейросети — в два шага (nameWave): имена — с «размышлением», по возможности одной пачкой (llm.WORDS); остальные
// слова — без него, пачками строк (BATCH.llm) и до LLM_WORDS_PARALLEL запросов сразу: без размышления такая пачка — пара секунд
const LLM_WORDS = { lines: llm.WORDS.batch.pieces, chars: llm.WORDS.batch.chars };
const LLM_WORDS_PARALLEL = 4;
// Сколько запросов нейросети уходят сразу (как в замерах): свой сервер с моделью (Ollama) больше и не потянет
const LLM_PARALLEL = 2;
// Остаток на счёте нейросети (llmBalance) — не чаще раза в столько: перевод спрашивает перед каждой пачкой, пока отметка стоит
const BALANCE_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 60 * 1000;
// Сколько запросов DeepL уходят сразу (translateGame): запросы мелкие; ответ «занята» (429, 5xx) делит число пополам до конца прогона
const PARALLEL = 4;
// Сколько кусков очереди собирать в запросы за раз (planRequests): одинаковые подсказки — в один запрос, а порядок перевода
// остаётся почти порядком очереди
const PLAN_WINDOW = 500;
// Сколько ключей каждого вида повторов хранит итог прогона (tl_run_<игра>, retry): ключ — реплика целиком, до 600 знаков
const RETRY_MAX = 2000;
// Бесплатный лимит служб в месяц (знаки) — для вопроса «перевести?»: сколько останется. LibreTranslate — без лимита.
// У DeepL лимит свой у каждого ключа (Free бывает и на 500 тыс., и на 1 млн) — его отдаёт /v2/usage (estimate, deeplLimit)
const FREE = { deepl: 0, microsoft: 2000000, google: 500000, libre: 0 };
// Виды проверки слов игры (utils/tlcheck.js, checkTerms): о них говорим только по машинному переводу
const TERM_KINDS = new Set(['spelling', 'term', 'lost', 'long', 'latin']);
// В ответе проверки — не больше стольких мест (всего — в counts)
const CHECK_LIMIT = 200;

const month = (now = Date.now()) => new Date(now).toISOString().slice(0, 7);
// Текст для служб — с экранированными &, < и >: они читают его как XML/HTML, а метки кодов — теги
// (плоская `<x i="N"/>` и парная `<c i="N">…</c>`)
const escape = (s) => s.replace(/&/g, '&amp;').replace(/<(?!x i="\d+"\/>|c i="\d+">|\/c>)/g, '&lt;').replace(/(?<!<x i="\d+"\/|<c i="\d+"|<\/c)>/g, '&gt;');

class QuotaError extends Error {}
// Служба отказала: code идёт в game_translation.error вместо текста, а слова к нему — в локалях страницы (TranslateBar.jsx)
const refused = (engine, status, detail = '') => Object.assign(new Error(`${engine} ответил ${status}${detail}`), { code: `engine:${engine}:${status}`, status });

// Сбой связи или службы проходит сам: пачка — ещё раз через 5, 30 и 120 с, потом перевод встаёт и сам продолжает через
// 10 минут (resumeAt в окне игры). Встал из-за лимита — раз в сутки проверка, не вернулась ли служба (revive)
const RETRY_MS = [5000, 30000, 120000];
const RESUME_MS = 10 * 60 * 1000;
const REVIVE_MS = 24 * 60 * 60 * 1000;
const jobs = require('./jobs.js');
// Ответ /v2/usage не позже стольких после отказа DeepL — ещё остаток в момент отказа (deeplBack). «Не ответил» держится в памяти
// 5 минут (quota.deeplCached), первый ответ после него приходит не раньше — окно с запасом
const SEEN_FRESH_MS = 15 * 60 * 1000;
// DeepL отказал («лимит»), а его счётчик называет остаток полным: пробуем не чаще раза в час (deeplBack)
const FULL_RETRY_MS = 60 * 60 * 1000;
const TRANSIENT = new Set(['timeout', 'network', 'busy']);

// «Только то, во что играю»: переводим не всю игру, а базу и то, куда игрок дошёл. Карта целиком — только
// если её текст не больше MAP_CAP: у хабов почти весь текст игры (Hollow Spire Map001 — 364 тыс. из 468 тыс.), такая
// карта сначала даёт только то, что видно при входе, а реплики идут по событию. Соседи по переходам — заранее, не больше
// PREFETCH знаков на вход (у Amina старт и три соседа — треть игры). 2 000, а не 6 000: на Copper Field три четверти потраченного
// после базы ушло на соседей, куда игрок так и не вошёл, а карта без перевода ждёт при входе около секунды.
// Ожидание — не дольше HOLD: игра стоит на чёрном экране
const PLAY = {
    mapCap: 6000, prefetch: 2000,
    hold: { map: 3000, part: 3000, boot: 10000 },
    idleMs: 10 * 60 * 1000,                  // сделанный прогон ждёт новых карт столько (без нового разбора и глоссария)
    burst: { maps: 5, ms: 2000 },            // больше карт за столько — плагин подгружает карты заранее, игрок туда не входит
    // Больше разных частей за столько — не игра (реплики идут одна за другой), а перебор CE0, CE1, … со страницы игры (part)
    partBurst: { parts: 10, ms: 10000 },
    // Ранние запросы частей (part, soon): общие события, что зовёт начатое событие, события рядом с игроком на большой карте. Свой
    // предел, и не больше prefetch знаков на вход на карту (soonLeft): игрок туда может и не дойти
    soonBurst: { parts: 20, ms: 10000 },
    // Первые реплики части, что ждёт игрок (rush): отдельным запросом, мимо волны прогона, не больше стольких ключей и знаков
    rush: { keys: 8, chars: 600 },
    seenMax: { maps: 1000, parts: 5000 },
    fileMemo: 32 * 1024 * 1024,              // файлы данных для ответа частью (dataFile) — не больше стольких знаков исходника
    // Разобранные файлы реплик плагинов (externDoc) — не больше стольких байт исходника: разбор sheet.csv Pinemoor (6 МБ) — около 60 МБ памяти
    docMemo: 8 * 1024 * 1024,
    // Строк файлов реплик, что игра читает при запуске, в ответе части (externPart) — не больше: событие — это десятки строк
    extRows: 300, extBytes: 256 * 1024,
};
// Файлы, что игра читает один раз при запуске: им ждать базу (переведённое позже до них уже не дойдёт)
const BOOT_FILES = new Set(['System', 'Actors', 'Classes', 'Skills', 'Items', 'Weapons', 'Armors', 'Enemies', 'States', 'Animations', 'Tilesets', 'MapInfos', 'Troops']);
// Файлы базы, чьи названия игра рисует в узких местах меню: им — короткие формы (shortPass)
const SHORT_FILES = new Set(['System', 'Actors', 'Classes', 'Skills', 'Items', 'Weapons', 'Armors', 'Enemies', 'States']);
// Названий на одну игру за раз — не больше (у обычной игры их десятки, у большой — сотни)
const SHORT_MAX = 2000;
// Словарь игры дописывается записями прогона (catchUp): не больше стольких строк за раз — иначе сборка целиком, в фоне. Журнал записей
// (wrote) — последние WROTE_KEEP: словарь, что отстал сильнее, тоже собирается целиком
const PATCH_MAX = 500;
const WROTE_KEEP = 1000;
// Название из short_forms уже спрошено: ответ годен по нынешнему правилу (shortOk) или пустой — негоден, второй раз не платим.
// Непустой, но негодный — записан до правила слов («Метан.»): спросим ещё раз, один раз — новый ответ ляжет поверх, кривой снова
// станет пустым. max записи 0 (вставлена без него) — берём max этой игры: без предела прошла бы форма длиннее места
const shortDone = (r, max) => !r.short || !!shortOk(r.full, r.short, r.max || max);
// Часть игры для подгрузки по ходу: событие карты (все страницы) или общее событие
const PART_NAME = /^(?:(Map\d+)\.E(\d+)|CE(\d+))$/;
// Часть — файл реплик плагина («ext:data/quiz4.csv», externOf): его игра читает при реплике
const EXT_PART = /^ext:[^\n]{1,300}$/;
// Почему не ответила служба — кодом для окна игры (TranslateBar.jsx пишет его словами), '' — не сбой связи. Таймаут
// (AbortSignal.timeout) — DOMException с code 23: раньше так и сохранялось, и окно писало «Перевод остановился: 23»
function failureOf(e) {
    const text = `${e?.cause?.code || ''} ${e?.message || ''}`;
    if (e?.name === 'TimeoutError' || e?.code === 23 || /ETIMEDOUT|UND_ERR_.*TIMEOUT/.test(text)) return 'timeout';
    if (e?.status === 429 || e?.status >= 500 || /ответил (429|5\d\d)\b/.test(text)) return 'busy';
    if ((e instanceof TypeError && /fetch failed/i.test(text)) || /ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|socket hang up|other side closed/.test(text)) return 'network';
    return '';
}

// Режим «перевести заново» по частям: все строки, реплики целиком, выбранные строки, переведённое этими службами
const redoParts = (redo) => ({
    all: redo === 'all',
    whole: redo === 'whole' || redo?.whole === true,
    lines: Array.isArray(redo) ? redo : Array.isArray(redo?.lines) ? redo.lines : [],
    engines: typeof redo?.engine === 'string' && redo.engine ? [redo.engine] : Array.isArray(redo?.engines) ? redo.engines : [],
});
const unitLines = (u) => [...new Set(u.lines.filter(isText))];

// Пары окон (gametext, joinsOf; text.joins) в очереди: пара встаёт одним куском на место своего первого окна, если все её окна ждут
// службы. skip(ключ) — окно или пара, что одним куском не идут: слово игры (его перевод нужен раньше — глоссарий, имена), пара или
// реплика, что уже не вышла. Одно правило у translateGame и estimate: цена в вопросе — та же, что у прогона
function pairUp(todo, joins, skip) {
    if (!joins?.size) return todo;
    const pos = new Map(todo.map((s, k) => [s, k]));
    const out = todo.slice();
    const gone = new Set();
    for (const [pair, j] of joins) {
        if (skip(pair) || !j.keys.every((k) => pos.has(k) && !skip(k))) continue;
        out[pos.get(j.keys[0])] = pair;
        j.keys.slice(1).forEach((k) => gone.add(k));
    }
    return gone.size ? out.filter((s) => !gone.has(s)) : out;
}

// Подсказка к куску очереди (notesOf). Пара окон — подсказка первого окна без «Message:»: в куске и так вся фраза
const noteOf = (text, s) => {
    const j = text.joins?.get(s);
    return j ? { ...text.notes?.lines.get(j.keys[0]), message: '' } : text.notes?.lines.get(s);
};

const parseJson = (s) => { try { return JSON.parse(s || '{}') || {}; } catch (e) { return {}; } };

const deeplHost = (key) => (key.endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com');

// Глоссарии DeepL: на время перевода одной игры. Создать и удалить — бесплатно, знаки не тратятся. Имя — «mimikin-<установка>»:
// на ключе Free глоссарий один на всех, а одним ключом могут пользоваться несколько установок — чужой живой трогать нельзя
const GLOSSARY_PREFIX = 'mimikin';
const glossaries = {
    // Отказ — ошибка с кодом ответа (status) и словами DeepL (detail): 456 у глоссария — не лимит месяца, а «уже есть глоссарий»
    async create(key, source, target, entries, name = GLOSSARY_PREFIX) {
        const res = await fetch(`${deeplHost(key)}/v2/glossaries`, {
            method: 'POST',
            headers: { Authorization: `DeepL-Auth-Key ${key}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, source_lang: source, target_lang: target, entries: entries.map(([a, b]) => `${a}\t${b}`).join('\n'), entries_format: 'tsv' }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!res.ok) {
            const detail = String((await res.json().catch(() => null))?.message || '').slice(0, 120);
            throw Object.assign(new Error(`DeepL: глоссарий не создан (${res.status}${detail ? `: ${detail}` : ''})`), { status: res.status, detail });
        }
        return (await res.json()).glossary_id;
    },
    // Все глоссарии ключа: [{ id, name, at }] — какие из них убрать, решает сервис (cleanGlossaries)
    async list(key) {
        const res = await fetch(`${deeplHost(key)}/v2/glossaries`, { headers: { Authorization: `DeepL-Auth-Key ${key}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!res.ok) return [];
        return ((await res.json()).glossaries || []).map((g) => ({ id: g.glossary_id, name: String(g.name || ''), at: Date.parse(g.creation_time || '') || 0 }));
    },
    async remove(key, id) {
        await fetch(`${deeplHost(key)}/v2/glossaries/${encodeURIComponent(id)}`, {
            method: 'DELETE', headers: { Authorization: `DeepL-Auth-Key ${key}` }, signal: AbortSignal.timeout(TIMEOUT_MS),
        });
    },
};

// Слова игры идут службам первыми и по видам: DeepL получает бесплатную подсказку (context, знаки за неё не
// считаются), что за слова в пачке — «Heal» у навыка и «Heel» у чего-то другого различаются именно по ней.
// Порядок видов — от того, что чаще всего встречается во фразах, к общим словам
const WORD_KINDS = ['name', 'speaker', 'place', 'enemy', 'class', 'skill', 'state', 'item', 'series', 'word'];
const WORD_CONTEXT = {
    name: 'Names of characters', speaker: 'Names of speaking characters', place: 'Names of places and maps',
    enemy: 'Names of enemies and monsters', class: 'Names of character classes', skill: 'Names of skills and spells',
    state: 'Names of status effects', item: 'Names of items, weapons and armor', series: 'Name prefixes of item series',
    word: 'Game terms and stats',
};
// Подсказка к пачке слов — с языком оригинала: китайской игре «Japanese» подсказывал не то (CLOCKWORK VALLEY). Язык не узнали
// (sourceOf — null) — как раньше, японская: так было всегда
const ORIGIN = { ja: 'Japanese', zh: 'Chinese' };
const wordContext = (kind, source) => `${WORD_CONTEXT[kind]} in a ${ORIGIN[source] || ORIGIN.ja} fantasy RPG`;
// В глоссарий DeepL — не больше стольких пар (предел службы; свои слова игры важнее обращений в хвосте)
const GLOSSARY_MAX = 1000;
const KANA = /[\p{sc=Hiragana}\p{sc=Katakana}]/u;
const HAN = /\p{sc=Han}/u;
const CJK_LINE = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u;
// Буква не латиницей: остаток чужого письма в английском выпуске (needsService). Акценты (é, ñ, ß) — латиница, не остаток
const FOREIGN_LETTER = /(?!\p{sc=Latin})\p{L}/u;
// Сокращение характеристики латиницей («HP», «SP», «EXP»): в английской игре его не переводят (applyTerms)
const ABBR = /^[A-Z]{2,3}$/;

// Язык оригинала разобранной игры: readGameText считает его сам (null — английская), у прежних и самодельных разборов — по строкам
const sourceIn = (text) => (text && 'source' in text ? text.source : sourceOf(text?.strings || []));

// Ключ поиска или имя кнопки-картинки — слитные части через «_» или «|» без пробелов («Btn_Skipon|300|200», «edict_req_breadprices»,
// «_common_database_text_3»): игра ищет по ним картинку или запись, перевод («Бтн_Пропуск|300|200») ломал кнопку (Hollowmere, Elena,
// Pinemoor — 1 977 ключей). Службе не шлём — строка остаётся как есть. Перевод, записанный раньше (служба, «Править»),
// подстановка показывает по-прежнему: записанное раньше не прячем (то же правило, что у реплик после смены правил)
const LOOKUP_KEY = /^_?[\p{L}\d.-]+(?:[_|][\p{L}\d.-]*)+$/u;

// Нужна ли строке служба. В японской (китайской) игре строка без японских букв и без латинского слова от
// трёх букв — число, значок, «♪», «OK» — не текст: перевода не требует, знаки не тратим. Строка из одних звуков
// («あはは», «はぁ…») — тоже: её переводит своя таблица (assemble), одинаково и бесплатно. Имя игры (names, namedOf) из
// тех же слогов («ルル», «ププ») — не звук: оно идёт в службу и в слова игры. Игра не японская — всё, кроме одного случая:
// английский выпуск, переводимый на English (lang 'en'), — переводить нечего, кроме остатков, то есть строк с буквой не
// латиницей (иероглиф, кана, хангыль, кириллица…); остальное уже по-английски, платить за него незачем. На ru и de английские
// строки как раз и переводят
function needsService(s, source, names, lang) {
    if (LOOKUP_KEY.test(String(s).replace(CODE, '').trim()) && !/\s/.test(String(s).trim())) return false;
    const leftover = !source && lang === 'en';
    if (!source && !leftover) return true;
    if (sounds().isSoundLine(s, names)) return false;
    const plain = String(s).replace(CODE, ' ');
    if (leftover) return FOREIGN_LETTER.test(plain);
    return CJK_LINE.test(plain) || /[A-Za-z]{3,}/.test(plain);
}

// «На экране»: потолки — в запросе игры, в списке на игру, длина строки
const SCREEN_BATCH = 40;
const SCREEN_SEEN_MAX = 300;
const SCREEN_LINE_MAX = 120;

// Копия разбора с добавленными строками экрана (lines): они в display, all и lineTotal; кэши, что считаются от разбора, — заново
function screenText(text, lines) {
    const have = new Set([...text.all, ...text.strings, ...text.display, ...(text.covered || [])]);
    const add = [...new Set(lines)].filter((l) => !have.has(l) && !text.units?.has(l));
    if (!add.length) return text;
    return {
        ...text, display: [...text.display, ...add], all: [...text.all, ...add], lineTotal: text.lineTotal + add.length,
        displaySet: undefined, textMapsBy: undefined, partNeedsBy: undefined, reverse: undefined, reversePending: undefined, screenCopy: undefined,
    };
}

// Английский ли оригинал игры без японского и китайского: у игры на французском, немецком, испанском латиница тоже, и «перевод на
// English» не должен пропускать её строки как «уже английские». Английским считаем, когда в большинстве длинных латинских строк есть
// частые английские слова; мало строк или сомнение — не английский (службе уходит всё, как раньше). Результат — на разбор
const EN_WORDS = /\b(?:the|and|you|your|are|is|to|of|that|this|with|for|have|was|not|what|will|can|his|her|they)\b/i;
function englishIn(text) {
    if (text.english === undefined) {
        const lines = (text.all || []).filter((s) => typeof s === 'string' && s.length >= 12 && !CJK_LINE.test(s) && /\p{sc=Latin}/u.test(s) && /\s/.test(s)).slice(0, 3000);
        text.english = lines.length >= 5 && lines.filter((s) => EN_WORDS.test(s)).length / lines.length >= 0.4;
    }
    return text.english;
}
// Язык «остатков» для needsService: 'en' — только английский релиз с целью English, иначе пусто
const leftLang = (text, lang) => (lang === 'en' && !sourceIn(text) && englishIn(text) ? 'en' : '');

// Имена игры для правила «это звук»: слова из базы (герои, враги, предметы, умения, состояния), говорящие, места, серии —
// всё, кроме катаканы и ядер из реплик (вид word). Одно множество на разбор игры: sounds.js держит по нему свой разбор
const NAMED = new WeakMap();
function namedOf(text) {
    if (!text) return null;
    let set = NAMED.get(text);
    if (!set) {
        set = new Set([...(text.names || []), ...(text.terms || []).filter((c) => c?.src && c.kind !== 'word').map((c) => c.src)]);
        NAMED.set(text, set);
    }
    return set;
}

// Язык оригинала игры для глоссария: японский — если хотя бы у 5% строк есть кана, китайский — иероглифы
// без каны. Иначе (английская игра) — без глоссария. lines — реплики (401, 405) без повторов: если хотя бы половина реплик с буквами —
// одна латиница, игра английская, сколько бы каны ни было в остальном. Английский выпуск японской игры держит японское в окнах
// имени, именах файлов и меню: по всем строкам иные английские игры считались японскими или китайскими, и по ходу игры
// rpg-fixes ждал перевода только у строк с японскими знаками — английские реплики оставались английскими (Orla's Errand — 58 %)
function sourceOf(strings, lines = null) {
    if (lines) {
        let latin = 0;
        let cjk = 0;
        for (const l of lines) {
            const plain = plainOf(l);
            if (CJK_LINE.test(plain)) cjk++;
            else if (/\p{sc=Latin}/u.test(plain)) latin++;
        }
        if (latin + cjk >= 20 && latin >= cjk) return null;
    }
    const n = Math.max(1, strings.length);
    if (strings.filter((s) => KANA.test(s)).length / n >= 0.05) return 'ja';
    if (strings.filter((s) => HAN.test(s)).length / n >= 0.05) return 'zh';
    return null;
}

// ---- Запрос к службе -------------------------------------------------------------------------------------------
// Что уйдёт службе, собирает planRequests — без сети и базы, поэтому её зовут и замеры на наборе оценки. Правила — по
// замерам: подсказка DeepL (context) бесплатна и одна на запрос — куски собираются в запросы
// по одинаковой подсказке; «ты/вы» (formality) — только ru и de, у каждой реплики своё; в глоссарии — только имена; окно
// имени \N<…> службе не уходит; строки из одних звуков — своей таблицей (utils/sounds.js)

const GENRE = 'Fantasy RPG';
const GENDER_WORD = { f: 'female', m: 'male' };
const PERSON_KINDS = new Set(['name', 'speaker']);
// Строка характеристики или счёта: «\C[3]攻撃力\C[0]─45», «【月の町度】3», «集めた数：\V[215]匹» — подсказка «что это за строка»
const isStat = (s) => {
    const p = plainOf(s).trim();
    return !s.includes('\n') && [...p].length <= 20 && !/[。！？!?]/.test(p) && (/[0-9０-９]/.test(p) || /\\V\[\d+\]/i.test(s));
};

// Пол человека: из слов игры (его ставит владелец) или по базе игры (слова в имени, описание героя), по обращениям к нему других
// (game.gender, notesOf) — не по его речи. Пол в словах ставят на слово, которое видно в «Словах игры»: у героя это бывает и полное
// имя («セイベル・フォン・オルダン»), и подпись говорящего («セイベル») — годится любое из них
// Имя героя по первой части (givenOf): одна таблица на разбор игры — подсказка нужна каждому куску
const FULL_NAMES = new WeakMap();
function fullNames(actors, n) {
    if (!(actors instanceof Map)) return [];
    let byGiven = FULL_NAMES.get(actors);
    if (!byGiven) {
        byGiven = new Map();
        for (const a of actors.keys()) { const g = givenOf(a); if (g) byGiven.set(g, [...(byGiven.get(g) || []), a]); }
        FULL_NAMES.set(actors, byGiven);
    }
    return byGiven.get(n) || [];
}
function genderOf(name, words, game) {
    const n = String(name || '');
    const forms = [n, givenOf(n), ...fullNames(game?.actors, n)].filter(Boolean);
    for (const f of forms) {
        const g = words?.get(f)?.gender;
        if (g === 'f' || g === 'm') return g;
    }
    return dbGender(n, game?.actors, game?.gender);
}

// Подсказка DeepL к куску. Реплика — «Speaker: Amina (female). Mentioned: Torum (female). Player: male. Fantasy RPG dialogue.»
// (имена — как в переводе, из слов игры); реплика по строкам — ещё и её текст; вариант ответа — текст вопроса; описание,
// интерфейс, характеристика — вид строки. Слова игры — вид слов (WORD_CONTEXT). Не знаем, что за строка, — без подсказки
// Слова меню игры из System: типы навыков, команды, характеристики, типы снаряжения, стихии — строками, без пустых и повторов
function menuWords(system) {
    const t = system?.terms || {};
    const out = new Set();
    for (const list of [system?.skillTypes, t.commands, t.basic, t.params, system?.weaponTypes, system?.armorTypes, system?.equipTypes, system?.elements]) {
        for (const s of Array.isArray(list) ? list : []) if (typeof s === 'string' && s.trim() && s.length <= 40) out.add(s);
    }
    return [...out];
}

function contextOf(u, words = new Map(), game = null, people = null, source = 'ja', vocab = '') {
    if (WORD_CONTEXT[u.kind]) return wordContext(u.kind, source);
    const note = u.note || {};
    if (note.kind === 'picture') return `Short label drawn on a game picture (button, battle command or status caption), not a sentence. ${GENRE}.${vocab ? ` The game's menu words and their translations: ${vocab}` : ''}`;
    if (note.kind === 'description') return `Item or skill description in a ${GENRE}.`;
    if (note.kind === 'ui') return `Game interface message in a ${GENRE}.`;
    if (!u.lines && isStat(u.src)) return `Status or count line in a ${GENRE}.`;
    if (note.kind === 'choice') return `Answer options for the player in a ${GENRE}.${note.question ? ` Question: ${note.question}` : ''}`;
    if (note.kind === 'narration') return `Narration. ${GENRE}.`;
    // Надпись над событием карты (namePop) — не рассказ, а подпись в пару слов: имя, роль или место («宿屋», «１階へ»)
    if (note.pop) return `Name label shown above a character or a door on the map in a ${GENRE}.`;
    if (note.kind !== 'dialogue' && note.kind !== 'label') return '';
    const who = (name) => {
        const g = genderOf(name, words, game);
        return `${words.get(name)?.text || name}${g ? ` (${GENDER_WORD[g]})` : ''}`;
    };
    const parts = [];
    if (note.speaker) parts.push(`Speaker: ${who(note.speaker)}.`);
    else if (!note.face) parts.push('Narration.');
    // О ком речь — только те, чей пол известен: без пола подсказка ничего не даёт (написание имени держит глоссарий), а подсказка
    // одна на запрос — реплики одного говорящего с разными именами шли бы по одной (запросов в 6–14 раз больше)
    const seen = [...new Set(findTerms(plainOf(u.src), people).map((x) => x.item))].filter((n) => n !== note.speaker && genderOf(n, words, game)).slice(0, 3);
    if (seen.length) parts.push(`Mentioned: ${seen.map(who).join(', ')}.`);
    const player = game?.player && genderOf(game.player, words, game);
    if (player) parts.push(`Player: ${GENDER_WORD[player]}.`);
    parts.push(note.speaker || note.face ? `${GENRE} dialogue.` : `${GENRE}.`);
    if (note.message) parts.push(`Message: ${note.message}`);
    return parts.join(' ');
}

// «Ты/вы», только ru и de. Вежливый оригинал (です, ます, ください, 様…) или служащий, продавец — параметр не шлём: DeepL
// держит их на «вы» сам. Простая речь (だ, ぜ, お前, 俺, без です/ます) — prefer_less. Один режим на всю игру ломал то одних,
// то других: служащая «тебя могут поджидать», грубое お前 — «Что вы здесь делаете?»
const POLITE = /です|ます|ございます|ください|下さい|致し|いたします|様/;
const CASUAL = /(?:だ|ぜ|だろ|だろう|じゃねえ|じゃねぇ)(?=[。！？!?…、ーっよなねぞわ」』）)\s♪♥]|$)|お前|おまえ|てめえ|俺|オレ/;
const STAFF = /店員|受付|店主|商人|売り子|係員|案内|宿屋|ショップ|ギルド|女将|メイド|執事/;
function formalityOf(text, speaker, lang) {
    if (lang !== 'ru' && lang !== 'de') return '';
    const p = plainOf(text);
    if (POLITE.test(p) || STAFF.test(speaker || '')) return '';
    return CASUAL.test(p) ? 'prefer_less' : '';
}

// Глоссарий — только имена: с ним «Амина», а не «Адина», и одно написание на игру. Все слова игры в нём делали хуже
// (4,35 против 4,55): «провести Сражение» посреди фразы, японский в 9 кусках, «Дес» за デース. Перевод имени проверен: до трёх
// слов, последнее — с большой буквы («Сэйбл фон Ордан», «Глашатай Райан»; «Тёмный заклинатель» — роль), без знаков фразы, не
// глагол («Играть»), не множественное («Карты»), не междометие («Ой»), не одно служебное слово («Это», «Член») и не одно слово в
// косвенном падеже («Восточного», «Северных» — обрывок роли из подписи)
const NOT_NAME = { ru: /(?:ть|ться|ы)$/u };
const INTERJECTION = /^(?:ой|ай|ах|ох|эй|ух|ха+|хм+|ну|ага|угу|oh|ah+|hey|hm+|huh|wow|ugh|oops|ach|äh|hä)$/iu;
function nameLike(src, text, lang) {
    const t = String(text).trim();
    if (!t || CJK_LINE.test(t) || /[!?！？…。.,，、;:"«»“”]/.test(t) || /[デマ]ー?ス$/u.test(src)) return false;
    const parts = t.split(/\s+/);
    if (parts.length > 3 || !/^\p{Lu}/u.test(parts[parts.length - 1]) || INTERJECTION.test(t)) return false;
    if (parts.length === 1 && (isStopWord(t, lang) || obliqueWord(t, lang))) return false;
    return !NOT_NAME[lang]?.test(parts[parts.length - 1].toLowerCase()) && !(lang === 'en' && /^to$/i.test(parts[0]));
}

// Пары глоссария: имена и говорящие из слов игры, что прошли проверку, и их сочетания с обращением по стилю игры
// (honorificForms: «虹の村ちゃん» → «Амина» или «Amina-chan»). Одной буквы, кодов и табуляций в нём нет. Говорящий без имени
// катаканой (村長, おじさん, 東門警備兵) — роль, не имя (personal): с ним DeepL пишет «для Старосты» посреди фразы. В китайской
// игре (source 'zh') катаканы нет и у имён (李明): имена там — game.people (notesOf, zhPeople), обращения — китайские
// (honorificForms), пол для «罗丝妲大人» — из слов игры, а нет его там — по обращениям в тексте (game.gender)
function glossaryEntries(words, lang, { style, source, game } = {}) {
    const people = game?.people;
    const ownGender = source === 'zh' ? game?.gender : null;
    const entries = new Map();
    const add = (a, b) => {
        const x = String(a || '').trim();
        const y = String(b || '').trim();
        if ([...x].length < 2 || !y || x === y || /[\t\r\n\\<>]/.test(x + y) || entries.has(x) || !nameLike(x, y, lang)) return false;
        entries.set(x, y);
        return true;
    };
    const names = [...(words || [])].filter(([src, w]) => w?.text && PERSON_KINDS.has(w.kind) && personOf(src, w.kind, source, people)).filter(([src, w]) => add(src, w.text));
    for (const [src, w] of names) {
        const gender = w.gender || ownGender?.get(bareName(src)) || '';
        for (const f of honorificForms(src, w.text.trim(), { lang, style: style || undefined, gender, source })) add(f.ja, f.text);
    }
    return [...entries].slice(0, GLOSSARY_MAX);
}

// Имя ли человека (personal, utils/terms.js), с поправкой на китайскую игру: там имя — иероглифы, как и роль, и имена — people
// (герои и те, к кому обращаются «大人/小姐/先生», gametext, zhPeople). Не знаем их (people нет) — все говорящие, как раньше
const personOf = (src, kind, source, people) => (source === 'zh' ? PERSON_KINDS.has(kind) && (!people || people.has(bareName(src))) : personal(src, kind));

// Первый шаг волны слов у нейросети — имена: слова вида name и speaker (подписи с ролью тоже: «セイベル人形»,
// «タレナ領兵» — у семьи одно написание) и катакана другого вида, что сидит внутри них (タレナ в タレナ領兵, オルダン в オルダン家の執事).
// Пачки по 15 слов решали написание каждая сама: セイベル «Сейбл» в одной и «Сейбел» в другой, タレナ «Тарена» и «Талена»
// (Copper Field). cands — [{ src, kind }] → Map(src → true у такой катаканы: для sameName она — имя, вид name)
const KATA_WORD = /^[\p{sc=Katakana}ー]{2,}$/u;
function nameWave(cands) {
    const names = cands.filter((c) => c?.src && PERSON_KINDS.has(c.kind)).map((c) => c.src.normalize('NFKC'));
    const out = new Map();
    for (const c of cands) if (c?.src && PERSON_KINDS.has(c.kind)) out.set(c.src, false);
    for (const c of cands) {
        const key = c?.src?.normalize('NFKC');
        if (!key || out.has(c.src) || !KATA_WORD.test(key)) continue;
        if (names.some((n) => n !== key && inside(n, key))) out.set(c.src, true);
    }
    return out;
}

// Нейросеть: слово, что пишет решённое имя иначе (セイベル — «Сейбл», а ответ — «Комната Сейбел»), правится тем же правилом, что
// и «Слова игры» (sameName, termstore.js): близкое написание имени внутри слова — на решённое. words — слова игры на сейчас
// (wordsNow: решённые до прогона и в нём), got — ответы пачки [{ src, text, kind }], wave — nameWave. → Map(src → текст после правки)
function sameNames(got, words, wave, lang) {
    const entries = new Map();
    const kindOf = (src, kind) => (wave.get(src) ? 'name' : kind);
    for (const [src, w] of words) if (w?.text && (wave.has(src) || PERSON_KINDS.has(w.kind))) entries.set(src, { src, text: w.text, kind: kindOf(src, w.kind), from: 'game' });
    for (const g of got) entries.set(g.src, { src: g.src, text: g.text, kind: kindOf(g.src, g.kind), from: 'machine' });
    sameName(entries, lang);
    return new Map(got.map((g) => [g.src, entries.get(g.src).text]));
}

// Строка из одних звуков внутри тела — метка кода: службе её не видно, на её месте после ответа — своя (sounds.soundOf)
const SOUND_MARK = (k) => `\\MKSND[${k}]`;
const SOUND_CODE = /^\\MKSND\[(\d+)\]$/;
// Что DeepL ставит в начало после окна имени: «: », «, », «— »
const LEAD_PUNCT = /^[\s:：,、，—]+/;

// окно имени в начале строки → { head — оно же, но с именем из слов игры (nameOf), rest — текст после него без «: », «, » }.
// Перевода имени нет — null: окно уходит как раньше, парной меткой
function nameHead(s, nameOf) {
    const b = nameBoxOf(s);
    const name = b && String(nameOf(b.name) || '').trim();
    return name && !/[<>\\%\n]/.test(name) ? { head: `${b.lead}${b.open}${name}${b.close}`, rest: b.rest.replace(LEAD_PUNCT, '') } : null;
}

// Строка, которую служба не переводит: окно имени без текста после него («\n<アリス>») и строка из одних звуков. Перевод — свой
// (имя из слов игры, звук — таблицей sounds.soundOf), или null — строку переводит служба. names — имена игры (namedOf)
function localLine(s, lang, nameOf, names) {
    const b = nameHead(s, nameOf);
    const rest = b ? b.rest : s;
    if (b && !isText(rest)) return b.head + rest;
    const t = sounds().soundOf(rest, lang, names);
    return typeof t === 'string' ? (b?.head || '') + t : null;
}

// Строка — окно имени без текста после него («\n<アリス>»): её перевод — имя из слов игры, и поверх перевода службы тоже
const nameOnly = (s) => { const b = nameBoxOf(s); return !!b && !isText(b.rest); };

// Кусок для службы: { text, codes, pairs, nt, head } (head — окно имени, вернётся перед ответом) или { local } — ответ без
// службы (localLine)
function prepare(u, lang, words, names) {
    const h = sounds();
    const nameOf = (n) => words.get(n)?.text;
    const box = (s) => nameHead(s, nameOf);
    if (u.lines) {
        const lines = u.lines.slice();
        const b = box(lines[0]);
        if (b) lines[0] = b.rest;
        const said = [];
        const marked = lines.map((l) => {
            const t = isText(l) ? h.soundOf(l, lang, names) : null;
            if (typeof t !== 'string') return l;
            said.push(t);
            return SOUND_MARK(said.length - 1);
        });
        const p = protect(h.preclean(unitSource(marked, u.soft)), { pairs: !u.flat });
        p.codes = p.codes.map((c) => { const m = SOUND_CODE.exec(c); return m ? said[Number(m[1])] : c; });
        return { ...p, nt: null, head: b?.head || '' };
    }
    const word = !!WORD_CONTEXT[u.kind];
    const local = word ? null : localLine(u.src, lang, nameOf, names);
    if (local !== null) return { local };
    const b = word ? null : box(u.src);
    // Слово игры — имя или термин: не вздох и не счёт, его не чистим («ミミミ» — имя, а не повтор). Реплика с переводами строки
    // внутри одной команды — мягкие места пробелом (gametext, softJoin)
    const flow = u.note?.kind === 'dialogue' || u.note?.kind === 'narration' ? softJoin : (x) => x;
    const s = word ? u.src : h.preclean(flow(b ? b.rest : u.src));
    const nt = u.tagged ? null : numberTemplate(s);
    return { ...protect(nt ? nt.text : s, { pairs: !u.flat }), nt, head: b?.head || '' };
}

// Список запросов к службе. units — куски по порядку: { src, kind? (вид слова игры), lines?, soft? (тело реплики), note?
// (notesOf: кто говорит, что за строка), flat?, tagged? (второй заход: плоские метки, %1 метками), noGlossary? }. words —
// слова игры: Map(оригинал → { text, kind, gender }). opts: engine, glossary (есть ли глоссарий), contextOff (DeepL отказал
// на подсказку), game (notesOf: player, actors), style (обращения), limit (размер пачки), named (имена игры, namedOf), source
// (язык оригинала, sourceOf: для имён в подсказке и глоссарии).
// Ответ: { requests: [{ items, texts, context, formality, glossary, chars }], local: [{ src, text }], glossary: пары }.
// items — подготовленные куски (их ответ читает readAnswer), texts — ровно то, что уйдёт службе, chars — знаки без меток
// (столько DeepL и возьмёт). Подсказка, «ты/вы» и глоссарий — только у DeepL; у других служб все куски — одна очередь.
// Нейросеть (engine 'llm') — тоже одна очередь, но подсказка та же, что у DeepL, — у каждого куска своя (hint), и имена игры
// (glossary — пары glossaryEntries) уходят в translateLLM
function planRequests(units, lang, words = new Map(), opts = {}) {
    const { engine = 'deepl', glossary = false, contextOff = false, game = null, style, named = null, source = 'ja', vocab = '' } = opts;
    const limit = opts.limit || BATCH[engine] || BATCH.deepl;
    const deepl = engine === 'deepl';
    const byLlm = engine === 'llm';
    // «Mentioned:» в подсказке — только имена: роль (村長) там дала бы ту же большую букву посреди фразы, что и в глоссарии
    const names = [...words].filter(([src, w]) => w?.text && PERSON_KINDS.has(w.kind) && personOf(src, w.kind, source, game?.people) && [...src].length >= 2).map(([src]) => src);
    const people = names.length ? makeMatcher(names) : null;
    const groups = new Map();
    const local = [];
    for (const u of units) {
        const p = prepare(u, lang, words, named);
        if (p.local !== undefined) { local.push({ src: u.src, text: p.local }); continue; }
        const word = !!WORD_CONTEXT[u.kind];
        const context = deepl && !contextOff ? contextOf(u, words, game, people, source, vocab) : '';
        const hint = byLlm ? contextOf(u, words, game, people, source, vocab) : '';
        const spoken = ['dialogue', 'choice', 'narration'].includes(u.note?.kind);
        const formality = deepl && !contextOff && !word && spoken ? formalityOf(u.note.message || u.src, u.note.speaker, lang) : '';
        // Строка без японского (английская вставка) — без глоссария: с ним DeepL требует язык оригинала. Коды не в счёт: английская
        // реплика с японским именем в окне («\n<両替屋>This is the money changer.», Fallow Hearth) уходила с source_lang JA
        const gloss = deepl && !!glossary && !word && !u.noGlossary && CJK_LINE.test(plainOf(u.src));
        const key = `${context}\u0001${formality}\u0001${gloss ? 1 : 0}`;
        if (!groups.has(key)) groups.set(key, { context, formality, glossary: gloss, items: [] });
        groups.get(key).items.push({ src: u.src, ...p, ...(hint ? { hint } : {}) });
    }
    const requests = [];
    for (const g of groups.values()) {
        for (let i = 0; i < g.items.length;) {
            const items = [];
            let chars = 0;
            while (i < g.items.length && items.length < limit.lines && chars + g.items[i].src.length <= limit.chars) {
                chars += g.items[i].src.length;
                items.push(g.items[i++]);
            }
            if (!items.length) items.push(g.items[i++]);       // один кусок длиннее предела — отдельно
            requests.push({
                items, texts: items.map((x) => escape(x.text)), context: g.context, formality: g.formality, glossary: g.glossary,
                chars: items.reduce((n, x) => n + x.text.replace(/<\/?[xc]\b[^>]*>/g, '').length, 0),
            });
        }
    }
    return { requests, local, glossary: deepl || byLlm ? glossaryEntries(words, lang, { style, source, game }) : [] };
}

// Ответ службы на кусок (из planRequests) → строка игры или null (коды или числа потерялись, реплика не делится на строки):
// метки — снова коды, числа — снова %1, окно имени — как было, с именем из слов, тело реплики — ровно по строкам оригинала
function readAnswer(p, raw, u = null) {
    let out = restore(decodeEntities(String(raw ?? '')).replace(/&lt;/g, '<').replace(/&gt;/g, '>'), p.codes, p.pairs);
    if (out !== null && p.nt) out = numbersBack(out, p.nt);
    if (out !== null && p.head) out = p.head + out.replace(LEAD_PUNCT, '');
    if (out !== null && u?.lines) out = unitBack(out, u.lines, u.soft);
    return out;
}

// Имена файлов игры без расширения (img/, audio/, movies/ — две папки вглубь): строка, равная имени файла,
// — ссылка на картинку или звук, перевод её сломал бы
// Имя — и само по себе («クリック音７»), и с подпапками от папки вида, как его пишут игра и плагины
// («amina/other/クリック音７» в audio/se/amina/other). Глубина — до шести папок
async function fileNames(root) {
    const out = [];
    const walk = async (dir, depth, rel) => {
        for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
            if (e.isDirectory()) {
                if (depth < 6) await walk(path.join(dir, e.name), depth + 1, depth >= 1 ? [...rel, e.name] : rel);
                continue;
            }
            const stem = e.name.replace(/\.[^.]+$/, '').replace(/\.[^.]+$/, '');
            out.push(stem);
            if (rel.length) out.push([...rel, stem].join('/'));
        }
    };
    for (const sub of ['img', 'audio', 'movies']) await walk(path.join(root, sub), 0, []);
    return out;
}

// Разметки картинок с нарисованными подписями (api/src/data/image-labels/*.json): какой файл (по пути и хэшу
// содержимого — обновлённая картинка автора разметку уже не получит), где на нём какие подписи и каким стилем.
// Подписи переводятся словарём игры, а перерисовывает их сама игра при загрузке картинки (rpg-fixes) — файл
// на диске не меняется. Зашифрованные картинки (.png_, .rpgmvp) — другие байты: к ним разметка не применяется
const LABELS_DIR = path.join(__dirname, '..', 'data', 'image-labels');
let labelSets = null;
function imageLabelSets() {
    if (labelSets) return labelSets;
    labelSets = [];
    for (const f of (() => { try { return fs.readdirSync(LABELS_DIR); } catch (e) { return []; } })()) {
        if (!f.endsWith('.json')) continue;
        try {
            const set = JSON.parse(fs.readFileSync(path.join(LABELS_DIR, f), 'utf8'));
            if (set.file && set.sha1 && Array.isArray(set.labels)) labelSets.push(set);
        } catch (e) { console.warn(`[Перевод] разметка картинки ${f} не читается:`, e.message); }
    }
    return labelSets;
}

// Версия кода разбора игры (utils/parseCache.js, codeKey) — для разбора на диске: этот файл, модули разбора текста с теми, что они
// зовут, встроенные наборы слов (data/terms) и разметки картинок, версия Node. Новая сборка с другим разбором — разбор заново.
// Считается раз за запуск. Помощник разбора из нового модуля — в PARSE_UTILS: тест «кэш разбора — всё, что читает разбор» проверяет
const PARSE_UTILS = ['gametext', 'externText', 'langtables', 'terms'].map((f) => path.join(__dirname, '..', 'utils', `${f}.js`));
const parseFiles = () => [__filename, ...parseCache.requireChain(PARSE_UTILS)];
let parseCodeKey = null;
const parseCode = () => (parseCodeKey ??= parseCache.codeKey(parseFiles(), [path.join(__dirname, '..', 'data', 'terms'), LABELS_DIR], path.join(__dirname, '..')));
// Разбор быстрее этого на диск не кладём: прочитать его обратно — не быстрее
const PARSE_MIN_MS = 300;
// Набор строк — отпечатком: ответ базы приходит в своём порядке
const setHash = (set) => crypto.createHash('sha1').update([...set].sort().join('\u0000')).digest('hex');

// Разметки, подходящие к этой игре: файл на месте, тот же размер (хэш считаем только тогда) и тот же хэш.
// sets — разметки (по умолчанию из api/src/data/image-labels; тесты подставляют свои)
async function imageLabelsOf(root, sets = imageLabelSets()) {
    const out = [];
    for (const set of sets) {
        const file = path.join(root, ...String(set.file).split('/'));
        if (!path.resolve(file).startsWith(path.resolve(root) + path.sep)) continue;
        const st = await fsp.stat(file).catch(() => null);
        if (!st?.isFile() || (set.size && st.size !== set.size)) continue;
        const buf = await fsp.readFile(file).catch(() => null);
        if (!buf || crypto.createHash('sha1').update(buf).digest('hex') !== set.sha1) continue;
        out.push({ path: set.file.replace(/\.[^./]+$/, ''), style: set.style || {}, labels: set.labels });
    }
    return out;
}

// ---- Порядок перевода -------------------------------------------------------------------------
// Таблица языков или файл реплик плагина больше этого — не наш (у WILLOW GLEN — 2,5 МБ на язык, sheet.csv Pinemoor — 6 МБ)
const TABLE_MAX = 16 * 1024 * 1024;
// Переводим в порядке игры: System и база (меню, герои, предметы видны с первой минуты) и подписи плагинов, общие события,
// отряды, карты — от стартовой по переходам (201), остальные карты по номеру, прочие файлы (данные плагинов) — в конце.
// Папка на диске отдаёт файлы в случайном порядке (хэш ext4): у Copper Field первой шла Map057, а старт — Map094, и при конце
// лимита начало игры оставалось японским
const BASE_FILES = ['System', 'Actors', 'Classes', 'Skills', 'Items', 'Weapons', 'Armors', 'Enemies', 'States', 'Animations', 'Tilesets', 'MapInfos'];
const mapName = (n) => `Map${String(n).padStart(3, '0')}`;

// Куда ведёт список команд части игры: переходы на карты (201 с номером, не из переменной) и вызовы общих событий (117)
function linksOf(name, data) {
    const maps = new Set();
    const commons = new Set();
    for (const list of commandLists(name, data)) {
        for (const cmd of list) {
            const p = cmd?.parameters;
            if (cmd?.code === 201 && p?.[0] === 0 && Number.isInteger(p[1]) && p[1] > 0) maps.add(mapName(p[1]));
            if (cmd?.code === 117 && Number.isInteger(p?.[0]) && p[0] > 0) commons.add(p[0]);
        }
    }
    return { maps: [...maps], commons: [...commons] };
}

// Файлы игры по порядку перевода. links — Map(карта → linksOf): обход в ширину от System.startMapId
function fileOrder(parsed, links) {
    const names = new Set(parsed.map(([n]) => n));
    const start = parsed.find(([n]) => n === 'System')?.[1]?.startMapId;
    const story = [];
    const queue = Number.isInteger(start) ? [mapName(start)] : [];
    const seen = new Set();
    while (queue.length) {
        const name = queue.shift();
        if (seen.has(name) || !names.has(name)) continue;
        seen.add(name);
        story.push(name);
        queue.push(...(links.get(name)?.maps || []));
    }
    const rank = new Map([...BASE_FILES, 'CommonEvents', 'Troops', ...story].map((n, k) => [n, k]));
    const rankOf = (n) => rank.get(n) ?? (/^Map\d+$/.test(n) ? rank.size + Number(n.slice(3)) : Infinity);
    return parsed.slice().sort((a, b) => rankOf(a[0]) - rankOf(b[0]) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

// Файл игры по пути, как его пишет плагин: регистр букв — любой (игры собирают на Windows). Нет такого — null
async function realFile(root, rel) {
    let at = root;
    for (const part of rel.split('/').filter(Boolean)) {
        const names = await fsp.readdir(at).catch(() => []);
        const hit = names.includes(part) ? part : names.find((n) => n.toLowerCase() === part.toLowerCase());
        if (!hit) return null;
        at = path.join(at, hit);
    }
    return (await fsp.stat(at).then((st) => st.isFile() && st.size <= TABLE_MAX, () => false)) ? at : null;
}

// Таблицы языков плагинов (utils/langtables.js), что пишут базу по номеру поверх перевода: [{ rel, kind, code, strings }].
// rel — путь от папки игры в нижнем регистре (так его сверяет overlayTable). Язык оригинала решает текст (known — строка есть
// в данных игры): у ROC — файл, больше половины строк которого есть в data/*.json, у CSV — столбцы (utils/langtables.js, csvSource)
async function langTablesOf(root, plugins, sources, known, source) {
    const files = tableFiles(pluginList(plugins)?.list, sources);
    const out = [];
    const read = async (rel) => { const f = await realFile(root, rel); return f ? { f, raw: await fsp.readFile(f, 'utf8') } : null; };
    const relOf = (f) => path.relative(root, f).split(path.sep).join('/').toLowerCase();
    if (files.roc) {
        const list = parseJson((await read('languages/languages.list'))?.raw);
        let best = null;
        for (const l of Array.isArray(list) ? list : []) {
            const name = String(l?.filename || '');
            if (!name || /[\\/]|\.\./.test(name)) continue;
            const got = await read(`languages/${name}`);
            const all = got ? rocStrings(got.raw) : [];
            const share = all.length ? all.filter(known).length / all.length : 0;
            if (share >= 0.5 && (!best || share > best.share)) best = { rel: relOf(got.f), kind: 'roc', strings: [...new Set(all)], share };
        }
        if (best) out.push(best);
    }
    for (const rel of files.csv) {
        const got = await read(rel);
        const parts = got && csvTable(got.raw);
        const code = parts && csvSource(parts, known, source);
        if (code) out.push({ rel: relOf(got.f), kind: 'csv', code, strings: [...new Set([...csvShown(parts, code)].map((x) => x.text))] });
    }
    return out;
}

// Файлов сценария TS_ADVsystem на игру — не больше (у Tidecaller — 383)
const EXT_FILES = 2000;
// Списки команд игры с хозяином-частью: событие карты «Map012.E7» (все страницы), общее событие «CE45», отряды «Troops»
function* ownedLists(parsed) {
    for (const [name, data] of parsed) {
        if (/^Map\d+$/.test(name)) {
            for (const [k, ev] of (Array.isArray(data?.events) ? data.events : []).entries()) for (const p of ev?.pages || []) if (Array.isArray(p?.list)) yield [`${name}.E${k}`, p.list];
        } else if (name === 'CommonEvents' && Array.isArray(data)) {
            for (const [k, ce] of data.entries()) if (Array.isArray(ce?.list)) yield [`CE${k}`, ce.list];
        } else if (name === 'Troops') {
            for (const list of commandLists(name, data)) yield ['Troops', list];
        }
    }
}

// Файлы с текстом вне data/*.json, которые читают включённые плагины игры (utils/externText.js), — по плагину и его параметрам,
// без имени игры: Map(путь от папки игры в нижнем регистре → { abs, format, opts, use, owners }). use — когда игра читает файл:
// 'boot' — один раз при запуске (ExternMessage, KNS_CsvReader), 'call' — при каждой реплике (DialogFromCSVwithPic, сценарий
// TS_ADVsystem): такой по ходу игры ждёт своего перевода, как карта. owners(группа) — части игры, что её зовут (события с
// «\M[ключ]», с командой плагина диалога, с «AdvLoad файл»; у KNS — по ключу строки). source() — язык оригинала по данным
// (KNS берёт столбец этого языка из csv/language.csv)
async function externOf(root, plugins, parsed, source) {
    const out = new Map();
    const list = (pluginList(plugins)?.list || []).filter((p) => p && p.status === true && typeof p.name === 'string');
    const on = (re) => list.find((p) => re.test(p.name.split('/').pop()));
    const relOf = (f) => path.relative(root, f).split(path.sep).join('/').toLowerCase();
    const inside = (dir, f) => path.resolve(f).startsWith(path.resolve(dir) + path.sep);
    const num = (v, d) => (String(v ?? '').trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
    const em = on(/^ExternMessage(?![A-Za-z])/);
    const dlg = on(/^DialogFromCSVwithPic$/);
    const kns = on(/^KNS_CsvReader$/);
    const adv = on(/^TS_ADVsystem$/);
    if (!em && !dlg && !kns && !adv) return out;
    // Кто что зовёт — один проход по событиям: «\M[ключ]» в строках сообщения, команда плагина диалога (файл, номер записи), «AdvLoad»
    const emCalls = new Map();
    const dlgCalls = new Map();
    const advCalls = new Map();
    const add = (map, key, owner) => { if (!map.has(key)) map.set(key, new Set()); map.get(key).add(owner); };
    for (const [owner, cmds] of ownedLists(parsed)) {
        for (const cmd of cmds) {
            const p = cmd?.parameters;
            if (!Array.isArray(p)) continue;
            if (em && (cmd.code === 401 || cmd.code === 405) && typeof p[0] === 'string') for (const m of p[0].matchAll(/\\M\[([^\]\n]*)\]/g)) add(emCalls, m[1], owner);
            if (dlg && cmd.code === 357 && String(p[0]).split('/').pop() === dlg.name.split('/').pop() && typeof p[3]?.csvFile === 'string') {
                add(dlgCalls, `${p[3].csvFile.trim().toLowerCase()}\n${String(p[3].dialogId ?? '').trim()}`, owner);
            }
            // Сценарий — «AdvLoad файл» и «AutMessageLoad файл» (тот же файл, свой показ); «AdvLoad macro …» — макрос, не файл
            if (adv && cmd.code === 356 && typeof p[0] === 'string') { const m = /^\s*(?:AdvLoad|AutMessageLoad)\s+(\S+)/.exec(p[0]); if (m && m[1] !== 'macro') add(advCalls, m[1].toLowerCase(), owner); }
        }
    }
    const put = async (abs, format, opts, use, owners) => {
        const st = await fsp.stat(abs).catch(() => null);
        if (st?.isFile() && st.size <= TABLE_MAX) out.set(relOf(abs), { abs, format, opts, use, owners });
    };
    const data = path.join(root, 'data');
    // ExternMessage: файл — параметр «Csv File Path» внутри data/. Параметры — только у записи с именем ровно «ExternMessage»: копия
    // с другим именем читает умолчания (как services/galleryExtern.js). Строка, что зовёт другую «\M[…]», отдаёт хозяина и ей
    if (em) {
        const prm = em.name === 'ExternMessage' && em.parameters && typeof em.parameters === 'object' ? em.parameters : {};
        const f = await realFile(data, String(prm['Csv File Path'] ?? 'ExternMessage.csv').replace(/\\/g, '/'));
        if (f && inside(data, f)) {
            const opts = { encoding: String(prm['Csv File Encode'] ?? 'shift_jis'), column: num(prm['Default Reference Column Index'], 1), lineMax: Math.max(1, num(prm['Line Max'], 4)) };
            await put(f, 'ExternMessage', opts, 'boot', (doc, key) => {
                const owners = new Set(emCalls.get(key) || []);
                // Обратные ссылки: ключ, который зовёт эта строка, получает её хозяев (цепочка — не глубже восьми)
                (doc.callers ||= (() => {
                    const back = new Map();
                    for (const k of doc.keys.keys()) for (const m of String(doc.valueOf(k) ?? '').matchAll(/\\M\[([^\]\n]*)\]/g)) add(back, m[1], k);
                    return back;
                })());
                const seen = new Set([key]);
                let wave = [key];
                for (let depth = 0; depth < 8 && wave.length; depth++) {
                    const next = [];
                    for (const k of wave) for (const up of doc.callers.get(k) || []) if (!seen.has(up)) { seen.add(up); next.push(up); for (const o of emCalls.get(up) || []) owners.add(o); }
                    wave = next;
                }
                return [...owners];
            });
        }
    }
    // DialogFromCSVwithPic: файлы — csvFile его команд (data/<файл>, регистр — любой: «Op.csv» и «OP.csv» — один файл)
    if (dlg) {
        const files = new Map();
        for (const k of dlgCalls.keys()) files.set(k.split('\n')[0], true);
        for (const name of files.keys()) {
            if (/\.\.|^[\\/]/.test(name)) continue;
            const f = await realFile(data, name);
            if (!f || !inside(data, f) || out.has(relOf(f))) continue;
            const lower = path.relative(data, f).split(path.sep).join('/').toLowerCase();
            await put(f, 'DialogFromCSVwithPic', {}, 'call', (doc, id) => [...(dlgCalls.get(`${lower}\n${id}`) || [])]);
        }
    }
    // KNS_CsvReader: файлы — из его таблицы (utils/externText.js, KNS_FILES), столбец — язык оригинала в csv/language.csv
    if (kns) {
        const dir = path.join(root, 'csv');
        const langs = String(await fsp.readFile(path.join(dir, 'language.csv'), 'utf8').catch(() => '')).replace(/^﻿/, '').split(/\r?\n/).map((x) => x.split(',')[0].trim().toLowerCase()).filter(Boolean);
        const want = { ja: /^(?:jp|ja|jpn|japanese|日本語)$/, zh: /^(?:cn|zh|tw|chs|cht|sc|tc|中文|簡体字|简体字|繁体字)$/ }[source()] || /^(?:en|eng|english|英語)$/;
        const lang = Math.max(0, langs.findIndex((x) => want.test(x)));
        for (const file of Object.keys(KNS_FILES)) {
            const f = await realFile(dir, `${file}.csv`);
            if (f) await put(f, 'KNS', { file, lang }, 'boot', (doc, where) => { const o = knsOwner(where); return o ? [o] : []; });
        }
    }
    // TS_ADVsystem: сценарий — папка scenario рядом с index.html (так её читает rpg-fixes), ключ шифра — из TS_Decode. Только файлы,
    // что зовут события: в папке лежат и списки для других плагинов («cglist» — CG галереи TS_ReplayMode), их строки — не реплики
    if (adv) {
        const e = (await fsp.readdir(root, { withFileTypes: true }).catch(() => [])).find((x) => x.isDirectory() && x.name.toLowerCase() === 'scenario');
        const k = parseInt(on(/^TS_Decode$/)?.parameters?.Key, 10);
        const key = Number.isInteger(k) && k > 0 && k < 65536 ? k : 255;
        const dir = e ? path.join(root, e.name) : null;
        for (const x of dir ? (await fsp.readdir(dir, { withFileTypes: true })).slice(0, EXT_FILES) : []) {
            const m = /^(.+)\.(txt|sl)$/i.exec(x.name);
            if (x.isFile() && m && advCalls.has(m[1].toLowerCase())) await put(path.join(dir, x.name), 'TS_ADVsystem', { key }, 'call', () => [...advCalls.get(m[1].toLowerCase())]);
        }
    }
    return out;
}

// Плагины игры: Map(имя, как в js/plugins.js, — «トリアコンタン/MessageSpeedCustomize» → исходник). Подпапки — тоже
async function pluginSources(dir) {
    const out = new Map();
    const walk = async (d, rel, depth) => {
        for (const e of await fsp.readdir(d, { withFileTypes: true }).catch(() => [])) {
            if (e.isDirectory() && depth < 3) await walk(path.join(d, e.name), [...rel, e.name], depth + 1);
            else if (e.isFile() && e.name.endsWith('.js')) out.set([...rel, e.name.slice(0, -3)].join('/'), await fsp.readFile(path.join(d, e.name), 'utf8').catch(() => ''));
        }
    };
    await walk(dir, [], 0);
    return out;
}

// Запрос к службе: список строк → список переводов того же размера. Бросает QuotaError, когда лимит
// месяца кончился, обычную ошибку — когда служба не ответила или отказала
const engines = {
    // opts.glossary — глоссарий DeepL (имена); с ним DeepL требует язык оригинала. opts.context — подсказка, что за текст
    // (кто говорит, вид слов); знаками не оплачивается. opts.formality — «ты/вы» для ru и de, у каждой реплики своё
    // (planRequests). Метки — tag_handling v2 явно: v1 DeepL обещает убрать. Ответ — переводы; billed — сколько знаков DeepL
    // взял на самом деле (метки кодов и подсказка не оплачиваются: на списке ключ 104 знака, оплачено 22)
    async deepl(texts, lang, key, opts = {}) {
        const res = await fetch(`${deeplHost(key)}/v2/translate`, {
            method: 'POST',
            headers: { Authorization: `DeepL-Auth-Key ${key}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                text: texts, target_lang: { en: 'EN-US', ru: 'RU', de: 'DE' }[lang], tag_handling: 'xml', tag_handling_version: 'v2', ignore_tags: ['x'],
                show_billed_characters: true,
                ...(opts.glossary ? { glossary_id: opts.glossary, source_lang: opts.source.toUpperCase() } : {}),
                ...(opts.context ? { context: opts.context } : {}),
                ...(opts.formality ? { formality: opts.formality } : {}),
            }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (res.status === 456) throw new QuotaError('DeepL: лимит исчерпан');
        if (!res.ok) throw refused('DeepL', res.status);
        const list = (await res.json()).translations;
        const billed = list.every((x) => Number.isFinite(x.billed_characters)) ? list.reduce((n, x) => n + x.billed_characters, 0) : undefined;
        return Object.assign(list.map((x) => x.text), { billed });
    },
    async microsoft(texts, lang, value) {
        const [key, region] = value.split('|');
        const res = await fetch(`https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&to=${lang}&textType=html`, {
            method: 'POST',
            headers: { 'Ocp-Apim-Subscription-Key': key, ...(region ? { 'Ocp-Apim-Subscription-Region': region } : {}), 'Content-Type': 'application/json' },
            body: JSON.stringify(texts.map((Text) => ({ Text }))),
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        // Лимит бесплатного уровня — 403 с кодом 4030xx; другой 403 — что-то с ресурсом, а 429 — «слишком
        // часто»: это не лимит месяца, а повод повторить через паузу
        if (res.status === 403) {
            const body = await res.json().catch(() => ({}));
            if (String(body?.error?.code).startsWith('4030')) throw new QuotaError('Microsoft: лимит исчерпан');
        }
        if (!res.ok) throw refused('Microsoft', res.status);
        return (await res.json()).map((x) => x.translations[0].text);
    },
    async google(texts, lang, key) {
        const res = await fetch(`https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(key)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ q: texts, target: lang, format: 'html' }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        // Лимит — RESOURCE_EXHAUSTED или причина «…LimitExceeded»; другой 403 (API выключен, нет оплаты) — ошибка
        if (res.status === 403 || res.status === 429) {
            const body = await res.json().catch(() => ({}));
            const reason = body?.error?.errors?.[0]?.reason || '';
            if (body?.error?.status === 'RESOURCE_EXHAUSTED' || /LimitExceeded|quotaExceeded/i.test(reason)) throw new QuotaError('Google: лимит исчерпан');
            throw refused('Google', res.status, reason ? ` (${reason})` : '');
        }
        if (!res.ok) throw refused('Google', res.status);
        return (await res.json()).data.translations.map((x) => x.translatedText);
    },
    async libre(texts, lang, value) {
        const [url, apiKey] = value.split('|');
        const res = await fetch(`${url.replace(/\/+$/, '')}/translate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ q: texts, source: 'auto', target: lang, format: 'html', ...(apiKey ? { api_key: apiKey } : {}) }),
            signal: AbortSignal.timeout(TIMEOUT_MS * 5),
        });
        if (!res.ok) throw refused('LibreTranslate', res.status);
        const data = await res.json();
        return Array.isArray(data.translatedText) ? data.translatedText : [data.translatedText];
    },
    // Нейросеть (services/llm.js). value — строка из «Настроек» (llmConfig). opts.items — куски planRequests с подсказкой (hint): так
    // переводит игра; без них — просто строки. opts.names — имена игры, style — обращения, thinking — с
    // «размышлением» (волна слов: пачки и потолок ответа — llm.WORDS; потолок — только DeepSeek: другая служба на max_tokens выше
    // своего отвечает 400), source — язык оригинала; остальное (паузы, таймаут) — как есть
    // в translateLLM. Ответ — как у DeepL: переводы с метками по порядку; кусок, что не вышел (отказ, японский, сломанные метки), —
    // undefined: readAnswer сочтёт его не вышедшим. usage — токены, cost — $ по цене этого часа (null — цены службы не знаем). Денег на
    // счёте нет (402) — QuotaError, дальше следующая служба; ключ не принят — отказ кодом, как у DeepL. Токены запросов, что успели до
    // ошибки, — в e.usage и e.cost: они оплачены; куски, что успели перевестись, — в e.done (по порядку texts, не вышедший — undefined)
    async llm(texts, lang, value, opts = {}) {
        const c = llm.llmConfig(value);
        const name = llm.titleOf(c) || (c ? new URL(c.base).host : 'Нейросеть');
        if (!c) throw refused(name, 400);
        const { items, names, style, thinking = false, source, shorten = false, ...rest } = opts;
        const list = (items || texts.map((t) => ({ text: decodeEntities(t) }))).map((x, k) => ({ ...x, id: k }));
        const at = Date.now();
        let r;
        try {
            const words = thinking ? { batch: llm.WORDS.batch, ...(llm.isDeepSeek(c.base) ? { maxTokens: llm.WORDS.maxTokens } : {}) } : {};
            // Короткие формы названий (shortPass): items — { text, max }, ответ — короткая форма или undefined
            if (shorten) r = await llm.shortenLLM(list, { ...rest, to: lang, ...c });
            else r = await llm.translateLLM(list, { ...rest, ...words, from: source || 'ja', to: lang, ...c, names, style: style || undefined, thinking: !!thinking });
        } catch (e) {
            const usage = e.partial?.usage || null;
            const paid = { usage, cost: llm.costOf(usage, c, at), done: e.partial ? list.map((x) => e.partial.out.get(x.id)) : null };
            if (e.quota) throw Object.assign(new QuotaError(`${name}: на счёте нет денег`), paid);
            if (e.status === 401 || e.status === 403) throw Object.assign(refused(name, e.status), paid);
            throw Object.assign(e, paid);
        }
        return Object.assign(list.map((x) => r.out.get(x.id)), { usage: r.usage, cost: llm.costOf(r.usage, c, at), failed: r.failed });
    },
};

class TranslateService {
    constructor() {
        this.dbService = null;
        this.gamesDir = '';
        this.engines = engines;
        this.queue = [];             // игры, ждущие перевода: { id, lang }
        this.current = null;         // { id, lang, done, total, failed, engine, stop }
        this.cache = new Map();      // игра → { at, strings, guard } — разобранный текст
        this.pending = new Map();    // игра → разбор, который идёт сейчас
        this.dictPending = new Map();
        this.dictLater = new Map();  // `${игра}\n${язык}` → таймер отложенной сборки (rebuildLater)
        this.writeLock = Promise.resolve();
        this.version = 0;            // растёт с записью мимо прогона (импорт, правки, слова игры): словари собираются заново
        this.dicts = new Map();      // `${игра}\n${язык}` → { version, seq, map, … } (buildDict)
        this.wroteSeq = 0;           // записи прогона (wrote): словари дописывают их сами (catchUp)
        this.wroteLog = [];
        this.dictStamp = 0;          // у каждого состояния словаря — свой номер (stamp): по нему память, что из словаря выведена
        this.patchMax = PATCH_MAX;   // сколько строк за раз словарь дописывает (тесты ставят свой)
        this.onChange = () => {};
        this.retryMs = RETRY_MS;         // паузы перед повтором пачки при сбое связи (тесты ставят 0)
        this.parallel = PARALLEL;        // сколько запросов DeepL уходят сразу (тесты про порядок запросов ставят 1)
        this.llmTuning = {};             // нейросети в translateLLM и счёту: паузы, таймаут, fetch (тесты ставят свои)
        this.llmLast = null;             // последний ответ счёта нейросети (llmBalance): { at, ok, available, total, currency }
        this.resumeMs = RESUME_MS;       // через сколько перевод, вставший из-за сбоя связи, продолжит сам
        this.resumeTimers = new Map();   // игра → таймер «продолжить самому»
        this.reviveTimer = null;
        this.mixedCache = new Map();     // `${игра}\n${язык}` → { version, at, list } — какие службы, кроме DeepL, переводили игру
        this.glossaries = glossaries;
        this.terms = new TermLibrary();  // термины из переведённых игр библиотеки (services/termlib.js)
        this.words = new WordStore(this);  // слова игры: правки, закреплённое, применение (services/termstore.js)
        this.termPacks = null;           // наборы слов вместо встроенных (тесты), как labelSets
        this.FREE = FREE;
        this.quota = null;               // services/quota.js — настоящий остаток DeepL для вопроса «перевести?»
        this.pictures = null;            // services/pictures.js — подписи, найденные на картинках игры
        // «Только то, во что играю»: пределы (тесты ставят свои), кто ждёт перевода части, куда игрок дошёл, что игра попросила,
        // пока её прогон ждал в очереди, недавние карты (подгрузка плагином) и срок ожидания базы при запуске
        this.playOpts = { ...PLAY, hold: { ...PLAY.hold }, burst: { ...PLAY.burst }, partBurst: { ...PLAY.partBurst }, seenMax: { ...PLAY.seenMax }, soonBurst: { ...PLAY.soonBurst }, rush: { ...PLAY.rush } };
        this.waiters = [];
        this.seenMemo = new Map();
        this.screenMemo = new Map();
        this.pendingWants = new Map();
        this.recentMaps = new Map();
        this.recentParts = new Map();
        this.recentSoon = new Map();     // игра → ранние запросы частей за soonBurst.ms
        this.soonLeft = new Map();       // игра → сколько знаков ещё можно ранним запросам с последнего входа на карту
        this.rushWants = new Map();      // игра → первые реплики частей, что ждёт игрок, пока её прогон ещё не начался (rush)
        this.bootUntil = new Map();
        this.fileMemo = new Map();       // `${игра}\n${файл}` → { at, data, size } — файл для ответа частью (part)
        this.mapsMemo = new Map();
        this.externMemo = new Map();     // `${игра}\n${файл}` → { dict, text, size, out } — файл реплик плагина с переводом (externFile)
        this.externDocs = new Map();     // `${игра}\n${файл}` → { text, size, doc } — разобранный файл реплик плагина (externDoc)
        // Разбор игры на диске (utils/parseCache.js, loadGameText): папка ('' — только в памяти, как в тестах), с какой длительности
        // разбора класть, сколько места всего, версия кода (null — по файлам кода; тесты ставят свою — «новая сборка»), идущие записи
        this.parseDir = '';
        this.parseMinMs = PARSE_MIN_MS;
        this.parseMax = parseCache.MAX_BYTES;
        this.parseCode = null;
        this.parseSaving = new Map();
    }

    setDependencies({ dbService, gamesDir, onChange, parseDir }) {
        Object.assign(this, { dbService, gamesDir });
        this.terms.setDir(gamesDir);
        if (onChange) this.onChange = onChange;
        if (parseDir !== undefined) this.parseDir = parseDir;
    }

    db() { return this.dbService.get(); }

    // Много строк в словарь — одной транзакцией на пачку: по одной десятки тысяч строк игры писались бы
    // минуты. Сбой посередине — записанное до него остаётся (COMMIT), а не откатывается вместе с чужими
    // записями, которые сервер успел сделать в это время
    // Записи — по очереди (writeLock): импорт во время перевода начал бы вторую транзакцию поверх первой
    writeMany(sql, rows) {
        const run = this.writeLock.then(async () => {
            let changes = 0;
            for (let i = 0; i < rows.length; i += 1000) {
                await this.db().exec('BEGIN');
                try {
                    for (const r of rows.slice(i, i + 1000)) changes += (await this.db().run(sql, r))?.changes || 0;
                } finally {
                    await this.db().exec('COMMIT');
                }
            }
            return changes;
        });
        this.writeLock = run.catch(() => {});
        return run;
    }

    // После перезапуска сервера: перевод, который шёл, продолжаем; в базе он остался бы «идёт» навсегда
    async recover() {
        const rows = await this.db().all("SELECT id, lang FROM game_translation WHERE state IN ('running', 'queued') AND lang != ''");
        await this.db().run("UPDATE game_translation SET state = 'paused' WHERE state IN ('running', 'queued')");
        // Глоссарии DeepL, оставшиеся от перевода, который оборвался, — убрать: на ключе Free он один на всех (cleanGlossaries)
        if (secret('deepl')) this.cleanGlossaries().catch(() => {});
        for (const { id, lang } of rows) this.enqueue(id, lang);
        // Вставшие из-за лимита или сбоя связи — тоже: таймеры «продолжить самому» после перезапуска пропали. И раз в сутки — снова:
        // окно обещает «продолжит, когда лимит обновится», а DeepL обновляется в свой день месяца
        await this.revive();
        if (!this.reviveTimer) {
            const tick = jobs.wrap('tlr', () => this.revive(), { every: REVIVE_MS, first: 0, sum: (n) => (n ? { resumed: n } : null) });
            this.reviveTimer = setInterval(() => tick().catch((e) => console.warn('[Перевод] проверка лимитов:', e.message)), REVIVE_MS);
            this.reviveTimer.unref?.();
        }
    }

    // Игры, вставшие с ошибкой 'quota', — снова в очередь, если какая-то служба снова может (pickEngine: отметку DeepL снимает его
    // /v2/usage); вставшие из-за сбоя связи (timeout, network, busy) — тоже. С тем же заданием («заново целыми репликами», «то,
    // что сделал Microsoft»), если прогон шёл с ним. Сколько поставили
    async revive() {
        const rows = await this.db().all("SELECT id, lang, error FROM game_translation WHERE state = 'error' AND lang != '' AND error IN ('quota', 'timeout', 'network', 'busy')").catch(() => []);
        if (!rows.length) return 0;
        // Служба — своя у каждого языка (ORDER): у русского первой может вернуться нейросеть, у английского — DeepL
        const picked = new Map();
        const engineFor = async (lang) => { if (!picked.has(lang)) picked.set(lang, await this.pickEngine(lang)); return picked.get(lang); };
        let n = 0;
        for (const r of rows) {
            const engine = r.error === 'quota' ? await engineFor(r.lang) : null;
            if (r.error === 'quota' && !engine) continue;
            if (this.current?.id === r.id || this.queue.some((q) => q.id === r.id)) continue;
            const redo = (await this.runOf(r.id)).redo || null;
            // «То, что сделал Microsoft» ждёт службу лучше него: вернулся только он сам — ждём дальше
            if (r.error === 'quota' && redoParts(redo).engines.some((e) => !this.better(engine, e, r.lang))) continue;
            this.enqueue(r.id, r.lang, redo);
            n++;
        }
        return n;
    }

    // Служба a лучше b по порядку очереди этого языка (служба без ключа — хуже любой)
    better(a, b, lang = '') {
        const list = this.availableEngines(lang);
        const rank = (e) => (list.includes(e) ? list.indexOf(e) : Infinity);
        return rank(a) < rank(b);
    }

    // Перевод встал из-за сбоя связи — сам продолжит в at (тот же прогон, если за это время его не выключили, не сменили язык и не
    // запустили сами). Таймер процесс не держит
    resumeLater(id, lang, at, redo = null) {
        clearTimeout(this.resumeTimers.get(id));
        const timer = setTimeout(async () => {
            this.resumeTimers.delete(id);
            const row = await this.db().get('SELECT lang, state, error FROM game_translation WHERE id = ?', [id]).catch(() => null);
            if (row?.lang === lang && row.state === 'error' && TRANSIENT.has(row.error)) this.enqueue(id, lang, redo);
        }, Math.max(0, at - Date.now()));
        timer.unref?.();
        this.resumeTimers.set(id, timer);
    }

    // Новый ключ службы — прежняя отметка «лимит исчерпан» к нему не относится. И строки, которые раньше
    // не вышли (перевод портил коды), — пусть новая служба попробует их ещё раз. Игры, вставшие из-за лимита, — снова в очередь
    async clearExhausted(engine) {
        // Остаток на счёте нейросети, запомненный на 5 минут (llmBalance), — прежнего ключа или службы: цена в вопросе и llmBack
        // смотрели бы на него
        if (engine === 'llm') this.llmLast = null;
        if (engine === 'deepl') this.deeplProbeFail = 0;
        await this.db().run('DELETE FROM settings WHERE key IN (?, ?)', [`tl_exhausted_${engine}`, `tl_exhausted_seen_${engine}`]);
        await this.db().run("DELETE FROM translations WHERE origin = 'failed'");
        await this.revive().catch(() => 0);
    }

    // Итог последнего прогона игры (settings tl_run_<игра>): { spent — знаки по службам, namesFixed — сколько строк выровняла
    // правка после пачек не от DeepL, resumeAt — когда продолжит сам, redo — задание, с которым продолжить, lang, open — прогон
    // не дошёл до конца (его продолжение копит spent и retried дальше), retried — сколько кусков ушло службе второй раз, retry —
    // { flat, noGloss, tagged } ключи, что ждали второго захода, и lines — реплики, что пошли по строкам (resumeOf) }
    async runOf(id) {
        return parseJson((await this.db().get('SELECT value FROM settings WHERE key = ?', [`tl_run_${id}`]).catch(() => null))?.value);
    }

    async saveRun(id, run) {
        await this.db().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [`tl_run_${id}`, JSON.stringify(run)]).catch(() => {});
    }

    // Продолжает ли этот запуск прерванный прогон (тот же язык, не дошёл до конца) и что тот оставил: { prev — итог прошлого прогона,
    // asked — задание по частям, carry — задание, с которым продолжать после остановки, resumed, back — повторы: Set flat, noGloss,
    // tagged, lines }. «Заново целыми репликами» и «то, что сделал Microsoft» после остановки можно продолжить тем же заданием
    // (revive, resumeLater): уже сделанное в них снова не попадёт. «Заново» всего или выбранного — нет: перевелось бы второй раз.
    // again («перевести заново») правится на месте. Первый заход за повторы уже оплачен и не вышел: продолжение шлёт их сразу
    // второй формой (плоскими метками, без глоссария, с метками чисел) — иначе платило бы за тот же провальный заход ещё раз
    // (Copper Field: 1 844 знака за 3 реплики). Реплика, что пошла по строкам, целиком больше не идёт и с «целыми
    // репликами»: её отметка failed стоит, workOf разберёт её на строки. Реплика «по строкам», что ждала повтора, — в очереди и
    // тогда, когда прогон продолжили без задания (после паузы задание не хранится), если её ключ ещё без перевода
    async resumeOf(id, lang, redo, text, again) {
        const prev = await this.runOf(id);
        const asked = redoParts(redo);
        const carry = !asked.all && !asked.lines.length && (asked.whole || asked.engines.length) ? redo : null;
        const resumed = prev.open === true && prev.lang === lang && (!redo || !!carry);
        const raw = resumed && prev.retry && typeof prev.retry === 'object' ? prev.retry : {};
        const listOf = (x) => new Set(Array.isArray(x) ? x.filter((s) => typeof s === 'string' && s) : []);
        const back = { flat: listOf(raw.flat), noGloss: listOf(raw.noGloss), tagged: listOf(raw.tagged), lines: listOf(raw.lines) };
        for (const k of back.lines) again.delete(k);
        const keys = new Set(text.all);
        const pending = [...new Set([...back.flat, ...back.noGloss, ...back.tagged])].filter((k) => keys.has(k) && !back.lines.has(k));
        if (pending.length) {
            const stored = await this.storedOf(pending, lang);
            for (const k of pending) if (!stored.has(k)) again.add(k);
        }
        return { prev, asked, carry, resumed, back };
    }

    // Папка data/ игры: в корне или в www/. Нет — переводить нечего (не MV/MZ)
    async dataDir(id) {
        for (const dir of [path.join(this.gamesDir, id, 'www', 'data'), path.join(this.gamesDir, id, 'data')]) {
            if (await fsp.stat(path.join(dir, 'System.json')).then((s) => s.isFile(), () => false)) return dir;
        }
        return null;
    }

    // Текст игры: все видимые строки без защищённых и защита (guard) для подстановки. На 10 минут: игра
    // просит десятки файлов подряд, а разбор всех — секунды
    // Игра при старте просит десятки файлов разом — разбираем один раз на всех (pending). В памяти — не
    // больше нескольких игр
    // Десять минут — от последнего обращения (не дольше часа от разбора): при переводе по ходу игры каждый вход на карту ждёт
    // перевода, и новый разбор большой игры посреди игры съел бы это ожидание
    async gameText(id, now = Date.now()) {
        return this.withScreen(id, await this.parsedText(id, now));
    }

    // Разбор старше часа, но игра в работе (обращались меньше 10 минут назад) — отдаём его, а новый читаем в фоне, один на всех
    // (pending): готов — встаёт на место старого (keepText). Иначе раз в час запрос по ходу игры ждал перечтения (0,1–3,6 с).
    // Не прочёлся (нет папки, сбой) — старый живёт ещё час: перечтение не идёт на каждом запросе
    async parsedText(id, now = Date.now()) {
        const hit = this.cache.get(id);
        if (hit && now - (hit.used || hit.at) < 10 * 60 * 1000) {
            if (now - hit.at >= 60 * 60 * 1000 && !this.pending.has(id)) {
                const p = this.loadGameText(id, now).finally(() => this.pending.delete(id));
                this.pending.set(id, p);
                p.then(() => { if (this.cache.get(id) === hit) hit.at = now; }, (e) => {
                    if (this.cache.get(id) === hit) hit.at = now;
                    console.warn(`[Перевод] ${id}: разбор в фоне не вышел — ${e.message}`);
                });
            }
            hit.used = now;
            return hit;
        }
        if (!this.pending.has(id)) this.pending.set(id, this.loadGameText(id, now).finally(() => this.pending.delete(id)));
        return this.pending.get(id);
    }

    // Разбор на диске (utils/parseCache.js) — когда он от тех же файлов игры (отпечаток папки), того же кода разбора и тех же записей
    // базы, что спрашивал разбор (parseFresh). Иначе — разбор заново и на диск. Отпечаток считается, пока читается файл, и до разбора:
    // файл игры, что поменялся посреди разбора, уже не совпадёт со своим отпечатком — такой разбор с диска не возьмётся.
    // Наборы слов и разметки картинок не встроенные (тесты) — только в памяти: в версии кода их нет
    async loadGameText(id, now) {
        if (!this.parseDir || this.termPacks || this.labelSets) return this.readGameText(id, now);
        const dir = await this.dataDir(id);
        if (!dir) return null;
        const t0 = Date.now();
        const code = this.parseCode || parseCode();
        const tree = parseCache.treeKey(path.join(dir, '..'), path.relative(this.gamesDir, dir).split(path.sep).join('/')).catch((e) => {
            console.warn(`[Перевод] ${id}: отпечаток папки игры не посчитался — ${e.message}`);
            return null;
        });
        const body = await parseCache.read(this.parseDir, id, tree.then((t) => ({ code, tree: t })));
        const meta = { code, tree: await tree };
        let fresh = false;
        if (body) {
            fresh = await this.parseFresh(id, dir, body.checks).catch(() => false);
            if (!fresh) await parseCache.remove(this.parseDir, id);
        }
        if (fresh) {
            const { stored } = body.entry;
            const entry = { ...body.entry, at: now, guard: guardFrom(body.sets, (s) => isMenuTerm(s, defaultPacks())), was: (lines) => stored.get(lines.join('\n')) };
            this.keepText(id, entry);
            await parseCache.touch(this.parseDir, id);
            console.log(`[Перевод] ${id}: разбор с диска — ${Date.now() - t0} мс`);
            return entry;
        }
        const entry = await this.readGameText(id, now, meta.tree ? { meta, t0 } : null);
        const ms = Date.now() - t0;
        if (ms >= this.parseMinMs) console.log(`[Перевод] ${id}: разобран за ${ms} мс`);
        return entry;
    }

    // Записи базы, от которых зависит разбор, — те же, что он получил: запросы storedOf по порядку (ключи — те же, пока ответы те же)
    // и подписи картинок. Новая запись тела реплики («Править», импорт, перевод другой игры) делает его единицей — разбор заново
    async parseFresh(id, dir, checks) {
        for (const q of checks?.asked || []) if (setHash(await this.storedOf(q.keys)) !== q.found) return false;
        return !!checks && setHash([JSON.stringify(await this.imagesOf(id, path.join(dir, '..')))]) === checks.images;
    }

    // Подписи на картинках с разметкой — тоже текст для экрана. Ручная разметка (data/image-labels) и найденное
    // распознаванием (services/pictures.js); у картинки с ручной разметкой — только она
    async imagesOf(id, root) {
        const images = await imageLabelsOf(root, this.labelSets || undefined);
        const marked = new Set(images.map((im) => im.path.toLowerCase()));
        for (const im of this.pictures ? await this.pictures.forGame(id).catch(() => []) : []) {
            if (!marked.has(String(im.path).toLowerCase())) images.push(im);
        }
        return images;
    }

    // Подпись на картинке английской игры — слово меню набора («攻撃»): её перевод — тот, что игра дала своему слову («Attack»), а не
    // перевод японского. В бою игрок видит команды игры и картинку-подсказку рядом, и слова должны совпасть (Ivory Spire). Нет
    // такой строки в игре или у неё нет перевода — перевод набора. Свой перевод подписи (import, «Править») не трогаем.
    // → Map(подпись → перевод); у японской игры — пустая: там подпись и слово игры — одна строка и один перевод
    async pictureWords(text, dict, lang) {
        const out = new Map();
        if (!text || sourceIn(text) || lang === 'en' || !text.pictureTexts?.length) return out;
        const game = new Set(text.strings);
        for (const s of text.pictureTexts) {
            const term = menuEntryOf(s);
            if (!term?.en || typeof term[lang] !== 'string') continue;
            const own = game.has(term.en) ? dict.get(term.en) : undefined;
            out.set(s, own && own !== term.en ? own : term[lang]);
        }
        if (!out.size) return out;
        const mine = await this.db().all(`SELECT src FROM translations WHERE lang = ? AND origin = 'import' AND src IN (${[...out.keys()].map(() => '?').join(',')})`, [lang, ...out.keys()]).catch(() => []);
        for (const r of mine) out.delete(r.src);
        return out;
    }

    // Слова меню английской игры с переводом — для подсказки к подписям картинок (contextOf): «Attack = Атака; …», до 40 слов
    async menuVocab(lang, menu) {
        const list = menu.slice(0, 80);
        const rows = await this.db().all(`SELECT src, text FROM translations WHERE lang = ? AND src IN (${list.map(() => '?').join(',')})`, [lang, ...list]).catch(() => []);
        const tl = new Map(rows.map((r) => [r.src, r.text]));
        return list.filter((s) => tl.get(s) && tl.get(s) !== s).slice(0, 40).map((s) => `${s} = ${displayText(tl.get(s))}`).join('; ').slice(0, 1500);
    }

    keepText(id, entry) {
        this.cache.set(id, entry);
        while (this.cache.size > 4) this.cache.delete(this.cache.keys().next().value);
    }

    // Разбор игры — заново: и в памяти, и на диске (импорт перевода, новые подписи картинок)
    forget(id) {
        this.cache.delete(id);
        return this.parseDir ? parseCache.remove(this.parseDir, id) : Promise.resolve();
    }

    // Чистка разборов на диске: игр в корзине и на полке — долой, сверх предела — давно не открытые. После записи и при запуске
    async pruneParses() {
        if (!this.parseDir) return 0;
        let keep = null;
        try {
            keep = (await this.db().all('SELECT id FROM games WHERE IFNULL(shelved_at, 0) = 0')).map((r) => r.id);
        } catch (e) { /* нет таблицы игр — только предел */ }
        return parseCache.prune(this.parseDir, { keep, max: this.parseMax });
    }

    // save — { meta, t0 }: положить разбор на диск (loadGameText). Неполный разбор (сбой чтения посреди) — не кладём: он остался бы
    // до следующей правки игры
    async readGameText(id, now, save = null) {
        const dir = await this.dataDir(id);
        if (!dir) return null;
        let degraded = false;
        // Запросы записей базы по порядку — для сверки разбора на диске с базой (parseFresh)
        const asked = [];
        const storedOf = async (keys) => {
            const found = await this.storedOf(keys);
            asked.push({ keys, found });
            return found;
        };
        const files = (await fsp.readdir(dir)).filter((f) => f.endsWith('.json'));
        let parsed = [];
        const code = [];
        const commands = [];
        // Код плагинов: их параметры и сами файлы — сравнения с именами и тексты бывают и там. Список плагинов — до файлов данных:
        // по нему метки заметок, текст которых рисует включённый плагин (gametext, noteKindsOf), — не код, а строки игры
        const js = path.join(dir, '..', 'js');
        const plugins = await fsp.readFile(path.join(js, 'plugins.js'), 'utf8').catch(() => '');
        const noteKinds = noteKindsOf(plugins);
        // Какие переменные игра показывает через «\V[n]» — для строк латиницей в переменных (gametext, latinVars)
        const shownVars = varRefs(plugins, new Set());
        for (const f of files) {
            try {
                const raw = (await fsp.readFile(path.join(dir, f), 'utf8')).replace(/^﻿/, '');
                const data = JSON.parse(raw);
                parsed.push([f.slice(0, -5), data]);
                varRefs(raw, shownVars);
                codeStrings(f.slice(0, -5), data, code, commands, noteKinds);
            } catch (e) {
                // Не JSON (зашифрованные данные некоторых сборок) — такой файл не переводим. Не прочитался (код ошибки диска) — разбор неполный
                if (e.code) degraded = true;
            }
        }
        // Части игры для порядка перевода: файл, а общие события — каждое отдельно (карта зовёт их по номеру, 117). links — куда
        // часть ведёт (переходы 201, вызовы 117): по ним порядок карт и «сначала то, где играют» (want)
        const links = new Map();
        for (const [name, data] of parsed) {
            if (/^Map\d+$/.test(name)) links.set(name, linksOf(name, data));
            if (name === 'CommonEvents' && Array.isArray(data)) data.forEach((ce, k) => { if (ce) links.set(`CE${k}`, linksOf(name, [ce])); });
        }
        parsed = fileOrder(parsed, links);
        const pieces = [];
        for (const [name, data] of parsed) {
            if (name === 'CommonEvents' && Array.isArray(data)) data.forEach((ce, k) => { if (ce) pieces.push([`CE${k}`, name, [ce]]); });
            else pieces.push([name, name, data]);
        }
        const sources = await pluginSources(path.join(js, 'plugins'));
        const pluginFiles = [...sources.values()];
        // Типы параметров из шапок плагинов: файл, число, переключатель — не текст (gametext, pluginParamTypes)
        const types = new Map([...sources].map(([name, src]) => [name, pluginParamTypes(src)]));
        // Текст вне data/*.json — файлы, что читают плагины (externOf: ExternMessage, DialogFromCSVwithPic, KNS_CsvReader, сценарий
        // TS_ADVsystem). Окна файла — как общие события (utils/externText.js, eventsOf), каждый файл — своя часть «ext:<путь>» в конце
        // игры: реплики целиком, защита, записи перевода (по тексту — у всех игр и языков одни) и подстановка (externFile) — те же, что у
        // data/*.json. Язык оригинала для столбца KNS — по данным игры, до этих файлов. Сбой чтения не роняет разбор игры
        let ext = new Map();
        try {
            let early;
            const sourceNow = () => (early ??= (() => {
                const all = [];
                const lines = new Set();
                for (const [name, data] of parsed) eachShown(name, data, (s, set, kind, cmd) => { all.push(s); if (cmd?.code === 401 || cmd?.code === 405) lines.add(s); });
                return sourceOf(all, lines);
            })());
            ext = await externOf(path.join(dir, '..'), plugins, parsed, sourceNow);
            for (const [rel, x] of ext) {
                x.doc = parseFile(await fsp.readFile(x.abs), { format: x.format, ...x.opts });
                x.events = eventsOf(x.doc);
                pieces.push([`ext:${rel}`, 'CommonEvents', x.events.data]);
            }
        } catch (e) {
            console.warn(`[Перевод] ${id}: файлы реплик плагинов не прочитались — ${e.message}`);
            degraded = true;
            for (const rel of ext.keys()) { const at = pieces.findIndex(([part]) => part === `ext:${rel}`); if (at >= 0) pieces.splice(at, 1); }
            ext = new Map();
        }
        // Слабую защиту (строка из кода плагина) снимаем только со слов меню: плагин сравнивает с ними строку, а на
        // экран перевод подставляется всё равно. Состояния и прочие слова наборов — нет: «毒» в коде плагина
        // переведённым в States.json сломал бы игру
        const packs = this.termPacks || defaultPacks();
        // Наборы — отдельно: разбор на диске хранит их, а проверку собирает заново (loadGameText)
        const sets = guardSets({ scripts: code, commands, plugins, pluginFiles, types });
        const guard = guardFrom(sets, (s) => isMenuTerm(s, packs));
        // Параметр плагина, равный имени файла игры, — ссылка на картинку или звук: его не переводим. Реплику
        // или предмет с тем же текстом («光» и картинка 光.png) — переводим: файлы они не называют
        const fileSet = new Set(await fileNames(path.join(dir, '..')));
        const strings = new Set();
        // Реплики целиком (utils/gametext.js, messagesOf): тело из ≥2 строк уходит службе одним куском. units — такие тела
        // (ключ — строки через «\n»), covered — строки внутри тел, outside — строки, у которых есть вхождение вне тела
        // (отдельное сообщение «はい。» остаётся своей строкой, даже если такая же есть внутри чужого тела)
        const units = new Map();
        const bodyOf = new WeakMap();    // команда строки внутри тела → ключ тела
        const covered = new Set();
        const outside = new Set();
        // Порядок перевода внутри части — порядок команд; тело реплики — на месте своей первой строки. parts: часть → ключи
        const parts = new Map();
        // Что игра показывает, но менять в файлах нельзя: защищённое (с ним сравнивает код) и строки из кода
        // плагинов. Их переводим тоже, но подставляем только на экране (displayDict → rpg-fixes)
        const extra = new Set();
        // Что игра кладёт в сохранение: строки переменных (скрипт в «変数の操作») и имена, прозвища, описания героев.
        // Сохранение, сделанное до перевода, держит их по-японски, а события, которые их пишут, уже прошли —
        // rpg-fixes подменяет их при загрузке тем же переводом (displayDict → saved)
        const saved = { vars: new Set(), actors: new Set() };
        // Тело без мягких границ — по строкам (gametext, bodyOf), но раньше и оно было единицей: его перевод (служба, файл
        // перевода, «Править») лежит под ключом тела. Такое тело с записью остаётся единицей — иначе запись не читалась бы, строки
        // встали бы японскими, а «Продолжить» оплатил бы их ещё раз. Сначала все тела (hard — без мягких границ), потом — по записям
        const hard = new Set();
        const found = [];
        // Реплика, переведённая до нынешних правил (gametext, splitsOf): тело — как при переводе, если так записанный перевод покажет больше
        // её строк (storedSplit): деление на подпись и тело наоборот ('alt') или нынешнее тело единицей вопреки защищённой строке ('cur').
        // stored — все строки реплики через «\n» → как делить. Иначе у того, кто уже перевёл игру, реплика встала бы в оригинале до нового,
        // платного перевода. Записи смотрим только у таких реплик: под телом наоборот, потом — их тела и строки.
        // Записи — всех языков и всех игр, как у hardStored: разбор один на все языки (кэш gameText), а по выбранному делению
        // переводится и следующий язык — записи всех языков игры остаются под одними ключами. Деление по языку разошлось бы с
        // этим: у языка без записей реплика ушла бы службе другими кусками, чем показывает разбор
        const splits = [];
        for (const [, name, data] of pieces) splitsOf(name, data, guard, (x) => splits.push(x));
        const before = await storedOf([...new Set(splits.filter((x) => x.alt).map((x) => x.alt))]);
        const maybe = splits.filter((x) => (x.alt && before.has(x.alt)) || x.guarded);
        const after = maybe.length ? await storedOf([...new Set(maybe.flatMap((x) => [x.cur, ...x.lines]))]) : new Set();
        const stored = new Map();
        for (const x of maybe) {
            const how = storedSplit(x, (k) => before.has(k) || after.has(k), guard);
            if (how) stored.set(x.all, how);
        }
        const was = (lines) => stored.get(lines.join('\n'));
        for (const [, name, data] of pieces) messagesOf(name, data, guard, (u) => found.push(u), (k) => (hard.add(k), true), was);
        const hardStored = await storedOf([...hard]);
        for (const u of found) {
            if (hard.has(u.key) && !hardStored.has(u.key)) continue;
            if (!units.has(u.key)) units.set(u.key, { lines: u.lines, soft: u.soft, n: u.n, speaker: u.speaker, ...(u.kept ? { kept: true } : {}) });
            for (const c of u.cmds) bodyOf.set(c, u.key);
        }
        // Текст команд плагинов (gametext, commandTexts) — только на экран: команда — код, её строка в файле та же. По ходу игры он
        // идёт со своей частью, а не с базой (журнал DUSK FIELD — 7 тыс. строк), и ответ части несёт его перевод (part, words)
        const commandShown = new Set();
        // Защищённые имена говорящих (101 у MZ) — на экран, даже если такое же имя у файла («Ivena» и Ivena.png): картинку по имени
        // окна имени не ищут, а окно оставалось английским в 62 % реплик (Misty_Brook)
        const speakerNames = new Set();
        // Реплики и прокрутка без повторов — по ним язык оригинала (sourceOf)
        const dialogue = new Set();
        // Страницы словаря (SceneGlossary) из заметок базы — своя часть «Notes»: они длинные, а открывают их редко, и по ходу игры
        // с базой при запуске они не идут (gametext, NOTE_TEXTS: late)
        const lateNotes = [];
        for (const [part, name, data] of pieces) {
            const keys = [];
            parts.set(part, keys);
            commandTexts(name, data, (s) => { if (!fileSet.has(s)) { commandShown.add(s); keys.push(s); } });
            eachShown(name, data, (s, set, kind, cmd) => {
                if (cmd?.code === 401 || cmd?.code === 405) dialogue.add(s);
                const body = cmd ? bodyOf.get(cmd) : undefined;
                if (body !== undefined) keys.push(body);
                if (guard(s)) { extra.add(s); if (cmd?.code === 101) speakerNames.add(s); return; }
                strings.add(s);
                if (body !== undefined) covered.add(s);
                else { outside.add(s); (kind === 'note-late' ? lateNotes : keys).push(s); }
                if (kind === 'variable') saved.vars.add(s);
                else if (kind === 'Actors') saved.actors.add(s);
            }, noteKinds);
            // Ключи из меток, что плагин и рисует (группа словаря, вкладка предметов): по ним ищут — в файле как были, на экране переводом
            noteKeys(name, data, noteKinds, (s) => { if (!fileSet.has(s)) extra.add(s); });
        }
        parts.set('Notes', lateNotes);
        // Строки файлов плагинов, что не окна (externText, eventsOf: loose) — сами по себе: названия DB_* у KNS заменяют названия базы
        // (игра читает их при запуске — по ходу игры они с базой, как подписи плагинов), переменные logsheet — с частью своего файла
        const extBase = [];
        for (const [rel, x] of ext) {
            const keys = parts.get(`ext:${rel}`);
            for (const i of x.events.loose) {
                const s = x.doc.slots[i].text;
                if (!isText(s)) continue;
                if (guard(s)) { extra.add(s); continue; }
                strings.add(s);
                outside.add(s);
                if (x.doc.slots[i].kind === 'db') extBase.push(s);
                else keys.push(s);
            }
        }
        // Перевод по ходу игры: ключи каждого события карты («Map012.E7», все страницы — его подгружает игра,
        // когда реплика ещё японская) и то, что видно сразу при входе на карту (entry): название, надписи над событиями и страницы
        // «автозапуск» и «параллельно» (trigger 3, 4) — у большой карты при входе ждём только их. links события — его вызовы 117
        const keysOf = (name, data) => {
            const keys = [];
            commandTexts(name, data, (s) => { if (!fileSet.has(s)) keys.push(s); });
            eachShown(name, data, (s, set, kind, cmd) => {
                const body = cmd ? bodyOf.get(cmd) : undefined;
                if (body !== undefined) keys.push(body);
                else if (!guard(s) && kind !== 'note-late') keys.push(s);
            }, noteKinds);
            return [...new Set(keys)];
        };
        // Окна файлов плагинов — и в части события, что их зовёт (externOf, owners): по ходу игры событие карты или общее событие
        // переводится вместе с ними, а left ответа части (part) их считает. Ничьё (ключ из переменной, logsheet) — только в части файла.
        // Файл, что игра читает один раз при запуске (use 'boot'), — и в ответе части: extOwned, часть → [[файл, группа]] (externPart)
        const owned = new Map();
        const extOwned = new Map();
        for (const [rel, x] of ext) {
            for (const g of x.events.groups) {
                const owners = x.owners(x.doc, g.id);
                if (!owners.length) continue;
                const keys = keysOf('CommonEvents', [{ list: g.list }]);
                for (const o of owners) { if (!owned.has(o)) owned.set(o, []); owned.get(o).push(...keys); }
                if (x.use === 'boot') for (const o of owners) { if (!extOwned.has(o)) extOwned.set(o, []); extOwned.get(o).push([rel, g.id]); }
            }
        }
        for (const [o, keys] of owned) {
            const at = /^(Map\d+)\.E\d+$/.exec(o);
            parts.get(at ? at[1] : o)?.push(...keys);
        }
        const events = new Map();
        const atEntry = new Map();
        for (const [name, data] of parsed) {
            if (!/^Map\d+$/.test(name) || !Array.isArray(data?.events)) continue;
            data.events.forEach((ev, k) => {
                if (!ev) return;
                const keys = [...new Set([...keysOf(name, { events: [ev] }), ...(owned.get(`${name}.E${k}`) || [])])];
                if (!keys.length) return;
                events.set(`${name}.E${k}`, keys);
                const calls = linksOf(name, { events: [ev] });
                if (calls.commons.length) links.set(`${name}.E${k}`, calls);
            });
            // Надписи в комментариях страниц (KMS, MOG, YEP — gametext, eachPopIn) видны сразу, как и надписи в заметке
            const shownAtOnce = data.events.map((ev) => ev && { note: ev.note, pages: (ev.pages || []).map((p) => (p?.trigger === 3 || p?.trigger === 4 ? p
                : { list: (p?.list || []).filter((c) => c?.code === 108 || c?.code === 408) })) });
            atEntry.set(name, keysOf(name, { displayName: data.displayName, events: shownAtOnce }));
        }
        // Фраза через два окна (gametext, joinsOf): пара уходит службе одним куском, а перевод ложится под ключи окон. Ключ пары —
        // ключи окон через «\u0000», в базу он не попадает. Окно — не больше чем в одной паре; строка окна — только своя (вне тел)
        const joins = new Map();
        const paired = new Set();
        for (const [, name, data] of pieces) {
            joinsOf(name, data, guard, (k) => units.has(k), (j) => {
                if (j.keys.some((k) => paired.has(k) || (!units.has(k) && !outside.has(k)))) return;
                j.keys.forEach((k) => paired.add(k));
                joins.set(j.keys.join('\u0000'), { ...j, n: j.keys.reduce((n, k) => n + (units.get(k)?.n || 1), 0) });
            }, was);
        }
        // Подписи и подсказки из параметров плагинов (меню, магазин, окна) — тоже текст игры
        const ui = [];
        for (const s of pluginTexts(plugins, types)) if (!guard(s) && !fileSet.has(s)) { strings.add(s); outside.add(s); ui.push(s); }
        ui.push(...extBase);
        // Язык оригинала (sourceOf): по нему же — латинские подписи плагинов английской игры (на экран)
        const source = sourceOf([...strings], dialogue);
        // Таблицы языков плагинов (utils/langtables.js): плагин пишет их строки в базу по номеру поверх перевода — переводим и их.
        // Почти все строки — те же, что в data/*.json (перевод уже есть); свои — к подписям плагинов: это база, по ходу игры она
        // переводится при запуске. Защищённая строка — только на экран, как в данных. Сбой чтения таблиц не роняет разбор игры
        const tables = new Map();
        try {
            for (const t of await langTablesOf(path.join(dir, '..'), plugins, sources, (s) => strings.has(s) || extra.has(s), source)) {
                tables.set(t.rel, { kind: t.kind, code: t.code });
                for (const s of t.strings) {
                    if (guard(s)) extra.add(s);
                    else if (!strings.has(s)) { strings.add(s); outside.add(s); ui.push(s); }
                }
            }
        } catch (e) {
            console.warn(`[Перевод] ${id}: таблицы языков плагинов не прочитались — ${e.message}`);
            degraded = true;
        }
        // Строки латиницей в переменных, что показывает «\V[n]» (gametext, latinVars), — у английской игры и только на экран: с ними
        // сравнивают события. Как текст команд — со своей частью: по ходу игры ответ части несёт их перевод (part, words)
        if (!source) {
            const latin = latinVars(shownVars);
            for (const [owner, list] of ownedLists(parsed)) {
                for (const cmd of list) {
                    const v = latin(cmd);
                    if (!v || fileSet.has(v)) continue;
                    commandShown.add(v);
                    const at = /^(Map\d+)\.E\d+$/.exec(owner);
                    parts.get(at ? at[1] : owner)?.push(v);
                    if (at) events.set(owner, [...new Set([...(events.get(owner) || []), v])]);
                }
            }
        }
        // Строки из кода плагинов — на экран всегда, даже если такая же есть в данных игры: файл переведён,
        // а плагин рисует свою копию («装備» вкладкой своего меню)
        for (const src of pluginFiles) {
            for (const s of pluginLiterals(src)) if (!fileSet.has(s)) extra.add(s);
            for (const s of pluginTemplates(src)) extra.add(s);
        }
        for (const s of pluginDisplayTexts(plugins, types, !source)) if (!fileSet.has(s)) extra.add(s);
        // Подписи на картинках (imagesOf). Отпечаток — до того, как их тронут: по нему разбор на диске сверяется с базой
        const images = await this.imagesOf(id, path.join(dir, '..'));
        const imagesKey = setHash([JSON.stringify(images)]);
        const pictureTexts = new Set();
        for (const im of images) {
            for (const l of im.labels) {
                if (typeof l.text === 'string' && l.text) { extra.add(l.text); pictureTexts.add(l.text); }
            }
        }
        // Имена героев — для глоссария DeepL: переводятся первыми, дальше — одинаково везде. Только из Actors и
        // не короче двух знаков: «光» или «少女» глоссарий подменил бы и внутри других слов
        const names = new Set();
        for (const [name, data] of parsed) {
            if (name !== 'Actors' || !Array.isArray(data)) continue;
            for (const a of data) if (typeof a?.name === 'string' && [...a.name.trim()].length >= 2 && strings.has(a.name)) names.add(a.name);
        }
        // Текст команд — после остального экранного: предел не вытесняет им подписи меню и строки из кода плагинов
        const commandOnly = new Set([...commandShown].filter((s) => !extra.has(s)));
        const display = [...extra, ...commandOnly].filter((s) => !fileSet.has(s) || speakerNames.has(s)).slice(0, 20000);
        // Слова игры: названия из базы (и защищённые тоже — их тоже надо держать одинаково), говорящие, катакана,
        // повторяющиеся подписи. Служба получает их первыми, а в глоссарий идут найденные здесь. Эвристики —
        // сбой в них не должен ронять разбор игры
        let terms = [];
        try {
            terms = candidatesOf(parsed, { strings: [...strings], extra: display, packs }).slice(0, 3000);
        } catch (e) {
            console.warn(`[Перевод] ${id}: слова игры не найдены — ${e.message}`);
            degraded = true;
        }
        // all — всё, что переводится: строки файлов и строки только для экрана
        // Ход и «на паузе» считаются строками (lineTotal), а переводятся строки вне тел и сами тела (all)
        const lineTotal = new Set([...strings, ...display]).size;
        // По порядку игры (fileOrder): база, за ней подписи плагинов и строки только для экрана (меню — с первой минуты, их мало:
        // у Copper Field 251 строка на 2 тыс. знаков из 88 тыс.), потом события
        for (const [part, keys] of parts) parts.set(part, [...new Set(keys)]);
        const base = pieces.findIndex(([, name]) => !BASE_FILES.includes(name));
        const ordered = pieces.map(([part]) => parts.get(part));
        const cut = base < 0 ? ordered.length : base;
        const all = [...new Set([...ordered.slice(0, cut).flat(), ...ui, ...display.filter((s) => !commandOnly.has(s)), ...ordered.slice(cut).flat(), ...lateNotes, ...display, ...units.keys()])];
        // Что знаем о строках для подсказки DeepL (кто говорит, вопрос перед вариантами ответа, вид строки) — planRequests
        // Окна файлов плагинов — тоже: кто говорит и вопрос перед вариантами там те же
        const notes = notesOf([...parsed, ...[...ext.keys()].map((rel) => ['CommonEvents', ext.get(rel).events.data])], guard, (k) => units.has(k), source, was);
        // Подпись на картинке — не реплика: службе пометка «надпись на картинке» (contextOf, kind 'picture'). У английской игры — ещё и
        // её слова меню (System: типы навыков, команды, характеристики): с их переводом подпись «真我-シンガ-» выходит тем же словом,
        // каким игра перевела «True Self -Echo-» (Ivory Spire)
        const menu = source ? [] : menuWords(parsed.find(([n]) => n === 'System')?.[1]);
        for (const s of pictureTexts) if (!notes.lines.has(s)) notes.lines.set(s, menu.length ? { kind: 'picture', menu } : { kind: 'picture' });
        // Ширина строк автора (gametext, widestLines) — у японской игры в японских знаках, у английской (source null) — сами строки
        // автора: их меряет игра своим шрифтом. Китайской — нет: у китайских игр с обычным окном и редкими прозрачными репликами
        // поверх картинок проверка рамки (rpg-fixes, drawnFrame) сузила бы зря. Не посчиталась на странных данных — без неё: окно
        // переносит по себе, как раньше, а перевод игры из-за этого не падает
        let widest = null;
        try {
            widest = source === 'ja' ? widestLines(parsed) : !source ? widestLines(parsed, { latin: true }) : null;
        } catch (e) {
            console.warn(`[Перевод] ${id}: ширина строк автора не посчиталась — ${e.message}`);
            degraded = true;
        }
        const entry = {
            at: now, strings: [...strings], display, commandOnly, all, units, joins, covered, lineTotal, source, guard, was, stored, types, files: fileSet, names: [...names].slice(0, 300), images,
            pictureTexts: [...pictureTexts], terms, notes, parts, links,
            // Для перевода по ходу игры: подписи плагинов (база), события карт, что видно при входе, стартовая карта
            ui, tables, events, entry: atEntry,
            // Файлы реплик плагинов (externOf): путь от папки игры в нижнем регистре → как разобрать и путь как на диске (file); сам
            // разбор — заново в externDoc. extOwned — их строки в частях по ходу игры
            ext: new Map([...ext].map(([rel, x]) => [rel, { format: x.format, opts: x.opts, use: x.use, file: path.relative(path.join(dir, '..'), x.abs).split(path.sep).join('/') }])),
            extOwned,
            // Метки заметок включённых плагинов (gametext, noteKindsOf): подстановка переводит их так же
            noteKinds, start: (() => { const n = parsed.find(([f]) => f === 'System')?.[1]?.startMapId; return Number.isInteger(n) && n > 0 ? mapName(n) : ''; })(),
            // Лимит — чтобы mimikin-tl.json не разрастался: у обычной игры таких строк десятки, сверх него — японские
            saved: { vars: [...saved.vars].slice(0, 5000), actors: [...saved.actors].slice(0, 2000) },
            widest,
        };
        this.keepText(id, entry);
        if (save && !degraded && Date.now() - save.t0 >= this.parseMinMs) this.saveText(id, entry, save.meta, { sets, checks: { asked: asked.map((q) => ({ keys: q.keys, found: setHash(q.found) })), images: imagesKey } });
        return entry;
    }

    // На диск — разбор как есть сейчас (parseCache.write сериализует сразу), кроме функций: защиту и was собирает loadGameText.
    // Сбой записи — только в журнал: без повторов (кончится место на диске — повторы его бы и доели)
    saveText(id, entry, meta, { sets, checks }) {
        const { at, guard, was, ...rest } = entry;
        let job;
        try {
            job = parseCache.write(this.parseDir, id, meta, { entry: rest, sets, checks });
        } catch (e) {
            console.warn(`[Перевод] ${id}: разбор на диск не кладётся — ${e.message}`);
            return;
        }
        const done = job.then(() => this.pruneParses()).catch((e) => console.warn(`[Перевод] ${id}: разбор на диск не записался — ${e.message}`))
            .finally(() => { if (this.parseSaving.get(id) === done) this.parseSaving.delete(id); });
        this.parseSaving.set(id, done);
    }

    // Состояние перевода игры — для окна игры
    async status(id) {
        const row = await this.db().get('SELECT * FROM game_translation WHERE id = ?', [id]);
        // Прогон по ходу игры, что сделал своё и ждёт новых карт (idle), — для окна «готово»: так он и записан в базе
        const running = this.current?.id === id && !this.current.idle ? this.current : null;
        const play = (await this.modeOf(id)) === 'play';
        const queued = this.queue.some((q) => q.id === id);
        let state = running ? 'running' : queued ? 'queued' : row?.state || '';
        let total = running ? running.total : row?.total || 0;
        // Переведено раньше, а строк в игре теперь больше (обновление игры, новые виды текста) — не «готово»,
        // а «на паузе»: «Продолжить» переведёт новое
        // Строки считаем сами строками (lineTotal), а не репликами целиком: иначе вставленная в реплику строка не заметна
        let legacy = 0;
        if (row?.lang && !running) {
            const text = await this.gameText(id).catch(() => null);
            // По ходу игры «готово» — про то, где игрок был: остальная игра и не должна быть переведена
            if (state === 'done' && !play && text && text.lineTotal > total) { state = 'paused'; total = text.lineTotal; }
            // Сколько реплик показано прежними переводами по строкам — для кнопки «Перевести заново целыми репликами»
            // (свой перевод строк кнопка не трогает, его не считаем)
            if (text?.units?.size) {
                const meta = await this.metaOf(id, row.lang).catch(() => null);
                legacy = meta ? [...meta.legacy].filter((k) => !meta.owned.has(k)).length : 0;
            }
        }
        // Итог прогона: spent — знаки, что взяла каждая служба; cost — у нейросети ещё токены и $ ({ llm: { usd, prompt, completion,
        // cached } }, usd null — цены службы не знаем); resumeAt — когда продолжит сам (только после сбоя связи: лимит ждёт службу без
        // срока); mixed — какие службы без глоссария имён переводили игру; namesFixed — сколько строк выровняла правка; retried — сколько
        // кусков ушло второй раз (плоскими метками, без глоссария, по строкам). engines — службы с ключом в порядке очереди языка игры,
        // engineNames — имя нейросети для окна («DeepSeek»; другую службу окно зовёт «Нейросеть»)
        const run = row?.lang ? await this.runOf(id) : {};
        const waiting = !running && !queued && state === 'error' && TRANSIENT.has(row?.error) && Number.isFinite(run.resumeAt);
        // mode — по ходу игры ('play') или вся игра ('all'); maps — пройденные карты по ходу игры (mapsOf), у всей игры — null
        return {
            legacy,
            mode: play ? 'play' : 'all',
            maps: play && row?.lang ? await this.mapsOf(id, row.lang).catch(() => null) : null,
            lang: row?.lang || '',
            state,
            done: running ? running.done : row?.done || 0,
            total,
            failed: running ? running.failed : row?.failed || 0,
            engine: running ? running.engine : row?.engine || '',
            error: row?.error || '',
            spent: running ? { ...running.spent } : run.spent || {},
            cost: running ? JSON.parse(JSON.stringify(running.cost || {})) : run.cost || {},
            retried: running ? running.retried || 0 : Number(run.retried) || 0,
            resumeAt: waiting ? new Date(run.resumeAt).toISOString() : null,
            mixed: row?.lang ? await this.mixedOf(id, row.lang).catch(() => []) : [],
            namesFixed: running ? null : run.namesFixed ?? null,
            engines: this.availableEngines(row?.lang),
            engineNames: this.engineNames(),
            gameErrors: row?.lang ? await this.errorsSince(id, Math.max(row.at || 0, row.check_at || 0)) : [],
            check: row?.check_at ? { at: row.check_at, ...parseJson(row.check_result) } : null,
            // Слов экрана в оригинале, что ждут решения владельца (окно перевода, раздел «На экране»); нет — поля нет
            ...(row?.lang && (await this.screenOf(id)).seen.length ? { screen: (await this.screenOf(id)).seen.length } : {}),
        };
    }

    // Итог проверки в браузере (rpg-fixes, setupSelfTest): { ok, steps, errors }. Только для включённого перевода
    async saveCheck(id, result) {
        const lang = await this.langOf(id);
        if (!lang) throw Object.assign(new Error('Перевод не включён'), { status: 409, reason: 'tl-off' });
        const clip = (x, n) => String(x || '').slice(0, n);
        const clean = {
            lang,
            ok: !!result?.ok,
            steps: (Array.isArray(result?.steps) ? result.steps : []).slice(0, 10).map((x) => ({ name: clip(x?.name, 20), ok: !!x?.ok })),
            errors: (Array.isArray(result?.errors) ? result.errors : []).slice(0, 20).map((x) => ({ kind: clip(x?.kind, 20), message: clip(x?.message, 300), source: clip(x?.source, 300) })),
        };
        await this.db().run('UPDATE game_translation SET check_at = ?, check_result = ? WHERE id = ?', [Date.now(), JSON.stringify(clean), id]);
        return this.status(id);
    }

    // Ошибки игры с тех пор, как включили перевод (журнал services/gameErrors.js): «Failed to load» и сбои кода.
    // Окно игры предлагает выключить перевод. Таблицы журнала нет (тесты) — ошибок нет
    async errorsSince(id, since) {
        try {
            const rows = await this.db().all(
                'SELECT kind, message, source, last_at AS at, count FROM game_errors WHERE game = ? AND first_at > ? ORDER BY last_at DESC LIMIT 3',
                [id, since]);
            return rows.map((r) => ({ kind: r.kind, message: r.message, source: r.source, at: r.at, count: r.count }));
        } catch (e) {
            return [];
        }
    }

    // Службы с ключом в порядке очереди языка (ORDER; язык не задан — ENGINES). Нейросеть — только со строкой, что разбирается
    // (llmConfig): окно настроек другую не пропустит, а LLM_API из .env никто не проверял — «http://host» без модели вставала бы
    // первой у русского, каждая пачка — отказ 400, и перевод вставал, не попробовав DeepL
    availableEngines(lang = '') {
        return (ORDER[lang] || ENGINES).filter((e) => secret(e) && (e !== 'llm' || llm.llmConfig(secret(e))));
    }

    // Имена служб, что знает только сервер: нейросеть по адресу — «DeepSeek»; другая служба — без имени (окно пишет «Нейросеть»)
    engineNames() {
        const name = llm.titleOf(llm.llmConfig(secret('llm')));
        return name ? { llm: name } : {};
    }

    // Какие службы, кроме DeepL, перевели строки, что видит игрок (столбец engine): «Часть — Microsoft» в окне и кнопка
    // «Перевести заново то, что сделал Microsoft». Нейросети тут нет: имена игры и «ты/вы» у неё есть, как у DeepL. Пока идёт
    // перевод, словарь растёт с каждой пачкой — не чаще раза в 10 секунд
    async mixedOf(id, lang) {
        const key = `${id}\n${lang}`;
        const hit = this.mixedCache.get(key);
        if (hit && (hit.version === this.writeMark || (this.current?.id === id && !this.current.idle && Date.now() - hit.at < 10000))) return hit.list;
        const version = this.writeMark;
        const text = await this.gameText(id);
        if (!text) return [];
        const items = await this.shownRows(id, lang, text);
        const found = new Set();
        for (let i = 0; i < items.length; i += 500) {
            const part = items.slice(i, i + 500);
            for (const r of await this.db().all(`SELECT DISTINCT engine FROM translations WHERE lang = ? AND origin = 'machine' AND src IN (${part.map(() => '?').join(',')})`, [lang, ...part])) found.add(r.engine);
        }
        const list = ENGINES.filter((e) => e !== 'deepl' && e !== 'llm' && found.has(e));
        this.mixedCache.set(key, { version, at: Date.now(), list });
        while (this.mixedCache.size > 8) this.mixedCache.delete(this.mixedCache.keys().next().value);
        return list;
    }

    // Строки с записями, которые видит игрок: rowItems и строки реплик, что службе целиком не дались (они идут по строкам)
    async shownRows(id, lang, text) {
        const out = new Set(await this.rowItems(id, lang, text));
        for (const k of await this.failedOf([...text.units.keys()], lang)) for (const l of unitLines(text.units.get(k))) out.add(l);
        return [...out];
    }

    // Игра попросила карту (routes/play.js), пока идёт её перевод: эта карта, соседние по переходам и общие события, которые она
    // зовёт, — в начало очереди (translateGame, bringForward). Человек играет здесь — здесь и переводим первым. Так же событие карты
    // («Map012.E7») и общее событие («CE45»), что игра подгружает по ходу (part). Прогон, что ждёт новых карт (по ходу игры), — будим
    want(id, name) {
        const job = this.current;
        name = String(name);
        if (!job || job.id !== id || !(/^Map\d+$/.test(name) || PART_NAME.test(name) || EXT_PART.test(name))) return false;
        // Игра просит ту же карту при каждом входе на неё: в очереди она одна, сколько бы раз её ни запросили до следующей пачки
        if (!(job.wanted ||= []).includes(name)) job.wanted.push(name);
        job.wake?.();
        return true;
    }

    // ---- «Только то, во что играю» -----------------------------------------------------------------------------------

    // Режим перевода игры: 'play' — только то, во что играют (settings tl_mode_<игра>), иначе вся игра ('all')
    async modeOf(id) {
        const row = await this.db().get('SELECT value FROM settings WHERE key = ?', [`tl_mode_${id}`]).catch(() => null);
        return row?.value === 'play' ? 'play' : 'all';
    }

    // Странице игры (routes/play.js, window.__RPG): режим и письмо оригинала. По ходу игры rpg-fixes узнаёт непереведённую
    // реплику по японским (китайским) знакам; оригинал другим письмом так не узнать — src 'other', и каждую часть он спросит
    // один раз (setupTranslationParts). Перевод выключен — null
    async playOf(id) {
        const lang = await this.langOf(id);
        if (!lang) return null;
        const mode = await this.modeOf(id);
        if (mode !== 'play') return { mode };
        const text = await this.gameText(id);
        const src = text && sourceIn(text);
        // Английский выпуск → English: ждут только остатки чужих букв (needsService), а их rpg-fixes узнаёт по иероглифам
        // (src 'zh'); без этого он спрашивал бы у сервера каждую часть
        return { mode, src: src || (text && leftLang(text, lang) ? 'zh' : 'other') };
    }

    // Куда игрок дошёл: { maps, parts } (settings tl_seen_<игра>). Один на все языки: сменили язык — переводится то же самое
    async seenOf(id) {
        if (!this.seenMemo.has(id)) {
            const v = parseJson((await this.db().get('SELECT value FROM settings WHERE key = ?', [`tl_seen_${id}`]).catch(() => null))?.value);
            const list = (x) => (Array.isArray(x) ? x.filter((s) => typeof s === 'string') : []);
            if (!this.seenMemo.has(id)) this.seenMemo.set(id, { maps: list(v.maps), parts: list(v.parts) });
        }
        return this.seenMemo.get(id);
    }

    async addSeen(id, kind, name) {
        const seen = await this.seenOf(id);
        const list = seen[kind];
        if (list.includes(name)) return false;
        list.push(name);
        // Сверх предела забываем самые старые: запись не растёт без конца, а давние места игрок уже прошёл
        const most = this.playOpts.seenMax[kind];
        if (list.length > most) list.splice(0, list.length - most);
        await this.db().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [`tl_seen_${id}`, JSON.stringify(seen)]).catch(() => {});
        return true;
    }

    // ---- «На экране»: слова, что игра нарисовала в оригинале -------------------------------------------------------------
    // Сбор в игре (rpg-fixes, setupTranslationDisplay) бесплатно шлёт сюда строки, которых нет ни в тексте игры, ни в словаре:
    // собранное кодом на лету («所持»+«金»), односимвольные вкладки исключены, числа — «%1». Хранится как tl_screen_<игра>: один
    // на все языки, { seen: [[строка, сколько раз, когда]], ok: [принятые владельцем], skip: [«не переводить»] }. Платит и решает
    // владелец (библиотека, окно перевода): сюда пишет любой, кто играет, поэтому потолки и фильтр
    async screenOf(id) {
        if (!this.screenMemo.has(id)) {
            const v = parseJson((await this.db().get('SELECT value FROM settings WHERE key = ?', [`tl_screen_${id}`]).catch(() => null))?.value);
            const list = (x) => (Array.isArray(x) ? x.filter((y) => typeof y === 'string') : []);
            const seen = (Array.isArray(v.seen) ? v.seen : []).filter((r) => Array.isArray(r) && typeof r[0] === 'string').map((r) => [r[0], Number(r[1]) || 1, Number(r[2]) || 0]);
            if (!this.screenMemo.has(id)) this.screenMemo.set(id, { seen, ok: list(v.ok), skip: list(v.skip) });
        }
        return this.screenMemo.get(id);
    }

    async screenSave(id, rec) {
        await this.db().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [`tl_screen_${id}`, JSON.stringify(rec)]).catch(() => {});
    }

    // Строка, как её пишет игра: числа — «%1», «%2»…; годится, если вне чисел есть два знака японского или китайского письма
    // (то же правило, что у шаблонов экрана в rpg-fixes: иначе «3日», счётчики и таймеры забили бы список), 2–120 знаков, одна строка
    screenLine(raw) {
        if (typeof raw !== 'string' || raw.length < 2 || raw.length > SCREEN_LINE_MAX || /[\r\n]/.test(raw)) return null;
        let n = 0;
        const line = raw.replace(/%\d+|[0-9\uff10-\uff19]+(?:[.,][0-9\uff10-\uff19]+)?/g, (m) => (m[0] === '%' ? m : `%${++n}`));
        return /[\u3040-\u30ff\u3400-\u9fff][^]*[\u3040-\u30ff\u3400-\u9fff]/.test(line.replace(/%\d+/g, '')) ? line : null;
    }

    // Приём от игры: { words — готовые переводы, wait — есть принятые, но ещё не переведённые }. Перевод выключен — ничего.
    // В журнал — счётчик причин отказа: так видно по каждой игре, почему слова остаются (уже в тексте игры / не нужно службе /
    // «не вышло» / не надо / новое)
    async screenAdd(id, list, now = Date.now()) {
        const lang = await this.langOf(id);
        if (!lang) return { words: {}, wait: false };
        const rec = await this.screenOf(id);
        const lines = [...new Set((Array.isArray(list) ? list : []).slice(0, SCREEN_BATCH).map((x) => this.screenLine(x)).filter(Boolean))];
        const text = lines.length ? await this.gameText(id) : null;
        const dict = await this.dictionary(id, lang);
        const count = { bad: Array.isArray(list) ? Math.min(list.length, SCREEN_BATCH) - lines.length : 0, translated: 0, inText: 0, failed: 0, skipped: 0, noNeed: 0, again: 0, fresh: 0 };
        const words = {};
        if (text) {
            const source = sourceIn(text);
            const named = namedOf(text);
            const have = new Set([...text.all, ...text.strings, ...text.display, ...(text.covered || [])]);
            const taken = new Set([...rec.ok, ...rec.skip]);
            const failed = await this.failedOf(lines, lang);
            let changed = false;
            for (const line of lines) {
                const t = dict.get(line);
                if (t !== undefined && t !== line) { words[line] = displayText(t); count.translated++; continue; }
                if (have.has(line) || text.units.has(line)) { count.inText++; continue; }
                if (taken.has(line)) { count[rec.ok.includes(line) ? 'again' : 'skipped']++; continue; }
                if (failed.has(line)) { count.failed++; continue; }
                if (!needsService(line, source, named, leftLang(text, lang))) { count.noNeed++; continue; }
                const row = rec.seen.find((r) => r[0] === line);
                if (row) { row[1]++; row[2] = now; } else { rec.seen.push([line, 1, now]); count.fresh++; }
                changed = true;
            }
            // Сверх предела забываем самые давние: запись не растёт без конца
            // Первыми уходят одиночные (n = 1) и давние: список не засоряется 40 новыми строками за запрос, а повторявшиеся (n > 1)
            // настоящие строки, которые владелец ещё не видел, остаются
            if (rec.seen.length > SCREEN_SEEN_MAX) rec.seen.sort((a, b) => (b[1] > 1) - (a[1] > 1) || b[2] - a[2]).length = SCREEN_SEEN_MAX;
            if (changed) await this.screenSave(id, rec);
        }
        // Принятые, у которых перевод уже готов, — игре в тот же ответ (и в опрос с пустым списком): так слово долетает без перезапуска
        const open = [];
        for (const src of rec.ok) {
            const t = dict.get(src);
            if (t !== undefined && t !== src) words[src] = displayText(t); else open.push(src);
        }
        const wait = open.length ? (await this.failedOf(open, lang)).size < open.length : false;
        if (lines.length && Object.values(count).some(Boolean)) console.log(`[Перевод] ${id}: на экране — ${Object.entries(count).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(', ')}`);
        return { words, wait };
    }

    // Список для окна перевода: { lines: [{ src, n, at }] } — новые сверху; accepted — сколько принято и ещё не переведено
    async screenList(id) {
        const rec = await this.screenOf(id);
        return { lines: [...rec.seen].sort((a, b) => b[2] - a[2]).map(([src, n, at]) => ({ src, n, at })) };
    }

    // Выбранные строки списка (только те, что в нём есть)
    async screenPick(id, lines) {
        const rec = await this.screenOf(id);
        const known = new Set(rec.seen.map((r) => r[0]));
        return { rec, lines: [...new Set((Array.isArray(lines) ? lines : []).filter((x) => typeof x === 'string' && known.has(x)))] };
    }

    // «Перевести выбранное»: строки переходят в принятые, разбор игры получает их как слова экрана (withScreen), перевод идёт
    // обычным прогоном «заново выбранных» (цену до этого показал estimate с теми же строками)
    async screenAccept(id, lines) {
        const lang = await this.langOf(id);
        if (!lang) throw Object.assign(new Error('Перевод не включён'), { status: 409, reason: 'tl-off' });
        const { rec, lines: picked } = await this.screenPick(id, lines);
        if (!picked.length) throw Object.assign(new Error('Нужен список строк'), { status: 400 });
        rec.seen = rec.seen.filter((r) => !picked.includes(r[0]));
        rec.ok = [...new Set([...rec.ok, ...picked])].slice(-SCREEN_SEEN_MAX);
        await this.screenSave(id, rec);
        this.enqueue(id, lang, picked);
        return this.status(id);
    }

    // «Не переводить»: строки уходят из списка и больше не принимаются
    async screenSkip(id, lines) {
        const { rec, lines: picked } = await this.screenPick(id, lines);
        if (!picked.length) throw Object.assign(new Error('Нужен список строк'), { status: 400 });
        rec.seen = rec.seen.filter((r) => !picked.includes(r[0]));
        rec.skip = [...new Set([...rec.skip, ...picked])].slice(-SCREEN_SEEN_MAX * 3);
        await this.screenSave(id, rec);
        return this.screenList(id);
    }

    // Цена выбранного: как «перевести заново» тех же строк, но строки ещё не приняты — считаем на копии разбора (screenText)
    async screenEstimate(id, lines) {
        const lang = await this.langOf(id);
        if (!lang) throw Object.assign(new Error('Перевод не включён'), { status: 409, reason: 'tl-off' });
        const { lines: picked } = await this.screenPick(id, lines);
        if (!picked.length) throw Object.assign(new Error('Нужен список строк'), { status: 400 });
        return this.estimate(id, lang, picked, picked);
    }

    // Разбор игры со строками экрана: принятые владельцем (rec.ok) — слова только для экрана, как строки из кода плагинов: в display
    // (displayDict их отдаст), all (переводятся), lineTotal (ход). Разбор на диске и в кэше не меняется — копия, одна на набор строк
    async withScreen(id, text) {
        if (!text) return text;
        const rec = await this.screenOf(id);
        if (!rec.ok.length) return text;
        const key = rec.ok.join('\n');
        if (text.screenCopy?.key === key) return text.screenCopy.copy;
        const copy = screenText(text, rec.ok);
        text.screenCopy = { key, copy };
        return copy;
    }

    // Ключи части игры: карта (файл целиком), событие карты («Map012.E7») или общее событие («CE45»)
    partKeys(text, name) {
        return text.parts?.get(name) || text.events?.get(name) || [];
    }

    // Что переводить по ходу игры: { keys — ключи частей по порядку, lines — строки тел (тело, что не вышло целиком, идёт по
    // строкам) }. need(ключ) — ключ ещё ждёт службы: знаки считаются только по таким (переведённое уже ничего не стоит).
    // Без want — база: System, вся база данных и Troops (игра читает их один раз при запуске), подписи плагинов, строки для
    // экрана и стартовая карта; и места, где игрок уже был (maps, parts). Карта — целиком, если её текст не больше mapCap, иначе
    // только то, что видно при входе (entry): остальное придёт по событию. want — вход на карту или в часть: она сама, общие
    // события её вызовов (117 по цепочке), если все вместе не больше mapCap, а у карты — соседи по переходам (201) по порядку,
    // каждый не больше mapCap, все вместе не больше prefetch; near false — без соседей (докуда перевод дойдёт вообще: estimate)
    scopeOf(text, { maps = [], parts = [], need = () => true, want = null, base = !want, near = true } = {}) {
        const { mapCap, prefetch } = this.playOpts;
        const keys = [];
        const cost = (list) => list.reduce((n, k) => n + (need(k) ? plainOf(k).length : 0), 0);
        const mapScope = (name) => {
            const all = text.parts?.get(name) || [];
            return cost(all) <= mapCap ? all : (text.entry?.get(name) || []);
        };
        const chain = (name) => {
            const out = [];
            const calls = [...(text.links?.get(name)?.commons || [])];
            const seen = new Set();
            while (calls.length) {
                const c = calls.shift();
                if (seen.has(c)) continue;
                seen.add(c);
                out.push(...(text.parts?.get(`CE${c}`) || []));
                calls.push(...(text.links?.get(`CE${c}`)?.commons || []));
            }
            return cost(out) <= mapCap ? out : [];
        };
        if (base) {
            for (const [name, list] of text.parts || []) if (BOOT_FILES.has(name)) keys.push(...list);
            keys.push(...(text.ui || []), ...(text.display || []).filter((s) => !text.commandOnly?.has(s)));
            if (text.start) keys.push(...mapScope(text.start));
        }
        for (const m of maps) keys.push(...mapScope(m));
        for (const p of parts) keys.push(...this.partKeys(text, p));
        if (want) {
            const isMap = /^Map\d+$/.test(want);
            keys.push(...(isMap ? mapScope(want) : this.partKeys(text, want)), ...chain(want));
            let budget = isMap ? prefetch : 0;
            for (const m of isMap && near ? text.links?.get(want)?.maps || [] : []) {
                const list = text.parts?.get(m) || [];
                const c = cost(list);
                if (m === want || c > mapCap || c > budget) continue;
                budget -= c;
                keys.push(...list);
            }
        }
        const out = new Set(keys);
        const lines = new Set();
        for (const k of out) for (const l of text.units?.get(k)?.lines || []) if (!out.has(l)) lines.add(l);
        return { keys: out, lines };
    }

    // Ключи из keys, что ещё ждут службы: перевода в словаре нет, отметки «не вышло» нет, и служба строке нужна (needsService)
    async needOf(id, lang, text, keys) {
        const dict = await this.dictionary(id, lang);
        const named = namedOf(text);
        const source = sourceIn(text);
        const open = [...new Set(keys)].filter((k) => !dict.has(k) && needsService(k, source, named, leftLang(text, lang)));
        if (!open.length) return [];
        const failed = await this.failedOf(open, lang);
        return open.filter((k) => !failed.has(k));
    }

    // Готовые части по ходу игры — странице игры (routes/play.js, window.__RPG.tlDone): события карт и общие события, у которых
    // ничего не ждёт службы (как left 0 у part). rpg-fixes их не спрашивает и реплику не держит: в английской игре по буквам не
    // видно, переведена ли реплика, и без списка каждое пройденное событие спрашивалось у сервера перед первой репликой. Больше
    // seenMax.parts имён — null (страница без списка, всё как раньше). Помним при словаре: тот же словарь — тот же список. Словарь
    // меняется с каждой пачкой перевода, поэтому дорогое — какие ключи части вообще ждут службы (needsService) — помним при разборе
    // игры (по языку), а на словарь остаётся только dict.has. Частей без таких ключей уже больше предела — списка не будет, и
    // «не вышло» в базе не спрашиваем
    async doneParts(id, lang) {
        const text = await this.gameText(id);
        if (!text) return null;
        const dict = await this.dictionary(id, lang);
        const hit = this.dicts.get(`${id}\n${lang}`);
        if (hit?.done && hit.done.map === dict) return hit.done.list;
        if (!text.partNeedsBy) text.partNeedsBy = new Map();
        if (!text.partNeedsBy.has(lang)) {
            const named = namedOf(text);
            const source = sourceIn(text);
            const left = leftLang(text, lang);
            const names = [...(text.events?.keys() || []), ...[...(text.parts?.keys() || [])].filter((n) => /^CE\d+$/.test(n))];
            text.partNeedsBy.set(lang, names.map((n) => [n, this.partKeys(text, n).filter((k) => needsService(k, source, named, left))]));
        }
        const needs = text.partNeedsBy.get(lang);
        const most = this.playOpts.seenMax.parts;
        const openOf = new Map();
        const open = new Set();
        let free = 0;
        for (const [n, list] of needs) {
            const keys = list.filter((k) => !dict.has(k));
            if (!keys.length) { free++; continue; }
            openOf.set(n, keys);
            for (const k of keys) open.add(k);
        }
        let list = null;
        if (free <= most) {
            const failed = open.size ? await this.failedOf([...open], lang) : new Set();
            const done = needs.filter(([n]) => (openOf.get(n) || []).every((k) => failed.has(k))).map(([n]) => n);
            list = done.length > most ? null : done;
        }
        if (hit?.map === dict) hit.done = { map: dict, list };
        return list;
    }

    // Странице игры по ходу игры (routes/play.js): готовые части (doneParts → __RPG.tlDone) и большие карты (__RPG.tlBig) — у них при
    // входе переведено только видимое сразу (scopeOf, mapCap), и rpg-fixes заранее спрашивает события рядом с игроком
    async playParts(id, lang) {
        const text = await this.gameText(id);
        if (!text) return null;
        const cap = this.playOpts.mapCap;
        if (text.bigMaps?.cap !== cap) {
            const big = [...(text.parts || [])].filter(([n, keys]) => /^Map\d+$/.test(n) && keys.reduce((sum, k) => sum + plainOf(k).length, 0) > cap);
            text.bigMaps = { cap, list: big.map(([n]) => n) };
        }
        return { done: await this.doneParts(id, lang), big: text.bigMaps.list };
    }

    // Есть ли кого ждать: перевод не на паузе и не встал (лимит, сбой связи — он продолжит сам), и есть служба с лимитом — для
    // языка игры, тем же выбором, что у прогона (pickEngine): у русского первой может быть нейросеть
    async canHold(id) {
        if (this.current?.id === id && !this.current.stop) return true;
        const row = await this.db().get('SELECT state, lang FROM game_translation WHERE id = ?', [id]).catch(() => null);
        if (row?.state === 'paused' || row?.state === 'error') return false;
        return !!(await this.pickEngine(row?.lang || '').catch(() => null));
    }

    // Подождать, пока прогон этой игры переведёт то, что нужно сейчас (want уже сделан), — не дольше ms. target: 'base' — база
    // и стартовая карта (запуск игры), карта — она вся, если её текст не больше mapCap, иначе то, что видно при входе (entry),
    // часть — её ключи. true — дождались или ждать нечего; false — срок вышел или прогона нет (на паузе, без лимита ждать некого)
    async ready(id, target, ms, keys = null) {
        const lang = await this.langOf(id);
        const text = lang && await this.gameText(id);
        if (!text) return false;
        let open;
        if (keys) open = await this.needOf(id, lang, text, keys);
        else if (target === 'base') open = await this.needOf(id, lang, text, [...this.scopeOf(text).keys]);
        else if (/^Map\d+$/.test(target)) {
            open = await this.needOf(id, lang, text, text.parts?.get(target) || []);
            if (open.reduce((n, k) => n + plainOf(k).length, 0) > this.playOpts.mapCap) {
                const entry = new Set(text.entry?.get(target) || []);
                open = open.filter((k) => entry.has(k));
            }
        } else open = await this.needOf(id, lang, text, this.partKeys(text, target));
        if (!open.length) return true;
        if (!(this.current?.id === id || this.queue.some((q) => q.id === id))) return false;
        const version = this.writeMark;
        const ok = await new Promise((resolve) => {
            const w = { id, keys: new Set(open), firm: !!keys };
            const timer = setTimeout(() => w.done(false), Math.max(0, ms));
            timer.unref?.();
            w.done = (v) => { clearTimeout(timer); this.waiters = this.waiters.filter((x) => x !== w); resolve(v); };
            this.waiters.push(w);
            this.settle(id);
        });
        // Подстановка берёт словарь из памяти (пока идёт перевод — старый до 5 секунд): после ожидания он должен быть свежим
        if (this.writeMark !== version) await this.dictionary(id, lang, { fresh: true });
        return ok;
    }

    // Прогон перевёл пачку или принял новые карты: кто ждал своих ключей — дальше. Ключ ещё ждёт, пока он в очереди прогона,
    // в собранных запросах или в запросе, что ушёл (job.pending); новые карты прогон ещё не принял — ждут все. Прогон кончился,
    // встал или его выключили (all) — ждать больше некого: файл уходит с тем, что есть
    // Кто ждёт первых реплик части (firm, rush): их ключи прогон знает с самого вопроса (job.pending) — им ждать приёма новых карт незачем
    settle(id, all = false) {
        if (!this.waiters.some((w) => w.id === id)) return;
        const job = this.current?.id === id ? this.current : null;
        const pending = !all && job?.pending ? job.pending() : null;
        const accepted = !job?.wanted?.length;
        for (const w of this.waiters.filter((x) => x.id === id)) {
            if (all) w.done(false);
            else if (pending && (accepted || w.firm) && ![...w.keys].some((k) => pending.has(k))) w.done(true);
        }
    }

    // Игра попросила файл данных (routes/play.js), перевод включён. Вся игра — как раньше: карта и соседи вперёд очереди (want).
    // По ходу игры файлы базы ждут базу (не дольше hold.boot от первого запроса: игра читает их один раз), а карта записывается
    // как пройденная, встаёт вперёд очереди (прогона нет — ставим) и ждёт своего перевода не дольше hold.map. Подгрузка карт
    // плагином (больше burst.maps разных карт за burst.ms) — не вход: эти карты не записываем и не ждём
    async enter(id, name, now = Date.now()) {
        name = String(name);
        const lang = await this.langOf(id);
        if (!lang) return false;
        const isMap = /^Map\d+$/.test(name);
        const isPart = EXT_PART.test(name);
        if ((await this.modeOf(id)) !== 'play') return isMap || isPart ? this.want(id, name) : false;
        // Файл реплик плагина, что игра читает при реплике (externFile): как часть — записать пройденной и ждать не дольше hold.part
        if (isPart) return this.partCrowded(id, name, now) ? false : this.playWant(id, lang, name, this.playOpts.hold.part);
        if (BOOT_FILES.has(name)) {
            let until = this.bootUntil.get(id) || 0;
            // Новый запуск игры (прошлый срок давно вышел) — свой срок; файлы одного запуска ждут до одного и того же
            if (now - until > 60 * 1000) { until = now + this.playOpts.hold.boot; this.bootUntil.set(id, until); }
            if (until <= now || !(await this.canHold(id))) return false;
            // Игру запустили, пока её прогон ждёт за переводом всей другой игры: тот уступает, иначе база не успеет
            if (this.queue.some((q) => q.id === id)) this.yieldTo(id, lang);
            return this.ready(id, 'base', until - now);
        }
        if (!isMap) return false;
        const { maps: most, ms } = this.playOpts.burst;
        const recent = (this.recentMaps.get(id) || []).filter((x) => Math.abs(now - x.at) < ms);
        recent.push({ name, at: now });
        this.recentMaps.set(id, recent);
        if (new Set(recent.map((x) => x.name)).size > most) return false;
        this.soonLeft.set(id, this.playOpts.prefetch);
        return this.playWant(id, lang, name, this.playOpts.hold.map);
    }

    // Вход в часть по ходу игры: записать как пройденную, на паузе и без лимита — только это. Иначе — вперёд очереди: прогон
    // идёт — ему (want), ждёт в очереди — к его началу (pendingWants), нет его — поставить (перевод всей другой игры уступает)
    // seen false — ранний запрос (soon): не пройденное, не ждём. rush — игрок ждёт эту часть сейчас: её первые реплики (rushKeys)
    // уходят отдельным запросом мимо волны прогона, и ждём только их — остальное rpg-fixes спросит, пока игрок их читает
    async playWant(id, lang, name, ms, { seen = true, rush = false } = {}) {
        if (seen) await this.addSeen(id, /^Map\d+$/.test(name) ? 'maps' : 'parts', name);
        if (!(await this.canHold(id))) return false;
        // До want: проснувшийся прогон иначе успел бы отправить эти реплики обычной волной
        const first = rush ? await this.rushKeys(id, lang, name) : [];
        if (first.length) {
            if (this.current?.id === id && this.current.rush) this.current.rush({ name, keys: first });
            else this.rushWants.set(id, [...(this.rushWants.get(id) || []), { name, keys: first }].slice(-5));
        }
        if (this.current?.id === id) this.want(id, name);
        else {
            const list = this.pendingWants.get(id) || [];
            if (!list.includes(name)) list.push(name);
            this.pendingWants.set(id, list);
            const queued = this.queue.some((q) => q.id === id);
            if (!this.yieldTo(id, lang) && !queued) this.enqueue(id, lang);
            this.current?.wake?.();
        }
        if (!seen) return false;
        return this.ready(id, name, ms, first.length ? first : null);
    }

    // Первые реплики части, что ещё ждут службы: по порядку команд, не больше rush.keys ключей и rush.chars знаков (первый — всегда)
    async rushKeys(id, lang, name) {
        const text = await this.gameText(id);
        if (!text) return [];
        const { keys: most, chars: room } = this.playOpts.rush;
        const out = [];
        let n = 0;
        for (const k of await this.needOf(id, lang, text, this.partKeys(text, name))) {
            if (out.length >= most || (out.length && n + k.length > room)) break;
            out.push(k);
            n += k.length;
        }
        return out;
    }

    // Ранний запрос части (soon): вперёд очереди, но не пройденное и без ожидания — ждать будет запрос с реплики, а ранний не держит
    // соединение браузера. Свой предел soonBurst (та же часть снова — не новая) и знаки soonLeft; сверх них — только то, что есть.
    // Перебор частей уже упёрся в предел обычных (partCrowded) — и ранним нет: иначе страница, что перебирает CE0, CE1…, получала бы
    // сверх него ещё soonBurst частей вперёд очереди. Знаки — как их возьмёт прогон (widen → scopeOf с want): сама часть и общие
    // события её вызовов (117), а не одна часть — у события с тяжёлой цепочкой цена была бы до prefetch + mapCap
    async soonWant(id, lang, text, name, now) {
        const { parts: most, ms } = this.playOpts.soonBurst;
        const crowd = (this.recentParts.get(id) || []).filter((x) => Math.abs(now - x.at) < this.playOpts.partBurst.ms);
        if (crowd.length >= this.playOpts.partBurst.parts) return false;
        const recent = (this.recentSoon.get(id) || []).filter((x) => Math.abs(now - x.at) < ms);
        this.recentSoon.set(id, recent);
        if (recent.length >= most || recent.some((x) => x.name === name)) return false;
        // Вся цепочка без предела (need ничего не считает), потом — как увидит прогон: цепочка, только если её непереведённое не больше mapCap
        const open = new Set(await this.needOf(id, lang, text, [...this.scopeOf(text, { want: name, need: () => false }).keys]));
        const { keys } = this.scopeOf(text, { want: name, need: (k) => open.has(k) });
        const chars = [...keys].reduce((n, k) => n + (open.has(k) ? plainOf(k).length : 0), 0);
        const left = this.soonLeft.get(id) ?? this.playOpts.prefetch;
        if (!chars || chars > left) return false;
        recent.push({ name, at: now });
        this.soonLeft.set(id, left - chars);
        return this.playWant(id, lang, name, 0, { seen: false });
    }

    // Игрок вошёл на карту игры, что переводится по ходу, а очередь занята переводом всей другой игры: тот уступает после
    // текущей волны запросов и продолжает сразу за ней (state 'queued'; tl_run открыт — «потрачено» копится дальше). Прогоны по
    // ходу игры друг другу не уступают. «Заново» всего или выбранного тоже: продолжение перевело бы сделанное второй раз
    yieldTo(id, lang) {
        const cur = this.current;
        if (!cur || cur.id === id || cur.play !== false || cur.yield || !cur.canYield) return false;
        cur.yield = true;
        this.queue = this.queue.filter((q) => q.id !== id && q.id !== cur.id);
        this.queue.unshift({ id, lang, redo: null }, { id: cur.id, lang: cur.lang, redo: cur.carry || null });
        return true;
    }

    // Файл данных игры для ответа частью: разобранный, на минуту (rpg-fixes спрашивает события одной карты подряд). Не больше
    // четырёх файлов и fileMemo знаков исходника на всех: CommonEvents.json большой игры — десятки мегабайт, разобранный — в
    // несколько раз больше. Последний файл остаётся и сверх предела: иначе каждая его часть разбирала бы файл заново. Нет файла
    // или не JSON — null
    async dataFile(id, file, now = Date.now()) {
        const key = `${id}\n${file}`;
        const hit = this.fileMemo.get(key);
        if (hit && now - hit.at < 60 * 1000) return hit.data;
        let data = null;
        let size = 0;
        try {
            const dir = await this.dataDir(id);
            const raw = await fsp.readFile(path.join(dir, `${file}.json`), 'utf8');
            size = raw.length;
            data = JSON.parse(raw.replace(/^﻿/, ''));
        } catch (e) { data = null; }
        this.fileMemo.delete(key);
        for (const [k, v] of this.fileMemo) if (now - v.at >= 60 * 1000) this.fileMemo.delete(k);
        this.fileMemo.set(key, { at: now, data, size });
        let total = [...this.fileMemo.values()].reduce((n, v) => n + v.size, 0);
        while (this.fileMemo.size > 1 && (this.fileMemo.size > 4 || total > this.playOpts.fileMemo)) {
            const [k, v] = this.fileMemo.entries().next().value;
            total -= v.size;
            this.fileMemo.delete(k);
        }
        return data;
    }

    // Часть игры по ходу (routes/play.js, «mimikin-tl/part/<часть>.json»): реплика на экране ещё японская — rpg-fixes просит её
    // событие (карты или общее). По ходу игры часть записана как пройденная и встаёт вперёд очереди, ждём не дольше hold.part;
    // вся игра — только вперёд очереди. Ответ — команды события с переводом: { pages: [{ list }] } (все страницы) или { list }
    // у общего, и left — сколько его ключей ещё без перевода (rpg-fixes спросит ещё раз). Нет такой части — null (404).
    // Перебор частей (partCrowded) получает то, что уже переведено, без записи и очереди
    // how: { soon } — ранний запрос (soonWant), { rush } — игрок в этом событии сейчас (playWant с rush); без них — как раньше
    async part(id, name, now = Date.now(), how = {}) {
        name = String(name);
        const m = PART_NAME.exec(name);
        if (!m) return null;
        const lang = await this.langOf(id);
        const text = lang && await this.gameText(id);
        if (!text) return null;
        const file = m[1] || 'CommonEvents';
        const data = await this.dataFile(id, file);
        const item = m[1] ? data?.events?.[Number(m[2])] : Array.isArray(data) ? data[Number(m[3])] : null;
        if (!item || typeof item !== 'object') return null;
        const play = (await this.modeOf(id)) === 'play';
        if (!play) this.want(id, name);
        else if (how?.soon) await this.soonWant(id, lang, text, name, now);
        else if (!this.partCrowded(id, name, now)) await this.playWant(id, lang, name, this.playOpts.hold.part, { rush: !!how?.rush });
        // Подстановка — на копии из одного события: файл в памяти остаётся оригиналом для следующих частей
        const raw = JSON.stringify(m[1] ? { events: [item] } : [item]);
        const got = JSON.parse((await this.overlay(id, file, raw)) || raw);
        const one = m[1] ? got.events[0] : got[0];
        const keys = this.partKeys(text, name);
        const left = (await this.needOf(id, lang, text, keys)).length;
        // Текст команд плагинов части — только для экрана: его перевод rpg-fixes кладёт в словарь экрана (mimikin-tl.json грузится
        // один раз, при старте, а по ходу игры этот текст переводится позже)
        const dict = await this.dictionary(id, lang);
        const words = {};
        for (const k of keys) {
            const t = text.commandOnly?.has(k) ? dict.get(k) : undefined;
            if (t !== undefined && t !== k) words[k] = displayText(t);
        }
        const extra = Object.keys(words).length ? { words } : {};
        // Строки файлов реплик, что игра прочла один раз при запуске (ExternMessage, KNS_CsvReader), — ячейками таблиц плагина:
        // rpg-fixes кладёт их в его таблицу в памяти, и реплика выходит переведённой без перезапуска. Только по ходу игры
        const ext = play ? await this.externPart(id, lang, text, name).catch((e) => {
            console.warn(`[Перевод] ${id}: строки файлов реплик для ${name} не собрались — ${e.message}`);
            return null;
        }) : null;
        if (ext?.length) extra.ext = ext;
        return m[1] ? { pages: (one.pages || []).map((p) => ({ list: p?.list || [] })), left, ...extra } : { list: one.list || [], left, ...extra };
    }

    // Строки файлов реплик части (extOwned) с переводом — как их держал бы плагин после перезапуска с файлом externFile:
    // [{ kind: 'ExternMessage' | 'KNS:sheet' | 'KNS:commonSheet', rows: [[место, ячейка, значение]] }]. Переводятся те же окна
    // и тем же fill, что у externFile, но только группы этой части. Не больше extRows строк и extBytes байт на ответ:
    // остальное игра получит файлом при следующем запуске. Нечего отдать — null
    async externPart(id, lang, text, name) {
        const own = text.extOwned?.get(name);
        if (!own?.length) return null;
        const dir = await this.dataDir(id);
        if (!dir) return null;
        const byFile = new Map();
        for (const [rel, group] of own) { if (!byFile.has(rel)) byFile.set(rel, new Set()); byFile.get(rel).add(group); }
        const out = [];
        let n = 0;
        let bytes = 0;
        for (const [rel, pick] of byFile) {
            const x = text.ext?.get(rel);
            if (!x || x.use !== 'boot' || !x.file) continue;
            const doc = await this.externDoc(id, rel, text, path.join(dir, '..', x.file));
            if (typeof doc?.cells !== 'function') continue;
            const ev = eventsOf(doc, pick);
            await this.fill(id, lang, text, 'CommonEvents', ev.data);
            const rows = [];
            for (const c of doc.cells(this.externSlots(doc, ev))) {
                const row = [c.path, c.col, c.value];
                const size = Buffer.byteLength(JSON.stringify(row));
                if (n >= this.playOpts.extRows || bytes + size > this.playOpts.extBytes) break;
                rows.push(row);
                n++;
                bytes += size;
            }
            if (rows.length) out.push({ kind: doc.format, rows });
        }
        return out.length ? out : null;
    }

    // Окна файла после fill → перевод по слотам: Map(номер слота → текст), только то, что отличается от оригинала
    externSlots(doc, ev) {
        const tr = new Map();
        for (const g of ev.data) {
            for (const cmd of g.list) {
                const at = ev.slotOf.get(cmd);
                const v = at === undefined ? undefined : cmd.code === 101 ? cmd.parameters[4] : cmd.parameters[0];
                if (v !== undefined && v !== doc.slots[at].text) tr.set(at, v);
            }
        }
        return tr;
    }

    // Разобранный файл реплик плагина (externFile, externPart): sheet.csv у Pinemoor — 6 МБ, разбор — до секунды, а по ходу игры части
    // спрашивают его строки на каждую реплику. Тот же разбор игры и тот же размер файла — тот же разбор; вопросы, что пришли разом
    // (запуск игры и часть, два события), ждут один разбор. Не больше трёх файлов и docMemo байт исходника на всех (разбор — в разы
    // больше), последний остаётся и сверх предела; файлы игр, чьего разбора уже нет в памяти (cache), — долой. raw — байты, если их уже прочли.
    // Помним только файлы, чьи строки уходят в ответах частей (extOwned): сценарии и списки базы KNS (их сотни) вытесняли бы лист
    async externDoc(id, rel, text, file, raw = null) {
        const x = text.ext?.get(rel);
        if (!x) return null;
        text.extUsed ??= new Set([...(text.extOwned?.values() || [])].flat().map(([f]) => f));
        if (!text.extUsed.has(rel)) return parseFile(raw || (await fsp.readFile(file)), { format: x.format, ...x.opts });
        const key = `${id}\n${rel}`;
        const size = raw ? raw.length : (await fsp.stat(file)).size;
        const hit = this.externDocs.get(key);
        if (hit && hit.text === text && hit.size === size) {
            this.externDocs.delete(key);
            this.externDocs.set(key, hit);
            return hit.doc;
        }
        const doc = (async () => parseFile(raw || (await fsp.readFile(file)), { format: x.format, ...x.opts }))();
        this.externDocs.delete(key);
        this.externDocs.set(key, { text, size, doc });
        for (const [k, v] of this.externDocs) if (k !== key && this.cache.get(k.slice(0, k.indexOf('\n'))) !== v.text) this.externDocs.delete(k);
        let total = [...this.externDocs.values()].reduce((s, v) => s + v.size, 0);
        while (this.externDocs.size > 1 && (this.externDocs.size > 3 || total > this.playOpts.docMemo)) {
            const [k, v] = this.externDocs.entries().next().value;
            total -= v.size;
            this.externDocs.delete(k);
        }
        // Не разобрался (файл пропал посреди чтения) — в памяти не остаётся: следующий вопрос прочтёт заново
        return doc.catch((e) => {
            if (this.externDocs.get(key)?.doc === doc) this.externDocs.delete(key);
            throw e;
        });
    }

    // Новая часть сверх partBurst.parts разных за partBurst.ms: у карт предел есть (burst), а части любая открытая страница игры
    // может спрашивать подряд — каждая встала бы вперёд очереди со своими вызовами, и перевод по ходу за минуты тратил бы знаки
    // всей игры мимо вопроса с ценой. Та же часть снова — не новая (rpg-fixes переспрашивает недопереведённую). Помним не больше
    // parts имён на игру: при переборе запись не растёт
    partCrowded(id, name, now) {
        const { parts: most, ms } = this.playOpts.partBurst;
        const recent = (this.recentParts.get(id) || []).filter((x) => Math.abs(now - x.at) < ms);
        this.recentParts.set(id, recent);
        if (recent.some((x) => x.name === name)) return false;
        if (recent.length >= most) return true;
        recent.push({ name, at: now });
        return false;
    }

    // Карты с текстом, которому нужна служба (один раз на разбор игры)
    // Список зависит от языка перевода (английский выпуск → English берёт только остатки чужих букв), поэтому по языкам отдельно
    textMapsOf(text, lang) {
        if (!text.textMapsBy) text.textMapsBy = new Map();
        if (!text.textMapsBy.has(lang)) {
            const named = namedOf(text);
            const source = sourceIn(text);
            text.textMapsBy.set(lang, [...(text.parts || [])].filter(([n, keys]) => /^Map\d+$/.test(n) && keys.some((k) => needsService(k, source, named, leftLang(text, lang)))).map(([n]) => n));
        }
        return text.textMapsBy.get(lang);
    }

    // Пройденные карты по ходу игры — для окна игры: { seen — карт с текстом, где игрок был, done — из них переведённых целиком
    // (у каждой строки, которой нужна служба, есть перевод или отметка «не вышло»), total — карт с текстом в игре }
    async mapsOf(id, lang) {
        const text = await this.gameText(id);
        if (!text) return null;
        const seen = await this.seenOf(id);
        const key = `${id}\n${lang}`;
        const hit = this.mapsMemo.get(key);
        if (hit && hit.version === this.writeMark && hit.n === seen.maps.length && hit.text === text) return hit.value;
        const named = namedOf(text);
        const source = sourceIn(text);
        const withText = new Set(this.textMapsOf(text, lang));
        const mine = seen.maps.filter((m) => withText.has(m));
        const dict = await this.dictionary(id, lang);
        const open = new Map(mine.map((m) => [m, text.parts.get(m).filter((k) => !dict.has(k) && needsService(k, source, named, leftLang(text, lang)))]));
        const failed = await this.failedOf([...new Set([...open.values()].flat())], lang);
        const value = { seen: mine.length, done: [...open.values()].filter((keys) => keys.every((k) => failed.has(k))).length, total: withText.size };
        this.mapsMemo.set(key, { version: this.writeMark, n: seen.maps.length, text, value });
        while (this.mapsMemo.size > 8) this.mapsMemo.delete(this.mapsMemo.keys().next().value);
        return value;
    }

    // Сменить режим: 'play' — только то, во что играют, 'all' — вся игра. Перевод включён: 'all' ставит всю игру (окно игры
    // сначала спрашивает с ценой estimate.chars), 'play' останавливает перевод всей игры после текущей волны и переводит то,
    // что нужно по ходу. Режим и пройденное хранятся и при выключенном переводе
    async setMode(id, mode) {
        if (!['play', 'all'].includes(mode)) throw Object.assign(new Error('Нет такого режима'), { status: 400 });
        await this.storeMode(id, mode);
        const lang = await this.langOf(id);
        const cur = this.current?.id === id ? this.current : null;
        if (lang && cur && cur.play !== undefined && cur.play !== (mode === 'play')) {
            cur.stop = true;
            cur.wake?.();
            this.queue = this.queue.filter((q) => q.id !== id);
            this.queue.unshift({ id, lang, redo: null });
        } else if (lang && !cur) {
            // На паузе 'play' только меняет режим: паузу снимает «Продолжить». 'all' — ответ на вопрос с ценой всей игры: ставим
            const row = mode === 'play' ? await this.db().get('SELECT state FROM game_translation WHERE id = ?', [id]).catch(() => null) : null;
            if (row?.state !== 'paused') this.enqueue(id, lang);
        }
        this.onChange(id);
        return this.status(id);
    }

    async storeMode(id, mode) {
        if (mode === 'play') await this.db().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [`tl_mode_${id}`, 'play']);
        else await this.db().run('DELETE FROM settings WHERE key = ?', [`tl_mode_${id}`]);
    }

    // Включить перевод на язык (и поставить игру в очередь перевода) или выключить (lang '')
    // mode — 'play' (только то, во что играют) или 'all' (вся игра); не задан — какой был
    async setLang(id, lang, mode) {
        if (lang && !LANGS.includes(lang)) throw Object.assign(new Error('Такого языка нет'), { status: 400 });
        if (mode !== undefined && mode !== null && !['play', 'all'].includes(mode)) throw Object.assign(new Error('Нет такого режима'), { status: 400 });
        if (mode) await this.storeMode(id, mode);
        await this.db().run(`INSERT INTO game_translation (id, lang, at) VALUES (?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET lang = excluded.lang, at = excluded.at, check_at = 0, check_result = ''`, [id, lang, Date.now()]);
        // Выключили или сменили язык — перевод на прежний не тратит лимит дальше
        this.queue = this.queue.filter((q) => q.id !== id || q.lang === lang);
        if (this.current?.id === id && this.current.lang !== lang) { this.current.stop = true; this.current.wake?.(); }
        // Сменили режим, пока идёт перевод на тот же язык: прогон прежнего режима — на остановку, следом — новый
        if (mode && lang && this.current?.id === id && this.current.lang === lang && this.current.play !== undefined && this.current.play !== (mode === 'play')) {
            this.current.stop = true;
            this.current.wake?.();
            this.queue = this.queue.filter((q) => q.id !== id);
            this.queue.unshift({ id, lang, redo: null });
        }
        if (!lang) { this.pendingWants.delete(id); this.settle(id, true); }
        this.onChange(id);
        if (lang) this.enqueue(id, lang);
        return this.status(id);
    }

    // Перевести строки игры, которых ещё нет в словаре. Очередь — по одной игре
    // redo — «перевести заново»: 'all', 'whole' (реплики, показанные прежними переводами по строкам — целиком), список
    // строк, { engine } (что перевела эта служба) или { whole, lines, engines } (вместе); машинный перевод этих строк
    // отправляется ещё раз
    enqueue(id, lang, redo = null) {
        if (this.current?.id === id && this.current.lang === lang) {
            // Прогон по ходу игры, что сделал своё и ждёт новых карт (idle), держит прежний разбор игры: нового (подписи с
            // картинок, «Продолжить», тот же язык ещё раз) он не увидит до конца ожидания — до 10 минут. Он уступает: кончается
            // «в очереди» (итог прогона открыт — «потрачено» копится), следом — новый прогон с новым разбором
            if (!redo && !this.current.idle) return;
            if (redo) this.current.stop = true;           // идущий перевод — на остановку, заново — следом
            else this.current.yield = true;
        }
        // Уже ждёт «перевести заново» того же языка — не теряем: обычный запуск поверх него его сохраняет
        const waiting = this.queue.find((q) => q.id === id && q.lang === lang && q.redo);
        let merged = redo;
        if (waiting) {
            const a = redoParts(waiting.redo);
            const b = redoParts(redo);
            const lines = [...new Set([...a.lines, ...b.lines])];
            const engines = [...new Set([...a.engines, ...b.engines])];
            const whole = a.whole || b.whole;
            merged = a.all || b.all ? 'all' : engines.length ? { whole, lines, engines } : whole ? (lines.length ? { whole: true, lines } : 'whole') : lines;
        }
        this.queue = this.queue.filter((q) => q.id !== id);
        this.queue.push({ id, lang, redo: merged });
        // Прогон по ходу игры, что ждёт новых карт, уступает очереди сразу
        this.current?.wake?.();
        if (!this.running) this.running = this.drain().finally(() => { this.running = null; });
    }

    // «Пауза»: идущий перевод останавливается после текущей пачки, сделанное остаётся
    async pause(id) {
        this.queue = this.queue.filter((q) => q.id !== id);
        if (this.current?.id === id) { this.current.stop = true; this.current.wake?.(); }
        this.pendingWants.delete(id);
        this.settle(id, true);
        await this.db().run("UPDATE game_translation SET state = 'paused' WHERE id = ?", [id]);
    }

    async drain() {
        while (this.queue.length) {
            const { id, lang, redo } = this.queue.shift();
            // Сразу «идёт»: пока разбирается игра, окно игры не должно видеть прежнее состояние из базы
            const mine = { id, lang, done: 0, total: 0, failed: 0, engine: '', stop: false };
            this.current = mine;
            this.currentRedo = redo;
            // Журнал расходов на нейросеть (services/spend.js): вся игра — одна строка, с ценой, что обещала кнопка. Строку держит
            // run, а не this.current: translateGame подменяет current своим job и в конце обнуляет — книга на нём пропала бы
            const run = { id, lang, book: null };
            this.run = run;
            await this.translateGame(id, lang, redo).catch((e) => console.error(`[Перевод] ${id}:`, e.message));
            if (this.run === run) this.run = null;
            if (run.book) { await run.book.estP; await run.book.close(); }
            // Игра без данных или ошибка до начала — «идёт» не должно остаться
            if (this.current?.id === id) this.current = null;
        }
    }

    async usage(engine, now = Date.now()) {
        const row = await this.db().get('SELECT value FROM settings WHERE key = ?', [`tl_used_${engine}_${month(now)}`]);
        return Number(row?.value || 0);
    }

    async addUsage(engine, chars, now = Date.now()) {
        await this.db().run(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + ?`,
            [`tl_used_${engine}_${month(now)}`, String(chars), chars]);
    }

    // $ нейросети за месяц (UTC, как знаки) — для строки «Нейросеть» в «Настройках → Перевод» (services/quota.js). Это наша оценка
    // по ценам DeepSeek (llm.costOf), а не их счёт; цены службы не знаем (cost null) — не пишем ничего. Счётчик — для показа:
    // сбой базы здесь перевод не останавливает
    async addCost(engine, usd, now = Date.now()) {
        if (!Number.isFinite(usd) || usd <= 0) return;
        await this.db().run(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = CAST(value AS REAL) + ?`,
            [`tl_usd_${engine}_${month(now)}`, String(usd), usd]).catch(() => {});
    }

    // → $ за месяц или null — в этом месяце цену не считали
    async costMonth(engine, now = Date.now()) {
        const row = await this.db().get('SELECT value FROM settings WHERE key = ?', [`tl_usd_${engine}_${month(now)}`]).catch(() => null);
        const usd = Number(row?.value);
        return row && Number.isFinite(usd) ? usd : null;
    }

    // Лимит DeepL в месяц, который /v2/usage назвал в последний раз (у ключей Free он разный); не спрашивали — 0 (не знаем)
    async deeplLimit() {
        return Number((await this.db().get("SELECT value FROM settings WHERE key = 'tl_limit_deepl'").catch(() => null))?.value) || 0;
    }

    async usageReport(now = Date.now()) {
        const out = {};
        for (const engine of ENGINES) {
            // DeepL с отметкой — спросить его самого (deeplBack): в новом месяце отметка держится, пока он не скажет «есть остаток»;
            // нейросеть — её счёт (llmBack)
            const gone = (await this.exhausted(engine, now)) && !(engine === 'deepl' && (await this.deeplBack(now))) && !(engine === 'llm' && (await this.llmBack(now)));
            out[engine] = { used: await this.usage(engine, now), exhausted: gone };
        }
        return out;
    }

    // Кончился ли лимит службы: отметка — месяц, когда служба сказала «лимит». У DeepL её снимает не новый месяц, а его же
    // /v2/usage (deeplBack): у DeepL Free свой день обновления. Без сводки служб (quota) — как у всех, до конца месяца. У нейросети
    // лимита месяца нет, есть счёт: отметку снимает llmBack
    async exhausted(engine, now = Date.now()) {
        const row = await this.db().get('SELECT value FROM settings WHERE key = ?', [`tl_exhausted_${engine}`]);
        if (!row?.value) return false;
        return row.value === month(now) || (engine === 'deepl' && !!this.quota?.deeplCached) || engine === 'llm';
    }

    // Служба сказала «лимит месяца кончился». У DeepL — ещё и сколько он сам назвал оставшимся в этот момент (/v2/usage, бесплатно):
    // отметка снимется, только когда остаток станет больше — лимит обновился. Иначе при остатке в 50 знаков отметка снималась бы
    // и ставилась на каждой пачке
    async markExhausted(engine, at = Date.now()) {
        await this.db().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [`tl_exhausted_${engine}`, month(at)]);
        // Нейросеть: сколько было на счёте при отказе (llmBack ждёт больше — счёт пополнили)
        if (engine === 'llm') {
            const q = await this.llmBalance({ maxAge: 0, now: at }).catch(() => null);
            await this.db().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['tl_exhausted_seen_llm', JSON.stringify({ at, total: q?.ok ? q.total : null })]);
            return;
        }
        if (engine !== 'deepl' || !this.quota?.deeplCached) return;
        const q = await this.quota.deeplCached({ maxAge: 0 }).catch(() => null);
        await this.db().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['tl_exhausted_seen_deepl', JSON.stringify({ at, left: q?.ok ? q.left : null })]);
        if (q?.ok && q.limit > 0 && q.left >= q.limit) console.warn('[Перевод] DeepL отказал, хотя его счётчик называет остаток полным, — снова попробуем через час');
    }

    // DeepL снова переводит? Его /v2/usage (не чаще раза в 5 минут, quota.deeplCached) назвал остаток больше, чем при отказе, —
    // отметку снимаем. Не ответил или лимита не назвал (0 — ключ без лимита) — как раньше: отметка до конца календарного месяца;
    // иначе остаток всегда 0 и отметка не снялась бы никогда
    async deeplBack(now = Date.now()) {
        const row = await this.db().get("SELECT value FROM settings WHERE key = 'tl_exhausted_deepl'");
        if (!row?.value) return true;
        if (!this.quota?.deeplCached) return row.value !== month(now);
        const seen = parseJson((await this.db().get("SELECT value FROM settings WHERE key = 'tl_exhausted_seen_deepl'"))?.value);
        let q = await this.quota.deeplCached().catch(() => null);
        // Ответ, полученный до отказа, о нынешнем остатке не говорит
        if (q && (q.at || 0) < (seen.at || 0)) q = await this.quota.deeplCached({ maxAge: 0 }).catch(() => null);
        const clear = () => this.db().run("DELETE FROM settings WHERE key IN ('tl_exhausted_deepl', 'tl_exhausted_seen_deepl')");
        // Проба прошла — отметку снимаем и здесь: стой она дальше, пробу слал бы каждый следующий вызов, то есть каждая пачка
        if (!q?.ok || !(q.limit > 0)) {
            if (row.value === month(now) || !(await this.deeplProbe(now))) return false;
            await clear();
            return true;
        }
        // Остаток полный — лимит обновился, что бы ни запомнили при отказе: пока отметка стоит, знаки не тратятся, и остаток,
        // запомненный уже после обновления, иначе не превзошёлся бы никогда
        const renewed = q.left >= q.limit;
        // Но если остаток был полным уже при отказе, счётчику верить нельзя (ключ Free: 456 «знаки тарифа кончились» при 0 из
        // 1 000 000). Снимать отметку сразу — получать отказ на каждой пачке, сотни раз в день
        // Час прошёл — счётчик всё равно не доказательство: сначала короткая проба, настоящая пачка уйдёт, только если она прошла.
        // Сколько было при отказе, неизвестно (/v2/usage молчал) — так же: полный остаток мог быть полным и тогда
        if (renewed && !(Number.isFinite(seen.left) && seen.left < q.limit) && (now - seen.at < FULL_RETRY_MS || !(await this.deeplProbe(now)))) return false;
        // При отказе /v2/usage не ответил: первый ответ вскоре после отказа — остаток в тот момент, он и есть точка отсчёта.
        // Иначе любой остаток снимал бы отметку, а следующая пачка снова получала бы отказ
        if (!renewed && !Number.isFinite(seen.left) && seen.at && (q.at || 0) - seen.at < SEEN_FRESH_MS) {
            await this.db().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['tl_exhausted_seen_deepl', JSON.stringify({ at: seen.at, left: q.left })]);
            return false;
        }
        if (!renewed && (!(q.left > 0) || (Number.isFinite(seen.left) && q.left <= seen.left))) return false;
        await clear();
        console.log(`[Перевод] DeepL снова переводит: осталось ${q.left} знаков`);
        return true;
    }

    // Пробный перевод трёх знаков: DeepL правда переводит? Счётчику /v2/usage верить нельзя: ключ Free получает 1 000 000 знаков
    // один раз, и когда они кончились, он всё равно пишет «0 из 1 000 000», а /v2/translate отвечает 456. Лимит месяца у него
    // не наступает вообще — новый месяц отметку не снимает, снимает только удавшаяся проба. true — перевёл (или ключа нет и
    // спрашивать нечего: как раньше). Одновременные вызовы делят одну пробу, ждут её не дольше 4 с. Отказ, ошибка и молчание —
    // следующая проба через FULL_RETRY_MS (в памяти: иначе сеть, которой нет, давала бы пробу на каждой пачке); отказ 456
    // записывается ещё и в отметку «когда видели», чтобы после перезапуска срок не начинался заново
    async deeplProbe(now = Date.now()) {
        const key = secret('deepl');
        if (!key) return true;
        if (this.deeplProbeFail && now - this.deeplProbeFail < FULL_RETRY_MS) return false;
        this.deeplProbing ||= (async () => {
            let timer;
            let quota = false;
            const ok = await Promise.race([
                this.engines.deepl(['テスト'], 'en', key).then((out) => Array.isArray(out)),
                new Promise((resolve) => { timer = setTimeout(resolve, 4000, false); timer.unref?.(); }),
            ]).catch((e) => { quota = e instanceof QuotaError; return false; });
            clearTimeout(timer);
            if (ok) { this.deeplProbeFail = 0; return true; }
            this.deeplProbeFail = now;
            if (quota) {
                const seen = parseJson((await this.db().get("SELECT value FROM settings WHERE key = 'tl_exhausted_seen_deepl'").catch(() => null))?.value);
                if (seen.at) await this.db().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['tl_exhausted_seen_deepl', JSON.stringify({ ...seen, at: now })]).catch(() => {});
            }
            return false;
        })().finally(() => { this.deeplProbing = null; });
        return this.deeplProbing;
    }

    // Остаток на счёте нейросети (llm.balanceOf, бесплатно) не старше maxAge. { ok: false } — счёта не узнать: не DeepSeek, не ответил
    async llmBalance({ maxAge = BALANCE_MS, now = Date.now() } = {}) {
        if (this.llmLast && now - this.llmLast.at < maxAge) return this.llmLast;
        // Не дольше 4 с: его ждёт вопрос с ценой перед переводом
        const q = await llm.balanceOf(llm.llmConfig(secret('llm')), { timeout: 4000, ...(this.llmTuning.fetch ? { fetch: this.llmTuning.fetch } : {}) }).catch(() => null);
        this.llmLast = { ...(q || { ok: false }), at: now };
        return this.llmLast;
    }

    // Нейросеть снова переводит? На счёте больше, чем было при отказе (402), и служба говорит «можно» — отметку снимаем. Счёта не
    // узнать (другая служба, не ответил) — как у остальных: отметка до конца месяца, раньше её снимет новый ключ (clearExhausted).
    // Остаток при отказе не узнали — точка отсчёта 0: лишним будет один запрос, его 402 запомнит остаток. ask: false — счёт не
    // спрашивать (сводка служб у другой службы: у OpenRouter и Ollama такого адреса нет, а медленная служба держала бы окно настроек) —
    // как «счёта не узнать»
    async llmBack(now = Date.now(), { ask = true } = {}) {
        const row = await this.db().get("SELECT value FROM settings WHERE key = 'tl_exhausted_llm'");
        if (!row?.value) return true;
        if (!ask) return row.value !== month(now);
        const seen = parseJson((await this.db().get("SELECT value FROM settings WHERE key = 'tl_exhausted_seen_llm'"))?.value);
        let q = await this.llmBalance({ now });
        // Ответ, полученный до отказа, о нынешнем счёте не говорит
        if (q.ok && (q.at || 0) < (seen.at || 0)) q = await this.llmBalance({ maxAge: 0, now });
        if (!q.ok) return row.value !== month(now);
        if (!q.available || !(q.total > (Number.isFinite(seen.total) ? seen.total : 0))) return false;
        await this.db().run("DELETE FROM settings WHERE key IN ('tl_exhausted_llm', 'tl_exhausted_seen_llm')");
        console.log(`[Перевод] Нейросеть снова переводит: на счёте ${q.total} ${q.currency}`);
        return true;
    }

    async translateGame(id, lang, redo = null, now = () => Date.now()) {
        // По ходу игры или вся игра — сразу на запись прогона, ещё до разбора (у большой игры он идёт секунды): смена режима и
        // уступка очереди (yieldTo) видят его
        const play = (await this.modeOf(id)) === 'play';
        if (this.current?.id === id) Object.assign(this.current, { play, canYield: !redo });
        const text = await this.gameText(id);
        const save = (fields) => {
            const keys = Object.keys(fields);
            return this.db().run(`UPDATE game_translation SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => fields[k]), id]);
        };
        if (!text) {
            await save({ state: 'error', error: 'no-data' });
            return;
        }
        await this.applyTerms(text.all, lang, text);
        // Новая игра переводится репликами целиком с первого раза; у игры, переведённой раньше по строкам, этого признака
        // нет — её переводы по строкам считаются готовыми репликами (dictionary), и без кнопки ничего не уходит в службу
        await this.markWhole(id, lang);
        // Уже переведённое — из словаря; не вышедшее раньше (отметка «failed») снова не шлём: лимит не резиновый
        const known = await this.dictionary(id, lang, { fresh: true });
        // «Перевести заново»: эти строки — снова в службу, кроме своего перевода из файла и стандартных слов
        const again = await this.redoSet(text.all, lang, redo, id);
        // Продолжение прерванного прогона на тот же язык (сбой связи, лимит, пауза; сам или кнопкой) — «потрачено» в окне игры
        // за всё задание, а не за последний кусок после продолжения. Новое «Заново» всего или выбранного считает с нуля. Повторы
        // того прогона (back) — в again и сразу второй формой (flat, noGloss, tagged ниже)
        const { prev, asked, carry, resumed, back } = await this.resumeOf(id, lang, redo, text, again);
        const { items, tried } = await this.workOf(text, lang, again);
        // Шаблоны, переведённые раньше с метками («%1 / Day 30: %2»), — один раз заново, уже с числами
        const tplFlag = `tl_numbers_v1_${lang}_${id}`;
        const tplDone = await this.db().get('SELECT value FROM settings WHERE key = ?', [tplFlag]).catch(() => null);
        // Реплика «по строкам» (игра переведена раньше) сюда не попадает: целиком она ушла бы в платную службу без кнопки
        // и сменила бы на экране прежний перевод; estimate этой ветки не знает и сказал бы 0
        if (!tplDone) {
            const legacy = await this.legacyOf(id, lang);
            const tpl = text.all.filter((x) => /%\d/.test(x) && !legacy.has(x));
            for (const s of await this.redoSet(tpl, lang, tpl, id)) { again.add(s); items.push(s); }
        }
        // Готовая игра: слова, которые в её переводе уже стоят, закрепляются голосованием по строкам — бесплатно
        try { await this.words?.seed?.(id, lang, text, known); } catch (e) { console.warn(`[Перевод] ${id}: слова не засеяны — ${e.message}`); }
        const source = sourceIn(text);
        const named = namedOf(text);
        // Строка без японских букв и без латинского слова («1/2», «♪») службе не нужна: она и так «переведена»
        const left = [...new Set(items)].filter((s) => (again.has(s) || (!known.has(s) && !tried.has(s))) && needsService(s, source, named, leftLang(text, lang)));
        // По ходу игры: в прогон идут база, места, где игрок уже был (scopeOf), и то, что прогон переводит заново
        // и за что уже платили (запись есть). Остальное ждёт входа игрока (want → widen) в spare. Слова игры — как всегда, первыми
        let scope = null;
        let scopeKeys = [];
        if (play) {
            const pool = new Set(left);
            const seen = await this.seenOf(id);
            const sc = this.scopeOf(text, { maps: seen.maps, parts: seen.parts, need: (k) => pool.has(k) });
            const paid = again.size ? await this.storedOf([...again], lang) : new Set();
            scopeKeys = [...sc.keys];
            scope = new Set([...sc.keys, ...sc.lines, ...[...again].filter((k) => paid.has(k))]);
        }
        // Слова игры — первыми и по видам, каждый вид отдельными пачками (с подсказкой DeepL): их перевод идёт в
        // глоссарий для всего остального. Строки-слова (имя героя, предмет) — это же строки игры; слова не из строк
        // (катакана из реплик, говорящие, корни серий) — отдельно, в таблицу строк не пишутся, только закрепляются
        const pins = new Map();         // слова, закреплённые в этом прогоне: на случай, когда хранилище слов не отвечает
        const decided = await this.knownWords(id, lang, text, known, pins);
        const kindOf = new Map();
        const loose = new Set();
        const leftSet = new Set(left);
        const spreadSet = new Set();     // строки не вышедших реплик, что уже пошли в очередь по одной
        // Слово — строка игры, если оно есть среди строк (в том числе внутри реплик целиком)
        const allSet = new Set([...text.strings, ...text.display]);
        const rank = (k) => (WORD_KINDS.includes(k) ? WORD_KINDS.indexOf(k) : WORD_KINDS.length);
        const cands = (text.terms || (text.names || []).map((src) => ({ src, kind: 'name' }))).slice().sort((a, b) => rank(a.kind) - rank(b.kind));
        // Имена игры — первый шаг волны слов у нейросети (nameWave)
        const nameSet = nameWave(cands);
        const lineWords = [];
        const looseWords = [];
        // Слово не из строк, на которое служба уже ответила пусто, повторно не шлём (лимит не резиновый); «перевести
        // заново» всей игры пробует снова
        const triedWords = redo === 'all' ? new Set() : await this.failedOf(cands.map((c) => c.src), lang);
        for (const c of cands) {
            if (kindOf.has(c.src)) continue;
            if (leftSet.has(c.src)) { kindOf.set(c.src, c.kind); lineWords.push(c.src); continue; }
            // Закреплённое уже есть (набором, библиотекой, правкой, прошлым прогоном) или человек сказал «не закреплять»
            // «Перевести заново» выбранных строк слов не затрагивает (так же считает estimate)
            if ((redo && redo !== 'all') || allSet.has(c.src) || decided.has(c.src) || triedWords.has(c.src) || !needsService(c.src, source, named, leftLang(text, lang))) continue;
            kindOf.set(c.src, c.kind);
            loose.add(c.src);
            looseWords.push(c.src);
        }
        if (scope) for (const w of lineWords) scope.add(w);
        const todo = [...lineWords, ...looseWords, ...left.filter((s) => !kindOf.has(s) && (!scope || scope.has(s)))];
        const spare = play ? new Set(left.filter((s) => !kindOf.has(s) && !scope.has(s))) : null;
        // Реплика целиком весит столько, сколько в ней строк: ход и «готово» считаются строками игры (по ходу игры — строками
        // того, что входит в прогон)
        const weight = (s) => text.units.get(s)?.n || text.joins?.get(s)?.n || 1;
        const linesTodo = todo.reduce((n, s) => n + (loose.has(s) ? 0 : weight(s)), 0);
        const lineCount = play ? [...new Set([...scopeKeys, ...lineWords])].reduce((n, s) => n + weight(s), 0) : text.lineTotal;
        let glossary = null;
        let glossaryTried = false;
        let composedOut = false;         // строки, собранные из слов игры, уже убраны из очереди (composable)
        let contextOff = false;          // DeepL отказал на подсказку или «ты/вы» (context, formality) — дальше без них
        // Второй заход куска; у продолжения прерванного прогона — и те, что ждали его там (back)
        const tagged = new Set(back.tagged);   // шаблоны, у которых числа не вернулись: второй раз — с метками
        const flat = new Set(back.flat);       // строки, у которых парная метка (цвет, окно имени) не вышла: второй раз — плоскими
        const noGloss = new Set(back.noGloss); // куски, что с глоссарием вышли японскими или с «deepl.internal»: второй раз — без него
        const byLines = new Set(back.lines);   // реплики, что не вышли и пошли по строкам: целиком в продолжении не идут
        // Пара окон (text.joins) — одним куском на месте первого окна (pairUp); не вышла раньше (byLines) — по окнам. Вес пары — сумма
        // весов окон: ход не меняется
        todo.splice(0, todo.length, ...pairUp(todo, text.joins, (k) => kindOf.has(k) || byLines.has(k)));
        // Строки реплики, что не вышла целиком (ответ зациклился, не поделился на строки) и пошла по одной, — с подсказкой этой
        // реплики: кто говорит и её текст («Message:»), как у реплики по строкам (notesOf). У строки внутри тела своей подсказки нет,
        // и DeepL переводил обрывок вслепую: «Oh”hhh～～～» → «О, это так вкусно.» (Fallow Hearth). Так же — строки
        // реплик, что не вышли раньше (отметка failed, workOf) или в прерванном прогоне (back.lines)
        const lineNotes = new Map();
        const spreadNote = (key, u) => {
            const note = { ...text.notes?.lines.get(key), message: messageText(u.lines) };
            for (const l of unitLines(u)) if (!lineNotes.has(l)) lineNotes.set(l, note);
        };
        for (const [k, u] of text.units) if (tried.has(k) || byLines.has(k)) spreadNote(k, u);
        // Кусок для planRequests: тело реплики — со строками; что о строке знаем (notesOf) и как слать её во второй раз
        const unitOf = (s) => {
            const u = text.units.get(s) || text.joins?.get(s);
            return {
                src: s, kind: kindOf.get(s) || '', ...(u ? { lines: u.lines, soft: u.soft } : {}), note: lineNotes.get(s) || noteOf(text, s),
                flat: flat.has(s), tagged: tagged.has(s), noGlossary: noGloss.has(s),
            };
        };
        // Слова игры на сейчас: решённые до прогона и переведённые в нём — имена для окна имени, подсказки и чистки ответа
        const wordsNow = () => {
            const w = new Map(decided);
            for (const [s, t] of pins) if (!w.get(s)?.text) w.set(s, { text: t, kind: kindOf.get(s) || 'word', gender: w.get(s)?.gender || '' });
            return w;
        };
        const namesOf = (w) => new Map([...w].filter(([, x]) => x.text && ['name', 'speaker', 'form'].includes(x.kind)).map(([s, x]) => [s, x.text]));
        // Нейросеть: к именам для запроса слов — решённые имена волны (nameWave), что не вошли в них (glossaryEntries берёт только имена
        // людей): катакана семьи (タレナ) и подписи с ролью (タレナ領兵). В запрос из них идут только те, что есть в его словах (llm.js)
        const waveNames = (names, w) => {
            const have = new Set(names.map(([a]) => a));
            const more = [...w].filter(([src, x]) => nameSet.has(src) && !have.has(src) && x?.text?.trim() && x.text.trim() !== src
                && [...src].length >= 2 && !/[\t\r\n\\<>]/.test(src + x.text)).map(([src, x]) => [src, x.text.trim()]);
            return [...names, ...more];
        };
        const style = (await this.styleOf(id)).honorifics;
        // Пока разбирали, перевод могли выключить или поставить на паузу (stop у прежней записи). Между этим и this.current = job
        // ожиданий нет (прежний прогон, prev, прочитан выше) — пауза, нажатая в это время, не потеряется
        const stopped = this.current?.id === id && this.current.lang === lang && this.current.stop;
        // spent — знаки, что взяла каждая служба в этом прогоне; used — какие службы переводили пачки; wanted — карты, что игра
        // попросила по ходу (want), в том числе пока игра разбиралась; retried — сколько кусков ушло второй раз (плоскими метками,
        // без глоссария, по строкам): из них лишние знаки сверх цены в вопросе
        // play — по ходу игры; yield — уступает очереди после волны (yieldTo; carry — с каким заданием продолжит); idle — сделал
        // своё и ждёт новых карт; wake — разбудить его. Карты, что игра попросила, пока прогон ждал в очереди (pendingWants), — тоже
        const early = this.pendingWants.get(id) || [];
        this.pendingWants.delete(id);
        const job = {
            id, lang, done: Math.max(0, lineCount - linesTodo), total: lineCount, failed: 0, engine: '', stop: stopped,
            spent: resumed ? { ...(prev.spent || {}) } : {}, cost: resumed && prev.cost && typeof prev.cost === 'object' ? JSON.parse(JSON.stringify(prev.cost)) : {}, used: new Set(), wanted: [...new Set([...((this.current?.id === id && this.current.wanted) || []), ...early])],
            retried: resumed ? Number(prev.retried) || 0 : 0,
            play, yield: !!(this.current?.id === id && this.current.yield), canYield: !redo || !!carry, carry, idle: false, wake: null,
        };
        this.current = job;
        // «То, что сделал Microsoft» переводит только служба лучше него (по порядку настроек): иначе знаки уйдут на тот же перевод
        const notBetter = (e) => asked.engines.some((r) => !this.better(e, r, lang));
        let outcome = null;              // чем кончился прогон: { state, error, resumeAt? }
        await save({ state: 'running', done: job.done, total: job.total, failed: 0, error: '' });
        let i = 0;
        let plan = [];                   // собранные запросы, ещё не отправленные: для одной службы (planned) и одних настроек
        // Что из повторов ещё ждёт второго захода (в очереди или в собранных запросах) и какие реплики пошли по строкам — в
        // итог прогона (tl_run_<игра>, retry): после паузы, лимита или сбоя продолжение пошлёт их сразу второй формой
        const retryOf = () => {
            const queued = new Set([...todo.slice(i), ...plan.flatMap((r) => r.items.map((x) => x.src))]);
            const keep = (set) => [...set].filter((s) => queued.has(s)).slice(0, RETRY_MAX);
            return { flat: keep(flat), noGloss: keep(noGloss), tagged: keep(tagged), lines: [...byLines].slice(-RETRY_MAX) };
        };
        const openRun = () => ({ spent: job.spent, cost: job.cost, namesFixed: null, resumeAt: null, redo: carry, lang, open: true, retried: job.retried, retry: retryOf() });
        // Токены и $ нейросети (out.cost у ответа, e.cost у ошибки: запросы до неё оплачены) — в итог прогона, «потрачено» в окне
        const pay = (engine, x) => {
            if (!x?.usage) return;
            const c = job.cost[engine] || (job.cost[engine] = { usd: 0, prompt: 0, completion: 0, cached: 0 });
            for (const k of ['prompt', 'completion', 'cached']) c[k] += x.usage[k] || 0;
            c.usd = Number.isFinite(x.cost) && c.usd !== null ? c.usd + x.cost : null;
        };
        await this.saveRun(id, openRun());
        try {
            let fails = 0;
            let planned = '';
            let width = Math.max(1, this.parallel || 1);   // сколько запросов DeepL сразу; служба «занята» — вдвое меньше
            // Что из собранного не ушло (сменилась служба, отказ на подсказку или глоссарий) — назад в очередь, на то же место
            const unplan = () => { todo.splice(i, 0, ...plan.flatMap((r) => r.items.map((x) => x.src))); plan = []; };
            // Игра попросила карты (want): их строки, строки соседних по переходам карт и вызванных общих событий (и дальше по
            // цепочке вызовов) — сразу после слов игры. Слова остаются первыми: из них глоссарий и имена
            const bringForward = (names) => {
                const hot = new Set();
                const add = (part) => {
                    for (const k of this.partKeys(text, part)) {
                        hot.add(k);
                        for (const l of text.units.get(k)?.lines || []) hot.add(l);   // тело, что не далось целиком, идёт строками
                    }
                };
                const calls = [];
                for (const n of names) {
                    add(n);
                    for (const m of text.links?.get(n)?.maps || []) add(m);
                    calls.push(...(text.links?.get(n)?.commons || []));
                }
                const seen = new Set();
                while (calls.length) {
                    const c = calls.shift();
                    if (seen.has(c)) continue;
                    seen.add(c);
                    add(`CE${c}`);
                    calls.push(...(text.links?.get(`CE${c}`)?.commons || []));
                }
                for (const [pair, j] of text.joins || []) if (j.keys.some((k) => hot.has(k))) hot.add(pair);
                const rest = todo.slice(i);
                const first = rest.filter((s) => !kindOf.has(s) && hot.has(s));
                if (!first.length) return;
                const order = [...rest.filter((s) => kindOf.has(s)), ...first, ...rest.filter((s) => !kindOf.has(s) && !hot.has(s))];
                todo.length = i;
                for (const s of order) todo.push(s);
            };
            // По ходу игры игрок вошёл на карту или в часть: её ключи (scopeOf с want — сама, вызовы, соседи) встают сразу за словами
            // игры; чего в прогоне ещё не было (spare), добавляется в него, и ход считается уже с ним. Порядок — как у want: сама карта,
            // её общие события, соседи. Пара окон — одним куском, если оба окна пришли вместе
            const pairOf = new Map();
            for (const [pair, j] of text.joins || []) for (const k of j.keys) pairOf.set(k, pair);
            const widen = (names) => {
                const rest = todo.slice(i);
                const queued = new Set(rest);
                const need = (k) => spare.has(k) || queued.has(k);
                const order = [];
                for (const n of names) {
                    const sc = this.scopeOf(text, { want: n, need });
                    for (const k of sc.keys) {
                        if (!scope.has(k)) {
                            scope.add(k);
                            job.total += weight(k);
                            if (!need(k)) job.done += weight(k);
                        }
                        order.push(k);
                    }
                    for (const l of sc.lines) { scope.add(l); order.push(l); }
                }
                const fresh = [...new Set(order.filter((k) => spare.has(k)))];
                fresh.forEach((k) => spare.delete(k));
                const pool = new Set([...rest, ...pairUp(fresh, text.joins, (k) => kindOf.has(k) || byLines.has(k))]);
                const hot = new Set();
                for (const k of order) {
                    const s = pool.has(pairOf.get(k)) ? pairOf.get(k) : k;
                    if (pool.has(s) && !kindOf.has(s)) hot.add(s);
                }
                if (!hot.size) return;
                todo.length = i;
                for (const s of rest) if (kindOf.has(s)) todo.push(s);
                for (const s of hot) todo.push(s);
                for (const s of rest) if (!kindOf.has(s) && !hot.has(s)) todo.push(s);
            };
            // Что ещё ждёт перевода в этом прогоне: в очереди, в собранных запросах и в ушедших (inflight) — для тех, кто ждёт части
            // (ready, settle). Пара окон — и ключами своих окон
            let inflight = [];
            job.pending = () => {
                const out = new Set();
                const put = (s) => { out.add(s); for (const k of text.joins?.get(s)?.keys || []) out.add(k); };
                for (let k = i; k < todo.length; k++) put(todo[k]);
                for (const r of plan) for (const x of r.items) put(x.src);
                for (const s of inflight) put(s);
                for (const s of rushing || []) put(s);
                for (const x of rushQ) x.keys.forEach(put);
                return out;
            };
            // Первые реплики части, что ждёт игрок (playWant с rush), — отдельным запросом сразу, мимо волны: новая часть больше не
            // ждёт конца уже ушедшей волны (у нейросети — 2–9 с). Не больше одной такой отправки на игру; её ключи убраны из очереди
            // и собранного (волна их второй раз не пошлёт) и стоят в job.pending — кто ждёт, ждёт и их. Учёт и запись — те же (take).
            // Не вышел — что не переведено, назад в начало очереди, к волне с её разбором сбоев
            const rushQ = this.rushWants.get(id) || [];
            this.rushWants.delete(id);
            let rushing = null;
            let rushP = null;
            let rushNow = null;          // rushOut со службой и take этого хода: ход ставит его перед отправкой волны
            job.rush = (x) => { rushQ.push(x); rushNow?.(); };
            const rushOut = (engine, take, optsOf) => {
                while (!rushing && rushQ.length && !job.stop) {
                    const { name, keys: wanted } = rushQ.shift();
                    // Часть ещё не в ходе прогона (want примет её позже) — принять сейчас, как примет want
                    if (play) widen([name]);
                    const queued = new Set(todo.slice(i));
                    const planned = new Set(plan.flatMap((r) => r.items.map((x) => x.src)));
                    const there = (k) => queued.has(k) || planned.has(k);
                    // Окно пары — парой, как она стоит в очереди; слова игры — своей волной
                    const keys = [...new Set(wanted.map((k) => (there(pairOf.get(k)) ? pairOf.get(k) : k)))].filter((k) => there(k) && !kindOf.has(k));
                    if (!keys.length) continue;
                    if (keys.some((k) => planned.has(k))) unplan();
                    const out = new Set(keys);
                    const rest = todo.slice(i).filter((x) => !out.has(x));
                    todo.length = i;
                    for (const x of rest) todo.push(x);
                    const made = planRequests(keys.map(unitOf), lang, wordsNow(), { engine, glossary: !!glossary, contextOff, game: text.notes, style, named, source });
                    if (made.local.length) todo.splice(i, 0, ...made.local.map((x) => x.src));
                    if (!made.requests.length) continue;
                    // У нейросети это один запрос; у DeepL подсказка у каждой реплики своя — несколько маленьких, разом
                    const reqs = made.requests.map((r) => (engine === 'llm' ? { ...r, names: made.glossary, words: false, think: false } : r));
                    rushing = new Set(reqs.flatMap((r) => r.items.map((x) => x.src)));
                    // Записан запрос — кто ждал его реплик, дальше, не дожидаясь соседних
                    const landed = (req) => { for (const x of req.items) rushing?.delete(x.src); this.settle(id); };
                    rushP = Promise.all(reqs.map((req) => this.send(engine, req.items.map((x) => x.src), req.texts, lang, optsOf(req)).then((got) => take(req, got), async (e) => {
                        // Нейросеть успела часть кусков (e.done): они оплачены — в словарь, остальные — к волне
                        const has = (k) => Array.isArray(e?.done) && e.done[k] !== undefined;
                        const pick = (yes) => ({ ...req, items: req.items.filter((_, k) => has(k) === yes), texts: req.texts.filter((_, k) => has(k) === yes) });
                        const ready = pick(true);
                        if (ready.items.length) {
                            const got = Object.assign(e.done.filter((v) => v !== undefined), { charged: ready.items.reduce((n, y) => n + y.src.length, 0) });
                            await this.addUsage(engine, got.charged);
                            await take(ready, got);
                        }
                        pay(engine, e);
                        const left = pick(false).items.map((x) => x.src);
                        if (left.length) { todo.splice(i, 0, ...left); job.wake?.(); }
                        console.warn(`[Перевод] ${id}: первые реплики части — ${e.message}; дальше с волной`);
                    }).finally(() => landed(req)))).catch((e) => console.warn(`[Перевод] ${id}: первые реплики части не записаны — ${e.message}`)).finally(() => {
                        rushing = null;
                        rushP = null;
                        this.settle(id);
                        rushNow?.();
                    });
                }
            };
            // Пауза перед повтором — с проверкой «пауза», чтобы кнопка не ждала две минуты
            const nap = async (ms) => {
                const end = Date.now() + ms;
                while (!job.stop && Date.now() < end) await new Promise((r) => setTimeout(r, Math.min(1000, end - Date.now())));
            };
            // Короткие формы названий (shortPass) — когда база переведена: по ходу игры — как только прогон сделал своё, вся игра — в
            // конце. Раз за прогон; их $ и токены — в «потрачено» этого прогона. Не вышло — названия остаются полными, перевод идёт дальше
            const shorten = async () => {
                if (job.short || outcome || job.stop) return;
                job.short = true;
                try {
                    const out = await this.shortPass(id, lang, text, job.engine);
                    if (!out) return;
                    job.spent.llm = (job.spent.llm || 0) + (out.charged || 0);
                    pay('llm', out);
                    // Прогон ждёт карт — «потрачено» в окне игры сразу, а не через idleMs
                    if (job.idle) { await this.saveRun(id, openRun()); this.onChange(id); }
                } catch (e) {
                    pay('llm', e);
                    if (e instanceof QuotaError) await this.markExhausted('llm', now()).catch(() => {});
                    console.warn(`[Перевод] ${id}: короткие формы названий не вышли — ${e.message}`);
                }
            };
            // По ходу игры своё сделано — тот же прогон ждёт новых карт (без нового разбора, с тем же глоссарием) не дольше idleMs;
            // в базе он тем временем «готово». Другая игра в очереди, пауза, выключили — конец сразу. true — игра попросила новое
            const idle = async () => {
                if (!play || outcome || job.stop || job.yield || this.queue.length) return false;
                job.idle = true;
                await save({ state: 'done', done: job.done, total: job.total, failed: job.failed });
                await this.saveRun(id, openRun());
                this.settle(id);
                this.onChange(id);
                // Кто ждал своей части, уже дождался (settle): названия — пока прогон ждёт новых карт
                await shorten();
                await new Promise((resolve) => {
                    const timer = setTimeout(resolve, this.playOpts.idleMs);
                    timer.unref?.();
                    job.wake = () => { clearTimeout(timer); resolve(); };
                    if (job.wanted.length || job.stop || this.queue.length || i < todo.length) job.wake();
                });
                job.wake = null;
                job.idle = false;
                // Новое — карты, что попросила игра, или первые реплики части, что вернулись в очередь (rushOut не вышел)
                if (job.stop || (!job.wanted.length && i >= todo.length)) return false;
                await save({ state: 'running' });
                this.onChange(id);
                return true;
            };
            while ((plan.length || i < todo.length || job.wanted.length || await idle()) && !job.stop && !job.yield) {
                this.settle(id);
                const engine = await this.pickEngine(lang);
                if (!engine) {
                    outcome = { state: 'error', error: this.availableEngines().length ? 'quota' : 'no-engine' };
                    break;
                }
                // «Перевести заново то, что сделал Microsoft», а DeepL снова кончился — встаём с лимитом: продолжит сам (revive), когда
                // DeepL вернётся, а сделанное Microsoft пока остаётся на экране
                if (notBetter(engine)) {
                    outcome = { state: 'error', error: 'quota' };
                    break;
                }
                job.engine = engine;
                if (plan.length && planned !== engine) unplan();
                if (job.wanted.length) {
                    unplan();
                    const names = job.wanted.splice(0);
                    if (play) widen(names); else bringForward(names);
                    this.settle(id);
                }
                if (!plan.length) {
                    if (i >= todo.length) continue;
                    // Слова игры и строки — разными заходами: из перевода слов — глоссарий, имена в окне имени и подсказке
                    const words = kindOf.has(todo[i]);
                    // Слова переведены — строки, что теперь собираются из них («\C[17]ポーション\C[0]を手に入れた！» по шаблону набора,
                    // слово в украшениях), службе не нужны: их покажет словарь (assemble). До пачек слов перевода слов ещё не было
                    if (!words && !composedOut) {
                        composedOut = true;
                        // По ходу игры — и то, что ждёт входа игрока (spare): потом его не придётся проверять на каждом входе
                        const queued = todo.slice(i).filter((s) => !kindOf.has(s));
                        const free = await this.composable(id, lang, text, spare ? [...queued, ...spare] : queued);
                        if (spare) for (const s of free) spare.delete(s);
                        if (queued.some((s) => free.has(s))) {
                            const rest = todo.slice(i).filter((s) => !free.has(s));
                            todo.length = i;
                            for (const s of rest) todo.push(s);
                            job.done = Math.min(job.total, job.done + queued.filter((s) => free.has(s)).reduce((n, s) => n + weight(s), 0));
                            continue;
                        }
                    }
                    // Слова переведены — глоссарий DeepL из них (один раз; не вышел — без него)
                    if (!words && engine === 'deepl' && source && !glossaryTried) {
                        glossaryTried = true;
                        glossary = await this.makeGlossary(id, text, lang, source, pins).catch((e) => {
                            console.warn(`[Перевод] ${id}: ${e.message} — дальше без глоссария`);
                            return null;
                        });
                    }
                    // Собираем не всю игру сразу, а кусок очереди: одинаковые подсказки — в один запрос, а порядок очереди почти тот же
                    let end = i;
                    while (end < todo.length && end - i < PLAN_WINDOW && kindOf.has(todo[end]) === words) end++;
                    // Нейросеть: волна слов — в два шага. Сначала имена (nameWave) — с «размышлением» и пачкой побольше (LLM_WORDS): все имена
                    // волны встают в начало слов, и остальные слова собираются, только когда имена переведены. Потом остальные — без
                    // размышления, пачками строк, и в подсказке у них уже решённые имена: составное слово и упоминание пишут имя так же
                    const byLlm = engine === 'llm';
                    let think = false;
                    if (byLlm && words) {
                        let last = i;
                        while (last < todo.length && kindOf.has(todo[last])) last++;
                        const run = todo.slice(i, last);
                        const first = run.filter((s) => nameSet.has(s));
                        if (first.length) {
                            todo.splice(i, run.length, ...first, ...run.filter((s) => !nameSet.has(s)));
                            end = i + Math.min(first.length, PLAN_WINDOW);
                            think = true;
                        }
                    }
                    const wordsAt = wordsNow();
                    // Подписи картинок английской игры — с переводом её слов меню (System переведён первым: он в начале очереди)
                    const menu = todo.slice(i, end).map((s) => noteOf(text, s)?.menu).find(Boolean);
                    const vocab = menu ? await this.menuVocab(lang, menu) : '';
                    const made = planRequests(todo.slice(i, end).map(unitOf), lang, wordsAt, {
                        engine, glossary: !!glossary, contextOff, game: text.notes, style, named, source, vocab, ...(think ? { limit: LLM_WORDS } : {}),
                    });
                    i = end;
                    // Остальным словам — и решённые имена волны (waveNames); пачке имён — перед отправкой (optsOf): вторая пачка и половины
                    // после таймаута уходят после первой и видят её имена
                    const names = byLlm && words && !think ? waveNames(made.glossary, wordsAt) : made.glossary;
                    plan = byLlm ? made.requests.map((r) => ({ ...r, names, words, think })) : made.requests;
                    planned = engine;
                    // Без службы: окно имени без текста после него, строка из одних звуков
                    if (made.local.length) {
                        await this.writeMany(`INSERT INTO translations (src, lang, text, engine, origin, at) VALUES (?, ?, ?, 'local', 'machine', ?)
                            ON CONFLICT(src, lang) DO UPDATE SET text = excluded.text, engine = excluded.engine, origin = 'machine', at = excluded.at
                            WHERE translations.origin IN ('machine', 'failed')`, made.local.map((x) => [x.src, lang, x.text, now()]));
                        this.wrote(lang, made.local.map((x) => x.src));
                        job.done = Math.min(job.total, job.done + made.local.reduce((n, x) => n + weight(x.src), 0));
                        await save({ done: job.done });
                    }
                    if (!plan.length) continue;
                }
                // Запросы DeepL мелкие (подсказка у каждой реплики своя, в запросе часто одна-две строки): по одному перевод шёл в 6–14 раз
                // дольше прежнего (Hollow Spire ≈ 35 минут). Поэтому до parallel запросов уходят сразу, а ответы
                // разбираются по порядку. Служба ответила «занята» (429, 5xx) — дальше в этом прогоне вдвое меньше, до одного. Другие
                // службы — по одному, как раньше: у них запрос — до 100 строк
                // Нейросети — куски с подсказками, имена игры, обращения; «размышление» — только у имён волны слов. До
                // LLM_PARALLEL запросов сразу: пачка у неё — секунды, а не доли секунды, как у DeepL; остальные слова — до LLM_WORDS_PARALLEL.
                // Пачки имён (больше LLM_WORDS имён, половины после таймаута) — по одной, и в подсказке у каждой — имена, решённые до неё:
                // сразу две решали бы написание каждая сама (セイベル «Сейбл» и «Сейбел»)
                const optsOf = (r) => {
                    // Язык оригинала не японский и не китайский (sourceOf: null) — английская игра
                    if (engine === 'llm') return { ...this.llmTuning, items: r.items, names: r.think ? waveNames(r.names, wordsNow()) : r.names, style, thinking: !!r.think, source: source || (leftLang(text, lang) ? 'Chinese or Japanese' : 'en') };
                    const o = { ...(r.glossary ? { glossary, source } : {}), ...(r.context ? { context: r.context } : {}), ...(r.formality ? { formality: r.formality } : {}) };
                    return Object.keys(o).length ? o : null;
                };
                // Ответ на запрос — в словарь: строки, второй заход кусков, закреплённые слова, ход перевода
                const take = async (req, out) => {
                    const batch = req.items.map((x) => x.src);
                    job.used.add(engine);
                    job.spent[engine] = (job.spent[engine] || 0) + (out.charged || 0);
                    pay(engine, out);
                    const rows = [];
                    const failed = [];
                    const pinRows = [];
                    const names = namesOf(wordsNow());
                    let retriedW = 0;       // вес строк, что пошли на второй заход (в счёт хода ещё не идут)
                    let spread = 0;         // строки тел, что не вышли и пошли по одной: каждая посчитает себя сама, позже
                    const requeue = [];     // второй заход кусков этой пачки и строки не вышедших реплик — сразу за ней
                    batch.forEach((src, k) => {
                        const u = text.units.get(src) || text.joins?.get(src);
                        const p = req.items[k];
                        // Реплика: ответ делится обратно ровно на N строк; не сошлось число жёстких кусков — как потерянный код
                        let restored = readAnswer(p, out[k], u);
                        // Числа шаблона потерялись или парная метка (цвет, окно имени) пришла пустой, потерялась или
                        // вышла наружу — ещё раз этой же строкой, но с метками попроще
                        const paired = Object.keys(p.pairs).length > 0;
                        const resend = () => {
                            requeue.push(src);
                            job.retried++;
                            if (!loose.has(src)) retriedW += weight(src);
                        };
                        if (restored === null && (p.nt || paired)) {
                            if (p.nt) tagged.add(src);
                            if (paired) flat.add(src);
                            resend();
                            return;
                        }
                        // С глоссарием DeepL иногда оставляет кусок японским или вставляет «deepl.internal…» — этот кусок ещё раз без него
                        if (restored !== null && req.glossary && (CJK_LINE.test(plainOf(restored)) || /deepl\.internal/i.test(String(out[k] ?? '')))) {
                            noGloss.add(src);
                            resend();
                            return;
                        }
                        // Цвет вернулся, но на другом слове («\C[4]и\C[0] силой полёта»; polish.colourShifted) — этот кусок
                        // ещё раз плоскими метками, один раз: второй ответ берём как есть
                        if (restored !== null && paired && !flat.has(src) && polishing.colourShifted?.(src, restored)) {
                            flat.add(src);
                            resend();
                            return;
                        }
                        // Ответ зациклился (слог сотни раз, ответ в разы длиннее оригинала) — не перевод: у строки-звука — своя
                        // таблица, остальное — как не вышедшее
                        if (restored !== null && sounds().looped(src, restored)) restored = u ? null : sounds().soundOf(src, lang, named) ?? null;
                        // Пара окон: перевод делится по окнам и ложится под ключ каждого (чистка — у каждого своя). Не делится — как не вышедшая
                        if (restored !== null && u?.keys) {
                            const parts = joinParts(restored, u);
                            if (parts) {
                                u.keys.forEach((key, n) => rows.push([key, lang, polish(parts[n], key, lang, names, style ? { honorifics: style } : undefined), engine, now()]));
                                return;
                            }
                            restored = null;
                        }
                        if (restored !== null && restored.trim()) restored = polish(restored, src, lang, names, style ? { honorifics: style } : undefined);
                        // Коды потерялись или перевод пустой — строка остаётся оригинальной: лучше по-японски, чем сломанной.
                        // Слово не из строки тоже получает отметку «failed» (иначе каждый запуск слал бы его снова), но в счёт
                        // строк игры не идёт
                        // Остались одни коды, имя между ними пропало («\C[9]\C[0]:») — такой перевод хуже оригинала: как не вышедший
                        if (restored !== null && lostText(src, restored)) restored = null;
                        if (restored === null || !restored.trim()) {
                            // Реплика не вышла (ни с парными метками, ни плоскими): отметка 'failed' на ней, а её строки, которых ещё
                            // нет в словаре, идут в эту же очередь по одной — как до реплик целиком. Отметки на строках остаются
                            // видимыми и после обрыва прогона (workOf разбирает такое тело на строки). Строка, что и так в очереди
                            // этого прогона (отдельным окном «はい。» или из другой не вышедшей реплики), второй раз не идёт: знаки платные
                            // Пара окон не вышла — окна идут по одному (их ключи из очереди убраны при сборке пары); отметки на паре нет
                            if (u?.keys) {
                                requeue.push(...u.keys);
                                byLines.add(src);
                                spread += u.keys.reduce((n, key) => n + weight(key), 0);
                                job.retried += u.keys.length;
                                return;
                            }
                            if (u) {
                                const rest = unitLines(u).filter((l) => !known.has(l) && !tried.has(l) && !leftSet.has(l) && !spreadSet.has(l) && needsService(l, source, named, leftLang(text, lang)));
                                rest.forEach((l) => spreadSet.add(l));
                                spreadNote(src, u);
                                requeue.push(...rest);
                                byLines.add(src);
                                spread += rest.length;
                                job.retried += rest.length;
                                failed.push([src, lang, '', engine, now()]);
                                return;
                            }
                            if (!loose.has(src)) job.failed++;
                            failed.push([src, lang, '', engine, now()]);
                            return;
                        }
                        if (!loose.has(src)) rows.push([src, lang, restored, engine, now()]);
                        // Служба не тронула имя, место или врага (японское осталось японским) — это не перевод: не закрепляем,
                        // иначе оригинал уйдёт в глоссарий DeepL и в собранные строки. Катакана-предмет «Orc» так и закрепляется
                        const untouched = loose.has(src) && restored.trim() === src && ['name', 'speaker', 'place', 'enemy'].includes(kindOf.get(src));
                        // Отметка failed — чтобы обычный запуск не слал его снова (знаки платные); «Перевести заново» всю игру пробует ещё раз
                        if (untouched) failed.push([src, lang, '', engine, now()]);
                        if (kindOf.has(src) && !untouched) {
                            pins.set(src, restored);
                            pinRows.push({ src, text: restored, kind: kindOf.get(src), same: loose.has(src) });
                        }
                    });
                    // Нейросеть: слово пишет решённое имя иначе — правило sameName (sameNames), до записи в словарь, в слова игры и в имена
                    // для следующих пачек и строк
                    if (engine === 'llm' && req.words && pinRows.length) {
                        const fixed = sameNames(pinRows, wordsNow(), nameSet, lang);
                        for (const x of pinRows) {
                            const t = fixed.get(x.src);
                            if (!t || t === x.text) continue;
                            x.text = t;
                            pins.set(x.src, t);
                            for (const r of rows) if (r[0] === x.src) r[2] = t;
                        }
                    }
                    // Повтор — сразу за этой пачкой, до остального собранного (окно сборки — до PLAN_WINDOW кусков): в конце очереди его
                    // отрезали пауза или лимит, и первый, провальный заход оплачивался зря (Copper Field: 32 реплики)
                    if (requeue.length) {
                        unplan();
                        todo.splice(i, 0, ...requeue);
                    }
                    if (failed.length) {
                        await this.writeMany(`INSERT INTO translations (src, lang, text, engine, origin, at) VALUES (?, ?, ?, ?, 'failed', ?)
                            ON CONFLICT(src, lang) DO NOTHING`, failed);
                    }
                    await this.writeMany(`INSERT INTO translations (src, lang, text, engine, origin, at) VALUES (?, ?, ?, ?, 'machine', ?)
                        ON CONFLICT(src, lang) DO UPDATE SET text = excluded.text, engine = excluded.engine, origin = 'machine', at = excluded.at
                        WHERE translations.origin IN ('machine', 'failed')`, rows);
                    // Первый перевод слова закрепляется (origin auto): следующие фразы и игры берут его, а не новый вариант
                    // службы. Закрепить не вышло — не страшно, слово останется в словаре строкой
                    if (pinRows.length) {
                        try { await this.words?.pinAuto?.(id, lang, pinRows); } catch (e) { console.warn(`[Перевод] ${id}: слова не закреплены — ${e.message}`); }
                    }
                    // Словари этого языка допишут записанное сами (wrote, catchUp): сборка целиком — 0,5 с у большой игры
                    this.wrote(lang, [...failed.map((r) => r[0]), ...rows.map((r) => r[0])]);
                    job.done = Math.min(job.total, job.done + batch.reduce((n, x) => n + (loose.has(x) ? 0 : weight(x)), 0) - retriedW - spread);
                    await save({ done: job.done, failed: job.failed, engine });
                    // Повторы — и в итог прогона сразу: процесс могут перезапустить посреди прогона, и finally тогда не дойдёт до endRun
                    if (requeue.length) await this.saveRun(id, openRun());
                };
                // Первые реплики частей, что ждёт игрок, — до волны и пока она идёт (rushOut). Их ключи ушли из собранного — собрать заново
                rushNow = () => rushOut(engine, take, optsOf);
                rushNow();
                if (!plan.length) { rushNow = null; continue; }
                const wave = plan.splice(0, engine === 'deepl' ? width : engine === 'llm' ? (plan[0].think ? 1 : Math.min(width, plan[0].words ? LLM_WORDS_PARALLEL : LLM_PARALLEL)) : 1);
                inflight = wave.flatMap((r) => r.items.map((x) => x.src));
                const sent = await Promise.all(wave.map((r) => this.send(engine, r.items.map((x) => x.src), r.texts, lang, optsOf(r)).then((out) => ({ req: r, out }), (e) => ({ req: r, e }))));
                rushNow = null;
                for (const x of sent) if (!x.e) await take(x.req, x.out);
                // Нейросеть упала посреди запроса (429, таймаут, кончились деньги), а часть кусков уже перевела (e.done): они оплачены —
                // в словарь, а ещё раз (этой службой или следующей) идут только остальные. Иначе пачка из 30 кусков, где не дошёл
                // один повтор, переводилась и оплачивалась заново целиком
                for (const x of sent) {
                    const done = x.e?.done;
                    if (!Array.isArray(done) || !done.some((v) => v !== undefined)) continue;
                    const part = (got) => ({ ...x.req, items: x.req.items.filter((_, k) => (done[k] !== undefined) === got), texts: x.req.texts.filter((_, k) => (done[k] !== undefined) === got) });
                    const ready = part(true);
                    const out = Object.assign(done.filter((v) => v !== undefined), { charged: ready.items.reduce((n, y) => n + y.src.length, 0) });
                    await this.addUsage(engine, out.charged);
                    await take(ready, out);
                    x.req = part(false);
                    // Не вышедших не осталось — запрос прошёл: токены его — в счёт, повторять нечего
                    if (!x.req.items.length) { pay(engine, x.e); x.e = null; }
                }
                for (const x of sent) if (x.e) pay(engine, x.e);
                inflight = sent.filter((x) => x.e).flatMap((x) => x.req.items.map((y) => y.src));
                this.settle(id);
                // Счёт повторов — у запроса во главе волны: не вышедший встаёт первым в следующую, и прошёл он — счёт заново. Ответы
                // соседей его не сбрасывают: иначе запрос, что не выходит никогда, шёл бы с паузой в каждой волне до конца игры
                if (!sent[0].e) fails = 0;
                const bad = sent.filter((x) => x.e);
                if (!bad.length) continue;
                // Не вышедшие — назад в начало собранного, по порядку. Первый идёт обычным разбором сбоя (без подсказки, без глоссария,
                // другая служба, пауза), остальные — за ним
                plan.unshift(...bad.slice(1).map((x) => x.req));
                const { req, e: first } = bad[0];
                const batch = req.items.map((x) => x.src);
                let e = first;
                let out;
                // DeepL отказал (400/403 — не принят) на запрос с подсказкой или «ты/вы»: причина может быть и в тексте куска.
                // Тот же запрос — ещё раз без них. Прошёл — виновата подсказка: дальше без неё, перевод не встаёт. Не прошёл —
                // подсказка ни при чём и остаётся на всю игру, а запрос идёт как обычная ошибка службы. Таймаут, 429 и 5xx —
                // не про подсказку: сразу обычная ошибка
                if ((req.context || req.formality) && !(e instanceof QuotaError) && /ответил (400|403)\b/.test(e.message)) {
                    try {
                        out = await this.send(engine, batch, req.texts, lang, req.glossary ? { glossary, source } : null);
                        console.warn(`[Перевод] ${id}: ${first.message} с подсказкой, без неё прошло — дальше без неё`);
                        contextOff = true;
                        unplan();                             // собранное с подсказкой — заново, уже без неё
                    } catch (next) {
                        e = next;
                    }
                }
                if (out === undefined) {
                    // Этот запрос — ещё раз: этой же службой или следующей. Пачка имён не уложилась в таймаут — дальше пополам: целиком она
                    // снова думала бы столько же, а каждый заход оплачен (ответ, что не дочитали, служба уже посчитала)
                    if (engine === 'llm' && req.think && req.items.length > 1 && failureOf(e) === 'timeout') {
                        const mid = Math.ceil(req.items.length / 2);
                        plan.unshift({ ...req, items: req.items.slice(0, mid), texts: req.texts.slice(0, mid) }, { ...req, items: req.items.slice(mid), texts: req.texts.slice(mid) });
                    } else plan.unshift(req);
                    // DeepL отказал в запросе с глоссарием (не лимит) — дальше без глоссария, перевод не встаёт
                    if (req.glossary && engine === 'deepl' && !(e instanceof QuotaError)) {
                        console.warn(`[Перевод] ${id}: ${e.message} с глоссарием — дальше без него`);
                        await this.glossaries.remove(secret('deepl'), glossary).catch(() => {});
                        glossary = null;
                        unplan();
                        continue;
                    }
                    if (e instanceof QuotaError) {
                        await this.markExhausted(engine, now());
                        console.warn(`[Перевод] ${e.message} — дальше следующая служба`);
                        continue;
                    }
                    // Сеть моргнула или служба занята (таймаут, нет связи, 429, 5xx) — ещё раз через 5, 30 и 120 с, потом стоп, и сам
                    // продолжит через 10 минут. Другая ошибка службы — ещё два раза с первой паузой, потом стоп (сделанное остаётся:
                    // «Продолжить» начнёт с непереведённого)
                    const waits = Array.isArray(this.retryMs) ? this.retryMs : [this.retryMs, this.retryMs, this.retryMs];
                    const passing = !!failureOf(e);
                    if (failureOf(e) === 'busy') width = Math.max(1, width >> 1);
                    if (fails >= (passing ? waits.length : 2)) throw e;
                    console.warn(`[Перевод] ${id}: ${e.message} — ещё раз`);
                    await nap(passing ? waits[fails] : waits[0]);
                    fails++;
                    continue;
                }
                fails = 0;
                await take(req, out);
            }
            // Первые реплики части, что ещё в пути, — дождаться: их запись и учёт — этого прогона
            if (rushP) await rushP;
            if (!job.yield) await shorten();
            if (!outcome) outcome = { state: job.stop ? 'paused' : job.yield ? 'queued' : 'done', error: '' };
            await save({ state: outcome.state, ...(outcome.error ? { error: outcome.error } : {}), done: job.done, total: job.total, failed: job.failed });
            if (outcome.state === 'done' && !tplDone) await this.db().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [tplFlag, '1']).catch(() => {});
            console.log(`[Перевод] ${id} → ${lang}: ${job.done} из ${job.total}${job.failed ? `, не вышло: ${job.failed}` : ''}${job.retried ? `, повторов: ${job.retried}` : ''}${outcome.error ? ` — ${outcome.error}` : ''}`);
        } catch (e) {
            // Сбой связи — кодом (timeout, network, busy), не «23» и не «fetch failed», и сам продолжит через resumeMs
            const passing = failureOf(e);
            outcome = { state: 'error', error: passing || e.code || String(e.message).slice(0, 200), resumeAt: passing ? now() + this.resumeMs : null };
            await save({ state: 'error', error: outcome.error, done: job.done, total: job.total, failed: job.failed });
            throw e;
        } finally {
            this.current = null;
            // По ходу игры уступил очереди, а игра успела попросить карты, которых прогон ещё не взял: их — следующему прогону
            // этой игры (pendingWants), иначе соседей этих карт заранее никто не переведёт
            if (play && job.yield && job.wanted.length) this.pendingWants.set(id, [...new Set([...(this.pendingWants.get(id) || []), ...job.wanted])]);
            // Уступил, и прогон этой игры следующий в очереди — кто ждёт своей карты, дождётся его (срок ожидания у каждого свой)
            if (!(job.yield && this.queue.some((q) => q.id === id))) this.settle(id, true);
            job.retry = retryOf();
            if (glossary) await this.glossaries.remove(secret('deepl'), glossary).catch(() => {});
            await this.endRun(id, lang, job, outcome, carry).catch((e) => console.warn(`[Перевод] ${id}: итог прогона не записан — ${e.message}`));
            this.onChange(id);
        }
    }

    // Конец прогона. Пачки переводила не только DeepL (кончился лимит — дальше Microsoft): у других служб нет глоссария имён, и имя
    // выходит то «Сэйбел», то «Сейбл» — бесплатная правка (fix: написание слов игры, слипание) сразу выравнивает. Итог — в окно игры
    // (status): знаки по службам, сколько строк выровнено, когда продолжит сам
    async endRun(id, lang, job, outcome, carry) {
        let namesFixed = null;
        if ([...job.used].some((e) => e !== 'deepl' && e !== 'llm') && (await this.langOf(id)) === lang) {
            namesFixed = (await this.fix(id).catch((e) => { console.warn(`[Перевод] ${id}: имена не выровнены — ${e.message}`); return null; }))?.fixed ?? null;
            if (namesFixed) console.log(`[Перевод] ${id}: после пачек не от DeepL выровнено строк: ${namesFixed}`);
        }
        const resumeAt = outcome?.resumeAt || null;
        const open = outcome?.state !== 'done';
        await this.saveRun(id, { spent: job.spent, cost: job.cost, namesFixed, resumeAt, redo: outcome?.state === 'error' ? carry : null, lang, open, retried: job.retried, retry: open ? job.retry || null : null });
        if (resumeAt) this.resumeLater(id, lang, resumeAt, carry);
    }

    // Строки из list, что собираются из слов игры без службы (как их соберёт словарь, assemble): целая строка = слово, слово в
    // украшениях, строка по шаблону набора. Реплики целиком не собираются. Слов игры нет — пусто
    async composable(id, lang, text, list) {
        try {
            const dict = await this.dictionary(id, lang, { fresh: true });
            const find = await this.words?.lookup?.(id, lang, text, dict);
            if (!find) return new Set();
            return new Set(list.filter((s) => !text.units.has(s) && !text.joins?.has(s) && (find(s) ?? compose(s, find)) != null));
        } catch (e) {
            return new Set();
        }
    }

    // Запрос — в службу: один запрос, одна оплата (что идёт с глоссарием, а что без него, разделил planRequests). opts — глоссарий
    // (glossary, source), подсказка (context), «ты/вы» (formality); их знает только DeepL. Знаки — в счётчик месяца: сколько
    // взяла служба (DeepL отдаёт billed — без меток кодов и подсказки), иначе — длина строк. Сколько списано — в out.charged
    // (окно игры: «потрачено N знаков»). Отказ или сбой не списывает ничего: повтор пачки — снова одна оплата.
    // $ нейросети — в счётчик месяца (addCost) тоже здесь: сюда сходятся игра, повторы, волна имён и руководства. У ошибки — e.cost:
    // токены запросов до неё оплачены, а этот запрос второй раз не придёт
    async send(engine, batch, texts, lang, opts) {
        let out;
        try {
            out = await this.engines[engine](texts, lang, secret(engine), ...(opts ? [opts] : []));
        } catch (e) {
            await this.spent(engine, e);
            throw e;
        }
        const charged = Number.isFinite(out?.billed) ? out.billed : batch.reduce((n, s) => n + s.length, 0);
        await this.addUsage(engine, charged);
        await this.spent(engine, out);
        return Object.assign(out, { charged });
    }

    // $ нейросети — в счётчик месяца и в журнал расходов (services/spend.js). Идёт игра — её запросы в одной строке (this.run.book,
    // закрывает drain); запрос вне игры (имена, руководства) — своей строкой. Остальные службы $ не знают — только счётчик
    async spent(engine, r) {
        if (engine !== 'llm') return this.addCost(engine, r?.cost);
        const pay = (usd) => this.addCost('llm', usd);
        const cur = this.current;
        const model = llm.llmConfig(secret('llm'))?.model;
        if (!cur) return spend.log({ kind: 'translate', model, pay }, r);
        // Прогон из очереди — книга у run (её закрывает drain); current без run (вызов мимо очереди) — на самом current
        const own = this.run?.id === cur.id ? this.run : cur;
        if (!own.book) {
            const book = spend.tab({ kind: 'translate', game: cur.id, model, pay });
            own.book = book;
            // Цену кнопки спрашиваем там же, где окно игры (estimate): первый запрос не ждёт её, строку закрывают после
            book.estP = this.estimate(cur.id, cur.lang, this.currentRedo ?? null).then((e) => book.set({ est: Array.isArray(e?.cost?.usd) ? e.cost.usd[1] : null }), () => {});
        }
        return own.book.add(r);
    }

    // Строки, которые «перевести заново» отправит в службу. 'all' — все строки игры; реплики «по строкам» идут своими строками
    // (как всегда было: привычная кнопка не меняет раскладку молча); 'whole' — реплики «по строкам» целиком, кроме тех, где
    // хоть одна строка своя (import), и реплики без мягкого переноса, где «Проверка» нашла сломанный код (brokenLines); массив —
    // выбранные (строки игры и реплики); { engine } — что перевела эта служба (столбец engine: «Перевести заново то, что сделал
    // Microsoft»). Свой перевод из файла (import) и стандартные слова (glossary) не трогаем
    async redoSet(strings, lang, redo, id = '') {
        if (!redo) return new Set();
        const mode = redoParts(redo);
        const text = id ? await this.gameText(id) : null;
        const units = text?.units || new Map();
        const meta = id ? await this.metaOf(id, lang) : { built: new Set(), legacy: new Set(), owned: new Set() };
        // Строки внутри реплик выбрать можно (замена слова даёт такие): они переводятся по одной
        const own = new Set([...strings, ...(text?.covered || [])]);
        const wanted = [];
        if (mode.all) for (const s of strings) { if (meta.legacy.has(s)) wanted.push(...unitLines(units.get(s))); else wanted.push(s); }
        const wholes = mode.whole ? strings.filter((s) => meta.legacy.has(s) && !meta.owned.has(s)) : [];
        if (mode.whole && text) wanted.push(...await this.brokenLines(id, lang, text, strings, meta));
        // Строка внутри реплики целиком: на экране тело главнее строки, поэтому переводится тело (платить за строку, которую
        // экран не покажет, незачем). Тело «по строкам» показывает строки — для него строка остаётся строкой
        const outer = new Set(strings);
        const picked = [];
        for (const s of mode.lines.filter((x) => own.has(x))) {
            const bodies = outer.has(s) ? [] : [...units].filter(([k, u]) => !meta.legacy.has(k) && u.lines.includes(s)).map(([k]) => k);
            if (bodies.length) picked.push(...bodies); else picked.push(s);
        }
        wanted.push(...wholes, ...picked);
        // Переведённое этими службами — среди строк, что видит игрок (реплика «по строкам» — своими строками, как у 'all')
        if (mode.engines.length && text) {
            const shown = await this.shownRows(id, lang, text);
            const marks = mode.engines.map(() => '?').join(',');
            for (let i = 0; i < shown.length; i += 500) {
                const part = shown.slice(i, i + 500);
                for (const r of await this.db().all(`SELECT src FROM translations WHERE lang = ? AND origin = 'machine' AND engine IN (${marks}) AND src IN (${part.map(() => '?').join(',')})`, [lang, ...mode.engines, ...part])) wanted.push(r.src);
            }
        }
        const rowsOf = async (list, origins) => {
            const out = new Set();
            for (let i = 0; i < list.length; i += 500) {
                const part = list.slice(i, i + 500);
                for (const r of await this.db().all(`SELECT src FROM translations WHERE lang = ? AND origin IN (${origins}) AND src IN (${part.map(() => '?').join(',')})`, [lang, ...part])) out.add(r.src);
            }
            return out;
        };
        // По ходу игры «заново всё» — то, за что уже платили (машинная запись есть): не вся игра, а пройденное
        const paid = mode.all && id && (await this.modeOf(id)) === 'play' ? await rowsOf([...new Set(wanted)], "'machine'") : null;
        const kept = await rowsOf(wanted, "'import', 'glossary'");
        // Реплика, где хоть одна строка своя (MTool, «Править»): правки владельца пропали бы — целиком её не отправляем
        const mineLines = await rowsOf([...new Set(wholes.flatMap((s) => unitLines(units.get(s))))], "'import'");
        const held = new Set(wholes.filter((s) => unitLines(units.get(s)).some((l) => mineLines.has(l))));
        // Строки, собранные из слов игры, службе не нужны: их перевод — слово, а не машинный текст
        return new Set(wanted.filter((s) => (!paid || paid.has(s)) && !kept.has(s) && !held.has(s) && !meta.built.has(s)));
    }

    // Реплики, что идут по строкам (нет мягкого переноса — не тело целиком), а их прежние машинные строки «Проверка» считает
    // сломанными: пустой цвет (lost) или код вплотную к слову (code). У Copper Field все 53 lost — такие октябрьские строки,
    // и «целыми репликами» их не брала, и поломка оставалась. Строки всей реплики — заново, по строкам
    // с её текстом в подсказке. Строка тела «по строкам» здесь не нужна — тело и так идёт целиком. Проверка не вышла — ничего
    async brokenLines(id, lang, text, strings, meta) {
        let found;
        try { found = await this.issuesOf(id); } catch (e) { return []; }
        if (found.lang !== lang) return [];
        const top = new Set(strings);
        const inBodies = new Set([...meta.legacy].flatMap((k) => unitLines(text.units.get(k))));
        const named = namedOf(text);
        // Строку, собранную нами (слова игры, таблица звуков: «Ох\I[2]о-он» Проверка считает слипанием), заново не шлём — она не машинная
        const flagged = [...new Set(found.issues.filter((x) => (x.kind === 'lost' || x.kind === 'code') && top.has(x.src) && !text.units.has(x.src)
            && !inBodies.has(x.src) && !meta.built.has(x.src) && !sounds().isSoundLine(x.src, named)).map((x) => x.src))];
        // Только машинные строки: своя (import) с кодом вплотную — работа человека, её соседей по реплике заново не шлём
        const bad = new Set();
        for (let i = 0; i < flagged.length; i += 500) {
            const part = flagged.slice(i, i + 500);
            for (const r of await this.db().all(`SELECT src FROM translations WHERE lang = ? AND origin = 'machine' AND src IN (${part.map(() => '?').join(',')})`, [lang, ...part])) bad.add(r.src);
        }
        if (!bad.size) return [];
        const notes = text.notes?.lines || new Map();
        const byMessage = new Map();
        for (const [s, note] of notes) {
            if (note?.message && top.has(s) && !text.units.has(s)) (byMessage.get(note.message) || byMessage.set(note.message, []).get(note.message)).push(s);
        }
        const out = new Set();
        for (const s of bad) for (const l of byMessage.get(notes.get(s)?.message) || [s]) out.add(l);
        return [...out];
    }

    // «Перевести заново»: всю игру (lines не задан), выбранные строки, (mode 'whole') реплики «по строкам» целиком или (mode
    // 'engine') то, что перевела служба engine. Перевод должен быть включён
    async redo(id, lines = null, mode = '', engine = '') {
        const lang = await this.langOf(id);
        if (!lang) throw Object.assign(new Error('Перевод не включён'), { status: 409, reason: 'tl-off' });
        if (lines && (!Array.isArray(lines) || lines.length > 20000)) throw Object.assign(new Error('Нужен список строк'), { status: 400 });
        if (mode === 'engine') {
            if (!ENGINES.includes(engine)) throw Object.assign(new Error('Нет такой службы'), { status: 400 });
            // Взялась бы та же служба или хуже (лимит DeepL ещё не обновился) — знаки ушли бы на тот же перевод
            const next = await this.pickEngine(lang);
            if (!next || !this.better(next, engine, lang)) {
                throw Object.assign(new Error('Перевести заново пока некому: лимит лучшей службы ещё не обновился'), { status: 409, reason: 'tl-same-engine' });
            }
            this.enqueue(id, lang, { engine });
            return this.status(id);
        }
        this.enqueue(id, lang, mode === 'whole' ? 'whole' : lines ? lines.map(String) : 'all');
        return this.status(id);
    }

    // Строки перевода игры с поиском: по оригиналу и по переводу, без учёта регистра. Для «перевести заново
    // выбранное»: нашёл «Сэйбел» — отметил — перевёл ещё раз
    async lines(id, q = '', limit = 100) {
        const lang = await this.langOf(id);
        if (!lang) throw Object.assign(new Error('Перевод не включён'), { status: 409, reason: 'tl-off' });
        const text = await this.gameText(id);
        if (!text) return { lang, total: 0, items: [] };
        const dict = await this.dictionary(id, lang, { fresh: true });
        const { built, legacy, owned } = await this.metaOf(id, lang);
        const needle = String(q).trim().toLowerCase();
        const found = text.all.filter((s) => {
            const t = dict.get(s);
            return t !== undefined && (!needle || s.toLowerCase().includes(needle) || t.toLowerCase().includes(needle));
        });
        const shown = found.slice(0, limit);
        const origin = new Map();
        for (let i = 0; i < shown.length; i += 500) {
            const part = shown.slice(i, i + 500);
            for (const r of await this.db().all(`SELECT src, origin FROM translations WHERE lang = ? AND src IN (${part.map(() => '?').join(',')})`, [lang, ...part])) origin.set(r.src, r.origin);
        }
        return { lang, total: found.length, items: shown.map((s) => ({ src: s, text: dict.get(s), origin: built.has(s) ? 'word' : owned.has(s) ? 'import' : legacy.has(s) ? 'lines' : origin.get(s) || 'machine' })) };
    }

    // Перевод игры файлом: { оригинал: перевод } — как хранит MTool и как принимает «Загрузить перевод»
    async exportFile(id, lang) {
        const l = lang || await this.langOf(id);
        if (!LANGS.includes(l)) throw Object.assign(new Error('Перевод не включён'), { status: 409, reason: 'tl-off' });
        const text = await this.gameText(id);
        if (!text) throw Object.assign(new Error('У игры нет данных RPG Maker MV/MZ'), { status: 409, reason: 'tl-no-data' });
        const dict = await this.dictionary(id, l, { fresh: true });
        const legacy = await this.legacyOf(id, l);
        const out = {};
        // Реплика целиком — ключом со строками через «\n»; реплика «по строкам» — по строкам, как файл и выглядел раньше
        // (MTool читает такой файл без изменений)
        for (const s of text.all) {
            if (legacy.has(s)) { for (const line of unitLines(text.units.get(s))) if (dict.has(line)) out[line] = dict.get(line); } else if (dict.has(s)) out[s] = dict.get(s);
        }
        return { lang: l, data: out, count: Object.keys(out).length };
    }

    // Слова игры, по которым уже есть решение: Map(оригинал → { text, kind, gender }). Хранилище слов (this.words)
    // отдаёт их по порядку главенства (правка игры → для всех игр → библиотека → набор → закреплённое), а чего в нём
    // нет — добираем из того, что знаем сами: слово из набора или словаря библиотеки, закреплённое в этом прогоне,
    // перевод строки (имя героя, предмет). Запись с пустым text — человек сказал «не закреплять»: не шлём, не кладём
    async knownWords(id, lang, text, dict, pins = new Map()) {
        const out = new Map();
        let got = null;
        try { got = await this.words?.resolve?.(id, lang, text, dict); } catch (e) { console.warn(`[Перевод] ${id}: слова игры не прочитаны — ${e.message}`); }
        const rows = got instanceof Map ? [...got].map(([src, v]) => ({ src, ...(typeof v === 'string' ? { text: v } : v) })) : (Array.isArray(got) ? got : []);
        for (const r of rows) if (typeof r?.src === 'string' && r.text) out.set(r.src, { text: r.text, kind: r.kind, gender: r.gender || '' });
        // «Не закреплять»: слово, отклонённое человеком, не шлём службе и в глоссарий не кладём
        try {
            const st = await this.words?.state?.(id, lang);
            for (const r of st?.game?.values?.() || []) if (r.origin === 'user' && !r.text && !out.has(r.src)) out.set(r.src, { text: '', kind: r.kind, gender: '' });
        } catch (e) { /* таблицы слов нет — отклонять нечему */ }
        const overrides = await this.terms.overrides(lang).catch(() => undefined);
        const packs = this.termPacks || undefined;
        for (const c of text.terms || []) {
            if (out.has(c.src)) continue;
            const t = lineTerm(c.src, lang, { packs, overrides }) || pins.get(c.src) || dict.get(c.src);
            if (t) out.set(c.src, { text: t, kind: c.kind, gender: '' });
        }
        return out;
    }

    // Как обращаться к героям в этой игре: { honorifics: 'keep' | 'drop' } из game_translation.style. Нет столбца,
    // записи или значения — умолчание языка (honorificForms: en оставляет, ru и de убирают)
    async styleOf(id) {
        const row = await this.db().get('SELECT style FROM game_translation WHERE id = ?', [id]).catch(() => null);
        return parseJson(row?.style);
    }

    // Глоссарий DeepL для игры: имена героев и говорящих, как их уже перевели, и сочетания «имя + обращение» по стилю игры
    // (glossaryEntries — те же пары, что даёт planRequests). Нечего класть — null
    async makeGlossary(id, text, lang, source, pins = new Map()) {
        const dict = await this.dictionary(id, lang, { fresh: true });
        const known = await this.knownWords(id, lang, text, dict, pins);
        const list = glossaryEntries(known, lang, { style: (await this.styleOf(id)).honorifics, source, game: text?.notes });
        if (!list.length) return null;
        const gid = await this.createGlossary(source, lang, list);
        console.log(`[Перевод] ${id}: глоссарий DeepL — ${list.length} слов`);
        return gid;
    }

    // Установка — для имени своих глоссариев DeepL: одним ключом могут пользоваться несколько установок, и свой надо отличать от чужого
    async installId() {
        if (this.install) return this.install;
        const read = async () => (await this.db().get("SELECT value FROM settings WHERE key = 'install_id'"))?.value;
        let id = await read();
        if (!id) {
            await this.db().run("INSERT OR IGNORE INTO settings (key, value) VALUES ('install_id', ?)", [crypto.randomBytes(4).toString('hex')]);
            id = await read();
        }
        this.install = id;
        return id;
    }

    async glossaryName() {
        return `${GLOSSARY_PREFIX}-${await this.installId()}`;
    }

    // Убрать глоссарии DeepL: свои (прогон оборвался — его глоссарий никому не нужен) и чужие наши («mimikin…»), созданные
    // больше суток назад, — брошенные: перевод игры столько не идёт. Чужой свежий — другой сервер посреди перевода, его не
    // трогаем; глоссарии не от Mimikin — тоже. Сколько убрали
    async cleanGlossaries(now = Date.now()) {
        const key = secret('deepl');
        if (!key || !this.glossaries.list) return 0;
        const mine = await this.glossaryName();
        const gone = (await this.glossaries.list(key)).filter((g) => g.name === mine
            || (g.name.startsWith(GLOSSARY_PREFIX) && g.at && now - g.at > 24 * 60 * 60 * 1000));
        for (const g of gone) await this.glossaries.remove(key, g.id).catch(() => {});
        return gone.length;
    }

    // Создать глоссарий. На ключе Free он один: 456 — на ключе уже есть глоссарий (это не лимит месяца). Тогда убрать свой и
    // брошенные и попробовать ещё раз — один раз; снова 456 — его держит другой сервер: так и пишем в журнал
    async createGlossary(source, lang, list) {
        const key = secret('deepl');
        const name = await this.glossaryName();
        try {
            return await this.glossaries.create(key, source, lang, list, name);
        } catch (e) {
            if (e.status !== 456) throw e;
            await this.cleanGlossaries().catch(() => 0);
            try {
                return await this.glossaries.create(key, source, lang, list, name);
            } catch (e2) {
                if (e2.status !== 456) throw e2;
                throw new Error(`DeepL: глоссарий не создан — на ключе Free один глоссарий, и он занят другим сервером с этим ключом${e2.detail ? ` («${e2.detail}»)` : ''}`);
            }
        }
    }

    // Словарь терминов для «Настроек»: по каждому слову меню — что выбрано для языка и откуда (правка для всех игр,
    // голоса переведённых игр библиотеки с числом голосов, встроенный) и то же по наборам слов (packs)
    async termsReport() {
        const lib = await this.terms.load();
        const own = {};
        try {
            for (const r of await this.db().all("SELECT lang, src, text FROM terms WHERE game = '' AND origin = 'user' AND text != ''")) (own[r.lang] ||= new Map()).set(norm(r.src), r.text);
        } catch (e) { /* таблицы нет (старая база) — правок нет */ }
        const cell = (ja, lang, fallback) => {
            const mine = own[lang]?.get(norm(ja));
            if (mine) return { text: mine, own: true };
            const hit = lib.langs[lang]?.terms.get(norm(ja));
            return hit ? { text: hit.text, votes: hit.votes, total: hit.total } : { text: fallback };
        };
        const rows = Object.keys(TERMS).map((ja) => {
            const row = { ja };
            for (const lang of LANGS) row[lang] = cell(ja, lang, termOf(ja, lang));
            return row;
        });
        const packs = this.words.packs().map((p) => ({
            id: p.id, title: p.title, unchecked: p.unchecked,
            terms: p.terms.map((t) => {
                const ja = Array.isArray(t.ja) ? t.ja[0] : t.ja;
                const row = { ja, kind: t.kind, menu: !!t.menu };
                for (const lang of LANGS) row[lang] = { ...cell(ja, lang, t[lang] || ''), ...(t.check?.includes?.(lang) ? { check: true } : {}) };
                return row;
            }),
        }));
        return { games: Object.fromEntries(LANGS.map((l) => [l, lib.langs[l]?.games || 0])), terms: rows, packs };
    }

    // Проверка ключа при сохранении в «Настройках»: перевести одно слово. { ok } или null — служба не ответила.
    // Лимит кончился — ключ всё равно верный
    async checkKey(engine, value) {
        try {
            const [out] = await this.engines[engine](['テスト'], 'en', value);
            return { ok: typeof out === 'string' };
        } catch (e) {
            if (e instanceof QuotaError) return { ok: true };
            if (/ответил (400|401|403)\b/.test(e.message)) return { ok: false };
            return null;
        }
    }

    // Первая по очереди языка (ORDER) служба с ключом, у которой не кончился лимит месяца. DeepL с отметкой — если он сам сказал,
    // что лимит обновился (deeplBack); нейросеть — если на счёте снова есть деньги (llmBack)
    async pickEngine(lang = '', now = Date.now()) {
        for (const engine of this.availableEngines(lang)) {
            if (!(await this.exhausted(engine, now))) return engine;
            if (engine === 'deepl' && (await this.deeplBack(now))) return engine;
            if (engine === 'llm' && (await this.llmBack(now))) return engine;
        }
        return null;
    }

    // Словарь игры: перевод каждой её строки, что уже есть. Записи прогона дописываются в него (wrote, catchUp); прочие записи
    // (импорт, правки, слова игры — this.version) — сборка заново, одним чтением на все запросы файлов разом (dictPending).
    // Пока идёт перевод, такая сборка — не чаще раза в 5 секунд
    // Реплики целиком (text.units) в словаре стоят под своим ключом (строки через «\n»):
    //   1. свой перевод реплики (import) — он;  2. все её строки — свои (import) — они через «\n» (и реплика «по строкам»);
    //   3. запись реплики (машинная) — она;  4. игра переведена раньше по строкам (legacyOn) и у каждой строки, которой нужна
    //   служба, есть запись или отметка «не вышло» — перевод по строкам, склеенный через «\n» (реплика «по строкам»).
    // Так готовая игра остаётся переведённой без единого запроса к службе и показывает то же, что показывала.
    // Строки внутри реплик читаем тоже: показ без реплики (сбой) и «по строкам» идёт по ним
    async dictionary(id, lang, { fresh = false, now = Date.now() } = {}) {
        const key = `${id}\n${lang}`;
        const hit = this.dicts.get(key);
        if (hit && hit.version === this.version) {
            // Записи прогона (wrote) — дописать в словарь только задетое ими (catchUp). Разбор игры сменился (у игры, в которую играют,
            // он перечитывается раз в час — заодно и набор слов библиотеки, termlib), записей много или задето слово игры — сборка
            // целиком, но не на пути запроса: прежний словарь, пока новый собирается в фоне (rebuildLater). fresh — ждать и её:
            // решать «что переводить» — по свежему
            // Разбор, что в памяти, — без чтения заново: выгруженный за простоем словарь не держит (новый разбор придёт с игрой)
            const parsed = this.cache.get(id);
            const text = parsed ? await this.withScreen(id, parsed) : hit.text;
            if (hit.text === text && await this.catchUp(id, lang, hit)) return hit.map;
            if (!fresh) { this.rebuildLater(id, lang, now); return hit.map; }
        } else {
            // Не чаще раза в 5 секунд — только пока эта игра переводится; решать «что переводить» — по свежему
            const busy = !fresh && this.current?.id === id && !this.current.idle && hit && now - hit.at < 5000;
            if (busy) { this.rebuildLater(id, lang, now); return hit.map; }
        }
        return (await this.rebuild(id, lang)).map;
    }

    // Сборка словаря целиком — одна на все запросы разом (dictPending)
    rebuild(id, lang) {
        const key = `${id}\n${lang}`;
        if (!this.dictPending.has(key)) {
            this.dictPending.set(key, this.buildDict(id, lang).then((entry) => {
                this.dicts.delete(key);
                this.dicts.set(key, entry);
                while (this.dicts.size > 8) this.dicts.delete(this.dicts.keys().next().value);
                return entry;
            }).finally(() => this.dictPending.delete(key)));
        }
        return this.dictPending.get(key);
    }

    // Сборка целиком в фоне, для игры не чаще раза в 5 с от прошлой: до неё запросы получают прежний словарь. Прошлая была только что —
    // сборка сама, когда 5 с выйдут (таймер), а не со следующим запросом: его может и не быть, и реплика осталась бы на старом тексте.
    // Таймер спрашивает словарь обычным путём: уже свежий (дописан, собран запросом fresh) — сборки нет; словарь выгружен — тоже
    rebuildLater(id, lang, now = Date.now()) {
        const key = `${id}\n${lang}`;
        const hit = this.dicts.get(key);
        if (this.dictPending.has(key) || this.dictLater.has(key)) return;
        if (hit && now - hit.at < 5000) {
            const timer = setTimeout(() => {
                this.dictLater.delete(key);
                if (this.dicts.has(key)) this.dictionary(id, lang).catch((e) => console.warn(`[Перевод] ${id}: словарь не собрался — ${e.message}`));
            }, Math.min(5000, hit.at + 5000 - now));
            timer.unref?.();
            this.dictLater.set(key, timer);
            return;
        }
        this.rebuild(id, lang).catch((e) => console.warn(`[Перевод] ${id}: словарь не собрался — ${e.message}`));
    }

    async buildDict(id, lang) {
        const version = this.version;
        // Записи с этого места — дописать потом (catchUp): строки, записанные, пока идёт сборка, она могла прочесть ещё старыми
        const seq = this.wroteSeq;
        const text = await this.gameText(id);
        const map = new Map();
        const units = text?.units || new Map();
        const plain = [...new Set([...(text?.all || []).filter((s) => !units.has(s)), ...(text?.covered || [])])];
        const rows = await this.rowsOf(lang, plain);
        const own = new Set();
        const served = new Map();        // перевод службы (не своей таблицы): поверх него таблица звуков — только вместо сломанного
        for (const s of plain) this.lineIn(s, rows.get(s), map, own, served);
        // Слова игры — одни на всю сборку: дописывание (catchUp) собирает строки теми же, пока ни одно слово не переписано
        const words = {};
        const built = await this.assemble(id, lang, text, map, own, plain, served, words);
        const legacy = new Set();
        const owned = new Set();
        const unitsOf = new Map();       // строка внутри тела → ключи тел: запись строки задевает и их
        const legacyOn = units.size ? await this.legacyOn(id, lang) : true;
        if (units.size) {
            for (const [k, r] of await this.rowsOf(lang, [...units.keys()])) rows.set(k, r);
            for (const [k, u] of units) {
                this.unitIn(text, lang, k, u, rows, map, own, legacy, owned, legacyOn);
                for (const l of u.lines) unitsOf.set(l, [...(unitsOf.get(l) || []), k]);
            }
        }
        return {
            version, seq, at: Date.now(), map, built, legacy, owned, own, served, words, text, lang, legacyOn, unitsOf, stamp: ++this.dictStamp,
            plain: new Set(plain), terms: new Set((text?.terms || []).map((c) => c?.src).filter(Boolean)),
        };
    }

    // Записи перевода (строки, по ключу) — Map(src → { src, text, origin, engine })
    async rowsOf(lang, list) {
        const rows = new Map();
        for (let i = 0; i < list.length; i += 500) {
            const part = list.slice(i, i + 500);
            for (const row of await this.db().all(`SELECT src, text, origin, engine FROM translations WHERE lang = ? AND src IN (${part.map(() => '?').join(',')})`, [lang, ...part])) rows.set(row.src, row);
        }
        return rows;
    }

    // Строка вне тел — в словарь по своей записи
    lineIn(s, row, map, own, served) {
        // Сохранённый машинный перевод без текста (одни коды вместо имени) не отдаём: строка снова идёт в работу
        if (!row?.text || (row.origin === 'machine' && lostText(s, row.text))) return;
        map.set(s, row.text);
        if (row.origin === 'import') own.add(s);
        if (row.origin === 'machine' && row.engine !== 'local') served.set(s, row.text);
    }

    // Реплика целиком — в словарь (правила — в шапке dictionary); строки её уже в map
    unitIn(text, lang, k, u, rows, map, own, legacy, owned, legacyOn) {
        const row = rows.get(k);
        const need = u.lines.filter((l) => isText(l) && needsService(l, text.source, namedOf(text), leftLang(text, lang)));
        const joined = () => u.lines.map((l) => map.get(l) ?? l).join('\n');
        if (row?.text && row.origin === 'import') { map.set(k, row.text); own.add(k); return; }
        if (need.length && need.every((l) => own.has(l))) { map.set(k, joined()); own.add(k); legacy.add(k); owned.add(k); return; }
        // Своя только часть строк (MTool, «Править»): на экране тело главнее строк, и машинный кусок затёр бы своё.
        // Свои строки кладём поверх перевода тела; число строк не сошлось — тело как есть
        if (row?.text && need.some((l) => own.has(l))) {
            const parts = row.text.split('\n');
            if (parts.length === u.lines.length) { map.set(k, u.lines.map((l, i) => (own.has(l) ? map.get(l) : parts[i])).join('\n')); return; }
        }
        if (row?.text) { map.set(k, row.text); return; }
        if (legacyOn && need.length && need.every((l) => map.has(l) || rows.get(l)?.origin === 'failed')) { map.set(k, joined()); legacy.add(k); }
    }

    // Прогон записал перевод строк (take, строки без службы): словари этого языка в памяти дописывают их при следующем чтении
    // (catchUp). Раньше любая запись (любой игры) делала все словари устаревшими, и следующий запрос ждал сборки целиком — у
    // большой игры 0,5 с, всё это время сервер стоял. Журнал — последние WROTE_KEEP записей: словарь,
    // что отстал сильнее, собирается целиком
    wrote(lang, srcs) {
        this.wroteSeq++;
        this.wroteLog.push({ seq: this.wroteSeq, lang, srcs });
        while (this.wroteLog.length > WROTE_KEEP) this.wroteLog.shift();
    }

    // Отметка «что-то записано»: память, что зависит от любых записей (mixedOf, mapsOf, originalFile), — по ней
    get writeMark() { return `${this.version}.${this.wroteSeq}`; }

    // Дописать в словарь записи журнала после его сборки (или прошлого дописывания). Строка вне тел — заново по своей записи и словам
    // игры (assemble с теми же словами), реплика — по своей записи и строкам; задевает и тела, где эта строка. true — словарь свежий;
    // false — нужна сборка целиком: записи выпали из журнала, их больше PATCH_MAX, задето слово игры или сменился признак «по строкам»
    async catchUp(id, lang, hit) {
        while (hit.lock) await hit.lock;
        if (hit.seq === this.wroteSeq) return true;
        if (hit.full) return false;
        const log = this.wroteLog;
        if (!log.length || log[0].seq > hit.seq + 1) { hit.full = true; return false; }
        const upto = this.wroteSeq;
        const units = hit.text?.units || new Map();
        const touched = new Set();
        for (const w of log) {
            if (w.seq <= hit.seq || w.seq > upto || w.lang !== hit.lang) continue;
            for (const s of w.srcs) if (hit.plain.has(s) || units.has(s)) touched.add(s);
        }
        if (!touched.size) { hit.seq = upto; return true; }
        if (touched.size > this.patchMax || [...touched].some((s) => hit.terms.has(s))) { hit.full = true; return false; }
        let free;
        hit.lock = new Promise((r) => { free = r; });
        try {
            const lines = [...touched].filter((s) => hit.plain.has(s));
            const keys = new Set([...touched].filter((s) => units.has(s)));
            for (const l of lines) for (const k of hit.unitsOf.get(l) || []) keys.add(k);
            const need = new Set(lines);
            for (const k of keys) { need.add(k); for (const l of units.get(k).lines) need.add(l); }
            const rows = await this.rowsOf(lang, [...need]);
            const legacyOn = keys.size ? await this.legacyOn(id, lang) : hit.legacyOn;
            if (legacyOn !== hit.legacyOn) { hit.full = true; return false; }
            // Копии, а не правка на месте: кто держит прежний словарь (прогон — known, память файлов реплик — externMemo), держит снимок.
            // own и served наружу не отдаются (их читают только сборка и дописывание под hit.lock) — их правим на месте: копия served у
            // словаря в 300 тыс. строк — около 110 мс главного потока на каждую пачку записей, столько же — копия map (у 20 тыс.
            // строк — 4 мс)
            const text = hit.text;
            const map = new Map(hit.map);
            const { own, served } = hit;
            const [built, legacy, owned] = [new Set(hit.built), new Set(hit.legacy), new Set(hit.owned)];
            for (const s of lines) {
                for (const set of [map, own, served, built]) set.delete(s);
                this.lineIn(s, rows.get(s), map, own, served);
            }
            for (const s of await this.assemble(id, lang, text, map, own, lines, served, hit.words)) built.add(s);
            for (const k of keys) {
                for (const set of [map, own, legacy, owned]) set.delete(k);
                this.unitIn(text, lang, k, units.get(k), rows, map, own, legacy, owned, legacyOn);
            }
            Object.assign(hit, { map, own, served, built, legacy, owned, seq: upto, stamp: ++this.dictStamp });
            return true;
        } catch (e) {
            console.warn(`[Перевод] ${id}: словарь не дописан — ${e.message}`);
            hit.full = true;
            return false;
        } finally {
            hit.lock = null;
            free();
        }
    }

    // Игра переведена раньше по строкам — тогда реплика, все строки которой уже переведены, считается переведённой (dictionary).
    // Новая игра (записи о переводе нет или он ещё не начинался) и игра с отметкой tl_whole_… переводится репликами целиком:
    // чужие записи тех же коротких строк («はい。») не делают её реплику «готовой». Нет таблиц — как у переведённой раньше:
    // ничего лишнего в службу не уйдёт
    async legacyOn(id, lang) {
        try {
            if ((await this.db().get('SELECT value FROM settings WHERE key = ?', [`tl_whole_${lang}_${id}`]))?.value) return false;
            const row = await this.db().get('SELECT state, done FROM game_translation WHERE id = ?', [id]);
            return !!row && !(!row.done && ['', 'queued', 'running'].includes(row.state));
        } catch (e) {
            return true;
        }
    }

    // Перевод игры начался с нуля — запомнить: дальше её реплики целиком, а не по чужим записям строк
    async markWhole(id, lang) {
        if (await this.legacyOn(id, lang)) return;
        await this.db().run("INSERT OR IGNORE INTO settings (key, value) VALUES (?, '1')", [`tl_whole_${lang}_${id}`]).catch(() => {});
    }

    // Сборка строк из слов игры без службы: целая строка = слово, слово в украшениях (\C[3]攻撃力\C[0]─27, 【好感度】3),
    // голова до двоеточия. Результат — в словарь, в базу не пишется: правка слова меняет все такие строки сразу.
    // Свой перевод (import) главнее. Возвращает строки, что собраны (они же — «слово игры» в списке строк).
    // Идёт по строкам (lines), реплики целиком не собирает: «Имя:» в первой строке дало бы реплике чужую «голову»
    // words — { find }: слова, собранные прошлым вызовом (дописывание словаря, catchUp), иначе собираются здесь и кладутся туда
    async assemble(id, lang, text, map, own, lines = text?.all || [], served = new Map(), words = null) {
        const built = new Set();
        const worded = new Set();      // строки, перевод которых дали слова игры (правка, закрепление, набор), а не машинный
        let find = () => undefined;
        try {
            find = words?.find || await this.words.lookup(id, lang, text, map);
            if (words) words.find = find;
            for (const s of lines) {
                if (own.has(s) || text?.units?.has(s)) continue;
                const machine = map.get(s);
                const word = find(s);
                if (word !== undefined && word !== machine) worded.add(s);
                const t = word ?? compose(s, find, machine);
                if (t && t !== machine) {
                    map.set(s, t);
                    built.add(s);
                }
            }
        } catch (e) {
            // Слова игры не обязательны: без них перевод работает как раньше
            console.warn(`[Перевод] ${id}: слова игры не собраны — ${e.message}`);
        }
        // Строка из одних звуков — своей таблицей (utils/sounds.js); окно имени без текста — именем из слов игры. Служба их не
        // получает (needsService). Имя игры из тех же слогов («ルル») — не звук (namedOf), а то, что сказали слова игры, таблица не
        // перебивает: правка «Лулу» остаётся «Лулу». Поверх готового перевода службы (served) таблица звуков — только там, где он
        // сломан: зациклился («-рю» сотни раз) или остался японским. Иначе сразу после обновления у готовой игры таблица заменила бы
        // перевод DeepL: у английской Amina — 1 056 строк, «Ah»/«Oh» стали бы голыми «A»/«O», а грубые слова — транслитом
        const named = namedOf(text);
        for (const s of lines) {
            const t = own.has(s) || worded.has(s) || text?.units?.has(s) ? null : localLine(s, lang, find, named);
            if (t === null || t === map.get(s)) continue;
            const machine = served.get(s);
            if (machine !== undefined && !nameOnly(s) && !sounds().looped(s, machine) && !CJK_LINE.test(machine.replace(CODE, ' '))) continue;
            map.set(s, t);
            built.add(s);
        }
        return built;
    }

    // Что знает словарь игры кроме переводов: built — строки, собранные из слов; legacy — реплики «по строкам»; owned — из них
    // реплики, у которых строки целиком свои (import)
    async metaOf(id, lang) {
        await this.dictionary(id, lang);
        const hit = this.dicts.get(`${id}\n${lang}`);
        return { built: hit?.built || new Set(), legacy: hit?.legacy || new Set(), owned: hit?.owned || new Set() };
    }

    // Строки игры, что собраны из слов (словарь прочитан заново, если переводы прибавились)
    async builtOf(id, lang) {
        return (await this.metaOf(id, lang)).built;
    }

    // Реплики, показанные прежними переводами по строкам
    async legacyOf(id, lang) {
        return (await this.metaOf(id, lang)).legacy;
    }

    // Строки с настоящими записями в базе: all, где реплики «по строкам» заменены своими строками. Замена слова, проверка и
    // правка по записям работают с ними, а не с ключом реплики, под которым записи нет
    async rowItems(id, lang, text) {
        const legacy = await this.legacyOf(id, lang);
        if (!legacy.size) return text.all;
        const out = new Set();
        for (const s of text.all) {
            if (legacy.has(s)) unitLines(text.units.get(s)).forEach((l) => out.add(l));
            else out.add(s);
        }
        return [...out];
    }

    // Что отправить службе: строки вне тел и сами тела (text.all) плюс строки тех тел, которые службе не дались (отметка
    // 'failed'): иначе прогон, оборванный после сбоя тела, оставил бы реплику по-японски при статусе «готово». Выбранные
    // для «заново» строки внутри тел (again) тоже здесь. tried — строки с отметкой 'failed'
    async workOf(text, lang, again = new Set()) {
        const tried = await this.failedOf(text.all, lang);
        const items = [];
        const extra = new Set();
        for (const s of text.all) {
            const u = text.units.get(s);
            if (u && tried.has(s) && !again.has(s)) for (const l of unitLines(u)) { extra.add(l); items.push(l); } else items.push(s);
        }
        for (const s of again) items.push(s);
        for (const s of await this.failedOf([...extra], lang)) tried.add(s);
        return { items: [...new Set(items)], tried };
    }

    // Свой перевод строки (экран «Картинки»): как перевод из файла — главнее машинного, «перевести заново» его не трогает
    async setOwn(src, lang, text) {
        await this.db().run(`INSERT INTO translations (src, lang, text, engine, origin, at) VALUES (?, ?, ?, 'import', 'import', ?)
            ON CONFLICT(src, lang) DO UPDATE SET text = excluded.text, engine = 'import', origin = 'import', at = excluded.at`, [src, lang, text, Date.now()]);
        this.version++;
    }

    // Строки, которые уже не вышли у какой-то службы (перевод портил коды)
    // Какие ключи уже переведены хоть на один язык (запись с текстом, не «не вышло»): разбор игры один на все языки.
    // Нет базы — ничего: тела без мягких границ тогда идут по строкам. lang — только на этот язык
    async storedOf(keys, lang = '') {
        const out = new Set();
        try {
            for (let i = 0; i < keys.length; i += 500) {
                const part = keys.slice(i, i + 500);
                const sql = `SELECT DISTINCT src FROM translations WHERE origin != 'failed' AND text != ''${lang ? ' AND lang = ?' : ''} AND src IN (${part.map(() => '?').join(',')})`;
                for (const row of await this.db().all(sql, lang ? [lang, ...part] : part)) out.add(row.src);
            }
        } catch (e) {}
        return out;
    }

    async failedOf(strings, lang) {
        const out = new Set();
        for (let i = 0; i < strings.length; i += 500) {
            const part = strings.slice(i, i + 500);
            for (const row of await this.db().all(`SELECT src FROM translations WHERE lang = ? AND origin = 'failed' AND src IN (${part.map(() => '?').join(',')})`, [lang, ...part])) out.add(row.src);
        }
        return out;
    }

    // Перевод включён — язык, иначе ''
    async langOf(id) {
        return (await this.db().get('SELECT lang FROM game_translation WHERE id = ?', [id]))?.lang || '';
    }

    // Переводы готовых строк игры (плеер сцен галереи): Map(оригинал → показываемый перевод). Защищённые и непереведённые
    // строки в ответ не попадают — их показывают как есть. Подпись реплики, которую игра показывает переводом на экране (display:
    // имя ищет плагин портретов, gametext makeGuard), — переводом, как в игре
    async lookup(id, strings) {
        const out = new Map();
        const lang = await this.langOf(id);
        const text = lang && await this.gameText(id);
        if (!text) return out;
        const dict = await this.dictionary(id, lang);
        const legacy = text.units.size ? await this.legacyOf(id, lang) : new Set();
        const shown = text.displaySet ||= new Set(text.display);
        const kept = (l) => text.guard(l) && !shown.has(l);
        for (const s of strings) {
            // Реплика сцены целиком (все 401 подряд, с подписью): подпись — своей строкой, тело — переводом реплики. Окно
            // сцены показывает абзац, поэтому мягкие места склеены пробелом, жёсткие остаются переносом
            if (s.includes('\n') && text.units.size) {
                const m = messageOf(s.split('\n'), text.guard, (k) => text.units.has(k), text.was);
                const key = m?.body.lines.join('\n');
                const t = m && text.units.has(key) && !legacy.has(key) ? dict.get(key) : undefined;
                if (t !== undefined && t !== key) {
                    const head = s.split('\n').slice(0, m.from).map((l) => (kept(l) ? l : displayText(dict.get(l) ?? l)));
                    const { pieces, soft } = unitPieces(t, m.body.lines, m.body.soft);
                    const body = pieces.map(displayText).reduce((acc, p, k) => (k === 0 ? p : !p ? acc : !acc ? p : `${acc}${soft[k - 1] ? ' ' : '\n'}${p}`), '');
                    out.set(s, [...head, body].join('\n'));
                    continue;
                }
            }
            if (text.guard(s)) continue;
            const t = dict.get(s);
            if (t !== undefined && t !== s) out.set(s, displayText(t));
        }
        return out;
    }

    // Ширина строк автора — для переноса в окне, рамку которого рисует картинка игры (rpg-fixes, drawnFrame). Только при
    // включённом переводе
    async widestOf(id) {
        if (!(await this.langOf(id))) return null;
        return (await this.gameText(id))?.widest || null;
    }

    // Подстановка: файл data/<name>.json — с переводом. Защищённые строки и строки без перевода — как были.
    // Не разобрался файл — отдаём как есть (null)
    async overlay(id, name, raw) {
        const lang = await this.langOf(id);
        if (!lang) return null;
        const text = await this.gameText(id);
        if (!text) return null;
        let data;
        try { data = JSON.parse(String(raw).replace(/^﻿/, '')); } catch (e) { return null; }
        return (await this.fill(id, lang, text, name, data)) ? JSON.stringify(data) : null;
    }

    // Перевод в разобранный файл (data — как data/<name>.json, меняется на месте): сколько строк заменено. Его же зовёт
    // externFile — у окон файлов плагинов (они — общие события, utils/externText.js, eventsOf)
    async fill(id, lang, text, name, data) {
        const dict = await this.dictionary(id, lang);
        let changed = 0;
        // Реплики целиком: каждая 401 получает свой кусок перевода (число команд то же), мягкая граница — невидимый FLOW на конце,
        // по нему игра склеит куски в абзац и перенесёт по ширине окна. Реплика «по строкам» (готовая игра) — без изменений
        const filled = new WeakSet();
        if (text.units.size) {
            const legacy = await this.legacyOf(id, lang);
            messagesOf(name, data, text.guard, (u) => {
                const t = dict.get(u.key);
                if (t === undefined || t === u.key || legacy.has(u.key) || !text.units.has(u.key)) return;
                unitShown(t, u.lines, u.soft).forEach((piece, k) => {
                    // Строка, которую сравнивает код, — как была (она в теле только у реплики, поделённой, как при переводе: messageOf)
                    if (!shownAt(u.lines, u.soft, k) || text.guard(u.lines[k])) return;
                    u.cmds[k].parameters[0] = piece;
                    filled.add(u.cmds[k]);
                });
                changed++;
            }, (k) => text.units.has(k), text.was);
        }
        eachShown(name, data, (s, set, kind, cmd) => {
            if (cmd && filled.has(cmd)) return;
            if (text.guard(s)) return;
            const t = dict.get(s);
            if (t !== undefined && t !== s) { set(displayText(t)); changed++; }
        }, text.noteKinds);
        return changed;
    }

    // Подстановка в файл реплик плагина (externOf: CSV ExternMessage, DialogFromCSVwithPic и KNS, сценарий TS_ADVsystem): те же
    // окна, что в разборе игры, — те же куски перевода, что у data/*.json; в файле меняются только места текста (utils/externText.js,
    // write), ключи, коды, столбцы других языков, BOM и шифр — как были. file — путь на диске (routes/play.js). Не файл этой игры или
    // перевод выключен — null (файл отдаётся как обычно); иначе — содержимое (с переводом или без): кэшировать его браузеру нельзя,
    // перевод прибавляется. wait — игра читает файл при реплике (use 'call'): по ходу игры он ждёт своего перевода, как карта
    async externFile(id, file, { wait = true } = {}) {
        const lang = await this.langOf(id);
        const dir = lang && (await this.dataDir(id));
        const text = dir && (await this.gameText(id));
        const rel = text && path.relative(path.join(dir, '..'), file).split(path.sep).join('/').toLowerCase();
        const x = rel && text.ext?.get(rel);
        if (!x) return null;
        if (wait && x.use === 'call') await this.enter(id, `ext:${rel}`).catch(() => false);
        const raw = await fsp.readFile(file);
        // sheet.csv у Pinemoor — 6 МБ: разбор и запись на каждый запуск игры дороги. Тот же файл, разбор игры и словарь — тот же ответ
        const dict = await this.dictionary(id, lang);
        const key = `${id}\n${rel}`;
        const hit = this.externMemo.get(key);
        if (hit && hit.dict === dict && hit.text === text && hit.size === raw.length) return hit.out;
        const doc = await this.externDoc(id, rel, text, file, raw);
        const ev = eventsOf(doc);
        await this.fill(id, lang, text, 'CommonEvents', ev.data);
        const tr = this.externSlots(doc, ev);
        for (const at of ev.loose) {
            const s = doc.slots[at].text;
            const t = text.guard(s) ? undefined : dict.get(s);
            if (t !== undefined && t !== s) tr.set(at, displayText(t));
        }
        const out = tr.size ? doc.write(tr) : raw;
        this.externMemo.delete(key);
        this.externMemo.set(key, { dict, text, size: raw.length, out });
        while (this.externMemo.size > 8) this.externMemo.delete(this.externMemo.keys().next().value);
        return out;
    }

    // Подстановка в js/plugins.js: видимые параметры плагинов (подписи меню, подсказки) — с переводом
    async overlayPlugins(id, raw) {
        const lang = await this.langOf(id);
        if (!lang) return null;
        const text = await this.gameText(id);
        if (!text) return null;
        const dict = await this.dictionary(id, lang);
        return overlayPlugins(String(raw), (s) => {
            if (text.guard(s) || text.files?.has(s)) return undefined;
            const t = dict.get(s);
            return t === undefined ? undefined : displayText(t);
        }, text.types);
    }

    // Подстановка в таблицу языков плагина (utils/langtables.js; ROC — languages/<язык>.json, CSV — data/lang/*.csv): та же строка —
    // тот же перевод, что в data/*.json. file — путь на диске (routes/play.js). Не таблица этой игры — null, файл отдаётся как есть;
    // таблица — её текст с переводом или, если заменять нечего, байты файла: кэшировать её браузеру нельзя, перевод прибавляется
    async overlayTable(id, file) {
        const lang = await this.langOf(id);
        const dir = lang && (await this.dataDir(id));
        const text = dir && (await this.gameText(id));
        const t = text?.tables?.get(path.relative(path.join(dir, '..'), file).split(path.sep).join('/').toLowerCase());
        if (!t) return null;
        const buf = await fsp.readFile(file);
        const raw = buf.toString('utf8');
        const dict = await this.dictionary(id, lang);
        const tr = (s) => {
            if (text.guard(s)) return undefined;
            const v = dict.get(s);
            return v === undefined || v === s ? undefined : displayText(v);
        };
        // Ничего не заменилось — те же байты, что на диске: строка из utf8 испортила бы байты не в UTF-8 (Latin-1 в столбце другого языка)
        return (t.kind === 'roc' ? overlayRoc(raw, tr) : overlayCsv(raw, tr, t.code)) ?? buf;
    }

    // Запасной файл: игра просит файл, которого нет, а его имя — перевод имени настоящего файла («amina/other/
    // Click Sound 7» вместо «amina/other/クリック音７»: перевод задел ссылку на файл, правила этого не
    // угадали). Тогда отдаём настоящий — игра не встаёт на «Failed to load». rel — путь от папки игр
    // («<игра>/www/audio/se/amina/other/Click Sound 7.ogg»). Нет такого — null
    async originalFile(id, rel) {
        const lang = await this.langOf(id);
        if (!lang) return null;
        const text = await this.gameText(id);
        if (!text?.files?.size) return null;
        const parts = String(rel).split(/[\\/]/);
        // Папка вида: img/<вид>/…, audio/<вид>/…, movies/… — дальше имя так, как его пишет игра
        const at = parts.findIndex((p, i) => i > 0 && /^(img|audio|movies)$/i.test(p));
        if (at < 0) return null;
        const head = parts.slice(0, /^movies$/i.test(parts[at]) ? at + 1 : at + 2);
        const tail = parts.slice(head.length);
        if (!tail.length) return null;
        const last = tail[tail.length - 1];
        const ext = path.extname(last);
        const wanted = [...tail.slice(0, -1), last.slice(0, last.length - ext.length)].join('/');
        // Обратный словарь имён файлов этой игры: перевод → настоящее имя (и с подпапками, и без). Имена файлов
        // — не строки игры, в её словаре их нет: спрашиваем базу
        // Два файла перевелись одинаково — какой из них, не угадать: такой перевод не подменяем (null).
        // Строится один раз на все одновременные запросы (игра просит десятки файлов разом)
        if (!text.reverse || text.reverse.version !== this.writeMark || text.reverse.lang !== lang) {
            const version = this.writeMark;
            if (!text.reversePending || text.reversePending.version !== version || text.reversePending.lang !== lang) {
                const build = (async () => {
                    const map = new Map();
                    const put = (k, v) => { map.set(k, map.has(k) && map.get(k) !== v ? null : v); };
                    const names = [...text.files];
                    for (let i = 0; i < names.length; i += 500) {
                        const part = names.slice(i, i + 500);
                        const rows = await this.db().all(`SELECT src, text FROM translations WHERE lang = ? AND text != '' AND src IN (${part.map(() => '?').join(',')})`, [lang, ...part]);
                        for (const r of rows) {
                            if (r.text === r.src) continue;
                            put(r.text, r.src);
                            if (displayText(r.text) !== r.text) put(displayText(r.text), r.src);
                        }
                    }
                    text.reverse = { version, lang, map };
                })();
                text.reversePending = { version, lang, promise: build.finally(() => { text.reversePending = null; }) };
            }
            await text.reversePending.promise;
        }
        const real = text.reverse.map.get(wanted)
            || (() => {
                // Перевели только имя («Click Sound 7» в той же папке)
                const base = text.reverse.map.get(wanted.split('/').pop());
                return base ? [...tail.slice(0, -1), base.split('/').pop()].join('/') : null;
            })();
        if (!real) return null;
        const file = path.join(this.gamesDir, ...head, ...real.split('/')) + ext;
        const root = path.resolve(this.gamesDir, id);
        if (!path.resolve(file).startsWith(root + path.sep)) return null;
        return (await fsp.stat(file).then((s) => s.isFile(), () => false)) ? file : null;
    }

    // Перевод только для экрана: { words: { оригинал: перевод }, images: разметки картинок, saved } — строки, которые
    // в файлах не меняются (защищённое и строки из кода плагинов). rpg-fixes подставляет их при выводе текста и
    // перерисовывает подписи на картинках при их загрузке — игра внутри видит оригинал.
    // saved: { vars, actors } — переводы строк, которые игра хранит в сохранении (переменные, герои): тот же
    // перевод, что подставлен в файлы, — для сохранений, сделанных до перевода
    async displayDict(id) {
        const lang = await this.langOf(id);
        if (!lang) return null;
        const text = await this.gameText(id);
        if (!text) return { words: {}, images: [], saved: { vars: {}, actors: {} } };
        const dict = await this.dictionary(id, lang);
        const out = {};
        for (const s of text.display) {
            const t = dict.get(s);
            if (t !== undefined && t !== s) out[s] = displayText(t);
        }
        for (const [s, t] of await this.pictureWords(text, dict, lang)) out[s] = displayText(t);
        // Короткие строки данных (названия, типы, термины) — тоже: плагины рисуют их сами, часто в рамке
        // («― " + тип + " ―»), а такую строку на экране узнаёт только словарь
        for (const s of text.strings) {
            if (s.length > 30 || out[s] !== undefined) continue;
            const t = dict.get(s);
            if (t !== undefined && t !== s) out[s] = displayText(t);
        }
        // Реплика с телом, как при переводе (gametext, messageOf: kept), и строкой, которую сравнивает код: в файле строка как была,
        // на экран — её кусок перевода реплики, если своей записи у строки нет
        for (const [k, u] of text.units) {
            if (!u.kept || !u.lines.some((l) => text.guard(l))) continue;
            const t = dict.get(k);
            if (t === undefined || t === k) continue;
            const { pieces } = unitPieces(t, u.lines, u.soft);
            u.lines.forEach((l, i) => { if (text.guard(l) && out[l] === undefined && pieces[i]?.trim()) out[l] = displayText(pieces[i]); });
        }
        const saved = { vars: {}, actors: {} };
        for (const kind of ['vars', 'actors']) {
            for (const s of text.saved?.[kind] || []) {
                const t = dict.get(s);
                if (t !== undefined && t !== s) saved[kind][s] = displayText(t);
            }
        }
        // Короткие формы названий этой игры (shortPass): «полное → короткое», как полное нарисует окно. Таблицы нет (старая база) — без них.
        // Записанные до правила слов (shortOk → shortWhy) — через ту же проверку: «Метан.» из прежнего ответа на экран не выйдет.
        // max записи 0 — предел этой игры (как в shortDone)
        const short = {};
        const want = this.shortWant(text, dict);
        if (want.size) {
            const rows = await this.db().all("SELECT full, short, max FROM short_forms WHERE lang = ? AND short != ''", [lang]).catch(() => []);
            for (const r of rows) {
                const ok = want.has(r.full) && shortOk(r.full, r.short, r.max || want.get(r.full));
                if (ok) short[r.full] = ok;
            }
        }
        return { words: out, images: text.images || [], saved, short };
    }

    // Названия игры, что рисуются в узких местах меню, — база данных и System, подписи плагинов, строки только для экрана, слова игры —
    // с переводом шире оригинала больше чем в 1,3 раза (utils/shortforms.js, shortMax). Реплики и описания отсеет сам shortMax: одна
    // строка без кодов, без знака конца фразы, не длиннее 40 знаков. → Map(полное название, как его нарисует окно → сколько знаков можно)
    shortPool(text) {
        // Текст команд плагинов (commandOnly) — уведомления, журнал, надписи на картинках: не место в меню
        const pool = new Set([...(text.ui || []), ...(text.display || []).filter((s) => !text.commandOnly?.has(s)), ...(text.terms || []).map((c) => c?.src)]);
        for (const [part, keys] of text.parts || []) if (SHORT_FILES.has(part)) for (const k of keys) pool.add(k);
        return pool;
    }

    shortWant(text, dict) {
        const want = new Map();
        for (const s of this.shortPool(text)) {
            const t = typeof s === 'string' ? dict.get(s) : undefined;
            if (t === undefined || t === s) continue;
            const full = displayText(t).trim();
            const max = shortMax(s, full);
            if (max && !want.has(full)) want.set(full, max);
        }
        return want;
    }

    // Короткие формы названий (shortWant) — у нейросети, одним дешёвым запросом без «размышления» на 80 названий (llm.shortenLLM).
    // Только нейросеть: DeepL и другие службы так не попросить. Ответ — в short_forms (по языку и полному названию: у всех игр одно),
    // негодный (shortOk) — пустой строкой: второй раз за него не платим. Спрашивается только то, чего в таблице нет или что там
    // негодно по нынешнему правилу (shortDone) — его ответ ляжет поверх. engine — чем
    // переводил прогон ('' — ничем: службу берём первую по языку; pickEngine не зовём — он спрашивает DeepL об остатке). → ответ send
    // (charged, usage, cost) или null — спрашивать нечего
    async shortPass(id, lang, text = null, engine = '') {
        if ((engine || this.availableEngines(lang)[0]) !== 'llm' || (await this.exhausted('llm'))) return null;
        text = text || (await this.gameText(id));
        if (!text) return null;
        const want = this.shortWant(text, await this.dictionary(id, lang, { fresh: true }));
        if (!want.size) return null;
        const have = await this.db().all('SELECT full, short, max FROM short_forms WHERE lang = ?', [lang]);
        for (const r of have) if (want.has(r.full) && shortDone(r, want.get(r.full))) want.delete(r.full);
        const list = [...want].slice(0, SHORT_MAX);
        if (!list.length) return null;
        const texts = list.map(([full]) => full);
        const out = await this.send('llm', texts, texts, lang, { ...this.llmTuning, shorten: true, items: list.map(([text, max]) => ({ text, max })) });
        // Без ответа (пачка не вышла) — не пишем: спросим в следующий прогон
        const at = Date.now();
        const rows = list.map(([full, max], k) => (typeof out[k] === 'string' ? [lang, full, shortOk(full, out[k], max), max, at] : null)).filter(Boolean);
        await this.writeMany('INSERT INTO short_forms (lang, full, short, max, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(lang, full) DO UPDATE SET short = excluded.short, max = excluded.max, at = excluded.at', rows);
        console.log(`[Перевод] ${id}: короткие формы названий — ${rows.filter((r) => r[2]).length} из ${list.length}`);
        return out;
    }

    // Стандартные слова RPG Maker (utils/glossary.js) — в словарь без службы. И поверх прежнего машинного
    // перевода: «Атака» должна быть «Атакой» во всех играх. Свой перевод из файла не трогаем.
    // Английский оригинал (text — разбор игры, язык не японский и не китайский): слова меню — по английскому слову набора
    // («Guard» → «Защита», «To Title» → «В главное меню»), а короткие заглавные из System («HP», «SP», «EXP») — как есть. Общая
    // таблица отдавала им машинный перевод, сделанный для других игр: «HP» → «Мобильный телефон», «SP» → «ОС» (Ivory Spire).
    // Таблица общая — правка действует на все английские игры, так и задумано.
    // По английскому слову — только строки System (меню, типы, стихии): в наборе есть и обычные слова («Hit», «Escape», «Fire»,
    // «Talk»), и реплика или вариант ответа из одного такого слова получил бы слово меню вместо перевода по смыслу
    async applyTerms(strings, lang, text = null) {
        const overrides = await this.terms.overrides(lang);
        const rows = [];
        const latin = !!text && !sourceIn(text) && lang !== 'en';
        const system = new Set(latin ? text.parts?.get('System') || [] : []);
        for (const s of strings) {
            let t = termOf(s, lang, overrides);
            if (!t && system.has(s)) t = ABBR.test(s) ? s : enTermOf(s, lang, overrides);
            if (t) rows.push([s, lang, t, Date.now()]);
        }
        if (!rows.length) return 0;
        const changed = await this.writeMany(`INSERT INTO translations (src, lang, text, engine, origin, at) VALUES (?, ?, ?, 'glossary', 'glossary', ?)
            ON CONFLICT(src, lang) DO UPDATE SET text = excluded.text, engine = 'glossary', origin = 'glossary', at = excluded.at
            WHERE translations.origin != 'import' AND translations.text != excluded.text`, rows);
        if (changed) this.version++;
        return changed;
    }

    // Перед включением перевода — что он будет стоить: сколько строк ещё нет в словаре, сколько в них знаков,
    // какая служба возьмётся и сколько у неё останется лимита месяца
    // extra — строки экрана, ещё не принятые (screenEstimate): цена так, как будто они уже в игре
    async estimate(id, lang, redo = null, extra = null) {
        if (!LANGS.includes(lang)) throw Object.assign(new Error('Такого языка нет'), { status: 400 });
        const parsed = await this.gameText(id);
        const text = extra && parsed ? screenText(parsed, extra) : parsed;
        if (!text) return { total: 0, todo: 0, messages: 0, chars: 0, engine: '', left: null, after: 'wait', play: { base: 0, baseLines: 0, perMap: 0, maps: 0, late: 0, outside: 0 } };
        const known = await this.dictionary(id, lang, { fresh: true });
        const overrides = await this.terms.overrides(lang);
        const again = await this.redoSet(text.all, lang, redo, id);
        // Как в translateGame: продолжение прерванного прогона шлёт его повторы сразу второй формой, а реплики, что пошли по строкам, — нет
        const { back } = await this.resumeOf(id, lang, redo, text, again);
        const { items, tried } = await this.workOf(text, lang, again);
        // Как в translateGame: строка без японских букв и без латинского слова («G», «♪») службе не нужна
        const source = sourceIn(text);
        const named = namedOf(text);
        let todo = items.filter((s) => !termOf(s, lang, overrides) && (again.has(s) || (!known.has(s) && !tried.has(s))) && needsService(s, source, named, leftLang(text, lang)));
        // Слова не из строк, что ещё уйдут в службу (как в translateGame): они тоже стоят знаков. Выбранные строки
        // («перевести заново» части) слов не затрагивают
        const decided = await this.knownWords(id, lang, text, known);
        const cands = (text.terms || (text.names || []).map((src) => ({ src, kind: 'name' }))).filter((c) => c?.src);
        const words = new Set(cands.map((c) => c.src));
        // Пара окон — один кусок, как в translateGame (pairUp): знаки — одного куска, реплика — одна
        todo = pairUp(todo, text.joins, (k) => words.has(k) || back.lines.has(k));
        const loose = new Set();         // слова не из строк: знаки стоят, строк игры в них нет
        // Что из ключей частей ещё стоит знаков: ключ в todo сам или окном пары
        const inTodo = (list) => {
            const set = new Set(list);
            for (const s of list) for (const k of text.joins?.get(s)?.keys || []) set.add(k);
            return (k) => set.has(k);
        };
        if (!redo || redo === 'all') {
            // Строки, что соберутся из слов игры, когда слова переведутся (translateGame, composable), — не в цене
            const find = this.words?.lookup ? await this.words.lookup(id, lang, text, known).catch(() => null) : null;
            if (find) {
                const will = (w) => find(w) ?? (words.has(w) ? w : undefined);
                todo = todo.filter((s) => text.units.has(s) || text.joins?.has(s) || words.has(s) || compose(s, will) == null);
            }
            const allSet = new Set([...text.strings, ...text.display]);
            const triedWords = redo === 'all' ? new Set() : await this.failedOf(cands.map((c) => c.src), lang);
            for (const src of new Set(cands.map((c) => c.src))) {
                if (!allSet.has(src) && !decided.has(src) && !triedWords.has(src) && needsService(src, source, named, leftLang(text, lang))) { todo.push(src); loose.add(src); }
            }
        }
        // «Заново» по ходу игры — как прогон этого режима: заново то, за что платили (again), и непереведённое из базы и мест, где
        // игрок был; остальная игра ждёт входа игрока
        if (redo && (await this.modeOf(id)) === 'play') {
            const seen = await this.seenOf(id);
            const sc = this.scopeOf(text, { maps: seen.maps, parts: seen.parts, need: inTodo(todo) });
            const keep = (k) => again.has(k) || words.has(k) || sc.keys.has(k) || sc.lines.has(k);
            todo = todo.filter((s) => keep(s) || (text.joins?.get(s)?.keys || []).some(keep));
        }
        const engine = (await this.pickEngine(lang)) || '';
        let left = engine && FREE[engine] ? Math.max(0, FREE[engine] - (await this.usage(engine))) : null;
        // DeepL сам знает, сколько осталось (и с других устройств, и с Pro) — его число точнее нашего. Не ответил — лимит, который он
        // называл раньше (deeplLimit), минус наш счёт
        if (engine === 'deepl') {
            // Только DeepL и свежий ответ: остаток после недавнего перевода важен, ждать другие службы — нет
            const real = this.quota ? await this.quota.deepl().catch(() => null) : null;
            if (real?.ok && real.limit) {
                left = real.left;
                await this.db().run("INSERT OR REPLACE INTO settings (key, value) VALUES ('tl_limit_deepl', ?)", [String(real.limit)]).catch(() => {});
            } else {
                const limit = await this.deeplLimit();
                if (limit) left = Math.max(0, limit - (await this.usage(engine)));
            }
        }
        // Что будет, когда лимит этой службы кончится: следующая служба с ключом и лимитом или ожидание ('wait': продолжит сам,
        // когда лимит обновится) — вопрос перед переводом говорит это словами
        const list = this.availableEngines(lang);
        let after = 'wait';
        for (const e of engine ? list.slice(list.indexOf(engine) + 1) : []) {
            if (!(await this.exhausted(e))) { after = e; break; }
        }
        // chars — знаки к оплате: то, что соберёт planRequests (без меток кодов — DeepL за них не берёт, у Copper Field это 12 % ключа;
        // без окна имени и звуков — они службе не уходят; повторы каны сжаты). Подсказка и «ты/вы» не оплачиваются
        const kindOf = new Map();
        for (const c of cands) if (!kindOf.has(c.src)) kindOf.set(c.src, c.kind);
        const units = todo.map((s) => {
            const u = text.units.get(s) || text.joins?.get(s);
            return {
                src: s, kind: kindOf.get(s) || '', ...(u ? { lines: u.lines, soft: u.soft } : {}), note: noteOf(text, s),
                flat: back.flat.has(s), tagged: back.tagged.has(s), noGlossary: back.noGloss.has(s),
            };
        });
        // source — как в translateGame: без него planRequests считал игру японской, и у китайской имена для подсказки отбирались
        // по японским правилам. Знаков (chars) это не меняет — подсказка не оплачивается, — но план тот же, что уйдёт службе
        const { requests } = planRequests(units, lang, decided, { engine: engine || 'deepl', game: text.notes, named, source });
        const chars = requests.reduce((n, r) => n + r.chars, 0);
        // Знаки каждого куска — тем же счётом, что chars (без меток кодов): для цены по ходу игры
        const per = new Map();
        for (const r of requests) for (const x of r.items) per.set(x.src, x.text.replace(/<\/?[xc]\b[^>]*>/g, '').length);
        // todo — в строках игры (реплика целиком весит столько, сколько в ней строк), messages — сколько это реплик целиком
        const piece = (s) => text.units.get(s) || text.joins?.get(s);
        // По ходу игры: base — знаки базы, что ещё не оплачены (меню, база данных, подписи, слова игры, стартовая
        // карта: с ней игра запускается переведённой), baseLines — её строки; perMap — сколько обычно стоит новая карта: медиана
        // карт с текстом (среднее перекашивают хабы: у Hollow Spire 2 478 против 249); maps — сколько в игре карт с текстом
        // late — знаки того, что входом на карту не переводится: реплики карт сверх предела (при входе у них только то, что видно
        // сразу) и общие события вне цепочек вызовов карт в пределе. Их переводит часть по ходу (part): rpg-fixes просит событие,
        // когда его реплика вот-вот покажется, и игра перед ней ждёт. outside — то, до чего не дойдёт и она: текст вне событий
        // карт и общих событий (свои файлы данных плагинов) — по ходу игры он остаётся в оригинале
        const need = inTodo(todo);
        const sc = this.scopeOf(text, { need });
        const inBase = (k) => words.has(k) || sc.keys.has(k) || sc.lines.has(k);
        const reach = new Set();
        // Все карты, и без своего текста: вход на такую тоже переводит общие события её вызовов
        for (const m of [...(text.links?.keys() || [])].filter((n) => /^Map\d+$/.test(n))) {
            const r = this.scopeOf(text, { want: m, need, near: false });
            for (const k of r.keys) reach.add(k);
            for (const l of r.lines) reach.add(l);
        }
        const byPart = new Set();
        const addPart = (keys) => { for (const k of keys) { byPart.add(k); for (const l of text.units?.get(k)?.lines || []) byPart.add(l); } };
        for (const keys of text.events?.values() || []) addPart(keys);
        for (const [n, keys] of text.parts || []) if (/^CE\d+$/.test(n)) addPart(keys);
        const play = { base: 0, baseLines: 0, perMap: 0, maps: 0, late: 0, outside: 0 };
        const mapOf = new Map();
        for (const [n, keys] of text.parts) if (/^Map\d+$/.test(n)) for (const k of keys) if (!mapOf.has(k)) mapOf.set(k, n);
        const mapCost = new Map();
        for (const s of todo) {
            const keys = text.joins?.get(s)?.keys || [s];
            if (keys.some(inBase)) {
                play.base += per.get(s) || 0;
                play.baseLines += loose.has(s) ? 0 : piece(s)?.n || 1;
            } else if (!keys.some((k) => reach.has(k))) play[keys.some((k) => byPart.has(k)) ? 'late' : 'outside'] += per.get(s) || 0;
            const m = mapOf.get(keys[0]);
            if (m) mapCost.set(m, (mapCost.get(m) || 0) + (per.get(s) || 0));
        }
        const costs = this.textMapsOf(text, lang).map((m) => mapCost.get(m) || 0).sort((a, b) => a - b);
        const mid = costs.length >> 1;
        play.perMap = !costs.length ? 0 : costs.length % 2 ? costs[mid] : Math.round((costs[mid - 1] + costs[mid]) / 2);
        play.maps = costs.length;
        // Нейросеть: лимита знаков у неё нет, есть счёт. Цена в $ и время — по замерам (llm.estimateOf: знаки → токены; имена из слов
        // игры — с «размышлением», nameWave), usd — [вне часов пик, в пик] или null, если цены службы не знаем; base и perMap — то же для
        // «по ходу игры»; balance — что на счёте сейчас (null — не узнать)
        let cost = null;
        if (engine === 'llm') {
            const c = llm.llmConfig(secret('llm'));
            const wave = nameWave(cands);
            const wordChars = todo.reduce((n, s) => n + (wave.has(s) ? per.get(s) || 0 : 0), 0);
            const q = await this.llmBalance().catch(() => null);
            // Короткие формы названий (shortPass), они — с базой: переведённые и шире оригинала, ещё не спрошенные (shortDone), — точно;
            // из названий без перевода — треть (столько выходит в среднем)
            let short = 0;
            if (!redo || redo === 'all') {
                const want = this.shortWant(text, known);
                const have = want.size ? await this.db().all('SELECT full, short, max FROM short_forms WHERE lang = ?', [lang]).catch(() => []) : [];
                for (const r of have) if (want.has(r.full) && shortDone(r, want.get(r.full))) want.delete(r.full);
                short = want.size + Math.round([...this.shortPool(text)].filter((s) => !known.has(s) && labelLike(s) && needsService(s, source, named, leftLang(text, lang))).length / 3);
            }
            cost = {
                ...llm.estimateOf({ chars, words: wordChars, short }, c),
                base: llm.estimateOf({ chars: play.base, words: Math.min(wordChars, play.base), short }, c).usd,
                perMap: llm.estimateOf({ chars: play.perMap }, c).usd,
                balance: q?.ok ? { total: q.total, currency: q.currency } : null,
            };
        }
        // first — первая служба очереди этого языка: «лимит её кончился, переведёт другая» окно говорит, только если взялась не она
        return { total: text.lineTotal, todo: todo.reduce((n, s) => n + (piece(s)?.n || 1), 0), messages: todo.filter(piece).length, chars, engine, left, after, play, first: list[0] || '', ...(cost ? { cost } : {}) };
    }

    // Проверка переведённой игры (utils/tlcheck.js): слипшиеся слова и текст, который не влезет в окно.
    // Само исправляется только машинный перевод: свой (загруженный файлом) не трогаем — его делал человек
    async issuesOf(id) {
        const lang = await this.langOf(id);
        if (!lang) throw Object.assign(new Error('Перевод не включён'), { status: 409, reason: 'tl-off' });
        const text = await this.gameText(id);
        const dir = await this.dataDir(id);
        if (!text || !dir) throw Object.assign(new Error('У игры нет данных RPG Maker MV/MZ'), { status: 409, reason: 'tl-no-data' });
        const files = [];
        for (const f of (await fsp.readdir(dir)).filter((x) => x.endsWith('.json'))) {
            try { files.push([f.slice(0, -5), JSON.parse((await fsp.readFile(path.join(dir, f), 'utf8')).replace(/^\uFEFF/, ''))]); } catch (e) { /* не JSON — не переводится */ }
        }
        const system = files.find(([n]) => n === 'System')?.[1];
        const plugins = await fsp.readFile(path.join(dir, '..', 'js', 'plugins.js'), 'utf8').catch(() => '');
        const layout = layoutOf(system, plugins);
        const dict = await this.dictionary(id, lang, { fresh: true });
        const meta = await this.metaOf(id, lang);
        let issues = checkGame(files, dict, text.guard, layout, meta.legacy, text.was);
        // Слова игры: написание, закреплённые слова, потерянный цвет, длинные названия. Только машинный перевод — свой
        // и собранный из слов не ошибка. Не вышло проверить — остальные проверки идут как были
        try {
            const entries = [...(await this.words.resolve(id, lang, text, dict)).values()].filter((e) => e.kind !== 'form');
            issues = issues.concat(checkTerms({ files, strings: await this.rowItems(id, lang, text), dict, entries, lang, layout, guard: text.guard, skip: meta.built,
                source: text.source, people: text.notes?.people }));
        } catch (e) { /* слов игры нет — как раньше */ }
        const srcs = issues.filter((x) => x.fix || TERM_KINDS.has(x.kind)).map((x) => x.src);
        const machine = new Set();
        for (let i = 0; i < srcs.length; i += 500) {
            const part = srcs.slice(i, i + 500);
            for (const row of await this.db().all(`SELECT src FROM translations WHERE lang = ? AND origin = 'machine' AND src IN (${part.map(() => '?').join(',')})`, [lang, ...part])) machine.add(row.src);
        }
        for (const x of issues) if (x.fix && !machine.has(x.src)) delete x.fix;
        issues = issues.filter((x) => !TERM_KINDS.has(x.kind) || machine.has(x.src));
        return { lang, layout, issues };
    }

    async check(id) {
        const { lang, layout, issues } = await this.issuesOf(id);
        const counts = {};
        for (const x of issues) counts[x.kind] = (counts[x.kind] || 0) + 1;
        const fixable = issues.filter((x) => x.fix);
        // Исправимые — первыми, остальные — до предела ответа
        const ordered = [...fixable, ...issues.filter((x) => !x.fix)].slice(0, CHECK_LIMIT);
        return { lang, layout: { width: layout.width, font: layout.font }, counts, fixable: fixable.length, issues: ordered };
    }

    // Исправить слипание (пробел перед кодом, после точки, между словами). Словарь общий — строка исправится
    // во всех играх, где она есть. Строку, которую за это время перевели заново, не трогаем (text = прежний)
    async fix(id) {
        const { lang, issues } = await this.issuesOf(id);
        const rows = issues.filter((x) => x.fix).map((x) => [x.fix, Date.now(), x.src, lang, x.text]);
        const fixed = rows.length ? await this.writeMany("UPDATE translations SET text = ?, at = ? WHERE src = ? AND lang = ? AND text = ? AND origin = 'machine'", rows) : 0;
        if (fixed) {
            this.version++;
            this.onChange(id);
        }
        return { fixed };
    }

    // Импорт готового перевода: { "оригинал": "перевод" } (так хранят переводы MTool и многие программы)
    // или CSV из двух колонок. Свой перевод главнее машинного и машинным потом не заменяется
    async importFile(id, lang, content) {
        if (!LANGS.includes(lang)) throw Object.assign(new Error('Такого языка нет'), { status: 400 });
        const pairs = parseImport(content);
        if (!pairs.length) throw Object.assign(new Error('В файле нет пар «оригинал — перевод»'), { status: 400, reason: 'tl-no-pairs' });
        if (pairs.length > 300000) throw Object.assign(new Error('Слишком большой файл перевода'), { status: 413 });
        const text = await this.gameText(id);
        // Строки внутри реплик целиком — тоже наши: файл MTool переводит по строкам. Реплику целиком принимаем с любым числом
        // переносов (режем заново по строкам), набор кодов сверяем без них
        const ours = new Set([...(text?.all || []), ...(text?.covered || [])]);
        let matched = 0;
        const rows = [];
        for (const [src, dst] of pairs) {
            // Тот же набор кодов, что в оригинале, — иначе перевод сломал бы строку игры
            // Окно имени (\n<アリス> и \n<Alice>) — пара: имя внутри в сверку не входит
            const u = text?.units?.get(src);
            const flat = (x) => (u ? x.replace(/\n/g, ' ') : x);
            const a = codeSet(flat(src)).join('\u0001');
            const b = codeSet(flat(dst)).join('\u0001');
            if (a !== b) continue;
            rows.push([src, lang, u ? unitFit(dst, u.lines, u.soft) : dst, Date.now()]);
            if (ours.has(src)) matched++;
        }
        await this.writeMany(`INSERT INTO translations (src, lang, text, engine, origin, at) VALUES (?, ?, ?, 'import', 'import', ?)
            ON CONFLICT(src, lang) DO UPDATE SET text = excluded.text, engine = 'import', origin = 'import', at = excluded.at`, rows);
        // Тело без мягких границ из прежнего файла (раньше оно было единицей): с записью оно снова единица (readGameText).
        // Разбор игры перечитываем сразу — иначе перевод встал бы только через 10 минут
        const late = rows.map((r) => r[0]).filter((s) => s.includes('\n') && !ours.has(s));
        if (late.length) {
            await this.forget(id);
            const fresh = await this.gameText(id);
            matched += late.filter((s) => fresh?.units?.has(s)).length;
        }
        this.version++;
        this.onChange(id);
        // matched считает и строки внутри реплик целиком, поэтому и total — в строках игры, а не в репликах
        return { pairs: pairs.length, matched, total: text?.lineTotal || 0 };
    }

    // Правка одной строки руками («Строки»): свой перевод главнее машинного и «перевести заново» его не трогает. Набор кодов —
    // как в оригинале (так же, как при импорте), иначе игра сломается
    async setLine(id, src, text) {
        const lang = await this.langOf(id);
        if (!lang) throw Object.assign(new Error('Перевод не включён'), { status: 409, reason: 'tl-off' });
        const game = await this.gameText(id);
        if (!game) throw Object.assign(new Error('У игры нет данных RPG Maker MV/MZ'), { status: 409, reason: 'tl-no-data' });
        if (typeof src !== 'string' || !(game.all.includes(src) || game.covered.has(src))) throw Object.assign(new Error('Такой строки в игре нет'), { status: 400 });
        if (typeof text !== 'string' || !text.trim() || text.length > 5000) throw Object.assign(new Error('Нужен перевод строки'), { status: 400 });
        // Окно имени (\n<アリス> и \n<Alice>) — пара, как при импорте. Реплика целиком: переносов может быть сколько угодно, коды
        // сверяются без них, а текст режется заново по строкам оригинала
        const u = game.units.get(src);
        const codes = (x) => codeSet(u ? x.replace(/\n/g, ' ') : x).join('\u0001');
        if (codes(src) !== codes(text)) throw Object.assign(new Error('Коды игры должны остаться как в оригинале'), { status: 400, reason: 'tl-codes' });
        const fitted = u ? unitFit(text, u.lines, u.soft) : text;
        await this.setOwn(src, lang, fitted);
        this.onChange(id);
        return { src, text: fitted };
    }
}

// Пары из файла: JSON-объект, массив пар или CSV (две колонки, кавычки по правилам CSV)
function parseImport(content) {
    const s = String(content || '').replace(/^﻿/, '').trim();
    try {
        const data = JSON.parse(s);
        if (Array.isArray(data)) return data.filter((p) => Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string' && p[1]).map((p) => [p[0], p[1]]);
        if (data && typeof data === 'object') return Object.entries(data).filter(([k, v]) => k && typeof v === 'string' && v);
    } catch (e) { /* не JSON — CSV */ }
    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (quoted) {
            if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
        } else if (c === '"') quoted = true;
        else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
            if (c === '\r' && s[i + 1] === '\n') i++;
            row.push(cell); rows.push(row); row = []; cell = '';
        } else cell += c;
    }
    row.push(cell); rows.push(row);
    return rows.filter((r) => r.length >= 2 && r[0] && r[1]).map((r) => [r[0], r[1]]);
}

module.exports = new TranslateService();
module.exports.TranslateService = TranslateService;
module.exports.QuotaError = QuotaError;
module.exports.parseImport = parseImport;
module.exports.LANGS = LANGS;
module.exports.ENGINES = ENGINES;
module.exports.escape = escape;
module.exports.BATCH = BATCH;
module.exports.sourceOf = sourceOf;
module.exports.needsService = needsService;
module.exports.imageLabelSets = imageLabelSets;
module.exports.planRequests = planRequests;
module.exports.readAnswer = readAnswer;
module.exports.glossaryEntries = glossaryEntries;
module.exports.contextOf = contextOf;
module.exports.formalityOf = formalityOf;
module.exports.failureOf = failureOf;
module.exports.fileOrder = fileOrder;
module.exports.parseFiles = parseFiles;
