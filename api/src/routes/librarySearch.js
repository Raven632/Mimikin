const express = require('express');
const librarySearch = require('../services/librarySearch.js');

// «Своими словами» в библиотеке (services/librarySearch.js). GET — можно ли и почём (цена на кнопке владельца, людям — сколько
// осталось на сегодня), POST — сам поиск. Игры — только открытые человеку: служба берёт их через personal.overlay (utils/access.js:
// область «список»)
const router = express.Router();
const LANGS = ['ru', 'en', 'de'];

router.get('/', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
        res.json(await librarySearch.price(req.person, LANGS.includes(req.query.lang) ? req.query.lang : 'en'));
    } catch (e) {
        console.error('[Своими словами]', e.message);
        res.status(500).json({ error: 'search-failed' });
    }
});

router.post('/', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
        const r = await librarySearch.search(req.person, req.body || {});
        res.status(r.status).json(r.json);
    } catch (e) {
        console.error('[Своими словами]', e.message);
        res.status(500).json({ error: 'search-failed' });
    }
});

module.exports = router;
