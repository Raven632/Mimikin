// «Кто есть кто»: картинки людей, которые игра называет сама (рядом с peoplePics.js). Три места, где игра прямо связывает человека
// и картинку: код в реплике (\F[id] — LL_StandingPicture), параметр плагина с номером героя (меню, команды) и имя в TRP_Skit
// (name/inputName → папка busts/<файл> со слоями лица). Не берём: картинки урона, имена картинок, собранные из переменных
// (часто это тело без лица) — их статически не узнать.
const path = require('path');
const { readGameText } = require('../utils/gameData.js');
const { pluginList } = require('../utils/gametext.js');

const asArray = (v) => (Array.isArray(v) ? v : []);
const hasLetter = (s) => /\p{L}/u.test(s);
const parseJson = (v) => {
    if (typeof v === 'string') { const s = v.trim(); if (/^[[{]/.test(s)) { try { return parseJson(JSON.parse(s)); } catch { /* просто строка */ } } return v; }
    if (Array.isArray(v)) return v.map(parseJson);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, parseJson(x)]));
    return v;
};
// Листья объекта с путём ключей: «sbDamagePictures» в пути — картинка урона, её не берём
const leaves = (o, trail = '', out = []) => {
    if (typeof o === 'string') out.push([trail, o]);
    else if (Array.isArray(o)) o.forEach((x) => leaves(x, trail, out));
    else if (o && typeof o === 'object') for (const [k, x] of Object.entries(o)) leaves(x, `${trail}/${k}`, out);
    return out;
};
const AK = /^(?:actor_?id|actor|アクター|アクターid|角色id|actorNo)$/i;
const IK = /^(?:imageName|fileName|file|image|picture|pictureName|img|filename|画像|ファイル名)$/i;
const DAMAGE = /damage|dmg|ダメージ/i;
// Плагины, чьи картинки — состояния урона; и те, что рисуют человека слоями (CharacterPictureManager: тело без лица)
const SKIP_PLUGIN = /damage|CharacterPictureManager/i;
const DEFAULT = /normal|default|nomal|通常|基本|普通|ノーマル|neutral|base|_0*1$|-0*1$|_0+$|-0+$/i;
const pickDefault = (keys) => [...keys].sort((a, b) => Number(DEFAULT.test(b)) - Number(DEFAULT.test(a)) || a.length - b.length || (a < b ? -1 : 1))[0];

// files — Map(ключ картинки в img/pictures → путь); actorName — Map(номер героя → имя); norm — приведение имени (sceneCast.norm).
// → { codes: Map(код → ключ), byActor: Map(номер героя → [ключ]), byName: Map(имя → [{ key, layers: [ключ] }]) }
async function tagsOf(root, files, actorName, norm) {
    const out = { codes: new Map(), byActor: new Map(), byName: new Map() };
    let plugins = [];
    // Не vm: plugins.js чужой, исполнять его на сервере нельзя — разбираем как данные (pluginList)
    try { plugins = pluginList(await readGameText(root, path.join(root, 'js', 'plugins.js')))?.list || []; } catch { return out; }
    const keys = [...files.keys()];
    const exact = (v) => {
        const k = String(v || '').trim().replace(/\\/g, '/').replace(/^(img\/)?pictures\//i, '').replace(/\.(png|rpgmvp|png_|webp)$/i, '').toLowerCase();
        return k && files.has(k) ? k : '';
    };
    // TRP_Skit: «sumire» → busts/sumire/normal (папка или начало имени), без слоёв лица в выборе позы
    const folder = (v) => {
        const e = exact(v);
        if (e) return e;
        const k = String(v || '').trim().toLowerCase();
        if (!k || k.length < 3 || !hasLetter(k)) return '';
        const hit = keys.filter((x) => (x.startsWith(`${k}/`) || x.includes(`/${k}/`)) && !/_\d+_\d+$/.test(x));
        return hit.length ? pickDefault(hit) : '';
    };
    const push = (m, k, v) => { const a = m.get(k) || m.set(k, []).get(k); if (!a.some((x) => (x.key || x) === (v.key || v))) a.push(v); };
    for (const pl of asArray(plugins)) {
        if (!pl || !pl.status || typeof pl.name !== 'string') continue;
        const params = parseJson(pl.parameters || {});
        const walkObj = (o) => {
            if (Array.isArray(o)) { o.forEach(walkObj); return; }
            if (!o || typeof o !== 'object') return;
            const ent = Object.entries(o);
            // Код в репликах: таблица «id → картинка» LL_StandingPicture (не боевая: у неё картинки урона)
            if (/^LL_StandingPicture(?:MV)?$/i.test(pl.name)) {
                const id = ent.find(([k, v]) => k === 'id' && typeof v === 'string' && v.trim());
                const im = ent.find(([k, v]) => IK.test(k) && typeof v === 'string' && exact(v));
                if (id && im) out.codes.set(id[1].trim().toLowerCase(), exact(im[1]));
            }
            // Параметр с номером героя: первая картинка объекта (не урон)
            const actor = ent.find(([k, v]) => AK.test(k) && /^\d+$/.test(String(v)) && Number(v) > 0);
            if (actor && !SKIP_PLUGIN.test(pl.name)) {
                const first = leaves(o).filter(([t, s]) => !DAMAGE.test(t) && hasLetter(s)).map(([, s]) => exact(s)).find(Boolean);
                if (first) push(out.byActor, Number(actor[1]), first);
            }
            // TRP_Skit: name/inputName → папка со слоями лица <поза>_<слой>_0 поверх (0, 0)
            if (/^TRP_Skit/i.test(pl.name)) {
                const file = ent.find(([k, v]) => /^fileName$/i.test(k) && typeof v === 'string');
                const base = file && folder(file[1]);
                if (base) {
                    const layers = [1, 2, 3, 4].map((l) => `${base}_${l}_0`).filter((k) => files.has(k));
                    for (const [k, v] of ent) {
                        if (!/^(?:name|inputName)$/i.test(k) || typeof v !== 'string') continue;
                        const name = v.replace(/\\N\[(\d+)\]/gi, (m, n) => actorName.get(Number(n)) || '');
                        if (hasLetter(name) && name.length < 40) push(out.byName, norm(name), { key: base, layers });
                    }
                }
            }
            for (const [, v] of ent) if (v && typeof v === 'object') walkObj(v);
        };
        walkObj(params);
    }
    return out;
}

// Коды \F[id], \FF[id], \FFF[id] в тексте реплики (101 + строки 401) → ключи картинок; до 4 (слоты LL_StandingPicture)
function codePics(text, codes) {
    const out = [];
    if (!codes || !codes.size) return out;
    for (const m of String(text).matchAll(/\\F{1,3}\[([^\]\\]+)\]/g)) {
        const k = codes.get(m[1].trim().toLowerCase());
        if (k && !out.includes(k) && out.length < 4) out.push(k);
    }
    return out;
}

module.exports = { tagsOf, codePics };
