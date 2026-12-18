const express = require('express');
const { isGameId } = require('./play.js');
const gameFiles = require('../services/gameFiles.js');

// «Файлы» в окне игры (services/gameFiles.js): только чтение, только главному администратору. Людям маршрут закрыт замком
// (utils/access.js — его в их списке нет), а здесь то же самое ещё раз: папка игры — не для чужих глаз
const FAIL = { 'bad-path': 400, 'not-found': 404, locked: 403, 'not-dir': 400, unsupported: 415, 'too-big': 413 };

function createGameFilesRouter(gamesDir) {
    const router = express.Router();
    router.use((req, res, next) => (req.person?.isOwner ? next() : res.status(403).json({ error: 'Только администратору' })));
    router.param('id', (req, res, next, id) => (isGameId(id) ? next() : res.status(400).json({ error: 'Некорректный идентификатор' })));
    const rel = (req) => (typeof req.query.f === 'string' ? req.query.f : req.query.f === undefined ? '' : null);
    const fail = (res, error) => res.status(FAIL[error] || 500).json({ error });
    const guard = (fn) => async (req, res) => {
        const f = rel(req);
        if (f === null) return fail(res, 'bad-path');
        try { await fn(req, res, f); } catch (e) { console.error('[Файлы игры]', e.message); if (!res.headersSent) res.status(500).json({ error: 'files-failed' }); }
    };

    router.get('/:id/list', guard(async (req, res, f) => {
        const out = await gameFiles.list(gamesDir, req.params.id, f, req.query.offset);
        if (out.error) return fail(res, out.error);
        res.setHeader('Cache-Control', 'no-store');
        res.json(out);
    }));
    router.get('/:id/text', guard(async (req, res, f) => {
        const out = await gameFiles.text(gamesDir, req.params.id, f);
        if (out.error) return fail(res, out.error);
        res.setHeader('Cache-Control', 'no-store');
        res.json(out);
    }));
    router.get('/:id/raw', guard(async (req, res, f) => {
        const out = await gameFiles.media(gamesDir, req.params.id, f);
        if (out.error) return res.status(FAIL[out.error] || 500).end();
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        if (out.file) {
            return res.sendFile(out.file, { dotfiles: 'allow', headers: { 'Content-Type': out.type } }, (err) => {
                if (err && !res.headersSent) res.status(err.status || 500).end();
            });
        }
        res.setHeader('Content-Type', out.type);
        res.send(out.data);
    }));
    return router;
}

module.exports = { createGameFilesRouter };
