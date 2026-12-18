// Проверка переведённой игры (services/translate.js, check): где слова слиплись и где текст не влезет в
// окно. Без запуска игры — по данным и словарю, поэтому ширина — оценка: шрифт перевода известен
// (M PLUS Rounded 1c, ширины букв — fontwidths.json, сняты браузером), размер экрана и шрифта — из данных
// игры (MZ — System.json, MV — параметры плагинов вроде YEP_CoreEngine), иначе стандартные RPG Maker.
//
// Что не влезает. Сама игра (rpg-fixes) переносит реплики по словам, слишком длинное слово — по буквам;
// описание в окне подсказки переносит и, если не влезает, уменьшает шрифт до 60%; длинный вариант ответа
// рисует шрифтом поменьше, тоже до 60%. Поэтому в списке только то, что не влезет и так:
//   choice      — вариант ответа шире экрана даже шрифтом в 60%;
//   description — описание (предмет, навык) не влезает в две строки подсказки даже шрифтом в 60%;
//   profile     — строка профиля героя шире окна даже шрифтом в 60% (переноса там нет).
// Слипание:
//   code        — код цвета, имени, значка вплотную между словами («одна\C[2]дочь»);
//   punct       — после точки, запятой, «!» или «?» сразу слово с большой буквы («дело.Её»);
//   case        — внутри русского слова маленькая буква, потом большая («единственнаяФон»);
//   script      — русские и латинские буквы в одном слове («Sabelфон»).
// Слова игры (checkTerms):
//   spelling    — имя или место переведено в этой строке иначе, чем в «Словах игры» (Adina и Amina);
//   term        — слово игры во фразе переведено не так, как закреплено;
//   lost        — пара цвета \C[n]\C[0] осталась пустой, хотя в оригинале внутри был текст;
//   long        — название предмета, навыка или состояния шире колонки списка даже при сжатии шрифта;
//   latin       — слово латиницей в русском переводе, когда в оригинале латиницы нет («Luminous Core»): служба его не перевела.
// code, punct и case исправляются сами (fix — исправленный текст): пробел там нужен всегда
const { INLINE, commandLists, DATABASE, spaceCodes, messagesOf, nameBoxOf, sounds, bareName } = require('./gametext.js');
const table = require('./fontwidths.json');
const { makeMatcher, findTerms, hasTerm, stemOf, levenshtein, swapVariant, defaultPacks } = require('./terms.js');
// Неверные написания службы из наборов слов («мисрил», «митрил»): готовые машинные строки чинит та же правка, что новые ответы
const { fixSpellings } = require('./polish.js');

const WIDTHS = new Map([...table.chars].map((ch, i) => [ch, table.widths[i] / 1000]));
const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}　-〿＀-￯]/u;

// Ширина текста в пикселях при размере шрифта size. Буквы не из таблицы: японские — во всю клетку,
// прочие — как средняя буква
function textWidth(s, size) {
    let w = 0;
    for (const ch of s) w += WIDTHS.get(ch) ?? (CJK.test(ch) ? 1 : 0.6);
    return w * size;
}

// Видимый текст строки: коды убраны, имя героя и переменная — примерным текстом, значок — его шириной
function visible(s, ctx) {
    let icons = 0;
    const text = String(s)
        .replace(/\\N\[(\d+)\]/gi, (m, n) => ctx.actors[Number(n)] || 'Name')
        .replace(/\\P\[\d+\]/gi, 'Name')
        .replace(/\\V\[\d+\]/gi, '000')
        .replace(/\\G/gi, ctx.currency || 'G')
        .replace(/\\I\[\d+\]/gi, () => { icons++; return ''; })
        .replace(new RegExp(INLINE.source, 'g'), '');
    return { text, icons };
}

// Размеры экрана игры: ширина, шрифт, поля окна, ширина значка и лица
function layoutOf(system, pluginsSource) {
    const mz = !!system?.advanced;
    if (mz) {
        const width = Number(system.advanced.uiAreaWidth || system.advanced.screenWidth) || 816;
        return { mz, width, font: Number(system.advanced.fontSize) || 26, padding: 12, face: 144 + 20, icon: 32 + 4 };
    }
    let list = [];
    const m = String(pluginsSource || '').match(/\$plugins\s*=\s*(\[[\s\S]*\])\s*;?/);
    try { list = m ? JSON.parse(m[1]) : []; } catch (e) { list = []; }
    const on = list.filter((p) => p && p.status !== false);
    const param = (re, plugin) => {
        for (const p of on) {
            if (plugin && !plugin.test(p.name || '')) continue;
            for (const [k, v] of Object.entries(p.parameters || {})) if (re.test(k) && Number(v) > 0) return Number(v);
        }
        return 0;
    };
    // Размер шрифта и поля — только у плагина ядра: «Font Size» у других плагинов — это их окна
    return {
        mz,
        width: param(/^screen ?width$/i) || 816,
        font: param(/^font ?size$/i, /CoreEngine|Core$/i) || 28,
        padding: param(/^window ?padding$/i, /CoreEngine|Core$/i) || 18,
        face: 144 + 24,
        icon: 32 + 4,
    };
}

// Слипание в переведённой строке: вид и, если исправляется само, исправленный текст
const PUNCT = /(?<=\p{Ll}{2}[.!?,;:])(?=\p{Lu})/gu;
const CASE = /(?<=\p{sc=Cyrillic})(?<=\p{Ll})(?=\p{Lu})(?=\p{sc=Cyrillic})/gu;
const SCRIPT = /\p{sc=Cyrillic}\p{sc=Latin}|\p{sc=Latin}\p{sc=Cyrillic}/u;
// Метка куска, который проверка не трогает: знак из дополнительной личной области Юникода — не буква и не код, поэтому
// правила слипания вокруг него не срабатывают. В тексте игры таких знаков не бывает (есть — куски не прячем)
const MARK = (i) => String.fromCodePoint(0xF0000 + i);
const HAS_MARK = /[\u{F0000}-\u{FFFFD}]/u;
// keep — куски перевода, которые написаны так нарочно (строки таблицы звуков, sounds.soundOf): в них слипание не ищем
// и исправление их не меняет
function glued(text, src = '', keep = []) {
    let s = text;
    const hidden = [];
    if (!HAS_MARK.test(text)) {
        for (const part of [...keep].sort((a, b) => b.length - a.length)) {
            if (!part || !s.includes(part) || hidden.length > 4000) continue;
            s = s.split(part).join(MARK(hidden.length));
            hidden.push(part);
        }
    }
    const back = (x) => hidden.reduce((acc, part, i) => acc.split(MARK(i)).join(part), x);
    const coded = spaceCodes(s);
    const punct = coded.replace(PUNCT, ' ');
    const fix = punct.replace(CASE, ' ');
    if (fix !== s) return { kind: coded !== s ? 'code' : punct !== coded ? 'punct' : 'case', fix: back(fix) };
    // Смесь была и в оригинале («あどあｄ») — это не перевод склеил
    if (SCRIPT.test(visible(s, { actors: [] }).text) && !/\p{sc=Latin}/u.test(visible(src, { actors: [] }).text)) return { kind: 'script' };
    return null;
}

// Строки звуков в строках оригинала lines: что даёт им своя таблица (sounds.soundOf, без службы). Значок между вздохами
// там стоит вплотную нарочно, как в оригинале («Ох\I[2]о-он»): это не слипание, и «Исправить» не должно вставлять туда
// пробелы. Язык перевода проверке не нужен: строка звуков совпадёт с переводом только на своём
// языке. Окно имени перед звуком перевод ставит своё (translate.js, localLine) — звук ищем и в строке без него
const SOUND_LANGS = ['ru', 'en', 'de'];
const LEAD = /^[\s:：,、，—]+/;
function soundParts(lines) {
    const out = new Set();
    for (const line of lines) {
        if (typeof line !== 'string') continue;
        const b = nameBoxOf(line);
        for (const l of b ? [line, b.rest.replace(LEAD, '')] : [line]) {
            for (const lang of SOUND_LANGS) {
                const t = sounds().soundOf(l, lang);
                if (typeof t === 'string' && t) out.add(t);
            }
        }
    }
    return [...out];
}

// Проверить игру. files — [[имя, данные]] из data/, dict — оригинал → перевод, guard — защищённые строки, legacy — реплики
// целиком, показанные переводом по строкам (их проверяем по строкам, как раньше), was — у реплик, переведённых до нынешних правил,
// тело, как при переводе (gametext, messageOf)
function checkGame(files, dict, guard, layout, legacy = new Set(), was) {
    const byName = Object.fromEntries(files);
    const actors = (byName.Actors || []).map((a) => (a ? (dict.get(a.name) || a.name || '') : ''));
    const ctx = { actors, currency: dict.get(byName.System?.currencyUnit) || byName.System?.currencyUnit || '' };
    const inner = layout.width - layout.padding * 2;
    const issues = [];
    const seen = new Set();
    const add = (kind, file, src, text, extra = {}) => {
        const key = `${kind}\n${src}`;
        if (seen.has(key)) return;
        seen.add(key);
        issues.push({ kind, file, src, text, ...extra });
    };
    const translated = (s) => {
        if (typeof s !== 'string' || guard(s)) return null;
        const t = dict.get(s);
        return t !== undefined && t !== s ? t : null;
    };
    const lineWidth = (s, size = layout.font) => {
        const v = visible(s, ctx);
        return textWidth(v.text, size) + v.icons * layout.icon;
    };
    // Самый мелкий шрифт, до которого игра ужимает подсказку и варианты ответа
    const small = Math.max(14, Math.round(layout.font * 0.6));
    // Подсказка: две строки по 36 пикселей, поля текста по 6–8 с каждой стороны
    const help = inner - (layout.mz ? 16 : 12);
    const fitsHelp = (t) => {
        for (let size = layout.font; size >= small; size -= 2) {
            let lines = 0;
            for (const l of t.split(/\r?\n/)) {
                let cur = 0;
                lines++;
                for (const w of l.split(/(?<=\s)/)) {
                    const ww = lineWidth(w, size);
                    if (cur && cur + ww > help) { lines += Math.ceil(ww / help); cur = ww % help; } else cur += ww;
                    if (cur > help) { lines += Math.floor(cur / help); cur %= help; }
                }
            }
            // Высота строки: MZ — lineHeight 36 на обычный шрифт, MV — шрифт + 8
            if (lines * (size + (layout.mz ? Math.max(4, 36 - layout.font) : 8)) <= 72) return true;
        }
        return false;
    };
    // lines — строки оригинала (у реплики целиком — все её строки): звуки из них проверка пропускает. Таблицу звуков
    // зовём, только когда слипание нашлось: на большой игре таких мест мало
    const checkGlue = (file, src, t, lines = [src]) => {
        let g = glued(t, src);
        if (g) {
            const keep = soundParts(lines);
            if (keep.length) g = glued(t, src, keep);
        }
        if (g) add(g.kind, file, src, t, g.fix ? { fix: g.fix } : {});
    };

    for (const [name, data] of files) {
        // Реплика целиком с настоящим переводом проверяется одним текстом под своим ключом (по нему и исправляется запись);
        // остальные 401 — по строкам. Слипание ищется внутри строк, переносы между кусками его не создают. Тело без мягких
        // границ с переводом под своим ключом — тоже реплика целиком (gametext, bodyOf, keep): в словаре такие ключи только у единиц
        const heads = new Map();
        const linesOf = new Map();
        const inBody = new Set();
        messagesOf(name, data, guard, (u) => {
            if (legacy.has(u.key) || translated(u.key) === null) return;
            heads.set(u.cmds[0], u.key);
            linesOf.set(u.key, u.lines);
            u.cmds.forEach((c) => inBody.add(c));
        }, (k) => translated(k) !== null, was);
        for (const list of commandLists(name, data)) {
            let face = false;
            for (const cmd of list) {
                const params = Array.isArray(cmd?.parameters) ? cmd.parameters : [];
                if (cmd?.code === 101) face = !!params[0];
                if (heads.has(cmd)) checkGlue(name, heads.get(cmd), translated(heads.get(cmd)), linesOf.get(heads.get(cmd)));
                else if ((cmd?.code === 401 || cmd?.code === 405) && !inBody.has(cmd)) {
                    const t = translated(params[0]);
                    if (t) checkGlue(name, params[0], t);
                }
                if (cmd?.code === 102 && Array.isArray(params[0])) {
                    for (const c of params[0]) {
                        const t = translated(c);
                        if (!t) continue;
                        checkGlue(name, c, t);
                        const w = lineWidth(t, small) + 24;
                        if (w > inner) add('choice', name, c, t, { width: Math.round(w), max: Math.round(inner) });
                    }
                }
            }
        }
        if (DATABASE[name]) {
            for (const row of data || []) {
                if (!row) continue;
                for (const key of DATABASE[name]) {
                    const t = translated(row[key]);
                    if (!t) continue;
                    checkGlue(name, row[key], t);
                    if (key === 'profile') {
                        const widest = t.split(/\r?\n/).reduce((a, l) => Math.max(a, lineWidth(l, small)), 0);
                        if (widest > help) add('profile', name, row[key], t, { width: Math.round(widest), max: Math.round(help) });
                    }
                    if (key === 'description' && !fitsHelp(t)) add('description', name, row[key], t, { max: Math.round(help) });
                }
            }
        }
    }
    return issues;
}

// Пара цвета без текста: «\C[3]\C[0]» и «(\C[0])» — служба потеряла слово между метками
const EMPTY_PAIR = /\\C\[[1-9]\d*\]\s*\\C\[0\]|\(\s*\\C\[0\]\s*\)/g;
const WORD = /\p{L}[\p{L}\p{M}]*/gu;
const KINDS_SPELL = new Set(['name', 'speaker', 'place']);
const KINDS_LONG = ['Items', 'Skills', 'Weapons', 'Armors', 'States'];
// latin: у каких языков перевода своя азбука не латиница. У en и de латиница — их буквы, по ним так не узнать
const OWN_SCRIPT = { ru: /\p{sc=Cyrillic}/u };
const LATIN = /\p{sc=Latin}+/gu;
const CODES_ALL = new RegExp(INLINE.source, 'g');
// Привычные сокращения игр: так их пишут и в русских играх. Короче трёх букв (HP, Lv, G) проверка и так не смотрит;
// слово капсом до четырёх букв и римская цифра — тоже сокращение
const ABBR = new Set(['EXP', 'ATK', 'DEF', 'MAT', 'MDF', 'MATK', 'MDEF', 'AGI', 'LUK', 'STR', 'VIT', 'INT', 'DEX', 'SPD', 'MND',
    'CRI', 'CRIT', 'HIT', 'EVA', 'MAX', 'MIN', 'LVL', 'BGM', 'BGS', 'NPC', 'RPG', 'DLC', 'VIP', 'MVP']);
const isAbbr = (w) => ABBR.has(w.toUpperCase()) || (w.length <= 4 && w === w.toUpperCase()) || /^[IVXLCDM]+$/.test(w);
// Слова латиницей, что служба оставила в переводе на язык со своей азбукой (OWN_SCRIPT): от трёх букв, не сокращение и не из
// allowed (так записано нарочно — нижним регистром). Коды игры (\C[2], \N<…>) — не слова. Оригинал с латиницей (английская игра) —
// только слова, которых в оригинале нет: имя и название оттуда остаются латиницей нарочно, а обрывок вроде «стvol» — ошибка (в
// английских играх такое не ловилось вовсе, проверка 07.11). Для en и de — всегда пусто: латиница — их буквы. Тот же отбор у
// нейросети: такой ответ — повтор (services/llm.js, verdict)
function strayLatin(src, t, lang, allowed = new Set()) {
    if (!OWN_SCRIPT[lang] || typeof t !== 'string') return [];
    const plain = String(src).normalize('NFKC').replace(CODES_ALL, ' ');
    const own = /\p{sc=Latin}/u.test(plain) ? new Set((plain.match(LATIN) || []).map((w) => w.toLowerCase())) : null;
    return [...new Set((t.replace(CODES_ALL, ' ').match(LATIN) || []).filter((w) => w.length >= 3 && !isAbbr(w) && !allowed.has(w.toLowerCase())
        && !own?.has(w.toLowerCase())))];
}

// Откуда запись слова игры — от человека или из набора: так её и записали нарочно. Закреплённое голосованием (auto) и
// перевод самой строки (machine) — та же служба, латиница там такая же ошибка
const DECIDED = new Set(['own', 'game', 'all', 'lib', 'pack']);

// Проверка слов игры. entries — слова с переводом [{ src, text, kind, alt, from }] (services/termstore.js), strings — строки
// игры, dict — переводы, skip — строки, собранные из слов (они верны по построению), guard — защищённые строки, packs —
// наборы слов (латиница из них — не ошибка), source — язык оригинала, people — имена китайской игры (gametext, zhPeople). Только
// вид и место: чинит spelling сама (fix), остальное — «перевести эти строки»
function checkTerms({ files = [], strings, dict, entries, lang, layout, guard = () => false, skip = new Set(), packs = defaultPacks(), source = '', people = null }) {
    const issues = [];
    const seen = new Set();
    const add = (kind, file, src, text, extra = {}) => {
        const key = `${kind}\n${src}\n${extra.word || ''}`;
        if (seen.has(key)) return;
        seen.add(key);
        issues.push({ kind, file, src, text, ...extra });
    };
    const translated = (s) => {
        if (typeof s !== 'string' || skip.has(s)) return null;
        const t = dict.get(s);
        return t !== undefined && t !== s ? t : null;
    };
    // Китайский оригинал: слова не отделены пробелами, и поиск слова игры — подстрокой: 教会 («Церковь») находится в 教会剑士
    // («научить волшебницу»), 天气 — внутри фраз о погоде. Там term — шум (38 из 38 заметок CLOCKWORK VALLEY), его не даём. Говорящий-
    // роль (客人 «Гость», 勇者 «Герой») — не имя: род и падеж у него меняются по фразе («гостья»), spelling — тоже шум
    const zh = source === 'zh';
    const names = entries.filter((e) => KINDS_SPELL.has(e.kind) && e.text && !(zh && e.kind === 'speaker' && people && !people.has(bareName(e.src))));
    const words = zh ? [] : entries.filter((e) => e.kind === 'word' && e.text);
    const nameFinder = makeMatcher(names);
    const wordFinder = makeMatcher(words);
    // Имена внутри составного слова игры: セイベル в セイベル・フォン・オルダン и セイベル人形. Составное пишет имя так же, как
    // само имя: «Сэйбл фон Ордан» при имени «Сэйбел» — ошибка написания. Граница катаканы — как у
    // findTerms: 虹の村 не ищется в カタリナ
    const partsCache = new Map();
    const partsOf = (e) => {
        if (!partsCache.has(e)) {
            const inside = names.filter((o) => o !== e && o.src !== e.src && [...o.src].length >= 2 && e.src.includes(o.src));
            partsCache.set(e, inside.length ? findTerms(e.src, makeMatcher(inside)).map((h) => h.item) : []);
        }
        return partsCache.get(e);
    };
    // latin: слова латиницей, которые так записаны нарочно, — слова игры от человека и из наборов (в нижнем регистре)
    const ownScript = OWN_SCRIPT[lang];
    const allowed = new Set();
    if (ownScript) {
        const put = (v) => { for (const w of String(v || '').match(LATIN) || []) allowed.add(w.toLowerCase()); };
        for (const e of entries) if (!e.from || DECIDED.has(e.from)) [e.text, ...(Array.isArray(e.alt) ? e.alt : [e.alt])].forEach(put);
        for (const pack of packs || []) for (const term of pack.terms || []) put(term[lang]);
    }
    // Слово из перевода, похожее на имя, бывает именем другого героя без записи («Maria» рядом с «Marisa»): если оно стоит
    // в строках, где нужного имени в оригинале нет, автоправку не даём — только отметку
    const elsewhere = new Map();
    const otherName = (near, srcWord) => {
        const k = `${near}\n${srcWord}`;
        if (!elsewhere.has(k)) {
            const re = new RegExp(`(^|[^\\p{L}\\p{N}])${near.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[^\\p{L}\\p{N}])`, 'u');
            let n = 0;
            for (const s2 of strings) {
                if (n >= 2) break;
                if (s2.normalize('NFKC').includes(srcWord)) continue;
                const t2 = dict.get(s2);
                if (typeof t2 === 'string' && re.test(t2)) n++;
            }
            elsewhere.set(k, n >= 2);
        }
        return elsewhere.get(k);
    };
    for (const s of strings) {
        const t = translated(s);
        if (t === null) continue;
        // lost: пустых пар в переводе больше, чем в оригинале
        if ((t.match(EMPTY_PAIR) || []).length > (s.match(EMPTY_PAIR) || []).length) add('lost', '', s, t);
        // Имена строки: найденные в оригинале и имена внутри найденных составных слов
        const inLine = [];
        for (const h of findTerms(s, nameFinder)) {
            inLine.push({ e: h.item, src: h.src });
            for (const part of partsOf(h.item)) inLine.push({ e: part, src: part.src });
        }
        for (const h of inLine) {
            const e = h.e;
            if (hasTerm(t, e.text, lang)) continue;
            // spelling: в переводе есть слово на расстоянии одной-двух правок от нужного (по основам: «Адину» ~ «Амину»)
            const target = stemOf(e.text, lang).find((x) => [...x].length >= 3);
            const tokens = t.match(WORD) || [];
            const near = target && tokens.find((w) => {
                const stem = stemOf(w, lang)[0];
                return stem && stem !== target && levenshtein(stem, target, 2) <= ([...target].length <= 5 ? 1 : 2);
            });
            // Не перевод другого имени той же строки. Только этой строки: запись セイベル人形 «Сэйбл» из прочих строк иначе прятала
            // «миледи Сэйбл» в строке с одним セイベル («Сэйбел»). Составное слово с этим же именем — не другое имя: в его записи
            // и бывает ошибка
            if (near && !inLine.some(({ e: o }) => o !== e && o.text && !o.src.includes(e.src) && hasTerm(near, o.text, lang))) {
                const right = (e.text.match(WORD) || []).find((w) => stemOf(w, lang)[0] === target) || e.text;
                const fix = swapVariant(t, near, right, lang);
                // Автоправку даём, только если «ошибка» похожа на имя: с заглавной и от четырёх букв. Иначе «in» у имени Rin
                // и «ring» превратились бы в имя в обычных фразах
                const nameLike = [...near].length >= 4 && near[0] !== near[0].toLowerCase() && !otherName(near, h.src);
                add('spelling', '', s, t, { word: e.src, expected: e.text, found: near, ...(nameLike && fix && fix !== t ? { fix } : {}) });
            }
        }
        for (const h of findTerms(s, wordFinder)) {
            const e = h.item;
            if (s.normalize('NFKC').trim() === h.src || hasTerm(t, e.text, lang, e.alt)) continue;
            add('term', '', s, t, { word: e.src, expected: e.text });
        }
        // spelling по набору (поле wrong): polish чинит только новые ответы, а прежние переводы (октябрьские строки) — здесь,
        // бесплатно, через «Исправить» и правку после пачек не от DeepL. Правка имени выше уже есть — её не перебиваем
        const right = fixSpellings(t, s, lang);
        if (right !== t && !issues.some((x) => x.kind === 'spelling' && x.src === s && x.fix)) {
            const was = t.match(WORD) || [];
            const now = right.match(WORD) || [];
            const k = was.findIndex((w, j) => w !== now[j]);
            add('spelling', '', s, t, { word: '', expected: now[k] || '', found: was[k] || '', fix: right });
        }
        // latin: слово от трёх латинских букв в переводе, а в оригинале латиницы нет — служба оставила слово непереведённым
        // («Luminous Core», «Simple Hiyoko»). Исправить — перевести строку заново: кнопка в «Проверке»
        if (ownScript && !guard(s)) {
            const found = strayLatin(s, t, lang, allowed);
            if (found.length) add('latin', '', s, t, { found: found.join(', ') });
        }
    }
    // long: название в списке — шрифт сжимается до 70%, рядом значок и «:99»
    if (layout) {
        const ctx = { actors: [], currency: '' };
        const small = Math.round(layout.font * 0.7);
        const column = (layout.width - layout.padding * 2) / 2 - layout.icon - textWidth(':99', small);
        for (const [name, data] of files) {
            if (!KINDS_LONG.includes(name)) continue;
            for (const row of Array.isArray(data) ? data : []) {
                const src = row?.name;
                const t = typeof src === 'string' && !guard(src) ? translated(src) : null;
                if (!t) continue;
                const width = textWidth(visible(t, ctx).text, small);
                if (width > column) add('long', name, src, t, { width: Math.round(width), max: Math.round(column) });
            }
        }
    }
    return issues;
}

module.exports = { checkGame, checkTerms, layoutOf, textWidth, glued, strayLatin };
