const express = require('express');
const dbService = require('../db/database.js');
const { isGameId } = require('./play.js');
const recapService = require('../services/recap.js');
const { noteOf } = require('../services/gameHints.js');

// «Ранее в игре» (services/recap.js): ?lang= — язык человека, make=1 — сделать пересказ, если можно и нужно (окно игры
// спрашивает так заранее, при открытии, чтобы к запуску он был готов). Пересказ свой у каждого — по его «Пути». note — его заметка к
// игре, свежая из базы: плашка показывает её рядом с пересказом, а «Заметка на следующий раз» при выходе — правит (GameFrame)
const router = express.Router();
router.get('/:id', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const id = req.params.id;
    if (!isGameId(id)) return res.status(400).json({ error: 'Некорректный идентификатор' });
    try {
        if (!(await dbService.get().get('SELECT id FROM games WHERE id = ?', [id]))) return res.status(404).json({ error: 'Игра не найдена' });
        const user = !req.person || req.person.isOwner || req.person.id === 'owner' ? 'owner' : req.person.id;
        res.json({ ...await recapService.recap(id, req.person, String(req.query.lang || ''), { make: req.query.make === '1' }), note: await noteOf(user, id) });
    } catch (e) {
        console.error('[Ранее в игре]', e.message);
        res.status(500).json({ error: 'recap-failed' });
    }
});

module.exports = router;
