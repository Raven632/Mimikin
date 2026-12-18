const express = require('express');
const hidden = require('../services/hidden.js');

// «Не показывать» (services/hidden.js): список тегов человека и способ. Список у каждого свой — и у владельца, и у людей.
// shown(name) — можно ли тег записать (не служебный и не тема, которую библиотека не показывает никогда);
// pictures(req) — теги картинок открытых человеку игр для подсказок
function createHideTagsRouter({ shown = () => true, pictures = async () => null } = {}) {
    const router = express.Router();
    const fail = (res, e, label) => {
        console.error(`[Не показывать] ${label}:`, e.message);
        res.status(500).json({ error: 'Не получилось', reason: 'hidden-failed' });
    };

    // → { tags, mode, of: { имя темы: запись } }
    router.get('/', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        try { res.json(await hidden.view(req.person)); } catch (e) { fail(res, e, 'Список'); }
    });

    // Теги, которые в библиотеке человека есть: поле в «Настройках» подсказывает из них
    router.get('/suggest', async (req, res) => {
        try {
            res.json({ tags: await hidden.suggest(req.person, { pictures: await Promise.resolve(pictures(req)).catch(() => null) }) });
        } catch (e) { fail(res, e, 'Подсказки'); }
    });

    // { add?, remove?, mode? } → новый список в том же виде, что GET
    router.post('/', express.json(), async (req, res) => {
        const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
        if (req.body?.mode !== undefined && !['hide', 'blur'].includes(req.body.mode)) return res.status(400).json({ error: 'Нет такого способа', reason: 'bad-mode' });
        try {
            await hidden.change(req.person, { add: list(req.body?.add).filter((x) => shown(x.trim().toLowerCase().replace(/\s+/g, '_'))), remove: list(req.body?.remove), mode: req.body?.mode });
            res.json(await hidden.view(req.person));
        } catch (e) { fail(res, e, 'Запись'); }
    });

    return router;
}

module.exports = createHideTagsRouter;
