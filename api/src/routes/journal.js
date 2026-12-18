const express = require('express');
const { isSafeSegment } = require('../utils/validate.js');
const { requireAuth } = require('./auth.js');
const personStores = require('../utils/personStores.js');
const { endingsTotal } = require('../utils/endings.js');
const { progressCounts } = require('../utils/progressCounts.js');
const friendsProgress = require('../services/friendsProgress.js');

// «Путь» по игре для окна игры в библиотеке: записи и кадры сцен. Пишет их сама игра (сервер игр, routes/play.js)
const store = personStores.owner.journal;
const mine = (req) => personStores.storesFor(req.person).journal;

const router = express.Router();
router.use(requireAuth);
router.param('id', (req, res, next, value) => (
    isSafeSegment(value) && !value.startsWith('.') ? next() : res.status(400).json({ error: 'Некорректный идентификатор' })
));
router.param('entry', (req, res, next, value) => (store.validId(value) ? next() : res.status(400).json({ error: 'bad-entry' })));

// ?line=now — только текущее прохождение, ?line=<номер> — это прохождение, ?seen=1 — «увиденное» в виде записей (без лимита «Пути»)
const LINE = /^[0-9a-z]{6,32}$/;
router.get('/:id', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const j = mine(req);
    if (req.query.seen === '1') return res.json(await j.seenEntries(req.params.id));
    const line = req.query.line === 'now' || LINE.test(String(req.query.line || '')) ? String(req.query.line) : undefined;
    res.json(await j.list(req.params.id, { line }));
});
// Прохождения игры для переключателя «Пути»: { now, lines: [{ id, n, from, to, playtime, count }] }
router.get('/:id/lines', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await mine(req).lines(req.params.id));
});
// Карта выборов (вкладка «Выборы»): вопросы со всеми вариантами и счётом. point — развилка (копия точки перед выбором),
// пока жива; у вопросов старых игр (без ключа, partial) — точка из записи «Пути», если она ещё жива среди моментов
router.get('/:id/choices', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const stores = personStores.storesFor(req.person);
    const id = req.params.id;
    const [list, forks, marks, runOf] = await Promise.all([stores.journal.choices(id), stores.marks.forks(id, { withLine: true }), stores.marks.list(id), stores.journal.runs(id)]);
    const alive = new Map(marks.filter((m) => m.save).map((m) => [m.id, m.line]));
    const now = await stores.journal.current(id);
    res.json(list.map(({ point, ...q }) => {
        const mark = q.key ? forks[q.key]?.id : (point && alive.has(point) ? point : '');
        // Развилка из другого прохождения: кнопка скажет, какое откроет (номер 0 — «Раньше»)
        const line = q.key ? forks[q.key]?.line : alive.get(point);
        const pointRun = mark && line && runOf.get(line) !== runOf.get(now) ? runOf.get(line) : undefined;
        return { ...q, ...(mark ? { point: mark } : {}), ...(pointRun !== undefined ? { pointRun } : {}) };
    }));
});
// «Ещё не видели»: сколько сцен комнаты воспоминаний открыто (последний счёт игры); нет — null
router.get('/:id/room', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await mine(req).room(req.params.id));
});
// «Ещё не видели» числами, без названий и картинок (спойлеры): концовки, сцены, карты с невиденными сценами. Раздел,
// которого не знаем (галерея не собрана, концовок не сосчитать), опущен. По «Пути» того, кто спрашивает
router.get('/:id/unseen', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const id = req.params.id;
    const entries = await mine(req).seenEntries(id);
    const out = {};
    const total = await endingsTotal(id).catch(() => null);
    const sceneUnlock = require('../services/sceneUnlock.js');
    const counts = await progressCounts(id, entries, total);
    if (total) out.endings = counts.endings;
    if (counts.scenes) {
        out.scenes = counts.scenes;
        const maps = await sceneUnlock.sceneMaps(id, entries).catch(() => null);
        if (maps?.unseenMaps?.length) out.places = maps.unseenMaps.length;
    }
    res.json(out);
});
// Сколько разных концовок видно в данных игры (utils/endings.js); null — не знаем (одно название на все, данные закрыты)
router.get('/:id/endings', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ total: await endingsTotal(req.params.id).catch(() => null) });
});
// «Друзья в этой игре»: числа друзей, кто показывает прогресс (взаимно, по согласию), без мест и дат. Игра, закрытая смотрящему,
// отвечает 404 раньше (access.js); доступ каждого друга и блокировки проверяет сам сервис
router.get('/:id/friends', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
        res.json(await friendsProgress.here(req.person, req.params.id));
    } catch (e) {
        console.error('[Друзья]', e.message);
        res.status(500).json({ error: 'friends-failed' });
    }
});
// Имена друзей у вариантов вкладки «Выборы»: { people: [имя…], picks: { ключ вопроса: { номер варианта: [номер имени…] } } }
router.get('/:id/choices/friends', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
        res.json(await friendsProgress.choices(req.person, req.params.id));
    } catch (e) {
        console.error('[Друзья]', e.message);
        res.status(500).json({ error: 'friends-failed' });
    }
});
router.get('/:id/:entry/thumb', async (req, res) => {
    const file = await mine(req).thumb(req.params.id, req.params.entry);
    if (!file) return res.status(404).end();
    res.sendFile(file, { maxAge: '7d' });
});

module.exports = router;
module.exports.store = store;
