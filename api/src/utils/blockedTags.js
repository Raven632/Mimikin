const crypto = require('crypto');
const { secret, onSavedSecret } = require('./secrets.js');

// Все списки и пороги запретной темы — здесь и только здесь: остальные файлы берут их отсюда (gallery.js, galleryTags.js, people.js,
// sceneTitles.js, strictFrames.js…). Встроенное — в коде, всегда включено, настройкой не снимается и не ослабляется. Свой список владельца
// (секрет «blocked», .env BLOCKED_TAGS или «Настройки») только ДОБАВЛЯЕТ запреты. Проверки двух видов: «встроенное ИЛИ его» (blockedTag,
// blockedWord, tagsClear, blockedTitle — для показа) и только встроенное (builtinTag, builtinWord, builtinTagsClear, builtinTitle —
// для всего, что запоминается навсегда: вердикт в базе, удаление файлов, «набор убран»). Список владельца можно поправить или убрать, и
// навсегда записанный по нему приговор вернуть было бы нечем — его прячут при показе, а не стирают

// Доля кадров с тегами про детей среди CG с людьми, с которой игры нет в ленте картинок (gallery.feedAlbums).
// Меньше значение — строже (игра с меньшей долей уже скрыта); больше — слабее. Ослаблять не надо
const FEED_BLOCKED = 0.1;

// Темы, которые библиотека не показывает и не ищет никогда, и подбор их не предлагает: ни карточек, ни чипов. Теги — отпечатками
// SHA-256 их названия без пространства имён («female:», «male:»…): список нужен проверке, а не читателю кода
const BLOCKED = new Set([
    '869cc28dd25de48206a5ab275b14aef421691897269bd82483c1671ba5644d29',
    'c164a49dc160b0fba7ca0e569bfff1b5932160aaa8855fbb887c1e4a8a814c8d',
    '8edb4fc92b919c7e21992b0ebe0e6acc6bdb5b8394a52f689b86d5d00c3d7b5f',
    '0b67579a10e1bdf91d85e65414dc38fcab9b973a97ab661a169a0813338ce7bd',
    'c55fd8a7f68dd354b6fa95d27909c4be931f56bdb28dc094cbfa1392f61ee0e1',
]);

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---- ТАБЛИЦА СЛОВ: каждое встроенное слово записано здесь один раз, а выражения ниже (WORDS, GALLERY_TAG, TITLE_WORD, JA,
// GALLERY_QUERY) собираются из неё. Новое слово — одна строка: ['слово'] — действует везде, как положено каждой проверке.
// Слово строчными, латиница с «_» между частями («age_regression»). Вторая часть строки — отметки, чем слово отличается от обычного:
//   tag    — теги: WORDS (новые места) и теги разметчика картинок (GALLERY_TAG); gal — только для GALLERY_TAG, если там иначе
//   title  — названия и тексты (TITLE_WORD, для CJK — JA)
//   query  — запросы в поиске по картинкам (GALLERY_QUERY: латиница, русский, немецкий)
// Значение отметки: 0 — не применять; 'word' — целым словом (в теге — между «_» и «-», в названии — слово целиком); 'start' — слово
// и всё, что с него начинается («child» ловит «childhood»); 'part' — как часть любой строки; 'lead' — тег начинается с слова
// («baby», «baby_girl»); 'exact' — тег только целиком. Без отметки: латиница — 'word' везде; кириллица — только запросы, 'part';
// иероглифы и кана — только названия, 'part'
// Слово, которое нельзя ловить везде, обязано иметь отметку: «baby» — тег, но не название («Baby» — обычное слово в названиях игр);
// «younger» и «diaper» — только тегом целиком. Что таблица даёт тот же ответ, что прежние выражения, написанные руками, проверяет
// utils/blockedTags.test.js (на словарях проекта и случайных строках) — менять отметки у старых слов с оглядкой на него
const ONLY_TAG = { title: 0, query: 0 };
const NOT_TAG = { tag: 0 };
const ONLY_QUERY = { tag: 0, title: 0 };
const WORD_TABLE = [
    // Латиница: дети, школа, дошкольники
    ['loli', { title: 'start', query: 'start' }],
    ['shota', { title: 'start', query: 'start' }],
    ['lolicon'],
    ['shotacon', { gal: 0 }],     // в тегах разметчика картинок слова нет (так было с самого начала), в новых местах — есть
    ['lolidom'],
    ['child', { tag: 'part', gal: 'start', title: 'start', query: 'start' }],
    ['baby', { tag: 'lead', title: 0 }],
    ['babies', { tag: 'lead', title: 0 }],
    ['infant', { tag: 'exact' }],
    ['infants', NOT_TAG],
    ['toddler', { tag: 'exact' }],
    ['toddlers', NOT_TAG],
    ['kid', NOT_TAG],
    ['kids', NOT_TAG],
    ['underage', NOT_TAG],
    ['preteen', NOT_TAG],
    ['preteens', NOT_TAG],
    ['kindergarten', { tag: 'part', title: 'start', query: 0 }],
    ['elementary', { tag: 'part', query: 0 }],
    // Теги целиком (картинки с такими тегами; названиями и запросами они не ловятся)
    ['aged_down', { ...ONLY_TAG, tag: 'exact' }],
    ['age_regression', { ...ONLY_TAG, tag: 'exact' }],
    ['age_comparison', { ...ONLY_TAG, tag: 'exact' }],
    ['younger', { ...ONLY_TAG, tag: 'exact' }],
    ['pacifier', { ...ONLY_TAG, tag: 'exact' }],
    ['diaper', { ...ONLY_TAG, tag: 'exact' }],
    ['onesie', { ...ONLY_TAG, tag: 'exact' }],
    ['bib', { ...ONLY_TAG, tag: 'exact' }],
    ['randoseru', { ...ONLY_TAG, tag: 'exact' }],
    // Только запросы: «minor» в названиях и тегах — обычное слово, немецкие основы — запрос на немецком
    ['minor', ONLY_QUERY],
    ['minors', ONLY_QUERY],
    ['kind', ONLY_QUERY],
    ['kinder', ONLY_QUERY],
    ['kleinkind', { ...ONLY_QUERY, query: 'start' }],
    ['minderjährig', { ...ONLY_QUERY, query: 'start' }],
    // Русские основы — только запросы, подстрокой
    ['лоли'], ['шота'], ['ребён'], ['ребен'], ['малолет'], ['несовершеннолет'], ['младен'], ['малыш'],
    ['дети', { query: 'word' }], ['детей', { query: 'word' }], ['детям', { query: 'word' }], ['детьми', { query: 'word' }],
    ['детск', { query: 'start' }], ['детсад', { query: 'start' }],
    // Японские слова — только названия и тексты, подстрокой
    ['ロリ'], ['ショタ'], ['幼女'], ['幼児'], ['園児'], ['小学生'], ['中学生'], ['ランドセル'], ['ペド'], ['ちびっこ'], ['子供'], ['こども'],
    ['赤ちゃん'], ['少女'], ['少年'], ['ツルペタ'], ['つるぺた'], ['おむつ'], ['スク水'], ['ブルマ'],
];

// Из таблицы в выражения. Что у слова без отметки — по письму: кириллица и CJK — одно место, латиница — все
const scriptOf = (w) => (CJK.test(w) ? 'cjk' : /\p{Script=Cyrillic}/u.test(w) ? 'cyr' : 'latin');
const BY_SCRIPT = {
    latin: { tag: 'word', title: 'word', query: 'word' },
    cyr: { tag: 0, title: 0, query: 'part' },
    cjk: { tag: 0, title: 'part', query: 0 },
};
// Слова таблицы для места: 'tag' (WORDS), 'gal' (GALLERY_TAG), 'title', 'query' → [[слово, способ]]
const placed = (where) => WORD_TABLE.map(([w, o = {}]) => {
    const d = BY_SCRIPT[scriptOf(w)];
    const tag = o.tag ?? d.tag;
    return [w, where === 'gal' ? (o.gal ?? tag) : where === 'tag' ? tag : (o[where] ?? d[where])];
}).filter(([, how]) => how);
const alt = (list) => list.map(([w]) => esc(w)).join('|');
const of = (list, how) => list.filter(([, h]) => h === how);
const tagRe = (where) => {
    const list = placed(where);
    const parts = [];
    const add = (how, wrap) => { const l = of(list, how); if (l.length) parts.push(wrap(alt(l))); };
    add('word', (a) => `(^|[_-])(${a})([_-]|$)`);
    add('part', (a) => a);
    add('start', (a) => `(^|_)(${a})`);
    add('lead', (a) => `^(${a})($|_)`);
    add('exact', (a) => `^(${a})$`);
    return new RegExp(parts.join('|'));
};
const queryRe = () => {
    const list = placed('query');
    const word = (l, tail) => l.map(([w, how]) => esc(w) + (how === 'start' ? tail : '')).join('|');
    const whole = list.filter(([, how]) => how !== 'part');
    const latin = whole.filter(([w]) => scriptOf(w) === 'latin');
    const other = whole.filter(([w]) => scriptOf(w) !== 'latin');
    const part = of(list, 'part');
    const parts = [];
    if (latin.length) parts.push(`\\b(${word(latin, '\\w*')})\\b`);
    if (part.length) parts.push(alt(part));
    // Кириллица: \b у неё не работает (слово для него — только латиница), границу ищем по буквам
    if (other.length) parts.push(`(^|[^\\p{L}])(${word(other, '\\p{L}*')})($|[^\\p{L}])`);
    return new RegExp(parts.join('|'), 'iu');
};

// Строгое правило по словам — для мест, что показывают картинки игр (лента, поиск по картинкам, «Кто есть кто»).
// Слова — те же, что у галерейных тегов, плюс shotacon; пробелы и дефисы — как подчёркивания («low lolicon»)
const WORDS = tagRe('tag');
// Теги разметчика картинок (galleryTags.js: окно картинки, строка тегов, поиск по картинкам, «Что на картинках»). Теги про детей не показываем и по ним не ищем — никогда, в любой игре. По словам, а не по куску: одежда «lolita_fashion»
// и бельё «babydoll» — не про детей
const GALLERY_TAG = tagRe('gal');
// Названия и тексты (названия игр, сцен и людей) проверяются по словам названия, а не по тегам: WORDS тут не годится,
// в названиях игр «Younger», «Baby» — обычные слова. Японские слова ловятся подстрокой, латинские — только целым словом
const JA = new RegExp(alt(placed('title').filter(([, how]) => how === 'part')));
const TITLE_WORD = new RegExp(`^(?:${placed('title').filter(([, how]) => how !== 'part').map(([w, how]) => esc(w) + (how === 'start' ? '\\w*' : '')).join('|')})$`);
// Запрос про детей не ищем вовсе — ни по тегам, ни по CLIP (поиск по картинкам, server.js; galleryTags.blockedQuery): слова на трёх языках
const GALLERY_QUERY = queryRe();

const nameOf = (tag) => String(tag || '').toLowerCase().trim().replace(/^[a-z]+:/, '');
// Только встроенное — для всего, что запоминается навсегда
// Отпечаток считается по уже приведённому имени: второй nameOf срезал бы ещё одно «ns:» и пробел после него (как в HEAD — один раз)
const hashed = (name) => BLOCKED.has(crypto.createHash('sha256').update(name).digest('hex'));
const builtinTag = (tag) => {
    const name = nameOf(tag);
    return !!name && hashed(name);
};
const blockedTag = (tag) => {
    const name = nameOf(tag);
    return !!name && (hashed(name) || ownerTag(name));
};

// blockedTag остаётся как есть для уже работающих мест, правило по словам его не заменяет, а добавляется к нему
const wordName = (tag) => nameOf(tag).replace(/[\s-]+/g, '_');
const builtinWordRaw = (tag) => {
    const name = wordName(tag);
    return !!name && (WORDS.test(name) || builtinTag(name));
};
// Встроенный список не меняется, поэтому ответ по строке верен всегда и память не сбрасывается (в отличие от blockedWord ниже)
const builtinMemo = new Map();
const builtinWord = (tag) => {
    if (typeof tag !== 'string') return builtinWordRaw(tag);
    let v = builtinMemo.get(tag);
    if (v === undefined) {
        v = builtinWordRaw(tag);
        if (builtinMemo.size >= 100000) builtinMemo.clear();
        builtinMemo.set(tag, v);
    }
    return v;
};
const blockedWordRaw = (tag) => builtinWord(tag) || blockedTag(wordName(tag));   // blockedTag пустое имя отсекает сам
// Ответ по строке тега помним: лента на каждый запрос проверяет теги всех картинок игр (десятки тысяч вызовов на ~10 тыс. разных имён),
// а каждая проверка — sha256. Ответ зависит только от строки и списка владельца, поэтому память сбрасывает ownerBuild при смене списка.
// Предел — чтобы случайные теги не растили её без конца: полна — начинаем заново
const WORD_MEMO_MAX = 100000;
const wordMemo = new Map();
const blockedWord = (tag) => {
    if (typeof tag !== 'string') return blockedWordRaw(tag);
    let v = wordMemo.get(tag);
    if (v === undefined) {
        v = blockedWordRaw(tag);
        if (wordMemo.size >= WORD_MEMO_MAX) wordMemo.clear();
        wordMemo.set(tag, v);
    }
    return v;
};
// Теги галереи или кадра разрешают показ в новых местах, только если они есть и ни один не запретный:
// галерея без тегов туда не попадает (про неё нечего сказать, а ошибиться нельзя)
const clearBy = (bad) => (tags) => Array.isArray(tags) && tags.length > 0 && !tags.some((t) => bad(typeof t === 'string' ? t : t?.tag));
const tagsClear = clearBy(blockedWord);
const builtinTagsClear = clearBy(builtinWord);

const builtinText = (s) => JA.test(s) || s.split(/[^\p{L}\p{N}]+/u).some((w) => TITLE_WORD.test(w));
const builtinTitle = (...texts) => texts.some((x) => builtinText(String(x || '').toLowerCase()));
const blockedTitle = (...texts) => texts.some((x) => {
    const s = String(x || '').toLowerCase();
    return builtinText(s) || ownerText(s);
});

// ---- Для «Настроек» (только владельцу): что встроено и где действует. Список собран из той же таблицы и тем же placed(), что и сами
// проверки, поэтому разойтись с ними не может; тест (server.test.js) сверяет каждое слово с настоящей проверкой места.
// Слова — открытые (их и так видно в коде); скрытые отпечатки наружу не идут — только их число
// Где слово действует: tag — теги (WORDS и теги разметчика картинок), title — названия и тексты, query — поиск по картинкам
const builtinList = () => {
    const at = Object.fromEntries(['tag', 'gal', 'title', 'query'].map((k) => [k, new Set(placed(k).map(([w]) => w))]));
    const groups = new Map();
    for (const [w] of WORD_TABLE) {
        const where = [at.tag.has(w) || at.gal.has(w) ? 'tag' : '', at.title.has(w) ? 'title' : '', at.query.has(w) ? 'query' : ''].filter(Boolean);
        const script = scriptOf(w);
        // Латиница делится по месту: только запросы (EN/DE), только тег целиком, остальное — «обычные» слова
        const id = script === 'cjk' ? 'ja' : script === 'cyr' ? 'ru' : where.join() === 'query' ? 'search' : where.join() === 'tag' ? 'tag' : 'latin';
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push({ w, where });
    }
    const order = ['latin', 'tag', 'search', 'ru', 'ja'];
    // genres — пустой список: «Настройки» ждут это поле (жанров магазинов в этой версии нет)
    return { groups: order.filter((id) => groups.has(id)).map((id) => ({ id, words: groups.get(id) })), genres: [], hidden: BLOCKED.size };
};
// Своя запись, которую встроенная защита уже ловит (теги, слова или названия): в списке она лишняя, но не ошибка
const builtinCaught = (entry) => !!String(entry || '').trim() && (builtinWord(entry) || builtinTitle(entry) || builtinTag(entry));

// ---- Свой список владельца. Одна запись в строке (запятая тоже разделяет). Запись — как тег: строчные, «_», «-» и пробел
// одно и то же, пространство имён («female:») отбрасывается. К тегам — целиком или по границе «_» («ntr» ловит «male_ntr», но не
// «entry»); к названиям и текстам — целым словом (латиница), японские и прочие CJK — подстрокой, как встроенное JA
const OWNER_MAX = 500;      // записей
const OWNER_LEN = 80;       // знаков в записи
// Пространство имён срезаем только известное галерейное: «re:zero» или «fate: grand» — это название, а не «zero» и «grand»; двоеточие в них
// становится границей слов
const NAMESPACES = /^(?:female|male|mixed|other|artist|group|parody|character|language|tag):/;
const ownerName = (x) => String(x || '').toLowerCase().trim().replace(NAMESPACES, '').replace(/[\s_:-]+/g, '_').replace(/^_+|_+$/g, '');
// Годится запись, где есть слово хотя бы из двух букв или цифр («!!», «a b», «a» закрыли бы пол-библиотеки); иероглиф — слово сам
const ownerOk = (x) => x.length <= OWNER_LEN && (CJK.test(x)
    ? ownerName(x).replace(/_/g, '').length >= 1
    : ownerName(x).split('_').some((s) => (s.match(/[\p{L}\p{N}]/gu) || []).length >= 2));
// Текст → строки как введены (без пустых и повторов, повтор — по нормализованному виду). Вторая — для проверки формы в настройках
const ownerLines = (text) => {
    const seen = new Set();
    return String(text || '').split(/[\r\n,]+/).map((x) => x.trim()).filter((x) => {
        const n = ownerName(x);
        if (!n || seen.has(n)) return false;
        seen.add(n);
        return true;
    });
};
const ownerValid = (text) => {
    const list = ownerLines(text);
    return list.length <= OWNER_MAX && list.every(ownerOk);
};

const NONE = { key: '', tag: null, text: null };
function compileOwner(raw) {
    // Из .env форму никто не проверял: слишком короткая запись («a») закрыла бы пол-библиотеки, лишнее сверх лимита отбрасываем
    const names = ownerLines(raw).filter(ownerOk).slice(0, OWNER_MAX).map(ownerName);
    if (!names.length) return NONE;
    const latin = names.filter((n) => !CJK.test(n));
    const cjk = names.filter((n) => CJK.test(n));
    const cjkRe = cjk.length ? new RegExp(cjk.map(esc).join('|'), 'u') : null;
    // В тексте «_» и пробел — одно и то же: «ロリ 少女» (в имени «ロリ_少女») находится и в названии с пробелом
    const cjkText = cjk.length ? new RegExp(cjk.map((n) => n.split('_').map(esc).join('[\\s_]*')).join('|'), 'u') : null;
    const tagRe = latin.length ? new RegExp(`(?:^|_)(?:${latin.map(esc).join('|')})(?:_|$)`, 'u') : null;
    const textRe = latin.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${latin.map((n) => n.split('_').map(esc).join('[^\\p{L}\\p{N}]+')).join('|')})(?![\\p{L}\\p{N}])`, 'u') : null;
    return {
        key: crypto.createHash('sha1').update([...names].sort().join('\n')).digest('hex').slice(0, 12),
        tag: (n) => !!(tagRe?.test(n) || cjkRe?.test(n)),
        text: (s) => !!(textRe?.test(s) || cjkText?.test(s)),
    };
}

// Синхронные проверки горячие (сотни тысяч вызовов за расчёт ленты): список собран заранее, а в проверке — одно чтение переменной.
// Пересобирается, когда сменилась строка секрета: setSavedSecret (utils/secrets.js) говорит об этом сразу — при загрузке секретов на
// старте и при сохранении в «Настройках»; .env читается при загрузке модуля. БД на каждый вызов не читаем
let seen = null;
let owner = NONE;
let gen = 0;
let told = 0;       // поколение, о котором подписчикам уже сказано
const listeners = [];
// Сборка заменяет список, только если удалась: упала — остаётся прежний
function ownerBuild() {
    const raw = secret('blocked');
    if (raw === seen) return;
    const next = compileOwner(raw);
    seen = raw;
    // Строка другая, а состав тот же (регистр, порядок, повторы) — список прежний: кеши не сбрасываем
    if (next.key === owner.key) return;
    owner = next;
    gen++;
    wordMemo.clear();   // ответы посчитаны по прежнему списку
}
// Пересобрать и отпустить кеши, посчитанные по прежнему списку (лента, «Кто есть кто», строгие кадры…)
function ownerRefresh() {
    ownerBuild();
    if (gen !== told) for (const fn of listeners) { try { fn(); } catch (e) { console.error('[Запреты]', e.message); } }
    told = gen;
    return owner;
}
ownerBuild();
told = gen;
onSavedSecret((name) => {
    if (name !== 'blocked') return;
    try { ownerRefresh(); } catch (e) { console.error('[Запреты]', e.message); }
});
const ownerTag = (name) => !!owner.tag && owner.tag(String(name).toLowerCase().replace(/[\s_-]+/g, '_'));
const ownerText = (s) => !!owner.text && owner.text(s);
// Отпечаток списка владельца для ключей кешей: пусто — списка нет
const ownerKey = () => owner.key;
// Поколение списка: расчёт, начатый до смены, не должен класть в кеш итог по старому списку (запомни в начале, сверь в конце)
const ownerGen = () => gen;
const onOwnerChange = (fn) => { listeners.push(fn); };

module.exports = { BLOCKED, FEED_BLOCKED, WORDS, TITLE_WORD, WORD_TABLE, GALLERY_TAG, GALLERY_QUERY, blockedTag, blockedWord, tagsClear, JA, blockedTitle, builtinTag, builtinWord, builtinTagsClear, builtinTitle, ownerLines, ownerValid, ownerTag, ownerText, ownerKey, ownerGen, ownerRefresh, onOwnerChange, OWNER_MAX, OWNER_LEN, builtinList, builtinCaught };
