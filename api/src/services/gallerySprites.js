'use strict';
// Пиксельные сцены на карте: анимация спрайта события (лист в img/characters), которую крутит сцена. Кадр — клетка листа,
// а порядок и темп задают команды события: маршрут («Сменить изображение», повороты, шаг на месте, ожидание), ожидания списка,
// реплики и смена страниц по своим переключателям. Игру не запускаем: прогон по правилам движка MV/MZ (Game_CharacterBase,
// Game_Character, Game_Event) — только то, что меняет картинку спрайта, по кадрам игры (60 в секунду).
// Ответ — альбомы-анимации в общем виде (files — разные кадры, seq — порядок показа с повторами, delays — миллисекунды на показ,
// fps — средний темп для старых клиентов). Кадр — склейка «@cg/…» из одного слоя: клетка листа (cell с сеткой «g12x8k4»:
// 12×8 клеток, увеличение в 4 раза ближайшим соседом, режет sheetCells) в окне размером с клетку (crop). Файлы игры только читаем.
// Строго против мусора: двери, сундуки, огонь, люди, которые ходят или оглядываются, альбомами не становятся (accept, ниже).
// Листы плагинов кадров (MoreCharacterFrames, GALV_CharacterFrames) режутся и крутятся по правилам плагина (frameRules), а их
// страницы с шагом на месте — отдельные анимации-петли (loopPass): автор нарисовал там кадры сцены. Так же — страницы листов «$»,
// которые сами крутят свой лист повторяемым маршрутом поворотов (Marble Vale): все такие страницы события — один альбом
const fsp = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const { readGameJson, readGameText } = require('../utils/gameData.js');
const { pluginEntries } = require('../utils/pluginEntries.js');
const { charCell } = require('./mapFloor.js');
const scenes = require('./galleryScenes.js');

const TICK_MS = 1000 / 60;
// Реплика или выбор: сколько игрок читает, а спрайт тем временем крутится (время чтения неизвестно — полторы секунды)
const MSG_TICKS = 90;
const SCENE_TICKS = 60 * 240;     // предел прогона одной сцены: четыре минуты игры
const ROUTE_WAIT_MAX = 60 * 20;   // «ждать завершения» у маршрута-петли игра ждала бы вечно
const CE_DEPTH = 3;               // вложенность общих событий (117)
const CHAIN_MAX = 8;              // страниц одного события подряд (свои переключатели A → B → C)
const STARTS_MAX = 3000;          // сцен на игру: у испорченных данных предела нет
// Альбом: не меньше MIN_CELLS разных клеток (дверь, сундук, ворота — 4: вниз, влево, вправо, вверх; огонь — 3), не короче
// MIN_TICKS (дверь открывается за четверть секунды) и круг из кадров разных рядов, который идёт подряд не меньше MIN_LOOPS раз
// (дверь, рычаг, сундук открываются один раз; шаг на месте — круг в одном ряду: так светятся кристаллы, мигают мониторы,
// горит огонь). Кадр мельче 2 кадров игры — переход (смена картинки на кадр раньше поворота), его время отходит соседу
const MIN_CELLS = 6;
const MIN_TICKS = 240;
const MIN_LOOPS = 3;
const SHORT_TICKS = 2;
// Маршрут-кадры: не меньше трёх смен картинки (поворот, смена изображения), и все ожидания между ними — не дольше FRAME_WAIT
// (у сцен 3–10 кадров, у задержки перед финалом — 30). Человек, который оглядывается в сценке, ждёт секундами
const FRAME_VISUALS = 3;
const FRAME_WAIT = 30;
// Без смены изображения (одни повороты и шаг на месте) — спрайт крупнее клетки карты: в четверть шире или в полтора раза выше.
// Обычный человек — ровно клетка (48×48), у высоких наборов — 48×64
const BIG_W = 1.25;
const BIG_H = 1.5;
// Спрайт людей (двое в сцене — до трёх клеток карты в ширину) не больше HUGE клеток карты по каждой стороне
const HUGE = 4;
// Набор клеток, который почти весь (OVERLAP) уже в большем альбоме, — та же анимация (сброс комнаты воспоминаний в начало,
// сюжетный показ сцены из комнаты) — не второй альбом
const OVERLAP = 0.75;
const FINAL_TICKS = 180;          // последняя страница сцены крутится сама — три секунды её круга
const PREROLL = 120;              // анимация на месте до запуска сцены игроком — две секунды
const STAND_TICKS = 600;          // анимация на месте без сцены — десять секунд игры
const LOOP_KEEP = 4;              // одинаковых кругов подряд в альбоме — не больше
const LOOP_SPAN = 64;             // длина круга, который ищем, — в показах
const SEQ_MAX = 720;              // показов в альбоме
const ZOOM_MAX = 4;               // увеличение клетки ближайшим соседом: потери WebP на пиксельной графике мельче точки рисунка
// Петля листа плагина кадров — клетка не больше LOOP_HUGE клеток карты по каждой стороне: двое и дверь, футон, палатка (у Dusk River тени за раздвижной дверью — 240×187, палатка — 240×240 при клетке карты 48). Крупнее — босс, корабль, здание (дракон
// Thistle Reach — 520×336), не сцена
const LOOP_HUGE = 5;
// Лист плагина кадров на стольких событиях игры и больше — декорация (фонари Dusk River стоят на 324 и 50 событиях, листы
// сцен — на 1–12): та же лампа или факел на каждой улице, а не сцена
const SPREAD_MAX = 16;
// Петля своего маршрута поворотов на обычном листе «$» (loopPass): клетка не мельче LOOP_MIN клетки карты хотя бы по одной
// стороне (ноты, искры, значки — 24 px). Стадия события, где петля уже взята, может ждать кадр до STAGE_WAIT: медленные
// 2-кадровые стадии сцен ждут 35–45, а человек, который оглядывается, — секундами
const LOOP_MIN = 0.75;
const STAGE_WAIT = 60;
const MOVE = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
const TURN = { 16: 2, 17: 4, 18: 6, 19: 8 };
const RIGHT90 = { 2: 4, 4: 8, 6: 2, 8: 6 };
const LEFT90 = { 2: 6, 4: 2, 6: 8, 8: 4 };
const VISUAL = new Set([16, 17, 18, 19, 20, 21, 22, 41]);
const asArray = (v) => (Array.isArray(v) ? v : []);
const DIRS = [2, 4, 6, 8];

// --- Плагины кадров листа (включённые в js/plugins.js). Код плагинов не исполняем: правила те же, что в их коде.
// MoreCharacterFrames (Shaz): «[D L R U]» в имени листа — кадров в ряду каждого направления; круг 0…N−1 вместо 0 1 2 1, показ
// кадра p < N ? p : 0, клетка — ширина листа / N (лист с «$»: один персонаж). GALV_CharacterFrames (MV) и GALV_CharacterFramesMZ:
// «%(n)» в имени (у MZ символ — параметр fileSymbol): n кадров на персонажа, у листа с «$» n столбцов, иначе 4n; ожидание кадра —
// обычное минус «Frame Speed Modifier» (f · 0,8), у MZ исходный кадр — 0. StepSpeed (yana): заметка события <StepSpeed:x> или
// <足踏み速度:x> умножает ожидание кадра на x. Ответ — правила игры или null (ни одного такого плагина)
const MCF = /\[(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\]/;
function frameRules(entries) {
    const list = asArray(entries);
    const at = (re) => list.findIndex((p) => p && p.status === true && re.test(String(p.name || '')));
    const mcf = at(/(?:^|\/)MoreCharacterFrames$/) >= 0;
    const gi = at(/(?:^|\/)GALV_CharacterFrames(?:MZ)?$/i);
    const si = at(/(?:^|\/)StepSpeed$/);
    let galv = null;
    if (gi >= 0) {
        const prm = list[gi].parameters || {};
        const sym = String(prm.fileSymbol ?? '%').trim() || '%';
        // late — Galv стоит ниже StepSpeed и вычитает из уже умноженного ожидания (порядок обёрток animationWait)
        galv = { re: new RegExp(`${sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\((.*)\\)`, 'i'), mod: String(prm['Frame Speed Modifier'] ?? prm.fSpeedMod ?? 'f * 0.8'),
            zero: /MZ$/i.test(String(list[gi].name)), late: si >= 0 && gi > si };
    }
    if (!mcf && !galv && si < 0) return null;
    return { mcf, galv, stepSpeed: si >= 0, memo: new Map() };
}

// Кадров в ряду листа name по направлению dir у плагина кадров; 0 — обычный лист (3 кадра, показ 0 1 2 1)
function framesOf(rule, name, dir) {
    if (!rule || !name || (!rule.mcf && !rule.galv)) return 0;
    const k = `${name}\n${dir}`;
    if (rule.memo.has(k)) return rule.memo.get(k);
    let f = 0;
    const m = rule.mcf ? MCF.exec(name) : null;
    if (m) f = Number(m[Math.max(0, DIRS.indexOf(dir)) + 1]) || 0;
    else if (rule.galv) {
        const g = rule.galv.re.exec(name);
        const n = g ? Number(g[1]) : NaN;
        if (Number.isInteger(n) && n > 0) f = n;
    }
    rule.memo.set(k, f);
    return f;
}

// Сетка листа: { cols, rows, f } (f — кадров на персонажа у листа плагина, 0 — обычный). null — лист плагина, который сеткой не
// режется: у MoreCharacterFrames разное число кадров по направлениям (у каждого ряда своя ширина клетки) или имя без «$» (плагин
// режет его по своей формуле вкривь). Такой лист в альбомы не идёт вовсе — до плагинов его резали 12×8 и получали обрывки клеток
function gridOf(rule, name) {
    const big = /^[!$]*\$/.test(name);
    const m = rule && rule.mcf ? MCF.exec(name) : null;
    if (m) {
        const per = m.slice(1, 5).map(Number);
        if (!big || !(per[0] > 0) || per.some((x) => x !== per[0])) return null;
        return per[0] <= 99 ? { cols: per[0], rows: 4, f: per[0] } : null;
    }
    const f = framesOf(rule, name, 2);
    if (f) return (big ? f : 4 * f) <= 99 ? { cols: big ? f : 4 * f, rows: big ? 4 : 8, f } : null;
    return { cols: big ? 3 : 12, rows: big ? 4 : 8, f: 0 };
}

// Что показывает спрайт при кадре шага p: у листа плагина p < f ? p : 0, у обычного 3 — как 1
const shownOf = (p, f) => (f ? (p < f ? p : 0) : p < 3 ? p : 1);

// Ожидание кадра шага в кадрах игры (Game_CharacterBase.animationWait и обёртки плагинов): (9 − скорость)·3, StepSpeed —
// умножить на метку события, Galv — минус «Frame Speed Modifier» от числа кадров листа
function animWait(ch, f) {
    const base = (9 - Math.max(1, Math.min(8, ch.speed))) * 3;
    const r = ch.rule;
    if (!r) return base;
    const mul = r.stepSpeed ? ch.stepMul : 1;
    let pat = 0;
    if (r.galv && f && r.galv.re.test(ch.name) && !(r.mcf && MCF.test(ch.name))) {
        const k = `galv\n${f}`;
        if (!r.memo.has(k)) {
            const v = scenes.evaluate(scenes.tokenize(r.galv.mod), { vars: new Map(), sw: new Map(), js: new Map([['f', f]]) });
            r.memo.set(k, typeof v === 'number' && Number.isFinite(v) ? v : 0);
        }
        pat = r.memo.get(k);
    }
    return r.galv && r.galv.late ? base * mul - pat : (base - pat) * mul;
}

// Метка заметки события для StepSpeed: <StepSpeed:x> главнее <足踏み速度:x>, как в плагине; нет — 1
function stepMulOf(ev) {
    const note = String((ev && ev.note) || '');
    for (const tag of ['StepSpeed', '足踏み速度']) {
        const m = new RegExp(`<${tag}:([^>]*)>`).exec(note);
        const v = m ? Number(m[1]) : NaN;
        if (Number.isFinite(v) && v > 0) return v;
    }
    return 1;
}

// Маршрут-кадры (см. FRAME_VISUALS): смены картинки и короткие ожидания между ними, без шагов
function frameRoute(route, visualsMin = FRAME_VISUALS, wait = FRAME_WAIT) {
    const list = asArray(route && route.list);
    if (list.some((c) => c && MOVE.has(c.code))) return false;
    const visuals = list.filter((c) => c && VISUAL.has(c.code)).length;
    const waits = list.filter((c) => c && c.code === 15).map((c) => Number(c.parameters?.[0]) || 0);
    return visuals >= visualsMin && waits.length > 0 && waits.every((w) => w <= wait);
}
const routeImages = (route) => asArray(route && route.list).filter((c) => c && c.code === 41).length;

// Своя страница крутит лист повторяемым маршрутом-кадрами: два поворота с ожиданием — уже круг (Copper Brook: «повернуть → ждать N»
// по рядам листа «$»). Дверь и сундук открываются маршрутом без повтора, люди ходят шагами
const routeLoop = (page, wait) => !!(page && page.moveType === 3 && page.moveRoute && page.moveRoute.repeat && frameRoute(page.moveRoute, 2, wait));
// У страницы есть условие: её включает сюжет. Фонтан, флаг, водяное колесо, фонарь стоят без условия
const hasCond = (page) => { const c = (page && page.conditions) || {}; return !!(c.switch1Valid || c.switch2Valid || c.selfSwitchValid || c.variableValid || c.itemValid || c.actorValid); };

// Кадров игры на один проход своего маршрута — как его крутит tick: команда — кадр, ожидание N — N кадров, конец списка не исполняется
function routeTicks(route) {
    const list = asArray(route && route.list);
    return list.slice(0, Math.max(0, list.length - 1)).reduce((n, c) => n + (c && c.code === 15 ? Math.max(1, Number(c.parameters?.[0]) | 0) : 1), 0);
}

// Страница выглядит анимацией сама по себе: лист персонажа и шаг на месте или свой маршрут без шагов со сменами картинки
function animatedPage(page) {
    const im = page && page.image;
    if (!im || !(im.tileId > 0 ? false : im.characterName)) return false;
    if (page.stepAnime) return true;
    return page.moveType === 3 && frameRoute(page.moveRoute);
}

// Персонаж события (или игрок) в прогоне: что видно на спрайте и чем он сейчас занят
// rule — плагины кадров игры (frameRules), stepMul — метка StepSpeed события (stepMulOf)
function newChar(page, mz, rule = null, stepMul = 1) {
    const ch = { name: '', index: 0, tile: 0, dir: 2, pattern: 1, orig: 1, origDir: 0, step: false, speed: 4, dirFix: false, op: 255, transp: false,
        gone: false, moveType: 0, auto: null, autoI: 0, autoWait: 0, route: null, ri: 0, wait: 0, count: 0, locked: false, mz,
        touched: false, framed: false, images: 0, walked: false, page: null, runs: [], rule, stepMul };
    setPage(ch, page, true);
    return ch;
}

// Game_Event.setupPageSettings: картинка, направление и кадр — если у новой страницы они другие, скорость, шаг, свой маршрут.
// Маршрут «Задать маршрут» у MV сбрасывается (setMoveRoute), у MZ доигрывает. Нет страницы — событие не видно
function setPage(ch, page, first = false) {
    ch.page = page || null;
    if (!page) { ch.gone = true; return; }
    ch.gone = false;
    const im = page.image || {};
    ch.tile = im.tileId | 0;
    ch.name = ch.tile > 0 ? '' : String(im.characterName || '');
    ch.index = im.characterIndex | 0;
    const d = DIRS.includes(im.direction) ? im.direction : 2;
    // GALV_CharacterFramesMZ ставит листу со своими кадрами исходный кадр 0 (setupPageSettings)
    const p = ch.rule && ch.rule.galv && ch.rule.galv.zero && framesOf(ch.rule, ch.name, d) && !(ch.rule.mcf && MCF.test(ch.name)) ? 0 : Number.isInteger(im.pattern) ? im.pattern : 1;
    if (first || ch.origDir !== d) { ch.origDir = d; ch.dir = d; }
    if (first || ch.orig !== p) { ch.orig = p; ch.pattern = p; }
    ch.speed = Number(page.moveSpeed) || 4;
    ch.step = !!page.stepAnime;
    ch.dirFix = !!page.directionFix;
    ch.moveType = page.moveType | 0;
    ch.auto = ch.moveType === 3 ? page.moveRoute || null : null;
    ch.autoI = 0;
    ch.autoWait = 0;
    if (!ch.mz) { ch.route = null; ch.wait = 0; }
    if (ch.moveType === 1 || ch.moveType === 2 || (ch.moveType === 3 && asArray(ch.auto?.list).some((c) => c && MOVE.has(c.code)))) ch.walks = true;
    else ch.walks = false;
}

// Команда маршрута (Game_Character.processMoveCommand) — только то, что видно на спрайте. Ответ: true — маршрут кончился
function routeCommand(ch, c, forced, onWalk) {
    const p = c.parameters || [];
    switch (c.code) {
        case 0: return true;
        case 15: { const n = Math.max(0, Number(p[0]) | 0) - 1; if (forced) ch.wait = n; else ch.autoWait = n; return false; }
        case 16: case 17: case 18: case 19: if (!ch.dirFix) ch.dir = TURN[c.code]; return false;
        case 20: if (!ch.dirFix) ch.dir = RIGHT90[ch.dir] || ch.dir; return false;
        case 21: if (!ch.dirFix) ch.dir = LEFT90[ch.dir] || ch.dir; return false;
        case 22: if (!ch.dirFix) ch.dir = 10 - ch.dir; return false;
        case 29: ch.speed = Number(p[0]) || ch.speed; return false;
        case 33: ch.step = true; return false;
        case 34: ch.step = false; return false;
        case 35: ch.dirFix = true; return false;
        case 36: ch.dirFix = false; return false;
        case 39: ch.transp = true; return false;
        case 40: ch.transp = false; return false;
        case 41: ch.tile = 0; ch.name = String(p[0] || ''); ch.index = p[1] | 0; return false;
        case 42: ch.op = Math.max(0, Math.min(255, Number(p[0]) || 0)); return false;
        default:
            // Шаг, прыжок: этот лист ходит по карте — человек, а не сцена
            if (MOVE.has(c.code)) onWalk(ch);
            return false;
    }
}

// Кадр игры для персонажа: шаг маршрута (принудительного, иначе своего, если событие не занято разговором), потом кадр шага
// (Game_CharacterBase.updateAnimation: счётчик до (9 − скорость)·3, шаг 0→1→2→3, показ 3 как 1; без шага — назад к исходному;
// у листа плагина кадров — круг 0…f−1 и его темп, animWait)
function tick(ch, onWalk) {
    const forced = !!ch.route;
    const r = forced ? ch.route : (!ch.locked && ch.moveType === 3 ? ch.auto : null);
    if (r) {
        if (forced ? ch.wait > 0 : ch.autoWait > 0) { if (forced) ch.wait--; else ch.autoWait--; } else {
            const list = asArray(r.list);
            const at = forced ? ch.ri : ch.autoI;
            const c = list[at];
            let done = false;
            if (c) done = routeCommand(ch, c, forced, onWalk);
            if (done && !r.repeat) {
                // Конец «Задать маршрут» — свой маршрут события продолжается (restoreMoveRoute); свой без повтора стоит в конце
                if (forced) { ch.route = null; ch.wait = 0; } else ch.autoI = list.length;
            } else {
                let next = at + 1;
                if (r.repeat && next >= list.length - 1) next = 0;
                if (forced) ch.ri = next; else ch.autoI = next;
            }
        }
    }
    const f = framesOf(ch.rule, ch.name, ch.dir);
    if (ch.step || shownOf(ch.pattern, f) !== ch.orig) ch.count++;
    if (ch.count >= animWait(ch, f)) {
        ch.pattern = ch.step ? (ch.pattern + 1) % (f || 4) : ch.orig;
        ch.count = 0;
    }
}

// Что видно на спрайте сейчас: ключ клетки «лист\nперсонаж\nнаправление\nкадр» или '' (нет листа, прозрачный, стёрт)
function cellKey(ch) {
    if (ch.gone || ch.transp || ch.op <= 0 || ch.tile > 0 || !ch.name) return '';
    const big = /^[!$]*\$/.test(ch.name);
    return `${ch.name}\n${big ? 0 : ch.index}\n${ch.dir}\n${shownOf(ch.pattern, framesOf(ch.rule, ch.name, ch.dir))}`;
}

// Страница события при известных переключателях (Game_Event.findProperPageIndex: последняя, чьи условия выполнены). Неизвестное
// (переменные, предметы, герои) — не выполнено; переключатели — как их оставила сцена, остальные выключены
function properPage(ev, sw, self) {
    const pages = asArray(ev && ev.pages);
    for (let i = pages.length - 1; i >= 0; i--) {
        const c = (pages[i] && pages[i].conditions) || {};
        if (c.switch1Valid && !sw.has(c.switch1Id)) continue;
        if (c.switch2Valid && !sw.has(c.switch2Id)) continue;
        if (c.variableValid || c.itemValid || c.actorValid) continue;
        if (c.selfSwitchValid && !self.has(`${ev.id}${c.selfSwitchCh}`)) continue;
        return i;
    }
    return -1;
}

// Прогон одной сцены: страница start события evId на карте map. Ответ — Map(персонаж → { ch, runs }) у тех, кого сцена
// двигала маршрутом или чья страница сменилась её переключателями на анимацию
function runScene(map, evId, pageIdx, ces, opts) {
    const events = new Map();
    for (const ev of asArray(map.events)) if (ev && ev.id) events.set(ev.id, ev);
    const own = events.get(evId);
    const page0 = own.pages[pageIdx];
    // Переключатели, при которых стартовая страница активна, — включены; остальные неизвестны и считаются выключенными
    const sw = new Set();
    const self = new Set();
    const c0 = page0.conditions || {};
    if (c0.switch1Valid) sw.add(c0.switch1Id);
    if (c0.switch2Valid) sw.add(c0.switch2Id);
    if (c0.selfSwitchValid) self.add(`${evId}${c0.selfSwitchCh}`);
    const chars = new Map();
    const pageOf = new Map();
    const charOf = (id) => {
        let ch = chars.get(id);
        if (ch) return ch;
        if (id === -1) ch = newChar(null, opts.mz, opts.rule);
        else {
            const ev = events.get(id);
            if (!ev) return null;
            const pi = id === evId ? pageIdx : properPage(ev, sw, self);
            pageOf.set(id, pi);
            ch = newChar(pi >= 0 ? ev.pages[pi] : null, opts.mz, opts.rule, opts.rule && opts.rule.stepSpeed ? stepMulOf(ev) : 1);
        }
        chars.set(id, ch);
        return ch;
    };
    const me = charOf(evId);
    let t = 0;
    let stop = false;
    const onWalk = (ch) => { if (cellKey(ch)) { ch.walked = true; opts.walkers.add(walkKey(ch.name, ch.index)); } };
    const advance = (n) => {
        for (let k = 0; k < n && !stop; k++) {
            for (const ch of chars.values()) {
                tick(ch, onWalk);
                if (!ch.touched) continue;
                const key = cellKey(ch);
                const last = ch.runs[ch.runs.length - 1];
                if (!key) { if (last && last[0]) ch.runs.push(['', 1]); else if (last) last[1]++; continue; }
                if (last && last[0] === key) last[1]++; else ch.runs.push([key, 1]);
            }
            if (++t >= SCENE_TICKS) stop = true;
        }
    };
    // Переключатели сменились — страницы событий карты заново (игра делает это на следующем кадре; разница в кадр не видна)
    const refresh = () => {
        for (const ev of events.values()) {
            const pi = properPage(ev, sw, self);
            const had = pageOf.has(ev.id) ? pageOf.get(ev.id) : properPageBefore.get(ev.id);
            if (pi === had) continue;
            pageOf.set(ev.id, pi);
            const page = pi >= 0 ? ev.pages[pi] : null;
            const ch = chars.get(ev.id);
            if (ch) setPage(ch, page);
            // Новая страница — анимация (лист с шагом на месте или маршрутом-кадрами): её показывает сцена
            if (page && animatedPage(page)) {
                const c = ch || charOf(ev.id);
                c.touched = true;
                if (page.moveType === 3 && frameRoute(page.moveRoute)) { c.framed = true; c.images += routeImages(page.moveRoute); }
            }
        }
    };
    // Страницы до сцены: у кого страница сменится, сравниваем с ними
    const properPageBefore = new Map();
    for (const ev of events.values()) properPageBefore.set(ev.id, properPage(ev, sw, self));
    // Сцену запускает игрок (кнопка, касание), а до того событие крутит свою анимацию на месте (комната воспоминаний: пара
    // ждёт, пока подойдут) — её круг в начало альбома. Дальше событие занято разговором: свой маршрут стоит (Game_Event.lock)
    const byPlayer = [0, 1, 2].includes(page0.trigger | 0);
    if (byPlayer && animatedPage(page0)) {
        me.touched = true;
        if (page0.moveType === 3 && frameRoute(page0.moveRoute)) { me.framed = true; me.images += routeImages(page0.moveRoute); }
        advance(PREROLL);
    }
    me.locked = byPlayer;
    const setRoute = (id, route) => {
        const ch = charOf(id === 0 ? evId : id);
        if (!ch || !route) return;
        ch.route = route;
        ch.ri = 0;
        ch.wait = 0;
        ch.touched = true;
        if (frameRoute(route)) { ch.framed = true; ch.images += routeImages(route); }
        if (route.wait) for (let k = 0; k < ROUTE_WAIT_MAX && ch.route && !stop; k++) advance(1);
    };
    const skip = (list, i) => { const ind = list[i].indent | 0; let j = i + 1; while (j < list.length && list[j] && (list[j].indent | 0) > ind) j++; return j - 1; };
    const runList = (list, depth) => {
        for (let i = 0; i < list.length && !stop; i++) {
            const c = list[i];
            if (!c) continue;
            const p = c.parameters || [];
            switch (c.code) {
                case 101: case 102: advance(MSG_TICKS); break;
                case 105: advance(2 * MSG_TICKS); break;
                case 402: if (p[0] !== 0) i = skip(list, i); break;     // выбор — первый ответ
                case 403: case 411: i = skip(list, i); break;           // «Отмена» и «Иначе» — мимо: условие считаем выполненным
                case 230: advance(Math.max(0, Number(p[0]) | 0)); break;
                case 205: setRoute(Number(p[0]) | 0, p[1]); break;
                case 214: { const ch = charOf(evId); if (ch) ch.gone = true; break; }
                case 121: { const on = p[2] === 0; for (let s = Number(p[0]) | 0; s <= (Number(p[1]) | 0) && s - p[0] < 1000; s++) on ? sw.add(s) : sw.delete(s); refresh(); break; }
                case 123: { const k = `${evId}${p[0]}`; p[1] === 0 ? self.add(k) : self.delete(k); refresh(); break; }
                case 117: if (depth < CE_DEPTH) { const ce = ces[Number(p[0])]; if (ce && Array.isArray(ce.list)) runList(ce.list, depth + 1); } break;
                case 115: return;
                case 201: stop = true; break;                             // перенос игрока — сцена ушла с карты
                default: break;
            }
        }
    };
    // Цепочка страниц: список кончился, а свои переключатели сменили страницу на «Автозапуск» или «Параллельно» — её список дальше
    const seen = new Set([pageIdx]);
    let cur = pageIdx;
    for (let k = 0; k < CHAIN_MAX && !stop; k++) {
        runList(asArray(own.pages[cur].list), 0);
        me.locked = false;
        // Страница сменилась ещё в списке (refresh): спрайт уже с неё, а список дальше — её, если она сама запускается
        const next = pageOf.has(evId) ? pageOf.get(evId) : cur;
        if (next === cur) break;
        if (next < 0 || seen.has(next) || ![3, 4].includes(own.pages[next].trigger | 0)) {
            // Последняя страница — анимация на месте (финал сцены стоит и крутится): показываем её круг
            if (next >= 0 && !seen.has(next) && animatedPage(own.pages[next]) && me.touched) advance(Math.min(FINAL_TICKS, SCENE_TICKS - t));
            break;
        }
        seen.add(next);
        opts.chained.add(`${evId}p${next}`);
        cur = next;
    }
    return chars;
}
const walkKey = (name, index) => `${name}\n${/^[!$]*\$/.test(name) ? 0 : index | 0}`;

// Повторы одного круга подряд — не больше LOOP_KEEP (длинное ожидание или реплики держат петлю минутами)
function squeeze(runs) {
    const same = (a, b) => a[0] === b[0] && a[1] === b[1];
    const out = [];
    let i = 0;
    while (i < runs.length) {
        let cut = 0;
        let span = 0;
        for (let P = 1; P <= LOOP_SPAN && i + 2 * P <= runs.length; P++) {
            let reps = 1;
            while (i + (reps + 1) * P <= runs.length && runs.slice(i + reps * P, i + (reps + 1) * P).every((r, j) => same(r, runs[i + j]))) reps++;
            if (reps > LOOP_KEEP) { cut = reps; span = P; break; }
        }
        if (cut) {
            for (let k = 0; k < LOOP_KEEP * span; k++) out.push(runs[i + k]);
            i += cut * span;
        } else out.push(runs[i++]);
    }
    return out;
}

// Время сцены одного персонажа → показ: [клетка, кадров игры] подряд. Клетки листов, которые ходят по карте (люди), листы без
// размера (ok) и время без картинки — вон; переходы короче SHORT_TICKS — к соседу
function playOf(runs, walkers, ok = () => true) {
    const kept = [];
    for (const [k, n] of runs) {
        if (!k) continue;
        const [name, index] = k.split('\n');
        if (walkers.has(walkKey(name, Number(index))) || !ok(name)) continue;
        const last = kept[kept.length - 1];
        if (last && last[0] === k) last[1] += n; else kept.push([k, n]);
    }
    const merged = [];
    for (const [k, n] of kept) {
        const last = merged[merged.length - 1];
        if (n < SHORT_TICKS && last) { last[1] += n; continue; }
        if (last && last[0] === k) last[1] += n; else merged.push([k, n]);
    }
    if (merged.length && merged[0][1] < SHORT_TICKS && merged.length > 1) { merged[1][1] += merged[0][1]; merged.shift(); }
    return merged;
}

const rowOf = (k) => k.slice(0, k.lastIndexOf('\n'));

// Сколько раз подряд повторяется круг: кусок из двух и больше ключей сразу за собой (multi — кусок не из одного ряда листа)
function repeats(keys, multi) {
    let best = 1;
    for (let i = 0; i < keys.length; i++) {
        for (let P = 2; P <= LOOP_SPAN && i + 2 * P <= keys.length; P++) {
            if (multi && !keys.slice(i + 1, i + P).some((k) => rowOf(k) !== rowOf(keys[i]))) continue;
            let reps = 1;
            for (;;) {
                const at = i + reps * P;
                if (at + P > keys.length) break;
                let same = true;
                for (let j = 0; j < P && same; j++) same = keys[i + j] === keys[at + j];
                if (!same) break;
                reps++;
            }
            if (reps > best) best = reps;
        }
    }
    return best;
}

// Круги показа: кусок кадров не из одного ряда листа (лист, персонаж, направление) подряд. Сцена — ритм: маршрут-кадры по
// кругу, один маршрут несколько раз. Дверь, сундук, атака босса, появление — кадры подряд один раз; шаг на месте без
// поворотов — круг внутри одного ряда (огонь, кристалл, монитор). Круг ищем и по клеткам, и по рядам: шаг на месте поверх
// петли поворотов сдвигает кадр шага, и клетки на втором круге уже другие
function loops(play) {
    const rows = [];
    for (const [k] of play) { const r = rowOf(k) + '\n'; if (rows[rows.length - 1] !== r) rows.push(r); }
    return Math.max(repeats(play.map(([k]) => k), true), repeats(rows, true));
}

// Стадии шага на месте: разные ряды листа, в которых круг шага идёт не меньше MIN_LOOPS раз подряд (медленно → быстро)
function stagesOf(play) {
    const out = new Set();
    for (let i = 0; i < play.length;) {
        let j = i;
        while (j < play.length && rowOf(play[j][0]) === rowOf(play[i][0])) j++;
        if (repeats(play.slice(i, j).map(([k]) => k), false) >= MIN_LOOPS) out.add(rowOf(play[i][0]));
        i = j;
    }
    return out.size;
}

// Пройдёт ли показ в альбом: см. MIN_CELLS, MIN_TICKS, MIN_LOOPS, FRAME_VISUALS, BIG_W/BIG_H, HUGE. ch — персонаж прогона,
// size(name) — клетка листа { cw, ch } или null, tile — клетка карты. Ответ — '' (годится) или почему нет (для отладки).
// Только маршрут-кадры: шаг на месте, который сцена включает и поворачивает, бывает у H-спрайтов, но так же устроены сундуки,
// мониторы, боссы и пузыри реплик — общим правилом их не отличить, а мусор в галерее хуже пропуска
function accept(play, ch, size, tile) {
    const cells = new Set(play.map(([k]) => k));
    if (cells.size < MIN_CELLS) return `клеток ${cells.size}`;
    const ticks = play.reduce((s, [, n]) => s + n, 0);
    if (ticks < MIN_TICKS) return `кадров игры ${ticks}`;
    const names = new Set(play.map(([k]) => k.split('\n')[0]));
    // Спрайт больше HUGE клеток карты — босс, комната, ветряк: не люди
    if ([...names].some((n) => { const s = size(n); return !s || s.cw > HUGE * tile || s.ch > HUGE * tile; })) return 'крупнее людей';
    if (!ch.framed) return 'без маршрута-кадров';
    // Маршрут-кадры со сменой изображения — рисованная покадровая анимация; одни повороты — только у крупного спрайта
    const big = [...names].some((n) => { const s = size(n); return s && (s.cw >= BIG_W * tile || s.ch >= BIG_H * tile); });
    if (ch.images < 2 && !big) return 'мелкий, без смены изображения';
    const reps = loops(play);
    if (reps >= MIN_LOOPS) return '';
    // Сцена по стадиям: шаг на месте по кругу в двух и больше рядах (медленно → быстро) и маршрут-кадры со сменой изображения
    // (финал). У сундука, двери, терминала нет ни стадий, ни смены листа
    if (ch.images >= 1 && stagesOf(play) >= 2) return '';
    return `кругов ${reps}`;
}

// Петля листа плагина кадров (loopPass): клеток не меньше, чем кадров в ряду (до MIN_CELLS), не короче MIN_TICKS, круг по
// клеткам — не меньше MIN_LOOPS раз подряд, клетка — не больше LOOP_HUGE клеток карты и экрана. Ответ — '' или почему нет
function acceptLoop(play, f, size, screen, tile = 48, least = 3) {
    const cells = new Set(play.map(([k]) => k));
    if (cells.size < Math.max(least, Math.min(f, MIN_CELLS))) return `клеток ${cells.size}`;
    const ticks = play.reduce((s, [, n]) => s + n, 0);
    if (ticks < MIN_TICKS) return `кадров игры ${ticks}`;
    const names = new Set(play.map(([k]) => k.split('\n')[0]));
    if ([...names].some((n) => { const s = size(n); return !s || s.cw > Math.min(screen.w, LOOP_HUGE * tile) || s.ch > Math.min(screen.h, LOOP_HUGE * tile); })) return 'крупнее сцены';
    const reps = repeats(play.map(([k]) => k), false);
    return reps >= MIN_LOOPS ? '' : `кругов ${reps}`;
}

// Один круг показа: самый короткий повтор [клетка, кадров игры] подряд. Первый показ прогона бывает неполным (счётчик кадра шага
// начал не с нуля) — круг ищем со второго и начинаем с того показа, с которого страница появляется: откуда круг дольше всех
// совпадает с началом прогона (маршрут «два круга медленно, два быстрее» — с первого медленного, а не со второго), а если первый
// показ неполный — с той же клетки. null — круга нет (маршрут длиннее LOOP_SPAN показов)
function oneLoop(play) {
    const same = (a, b) => a[0] === b[0] && a[1] === b[1];
    const last = play.length - 1;     // последний показ прогон оборвал
    for (let P = 1; P <= LOOP_SPAN && 1 + 2 * P <= last; P++) {
        let ok = true;
        for (let i = 1; i + P < last && ok; i++) ok = same(play[i], play[i + P]);
        if (!ok) continue;
        let from = 0;
        let best = 0;
        for (let i = 1; i <= P; i++) {
            let n = 0;
            while (n < P && i + n <= last && same(play[i + n], play[n])) n++;
            if (n > best) { best = n; from = i; }
        }
        for (let i = 1; i <= P && !from; i++) if (play[i][0] === play[0][0]) from = i;
        from ||= 1;
        return play.slice(from, from + P);
    }
    return null;
}

// Листы плагина кадров (MoreCharacterFrames, GALV_CharacterFrames): автор нарисовал f кадров на направление, и страница с шагом на
// месте крутит их по кругу — это и есть анимация (сцена на карте, тени за раздвижной дверью и в палатке). Сцены вокруг у таких
// страниц часто нет: на картах-сценах они стоят без условий, иначе их включает день (переменная) или другое событие. Берём каждую
// такую страницу, кроме листов, которые ходят (люди, у Slate Harbor — по 8 кадров шага), листов героев и декораций (лист на
// SPREAD_MAX событиях игры и больше: фонари). Так же — обычный лист «$», который своя страница крутит повторяемым маршрутом
// поворотов с короткими ожиданиями (Copper Brook: кадр — ряд листа, стадии — страницы по переключателям, часто с другой карты, и
// прогон сцены до них не доходит); у листа «$» нет восьми персонажей, значит это не огонь и не люди. Ответ — кандидаты для take:
// { map, ev, pi, id, ch, play — один круг, cells, loop, kind, ek, sig }
async function loopPass({ root, files, maps, rule, mz, walkers, sizeOfSheet, size, screen, tile, log }) {
    // На скольких событиях игры стоит лист (и персонаж листа без «$»)
    const spread = new Map();
    for (const map of maps) {
        for (const ev of map.events) {
            const ks = new Set();
            for (const pg of asArray(ev && ev.pages)) { const im = pg && pg.image; if (im && !(im.tileId > 0) && im.characterName) ks.add(walkKey(im.characterName, im.characterIndex)); }
            for (const k of ks) spread.set(k, (spread.get(k) || 0) + 1);
        }
    }
    const out = [];
    for (const map of maps) {
        for (const ev of map.events) {
            for (const [pi, pg] of asArray(ev && ev.pages).entries()) {
                const im = pg && pg.image;
                if (!im || im.tileId > 0 || !im.characterName) continue;
                const name = String(im.characterName);
                const f = framesOf(rule, name, DIRS.includes(im.direction) ? im.direction : 2);
                // plugin — лист плагина кадров с шагом на месте. Обычный лист «$» со своим повторяемым маршрутом поворотов: route —
                // быстрые кадры и своё условие, stage — мягче (медленнее, без условия, хватит 2 клеток), но только у события, где
                // петля уже взята: это следующая стадия той же сцены
                let kind = '';
                if (f >= 3 && pg.stepAnime) kind = 'plugin';
                else if (!f && /^[!$]*\$/.test(name) && routeLoop(pg, STAGE_WAIT)) kind = routeLoop(pg, FRAME_WAIT) && hasCond(pg) ? 'route' : 'stage';
                if (!kind) continue;
                const wk = walkKey(name, im.characterIndex);
                let why0 = walkers.has(wk) ? 'ходит' : (spread.get(wk) || 0) >= SPREAD_MAX ? `на ${spread.get(wk)} событиях` : '';
                if (!why0 && kind !== 'plugin') { const s = await sizeOfSheet(name); if (s && s.cw < LOOP_MIN * tile && s.ch < LOOP_MIN * tile) why0 = 'мельче клетки'; }
                const ch = newChar(pg, mz, rule, rule && rule.stepSpeed ? stepMulOf(ev) : 1);
                if (why0 || ch.walks) { if (log) log(`спрайты петля m${map.id}e${ev.id}p${pi}: ${why0 || 'ходит'} [${name}]`); continue; }
                ch.touched = true;
                // Прогон — пока круг не пройдёт MIN_LOOPS + 2 раза (медленный лист из 16 кадров, длинный маршрут — дольше STAND_TICKS)
                const circle = kind === 'plugin' ? f * (Math.ceil(animWait(ch, f)) + 1) : routeTicks(pg.moveRoute);
                const T = Math.min(SCENE_TICKS, Math.max(STAND_TICKS, (MIN_LOOPS + 2) * circle));
                for (let k = 0; k < T; k++) {
                    tick(ch, () => {});
                    const key = cellKey(ch);
                    if (!key) continue;
                    const last = ch.runs[ch.runs.length - 1];
                    if (last && last[0] === key) last[1]++; else ch.runs.push([key, 1]);
                }
                for (const [k] of ch.runs) await sizeOfSheet(k.split('\n')[0]);
                const play = playOf(ch.runs, walkers, size);
                // Круг из двух клеток (мигание) — только стадия события, где уже есть петля
                if (kind === 'route' && new Set(play.map(([k]) => k)).size < 3) kind = 'stage';
                const loop = oneLoop(play);
                const why = acceptLoop(play, f, size, screen, tile, kind === 'stage' ? 2 : 3) || (loop ? '' : 'круг не найден');
                if (why) { if (log) log(`спрайты петля m${map.id}e${ev.id}p${pi}: ${why} [${name}]`); continue; }
                // ek — событие (петли одного события — клипы одного альбома), sig — круг с темпом: точный повтор страницы в take — мимо
                out.push({ map, ev, pi, id: ev.id, ch, play: loop, cells: new Set(loop.map(([k]) => k)), loop: true, kind, ek: `${map.id}:${ev.id}`,
                    sig: loop.map(([k, n]) => `${k}\t${n}`).join('\n') });
            }
        }
    }
    // Стадия одна в своём событии — мигалка, а не сцена
    const proven = new Set(out.filter((c) => c.kind !== 'stage').map((c) => c.ek));
    const kept = [];
    for (const c of out) {
        if (c.kind !== 'stage' || proven.has(c.ek)) kept.push(c);
        else if (log) log(`спрайты петля m${c.map.id}e${c.ev.id}p${c.pi}: стадия без события-анимации`);
    }
    // Один лист под двумя именами («!$door[8 8 8 8]» и «$door[8 8 8 8]» — байт в байт): круги его рядов — одни и те же, и
    // клетки для take сравниваем по содержимому листа
    const canon = await sameSheets(root, files, new Set(kept.flatMap((c) => c.play.map(([k]) => k.split('\n')[0]))));
    if (canon.size) for (const c of kept) c.cells = new Set(c.play.map(([k]) => { const i = k.indexOf('\n'); return `${canon.get(k.slice(0, i)) || k.slice(0, i)}${k.slice(i)}`; }));
    return kept;
}

// Листы с одинаковыми байтами: имя → первое по алфавиту имя того же листа. Читаем только листы одного размера файла
async function sameSheets(root, files, names) {
    const bySize = new Map();
    for (const n of names) {
        const rel = files.get(n.toLowerCase());
        const st = rel ? await fsp.stat(path.join(root, rel)).catch(() => null) : null;
        if (!st) continue;
        if (!bySize.has(st.size)) bySize.set(st.size, []);
        bySize.get(st.size).push([n, rel]);
    }
    const out = new Map();
    for (const group of bySize.values()) {
        if (group.length < 2) continue;
        const seen = new Map();
        for (const [n, rel] of group.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
            const buf = await fsp.readFile(path.join(root, rel)).catch(() => null);
            if (!buf) continue;
            const h = crypto.createHash('sha1').update(buf).digest('hex');
            if (seen.has(h)) out.set(n, seen.get(h)); else seen.set(h, n);
        }
    }
    return out;
}

// Листы персонажей игры: «имя без расширения» (как в данных, регистр не важен) → путь в оглавлении. Расшифрованный .png рядом
// с зашифрованным двойником — его (как в оглавлении галереи)
async function sheetFiles(root) {
    const out = new Map();
    const base = path.join(root, 'img', 'characters');
    const walk = async (rel, depth) => {
        for (const e of await fsp.readdir(path.join(base, rel), { withFileTypes: true }).catch(() => [])) {
            const r = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory() && depth < 3) await walk(r, depth + 1);
            else if (e.isFile() && /\.(png|rpgmvp|png_)$/i.test(e.name)) {
                const k = r.replace(/\.(png|rpgmvp|png_)$/i, '').toLowerCase();
                if (!out.has(k) || /\.png$/i.test(e.name)) out.set(k, `img/characters/${r}`);
            }
        }
    };
    await walk('', 0);
    return out;
}

// Альбомы анимаций спрайтов игры. root — папка с data/ и img/, screen — экран игры, sizeOf(rel) → { w, h } или null (заголовок
// картинки), tile — клетка карты, mz — движок MZ, log — куда писать сбои (debug — и почему страница не стала альбомом). Ответ:
// [{ key, title, w, h, frames: [слои кадра], seq, delays, fps, src }] — gallery.js превращает frames в склейки «@cg/…»; src —
// откуда альбом (карта, событие, страница, персонаж) для отладки
async function spriteAlbums(root, { screen, sizeOf, tile = 48, mz = false, log = null, debug = false } = {}) {
    const data = path.join(root, 'data');
    const read = (f) => readGameJson(root, path.join(data, f)).catch(() => null);
    const infos = asArray(await read('MapInfos.json'));
    const ces = asArray(await read('CommonEvents.json'));
    const files = await sheetFiles(root);
    if (!files.size) return [];
    let rule = null;
    try { rule = frameRules(pluginEntries(await readGameText(root, path.join(root, 'js', 'plugins.js')))); } catch { rule = null; }
    // Кто ходит: лист героя (Actors.json) и листы событий, которые бродят сами (случайно, к игроку, маршрутом с шагами)
    const walkers = new Set();
    for (const a of asArray(await read('Actors.json'))) if (a && a.characterName) walkers.add(walkKey(a.characterName, a.characterIndex));
    const maps = [];
    // Общие события с маршрутом, что меняет картинку: страница, которая их зовёт, — тоже сцена
    const ceDrives = new Set();
    const routes = (list) => asArray(list).some((x) => x && x.code === 205 && asArray(x.parameters?.[1]?.list).some((r) => r && VISUAL.has(r.code)));
    ces.forEach((c) => { if (c && routes(c.list)) ceDrives.add(c.id); });
    const drivesList = (list) => routes(list) || asArray(list).some((x) => x && x.code === 117 && ceDrives.has(Number(x.parameters?.[0])));
    for (const m of infos) {
        if (!m || !m.id) continue;
        const map = await read(`Map${String(m.id).padStart(3, '0')}.json`);
        if (!map || !Array.isArray(map.events)) continue;
        // Переключатели, от которых у событий карты появляется страница-анимация
        const animSw = new Set();
        for (const ev of map.events) {
            for (const pg of asArray(ev && ev.pages)) {
                if (!pg) continue;
                const im = pg.image || {};
                const moving = pg.moveType === 1 || pg.moveType === 2 || (pg.moveType === 3 && asArray(pg.moveRoute?.list).some((c) => c && MOVE.has(c.code)));
                if (moving && im.characterName && !(im.tileId > 0)) walkers.add(walkKey(im.characterName, im.characterIndex));
                // Страница по своему переключателю, которая сама крутит спрайт (следующая стадия сцены), — тоже: её включает предыдущая
                if (animatedPage(pg) || ((pg.conditions || {}).selfSwitchValid && [3, 4].includes(pg.trigger) && drivesList(pg.list))) {
                    const c = pg.conditions || {};
                    if (c.switch1Valid) animSw.add(`s${c.switch1Id}`);
                    if (c.switch2Valid) animSw.add(`s${c.switch2Id}`);
                    if (c.selfSwitchValid) animSw.add(`self${ev.id}`);
                }
            }
        }
        maps.push({ id: m.id, name: m.name || '', events: map.events, animSw });
    }
    // Сцены: страницы, чей список задаёт маршрут со сменой картинки (сам или общим событием) или включает переключатель страницы-анимации
    const starts = [];
    // Предел — на всю игру: простой break вышел бы только из страниц события, а карты и события шли бы дальше
    scan: for (const map of maps) {
        for (const ev of map.events) {
            for (const [pi, pg] of asArray(ev && ev.pages).entries()) {
                const list = asArray(pg && pg.list);
                const drives = drivesList(list) || list.some((c) => c && ((c.code === 121 && (() => { for (let s = Number(c.parameters[0]) | 0; s <= (Number(c.parameters[1]) | 0) && s - c.parameters[0] < 1000; s++) if (map.animSw.has(`s${s}`)) return true; return false; })())
                    || (c.code === 123 && map.animSw.has(`self${ev.id}`))));
                if (drives) starts.push({ map, ev, pi });
                if (starts.length >= STARTS_MAX) break scan;
            }
        }
    }
    const opts = { mz, walkers, chained: new Set(), rule };
    const found = [];
    for (const { map, ev, pi } of starts) {
        // Страница, до которой дошла цепочка другой страницы того же события, — продолжение той сцены, не своя
        if (opts.chained.has(`m${map.id}:${ev.id}p${pi}`)) continue;
        const chained = new Set();
        let chars;
        try {
            chars = runScene(map, ev.id, pi, ces, { ...opts, chained });
        } catch (e) {
            if (log) log(`спрайты m${map.id}e${ev.id}p${pi}: ${e.message}`);
            continue;
        }
        for (const k of chained) opts.chained.add(`m${map.id}:${k}`);
        for (const [id, ch] of chars) if (ch.touched && ch.runs.length) found.push({ map, ev, pi, id, ch });
    }
    // Клетки листов: сетка — по плагину кадров (gridOf), размер листа делится на неё без остатка (иначе это лист плагина, которого
    // мы не знаем, — не берём). «%» и «{» в имени без плагина — тоже лист чужого плагина
    const sizes = new Map();
    const sizeOfSheet = async (name) => {
        if (sizes.has(name)) return sizes.get(name);
        let out = null;
        const grid = gridOf(rule, name);
        const own = grid && grid.f > 0;
        const rel = !grid || (!own && /%|\{/.test(name)) ? null : files.get(name.toLowerCase());
        const s = rel ? await sizeOf(rel).catch(() => null) : null;
        if (s && s.w > 0 && s.h > 0) {
            const { cols, rows } = grid;
            if (s.w % cols === 0 && s.h % rows === 0) out = { rel, cols, rows, f: grid.f, cw: s.w / cols, ch: s.h / rows };
            else if (own && log && debug) log(`спрайты: лист ${name} ${s.w}×${s.h} не делится на сетку ${cols}×${rows}`);
        }
        sizes.set(name, out);
        return out;
    };
    for (const f of found) for (const [k] of f.ch.runs) if (k) await sizeOfSheet(k.split('\n')[0]);
    const size = (name) => sizes.get(name) || null;
    const albums = [];
    const takenCells = [];
    const cand = [];
    for (const f of found) {
        const play = playOf(f.ch.runs, walkers, size);
        const why = accept(play, f.ch, size, tile);
        if (why) { if (log && debug) log(`спрайты m${f.map.id}e${f.ev.id}p${f.pi} #${f.id}: ${why} [${[...new Set(play.map(([k]) => k.split('\n')[0]))].slice(0, 4).join(', ')}]`); continue; }
        cand.push({ ...f, play, cells: new Set(play.map(([k]) => k)) });
    }
    // Больший набор клеток — первым: сюжетная сцена, что показывает часть той же анимации (комната воспоминаний и сюжет), не второй альбом
    const taken = [];
    const take = (list) => {
        list.sort((a, b) => b.cells.size - a.cells.size);
        for (const c of list) {
            // Общие клетки — счётом по набору кандидата, без промежуточных массивов: кандидатов и взятых бывают тысячи
            const shared = (s) => { let n = 0; for (const k of c.cells) if (s.has(k)) n++; return n; };
            // Петли одного события — стадии одной сцены (клипы одного альбома): тот же круг в другом темпе — своя стадия («медленно →
            // быстро»), мимо только точный повтор страницы. С остальным — по общим клеткам: одна врезка на многих сценах, копия карты
            const own = (t) => !!c.ek && t.ek === c.ek;
            if (taken.some((t) => own(t) && t.sig === c.sig)) continue;
            if (taken.some((t, j) => !own(t) && shared(takenCells[j]) >= OVERLAP * c.cells.size)) continue;
            taken.push(c);
            takenCells.push(c.cells);
        }
    };
    take(cand);
    // Анимации на месте без сцены (страница с маршрутом-кадрами, которую включает переменная или чужое событие): только рисованная
    // покадровая (маршрут со сменой изображения не меньше двух раз) или из семьи листов, которую уже показала сцена (первое слово
    // имени: «Pixel-…»). Дым, огонь и комнаты-декорации — повороты с шагом на листе, которого ни одна сцена не крутила
    const family = (name) => { const w = String(name).split('/').pop().replace(/^[!$]+/, '').split(/[-_\s.]+/)[0].toLowerCase(); return w.length >= 3 && !/^\d+$/.test(w) ? w : ''; };
    const proven = new Set(taken.flatMap((c) => [...new Set(c.play.map(([k]) => family(k.split('\n')[0])))]).filter(Boolean));
    const stand = [];
    for (const map of maps) {
        for (const ev of map.events) {
            for (const [pi, pg] of asArray(ev && ev.pages).entries()) {
                if (!pg || pg.moveType !== 3 || !frameRoute(pg.moveRoute) || !animatedPage(pg)) continue;
                const images = routeImages(pg.moveRoute);
                if (!(images >= 2 || proven.has(family(pg.image.characterName)))) continue;
                const ch = newChar(pg, mz, rule, rule && rule.stepSpeed ? stepMulOf(ev) : 1);
                if (ch.walks) continue;
                Object.assign(ch, { touched: true, framed: true, images });
                for (let k = 0; k < STAND_TICKS; k++) {
                    tick(ch, () => {});
                    const key = cellKey(ch);
                    const last = ch.runs[ch.runs.length - 1];
                    if (!key) continue;
                    if (last && last[0] === key) last[1]++; else ch.runs.push([key, 1]);
                }
                for (const [k] of ch.runs) await sizeOfSheet(k.split('\n')[0]);
                const play = playOf(ch.runs, walkers, size);
                const why = accept(play, ch, size, tile);
                if (why) { if (log && debug) log(`спрайты на месте m${map.id}e${ev.id}p${pi}: ${why}`); continue; }
                stand.push({ map, ev, pi, id: ev.id, ch, play, cells: new Set(play.map(([k]) => k)) });
            }
        }
    }
    take(stand);
    take(await loopPass({ root, files, maps, rule, mz, walkers, sizeOfSheet, size, screen, tile, log: log && debug ? log : null }));
    // В оглавлении — по порядку карт и событий, как идёт игра
    taken.sort((a, b) => a.map.id - b.map.id || a.ev.id - b.ev.id || a.pi - b.pi || a.id - b.id);
    // Петли одного события (страницы по стадиям сцены: медленно, быстрее, финал, другая поза) — один альбом, петля — клип, по номеру
    // страницы: просмотр крутит одну, стрелки ведут к следующей, как у анимаций событий из картинок
    const units = [];
    const loopOf = new Map();
    for (const c of taken) {
        const k = c.loop ? c.ek : null;
        if (k && loopOf.has(k)) { loopOf.get(k).parts.push(c); continue; }
        const u = { c, parts: [c] };
        if (k) loopOf.set(k, u);
        units.push(u);
    }
    // Окно кадра: один размер на альбом (лист другого размера — его клетка тоже другая: окно — по самой крупной). Крупнее экрана — мимо
    for (const u of units) {
        const dims = [...new Set(u.parts.flatMap((x) => x.play.map(([k]) => k.split('\n')[0])))].map(size);
        u.cw = Math.max(...dims.map((d) => d.cw));
        u.chh = Math.max(...dims.map((d) => d.ch));
    }
    const shown = units.filter((u) => u.cw <= screen.w && u.chh <= screen.h);
    // Номер «#spriteN» внутри события и запасное название «#N» — сначала у альбомов сцен по порядку, потом у петель: ключи альбомов
    // сцен (и «Избранное» на них) — те же, что до петель, а новые петли их не сдвигают
    const scenesFirst = [...shown.filter((u) => !u.c.loop), ...shown.filter((u) => u.c.loop)];
    const perEvent = new Map();
    let nScenes = 0;
    let nLoops = 0;
    for (const u of scenesFirst) {
        const id = `m${u.c.map.id}e${u.c.ev.id}`;
        u.n = (perEvent.get(id) || 0) + 1;
        perEvent.set(id, u.n);
        u.i = u.c.loop ? nLoops++ : nScenes++;
    }
    // Название петли — имя листа её первого клипа без папки, «!$» и разметки плагинов кадров («[8 8 8 8]», «%(8)»): у Copper Brook это
    // поза («Rin(Dance1)»), а карта у десятка петель подряд одна. Меньше трёх букв («$士樱») — как у сцен
    const sheetTitle = (name) => {
        let t = String(name).split('/').pop().replace(/^[!$]+/, '').replace(MCF, '');
        if (rule && rule.galv) t = t.replace(rule.galv.re, '');
        t = t.trim();
        return (t.match(/\p{L}/gu) || []).length >= 3 ? t.slice(0, 80) : '';
    };
    for (const u of shown) {
        const { c, parts, cw, chh } = u;
        const z = Math.max(1, Math.min(ZOOM_MAX, Math.floor(Math.min(screen.w / cw, screen.h / chh))));
        // Петля — один круг (плеер крутит его сам); клипы — где начинается круг каждой страницы
        let play = c.loop ? parts.flatMap((x) => x.play) : squeeze(c.play);
        const clips = c.loop && parts.length > 1 ? parts.map((x, i) => parts.slice(0, i).reduce((n, y) => n + y.play.length, 0)) : null;
        if (play.length > SEQ_MAX) play = play.slice(0, SEQ_MAX);
        // Кадры — разные клетки в порядке первого показа; клетка меньше окна стоит по низу и середине, как спрайт на карте
        const keys = [];
        const index = new Map();
        for (const [k] of play) if (!index.has(k)) { index.set(k, keys.length); keys.push(k); }
        const frames = keys.map((k) => {
            const [name, idx, dir, pat] = k.split('\n');
            const d = size(name);
            const cell = charCell(name, Number(idx), Number(dir), Number(pat), d.f);
            return [{ rel: d.rel, x: Math.round(((cw - d.cw) * z) / 2), y: (chh - d.ch) * z, zx: 100, zy: 100, op: 255,
                cell: { i: cell.row * d.cols + cell.col, n: d.cols * d.rows, dir: `g${d.cols}x${d.rows}k${z}` }, crop: [0, 0, cw * z, chh * z] }];
        });
        const seq = play.map(([k]) => index.get(k));
        const delays = play.map(([, n]) => Math.round(n * TICK_MS));
        const total = delays.reduce((s, x) => s + x, 0);
        // Средний темп — для клиентов без seq/delays (и прежнего «Избранного»): в пределах обычных анимаций галереи
        const fps = Math.max(2, Math.min(30, Math.round((1000 * seq.length) / Math.max(1, total))));
        const title = (c.loop && sheetTitle(c.play[0][0].split('\n')[0])) || scenes.sceneTitle({ name: c.ev.name || '', where: c.map.name, list: asArray(c.ev.pages[c.pi]?.list) }, u.i);
        const id = `m${c.map.id}e${c.ev.id}`;
        const n = u.n;
        const cut = clips ? clips.filter((x) => x < seq.length) : null;
        albums.push({ key: `scenes/${id}/${title.replace(/\//g, '∕')}#sprite${n > 1 ? n : ''}`, title, w: cw * z, h: chh * z, frames, seq, delays, fps,
            ...(cut && cut.length > 1 ? { clips: cut } : {}), src: { map: c.map.id, ev: c.ev.id, page: c.pi, char: c.id, ...(c.loop ? { pages: parts.map((x) => x.pi) } : {}) } });
    }
    return albums;
}

module.exports = { spriteAlbums, runScene, playOf, accept, squeeze, loops, stagesOf, frameRoute, tick, newChar, properPage, sheetFiles,
    frameRules, framesOf, gridOf, animWait, stepMulOf, acceptLoop, oneLoop, cellKey, routeLoop, routeTicks,
    MIN_CELLS, MIN_TICKS, MIN_LOOPS, MSG_TICKS, LOOP_KEEP, SPREAD_MAX, LOOP_HUGE, LOOP_MIN, FRAME_WAIT, STAGE_WAIT };
