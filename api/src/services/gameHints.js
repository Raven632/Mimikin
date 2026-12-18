// «Подсказки» в меню ⚙ игры (rpg-fixes, window.__RPG.hints): памятки автора из папки игры (utils/gameDocs.js) и заметка того,
// кто играет. Заметка — личная, как и в окне игры:
// у владельца столбец games.notes, у человека его строка user_games (services/personal.js)
const dbService = require('../db/database.js');
const personal = require('./personal.js');
const gameDocs = require('../utils/gameDocs.js');
const { NOTES_MAX } = require('../utils/gameLists.js');

const personOf = (userId) => (userId && userId !== 'owner' ? { id: userId, isOwner: false } : { id: 'owner', isOwner: true });

async function noteOf(userId, game) {
    const db = dbService.get();
    const row = personOf(userId).isOwner
        ? await db.get('SELECT notes FROM games WHERE id = ?', [game])
        : await db.get('SELECT notes FROM user_games WHERE user_id = ? AND game_id = ?', [userId, game]);
    return row?.notes || '';
}

async function setNote(userId, game, text) {
    if (typeof text !== 'string' || text.length > NOTES_MAX) return false;
    if (!await dbService.get().get('SELECT id FROM games WHERE id = ?', [game])) return false;
    await personal.write(personOf(userId), game, { notes: text });
    return true;
}

// guides — пустой список: окно игры ждёт это поле (прохождений с сайтов в этой версии нет)
async function overview(userId, game) {
    return {
        docs: (await gameDocs.list(game)).map(({ rel, name, size, other }) => ({ rel, name, size, other })),
        guides: [],
        note: await noteOf(userId, game),
    };
}

// Для значков выбора и «Сцена рядом» в игре (rpg-fixes): что человек уже выбирал (последние CHOSEN разных пар «увиденного» за все
// прохождения: вопрос и ответ, отказ — null), общие события со своей сценой галереи и карты, где есть сцена, которую он ещё не видел
// (services/sceneUnlock.js). entries — его «Путь». Названий сцен здесь нет: игра их не показывает
const CHOSEN = 1500;
async function state(game, entries = []) {
    const list = Array.isArray(entries) ? entries : [];
    const chosen = list.filter((e) => e && e.kind === 'choice').slice(-CHOSEN).map((e) => [e.label || '', e.cancel ? null : e.answer ?? null]);
    const { sceneCes, unseenMaps } = await require('./sceneUnlock.js').sceneMaps(game, list).catch(() => ({ sceneCes: [], unseenMaps: [] }));
    return { chosen, sceneCes, unseenMaps };
}

// «Спросить игру» в ⚙ «Подсказки» (services/ask.js): те же правила, что в окне игры, — за того, чьим ключом открыта игра. body —
// { q, lang, spoilers, stuck: { mapId, self, live } }: карта, свои переключатели и состояние игры («Что делать дальше?») — живые, из
// самой игры. → { status, json }
const ask = (userId, game, body) => require('./ask.js').handle(game, personOf(userId), body || {});
const askPrice = (userId, game) => require('./ask.js').price(game, personOf(userId));

// Подписи переменных и переключателей в чит-меню (services/cheatNames.js): видят все, кому открыта игра; цену и кнопку
// «Подписать» — только владелец: подписи общие на всю игру, и платит за них он
const cheatNames = (userId, game, lang) => require('./cheatNames.js').state(game, lang, { owner: personOf(userId).isOwner });
async function cheatNamesStart(userId, game, lang) {
    if (!personOf(userId).isOwner) return { status: 403, json: { error: 'Только для администратора', reason: 'owner-only' } };
    try {
        return { status: 200, json: await require('./cheatNames.js').start(game, lang) };
    } catch (e) {
        if (!e.status) throw e;
        return { status: e.status, json: { error: e.message, reason: e.reason } };
    }
}

// «Кто есть кто» прямо в игре (rpg-fixes, setupWhois): тот же ответ, что у вкладки окна игры (services/people.js, view), — за того,
// чьим ключом открыта игра: встречен ли, найдено ли — по его «Пути». Короче: без лент сцен, мест и связей, «с начала» — без номеров
// строк; «потом» не отдаём вовсе — в игре его не показываем. Ничего не тратит: описания — только уже сделанные владельцем.
// Для окна имени и карточки: spell — все написания (узнать «Lise» и «リゼ»), aka — мысли, голос и формы (как во вкладке: s — видел
// место формы), group и nameless — группы списка, at — его события на картах («Кто здесь», «Показать»), stats — «Её числа» (живые
// значения игра берёт сама), ready — золотая точка: только уже посчитанное (people.readyPeek), ответ её не ждёт. cells — свои клетки
// лиц человека («лист#номер», «лист#*»): имени игра не показала — узнать по лицу. more — указатель: все говорящие прохода вне списка
// (people.moreOf), по нему карточка узнаёт того, кого среди сорока нет. Язык игрока идёт в языки прогрева перевода мест и условий
// (peopleTl.js), только если пришёл явно: пустой здесь становится en. quiet — заранний запрос игры у реплики без окна имени (К3):
// только ответ — перевод мест в очередь не ставит и язык не отмечает, иначе игры без окна имени вставали бы в очередь раньше, чем
// человек сам открыл карточку. Голова из CG сцены со скрытым тегом (hidden.peopleView: pic.r, r0) — как во вкладке; размывать игра
// не умеет, поэтому «размывать» здесь — как «убирать»: спрайт карты или буква
const LANGS = ['ru', 'en', 'de'];
const gamePic = (pic) => {
    if (!pic || (!pic.v && !pic.v0)) return pic;
    const { v, v0, u, u0, px, px0, r, r0, ...out } = pic;
    if (!v) Object.assign(out, { u, ...(px ? { px } : {}), ...(r ? { r } : {}) });
    else if (pic.sp) Object.assign(out, { u: pic.sp, px: 1 });
    if (u0 && !v0) Object.assign(out, { u0, ...(px0 ? { px0 } : {}), ...(r0 ? { r0 } : {}) });
    else if (u0 && pic.sp) Object.assign(out, { u0: pic.sp, px0: 1 });
    return out.u || out.u0 ? out : null;
};
async function people(userId, game, lang, { quiet = false } = {}) {
    const people = require('./people.js');
    const who = personOf(userId);
    const asked = LANGS.includes(lang) && !quiet;
    const raw = await people.view(game, who, LANGS.includes(lang) ? lang : 'en', { owner: false, game: true, seen: asked, queue: asked });
    const view = await require('./hidden.js').peopleView(who, game, raw, require('./libraryScenes.js'))
        // Сверка тегов упала: голова из сцены (pic.r, r0) без неё могла бы показать скрытую сцену — такие лица не отдаём
        .catch(() => ({ ...raw, people: (raw.people || []).map((p) => (p.pic && (p.pic.r || p.pic.r0) ? { ...p, pic: undefined } : p)) }));
    const ready = people.readyPeek(game, who) || {};
    return {
        people: (view.people || []).map((p) => {
            const pic = gamePic(p.pic);
            return {
                id: p.id, name: p.name, src: p.src, role: p.role || '', gender: p.gender || '', face: p.face || null, ...(pic ? { pic } : {}),
                scenes: p.scenes || 0, found: p.found || 0, met: !!p.met, party: !!p.party,
                start: (p.start || []).map((x) => x && x.t).filter(Boolean), profile: p.profile || '',
                spell: p.spell || [p.src], at: p.at || [], group: p.group || 'minor', ...(p.nameless ? { nameless: true } : {}), ...(p.cells ? { cells: p.cells } : {}),
                ...(p.aka ? { aka: p.aka } : {}), ...(p.stats ? { stats: p.stats } : {}), ...(p.sheet ? { sheet: p.sheet } : {}), ...(ready[p.id] ? { ready: true } : {}),
            };
        }),
        ...(Array.isArray(view.more) ? { more: view.more } : {}),
        ...(view.picsPending ? { picsPending: true } : {}),
    };
}
// «Дальше с ней» в карточке игры: ближайшая ненайденная сцена человека и как её открыть (people.nextOf), места и условия — на языке
// игрока (lang). Нет такого человека — 404
const personNext = (userId, game, pid, lang = '') => require('./people.js').nextOf(game, personOf(userId), pid, LANGS.includes(lang) ? lang : '');
const peopleFace = (game, f) => require('./people.js').face(game, f);
const peoplePic = (game, hash) => require('./people.js').pic(game, hash);

// «Помощь с кодовыми замками» (rpg-fixes, setupCodeHelp): где в увиденных сценах «Пути» встречаются эти цифры. Реплики сцены — из
// данных игры, как у «Ранее в игре» (recap.eventLines), с переводом на язык игры, если он есть. Сцены после «Открыть все сцены» человек
// не смотрел — их нет. nums — строки цифр («0712», «712»); число — отдельно, не кусок длинного («17120» не в счёт). → [{ label, map, at, line }]
const CODE_SCENES = 60;
const CODE_HITS = 3;
async function codeSeen(game, entries = [], nums = []) {
    const want = [...new Set((Array.isArray(nums) ? nums : []).map(String).filter((n) => /^\d{3,9}$/.test(n)))].slice(0, 4);
    if (!want.length) return [];
    const re = new RegExp(`(?<![\\d０-９])(?:${want.join('|')})(?![\\d０-９])`);
    const half = (s) => String(s || '').replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0));
    const scenes = (Array.isArray(entries) ? entries : []).filter((e) => e && e.kind === 'scene' && !e.cheat && e.key).slice(-CODE_SCENES).reverse();
    const { eventLines } = require('./recap.js');
    const out = [];
    for (const e of scenes) {
        const lines = await eventLines(game, e.key, true).catch(() => []);
        const hit = lines.find((x) => re.test(half(x.text)));
        if (hit) out.push({ label: e.label || '', map: e.map || '', at: e.at || 0, line: `${hit.who ? `${hit.who}: ` : ''}${String(hit.text).replace(/\s*\n\s*/g, ' ')}`.slice(0, 200) });
        if (out.length >= CODE_HITS) break;
    }
    return out;
}

// Памятка автора и её перевод на язык панели, если он уже сделан (services/docTl.js); lang не задан — как раньше, без перевода
async function doc(game, rel, lang) {
    const d = await gameDocs.read(game, rel);
    if (!d) return d;
    return { ...d, tl: lang ? await require('./docTl.js').lookup(d.text, lang).catch(() => null) : null };
}
// Перевод памяток: видят все, кому открыта игра; цену и кнопку — только владелец: перевод общий, и платит за него он
const docTl = (userId, game, lang) => require('./docTl.js').state(game, lang, { owner: personOf(userId).isOwner });
async function docTlStart(userId, game, lang, rel) {
    if (!personOf(userId).isOwner) return { status: 403, json: { error: 'Только для администратора', reason: 'owner-only' } };
    try {
        return { status: 200, json: await require('./docTl.js').start(game, lang, { only: typeof rel === 'string' ? rel : '' }) };
    } catch (e) {
        if (!e.status) throw e;
        return { status: e.status, json: { error: e.message, reason: e.reason } };
    }
}

module.exports = { overview, doc, docTl, docTlStart, setNote, noteOf, state, ask, askPrice, cheatNames, cheatNamesStart, people, personNext, peopleFace, peoplePic, codeSeen, NOTES_MAX };
