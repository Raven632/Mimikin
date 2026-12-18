// Звуки в репликах: вздохи, крики, смех, звукоподражания («どきどき♪», «…っはぁ…はぁ…！», «うぅっ…»). Служба переводит
// их плохо и каждый раз по-разному: «Нюх-нюх» вместо стука, «Упс!» вместо вздоха, строка из 280 повторов «-рю» на
// восемь строк окна. Поэтому строка из одних звуков в службу не уходит: её переводит своя
// таблица — одинаково и бесплатно. Правило «это звук» — то же, что в замерах на наборе оценки: каждый кусок строки между
// знаками — кана из вздохов (гласные, ん, は–ほ, маленькие, ー), повтор слога («とんとん») или короткое звукоподражание
// с маленькой каной или «っ» на конце («ぽんっ»). Слова из тех же букв («はい», «いく», «おいしい») — не звук.
// Чистые функции без базы и сети: их зовут разбор реплик (utils/gametext.js, isSoft) и перевод игры (services/translate.js)
const { INLINE } = require('./gametext.js');

const CODES = new RegExp(`${INLINE.source}|[\\r\\n]+`, 'g');
// Кусок строки: код игры (остаётся как есть), кана или один любой знак
const TOKEN = new RegExp(`(${INLINE.source})|([ぁ-ゖァ-ヺー]+)|([\\s\\S])`, 'gu');
// Знаки между кусками звука: скобки, многоточия, восклицания, сердечки, пробелы, тире
const SEP = /[「」『』（）()【】…‥・、。，．！？!?♥♡❤💕♪☆★\s~〜～.,―─—\uFE0F]+/u;
const HEART = /[♥♡❤💕]/u;
const KANA = /^[ぁ-ゖー]+$/u;
// Буквы вздохов, буквы звукоподражаний, маленькие
const SOUND = new Set('あいうえおんぁぃぅぇぉっはひふへほゃゅょー');
const SFX = new Set([...SOUND, ...'ぐぷちゅぬぱぴぺぽびぶべぼずじぢづどだでれろるくきにむし']);
const SMALL = new Set('ぁぃぅぇぉっゃゅょ');
// Слова из букв звуков: ответы, обращения и частые слова игр. Сравниваются в общем виде (canon): маленькие гласные —
// большими, ー — гласной слога, «っ» на конце снят; второй раз — ещё и без «っ» внутри («いっく» = «いく»)
const WORDS = new Set([
    'はい', 'いいえ', 'いえ', 'うん', 'ううん', 'おい', 'おおい', 'いい', 'ほう', 'へえ', 'ふうん', 'あい', 'おう', 'ええ', 'はあい',
    'じゃ', 'じゃあ', 'じゃん', 'でしょ', 'じじい', 'いろいろ', 'じぶん', 'じゅうぶん', 'ずるい', 'ひどい',
    'いく', 'いぐ', 'いちゃう', 'いちゃ', 'でる', 'でちゃう', 'でちゃ', 'くる', 'きて', 'くれ', 'しぬ',
    'おきい', 'おおきい', 'ちょ', 'ちょい', 'じょうぶ', 'だいじょうぶ', 'どうじゃ', 'うむ', 'しぶしぶ', 'いぱい', 'いぱ', 'いいだろ', 'では',
    'しちゃう', 'ちくしょう', 'ちくしょお', 'ちくしょ', 'しゅき', 'しゅきい',
    // Их тоже переводила служба, а таблица писала буквами: «おいしーー» — «Оишиии», кашель «えほっえほっ» —
    // «Эхо-эхо», «あれぇ？» — «Арее?» (перепись на 10 играх)
    'おいしい', 'おいひい', 'ちょうだい', 'えほ', 'あれ', 'すき', 'いえい', 'ええい',
]);

const toHira = (s) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
// Знак «хриплого» голоса после гласной («おぉ゛ッ», «あ”〜») — не буква: звук тот же, в переводе его нет
const ROUGH = /(?<=[ぁ-ゖァ-ヺー])(?:[゛゜\u3099\u309A]|”(?=[〜～ーぁ-ゖァ-ヺ]))/gu;
// Повтор каны длиннее двух сжимается до двух: «るるるるる» → «るる», «ぁぁぁぁ» → «ぁぁ», и полуширинной тоже: «ｷﾀｰｰｰｰｰｰｰ!!» →
// «ｷﾀｰｰ!!» (иначе ответ «Kitaaaaaaa!!» правило «ответ зациклился» приняло бы за цикл)
const REPEAT = /([ぁ-ゖァ-ヺーｦ-ﾟ])\1{2,}/gu;
const collapse = (s) => s.replace(REPEAT, '$1$1');
// Волна перед «ん» внутри слова — протяжка, а не знак: «う～ん» — это «うーん» («хм»), а не «у» и отдельное «м»
const WAVE_N = /(?<=[ぁ-ゖァ-ヺー])[～〜~]+(?=[んン])/gu;
const spoken = (s) => collapse(s.replace(ROUGH, '').replace(WAVE_N, 'ー'));

// ---- Слоги: кана → [согласный, гласный] (как в Хэпбёрне) ------------------------------------------------------------

const ROWS = {
    '': 'あいうえお', k: 'かきくけこ', g: 'がぎぐげご', s: 'さしすせそ', z: 'ざじずぜぞ', t: 'たちつてと', d: 'だぢづでど',
    n: 'なにぬねの', h: 'はひふへほ', b: 'ばびぶべぼ', p: 'ぱぴぷぺぽ', m: 'まみむめも', r: 'らりるれろ',
};
const VOWELS = 'aiueo';
const BASE = new Map();
for (const [c, row] of Object.entries(ROWS)) [...row].forEach((ch, i) => BASE.set(ch, [c, VOWELS[i]]));
// Исключения ряда: し, ち, つ, じ, ぢ, づ, ふ; и я/ю/ё, ва, во, ву
Object.entries({ し: ['sh', 'i'], ち: ['ch', 'i'], つ: ['ts', 'u'], じ: ['j', 'i'], ぢ: ['j', 'i'], づ: ['z', 'u'], ふ: ['f', 'u'], や: ['y', 'a'],
    ゆ: ['y', 'u'], よ: ['y', 'o'], わ: ['w', 'a'], を: ['', 'o'], ゔ: ['v', 'u'], ゃ: ['y', 'a'], ゅ: ['y', 'u'], ょ: ['y', 'o'], ゎ: ['w', 'a'] })
    .forEach(([ch, cv]) => BASE.set(ch, cv));
const SMALL_VOWEL = { ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o' };
const LARGE = { ぁ: 'あ', ぃ: 'い', ぅ: 'う', ぇ: 'え', ぉ: 'お' };
const VOWEL_KANA = { a: 'あ', i: 'い', u: 'う', e: 'え', o: 'お' };

// Слоги куска каны: { c — согласный ('' — гласная, 'N' — ん), v — гласная, y — смягчение (きゃ), p — сколько раз протянут,
// stop — «っ» после слога }
function syllables(h) {
    const out = [];
    for (const ch of h) {
        const last = out[out.length - 1];
        if (ch === 'っ') { if (last) last.stop = true; continue; }
        if (ch === 'ー') { if (last) last.p++; continue; }
        if (ch === 'ん') {
            if (last?.c === 'N' && !last.stop) last.p++;
            else {
                if (last) last.stop = false;            // «ぶぅっん» — «буун», а не «буу-н»
                out.push({ c: 'N', v: '', y: false, p: 0, stop: false });
            }
            continue;
        }
        if ('ゃゅょ'.includes(ch) && last && last.c !== 'N' && last.c !== '' && !last.stop) {
            last.y = true;
            last.v = BASE.get(ch)[1];
            continue;
        }
        if (SMALL_VOWEL[ch]) {
            const v = SMALL_VOWEL[ch];
            if (last && last.v === v && !last.stop) last.p++;
            else if (last && last.c && last.c !== 'N' && !last.stop) last.v = v;           // ふぁ → «фа»
            else out.push({ c: '', v, y: false, p: 0, stop: false });
            continue;
        }
        const cv = BASE.get(ch);
        if (!cv) continue;
        // Та же гласная подряд («ああ», «はあ») — протяжка, а не новый слог
        if (cv[0] === '' && last && last.c !== 'N' && last.v === cv[1] && !last.stop) { last.p++; continue; }
        out.push({ c: cv[0], v: cv[1], y: false, p: 0, stop: false });
    }
    return out;
}

// ---- Как слог пишется на языке перевода ---------------------------------------------------------------------------

const RU_CONS = { k: 'к', g: 'г', s: 'с', sh: 'ш', z: 'з', j: 'дж', t: 'т', ch: 'ч', ts: 'ц', d: 'д', n: 'н', h: 'х', f: 'ф', b: 'б', p: 'п', m: 'м', r: 'р', w: 'в', v: 'в', y: '' };
const RU_VOWEL = { a: 'а', i: 'и', u: 'у', e: 'е', o: 'о' };
const RU_SOFT = { a: 'я', i: 'и', u: 'ю', e: 'е', o: 'ё' };
const DE_CONS = { sh: 'sch', ch: 'tsch', j: 'dsch', z: 's', y: 'j', v: 'w' };
// Шипящие смягчения не пишут: «しゃ» — «ша», «sha», «scha»
const HUSH = new Set(['sh', 'ch', 'j']);

function syllableText(s, lang, first) {
    const cap = lang === 'ru' ? 3 : 4;
    const p = Math.min(s.p, cap);
    if (s.c === 'N') {
        // ん одна или в начале — мычание «м» («んっ» — «м-м»), после гласной — «н»
        const m = first ? (lang === 'ru' ? 'м' : 'm') : (lang === 'ru' ? 'н' : 'n');
        const n = first && s.stop ? Math.max(p, 1) : p;
        return lang === 'ru' ? Array(1 + n).fill(m).join('-') : m.repeat(1 + n);
    }
    if (lang === 'ru') {
        if (!s.c) { const v = s.v === 'e' ? 'э' : RU_VOWEL[s.v]; return Array(1 + p).fill(v).join('-'); }
        const head = RU_CONS[s.c];
        const soft = (s.y || s.c === 'y') && !HUSH.has(s.c);
        const v = soft ? RU_SOFT[s.v] : RU_VOWEL[s.v];
        // Протяжка: «хаа»; после мягкой гласной — через чёрточку («ня-а»), иначе читалось бы «няа»
        return soft && p ? `${head}${v}-${RU_VOWEL[s.v].repeat(p)}` : head + v + RU_VOWEL[s.v].repeat(p);
    }
    const c = lang === 'de' ? (DE_CONS[s.c] ?? s.c) : s.c;
    const y = s.y && !HUSH.has(s.c) ? (lang === 'de' ? 'j' : 'y') : '';
    return c + y + s.v.repeat(1 + p);
}

// «っ» после слога — выдох: после «а», «о», «у» — «х» («あっ» → «Ах», «ふっ» → «Фух»); en и de — «h» после любого слога на
// a, o, u, e («Ah», «Kuh», «Hah»). У «くっ», «ぐっ» в ru гласная уходит: «Кх», «Угх» — так пишут этот звук. Иначе — просто обрыв
function stopText(s, lang) {
    if (!s.stop || s.c === 'N') return '';
    if (lang !== 'ru') return 'aoue'.includes(s.v) && (s.c || s.v !== 'i') ? 'h' : '';
    if (!s.c) return 'aou'.includes(s.v) ? 'х' : '';
    return s.c === 'f' && s.v === 'u' && !s.p ? 'х' : '';
}
const gruntOf = (s, lang) => lang === 'ru' && s.stop && !s.p && !s.y && s.v === 'u' && (s.c === 'k' || s.c === 'g');

// ---- Звукоподражания со смыслом -------------------------------------------------------------------------------------
// Шлепок, стук, всплеск — не буквы, а слово: «ぱんぱん» → «шлёп-шлёп», не «пан-пан». Ключ — без «っ», «ー» и
// маленьких гласных
const MEANING = [
    [['ぐちゃ', 'ぐちょ', 'くちゃ'], { ru: 'хлюп', en: 'squish', de: 'matsch' }],
    [['ぱん', 'ぱつん', 'ぺち', 'ぺちん'], { ru: 'шлёп', en: 'slap', de: 'klatsch' }],
    [['ちゅ', 'ちゅう'], { ru: 'чмок', en: 'smooch', de: 'schmatz' }],
    [['じゅる', 'ちゅる', 'ずず', 'ずぞ'], { ru: 'хлюп', en: 'slurp', de: 'schlürf' }],
    [['ぺろ'], { ru: 'лиз', en: 'lick', de: 'leck' }],
    [['びく', 'びくん', 'ぴく', 'ぴくん'], { ru: 'дёрг', en: 'twitch', de: 'zuck' }],
    [['ぷしゅ'], { ru: 'пшш', en: 'pssh', de: 'pssch' }],
    [['どく', 'どくん', 'どき', 'どきん'], { ru: 'тук', en: 'thump', de: 'poch' }],
    [['くん'], { ru: 'нюх', en: 'sniff', de: 'schnupper' }],
    [['ぱち'], { ru: 'хлоп', en: 'clap', de: 'klatsch' }],
    [['びちゃ', 'ぴちゃ', 'ばしゃ'], { ru: 'плюх', en: 'splash', de: 'platsch' }],
    [['ぶく'], { ru: 'буль', en: 'blub', de: 'blubb' }],
    [['むしゃ'], { ru: 'ням', en: 'munch', de: 'mampf' }],
];
const MEANING_OF = new Map(MEANING.flatMap(([keys, words]) => keys.map((k) => [k, words])));
const MEANING_KEYS = [...MEANING_OF.keys()].sort((a, b) => b.length - a.length);
// Смех и хмыканье: буквами они читаются хуже, чем привычным словом
const INTERJECTIONS = new Map([
    ['ふん', { ru: 'хмф', en: 'hmph', de: 'hmpf' }], ['ふふ', { ru: 'хи-хи', en: 'hehe', de: 'hihi' }], ['うふふ', { ru: 'хи-хи', en: 'ufufu', de: 'hihi' }],
    ['ふふふ', { ru: 'хи-хи-хи', en: 'hehehe', de: 'hihihi' }], ['えへへ', { ru: 'хе-хе', en: 'ehehe', de: 'hehe' }], ['へへ', { ru: 'хе-хе', en: 'heh heh', de: 'hehe' }],
    ['あはは', { ru: 'ха-ха', en: 'ahaha', de: 'haha' }], ['はは', { ru: 'ха-ха', en: 'haha', de: 'haha' }],
    ['ち', { ru: 'тц', en: 'tch', de: 'tz' }], ['んしょ', { ru: 'уф', en: 'hup', de: 'hau' }], ['むむ', { ru: 'хм-м', en: 'hmm', de: 'hmm' }],
    ['ううむ', { ru: 'хм', en: 'hmm', de: 'hmm' }], ['えい', { ru: 'эй', en: 'hey', de: 'hey' }],
]);
// Одна гласная и короткие междометия — по куску как есть (без общего вида: «あっ» — выдох «Ах», а не «а»). Буквами по-английски
// они читаются словом или буквой: «え？» — «E?», «あ» — «A», «へ？» — «He?»; «うーん» в общем виде — «ううん» («нет»)
const BARE = new Map([
    ['あ', { ru: 'а', en: 'ah', de: 'ah' }], ['お', { ru: 'о', en: 'oh', de: 'oh' }], ['う', { ru: 'у', en: 'uh', de: 'uh' }],
    ['え', { ru: 'э', en: 'eh', de: 'eh' }], ['へ', { ru: 'хе', en: 'huh', de: 'hä' }], ['うーん', { ru: 'хм', en: 'hmm', de: 'hmm' }],
]);
const bareOf = (h) => BARE.get(h.replace(/[ぁぃぅぇぉ]/g, (c) => LARGE[c]).replace(/ー+/g, 'ー'));
// Ключ таблицы: без «っ», «ー» и маленьких гласных; «ぢ», «づ» звучат как «じ», «ず»
const meaningKey = (h) => h.replace(/[っーぁぃぅぇぉ]/g, '').replace(/ぢ/g, 'じ').replace(/づ/g, 'ず');
// Слово таблицы для куска: целиком, или с одной буквой впереди и протяжкой позади — последней буквой, гласной или «ん»
// («ちゅるるる», «ぱちんっ» — «хлюп», «хлоп»). Просто «внутри» не ищем: «ぴくにっく» (пикник) — не «дёрг»
function meaningOf(key) {
    if (MEANING_OF.has(key)) return MEANING_OF.get(key);
    for (const k of MEANING_KEYS) {
        for (const lead of [0, 1]) {
            if (!key.startsWith(k, lead)) continue;
            const rest = key.slice(lead + k.length);
            if (rest.length <= 2 && [...rest].every((c) => c === k[k.length - 1] || 'あいうえおん'.includes(c))) return MEANING_OF.get(k);
        }
    }
    return null;
}

// Общий вид куска для сравнения со словами: маленькие гласные — большими, ー — гласной предыдущего слога, «っ» в конце снят
function canon(h) {
    let out = '';
    for (const ch of h) {
        if (LARGE[ch]) out += LARGE[ch];
        else if (ch === 'ー') { const v = BASE.get(out[out.length - 1])?.[1]; out += v ? VOWEL_KANA[v] : ''; }
        else out += ch;
    }
    return out.replace(/っ+$/, '');
}
// Слово без протяжки гласной на конце: «はいい» → «はい», «すきい» → «すき», «くるう» → «くる» (гласная слога перед ней),
// «おいしい» → «おいし». Короче двух букв не режем: «いい» остаётся «いい», «へええ» — «へえ»
const vowelOf = (ch) => VOWEL_KANA[BASE.get(ch)?.[1]];
function unstretched(c) {
    const t = c.replace(/([あいうえお])\1+$/u, '$1');
    if ([...t].length < 2) return c;
    return [...t].length > 2 && vowelOf(t.slice(-2, -1)) === t.slice(-1) ? t.slice(0, -1) : t;
}
const STEMS = new Set([...WORDS].map(unstretched));
// Кусок — два слова и больше подряд, после последнего — только протяжка его гласной: «はいはいはい», «いいじゃん», «えほえほ».
// Слово и любые гласные после него — нет: «ええあおお» — вздох, а не «ええ». «ええええ» — два «ええ» подряд — цепочка
// слов: уходит службе, как и любое слово
function chainOf(c) {
    const n = [0];               // n[i] — сколько слов в лучшем разборе первых i букв (undefined — не разбираются)
    for (let i = 1; i <= c.length; i++) {
        for (let j = Math.max(0, i - 6); j <= i - 2; j++) if (n[j] !== undefined && STEMS.has(c.slice(j, i))) n[i] = Math.max(n[i] ?? 0, n[j] + 1);
    }
    for (let k = c.length; k >= 2; k--) {
        if (n[k] >= 2 && [...c.slice(k)].every((ch) => ch === vowelOf(c[k - 1]))) return true;
    }
    return false;
}
const isWord = (h) => {
    // Протяжка на конце и внутри слова не меняет: «じゃあぁ» — то же «じゃあ», «はいいいい» — «はい», «いっぱーい» — «いっぱい»
    for (const x of [h, h.replace(/(?<=.)ー/gu, '')]) {
        const c = canon(x.replace(/(?<=.)[ーっぁぃぅぇぉ]+$/u, ''));
        for (const f of [c, c.replace(/っ/g, '')]) if (WORDS.has(f) || STEMS.has(unstretched(f)) || chainOf(f)) return true;
    }
    return false;
};

// Кусок между знаками — звук? h — хирагана; kata — кусок был катаканой: у неё «свободное» правило звукоподражаний не
// действует — «ポーション», «ベッド», «バッチ» из тех же букв, а звуки катаканой — вздохи, повторы и слова таблицы
function isSound(h, heart, kata) {
    if (bareOf(h)) return true;
    if (isWord(h)) return false;
    const core = h.replace(/^[ーっ]+|[ーっ]+$/g, '') || h;
    if ([...core].every((c) => SOUND.has(c))) return true;
    const chars = [...h];
    const sfx = chars.every((c) => SFX.has(c));
    if (!sfx) return false;
    // Повтор слога или группы («ぱんっぱんっ», «とんっとんっ» — и без «っ»), слово таблицы
    const key = meaningKey(h);
    if (/^(.{1,4})\1+.{0,2}$/u.test(h) || /^(.{1,3})\1+.{0,2}$/u.test(key) || meaningOf(key)) return true;
    if (kata) return false;
    // Короткое звукоподражание: длина без протяжки на конце, маленькая кана или «っ», «ん», «ー» в конце
    const body = [...h.replace(/[ーっぁぃぅぇぉん]+$/u, '')];
    return body.length <= (heart ? 6 : 5) && (chars.some((c) => SMALL.has(c)) || /[っんー]$/u.test(h));
}

// Куски строки без кодов, по знакам: [{ h — хирагана, kata }]
function piecesOf(line) {
    const plain = spoken(String(line).replace(CODES, ' '));
    return plain.split(SEP).filter(Boolean).map((x) => ({ x, h: toHira(x), kata: /[ァ-ヺ]/u.test(x) }));
}

// Имена игры (names — Set оригиналов: герои, враги, предметы, говорящие) звуком не бывают, даже из тех же слогов: «ルル»,
// «ププ», «ポポ» — героиня, а не «Ру-ру». Кусок строки сравнивается с кусками имени, разобранного так же (сжатие «ミミミ» →
// «ミミ», коды и знаки долой). Кусок в одну букву не в счёт: говорящий «ア» не делает «ア…！» словом
const nameKeys = new WeakMap();
function hasName(pieces, names) {
    if (!names?.size) return false;
    let keys = nameKeys.get(names);
    if (!keys || keys.size !== names.size) {
        const set = new Set();
        for (const n of names) for (const p of piecesOf(String(n))) if ([...p.x].length >= 2) set.add(p.x);
        keys = { size: names.size, set };
        nameKeys.set(names, keys);
    }
    return pieces.some((p) => keys.set.has(p.x));
}

// Строка только из звуков (коды, знаки и сердечки не в счёт)? Строка без звуков («……！？», «\V[3]») — нет: переводить там нечего.
// Строка, где кусок — имя игры (names), — тоже нет: «ルル！» — это зовут героиню
function isSoundLine(line, names) {
    if (typeof line !== 'string' || !line) return false;
    const pieces = piecesOf(line);
    if (!pieces.length || pieces.reduce((n, p) => n + [...p.h].length, 0) > 40 || !pieces.every((p) => KANA.test(p.h))) return false;
    if (hasName(pieces, names)) return false;
    const heart = HEART.test(line);
    return pieces.every((p) => isSound(p.h, heart, p.kata));
}

// Кусок каны → слово: звукоподражание из таблицы («хлюп-хлюп»), смех («ха-ха») или буквы по слогам («а-а-ах», «хаа»)
function runText(h, lang) {
    const key = meaningKey(h);
    // Повтор слова таблицы, хвост в две буквы не мешает: «ビクビクビクビクン» — «дёрг-дёрг-дёрг-дёрг»
    const unit = key.match(/^(.{1,3}?)\1+(.{0,2})$/u);
    const repeated = unit && MEANING_OF.get(unit[1]);
    if (repeated) return Array(Math.min(Math.floor(key.length / unit[1].length), 4)).fill(repeated[lang]).join('-');
    const word = bareOf(h) || INTERJECTIONS.get(canon(h).replace(/っ/g, ''));
    if (word) return word[lang];
    const whole = meaningOf(key);
    if (whole) return whole[lang];
    const syl = syllables(h);
    const parts = syl.map((s, i) => (gruntOf(s, lang) ? RU_CONS[s.c] + 'х' : syllableText(s, lang, i === 0) + stopText(s, lang)));
    // Повтор группы слогов — через чёрточку: «むにゃむにゃ» → «муня-муня», «くるくるくるう» → «куру-куру-куру-у»
    const groups = repeatsOf(parts);
    if (groups) return groups;
    // Одинаковые слоги подряд и «っ» внутри — через чёрточку: «あっは» → «ах-ха»
    let out = '';
    parts.forEach((t, i) => {
        if (i && t && out && (t === parts[i - 1] || syl[i - 1].stop)) out += '-';
        out += t;
    });
    return out;
}

// Кусок — повтор группы из 1–3 слогов (дважды и больше), с хвостом или без: группы через чёрточку, иначе null
function repeatsOf(parts) {
    for (let n = 1; n <= 3 && 2 * n <= parts.length; n++) {
        let k = 1;
        while ((k + 1) * n <= parts.length && parts.slice(k * n, (k + 1) * n).every((t, i) => t === parts[i])) k++;
        if (k < 2) continue;
        const group = parts.slice(0, n).join('');
        const rest = parts.slice(k * n).join('');
        return Array(k).fill(group).join('-') + (rest ? (parts[k * n] && group.startsWith(parts[k * n].slice(0, 1)) ? '-' : '') + rest : '');
    }
    return null;
}

const QUOTES = { ru: ['«', '»'], en: ['"', '"'], de: ['„', '“'] };
const PUNCT = { '、': ',', '，': ',', '。': '.', '．': '.', '！': '!', '？': '?', '～': '~', '〜': '~', '（': '(', '）': ')' };
// После этих знаков слово идёт через пробел («Ах♪ а-ах♪», «Ха… ха…!»), как пишут на языках перевода
const SPACE_AFTER = /[,…‥!?♥♡❤💕♪☆★~\uFE0F]$/u;

// Перевод строки из одних звуков своей таблицей, или null, если строка не только из звуков. Коды игры, ♥, ♪ и «…» остаются
// на месте; скобки и знаки — как пишут на языке перевода; первое слово и слово после «!», «?», «.» — с большой буквы.
// names — имена игры, как у isSoundLine
function soundOf(line, lang, names) {
    if (!['ru', 'en', 'de'].includes(lang) || !isSoundLine(line, names)) return null;
    const [open, close] = QUOTES[lang];
    let out = '';
    let words = 0;
    let capital = true;
    let space = false;            // после слова был знак вроде «,», «…», «♥» — следующее слово через пробел
    for (const m of spoken(line).matchAll(TOKEN)) {
        if (m[1] !== undefined) { out += m[1]; continue; }
        if (m[2] !== undefined) {
            let t = runText(toHira(m[2]), lang);
            if (!t) continue;
            if (capital) { t = t[0].toUpperCase() + t.slice(1); capital = false; }
            if (space && !/\s$/.test(out)) out += ' ';
            out += t;
            words++;
            space = false;
            continue;
        }
        const ch = m[3];
        const t = '「『'.includes(ch) ? open : '」』'.includes(ch) ? close : PUNCT[ch] ?? ch;
        out += t;
        if (/[!?.]/.test(t)) capital = true;
        space = words > 0 && SPACE_AFTER.test(t);
    }
    // От строки остались одни коды и пробелы («っ» — просто обрыв): своего перевода нет, пусть будет оригинал
    return /[^\s]/u.test(out.replace(CODES, '')) ? out : null;
}

// До отправки службе: повтор каны длиннее двух — до двух («るるるる» → «るる», иначе служба отвечает сотнями «-рю»);
// счётное слово после числа или \V[n] — долой в конце строки или перед знаком («\V[308]匹» → «\V[308]»: служба пишет
// «животных», «штук»). «2回目», «１０回復», «３体以上» не трогаются — там это часть слова; перед пробелом и следующим предметом
// («塗料４個　雪眠の角２つ») — тоже: без 個 DeepL читал «４» номером («краска № 4»)
const COUNTER = /(\d|[０-９]|\\V\[\d+\])[匹個体人枚回](?=(?:\\[A-Za-z]+(?:\[\d*\])?|\\[{}])*[ \t\u3000]*(?:$|[\r\n]|[！？!?…‥、。，．,.:：;；)）」』】〕〉》♪♥♡❤～〜~\/]))/gu;
function preclean(src) {
    if (typeof src !== 'string') return src;
    return collapse(src).replace(COUNTER, '$1');
}

// Ответ службы — зацикленный: слог подряд больше шести раз («-рю-рю-рю…») или, у строки без иероглифов от шести знаков, ответ
// шире оригинала в 2,5 раза. Ширина — как в разборе реплик: японская буква — одна клетка, латиница и кириллица — половина.
// У строки с иероглифами по длине не судим: «試合会場» → «Место проведения матча» — честный перевод. Короткую тоже: «ほら» →
// «Here you go!», «え？» → «What? What did you say?» — перевод, а не цикл, и знаки за него уже взяты. Тогда вызывающий берёт
// свою транслитерацию (soundOf) или оставляет оригинал
const LOOP_MIN = 6;
const LOOP = /(.{1,4}?)\1{6,}/gsu;
// Повтор от шести раз в самом оригинале («Hyaaaaaaah!!», «Wheeeeeeeee!», «ははははははははは») — перевод его честно повторяет: по
// повтору такой ответ не судим, только по ширине против оригинала как есть. Раньше такие английские возгласы отбрасывались и
// оставались английскими в ru и de, а «Ха-ха-ха-ха-ха-ха-ха-ха» готового перевода заменялось таблицей
const SRC_LOOP = /(.{1,4}?)\1{5,}/gsu;
const repeats = (s, re) => [...s.matchAll(re)].some((m) => /\p{L}/u.test(m[1]));
const FULL = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}　-〿＀-￯ー…]/u;
const widthOf = (s) => [...s].reduce((n, ch) => n + (FULL.test(ch) ? 1 : 0.5), 0);
function looped(src, out) {
    if (typeof src !== 'string' || typeof out !== 'string') return false;
    const o = out.replace(CODES, '');
    const raw = src.replace(CODES, '');
    const own = repeats(raw, SRC_LOOP);
    if (!own && repeats(o, LOOP)) return true;
    const s = own ? raw : preclean(src).replace(CODES, '');
    if (/\p{sc=Han}/u.test(s) || [...s.trim()].length < LOOP_MIN) return false;
    return widthOf(o.trim()) > 2.5 * widthOf(s.trim());
}

module.exports = { isSoundLine, soundOf, preclean, looped };
