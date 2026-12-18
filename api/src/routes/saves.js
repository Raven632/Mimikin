const express = require('express');
const fsp = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const util = require('util');
const execFilePromise = util.promisify(execFile);
const { spawnExtract } = require('../utils/archive.js');
const { savesUpload, uploadLimiter } = require('../utils/upload.js');
const { isSafeSegment } = require('../utils/validate.js');
const { requireAuth } = require('./auth.js');
const { sendErrorPage } = require('../utils/errorPage.js');
const { updateProgress } = require('../utils/saveprogress.js');
const { captionsOf } = require('../utils/saveCaption.js');
const personStores = require('../utils/personStores.js');
const dbService = require('../db/database.js');
const found = require('../utils/foundSaves.js');
const { isSlotKey } = require('../utils/savestore.js');
const { desktopSaveKey, engineOf, wrongEngine } = found;
const { GAMES_DIR } = require('../config/index.js');
const rgssGame = require('../utils/rgssGame.js');
const { RGSS_SAVE_FILE_RE } = rgssGame;
// Сейв XP / VX / VX Ace хранится строкой base64 (бинарный Marshal Ruby). Только чистый base64: битое в файл игры не пишем
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const decodeName = (name) => { try { return decodeURIComponent(name); } catch { return name; } };

// desktopSaveKey (file1.rpgsave → «RPG File1») живёт в utils/foundSaves.js: тот же перевод имён нужен и для сейвов из папки игры

// Хранилище владельца; у остальных людей свои (utils/personStores.js), в обработчиках берём по req.person
const store = personStores.owner.saves;
const mine = (req) => personStores.storesFor(req.person);

module.exports = function(EXTRACT_TMP) {
    const router = express.Router();

    router.use(requireAuth);

    // Иначе "/import/.." распаковал бы архив прямо в GAMES_DIR и снёс бы там все папки. Имя с точки
    // в начале — не игра: там лежит история сейвов (_saves/.history)
    const validId = (req, res, next, value) => (
        isSafeSegment(value) && !value.startsWith('.') ? next() : res.status(400).json({ error: 'Некорректный идентификатор' })
    );
    router.param('id', validId);
    router.param('gameId', validId);

    // --- 1. АРХИВЫ И ИСТОРИЯ (Должны быть вверху) ---
    router.get('/export/:id', async (req, res) => {
        const gameId = path.basename(req.params.id);
        const gameSavesDir = path.join(mine(req).root, gameId);

        let rawDir = '';
        try {
            const files = await fsp.readdir(gameSavesDir);
            if (files.filter(f => f.endsWith('.json')).length === 0) throw new Error();

            const tmpZip = path.join(EXTRACT_TMP, `saves_${crypto.randomBytes(4).toString('hex')}.zip`);
            if (files.some((f) => f.endsWith('.json') && RGSS_SAVE_FILE_RE.test(decodeName(f.slice(0, -5))))) {
                // Игра на XP / VX / VX Ace: сейвы — настоящими файлами (Save01.rvdata2), их кладут в папку игры на Windows.
                // Значения — через хранилище, а не разбором его файлов; время файла — время сейва: по нему игра ставит курсор
                // «Загрузить» на последний. Остальное (чужие ключи после склейки) — как раньше, *.json
                rawDir = path.join(EXTRACT_TMP, `saves_${crypto.randomBytes(4).toString('hex')}`);
                await fsp.mkdir(rawDir, { recursive: true });
                for (const [key, { value, updatedAt }] of Object.entries(await mine(req).saves.list(gameId))) {
                    const rgss = RGSS_SAVE_FILE_RE.test(key);
                    if (rgss && !BASE64.test(value)) continue;
                    const file = path.join(rawDir, rgss ? key : `${encodeURIComponent(path.basename(key))}.json`);
                    await fsp.writeFile(file, rgss ? Buffer.from(value, 'base64') : value);
                    if (updatedAt > 0) await fsp.utimes(file, updatedAt / 1000, updatedAt / 1000).catch(() => {});
                }
                if (!(await fsp.readdir(rawDir)).length) throw new Error();
                await execFilePromise('7zz', ['a', '-tzip', tmpZip, path.join(rawDir, '*')]);
            } else {
                await execFilePromise('7zz', ['a', '-tzip', tmpZip, path.join(gameSavesDir, '*.json')]);
            }

            res.download(tmpZip, `${gameId}_saves.zip`, () => fsp.unlink(tmpZip).catch(() => {}));
        // Скачивание — переход по адресу (GameModal.jsx): ответ человек видит страницей, а не сообщением в библиотеке
        } catch (e) {
            sendErrorPage(req, res, 404, 'saves');
        } finally {
            // Архив уже собран — россыпь файлов больше не нужна
            if (rawDir) await fsp.rm(rawDir, { recursive: true, force: true }).catch(() => {});
        }
    });

    // multer обрывает приём на 50 МБ сам и удаляет начатый файл; ответ — тот же, что и у проверки ниже
    const takeSaves = (req, res, next) => savesUpload.single('saves')(req, res, (err) => {
        if (err && err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'Архив слишком большой', reason: 'saves-too-big' });
        next(err);
    });
    router.post('/import/:id', uploadLimiter, takeSaves, async (req, res) => {
        if (!req.file) return res.status(400).json({ error: 'Файл не получен' });

        // ВОЗВРАЩЕНА ПРОВЕРКА: Лимит 50MB
        if (req.file.size > 50 * 1024 * 1024) {
            await fsp.unlink(req.file.path).catch(() => {});
            return res.status(400).json({ error: 'Архив слишком большой', reason: 'saves-too-big' });
        }

        const gameId = path.basename(req.params.id);
        const archivePath = req.file.path;
        // Распаковываем в сторону, а в сейвы игры кладём по одному: заменённый слот уходит в
        // историю, а не пропадает
        const unpackDir = path.join(EXTRACT_TMP, `saves_import_${crypto.randomBytes(4).toString('hex')}`);

        try {
            await fsp.mkdir(unpackDir, { recursive: true });

            // ВОЗВРАЩЕНА ПРОВЕРКА: Zip Slip защита
            const { stdout } = await execFilePromise('7zz', ['l', '-ba', '-slt', archivePath], { maxBuffer: 50 * 1024 * 1024 });
            const baseTarget = path.resolve(unpackDir) + path.sep;
            for (const line of stdout.split('\n').filter(l => l.startsWith('Path = '))) {
                const internalPath = line.replace('Path = ', '').trim();
                if (!path.resolve(unpackDir, internalPath).startsWith(baseTarget)) throw new Error('Zip Slip Attack!');
            }

            // «e» — без папок из архива: все файлы в одну
            await spawnExtract('7zz', ['e', archivePath, `-o${unpackDir}`, '-y']);

            const saves = [];
            for (const file of await fsp.readdir(unpackDir)) {
                const filePath = path.join(unpackDir, file);
                // lstat: ссылку из архива (7zz распаковывает их) не открываем — её цель ушла бы в сейвы и обратно в «Скачать сейвы»
                if (!(await fsp.lstat(filePath)).isFile()) continue;
                // Сейв XP / VX / VX Ace с компьютера (Save01.rvdata2) — бинарный: читаем байты и храним base64, как его шлёт плеер
                if (RGSS_SAVE_FILE_RE.test(file)) {
                    saves.push({ key: file, value: (await fsp.readFile(filePath)).toString('base64') });
                    continue;
                }
                let key = desktopSaveKey(file);
                if (!key && file.toLowerCase().endsWith('.json')) {
                    try { key = decodeURIComponent(file.slice(0, -5)); } catch (e) { key = file.slice(0, -5); }
                }
                if (key) saves.push({ key, value: await fsp.readFile(filePath, 'utf8') });
            }
            if (!saves.length) throw Object.assign(new Error('В архиве нет сейвов'), { status: 400, reason: 'saves-none' });
            // Сейвы другого движка не пишем молча: MV-игра не прочтёт «MZ_file1» и наоборот. Подходящие берём, остальные пропускаем.
            // Игра на XP / VX / VX Ace берёт только свои файлы, MV и MZ — только свои ключи
            const rgss = !!(await rgssGame.detect(path.join(GAMES_DIR, gameId)).catch(() => null));
            const engine = rgss ? '' : await engineOf(gameId);
            // Свой сейв RGSS из прежнего архива — «Save01.rvdata2.json» со строкой base64: берём, только если это и правда base64
            const fit = saves.filter((x) => (rgss
                ? RGSS_SAVE_FILE_RE.test(x.key) && BASE64.test(x.value)
                : !RGSS_SAVE_FILE_RE.test(x.key) && !wrongEngine(x.key, engine)));
            if (!fit.length) throw Object.assign(new Error('Сейвы от другой версии движка (MV и MZ не смешиваются)'), { status: 400, reason: 'saves-format' });
            await mine(req).saves.importSaves(gameId, fit);
            updateProgress(gameId, req.person).catch(() => {});
            res.json({ success: true, message: 'Сохранения загружены!', skipped: saves.length - fit.length });
        } catch (e) {
            res.status(e.status || 500).json({ error: e.status ? e.message : 'Ошибка импорта', reason: e.reason });
        } finally {
            await fsp.unlink(archivePath).catch(() => {});
            await fsp.rm(unpackDir, { recursive: true, force: true }).catch(() => {});
        }
    });

    // Сейвы, которые лежат не там, где игра их ищет (utils/foundSaves.js): свои файлы в папке игры и папка сейвов от прошлой
    // копии. Спрашиваем у человека, берём только по его ответу, и в его хранилище — не владельца за него
    const gameRow = async (id) => dbService.get().get('SELECT id, title, link FROM games WHERE id = ?', id);
    const allIds = async () => new Set((await dbService.get().all('SELECT id FROM games')).map((g) => g.id));
    router.get('/found/:id', async (req, res) => {
        try {
            const row = await gameRow(req.params.id);
            if (!row) return res.json({ folder: null, previous: [] });
            res.json(await found.offer(mine(req).root, mine(req).saves, row, await allIds()));
        } catch (e) {
            console.error('[Saves] Поиск сейвов:', e.message);
            res.json({ folder: null, previous: [] });
        }
    });
    // { from: 'folder' } — из папки игры; { from: 'previous', dir } — из папки сейвов без игры; skip — «не нужно»
    const answerFound = (take) => async (req, res) => {
        const { from, dir } = req.body || {};
        try {
            const row = await gameRow(req.params.id);
            if (!row) return res.status(404).json({ error: 'Такой игры нет' });
            const { root, saves } = mine(req);
            if (from === 'folder') {
                if (take) {
                    const slots = await found.takeFolder(root, saves, row.id);
                    updateProgress(row.id, req.person).catch(() => {});
                    return res.json({ success: true, slots });
                }
                await found.writeAnswer(root, row.id, { folder: found.signature(await found.folderSaves(row.id)) });
                return res.json({ success: true });
            }
            // Папка должна быть именно без игры: сейвы живой игры не перетаскиваем
            if (from !== 'previous' || typeof dir !== 'string' || !isSafeSegment(dir) || dir.startsWith('.')
                || !(await found.orphanSaveDirs(root, await allIds())).includes(dir)) {
                return res.status(400).json({ error: 'Непонятно, откуда брать', reason: 'saves-found-from' });
            }
            if (!take) {
                await found.writeAnswer(root, row.id, { previous: dir });
                return res.json({ success: true });
            }
            const slots = await found.takePrevious(root, saves, row.id, dir);
            updateProgress(row.id, req.person).catch(() => {});
            console.log(`[Saves] ${row.id}: взяты сейвы из папки «${dir}» (${slots} слотов); папка осталась как была`);
            res.json({ success: true, slots });
        } catch (e) {
            console.error('[Saves] Сейвы из папки:', e.message);
            res.status(500).json({ error: 'Не удалось взять сейвы' });
        }
    };
    router.post('/found/:id/take', express.json({ limit: '16kb' }), answerFound(true));
    router.post('/found/:id/skip', express.json({ limit: '16kb' }), answerFound(false));

    // Слоты игры и их прежние версии
    router.get('/history/:id', async (req, res) => {
        try {
            const gameId = path.basename(req.params.id);
            const list = await mine(req).saves.history(gameId);
            // Подпись к каждой версии (utils/saveCaption.js): названия карт, перевод и «Путь» человека читаются по разу на всю игру
            // Настройки и общие данные (extra) — не сейвы: ни карты, ни уровня, ни времени игры в них нет, подпись не нужна
            const all = list.filter((slot) => !slot.extra).flatMap((slot) => [slot.current, ...slot.versions].filter(Boolean));
            const entries = await mine(req).journal.list(gameId).catch(() => []);
            // Номер прохождения у каждого сейва («Прохождение N» в списках): из самого сейва через таблицу «Пути»
            const runs = await mine(req).journal.runs(gameId).catch(() => null);
            const lang = ['ru', 'en', 'de'].includes(req.query.lang) ? req.query.lang : '';
            const captions = new Map((await captionsOf(gameId, all, { entries, runs, lang })).map((summary, i) => [all[i], summary]));
            const describe = (v) => { const { file, ...rest } = v; return { ...rest, summary: captions.get(v) || null }; };
            const slots = [];
            const extras = [];
            for (const slot of list) {
                if (slot.extra) {
                    // Отдельным списком: «Продолжить с…» и вкладка «Моменты» читают slots и не должны видеть в нём не сейвы
                    extras.push({ key: slot.key, current: slot.current && { at: slot.current.at, size: slot.current.size }, versions: slot.versions.map(describe) });
                    continue;
                }
                slots.push({
                    key: slot.key,
                    current: slot.current ? describe(slot.current) : null,
                    // Снимок экрана — только к нынешнему сейву слота
                    shot: !!(slot.current && await mine(req).saves.shotOf(gameId, slot.key)),
                    versions: slot.versions.map(describe),
                });
            }
            res.json({ slots, extras });
        } catch (e) {
            console.error('[Saves] История:', e.message);
            res.status(500).json({ error: 'Не удалось прочитать историю сейвов' });
        }
    });

    // Снимок экрана к слоту (где был, когда игра сохранилась) — для списка «Продолжить с…»
    router.get('/shot/:id', async (req, res) => {
        const key = typeof req.query.key === 'string' ? req.query.key : '';
        const shot = key && await mine(req).saves.shotOf(path.basename(req.params.id), key);
        if (!shot) return res.status(404).end();
        res.sendFile(shot.file, { dotfiles: 'allow', headers: { 'Cache-Control': 'private, max-age=60' } });
    });

    // Тело здесь разбираем сами: общий разборщик JSON запросы к сейвам пропускает (server.js)
    router.post('/history/:id/restore', express.json({ limit: '16kb' }), async (req, res) => {
        const gameId = path.basename(req.params.id);
        const { key, version } = req.body || {};
        if (typeof key !== 'string' || !key || typeof version !== 'string') return res.status(400).json({ error: 'Непонятно, что вернуть' });
        try {
            await mine(req).saves.restore(gameId, key, version);
            console.log(`[Saves] ${gameId}: слот «${key}» возвращён к версии ${version}`);
            // Прогресс считается по слотам: после возврата настроек или общих данных он прежний
            if (isSlotKey(key)) updateProgress(gameId, req.person).catch(() => {});
            res.json({ success: true });
        } catch (e) {
            res.status(e.status || 500).json({ error: e.status ? e.message : 'Не удалось вернуть версию' });
        }
    });

    // --- 2. ОДИНОЧНЫЕ ФАЙЛЫ ДВИЖКА (Внизу) ---
    router.get('/:gameId', async (req, res) => {
        const gameSavesDir = path.join(mine(req).root, path.basename(req.params.gameId));
        try {
            const files = await fsp.readdir(gameSavesDir);
            const saves = {};
            for (const file of files.filter(f => f.endsWith('.json'))) {
                const filePath = path.join(gameSavesDir, file);
                const stats = await fsp.stat(filePath);
                // Имя пришло из архива и может оказаться не тем, что мы записали сами:
                // на «100%.json» decodeURIComponent бросает ошибку, и раньше из-за
                // одного такого файла игра получала пустой список всех сейвов
                let key;
                try { key = decodeURIComponent(file.replace('.json', '')); }
                catch (e) { key = file.replace('.json', ''); }
                saves[key] = {
                    value: await fsp.readFile(filePath, 'utf8'), updatedAt: stats.mtimeMs
                };
            }
            res.json(saves);
        } catch(e) { res.json({}); }
    });

    // Сейв целиком в теле запроса. Общий лимит сервера — 1 МБ, а слоты больших игр
    // тяжелее, поэтому здесь свой: сюда доходят только после проверки входа.
    // kept: 'server' — на сервере этот слот новее (сохранились с другого устройства, пока это
    // было без сети): присланный сейв лёг в историю, страница игры скажет об этом
    router.post('/:gameId/:key', express.json({ limit: '50mb' }), async (req, res) => {
        if (typeof req.body?.value !== 'string') return res.status(400).json({ error: 'Bad data' });
        try {
            const gameId = path.basename(req.params.gameId);
            const key = path.basename(req.params.key);
            const result = await mine(req).saves.write(gameId, key, req.body.value, req.body.updatedAt);
            res.json(result === 'older' ? { success: true, kept: 'server' } : { success: true });
            if (result === 'older') console.log(`[Saves] ${gameId}: «${key}» на сервере новее — присланный сейв ушёл в историю`);

            // Игра ждёт ответа на запись, поэтому разбор сейва делаем уже после ответа.
            // Слоты — единственное, где есть прогресс: config и global пропускаем.
            if (result === 'saved' && isSlotKey(key)) {
                updateProgress(gameId, req.person).catch(() => {});
            }
        } catch(e) { res.status(500).json({ error: 'Server error' }); }
    });

    // Удаление сейва. Слот не стирается, а уходит в историю сейвов
    router.delete('/:gameId/:key', async (req, res) => {
        try { await mine(req).saves.remove(path.basename(req.params.gameId), path.basename(req.params.key)); } catch(e) {}
        res.json({ success: true });
    });

    return router;
};

module.exports.store = store;
