// «Кто есть кто»: картинка человека, у которого нет листа лиц (services/people.js). Порядок: лист лиц → картинка в рост → спрайт
// карты (голова из её сцен главнее, если найдена хотя бы в трёх и это не безымянная роль) → картинка врага → голова из сцен →
// буква. Кандидатов собирает проход людей (people.js walk): какие картинки на экране, когда человек говорит, на каких страницах
// событий он стоит; решаем здесь, фоном — после прохода и оглавления галереи: сцены галереи — это события с CG, их картинки человеку
// не берём. Решение — _media/<игра>/people-pics.json, вырезки — _media/<игра>/people/<отпечаток>.png, в первый запрос. Папку игры
// только читаем. Правила — из замеров на 11 играх.
const fsp = require('fs').promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
// Через объект модуля, не { spawn }: тест считает, сколько ffmpeg идёт сразу
const cp = require('child_process');
const gallery = require('./gallery.js');
const { mediaKey } = require('../utils/gameData.js');
const { codePics } = require('./peopleTags.js');

// 1 — первая сборка; 2 — у кого все картинки бывают в сценах, «Без спойлеров» — буква (spoil), а не частый вид; 3 — новые приметы
// (актёр, облачко, имя события, картинки, что игра называет сама, лица из сцен); 4 — портрет в рост (full) и пол группы лиц из сцен;
// 5 — голова из её сцен главнее спрайта карты (sp — спрайт для «Без спойлеров», r — сцена для скрытых тегов), «только в сценах» —
// по хранимым местам, главная в разборе лиц по полному составу; 6 — картинке в рост без безопасного вида — спрайт карты (sp) для
// «Без спойлеров»
const PICS_VERSION = 6;
const asArray = (v) => (Array.isArray(v) ? v : []);
const sha = (v) => crypto.createHash('sha1').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex');
// Кандидатов-картинок на человека, слоёв на экране (больше — уже кадр сцены, не портрет), мест на картинку в проходе
const CANDIDATES = 10;
const STACKS = 6;
const STACK_MAX = 6;
const EV_MAX = 60;
// Вырезка картинки и врага — не больше стольких точек: окно лица 72 px, на экране с плотностью 2 — около 144
const OUT = 128;
// Портрет в рост («Её страница»): вся картинка человека, не окно головы; по большей стороне не больше стольких точек
const FULL_OUT = 720;
// Голова из CG главнее спрайта карты, если группа лиц есть хотя бы в стольких сценах человека: на двух ошибалась (мужское лицо
// у героини, чужое у наёмника), а верных голов с порогом теряется мало (замер на 91 игре)
const CG_OVER = 3;
const FF_TIMEOUT_MS = 20 * 1000;
// Замер — по картинке, ужатой до стольких точек по большой стороне (клетку спрайта, наоборот, растягиваем до 4 раз)
const MEASURE_PX = 200;

// Файлы картинок игры в img/<sub>: имя без расширения в нижнем регистре (игры с Windows путают регистр) → путь от корня
const IMG = /^(.*)\.(png|rpgmvp|png_|webp)$/i;
async function listImgs(root, sub) {
    const out = new Map();
    const walk = async (dir, rel, depth) => {
        let ents = [];
        try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
        for (const e of ents) {
            if (e.isDirectory()) { if (depth < 3) await walk(path.join(dir, e.name), rel ? `${rel}/${e.name}` : e.name, depth + 1); continue; }
            const m = IMG.exec(e.name);
            const key = m && (rel ? `${rel}/${m[1]}` : m[1]).toLowerCase();
            if (key && !out.has(key)) out.set(key, ['img', sub, rel, e.name].filter(Boolean).join('/'));
        }
    };
    await walk(path.join(root, 'img', sub), '', 0);
    return out;
}

// Что делает с картинками команда list[i]: 231 — показать, 235 — убрать, скрипт 355 (+655) — $gameScreen.showPicture(id, "имя", …)
// и erasePicture. Имя из переменной не узнать — такой показ пропускаем. → [{ show, id, name, pos: [origin, x, y, zx, zy] | null }]
function effectsAt(list, i) {
    const c = list[i];
    const p = asArray(c && c.parameters);
    if (c.code === 231) return [{ show: true, id: p[0], name: String(p[1] || ''), pos: p[3] === 0 ? [p[2] || 0, p[4] || 0, p[5] || 0, p[6] ?? 100, p[7] ?? 100] : null }];
    if (c.code === 235) return [{ show: false, id: p[0] }];
    if (c.code !== 355) return [];
    let s = String(p[0] || '');
    for (let j = i + 1; j < list.length && list[j] && list[j].code === 655; j++) s += `\n${list[j].parameters?.[0] || ''}`;
    if (!s.includes('Picture')) return [];
    const out = [];
    for (const m of s.matchAll(/showPicture\(\s*([^,]+?)\s*,\s*(?:(['"`])([^'"`]*)\2|[^,]+)/g)) {
        if (m[3] === undefined) continue;
        const rest = s.slice(m.index + m[0].length).split(')')[0].split(',').map((x) => Number(x.trim()));
        out.push({ show: true, id: Number(m[1]) || m[1], name: m[3], pos: rest.length >= 6 && rest.slice(1, 6).every(Number.isFinite) ? rest.slice(1, 6) : null });
    }
    for (const m of s.matchAll(/erasePicture\(\s*(\d+)/g)) out.push({ show: false, id: Number(m[1]) });
    return out;
}

// Картинки общего события, которое зовут командой 117 (и тех, что зовёт оно, — до глубины 3): «показать героиню» часто вынесено туда
function ceEffects(ceList) {
    const byId = new Map(ceList.map((c) => [c.id, c]));
    const memo = new Map();
    const of = (ce, depth = 0) => {
        if (memo.has(ce)) return memo.get(ce);
        memo.set(ce, []);
        const out = [];
        // Без push(...arr): у огромных общих событий (crimson_lighthousejaeger) это сотни тысяч аргументов — RangeError
        const add = (efs) => { for (const e of efs) out.push(e); };
        const list = depth < 3 ? asArray(byId.get(ce)?.list) : [];
        for (let i = 0; i < list.length; i++) {
            const x = list[i];
            if (!x) continue;
            if (x.code === 117) add(of(x.parameters?.[0], depth + 1));
            else if (x.code === 231 || x.code === 235 || x.code === 355) add(effectsAt(list, i));
        }
        memo.set(ce, out);
        return out;
    };
    return of;
}

// Показы общего события одним итогом — тем же, что поштучно: какие слоты убраны, какие стоят (в порядке, в каком они встали бы
// в Map после последнего снятия; имя и положение — последние) и что показано свежим (по первому показу: дальше его всё равно
// собирает Set). У crimson_lighthousejaeger в общем событии сотни тысяч показов, и каждая реплика, что его зовёт, прогоняла их все
// заново: проход шёл секунды. Итог — на список показов (fx отдаёт один и тот же) и функцию known
const squashed = new WeakMap();
function squash(efs, known) {
    const hit = squashed.get(efs);
    if (hit && hit.known === known) return hit.out;
    const cut = new Set();
    const live = new Map();     // слот → последний показ; Map держит порядок, как state в snapsOf
    const fresh = new Set();
    // Имён на сотни тысяч показов — единицы: known (нижний регистр и поиск файла) — раз на имя
    const keys = new Map();
    const keyOf = (name) => { let k = keys.get(name); if (k === undefined) { k = known(name); keys.set(name, k); } return k; };
    for (const e of efs) {
        const n = e.show ? keyOf(e.name) : '';
        if (!n) { cut.add(e.id); live.delete(e.id); continue; }
        live.set(e.id, e);
        fresh.add(n);
    }
    const out = { cut: [...cut], put: [...live].map(([id, e]) => [id, keyOf(e.name), e.pos || null]), fresh: [...fresh] };
    squashed.set(efs, { known, out });
    return out;
}

// Что на экране у каждой реплики списка: msgs — реплики (people.js messagesIn), known(имя) — ключ файла картинки или ''.
// → Map(номер команды реплики → { on: картинки на экране, fr: показанные с прошлой реплики, stack: слои с положением })
function snapsOf(list, msgs, fx, known, codes) {
    const out = new Map();
    if (!msgs.length) return out;
    const at = new Set(msgs.map((m) => m.i));
    const state = new Map();
    const pos = new Map();
    let fresh = [];
    const apply = (efs) => {
        for (const e of efs) {
            const n = e.show ? known(e.name) : '';
            if (!n) { state.delete(e.id); continue; }
            state.set(e.id, n);
            pos.set(e.id, e.pos || null);
            fresh.push(n);
        }
    };
    const last = msgs[msgs.length - 1].i;
    for (let i = 0; i <= last; i++) {
        const c = list[i];
        if (!c) continue;
        if (at.has(i)) {
            // Код в реплике (\F[id], LL_StandingPicture): картинка живёт, пока на экране реплика, — прежние слоты m:1–4 прочь
            let coded = [];
            if (codes && codes.size && c.code === 101) {
                let s = String(c.parameters?.[4] || '');
                for (let j = i + 1; j < list.length && list[j] && list[j].code === 401; j++) s += `\n${list[j].parameters?.[0] || ''}`;
                coded = codePics(s, codes);
                const efs = [1, 2, 3, 4].map((k) => ({ show: false, id: `m:${k}` }));
                coded.forEach((n, k) => efs.push({ show: true, id: `m:${k + 1}`, name: n, pos: null }));
                if (coded.length || [...state.keys()].some((k) => String(k).startsWith('m:'))) apply(efs);
            }
            const stack = state.size && state.size <= STACK_MAX
                ? JSON.stringify([...state].filter(([id]) => typeof id === 'number').sort((a, b) => a[0] - b[0]).map(([id, n]) => [id, n, pos.get(id) || null])) : '';
            out.set(i, { on: [...new Set(state.values())], fr: [...new Set(fresh)], stack, ...(coded.length ? { code: coded } : {}) });
            fresh = [];
            continue;
        }
        if (c.code === 117) {
            const sq = squash(fx(c.parameters?.[0]), known);
            for (const id of sq.cut) state.delete(id);
            for (const [id, n, at] of sq.put) { state.set(id, n); pos.set(id, at); }
            for (const n of sq.fresh) fresh.push(n);
        } else if (c.code === 231 || c.code === 235 || c.code === 355) apply(effectsAt(list, i));
    }
    return out;
}

// Кто стоял на экране перед репликой, если человека нет в картинках: событие, на которое перед репликой навели облачко (213),
// анимацию (212) или движение (205), — это говорящий. → Map(номер команды реплики → «лист#номер» страницы того события).
// evImg(номер события) — основная картинка события на этой карте или ''; 0 — это событие (image — его страница); смена картинки
// в маршруте (41) перед репликой главнее. Без облачка и движения — нет записи
function cuesOf(list, msgs, image, evImg) {
    const out = new Map();
    if (!msgs.length) return out;
    const at = new Set(msgs.map((m) => m.i));
    const over = new Map();
    let cue = null;
    const last = msgs[msgs.length - 1].i;
    for (let i = 0; i <= last; i++) {
        const c = list[i];
        if (!c) continue;
        const p = asArray(c.parameters);
        if (c.code === 205 && Number.isInteger(p[0])) {
            for (const r of asArray(p[1]?.list)) if (r && r.code === 41) { const ri = asArray(r.parameters); over.set(p[0] === 0 ? -100 : p[0], ri[0] ? `${ri[0]}#${Number(ri[1]) || 0}` : ''); }
            cue = p[0];
        } else if ((c.code === 213 || c.code === 212) && Number.isInteger(p[0])) cue = p[0];
        if (!at.has(i)) continue;
        if (cue !== null && cue >= 0) {
            const im = cue === 0 ? (over.has(-100) ? over.get(-100) : image) : (over.has(cue) ? over.get(cue) : evImg(cue));
            if (im) out.set(i, im);
        }
        cue = null;
    }
    return out;
}

// Реплика человека s: что было на экране (snap) и на какой странице события он стоит (image — «лист#номер»). F, O — сколько раз
// картинка была свежей и на экране у всех: так видно, чья она (общий фон или HUD на экране у всех — ничья)
function seen(s, snap, place, image, F, O) {
    if (image) s.pages.set(`${place}|${image}`, (s.pages.get(`${place}|${image}`) || 0) + 1);
    if (!snap) return;
    const bump = (n) => s.pics.get(n) || s.pics.set(n, { f: 0, o: 0, ev: new Set() }).get(n);
    for (const n of snap.fr) { bump(n).f++; F.set(n, (F.get(n) || 0) + 1); }
    for (const n of snap.on) { bump(n).o++; O.set(n, (O.get(n) || 0) + 1); }
    for (const n of new Set([...snap.fr, ...snap.on])) bump(n).ev.add(place);
    for (const n of snap.code || []) bump(n).code = 1;
    if (snap.stack) s.stacks.set(snap.stack, (s.stacks.get(snap.stack) || 0) + 1);
}

// В people.json — CANDIDATES лучших картинок человека: s = fresh²/Σfresh + 0,3·on²/Σon, sh — его доля, ev — где (по сюжету: rank)
function summary(s, F, O, rankOf) {
    const pics = [...s.pics].map(([n, x]) => {
        const sf = F.get(n) ? x.f / F.get(n) : 0;
        const so = O.get(n) ? x.o / O.get(n) : 0;
        return { n, ...(x.code ? { code: 1 } : {}), f: x.f, o: x.o, s: +(x.f * sf + 0.3 * x.o * so).toFixed(3), sh: +Math.max(sf, so).toFixed(3), t: x.ev.size,
            ev: [...x.ev].map((pl) => [pl, rankOf(pl)]).sort((a, b) => a[1] - b[1]).slice(0, EV_MAX) };
    }).sort((a, b) => b.s - a.s).slice(0, CANDIDATES);
    const stacks = [...s.stacks].sort((a, b) => b[1] - a[1]).slice(0, STACKS).map(([k, n]) => [JSON.parse(k), n]);
    return { pics, stacks };
}

// Чей спрайт: страницу события с картинкой персонажа «держит» тот не из отряда, кто сказал на ней больше половины реплик не из отряда
// (нет таких — кто больше всех); человеку — его страница с большим числом реплик. Листы предметов («!») и служебные (облачка, System) —
// не люди. Второй круг — тем, у кого страницы нет: реплики общего события, которое зовёт страница (viaCe: человек → Map(страница → n)),
// и только на страницах, где сами никто не из отряда не говорит: иначе страница героини досталась бы тому, кто есть в её сцене.
// → Map(человек → { f, i, n })
const NOT_SPRITE = /balloon|^\[?system/i;
// Лист «!» — «без сдвига и тени», так рисуют и предметы, и людей («!idlewoman», «!chara»): человек — если в имени нет слов предмета и есть слово человека
const OBJ_WORD = /door|chest|box|switch|flame|fire|torch|light|crystal|object|other|sign|gate|tree|rock|stone|plant|flower|item|treasure|barrel|crate|pot(?![a-z])|bed|chair|table|shelf|window|curtain|lever|save|point|effect|anim|mark|icon|tile|wall|stair|ladder|hole|trap|water|vehicle|ship|boat|coin|book|paper|letter|bag|cart|weapon|arrow|package|yatai|stall|balloon|system|hukidasi|fukidashi|お宝|宝箱|扉|ドア|body/i;
const PERSON_SHEET = /idle|chara|people|actor|npc|mob|man|woman|girl|boy|heroine|hero|villager|sister|maid|人/i;
const objectSheet = (f) => {
    const b = path.posix.basename(f);
    if (NOT_SPRITE.test(b)) return true;
    return /^[!$]*!/.test(b) && !(PERSON_SHEET.test(b) && !OBJ_WORD.test(b));
};
function owners(lines, skip) {
    const pages = new Map();
    for (const [p, m] of lines) for (const [k, n] of m) if (!skip.has(k)) (pages.get(k) || pages.set(k, new Map()).get(k)).set(p, n);
    const owned = new Map();
    for (const [k, who] of pages) {
        const nonParty = [...who].filter(([p]) => !p.party);
        const pool = nonParty.length ? nonParty : [...who];
        const [owner, n] = pool.sort((a, b) => b[1] - a[1])[0];
        if (nonParty.length && n < 0.5 * nonParty.reduce((a, [, x]) => a + x, 0)) continue;
        const img = k.slice(k.indexOf('|') + 1);
        if (objectSheet(img.slice(0, img.lastIndexOf('#')))) continue;
        const m = owned.get(owner) || owned.set(owner, new Map()).get(owner);
        m.set(img, (m.get(img) || 0) + n);
    }
    const out = new Map();
    for (const [p, m] of owned) {
        const [img, n] = [...m].sort((a, b) => b[1] - a[1])[0];
        out.set(p, { f: img.slice(0, img.lastIndexOf('#')), i: Number(img.slice(img.lastIndexOf('#') + 1)) || 0, n });
    }
    return out;
}
function spritesOf(people, viaCe = new Map()) {
    const out = owners(people.map((p) => [p, p.pages]), new Set());
    const spoken = new Set(people.filter((p) => !p.party).flatMap((p) => [...p.pages.keys()]));
    for (const [p, sp] of owners([...viaCe], spoken)) if (!out.has(p)) out.set(p, sp);
    return out;
}

// --- Решение ---

// --- Спрайты по другим приметам ---

// Имя человека в имени файла: латиница — слова от 3 букв, иначе (иероглифы, кана) — имя целиком от 2 знаков
const nameHits = (base, src) => {
    const b = base.toLowerCase();
    const lat = tokens(src);
    if (lat.length) return lat.some((t) => b.includes(t));
    // Латиница из одних стоп-слов («Man», «Guard») — не имя: «man» нашлось бы в «woman»
    if (/[a-z]/i.test(src)) return false;
    const s = String(src).replace(/\s+/g, '').toLowerCase();
    return s.length >= 2 && b.includes(s);
};
// Файл спрайта годится человеку: без слов сцены и предметов, не с именем другого (кроме своего)
function altFileOk(f, p, others) {
    const base = path.posix.basename(String(f)).replace(/^[!$]+/, '');
    if (SCENE_NAME.test(base) || OBJ_WORD.test(base)) return false;
    return nameHits(base, p.src) || !others.some((x) => nameHits(base, x.src));
}
// Кандидаты спрайта человека, кроме его собственного листа: [{ f, i, n, by }] по порядку надёжности. Облачко: за него должно быть
// ≥ 2 голосов, ≥ 60 % всех, и ≥ 5 голосов или ≥ 2 % его реплик — иначе слушатель (облачко над ним) окажется говорящим
function altSprites(p) {
    const out = [];
    const split = (img) => ({ f: img.slice(0, img.lastIndexOf('#')), i: Number(img.slice(img.lastIndexOf('#') + 1)) || 0 });
    if (p.char && !p.party) out.push({ f: String(p.char.f), i: p.char.i, n: 0, by: 'actor' });
    const cues = asArray(p.cues).filter(([img]) => !objectSheet(split(img).f));
    const total = cues.reduce((t, [, n]) => t + n, 0);
    const top = cues[0];
    if (top && top[1] >= 2 && top[1] >= 0.6 * total && (top[1] >= 5 || top[1] >= 0.02 * p.msgs)) out.push({ ...split(top[0]), n: top[1], by: 'cue' });
    const ev = asArray(p.evImg).filter(([img]) => !objectSheet(split(img).f))[0];
    if (ev) out.push({ ...split(ev[0]), n: ev[1], by: 'evname' });
    return out;
}


// Служебное имя: интерфейс, а не человек
const UI_NAME = /(?:^|[/_\-\s[\]])(?:ui|hud|menu|window|frame|gauge|button|icon|cursor|status|title|logo|text|msg|message)(?:[/_\-\s[\d]|$)/i;
// Слова сцены и события в имени файла: «Без спойлеров» такую картинку не берёт, спрайт человека — тоже
const SCENE_NAME = /(?:^|[^a-z])(?:cg|ev|event|scene)(?:[^a-z]|\d|$)/i;
const STOP = new Set(['the', 'and', 'man', 'woman', 'girl', 'boy', 'guard', 'student', 'male', 'female']);
const tokens = (name) => (String(name).toLowerCase().match(/[a-z]{3,}/g) || []).filter((t) => !STOP.has(t));
// Семья вариантов: последнее слово после «_», «-» или пробела прочь, потом цифры на конце («1021-akward» → «1021», «Lily_smile» → «lily»)
const family = (name) => { let b = name.replace(/[_\- ][^_\- /\]]*$/, '') || name; b = b.replace(/\d+$/, '') || b; return b.toLowerCase(); };

// ffmpeg: картинка (или клетка crop) → RGBA w×h. Фоном, с низким приоритетом и сроком
function ffRaw(data, vf, bytes) {
    return new Promise((resolve, reject) => {
        const proc = cp.spawn('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-vf', vf, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']);
        try { os.setPriority(proc.pid, 10); } catch { /* нет прав или уже вышел */ }
        const chunks = [];
        const timer = setTimeout(() => proc.kill('SIGKILL'), FF_TIMEOUT_MS);
        proc.stdout.on('data', (d) => chunks.push(d));
        proc.stdin.on('error', () => {});
        proc.on('error', (e) => { clearTimeout(timer); reject(e); });
        proc.on('close', (code) => { clearTimeout(timer); const b = Buffer.concat(chunks); if (code === 0 && b.length >= bytes) resolve(b); else reject(new Error(`ffmpeg ${code}`)); });
        proc.stdin.end(data);
    });
}

// Пустые клетки листа лиц (c × r): в клетке не больше двух заметных точек. Один ffmpeg на лист — уменьшенный до CELL_PX на клетку
// (среднее по площади: и маленькое лицо в углу клетки оставит след). Лист не прочитался — пустых нет. idx — какие клетки проверить
const CELL_PX = 16;
async function emptyCells(data, c, r, idx) {
    const w = c * CELL_PX;
    const h = r * CELL_PX;
    const px = await ffRaw(data, `scale=${w}:${h}:flags=area,format=rgba`, w * h * 4).catch(() => null);
    if (!px) return [];
    const marks = (i) => {
        const [x0, y0] = [(i % c) * CELL_PX, Math.floor(i / c) * CELL_PX];
        let n = 0;
        for (let y = 0; y < CELL_PX; y++) for (let x = 0; x < CELL_PX; x++) if (px[((y0 + y) * w + x0 + x) * 4 + 3] > 16) n++;
        return n;
    };
    return [...idx].filter((i) => Number.isInteger(i) && i >= 0 && i < c * r && marks(i) <= 2);
}

// Замер: размер, рамка непрозрачного (box, точки картинки), доля непрозрачного (opaque), доля плотного среди него (solid — дым и свет
// прозрачны наполовину), яркость (lum) и окно головы: ширина головы — медиана непрозрачного в строках 4–12 % от верха фигуры;
// сторона окна S = 1,8 ширины, но не меньше 0,2 высоты фигуры и не больше её ширины и высоты; по центру того, что видно в верхних S
async function measure(root, rel, crop) {
    const data = gallery.decrypt(await fsp.readFile(path.join(root, rel)), await mediaKey(root));
    let size = gallery.pngSize(data);
    if (!size || !size.w || !size.h) return null;
    let pre = '';
    if (crop) { const [cx, cy, cw, ch] = crop; pre = `crop=${cw}:${ch}:${cx}:${cy},`; size = { w: cw, h: ch }; }
    const k = Math.min(crop ? 4 : 1, MEASURE_PX / Math.max(size.w, size.h));
    const sw = Math.max(1, Math.round(size.w * k));
    const sh = Math.max(1, Math.round(size.h * k));
    const px = await ffRaw(data, `${pre}scale=${sw}:${sh}:flags=area,format=rgba`, sw * sh * 4);
    const A = (x, y) => px[(y * sw + x) * 4 + 3];
    let n = 0, x0 = sw, y0 = sh, x1 = -1, y1 = -1;
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (A(x, y) > 32) { n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) return { w: size.w, h: size.h, opaque: 0, box: null };
    let solid = 0, lum = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        if (A(x, y) <= 32) continue;
        const i = (y * sw + x) * 4;
        lum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        if (A(x, y) > 200) solid++;
    }
    const W = x1 - x0 + 1, H = y1 - y0 + 1;
    const counts = [];
    for (let y = y0 + Math.floor(0.04 * H); y <= y0 + Math.ceil(0.12 * H) && y <= y1; y++) { let c = 0; for (let x = x0; x <= x1; x++) if (A(x, y) > 32) c++; counts.push(c); }
    counts.sort((a, b) => a - b);
    const hw = counts[Math.floor(counts.length / 2)] || W;
    const S = Math.min(Math.max(0.2 * H, Math.min(1.8 * hw, Math.min(W, H))), Math.max(W, H));
    let sx = 0, sn = 0;
    for (let y = y0; y < Math.min(y1 + 1, y0 + S); y++) for (let x = x0; x <= x1; x++) if (A(x, y) > 32) { sx += x; sn++; }
    const cx = sn ? sx / sn : (x0 + x1) / 2;
    const back = (v) => Math.round(v / k);
    const side = Math.max(1, Math.min(back(S), size.w, size.h));
    return {
        w: size.w, h: size.h, opaque: +(n / (sw * sh)).toFixed(3), solid: +(solid / n).toFixed(3), lum: Math.round(lum / n),
        box: [back(x0), back(y0), back(x1 + 1), back(y1 + 1)],
        head: [Math.max(0, Math.min(size.w - side, back(cx - S / 2))), Math.max(0, Math.min(size.h - side, back(y0 - 0.06 * S))), side],
    };
}

// Почему картинка в рост — не его портрет ('' — годится). Сначала то, что видно без замера: чья (доля), сколько раз, в скольких
// событиях не из сцен, имена в файле; потом — по замеру: не кадр во весь экран, высокая, стоит на нижнем крае, плотная
function rejectWhy(c, ctx) {
    const { p, own, others, sceneEvs } = ctx;
    if (c.sh < 0.5) return 'shared';
    if (c.f + c.o < 2) return 'rare';
    const free = c.ev.filter(([pl]) => !sceneEvs.has(pl)).length;
    if (free < 2 && !(c.code && c.f >= 5)) return 'oneEvent';
    // Доля — от хранимых мест (ev, не больше EV_MAX), а не от всех (t): у картинки, что видна в сотнях мест, иначе не сходилось
    // никогда, и пропадал портрет героини, которая на экране всю игру
    if (free < 0.5 * c.ev.length) return 'sceneOnly';
    const mine = own.some((t) => c.n.includes(t));
    if (!mine && others.some((t) => c.n.includes(t))) return 'othersName';
    if (UI_NAME.test(c.n)) return 'uiName';
    if (p.party && !mine && (free < 5 || c.sh < 0.8)) return 'partyWeak';
    return '';
}
function shapeWhy(m, screen) {
    if (!m || !m.box) return 'nobox';
    const [x0, y0, x1, y1] = m.box;
    const bw = x1 - x0, bh = y1 - y0;
    const full = m.w >= 0.8 * screen.w && m.h >= 0.8 * screen.h;
    if (m.opaque >= 0.85 && full) return 'opaqueCG';
    if (bh < 0.3 * screen.h && bh < 0.3 * m.h) return 'small';
    if (bh < bw) return 'wide';
    if (y1 < 0.85 * m.h) return 'floating';
    if (full && m.opaque > 0.55) return 'dense';
    if (m.solid < 0.6) return 'soft';
    return '';
}

// Слои поверх картинки (лицо и одежда отдельными картинками): из самого частого набора слоёв с ней — те, что выше по номеру, лежат
// внутри неё и меньше 60 % её площади. Сдвиг — из 231 (x, y, начало отсчёта), только при том же масштабе
async function layersOf(p, base, mOf) {
    const bm = await mOf(base);
    if (!bm || !bm.box) return [];
    for (const [stack] of p.stacks || []) {
        const b = stack.find((l) => l[1] === base);
        if (!b) continue;
        const [bid, , bp] = b;
        const out = [];
        for (const [lid, n, op] of stack) {
            if (lid <= bid || n === base) continue;
            if ((op === null) !== (bp === null)) continue;
            if (op && (op[3] !== bp[3] || op[4] !== bp[4])) continue;
            const om = await mOf(n);
            if (!om || !om.box) continue;
            const left = (q, mm) => [q[1] - (q[0] === 1 ? (mm.w * q[3]) / 200 : 0), q[2] - (q[0] === 1 ? (mm.h * q[4]) / 200 : 0)];
            const z = bp ? bp[3] / 100 || 1 : 1;
            const [dx, dy] = bp ? [(left(op, om)[0] - left(bp, bm)[0]) / z, (left(op, om)[1] - left(bp, bm)[1]) / z] : [0, 0];
            const a = om.box, bb = bm.box;
            const inside = a[0] + dx >= bb[0] - 0.05 * bm.w && a[1] + dy >= bb[1] - 0.05 * bm.h && a[2] + dx <= bb[2] + 0.05 * bm.w && a[3] + dy <= bb[3] + 0.05 * bm.h;
            if (inside && (a[2] - a[0]) * (a[3] - a[1]) < 0.6 * (bb[2] - bb[0]) * (bb[3] - bb[1])) out.push({ n, dx: Math.round(dx), dy: Math.round(dy) });
        }
        return out;
    }
    return [];
}

// Отпечаток вырезки: что режем и из каких файлов (размер и время): новая версия игры — новый адрес
async function hashOf(root, entry) {
    const files = [entry.rel, ...asArray(entry.layers).map((l) => l.rel)];
    const stats = await Promise.all(files.map((f) => fsp.stat(path.join(root, f)).then((s) => `${s.size}+${Math.round(s.mtimeMs)}`, () => '')));
    return sha([PICS_VERSION, entry, stats]).slice(0, 20);
}

// Сборка решения. input: { w (проход), shown (кого показываем), index (оглавление галереи или null), root, screen, sceneEvs }.
// Без оглавления сцен не знаем — картинок в рост не берём (их H-кадры не отличить), только спрайты и врагов; оглавление появится —
// соберём заново (built в ключе)
async function decide(input, known = {}) {
    const { w, shown, index, root, screen, sceneEvs } = input;
    const m = { ...known };
    const files = await listImgs(root, 'pictures');
    const relOf = (n) => (w.pf && w.pf[n]) || files.get(n) || '';
    const mOf = async (n, crop, rel = relOf(n)) => {
        if (!rel) return null;
        const key = crop ? `${rel}|${crop.join(',')}` : rel;
        if (!(key in m)) m[key] = await measure(root, rel, crop).catch(() => null);
        return m[key];
    };
    const tok = new Map(shown.map((p) => [p.id, tokens(p.src)]));
    const claims = [];
    const cands = new Map();
    for (const p of index ? shown : []) {
        const own = tok.get(p.id);
        const others = shown.filter((x) => x.id !== p.id).flatMap((x) => tok.get(x.id));
        const fam = new Map();
        const members = new Map();
        for (const c of asArray(p.pics)) {
            if (rejectWhy(c, { p, own, others, sceneEvs }) || shapeWhy(await mOf(c.n), screen)) continue;
            // Картинки из кодов реплик (\F[id]) — каждая своя: серии tz_01…tz_10 — разные люди, общая «семья» их склеила бы
            const f = c.code ? c.n : family(c.n);
            fam.set(f, (fam.get(f) || 0) + c.s * (own.some((t) => c.n.includes(t)) ? 3 : 1));
            (members.get(f) || members.set(f, []).get(f)).push(c);
        }
        cands.set(p.id, members);
        for (const [f, s] of fam) claims.push([s, f, p]);
    }
    // Одна семья — одному человеку, сильнейшему: картинка мужа, пока говорит жена, остаётся его
    const taken = new Set();
    const chosen = new Map();
    for (const [, f, p] of claims.sort((a, b) => b[0] - a[0])) {
        if (taken.has(f) || chosen.has(p.id)) continue;
        taken.add(f);
        chosen.set(p.id, cands.get(p.id).get(f));
    }
    const chars = await listImgs(root, 'characters');
    const enemyDirs = w.sideView ? ['sv_enemies', 'enemies'] : ['enemies', 'sv_enemies'];
    const enemies = await Promise.all(enemyDirs.map((d) => listImgs(root, d)));
    const out = {};
    const crops = {};
    const put = async (entry) => { const h = await hashOf(root, entry); crops[h] = entry; return h; };
    const stand = async (p, c) => {
        const mm = await mOf(c.n);
        const layers = (await layersOf(p, c.n, mOf)).map((l) => ({ rel: relOf(l.n), dx: l.dx, dy: l.dy })).filter((l) => l.rel);
        const [x, y, s] = mm.head;
        return put({ rel: relOf(c.n), layers, crop: [x, y, s, s], out: OUT });
    };
    // Портрет в рост — всей картинкой, а не окном головы: «Её страница» ставит его рядом с лицом, и он нужен и тем, у кого есть лист
    // лиц. Только высокая картинка (бюст — это лицо, а не рост); по тем же правилам, что картинка-значок (не из сцены, без слов сцены в имени)
    const full = {};
    for (const p of shown) {
        const mem = chosen.get(p.id);
        if (!mem || !mem.length) continue;
        const safe = mem.filter((c) => !c.ev.some(([pl]) => sceneEvs.has(pl)) && !SCENE_NAME.test(c.n));
        const common = (safe.length ? safe : mem).reduce((a, b) => (b.f + b.o > a.f + a.o ? b : a));
        const mm = await mOf(common.n);
        if (!mm || !mm.box) continue;
        const [x0, y0, x1, y1] = mm.box;
        if (y1 - y0 < 1.4 * (x1 - x0)) continue;
        const layers = (await layersOf(p, common.n, mOf)).map((l) => ({ rel: relOf(l.n), dx: l.dx, dy: l.dy })).filter((l) => l.rel);
        full[p.id] = { u: await put({ rel: relOf(common.n), layers, crop: [x0, y0, x1 - x0, y1 - y0], out: FULL_OUT }), ...(safe.length ? {} : { spoil: 1 }) };
    }
    // Спрайт карты: клетка «лицом к нам», средний кадр. «$» — лист одного персонажа 3×4, иначе 8 персонажей 12×8. Клетка должна
    // быть видна (6–85 % непрозрачного) и не тёмной: чёрный силуэт толпы похож на нашу завесу «ещё не встретили»
    const cellOf = async (sp) => {
        const srel = sp && !objectSheet(sp.f) ? chars.get(String(sp.f).toLowerCase()) : '';
        if (!srel) return null;
        const size = await fsp.readFile(path.join(root, srel)).then(async (b) => gallery.pngSize(gallery.decrypt(b, await mediaKey(root))), () => null);
        const big = /^[!$]*\$/.test(path.posix.basename(sp.f));
        const cw = size && Math.floor(size.w / (big ? 3 : 12));
        const ch = size && Math.floor(size.h / (big ? 4 : 8));
        const i = big ? 0 : Math.max(0, Math.min(7, sp.i));
        // Клетка человека — почти квадрат (48×48, 64×96); узкая высокая (48×144) — значок сцены или предмет
        const crop = cw >= 8 && ch >= 8 && ch <= 2 * cw && cw <= 2 * ch ? [(i % 4) * 3 * cw + cw, Math.floor(i / 4) * 4 * ch, cw, ch] : null;
        const cm = crop && await mOf('', crop, srel);
        return cm && cm.box && cm.opaque >= 0.06 && cm.opaque <= 0.85 && cm.lum >= 45 ? { rel: srel, crop, out: 0 } : null;
    };
    // Картинка из параметров игры: форма портрета; слои лица (TRP_Skit) поверх; окно головы
    const explicit = new Map();
    for (const p of index ? shown : []) {
        if (p.face || (chosen.get(p.id) || []).length) continue;
        for (const c of asArray(p.tagPics)) {
            const rel = files.get(c.key);
            if (!rel) continue;
            const mm = await mOf(c.key);
            if (!mm || shapeWhy(mm, screen)) continue;
            const layers = asArray(c.layers).map((k) => files.get(k)).filter(Boolean).map((r) => ({ rel: r, dx: 0, dy: 0 }));
            const [x, y, side] = mm.head;
            // Параметр плагина мог указать и картинку из сцены (проверки по сценам тут нет): при «Без спойлеров» — значок
            explicit.set(p.id, await put({ rel, layers, crop: [x, y, side, side], out: OUT }));
            break;
        }
    }
    // Свой лист страницы события — как прежде. Для остальных — спрайты по другим приметам, по порядку надёжности: актёр из Actors.json
    // (не только отряд), облачко/движение у события перед репликой, событие карты с именем человека. Файл не про предмет и не про
    // другого человека; чужой спрайт не берём; одну клетку просят двое — достаётся тому, за кого больше голосов
    const ownCell = new Map();
    const ownKeys = new Set();
    for (const p of shown) {
        if (p.face || (chosen.get(p.id) || []).length || explicit.has(p.id)) continue;
        const cell = await cellOf(p.sprite);
        if (cell) { ownCell.set(p.id, cell); ownKeys.add(`${p.sprite.f}#${p.sprite.i}`.toLowerCase()); }
    }
    const players = new Set(asArray(w.player).map((x) => String(x).toLowerCase()));
    const wins = [];
    for (const p of shown) {
        if (p.face || (chosen.get(p.id) || []).length || explicit.has(p.id) || ownCell.has(p.id)) continue;
        const own = tok.get(p.id);
        const others = shown.filter((x) => x.id !== p.id);
        for (const a of altSprites(p)) {
            const key = `${a.f}#${a.i}`.toLowerCase();
            if (ownKeys.has(key) || players.has(key) || !altFileOk(a.f, p, others)) continue;
            const cell = await cellOf(a);
            if (!cell) continue;
            wins.push({ p, key, cell, n: a.n });
            break;
        }
    }
    const altPick = new Map();
    const bestBy = new Map();
    for (const x of wins) { const b = bestBy.get(x.key); if (!b || x.n > b.n || (x.n === b.n && x.p.msgs > b.p.msgs)) bestBy.set(x.key, x); }
    for (const x of wins) if (bestBy.get(x.key) === x) altPick.set(x.p.id, x.cell);
    // Спрайт карты для «Без спойлеров» у картинки в рост: свой лист страницы (ownCell и altPick у таких людей не считаются)
    const spriteOf = async (p) => { const c = ownCell.get(p.id) || altPick.get(p.id) || await cellOf(p.sprite); return c ? { sp: await put(c) } : {}; };
    for (const p of shown) {
        if (p.face) continue;
        const mem = chosen.get(p.id);
        if (mem && mem.length) {
            // u — самая частая из семьи; u0 («Без спойлеров») — та, что раньше всех по сюжету видна не в сцене и без слов сцены в имени.
            // Таких нет (каждая бывает и в сцене) — spoil: при «Без спойлеров» буква, частый вид мог бы оказаться кадром сцены
            const firstFree = (c) => c.ev.find(([pl]) => !sceneEvs.has(pl))?.[1] ?? Infinity;
            const safe = mem.filter((c) => !c.ev.some(([pl]) => sceneEvs.has(pl)) && !SCENE_NAME.test(c.n));
            const common = mem.reduce((a, b) => (b.f + b.o > a.f + a.o ? b : a));
            const u = await stand(p, common);
            // Безопасного вида нет — при «Без спойлеров» её спрайт карты (sp, крупными пикселями), как у головы из сцены; нет спрайта — буква
            if (!safe.length) { out[p.id] = { k: 'stand', u, spoil: 1, ...(await spriteOf(p)) }; continue; }
            const first = safe.reduce((a, b) => (firstFree(b) < firstFree(a) ? b : a));
            const u0 = first !== common ? await stand(p, first) : '';
            out[p.id] = { k: 'stand', u, ...(u0 && u0 !== u ? { u0 } : {}) };
            continue;
        }
        // Картинка, которую назвала сама игра (параметр плагина с номером героя, TRP_Skit по имени): портрет автора главнее спрайта карты
        const ex = explicit.get(p.id);
        if (ex) { out[p.id] = { k: 'stand', u: ex, spoil: 1, ...(await spriteOf(p)) }; continue; }
        // Спрайт карты (свой лист страницы события) → найденный по другим приметам (altPick: актёр, облачко, имя события)
        const own = ownCell.get(p.id) || altPick.get(p.id);
        if (own) out[p.id] = { k: 'sprite', u: await put(own), px: 1 };
        // Враг с тем же именем: высокий — окно головы, иначе весь рисунок. Тёмный рисунок (чёрный силуэт) — не годится: он похож на завесу
        const erel = !own && p.enemy ? enemies.map((e) => e.get(String(p.enemy).toLowerCase())).find(Boolean) : '';
        const em = erel && await mOf('', null, erel);
        if (em && em.box && em.lum >= 45) {
            const [x0, y0, x1, y1] = em.box;
            const crop = y1 - y0 >= 1.4 * (x1 - x0) ? [em.head[0], em.head[1], em.head[2], em.head[2]] : [x0, y0, x1 - x0, y1 - y0];
            out[p.id] = { k: 'enemy', u: await put({ rel: erel, crop, out: OUT }) };
        }
        // Лицо из CG сцены (peopleCg.js). Любая вырезка из сцены — спойлер, поэтому spoil всегда, а «Без спойлеров» берёт самую
        // раннюю из сцен, что игрок уже нашёл (people.js, view): alts — до трёх [событие, вырезка, ключ сцены]; r — сцена основного
        // вида (скрытые теги, hidden.peopleView). Голова из её сцен главнее спрайта карты (крошечный человечек — не её лицо), если
        // группа лиц есть хотя бы в CG_OVER её сценах и это не безымянная роль: с меньшим числом сцен и у ролей («Customer» — кто
        // угодно) чаще ошибается, им голова — только вместо буквы. Спрайт остаётся в sp: это вид «Без спойлеров», когда найденной
        // сцены нет. Лист лиц, картинку в рост, картинку из параметров игры и врага голова не заменяет. named(p) — не безымянная
        // роль (people.js, namelessOf); не передали — голова спрайт не заменяет
        const was = out[p.id];
        const cgFace = input.cg && input.cg.get(p.id);
        if (cgFace && (!was || (was.k === 'sprite' && cgFace.nP >= CG_OVER && !!input.named?.(p)))) {
            const u = await put({ rel: cgFace.rel, crop: cgFace.crop, out: OUT });
            const alts = [];
            for (const a of cgFace.alts) alts.push([a.ev, await put({ rel: a.rel, crop: a.crop, out: OUT }), ...(a.r ? [a.r] : [])]);
            out[p.id] = { k: 'cg', u, alts, spoil: 1, ...(cgFace.gender ? { gender: cgFace.gender } : {}), ...(was ? { sp: was.u } : {}), ...(cgFace.r ? { r: cgFace.r } : {}) };
        }
    }
    return { people: out, crops, m, full };
}

// --- Кеш и фон ---
const picsFile = (id) => path.join(gallery.mediaDir, id, 'people-pics.json');
const cropDir = (id) => path.join(gallery.mediaDir, id, 'people');
// extra — отметка лиц из сцен (people.js): разбор дописал gallery-faces.json или его выключили — решение собираем заново
const keyOf = (w, index, extra = '') => sha([PICS_VERSION, w.v, w.stamp, w.src, index?.builtAt || 0, extra]).slice(0, 16);
const memo = new Map();
const jobs = new Map();
// Сборка не вышла (диск, ffmpeg) — следующая не раньше чем через столько: окно спрашивает людей при каждом открытии
const RETRY_MS = 10 * 60 * 1000;
const failedAt = new Map();
let chain = Promise.resolve();

async function readSaved(id) {
    const hit = memo.get(id);
    if (hit) return hit;
    try {
        const saved = JSON.parse(await fsp.readFile(picsFile(id), 'utf8'));
        if (saved && saved.v === PICS_VERSION) { memo.set(id, saved); return saved; }
    } catch { /* нет или испорчен */ }
    return null;
}

// Готовое решение для этого прохода и оглавления → { pid: { k, u, u0?, px? } } или null (тогда — собрать: run)
async function ready(id, w, index, extra = '') {
    const saved = await readSaved(id);
    return saved && saved.key === keyOf(w, index, extra) ? saved.people : null;
}

// Собрать (одна сборка на игру, игры — по очереди: замеры — это ffmpeg на каждую картинку). make() → input для decide или null
function run(id, make) {
    if (jobs.has(id)) return jobs.get(id);
    if (Date.now() - (failedAt.get(id) || 0) < RETRY_MS) return Promise.resolve(null);
    const dir = path.join(gallery.mediaDir, id);
    const job = chain.then(async () => {
        const input = await make();
        if (!input) return null;
        const key = keyOf(input.w, input.index, input.extra);
        const prev = await readSaved(id);
        if (prev && prev.key === key) return prev.people;
        const t0 = Date.now();
        const res = await decide(input, prev && prev.m);
        const saved = { v: PICS_VERSION, key, built: input.index?.builtAt || 0, people: res.people, crops: res.crops, m: res.m, full: res.full || {} };
        const file = path.join(dir, 'people-pics.json');
        const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        await fsp.mkdir(dir, { recursive: true });
        await fsp.writeFile(tmp, JSON.stringify(saved)).then(() => fsp.rename(tmp, file)).catch((e) => fsp.rm(tmp, { force: true }).then(() => { throw e; }));
        memo.set(id, saved);
        failedAt.delete(id);
        // Вырезки прежнего решения больше никто не попросит
        const keep = new Set(Object.keys(res.crops).map((h) => `${h}.png`));
        for (const f of await fsp.readdir(path.join(dir, 'people')).catch(() => [])) if (/^[0-9a-f]{20}\.png$/.test(f) && !keep.has(f)) await fsp.rm(path.join(dir, 'people', f), { force: true });
        const kinds = {};
        for (const x of Object.values(res.people)) kinds[x.k] = (kinds[x.k] || 0) + 1;
        console.log(`[Кто есть кто] ${id}: картинки людей ${JSON.stringify(kinds)} из ${input.shown.filter((p) => !p.face).length} без лиц — за ${Math.round((Date.now() - t0) / 100) / 10} с`);
        return res.people;
    });
    chain = job.catch(() => {});
    const done = job.catch((e) => { failedAt.set(id, Date.now()); console.warn(`[Кто есть кто] ${id}: картинки людей не собрались: ${e.message}`); return null; }).finally(() => jobs.delete(id));
    jobs.set(id, done);
    return done;
}

// Вырезка по отпечатку: только из решения этой игры. Нет файла — режем (слои — поверх, ffmpeg overlay), кладём в _media/<игра>/people/
const renders = new Map();
// Режем не больше RENDERS сразу: первое открытие списка — до сорока запросов разом (лимит запросов их не держит, server.js),
// а рядом может идти игра. Освободившееся место отдаём следующему в очереди из рук в руки — новый запрос вперёд не проскочит
const RENDERS = 2;
let rendering = 0;
const renderQueue = [];
function inTurn(fn) {
    const go = () => Promise.resolve().then(fn).finally(() => { const next = renderQueue.shift(); if (next) next(); else rendering--; });
    if (rendering < RENDERS) { rendering++; return go(); }
    return new Promise((resolve) => { renderQueue.push(resolve); }).then(go);
}
async function file(id, hash, root) {
    if (!/^[0-9a-f]{20}$/.test(String(hash))) return null;
    const saved = await readSaved(id);
    const entry = saved && saved.crops && saved.crops[hash];
    if (!entry || !root) return null;
    return cropFile(id, root, entry, path.join(cropDir(id), `${hash}.png`));
}
// Вырезка по записи (rel, crop, layers?, out?) в файл out: готовое читаем, иначе режем в той же очереди. out — свой каталог
// вызывающего: так чистка людей не трогает чужие вырезки
async function cropFile(id, root, entry, out) {
    if (!entry || !root) return null;
    const read = () => fsp.readFile(out).catch(() => null);
    const have = await read();
    if (have) return have;
    if (!renders.has(out)) renders.set(out, inTurn(() => render(root, entry, out, id)).finally(() => renders.delete(out)));
    await renders.get(out);
    return read();
}
async function render(root, entry, out, id) {
    const key = await mediaKey(root);
    const srcs = [entry.rel, ...asArray(entry.layers).map((l) => l.rel)];
    await fsp.mkdir(path.dirname(out), { recursive: true });
    const tmps = [];
    try {
        for (const rel of srcs) {
            const tmp = path.join(path.dirname(out), `${process.pid}-${crypto.randomBytes(4).toString('hex')}.src`);
            // Кадр сцены из галереи («@cg/…» — склейка слоёв) собирает сама галерея; остальное читаем из папки игры
            const scene = rel.startsWith('@cg/') ? await gallery.image(id, rel) : null;
            if (rel.startsWith('@cg/') && !scene) throw new Error(`кадр сцены не собрался: ${rel}`);
            await fsp.writeFile(tmp, scene ? scene.data : gallery.decrypt(await fsp.readFile(path.join(root, rel)), key));
            tmps.push(tmp);
        }
        const f = ['[0:v]format=rgba[b0]'];
        asArray(entry.layers).forEach((l, j) => {
            f.push(`[${j + 1}:v]format=rgba[l${j + 1}]`, `[b${j}][l${j + 1}]overlay=x=${Math.round(l.dx) || 0}:y=${Math.round(l.dy) || 0}:format=auto,format=rgba[b${j + 1}]`);
        });
        const [x, y, cw, ch] = entry.crop.map((v) => Math.max(0, Math.round(Number(v) || 0)));
        const scale = entry.out ? `,scale='min(${entry.out},iw)':'min(${entry.out},ih)':force_original_aspect_ratio=decrease:flags=lanczos` : '';
        f.push(`[b${asArray(entry.layers).length}]crop=${Math.max(1, cw)}:${Math.max(1, ch)}:${x}:${y}${scale}[z]`);
        const tmpOut = `${out}.${crypto.randomBytes(3).toString('hex')}.tmp`;
        tmps.push(tmpOut);
        await new Promise((resolve, reject) => {
            const proc = cp.spawn('ffmpeg', ['-v', 'error', '-y', ...tmps.slice(0, srcs.length).flatMap((t) => ['-i', t]), '-filter_complex', f.join(';'), '-map', '[z]', '-frames:v', '1', '-c:v', 'png', '-f', 'image2', tmpOut]);
            try { os.setPriority(proc.pid, 10); } catch { /* нет прав или уже вышел */ }
            let err = '';
            proc.stderr.on('data', (d) => { err += d; });
            const timer = setTimeout(() => proc.kill('SIGKILL'), FF_TIMEOUT_MS);
            proc.on('error', (e) => { clearTimeout(timer); reject(e); });
            proc.on('close', (code) => { clearTimeout(timer); if (code === 0) resolve(); else reject(new Error(`ffmpeg ${code} ${err.slice(-200)}`)); });
        });
        await fsp.rename(tmpOut, out);
    } finally {
        for (const t of tmps) await fsp.rm(t, { force: true });
    }
}

// Портреты в рост готового решения: { человек: { u, spoil? } } или {}
const fullOf = async (id) => (await readSaved(id))?.full || {};
const forget = (id) => { memo.delete(id); failedAt.delete(id); };
// Сборка этой игры идёт или ждёт очереди: окно игры спросит снова (people.js view, picsPending)
const busy = (id) => jobs.has(id);
// Игру забыли (новая версия, патч): решение и вырезки долой
const drop = (id) => { forget(id); return Promise.all([fsp.rm(picsFile(id), { force: true }), fsp.rm(cropDir(id), { recursive: true, force: true })]); };

module.exports = { fullOf, listImgs, ceEffects, snapsOf, cuesOf, seen, summary, spritesOf, decide, ready, run, busy, file, cropFile, forget, drop, family, measure, emptyCells, PICS_VERSION, RENDERS };
