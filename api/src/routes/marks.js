const express = require('express');
const { isSafeSegment } = require('../utils/validate.js');
const { requireAuth } = require('./auth.js');
const personStores = require('../utils/personStores.js');
const { uiWords } = require('../utils/uiWords.js');
const { knownWords } = require('../utils/heroineStats.js');
const { MAX_MARKS, MAX_SHOTS } = require('../utils/marks.js');

// Моменты, снимки и перемотка для окна игры в библиотеке («Продолжить с…», вкладка «Скриншоты»): список с кадрами,
// кадр целиком, подписать, «Оставить» точку перемотки, убрать. Создаёт их сама игра
// (сервер игр, routes/play.js), открыть игру на моменте — запуск с ?mark=<id> (frontend launchGame)
// Версия игры для «Где вышли» посреди сцены — inode её папки (utils/marks.js, folderRev); хранилище владельца общее с
// сервером игр, у остальных людей свои (utils/personStores.js)
const store = personStores.owner.marks;
const mine = (req) => personStores.storesFor(req.person).marks;

const router = express.Router();
router.use(requireAuth);
router.param('id', (req, res, next, value) => (
    isSafeSegment(value) && !value.startsWith('.') ? next() : res.status(400).json({ error: 'Некорректный идентификатор' })
));
router.param('mark', (req, res, next, value) => (store.validId(value) ? next() : res.status(400).json({ error: 'bad-mark' })));

// Место момента (m.map — как его показала игра) — ещё и на языке интерфейса, если перевод игр или наборы слов его знают
// (utils/uiWords.js): mapTr { en?, ru?, de? }. Сбой — список как есть
router.get('/:id', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    // Сколько можно: тело остаётся массивом, его читают loadResume, useShots и журнал
    res.setHeader('X-Marks-Limit', String(MAX_MARKS));
    res.setHeader('X-Shots-Limit', String(MAX_SHOTS));
    const rows = await mine(req).list(req.params.id);
    // «Прохождение N» у момента: номер прохождения точки по таблице «Пути» этого же человека; нет номера — без пометки
    const runs = Array.isArray(rows) ? await personStores.storesFor(req.person).journal.runs(req.params.id).catch(() => null) : null;
    const list = runs ? rows.map((m) => (m?.line && runs.has(m.line) ? { ...m, run: runs.get(m.line) } : m)) : rows;
    const words = Array.isArray(list) ? await uiWords(req.params.id, list.map((m) => m?.map), { known: knownWords, partial: false }).catch(() => new Map()) : new Map();
    res.json(words.size ? list.map((m) => (words.has(m?.map) ? { ...m, mapTr: words.get(m.map) } : m)) : list);
});
// Убрать или вернуть несколько сразу (окно игры, режим «Выбрать»): в корзину и обратно. Кривые id — 400 на всё тело; несуществующие remove пропускает, restore отвечает not-found
const idsOf = (req) => {
    const ids = req.body?.ids;
    return Array.isArray(ids) && ids.length && ids.length <= MAX_MARKS + MAX_SHOTS && ids.every((x) => typeof x === 'string' && store.validId(x)) ? [...new Set(ids)] : null;
};
router.post('/:id/remove', express.json({ limit: '32kb' }), async (req, res) => {
    const ids = idsOf(req);
    if (!ids) return res.status(400).json({ error: 'bad-ids' });
    res.json({ removed: await mine(req).removeMany(req.params.id, ids) });
});
router.post('/:id/restore', express.json({ limit: '32kb' }), async (req, res) => {
    const ids = idsOf(req);
    if (!ids) return res.status(400).json({ error: 'bad-ids' });
    const out = await mine(req).restoreMany(req.params.id, ids);
    // Ни одна не вернулась из-за лимита — 409, как у «Оставить»
    res.status(!out.restored.length && out.failed.some((f) => f.error === 'too-many') ? 409 : 200).json(out);
});
router.get('/:id/:mark/thumb', async (req, res) => {
    const file = await mine(req).thumb(req.params.id, req.params.mark);
    if (!file) return res.status(404).end();
    res.sendFile(file, { maxAge: '1d' });
});
router.get('/:id/:mark/shot', async (req, res) => {
    const file = await mine(req).shot(req.params.id, req.params.mark);
    if (!file) return res.status(404).end();
    res.sendFile(file, { maxAge: '1d' });
});
router.post('/:id/:mark/keep', async (req, res) => {
    const result = await mine(req).keep(req.params.id, req.params.mark);
    res.status(result.error ? (result.error === 'too-many' ? 409 : 404) : 200).json(result);
});
router.patch('/:id/:mark', express.json({ limit: '4kb' }), async (req, res) => {
    if (typeof req.body?.label !== 'string') return res.status(400).json({ error: 'bad-label' });
    res.status((await mine(req).rename(req.params.id, req.params.mark, req.body.label)) ? 200 : 404).json({ success: true });
});
router.delete('/:id/:mark', async (req, res) => {
    const done = await mine(req).remove(req.params.id, req.params.mark);
    // Закреплённая точка перед необратимым не удаляется
    res.status(done === 'pinned' ? 409 : done ? 200 : 404).json({ success: done === true });
});

module.exports = router;
module.exports.store = store;
