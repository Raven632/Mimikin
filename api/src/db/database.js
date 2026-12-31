const sqlite3 = require('sqlite3');
const { open } = require('sqlite');
const path = require('path');
const { statusOfRow, planNext } = require('../utils/scrapeplan.js');
const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;
const { invalidateGamesList } = require('../utils/cache.js');
const { detectGameLanguages } = require('../utils/gamelang.js');
const { extractVersion, presentTitle } = require('../utils/title.js');
const { systemTitle } = require('../utils/gameSystem.js');
const { titleCoverFor, isTitleCover } = require('../utils/titleCover.js');
const { SYSTEM_DIRS } = require('../config/index.js');
const { seal, unseal } = require('../utils/secrets.js');
const galleryService = require('../services/gallery.js');
const rgssGame = require('../utils/rgssGame.js');

const exists = async (p) => { try { await fsp.access(p); return true; } catch { return false; } };
// Поля игры, которые человек поменял сам (routes/games.js, «Изменить»): их автоматика не трогает
const lockedFields = (row) => { try { return JSON.parse(row?.meta_locked || '[]') || []; } catch { return []; } };
// Название новой игры, пока своего нет: имя папки без «_»/«-». Пустое — если от имени ничего не осталось
const folderTitle = (name) => name.replace(/[-_]/g, ' ').replace(/\s+/g, ' ').trim();

class DatabaseService {
    constructor() {
        this.db = null;
        this.sessionToken = '';
        this.legacyUntil = 0;
        this.io = null;
        this.scraperService = null;
        this.GAMES_DIR = '';
        this.textLangRunning = false;
        this.textLangAgain = false;
        // Корзина (services/trash.js): туда — запись игры, чью папку убрали мимо приложения
        this.trash = null;
    }

    setDependencies(io, scraperService, gamesDir, trash = null) {
        this.io = io;
        this.scraperService = scraperService;
        this.GAMES_DIR = gamesDir;
        this.trash = trash;
    }

    async init(gamesDir) {
        const file = path.join(gamesDir, 'library.db');
        this.db = await open({ filename: file, driver: sqlite3.Database });
        // Журнал WAL: чтение не ждёт записи, а запись — чтения. Ночная копия (deploy/backup.sh) и
        // sqlite3 из консоли больше не задерживают сервер. Режим сохраняется в самом файле базы.
        // busy_timeout — если базу всё-таки держит кто-то ещё, подождать до 5 секунд, а не падать
        await this.db.exec('PRAGMA journal_mode = WAL');
        await this.db.exec('PRAGMA busy_timeout = 5000');
        // В базе — ключ сессии и ключи служб: читать её может только сам сервер. SQLite даёт журналам (-wal, -shm) права
        // файла базы, но уже созданные — выправляем тоже. Не вышло (чужая файловая система, SMB) — работаем как есть.
        // После первого обращения к базе: файл, который не открылся (utils/dbDown.js), остаётся совсем нетронутым
        const denied = [];
        for (const f of [file, `${file}-wal`, `${file}-shm`]) await fsp.chmod(f, 0o600).catch((e) => { if (e.code !== 'ENOENT') denied.push(e.code); });
        if (denied.length) console.warn(`[DB] Права 600 на library.db не поставить (${denied[0]}) — база читается не только сервером`);

        await this.db.exec(`
            CREATE TABLE IF NOT EXISTS games (
                id TEXT PRIMARY KEY, title TEXT, cover TEXT, tags TEXT, description TEXT,
                rating INTEGER DEFAULT 0, lastPlayed INTEGER DEFAULT 0, addedAt INTEGER DEFAULT 0, 
                scraped INTEGER DEFAULT 0, ready INTEGER DEFAULT 0
            )
        `);
        await this.db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)');

        // 1. Пытаемся взять ключ из .env (Правильный путь для production)
        if (process.env.SESSION_SECRET) {
            this.sessionToken = process.env.SESSION_SECRET;
        } else {
            // 2. Иначе — случайный ключ, один раз сгенерированный и сохраненный в БД
            // В базе — зашифрованным (utils/secrets.js). Не расшифровался (ключ шифрования потерян) — новый: все устройства
            // войдут заново, но не по ключу, который кто-то мог вынести вместе с базой
            const tokenRow = await this.db.get('SELECT value FROM settings WHERE key = "session_secret"');
            const stored = tokenRow ? unseal(tokenRow.value, 'session_secret') : null;
            if (!stored) {
                if (tokenRow) console.warn('[DB] Ключ сессии не расшифровать — заведён новый, войдите заново');
                this.sessionToken = crypto.randomBytes(64).toString('hex');
            } else {
                this.sessionToken = stored;
            }
            // Ключа шифрования нет (папка _media только для чтения) — сервер всё равно стартует: ключ сессии остаётся
            // как был (или в памяти до перезапуска), а в журнале — что чинить
            if (!stored || !String(tokenRow.value).startsWith('enc1:')) {
                try {
                    await this.db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['session_secret', seal(this.sessionToken, 'session_secret')]);
                } catch (e) {
                    console.error('[DB]', e.message);
                }
            }
        }

        try { await this.db.exec('ALTER TABLE games ADD COLUMN developer TEXT DEFAULT ""'); } catch(e){}
        try { await this.db.exec('ALTER TABLE games ADD COLUMN language TEXT DEFAULT ""'); } catch(e){}
        try { await this.db.exec('ALTER TABLE games ADD COLUMN releaseDate TEXT DEFAULT ""'); } catch(e){}
        try { await this.db.exec('ALTER TABLE games ADD COLUMN link TEXT DEFAULT ""'); } catch(e){}
        try { await this.db.exec('ALTER TABLE games ADD COLUMN size INTEGER DEFAULT 0'); } catch(e){}
        try { await this.db.exec('ALTER TABLE games ADD COLUMN version TEXT DEFAULT "1.0.0"'); } catch(e){}
        try { await this.db.exec('ALTER TABLE games ADD COLUMN status TEXT DEFAULT ""'); } catch(e){}
        try { await this.db.exec('ALTER TABLE games ADD COLUMN favorite INTEGER DEFAULT 0'); } catch(e){}
        try { await this.db.exec('ALTER TABLE games ADD COLUMN playtime INTEGER DEFAULT 0'); } catch(e){}
        try { await this.db.exec('ALTER TABLE games ADD COLUMN progress TEXT DEFAULT ""'); } catch(e){}
        try { await this.db.exec('ALTER TABLE games ADD COLUMN screens TEXT DEFAULT ""'); } catch(e){}

        // Состояние поиска метаданных. Раньше «нашли / не нашли» было размазано по
        // трём местам: флаг scraped здесь, пометка «не найдено» и сама очередь в Redis.
        // Теперь всё в одной строке таблицы, и очередь — это просто «чей срок подошёл».
        let metaAdded = false;
        try { await this.db.exec("ALTER TABLE games ADD COLUMN meta_status TEXT DEFAULT 'new'"); metaAdded = true; } catch(e){}
        try { await this.db.exec('ALTER TABLE games ADD COLUMN meta_attempts INTEGER DEFAULT 0'); } catch(e){}
        try { await this.db.exec('ALTER TABLE games ADD COLUMN meta_checked_at INTEGER DEFAULT 0'); } catch(e){}
        try { await this.db.exec('ALTER TABLE games ADD COLUMN meta_retry_at INTEGER'); } catch(e){}
        try { await this.db.exec("ALTER TABLE games ADD COLUMN meta_error TEXT DEFAULT ''"); } catch(e){}
        // Поля, которые человек поправил руками: автопоиск их больше не трогает
        try { await this.db.exec("ALTER TABLE games ADD COLUMN meta_locked TEXT DEFAULT '[]'"); } catch(e){}
        // Ссылки, которые человек убрал из игры сам (ключи utils/links.js): поиск их не возвращает
        try { await this.db.exec("ALTER TABLE games ADD COLUMN links_removed TEXT DEFAULT '[]'"); } catch(e){}
        // Ссылку убрали — данные собрать заново, когда ответят все сайты (services/scraper.js, applyLookup)
        try { await this.db.exec('ALTER TABLE games ADD COLUMN meta_rebuild INTEGER DEFAULT 0'); } catch(e){}
        // Заметка человека к игре и его подборки (utils/gameLists.js)
        try { await this.db.exec("ALTER TABLE games ADD COLUMN notes TEXT DEFAULT ''"); } catch(e){}
        try { await this.db.exec("ALTER TABLE games ADD COLUMN lists TEXT DEFAULT '[]'"); } catch(e){}
        // Журнал последнего поиска (JSON, utils/lookuprun.js): что спросили у каждого сайта и что
        // было похоже, но не подошло — окно игры и «Как искали»
        try { await this.db.exec("ALTER TABLE games ADD COLUMN meta_log TEXT DEFAULT ''"); } catch(e){}
        if (metaAdded) await this.migrateMetaStatus();

        // Язык по тексту самой игры (см. utils/gamelang.js). NULL — ещё не считали,
        // пустая строка — посчитали, но текста не нашлось
        let textLangAdded = false;
        try { await this.db.exec('ALTER TABLE games ADD COLUMN text_lang TEXT'); textLangAdded = true; } catch(e){}
        // Поле language раньше заполнял автопоиск: магазин знает язык своего издания (Steam
        // пишет «Multi»), а не того, что лежит в папке. Теперь в нём только ручная правка,
        // найденное на сайтах стираем один раз
        if (textLangAdded) {
            await this.db.run(`UPDATE games SET language = '' WHERE COALESCE(meta_locked, '') NOT LIKE '%"language"%'`);
        }
        // text_lang с несколькими языками, но без from (откуда язык: «data_ru», «languages») — досчитать фоном (fillTextLang). После
        // пересчёта from есть, и условие больше не совпадает: при каждом запуске это не повторяется
        await this.db.run(`UPDATE games SET text_lang = NULL WHERE text_lang LIKE '%"langs":["%","%' AND text_lang NOT LIKE '%"from"%'`).catch(() => {});

        // Версия у себя, вписанная руками или узнанная при обновлении игры, когда в названии
        // папки её нет
        try { await this.db.exec("ALTER TABLE games ADD COLUMN my_version TEXT DEFAULT ''"); } catch(e){}

        // Когда убрали «На полку» (services/trash.js): файлов нет, карточка, сейвы и время — здесь. 0 — игра на месте.
        // shelf_dismissed — игры с полки, про которые на «Похоже, это она?» у этой игры ответили «нет» (utils/audit.js,
        // shelfMatches). series — серия, поправленная владельцем: '' — узнаётся сама (frontend/src/gameSeries.js),
        // 'none' — не в серии, иначе её имя. people_n — сколько людей «Кто есть кто» показывает в игре (services/people.js,
        // noteCount): -1 — ещё не считали; окно игры по нему рисует вкладку сразу, не дожидаясь ответа
        for (const col of ['shelved_at INTEGER DEFAULT 0', "shelf_dismissed TEXT DEFAULT ''", "series TEXT NOT NULL DEFAULT ''", 'people_n INTEGER NOT NULL DEFAULT -1']) {
            try { await this.db.exec(`ALTER TABLE games ADD COLUMN ${col}`); } catch(e){}
        }
        // Движок игры (utils/rgssGame.js): '' — MV/MZ (все прежние игры), 'xp' | 'vx' | 'vxace' — RPG Maker XP / VX / VX Ace.
        // engine_version — библиотека RGSS из Game.ini без пути и .dll («RGSS300»), rtp — какие RTP просит игра («Standard, RPGVX»).
        // Запуск решают файлы (routes/rgssPlay.js), столбцы — для окна игры и списка
        for (const col of ["engine TEXT DEFAULT ''", "engine_version TEXT DEFAULT ''", "rtp TEXT DEFAULT ''"]) {
            try { await this.db.exec(`ALTER TABLE games ADD COLUMN ${col}`); } catch(e){}
        }

        // Список «Хочу поиграть» (services/wishlist.js). key — «itch:адрес игры»; info — что
        // показывало окно новинок (JSON)
        await this.db.exec(`
            CREATE TABLE IF NOT EXISTS wishlist (
                key TEXT PRIMARY KEY, source TEXT NOT NULL, ref TEXT NOT NULL, url TEXT NOT NULL,
                info TEXT NOT NULL DEFAULT '{}', addedAt INTEGER NOT NULL DEFAULT 0
            )
        `);

        // Перевод игр (services/translate.js): словарь «оригинал → перевод» на каждый язык — общий для всех
        // игр, одинаковые строки переводятся один раз; origin — machine, import (свой файл) или manual.
        // game_translation — включённый язык игры ('' — выключен) и ход последнего перевода
        await this.db.exec(`CREATE TABLE IF NOT EXISTS translations (
            src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
            origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
        await this.db.exec(`CREATE TABLE IF NOT EXISTS game_translation (
            id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
            total INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, engine TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '',
            at INTEGER NOT NULL DEFAULT 0)`);
        // Итог последней проверки переведённой игры в браузере («Проверить в игре»): когда, прошла ли, что нашлось
        try { await this.db.exec("ALTER TABLE game_translation ADD COLUMN check_at INTEGER NOT NULL DEFAULT 0"); } catch (e) {}
        try { await this.db.exec("ALTER TABLE game_translation ADD COLUMN check_result TEXT NOT NULL DEFAULT ''"); } catch (e) {}
        // «Слова игры» (services/termstore.js): перевод слов, которые игра называет по-своему. game '' — для всех игр;
        // origin: auto — закрепил первый перевод, user — правка человека (с пустым text — «не закреплять»); prev — прежнее
        // значение, по нему прежний вариант заменяется в готовых строках. style игры — { "honorifics": "keep" | "drop" }
        await this.db.exec(`CREATE TABLE IF NOT EXISTS terms (
            game TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL, src TEXT NOT NULL, text TEXT NOT NULL DEFAULT '',
            kind TEXT NOT NULL DEFAULT 'word', origin TEXT NOT NULL DEFAULT 'auto', gender TEXT NOT NULL DEFAULT '',
            prev TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game, lang, src))`);
        try { await this.db.exec("ALTER TABLE game_translation ADD COLUMN style TEXT NOT NULL DEFAULT '{}'"); } catch (e) {}
        // Короткие формы названий для узких мест меню (translate.js, shortPass; utils/shortforms.js): full — перевод названия, как его
        // рисует окно, short — короче, не длиннее max знаков ('' — нейросеть не дала годной, второй раз не спрашиваем). Общие для всех игр
        await this.db.exec(`CREATE TABLE IF NOT EXISTS short_forms (
            lang TEXT NOT NULL, full TEXT NOT NULL, short TEXT NOT NULL DEFAULT '', max INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (lang, full))`);
        // «Две установки» до связывания в обе стороны: ключ главной и связь второй — теперь их заменяет relay_pair
        await this.db.run("DELETE FROM settings WHERE key IN ('relay_key', 'relay_link')").catch(() => {});

        // «Перевести картинки» (services/pictures.js). picture_text — что найдено на картинке (по хэшу содержимого:
        // одна и та же картинка в разных играх и версиях разбирается один раз), labels — подписи с местом, стилем и
        // правками с экрана «Картинки»; picture_patches — «заплатки», стирающие подпись; game_pictures — какая
        // картинка игры какой хэш имеет (с размером и временем файла); picture_jobs — ход разбора по играм
        await this.db.exec(`CREATE TABLE IF NOT EXISTS picture_text (
            sha1 TEXT PRIMARY KEY, version INTEGER NOT NULL DEFAULT 0, w INTEGER NOT NULL DEFAULT 0, h INTEGER NOT NULL DEFAULT 0,
            bilingual INTEGER NOT NULL DEFAULT 0, labels TEXT NOT NULL DEFAULT '[]', at INTEGER NOT NULL DEFAULT 0)`);
        await this.db.exec('CREATE TABLE IF NOT EXISTS picture_patches (hash TEXT PRIMARY KEY, png BLOB NOT NULL)');
        await this.db.exec(`CREATE TABLE IF NOT EXISTS game_pictures (
            game_id TEXT NOT NULL, key TEXT NOT NULL, rel TEXT NOT NULL, sha1 TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL DEFAULT 0,
            mtime INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT '', PRIMARY KEY (game_id, key))`);
        await this.db.exec(`CREATE TABLE IF NOT EXISTS picture_jobs (
            game_id TEXT PRIMARY KEY, state TEXT NOT NULL DEFAULT '', scope TEXT NOT NULL DEFAULT 'ui', done INTEGER NOT NULL DEFAULT 0,
            total INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0)`);

        // Избранное из галерей игр (GameGallery → сердечко, FavoritesGallery): файл галереи игры и его раздел —
        // ролик или петлю показывают иначе, чем картинку. Строки удалённой в корзину игры остаются (вернут — и они вернутся)
        // «Не дубликат» в ревизии (utils/audit.js, pairKey: a < b). Не столбец игры: пара — про две строки сразу,
        // и восстановление из копии вливает таблицу целиком (routes/backup.js)
        await this.db.exec('CREATE TABLE IF NOT EXISTS not_duplicates (a TEXT NOT NULL, b TEXT NOT NULL, PRIMARY KEY (a, b))');
        await this.db.exec(`CREATE TABLE IF NOT EXISTS gallery_favorites (
            game_id TEXT NOT NULL, file TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (game_id, file))`);
        // Анимация из кадров, отмеченная целиком: JSON { frames, fps }; пусто — одна картинка или ролик
        try { await this.db.exec("ALTER TABLE gallery_favorites ADD COLUMN anim TEXT NOT NULL DEFAULT ''"); } catch (e) {}

        // «Кадр собран неправильно» (services/brokenFrames.js): убранные из Ленты и показа кадры, список для будущих правок.
        // Строки не стираются: «вернуть» ставит off = 1
        await this.db.exec(`CREATE TABLE IF NOT EXISTS broken_frames (
            game_id TEXT NOT NULL, file TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, off INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (game_id, file))`);

        // Входы по устройствам. Владельца в users нет (его логин — admin_user/admin_pass), его сессии лежат здесь же
        // с user_id 'owner'. Внешних ключей нет намеренно: как и сейвы, строки переживают удаление записи
        await this.db.exec(`CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, pass_hash TEXT NOT NULL,
            must_change INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0)`);
        // state: '' — обычный, 'locked' — вход закрыт (пароль и данные на месте, открыть можно одним нажатием), 'removed' — убран
        // из списка. И у закрытого, и у убранного сейвы и строки остаются и попадают в копии; имя за ними занято
        try { await this.db.exec("ALTER TABLE users ADD COLUMN state TEXT NOT NULL DEFAULT ''"); } catch (e) {}
        // PIN замка (routes/auth.js, «Замок по PIN»): хэш bcrypt или пусто — замка нет. У владельца — settings.owner_pin
        try { await this.db.exec("ALTER TABLE users ADD COLUMN pin_hash TEXT NOT NULL DEFAULT ''"); } catch (e) {}
        // Какие игры видит человек. games_limited = 0 — все (в том числе новые, без всякой записи); 1 — только перечисленные в
        // user_game_access (services/gameAccess.js). Список положительный: новая игра для ограниченного человека невидима сама.
        // Строки не удаляются вместе с игрой (как user_games): вернулась игра — вернулся и доступ; стирает их только окончательное
        // удаление из корзины. Внешних ключей нет. Старая версия таблицы не знает и покажет такому человеку всё
        try { await this.db.exec('ALTER TABLE users ADD COLUMN games_limited INTEGER NOT NULL DEFAULT 0'); } catch (e) {}
        await this.db.exec(`CREATE TABLE IF NOT EXISTS user_game_access (
            user_id TEXT NOT NULL, game_id TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id))`);
        // Права человека (utils/access.js, routes/users.js): просить игры — по умолчанию да, остальное — только если владелец включит.
        // tg_* — его собственный чат с общим ботом (services/telegram.js): в копии не ходят, человек привязывает чат заново
        for (const col of ['may_request INTEGER NOT NULL DEFAULT 1', 'may_download INTEGER NOT NULL DEFAULT 0', 'may_upload INTEGER NOT NULL DEFAULT 0', 'may_view INTEGER NOT NULL DEFAULT 0',
            "tg_chat TEXT NOT NULL DEFAULT ''", "tg_name TEXT NOT NULL DEFAULT ''", "tg_lang TEXT NOT NULL DEFAULT ''"]) {
            try { await this.db.exec(`ALTER TABLE users ADD COLUMN ${col}`); } catch (e) {}
        }
        // Запросы игр: таблица нужна копиям и корзине (services/personal.js, trash.js, routes/backup.js). status: pending | held | approved | declined | failed | done; auto — нажато с
        // правом скачивать; job — ключ загрузки, пусто при approved — ищем или ждём файл; seen = 0 — ответ человек ещё не видел.
        // Внешних ключей нет, как у остальных user_*: строки переживают и игру, и убранного человека
        await this.db.exec(`CREATE TABLE IF NOT EXISTS user_requests (
            user_id TEXT NOT NULL, key TEXT NOT NULL, source TEXT NOT NULL, ref TEXT NOT NULL, url TEXT NOT NULL,
            info TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'pending', auto INTEGER NOT NULL DEFAULT 0,
            job TEXT NOT NULL DEFAULT '', game_id TEXT NOT NULL DEFAULT '', why TEXT NOT NULL DEFAULT '', seen INTEGER NOT NULL DEFAULT 1,
            addedAt INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, key))`);
        // Сколько секунд играли в какой день (utils/saveprogress.js). user_id 'owner' — владелец. Календарю нужны дни, а задним
        // числом их не восстановить, поэтому пишем заранее. Внешних ключей нет, как у user_*: игру стирает корзина (services/trash.js)
        await this.db.exec(`CREATE TABLE IF NOT EXISTS play_days (
            user_id TEXT NOT NULL, game_id TEXT NOT NULL, day TEXT NOT NULL, seconds INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (user_id, game_id, day))`);
        await this.db.exec(`CREATE TABLE IF NOT EXISTS sessions (
            id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL,
            created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)`);
        await this.db.exec('CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id)');
        // Личное для людей, не владельца (services/personal.js). У владельца всё по-прежнему в games, wishlist и
        // gallery_favorites: корзина, копии и откат на старую версию опираются на них. Строки человека — только его;
        // внешних ключей нет, как у сейвов: строки переживают удаление игры. at — когда строку меняли (для слияния копий)
        await this.db.exec(`CREATE TABLE IF NOT EXISTS user_games (
            user_id TEXT NOT NULL, game_id TEXT NOT NULL, playtime INTEGER NOT NULL DEFAULT 0, lastPlayed INTEGER NOT NULL DEFAULT 0,
            rating INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT '', favorite INTEGER NOT NULL DEFAULT 0,
            notes TEXT NOT NULL DEFAULT '', lists TEXT NOT NULL DEFAULT '[]', progress TEXT NOT NULL DEFAULT '',
            at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id))`);
        // Без новостей и проверок цен: их ведёт только список владельца (watchers читают одну таблицу wishlist)
        await this.db.exec(`CREATE TABLE IF NOT EXISTS user_wishlist (
            user_id TEXT NOT NULL, key TEXT NOT NULL, source TEXT NOT NULL, ref TEXT NOT NULL, url TEXT NOT NULL,
            info TEXT NOT NULL DEFAULT '{}', addedAt INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (user_id, key))`);
        await this.db.exec(`CREATE TABLE IF NOT EXISTS user_gallery_favorites (
            user_id TEXT NOT NULL, game_id TEXT NOT NULL, file TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '',
            at INTEGER NOT NULL DEFAULT 0, anim TEXT NOT NULL DEFAULT '', PRIMARY KEY (user_id, game_id, file))`);

        // «Внешность» героини в сценах игры (services/lookPick.js): что человек выбрал — строка на настройку игры. user_id 'owner' —
        // владелец. Внешних ключей нет, как у user_*: сменилась игра и настройки больше нет — строку просто не замечаем
        await this.db.exec(`CREATE TABLE IF NOT EXISTS gallery_looks (user_id TEXT NOT NULL, game_id TEXT NOT NULL, setting TEXT NOT NULL,
            value TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id, setting))`);

        // «Не учитывать»: тег или автор, которые человек убрал из своего вкуса.
        // kind — tag | author; user_id 'owner' — владелец. Внешних ключей нет, как у user_*
        await this.db.exec(`CREATE TABLE IF NOT EXISTS user_taste_excludes (
            user_id TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (user_id, kind, value))`);

        // «Не показывать» у людей (services/hidden.js): список тегов и способ — hide (убрать) или blur (размыть). Владелец
        // хранит своё в settings (hidden_tags, hidden_mode). Внешних ключей нет, как у user_*
        await this.db.exec(`CREATE TABLE IF NOT EXISTS user_hidden (
            user_id TEXT PRIMARY KEY, tags TEXT NOT NULL DEFAULT '[]', mode TEXT NOT NULL DEFAULT 'hide', at INTEGER NOT NULL DEFAULT 0)`);

        // «Для других» (services/others.js): что другие люди видят о человеке. user_id 'owner' — владелец. Нет строки — видно (призраки
        // по умолчанию включены), прогресс не выбран (share ''), имени нет (другие видят «#N»). share: '' | 'on' | 'off' — '' нужен
        // предложению «Показывать прогресс». Таблицы из RESTORE_TABLES — без UNIQUE, кроме первичного ключа: mergeTable вливает только
        // ON CONFLICT(<pk>), а любое другое нарушение откатило бы всё восстановление. Уникальность имён держит JS под очередью записи
        await this.db.exec(`CREATE TABLE IF NOT EXISTS person_public (user_id TEXT PRIMARY KEY, shown TEXT NOT NULL DEFAULT '',
            visible INTEGER NOT NULL DEFAULT 1, share TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0)`);
        // «Скрыть игру от других»: живое присутствие и прогресс этой игры закрыты. Внешних ключей нет, строки переживают игру: так
        // вернувшаяся из корзины игра остаётся скрытой (при ошибке — в сторону «приватнее»)
        await this.db.exec(`CREATE TABLE IF NOT EXISTS person_hidden_games (user_id TEXT NOT NULL, game_id TEXT NOT NULL,
            at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id))`);
        // user_id заблокировал other_id; действует в обе стороны (хватает любой строки пары)
        await this.db.exec(`CREATE TABLE IF NOT EXISTS person_blocks (user_id TEXT NOT NULL, other_id TEXT NOT NULL,
            at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, other_id))`);
        // «Название игры рядом с моим именем» в «Сейчас здесь»: по умолчанию выключено (по умолчанию не показываем, что человек играет)
        try { await this.db.exec('ALTER TABLE person_public ADD COLUMN show_game INTEGER NOT NULL DEFAULT 0'); } catch (e) {}

        // Записки на карте (services/mapNotes.js): одна на человека и клетку, поэтому ключ — сама клетка. id — обычный индекс, не UNIQUE:
        // автор мог убрать записку и оставить новую на той же клетке уже после копии, и UNIQUE по id откатил бы всё восстановление
        // (mergeTable вливает только ON CONFLICT(<pk>)). author — настоящий автор и у безымянных: подпись решается при чтении.
        // named — подписана ли; tpl/word — шаблон и слово; helped — JSON-список тех, кому помогла. Внешних ключей нет, как у user_*
        await this.db.exec(`CREATE TABLE IF NOT EXISTS map_notes (game_id TEXT NOT NULL, fp TEXT NOT NULL, x INTEGER NOT NULL, y INTEGER NOT NULL,
            author TEXT NOT NULL, id TEXT NOT NULL, named INTEGER NOT NULL DEFAULT 0, tpl INTEGER NOT NULL, word INTEGER NOT NULL DEFAULT 0,
            helped TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (game_id, fp, x, y, author))`);
        await this.db.exec('CREATE INDEX IF NOT EXISTS map_notes_id ON map_notes (id)');
        await this.db.exec('CREATE INDEX IF NOT EXISTS map_notes_author ON map_notes (author, created_at)');
        // «Советую игру»: одна на пару и игру (новая заменяет прежнюю), поэтому ключ — пара и игра; id — не UNIQUE по той же причине
        await this.db.exec(`CREATE TABLE IF NOT EXISTS friendmail_recs (from_id TEXT NOT NULL, to_id TEXT NOT NULL, game_id TEXT NOT NULL,
            id TEXT NOT NULL, line TEXT NOT NULL DEFAULT '', answer TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL DEFAULT 0,
            answered_at INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (from_id, to_id, game_id))`);
        await this.db.exec('CREATE INDEX IF NOT EXISTS friendmail_recs_id ON friendmail_recs (id)');
        await this.db.exec('CREATE INDEX IF NOT EXISTS friendmail_recs_to ON friendmail_recs (to_id)');
        // Картинки друзьям (кадр или сцена): kind/ref — что показать, seen — открыл ли получатель
        await this.db.exec(`CREATE TABLE IF NOT EXISTS friendmail_pics (id TEXT PRIMARY KEY, to_id TEXT NOT NULL, from_id TEXT NOT NULL,
            game_id TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, caption TEXT NOT NULL DEFAULT '', seen INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0)`);
        await this.db.exec('CREATE INDEX IF NOT EXISTS friendmail_pics_to ON friendmail_pics (to_id, game_id)');

        // Журнал вкуса (services/taste.js): отметки человека по кадрам. user_id 'owner' — владелец. kind: look | similar | heart.
        // n — сколько раз (повтор раньше REPEAT_MS не прибавляет), first_at — первая, at — последняя. Внешних ключей нет, как у user_*.
        // В копию библиотеки не идёт (routes/backup.js, stripSecrets), в RESTORE_TABLES не вносить
        await this.db.exec(`CREATE TABLE IF NOT EXISTS taste_log (
            user_id TEXT NOT NULL, game_id TEXT NOT NULL, file TEXT NOT NULL, kind TEXT NOT NULL,
            n INTEGER NOT NULL DEFAULT 1, first_at INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (user_id, game_id, file, kind))`);
        await this.db.exec('CREATE INDEX IF NOT EXISTS taste_log_at ON taste_log (user_id, at)');
        // «Запоминать, что я смотрю»: off = 1 — выключено. Нет строки — включено
        await this.db.exec(`CREATE TABLE IF NOT EXISTS taste_prefs (
            user_id TEXT PRIMARY KEY, off INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0)`);

        // «Ранее в игре» (services/recap.js): пересказ нейросети у каждого человека свой — по его «Пути». upto — id последней записи
        // «Пути», на которой пересказ сделан: пока новых записей нет, второй раз не платим. Внешних ключей нет, как у user_*
        await this.db.exec(`CREATE TABLE IF NOT EXISTS recaps (
            user_id TEXT NOT NULL, game_id TEXT NOT NULL, lang TEXT NOT NULL, upto TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '',
            usd REAL NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id, lang))`);
        // «О чём игра» (services/gameAbout.js): 2–3 строки без спойлеров и описание на языке человека — одни на всех. src — отпечаток
        // описания, по которому сделано: описание сменилось — строка устарела (stale), пока владелец не сделает новую
        await this.db.exec(`CREATE TABLE IF NOT EXISTS game_about (
            game_id TEXT NOT NULL, lang TEXT NOT NULL, src TEXT NOT NULL DEFAULT '', about TEXT NOT NULL DEFAULT '', desc_text TEXT NOT NULL DEFAULT '',
            engine TEXT NOT NULL DEFAULT '', usd REAL NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game_id, lang))`);
        // Памятки автора в ⚙ «Подсказки» на языке человека (services/docTl.js): один перевод на текст файла и язык — src, отпечаток
        // текста, а не игра. skipped — сколько строк не вышло и осталось оригиналом; cut — файл длиннее потолка, переведено начало
        await this.db.exec(`CREATE TABLE IF NOT EXISTS doc_tl (
            src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', skipped INTEGER NOT NULL DEFAULT 0, cut INTEGER NOT NULL DEFAULT 0,
            engine TEXT NOT NULL DEFAULT '', usd REAL NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
        // «Кто есть кто» (services/people.js): строки о людях игры на языке человека — одни на всех. edits — правки владельца по
        // человеку: ложатся поверх data и переживают новую сборку. src — отпечаток входа: игра сменилась — «устарело»
        await this.db.exec(`CREATE TABLE IF NOT EXISTS game_people (
            game_id TEXT NOT NULL, lang TEXT NOT NULL, src TEXT NOT NULL DEFAULT '', data TEXT NOT NULL DEFAULT '{}', edits TEXT NOT NULL DEFAULT '{}',
            engine TEXT NOT NULL DEFAULT '', usd REAL NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game_id, lang))`);
        // apart — «это разные люди» владельца: JSON-список пар ключей «a|b», что проход не склеивает в одного (одинаков во всех строках игры)
        try { await this.db.exec("ALTER TABLE game_people ADD COLUMN apart TEXT NOT NULL DEFAULT '[]'"); } catch (e) {}
        // joined — «соединить с…» владельца (превращения): пары «остаётся|уходит», одни на игру, как apart; genders — пол от владельца
        // { ключ человека: 'f' | 'm' }, на игру (от языка не зависит); auto_at — когда сами написали короткие описания этого языка (0 — не писали)
        try { await this.db.exec("ALTER TABLE game_people ADD COLUMN joined TEXT NOT NULL DEFAULT '[]'"); } catch (e) {}
        try { await this.db.exec("ALTER TABLE game_people ADD COLUMN genders TEXT NOT NULL DEFAULT '{}'"); } catch (e) {}
        try { await this.db.exec("ALTER TABLE game_people ADD COLUMN auto_at INTEGER NOT NULL DEFAULT 0"); } catch (e) {}
        // mains — «главный кадр» человека от владельца { ключ: { f: файл кадра, k: «ключ альбома\nn» сцены } }, на игру (от языка не зависит)
        try { await this.db.exec("ALTER TABLE game_people ADD COLUMN mains TEXT NOT NULL DEFAULT '{}'"); } catch (e) {}
        // «Спросить игру» (services/ask.js): ответы — чтобы тот же вопрос в те же сутки не стоил второй раз, и счёт дня на всех людей.
        // Текста вопроса нет — только отпечаток (qhash); seen — отпечаток увиденного человеком: увидел больше — ответ другой
        await this.db.exec(`CREATE TABLE IF NOT EXISTS ask_log (
            user_id TEXT NOT NULL, game_id TEXT NOT NULL, qhash TEXT NOT NULL, spoilers INTEGER NOT NULL DEFAULT 0, seen TEXT NOT NULL DEFAULT '',
            answer TEXT NOT NULL DEFAULT '', sources TEXT NOT NULL DEFAULT '[]', usd REAL NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0)`);
        await this.db.exec('CREATE INDEX IF NOT EXISTS ask_log_at ON ask_log (at)');
        // Журнал расходов на нейросеть (services/spend.js): одна строка — одно дело. usd null — цену службы не знаем; est — что
        // обещала цена до начала (верх вилки), null — цены не было
        await this.db.exec(`CREATE TABLE IF NOT EXISTS llm_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL, game_id TEXT NOT NULL DEFAULT '', user_id TEXT NOT NULL DEFAULT 'owner',
            model TEXT NOT NULL DEFAULT '', requests INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, prompt INTEGER NOT NULL DEFAULT 0,
            completion INTEGER NOT NULL DEFAULT 0, usd REAL, est REAL)`);
        await this.db.exec('CREATE INDEX IF NOT EXISTS llm_log_at ON llm_log (at)');
        await require('../services/spend.js').prune(Date.now(), this.db).catch(() => {});
        // Журнал фоновых задач (services/jobs.js): одна строка — один проход задачи. ended 0 — ещё идёт; state: running, ok, partial,
        // error, skipped, interrupted; summary — JSON с числами, error — до 200 знаков. В копию попадает вместе с базой, а при
        // восстановлении не берётся (его нет в RESTORE_TABLES): история проходов — про этот сервер, не про сервер копии
        await this.db.exec(`CREATE TABLE IF NOT EXISTS jobs_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT, job TEXT NOT NULL, at INTEGER NOT NULL, ended INTEGER NOT NULL DEFAULT 0,
            state TEXT NOT NULL DEFAULT 'running', by TEXT NOT NULL DEFAULT 'timer', summary TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '')`);
        await this.db.exec('CREATE INDEX IF NOT EXISTS jobs_log_job ON jobs_log (job, id)');
        await this.db.exec('CREATE INDEX IF NOT EXISTS jobs_log_at ON jobs_log (at)');
        // Помощники разбора картинок (services/helpers.js): другие компьютеры, что считают модели вместо сервера. secret — «enc1:…»
        // (utils/secrets.js, seal), пусто у отозванного и у восстановленного из копии: в копию секрет не идёт. revoked_at — отозван,
        // строка остаётся ради helper_work. frames — принято кадров за всё время, clock_skew — на сколько мс его часы расходятся
        await this.db.exec(`CREATE TABLE IF NOT EXISTS analysis_helpers (
            id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', secret TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'cpu',
            created_at INTEGER NOT NULL DEFAULT 0, last_seen INTEGER NOT NULL DEFAULT 0, last_ip TEXT NOT NULL DEFAULT '',
            device TEXT NOT NULL DEFAULT '', app TEXT NOT NULL DEFAULT '', frames INTEGER NOT NULL DEFAULT 0, clock_skew INTEGER NOT NULL DEFAULT 0,
            tmpfs INTEGER NOT NULL DEFAULT 1, paused INTEGER NOT NULL DEFAULT 0, revoked_at INTEGER NOT NULL DEFAULT 0, outside INTEGER NOT NULL DEFAULT 0)`);
        // outside — владелец разрешил этому ключу вход не из домашней сети (только по https, routes/helper.js)
        try { await this.db.exec('ALTER TABLE analysis_helpers ADD COLUMN outside INTEGER NOT NULL DEFAULT 0'); } catch (e) {}
        // mismatch — пауза из-за контрольных кадров («Ответы не сходятся»); recall_pending — «Отозвать и пересчитать» начат, а ответы
        // помощника ещё не сняты: после перезапуска сервер доделает (routes/helper.js, resume)
        try { await this.db.exec('ALTER TABLE analysis_helpers ADD COLUMN mismatch INTEGER NOT NULL DEFAULT 0'); } catch (e) {}
        try { await this.db.exec('ALTER TABLE analysis_helpers ADD COLUMN recall_pending INTEGER NOT NULL DEFAULT 0'); } catch (e) {}
        // Кто посчитал кадр: одна строка на кадр (игра и ключ кадра), kinds — маска видов (векторы 1, теги 2, лица 4). Нужна для
        // скорости помощника, контрольных кадров и «отозвать и пересчитать». В копию попадает, при восстановлении не берётся
        await this.db.exec(`CREATE TABLE IF NOT EXISTS helper_work (
            helper_id TEXT NOT NULL, game TEXT NOT NULL, key TEXT NOT NULL, kinds INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (game, key))`);
        // Прежний индекс по одному ключу кадра не брал ни один запрос, а запись ответов помощника он замедлял
        await this.db.exec('DROP INDEX IF EXISTS helper_work_key');
        await this.db.exec('CREATE INDEX IF NOT EXISTS helper_work_at ON helper_work (helper_id, at)');
        await require('../services/jobs.js').markInterrupted(this.db).catch(() => {});
        await require('../services/jobs.js').prune(Date.now(), this.db).catch(() => {});

        // Кука прежних версий — сам ключ сессии. Ещё 30 дней она открывает библиотеку и тут же меняется на настоящий вход
        // этого устройства: никто не выходит из-за обновления. Новая установка входов не знала — окно сразу закрыто.
        // OR IGNORE: окно ставится один раз, перезапуск его не продлевает
        const hadAccount = await this.db.get('SELECT 1 FROM settings WHERE key = "admin_user"');
        await this.db.run('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', ['legacy_session_until', String(hadAccount ? Date.now() + 30 * 24 * 3600e3 : 0)]);
        this.legacyUntil = Number((await this.db.get('SELECT value FROM settings WHERE key = "legacy_session_until"'))?.value) || 0;

        console.log('🗄️ [DB] База данных инициализирована.');
        return this.db;
    }

    get() {
        if (!this.db) throw new Error('База данных еще не инициализирована!');
        return this.db;
    }

    // Разовый перенос старого состояния в новые колонки. Игры с тегами, ссылкой и
    // картинками считаются готовыми; «не найденные» получают первую попытку завтра,
    // а не прямо сейчас — иначе обновление запустило бы разом обход всей библиотеки.
    async migrateMetaStatus() {
        const rows = await this.db.all('SELECT id, tags, description, link, screens, scraped FROM games');
        const now = Date.now();
        for (const row of rows) {
            let status = statusOfRow(row);
            let plan = planNext(status, 0, now);
            if (!row.scraped && status === 'not_found') {
                status = 'new';
                plan = { attempts: 0, retryAt: now };
            }
            await this.db.run(
                'UPDATE games SET meta_status = ?, meta_attempts = ?, meta_retry_at = ? WHERE id = ?',
                [status, plan.attempts, plan.retryAt, row.id]
            );
        }
        console.log(`🗄️ [DB] Состояние метаданных перенесено: ${rows.length} игр`);
    }

    // Ключ сессии больше не кука: он подписывает адреса файлов игр (routes/play.js) и годится как старая кука, пока открыто
    // окно (legacyOpen). Не меняется никогда. До init() пустой
    getSessionToken() { return this.sessionToken; }

    // Окно старой куки ещё открыто? Время хранится в settings, здесь — копия: проверка идёт на каждом запросе с такой кукой
    legacyOpen() { return this.legacyUntil > Date.now(); }

    // Закрыть окно: смена пароля владельцем. Забытая кука с устройства, которое не успело обновиться, больше не годится
    async closeLegacyWindow() {
        this.legacyUntil = 0;
        await this.db.run("UPDATE settings SET value = '0' WHERE key = 'legacy_session_until'");
    }

    // Пароль меняют и из отдельного процесса (scripts/reset-password.js): он стирает входы в базе и поднимает accounts_epoch,
    // а открытые веб-сокеты проверку проходили только при подключении. Зовёт server.js раз в несколько секунд. Первая сверка
    // только запоминает. Меняется эпоха — отключаем сокеты, чьего входа больше нет, остальные не трогаем.
    // Ответ — сменился ли чей-то пароль
    async followAccount() {
        const rows = await this.db.all("SELECT key, value FROM settings WHERE key IN ('admin_pass', 'accounts_epoch', 'legacy_session_until')");
        const row = (key) => rows.find((r) => r.key === key)?.value;
        this.legacyUntil = Number(row('legacy_session_until')) || 0;
        const epoch = row('accounts_epoch') ?? '';
        const moved = this.accountsEpoch !== undefined && this.accountsEpoch !== epoch;
        this.accountsEpoch = epoch;
        if (moved) await this.dropDeadSockets();
        const before = this.adminPass;
        this.adminPass = row('admin_pass') ?? null;
        // Сброс пароля человека admin_pass не трогает, но поднимает эпоху: лимит попыток входа забываем и в этом случае
        return moved || (before !== undefined && before !== this.adminPass);
    }

    // Сокеты без живого входа: вход стёрт (выход, сброс) или сокет открыт старой кукой, а окно уже закрыто
    async dropDeadSockets() {
        const sockets = this.io?.sockets?.sockets;
        if (!sockets?.size) return;
        const live = new Set((await this.db.all('SELECT id FROM sessions WHERE expires_at > ?', [Date.now()])).map((r) => r.id));
        for (const socket of sockets.values()) {
            const { sid, legacy } = socket.data || {};
            if (sid ? !live.has(sid) : legacy && !this.legacyOpen()) socket.disconnect(true);
        }
    }

    // Новая папка в библиотеке — от загрузки (services/uploads.js) или замеченная вотчером. Бывает,
    // что зовут оба разом, а бывает, что папка вернулась на место после того, как её убирали.
    // version и link — от «Загрузить» (uploads.js): версия темы, откуда скачали (в имени архива её бывает и нет), и
    // сама тема — поиску данных точный адрес, а не поиск по названию
    async addGameToDB(folder, gamePath, { version = '', link = '', copying = false, name = folder } = {}) {
        // Своя версия — как у refreshGame: имя архива (оно же имя папки) главнее версии темы, откуда скачали
        const myVersion = extractVersion('', folder) ? '' : String(version || '').slice(0, 40);
        // Запись уже есть — второй вызов для той же папки: не стираем то, что успел найти поиск после
        // первого, только обновляем то, что берётся из файлов (название, версия, язык)
        if (await this.db.get('SELECT id FROM games WHERE id = ?', [folder])) {
            await this.refreshGame(folder, gamePath, { version: myVersion });
            // Первым успел вотчер — тема, откуда скачали, всё равно встаёт, если ссылок ещё нет
            if (link) await this.db.run("UPDATE games SET link = ? WHERE id = ? AND COALESCE(link, '') = ''", [String(link), folder]);
            return;
        }
        // Папку убирали мимо приложения, и её вернули — возвращается и всё, что об игре было известно:
        // наигранное время, статус, оценка, найденные данные
        const back = await this.trash?.takeVanished(folder).catch((e) => { console.error('[Корзина]', e.message); return null; });
        if (back) {
            const cols = new Set((await this.db.all('PRAGMA table_info(games)')).map((c) => c.name));
            const keys = Object.keys(back).filter((k) => cols.has(k));
            await this.db.run(
                `INSERT OR REPLACE INTO games (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
                keys.map((k) => back[k]),
            );
            await this.refreshGame(folder, gamePath, { version: myVersion });
            console.log(`[DB] ${folder}: папка вернулась — вернулась и запись игры`);
            if (this.io) this.io.emit('scrape-success', { kind: 'restored', title: back.title || folder, message: `Игра «${back.title || folder}» вернулась в библиотеку` });
            return;
        }

        let title = folderTitle(name) || folder;
        
        title = (await systemTitle(gamePath)) || title;
        // Игра на XP / VX / VX Ace: System.json у неё нет, своё название она пишет в Game.ini
        const engine = await this.engineFields(gamePath);
        if (engine.engine && engine.title) title = engine.title;

        // Обложка — своя картинка игры; найденную в магазине позже положит поиск (saveGameMedia)
        let cover = (await this.ownCover(folder, gamePath)) || (await this.gameImageCover(folder, gamePath));
        if (!cover && engine.coverRel) cover = `${folder}/${engine.coverRel}`;

        const stat = await fsp.stat(gamePath);

        // OR IGNORE: пока качали обложку, ту же папку мог добавить второй вызов — его запись главнее
        const added = await this.db.run(
            `INSERT OR IGNORE INTO games (id, title, cover, tags, description, rating, lastPlayed, addedAt, scraped, ready, my_version, link, engine, engine_version, rtp)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [folder, title, cover, '[]', '', 0, 0, stat.birthtimeMs || stat.mtimeMs || Date.now(), 0, 1, myVersion, String(link || ''), engine.engine, engine.engine_version, engine.rtp]
        );
        if (!added?.changes) return;
        
        // Библиотека изменилась — кэш списка больше не актуален
        await invalidateGamesList();

        // В тосте — название, как его увидят в библиотеке (без версий и подсказок клавиш), а в базе остаётся как есть
        const shown = presentTitle(title, { folder }).title;
        if (this.io) this.io.emit('scrape-success', { kind: 'added', title: shown, message: `Игра «${shown}» в библиотеке` });

        // Новая игра сразу «созрела» для поиска — воркер возьмёт её первой
        this.scraperService.requestScrape([folder]);
        // Язык текста у новой игры ещё не считали
        this.fillTextLang().catch(e => console.error('[Lang]', e.message));
        // Галерея — сразу, фоном: нажмут «Галерея», а она уже готова (gallery.js, prepare). Папку, которую увидел вотчер, могут
        // ещё копировать — тогда после того, как она перестанет меняться
        if (copying) {
            galleryService.prepareWhenQuiet(folder).catch((e) => console.warn(`[Галерея] ${folder}: ${e.message}`));
            this.repickWhenQuiet(folder).catch((e) => console.warn(`[DB] ${folder}: название и обложка после копирования: ${e.message}`));
        }
        else galleryService.prepare([folder], { first: true });
    }

    // Папку, которую увидел вотчер, ещё копируют: System.json и картинки титула могли не успеть, и игра встала с названием из
    // имени папки и иконкой вместо обложки. Когда папка затихла (два одинаковых отпечатка подряд), берём название и обложку заново
    async repickWhenQuiet(folder) {
        let last = null;
        for (let i = 0; i < 120; i++) {
            const now = await galleryService.folderPrint(folder);
            if (now && now === last) return this.repickAdded(folder);
            last = now;
            await new Promise((resolve) => setTimeout(resolve, this.quietMs ?? 30 * 1000));
        }
    }

    // Только то, что всё ещё «из имени папки»: найденное поиском, вписанное руками (замок) и своя обложка главнее
    async repickAdded(folder) {
        const row = await this.db.get('SELECT title, cover, meta_locked FROM games WHERE id = ?', [folder]);
        if (!row) return;
        const gamePath = path.join(this.GAMES_DIR, folder);
        const fields = {};
        if (row.title === (folderTitle(folder) || folder) && !lockedFields(row).includes('title')) {
            const title = await systemTitle(gamePath);
            if (title && title !== row.title) fields.title = title;
        }
        // Из папки игры (титул, иконка) или расшифрованный титул — перебираем; найденная и своя обложки остаются
        const fromGame = (!row.cover || row.cover.startsWith(`${folder}/`) || isTitleCover(row.cover)) && !lockedFields(row).includes('cover');
        if (fromGame) {
            const engine = await this.engineFields(gamePath);
            const cover = (await this.ownCover(folder, gamePath)) || (await this.gameImageCover(folder, gamePath))
                || (engine.coverRel ? `${folder}/${engine.coverRel}` : null);
            if (cover && cover !== row.cover) fields.cover = cover;
        }
        const keys = Object.keys(fields);
        if (!keys.length) return;
        // Поиск мог записать название или обложку, пока мы читали папку: пишем, только если строка всё та же, что прочитали
        const res = await this.db.run(`UPDATE games SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ? AND title = ? AND cover IS ?`,
            [...keys.map((k) => fields[k]), folder, row.title, row.cover]);
        if (!res?.changes) return;
        await invalidateGamesList();
        console.log(`[DB] ${folder}: после копирования обновлено — ${keys.join(', ')}`);
    }

    // Досчитывает язык игр, у которых его ещё нет. Одна игра — доли секунды, но вся
    // библиотека — полминуты чтения карт, поэтому фоном, а не в запросе.
    // Повторный вызов во время прохода не теряется: проход просто повторится
    async fillTextLang() {
        if (this.textLangRunning) { this.textLangAgain = true; return; }
        this.textLangRunning = true;
        try {
            do {
                this.textLangAgain = false;
                const rows = await this.db.all('SELECT id FROM games WHERE text_lang IS NULL AND ready = 1 AND shelved_at = 0');
                for (const { id } of rows) {
                    const found = await detectGameLanguages(path.join(this.GAMES_DIR, id)).catch(() => null);
                    await this.db.run('UPDATE games SET text_lang = ? WHERE id = ?', [found ? JSON.stringify(found) : '', id]);
                }
                if (rows.length) {
                    console.log(`[Lang] Язык определён: ${rows.length} игр`);
                    await invalidateGamesList();
                }
            } while (this.textLangAgain);
        } finally {
            this.textLangRunning = false;
        }
    }

    // Обложка, которую автор положил в игру: cover.jpg или cover.png
    async ownCover(folder, gamePath) {
        if (await exists(path.join(gamePath, 'cover.jpg'))) return `${folder}/cover.jpg`;
        if (await exists(path.join(gamePath, 'cover.png'))) return `${folder}/cover.png`;
        return null;
    }

    // Движок и то, что берётся из Game.ini игры на RPG Maker XP / VX / VX Ace (utils/rgssGame.js): версия библиотеки, RTP,
    // название и титульный экран для обложки. coverRel — путь картинки от папки игры («Graphics/Titles1/Title.png»).
    // MV/MZ и всё, что не RGSS, — пустые строки: одно правило для загрузки, папки, положенной руками, новой версии и возврата
    async engineFields(gamePath) {
        const info = await rgssGame.detect(gamePath).catch(() => null);
        if (!info) return { engine: '', engine_version: '', rtp: '', title: '', coverRel: '' };
        const cover = await rgssGame.rgssCover(info.root).catch(() => null);
        const coverRel = cover ? path.relative(gamePath, cover).split(path.sep).filter(Boolean).join('/') : '';
        return { engine: info.engine, engine_version: info.version, rtp: info.rtp, title: info.title, coverRel };
    }

    // Запасная обложка из самой игры: её титульный экран (utils/titleCover.js: title1Name, иначе самая большая подходящая
    // картинка; зашифрованную кладём расшифрованной в _media), иначе иконка
    async gameImageCover(folder, gamePath) {
        const own = await titleCoverFor(folder, gamePath, path.join(path.dirname(gamePath), '_media', folder)).catch(() => null);
        if (own) return own;
        if (await exists(path.join(gamePath, 'icon', 'icon.png'))) return `${folder}/icon/icon.png`;
        return null;
    }

    // Новая версия игры встала на место старой (services/uploads.js). Запись та же — сохранения,
    // наигранное время, статус и найденные данные при ней. Меняем только то, что берётся из самих
    // файлов: название — как при добавлении игры, из самой игры, если человек не вписывал его сам;
    // свою версию — из имени архива или названия в игре (иначе на карточке осталась бы старая
    // бы: в имени папки осталась старая); обложку из папки игры, если прежней больше нет; язык
    // patch — поверх игры лёг патч или мод (services/uploads.js): игра та же, её название и версию
    // не трогаем, а язык текста считаем заново — английский патч его меняет
    async refreshGame(folder, gamePath, { archiveName = '', backupDir = '', patch = false, version: expected = '' } = {}) {
        // Картинки игры поменялись — оглавление галереи собирается заново сразу, фоном (gallery.js, prepare)
        galleryService.forget(folder).catch(() => {}).then(() => galleryService.prepare([folder], { first: true }));
        const row = await this.db.get('SELECT title, cover, my_version, meta_locked FROM games WHERE id = ?', [folder]);
        if (!row) return {};
        // Что было до новой версии — рядом с отложенной прежней: «Вернуть прежнюю версию» вернёт и
        // это. Только первый раз: повторный заход после перезапуска сервера видит уже новое
        if (backupDir) {
            await this.keepOldMeta(backupDir, row, patch ? { patch: archiveName } : {});
        }
        if (patch) {
            await this.db.run('UPDATE games SET text_lang = NULL WHERE id = ?', [folder]);
            await invalidateGamesList();
            this.fillTextLang().catch((e) => console.error('[Lang]', e.message));
            return {};
        }
        // Название из System.json без заглушки «rmmz»: ниже его всё равно проверяли, теперь читает один общий читатель (BOM, www/)
        let gameTitle = await systemTitle(gamePath);
        // Новая версия может сменить движок (MV-ремейк игры на VX Ace) или RTP. Название игры RGSS — из Game.ini, тем же правилом
        const engine = await this.engineFields(gamePath);
        if (!gameTitle && engine.engine) gameTitle = engine.title;
        // Версия — из имени архива; нет там — заданная загрузкой по ссылке (expected), потом из названия в игре:
        // его авторы обновлять забывают
        const version = extractVersion('', archiveName.replace(/\.(zip|7z|rar)$/i, '')) || expected || extractVersion(gameTitle, '');
        // Файлы легли на место — игра больше не на полке (новая версия встала на место игры с полки)
        const fields = { text_lang: null, shelved_at: 0,
            engine: engine.engine, engine_version: engine.engine_version, rtp: engine.rtp };
        if (version) fields.my_version = version.slice(0, 40);
        if (gameTitle && !gameTitle.toLowerCase().includes('rmmz') && !lockedFields(row).includes('title')) fields.title = gameTitle;
        // Обложки нет совсем — игра вернулась после переезда, а её обложка из _media в копию не вошла (routes/backup.js)
        if (!row.cover || (row.cover.startsWith(`${folder}/`) && !(await exists(path.join(this.GAMES_DIR, row.cover))))) {
            fields.cover = (await this.ownCover(folder, gamePath)) || (await this.gameImageCover(folder, gamePath))
                || (engine.coverRel ? `${folder}/${engine.coverRel}` : null);
        }
        const keys = Object.keys(fields);
        await this.db.run(`UPDATE games SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => fields[k]), folder]);
        await invalidateGamesList();
        this.fillTextLang().catch((e) => console.error('[Lang]', e.message));
        return { version };
    }

    // Название, своя версия и обложка — рядом с версией, ушедшей в запас (<папка>.json): с ними она и вернётся.
    // 'wx' — уже записанное не трогаем; не записалось — версия вернётся без них, как раньше
    async keepOldMeta(backupDir, row, extra = {}) {
        const saved = { title: row.title || '', my_version: row.my_version || '', cover: row.cover || '', ...extra };
        await fsp.writeFile(`${backupDir}.json`, JSON.stringify(saved), { flag: 'wx' }).catch(() => {});
    }

    // Прежняя версия вернулась на место (routes/games.js): своя версия и обложка — как до обновления,
    // язык текста — заново. backupDir — куда ушла версия, стоявшая до возврата: её данные кладём рядом,
    // иначе второй «Вернуть» поставил бы новые файлы со старым названием, обложкой и пустой версией
    async restoreGame(folder, saved = {}, { backupDir = '' } = {}) {
        galleryService.forget(folder).catch(() => {}).then(() => galleryService.prepare([folder], { first: true }));
        const row = await this.db.get('SELECT title, cover, my_version, meta_locked FROM games WHERE id = ?', [folder]);
        if (backupDir && row) await this.keepOldMeta(backupDir, row);
        // Движок — по вернувшимся файлам: прежняя версия могла быть на другом
        const engine = await this.engineFields(path.join(this.GAMES_DIR, folder));
        const fields = { text_lang: null, my_version: saved.my_version || '', engine: engine.engine, engine_version: engine.engine_version, rtp: engine.rtp };
        if (saved.cover !== undefined) fields.cover = saved.cover || null;
        // Название, вписанное руками после обновления, главнее прежнего
        if (saved.title && !lockedFields(row).includes('title')) fields.title = saved.title;
        const keys = Object.keys(fields);
        await this.db.run(`UPDATE games SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => fields[k]), folder]);
        await invalidateGamesList();
        this.fillTextLang().catch((e) => console.error('[Lang]', e.message));
    }

    async syncDatabase() {
        const entries = await fsp.readdir(this.GAMES_DIR);
        const existingGames = await this.db.all('SELECT id, shelved_at FROM games');
        const dbIds = existingGames.map(g => g.id);
        const shelved = new Set(existingGames.filter((g) => g.shelved_at > 0).map((g) => g.id));
        // Файлы игр с полки в корзине — читаем один раз за сверку и только если папка какой-то игры пропала
        let inTrash = null;

        for (const folder of entries) {
            const gamePath = path.join(this.GAMES_DIR, folder);
            try { 
                const stat = await fsp.stat(gamePath); 
                if (!stat.isDirectory() || SYSTEM_DIRS.includes(folder)) continue;
                if (!dbIds.includes(folder)) await this.addGameToDB(folder, gamePath, { copying: true });
            } catch(e) { continue; }
        }

        // Игра на полке, а папка снова на месте (положили руками) — она снова игра
        for (const id of shelved) {
            if (!entries.includes(id) || !(await exists(path.join(this.GAMES_DIR, id)))) continue;
            await this.refreshGame(id, path.join(this.GAMES_DIR, id));
            console.log(`[DB] ${id}: папка игры с полки снова на месте`);
        }

        for (const id of dbIds) {
            if (!entries.includes(id) || SYSTEM_DIRS.includes(id)) {
                // На полке папки и не должно быть
                if (shelved.has(id)) continue;
                // Папки могло не быть лишь миг — игру меняли на новую версию (services/uploads.js):
                // убираем запись, только если папки нет и сейчас. Иначе с ней ушло бы всё, что об игре известно
                if (!SYSTEM_DIRS.includes(id) && await exists(path.join(this.GAMES_DIR, id))) continue;
                // Папка уехала на полку, а пометку поставить не успели (перезапуск между ними) — ставим её
                if (!inTrash) inTrash = (await this.trash?.shelves().catch(() => null)) || new Map();
                const shelf = !SYSTEM_DIRS.includes(id) && inTrash.get(id);
                if (shelf) {
                    await this.db.run('UPDATE games SET shelved_at = ? WHERE id = ?', [shelf.at, id]);
                    await invalidateGamesList();
                    continue;
                }
                // Папку убрали мимо приложения (стёрли, перенесли, переименовали) — запись не стираем,
                // а кладём в корзину на 30 дней: вернут папку — вернётся и игра (addGameToDB)
                if (!SYSTEM_DIRS.includes(id) && this.trash) {
                    try {
                        await this.trash.keepVanished(id);
                        console.log(`[DB] ${id}: папки больше нет — запись игры в корзине на 30 дней`);
                    } catch (e) {
                        console.error('[Корзина]', e.message);
                        continue;
                    }
                } else {
                    await this.db.run('DELETE FROM games WHERE id = ?', [id]);
                }
                await invalidateGamesList();
            }
        }

        await this.recheckEngines().catch((e) => console.error('[DB] Движок игр:', e.message));
    }

    // Игры без движка в базе, у которых нет index.html MV/MZ: папку копируют руками, и Game.ini пришёл уже после первой
    // сверки (или игра легла до того, как библиотека узнала XP / VX / VX Ace). Флага «уже проверено» нет нарочно: у MV-игры
    // это две stat за сверку, а папка, которую ещё копировали, получит движок при следующей сверке. Запуск всё равно решают файлы
    async recheckEngines() {
        const rows = await this.db.all("SELECT id, title, cover, meta_locked FROM games WHERE COALESCE(engine, '') = '' AND shelved_at = 0");
        let changed = 0;
        for (const row of rows) {
            const gamePath = path.join(this.GAMES_DIR, row.id);
            if (await exists(path.join(gamePath, 'www', 'index.html')) || await exists(path.join(gamePath, 'index.html'))) continue;
            const engine = await this.engineFields(gamePath);
            if (!engine.engine) continue;
            const fields = { engine: engine.engine, engine_version: engine.engine_version, rtp: engine.rtp };
            // Название из Game.ini — только вместо имени папки: найденное поиском и вписанное руками главнее
            if (engine.title && row.title === (folderTitle(row.id) || row.id) && !lockedFields(row).includes('title')) fields.title = engine.title;
            if (!row.cover && engine.coverRel) fields.cover = `${row.id}/${engine.coverRel}`;
            const keys = Object.keys(fields);
            await this.db.run(`UPDATE games SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => fields[k]), row.id]);
            console.log(`[DB] ${row.id}: игра на ${rgssGame.ENGINE_NAMES[engine.engine]}`);
            changed += 1;
        }
        if (changed) await invalidateGamesList();
    }
}

module.exports = new DatabaseService();
