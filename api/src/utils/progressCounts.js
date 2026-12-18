// Концовки и сцены «Пути» числами — одно правило для «Ещё не видели» и «Друзей в этой игре»: два счёта по одним записям
// разошлись бы, и у друга вышло бы не то, что видите вы у себя.
// entries — seenEntries человека, total — сколько концовок в игре (null — не знаем). Что не знаем, в ответе опущено:
// концовки без итога — только {found} и только если найдена хоть одна; сцены — пока нет галереи, их нет
async function progressCounts(id, entries, total) {
    const out = {};
    const found = new Set(entries.filter((e) => e.kind === 'ending').map((e) => e.key)).size;
    if (total) out.endings = { found: Math.min(total, found), total };
    else if (found > 0) out.endings = { found };
    const sceneUnlock = require('../services/sceneUnlock.js');
    const scenes = await sceneUnlock.sceneCounts(id, entries).catch(() => null);
    if (scenes) out.scenes = scenes;
    return out;
}

module.exports = { progressCounts };
