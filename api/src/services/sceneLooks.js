// «Внешность» героини: у части игр человек сам выбирает вид персонажа (цвет волос, причёска, одежда) — у парикмахера, в гардеробе,
// предметом или вопросом в начале игры, — и все сцены рисуют его. Обход событий значения такой настройки не знает и шёл по всем веткам
// сразу: в галерее стоял случайный вид, последний из перечисленных. Здесь три вещи:
// 1) find — находит настройку по данным игры. Берём только то, что похоже на гардероб со всех сторон: сцены читают её одинаковыми
//    ветками, где разнятся одни картинки, а ставит её игрок и может переставить. Ступень сюжета, счётчик, флаг сцены, развилка, язык и
//    закрытые места картинки — не внешность, их не трогаем вовсе; сомнение — тоже «нет»: сцена останется, какой была;
// 2) diff и wear — шаги сцены для другого вида храним отличием от основного сценария: слова у всех видов одни и те же;
// 3) current — какой вид показать: выбор человека, иначе его последнее сохранение, иначе начало новой игры.
// Имён игр, номеров событий и переменных здесь нет: правило общее
const fsp = require('fs').promises;
const path = require('path');
const { readGameJson, readGameText } = require('../utils/gameData.js');
const { pluginEntries } = require('../utils/pluginEntries.js');
const scenes = require('./galleryScenes.js');

const MIN_SCENES = 3;        // настройку читают от стольких сцен: одну-две — это случай, а не внешность
const PURE = 0.9;            // столько веток — та же сцена в другом виде (или слой поверх есть/нет)…
const PICS = 0.98;           // …и почти все разнятся только картинками
const THRESHOLD = 0.05;      // сравнений порогом («>= 10») больше — это счётчик или уровень
const VALUES_MAX = 12;       // значений больше — не гардероб
const SETTINGS_MAX = 6;      // настроек на игру
const COMBOS_MAX = 32;       // сочетаний значений на сцену: каждое — свой прогон события
const REACH = 3;             // общих событий друг в друге, как у обхода
const ARM_MAX = 4000;        // команд в ветке — дальше не сравниваем
const PLUGIN_BYTES = 3e6;    // код плагина крупнее — библиотека, а не логика игры

// Слова, по которым настройка — не внешность: язык, закрытые места картинки (мозаика, размытие) и надписи звуков: это поверх рисунка, а не сам
// персонаж
const NOT_LOOK = {
    lang: /言語|语言|語言|language|\blang\b|язык|sprache|日本語|english|中文/i,
    cover: /モザイク|修正|规制|規制|和谐|马赛克|馬賽克|ぼかし|censor|mosaic|blur|цензур|мозаик|размыт|zensur|unschärfe|regl/i,
    effect: /擬音|オノマトペ|効果音|セリフ|字幕|文字|吹き出し|sound effect|\bsfx\b|onomatop|speech bubble|subtitle|звук/i,
};
const NAMED = 0.3;           // имена картинок считаются такими словами, если слово — хотя бы в стольких из них
// Комната воспоминаний ставит настройку, чтобы повторить сцену, — это не ход сюжета
const ROOM = /回想|鑑賞|鉴赏|記憶|回忆|gallery|recollection|reminisc|memory|replay|flashback|галере|воспоминан/i;
// Ответ с такими командами ведёт сюжет: перенос, бой, деньги, вещи и отряд, отдых, конец игры
const PLOT = new Set([201, 301, 125, 126, 127, 128, 129, 314, 353, 354, 311, 315, 316]);
const ACTS = new Set([121, 122, 123, 125, 126, 127, 128, 129, 201, 301, 303, 311, 312, 313, 314, 315, 316, 317, 318, 319, 353]);
// Служебное: на то, одна ли это сцена, не влияет
const QUIET = new Set([0, 108, 408, 404, 412, 413, 505, 655, 657]);
// Событие, что только меняет вид и говорит об этом пару слов: другие команды — уже не гардероб
const SETTER = new Set([0, 101, 401, 108, 408, 117, 121, 122, 230, 249, 250, 313, 314, 320, 322, 212, 213, 221, 222, 214, 355, 655, 356, 357, 657, 126, 111, 411, 412, 123]);
const OPS = ['=', '>=', '<=', '>', '<', '!='];

const asArray = (v) => (Array.isArray(v) ? v : []);
const params = (c) => (c && c.parameters) || [];
// Выражение модели Live2D («….live2d(5).setExpression('имя')») — такая же картинка вида, только названа в скрипте
const FACE = /\bsetExpression\s*\(\s*(['"`])(.*?)\1/;
const numOf = (key) => Number(key.slice(1));

// --- Команды одного списка
// Ветки «Если» с команды i: [начало, конец) каждой и последняя команда блока
function blockOf(cmds, i) {
    const ind = cmds[i].indent || 0;
    const arms = [];
    let from = i + 1;
    for (let j = i + 1; j < cmds.length; j++) {
        const c = cmds[j];
        if (!c || (c.indent || 0) > ind) continue;
        arms.push([from, j]);
        if (c.code !== 411) return { arms, end: c.code === 412 ? j : j - 1 };
        from = j + 1;
    }
    return { arms: [...arms, [from, cmds.length]], end: cmds.length - 1 };
}
// О чём условие: { key: 'v6' | 's5', op, val } или null. Скриптом — только прямое «значение === число» и «переключатель»
function condOf(p) {
    if (p[0] === 1) return p[2] === 0 ? { key: `v${p[1]}`, op: OPS[p[4]], val: p[3] } : { key: `v${p[1]}`, op: 'var', val: p[3] };
    if (p[0] === 0) return { key: `s${p[1]}`, op: 'sw', val: p[2] === 0 ? 1 : 0 };
    if (p[0] !== 12) return null;
    const src = String(p[1]);
    const v = /^\s*\$gameVariables\.value\((\d+)\)\s*===?\s*(-?\d+)\s*$/.exec(src);
    if (v) return { key: `v${v[1]}`, op: '=', val: Number(v[2]) };
    const s = /^\s*(!?)\s*\$gameSwitches\.value\((\d+)\)\s*$/.exec(src);
    return s ? { key: `s${s[2]}`, op: 'sw', val: s[1] ? 0 : 1 } : null;
}
// Ветка целиком, вместе с общими событиями, что она зовёт: sig — команды без имён картинок, say — реплики, pics — имена картинок,
// acts — сколько команд меняют что-то в игре
function armOf(g, cmds, from, to, depth = 0, o = { sig: [], say: [], pics: [], acts: 0, n: 0 }) {
    for (let i = from; i < to && o.n < ARM_MAX; i++) {
        const c = cmds[i];
        if (!c) continue;
        o.n++;
        const p = params(c);
        const face = c.code === 355 || c.code === 655 ? FACE.exec(String(p[0])) : null;
        if (face) { o.pics.push(`face:${face[2]}`); o.sig.push(`J${String(p[0]).replace(face[0], '').trim()}`); continue; }
        if (QUIET.has(c.code)) continue;
        if (c.code === 231) { o.pics.push(String(p[1])); o.sig.push(`P${p[0]}:${p.slice(2, 10).join(',')}`); }
        else if (c.code === 401) o.say.push(String(p[0]));
        else if (c.code === 101) o.sig.push('T');
        else if (c.code === 355 && /showPicture\s*\(/.test(String(p[0]))) {
            const m = /showPicture\s*\(\s*([^,]+),\s*([^,]+),(.*)/.exec(String(p[0]));
            o.pics.push(`js:${m ? m[2] : p[0]}`);
            o.sig.push(`J${m ? m[1] + m[3] : ''}`);
        } else if (c.code === 117 && depth < REACH && g.ce.get(p[0])) armOf(g, g.ce.get(p[0]).list, 0, g.ce.get(p[0]).list.length, depth + 1, o);
        else {
            if (ACTS.has(c.code)) o.acts++;
            o.sig.push(`${c.code}${[111, 230, 235].includes(c.code) ? JSON.stringify(p) : ''}`);
        }
    }
    return o;
}
// Насколько две ветки — одна сцена в разном виде: pure — то же самое, другие лишь имена картинок; overlay — в одной ветке ничего, другая
// только кладёт картинки; layout — картинки в другом месте; words — другие слова; other — разное
function compare(a, b) {
    const sig = [a.sig.join('|'), b.sig.join('|')];
    if (sig[0] === sig[1] && a.acts === b.acts) return JSON.stringify(a.say) === JSON.stringify(b.say) ? 'pure' : 'words';
    const onlyPics = (x) => !x.say.length && !x.acts && x.sig.every((q) => /^[PJ]|^23[0-5]|^111|^411/.test(q));
    if (!onlyPics(a) || !onlyPics(b)) return 'other';
    return a.sig.length && b.sig.length ? 'layout' : 'overlay';
}
const EMPTY = { sig: [], say: [], pics: [], acts: 0 };

// Список и общие события, что он зовёт (до REACH ярусов)
function reachOf(g, from) {
    const seen = new Set();
    const go = (l, depth) => {
        if (!l || seen.has(l) || depth > REACH) return;
        seen.add(l);
        for (const c of l.list) if (c && c.code === 117) go(g.ce.get(params(c)[0]), depth + 1);
    };
    go(from, 0);
    return seen;
}

// --- Кто читает: переменная или переключатель → { sc — сцены, by — сравнения веток, ops, pairs — картинки веток, named }
function readersOf(g, scenes) {
    const memo = new Map();       // общее событие зовут из десятков сцен: его ветки сравниваем один раз
    const scan = (l) => {
        if (memo.has(l)) return memo.get(l);
        const out = [];
        const cmds = l.list;
        const done = new Set();
        for (let i = 0; i < cmds.length; i++) {
            const c = cmds[i];
            if (!c) continue;
            const src = String(params(c)[c.code === 231 ? 1 : 0] ?? '');
            // Номер вида прямо в имени картинки: «hair_\v[5]»
            if (c.code === 231) for (const m of src.matchAll(/\\v\[(\d+)\]/gi)) out.push({ key: `v${m[1]}`, named: true });
            if ((c.code === 355 || c.code === 655) && /[Pp]icture/.test(src)) for (const m of src.matchAll(/\$gameVariables\.value\((\d+)\)/g)) out.push({ key: `v${m[1]}`, named: true });
            if (c.code !== 111 || done.has(i)) continue;
            const ask = condOf(params(c));
            if (!ask) continue;
            // Подряд идущие «Если» об одном и том же — варианты одного вопроса
            const arms = [];
            for (let cur = i; ;) {
                done.add(cur);
                const b = blockOf(cmds, cur);
                const own = condOf(params(cmds[cur]));
                arms.push({ op: own.op, a: armOf(g, cmds, ...b.arms[0]) });
                if (b.arms[1]) arms.push({ op: 'else', a: armOf(g, cmds, ...b.arms[1]) });
                let j = b.end + 1;
                while (cmds[j] && (cmds[j].code === 108 || cmds[j].code === 408) && (cmds[j].indent || 0) === (c.indent || 0)) j++;
                const next = cmds[j] && cmds[j].code === 111 && (cmds[j].indent || 0) === (c.indent || 0) ? condOf(params(cmds[j])) : null;
                if (!next || next.key !== ask.key) break;
                cur = j;
            }
            if (arms.length === 1) arms.push({ op: 'none', a: EMPTY });
            if (!arms.some((x) => x.a.pics.length)) { out.push({ key: ask.key }); continue; }
            const cmp = {};
            for (const x of arms.slice(1)) { const r = compare(arms[0].a, x.a); cmp[r] = (cmp[r] || 0) + 1; }
            out.push({ key: ask.key, arms: arms.map((x) => ({ op: x.op, pics: x.a.pics })), cmp });
        }
        memo.set(l, out);
        return out;
    };
    const keys = new Map();
    for (const id of scenes) {
        const l = g.byId.get(id);
        if (!l) continue;
        for (const x of reachOf(g, l)) {
            for (const f of scan(x)) {
                if (!f.named && !f.arms) continue;
                if (!keys.has(f.key)) keys.set(f.key, { sc: new Set(), by: { pure: 0, overlay: 0, layout: 0, words: 0, other: 0 }, ops: {}, pairs: [], named: false });
                const r = keys.get(f.key);
                r.sc.add(id);
                if (f.named) { r.named = true; continue; }
                for (const k in f.cmp) r.by[k] += f.cmp[k];
                for (const x2 of f.arms) r.ops[x2.op] = (r.ops[x2.op] || 0) + 1;
                if (r.pairs.length < 4000) r.pairs.push(f.arms.map((x2) => x2.pics));
            }
        }
    }
    return { keys, scan };
}
// Почему настройку читают не как внешность (пусто — похоже)
function readWhy(r) {
    const why = [];
    if (r.sc.size < MIN_SCENES) why.push('мало сцен');
    const all = Object.values(r.by).reduce((a, b) => a + b, 0);
    if (all && ((r.by.pure + r.by.overlay) / all < PURE || (r.by.pure + r.by.overlay + r.by.layout) / all < PICS)) why.push('ветки — не одна и та же сцена');
    const asked = Object.entries(r.ops).filter(([op]) => op !== 'else' && op !== 'none');
    const total = asked.reduce((n, [, k]) => n + k, 0);
    if (total && asked.filter(([op]) => ['>=', '<=', '>', '<', 'var'].includes(op)).reduce((n, [, k]) => n + k, 0) / total > THRESHOLD) why.push('сравнивают порогом');
    if (!r.named && !r.pairs.some((arms) => new Set(arms.map((x) => JSON.stringify(x))).size > 1)) why.push('картинки в ветках одни и те же');
    return why;
}

// --- Кто ставит. Записи одного списка: { key | wild, at, ind, op, from, val, ctx }; ctx — блоки вокруг, wild — номер не прочитать
const NUM = /^-?\d+$/;
function writesOf(l) {
    const out = [];
    const open = [];
    const cmds = l.list;
    const headOf = (i, ind) => { let h = i; while (h >= 0 && !(cmds[h] && cmds[h].code === 102 && (cmds[h].indent || 0) === ind)) h--; return h; };
    for (let i = 0; i < cmds.length; i++) {
        const c = cmds[i];
        if (!c) continue;
        const p = params(c);
        const ind = c.indent || 0;
        while (open.length && ind < open[open.length - 1].ind) open.pop();
        const put = (kind, n, o) => out.push({ l, at: i, ind, ctx: [...open], op: 'set', from: 'const', ...(n === null ? { wild: kind } : { key: `${kind}${n}` }), ...o });
        if (c.code === 121) for (let n = p[0]; n <= p[1]; n++) put('s', n, { val: p[2] === 0 ? 1 : 0 });
        else if (c.code === 122) for (let n = p[0]; n <= p[1]; n++) put('v', n, { op: p[2] === 0 ? 'set' : 'calc', from: ['const', 'var', 'rnd', 'data', 'script'][p[3]] || '?', val: p[3] === 0 ? p[4] : null, ...(p[3] === 1 ? { copy: p[4] } : {}) });
        else if (c.code === 103 || c.code === 104 || c.code === 285) put('v', p[0], { from: 'input', val: null });
        else if ([355, 655, 356, 357, 657].includes(c.code) || (c.code === 111 && p[0] === 12)) {
            const src = c.code === 111 ? String(p[1]) : c.code === 357 ? JSON.stringify(p) : String(p[0] || '');
            const no = (s) => (NUM.test(s) ? Number(s) : null);
            for (const m of src.matchAll(/\$gameVariables\s*\.\s*setValue\s*\(\s*([^,]+?)\s*,\s*(.+?)\)\s*(?:;|$|\})/g)) put('v', no(m[1]), { from: no(m[2]) === null ? 'script' : 'const', val: no(m[2]) });
            for (const m of src.matchAll(/\$gameVariables\s*\.\s*_data\s*\[\s*([^\]]+)\s*\]\s*([+\-*/]?=)(?!=)\s*([^;]+)/g)) put('v', no(m[1]), { op: m[2] === '=' ? 'set' : 'calc', from: 'script', val: null });
            for (const m of src.matchAll(/\$gameSwitches\s*\.\s*setValue\s*\(\s*([^,]+?)\s*,\s*(.+?)\)\s*(?:;|$|\})/g)) put('s', no(m[1]), /^(?:true|false)$/.test(m[2]) ? { val: m[2] === 'true' ? 1 : 0 } : { from: 'script', val: null });
            const cmd = c.code === 356 ? /^\s*(?:Set_?(?:Var|Variable)|変数|変数操作)\s+(\d+)\s+(\S+)/i.exec(src) : null;
            if (cmd) put('v', Number(cmd[1]), { from: 'plugin', val: null });
            // Команда плагина MZ, что кладёт число в переменную (окно выбора картинкой): номер — в аргументе «…variable…»
            const args = c.code === 357 && p[3] && typeof p[3] === 'object' ? p[3] : {};
            for (const k in args) if (/var|変数/i.test(k) && /^\d+$/.test(String(args[k])) && Number(args[k]) > 0) {
                const val = NUM.test(String(args.value ?? '')) ? Number(args.value) : null;
                put('v', Number(args[k]), { from: val === null ? 'input' : 'const', val, ctx: [], button: val !== null });
            }
        } else if (c.code === 205) {
            for (const r of asArray(p[1] && p[1].list)) {
                if (r.code === 27 || r.code === 28) put('s', params(r)[0], { val: r.code === 27 ? 1 : 0 });
                if (r.code === 45) for (const m of String(params(r)[0]).matchAll(/\$game(Variables|Switches)\s*\.\s*setValue\s*\(\s*(\d+)\s*,/g)) put(m[1] === 'Variables' ? 'v' : 's', Number(m[2]), { from: 'script', val: null });
            }
        }
        if (c.code === 111) open.push({ ind: ind + 1, what: 'if', p, at: i });
        else if (c.code === 411) open.push({ ind: ind + 1, what: 'else', at: i });
        else if (c.code === 402) open.push({ ind: ind + 1, what: 'choice', n: p[0], text: String(p[1] ?? ''), at: i, head: headOf(i, ind) });
        else if (c.code === 403) open.push({ ind: ind + 1, what: 'choice', at: i, head: headOf(i, ind) });
        else if (c.code === 601 || c.code === 602 || c.code === 603) open.push({ ind: ind + 1, what: 'battle', at: i });
        else if (c.code === 112) open.push({ ind: ind + 1, what: 'loop', at: i });
    }
    return out;
}

// Подписи вариантов у окна выбора плагина: JSON со строками { label, resultNumber | value }
function labelsOf(src) {
    const out = new Map();
    try {
        asArray(typeof src === 'string' ? JSON.parse(src) : src).forEach((x, i) => {
            let y = x;
            if (typeof y === 'string') { try { y = JSON.parse(y); } catch { y = { label: y }; } }
            const text = String(y.label ?? y.text ?? y.name ?? '');
            if (text) out.set(Number(y.resultNumber ?? y.value ?? i), text);
        });
    } catch { /* не список — подписей нет */ }
    return out;
}
const clean = (s) => String(s ?? '').replace(/<[^>]*>/g, '').replace(/\\[A-Za-z]+(\[[^\]]*\])?|[{}|]|\\[.!^$<>]/g, '').trim();
const textsOf = (cmds) => cmds.filter((c) => c && c.code === 401).length;
// Ветка вокруг команды at: [начало, конец)
function armAround(cmds, at, ind) {
    let s = at, e = at;
    while (s > 0 && !(cmds[s] && (cmds[s].indent || 0) < ind)) s--;
    while (e < cmds.length && !(cmds[e] && (cmds[e].indent || 0) < ind)) e++;
    return [s, e];
}
// Условия страницы держатся на самой настройке
const pageOn = (l, key) => {
    const c = l.cond;
    if (!c) return false;
    const n = numOf(key);
    return key[0] === 's' ? (c.switch1Valid && c.switch1Id === n) || (c.switch2Valid && c.switch2Id === n) : !!c.variableValid && c.variableId === n;
};

// Кто и как ставит значение: choice — ответ игрока (место at, подпись name), button — кнопка плагина, input — ввод, item — предмет,
// stand — предмет обстановки (манекен, зеркало), start — игра в самом начале, back — возврат запомненного, story — остальное
function placeOf(g, key, w, start) {
    const { l } = w;
    const cmds = l.list;
    const o = { w, l, kind: 'story', at: '', name: '' };
    const answer = [...w.ctx].reverse().find((x) => x.what === 'choice');
    if (w.button !== undefined) return { ...o, kind: w.button ? 'button' : 'input', at: `${l.id}@plugin` };
    if (answer) {
        o.kind = 'choice';
        // Выключатель бывает на двух страницах события: «включить» на одной, «выключить» на другой — это одно место
        o.at = l.kind === 'map' && g.mates(l).some((x) => pageOn(x, key)) ? `m${l.map}e${l.ev}` : `${l.id}@${answer.head}`;
        const options = asArray(answer.head >= 0 ? params(cmds[answer.head])[0] : null);
        o.name = answer.text === undefined ? '' : clean(options[answer.n] ?? answer.text);
        return o;
    }
    // Ответ пришёл номером: окно выбора плагина или ввод числа положили его в другую переменную, дальше «Если она = 2 — вид 2»
    const by = [...w.ctx].reverse().find((x) => x.what === 'if' && x.p[0] === 1 && x.p[2] === 0 && x.p[4] === 0);
    if (by) {
        const from = by.p[1];
        for (let i = by.at; i >= 0; i--) {
            const c = cmds[i];
            const p = params(c);
            const args = c && c.code === 357 && p[3] && typeof p[3] === 'object' ? p[3] : null;
            if ((c && c.code === 103 && p[0] === from) || (args && (args.choices || Object.entries(args).some(([k, v]) => /var|変数/i.test(k) && Number(v) === from)))) {
                return { ...o, kind: 'choice', at: `${l.id}@v${from}`, name: args && args.choices ? clean(labelsOf(args.choices).get(by.p[3])) : '' };
            }
            if (c && c.code === 122 && p[0] <= from && from <= p[1] && !(c.indent > 0 && p[3] === 0)) break;
        }
    }
    // Возврат запомненного: сцена на время ставит свой вид, а потом кладёт прежний обратно
    if (w.copy !== undefined && cmds.slice(0, w.at).some((c) => c && c.code === 122 && params(c)[0] <= w.copy && w.copy <= params(c)[1] && params(c)[3] === 1 && `v${params(c)[4]}` === key)) return { ...o, kind: 'back' };
    if (!w.ctx.length && textsOf(cmds) <= 6 && cmds.every((c) => !c || SETTER.has(c.code))) {
        const item = l.kind === 'ce' ? g.items.find((it) => it && asArray(it.effects).some((e) => e && e.code === 44 && e.dataId === l.ceId)) : null;
        if (item) return { ...o, kind: 'item', at: 'items', name: clean(item.name) };
        if (l.kind === 'map' && l.trigger === 0 && textsOf(cmds) <= 2 && !cmds.some((c) => c && (c.code === 126 || c.code === 123))) return { ...o, kind: 'stand', at: `map${l.map}`, name: clean(l.name).replace(/^EV\d+$/i, '') };
    }
    if (start.has(l.id) && !w.ctx.length && w.op === 'set' && w.from === 'const') return { ...o, kind: 'start' };
    return o;
}
// События начала игры: автозапуск на стартовой карте и на той, куда он переносит до первого шага игрока (до трёх карт)
function startOf(g) {
    const out = new Set();
    const been = new Set();
    let maps = [g.startMap];
    for (let step = 0; step < 3 && maps.length; step++) {
        const next = [];
        for (const m of maps) {
            if (been.has(m)) continue;
            been.add(m);
            for (const l of g.lists) {
                if (l.kind !== 'map' || l.map !== m || l.trigger < 3 || l.page !== 0) continue;
                if (l.cond && (l.cond.switch1Valid || l.cond.variableValid || l.cond.selfSwitchValid || l.cond.itemValid)) continue;
                for (const x of reachOf(g, l)) out.add(x.id);
                for (const c of l.list) if (c && c.code === 201 && params(c)[0] === 0) next.push(params(c)[1]);
            }
        }
        maps = next;
    }
    return out;
}
// Вид новой игры: старт ставит его сам; спросил игрока — первый ответ без вложенных вопросов (так игра идёт, если жать «дальше»);
// иначе — ноль и «выключено», как у движка
function defaultOf(places, start) {
    const set = places.filter((o) => o.kind === 'start');
    if (set.length) return set[set.length - 1].w.val;
    const asked = places.filter((o) => o.kind === 'choice' && start.has(o.l.id) && typeof o.w.val === 'number');
    if (!asked.length) return 0;
    const flat = Math.min(...asked.map((o) => o.w.ctx.length));
    return asked.find((o) => o.w.ctx.length === flat).w.val;
}

const PICKS = new Set(['choice', 'button', 'item']);
// Почему настройку ставят не как внешность; заодно — значения, названия и начало. sceneLists — списки самих сцен
function writeWhy(g, key, r, writes, { start, sceneLists, scan }) {
    const why = [];
    const places = writes.map((w) => placeOf(g, key, w, start));
    const real = places.filter((o) => o.kind !== 'back');
    const def = defaultOf(real, start);
    if (!writes.length) why.push('в событиях не ставит никто');
    if (g.code.has(key)) why.push('пишет код плагина');
    if (real.some((o) => o.w.op !== 'set' || (o.w.from !== 'const' && o.kind !== 'input'))) why.push('считают, бросают кубик или берут из скрипта');
    // Гардероб внутри событий сцен (зеркало в комнате героини): пара слов, выбор — и ничего, что двигает сюжет
    const wardrobe = (o) => {
        if (!PICKS.has(o.kind)) return false;
        const cmds = o.l.list;
        const head = o.kind === 'choice' ? Math.min(...o.w.ctx.filter((x) => x.what !== 'loop').map((x) => x.at)) : -1;
        const said = cmds.filter((c, i) => c && c.code === 401 && !(o.kind === 'choice' && i > head && (c.indent || 0) > 0)).length;
        return said <= 6 && (o.kind !== 'choice' || textsOf(cmds.slice(...armAround(cmds, o.w.at, o.w.ind))) <= 3) && !cmds.some((c) => c && (PLOT.has(c.code) || c.code === 123));
    };
    const own = new Set(real.filter((o) => sceneLists.has(o.l.id) && !wardrobe(o)));
    if (own.size) why.push('ставят сами сцены');
    // Служебная запись — вернуть начальное значение, без слов и картинок; комната воспоминаний готовит повтор сцены
    const reset = (o) => o.w.op === 'set' && o.w.val === def && !o.l.list.some((c) => c && [101, 401, 231, 102, 301].includes(c.code));
    const room = (o) => o.l.kind === 'map' && (ROOM.test(g.maps.get(o.l.map)?.name || '') || ROOM.test(g.maps.get(g.maps.get(o.l.map)?.up)?.name || ''));
    if (real.some((o) => o.kind === 'story' && !own.has(o) && !reset(o) && !room(o))) why.push('ставит ход сюжета');
    const menus = new Map();
    for (const o of real) if (o.kind !== 'story' && o.kind !== 'start') (menus.get(o.at) || menus.set(o.at, []).get(o.at)).push(o);
    const valsOf = (list) => new Set(list.map((o) => o.w.val));
    const flagsOf = (cmds) => { const out = new Set(); for (const c of cmds) if (c && c.code === 121) for (let n = params(c)[0]; n <= params(c)[1]; n++) out.add(n); return out; };
    // Выбор, который второй раз не дадут: событие гасит себя, само запускается или открывает страницу, где назад уже не вернуть
    const once = (o) => {
        if (start.has(o.l.id) || o.kind === 'item') return false;
        const { l } = o;
        const mates = l.kind === 'map' ? g.mates(l) : [];
        const mine = mates.filter((x) => pageOn(x, key));
        if (mine.length && !mine.some((x) => real.some((q) => q.l === x))) return true;
        if ((l.kind === 'map' && l.trigger >= 3) || l.list.some((c) => c && c.code === 123)) return true;
        const flags = flagsOf(l.list);
        if (key[0] === 's') flags.delete(numOf(key));
        return mates.some((x) => x !== l && x.cond && ((x.cond.switch1Valid && flags.has(x.cond.switch1Id)) || (x.cond.switch2Valid && flags.has(x.cond.switch2Id))));
    };
    const again = (at, list) => { const keep = list.filter((o) => !once(o)); return at.includes('@') && keep.length !== list.length ? [] : keep; };
    const free = [...menus].filter(([at, list]) => PICKS.has(list[0].kind) && valsOf(again(at, list)).size >= 2).map(([, list]) => list);
    if (!free.length) why.push('негде выбрать хотя бы из двух значений');
    const freeLists = new Set(free.flat().map((o) => o.l));
    if ([...menus.values()].some((list) => !start.has(list[0].l.id) && list[0].kind === 'choice' && valsOf(list).size < 2 && !valsOf(list).has(def) && !list.some((o) => freeLists.has(o.l)))) why.push('спрашивают и посреди сюжета');
    // «Куда? В сад или в башню» — и тут же сцена, что это читает: вариант сцены, а не внешность
    const reads = (l) => r.sc.has(l.id) || (scan(l).some((f) => f.key === key) && textsOf(l.list) > 0);
    if (free.some((list) => list.some((o) => o.kind === 'choice' && o.l.list.slice(o.w.at).some((c) => c && c.code === 117 && g.ce.get(params(c)[0]) && [...reachOf(g, g.ce.get(params(c)[0]))].some(reads))))) why.push('ответ тут же запускает сцену');
    // Одна переменная под ответы на разные вопросы («1 — да», «1 — красный»)
    const said = new Map();
    if (key[0] === 'v') for (const list of menus.values()) if (list[0].kind === 'choice' && valsOf(list).size >= 2) for (const o of list) if (o.name && !/^\W*\d+\W*$/.test(o.name)) (said.get(o.w.val) || said.set(o.w.val, new Set()).get(o.w.val)).add(o.name.toLowerCase());
    if (said.size >= 2 && [...said.values()].filter((x) => x.size > 1).length >= said.size / 2) why.push('ответы на разные вопросы');
    const plot = (o) => { if (o.kind !== 'choice' || !/@\d+$/.test(o.at)) return false; const arm = o.l.list.slice(...armAround(o.l.list, o.w.at, o.w.ind)); return arm.some((c) => c && PLOT.has(c.code)) || textsOf(arm) > 6; };
    if (free.length && free.every((list) => list.some(plot))) why.push('ответ ведёт сюжет');
    // Слова: имя переменной, ответы, имена событий и вопрос перед ними; имена картинок — когда слово в них не случайно
    const asks = [...menus.values()].map(([o]) => { const h = o.kind === 'choice' || o.at.includes('@') ? o.w.at : 0; return o.l.list.slice(Math.max(0, h - 12), h).filter((c) => c && c.code === 401).slice(-3).map((c) => params(c)[0]).join(' '); });
    const words = [g.nameOf(key), ...places.map((o) => o.name), ...places.map((o) => o.l.name), ...asks].join(' | ');
    const files = [...new Set(r.pairs.flat(2))];
    for (const [k, re] of Object.entries(NOT_LOOK)) if (re.test(words) || (files.length && files.filter((f) => re.test(f)).length / files.length >= NAMED)) why.push(k);
    const values = key[0] === 's' ? [0, 1] : [...new Set([def, ...real.filter((o) => o.kind !== 'story').map((o) => o.w.val).filter((x) => typeof x === 'number')])].sort((a, b) => a - b);
    if (values.length > VALUES_MAX || values.length < 2) why.push('видов слишком много или один');
    const names = new Map();
    for (const list of menus.values()) for (const o of list) if (o.name && !names.has(o.w.val)) names.set(o.w.val, o.name);
    return { why, start: def, values, names };
}

// Правило целиком: g — данные игры (gameOf), scenes — события-сцены галереи → [{ key, scenes, start, values, names, why }]: why пуст — это
// настройка внешности. Первыми — те, что читают больше сцен
function detect(g, scenes) {
    const { keys, scan } = readersOf(g, scenes);
    const start = startOf(g);
    const sceneLists = new Set();
    for (const id of scenes) if (g.byId.get(id)) for (const x of reachOf(g, g.byId.get(id))) sceneLists.add(x.id);
    const writes = new Map();
    const wild = new Set();
    for (const l of g.lists) for (const w of writesOf(l)) { if (w.wild) wild.add(w.wild); else (writes.get(w.key) || writes.set(w.key, []).get(w.key)).push(w); }
    const out = [];
    for (const [key, r] of keys) {
        const read = readWhy(r);
        const w = writeWhy(g, key, r, writes.get(key) || [], { start, sceneLists, scan });
        // Номер переменной считает скрипт: могли поставить и эту — не уверены, значит нет
        out.push({ key, scenes: [...r.sc], start: w.start, values: w.values, names: w.names, why: [...read, ...w.why, ...(wild.has(key[0]) ? ['есть записи с номером из скрипта'] : [])] });
    }
    return out.sort((a, b) => b.scenes.length - a.scenes.length || (a.key < b.key ? -1 : 1));
}

// --- Данные игры для правила
// lists — [{ id, kind: 'ce' | 'map' | 'troop', list, name, ceId?, map?, ev?, page?, trigger?, cond? }], id — как у источников сборки
function gameOf({ lists, items = [], maps = new Map(), startMap = 0, variables = [], switches = [], code = new Set() }) {
    const pages = new Map();
    for (const l of lists) if (l.kind === 'map') (pages.get(`${l.map}:${l.ev}`) || pages.set(`${l.map}:${l.ev}`, []).get(`${l.map}:${l.ev}`)).push(l);
    return {
        lists, items, maps, startMap, code,
        ce: new Map(lists.filter((l) => l.kind === 'ce').map((l) => [l.ceId, l])),
        byId: new Map(lists.map((l) => [l.id, l])),
        mates: (l) => pages.get(`${l.map}:${l.ev}`) || [],
        nameOf: (key) => String((key[0] === 'v' ? variables : switches)[numOf(key)] || ''),
    };
}
// Списки всех событий игры: у сборки на руках только те, что показывают картинки, а настройку ставит кто угодно — читаем данные заново
async function readGame(root) {
    const read = (name) => readGameJson(root, path.join(root, 'data', name)).catch(() => null);
    const lists = [];
    for (const e of asArray(await read('CommonEvents.json'))) if (e) lists.push({ id: `ce${e.id}`, kind: 'ce', ceId: e.id, name: e.name || '', list: asArray(e.list) });
    const maps = new Map();
    for (const m of asArray(await read('MapInfos.json'))) {
        const map = m ? await read(`Map${String(m.id).padStart(3, '0')}.json`) : null;
        if (!map) continue;
        maps.set(m.id, { name: m.name || '', up: m.parentId || 0 });
        for (const ev of asArray(map.events)) if (ev) asArray(ev.pages).forEach((pg, i) => pg && lists.push({ id: `m${m.id}e${ev.id}p${i}`, kind: 'map', map: m.id, ev: ev.id, page: i, trigger: pg.trigger, cond: pg.conditions, name: ev.name || '', list: asArray(pg.list) }));
    }
    for (const t of asArray(await read('Troops.json'))) if (t) asArray(t.pages).forEach((pg, i) => pg && lists.push({ id: `t${t.id}p${i}`, kind: 'troop', name: t.name || '', list: asArray(pg.list) }));
    const system = (await read('System.json')) || {};
    // Запись с известным номером в коде плагина: настройкой управляет он, а не игрок
    const code = new Set();
    for (const p of pluginEntries(await readGameText(root, path.join(root, 'js', 'plugins.js')).catch(() => '')) || []) {
        if (p.status !== true || typeof p.name !== 'string' || p.name.includes('..')) continue;
        const file = path.join(root, 'js', 'plugins', `${p.name}.js`);
        const st = await fsp.stat(file).catch(() => null);
        if (!st || !st.isFile() || st.size > PLUGIN_BYTES) continue;
        for (const m of (await readGameText(root, file).catch(() => '')).matchAll(/\$game(Variables|Switches)\s*\.\s*setValue\s*\(\s*(\d+)\s*,/g)) code.add(`${m[1] === 'Variables' ? 'v' : 's'}${m[2]}`);
    }
    return gameOf({ lists, maps, code, items: [...asArray(await read('Items.json')), ...asArray(await read('Skills.json'))], startMap: Number(system.startMapId) || 0, variables: asArray(system.variables), switches: asArray(system.switches) });
}

// Подпись варианта, которая ничего не говорит: цифра, «Да», «Вкл», имя файла картинки-кнопки. Окно само напишет «Вид 2»
const EMPTY_NAME = /^(?:\W*\d+\W*|yes|no|on|off|ok|да|нет|вкл\.?|выкл\.?|ja|nein|an|aus|はい|いいえ|オン|オフ|是|否|开|关)$/i;
const FILE_NAME = /_[A-Za-z0-9]|\d{3}|^[A-Za-z]:?[\\/]/;
const nameOf = (s) => { const t = clean(s).replace(/\s+/g, ' ').slice(0, 40).trim(); return !t || EMPTY_NAME.test(t) || FILE_NAME.test(t) ? '' : t; };
// Имя переменной пишет автор для себя: показываем только то, что похоже на слова («Hair color»), остальное — просто «Внешность»
const titleOf = (s) => { const t = nameOf(s); return /^[\p{Script=Latin}\p{Script=Cyrillic}][\p{Script=Latin}\p{Script=Cyrillic}\s'’-]{2,}$/u.test(t) ? t : ''; };

// Настройки внешности игры: [{ key, name, start, options: [{ value, name }], scenes }]. sources и ces — списки, что сборка уже прочитала: по
// ним видно, есть ли что искать, и данные всей игры заново читаем только тогда. scenes — события, у которых в галерее есть сцена
// more — события остальных сцен (гости, разговоры): на решение не влияют, но если настройку читают и они — вид меняется и у них
async function find(root, { sources, ces }, scenes, more = scenes) {
    const near = gameOf({ lists: [...asArray(ces).flatMap((c) => (c && Array.isArray(c.list) ? [{ id: `ce${c.id}`, kind: 'ce', ceId: c.id, list: c.list }] : [])), ...sources.filter((s) => Array.isArray(s.list) && !/^ce\d+$/.test(s.id)).map((s) => ({ id: s.id, kind: '', list: s.list }))] });
    if (![...readersOf(near, scenes).keys.values()].some((r) => !readWhy(r).length)) return [];
    const g = await readGame(root);
    const found = detect(g, scenes).filter((x) => !x.why.length).slice(0, SETTINGS_MAX);
    const { keys } = found.length ? readersOf(g, new Set([...scenes, ...more])) : {};
    return found.map((x) => ({ key: x.key, name: titleOf(g.nameOf(x.key)), start: x.start, options: x.values.map((v) => ({ value: v, name: nameOf(x.names.get(v)) })), scenes: [...keys.get(x.key).sc] }));
}

// --- Сцена в другом виде: отличия шагов от основного сценария
// Сочетания значений настроек: [[0, 0], [0, 1], …] в порядке настроек
const combos = (lists) => lists.reduce((acc, list) => acc.flatMap((x) => list.map((v) => [...x, v])), [[]]);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isStop = (x) => x.k === 'say' || x.k === 'choice';
// Ветки выбора: у готового сценария — b, у шагов до записи (gallery.js, stepsOf) — routes
const armsOf = (x) => (!x || x.k !== 'choice' ? [] : Array.isArray(x.b) ? x.b : asArray(x.routes).map((r) => r && r.script));
// Картинки шага: номера файлов готового сценария или, до записи, сами файлы
const picsOf = (x) => (x.k === 'pic' ? [x.f ?? x.i] : x.k === 'anim' ? asArray(x.f) : []).filter((f) => (typeof f === 'string' ? f : f >= 0));
// Что человек читает и выбирает: реплики и выборы по порядку, с ветками, без картинок и звуков. Виды одной сцены разнятся только картинками:
// у вида с другим скелетом место в сцене, поиск по репликам и выбранные ответы указывали бы не туда — такой вид сцене не даём
const wordsOf = (steps) => JSON.stringify(steps.filter(isStop).map((x) => (x.k === 'choice' ? [x.o, x.i, x.c, x.b ? x.b.map((v) => (Array.isArray(v) ? wordsOf(v) : v)) : null] : [x.l, x.n, x.v, x.a])));
// Отличия: [место, сколько убрать, [шаги]] — от конца к началу, чтобы места не сдвигались; у выбора, где другое только в ветках, —
// [место, { вариант: отличия }]. Сравниваем по кускам между репликами: шагов без слов между ними единицы
function diff(from, to) {
    const ops = [];
    let i = 0, j = 0;
    while (i < from.length || j < to.length) {
        let a = i, b = j;
        while (a < from.length && !isStop(from[a])) a++;
        while (b < to.length && !isStop(to[b])) b++;
        let head = i, tail = a, last = b, first = j;
        while (head < tail && first < last && same(from[head], to[first])) { head++; first++; }
        while (tail > head && last > first && same(from[tail - 1], to[last - 1])) { tail--; last--; }
        if (tail > head || last > first) ops.push([head, tail - head, to.slice(first, last)]);
        if (a < from.length && b < to.length && !same(from[a], to[b])) {
            const arms = {};
            armsOf(from[a]).forEach((v, k) => { if (Array.isArray(v)) { const d = diff(v, to[b].b[k]); if (d.length) arms[k] = d; } });
            ops.push([a, arms]);
        }
        i = a + 1;
        j = b + 1;
    }
    return ops.reverse();
}
function wear(steps, ops) {
    const out = [...steps];
    for (const [at, del, put] of asArray(ops)) {
        if (typeof del === 'number') out.splice(at, del, ...put);
        else if (out[at]) out[at] = { ...out[at], b: armsOf(out[at]).map((v, k) => (del[k] ? wear(v, del[k]) : v)) };
    }
    return out;
}
// Картинки по местам: место → { i — файл (picsOf), at — остановка, под которой он виден }. Место — какой по счёту кусок между репликами и
// какая в нём картинка; последняя в куске (её человек и видит под репликой) — «end»: у видов с лишним слоем картинок в куске разное
// число. Скелет у видов один, поэтому место у них общее: по нему кадр находит своего двойника в другом виде (обрезка, теги, обложка)
// и сцена открывается на той же реплике. at считается, как у плеера (galleryScenes.stopOrder)
function spotsOf(steps) {
    const out = new Map();
    let stops = 0;
    let part = 0;
    const level = (list) => {
        const from = stops;
        const forks = [];
        let pics = [];
        const close = (last) => {
            const at = last ? Math.max(from, stops - 1) : stops;
            pics.forEach((i, n) => out.set(`${part}.${n === pics.length - 1 ? 'end' : n}`, { i, at }));
            pics = [];
            part++;
        };
        for (const x of list) {
            pics.push(...picsOf(x));
            if (!isStop(x)) continue;
            close(false);
            stops++;
            if (armsOf(x).length) forks.push(x);
        }
        close(true);
        for (const x of forks) for (const v of armsOf(x)) if (Array.isArray(v)) level(v);
    };
    level(steps);
    return out;
}

// Файл на месте k. Такой картинки в куске нет (у вида слоёв меньше) — последняя в этом куске, пусто и там — что держалось на экране до него
function atSpot(spots, k) {
    if (spots.has(k)) return spots.get(k).i;
    for (let part = parseInt(k, 10); part >= 0; part--) if (spots.has(`${part}.end`)) return spots.get(`${part}.end`).i;
    return undefined;
}
// Файл одного вида → файл другого на том же месте сцены. from — места (spotsOf) всех видов, по порядку, to — места нужного
const twinOf = (from, to) => {
    const spot = new Map();
    for (const spots of from) for (const [k, { i }] of spots) if (!spot.has(i)) spot.set(i, k);
    return (f) => (spot.has(f) ? atSpot(to, spot.get(f)) : undefined);
};

// Сцена во всех видах. id — событие, raw — его сценарий из разбора, run(значения) — тот же разбор с известным видом (galleryScenes, dress).
// → { sets: [настройки, от которых сцена меняется], by: { 'значения через запятую': номер }, list: [сценарии] } или null — вид
// героини сцену не меняет. Прогон без вида обязан повторить raw шаг в шаг: иначе сцену складывал не этот разбор, и менять её нельзя.
// Настройка, от которой в сцене меняются и слова, держится на значении, где они прежние, а виды строятся по остальным: из-за одной
// реплики («очки сняли — другая фраза») сцена не должна терять причёску
function everyLook(id, raw, settings, run) {
    let mine = settings.filter((s) => s.scenes.includes(id));
    while (mine.reduce((n, s) => n * s.options.length, 1) > COMBOS_MAX) mine = mine.slice(0, -1);
    if (!mine.length) return null;
    const was = run([]);
    if (!was || JSON.stringify(was) !== JSON.stringify(raw)) return null;
    const words = wordsOf(raw);
    let all = [];
    for (const vals of combos(mine.map((s) => s.options.map((o) => o.value)))) {
        const script = run(mine.map((s, i) => [s.key, vals[i]]));
        // Другие слова (точный ответ, с ветками, — в pack) при единственной настройке — сразу нет: закреплять нечего
        const fits = !!script && wordsOf(script) === words;
        if (!script || (!fits && mine.length === 1)) return null;
        all.push({ vals, script, fits, text: JSON.stringify(script) });
    }
    // Настройка i уходит: остаются прогоны с её значением v
    const hold = (i, v) => {
        all = all.filter((x) => x.vals[i] === v).map((x) => ({ ...x, vals: x.vals.filter((_, j) => j !== i) }));
        mine = mine.filter((_, j) => j !== i);
    };
    while (all.some((x) => !x.fits)) {
        // Где прогонов с чужими словами меньше; поровну — у настройки, где вариантов меньше, и на значении начала игры
        const ways = mine.flatMap((s, i) => s.options.map((o) => {
            const own = all.filter((x) => x.vals[i] === o.value);
            return { i, v: o.value, bad: own.filter((x) => !x.fits).length / own.length, n: s.options.length, start: o.value === s.start };
        })).sort((a, b) => a.bad - b.bad || a.n - b.n || b.start - a.start);
        if (ways[0].bad === 1) return null;
        hold(ways[0].i, ways[0].v);
    }
    // Настройка, от которой в этой сцене ничего не меняется (лысина под шляпой), — не её дело: видов не прибавляем
    for (let i = mine.length - 1; i >= 0; i--) {
        const first = new Map(all.filter((x) => x.vals[i] === mine[i].options[0].value).map((x) => [String(x.vals.filter((_, j) => j !== i)), x.text]));
        if (all.every((x) => first.get(String(x.vals.filter((_, j) => j !== i))) === x.text)) hold(i, mine[i].options[0].value);
    }
    if (!mine.length) return null;
    const list = [];
    const texts = [];
    const by = {};
    for (const x of all) {
        let n = texts.indexOf(x.text);
        if (n < 0) { n = texts.push(x.text) - 1; list.push(x.script); }
        by[x.vals.join(',')] = n;
    }
    return { sets: mine.map((s) => s.key), by, list };
}

// Сценарий вместе с длинными ветками: lists — шаги их файлов по порядку номеров (galleryScenes.putParts, но без правки на месте: шаги у видов
// общие)
const filled = (steps, lists) => (!lists.length ? steps : steps.map((x) => (x.k !== 'choice' || !Array.isArray(x.b) ? x
    : { ...x, b: x.b.map((v, k) => { const own = lists[x.far?.[k] - 1] || v; return Array.isArray(own) ? filled(own, lists) : own; }) })));

// Готовые сценарии видов (gallery.js, writeScripts: { files, steps, sounds, videos, parts? }) → отличия от основного: файлы, звуки и ролики,
// которых у него нет, — в хвост его же номеров. tailsOf(сценарий) — шаги его длинных веток: они лежат своими файлами, и отличия у каждого
// файла свои (tails: ветка → вид → отличия), а номера картинок общие. parts — картинки длинных веток у каждого вида. null — у какого-то вида
// другие слова или врезки или сценария не вышло
function pack(base, made, tailsOf = () => []) {
    const tails = tailsOf(base);
    const words = (x) => JSON.stringify([x.steps, ...tailsOf(x)].map(wordsOf));
    const mine = words(base);
    if (made.some((x) => !x || words(x) !== mine || !same([x.spines, x.l2ds], [base.spines, base.l2ds]))) return null;
    const more = { files: [], sounds: [], videos: [] };
    const placeIn = (kind, list) => {
        const own = base[kind] || [];
        const memo = new Map();
        return (n) => {
            if (!(n >= 0)) return n;
            if (!memo.has(n)) {
                let to = own.indexOf(list[n]);
                if (to < 0) { to = more[kind].indexOf(list[n]); if (to < 0) to = more[kind].push(list[n]) - 1; to += own.length; }
                memo.set(n, to);
            }
            return memo.get(n);
        };
    };
    const all = made.map((x) => {
        const file = placeIn('files', x.files), sound = placeIn('sounds', x.sounds || []), video = placeIn('videos', x.videos || []);
        const ours = (steps) => scenes.mapSteps(steps, (y) => (y.k === 'pic' ? { ...y, i: file(y.i) }
            : y.k === 'anim' ? { ...y, f: y.f.map(file), ...(y.s ? { s: y.s.map(([t, n, ...z]) => [t, sound(n), ...z]) } : {}) }
            : y.k === 'snd' ? { ...y, f: sound(y.f) }
            : y.k === 'vid' ? { ...y, v: y.v.map((v) => ({ ...v, i: video(v.i), ...(v.nx ? { nx: { ...v.nx, i: video(v.nx.i) } } : {}) })) } : y));
        const own = tailsOf(x);
        return { ops: diff(base.steps, ours(x.steps)), tails: tails.map((v, p) => diff(v, ours(own[p]))), parts: (x.parts || []).map((list) => list.map(file)) };
    });
    if (!all.some((x) => x.ops.length || x.tails.some((v) => v.length))) return null;
    return { ...Object.fromEntries(Object.entries(more).filter(([, x]) => x.length)), ops: all.map((x) => x.ops),
        ...(tails.length ? { parts: all.map((x) => x.parts), tails: tails.map((_, p) => all.map((x) => x.tails[p])) } : {}) };
}
// Сценарий с записанными видами (data.looks) → он же в виде picked (Map настройка → значение). Чего в picked нет или игра такого
// значения не знает — основной сценарий, как у сцены без видов. tail — файл длинной ветки ({ steps, ops? }): тогда шаги — её, в том же виде
function dress(data, picked, tail = null) {
    const { looks, ...base } = data;
    const n = looks && looks.by[looks.sets.map((s) => picked.get(s)).join(',')];
    const steps = tail ? tail.steps : base.steps;
    if (!looks || n === undefined) return { ...base, steps };
    const more = (kind) => (looks[kind] ? { [kind]: [...(base[kind] || []), ...looks[kind]] } : {});
    return { ...base, ...more('files'), ...more('sounds'), ...more('videos'), ...(looks.parts ? { parts: looks.parts[n] } : {}), steps: wear(steps, (tail || looks).ops?.[n]) };
}
// Место кадра в сцене: file — кадр любого вида → { frame — кадр вида picked на том же месте, stop — под которой по счёту остановкой он виден
// впервые } или null — в сцене его нет. Место — остановка, а не файл: frame бывает в этом виде и раньше, под другой репликой. tails — файлы
// длинных веток сцены: кадр бывает и в них, счёт остановок — вместе с ними
function whereIs(data, picked, file, tails = []) {
    if (!data.looks) return null;
    const whole = (v) => { const one = dress(data, v); return { ...one, steps: filled(one.steps, tails.map((x) => dress(data, v, x).steps)) }; };
    const mine = whole(picked);
    const spots = spotsOf(mine.steps);
    const others = function* () { yield whole(new Map()); for (const v of Object.keys(data.looks.by)) yield whole(new Map(data.looks.sets.map((s, i) => [s, v.split(',')[i]]))); };
    for (const one of [mine, ...others()]) {
        for (const [k, { i, at }] of spotsOf(one.steps)) if (one.files[i] === file) return { frame: mine.files[atSpot(spots, k)] || '', stop: at };
    }
    return null;
}

// Отпечаток шагов для «продолжить с места»: то же число, что считает плеер (frontend: sigOf(shapeOf(steps)), sceneRoute.js — там и правила
// про gone, again и длинные ветки; правится вместе, это сверяет sceneLooks.test.js). Берём его с основного сценария: у вида шагов с
// картинками бывает больше или меньше, и место, запомненное в другом виде, пропало бы
function sigOf(steps) {
    let moving = false;
    const shape = (list) => {
        const plain = new Set();
        const out = [];
        for (const s of list) {
            if (s.k === 'gone') { if (moving) out.push('pic'); continue; }
            if (s.k === 'pic' || s.k === 'anim') { moving = s.k === 'anim'; if (!s.again) out.push(s.k); continue; }
            if (s.k === 'join') { if (!plain.has(s.c)) out.push([s.k, s.c]); continue; }
            const far = (k) => s.far?.[k] !== undefined;
            if (s.k !== 'choice' || !Array.isArray(s.b)) { out.push(s.k); continue; }
            if (s.far && !s.b.some((x, k) => k !== s.i && !far(k) && Array.isArray(x) && x.some((y) => scenes.SHOWS.has(y.k)))) { plain.add(s.c); out.push(s.k); continue; }
            const at = moving;
            out.push([s.k, s.c, s.b.map((x, k) => { moving = at; return far(k) ? 'big' : Array.isArray(x) ? shape(x) : x; })]);
            moving = at;
        }
        return out;
    };
    let h = 0;
    for (const c of JSON.stringify(shape(asArray(steps)))) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
    return h;
}

// --- Какой вид показать
// Вид в адресе и в базе — «v6:3,s5:1»: порядок любой, часть настроек можно не называть, незнакомое молча пропускаем — игру пересобрали,
// настройка ушла, а запись осталась
function parse(text, settings) {
    const out = new Map();
    for (const part of String(text || '').slice(0, 200).split(',')) {
        const m = /^([vs]\d{1,5}):(-?\d{1,6})$/.exec(part.trim());
        const s = m && asArray(settings).find((x) => x.id === m[1]);
        if (s && s.options.some((o) => o.id === m[2])) out.set(m[1], m[2]);
    }
    return out;
}
const text = (picked) => [...picked].map(([k, v]) => `${k}:${v}`).join(',');
// settings — оглавления (index.looks.sets), chosen — запись человека, now — его последнее сохранение (sceneUnlock.nowOf) или null →
// [{ id, name, value, from, options }]; from — откуда вид: pick, save или start
function current(settings, chosen = '', now = null) {
    const mine = parse(chosen, settings);
    return asArray(settings).map((s) => {
        const saved = now ? String(s.id[0] === 'v' ? now.vr(numOf(s.id)) : Number(now.sw(numOf(s.id)))) : null;
        const [value, from] = mine.has(s.id) ? [mine.get(s.id), 'pick'] : saved !== null && s.options.some((o) => o.id === saved) ? [saved, 'save'] : [s.start, 'start'];
        return { id: s.id, name: s.name, value, from, options: s.options };
    });
}

module.exports = { find, detect, gameOf, everyLook, filled, pack, dress, whereIs, sigOf, atSpot, twinOf, wordsOf, diff, wear, spotsOf, parse, text, current, nameOf, titleOf };
