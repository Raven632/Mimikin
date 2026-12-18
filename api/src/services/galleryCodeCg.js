// Игры, которые собирают CG кодом: плагин Micoomer «CG_System» (Cobalt Reach). Событие не кладёт картинки командой
// «Показать картинку», а зовёт плагинную команду «loadCG 1 Pose1», потом «face 5», «movement 150», «effect 2»: какие
// файлы встают на экран и под какими номерами картинок, решает код игры (CG_LAYER, CG_POSES, классы поз). Без этого кода
// у CG только тела без лиц: лица, руки и пятна приходят отдельными командами.
//
// Игру мы не запускаем: из кода достаём несколько утверждений (таблицы слоёв, позы, методы классов поз, помощники
// setCG/toggleCG, переопределение pluginCommand) и прокручиваем их своим маленьким разборщиком и обходчиком дерева.
// Ни eval, ни new Function, ни vm, ни require файлов игры. Обходчик видит только свои простые объекты: имена
// __proto__, prototype, constructor не отдаёт, настоящих глобальных объектов у него нет, а шагов и длины строк
// отпущено ограниченно. Чего разборщик не знает (неподдержанный синтаксис в одной функции), та функция «неизвестна»:
// её вызов ничего не делает, до падения не доходит.
//
// Берём только то, что нужно, поиском по тексту, а не весь 3-мегабайтный сборник целиком. Нет признаков системы
// (CG_LAYER, CG_POSES, setCGPath, «loadCG») — detect() вернёт null, и у других игр модуль ничего не стоит.
//
// Как игра выглядит «на новой установке»: настройки из ConfigManager.<имя>=<число|true|false>; героиня — простой объект,
// у которого всё числовое равно нулю, а is*/has*/can* дают false; Math.randomInt даёт 0; await считается мгновенным
// (подгрузка картинок у игры асинхронная, но мы живём без кадров).

const fsp = require('fs').promises;
const path = require('path');
const { readGameText } = require('../utils/gameData.js');

// Предел шагов на одну команду и на весь сценарий (state.n считает их по всем командам подряд)
const STEP_COMMAND = 300000;
const STEP_SCENE = 20000000;
// Длина строки, число элементов массива и глубина вызовов: всё это чужой код, лишнего не даём
const STR_MAX = 4096;
const ARR_MAX = 20000;
const DEPTH_MAX = 120;
// Размеры чтения кода — как у galleryPose.pluginCode
const FILE_MAX = 6 * 1024 * 1024;
const CODE_MAX = 16 * 1024 * 1024;
// Названия, которых обходчик не отдаёт и не принимает ни у какого объекта
const BLOCKED = new Set(['__proto__', 'prototype', 'constructor']);
// Файлы js/, которые не код игры: ядро движка и загрузчики
const ENGINE_JS = /^(?:rpg_[\w.]*|rmmz_[\w.]*|main|plugins)\.js$/i;

// ---------------------------------------------------------------------------------------------------------------------
// Разбор

class ParseError extends Error {}
// Исчерпан лимит (шаги, глубина, длина строки): команда отменяется целиком, а не наполовину
class Halt extends Error {}

const WORD_BEFORE_EXPR = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'new', 'throw', 'else', 'do', 'instanceof', 'await']);
const PUNCT = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.',
    '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**'];
const SINGLE = new Set('{}()[];,<>+-*/%&|^!~?:=.'.split(''));
const NUM_RE = /0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const ID_RE = /[\p{L}_$][\p{L}\p{N}_$]*/uy;

// Строковые escape-последовательности: \n \t \xHH \uHHHH \u{…}, остальное — сам символ
function unescape(src, i, out) {
    const c = src[i];
    const simple = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' };
    if (c === 'x') { out.s += String.fromCharCode(parseInt(src.substr(i + 1, 2), 16) || 0); return i + 3; }
    if (c === 'u') {
        if (src[i + 1] === '{') {
            const e = src.indexOf('}', i);
            if (e < 0) throw new ParseError('escape');
            out.s += String.fromCodePoint(parseInt(src.slice(i + 2, e), 16) || 0);
            return e + 1;
        }
        out.s += String.fromCharCode(parseInt(src.substr(i + 1, 4), 16) || 0);
        return i + 5;
    }
    if (c === '\r' && src[i + 1] === '\n') return i + 2;
    if (c === '\n' || c === '\r') return i + 1;
    out.s += Object.prototype.hasOwnProperty.call(simple, c) ? simple[c] : c;
    return i + 1;
}

// Конец выражения в «${ … }»: считаем скобки, обходим строки и вложенные шаблоны
function skipBraces(src, i) {
    let depth = 1;
    while (i < src.length) {
        const c = src[i];
        if (c === '"' || c === "'") {
            i++;
            while (i < src.length && src[i] !== c) i += src[i] === '\\' ? 2 : 1;
            i++;
        } else if (c === '`') {
            i++;
            while (i < src.length && src[i] !== '`') {
                if (src[i] === '\\') i += 2;
                else if (src[i] === '$' && src[i + 1] === '{') i = skipBraces(src, i + 2);
                else i++;
            }
            i++;
        } else if (c === '{') { depth++; i++; } else if (c === '}') { depth--; i++; if (!depth) return i; } else i++;
    }
    throw new ParseError('template');
}

class Lexer {
    constructor(src, pos = 0) { this.src = src; this.pos = pos; this.prev = null; }

    next() {
        const src = this.src;
        let nl = false;
        for (;;) {
            const c = src[this.pos];
            if (c === '\n' || c === '\r') { nl = true; this.pos++; } else if (c === ' ' || c === '\t' || c === '\f' || c === '\v' || c === ' ' || c === '﻿') this.pos++;
            else if (c === '/' && src[this.pos + 1] === '/') { while (this.pos < src.length && src[this.pos] !== '\n') this.pos++; } else if (c === '/' && src[this.pos + 1] === '*') {
                const e = src.indexOf('*/', this.pos + 2);
                if (e < 0) throw new ParseError('comment');
                if (src.slice(this.pos, e).includes('\n')) nl = true;
                this.pos = e + 2;
            } else break;
        }
        const s = this.pos;
        const tok = this.read(nl);
        tok.s = s;
        tok.e = this.pos;
        tok.nl = nl;
        this.prev = tok;
        return tok;
    }

    regexAllowed() {
        const p = this.prev;
        if (!p) return true;
        if (p.t === 'id') return WORD_BEFORE_EXPR.has(p.v);
        if (p.t === 'p') return p.v !== ')' && p.v !== ']' && p.v !== '}';
        return false;
    }

    read() {
        const src = this.src;
        const c = src[this.pos];
        if (c === undefined) return { t: 'eof' };
        if (c === '"' || c === "'") {
            const out = { s: '' };
            let i = this.pos + 1;
            while (i < src.length && src[i] !== c) {
                if (src[i] === '\\') i = unescape(src, i + 1, out);
                else if (src[i] === '\n') throw new ParseError('string');
                else out.s += src[i++];
                if (out.s.length > 100000) throw new ParseError('string');
            }
            if (i >= src.length) throw new ParseError('string');
            this.pos = i + 1;
            return { t: 'str', v: out.s };
        }
        if (c === '`') {
            const q = [];
            const e = [];
            let out = { s: '' };
            let i = this.pos + 1;
            while (i < src.length && src[i] !== '`') {
                if (src[i] === '\\') i = unescape(src, i + 1, out);
                else if (src[i] === '$' && src[i + 1] === '{') {
                    const end = skipBraces(src, i + 2);
                    q.push(out.s);
                    out = { s: '' };
                    e.push(parseExprSource(src.slice(i + 2, end - 1)));
                    i = end;
                } else out.s += src[i++];
            }
            if (i >= src.length) throw new ParseError('template');
            q.push(out.s);
            this.pos = i + 1;
            return { t: 'tpl', q, ex: e };
        }
        if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[this.pos + 1] || ''))) {
            NUM_RE.lastIndex = this.pos;
            const m = NUM_RE.exec(src);
            if (!m) throw new ParseError('number');
            this.pos += m[0].length;
            return { t: 'num', v: Number(m[0]) };
        }
        ID_RE.lastIndex = this.pos;
        const id = ID_RE.exec(src);
        if (id) { this.pos += id[0].length; return { t: 'id', v: id[0] }; }
        if (c === '/' && this.regexAllowed()) {
            let i = this.pos + 1;
            let cls = false;
            while (i < src.length) {
                const d = src[i];
                if (d === '\n') throw new ParseError('regex');
                if (d === '\\') i += 2;
                else if (d === '[') { cls = true; i++; } else if (d === ']') { cls = false; i++; } else if (d === '/' && !cls) break;
                else i++;
            }
            if (i >= src.length) throw new ParseError('regex');
            i++;
            while (/[a-z]/i.test(src[i] || '')) i++;
            this.pos = i;
            return { t: 're' };
        }
        for (const p of PUNCT) if (src.startsWith(p, this.pos)) { this.pos += p.length; return { t: 'p', v: p }; }
        if (SINGLE.has(c)) { this.pos++; return { t: 'p', v: c }; }
        throw new ParseError('символ ' + c);
    }
}

const BIN = { '??': 1, '||': 2, '&&': 3, '|': 4, '^': 5, '&': 6, '==': 7, '!=': 7, '===': 7, '!==': 7, '<': 8, '>': 8, '<=': 8, '>=': 8,
    instanceof: 8, in: 8, '<<': 9, '>>': 9, '>>>': 9, '+': 10, '-': 10, '*': 11, '/': 11, '%': 11, '**': 12 };
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '**=', '&=', '|=', '^=', '<<=', '>>=', '>>>=', '&&=', '||=', '??=']);
const RESERVED = new Set(['var', 'let', 'const', 'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default', 'break', 'continue', 'return', 'function',
    'new', 'delete', 'typeof', 'void', 'in', 'instanceof', 'this', 'throw', 'try', 'catch', 'finally', 'class', 'with', 'yield', 'import', 'export']);

class Parser {
    constructor(src, pos = 0) {
        this.lx = new Lexer(src, pos);
        this.prevEnd = pos;
        this.t = this.lx.next();
    }

    save() { return { pos: this.lx.pos, prev: this.lx.prev, t: this.t, pe: this.prevEnd }; }
    restore(s) { this.lx.pos = s.pos; this.lx.prev = s.prev; this.t = s.t; this.prevEnd = s.pe; }
    adv() { const t = this.t; this.prevEnd = t.e; this.t = this.lx.next(); return t; }
    isP(v) { return this.t.t === 'p' && this.t.v === v; }
    isW(v) { return this.t.t === 'id' && this.t.v === v; }
    eatP(v) { if (this.isP(v)) { this.adv(); return true; } return false; }
    eatW(v) { if (this.isW(v)) { this.adv(); return true; } return false; }
    needP(v) { if (!this.eatP(v)) throw new ParseError(`ожидали ${v}`); }
    ident() {
        if (this.t.t !== 'id' || RESERVED.has(this.t.v)) throw new ParseError('имя');
        return this.adv().v;
    }

    semi() {
        if (this.eatP(';')) return;
        if (this.isP('}') || this.t.t === 'eof' || this.t.nl) return;
        throw new ParseError('конец утверждения');
    }

    // --- выражения ---
    expr() {
        const e = this.assign();
        if (!this.isP(',')) return e;
        const list = [e];
        while (this.eatP(',')) list.push(this.assign());
        return { k: 'seq', e: list };
    }

    // Стрелка: «x =>» или «( … ) =>»; смотрим вперёд до закрывающей скобки и возвращаемся
    tryArrow(isAsync) {
        const st = this.save();
        let params = null;
        if (this.t.t === 'id' && !RESERVED.has(this.t.v)) {
            const n = this.adv().v;
            if (this.isP('=>')) params = [{ n }];
        } else if (this.isP('(')) {
            let depth = 0;
            try {
                do {
                    if (this.isP('(')) depth++; else if (this.isP(')')) depth--;
                    if (this.t.t === 'eof') break;
                    this.adv();
                } while (depth > 0);
            } catch (e) { if (!(e instanceof ParseError)) throw e; this.restore(st); return null; }
            if (this.isP('=>')) { this.restore(st); params = this.params(); }
        }
        if (!params || !this.eatP('=>')) { this.restore(st); return null; }
        let body;
        if (this.isP('{')) body = this.block();
        else body = [{ k: 'ret', e: this.assign() }];
        return { k: 'fn', params, body, arrow: true, async: isAsync };
    }

    params() {
        this.needP('(');
        const list = [];
        while (!this.isP(')')) {
            const n = this.ident();
            let d = null;
            if (this.eatP('=')) d = this.assign();
            list.push({ n, d });
            if (!this.eatP(',')) break;
        }
        this.needP(')');
        return list;
    }

    assign() {
        if (this.t.t === 'id' && this.t.v === 'async') {
            const st = this.save();
            this.adv();
            if (!this.t.nl && !this.isW('function')) {
                const a = this.tryArrow(true);
                if (a) return a;
            }
            this.restore(st);
        }
        if ((this.t.t === 'id' && !RESERVED.has(this.t.v)) || this.isP('(')) {
            const a = this.tryArrow(false);
            if (a) return a;
        }
        const l = this.cond();
        if (this.t.t === 'p' && ASSIGN.has(this.t.v)) {
            if (l.k !== 'id' && l.k !== 'mem') throw new ParseError('цель присваивания');
            const op = this.adv().v;
            return { k: 'asg', op, l, r: this.assign() };
        }
        return l;
    }

    cond() {
        const c = this.bin(0);
        if (!this.eatP('?')) return c;
        const a = this.assign();
        this.needP(':');
        return { k: 'cond', t: c, a, b: this.assign() };
    }

    bin(min) {
        let l = this.unary();
        for (;;) {
            const op = this.t.t === 'p' || (this.t.t === 'id' && (this.t.v === 'in' || this.t.v === 'instanceof')) ? this.t.v : null;
            const p = op && BIN[op];
            if (!p || p <= min) return l;
            this.adv();
            const r = op === '**' ? this.bin(p - 1) : this.bin(p);
            l = { k: op === '&&' || op === '||' || op === '??' ? 'log' : 'bin', op, l, r };
        }
    }

    unary() {
        const t = this.t;
        if (t.t === 'p' && (t.v === '!' || t.v === '-' || t.v === '+' || t.v === '~')) { this.adv(); return { k: 'un', op: t.v, a: this.unary() }; }
        if (t.t === 'p' && (t.v === '++' || t.v === '--')) {
            this.adv();
            const a = this.unary();
            if (a.k !== 'id' && a.k !== 'mem') throw new ParseError('++');
            return { k: 'upd', op: t.v, pre: true, a };
        }
        if (t.t === 'id' && (t.v === 'typeof' || t.v === 'void' || t.v === 'delete' || t.v === 'await')) { this.adv(); return { k: 'un', op: t.v, a: this.unary() }; }
        const e = this.postfix();
        if (this.t.t === 'p' && (this.t.v === '++' || this.t.v === '--') && !this.t.nl) {
            if (e.k !== 'id' && e.k !== 'mem') throw new ParseError('++');
            return { k: 'upd', op: this.adv().v, pre: false, a: e };
        }
        return e;
    }

    args() {
        this.needP('(');
        const list = [];
        while (!this.isP(')')) {
            if (this.isP('...')) throw new ParseError('spread');
            list.push(this.assign());
            if (!this.eatP(',')) break;
        }
        this.needP(')');
        return list;
    }

    postfix() {
        let e;
        if (this.isW('new')) {
            this.adv();
            let f = this.primary();
            while (this.isP('.')) { this.adv(); f = { k: 'mem', o: f, p: this.ident2(), c: false }; }
            e = { k: 'new', f, a: this.isP('(') ? this.args() : [] };
        } else e = this.primary();
        for (;;) {
            if (this.isP('.')) { this.adv(); e = { k: 'mem', o: e, p: this.ident2(), c: false }; } else if (this.isP('?.')) {
                this.adv();
                if (this.isP('(')) e = { k: 'call', f: e, a: this.args() };
                else if (this.eatP('[')) { const p = this.expr(); this.needP(']'); e = { k: 'mem', o: e, p, c: true }; } else e = { k: 'mem', o: e, p: this.ident2(), c: false };
            } else if (this.isP('[')) { this.adv(); const p = this.expr(); this.needP(']'); e = { k: 'mem', o: e, p, c: true }; } else if (this.isP('(')) e = { k: 'call', f: e, a: this.args() };
            else if (this.t.t === 'tpl') throw new ParseError('тегированный шаблон');
            else return e;
        }
    }

    // После точки допустимо любое слово, в том числе служебное
    ident2() {
        if (this.t.t !== 'id') throw new ParseError('имя свойства');
        return this.adv().v;
    }

    primary() {
        const t = this.t;
        if (t.t === 'num') { this.adv(); return { k: 'lit', v: t.v }; }
        if (t.t === 'str') { this.adv(); return { k: 'lit', v: t.v }; }
        if (t.t === 'tpl') { this.adv(); return { k: 'tpl', q: t.q, e: t.ex }; }
        if (t.t === 're') { this.adv(); return { k: 'lit', v: undefined }; }
        if (t.t === 'p') {
            if (t.v === '(') { this.adv(); const e = this.expr(); this.needP(')'); return e; }
            if (t.v === '[') {
                this.adv();
                const list = [];
                while (!this.isP(']')) {
                    if (this.isP(',')) { this.adv(); list.push({ k: 'lit', v: undefined }); continue; }
                    if (this.isP('...')) throw new ParseError('spread');
                    list.push(this.assign());
                    if (!this.eatP(',')) break;
                }
                this.needP(']');
                return { k: 'arr', e: list };
            }
            if (t.v === '{') return this.object();
            throw new ParseError('неожиданное ' + t.v);
        }
        if (t.t === 'id') {
            if (t.v === 'function' || (t.v === 'async')) {
                let isAsync = false;
                if (t.v === 'async') {
                    const st = this.save();
                    this.adv();
                    if (!this.isW('function')) { this.restore(st); this.adv(); return { k: 'id', n: 'async' }; }
                    isAsync = true;
                }
                this.adv();
                if (this.isP('*')) throw new ParseError('генератор');
                if (this.t.t === 'id') this.adv();
                const params = this.params();
                return { k: 'fn', params, body: this.block(), arrow: false, async: isAsync };
            }
            if (t.v === 'true') { this.adv(); return { k: 'lit', v: true }; }
            if (t.v === 'false') { this.adv(); return { k: 'lit', v: false }; }
            if (t.v === 'null') { this.adv(); return { k: 'lit', v: null }; }
            if (t.v === 'this') { this.adv(); return { k: 'this' }; }
            if (t.v === 'class') throw new ParseError('class');
            if (RESERVED.has(t.v)) throw new ParseError('слово ' + t.v);
            this.adv();
            return { k: 'id', n: t.v };
        }
        throw new ParseError('выражение');
    }

    object() {
        this.needP('{');
        const props = [];
        while (!this.isP('}')) {
            let key;
            if (this.t.t === 'str') key = this.adv().v;
            else if (this.t.t === 'num') key = String(this.adv().v);
            else if (this.t.t === 'id') key = this.adv().v;
            else throw new ParseError('ключ');
            if (this.eatP(':')) props.push([key, this.assign()]);
            else if (this.isP(',') || this.isP('}')) props.push([key, { k: 'id', n: key }]);
            else throw new ParseError('метод в литерале');
            if (!this.eatP(',')) break;
        }
        this.needP('}');
        return { k: 'obj', p: props };
    }

    // --- утверждения ---
    block() {
        this.needP('{');
        const list = [];
        while (!this.isP('}')) {
            if (this.t.t === 'eof') throw new ParseError('нет }');
            list.push(this.stmt());
        }
        this.needP('}');
        return list;
    }

    decl() {
        const kind = this.adv().v;
        const list = [];
        do {
            const n = this.ident();
            list.push([n, this.eatP('=') ? this.assign() : null]);
        } while (this.eatP(','));
        return { k: 'var', kind, d: list };
    }

    stmt() {
        const t = this.t;
        if (t.t === 'p') {
            if (t.v === '{') return { k: 'block', b: this.block() };
            if (t.v === ';') { this.adv(); return { k: 'empty' }; }
        }
        if (t.t === 'id') {
            switch (t.v) {
                case 'var': case 'let': case 'const': { const d = this.decl(); this.semi(); return d; }
                case 'if': {
                    this.adv();
                    this.needP('(');
                    const c = this.expr();
                    this.needP(')');
                    const a = this.stmt();
                    return { k: 'if', c, a, b: this.eatW('else') ? this.stmt() : null };
                }
                case 'return': {
                    this.adv();
                    let e = null;
                    if (!this.isP(';') && !this.isP('}') && this.t.t !== 'eof' && !this.t.nl) e = this.expr();
                    this.semi();
                    return { k: 'ret', e };
                }
                case 'break': this.adv(); this.semi(); return { k: 'break' };
                case 'continue': this.adv(); this.semi(); return { k: 'continue' };
                case 'throw': { this.adv(); const e = this.expr(); this.semi(); return { k: 'throw', e }; }
                case 'while': {
                    this.adv();
                    this.needP('(');
                    const c = this.expr();
                    this.needP(')');
                    return { k: 'while', c, b: this.stmt() };
                }
                case 'do': {
                    this.adv();
                    const b = this.stmt();
                    if (!this.eatW('while')) throw new ParseError('do');
                    this.needP('(');
                    const c = this.expr();
                    this.needP(')');
                    this.eatP(';');
                    return { k: 'dowhile', c, b };
                }
                case 'for': return this.forStmt();
                case 'switch': return this.switchStmt();
                case 'try': {
                    this.adv();
                    const b = this.block();
                    let name = null;
                    let h = null;
                    let f = null;
                    if (this.eatW('catch')) {
                        if (this.eatP('(')) { name = this.ident(); this.needP(')'); }
                        h = this.block();
                    }
                    if (this.eatW('finally')) f = this.block();
                    return { k: 'try', b, name, h, f };
                }
                case 'function': {
                    this.adv();
                    const name = this.ident();
                    const params = this.params();
                    return { k: 'fndecl', name, fn: { k: 'fn', params, body: this.block(), arrow: false, async: false } };
                }
                case 'async': {
                    const st = this.save();
                    this.adv();
                    if (this.isW('function')) {
                        this.adv();
                        const name = this.ident();
                        const params = this.params();
                        return { k: 'fndecl', name, fn: { k: 'fn', params, body: this.block(), arrow: false, async: true } };
                    }
                    this.restore(st);
                    break;
                }
                case 'class': case 'import': case 'export': case 'with': throw new ParseError(t.v);
                default:
            }
        }
        const e = this.expr();
        this.semi();
        return { k: 'expr', e };
    }

    forStmt() {
        this.adv();
        this.needP('(');
        let init = null;
        if (this.isW('var') || this.isW('let') || this.isW('const')) {
            const st = this.save();
            this.adv();
            const n = this.ident();
            if (this.isW('of') || this.isW('in')) {
                const of = this.adv().v === 'of';
                const src = of ? this.assign() : this.expr();
                this.needP(')');
                return { k: of ? 'forof' : 'forin', n, src, b: this.stmt() };
            }
            this.restore(st);
            init = this.decl();
        } else if (!this.isP(';')) init = { k: 'expr', e: this.expr() };
        this.needP(';');
        const c = this.isP(';') ? null : this.expr();
        this.needP(';');
        const u = this.isP(')') ? null : this.expr();
        this.needP(')');
        return { k: 'for', init, c, u, b: this.stmt() };
    }

    switchStmt() {
        this.adv();
        this.needP('(');
        const d = this.expr();
        this.needP(')');
        this.needP('{');
        const cases = [];
        while (!this.isP('}')) {
            let test = null;
            if (this.eatW('case')) test = this.expr();
            else if (!this.eatW('default')) throw new ParseError('case');
            this.needP(':');
            const body = [];
            while (!this.isP('}') && !this.isW('case') && !this.isW('default')) {
                if (this.t.t === 'eof') throw new ParseError('switch');
                body.push(this.stmt());
            }
            cases.push({ test, body });
        }
        this.needP('}');
        return { k: 'switch', d, cases };
    }
}

// Выражение из «${…}» шаблона
function parseExprSource(src) {
    const p = new Parser(src);
    const e = p.expr();
    if (p.t.t !== 'eof') throw new ParseError('хвост в шаблоне');
    return e;
}

// Одно утверждение с позиции pos; null — не разобралось (функция становится неизвестной). end — где оно кончилось
function parseAt(code, pos) {
    try {
        const p = new Parser(code, pos);
        const node = p.stmt();
        return { node, end: p.prevEnd };
    } catch (e) {
        if (e instanceof ParseError) return null;
        throw e;
    }
}

// Функция «X.prototype.m = function(){…}» с позиции начала «function» (или «async»)
function parseFnAt(code, pos) {
    try {
        const p = new Parser(code, pos);
        const e = p.assign();
        if (e.k !== 'fn') return null;
        return { fn: e, end: p.prevEnd };
    } catch (e) {
        if (e instanceof ParseError) return null;
        throw e;
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Значения и обходчик

const CLS = Symbol('class');
const SHARED = new WeakSet();

class Fn { constructor(node, env, thisVal) { this.node = node; this.env = env; this.thisVal = thisVal; } }
class Native { constructor(f) { this.f = f; } }
// Класс: methods — «Имя.prototype.метод», ctor — «function Имя(){}»; missing — что отдать, если свойства нет (у героини);
// onSet — след за записью (у картинки)
class Cls {
    constructor(name) {
        this.name = name;
        this.methods = new Map();
        this.ctor = null;
        this.parent = null;
        this.missing = null;
        this.onSet = null;
        // «Класс.prototype» для чтения: игра зовёт предка как «XRAY_1.prototype.init.call(this)». Записывать в него нельзя
        this.proto = Object.create(null);
        this.proto[CLS] = this;
        SHARED.add(this.proto);
    }

    // Метод по цепочке «X.prototype = Object.create(Y.prototype)»
    find(name) {
        let c = this;
        for (let i = 0; c && i < 8; i++, c = c.parent) if (c.methods.has(name)) return c.methods.get(name);
        return undefined;
    }
}
class Ctl { constructor(t, v) { this.t = t; this.v = v; } }
const BREAK = new Ctl('b');
const CONT = new Ctl('c');

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const plain = (props) => { const o = Object.create(null); for (const k of Object.keys(props || {})) o[k] = props[k]; return o; };
const nat = (f) => new Native(f);

function num(v) {
    if (typeof v === 'number') return v;
    if (typeof v === 'string') return v.trim() === '' ? 0 : Number(v);
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (v === null) return 0;
    return NaN;
}
function str(v) {
    if (typeof v === 'string') return v;
    if (v === undefined) return 'undefined';
    if (v === null) return 'null';
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (Array.isArray(v)) return v.map((x) => (x === null || x === undefined ? '' : str(x))).join(',');
    return '[object Object]';
}
const cap = (s) => { if (s.length > STR_MAX) throw new Halt('строка'); return s; };
const idx = (k) => {
    if (typeof k === 'number') return Number.isInteger(k) && k >= 0 ? k : -1;
    return typeof k === 'string' && /^\d{1,9}$/.test(k) ? Number(k) : -1;
};

function binop(op, a, b) {
    switch (op) {
        case '+':
            if (typeof a === 'string' || typeof b === 'string' || (a && typeof a === 'object') || (b && typeof b === 'object')) return cap(str(a) + str(b));
            return num(a) + num(b);
        case '-': return num(a) - num(b);
        case '*': return num(a) * num(b);
        case '/': return num(a) / num(b);
        case '%': return num(a) % num(b);
        case '**': return num(a) ** num(b);
        case '<': return typeof a === 'string' && typeof b === 'string' ? a < b : num(a) < num(b);
        case '>': return typeof a === 'string' && typeof b === 'string' ? a > b : num(a) > num(b);
        case '<=': return typeof a === 'string' && typeof b === 'string' ? a <= b : num(a) <= num(b);
        case '>=': return typeof a === 'string' && typeof b === 'string' ? a >= b : num(a) >= num(b);
        case '===': return a === b;
        case '!==': return a !== b;
        case '==': case '!=': {
            let r;
            if (a === null || a === undefined || b === null || b === undefined) r = (a === null || a === undefined) && (b === null || b === undefined);
            else if (typeof a === 'object' && typeof b === 'object') r = a === b;
            else {
                const x = typeof a === 'object' ? str(a) : a;
                const y = typeof b === 'object' ? str(b) : b;
                // eslint-disable-next-line eqeqeq
                r = x == y;
            }
            return op === '==' ? r : !r;
        }
        case '&': return num(a) & num(b);
        case '|': return num(a) | num(b);
        case '^': return num(a) ^ num(b);
        case '<<': return num(a) << num(b);
        case '>>': return num(a) >> num(b);
        case '>>>': return num(a) >>> num(b);
        default: return undefined;
    }
}

// Встроенные методы строк, чисел и массивов — только те, что нужны коду поз
const call1 = (interp, f, args) => (f instanceof Fn || f instanceof Native ? interp.call(f, undefined, args) : undefined);
const STR_M = plain({
    toString: nat((s) => s),
    slice: nat((s, a) => s.slice(num(a[0]), a[1] === undefined ? undefined : num(a[1]))),
    substring: nat((s, a) => s.substring(num(a[0]), a[1] === undefined ? undefined : num(a[1]))),
    charAt: nat((s, a) => s.charAt(num(a[0]))),
    indexOf: nat((s, a) => s.indexOf(str(a[0]))),
    includes: nat((s, a) => s.includes(str(a[0]))),
    startsWith: nat((s, a) => s.startsWith(str(a[0]))),
    endsWith: nat((s, a) => s.endsWith(str(a[0]))),
    toLowerCase: nat((s) => s.toLowerCase()),
    toUpperCase: nat((s) => s.toUpperCase()),
    trim: nat((s) => s.trim()),
    padStart: nat((s, a) => cap(s.padStart(Math.min(num(a[0]), STR_MAX), a[1] === undefined ? ' ' : str(a[1])))),
    split: nat((s, a) => (typeof a[0] === 'string' ? s.split(a[0]).slice(0, ARR_MAX) : [s])),
    concat: nat((s, a) => cap(s + a.map(str).join(''))),
});
const NUM_M = plain({
    toString: nat((n) => String(n)),
    toFixed: nat((n, a) => n.toFixed(Math.min(Math.max(num(a[0]) || 0, 0), 20))),
});
const ARR_M = plain({
    push: nat((arr, a) => { for (const v of a) { if (arr.length >= ARR_MAX) throw new Halt('массив'); arr.push(v); } return arr.length; }),
    pop: nat((arr) => arr.pop()),
    includes: nat((arr, a) => arr.includes(a[0])),
    indexOf: nat((arr, a) => arr.indexOf(a[0])),
    join: nat((arr, a) => cap(arr.map((x) => (x === null || x === undefined ? '' : str(x))).join(a[0] === undefined ? ',' : str(a[0])))),
    slice: nat((arr, a) => arr.slice(num(a[0]) || 0, a[1] === undefined ? undefined : num(a[1]))),
    concat: nat((arr, a) => arr.concat(...a.map((x) => (Array.isArray(x) ? x : [x]))).slice(0, ARR_MAX)),
    reverse: nat((arr) => arr.reverse()),
    // Колбэки зовём тем же обходчиком (последний аргумент естественных функций)
    map: nat((arr, a, it) => (a[0] instanceof Fn || a[0] instanceof Native ? arr.map((v, i) => it.call(a[0], undefined, [v, i, arr])) : arr.map(() => undefined))),
    forEach: nat((arr, a, it) => { arr.forEach((v, i) => call1(it, a[0], [v, i, arr])); }),
    filter: nat((arr, a, it) => arr.filter((v, i) => { const r = call1(it, a[0], [v, i, arr]); return r !== false && r !== 0 && r !== '' && r !== null && r !== undefined && !Number.isNaN(r); })),
});
const CALL_N = nat((fv, a, it) => it.call(fv, a[0], a.slice(1)));
const APPLY_N = nat((fv, a, it) => it.call(fv, a[0], Array.isArray(a[1]) ? a[1] : []));
const MATH = plain({
    min: nat((_t, a) => Math.min(...a.map(num))),
    max: nat((_t, a) => Math.max(...a.map(num))),
    ceil: nat((_t, a) => Math.ceil(num(a[0]))),
    floor: nat((_t, a) => Math.floor(num(a[0]))),
    round: nat((_t, a) => Math.round(num(a[0]))),
    abs: nat((_t, a) => Math.abs(num(a[0]))),
    randomInt: nat(() => 0),
    random: nat(() => 0),
});
const NO_OP = nat(() => undefined);
const PROMISE = plain({ all: NO_OP, allSettled: NO_OP, resolve: NO_OP, reject: NO_OP });
const BUILTINS = plain({
    Math: MATH,
    Promise: PROMISE,
    Number: nat((_t, a) => num(a[0])),
    String: nat((_t, a) => cap(str(a[0]))),
    Boolean: nat((_t, a) => !!a[0]),
    parseInt: nat((_t, a) => parseInt(str(a[0]), a[1] === undefined ? 10 : num(a[1]))),
    parseFloat: nat((_t, a) => parseFloat(str(a[0]))),
    isNaN: nat((_t, a) => Number.isNaN(num(a[0]))),
    Array: plain({ isArray: nat((_t, a) => Array.isArray(a[0])) }),
    NaN,
    Infinity,
    undefined,
});

function deepShare(v) {
    if (!v || typeof v !== 'object' || SHARED.has(v)) return v;
    SHARED.add(v);
    for (const k of Object.keys(v)) deepShare(v[k]);
    return v;
}
for (const o of [STR_M, NUM_M, ARR_M, MATH, PROMISE, BUILTINS, BUILTINS.Array]) SHARED.add(o);

// Копия состояния: общие (SHARED) таблицы и функции не копируем, остальное — с сохранением связей между объектами
function cloneVal(v, seen) {
    if (v === null || typeof v !== 'object') return v;
    if (SHARED.has(v) || v instanceof Fn || v instanceof Native || v instanceof Cls) return v;
    if (seen.has(v)) return seen.get(v);
    if (Array.isArray(v)) {
        const a = [];
        seen.set(v, a);
        for (const x of v) a.push(cloneVal(x, seen));
        return a;
    }
    const o = Object.create(null);
    seen.set(v, o);
    for (const k of Reflect.ownKeys(v)) o[k] = cloneVal(v[k], seen);
    return o;
}

// Картинка экрана: запись _name / _opacity — то, что делает setCG у уже показанной картинки; след уходит в ops
const PIC = new Cls('Picture');
PIC.onSet = (it, pic, key) => {
    if (key === '_name') it.ops.push({ ...it.snap(pic), op: 'show', _set: true });
    else if (key === '_opacity') {
        const last = it.ops[it.ops.length - 1];
        if (last && last._set && last.id === pic._id) { last.opacity = pic._opacity; last._set = false; } else it.ops.push({ op: 'move', id: pic._id, opacity: pic._opacity, duration: 0 });
    }
};
// Героиня «на новой установке»: числа — ноль, is*/has*/can* — false; вызов числа возвращает его же (proxyBabies() → 0)
const ACTOR = new Cls('Actor');
const FALSE_FN = nat(() => false);
ACTOR.missing = (key) => (/^(?:is|has|can)[A-Z_]/.test(key) ? FALSE_FN : 0);

// $gameSystem: настройки читаются из ConfigManager. Методы sys_<опция> игра часто прячет в запутанной части кода, где их
// не прочитать, но в самой игре они возвращают ConfigManager.<опция> (sys_music → music, sys_darkMode → darkmode)
const SYSTEM_FN = new Map();
function sysOption(key, it) {
    const m = /^sys_(\w+)$/.exec(key);
    if (!m) return undefined;
    if (!SYSTEM_FN.has(key)) {
        const want = m[1].toLowerCase();
        SYSTEM_FN.set(key, nat((_t, _a, interp) => {
            const cfg = interp.global('ConfigManager') || {};
            const name = Object.keys(cfg).find((k) => k.toLowerCase() === want) || Object.keys(cfg).find((k) => want.startsWith(k.toLowerCase()) && k.length >= 4);
            return name ? !!cfg[name] : false;
        }));
    }
    return SYSTEM_FN.get(key);
}

class Env {
    constructor(parent, fnScope, thisVal) { this.m = new Map(); this.parent = parent; this.fnScope = fnScope; this.thisVal = thisVal === undefined && parent ? parent.thisVal : thisVal; }
}

class Interp {
    constructor(spec, state, limit) {
        this.spec = spec;
        this.state = state;
        this.steps = 0;
        this.limit = limit;
        this.depth = 0;
        this.ops = [];
        this.missing = new Set();
        this.screen = this.makeScreen();
        this.actors = plain({
            actor: nat((_t, a) => {
                const k = String(a[0]);
                if (!own(state.actors, k)) { const o = Object.create(null); o[CLS] = ACTOR; Object.assign(o, state.g.$actorDefaults); state.actors[k] = o; }
                return state.actors[k];
            }),
        });
    }

    tick() { if (++this.steps > this.limit) throw new Halt('шаги'); }

    snap(p) { return { op: 'show', id: p._id, name: p._name, origin: p._origin, x: p._x, y: p._y, zx: p._scaleX, zy: p._scaleY, opacity: p._opacity, blend: p._blendMode }; }

    // $gameScreen: картинки лежат в state.pics, следы — в this.ops
    makeScreen() {
        const it = this;
        const pics = () => it.state.pics;
        return plain({
            picture: nat((_t, a) => (own(pics(), String(a[0])) ? pics()[String(a[0])] : undefined)),
            showPicture: nat((_t, a) => {
                const id = num(a[0]);
                if (!Number.isInteger(id) || id < 0 || id > 1000) return undefined;
                const p = Object.create(null);
                p[CLS] = PIC;
                Object.assign(p, { _id: id, _name: str(a[1]), _origin: num(a[2]) || 0, _x: num(a[3]) || 0, _y: num(a[4]) || 0, _scaleX: a[5] === undefined ? 100 : num(a[5]), _scaleY: a[6] === undefined ? 100 : num(a[6]), _opacity: a[7] === undefined ? 255 : num(a[7]), _blendMode: num(a[8]) || 0 });
                pics()[String(id)] = p;
                it.ops.push(it.snap(p));
                return undefined;
            }),
            movePicture: nat((_t, a) => {
                const p = pics()[String(num(a[0]))];
                if (!p) return undefined;
                p._origin = num(a[1]) || 0;
                p._x = num(a[2]) || 0;
                p._y = num(a[3]) || 0;
                p._scaleX = num(a[4]);
                p._scaleY = num(a[5]);
                p._opacity = num(a[6]);
                p._blendMode = num(a[7]) || 0;
                // Цель движения игра применяет в конце кадра и она перебивает setCG того же кадра (см. концовку run)
                p._tgt = p._opacity;
                it.ops.push({ ...it.snap(p), op: 'move', duration: a[8] === undefined ? 0 : num(a[8]) });
                return undefined;
            }),
            erasePicture: nat((_t, a) => {
                const k = String(num(a[0]));
                if (own(pics(), k)) { delete pics()[k]; it.ops.push({ op: 'erase', id: num(a[0]) }); }
                return undefined;
            }),
        });
    }

    // ---- доступ к свойствам ----
    get(o, k) {
        if (o === null || o === undefined) return undefined;
        if (o instanceof Cls && k === 'prototype') return o.proto;
        if (typeof k !== 'number') { k = typeof k === 'string' ? k : str(k); if (BLOCKED.has(k)) return undefined; }
        switch (typeof o) {
            case 'string': {
                if (k === 'length') return o.length;
                const i = idx(k);
                if (i >= 0) return o[i];
                return own(STR_M, k) ? this.bind(STR_M[k], o) : undefined;
            }
            case 'number': case 'boolean': return own(NUM_M, k) ? this.bind(NUM_M[k], o) : undefined;
            case 'object': {
                if (Array.isArray(o)) {
                    if (k === 'length') return o.length;
                    const i = idx(k);
                    if (i >= 0) return o[i];
                    return own(ARR_M, k) ? this.bind(ARR_M[k], o) : undefined;
                }
                if (o instanceof Fn || o instanceof Native) {
                    if (k === 'call') return this.bind(CALL_N, o);
                    if (k === 'apply') return this.bind(APPLY_N, o);
                    return undefined;
                }
                if (o instanceof Cls) return undefined;
                const key = String(k);
                if (own(o, key)) return o[key];
                const c = o[CLS];
                if (c) {
                    const m = c.find(key);
                    if (m) return m;
                    if (c.missing) return c.missing(key, this);
                }
                return undefined;
            }
            default: return undefined;
        }
    }

    // Встроенный метод со своим получателем: this уходит первым аргументом естественной функции
    bind(n, self) { return nat((_t, a, it) => n.f(self, a, it)); }

    set(o, k, v) {
        if (o === null || typeof o !== 'object' || SHARED.has(o) || o instanceof Fn || o instanceof Native || o instanceof Cls) return;
        if (typeof v === 'string') cap(v);
        if (Array.isArray(o)) { const i = idx(k); if (i >= 0 && i < ARR_MAX) o[i] = v; return; }
        const key = typeof k === 'string' ? k : str(k);
        if (BLOCKED.has(key)) return;
        o[key] = v;
        const c = o[CLS];
        if (c && c.onSet) c.onSet(this, o, key);
    }

    // ---- вызовы ----
    call(fv, thisV, args) {
        if (fv instanceof Native) return fv.f(thisV, args, this);
        // Вызов числа или true/false (поле героини, которое код зовёт методом) отдаёт само значение
        if (typeof fv === 'number' || typeof fv === 'boolean') return fv;
        if (!(fv instanceof Fn)) return undefined;
        if (++this.depth > DEPTH_MAX) throw new Halt('глубина');
        try {
            const node = fv.node;
            const env = new Env(fv.env, true, node.arrow ? fv.thisVal : thisV);
            node.params.forEach((p, i) => {
                let v = args[i];
                if (v === undefined && p.d) v = this.ev(p.d, env);
                env.m.set(p.n, v);
            });
            const r = this.run(node.body, env);
            return r instanceof Ctl && r.t === 'r' ? r.v : undefined;
        } finally { this.depth--; }
    }

    // new: объект с классом; тело конструктора — как есть (initialize сам по себе не зовётся, как и в игре)
    construct(f, args) {
        const o = Object.create(null);
        if (f instanceof Cls) {
            o[CLS] = f;
            if (f.ctor) this.call(f.ctor, o, args);
        } else if (f === BUILTINS.Promise) return plain({});
        return o;
    }

    global(name) {
        const g = this.state.g;
        if (own(g, name)) return g[name];
        const sp = this.spec;
        if (sp.fns.has(name)) return sp.fns.get(name);
        if (sp.classes.has(name)) return sp.classes.get(name);
        if (name === '$gameScreen') return this.screen;
        if (name === '$gameActors') return this.actors;
        if (name === 'ConfigManager') return sp.config;
        if (own(BUILTINS, name)) return BUILTINS[name];
        return undefined;
    }

    lookup(name, env) {
        for (let e = env; e; e = e.parent) if (e.m.has(name)) return e.m.get(name);
        return this.global(name);
    }

    assignId(name, v, env) {
        for (let e = env; e; e = e.parent) if (e.m.has(name)) { e.m.set(name, v); return; }
        if (!BLOCKED.has(name)) this.state.g[name] = v;
    }

    declare(name, v, env, isVar) {
        let e = env;
        if (isVar) while (!e.fnScope && e.parent) e = e.parent;
        e.m.set(name, v);
    }

    // ---- утверждения ----
    run(list, env) {
        for (const s of list) {
            const r = this.exec(s, env);
            if (r) return r;
        }
        return undefined;
    }

    exec(n, env) {
        this.tick();
        switch (n.k) {
            case 'expr': this.ev(n.e, env); return undefined;
            case 'var':
                for (const [name, init] of n.d) this.declare(name, init ? this.ev(init, env) : undefined, env, n.kind === 'var');
                return undefined;
            case 'fndecl': this.declare(n.name, new Fn(n.fn, env, env.thisVal), env, true); return undefined;
            case 'ret': return new Ctl('r', n.e ? this.ev(n.e, env) : undefined);
            case 'break': return BREAK;
            case 'continue': return CONT;
            case 'empty': return undefined;
            case 'throw': this.ev(n.e, env); throw new ThrowSignal();
            case 'block': return this.run(n.b, new Env(env, false));
            case 'if': {
                if (this.truthy(this.ev(n.c, env))) return this.exec(n.a, env);
                return n.b ? this.exec(n.b, env) : undefined;
            }
            case 'for': {
                const e = new Env(env, false);
                if (n.init) this.exec(n.init, e);
                for (;;) {
                    this.tick();
                    if (n.c && !this.truthy(this.ev(n.c, e))) break;
                    const r = this.exec(n.b, e);
                    if (r === BREAK) break;
                    if (r && r !== CONT) return r;
                    if (n.u) this.ev(n.u, e);
                }
                return undefined;
            }
            case 'while': case 'dowhile': {
                let first = n.k === 'dowhile';
                for (;;) {
                    this.tick();
                    if (!first && !this.truthy(this.ev(n.c, env))) break;
                    first = false;
                    const r = this.exec(n.b, env);
                    if (r === BREAK) break;
                    if (r && r !== CONT) return r;
                }
                return undefined;
            }
            case 'forof': case 'forin': {
                const src = this.ev(n.src, env);
                let items = [];
                if (n.k === 'forof') items = Array.isArray(src) ? src.slice() : typeof src === 'string' ? [...src] : [];
                else if (Array.isArray(src)) items = src.map((_v, i) => String(i));
                else if (src && typeof src === 'object' && !(src instanceof Fn) && !(src instanceof Native)) items = Object.keys(src);
                for (const it of items) {
                    this.tick();
                    const e = new Env(env, false);
                    e.m.set(n.n, it);
                    const r = this.exec(n.b, e);
                    if (r === BREAK) break;
                    if (r && r !== CONT) return r;
                }
                return undefined;
            }
            case 'switch': {
                const d = this.ev(n.d, env);
                const e = new Env(env, false);
                let at = -1;
                for (let i = 0; i < n.cases.length && at < 0; i++) {
                    const c = n.cases[i];
                    if (c.test && this.ev(c.test, e) === d) at = i;
                }
                if (at < 0) at = n.cases.findIndex((c) => !c.test);
                if (at < 0) return undefined;
                for (let i = at; i < n.cases.length; i++) {
                    const r = this.run(n.cases[i].body, e);
                    if (r === BREAK) return undefined;
                    if (r) return r;
                }
                return undefined;
            }
            case 'try': {
                let r;
                try {
                    r = this.run(n.b, new Env(env, false));
                } catch (e) {
                    if (!(e instanceof ThrowSignal) || !n.h) throw e;
                    const he = new Env(env, false);
                    if (n.name) he.m.set(n.name, undefined);
                    r = this.run(n.h, he);
                } finally {
                    if (n.f) { const fr = this.run(n.f, new Env(env, false)); if (fr) r = fr; }
                }
                return r;
            }
            default: throw new Halt('утверждение ' + n.k);
        }
    }

    truthy(v) { return !!v && !(typeof v === 'number' && Number.isNaN(v)); }

    // ---- выражения ----
    ev(n, env) {
        this.tick();
        switch (n.k) {
            case 'lit': return n.v;
            case 'id': return this.lookup(n.n, env);
            case 'this': return env.thisVal;
            case 'tpl': {
                let s = n.q[0];
                for (let i = 0; i < n.e.length; i++) s += str(this.ev(n.e[i], env)) + n.q[i + 1];
                return cap(s);
            }
            case 'arr': return n.e.map((x) => this.ev(x, env));
            case 'obj': {
                const o = Object.create(null);
                for (const [k, v] of n.p) if (!BLOCKED.has(k)) o[k] = this.ev(v, env);
                return o;
            }
            case 'fn': return new Fn(n, env, env.thisVal);
            case 'mem': return this.get(this.ev(n.o, env), n.c ? this.ev(n.p, env) : n.p);
            case 'call': return this.callExpr(n, env);
            case 'new': {
                const f = this.ev(n.f, env);
                return this.construct(f, n.a.map((x) => this.ev(x, env)));
            }
            case 'un': return this.unary(n, env);
            case 'upd': {
                const old = num(this.ev(n.a, env));
                const nv = n.op === '++' ? old + 1 : old - 1;
                this.store(n.a, nv, env);
                return n.pre ? nv : old;
            }
            case 'bin': return binop(n.op, this.ev(n.l, env), this.ev(n.r, env));
            case 'log': {
                const l = this.ev(n.l, env);
                if (n.op === '&&') return this.truthy(l) ? this.ev(n.r, env) : l;
                if (n.op === '||') return this.truthy(l) ? l : this.ev(n.r, env);
                return l === null || l === undefined ? this.ev(n.r, env) : l;
            }
            case 'cond': return this.truthy(this.ev(n.t, env)) ? this.ev(n.a, env) : this.ev(n.b, env);
            case 'seq': { let v; for (const x of n.e) v = this.ev(x, env); return v; }
            case 'asg': {
                let v;
                if (n.op === '=') v = this.ev(n.r, env);
                else {
                    const cur = this.ev(n.l, env);
                    const op = n.op.slice(0, -1);
                    if (op === '&&') v = this.truthy(cur) ? this.ev(n.r, env) : cur;
                    else if (op === '||') v = this.truthy(cur) ? cur : this.ev(n.r, env);
                    else if (op === '??') v = cur === null || cur === undefined ? this.ev(n.r, env) : cur;
                    else v = binop(op, cur, this.ev(n.r, env));
                }
                this.store(n.l, v, env);
                return v;
            }
            default: throw new Halt('выражение ' + n.k);
        }
    }

    store(target, v, env) {
        if (target.k === 'id') this.assignId(target.n, v, env);
        else this.set(this.ev(target.o, env), target.c ? this.ev(target.p, env) : target.p, v);
    }

    unary(n, env) {
        if (n.op === 'typeof') {
            if (n.a.k === 'id') {
                const v = this.lookup(n.a.n, env);
                return this.typeOf(v);
            }
            return this.typeOf(this.ev(n.a, env));
        }
        if (n.op === 'delete') {
            if (n.a.k === 'mem') {
                const o = this.ev(n.a.o, env);
                const k = n.a.c ? this.ev(n.a.p, env) : n.a.p;
                if (o && typeof o === 'object' && !Array.isArray(o) && !SHARED.has(o) && typeof k === 'string' && !BLOCKED.has(k)) delete o[k];
            }
            return true;
        }
        const v = this.ev(n.a, env);
        switch (n.op) {
            case '!': return !this.truthy(v);
            case '-': return -num(v);
            case '+': return num(v);
            case '~': return ~num(v);
            case 'void': return undefined;
            default: return v; // await: подгрузка у нас мгновенная
        }
    }

    typeOf(v) {
        if (v === null) return 'object';
        if (v instanceof Fn || v instanceof Native) return 'function';
        return typeof v;
    }

    callExpr(n, env) {
        const f = n.f;
        let thisV;
        let fv;
        if (f.k === 'mem') {
            thisV = this.ev(f.o, env);
            fv = this.get(thisV, f.c ? this.ev(f.p, env) : f.p);
            if (fv === undefined && thisV && typeof thisV === 'object' && thisV[CLS] && thisV[CLS] !== PIC && thisV[CLS] !== ACTOR && !f.c) this.missing.add(`${thisV[CLS].name}.${f.p}`);
        } else {
            fv = this.ev(f, env);
            if (fv === undefined && f.k === 'id') this.missing.add(f.n);
        }
        return this.call(fv, thisV, n.a.map((x) => this.ev(x, env)));
    }
}

class ThrowSignal extends Error {}

// ---------------------------------------------------------------------------------------------------------------------
// Извлечение из кода

// Выражение-обход: все имена и все вызываемые имена (для поиска нужных помощников и экземпляров)
function walk(node, ids, calls) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const x of node) walk(x, ids, calls); return; }
    if (node.k === 'id') ids.add(node.n);
    if (node.k === 'call' && node.f && node.f.k === 'id') calls.add(node.f.n);
    for (const k of Object.keys(node)) if (node[k] && typeof node[k] === 'object') walk(node[k], ids, calls);
}

const esc = (s) => s.replace(/[$\\^.*+?()[\]{}|]/g, '\\$&');

// Позиция «function Имя(» как отдельного слова
function findFunction(code, name) {
    const needle = `function ${name}(`;
    let at = code.indexOf(needle);
    while (at > 0 && /[\w$.]/.test(code[at - 1])) at = code.indexOf(needle, at + 1);
    return at;
}

// Признаки системы: без них код не наш и больше ничего не читаем
function hasAnchors(code) {
    return code.includes('CG_LAYER') && code.includes('CG_POSES') && code.includes('setCGPath') && /["']loadCG["']/.test(code);
}

function detect(code) {
    if (typeof code !== 'string' || !hasAnchors(code)) return null;
    try { return build(code); } catch (e) { if (e instanceof Halt || e instanceof ParseError) return null; throw e; }
}

function build(code) {
    const spec = { classes: new Map(), fns: new Map(), layer: [], poses: [], instances: [], words: new Set(['loadCG']), config: plain({}), pluginCommand: null, broken: [], unknown: [] };
    const ids = new Set();
    const calls = new Set();
    const note = (name) => spec.broken.push(name);
    const clsOf = (name) => { if (!spec.classes.has(name)) spec.classes.set(name, new Cls(name)); return spec.classes.get(name); };

    // 1) таблицы слоёв и поз: «CG_LAYER[101]={…}», «CG_POSES[1]={…}»
    const layerStmts = [];
    for (const m of code.matchAll(/\bCG_LAYER\[(\d+)\]\s*=(?!=)/g)) {
        const r = parseAt(code, m.index);
        if (r) layerStmts.push(r.node); else note(`CG_LAYER[${m[1]}]`);
    }
    for (const m of code.matchAll(/\bCG_POSES\[(\d+)\]\s*=(?!=)/g)) {
        const r = parseAt(code, m.index);
        if (r) { spec.poses.push(r.node); walk(r.node, ids, calls); } else note(`CG_POSES[${m[1]}]`);
    }
    if (!layerStmts.length || !spec.poses.length) return null;

    // 2) методы классов «Имя.prototype.метод=function…»; сначала все кандидаты по именам, нужные классы — потом
    const protoAt = [];
    for (const m of code.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\.prototype\.([A-Za-z_$][\w$]*)\s*=\s*(?=(?:async\s+)?function\b)/g)) protoAt.push({ cls: m[1], name: m[2], at: m.index + m[0].length });

    // 3) экземпляры «let $CG102=new CG_102» — по именам, которые зовёт код
    const instOf = new Map();
    for (const m of code.matchAll(/\b(?:let|var|const)\s+(\$[\w$]*)\s*=\s*new\s+([A-Za-z_$][\w$]*)/g)) if (!instOf.has(m[1])) instOf.set(m[1], m[2]);
    const want = new Set(['$CGi']);
    for (const n of ids) if (instOf.has(n)) want.add(n);
    const classNames = new Set(['CG_System', 'Game_System', 'Game_Interpreter']);
    for (const n of want) if (instOf.has(n)) { spec.instances.push({ name: n, cls: instOf.get(n) }); classNames.add(instOf.get(n)); }

    // Родство классов: «X.prototype=Object.create(Y.prototype)» и «X.prototype.m=Y.prototype.m» / «X.prototype.m=ГлобальнаяФункция»;
    // классы-источники тоже нужны
    const parentOf = new Map();
    for (const m of code.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\.prototype\s*=\s*Object\.create\(\s*([A-Za-z_$][\w$]*)\.prototype\s*\)/g)) parentOf.set(m[1], m[2]);
    const aliases = [];
    for (const m of code.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\.prototype\.([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)(?:\.prototype\.([A-Za-z_$][\w$]*))?\s*(?=[;,}])/g)) {
        if (m[3] === 'function' || m[3] === 'async' || m[3] === 'null' || m[3] === 'true' || m[3] === 'false' || m[3] === 'undefined') continue;
        aliases.push({ cls: m[1], name: m[2], from: m[3], fromName: m[4] });
    }
    for (let grow = true; grow;) {
        grow = false;
        const add = (n) => { if (!classNames.has(n)) { classNames.add(n); grow = true; } };
        for (const [c, par] of parentOf) if (classNames.has(c)) add(par);
        for (const a of aliases) if (classNames.has(a.cls) && a.fromName) add(a.from);
    }

    // Методы нужных классов. Game_Interpreter — только про CG; pluginCommand — тот, где «loadCG»; Game_System — sys_*
    const parsed = [];
    for (const p of protoAt) {
        if (!classNames.has(p.cls)) continue;
        if (p.cls === 'Game_System' && !/^sys_/.test(p.name)) continue;
        const r = parseFnAt(code, p.at);
        if (!r) { if (p.cls !== 'Game_Interpreter' || /CG/.test(p.name) || p.name === 'pluginCommand') note(`${p.cls}.${p.name}`); continue; }
        const text = code.slice(p.at, r.end);
        if (p.cls === 'Game_Interpreter') {
            if (p.name === 'pluginCommand') { if (!/["']loadCG["']/.test(text)) continue; } else if (!/CG/.test(p.name)) continue;
        }
        parsed.push({ ...p, fn: r.fn, text });
    }
    for (const p of parsed) {
        walk(p.fn, ids, calls);
        const cls = clsOf(p.cls);
        const fnv = new Fn(p.fn, null, undefined);
        if (p.name === 'pluginCommand') {
            spec.pluginCommand = fnv;
            for (const m of p.text.matchAll(/\bcase\s*(["'])([^"']+)\1/g)) spec.words.add(m[2]);
        }
        cls.methods.set(p.name, fnv);
    }
    if (!spec.pluginCommand) return null;
    for (const n of classNames) clsOf(n);

    // Конструкторы «function CG_102(){}» и помощники «function setCG(…)»: что зовёт код с CG/XRAY в имени
    const helper = (name) => {
        if (spec.fns.has(name)) return;
        const at = findFunction(code, name);
        if (at < 0) return;
        const r = parseAt(code, at);
        if (!r || r.node.k !== 'fndecl') { note(name); return; }
        walk(r.node.fn, ids, calls);
        spec.fns.set(name, new Fn(r.node.fn, null, undefined));
    };
    for (const n of classNames) {
        const at = findFunction(code, n);
        if (at < 0) continue;
        const r = parseAt(code, at);
        if (r && r.node.k === 'fndecl') spec.classes.get(n).ctor = new Fn(r.node.fn, null, undefined);
    }
    for (let round = 0; round < 4; round++) {
        const before = spec.fns.size;
        for (const n of [...calls]) if (/CG|XRAY/i.test(n) && !/preload|purge/i.test(n) && !spec.classes.has(n)) helper(n);
        if (spec.fns.size === before) break;
    }

    for (const n of ids) if (/CG|XRAY/i.test(n) && !/preload|purge/i.test(n) && !spec.classes.has(n)) helper(n);
    for (const [c, par] of parentOf) if (classNames.has(c)) clsOf(c).parent = clsOf(par);
    for (let pass = 0; pass < 4; pass++) {
        for (const a of aliases) {
            if (!classNames.has(a.cls) || clsOf(a.cls).methods.has(a.name)) continue;
            const v = a.fromName ? clsOf(a.from).find(a.fromName) : spec.fns.get(a.from);
            if (v) clsOf(a.cls).methods.set(a.name, v);
        }
    }

    // 4) настройки «ConfigManager.xray=true» — как на новой установке
    for (const m of code.matchAll(/(?<=^|[;}\n])ConfigManager\.([\w$]+)=(true|false|-?\d+(?:\.\d+)?)(?=[;,}\n])/g)) {
        if (!own(spec.config, m[1])) spec.config[m[1]] = m[2] === 'true' ? true : m[2] === 'false' ? false : Number(m[2]);
    }
    deepShare(spec.config);

    // 5) таблицы слоёв считаем один раз и делаем общими
    const state = { g: Object.create(null), pics: {}, actors: {}, n: 0 };
    state.g.CG_LAYER = [];
    const it = new Interp(spec, state, STEP_COMMAND * 4);
    const env = new Env(null, true, undefined);
    for (const s of layerStmts) it.exec(s, env);
    spec.layer = deepShare(state.g.CG_LAYER);
    spec.unknown = [...new Set(spec.broken)];
    return spec;
}

// ---------------------------------------------------------------------------------------------------------------------
// Выполнение

// Начало сценария: экземпляры классов, $CGi, таблица поз; игра «только что запущена»
function newState(spec, opts = {}) {
    const state = { g: Object.create(null), pics: {}, actors: {}, n: 0 };
    const it = new Interp(spec, state, STEP_COMMAND * 4);
    state.g.CG_LAYER = spec.layer;
    state.g.CG_POSES = [];
    state.g.Micoomer = Object.create(null);
    // Поля героини вместо нулей, например { proxyBabies: 1, bellysize: 3 }: для сцен родов нужен хотя бы один ребёнок
    state.g.$actorDefaults = Object.assign(Object.create(null), opts.actor);
    // Настройки — копия на сценарий: opts.config (например { xray: false }) перекрывает значения новой установки
    state.g.ConfigManager = Object.assign(Object.create(null), spec.config, opts.config);
    state.g.$gameTemp = Object.create(null);
    const sys = Object.create(null);
    sys[CLS] = spec.classes.get('Game_System');
    if (!sys[CLS].missing) sys[CLS].missing = sysOption;
    state.g.$gameSystem = sys;
    for (const i of spec.instances) state.g[i.name] = it.construct(spec.classes.get(i.cls) || undefined, []);
    const env = new Env(null, true, undefined);
    for (const s of spec.poses) it.exec(s, env);
    return state;
}

// Картинки, которые уже лежат на экране у вызывающего: Map или объект «номер → { name, o, x, y, zx, zy, op, b }»
function loadPics(into, pics) {
    const entries = pics instanceof Map ? [...pics.entries()] : Object.entries(pics);
    const out = {};
    for (const [id, p] of entries) {
        if (!p || !p.name) continue;
        const o = Object.create(null);
        o[CLS] = PIC;
        Object.assign(o, { _id: Number(id), _name: String(p.name), _origin: p.o || 0, _x: p.x || 0, _y: p.y || 0, _scaleX: p.zx === undefined ? 100 : p.zx, _scaleY: p.zy === undefined ? 100 : p.zy, _opacity: p.op === undefined ? 255 : p.op, _blendMode: p.b || 0 });
        out[String(id)] = o;
    }
    into.pics = out;
}

// Одна плагинная команда. Состояние не меняется: возвращается его копия. Лимит исчерпан или код упал — состояние то же,
// ops пустые, halted: true. pics (необязательно) — что сейчас на экране у вызывающего; без них берутся свои картинки
function run(spec, state, command, args, pics) {
    if (!spec || !state) return { state, ops: [], missing: [], halted: false };
    if (state.n > STEP_SCENE) return { state, ops: [], missing: [], halted: true };
    const next = cloneVal(state, new Map());
    if (pics) loadPics(next, pics);
    const it = new Interp(spec, next, STEP_COMMAND);
    try {
        const self = Object.create(null);
        self[CLS] = spec.classes.get('Game_Interpreter');
        it.call(spec.pluginCommand, self, [String(command), (args || []).map(String)]);
        // Цель movePicture применяется в конце кадра и перебивает setCG того же кадра («head 2» прячет лицо)
        for (const k of Object.keys(next.pics)) {
            const p = next.pics[k];
            if (p._tgt !== undefined) {
                if (p._opacity !== p._tgt) { p._opacity = p._tgt; it.ops.push({ op: 'move', id: p._id, opacity: p._tgt, duration: 0 }); }
                delete p._tgt;
            }
        }
    } catch (e) {
        if (e instanceof Halt || e instanceof ThrowSignal) return { state, ops: [], missing: [...it.missing], halted: e instanceof Halt };
        throw e;
    }
    next.n += it.steps;
    const ops = it.ops.map((o) => { const c = { ...o }; delete c._set; return c; });
    return { state: next, ops, missing: [...it.missing], halted: false };
}

// ---------------------------------------------------------------------------------------------------------------------
// Чтение кода игры

// Верхний уровень js/: сборник игры вроде game.js, без ядра движка, загрузчиков и js/libs. Читаем как galleryPose.pluginCode
async function readCode(root) {
    const dir = path.join(root, 'js');
    let names = [];
    try { names = (await fsp.readdir(dir, { withFileTypes: true })).filter((d) => d.isFile() && /\.js$/i.test(d.name) && !ENGINE_JS.test(d.name)).map((d) => d.name).sort(); } catch { return ''; }
    const out = [];
    let total = 0;
    for (const n of names) {
        try {
            const size = (await fsp.stat(path.join(dir, n))).size;
            if (size > FILE_MAX || total + size > CODE_MAX) continue;
            out.push(await readGameText(root, path.join(dir, n)));
            total += size;
        } catch { /* следующий */ }
    }
    return out.join('\n');
}

// Версия правил этой системы: поднимаем, когда меняется то, как мы собираем из кода сцены. Сборка игры с такой системой
// помнит её в оглавлении (index.codeCg); другое число — игра соберётся заново один раз, остальные игры это не касается
const CODE_CG_VERSION = 1;

// Плагин включён в списке игры: «{name:"Имя",status:true» — в js/plugins.js ключи то с кавычками, то без, а у Cobalt Reach список лежит внутри самого game.js (код вокруг него как данные не разобрать). Имя сравниваем целиком (допускаем папку
// перед ним). Порядок ключей любой: имя и сразу status, или status дальше в той же записи — Drill_up пишет
// «{"description":…,"name":…,"parameters":{…},"status":true}» (параметры с вложенными скобками до двух уровней)
function pluginOn(code, name) {
    const re = new RegExp(`\\{\\s*["']?name["']?\\s*:\\s*["'](?:[^"'\\\\]*/)?${name}["']\\s*,\\s*["']?status["']?\\s*:\\s*true\\b`);
    const late = new RegExp(`\\{[^{}]*["']?name["']?\\s*:\\s*["'](?:[^"'\\\\]*/)?${name}["'](?:[^{}]|\\{(?:[^{}]|\\{[^{}]*\\})*\\})*?["']?status["']?\\s*:\\s*true\\b`);
    return re.test(code) || late.test(code);
}

// Код игры → спецификация системы CG или null. К ней — какие картинные плагины игра объявила (plugins): их команды
// («ShowPicture» Gimmer_FolderPictures, «MovePicture» TDDP_MovePictureEx) читаем только у игры с такой системой
async function load(root) {
    const code = await readCode(root);
    // У обычной игры в js/ сверху только движок (его не читаем) или пара своих файлов: без якоря разбор не начинаем
    if (!code.includes('CG_POSES')) return null;
    const spec = detect(code);
    if (!spec) return null;
    spec.plugins = { gimmer: pluginOn(code, 'Gimmer_FolderPictures'), tddp: pluginOn(code, 'TDDP_MovePictureEx') };
    return spec;
}

module.exports = { detect, newState, run, readCode, load, pluginOn, CODE_CG_VERSION, STEP_COMMAND, STEP_SCENE };
