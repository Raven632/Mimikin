// Время игры из сейва RPG Maker XP / VX / VX Ace — по тому же правилу, что у MV: время приходит от самой игры (её часы на
// момент сейва), а не от того, сколько была открыта вкладка. Сейв RGSS — несколько Marshal.dump Ruby подряд в одном файле:
//   XP и VX:  [персонажи для экрана сейвов], Graphics.frame_count, …    (кадров в секунде: XP — 40, VX — 60)
//   VX Ace:   { characters:, playtime_s: "ЧЧ:ММ:СС" }, { system: Game_System (@frames_on_save), … }
// Скрипты игры часто меняют заголовок и состав сейва, поэтому ведём не по расширению файла, а по устройству: первым идёт
// Hash — это VX Ace, массив — XP или VX. Не то, что ждём, — времени нет (null), слот просто без него.
// Сейв приходит из браузера человека, поэтому чтение строгое: границы буфера, глубина, число узлов. Без зависимостей.
// Разбор идёт на главном потоке сервера (запись каждого сейва перечитывает все слоты игры): узлов — не больше 100 000,
// это порядка 0,1 с даже на нарочно раздутом файле. Самому времени хватает сотни узлов: заголовок впереди, а у VX Ace без
// строки времени чтение кончается на :system (stopAfter) — карта с событиями за ним не читается

const MAX_DEPTH = 64;
const MAX_NODES = 1e5;
// Кадров в секунде у движка по умолчанию: XP — 40 (Graphics.frame_rate RGSS1), VX и VX Ace — 60
const XP_RATE = 40;
const RATE = 60;

class MarshalError extends Error {}

// Одно значение Marshal 4.8 с позиции at. Возвращает { value, end }. Символ — { sym }, объект — { cls, ivars },
// строка — JS-строка (UTF-8; байты нам не нужны), Hash — Map (ключ-символ — «:имя»). stopAfter — ключ Hash верхнего уровня:
// прочитав его значение, дальше не читаем (Map неполный, end — где остановились). maxNodes — предел узлов: сейвам хватает
// MAX_NODES, а карту с тысячами событий сервер разбирает целиком (rgss/lazyIndex.js) — ей больше
function readMarshal(buf, at = 0, { stopAfter = null, maxNodes = MAX_NODES } = {}) {
    let pos = at;
    let nodes = 0;
    const symbols = [];
    const objects = [];
    const need = (n) => { if (n < 0 || pos + n > buf.length) throw new MarshalError('short'); };
    const byte = () => { need(1); return buf[pos++]; };
    // Целое в упаковке Ruby (r_long): 0; 6..127 → n-5; -128..-6 → n+5; ±1..±4 — столько байт от младшего
    const long = () => {
        const c = (byte() << 24) >> 24;
        if (c === 0) return 0;
        if (c >= 5) return c - 5;
        if (c <= -5) return c + 5;
        const n = Math.abs(c);
        need(n);
        let x = 0;
        for (let i = 0; i < n; i++) x += buf[pos + i] * 2 ** (8 * i);
        pos += n;
        return c > 0 ? x : x - 2 ** (8 * n);
    };
    const bytes = () => {
        const n = long();
        need(n);
        const out = buf.subarray(pos, pos + n);
        pos += n;
        return out;
    };
    const count = () => {
        const n = long();
        // Каждый элемент занимает хотя бы байт: больше, чем осталось, — испорченный файл, а не повод выделять память
        if (n < 0 || n > buf.length - pos) throw new MarshalError('count');
        return n;
    };
    const symbol = () => {
        const t = byte();
        if (t === 0x3a) { const s = bytes().toString('utf8'); symbols.push(s); return s; }   // ':'
        if (t === 0x3b) {                                                                    // ';'
            const i = long();
            if (!(i >= 0 && i < symbols.length)) throw new MarshalError('symlink');
            return symbols[i];
        }
        throw new MarshalError('symbol');
    };
    const entry = (v) => { objects.push(v); return v; };
    const ivarsInto = (target, depth) => {
        const n = count();
        for (let i = 0; i < n; i++) {
            const k = symbol();
            target[k] = read(depth + 1);
        }
    };
    const keyOf = (k) => (k && typeof k === 'object' && typeof k.sym === 'string' ? `:${k.sym}` : k);
    function read(depth) {
        if (depth > MAX_DEPTH || ++nodes > maxNodes) throw new MarshalError('deep');
        const t = byte();
        switch (t) {
            case 0x30: return null;                                   // '0'
            case 0x54: return true;                                   // 'T'
            case 0x46: return false;                                  // 'F'
            case 0x69: return long();                                 // 'i'
            case 0x3a: pos--; return { sym: symbol() };               // ':'
            case 0x3b: pos--; return { sym: symbol() };               // ';'
            case 0x40: {                                              // '@' — уже прочитанный объект
                const i = long();
                if (!(i >= 0 && i < objects.length)) throw new MarshalError('link');
                return objects[i];
            }
            case 0x49: {                                              // 'I' — значение с переменными (кодировка строки)
                const v = read(depth + 1);
                ivarsInto({}, depth);
                return v;
            }
            case 0x22: return entry(bytes().toString('utf8'));        // '"'
            case 0x66: return entry(Number(bytes().toString('latin1')) || 0);   // 'f'
            case 0x6c: {                                              // 'l' — большое целое
                const sign = byte();
                const n = long();
                need(n * 2);
                let x = 0;
                for (let i = 0; i < n * 2; i++) x += buf[pos + i] * 2 ** (8 * i);
                pos += n * 2;
                return entry(sign === 0x2d ? -x : x);
            }
            case 0x5b: {                                              // '['
                const n = count();
                const arr = entry([]);
                for (let i = 0; i < n; i++) arr.push(read(depth + 1));
                return arr;
            }
            case 0x7b: case 0x7d: {                                   // '{' и '}' (со значением по умолчанию)
                const n = count();
                const map = entry(new Map());
                for (let i = 0; i < n; i++) {
                    const k = keyOf(read(depth + 1));
                    map.set(k, read(depth + 1));
                    if (depth === 0 && stopAfter !== null && k === stopAfter) return map;
                }
                if (t === 0x7d) read(depth + 1);
                return map;
            }
            case 0x6f: {                                              // 'o' — объект: класс и переменные
                const obj = entry({ cls: symbol(), ivars: {} });
                ivarsInto(obj.ivars, depth);
                return obj;
            }
            case 0x53: {                                              // 'S' — Struct
                const obj = entry({ cls: symbol(), ivars: {} });
                ivarsInto(obj.ivars, depth);
                return obj;
            }
            case 0x75: { const cls = symbol(); bytes(); return entry({ cls, ivars: {} }); }   // 'u' — _dump (Table, Color…)
            case 0x55: {                                              // 'U' — marshal_dump
                const obj = entry({ cls: symbol(), ivars: {} });
                obj.data = read(depth + 1);
                return obj;
            }
            case 0x64: { const obj = entry({ cls: symbol(), ivars: {} }); obj.data = read(depth + 1); return obj; }   // 'd'
            case 0x65: case 0x43: symbol(); return read(depth + 1);  // 'e' (extend) и 'C' (подкласс String/Array/Hash)
            case 0x2f: { const src = bytes().toString('utf8'); byte(); return entry({ cls: 'Regexp', ivars: {}, data: src }); }   // '/'
            case 0x63: case 0x6d: case 0x4d: return entry({ cls: bytes().toString('utf8'), ivars: {} });   // 'c', 'm', 'M'
            default: throw new MarshalError(`type ${t}`);
        }
    }
    if (byte() !== 4 || byte() !== 8) throw new MarshalError('version');
    const value = read(0);
    return { value, end: pos };
}

const isInt = (n) => Number.isInteger(n) && n >= 0;

// Секунды игры по сейву RGSS (байты файла движка) или null. ext — расширение файла: только чтобы отличить XP (40 кадров
// в секунде) от VX у сейвов с массивом впереди
function rgssPlaytime(buf, ext = '') {
    try {
        const first = readMarshal(buf, 0);
        if (first.value instanceof Map) {
            // VX Ace: строка заголовка, её же игра показывает на экране сейвов. Нет её (свой заголовок у скрипта сейвов) —
            // часы движка на момент сейва из Game_System
            const shown = first.value.get(':playtime_s');
            const m = typeof shown === 'string' && /^(\d{1,6}):(\d{1,2}):(\d{1,2})$/.exec(shown);
            if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
            // DataManager.make_save_contents кладёт :system первым, а за ним — отряд, переменные и карта со всеми событиями
            const rest = readMarshal(buf, first.end, { stopAfter: ':system' }).value;
            const frames = rest instanceof Map ? rest.get(':system')?.ivars?.['@frames_on_save'] : null;
            return isInt(frames) ? Math.floor(frames / RATE) : null;
        }
        // XP и VX: персонажи для экрана сейвов — массив пар [имя картинки, число]; за ним число кадров
        const chars = first.value;
        if (!Array.isArray(chars) || !chars.every((c) => Array.isArray(c) && typeof c[0] === 'string')) return null;
        const frames = readMarshal(buf, first.end).value;
        if (!isInt(frames)) return null;
        return Math.floor(frames / (/^\.?rxdata$/i.test(ext) ? XP_RATE : RATE));
    } catch (e) {
        if (e instanceof MarshalError || e instanceof RangeError) return null;
        throw e;
    }
}

module.exports = { readMarshal, rgssPlaytime, MarshalError };
