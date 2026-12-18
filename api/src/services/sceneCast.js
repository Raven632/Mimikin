// Кто в сцене: ряд имён над «Сценами» и «Диалогами» галереи и, для каждой плитки, кто в ней есть. Только чистые
// функции: файлы сценариев читает gallery.js (cast), таблица лежит рядом со сценариями (cast.json). Пол героев игра не
// хранит, поэтому ряд нейтральный: все, кто говорит в сценах, кроме главного героя. Пороги подобраны замерами по
// библиотеке prod (95 игр со сценами): так скрываются и мужской герой, и героиня-главная, а героини игр с одним героем остаются
// 1 — первая таблица; 2 — без концовок и заголовков игры (NOT_NAME); 3 — мысли и голос человека считаются за него, голоса без тела
// и служебные «Gallery» не в счёт, спрятанные главные — в lead (их сцены нужны «Кто есть кто»); 4 — немые сцены: quiet (say, said,
// like, files, line) для запасного состава «Кто есть кто»; служебные слова окна («系统», «Unlock Condition») — не имена ряда
const CAST_VERSION = 4;

// Персонаж есть в сцене, если сказал не меньше MIN_SAYS реплик и не меньше MIN_SHARE реплик с именем; больше PER_ROW на сцену
// не берём: остальные — эпизод
const MIN_SAYS = 3;
const MIN_SHARE = 0.15;
const PER_ROW = 3;
// Главный герой: есть почти во всех сценах вкладки — или он первый в отряде в начале игры и есть хотя бы в половине.
// Отдельный порог для лидера осторожный: героиня, которая не лидер, бывает и в 70 % сцен (её не прячем)
const EVERYWHERE = 0.9;
const LEADER = 0.5;
// В ряду — только имена хотя бы из двух сцен: фильтр по одной плитке ничего не даёт
const MIN_ROWS = 2;

// Имя говорящего для ряда: теги плагинов, хвост «(lv.?)» и «（…）», вопросы «雪梅？？？», обёртки {} 【】 [] — прочь; буква или номер
// в конце («Man A», «Студент 2», «①», «村人A») — та же роль; широкая буква, приклеенная к латинице («Heroｔ»), — пометка игры, не
// часть имени. Без букв («0», одни «?…・.!») или с кодом, который не разобрался («\V[201»), — не имя ('')
// Не имя, а заголовок игры: концовка («BAD END 4», «Lantern End», «TRUE END»), достижение, подсказка, обучение, сложность.
// Окно имени им тоже подписывают, а строку «BAD END 4» над репликой в кавычках легко принять за имя (galleryScenes.speech)
const NOT_NAME = /(?:(?:^|\s)(?:END|ENDING)|エンド)(?:\s*[#№]?\s*\d{1,3}|\s+\p{Lu})?$|^(?:TIPS?|Tutorial|Hint|Difficulty|Achievement|About\s.+|Достижение|Подсказка|Обучение|Сложность|ヒント|チュートリアル|実績|難易度)(?:\s*\d{1,3})?$/iu;
const notName = (s) => NOT_NAME.test(String(s ?? '').replace(/^[【[{(（]+|[】\]})）]+$/g, '').trim());

function norm(name) {
    let s = String(name ?? '').replace(/<[^>]*>/g, '').trim();
    if (s.includes('\\')) return '';
    s = s.replace(/\s*[(（].*$/, '').replace(/[?？]+$/, '').trim();
    s = s.replace(/^[{【[]+|[}】\]]+$/g, '').trim();
    s = s.replace(/\s+(?:\p{Lu}|\d{1,3})$|\s*[①-⑳]$|(?<=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])[A-ZＡ-Ｚ0-9０-９]$|(?<=[A-Za-z])[Ａ-Ｚａ-ｚ]$/u, '').trim();
    if (!/\p{L}/u.test(s) || notName(s)) return '';
    return s;
}

// Мысли, голос и формы одного человека («Мысли Кейн», «Kain's thoughts», «Xの心の声», «Голос X», «凯乌斯初期», «Young Mary»): имя без пометки
// и как пометка называет. Правила общие, на четырёх языках; без списка имён игры. Человек ли это, решает поиск базы (baseOf):
// «Голос Ивены» — Ивена, а «Machine Voice» базы не находит. Форма — только слова из списков: «Mary's Mother» и «Xの母» — другой человек
// how: 'thought' — мысли и внутренний голос, 'voice' — голос человека, 'form' — другой облик (склеивать только при общем лице)
const FORM_RULES = [
    ['thought', [/^(?:Мысли|Внутренний голос)\s+(.+)$/iu, /^(.+?)['’]s\s+(?:thoughts?|inner voice)$/iu, /^(?:Thoughts of|Inner)\s+(.+)$/iu,
        /^(.+?)s\s+Gedanken$/u, /^Gedanken von\s+(.+)$/iu, /^(.+?)の?(?:心の声|心声|内心|モノローグ|独白)$/u]],
    ['voice', [/^Голос\s+(.+)$/iu, /^(.+?)['’]s\s+voice$/iu, /^Stimme von\s+(.+)$/iu, /^(.+?)の声$/u, /^(.+?)的声音$/u]],
    ['form', [/^(?:Young|Little|Child|Kid|Past|Corrupted|Fallen|Transformed|Masked)\s+(.+)$/iu, /^(?:Юная|Юный|Маленькая|Прошлая|Падшая)\s+(.+)$/iu,
        /^(?:Junge|Kleine)\s+(.+)$/iu, /^(.+?)(?:初期|幼少期|少女時代|少年時代|子供時代|過去|変身後|変身|覚醒|堕落後|闇堕ち)$/u]],
];
function formBase(name) {
    const t = String(name ?? '').trim();
    for (const [how, list] of FORM_RULES) {
        for (const re of list) {
            const m = re.exec(t);
            if (m && m[1].trim() && /\p{L}/u.test(m[1])) return { base: m[1].trim(), how };
        }
    }
    return { base: t, how: '' };
}

// Один поиск базы для всех мест (tabCast и проход people.walk): иначе чип «Мысли Ивены» склеится с «Ивеной», а во вкладке «Мысли Ивены»
// останется вторым человеком. Сначала точно (по norm, без регистра), потом для кириллицы по основе — имя без последней буквы, от трёх
// букв, совпадение единственное («Мысли Ивены» → «Ивена»). → найденное из names имя или ''
function baseOf(base, names) {
    const key = (x) => (norm(x) || String(x ?? '')).toLowerCase();
    const want = key(base);
    if (!want) return '';
    const list = [...names].filter((x) => typeof x === 'string' && x);
    const exact = list.find((x) => key(x) === want);
    if (exact) return exact;
    if (!/\p{sc=Cyrillic}/u.test(want)) return '';
    const stem = (x) => [...key(x)].slice(0, -1).join('');
    const st = stem(want);
    if ([...st].length < 3) return '';
    const hits = list.filter((x) => /\p{sc=Cyrillic}/u.test(x) && stem(x) === st);
    return hits.length === 1 ? hits[0] : '';
}

// Не человек, а голос без тела и служебное имя: считается только для ряда «Кто в сцене» и запаса говорящих. В NOT_NAME и NOT_PERSON
// этих слов нет нарочно: NOT_NAME читает плеер сцен (иначе «【Machine Voice】Добро пожаловать» потеряло бы говорящего), а NOT_PERSON ищет
// кусок строки («голос» выбил бы «Голосова»). Имя сравниваем целиком или отдельным словом. Мысли и голос человека («Xの心の声») — не
// сюда: сначала formBase
const BODYLESS = ['voice', 'voices', 'announcement', 'broadcast', 'intercom', 'radio', 'tv', 'голос', 'голоса', 'объявление', 'радио', 'stimme', 'durchsage',
    '声', '音声', 'アナウンス', '放送', 'ラジオ', 'テレビ', 'gallery', 'ギャラリー', '回想', '回想部屋', 'recollection', 'memory room', 'галерея', 'galerie'];
const BODYLESS_WORD = /(?<!\p{L})(?:voice|голос|stimme)(?!\p{L})/iu;
const ABOUT = /^(?:О|Об|Про|Über)\s+\S/iu;
// Служебное слово окна имени («系统», «Unlock Condition») — то же правило, что у прохода людей (speaker.serviceName): там это уже не
// человек, а в ряду осталось бы именем без человека. speaker.js сам берёт этот файл при загрузке — поэтому берём его при первом вызове
let speakerLib = null;
const serviceName = (t) => (speakerLib = speakerLib || require('../utils/speaker.js')).serviceName(t);
function noBody(name) {
    const t = norm(name) || String(name ?? '').trim();
    if (!t) return false;
    const low = t.toLowerCase();
    if (BODYLESS.includes(low)) return true;
    if (/^(?:.{1,4}の)?(?:声|音声)$/u.test(t)) return true;
    if (t.split(/\s+/).length <= 3 && BODYLESS_WORD.test(t)) return true;
    return ABOUT.test(t) || serviceName(t);
}

// Реплика на двоих («Nami & Honey», «A、B», «A и B», «A and B») — каждому из них
const split = (who) => [...new Set(String(who ?? '').split(/\s*[&＆、]\s*|\s+(?:and|и)\s+/i).map(norm).filter(Boolean))];

// Одна сцена: says — говорящий каждой реплики с текстом (пусто — без имени). present — кто в сцене (по порогам), top — двое,
// кто говорит больше всех (подпись плитки, как sum.w у оглавления, но по тем же именам, что в ряду)
// resolve — переходник имени (tabCast): мысли и голос — за человека, не-люди — прочь ('')
function sceneCast(says, resolve = null) {
    const n = new Map();
    let named = 0;
    for (const who of says) {
        const names = resolve ? [...new Set(split(who).map(resolve).filter(Boolean))] : split(who);
        if (!names.length) continue;
        named++;
        for (const x of names) n.set(x, (n.get(x) || 0) + 1);
    }
    // Порядок при равенстве — кто заговорил раньше (Map хранит порядок появления)
    const byCount = [...n].sort((a, b) => b[1] - a[1]);
    const present = byCount.filter(([, c]) => c >= MIN_SAYS && c >= named * MIN_SHARE).slice(0, PER_ROW).map(([x]) => x);
    // counts — все говорящие с числом реплик: немой сцене (tabCast, quiet) нужен и тот, кто сказал одну-две
    return { present, top: byCount.slice(0, 2).map(([x]) => x), counts: byCount };
}

// Немая сцена похожа на сцену с людьми по кадрам («簡易…» — немая копия сцены с репликами, те же слои). files строки — слои склеек
// и файлы кадров (даёт gallery.cast). Слой из многих сцен — фон, свет, окно: на похожесть не влияет. Похожая — общих слоёв не меньше
// трети их общего числа: «сборник» на 70 кадров не похож ни на одну. who[i] — кто в строке i по таблице ([] — немая).
// → для немой строки i — имена, что есть больше чем в половине похожих сцен с людьми (замер: убрать сцену с людьми и угадать по похожим —
// 86 % верно на 5 004 сценах)
const LIKE_ROWS = 6;
const LIKE_PART = 3;
function likeOf(who, i, use, own) {
    const mine = own[i];
    if (!mine.size) return [];
    const shared = new Map();
    for (const f of mine) for (const j of use.get(f)) if (j !== i && who[j].length) shared.set(j, (shared.get(j) || 0) + 1);
    // Доля — целыми числами (k / всех ≥ 1/3): в плавающей точке ровно треть могла бы не пройти
    const best = [...shared].filter(([j, k]) => k * LIKE_PART >= mine.size + own[j].size - k).map(([j]) => j);
    const count = new Map();
    for (const j of best) for (const x of who[j]) count.set(x, (count.get(x) || 0) + 1);
    return [...count].filter(([, c]) => c * 2 > best.length).sort((a, b) => b[1] - a[1]).map(([x]) => x);
}

// Одна вкладка: rows — [{ key, says, files?, names?, line? }] в порядке игры; leader — имя первого в отряде (System.partyMembers[0]) или ''.
// → { names: [[имя, сцен]…], rows: { ключ: [номера имён] }, w: { ключ: [двое главных] }, lead: [[имя, сцен]…], leadRows: { ключ: [номера в lead] },
//     quiet: { ключ: { say: [[имя, реплик]…], said: [имена], like: [имена], files?: [имена файлов кадров], line?: 1 } } }
// lead — те, кого спрятал hidden() (главные): в ряду их нет, но «Кто есть кто» считает сцены героини по полному составу.
// quiet — немые сцены: строка, где по таблице никого (ни в rows, ни в leadRows). Ряд и плитка их не видят (там честно «кто говорит»),
// а people.scenesOf берёт отсюда запасной состав: сцены-анимации, рассказ без подписей и 1–2 реплики иначе были бы ничьими.
// say — все говорящие сцены по убыванию реплик (подписан один человек — это он, даже с одной репликой); said — кто есть по порогам,
// но выпал из ряда: его имя только в этой сцене (MIN_ROWS — фильтр ряда, а не состава); like — люди похожих по кадрам сцен (likeOf).
// files — имена файлов кадров немой сцены (gallery.cast: без папки и расширения), line — название плитки на деле её первая реплика:
// по ним scenesOf ищет имя человека (шаг 2), а сценариев он не читает
function tabCast(rows, leader = '') {
    // Простые имена вкладки: к ним ищется база у мыслей и голоса
    const plain = new Set();
    for (const r of rows) for (const who of r.says) for (const x of split(who)) if (!formBase(x).how && !noBody(x)) plain.add(x);
    const resolve = (x) => {
        const f = formBase(x);
        if (!f.how) return noBody(x) ? '' : x;
        if (f.how === 'form') return x;
        const base = baseOf(f.base, plain);
        return base || (f.how === 'thought' ? x : '');
    };
    const cast = rows.map((r) => ({ key: r.key, ...sceneCast(r.says, resolve) }));
    const lead = norm(leader);
    const seen = cast.filter((r) => r.present.length);
    const count = new Map();
    for (const r of seen) for (const x of r.present) count.set(x, (count.get(x) || 0) + 1);
    const hidden = (x, c) => c >= seen.length * EVERYWHERE || (x === lead && c >= seen.length * LEADER);
    const names = [...count].filter(([x, c]) => c >= MIN_ROWS && !hidden(x, c)).sort((a, b) => b[1] - a[1]);
    const at = new Map(names.map(([x], i) => [x, i]));
    const heads = [...count].filter(([x, c]) => c >= MIN_ROWS && hidden(x, c)).sort((a, b) => b[1] - a[1]);
    const lat = new Map(heads.map(([x], i) => [x, i]));
    const out = { names, rows: {}, w: {}, lead: heads, leadRows: {}, quiet: {} };
    for (const r of cast) {
        const ids = r.present.filter((x) => at.has(x)).map((x) => at.get(x));
        if (ids.length) out.rows[r.key] = ids;
        const lids = r.present.filter((x) => lat.has(x)).map((x) => lat.get(x));
        if (lids.length) out.leadRows[r.key] = lids;
        if (r.top.length) out.w[r.key] = r.top;
    }
    // Слой → строки, где он есть; у строки — только слои не больше чем из LIKE_ROWS сцен
    const who = cast.map((r) => r.present.filter((x) => at.has(x) || lat.has(x)));
    const files = rows.map((r) => new Set((Array.isArray(r.files) ? r.files : []).filter((f) => typeof f === 'string' && f)));
    const use = new Map();
    files.forEach((set, i) => { for (const f of set) (use.get(f) || use.set(f, []).get(f)).push(i); });
    const own = files.map((set) => new Set([...set].filter((f) => use.get(f).length <= LIKE_ROWS)));
    cast.forEach((r, i) => {
        if (who[i].length) return;
        const names = (Array.isArray(rows[i].names) ? rows[i].names : []).filter((x) => typeof x === 'string' && x);
        out.quiet[r.key] = { say: r.counts, said: r.present, like: likeOf(who, i, use, own), ...(names.length ? { files: names } : {}), ...(rows[i].line ? { line: 1 } : {}) };
    });
    return out;
}

// Вся таблица: tabs — { scenes: [{ key, says }], dialogue: [...] }
const build = (tabs, leader = '') => ({ v: CAST_VERSION, scenes: tabCast(tabs.scenes || [], leader), dialogue: tabCast(tabs.dialogue || [], leader) });

module.exports = { CAST_VERSION, notName, norm, split, formBase, baseOf, noBody, sceneCast, tabCast, build };
