const dbService = require('../db/database.js');
const personal = require('./personal.js');
const { normalizeTags, englishTag } = require('../utils/tags.js');
const { isFormat } = require('../utils/catalogTags.js');
const { blockedTag } = require('../utils/blockedTags.js');
const { plain, matcher, gameHit, clean, NEAR_TAGS, MODES, MAX } = require('../utils/hiddenTags.js');

// «Не показывать» у каждого человека своё: список тегов и способ — убрать совсем (hide) или оставить размытым (blur).
// Владелец хранит список там же, где и раньше, — в settings (hidden_tags: его приносят старые копии, hidden_mode);
// остальные — строкой в user_hidden. Сверку делает utils/hiddenTags.js; здесь — чьё читать и что из этого следует для
// игр и картинок. Всё, что прячет что-либо по тегам, спрашивает отсюда: маршруты server.js, подбор, «Для вас», поиск
// «Своими словами», ленты сцен у людей.
const sql = () => dbService.get();
const parse = (raw) => { try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const modeOf = (m) => (MODES.includes(m) ? m : 'hide');

// → { tags, mode }. Испорченная строка — как пустой список
async function read(person) {
    const user = personal.other(person);
    if (user) {
        const row = await sql().get('SELECT tags, mode FROM user_hidden WHERE user_id = ?', [user.id]).catch(() => null);
        return { tags: clean(parse(row?.tags)), mode: modeOf(row?.mode) };
    }
    const rows = await sql().all("SELECT key, value FROM settings WHERE key IN ('hidden_tags', 'hidden_mode')").catch(() => []);
    const of = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    return { tags: clean(parse(of.hidden_tags)), mode: modeOf(of.hidden_mode) };
}

// { add, remove, mode } → новый список. Запись хранится простым именем (без подчёркиваний), повтор не удваивается
async function change(person, { add = [], remove = [], mode } = {}) {
    const now = await read(person);
    const gone = new Set(clean(remove));
    // Запись по-русски или по-немецки, которую словарь знает («хоррор»), хранится английским именем: в подписи «скрыто по тегу» тоже английский
    const tags = [...new Set([...now.tags, ...clean((Array.isArray(add) ? add : []).map(englishTag))])].filter((x) => !gone.has(x)).slice(0, MAX);
    const next = { tags, mode: MODES.includes(mode) ? mode : now.mode };
    const user = personal.other(person);
    if (user) {
        await sql().run(`INSERT INTO user_hidden (user_id, tags, mode, at) VALUES (?, ?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET tags = excluded.tags, mode = excluded.mode, at = excluded.at`, [user.id, JSON.stringify(next.tags), next.mode, Date.now()]);
    } else {
        await sql().run("INSERT OR REPLACE INTO settings (key, value) VALUES ('hidden_tags', ?), ('hidden_mode', ?)", [JSON.stringify(next.tags), next.mode]);
    }
    return next;
}

// Всё про человека разом: список, способ и сверка. hide и veil — имена тегов разметчика картинок для двух способов:
// заполнен только один, второй пуст — службе не надо знать о способе, она либо убирает, либо помечает
async function forPerson(person) {
    const { tags, mode } = await read(person);
    const match = matcher(tags);
    return { tags, mode, match, hide: mode === 'hide' ? match.pictures : [], veil: mode === 'blur' ? match.pictures : [] };
}

// Имена тем, игры с которыми убираем совсем (подбор, «Для вас», «Своими словами»): при «размывать» — пусто, игра остаётся
// в ответе, а размывает её окно (frontend/src/hiddenTags.js)
async function namesFor(person) {
    const { mode, match } = await forPerson(person);
    return mode === 'hide' ? match.names : [];
}

// Игры библиотеки, скрытые у человека: id → запись списка. Одним запросом по всем играм: их сотни, строка тегов короткая
async function gamesOf(person, known = null) {
    const mine = known || await forPerson(person);
    const out = new Map();
    if (!mine.match.size) return out;
    for (const row of await sql().all('SELECT id, tags FROM games').catch(() => [])) {
        const hit = gameHit(mine.match, row.tags);
        if (hit) out.set(row.id, hit);
    }
    return out;
}

// Ответ окну: список, способ и таблица «имя темы → запись» — по ней окно сверяет теги игр и карточек само, без запроса
async function view(person) {
    const { tags, mode, match } = await forPerson(person);
    return { tags, mode, of: Object.fromEntries(match.of) };
}

// Темы, которые обычно и прячут (NEAR_TAGS: сама тема и её же другие имена)
const USUAL = new Set(Object.entries(NEAR_TAGS).flatMap(([k, v]) => [k, ...v]));

// Подсказки поля в «Настройках»: теги, которые в библиотеке человека есть. Первыми — темы, которые обычно прячут (USUAL), потом
// остальные, частые раньше; теги, что есть у большей части его игр (и такие темы тоже), — в конце: чип нажимают одним касанием,
// и промах по «fantasy 75» убрал бы при «Убирать совсем» почти всю библиотеку. Теги игр — из базы, теги картинок — что дал разбор (pictures:
// { tags, games } из gallery.libraryTags; нет разбора — без них), при равном ранге после тегов игр. Формат («2dcg», «rpgm») не
// предлагаем: он у всех игр. → [{ tag, n, pic? }] — n игр; pic — тег только с картинок
async function suggest(person, { pictures = null, limit = 400 } = {}) {
    const rows = await personal.overlay(await sql().all('SELECT id, tags FROM games WHERE ready = 1').catch(() => []), person, { raw: true });
    const seen = new Map();
    for (const row of rows) {
        for (const tag of normalizeTags(parse(row.tags))) {
            if (isFormat(tag) || blockedTag(tag)) continue;
            seen.set(tag, (seen.get(tag) || 0) + 1);
        }
    }
    const pics = new Map();
    if (pictures?.tags?.length) {
        const open = new Set(rows.map((r) => r.id));
        for (const [id, row] of Object.entries(pictures.games || {})) {
            if (!open.has(id)) continue;
            for (let k = 0; k < row.length; k += 2) {
                const name = plain(pictures.tags[row[k]]);
                if (name && !seen.has(name)) pics.set(name, (pics.get(name) || 0) + 1);
            }
        }
    }
    const rank = (x) => (x.n > rows.length / 2 ? 2 : USUAL.has(x.tag) ? 0 : 1);
    const order = (a, b) => rank(a) - rank(b) || (a.pic ? 1 : 0) - (b.pic ? 1 : 0) || b.n - a.n || (a.tag < b.tag ? -1 : 1);
    return [...[...seen].map(([tag, n]) => ({ tag, n })), ...[...pics].map(([tag, n]) => ({ tag, n, pic: true }))].sort(order).slice(0, limit);
}

// Сцены игры с такими тегами: «ключ альбома\nномер» → имя тега разметчика. scenes — services/libraryScenes.js: у него теги
// сцены собраны по всем её кадрам, а не по одной обложке
async function scenesOf(scenes, id, names) {
    const out = new Map();
    if (!names.length) return out;
    const rows = await scenes.rowsOf(id);
    const have = await scenes.rowTags(id);
    rows.forEach((r, i) => {
        const hit = (have[i] || []).find((x) => names.includes(x));
        if (hit) out.set(`${r.key}\n${r.n}`, hit);
    });
    return out;
}

// Сцена, на которую ссылается «Впервые» (first.scene) или строка описания (refs[].scene), — по тем же скрытым тегам, что плитки и кадры:
// «убирать» — поля нет (кнопки «Смотреть с этой реплики» не будет), «размывать» — v, как у плитки. scene: { key, n } — сцена галереи
function markScene(x, mine, gone) {
    const scene = x && x.scene;
    if (!scene) return x;
    const k = `${scene.key}\n${scene.n || 0}`;
    if (!gone.has(k)) return x;
    const { scene: _s, ...rest } = x;
    return mine.mode === 'hide' ? rest : { ...rest, scene: { ...scene, v: mine.match.picture(gone.get(k)) } };
}

// Лицо человека — голова из CG сцены (pic.cg, services/peoplePics.js): тоже кадр сцены. r — сцена основного вида, r0 — раннего
// («Без спойлеров»), sp — спрайт карты. «Убирать» — вместо головы из скрытой сцены спрайт (крупными пикселями: px, px0), спрайта
// нет — вида нет, а нет ни одного — лица нет (буква); «размывать» — v (v0 у раннего), как у главного кадра. null — картинки нет
function markPic(pic, mine, gone) {
    const hit = (r) => !!r && gone.has(r);
    if (!hit(pic.r) && !hit(pic.r0)) return pic;
    if (mine.mode !== 'hide') return { ...pic, ...(hit(pic.r) ? { v: mine.match.picture(gone.get(pic.r)) } : {}), ...(hit(pic.r0) ? { v0: mine.match.picture(gone.get(pic.r0)) } : {}) };
    const { u, u0, px, px0, r, r0, ...out } = pic;
    if (!hit(r)) Object.assign(out, { u, ...(px ? { px } : {}), ...(r ? { r } : {}) });
    else if (pic.sp) Object.assign(out, { u: pic.sp, px: 1 });
    if (u0 && !hit(r0)) Object.assign(out, { u0, ...(px0 ? { px0 } : {}), ...(r0 ? { r0 } : {}) });
    else if (u0 && pic.sp) Object.assign(out, { u0: pic.sp, px0: 1 });
    return out.u || out.u0 ? out : null;
}

// «Кто есть кто»: ленты сцен людей игры. «Убирать» — сцены в ленте нет (число «N сцен» прежнее: оно про игру, а не про ленту);
// «размывать» — плитка закрыта, v — запись списка. Сбой сверки ленты не ломает: ответ уходит как есть
async function peopleView(person, id, view, scenes) {
    if (!Array.isArray(view?.people) || !view.people.some((p) => p.strip?.length || p.main || p.refs?.length || p.pic?.r || p.pic?.r0)) return view;
    const mine = await forPerson(person);
    if (!mine.match.size) return view;
    const gone = await scenesOf(scenes, id, mine.mode === 'hide' ? mine.hide : mine.veil).catch(() => new Map());
    if (!gone.size) return view;
    return {
        ...view,
        people: view.people.map((p) => {
            // Главный кадр человека (main) и голова из CG (pic) — тоже кадры сцены: скрытая сцена не должна всплыть в списке через них
            const { main, pic: pic0, ...rest1 } = p;
            const pic = pic0 && markPic(pic0, mine, gone);
            const rest0 = pic ? { ...rest1, pic } : rest1;
            const rest = rest0.refs?.length ? { ...rest0, refs: rest0.refs.map((x) => markScene(x, mine, gone)) } : rest0;
            const key = main && gone.has(main.k) ? (mine.mode === 'hide' ? {} : { main: { ...main, v: mine.match.picture(gone.get(main.k)) } }) : main ? { main } : {};
            if (!p.strip) return { ...rest, ...key };
            return {
                ...rest, ...key,
                strip: mine.mode === 'hide' ? p.strip.filter((s) => !gone.has(s.k)) : p.strip.map((s) => (gone.has(s.k) ? { ...s, v: mine.match.picture(gone.get(s.k)) } : s)),
            };
        }),
    };
}

module.exports = { read, change, forPerson, namesFor, gamesOf, view, suggest, scenesOf, peopleView, markScene };
