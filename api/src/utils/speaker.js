// Кто говорит в реплике — один разбор подписи для прохода людей (people.messagesIn), плеера сцен и «Кто в сцене» (galleryScenes.speech).
// Раньше их было два, и каждый пропускал свои формы: проход не знал «Имя: текст» и кодов перед подписью, плеер — «\n <Имя>» и имени
// строкой без кавычки, а «【Имя】текст» брал всегда. Имена ряда «Кто в сцене» без человека в списке — 404 в 19 играх (замер 25.11).
//
// Подпись — начало первой строки после любых кодов (\F[kiri_smile], \AA[1], \>, \m[2]).
// - Однозначные формы — подпись всегда: окно имени MZ; «\n<…>» (и «\nc<>», «\nr<>», с пробелом после \n, до 40 знаков); «Имя:» одной
//   строкой; «【Имя】» одной строкой; имя строкой над репликой в кавычках; «Имя「» в латинском и кириллическом тексте.
// - Неоднозначные — «Имя: текст», «【Имя】текст», «Имя「» в японском и китайском, имя строкой без кавычки ниже: так пишут и не подпись
//   («Side Quest accepted: X», «【当前目标】前往…», «获得了「海报1」»). Подпись — только по словарю игры (dict, learn): имя игра знает
//   (сказано в однозначной форме где-то в игре или это герой Actors.json) или так пишет сама игра — у семьи формы не меньше STYLE_SHARE
//   реплик. Порог стоит в разрыве: у игр «так пишет» 0,23–0,98, у остальных не больше 0,072 (замер по 106 играм dev).
// - Значения кодов — по порядку команд (eachSay): \V[n] — строка из 122, поставленная раньше в том же списке, иначе одно значение
//   по всей игре (gameVars); 320 «Сменить имя» действует только у героя-ячейки (gameRenames).
// Перевод (gametext.labelOnly, speakerOf) этот разбор не трогает: от него зависят ключи оплаченных переводов
'use strict';
const sceneCast = require('../services/sceneCast.js');

// Код игры или плагина: «\Буквы[что угодно]» (\C[2], \F[kiri_smile], \AA[1], \z[084], \fn[TitleFont]), односимвольные (\> \< \{ \} \. \| \! \^ \$)
// и короткие без скобок перед другим кодом или концом (\A, \c — сброс цвета). Окно имени (\n<…>) и значение (\V[n]) — не «просто код»:
// перед подписью значение — само имя («\V[5]: …»)
const CODE_BR = String.raw`\\[A-Za-z]+\[[^\]\n]*\]`;
const CODE_1 = String.raw`\\[{}.|!<>^$]`;
const CODE_BARE = String.raw`\\[A-Za-z]{1,3}(?=\\|[ 　]|$)`;
const NOT_WIN = String.raw`(?!\\n[lcr]?[ 　]*<|\\v\[)`;
const ANY_CODE = new RegExp(`${CODE_BR}|${CODE_1}|${CODE_BARE}`, 'gi');
const LEAD = new RegExp(`^(?:[ 　]+|${NOT_WIN}(?:${CODE_BR}|${CODE_1}|${CODE_BARE}))+`, 'i');
// Окно имени: «\n<Имя>», «\nc<>», «\N<？？？>», «\n <Kohana>» (пробел — машинный перевод); до 40 знаков: «The Queen (lv.\V[15])»
const WINDOW = /^\\n[lcr]?[ 　]*<([^<>\n]{0,40})>/i;
const QUOTE_START = /^[ 　]*[「『"“'‘(（【[]/u;
const MARK = /^[◆◇■□●○★☆▼▽]+[ 　]*/u;
// Имя-заглушка «??？» — подпись без человека
const UNKNOWN = /^[?？・]{1,6}$/u;
// Знаки предложения и разметки: в имени их нет («Learn Skill:\I[..] Dragon's Blessing?», «Lily's HP (1/3)», «Hah...hah»)
const PUNCT = /[.,!?…。、！？，:：「」『』【】"“”（）()♡♥~～*※[\]{}<>/\\|=+#%&@^;；]/u;
const CJK_LETTER = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u;
const CJK_INNER = /[、。，．！？!?…‥「」『』“”（）()]/u;
const HONORIFIC_END = /(?:さん|ちゃん|くん|さま|たん|ちゃま|どの)$/u;
const cjkPhrase = (s) => CJK_LETTER.test(s) && (CJK_INNER.test(s) || (/\p{sc=Hiragana}$/u.test(s) && !HONORIFIC_END.test(s)));
const VALUE = /\\v\[\d+\]/i;
const VALUES = /\\v\[\d+\]/gi;

// Семья формы подписи: однозначная и неоднозначная запись одного вида («【Имя】» и «【Имя】текст», «Имя:» и «Имя: текст», имя строкой
// над кавычкой и без неё). Доля семьи в репликах игры — «так пишет игра»
const FAMILY = { bracket: 'bracket', 'bracket-text': 'bracket', colon: 'colon', inline: 'colon', 'bare-quote': 'bare', bare: 'bare', glued: 'glued' };
const MIN_SAYS = 3;
const STYLE_SHARE = 0.2;
const VAR_SHARE = 0.75;
const GENERIC_MIN = 3;
// Словарь хранится в проходе людей (people.json): имена и значения — не без предела
const KNOWN_MAX = 5000;
const VARS_MAX = 3000;
const VALUE_MAX = 200;
const DICT_V = 1;

// Служебное слово вместо имени: подпись так выглядит, а человека нет («View: …», «Correct:», «Unlock Condition» ⏎ «…», «For TEST»).
// Один общий список для защиты имени здесь и для «не человек» прохода (people.js, NOT_PERSON) — не исключения под игру. Имя из таких
// слов целиком (и служебных «for», «of»…) — не имя; «Quest Receptionist» с обычным словом — имя. Слов, что бывают и ролью человека
// («Guide» — проводник, «Глава» — глава деревни), здесь нет
const SERVICE_WORDS = new Set(`view viewing correct incorrect wrong right condition conditions unlock unlocked unlocks lock locked test tests testing
tips tip hint hints tutorial result results status choice choices select selection menu option options setting settings config system info
information notice note notes warning caution requirement requirements reward rewards objective objectives goal mission progress complete
completed clear cleared failed failure success save load data check confirm debug yes no ok cancel skip continue next back return title
chapter episode stage level lv exp hp mp sp gold money price cost item items skill skills equipment inventory help explanation
description message notification announcement recollection gallery scene scenes answer question
посмотреть просмотр условие условия открыть разблокировать тест подсказка подсказки совет обучение результат результаты статус выбор меню
настройки система информация инфо внимание предупреждение требование требования награда цель задание задания прогресс выполнено провал
успех сохранение загрузка проверка да нет отмена далее назад эпизод уровень опыт золото деньги цена предмет предметы навык навыки
помощь справка описание сообщение воспоминания галерея сцена сцены ответ вопрос правильно неправильно верно неверно
ansehen bedingung freischalten tipp hinweis ergebnis auswahl menü einstellungen warnung belohnung ziel aufgabe fortschritt speichern laden
ja nein abbrechen weiter zurück kapitel stufe preis gegenstand fähigkeit hilfe beschreibung nachricht galerie szene antwort frage richtig falsch`.split(/\s+/));
const FUNCTION_WORDS = new Set('for of the a an to in on at by and or with de der die das von für и в на для по или'.split(' '));
const SERVICE_CJK = /^(?:条件|解放条件|開放条件|結果|ステータス|選択|選択肢|メニュー|設定|システム|情報|注意|警告|報酬|目標|目的|任務|クエスト|進行|進捗|達成|成功|失敗|セーブ|ロード|確認|はい|いいえ|キャンセル|次へ|戻る|ヒント|チュートリアル|説明|解説|ヘルプ|回想|ギャラリー|正解|不正解|答え|質問|当前目标|提示|任务|目标|结果|状态|选择|菜单|设置|系统|说明|帮助|奖励|解锁)[0-9０-９]*$/u;
function serviceName(name) {
    const t = String(name ?? '').replace(ANY_CODE, '').normalize('NFKC').trim().toLowerCase().replace(/[\s　]*[0-9]+$/, '');
    if (!t) return false;
    if (SERVICE_CJK.test(t)) return true;
    const words = t.split(/[\s　_・-]+/u).filter(Boolean);
    return words.length > 0 && words.every((w) => SERVICE_WORDS.has(w) || FUNCTION_WORDS.has(w)) && words.some((w) => SERVICE_WORDS.has(w));
}

const slash = (v) => String(v ?? '').replace(/\x1b/g, '\\');
const strip = (s) => String(s ?? '').replace(ANY_CODE, '');
const plainName = (s) => strip(s).trim();
const hasText = (s) => /[\p{L}\p{N}]/u.test(strip(s));
const keyOf = (name) => (sceneCast.norm(name) || String(name ?? '').trim()).toLowerCase();
const blank = (v) => v === undefined || v === null;

// Похоже на имя: до 24 знаков и трёх слов, буква, без знаков предложения, слова латиницей — с заглавной («Side Quest accepted», «Hours
// of operation», «Lost to the Goblin» — не имена), японская строка — не фраза (cjkPhrase), не заголовок (NOT_NAME) и не служебное слово.
// lower — слова со строчной можно: роль «Male student 1», «Female teacher» (так пишет Ember_Lighthouse — сотни реплик); такое имя — подпись
// только по словарю игры
// Сокращение с точкой — часть имени, не конец фразы: «Dr. Sherry», «Mr. Smith», «Cow No.196»
const ABBR = /\b(Mr|Mrs|Ms|Dr|St|Lt|Sgt|Capt|Col|Gen|No|Nr|Prof|Jr|Sr|Lv)\.(?=\s|\d|$)/giu;
// Двое и трое в одной подписи («Kaede & Maria», «Yui, Erin, Kaori», «Sena/Kaede») — имя, если имя каждый (людей делит sceneCast.split)
const JOIN = /\s*(?:[&＆,，、/／+]|\s(?:and|und|и)\s)\s*/u;
function nameLike(name, { lower = false } = {}) {
    const s = String(name ?? '').trim().replace(ABBR, '$1');
    if (!s) return false;
    if (UNKNOWN.test(s)) return true;
    const parts = s.split(JOIN);
    if (parts.length > 1) return parts.length <= 4 && [...s].length <= 40 && parts.every((x) => x && nameLike(x, { lower }));
    if ([...s].length > 24 || s.split(/\s+/).length > 3 || !/\p{L}/u.test(s) || PUNCT.test(s) || /^\d/.test(s)) return false;
    if (!lower && /(?:^|\s)\p{Ll}/u.test(s)) return false;
    if (cjkPhrase(s)) return false;
    return !sceneCast.notName(s) && !serviceName(s);
}

// Подстановка имён: ESC → косая; \N[n] — имя героя (env.actorOf), \P[n] — участник отряда (env.partyOf). \V[n] не трогаем: подпись
// ищется до значений — значение рядом с буквами в имени только украшение (nameOf)
function fillN(t, env) {
    return slash(t).replace(/\\n\[(\d+)\]/gi, (m, n) => { const v = env.actorOf ? env.actorOf(Number(n)) : undefined; return blank(v) ? '' : String(v); })
        .replace(/\\p\[(\d+)\]/gi, (m, n) => { const v = env.partyOf ? env.partyOf(Number(n)) : undefined; return blank(v) ? '' : String(v); });
}
// Значения \V[n] (env.varOf), как convertEscapeCharacters игры: значение само может нести коды («\x1bN[14]»), поэтому подставляем
// повторно (предел — от самоссылки), неизвестное — unknown; потом снова имена
function fillV(t, env, unknown) {
    let s = slash(t);
    for (let i = 0; i < 5 && VALUE.test(s); i++) s = s.replace(VALUES, (m) => { const v = env.varOf ? env.varOf(Number(m.slice(3, -1))) : undefined; return blank(v) ? unknown : slash(v); });
    return fillN(s, env);
}
const fill = (t, env = {}, unknown = '?') => fillV(fillN(t, env), env, unknown);

// Имя из окна или подписи: «\V[n]» одно — значение переменной (имя кладёт событие: «\V[382]» ⇐ 122 «`Simon`»), а рядом с буквами —
// украшение (звание, уровень: «\V[30] Gwendolyn», «Commander (lv.\V[13])») и выпадает: человек — тот, кто назван буквами. Неизвестное
// значение — пусто, а не «?»: «?» стал бы частью имени
function nameOf(raw, env) {
    const t = slash(raw);
    const bare = t.replace(VALUES, '');
    const only = !strip(bare).trim() && VALUE.test(t);
    return plainName(only ? fillV(t, env, '') : bare);
}

// Говорящий реплики. box — окно имени MZ (101, параметр 4) или '', lines — строки 401 как в файле игры.
// env: varOf(n), actorOf(n), partyOf(n) — значения кодов; dict — словарь игры (learn) для неоднозначных форм; unknown — чем стать
// неизвестному \V в тексте (плеер — «?», как раньше); note(form, name) → да/нет — своя проверка неоднозначной подписи вместо словаря
// (learn запоминает её и отвечает «нет»; игра без словаря может ответить «имя ведёт к человеку»).
// → { who, how, rows, label } — rows: строки реплики без подписи, коды значений подставлены (слова за подписью на той же строке
// остаются); how — форма ('box', 'window', 'bracket', 'bracket-text', 'colon', 'inline', 'glued', 'bare-quote', 'bare' или '');
// label — первая строка целиком подпись (в переводе она тоже имя)
function parse(box, lines, env = {}) {
    const rows = (Array.isArray(lines) ? lines : []).flatMap((l) => fillN(l, env).split(/\r?\n/));
    let who = '';
    let how = '';
    let label = false;
    const b = nameOf(fillN(box || '', env), env);
    if (b) { who = b; how = 'box'; }
    if (rows.length) {
        const lead = (LEAD.exec(rows[0]) || [''])[0];
        const w = WINDOW.exec(rows[0].slice(lead.length));
        if (w) {
            if (!who) { who = nameOf(w[1], env); how = 'window'; }
            rows[0] = rows[0].slice(lead.length + w[0].length);
            if (how === 'window') label = !hasText(rows[0]) && !VALUE.test(rows[0]);
        }
    }
    if (!how && rows.length) {
        const lead = (LEAD.exec(rows[0]) || [''])[0];
        const body = rows[0].slice(lead.length);
        let m;
        const accept = (form, name) => (typeof env.note === 'function' ? env.note(form, name) : ok(env.dict, form, name));
        const digit = (r) => /^[ 　]*\d/.test(strip(r));
        const said = (r) => hasText(r) || VALUE.test(r);
        if ((m = /^【([^】\n]{1,30})】/.exec(body))) {
            // «【Имя】» одной строкой — подпись всегда; «【Имя】текст» — по словарю игры («【当前目标】前往…», «【Continue】... Move»).
            // Скобка не подошла — другие формы эту строку не берут
            const name = nameOf(m[1], env);
            const rest = body.slice(m[0].length);
            const fit = name && [...name].length <= 30 && !/[:：。！？!?…]/u.test(name.replace(/^[?？]+$/u, '')) && !sceneCast.notName(name) && !serviceName(name);
            if (fit && (!said(rest) || accept('bracket', name))) { who = name; how = said(rest) ? 'bracket-text' : 'bracket'; rows[0] = rest.replace(/^[ 　]+/, ''); label = !said(rest); }
            else how = '-';
        } else if ((m = new RegExp(`^((?:${CODE_BR}|${CODE_1}|[^\\\\:：\\n「『【】"“])*?)[:：]`).exec(body))) {
            const name = nameOf(m[1], env);
            const rest = body.slice(m[0].length);
            const next = rows.slice(1).find((r) => strip(r).trim()) || '';
            // «Имя::» (опечатка автора) — тоже одна подпись
            if (!strip(rest).replace(/^[:：]+/, '').trim() && !VALUE.test(rest)) {
                // «Имя:» одной строкой (LABEL_NAME): до трёх слов по 16 знаков, слово после пробела — не со строчной латинской;
                // ниже — не число («■Результат броска костей:» ⏎ «4 или ниже = …» — таблица, не реплика)
                if (name && /\p{L}/u.test(name) && name.split(' ').length <= 3 && name.split(' ').every((x) => [...x].length <= 16)
                    && !/[\\【】「」『』()（）。！？!?…]/u.test(name) && !sceneCast.notName(name) && !serviceName(name) && !digit(next)) {
                    // Слово со строчной после пробела («Well then:», «Male student 1:») — и начало фразы, и роль: подпись, только если ниже
                    // реплика в кавычках и так пишет игра (словарь)
                    // Ниже ничего нет — подписывать нечего: «Мужу скажи:», «Слушай:» — сама реплика (плеер так и показывал); подпись,
                    // только если имя знает игра (словарь)
                    if (!next && !accept('colon', name)) how = '-';
                    else if (!/ [a-z]/.test(name) || (QUOTE_START.test(strip(next)) && accept('colon', name))) { who = name; how = 'colon'; rows[0] = rest.replace(/^[:：]+/, ''); label = true; }
                    else how = '-';
                }
            } else if (hasText(rest) && nameLike(name) && !digit(rest) && accept('colon', name)) {
                // «Имя: текст»: за подписью — слова, а не число и не одно значение («HP: 10», «Кости: \V[50]»)
                who = name; how = 'inline'; rows[0] = rest.replace(/^[ 　]+/, '');
            }
        }
        if (!how && (m = new RegExp(`^((?:${CODE_BR}|${CODE_1}|[^\\\\\\s「『:：【】"“])+?)(?=[「『])`).exec(body))) {
            // «Имя「…」»: в латинском и кириллическом тексте 「 — только кавычка реплики, имя перед ней — подпись всегда (Edda);
            // в японском и китайском так пишут и посреди фразы («获得了「海报1」») — по словарю игры
            const name = nameOf(m[1], env);
            if ([...name].length <= 12 && nameLike(name) && (!CJK_LETTER.test(name) || accept('glued', name))) { who = name; how = 'glued'; rows[0] = body.slice(m[1].length); }
        }
        if (!how && rows.length > 1) {
            const name = nameOf(body.replace(MARK, ''), env).replace(MARK, '').replace(/[:：]$/, '').trim();
            const next = rows.slice(1).find((r) => strip(r).trim()) || '';
            const strict = !!name && nameLike(name);
            const quoted = QUOTE_START.test(strip(next));
            if (name && next && !digit(next) && (strict || (quoted && nameLike(name, { lower: true })))) {
                // Имя строкой и реплика в кавычках ниже — подпись всегда (bareLabel, QUOTE_ROW); без кавычек или со строчной в имени
                // («Female student» ⏎ «"…"») — по словарю игры («\C[3]Marta\C[0]» ⏎ «We're having dinner here?», «\F[kiri_smile]\AA[1]Kiri» ⏎ «Hehehe.»)
                if (strict && quoted) { who = name; how = 'bare-quote'; rows.shift(); label = true; }
                else if (accept('bare', name)) { who = name; how = 'bare'; rows.shift(); label = true; }
            }
        }
        if (how === '-') how = '';
    }
    const unknown = env.unknown === undefined ? '?' : env.unknown;
    return { who, how, rows: rows.map((r) => fillV(r, env, unknown)), label };
}

// Знает ли словарь игры подпись неоднозначной формы: имя игра знает (однозначной формой где-то ещё, герой Actors.json) или так пишет
// игра (доля семьи формы не меньше STYLE_SHARE). «???» — только когда так пишет игра. Нет словаря — неоднозначное не подпись
const knownOf = new WeakMap();
function ok(dict, form, name) {
    if (!dict || !dict.style) return false;
    const k = keyOf(name);
    if (!k) return false;
    const style = Number(dict.style[FAMILY[form] || form]) || 0;
    if (UNKNOWN.test(String(name).trim())) return style >= STYLE_SHARE;
    let known = knownOf.get(dict);
    if (!known) { known = new Set(Array.isArray(dict.known) ? dict.known : []); knownOf.set(dict, known); }
    return known.has(k) || style >= STYLE_SHARE;
}

// Словарь подписей игры по всем её репликам (предварительный проход): add(box, lines, env) на каждую реплику, потом dict(extra).
// known — имена, которые игра точно знает: герои Actors.json. → { v, style: { colon, bracket, bare, glued }, known: [ключи], …extra }.
// Словарь — обычный объект: он лежит в проходе людей (w.dict) и уходит в галерею (speakers.dictOf)
function learner(known = []) {
    const cand = { colon: new Map(), glued: new Map(), bare: new Map(), bracket: new Map() };
    const strong = { colon: 0, glued: 0, bare: 0, bracket: 0 };
    const sure = new Set();
    let total = 0;
    const add = (box, lines, env = {}) => {
        let last = null;
        const r = parse(box, lines, { ...env, dict: null, note: (form, name) => { last = [form, name]; return false; } });
        if (!r.rows.some(hasText)) return;
        total++;
        if (r.who && FAMILY[r.how]) strong[FAMILY[r.how]]++;
        if (r.who) { const k = keyOf(r.who); if (k && sceneCast.norm(r.who)) sure.add(k); }
        if (!r.who && last) {
            const [form, name] = last;
            const k = keyOf(name);
            if (k) cand[form].set(k, (cand[form].get(k) || 0) + 1);
        }
    };
    const dict = (extra = {}) => {
        const style = {};
        for (const [form, map] of Object.entries(cand)) {
            let n = strong[form];
            for (const c of map.values()) if (c >= MIN_SAYS) n += c;
            style[form] = total ? Math.round((n / total) * 1000) / 1000 : 0;
        }
        const names = [...new Set([...sure, ...known.map(keyOf).filter(Boolean)])].slice(0, KNOWN_MAX);
        return { v: DICT_V, style, known: names, ...extra };
    };
    return { add, dict };
}

// Значения строк по всей игре (122, операнд «скрипт» — одна строка в кавычках ' " `): одно значение (или VAR_SHARE всех и не меньше
// трёх раз) → { n: строка }. Порядок команд внутри списка важнее (eachSay)
const LITERAL = /^\s*(['"`])((?:\\[\s\S]|(?!\1)[^\\\n])*)\1\s*$/;
function literalOf(c) {
    const p = c && c.code === 122 && Array.isArray(c.parameters) ? c.parameters : null;
    if (!p || p[2] !== 0 || p[3] !== 4 || typeof p[4] !== 'string') return null;
    const m = LITERAL.exec(p[4]);
    if (!m || /\$\{/.test(m[2])) return null;
    return { from: p[0], to: p[1], v: m[2].replace(/\\(["'`\\])/g, '$1') };
}
function gameVars(lists) {
    const seen = new Map();
    for (const list of lists) {
        for (const c of Array.isArray(list) ? list : []) {
            const l = literalOf(c);
            if (!l || !l.v.trim() || l.v.length > VALUE_MAX || !Number.isInteger(l.from) || !Number.isInteger(l.to)) continue;
            for (let k = l.from; k <= l.to && k - l.from < 1000; k++) { const s = seen.get(k) || seen.set(k, new Map()).get(k); s.set(l.v, (s.get(l.v) || 0) + 1); }
        }
    }
    const out = {};
    let n = 0;
    for (const [k, s] of [...seen].sort((a, b) => a[0] - b[0])) {
        const all = [...s.values()].reduce((a, b) => a + b, 0);
        const [v, c] = [...s].sort((a, b) => b[1] - a[1])[0];
        if ((s.size === 1 || (c >= 3 && c >= all * VAR_SHARE)) && n++ < VARS_MAX) out[k] = v;
    }
    return out;
}
// Общий герой-ячейка: 320 «Сменить имя» даёт ему три и больше разных имени, кроме своего и «？？？» («Generic Character Name 1» →
// «Авантюрист», «Старик», «Бандит»… — cinder hearth; «Generic Name 1», «Mob Name» — Hollow Spire). Его имя — то, что событие дало перед
// репликой; вне такого события — никто. Остальные герои: 320 прячет имя до знакомства («Тони» → «？？» → «Тони»), пишет его по-японски
// или меняет облик («Nils» → «Nilsa») — это тот же человек, его имя — из Actors.json, как раньше. → { номер героя: имя в Actors.json }
function gameRenames(lists, actorName = new Map()) {
    const seen = new Map();
    for (const list of lists) for (const c of Array.isArray(list) ? list : []) if (c && c.code === 320 && Array.isArray(c.parameters) && typeof c.parameters[1] === 'string') {
        const a = c.parameters[0];
        const v = strip(c.parameters[1]).trim();
        if (!Number.isInteger(a) || !v || UNKNOWN.test(v) || keyOf(v) === keyOf(actorName.get(a) || '')) continue;
        (seen.get(a) || seen.set(a, new Set()).get(a)).add(v);
    }
    const out = {};
    for (const [a, s] of seen) if (s.size >= GENERIC_MIN) out[a] = actorName.get(a) || '';
    return out;
}

// Реплики списка команд по порядку с env на момент реплики: 122 со строкой — значение до конца списка, другой 122 — значение неизвестно;
// 320 — имя героя-ячейки до конца списка, 303 (ввод имени) — снова его имя. game: { vars, generic (из словаря), actorName: Map, party }.
// cb(i — номер команды 101, p — её параметры, orig — строки 401 как в файле, env) зовётся сразу: env меняется дальше по списку
function eachSay(list, game, cb) {
    const cmds = Array.isArray(list) ? list : [];
    const local = new Map();
    const names = new Map();
    const vars = (game && game.vars) || {};
    const generic = (game && game.generic) || {};
    const actorName = (game && game.actorName) || new Map();
    const party = (game && game.party) || [];
    const env = {
        varOf: (n) => (local.has(n) ? local.get(n) : vars[n]),
        actorOf: (n) => (generic[n] !== undefined ? (names.has(n) ? names.get(n) : '') : actorName.get(n) ?? ''),
        partyOf: (n) => actorName.get(party[n - 1]) ?? '',
    };
    for (let i = 0; i < cmds.length; i++) {
        const c = cmds[i];
        if (!c) continue;
        const p = Array.isArray(c.parameters) ? c.parameters : [];
        if (c.code === 122) {
            const lit = literalOf(c);
            if (Number.isInteger(p[0]) && Number.isInteger(p[1])) for (let k = p[0]; k <= p[1] && k - p[0] < 1000; k++) local.set(k, lit ? lit.v : null);
            continue;
        }
        if (c.code === 320 && typeof p[1] === 'string') { names.set(p[0], p[1]); continue; }
        if (c.code === 303) { names.delete(p[0]); continue; }
        if (c.code !== 101) continue;
        const orig = [];
        for (let j = i + 1; j < cmds.length && cmds[j] && cmds[j].code === 401; j++) orig.push(String(cmds[j].parameters?.[0] ?? ''));
        cb(i, p, orig, env);
        i += orig.length;
    }
}

module.exports = { parse, learner, accept: ok, fill, strip, plainName, hasText, nameLike, serviceName, literalOf, gameVars, gameRenames, eachSay, keyOf,
    SERVICE_WORDS, MIN_SAYS, STYLE_SHARE };
