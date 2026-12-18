// Текст игры RPG Maker MV/MZ для перевода (services/translate.js): что переводить и как подставить
// перевод, ничего не сломав. Здесь только разбор и подстановка — без сети и без диска.
//
// Переводим только то, что игрок видит: реплики (401), прокрутку (405), варианты ответа (102 и их
// ветки 402), имя говорящего (101 у MZ), имена, описания и сообщения из базы (герои, классы,
// предметы, оружие, броня, навыки, состояния, враги), название карты на экране и термины меню.
// Не трогаем никогда: скрипты (355/655, 111, 122), команды плагинов (356/357), заметки (note; кроме надписи namePop/label над событием),
// имена файлов, переключателей и переменных, параметры плагинов.
//
// Главная защита: строка, которая встречается в коде игры (скрипты событий, заметки, параметры и
// код плагинов), не переводится. Игра сравнивает с ней — «$gameActors.actor(1).name() === 'アリス'»,
// плагин ищет предмет по имени из заметки, — и перевод сломал бы это сравнение.

// Поля базы данных, которые видит игрок. Ключ — имя файла data/<Имя>.json
const DATABASE = {
    Actors: ['name', 'nickname', 'profile'],
    Classes: ['name'],
    Items: ['name', 'description'],
    Weapons: ['name', 'description'],
    Armors: ['name', 'description'],
    Skills: ['name', 'description', 'message1', 'message2'],
    States: ['name', 'message1', 'message2', 'message3', 'message4'],
    Enemies: ['name'],
};
// Команды событий с видимым текстом: код → какие параметры (101: 4 — имя говорящего у MZ)
const SHOWN = { 401: [0], 405: [0], 101: [4] };
// Команды, текст которых — код: строки из них защищены. Комментарии (108/408) — тоже: плагины читают из них
// свои теги («<選択肢ヘルプ>»)
const CODE_COMMANDS = new Set([355, 655, 111, 122, 356, 357, 657, 108, 408]);
// Японские и китайские буквы: так отличаем текст от служебных значений
const CJK_TEXT = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u;
// «Переменная = 'текст'» (122, операнд «скрипт» из одной строки в кавычках) — так игры пишут цель задания,
// место и подобное, что потом выводят через \V[n]. Текст в кавычках — видимый, если сравнения с ним нет
const LITERAL = /^\s*(['"])((?:\\[\s\S]|(?!\1)[^\\\n])*)\1\s*$/;
// Значение JS-строки: «\\n» — перевод строки, «\\\\FS[18]» — «\\FS[18]» (код игры), «\\"» — кавычка
const unescapeJs = (s) => s.replace(/\\(u[0-9a-fA-F]{4}|[\s\S])/g, (all, c) => (c.length === 5 ? String.fromCharCode(parseInt(c.slice(1), 16)) : { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' }[c] ?? c));
// Только с японскими (китайскими) буквами: латиница в кавычках — обычно ключ («door_open»), не текст
const literalOf = (cmd) => {
    const m = cmd?.code === 122 && cmd.parameters?.[3] === 4 && typeof cmd.parameters[4] === 'string' ? cmd.parameters[4].match(LITERAL) : null;
    // Редкие экранирования (\\x41, \\u{…}, восьмеричные, перенос через «\\») не разбираем — такая строка остаётся кодом
    if (!m || /\\(?:x|u\{|[1-7]|0[0-9]|\r?\n)/.test(m[2])) return null;
    const value = unescapeJs(m[2]);
    return CJK_TEXT.test(value) ? [m[0], m[1], value] : null;
};
// Текст в JS-кавычках: обратная косая, кавычка и переводы строк — экранированные, иначе скрипт не разберётся
const jsQuote = (q, v) => `${q}${String(v).replace(/\\/g, '\\\\').replace(new RegExp(q, 'g'), `\\${q}`).replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}${q}`;


// Все списки команд файла: события карт (страницы), общие события, страницы отрядов
function commandLists(name, data) {
    if (/^Map\d+$/.test(name)) return (data?.events || []).flatMap((e) => (e?.pages || []).map((p) => p.list || []));
    if (name === 'CommonEvents') return (data || []).filter(Boolean).map((e) => e.list || []);
    if (name === 'Troops') return (data || []).filter(Boolean).flatMap((t) => (t.pages || []).map((p) => p.list || []));
    return [];
}

// Обход видимых строк файла: visit(строка, set, вид, команда) для каждой. Один обход — и для сбора, и для подстановки.
// Вид — откуда строка, где это важно: 'variable' — значение переменной из скрипта, имя таблицы базы ('Actors'), 'label' —
// надпись над событием карты (namePop в заметке)
function eachShown(name, data, visit, kinds = null) {
    for (const list of commandLists(name, data)) {
        for (const cmd of list) {
            const params = cmd?.parameters;
            if (!Array.isArray(params)) continue;
            // cmd — команда строки: по ней overlay узнаёт строки, уже заполненные репликой целиком (messagesOf)
            for (const i of SHOWN[cmd.code] || []) {
                if (isText(params[i])) visit(params[i], (v) => { params[i] = v; }, undefined, cmd);
            }
            // Варианты ответа: список строк; ветка «Когда …» (402) — тот же текст для редактора
            if (cmd.code === 102 && Array.isArray(params[0])) {
                params[0].forEach((s, i) => { if (isText(s)) visit(s, (v) => { params[0][i] = v; }); });
            }
            if (cmd.code === 402 && isText(params[1])) visit(params[1], (v) => { params[1] = v; });
            const lit = literalOf(cmd);
            if (lit && isText(lit[2])) {
                // Назад — в тех же кавычках
                visit(lit[2], (v) => { params[4] = jsQuote(lit[1], v); }, 'variable');
            }
        }
    }
    if (DATABASE[name]) {
        for (const row of data || []) {
            if (!row) continue;
            for (const key of DATABASE[name]) if (isText(row[key])) visit(row[key], (v) => { row[key] = v; }, name);
        }
    }
    if (/^Map\d+$/.test(name) && isText(data?.displayName)) visit(data.displayName, (v) => { data.displayName = v; });
    eachPopIn(name, data, visit);
    eachNoteIn(name, data, kinds, visit);
    if (name === 'System' && data) {
        for (const key of ['elements', 'skillTypes', 'weaponTypes', 'armorTypes', 'equipTypes']) {
            (data[key] || []).forEach((s, i) => { if (isText(s)) visit(s, (v) => { data[key][i] = v; }); });
        }
        if (isText(data.currencyUnit)) visit(data.currencyUnit, (v) => { data.currencyUnit = v; });
        const terms = data.terms || {};
        for (const key of ['basic', 'commands', 'params']) {
            (terms[key] || []).forEach((s, i) => { if (isText(s)) visit(s, (v) => { terms[key][i] = v; }); });
        }
        for (const [key, s] of Object.entries(terms.messages || {})) {
            if (isText(s)) visit(s, (v) => { terms.messages[key] = v; });
        }
    }
}

// Надпись над событием карты — плагин TMNamePop и его правки: «<namePop:宿屋 12,-8 red>» в заметке события. Плагин делит значение
// по пробелу: первое — текст (коды \C, \V — как в реплике), дальше сдвиг и цвет — их не трогаем. Игроку видно: на Copper Field это
// двери и NPC на 73 картах, и они оставались японскими (проверка 06.11)
const NAME_POP = /<([Nn]ame[Pp]op):([^ <>]*)([^<>]*)>/g;
// Перевод назад в заметку: пробел внутри текста — неразрывный (иначе плагин отрезал бы всё после первого слова), «<>» —
// долой (заметку разбирает движок по ним)
const popText = (v) => String(v).replace(/[<>]/g, '').trim().replace(/[ \t\r\n]+/g, '\u00A0');
// Та же надпись у Hakubox_MapLabel и похожих: «<label:魔法道具店,,,|10>», «<label: 村长, npc, 8, 0|0>». Плагин делит значение
// по запятой (и китайской «，»): первое — текст, дальше вид, сторона, сдвиг и условие. Пробелы вокруг текста он срезает сам, а
// внутри текста они ему не мешают. Над дверями города CLOCKWORK VALLEY — все 161 оставались китайскими (проверка 07.11)
const MAP_LABEL = /<([Ll]abel):(\s*)([^,，<>]*)([^<>]*)>/g;
const labelText = (v) => String(v).replace(/[,，<>]/g, '').replace(/[\r\n]+/g, ' ').trim();
// Надписи других плагинов — метка с текстом в заметке события или в комментарии его страницы (108/408). Без них надписи над NPC и
// дверями оставались в оригинале в 18 играх (проверка 07.11: KMS 679 у GILDED SPIRE, MOG 366 у Ember_Lighthouse, EventLabel 148 у Lantern Bay).
// EventLabel — «<LB:村>» (без текста «<LB>» плагин пишет имя события, а по имени события ищут — его не переводим); YEP_EventMiniLabel —
// «<Mini Label: 図書館>»; KMS_MapActiveMessage — «<ActiveMessage: 好忙...>», реплика над головой NPC; MOG_EventText — строка
// комментария «event_text : Wandering Merchant», плагин делит её по « : » (в переводе их не будет)
const tagText = (v) => String(v).replace(/[<>]/g, '').replace(/[\r\n]+/g, ' ').trim();
const tagParts = (m) => ({ head: `<${m[1]}${m[2]}`, text: m[3], rest: '>' });
// Виды надписей: метка и как перевод пишется назад. parts(m) — { head, text, rest }: head + text + rest — вся метка; only — только в
// заметке (note) или только в комментарии (comment)
const POPS = [
    { test: /<[Nn]ame[Pp]op:/, re: NAME_POP, back: popText, parts: (m) => ({ head: `<${m[1]}:`, text: m[2], rest: `${m[3]}>` }) },
    { test: /<[Ll]abel:/, re: MAP_LABEL, back: labelText, parts: (m) => ({ head: `<${m[1]}:${m[2]}`, text: m[3], rest: `${m[4]}>` }) },
    { test: /<LB:/, re: /<(LB)(:\s*)([^<>]*)>/g, back: tagText, parts: tagParts },
    { test: /<mini label:/i, re: /<(Mini Label)(:\s*)([^<>]*)>/gi, back: tagText, parts: tagParts },
    { test: /<(?:ActiveMessage|アクティブメッセージ)\s*:/i, re: /<(ActiveMessage|アクティブメッセージ)(\s*:\s*)([^<>]*)>/gi, back: tagText, parts: tagParts },
    { test: /^event_text : /i, re: /^(event_text : )((?:(?! : )[\s\S])*)([\s\S]*)$/gi, back: (v) => tagText(v).replace(/\s+:\s+/g, ': '),
        parts: (m) => ({ head: m[1], text: m[2], rest: m[3] }), only: 'comment' },
];
// Заметка (комментарий) без текста надписей — для защиты: метка и её поля остаются
const popsOff = (note, where = 'note') => POPS.reduce((n, k) => (k.only && k.only !== where ? n : n.replace(k.re, (...m) => { const x = k.parts(m); return `${x.head}${x.rest}`; })), note);

// Надписи в obj[key] (заметка события или строка комментария): visit(текст, set, 'label') для каждой с текстом; set пишет перевод в
// ту же метку
function eachPop(obj, visit, key = 'note', where = 'note') {
    for (const kind of POPS) {
        const note = obj[key];
        if (typeof note !== 'string' || (kind.only && kind.only !== where) || !kind.test.test(note)) continue;
        const found = [...note.matchAll(kind.re)].map((m) => ({ m, ...kind.parts(m) }));
        // Текст — без пробелов по краям: «村长 » перед запятой — то же слово, что и «村长»
        const texts = found.map((x) => x.text);
        const rebuild = () => {
            let out = '';
            let at = 0;
            found.forEach((x, j) => { out += `${note.slice(at, x.m.index)}${x.head}${texts[j]}${x.rest}`; at = x.m.index + x.m[0].length; });
            obj[key] = out + note.slice(at);
        };
        found.forEach((x, j) => {
            const src = x.text.trim();
            if (isText(src)) visit(src, (v) => { const t = kind.back(v); if (t) { texts[j] = t; rebuild(); } }, 'label');
        });
    }
}
// Все надписи файла: заметки событий карты и комментарии страниц
const isComment = (cmd) => (cmd?.code === 108 || cmd?.code === 408) && typeof cmd.parameters?.[0] === 'string';
function eachPopIn(name, data, visit) {
    if (/^Map\d+$/.test(name)) for (const ev of data?.events || []) if (ev) eachPop(ev, visit);
    for (const list of commandLists(name, data)) for (const cmd of list) if (isComment(cmd)) eachPop(cmd.parameters, visit, 0, 'comment');
}

// Видимый текст в метках заметок (note) базы и событий карты: страницы словаря, справка состояний, книга врагов, описания. Его рисует
// плагин — перевод пишем в ту же метку файла (как надписи над событиями), метка и остальная заметка остаются. В 20 английских играх
// это было ~3 400 строк по-английски (проверка 08.11). Только у включённых плагинов из таблицы: та же метка у
// другого плагина бывает ключом («<Category:>» — группа состояний, «<TE:>» — имя шаблона события). Общий признак «плагин передаёт
// метку в рисование» по исходнику не годится: имя собирают из частей («SG» + «説明» + номер, «desc» + i), и ложных находок больше
// верных. tag — «<Имя:текст>» (значение — как его берёт движок, meta), block — «<Имя>⏎…⏎</Имя>»; list — значение — строки JSON
// через запятую (по одной на страницу события); prefix — параметр плагина с приставкой к имени; late — по ходу игры не с базой
// (страницы словаря длинные, а открывают их редко)
const NOTE_TEXTS = [
    { plugin: /^SceneGlossary/, tag: /^SG(?:説明|Description|未入手説明|NoItemText|共通説明|CommonDescription)\d*$/, late: true },
    { plugin: /^StateHelp$/, block: /^(?:STATE_HELP|ステートヘルプ)$/ },
    { plugin: /EnemyBook$/, tag: /^desc\d$/ },
    { plugin: /^DescriptionExtend$/, tag: /^(?:ExtendDesc|拡張説明)$/, prefix: 'notePrefix' },
    { plugin: /^AdditionalDescription$/, tag: /^AD(?:Description|説明)$/ },
    { plugin: /^TMFutureSight$/, tag: /^fsText$/ },
    { plugin: /^NRP_AdditionalCCScene$/, block: /^ClassMessage$/ },
    { plugin: /^AB_QuestSystemByItem$/, tag: /^questNote$/ },
    { plugin: /^KRD_MZ_NeighborMessage$/, tag: /^msgText$/, list: true },
    { plugin: /^ProfileExtend$/, tag: /^PE(?:拡張|Extend)$/ },
];
// Ключи, которые плагин и рисует: группа словаря, вкладка предметов. По ним ищут (порядок групп и вкладок — в параметрах плагина),
// поэтому в файле не меняем — только на экране (extra). Значение — список через запятую
const NOTE_KEYS = [
    { plugin: /^SceneGlossary/, tag: /^SG(?:カテゴリ|Category)$/ },
    { plugin: /^YEP_X_ItemCategories$/, tag: /^MENU CATEGOR(?:Y|IES)$/i },
];
const NOTE_META = /<([^<>:]+)(:?)([^>]*)>/g;     // как DataManager.extractMetadata
// Метки заметок включённых плагинов игры (js/plugins.js): { texts, keys }. Приставка из параметра — к имени метки
function noteKindsOf(plugins) {
    const list = pluginList(plugins)?.list;
    const on = (Array.isArray(list) ? list : []).filter((p) => p && p.status !== false && typeof p.name === 'string');
    const pick = (table) => table.flatMap((k) => on.filter((p) => k.plugin.test(p.name)).slice(0, 1).map((p) => {
        const pre = k.prefix ? String(p.parameters?.[k.prefix] ?? '') : '';
        if (!pre) return k;
        const esc = pre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return { ...k, tag: new RegExp(`^${esc}(?:${k.tag.source.replace(/^\^|\$$/g, '')})$`, k.tag.flags) };
    }));
    const texts = pick(NOTE_TEXTS);
    const keys = pick(NOTE_KEYS);
    return texts.length || keys.length ? { texts, keys } : null;
}
// Перевод назад в метку: без «<>» (движок и плагины делят заметку по ним)
const noteBack = (v) => String(v).replace(/[<>]/g, '');
// Метки с текстом в заметке obj.note: visit(текст, set, 'note' | 'note-late'). set пишет перевод в ту же метку, пробелы по краям — как были
function eachNote(obj, kinds, visit) {
    const note = obj?.note;
    if (typeof note !== 'string' || !kinds?.texts?.length || !note.includes('<')) return;
    const found = [];
    for (const k of kinds.texts) {
        if (k.block) {
            for (const m of note.matchAll(/<([^<>\/:\r\n]+)>([\s\S]*?)<\/\1>/g)) {
                if (k.block.test(m[1].trim())) found.push({ at: m.index + m[1].length + 2, len: m[2].length, value: m[2], k });
            }
            continue;
        }
        for (const m of note.matchAll(NOTE_META)) {
            if (m[2] && k.tag.test(m[1].trim())) found.push({ at: m.index + m[1].length + 2, len: m[3].length, value: m[3], k });
        }
    }
    if (!found.length) return;
    found.sort((a, b) => a.at - b.at);
    const values = found.map((x) => x.value);
    const rebuild = () => {
        let out = '';
        let at = 0;
        found.forEach((x, j) => { out += note.slice(at, x.at) + values[j]; at = x.at + x.len; });
        obj.note = out + note.slice(at);
    };
    found.forEach((x, j) => {
        const kind = x.k.late ? 'note-late' : 'note';
        if (x.k.list) {
            // «"Текст","Текст2"» — плагин разбирает как JSON-массив: не разобрался — не трогаем
            let items;
            try { items = JSON.parse(`[${x.value}]`); } catch (e) { return; }
            if (!Array.isArray(items)) return;
            items.forEach((item, i) => {
                if (typeof item === 'string' && isText(item)) {
                    visit(item, (v) => { items[i] = noteBack(v); values[j] = items.map((it) => JSON.stringify(it)).join(','); rebuild(); }, kind);
                }
            });
            return;
        }
        // Справка блоком — построчно: строка «</Имя>» закрывает, переводы строк — как в заметке (\r\n у части игр)
        const eol = x.k.block && x.value.includes('\r\n') ? '\r\n' : '\n';
        const src = x.value.replace(/\r\n/g, '\n').replace(/^[ \t]*\n+|\n+[ \t]*$/g, '');
        const lead = x.value.match(/^\s*/)[0];
        const tail = x.value.slice(lead.length).match(/\s*$/)[0];
        const text = x.k.block ? src : x.value.trim();
        if (!isText(text)) return;
        visit(text, (v) => {
            const t = noteBack(v).trim();
            if (t) { values[j] = lead + (x.k.block ? t.replace(/\r?\n/g, eol) : t) + tail; rebuild(); }
        }, kind);
    });
}
// Заметки файла: строки базы и события карты
function eachNoteIn(name, data, kinds, visit) {
    if (!kinds?.texts?.length) return;
    if (DATABASE[name]) for (const row of Array.isArray(data) ? data : []) if (row) eachNote(row, kinds, visit);
    if (/^Map\d+$/.test(name)) for (const ev of data?.events || []) if (ev) eachNote(ev, kinds, visit);
}
// Ключи из таблицы (NOTE_KEYS): visit(ключ) — каждый элемент списка
function noteKeys(name, data, kinds, visit) {
    if (!kinds?.keys?.length || !(DATABASE[name] || /^Map\d+$/.test(name))) return;
    const rows = DATABASE[name] ? (Array.isArray(data) ? data : []) : (data?.events || []);
    for (const row of rows) {
        if (typeof row?.note !== 'string') continue;
        for (const m of row.note.matchAll(NOTE_META)) {
            if (!m[2] || !kinds.keys.some((k) => k.tag.test(m[1].trim()))) continue;
            for (const part of m[3].split(',')) if (isText(part.trim())) visit(part.trim());
        }
    }
}
// Заметка для защиты: текст меток из таблицы — долой (его видит игрок, это не ключ), метки и остальное — как были. И поля меток
// целиком: защита делит строку и по пробелам, и ключ из нескольких слов в метке («<コマンド:スキル/Special Skills>» у
// Keke_VariableActorCommand — тип навыка по имени) не защищался — перевод типа в System.json ломал команду (indexOf → -1, проверка 08.11)
const FIELD_SEPARATORS = /[:,，/|\r\n]+/;
function noteCode(note, kinds, out) {
    let n = note;
    if (kinds?.texts?.length) {
        const row = { note };
        // Знак-заглушка вместо текста: пустой перевод set не пишет
        eachNote(row, kinds, (s, set) => set('\u0001'));
        n = row.note;
    }
    out.push(n);
    for (const m of popsOff(n).matchAll(NOTE_META)) {
        if (!m[2]) continue;
        for (const part of m[3].split(FIELD_SEPARATORS)) {
            const t = part.trim();
            if (t && /\s/.test(t) && t.length <= 60) out.push(t);
        }
    }
}

// Строки кода файла: из скриптов и команд плагинов событий, из заметок базы. Их значения — защищены. Текст надписи над событием
// (namePop, label) в заметке — не код, его видит игрок: из защиты его убираем, а метка и её сдвиг остаются
// commands — если передан, туда же строки команд плагинов (356, 357): по ним плагины портретов узнают говорящего (makeGuard)
function codeStrings(name, data, out, commands = null, kinds = null) {
    for (const list of commandLists(name, data)) {
        for (const cmd of list) {
            if (!CODE_COMMANDS.has(cmd?.code) || !Array.isArray(cmd.parameters) || literalOf(cmd)) continue;
            if (isComment(cmd)) { out.push(popsOff(cmd.parameters[0], 'comment')); continue; }
            const to = commands && (cmd.code === 356 || cmd.code === 357) ? (v) => { out.push(v); commands.push(v); } : (v) => out.push(v);
            const walk = (v) => { if (typeof v === 'string') to(v); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
            walk(cmd.parameters);
        }
    }
    const notes = (rows) => (Array.isArray(rows) ? rows : []).forEach((r) => { if (typeof r?.note === 'string') noteCode(r.note, kinds, out); });
    if (DATABASE[name] || name === 'Troops') notes(data);
    if (/^Map\d+$/.test(name)) {
        if (typeof data?.note === 'string') out.push(data.note);
        for (const ev of Array.isArray(data?.events) ? data.events : []) {
            if (typeof ev?.note === 'string') noteCode(popsOff(ev.note), kinds, out);
        }
    }
}

// Видимый текст в командах плагинов: всплывающие уведомления, журнал, надписи на картинках, варианты выбора своего окна. Команда —
// код, её строку в файле не меняем (сравнение или разбор плагина сломался бы), перевод — только на экране (display, rpg-fixes).
// В 44 играх из 84 этот текст оставался в оригинале (проверка 07.11: журнал DUSK FIELD — 6 932 строки, варианты
// LL_GalgeChoiceWindow в одной из игр). MV (356): текст — всё после имени команды (движок делит строку по пробелу, плагин склеивает
// обратно): «D_TEXT текст [размер]» (DTextPicture; число в конце — размер шрифта), «ShowInfo текст» (GetInformation),
// «addLog текст» (TMLogWindow), «CommonPopup add text:текст …». MZ (357): аргумент, чьё имя — текст (text, message, messageText,
// choiceText, alternateText_cte, newDescription, label …), и внутри JSON (варианты LL_GalgeChoiceWindow — список структур с label).
// Имя файла, код, идентификатор («door_open», «RoomB HS 8» тоже пройдёт, но на экране его не рисуют) — не текст
const MV_TEXT = /^(D_TEXT|ShowInfo|addLog)[ \t]+([\s\S]*\S)[ \t]*$/;
const MV_POPUP = /^CommonPopup[ \t]+add\b[^\n]*?[ \t]text:([^ \t\n]+)/;
// Цель задания DestinationWindow (triacontane, префикс «DW_», имя команды — без учёта регистра): «DW_SET_DESTINATION текст» и
// «DW_SET_DESTINATION_WITH_ICON значок текст» (и японские имена). Текст — все слова после имени (и значка) через пробел, как их
// склеивает плагин (concatAllArguments); «\n» буквами делит цель на строки, и окно рисует каждую отдельно — на экран идёт каждая.
// Цели в Ivory Spire (103 команды) оставались английскими (16.12)
const DW_COMMAND = /^DW_(SET_DESTINATION|目標設定|SET_DESTINATION_WITH_ICON|アイコン付き目標設定)$/i;
function destinationLines(command) {
    const args = String(command).split(' ');
    const m = DW_COMMAND.exec(args.shift());
    if (!m) return null;
    if (/ICON|アイコン/i.test(m[1])) args.shift();
    return args.join(' ').split('\\n').filter((s) => s.trim());
}
const MZ_TEXT_ARG = /^(?:\w*(?:text|message|msg|description)|log|label|caption|choices?\d*|destination)(?:_cte)?(?::json)?$/i;
const IDENTIFIER = /^[^\s]*(?:_|[a-z][A-Z])[^\s]*$/;
const shownArg = (v) => typeof v === 'string' && isText(v) && (CJK_TEXT.test(v) || /\p{L}{2}/u.test(plainOf(v)))
    && !PATH_LIKE.test(v.trim()) && !CODE_LIKE.test(v) && (CJK_TEXT.test(v) || !IDENTIFIER.test(plainOf(v).trim()));
function commandTexts(name, data, visit) {
    const walk = (v, key, depth) => {
        if (typeof v === 'string') {
            if (depth < 6 && /^\s*[[{"]/.test(v)) {
                let inner;
                try { inner = JSON.parse(v); } catch (e) { inner = undefined; }
                if (inner !== undefined && inner !== null && typeof inner !== 'number' && typeof inner !== 'boolean') { walk(inner, key, depth + 1); return; }
            }
            if (MZ_TEXT_ARG.test(key) && !PARAM_NOT.test(key) && shownArg(v)) visit(v);
        } else if (Array.isArray(v)) v.forEach((x) => walk(x, key, depth));
        else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k, depth);
    };
    for (const list of commandLists(name, data)) {
        for (const cmd of list) {
            const p = cmd?.parameters;
            if (!Array.isArray(p)) continue;
            if (cmd.code === 356 && typeof p[0] === 'string') {
                const goal = destinationLines(p[0]);
                if (goal) { for (const line of goal) if (shownArg(line)) visit(line); continue; }
                const m = p[0].match(MV_TEXT);
                const text = m ? (m[1] === 'D_TEXT' ? m[2].replace(/[ \t]+\d+$/, '') : m[2]) : p[0].match(MV_POPUP)?.[1];
                if (shownArg(text)) visit(text);
            }
            if (cmd.code === 357 && p[3] && typeof p[3] === 'object') walk(p[3], '', 0);
        }
    }
}

// Защита: видимая строка, которая встречается в коде игры как отдельное значение, не переводится. Из кода
// один раз собираем «куски» — и проверка строки мгновенная (поиск каждой строки по мегабайтам плагинов
// занимал бы на большой игре минуты, а сервер всё это время стоял бы):
//   scripts — строки из команд событий и заметок: сама строка, строки в кавычках и части через
//             разделители («<Drop: 薬草 3>» → «Drop», «薬草», «3»; «ShowPicture 森の入口» → «森の入口»);
//   plugins — служебные параметры плагинов (js/plugins.js; видимые — подписи, подсказки — переводятся) и
//             строки в кавычках из кода плагинов (без комментариев)
const SEPARATORS = /[\s<>:,;=()[\]{}"'`+|/\\!?&]+/;
const QUOTED = /'((?:[^'\\\n]|\\.){1,200})'|"((?:[^"\\\n]|\\.){1,200})"|`([^`\n]{1,200})`/g;

function addPieces(pieces, str) {
    const s = String(str);
    if (!s) return;
    pieces.add(s);
    pieces.add(s.trim());
    for (const part of s.split(SEPARATORS)) if (part) pieces.add(part);
    for (const m of s.matchAll(QUOTED)) {
        const q = m[1] ?? m[2] ?? m[3] ?? '';
        if (!q) continue;
        pieces.add(q);
        // И значение строки — как его видит игра: «\\FS[18]…\\n…» в скрипте сравнивается с «\FS[18]…⏎…»
        if (q.includes('\\')) pieces.add(unescapeJs(q));
        for (const part of q.split(SEPARATORS)) if (part) pieces.add(part);
    }
}

// Комментарии исходника плагина (шапка /*: … */ с @default, примерами и справкой) — не код: строки оттуда
// не защищаем, иначе «ゲーム終了» из справки плагина меню не дал бы перевести команду меню
const JS_PARTS = /`(?:\\[\s\S]|[^\\`])*`|(['"])(?:\\.|(?!\1)[^\\\n])*\1|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
const stripComments = (source) => String(source).replace(JS_PARTS, (m) => (m[0] === '/' ? ' ' : m));

// Строки в кавычках из исходного кода плагина. Экранирование — как в JS: «\\C[2]» в коде — это «\C[2]»
function quotedOf(source, out) {
    for (const m of stripComments(source).matchAll(QUOTED)) {
        const raw = m[1] ?? m[2] ?? m[3] ?? '';
        let q = raw;
        try { q = JSON.parse(`"${raw.replace(/"/g, '\\"')}"`); } catch (e) { /* как есть */ }
        out.push(q);
    }
}

// Параметры плагинов (js/plugins.js), которые видит игрок: команды меню, подсказки, подписи окон. О том,
// что это, говорит имя параметра: «helpText», «Command Name», «テキスト1», «statusName» — текст; «fileName»,
// «ピクチャ1», «BGM», «Switch», «Font» — нет. Значение — с японскими (китайскими) буквами: английские значения
// обычно служебные. Значение параметра бывает JSON в строке (списки и структуры MV/MZ) — внутрь тоже.
// Одинаковые строки переводятся одинаково везде (словарь общий), поэтому сравнение «команда меню ==
// параметр symbol» после перевода сходится
const PARAM_TEXT = /text|name|label|command|title|help|desc|message|msg|term|caption|vocab|format|word|display|header|symbol|テキスト|名|表示|ヘルプ|説明|メッセージ|用語|コマンド|タイトル|見出し|ラベル|文字|文本|说明|内容|描述|标题|名称/i;
// Имена событий, общих событий, карт и отрядов не переводятся, и плагин ищет по ним как есть — такие
// параметры («Event Name», «Common Event») тоже не трогаем
const PARAM_NOT = /file|image|img|pict|bitmap|graphic|bgm|bgs|(?:^|[^a-z])se(?:[^a-z]|$)|sound|audio|face|char|font|switch|variable|script|eval|code|cond|note|tag|key|anim|path|folder|dir|icon|url|event|common[ _-]?ev|troop|map|事件|开关|变量|脚本|图片|文件|音效|图标|地图|条件|ピクチャ|画像|ファイル|音|スイッチ|変数|スクリプト|フォント|アイコン|顔|歩行|フォルダ|条件|タグ|メモ|キー|イベント|マップ/i;
// Путь к файлу («amina/other/クリック音１», «img/pictures/x.png») и код («$gameVariables.value(4)») — не текст
const PATH_RE = /^[^\s/]*\/[^\s]*$|\.(?:png|jpe?g|webp|gif|ogg|m4a|mp3|wav|webm|mp4|json|js)$/i;
// Коды игры (\C[2], \I[5]) — не часть пути: «\C[2]完了» — текст
const PATH_LIKE = { test: (v) => PATH_RE.test(String(v).replace(CODE, '')) };
const CODE_LIKE = /\$game|\$data|\bthis\.|=>|\bfunction\b|\)\s*;|\b(?:var|let|const|return)\s/;

// Номера переменных, что игра показывает через «\V[n]» (в тексте файла JSON — «\\V[n]»): text — исходник файла данных или plugins.js
function varRefs(text, out) {
    for (const m of String(text).matchAll(/\\+V\[(\d+)\]/gi)) out.add(Number(m[1]));
    return out;
}
// Строка латиницей в переменной (122 «переменная = 'Find the blue key'»): английская игра пишет так цель задания, место, имя и
// показывает её через «\V[n]». В 19 английских играх таких было 2 932 разных строки (проверка 08.11) — на экране
// по-английски. С ней же события и сравнивают, поэтому файл и переменная — как были, перевод — только на экране (rpg-fixes подменяет
// «\V[n]» при рисовании). Ключ и путь («door_open», «img/x»), код и переменная, которую «\V[n]» не показывает, — не текст.
// shown — номера переменных (varRefs). Возвращает (команда) → строка | null
const LATIN_WORDS = /\p{L}{2,}[\s,.'’!?-]+\p{L}|^\p{Lu}\p{Ll}+[.!?]?$/u;
function latinVars(shown) {
    return (cmd) => {
        const p = cmd?.code === 122 ? cmd.parameters : null;
        if (!p || p[3] !== 4 || typeof p[4] !== 'string' || !shown.size) return null;
        const m = p[4].match(LITERAL);
        if (!m || /\\(?:x|u\{|[1-7]|0[0-9]|\r?\n)/.test(m[2])) return null;
        const v = unescapeJs(m[2]);
        if (CJK_TEXT.test(v) || v.length > 200 || !isText(v) || !LATIN_WORDS.test(v.replace(CODE, ' ')) || PATH_LIKE.test(v) || CODE_LIKE.test(v) || /_/.test(v) && !/\s/.test(v)) return null;
        for (let n = Math.min(p[0], p[1]); n <= Math.max(p[0], p[1]) && n - p[0] < 1000; n++) if (shown.has(n)) return v;
        return null;
    };
}

// Типы параметров из шапки плагина (/*: … */ и /*~struct~Имя: … */): «@param msgAdvanceSeName» +
// «@type file» — это имя файла, сколько бы ни было «Name» в названии. text — строковые параметры
// (string, multiline_string и их списки), not — всё остальное: файлы, числа, переключатели, выбор из списка
function pluginParamTypes(source) {
    const text = new Set();
    const not = new Set();
    const note = new Set();      // @type note — многострочный текст или код: на экран, если имя говорит «текст»
    for (const block of String(source).match(/\/\*[:~][\s\S]*?\*\//g) || []) {
        let name = null;
        // Параметр без @type в RPG Maker — строка
        const untyped = () => { if (name && !text.has(name) && !not.has(name)) text.add(name); name = null; };
        for (const line of block.split(/\r?\n/)) {
            const p = line.match(/@param\s+(\S+)/);
            if (p) { untyped(); name = p[1]; continue; }
            // Команды плагина и их аргументы — не параметры: их @type к параметру не относится
            if (/@(?:command|arg)\b/.test(line)) { untyped(); continue; }
            const ty = line.match(/@type\s+(\S+)/);
            if (name && ty) {
                const t = ty[1].toLowerCase();
                if (/^struct</.test(t)) { name = null; continue; }   // поля структуры — в её блоке
                if (t === 'note') note.add(name);
                (/^(?:multiline_)?string(?:\[\])?$/.test(t) ? text : not).add(name);
                name = null;
            }
        }
        untyped();
    }
    return { text, not, note };
}

// 'file' — переводим в plugins.js (имя говорит: подпись, подсказка), 'display' — шапка говорит «строка», а
// имя ничего не говорит («難易度»): такой может оказаться ключом, по которому плагин ищет, — в файле не
// меняем (и защищаем), переводим только на экране; false — не текст
// latin — игра английская (sourceOf): там подписи меню и окон плагинов латиницей, и их не переводили вовсе (30 игр, проверка 07.11:
// Wren 290, Winter-Gate 281, Starling 217). Латинское значение — текст, если имя параметра — подпись (LATIN_KEY), в значении есть слово, и
// это не путь, не код и не идентификатор («door_open», «menuStatus»). Только на экран, как у параметров без справки: такое значение
// бывает и ключом, по которому плагин ищет
const LATIN_KEY = /name|text|command|title|help|format|label|message|vocab/i;
const LATIN_NOT = /^(?:true|false|none|null|undefined|on|off|auto|default|#?[0-9a-f]{3,8}|rgba?\(.*\))$/i;
const paramKind = (key, value, types, latin = false) => {
    if (typeof value !== 'string' || PATH_LIKE.test(value.trim()) || CODE_LIKE.test(value)) return false;
    if (latin && !CJK_TEXT.test(value)) {
        const plain = plainOf(value).trim();
        return isText(value) && LATIN_KEY.test(key) && !PARAM_NOT.test(key) && !types?.not.has(key) && !types?.note?.has(key)
            && /\p{sc=Latin}{2}/u.test(plain) && !IDENTIFIER.test(plain) && !LATIN_NOT.test(plain) && plain.length <= 200 && !/[{}[\]]/.test(plain) ? 'display' : false;
    }
    if (!CJK_TEXT.test(value) || !isText(value) || PARAM_NOT.test(key)) return false;
    // Многострочный текст плагина (Drill: «详细说明JP») — только на экран: в файле это может быть и код
    if (types?.note?.has(key)) return PARAM_TEXT.test(key) ? 'display' : false;
    if (types?.not.has(key)) return false;
    if (PARAM_TEXT.test(key)) return 'file';
    if (types?.text.has(key)) return 'display';
    // Шапка о параметре молчит (плагин без справки): короткая подпись — только на экран, в файле — как была
    return value.length <= 40 && !/[<>{}[\]]/.test(value) ? 'display' : false;
};
const isParamText = (key, value, types) => paramKind(key, value, types) === 'file';

// Список плагинов из js/plugins.js и место, где он стоит в файле. Не разобрался — null. Файл — код JS, а не JSON: его правят руками,
// и движку годятся комментарии «//», висячая запятая, ключи без кавычек и строки в одинарных кавычках (Storm Wharf, Stone_Bay и ещё
// три игры, проверка 07.11). Строгий JSON не разбирался — тексты плагинов не читались, а защитой становилась каждая строка в
// кавычках. Поэтому второй заход — без этого; строки в двойных кавычках не трогаем
const JSON_STRING = String.raw`"(?:\\.|[^"\\\n])*"`;
const SINGLE = /'((?:\\.|[^'\\\n])*)'/;
const looseJson = (src) => src
    .replace(new RegExp(`(${JSON_STRING})|${SINGLE.source}|\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/`, 'g'), (m, str, single) => str ?? (single !== undefined ? JSON.stringify(unescapeJs(single)) : ' '))
    .replace(new RegExp(`(${JSON_STRING})|,(\\s*[\\]}])`, 'g'), (m, str, close) => str ?? close)
    .replace(new RegExp(`(${JSON_STRING})|([{,]\\s*)([\\p{L}_$][\\p{L}\\p{N}_$]*)(\\s*:)`, 'gu'), (m, str, before, key, colon) => str ?? `${before}"${key}"${colon}`);
function pluginList(source) {
    const m = String(source).match(/\$plugins\s*=\s*(\[[\s\S]*\])\s*;?/);
    if (!m) return null;
    const at = { start: m.index + m[0].indexOf(m[1]), length: m[1].length };
    for (const text of [m[1], looseJson(m[1])]) {
        try { return { list: JSON.parse(text), ...at }; } catch (e) { /* следующий заход */ }
    }
    return null;
}

// Обход параметров плагинов: visit(значение, имя параметра, set). Вложенный JSON после замены — снова в строку
function eachParam(list, visit) {
    const walk = (obj, k, key, depth, changed) => {
        const v = obj[k];
        if (typeof v === 'string') {
            if (depth < 5 && /^\s*[[{"]/.test(v)) {
                let inner;
                try { inner = JSON.parse(v); } catch (e) { inner = undefined; }
                if (inner !== undefined && (typeof inner === 'string' || (inner && typeof inner === 'object'))) {
                    const box = [inner];
                    let dirty = false;
                    walk(box, 0, key, depth + 1, () => { dirty = true; });
                    if (dirty) { obj[k] = JSON.stringify(box[0]); changed(); }
                    return;
                }
            }
            visit(v, key, (nv) => { obj[k] = nv; changed(); }, plugin);
        } else if (v && typeof v === 'object') {
            for (const kk of Object.keys(v)) walk(v, kk, Array.isArray(v) ? key : kk, depth, changed);
        }
    };
    let plugin = '';
    for (const p of Array.isArray(list) ? list : []) {
        if (p && p.status !== false && p.parameters && typeof p.parameters === 'object') {
            plugin = String(p.name || '');
            for (const k of Object.keys(p.parameters)) walk(p.parameters, k, k, 0, () => {});
        }
    }
}

// Параметры плагинов: служебные — в защиту (out), видимые — в text (если передан), имена параметров — в keys.
// types — Map(имя плагина → типы параметров из его шапки, pluginParamTypes)
function pluginParams(source, out, text, keys, types, display, latin = false) {
    const parsed = pluginList(source);
    if (!parsed) { quotedOf(source, out); return; }
    eachParam(parsed.list, (v, key, set, plugin) => {
        if (keys) keys.add(key);
        const kind = paramKind(key, v, types?.get(plugin), latin && !!display);
        if (kind === 'file') { if (text) text.push(v); return; }
        out.push(v);
        if (kind === 'display' && display) display.push(v);
    });
}

// js/plugins.js с переводом видимых параметров: tr(строка) → перевод или undefined. Ничего не перевели — null
function overlayPlugins(source, tr, types) {
    const parsed = pluginList(source);
    if (!parsed) return null;
    let changed = 0;
    eachParam(parsed.list, (v, key, set, plugin) => {
        if (!isParamText(key, v, types?.get(plugin))) return;
        const t = tr(v);
        if (t !== undefined && t !== v) { set(t); changed++; }
    });
    if (!changed) return null;
    const src = String(source);
    return src.slice(0, parsed.start) + JSON.stringify(parsed.list) + src.slice(parsed.start + parsed.length);
}

// Метки плагинов в строке: «<e7>», «<WordWrap>»
const TAG_MARKS = /<[^<>\n]{1,30}>/g;

// Строки из кода плагинов защищают слабее: строка, равная имени параметра плагина («常時ダッシュ» в
// getParam(['AlwaysDash', '常時ダッシュ'])), — это чтение параметра, а не сравнение с текстом; стандартное
// слово меню (exempt — из словаря терминов) кодом плагинов не защищаем: плагин сравнивает «アイテム» с
// аргументом своей команды в событии, а команды событий не переводятся. Скрипты, заметки и файлы — защищают всё
function makeGuard({ exempt = () => false, ...opts } = {}) {
    return guardFrom(guardSets(opts), exempt);
}

// Наборы защиты отдельно от проверки: разбор игры хранится на диске (services/translate.js, кэш разбора), а функцию туда не
// положить — кладём наборы, проверку собираем заново (guardFrom). exempt — не в наборах: он от словаря терминов
function guardSets({ scripts = [], commands = [], plugins = '', pluginFiles = [], types = null } = {}) {
    const values = [...scripts];
    const keys = new Set();
    const params = [];
    pluginParams(plugins, params, null, keys, types);
    values.push(...params);
    const pieces = new Set();
    for (const v of values) addPieces(pieces, v);
    // Имена, по которым плагин узнаёт говорящего: из команд плагинов (StandPicture Vega …) и параметров плагинов (список имён
    // TRP_Skit). Не из скриптов: «$gameParty.leader().name() == 'アリス'» сравнивает имя героя, а не подпись реплики
    const speakers = new Set();
    for (const v of [...commands, ...params]) addPieces(speakers, v);
    const literals = [];
    for (const src of pluginFiles) quotedOf(src, literals);
    const weak = new Set();
    for (const v of literals) if (!keys.has(v)) addPieces(weak, v);
    return { pieces, speakers, weak };
}

function guardFrom({ pieces, speakers, weak }, exempt = () => false) {
    const has = (set, s) => set.has(s) || set.has(String(s).trim());
    const test = (s) => has(pieces, s) || (has(weak, s) && !exempt(s));
    // И без меток плагина: имя говорящего «艾丝妲<e7>» (Hakubox_NPCTachie — метка выбирает картинку) плагин сравнивает со своим
    // списком без метки. Переведённое «Эста<e7>» он не узнавал — портрет пропадал. Окно имени переводится на экране.
    // И подпись говорящего первой строкой — «Sumire：», «\C[4]【Maren】\C[0]»: плагин портретов (TRP_Skit, StandPictureManager) ищет
    // имя в начале строки реплики, а переведённая подпись имени уже не содержит — портреты гасли у всех (Ashen Crown — 13 932
    // реплики, проверка 07.11). Подпись с защищённым именем остаётся в файле, на экране — переводом (rpg-fixes, startMessage)
    return (s) => {
        if (test(s)) return true;
        const bare = String(s).replace(TAG_MARKS, '').trim();
        if (bare && bare !== String(s).trim() && test(bare)) return true;
        const name = bare.replace(/\\C\[\d+\]/gi, '').trim().replace(/^【([^】]+)】$/, '$1').replace(/^([^:：]+?)\s*[:：]$/, '$1').trim();
        return !!name && name !== bare && (has(speakers, name) || (has(weak, name) && !exempt(name)));
    };
}

// Видимые параметры плагинов — для перевода в plugins.js
function pluginTexts(source, types) {
    const text = [];
    pluginParams(source, [], text, null, types);
    return text;
}

// Строковые по шапке параметры с ничего не говорящим именем — только для экрана; latin — и латинские подписи английской игры
function pluginDisplayTexts(source, types, latin = false) {
    const display = [];
    pluginParams(source, [], null, null, types, display, latin);
    return display;
}

// Строки с японским в коде плагинов (без комментариев): подписи настроек, пункты меню, реплики, которые
// плагин выводит сам. В файлах их не меняем — переводятся только на экране (rpg-fixes, «перевод на экране»):
// игра внутри видит прежнюю строку, и её сравнения не ломаются
// Отладку и ошибки (console.log(…), throw new Error(…)) на экран не выводят — за них службе не платим
// Косая черта — не повод считать строку путём: «操作説明（1/3）操作», «オート/スキップ/ログ» — подписи. Путь
// к файлу игры отсекает сервис (имя совпадает с файлом игры), здесь — только расширения файлов
const FILE_EXT = /\.(?:png|jpe?g|webp|gif|ogg|m4a|mp3|wav|webm|mp4|json|js|txt|csv)$/i;
const DEBUG_CALLS = /\bconsole\.\w+\s*\([^;\n]*|\b(?:throw\s+new\s+\w*|new\s+\w*Error)\s*\([^;\n]*/g;
function pluginLiterals(source) {
    const out = [];
    quotedOf(stripComments(source).replace(DEBUG_CALLS, ''), out);
    return out.filter((q) => q.length <= 300 && !q.includes('${') && CJK_TEXT.test(q) && isText(q) && !FILE_EXT.test(q.trim()) && !CODE_LIKE.test(q));
}

// Шаблоны из кода плагинов: \`所持SP：\${sp()}\` → «所持SP：%1», \`\${day}日目／30日\` → «%1日目／30日». Переводятся
// с подстановками %1, %2 (служба их не видит, как коды игры), а на экране rpg-fixes узнаёт нарисованную строку
// по шаблону и ставит значения в перевод: «所持SP：6» → «SP: 6»
const TEMPLATE = /`((?:[^`\\$]|\\[\s\S]|\$(?!\{)|\$\{[^{}`]*\})*)`/g;
function pluginTemplates(source) {
    const out = [];
    for (const m of stripComments(source).replace(DEBUG_CALLS, '').matchAll(TEMPLATE)) {
        if (!m[1].includes('${')) continue;
        let n = 0;
        // Экранирование — как в JS: «\\n» — перевод строки, «\\\\C[2]» — «\\C[2]», как его увидит экран
        const key = m[1].replace(/\$\{[^{}`]*\}/g, () => `%${++n}`)
            .replace(/\\(.)/g, (all, c) => ({ n: '\n', t: '\t', r: '' }[c] ?? c));
        const fixed = key.replace(/%\d+/g, '');
        // Подстановки вплотную («%1%2») не разделить при узнавании; мало японского в постоянной части — шаблон
        // подходил бы к чему угодно
        if (n > 6 || key.length > 300 || /%\d+%\d+/.test(key) || (fixed.match(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/gu) || []).length < 2
            || !isText(fixed) || CODE_LIKE.test(key)) continue;
        out.push(key);
    }
    return out;
}

// Служебные коды RPG Maker и плагинов: \C[2], \N[1], \V[3], \I[64], \{, \!, \., \|, \^, \>, \<, \$,
// коды плагинов \FS[24], \PX[10], теги <WordWrap>, подстановки %1. Переводчик их не видит: на их месте
// метки <x i="N"/>, которые все четыре службы сохраняют (режим XML/HTML).
// Код с аргументом — одной меткой целиком: и с цифрами после букв (\F1[SLN_Huan] у LL_StandingPicture — иначе служба
// видела «1[SLN_Huan]» и переводила имя картинки), и с кодом внутри (\I[\V[19]]), и с <…> (\js<…>, пустое окно имени
// \nc<>). Скобка не закрыта — как раньше, до первой «]». INLINE — те же коды без переводов строк (её же берут
// spaceCodes, utils/tlcheck.js и sounds.js).
// Условие варианта ответа MPP_ChoiceEX и похожих — «Костюм en(v[452]==10) if(v[452]>=5)»: тоже код, одной меткой с пробелом перед
// ним. Как текст служба его выбрасывала или переводила («Костюм, если (s[27])»), а вариант «\\n[943] en(false)» получал
// выдуманный текст — на экране открывались скрытые варианты (33 игры, 4 302 варианта, проверка 07.11)
// «%power», «%mp_cost» (их подставляет HelpWindow_Extension в описание навыка) и «%s» — тоже код: переведённое «%мощность»
// плагин уже не узнаёт. После цифры («100%off») — не код
const INLINE = /\\[A-Za-z]+\d*(?:\[(?:[^\[\]\n]|\[[^\[\]\n]*\])*\]|<[^<>\n]{0,60}>)|\\[A-Za-z]+(?:\[[^\]\n]*\])?|\\[{}!.|^<>$\\]|<[^<>\n]{1,60}>|%\d+|(?<![0-9%])%[a-z]+(?:_[a-z]+)*\b|[ \t]*\b(?:if|en)\((?:[^()\n]|\([^()\n]*\))*\)/;
const CODE = new RegExp(`${INLINE.source}|[\\r\\n]+`, 'g');

// Текст — то, в чём после кодов игры остаются буквы или цифры: «\\V[7]» (значение переменной) и «\\I[64]» —
// не текст, переводить в них нечего
// Окно имени — тоже текст: строка из одного «\\n<Orc>» (имя над следующим окном) не читалась вовсе, и имя оставалось английским
// (734 реплики в 10 играх, проверка 07.11). Имя из кода («\\n<\\N[1]>») — по-прежнему не текст
const NAME_BOX_TEXT = /\\n[cr]?<([^<>\n]{1,60})>/gi;
function isText(s) {
    return typeof s === 'string' && /[\p{L}\p{N}]/u.test(s.replace(NAME_BOX_TEXT, ' $1 ').replace(CODE, ''));
}

// Парные коды: цвет `\\C[n]текст\\C[0]` и окно имени `\\n<Имя>` (плагины YEP и подобные). Служба видит их одной
// меткой `<c i="N">текст</c>` — текст остаётся внутри, и она не может увести его наружу или потерять, как две
// отдельные метки. Окно имени — пара всегда: имя внутри переводится (и в импорте не мешает сверке кодов), если
// в нём нет кода или подстановки (`\\n<\\N[1]>` — имя героя из игры, остаётся кодом). Коды оформления вокруг имени
// (`\\n<\\c[27]リゼ\\c>`, BOX_CODES) — плоские метки внутри пары. Пара без текста внутри («\\C[3]\\I[5]\\C[0]») — просто коды
const { BOX_CODES } = require('./terms.js');
// Внутри имени бывают и коды со значением — «\\n<Vanessa (lv.\\V[23])>» (Frost Grove — 6 968 реплик): плоские метки внутри пары, имя
// переводится. Хоть один знак имени — не код: «\\n<\\N[1]>» остаётся кодом
const NAME_INNER = String.raw`${BOX_CODES}*(?:\\[VNPI]\[\d+\])*[^<>\\%\n](?:[^<>\\%\n]|\\[VNPI]\[\d+\]){0,39}${BOX_CODES}*`;
const PAIR = new RegExp(String.raw`(\\n[cr]?<)(${NAME_INNER})(>)|\\C\[([1-9]\d*)\]((?:(?!\\C\[)[\s\S])*?)(\\C\[0\])`, 'gi');

// Коды → метки. pairs: true — ещё и парные (`<c i="N">`); без него — как раньше, только плоские метки.
// codes[N] — открывающий код пары; pairs[N] = { close, inside } — закрывающий и номера плоских меток внутри
function protect(s, { pairs = false } = {}) {
    const codes = [];
    const found = {};
    const flat = (part) => part.replace(CODE, (m) => {
        codes.push(m);
        // Перевод строки — тоже метка: службы склеивают строки как хотят
        return `<x i="${codes.length - 1}"/>`;
    });
    if (!pairs) return { text: flat(s), codes, pairs: found };
    let text = '';
    let at = 0;
    for (const m of s.matchAll(PAIR)) {
        const name = m[1] !== undefined;
        const inner = name ? m[2] : m[5];
        if (!name && !isText(inner)) continue;
        text += flat(s.slice(at, m.index));
        codes.push(name ? m[1] : `\\C[${m[4]}]`);
        const n = codes.length - 1;
        const from = codes.length;
        text += `<c i="${n}">${flat(inner)}</c>`;
        found[n] = { close: name ? m[3] : m[6], inside: codes.slice(from).map((_, j) => from + j) };
        at = m.index + m[0].length;
    }
    return { text: text + flat(s.slice(at)), codes, pairs: found };
}

// Набор кодов строки для сверки двух строк (импорт перевода): плоские коды, у пар — ещё и закрывающий. Текст
// внутри пары (имя в окне имени) не в счёт
function codeSet(s) {
    const p = protect(s, { pairs: true });
    return [...p.codes, ...Object.values(p.pairs).map((x) => x.close)].sort();
}

// Вернуть коды на место. Нет какого-то кода, лишний или повтор — перевод негоден: null (строка останется
// оригинальной). Пробелы, которые службы ставят вокруг меток, у кодов не нужны. pairs — из protect: пара должна
// прийти целой, с текстом внутри и с теми же плоскими метками внутри; иначе null (вызывающий пробует плоскими)
function restore(translated, codes, pairs = {}) {
    const seen = new Set();
    let bad = false;
    let src = String(translated || '');
    // Пары — первыми: внутри может быть плоская метка, её обработает общий разбор ниже
    const done = new Set();
    src = src.replace(/<c\s+i\s*=\s*"(\d+)"\s*>([\s\S]*?)<\/c\s*>/g, (m, n, inner, offset, whole) => {
        const i = Number(n);
        const pair = pairs[i];
        const inside = [...inner.matchAll(/<x\s+i\s*=\s*"(\d+)"/g)].map((x) => Number(x[1]));
        const want = pair?.inside || [];
        if (!pair || done.has(i) || !/[\p{L}\p{N}]/u.test(inner.replace(/<[^<>]*>/g, ''))
            || inside.length !== want.length || !want.every((w) => inside.includes(w))) { bad = true; return ''; }
        done.add(i);
        const text = inner.trim();
        const prev = whole[offset - 1];
        const next = whole[offset + m.length];
        // Пробелы по краям текста — снаружи пары, а не внутри цвета (если снаружи пробела ещё нет). Слово вплотную
        // за закрывающим кодом («Name\C[0]и») — пробел после него, а не перед: spaceCodes ставит его перед кодом,
        // и он попал бы в цвет. Окончание того же слова («Меч</c>ом») — без пробела, код в конец слова сдвинет polish
        const lead = /^\s/.test(inner) && prev !== undefined && !/\s/.test(prev) ? ' ' : '';
        const glued = pair.close === '\\C[0]' && next !== undefined && new RegExp(`^${WORD}`, 'u').test(next) && new RegExp(`${WORD}$`, 'u').test(text) && !/\d$/.test(text)
            && !endingAt(whole.slice(offset + m.length));
        const trail = (/\s$/.test(inner) || glued) && next !== undefined && !/\s/.test(next) ? ' ' : '';
        return `${lead}${codes[i]}${text}${pair.close}${trail}`;
    });
    if (bad || done.size !== Object.keys(pairs).length || /<\/?c\b/.test(src)) return null;
    const out = src.replace(/\s*<x\s+i\s*=\s*"(\d+)"\s*\/?>\s*(?:<\/x>)?/g, (m, n, offset, whole) => {
        const i = Number(n);
        if (i >= codes.length || seen.has(i) || pairs[i]) { bad = true; return ''; }
        seen.add(i);
        const code = codes[i];
        // Пробел до и после метки — как был в оригинале у слов вокруг, кроме переводов строки и %1
        const before = /^\s/.test(m) && !/^[\r\n]/.test(code) && offset > 0 ? ' ' : '';
        const after = /\s$/.test(m) && !/^[\r\n]/.test(code) && offset + m.length < whole.length ? ' ' : '';
        return `${before}${code}${after}`;
    });
    // Метки пар (и закрывающие коды) в seen не входят: всё остальное — каждый плоский код ровно один раз
    if (bad || seen.size !== codes.length - done.size || /<\/?x\b/.test(out)) return null;
    return spaceCodes(out);
}

// В японском между словами пробелов нет, и службы часто так и оставляют метку вплотную: «одна\\C[2]дочь» —
// на экране «однадочь». Цвет, имя, значок или переменная между двумя буквами — граница слов: ставим пробел
// перед кодами. Паузы и управление выводом (\\. \\| \\! \\{ \\>) стоят и внутри слова («Н\\.\\.\\.нет») — их
// не трогаем; переводы строк — тоже, там граница и так есть. Цифра перед кодом («50\\C[0]G») — число с
// единицей, слитно, как в оригинале. Японские, китайские и корейские буквы (имя без перевода) — без
// пробелов: у них их между словами нет
const WORD = '(?![\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Hangul}])[\\p{L}\\p{N}]';
// Буква самого кода — не слово: «\n<\V[201]>Текст» — не «n» вплотную к коду (было «\n <\V[201]>», окно имени ломалось)
const GLUED = new RegExp(`(?<!\\\\[A-Za-z]*\\d*)(${WORD})((?:${INLINE.source})+)(?=${WORD})`, 'gu');
const WORDY = /\\[CNIVP]\[/i;
// Окончание слова за закрывающим цветом: служба закрыла цвет на основе слова, а окончание оставила снаружи («<c>Меч</c>ом»,
// «<c>Ryan</c>s»). Пробел перед ним разорвал бы слово на экране. Отдельные короткие слова за кодом вплотную («Name\C[0]и»,
// «»\C[0]в фонтан» — так в сохранённых переводах dev, 06.11) — не окончания: им пробел нужен. «и» без запятой — чаще союз;
// «а», «у», «я», «е» вплотную к слову без запятой — чаще окончание. Языки перевода — ru, en, de: окончания по письму не пересекаются
const ENDINGS = new Set(('ом ем ём ой ою ею ам ям ах ях ами ями ов ев ёв ую юю ого ому ым ых ыми ими а я у ю е ы '
    + 's es ed e en em er ern ens n ns').split(' '));
const endingAt = (rest) => ENDINGS.has(String(rest).match(/^[\p{L}\p{M}]+/u)?.[0] || '');
function spaceCodes(s) {
    return s.replace(GLUED, (m, before, codes, offset, whole) => (WORDY.test(codes) && !/\p{N}/u.test(before)
        && !(/^(?:\\C\[0\])+$/i.test(codes) && endingAt(whole.slice(offset + m.length))) ? `${before} ${codes}` : m));
}

// Шаблоны с подстановками («%1／30日目・%2») служба переводит лучше, когда вместо меток стоят числа: «Day 71/30 ·
// 83», а не «%1 / Day 30: %2». Числа — такие, которых в строке нет; после перевода — обратно в %1, %2.
// Не вышло (число потерялось или повторилось) — null: такую строку переводим прежним способом, с метками
const SAMPLES = ['71', '83', '94', '62', '57', '48', '39', '26', '15'];
function numberTemplate(s) {
    if (!/%\d/.test(s)) return null;
    const digits = String(s).replace(/%\d+/g, ' ').match(/\d+/g) || [];
    const pool = SAMPLES.filter((x) => !digits.some((d) => d.includes(x) || x.includes(d)));
    const map = {};
    const count = {};
    let used = 0;
    const text = String(s).replace(/%(\d+)/g, (m, n) => {
        if (!map[n]) map[n] = pool[used++];
        count[n] = (count[n] || 0) + 1;
        return map[n] || m;
    });
    if (used > pool.length || Object.values(map).some((v) => !v)) return null;
    return { text, map, count };
}
function numbersBack(t, { map, count }) {
    let out = String(t);
    for (const [n, v] of Object.entries(map)) {
        const re = new RegExp(`(?<![0-9])${v}(?![0-9])`, 'g');
        if ((out.match(re) || []).length !== count[n]) return null;
        out = out.replace(re, `%${n}`);
    }
    return out;
}

// Перевод на экране: «…» в шрифте перевода (японский M PLUS) — во всю клетку, точки посередине, а «・・・»
// японских строк служба иногда оставляет как есть. Показываем обычными точками
function displayText(s) {
    return String(s).replace(/[…⋯]/g, '...').replace(/‥/g, '..').replace(/・{2,}/g, (m) => (m.length >= 3 ? '...' : '..'));
}

// ---- Реплика целиком ----------------------------------------------------------------------------------------
// Окно сообщения RPG Maker — это 101 и идущие за ним 401, по строке на команду. Автор рвёт фразу по ширине окна,
// и служба, получив строки по одной, переводит обрывки. Поэтому «тело» реплики (строки без подписи говорящего)
// уходит службе одним куском; строки хранятся и подставляются теми же командами, число и порядок команд не меняются
// (сохранения и перемотка не страдают). Ключ тела в общем словаре — его строки через «\n».
const { LABEL_NAME, LABEL_BRACKET, LABEL_WINDOW } = require('./terms.js');

// Невидимый знак на конце куска: «эта строка продолжается следующей» — игра (rpg-fixes, rewrap) склеивает такие
// строки в абзац и переносит по настоящей ширине окна. Сервер ширину окна не знает: у облачка, лица, \FS она своя
const FLOW = '⁠';
const plainOf = (s) => String(s).replace(CODE, '');
// Перевод потерял весь текст: в оригинале с кодами («\C[9]アルベルト\C[0]:») были буквы, в переводе остались одни коды
// («\C[9]\C[0]:»). Так DeepL отвечает на метки вокруг имени. Строка без кодов не в счёт: у звука («……っ♪» → «♪») букв и не бывает
const lostText = (src, out) => {
    const letters = (v) => /[\p{L}\p{N}]/u.test(plainOf(v));
    const flat = String(src).replace(/[\r\n]+/g, '');
    return plainOf(flat) !== flat && letters(src) && !letters(out);
};
// Конец фразы: японская и китайская пунктуация, закрывающие скобки, а также точка, двоеточие и «;» латиницы — в английской
// игре автор рвёт строки после предложения, и это деление нужно сохранить. Запятая и «、» фразу не кончают
const SENTENCE_END = /[。！？!?…・」』】）)～~♪♥❤ー.:;：；"”’»]$/u;
// Строка со скобки, сноски или тире — новый пункт: «─反政府活動の…» в сводке новостей склеивался с прошлым пунктом в абзац
// («…деятельности — В провинции Ордан…», проверка на Copper Field 06.11)
const OPENERS = /^[「『（(【・※─―—]/;
const NAME_PAIR = new RegExp(String.raw`\\n[cr]?<${NAME_INNER}>`, 'gi');
// Длиннее — по строкам: огромная реплика ухудшает перевод и нечем честно поделить обратно (строк в окне обычно ≤ 4)
const MAX_BODY_LINES = 8;
const MAX_BODY_CHARS = 600;
// Японские, китайские, корейские буквы и полноширинная пунктуация: между ними пробелов нет
const FULL_WIDTH = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}　-〿＀-￯ー…]/u;

// Первая строка целиком — подпись говорящего («\C[2]Имя\C[0]:», «Имя：», «【Имя】», «\n<Имя>»); регулярки — те же, что у
// слов игры (utils/terms.js). Строка «Имя：слова» — не подпись, а реплика: тело начинается с неё.
// Подпись и без двоеточия и скобок: короткая первая строка (до 24 знаков и трёх слов, впереди можно ◆ и коды), а следующая —
// с кавычки или скобки: «Kaori» ⏎ «"Whoa!!"», «◆Huh?» ⏎ «"Listen…"» (ROSE HAVEN — 28 тыс., Copper_Mill — 10 тыс. реплик,
// проверка 07.11). Без этого подпись склеивалась с речью, а строка подписи, общая у многих реплик, получала подсказку чужой реплики
// и показывала чужой текст. Без значка впереди такая строка не кончается концом фразы («Hm?» ⏎ «"…"» — реплика)
const BARE_LABEL = /^[ 　]*([◆◇■□●○★☆▼▽]?)[ 　]*(\p{L}[^\s:：]*(?: [^\s:：]+){0,2}[:：]?)[ 　]*$/u;
const QUOTE_START = /^[ 　]*[「『"“'‘(（【\[]/u;
// Японская или китайская строка без значка и двоеточия — подпись, только если похожа на имя или роль: без знаков и кавычек
// внутри и не на хирагану — так кончаются глагол и частица («ええと» ⏎ «（…）», «はい» ⏎ «「…」», «今回の仕事は» ⏎ «「団長」な» —
// реплика). Обращение на конце — имя («お姉さん», «ばあちゃん»). Пробелов там нет, и правило «до трёх слов» ничего не отсекало:
// замер 08.11 на играх dev — у Storm Wharf подписями остались 5055 из 5086 строк (木こり, 酔っ払い — снова по строкам, как до правила),
// у Hollow Spire, Stone_Post, GILDED SPIRE и Briar_Gate из 96 ложных осталось 15 (длинные заголовки: «人類史上最も売れたゲーム»)
const CJK_LETTER = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u;
const CJK_INNER = /[、。，．！？!?…‥「」『』“”（）()]/u;
const HONORIFIC_END = /(?:さん|ちゃん|くん|さま|たん|ちゃま|どの)$/u;
const cjkPhrase = (s) => CJK_LETTER.test(s) && (CJK_INNER.test(s) || (/\p{sc=Hiragana}$/u.test(s) && !HONORIFIC_END.test(s)));
function bareLabel(line, next) {
    if (typeof next !== 'string' || !QUOTE_START.test(plainOf(next))) return '';
    const m = plainOf(line).match(BARE_LABEL);
    if (!m || [...m[2]].length > 24 || !/\p{L}/u.test(m[2]) || /[,、，]$/.test(m[2]) || (!m[1] && SENTENCE_END.test(m[2]) && !/[:：]$/.test(m[2]))) return '';
    if (!m[1] && !/[:：]$/.test(m[2]) && cjkPhrase(m[2].trim())) return '';
    return m[2].replace(/[:：]$/, '').trim();
}
function labelOnly(line, next) {
    const m = line.match(LABEL_WINDOW) || line.match(LABEL_NAME) || line.match(LABEL_BRACKET);
    return (!!m && !isText(line.slice(m.index + m[0].length))) || !!bareLabel(line, next);
}

// Ширина видимого текста строки в полных знаках: японский — 1, латиница и цифры — полтора знака на два
const widthOf = (s) => [...plainOf(s)].reduce((n, ch) => n + (FULL_WIDTH.test(ch) ? 1 : 0.5), 0);
// Автор рвёт фразу, когда строка заполнена: у перенесённой посреди фразы строки ширина не меньше этого. Короткие строки
// («\C[6]ゴブリン\C[0]», «\C[3]攻撃力\C[0]─20» — список параметров, подпись над репликой) — отдельные пункты, их не склеиваем
// (проба на настоящей игре склеила характеристики врага в кашу)
const MIN_FLOW_WIDTH = 10;

// Латиница (английский перевод японской игры) рвёт фразу по ширине японского окна: «We'll convert any ⏎ items or equipment ⏎
// you found in» — строки короче MIN_FLOW_WIDTH, и по строкам служба переводила обрывки («вы нашли в», Fallow Hearth 06.11). Что фраза
// идёт дальше, видно по второй строке: она со строчной буквы — или первая кончается запятой. Список («Attack 30 ⏎ Defense 20»),
// подпись и новая фраза начинаются с заглавной — остаются по строкам. Японские строки это правило не трогает
const LATIN_END = /[\p{sc=Latin}\d'’,]$/u;
const LOWER_START = /^\p{Ll}/u;
const latinFlow = (end, start) => LATIN_END.test(end) && /\p{sc=Latin}/u.test(start.trimStart()[0] || '')
    && (LOWER_START.test(start.trimStart()) || end.endsWith(','));

// Звуки и вздохи (utils/sounds.js): строка из одних звуков службе не нужна, и в реплике она — жёсткая граница. Модуль берём
// при первом вызове: sounds.js сам берёт отсюда коды игры (INLINE), и при загрузке друг друга они бы не увидели
let soundsMod = null;
const sounds = () => (soundsMod ||= require('./sounds.js'));

// Строка из одного кода со значением (\V[302], \N[1]) перед строкой с частицы — это одна фраза: «\V[302]⏎に勝負を挑みますか？»
// по строкам DeepL переворачивает («Вы примите вызов?»), целиком — «Challenge \V[302]?»
const VALUE_CODE_LINE = /^[ 　]*\\[VNP]\[\d+\][ 　]*$/i;
const PARTICLE_START = /^[ 　]*(?:から|[にをがはのとでへも])/;
// Строка с цвета — новый пункт, только если похожа на пункт: «\C[3]情報\C[0]─…», «\C[3]攻撃力：\C[0]20» (список, характеристика)
// или прошлая строка кончила фразу. Посреди фразы цвет — просто слово: «…出現します、⏎\C[17]広場の…» по строкам дало «…зомби, ⏎
// Мы рекомендуем», а «…どっちで⏎\C[27]…» — значок \I[2] один на строке (замер 06.11)
const COLOR_START = /^[ 　]*\\C\[\d+\]/i;
const COLOR_ITEM = /^[ 　]*\\C\[[1-9]\d*\](?:(?!\\C\[)[^\n])*?(?:[─―—:：][ 　]*\\C\[0\]|\\C\[0\][ 　]*[─―—:：])/i;

// Граница между строками мягкая — фраза продолжается: обе строки с текстом, первая заполнена и не кончается концом фразы,
// вторая не открывает скобку и не начинается с тире, не стоит по центру (отступ шире двух «　») и не пункт с цвета; или первая —
// один код со значением, а вторая начинается с частицы. quoted — первая строка внутри 「」, 『』 или скобки （）, что на ней не
// закрылась: тогда граница мягкая и после конца фразы — по строкам служба закрывает и открывает кавычку или скобку у каждой
// строки (замер 06.11; мысли героини «（…♥ ⏎ …♥）»). Строка с 『 внутри открытой кавычки — цитата в цитате, а не
// новый пункт: «「ピップさんは……、⏎『昼から飲む酒は最高』と言っていました」» по строкам DeepL открывал на второй строке свою «
// и писал «Говорил» с большой буквы (Storm Wharf). Новая 「 — по-прежнему новый пункт.
// Строка из одних звуков — граница всегда жёсткая. Остальные — жёсткие, как у автора
function isSoft(a, b, quoted = false) {
    if (sounds().isSoundLine(a) || sounds().isSoundLine(b)) return false;
    if (VALUE_CODE_LINE.test(a) && isText(b)) return PARTICLE_START.test(plainOf(b));
    if (!isText(a) || !isText(b)) return false;
    const end = plainOf(a).trimEnd();
    const start = plainOf(b);
    const nested = quoted && start.trimStart().startsWith('『');
    if (!end || (OPENERS.test(start.trimStart()) && !nested) || /^[ 　]{3,}/.test(start)) return false;
    if (COLOR_ITEM.test(b) || (COLOR_START.test(b) && SENTENCE_END.test(end))) return false;
    // Список «Метка: значение» — обе строки с «Слово:»: «West: Lost Woods» ⏎ «East: Mt. Tarragon» склеивался в одну фразу
    // (GrandpasSaga, pale crossing, oaken quay — проверка 07.11)
    if (LIST_ITEM.test(plainOf(a).trimStart()) && LIST_ITEM.test(start.trimStart())) return false;
    return quoted || (!SENTENCE_END.test(end) && (widthOf(end) >= MIN_FLOW_WIDTH || latinFlow(end, start)));
}
const LIST_ITEM = /^\p{Lu}[\p{L}\d .'-]{0,24}[:：]\s/u;

// Открыта ли 「, 『 или скобка （ ( в конце каждой строки (счёт с первой строки тела): незакрытая кавычка или скобка — фраза идёт
// дальше. Счёт у кавычек и скобок свой: «1)» в списке или лишняя «）» не закрывает 「
const QUOTE_CLOSE = { '」': '「', '』': '「', '）': '（', ')': '（' };
const QUOTE_OPEN = { '「': '「', '『': '「', '（': '（', '(': '（' };
function quotesOpen(lines) {
    const depth = { '「': 0, '（': 0 };
    return lines.map((l) => {
        for (const ch of plainOf(l)) {
            if (QUOTE_OPEN[ch]) depth[QUOTE_OPEN[ch]]++;
            else if (QUOTE_CLOSE[ch] && depth[QUOTE_CLOSE[ch]] > 0) depth[QUOTE_CLOSE[ch]]--;
        }
        return depth['「'] > 0 || depth['（'] > 0;
    });
}

// Тело реплики, если оно годится в единицу: ≥2 строк, хоть одна мягкая граница, нет защищённых, переводов строки и тегов
// плагинов внутри строки (<WordWrap>, <br>, <center> — это про строку, склейка в абзац их сломала бы), не длиннее предела.
// Иначе null — строки идут по одной. Без мягких границ (список характеристик, «подпись + строка») целиком хуже: DeepL ломает
// метки при любых настройках, а повторы оплачиваются 2–4 раза (замер 05.11). n — сколько в теле строк с текстом (вес хода).
// keep(ключ тела) — тело без мягких границ всё же единица: до 06.11 единицей было любое тело из ≥2 строк с текстом, и его
// сохранённый перевод (служба, файл перевода, «Править») лежит под ключом тела (services/translate.js, readGameText)
function bodyOf(lines, guard = () => false, keep = () => false) {
    if (lines.length < 2 || lines.length > MAX_BODY_LINES || lines.reduce((n, l) => n + l.length, 0) > MAX_BODY_CHARS) return null;
    if (lines.some((l) => /[\r\n]/.test(l) || /<[^<>\n]{1,60}>/.test(l.replace(NAME_PAIR, '')))) return null;
    const text = lines.filter(isText);
    if (!text.length || text.some((l) => guard(l))) return null;
    const open = quotesOpen(lines);
    const soft = lines.slice(1).map((l, i) => isSoft(lines[i], l, open[i]));
    return soft.some(Boolean) || (text.length >= 2 && keep(lines.join('\n'))) ? { lines, soft, n: text.length } : null;
}

// Строка тела, которая получает свой кусок перевода: строка с текстом или код со значением, склеенный мягкой границей
// со следующей («\V[302]» + «に勝負を…»). Остальные строки без текста («……») остаются на месте
const shownAt = (lines, soft, k) => isText(lines[k]) || !!soft[k] || !!soft[k - 1];

// Подпись и тело одной реплики по её строкам (401 подряд после 101): { from — сколько строк в подписи (0 или 1), body, kept } или
// null. was(строки) — реплика переведена раньше, и её тело — как тогда (splitsOf, kept): 'alt' — деление на подпись и тело наоборот,
// 'cur' — нынешнее. Строка, которую с тех пор сравнивает код (подпись с именем из плагина портретов, makeGuard), остаётся в теле, как
// тогда: в файл её кусок не пишется (services/translate.js, overlay), на экран идёт кусок перевода реплики (displayDict)
function messageOf(lines, guard, keep, was) {
    if (!Array.isArray(lines) || lines.length < 2 || lines.some((l) => typeof l !== 'string')) return null;
    let from = labelOnly(lines[0], lines[1]) ? 1 : 0;
    const how = was ? was(lines) : undefined;
    if (how === 'alt' && lines.length - (1 - from) >= 2) from = 1 - from;
    const kept = how === 'alt' || how === 'cur';
    const body = bodyOf(lines.slice(from), kept ? () => false : guard, keep);
    return body ? { from, body, kept } : null;
}

// Правила реплики менялись (08.11), и у реплики, переведённой раньше, тело при нынешних правилах — другой ключ или вовсе не тело:
// подпись из трёх слов, коды перед 【】, подпись без двоеточия («Well then:» — больше не подпись), подпись с именем из плагина портретов
// теперь защищена (тело с ней — по строкам). Записанный перевод не находился, и реплика вставала в оригинале до нового, платного
// перевода (Orla's Errand: «Sketchy Fortune Teller:», ~17 тыс. реплик в 44 играх). visit({ all, lines, from, cur, alt, guarded }) — для
// реплик, у которых может быть другое тело: cur — ключ нынешнего тела, alt — ключ тела при делении на подпись и тело наоборот (если в нём
// ≥2 строк), guarded — в нынешнем теле есть защищённая строка. Только ключи: тела проверяет storedSplit у тех, где нашлась запись
function splitsOf(name, data, guard, visit) {
    for (const list of commandLists(name, data)) {
        for (let i = 0; i < list.length; i++) {
            if (list[i]?.code !== 101) continue;
            const lines = [];
            for (let j = i + 1; list[j]?.code === 401 && typeof list[j].parameters?.[0] === 'string'; j++) lines.push(list[j].parameters[0]);
            i += lines.length;
            if (lines.length < 2) continue;
            const from = labelOnly(lines[0], lines[1]) ? 1 : 0;
            const body = lines.slice(from);
            const alt = lines.length - (1 - from) >= 2 ? lines.slice(1 - from).join('\n') : null;
            const guarded = body.some((l) => guard(l));
            if (alt || guarded) visit({ all: lines.join('\n'), lines, from, cur: body.join('\n'), alt, guarded });
        }
    }
}

// Как делить реплику из splitsOf: так, чтобы записанный перевод показал больше её строк; поровну — по нынешним правилам. has(ключ) — есть
// ли запись. По нынешним: подпись — своей записью, тело — записью тела, если оно единица, иначе записями строк. Наоборот: тело — записью
// под alt, если и там тело — единица (защиту не смотрим: так его и переводили). 'alt' — делить наоборот, 'cur' — нынешнее тело единицей
// вопреки защищённой строке (held), undefined — по нынешним правилам
function storedSplit(x, has, guard) {
    const body = x.lines.slice(x.from);
    const held = x.guarded && !!bodyOf(body, () => false, () => true);
    const alt = !!x.alt && has(x.alt) && !!bodyOf(x.lines.slice(1 - x.from), () => false, () => true);
    if (!alt && !(held && has(x.cur))) return undefined;
    const shown = (ls) => ls.filter((l) => isText(l) && has(l)).length;
    const label = (from) => (from && isText(x.lines[0]) && has(x.lines[0]) ? 1 : 0);
    const whole = (held || !!bodyOf(body, guard, () => true)) && has(x.cur);
    const now = label(x.from) + (whole ? body.filter(isText).length : shown(body));
    if (alt && label(1 - x.from) + x.lines.slice(1 - x.from).filter(isText).length > now) return 'alt';
    return held && has(x.cur) ? 'cur' : undefined;
}

// Обход реплик файла: visit({ key, lines, soft, n, cmds, speaker }) для каждого тела-единицы. 401 без 101 (так
// выводят плагины и тесты) единицей не бывает. 105/405 (прокрутка) — по строкам: окно прокрутки не переносит строки.
// keep — как у bodyOf, was — как у messageOf: у всех, кто обходит реплики игры, те же, что при разборе игры (text.units, text.was),
// иначе тела разойдутся
function messagesOf(name, data, guard, visit, keep, was) {
    for (const list of commandLists(name, data)) {
        for (let i = 0; i < list.length; i++) {
            if (list[i]?.code !== 101) continue;
            const cmds = [];
            for (let j = i + 1; list[j]?.code === 401 && typeof list[j].parameters?.[0] === 'string'; j++) cmds.push(list[j]);
            const m = messageOf(cmds.map((c) => c.parameters[0]), guard, keep, was);
            if (!m) continue;
            const speaker = typeof list[i].parameters?.[4] === 'string' ? list[i].parameters[4] : '';
            visit({ key: m.body.lines.join('\n'), ...m.body, cmds: cmds.slice(m.from), speaker, kept: m.kept });
            i += cmds.length;
        }
    }
}

// Ширина строк автора — чтобы узнать рамку, которую рисует картинка игры: окно сообщений прозрачное и шире картинки, а
// автор подгонял строки под картинку (rpg-fixes, drawnFrame). Ширина — в японских знаках: полноширинный — 1, латиница и
// цифры — ½, коды сняты, \N[n] — имя героя, \V[n] — три цифры, значок \I[n] — 1,5. Отдельно реплики без лица и с лицом
// (у них строка начинается после лица). Не самая длинная строка, а 99,9-я доля: строка, которую автор сам вывел за рамку,
// ширину не задаёт; у игры поменьше доля — почти самая длинная, рамка выходит только шире. Строки со сменой размера шрифта
// (\{, \}, \FS[n]) не меряем. Японских строк меньше 300 или меньше половины всех — null: строки переносил переводчик или
// плагин, рамку по ним не узнать.
// latin — игра на латинице (английская): буква латиницы в шрифте игры разной ширины, и счёт знаков рамку не даёт. Тогда сами строки
// автора (переводы строки внутри одной 401 — тоже границы строк) возле той же 99,9-й доли по числу знаков — до 31 строки на вид
// (lines.text, lines.face, по возрастанию) и место доли среди них (at); игра меряет их своим шрифтом, ставит по ширине и берёт строку
// на этом месте (rpg-fixes, drawnFrame): порядок по числу знаков у латиницы неточен, а около доли он поправится. Склейка ручных переносов (softJoin)
// дала английским играм длинные абзацы, и окно переносило их по своей ширине мимо рамки-картинки (DUSK FIELD, проверка 08.11)
const WIDE = /[ᄀ-ᅟ‐-‧‰-⁞←-⯿⺀-꓏가-힣豈-﫿︰-﹏！-｠￠-￦\u{1f000}-\u{1faff}\u{20000}-\u{3fffd}]/u;
const JAPANESE = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u;
const LATIN_LINE = /\p{sc=Latin}/u;
function widestLines(files, { latin = false } = {}) {
    const names = new Map();
    let currency = '';
    for (const [name, data] of files) {
        if (name === 'Actors' && Array.isArray(data)) data.forEach((a, k) => { if (typeof a?.name === 'string') names.set(k, a.name); });
        if (name === 'System' && typeof data?.currencyUnit === 'string') currency = data.currencyUnit;
    }
    const width = (line) => {
        const text = line.replace(/\\V\[\d+\]/gi, '000').replace(/\\[NP]\[(\d+)\]/gi, (m, n) => names.get(Number(n)) || '').replace(/\\G/gi, () => currency);
        const icons = (text.match(/\\I\[\d+\]/gi) || []).length;
        let w = icons * 1.5;
        for (const ch of plainOf(text)) if (!/[​⁠﻿]/.test(ch)) w += WIDE.test(ch) ? 1 : 0.5;
        return w;
    };
    const plain = [];
    const face = [];
    let all = 0;
    for (const [name, data] of files) {
        for (const list of commandLists(name, data)) {
            for (let i = 0; i < list.length; i++) {
                if (list[i]?.code !== 101) continue;
                const to = list[i].parameters?.[0] ? face : plain;
                for (let j = i + 1; list[j]?.code === 401 && typeof list[j].parameters?.[0] === 'string'; j++) {
                    for (const line of latin ? list[j].parameters[0].split(/\r?\n/) : [list[j].parameters[0]]) {
                        all++;
                        const shown = plainOf(line);
                        if (/\\[{}]|\\FS\[/i.test(line)) continue;
                        if (latin ? JAPANESE.test(shown) || !LATIN_LINE.test(shown) : !JAPANESE.test(shown)) continue;
                        to.push(latin ? { w: width(line), line } : width(line));
                    }
                }
            }
        }
    }
    if (plain.length + face.length < 300 || (plain.length + face.length) * 2 < all) return null;
    const rank = (a) => Math.round(0.999 * (a.length - 1));
    if (latin) {
        const near = (a) => {
            if (a.length < 30) return { list: [], at: 0 };
            a.sort((x, y) => x.w - y.w);
            const from = Math.max(0, rank(a) - 15);
            return { list: a.slice(from, rank(a) + 16).map((x) => x.line), at: rank(a) - from };
        };
        const [t, f] = [near(plain), near(face)];
        return { text: 0, face: 0, lines: { text: t.list, face: f.list }, at: { text: t.at, face: f.at } };
    }
    const top = (a) => (a.length < 30 ? 0 : a.sort((x, y) => x - y)[rank(a)]);
    return { text: top(plain), face: top(face) };
}

// Нужен ли пробел при склейке строк: между японскими буквами — нет, между латинскими словами — да
const needSpace = (a, b) => {
    const x = [...plainOf(a)].pop();
    const y = [...plainOf(b)][0];
    return !!x && !!y && !FULL_WIDTH.test(x) && !FULL_WIDTH.test(y);
};

// Текст для службы: мягкие границы склеены без метки (отступ «　» продолжения снят), жёсткие — переводом строки (он
// станет меткой кодов, как у обычных строк)
function unitSource(lines, soft) {
    let out = lines[0];
    for (let k = 1; k < lines.length; k++) {
        if (!soft[k - 1]) { out += `\n${lines[k]}`; continue; }
        const prev = out.replace(/\s+$/, '');
        const next = lines[k].replace(/^[ 　]+/, '');
        out = prev + (needSpace(prev, next) ? ' ' : '') + next;
    }
    return out;
}

// Абзац, разбитый переводами строки внутри одной 401 (так английские выпуски кладут реплику целиком в одну команду): мягкие места
// (isSoft) — пробелом, без метки, жёсткие остаются переводом строки. Иначе каждый перевод строки уходил службе меткой, модель
// двигала её, и на экране строки кончались после 1–3 слов, появлялась пустая строка и лишние страницы (19 игр, 145 тыс. строк,
// проверка 07.11). На экране длинную строку переносит по настоящей ширине окна rpg-fixes (rewrap)
function softJoin(s) {
    const str = String(s);
    if (!/\n/.test(str)) return str;
    const lines = str.split(/\r?\n/);
    if (lines.length > MAX_BODY_LINES * 2) return str;
    const open = quotesOpen(lines);
    const soft = lines.slice(1).map((l, i) => isSoft(lines[i], l, open[i]));
    return soft.some(Boolean) ? unitSource(lines, soft) : str;
}

// Разрезать абзац на k кусков по длине строк оригинала (widths — видимые знаки каждой). Режем у пробела вне кода, ближайшего
// к нужному месту; пробелов не хватает (служба вернула японское) — по знакам. Код (\C[2], \N[1], <тег>) не рвём.
// Куски могут выйти пустыми, если текста мало
function cutInto(text, k, widths) {
    const str = String(text).trim();
    if (k <= 1) return [str];
    const pieces = [];
    let at = 0;
    for (const m of str.matchAll(new RegExp(CODE.source, 'g'))) {
        for (const ch of str.slice(at, m.index)) pieces.push({ s: ch, code: false });
        pieces.push({ s: m[0], code: true });
        at = m.index + m[0].length;
    }
    for (const ch of str.slice(at)) pieces.push({ s: ch, code: false });
    // vis[b] — сколько видимых знаков до границы b (между сегментами b-1 и b)
    const vis = [0];
    for (const g of pieces) vis.push(vis[vis.length - 1] + (g.code ? 0 : 1));
    const total = vis[pieces.length];
    const sum = widths.reduce((a, b) => a + Math.max(1, b), 0);
    const want = [];
    let run = 0;
    for (let j = 0; j < k - 1; j++) { run += Math.max(1, widths[j]); want.push(total * run / sum); }
    const spaces = pieces.map((g, i) => (!g.code && /\s/.test(g.s) ? i : -1)).filter((i) => i >= 0);
    const cuts = [];      // [от, до) сегментов выбрасываемого разделителя (пробел или пусто)
    let prev = -1;
    if (spaces.length >= k - 1) {
        for (let j = 0; j < k - 1; j++) {
            const left = k - 2 - j;
            const ok = spaces.filter((i, n) => i > prev && spaces.length - n - 1 >= left);
            const best = ok.reduce((a, i) => (a === undefined || Math.abs(vis[i] - want[j]) < Math.abs(vis[a] - want[j]) ? i : a), undefined);
            cuts.push([best, best + 1]);
            prev = best;
        }
    } else {
        for (let j = 0; j < k - 1; j++) {
            let best = Math.max(prev, 0);
            for (let b = best; b <= pieces.length; b++) if (Math.abs(vis[b] - want[j]) < Math.abs(vis[best] - want[j])) best = b;
            cuts.push([best, best]);
            prev = best;
        }
    }
    const out = [];
    let from = 0;
    for (const [a, b] of cuts) { out.push(pieces.slice(from, a).map((g) => g.s).join('').trim()); from = b; }
    out.push(pieces.slice(from).map((g) => g.s).join('').trim());
    return out;
}

// Ответ службы (после restore) → ровно столько кусков, сколько строк в теле, склеенных через «\n». Жёсткие границы
// служба сохранила метками (их число проверил restore), мягкие места внутри каждого куска режем по длине строк.
// Не сошлось число жёстких кусков — null: тело считается неудавшимся
function unitBack(restored, lines, soft) {
    const groups = [[0]];
    for (let k = 1; k < lines.length; k++) (soft[k - 1] ? groups[groups.length - 1].push(k) : groups.push([k]));
    const parts = String(restored).split('\n');
    if (parts.length !== groups.length) return null;
    const out = [];
    groups.forEach((g, n) => out.push(...(g.length === 1 ? [parts[n].trim()] : cutInto(parts[n], g.length, g.map((k) => [...plainOf(lines[k])].length)))));
    return seams(out).join('\n');
}

// Цвет на шве двух кусков. Игра склеивает куски одним пробелом (rpg-fixes, rewrap), и кусок «\C[0] и…» после «силу» давал на
// экране два пробела (проверка на Copper Field 06.11). Закрывающий \C[0] в начале куска — в конец прошлого куска с текстом,
// открывающий \C[n] в конце куска — в начало следующего; пробел между кодом цвета и швом — долой. На экране цвет тот же: между
// концом одного куска и началом другого ничего не рисуется. Внутри куска код цвета между двумя пробелами («действия \C[0]
// заклинания») — тоже два пробела на экране: остаётся один. Отступ «　» не трогаем — он у автора нарочно
const SEAM_CLOSE = /^[ \t]*((?:\\C\[0\])+)[ \t]*/i;
const SEAM_OPEN = /[ \t]*((?:\\C\[[1-9]\d*\])+)[ \t]*$/i;
function seams(pieces) {
    const out = pieces.map((p) => String(p).replace(/[ \t]+(\\C\[0\])[ \t]+/gi, '$1 ').replace(/[ \t]+(\\C\[[1-9]\d*\])[ \t]+/gi, ' $1'));
    for (let k = 1; k < out.length; k++) {
        let j = k - 1;
        while (j > 0 && !out[j].trim()) j--;
        if (!out[j].trim() || !out[k].trim()) continue;
        const close = out[k].match(SEAM_CLOSE);
        if (close) { out[j] = out[j].replace(/[ \t]+$/, '') + close[1]; out[k] = out[k].slice(close[0].length); }
        const open = out[j].match(SEAM_OPEN);
        if (open && out[k].trim()) { out[j] = out[j].slice(0, open.index); out[k] = open[1] + out[k].replace(/^[ \t]+/, ''); }
        out[j] = out[j].replace(/[ \t]+((?:\\C\[\d+\])+)$/i, '$1');
        out[k] = out[k].replace(/^((?:\\C\[\d+\])+)[ \t]+/i, '$1');
    }
    return out;
}

// Перевод тела → куски по строкам и мягкие границы для подстановки. Число «\n» не то (правка человека, файл другой
// программы) — склеиваем и режем заново по строкам с текстом; границы там мягкие, где обе строки с текстом. Цвет на швах —
// как у ответа службы (seams): так показываются и переводы, сохранённые до этого правила
function unitPieces(text, lines, soft) {
    const parts = String(text).split('\n');
    if (parts.length === lines.length) return { pieces: seams(parts), soft };
    const idx = lines.map((l, k) => (isText(l) ? k : -1)).filter((k) => k >= 0);
    const cut = cutInto(parts.map((x) => x.trim()).filter(Boolean).join(' '), idx.length, idx.map((k) => [...plainOf(lines[k])].length));
    const pieces = lines.map(() => '');
    idx.forEach((k, n) => { pieces[k] = cut[n]; });
    return { pieces: seams(pieces), soft: lines.slice(1).map((l, k) => isText(lines[k]) && isText(l)) };
}

// Перевод тела для хранения: ровно N-1 переводов строки
const unitFit = (text, lines, soft) => unitPieces(text, lines, soft).pieces.join('\n');

// Куски тела для подстановки в команды: displayText(кусок) и FLOW на конце там, где фраза продолжается (мягкая граница
// или следующий кусок пуст). У последней строки и перед жёсткой границей метки нет — «старые» игры на экране не меняются
function unitShown(text, lines, soft) {
    const { pieces, soft: flow } = unitPieces(text, lines, soft);
    return pieces.map((p, k) => displayText(p) + (k < pieces.length - 1 && (flow[k] || (isText(lines[k]) && isText(lines[k + 1]) && !pieces[k + 1].trim())) ? FLOW : ''));
}

// ---- Фраза через два окна ----------------------------------------------------------------------------------------
// Английский перевод японской игры рвёт фразу и между окнами: «…items or equipment ⏎ you found in», и сразу новое окно того же
// говорящего — «dungeons into Gold.» (Fallow Hearth: 230 из 1963 пар окон подряд; по всем играм dev и prod — 1061 на 285 тыс. пар
// английских окон). По окнам служба переводит обрывки. Такая пара уходит службе одним куском (граница окон — мягкая), ответ
// делится обратно по строкам обоих окон (cutInto: по длине строк, у пробела) и хранится под прежними ключами каждого окна:
// записи, показ и «Править» не меняются. Только латиница: японское окно без «。» в конце — обычное дело, а со «、» — редкость
// (23 на 25 тыс. пар), частица в конце окна часто кончает фразу («…つもりなの», «がははは»)

// Окно сообщения с i (101): строки тела, подпись, ключи словаря (тело-единица — один ключ, иначе каждая строка) и мягкие границы.
// ok — окно годится в пару: все строки тела с текстом, без защищённых, переводов строки и тегов плагинов
function windowAt(list, i, guard, isUnit, was) {
    const lines = [];
    let end = i + 1;
    for (; list[end]?.code === 401 && typeof list[end].parameters?.[0] === 'string'; end++) lines.push(list[end].parameters[0]);
    let from = lines.length > 1 && labelOnly(lines[0], lines[1]) ? 1 : 0;
    if (was && lines.length > 1 && lines.length - (1 - from) >= 2 && was(lines) === 'alt') from = 1 - from;
    const body = lines.slice(from);
    const ok = body.length > 0 && body.every((l) => isText(l) && !guard(l) && !/[\r\n]/.test(l) && !/<[^<>\n]{1,60}>/.test(l.replace(NAME_PAIR, '')));
    const key = body.join('\n');
    const unit = ok && body.length >= 2 && isUnit(key) ? bodyOf(body, guard, () => true) : null;
    return {
        end, params: list[i].parameters || [], label: from ? lines[0] : '', body, ok,
        keys: unit ? [key] : body, counts: unit ? [body.length] : body.map(() => 1), soft: unit ? unit.soft : body.slice(1).map(() => false),
    };
}

// Окно b продолжает фразу окна a: тот же говорящий (лицо, фон, место окна, имя MZ, подпись), a кончается латинской буквой или
// запятой без конца фразы, b начинается строчной латинской буквой. Код на шве (окно имени, \pop[13], \C[0], \!) — не пара:
// служба увела бы его в чужое окно, а он про своё окно
function continues(a, b) {
    if (![0, 1, 2, 3, 4].every((k) => (a.params[k] ?? '') === (b.params[k] ?? '')) || (b.label && b.label !== a.label)) return false;
    const last = a.body[a.body.length - 1];
    const first = b.body[0];
    if (sounds().isSoundLine(last) || sounds().isSoundLine(first)) return false;
    const end = last.trimEnd();
    const start = first.trimStart();
    return !SENTENCE_END.test(end) && LATIN_END.test(end) && /^\p{sc=Latin}/u.test(start) && LOWER_START.test(start);
}

// Пары окон файла: visit({ keys, counts, lines, soft, n }) — keys и counts по порядку обоих окон, lines и soft — как у тела-единицы
// (граница окон мягкая). Окно — не больше чем в одной паре; цепочки из трёх окон и длиннее предела тела — по окнам.
// isUnit(ключ тела) — тело единица (text.units)
function joinsOf(name, data, guard, isUnit, visit, was) {
    for (const list of commandLists(name, data)) {
        let prev = null;
        for (let i = 0; i < list.length; i++) {
            if (list[i]?.code !== 101) { prev = null; continue; }
            const cur = windowAt(list, i, guard, isUnit, was);
            const lines = prev ? [...prev.body, ...cur.body] : [];
            if (prev?.ok && cur.ok && lines.length <= MAX_BODY_LINES && lines.join('').length <= MAX_BODY_CHARS && continues(prev, cur)) {
                visit({ keys: [...prev.keys, ...cur.keys], counts: [...prev.counts, ...cur.counts], lines, soft: [...prev.soft, true, ...cur.soft], n: lines.length });
                prev = null;
            } else prev = cur;
            i = cur.end - 1;
        }
    }
}

// Перевод пары окон (unitBack по строкам обоих окон) → перевод каждого ключа: тело-единица — его строки через «\n», строка окна —
// она сама. Строк не столько или ключу досталось пустое (перевод короче, чем окон) — null: пара идёт по окнам
function joinParts(text, join) {
    const lines = String(text).split('\n');
    if (lines.length !== join.lines.length) return null;
    let at = 0;
    const out = join.counts.map((n) => { const part = lines.slice(at, at + n); at += n; return part; });
    return out.some((part) => !part.some((l) => l.trim())) ? null : out.map((part) => part.join('\n'));
}

// ---- Что знаем о строке для запроса к службе (services/translate.js, planRequests) ---------------------------------
// DeepL бесплатно берёт подсказку (context): кто говорит, о ком речь, что за строка. Здесь — то, что видно из данных игры

// Окно имени в начале строки: «\N<リオ>…», «\C[2]\n<アリス>…» (коды перед ним — тоже его часть). Имя внутри DeepL портит почти
// всегда («\N<Сара,>», «\N<А>фина», японское имя), поэтому окно уходит из текста до protect, а имя берётся из слов игры.
// Коды оформления вокруг имени («\n<\c[27]リゼ\c>», BOX_CODES) остаются как были: они — часть open и close
const NAME_LEAD = new RegExp(String.raw`^((?:\\[A-Za-z]+\[\d*\])*)(\\n[cr]?<${BOX_CODES}*)([^<>\\%\n]{1,40})(${BOX_CODES}*>)`, 'i');
function nameBoxOf(s) {
    const m = String(s).match(NAME_LEAD);
    return m ? { lead: m[1], open: m[2], name: m[3].trim(), close: m[4], rest: String(s).slice(m[0].length) } : null;
}

// Пол по данным игры — только по словам в имени и описанию героя в базе, не по речи: リオ говорит «オレ», а она женщина
// (пример из набора оценки). Правило и слова — как у разметки набора оценки (уверенность high)
const F_NAME = /女|娘|嬢|姫|妃|ママ|母|姉|妹|婆|ババ|シスター|メイド|ガール|少女|夫人|奥さん|巫女|魔女|王女|レディ|お嬢|おばさん|おばあ|ギャル|彼女|妻|嫁|淑女|ナース|プリンセス|クイーン|雌/;
const M_NAME = /男|兄|弟|爺|じい|ジジ|ジイ|父|親父|オヤジ|おやじ|王子|少年|ボーイ|息子|旦那|紳士|おじさん|おじい|おっさん|夫|彼氏|坊や|坊主|雄|オス/;
const F_PROFILE = /雌|少女|彼女|女の子|娘|女性|女騎士|姫|ヒロイン/;
const M_PROFILE = /雄|少年|男の子|男性|青年|彼は/;
// Английский выпуск: роль в имени («Female Teacher», «Old Man») и местоимения в описании героя («A female warrior… She») — без них
// модель угадывала пол сама и ошибалась (Brenna «я мог», Bramble «я съела»; 7 английских игр с полом в описании, проверка 07.11).
// Описание решает, только если в нём местоимения одного пола: «she protects her brother, he…» — не решает
// Слово перед причастием на -ing — дополнение, а не сам человек: «Daughter Loving Villager» — отец, а не дочь
const F_NAME_EN = /\b(?:female|woman|girl|lady|maid|wife|mother|sister|queen|princess|witch|nun|madam|granny|grandma|aunt|daughter)\b(?![ -]\p{L}+ing\b)/iu;
const M_NAME_EN = /\b(?:male|man|boy|husband|father|brother|king|prince|uncle|grandpa|son|gentleman|lord|sir)\b(?![ -]\p{L}+ing\b)/iu;
const F_PROFILE_EN = /\b(?:she|her|hers|herself)\b/i;
const M_PROFILE_EN = /\b(?:he|his|him|himself)\b/i;
// gender — пол по обращениям в тексте игры (addressGender, notesOf): если ни имя, ни описание о нём не говорят
function dbGender(name, actors = new Map(), gender = null) {
    const n = String(name || '');
    if (!n) return '';
    const nf = F_NAME.test(n) || F_NAME_EN.test(n);
    if (nf !== (M_NAME.test(n) || M_NAME_EN.test(n))) return nf ? 'f' : 'm';
    const profile = actors.get(n) ?? [...actors].find(([a]) => a.startsWith(n))?.[1] ?? '';
    const pf = F_PROFILE.test(profile) || F_PROFILE_EN.test(profile);
    if (pf !== (M_PROFILE.test(profile) || M_PROFILE_EN.test(profile))) return pf ? 'f' : 'm';
    return gender?.get(n) || '';
}

// Имя героя до разделителя: «セイベル・フォン・オルダン» → «セイベル» — так его зовут в репликах и в подписях. Нет разделителя — ''
function givenOf(name) {
    const n = String(name || '').trim();
    const first = n.split(/[・･=＝ 　]/)[0];
    return first !== n && [...first].length >= 2 ? first : '';
}

// Пол героя по тому, как к нему обращаются другие: имя (или его первая часть, givenOf) и сразу женское обращение («セイベルお嬢様»,
// «アリス姫», «リナお姉ちゃん») или мужское («ユウお兄ちゃん», «リオ王子»). Речь самого героя не в счёт: Сэйбл (Copper Field) говорит
// «だぞ», а в базе о её поле ни слова — и DeepL обращался к ней «ты мог… усилил». Уверенно — когда есть хоть
// одна строка с обращением и нет ни одной с обращением другого пола; «君/くん» девушке тоже говорят, но реже — женский тогда не
// ставим. texts — строки игры, actors — имена героев, byId — номер героя → имя (код «\N[1]お兄ちゃん» — тоже имя). Ответ —
// Map(имя и его первая часть → 'f' | 'm')
const F_ADDRESS = 'お嬢様|お嬢さま|お嬢さん|お嬢ちゃん|お嬢|嬢|お姫様|姫様|姫|王女|女王|お姉様|お姉さま|お姉さん|お姉ちゃん|姉様|姉さん|姉ちゃん|奥様|奥さん|夫人';
const M_ADDRESS = 'お坊ちゃま|坊ちゃま|坊ちゃん|坊っちゃん|お兄様|お兄さま|お兄さん|お兄ちゃん|兄様|兄さん|兄ちゃん|兄貴|王子|若様';
const BOY_ADDRESS = '君(?!主)|くん';
// Китайская игра (source 'zh'): «莉安小姐», «莉安姐姐» и «她» сразу за именем («莉安她…» — «Лиан, она…»; «她们» — тоже только о
// женщинах), мужские — «先生», «哥哥», «少爷» и «他» (кроме «他们»: так говорят и о смешанной компании). Японских обращений там нет,
// а DeepL без пола писал Лиан «он» («Лиань обнаружил», проверка CLOCKWORK VALLEY 07.11)
const F_ADDRESS_ZH = '小姐|姐姐|夫人|公主|她';
const M_ADDRESS_ZH = '先生|哥哥|少爷|他(?!们)';
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function addressGender(texts, actors, byId = new Map(), source = '') {
    const count = addressCounter(actors, byId, source);
    for (const t of texts) count.add(t);
    return count.done();
}
// То же по строке за раз: add(строка), done() → Map. Проход «Кто есть кто» (people.js) отдаёт между строками ход другим запросам —
// у большой игры это 60 000 строк и сотни имён, треть секунды подряд
function addressCounter(actors, byId = new Map(), source = '') {
    const owner = new Map();       // имя или первая часть → имя героя; первая часть у двух героев — ничья
    for (const a of actors) {
        if ([...a].length < 2) continue;
        owner.set(a, a);
        const g = givenOf(a);
        if (g && !actors.includes(g)) owner.set(g, owner.has(g) && owner.get(g) !== a ? null : a);
    }
    const forms = [...owner].filter(([, a]) => a).map(([f]) => f).sort((x, y) => y.length - x.length);
    const out = new Map();
    if (!forms.length) return { add: () => {}, done: () => out };
    // Граница слова перед именем — по письму: 虹の村 не ищется в カタリナ. В китайской строке пробелов нет, имя стоит прямо за
    // иероглифом («看着莉安她…»), и такая граница не дала бы найти ни одного
    const zh = source === 'zh';
    const before = zh ? '' : '(?<![\\p{sc=Katakana}\\p{sc=Han}ー])';
    const re = new RegExp(`${before}(${forms.map(escapeRe).join('|')})(?:(${zh ? F_ADDRESS_ZH : F_ADDRESS})|(${zh ? M_ADDRESS_ZH : M_ADDRESS})|(${zh ? '(?!)' : BOY_ADDRESS}))`, 'gu');
    const seen = new Map();        // имя героя → { f, m, boy }: сколько строк с таким обращением
    const add = (t) => {
        const hit = new Map();
        for (const m of plainOf(String(t).replace(/\\N\[(\d+)\]/gi, (x, k) => byId.get(Number(k)) || x)).matchAll(re)) {
            const who = owner.get(m[1]);
            const h = hit.get(who) || hit.set(who, {}).get(who);
            if (m[2]) h.f = 1; else if (m[3]) h.m = 1; else h.boy = 1;
        }
        for (const [who, h] of hit) {
            const c = seen.get(who) || seen.set(who, { f: 0, m: 0, boy: 0 }).get(who);
            c.f += h.f || 0; c.m += h.m || 0; c.boy += h.boy || 0;
        }
    };
    const done = () => {
        for (const [who, c] of seen) {
            const g = c.f && !c.m && !c.boy ? 'f' : c.m && !c.f ? 'm' : '';
            if (!g) continue;
            out.set(who, g);
            const given = givenOf(who);
            if (given && owner.get(given) === who) out.set(given, g);
        }
        return out;
    };
    return { add, done };
}

// Говорящий реплики: окно имени MZ (101), подпись первой строкой («\C[2]Имя\C[0]:», «【Имя】»), окно имени в начале строки
function speakerOf(name, lines) {
    if (isText(name) && !/\\/.test(name)) return name.trim();
    const first = lines[0] || '';
    const m = first.match(LABEL_WINDOW) || (labelOnly(first) ? first.match(LABEL_NAME) || first.match(LABEL_BRACKET) : null);
    const who = m ? m[1].replace(/\\[A-Za-z]+\[\d*\]|\\[{}]/g, '').trim() : bareLabel(first, lines[1]);
    return who && !/[\\%]/.test(who) ? who : '';
}

const DESCRIPTIONS = { Actors: ['profile'], Items: ['description'], Weapons: ['description'], Armors: ['description'], Skills: ['description'] };
const BATTLE_MESSAGES = { Skills: ['message1', 'message2'], States: ['message1', 'message2', 'message3', 'message4'] };
const NOTE_MAX = 400;

// Кто из говорящих китайской игры — человек с именем. И имя (艾丝妲), и роль (老头, 战士, 客人) там — иероглифы, по письму не
// отличить (у японской игры имя — катакана, terms.js, personal). Имя — герой из базы (Actors) или говорящий, к кому обращаются
// «大人/小姐/先生» сразу за ним («艾丝妲大人»), если его же не называют через указательное и счётное слово («这位战士先生»,
// «那个摊主», «这个店员小姐») и он не хвост другого говорящего («奇怪的守卫», «中年冒险者»): так говорят о роли. Метки плагина
// («艾丝妲<e7>») — не часть имени. Роль в глоссарии DeepL писал с большой буквы посреди фразы («вонючий Старик») и склонял
// по-своему («ребёнков»), а «Проверка» ловила у ролей род и падеж («Гость» — «гостья»). texts — строки игры, actors — имена
// героев, speakers — говорящие. → Set имён
const ZH_ADDRESS = /大人|小姐|先生/g;
const ZH_POINTER = /[这那哪一几每某该此][位个名只群些]/g;
const bareName = (s) => String(s || '').replace(TAG_MARKS, '').trim();
function zhPeople(texts, actors, speakers) {
    const out = new Set(actors.map(bareName).filter(Boolean));
    const cands = new Set([...speakers].map(bareName).filter((x) => [...x].length >= 2 && !out.has(x)));
    if (!cands.size) return out;
    const longest = Math.max(...[...cands].map((x) => x.length));
    const hay = texts.map((t) => plainOf(t)).join('\n');
    // Один проход по тексту на признак: у большой игры говорящих сотни, а текст — мегабайты
    const addressed = new Set();
    const pointed = new Set();
    for (const m of hay.matchAll(ZH_ADDRESS)) {
        for (let k = 2; k <= longest && k <= m.index; k++) { const w = hay.slice(m.index - k, m.index); if (cands.has(w)) addressed.add(w); }
    }
    for (const m of hay.matchAll(ZH_POINTER)) {
        const at = m.index + m[0].length;
        for (let k = 2; k <= longest; k++) { const w = hay.slice(at, at + k); if (cands.has(w)) pointed.add(w); }
    }
    const all = [...new Set([...speakers].map(bareName))];
    for (const w of addressed) if (!pointed.has(w) && !all.some((o) => o !== w && o.endsWith(w))) out.add(w);
    return out;
}
// Текст реплики для подсказки («Message:»): строки с текстом без кодов, через пробел. Им же идут строки тела, что не вышло
// целиком и пошло по одной (services/translate.js)
// Строка из одних звуков — не в подсказку: её переводит своя таблица, а модель, видя звук в подсказке, писала его ещё раз в
// следующей строке («Ох / О, отсюда…», Stone_Post и Pinemoor, проверка 07.11)
const messageText = (list) => list.filter((l) => isText(l) && !sounds().isSoundLine(l)).map((l) => plainOf(l).trim()).join(' ').slice(0, NOTE_MAX);

// Подсказки к строкам игры: { lines: Map(строка или ключ тела → note), player, actors }. note — { kind, speaker, face,
// message, question, pop }: kind dialogue (реплика), label (подпись говорящего; pop — надпись над событием карты), choice
// (вариант ответа, question — текст вопроса перед ним), narration (прокрутка), description, ui (сообщения боя и системы).
// message — текст реплики, которая идёт по
// строкам (без мягких границ): строки одной реплики получают её целиком. Первое вхождение строки — главное. player — имя
// героя, с которым начинается игра; actors — имя → описание и прозвище героя (для пола); gender — пол героев по обращениям к ним
// (addressGender). keep — как у messagesOf, source — язык оригинала (sourceOf): у китайской игры свои обращения и people — кто из
// говорящих человек с именем (zhPeople)
function notesOf(parsed, guard = () => false, keep, source = '', was) {
    const lines = new Map();
    const put = (s, note) => { if (isText(s) && !lines.has(s)) lines.set(s, note); };
    const actors = new Map();
    const table = (n) => parsed.find(([name]) => name === n)?.[1];
    for (const a of Array.isArray(table('Actors')) ? table('Actors') : []) {
        if (typeof a?.name === 'string' && a.name.trim()) actors.set(a.name.trim(), `${a.profile || ''} ${a.nickname || ''}`);
    }
    const first = table('System')?.partyMembers?.[0];
    const hero = (Array.isArray(table('Actors')) ? table('Actors') : []).find((a) => a?.id === first);
    const player = typeof hero?.name === 'string' && hero.name.trim() ? hero.name.trim() : '';
    const speakers = new Set();
    for (const [name, data] of parsed) {
        for (const list of commandLists(name, data)) {
            let question = null;
            for (let i = 0; i < list.length; i++) {
                const cmd = list[i];
                const p = cmd?.parameters;
                if (cmd?.code === 101) {
                    const msg = [];
                    for (let j = i + 1; list[j]?.code === 401 && typeof list[j].parameters?.[0] === 'string'; j++) msg.push(list[j].parameters[0]);
                    const note = { kind: 'dialogue', speaker: speakerOf(p?.[4], msg), face: !!p?.[0] };
                    if (note.speaker) speakers.add(note.speaker);
                    const m = messageOf(msg, guard, keep, was);
                    const from = m ? m.from : msg.length && labelOnly(msg[0], msg[1]) ? 1 : 0;
                    if (from) put(msg[0], { ...note, kind: 'label' });
                    if (m) put(m.body.lines.join('\n'), note);
                    else {
                        const body = msg.slice(from);
                        const message = body.filter(isText).length >= 2 ? messageText(body) : '';
                        for (const l of body) put(l, message ? { ...note, message } : note);
                    }
                    // Варианты ответа — ответ на последнюю реплику перед ними: сразу после неё, внутри ветки прежнего выбора
                    // («Когда …» и сразу новый выбор) или после конца прежнего выбора
                    question = { text: messageText(msg.slice(from)), speaker: note.speaker };
                    i += msg.length;
                    continue;
                }
                if (cmd?.code === 102 && Array.isArray(p?.[0])) {
                    for (const s of p[0]) put(s, { kind: 'choice', question: question?.text || '', speaker: question?.speaker || '' });
                }
                if (cmd?.code === 405) put(p?.[0], { kind: 'narration' });
            }
        }
        // Надпись над событием (namePop) — подпись, как у говорящего: имя, роль или место («東門警備隊長», «宿屋», «１階へ»)
        eachPopIn(name, data, (s) => put(s, { kind: 'label', pop: true }));
        for (const [key, kind] of [[DESCRIPTIONS[name], 'description'], [BATTLE_MESSAGES[name], 'ui']]) {
            for (const row of key && Array.isArray(data) ? data : []) for (const f of key) put(row?.[f], { kind });
        }
        if (name === 'System' && data) {
            const terms = data.terms || {};
            for (const s of [...Object.values(terms.messages || {}), ...['basic', 'commands', 'params'].flatMap((k) => terms[k] || [])]) put(s, { kind: 'ui' });
        }
    }
    const byId = new Map((Array.isArray(table('Actors')) ? table('Actors') : []).filter((x) => typeof x?.name === 'string' && x.name.trim()).map((x) => [x.id, x.name.trim()]));
    const texts = [...lines.keys()];
    const out = { lines, player, actors, gender: addressGender(texts, [...actors.keys()], byId, source) };
    if (source === 'zh') out.people = zhPeople(texts, [...actors.keys()], speakers);
    return out;
}

module.exports = { lostText, DATABASE, CODE, INLINE, ENDINGS, pluginList, commandLists, eachShown, codeStrings, noteKindsOf, eachNoteIn, noteKeys, varRefs, latinVars, commandTexts, makeGuard, guardSets, guardFrom, protect, codeSet, restore, isText, spaceCodes, pluginTexts, overlayPlugins, displayText, pluginParamTypes, pluginLiterals, pluginDisplayTexts, pluginTemplates, numberTemplate, numbersBack, FLOW, messageOf, messagesOf, splitsOf, storedSplit, joinsOf, joinParts, unitSource, softJoin, unitBack, unitPieces, unitFit, unitShown, shownAt,
    nameBoxOf, dbGender, givenOf, addressGender, addressCounter, notesOf, messageText, sounds, plainOf, widestLines, zhPeople, bareName, speakerOf };
