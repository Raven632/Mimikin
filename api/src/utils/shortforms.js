// Короткие формы названий для узких мест меню (services/translate.js, shortPass → mimikin-tl.json → rpg-fixes, setupTranslationWrap).
// Место под название автор оставил под японское, и перевод бывает в 2–4 раза шире: «Мистические инструменты» в 84 px Winter-Gate
// холст сжимал до 38 %, «Использовать снаряжение» у WILLOW GLEN обрезал край окна. Шрифт меньше спасает до
// 1,8 раза — дальше читается только название короче. Здесь — какие строки стоит укоротить, сколько знаков им можно и годен ли ответ
const { textWidth } = require('./tlcheck.js');

// Перевод шире оригинала больше чем во столько раз — названию нужна короткая форма. 1,3 — с запасом: до 1,15 холст сжимает почти
// незаметно, до 1,8 спасает шрифт меньше (rpg-fixes), но у окна бывает свой шрифт крупнее
const GROW = 1.3;
// Длиннее — не название, а фраза или описание
const LONG = 40;
// Перевод короче — его спасает шрифт меньше (rpg-fixes, slotPick): короче семи букв название уже не сделать, только обрубить
const SHORTEST = 8;
const WIDE = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\u3000-\u303f\uff00-\uffef]/u;
// Ширина в «клетках» шрифта: японская буква — клетка, остальные — по ширинам нашего шрифта перевода (tlcheck, fontwidths.json)
const emOf = (s) => textWidth(String(s), 1);

// Строка игры похожа на название: одна строка без кодов, меток и подстановок (%1), без знака конца фразы
const labelLike = (s, long = LONG) => typeof s === 'string' && s.trim().length >= 2 && s.length <= long && !/[\n\\<>%]/.test(s) && !/[。！？!?]$/.test(s.trim());

// Сколько знаков можно короткой форме названия src с переводом full: столько букв перевода, сколько их влезает в ширину оригинала
// (+15 %: столько холст сжимает незаметно), не меньше 4. 0 — укорачивать не нужно или нельзя
function shortMax(src, full) {
    if (!labelLike(src) || !labelLike(full, LONG * 2) || WIDE.test(full) || [...full].length < SHORTEST) return 0;
    const em = emOf(full);
    if (!(em > GROW * emOf(src))) return 0;
    const max = Math.max(4, Math.floor((1.15 * emOf(src) * [...full].length) / em));
    return max < [...full].length ? max : 0;
}

// Слова короткой формы — из слов полной: каждое — начало слова полной (обрубок — от трёх букв с точкой, от четырёх без неё), по
// порядку, и первое слово полной на месте. Живая проверка 11.11 (DeepSeek): «Метательные навыки» → «Метан.»
// (другие буквы — «метан»), «Повелитель демонов» → «Демон» (главное слово выпало), «X: Выйти» → «X: Нет». Слово другое — смысл
// другой, а это хуже сжатого названия: сжатое хотя бы верное. Поэтому синоним и другую форму слова («Важное» из «Важные») тоже не
// берём — отличить их от подмены по буквам нельзя. Первое слово — главное в названиях ru/en/de нашего вида («Повелитель демонов»,
// «Throwing Skills»: без «Throwing» — уже все навыки); у «Затупленный тесак» оно определение, и «Тесак» отсеется зря — так меньше вреда.
// Знак, которого в полной нет («Щит+»), — тоже другой предмет. Исключение — команда меню первым словом (COMMAND).
// → '' (годится) или почему нет — для журнала проверки
const WORD = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu;
// Команда меню первым словом: «Использовать снаряжение», «Просмотр статуса», «View Status». Пункт меню сам и есть эта команда —
// без неё короткая форма держит главное, предмет команды: «Снаряж.», «Статус» (WILLOW GLEN, 12.11: правило первого слова их отсеяло, и
// названия обрезал край окна). Только «смотреть, показать, пользоваться, управлять»: без «Сменить» в «Сменить класс» смысл уже
// другой, а у «Повелитель демонов», «Метательные навыки» первое слово — не команда, а главное слово, и оно остаётся обязательным
const COMMAND = new Set([
    'использовать', 'использование', 'применить', 'применение', 'просмотр', 'просмотреть', 'посмотреть', 'смотреть', 'показать',
    'открыть', 'управление', 'управлять',
    'use', 'view', 'show', 'open', 'check', 'manage', 'browse', 'display',
    'benutzen', 'verwenden', 'anzeigen', 'zeigen', 'öffnen', 'ansehen', 'verwalten',
]);
// «ё» = «е», ’ = ': модель пишет «Ежик» и «Rina's» там, где у перевода «Ёжик» и «Rina’s», — слово то же
const fold = (s) => s.toLowerCase().replace(/ё/g, 'е').replace(/’/g, "'");
const wordsOf = (s) => [...s.matchAll(WORD)].map((m) => ({ text: m[0], w: fold(m[0]), dot: s[m.index + m[0].length] === '.' }));
// Слово целиком — с точкой, только если она и в полном («Маг. сила» → «Маг.сила»); обрубок — от трёх букв с точкой («Маг.», «Thr.»;
// «Sm.», «вр.» не прочесть) и от четырёх без неё: «Пре», «Вый», «Под» из «Предметы», «Выйти», «Подтвердить» (WILLOW GLEN, повторный запрос
// 12.11) читаются опечаткой, а не сокращением
const letters = (a) => (a.w.match(/\p{L}/gu) || []).length;
const stubMin = (a) => (a.dot ? 3 : 4);
const fits = (a, b) => (a.w === b.w ? !a.dot || b.dot : b.w.startsWith(a.w) && letters(a) >= stubMin(a));
const stub = (a, rest) => letters(a) < stubMin(a) && rest.some((b) => b.w !== a.w && b.w.startsWith(a.w))
    && `обрубок «${a.text}» короче ${a.dot ? 'трёх' : 'четырёх'} букв`;
// Служебное слово в конце, когда у полного дальше есть слова: «Спрос о» из «Спросить о задании», «Нет пред. для» из «Нет предметов
// для подарка» (WILLOW GLEN, 12.11) — то, о чём фраза, пропало, а оборванный предлог выглядит ошибкой меню
const TAIL = new Set([
    'в', 'во', 'на', 'о', 'об', 'обо', 'для', 'из', 'с', 'со', 'к', 'ко', 'по', 'от', 'до', 'у', 'за', 'без', 'при', 'про', 'и', 'или', 'а', 'но', 'не',
    'of', 'to', 'for', 'in', 'on', 'at', 'with', 'from', 'by', 'and', 'or', 'the', 'a', 'an', 'no', 'not',
    'für', 'mit', 'von', 'vom', 'zu', 'zum', 'zur', 'und', 'oder', 'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'im', 'am', 'auf', 'aus', 'bei', 'nicht', 'kein', 'keine',
]);
// Скобка открыта и не закрыта, хотя в полном они парные: «(Нет пред. для» из «(Нет предметов для подарка)»
const BRACKETS = [['(', ')'], ['[', ']']];
const count = (s, c) => s.split(c).length - 1;
const unclosed = (full, short) => BRACKETS.find(([o, c]) => count(full, o) === count(full, c) && count(short, o) !== count(short, c));
// Слова sw — из слов fw: первое на месте, остальные — по порядку
function wordsWhy(fw, sw) {
    if (!fw.length || !fits(sw[0], fw[0])) return stub(sw[0], fw.slice(0, 1)) || `первое слово «${fw[0]?.text || ''}» пропало или заменено («${sw[0].text}»)`;
    let j = 1;
    for (const a of sw.slice(1)) {
        const from = j;
        while (j < fw.length && !fits(a, fw[j])) j++;
        if (j >= fw.length) return stub(a, fw.slice(from)) || `«${a.text}» — не начало слова полного по порядку`;
        j++;
    }
    return '';
}
function shortWhy(full, short) {
    const fw = wordsOf(full);
    const sw = wordsOf(short);
    if (!sw.length) return 'нет слов';
    const extra = [...short.replace(WORD, '').replace(/[\s.]/g, '')].find((c) => !full.includes(c));
    if (extra) return `знака «${extra}» нет в полном`;
    const open = unclosed(full, short);
    if (open) return `скобка «${open[0]}» без пары`;
    const last = sw[sw.length - 1];
    if (TAIL.has(last.w) && fw[fw.length - 1]?.w !== last.w) return `обрывается на «${last.text}»`;
    const why = wordsWhy(fw, sw);
    // Без команды меню — по тому же правилу с первым словом после неё: предмет команды на месте
    return why && fw.length > 1 && COMMAND.has(fw[0].w) && !wordsWhy(fw.slice(1), sw) ? '' : why;
}

// Ответ модели → короткая форма или '' (не годится): короче полного и не длиннее max (+2 — слово целиком лучше обрубка), одна
// строка того же письма без японского, кодов и многоточия, числа на месте («Зелье II», «+3» без них — уже другой предмет), слова —
// из полного (shortWhy). Им же отдача (translate.displayDict) проверяет записанные раньше: кривая форма в базе на экран не выйдет.
// Перевод на японский и китайский короткой формы не просит (shortMax, llm.shortenLLM) — для него правило слов не нужно
const QUOTES = /^["'«»„“”]+|["'«»„“”]+$/g;
function shortOk(full, answer, max) {
    if (typeof answer !== 'string' || typeof full !== 'string') return '';
    const a = answer.replace(/\s+/g, ' ').trim().replace(QUOTES, '').trim();
    const n = [...a].length;
    if (!a || a === full || n >= [...full].length || n > max + 2 || /[\n\\<>]/.test(a) || WIDE.test(a)) return '';
    if (/…|\.\.\./.test(a) && !/…|\.\.\./.test(full)) return '';
    const cyr = (s) => /[\u0400-\u04ff]/.test(s);
    if (cyr(full) !== cyr(a)) return '';
    if ((full.match(/\d+/g) || []).some((d) => !a.includes(d))) return '';
    if (!WIDE.test(full) && shortWhy(full, a)) return '';
    return a;
}

module.exports = { shortMax, shortOk, shortWhy, labelLike, emOf, GROW };
