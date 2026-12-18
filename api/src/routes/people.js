const express = require('express');
const dbService = require('../db/database.js');
const { isGameId } = require('./play.js');
const people = require('../services/people.js');
const peopleTl = require('../services/peopleTl.js');
const hidden = require('../services/hidden.js');
const libraryScenes = require('../services/libraryScenes.js');
const peopleStrip = require('../services/peopleStrip.js');

// «Кто есть кто» (services/people.js): люди, места и связи игры; встречен ли человек и найдены ли сцены — по «Пути» того, кто
// спрашивает. Людям — GET, лица и картинки (utils/access.js); описать (кнопка с ценой), цена и правка — только владельцу
const router = express.Router();
const LANGS = ['ru', 'en', 'de'];
const langOf = (v) => (LANGS.includes(v) ? v : 'en');
const known = async (req, res) => {
    if (!isGameId(req.params.id)) { res.status(400).json({ error: 'Некорректный идентификатор' }); return false; }
    if (await dbService.get().get('SELECT id FROM games WHERE id = ?', [req.params.id])) return true;
    res.status(404).json({ error: 'Игра не найдена' });
    return false;
};
const failed = (res, e) => {
    if (!e.status) console.error('[Кто есть кто]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'people-failed', reason: e.reason });
};

// price=1 — и цену описания (владельцу; окно спрашивает так, когда открыли вкладку); auto=1 — первое открытие вкладки: короткие описания сами
// (services/peopleNotes.js, если включено в «Настройках → Нейросеть» и дневной предел не выбран). Язык прогрева перевода мест и условий
// (peopleTl.js) — только из явного ?lang=: пустой здесь становится en
router.get('/:id', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!(await known(req, res))) return;
    try {
        const view = await people.view(req.params.id, req.person, langOf(req.query.lang), { owner: !!req.person?.isOwner, price: req.query.price === '1', auto: req.query.auto === '1', seen: LANGS.includes(req.query.lang), queue: LANGS.includes(req.query.lang) });
        // Ленты сцен — без того, что человек просил не показывать (services/hidden.js)
        res.json(await hidden.peopleView(req.person, req.params.id, view, libraryScenes));
    } catch (e) { failed(res, e); }
});
// Лист лиц целиком (4×2 лица MV/MZ): вырезает окно (CSS). Только листы людей этой игры
router.get('/:id/face', async (req, res) => {
    if (!(await known(req, res))) return;
    try {
        const img = await people.face(req.params.id, typeof req.query.f === 'string' ? req.query.f : '');
        if (!img) return res.status(404).json({ error: 'Нет такого лица' });
        res.setHeader('Content-Type', img.type);
        res.setHeader('Cache-Control', 'private, max-age=86400');
        res.end(img.data);
    } catch (e) { failed(res, e); }
});
// Картинка человека без листа лиц (кадр в рост, спрайт карты, враг): только отпечатки из решения этой игры (services/peoplePics.js)
router.get('/:id/pic/:hash', async (req, res) => {
    if (!(await known(req, res))) return;
    try {
        const img = await people.pic(req.params.id, req.params.hash);
        if (!img) return res.status(404).json({ error: 'Нет такой картинки' });
        res.setHeader('Content-Type', img.type);
        res.setHeader('Cache-Control', 'private, max-age=86400');
        res.end(img.data);
    } catch (e) { failed(res, e); }
});
// Золотая точка у лица (services/people.js, readyOf): у кого из встреченных ближайшая ненайденная сцена уже открывается по его сейву.
// Разбор игры ещё строится — { pending: true }: окно спросит снова. Ответ не ждёт сборки
router.get('/:id/ready', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!(await known(req, res))) return;
    try { res.json(await people.readyOf(req.params.id, req.person)); } catch (e) { failed(res, e); }
});
// «Ранее в игре»: с кем он был в последний заход — до 6 встреченных по местам и сценам последних записей «Пути»
router.get('/:id/recent', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!(await known(req, res))) return;
    // Лица — без голов из сцен, которые он просил не показывать (hidden.peopleView): голова из CG чаще встречается вместо спрайта
    try { res.json(await hidden.peopleView(req.person, req.params.id, await people.recentOf(req.params.id, req.person, langOf(req.query.lang)), libraryScenes)); } catch (e) { failed(res, e); }
});
// «Слова игры», группа «Кто есть кто» (services/peopleTl.js): места, имена условий и «Её чисел» на языке игры — что окно показывает сейчас и
// откуда. Работает и без включённого перевода игры, и без ключа службы. Только владелец: людям этих адресов нет (utils/access.js)
router.get('/:id/words', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!(await known(req, res))) return;
    try {
        const lang = langOf(req.query.lang);
        const out = await peopleTl.listOf(req.params.id, lang);
        // Перевода ещё не было — пусть встанет в очередь (ответ его не ждёт; без службы очереди нет)
        const w = await people.walkOf(req.params.id).catch(() => null);
        if (w) peopleTl.maybe(req.params.id, lang, w, await require('../services/gallery.js').cached(req.params.id).catch(() => null)).catch(() => null);
        res.json(out);
    } catch (e) { failed(res, e); }
});
// Правка строки группы: { lang, src, text, scope?: 'game' | 'all', revert? } → { ok, item }. Пишет «Слова игры» (у места — и src без этажа):
// правка главнее любого перевода в окне и в игре. scope по умолчанию — эта игра
router.put('/:id/words', async (req, res) => {
    if (!(await known(req, res))) return;
    const { lang, src, text, scope = 'game', revert = false } = req.body || {};
    if (!LANGS.includes(lang)) return res.status(400).json({ error: 'lang — ru, en или de' });
    if (typeof src !== 'string' || !src || src.length > 200) return res.status(400).json({ error: 'src — строка' });
    if (!revert && (typeof text !== 'string' || text.length > 200 || /[\t\r\n]/.test(text))) return res.status(400).json({ error: 'text — одна строка до 200 знаков' });
    if (!['game', 'all'].includes(scope) || typeof revert !== 'boolean') return res.status(400).json({ error: 'scope — game или all, revert — да/нет' });
    try { res.json({ ok: true, item: await peopleTl.setWord(req.params.id, lang, { src, text: revert ? undefined : text, scope, revert }) }); } catch (e) { failed(res, e); }
});
const PID = /^(?:a\d{1,6}|s[0-9a-f]{10})$/;
// «Её страница»: все сцены человека по полному составу и их кадры (CG) — для окна поверх окна игры. Скрытые теги — как в лентах, но и в сетке
// кадров: «убирать» — сцена и все её кадры, «размывать» — v у сцены и у каждого её кадра (иначе спрятанное всплыло бы в сетке CG)
router.get('/:id/:pid/scenes', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!(await known(req, res))) return;
    if (!PID.test(req.params.pid)) return res.status(400).json({ error: 'Некорректный человек' });
    try {
        const view = await people.scenesView(req.params.id, req.person, req.params.pid, { libraryScenes, lang: langOf(req.query.lang) });
        const mine = await hidden.forPerson(req.person).catch(() => null);
        if (!mine || !mine.match.size) return res.json(view);
        const gone = await hidden.scenesOf(libraryScenes, req.params.id, mine.mode === 'hide' ? mine.hide : mine.veil).catch(() => new Map());
        if (!gone.size) return res.json(view);
        res.json(peopleStrip.hideScenes(view, mine, gone));
    } catch (e) { failed(res, e); }
});
// «Сделать главным кадром» (только владелец; людям PUT нет в списке путей — 403): { lang, f, k } — кадр её сцены; f: null — отмена
router.put('/:id/:pid/main', async (req, res) => {
    if (!(await known(req, res))) return;
    if (!PID.test(req.params.pid)) return res.status(400).json({ error: 'Некорректный человек' });
    const { f, k } = req.body || {};
    if (f !== null && (typeof f !== 'string' || !f || f.length > 600 || typeof k !== 'string' || !k || k.length > 800)) return res.status(400).json({ error: 'f и k — строки, f: null — отмена' });
    try { res.json(await people.setMain(req.params.id, langOf(req.body?.lang), req.params.pid, f === null ? null : { f, k })); } catch (e) { failed(res, e); }
});
router.get('/:id/estimate', async (req, res) => {
    if (!(await known(req, res))) return;
    try { res.json(await people.estimate(req.params.id, langOf(req.query.lang))); } catch (e) { failed(res, e); }
});
// «Перевести имена»: имена людей, которых не назвали ни игра, ни словарь, ни прежние ответы (только владелец; цену даёт /estimate)
router.post('/:id/names', async (req, res) => {
    if (!(await known(req, res))) return;
    try { res.json(await people.namesStart(req.params.id, langOf(req.body?.lang))); } catch (e) { failed(res, e); }
});
router.post('/:id', async (req, res) => {
    if (!(await known(req, res))) return;
    try { res.json(await people.start(req.params.id, langOf(req.body?.lang))); } catch (e) { failed(res, e); }
});
// Правка владельца: { lang, name?, role?, start?, full? } — текст; пусто — вернуть сделанное нейросетью; apart? — «это разные люди»; join? —
// «соединить с…»; gender? — пол
router.put('/:id/:pid', async (req, res) => {
    if (!(await known(req, res))) return;
    if (!/^(?:a\d{1,6}|s[0-9a-f]{10})$/.test(req.params.pid)) return res.status(400).json({ error: 'Некорректный человек' });
    const fields = {};
    for (const k of ['name', 'role', 'start', 'full']) {
        if (!(k in (req.body || {}))) continue;
        const v = req.body[k];
        if (v !== null && typeof v !== 'string') return res.status(400).json({ error: `${k} — текст` });
        fields[k] = v;
    }
    // «Это разные люди»: { ключ другого: true | false }
    if (req.body?.apart !== undefined) {
        const a = req.body.apart;
        if (!a || typeof a !== 'object' || Array.isArray(a) || Object.entries(a).some(([k, v]) => !/^(?:a\d{1,6}|s[0-9a-f]{10})$/.test(k) || typeof v !== 'boolean')) return res.status(400).json({ error: 'apart — { ключ: да/нет }' });
        fields.apart = a;
    }
    // «Соединить с…» (превращения): { ключ другого: true — влить в этого человека | false — отменить }
    if (req.body?.join !== undefined) {
        const a = req.body.join;
        if (!a || typeof a !== 'object' || Array.isArray(a) || Object.entries(a).some(([k, v]) => !/^(?:a\d{1,6}|s[0-9a-f]{10})$/.test(k) || k === req.params.pid || typeof v !== 'boolean')) return res.status(400).json({ error: 'join — { ключ: да/нет }' });
        fields.join = a;
    }
    // Пол от владельца: 'f' | 'm'; пусто или null — снять
    if ('gender' in (req.body || {})) {
        const v = req.body.gender;
        if (v !== null && !['f', 'm', ''].includes(v)) return res.status(400).json({ error: 'gender — f, m или пусто' });
        fields.gender = v;
    }
    try { res.json(await people.edit(req.params.id, langOf(req.body?.lang), req.params.pid, fields)); } catch (e) { failed(res, e); }
});

module.exports = router;
