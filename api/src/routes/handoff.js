const express = require('express');
const dbService = require('../db/database.js');
const { isGameId } = require('./play.js');
const gameAccess = require('../services/gameAccess.js');
const personStores = require('../utils/personStores.js');
const { emitToPerson } = require('../utils/cache.js');
const { shownTitle } = require('../utils/title.js');

// «Продолжить на телефоне»: где у человека сейчас открыта игра и передача её на другое устройство. Рамка игры (frontend,
// GameFrame) раз в минуту говорит «у меня открыта эта игра» (POST now), другое устройство видит это на главной (GET now) и
// просит игру себе (POST take): та вкладка выходит из игры так же, как по кнопке «В библиотеку» (сейвы и «Где вышли»
// долетают), и отвечает POST ready — тогда второе устройство запускает игру с того же места. Всё в памяти: это «сейчас»,
// а не история, и после перезапуска сервера рамки скажут о себе заново через минуту. События — только устройствам этого же
// человека (emitToPerson): чужих вкладок здесь не видно. tab — случайный номер вкладки (sessionStorage), им вкладка узнаёт
// свои события и не отвечает сама себе
const router = express.Router();

// Рамка шлёт «я здесь» раз в минуту; три пропущенных — вкладку закрыли или компьютер уснул
const TTL = 3 * 60e3;
const TAB = /^[0-9a-z]{8,32}$/;
const DEVICES = ['computer', 'phone', 'tablet'];
// Вкладок с игрой у одного человека больше не бывает; лишние — старые, их и убираем
const MAX_TABS = 12;
// человек → Map(вкладка → { game, device, at })
const live = new Map();
// Тестам: «Путь» человека без файлов на диске и своё «сейчас»
const deps = { journal: (person) => personStores.storesFor(person).journal, now: () => Date.now() };

// Вкладки человека без просроченных
const tabsOf = (person) => {
    const now = deps.now();
    const tabs = live.get(person.id) || new Map();
    for (const [tab, e] of tabs) if (now - e.at > TTL) tabs.delete(tab);
    if (!tabs.size) live.delete(person.id);
    return tabs;
};
const tabOf = (v) => (typeof v === 'string' && TAB.test(v) ? v : '');
// Игра есть и человеку открыта: скрытая отвечает так же, как несуществующая (utils/access.js). Область строки доступа — NONE,
// поэтому проверяем здесь
async function openGame(person, game) {
    if (typeof game !== 'string' || !isGameId(game)) return null;
    if (!(await gameAccess.may(person, game))) return null;
    return (await dbService.get().get('SELECT id, title, link, meta_locked FROM games WHERE id = ?', [game])) || null;
}
// Где человек сейчас: место последней записи «Пути» текущего прохождения (карта титула запуска без «Новой игры» не в счёт) (у новой локации — её название, у сцены и выбора — карта); нет — пусто
async function placeOf(person, game) {
    const entries = await Promise.resolve().then(() => deps.journal(person).list(game, { line: 'now' })).catch(() => []);
    for (let i = entries.length - 1; i >= 0; i--) {
        const e = entries[i];
        if (e?.kind === 'map' && (e.label || e.map)) return e.label || e.map;
        if (e?.map) return e.map;
    }
    return '';
}

// { game | null, tab, device }: рамка открыта (раз в минуту) или закрыта (game null)
router.post('/now', async (req, res) => {
    const tab = tabOf(req.body?.tab);
    if (!tab) return res.status(400).json({ error: 'bad-tab' });
    const tabs = tabsOf(req.person);
    const was = tabs.get(tab);
    if (req.body?.game == null) {
        if (was) { tabs.delete(tab); emitToPerson(req.person.id, 'handoff-now', { tab, game: null }); }
        return res.json({ ok: true });
    }
    try {
        if (!(await openGame(req.person, req.body.game))) return res.status(404).json({ error: 'Игра не найдена' });
    } catch {
        return res.status(500).json({ error: 'handoff-failed' });
    }
    const device = DEVICES.includes(req.body.device) ? req.body.device : 'computer';
    if (!was && tabs.size >= MAX_TABS) tabs.delete([...tabs.entries()].sort((a, b) => a[1].at - b[1].at)[0][0]);
    tabs.set(tab, { game: req.body.game, device, at: deps.now() });
    live.set(req.person.id, tabs);
    // Новость — только когда игра на вкладке сменилась: «я ещё здесь» раз в минуту другим устройствам не нужно
    if (!was || was.game !== req.body.game) emitToPerson(req.person.id, 'handoff-now', { tab, game: req.body.game });
    res.json({ ok: true });
});

// Что открыто на другой вкладке (самое свежее): { game, title, place, device, at } или { game: null }
router.get('/now', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const self = tabOf(req.query.tab);
    const other = [...tabsOf(req.person).entries()].filter(([tab]) => tab !== self).sort((a, b) => b[1].at - a[1].at);
    try {
        for (const [, e] of other) {
            const row = await openGame(req.person, e.game);
            if (!row) continue;
            return res.json({ game: e.game, title: shownTitle(row).title, place: await placeOf(req.person, e.game), device: e.device, at: e.at });
        }
        res.json({ game: null });
    } catch {
        res.status(500).json({ error: 'handoff-failed' });
    }
});

// { game, tab, device }: «Продолжить здесь» — вкладке, где игра открыта, уходит просьба выйти. Её уже нет — 404
router.post('/take', async (req, res) => {
    const tab = tabOf(req.body?.tab);
    const game = req.body?.game;
    if (!tab || typeof game !== 'string') return res.status(400).json({ error: 'bad-request' });
    const target = [...tabsOf(req.person).entries()].filter(([other, e]) => other !== tab && e.game === game).sort((a, b) => b[1].at - a[1].at)[0];
    if (!target || !(await openGame(req.person, game).catch(() => null))) return res.status(404).json({ error: 'gone' });
    const device = DEVICES.includes(req.body.device) ? req.body.device : 'phone';
    emitToPerson(req.person.id, 'handoff-take', { game, to: target[0], from: tab, device });
    res.json({ ok: true });
});

// { game, tab, to }: вкладка вышла из игры, сейвы долетели — тому, кто просил (to), можно запускать
router.post('/ready', (req, res) => {
    const tab = tabOf(req.body?.tab);
    const game = req.body?.game;
    if (!tab || typeof game !== 'string' || !isGameId(game)) return res.status(400).json({ error: 'bad-request' });
    const tabs = tabsOf(req.person);
    if (tabs.get(tab)?.game === game) tabs.delete(tab);
    emitToPerson(req.person.id, 'handoff-ready', { game, from: tab, to: tabOf(req.body.to) || null });
    res.json({ ok: true });
});

module.exports = router;
module.exports.deps = deps;
module.exports.live = live;
module.exports.TTL = TTL;
