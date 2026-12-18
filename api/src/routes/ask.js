const express = require('express');
const dbService = require('../db/database.js');
const { isGameId } = require('./play.js');
const ask = require('../services/ask.js');

// «Спросить игру» (services/ask.js). Права — utils/access.js: цена и вопрос — тем, кому открыта игра; можно ли человеку спросить
// нейросетью и сколько осталось на сегодня, решает служба (ask_people, ask_daily_cents). /today — сколько потрачено сегодня,
// только владельцу («Настройки»: в списке для людей его нет)
const router = express.Router();
const known = async (req, res) => {
    if (!isGameId(req.params.id)) { res.status(400).json({ error: 'Некорректный идентификатор' }); return false; }
    if (await dbService.get().get('SELECT id FROM games WHERE id = ?', [req.params.id])) return true;
    res.status(404).json({ error: 'Игра не найдена' });
    return false;
};

router.get('/today', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try { res.json(await ask.today()); } catch (e) { res.status(500).json({ error: 'ask-failed' }); }
});

router.get('/:id/price', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
        if (await known(req, res)) res.json(await ask.price(req.params.id, req.person));
    } catch (e) {
        console.error('[Спросить игру]', e.message);
        res.status(500).json({ error: 'ask-failed' });
    }
});

router.post('/:id', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
        if (!(await known(req, res))) return;
        const r = await ask.handle(req.params.id, req.person, req.body || {});
        res.status(r.status).json(r.json);
    } catch (e) {
        console.error('[Спросить игру]', e.message);
        res.status(500).json({ error: 'ask-failed' });
    }
});

module.exports = router;
