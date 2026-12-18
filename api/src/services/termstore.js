// «Слова игры»: как переводится то, что игра называет по-своему (имена, места, предметы, навыки, слова наборов).
// Хранит правки и закреплённые переводы (таблица terms), собирает из них одно слово по порядку главенства,
// считает, сколько строк слово задевает, и применяет изменение: сборка строк идёт при чтении словаря
// (translate.js, dictionary), прежний вариант в машинных строках заменяется бесплатно, остальное считается ценой.
// Правила слов и наборы — utils/terms.js. Таблицы terms или столбца style в старой базе (тесты) может не быть —
// тогда слов игры просто нет, перевод работает как раньше.
//
// Главенство, от сильного к слабому: свой перевод строки (import; для слова — его собственная строка) → правка для игры → правка для всех игр →
// голоса библиотеки (termlib) → набор → закреплённое (auto) → машинный перевод
const { defaultPacks, lineTerm, norm, entryOf, makeMatcher, findTerms, honorificForms, defaultHonorifics, variantsOf, swapVariant, hasTerm, levenshtein, labelsOf, voteWord, pinnable, personal, stemOf } = require('../utils/terms.js');

const LANGS = ['en', 'ru', 'de'];
const KINDS = ['name', 'speaker', 'place', 'enemy', 'class', 'item', 'skill', 'state', 'series', 'word'];
// Слова с именами получают обращения (-тян, 様); у прочих «さん» после слова — не обращение
const PERSON = new Set(['name', 'speaker']);
const GENDERS = ['', 'f', 'm'];
const HONORIFICS = ['keep', 'drop'];
const REST_LIMIT = 20000;          // как у «перевести заново»: больше строк маршрут не примет
const flat = (s) => s.replace(/ /g, '');

const fail = (message, status = 400, reason) => Object.assign(new Error(message), { status, reason });
const parseJson = (s) => { try { return JSON.parse(s || '{}') || {}; } catch (e) { return {}; } };

// Составное слово с именем игры пишет имя так же, как само имя: セイベル «Сэйбел», а セイベル・フォン・オルダン
// закреплено «Сэйбл фон Ордан», セイベル人形 — «Кукла Сэйбл». Во вступлении игрок видел одно написание, в подписях — другое.
// Имя — слово героя или говорящего с именем катаканой (personal); правим только закреплённое и машинное (решение человека,
// библиотеки и набора не трогаем), и только близкое написание (Левенштейн, та же первая буква); ru — лишь при том же окончании
// (swapVariant: «Сэйбла» не станет «Сэйбел»). Короткие слова — первыми: «セイベルパパ» уже поправлено, когда дойдёт до «セイベルパパの部屋»
function sameName(entries, lang) {
    const names = [...entries.values()].filter((e) => PERSON.has(e.kind) && personal(e.src, e.kind) && [...e.src].length >= 2 && e.text?.trim())
        .map((e) => ({ e, key: e.src.normalize('NFKC') })).sort((a, b) => b.key.length - a.key.length);
    if (!names.length) return;
    const order = [...entries.values()].filter((e) => e.from === 'auto' || e.from === 'machine').sort((a, b) => a.src.length - b.src.length);
    for (const e of order) {
        const src = e.src.normalize('NFKC');
        let text = e.text;
        for (const { e: name, key } of names) {
            if (key.length >= src.length || !inside(src, key)) continue;
            const want = name.text.trim();
            if (hasTerm(text, want, lang)) continue;
            const k = want.split(/\s+/).length;
            const words = [...text.matchAll(/\p{L}[\p{L}\p{M}]*/gu)];
            const lim = [...want].length <= 5 ? 1 : 2;
            for (let i = 0; i + k <= words.length; i++) {
                const from = text.slice(words[i].index, words[i + k - 1].index + words[i + k - 1][0].length);
                if (from[0].toLowerCase() !== want[0].toLowerCase() || levenshtein(from.toLowerCase(), want.toLowerCase(), lim) > lim) continue;
                const next = swapVariant(text, from, want, lang);
                if (next !== null) text = next;
                break;
            }
        }
        e.text = text;
    }
}

// Имя внутри слова: катакана не из середины другой катаканы (アン не в アンナ — там одна буква сверху, это другое имя), а рядом с
// иероглифом, «・» или своим словом катаканой от двух букв — да (セイベル人形, セイベル・フォン・オルダン, セイベルパパ)
const KATA = /[\p{sc=Katakana}ー]/u;
function inside(src, key) {
    const kata = /^[\p{sc=Katakana}ー]+$/u.test(key);
    const run = (from, step) => { let n = 0; for (let j = from; j >= 0 && j < src.length && KATA.test(src[j]); j += step) n++; return n; };
    for (let i = src.indexOf(key); i >= 0; i = src.indexOf(key, i + 1)) {
        if (!kata || [run(i - 1, -1), run(i + key.length, 1)].every((n) => n === 0 || n >= 2)) return true;
    }
    return false;
}

class WordStore {
    constructor(svc) {
        this.svc = svc;
    }

    // Наборы: тесты подставляют свои в svc.termPacks (как labelSets), иначе встроенные
    packs() { return this.svc.termPacks || defaultPacks(); }

    db() { return this.svc.db(); }

    // Строки terms для игры и для всех игр. Нет таблицы — пусто
    async rowsOf(id, lang) {
        try {
            return await this.db().all("SELECT game, src, text, kind, origin, gender, prev, at FROM terms WHERE lang = ? AND game IN ('', ?)", [lang, id]);
        } catch (e) {
            return [];
        }
    }

    // Стиль игры: { honorifics }. Нет столбца или строки — пусто (умолчание — по языку)
    async styleOf(id) {
        try {
            return parseJson((await this.db().get('SELECT style FROM game_translation WHERE id = ?', [id]))?.style);
        } catch (e) {
            return {};
        }
    }

    // Свой перевод (import) целой строки-слова: Map(оригинал → перевод). Человек перевёл так сам — это главнее любого
    // закрепления и правки, иначе сборка строк и глоссарий DeepL держали бы чужой вариант. Нет таблицы — пусто
    async ownLines(lang, srcs) {
        const out = new Map();
        try {
            for (let i = 0; i < srcs.length; i += 500) {
                const part = srcs.slice(i, i + 500);
                for (const r of await this.db().all(`SELECT src, text FROM translations WHERE lang = ? AND origin = 'import' AND text != '' AND src IN (${part.map(() => '?').join(',')})`, [lang, ...part])) out.set(r.src, r.text);
            }
        } catch (e) { /* нет таблицы — своих строк нет */ }
        return out;
    }

    // Всё, что нужно, чтобы собрать слово: строки базы по уровням, правки как карта для lineTerm, голоса библиотеки, стиль
    async state(id, lang) {
        const game = new Map();
        const all = new Map();
        for (const r of await this.rowsOf(id, lang)) (r.game === '' ? all : game).set(r.src, r);
        // Правка человека для lineTerm: для всех игр, поверх неё — для этой игры. Пустая правка («не закреплять») — не перевод
        const user = new Map();
        for (const rows of [all, game]) {
            for (const r of rows.values()) {
                if (r.origin !== 'user') continue;
                for (const key of [norm(r.src), flat(norm(r.src))]) r.text ? user.set(key, r.text) : user.delete(key);
            }
        }
        const overrides = await this.svc.terms.overrides(lang).catch(() => new Map());
        const style = await this.styleOf(id);
        const honorifics = HONORIFICS.includes(style.honorifics) ? style.honorifics : defaultHonorifics(lang);
        return { game, all, user, overrides, style: { honorifics }, explicit: HONORIFICS.includes(style.honorifics) };
    }

    // Слова игры с переводом: Map(оригинал → { src, text, kind, from, pack?, unchecked?, alt?, gender, prev, n? }).
    // from: own | game | all | lib | pack | auto | machine. Кроме слов — их сочетания с обращением (kind 'form', base — имя)
    // для сборки строк и глоссария. Источник слов — text.terms (кандидаты игры); dict — машинные переводы строк
    async resolve(id, lang, text, dict) {
        return (await this.build(id, lang, text, dict)).entries;
    }

    // То же и ещё функция поиска перевода слова для compose: слова игры, а что не слово игры — правки, библиотека, набор
    async lookup(id, lang, text, dict) {
        return (await this.build(id, lang, text, dict)).find;
    }

    async build(id, lang, text, dict) {
        const st = await this.state(id, lang);
        const packs = this.packs();
        const entries = new Map();
        const own = await this.ownLines(lang, (text?.terms || []).map((c) => c?.src).filter(Boolean));
        for (const c of text?.terms || []) {
            if (!c?.src || entries.has(c.src)) continue;
            const g = st.game.get(c.src);
            const a = st.all.get(c.src);
            const key = norm(c.src);
            const pinned = (r) => (r?.origin === 'auto' || r?.origin === 'gone') && r.text;
            const pack = entryOf(c.src, packs);
            const [value, from] = [
                [own.get(c.src), 'own'], [g?.origin === 'user' && g.text, 'game'], [a?.origin === 'user' && a.text, 'all'],
                [st.overrides.get(key) ?? st.overrides.get(flat(key)), 'lib'], [pack?.term[lang], 'pack'],
                [pinned(g), 'auto'], [dict?.get?.(c.src), 'machine'],
            ].find(([v]) => v) || [];
            // «Не закреплять»: слово, отклонённое для этой игры, не держим — ни из набора, ни из правки для всех игр: правка
            // игры по порядку главенства выше их. Выше неё только свой перевод строки
            if (!value || (g?.origin === 'user' && !g.text && from !== 'own')) continue;
            entries.set(c.src, {
                src: c.src, text: value, from, kind: g?.kind || c.kind || 'word', n: c.n, gender: g?.gender || a?.gender || '', prev: g?.prev || '',
                pack: pack?.pack.id, unchecked: !!pack && (pack.pack.unchecked.includes(lang) || !!pack.term.check?.includes?.(lang)),
                alt: pack?.term.alt?.[lang],
            });
        }
        sameName(entries, lang);
        for (const e of [...entries.values()]) {
            if (!PERSON.has(e.kind)) continue;
            for (const f of honorificForms(e.src, e.text, { lang, style: st.style.honorifics, gender: e.gender, source: text?.source })) {
                if (!entries.has(f.ja)) entries.set(f.ja, { src: f.ja, text: f.text, from: e.from, kind: 'form', base: e.src, gender: '', prev: '' });
            }
        }
        const index = new Map();
        for (const e of entries.values()) for (const k of [e.src, norm(e.src), flat(norm(e.src))]) if (!index.has(k)) index.set(k, e);
        // Слово, которого нет среди слов игры: правки людей, библиотека, набор (стандартные строки, сообщения боя)
        const find = (w) => {
            if (typeof w !== 'string') return undefined;
            return (index.get(w) ?? index.get(norm(w)) ?? index.get(flat(norm(w))))?.text ?? lineTerm(w, lang, { packs, overrides: st.overrides, game: st.user });
        };
        return { entries, find, st };
    }

    // Закрепить первый перевод слов, что переведены в этом прогоне (имена, места, катакана): [{ src, text, kind }].
    // Правку человека и прежнее закрепление не трогаем; след снятой правки без прежнего значения ('gone' и пустой текст) —
    // не запрет, а «слова нет»: закрепляем заново, иначе после отката перевод слова менялся бы от запуска к запуску. same: перевод равен оригиналу (катакана «Orc» в японской игре) —
    // тоже закрепляем, чтобы слово не уходило в платную службу при каждом запуске. Возвращает, сколько записано
    async pinAuto(id, lang, items) {
        const rows = [];
        for (const it of items || []) {
            if (!it?.src || typeof it.text !== 'string' || !it.text.trim() || /[\t\r\n]/.test(it.text) || (it.text === it.src && !it.same)) continue;
            rows.push([id, lang, it.src, it.text.trim(), KINDS.includes(it.kind) ? it.kind : 'word', Date.now()]);
        }
        if (!rows.length) return 0;
        let changed = 0;
        try {
            changed = await this.svc.writeMany(`INSERT INTO terms (game, lang, src, text, kind, origin, at) VALUES (?, ?, ?, ?, ?, 'auto', ?)
                ON CONFLICT(game, lang, src) DO UPDATE SET text = excluded.text, kind = excluded.kind, origin = 'auto', at = excluded.at
                WHERE terms.origin = 'gone' AND terms.text = ''`, rows);
        } catch (e) {
            return 0;
        }
        if (changed) this.svc.version++;
        return changed;
    }

    // Строки игры, где встречаются слова: Map(слово → [строка]) — по одной регулярке на все слова. Предел на слово — чтобы
    // голосование не разрасталось
    linesOf(strings, srcs, cap = 400) {
        const matcher = makeMatcher(srcs);
        const out = new Map();
        for (const s of strings) {
            for (const h of findTerms(s, matcher)) {
                const list = out.get(h.item) || out.set(h.item, []).get(h.item);
                if (list.length < cap && list[list.length - 1] !== s) list.push(s);
            }
        }
        return out;
    }

    // Для готовой игры: слову без закрепления ставим тот перевод, что в ней уже есть. Строка-слово (虹の村 → «Adina» из
    // Actors) — её перевод; говорящий и слово в украшениях — их подпись («\C[9]伝令兵ライアン\C[0]：» → «Глашатай Райан»: что
    // игрок видел, то и остаётся); имя катаканой без подписи — голосованием по строкам (ヴェルディア → Veldia в 49 строках).
    // Голосование по роли дало бы одно слово фразы («Восточного», «Член»), поэтому только катакана, и
    // ответ проверен (voteWord, pinnable). Не нашлось — слово переведёт пачка слов. Расхождения потом показывает проверка. Пишет
    // только недостающее; платного ничего. Возвращает, сколько слов закреплено
    async seed(id, lang, text, dict) {
        const { entries, st } = await this.build(id, lang, text, dict);
        const missing = (text?.terms || []).filter((c) => c?.src && !st.game.has(c.src) && !['own', 'game', 'all', 'lib', 'pack'].includes(entries.get(c.src)?.from));
        if (!missing.length) return 0;
        const need = missing.filter((c) => !entries.get(c.src)?.text).map((c) => c.src);
        // Подписи — по всем строкам с переводом, и по строкам реплик «по строкам» (covered): на экране у готовой игры они.
        // Не говорящему (ядро «\C[3]体力\C[0]─3», серия) — только подпись из двух строк: одна — может быть и обрывком
        const shown = need.length ? [...new Set([...(text.all || []), ...(text.covered || [])])].filter((s) => dict.has(s)) : [];
        const labels = need.length ? labelsOf(shown.map((s) => ({ src: s, text: dict.get(s) })), need, lang) : new Map();
        // Строки со словом — всеми словами сразу: самое длинное раньше, и часть (ボーイ) не голосует строками целого (ひよこボーイ).
        // Для сравнения — строки без слова (как в list): слово, что есть везде («Это»), — не перевод
        const lines = need.length ? this.linesOf(text.all, need) : new Map();
        const sample = [];
        for (const s of text.all || []) { if (sample.length >= 400) break; if (dict.has(s)) sample.push({ src: s, text: dict.get(s) }); }
        const items = [];
        const votes = [];
        for (const c of missing) {
            let t = entries.get(c.src)?.text;
            // Слово из одной буквы по подписи не закрепляем: «種：霜かぶ ×3» — не говорящий «種», а «Семена:», и подпись «Сорт»
            // перебила бы перевод всех таких строк (Copper Field). Его переведёт пачка слов
            const label = !t && [...c.src].length >= 2 && labels.get(c.src);
            if (label && (PERSON.has(c.kind) || label.weight >= 4) && pinnable(c.src, label.text, lang)) t = label.text;
            if (!t && lines.has(c.src)) {
                const own = new Set(lines.get(c.src));
                const mine = [...own].filter((s) => dict.has(s)).map((s) => ({ src: s, text: dict.get(s) }));
                const v = voteWord(c.src, [...mine, ...sample.filter((p) => !own.has(p.src))], lang);
                if (v) votes.push({ c, ...v });
                continue;
            }
            if (t) items.push({ src: c.src, text: t, kind: c.kind });
        }
        // Одно слово перевода — у одного слова игры: «Ордан» стоит и в строках オルダン (в каждой), и в строках クリア («オルダン防衛１
        // クリア»). Слово, что уже чьё-то (подпись или строка-слово из одного слова), и слово, что чаще у другого голосующего, — не берём
        const stem = (x) => stemOf(x, lang).join(' ');
        const owned = new Set([...entries.values(), ...items].filter((e) => e.text && !/\s/.test(e.text.trim())).map((e) => stem(e.text)));
        const best = new Map();
        for (const v of votes) if (!(best.get(stem(v.text))?.share >= v.share)) best.set(stem(v.text), v);
        for (const v of votes) if (!owned.has(stem(v.text)) && best.get(stem(v.text)) === v) items.push({ src: v.c.src, text: v.text, kind: v.c.kind });
        return this.pinAuto(id, lang, items);
    }

    // Слова игры для окна: с переводом, откуда он, сколько строк слово задевает и в скольких перевод другой.
    // q — поиск по оригиналу и переводу; kind — вид слова, id набора или группа (names, skills); differ — только с расхождением
    async list(id, { q = '', kind = '', differ = false, limit = 400 } = {}) {
        const svc = this.svc;
        const lang = await svc.langOf(id);
        if (!lang) throw fail('Перевод не включён', 409, 'tl-off');
        const text = await svc.gameText(id);
        if (!text) throw fail('У игры нет данных RPG Maker MV/MZ', 409, 'tl-no-data');
        let dict = await svc.dictionary(id, lang, { fresh: true });
        if (await this.seed(id, lang, text, dict)) dict = await svc.dictionary(id, lang, { fresh: true });
        const built = await svc.builtOf(id, lang);
        const { entries, st } = await this.build(id, lang, text, dict);
        const words = [...entries.values()].filter((e) => e.kind !== 'form');
        const stats = new Map(words.map((e) => [e, { lines: 0, differ: 0 }]));
        const bySrc = new Map(words.map((e) => [e.src.normalize('NFKC').trim(), e]));
        const matcher = makeMatcher(words);
        // Строки, где перевод слова другой, — из них окно показывает «ещё Werdia, Verdia». Для сравнения variantsOf нужны
        // и строки без слова: берём первые сотни переведённых
        const odd = new Map();
        const sample = [];
        for (const s of text.all) {
            if (sample.length < 400 && !built.has(s) && dict.has(s)) sample.push({ src: s, text: dict.get(s) });
            const t = built.has(s) ? undefined : dict.get(s);
            const seen = new Set();
            for (const h of findTerms(s, matcher)) {
                if (seen.has(h.item)) continue;
                seen.add(h.item);
                const n = stats.get(h.item);
                n.lines++;
                if (t !== undefined && !hasTerm(t, h.item.text, lang, h.item.alt)) {
                    n.differ++;
                    const list = odd.get(h.item) || odd.set(h.item, []).get(h.item);
                    if (list.length < 300) list.push({ src: s, text: t });
                }
            }
            // Слово из одной буквы во фразах не ищется — только целой строкой
            const whole = bySrc.get(s.normalize('NFKC').trim());
            if (whole && !seen.has(whole) && [...whole.src].length < 2) stats.get(whole).lines++;
        }
        const groups = { names: ['name', 'speaker'], skills: ['skill', 'state'] };
        const needle = String(q).trim().toLowerCase();
        const rank = (e) => KINDS.indexOf(e.kind);
        const items = words
            .map((e) => ({ ...stats.get(e), src: e.src, text: e.text, kind: e.kind, from: e.from, pack: e.pack, unchecked: e.unchecked, gender: e.gender, prev: e.prev, n: e.n }))
            .filter((x) => (!kind || x.kind === kind || x.pack === kind || (groups[kind] || []).includes(x.kind))
                && (!needle || x.src.toLowerCase().includes(needle) || x.text.toLowerCase().includes(needle))
                && (!differ || x.differ > 0))
            .sort((a, b) => rank(a) - rank(b) || b.lines - a.lines || (a.src < b.src ? -1 : 1));
        // Другие написания — только у показанных слов с расхождением: по основе, без самого перевода слова. Имя, место и
        // враг пишутся почти так же («Werdia» и «Verdia») — иначе «The» и «King» из соседних слов попали бы в список
        const byItem = new Map(words.map((e) => [e.src, e]));
        for (const x of items.slice(0, limit)) {
            const e = byItem.get(x.src);
            if (!x.differ) continue;
            const close = ['name', 'speaker', 'place', 'enemy'].includes(x.kind);
            const pairs = new Map([...sample, ...(odd.get(e) || [])].map((p) => [p.src, p]));
            x.others = variantsOf(x.src, [...pairs.values()], { lang })
                .filter((v) => !hasTerm(v.text, x.text, lang, e.alt) && !hasTerm(x.text, v.text, lang)
                    && (!close || levenshtein(v.text.toLowerCase(), x.text.toLowerCase(), 2) <= ([...x.text].length <= 5 ? 1 : 2)))
                .slice(0, 4).map((v) => ({ text: v.text, n: v.n }));
        }
        const kinds = {};
        for (const e of words) kinds[e.kind] = (kinds[e.kind] || 0) + 1;
        return {
            lang, style: { honorifics: st.style.honorifics, custom: st.explicit },
            packs: this.packs().filter((p) => words.some((e) => e.pack === p.id)).map((p) => ({ id: p.id, title: p.title, unchecked: p.unchecked.includes(lang) })),
            kinds, summary: { words: words.length, differ: words.filter((e) => stats.get(e).differ > 0).length, built: built.size },
            total: items.length, items: items.slice(0, limit),
        };
    }

    // Записать правку слова: для игры (scope 'game') или для всех игр ('all'). Пустой text — «не закреплять».
    // revert — убрать правку: закреплённое прежнее значение возвращается. prev — что было до правки
    async set(id, lang, { src, text, scope = 'game', gender, kind, prev = '', current = '', revert = false }) {
        if (!LANGS.includes(lang)) throw fail('Такого языка нет');
        if (typeof src !== 'string' || !src.trim() || src.length > 200) throw fail('Нужно слово');
        if (!['game', 'all'].includes(scope)) throw fail('Область — game или all');
        if (gender !== undefined && !GENDERS.includes(gender)) throw fail('Пол — f, m или пусто');
        if (text !== undefined && (typeof text !== 'string' || text.length > 200 || /[\t\r\n]/.test(text))) throw fail('Перевод слова — одна строка до 200 знаков');
        const game = scope === 'all' ? '' : id;
        const key = [game, lang, src];
        const old = await this.db().get('SELECT text, kind, origin, gender, prev FROM terms WHERE game = ? AND lang = ? AND src = ?', key);
        // Строку не стираем, а помечаем origin 'gone' (ни слово человека, ни пустое «не закреплять»): иначе слияние при
        // восстановлении из копии (routes/backup.js, ownTerm) вернуло бы правку из старой копии, ведь у неё не было соперника.
        // Для сборки 'gone' — то же, что 'auto': text хранит закреплённое прежнее значение, пустой — слово без закрепления
        if (old?.origin === 'gone') old.origin = 'auto';
        if (revert) {
            if (old?.origin === 'user') {
                // Было закреплено до правки — закрепление возвращается
                await this.db().run("UPDATE terms SET text = ?, origin = 'gone', prev = '', at = ? WHERE game = ? AND lang = ? AND src = ?",
                    [game && old.prev ? old.prev : '', Date.now(), ...key]);
            }
            this.svc.version++;
            return;
        }
        // Только пол — слово остаётся как было (закреплённое или правка)
        const keepText = text === undefined;
        const value = keepText ? (old?.text ?? current) : text.trim();
        if (keepText && !value) throw fail('У слова ещё нет перевода');
        const origin = keepText ? (old?.origin || 'auto') : 'user';
        // Вторая правка подряд не затирает исходное закрепление: откат возвращает то, что было до первой правки
        const was = old?.origin === 'user' && old.prev && old.prev !== value ? old.prev
            : old?.text && old.text !== value ? old.text : (prev && prev !== value ? prev : old?.prev || '');
        await this.db().run(`INSERT INTO terms (game, lang, src, text, kind, origin, gender, prev, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(game, lang, src) DO UPDATE SET text = excluded.text, origin = excluded.origin, gender = excluded.gender, prev = excluded.prev, at = excluded.at`,
        [...key, value, KINDS.includes(kind) ? kind : (old?.kind || 'word'), origin, gender === undefined ? (old?.gender || '') : gender, was, Date.now()]);
        // Правка для всех игр заменяет правку этой игры, иначе она так и закрывала бы новое слово
        // Строку игры не стираем, а оставляем следом 'gone' (как при откате): иначе старая копия при восстановлении вернула бы правку игры
        if (game === '' && id) await this.db().run("UPDATE terms SET text = '', origin = 'gone', prev = '', at = ? WHERE game = ? AND lang = ? AND src = ? AND origin = 'user'", [Date.now(), id, lang, src]).catch(() => {});
        this.svc.version++;
    }

    // Стиль игры: { honorifics: 'keep' | 'drop' }. Сборка и глоссарий читают его при следующем чтении словаря
    async setStyle(id, patch) {
        const style = await this.styleOf(id);
        if (patch?.honorifics !== undefined) {
            if (!HONORIFICS.includes(patch.honorifics)) throw fail('Обращения — keep или drop');
            style.honorifics = patch.honorifics;
        }
        await this.db().run(`INSERT INTO game_translation (id, style) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET style = excluded.style`, [id, JSON.stringify(style)]);
        this.svc.version++;
        this.svc.onChange(id);
        return { honorifics: HONORIFICS.includes(style.honorifics) ? style.honorifics : defaultHonorifics(await this.svc.langOf(id) || 'en'), custom: HONORIFICS.includes(style.honorifics) };
    }

    // Изменить слово и применить: 1) собранные строки поменяются сами (словарь), 2) прежний вариант в машинных строках
    // заменяется целым словом бесплатно — en и de всегда, ru при той же основе, 3) что осталось — список и цена перевода
    // заново. Свой перевод строки (import) не трогается. Замена пишет в общий словарь: та же строка в другой игре тоже поменяется
    async apply(id, lang, change) {
        const svc = this.svc;
        const src = change?.src;
        const text0 = await svc.gameText(id);
        if (!text0) throw fail('У игры нет данных RPG Maker MV/MZ', 409, 'tl-no-data');
        const dict0 = await svc.dictionary(id, lang, { fresh: true });
        const before = (await this.build(id, lang, text0, dict0)).entries.get(src);
        const key = String(src).normalize('NFKC');
        // Реплика «по строкам» (готовая игра) — своими строками: записи в базе у них, а не у ключа реплики
        const hit = (await svc.rowItems(id, lang, text0)).filter((s) => s.normalize('NFKC').includes(key));
        const seen = new Map(hit.map((s) => [s, dict0.get(s)]));
        const g = await this.db().get("SELECT prev FROM terms WHERE game = ? AND lang = ? AND src = ?", [change.scope === 'all' ? '' : id, lang, src]).catch(() => null);
        await this.set(id, lang, { ...change, kind: change.kind || before?.kind, prev: before?.text || '', current: before?.text || '' });
        const dict1 = await svc.dictionary(id, lang, { fresh: true });
        const after = (await this.build(id, lang, text0, dict1)).entries.get(src);
        const built = await svc.builtOf(id, lang);
        const target = change.revert ? after?.text : (change.text === undefined ? after?.text : change.text.trim());
        const out = { changed: hit.filter((s) => dict1.get(s) !== seen.get(s)).length, swapped: 0, rest: 0, lines: [], estimate: null, shared: false };
        if (target) {
            // Прежние варианты: то, что было, закреплённое раньше, перевод самого слова и близкие по написанию из строк
            const old = new Set([before?.text, g?.prev, dict0.get(src)].filter((x) => x && x !== target));
            const pairs = hit.filter((s) => dict0.has(s) && !built.has(s)).map((s) => ({ src: s, text: dict0.get(s) }));
            for (const v of variantsOf(src, pairs, { lang })) {
                for (const f of v.forms.slice(0, 1)) if (f !== target && levenshtein(f.toLowerCase(), target.toLowerCase(), 2) <= ([...target].length <= 5 ? 1 : 2)) old.add(f);
            }
            const origin = new Map();
            const cand = hit.filter((s) => !built.has(s) && dict1.has(s));
            for (let i = 0; i < cand.length; i += 500) {
                const part = cand.slice(i, i + 500);
                for (const r of await this.db().all(`SELECT src, origin FROM translations WHERE lang = ? AND src IN (${part.map(() => '?').join(',')})`, [lang, ...part])) origin.set(r.src, r.origin);
            }
            const rows = [];
            const rest = [];
            for (const s of cand) {
                const t = dict1.get(s);
                // Свой перевод строки — работа человека: не заменяем и не предлагаем перевести заново
                if (origin.get(s) === 'import' || hasTerm(t, target, lang, after?.alt)) continue;
                let next = null;
                if (origin.get(s) === 'machine') {
                    for (const o of old) {
                        if (!hasTerm(t, o, lang)) continue;
                        next = swapVariant(t, o, target, lang);
                        if (next !== null && next !== t) break;
                    }
                }
                if (next && next !== t) rows.push([next, Date.now(), s, lang, t]);
                else rest.push(s);
            }
            // Словарь строк общий для всех игр: правка «только для этой игры» не трогает его, если другая игра закрепила
            // это слово по-своему — иначе её строки поменялись бы молча. Тогда остаётся платный путь
            const foreign = change.scope !== 'all' && await this.db().get("SELECT 1 FROM terms WHERE game != '' AND game != ? AND lang = ? AND src = ? AND text != '' AND text != ? LIMIT 1", [id, lang, src, target]).catch(() => null);
            if (foreign) { rest.push(...rows.map((r) => r[2])); rows.length = 0; }
            if (rows.length) {
                out.swapped = await svc.writeMany("UPDATE translations SET text = ?, at = ? WHERE src = ? AND lang = ? AND text = ? AND origin = 'machine'", rows);
                svc.version++;
            }
            out.rest = rest.length;
            out.lines = rest.slice(0, REST_LIMIT);
            if (rest.length) {
                // Цена — только этих строк (estimate считает ещё всё непереведённое в игре): служба и остаток лимита — его
                const est = await svc.estimate(id, lang, out.lines);
                out.estimate = { todo: rest.length, chars: rest.reduce((n, x) => n + x.length, 0), engine: est.engine, left: est.left };
            }
            out.shared = out.swapped > 0;
        }
        svc.onChange(id);
        return out;
    }
}

module.exports = { WordStore, KINDS, sameName, inside };
