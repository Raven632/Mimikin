const express = require('express');
const friendMail = require('../services/friendMail.js');
const mapNotes = require('../services/mapNotes.js');
const dbService = require('../db/database.js');

// Советы и картинки друзьям (services/friendMail.js) и «убрать все мои записки на карте». Стоит ПОСЛЕ замка (server.js): адреса — в
// списке прав (utils/access.js). Игру в адресе или теле замок для ограниченного человека проверяет сам (404, как у закрытой); владельцу
// и несуществующую игру отсекает служба (gameOk). Остальное — по req.allowed
const notRestoring = (req, res, next) => (!dbService.restoring
    ? next()
    : res.status(503).json({ error: 'Идёт восстановление копии, попробуйте через минуту', reason: 'restoring' }));

const NOT_FOUND = { error: 'Игра не найдена' };

// gallery — службы кадров галереи (knows, filesWithTags). Без них (тесты) подставляются заглушки службы
function createFriendMailRouter({ gallery = null } = {}) {
    if (gallery) friendMail.deps.gallery = gallery;
    const router = express.Router();
    const me = (req) => req.person.id;
    const game = (req) => (typeof req.query.game === 'string' ? req.query.game : '');

    router.get('/friendmail/people', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        if (!(await friendMail.gameOk(game(req)))) return res.status(404).json(NOT_FOUND);
        res.json(await friendMail.people(me(req), game(req)));
    });
    router.get('/friendmail/sent', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        if (!(await friendMail.gameOk(game(req)))) return res.status(404).json(NOT_FOUND);
        res.json(await friendMail.sent(me(req), game(req)));
    });
    router.post('/friendmail/recommend', notRestoring, async (req, res) => {
        const r = await friendMail.recommend(me(req), req.body || {});
        if (r.error === 'not-found') return res.status(404).json({ error: 'Не найден', reason: 'not-found' });
        if (r.error) return res.status(r.error === 'already' ? 409 : r.error === 'slow' ? 429 : 400).json({ error: r.error, reason: r.error });
        res.json({ ok: true });
    });
    router.delete('/friendmail/recommend', notRestoring, async (req, res) => {
        res.json({ ok: await friendMail.withdraw(me(req), game(req), typeof req.query.to === 'string' ? req.query.to : '') });
    });
    router.post('/friendmail/recommend/:item/answer', notRestoring, async (req, res) => {
        const r = await friendMail.answer(me(req), req.params.item, req.body?.answer, req.allowed);
        if (!r) return res.status(404).json({ error: 'Не найден', reason: 'not-found' });
        res.json(r);
    });
    router.get('/friendmail/inbox', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.json(await friendMail.inbox(me(req), req.person, req.allowed));
    });
    router.post('/friendmail/picture', notRestoring, async (req, res) => {
        const r = await friendMail.sendPicture(me(req), req.body || {});
        if (r.error === 'not-found') return res.status(404).json({ error: 'Не найден', reason: 'not-found' });
        if (r.error) return res.status(r.error === 'slow' ? 429 : 400).json({ error: r.error, reason: r.error });
        res.json(r);
    });
    router.delete('/friendmail/picture/:item', notRestoring, async (req, res) => {
        if (!(await friendMail.removePicture(me(req), req.params.item))) return res.status(404).json({ error: 'Не найден', reason: 'not-found' });
        res.json({ ok: true });
    });
    router.post('/friendmail/seen', notRestoring, async (req, res) => {
        res.json({ ok: await friendMail.markSeen(me(req), String(req.body?.game || '')) });
    });
    // Id в адресе — письма, а не игры (в списке прав :id — игра, поэтому :item); игру проверяет путь к файлу по записи письма
    for (const which of ['thumb', 'full']) {
        router.get(`/friendmail/picture/:item/${which}`, async (req, res) => {
            const file = await friendMail.pictureFile(me(req), req.params.item, which, req.allowed);
            if (!file) return res.status(404).end();
            res.setHeader('Cache-Control', 'private, max-age=3600');
            res.sendFile(file);
        });
    }

    // Свои записки на карте: сколько и убрать все (для экрана «Для других»)
    router.get('/map-notes/mine', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.json({ n: await mapNotes.mineCount(me(req)) });
    });
    router.delete('/map-notes/mine', notRestoring, async (req, res) => {
        res.json({ removed: await mapNotes.removeMine(me(req)) });
    });
    return router;
}

module.exports = { createFriendMailRouter };
