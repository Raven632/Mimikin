'use strict';
// Текст игры вне data/*.json — файлы, которые читают плагины ExternMessage, DialogFromCSVwithPic, KNS_CsvReader и TS_ADVsystem.
// Каждый формат: parse(buf, opts) → { slots, windows, write(map) }. slot — строка, которую
// игра показывает (text), и её место в файле; windows — окна сообщения (как их построит плагин): { name: номер слота | null,
// lines: [номера слотов] }. write(Map(номер → перевод)) — тот же файл, где заменены только эти места: ключи, коды, столбцы
// других языков, переводы строк и BOM — как были. Разбор каждого формата — как у самого плагина (его парсер, его странности).
// Здесь — без диска и сети: какие файлы и чьи (по плагинам игры) — services/translate.js, externOf
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const hasBom = (buf) => buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
// Кавычки " в переводе — «типографские»: парсеры плагинов кавычки не экранируют (ExternMessage на «\"» зацикливается)
const curly = (s) => { let n = 0; return String(s).replace(/"/g, () => (n++ % 2 ? '\u201d' : '\u201c')); };
const oneLine = (s) => String(s).replace(/\r?\n/g, ' ');
const LETTER = /[\p{L}\p{N}]/u;

function decodeText(buf, label) {
    if (hasBom(buf)) return buf.subarray(3).toString('utf8');
    try { return new TextDecoder(String(label || 'utf-8').trim().toLowerCase()).decode(buf); } catch { return buf.toString('utf8'); }
}
// Файл с заменой: всегда UTF-8 с BOM. Браузер смотрит на BOM раньше, чем на кодировку из overrideMimeType плагина
// (ExternMessage просит shift_jis — в нём нет «ä», а кириллица — не вся)
const encodeOut = (text, hadBom, utf8) => (hadBom || !utf8 ? Buffer.concat([UTF8_BOM, Buffer.from(text, 'utf8')]) : Buffer.from(text, 'utf8'));

// Замены внутри строки по местам [b, e) — одним проходом (у sheet.csv Pinemoor 6 МБ и 28 тыс. мест)
function splice(text, edits) {
    const parts = [];
    let at = 0;
    for (const { b, e, to } of [...edits].sort((x, y) => x.b - y.b)) { if (b < at) continue; parts.push(text.slice(at, b), to); at = e; }
    parts.push(text.slice(at));
    return parts.join('');
}

// ---------------------------------------------------------------- ExternMessage (Baizan): data/ExternMessage.csv
// CsvImportor плагина: «,» — ячейка, «\n» — строка, «"» прыгает к следующей «"» без «\» перед ней; «""» не снимает
function externCells(norm) {
    const rows = [];
    let cur = [];
    let begin = 0;
    const push = (e) => { const q = norm[begin] === '"'; cur.push({ b: begin, e, q, v: q ? norm.substr(begin + 1, e - begin - 2) : norm.slice(begin, e) }); begin = e + 1; };
    let i;
    for (i = 0; i < norm.length; i++) {
        const c = norm[i];
        if (c === ',') push(i);
        else if (c === '"') { let j = i + 1; for (; ;) { j = norm.indexOf('"', j); if (j < 0 || norm[j - 1] !== '\\') break; j++; } if (j < 0) { i = norm.length; break; } i = j; }
        else if (c === '\n') { push(i); rows.push(cur); cur = []; }
    }
    if (i !== begin || cur.length) { push(norm.length); rows.push(cur); }
    return rows;
}
const EM_WIN = /:(?:name|face|event|bg|layout)\[|:(?:page|fadeout|fadein)(?![A-Za-z])/;
const EM_LEAD = /^(?:[\s\u200b]*(?:\\M\[[^\]\n]*\]|:(?:name|face|event|bg|layout)\[[^\]\n]*\]|:(?:page|fadeout|fadein)(?![A-Za-z])))*[\s\u200b]*/;
function parseExtern(buf, { encoding = 'shift_jis', column = 1, lineMax = 4 } = {}) {
    const bom = hasBom(buf);
    const text = decodeText(buf, encoding);
    // Плагин читает без «\r»: разбираем так же, а места пишем в исходник (at) — концы строк, и вперемешку, как были
    const at = new Int32Array(text.length + 1);
    let norm = '';
    {
        let n = 0;
        for (let i = 0; i < text.length; i++) if (!(text[i] === '\r' && text[i + 1] === '\n')) at[n++] = i;
        at[n] = text.length;
        norm = text.replace(/\r\n/g, '\n');
    }
    const rows = externCells(norm);
    const map = new Map();
    for (const r of rows) if (r[0] && r[0].v !== '') map.set(r[0].v, r);
    const cellOf = (r) => r[(r.length - 1 <= column ? 1 : column)];
    const valueOf = (k) => { const r = map.get(k); const c = r && cellOf(r); return c ? c.v : undefined; };
    // «\M[k]»: что даёт ссылка (с цепочкой) — окно (коды окна) и/или видимый текст
    const kinds = new Map();
    const refKind = (k, depth = 0) => {
        if (kinds.has(k)) return kinds.get(k);
        const v = valueOf(k);
        if (v === undefined || depth > 8) return { win: false, text: false };
        kinds.set(k, { win: false, text: false });   // цикл ссылок — пока «ничего»
        let win = EM_WIN.test(v);
        let txt = false;
        for (const l of v.split('\n')) {
            const rest = l.replace(/\\M\[([^\]\n]*)\]/g, (all, kk) => { const r = refKind(kk, depth + 1); win ||= r.win; txt ||= r.text; return ''; })
                .replace(/:(?:name|face|event|bg|layout)\[[^\]\n]*\]|:(?:page|fadeout|fadein|script\[immediate\]|script|end)(?![A-Za-z])/g, '');
            if (rest.trim()) txt = true;
        }
        kinds.set(k, { win, text: txt });
        return { win, text: txt };
    };
    const slots = [];
    const windows = [];
    for (const [key, r] of map) {
        const cell = cellOf(r);
        if (!cell) continue;
        // Номер ячейки в строке таблицы плагина ($externMessage._map[ключ] — строка без ключа): cells
        cell.col = (r.length - 1 <= column ? 1 : column) - 1;
        let at = cell.b + (cell.q ? 1 : 0);
        let win = null;
        let name = null;
        let inScript = false;
        const close = () => { if (win && win.lines.length) windows.push(win); win = null; };
        for (const line of cell.v.split('\n')) {
            const lineAt = at;
            at += line.length + 1;
            if (inScript) { if (line === ':end') inScript = false; continue; }
            if (line === ':script' || line === ':script[immediate]') { inScript = true; continue; }
            const lead = EM_LEAD.exec(line)[0];
            const tail = line.slice(lead.length);
            let brk = EM_WIN.test(lead);
            let refText = false;
            lead.replace(/\\M\[([^\]\n]*)\]/g, (all, k) => { const x = refKind(k); brk ||= x.win; refText ||= x.text; return ''; });
            const nm = /:name\[([^\]\n]*)\]/.exec(lead);
            if (nm) {
                // Имя — первая часть до «,» (дальше — лицо). Имя-ключ другой строки и «\,» (рассказчик) — не текст
                const raw = nm[1].split(',')[0];
                const t = raw.trim();
                name = null;
                if (t && !t.includes('\\') && LETTER.test(t) && !map.has(t)) {
                    const b = lineAt + nm.index + 6 + raw.indexOf(t);
                    name = slots.push({ b, e: b + t.length, text: t, kind: 'speaker', key, cell }) - 1;
                }
            }
            if (brk) close();
            // Видимый текст не только хвост: ссылка с текстом или коды внутри строки — строку не трогаем, окно рвём
            if (refText || /\\M\[|:(?:name|face|event|bg|layout)\[|:(?:page|fadeout|fadein)(?![A-Za-z])/.test(tail)) { close(); continue; }
            if (!tail.trim()) continue;
            if (!win || win.lines.length >= lineMax) { close(); win = { name, lines: [], key }; }
            const b = lineAt + lead.length;
            win.lines.push(slots.push({ b, e: b + tail.length, text: tail, kind: 'line', key, cell }) - 1);
        }
        close();
    }
    // Правка по переводу — по ячейкам: ячейка → [{ s, to }], to — как место ляжет в файл. Её же читают write (файл) и cells (значение
    // ячейки, что плагин держит в памяти): по ходу игры перевод уходит в его таблицу тем же текстом, каким лёг бы в файл
    const plan = (tr) => {
        const byCell = new Map();
        for (const [i, to] of tr) { const s = slots[i]; if (!s || to === s.text) continue; if (!byCell.has(s.cell)) byCell.set(s.cell, []); byCell.get(s.cell).push(s.kind === 'speaker' ? { s, to: curly(oneLine(to)).replace(/,/g, '\u201a').replace(/\[/g, '(').replace(/\]/g, ')') } : { s, to: curly(oneLine(to)) }); }
        for (const [cell, list] of byCell) {
            // «\» вплотную к закрывающей кавычке — плагин искал бы кавычку дальше
            const end = cell.e - (cell.q ? 1 : 0);
            for (const x of list) if (x.s.e === end && x.to.endsWith('\\')) x.to += ' ';
        }
        return byCell;
    };
    // Ячейка после правки — как её прочтёт CsvImportor (без кавычек вокруг, концы строк — «\n»)
    const after = (cell, list) => {
        const inner = cell.b + (cell.q ? 1 : 0);
        return splice(cell.v, list.map(({ s, to }) => ({ b: s.b - inner, e: s.e - inner, to })));
    };
    const write = (tr) => {
        const byCell = plan(tr);
        if (!byCell.size) return Buffer.from(buf);
        const edits = [];
        for (const [cell, list] of byCell) {
            // Ячейка без кавычек, а в переводе «,» — в кавычки (переводы строк ячейки — её собственные, как были)
            const quote = !cell.q && /[,\n"]/.test(after(cell, list));
            // Конец места — сразу за его последним знаком: «\r» перед «\n» остаётся за ним
            const tail = (e) => at[e - 1] + 1;
            if (quote) edits.push({ b: at[cell.b], e: at[cell.b], to: '"' });
            for (const { s, to } of list) edits.push({ b: at[s.b], e: tail(s.e), to });
            if (quote) edits.push({ b: tail(cell.e), e: tail(cell.e), to: '"' });
        }
        return encodeOut(splice(text, edits), bom, false);
    };
    // Те же правки — ячейками таблицы плагина ($externMessage._map[path][col] = value): игра, что уже идёт, видит перевод без перезапуска
    const cells = (tr) => [...plan(tr)].map(([cell, list]) => ({ path: list[0].s.key, col: cell.col, value: after(cell, list) }));
    return { format: 'ExternMessage', slots, windows, write, cells, valueOf, keys: map };
}

// ---------------------------------------------------------------- DialogFromCSVwithPic: data/<csvFile>, запись — 4 строки
// Плагин: split(/\r?\n/), запись с каждой 4-й строки, ячейки — split(',') и trim; имя — [1] первой строки, текст — [2] четырёх
function parseDialog(buf) {
    const bom = hasBom(buf);
    const text = bom ? buf.subarray(3).toString('utf8') : buf.toString('utf8');
    const parts = text.split(/(\r?\n)/);
    const lines = parts.filter((x, i) => i % 2 === 0);
    const eols = parts.filter((x, i) => i % 2 === 1);
    const cellAt = (li, ci) => {
        const cells = (lines[li] ?? '').split(',');
        if (ci >= cells.length) return null;
        const b = cells.slice(0, ci).reduce((n, c) => n + c.length + 1, 0);
        const raw = cells[ci];
        const lead = raw.length - raw.trimStart().length;
        const t = raw.trim();
        return { li, b: b + lead, e: b + lead + t.length, text: t };
    };
    const byId = new Map();
    for (let i = 0; i < lines.length; i += 4) {
        if (lines[i].trim() === '') continue;
        const id = lines[i].split(',')[0].trim();
        if (id) byId.set(id, i);       // повтор номера — последняя запись (Map.set плагина)
    }
    const slots = [];
    const windows = [];
    for (const [id, i] of byId) {
        let name = null;
        const n = cellAt(i, 1);
        if (n && n.text) {
            // Коды перед именем («\px[114]Emily») — как были
            const lead = /^(?:\\[A-Za-z]+\[[^\]]*\]|\\[A-Za-z{}])*/.exec(n.text)[0];
            const t = n.text.slice(lead.length);
            if (t && LETTER.test(t)) name = slots.push({ li: i, b: n.b + lead.length, e: n.e, text: t, kind: 'speaker', id }) - 1;
        }
        const win = { name, lines: [], id };
        for (let k = 0; k < 4 && i + k < lines.length; k++) {
            const c = cellAt(i + k, 2);
            if (c && c.text) win.lines.push(slots.push({ ...c, kind: 'line', id }) - 1);
        }
        if (win.lines.length) windows.push(win);
    }
    const write = (tr) => {
        const byLine = new Map();
        // «,» плагин режет как столбец, перевод строки — как запись: в переводе — «‚» (U+201A) и пробел
        for (const [i, to] of tr) { const s = slots[i]; if (!s || to === s.text) continue; if (!byLine.has(s.li)) byLine.set(s.li, []); byLine.get(s.li).push({ b: s.b, e: s.e, to: curly(oneLine(to)).replace(/,/g, '\u201a') }); }
        if (!byLine.size) return Buffer.from(buf);
        const out = lines.map((l, li) => (byLine.has(li) ? splice(l, byLine.get(li)) : l));
        return encodeOut(out.map((l, k) => l + (eols[k] ?? '')).join(''), bom, true);
    };
    return { format: 'DialogFromCSVwithPic', slots, windows, write };
}

// ---------------------------------------------------------------- KNS_CsvReader (+ Csv.js MEO): csv/*.csv, столбец языка
// Csv.js: «\r» снимает LoadFileUTF8Escaped; кавычка в начале ячейки открывает, «"» перед «,»/«\n» закрывает, «""» — «"»;
// последняя строка файла (после последнего «\n») отбрасывается. Разбираем текст без «\r», места — в исходнике (idx)
function csvJs(s) {
    const rows = [[]];
    let entry = '';
    let lock = false;
    let quoted = false;
    let start = 0;
    let vb = -1;
    let ve = -1;
    for (let i = 0; i < s.length + 1; i++) {
        const ch = s[i];
        if (ch === undefined) { rows.pop(); break; }
        if (lock && ch === '"' && (s[i + 1] === ',' || s[i + 1] === '\n')) { lock = false; continue; }
        else if (!lock && entry === '' && ch === '"') { lock = true; quoted = true; continue; }
        if (!lock && (ch === ',' || (ch === '"' && s[i + 1] === ',') || ch === '\n')) {
            rows[rows.length - 1].push({ v: entry, b: start, e: i, q: quoted, vb, ve });
            entry = ''; quoted = false; start = i + 1; vb = -1;
            if (ch === '\n') rows.push([]);
        } else {
            if (vb < 0) vb = i;
            if (ch === '"' && s[i + 1] === '"') i++;
            entry += ch;
            ve = i + 1;
        }
    }
    return rows;
}
// Какие ячейки — текст: файл → (строка → номера ячеек) при языке lang. Раскладка — из таблицы databases плагина
// (translate(csv, start, index, pad) = csv[start + index + pad * lang])
const KNS_FILES = {
    sheet: { key: /^\$text\d+$/, cols: (l) => [2 + l], kind: 'line' },
    commonSheet: { key: /^\$text\d+$/, cols: (l) => [2 + l], kind: 'line' },
    logsheet: { key: /./, cols: (l) => [1 + l], kind: 'var' },
    DB_Item: { key: /\$id=\d+/, cols: (l) => [2 + 2 * l, 3 + 2 * l], kind: 'db' },
    DB_Weapon: { key: /\$id=\d+/, cols: (l) => [2 + 2 * l, 3 + 2 * l], kind: 'db' },
    DB_Armor: { key: /\$id=\d+/, cols: (l) => [2 + 2 * l, 3 + 2 * l], kind: 'db' },
    DB_Skill: { key: /\$id=\d+/, cols: (l) => [2 + 2 * l, 3 + 2 * l], kind: 'db' },
    DB_Actor: { key: /\$id=\d+/, cols: (l) => [1 + 3 * l, 2 + 3 * l, 3 + 3 * l], kind: 'db' },
    DB_Class: { key: /\$id=\d+/, cols: (l) => [2 + l], kind: 'db' },
    DB_State: { key: /\$id=\d+/, cols: (l) => [1 + l], kind: 'db' },
    DB_Enemy: { key: /\$id=\d+/, cols: (l) => [1 + l], kind: 'db' },
    DB_Variable: { key: /\$id=\d+/, cols: (l) => [1 + l], kind: 'db' },
};
function parseKns(buf, { file, lang = 0 } = {}) {
    const spec = KNS_FILES[file];
    const bom = hasBom(buf);
    const orig = bom ? buf.subarray(3).toString('utf8') : buf.toString('utf8');
    // Место в исходнике по месту в тексте без «\r» — числами подряд (у sheet.csv Pinemoor 6 млн знаков). Только для разбора: замыкания
    // write и cells его не видят, и разбор, что живёт в памяти, пока игра идёт (externDoc), его не держит
    const idx = new Int32Array(orig.length + 1);
    let n = 0;
    for (let i = 0; i < orig.length; i++) if (orig.charCodeAt(i) !== 13) idx[n++] = i;
    idx[n] = orig.length;
    const s = orig.indexOf('\r') < 0 ? orig : orig.replace(/\r/g, '');
    const rows = csvJs(s);
    const slots = [];
    const windows = [];
    let map = '';
    let ev = '';
    let page = '';
    let common = '';
    // Где строку реплик держит сам плагин: $csvSheets[карта][событие][страница][строка] (onLoadSheet), $csvCommons[общее][строка]
    // (onLoadCommons) — номера так, как их берут его регулярки (без якорей, в его порядке проверок; «$map02» — «02»). Повтор того же
    // места — последняя строка (плагин её перезаписывает): last — место → номер строки; у ячейки текста — её место и номер строки
    // (строки файла целиком не держим: разбор живёт в памяти, пока игра идёт, — externDoc)
    const pin = { map: -1, ev: -1, page: -1, common: null };
    const last = new Map();
    const placeOf = (k) => {
        let m;
        if (file === 'sheet' && k.length) {
            if ((m = /\$map(\d+)/.exec(k))) pin.map = m[1];
            else if ((m = /\$event(\d+)/.exec(k))) pin.ev = m[1];
            else if ((m = /\$page(\d+)/.exec(k))) pin.page = m[1];
            else if ((m = /\$text(\d+)/.exec(k)) && pin.map !== -1 && pin.ev !== -1 && pin.page !== -1) return [pin.map, pin.ev, pin.page, m[1]];
        } else if (file === 'commonSheet') {
            if ((m = /\$common(\d+)/.exec(k))) pin.common = m[1];
            else if ((m = /\$text(\d+)/.exec(k)) && pin.common !== null) return [pin.common, m[1]];
        }
        return null;
    };
    for (const [ri, r] of rows.entries()) {
        const k = r[0]?.v || '';
        if (/^\$map\d+/.test(k)) map = k; else if (/^\$event\d+/.test(k)) ev = k; else if (/^\$page\d+/.test(k)) page = k; else if (/^\$common\d+/.test(k)) common = k;
        const pl = placeOf(k);
        if (pl) last.set(pl.join('.'), ri);
        if (!spec || !spec.key.test(k)) continue;
        for (const ci of spec.cols(lang)) {
            const c = r[ci];
            if (!c || c.vb < 0 || !c.v.trim()) continue;
            c.place = pl;
            c.row = ri;
            c.col = ci;
            // Края значения в исходнике — для write (сама таблица мест idx после разбора не нужна)
            c.ob = idx[c.vb];
            c.oe = idx[c.ve];
            // Строки ячейки: «/» в конце строки — перенос (плагин снимает «/\n»); «""» в ячейке — одна кавычка: такую ячейку
            // по строкам не делим (места в исходнике и в значении разошлись бы) — она одним слотом
            const where = file === 'sheet' ? `${map}.${ev}.${page}.${k}` : file === 'commonSheet' ? `${common}.${k}` : k;
            const win = { name: null, lines: [], where, cell: c };
            const rawCell = s.slice(c.vb, c.ve);
            if (rawCell !== c.v || spec.kind !== 'line') {
                win.lines.push(slots.push({ b: idx[c.vb], e: idx[c.ve], text: c.v.replace(/\/\n/g, '\n'), kind: spec.kind, cell: c, whole: true }) - 1);
            } else {
                let p = c.vb;
                for (const line of c.v.split('\n')) {
                    const slash = line.endsWith('/') && p + line.length < c.ve ? 1 : 0;
                    const t = line.slice(0, line.length - slash);
                    // lb, le — место в значении ячейки (cells)
                    if (t.trim()) win.lines.push(slots.push({ b: idx[p], e: idx[p + t.length], lb: p - c.vb, le: p - c.vb + t.length, text: t, kind: 'line', cell: c }) - 1);
                    p += line.length + 1;
                }
            }
            if (win.lines.length) windows.push(win);
        }
    }
    // Правка по переводу: [{ sl, v, quote }] — v — текст места, каким его прочтёт Csv.js; quote — ячейку без кавычек взять в кавычки.
    // Её же читают write (файл) и cells (значение ячейки в памяти плагина)
    const plan = (tr) => {
        const out = [];
        for (const [i, to] of tr) {
            const sl = slots[i];
            if (!sl || to === sl.text) continue;
            let v = sl.whole ? curly(to).replace(/\r?\n/g, '/\n') : curly(oneLine(to));
            let quote = false;
            // Ячейка без кавычек, а в переводе «,» или перевод строки — ячейку в кавычки (Csv.js откроет их в начале ячейки)
            if (!sl.cell.q && /[,\n]/.test(v)) {
                if (sl.whole || (sl.cell.ob === sl.b && sl.cell.oe === sl.e)) quote = true;
                else v = v.replace(/,/g, '\u201a');
            }
            out.push({ sl, v, quote });
        }
        return out;
    };
    const write = (tr) => {
        const edits = plan(tr).map(({ sl, v, quote }) => ({ b: sl.b, e: sl.e, to: quote ? `"${v}"` : v }));
        if (!edits.length) return Buffer.from(buf);
        return encodeOut(splice(orig, edits), bom, true);
    };
    // Те же правки — ячейками таблицы плагина ($csvSheets / $csvCommons[...path][col] = value, «/\n» — как в файле: его снимает
    // getEventMessage при показе). Только строки реплик sheet и commonSheet, и только та строка места, что плагин держит
    const cells = (tr) => {
        const byCell = new Map();
        for (const x of plan(tr)) {
            const c = x.sl.cell;
            if (!c.place || last.get(c.place.join('.')) !== c.row) continue;
            if (!byCell.has(c)) byCell.set(c, []);
            byCell.get(c).push(x);
        }
        return [...byCell].map(([c, list]) => ({
            path: c.place, col: c.col,
            value: list.some((x) => x.sl.whole) ? list.find((x) => x.sl.whole).v : splice(c.v, list.map(({ sl, v }) => ({ b: sl.lb, e: sl.le, to: v }))),
        }));
    };
    return { format: `KNS:${file}`, slots, windows, write, cells };
}

// ---------------------------------------------------------------- TS_ADVsystem: scenario/<имя>.sl|.txt (XOR TS_Decode)
const xor = (s, key) => { let out = ''; for (let i = 0; i < s.length; i++) out += String.fromCharCode(s.charCodeAt(i) ^ key); return out; };
const advPlain = (t) => t.split('\n').some((l) => l.trim()[0] === '@');
const high = (t) => { let n = 0; for (let i = 0; i < t.length; i++) if (t.charCodeAt(i) >= 128) n++; return n; };
// Шифр — по самому файлу, тем же правилом, что у rpg-fixes (ADV_System.fileLoad), а не по расширению: у Clockwork Vale «Decode» включён,
// а сценарий — обычный текст. В обычном есть макросы «@…»; файл без макросов (реплики AutMessageLoad, список CG) — по знакам:
// у зашифрованного почти все ≥0x80, после XOR — почти все <0x80, или перевод строки есть только после XOR
function advCoded(raw, key) {
    if (advPlain(raw)) return false;
    const d = xor(raw, key);
    return advPlain(d) || (high(raw) * 2 > raw.length && high(d) * 2 < d.length) || (raw.indexOf('\n') < 0 && d.indexOf('\n') >= 0);
}
function parseAdv(buf, { key = 255 } = {}) {
    const bom = hasBom(buf);
    const raw = bom ? buf.subarray(3).toString('utf8') : buf.toString('utf8');
    const coded = advCoded(raw, key);
    const text = coded ? xor(raw, key) : raw;
    const slots = [];
    const windows = [];
    let pos = 0;
    for (const line of text.split('\n')) {
        const lineAt = pos;
        pos += line.length + 1;
        const body0 = line.replace(/\r$/, '');
        const ws = body0.length - body0.trimStart().length;
        const t = body0.trim();
        if (!t || '@;*'.includes(t[0])) continue;
        let name = null;
        let bodyAt = lineAt + ws;
        let body = t;
        const close = t.indexOf(']');
        if (t[0] === '[' && close > 0) {
            const head = t.slice(1, close);
            const nm = head.split('/')[0].replace(/[\s:：]+$/u, '');
            const lead = nm.length - nm.trimStart().length;
            const n = nm.trim();
            if (n && LETTER.test(n)) name = slots.push({ b: bodyAt + 1 + lead, e: bodyAt + 1 + lead + n.length, text: n, kind: 'speaker' }) - 1;
            bodyAt += close + 1;
            body = t.slice(close + 1);
        }
        const win = { name, lines: [] };
        // Строки окна — через «\n» буквами; «\CL» в начале и пробелы вокруг — как были
        let p = 0;
        for (const seg of body.split('\\n')) {
            const lead = /^\s*(?:\\CL\s*)?/i.exec(seg)[0].length;
            const s = seg.slice(lead).trimEnd();
            if (s && !/\[[^[\]:]+:[^[\]]*\]/.test(s)) win.lines.push(slots.push({ b: bodyAt + p + lead, e: bodyAt + p + lead + s.length, text: s, kind: 'line' }) - 1);
            p += seg.length + 2;
        }
        if (win.lines.length) windows.push(win);
    }
    const write = (tr) => {
        const edits = [];
        for (const [i, to] of tr) {
            const s = slots[i];
            if (!s || to === s.text) continue;
            // Перевод строки разорвал бы реплику, «@ ; *» в начале строки сделали бы из неё макрос или метку
            let v = oneLine(to).replace(/\\n/g, ' ');
            if (s.kind === 'speaker') v = v.replace(/[\]/:]/g, ' ');
            // Реплика без имени в начале строки: плагин смотрит на первый знак строки после trim
            if (s.kind === 'line' && '@;*['.includes(v[0]) && !text.slice(text.lastIndexOf('\n', s.b - 1) + 1, s.b).trim()) v = '\u200b' + v;
            edits.push({ b: s.b, e: s.e, to: v });
        }
        if (!edits.length) return Buffer.from(buf);
        const out = splice(text, edits);
        return encodeOut(coded ? xor(out, key) : out, bom, true);
    };
    return { format: 'TS_ADVsystem', slots, windows, write, coded };
}

// Разбор файла по виду (externOf в services/translate.js): format — 'ExternMessage', 'DialogFromCSVwithPic', 'KNS', 'TS_ADVsystem'
function parseFile(buf, { format, ...opts } = {}) {
    if (format === 'ExternMessage') return parseExtern(buf, opts);
    if (format === 'DialogFromCSVwithPic') return parseDialog(buf);
    if (format === 'KNS') return parseKns(buf, opts);
    if (format === 'TS_ADVsystem') return parseAdv(buf, opts);
    return null;
}

// Окна файла — как события RPG Maker: группа (строка ExternMessage, запись диалога, ячейка KNS, файл сценария) — список команд
// 101 (имя в окне) и 401 (строки окна). Тогда реплики целиком, деление на подпись и тело, защита, записи перевода и подстановка —
// те же, что у data/*.json, и записи других игр и языков находятся под теми же ключами. Слоты не окон (переменные logsheet,
// названия DB_* у KNS) — loose: строки сами по себе. slotOf — команда → номер слота (101 — имя, 401 — строка). pick — только
// эти группы (ответ части по ходу игры: строки её события), без loose
function eventsOf(doc, pick = null) {
    const slotOf = new WeakMap();
    const groups = new Map();
    const loose = [];
    for (const w of doc.windows) {
        if (w.lines.some((i) => doc.slots[i].kind !== 'line')) { if (!pick) loose.push(...w.lines); continue; }
        const id = String(w.key ?? w.id ?? w.where ?? '');
        if (pick && !pick.has(id)) continue;
        if (!groups.has(id)) groups.set(id, { id, list: [] });
        const list = groups.get(id).list;
        const head = { code: 101, indent: 0, parameters: ['', 0, 0, 2, w.name == null ? '' : doc.slots[w.name].text] };
        if (w.name != null) slotOf.set(head, w.name);
        list.push(head);
        for (const i of w.lines) {
            const cmd = { code: 401, indent: 0, parameters: [doc.slots[i].text] };
            slotOf.set(cmd, i);
            list.push(cmd);
        }
    }
    const out = [...groups.values()];
    for (const g of out) g.list.push({ code: 0, indent: 0, parameters: [] });
    return { data: out.map((g) => ({ list: g.list })), groups: out, slotOf, loose };
}

// Чья группа окон KNS: строка sheet «$map2.$event1.$page1.$text1» — событие карты «Map002.E1», commonSheet «$common5.$text1» —
// общее событие «CE5». Остальное — ничьё (часть самого файла)
function knsOwner(where) {
    let m = /^\$map(\d+)\.\$event(\d+)\./.exec(String(where));
    if (m) return `Map${String(Number(m[1])).padStart(3, '0')}.E${Number(m[2])}`;
    m = /^\$common(\d+)\./.exec(String(where));
    return m ? `CE${Number(m[1])}` : '';
}

module.exports = { parseExtern, parseDialog, parseKns, parseAdv, parseFile, eventsOf, knsOwner, csvJs, externCells, KNS_FILES, xor };
