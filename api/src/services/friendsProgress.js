const dbService = require('../db/database.js');
const others = require('./others.js');
const personStores = require('../utils/personStores.js');
const sessions = require('../utils/sessions.js');
const { flags } = require('../utils/access.js');
const { endingsTotal } = require('../utils/endings.js');
const { progressCounts } = require('../utils/progressCounts.js');

// «Друзья в этой игре» и имена друзей у вариантов в «Выборах». Читает то, что у людей и так есть: часы, оценку и ручной статус
// (user_games / games), «Путь» (seen.json) и карту выборов (choices.json). Ничего своего не пишет.
//
// Правила:
// - взаимно и по согласию: чужое видно, только пока показываешь своё («Показывать мой прогресс», others.sharesProgress) — и не в игре,
//   которую сам скрыл. Не показываешь — данные друзей даже не читаются;
// - друг — тот, кто тоже показывает прогресс в этой игре, кому она открыта и с кем нет блокировки в любую сторону (peopleFor);
// - уходят числа и имена для других: ни id, ни заметок, ни списков, ни «играл в последний раз», ни карт и дат. Статус — только
//   поставленный вручную («играю» само ставится по времени игры и выдало бы, когда человек играл);
// - права читаются заново на каждый запрос и нигде не кэшируются: выключил показ — со следующего запроса друзья тебя не видят;
// - имена у вариантов — только у вопросов, которые смотрящий встречал сам (идём по его ключам), и только когда уверены: совпал текст
//   либо номер на экране при том же числе вариантов. Есть сомнение — имени нет: чужое имя у варианта хуже, чем никакого
const deps = {
    others,
    storesFor: (id) => personStores.storesFor({ id }),
    db: () => dbService.get(),
    endingsTotal,
};
const MAX_FRIENDS = 20;   // защитный потолок: в библиотеке людей единицы
const STATUSES = ['playing', 'done', 'dropped', 'wish'];

// Кто смотрит и кого видит: { share, others, friends: [{ id, name }] }. share — выбор смотрящего ('' — не выбирал),
// others — сколько людей вообще могут открыть игру (для предложения «Показывать»; не говорит, кто что показывает)
async function circle(viewer, game) {
    const out = { share: '', others: 0, friends: [] };
    if (!flags.accountsOn || !viewer) return out;
    const me = viewer.isOwner ? sessions.OWNER : viewer.id;
    await deps.others.ready();
    out.share = deps.others.shareState(me);
    const reach = await deps.others.peopleFor(game, me);
    out.others = reach.length;
    // Взаимность: не показываешь (или скрыл эту игру) — ничего чужого не читаем
    if (!deps.others.sharesProgress(me, game)) return out;
    out.friends = reach.filter((p) => deps.others.sharesProgress(p.id, game)).slice(0, MAX_FRIENDS);
    return out;
}

// GET /api/journal/<игра>/friends
async function here(viewer, game) {
    const c = await circle(viewer, game);
    const out = { me: { share: c.share }, offer: c.share === '' && c.others > 0, friends: [] };
    if (!c.friends.length) return out;
    const db = deps.db();
    const people = c.friends.filter((f) => f.id !== sessions.OWNER).map((f) => f.id);
    // Только три личных поля; заметки, списки, любимое и «играл в последний раз» не выбираем вовсе
    const rows = people.length
        ? await db.all('SELECT user_id, playtime, rating, status FROM user_games WHERE game_id = ? AND user_id IN (SELECT value FROM json_each(?))', [game, JSON.stringify(people)])
        : [];
    const personal = new Map(rows.map((r) => [r.user_id, r]));
    if (c.friends.some((f) => f.id === sessions.OWNER)) {
        const g = await db.get('SELECT playtime, rating, status FROM games WHERE id = ?', [game]);
        if (g) personal.set(sessions.OWNER, g);
    }
    const total = await deps.endingsTotal(game).catch(() => null);
    const list = await Promise.all(c.friends.map(async (f) => {
        const entries = await deps.storesFor(f.id).journal.seenEntries(game).catch(() => []);
        const counts = await progressCounts(game, entries, total);
        const p = personal.get(f.id) || {};
        return {
            name: f.name,
            minutes: Math.floor((Number(p.playtime) || 0) / 60),
            ...(counts.endings ? { endings: counts.endings } : {}),
            ...(counts.scenes ? { scenes: counts.scenes } : {}),
            rating: Math.min(5, Math.max(0, Math.round(Number(p.rating) || 0))),
            status: STATUSES.includes(p.status) ? p.status : '',
        };
    }));
    out.friends = list
        .filter((r) => r.minutes >= 1 || r.rating || r.status || r.endings?.found || r.scenes?.found)
        .sort((a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name));
    return out;
}

// Какие варианты вопроса смотрящего выбирал друг (q — свой вопрос, fq — вопрос друга): Set номеров вариантов смотрящего.
// Сначала равный текст: тот же вариант (тот же язык или подпись без языка). Иначе номер на экране, но только если и там, и там
// в последний раз было столько же вариантов и номер у смотрящего один: скрытый условием вариант сдвигает номера
function matchPicks(q, fq) {
    const out = new Set();
    for (const fo of fq.options) {
        if (!(fo.picked > 0)) continue;
        let j = q.options.findIndex((o) => o.text === fo.text);
        if (j < 0 && q.n > 0 && q.n === fq.n && Number.isInteger(fo.ix) && fo.ix < q.n) {
            const at = q.options.map((o, i) => (o.ix === fo.ix ? i : -1)).filter((i) => i >= 0);
            if (at.length === 1) j = at[0];
        }
        if (j >= 0) out.add(j);
    }
    return out;
}

// GET /api/journal/<игра>/choices/friends → { people: [имя], picks: { ключ: { номер варианта: [номер имени] } } }.
// Номер варианта — место в ответе /choices смотрящего: обе карты читают один choices.json, варианты только дописываются
async function choices(viewer, game) {
    const empty = { people: [], picks: {} };
    const c = await circle(viewer, game);
    if (!c.friends.length) return empty;
    const me = viewer.isOwner ? sessions.OWNER : viewer.id;
    const mine = await deps.storesFor(me).journal.choiceIndex(game);
    if (!mine.size) return empty;
    const theirs = await Promise.all(c.friends.map((f) => deps.storesFor(f.id).journal.choiceIndex(game).catch(() => new Map())));
    const out = { people: [], picks: {} };
    c.friends.forEach((f, k) => {
        let slot = -1;
        for (const [key, q] of mine) {
            const fq = theirs[k].get(key);
            if (!fq) continue;
            const hit = matchPicks(q, fq);
            if (!hit.size) continue;
            if (slot < 0) slot = out.people.push(f.name) - 1;
            const at = out.picks[key] || (out.picks[key] = {});
            for (const j of hit) (at[j] || (at[j] = [])).push(slot);
        }
    });
    return out;
}

module.exports = { circle, here, choices, matchPicks, MAX_FRIENDS, deps };
