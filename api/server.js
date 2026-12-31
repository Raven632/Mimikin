// ============================================================================
// [1] ИМПОРТЫ И КОНФИГУРАЦИЯ
// ============================================================================
require('dotenv').config({ quiet: true });   // без рекламных подсказок dotenv в журнале при каждом старте
// Журнал для «О программе» — раньше всех: и то, что случилось при загрузке модулей, туда попадёт
const serverLog = require('./src/utils/serverLog.js');
serverLog.capture();

// Встроенные модули Node.js
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const http = require('http');

// Сторонние библиотеки (NPM)
const express = require('express');
// До маршрутов: отказ async-обработчика уходит в next(err), а не роняет процесс
const { errorTail, keepAlive } = require('./src/utils/asyncRoutes.js');
const compression = require('compression');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cookieParser = require('cookie-parser');
const { Server } = require('socket.io');
const { setIo, ownerOnly, redisClient, invalidateGamesList } = require('./src/utils/cache.js');
const personal = require('./src/services/personal.js');

// Локальные сервисы и утилиты
const dbService = require('./src/db/database.js');
const scraperService = require('./src/services/scraper.js');
const { startNearby } = require('./src/utils/nearby.js');
const itchService = require('./src/services/itch.js');
const wishlistService = require('./src/services/wishlist.js');
const { watchStalls } = require('./src/utils/stallLog.js');
const { isPoll } = require('./src/utils/humanAsk.js');
const inboxService = require('./src/services/inbox.js');
const myjdService = require('./src/services/myjd.js');
const downloadsService = require('./src/services/downloads.js');
const seedboxService = require('./src/services/seedbox.js');
const relayService = require('./src/services/relay.js');
const createRelayRouter = require('./src/routes/relay.js');
const createHelperRouter = require('./src/routes/helper.js');
const { createHelpersAdmin } = createHelperRouter;
const helpersService = require('./src/services/helpers.js');
const updateService = require('./src/services/updates.js');
const { sendErrorPage } = require('./src/utils/errorPage.js');
const { serveDbDown } = require('./src/utils/dbDown.js');
const problemReport = require('./src/services/problemReport.js');
const uploadService = require('./src/services/uploads.js');
const telegramService = require('./src/services/telegram.js');
const gameErrors = require('./src/services/gameErrors.js');
const gameTrouble = require('./src/services/gameTrouble.js');
const { shownTitle } = require('./src/utils/title.js');
const galleryService = require('./src/services/gallery.js');
const galleryText = require('./src/services/galleryText.js');
const { analysisOn } = require('./src/services/galleryModels.js');
const sceneLangs = require('./src/services/sceneLangs.js');
const fullCheck = require('./src/services/fullcheck.js');
const jobs = require('./src/services/jobs.js');
const { readyThumbnail } = require('./src/utils/thumbs.js');
const { siteFiles } = require('./src/utils/siteFiles.js');
const animTiming = require('./src/utils/animTiming.js');
const { authRouter, requireAuth, loadPerson, socketPerson, forgetLoginAttempts } = require('./src/routes/auth.js');
const sessions = require('./src/utils/sessions.js');
const access = require('./src/utils/access.js');
const tagCats = require('./src/utils/tagCats.js');
const usersRouter = require('./src/routes/users.js');
const accountRouter = require('./src/routes/account.js');
const gamesRouter = require('./src/routes/games.js');
const createUploadsRouter = require('./src/routes/uploads.js');
const backupRouter = require('./src/routes/backup.js');
const backupsService = require('./src/services/backups.js');
const createSavesRouter = require('./src/routes/saves.js');
const marksRouter = require('./src/routes/marks.js');
const { createFriendMailRouter } = require('./src/routes/friendMail.js');
const friendMail = require('./src/services/friendMail.js');
const mapNotes = require('./src/services/mapNotes.js');
const journalRouter = require('./src/routes/journal.js');
const recapRouter = require('./src/routes/recap.js');
const { createGameFilesRouter } = require('./src/routes/gameFiles.js');
const { createGalleryFilesRouter } = require('./src/routes/galleryFiles.js');
const gameCg = require('./src/services/gameCg.js');
const peopleRouter = require('./src/routes/people.js');
const askRouter = require('./src/routes/ask.js');
const librarySearchRouter = require('./src/routes/librarySearch.js');
const handoffRouter = require('./src/routes/handoff.js');
const gameTroubleRouter = require('./src/routes/gameTrouble.js');
const deployRoutes = require('./src/routes/deploy.js');
const deployWait = require('./src/services/deployWait.js');
const sceneTitles = require('./src/services/sceneTitles.js');
const sceneUnlock = require('./src/services/sceneUnlock.js');
const itchRouter = require('./src/routes/itch.js');
const downloadsRouter = require('./src/routes/downloads.js');
const translateService = require('./src/services/translate.js');
const pictureService = require('./src/services/pictures.js');
const sceneLines = require('./src/services/sceneLines.js');
const askIndex = require('./src/services/askIndex.js');
const peopleService = require('./src/services/people.js');
const libraryScenes = require('./src/services/libraryScenes.js');
const lookPick = require('./src/services/lookPick.js');
const strictFrames = require('./src/services/strictFrames.js');
const wishlistRouter = require('./src/routes/wishlist.js');
const createTelegramRouter = require('./src/routes/telegram.js');
const createCheckRouter = require('./src/routes/check.js');
const createRecommendRouter = require('./src/routes/recommend.js');
const { createRecommend } = require('./src/services/recommend.js');
const hidden = require('./src/services/hidden.js');
const brokenFrames = require('./src/services/brokenFrames.js');
const createHideTagsRouter = require('./src/routes/hideTags.js');
const { createTaste } = require('./src/services/taste.js');
const createSettingsRouter = require('./src/routes/settings.js');
const quotaService = require('./src/services/quota.js');
const { loadSecrets } = require('./src/utils/secrets.js');
const { loadOptions } = require('./src/utils/options.js');
const { createGameApp, serveGameFile, gameKey, personKey, sessionKey, revOf, relFrom, isGameId, fixBarePercent, setTranslation } = require('./src/routes/play.js');
// Игры на RPG Maker XP / VX / VX Ace: страница плеера и пакет на сервере игр, проверка перед запуском; ядро — закреплённая сборка
const rgssPlay = require('./src/routes/rgssPlay.js');
const spineRuntime = require('./src/services/spineRuntime.js');
const live2dRuntime = require('./src/services/live2dRuntime.js');
const rigLibs = require('./src/services/rigLibs.js');
const { rigVersion } = require('./src/routes/rigFrame.js');
const rgssCore = require('./src/rgss/core.js');
const { findGameFolder, getFolderSize } = require('./src/utils/archive.js');
const sameGame = require('./src/utils/sameGame.js');
const { GAMES_DIR, EXTRACT_TMP, SAVES_DIR, AUDIOCACHE, OLD_DIR, INBOX_DIR, TRASH_DIR, BACKUPS_DIR, OFFLINE, SITE_CHECKS } = require('./src/config/index.js');
const { shouldSync } = require('./src/utils/watchFilter.js');
const { offlineSites } = require('./src/utils/offline.js');
const { applyTrustProxy, parseGameOrigin, isGameOrigin } = require('./src/utils/proxy.js');
const { backfillProgress, gameHooks } = require('./src/utils/saveprogress.js');
const personStores = require('./src/utils/personStores.js');
const gameAccess = require('./src/services/gameAccess.js');
// «Играть вместе»: комнаты и знакомство WebRTC (сокет), свой STUN по UDP
const together = require('./src/routes/together.js');
const turn = require('./src/services/turn.js');
const ghosts = require('./src/routes/ghosts.js');
// «Сейчас здесь» и приглашения играть (сокет, только память)
const presence = require('./src/routes/presence.js');
const invites = require('./src/routes/invites.js');
const others = require('./src/services/others.js');
const stunService = require('./src/services/stun.js');
const { option } = require('./src/utils/options.js');

// ============================================================================
// [2] ИНИЦИАЛИЗАЦИЯ ПРИЛОЖЕНИЯ И ЗАВИСИМОСТЕЙ
// ============================================================================
const app = express();
const server = http.createServer(app);
// За обратным прокси: req.ip — адрес посетителя (лимиты входа и API у каждого свои), req.secure — HTTPS (кука входа)
const TRUST_PROXY = applyTrustProxy(app, process.env.TRUST_PROXY);
// CORS к веб-сокетам браузером не применяется, поэтому пускаем по той же куке,
// что и обычные запросы: чужая страница и сторонний скрипт получат 403.
const io = new Server(server, {
    // Кто подключается — определяется один раз здесь; io.on('connection') ниже кладёт сокет в комнаты его входа
    allowRequest: (req, done) => {
        if (!fromLibraryOnly(req.headers)) return done(null, false);
        socketPerson(req).then((person) => { req.person = person; done(null, !!person); }, () => done(null, false));
    },
});
// Комната на вход (выход закрывает только это устройство), на человека и «owner». У старой куки в окне входа ещё нет:
// её обменяет первый же запрос страницы, а закрытие окна отключает такие сокеты (database.js, dropDeadSockets)
io.on('connection', (socket) => {
    const person = socket.request.person;
    socket.data = { sid: person.sid || null, legacy: !!person.legacy };
    if (person.sid) socket.join(`session:${person.sid}`);
    socket.join(`user:${person.userId}`);
    if (person.userId === sessions.OWNER) socket.join('owner');
    together.attach(io, socket, person);
    ghosts.attach(io, socket, person);
    presence.attach(io, socket, person);
    invites.attach(io, socket, person);
});
// Свой STUN: в комнаты «Играть вместе» уходит порт, только когда он и правда открыт. STUN_LISTEN_PORT — порт внутри
// контейнера (docker-compose.yml публикует STUN_PORT снаружи на 3478 внутри), без Docker — тот же, что снаружи
together.deps.stunPort = () => stunService.port();
// «Сейчас здесь»: любое изменение у играющих (ghosts.present) пересчитывает список; «в сети» у строки «Позвать» — оттуда же
ghosts.deps.onPresent = () => presence.wantPush();
together.deps.online = (viewer, person) => presence.isHere(viewer, person);
// Приглашения: кто может быть позван и название — те же, что у «Играть вместе»; в Telegram уходит имя без названия игры. Страница, которая
// успеет ответить «показано», — «здесь» по presence или любое открытое устройство человека (скрытый «здесь» не значится, но страница открыта)
Object.assign(invites.deps, {
    people: (game, from) => together.deps.people(game, from),
    titleOf: (game) => together.deps.titleOf(game),
    roomInvite: together.inviteInto,
    roomUninvite: together.uninvite,
    roomAlive: (id) => together.rooms.has(id),
    online: (id) => presence.online(id) || !!io.sockets.adapter.rooms.get(`user:${id}`)?.size,
    isHere: presence.isHere,
});
// Имя, «Меня видно», скрытая игра, блокировка, «Показывать, во что играю» — список «здесь» пересчитывается, а приглашения, у которых
// пропал доступ или появилась блокировка, гаснут (e.person нет только у 'all' — после восстановления копии проверяются все)
others.events.on('changed', (e) => {
    presence.wantPush();
    if (e.kind === 'name' || e.kind === 'share') return;
    invites.recheck(e.person).catch((err) => console.error('[Приглашения]', err.message));
});
const startStun = () => stunService.start(option('together_stun_port'), Number(process.env.STUN_LISTEN_PORT) || option('together_stun_port'));
// События служб (проверка, поиск данных, новости списка) слышит только владелец; «список игр изменился» уходит всем
// (utils/cache.js, invalidateGamesList), а чужие записи людей — только их устройствам
const ownerIo = ownerOnly(io);

// Запросы к API и сокету — только со страниц самой библиотеки. Браузер помечает, откуда запрос
// (Sec-Fetch-Site): с сервера игр (тот же хост, другой порт, или соседнее имя за прокси) — same-site, с чужого
// сайта — cross-site. Пометку скрипт подделать не может, и её хватает: номер порта у страницы за прокси может совпасть
// с GAME_PORT. Старый браузер без пометки: смотрим Origin — с адреса игр не пускаем. Без обоих заголовков — не
// браузер (проверка совместимости, curl): у него есть вход, но нет чужого кода
function fromLibraryOnly(headers) {
    const site = headers['sec-fetch-site'];
    if (site) return site === 'same-origin' || site === 'none';
    const origin = headers.origin;
    return !origin || !ISOLATED || !isGameOrigin(origin, { gameOrigin: GAME_ORIGIN, gamePort: GAME_PORT });
}

// Внедрение зависимостей в сервисы
scraperService.setDependencies(ownerIo, GAMES_DIR, dbService);
dbService.setDependencies(ownerIo, scraperService, GAMES_DIR, gamesRouter.trash);
itchService.setDependencies(dbService);
wishlistService.setDependencies(dbService, { itch: itchService });
uploadService.setDependencies({
    dir: EXTRACT_TMP,
    gamesDir: GAMES_DIR,
    oldDir: OLD_DIR,
    inboxDir: INBOX_DIR,
    addGameToDB: dbService.addGameToDB.bind(dbService),
    refreshGame: dbService.refreshGame.bind(dbService),
    findGameFolder,
    grant: (userId, id) => gameAccess.grant(userId, id),
    // Размер новой игры — в фоне: у большой du считает минуту
    afterAdd: (folder, dest) => getFolderSize(dest)
        .then((size) => size && dbService.get().run('UPDATE games SET size = ? WHERE id = ?', [size, folder]))
        .then(() => invalidateGamesList())
        .catch((e) => console.error('[Upload] Размер игры:', e.message)),
    // «Скачать снова» у игры с полки: новая версия встаёт на её место (services/trash.js)
    isShelved: async (id) => (await dbService.get().get('SELECT shelved_at FROM games WHERE id = ?', [id]))?.shelved_at > 0,
    oldFromShelf: (id, to) => gamesRouter.trash.shelfToOld(id, to),
    // Такая игра уже в библиотеке — по списку файлов архива (utils/sameGame.js). size 0 — размер новой игры ещё считается в фоне:
    // такие тоже в кандидатах. Дубликат из «Входящих» — в корзину на 30 дней
    findSame: async (entries) => sameGame.findSame(entries, await dbService.get().all('SELECT id, size FROM games WHERE ready = 1 AND shelved_at = 0'), GAMES_DIR),
    keepSame: (file, label) => gamesRouter.trash.keepFile(file, label).then(() => true),
    // Для вопроса «похоже на новую версию» у архива, скачанного по ссылке без игры
    libraryRows: () => dbService.get().all('SELECT * FROM games WHERE ready = 1'),
    // Бронь места: что ещё ляжет на этот диск помимо загрузок — JDownloader и архив, который забирают с seedbox или
    // у второй установки (он же обычно и есть загрузка JDownloader — не считаем дважды)
    inFlight: async () => {
        const out = await myjdService.inFlight();
        const names = new Set(out.flatMap((x) => x.names));
        for (const c of [seedboxService.state.current, relayService.state.current]) {
            if (c && !names.has(c.name)) out.push({ names: [c.name], size: c.total, have: c.got });
        }
        return out;
    },
});
myjdService.setDependencies({ file: path.join(GAMES_DIR, '_media', 'jd-downloads.json'), uploads: uploadService, inbox: inboxService, seedbox: seedboxService, relay: relayService });
// Сообщения в Telegram: загрузки без присмотра, копия базы и сейвов, проблемы. И пульт: ссылка на файл —
// «Загрузить» через MyJDownloader; встало на сборе ссылок — бот так и скажет
telegramService.setDependencies({
    db: dbService, buildBackup: backupRouter.buildBackup, forTelegram: backupsService.forTelegram, tmpDir: EXTRACT_TMP, gamesDir: GAMES_DIR, savesDir: SAVES_DIR,
    download: (what) => downloadsService.startFrom(what, 'tg'),
});
myjdService.onStage = (job) => telegramService.downloadStage(job);
uploadService.onFinished = (info) => telegramService.uploadFinished(info);
gameErrors.setDependencies(dbService);
gameTrouble.setDependencies({ toOwner: (event, data) => ownerIo.emit(event, data), telegram: telegramService });
deployWait.deps.emit = (event, data) => ownerIo.emit(event, data);
// Копии (services/backups.js): этапы восстановления — на экран владельца, сбой проверки или второго места — в Telegram
backupsService.deps.emit = (event, data) => ownerIo.emit(event, data);
backupsService.deps.notify = (kind, info) => telegramService.backupProblem(kind, info);
// Отпечаток изменений библиотеки: копия запоминает его при сборке, и Telegram берёт готовый файл, только если он не изменился
backupsService.deps.mark = () => telegramService.changeMark();
deployWait.deps.notify = (st) => telegramService.deployWaiting(st);
galleryService.setDependencies({ gamesDir: GAMES_DIR });
// Свои проигрыватели владельца (Spine, Live2D) — в _media, рядом с остальными данными библиотеки, не в папках игр
rigLibs.setDependencies({ mediaDir: path.join(GAMES_DIR, '_media') });
galleryText.setDependencies({ mediaDir: galleryService.mediaDir });
// Поиск по репликам сцен (services/sceneLines.js): свой файл-кэш в _media; новая сборка галереи — заново, сброс — вон
sceneLines.setDependencies({ gallery: galleryService, translate: translateService });
libraryScenes.setDependencies({ gallery: galleryService });
// Строгое правило для новых мест (strictFrames.js). Правила по персонажам всей игры (deps.heroines) нет —
// годных кадров нет ни у одной игры — «Дальше похожие», «Как кино» и «По вкусу» пусты, а не показывают непроверенное. Входов в них
// интерфейс не показывает (frontend/src/framePicks.js), журнал вкуса не пишется (noteTaste)
strictFrames.setDependencies({ gallery: galleryService });
// «Дальше похожие»: следующий кадр цепочки, только из годных кадров strictFrames (services/drift.js)
const drift = require('./src/services/drift.js');
drift.setDependencies({ gallery: galleryService, strict: strictFrames });
// Новая сборка галереи — и разбор её кадров для поиска по картинкам: эту игру очередь берёт следующей
galleryService.onBuilt = (id) => {
    sceneLines.indexGame(id).catch((e) => console.warn(`[Реплики] ${id}: ${e.message}`));
    galleryService.queuePictures([id], { first: true });
    // Стопки похожих плиток: сборка новая — пересчитать то, что в ней сменилось
    galleryService.nearSoon(id, { first: true });
};
// Игру обновили, поставили патч, вернули прежнюю версию или убрали — её куски для «Спросить игру» и проход «Кто есть кто» тоже
galleryService.onForget = (id) => {
    sceneLines.dropGame(id).catch((e) => console.warn(`[Реплики] ${id}: ${e.message}`));
    askIndex.dropGame(id).catch((e) => console.warn(`[Спросить игру] ${id}: ${e.message}`));
    peopleService.dropGame(id).catch((e) => console.warn(`[Кто есть кто] ${id}: ${e.message}`));
    // Места концовок для «Подсказок» держатся в памяти на отметку System.json: патч одних карт её не меняет
    // Разбор «Как открыть» держит пути, карты сцен и комнаты по оглавлению галереи — новая сборка галереи их меняет
    sceneUnlock.forget(id);
};
// Полная проверка библиотеки — кнопкой из ревизии: ход по сокету всем открытым страницам
fullCheck.setDependencies({
    db: dbService, scraper: scraperService,
    emit: (state) => ownerIo.emit('fullcheck', state),
});
// Перевод игр: словарь и очередь (services/translate.js); сервер игр подставляет перевод в data/*.json
// Перевод игры поменялся — и реплики в поиске по репликам (sceneLines.js), через минуту
// Разбор игры для перевода — и на диске (utils/parseCache.js): после перезапуска большая игра открывается без нового разбора
translateService.setDependencies({ dbService, gamesDir: GAMES_DIR, parseDir: path.join(GAMES_DIR, '_media', '.tl-parse'), onChange: (id) => { invalidateGamesList(); if (id) sceneLines.touch(id); } });
// Остатки служб для «Настроек → Службы» и для вопроса «перевести?»
quotaService.setDependencies({ translate: translateService, scraper: scraperService, telegram: telegramService });
translateService.quota = quotaService;
// Текст на картинках игр (services/pictures.js): служба распознавания — свой контейнер (ocr/, адрес OCR_URL)
pictureService.setDependencies({ dbService, translate: translateService });
translateService.pictures = pictureService;
setTranslation({ langOf: (id) => translateService.langOf(id), overlay: (id, name, raw) => translateService.overlay(id, name, raw), overlayPlugins: (id, raw) => translateService.overlayPlugins(id, raw), overlayTable: (id, file) => translateService.overlayTable(id, file), externFile: (id, file, opts) => translateService.externFile(id, file, opts), displayDict: (id) => translateService.displayDict(id), widestOf: (id) => translateService.widestOf(id), originalFile: (id, rel) => translateService.originalFile(id, rel), want: (id, name) => translateService.want(id, name), enter: (id, name) => translateService.enter(id, name), part: (id, name, now, how) => translateService.part(id, name, now, how), playOf: (id) => translateService.playOf(id), playParts: (id, lang) => translateService.playParts(id, lang), screen: (id, lines) => translateService.screenAdd(id, lines), patch: (hash) => pictureService.patch(hash), langs: translateService.LANGS });
// «Место»: что сколько занимает на диске (окно «Статистика и ревизия»)
require('./src/services/space.js').setDependencies({
    db: dbService, trash: gamesRouter.trash, uploads: uploadService, backups: require('./src/services/backups.js'), gamesDir: GAMES_DIR, oldDir: OLD_DIR, savesDir: SAVES_DIR,
});
setIo(ownerIo);

// ============================================================================
// [3] ГЛОБАЛЬНЫЕ MIDDLEWARE И НАСТРОЙКА ПАПОК
// ============================================================================
// Голый «%» в адресе (картинка «$Hero%(8).png» у MV 1.6) — знак процента, а не ошибка: так игры
// работают и без отдельного сервера игр (GAME_ISOLATION=off)
app.use(fixBarePercent);
app.use(compression());
// Тело JSON у нас обычно в несколько килобайт (метаданные, форма входа), и 1 МБ
// хватает с запасом: 50 МБ позволяли любому неавторизованному клиенту занимать
// память сервера. Исключение — сейвы: у больших игр один слот весит больше мегабайта
// (Ironhold Keep — 1,1 МБ), и с общим лимитом сервер отвечал 413 — сохранение
// оставалось только в браузере. Их разбирает сам роут сохранений с лимитом побольше
// и уже после проверки входа (routes/saves.js)
const smallJson = express.json({ limit: '1mb' });
// Так же — файл готового перевода игры (MTool и другие): у большой игры это мегабайты; его маршрут
// (routes/games.js, /translation/import) разбирает тело сам, после проверки входа
app.use((req, res, next) => (
    // Помощник разбора (routes/helper.js) разбирает тело сам: подпись считается по сырым байтам
    req.path.startsWith('/api/helper/') || (req.method === 'POST' && (req.path.startsWith('/api/saves/') || /^\/api\/games\/[^/]+\/translation\/import$/.test(req.path))) ? next() : smallJson(req, res, next)
));
app.use(cookieParser());
// Отключаем строгие политики Helmet, чтобы игры в iframe (Cross-Origin) работали корректно
app.use(helmet({ 
    contentSecurityPolicy: false, 
    crossOriginEmbedderPolicy: false, 
    crossOriginOpenerPolicy: false, 
    originAgentCluster: false 
}));

// Лимитер запросов для API
// Куски загрузки игры сюда не входят: по 20 МБ в быстрой сети их за минуту больше двухсот,
// и загрузка упиралась бы в 429. У них свой лимит (routes/uploads.js), после проверки входа
// API_RATE_LIMIT — сколько запросов в минуту с одного адреса (по умолчанию 600). Автотесты интерфейса
// (tests/e2e) ходят быстрее человека и поднимают его. 200 было мало: карточка игры — около 20 запросов, главная — около 30,
// и человек, что листает карточки, упирался в 429 за полминуты
// Вошедшего считаем по нему самому, а не по адресу: дома все ходят с одного адреса, и один человек с десятком вкладок не
// должен занимать лимит остальных. Без входа — по адресу (для IPv6 берётся его сеть, ipKeyGenerator)
const apiLimiter = rateLimit({ 
    windowMs: 60 * 1000, 
    max: Number(process.env.API_RATE_LIMIT) || 600, 
    message: { error: 'Слишком много запросов' },
    keyGenerator: (req) => (req.person ? `p:${req.person.id}` : `ip:${rateLimit.ipKeyGenerator(req.ip)}`),
    // Картинки галереи (services/gallery.js) — десятки на экран сразу: лимит они выбрали бы за минуту
    // Снимки закладок сцен — так же
    // И лица и картинки людей «Кто есть кто» (routes/people.js): у каждого без листа лиц — своя, до сорока на список
    // И помощник разбора (/api/helper): у его маршрутов свой предел, после проверки подписи
    // И файлы галереи как на диске (/raw): в режиме «на устройстве» браузер берёт их вместо картинок
    skip: (req) => req.path.startsWith('/games/upload/') || req.path.startsWith('/helper/') || /^\/gallery\/[^/]+\/(thumb|image|video|spine|audio|sounds|rig-cover|raw)$/.test(req.path)
        || /^\/marks\/[^/]+\/[^/]+\/thumb$/.test(req.path) || /^\/saves\/shot\/[^/]+$/.test(req.path)
        || /^\/people\/[^/]+\/(?:face|pic\/[0-9a-f]+)$/.test(req.path),
});
app.use('/api/', loadPerson);
// Человек спрашивает сервер — фоновые сборки галерей подождут (gallery.js, noteHuman). Считаем только вошедших: сканер, проверка
// живости и запросы без сессии не должны держать фон. Опросы, которые окна шлют сами по таймеру, не в счёт (utils/humanAsk.js)
app.use('/api/', (req, res, next) => {
    if (req.person && !isPoll(req.method, req.originalUrl)) galleryService.noteHuman();
    next();
});
app.use('/api/', apiLimiter);
app.use('/api/', (req, res, next) => (fromLibraryOnly(req.headers) ? next() : res.status(403).json({ error: 'Запрос не со страницы библиотеки', reason: 'foreign-origin' })));

// Создание системных директорий при старте
Promise.all([
    fsp.mkdir(EXTRACT_TMP, { recursive: true }),
    fsp.mkdir(SAVES_DIR, { recursive: true }),
    fsp.mkdir(AUDIOCACHE, { recursive: true })
]).catch(err => console.error('[Init] Ошибка создания системных папок:', err));


// ============================================================================
// [4] ФОНОВЫЕ ЗАДАЧИ (КРОН)
// ============================================================================

// Только когда база открылась: без неё они не нужны, а страница об ошибке (utils/dbDown.js) не должна ничего запускать
function startCleanups() {
    // Авто-очистка временной папки загрузок (каждый час): старше суток — долой, загрузки — через uploads.forget
    // (services/uploads.js, cleanup): архив из «Входящих» уходит в _inbox/_failed, а не стирается
    // Три уборки ниже — строки «Служебные» в «Настройки → Задачи»: пустые проходы не пишутся (quiet), числа — убранное
    const HOUR = 60 * 60 * 1000;
    const cleanTmp = jobs.wrap('tmp', () => uploadService.cleanup(86400000), { every: HOUR, first: HOUR, quiet: true, sum: (n) => (n ? { removed: n } : null) });
    setInterval(() => {
        cleanTmp().catch((e) => console.error('[Cleanup] Ошибка очистки:', e.message));
    }, HOUR);

    // Корзина: что лежит дольше 30 дней — стираем (services/trash.js). Раз в шесть часов и при старте
    const SIX_HOURS = 6 * 60 * 60 * 1000;
    const trashTick = jobs.wrap('trash', () => gamesRouter.trash.purge(), { every: SIX_HOURS, first: 60 * 1000, quiet: true, sum: (n) => (n ? { removed: n } : null) });
    const purgeTrash = () => trashTick().catch((e) => console.error('[Корзина]', e.message));
    setInterval(purgeTrash, SIX_HOURS);
    setTimeout(purgeTrash, 60 * 1000);
    // Разборы игр для перевода на диске (_media/.tl-parse): игр из корзины и с полки — долой, сверх предела — давние. Вместе с корзиной
    const parsesTick = jobs.wrap('tlc', () => translateService.pruneParses(), { every: SIX_HOURS, first: 60 * 1000, quiet: true, sum: (n) => (n ? { removed: n } : null) });
    const pruneParses = () => parsesTick().catch((e) => console.error('[Перевод]', e.message));
    setInterval(pruneParses, SIX_HOURS);
    setTimeout(pruneParses, 60 * 1000);
    // Советы и картинки друзьям старше 60 дней (services/friendMail.js)
    setInterval(() => friendMail.sweep().catch((e) => console.error('[Советы друзьям]', e.message)), SIX_HOURS).unref();
}


// ============================================================================
// [5] API РОУТЫ (ОТКРЫТЫЕ И ЗАКРЫТЫЕ)
// ============================================================================

// --- ОТКРЫТЫЕ API ---
app.use('/api', authRouter); // Логин, логаут, проверка статуса настройки
// Связанная установка: просит связать и забирает свои архивы — по ключу, без куки (services/relay.js)
app.use('/api/relay', createRelayRouter());
// Помощник разбора картинок: по подписи ключа, без куки (routes/helper.js). Кадры ему выдаёт доска работ галереи (services/pictureWork.js)
helpersService.onRevoke((id) => galleryService.work.dropHelper(id));
app.use('/api/helper', createHelperRouter({ work: galleryService.work, modelsDir: galleryService.mediaDir }));
// Скрипт выкладки спрашивает, можно ли ставить обновление (только с петли контейнера, services/deployWait.js)
app.use('/api/deploy', deployRoutes.gate);

// --- ЗАМОК АВТОРИЗАЦИИ ---
app.use('/api', requireAuth); // Все роуты ниже этой строки требуют куки `auth_token`
// ...и права: не владельцу открыто только перечисленное (utils/access.js), остальное — 403
app.use('/api', access.gate);

// --- ЗАКРЫТЫЕ API ---
app.use('/api/games/upload', createUploadsRouter(uploadService));
app.use('/api/backup', backupRouter);
app.use('/api/users', usersRouter);
// Свои имя и картинка: после замка, чтобы человеку, не выбравшему пароль, они были закрыты (routes/account.js)
app.use('/api', accountRouter);
app.use('/api/games', gamesRouter);
app.use('/api/saves', createSavesRouter(EXTRACT_TMP));
app.use('/api/marks', marksRouter);
// Советы и картинки друзьям, «убрать все мои записки на карте» (routes/friendMail.js)
app.use('/api', createFriendMailRouter({ gallery: galleryService }));
app.use('/api/journal', journalRouter);
app.use('/api/recap', recapRouter);
// «Файлы» в окне игры: только чтение, только главный администратор (routes/gameFiles.js)
app.use('/api/game-files', createGameFilesRouter(GAMES_DIR));
// «Кто есть кто», «Спросить игру»: что человеку можно — utils/access.js
app.use('/api/people', peopleRouter);
app.use('/api/ask', askRouter);
// «Своими словами» в библиотеке: только открытые человеку игры, платит владелец по правилам «Спросить игру»
app.use('/api/library-search', librarySearchRouter);
// «Продолжить на телефоне»: только между своими вкладками и устройствами (routes/handoff.js)
app.use('/api/handoff', handoffRouter);
// «Не запускается»: что игра упала на старте, с любого устройства (routes/gameTrouble.js)
app.use('/api/game-trouble', gameTroubleRouter);
// Полоса «Обновление ждёт» и «Установить сейчас» — владельцу
app.use('/api/deploy', deployRoutes.owner);
if (OFFLINE) app.use('/api/itch', offlineSites);
app.use('/api/itch', itchRouter);
app.use('/api/downloads', downloadsRouter);
app.use('/api/wishlist', wishlistRouter);
app.use('/api/telegram', createTelegramRouter(telegramService));
app.use('/api/check', createCheckRouter(fullCheck));
// Частые опросы (раз в 15–60 секунд): истории у них нет — в «Задачах» одна живая строка «работает / ждёт». Только чтение состояния, без запросов наружу
jobs.setPolls(() => [
    { id: 'inbox', every: 15, on: true },
    { id: 'seedbox', every: 60, on: !!seedboxService.status().set },
    { id: 'relay', every: 30, on: !!relayService.link() },
]);
const helpersAdmin = createHelpersAdmin({ recall: (rows) => galleryService.recall(rows) });
app.use('/api/settings', createSettingsRouter(dbService, {
    checks: {
        telegram: (v) => telegramService.checkToken(v),
        myjd: (v) => myjdService.check(v),
        seedbox: (v) => seedboxService.setup(v),
        // Службы перевода: ключ проверяем одним словом
        ...Object.fromEntries(['deepl', 'microsoft', 'google', 'libre'].map((name) => [name, (v) => translateService.checkKey(name, v)])),
        // Нейросеть: список моделей с этим ключом (services/llm.js)
        llm: (v) => require('./src/services/llm.js').check(v),
    },
    services: (fresh) => quotaService.report({ fresh }),
    seedbox: seedboxService,
    relay: relayService,
    helpers: helpersAdmin,
    updates: updateService,
    together: () => stunService.status(),
    turnIce: () => turn.checkIce(),
    jobs,
    // Что задаётся только на сервере — для «О программе». Секреты и адреса с паролями — только «задан / нет»
    server: () => ({
        gamePort: GAME_PORT,
        gameOrigin: GAME_ORIGIN,
        trustProxy: TRUST_PROXY,
        isolation: ISOLATED,
        offline: OFFLINE,
        gamesDir: GAMES_DIR,
        inboxDir: INBOX_DIR,
        redis: !!process.env.REDIS_URL && process.env.REDIS_URL !== 'memory',
        ocr: !!process.env.OCR_URL,
        secretsKey: process.env.SECRETS_KEY ? 'env' : 'file',
        sessionSecret: process.env.SESSION_SECRET ? 'env' : 'db',
        // Сборка ядра игр XP / VX / VX Ace (12 hex её sha256, rgss/core.js), пока ядро прошло проверку: по ней «О программе»
        // ссылается на исходники и лицензии ядра на адресе игр (routes/rgssPlay.js, /rgss/core/<w12>/SOURCE.md)
        rgssCore: rgssCore.info()?.w12 || '',
    }),
    problemReport: (browser) => problemReport.build({
        db: dbService.get(), browser, redis: !redisClient.isMemory && !!redisClient.isReady, extraSecrets: [dbService.getSessionToken()],
    }),
    journal: (opts) => problemReport.journal({ db: dbService.get(), extraSecrets: [dbService.getSessionToken()], ...opts }),
    onSaved: (name) => {
        quotaService.invalidate();       // ключ сменился — сводку служб спросить заново
        if (name === 'telegram') { telegramService.tokenChanged(); telegramService.start(); }
        if (translateService.ENGINES.includes(name)) translateService.clearExhausted(name).catch(() => {});
        if (name === 'seedbox') seedboxService.pull();
        if (name === 'picture_analysis') return applyPictureAnalysis();
        if (name === 'picture_speed') galleryService.pictureSpeedChanged();
        // Посредник сменился: прежняя проверка связи не годится, а комнатам — новый вход в ближайшие 5 секунд
        if (name === 'turn') { turn.forget(); together.relayChanged(); }
        if (name === 'together_stun_port') return startStun();
    },
}));

// Журнал ошибок игр (services/gameErrors.js): прислать — игра по-старому, на адресе библиотеки
// (на своём адресе она шлёт серверу игр); прочитать и очистить — «Ревизия»
app.post('/api/errors/:id', async (req, res) => {
    if (isGameId(req.params.id)) await gameErrors.record(req.params.id, req.body || {}, req.get('user-agent') || '', req.person ? (req.person.isOwner ? 'owner' : req.person.id) : '').catch(() => {});
    res.status(204).end();
});
// Галерея из файлов игры (services/gallery.js): оглавление, миниатюра, картинка целиком
app.get('/api/gallery/:id', async (req, res) => {
    if (!isGameId(req.params.id) || !fs.existsSync(path.join(GAMES_DIR, req.params.id))) return res.status(404).json({ error: 'Игра не найдена' });
    try {
        const state = await galleryService.state(req.params.id, { retry: req.query.retry === '1' });
        // Вид героини у каждого свой (services/lookPick.js): какой показать и обложки сцен в нём
        res.json(state.state === 'ready' ? await lookPick.dressIndex(req.params.id, req.person, state) : state);
    } catch (e) { res.status(e.status || 500).json({ error: e.message, ...(e.reason ? { reason: e.reason } : {}) }); }
});
// Теги картинок игры (разметчик, gallery.js): ?f= — теги кадра (просмотр, кнопка «Теги»), без него — теги всей игры для
// фильтра галереи. Разметчик игру ещё не прошёл — пусто
app.get('/api/gallery/:id/tags', async (req, res) => {
    if (!isGameId(req.params.id)) return res.status(400).json({ error: 'bad-id' });
    const file = typeof req.query.f === 'string' ? req.query.f : '';
    if (file.length > 1000) return res.status(400).json({ error: 'bad-request' });
    try {
        res.json(file ? { tags: await galleryService.frameTags(req.params.id, file) } : { ...(await galleryService.gameTags(req.params.id)), hidden: (await hiddenOf(req)).tags });
    } catch (e) {
        console.error('[Теги картинок]', e.message);
        res.status(500).json({ error: 'tags-failed' });
    }
});
// «Как кино» и «Дальше похожие» (services/strictFrames.js): годные кадры игры с рамкой лица для наезда. Новым местам кадр годится
// только по строгому правилу; игра без разбора — пусто. drift — включён ли разбор картинок (без него цепочки нет)
app.get('/api/gallery/:id/film', async (req, res) => {
    if (!isGameId(req.params.id)) return res.status(400).json({ error: 'bad-id' });
    try {
        res.json({ frames: await strictFrames.film(req.params.id), drift: analysisOn() });
    } catch (e) {
        console.error('[Как кино]', e.message);
        res.status(500).json({ error: 'film-failed' });
    }
});
// «Что на картинках» в окне игры: теги, которые отличают её от остальных (gallery.js, gameInside)
app.get('/api/gallery/:id/inside', async (req, res) => {
    if (!isGameId(req.params.id)) return res.status(400).json({ error: 'bad-id' });
    try {
        res.json(await galleryService.gameInside(req.params.id, await pictureGames(req.allowed), { hide: await hiddenFor(req) }));
    } catch (e) {
        console.error('[Теги картинок]', e.message);
        res.status(500).json({ error: 'tags-failed' });
    }
});
// «Из игры» в карточке: шесть CG из галереи (services/gameCg.js). ?nospoil=1 — только найденные человеком сцены (его «Путь»)
app.get('/api/gallery/:id/picks', async (req, res) => {
    if (!isGameId(req.params.id)) return res.status(400).json({ error: 'bad-id' });
    try {
        const nospoil = req.query.nospoil === '1';
        const force = req.query.force === '1';
        const entries = nospoil ? await personStores.storesFor(req.person).journal.seenEntries(req.params.id).catch(() => []) : [];
        res.setHeader('Cache-Control', 'no-store');
        const got = await gameCg.picks(req.params.id, { nospoil, force, entries, hide: await hiddenFor(req) });
        // «Размывать»: кадр остаётся в ряду закрытым, предпросмотр на обложке такой кадр пропускает (coverPreview.js)
        const frames = await veiled(req, got.frames.map((f) => ({ ...f, game: req.params.id })), { games: false });
        res.json({ ...got, frames: frames.map(({ game, ...f }) => f) });
    } catch (e) {
        console.error('[CG игры]', e.message);
        res.status(500).json({ error: 'picks-failed' });
    }
});
// Миниатюра, картинка целиком, файл как на диске и рецепты склеек для режима «на устройстве» (routes/galleryFiles.js)
app.use('/api/gallery', createGalleryFilesRouter({ gallery: galleryService, isGameId }));
// Избранное из галерей: картинки и ролики разных игр одним альбомом (FavoritesGallery). Только игр из библиотеки
// (убранная в корзину своё избранное не показывает, вернули — снова видно). ?game= — одной игры (GameGallery)
const FAVORITE_KINDS = ['cg', 'engine', 'animation', 'video', 'portrait', 'backdrop', 'layer', 'other'];
app.get('/api/favorites', async (req, res) => {
    const game = typeof req.query.game === 'string' ? req.query.game : '';
    if (game && !isGameId(game)) return res.status(400).json({ error: 'bad-id' });
    try {
        // Избранное человека, не владельца, — своя таблица (services/personal.js); у владельца запрос прежний
        const user = personal.other(req.person);
        const rows = user
            ? await dbService.get().all(`SELECT f.game_id AS game, f.file, f.kind, f.at, f.anim FROM user_gallery_favorites f
                JOIN games g ON g.id = f.game_id AND g.shelved_at = 0 WHERE f.user_id = ? ${game ? 'AND f.game_id = ?' : ''} ORDER BY f.at DESC, f.file`, game ? [user.id, game] : [user.id])
            : await dbService.get().all(`SELECT f.game_id AS game, f.file, f.kind, f.at, f.anim FROM gallery_favorites f
                JOIN games g ON g.id = f.game_id AND g.shelved_at = 0 ${game ? 'WHERE f.game_id = ?' : ''} ORDER BY f.at DESC, f.file`, game ? [game] : []);
        // Склейка «@cg/…» — по составу слоёв: если разбор сцен изменился, в новом оглавлении её может не быть. Тогда — её новый
        // адрес (gallery.js, moved: тот же кадр, под который подложили фон или фигуру). Нет и его — не показываем (битая плитка), но
        // и не стираем: вернётся в оглавление — снова видно. Запись не переписываем: откат на прежнюю версию найдёт её на месте.
        // У анимации — так же по кадрам
        const now = async (game, file) => (!file.startsWith('@cg/') || (await galleryService.knows(game, file)) !== false ? file : galleryService.moved(game, file));
        const shown = [];
        const seen = new Set();
        for (const { anim, ...row } of gameAccess.only(req.allowed, rows, (r) => r.game)) {
            const file = await now(row.game, row.file);
            // Сердечко на прежнем адресе и на новом — одна плитка
            if (!file || seen.has(`${row.game}\n${file}`)) continue;
            // «Кадр собран неправильно»: из общего альбома и его показа кадр уходит (в окне самой игры сердечко остаётся)
            if (!game && await brokenFrames.has(row.game, file)) continue;
            seen.add(`${row.game}\n${file}`);
            let saved = null;
            try { saved = anim ? JSON.parse(anim) : null; } catch { /* испорченная запись — как одна картинка */ }
            const frames = [];
            // Номер кадра в новом списке (−1 — пропал): порядок показа и задержки идут за кадрами (animTiming.remap)
            const at = [];
            for (const f of Array.isArray(saved?.frames) ? saved.frames : []) { const to = await now(row.game, f); at.push(to ? frames.length : -1); if (to) frames.push(to); }
            shown.push(frames.length > 1 ? { ...row, file, frames, fps: saved.fps, ...animTiming.remap(saved, at) } : { ...row, file });
        }
        // «Как кино» и «Дальше похожие» в «Избранном» (?film=1): у годного кадра сцена (звук) и рамка лица. Годный — из строгого
        // отбора (strictFrames) и не закрытый «Не показывать» человека. Без film=1 ответ прежний: Ленту и сердечки галереи это не касается
        if (req.query.film === '1') {
            const mine = await hiddenOf(req);
            const gone = await hiddenGames(req);
            const wanted = [...mine.hide, ...(mine.veil || [])];
            const closed = new Map();
            for (const id of new Set(shown.map((r) => r.game))) closed.set(id, wanted.length ? await galleryService.filesWithTags(id, wanted).catch(() => new Map()) : new Map());
            for (const r of shown) {
                if (r.frames || /\.(webm|mp4|m4v|ogv)$/i.test(r.file) || gone.has(r.game)) continue;
                const good = await strictFrames.of(r.game);
                // Кадр другого вида героини (services/sceneLooks.js) сам не разобран: отбор, рамка лица и звук сцены — у его двойника
                const own = good?.has(r.file) ? r.file : await galleryService.plainFrame(r.game, r.file);
                const info = good?.get(own);
                if (!info || closed.get(r.game)?.has(own)) continue;
                r.film = info.face ? Array.from(info.face) : [];
                const scene = await libraryScenes.sceneOf(r.game, r.file).catch(() => null);
                if (scene) r.scene = own === r.file ? scene : { ...scene, file: own };
            }
        }
        res.json(shown);
    } catch (e) { res.status(500).json({ error: e.message }); }
});
// Скрытые теги (Настройки): их кадры и сцены не показываем там, где библиотека целиком, — в поиске по картинкам, «Похожих» и
// окне «Сцены». Галерея игры показывает всё: там человек сам выбирает, что отобрать. Всегда из базы: их приносит и восстановление
// из копии. Испорченная строка — как без скрытых
// С «Не показывать» (services/hidden.js) список у каждого человека свой, и способа два: убрать совсем или оставить размытым.
// hiddenTags — имена тем для подбора; hiddenOf — всё про человека, один раз на запрос; hiddenFor — теги разметчика,
// кадры с которыми убираем (при «размывать» — пусто: такие кадры помечает veiled)
const hiddenTags = (person) => hidden.namesFor(person);
const hiddenOf = async (req) => { req.hiddenMine = req.hiddenMine || await hidden.forPerson(req.person); return req.hiddenMine; };
const hiddenFor = async (req) => (await hiddenOf(req)).hide;
// Игры, скрытые по тегам самой игры: id → запись списка
const hiddenGames = async (req) => { req.hiddenGames = req.hiddenGames || await hidden.gamesOf(req.person, await hiddenOf(req)); return req.hiddenGames; };
// Строки с кадрами ({ game, file }) при «размывать»: veil — запись списка, из-за которой кадр закрыт (тег кадра или, с games,
// тег его игры). В окне самой игры (games: false) закрываем только по тегам кадра: игру человек открыл сам
const veiled = async (req, rows, { games = true } = {}) => {
    const mine = await hiddenOf(req);
    if (mine.mode !== 'blur' || !mine.match.size || !rows.length) return rows;
    const gone = games ? await hiddenGames(req) : new Map();
    const files = new Map();
    for (const id of new Set(rows.map((r) => r.game))) files.set(id, await galleryService.filesWithTags(id, mine.veil).catch(() => new Map()));
    return rows.map((r) => {
        const hit = gone.get(r.game) || mine.match.picture(files.get(r.game)?.get(r.file));
        return hit ? { ...r, veil: hit } : r;
    });
};
// Ответ поиска по картинкам: сцена, в которой есть кадр (плитка «Смотреть сцену»), — у тех, у кого она есть. Сцены
// игры читаются по разу: сначала по игре, потом кадры
const withScenes = async (rows) => {
    for (const id of new Set(rows.map((r) => r.game))) await libraryScenes.rowsOf(id).catch(() => null);
    return Promise.all(rows.map(async (r) => {
        const scene = await libraryScenes.sceneOf(r.game, r.file).catch(() => null);
        return scene ? { ...r, scene } : r;
    }));
};
const picturePage = (req) => ({
    limit: Math.min(120, Math.max(1, parseInt(req.query.limit, 10) || 60)),
    from: Math.min(1000, Math.max(0, parseInt(req.query.from, 10) || 0)),
});
// Панель «Теги» окна «Галерея» (Лента, Поиск): tag — теги, которые должны быть на кадре, no — которых быть не должно. Только те,
// что вообще можно показывать (не служебные и не про детей): иначе их можно было бы искать, подставив имя в адрес
const pictureTags = (req) => {
    const names = (v) => [...new Set([].concat(v || []).filter((x) => typeof x === 'string' && x.length <= 100 && galleryService.tags.shown(x)))].slice(0, 20);
    return { tags: names(req.query.tag), not: names(req.query.no) };
};
// Игры для поиска по картинкам; с полки — без файлов: картинку не открыть. allowed — игры человека (null — все): отбираем здесь, до
// любых подсчётов, чтобы числа и теги в ответе были про то, что он видит
const pictureGames = async (allowed = null) => gameAccess.only(allowed, (await dbService.get().all('SELECT id FROM games WHERE shelved_at = 0')).map((g) => g.id).filter(isGameId));
// То же для запроса человека: при «убирать» — без игр, скрытых по их тегам. Картинки такой игры не показываем, как и её саму
const shownPictureGames = async (req) => {
    const ids = await pictureGames(req.allowed);
    const mine = await hiddenOf(req);
    if (mine.mode !== 'hide' || !mine.match.size) return ids;
    const gone = await hiddenGames(req);
    return ids.filter((id) => !gone.has(id));
};
// «Во что поиграть?»: подбор из своих игр (services/recommend.js); здесь, ниже hiddenTags и pictureGames
app.use('/api/recommend', createRecommendRouter(createRecommend({
    db: dbService, gallery: galleryService, pictureGames, hiddenTags, offline: OFFLINE, isGameId,
    sites: {},
})));
// «Не показывать»: список и способ человека; подсказки — теги его игр и их картинок
app.use('/api/hide-tags', createHideTagsRouter({
    // Без списка владельца: слово владельца не должно молча отбрасываться из списка человека (и выдавать чужой список перебором)
    shown: (name) => galleryService.tags.shown(name, { builtin: true, any: true }),
    pictures: async (req) => galleryService.libraryTags(await pictureGames(req.allowed)),
}));
// Разделы тегов для длинных списков на клиенте (жанр в библиотеке, frontend/src/tagCats.js): «тег → раздел» по словарю
// utils/tagCats.js. От человека и его «Не показывать» не зависит, поэтому браузер держит ответ час
app.get('/api/tag-cats', (req, res) => {
    const map = {};
    for (const tag of tagCats.known()) map[tag] = tagCats.categoryOf(tag);
    res.set('Cache-Control', 'private, max-age=3600').json({ cats: tagCats.CATS, map });
});
// Разбор кадров выключен: поиск и лента говорят об этом сами — новых кадров в них не будет, а модели не скачаются
const pictureOff = () => (analysisOn() ? {} : { off: true });
// Галереи и разбор кадров всей библиотеки (gallery.js, prepare и queuePictures); недавние игры первыми. Уже разобранное
// пропускается за секунды
const startPictures = async () => {
    const rows = await dbService.get().all('SELECT id FROM games WHERE shelved_at = 0 ORDER BY lastPlayed DESC, addedAt DESC');
    const ids = rows.map((r) => r.id).filter(isGameId);
    // Игры без готовой галереи (новая версия оглавления, сборку прервали) — тоже заранее
    galleryService.prepare(ids);
    galleryService.queuePictures(ids);
};
// Переключатель в «Настройках»: действует сразу, без перезапуска
const applyPictureAnalysis = async () => {
    if (analysisOn()) {
        galleryService.retryPictures();
        galleryText.failedAt = 0;
        await startPictures();
    } else {
        galleryService.stopPictures();
        galleryText.hold.unload();
    }
};
// Поиск картинок по словам (русский, английский, немецкий) во всех играх библиотеки: запрос — вектором в пространстве
// CLIP (galleryText.js) и тегами разметчика (galleryTags.js), сравнение — с кадрами, которые разбор уже посчитал
// (gallery.js, searchPictures). Игры, которых разбор ещё не касался, в поиске не участвуют: games — сколько игр искали.
// from — с какой картинки («Ещё»), more — есть ли дальше. understood — как поиск понял запрос (английскими словами),
// unknown — слова, которых словарь не знает: их модель понимает плохо
app.get('/api/pictures/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q || q.length > 100) return res.status(400).json({ error: 'bad-query' });
    const { limit, from } = picturePage(req);
    // Модели слов ещё нет или она открывается — отвечаем сразу, а не через минуты скачивания: окно покажет, сколько
    // скачано, и спросит снова (preparing). Выключено или не вышло — unavailable
    const ready = galleryText.prepare();
    if (ready.state !== 'ready') return res.status(503).json({ error: ready.state === 'off' ? 'unavailable' : 'preparing', ...(ready.state === 'off' ? pictureOff() : {}), ...(ready.total ? { done: ready.done, total: ready.total } : {}) });
    try {
        const vec = await galleryText.embed(q);
        if (!vec) return res.status(503).json({ error: 'unavailable', ...pictureOff() });
        const english = galleryText.toEnglish(q);
        const ids = await shownPictureGames(req);
        // Про детей не ищем — пустой ответ, как «ничего не нашлось»
        if (galleryService.tags.blockedQuery(q, english)) return res.json({ games: ids.length, results: [], more: false });
        const groups = galleryService.tags.concepts(english, await galleryService.tags.list().catch(() => null));
        // Нейтральный запрос: без него бессмыслица («zzqxw») тоже находила бы 60 самых «близких» кадров (searchPictures, neutral)
        const { rows, games, more } = await galleryService.searchPictures(vec, ids, limit, { from, groups, hide: await hiddenFor(req), neutral: await galleryText.embed('a picture'), ...pictureTags(req) });
        const unknown = [...new Set((english.match(/\p{L}+/gu) || []).filter((w) => /[^\u0000-\u007f]/.test(w)))];
        res.json({ games, results: await withScenes(await veiled(req, rows)), more, ...(english !== q ? { understood: english } : {}), ...(unknown.length ? { unknown } : {}), ...pictureOff() });
    } catch (e) {
        // Что именно сломалось — в журнал, а не человеку: текст ошибки может содержать пути на диске
        console.error('[Поиск картинок]', e.message);
        res.status(500).json({ error: 'search-failed' });
    }
});
// «Похожие»: картинки всей библиотеки, похожие на этот кадр (game, f), — по вектору CLIP; сама картинка и её копии —
// не в счёт. Кадр, который разбор ещё не прошёл, считается сразу. v — вместо кадра вектор своей картинки (/api/pictures/by-image)
app.get('/api/pictures/similar', async (req, res) => {
    const game = typeof req.query.game === 'string' ? req.query.game : '';
    const file = typeof req.query.f === 'string' ? req.query.f : '';
    const own = req.query.v !== undefined ? galleryService.uploadedVector(req.query.v) : null;
    if (req.query.v !== undefined ? !own : !isGameId(game) || !file || file.length > 1000) return res.status(400).json({ error: 'bad-request' });
    const { limit, from } = picturePage(req);
    try {
        const vec = own || await galleryService.frameVector(game, file);
        if (!vec) {
            // Кадр на месте, а считать его нечем: разбор выключен, модель не скачана. Это не «кадра больше нет»
            if (!analysisOn() && await galleryService.knows(game, file) !== false) return res.status(503).json({ error: 'unavailable', off: true });
            return res.status(404).json({ error: 'not-found' });
        }
        const { rows, games, more } = await galleryService.searchPictures(vec, await shownPictureGames(req), limit, { from, ...(own ? {} : { exclude: { game, file } }), hide: await hiddenFor(req), ...pictureTags(req) });
        res.json({ games, results: await withScenes(await veiled(req, rows)), more, ...pictureOff() });
    } catch (e) {
        console.error('[Похожие картинки]', e.message);
        res.status(500).json({ error: 'search-failed' });
    }
});
// «Дальше похожие»: следующий кадр цепочки. Тело { game, f, seen: [[game, file], …] } — текущий кадр и уже показанные (не больше
// 300). Ответ { next: null | { game, file, key, title, scene?, film } }: film — рамка лица для наезда ([] — лица нет). Кандидаты —
// только кадры строгого отбора, без скрытых и размытых «Не показывать» и игр, которых человек не видит
app.post('/api/pictures/drift', express.json({ limit: '64kb' }), async (req, res) => {
    const b = req.body || {};
    const seen = Array.isArray(b.seen) ? b.seen : null;
    const okPair = (p) => Array.isArray(p) && p.length === 2 && typeof p[0] === 'string' && isGameId(p[0]) && typeof p[1] === 'string' && p[1].length <= 1000;
    if (typeof b.game !== 'string' || !isGameId(b.game) || typeof b.f !== 'string' || !b.f || b.f.length > 1000 || !seen || seen.length > 300 || !seen.every(okPair)) {
        return res.status(400).json({ error: 'bad-request' });
    }
    // Шаг дорогой (обход кадров всех игр человека): один за раз на человека, не чаще раза в секунду
    const leave = drift.enter(req.person ? `p:${req.person.id}` : `ip:${req.ip}`);
    if (!leave) return res.status(429).json({ error: 'busy' });
    try {
        const vec = await galleryService.frameVector(b.game, b.f);
        if (!vec) {
            if (!analysisOn() && await galleryService.knows(b.game, b.f) !== false) return res.status(503).json({ error: 'unavailable', off: true });
            return res.status(404).json({ error: 'not-found' });
        }
        const mine = await hiddenOf(req);
        const blur = mine.mode === 'blur' && mine.match.size > 0;
        const gone = blur ? await hiddenGames(req) : new Map();
        const hit = await drift.next(vec, await shownPictureGames(req), {
            from: { game: b.game, file: b.f }, seen, hide: await hiddenFor(req),
            // «Размывать»: закрытые кадры и игры не показываем и здесь — размытое в потоке само идущих кадров ни к чему
            veilOf: blur ? async (id) => (gone.has(id) ? null : new Set((await galleryService.filesWithTags(id, mine.veil).catch(() => new Map())).keys())) : null,
        });
        if (!hit || (blur && gone.has(hit.game))) return res.json({ next: null });
        const row = await dbService.get().get('SELECT * FROM games WHERE id = ?', [hit.game]);
        const scene = await libraryScenes.sceneOf(hit.game, hit.file).catch(() => null);
        const face = (await strictFrames.of(hit.game))?.get(hit.file)?.face;
        res.json({ next: { game: hit.game, file: hit.file, key: hit.key, title: row ? shownTitle(row).title : hit.game, ...(scene ? { scene } : {}), film: face ? Array.from(face) : [] } });
    } catch (e) {
        console.error('[Дальше похожие]', e.message);
        res.status(500).json({ error: 'drift-failed' });
    } finally { leave(); }
});
// Поиск по своей картинке: тело — сам файл (PNG, JPEG, WebP, GIF, до 25 МБ; ffmpeg выбирает разбор по содержимому, поэтому
// чужое до него не доходит) → { v } — её вектор для /api/pictures/similar. Картинка нигде не остаётся
const isPicture = (b) => b.length > 12 && (b.subarray(0, 4).toString('hex') === '89504e47' || b.subarray(0, 3).toString('hex') === 'ffd8ff'
    || b.subarray(0, 4).toString('latin1') === 'GIF8' || (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP'));
app.post('/api/pictures/by-image', express.raw({ type: () => true, limit: '25mb' }), async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !isPicture(req.body)) return res.status(400).json({ error: 'bad-image' });
    let v;
    try {
        v = await galleryService.imageVector(req.body);
    } catch (e) {
        console.warn('[Поиск по своей картинке]', e.message);
        return res.status(422).json({ error: 'bad-image' });
    }
    if (!v) return res.status(503).json({ error: 'unavailable', ...pictureOff() });
    res.json({ v });
});
app.use('/api/pictures/by-image', (err, req, res, next) => {
    if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'too-large' });
    next(err);
});
// Теги кадров всей библиотеки — фильтр игр («Теги картинок» в библиотеке), сводкой (gallery.js, libraryTags)
app.get('/api/pictures/games', async (req, res) => {
    try {
        res.json(await galleryService.libraryTags(await shownPictureGames(req), { hide: await hiddenFor(req) }));
    } catch (e) {
        console.error('[Теги картинок]', e.message);
        res.status(500).json({ error: 'tags-failed' });
    }
});
// Числа для панели «Теги» в Ленте и Поиске: среди кадров с выбранными tag и без no — сколько их и сколько с каждым тегом.
// for=feed — по рисункам, которые может показать лента (gallery.js, feedTagCounts), иначе — по всем размеченным кадрам, среди
// которых ищет Поиск (tagCounts). Скрытые теги человека не считаются и кадры с ними тоже (при «размывать» — считаются: кадр там
// только закрыт)
app.get('/api/pictures/tags', async (req, res) => {
    try {
        const ids = await shownPictureGames(req);
        const filter = { ...pictureTags(req), hide: await hiddenFor(req) };
        const counts = req.query.for === 'feed' ? await galleryService.feedTagCounts(ids, filter) : await galleryService.tagCounts(ids, filter);
        // hidden — список «Не показывать» человека: выбранные «без этого тега» можно в него добавить (TagPicked)
        res.json({ ...counts, hidden: (await hiddenOf(req)).tags });
    } catch (e) {
        console.error('[Теги в окне Галерея]', e.message);
        res.status(500).json({ error: 'tags-failed' });
    }
});
// Лента картинок: игры главами, в каждой несколько разных рисунков (gallery.js, feedGames); порядок игр — на стороне окна.
// tag и no — панель «Теги»: только кадры, которые подходят
app.get('/api/pictures/feed', async (req, res) => {
    if (req.query.taste === '1' && analysisOn()) return tasteFeed(req, res);
    const t0 = Date.now();
    try {
        const games = await galleryService.feedGames(await shownPictureGames(req), { hide: await hiddenFor(req), ...pictureTags(req) });
        const all = await withScenes(await veiled(req, games.flatMap((g) => g.frames.map((f) => ({ ...f, game: g.id })))));
        // «Кадр собран неправильно» (brokenFrames.js): убранные кадры в Ленте не показываем; глава, где ничего не осталось, пропадает
        const rows = await brokenFrames.without(all);
        res.json({ games: games.map((g) => ({ id: g.id, total: g.total, frames: rows.filter((r) => r.game === g.id).map(({ game, ...r }) => r) })).filter((g) => rows === all || g.frames.length), ...pictureOff() });
        // Лёгкие копии отданных кадров — фоном, пока человек листает: в следующий раз кадр придёт копией, а не PNG целиком
        galleryService.queueViews(rows.map((r) => [r.game, r.file]));
        // Другого способа узнать, как долго отвечает лента на большой библиотеке, нет: по этой строке решается, нужен ли для неё свой индекс
        if (Date.now() - t0 > 250) console.warn(`[Лента картинок] ${Date.now() - t0} мс: игр ${games.length}`);
    } catch (e) {
        console.error('[Лента картинок]', e.message);
        res.status(500).json({ error: 'feed-failed' });
    }
});
// Журнал вкуса и лента «По вкусу» (services/taste.js). Строгий отбор кадров — strictFrames
const taste = createTaste({ db: dbService, gallery: galleryService, strict: strictFrames });
// Отметка во вкус от имени человека: файл есть в оглавлении игры, кадр не размыт его «Не показывать» (по тегам кадра — как в окне
// самой игры, games: false). Сердечко ставит PUT /api/favorites, просмотр и «Похожие» — окно (frontend/src/tasteLog.js).
const noteTaste = async (req, game, file, kind) => {
    if (!strictFrames.ready()) return { ok: false, why: 'off' };
    if (typeof file !== 'string' || (await galleryService.knows(game, file)) !== true) return { ok: false, why: 'file' };
    if ((await veiled(req, [{ game, file }], { games: false }))[0]?.veil) return { ok: false, why: 'veiled' };
    return taste.mark(req.person, game, file, kind);
};
// «По вкусу»: тот же ответ, что у обычной ленты, плюс pick (taste | random) и why у глав, поставленных по вкусу. Кадры «почему» под
// «размывать» человека не отдаём вовсе: миниатюра закрытого кадра в листе была бы дырой
const tasteFeed = async (req, res) => {
    try {
        const seen = String(req.query.seen || '').split(',').filter(isGameId).slice(-60);
        const out = await taste.feed(req.person, await shownPictureGames(req), { hide: await hiddenFor(req), ...pictureTags(req), seen });
        const all = await withScenes(await veiled(req, out.games.flatMap((g) => g.frames.map((f) => ({ ...f, game: g.id })))));
        const rows = await brokenFrames.without(all);
        const whyRows = await veiled(req, out.games.flatMap((g) => (g.why || []).map((w) => ({ game: w.game, file: w.file }))));
        const hidden = new Set(whyRows.filter((r) => r.veil).map((r) => `${r.game}\n${r.file}`));
        const { games, ...info } = out;
        const whyOf = new Map();
        for (const g of games) if (g.why) whyOf.set(g.id, await brokenFrames.without(g.why.filter((w) => !hidden.has(`${w.game}\n${w.file}`)), (w) => w.game, (w) => w.file));
        res.json({
            games: games.map((g) => ({
                id: g.id, total: g.total, ...(g.pick ? { pick: g.pick } : {}),
                frames: rows.filter((r) => r.game === g.id).map(({ game, ...r }) => r),
                ...(g.why ? { why: whyOf.get(g.id) } : {}),
            })).filter((g) => rows === all || g.frames.length),
            taste: info,
        });
        galleryService.queueViews(rows.map((r) => [r.game, r.file]));
    } catch (e) {
        console.error('[Лента по вкусу]', e.message);
        res.status(500).json({ error: 'feed-failed' });
    }
};
app.get('/api/taste', async (req, res) => {
    try { res.json(await taste.summary(req.person, req.allowed)); } catch (e) { res.status(500).json({ error: 'taste-failed' }); }
});
app.put('/api/taste', express.json(), async (req, res) => {
    if (typeof req.body?.remember !== 'boolean') return res.status(400).json({ error: 'bad-remember' });
    try { res.json({ remember: await taste.setRemember(req.person, req.body.remember) }); } catch (e) { res.status(500).json({ error: 'taste-failed' }); }
});
app.delete('/api/taste', async (req, res) => {
    try { res.json({ erased: await taste.erase(req.person) }); } catch (e) { res.status(500).json({ error: 'taste-failed' }); }
});
// Окно шлёт просмотр и «Похожие»; сердечко пишет сам сервер при PUT /api/favorites, отсюда его нельзя
app.post('/api/taste/mark', express.json(), async (req, res) => {
    const { game, file, kind } = req.body || {};
    if (!isGameId(game) || typeof file !== 'string' || !['look', 'similar'].includes(kind)) return res.status(400).json({ error: 'bad-mark' });
    try { res.json(await noteTaste(req, game, file, kind)); } catch (e) { res.status(500).json({ error: 'taste-failed' }); }
});
// «Кадр собран неправильно»: ?game= — убранные кадры игры (для показа в её галерее, любому человеку); без него — весь список для
// Ревизии (только владелец). POST { game, file, broken } — убрать кадр у всех или вернуть, только владельцу (маршрута нет в
// utils/access.js). Ничего не стирается (services/brokenFrames.js)
app.get('/api/pictures/broken', async (req, res) => {
    const game = typeof req.query.game === 'string' ? req.query.game : '';
    try {
        if (game) return isGameId(game) ? res.json({ files: [...await brokenFrames.files(game)] }) : res.status(400).json({ error: 'bad-game' });
        if (personal.other(req.person)) return res.status(403).json({ error: 'owner-only' });
        res.json({ frames: await brokenFrames.list() });
    } catch (e) {
        console.error('[Кадры собраны неправильно]', e.message);
        res.status(500).json({ error: 'broken-failed' });
    }
});
app.post('/api/pictures/broken', express.json(), async (req, res) => {
    const { game, file, broken } = req.body || {};
    if (!isGameId(game) || typeof file !== 'string' || !file || file.length > 1000 || typeof broken !== 'boolean') return res.status(400).json({ error: 'bad-request' });
    try {
        // Вернуть можно и кадр, которого в оглавлении уже нет (склейку разобрали иначе); убрать — только существующий
        if (broken && (await galleryService.knows(game, file)) === false) return res.status(400).json({ error: 'bad-file' });
        await brokenFrames.mark(game, file, broken);
        res.json({ ok: true });
    } catch (e) {
        console.error('[Кадры собраны неправильно]', e.message);
        res.status(500).json({ error: 'broken-failed' });
    }
});
// Прежний адрес списка (панель «Теги» в галерее, только владелец): тот же список, что у /api/hide-tags
app.get('/api/pictures/hidden', async (req, res) => res.json({ tags: (await hidden.read(req.person)).tags }));
// add — только теги, которые вообще можно показывать (не служебные и не про детей); список владельца не в счёт: список человека пишется
// в базу, и по чужому списку его записи пропали бы насовсем
app.post('/api/pictures/hidden', express.json(), async (req, res) => {
    const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x && x.length <= 100) : []);
    const remove = new Set(list(req.body?.remove));
    try {
        const { tags } = await hidden.change(req.person, { add: list(req.body?.add).filter((x) => galleryService.tags.shown(x, { builtin: true })), remove: [...remove] });
        res.json({ tags });
    } catch (e) {
        console.error('[Скрытые теги]', e.message);
        res.status(500).json({ error: 'hidden-failed' });
    }
});
// Есть ли у человека избранное среди открытых ему игр. Те же таблицы, что в GET /api/favorites, но без разбора файлов: нужен только ответ да или нет
const hasFavorites = async (req) => {
    const user = personal.other(req.person);
    const rows = user
        ? await dbService.get().all('SELECT DISTINCT f.game_id AS game FROM user_gallery_favorites f JOIN games g ON g.id = f.game_id AND g.shelved_at = 0 WHERE f.user_id = ?', [user.id])
        : await dbService.get().all('SELECT DISTINCT f.game_id AS game FROM gallery_favorites f JOIN games g ON g.id = f.game_id AND g.shelved_at = 0');
    return gameAccess.only(req.allowed, rows, (r) => r.game).length > 0;
};
// Окно поиска по картинкам открылось — пусть модель слов начинает готовиться, пока человек печатает (galleryText.prepare).
// pass — сколько кадров библиотеки уже разобрано, пока разбор идёт (gallery.js, pictureStatus); analysis — строка «Разбор
// картинок» в «Настройках». peek=1 — только спросить, модель не трогать: она нужна, когда окно открыто, а не при каждом опросе
app.get('/api/pictures/status', async (req, res) => {
    const ready = galleryText.prepare({ start: req.query.peek !== '1' });
    // Заодно поднимаем векторы кадров: первый поиск после запуска или получаса тишины иначе читал их сам (~5 с). Без ожидания ответа
    if (req.query.peek !== '1') pictureGames(req.allowed).then((ids) => galleryService.warmSearch(ids)).catch(() => {});
    // Сколько кадров разобрано — число про всю библиотеку, вместе со скрытыми играми: человеку с ограниченным списком оно не отдаётся
    const pass = req.allowed ? null : galleryService.pictureStatus();
    const analysis = await galleryService.analysisStatus();
    if (req.allowed) delete analysis.frames;
    // tagged=1 — есть ли разобранные игры и избранное у этого человека (кнопка «Что на картинках» в библиотеке, пункты меню): только да или нет и только
    // про его игры. По запросу: опросы хода разбора идут часто, а тут обход игр
    const tagged = req.query.tagged === '1' ? { tagged: await galleryService.anyTagged(await pictureGames(req.allowed)), faved: await hasFavorites(req) } : {};
    res.json({ state: ready.state, ...(ready.total ? { done: ready.done, total: ready.total } : {}), ...(pass ? { pass } : {}), analysis, ...tagged });
});
// «Очередь разбора» в «Настройках» (раздел «Разбор», pictureQueue.js): последние готовые кадры, что в работе и у кого, что дальше,
// игры по порядку. Только владелец: у человека с ограниченным списком это были бы чужие игры. «Не показывать» — как в библиотеке:
// «убирать» — вместо кадра значок (кадр не выбрасываем, иначе числа не сойдутся), «размывать» — кадр с veil; скрытая игра —
// строкой без имени. Миниатюр не делаем: у кадра флаг thumb, нет её — плитка пустая
app.get('/api/pictures/queue', async (req, res) => {
    if (!req.person?.isOwner) return res.status(403).json({ error: 'Только для администратора', reason: 'owner-only' });
    try {
        const q = await galleryService.pictureQueueView();
        if (!q) return res.json({ running: false });
        const mine = await hiddenOf(req);
        const gone = mine.match.size ? await hiddenGames(req) : new Map();
        const files = new Map();
        const shade = async (f) => {
            if (!mine.match.size) return f;
            let hit = gone.get(f.game);
            if (!hit && mine.match.pictures.length) {
                if (!files.has(f.game)) files.set(f.game, await galleryService.filesWithTags(f.game, mine.match.pictures).catch(() => new Map()));
                hit = mine.match.picture(files.get(f.game).get(f.file));
            }
            if (!hit) return f;
            const { game, file, ...rest } = f;
            return mine.mode === 'hide' ? { ...rest, thumb: false, veil: 'gone' } : { ...f, veil: 'blur' };
        };
        const titles = new Map((await dbService.get().all('SELECT id, title FROM games')).map((g) => [g.id, g.title]));
        const named = async (g) => {
            const { id, frames, ...rest } = g;
            const out = gone.has(id) ? { ...rest, hidden: true, ...(mine.mode === 'blur' ? { id } : {}) } : { ...rest, id, name: titles.get(id) || id };
            return frames ? { ...out, frames: await Promise.all(frames.map(shade)) } : out;
        };
        const helperNames = new Map((await helpersService.list().catch(() => [])).map((h) => [h.id, h.name]));
        // У кадра в работе — имя его игры: в работе бывают кадры не текущей игры (векторы на следующей, лица, распознавание), и подпись
        // под лентой и группы окна берут имя отсюда. Скрытая игра — без имени, как в списке
        const withName = async (f) => {
            const out = await shade(f);
            return gone.has(f.game) ? { ...out, hidden: true } : { ...out, name: titles.get(f.game) || f.game };
        };
        res.json({
            running: true, left: q.left, total: q.total, rate: q.rate, eta: q.eta, faces: !!q.faces,
            games: await Promise.all(q.games.map(named)), gamesCount: q.gamesCount,
            finished: await Promise.all(q.finished.map(named)), finishedCount: q.finishedCount,
            work: await Promise.all(q.work.map(withName)), workTotal: q.workTotal, workNow: q.workNow, by: q.by,
            recent: await Promise.all(q.recent.map(shade)), next: await Promise.all(q.next.map(shade)),
            helpers: q.helpers.map((h) => ({ ...h, name: helperNames.get(h.id) || h.name })),
        });
    } catch (e) {
        console.error('[Очередь разбора]', e.message);
        res.status(500).json({ error: 'queue-failed' });
    }
});
// Поиск по репликам сцен во всех играх библиотеки (services/sceneLines.js): q — слова (1–100 знаков), game — только эта
// игра («Ещё N сцен»), limit — сцен в ответе (1–60). Короткий запрос («он») — 400 short: такой нашёл бы полбиблиотеки
// «Без спойлеров» (services/sceneSpoil.js): nospoil=1 — общий выбор, lock=игра,игра — игры, закрытые руками (замок хранится в браузере)
const sceneSpoil = require('./src/services/sceneSpoil.js');
const spoilOf = (req, ids) => sceneSpoil.shutOf(ids, { ...sceneSpoil.fromQuery(req.query, isGameId), person: req.person });
app.get('/api/lines/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q || q.length > 100) return res.status(400).json({ error: 'bad-query' });
    const game = req.query.game === undefined ? '' : String(req.query.game);
    if (req.query.game !== undefined && (typeof req.query.game !== 'string' || !isGameId(game))) return res.status(400).json({ error: 'bad-game' });
    const limit = Math.min(60, Math.max(1, parseInt(req.query.limit, 10) || 24));
    if (!sceneLines.parseQuery(q)) return res.status(400).json({ error: 'short' });
    try {
        const ids = await pictureGames(req.allowed);
        // Найденные и закрытые сцены по «Пути» человека; плитка закрытой сцены в ответ не попадает
        const spoil = await spoilOf(req, game ? ids.filter((x) => x === game) : ids);
        const out = await sceneLines.search(q, { ids, game, limit, shut: spoil.locked.size ? { locked: [...spoil.locked], found: [...spoil.found] } : null });
        if (!out) return res.status(503).json({ error: 'unavailable' });
        res.json(out);
    } catch (e) {
        // Что именно сломалось — в журнал, а не человеку: текст ошибки может содержать пути на диске
        console.error('[Поиск реплик]', e.message);
        res.status(500).json({ error: 'search-failed' });
    }
});
// Все сцены библиотеки (services/libraryScenes.js) — окно «Сцены» без запроса. kind — scenes | dialogue, voice=1 и anim=1 —
// только с голосом и анимацией; per — первых сцен на игру (1–12), game — все сцены этой игры («Ещё N сцен»);
// queue=order | random — очередь для «Смотреть подряд» (порциями, from — с какой сцены) и «Вперемешку». Игры — недавние
// первыми, без полки
app.get('/api/scenes', async (req, res) => {
    const kind = ['scenes', 'dialogue'].includes(req.query.kind) ? req.query.kind : '';
    const game = typeof req.query.game === 'string' ? req.query.game : '';
    if (game && !isGameId(game)) return res.status(400).json({ error: 'bad-game' });
    // tag — теги, которые должны быть, no — которых быть не должно (панель «Теги»), скрытые теги — всегда
    const names = (v) => [].concat(v || []).filter((x) => typeof x === 'string' && x.length <= 100).slice(0, 20);
    const filter = { kind, voice: req.query.voice === '1', anim: req.query.anim === '1', tags: names(req.query.tag), not: names(req.query.no), hide: [] };
    try {
        const mine = await hiddenOf(req);
        filter.hide = mine.hide;
        const gone = mine.match.size ? await hiddenGames(req) : new Map();
        // Порядок «недавние первыми» — по lastPlayed владельца; человеку он выдал бы, во что тот играл. Ему — по дате добавления
        const order = personal.other(req.person) ? 'addedAt DESC' : 'lastPlayed DESC, addedAt DESC';
        // Игры, скрытые по их тегам: при «убирать» их сцен в окне нет. Игру, которую спросили саму (game), человек открыл сам
        let ids = gameAccess.only(req.allowed, (await dbService.get().all(`SELECT id FROM games WHERE shelved_at = 0 ORDER BY ${order}`)).map((g) => g.id).filter(isGameId))
            .filter((id) => mine.mode !== 'hide' || id === game || !gone.has(id));
        // «Без спойлеров»: не найденные человеком сцены начатых игр закрыты — ни в списке, ни в очереди (services/libraryScenes.js)
        filter.shut = await spoilOf(req, game ? ids.filter((id) => id === game) : ids);
        if (req.query.queue === 'order' || req.query.queue === 'random') {
            // Плеер «подряд» показывает сам, без нажатия: закрытое при «размывать» в очередь не идёт, как и при «убирать»
            return res.json(await libraryScenes.queue(ids.filter((id) => !gone.has(id)), { ...filter, hide: [...mine.hide, ...mine.veil], random: req.query.queue === 'random', from: Math.max(0, parseInt(req.query.from, 10) || 0) }));
        }
        const per = Math.min(12, Math.max(1, parseInt(req.query.per, 10) || 4));
        const list = await libraryScenes.list(ids, { ...filter, veil: mine.veil, game, per, evict: !req.allowed });
        // veil в ответе — запись списка человека (её называет плитка), а не имя тега разметчика
        const marked = mine.mode !== 'blur' ? list.games : list.games.map((g) => ({ ...g, rows: g.rows.map((r) => {
            const hit = (g.id !== game && gone.get(g.id)) || (r.veil ? mine.match.picture(r.veil) : '');
            return hit ? { ...r, veil: hit } : r;
        }) }));
        res.json({ ...list, games: await lookPick.dressRows(req.person, marked), hidden: mine.tags });
    } catch (e) {
        // Что именно сломалось — в журнал, а не человеку: текст ошибки может содержать пути на диске
        console.error('[Сцены]', e.message);
        res.status(500).json({ error: 'scenes-failed' });
    }
});
// Добавить можно только файл из оглавления галереи этой игры (gallery.js, resolve). Анимация из кадров — целиком:
// frames (первый — сам file, каждый — тоже из оглавления) и темп fps; у анимаций Drill ещё порядок показа seq и задержки delays
// (animTiming.clean: номера в пределах кадров, мс в границах)
app.put('/api/favorites', async (req, res) => {
    const { game, file, kind, frames, fps, seq, delays } = req.body || {};
    try {
        if (!isGameId(game) || typeof file !== 'string' || !(await galleryService.resolve(game, file))) return res.status(400).json({ error: 'bad-file' });
        let anim = '';
        if (frames !== undefined) {
            const ok = Array.isArray(frames) && frames.length >= 2 && frames.length <= 2000 && frames[0] === file && frames.every((f) => typeof f === 'string')
                && (await Promise.all(frames.map((f) => galleryService.knows(game, f)))).every((known) => known === true);
            const timing = ok ? animTiming.clean(frames.length, seq, delays) : null;
            if (!ok || !timing) return res.status(400).json({ error: 'bad-file' });
            anim = JSON.stringify({ frames, fps: Math.min(60, Math.max(1, Number(fps) || 8)), ...timing });
        }
        // Тот же файл сердечком как одна картинка (первый кадр анимации бывает и в альбоме события) не превращает
        // отмеченную анимацию в один кадр
        // Сердечко — самая сильная отметка вкуса. Пишем её после избранного и ждём (ошибку не показываем, избранное от журнала не
        // зависит): иначе быстрое снятие могло обогнать отметку, и в журнале оставалось сердечко, которого в избранном уже нет
        const user = personal.other(req.person);
        if (user) {
            await dbService.get().run(`INSERT INTO user_gallery_favorites (user_id, game_id, file, kind, at, anim) VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id, game_id, file) DO UPDATE SET kind = excluded.kind, anim = excluded.anim WHERE excluded.anim <> '' OR anim = ''`,
            [user.id, game, file, FAVORITE_KINDS.includes(kind) ? kind : '', Date.now(), anim]);
            await noteTaste(req, game, file, 'heart').catch(() => {});
            return res.json({ success: true });
        }
        await dbService.get().run(`INSERT INTO gallery_favorites (game_id, file, kind, at, anim) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(game_id, file) DO UPDATE SET kind = excluded.kind, anim = excluded.anim WHERE excluded.anim <> '' OR anim = ''`,
        [game, file, FAVORITE_KINDS.includes(kind) ? kind : '', Date.now(), anim]);
        await noteTaste(req, game, file, 'heart').catch(() => {});
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});
app.delete('/api/favorites', async (req, res) => {
    const { game, f } = req.query;
    if (!isGameId(game) || typeof f !== 'string') return res.status(400).json({ error: 'bad-file' });
    try {
        // Сердечко снимают с нового адреса склейки, а запись могла остаться с прежним (GET /api/favorites, moved) — снимаем и её
        const files = [f, ...await galleryService.movedFrom(game, f)];
        const marks = files.map(() => '?').join(', ');
        const user = personal.other(req.person);
        if (user) await dbService.get().run(`DELETE FROM user_gallery_favorites WHERE user_id = ? AND game_id = ? AND file IN (${marks})`, [user.id, game, ...files]);
        else await dbService.get().run(`DELETE FROM gallery_favorites WHERE game_id = ? AND file IN (${marks})`, [game, ...files]);
        await taste.unmark(req.person, game, files, 'heart').catch(() => {});
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});
// Ролик из галереи: файлом, с перемоткой — браузер просит его кусками (Range)
app.get('/api/gallery/:id/video', async (req, res) => {
    try {
        const video = isGameId(req.params.id) && await galleryService.video(req.params.id, req.query.f);
        if (!video) return res.status(404).end();
        res.setHeader('X-Content-Type-Options', 'nosniff');
        // Файл — только из оглавления галереи (gallery.js, resolve): точка в имени папки не повод для 404
        res.sendFile(video.file, { dotfiles: 'allow', headers: { 'Content-Type': video.type, 'Cache-Control': 'private, max-age=86400' } }, (err) => {
            if (err && !res.headersSent) res.status(err.status || 500).end();
        });
    } catch (e) { res.status(500).end(); }
});
// Звуки игры (gallery.js, sounds): список по папкам и сам звук — расшифрованный, с перемоткой (Range), как ролик
app.get('/api/gallery/:id/sounds', async (req, res) => {
    if (!isGameId(req.params.id) || !fs.existsSync(path.join(GAMES_DIR, req.params.id))) return res.status(404).json({ error: 'Игра не найдена' });
    try { res.json(await galleryService.sounds(req.params.id)); } catch (e) { res.status(500).json({ error: e.message }); }
});
// Кто в сценах (gallery.js, cast): ряд имён над «Сценами» и «Диалогами» и кто в каждой плитке. Нет сценариев — {}
// lang — и имена людей так, как их пишет «Кто есть кто» на этом языке (shown: подпись → имя; «リゼ» и «Lise» — «Лиза»; who: подпись → ключ
// человека, по нему чипы ряда склеиваются, а не по одинаковому имени): только из готового
// прохода по игре и не дольше CAST_NAMES_MS — ряд не ждёт разбора игры, без имён он остаётся подписями игры
const CAST_NAMES_MS = 1500;
app.get('/api/gallery/:id/cast', async (req, res) => {
    if (!isGameId(req.params.id) || !fs.existsSync(path.join(GAMES_DIR, req.params.id))) return res.status(404).json({ error: 'Игра не найдена' });
    try {
        const table = await galleryService.cast(req.params.id);
        if (!table) return res.json({});
        const lang = ['ru', 'en', 'de'].includes(req.query.lang) ? req.query.lang : '';
        let shown = null;
        const who = {};
        if (lang) {
            const labels = [table.scenes, table.dialogue].filter(Boolean).flatMap((x) => [...(x.names || []), ...(x.lead || [])].map(([n]) => n).concat(...Object.values(x.w || {})));
            let timer;
            shown = await Promise.race([peopleService.castShown(req.params.id, lang, labels, who).catch(() => null), new Promise((done) => { timer = setTimeout(() => done(null), CAST_NAMES_MS); })]);
            clearTimeout(timer);
        }
        // who — отдельно от shown: у игры без переведённых имён shown пуст, а подпись → человек нужна всё равно
        res.json({ scenes: table.scenes, dialogue: table.dialogue, ...(shown && Object.keys(shown).length ? { shown } : {}), ...(Object.keys(who).length ? { who } : {}) });
    } catch (e) { res.status(500).json({ error: e.message }); }
});
// Человеческие названия сцен (services/sceneTitles.js): что уже названо на языке человека и идёт ли проход; сколько осталось и
// почём; назвать — кнопка владельца с ценой (POST людям закрыт, utils/access.js). limit — первые столько (проверка на выборке)
const titleLang = (v) => (['ru', 'en', 'de'].includes(v) ? v : 'en');
const galleryGame = (req, res) => {
    if (isGameId(req.params.id) && fs.existsSync(path.join(GAMES_DIR, req.params.id))) return true;
    res.status(404).json({ error: 'Игра не найдена' });
    return false;
};
app.get('/api/gallery/:id/titles', async (req, res) => {
    if (!galleryGame(req, res)) return;
    try { res.json(await sceneTitles.state(req.params.id, titleLang(req.query.lang))); } catch (e) { console.error('[Названия сцен]', e.message); res.status(500).json({ error: 'titles-failed' }); }
});
app.get('/api/gallery/:id/titles/estimate', async (req, res) => {
    if (!galleryGame(req, res)) return;
    try { res.json(await sceneTitles.estimate(req.params.id, titleLang(req.query.lang))); } catch (e) { console.error('[Названия сцен]', e.message); res.status(500).json({ error: 'titles-failed' }); }
});
app.post('/api/gallery/:id/titles', async (req, res) => {
    if (!galleryGame(req, res)) return;
    const limit = Number.isInteger(req.body?.limit) && req.body.limit > 0 ? Math.min(req.body.limit, 5000) : 0;
    try { res.json(await sceneTitles.start(req.params.id, titleLang(req.body?.lang), { limit })); } catch (e) {
        if (!e.status) console.error('[Названия сцен]', e.message);
        res.status(e.status || 500).json({ error: e.status ? e.message : 'titles-failed', reason: e.reason });
    }
});
// «Как открыть сцену» (services/sceneUnlock.js): ev — событие альбома (m<карта>e<событие>p<страница> или ce<N>); сейчас — из
// сейва того, кто спрашивает. Не разобрать — { sure: false }. У места сцены и мест условий — id карты и seen: был ли там спросивший
// (по его «Пути», за все прохождения) — под замком «Без спойлеров» окно не называет места, где он не был. lang — места и условия
// словами «Кто есть кто» на этом языке (people.unlockShown: то же место, что в «Где её встретить»); без него — как в игре
app.get('/api/gallery/:id/unlock', async (req, res) => {
    if (!galleryGame(req, res)) return;
    const ev = typeof req.query.ev === 'string' && /^(?:m\d{1,4}e\d{1,5}(?:p\d{1,3})?|ce\d{1,5})$/.test(req.query.ev) ? req.query.ev : '';
    if (!ev) return res.status(400).json({ error: 'bad-ev' });
    res.setHeader('Cache-Control', 'no-store');
    try {
        const answer = await sceneUnlock.unlock(req.params.id, ev, req.person);
        // Не уверен, но место известно (at) — идёт тем же путём: seen и перевод места
        if (!answer?.sure && !answer?.at) return res.json(answer);
        const j = personStores.storesFor(req.person).journal;
        const entries = await (j.seenEntries ? j.seenEntries(req.params.id) : j.list(req.params.id)).catch(() => []);
        res.json(await peopleService.unlockShown(req.params.id, sceneUnlock.withSeen(answer, sceneUnlock.seenMaps(entries)), String(req.query.lang || '')));
    } catch (e) { console.error('[Как открыть]', e.message); res.json({ sure: false }); }
});
// Выбор вида героини (services/lookPick.js): { look: 'v6:3' } — одна настройка или несколько через запятую, остальные как были;
// { look: null } — забыть выбор (снова вид из сохранения или начало игры). Незнакомое пропускаем. → { looks } — как в оглавлении
app.put('/api/gallery/:id/look', async (req, res) => {
    if (!galleryGame(req, res)) return;
    const look = req.body?.look;
    if (look !== null && (typeof look !== 'string' || look.length > 200)) return res.status(400).json({ error: 'bad-look' });
    try { res.json({ looks: await lookPick.pick(req.params.id, req.person, look) }); } catch (e) {
        console.error('[Внешность]', e.message);
        res.status(500).json({ error: 'look-failed' });
    }
});
// Сцена для плеера галереи (gallery.js, scene): картинки альбома, реплики, звук и паузы по порядку. Реплики — в переводе
// Mimikin, если игра переводится. n — только целое число из цифр; пусто, дробь, массив и прочее — номер -1, сцены нет
app.get('/api/gallery/:id/scene', async (req, res) => {
    if (!isGameId(req.params.id) || !fs.existsSync(path.join(GAMES_DIR, req.params.id))) return res.status(404).json({ error: 'Игра не найдена' });
    try {
        const mt = await translateService.langOf(req.params.id);
        // Язык реплик: lang — выбранный человеком, ui — язык интерфейса; клиент без них (старая страница) получает как раньше
        const want = sceneLangs.codes(req.query.lang);
        const ui = sceneLangs.codes(req.query.ui)[0] || '';
        let known = [];
        if (want.length || ui) {
            try { known = JSON.parse((await dbService.get().get("SELECT value FROM settings WHERE key = 'known_langs'"))?.value || '[]').filter((x) => typeof x === 'string'); } catch (e) { known = []; }
        }
        // «Без спойлеров»: у выбора — номера вариантов, которых этот человек в игре не выбирал (его «Путь», не чужой); замки ставит
        // сама сцена по оригинальным текстам, до перевода
        const asked = req.query.nospoil === '1' ? await personStores.storesFor(req.person).journal.choices(req.params.id).catch(() => []) : null;
        // «Открыть сцену» у строки «Кто есть кто»: line — где реплика в игре («m5e1:4»), at — номер, что посчитало окно. Сцена встанет
        // на саму реплику (ответ at), а не на счёт окна: тот не видит «……» и выборов
        const ref = typeof req.query.line === 'string' ? /^(m\d{1,4}e\d{1,5}|ce\d{1,5}):(\d{1,5})$/.exec(req.query.line) : null;
        const line = ref ? await peopleService.lineKey(req.params.id, ref[1], Number(ref[2])).catch(() => '') : '';
        const near = typeof req.query.at === 'string' && /^\d{1,9}$/.test(req.query.at) ? Number(req.query.at) : 0;
        // Длинная ветка выбора — отдельным ответом: part — её номер в сцене, build — сборка галереи, которую плеер открыл (gallery.scene
        // сверяет оба со своими: в имя файла из запроса не идёт ничего, кроме числа)
        const part = req.query.part === undefined ? 0 : typeof req.query.part === 'string' && /^\d{1,4}$/.test(req.query.part) ? Number(req.query.part) || -1 : -1;
        // Вид героини: look — какой попросили («v6:3»), чего в нём нет — как у человека сейчас; f — кадр, на котором открыть (любого вида)
        const look = await lookPick.forScene(req.params.id, req.person, req.query.look);
        const frame = typeof req.query.f === 'string' && req.query.f.length <= 1000 ? req.query.f : '';
        const scene = await galleryService.scene(req.params.id, String(req.query.key || ''), mt ? (strings) => translateService.lookup(req.params.id, strings) : null,
            { want, ui, known, mt, client: !!(want.length || ui), n: req.query.n === undefined ? 0 : typeof req.query.n === 'string' && /^\d{1,4}$/.test(req.query.n) ? Number(req.query.n) : -1, ...(asked ? { asked } : {}), ...(line ? { line, near } : {}), ...(part ? { part, build: req.query.build } : {}), ...(look === null ? {} : { look, ...(frame ? { frame } : {}) }) });
        if (!scene) return res.status(404).json({ error: 'Сцены нет' });
        res.json(scene);
    } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/gallery/:id/audio', async (req, res) => {
    try {
        const sound = isGameId(req.params.id) && await galleryService.sound(req.params.id, req.query.f);
        if (!sound) return res.status(404).end();
        res.setHeader('X-Content-Type-Options', 'nosniff');
        const headers = { 'Content-Type': sound.type, 'Cache-Control': 'private, max-age=86400' };
        if (sound.file) {
            return res.sendFile(sound.file, { dotfiles: 'allow', headers }, (err) => {
                if (err && !res.headersSent) res.status(err.status || 500).end();
            });
        }
        // Зашифрованное читаем с диска только нужным куском: Range разбираем сами (один диапазон — как просит <audio>)
        const size = sound.size;
        res.set(headers);
        res.setHeader('Accept-Ranges', 'bytes');
        const send = (start, end) => {
            res.setHeader('Content-Length', end - start + 1);
            const stream = sound.read(start, end);
            stream.on('error', () => res.destroy());
            res.on('close', () => stream.destroy());
            stream.pipe(res);
        };
        const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
        if (!m || (!m[1] && !m[2])) return size ? send(0, size - 1) : res.status(200).end();
        const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
        const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
        if (start >= size || start > end) { res.setHeader('Content-Range', `bytes */${size}`); return res.status(416).end(); }
        res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
        res.status(206);
        send(start, end);
    } catch (e) { res.status(500).end(); }
});
// Файлы набора Spine (атлас, скелет, страницы) для проигрывателя галереи — только перечисленные в оглавлении (gallery.js, spineFile)
app.get('/api/gallery/:id/spine', async (req, res) => {
    try {
        const spine = isGameId(req.params.id) && await galleryService.spineFile(req.params.id, req.query.f);
        if (!spine) return res.status(404).end();
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.sendFile(spine.file, { dotfiles: 'allow', headers: { 'Content-Type': spine.type, 'Cache-Control': 'private, max-age=86400' } }, (err) => {
            if (err && !res.headersSent) res.status(err.status || 500).end();
        });
    } catch (e) { res.status(500).end(); }
});
// Обложка плитки набора Spine / модели Live2D (gallery.js, rigCoverPut): сервер их не рисует, кадр присылает браузер,
// который их открыл. Тело — сам JPEG; первая присланная остаётся (приборы не спорят), чужой ключ и не-JPEG отвергаются
app.put('/api/gallery/:id/rig-cover', express.raw({ type: () => true, limit: '256kb' }), async (req, res) => {
    try {
        if (!isGameId(req.params.id)) return res.status(404).end();
        const body = Buffer.isBuffer(req.body) ? req.body : null;
        if (!body || body.length < 4 || body[0] !== 0xff || body[1] !== 0xd8 || body[2] !== 0xff) return res.status(400).end();
        const done = await galleryService.rigCoverPut(req.params.id, String(req.query.key || ''), body);
        res.status(done === 'bad-key' ? 404 : 204).end();
    } catch (e) { res.status(500).end(); }
});
// Слишком большое тело express.raw отвергает ошибкой, а не ответом: превращаем её в 413
app.use('/api/gallery/:id/rig-cover', (err, req, res, next) => {
    if (err && err.type === 'entity.too.large') return res.status(413).end();
    next(err);
});
app.get('/api/gallery/:id/rig-cover', async (req, res) => {
    try {
        const file = isGameId(req.params.id) && await galleryService.rigCover(req.params.id, String(req.query.key || ''));
        if (!file) return res.status(404).end();
        res.setHeader('Content-Type', 'image/jpeg');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        // Сутки, а не неделя: почти пустую обложку сервер заменяет полной, а адрес у неё тот же
        res.setHeader('Cache-Control', 'private, max-age=86400');
        res.sendFile(file);
    } catch (e) { res.status(500).end(); }
});
app.get('/api/errors', async (req, res) => {
    try { res.json({ games: await gameErrors.list() }); } catch (e) { res.status(500).json({ error: e.message }); }
});
app.delete('/api/errors/:id', async (req, res) => {
    await gameErrors.clear(req.params.id).catch(() => {});
    res.json({ success: true });
});

// ============================================================================
// [6] РАЗДАЧА СТАТИКИ И ПРОКСИ ИГР (ЯДРО ПЛАТФОРМЫ)
// ============================================================================

// Раздача фронтенда (React сборка в папке public)
app.use(siteFiles(path.join(__dirname, 'public')));

// Игры — на своём адресе (routes/play.js): порт GAME_PORT, по умолчанию 8081. GAME_ISOLATION=off —
// по-старому, на адресе библиотеки (на случай, если на каком-то устройстве игры в рамке не пойдут)
const GAME_PORT = String(process.env.GAME_PORT || '8081').trim();
const ISOLATED = process.env.GAME_ISOLATION !== 'off';
// Полный адрес сервера игр, если он не «тот же хост, другой порт»: за прокси с HTTPS у игр своё имя или свой порт с TLS
const GAME_ORIGIN = parseGameOrigin(process.env.GAME_ORIGIN);

// Старт игры: адрес для страницы. В рамке — сервер игр с ключом этой игры, по-старому — папка игры.
// check — куда страница спросит сервер игр, прежде чем открыть рамку (routes/play.js, /ready)
app.post('/api/play/:id', async (req, res) => {
    const id = req.params.id;
    if (!isGameId(id) || !(await fsp.stat(path.join(GAMES_DIR, id)).then((st) => st.isDirectory(), () => false))) {
        return res.status(404).json({ error: 'Игра не найдена' });
    }
    // Игра на RPG Maker XP / VX / VX Ace (routes/rgssPlay.js): без отдельного адреса игр, без ядра или больше предела — понятный
    // отказ до запуска, а не чёрная рамка. Размер rgssPlay считает по файлам папки, а не берёт из базы: база отстаёт, когда
    // папку докладывают руками
    const why = await rgssPlay.playCheck(id, { isolated: ISOLATED });
    if (why) return res.status(409).json(why);
    if (!ISOLATED) return res.json({ mode: 'page', path: `/${encodeURIComponent(id)}/` });
    // Владельцу — один адрес на игру, человеку — свой (routes/play.js, personKey): доступ к нему сервер игр проверяет на каждом файле
    const rev = await revOf(id);
    const key = req.person.isOwner ? gameKey(dbService.getSessionToken(), id, rev) : personKey(dbService.getSessionToken(), req.person.id, id, rev);
    // session — ключ записи для этого входа (routes/play.js, sessionKey): страница добавляет его к адресу игры как ?s=
    res.json({ mode: 'frame', port: GAME_PORT, origin: GAME_ORIGIN, path: `/g/${key}/${encodeURIComponent(id)}/`, check: `/ready/${key}/${encodeURIComponent(id)}`, session: sessionKey(dbService.getSessionToken(), req.person.sid, id) });
});

// Проигрыватели Spine и Live2D из самой игры (routes/rigFrame.js, services/spineRuntime.js, services/live2dRuntime.js): где рамка и что ей
// грузить из папки игры. Своих проигрывателей у библиотеки нет (лицензии) — анимацию играет проигрыватель игры, на адресе игр. Ключ к
// файлам — тот же, что выдаёт запуск (владельцу gameKey, человеку personKey), доступ к игре проверяет utils/access.js, как у всей
// галереи. Проигрыватель ищется здесь, а не при сборке оглавления: так ни одна галерея не пересобирается. runtime: null — в игре его нет.
// spare — запасной из загруженного владельцем (services/rigLibs.js): его берут, если своего нет или он не открылся. Нет обоих —
// галерея покажет кадр. lib — откуда рамка берёт загруженное, tex — ужатые листы текстур Live2D (оба — по ключу игры)
// Без отдельного адреса игр (GAME_ISOLATION=off) рамки нет: она стояла бы на адресе библиотеки, и код игры получил бы её вход и
// API уже от открытой галереи (фоновые обложки — даже без открытого альбома), а не только от запуска игры. Галерея покажет кадр
app.get('/api/gallery/:id/rig-frame', async (req, res) => {
    if (!galleryGame(req, res)) return;
    res.setHeader('Cache-Control', 'no-store');
    if (!ISOLATED) return res.json({ mode: 'page', runtime: null, why: 'isolation' });
    try {
        const id = req.params.id;
        const live2d = req.query.kind === 'live2d';
        const root = await galleryService.contentRoot(id);
        const index = root ? await galleryService.cached(id).catch(() => null) : null;
        const rev = await revOf(id);
        let runtime = null, spare = null;
        if (live2d) {
            // Ядро игры должно читать самую новую модель её альбомов
            const need = Math.max(0, ...(index?.albums || []).filter((a) => a.live2d).map((a) => Number(a.live2d.moc) || 0));
            runtime = root ? await live2dRuntime.runtimeFor(`${id}\n${rev}`, root, need) : null;
            spare = root ? await rigLibs.spareLive2D(root, need).catch(() => null) : null;
        } else {
            const versions = (index?.albums || []).filter((a) => a.spine).map((a) => String(a.spine.version || ''));
            runtime = root ? await spineRuntime.runtimeFor(`${id}\n${rev}`, root, versions) : null;
            spare = root ? await rigLibs.spareSpine(root, versions).catch(() => null) : null;
        }
        const page = `/rig/${live2d ? 'live2d' : 'spine'}.html?v=${await rigVersion()}`;
        // Пути наборов в оглавлении — от папки с img/ (у части игр это www)
        const sub = root ? path.relative(path.join(GAMES_DIR, id), root).split(path.sep).filter(Boolean).map(encodeURIComponent).join('/') : '';
        const dir = `${encodeURIComponent(id)}/${sub ? `${sub}/` : ''}`;
        const key = req.person.isOwner ? gameKey(dbService.getSessionToken(), id, rev) : personKey(dbService.getSessionToken(), req.person.id, id, rev);
        res.json({
            mode: 'frame', port: GAME_PORT, origin: GAME_ORIGIN, check: `/ready/${key}/${encodeURIComponent(id)}`, base: `/g/${key}/${dir}`, page, runtime, spare,
            lib: `/rig/lib/${key}/${encodeURIComponent(id)}/`, tex: `/rig/tex/${key}/${encodeURIComponent(id)}/`,
        });
    } catch (e) { res.status(500).json({ error: 'rig-failed' }); }
});

// Свои проигрыватели владельца (Настройки → «Разбор» → «Spine и Live2D», services/rigLibs.js): список, загрузка, удаление. Только
// владелец (utils/access.js: маршрута нет в списке человека). Содержимое файла библиотека не отдаёт и не исполняет — только сведения
// о нём; сам файл получает рамка на сервере игр (/rig/lib). isolated — без отдельного адреса игр рамок нет, загруженное не сыграет
const rigLibsAnswer = async () => ({ libs: await rigLibs.list(), isolated: ISOLATED, max: rigLibs.COUNT_MAX, size: rigLibs.SIZE_MAX });
app.get('/api/rig-libs', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try { res.json(await rigLibsAnswer()); } catch (e) { res.status(500).json({ error: 'rig-libs-failed' }); }
});
app.post('/api/rig-libs', express.raw({ type: () => true, limit: rigLibs.SIZE_MAX }), async (req, res) => {
    try {
        const lib = await rigLibs.add(String(req.query.name || ''), Buffer.isBuffer(req.body) ? req.body : null);
        res.json({ lib, ...(await rigLibsAnswer()) });
    } catch (e) {
        if (e.reason) return res.status(e.reason === 'too-big' ? 413 : 400).json({ error: e.reason, reason: e.reason });
        res.status(500).json({ error: 'rig-libs-failed' });
    }
});
// Слишком большое тело express.raw отвергает ошибкой, а не ответом: превращаем её в 413 с причиной
app.use('/api/rig-libs', (err, req, res, next) => {
    if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'too-big', reason: 'too-big' });
    next(err);
});
app.delete('/api/rig-libs/:sha', async (req, res) => {
    try {
        if (!(await rigLibs.remove(req.params.sha))) return res.status(404).json({ error: 'not-found' });
        res.json(await rigLibsAnswer());
    } catch (e) { res.status(500).json({ error: 'rig-libs-failed' }); }
});

// Игра остановилась или не открылась у человека (GameFrame, launchGame): владельцу — тост и строка в Telegram (services/gameTrouble.js).
// Игру человек должен иметь: чужой закрытой игры он не откроет и жаловаться на неё не может
app.post('/api/play/:id/trouble', async (req, res) => {
    const id = req.params.id;
    if (!isGameId(id) || !(await gameAccess.may(req.person, id))) return res.status(404).json({ error: 'Игра не найдена' });
    const row = await dbService.get().get('SELECT id, title, link, meta_locked FROM games WHERE id = ?', [id]).catch(() => null);
    const out = await gameTrouble.report(req.person, id, req.body || {}, req.get('user-agent') || '', row ? shownTitle(row).title : id);
    res.status(out.error ? 400 : 200).json(out);
});

// Картинки из папок — обложки и снимки (_media/…, старые обложки в папке игры). Остальное из папок
// игр адрес библиотеки не отдаёт: код игры здесь не должен запускаться. Старая ссылка на игру
// (закладка) — в библиотеку, она откроет игру сама
const IMAGE_FILE = /\.(png|jpe?g|webp|gif|avif|bmp)$/i;
// Корзина, прежние версии, «Входящие» и недогруженные архивы: в них лежат целые игры и чужие загрузки. Экраны человека
// картинок оттуда не берут — обложки и снимки (в том числе у игры на полке, её обложку «На полку» копирует в _media) лежат в
// _media и папках игр, — поэтому не владельцу этот путь закрыт. Имена и по умолчанию, и из .env: их можно переставить
const OWNER_ONLY_DIRS = [...new Set([TRASH_DIR, OLD_DIR, INBOX_DIR, BACKUPS_DIR, EXTRACT_TMP, ...['_trash', '_old', '_inbox', '_backups', '_tmp_uploads'].map((n) => path.join(GAMES_DIR, n))].map((d) => path.resolve(d)))];
// Какую игру называет путь — по нормализованному, как его увидит диск: «/x/../Игра/a.png» и «/_media/Игра/…» называют ту же игру,
// хотя первый сегмент сырого пути другой
const gameOfPath = (rel) => {
    const parts = path.relative(GAMES_DIR, path.resolve(GAMES_DIR, rel)).split(path.sep);
    return parts[0] === '_media' ? parts[1] : parts[0];
};
app.get('*', requireAuth, async (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path === '/') return next();
    const rel = relFrom(req.path);
    if (rel === null) return sendErrorPage(req, res, 400, 'address');
    const first = rel.split('/')[0];
    // Игра, которой у человека нет, отвечает как несуществующая: ни файла, ни миниатюры, ни перехода в библиотеку
    const allowed = await gameAccess.allowedIds(req.person);
    const closed = !!allowed && !allowed.has(gameOfPath(rel));
    // Файлы игры отдаём, только если путь — внутри папки самой игры: без «..» и с первым сегментом, который есть папка игры.
    // Иначе в режиме без отдельного сервера игр отдавалось бы всё в GAMES_DIR (library.db, сейвы). Обложки из _media и
    // остальное идёт дальше, на проверку картинок
    const inGame = !closed && !rel.split(/[\\/]/).includes('..') && isGameId(first)
        // stat без исключений: любая ошибка (слишком длинное имя, нет прав) — «не папка игры», а не падение сервера
        && await fsp.stat(path.join(GAMES_DIR, first)).then((st) => st.isDirectory(), () => false);
    if (!ISOLATED && inGame) {
        // Перевод включён — rpg-fixes переносит длинные строки (как и на сервере игр)
        const tl = await translateService.langOf(first).catch(() => '');
        return serveGameFile(req, res, next, { rel, prefix: '', inject: { id: first, saves: '/api/saves', errors: '/api/errors', ...(tl ? { tl } : {}), ...(req.person && !req.person.isOwner ? { who: req.person.id } : {}) } });
    }
    if (IMAGE_FILE.test(rel)) {
        const file = path.resolve(GAMES_DIR, rel);
        if (!file.startsWith(path.resolve(GAMES_DIR) + path.sep)) return res.status(403).end();
        // Сейвы лежат внутри GAMES_DIR, а «/любая/../_saves/…png» после resolve указывает на них: снимки сейвов и моменты
        // отдаёт только /api/saves (по входу и по своей игре)
        const saves = path.resolve(SAVES_DIR);
        if (file === saves || file.startsWith(saves + path.sep)) return res.status(403).end();
        if (!req.person.isOwner && OWNER_ONLY_DIRS.some((dir) => file === dir || file.startsWith(dir + path.sep))) return res.status(403).end();
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (closed) return res.status(404).end();
        // ?w=360 или 720 — уменьшенная копия (utils/thumbs.js): карточкам на телефоне хватает её.
        // Копии ещё нет (делается в фоне) или не вышло (не картинка, нет ffmpeg) — отдаём исходную, не ожидая
        if (req.query.w) {
            const small = await readyThumbnail(file, req.query.w, path.join(GAMES_DIR, '_media', '.thumbs')).catch(() => null);
            if (small) {
                res.setHeader('Cache-Control', 'private, max-age=604800');
                return res.sendFile(small, { cacheControl: false });
            }
        }
        return res.sendFile(file, (err) => { if (err && !res.headersSent) res.status(404).end(); });
    }
    if (!closed && isGameId(first) && fs.existsSync(path.join(GAMES_DIR, first))) return res.redirect(`/?play=${encodeURIComponent(first)}`);
    next();
});

// Последним: ошибка, дошедшая до конца цепочки, — ответ 500 (или свой 4xx), процесс живёт
app.use(errorTail);


// ============================================================================
// [7] ЗАПУСК СЕРВЕРА И ФАЙЛОВЫЙ ВОТЧЕР
// ============================================================================

if (require.main === module) {
    keepAlive();
    // Журнал сервера — в файл рядом с базой: после перезапуска «О программе» покажет, чем кончился прошлый запуск
    serverLog.persist(GAMES_DIR);
    // Всё, что читает базу до запуска служб. Сбой в любом из этих шагов — та же беда: порт ещё не открыт, и человек
    // видел бы «сайт недоступен». Повреждённая не целиком база, например, открывается и падает только на первом SELECT
    const openLibrary = async () => {
        await dbService.init(GAMES_DIR);
        // Пауза очереди поиска — до первого запуска воркера (импорт и синхронизация его зовут сразу)
        await scraperService.loadPaused().catch(() => {});
        // Ключи, вписанные в «Настройках»: ScraperAPI, бот Telegram, пароль копий (.env главнее)
        await loadSecrets(dbService.get());
        await loadOptions(dbService.get());
        
        await gameErrors.init();
        // Первичная синхронизация базы при старте
        await dbService.syncDatabase();
        // Сейвы, которые лежат под прежними, «исправленными» именами папок, — к своим играм
        const ids = (await dbService.get().all('SELECT id FROM games')).map((r) => r.id);
        await createSavesRouter.store.migrate(ids).catch((e) => console.error('[Saves]', e.message));
    };
    openLibrary().then(async () => {
        startCleanups();
        // Пароль, сброшенный из консоли (scripts/reset-password.js): ключ сессии и счётчик попыток входа живут здесь, в памяти
        const followAccount = () => dbService.followAccount().then((changed) => { if (changed) forgetLoginAttempts(); }).catch(() => {});
        followAccount();
        setInterval(followAccount, 5000).unref();
        // Загрузки, чья распаковка оборвалась перезапуском, — доделать
        uploadService.recover().catch((e) => console.error('[Upload]', e.message));
        // «Входящие»: архивы, положенные в папку (JDownloader и т. п.), — в библиотеку сами
        // «Загрузить» у игры из библиотеки — скачанный архив встаёт её обновлением
        inboxService.setDependencies({ dir: INBOX_DIR, uploads: uploadService, targetOf: (name) => myjdService.targetFor(name), volumesOf: (name) => myjdService.volumesOf(name) });
        inboxService.start();
        startNearby();
        // Seedbox: готовые архивы с удалённого сервера — во «Входящие» (если настроен в «Настройках»)
        // Места на диске нет — архив ждёт на seedbox или у второй установки, а не качается до конца диска
        const forced = (name) => myjdService.forced(name);
        seedboxService.setDependencies({ dir: INBOX_DIR, uploads: uploadService, forced });
        seedboxService.start();
        relayService.setDependencies({ dir: INBOX_DIR, db: dbService, uploads: uploadService, forced });
        relayService.start();
        // Оглавления галерей строятся в своём процессе: большая игра держала бы весь сервер десятки секунд. GALLERY_BUILD_CHILD=0 —
        // как раньше, в процессе сервера (откат). Только здесь: тесты, что подключают server.js, процесс сборки не запускают
        if (process.env.GALLERY_BUILD_CHILD !== '0') galleryService.useBuildProcess({ heapMb: Number(process.env.GALLERY_BUILD_HEAP_MB) || 2048 });
        // Галереи и разбор кадров для поиска по картинкам — через пару минут, когда сервер поднялся
        setTimeout(() => {
            startPictures().catch((e) => console.warn('[Галерея] разбор картинок:', e.message));
            // «Отозвать и пересчитать», прерванный перезапуском: ответы помощника снимаются до конца
            helpersAdmin.resume().catch((e) => console.warn('[Помощники] отзыв ответов не доделан:', e.message));
        }, 2 * 60 * 1000);
        // «Кто есть кто» — заранее (people.js, warmUp), когда галереи уже начали собираться: первое открытие карточки после обновления
        // не ждёт прохода по игре. Недавние игры первыми. Лента и сцены всей библиотеки для окна «Галерея» — тоже: на ноутбуке
        // владельца первое открытие после обновления ждало ~25 с (лента: пары картинок сайтов) и ~9 с (сцены), дальше — доли секунды.
        // Лента греется отдельно (feedTimer ниже), «Кто есть кто» по всей библиотеке идёт минутами. PEOPLE_WARM=0 — не прогревать
        // (автотесты интерфейса)
        const peopleWarmOn = process.env.PEOPLE_WARM !== '0';
        let peopleWarming = false;
        const warmPeople = async () => {
            peopleWarming = true;
            try {
            const rows = await dbService.get().all('SELECT id FROM games WHERE shelved_at = 0 ORDER BY lastPlayed DESC, addedAt DESC');
            const ids = rows.map((r) => r.id).filter(isGameId);
            await peopleService.warmUp(ids);
            await libraryScenes.list(ids, { per: 4, evict: false });
            // Строгий отбор — последним; игра за игрой, чтобы не занять процесс
            for (const id of ids) { await strictFrames.of(id).catch(() => null); await new Promise((r) => setImmediate(r)); }
            } finally { peopleWarming = false; }
        };
        // Число людей каждой игры для вкладки «Кто есть кто» (people.js, backfillCounts): сразу после прогрева (иначе обе работы делили бы
        // одни и те же игры) и потом раз в десять минут (новые игры), пока прогрев не идёт; игру за игрой с паузой. Тот же выключатель
        const countTimers = peopleWarmOn ? [
            setInterval(() => { if (!peopleWarming) peopleService.backfillCounts().catch(() => {}); }, 10 * 60 * 1000),
        ] : [];
        countTimers.forEach((x) => x.unref());
        // Лента — отдельно и сразу (через ~10 с после запуска), не в хвосте пятиминутного прогрева: пока она холодная, первое открытие
        // «Галереи» после каждой выкладки — 9–14 с. Прогрев отдаёт цикл между играми
        const feedTimer = peopleWarmOn ? setTimeout(async () => {
            try {
                const rows = await dbService.get().all('SELECT id FROM games WHERE shelved_at = 0 ORDER BY lastPlayed DESC, addedAt DESC');
                const ids = rows.map((r) => r.id).filter(isGameId);
                await galleryService.warmFeed(ids);
                // Один расчёт, как в маршруте ленты (без скрытого и тегов), ответ выбрасываем: так прогреваются размеры кадров и сцены
                // игр, которых иначе первый человек ждал бы ~1 с после каждой выкладки
                const games = await galleryService.feedGames(ids);
                await withScenes(games.flatMap((g) => g.frames.map((f) => ({ ...f, game: g.id }))));
            } catch (e) { console.warn('[Галерея] прогрев ленты:', e.message); }
        }, 10 * 1000) : null;
        // Лёгкие копии обложек CG заранее (gallery.js, prepViews): через 15 минут после запуска, потом раз в 6 часов; сам проход идёт,
        // только когда людей нет и машина не занята. Игры — как у прогрева ленты. VIEW_PREP=0 — не делать (автотесты интерфейса)
        const viewPrep = async () => {
            const rows = await dbService.get().all('SELECT id FROM games WHERE shelved_at = 0 ORDER BY lastPlayed DESC, addedAt DESC');
            // Стопки похожих плиток — до копий: на всю библиотеку это минуты, а копии идут до часа
            const near = await galleryService.nearPass(rows.map((r) => r.id).filter(isGameId));
            if (near) console.log(`[Галерея] стопки похожих: посчитано игр ${near}`);
            const made = await galleryService.prepViews(rows.map((r) => r.id).filter(isGameId));
            if (made) console.log(`[Галерея] копии заранее: ${made}`);
        };
        const viewTimers = process.env.VIEW_PREP !== '0' ? [
            setTimeout(() => viewPrep().catch((e) => console.warn('[Галерея] копии заранее:', e.message)), 15 * 60 * 1000),
            setInterval(() => viewPrep().catch((e) => console.warn('[Галерея] копии заранее:', e.message)), 6 * 60 * 60 * 1000),
        ] : [];
        viewTimers.forEach((x) => x.unref());
        // Ничьи картинки галерей (services/galleryStale.js): раз в сутки — срок помнит журнал задач, выкладка его не сбивает; сам проход ждёт, когда
        // людей нет. Первый — через полтора часа после запуска, за копиями обложек. VIEW_PREP=0 — тоже не делать
        if (process.env.VIEW_PREP !== '0') {
            const staleTick = jobs.wrap('pics', async () => {
                const rows = await dbService.get().all('SELECT id FROM games WHERE ready = 1 AND shelved_at = 0');
                return galleryService.sweepStale(rows.map((r) => r.id).filter(isGameId));
            }, { every: 24 * 60 * 60 * 1000, first: 90 * 60 * 1000, quiet: true, sum: (r) => (r?.removed ? { removed: r.removed } : null) });
            const sweepPics = () => staleTick().catch((e) => console.warn('[Галерея] ничьи картинки:', e.message));
            setTimeout(sweepPics, 90 * 60 * 1000).unref();
            setInterval(sweepPics, 24 * 60 * 60 * 1000).unref();
        }
        const warmTimer = peopleWarmOn ? setTimeout(() => {
            warmPeople().catch((e) => console.warn('[Кто есть кто] прогрев:', e.message))
                .then(() => peopleService.backfillCounts()).catch((e) => console.warn('[Кто есть кто] подсчёт людей:', e.message));
        }, 5 * 60 * 1000) : null;

        // Запуск HTTP и WebSocket сервера
        const PORT = process.env.PORT || 3000;
        const srv = server.listen(PORT, () => {
            console.log(`🚀 RPG API: Сервер запущен на порту ${PORT}`);
        });
        
        // Отключаем таймауты для поддержки долгих загрузок больших архивов
        srv.timeout = 0; srv.requestTimeout = 0; srv.keepAliveTimeout = 0;
        startStun();
        // Журнал остановок: поток занят дольше секунды — строка «[Медленно] сервер стоял N мс, идёт: …» (utils/stallLog.js)
        watchStalls({
            over: Number(process.env.STALL_LOG_MS) || 1000,
            describe: (from) => [...galleryService.busyNow(from), ...(galleryService.feedWarming ? ['прогрев ленты'] : []), ...(peopleWarming ? ['прогрев «Кто есть кто»'] : []),
                ...(galleryService.viewsBusy() ? ['копии заранее'] : [])],
        });
        // Ядро RGSS сверяем сразу, фоном (распаковка и sha256 54 МБ — около секунды): первая загрузка и первый запуск игры XP / VX /
        // VX Ace ждут этот же промис, а не считают заново. Не прошло — строка в журнале, отказ — при загрузке и запуске.
        // Ядро есть, а своего архива его исходников нет — тоже строка: GPL требует отдавать исходники там же, где ядро. Есть копия
        // в релизе (rgssCore.sourceUrl) — просто сведение, ссылка из SOURCE.md ведёт туда; нет и копии (своя сборка без
        // RGSS_SOURCE_URL) — предупреждение: администратор должен узнать это при старте, а не по 404. Ядро при этом не прячем
        const sourceNote = (label, ci) => {
            const url = rgssCore.sourceUrl(ci?.w12);
            if (url) console.log(`[RGSS] своего архива исходников ${label} в ${rgssCore.sourceDir()} нет — ссылка из SOURCE.md ведёт на копию ${url}`);
            else console.warn(`[RGSS] нет архива исходников ${label} в ${rgssCore.sourceDir()}: как его сделать и куда положить — SOURCE.md рядом с ядром`);
        };
        rgssCore.ready().then(async (ok) => {
            if (ok && !(await rgssCore.sourceArchive())) sourceNote('ядра', rgssCore.info());
        }).catch(() => {});
        // Сборка 3 ядра (JSPI) — так же, если она не выключена (RGSS_JSPI=0) и есть: у неё свой архив исходников
        if (String(process.env.RGSS_JSPI ?? '').trim() !== '0') {
            rgssCore.jspi.ready().then(async (ok) => {
                if (ok && !(await rgssCore.jspi.sourceArchive())) sourceNote('сборки 3 ядра', rgssCore.jspi.info());
            }).catch(() => {});
        }

        // Сервер игр — внутри контейнера порт 3001, снаружи GAME_PORT (docker-compose.yml)
        let gameSrv = null;
        if (ISOLATED) {
            const gameApp = createGameApp({
                secret: () => dbService.getSessionToken(),
                sessions: { find: sessions.findById, legacyOpen: () => dbService.legacyOpen() },
                store: createSavesRouter.store,
                marks: marksRouter.store,
                journal: journalRouter.store,
                hints: require('./src/services/gameHints.js'),
                notes: mapNotes,
                storesFor: (userId) => personStores.storesFor({ id: userId }),
                mayOpen: (userId, id) => gameAccess.may({ id: userId }, id),
                publicDir: path.join(__dirname, 'public'),
                onError: (id, body, ua, userId) => gameErrors.record(id, body, ua, userId),
                rgss: rgssPlay,
                // Рамкам проигрывателей: ужатые листы текстур Live2D (только из оглавления игры) и загруженные владельцем проигрыватели
                rig: { tex: (game, rel, max) => galleryService.live2dFile(game, rel, max), lib: (sha) => rigLibs.file(sha) },
                // Третий аргумент хуков — кто играл: время и прогресс человека идут в его user_games, не в games владельца
                ...gameHooks,
            });
            gameSrv = http.createServer(gameApp).listen(3001, () => console.log(`🎮 Игры: порт 3001 (снаружи ${GAME_PORT})`));
        }
        
        // Ядро не доставляет процессу с PID 1 сигналы, для которых нет обработчика.
        // Без этих строк сервер не слышал SIGTERM и через 10 секунд получал SIGKILL.
        const shutdown = async (signal) => {
            console.log(`⏹️  Получен ${signal}, завершаем работу`);
            serverLog.markStop();
            // Процесс сборки галереи — первым и сразу: иначе он досчитывал бы сироту, а при разработке (--watch) работали бы две сборки разом
            galleryService.stopBuilds();
            // Страховка: если что-то зависнет при закрытии — выходим сами
            setTimeout(() => process.exit(0), 5000).unref();
            clearTimeout(warmTimer);
            clearTimeout(feedTimer);
            viewTimers.forEach((x) => { clearTimeout(x); clearInterval(x); });
            countTimers.forEach((x) => { clearTimeout(x); clearInterval(x); });
            peopleService.stopWarm();
            io.close();
            srv.close();
            gameSrv?.close();
            // Модели считают в своей нити: выходить посреди прогона нельзя
            try { await require('./src/services/galleryWorker.js').settle(); } catch (e) {}
            try { await redisClient.quit(); } catch (e) {}
            try { await dbService.get().close(); } catch (e) {}
            process.exit(0);
        };
        process.on('SIGTERM', () => shutdown('SIGTERM'));
        process.on('SIGINT', () => shutdown('SIGINT'));
        
        // Разовый проход по существующим сейвам, чтобы прогресс появился у старых игр
        setTimeout(() => backfillProgress().catch(e => console.error('[Progress]', e.message)), 3000);
        // И язык по тексту игры — для тех, что добавлены до появления этой проверки
        setTimeout(() => dbService.fillTextLang().catch(e => console.error('[Lang]', e.message)), 4000);

        // OFFLINE=1 (автотесты, демо): ничего из того, что ходит на чужие сайты, не запускаем
        if (OFFLINE) console.log('📴 OFFLINE=1: поиск данных и проверки на сайтах выключены');

        // Поиск метаданных: воркер берёт из базы игры, чей срок подошёл. На старте —
        // догнать то, что созрело, пока сервер лежал; дальше раз в полчаса проверять,
        // не подошёл ли срок у отложенных (повторы идут с паузами от часа до месяца).
        // Ключи старой очереди в Redis больше не нужны — убираем разово.
        if (!OFFLINE) setTimeout(async () => {
            await scraperService.cleanupLegacyQueue();
            if (!SITE_CHECKS) return;
            scraperService.processBackgroundScrape('timer').catch(e => console.error('[Queue]', e.message));
        }, 5000);
        const QUEUE_EVERY_MS = 30 * 60 * 1000;
        // «Запустить сейчас» в «Задачах» — тот же проход очереди (на паузе и без ключей он ничего не берёт)
        jobs.schedule('lookup', { every: QUEUE_EVERY_MS, first: 5000 });
        jobs.runner('lookup', (by) => scraperService.processBackgroundScrape(by));
        // Окно подтверждения: сколько игр ждёт и сколько кредитов ScraperAPI на сегодня осталось — больше проход потратить не может
        // (запрос не уходит, если дневного запаса на него нет, scraperCreditsLeft)
        jobs.setInfo('lookup', async () => ({ due: await scraperService.countDue(), ...(await scraperService.scraperDayState()), left: Math.max(0, await scraperService.scraperCreditsLeft()) }));
        if (!OFFLINE && SITE_CHECKS) setInterval(() => {
            scraperService.processBackgroundScrape('timer').catch(e => console.error('[Queue]', e.message));
        }, QUEUE_EVERY_MS).unref();

        if (!OFFLINE) {
            // Перевод игр, прерванный перезапуском, — продолжить
            translateService.recover().catch((e) => console.error('[Перевод]', e.message));
            // И разбор картинок
            pictureService.recover().catch((e) => console.error('[Картинки]', e.message));
        }
        // Telegram: раз в час — место на диске и копия базы и сейвов (если бот настроен)
        telegramService.start();
        // Копии библиотеки: раз в час, первая — через 10 минут после старта
        backupsService.start();
        // Сторож: раз в 5 минут отметка по адресу владельца (если задан в «Настройках»)
        require('./src/services/watchdog.js').start();
        // Запустились после обрыва (питание, нехватка памяти): одна строка в Telegram. После нормальной остановки — тишина
        const was = serverLog.previous();
        if (was) telegramService.serverBack(was).catch((e) => console.error('[Telegram]', e.message));
        // Оглавления галерей — фоном, по одной игре, через 10 минут после старта
        // Игры с полки — без файлов: ни оглавления, ни реплик
        galleryService.start(async () => (await dbService.get().all('SELECT id FROM games WHERE ready = 1 AND shelved_at = 0 ORDER BY lastPlayed DESC')).map((r) => r.id));
        // Индекс реплик: первый проход через 2 минуты после старта, дальше раз в час — изменившиеся игры заново
        sceneLines.start(async () => (await dbService.get().all('SELECT id FROM games WHERE shelved_at = 0 ORDER BY lastPlayed DESC')).map((r) => r.id).filter(isGameId));

        // Настройка "наблюдателя" (Watcher) за папкой игр для автообновления библиотеки
        let syncTimer = null;
        let syncInProgress = false;
        let pendingSync = false;
        let lastReadyCount = (await dbService.get().get('SELECT COUNT(*) as c FROM games WHERE ready = 1'))?.c || 0;

        async function runSyncSafely(reason = 'watcher') {
            if (syncInProgress) { pendingSync = true; return; }
            syncInProgress = true;
            try {
                await dbService.syncDatabase();
                const newReadyCount = (await dbService.get().get('SELECT COUNT(*) as c FROM games WHERE ready = 1'))?.c || 0;
                
                // Если количество игр изменилось, уведомляем фронтенд
                if (newReadyCount !== lastReadyCount) {
                    const diff = newReadyCount - lastReadyCount;
                    lastReadyCount = newReadyCount;
                    ownerIo.emit('scrape-success', diff > 0 ? { kind: 'synced', count: diff, message: `Добавлено готовых игр: ${diff}` } : { kind: 'refreshed', message: 'Библиотека обновлена' });
                }
                console.log('[Watcher] ✅ Синхронизация завершена');
            } catch (e) { 
                console.error('[Watcher] ❌ Ошибка синхронизации:', e); 
            } finally {
                syncInProgress = false;
                // Если пока мы синкали, файлы снова изменились — запускаем еще раз
                if (pendingSync) { pendingSync = false; setTimeout(() => runSyncSafely('pending'), 300); }
            }
        }

        // Прослушиваем изменения директории (игнорируя служебные папки и файлы: базу, журнал — utils/watchFilter.js)
        fs.watch(GAMES_DIR, { persistent: true }, (eventType, filename) => {
            if (!shouldSync(GAMES_DIR, filename)) return;
            
            // Используем Debounce (5 сек), чтобы не запускать синк на каждый скопированный файл
            clearTimeout(syncTimer);
            syncTimer = setTimeout(() => runSyncSafely(`fs.watch:${eventType}:${filename}`), 5000);
        });

        console.log(`[Watcher] 👀 Наблюдение за ${GAMES_DIR} включено`);
    }, (e) => serveDbDown(e, {
        dir: GAMES_DIR,
        port: process.env.PORT || 3000,
        // Кэшу тут делать нечего, а недоступный Redis писал бы в журнал о каждой попытке соединения
        stopRedis: () => redisClient.disconnect?.(),
    })).catch(console.error);
}

module.exports = { app, io, server };
