const express = require('express');
const { secret, secretFromEnv, setSavedSecret, describeSecret, SECRETS, seal, myjdWithoutPassword } = require('../utils/secrets.js');
const { OPTIONS, checkOption, setOption, describeOptions } = require('../utils/options.js');
const { version } = require('../../package.json');
const sitePace = require('../utils/sitePace.js');
const { englishTag } = require('../utils/tags.js');
const { llmConfig } = require('../services/llm.js');
const modelCheck = require('../services/modelCheck.js');
const spend = require('../services/spend.js');
const turn = require('../services/turn.js');
const watchdog = require('../services/watchdog.js');
const bans = require('../utils/blockedTags.js');


// «Настройки»: то, что раньше задавалось только в .env на сервере, и сведения о программе.
// Сами ключи наружу не отдаём — только задан ли, откуда и последние четыре знака.
// checks — проверка на месте: принял ли Telegram токен, вошёл ли MyJDownloader. Ответ { ok: true },
// { ok: false } (не принял — не сохраняем) или null (сайт не ответил — сохраняем, проверим потом).
// onSaved(name) — после сохранения: Telegram начнёт работу
const RULES = {
    scraper: {
        clean: (v) => v,
        valid: (v) => /^[A-Za-z0-9]{16,64}$/.test(v),
        bad: 'Это не похоже на ключ ScraperAPI',
    },
    telegram: {
        clean: (v) => v,
        valid: (v) => /^\d{5,15}:[A-Za-z0-9_-]{30,60}$/.test(v),
        bad: 'Это не похоже на токен бота: он выглядит как 123456789:AAE…',
        refused: 'Telegram не принял токен — скопируйте его у @BotFather ещё раз',
    },
    backup: {
        clean: (v) => v,
        valid: (v) => v.length >= 8 && v.length <= 200,
        bad: 'Пароль копий — не короче 8 знаков',
    },
    deepl: {
        clean: (v) => v,
        valid: (v) => /^[0-9a-f-]{36}(:fx)?$/i.test(v),
        bad: 'Это не похоже на ключ DeepL: он выглядит как 1a2b3c4d-…:fx',
        refused: 'DeepL не принял ключ',
    },
    // Ключ и регион ресурса Azure через пробел: «ключ westeurope». Глобальному ресурсу регион не нужен
    microsoft: {
        clean: (v) => v.split(/[\s,|]+/).filter(Boolean).slice(0, 2).join('|'),
        valid: (v) => /^[A-Za-z0-9]{32,100}(\|[a-z0-9]{2,30})?$/.test(v),
        bad: 'Это не похоже на ключ Microsoft Translator: ключ и, через пробел, регион (например, westeurope)',
        refused: 'Microsoft не принял ключ или регион',
    },
    google: {
        clean: (v) => v,
        valid: (v) => /^AIza[0-9A-Za-z_-]{30,45}$/.test(v),
        bad: 'Это не похоже на ключ Google Cloud: он начинается с AIza',
        refused: 'Google не принял ключ',
    },
    // MyJDownloader: почта, пароль, имя устройства и папка «Входящие» на его сервере — одним JSON. Пароль дальше не идёт:
    // сразу превращается в две суммы, которых протоколу хватает для входа (utils/secrets.js, myjdWithoutPassword)
    myjd: {
        // Пусто — «Отключить»
        clean: (v) => {
            if (!v) return '';
            try {
                const o = JSON.parse(v);
                const password = String(o.password || '');
                const fields = { email: String(o.email || '').trim(), device: String(o.device || '').trim() || 'server', folder: String(o.folder || '').trim() };
                // Без пароля — поменять устройство или папку у сохранённого входа: суммы для входа — его, если почта та же
                if (!password) {
                    const prev = JSON.parse(secret('myjd') || 'null');
                    return prev?.loginSecret && String(prev.email || '').toLowerCase() === fields.email.toLowerCase()
                        ? JSON.stringify({ ...fields, loginSecret: prev.loginSecret, deviceSecret: prev.deviceSecret }) : '-';
                }
                if (password.length > 200) return '-';
                return myjdWithoutPassword(JSON.stringify({ ...fields, password }));
            } catch { return '-'; }
        },
        valid: (v) => {
            let o;
            try { o = JSON.parse(v); } catch { return false; }
            return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o.email) && /^[0-9a-f]{64}$/.test(o.loginSecret) && /^[0-9a-f]{64}$/.test(o.deviceSecret)
                && o.device.length <= 80 && o.folder.length <= 500;
        },
        bad: 'Нужны почта и пароль MyJDownloader',
        refused: 'MyJDownloader не пустил: неверные почта или пароль, или нет такого устройства',
    },
    // Свой список запретных тем (utils/blockedTags.js): по записи в строке, только добавляет к встроенному. Пусто — «Очистить»
    blocked: {
        clean: (v) => bans.ownerLines(v).join('\n'),
        valid: (v) => bans.ownerValid(v),
        bad: `Не больше ${bans.OWNER_MAX} записей, каждая до ${bans.OWNER_LEN} знаков и со словом хотя бы из двух букв или цифр`,
    },
    // Seedbox: адрес, порт, логин, пароль и папка — одним JSON. Сохраняется не он, а то, что вернула настройка
    // (services/seedbox.js): ключ вместо пароля
    seedbox: {
        clean: (v) => {
            if (!v) return '';
            try {
                const o = JSON.parse(v);
                const host = String(o.host || '').trim().replace(/^(sftp|ssh):\/\//i, '').replace(/\/.*$/, '');
                return JSON.stringify({ host, port: Number(o.port) || 22, user: String(o.user || '').trim(), password: String(o.password || ''), folder: String(o.folder || '').trim() });
            } catch { return '-'; }
        },
        valid: (v) => {
            let o;
            try { o = JSON.parse(v); } catch { return false; }
            return /^[A-Za-z0-9.-]{1,253}$/.test(o.host) && Number.isInteger(o.port) && o.port > 0 && o.port < 65536 && /^[A-Za-z0-9._-]{1,64}$/.test(o.user)
                && ((o.password || '').length > 0 || !!o.key) && (o.password || '').length <= 200 && String(o.folder || '').trim().length > 0 && String(o.folder).length <= 500;
        },
        bad: 'Нужны адрес сервера, логин, пароль и папка',
        refused: 'Сервер не пустил',
        // Сохраняется только то, что вернула проверка (ключ вместо пароля): без неё введённое с паролем не сохраняем
        mustCheck: true,
    },
    // Помощник обновлений (services/updates.js): адрес его /v1/update и ключ. Не проверяем запросом: у Watchtower это
    // и есть «обновить сейчас». Адрес — только http(s) без логина, ?параметров и #: ключ уходит заголовком, а не в адресе
    updater: {
        clean: (v) => {
            if (!v) return '';
            try {
                const o = JSON.parse(v);
                return JSON.stringify({ url: String(o.url || '').trim(), token: String(o.token || '').trim() });
            } catch { return '-'; }
        },
        valid: (v) => {
            let o;
            try { o = JSON.parse(v); } catch { return false; }
            return /^https?:\/\/[^\s/@?#]+(\/[^\s?#]*)?$/i.test(o.url) && o.url.length <= 500 && o.token.length <= 500 && !/\s/.test(o.token);
        },
        bad: 'Нужен адрес вида http://mimikin-update:8080/v1/update',
    },
    // Сервер-посредник «Играть вместе» (services/turn.js): свой coturn — адрес turn:/turns: (можно несколько через пробел) и общий
    // секрет; или Cloudflare Realtime TURN — ID ключа и API-токен. Cloudflare проверяем пробным входом (checks.turn), coturn
    // отвечает только по UDP/TCP — его проверит браузер. Пустой секрет (токен) при том же адресе (ID ключа) — прежний остаётся
    turn: {
        clean: (v) => {
            if (!v) return '';
            try {
                const o = JSON.parse(v);
                let prev = null;
                try { prev = JSON.parse(secret('turn') || 'null'); } catch { /* нет прежнего */ }
                if (o.kind === 'cloudflare') {
                    const keyId = String(o.keyId || '').trim();
                    let token = String(o.token || '').trim();
                    if (!token && prev?.kind === 'cloudflare' && prev.keyId === keyId) token = String(prev.token || '');
                    return JSON.stringify({ kind: 'cloudflare', keyId, token });
                }
                const url = String(o.url || '').trim().split(/[\s,]+/).filter(Boolean).join(' ');
                let key = String(o.secret || '').trim();
                if (!key && prev?.kind !== 'cloudflare') key = String(prev?.secret || '');
                return JSON.stringify({ kind: 'coturn', url, secret: key });
            } catch { return '-'; }
        },
        valid: (v) => {
            let o;
            try { o = JSON.parse(v); } catch { return false; }
            if (o.kind === 'cloudflare') return /^[0-9a-f]{32}$/i.test(o.keyId) && /^[A-Za-z0-9._-]{16,300}$/.test(o.token);
            const urls = o.url.split(' ');
            return urls.length >= 1 && urls.length <= 4 && urls.every((u) => /^turns?:[A-Za-z0-9.\-\[\]:]+(\?transport=(udp|tcp))?$/i.test(u) && u.length <= 300)
                && o.secret.length >= 8 && o.secret.length <= 300 && !/\s/.test(o.secret);
        },
        bad: 'Нужен адрес вида turn:example.org:3478 и секрет coturn (static-auth-secret), либо ID ключа Cloudflare и API-токен',
        refused: 'Cloudflare не принял ключ',
    },
    // Адрес отметки сторожа (services/watchdog.js): в нём ключ проверки, поэтому проверять его при сохранении не будем — это сама отметка
    watchdog: {
        clean: (v) => v.trim(),
        valid: (v) => /^https?:\/\/[^\s/@?#]+(\/\S*)?$/i.test(v) && v.length <= 500,
        bad: 'Нужен адрес отметки сторожа: https://hc-ping.com/… или адрес push из Uptime Kuma',
        refused: 'Сторож не ответил по этому адресу',
    },
    // Адрес своего LibreTranslate и, через пробел, его ключ, если задан
    libre: {
        clean: (v) => v.split(/\s+/).filter(Boolean).slice(0, 2).join('|'),
        valid: (v) => /^https?:\/\/[^\s|]+(\|\S+)?$/.test(v),
        bad: 'Нужен адрес LibreTranslate, например http://192.168.1.10:5000',
        refused: 'LibreTranslate не ответил по этому адресу',
    },
    // Нейросеть (services/llm.js): голый ключ DeepSeek или адрес, модель и ключ через пробел. Адрес — без логина и
    // ?параметров, как у помощника обновлений: ключ уходит заголовком
    llm: {
        clean: (v) => v.split(/\s+/).filter(Boolean).join('|'),
        valid: (v) => {
            const c = llmConfig(v);
            if (!c) return false;
            if (!v.includes('|')) return /^sk-[A-Za-z0-9_-]{16,200}$/.test(c.key);
            return /^https?:\/\/[^\s/@?#]+(\/[^\s?#]*)?$/i.test(c.base) && /^[\w.:/@+-]{1,200}$/.test(c.model) && c.key.length <= 500;
        },
        bad: 'Нужен ключ DeepSeek (sk-…) или адрес, модель и ключ через пробел',
        refused: 'Служба не приняла ключ',
    },
};

// services(fresh) — сводка по службам для вкладки «Службы» (services/quota.js)
// seedbox — забор архивов с seedbox (services/seedbox.js): что с ним сейчас и «проверить сейчас»
// updates — новая версия на GitHub и «Обновить» (services/updates.js)
// server() — что задаётся только на сервере (.env): для «О программе», без значений секретов
// problemReport(браузер) — журнал и отчёт о проблеме, уже очищенные (services/problemReport.js); journal({ level, q, tag, limit }) — строки для вкладки «Журнал»
// helpers — маршруты владельца для помощников разбора (routes/helper.js, createHelpersAdmin)
// together() — «Играть вместе»: открыт ли свой STUN (services/stun.js) и на каком порту
// turnIce() — вход посредника для «Проверить связь» в настройках: { turn, error } (services/turn.js)
function createSettingsRouter(dbService, { checks = {}, onSaved = () => {}, services = null, seedbox = null, relay = null, helpers = null, updates = null, server = null, problemReport = null, journal = null, together = null, turnIce = null, jobs = null } = {}) {
    const router = express.Router();
    checks = { turn: (v) => turn.check(v), ...checks };
    const describe = () => ({
        version,
        ...Object.fromEntries(Object.keys(SECRETS).map((name) => [name, describeSecret(name)])),
        // Какие свои запретные записи встроенная защита уже ловит: в «Настройках» у них отметка «уже всегда»
        blocked: { ...describeSecret('blocked'), also: bans.ownerLines(secret('blocked')).filter(bans.builtinCaught) },
        options: describeOptions(),
        ...(together ? { together: together() } : {}),
    });

    router.get('/', (req, res) => res.json(describe()));
    // Что запрещено всегда (встроенное, только чтение). Закрыто от людей общим замком utils/access.js: маршрута нет в его списке
    router.get('/blocked/builtin', (req, res) => {
        res.set('Cache-Control', 'no-store');
        res.json(bans.builtinList());
    });

    // Вход посредника для проверки связи браузером: временный, на 10 минут; один и тот же 5 минут (turn.checkIce)
    router.get('/together/ice', async (req, res) => {
        if (!turnIce) return res.status(404).json({ error: 'Нет' });
        res.set('Cache-Control', 'no-store').json(await turnIce());
    });

    router.get('/problem-report', async (req, res) => {
        if (!problemReport) return res.status(404).json({ error: 'Нет' });
        try {
            res.set('Cache-Control', 'no-store').json(await problemReport(req.get('user-agent') || ''));
        } catch (e) {
            console.error('[Настройки]', e.message);
            res.status(500).json({ error: 'Не удалось' });
        }
    });

    // Вкладка «Журнал»: строки сервера без секретов, но с названиями игр и путями (services/problemReport.js, journal; отчёт для GitHub чистится строже). Только владелец — как весь /api/settings
    router.get('/journal', async (req, res) => {
        if (!journal) return res.status(404).json({ error: 'Нет' });
        const level = ['error', 'warn', 'all'].includes(req.query.level) ? req.query.level : 'all';
        try {
            res.set('Cache-Control', 'no-store').json(await journal({ level, q: String(req.query.q || ''), tag: String(req.query.tag || ''), limit: Number(req.query.limit) || 300 }));
        } catch (e) {
            console.error('[Настройки]', e.message);
            res.status(500).json({ error: 'Не удалось' });
        }
    });

    // Расходы на нейросеть (services/spend.js): итоги и страница журнала, новые сверху. ?kind= — один вид, ?before= — id последней строки
    router.get('/llm/spend', async (req, res) => {
        try {
            const kind = spend.KINDS.includes(req.query.kind) ? req.query.kind : '';
            res.set('Cache-Control', 'no-store').json(await spend.report({ kind, before: Number(req.query.before) || 0, limit: Number(req.query.limit) || 30 }));
        } catch (e) {
            console.error('[Настройки]', e.message);
            res.status(500).json({ error: 'Не удалось' });
        }
    });

    // Вкладка «Задачи» (services/jobs.js): список фоновых задач с последним проходом и следующим сроком; история одной задачи;
    // «Запустить сейчас» (ответ сразу, ход видно по списку). Платное и долгое — только с confirmed: true после окна с ценой
    router.get('/jobs', async (req, res) => {
        if (!jobs) return res.status(404).json({ error: 'Нет' });
        try { res.set('Cache-Control', 'no-store').json(await jobs.report()); } catch (e) {
            console.error('[Настройки]', e.message);
            res.status(500).json({ error: 'Не удалось' });
        }
    });
    router.get('/jobs/:id/history', async (req, res) => {
        if (!jobs || !Object.hasOwn(jobs.CATALOG, req.params.id)) return res.status(404).json({ error: 'Такой задачи нет' });
        try { res.set('Cache-Control', 'no-store').json(await jobs.history(req.params.id, { before: Number(req.query.before) || 0, limit: Number(req.query.limit) || 30 })); } catch (e) {
            console.error('[Настройки]', e.message);
            res.status(500).json({ error: 'Не удалось' });
        }
    });
    // Цифры для окна подтверждения берёт сама служба: сколько игр и кредитов, сколько скачается
    router.get('/jobs/:id/info', async (req, res) => {
        if (!jobs || !Object.hasOwn(jobs.CATALOG, req.params.id)) return res.status(404).json({ error: 'Такой задачи нет' });
        res.set('Cache-Control', 'no-store').json({ info: await jobs.info(req.params.id) });
    });
    router.post('/jobs/:id/run', async (req, res) => {
        if (!jobs || !Object.hasOwn(jobs.CATALOG, req.params.id)) return res.status(404).json({ error: 'Такой задачи нет' });
        try {
            const { status, ...body } = await jobs.runNow(req.params.id, { confirmed: req.body?.confirmed === true });
            res.status(status).json(body);
        } catch (e) {
            console.error('[Настройки]', e.message);
            res.status(500).json({ error: 'Не удалось' });
        }
    });

    // Службы: есть ли ключ, отвечает ли, сколько осталось и когда обновится. ?fresh=1 — спросить заново
    router.get('/services', async (req, res) => {
        if (!services) return res.status(404).json({ error: 'Нет' });
        // sites — нагрузка на сайты (utils/sitePace.js): считается на лету, в сводку служб с кэшем не входит
        try { res.json({ ...await services(req.query.fresh === '1'), sites: await sitePace.status() }); } catch (e) { res.status(500).json({ error: 'Не удалось' }); }
    });

    // Любимые теги: названия маленькими буквами, до 20. По ним — отметка у игр в «Новинках» и в окне игры
    const readFavorites = async () => {
        const row = await dbService.get().get("SELECT value FROM settings WHERE key = 'favorite_tags'").catch(() => null);
        try { return JSON.parse(row?.value || '[]'); } catch (e) { return []; }
    };
    router.get('/favorite-tags', async (req, res) => res.json({ tags: await readFavorites() }));
    router.post('/favorite-tags', async (req, res) => {
        const raw = Array.isArray(req.body?.tags) ? req.body.tags : null;
        if (!raw) return res.status(400).json({ error: 'Нужен список тегов' });
        const tags = [...new Set(raw.map((x) => englishTag(String(x || '').trim().toLowerCase())).filter((x) => x && x.length <= 40))].slice(0, 20);
        try {
            await dbService.get().run("INSERT OR REPLACE INTO settings (key, value) VALUES ('favorite_tags', ?)", [JSON.stringify(tags)]);
            await Promise.resolve(onSaved('favorite_tags')).catch((e) => console.error('[Настройки]', e.message));
            res.json({ tags });
        } catch (e) {
            console.error('[Настройки]', e.message);
            // Нет ключа шифрования — так и сказать, что чинить, а не «не удалось»
            res.status(500).json({ error: e.seal ? e.message : 'Не удалось сохранить' });
        }
    });

    // Языки, которые человек знает: игры на них не предлагаем переводить (окно игры). Коды языков текста
    // игры (services/textLang), до 12
    const KNOWN_LANGS = ['en', 'ru', 'de', 'ja', 'zh', 'ko', 'es', 'fr', 'pt', 'it', 'pl', 'id'];
    const readKnownLangs = async () => {
        const row = await dbService.get().get("SELECT value FROM settings WHERE key = 'known_langs'").catch(() => null);
        try { return JSON.parse(row?.value || '[]'); } catch (e) { return []; }
    };
    router.get('/known-langs', async (req, res) => res.json({ langs: await readKnownLangs() }));
    router.post('/known-langs', async (req, res) => {
        const raw = Array.isArray(req.body?.langs) ? req.body.langs : null;
        if (!raw) return res.status(400).json({ error: 'Нужен список языков' });
        const langs = [...new Set(raw.map((x) => String(x || '').trim().toLowerCase()).filter((x) => KNOWN_LANGS.includes(x)))].slice(0, 12);
        try {
            await dbService.get().run("INSERT OR REPLACE INTO settings (key, value) VALUES ('known_langs', ?)", [JSON.stringify(langs)]);
            await Promise.resolve(onSaved('known_langs')).catch((e) => console.error('[Настройки]', e.message));
            res.json({ langs });
        } catch (e) {
            console.error('[Настройки]', e.message);
            res.status(500).json({ error: 'Не удалось сохранить' });
        }
    });

    router.get('/seedbox', (req, res) => (seedbox ? res.json(seedbox.status()) : res.status(404).json({ error: 'Нет' })));
    router.post('/seedbox/pull', async (req, res) => {
        if (!seedbox) return res.status(404).json({ error: 'Нет' });
        await seedbox.pull();
        res.json(seedbox.status());
    });

    // Две установки на одном JDownloader (services/relay.js): связь, просьбы связать, последний проход. Каждое действие
    // отвечает тем же, что GET: страница сразу видит, что стало
    const relayAct = (fn) => async (req, res) => {
        if (!relay) return res.status(404).json({ error: 'Нет' });
        try {
            await fn(req);
            res.json(await relay.status());
        } catch (e) {
            res.status(e.status || 500).json({ error: e.status ? e.message : 'Не вышло' });
            if (!e.status) console.error('[Две установки]', e.message);
        }
    };
    router.get('/relay', relayAct(() => {}));
    router.post('/relay/pull', relayAct(() => relay.tick()));
    router.post('/relay/pair', relayAct((req) => relay.pair(req.body?.url, req.body?.self)));
    router.post('/relay/cancel', relayAct(() => relay.cancel()));
    router.post('/relay/approve', relayAct((req) => relay.approve(String(req.body?.request || ''))));
    router.post('/relay/deny', relayAct((req) => relay.deny(String(req.body?.request || ''))));
    router.post('/relay/unlink', relayAct(() => relay.unlink()));

    // Помощники разбора картинок (routes/helper.js): список, создать, новая команда, пауза, отозвать. До «/:name» — иначе имя
    // «helpers» попало бы туда. Не владельца сюда не пускает utils/access.js
    if (helpers) router.use('/helpers', helpers);

    // Простые параметры (utils/options.js): { name, value }; value: null — вернуть как по умолчанию
    router.post('/options', async (req, res) => {
        const name = String(req.body?.name || '');
        // Только свои имена: «constructor» и «__proto__» есть у любого объекта
        const o = Object.hasOwn(OPTIONS, name) ? OPTIONS[name] : null;
        if (!o) return res.status(404).json({ error: 'Такой настройки нет' });
        if (describeOptions()[name].fromEnv) return res.status(409).json({ error: 'Задано в .env на сервере — менять нужно там', reason: 'from-env' });
        const raw = req.body?.value ?? null;
        const value = checkOption(name, raw);
        if (value === undefined) return res.status(400).json({ error: o.type === 'int' ? `Нужно целое число от ${o.min} до ${o.max}` : 'Непонятное значение', reason: 'bad' });
        try {
            if (value === null) await dbService.get().run('DELETE FROM settings WHERE key = ?', [name]);
            else await dbService.get().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [name, String(value)]);
            // В память — после базы: не записалось — действует прежнее, как и после перезапуска
            setOption(name, value);
            await Promise.resolve(onSaved(name)).catch((e) => console.error('[Настройки]', e.message));
            res.json(describe());
        } catch (e) {
            console.error('[Настройки]', e.message);
            res.status(500).json({ error: 'Не удалось сохранить' });
        }
    });

    // «Проверить модель» нейросети (services/modelCheck.js): десяток маленьких задач теми же путями, что и в деле, — фоном, до трёх
    // минут. GET — ход и последний итог; ?model= — итог другой модели той же службы. POST { model?, lang? } — начать; model — попробовать
    // другую модель, не меняя сохранённую, lang — язык человека (на нём задачи с ответом словами)
    router.get('/llm/test', async (req, res) => {
        try { res.set('Cache-Control', 'no-store').json(await modelCheck.status(String(req.query.model || ''))); } catch (e) { res.status(500).json({ error: 'Не удалось' }); }
    });
    router.post('/llm/test', async (req, res) => {
        try {
            res.status(202).json(await modelCheck.start({ model: String(req.body?.model || ''), lang: String(req.body?.lang || '') }));
        } catch (e) {
            if (!e.status) console.error('[Проверка модели]', e.message);
            res.status(e.status || 500).json({ error: e.status ? e.message : 'Не удалось', reason: e.reason });
        }
    });

    router.get('/server', (req, res) => (server ? res.json(server()) : res.status(404).json({ error: 'Нет' })));

    router.get('/update', async (req, res) => (updates ? res.json(await updates.status(req.query.fresh === '1')) : res.status(404).json({ error: 'Нет' })));
    router.post('/update', async (req, res) => {
        if (!updates) return res.status(404).json({ error: 'Нет' });
        try {
            // Перед обновлением — обычная копия: новая версия может испортить базу, а откат выкладки (deploy/) есть не у всех.
            // Не вышла (занято, нет места) — обновление идёт всё равно, а в ответе предупреждение
            let copy = null;
            let warning = '';
            if (updates.helper?.()) {
                try { copy = (await require('../services/backups.js').makeCopy({ by: 'update' })).name; } catch (e) { warning = e.reason || e.message; }
            }
            res.json({ ...(await updates.update()), copy, ...(warning ? { copyWarning: warning } : {}) });
        } catch (e) {
            res.status(e.status || 500).json({ error: e.message, reason: e.reason, params: e.params });
        }
    });

    // Сторож: отметиться сейчас и показать, чем кончилось (кнопка «Проверить»); status — последняя отметка по расписанию
    router.get('/watchdog', (req, res) => res.json(watchdog.status()));
    router.post('/watchdog/check', async (req, res) => {
        try { res.json(await watchdog.ping()); } catch { res.status(500).json({ error: 'Не удалось' }); }
    });

    // Ключ или пароль. Пустой — убрать. Задан в .env — он главный, из «Настроек» его не поменять
    router.post('/:name', async (req, res) => {
        const name = req.params.name;
        // Имя — из адреса: «constructor» или «toString» нашлись бы в прототипе объекта и упали на rule.clean
        const rule = Object.hasOwn(RULES, name) ? RULES[name] : null;
        if (!rule) return res.status(404).json({ error: 'Такой настройки нет' });
        if (secretFromEnv(name)) return res.status(409).json({ error: 'Задано в .env на сервере — менять нужно там', reason: 'from-env' });
        let value = rule.clean(String(req.body?.key || '').trim());
        if (value && !rule.valid(value)) return res.status(400).json({ error: rule.bad, reason: 'bad' });
        let checked = null;
        if (value && checks[name]) {
            checked = await checks[name](value).catch(() => null);
            // Проверка знает причину точнее (неверная почта, нет устройства) — её и показываем
            if (checked && checked.ok === false) return res.status(400).json({ error: checked.message || rule.refused, reason: 'refused', ...(checked.why ? { why: checked.why } : {}) });
            // Проверка дополнила значение (например, пароль, достроенный по двум другим полям) — сохраняем полное
            if (checked?.value && rule.valid(checked.value)) value = checked.value;
            else if (rule.mustCheck) return res.status(502).json({ error: checked?.message || rule.refused, reason: 'refused' });
        }
        try {
            const key = SECRETS[name].setting;
            // В базу — зашифрованным (utils/secrets.js), в память — как есть
            if (value) await dbService.get().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, seal(value, key)]);
            else await dbService.get().run('DELETE FROM settings WHERE key = ?', [key]);
            setSavedSecret(name, value);
            // Свой список запретов начинает действовать сразу: сверка с новой строкой и сброс кешей, считанных по прежнему
            if (name === 'blocked') bans.ownerRefresh();
            await Promise.resolve(onSaved(name)).catch((e) => console.error('[Настройки]', e.message));
            // checked: true — сайт подтвердил, false — проверить не вышло (сайт не ответил)
            res.json({ ...describe(), checked: value && checks[name] ? !!checked?.ok : undefined });
        } catch (e) {
            console.error('[Настройки]', e.message);
            res.status(500).json({ error: 'Не удалось сохранить' });
        }
    });

    return router;
}

module.exports = createSettingsRouter;
