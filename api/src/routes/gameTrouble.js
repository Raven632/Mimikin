const express = require('express');
const fsp = require('fs').promises;
const path = require('path');
const gameErrors = require('../services/gameErrors.js');
const { SAVES_DIR } = require('../config/index.js');
const personStores = require('../utils/personStores.js');
const { isSlotKey } = require('../utils/savestore.js');

// «Игра не запускается»: окно игры и экран остановки спрашивают, падала ли она на старте раньше (с любого устройства).
// Читает любой, кому игра открыта — замок прав (utils/access.js) проверяет игру до маршрута. Журнал ошибок общий, и «игра шла
// как надо» — тоже общее: запись «Пути» не из загрузки или слот сейва новее сбоя у кого угодно (игра не запускается или нет —
// свойство игры, а не человека). Устройство в ответе называется только по записям спрашивающего (gameErrors.trouble)
const router = express.Router();

// Когда игра у этого человека в последний раз дошла до сцены (мс); 0 — не видно
async function ranAt(person, game) {
    const stores = personStores.storesFor(person);
    let at = 0;
    const entries = await Promise.resolve().then(() => stores.journal.list(game)).catch(() => []);
    for (const e of entries) if (e?.kind !== 'start' && Number(e?.at) > at) at = Number(e.at);
    const dir = path.join(stores.root, path.basename(game));
    for (const f of await fsp.readdir(dir).catch(() => [])) {
        if (!f.endsWith('.json')) continue;
        let key;
        try { key = decodeURIComponent(f.slice(0, -5)); } catch { continue; }
        if (!isSlotKey(key)) continue;
        const st = await fsp.stat(path.join(dir, f)).catch(() => null);
        if (st && st.mtimeMs > at) at = st.mtimeMs;
    }
    return at;
}

// Когда игра в последний раз дошла до сцены у кого угодно: у владельца и у каждого человека из _saves/.people
async function ranAtAny(game, people = null) {
    const ids = people || (await fsp.readdir(path.join(SAVES_DIR, personStores.PEOPLE_DIR)).catch(() => [])).filter((id) => /^u[0-9a-f]{16}$/.test(id));
    const all = await Promise.all([ranAt(null, game), ...ids.map((id) => ranAt({ id }, game).catch(() => 0))]);
    return Math.max(...all);
}

// { trouble: { since, last, where, updated } | null }; ?before=мс — только сбои, начавшиеся раньше (экран остановки)
router.get('/:game', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
        const me = { id: req.person && !req.person.isOwner ? req.person.id : 'owner', device: gameErrors.deviceOf(req.get('user-agent') || '') };
        res.json({ trouble: await gameErrors.trouble(req.params.game, await ranAtAny(req.params.game), Number(req.query.before) || 0, me) });
    } catch {
        res.status(500).json({ error: 'trouble-failed' });
    }
});

module.exports = router;
module.exports.ranAt = ranAt;
module.exports.ranAtAny = ranAtAny;
