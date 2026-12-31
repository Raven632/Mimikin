// Кадровые анимации плагинов Drill_up (Drill_CoreOfActionSequence, Drill_LayerGif, Drill_MenuGif, Drill_TitleGif и другие) — по
// их параметрам в js/plugins.js, без запуска кода плагинов (их файлы читаем только как текст: шапку с папками ресурсов).
// Список кадров у Drill — параметр «资源-…» (массив имён файлов, имена могут повторяться: задержка, туда-обратно), а рядом с
// ним темп: «帧间隔» — сколько кадров игры (60 в секунду) держится одна картинка, по умолчанию 4; «帧间隔-明细表» — задержка
// каждой картинки отдельно (её нет — «帧间隔»); «是否倒放» — задом наперёд. У портретов ключи с приставкой: «资源-前视图» и
// «前视图帧间隔». Массив имён без темпа рядом (кнопки меню «按钮贴图序列», рамки окна, предзагрузка) — не анимация: так
// отличаем кадры от любых других списков файлов.
// Ядро последовательностей (Drill_CoreOfActionSequence, «动画序列-N», в v1.0 — «动作序列-N») хранит ещё состояния
// («状态元»: имя и список кадров), действия («动作元») и узлы («状态节点»): узел «顺序播放状态元» — состояния по порядку, с
// повторами (вступление, переходы, финал). Узел — одна анимация сцены целиком; узел, который весь лежит внутри другого
// (часть цепочки: «Lean, PageTurning» внутри «All»), — глава той цепочки, своей анимации не получает. Случайные узлы
// («随机播放…») порядка не имеют — их не собираем.
const fsp = require('fs').promises;
const path = require('path');
const { DELAY_MAX } = require('../utils/animTiming.js');
const { readAgain } = require('../utils/trouble.js');

const RES = /^资源-(.+)$/;
const SEQ_KEY = /^(?:动画序列|动作序列)-(\d+)$/;
const STATE_KEY = /^状态元-\d+$/;
const ACT_KEY = /^动作元-\d+$/;
const NODE_KEY = /^状态节点-\d+$/;
const TICK_MS = 1000 / 60;       // кадр игры
const DEPTH = 8;                 // вложенность параметров (JSON внутри JSON у Drill — до трёх-четырёх слоёв)
const LIST_MAX = 2000;           // показов в одном списке кадров: больше — не анимация, а мусор в параметрах
const CHAIN_MAX = 4000;          // показов в цепочке узла (у Ashen Crown самая длинная — 300)
const NEST_MAX = 4;              // вложенность узлов «顺序播放嵌套集合»

// Параметр Drill бывает JSON-строкой внутри JSON-строки: раскрываем, пока это JSON
const decode = (v, depth = 0) => {
    if (typeof v === 'string' && depth < DEPTH && /^\s*[[{"]/.test(v)) {
        try { return decode(JSON.parse(v), depth + 1); } catch { /* обычная строка */ }
    }
    return v;
};
const strings = (v) => {
    const x = decode(v);
    return Array.isArray(x) && x.length && x.length <= LIST_MAX && x.every((s) => typeof s === 'string') ? x : null;
};
const has = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);

// Список «资源-<stem>» в объекте obj: показы по порядку { names, ticks } (с повторами, задом наперёд — уже развёрнуто) или null,
// если рядом нет темпа. Числа — как их читает сам плагин: Number(«帧间隔» || 4), задержка картинки — Number(明细表[i]), где
// записи нет — «帧间隔»; меньше одного кадра игры картинка не стоит
function listOf(obj, stem, names) {
    const key = (suffix) => [`${stem}${suffix}`, suffix].find((k) => has(obj, k));
    const tempoKey = key('帧间隔');
    if (!tempoKey) return null;
    let iv = Number(decode(obj[tempoKey]) || 4);
    if (!Number.isFinite(iv)) iv = 4;
    const detailKey = key('帧间隔-明细表');
    const detail = detailKey ? decode(obj[detailKey]) : null;
    const tank = Array.isArray(detail) ? detail : [];
    const backKey = key('是否倒放');
    const back = !!backKey && String(decode(obj[backKey])).trim() === 'true';
    const n = names.length;
    const out = { names: [], ticks: [] };
    for (let j = 0; j < n; j++) {
        // Задом наперёд плагин берёт картинку с конца, а задержку — по номеру показанной картинки
        const i = back ? n - 1 - j : j;
        const name = String(names[i] ?? '').trim().replace(/\\/g, '/').replace(/^\.?\//, '');
        if (!name) continue;
        const d = i < tank.length ? Number(decode(tank[i])) : iv;
        out.names.push(name);
        out.ticks.push(Math.max(1, Math.round(Number.isFinite(d) ? d : iv)));
    }
    return out.names.length ? out : null;
}

// Все списки кадров включённых плагинов: [{ plugin, param, names, ticks, label? }]. param — ключ «资源-…» (по нему папка из шапки плагина)
function frameLists(plugins) {
    const out = [];
    const walk = (v, depth, plugin) => {
        v = decode(v);
        if (depth > DEPTH || !v || typeof v !== 'object') return;
        if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1, plugin); return; }
        for (const [k, x] of Object.entries(v)) {
            const m = RES.exec(k);
            const names = m && strings(x);
            const list = names && listOf(v, m[1], names);
            // Состояние и действие ядра последовательностей названы («状态元名称»: «Idle»): имя идёт в имя альбома
            const label = list && String(decode(v['状态元名称'] ?? v['动作元名称'] ?? '') ?? '').trim();
            if (list) out.push({ plugin, param: k, ...list, ...(label ? { label } : {}) });
            else if (!names) walk(x, depth + 1, plugin);
        }
    };
    for (const p of plugins || []) if (p && p.status === true && p.parameters) walk(p.parameters, 0, String(p.name || ''));
    return out;
}

// Последовательности ядра: Map(номер → { label, plugin, def, states: Map(имя → список), acts: Map, nodes: Map(имя → { type, states, nodes }) })
function sequences(plugins) {
    const out = new Map();
    for (const p of plugins || []) {
        if (!p || p.status !== true || !p.parameters || typeof p.parameters !== 'object') continue;
        for (const [k, v] of Object.entries(p.parameters)) {
            const m = SEQ_KEY.exec(k);
            const s = m && decode(v);
            if (!s || typeof s !== 'object' || Array.isArray(s) || out.has(Number(m[1]))) continue;
            const seq = { id: Number(m[1]), plugin: String(p.name || ''), label: String(decode(s['标签']) || ''), def: (strings(s['默认的状态元集合']) || []).map(String), states: new Map(), acts: new Map(), nodes: new Map() };
            for (const [sk, sv] of Object.entries(s)) {
                const x = decode(sv);
                if (!x || typeof x !== 'object' || Array.isArray(x)) continue;
                if (STATE_KEY.test(sk) || ACT_KEY.test(sk)) {
                    const state = STATE_KEY.test(sk);
                    const name = String(decode(x[state ? '状态元名称' : '动作元名称']) ?? '').trim();
                    const names = strings(x[state ? '资源-状态元' : '资源-动作元']);
                    const list = name && names && listOf(x, state ? '状态元' : '动作元', names);
                    const into = state ? seq.states : seq.acts;
                    if (list && !into.has(name)) into.set(name, list);
                } else if (NODE_KEY.test(sk)) {
                    const name = String(decode(x['节点名称']) ?? '').trim();
                    if (!name || seq.nodes.has(name)) continue;
                    seq.nodes.set(name, { type: String(decode(x['播放方式']) || '随机播放状态元'), states: (strings(x['顺序播放状态元']) || []).map(String), nodes: (strings(x['顺序播放嵌套集合']) || []).map(String) });
                }
            }
            out.set(seq.id, seq);
        }
    }
    return out;
}

// Состояния узла по порядку (вложенные узлы раскрыты) или null — узел случайный, пустой или ссылается на несуществующее
function nodeStates(seq, name, depth = 0) {
    const node = seq.nodes.get(name);
    if (!node || depth > NEST_MAX) return null;
    let out = null;
    if (node.type === '顺序播放状态元') out = node.states.filter(Boolean);
    else if (node.type === '顺序播放嵌套集合') {
        out = [];
        for (const n of node.nodes) {
            const x = nodeStates(seq, n, depth + 1);
            if (!x) return null;
            out.push(...x);
        }
    }
    return out && out.length && out.every((s) => seq.states.has(s)) ? out : null;
}

// Показы цепочки: кадры состояний подряд, с их задержками
function chainOf(seq, states) {
    const out = { names: [], ticks: [] };
    for (const s of states) {
        const l = seq.states.get(s);
        out.names.push(...l.names);
        out.ticks.push(...l.ticks);
        if (out.names.length > CHAIN_MAX) return null;
    }
    return out;
}

// Узлы-сцены: [{ seq, node, states, names, ticks }]. Подряд идущие повторы одного состояния считаем одним (сравнение
// «внутри»): узел, чья цепочка — кусок цепочки длиннее, — её глава; узел из одного состояния (сколько бы раз подряд) — это
// само состояние, у него свой альбом
function chains(seqs) {
    const out = [];
    const runs = (list) => list.filter((s, i) => i === 0 || s !== list[i - 1]);
    const inside = (x, y) => {
        if (x.length > y.length) return false;
        for (let i = 0; i + x.length <= y.length; i++) if (x.every((s, k) => s === y[i + k])) return true;
        return false;
    };
    for (const seq of seqs.values()) {
        const nodes = [...seq.nodes.keys()].map((name) => ({ name, states: nodeStates(seq, name) })).filter((x) => x.states);
        for (const x of nodes) x.runs = runs(x.states);
        for (const x of nodes) {
            if (x.runs.length < 2) continue;
            if (nodes.some((y) => y !== x && y.states.length > x.states.length && inside(x.runs, y.runs))) continue;
            const c = chainOf(seq, x.states);
            if (c) out.push({ seq, node: x.name, states: x.states, ...c });
        }
    }
    return out;
}

// Папки ресурсов из шапки плагина (только текст): «@param 资源-GIF … @dir img/Map__layer_gif/» — имя параметра → папка
// (без «img/» в начале не бывает; косая в конце снята). Структуры («~struct~…») — те же строки, их параметры попадают сюда же
function headerDirs(text) {
    const out = new Map();
    let param = null;
    for (const line of String(text || '').split(/\r?\n/)) {
        const p = /@param\s+(.+?)\s*$/.exec(line);
        if (p) { param = p[1]; continue; }
        const d = /@dir\s+(\S+)/.exec(line);
        if (d && param && !out.has(param)) out.set(param, d[1].replace(/\\/g, '/').replace(/\/+$/, ''));
        if (/^\s*\*\/|~struct~/.test(line)) param = null;
    }
    return out;
}
// Шапки плагинов, у которых нашлись списки: Map(имя плагина → Map(параметр → папка)). Файла нет — пустая карта
async function pluginDirs(root, names) {
    const out = new Map();
    for (const name of new Set(names)) {
        if (!/^[\w.\- ]+$/u.test(name)) { out.set(name, new Map()); continue; }
        const text = await readAgain(`js/plugins/${name}.js`, () => fsp.readFile(path.join(root, 'js', 'plugins', `${name}.js`), 'utf8')).catch(() => '');
        // Шапка — в начале файла: дальше код, его не читаем
        out.set(name, headerDirs(text.slice(0, 400000)));
    }
    return out;
}

// Имена → файлы. rels — пути картинок игры («img/…»). Ищем папку, где есть все имена списка: сначала папку из шапки
// плагина, потом любую (имя бывает с подпапкой: «H1/1»). Регистр не важен. Не нашлась — null
function resolver(rels) {
    const byKey = new Map();      // «img/папка/имя» без расширения, нижний регистр → путь
    const byBase = new Map();     // последняя часть имени → ключи
    for (const rel of rels) {
        const key = rel.replace(/\.[^./]+$/, '').toLowerCase();
        if (byKey.has(key)) continue;
        byKey.set(key, rel);
        const b = key.slice(key.lastIndexOf('/') + 1);
        if (!byBase.has(b)) byBase.set(b, []);
        byBase.get(b).push(key);
    }
    return (names, dir = null) => {
        const low = names.map((n) => String(n).toLowerCase().replace(/\.(png|rpgmvp|png_|jpe?g|webp|gif)$/, ''));
        const all = (d) => low.every((n) => byKey.has(`${d}/${n}`));
        let pick = dir && all(dir.toLowerCase()) ? dir.toLowerCase() : null;
        if (!pick) {
            const first = low[0];
            const dirs = (byBase.get(first.slice(first.lastIndexOf('/') + 1)) || []).filter((k) => k.endsWith(`/${first}`)).map((k) => k.slice(0, -first.length - 1)).sort();
            pick = dirs.find(all) || null;
        }
        return pick ? low.map((n) => byKey.get(`${pick}/${n}`)) : null;
    };
}

// Темп альбома по показам: files — кадры без повторов в порядке первого показа, seq — порядок с повторами (если не 0,1,2…),
// delays — мс на показ (если не все равны; не дольше, чем примет «Избранное»), fps — средний (для старых клиентов и избранного)
function timing(rels, ticks) {
    const files = [];
    const at = new Map();
    const seq = [];
    for (const r of rels) {
        if (!at.has(r)) { at.set(r, files.length); files.push(r); }
        seq.push(at.get(r));
    }
    const ms = ticks.map((t) => Math.min(DELAY_MAX, Math.max(1, Math.round(t * TICK_MS))));
    const total = ticks.reduce((a, b) => a + b, 0) * TICK_MS;
    const fps = Math.max(0.1, Math.round((10000 * seq.length) / total) / 10);
    return { files, fps, ...(seq.every((x, i) => x === i) ? {} : { seq }), ...(ms.every((x) => x === ms[0]) ? {} : { delays: ms }) };
}

// Имя альбома: общее начало имён кадров без хвоста из цифр и разделителей («ActB-c-Monk_p01Lean_0…3» → «…_p01Lean»); короче
// двух знаков — имя первого кадра
function stemOf(rels) {
    const names = rels.map((r) => path.posix.basename(r).replace(/\.[^.]+$/, ''));
    let pre = names[0];
    for (const n of names) while (!n.startsWith(pre)) pre = pre.slice(0, -1);
    // Хвост из цифр и разделителей, и одна буква за разделителем («…Monk_p» у цепочки из «…Monk_p01…», «…Monk_p10…»)
    pre = pre.replace(/[\d_\-\s.(@]+$/, '').replace(/[_\-\s.]+[a-z]$/i, '').replace(/[\d_\-\s.(@]+$/, '');
    return pre.length >= 2 ? pre : names[0];
}

// Всё, что галерее нужно от Drill: { lists: [{ key, rels, ticks }] — альбомы-анимации (списки и цепочки узлов, без двойников),
// seqs (для сцен: последовательности с путями кадров), dialog (Drill_DialogSingleSprite: номер → путь картинки) }.
// plugins — записи plugins.js (pluginEntries), rels — картинки игры
async function plan(root, plugins, rels) {
    const lists = frameLists(plugins);
    const seqs = sequences(plugins);
    const found = chains(seqs);
    const dialogRaw = [];
    for (const p of plugins || []) {
        if (!p || p.status !== true || !p.parameters || typeof p.parameters !== 'object') continue;
        for (const [k, v] of Object.entries(p.parameters)) {
            const m = /^对话图-(\d+)$/.exec(k);
            const name = m && typeof decode(v) === 'string' ? String(decode(v)).trim() : '';
            if (name) dialogRaw.push({ plugin: String(p.name || ''), n: Number(m[1]), name });
        }
    }
    if (!lists.length && !seqs.size && !dialogRaw.length) return null;
    const dirs = await pluginDirs(root, [...lists.map((l) => l.plugin), ...[...seqs.values()].map((s) => s.plugin), ...dialogRaw.map((d) => d.plugin)]);
    const find = resolver(rels);
    const dirOf = (plugin, param) => dirs.get(plugin)?.get(param) || null;
    const out = { lists: [], seqs: new Map(), dialog: new Map() };
    const seen = new Map();
    const keys = new Set();
    // label — имя узла или состояния: альбом «SceneA (All)»; без него — общее начало имён кадров. Список из тех же файлов, что
    // уже есть (тот же коридор в двух слоях-GIF, один с повторами кадров, другой без), — тот же альбом: остаётся более длинный
    // список, с его порядком и задержками
    const add = (rels, ticks, label) => {
        if (!rels || new Set(rels).size < 2) return;
        const sig = [...new Set(rels)].sort().join('|');
        const was = seen.get(sig);
        if (was && was.rels.length >= rels.length) return;
        if (was) keys.delete(was.key);
        const stem = stemOf([...new Set(rels)]);
        let key = `${path.posix.dirname(rels[0])}/${label ? `${stem} (${label.replace(/\//g, '∕')})` : stem}`;
        for (let k = 2; keys.has(key); k++) key = `${key.replace(/#\d+$/, '')}#${k}`;
        keys.add(key);
        const l = { key, rels, ticks };
        if (was) out.lists[out.lists.indexOf(was)] = l;
        else out.lists.push(l);
        seen.set(sig, l);
    };
    // Цепочки — первыми: у сцены целиком и её первого состояния одна первая картинка, и цепочка встаёт в списке раньше частей
    for (const c of found) {
        const rels = find(c.names, dirOf(c.seq.plugin, '资源-状态元'));
        if (rels) add(rels, c.ticks, c.node);
    }
    for (const l of lists) add(find(l.names, dirOf(l.plugin, l.param)), l.ticks, l.label);
    // Для сцен: пути кадров состояний и действий
    for (const seq of seqs.values()) {
        const dir = dirOf(seq.plugin, '资源-状态元');
        const map = (src) => new Map([...src].map(([n, l]) => [n, { rels: find(l.names, dir), ticks: l.ticks }]).filter(([, x]) => x.rels));
        const nodes = new Map([...seq.nodes.keys()].map((n) => [n, nodeStates(seq, n)]).filter(([, x]) => x));
        out.seqs.set(seq.id, { def: seq.def, states: map(seq.states), acts: map(seq.acts), nodes });
    }
    for (const d of dialogRaw) {
        const rels1 = find([d.name], dirOf(d.plugin, `对话图-${d.n}`));
        if (rels1) out.dialog.set(d.n, rels1[0]);
    }
    return out;
}

// Имя картинки сцены для файла вне img/pictures: движок ищет картинку «img/pictures/<имя>», поэтому «../Special__actionSeq/X»
// и есть путь к «img/Special__actionSeq/X» — так его и пишем (сцены и склейки берут файл по этому имени)
const picName = (rel) => `../${rel.slice('img/'.length).replace(/\.[^./]+$/, '')}`;

// Данные для разбора сцен (galleryScenes, команды «>图片动画序列» и «>简易对话图»): последовательности с именами картинок кадров
// (picName) и картинки диалога. files — какие файлы так названы: сборка кладёт их в словарь имён картинок сцены
function sceneData(drill) {
    if (!drill || (!drill.seqs.size && !drill.dialog.size)) return null;
    const files = new Set();
    const named = (x) => { for (const r of x.rels) files.add(r); return { names: x.rels.map(picName), ticks: x.ticks }; };
    const seqs = new Map();
    for (const [id, s] of drill.seqs) {
        seqs.set(id, { def: s.def, nodes: s.nodes, states: new Map([...s.states].map(([n, x]) => [n, named(x)])), acts: new Map([...s.acts].map(([n, x]) => [n, named(x)])) });
    }
    const dialog = new Map([...drill.dialog].map(([n, rel]) => { files.add(rel); return [n, picName(rel)]; }));
    return { seqs, dialog, files: [...files] };
}

module.exports = { frameLists, sequences, chains, nodeStates, headerDirs, resolver, timing, stemOf, plan, picName, sceneData, TICK_MS };
