const fsp = require('fs').promises;
const path = require('path');
const { GAMES_DIR } = require('../config/index.js');
const { readGameJson } = require('./gameData.js');
const { findDataDir } = require('./gamelang.js');
const WORDS = require('../data/statWords.json');
const { uiWords } = require('./uiWords.js');

// «Состояние героини»: числа из сейва с названиями из самой игры. System.json даёт названия переменных,
// сейв (variables._data) — их значения. Какие названия считать состоянием — в data/statWords.json (слова и служебные
// исключения); файл только приватной версии. Папку игры только читаем

const MAX_NAME = 28;      // длинное «название» — это фраза-флаг («N団長の無茶な命令に困り果てた»), а не число
// Сколько переменных помнить на человека и игру: «Её числа» («Кто есть кто») берут свои из этого же списка — при десяти «самых
// менявшихся» числа героини отрезались бы чужими
const MAX_KEPT = 30;
const names = new Map();  // папка игры → { stamp, vars: Map<номер, название> }

const words = WORDS.words.map((w) => w.toLowerCase());
const skips = WORDS.skip.map((w) => w.toLowerCase());
const isStat = (name) => {
    const n = String(name || '').trim();
    if (!n || n.length > MAX_NAME) return false;
    const low = n.toLowerCase();
    return words.some((w) => low.includes(w)) && !skips.some((w) => low.includes(w));
};

// Симпатия, дружба, любовь, доверие: обычные слова, живут здесь, а не в statWords.json — «Числа персонажа» с ними
// работают в любой игре. Взято из названий переменных настоящих игр. Иероглифы — подстрока (не «絆» одна: «絆創膏» — пластырь);
// латиница и кириллица — с начала слова (после иероглифа — тоже: «合計Affection»), чтобы «Favorite» («любимый») не подошёл к «favor…ability»; «love» — только последним словом
// («chiaki_masato_love», но не «Love Letter» и «love potion»). Служебные слова — свои (общий skip тут не годится: «end» в «Friendship»)
const LOVE_CJK = ['好感', '好意度', '親密度', '亲密度', '親愛度', '友好度', '友情', '愛情', '爱情', '恋愛', '信頼', '信任', '絆lv', '纯爱等级', '純愛等級'];
const LOVE_LATIN = /(?<![a-zа-яёäöüß])(affection|affinity|friendship|favou?rab[a-z]*lity|intimacy|trust|симпат|дружб|довер|близост|zuneigung|freundschaft|vertrauen|любов(ь|и)(?![\p{L}])|liebe(?![\p{L}]))|(?<![a-zа-яёäöüß])love[\s\p{P}\d]*$/iu;
const LOVE_SKIP = ['加算', '加減', '判定', '代入', '総合', '次の', '上昇', '最大', '表示', '指定', '档位', '計算', '会話', '物品', '贈送', '事件', '進程', '進行',
    '支線', '任務', '任务', '階段', '阶段', '一時', '位置', '敵対', '売れる', '来客', 'での', '回想', '格納', '保存', 'キャラ名'];
const loveWord = (low) => LOVE_CJK.some((w) => low.includes(w)) || LOVE_LATIN.test(low);
const isLove = (name) => {
    const n = String(name || '').trim();
    if (!n || n.length > MAX_NAME) return false;
    const low = n.toLowerCase();
    return loveWord(low) && !LOVE_SKIP.some((w) => low.includes(w)) && !/(?<![\p{L}])(max|min|temp|flag|save|limit)(?![\p{L}])/iu.test(low);
};

// Номер → название тех переменных игры, что похожи на состояние. Пересчёт — когда System.json сменился на диске. Симпатия и дружба
// (love) — только тем, кому нужны числа людей («Её числа», слепок сейва): в «Моей игре» и моментах они не показываются
async function statNames(gameId, gamesDir = GAMES_DIR, { love = false } = {}) {
    const game = path.join(gamesDir, path.basename(gameId));
    const dataDir = await findDataDir(game);
    if (!dataDir) return new Map();
    const file = path.join(dataDir, 'System.json');
    const st = await fsp.stat(file).catch(() => null);
    if (!st) return new Map();
    const stamp = `${st.mtimeMs}:${st.size}`;
    const hit = names.get(game);
    if (hit?.stamp === stamp) return love ? hit.all : hit.vars;
    const system = await readGameJson(path.dirname(dataDir), file).catch(() => null);
    const vars = new Map();
    const all = new Map();
    (Array.isArray(system?.variables) ? system.variables : []).forEach((n, i) => {
        if (i <= 0) return;
        if (isStat(n)) vars.set(i, String(n).trim());
        if (isStat(n) || isLove(n)) all.set(i, String(n).trim());
    });
    if (names.size >= 100) names.delete(names.keys().next().value);
    names.set(game, { stamp, vars, all });
    return love ? all : vars;
}

// Значения переменных из разобранного сейва: [{ id, name, value }] по тем, что в списке. MV пишет массив с пометкой «@a»
function valuesOf(save, vars) {
    let data = save?.variables?._data;
    if (data && !Array.isArray(data) && Array.isArray(data['@a'])) data = data['@a'];
    if (!Array.isArray(data)) return [];
    const out = [];
    for (const [id, name] of vars) {
        const v = data[id];
        if (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e9) out.push({ id, name, value: v });
    }
    return out;
}

// Для окна игры: по слотам человека. slots — [{ playtime, savedAt?, line?, values }]; prev — что помнили в прошлый раз
// ([{ id, first, line? }]). «Сейчас» — самый свежий слот (по времени файла; без него — самый дальний), его же место и уровень. first —
// число, с которого начали: у прежней записи оно сохраняется, но только если это то же прохождение (line), иначе берём из самого
// раннего по часам слота того же line (слот без номера — своя группа): «Моя игра» не покажет деньги первого прохождения
// рядом с местом из второго. Показывает окно только те, где число с тех пор менялось. Меняющиеся первыми, до MAX_KEPT штук
function progressStats(slots, prev = []) {
    if (!slots.length) return [];
    // Сейвы до ленты — без номера, после обновления rpg-fixes ставит им 'legacy': это одно прохождение, иначе прежние first стираются
    const lineOf = (x) => (x?.line === 'legacy' ? '' : x?.line || '');
    const last = slots.reduce((a, b) => ((b.savedAt || 0) > (a.savedAt || 0) || ((b.savedAt || 0) === (a.savedAt || 0) && b.playtime > a.playtime) ? b : a));
    const line = lineOf(last);
    const same = slots.filter((x) => lineOf(x) === line);
    const early = same.reduce((a, b) => (b.playtime <= a.playtime ? b : a));
    const before = new Map((Array.isArray(prev) ? prev : []).filter((x) => lineOf(x) === line).map((x) => [x?.id, x?.first]));
    const list = last.values.map(({ id, name, value }) => {
        const was = before.has(id) && Number.isFinite(before.get(id)) ? before.get(id) : early.values.find((x) => x.id === id)?.value;
        return { id, name, value, first: Number.isFinite(was) ? was : value, ...(line ? { line } : {}), ...(isStat(name) ? {} : { love: true }) };
    });
    list.sort((a, b) => Math.abs(b.value - b.first) - Math.abs(a.value - a.first) || a.id - b.id);
    // Симпатия (love) — отдельным счётом: общие числа не вытесняют её с «Её чисел», а она их — из «Моей игры»
    return [...list.filter((x) => !x.love).slice(0, MAX_KEPT), ...list.filter((x) => x.love).slice(0, MAX_KEPT)];
}

// Названия на языке интерфейса (utils/uiWords.js): перевод игр, наборы слов, потом свой словарь (statWords.json, names). Ответ —
// Map(название → { en?, ru?, de? }); окно показывает перевод, а название из игры — подсказкой. Сбой — без перевода
async function shownNames(gameId, names, opts = {}) {
    try {
        return await uiWords(gameId, names, { known: WORDS.names || null, ...opts });
    } catch (e) {
        return new Map();
    }
}

// progressStats с переводом названий: у каждого найденного — tr
async function withShown(gameId, list, opts) {
    const tr = await shownNames(gameId, list.map((x) => x.name), opts);
    return list.map((x) => (tr.has(x.name) ? { ...x, tr: tr.get(x.name) } : x));
}

// Для момента: сейв как строка, какой его пишет игра (parseSave разбирает все три вида). Ответ — [[название, число, перевод?]];
// сбой разбора или игра без таких переменных — пусто, момент от этого не страдает
async function momentStats(gameId, raw, gamesDir = GAMES_DIR) {
    try {
        const vars = await statNames(gameId, gamesDir);
        if (!vars.size) return [];
        const { parseSave } = require('./saveprogress.js');   // здесь, а не вверху: saveprogress тянет хранилища, а те — моменты
        const list = valuesOf(parseSave(String(raw)), vars).slice(0, MAX_KEPT);
        const tr = await shownNames(gameId, list.map((x) => x.name));
        return list.map((x) => (tr.has(x.name) ? [x.name, x.value, tr.get(x.name)] : [x.name, x.value]));
    } catch (e) {
        return [];
    }
}

// «Её числа» («Кто есть кто»): какие переменные состояния (statNames) — чьи. Имя человека — в названии переменной: латиница и кириллица —
// целым словом от 3 букв («Trust (Sumire)», «Ysolde Affection»), иероглифы и кана — от 2 знаков внутри названия, и остаток — тоже
// состояние и начинается со слова состояния («リラの好感度» → «好感度»): «リラックス度» — не Лира, «米洛山洞探索» (пещера Мило) — не Мило.
// Служебное слово среди слов названия (камера, координата,
// «Horse 3») — не её число; такое же имя человека — не имя. Общее слово-роль («Man», «Girl») — тоже не имя. Два человека в названии — число
// остаётся общим («Моя игра»). vars — Map(номер → название), people — [{ id, names: [написания] }]. → Map(ключ человека → [{ v, name }])
const NOISE = new Set(['cam', 'camera', 'pos', 'position', 'x', 'y', 'z', 'id', 'tmp', 'temp', 'flag', 'max', 'min', 'count', 'horse', 'left', 'right',
    'top', 'bottom', 'offset', 'zoom', 'scale', 'pic', 'picture', 'frame', 'anim', 'var', 'switch', 'hp', 'mp', 'lv', 'exp', 'gold', 'day', 'time']);
// Общие слова-роли — не имя: «Favorite Old Man» — любимый мужчина вообще, а не человек «Man at the Gate» (первое слово
// его имени — givenOf — было бы «Man»)
const ROLES = new Set(['man', 'men', 'woman', 'women', 'girl', 'girls', 'boy', 'boys', 'lady', 'guy', 'male', 'female']);
const CJK_NAME = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u;
const EDGE = /^[\s・･の的：:_\-()（）【】[\]「」]+|[\s・･の的：:_\-()（）【】[\]「」]+$/gu;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function nameIn(name, low, n) {
    const t = String(n || '').trim();
    if (!t) return null;
    if (CJK_NAME.test(t)) {
        if ([...t].length < 2 || !name.includes(t)) return null;
        const rest = name.replace(t, '').replace(EDGE, '');
        const rl = rest.toLowerCase();
        if (!((isStat(rest) && words.some((w) => rl.startsWith(w))) || (isLove(rest) && LOVE_CJK.some((w) => rl.startsWith(w))))) return null;
        const at = name.indexOf(t);
        return [at, at + t.length];
    }
    const nl = t.toLowerCase();
    if ([...nl.replace(/[^\p{L}]/gu, '')].length < 3 || NOISE.has(nl) || ROLES.has(nl)) return null;
    const m = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(nl)}(?![\\p{L}\\p{N}])`, 'u').exec(low);
    return m ? [m.index, m.index + nl.length] : null;
}
// Число без имени человека («Money», «好感度», «Trust Level»), которое можно отдать единственной явной героине игры (bindStats, lead).
// Осторожно: чужое число героине хуже, чем число без хозяйки (оно и так видно строкой «Состояние:» в карточке игры). Не берём:
// - цифру и номер человека («\N[2]の好感度», «好感度_ep5», «Horse 3») и скобки, метки врага и служебные («敵 好感値», «【支援者】ID»);
// - букву-приставку впритык к слову числа («mi好感度», «ぬ好感度», «edgarTrust»): так игра помечает, чьё число, — первая буква имени;
// - любое слово сверх слов самого числа: имя человека, которого нет среди людей («セシル信頼度», «Bertram Trust»)
const LOOSE_BAD = /[\d\\\[\]()（）【】「」『』<>|]|_ch|敵|敌|enemy|foe|monster|boss|npc|モンスター|ボス|仲間/iu;
const LOOSE_PREFIX = /^(?:[a-zа-яё]+(?=[\p{Lu}\p{sc=Han}\p{sc=Katakana}])|\p{sc=Hiragana}(?=[\p{sc=Han}\p{sc=Katakana}]))/u;
const FILL_LATIN = new Set(['level', 'lv', 'lvl', 'value', 'val', 'points', 'point', 'pts', 'pt', 'rate', 'rank', 'of', 'the', 'my', 'her', 'his', 'total', 'count',
    'amount', 'meter', 'gauge', 'stat', 'stats', 'stage', 'degree', 'status', 'current', 'now', 'and']);
const FILL_CJK = ['レベル', 'ポイント', 'ゲージ', '状態', '度', '値', '数', '点', '力', '量', '率', '級', '级', '等', 'の', '的'];
function looseName(name) {
    const n = String(name || '').trim();
    if (!n || LOOSE_BAD.test(n) || LOOSE_PREFIX.test(n)) return false;
    // Иероглифы и кана: слова числа и пустые слова убираем целиком — остаток значит чужое слово (имя)
    const cjk = n.match(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー]+/gu) || [];
    // Одним проходом слева направо: «好感度» — «好感» + «度», а не «感度» (слово числа) и лишнее «好»
    const gone = new RegExp([...words, ...LOVE_CJK, ...FILL_CJK].filter((w) => CJK_NAME.test(w)).sort((x, y) => y.length - x.length).map(escapeRe).join('|'), 'gu');
    for (const run of cjk) if (run.replace(gone, '')) return false;
    // Латиница и кириллица: слово — слово числа с хвостом до 4 букв («moneys»), симпатия или пустое слово
    for (const tok of n.toLowerCase().replace(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー]+/gu, ' ').split(/[^\p{L}]+/u).filter(Boolean)) {
        if (FILL_LATIN.has(tok) || LOVE_LATIN.test(tok)) continue;
        if (words.some((w) => /^[a-zа-яё]+$/u.test(w) && tok.startsWith(w) && tok.length - w.length <= 4)) continue;
        return false;
    }
    return true;
}
// lead — { id } единственной явной героини (people.statVarsOf решает кто); число без имени в названии — ей, если looseName
function bindStats(vars, people, lead = null) {
    const out = new Map();
    for (const [v, name] of vars) {
        const low = String(name).toLowerCase();
        if (low.split(/[^\p{L}\p{N}]+/u).some((w) => NOISE.has(w))) continue;
        // Место имени в названии: у человека — самое длинное из его написаний. Имя внутри имени другого («Anna» в «Anna Smith») — тот же
        // человек, его отбрасываем; два человека с раздельными именами («chiaki_masato_love») — число общее, а не того, чьё имя длиннее
        const hits = [];
        for (const p of people) {
            let span = null;
            for (const n of p.names) {
                const sp = nameIn(name, low, n);
                if (sp && (!span || sp[1] - sp[0] > span[1] - span[0])) span = sp;
            }
            if (span) hits.push({ id: p.id, span });
        }
        const inside = (a, b) => a.span[0] >= b.span[0] && a.span[1] <= b.span[1] && (a.span[0] !== b.span[0] || a.span[1] !== b.span[1]);
        const who = hits.filter((h) => !hits.some((o) => o !== h && inside(h, o)));
        const to = who.length === 1 ? who[0].id : !who.length && lead && looseName(name) ? lead.id : null;
        if (to) (out.get(to) || out.set(to, []).get(to)).push({ v, name });
    }
    return out;
}

// Свой словарь известных слов — и для мест (комната воспоминаний есть почти в каждой такой игре): saveprogress, подписи сейвов, моменты
const knownWords = WORDS.names || null;

module.exports = { statNames, valuesOf, progressStats, momentStats, isStat, isLove, shownNames, withShown, bindStats, looseName, knownWords, MAX_KEPT };
