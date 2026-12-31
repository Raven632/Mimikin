// Какой вид героини показать этому человеку («Внешность», services/sceneLooks.js). По порядку: что он выбрал сам, что стоит в его последнем
// сохранении этой игры, с чего она начинается. Выбор лежит на сервере, по человеку и игре, как сердечки: телефон и компьютер
// показывают одно. Сохранения только читаем (sceneUnlock.nowOf). Игра без такой настройки сюда почти не заходит: в оглавлении нет looks
const dbService = require('../db/database.js');
const gallery = require('./gallery.js');
const personal = require('./personal.js');
const sceneLooks = require('./sceneLooks.js');
const sceneUnlock = require('./sceneUnlock.js');

const userOf = (person) => personal.other(person)?.id || 'owner';

// Настройки игры с текущим значением: [{ id, name, value, from: pick | save | start, options: [{ id, name, file }], like }]; настроек нет — null.
// like — кадр альбома, с которого сняты образцы: сами они в альбомах могут не лежать ни один (настроек несколько), и по их именам интерфейс
// не узнал бы ни тегов («Не показывать»), ни сцены («Без спойлеров»)
async function current(id, person) {
    const looks = (await gallery.cached(id))?.looks;
    if (!looks || !looks.sets.length) return null;
    const rows = await dbService.get().all('SELECT setting, value FROM gallery_looks WHERE user_id = ? AND game_id = ?', [userOf(person), id]).catch(() => []);
    const now = await sceneUnlock.nowOf(id, person).catch(() => null);
    const sets = sceneLooks.current(looks.sets, sceneLooks.text(rows.map((r) => [r.setting, r.value])), now);
    return Promise.all(sets.map(async (s) => {
        const pic = s.options.find((o) => o.file);
        return pic ? { ...s, like: await gallery.plainFrame(id, pic.file) } : s;
    }));
}

async function pick(id, person, look) {
    const user = userOf(person);
    if (look === null) await dbService.get().run('DELETE FROM gallery_looks WHERE user_id = ? AND game_id = ?', [user, id]);
    else for (const [setting, value] of sceneLooks.parse(look, (await gallery.cached(id))?.looks?.sets)) {
        await dbService.get().run(`INSERT INTO gallery_looks (user_id, game_id, setting, value, at) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(user_id, game_id, setting) DO UPDATE SET value = excluded.value, at = excluded.at`, [user, id, setting, value, Date.now()]);
    }
    return (await current(id, person)) || [];
}

// Вид для одной сцены — текстом «v6:3,s5:1» (gallery.js, scene): asked — из адреса, на один показ. Настроек у игры нет — null. «plain» —
// основной сценарий без вида, с кадрами альбома: показ подряд (frontend/src/film.js) ищет в нём звук того кадра, что показывает
async function forScene(id, person, asked) {
    if (asked === 'plain') return null;
    const now = await current(id, person);
    return now && sceneLooks.text(new Map([...now.map((s) => [s.id, s.value]), ...sceneLooks.parse(typeof asked === 'string' ? asked : '', now)]));
}

// Обложка и кадры живой плитки сцены в этом виде: { look: { cover, peek } } или ничего
function tileOf(looks, files, now) {
    const pics = looks && looks.pics[looks.by[looks.sets.map((k) => now.find((s) => s.id === k)?.value).join(',')]];
    if (!pics) return {};
    const [cover, ...peek] = pics.map((n) => files[n]);
    return { look: { cover, ...(peek.length ? { peek } : {}) } };
}
// Оглавление для человека: внутренняя таблица видов (index.looks) наружу не идёт — вместо неё looks из current, а у сцен — look
async function dressIndex(id, person, state) {
    if (!state.looks) return state;
    const { files } = state.looks;
    const now = await current(id, person);
    const wear = ({ looks, ...x }) => ({ ...x, ...(now ? tileOf(looks, files, now) : {}) });
    const { looks, ...rest } = state;
    return { ...rest, ...(now ? { looks: now } : {}), albums: state.albums.map((a) => (a.looks || a.scenes?.some((g) => g.looks) ? { ...wear(a), ...(a.scenes ? { scenes: a.scenes.map(wear) } : {}) } : a)) };
}
// То же для строк окна «Сцены» (libraryScenes.list): строки общие на всех людей, вид — свой
async function dressRows(person, games) {
    return Promise.all(games.map(async (g) => {
        if (!g.rows.some((r) => r.looks)) return g;
        const now = await current(g.id, person);
        const files = (await gallery.cached(g.id))?.looks?.files;
        return { ...g, rows: g.rows.map(({ looks, ...r }) => ({ ...r, ...(now && files ? tileOf(looks, files, now) : {}) })) };
    }));
}

// Обложки сцен в нынешнем виде владельца (не выбирал — из сохранения или как в начале игры) — галерее, чтобы подготовила их заранее вместе с
// обычными (gallery.js, prewarm)
async function covers(id, index) {
    if (!index.looks) return [];
    const now = await current(id, null);
    return now ? index.albums.flatMap((a) => [a, ...(a.scenes || [])]).map((x) => tileOf(x.looks, index.looks.files, now).look?.cover).filter(Boolean) : [];
}
gallery.lookCovers = covers;

module.exports = { current, pick, forScene, dressIndex, dressRows };
