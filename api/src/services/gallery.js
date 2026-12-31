const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { AsyncLocalStorage } = require('async_hooks');
const { Transform } = require('stream');
const scenes = require('./galleryScenes.js');
const poses = require('./galleryPose.js');
const advScenes = require('./galleryAdv.js');
const extern = require('./galleryExtern.js');
const galleryCodeCg = require('./galleryCodeCg.js');
const { paCells, prefixOf: paPrefix, DEFAULT: paDefault } = require('./galleryPaCells.js');
const { playOf, playIndex } = require('./galleryPlay.js');
const sceneLangs = require('./sceneLangs.js');
const sceneCast = require('./sceneCast.js');
const speakers = require('./speakers.js');
const vision = require('./galleryVision.js');
const tags = require('./galleryTags.js');
const faces = require('./galleryFaces.js');
const compose = require('./sceneCompose.js');
const mapFloor = require('./mapFloor.js');
const gallerySprites = require('./gallerySprites.js');
const sceneOrder = require('./sceneOrder.js');
const sceneLooks = require('./sceneLooks.js');
const { MAX_FRAME_BYTES } = require('../helper/protocol.js');
const { THUMB_WIDTH } = compose;
const { PictureWork } = require('./pictureWork.js');
const { PictureQueueLog } = require('./pictureQueue.js');
const { analysisOn, turnedOff, tooSmall, modelsOnDisk, modelsFailed, stopDownloads, clearFailure, FrameTurns, within, FFMPEG_ONE } = require('./galleryModels.js');
const { option } = require('../utils/options.js');
const { FEED_BLOCKED, onOwnerChange, ownerGen } = require('../utils/blockedTags.js');
const { ByteLru } = require('../utils/byteLru.js');
const { BuildProcess, BuildError } = require('./galleryBuildProc.js');
const { readGameJson, readGameText, mediaKey, forgetGame, packedData } = require('../utils/gameData.js');
const { pluginEntries, pluginParts } = require('../utils/pluginEntries.js');
const drillFrames = require('./drillFrames.js');
const rpgCrypt = require('../utils/rpgCrypt.js');
const imageHead = require('../utils/imageHead.js');
const { isWebp, wholeWebp, settleFile } = require('../utils/wholeWebp.js');
const { dhash: imagePrint } = require('../utils/imagehash.js');
const { keyName } = require('../utils/keyName.js');
const trouble = require('../utils/trouble.js');
const galleryHealth = require('./galleryHealth.js');
const similar = require('./galleryNear.js');
const { slicer } = require('../utils/slice.js');
const stale = require('./galleryStale.js');

// Галерея из файлов самой игры: её картинки — CG, персонажи, фоны — листать, не проходя игру.
// Файлы игры только читаем: оглавление и миниатюры — в _media/<игра>/, расшифровка — в памяти.
//
// Оглавление строится один раз (в фоне или при первом открытии): для каждой картинки хватает
// первых 40 байт — размеры PNG лежат в заголовке; у зашифрованных (.rpgmvp, .png_) их видно без ключа (utils/rpgCrypt.js).
// По размеру, «весу» файла и имени картинка попадает в раздел:
//   cg       — во весь экран игры и плотная: CG и сцены
//   backdrop — во весь экран, но это фон: папки фонов карт и боёв, имена «Bg_…», «Sky…», «背景…»
//   layer    — во весь экран, но почти пустая (прозрачный слой, из которых игра собирает CG)
//              Кроме врезки в рамке (сплошной прямоугольник на пустом холсте), которую показывает событие, — она CG (solidCutIn);
//              заплатка из альбома с полной CG (картинка 2 поверх картинки 1) — по-прежнему слой
//              Папка таких слоёв, которые игра собирает кодом (поза), — альбом «Слои» и заготовки в CG «папка#pose» (galleryPose.js)
//   portrait — высотой в экран, но уже его: персонаж в полный рост
//   other    — мелкое: интерфейс, значки
//   animation — движется сама: GIF, анимированный PNG (APNG) и WebP — любого размера; и ролик не длиннее
//              двух секунд без звука — это повторяющаяся анимация сцены, а не заставка (играет по кругу)
//   video    — ролики: папка movies/ (заставки, сцены) и видео, которые плагины кладут в img/
// Альбом — одна сцена со всеми вариантами и кадрами: имя до первой части с цифрой (albumKey)
const ENGINE_DIRS = new Set(['characters', 'faces', 'tilesets', 'system', 'animations', 'battlebacks1', 'battlebacks2',
    'enemies', 'sv_actors', 'sv_enemies', 'weather', 'doodads']);
const IMAGE = /\.(png|rpgmvp|png_|jpe?g|webp|gif)$/i;
// Ролики. RPG Maker их не шифрует; браузер играет WebM и MP4 сам
const VIDEO = /\.(webm|mp4|m4v|ogv)$/i;
const VIDEO_TYPE = { webm: 'video/webm', mp4: 'video/mp4', m4v: 'video/mp4', ogv: 'video/ogg' };
// Ролик под чужим расширением: у Sky Knight Chronicles 275 сцен — «movies/scene03.pprn», а внутри обычный WebM. В
// оглавлении он — «movies/scene03.pprn#.webm»: всюду, где ролик узнают по расширению (здесь, на странице, в «Избранном»),
// он им и будет. Сам файл — имя до «#»
const ALIAS = /#\.(webm|mp4)$/i;
const realFile = (rel) => rel.replace(ALIAS, '');
// Имя без расширения: у псевдонима — без своего («.pprn#.webm»)
const bareName = (name) => (ALIAS.test(name) ? realFile(name).replace(/\.[^./]+$/, '') : name.replace(IMAGE, '').replace(VIDEO, ''));
// Что за ролик по первым байтам: WebM (заголовок EBML) или MP4 («ftyp»)
async function sniffVideo(file) {
    const fh = await fsp.open(file, 'r').catch(() => null);
    if (!fh) return null;
    try {
        const { buffer, bytesRead } = await fh.read(Buffer.alloc(12), 0, 12, 0);
        if (bytesRead < 12) return null;
        if (buffer.readUInt32BE(0) === 0x1a45dfa3) return 'webm';
        if (buffer.subarray(4, 8).toString('latin1') === 'ftyp') return 'mp4';
        return null;
    } finally {
        await fh.close();
    }
}
// Тип ролика — по первым байтам, а не по имени: MP4 под именем .webm (Copper_Mill, Moonlit Library) Safari играет, только если
// сказать «mp4». Нет ни одного признака — вернём null, и тип возьмут по расширению
async function videoType(file) {
    const fh = await fsp.open(file, 'r').catch(() => null);
    if (!fh) return null;
    try {
        const { buffer, bytesRead } = await fh.read(Buffer.alloc(12), 0, 12, 0);
        if (bytesRead < 12) return null;
        if (buffer.readUInt32BE(0) === 0x1a45dfa3) return VIDEO_TYPE.webm;
        if (buffer.subarray(4, 8).toString('latin1') === 'ftyp') return VIDEO_TYPE.mp4;
        if (buffer.subarray(0, 4).toString('latin1') === 'OggS') return VIDEO_TYPE.ogv;
        return null;
    } finally {
        await fh.close();
    }
}
// Плагины роликов игры — по их коду, не по имени в списке (у Rust Peak «MovieManager» — это MoviePicture 1.3.3).
// movieManager — включён плагин со своим command261 («Показать видео» не ждёт и стоит где сказали — такое не пишем);
// keepEnd — у MoviePicture «удалять по окончании» выключено: кончившийся ролик стоит на последнем кадре
async function videoFlags(root) {
    const out = { movieManager: false, keepEnd: false };
    let text;
    try { text = await fsp.readFile(path.join(root, 'js', 'plugins.js'), 'utf8'); } catch { return out; }
    for (const part of pluginParts(text)) {
        const m = /^\s*["']([^"'\/\\]+)["']/.exec(part);
        if (!m || !/["']?status["']?\s*:\s*true/.test(part.slice(0, 400)) || !/movie|video|動画|ムービー/i.test(part.slice(0, 600))) continue;
        let code = '';
        try { code = await fsp.readFile(path.join(root, 'js', 'plugins', `${m[1]}.js`), 'utf8'); } catch { continue; }
        if (/prototype\.command261\s*=/.test(code)) out.movieManager = true;
        if (/MP_SET_MOVIE|setVideoPicture\b/.test(code) && /["']?(?:autoEraseOnEnd|終了時自動削除)["']?\s*:\s*["']\s*false\s*["']/.test(part)) out.keepEnd = true;
    }
    return out;
}
// Прозрачность WebM: элемент AlphaMode (53 C0) = 1 в заголовке дорожки — в первых 64 КБ (сверено с ffprobe на 1455 роликах)
async function videoAlpha(file) { return !!(await alphaHead(file)); }
// Начало прозрачного WebM; null — не WebM или без прозрачности
async function alphaHead(file) {
    const fh = await fsp.open(file, 'r').catch(() => null);
    if (!fh) return null;
    try {
        const { buffer, bytesRead } = await fh.read(Buffer.alloc(64 * 1024), 0, 64 * 1024, 0);
        const b = buffer.subarray(0, bytesRead);
        return b.length > 4 && b.readUInt32BE(0) === 0x1a45dfa3 && b.indexOf(Buffer.from([0x53, 0xc0, 0x81, 0x01])) >= 0 ? b : null;
    } finally {
        await fh.close();
    }
}
// Чем ffmpeg читать прозрачный WebM: свои декодеры vp8 и vp9 прозрачность не берут, и под ней на обложке остаётся серое или
// чёрное; её видит только libvpx. Кодек — в том же заголовке дорожки. [] — прозрачности нет, декодер обычный
async function alphaDecoder(file) {
    const b = await alphaHead(file);
    if (!b) return [];
    return b.includes('V_VP9') ? ['-c:v', 'libvpx-vp9'] : b.includes('V_VP8') ? ['-c:v', 'libvpx'] : [];
}
// Файлы моделей Spine и Live2D рядом с текстурами
const RIG = /\.(atlas(\.txt)?|skel|moc3?|model3?\.json)$/i;
// Сколько начала файла читаем: размеры и признак анимации. У PNG признак (acTL) стоит до первых
// данных картинки, но после необязательных блоков вроде профиля цвета — 4 КБ хватает
const DENSE = 0.12;   // байт на пиксель: плотнее — настоящая картинка, реже — прозрачный слой
const DENSE_WEBP = 0.02; // WebP сжимает раз в пять сильнее PNG — и порог ниже
// PNG с палитрой (256 цветов) — байт на пиксель втрое меньше, чем у полноцветного: кадры анимаций Juniper Hollow
// во весь экран — 0,11 байта на пиксель, а прозрачный слой и в палитре — сотые доли
const DENSE_PALETTE = 0.04;
// Сколько картинки во весь экран непрозрачно и на какой ширине. Почти пустой холст с фигурой узкой полосой —
// персонаж в рост («Heroine_Base» в Oakshade: 15 %, по байтам плотная, а по бокам пусто): слой, а не CG.
// Поза во всю ширину без фона (нижний слой сцены в Seven Keys — 20 %) и CG события без фона (Mirror Lake — 75 %,
// фон игра кладёт снизу) — CG, но основой склейки лучше картинка, закрывающая весь экран
const OPAQUE_LAYER = 0.35;
const OPAQUE_BASE = 0.9;
// Доля видимого (альфа от 48) у плоского рисунка (flatPng): закрыт им почти весь экран — не слой, даже если сплошного мало
// (Evcg 9 в Gilded Lake — сцена на полупрозрачном фоне во весь экран)
const VISIBLE_CG = 0.9;
// Картинка-врезка в рамке: сплошной прямоугольник на пустом холсте во весь экран (врезка с CG посреди карты). Непрозрачное
// почти заполняет свой прямоугольник (у фигуры без рамки — около половины: голова, плечи, юбка), и его не меньше такой доли экрана.
// Замер грубый (32×24), у настоящего прямоугольника по краям клеток выходит около 0,8. Врезка не занимает экран на всю
// ширину или на всю высоту: сплошная колонка во всю высоту у края (боковая панель, рамка карты) — интерфейс, не врезка
const CUTIN_MIN = 0.15;
const CUTIN_FILL = 0.75;
const CUTIN_SPAN = 0.9;
const solidCutIn = (share, box) => {
    if (!Array.isArray(box)) return false;
    const bw = box[2] - box[0], bh = box[3] - box[1];
    return share >= CUTIN_MIN && bw * bh > 0 && bw < CUTIN_SPAN && bh < CUTIN_SPAN && share / (bw * bh) >= CUTIN_FILL;
};
// Для пола из карты рамку-врезку ищем мягче, чем для картинки-врезки (замер грубый: у настоящей врезки с мягким краем или
// полупрозрачным уголком непрозрачное заполняет рамку на 0,65–0,75, у фигуры — около половины): комнаты вокруг врезки не нужно.
// Тот же прямоугольник во всю ширину — полоса-врезка (ниже CUTIN_WIDE_H высотой, заполнение от CUTIN_FILL_FLOOR) или CG с чёрными
// полосами сверху и снизу (заполнение от CUTIN_FILL_WIDE: у лежащих фигур Amber Lane — до 0,77, у CG с полосами — 0,88): сквозь
// прозрачные полосы карта лезла бы поверх чёрного поля, которое игра не показывала
const CUTIN_FILL_FLOOR = 0.6;
const CUTIN_FILL_WIDE = 0.85;
const CUTIN_WIDE_H = 0.6;
const rectNoFloor = (share, box) => {
    if (!Array.isArray(box)) return false;
    const bw = box[2] - box[0], bh = box[3] - box[1];
    if (share < CUTIN_MIN || !(bw * bh > 0)) return false;
    const fill = share / (bw * bh);
    if (bw >= CUTIN_SPAN) return fill >= (bh < CUTIN_WIDE_H ? CUTIN_FILL_FLOOR : CUTIN_FILL_WIDE);
    return bh < CUTIN_SPAN && fill >= CUTIN_FILL_FLOOR;
};
// Врезка поверх фигуры кадра (слой-квадрат с крупным планом: Zoom у Marrow Fen, 拡大図 у Amber Weir, h1_15_099
// у Thornfield): небольшой компактный прямоугольник, что заполняет свою рамку не меньше половины (у лица, руки и слоя-блика — в разы
// меньше экрана или заполнение ниже). Пол под кадром с такой врезкой — комната вокруг неё, а в игре врезка стоит на своей картинке
const INSET_MIN_SHARE = 0.1;
const INSET_AREA = [0.14, 0.45];
const INSET_SIDE = 0.65;
const INSET_FILL = 0.5;
const insetBox = (share, box) => {
    if (!Array.isArray(box)) return false;
    const bw = box[2] - box[0], bh = box[3] - box[1];
    return share >= INSET_MIN_SHARE && bw * bh >= INSET_AREA[0] && bw * bh <= INSET_AREA[1] && bw <= INSET_SIDE && bh <= INSET_SIDE && share / (bw * bh) >= INSET_FILL;
};
const NARROW = 0.4;   // доля столбцов с рисунком: у персонажа в рост — полоса посередине (28 %), у позы сцены — 47 % и шире
const VEIL_OP = 200;          // затемнение с такой непрозрачностью прячет картинку под собой (обложка, plainCover)
const SCREEN_NEAR = 1.03;     // CG больше записанного экрана не больше чем во столько — тот же экран (screenFor)
// Картинка сцены, а не персонаж (сборка: выше, чем шире, меньше экрана или узкая фигура на прозрачном холсте). Имя с «CG» («MCG-7B»,
// «NCG_6») — заглавными или отдельным словом
const SCENE_NAME = /CG|(?:^|[_\-/ ])h?cg(?=[_\-/ \d]|$)/;
const SCENE_PLACES = 3;      // картинку одной сцены показывают столько мест, не больше: говорящий персонаж — в десятках разговоров
const SCENE_COLS = 0.5;      // рисунок занимает столько столбцов своей картинки…
const SCENE_SHARE = 0.2;     // …и столько её площади — тело сцены, а не фигура с пустыми краями
const NARROW_MIN = 0.25;     // узкая фигура на холсте во весь экран: уже — деталь (рука, лицо), а не картинка сцены
const SCENE_SERIES = 4;      // столько картинок альбома событие показывает подряд, без условий, — серия кадров, а не выбор одежды или лица
const CUTIN_NAME = /cut[-_ ]?in|カットイン/i;   // врезка поверх сцены или боя — не её картинка
const FEED_FRAMES = 4;       // рисунков игры в ленте подряд
const FEED_TRY = 6;          // запасных кадров альбома, если у первых скрытые теги
// Фоновые сборки оглавлений идут, только когда столько мс человек ничего не спрашивал у сервера: сборка большой игры занимает главный
// поток на десятки секунд, и пока человек листает, этого не должно быть. Но не ждём дольше REFRESH_WAIT_MAX_MS, иначе на вечно открытой
// странице устаревшее не пересоберётся никогда. Между сборками — пауза: сервер успевает ответить тем, кто пришёл в промежутке
const HUMAN_QUIET_MS = 25 * 1000;
const REFRESH_WAIT_MAX_MS = 10 * 60 * 1000;
const REFRESH_PAUSE_MS = 7 * 1000;
// «Повторить» после сбоя сборки в своём процессе снимает паузу, только если сбой был не только что: одна новая попытка, не по кругу
const RETRY_AFTER_MS = 30 * 1000;
// Нехватка памяти столько раз подряд — у той же игры с тем же пределом дальше не пройдёт: сами (пересборка по отметке, подготовка)
// до перезапуска сервера больше не пробуем, а не раз в 6 ч с той же строкой в журнале. «Повторить» человека пробует снова
const OOM_STOP = 3;
const FEED_SIZE_READS = 8;   // заголовков кадров ленты читаем разом (feedGames)
const SEARCH_MARGIN = 0.002;  // на сколько лучший кадр должен выделяться из всех у запроса сильнее, чем у нейтрального запроса;
                             // посередине между бессмыслицей и самыми слабыми словами: лишние кадры на «zzqxw» лучше, чем «ничего» на «night»
const LANG_MEMO = 8;        // игр, у которых таблица языков сцен держится в памяти
const LANG_WAIT = 4000;     // мс: дольше сцена таблицу не ждёт, показывает оригинал, а таблица достроится для следующей
const CAST_FILES = 80;      // слоёв кадров сцены для похожих сцен (cast): у «сборника» больше — похожим он всё равно не будет
const CAST_NAMES = 60;      // имён файлов кадров немой сцены в cast.json (поиск имени человека в них)
const FRAME_EXT = /\.(?:png|jpe?g|webp|webm|ogv|mp4|gif|bmp|rpgmvp|rpgmvo|ogg|m4a)_?$/i;
const THUMB_TIMEOUT_MS = 30 * 1000;
// Склейке с огромными слоями — столько же ещё на каждые FRAME_POINTS точек, что пройдёт ffmpeg (pointsOf): восемь слоёв 4000×3056 на
// медленном процессоре склеиваются 10 с, а рядом с другой работой — и полминуты. Числа в игре бывают любые, поэтому не больше десяти сроков
const FRAME_POINTS = 40e6;
const FRAME_WAITS = 10;
const HEAD_BYTES = 4096;
// Ролик-петля: не длиннее двух секунд и без звука. У игр библиотеки такие — кадры сцен по кругу
// (в Ivory Spring 250 из 252 роликов), а короткие со звуком — реплики (Mirror Lake)
const LOOP_MAX_SECONDS = 2.05;
const PROBE_TIMEOUT_MS = 10 * 1000;
// Замер, который сорвал сервер, а не файл (pixels), — ещё раз, по одному и с большим пределом: под нагрузкой 10 с не хватает и
// целой картинке. Столько замеров уже сорвалось — сервер лёг: второй раз не меряем, сборка и так не заменит прежнюю (galleryHealth.js)
const MEASURE_AGAIN_MS = 60 * 1000;
const MEASURE_LOST_MAX = 20;
// Лёгкая копия PNG для просмотра (view()): с какого размера оригинала её делаем, во сколько раз она должна быть
// меньше, чтобы стоило её держать, и до какого размера человека дожидаются (больше — отдаём оригинал, копию делаем
// фоном к следующему разу). Диск у сервера почти полон, поэтому при малом остатке копий не пишем. Следом за
// открытой картинкой готовим VIEW_AHEAD соседних
const VIEW_MIN = 256 * 1024;
const VIEW_RATIO = 0.8;
const VIEW_WAIT_MAX = 3 * 1024 * 1024;
// И сколько его ждут: нисколько. Копия большой картинки на медленном процессоре идёт 0,7–1,3 с, и даже 0,4 с ожидания каждый
// кадр ленты без копии отдавал на 0,4 с позже. Оригинал сейчас (по LAN он всегда быстрее), копия — к следующему разу; кадры ленты
// и обложки CG копии получают заранее (queueViews, prepViews). Откат — 400
const VIEW_WAIT_MS = 0;
const VIEW_MIN_FREE = 5 * 1024 ** 3;
const VIEW_AHEAD = 8;
const VIEW_TIMEOUT_MS = 120 * 1000;
// Сбой кодирования не по вине файла (таймаут под нагрузкой, kill, EBUSY) маркером не отмечаем, а пробуем снова не раньше
// чем через VIEW_RETRY_MS. Потолок view/ на игру — на случай, когда человек сам листает тысячи картинок
const VIEW_RETRY_MS = 10 * 60 * 1000;
const VIEW_DIR_MAX = 2 * 1024 ** 3;
// Копия бывает только у обычной картинки (PNG и зашифрованные): ролики, склейки (их сервер и так отдаёт WebP), JPEG, GIF и
// WebP — без неё
function viewable(rel) {
    return typeof rel === 'string' && !VIDEO.test(rel) && !rel.startsWith(CG_PREFIX) && !/\.(jpe?g|gif|webp)$/i.test(rel);
}
// Очередь копий кадров, которые лента только что отдала (queueViews): одна лента — ~430 кадров, больше двух тысяч никто не долистает
const VIEW_QUEUE_MAX = 2000;
// Проход копий по обложкам CG (prepViews): встаёт, когда все копии библиотеки вместе дошли до VIEW_PREP_MAX (диск почти полон;
// 1 ГБ). Копии того, что открыл человек или отдала лента, идут и сверх него: их держат VIEW_DIR_MAX и
// VIEW_MIN_FREE, а без них лента снова была бы PNG целиком. Один проход — не дольше VIEW_PREP_PASS_MS, остаток — следующему.
// Машина занята (загрузка выше VIEW_PREP_LOAD на ядро: CI, сборки) — пауза VIEW_PREP_PAUSE_MS
const VIEW_PREP_MAX = (Number(process.env.VIEW_PREP_MAX) || 1024) * 2 ** 20;   // в МБ
const VIEW_PREP_PASS_MS = 60 * 60 * 1000;
const VIEW_PREP_LOAD = 0.75;
const VIEW_PREP_PAUSE_MS = 30 * 1000;
// Стопки похожих (galleryNear.js): у части плиток не было миниатюр — игру пересчитываем при открытии, но не чаще раза в сутки
const NEAR_AGAIN_MS = 24 * 60 * 60 * 1000;

// Анимированный PNG: число проигрываний (acTL; 0 — без конца) и задержка последнего кадра в мс (последний fcTL).
// Не APNG, а у APNG один кадр — null: такой просто картинка
function apngInfo(data) {
    if (data.length < 8 || data.readUInt32BE(0) !== 0x89504e47) return null;
    let frames = 0; let plays = 0; let delay = 0;
    for (let at = 8; at + 8 <= data.length;) {
        const len = data.readUInt32BE(at);
        const type = data.toString('latin1', at + 4, at + 8);
        if (type === 'acTL' && len >= 8) { frames = data.readUInt32BE(at + 8); plays = data.readUInt32BE(at + 12); }
        if (type === 'fcTL' && len >= 26) {
            const den = data.readUInt16BE(at + 8 + 22) || 100;
            delay = Math.round(data.readUInt16BE(at + 8 + 20) * 1000 / den);
        }
        at += 12 + len;
    }
    return frames > 1 ? { plays, delay } : null;
}

// ffmpeg пишет в WebP-анимацию последнему кадру среднюю задержку, а не свою: берём из PNG. Длительность кадра — 3 байта
// в конце заголовка ANMF (после X, Y, ширины и высоты по 3 байта)
function setLastFrameDelay(webp, ms) {
    if (!(ms > 0) || webp.length < 12) return webp;
    let last = -1;
    for (let at = 12; at + 8 <= webp.length;) {
        if (webp.toString('latin1', at, at + 4) === 'ANMF') last = at;
        at += 8 + webp.readUInt32LE(at + 4) + (webp.readUInt32LE(at + 4) & 1);
    }
    if (last < 0) return webp;
    webp.writeUIntLE(Math.min(ms, 0xffffff), last + 8 + 12, 3);
    return webp;
}
// Сколько кадров листа анимации склеивает один ffmpeg (запрошенный и следующие за ним в альбоме) и сколько таких пачек
// заводим вперёд
const FRAME_BATCH = 8;
const FRAME_BATCHES = 3;
// Склейка кадра на помощнике (framePlan, frameSources): источники кадра в сумме больше этого склеивает сам сервер, в памяти ключей «файл → sha256» — не больше SRC_MEMO, ждать образцы распознавания у судьи — не дольше SAMPLE_WAIT_MS,
// старые временные файлы склейки убираются через TIDY_MS
const FRAME_SOURCE_MAX = 16 * 1024 * 1024;
const SRC_MEMO = 50000;
const SAMPLE_WAIT_MS = 10 * 60 * 1000;
// Свой прогон кадра в проходе — не дольше OWN_WAIT_MS (ход кадров отдаёт застрявшее раньше, FrameTurns); проход стоит — ответы, что уже
// пришли, пишутся в файл раз в PASS_HOLD_MS
const OWN_WAIT_MS = 15 * 60 * 1000;
const PASS_HOLD_MS = 60 * 1000;
const TIDY_MS = 10 * 60 * 1000;
// Кэш замеров пишется целиком или не пишется: оборванная запись (убитая сборка, диск полон) оставляла половину JSON, и следующая
// сборка принимала её за «нет замеров» и мерила всё заново. Свой временный файл на процесс — две записи не склеятся; остаток
// после обрыва убирает tidy (имя `<файл>.<pid>.tmp`)
async function writeAtomic(file, text) {
    const tmp = `${file}.${process.pid}.tmp`;
    try {
        await fsp.writeFile(tmp, text);
        await fsp.rename(tmp, file);
    } catch (e) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw e;
    }
}
// Отметка файла склеек в карте миниатюр (thumbMap): rename её сохраняет, перезапись меняет. Впереди — знак формулы имён (текст
// thumbPath и thumbNames): поменяли формулу — прежние карты не подходят, хоть склейки те же, иначе отдавали бы старые имена
let thumbRev = '';
const scenesStamp = (st) => {
    thumbRev = thumbRev || crypto.createHash('sha1').update(`${GalleryService.prototype.thumbPath}\n${GalleryService.prototype.thumbNames}`).digest('hex').slice(0, 8);
    return `${thumbRev}:${st.size}:${st.mtimeMs}`;
};
// Набор файлов игры из сообщения процесса сборки ({ print, extra, at }) — только правильного вида: из него пишется пометка (commitIndex)
const filesOf = (f) => (f && [f.print, f.extra].every((x) => typeof x === 'string' && /^[0-9a-f]{16}$/.test(x)) && Number.isSafeInteger(f.at) && f.at > 0 ? { print: f.print, extra: f.extra, at: f.at } : null);
// Ответ builtAtOf: filesAt — только у оглавлений, собранных с версией файлов (у прежних его нет, и ответ прежний — { builtAt })
const builtOf = (x) => (x.filesAt > 0 ? { builtAt: x.builtAt, filesAt: x.filesAt } : { builtAt: x.builtAt });
// Распознавание (galleryVision.js): альбом CG, где ни один из VISION_SAMPLES кадров не похож на сцену больше чем на
// VISION_SCENE, — экран игры (меню, карточка, фон без людей, карта, титры): из CG — во «Всё»
const VISION_SCENE = 0.4;
const VISION_SAMPLES = 3;
const VISION_FAILED = -1;
// Сцену-панель (galleryScenes.panelStack: детали без CG) переводим из «Персонажей» в CG увереннее, чем оставляем CG:
// портрет с лицом поверх не должен стать сценой
const VISION_PROMOTE = 0.6;
// Проб-групп на игру (по три кадра); добавочные кадры PROBE_REST считаются в тех же кадрах, а не отдельной пробой
const PROBE_MAX = 400;
// Кадров группы-панели сверх первых трёх проб, которые распознавание судит, если три ответили «нет»
const PROBE_REST = 24;
// Склейку на «окне» обрезаем по нему, если окно занимает меньше этой доли экрана
const CROP_MAX = 0.6;
// Сцены игры, собранные её кодом: команд, что показывают картинки мимо «Показать картинку» (скрипт или команда плагина, которой мы
// не знаем), не меньше OWN_CALLS; CG-альбомов не меньше OWN_CG, а сцен из событий меньше их доли OWN_SHARE
const OWN_CALLS = 10;
const OWN_CG = 20;
const OWN_SHARE = 0.1;
const OWN_KNOWN = /^\s*(?:PA_|SV_|MP_|EPDS_|ピクチャのアニメーション|MoviePicture)/i;
const PORTRAIT_SET = 3;       // портретов одного размера в папке и больше — один альбом
const LAYER_NUMBERS = 4;      // номеров слоёв в начале имён файлов папки и больше — папка слоёв одной сцены
// Альбом по имени больше этого — набор, а не сцена: делим по следующей части имени
const BIG = 120;
// Папка позы (детали героини, которые игра собирает кодом) — от стольких картинок
const POSE_MIN = 40;
// Альбом по имени с номерами «сцена+кадр» делим по сцене от стольких картинок
const NUM_SPLIT = 24;
// Петли одного события от стольких роликов — по наборам имён
const LOOP_GROUP = 8;
// Соседние картинки одной сцены: отпечатки dHash различаются не больше чем на столько бит из 64
const DHASH_NEAR = 22;
// Вспышка или затемнение — по имени и почти пустому файлу (байт на точку)
const FLAT_NAME = /^(?:white|black|fade|flash|blank|whiteout|blackout|transition)(?:[_\-\s]?(?:out|in))?(?:[_\-\s]?\d+)?$/i;
const FLAT_BYTES = 0.02;
// Сплошная картинка без прозрачности реже DENSE — кадр сцены, только если разброс яркости по миниатюре 32×24 от такого (flatShare).
// Кадры сцен Briar Gate — 45; логотип кружка — 34, обучение на тёмном фоне — 23, фон титров — 14, закат — 26
const FLAT_OPAQUE_SPREAD = 40;
// Мусор среди CG («END», титры на чёрном, пустой фон под текст, заливка): разброс яркости ниже JUNK_FLAT — одноцветное; средняя
// яркость (0…255) ниже JUNK_DARK при разбросе ниже JUNK_TEXT — почти чёрное поле с надписью. Пороги — как у «Из игры»
// (services/gameCg.js: DARK, FLAT), по миниатюре 32×24; настоящие кадры на прозрачном (врезки) — яркость от 15 при разбросе от 30
const JUNK_FLAT = 8;
const JUNK_DARK = 12;
const JUNK_TEXT = 24;
// Почти пустой «персонаж» (junkAlbums): видно меньше такой доли холста (у деталей — до 0,036, у фигур — от 0,1). Меряем только те
// альбомы, где все файлы легче FAINT_BYTES байт на точку, — фигура столько не весит
const FAINT_SEEN = 0.04;
const FAINT_BYTES = 0.06;
const JUNK_FRAMES = 4;   // мусор — альбом из нескольких кадров (затемнение, «END»); большие альбомы — сцены, их не меряем
// Сколько байт читаем, чтобы найти одинаковые картинки под разными именами, и сколько — с каждого края файла для
// отпечатка
const DEDUPE_BYTES = 768 * 1024 * 1024;
const DEDUPE_SAMPLE = 64 * 1024;
// 28: у альбомов событий с репликами или звуком — флаг script (сценарий для плеера сцены: кадры анимаций, эффекты экрана,
// голоса), сценарии — в папке своей сборки (index.scripts)
// 29: полные составные картинки, размер экрана по последнему плагину, гостевые сцены анимаций (поздние события),
// альбомы и сцены Live2D, вложенные \V-имена и строчные коды
// 30: движущиеся картинки (APNG, GIF, WebP) в альбоме вместе с неподвижными — своим альбомом «#loop», а не весь альбом «Анимации»
// 31: у альбомов сцен — событие-источник (ev): по нему «Найдено в игре» сверяет сцены с «Путём» человека
// 33: склейка из прозрачной CG берёт под себя плотный фон во весь экран и всё между ними (composeFrames, «пол»)
// 34: сценарии с ветками выбора (шаг choice: c, b; метка join)
// 35: лица на склейках — строки в «Если», ручки картинок в скриптах, склеенные картинки, цепочки «Если» над основой,
// размер экрана по CG в 50 %, обложки по закрытию экрана, свои ролики у сцен, мелкие петли — интерфейс, позы из кода игры
// 36: основа-CG под деталями панели, детали после развилки в её кадрах, наборы наложений по флажкам не разом,
// оценка распознавания прежнего вида кадра
// 37: пол под вырезкой (фон с дырами, фон в папке «UI …» из немногих сцен), вырезки без пола — в «Слои», сцена держит свои целые кадры
// 38: имя картинки из неизвестной функции — по началу, кадры под репликами из таблиц, врезки в рамке — CG, рабочий .png вместо битого двойника
// 39: кадр с почти прозрачной основой (предзагрузка, начало проявления) — не обложка
// 40: картинки, зашифрованные плагином Art Encrypter (utils/rpgCrypt.js), — с размером, а не все в «Прочем»
// 41: CG поверх карты — стирание диапазоном, бюсты плагинов — портреты, комната из карты под
// прозрачной фигурой, склейка в разрешении CG
// 42: темп и порядок кадров анимаций (seq, delays) по плагину, списки и цепочки узлов Drill, кадры из папки плагина
// PictureAnimation, анимации спрайтов карты, plugins.js как данные, сценарий анимации только со своей страницы
const INDEX_VERSION = 42;
// Отметка сборки с границами клипов у анимаций событий (clips, once): оглавление без неё пересобирается без смены INDEX_VERSION
// (kindStale), поэтому тут не версия, а константа
const CLIP_CUTS = 1;
// Отметка «мягкой» пересборки: галереи со сценами, собранные до сборки в своём процессе, теряли часть
// сцен (ceWrites) и могли отдавать 404 склеек во время пересборки. Они пересобираются раз, по одной, когда людей нет (refresh), —
// только когда включена сборка в своём процессе: в процессе API такая пересборка держала бы сервер десятки секунд.
// Как CLIP_CUTS — без смены INDEX_VERSION, прежнее оглавление отдаётся, пока строится новое. Поднимать, когда меняется разбор
// сцен (galleryScenes.js), а не картинки: устаревают только галереи со сценами (для всех — RULES_BUILD).
// 1: сборка в своём процессе
// 2: звук и выборы сцен: музыка карты, голоса из плагинов, звуки по таблицам, позы advanced_pictures, выборы, которые решают
// позже, бюджет прогонов веток, LL_GalgeChoiceWindow, отметка e у меню с пустыми другими вариантами (плеер проходит его молча)
// 3: анимации, которых не хватало: петли параллельных страниц со вступлением и сменой кадра по соседним номерам — в сценах
// и альбомах «#par», направление тряски (плагин игры, DirectivityShake), спрайты карты на листах плагинов кадров (MoreCharacterFrames,
// GALV_CharacterFrames) и темп StepSpeed, анимация без сырой основы под склейками-окнами (dropBaseFrame). Игра без сцен, но с
// плагином кадров тоже собирается раз заново: альбомы спрайтов на его листах появились с этой отметкой. Там же —
// петли своего маршрута поворотов на обычных листах «$» (Marble Vale): событие — альбом, страница-стадия — клип
// 4: петли страниц как в игре: застывший кадр окошка-врезки поверх готовой CG в альбом CG не идёт (CG остаётся чистой),
// петля останавливается, когда сцена стирает картинки, альбом-кадр петли без реплик — не сцена
const SCENES_BUILD = 4;
// Отметка правил для всех галерей, со сценами и без: порядок и названия, обложки, «Без сцены», враги и лица. Как SCENES_BUILD — мягкая:
// прежнее оглавление отдаётся, пока строится новое, по одной игре, когда людей нет
// 1: качество галереи: режимы наложения, параллельные страницы под репликами, кадры без сплошной основы, размер экрана,
// порядок сцен по списку самой игры, группа врагов и крупных лиц
// 2: сцены как в игре: убранная картинка темнеет, а не висит яркой, картинки проявляются и едут; длинные ветки выбора — своими
// файлами; внешность героини, которую выбирает игрок, — все сцены в одном виде
// 3: сцены, которых не хватало: несколько сцен одной анимации, сцена в копиях, разговор в «иначе» — гостями альбома, у гостей — ветки
// выбора; фон в несколько слоёв и звук новой карты внутри сцены
const RULES_BUILD = 3;
// Все отметки правил одной строкой: оглавления с разными отметками сравнивать нельзя — новое законно другое (galleryHealth.judge).
// Новая общая отметка — сюда же. rulesOf — ещё и отметки, которые есть не у каждой игры
const RULES = [INDEX_VERSION, CLIP_CUTS, SCENES_BUILD, RULES_BUILD].join('.');
const rulesOf = (index) => [[index.v, index.clipCuts, index.scenesBuild, index.rulesBuild].join('.'), index.codeCg || '', index.packed || ''].join(' ');
// Вызов Spine-плагина в скрипте события (PKD Spine2DPlayer, PictureSpine): такие события без картинок читаем отдельно (readSources)
// и Live2D (PictureLive2D, Live2DInterfaceMZ) — они идут теми же слоями
const SPINE_CALL = /\b(?:CreateSAnim|SAnim|RemoveSAnim)\s*\(|\$gameScreen\s*\.\s*(?:spine|live2d)\s*\(/;
const callsSpine = (list) => list.some((x) => x && (((x.code === 355 || x.code === 655) && SPINE_CALL.test(String(x.parameters?.[0]))) || (x.code === 357 && x.parameters?.[0] === 'Live2DInterfaceMZ')));
const SPINE_SOURCES_MAX = 1500; // событий только со Spine или Live2D на игру: каждое разбирается отдельно, у испорченных данных предела нет (у Amber Lane — 530: кирпичи Live2D зовут десятки карт)
const SCENES_MAX = 40;       // сцен-гостей на альбом: больше в одном списке выбора не нужно (и файлов сценариев — не тысячи)
const SCRIPT_BYTES = 256 * 1024; // файл сценария с ветками выбора: сверх — самые длинные ветки своими файлами (без веток самый большой — 131 КБ у Amber Crown)
// Таблицы реплик плагина DialogFromCSVwithPic (data/*.csv): на файл, на все и сколько файлов. У единственной такой игры
// 166 файлов на 2,2 МБ — пределы только от испорченных данных
const CSV_MAX = 4 * 1024 * 1024;
const CSV_TOTAL = 32 * 1024 * 1024;
const CSV_FILES = 1000;
// Подсказка со стороны (файл cloudPath рядом с оглавлением, если он есть): альбом «Слоёв» или «Прочего», чьи картинки она считает CG,
// — в CG. Это CG без фона: края прозрачные, и по замеру непрозрачности он выглядел слоем (Clockwork Vale — 166 таких)
const CLOUD_PROMOTE = new Set(['layer', 'other']);
const RANK = { video: 6, animation: 5, cg: 4, portrait: 3, backdrop: 2, layer: 1, other: 0, engine: -1 };
// Готовые картинки из слоёв (galleryScenes.js, composeFrames): их «файлы» — не файлы игры, а «@cg/<отпечаток набора
// слоёв>», которые склеивает ffmpeg. Отпечаток — по составу: та же картинка после пересборки — тот же адрес (избранное
// не теряется); слои сменились — новый адрес ищет movedFrames. Описание слоёв — рядом с оглавлением, gallery-scenes.json
const CG_PREFIX = '@cg/';
// Кадр листа анимации (cell) — тоже в отпечатке; у прочих слоёв его нет, и адреса прежних склеек не меняются. Слой без режима
// наложения (layerKey) — он же для сверки склеек прежней и новой сборки (movedFrames)
const layerKey = (l) => {
    const k = [l.rel, l.x, l.y, l.o, l.zx, l.zy, l.op];
    if (l.cell) k.push([l.cell.i, l.cell.n, l.cell.dir]);
    return k;
};
// Режим наложения (b) — в отпечатке только у слоя, у которого он есть: адреса всех прочих склеек прежние. В сверке сборок его нет:
// тот же кадр, у слоя которого режим только теперь прочитали, — тот же кадр, и сердечко переезжает
const drawKey = (l) => { const b = compose.blendOf(l); return b ? [...layerKey(l), b] : layerKey(l); };
const cgHash = (layers) => crypto.createHash('sha1').update(JSON.stringify(layers.map(drawKey))).digest('hex').slice(0, 20);
// Кадр с полом из карты (комната под прозрачной фигурой, mapFloor.js): пол — не слой, слои кадра прежние, а адрес — от слоёв и
// ключа пола (та же фигура в другой комнате — другой кадр). Без пола — прежний cgHash
const frameHash = (layers, floor) => (floor && floor.key ? crypto.createHash('sha1').update(`${JSON.stringify(layers.map(drawKey))}\n${floor.key}`).digest('hex').slice(0, 20) : cgHash(layers));
// Описание полов рядом со слоями в gallery-scenes.json: хэш кадра → { key, map } (map — камера для mapFloor.renderFloor). Ключ
// не похож на хэш кадра: читатели слоёв по хэшу его не видят
const FLOORS = '~floors';
// Склейка в разрешении CG: хэш кадра → k (во сколько раз склейка больше экрана). Правило отрисовки, а не часть кадра:
// адрес кадра от него не меняется, меняется только файл готовой склейки
const HIRES = '~hires';
// Слой пола при склейке: «файл» — PNG в floorDir игры, а не картинка игры (renderFrames и frameSources читают его оттуда)
const FLOOR_REL = '@floor/';
// Файлы, которые можно спросить по оглавлению (resolve). parts — файлы слоёв склеек, которых нет в альбомах (основа под слоями, кадр листа
// анимации): их читает склейка
const indexFiles = (index) => [index.albums.flatMap((a) => a.files), index.parts, index.spineFiles, index.live2dFiles, index.looks?.files].flatMap((x) => (Array.isArray(x) ? x : []));
// Слои кадра hash и экран в разрешении CG (HIRES, k): всё, от чего вместе с полом (floorLayer) зависит имя файла склейки (frameOut). Зовут и
// drawOf, и уборка ничьих картинок (liveNames): второй копии правила быть не должно — разойдись они, стёрся бы живой кадр
function enlarged(hash, layers, all, screen) {
    const k = Math.min(HIRES_MAX, Math.max(1, Number(all?.[HIRES]?.[hash]) || 1));
    if (k === 1) return { k, layers, size: screen };
    const big = (v) => Math.round((Number(v) || 0) * k * 1000) / 1000;
    return {
        k, size: { w: Math.round(screen.w * k), h: Math.round(screen.h * k) },
        layers: layers.map((l) => ({ ...l, x: big(l.x), y: big(l.y), zx: big(l.zx ?? 100), zy: big(l.zy ?? 100), ...(Array.isArray(l.crop) ? { crop: l.crop.map((v) => Math.round((Number(v) || 0) * k)) } : {}) })),
    };
}
// Слой пола: файл рисован в целом масштабе (Math.ceil(k)), на экран ложится в k раз крупнее обычного
function floorLayer(file, k) {
    const z = Math.round(100 * k / Math.ceil(k) * 1000) / 1000;
    return { rel: `${FLOOR_REL}${path.basename(file)}`, x: 0, y: 0, zx: z, zy: z, op: 255 };
}
// Обложка прозрачного ролика — под своим именем (thumbOf)
const alphaRel = (rel) => `${rel}\nalpha`;
// Поля слоя в рецепте для браузера (recipes): только то, что нужно для рисования. name и прочее из сборки не уходят
const DRAW_FIELDS = ['rel', 'x', 'y', 'o', 'zx', 'zy', 'op', 'b', 'cell', 'crop'];
// Вторая часть версии для устройства (workVersion) — склейки и их вид. Поменяли вид миниатюр (thumbPath) или рецептов (recipes) —
// допишите сюда знак: браузеры возьмут склейки и миниатюры заново, файлы игры у них останутся
const DRAW_REV = '';
// ETag по размеру и времени файла, как у sendFile: без него Express считает SHA-1 по всему телу ответа image() — на каждый
// повторный запрос, даже когда ответ 304. mtime.getTime(), а не floor(mtimeMs): Node округляет дробные миллисекунды, и метка
// совпадает с меткой sendFile (/raw) того же файла
const statTag = (st) => `W/"${st.size.toString(16)}-${st.mtime.getTime().toString(16)}"`;

// Склейки прежней сборки, которых в новой нет, → их новый адрес (хэш → хэш; gallery-moved.json рядом с оглавлением). Сердечко
// «Избранного» хранит адрес склейки, а адрес — по составу слоёв: сборка подложила под кадр фон или фигуру, убрала эффект — и он
// другой. Тот же кадр — склейка, где все прежние слои на своих местах (добавили новые), иначе — склейка целиком из прежних слоёв,
// если общих не меньше двух и не меньше половины (убрали лишний). Из нескольких — с наибольшим числом общих слоёв, потом с
// наименьшим числом своих, потом первая в альбомах. Убрали много лишнего (набор наложений, где было три слоя и больше, а осталась
// основа с частью слоёв): общих меньше половины, но склейка целиком из прежних слоёв, с той же основой (первый слой — по
// отпечатку, не любой общий) и в ней не меньше двух слоёв — это тот же кадр без наложений; ищется, только если прежние правила
// ничего не нашли. Склейка из одного слоя и тут не берётся — только основа без слоёв, см. следующее. По одному слою (верхнему, основе) не сводим: верхним бывает общий для всех
// кадров свет, основой — фон, и сердечко ушло бы на другую позу. Поэтому и склейка из одного слоя (кадр листа, обрезка) не
// переезжает: её слой «весь на месте» в любой склейке с ним. Склейку, что распалась на отдельные файлы, — тоже: любой её слой —
// уже другая картинка. before, after — хэш → слои (built.frames), shown — хэши склеек нового оглавления по порядку альбомов,
// was — прежние переезды: их ведём дальше по цепочке.
// Исключение — склейка, с которой ушли только картинки интерфейса (окно сайта и плашка продавца поверх кадра ролика: сборка
// научилась стирать их диапазоном): её основа на своём месте целым файлом в новом оглавлении (wholes), а прочие слои — не слои
// сцены (kindOf: не CG, не слой, не фон), — тот же кадр; адрес — путь файла. Фон под фигурой так не переезжает: фигура — слой сцены.
// Из найденных первым делом — сколько прежних слоёв вида CG (kindOf; и кадр анимации) склейка сохранила, и только потом — сколько
// общих: сердечко с кадра «CG + фигуры поверх» уходит на ту же CG без фигур, а не на одни фигуры поверх пустого экрана (CG ушла в анимацию)
function movedFrames(before, after, shown, was = {}, wholes = null, kindOf = null) {
    const keysOf = (layers) => new Set((Array.isArray(layers) ? layers : []).map((l) => JSON.stringify(layerKey(l || {}))));
    const listed = new Set(shown);
    const order = new Map();
    const byLayer = new Map();
    for (const h of shown) {
        if (order.has(h) || !after?.[h]) continue;
        const keys = keysOf(after[h]);
        order.set(h, { i: order.size, n: keys.size, f: JSON.stringify(layerKey(after[h][0] || {})), keys });
        for (const k of keys) (byLayer.get(k) || byLayer.set(k, []).get(k)).push(h);
    }
    const out = {};
    // Тот же кадр слой в слой (тот же список, только с полом из карты — другой адрес): и склейка из одного слоя или с повтором слоя
    const exact = new Map();
    for (const h of shown) if (after?.[h] && !exact.has(JSON.stringify(after[h].map(layerKey)))) exact.set(JSON.stringify(after[h].map(layerKey)), h);
    for (const [h, layers] of Object.entries(before || {})) {
        const same = !listed.has(h) && Array.isArray(layers) && exact.get(JSON.stringify(layers.map((l) => layerKey(l || {}))));
        if (same && same !== h) { out[h] = same; continue; }
        const old = keysOf(layers);
        if (listed.has(h) || old.size < 2) continue;
        // Общие слои — по указателю «слой → склейки с ним»: склеек в игре тысячи, а слоёв у кадра — единицы
        const common = new Map();
        for (const k of old) for (const t of byLayer.get(k) || []) common.set(t, (common.get(t) || 0) + 1);
        const cgKeys = kindOf ? (Array.isArray(layers) ? layers : []).filter((l) => l && l.rel && ['cg', 'animation'].includes(kindOf(l.rel))).map((l) => JSON.stringify(layerKey(l))) : [];
        let best = null;
        for (const [t, c] of common) {
            const { i, n, keys } = order.get(t);
            if (c < old.size && !(c === n && c >= 2 && 2 * c >= old.size)) continue;
            const g = cgKeys.filter((k) => keys.has(k)).length;
            if (!best || g > best.g || (g === best.g && (c > best.c || (c === best.c && (n < best.n || (n === best.n && i < best.i)))))) best = { t, c, n, i, g };
        }
        // Убрали много лишнего (набор наложений: на кадр лежали все разом, а теперь ни одного): общих меньше половины, но новая склейка
        // целиком из старых слоёв и с той же основой — тот же кадр без наложений. Основа общая и первая, а не любой слой: так сердечко
        // не уйдёт на другую позу из-за общего для всех кадров света
        if (!best && old.size >= 3) {
            const base = JSON.stringify(layerKey(layers[0] || {}));
            for (const [t, c] of common) {
                const { i, n, f } = order.get(t);
                if (c !== n || n < 2 || f !== base) continue;
                if (!best || c > best.c || (c === best.c && i < best.i)) best = { t, c, n, i };
            }
            // Сменилась только основа (вместо подложки — фигуры, которые под ней потерялись): все прочие слои на месте, и их не
            // меньше трёх — это поза целиком, а не общий свет. Основа — сама CG: под теми же слоями уже другая картинка, не она
            if (!best && old.size >= 4 && !cgKeys.includes(base)) {
                for (const [t, c] of common) {
                    const { i, n, keys } = order.get(t);
                    if (c !== old.size - 1 || keys.has(base)) continue;
                    if (!best || n < best.n || (n === best.n && i < best.i)) best = { t, c, n, i };
                }
            }
        }
        if (best) { out[h] = best.t; continue; }
        const b = layers[0];
        // Основа — на месте экрана (масштаб любой: CG вдвое больше экрана игра кладёт в 50 %, целым файлом она та же)
        if (wholes && kindOf && old.size >= 2 && b && b.rel && wholes.has(b.rel) && !b.cell && !Array.isArray(b.crop) && !(Number(b.x) || 0) && !(Number(b.y) || 0)
            && Number(b.zx ?? 100) > 0 && Number(b.zy ?? 100) > 0 && Number(b.op ?? 255) >= 255
            && layers.slice(1).every((l) => l && l.rel !== b.rel && !['cg', 'layer', 'backdrop', 'animation'].includes(kindOf(l.rel)))) out[h] = b.rel;
        // CG поверх подложки (чёрный лист, комната) теперь лежит в альбоме сама: тот же кадр без подложки. Другой CG или персонажа под ней нет
        const top = layers.at(-1);
        if (!out[h] && wholes && kindOf && old.size >= 2 && top?.rel && wholes.has(top.rel) && kindOf(top.rel) === 'cg' && !top.cell && !Array.isArray(top.crop) && Number(top.op ?? 255) >= 255
            && layers.slice(0, -1).every((l) => l && l.rel !== top.rel && !['cg', 'portrait', 'animation'].includes(kindOf(l.rel)))) out[h] = top.rel;
    }
    for (const [from, to] of Object.entries(was || {})) {
        if (listed.has(from) || from in out) continue;
        const now = order.has(to) ? to : wholes && wholes.has(to) ? to : out[to];
        if (now && now !== from) out[from] = now;
    }
    return out;
}

// Другие размеры «во весь экран» у игры, где картинки в двойном размере (Pine Crest: окно 1110×624, а CG 2220×1248 и 816×624 —
// область интерфейса): записанный размер и область интерфейса, если они мельче найденного по картинкам. Только когда картинки
// крупнее записанного в полтора раза и больше: растянутый плагином экран (Clockwork Vale 2, ×1,25) своих размеров не меняет
function altScreens(screen, note) {
    const out = [];
    const smaller = (x) => x && x.w <= screen.w && x.h <= screen.h && (x.w < screen.w || x.h < screen.h);
    const push = (x) => { if (smaller(x) && !out.some((y) => y.w === x.w && y.h === x.h)) out.push({ w: x.w, h: x.h }); };
    if (note.base && screen.w >= 1.5 * note.base.w && screen.h >= 1.5 * note.base.h) push(note.base);
    // Область интерфейса уже окна (816 из 1110): CG игры ложатся на неё, а не на окно
    if (note.ui && note.base && note.ui.w < note.base.w) push(note.ui);
    return out;
}

// Сколько в событиях команд, что показывают картинки мимо «Показать картинку»: скрипт с showPicture или команда плагина, чьё
// имя мы не знаем, а в аргументах — имя картинки игры (pics: имя → файл)
function ownSceneCalls(sources, pics) {
    let n = 0;
    for (const src of sources || []) {
        for (const c of src.list || []) {
            if (!c || !c.parameters) continue;
            const text = String(c.parameters[0] ?? '');
            if ((c.code === 355 || c.code === 655) && /showPicture|\.picture\(|\bpictures\s*\[/.test(text)) n++;
            else if (c.code === 356 && !OWN_KNOWN.test(text) && text.trim().split(/\s+/).slice(1).some((w) => pics?.has(String(w).replace(/\\+/g, '/').toLowerCase()))) n++;
        }
    }
    return n;
}

function screenOf(system) {
    const w = Number(system?.advanced?.screenWidth) || 816;
    const h = Number(system?.advanced?.screenHeight) || 624;
    return { w, h };
}

// Фоны карт (parallaxes) и боёв — «Фоны», хоть и во весь экран. Так же картинки с именем фона
const BACKDROP_DIRS = new Set(['parallaxes', 'battlebacks1', 'battlebacks2']);
const BACKDROP_NAME = /^(bg|back|battle|effect|fog|sky|cloud|title|window|menu|map)|background|背景/i;
const BACKDROP_SUB = /^(?:backgrounds?|backs?|bgs?|背景|haikei|parallax(?:es)?)$/i;
// Папка фонов и глубже: «pictures/Background/…» (Wren), «pictures/bg/…». Фон из такой папки — фон, а не по имени
const inBackdropDir = (rel) => BACKDROP_DIRS.has((rel.split('/')[1] || '').toLowerCase()) || rel.split('/').slice(2, -1).some((d) => BACKDROP_SUB.test(d));

// Папки плагинов с интерфейсом и эффектами: меню, HUD, погода, частицы, мини-игры. Не картинки игры
const UI_DIR = /(?:^|[_\-])(?:ui|hud|weather|fogs?|particles?|choices?|indicators?|transitions?|bosshp|actorhud|live2d|messageBtn|textBigImg)(?:[_\-]|$)|^(?:fogs|particles|choices|menus|weather|transitions|eventindicators|dslot|slotmachine|highlow|tpoker|tblackjack|dice|bosshp|actorhud|battlehud|actor_picture_cm)$/i;
const isUiDir = (rel) => {
    const dir = rel.split('/')[1] || '';
    return !/^(pictures|titles\d?|parallaxes|movies)$/i.test(dir) && UI_DIR.test(dir);
};

// Стандартные ресурсы RPG Maker (титулы и фоны карт из комплекта): их ставят в десятки игр без изменений. Узнаём по
// папке, имени и размеру — тому же, что у автора комплекта; у зашифрованных (.rpgmvp, .png_) 16 байт заголовка не считаем (ART-шифр в RTP не встречается)
const RTP = new Set(require('./galleryRtp.json'));

// Фоновая работа галереи (обложки заранее, распознавание) — в своём контексте: её ffmpeg встаёт в очередь после
// запросов того, кто листает галерею, и занимает не больше одного места. Иначе картинка, которую открыли, ждала
// за сотнями обложек, и при быстром листании следующая не успевала
const background = new AsyncLocalStorage();
const inBackground = (fn) => background.run(true, fn);

// Первые кадры кругов анимации (clips — позиции начала кругов в порядке показа): так считает clipView в окне — через seq, если он
// есть. Нет годных clips (меньше двух, не с нуля, не по возрастанию, за пределом показа) — альбом одной плиткой, пусто
function clipFirsts(a) {
  const c = a.clips;
  const order = Array.isArray(a.seq) && a.seq.length >= 2 ? a.seq : null;
  const total = order ? order.length : a.files.length;
  if (!Array.isArray(c) || c.length < 2 || c[0] !== 0) return [];
  for (let k = 1; k < c.length; k++) if (!Number.isInteger(c[k]) || c[k] <= c[k - 1] || c[k] >= total) return [];
  return c.map((from) => a.files[order ? order[from] : from]).filter(Boolean);
}

// Вектор картинки для поиска (512 чисел, длина 1) — по байту на число: сравнению по смыслу точности хватает, а на
// кадр уходит 0,7 КБ вместо 4 КБ. Числа единичного вектора малы (до ~0,4), поэтому масштаб 200, а не 127
const EMBED_SCALE = 200;
const EMBED_SIZE = 512;
// Сколько игр держит поиск в памяти: векторы всех кадров игры — до нескольких МБ, вся библиотека — десятки
const SEARCH_GAMES = 200;
// Сколько поиск не спрашивали, когда эти векторы отпускаем: около 0,7 КБ на кадр, на большой библиотеке — сотня МБ, почти
// столько же, сколько сам сервер на простое. Прочитать файлы заново — секунды на первый запрос
const SEARCH_IDLE_MS = 30 * 60 * 1000;
// Тег считается у игры от стольких кадров: на одном кадре это чаще ошибка разметчика
const TAG_MIN_FRAMES = 2;
const INSIDE_TAGS = 12;
// Картинок одной игры в начале выдачи, дальше — после остальных игр: иначе одна игра с сотней похожих кадров занимает
// всю страницу
const SEARCH_CAP = 4;
// Разбор кадров для поиска (picturePass) пишет файл раз в столько кадров: перезапуск сервера продолжит с места
const PASS_SAVE = 50;
const PASS_KINDS = ['embeds', 'tags', 'faces'];   // очереди разбора кадров (queuePictures)
const RATE_MS = 5 * 60 * 1000;      // отметки кадров очереди разбора: по ним скорость и «около …» в «Настройках» (pictureQueue.js)
// Лица в сценах: кадров на альбом, файл — каждые столько кадров (кадр идёт секунды). Лиц на кадр, наименьший кадр и яркость
// обрезки — в galleryFaces.js: их применяет тот, кто режет, и помощник разбора тоже
const FACE_FRAMES = 2;
const FACE_SAVE = 5;
// Альбомов, где из людей только спрятанная из ряда главная (leadRows), — на игру не больше стольких (faceFrames)
const FACE_LEAD = 12;
const packEmbed = (e) => Buffer.from(Int8Array.from(e, (x) => Math.max(-127, Math.min(127, Math.round(x * EMBED_SCALE))))).toString('base64');
const unpackEmbed = (b64) => new Int8Array(Buffer.from(b64, 'base64'));
const cosine = (a, b) => { let d = 0; for (let i = 0; i < a.length; i++) d += a[i] * b[i]; return d / (EMBED_SCALE * EMBED_SCALE); };
// Очередь на size мест: сначала запросы человека, фон — когда место свободно и фона сейчас нет
// bgMax — сколько мест фон может занять сразу: одно, а при помощнике разбора в «Быстро» — два (pictureWork.js)
function lane(size) { return { size, jobs: 0, bgJobs: 0, bgMax: 1, front: [], back: [] }; }
// Ответ take — «фоновое ли место»: его же отдают в give
function take(l) {
    const bg = !!background.getStore();
    if (l.jobs < l.size && (!bg || (l.bgJobs < l.bgMax && !l.front.length))) { l.jobs++; if (bg) l.bgJobs++; return Promise.resolve(bg); }
    return new Promise((resolve) => (bg ? l.back : l.front).push(resolve));
}
function give(l, bg) {
    l.jobs--;
    if (bg) l.bgJobs--;
    if (l.front.length) { l.jobs++; l.front.shift()(false); return; }
    while (l.back.length && l.jobs < l.size && l.bgJobs < l.bgMax) { l.jobs++; l.bgJobs++; l.back.shift()(true); }
}
// Повторные замеры (pixels): по одному, пока сервер занят
const measureLane = lane(1);
// Человек ждёт то, что начал фон (тот же кадр склейки): фоновые заявки встают в общую очередь
function boost(l) {
    l.front.push(...l.back.splice(0));
}
const isRtp = (rel, size) => {
    const m = /^img\/(titles1|titles2|parallaxes)\/([^/]+)\.(png|rpgmvp|png_)$/i.exec(rel);
    return !!m && RTP.has(`${m[1].toLowerCase()}/${m[2].toLowerCase()}:${/^png$/i.test(m[3]) ? size : size - 16}`);
};

// Свои враги и крупные лица (extraAlbums): в папках движка больше мелочи и рисунков из комплекта RPG Maker, поэтому берём только
// картинки от EXTRA_MIN точек по обеим сторонам. Комплектных врагов узнаём по имени и размеру картинки: байты у них бывают другие —
// игры пережимают свои файлы; «SF_…» — всегда комплект. Лист лиц (4×2 клетки, вдвое шире высоты) — не крупное лицо. Файл легче
// EXTRA_EMPTY байта на точку — пустой холст: враг, которого рисует плагин или картинка боя
const EXTRA_DIRS = ['enemies', 'sv_enemies', 'faces'];
const EXTRA_MIN = 300;
const EXTRA_EMPTY = 0.02;
const isExtra = (dir, name, { w, h, size }) => w >= EXTRA_MIN && h >= EXTRA_MIN && size >= EXTRA_EMPTY * w * h
    && (dir === 'faces' ? w !== 2 * h : !/^SF_/i.test(name) && !RTP.has(`enemies/${name.toLowerCase()}:${w}x${h}`));

// Стоячий портрет по имени: «tachie», «tati1_…» (立ち絵 латиницей), «立ち絵»
const STANDING = /(?:^|[_\-/ ])(?:tachie?|tati(?:e)?)(?:[_\-/ ]|\d|$)|立ち?絵|立绘/i;
// Плагин стоячих картинок и портретов в окне (LL_StandingPicture, …Tachie…, PictureMessage): картинки из его параметров,
// которых события сами не показывают, — портреты разговора, даже если на холсте во весь экран. Плагины галереи и
// воспоминаний (GalleryManager, …Recollection…, 回想, CG…) перечисляют как раз CG — не они
const STANDING_PLUGIN = /Standing|Tachie|立ち絵|Bust|Picture.*Message/i;
// …но не боевые стоячие картинки (LL_StandingPictureBattleMV: вставки и карточки боя «ACTION!», «THINKING TIME!!»): это не бюсты разговора
const STANDING_BATTLE = /battle|バトル|戦闘/i;
// Имя картинки в параметрах — только под ключом картинки («imageName», «picture», «file», «立ち絵»): «AnchorX»: «1» — число, а
// не картинка «1» (меню закусочной у SILVER VALE становилось портретом)
const STANDING_KEY = /image|pic|file|bust|tachie|立ち絵|画像|ファイル/i;
// Бюст из параметров такого плагина — узкий: рисунок в половине столбцов картинки и меньше (у бюстов Amber Lane — 0,16–0,41)
const BUST_COLS = 0.5;
// …и по замеру — фигура: рисунок от половины высоты холста и не меньше BUST_SHARE сплошного (у бюстов — 0,07–0,18). Заплатка
// лица на почти пустом холсте (глаза, рот: плагин перечисляет и их) — не персонаж, остаётся слоем, как была
const BUST_HEIGHT = 0.5;
const BUST_SHARE = 0.03;
// «CG» — заглавными: строчные «cg» встречаются внутри слов
const galleryPlugin = (name) => /gallery|recollection|回想/i.test(name) || /CG/.test(name);

// Плоский рисунок: PNG с прозрачностью (не WebP и не палитра) реже DENSE по байтам, но не пустой холст и не затемнение — те
// легче FLAT_BYTES. Рисунок без теней ужимается не хуже прозрачного слоя (CG Gilded Lake 2560×1440 — 0,05–0,12 байта на
// точку при 100 % закрытого экрана), поэтому такие во весь экран меряем отдельно от CG (сборка, flatShare): слой — только
// если рисунка мало (classify, visible). Сплошная картинка без прозрачности (noAlpha: RGB без tRNS, JPEG) — тоже плоский
// рисунок: по байтам слой, а замер видит экран, закрытый целиком (кадры D2-* у Briar Gate — мужчина в окне на сером фоне)
const flatPng = (e) => (!!e.alpha || !!e.noAlpha) && !e.webp && !e.palette && !e.animated && !e.video && e.size >= FLAT_BYTES * e.w * e.h && e.size < DENSE * e.w * e.h;
// Мусор по [яркость, разброс] (JUNK_*): одноцветное или почти чёрное поле. Плоский рисунок с таким замером остаётся слоем —
// веки поверх экрана («falling_lid» в Pinemoor: чёрное с прозрачным окном), затемнения
const junkTones = (m) => !!m && (m[1] < JUNK_FLAT || (m[0] < JUNK_DARK && m[1] < JUNK_TEXT));

function classify({ w, h, size, webp, palette, animated, video, loop, hud, opaque = 1, cols = 1, visible, framed, scene }, screen, rel = '') {
    // alt — другие размеры «во весь экран» (altScreens): картинка вровень с любым из них — полноэкранная
    const fits = (r) => w >= 0.8 * r.w && h >= 0.8 * r.h;
    if (!video && (isUiDir(rel) || isRtp(rel, size))) return 'engine';
    if (video) return hud ? 'other' : loop ? 'animation' : 'video';
    // Движется, но мелкая (значок, курсор, спрайт эффекта, 192×192): не анимация сцены — «Прочее»
    if (animated) return w && h && w < 0.35 * screen.w && h < 0.35 * screen.h ? 'other' : 'animation';
    if (!w || !h) return 'other';
    // scene — картинка сцены не по размеру экрана (сборка, sceneAlbums): судим её, как полноэкранную
    const full = scene || fits(screen) || (screen.alt || []).some(fits);
    if (inBackdropDir(rel)) return full || h >= 0.8 * screen.h ? 'backdrop' : 'other';
    if (full) {
        // Реже по байтам — прозрачный слой. Кроме плоского рисунка, у которого замер (visible есть только у них) видит экран,
        // закрытый рисунком: сплошного от OPAQUE_LAYER или видимого от VISIBLE_CG. Дальше — общие правила: узкая фигура — слой
        const thin = size / (w * h) < (webp ? DENSE_WEBP : palette ? DENSE_PALETTE : DENSE)
            && !(typeof visible === 'number' && (opaque >= OPAQUE_LAYER || visible >= VISIBLE_CG));
        // framed — врезка в рамке, которую показывает событие сцены (сборка, solidCutIn): сама по себе картинка, не слой
        if (thin || (opaque < OPAQUE_LAYER && cols < NARROW && !framed)) return 'layer';
        // Выше, чем шире, — кукла в рост («ax01», «mt350» 720×800, куклы по слоям), а не CG: CG — горизонтальные. И
        // стоячий портрет на холсте во весь экран — по имени
        if ((h > w * 1.05 && screen.w > screen.h && !scene) || STANDING.test(path.posix.basename(rel))) return 'portrait';
        // Фон по имени — только плотный: прозрачный («battle_…», «Menu_…» — героиня в рост, «Effect_…» — дымка) слой
        return BACKDROP_NAME.test(path.posix.basename(rel)) ? (opaque < OPAQUE_LAYER ? 'layer' : 'backdrop') : 'cg';
    }
    if (h >= 0.8 * screen.h) return 'portrait';
    return 'other';
}

// Где события показывают картинки: имя (путь в img/pictures без расширения, нижний регистр) → { by: события, runs: их отрезки без
// ветвлений, from: места, says: реплик, пока она на экране }. Место — страница события; общее событие — все, откуда его зовут: портрет, который кладёт одно общее событие,
// видно в десятках разговоров, и по самому событию его от картинки одной сцены не отличить
function pictureUse(sources) {
    const use = new Map();
    const callers = new Map();
    for (const s of sources) for (const c of Array.isArray(s.list) ? s.list : []) if (c?.code === 117) (callers.get(`ce${c.parameters?.[0]}`) || callers.set(`ce${c.parameters?.[0]}`, new Set()).get(`ce${c.parameters?.[0]}`)).add(s.id);
    for (const s of sources) {
        const places = callers.get(s.id) || new Set([s.id]);
        const on = new Map();
        let run = 0;
        const show = (n, name) => {
            const key = name.replace(/\\/g, '/').toLowerCase();
            if (!use.has(key)) use.set(key, { by: new Set(), runs: new Set(), from: new Set(), says: 0 });
            use.get(key).by.add(s.id);
            use.get(key).runs.add(`${s.id}:${run}`);
            for (const id of places) use.get(key).from.add(id);
            on.set(n, key);
        };
        for (const c of Array.isArray(s.list) ? s.list : []) {
            const p = c?.parameters || [];
            if ([111, 411, 412, 402, 403, 404].includes(c?.code)) run++;
            if (c?.code === 231 && typeof p[1] === 'string') show(p[0], p[1]);
            else if (c?.code === 235) on.delete(p[0]);
            else if (c?.code === 101) for (const key of new Set(on.values())) use.get(key).says++;
            else if ((c?.code === 355 || c?.code === 655) && typeof p[0] === 'string') for (const m of p[0].matchAll(/showPicture\s*\(\s*([^,()]+),\s*(['"`])([^'"`]+)\2/g)) show(Number(m[1]) || m[1], m[3]);
        }
    }
    return use;
}

// Покадровая анимация: файлы одного альбома различаются только последним номером, номера идут почти подряд, все
// одного размера. Страницы одной сцены («CG31_1…CG31_5») и варианты позы — не она: нужны номера с нулями до
// одной ширины («fire_0000…0007», «door_anna_00000…») и не меньше шести кадров, либо двенадцать и больше.
// listed — игра сама назвала эти кадры одним списком (параметры плагина анимации, см. listedFrames): тогда это не страницы
// и не варианты, и хватает двух кадров подряд и коротких номеров («Raft-001…003», «…Lean_0…2»)
const SEQ_MIN = 6;
const SEQ_MANY = 12;
const SEQ_STEPPED = 12;
const TALK_W = 0.36;        // портрет разговора: ширина фигуры до такой доли экрана…
const TALK_H = 0.6;         // …высота от такой доли, и стоит на нижнем краю
const TALK_EVENTS = 10;     // основа кадра есть в стольких событиях и больше — это говорящий персонаж, а не сцена
const TALK_RATIO = 0.75;    // фигура уже трёх четвертей своей высоты: портреты — 0,72 и уже, тело сцены начинается около 0,78
// Фигура (прозрачная CG, под которую рисуем пол из карты): замер файла — доля сплошного, видимого,
// рамка и тона (opaqueShare). Без замера фигурой не считается: незамеренные остаются без пола (второй проход — по замеру)
const FIGURE_MEASURE = 1500; // замеров за сборку (один раз на файл: дальше — из gallery-opaque.json)
const FLOOR_MISSED_MAX = 5000; // сколько кадров «пол не нарисовался» помнить (floorMissed)
const FIGURE_FAIL_MS = 24 * 3600 * 1000; // неудачный замер фигуры не повторяем столько (и пока файл тот же): битый файл — не по ffmpeg на каждую сборку
const FIGURE_MIN_W = 0.2;     // фигура под полом: ширина рисунка от такой доли экрана
const FIGURE_MIN_H = 0.45;    // …и высота
const FIGURE_MIN_SHARE = 0.1; // …и сплошного рисунка не меньше такой доли экрана: вставка лица, рука, пояснение-полоска — мелочь
const FIGURE_LEAF_DARK = 20;       // лист во весь холст со средней яркостью ниже (на чёрном) — экран интерфейса или карточка, не фигура
const FIGURE_LEAF_FLAT = 40;       // …или с разбросом яркости ниже: карточка с надписью, титры (у фигур во весь холст — 60 и больше)
// Фигура в рост у одного края экрана (касается его и низа), не шире этой доли и не ниже FIGURE_SIDE_H, — «сбоку»: так стоят
// портрет разговора и бюст NPC (у фигур поверх карты рамка посередине: Amber Lane — 0,25…0,81 по ширине)
const FIGURE_SIDE_W = 0.6;
const FIGURE_SIDE_H = 0.7;
// Не фигура, а экран поверх карты («panel»): полупрозрачная пелена во весь холст (видимого больше сплошного на такую долю:
// телефон, плакат, обучение на затемнении), тёмный рисунок (средняя яркость видимого ниже FIGURE_DARK: окна навыков, мини-игры,
// черный лист) и сплошной прямоугольник на пустом холсте (врезка в рамке)
const FIGURE_VEIL = 0.25;
const FIGURE_DARK = 70;
// Фигура без дыр («solid»): сплошного от FIGURE_SOLID или пустого (прозрачнее альфы 48) меньше FIGURE_HOLE экрана — комнаты под
// ней не видно, пол не рисуем
const FIGURE_SOLID = 0.9;
const FIGURE_HOLE = 0.1;
// Край экрана по замеру 32×24: рисунок в крайнем столбце — касается края
const FIGURE_EDGE = 0.04;
// Пол из карты под прозрачной фигурой (mapFloor.js). Доля клеток экрана внутри карты с тайлами: меньше — карту рисует плагин
// (слои-картинки) или место пустое, такой пол хуже чёрного
const FLOOR_COVER = 0.6;
const FLOOR_MAPS = 256;     // карт, открытых для полов за сборку (данные и заголовки листов, без пикселей): у больших игр — сотни
const FLOOR_MAP_BYTES = 128 * 1024 * 1024;  // …и байт их клеток: сборка держит карты до конца прогона, кэш mapFloor их не отпустит
// Склейка в разрешении CG: слой во весь экран, файл которого на экране уменьшен (CG 2220×1248 в 50 % на экране 1110×624), — кадр
// рисуется во столько раз крупнее, но не больше HIRES_MAX и только от HIRES_MIN (иначе разница не видна, а файл тяжелее)
const HIRES_MAX = 2;
const HIRES_MIN = 1.5;
const LOOK_PEEK = 5;         // кадров живой плитки у сцены в другом виде героини — как у обычной (libraryScenes.js, PEEK)
const LOOK_TRIES = 8;        // мест сцен, среди которых ищем образец вида (lookSamples)
const LOOKS_MS = 180000;     // мс на сборку видов всех сцен игры: каждый вид — свой прогон сцены вместе с ветками. Дольше — остальные сцены без видов
const SHOT_IOU = 0.5;       // рамки основ перекрываются на столько (пересечение к объединению) — кадры одного плана
const LISTED_MAX = 64;      // имён в списке кадров плагина: больше — список предзагрузки, а не анимация
function isFrameSequence(files, sizeOf, listed = false) {
    if (files.length < (listed ? 2 : SEQ_MIN)) return false;
    const nums = [];
    const widths = new Set();
    let unpadded = false;
    let prefix = null;
    for (const f of files) {
        const m = /^(.*?)(\d+)(?:\.[a-z_0-9]+)$/i.exec(path.posix.basename(f));
        if (!m) return false;
        const pre = `${path.posix.dirname(f)}/${m[1]}`;
        if (prefix !== null && pre !== prefix) return false;
        prefix = pre;
        nums.push(Number(m[2]));
        widths.add(m[2].length);
        if (!/^0/.test(m[2]) && m[2].length < 3) unpadded = true;
    }
    if (!listed && files.length < SEQ_MANY && (unpadded || widths.size !== 1 || [...widths][0] < 3)) return false;
    nums.sort((a, b) => a - b);
    if (new Set(nums).size !== nums.length) return false;
    // Номера ровно через 2–4 (0_412, 0_414, …) — из анимации оставили каждый второй кадр. Страницы и варианты сцены так подряд не
    // нумеруют, но просим SEQ_STEPPED кадров; через 5 и 10 — уже разделы меню
    const gap = nums[1] - nums[0];
    const step = nums.length >= SEQ_STEPPED && gap <= 4 && nums.every((n, i) => !i || n - nums[i - 1] === gap) ? gap : 1;
    if ((nums[nums.length - 1] - nums[0]) / step + 1 > Math.ceil(nums.length * 1.25)) return false;
    const dims = new Set(files.map((f) => sizeOf(f)));
    return dims.size === 1;
}

// Альбом из списка кадров Drill_up (drillFrames.js): вид — по самому «главному» кадру, как у альбома по имени. Кадр-окно сцены
// (H-анимация 1020×600 поверх фона на экране 1440×900: по сторонам меньше 0,8 экрана, и classify даёт «Прочее») — CG: от
// DRILL_WINDOW экрана по обеим сторонам, не уже своей высоты и не прозрачный слой по байтам. Спрайты мини-игр (лодка
// 210×210), украшения карты и портреты в рост остаются как были. Интерфейс (папки с ui) и ролики — не трогаем (null)
const DRILL_WINDOW = 0.5;
function drillLook(rels, entries, kindOf, screen) {
    const kinds = rels.map((r) => kindOf.get(r));
    if (kinds.some((k) => !k || k === 'engine' || k === 'video')) return null;
    let kind = kinds.reduce((x, y) => (RANK[y] > RANK[x] ? y : x));
    const big = rels.map((r) => entries.get(r)).reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
    const thin = !!big.alpha && big.size / (big.w * big.h) < (big.webp ? DENSE_WEBP : big.palette ? DENSE_PALETTE : DENSE);
    if ((kind === 'other' || kind === 'portrait') && big.w >= DRILL_WINDOW * screen.w && big.h >= DRILL_WINDOW * screen.h && big.w >= big.h && !thin) kind = 'cg';
    return { kind, w: big.w, h: big.h };
}
// Альбомы-анимации из списков Drill (lists — drill.lists с look): кадры в порядке первого показа, seq/delays/fps — drillFrames.timing.
// Их файлы убираем из альбомов по имени (albums): опустевший альбом пропадает, у остального вид пересчитан по оставшимся
function drillAlbums(lists, albums, entries, kindOf) {
    const out = [];
    const taken = new Set();
    for (const l of lists) {
        if (!l.look) continue;
        const t = drillFrames.timing(l.rels, l.ticks);
        // Не CG и не слой, а кадр сменяется реже раза в секунду — не анимация, а смена вида: маски света карты (квадрат, круг,
        // шестиугольник по 75 кадров игры у Ashgrove). Файлы остаются в альбоме по имени, как без списка
        if (!['cg', 'layer'].includes(l.look.kind) && t.fps < 1) continue;
        out.push({ key: l.key, kind: l.look.kind, w: l.look.w, h: l.look.h, files: t.files, anim: true, fps: t.fps, ...(t.seq ? { seq: t.seq } : {}), ...(t.delays ? { delays: t.delays } : {}) });
        for (const f of t.files) taken.add(f);
    }
    for (const [key, a] of [...albums]) {
        if (!a.files.some((f) => taken.has(f))) continue;
        a.files = a.files.filter((f) => !taken.has(f));
        if (!a.files.length) { albums.delete(key); continue; }
        if (a.cover && !a.files.includes(a.cover)) delete a.cover;
        const top = a.files.map((f) => kindOf.get(f)).filter(Boolean).reduce((x, y) => (RANK[y] > RANK[x] ? y : x), 'engine');
        const e = entries.get(a.files.find((f) => kindOf.get(f) === top));
        if (e && !a.pose && !a.loose && !a.files.some((f) => kindOf.get(f) === a.kind)) Object.assign(a, { kind: top, w: e.w, h: e.h });
    }
    // Ключ альбома по имени, совпавший с ключом списка (кадры те же, альбом стал анимацией), — за списком
    const own = new Set(out.map((a) => a.key));
    for (const [key, a] of [...albums]) if (own.has(key)) { albums.delete(key); albums.set(`${key}#rest`, { ...a, key: `${key}#rest` }); }
    return out;
}

// Прямоугольник слоя на экране (пикселы) по рамке box (доли картинки). Минус у масштаба — зеркало: рамка отражена.
// null — не знаем (масштаб 0 или не число)
function placedRect(l, e, box) {
    const zx = Number(l.zx ?? 100) / 100, zy = Number(l.zy ?? 100) / 100;
    if (!zx || !zy || !Number.isFinite(zx) || !Number.isFinite(zy)) return null;
    const ax = Math.abs(zx), ay = Math.abs(zy);
    const [bx0, bx1] = zx > 0 ? [box[0], box[2]] : [1 - box[2], 1 - box[0]];
    const [by0, by1] = zy > 0 ? [box[1], box[3]] : [1 - box[3], 1 - box[1]];
    let x = Number(l.x) || 0, y = Number(l.y) || 0;
    if (l.o === 1) { x -= e.w * ax / 2; y -= e.h * ay / 2; } else { if (zx < 0) x -= e.w * ax; if (zy < 0) y -= e.h * ay; }
    return [x + bx0 * e.w * ax, y + by0 * e.h * ay, x + bx1 * e.w * ax, y + by1 * e.h * ay];
}

// Во сколько раз склейку рисовать крупнее экрана: слой, чей файл крупнее экрана в HIRES_MIN раз и больше, а на экране
// уменьшен (CG 2220×1248 в 50 % на экране 1110×624 — 2). Не больше HIRES_MAX; меньше HIRES_MIN — 1 (кадр прежний). Кадры игр, где
// файлы по размеру экрана, не меняются
function hiresOf(layers, entries, screen) {
    let k = 1;
    for (const l of layers) {
        const e = entries.get(l.rel);
        const zx = Math.abs(Number(l.zx ?? 100)) / 100, zy = Math.abs(Number(l.zy ?? 100)) / 100;
        if (!e || !e.w || !e.h || l.cell || !(zx > 0 && zy > 0) || e.w < HIRES_MIN * screen.w || e.h < HIRES_MIN * screen.h) continue;
        k = Math.max(k, Math.min(1 / zx, 1 / zy));
    }
    k = Math.min(HIRES_MAX, Math.round(k * 100) / 100);
    return k >= HIRES_MIN ? k : 1;
}

// Обложка альбома: pick() сверяется с готовыми склейками (frames), поэтому вызывать её можно и до обрезок, и после.
// Пол из карты обложку не выбирает: выбор — тот же, что без него (plainCover), а пол — только у выбранной
// картинки. floors — полы кадров (FLOORS): кадр из одной картинки с полом выбираем как саму картинку и отдаём её кадр с полом.
// Склейка с полом из нескольких слоёв — та же склейка, что и без пола
function coverPicker({ sorted, kind, frames, entries, kindOf, screen, head, gathered, floors = null }) {
    const single = (f) => {
        if (!floors || !f.startsWith(CG_PREFIX)) return null;
        const h = f.slice(CG_PREFIX.length);
        const ls = frames[h];
        return floors[h] && ls && ls.length === 1 && !ls[0].cell ? ls[0].rel : null;
    };
    const back = new Map();
    const plain = [];
    for (const f of sorted) { const p = single(f) || f; if (!back.has(p)) { back.set(p, f); plain.push(p); } }
    const pick = plainCover({ sorted: plain, kind, frames, entries, kindOf, screen, head, gathered });
    return () => { const p = pick(); return back.get(p) || p; };
}

// Ключ — адрес альбома: по нему открываются сценарий и «продолжить с места», а двое под одним ключом получали чужое. Первый оставляет
// свой, следующим — номер, перед пометками сервера («имя#2#loop»): по концу ключа узнают петли, keyName.js срезает и то и другое.
// Ответ — [прежний ключ, новый] переименованных
function uniqueKeys(albums) {
    const taken = new Set();
    const renamed = [];
    for (const a of albums) {
        const was = a.key;
        const [, name, marks] = /^(.*?)((?:#[a-z]+)*)$/s.exec(was);
        for (let n = 2; taken.has(a.key); n++) a.key = `${name}#${n}${marks}`;
        taken.add(a.key);
        if (a.key !== was) renamed.push([was, a.key]);
    }
    return renamed;
}

// Выбор обложки по картинкам альбома (без полов из карты, см. coverPicker)
function plainCover({ sorted, kind, frames, entries, kindOf, screen, head, gathered }) {
    const layersOf = (f) => frames[f.slice(CG_PREFIX.length)] || [];
    // Сцена часто открывается стоящей фигурой (на плитке — фигура на чёрном), а полный CG лежит дальше: обложка —
    // первый файл своего раздела, который закрывает экран; прозрачная заглушка (0% непрозрачного) — не обложка
    // Затемнение игры (картинка одного цвета на весь экран, мелкая по весу, поверх основы — «(a)-04» белое, «(a)-01» чёрное) основу
    // закрывает: склейка с ним — белый или чёрный экран, а не CG
    const veil = (l) => { const e = entries.get(l.rel); return !!e && !(e.opaque < OPAQUE_BASE) && e.w >= 0.95 * screen.w && e.h >= 0.95 * screen.h && e.size < 0.02 * e.w * e.h && Number(l.zx ?? 100) >= 100 && Number(l.zy ?? 100) >= 100 && Number(l.op ?? 255) >= VEIL_OP; };
    // Врезка-полоска (основа обрезана до малой части экрана), затемнение и начало выезда — не лицо сцены: обложкой они только если нет ничего другого
    const weak = (f) => {
        const layers = f.startsWith(CG_PREFIX) ? layersOf(f) : [];
        const c = layers[0]?.crop;
        // Начало выезда: основа стоит у края (y=500 на экране 700), в кадре видна лишь макушка — меньше половины того, что она могла бы занять (картинки или экрана)
        const e = layers[0] && entries.get(layers[0].rel);
        const r = e && !layers[0].cell ? placedRect(layers[0], e, [0, 0, 1, 1]) : null;
        const seen = r ? Math.max(0, Math.min(r[2], screen.w) - Math.max(r[0], 0)) * Math.max(0, Math.min(r[3], screen.h) - Math.max(r[1], 0)) : 0;
        // Основа нарисована почти прозрачной (op 1 — игра заранее грузит картинку, op 50 — начало проявления): на экране чёрное, не лицо сцены
        const faint = layers.length > 0 && Number(layers[0].op ?? 255) < 64;
        return faint || layers.slice(1).some(veil) || (!!c && c[2] * c[3] < 0.5 * screen.w * screen.h) || (!!r && seen < 0.5 * Math.min((r[2] - r[0]) * (r[3] - r[1]), screen.w * screen.h));
    };
    const covers = (f) => {
        const layers = f.startsWith(CG_PREFIX) ? layersOf(f) : null;
        if (layers && weak(f)) return false;
        const rel = layers ? layers[0]?.rel : f;
        const e = rel && entries.get(rel);
        return !e || !e.alpha || !(e.opaque < OPAQUE_BASE);
    };
    const blank = (f) => entries.get(f)?.alpha && entries.get(f).opaque === 0;
    // Склейка @cg в kindOf не записана: берём её наравне с файлами раздела, иначе у сцены со склейками обложкой
    // становилась голая основа (или прозрачная вставка) — единственный сырой файл альбома. Закрывает ли склейка
    // экран, решает её основа (covers)
    const ofKind = sorted.filter((f) => f.startsWith(CG_PREFIX) || kindOf.get(f) === kind);
    // Целый файл раздела, который не служит слоем ни одной склейки альбома, — готовый CG: он обложка раньше склеек
    // (первая склейка по порядку — часто стоящая пара или затемнение). Файл-основа склейки — голая основа, её нет
    const layered = new Set(sorted.filter((f) => f.startsWith(CG_PREFIX)).flatMap((f) => layersOf(f).map((l) => l.rel)));
    const whole = ofKind.filter((f) => !f.startsWith(CG_PREFIX) && !layered.has(f));
    // Прежняя обложка остаётся, если она и так плотная картинка на весь экран (не затемнение): менять её стоит, только когда это
    // прозрачная фигура или заглушка. Основа, ушедшая в склейки, остаётся обложкой своего альбома — файла в нём уже нет, но плитке он не нужен
    const e0 = head && entries.get(head);
    const good = !!e0 && !e0.video && e0.w >= 0.8 * screen.w && e0.h >= 0.8 * screen.h && (!e0.alpha || !(e0.opaque < OPAQUE_BASE)) && !veil({ rel: head });
    // Прежняя обложка — первый файл раздела альбома — остаётся, если она и так плотная и не голая основа склейки: менять стоит
    // только сломанное (прозрачная фигура, заглушка, затемнение), а не то, что и так было нормальной картинкой.
    // Прежняя обложка, которой в альбоме уже нет (основа ушла в склейки), — только когда ничего плотного в нём не нашлось
    const prod = sorted.find((f) => !f.startsWith(CG_PREFIX) && kindOf.get(f) === kind) || sorted[0];
    const ep = prod && entries.get(prod);
    const keep = !!prod && !layered.has(prod) && !blank(prod) && covers(prod) && !veil({ rel: prod }) && (!ep || ep.video || !ep.w || (ep.w >= 0.8 * screen.w && ep.h >= 0.8 * screen.h));
    // Ничего не закрывает экран, а альбом собран из одиночек (gathered): основа или фон («event-pm-gorogoro-bg») могла уйти в склейки раньше, и
    // первым остался случайный кусок — одинокая рука на прозрачном (0,28) вместо плотной таверны (0,61). Тогда берём самый
    // плотный, если он вдвое плотнее и больше на четверть экрана; у остальных альбомов обложку не трогаем
    const solidity = (f) => (entries.get(f)?.alpha ? entries.get(f).opaque || 0 : 1);
    const firstWhole = () => {
        const list = whole.filter((f) => !blank(f));
        const best = list.reduce((b, f) => (!b || solidity(f) > solidity(b) ? f : b), null);
        return gathered && best && solidity(best) >= 2 * solidity(list[0]) && solidity(best) - solidity(list[0]) >= 0.25 ? best : list[0];
    };
    return () => (keep ? prod : null) || whole.find(covers) || ofKind.find(covers) || (good ? head : null) || firstWhole() || ofKind.find((f) => !blank(f) && !weak(f)) || ofKind.find((f) => !blank(f)) || sorted.find((f) => !blank(f)) || sorted[0];
}


// Фигуры кадра панели по слоям: каждый слой (рамка — своя, а у плотной картинки — вся) становится прямоугольником на экране,
// прямоугольники по высоте складываются в фигуры: деталь (лицо, рука, волосы) идёт к телу, чей центр по x её накрывает
// и чья ширина не меньше её. Двое в разговоре — две фигуры. null — чего-то не знаем (рамка не измерена, кадр листа, масштаб 0):
// тогда ничего не решаем. Плотный слой на весь экран поверх фигуру не прячет — он сам фигура во весь экран (не портрет)
function talkFigures(layers, entries, screen) {
    const solid = (e) => !e.alpha || e.opaque >= OPAQUE_BASE;
    const rects = [];
    for (const [i, l] of layers.entries()) {
        const e = entries.get(l.rel);
        if (!e || !e.w || !e.h || l.cell) return null;
        const box = e.box || (solid(e) ? [0, 0, 1, 1] : null);
        if (!box) return null;
        const r = placedRect(l, e, box);
        if (!r) return null;
        // Дымка или линии поверх тела: рамка почти во всю картинку и слой прозрачный — фигуры не задаёт
        if (i && !solid(e) && box[2] - box[0] >= 0.9 && box[3] - box[1] >= 0.9) continue;
        const v = [Math.max(0, r[0]), Math.max(0, r[1]), Math.min(screen.w, r[2]), Math.min(screen.h, r[3])];
        if (v[2] <= v[0] || v[3] <= v[1]) continue;
        rects.push({ v, rel: l.rel });
    }
    const figs = [];
    for (const { v, rel } of rects.sort((p, q) => (q.v[3] - q.v[1]) - (p.v[3] - p.v[1]))) {
        const cx = (v[0] + v[2]) / 2;
        const host = figs.filter((f) => f.box[0] <= cx && cx <= f.box[2] && v[2] - v[0] <= 1.05 * (f.box[2] - f.box[0])
            && v[1] <= f.box[3] + 0.1 * screen.h && v[3] >= f.box[1] - 0.1 * screen.h)
            .sort((p, q) => (p.box[2] - p.box[0]) - (q.box[2] - q.box[0]))[0];
        if (host) host.box = [Math.min(host.box[0], v[0]), Math.min(host.box[1], v[1]), Math.max(host.box[2], v[2]), Math.max(host.box[3], v[3])];
        else figs.push({ box: v.slice(), base: rel });
    }
    return figs;
}

// Фигура — портрет разговора по размеру: стоит на нижнем краю, целиком (запас сверху), от TALK_H экрана ростом и узкая
function talkFigure({ box: [x0, y0, x1, y1] }, screen) {
    return y1 >= 0.98 * screen.h && y0 >= 0.02 * screen.h && y1 - y0 >= TALK_H * screen.h && x1 - x0 <= TALK_RATIO * (y1 - y0);
}

// Ветки выбора в готовых шагах сценария (writeScripts): метки opt не в ответ, у join — только c. Выбор, у которого после
// фильтров не осталось ни одной своей ветки с содержанием (scenes.SHOWS), — прежний шаг (без c и b), его join тоже уходит; если
// при этом все другие варианты — пустые ветки (не «big» и не «copy»), он с отметкой e: плеер проходит его молча
function choiceTidy(steps) {
    const live = new Set();
    const out = [];
    for (const y of steps) {
        if (y.k === 'opt') continue;
        if (y.k === 'join') { if (live.has(y.c)) out.push({ k: 'join', c: y.c }); continue; }
        if (y.k === 'choice' && Array.isArray(y.b)) {
            const b = y.b.map((v) => (Array.isArray(v) ? choiceTidy(v) : v));
            if (b.some((v, k) => k !== y.i && Array.isArray(v) && v.some((z) => scenes.SHOWS.has(z.k)))) { live.add(y.c); out.push({ ...y, b }); }
            else out.push({ k: 'choice', o: y.o, i: y.i, ...(y.a ? { a: y.a } : {}), ...(b.every((v, k) => k === y.i || Array.isArray(v)) ? { e: 1 } : {}) });
            continue;
        }
        out.push(y);
    }
    return out;
}

// Обрезка по плану: кадры одного плана (основа того же размера на том же месте, рамки основ перекрываются) должны быть
// обрезаны одинаково, иначе в альбоме и в плеере кадр прыгает. Решение — одно на связный набор кадров по всем альбомам
// (кадр в двух альбомах не может иметь две обрезки). Обрезку никогда не добавляем; оставленная содержит прежнюю.
// frames — built.frames (хэш → слои; обрезка в layers[0].crop), albums — index.albums, scripts — ключ альбома → шаги
// сценария (k: 'pic', f), panelSet — хэши кадров панелей. follow — маршруты веток выбора { lists: шаги, fresh: хэши склеек
// только из веток }: эти склейки решаются последними и идут за уже решёнными кадрами своего плана, остальное не трогают.
// Ответ — сколько обрезок убрано и увеличено
function cropShots({ frames, entries, albums, scripts, panelSet, screen, follow = null }) {
    const area = (c) => c[2] * c[3];
    const box = (h) => { const b = frames[h]?.[0]; const e = b && !b.cell && entries.get(b.rel); return e && e.box ? { b, e } : null; };
    const slotOf = (h, { b, e }) => `${e.w}x${e.h}|${b.x}|${b.y}|${b.zx}|${b.zy}|${b.o}|${panelSet.has(h)}`;
    const iou = (p, q) => {
        const ix = Math.max(0, Math.min(p[2], q[2]) - Math.max(p[0], q[0])), iy = Math.max(0, Math.min(p[3], q[3]) - Math.max(p[1], q[1]));
        const x = ix * iy;
        return x / ((p[2] - p[0]) * (p[3] - p[1]) + (q[2] - q[0]) * (q[3] - q[1]) - x);
    };
    // Планы среди хэшей: по месту, внутри места — связность по перекрытию рамок. Ответ — списки по два кадра и больше
    const shotsOf = (hashes) => {
        const bySlot = new Map();
        for (const h of hashes) {
            const x = box(h);
            if (!x) continue;
            const k = slotOf(h, x);
            if (!bySlot.has(k)) bySlot.set(k, []);
            bySlot.get(k).push({ h, box: x.e.box });
        }
        const out = [];
        for (const list of bySlot.values()) {
            if (list.length < 2) continue;
            const parent = list.map((_, i) => i);
            const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
            for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (iou(list[i].box, list[j].box) >= SHOT_IOU) parent[find(i)] = find(j);
            const groups = new Map();
            list.forEach((x, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(x.h); });
            for (const g of groups.values()) if (g.length >= 2) out.push(g);
        }
        return out;
    };
    // Связные наборы из планов (союз-поиск по хэшам)
    const components = (shots) => {
        const parent = new Map();
        const find = (x) => { let r = x; while (parent.get(r) !== r) r = parent.get(r); parent.set(x, r); return r; };
        for (const g of shots) for (const h of g) if (!parent.has(h)) parent.set(h, h);
        for (const g of shots) for (const h of g.slice(1)) parent.set(find(h), find(g[0]));
        const comps = new Map();
        for (const h of parent.keys()) { const r = find(h); if (!comps.has(r)) comps.set(r, []); comps.get(r).push(h); }
        return [...comps.values()];
    };
    // Решение набора: у большинства есть обрезка — общая (объединение) или, если объединение слишком велико, ни у кого.
    // Меньшинство без обрезки остаётся без неё: оно шире окна. Обрезка не у большинства — ни у кого
    const stat = { removed: 0, enlarged: 0 };
    const decide = (comp) => {
        const ok = comp.filter((h) => frames[h][0].crop);
        let u = null;
        if (ok.length * 2 > comp.length) {
            const cs = ok.map((h) => frames[h][0].crop);
            const x0 = Math.min(...cs.map((c) => c[0])), y0 = Math.min(...cs.map((c) => c[1]));
            const x1 = Math.max(...cs.map((c) => c[0] + c[2])), y1 = Math.max(...cs.map((c) => c[1] + c[3]));
            u = [x0, y0, x1 - x0, y1 - y0];
            if (area(u) > (comp.every((h) => panelSet.has(h)) ? 0.95 : CROP_MAX) * screen.w * screen.h) u = null;
        }
        for (const h of ok) {
            const was = frames[h][0].crop;
            if (!u) { delete frames[h][0].crop; stat.removed++; } else if (JSON.stringify(was) !== JSON.stringify(u)) { frames[h][0].crop = u; stat.enlarged++; }
        }
    };
    const inAlbum = new Set();
    const albumShots = [];
    for (const a of albums) {
        const hs = [...new Set(a.files.filter((f) => f.startsWith(CG_PREFIX)).map((f) => f.slice(CG_PREFIX.length)))].filter((h) => frames[h]);
        for (const h of hs) inAlbum.add(h);
        if (hs.length >= 2) albumShots.push(...shotsOf(hs));
    }
    for (const comp of components(albumShots)) decide(comp);
    // Кадры, что есть только в сценариях: идут за кадрами альбомов своего плана (одно окно в сценарии и в альбоме), а
    // планы без кадров альбома решаются большинством, как альбомные. Кадры альбомов здесь не меняются
    const contains = (c, o) => c[0] <= o[0] && c[1] <= o[1] && c[0] + c[2] >= o[0] + o[2] && c[1] + c[3] >= o[1] + o[3];
    const done = new Set();
    const alone = [];
    for (const steps of scripts.values()) {
        const hs = [...new Set(steps.filter((x) => x.k === 'pic' && typeof x.f === 'string' && x.f.startsWith(CG_PREFIX)).map((x) => x.f.slice(CG_PREFIX.length)))].filter((h) => frames[h]);
        for (const shot of shotsOf(hs)) {
            const mine = shot.filter((h) => !inAlbum.has(h));
            if (!mine.length) continue;
            const album = shot.filter((h) => inAlbum.has(h));
            if (!album.length) { alone.push(shot.filter((h) => !inAlbum.has(h))); continue; }
            const crops = new Set(album.map((h) => JSON.stringify(frames[h][0].crop || null)));
            // Кадры альбомов решили по-разному — сценарий не вмешивается
            if (crops.size !== 1) continue;
            const c = frames[album[0]][0].crop || null;
            for (const h of mine) {
                if (done.has(h)) continue;
                done.add(h);
                const own = frames[h][0].crop;
                if (!own) continue;
                if (c && contains(c, own)) { if (JSON.stringify(c) !== JSON.stringify(own)) { frames[h][0].crop = c; stat.enlarged++; } } else { delete frames[h][0].crop; stat.removed++; }
            }
        }
    }
    for (const comp of components(alone.map((g) => g.filter((h) => !done.has(h))).filter((g) => g.length >= 2))) decide(comp);
    // Склейки веток выбора: план с уже решёнными кадрами (альбомы, главные пути) — за ними; планы из одних веток — большинством
    if (follow && follow.lists.length && follow.fresh.size) {
        const settled = new Set();
        const lone = [];
        for (const steps of follow.lists) {
            const hs = [...new Set(steps.filter((x) => x.k === 'pic' && typeof x.f === 'string' && x.f.startsWith(CG_PREFIX)).map((x) => x.f.slice(CG_PREFIX.length)))].filter((h) => frames[h]);
            for (const shot of shotsOf(hs)) {
                const mine = shot.filter((h) => follow.fresh.has(h) && !settled.has(h));
                if (!mine.length) continue;
                const known = shot.filter((h) => !follow.fresh.has(h));
                if (!known.length) { lone.push(mine); continue; }
                const crops = new Set(known.map((h) => JSON.stringify(frames[h][0].crop || null)));
                if (crops.size !== 1) continue;
                const c = frames[known[0]][0].crop || null;
                for (const h of mine) {
                    settled.add(h);
                    const own = frames[h][0].crop;
                    if (!own) continue;
                    if (c && contains(c, own)) { if (JSON.stringify(c) !== JSON.stringify(own)) { frames[h][0].crop = c; stat.enlarged++; } } else { delete frames[h][0].crop; stat.removed++; }
                }
            }
        }
        for (const comp of components(lone.map((g) => g.filter((h) => !settled.has(h))).filter((g) => g.length >= 2))) decide(comp);
    }
    return stat;
}

// Анимация события, что начинается сырым файлом-основой, а дальше — склейки той же основы, обрезанные по окну врезки (поцелуи
// Dusk River: основа — холст во весь экран с окном-полоской наверху, кадры — она же и номер поверх): первый кадр показал бы
// весь холст — полоску на чёрном, раз за круг петля прыгала бы, и плитка была бы полоской. Если среди склеек есть двойник основы
// (все слои — она же на том же месте: выглядит как она, только в окне), её показы переходят на двойника (playIndex сольёт показы
// подряд, их паузы сложатся), сам файл уходит из альбома (он остаётся слоем склеек), обложка — первая склейка. Двойника нет —
// основа без верхнего слоя — свой кадр анимации: альбом прежний. Только по готовым обрезкам: необрезанная склейка — тоже весь
// холст, там прыжка нет. albums — index.albums (у альбомов событий ещё play, до playIndex), frames — built.frames. Ответ — сколько
// альбомов поправлено
function dropBaseFrame(albums, frames) {
    let n = 0;
    const layersOf = (f) => (typeof f === 'string' && f.startsWith(CG_PREFIX) ? frames[f.slice(CG_PREFIX.length)] : null);
    // Слой на месте основы: без сдвига, поворота, масштаба, клетки и прозрачности
    const plain = (l) => l && !l.cell && !(Number(l.o) || 0) && !(Number(l.x) || 0) && !(Number(l.y) || 0) && Number(l.zx ?? 100) === 100 && Number(l.zy ?? 100) === 100 && Number(l.op ?? 255) === 255;
    for (const a of albums) {
        // Сцены альбома (a.scenes, их кадры — номера в a.files) сдвинулись бы на один: такой альбом не трогаем
        if (!a.anim || a.kind !== 'animation' || a.seq || a.scenes || !Array.isArray(a.files) || a.files.length < 3) continue;
        const base = a.files[0];
        if (typeof base !== 'string' || base.startsWith(CG_PREFIX)) continue;
        const stacks = a.files.slice(1).map(layersOf);
        if (!stacks.every((L) => Array.isArray(L) && L[0] && L[0].rel === base && plain(L[0]) && Array.isArray(L[0].crop))) continue;
        const k = stacks.findIndex((L) => L.every((l) => l.rel === base && plain(l)));
        if (k < 0) continue;
        const twin = a.files[k + 1];
        if (Array.isArray(a.play)) a.play = a.play.map((e) => (e[0] === base ? [twin, ...e.slice(1)] : e));
        a.files = a.files.slice(1);
        if (a.cover === base || !a.files.includes(a.cover)) a.cover = a.files[0];
        n++;
    }
    return n;
}

// Имя альбома — имя картинки до первой части с цифрой: «ada_c118_0_1_0507021_…» → «ada_c118» (все
// варианты CG №118), «pic_neko7_3» → «pic_neko7», «074 (3)» → «074», «SceneB_05cleanup-11» →
// «SceneB_05cleanup». Порядковый номер в начале («1_門番_普») пропускаем, если дальше есть буквы
function albumKey(rel) {
    const dir = path.posix.dirname(rel);
    const name = bareName(path.posix.basename(rel));
    // Имя — просто номер («1», «02»): сцена — это папка («CG/Finn x Alice Picnic/1.png»). «074 (3)» —
    // другое: вариант 3 сцены 074
    if (/^\d+$/.test(name) && dir !== '.' && !/^img\/pictures$/i.test(dir)) return dir;
    // Два номера в начале — сцена и страница: «2_10_SideView_…», «2_1側面_…» — всё сцена 2
    const two = /^(\d+)[_\-\s.]+\d+(?=\D|$)/.exec(name);
    if (two && /\p{L}/u.test(name)) return `${dir}/${two[1]}`;
    const tokens = name.match(/[^_\-\s.()@]+|[_\-\s.()@]+/g) || [name];
    let key = '';
    for (let i = 0; i < tokens.length; i++) {
        let t = tokens[i];
        if (/^[_\-\s.()@]+$/.test(t)) { if (key) key += t; continue; }
        if (!key && /^\d+$/.test(t) && /\p{L}/u.test(tokens.slice(i + 1).join(''))) continue;
        // Номер, слитый с именем не латиницей («1路牌», «2路牌»), — тоже порядковый
        if (!key && /^\d+[^\x00-\x7f]/.test(t) && !/\d/.test(t.replace(/^\d+/, ''))) t = t.replace(/^\d+/, '');
        if (/\d/.test(t)) {
            // Последняя часть имени — номер кадра или варианта («CG_dusk_14», «kt_02b», «t_knight8»):
            // без него — одна сцена, один персонаж
            const rest = tokens.slice(i + 1).filter((x) => !/^[_\-\s.()@]+$/.test(x));
            if (!rest.length) { key += t.replace(/\(?\d+\)?[a-z]?$/i, ''); break; }
            // Номер и одна буква через пробел («Poppy Picnic 8 D», «… 8 S») — то же, что «8D»: кадр и вариант, не сцена
            if (rest.length === 1 && /^[a-z]$/i.test(rest[0]) && /^\d+$/.test(t) && /\p{L}/u.test(key)) break;
            key += t;
            // Дальше ровно два номера через «_» или «-» — сцена и страница («k07_003_006» — набор k07, сцена 003): альбом
            // сцены. «x01 (1) (2)» — другое
            const tail = tokens.slice(i + 1).join('');
            if (rest.length === 2 && /^[_-]\d+[_-]\d+$/.test(tail)) key += tokens[i + 1] + rest[0];
            break;
        }
        key += t;
    }
    return `${dir}/${key.replace(/[_\-\s.(@]+$/, '') || name}`;
}

// PictureAnimation: включено ли в плагине «вернуться к первому кадру» (ReturnToFirstCell, 最初のセルに戻る) — от него зависит,
// на каком кадре встаёт анимация без цикла. Записи plugins.js — pluginParts: по одной, при любом порядке ключей. Плагина
// нет или выключен, параметра нет — «нет», как у самого плагина
// Звук сцен из данных игры. soundIds — таблицы «ID → файл» (data/Bgm_list.json { bgmID, File, AutoVolume }, Bgs_list, Se_list: плагины
// PlayBGMId, PlayBGSId, PlaySEId); mapVoice — голоса BasicMapVoice_MZ (включён в plugins.js): data/MapVoice.json { voices: [{ name, … }] }
// и папка FolderPrefix («voice/» → audio/voice/<папка 000>/<имя>). Нет файлов — пусто: сцены как раньше. bgs — плагины, с которыми фоновых
// звуков разом несколько: lines — ParallelBgs, линии ('line' — «Затухание BGS» гасит текущую, 'all' — все), art — Art_MultiBgs, slot и
// seSlot — слой по умолчанию у GOG_MultiBgsLayer и GOG_SeFollowAudio. gains — поправки к отдельным файлам из настроек NRP_AudioManager:
// [вид, имя, { vol, pitch — в процентах, pan — прибавка }]; пустое поле — без поправки, 0 — поправка
async function soundTables(root) {
    const data = path.join(root, 'data');
    const out = {};
    const ids = {};
    for (const [kind, file, idKey] of [['bgm', 'Bgm_list.json', 'bgmID'], ['bgs', 'Bgs_list.json', 'bgsID'], ['se', 'Se_list.json', 'seID']]) {
        const t = await readGameJson(root, path.join(data, file)).catch(() => null);
        if (!t || !Array.isArray(t[idKey]) || !Array.isArray(t.File)) continue;
        const map = new Map();
        t[idKey].forEach((id, k) => { if (id && t.File[k] && !map.has(String(id))) map.set(String(id), { file: String(t.File[k]), ...(Array.isArray(t.AutoVolume) && Number.isFinite(Number(t.AutoVolume[k])) ? { vol: Number(t.AutoVolume[k]) } : {}) }); });
        if (map.size) ids[kind] = map;
    }
    if (Object.keys(ids).length) out.soundIds = ids;
    let plugins = null;
    try { plugins = pluginEntries(await readGameText(root, path.join(root, 'js', 'plugins.js'))); } catch { plugins = null; }
    const bmv = (plugins || []).find((x) => x && x.status && /(?:^|\/)BasicMapVoice_MZ$/.test(String(x.name)));
    if (bmv) {
        const list = await readGameJson(root, path.join(data, 'MapVoice.json')).catch(() => null);
        const names = list && Array.isArray(list.voices) ? list.voices.map((v) => (v && typeof v === 'object' ? v : null)) : null;
        const [kind, ...rest] = String(bmv.parameters?.FolderPrefix || 'voice/').split('/').filter(Boolean);
        if (names && names.length && kind) out.mapVoice = { kind: kind.toLowerCase(), base: rest.map((x) => `${x.toLowerCase()}/`).join(''), names };
    }
    const plugin = (re) => (plugins || []).find((x) => x && x.status === true && re.test(String(x.name)) && !/\\|\.\./.test(x.name));
    const line = plugin(/(?:^|\/)ParallelBgs$/i);
    // Гасит ли «Затухание BGS» одну линию, видно только по коду: версии у MV и MZ зовутся одинаково
    const code = line ? await readGameText(root, path.join(root, 'js', 'plugins', `${line.name}.js`)).catch(() => '') : '';
    const gog = plugin(/(?:^|\/)GOG_MultiBgsLayer$/), after = plugin(/(?:^|\/)GOG_SeFollowAudio$/);
    const bgs = {
        ...(code ? { lines: code.includes('_bgsFadeOutByLine') ? 'line' : 'all' } : {}),
        ...(plugin(/(?:^|\/)Art_MultiBgs$/) ? { art: true } : {}),
        ...(gog ? { slot: String(gog.parameters?.defaultSlot || 'layer1') } : {}),
        ...(after ? { seSlot: String(after.parameters?.defaultExtraSlot || 'layer1') } : {}),
    };
    if (Object.keys(bgs).length) out.bgs = bgs;
    const nrp = plugin(/(?:^|\/)NRP_AudioManager$/);
    out.gains = nrp ? ['bgm', 'bgs', 'me', 'se'].flatMap((kind) => {
        try {
            const list = JSON.parse(nrp.parameters?.[`${kind[0].toUpperCase()}${kind.slice(1)}Settings`] || '[]').map((x) => JSON.parse(x));
            const by = (x) => Object.fromEntries([['vol', x.Volume], ['pitch', x.Pitch], ['pan', x.Pan]].filter(([, v]) => v !== undefined && v !== '' && Number.isFinite(Number(v))).map(([k, v]) => [k, Number(v)]));
            // Имя в списке дважды — плагин берёт первую запись
            return list.filter((x) => x.Name).map((x) => [kind, String(x.Name), by(x)]).reverse();
        } catch { return []; }
    }) : [];
    return out;
}

// Тряска экрана не вбок: включённый плагин переписывает Spriteset_Base.updatePosition и прибавляет shake() к y, а не к x (так
// делает Vertical_Swinging, «シェイクを縦にするよ»). Смотрим код плагина, а не имя: копии бывают под другими именами. Плагины
// идут по порядку, и переписывает последний. Ответ — угол тряски в градусах (90 — вверх-вниз), 0 — вбок, как в движке
async function shakeAngle(root) {
    let list;
    try { list = pluginEntries(await readGameText(root, path.join(root, 'js', 'plugins.js'))); } catch { return 0; }
    let angle = 0;
    for (const p of list || []) {
        const name = typeof p.name === 'string' ? p.name : '';
        // Имя с «..» или обратной косой — мимо: файл читаем только внутри js/plugins (подпапка «папка/имя» — можно)
        if (p.status !== true || !name || /\\|\.\./.test(name)) continue;
        let code;
        try { code = await readGameText(root, path.join(root, 'js', 'plugins', `${name}.js`)); } catch { continue; }
        if (!code.includes('updatePosition')) continue;
        // Тело — до парной скобки (scenes.braceEnd: строки и комментарии скобок не считают), а не до первой «};» на своей строке:
        // объект или вложенная функция внутри иначе обрежут тело раньше shake(). Переписанных в файле несколько — действует последнее
        const head = /Spriteset_Base\.prototype\.updatePosition\s*=\s*function\s*\([^)]*\)\s*\{/g;
        for (let m; (m = head.exec(code));) {
            const from = m.index + m[0].length - 1;
            const end = scenes.braceEnd(code, from);
            const body = code.slice(from, end > 0 ? end : from + 4000);
            const y = /this\.y\s*\+=[^;]*shake\s*\(/.test(body), x = /this\.x\s*\+=[^;]*shake\s*\(/.test(body);
            if (x || y) angle = y && !x ? 90 : 0;
        }
    }
    return angle;
}

async function paFirstCell(root) {
    let src;
    try { src = await readGameText(root, path.join(root, 'js', 'plugins.js')); } catch { return false; }
    for (const part of pluginParts(src)) {
        const name = /^\s*["']([^"']*)["']/.exec(part)?.[1] || '';
        if (name !== 'PictureAnimation' && !name.endsWith('/PictureAnimation')) continue;
        if (!/["']?status["']?\s*:\s*true\b/.test(part)) continue;
        const m = /["']?(?:ReturnToFirstCell|returnToFirstCell|最初のセルに戻る)["']?\s*:\s*["']\s*([^"']*)["']/.exec(part);
        return !!m && /^(?:true|on)$/i.test(m[1].trim());
    }
    return false;
}

// Наборы Spine: «X.atlas» с «X.json» рядом (скелет в JSON; бинарный .skel плеер галереи не читает). Версии, которые знает
// проигрыватель: 3.7, 3.8, 4.0, 4.1. Ищем по всей папке игры: у игр наборы лежат где угодно (img/pSpineAssets, img/spines, spine/)
const SPINE_VERSION = /^(?:3\.[78]|4\.[01])(?:\.|$)/;
const SPINE_SKIP = new Set(['audio', 'movies', 'node_modules', 'fonts', 'locales', 'save', 'saves', 'data', 'js', 'css']);
async function findSpines(root) {
    const found = [];
    const walk = async (rel, depth) => {
        const list = await trouble.readAgain(rel, () => fsp.readdir(path.join(root, rel), { withFileTypes: true })).catch(() => []);
        const names = new Set(list.filter((e) => e.isFile()).map((e) => e.name));
        for (const name of names) {
            const m = /^(.+)\.atlas$/i.exec(name);
            const json = m && [`${m[1]}.json`, `${m[1]}.JSON`].find((n) => names.has(n));
            if (!json) continue;
            try {
                const atlasRel = `${rel}/${name}`, skeletonRel = `${rel}/${json}`;
                const [atlas, skeleton] = await Promise.all([fsp.readFile(path.join(root, atlasRel), 'utf8'), fsp.readFile(path.join(root, skeletonRel), 'utf8')]);
                const data = JSON.parse(skeleton.replace(/^\uFEFF/, ''));
                const version = String(data?.skeleton?.spine || '');
                const animations = Object.keys(data?.animations || {});
                if (!SPINE_VERSION.test(version) || !animations.length) continue;
                // Скелет-кукла (портрет «tachie»: лицо и руки включаются скинами по ходу игры) в скине по умолчанию почти пуст —
                // сам по себе он не покажет ничего: как набор для просмотра не годится
                const skins = Array.isArray(data.skins) ? data.skins : Object.entries(data.skins || {}).map(([name, attachments]) => ({ name, attachments }));
                const shown = skins.find((k) => k.name === 'default')?.attachments || {};
                const named = (data.slots || []).filter((x) => x.attachment);
                if (!named.length || named.filter((x) => shown[x.name]?.[x.attachment]).length * 2 < named.length) continue;
                // Страницы атласа: строка без двоеточия после пустой строки (или в начале) — имя файла страницы
                const lines = atlas.split(/\r?\n/);
                const pages = lines.filter((l, i) => l.trim() && !l.includes(':') && !/^\s/.test(l) && (i === 0 || !lines[i - 1].trim()) && /\.(png|jpe?g|webp)$/i.test(l.trim())).map((l) => `${rel}/${l.trim()}`);
                if (!pages.length || pages.some((r) => r.includes('..'))) continue;
                for (const r of pages) await fsp.access(path.join(root, r));
                found.push({ rel, stem: m[1], atlas: atlasRel, skeleton: skeletonRel, version, pages, animations });
            } catch (e) { trouble.unread(`${rel}/${name}`, e); /* не набор Spine или битый — остаётся как было */ }
        }
        if (depth >= 8) return;
        for (const e of list) if (e.isDirectory() && !SPINE_SKIP.has(e.name.toLowerCase()) && !e.name.startsWith('.')) await walk(`${rel}/${e.name}`, depth + 1);
    };
    await walk('.', 0);
    return found.map((x) => ({ ...x, atlas: x.atlas.slice(2), skeleton: x.skeleton.slice(2), pages: x.pages.map((r) => r.slice(2)), rel: x.rel.slice(2) }));
}

// Модели Live2D (Cubism 3 и новее, .moc3). Берём только те, что перечислены в плагине игры: в папках бывают заготовки и
// остатки, которые игра не показывает. Плагины двух видов: PictureLive2D («json file»: «папка/имя» без .model3.json,
// лежит в img/live2d) и Live2DInterfaceMZ («Modelname» и «folderpath»: файл — «папка/последняя часть папки.model3.json»).
// Запись плагина — pluginParts (одна запись, любой порядок ключей), а списки в ней вложены строкой в строку (слоёв экранирования
// бывает до трёх) — поэтому обратные косые убираем и ищем слова
const L2D_MAX = [1024, 2048, 4096, 8192]; // на какую сторону клиент просит ужать текстуру: чужие числа не берём — копии любой ширины заполнили бы диск
// Скрипты (ядро Cubism) не отдаются: код из папки игры на адресе библиотеки получил бы её вход. Ядро грузит рамка проигрывателя на
// адресе игр (api/src/rig/live2d.js) с ключом игры, как сама игра
const L2D_TYPE = { json: 'application/json', moc3: 'application/octet-stream', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
// Версия формата moc3: байт сразу после «MOC3» (1 — Cubism 3.0, 2 — 3.3, 3 — 4.0, 4 — 4.2, 5 — 5.0). Ядро старше модели её
// не читает — клиенту нужен номер, чтобы взять ядро игры подходящее
function mocVersion(buf) {
    return buf && buf.length >= 5 && buf.subarray(0, 4).toString('latin1') === 'MOC3' ? buf[4] : 0;
}
// Какие модели называет плагин: { tails — «папка/имя» (хвост пути, PictureLive2D), exact — полный путь → имя модели (Interface),
// tags — у Interface путь → метки движений «m-01» → «Idle_1, Idle_2» (motiongroupnames), def — положение и масштаб по умолчанию
// и места left/middle/right (параметры плагина) }
async function live2dListed(root) {
    const out = { tails: new Set(), exact: new Map(), tags: new Map(), def: {} };
    let src;
    try { src = await readGameText(root, path.join(root, 'js', 'plugins.js')); } catch { return out; }
    for (const part of pluginParts(src)) {
        const name = /^\s*["']([^"']*)["']/.exec(part)?.[1] || '';
        if (!/live2d/i.test(name) || !/["']?status["']?\s*:\s*true\b/.test(part)) continue;
        const flat = part.replace(/\\/g, '');
        const list = /["']?json file["']?\s*:\s*["']?\[([^\]]*)\]/.exec(flat)?.[1];
        for (const m of (list || '').matchAll(/["']([^"']+)["']/g)) out.tails.add(m[1].trim().replace(/^\.?\//, '').toLowerCase());
        for (const chunk of flat.split(/Modelname/).slice(1)) {
            const label = /^["']?\s*:\s*["']([^"']*)["']/.exec(chunk)?.[1] || '';
            const dir = /folderpath["']?\s*:\s*["']([^"']+)["']/.exec(chunk)?.[1];
            if (!dir) continue;
            const clean = dir.trim().replace(/^\.?\//, '').replace(/\/+$/, '');
            if (!clean) continue;
            const key = `${clean}/${clean.split('/').pop()}`.toLowerCase();
            out.exact.set(key, label.trim());
            // Метки движений: «<m-01:Idle_1>» (после снятия косых «\n» между ними стало «n» — на разбор не влияет)
            const tags = {};
            for (const t of chunk.matchAll(/<([^<>:]+):([^<>]*)>/g)) tags[t[1].trim()] = t[2].trim();
            out.tags.set(key, tags);
        }
        // Положение и масштаб по умолчанию, места left/middle/right: числа среди параметров плагина (в списке моделей таких ключей нет)
        const num = (k) => { const v = new RegExp(`\\b${k}["']?\\s*:\\s*["']?(-?\\d+(?:\\.\\d+)?)`).exec(flat); return v ? Number(v[1]) : undefined; };
        if (flat.includes('Modelname')) out.def = { x: num('middle'), y: num('vertical'), k: num('DefaultScale'), left: num('left'), middle: num('middle'), right: num('right') };
    }
    return out;
}
// Ядро игры: самое новое по MocVersion_NN в файле — общее с поиском проигрывателя Live2D (services/live2dRuntime.js)
const { live2dCore } = require('./live2dRuntime.js');
async function findLive2D(root) {
    const listed = await live2dListed(root);
    if (!listed.tails.size && !listed.exact.size) return [];
    const core = await live2dCore(root);
    if (!core) return [];
    const found = [];
    const walk = async (rel, depth) => {
        const list = await trouble.readAgain(rel, () => fsp.readdir(path.join(root, rel), { withFileTypes: true })).catch(() => []);
        for (const e of list) {
            const m = e.isFile() && /^(.+)\.model3\.json$/i.exec(e.name);
            if (!m) continue;
            const base = `${rel}/${m[1]}`.replace(/^\.\//, '');
            const low = base.toLowerCase();
            const label = listed.exact.get(low);
            if (label === undefined && ![...listed.tails].some((t) => low === t || low.endsWith(`/${t}`))) continue;
            try {
                const dir = rel.replace(/^\.\/?/, '');
                const data = JSON.parse((await fsp.readFile(path.join(root, rel, e.name), 'utf8')).replace(/^﻿/, ''));
                const refs = data?.FileReferences || {};
                // Путь из model3.json — от папки модели; наружу игры и абсолютные не берём
                const at = (ref) => {
                    if (typeof ref !== 'string' || !ref) return null;
                    const p = path.posix.normalize(`${dir}/${ref.replace(/\\/g, '/')}`.replace(/^\//, ''));
                    return p.startsWith('..') || path.posix.isAbsolute(p) ? null : p;
                };
                const must = [refs.Moc, ...(Array.isArray(refs.Textures) ? refs.Textures : [])];
                const maybe = [refs.Physics, refs.Pose, refs.DisplayInfo];
                const paths = [...must, ...maybe.filter(Boolean)].map(at);
                if (!refs.Moc || !must.slice(1).length || paths.some((p) => !p)) continue;
                for (const p of paths) await fsp.access(path.join(root, p));
                const mocPath = at(refs.Moc);
                const fh = await fsp.open(path.join(root, mocPath), 'r');
                const head = Buffer.alloc(8);
                try { await fh.read(head, 0, 8, 0); } finally { await fh.close(); }
                const moc = mocVersion(head);
                if (!moc) continue;
                // Движения: подпись — имя файла; два движения с одним именем (в разных группах) различаем группой, потом номером
                const motions = [];
                const seen = new Set();
                for (const [group, arr] of Object.entries(refs.Motions || {})) {
                    for (const [i, mo] of (Array.isArray(arr) ? arr : []).entries()) {
                        const p = at(mo?.File);
                        if (!p || !(await fsp.access(path.join(root, p)).then(() => true, () => false))) continue;
                        let name = path.posix.basename(p).replace(/\.motion3\.json$/i, '').replace(/#/g, '');
                        if (seen.has(name)) name = `${group || '-'}/${name}`;
                        for (let k = 2; seen.has(name); k++) name = `${name}~${k}`;
                        seen.add(name);
                        motions.push({ name, group, i, file: p, base: path.posix.basename(p).replace(/\.motion3\.json$/i, ''), ...(typeof mo.Name === 'string' && mo.Name ? { mname: mo.Name } : {}) });
                    }
                }
                const exps = [];
                for (const [i, ex] of (Array.isArray(refs.Expressions) ? refs.Expressions : []).entries()) {
                    const p = at(ex?.File);
                    if (p && await fsp.access(path.join(root, p)).then(() => true, () => false)) exps.push({ name: String(ex.Name || path.posix.basename(p).replace(/\.exp3\.json$/i, '')), i, file: p });
                }
                // Модель без движений — неподвижная поза (портрет с выражениями): один кадр без движения (i: -1)
                if (!motions.length && !exps.length) continue;
                if (!motions.length) motions.push({ name: m[1].replace(/#/g, ''), group: '', i: -1, file: null });
                found.push({
                    rel: dir, stem: m[1], model: `${dir}/${e.name}`.replace(/^\//, ''), moc, name: label || '', via: label === undefined ? 'pic' : 'if',
                    ...(label !== undefined ? { tags: listed.tags.get(low) || {}, def: listed.def } : {}), textures: must.slice(1).map(at), motions, exps,
                    files: [...new Set([`${dir}/${e.name}`.replace(/^\//, ''), ...paths, ...motions.map((x) => x.file).filter(Boolean), ...exps.map((x) => x.file)])],
                });
            } catch (err) { trouble.unread(`${rel}/${e.name}`, err); /* не модель или битая — остаётся как было */ }
        }
        if (depth >= 8) return;
        for (const e of list) if (e.isDirectory() && !SPINE_SKIP.has(e.name.toLowerCase()) && !e.name.startsWith('.')) await walk(`${rel}/${e.name}`, depth + 1);
    };
    await walk('.', 0);
    return found.map((x) => ({ ...x, core: core.rel, coreMoc: core.moc, files: [...x.files, core.rel] }));
}

// Движется ли картинка: GIF — всегда (неподвижных GIF в играх почти не бывает); WebP — флаг анимации в
// VP8X; PNG — блок acTL (APNG) до первых данных картинки. Зашифрованный — без своего заголовка (utils/rpgCrypt.js): блоки
// после первых 16 (у ART — 32) байт PNG не шифруются
function isAnimated(head) {
    let b = head;
    if (b.subarray(0, 4).toString('latin1') === 'GIF8') return true;
    if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 16).toString('latin1') === 'WEBPVP8X') return (b[20] & 0x02) !== 0;
    if (rpgCrypt.headOf(b)) b = rpgCrypt.decrypt(b);
    else if (b.subarray(12, 16).toString('latin1') !== 'IHDR') return false;
    // IHDR всегда первый и всегда 13 байт — следующий блок с 33-го байта. Так и у зашифрованного, где
    // сама подпись IHDR зашифрована
    for (let at = 33; at + 8 <= b.length;) {
        const type = b.subarray(at + 4, at + 8).toString('latin1');
        if (type === 'acTL') return true;
        if (type === 'IDAT' || type === 'IEND') return false;
        at += 12 + b.readUInt32BE(at);
    }
    return false;
}

// PNG: ширина и высота — байты 16–23. Зашифрованный — без своего заголовка: у штатного они не сложены с ключом, у ART сложены,
// но ключ есть в самой картинке (utils/rpgCrypt.js). GIF — свои
// 16-битные числа сразу за подписью. JPEG (простой или уже расшифрованный ключом) — по маркеру SOF (utils/imageHead.js);
// зашифрованный JPEG отсюда не виден — его размер у файла знает imageSize.
// noAlpha — прозрачности быть не может (JPEG, PNG серый или RGB без tRNS): такая картинка не прозрачный слой, как бы ни сжималась
function pngSize(head) {
    let b = head;
    if (b.subarray(0, 4).toString('latin1') === 'GIF8' && b.length >= 10) return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
    // Репаки «Compressed» пережимают картинки в WebP, а имя оставляют .png — размеры WebP в его
    // заголовке: VP8X (с прозрачностью) — 24-битные числа, VP8 (с потерями) и VP8L (без потерь) — свои
    if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' && b.length >= 30) {
        const kind = b.subarray(12, 16).toString('latin1');
        if (kind === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3), webp: true, ...(b[20] & 0x10 ? { alpha: true } : {}) };
        if (kind === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff, webp: true };
        if (kind === 'VP8L') {
            const bits = b.readUInt32LE(21);
            return { w: 1 + (bits & 0x3fff), h: 1 + ((bits >> 14) & 0x3fff), webp: true, ...((bits >>> 28) & 1 ? { alpha: true } : {}) };
        }
        return null;
    }
    // JPEG под любым именем. Маркера SOF в прочитанном нет (длинный Exif) — null: сборка дочитает файл (imageSize)
    if (imageHead.isJpeg(b)) { const s = imageHead.jpegHead(b); return s ? { ...s, jpeg: true, noAlpha: true } : null; }
    if (rpgCrypt.headOf(b)) b = rpgCrypt.decrypt(b);
    else if (b.subarray(12, 16).toString('latin1') !== 'IHDR') return null;
    if (b.length < 24) return null;
    // Поля IHDR, каких у PNG не бывает (заготовка без них), — про прозрачность не судим
    const valid = imageHead.ihdrOk(b);
    // Тип цвета (байт 25) не зашифрован: 4 и 6 — с прозрачностью; 3 — палитра, 0 и 2 — серый и RGB: прозрачные, если до
    // данных есть блок tRNS (палитрой так хранят портреты в рост на пустом холсте, у RGB это цвет-ключ). Блоков до данных
    // больше прочитанного (огромный профиль цвета) — про tRNS не знаем: ни прозрачной, ни сплошной такую не считаем
    const type = b[25];
    const trns = type === 4 || type === 6 ? false : imageHead.hasTrns(b);
    const alpha = type === 4 || type === 6 || trns === true;
    const noAlpha = valid && (type === 0 || type === 2) && trns === false;
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), ...(alpha ? { alpha: true } : {}), ...(type === 3 ? { palette: true } : {}), ...(noAlpha ? { noAlpha: true } : {}) };
}
// Размер слоя-источника для склейки: { iw, ih }, неизвестен — {}. JPEG не берём: ffmpeg поворачивает его по Exif, и стороны из
// заголовка не обязаны сойтись с тем, что он прочитает
function sourceSize(data) {
    const s = pngSize(data.subarray(0, 512));
    return s && !s.jpeg && s.w > 0 && s.h > 0 ? { iw: s.w, ih: s.h } : {};
}

// Размер картинки-файла по её началу head. Под .rpgmvp и .png_ бывает JPEG: подпись сложена с ключом, а на месте «IHDR» —
// Exif (8×65810 вместо 1600×900), поэтому зашифрованное сначала открываем ключом игры keyHex. Простой JPEG с Exif длиннее
// прочитанного — дочитываем (imageHead.jpegFileSize). Без ключа — по заголовку, как раньше
async function imageSize(file, head, keyHex) {
    const jpeg = () => imageHead.jpegFileSize(file, keyHex, head).catch(() => null);
    return (rpgCrypt.headOf(head) && await jpeg()) || pngSize(head) || (imageHead.isJpeg(head) ? await jpeg() : null);
}

// Длина ролика, есть ли в нём звук и размер кадра — ffprobe. Не разобрался или молчит дольше 10 секунд — считаем
// обычным роликом (с плеером, без повтора)
function probeVideo(file) {
    return new Promise((resolve) => {
        const proc = spawn('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', file]);
        let out = '';
        const timer = setTimeout(() => proc.kill('SIGKILL'), PROBE_TIMEOUT_MS);
        proc.on('error', () => { clearTimeout(timer); resolve(null); });
        if (!proc.stdout) return;   // труб нет, следом придёт error (см. shrink)
        proc.stdout.on('data', (d) => { out += d; });
        proc.on('close', () => {
            clearTimeout(timer);
            try {
                const info = JSON.parse(out);
                const v = (info.streams || []).find((s) => s.codec_type === 'video' && s.width && s.height);
                resolve({ duration: Number(info.format?.duration) || 0, audio: (info.streams || []).some((s) => s.codec_type === 'audio'), ...(v ? { w: v.width, h: v.height } : {}) });
            } catch {
                resolve(null);
            }
        });
    });
}

// Петля ли ролик (см. LOOP_MAX_SECONDS)
const isLoop = (info) => !!info && info.duration > 0 && info.duration <= LOOP_MAX_SECONDS && !info.audio;

async function readHead(file) {
    const fh = await fsp.open(file, 'r');
    try {
        const buf = Buffer.alloc(HEAD_BYTES);
        const { bytesRead } = await fh.read(buf, 0, HEAD_BYTES, 0);
        return buf.subarray(0, bytesRead);
    } finally {
        await fh.close();
    }
}

// Расшифровать картинку RPG Maker (MV .rpgmvp, MZ .png_) ключом игры (utils/gameData.js mediaKey). Незашифрованная — как есть
const decrypt = rpgCrypt.decrypt;

// Звуки игры: .ogg_/.m4a_ у MZ, .rpgmvo/.rpgmvm у MV (шифруются как картинки), обычные .ogg/.m4a и то, что браузер играет сам
const SOUND = /\.(ogg_?|m4a_?|rpgmvo|rpgmvm|mp3|wav|flac)$/i;
const SOUND_TYPE = { ogg: 'audio/ogg', rpgmvo: 'audio/ogg', m4a: 'audio/mp4', rpgmvm: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac' };
// Порядок разделов в списке: музыка и голоса первыми, эффекты последними
const SOUND_SECTIONS = ['music', 'voice', 'ambience', 'effects'];
// Озвучка: папка или файл со словом voice/vo/vc, «ボイス» или «音声»
const VOICE_NAME = /(^|[/_\-\s.])(voice|vo|vc)([/_\-\s.\d]|$)|ボイス|音声/i;
function soundSection(rel) {
    const top = rel.split('/')[1]?.toLowerCase();
    if (VOICE_NAME.test(rel.replace(/^audio\//i, ''))) return 'voice';
    if (top === 'bgm' || top === 'me') return 'music';
    if (top === 'bgs') return 'ambience';
    return 'effects';
}

// Имя без номеров: у кадров одной анимации оно общее
const frameStem = (rel) => rel.replace(IMAGE, '').toLowerCase().replace(/\d+/g, '#');

// Семья вариантов одной детали: папка и имя без номера и без последнего слова («l1_topB_cloth12» и «l1_topB_base2» — одна)
const cutFamily = (rel) => {
    const stem = path.posix.basename(rel).replace(IMAGE, '').toLowerCase().replace(/[\s_\-（(]*\d+[)）]?$/, '');
    return `${path.posix.dirname(rel)}|${/[\s_-]/.test(stem) ? stem.replace(/[\s_-]+[^\s_-]+$/, '') : stem}`;
};

// Вырезки без фона, у которых в склейках всегда есть пол: сестра по имени («pic_ruth/l1_topB_cloth1» — одежда, что в других
// склейках лежит поверх тела и фона) не стала слоем ни одной склейки и в «CG» висела бы одна, без фона. Вырезка в одной
// склейке без пола под собой снимает признак со всей семьи (CG события без фона, которую игра показывает сама).
// Деталью семья считается, только если одна из её вырезок в склейке лежит на другой и заметно легче её (одежда на теле, не
// вариант тела на варианте): вырезка прямо на полу («фон + фигура») — сама сцена, и её сёстры по имени — такие же целые кадры. Сестра тяжелее таких деталей
// (непрозрачность выше самой плотной из них на 0,1) — тоже целый кадр, а не деталь. Не замеренный файл (нет opaque) —
// ни пол, ни вырезка: решать по нему нечем
const OVER_RATIO = 0.7;
function floorCutOf(frames, entries) {
    const part = (rel) => { const e = entries.get(rel); return !!e && !!e.alpha && e.opaque < OPAQUE_BASE; };
    const solid = (rel) => { const e = entries.get(rel); return !!e && (!e.alpha || e.opaque >= OPAQUE_BASE); };
    const floored = new Map();
    const over = new Map();     // семья → самая большая непрозрачность вырезки, лежащей на другой вырезке
    for (const layers of Object.values(frames)) {
        if (layers.length < 2) continue;
        layers.forEach((l, i) => {
            if (!part(l.rel)) return;
            const k = cutFamily(l.rel);
            floored.set(k, floored.get(k) !== false && layers.slice(0, i).some((x) => solid(x.rel)));
            const o = entries.get(l.rel).opaque;
            if (layers.slice(0, i).some((x) => part(x.rel) && o <= OVER_RATIO * entries.get(x.rel).opaque)) over.set(k, Math.max(over.get(k) ?? 0, o));
        });
    }
    return (rel) => { const k = cutFamily(rel); return part(rel) && floored.get(k) === true && over.has(k) && entries.get(rel).opaque <= over.get(k) + 0.1; };
}

// count задач разом: list по порядку, fn(элемент)
async function pool(list, count, fn) {
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(count, list.length) }, async () => {
        while (next < list.length) await fn(list[next++]);
    }));
}

// Плагины, с которыми общие события «параллельно» идут и в бою: NRP_BattleParallelCommon (список или все; invalidOnMap —
// тогда только в бою), BattleParallelEvent (все). Нет их — в бою общие события «параллельно» не идут (так в MV/MZ)
async function battleParallel(root) {
    let list;
    try { const txt = await fsp.readFile(path.join(root, 'js', 'plugins.js'), 'utf8'); list = JSON.parse(txt.slice(txt.indexOf('['), txt.lastIndexOf(']') + 1)); } catch { return null; }
    const out = { all: false, ids: new Set(), mapOff: new Set() };
    let any = false;
    for (const p of Array.isArray(list) ? list : []) {
        if (!p || p.status !== true) continue;
        if (p.name === 'BattleParallelEvent') { out.all = true; any = true; }
        if (p.name !== 'NRP_BattleParallelCommon') continue;
        any = true;
        const pr = p.parameters || {};
        let ids = [];
        try { ids = JSON.parse(pr.commonEventsWhiteList || '[]').map(Number).filter(Number.isFinite); } catch { /* список не читается — без него */ }
        if (pr.validAllCommon === 'true') out.all = true;
        for (const id of ids) { out.ids.add(id); if (pr.invalidOnMap === 'true') out.mapOff.add(id); }
    }
    return any ? out : null;
}

class GalleryService {
    constructor() {
        this.gamesDir = '';
        this.mediaDir = '';
        this.building = new Map();     // игра → { done, total, promise }
        // Сборки оглавлений идут одна за другой (buildBusy): блок на десятки секунд от двух сразу не короче, а втрое хуже
        this.buildBusy = false;
        this.buildUrgent = [];         // ждут место: человек открыл игру без оглавления
        this.buildWaiters = [];        // ждут место: фон (подготовка, пересборка устаревшего, распознавание)
        this.refreshQueue = [];        // игры со «мягко» устаревшим оглавлением — пересобрать, когда людей нет
        this.refreshCurrent = null;
        this.refreshAgain = new Set();  // игры, чью фоновую сборку вытеснил человек, пока ею занимался runRefresh: вернуть в конец очереди
        this.refreshRunning = false;
        // Сборка оглавления в своём процессе (useBuildProcess): null — собираем в процессе API, как раньше (тесты, откат)
        this.buildHost = null;
        this.staleHost = null;         // подсчёт ничьих картинок — так же, в своём процессе
        this.buildCurrent = null;      // задание, что держит место сборки сейчас (для вытеснения фоновой человеком)
        this.buildFails = new Map();   // игра → { n, at, kind, oom }: сборка в процессе не удалась, до паузы новую не начинаем; oom — нехваток памяти подряд
        this.failBackoff = [10 * 60e3, 60 * 60e3, 6 * 60 * 60e3];
        this.retryTimers = new Map();  // игра → таймер повтора сборки, вышедшей со сбоем (retryLater)
        this.lastHumanAt = 0;          // когда человек в последний раз что-то спрашивал у сервера (noteHuman)
        this.humanQuietMs = HUMAN_QUIET_MS;
        this.refreshPauseMs = REFRESH_PAUSE_MS;
        this.refreshWaitMax = REFRESH_WAIT_MAX_MS;
        this.ownWaitMs = OWN_WAIT_MS;
        this.passHoldMs = PASS_HOLD_MS;
        this.builtMemo = new Map();    // игра → { mtimeMs, size, builtAt } — builtAtOf
        this.builtLog = [];            // последние сборки { id, from, to } — для журнала остановок (busyNow)
        // игра → { index, files: Set, bytes } — прочитанное оглавление; держим по весу (GALLERY_MEMO_MB), а не «20 игр»: лента обходит все игры
        this.memo = new ByteLru((Number(process.env.GALLERY_MEMO_MB) || 48) * 2 ** 20);
        this.soundMemo = new Map();    // игра → { list, files: Set } — звуки (sounds())
        this.langMemo = new Map();     // игра → { dir, table } — языки сцен (sceneLangs()), не больше LANG_MEMO игр
        this.langPending = new Map();  // `${игра}|${папка сценариев}` → сборка таблицы, которая идёт
        this.langWait = LANG_WAIT;     // сколько сцена ждёт таблицу языков, мс
        this.scriptBytes = SCRIPT_BYTES;
        this.looksMs = LOOKS_MS;
        this.castMemo = new Map();     // игра → { dir, table } — кто в сценах (cast()), не больше LANG_MEMO игр
        this.castPending = new Map();  // `${игра}|${папка сценариев}` → расчёт, который идёт
        this.thumbLane = lane(3);
        this.viewWaitMax = VIEW_WAIT_MAX;    // оригинал крупнее — человек не ждёт копию
        this.viewWaitMs = VIEW_WAIT_MS;
        this.viewDirMax = VIEW_DIR_MAX;     // потолок view/ одной игры
        this.viewMinFree = VIEW_MIN_FREE;   // свободного места, ниже которого копий для просмотра не пишем
        this.viewQueue = [];                // [игра, путь] — копии кадров ленты (queueViews)
        this.viewQueueRun = null;           // идущий runViewQueue
        this.viewPrep = null;               // идущий проход по обложкам (prepViews)
        this.viewPrepDone = new Map();      // игра → builtAt, при котором у всех её обложек CG уже есть копии
        this.viewPrepMax = VIEW_PREP_MAX;
        this.viewPrepPassMs = VIEW_PREP_PASS_MS;
        this.viewPrepPauseMs = VIEW_PREP_PAUSE_MS;
        this.nearQueue = [];                // игры, которым считать стопки похожих; открытая и новая — впереди (nearSoon)
        this.nearRun = null;                // идущий разбор nearQueue
        this.nearLast = Promise.resolve();  // последний начатый расчёт (nearMake): следующий ждёт его
        this.warming = new Map();           // игра → идущий прогрев миниатюр (prewarm): стопки считаем после него
        this.sceneLane = lane(Math.max(2, Math.min(4, os.cpus().length)));
        this.vision = vision;
        this.tags = tags;
        this.faces = faces;
        this.forgotten = new Map();     // игра → сколько раз оглавление сбрасывали (фоновый проход по старой — не в счёт)
        this.frameTurns = new FrameTurns();
        this.work = new PictureWork(this, { packEmbed, inBackground, pngSize });
        this.srcMemo = new Map();       // `файл\nразмер\nmtime` → { game, sha256, size, px }: хеш источника кадра не считаем заново (frameSources)
        this.tidied = new Set();        // игры, у которых уже убраны старые временные файлы склейки (tidy)
        this.sampleWork = new Map();    // игра → Map(кадр → работа доски): образцы распознавания, что склеивает помощник (visionAhead)
        // Ответы помощника, отозванные «Отозвать и пересчитать» (recall): `${игра}\n${вид}` → { keys, ver }. Проходы по игре вычёркивают
        // эти ключи из своих items перед записью — иначе проход, державший items в памяти, вернул бы их в файл
        this.drops = new Map();
        this.recalled = { embeds: new Set(), tags: new Set(), faces: new Set() };   // ключи, которые borrowed не отдаёт, пока идёт отзыв
        this.queueLog = new PictureQueueLog(this);
    }

    setDependencies({ gamesDir, mediaDir }) {
        this.gamesDir = gamesDir;
        this.mediaDir = mediaDir || path.join(gamesDir, '_media');
        this.vision.setDependencies?.({ mediaDir: this.mediaDir });
        this.tags.setDependencies?.({ mediaDir: this.mediaDir });
        this.faces.setDependencies?.({ mediaDir: this.mediaDir });
    }

    visionPath(id) { return path.join(this.mediaDir, id, 'gallery-vision.json'); }
    // Разбор всех кадров для поиска по картинкам (picturePass): векторы CLIP и теги разметчика — каждый в своём файле,
    // их пишут две очереди, которые идут каждая сама по себе
    picturesPath(id) { return path.join(this.mediaDir, id, 'gallery-pictures.json'); }
    tagsPath(id) { return path.join(this.mediaDir, id, 'gallery-tags.json'); }
    // Лица на кадрах сцен (facePass) — третий файл разбора, для «Кто есть кто»
    facesPath(id) { return path.join(this.mediaDir, id, 'gallery-faces.json'); }
    cloudPath(id) { return path.join(this.mediaDir, id, 'gallery-cloud.json'); }

    // Ответы распознавания по кадрам; от других подписей или модели — не в счёт
    async visionRead(id) {
        return (await this.visionLoad(id)).scores;
    }

    // Файл ответов целиком: scores — ответы по кадрам, embeds — векторы тех же кадров для поиска по картинкам (ключи те
    // же, значение — packEmbed)
    // broken: файл есть, но не читается (недописан) — поиск такой ответ не запоминает, а читает заново
    async visionLoad(id) {
        let text;
        try { text = await trouble.readAgain('ответы распознавания', () => fsp.readFile(this.visionPath(id), 'utf8')); } catch { return { scores: {}, embeds: {} }; }
        try {
            const c = JSON.parse(text);
            return c && c.version === this.vision.version && c.scores ? { scores: c.scores, embeds: c.embeds || {} } : { scores: {}, embeds: {} };
        } catch { return { scores: {}, embeds: {}, broken: true }; }
    }

    // Ключ ответа распознавания: файл — по пути и размеру; склейка — по её слоям
    visionKey(rel, size, layers) {
        // Без обрезки врезки: сборка ставит её позже, чем сверяет ответы
        const plain = layers && layers.map(({ crop, ...l }) => l);
        return layers ? `${rel}\n${crypto.createHash('sha1').update(JSON.stringify(plain)).digest('hex').slice(0, 16)}` : `${rel}\n${size}`;
    }

    // Кадры альбома, по которым судим, сцена ли он: обложка, середина, последний
    visionSamples(a) {
        const f = a.files;
        return [...new Set([a.cover || f[0], f[Math.floor(f.length / 2)], f[f.length - 1]])].filter(Boolean).slice(0, VISION_SAMPLES);
    }

    // Кадры, о которых судим вместе: альбом — один набор образцов, «Без сцены» — каждая картинка сама по себе: там лежат чужие друг
    // другу картинки, и по обложке с меню вся куча ушла бы в «Прочее» вместе с CG
    visionGroups(a) {
        return a.loose ? a.files.map((f) => [f]) : [this.visionSamples(a)];
    }

    // Фоном, по одной картинке: распознать кадры альбомов CG, у которых ответа ещё нет, и пересобрать оглавление
    // (остальное у пересборки — из кэшей, секунды). На игру — один проход за раз; новых ответов нет — без пересборки,
    // так что кадр, который не распознать (миниатюра не вышла), не гоняет сборку по кругу
    // progress — очередь разбора, которая начала проход (runPictures). Фоновый проход считает кадры по очереди с разбором
    // (pictureTurn); начатый открытием галереи — сразу: его ответов ждёт человек
    // → промис прохода; answered у него — «ответы записаны». Пересборка ждёт, пока человек не пользуется приложением (untilQuiet, до
    // 10 мин), и очередь разбора (runPictures) её не ждёт: у своего прохода её делает visionLater, у начатого сборкой — сам проход
    visionPass(id, progress = null) {
        this.visionRuns = this.visionRuns || new Map();
        if (this.visionRuns.has(id)) return this.visionRuns.get(id);
        if (!this.vision.available || turnedOff()) return Promise.resolve();
        const gen = this.forgotten.get(id) || 0;
        const turn = progress || background.getStore() ? (fn) => this.pictureTurn(fn) : (fn) => fn();
        let answered;
        const answers = new Promise((resolve) => { answered = resolve; });
        const run = inBackground(async () => {
            const index = await this.cached(id);
            if (!index) return;
            const all = await this.scenesOf(id);
            const { scores: known, embeds } = await this.visionLoad(id);
            const root = await this.contentRoot(id);
            // Векторы разбора кадров (picturePass): образец, у которого вектор уже есть, в счёт векторов не идёт (pictureTodo его не
            // считал). Только для прохода очереди — ему и нужен счёт
            const counted = progress ? (await this.passLoad(this.picturesPath(id), this.vision.embedModel)).items : null;
            let added = 0;
            // Дописанные векторы к уже известным ответам: файл сохраняем, а оглавление из-за них не пересобираем
            let filled = 0;
            // Сначала обложка; остальные кадры — только если обложка похожа на экран игры (сцену видно сразу, и так у
            // большинства альбомов — работы втрое меньше)
            // Ответ по кадру; VISION_FAILED — кадр не прочитать (миниатюра или ffmpeg не вышли): альбом с ним остаётся в CG,
            // и следующие сборки его не ждут. undefined — распознавать нечем (нет модели)
            const judge = async (rel) => {
                const layers = rel.startsWith(CG_PREFIX) ? all[rel.slice(CG_PREFIX.length)] : null;
                const size = layers ? 0 : await fsp.stat(path.join(root, realFile(rel))).then((st) => st.size, () => 0);
                const key = this.visionKey(rel, size, layers);
                // Готово — если есть и ответ, и вектор (у нечитаемого кадра вектора быть не может). Ответ без вектора (его
                // записали до поиска по картинкам) считаем заново ради вектора, а прежний ответ не трогаем
                if (known[key] !== undefined && (embeds[key] || known[key] === VISION_FAILED)) return known[key];
                const had = known[key];
                let score = VISION_FAILED;
                let thumb = null;
                const seen = {};
                // Образец склеивает помощник (visionAhead): ждём его работу здесь, вне хода кадров — ход держать незачем, пока считает
                // чужой компьютер. Не пришёл за SAMPLE_WAIT_MS или отдан серверу — склеит сам внутри хода, как раньше
                const sample = this.sampleWork.get(id)?.get(rel);
                if (sample && !sample.done) {
                    let timer;
                    await Promise.race([sample.promise, new Promise((resolve) => { timer = setTimeout(resolve, SAMPLE_WAIT_MS); })]);
                    clearTimeout(timer);
                }
                const went = await this.ownFrame(id, rel, 'распознавание', turn(async () => {
                    if (progress?.stopped || turnedOff()) return false;
                    // «Очередь разбора» в «Настройках» видит образец, который сервер распознаёт сейчас (pictureQueue.js)
                    if (progress) progress.judging = rel;
                    try {
                        thumb = await this.thumb(id, rel).catch(() => null);
                        if (thumb) { try { score = await this.vision.score(thumb, seen); } catch { score = VISION_FAILED; } }
                    } finally { if (progress?.judging === rel) progress.judging = null; }
                    return true;
                }), () => 'late');
                // Застрял: как нечитаемый (альбом остаётся в CG), но без записи — следующий проход попробует снова
                if (went === 'late') return had ?? VISION_FAILED;
                // Разбор выключили, пока кадр ждал очереди: как будто модели нет — готовое сохраняем, дальше не считаем
                if (!went) return undefined;
                if (thumb) {
                    // Вектор образца — тот же, что нужен поиску: кадр идёт в счёт векторов (pictureTodo его считал), иначе на большой
                    // игре «осталось» стояло бы все минуты распознавания
                    if (seen.embed) {
                        if (counted && counted[key] === undefined && !embeds[key]) this.passTick(progress, id);
                        embeds[key] = packEmbed(seen.embed);
                        if (had !== undefined) filled++;
                    }
                    if (score === null || score === undefined) return had === undefined ? undefined : had;
                }
                if (had !== undefined) return had;
                known[key] = score < 0 ? VISION_FAILED : Math.round(score * 1000) / 1000;
                added++;
                return known[key];
            };
            // Альбомы CG — до первого кадра, похожего на сцену (нечитаемый кадр — тоже конец: альбом остаётся в CG); пробы
            // сцен-панелей — после них, до первого уверенного кадра, нечитаемые пропускаем (сборка ждёт ответа по всем)
            const lists = [...index.albums.filter((a) => a.kind === 'cg' && !a.anim && !a.panel).flatMap((a) => this.visionGroups(a)).map((files) => ({ files, enough: VISION_SCENE })),
                ...(index.visionProbe || []).map((files) => ({ files, enough: VISION_PROMOTE, probe: true }))];
            let stop = false;
            for (const { files, enough, probe } of lists) {
                if (turnedOff()) break;
                for (const rel of files) {
                    const x = await judge(rel);
                    // Распознать нечем (нет модели) — дальше не пробуем, но уже распознанное сохраняем
                    if (x === undefined) { stop = true; break; }
                    if (x >= enough || (x === VISION_FAILED && !probe)) break;
                }
                if (stop) break;
            }
            // Игру обновили, пока шёл проход, — ответы устарели
            if (!(added || filled) || (this.forgotten.get(id) || 0) !== gen) return;
            // Через временный файл: поиск по картинкам читает этот файл в любой момент и не должен видеть половину
            const out = this.visionPath(id);
            try {
                await fsp.writeFile(`${out}.tmp`, JSON.stringify({ version: this.vision.version, scores: known, embeds }));
                await fsp.rename(`${out}.tmp`, out);
            } catch (e) { console.warn(`[Галерея] ${id}: ответы распознавания не записаны: ${e.message}`); return; }
            if (!added) return;
            if (progress) { this.visionLater(id, gen); return; }
            answered();
            await this.visionBuild(id, gen);
        }).catch((e) => console.warn(`[Галерея] ${id}: распознавание: ${e.message}`))
            .finally(() => { this.visionRuns.delete(id); answered(); });
        run.answered = answers;
        this.visionRuns.set(id, run);
        return run;
    }

    // Пересборка по новым ответам распознавания. Оглавление не удаляем: пока она идёт, открытая галерея работает по прежнему.
    // Сборка, начатая до записи ответов, их не видела — дождаться её и собрать ещё раз
    async visionBuild(id, gen) {
        await this.building.get(id)?.promise;
        if ((this.forgotten.get(id) || 0) !== gen) return;
        this.memo.delete(id);
        await this.buildQuiet(id);
    }

    // То же для очереди разбора, которая уже ушла к следующей игре: по одной, и тишины каждая ждёт сама. Иначе за десять минут, что
    // человек листает, их набралось бы на десятки игр, и они пошли бы подряд, хотя он всё ещё здесь
    visionLater(id, gen) {
        this.visionBuilds = (this.visionBuilds || Promise.resolve()).then(() => this.visionBuild(id, gen))
            .catch((e) => console.warn(`[Галерея] ${id}: распознавание: ${e.message}`));
    }

    // Файл разбора кадров: { model, items: { ключ кадра (visionKey): строка } }; от другой модели — пусто. Пустая строка —
    // кадр не прочитать, второй раз не пробуем. broken — файл есть, но не читается
    async passLoad(file, model) {
        let text;
        try { text = await fsp.readFile(file, 'utf8'); } catch { return { items: {} }; }
        try {
            const c = JSON.parse(text);
            return { items: c && c.model === model && c.items ? c.items : {} };
        } catch { return { items: {}, broken: true }; }
    }

    // Кадры для поиска по картинкам: все кадры альбомов CG, у анимации — первый (остальные — тот же рисунок в движении). У
    // других альбомов со сценой (ролики-сцены) — обложка и первый кадр каждой сцены: иначе фильтр по тегам в «Сценах» их не
    // видел бы. Наборы Spine и Live2D — без кадров: у них файлы не картинки
    pictureFrames(index) {
        const out = new Set();
        for (const a of index.albums) {
            if (a.kind === 'cg' && !a.panel) for (const f of a.anim ? a.files.slice(0, 1) : a.files) out.add(f);
            else if (a.script && a.kind !== 'dialogue' && !a.spine && !a.live2d) {
                for (const f of [a.cover || a.files[0], ...(a.scenes || []).map((g) => a.files[g.f?.[0]])]) if (f) out.add(f);
            }
        }
        return [...out];
    }

    // Фоном, по кадру: вектор CLIP (kind 'embeds') или теги разметчика ('tags') для каждого кадра поиска, у которого их
    // ещё нет. Распознавание (visionPass) смотрит 1–3 кадра альбома, а поиску нужны все: вариант сцены, где появилось
    // нужное, — отдельный кадр. Готовые векторы распознавания берём, а не считаем заново. Файл — каждые PASS_SAVE кадров
    // (перезапуск сервера продолжит с места) и в конце, уже без кадров, которых в оглавлении больше нет
    // progress — очередь, которая начала проход (runPictures): запомнена до первого await. Искать её здесь нельзя: пока читаются
    // файлы игры, разбор могут выключить, и проход не увидел бы, что его остановили (и дошёл бы до конца с открытой моделью)
    async picturePass(id, kind, progress = null) {
        const tagging = kind === 'tags';
        const model = tagging ? this.tags.version : this.vision.embedModel;
        const index = await this.cached(id);
        if (!index) return;
        const gen = this.forgotten.get(id) || 0;
        // Игры уже нет на диске (корзина, полка) — ничего не пишем
        const home = path.join(this.gamesDir, id);
        const here = () => fsp.access(home).then(() => true, () => false);
        if (!(await here())) return;
        const root = (await this.contentRoot(id)) || home;
        const out = tagging ? this.tagsPath(id) : this.picturesPath(id);
        const { items } = await this.passLoad(out, model);
        const ready = tagging ? {} : (await this.visionLoad(id)).embeds;
        const all = await this.scenesOf(id);
        const keep = new Set();
        let done = true;
        const dropper = this.dropper(id, kind, items);
        let cut = dropper.prune();
        const saver = this.passSaver(PASS_SAVE, () => (this.forgotten.get(id) || 0) === gen, async (prune) => {
            cut = dropper.prune() || cut;
            const kept = prune ? Object.fromEntries(Object.entries(items).filter(([k]) => keep.has(k))) : items;
            try {
                await fsp.writeFile(`${out}.tmp`, JSON.stringify({ model, items: kept }));
                await fsp.rename(`${out}.tmp`, out);
                await this.holdersAdd(kind, id, kept);
            } catch (e) { console.warn(`[Галерея] ${id}: разбор картинок не записан: ${e.message}`); }
        });
        // Ответ кадра своим прогоном: 'break' — дальше не идти (готовое сохраняем), 'continue' — кадр в следующий проход,
        // 'return' — игры больше нет; иначе ответ уже в items
        const computeFrame = async (rel, key, mark) => {
            // Миниатюры нет — файл не прочитать (пустая строка, второй раз не пробуем); миниатюра не вышла (ffmpeg не
            // успел на загруженном сервере) или модель ошиблась — не записываем: попробуем в следующий проход
            let thumb;
            let value;
            const went = await this.pictureTurn(async () => {
                // «В работе» в очереди «Настроек» — с этой минуты: кадр, что ждёт своей очереди, ещё не считается
                mark?.();
                // Пока кадр ждал очереди, разбор могли выключить, а игру — обновить: считать уже незачем
                if (progress?.stopped || (this.forgotten.get(id) || 0) !== gen) return false;
                thumb = await this.thumb(id, rel).catch(() => undefined);
                if (!thumb) return true;
                if (tagging) value = await this.tags.tag(thumb).catch(() => undefined);
                else {
                    const seen = {};
                    const score = await this.vision.score(thumb, seen).catch(() => undefined);
                    value = score === null ? null : seen.embed ? packEmbed(seen.embed) : undefined;
                }
                return true;
            });
            if (!went) { done = false; return 'break'; }
            if (thumb === null) {
                // Папку игры убрали (корзина, полка), пока шёл проход, — кадры не «нечитаемые», а просто не здесь
                if (!(await here())) return 'return';
                value = '';
            }
            // Модели нет (не скачалась, выключена) — дальше не пробуем, но готовое сохраняем
            if (value === null) { done = false; return 'break'; }
            if (value === undefined) { done = false; return 'continue'; }
            items[key] = value;
            return undefined;
        };
        // «Очередь разбора» в «Настройках» видит кадр, который сервер считает сам, и сколько их он успел (pictureQueue.js)
        const compute = (rel, key) => this.ownFrame(id, rel, tagging ? 'теги' : 'векторы',
            this.queueLog.own(progress, kind, id, rel, (mark) => computeFrame(rel, key, mark)), () => { done = false; return 'continue'; });
        // Помощник разбора на связи (pictureWork.js): кадры уходят на доску, в работе их до окна W, ответы пишутся по мере прихода.
        // Кадр, который помощник не осилил, считаем сами (compute). Помощника нет — окно один кадр и всё идёт, как всегда
        const pending = [];
        // Для окна очереди: где проход сейчас (at) и что ещё впереди; keyOf — ключ кадра, как в цикле ниже
        const frames = this.pictureFrames(index);
        const cur = progress ? (progress.cur = {
            game: id, frames, at: -1, items, ready, pending,
            keyOf: async (rel) => {
                const layers = rel.startsWith(CG_PREFIX) ? all[rel.slice(CG_PREFIX.length)] : null;
                const size = layers ? 0 : await fsp.stat(path.join(root, realFile(rel))).then((st) => st.size, () => 0);
                return this.visionKey(rel, size, layers);
            },
        }) : null;
        // Ответ помощника — в items и в счёт, как только пришёл, а не когда до кадра дойдёт проход: пока тот считает сам или ждёт застрявший
        // кадр, готовое не теряется и «осталось» в «Настройках» не стоит
        const take = (p, r) => {
            if (p.taken || r?.value === undefined || (this.forgotten.get(id) || 0) !== gen) return;
            p.taken = true;
            items[p.key] = r.value;
            saver.add();
            this.passTick(progress, id);
            this.holdersLive(kind, id, p.key, items, model);
        };
        const settle = async () => {
            const p = await this.nextDone(pending);
            const r = await p.handle.promise;
            if (r.cancelled) { done = false; return 'break'; }
            if ((this.forgotten.get(id) || 0) !== gen) return 'return';
            if (r.server) {
                const res = await compute(p.rel, p.key);
                this.passTick(progress, id);
                if (res) return res;
                this.holdersLive(kind, id, p.key, items, model);
                saver.add();
            } else take(p, r);
            await saver.step();
            return undefined;
        };
        // 'break' и 'return' — тем, что осталось на доске, ждать нечего; 'continue' — кадр уже пропущен
        const drain = async (all) => {
            while (pending.length && (all || pending.length >= this.work.window(kind) || pending.some((p) => p.handle.done))) {
                const res = await settle();
                if (res === 'break' || res === 'return') return res;
            }
            return undefined;
        };
        let broke = false;
        try {
            for (const rel of frames) {
                if (cur) cur.at++;
                // Игру обновили или убрали, пока шёл проход, — кадры уже другие
                if ((this.forgotten.get(id) || 0) !== gen) return;
                // Разбор выключили: готовое сохраняем (ниже), как будто модели не стало
                if (progress?.stopped) { done = false; broke = true; break; }
                const layers = rel.startsWith(CG_PREFIX) ? all[rel.slice(CG_PREFIX.length)] : null;
                const size = layers ? 0 : await fsp.stat(path.join(root, realFile(rel))).then((st) => st.size, () => 0);
                const key = this.visionKey(rel, size, layers);
                keep.add(key);
                if (items[key] !== undefined) continue;
                // Тот же кадр уже разобран в другой игре — берём ответ, модели не гоняем
                const same = ready[key] || (await this.borrowed(id, tagging ? 'tags' : 'embeds', model, rel, key, layers).catch(() => undefined));
                if (same) {
                    if (!ready[key]) this.passTick(progress, id);
                    items[key] = same;
                } else if (this.work.helping(kind)) {
                    const p = { rel, key, handle: this.work.submit({ game: id, kind, rel, key, layers }) };
                    p.handle.promise.then((r) => take(p, r));
                    pending.push(p);
                    const res = await drain(false);
                    if (res === 'break') { broke = true; break; }
                    if (res === 'return') return;
                    continue;
                } else {
                    // В счёт идут только кадры, у которых ответа не было: готовые проход перескакивает за миллисекунды
                    this.passTick(progress, id);
                    const res = await compute(rel, key);
                    if (res === 'break') { broke = true; break; }
                    if (res === 'return') return;
                    if (res === 'continue') continue;
                }
                saver.add();
                await saver.step();
            }
            if (!broke && (await drain(true)) === 'return') return;
        } finally {
            saver.end();
            if (progress?.cur === cur) progress.cur = null;
            // Ответы помощника, что уже пришли, но до settle не дошли (разбор выключили, проход прервался): пишем, а не
            // выбрасываем — иначе помощник считал впустую до окна кадров. Игру пересобрали — ключи уже другие, не пишем
            for (const p of pending) if (p.handle.done) take(p, p.handle.result);
            this.work.release(pending.map((p) => p.handle));
        }
        if ((this.forgotten.get(id) || 0) !== gen) return;
        cut = dropper.prune() || cut;
        if (saver.fresh || cut || (done && Object.keys(items).length !== keep.size)) await saver.save(done);
        dropper.end();
    }

    // Когда проход разбора пишет файл ответов: каждые every новых кадров (step), а стоит на одном кадре — раз в passHoldMs всё, что уже
    // пришло: перезапуск сервера готового не теряет. Записи идут по одной — временный файл у них общий. alive — игру не пересобрали
    passSaver(every, alive, write) {
        const s = { fresh: 0, left: 0, last: Promise.resolve() };
        s.add = () => { s.fresh++; s.left++; };
        s.save = (prune) => { s.left = 0; s.last = s.last.catch(() => {}).then(() => write(prune)); return s.last; };
        s.step = () => (s.left >= every ? s.save(false) : undefined);
        const timer = setInterval(() => { if (s.left && alive()) s.save(false); }, this.passHoldMs);
        timer.unref?.();
        s.end = () => clearInterval(timer);
        return s;
    }

    // Кадр прохода, на который доска уже ответила, — из любого места окна; таких нет — первый, на который ответит. По порядку ждать нельзя:
    // один застрявший кадр держал бы ответы остальных, а так он занимает только своё место в окне
    async nextDone(pending) {
        const at = () => pending.findIndex((p) => p.handle.done);
        if (at() < 0) await Promise.race(pending.map((p) => p.handle.promise));
        return pending.splice(Math.max(0, at()), 1)[0];
    }

    // Кадр, который проход считает сам, — не дольше ownWaitMs: зависшее чтение диска не держит очередь навсегда. Срок вышел — ответ late(),
    // кадр остаётся следующему проходу
    ownFrame(id, rel, what, job, late) {
        return within(job, this.ownWaitMs, () => {
            console.warn(`[Галерея] ${id}: ${rel} (${what}) не посчитан за ${Math.round(this.ownWaitMs / 60000)} мин — оставляю следующему проходу`);
            return late();
        });
    }

    // Кадры сцен для лиц (facePass): у каждого альбома сцены с людьми по «Кто в сцене» — до FACE_FRAMES кадров, равномерно
    // (первый и последний). Только картинки: ролики и наборы Spine/Live2D не в счёт. Альбом без людей в сцене лицам не нужен:
    // их берут люди из списка, а тех, кого в сцене нет, из неё не взять. Альбом, где из людей только спрятанная из ряда главная
    // (leadRows), — тоже, но не больше FACE_LEAD на игру, первые по оглавлению (ранние сцены — их «Без спойлеров» найдёт раньше):
    // иначе у игры с одной героиней (в ряду никого, у Rowan таких альбомов 28) лица не было бы никогда, а без предела — ещё 1 340
    // альбомов по всей библиотеке (замер на большой библиотеке). → [{ rel, albums: [ключи] }]
    faceFrames(index, cast) {
        const rows = cast?.scenes?.rows;
        if (!rows) return [];
        // Ключ альбома — до последнего перевода строки: альбом, названный двухстрочной репликой игры, сам с переводом строки
        const albumOf = (k) => k.slice(0, k.lastIndexOf('\n'));
        const cast_ = new Set(Object.keys(rows).map(albumOf));
        const lead = new Set(Object.keys(cast.scenes.leadRows || {}).map(albumOf).filter((k) => !cast_.has(k)));
        let leadLeft = FACE_LEAD;
        const out = new Map();
        for (const a of index.albums) {
            if (!a.script || a.kind === 'dialogue' || a.spine || a.live2d || !(cast_.has(a.key) || (lead.has(a.key) && leadLeft > 0))) continue;
            const files = a.files.filter((f) => f.startsWith(CG_PREFIX) || IMAGE.test(f));
            if (!cast_.has(a.key) && files.length) leadLeft--;
            const k = Math.min(FACE_FRAMES, files.length);
            for (const f of new Set(Array.from({ length: k }, (_, j) => files[Math.round((j * (files.length - 1)) / Math.max(1, k - 1))]))) {
                (out.get(f) || out.set(f, { rel: f, albums: [] }).get(f)).albums.push(a.key);
            }
        }
        return [...out.values()];
    }

    // Фоном, по кадру: лица на кадрах сцен (galleryFaces) и по каждому лицу от FACES_MIN точек — тесная обрезка головы, которую
    // оценивает разбор тегов (rate): хватит ли ему лица для картинки человека, решает peopleCg.js по этим числам. Файл
    // gallery-faces.json: { model, items: { ключ кадра: [[x, y, w, h, уверенность, теги, рейтинг, ox, oy, сторона, у края]] } };
    // [] — лиц нет, '' — кадр не прочитать. Запись, перезапуск и выключение — как у picturePass. Строго по одному кадру за раз
    // в той же очереди (pictureTurn) и с тем же низким приоритетом; готовые кадры не считаются заново
    async facePass(id, progress = null) {
        if (!this.faces.available || !this.tags.available || turnedOff() || !analysisOn()) return;
        const model = `${this.faces.version}.${this.tags.version}`;
        const index = await this.cached(id);
        if (!index || !index.scripts) return;
        const gen = this.forgotten.get(id) || 0;
        const home = path.join(this.gamesDir, id);
        const here = () => fsp.access(home).then(() => true, () => false);
        if (!(await here())) return;
        const root = (await this.contentRoot(id)) || home;
        const cast = await this.cast(id, index).catch(() => null);
        // «Кто в сцене» не прочитался — кадров нет не потому, что сцен нет: готовый файл лиц (часы работы) не прореживаем
        if (!cast) return;
        const frames = this.faceFrames(index, cast);
        const out = this.facesPath(id);
        const { items } = await this.passLoad(out, model);
        const all = await this.scenesOf(id);
        const keep = new Set();
        let done = true;
        const dropper = this.dropper(id, 'faces', items);
        let cut = dropper.prune();
        const saver = this.passSaver(FACE_SAVE, () => (this.forgotten.get(id) || 0) === gen, async (prune) => {
            cut = dropper.prune() || cut;
            const kept = prune ? Object.fromEntries(Object.entries(items).filter(([k]) => keep.has(k))) : items;
            try {
                await fsp.writeFile(`${out}.tmp`, JSON.stringify({ model, items: kept }));
                await fsp.rename(`${out}.tmp`, out);
                await this.holdersAdd('faces', id, kept);
            } catch (e) { console.warn(`[Галерея] ${id}: лица в сценах не записаны: ${e.message}`); }
        });
        const stale = () => progress?.stopped || (this.forgotten.get(id) || 0) !== gen;
        // Лица кадра своим прогоном: 'break' / 'continue' / 'return' — как у compute в picturePass; иначе ответ уже в items
        const computeFrame = async (rel, key, mark) => {
            const got = await this.image(id, rel).catch(() => null);
            const dims = got && pngSize(got.data);
            if (!got || !dims || !dims.w || !dims.h) {
                if (!(await here())) return 'return';
                items[key] = '';
                return 'continue';
            }
            // Кадр целиком — во временный файл: ffmpeg читает с диска, а склейка сцены живёт только в памяти
            const tmp = path.join(os.tmpdir(), `mimikin-face-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
            let value;
            try {
                await fsp.writeFile(tmp, got.data);
                // Не CG, а значок или спрайт (frameRows): лица там не ищем
                const r = await faces.frameRows(tmp, dims.w, dims.h, { turn: (fn) => this.pictureTurn(() => { mark?.(); return fn(); }), stale, detector: this.faces, tags: this.tags });
                if (r.fail) {
                    done = false;
                    return r.fail === 'retry' ? 'continue' : 'break';
                }
                value = faces.finishRows(r.rows, dims.w, dims.h, this.tags);
            } finally {
                await fsp.rm(tmp, { force: true });
            }
            items[key] = value;
            return undefined;
        };
        const compute = (rel, key) => this.ownFrame(id, rel, 'лица', this.queueLog.own(progress, 'faces', id, rel, (mark) => computeFrame(rel, key, mark)), () => { done = false; return 'continue'; });
        // Помощник на связи — кадры уходят на доску (как в picturePass); не осилил — считаем сами
        const pending = [];
        const take = (p, r) => {
            if (p.taken || r?.value === undefined || (this.forgotten.get(id) || 0) !== gen) return;
            p.taken = true;
            items[p.key] = r.value;
            saver.add();
            this.holdersLive('faces', id, p.key, items, model);
        };
        const settle = async () => {
            const p = await this.nextDone(pending);
            const r = await p.handle.promise;
            if (r.cancelled) { done = false; return 'break'; }
            if ((this.forgotten.get(id) || 0) !== gen) return 'return';
            if (r.server) {
                const res = await compute(p.rel, p.key);
                if (res) return res;
                this.holdersLive('faces', id, p.key, items, model);
                saver.add();
            } else take(p, r);
            await saver.step();
            return undefined;
        };
        const drain = async (all) => {
            while (pending.length && (all || pending.length >= this.work.window('faces') || pending.some((p) => p.handle.done))) {
                const res = await settle();
                if (res === 'break' || res === 'return') return res;
            }
            return undefined;
        };
        let broke = false;
        try {
            for (const { rel } of frames) {
                if ((this.forgotten.get(id) || 0) !== gen) return;
                if (progress?.stopped) { done = false; broke = true; break; }
                const layers = rel.startsWith(CG_PREFIX) ? all[rel.slice(CG_PREFIX.length)] : null;
                const size = layers ? 0 : await fsp.stat(path.join(root, realFile(rel))).then((st) => st.size, () => 0);
                const key = this.visionKey(rel, size, layers);
                keep.add(key);
                if (progress) progress.done++;
                if (items[key] !== undefined) continue;
                const same = await this.borrowed(id, 'faces', model, rel, key, layers).catch(() => undefined);
                if (same) {
                    items[key] = same;
                    saver.add();
                    await saver.step();
                    continue;
                }
                if (this.work.helping('faces')) {
                    const p = { rel, key, handle: this.work.submit({ game: id, kind: 'faces', rel, key, layers }) };
                    p.handle.promise.then((r) => take(p, r));
                    pending.push(p);
                    const res = await drain(false);
                    if (res === 'break') { broke = true; break; }
                    if (res === 'return') return;
                    continue;
                }
                const res = await compute(rel, key);
                if (res === 'break') { broke = true; break; }
                if (res === 'return') return;
                if (res === 'continue') continue;
                saver.add();
                await saver.step();
            }
            if (!broke && (await drain(true)) === 'return') return;
        } finally {
            saver.end();
            // Ответы помощника, что уже пришли, но до settle не дошли, — как в picturePass
            for (const p of pending) if (p.handle.done) take(p, p.handle.result);
            this.work.release(pending.map((p) => p.handle));
        }
        if ((this.forgotten.get(id) || 0) !== gen) return;
        cut = dropper.prune() || cut;
        if (saver.fresh || cut || (done && Object.keys(items).length !== keep.size)) await saver.save(done);
        dropper.end();
    }

    // Один кадр фонового разбора. Тихо (picture_speed) — один на всю машину, с миниатюрой: две очереди сразу плюс потоки
    // разметчика держали ноутбук горячим часами. Настройка читается на каждый кадр: новая действует со следующего. Сюда —
    // только фон: всё, что просил человек (галерея, поиск, «Похожие»), зовёт модели напрямую и этой очереди не ждёт.
    // Первое скачивание модели идёт внутри хода, и это нарочно: файлы качаются по одному, а счётчик кадров — меньшее из двух
    // очередей — всё равно стоит, пока модели нет хотя бы у одной из них
    pictureTurn(fn) {
        return option('picture_speed') === 'fast' ? fn() : this.frameTurns.run(fn);
    }

    // Галерея готова к первому открытию: игру добавили или обновили — оглавление и миниатюры делаются сразу, фоном, а человек
    // не ждёт сборку, когда нажмёт «Галерея». Если он успел раньше, state() подхватит ту же сборку. Игра с готовым оглавлением
    // пропускается (обход всей библиотеки при старте — только чтение). По одной; first — новую или обновлённую игру следующей.
    // Включается вместе с разбором кадров (galleryModels, analysisOn): без него (и в тестах) сборка идёт по открытию, как раньше
    prepare(ids, { first = false } = {}) {
        if (!analysisOn()) return;
        const rest = (this.prepareIds || []).filter((id) => !ids.includes(id));
        this.prepareIds = first ? [...ids, ...rest] : [...rest, ...ids];
        if (!this.preparing) this.runPrepare();
    }

    // Папку положили мимо приложения (копируют руками, вотчер увидел её сразу): галерея из недокопированной папки осталась бы
    // неполной навсегда. Ждём, пока число файлов и их размер перестанут меняться; час не дождались — соберётся при открытии
    async prepareWhenQuiet(id) {
        if (!analysisOn()) return;
        let last = null;
        for (let i = 0; i < 120; i++) {
            const now = await this.folderPrint(id);
            if (now && now === last) { this.prepare([id], { first: true }); return; }
            last = now;
            await new Promise((resolve) => setTimeout(resolve, this.quietMs ?? 30 * 1000));
        }
    }

    // Отпечаток папки игры: файлов и байт. null — папки или картинок в ней ещё нет
    async folderPrint(id) {
        if (!(await this.contentRoot(id))) return null;
        const home = path.join(this.gamesDir, id);
        const list = await fsp.readdir(home, { recursive: true, withFileTypes: true }).catch(() => null);
        if (!list) return null;
        let files = 0;
        let bytes = 0;
        for (const e of list) {
            if (!e.isFile()) continue;
            files++;
            bytes += await fsp.stat(path.join(e.parentPath, e.name)).then((st) => st.size, () => 0);
        }
        return `${files}:${bytes}`;
    }

    async runPrepare() {
        this.preparing = true;
        try {
            while (this.prepareIds.length) {
                const id = this.prepareIds.shift();
                await inBackground(async () => {
                    // Сборка, начатая до обновления игры, индекс не запишет (runBuild) — дождаться её и собрать заново
                    await this.building.get(id)?.promise;
                    if (await this.cached(id)) return;
                    // Папки нет (убрали в корзину, пока ждала очереди) или в ней нечего смотреть: пустое оглавление осталось бы навсегда
                    if (!(await this.contentRoot(id))) return;
                    await this.buildQuiet(id, async () => !(await this.cached(id)));
                    const index = await this.cached(id);
                    if (!index) return;
                    this.prewarm(id, index);
                    if (index.scripts) await this.sceneLangs(id, index).catch(() => {});
                    if (index.scripts) await this.cast(id, index).catch(() => {});
                }).catch((e) => console.warn(`[Галерея] ${id}: подготовка: ${e.message}`));
            }
        } finally {
            this.preparing = false;
        }
    }

    // Файл ответов вида kind: теги, векторы или лица
    answerPath(kind, id) { return kind === 'tags' ? this.tagsPath(id) : kind === 'faces' ? this.facesPath(id) : this.picturesPath(id); }

    // Что в кадре, а не где лежит: sha1 расшифрованного файла; у склейки — слоёв (по их содержимому, а не путям) с их
    // положением и размером экрана. null — не прочитать: тогда ответ чужой игры не берём
    async frameContent(id, rel, layers) {
        const sha = (data) => crypto.createHash('sha1').update(data).digest('hex');
        const hashOf = async (r) => {
            if (!r || r.startsWith(CG_PREFIX)) return null;
            const found = await this.resolve(id, r);
            if (!found) return null;
            return sha(decrypt(await fsp.readFile(found.file), await mediaKey(found.root)));
        };
        try {
            if (!layers) return await hashOf(rel);
            const screen = (await this.cached(id))?.screen;
            if (!screen) return null;
            const parts = [];
            for (const l of layers) {
                const content = l.rel ? await hashOf(l.rel) : '';
                if (content === null) return null;
                parts.push({ ...l, rel: content });
            }
            return sha(JSON.stringify([screen.w, screen.h, parts]));
        } catch { return null; }
    }

    // Ответ на этот же кадр из другой игры библиотеки (копия игры, новая версия в соседней папке): undefined — нет, считаем.
    // Ключ (путь и размер, у склейки — слои) только подсказывает, у кого смотреть: берём ответ, когда совпало и содержимое
    // кадра. Пустой ответ («не прочитать») не берём. Ничего нового на диск не пишем: ответ ляжет в файл этой игры, как свой
    async borrowed(id, kind, model, rel, key, layers) {
        // Ответ отозван вместе с помощником (recall): пока файлы других игр не поправлены, копий с него не берём
        if (this.recalled[kind].has(key)) return undefined;
        let memo = this.holders?.[kind];
        if (!memo || memo.model !== model) {
            // Индекс строится один раз за проход очереди (runPictures его сбрасывает) и лениво, при первом кадре без ответа.
            // Файлы ответов всех игр — это десятки мегабайт JSON, поэтому между играми отдаём управление: сервер не замирает
            this.holders = this.holders || {};
            memo = this.holders[kind] = { model, cache: new Map(), keys: (async () => {
                const keys = new Map();
                for (const gid of await fsp.readdir(this.mediaDir).catch(() => [])) {
                    await new Promise((resolve) => setImmediate(resolve));
                    const { items } = await this.passLoad(this.answerPath(kind, gid), model);
                    for (const [k, v] of Object.entries(items)) if (v) (keys.get(k) || keys.set(k, []).get(k)).push(gid);
                }
                return keys;
            })() };
        }
        const owners = ((await memo.keys).get(key) || []).filter((gid) => gid !== id);
        if (!owners.length) return undefined;
        const mine = await this.frameContent(id, rel, layers);
        if (!mine) return undefined;
        for (const gid of owners) {
            if (!memo.cache.has(gid)) {
                if (memo.cache.size >= 4) memo.cache.delete(memo.cache.keys().next().value);
                memo.cache.set(gid, (await this.passLoad(this.answerPath(kind, gid), model)).items);
            }
            const value = memo.cache.get(gid)[key];
            if (!value) continue;
            const all = rel.startsWith(CG_PREFIX) ? await this.scenesOf(gid) : null;
            const theirs = await this.frameContent(gid, rel, all && all[rel.slice(CG_PREFIX.length)]);
            if (theirs === mine) return value;
        }
        return undefined;
    }

    // Ключи отозваны у всех игр сразу: каждый проход, что держит items в памяти, вычеркнет их (dropsOf) перед записью
    addDrops(games, kind, keys) {
        for (const k of keys) this.recalled[kind].add(k);
        for (const game of games) {
            const name = `${game}\n${kind}`;
            const e = this.drops.get(name) || { keys: new Set(), ver: 0 };
            for (const k of keys) e.keys.add(k);
            e.ver++;
            this.drops.set(name, e);
        }
    }

    dropsOf(game, kind) { return this.drops.get(`${game}\n${kind}`) || null; }

    // Проход закончил (или файл поправлен без прохода): запись снимается, если с тех пор ничего не добавили
    endDrops(game, kind, ver) {
        const name = `${game}\n${kind}`;
        const e = this.drops.get(name);
        if (!e || (ver !== undefined && e.ver !== ver)) return;
        this.drops.delete(name);
        if (![...this.drops.keys()].some((n) => n.endsWith(`\n${kind}`))) this.recalled[kind].clear();
    }

    // Отзыв ответов помощника (recall): проход держит items в памяти и пишет файл целиком, поэтому снятые ключи он вычёркивает
    // сам, перед каждой записью и в конце. Ответ, посчитанный после снятия, не трогаем: seen — что уже вычеркнуто
    dropper(id, kind, items) {
        const seen = new Set();
        let ver = -1;
        return {
            prune: () => {
                const e = this.dropsOf(id, kind);
                if (!e || e.ver === ver) return false;
                ver = e.ver;
                let any = false;
                for (const k of e.keys) {
                    if (seen.has(k)) continue;
                    seen.add(k);
                    if (items[k] !== undefined) { delete items[k]; any = true; }
                }
                return any;
            },
            end: () => this.endDrops(id, kind, ver),
        };
    }

    // «Отозвать и пересчитать»: снимает ответы помощника по ключам кадров (rows — строки helper_work: { key, kinds }) во всех
    // играх, а значит и копии, взятые через borrowed. Писатель файла один: по игре и виду, где идёт проход, ключи ложатся в
    // drops, и проход вычёркивает их сам; там, где прохода нет, файл правим здесь. Потом игры идут в очередь первыми, а кэши
    // ленты, поиска и индекс borrowed сброшены. Ключ — путь и размер, так что изредка заодно пересчитается чужой кадр: это безвредно
    async recall(rows) {
        const keys = { embeds: new Set(), tags: new Set(), faces: new Set() };
        for (const r of rows) for (const [kind, bit] of [['embeds', 1], ['tags', 2], ['faces', 4]]) if (r.kinds & bit) keys[kind].add(r.key);
        // Кадр, который склеил помощник (бит 8, ключ '@frame\n<кадр>\n<миниатюра>\n<ключ распознавания>'): его файлы удаляются, а ключ
        // распознавания переходит в ключи ответов — они посчитаны на этом кадре. Сервер склеит и посчитает заново
        for (const r of rows) {
            if (!(r.kinds & 8)) continue;
            const [mark, out, thumb, ...vkey] = String(r.key).split('\n');
            if (mark !== '@frame' || !/^[0-9a-f]{24}$/.test(out) || !/^[0-9a-f]{20}$/.test(thumb) || !r.game || r.game !== path.basename(r.game) || r.game.startsWith('.')) continue;
            await fsp.rm(path.join(this.mediaDir, r.game, 'scenes', `${out}.webp`), { force: true });
            await fsp.rm(path.join(this.mediaDir, r.game, 'gallery', `${thumb}.webp`), { force: true });
            // Пустой ключ распознавания (рецепт без него) ответов не помечает
            if (vkey.join('')) for (const kind of Object.keys(keys)) keys[kind].add(vkey.join('\n'));
        }
        const games = await fsp.readdir(this.mediaDir).catch(() => []);
        const running = (kind, game) => this.pictureQueue?.[kind]?.game === game;
        const touched = new Set();
        let removed = 0;
        for (const kind of Object.keys(keys)) {
            if (!keys[kind].size) continue;
            this.addDrops(games, kind, keys[kind]);
            if (this.holders) delete this.holders[kind];
            for (const game of games) {
                await new Promise((resolve) => setImmediate(resolve));
                const ver = this.dropsOf(game, kind).ver;
                if (running(kind, game)) { touched.add(game); continue; }
                const file = this.answerPath(kind, game);
                let c;
                try { c = JSON.parse(await fsp.readFile(file, 'utf8')); } catch { c = null; }
                const had = c?.items ? [...keys[kind]].filter((k) => k in c.items) : [];
                if (had.length && !running(kind, game)) {
                    for (const k of had) delete c.items[k];
                    try {
                        await fsp.writeFile(`${file}.recall.tmp`, JSON.stringify(c));
                        await fsp.rename(`${file}.recall.tmp`, file);
                        removed += had.length;
                        touched.add(game);
                    } catch (e) { console.warn(`[Галерея] ${game}: отзыв ответов не записан: ${e.message}`); }
                }
                // Проход, начавшийся за это время, вычеркнет ключи сам и снимет запись; нет прохода — запись больше не нужна
                if (!running(kind, game)) this.endDrops(game, kind, ver);
            }
        }
        for (const kind of Object.keys(keys)) if (this.holders) delete this.holders[kind];
        this.feedMemo?.clear();
        this.searchMemo?.clear();
        this.tagIndexMemo?.clear();
        if (touched.size) this.queuePictures([...touched], { first: true });
        return { games: touched.size, removed };
    }

    // Игра записала файл ответов — её новые ключи сразу в индекс borrowed (если он уже построен), без перечитывания файлов
    async holdersAdd(kind, id, items) {
        const memo = this.holders?.[kind];
        if (!memo) return;
        const keys = await memo.keys.catch(() => null);
        if (!keys || this.holders?.[kind] !== memo) return;
        for (const [k, v] of Object.entries(items)) {
            if (!v) continue;
            const owners = keys.get(k) || keys.set(k, []).get(k);
            if (!owners.includes(id)) owners.push(id);
        }
    }

    // Ответ записан в items прохода, но в файл ляжет позже (раз в PASS_SAVE кадров): копия в очереди сразу за этой игрой
    // (с помощником она проходит за минуты) уже может его взять. Ключ — в индекс, а список ответов игры — сам items прохода,
    // а не файл: перечитывать все файлы после каждой записи дорого (одни векторы — десятки мегабайт)
    holdersLive(kind, id, key, items, model) {
        const memo = this.holders?.[kind];
        if (!memo || memo.model !== model) return;
        memo.keys.then((keys) => {
            if (this.holders?.[kind] !== memo || !items[key]) return;
            const owners = keys.get(key) || keys.set(key, []).get(key);
            if (!owners.includes(id)) owners.push(id);
            memo.cache.set(id, items);
        }, () => {});
    }

    // Сколько кадров игры ещё ждут ответа очереди kind ('embeds' | 'tags'): без готовых и без тех, чей вектор уже дало
    // распознавание. Файл ответов читается как в picturePass; не вышло прочитать — считаем все кадры
    async pictureTodo(id, kind, sizes = null) {
        const index = await this.cached(id).catch(() => null);
        if (!index) return 0;
        const frames = this.pictureFrames(index);
        // Сколько кадров в игре всего — «сделано из всего» в окне очереди (pictureQueue.js)
        sizes?.set(id, frames.length);
        try {
            const tagging = kind === 'tags';
            const { items } = await this.passLoad(tagging ? this.tagsPath(id) : this.picturesPath(id), tagging ? this.tags.version : this.vision.embedModel);
            const ready = tagging ? {} : (await this.visionLoad(id)).embeds;
            const all = await this.scenesOf(id);
            const root = (await this.contentRoot(id)) || path.join(this.gamesDir, id);
            let n = 0;
            for (const rel of frames) {
                const layers = rel.startsWith(CG_PREFIX) ? all[rel.slice(CG_PREFIX.length)] : null;
                const size = layers ? 0 : await fsp.stat(path.join(root, realFile(rel))).then((st) => st.size, () => 0);
                const key = this.visionKey(rel, size, layers);
                if (items[key] === undefined && !ready[key]) n++;
            }
            return n;
        } catch { return frames.length; }
    }

    // Первые n кадров игры, которым разбор ещё нужен: нет вектора (ни от разбора, ни от распознавания) или нет тегов. Для окна
    // «Очередь разбора» (pictureQueue.js, ждущие игры); не вышло прочитать — первые кадры игры
    async pictureTodoFrames(id, n) {
        const index = await this.cached(id).catch(() => null);
        if (!index) return [];
        const frames = this.pictureFrames(index);
        try {
            const tags = (await this.passLoad(this.tagsPath(id), this.tags.version)).items;
            const vectors = (await this.passLoad(this.picturesPath(id), this.vision.embedModel)).items;
            const ready = (await this.visionLoad(id)).embeds;
            const all = await this.scenesOf(id);
            const root = (await this.contentRoot(id)) || path.join(this.gamesDir, id);
            const out = [];
            for (const rel of frames) {
                if (out.length >= n) break;
                const layers = rel.startsWith(CG_PREFIX) ? all[rel.slice(CG_PREFIX.length)] : null;
                const size = layers ? 0 : await fsp.stat(path.join(root, realFile(rel))).then((st) => st.size, () => 0);
                const key = this.visionKey(rel, size, layers);
                if (tags[key] === undefined || (vectors[key] === undefined && !ready[key])) out.push(rel);
            }
            return out;
        } catch { return frames.slice(0, n); }
    }

    // Разбор кадров библиотеки (picturePass) — две очереди, векторы и теги, каждая сама по себе: векторы быстрые (~0,35 с
    // на кадр с миниатюрой) и проходят библиотеку за часы, теги (~1,2 с) — за сутки-двое. Игры — по порядку ids
    // (недавние первыми); first — новую или пересобранную игру взять следующей. Включается переключателем в «Настройках»,
    // а не трогали его — PICTURE_PASS (образ и docker-compose.yml): без неё и в тестах — нет, разбор всей библиотеки надолго
    // занимает ядра машины: одно в тихом режиме, до трёх в быстром (picture_speed, pictureTurn)
    queuePictures(ids, { first = false } = {}) {
        if (!analysisOn() || !this.vision.available) return;
        // Прежний проход закончился — новый считается с нуля: «осталось N из M» и «Готово этим проходом» — про эту работу, а не про
        // всё, что сервер разобрал с запуска. Пока идёт хоть одна очередь, новые игры добавляются к нынешнему проходу
        if (this.pictureQueue && !PASS_KINDS.some((k) => this.pictureQueue[k]?.running)) {
            this.pictureQueue = null;
            this.queueLog.reset();
        }
        // worked — игры, у которых этим проходом хоть один кадр пошёл в счёт; finished — те из них, что прошли обе очереди
        const fresh = () => ({ ids: [], done: 0, todo: new Map(), sizes: new Map(), stamps: [], through: new Set() });
        this.pictureQueue = this.pictureQueue || { embeds: fresh(), tags: fresh(), worked: new Set(), finished: [] };
        // Лица в сценах — третья очередь, без чисел в строке «Настроек» (pictureStatus знает только, идёт ли она): число её кадров
        // зависит от «Кто в сцене»
        if (this.faces.available && !this.pictureQueue.faces) this.pictureQueue.faces = { ids: [], done: 0 };
        for (const kind of this.pictureQueue.faces ? ['embeds', 'tags', 'faces'] : ['embeds', 'tags']) {
            const q = this.pictureQueue[kind];
            // Пересобранную игру — вперёд, даже если она уже в очереди или идёт сейчас: кадры у неё теперь другие. Кадры
            // считаем у каждого нового прохода: та, что идёт сейчас, пройдёт ещё раз
            const add = ids.filter((id) => !q.ids.includes(id) && (first || id !== q.game));
            q.ids = first ? [...ids, ...q.ids.filter((id) => !ids.includes(id))] : [...q.ids, ...add];
            // Игру поставили снова — она ещё не пройдена
            for (const id of first ? ids : add) q.through?.delete(id);
            q.counting = (q.counting || Promise.resolve()).then(async () => {
                if (kind === 'faces') return;
                // Игра, поставленная ещё раз, заменяет свой прежний остаток, а не прибавляется к нему (todo — по играм)
                for (const id of ids) {
                    if (!first && !add.includes(id)) continue;
                    const left = await this.pictureTodo(id, kind, q.sizes);
                    // Игра успела пройти, пока считали, — остаток не нужен, иначе он повис бы навсегда
                    if (q.ids.includes(id) || q.game === id) q.todo.set(id, left);
                }
            });
            if (!q.running) this.runPictures(kind);
        }
    }

    async runPictures(kind) {
        const q = this.pictureQueue[kind];
        q.running = true;
        try {
            // Пока ждали подсчёт, могли добавить игру — тогда дальше
            do {
                while (q.ids.length) {
                    q.game = q.ids.shift();
                    // Сколько кадров было в счёте до игры: распознавание дало векторы — остаток игры пересчитать
                    const was = q.done;
                    // Галерею могли собрать при выключенном разборе: тогда её кадры ещё не распознаны, а пересборки не будет
                    // (оглавление уже есть) — меню и экраны так и лежали бы в CG. Уже распознанное judge отдаёт сразу
                    if (kind === 'embeds') {
                        // Помощник со склейкой на связи — образцы альбомов он склеивает до того, как визионпасс дойдёт до них
                        await this.visionAhead(q.game).catch(() => {});
                        // Ждём ответов, а не пересборки: она стоит, пока человек в приложении, и с ней стояли векторы всех игр, а
                        // помощник сидел без работы. Пересоберётся — игра встанет в очередь ещё раз (onBuilt), как и для тегов
                        try {
                            const run = this.visionPass(q.game, q);
                            await (run.answered || run);
                        } finally { this.visionAheadEnd(q.game); }
                        // Остаток игры считали до распознавания: векторы образцов уже есть — пересчёт, иначе «осталось» у игры
                        // стояло бы на число образцов выше и до конца игры (а итог потом падал рывком)
                        if (q.done > was && q.todo.has(q.game) && !q.stopped) {
                            const left = await this.pictureTodo(q.game, 'embeds', q.sizes).catch(() => null);
                            if (left !== null && q.todo.has(q.game)) q.todo.set(q.game, left);
                        }
                    }
                    await inBackground(() => (kind === 'faces' ? this.facePass(q.game, q) : this.picturePass(q.game, kind, q))).catch((e) => console.warn(`[Галерея] ${q.game}: разбор картинок: ${e.message}`));
                    // Игру поставили заново, пока она шла (first), — её новый остаток уже посчитан, а новый проход впереди: не стираем
                    if (!q.ids.includes(q.game)) {
                        q.todo?.delete(q.game);
                        if (!q.stopped) this.passFinished(q, q.game);
                    }
                }
                q.game = null;
                await q.counting;
            } while (q.ids.length);
            if (!q.stopped) console.log(`[Галерея] разбор картинок (${kind === 'tags' ? 'теги' : kind === 'faces' ? 'лица в сценах' : 'векторы'}) закончен: ${q.done} кадров`);
        } finally {
            q.running = false;
            q.game = null;
            // Индекс чужих ответов (borrowed) живёт один проход очереди: к следующему файлы ответов уже другие
            if (this.holders) delete this.holders[kind];
            // Кадр, начатый в миг выключения, мог открыть модель заново — закрыть и её, а не ждать простоя
            if (q.stopped && !analysisOn()) (kind === 'tags' ? this.tags : kind === 'faces' ? this.faces : this.vision).hold?.unload();
        }
    }

    // Разбор выключили: очереди пусты, идущий проход сохраняет готовое и выходит на следующем кадре, скачивание обрывается,
    // модели закрываются, как только досчитают текущий кадр. Счётчики — с нуля: включат — кадры считаем заново
    stopPictures() {
        for (const k of PASS_KINDS) { const q = this.pictureQueue?.[k]; if (q) { q.stopped = true; q.ids = []; } }
        this.pictureQueue = null;
        this.queueLog.reset();
        this.prepareIds = [];
        this.work.stop();
        stopDownloads();
        this.vision.hold?.unload();
        this.tags.hold?.unload();
        this.faces.hold?.unload();
    }

    // Сменили скорость разбора: число потоков разметчика задано при открытии сессии. Кадр на ходу досчитает, следующий откроет
    // её с новым числом; у CLIP поток всегда один
    pictureSpeedChanged() {
        this.tags.hold?.unload();
        this.faces.hold?.unload();
    }

    // Включили снова: прежняя неудача не считается, человек просит попробовать ещё раз
    retryPictures() {
        clearFailure();
        this.vision.failedAt = 0;
        this.tags.failedAt = 0;
    }

    // Строка «Разбор картинок» в «Настройках»: on, state и что к нему относится. Порядок важен: идущее скачивание честнее
    // разбора, который ждёт модель, а неудача с моделью — честнее «всё разобрано»
    async analysisStatus() {
        const on = analysisOn();
        const pass = this.pictureStatus();
        const { have, total, downloading } = await modelsOnDisk(this.mediaDir);
        const out = { on };
        if (!this.vision.available) out.state = 'unavailable';
        else if (!on) out.state = 'off';
        else if (downloading) out.state = 'downloading';
        else if (modelsFailed()) out.state = 'failed';
        else if (pass) out.state = 'analysing';
        else out.state = have ? 'done' : 'waiting';
        if (tooSmall()) out.small = true;
        if (on && this.vision.available) out.speed = option('picture_speed');
        if (downloading) out.download = { done: have, total };
        // «Разобрано X из Y» — кадры прохода, готовые в обеих очередях (pictureStatus); идут одни лица — строка о них
        if (pass?.frames.total) out.frames = pass.frames;
        if (pass?.faces) out.faces = true;
        return out;
    }

    // Сколько кадров библиотеки уже разобрано, пока идёт хоть одна очередь (null — ни одна): { embeds: { done, total, running },
    // tags: { … }, frames: { done, total }, faces } — faces: идут лица в сценах (их кадры не в счёте: число зависит от «Кто в сцене»)
    pictureStatus() {
        const q = this.pictureQueue;
        if (!q || (!q.embeds.running && !q.tags.running && !q.faces?.running)) return null;
        // Итог очереди — сделанное плюс остаток по играм: кадры с готовым ответом в него не входят
        const part = (x) => { const total = x.done + [...x.todo.values()].reduce((a, b) => a + b, 0); return { done: Math.min(x.done, total), total, running: !!x.running }; };
        return { embeds: part(q.embeds), tags: part(q.tags), frames: { done: q.framesDone || 0, total: (q.framesDone || 0) + this.passLeft(q) }, faces: !!q.faces?.running };
    }

    // Кадров прохода без ответа: у игры — большее из остатков двух очередей (кадр готов, когда у него есть и вектор, и теги)
    passLeft(q) {
        let n = 0;
        for (const id of new Set([...q.embeds.todo.keys(), ...q.tags.todo.keys()])) n += Math.max(q.embeds.todo.get(id) || 0, q.tags.todo.get(id) || 0);
        return n;
    }

    // Кадр игры id прошёл очередь progress (векторы или теги): остаток игры, отметка для скорости («около …» в «Настройках»,
    // pictureQueue.js) и, если у игры убыл больший из двух остатков, — кадр прохода готов. Без очереди (проход начат галереей) — ничего
    passTick(progress, id) {
        const pq = this.pictureQueue;
        if (!progress) return;
        const other = pq && (progress === pq.embeds ? pq.tags : progress === pq.tags ? pq.embeds : null);
        const before = Math.max(progress.todo?.get(id) || 0, other?.todo.get(id) || 0);
        progress.done++;
        const left = progress.todo?.get(id);
        if (left) progress.todo.set(id, left - 1);
        const after = Math.max(progress.todo?.get(id) || 0, other?.todo.get(id) || 0);
        const now = Date.now();
        const stamps = progress.stamps || (progress.stamps = []);
        stamps.push(now);
        while (now - stamps[0] > RATE_MS) stamps.shift();
        if (!pq || !other) return;
        pq.worked.add(id);
        if (after < before) pq.framesDone = (pq.framesDone || 0) + (before - after);
    }

    // Очередь q (векторы или теги) прошла игру id: «готова этим проходом», когда её прошли обе и хоть один её кадр шёл в счёт
    passFinished(q, id) {
        const pq = this.pictureQueue;
        if (!pq || (q !== pq.embeds && q !== pq.tags)) return;
        q.through.add(id);
        if (pq.worked.has(id) && pq.embeds.through.has(id) && pq.tags.through.has(id) && !pq.finished.includes(id)) pq.finished.push(id);
    }

    // Векторы и теги игры для поиска: векторы — из ответов распознавания (1–3 кадра альбома) и из разбора всех кадров,
    // одним сплошным массивом (не тысяча мелких); теги — по тегу список кадров и уверенностей. Кадров, которых в
    // оглавлении больше нет (пересобрали после ответа), здесь уже нет: сверка — раз на сборку, а не на каждый поиск
    // (оглавлений в памяти — двадцать, игр в поиске — сотня). Файлы перечитываем, только если они или оглавление
    // изменились (по времени записи): в них тысячи векторов. Недописанный файл не запоминаем
    async searchData(id) {
        this.searchMemo = this.searchMemo || new Map();
        const gen = ownerGen();   // список владельца сменился за расчёт — итог по старому не запоминаем
        clearTimeout(this.searchIdle);
        this.searchIdle = setTimeout(() => this.searchMemo.clear(), this.searchIdleMs ?? SEARCH_IDLE_MS);
        this.searchIdle.unref?.();
        const stamp = (f) => fsp.stat(f).then((st) => st.mtimeMs, () => 0);
        const own = `${await stamp(this.visionPath(id))},${await stamp(this.picturesPath(id))},${await stamp(this.tagsPath(id))}`;
        if (own === '0,0,0') return null;
        const at = `${own},${await stamp(this.indexPath(id))}`;
        let mine = this.searchMemo.get(id);
        if (!mine || mine.at !== at || mine.version !== this.vision.version) {
            const seen = await this.visionLoad(id);
            const pass = await this.passLoad(this.picturesPath(id), this.vision.embedModel);
            const tagged = await this.passLoad(this.tagsPath(id), this.tags.version);
            // Кадр — одной строкой: ключ из разбора (он по нынешнему файлу), а ответ распознавания — только если разбора у
            // кадра нет. Прежний ключ того же кадра (файл заменили — другой размер) иначе стал бы второй строкой без тегов
            const embeds = {};
            const have = new Set();
            for (const [k, v] of Object.entries(pass.items)) if (v) { embeds[k] = v; have.add(k.split('\n')[0]); }
            for (const [k, v] of Object.entries(seen.embeds)) if (v && !have.has(k.split('\n')[0])) { embeds[k] = v; have.add(k.split('\n')[0]); }
            // Оглавления нет (собирается) — сверять не с чем, показываем как есть
            const known = (await this.cached(id).catch(() => null)) ? this.memo.get(id)?.files : null;
            const keys = Object.keys(embeds).filter((k) => embeds[k]);
            const mat = new Int8Array(keys.length * EMBED_SIZE);
            const names = [];
            const byTag = new Map();
            for (const key of keys) {
                const v = unpackEmbed(embeds[key]);
                const name = key.split('\n')[0];
                if (v.length !== EMBED_SIZE || (known && !known.has(name))) continue;
                const row = names.length;
                mat.set(v, row * EMBED_SIZE);
                names.push(name);
                const pairs = tagged.items[key] ? tags.unpack(tagged.items[key]) : [];
                for (let k = 0; k < pairs.length; k += 2) {
                    let list = byTag.get(pairs[k]);
                    if (!list) byTag.set(pairs[k], (list = { rows: [], ps: [] }));
                    list.rows.push(row);
                    list.ps.push(pairs[k + 1]);
                }
            }
            // Списки по тегу — сплошными массивами: на всю библиотеку их миллионы
            for (const [k, list] of byTag) byTag.set(k, { rows: Int32Array.from(list.rows), ps: Uint8Array.from(list.ps) });
            mine = { at, version: this.vision.version, names, mat: mat.subarray(0, names.length * EMBED_SIZE), byTag };
            // Список владельца сменился за расчёт — итог по старому не кладём, а чужое в памяти не трогаем
            if (seen.broken || pass.broken || tagged.broken) this.searchMemo.delete(id);
            else if (gen === ownerGen()) this.searchMemo.set(id, mine);
        } else {
            // Недавно использованная — в конец очереди
            this.searchMemo.delete(id);
            this.searchMemo.set(id, mine);
        }
        if (this.searchMemo.size > SEARCH_GAMES) this.searchMemo.delete(this.searchMemo.keys().next().value);
        return mine;
    }

    // Поиск по картинкам: кадры игр по близости к вектору запроса. groups — понятия запроса тегами разметчика
    // (galleryTags.concepts): к близости прибавляется средняя по понятиям уверенность тегов кадра (0…1), так что кадр с
    // нужными тегами встаёт выше, а CLIP решает среди равных и там, где разметчик ещё не прошёл. Только по переданным
    // играм; игры без векторов просто не участвуют. Порядок: сначала до SEARCH_CAP лучших картинок каждой игры, по очкам,
    // потом остальные, тоже по очкам, — так одна игра с сотней похожих кадров не занимает страницу. У каждой игры — свой
    // список лучших (не общий пул: его одна игра заняла бы целиком), длиной с запасом на копии: тогда первые from + limit
    // мест одни и те же при любом from, и «Ещё» не повторяет картинок. from — с какой картинки; exclude — { game, file }:
    // сама картинка в «Похожих» (и её копии в той же игре); hide — имена тегов: кадры с ними не показываем (скрытые теги,
    // server.js). neutral — вектор нейтрального запроса («a picture»): бессмыслица («zzqxw») лучшим кадром не ближе к
    // нему, чем любой запрос, а настоящее слово выделяет лучший кадр из всей библиотеки сильнее: «лучший минус средний»
    // у запроса больше, чем у нейтрального, на SEARCH_MARGIN (например: «zzqxw» 0,027, «asdfgh» 0,026, нейтральный 0,028,
    // «sad» 0,034, «night» 0,036, остальные слова от 0,054); иначе ответ пуст, а не 60 случайных кадров.
    // Запрос, понятый тегами разметчика (groups), и «Похожие» этой проверке не подлежат. tags и not — панель «Теги» окна
    // «Галерея»: ищем только среди кадров, где уверенно есть все tags и нет ни одного из not (как скрытые — отбрасываются до
    // подсчёта очков); тега нет в списке разметчика — кадров нет. → { rows, games, more }
    async searchPictures(query, ids, limit = 60, { from = 0, groups = [], exclude = null, hide = [], neutral = null, tags: need = [], not = [] } = {}) {
        const want = from + limit;
        const sure = Math.ceil(tags.SURE * 255);
        const tagNames = hide.length || need.length || not.length ? await this.tags.list().catch(() => null) : null;
        const hidden = tagNames ? [...hide, ...not].map((n) => tagNames.indexOf(n)).filter((t) => t >= 0) : [];
        const needIdx = tagNames ? [...new Set(need.map((n) => tagNames.indexOf(n)))] : need.length ? [-1] : [];
        const keep = want * 2 + SEARCH_CAP;
        const lists = [];
        let covered = 0;
        // Лучшая близость по всем играм: запроса и нейтрального вектора (без тегов и скрытых — только сам вектор)
        // Отбор по тегам эту проверку тоже выключает: среди нескольких десятков отобранных кадров «лучший минус средний» мал у
        // любого запроса, и настоящее слово выглядело бы бессмыслицей
        const judge = neutral && !groups.length && !exclude && !need.length && !not.length;
        let bestNear = -Infinity;
        let bestNeutral = -Infinity;
        let sumNear = 0;
        let sumNeutral = 0;
        let rowsN = 0;
        for (const id of ids) {
            const mine = await this.searchData(id);
            if (!mine || !mine.names.length) continue;
            covered++;
            const { names, mat, byTag } = mine;
            // Теги: на кадр — сумма по понятиям лучшей уверенности тегов понятия (0…255 на понятие)
            let boost = null;
            if (groups.length && byTag.size) {
                boost = new Uint16Array(names.length);
                const top = new Uint8Array(names.length);
                for (const g of groups) {
                    top.fill(0);
                    for (const t of g) {
                        const list = byTag.get(t);
                        if (list) for (let k = 0; k < list.rows.length; k++) if (list.ps[k] > top[list.rows[k]]) top[list.rows[k]] = list.ps[k];
                    }
                    for (let r = 0; r < names.length; r++) boost[r] += top[r];
                }
            }
            const skip = new Set();
            for (const t of hidden) {
                const list = byTag.get(t);
                if (list) for (let k = 0; k < list.rows.length; k++) if (list.ps[k] >= sure) skip.add(list.rows[k]);
            }
            // Нужные теги: у кадра считаем, сколько из них уверенно есть; подходит тот, у кого все
            let fits = null;
            if (needIdx.length) {
                fits = new Uint8Array(names.length);
                if (!needIdx.includes(-1)) {
                    for (const t of needIdx) {
                        const list = byTag.get(t);
                        if (list) for (let k = 0; k < list.rows.length; k++) if (list.ps[k] >= sure) fits[list.rows[k]]++;
                    }
                    for (let r = 0; r < fits.length; r++) fits[r] = fits[r] === needIdx.length ? 1 : 0;
                }
            }
            const score = new Float32Array(names.length).fill(-Infinity);
            for (let r = 0; r < names.length; r++) {
                if (skip.has(r) || (fits && !fits[r])) continue;
                const o = r * EMBED_SIZE;
                let dot = 0;
                for (let i = 0; i < EMBED_SIZE; i++) dot += query[i] * mat[o + i];
                const near = dot / EMBED_SCALE;
                if (judge) {
                    let flat = 0;
                    for (let i = 0; i < EMBED_SIZE; i++) flat += neutral[i] * mat[o + i];
                    if (near > bestNear) bestNear = near;
                    if (flat / EMBED_SCALE > bestNeutral) bestNeutral = flat / EMBED_SCALE;
                    sumNear += near;
                    sumNeutral += flat / EMBED_SCALE;
                    rowsN++;
                }
                if (exclude && exclude.game === id && (names[r] === exclude.file || near > 0.97)) continue;
                score[r] = near + (boost ? boost[r] / 255 / groups.length : 0);
            }
            const rows = Array.from(names.keys()).filter((r) => score[r] > -Infinity).sort((a, b) => score[b] - score[a]).slice(0, keep);
            lists.push({ id, at: 0, accepted: [], rows: rows.map((r) => ({ game: id, file: names[r], v: mat.subarray(r * EMBED_SIZE, (r + 1) * EMBED_SIZE), score: score[r] })) });
            // Игр сотня, векторов тысячи: между играми отдаём цикл событий другим запросам
            await new Promise((resolve) => setImmediate(resolve));
        }
        // Следующий кадр игры, не копия уже взятых: один и тот же рисунок лежит под разными именами (вариант без текста,
        // склейка и исходник) — одним результатом: вектора почти совпали (косинус > 0,97)
        if (judge && rowsN && bestNear - sumNear / rowsN < bestNeutral - sumNeutral / rowsN + SEARCH_MARGIN) return { rows: [], games: covered, more: false };
        const next = (g) => {
            while (g.at < g.rows.length) {
                const r = g.rows[g.at++];
                if (g.accepted.some((x) => cosine(x.v, r.v) > 0.97)) continue;
                g.accepted.push(r);
                return r;
            }
            return null;
        };
        const order = [];
        for (const g of lists) for (let k = 0; k < SEARCH_CAP; k++) { const r = next(g); if (!r) break; order.push(r); }
        order.sort((a, b) => b.score - a.score);
        if (order.length <= want) {
            // Остальные кадры игр — по очкам: берём лучший из голов списков, пока не набрали страницу и ещё один (more)
            const later = [];
            const heads = new Map();
            for (const g of lists) { const r = next(g); if (r) heads.set(g, r); }
            while (order.length + later.length <= want && heads.size) {
                let best = null;
                for (const [g, r] of heads) if (!best || r.score > best[1].score) best = [g, r];
                later.push(best[1]);
                const r = next(best[0]);
                if (r) heads.set(best[0], r); else heads.delete(best[0]);
            }
            order.push(...later);
        }
        return { rows: order.slice(from, want).map(({ v, score, ...r }) => ({ ...r, score: Math.round(score * 1000) / 1000 })), games: covered, more: order.length > want };
    }

    // Теги для показа — из тех же данных, что и поиск: только уверенные (tags.SURE) и говорящие о картинке (tags.shown).
    // Теги кадра (просмотр, кнопка «Теги»): [{ tag, p }], самые уверенные первыми
    async frameTags(id, file) {
        const names = await this.tags.list();
        const mine = names ? await this.searchData(id) : null;
        // Кадр другого вида героини сам не разобран — теги у его двойника
        const own = mine ? mine.names.indexOf(file) : -1;
        const row = mine && own < 0 ? mine.names.indexOf(await this.plainFrame(id, file)) : own;
        const sure = Math.ceil(tags.SURE * 255);
        const out = [];
        if (row < 0) return out;
        for (const [t, list] of mine.byTag) {
            if (!this.tags.shown(names[t])) continue;
            // Номера кадров в списке тега идут по порядку — ищем делением пополам
            let lo = 0;
            let hi = list.rows.length;
            while (lo < hi) { const mid = (lo + hi) >> 1; if (list.rows[mid] < row) lo = mid + 1; else hi = mid; }
            if (list.rows[lo] === row && list.ps[lo] >= sure) out.push({ tag: names[t], p: Math.round((list.ps[lo] / 255) * 100) / 100 });
        }
        return out.sort((a, b) => b.p - a.p || (a.tag < b.tag ? -1 : 1));
    }

    // Теги всей игры (фильтр галереи): { files, tags: [{ tag, f: [номера в files] }] }. Отбор и числа считает окно: они
    // зависят от вкладки и уже выбранных тегов, и запрос на каждое нажатие тут ни к чему
    async gameTags(id) {
        const names = await this.tags.list();
        const mine = names ? await this.searchData(id) : null;
        if (!mine?.byTag.size) return { files: [], tags: [] };
        const sure = Math.ceil(tags.SURE * 255);
        const out = [];
        for (const [t, list] of mine.byTag) {
            if (!this.tags.shown(names[t])) continue;
            const f = [];
            for (let k = 0; k < list.rows.length; k++) if (list.ps[k] >= sure) f.push(list.rows[k]);
            if (f.length) out.push({ tag: names[t], f });
        }
        return { files: mine.names, tags: out };
    }

    // Сводка тегов игры: тег → сколько кадров с ним (только уверенные и показываемые), frames — сколько кадров размечено.
    // Читает один файл тегов, без векторов: нужна сразу всей библиотеке (libraryTags), а векторы всех игр — сотни мегабайт.
    // Заново — когда разбор дописал файл. null — игра ещё не размечена
    async tagSummary(id) {
        this.tagMemo = this.tagMemo || new Map();
        const gen = ownerGen();
        const at = await fsp.stat(this.tagsPath(id)).then((st) => st.mtimeMs, () => 0);
        if (!at) { this.tagMemo.delete(id); return null; }
        const hit = this.tagMemo.get(id);
        if (hit?.at === at) return hit.frames ? hit : null;
        const names = await this.tags.list();
        if (!names) return null;
        const { items, broken } = await this.passLoad(this.tagsPath(id), this.tags.version);
        const sure = Math.ceil(tags.SURE * 255);
        const counts = new Map();
        let frames = 0;
        for (const value of Object.values(items)) {
            if (!value) continue;
            frames++;
            const pairs = tags.unpack(value);
            for (let k = 0; k < pairs.length; k += 2) if (pairs[k + 1] >= sure) counts.set(pairs[k], (counts.get(pairs[k]) || 0) + 1);
        }
        const mine = { at, frames, tags: new Map([...counts].filter(([t]) => this.tags.shown(names[t])).map(([t, n]) => [names[t], n])) };
        // Недописанный файл не запоминаем
        if (broken) this.tagMemo.delete(id); else if (gen === ownerGen()) this.tagMemo.set(id, mine);
        return frames ? mine : null;
    }

    // Кадры игры по тегам: { files, byTag: Map имя → номера кадров (по возрастанию) } — только уверенные теги, без векторов.
    // Для счётчиков панели «Теги» окна «Галерея» (tagCounts): кадров в библиотеке десятки тысяч, и файл читается заново только
    // когда разбор его дописал или переписали оглавление. Как в searchData: кадра, которого в оглавлении уже нет, не считаем, а
    // заменённый файл (прежний ключ «имя\nразмер» остался рядом с новым) — одна строка, по последней записи. Одновременные
    // запросы на холодную игру ждут одного разбора файла; без запросов SEARCH_IDLE_MS память отпускаем (на 94 тыс. кадров —
    // ~1,4 с холодный подсчёт и около 60 МБ). null — игра ещё не размечена
    async tagIndex(id) {
        this.tagIndexMemo = this.tagIndexMemo || new Map();
        this.tagIndexLoads = this.tagIndexLoads || new Map();
        clearTimeout(this.tagIndexIdle);
        this.tagIndexIdle = setTimeout(() => this.tagIndexMemo.clear(), this.searchIdleMs ?? SEARCH_IDLE_MS);
        this.tagIndexIdle.unref?.();
        const stamp = (f) => fsp.stat(f).then((st) => st.mtimeMs, () => 0);
        const own = await stamp(this.tagsPath(id));
        if (!own) { this.tagIndexMemo.delete(id); return null; }
        const at = `${own},${await stamp(this.indexPath(id))}`;
        const hit = this.tagIndexMemo.get(id);
        if (hit?.at === at) return hit.files.length ? hit : null;
        const key = `${id}\n${at}`;
        if (!this.tagIndexLoads.has(key)) {
            this.tagIndexLoads.set(key, this.tagIndexRead(id, at).finally(() => this.tagIndexLoads.delete(key)));
        }
        const mine = await this.tagIndexLoads.get(key);
        return mine?.files.length ? mine : null;
    }

    async tagIndexRead(id, at) {
        const gen = ownerGen();   // список владельца сменился за расчёт — итог по старому не запоминаем
        const names = await this.tags.list();
        if (!names) return null;
        const { items, broken } = await this.passLoad(this.tagsPath(id), this.tags.version);
        // Оглавления нет (собирается) — сверять не с чем, считаем как есть
        const known = (await this.cached(id).catch(() => null)) ? this.memo.get(id)?.files : null;
        const sure = Math.ceil(tags.SURE * 255);
        const last = new Map();   // имя кадра → его последняя запись
        for (const [k, value] of Object.entries(items)) {
            const name = k.split('\n')[0];
            if (known && !known.has(name)) continue;
            last.delete(name);
            if (value) last.set(name, value);
        }
        const files = [];
        const lists = new Map();
        for (const [name, value] of last) {
            const row = files.length;
            files.push(name);
            const pairs = tags.unpack(value);
            for (let k = 0; k < pairs.length; k += 2) {
                if (pairs[k + 1] < sure || !names[pairs[k]]) continue;
                const list = lists.get(names[pairs[k]]);
                if (list) list.push(row); else lists.set(names[pairs[k]], [row]);
            }
        }
        const mine = { at, files, byTag: new Map([...lists].map(([tag, rows]) => [tag, Int32Array.from(rows)])) };
        // Недописанный файл не запоминаем
        if (broken) this.tagIndexMemo.delete(id); else if (gen === ownerGen()) this.tagIndexMemo.set(id, mine);
        return mine;
    }

    // Панель «Теги» окна «Галерея» (Лента и Поиск): среди кадров игр ids, где есть все tags и нет ни одного из not и hide, —
    // сколько их всего и сколько из них с каждым тегом. Теги про детей и служебные не считаются (tags.shown), скрытые (hide) —
    // тоже. Тег, с которым ничего не останется, в списке не появляется. → { total, tags: [{ tag, n }] }, частые первыми
    async tagCounts(ids, { tags: need = [], not = [], hide = [] } = {}) {
        const want = [...new Set(need)];
        const out = [...not, ...hide];
        const counts = new Map();
        let total = 0;
        for (const id of ids) {
            const mine = await this.tagIndex(id).catch(() => null);
            if (mine) {
                const lists = want.map((tag) => mine.byTag.get(tag));
                if (!lists.includes(undefined)) {
                    const have = new Uint8Array(mine.files.length);
                    for (const list of lists) for (const row of list) have[row]++;
                    for (let r = 0; r < have.length; r++) have[r] = have[r] === want.length ? 1 : 0;
                    for (const tag of out) for (const row of mine.byTag.get(tag) || []) have[row] = 0;
                    for (let r = 0; r < have.length; r++) total += have[r];
                    for (const [tag, list] of mine.byTag) {
                        if (hide.includes(tag) || !this.tags.shown(tag)) continue;
                        let n = 0;
                        for (const row of list) n += have[row];
                        if (n) counts.set(tag, (counts.get(tag) || 0) + n);
                    }
                }
            }
            // Игр сотня, файлы большие: между играми отдаём цикл событий другим запросам
            await new Promise((resolve) => setImmediate(resolve));
        }
        return { total, tags: [...counts].map(([tag, n]) => ({ tag, n })).sort((a, b) => b.n - a.n || (a.tag < b.tag ? -1 : 1)) };
    }

    // Числа панели «Теги» для Ленты: по тем же рисункам, что видит лента (feedAlbums: CG-альбомы, без «no_humans» и без кадров
    // с тегами про детей), а не по всем размеченным кадрам, как tagCounts: иначе тег с числом мог дать пустую ленту. Рисунок —
    // альбом: подходит, если у него есть кадр со всеми tags и без not и hide; тег у альбома есть, если он есть хоть на одном
    // подходящем кадре (лента возьмёт как раз такой). → { total, tags: [{ tag, n }] }, как tagCounts
    async feedTagCounts(ids, { tags: need = [], not = [], hide = [] } = {}) {
        const names = await this.tags.list().catch(() => null);
        const want = names ? [...new Set(need.map((n) => names.indexOf(n)))] : [-1];
        if (want.includes(-1) && (need.length || !names)) return { total: 0, tags: [] };
        const out = new Set([...not, ...hide].map((n) => names.indexOf(n)).filter((t) => t >= 0));
        const counts = new Map();   // номер тега → сколько рисунков с ним
        // Как в feedGames: без отбора игра с одним рисунком в ленту не идёт — её и не считаем
        const least = need.length || not.length ? 1 : 2;
        let total = 0;
        for (const id of ids) {
            const mine = [];   // теги подходящих рисунков игры
            for (const a of (await this.feedAlbums(id).catch(() => null)) || []) {
                let fits = false;
                const seen = new Set();
                for (const x of a.frames) {
                    if (x.t.some((t) => out.has(t)) || !want.every((t) => x.t.includes(t))) continue;
                    fits = true;
                    for (const t of x.t) seen.add(t);
                }
                if (fits) mine.push(seen);
            }
            if (mine.length >= least) {
                total += mine.length;
                for (const seen of mine) for (const t of seen) counts.set(t, (counts.get(t) || 0) + 1);
            }
            // Игр сотня: между играми отдаём цикл событий другим запросам
            await new Promise((resolve) => setImmediate(resolve));
        }
        const tags = [...counts].map(([t, n]) => ({ tag: names[t], n })).filter((x) => x.tag && this.tags.shown(x.tag) && !hide.includes(x.tag));
        return { total, tags: tags.sort((a, b) => b.n - a.n || (a.tag < b.tag ? -1 : 1)) };
    }

    // Есть ли среди этих игр хоть одна с файлом тегов: для вопроса «показывать ли фильтр» сами теги читать незачем
    async anyTagged(ids) {
        for (const id of ids) {
            if (await fsp.stat(this.tagsPath(id)).then(() => true, () => false)) return true;
        }
        return false;
    }

    // Теги кадров всей библиотеки для фильтра игр (Библиотека, «Теги картинок»): имена — один раз, у игры — пары номер имени
    // и число кадров: так ответ в разы меньше. Тег на одном кадре не считаем: чаще это ошибка разметчика, а не то, что в игре
    // есть. hide — скрытые теги (Настройки): фильтру они не нужны. → { covered, tags, games: { id: [номер, кадров, …] } }
    async libraryTags(ids, { hide = [] } = {}) {
        const names = new Map();
        const games = {};
        for (const id of ids) {
            const mine = await this.tagSummary(id).catch(() => null);
            if (!mine) continue;
            const row = [];
            for (const [tag, n] of mine.tags) {
                if (n < TAG_MIN_FRAMES || hide.includes(tag)) continue;
                if (!names.has(tag)) names.set(tag, names.size);
                row.push(names.get(tag), n);
            }
            games[id] = row;
            // Игр сотня, файлы большие: между играми отдаём цикл событий другим запросам
            await new Promise((resolve) => setImmediate(resolve));
        }
        return { covered: Object.keys(games).length, tags: [...names.keys()], games };
    }

    // Альбомы игры для ленты: по альбому CG — кадры, которые можно показать, сначала обложка. Варианты одного рисунка лежат в
    // одном альбоме, поэтому он даёт ленте один кадр (у «россыпи» каждый файл — свой рисунок). Только кадры, которые разметчик
    // видел: лента показывает сама, без запроса, и должна знать, что в кадре. Не берём фон без людей и кадры с тегами про детей;
    // у такого кадра не берём и весь альбом (варианты того же рисунка разметчик мог пропустить), а если их много среди кадров
    // CG с людьми — остальные про тех же героев, и игры в ленте нет совсем. Анимации — нет:
    // это другой вид показа. t — теги кадра, для скрытых (они — в настройках и меняются без файла). Заново, когда разбор
    // дописал файл или игру пересобрали. null — игра ещё не размечена
    async feedAlbums(id) {
        this.feedMemo = this.feedMemo || new Map();
        const gen = ownerGen();
        const stamp = (f) => fsp.stat(f).then((st) => st.mtimeMs, () => 0);
        const own = await stamp(this.tagsPath(id));
        if (!own) { this.feedMemo.delete(id); return null; }
        const at = `${own},${await stamp(this.indexPath(id))}`;
        const hit = this.feedMemo.get(id);
        if (hit?.at === at) {
            return hit.albums;
        }
        const names = await this.tags.list();
        const index = names ? await this.cached(id).catch(() => null) : null;
        if (!index) return null;
        const { items, broken } = await this.passLoad(this.tagsPath(id), this.tags.version);
        const sure = Math.ceil(tags.SURE * 255);
        const good = new Map();
        const bad = new Set();
        for (const [key, value] of Object.entries(items)) {
            if (!value) continue;
            const pairs = tags.unpack(value);
            const t = [];
            for (let k = 0; k < pairs.length; k += 2) if (pairs[k + 1] >= sure) t.push(pairs[k]);
            const name = key.split('\n')[0];
            if (t.some((x) => this.tags.blocked(names[x]))) bad.add(name);
            else if (!t.some((x) => names[x] === 'no_humans')) good.set(name, Uint16Array.from(t));
        }
        const cg = index.albums.filter((a) => a.kind === 'cg' && !a.panel);
        const people = new Set(cg.flatMap((a) => a.files).filter((f) => good.has(f) || bad.has(f))).size;
        const albums = [];
        if (bad.size < people * FEED_BLOCKED) {
            for (const a of cg) {
                if (a.anim || (!a.loose && a.files.some((f) => bad.has(f)))) continue;
                const list = [...new Set([a.cover, ...a.files])].filter((f) => good.has(f) && !bad.has(f)).map((file) => ({ file, t: good.get(file) }));
                const size = { w: a.w || 0, h: a.h || 0 };
                // key и ev — для подбора CG в окне игры (services/gameCg.js): «без спойлеров» берёт только найденные сцены
                const who = { key: a.key, ...(a.ev ? { ev: a.ev } : {}) };
                if (a.loose) for (const f of list) albums.push({ ...size, ...who, frames: [f] });
                else if (list.length) albums.push({ ...size, ...who, frames: list.slice(0, FEED_TRY) });
            }
        }
        // Недописанный файл не запоминаем
        if (broken) this.feedMemo.delete(id); else if (gen === ownerGen()) this.feedMemo.set(id, { at, albums });
        return albums;
    }

    // «Не показывать» (services/hidden.js): кадры игры, на которых разметчик уверенно видит один из этих тегов. wanted — имена
    // тегов разметчика. → Map файл → имя тега; пусто — тегов нет или игра не размечена. Читает один файл тегов, без векторов;
    // помнит несколько последних игр, пока файл и список те же: галерея, подбор CG и ленты людей спрашивают одно и то же подряд
    async filesWithTags(id, wanted = []) {
        const none = new Map();
        if (!wanted.length) return none;
        const at = await fsp.stat(this.tagsPath(id)).then((st) => st.mtimeMs, () => 0);
        if (!at) return none;
        this.hiddenMemo = this.hiddenMemo || new Map();
        const key = `${at}\n${wanted.join('\n')}`;
        const hit = this.hiddenMemo.get(id);
        if (hit?.key === key) return hit.files;
        const names = await this.tags.list().catch(() => null);
        if (!names) return none;
        const want = new Map(wanted.map((n) => [names.indexOf(n), n]).filter(([t]) => t >= 0));
        const files = new Map();
        if (want.size) {
            const { items, broken } = await this.passLoad(this.tagsPath(id), this.tags.version);
            const sure = Math.ceil(tags.SURE * 255);
            for (const [k, value] of Object.entries(items)) {
                if (!value) continue;
                const pairs = tags.unpack(value);
                for (let i = 0; i < pairs.length; i += 2) {
                    if (pairs[i + 1] >= sure && want.has(pairs[i])) { files.set(k.split('\n')[0], want.get(pairs[i])); break; }
                }
            }
            // Недописанный файл не запоминаем
            if (broken) return files;
        }
        if (this.hiddenMemo.size >= 40) this.hiddenMemo.delete(this.hiddenMemo.keys().next().value);
        this.hiddenMemo.set(id, { key, files });
        return files;
    }

    // Размеры кадра ленты по заголовку файла: { w, h } или null (склейка сцены, ролик, нечитаемое). Помнит последние ответы.
    // rel — из оглавления этой же игры (feedAlbums), поэтому через resolve его не сверяем: оглавлений в памяти держится 20, а
    // лента берёт кадры из сотни игр, и сверка заново разбирала десятки больших gallery.json на каждое открытие ленты (~3 с).
    // Выход за папку игры проверяем всё равно
    async frameSize(id, rel) {
        if (typeof rel !== 'string' || rel.startsWith(CG_PREFIX) || VIDEO.test(rel)) return null;
        this.sizeMemo = this.sizeMemo || new Map();
        const k = `${id}\n${rel}`;
        if (this.sizeMemo.has(k)) return this.sizeMemo.get(k);
        const root = await this.contentRoot(id).catch(() => null);
        const file = root ? path.resolve(root, realFile(rel)) : '';
        const found = file && file.startsWith(path.resolve(root) + path.sep) ? { file } : null;
        const head = found ? await readHead(found.file).catch(() => Buffer.alloc(0)) : null;
        // Не PNG по началу — JPEG под именем PNG или с длинным Exif: его размер (utils/imageHead.js)
        const size = found && await imageSize(found.file, head, await mediaKey(root).catch(() => ''));
        const out = size && size.w && size.h ? { w: size.w, h: size.h } : null;
        // Нет размера (зашифрованный .rpgmvp, нечитаемый файл) тоже запоминаем, чтобы не открывать файл каждый раз; но пока
        // папки игры нет (игру переносят), ответ не запоминаем — в следующий раз может получиться
        if (found) {
            // Лента берёт каждый раз другие кадры: размеры всей библиотеки (десятки тысяч, ~150 байт каждый) — несколько МБ
            if (this.sizeMemo.size >= 20000) this.sizeMemo.delete(this.sizeMemo.keys().next().value);
            this.sizeMemo.set(k, out);
        }
        return out;
    }

    // Лента картинок: у каждой размеченной игры — до per разных рисунков, равномерно по игре, каждый раз с другого места. Игра
    // с одним рисунком в ленту не идёт: главе нечего показать. hide — скрытые теги. tags и not — панель «Теги» окна «Галерея»:
    // от альбома берётся первый кадр, где есть все tags и нет ни одного из not; при таком отборе игре хватает и одного рисунка
    // (человек сам просит именно эти). → [{ id, total, frames: [{ file, w, h, key }] }] (total — рисунков игры в ленте всего)
    async feedGames(ids, { hide = [], per = FEED_FRAMES, tags: need = [], not = [] } = {}) {
        const names = hide.length || need.length || not.length ? await this.tags.list().catch(() => null) : null;
        const hidden = new Set(names ? [...hide, ...not].map((n) => names.indexOf(n)).filter((t) => t >= 0) : []);
        const needIdx = names ? [...new Set(need.map((n) => names.indexOf(n)))] : [];
        if (need.length && (!names || needIdx.includes(-1))) return [];
        const least = need.length || not.length ? 1 : 2;
        const out = [];
        for (const id of ids) {
            const albums = await this.feedAlbums(id).catch(() => null);
            const list = [];
            const taken = new Set();   // один файл бывает в двух альбомах
            for (const a of albums || []) {
                const f = a.frames.find((x) => !taken.has(x.file) && !x.t.some((t) => hidden.has(t)) && needIdx.every((t) => x.t.includes(t)));
                if (f) { taken.add(f.file); list.push({ file: f.file, w: a.w, h: a.h, key: a.key }); }
            }
            if (list.length >= least) {
                const n = Math.min(per, list.length);
                const step = list.length / n;
                const shift = Math.random() * step;
                out.push({ id, total: list.length, frames: Array.from({ length: n }, (_, k) => list[Math.min(list.length - 1, Math.floor(k * step + shift))]) });
            }
            // Игр сотня: между играми отдаём цикл событий другим запросам
            await new Promise((resolve) => setImmediate(resolve));
        }
        // Размер нужен ленте заранее (ряды без прыжков); у «россыпи» в оглавлении размер экрана, а не кадра. Читаем заголовки
        // только у отобранных кадров, не у всех альбомов игры; нет размера — размер альбома. По FEED_SIZE_READS файлов разом:
        // по одному ~360 кадров ленты всей библиотеки читались 1,7 с на каждое открытие
        const jobs = out.flatMap((g) => g.frames.map((f, i) => ({ g, f, i })));
        let next = 0;
        const reader = async () => {
            while (next < jobs.length) {
                const { g, f, i } = jobs[next++];
                const own = await this.frameSize(g.id, f.file);
                if (own) g.frames[i] = { ...f, w: own.w, h: own.h };
            }
        };
        await Promise.all(Array.from({ length: Math.min(FEED_SIZE_READS, jobs.length) }, reader));
        return out;
    }

    // Прогрев после запуска (server.js, через ~10 с, отдельно от «Кто есть кто»): оглавления ленты всех игр, чтобы первое открытие «Галереи»
    // после обновления не ждало ~6 с чтения файлов тегов. Игра за игрой, между ними цикл событий свободен
    async warmFeed(ids) {
        this.feedWarming = true;   // журнал остановок (utils/stallLog.js) называет прогрев ленты, если сервер встал
        try {
            for (const id of ids) {
                await this.feedAlbums(id).catch(() => null);
                await new Promise((resolve) => setImmediate(resolve));
            }
        } finally { this.feedWarming = false; }
    }

    // Окно поиска по картинкам открылось — векторы всех игр поднимаем, пока человек печатает: после запуска или получаса тишины
    // (SEARCH_IDLE_MS) первый запрос читал их сам, ~5 с на 110 тысяч кадров (на медленном процессоре дольше). Тот же подъём нужен ленте «По вкусу».
    // Одна загрузка за раз, игра за игрой, между играми цикл событий свободен; memo ничего не держит, если векторы уже подняты
    warmSearch(ids) {
        if (this.searchWarm) return this.searchWarm;
        this.searchWarm = (async () => {
            for (const id of ids) {
                await this.searchData(id).catch(() => null);
                await new Promise((resolve) => setImmediate(resolve));
            }
        })().finally(() => { this.searchWarm = null; });
        return this.searchWarm;
    }

    // «Что на картинках» (окно игры): теги, которые отличают эту игру. Просто самые частые у всех одни и те же (1girl, smile),
    // поэтому доля кадров игры умножается на редкость тега в библиотеке. hide — скрытые теги: человек просил их не показывать.
    // → { frames, tags: [{ tag, n }] }, тегов до INSIDE_TAGS
    async gameInside(id, ids, { hide = [] } = {}) {
        const mine = await this.tagSummary(id);
        if (!mine) return { frames: 0, tags: [] };
        const seen = new Map();
        let covered = 0;
        for (const other of ids) {
            const s = await this.tagSummary(other).catch(() => null);
            if (!s) continue;
            covered++;
            for (const [tag, n] of s.tags) if (n >= TAG_MIN_FRAMES) seen.set(tag, (seen.get(tag) || 0) + 1);
            await new Promise((resolve) => setImmediate(resolve));
        }
        const score = (tag, n) => (n / mine.frames) * Math.log((covered + 1) / (seen.get(tag) || 1));
        const top = [...mine.tags].filter(([tag, n]) => n >= TAG_MIN_FRAMES && !hide.includes(tag)).sort((a, b) => score(b[0], b[1]) - score(a[0], a[1]) || (a[0] < b[0] ? -1 : 1));
        return { frames: mine.frames, tags: top.slice(0, INSIDE_TAGS).map(([tag, n]) => ({ tag, n })) };
    }

    // Поиск по своей картинке: вектор присланного файла. Файл — во временной папке и только на время подсчёта; ffmpeg выбирает
    // разбор по содержимому, поэтому тип проверен заранее (server.js). → packEmbed: окно шлёт его обратно за каждой страницей
    // (uploadedVector), и серверу нечего помнить. null — считать нечем (модель выключена); не читается — исключение
    async imageVector(data) {
        const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mimikin-picture-'));
        try {
            const file = path.join(dir, 'picture');
            await fsp.writeFile(file, data);
            const seen = {};
            await this.vision.score(file, seen);
            return seen.embed ? packEmbed(seen.embed) : null;
        } finally {
            await fsp.rm(dir, { recursive: true, force: true });
        }
    }

    // Вектор из запроса «Ещё картинки»: только нужной длины, иначе null
    uploadedVector(packed) {
        const v = typeof packed === 'string' && packed.length <= 1000 ? unpackEmbed(packed) : null;
        return v?.length === EMBED_SIZE ? Float32Array.from(v, (x) => x / EMBED_SCALE) : null;
    }

    // Вектор кадра для «Похожих»: из разобранного, а нет — посчитать сразу (миниатюра и CLIP — доли секунды). null — кадра
    // нет в оглавлении или его не прочитать
    async frameVector(id, rel) {
        if (await this.knows(id, rel) === false) return null;
        const mine = await this.searchData(id);
        const r = mine ? mine.names.indexOf(rel) : -1;
        if (r >= 0) return Float32Array.from(mine.mat.subarray(r * EMBED_SIZE, (r + 1) * EMBED_SIZE), (x) => x / EMBED_SCALE);
        const thumb = await this.thumb(id, rel).catch(() => null);
        if (!thumb) return null;
        const seen = {};
        await this.vision.score(thumb, seen).catch(() => null);
        return seen.embed ? Float32Array.from(seen.embed) : null;
    }

    // ffprobe — отдельным методом: в тестах его подменяют
    probe(file) {
        return probeVideo(file);
    }

    // Картинка, ужатая ffmpeg до нескольких точек (vf), — для замеров ниже: { px } — их байты, не меньше need. Неудача — { failed }:
    // файл битый, и так будет всегда. Или { failed, lost }: виноват сервер — вышло время, ffmpeg не запустился или его сняли
    shrink(data, vf, need, ms) {
        return new Promise((resolve) => {
            const proc = spawn('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-vf', vf, '-f', 'rawvideo', 'pipe:1']);
            // Сборка оглавления идёт фоном по всем играм: не отнимаем процессор у игр и страниц
            try { os.setPriority(proc.pid, 10); } catch { /* нет прав или процесс уже вышел — не важно */ }
            const out = [];
            const timer = setTimeout(() => proc.kill('SIGKILL'), ms);
            proc.on('error', () => { clearTimeout(timer); resolve({ failed: true, lost: true }); });
            if (!proc.stdout) return;   // открыто слишком много файлов: труб нет, следом придёт error
            proc.stdout.on('data', (d) => out.push(d));
            proc.stdin.on('error', () => {});
            proc.on('close', (code, signal) => {
                clearTimeout(timer);
                const px = Buffer.concat(out);
                resolve(code === 0 && px.length >= need ? { px } : { failed: true, ...(signal ? { lost: true } : {}) });
            });
            proc.stdin.end(data);
        });
    }

    // То же по файлу игры. Сорванный сервером замер — ещё раз (MEASURE_AGAIN_MS); сорвался и он — отметка сборке: раньше такая
    // картинка молча считалась непрозрачной, и от занятого сервера CG в оглавлении становилось в полтора раза больше
    async pixels(file, root, vf, need) {
        const rel = path.relative(root, file).replace(/\\/g, '/');
        const data = decrypt(await trouble.readAgain(rel, () => fsp.readFile(file)), await mediaKey(root));
        const health = trouble.watcher();
        // spawn бросает и сразу (нет памяти на новый процесс) — это тоже сервер, а не файл
        const shrink = (ms) => this.shrink(data, vf, need, ms).catch(() => ({ failed: true, lost: true }));
        let r = await shrink(PROBE_TIMEOUT_MS);
        if (r.lost && !(health?.lost >= MEASURE_LOST_MAX)) {
            const bg = await take(measureLane);
            try { r = await shrink(MEASURE_AGAIN_MS); } finally { give(measureLane, bg); }
        }
        if (health && r.lost) { health.lost++; health.fail(`замер ${rel}`); } else if (health && r.failed) health.broken.add(rel);
        return r;
    }

    // Отпечаток картинки (dHash 8×8: светлее ли точка соседа справа) — чтобы делить по рисунку альбом, у которого имена
    // ничего не говорят. Сбой — null
    async dhash(file, root) {
        const { px } = await this.pixels(file, root, 'scale=9:8:flags=area,format=gray', 72);
        if (!px) return null;
        let bits = '';
        for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += px[y * 9 + x] > px[y * 9 + x + 1] ? '1' : '0';
        return BigInt(`0b${bits}`).toString(16).padStart(16, '0');
    }

    // Доля непрозрачного и ширина рисунка: ffmpeg ужимает картинку до 32×24 и отдаёт пиксели RGBA. Ответ —
    // { share, cols, box, visible, tones }: доля непрозрачных точек, доля столбцов, где их хотя бы две, рамка рисунка [x0, y0, x1, y1]
    // в долях картинки, доля видимых точек (с полупрозрачным фоном сцены) и [яркость, разброс], как у tonesOf, — с тех же точек,
    // без второго ffmpeg. Не разобрал — считаем непрозрачной (останется CG, как раньше)
    async opaqueShare(file, root) {
        const { px, lost } = await this.pixels(file, root, 'scale=32:24:flags=area,format=rgba', 32 * 24 * 4);
        // Сорванный сервером замер — не битый файл: timedOut, чтобы неудачу не запоминали
        if (!px) return { share: 1, cols: 1, failed: true, ...(lost ? { timedOut: true } : {}) };
        let solid = 0, seen = 0;
        const perCol = new Array(32).fill(0);
        const lum = new Array(32 * 24);
        // Рамка рисунка (где хоть что-то видно): окно врезки на пустом холсте во весь экран
        let x0 = 32, y0 = 24, x1 = 0, y1 = 0;
        for (let i = 0; i < 32 * 24; i++) {
            const a = px[i * 4 + 3];
            if (a >= 240) { solid++; perCol[i % 32]++; }
            if (a >= 48) seen++;
            // Яркость на чёрном (прозрачное — чёрное), как в tonesOf
            lum[i] = ((0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]) * a) / 255;
            if (a >= 32) { x0 = Math.min(x0, i % 32); x1 = Math.max(x1, (i % 32) + 1); y0 = Math.min(y0, Math.floor(i / 32)); y1 = Math.max(y1, Math.floor(i / 32) + 1); }
        }
        const box = x1 > x0 ? [x0 / 32, y0 / 24, x1 / 32, y1 / 24] : [0, 0, 1, 1];
        const mean = lum.reduce((s, y) => s + y, 0) / lum.length;
        const tones = [Math.round(mean), Math.round(Math.sqrt(lum.reduce((s, y) => s + (y - mean) ** 2, 0) / lum.length))];
        return { share: solid / (32 * 24), cols: perCol.filter((n) => n >= 2).length / 32, box, visible: seen / (32 * 24), tones };
    }

    // Яркость и разброс яркости картинки по миниатюре 32×24 (прозрачное — на чёрном): [средняя, разброс]
    // или null, если не прочиталась. Для отсева мусора среди CG (junkAlbums)
    async tonesOf(file, root) {
        const { px } = await this.pixels(file, root, 'format=rgba,premultiply=inplace=1,scale=32:24:flags=area,format=gray', 32 * 24);
        if (!px) return null;
        let sum = 0;
        for (let i = 0; i < 768; i++) sum += px[i];
        const mean = sum / 768;
        let dev = 0;
        for (let i = 0; i < 768; i++) dev += (px[i] - mean) ** 2;
        return [Math.round(mean), Math.round(Math.sqrt(dev / 768))];
    }

    // Альбомы CG, где все кадры — мусор (см. JUNK_*), уходят в «Прочее». Мерим первый кадр альбома, а если он мусорный, то и последний; склейки сцен
    // (@cg/…), альбомы-анимации и сцены с репликами не трогаем: у сцены чёрный кадр — её часть. Замеры — в gallery-tones.json
    // по пути и размеру файла: следующая сборка не мерит заново.
    // Там же — почти пустые «персонажи»: оружие, потёк туши, выражение лица на холсте куклы. Вид им дал размер холста, а рисунка на нём
    // меньше FAINT_SEEN — это детали, им место в «Слоях». Решаем по готовым альбомам: набор лиц (#set) остаётся одним альбомом
    async junkAlbums(id, root, index, entries) {
        const todo = index.albums.filter((a) => a.kind === 'cg' && !a.anim && !a.panel && !a.script && !a.loose && a.files.length && a.files.length <= JUNK_FRAMES && a.files.every((f) => !f.startsWith(CG_PREFIX) && !VIDEO.test(f) && entries.get(f)));
        const thin = (f) => { const e = entries.get(f); return !!e && !!e.alpha && e.size < FAINT_BYTES * e.w * e.h; };
        const faint = index.albums.filter((a) => a.kind === 'portrait' && !a.anim && !a.panel && !a.script && a.files.length && a.files.every(thin));
        if (!todo.length && !faint.length) return;
        const tonesPath = path.join(path.dirname(this.indexPath(id)), 'gallery-tones.json');
        let known = {};
        try { known = JSON.parse(await fsp.readFile(tonesPath, 'utf8')) || {}; } catch { /* нет — меряем */ }
        const fresh = {};
        const measure = async (rel) => {
            const size = entries.get(rel).size;
            const k = known[rel];
            if (Array.isArray(k) && k[0] === size && k.length === 3) { fresh[rel] = k; return k.slice(1); }
            const m = await this.tonesOf(path.join(root, realFile(rel)), root).catch(() => null);
            if (m) fresh[rel] = [size, ...m];
            return m;
        };
        const junk = junkTones;
        // Сколько картинки видно; не прочиталась — считаем, что вся: альбом остаётся на месте
        const seen = async (rel) => {
            const size = entries.get(rel).size;
            const k = known[`seen:${rel}`];
            if (Array.isArray(k) && k[0] === size && k.length === 2) { fresh[`seen:${rel}`] = k; return k[1]; }
            const m = await this.opaqueShare(path.join(root, realFile(rel)), root).catch(() => null);
            if (!m || m.failed) return 1;
            fresh[`seen:${rel}`] = [size, m.visible];
            return m.visible;
        };
        const queue = [...todo], pale = [...faint];
        await Promise.all(Array.from({ length: Math.max(2, Math.min(4, os.cpus().length - 1)) }, async () => {
            for (let a; (a = pale.shift());) {
                const picks = [...new Set([0, a.files.length >> 1, a.files.length - 1])].map((k) => a.files[k]);
                let all = true;
                for (const rel of picks) if ((await seen(rel)) >= FAINT_SEEN) { all = false; break; }
                if (all) a.kind = 'layer';
            }
            for (let a; (a = queue.shift());) {
                // Первый кадр; мусорный — меряем ещё и последний (затемнение с текстом в конце — уже картинка)
                const picks = [...new Set([a.files[0], a.files[a.files.length - 1]])];
                let dark = 0;
                while (dark < picks.length && junk(await measure(picks[dark]))) dark++;
                if (dark === picks.length) a.kind = 'other';
                // Чёрный только первый — он не обложка
                else if (dark && a.cover === picks[0]) a.cover = picks[dark];
            }
        }));
        if (Object.keys(fresh).length) await fsp.mkdir(path.dirname(tonesPath), { recursive: true }).then(() => writeAtomic(tonesPath, JSON.stringify(fresh))).catch(() => {});
        else await fsp.rm(tonesPath, { force: true });
    }

    // Враги и крупные лица (isExtra) — альбомами по именам, как остальные «Персонажи»; extra — вкладка ставит их отдельной группой в
    // конце. Одна и та же картинка в enemies и sv_enemies (вид сбоку) — один раз. stamp(rel, stat) — про каждую взятую: для версии файлов
    async extraAlbums(root, key, stamp = () => {}) {
        const albums = new Map();
        const seen = new Set();
        const list = (dir) => trouble.readAgain(dir, () => fsp.readdir(path.join(root, dir), { withFileTypes: true })).catch(() => []);
        const dirs = (await list('img')).map((e) => e.name).filter((d) => EXTRA_DIRS.includes(d.toLowerCase()))
            .sort((a, b) => EXTRA_DIRS.indexOf(a.toLowerCase()) - EXTRA_DIRS.indexOf(b.toLowerCase()));
        for (const d of dirs) {
            // Папка с именем картинки — не сбой чтения: иначе новая галерея ждала бы повторов зря
            const names = (await list(`img/${d}`)).filter((e) => !e.isDirectory() && IMAGE.test(e.name)).map((e) => e.name).sort(new Intl.Collator('en', { numeric: true }).compare);
            const found = new Map();
            await pool(names, 16, async (n) => {
                const file = path.join(root, 'img', d, n);
                const [dims, st] = await trouble.readAgain(`img/${d}/${n}`, () => Promise.all([readHead(file).then((head) => imageSize(file, head, key)), fsp.stat(file)])).catch(() => []);
                if (dims && isExtra(d.toLowerCase(), n.replace(IMAGE, ''), { ...dims, size: st.size })) found.set(n, { ...dims, st });
            });
            for (const n of names) {
                const dims = found.get(n);
                const twin = dims && `${n.replace(IMAGE, '').toLowerCase()}:${dims.w}x${dims.h}`;
                if (!dims || seen.has(twin)) continue;
                seen.add(twin);
                const rel = `img/${d}/${n}`;
                stamp(rel, dims.st);
                const at = albumKey(rel);
                if (!albums.has(at)) albums.set(at, { key: at, kind: 'portrait', extra: true, w: dims.w, h: dims.h, files: [], cover: rel });
                albums.get(at).files.push(rel);
            }
        }
        return [...albums.values()];
    }

    // Папка с img/ и data/: корень игры или её www
    async contentRoot(id) {
        const game = path.join(this.gamesDir, id);
        for (const dir of [path.join(game, 'www'), game]) {
            if (await fsp.stat(path.join(dir, 'img')).then((s) => s.isDirectory(), () => false)) return dir;
        }
        return null;
    }

    // System.json (и у игр, которые шифруют данные AES, — utils/gameData.js)
    async system(root) {
        return (await readGameJson(root, path.join(root, 'data', 'System.json'))) || {};
    }

    indexPath(id) { return path.join(this.mediaDir, id, 'gallery.json'); }
    scenesPath(id) { return path.join(this.mediaDir, id, 'gallery-scenes.json'); }
    // Готовое, но ещё не вставшее на место (commitIndex); tag — процесс, что собирал: tidy убирает остатки по `.<число>.next`
    scenesNext(id, tag) { return `${this.scenesPath(id)}.${tag}.next`; }
    indexNext(id, tag) { return `${this.indexPath(id)}.${tag}.next`; }
    // Карта «склейка → имя миниатюры» (thumbMap): встаёт на место вместе с gallery-scenes.json
    thumbsPath(id) { return path.join(this.mediaDir, id, 'gallery-thumbs.json'); }
    nearPath(id) { return path.join(this.mediaDir, id, 'gallery-near.json'); }
    thumbsNext(id, tag) { return `${this.thumbsPath(id)}.${tag}.next`; }
    // Пометка набора файлов игры { at, print, extra } (filesEpoch): с какого момента сервер видит эти файлы. Стирает её forget
    filesPath(id) { return path.join(this.mediaDir, id, 'gallery-files.json'); }
    movedPath(id) { return path.join(this.mediaDir, id, 'gallery-moved.json'); }
    movedNext(id, tag) { return `${this.movedPath(id)}.${tag}.next`; }
    // Сборка со сбоем (galleryHealth.judge): { n, next, rules } — какая попытка и когда снова. Файл, а не память: перезапуск (каждая
    // выкладка) не начинает счёт заново, иначе у игры с битым файлом попытки не кончились бы никогда
    retryPath(id) { return path.join(this.mediaDir, id, 'gallery-retry.json'); }
    // Прежние оглавление, склейки и сценарии рядом с новыми, когда новое собрано по другим правилам, — до следующей удачной сборки
    wasPath(id) { return path.join(this.mediaDir, id, 'was'); }
    // Новые адреса склеек прежней сборки (movedFrames) — до записи нового gallery-scenes.json, пока прежний на месте. files — файлы
    // нового оглавления. Обновление игры (forget) прежний стирает — тогда остаются только переезды, чья цель жива. Сбой сборку не держит.
    // Склеек в новом оглавлении нет совсем (разбор сцен сорвался) — файл не трогаем: со следующей сборкой цели вернутся, а без файла
    // сердечки с прежних адресов пропали бы насовсем
    // kindOf(rel) — раздел файла в этой сборке, inAlbums — файлы альбомов: склейка, с которой ушёл только интерфейс, переезжает на
    // свою основу, если та лежит в альбоме целым файлом
    // next — куда записать, если не сразу на место (сборка: новое встанет вместе с оглавлением, commitIndex); «переездов нет» — {}
    // described — склейки, которые описаны, но в оглавлении их нет: переезд на них — только когда среди files места не нашлось
    // Ответ: moved — переезды, left — прежние описания { хэш: слои } (FLOORS — их полы) кадров, которых в этой сборке нет вовсе и
    // переезжать им некуда
    // looks — склейки видов героини этой сборки (sceneLooks.js; их описания тоже в frames)
    async writeMoved(id, frames, files, kindOf = null, inAlbums = null, next = '', described = [], looks = []) {
        try {
            const hashes = (list) => list.filter((f) => typeof f === 'string' && f.startsWith(CG_PREFIX)).map((f) => f.slice(CG_PREFIX.length));
            const shown = hashes(files), rest = hashes(described);
            if (!shown.length && !rest.length) return { moved: {}, left: {} };
            const wholes = new Set([...(inAlbums || [])].filter((f) => typeof f === 'string' && !f.startsWith(CG_PREFIX)));
            const before = (await this.readJson(this.scenesPath(id))) || {};
            const was = (await this.readJson(this.movedPath(id))) || {};
            const moved = { ...(rest.length ? movedFrames(before, frames, [...shown, ...rest], was, wholes, kindOf) : {}), ...movedFrames(before, frames, shown, was, wholes, kindOf) };
            // Описанный кадр сам переехал в альбом — с прежнего адреса туда же
            for (const [from, to] of Object.entries(moved)) if (moved[to]) moved[from] = moved[to];
            // Кадры видов прежней сборки, которых больше нет: сердечко с них — на похожий кадр вида, а нет его — на двойника в основном виде.
            // Своими описаниями (left) их не держим: это тысячи склеек на игру, и все ушли бы в распознавание
            const alive = new Set(looks);
            const worn = await this.wornFrames(id, before, frames);
            if (worn.size) {
                const near = movedFrames(Object.fromEntries([...worn.keys()].map((h) => [h, before[h]])), frames, [...looks, ...shown], {}, wholes, kindOf);
                for (const [h, twin] of worn) { const to = near[h] || moved[h] || moved[twin] || twin; if (to) moved[h] = to; }
            }
            const left = Object.fromEntries(Object.entries(before).filter(([h, x]) => h === FLOORS || (Array.isArray(x) && x.length && !frames[h] && !moved[h] && !worn.has(h))));
            // Прежний переезд вёл к такому кадру — цель жива; вёл к кадру вида, что сам переехал, — туда же
            for (const [from, to] of Object.entries(was)) if (!(from in moved)) { if (left[to] || alive.has(to)) moved[from] = to; else if (worn.has(to) && moved[to]) moved[from] = moved[to]; }
            // Живой кадр вида никуда не переезжает: иначе, сняв сердечко с альбомного кадра, человек снял бы и своё с кадра вида (movedFrom)
            for (const h of alive) delete moved[h];
            if (!next && !Object.keys(moved).length) await fsp.rm(this.movedPath(id), { force: true });
            else await writeAtomic(next || this.movedPath(id), JSON.stringify(moved));
            return { moved, left };
        } catch (e) {
            trouble.note('новые адреса склеек', e);
            console.warn(`[Галерея] ${id}: новые адреса склеек не записались: ${e.message}`);
            return { moved: {}, left: {} };
        }
    }
    // Склейки видов героини прежней сборки (sceneLooks.js), которых в новой (frames) нет: хэш → двойник в основном виде (хэш или путь
    // файла; '' — неизвестен). Прежнее оглавление ещё на месте. Видов у игры не было — пусто
    async wornFrames(id, before, frames) {
        const prev = await this.readJson(this.indexPath(id));
        if (!prev?.looks || !Array.isArray(prev.albums)) return new Map();
        const own = new Set([...prev.albums.flatMap((a) => a.files), ...(prev.parts || [])]);
        const at = new Map(prev.looks.files.map((f, i) => [f, i]));
        const twinOf = (f) => { const twin = prev.looks.files[prev.looks.of[at.get(f)]] || ''; return twin.startsWith(CG_PREFIX) ? twin.slice(CG_PREFIX.length) : twin; };
        return new Map(Object.keys(before).filter((h) => Array.isArray(before[h]) && !frames[h] && !own.has(CG_PREFIX + h)).map((h) => [h, twinOf(CG_PREFIX + h)]));
    }
    // Переезды склеек этой сборки; память — до новой сборки (builtAt): файл пишется раньше оглавления
    async moves(id) {
        const at = (await this.cached(id))?.builtAt || 0;
        this.movedMemo = this.movedMemo || new Map();
        let hit = this.movedMemo.get(id);
        if (!hit || hit.at !== at) {
            hit = { at, map: (await this.readJson(this.movedPath(id))) || {} };
            if (this.movedMemo.size > 8) this.movedMemo.delete(this.movedMemo.keys().next().value);
            this.movedMemo.set(id, hit);
        }
        return hit.map;
    }
    // Склейка «@cg/…», которой нет в оглавлении после пересборки, → её новый адрес, если он в оглавлении; иначе null. Адрес —
    // хэш склейки или путь файла (склейка, с которой ушёл только интерфейс, — movedFrames)
    async moved(id, rel) {
        const to = typeof rel === 'string' && rel.startsWith(CG_PREFIX) && (await this.moves(id))[rel.slice(CG_PREFIX.length)];
        const file = to && (to.includes('/') ? to : CG_PREFIX + to);
        return file && (await this.knows(id, file)) ? file : null;
    }
    // Обратно: прежние адреса, что ведут к этой склейке или файлу (сердечко сняли с нового адреса — снимаем и запись с прежним).
    // Прежний адрес, который открывается и сейчас (кадр сцены вне альбомов — index.parts), в «Избранном» стоит сам по себе, moved() его
    // не касается: такое сердечко человек поставил отдельно, и вместе с похожим кадром оно не снимается
    async movedFrom(id, rel) {
        if (typeof rel !== 'string') return [];
        const h = rel.startsWith(CG_PREFIX) ? rel.slice(CG_PREFIX.length) : rel;
        const from = Object.entries(await this.moves(id)).filter(([, to]) => to === h).map(([x]) => CG_PREFIX + x);
        const alive = await Promise.all(from.map((x) => this.knows(id, x)));
        return from.filter((_, i) => !alive[i]);
    }
    // Сценарии сцен: по файлу на альбом (в каждой игре их сотни, а плееру нужна одна)
    // Сценарии сцен — в папке своей сборки (index.scripts, «scripts-<время>»): сборка, оборванная перезапуском, не оставит
    // оглавлению полупустую папку — оно смотрит в свою, целую, пока новое оглавление её не сменит
    // part — файл длинной ветки этой сцены (writeScripts), с 1; 0 — сам сценарий
    scriptPath(id, dir, key, part = 0) { return path.join(this.mediaDir, id, dir, `${crypto.createHash('sha1').update(key).digest('hex').slice(0, 20)}${part ? `-${part}` : ''}.json`); }
    // Сценарий вместе с длинными ветками — кому нужны все реплики сцены (поиск, языки). Плееру — только сам сценарий, ветки он берёт
    // по одной (scene). Файла ветки нет — на её месте «big»
    async readScript(id, dir, key) {
        const data = await this.readJson(this.scriptPath(id, dir, key));
        if (!Array.isArray(data?.parts) || !Array.isArray(data.steps)) return data;
        scenes.putParts(data.steps, await this.readTails(id, dir, key, data.parts.length));
        return data;
    }
    // Файлы длинных веток сцены по порядку: { steps, ops? } (ops — отличия видов героини, sceneLooks.js). Файла нет — пустая ветка
    async readTails(id, dir, key, count) {
        const tails = [];
        for (let p = 1; p <= count; p++) { const x = await this.readJson(this.scriptPath(id, dir, key, p)); tails.push(Array.isArray(x?.steps) ? x : {}); }
        return tails;
    }
    // aside — папка, куда прежние сценарии не удаляются, а переезжают (wasPath)
    async dropScripts(id, keep = '', aside = '') {
        const names = await fsp.readdir(path.join(this.mediaDir, id)).catch(() => []);
        for (const n of names) {
            if (!/^scripts(?:-\d+)?$/.test(n) || n === keep) continue;
            const dir = path.join(this.mediaDir, id, n);
            if (aside && await fsp.rename(dir, path.join(aside, n)).then(() => true, () => false)) continue;
            await fsp.rm(dir, { recursive: true, force: true });
        }
    }

    // Читаем JSON игры (с BOM и без)
    async readJson(file) {
        try { return JSON.parse((await trouble.readAgain(path.basename(file), () => fsp.readFile(file, 'utf8'))).replace(/^\uFEFF/, '')); } catch { return null; }
    }

    // Общие события, страницы событий на картах и в боях (отряды врагов: сцены поражения), где показывают картинки —
    // командой, скриптом «showPicture» или плагином картинок (или зовут общие события). Данные не того вида (не массив,
    // нет команд) — пропускаем: сборка оглавления из-за них не падает
    // withSpine — у игры есть наборы Spine: события, что только крутят скелет (без картинок), кладём в spineSources — их читает
    // один блок analyze, в счёт картинок, группы и размер экрана они не идут
    async readSources(root, withSpine = false) {
        const data = path.join(root, 'data');
        const readData = (file) => readGameJson(root, file);
        const asArray = (v) => (Array.isArray(v) ? v : []);
        const ces = asArray(await readData(path.join(data, 'CommonEvents.json')));
        const infos = asArray(await readData(path.join(data, 'MapInfos.json')));
        // Игра с системой CG из кода (Micoomer CG_System): картинки ей кладут плагинные команды «loadCG 1 Garden», «face 5» —
        // список с такой командой показывает картинки. У других игр codeCg пуст, и источники те же, что были
        const codeCg = await galleryCodeCg.load(root).catch(() => null);
        const codeShows = (x) => {
            if (!codeCg || x.code !== 356) return false;
            const w = String(x.parameters?.[0] ?? '').trim().split(/\s+/)[0];
            return codeCg.words.has(w) || (!!codeCg.plugins.gimmer && w.toUpperCase() === 'SHOWPICTURE');
        };
        const shows = (list, calls) => list.some((x) => x && (x.code === 231 || (calls && x.code === 117)
            || ((x.code === 355 || x.code === 655) && /Picture\s*\(|\bpictures\s*\[|\.picture\s*\(/.test(String(x.parameters?.[0])))
            // «>简易对话图 : 执行» (Drill_DialogSingleSprite) показывает картинку диалога без «Показать картинку»
            || (x.code === 356 && /^\s*(?:PA_|ピクチャのアニメーション|>简易对话图\s*:\s*执行)/i.test(String(x.parameters?.[0]))) || (x.code === 357 && x.parameters?.[0] === 'PictureAnimation') || codeShows(x)));
        // Ролики без картинок: PKD_VPlayer (скрипт и команда MZ), «Показать видео». Такой источник — vonly: в альбомы и счёт
        // картинок не идёт, только сцена для плеера
        const vshows = (list) => list.some((x) => x && (x.code === 261 || (x.code === 357 && /VPlayer/i.test(String(x.parameters?.[0])) && x.parameters?.[1] === 'ShowVAnim')
            || ((x.code === 355 || x.code === 655) && /\bShowVAnim(?:OnSpriteset|ScreenBelowPictures)?\s*\(/.test(String(x.parameters?.[0])))));
        const sources = [];
        const spineAll = [];
        // Вызовы сценариев TS_ADVsystem («AdvLoad 001») — во всех списках: событие сцены само картинок не показывает
        const advRefs = [];
        // Параллельные страницы, которые сцена может включить: общие события «параллельно» с переключателем; страницы карт
        // «параллельно» с условием (переключатель, переменная, свой переключатель) — у события и условия остальных
        // страниц: игра крутит самую старшую страницу, чьи условия выполнены
        const pars = { ce: [], maps: new Map(), battle: await battleParallel(root) };
        const withCond = (c) => !!c && (c.switch1Valid || c.switch2Valid || c.variableValid || c.selfSwitchValid);
        // Кто зовёт общее событие: карта (страницы, меню) или только бой (отряды, навыки и предметы «только в бою»)
        const mapRef = new Set();
        const battleRef = new Set();
        const calls = new Map();
        const refs = (list, into) => {
            for (const x of list || []) {
                if (!x) continue;
                if (x.code === 117) into.add(x.parameters?.[0]);
                else if (x.code === 355 || x.code === 655) for (const m of String(x.parameters?.[0] ?? '').matchAll(/reserveCommonEvent\s*\(\s*(\d+)\s*\)/g)) into.add(Number(m[1]));
            }
        };
        ces.forEach((c) => { if (c && Array.isArray(c.list)) advRefs.push(...advScenes.refs(c.list, '', false, `ce${c.id}`)); });
        // Где стоит игрок, когда сцена начинается (пол из карты под прозрачной фигурой, galleryScenes.placeSources): выжимки
        // списков, события карт с клетками, входы. Сбой тут — сцены без мест (без пола), остальное как было
        const world = { maps: new Map(), ces: new Map(), troops: [], start: null, dbCe: new Map(), sceneCes: new Set() };
        const ceBySwitch = new Map();
        ces.forEach((c) => { if (c && (c.trigger === 1 || c.trigger === 2) && c.switchId) (ceBySwitch.get(c.switchId) || ceBySwitch.set(c.switchId, []).get(c.switchId)).push(c.id); });
        let placing = true;
        const scan = (list, own = 0) => { try { return scenes.scanList(list, own, ceBySwitch); } catch { placing = false; return scenes.scanList([]); } };
        ces.forEach((c) => { if (c && Array.isArray(c.list)) world.ces.set(c.id, { trigger: c.trigger, sw: c.switchId, scan: scan(c.list) }); });
        ces.forEach((c) => {
            if (!c || !Array.isArray(c.list)) return;
            // cond — с какими условиями событие вообще идёт: их выполнение — часть начального состояния «другого хода сцены» (scenes.FRESH)
            const cond = c.trigger && c.switchId ? { cond: { switch1Valid: true, switch1Id: c.switchId } } : {};
            if (shows(c.list, false)) sources.push({ id: `ce${c.id}`, name: c.name, list: c.list, where: '', ...cond }); else if (vshows(c.list)) sources.push({ id: `ce${c.id}`, name: c.name, list: c.list, where: '', vonly: true });
            if (withSpine) spineAll.push({ id: `ce${c.id}`, ce: c.id, name: c.name, list: c.list, where: '' });
            if (c.trigger === 2 && c.switchId && (shows(c.list, false) || scenes.movedOnly(c.list, ces).moves.size >= 2)) pars.ce.push({ id: c.id, sw: c.switchId, list: c.list });
            const k = new Set();
            refs(c.list, k);
            calls.set(c.id, k);
            if (c.trigger === 1 || c.trigger === 2) mapRef.add(c.id);
        });
        // Музыка и фон карты, которые игра включает сама, без команды в событии (autoplayBgm/Bgs): сцене на карте — в начало (lead).
        // Общему событию — только если его зовёт одна карта (ceMaps — какие карты зовут его прямо). Перенос на карту внутри сцены включает её
        // звук так же (pars.leads); пустое имя — игра звук остановит
        const leads = pars.leads = new Map();
        const ceMaps = new Map();
        for (const m of infos) {
            if (!m) continue;
            const map = await readData(path.join(data, `Map${String(m.id).padStart(3, '0')}.json`));
            const lead = {
                ...(map && map.autoplayBgm && map.bgm ? { bgm: map.bgm } : {}),
                ...(map && map.autoplayBgs && map.bgs ? { bgs: map.bgs } : {}),
            };
            if (lead.bgm || lead.bgs) leads.set(m.id, lead);
            // Карта для мест: размер, события с клетками и выжимками страниц, клетки нижних слоёв (сравнить копии одной комнаты)
            if (map && map.width > 0 && map.height > 0) {
                const w = map.width, h = map.height;
                const tiles = Array.isArray(map.data) ? map.data : [];
                // Огромную карту (больше предела пола) с копиями не сравниваем: её клетки — мегабайты, а пола у неё всё равно нет
                const cells = tiles.length >= 4 * w * h && w * h <= mapFloor.LIMITS.mapCells ? new Uint32Array(w * h) : null;
                if (cells) for (let i = 0; i < w * h; i++) cells[i] = (Math.imul(Math.imul(Math.imul(tiles[i] | 0, 31) + (tiles[w * h + i] | 0), 31) + (tiles[2 * w * h + i] | 0), 31) + (tiles[3 * w * h + i] | 0)) >>> 0;
                const events = new Map();
                for (const ev of asArray(map.events)) {
                    if (!ev || !Array.isArray(ev.pages)) continue;
                    events.set(ev.id, { x: ev.x | 0, y: ev.y | 0, pages: ev.pages.map((pg) => ({ trigger: pg ? pg.trigger | 0 : 0, cond: pg ? pg.conditions || {} : {},
                        image: !!(pg && pg.image && (pg.image.characterName || pg.image.tileId > 0)), scan: scan(pg && pg.list, ev.id) })) });
                }
                world.maps.set(m.id, { name: m.name || '', up: m.parentId || 0, order: m.order || 0, w, h, cells, events });
            }
            for (const ev of asArray(map && map.events)) {
                const pages = asArray(ev && ev.pages).map((pg) => ({ c: pg ? pg.conditions : null,
                    ...(pg && Array.isArray(pg.list) && pg.trigger === 4 && withCond(pg.conditions) && (shows(pg.list, false) || scenes.movedOnly(pg.list, ces).moves.size >= 2) ? { list: pg.list } : {}) }));
                if (pages.some((pg) => pg.list)) {
                    const ids = new Set();
                    for (const { c } of pages) if (c) { if (c.switch1Valid) ids.add(`s${c.switch1Id}`); if (c.switch2Valid) ids.add(`s${c.switch2Id}`); if (c.variableValid) ids.add(`v${c.variableId}`); if (c.selfSwitchValid) ids.add('self'); }
                    if (!pars.maps.has(m.id)) pars.maps.set(m.id, []);
                    pars.maps.get(m.id).push({ id: ev.id, pages, ids: [...ids] });
                }
                for (const [i, pg] of asArray(ev && ev.pages).entries()) {
                    if (!pg || !Array.isArray(pg.list)) continue;
                    refs(pg.list, mapRef);
                    const called = new Set();
                    refs(pg.list, called);
                    for (const ce of called) (ceMaps.get(ce) || ceMaps.set(ce, new Set()).get(ce)).add(m.id);
                    advRefs.push(...advScenes.refs(pg.list, m.name || '', true, `m${m.id}e${ev.id}p${i}`));
                    const lead = leads.get(m.id);
                    if (shows(pg.list, true)) sources.push({ id: `m${m.id}e${ev.id}p${i}`, map: m.id, ev: ev.id, name: ev.name, list: pg.list, where: m.name || '', ...(pg.conditions ? { cond: pg.conditions } : {}), ...(lead ? { lead } : {}) });
                    else if (vshows(pg.list)) sources.push({ id: `m${m.id}e${ev.id}p${i}`, map: m.id, ev: ev.id, name: ev.name, list: pg.list, where: m.name || '', vonly: true, ...(lead ? { lead } : {}) });
                    if (withSpine) spineAll.push({ id: `m${m.id}e${ev.id}p${i}`, map: m.id, name: ev.name, list: pg.list, where: m.name || '' });
                }
            }
        }
        for (const t of asArray(await readData(path.join(data, 'Troops.json')))) {
            for (const [i, pg] of asArray(t && t.pages).entries()) {
                if (pg && Array.isArray(pg.list)) world.troops.push(scan(pg.list));
                if (pg && Array.isArray(pg.list)) { advRefs.push(...advScenes.refs(pg.list, '', false, `t${t.id}p${i}`)); refs(pg.list, battleRef); }
                // Название — по первой реплике: имя отряда («Гоблин×2») — не название сцены
                if (pg && Array.isArray(pg.list) && shows(pg.list, true)) sources.push({ id: `t${t.id}p${i}`, name: '', list: pg.list, where: t.name || '', ...(pg.conditions?.switchValid ? { cond: { switch1Valid: true, switch1Id: pg.conditions.switchId } } : {}) });
                if (withSpine && pg && Array.isArray(pg.list)) spineAll.push({ id: `t${t.id}p${i}`, name: '', list: pg.list, where: t.name || '' });
            }
        }
        for (const file of ['Skills.json', 'Items.json']) {
            for (const x of asArray(await readData(path.join(data, file)))) {
                for (const e of asArray(x && x.effects)) {
                    if (!e || e.code !== 44) continue;
                    (x.occasion === 1 ? battleRef : mapRef).add(e.dataId);
                    // Место сцены: навык, который можно применить в бою («всегда» — тоже: H-навык с CE применяют в бою), — бой; предмет —
                    // только «в бою». Общее событие, которое зовут и навык, и карта (CE навыка зовёт другое CE), — место неясно (C)
                    (world.dbCe.get(e.dataId) || world.dbCe.set(e.dataId, new Set()).get(e.dataId)).add(file === 'Skills.json' && x.occasion !== 2 ? 1 : x.occasion);
                }
            }
        }
        for (const s of sources) {
            const ce = /^ce(\d+)$/.exec(s.id);
            const by = ce ? ceMaps.get(Number(ce[1])) : null;
            if (by && by.size === 1 && leads.has([...by][0])) s.lead = leads.get([...by][0]);
            // Карты, что зовут общее событие: оно идёт на них, вместе с их параллельными страницами
            if (by) s.maps = [...by];
        }
        const spread = (set) => { const todo = [...set]; while (todo.length) for (const k of calls.get(todo.pop()) || []) if (!set.has(k)) { set.add(k); todo.push(k); } };
        spread(mapRef);
        spread(battleRef);
        for (const s of sources) { const m = /^ce(\d+)$/.exec(s.id); if (m && battleRef.has(Number(m[1])) && !mapRef.has(Number(m[1]))) s.battle = true; }
        let noFloor = null;
        if (placing) {
            try {
                const system = await readData(path.join(data, 'System.json'));
                if (system && Number(system.startMapId) > 0) world.start = { map: Number(system.startMapId), x: Number(system.startX) || 0, y: Number(system.startY) || 0 };
                for (const s of sources) { const m = /^ce(\d+)$/.exec(s.id); if (m) world.sceneCes.add(Number(m[1])); }
                scenes.placeSources(sources, world);
                noFloor = world.noFloor || null;
            } catch (e) {
                for (const s of sources) delete s.at;
                console.warn(`[Галерея] места сцен на картах: ${e.message}`);
            }
        }
        // События только со Spine: прямой вызов плагина, общие события, что зовут такое (до трёх уровней), страницы карт и отрядов.
        // Свой try: сбой тут — без этих сцен, остальные источники целы. Читаем исходные списки (до разворота ExternMessage)
        const spineSources = [];
        if (withSpine) {
            try {
                const have = new Set(sources.map((x) => x.id));
                const callers = new Set(spineAll.filter((x) => x.ce !== undefined && callsSpine(x.list)).map((x) => x.ce));
                for (let k = 0; k < 3; k++) for (const x of spineAll) if (x.ce !== undefined && !callers.has(x.ce) && x.list.some((c) => c && c.code === 117 && callers.has(c.parameters?.[0]))) callers.add(x.ce);
                for (const x of spineAll) if (!have.has(x.id) && (x.ce !== undefined ? callers.has(x.ce) : callsSpine(x.list))) spineSources.push(x);
                if (spineSources.length > SPINE_SOURCES_MAX) trouble.limit('события Spine и Live2D', spineSources.length - SPINE_SOURCES_MAX);
                spineSources.length = Math.min(spineSources.length, SPINE_SOURCES_MAX);
            } catch { spineSources.length = 0; }
        }
        // Места посчитаны: клетки карт больше не нужны, а world остаётся до конца сборки — по нему порядок сцен (sceneOrder.js)
        for (const m of world.maps.values()) m.cells = null;
        const dialog = await this.dialogTables(root, [...sources.map((s) => s.list), ...ces.map((c) => c && c.list)]).catch(() => null);
        // ExternMessage: реплики из CSV разворачиваем последним — всё выше (кто показывает картинки, таблицы реплик) считано
        // по исходным спискам и от этого не меняется. Исходный список source остаётся в raw: по нему название сцены
        const em = await extern.loadExternMessage(root).catch(() => null);
        if (em) {
            const stats = {};
            const done = new Map();
            const expand = (list) => { if (!done.has(list)) done.set(list, extern.expandList(list, em, stats)); return done.get(list); };
            const ces2 = ces.map((c) => (c && Array.isArray(c.list) ? { ...c, list: expand(c.list) } : c));
            const sources2 = sources.map((s) => { const list = expand(s.list); return list === s.list ? s : { ...s, list, raw: s.list }; });
            // Почти все ключи неизвестны — не тот файл, столбец или кодировка: лучше исходные списки, чем номера вместо текста
            if (!(stats.top && stats.miss / stats.top > extern.MISS_MAX)) return { ces: ces2, sources: sources2, texts: dialog ? { dialog } : null, advRefs, pars, spineSources, world, ...(codeCg ? { codeCg } : {}) };
        }
        return { ces, sources, texts: dialog ? { dialog } : null, advRefs, pars, spineSources, world, ...(codeCg ? { codeCg } : {}), ...(noFloor ? { noFloor } : {}) };
    }

    // Реплики DialogFromCSVwithPic: читаем только CSV, которые зовут события. Игру делали под Windows: «R1-…» в событии
    // и «r1-…» на диске — один файл. Ответ — dialog(файл, id) → { name, lines } или null; таких команд нет — null без чтения
    async dialogTables(root, lists) {
        const want = new Set();
        for (const list of lists) {
            for (const c of Array.isArray(list) ? list : []) {
                const a = scenes.csvDialog(c);
                // Только имя файла в data/: путь из данных игры наружу не уводит
                if (a && typeof a.csvFile === 'string' && a.csvFile && !/[\\/]|\.\./.test(a.csvFile)) want.add(a.csvFile);
            }
        }
        if (!want.size) return null;
        const dir = path.join(root, 'data');
        const names = await fsp.readdir(dir).catch(() => []);
        const exact = new Set(names);
        const lower = new Map();
        for (const n of names) if (!lower.has(n.toLowerCase())) lower.set(n.toLowerCase(), n);
        const tables = new Map();     // имя в событии → таблица
        const read = new Map();       // файл на диске → таблица: «R1-a.csv» и «r1-a.csv» читаем один раз
        let total = 0;
        for (const f of want) {
            const real = exact.has(f) ? f : lower.get(f.toLowerCase());
            if (!real) continue;
            if (!read.has(real)) {
                read.set(real, null);
                const file = path.join(dir, real);
                const st = read.size <= CSV_FILES ? await fsp.stat(file).catch(() => null) : null;
                if (!st || !st.isFile() || st.size > CSV_MAX || total + st.size > CSV_TOTAL) continue;
                total += st.size;
                const text = await readGameText(root, file).catch(() => null);
                if (text !== null) read.set(real, scenes.dialogCsv(text));
            }
            if (read.get(real)) tables.set(f, read.get(real));
        }
        return tables.size ? (file, id) => tables.get(file)?.get(id) || null : null;
    }

    // Сцены из событий игры и группы картинок по событиям. kindOf — раздел каждого файла из оглавления (по нему
    // отличаем CG и слои от портретов), partial — CG с прозрачными местами (не основа склейки). Ответ: { albums, frames: { сцена: кадры }, groups, pics }
    // boxes — замеры сборки { known: прошлой, measured: этой, vision: ответы распознавания } (runBuild): рамки и тона фигур
    // под полом берутся и пишутся туда
    // base — экран, записанный в игре (System.json, плагины): пол из карты рисуем, только когда экран сборки — он и есть
    async buildSceneAlbums(root, screen, kindOf, loaded, partial = new Set(), entries = new Map(), audioOf = null, spineSets = [], l2dModels = [], boxes = null, base = null) {
        const { ces, sources, texts = null, advRefs = [], pars = null, spineSources = [], codeCg = null, noFloor = null } = loaded || await this.readSources(root, spineSets.length > 0 || l2dModels.length > 0);
        // Имя картинки в команде — путь внутри img/pictures без расширения, регистр не важен
        const pics = new Map();
        for (const rel of kindOf.keys()) {
            if (rel.startsWith('img/pictures/')) pics.set(rel.slice('img/pictures/'.length).replace(IMAGE, '').toLowerCase(), rel);
        }
        // Кадры «連番» PictureAnimation, которые плагин игры берёт из своей папки (переделка с img/pictureAnimations/): разбор сцен
        // знает их под именем «../папка/кадр» — так их назвал бы и движок, с картинками img/pictures они не путаются
        const paRule = await paCells(root).catch(() => paDefault);
        if (paRule.dir !== paDefault.dir) {
            const dir = paRule.dir.toLowerCase();
            for (const rel of kindOf.keys()) if (rel.toLowerCase().startsWith(dir)) pics.set(`${paPrefix(paRule)}${rel.slice(dir.length).replace(IMAGE, '')}`.toLowerCase(), rel);
        }
        if (!pics.size && ![...kindOf.keys()].some((rel) => rel.startsWith('movies/'))) return { albums: [], frames: {}, groups: [], pics, used: new Set(), shownRels: new Set(), stillRels: new Set(), vscenes: [], ascenes: [], wholeIds: new Set(), spineScenes: [], l2dScenes: [] };
        const picKind = (name) => { const rel = pics.get(String(name).toLowerCase()); return rel ? kindOf.get(rel) : null; };
        // Ролики — по имени внутри movies/ без расширения (так их называют плагины)
        const movieRels = new Map();
        for (const rel of kindOf.keys()) if (rel.startsWith('movies/') && VIDEO.test(rel)) movieRels.set(bareName(rel.slice('movies/'.length)).toLowerCase(), rel);
        // Вспышка, затемнение: имя «white», «black_out02», «fade», «Transition_a» (смена сцены) и почти пустой файл на весь экран (одноцветный PNG —
        // несколько КБ: у The Lantern Road «white» 1280×720 — 8 КБ)
        const flat = (name) => {
            const rel = pics.get(String(name).toLowerCase());
            const e = rel && entries.get(rel);
            return !!e && FLAT_NAME.test(path.posix.basename(rel).replace(IMAGE, '')) && e.w >= 0.8 * screen.w && e.h >= 0.8 * screen.h && e.size < FLAT_BYTES * e.w * e.h;
        };
        // Ролики для сценариев: имя в movies/ (как в командах) и путь от корня игры (MP_SET_OUTER_MOVIE) → файл оглавления.
        // Из двух форматов одного ролика в оглавлении один (mp4) — ищем по пути без расширения
        const videoStem = new Map();
        for (const rel of kindOf.keys()) if (VIDEO.test(rel)) videoStem.set(realFile(rel).replace(/\.[^./]+$/, '').toLowerCase(), rel);
        const video = { ...(await videoFlags(root)), videoRel: (name) => movieRels.get(name) || null,
            outerRel: (p) => videoStem.get(String(p || '').replace(/\\/g, '/').replace(/^\.?\//, '').replace(/\.[^./]+$/, '').toLowerCase()) || null };
        // Сцены из файлов сценария — после событий (события первыми забирают картинки) и после screenFor: их картинки
        // в масштабе 100 не сдвигают размер экрана. Сломанный файл или папка — без них, сцены событий как были
        const sizeOf = (name) => { const rel = pics.get(String(name).toLowerCase()); const e = rel && entries.get(rel); return e && e.w ? { w: e.w, h: e.h } : null; };
        const adv = advRefs.length ? await advScenes.sources(root, advRefs, screen, sizeOf, (name) => pics.has(String(name).toLowerCase()), scenes.TEST_MAP).catch(() => []) : [];
        const spine = spineSets.length || l2dModels.length ? { sets: spineSets, l2d: l2dModels, sources: spineSources } : undefined;
        const choices = {};
        // Доля холста под рамкой непрозрачного — по замеру прошлой сборки (путь и размер файла): сцены по ней отличают небольшую
        // накладку-уровень от наряда на весь холст (galleryScenes.hasLevels). Нет замера — нет и ответа
        const known = (boxes && boxes.known) || {};
        const boxOf = (name) => {
            const rel = pics.get(String(name).toLowerCase());
            const k = rel && known[rel];
            return Array.isArray(k) && entries.get(rel)?.size === k[0] && k.length >= 7 && k.slice(3, 7).every((x) => typeof x === 'number') ? (k[5] - k[3]) * (k[6] - k[4]) : null;
        };
        // Фигуры (прозрачные CG, под которые кладём пол из карты): узкая фигура у
        // нижнего края — портрет разговора, мусор по тонам (веки, затемнение, дымка) и стоячий портрет по имени — не кадр сцены;
        // экран поверх карты (panel) — не фигура. Замер — файла с прошлой сборки («fig:файл» или замер плоского рисунка), иначе —
        // после первого прохода, и тогда второй проход: строгий (незамеренное — не фигура)
        const measured = (boxes && boxes.measured) || {};
        // Альбомы по имени, которые распознавание уже признало экраном (у всех его файлов с ответом — не сцена): их картинки не фигуры
        // сцены и не довод, что соседний слой — кадр (поза «Objection!» в папке дебатов у Crimson Moor)
        const screenAlbums = new Set();
        {
            const said = new Map();
            for (const [k, v] of Object.entries((boxes && boxes.vision) || {})) {
                const [rel, size] = k.split('\n');
                if (!entries.has(rel) || String(entries.get(rel).size) !== size || typeof v !== 'number' || v === VISION_FAILED) continue;
                const a = albumKey(rel);
                said.set(a, (said.get(a) || false) || v >= VISION_SCENE);
            }
            for (const [a, scene] of said) if (!scene) screenAlbums.add(a);
        }
        const notScene = (name) => { const rel = pics.get(String(name).toLowerCase()); return !!rel && screenAlbums.has(albumKey(rel)); };
        const figRec = (rel) => {
            const e = entries.get(rel);
            const own = [measured[`fig:${rel}`], known[`fig:${rel}`]].find((x) => Array.isArray(x) && x.length === 9 && x[0] === e.size && x.every((v) => typeof v === 'number'));
            if (own) { measured[`fig:${rel}`] = own; return { share: own[1], visible: own[2], box: own.slice(3, 7), tones: own.slice(7) }; }
            const flatRec = [measured[rel], known[rel]].find((x) => Array.isArray(x) && x.length === 10 && x[0] === e.size && x.every((v) => typeof v === 'number'));
            return flatRec ? { share: flatRec[1], visible: flatRec[7], box: flatRec.slice(3, 7), tones: flatRec.slice(8) } : null;
        };
        const figure = (name) => {
            const rel = pics.get(String(name).toLowerCase());
            const e = rel && entries.get(rel);
            if (!e || !e.w || !e.h) return null;
            if (STANDING.test(path.posix.basename(rel))) return 'junk';
            if (screenAlbums.has(albumKey(rel))) return 'panel';
            const m = figRec(rel);
            if (!m) return null;
            if (junkTones(m.tones)) return 'junk';
            // Фигура сцены не мелкая: полоска врезки, значок, крошечный спрайт и надпись — не кадр сцены. Лист во весь холст, тёмный
            // (прозрачное меряется чёрным) или почти без перепадов яркости, — экран интерфейса, карточка этажа или титров, а не фигура
            const [x0, y0, x1, y1] = m.box;
            if (x1 - x0 < FIGURE_MIN_W || y1 - y0 < FIGURE_MIN_H || m.share < FIGURE_MIN_SHARE) return 'junk';
            if (x0 <= 0.03 && y0 <= 0.03 && x1 >= 0.97 && y1 >= 0.97 && (m.tones[0] < FIGURE_LEAF_DARK || m.tones[1] < FIGURE_LEAF_FLAT)) return 'junk';
            if (m.visible - m.share > FIGURE_VEIL || m.tones[0] < FIGURE_DARK * Math.max(m.visible, 0.01) || solidCutIn(m.share, m.box) || rectNoFloor(m.share, m.box)) return 'panel';
            // Холст во весь экран: рамка файла ложится на экран целиком
            if (talkFigure({ box: [x0 * screen.w, y0 * screen.h, x1 * screen.w, y1 * screen.h] }, screen)) return 'talk';
            // Фигура в рост у одного края — так стоит и портрет разговора, и H-фигура рядом с окном реплик: сцена решает
            // (galleryScenes: по семье имён такую в кадры не берём, пола под ней не рисуем)
            if ((x0 <= FIGURE_EDGE) !== (x1 >= 1 - FIGURE_EDGE) && x1 - x0 <= FIGURE_SIDE_W && y1 >= 1 - FIGURE_EDGE && y1 - y0 >= FIGURE_SIDE_H) return 'side';
            return covers(m) ? 'solid' : 'ok';
        };
        const covers = (m) => m.share >= FIGURE_SOLID || 1 - m.visible < FIGURE_HOLE;
        // Закрывает ли картинка экран (слой под прозрачной CG — чёрная подложка «黒»): true, false или null — замера нет. Пар и
        // дымка под фигурой экран не закрывают — пол под ними виден
        figure.notScene = notScene;
        // Рамка рисунка по замеру (доли экрана) или null (место фигуры на экране)
        figure.box = (name) => {
            const rel = pics.get(String(name).toLowerCase());
            const m = rel && entries.get(rel) && figRec(rel);
            return m ? m.box : null;
        };
        figure.solid = (name) => {
            const rel = pics.get(String(name).toLowerCase());
            const m = rel && entries.get(rel) && figRec(rel);
            return m ? covers(m) : null;
        };
        // Кадр без основы (galleryScenes, looseAt): тёмная фигура и окно-врезка пола под собой не держат («panel»), но это рисунок сцены.
        // Пелена и экран, который распознавание признало не сценой, — по-прежнему нет
        figure.drawn = (name) => {
            const v = figure(name);
            if (v !== 'panel' || notScene(name)) return v;
            const m = figRec(pics.get(String(name).toLowerCase()));
            return m.visible - m.share > FIGURE_VEIL ? v : 'ok';
        };
        // Врезка в рамке (insetBox) — по замеру; нет замера — нет врезки (замер просит composeFrames через figure.box)
        figure.inset = (name) => {
            const rel = pics.get(String(name).toLowerCase());
            const m = rel && entries.get(rel) && figRec(rel);
            return !!m && insetBox(m.share, m.box);
        };
        // Средняя яркость картинки (прозрачное — чёрное) по замеру или null: смена двух картинок, где одна вдвое темнее, — затемнение
        figure.tone = (name) => {
            const rel = pics.get(String(name).toLowerCase());
            const m = rel && entries.get(rel) && figRec(rel);
            return m ? m.tones[0] : null;
        };
        // Тёмный лист на весь экран (затемнение, «Panel_Black»): рамка во весь экран, видимо почти всё и средняя яркость ниже FIGURE_DARK
        figure.dark = (name) => {
            const rel = pics.get(String(name).toLowerCase());
            const m = rel && entries.get(rel) && figRec(rel);
            return !!m && m.box[0] <= 0.03 && m.box[1] <= 0.03 && m.box[2] >= 0.97 && m.box[3] >= 0.97 && m.visible >= 0.9 && m.tones[0] < FIGURE_DARK * m.visible;
        };
        // Одноцветный непрозрачный лист во весь холст (затемнение, о котором имя не говорит, — см. flat выше): true, false или
        // null — замера нет. Просим замер только у почти пустого файла: у настоящей картинки байт на точку больше
        figure.plain = (name) => {
            const rel = pics.get(String(name).toLowerCase());
            const e = rel && entries.get(rel);
            if (!e || !e.w || !e.h || e.size >= FLAT_BYTES * e.w * e.h) return false;
            const m = figRec(rel);
            return m ? m.share >= 0.99 && m.tones[1] <= 1 : null;
        };
        const cache = {};
        const floorOf = await this.floorMaker(root, screen, base, sources, ces, noFloor).catch((e) => { console.warn(`[Галерея] пол из карты: ${e.message}`); return null; });
        // Drill_up: кадры последовательностей и картинки диалога лежат вне img/pictures — в сценах они «../Папка/имя» (так их нашёл
        // бы и движок), и словарь имён картинок знает их под этими именами
        const drill = drillFrames.sceneData(loaded?.drill);
        if (drill) for (const rel of drill.files) pics.set(drillFrames.picName(rel).toLowerCase(), rel);
        // inset — врезка-окно: компактный сплошной прямоугольник на пустом холсте (insetBox по замеру доли и рамки). Застывший кадр
        // петли из таких окон поверх готовой CG в альбом CG не идёт (galleryScenes, shotsOf)
        const insetPic = (name) => { const e = entries.get(pics.get(String(name).toLowerCase())); return !!e && typeof e.opaque === 'number' && insetBox(e.opaque, e.box); };
        // solid — картинка точно без прозрачных мест (нет альфы или замер ≥ 90 %): только такая CG прячет анимацию под собой
        const solidPic = (name) => { const e = entries.get(pics.get(String(name).toLowerCase())); return !!e && (!e.alpha || e.opaque >= OPAQUE_BASE); };
        // Звук сцен из данных игры: таблицы звуков по ID (PlayBGMId) и список голосов BasicMapVoice_MZ; неузнанные звуковые команды — счётом
        const { soundIds, mapVoice, bgs, gains = [] } = await soundTables(root).catch(() => ({}));
        const soundGain = new Map(audioOf ? gains.map(([kind, name, k]) => [audioOf(kind, name)?.rel, k]) : []);
        const soundMiss = new Map();
        const shake = await shakeAngle(root).catch(() => 0);
        const analyzeOpts = { texts, pars, paFirst: await paFirstCell(root), ...(shake ? { shake } : {}), ...(paRule !== paDefault ? { paCells: paRule } : {}), solid: solidPic, video, choices, screen, sizeOf, boxOf, framed: (name) => !!entries.get(pics.get(String(name).toLowerCase()))?.framed, inset: insetPic, ...(spine ? { spine } : {}), ...(codeCg ? { codeCg } : {}), figure, cache, ...(floorOf ? { floorOf } : {}),
            ...(soundIds ? { soundIds } : {}), ...(mapVoice ? { mapVoice } : {}), ...(bgs ? { bgs } : {}), ...(soundGain.size ? { soundGain } : {}), soundMiss };
        if (drill) analyzeOpts.drill = { ...drill, screen: { w: screen.w, h: screen.h }, sizeOf };
        const runAnalyze = () => scenes.analyze(adv.length ? [...sources, ...adv] : sources, ces, picKind, (name) => partial.has(pics.get(String(name).toLowerCase())),
            [...pics.keys()], [...movieRels.keys()], flat, audioOf, analyzeOpts);
        let analyzed = runAnalyze();
        // Замер фигур без замера: прозрачных CG, под которые просится пол (в первом проходе — без пола). Что-то замерили — второй
        // проход, пол — по замеру
        const asked = [...new Set(analyzed.figAsk || [])];
        if (asked.length) {
            const ask = asked.map((n) => pics.get(n)).filter(Boolean).slice(0, FIGURE_MEASURE);
            await pool(ask, 3, async (rel) => {
                // Неудачу помним («figx:файл» = [размер, когда]): битый файл иначе мерился бы отдельным ffmpeg на каждой сборке
                const size = entries.get(rel).size;
                const bad = [measured[`figx:${rel}`], known[`figx:${rel}`]].find((x) => Array.isArray(x) && x[0] === size && Date.now() - x[1] < FIGURE_FAIL_MS);
                if (bad) { measured[`figx:${rel}`] = bad; return; }
                const m = await this.opaqueShare(path.join(root, rel), root).catch(() => null);
                if (m && !m.failed && m.box && Array.isArray(m.tones) && typeof m.visible === 'number') measured[`fig:${rel}`] = [size, m.share, m.visible, ...m.box, ...m.tones];
                // Не дождались (занятый сервер) или не прочитали файл — не запоминаем: следующая сборка померит снова
                else if (m && !m.timedOut) measured[`figx:${rel}`] = [size, Date.now()];
            });
            analyzed = runAnalyze();
        }
        const { clips, groups, shown, stills, uses, loops, vscenes, ascenes, orphans, unsaid, spineScenes, l2dScenes } = analyzed;
        if (spine && spine.error) console.warn(`[Галерея] Spine и Live2D в сценах: ${spine.error}`);
        if (choices.cut) trouble.limit('прогоны веток выбора');
        if (choices.left) trouble.limit('выборы без веток', choices.left);
        if (choices.big) trouble.limit('ветки длиннее и своего запаса', choices.big);
        if (asked.length > FIGURE_MEASURE) trouble.limit('замеры фигур', asked.length - FIGURE_MEASURE);
        if (choices.cut) console.log(`[Галерея] Ветки выбора: ${choices.runs} прогонов веток за ${Math.round(choices.ms / 1000)} с — предел игры, дальше выборы — без веток`);
        if (choices.far) console.log(`[Галерея] Длинные ветки выбора: ${choices.far} прогонов за ${Math.round(choices.farMs / 1000)} с${choices.big ? `; не хватило и большого запаса — веток нет у вариантов: ${choices.big}` : ''}${choices.farMs && choices.slow ? ' (сработал потолок времени)' : ''}`);
        // slow — сработал потолок времени, а не счёт прогонов: набор веток этой сборки зависит от скорости машины
        if (choices.left) console.log(`[Галерея] Ветки выбора: ${choices.left} выбор(ов) без веток — ${choices.slow ? 'вышел потолок времени сцены или игры' : 'вышел предел прогонов игры'}`);
        if (soundMiss.size) console.log(`[Галерея] Звук сцен: команды плагинов, которых сборка не понимает: ${[...soundMiss].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${k} ×${n}`).join(', ')}`);
        const albums = [];
        const frames = {};
        const floors = {};          // хэш кадра → пол из карты ({ key, map }), см. frameHash
        const used = new Set();     // файлы, ушедшие в анимации: целым кадром или слоем склейки
        // Анимации из событий — во вкладку «Анимации»: кадр — сам файл, если он на экране один, иначе склейка «@cg/…».
        // Темп — как в игре: паузы события в кадрах игры (60 в секунду)
        // Страницы одного события («m17e9p0…p3» — медленно, быстрее, финал) — стадии одной сцены: одним альбомом
        const byEvent = new Map();
        for (const clip of clips) {
            const key = clip.id.replace(/p\d+$/, '') + (clip.par ? '#par' : '');
            const had = byEvent.get(key);
            // parts — клипы альбома по отдельности: у каждой петли свой темп и свой порядок кадров, а границы клипов плеер крутит
            // по одному, как игра (playOf)
            const part = { finished: clip.finished, wait: clip.wait, ...(clip.seq ? { seq: clip.seq, delays: clip.delays } : {}), ...(clip.once ? { once: true } : {}) };
            // pages — страницы события, чьи клипы легли в альбом, swaps — те из них, где клип — смена двух картинок: сценарий альбому
            // даёт только своя страница (раздача сцен ниже), у другой страницы того же события — другая сцена
            if (had) {
                had.finished.push(...clip.finished); had.waits.push(clip.wait); had.parts.push(part);
                had.pages.add(clip.id);
                if (clip.swap) had.swaps.add(clip.id);
                if (clip.twins) had.twins = [...(had.twins || []), ...clip.twins];
                if (!had.script && clip.script) Object.assign(had, { script: clip.script, scriptId: clip.id });
            } else byEvent.set(key, { ...clip, finished: [...clip.finished], waits: [clip.wait], parts: [part], pages: new Set([clip.id]), swaps: new Set(clip.swap ? [clip.id] : []), ...(clip.script ? { scriptId: clip.id } : {}) });
        }
        // Альбомы анимаций событий: событие (без страницы) → ключ альбома, и сценарии сцен, чьи картинки целиком ушли в анимацию
        // (analyze: clip.script) — их получит альбом анимации, если сцене не достанется другого (раздача сцен ниже)
        const clipAlbums = new Map();
        const clipScenes = [];
        const clipTwins = [];       // сцены, чья анимация — повтор этой (analyze: clip.twins): { key — её альбом, id, script? }
        for (const clip of byEvent.values()) {
            const files = [];
            const mine = new Set();
            const fileOf = new Map();   // кадр клипа (из finished) → номер файла альбома
            // Пол из карты в анимации — у всех кадров или ни у одного: иначе комната мигает раз за круг (первый кадр снят до того,
            // как экран появился, или в другой комнате). Без пола кадр из одной картинки — снова сам файл, как раньше
            const mixed = clip.finished.some((it) => it.floor) && clip.finished.some((it) => !it.floor);
            for (const it of clip.finished) {
                const item = mixed && it.floor ? (it.layers.length === 1 && !it.layers[0].cell ? { name: it.layers[0].name } : { ...it, floor: null }) : it;
                if (item.name) {
                    const rel = pics.get(item.name.toLowerCase());
                    if (!rel) continue;
                    if (!files.includes(rel)) { files.push(rel); mine.add(rel); }
                    fileOf.set(it, files.indexOf(rel));
                    continue;
                }
                const layers = item.layers.map((l) => ({ ...l, rel: pics.get(l.name.toLowerCase()) || '' })).filter((l) => l.rel);
                if (!layers.length) continue;
                const h = frameHash(layers, item.floor);
                if (!files.includes(`${CG_PREFIX}${h}`)) {
                    frames[h] = layers;
                    if (item.floor) floors[h] = item.floor;
                    files.push(`${CG_PREFIX}${h}`);
                    // Фон под кадрами («…背景» под прозрачной CG, composeFrames) остаётся в «Фонах», как и под склейкой сцены
                    for (const l of layers) if (kindOf.get(l.rel) !== 'backdrop') mine.add(l.rel);
                }
                fileOf.set(it, files.indexOf(`${CG_PREFIX}${h}`));
            }
            // Альбом не сложился — его файлы остаются там, где были
            if (files.length < 2) continue;
            // Петля страницы поверх сцены — показ того, что уже есть в других альбомах: файлы оттуда не забираем
            if (!clip.par) for (const rel of mine) used.add(rel);
            // Темп — как в игре, но не быстрее 30 кадров в секунду (анимации плагина бывают и по кадру игры). fps — средний (старые
            // клиенты и избранное), play — порядок показа с паузами по клипам, если он не «каждый файл по разу» (playIndex)
            const play = playOf(clip.parts, fileOf, files);
            const key = `scenes/${clip.id.replace(/p\d+$/, '')}/${clip.title.replace(/\//g, '∕')}${clip.par ? '#par' : ''}`;
            albums.push({ key, kind: 'animation', anim: true, w: screen.w, h: screen.h, files, cover: files[0],
                fps: Math.max(2, Math.min(30, Math.round(60 / Math.max(1, clip.waits.reduce((x, y) => x + y, 0) / clip.waits.length)))), ...(play ? { play } : {}) });
            if (!clip.par) {
                if (!clipAlbums.has(clip.id.replace(/p\d+$/, ''))) clipAlbums.set(clip.id.replace(/p\d+$/, ''), { key, pages: clip.pages, swaps: clip.swaps });
                if (clip.script) clipScenes.push({ key, id: clip.scriptId || clip.id, script: clip.script });
                for (const t of clip.twins || []) clipTwins.push({ key, ...t });
            }
        }
        // Ролики, которые событие крутит по кругу, — анимации его сцены: свой альбом рядом с кадрами (ролик в нём
        // играет как петля, без кнопок). Один ролик — в первой сцене, где встретился
        const looped = new Set();
        for (const l of loops || []) {
            const files = l.names.map((n) => movieRels.get(n)).filter((rel) => rel && !looped.has(rel) && !entries.get(rel)?.hud);
            if (!files.length) continue;
            for (const rel of files) looped.add(rel);
            const key = `scenes/${l.id.replace(/p\d+$/, '')}/${l.title.replace(/\//g, '∕')}`;
            // Событие с именем ролика из переменной крутит десятки разных сцен (общий обработчик H-анимаций боя — 220
            // роликов): их много и по именам это разные наборы — альбом на каждый набор
            const byName = new Map();
            for (const rel of files) { const k = albumKey(rel); if (!byName.has(k)) byName.set(k, []); byName.get(k).push(rel); }
            if (files.length > LOOP_GROUP && byName.size >= 2) {
                for (const [k, list] of byName) albums.push({ key: `${key}/${k.replace(/^movies\//, '').replace(/\//g, '∕')}#loop`, kind: 'animation', w: 0, h: 0, files: list, cover: list[0] });
            } else albums.push({ key: `${key}#loop`, kind: 'animation', w: 0, h: 0, files, cover: files[0] });
        }
        const relsOf = (names) => new Set([...names].map((n) => pics.get(String(n).toLowerCase())).filter(Boolean));
        return { albums, frames, groups, pics, used, shownRels: relsOf(shown), stillRels: relsOf(stills || []), uses, looped, vscenes: vscenes || [], ascenes: ascenes || [], orphans: orphans || [], unsaid: unsaid || new Set(), wholeIds: new Set(adv.filter((s) => s.linear).map((s) => s.id)), spineScenes: spineScenes || [], l2dScenes: l2dScenes || [], floors, clipAlbums, clipScenes, clipTwins, dress: analyzed.dress, faces: analyzed.faces, branch: analyzed.branch };
    }

    // Пол из карты для кадров сцен (galleryScenes: info.floorOf): камера кадра → { key, map } или null. Игра и карты открываются
    // здесь, заранее: прогон событий синхронный. Только когда экран сборки — экран игры (у игры, растянутой по CG плагином, тайлов на
    // экране другое число). Карты — те, где стоят источники, и куда их переносят прямо (201, reserveTransfer); перенос по переменной
    // на карту, которой здесь нет, пола не получит. noFloor — комнаты воспоминаний и тестовые карты (placeSources): их пол — не
    // место сцены, даже если сцена сама переносит туда игрока. null — пола у игры нет
    async floorMaker(root, screen, base, sources, ces, noFloor = null) {
        if (!base || base.w !== screen.w || base.h !== screen.h) return null;
        const game = await mapFloor.openGame(root);
        if (!game) return null;
        const want = new Set();
        const look = (list) => {
            for (const c of Array.isArray(list) ? list : []) {
                if (!c) continue;
                if (c.code === 201 && c.parameters?.[0] === 0) want.add(Number(c.parameters[1]));
                else if (c.code === 355 || c.code === 655) for (const m of String(c.parameters?.[0] ?? '').matchAll(/reserveTransfer\s*\(\s*(\d+)/g)) want.add(Number(m[1]));
            }
        };
        for (const s of sources) { if (s.at && s.at.map) want.add(Number(s.at.map)); look(s.list); }
        for (const c of Array.isArray(ces) ? ces : []) if (c) look(c.list);
        if (noFloor) for (const m of noFloor) want.delete(Number(m));
        const maps = new Map();
        // Сверх FLOOR_MAP_BYTES карты не держим: у них пола не будет (кадр на чёрном, как раньше), зато память сборки ограничена
        let bytes = 0;
        await pool([...want].filter((m) => m > 0).slice(0, FLOOR_MAPS), 4, async (mid) => {
            const m = await mapFloor.openMap(game, mid).catch(() => null);
            if (m && bytes + m.data.byteLength <= FLOOR_MAP_BYTES) { bytes += m.data.byteLength; maps.set(mid, m); }
        });
        if (!maps.size) return null;
        const memo = new Map();
        return (cam) => {
            const map = cam && maps.get(Number(cam.map));
            if (!map) return null;
            // Карта не больше экрана (и не кольцо): камера стоит посередине, где бы ни был игрок
            const fits = !map.loopX && !map.loopY && map.w * map.tile <= screen.w && map.h * map.tile <= screen.h;
            let at = Number.isFinite(cam.dx) && Number.isFinite(cam.dy) ? { dx: cam.dx, dy: cam.dy } : Number.isFinite(cam.x) && Number.isFinite(cam.y) ? { x: cam.x, y: cam.y } : null;
            if (!at && !fits) return null;
            if (!fits && !scenes.FLOOR_HOW.has(cam.how)) return null;
            at = { ...(at || { x: 0, y: 0 }), ...(cam.sx ? { sx: cam.sx } : {}), ...(cam.sy ? { sy: cam.sy } : {}) };
            const k = JSON.stringify([map.id, at, cam.tone || null, cam.par || null]);
            if (memo.has(k)) return memo.get(k);
            let out = null;
            try {
                const plan = mapFloor.floorPlan(game, map, at, screen, { tone: cam.tone || null, par: cam.par || null });
                // Предметы карты — по plainPage: renderFloor возьмёт те же, и ключ совпадёт; в описании кадра их не храним
                if (plan && plan.cover.filled >= FLOOR_COVER) { const { sprites, ...spec } = plan.spec; out = { key: plan.key, map: spec }; }
            } catch { out = null; }
            memo.set(k, out);
            return out;
        };
    }

    // Списки кадров, которые игра называет в параметрах включённых плагинов (GIF-анимации Drill_up: «资源-动作元» —
    // ["Raft-000","Raft-Turn-001",…] и «帧间隔»). Список — массив строк-имён (2…LISTED_MAX), все они — картинки одной
    // папки; параметры бывают JSON внутри JSON. Ответ: [Set(пути кадров)]. Так отличаем короткую покадровую анимацию
    // от страниц сцены и вариантов позы: те ни в каком списке плагина вместе не стоят
    async listedFrames(root, entries) {
        let plugins;
        try {
            const text = await fsp.readFile(path.join(root, 'js', 'plugins.js'), 'utf8');
            plugins = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1));
        } catch { return []; }
        const byName = new Map();
        for (const rel of entries.keys()) {
            const k = bareName(path.posix.basename(rel)).toLowerCase();
            if (!byName.has(k)) byName.set(k, []);
            byName.get(k).push(rel);
        }
        const out = [];
        const seen = new Set();
        const walk = (v, depth) => {
            if (typeof v === 'string' && /^\s*[[{]/.test(v) && depth < 6) {
                try { walk(JSON.parse(v), depth + 1); } catch { /* не JSON — обычная строка */ }
            } else if (Array.isArray(v)) {
                if (v.length >= 2 && v.length <= LISTED_MAX && v.every((x) => typeof x === 'string')) {
                    const names = [...new Set(v.map((x) => bareName(path.posix.basename(x.trim())).toLowerCase()).filter(Boolean))];
                    // Папка, где есть все имена списка
                    const dirs = names.map((n) => new Set((byName.get(n) || []).map((r) => path.posix.dirname(r))));
                    const dir = names.length >= 2 ? [...dirs[0]].find((d) => dirs.every((x) => x.has(d))) : null;
                    if (dir) {
                        const rels = names.map((n) => byName.get(n).find((r) => path.posix.dirname(r) === dir));
                        const key = rels.join('|');
                        if (!seen.has(key)) { seen.add(key); out.push(new Set(rels)); }
                    }
                } else for (const x of v) walk(x, depth + 1);
            } else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x, depth + 1);
        };
        for (const pl of plugins) if (pl && pl.status === true) walk(pl.parameters, 0);
        return out;
    }

    // Drill_up (drillFrames.plan): списки кадров, цепочки узлов, последовательности и картинки диалога — по записям plugins.js при
    // любом порядке ключей. Нет плагинов Drill — null
    async drillPlan(root, entries) {
        let plugins;
        try { plugins = pluginEntries(await readGameText(root, path.join(root, 'js', 'plugins.js'))); } catch { return null; }
        if (!plugins) return null;
        const rels = [...entries].filter(([rel, e]) => !e.video && e.w > 0 && e.h > 0 && rel.startsWith('img/')).map(([rel]) => rel);
        return drillFrames.plan(root, plugins, rels);
    }

    // Бюсты, которые кладёт плагин стоячих картинок (LL_StandingPicture: «imageName»: «拓郎/早川拓郎 通常»): имена картинок
    // (путь внутри img/pictures без расширения, нижний регистр) из параметров включённых плагинов портретов. Плагины галереи
    // и воспоминаний перечисляют как раз CG — их не берём. Параметры бывают JSON внутри JSON
    async standingPics(root) {
        let plugins;
        try {
            const text = await readGameText(root, path.join(root, 'js', 'plugins.js'));
            plugins = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1));
        } catch { return new Set(); }
        const out = new Set();
        // key — ключ параметра, под которым лежит строка (у элементов списка — ключ списка)
        const walk = (v, depth, key) => {
            if (typeof v === 'string') {
                if (/^\s*[[{]/.test(v) && depth < 6) {
                    try { walk(JSON.parse(v), depth + 1, key); return; } catch { /* не JSON — обычная строка */ }
                }
                if (!STANDING_KEY.test(key) || /^\s*(?:-?[\d.]+|true|false)\s*$/i.test(v)) return;
                const name = v.trim().replace(/^(?:img\/)?pictures\//i, '').replace(IMAGE, '').toLowerCase();
                if (name) out.add(name);
            } else if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1, key); } else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, depth + 1, k);
        };
        for (const pl of Array.isArray(plugins) ? plugins : []) {
            if (!pl || pl.status !== true || typeof pl.name !== 'string') continue;
            if (STANDING_PLUGIN.test(pl.name) && !STANDING_BATTLE.test(pl.name) && !galleryPlugin(pl.name)) walk(pl.parameters, 0, '');
        }
        return out;
    }

    // Размер экрана игры: System.json (MZ), параметры плагина (MV: «Community_Basic», «YEP_CoreEngine»…), и по самим
    // картинкам — если почти все большие картинки одного размера той же пропорции, но крупнее (Clockwork Vale 2: везде
    // записано 816×624, а CG — 1020×778; игру растягивает другой плагин), экран — этот размер
    // note — куда отдать то, что экран знает о себе: основа (запись игры) и область интерфейса (uiAreaWidth): CG у таких игр
    // бывают вровень с любой из них (altScreens)
    async screenFor(root, entries, sources = [], note = null) {
        const system = await this.system(root);
        let base = system.advanced ? screenOf(system) : null;
        if (note && system.advanced) {
            const w = Number(system.advanced.uiAreaWidth), h = Number(system.advanced.uiAreaHeight);
            if (w >= 320 && h >= 240) note.ui = { w, h };
        }
        let explicit = !!base;
        try {
            // Только включённые плагины: у выключенного свой «screenWidth» не действует. Из нескольких — последний: плагины
            // грузятся по порядку, и каждый перезаписывает размер (Стеклянный сад: YEP_CoreEngine 816×624, ниже Community_Basic 1280×720)
            // Записи — как данные (pluginEntries): ширина и высота в параметрах в любом порядке (Drill_up пишет ключи по алфавиту,
            // «screenHeight» раньше «screenWidth»). Не разобрался файл — прежний поиск текстом
            const text = await fsp.readFile(path.join(root, 'js', 'plugins.js'), 'utf8');
            const list = pluginEntries(text);
            const SIDE_W = /^(?:screenWidth|ScreenWidth|screen_width|Screen Width|画面の幅|画面幅|屏幕宽度|螢幕寬度)$/, SIDE_H = /^(?:screenHeight|ScreenHeight|screen_height|Screen Height|画面の高さ|画面高さ|屏幕高度|螢幕高度)$/;
            const side = (params, re) => { const k = Object.keys(params).find((x) => re.test(x)); return k && /^\d{3,4}$/.test(String(params[k]).trim()) ? Number(params[k]) : null; };
            // Размер бывает и вложенным параметром — структурой или JSON в строке, которую можно выключить отдельно от плагина
            // (DKTools: «Screen Resolution»: {"Enabled":"true","Width":"1280","Height":"720"}). В списки не заходим: там размеры на выбор.
            // Просто «Size» — размер чего угодно (окна, миниатюры), его не берём
            const nested = (params) => {
                for (const [k, v] of Object.entries(params)) {
                    if (!/^(?:(?:screen|game)[ _]?(?:resolution|size)|resolution|画面サイズ|解像度|分辨率)$/i.test(k)) continue;
                    let x = v;
                    if (typeof x === 'string' && /^\s*\{/.test(x)) { try { x = JSON.parse(x); } catch { continue; } }
                    if (!x || typeof x !== 'object' || Array.isArray(x) || /^false$/i.test(String(x.Enabled ?? x.enabled ?? 'true'))) continue;
                    const w = side(x, /^width$/i), h = side(x, /^height$/i);
                    if (w && h) return [null, w, h];
                }
                return null;
            };
            let m = null;
            if (list) {
                for (const p of list) {
                    if (p.status !== true || !p.parameters || typeof p.parameters !== 'object') continue;
                    const w = side(p.parameters, SIDE_W), h = side(p.parameters, SIDE_H);
                    m = (w && h ? [null, w, h] : nested(p.parameters)) || m;
                }
            } else {
                const t = text.split(/\{\s*"name"\s*:/).filter((part) => /"status"\s*:\s*true/.test(part)).join('\n');
                m = [...t.matchAll(/"(?:screenWidth|ScreenWidth|screen_width|Screen Width|画面の幅|画面幅)"\s*:\s*"(\d{3,4})"[^}]*?"(?:screenHeight|ScreenHeight|screen_height|Screen Height|画面の高さ|画面高さ)"\s*:\s*"(\d{3,4})"/g)].pop();
            }
            if (m) { base = { w: Number(m[1]), h: Number(m[2]) }; explicit = true; }
        } catch { /* без плагинов */ }
        base = base || { w: 816, h: 624 };
        if (note) note.base = base;
        const sizes = new Map();
        let big = 0;
        for (const [rel, e] of entries) {
            if (!rel.startsWith('img/pictures/') || e.video || e.w < base.w * 0.9 || e.h < base.h * 0.9) continue;
            big++;
            const k = `${e.w}x${e.h}`;
            sizes.set(k, (sizes.get(k) || 0) + 1);
        }
        // Только если игра показывает картинки в натуральную величину: «123» выводит свои 2800×2100 в масштабе 30 %,
        // Seven Keys 3 — 2400×1350 в 66 %: экран у них обычный
        const top = [...sizes].sort((a, b) => b[1] - a[1])[0];
        // Масштаб считаем только у показов картинок того самого размера: фоны и портреты в 100 % не должны перебить
        // CG 2560×1920, которые игра кладёт на экран 1280×960 в 50 %
        const sizeByName = new Map();
        for (const [rel, e] of entries) if (rel.startsWith('img/pictures/') && !e.video) sizeByName.set(rel.slice(13).replace(/\.[^./]+$/, '').toLowerCase(), `${e.w}x${e.h}`);
        const zooms = new Map(), zoomsAll = new Map();
        for (const src of sources) for (const c of src.list || []) {
            if (!c || c.code !== 231) continue;
            const z = Number(c.parameters?.[6]) || 100;
            zoomsAll.set(z, (zoomsAll.get(z) || 0) + 1);
            if (top && sizeByName.get(String(c.parameters?.[1] ?? '').replace(/\\/g, '/').toLowerCase()) !== top[0]) continue;
            zooms.set(z, (zooms.get(z) || 0) + 1);
        }
        // Показов картинок нужного размера команда не нашла (их кладёт скрипт или плагин, в имени стоит \v[n]) — судим по
        // всем показам, как раньше: без этого масштаба не видно, и экран растянулся бы по любой игре с крупными CG в 30 %
        const zoom = [...(zooms.size ? zooms : zoomsAll)].sort((a, b) => b[1] - a[1])[0];
        if (top && top[1] >= Math.max(10, big * 0.3) && (!zoom || zoom[0] === 100)) {
            const [w, h] = top[0].split('x').map(Number);
            // Картинка больше записанного экрана на пару точек (817×624 при 816×624, 1160×870 при 1152×864) — запас художника, а не
            // другой экран: с ним не совпало бы место слоёв и пропала бы комната под фигурой
            if (w <= SCREEN_NEAR * base.w && h <= SCREEN_NEAR * base.h) return base;
            // Запас побольше (1000×750 при 816×624): игра ставит такие картинки со сдвигом влево-вверх, и записанный экран они
            // закрывают целиком. На экране размером с картинку такой сдвиг оставил бы пустую полосу — верим записанному
            if (explicit) {
                let over = 0, flush = 0;
                for (const src of sources) for (const c of src.list || []) {
                    const p = c && c.code === 231 ? c.parameters || [] : null;
                    if (!p || p[3] || (Number(p[6]) || 100) !== 100 || sizeByName.get(String(p[1] ?? '').replace(/\\/g, '/').toLowerCase()) !== top[0]) continue;
                    const x = (Number(p[4]) || 0) - (p[2] === 1 ? w / 2 : 0), y = (Number(p[5]) || 0) - (p[2] === 1 ? h / 2 : 0);
                    if ((x < 0 || y < 0) && x <= 0 && y <= 0 && x + w >= base.w && y + h >= base.h) over++; else flush++;
                }
                if (over > flush) return base;
            }
            // Той же формы — экран растянут; другой формы — только если размер нигде явно не записан (Ashen Crown:
            // в настройках MV стоит 816×624 по умолчанию, а все CG 1440×900 и показываются в 100 %)
            if (w > base.w && h >= base.h && (!explicit || Math.abs(w / h - base.w / base.h) < 0.04 * (base.w / base.h))) return { w, h };
        }
        return base;
    }

    // true — оглавление игры особого вида собрано по старым правилам. Корень игры ищем один раз на открытие (память cached)
    async kindStale(id, index) {
        try {
            if (index.codeCg && index.codeCg !== galleryCodeCg.CODE_CG_VERSION) return true;
            // Границы клипов (clips) пишет только сборка с отметкой clipCuts: старое оглавление с анимациями событий соберём заново
            // один раз. Без таких анимаций границ нет, пересобирать нечего (спрайты карты «…#sprite» — одна анимация на альбом, и с ними тоже)
            if (index.clipCuts !== CLIP_CUTS && (index.albums || []).some((a) => a.anim && String(a.key).startsWith('scenes/') && !/#(?:loop|sprite\d*)$/.test(String(a.key)))) return true;
            if (this.buildHost && index.scripts && index.scenesBuild !== SCENES_BUILD) return true;
            if (this.buildHost && index.rulesBuild !== RULES_BUILD) return true;
            if (index.packed) return false;
            const root = await this.contentRoot(id);
            return !!root && !!(await packedData(root));
        } catch { return false; }
    }

    async indexHead(id) {
        const fh = await fsp.open(this.indexPath(id), 'r');
        try {
            const buf = Buffer.alloc(256);
            const { bytesRead } = await fh.read(buf, 0, 256, 0);
            return buf.toString('utf8', 0, bytesRead);
        } finally { await fh.close(); }
    }

    // Только отметка сборки оглавления (лента сверяет с ней пары картинок сайтов): { builtAt } или null, если оглавления нет или оно
    // прежнего вида. Файл разбираем, только когда он изменился, — а не оглавление целиком на каждый вопрос про игру.
    // filesAt (версия файлов, filesEpoch) — в ответе, только если оглавление её знает
    async builtAtOf(id) {
        const st = await fsp.stat(this.indexPath(id)).catch(() => null);
        if (!st) { this.builtMemo.delete(id); return null; }
        const hit = this.builtMemo.get(id);
        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.value;
        let value = null;
        try {
            // Оглавление записано как {"v":42,"builtAt":…,"filesAt":…,…}: отметка — в первых байтах, а файл бывает в мегабайты.
            // Читаем начало; не совпало по виду — разбираем файл целиком, как раньше
            const head = await this.indexHead(id);
            const m = /^\{"v":(\d+),"builtAt":(-?\d+(?:\.\d+)?)(?:,"filesAt":(\d+))?[,}]/.exec(head);
            if (m) { if (Number(m[1]) === INDEX_VERSION) value = builtOf({ builtAt: Number(m[2]), filesAt: m[3] && Number(m[3]) }); }
            else {
                const index = JSON.parse(await fsp.readFile(this.indexPath(id), 'utf8'));
                if (index.v === INDEX_VERSION) value = builtOf(index);
            }
        } catch { /* не читается — как «нет» */ }
        this.builtMemo.set(id, { mtimeMs: st.mtimeMs, size: st.size, value });
        return value;
    }

    // Оглавление «мягко» устарело (отметка пересборки, ffprobe не ответил, данные под другим расширением): галерея по нему рабочая,
    // только без новых деталей. Отдаём его сразу, а пересборку ставим в фоновую очередь (refresh) — так после выкладки с новой отметкой
    // галереи не пропадают из ленты и не отвечают «собирается» минуту, пока все игры строятся заново
    async isStale(id) {
        if (!(await this.cached(id))) return false;
        return !!this.memo.get(id)?.stale;
    }

    async cached(id) {
        if (this.memo.has(id)) return this.memo.get(id).index;
        let index;
        // Время файла — до чтения: оглавление, записанное между ними, даст прежний ключ и перечитается при следующем builtAtOf
        const st = await fsp.stat(this.indexPath(id)).catch(() => null);
        let text;
        try { text = await fsp.readFile(this.indexPath(id), 'utf8'); index = JSON.parse(text); } catch { return null; }
        // Отметку сборки отдаём builtAtOf без второго разбора того же файла (лента спрашивает её по каждой игре)
        if (st && index.v === INDEX_VERSION) this.builtMemo.set(id, { mtimeMs: st.mtimeMs, size: st.size, value: builtOf(index) });
        // Оглавление прежнего вида (до разделов «CG» и «Фоны») — строим заново: прежнее читать нельзя
        if (index.v !== INDEX_VERSION) return null;
        // Собранное, когда ffprobe не ответил, — через час; игры особого вида — без смены INDEX_VERSION (она перестроила бы все галереи):
        // данные под другим расширением, а оглавление собрано до того, как их читали (нет index.packed); система CG из кода другой
        // версии. Память и замеры остаются (forget их бы стёр). У остальных игр отметок нет и проверка ничего не находит
        // Последняя сборка вышла со сбоем (galleryHealth.js) — в свой срок, а до него и другие отметки не торопят: собралось бы то же
        const again = await this.readJson(this.retryPath(id));
        const stale = again ? again.rules !== RULES || !galleryHealth.waits(again)
            : !!(index.retryAt && Date.now() > index.retryAt) || await this.kindStale(id, index);
        if (again && !stale) this.retryLater(id, again.next);
        // Подсказка со стороны — по этой же сборке оглавления: после пересборки альбомы могли стать другими
        try {
            const cloud = JSON.parse(await fsp.readFile(this.cloudPath(id), 'utf8'));
            const promote = new Set(cloud.built === index.builtAt && Array.isArray(cloud.promote) ? cloud.promote : []);
            const parts = [];
            for (const a of index.albums) {
                if (!promote.has(a.key) || !CLOUD_PROMOTE.has(a.kind)) continue;
                // Анимация считается в «анимациях» при любом виде (сборка, counts) — там и остаётся
                if (!a.anim) {
                    index.counts[a.kind] -= a.files.length;
                    if (!index.counts[a.kind]) delete index.counts[a.kind];
                    index.counts.cg = (index.counts.cg || 0) + a.files.length;
                }
                a.kind = 'cg';
                a.cloud = true;
                if (a.key.endsWith('#parts')) parts.push(a);
            }
            // «X#parts» — детали сцены «X», которые сборка отделила в «Слои»: признанные CG, они — та же сцена, что и альбом «X»
            // (или «X» без номера в конце: «sc 1#parts» — «sc») рядом, а не вторая плитка с внутренним ключом вместо названия.
            // Сливаем после того, как признаны все: «X» мог быть признан позже своих деталей
            const merged = new Set();
            for (const a of parts) {
                const base = a.key.slice(0, -'#parts'.length);
                // Сначала «X» как есть: «ev10#parts» — к «ev10», а не к «ev», стоящему в списке раньше
                const hostOf = (key) => index.albums.find((x) => x !== a && x.key === key && x.kind === 'cg' && !x.anim && !x.panel);
                const host = hostOf(base) || hostOf(base.replace(/[\s_\-.]*\d+$/, ''));
                if (!host) continue;
                // Детали — в конец: порядок кадров у альбома события — порядок самого события, по имени его не переставляем
                const have = new Set(host.files);
                host.files = [...host.files, ...a.files.filter((f) => !have.has(f))];
                merged.add(a);
            }
            if (merged.size) index.albums = index.albums.filter((x) => !merged.has(x));
        } catch { /* сверки нет — как есть */ }
        const spine = new Set(Array.isArray(index.spineFiles) ? index.spineFiles : []);
        // Файлы моделей Live2D: путь как на диске → он же, и по нижнему регистру (игра ссылается на текстуру с другим регистром)
        const live2d = { exact: new Set(), lower: new Map() };
        for (const f of Array.isArray(index.live2dFiles) ? index.live2dFiles : []) { live2d.exact.add(f); if (!live2d.lower.has(f.toLowerCase())) live2d.lower.set(f.toLowerCase(), f); }
        this.memo.set(id, { index, bytes: text.length, stale, spine, live2d, files: new Set(indexFiles(index)) });
        if (stale) this.refresh(id);
        return index;
    }

    // Кадр другого вида героини (sceneLooks.js) → кадр основного вида на том же месте сцены: сам он в альбомах не лежит и разметчик его не
    // видел, а место в сцене и теги у них общие. Не кадр вида — он сам
    async plainFrame(id, file) {
        const looks = (await this.cached(id))?.looks;
        if (!looks) return file;
        const memo = this.memo.get(id);
        if (memo && !memo.plain) memo.plain = new Map(looks.files.flatMap((f, i) => (looks.of[i] >= 0 && looks.of[i] !== i ? [[f, looks.files[looks.of[i]]]] : [])));
        return memo?.plain.get(file) || file;
    }

    // Срок повтора неудачной сборки: оглавление перечитается, окажется устаревшим и встанет в общую очередь пересборки (refresh — по
    // одной игре, когда людей нет). После перезапуска срок ставит cached: подготовка читает оглавления всех игр
    retryLater(id, at) {
        clearTimeout(this.retryTimers.get(id));
        const wake = () => { this.retryTimers.delete(id); this.memo.delete(id); this.cached(id).catch(() => {}); };
        this.retryTimers.set(id, setTimeout(wake, Math.max(0, at - Date.now()) + 1000).unref());
    }

    // Обложки плиток Spine и Live2D (PUT/GET /api/gallery/:id/rig-cover): кадр присылает браузер, снявший его при первом
    // просмотре. Лежат в _media (не в папке игры) по хэшу ключа альбома и переживают пересборку оглавления
    rigCoverFile(id, key) { return path.join(this.mediaDir, id, 'rig-covers', `${crypto.createHash('sha1').update(key).digest('hex').slice(0, 20)}.jpg`); }
    async rigAlbum(id, key) {
        const index = key && await this.cached(id);
        return index && index.albums.find((a) => a.key === key && (a.spine || a.live2d)) || null;
    }
    // 'bad-key' — такого набора в оглавлении нет; 'exists' — обложка уже есть (первая остаётся: два устройства не спорят).
    // Исключение — почти пустой кадр (чёрный JPEG 320x240 около 1 КБ, настоящий заметно больше): его заменяет более полный
    async rigCoverPut(id, key, jpeg) {
        if (!(await this.rigAlbum(id, key))) return 'bad-key';
        const file = this.rigCoverFile(id, key);
        const old = await fsp.stat(file).then((s) => s.size, () => -1);
        if (old >= 0 && !(old < 2048 && jpeg.length > old)) return 'exists';
        await fsp.mkdir(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`;
        await fsp.writeFile(tmp, jpeg);
        try {
            // Замена пустого — rename; нового — link: если другой запрос успел раньше, его файл не затираем
            if (old >= 0) await fsp.rename(tmp, file);
            else await fsp.link(tmp, file);
        } catch (e) { if (e.code !== 'EEXIST') throw e; } finally { await fsp.rm(tmp, { force: true }); }
        return 'ok';
    }
    async rigCover(id, key) {
        if (!(await this.rigAlbum(id, key))) return null;
        const file = this.rigCoverFile(id, key);
        return (await fsp.access(file).then(() => true, () => false)) ? file : null;
    }
    // Оглавление для ответа: у наборов с готовой обложкой — rigCover: true (не пробовать 404 на каждую плитку).
    // Оглавление в памяти общее, поэтому копируем только отмеченные альбомы
    async withRigCovers(id, index) {
        if (!index.albums.some((a) => a.spine || a.live2d)) return index;
        const have = new Set(await fsp.readdir(path.join(this.mediaDir, id, 'rig-covers')).catch(() => []));
        if (!have.size) return index;
        return { ...index, albums: index.albums.map((a) => ((a.spine || a.live2d) && have.has(path.basename(this.rigCoverFile(id, a.key))) ? { ...a, rigCover: true } : a)) };
    }

    // Игру обновили, поставили патч или вернули прежнюю версию — оглавление устарело
    async forget(id) {
        this.forgotten.set(id, (this.forgotten.get(id) || 0) + 1);
        // Сборка в своём процессе считает про старые файлы игры: убрать её, и пауза после сбоя тоже про старое
        this.buildHost?.cancel(id);
        this.buildFails.delete(id);
        clearTimeout(this.retryTimers.get(id));
        this.retryTimers.delete(id);
        this.work.cancelGame(id);
        this.onForget?.(id);
        // Файлы игры сменились: браузеры должны взять их заново (новая версия файлов, filesEpoch). Первым делом: сборка, начатая
        // сразу после forget, не должна успеть прочитать прежнюю пометку
        await fsp.rm(this.filesPath(id), { force: true });
        const root = await this.contentRoot(id).catch(() => null);
        if (root) forgetGame(root);
        this.memo.delete(id);
        this.soundMemo.delete(id);
        this.langMemo.delete(id);
        this.castMemo.delete(id);
        this.sceneMemo?.delete(id);
        this.thumbMemo?.delete(id);
        for (const [k, m] of this.srcMemo) if (m.game === id) this.srcMemo.delete(k);
        this.tidied.delete(id);
        this.searchMemo?.delete(id);
        this.tagIndexMemo?.delete(id);
        await fsp.rm(this.indexPath(id), { force: true });
        await fsp.rm(this.scenesPath(id), { force: true });
        await fsp.rm(this.thumbsPath(id), { force: true });
        await fsp.rm(this.retryPath(id), { force: true });
        await fsp.rm(this.wasPath(id), { recursive: true, force: true });
        await fsp.rm(path.join(this.mediaDir, id, 'gallery'), { recursive: true, force: true });
        await fsp.rm(path.join(this.mediaDir, id, 'scenes'), { recursive: true, force: true });
        await fsp.rm(path.join(this.mediaDir, id, 'view'), { recursive: true, force: true });
        this.viewBytes?.delete(id);
        this.aheaded?.clear();
        await this.dropScripts(id);
        await fsp.rm(path.join(this.mediaDir, id, 'cells'), { recursive: true, force: true });
        // Полы из карт: игру обновили — карты и листы могли смениться (ключ пола помнит отметку данных, но старые файлы — мусор)
        await fsp.rm(this.floorDir(id), { recursive: true, force: true });
        if (root) mapFloor.forget(root);
        // Замеры прозрачности, ответы ffprobe и распознавания — по пути и размеру: патч мог заменить файл на такой же
        // по размеру
        await fsp.rm(path.join(this.mediaDir, id, 'gallery-opaque.json'), { force: true });
        await fsp.rm(path.join(this.mediaDir, id, 'gallery-probe.json'), { force: true });
        await fsp.rm(path.join(this.mediaDir, id, 'gallery-hash.json'), { force: true });
        await fsp.rm(this.visionPath(id), { force: true });
        await fsp.rm(path.join(this.mediaDir, id, 'gallery-print.json'), { force: true });
        await fsp.rm(this.cloudPath(id), { force: true });
        await fsp.rm(path.join(this.mediaDir, id, 'gallery-pairs.json'), { force: true });
        await fsp.rm(this.nearPath(id), { force: true });
    }

    // Отпечатки картинок игры, чтобы сверить их с чужим набором: { путь: отпечаток }. Только размером от
    // 40 % экрана (мелочь интерфейса в наборы не входит), без роликов, движка и склеек — их слои и так здесь. Ответы
    // прошлой сверки — по пути и размеру файла: у Ironhold Keep 17 тысяч слоёв, это минуты
    async prints(id) {
        const index = await this.cached(id);
        const root = index && await this.contentRoot(id);
        if (!root) return null;
        const file = path.join(this.mediaDir, id, 'gallery-print.json');
        let known = {};
        try { known = JSON.parse(await fsp.readFile(file, 'utf8')) || {}; } catch { /* нет — посчитаем */ }
        const key = await mediaKey(root);
        const rels = [];
        for (const a of index.albums) {
            if (a.kind === 'engine' || a.kind === 'video' || a.w < index.screen.w * 0.4 || a.h < index.screen.h * 0.4) continue;
            for (const rel of a.files) if (!rel.startsWith(CG_PREFIX) && !VIDEO.test(rel)) rels.push(rel);
        }
        const out = {};
        const now = {};
        let fresh = false;
        await pool(rels, 3, async (rel) => {
            const st = await fsp.stat(path.join(root, rel)).catch(() => null);
            if (!st) return;
            const k = known[rel];
            const same = Array.isArray(k) && k[0] === st.size;
            if (!same) fresh = true;
            const h = same ? k[1] : await fsp.readFile(path.join(root, rel)).then((data) => imagePrint(decrypt(data, key)), () => null);
            if (h) { out[rel] = h; now[rel] = [st.size, h]; }
        });
        // Всё как в прошлый раз — файл не переписываем
        if (fresh || Object.keys(known).length !== Object.keys(now).length) {
            await fsp.mkdir(path.dirname(file), { recursive: true });
            await fsp.writeFile(file, JSON.stringify(now)).catch(() => {});
        }
        return out;
    }

    // Оглавление готово — оно (и прежнее, мягко устаревшее: пересобирается фоном, см. cached); строится — сколько сделано; нет — начать строить
    // retry — человек нажал «Повторить» после сбоя сборки: пауза снимается, если сбой был больше 30 с назад (одна новая попытка)
    async state(id, { retry = false } = {}) {
        const index = await this.cached(id);
        if (index) {
            // Человек открыл галерею: его кадры помощнику — впереди всей очереди
            this.prewarm(id, index, { first: true });
            if (index.scripts) this.sceneLangs(id, index).catch(() => {});
            if (index.scripts) this.cast(id, index).catch(() => {});
            // crypt — ключ картинок (тот же, что получает decrypt): в режиме «на устройстве» браузер расшифровывает файлы /raw сам.
            // Не в оглавлении: его меняет только обновление игры, а новое поле в оглавлении пересобрало бы все галереи
            // wv — версия для хранилища браузера (workVersion); builtAt остаётся версией для вкладок со старым фронтом
            return { state: 'ready', ...(await this.withRigCovers(id, index)), near: await this.nearOf(id, index), wv: this.workVersion(index), crypt: await this.cryptOf(id) };
        }
        // Сборка этой игры в своём процессе не удалась (память, время): окно спрашивает состояние раз в секунду, и без паузы каждый
        // опрос запускал бы новый процесс на гигабайт. Человек видит ошибку с «Повторить»
        if (this.buildHost && !this.building.has(id) && this.failWait(id) > 0) {
            if (retry && Date.now() - this.buildFails.get(id).at > RETRY_AFTER_MS) this.buildFails.delete(id);
            else throw Object.assign(new Error('gallery build failed'), { status: 503, reason: 'gallery-build-failed' });
        }
        const job = this.build(id);
        return { state: 'building', done: job.done, total: job.total };
    }

    async cryptOf(id) {
        const root = await this.contentRoot(id);
        return (root && await mediaKey(root).catch(() => '')) || '';
    }

    // Версия оглавления и ключ картинок без самого оглавления (GET /work): «Избранному», ленте и «Дальше похожим» — у них кадры
    // разных игр, а оглавление большой игры — мегабайт и прогрев. Галерея не собрана — null: сборку отсюда не начинаем
    async workKeys(id) {
        const index = await this.cached(id);
        return index ? { v: String(index.builtAt || ''), wv: this.workVersion(index), crypt: await this.cryptOf(id) } : null;
    }

    // Версия для хранилища браузера и адресов режима «на устройстве»: «<файлы>~<склейки>». Файлы — filesAt (не меняется, пока
    // не сменились файлы игры), склейки — отпечаток gallery-scenes.json и DRAW_REV. Раньше версией был builtAt, и любая пересборка
    // стирала у браузера всё, что он скачал (2–13 МБ на игру). У оглавления без этих полей — просто builtAt, как было
    workVersion(index) {
        const files = String(index.filesAt || index.builtAt || '');
        const draw = (index.scenesPrint || '') + DRAW_REV;
        return draw ? `${files}~${draw}` : files;
    }

    // Человек что-то спросил у сервера (мидлварь в server.js): фоновые сборки подождут тишины
    noteHuman() { this.lastHumanAt = Date.now(); }

    // Ждём, пока человек не спрашивал сервер humanQuietMs, но не дольше max (сборкам — refreshWaitMax, проходу копий — до конца прохода)
    async untilQuiet(max = this.refreshWaitMax) {
        const from = Date.now();
        for (;;) {
            const now = Date.now();
            const wait = this.humanQuietMs - (now - this.lastHumanAt);
            if (wait <= 0 || now - from >= max) return;
            await new Promise((resolve) => setTimeout(resolve, Math.min(wait, max - (now - from))).unref());
        }
    }

    // Место для сборки: одна за раз; из ждущих первым идёт человек (игра без оглавления, которую он открыл), потом фон.
    // Место свободно — вернуть сразу функцию «освободить» (не промис): сборка стартует в том же вызове, как и раньше, и
    // forget(), стоящий сразу следом, ещё успевает пометить её устаревшей (runBuild запоминает счёт forgotten при старте)
    takeBuild(urgent, job) {
        const give = () => { this.buildBusy = true; return () => this.freeBuild(); };
        if (!this.buildBusy) return give();
        return new Promise((resolve) => {
            const wake = () => resolve(give());
            (urgent ? this.buildUrgent : this.buildWaiters).push(wake);
            // Человек открыл игру, чья фоновая сборка уже стоит в очереди: она переезжает вперёд, к человеческим
            if (job && !urgent) job.promote = () => {
                const at = this.buildWaiters.indexOf(wake);
                if (at < 0) return;
                this.buildWaiters.splice(at, 1);
                this.buildUrgent.push(wake);
            };
        });
    }

    freeBuild() {
        this.buildBusy = false;
        const next = this.buildUrgent.shift() || this.buildWaiters.shift();
        if (next) next();
    }

    // Собрать оглавление. По умолчанию — для человека (открыл игру, которой нет оглавления): без ожидания тишины, но своей очереди
    // сборка не обходит. background — подготовка, пересборка, распознавание: место берёт после человека
    build(id, { background = false, needed = null } = {}) {
        if (this.building.has(id)) {
            const have = this.building.get(id);
            if (!background) have.promote?.();
            return have;
        }
        // Сборка в своём процессе недавно не удалась — пауза (state отвечает человеку ошибкой); место в очереди не занимаем
        if (this.buildHost && this.failWait(id) > 0) return { done: 0, total: 0, failed: true, promise: Promise.resolve(null) };
        // needed — условие исходной фоновой сборки: после вытеснения requeue повторяет её с тем же условием
        const job = { done: 0, total: 0, id, background, needed };
        job.promise = (async () => {
            let free = this.takeBuild(!background, job);
            // Человек открыл игру без оглавления, а место держит фоновая сборка в своём процессе: её не ждём, а прерываем
            if (typeof free !== 'function' && !background) this.preemptBackground();
            if (typeof free !== 'function') free = await free;   // await функции тоже отдаёт ход — поэтому только когда место занято
            const from = Date.now();
            this.buildCurrent = job;
            try { return await this.runJob(id, job); } finally {
                this.buildCurrent = null;
                free();
                this.builtLog.push({ id, from, to: Date.now() });
                if (this.builtLog.length > 20) this.builtLog.shift();
            }
        })()
            .catch((e) => console.error(`[Галерея] ${id}:`, e.message))
            .finally(() => { this.building.delete(id); if (job.preempted) this.requeue(id, job.needed); });
        this.building.set(id, job);
        return job;
    }

    // Сборка идёт в своём процессе (useBuildProcess) или в процессе API. Подмену runBuild в тестах очереди это не задевает
    runJob(id, job) { return this.buildHost ? this.runBuildChild(id, job) : this.runBuild(id, job); }

    // Включить сборку в своём процессе (server.js, только в настоящем запуске; в тестах и при GALLERY_BUILD_CHILD=0 — прежний путь)
    useBuildProcess(opts = {}) {
        const dirs = () => ({ gamesDir: this.gamesDir, mediaDir: this.mediaDir });
        this.buildHost = new BuildProcess({ dirs, ...opts });
        // Подсчёт ничьих картинок (galleryStale.js) — тем же кодом в таком же процессе: описания склеек большой игры — до 14 МБ JSON. Никто его не
        // ждёт: приоритет ниже, срок короче
        this.staleHost = new BuildProcess({ dirs, ...opts, op: 'stale', nice: 19, heapMb: 1024, maxMs: 10 * 60e3 });
        // Любой выход API, в том числе страховочный через 5 с в shutdown: процесс сборки не должен остаться сиротой
        if (!this.exitHook) { this.exitHook = () => { this.buildHost?.stop(); this.staleHost?.stop(); }; process.once('exit', this.exitHook); }
    }

    stopBuilds() {
        this.buildHost?.stop();
        this.staleHost?.stop();
        if (this.exitHook) { process.removeListener('exit', this.exitHook); this.exitHook = null; }
    }

    // gen — синхронно и первой строкой, как у runBuild. Вычисляет процесс сборки и кладёт `*.<pid>.next`; здесь — только commitIndex
    async runBuildChild(id, job) {
        const gen = this.forgotten.get(id) || 0;
        let m;
        job.running = true;
        try { m = await this.buildHost.build(id, job); } catch (e) {
            job.running = false;
            return this.buildFailed(id, e);
        }
        job.running = false;
        this.buildFails.delete(id);
        // Имена файлов — из pid, который знает хозяин, а не из сообщения процесса
        return this.commitIndex(id, gen, {
            scenes: m.scenes, floorKeys: m.floorKeys, visionPending: m.visionPending, tag: m.pid, files: filesOf(m.files),
            info: { builtAt: m.builtAt, counts: m.counts || {}, albums: m.albums, scripts: m.scripts || '' }, verdict: m.verdict,
            note: ` (отдельный процесс, память ${m.peakMb || 0} МБ)`,
        });
    }

    // Сколько ещё ждать до новой попытки после сбоя сборки в своём процессе (мс; 0 — можно)
    failWait(id) {
        const f = this.buildFails.get(id);
        if (!f) return 0;
        if (f.oom >= OOM_STOP) return Infinity;
        return Math.max(0, f.at + this.failBackoff[Math.min(f.n, this.failBackoff.length) - 1] - Date.now());
    }

    buildFailed(id, e) {
        // Отмена — не сбой: игру сменили (forget), сервер выключается или человек вытеснил фон; пауза не нужна
        if (e instanceof BuildError && e.kind === 'stopped') return null;
        // Не BuildError (fork бросил сразу, dirs() упал): тоже сбой — иначе тихо, без паузы, и окно пробует заново каждую секунду
        if (!(e instanceof BuildError)) e = new BuildError('crash', String(e?.message || e));
        const was = this.buildFails.get(id);
        const n = (was?.n || 0) + 1;
        this.buildFails.set(id, { n, at: Date.now(), kind: e.kind, oom: e.kind === 'oom' ? (was?.oom || 0) + 1 : 0 });
        const why = { oom: `не хватило памяти (${e.message}, предел ${this.buildHost.heapMb} МБ, GALLERY_BUILD_HEAP_MB)`, timeout: 'не уложилась во время', start: `не запустилась (${e.message})`, error: e.message, crash: `упала (${e.message})` }[e.kind] || e.message;
        const wait = this.failWait(id);
        const again = wait === Infinity ? `${OOM_STOP} раза подряд — сама больше не пробует до перезапуска сервера («Повторить» в галерее — можно)`
            : `снова не раньше чем через ${wait >= 3600e3 ? `${Math.round(wait / 3600e3)} ч` : `${Math.round(wait / 60e3)} мин`}`;
        console.warn(`[Галерея] ${id}: сборка не удалась — ${why} — ${again}`);
        return null;
    }

    // Фоновая сборка в своём процессе мешает человеку (он открыл игру без оглавления): убрать её, место освободится на 'exit'.
    // Работу вернёт requeue — позже, когда тихо
    preemptBackground() {
        const cur = this.buildCurrent;
        if (!this.buildHost || !cur || !cur.background || !cur.running || cur.preempted) return false;
        cur.preempted = true;
        this.buildHost.cancel(cur.id);
        return true;
    }

    requeue(id, needed = null) {
        // runRefresh ведёт эту игру сам: вернёт её в конец своей очереди
        if (this.refreshCurrent === id) { this.refreshAgain.add(id); return; }
        // Подготовка и прочий фон: та же сборка, когда людей нет, если она ещё нужна
        // Условие исходного вызова сохраняем: распознавание картинок строит заново и при свежем оглавлении
        this.buildQuiet(id, needed || (async () => !(await this.cached(id)) || await this.isStale(id))).catch(() => {});
    }

    // Фоновая сборка: сперва тишина, потом проверка, что она ещё нужна (пока ждали, человек мог открыть игру и собрать её сам)
    async buildQuiet(id, needed = async () => true) {
        await this.untilQuiet();
        if (!(await needed())) return;
        await this.build(id, { background: true, needed }).promise;
    }

    // Какие сборки идут или шли с момента since — для журнала остановок сервера
    busyNow(since = Date.now()) {
        const names = new Set(this.building.keys());
        for (const b of this.builtLog) if (b.to >= since) names.add(b.id);
        // Сборка в своём процессе API не держит: если сервер встал во время неё, причина не в ней
        return [...names].map((id) => `сборка ${id}${this.buildHost ? ' (свой процесс)' : ''}`);
    }

    // Мягко устаревшее оглавление: пересобрать фоном, по одному, когда людей нет; между играми пауза
    refresh(id) {
        if (this.building.has(id) || this.refreshCurrent === id || this.refreshQueue.includes(id)) return;
        this.refreshQueue.push(id);
        if (!this.refreshRunning) this.runRefresh();
    }

    async runRefresh() {
        this.refreshRunning = true;
        try {
            while (this.refreshQueue.length) {
                const id = this.refreshQueue.shift();
                this.refreshCurrent = id;
                await this.buildQuiet(id, () => this.isStale(id)).catch((e) => console.warn(`[Галерея] ${id}: пересборка: ${e.message}`));
                // Сборку вытеснил человек — игра встанет в конец очереди, это не неудача
                if (this.refreshAgain.delete(id)) { this.refreshQueue.push(id); this.refreshCurrent = null; continue; }
                // Не вышла (нет папки, ошибка сборки): игра остаётся устаревшей до выпадения из памяти или перезапуска — оставим след
                if (await this.isStale(id).catch(() => false)) {
                    console.warn(`[Галерея] ${id}: пересборка не обновила оглавление`);
                    // Процесс сборки не справился (диск полон, упал) — ещё раз после его паузы, пока пауз не прошло столько же
                    const wait = this.failWait(id);
                    if (wait > 0 && Number.isFinite(wait) && this.buildFails.get(id).n <= this.failBackoff.length) this.retryLater(id, Date.now() + wait);
                }
                this.refreshCurrent = null;
                if (this.refreshQueue.length) await new Promise((resolve) => setTimeout(resolve, this.refreshPauseMs).unref());
            }
        } finally { this.refreshRunning = false; this.refreshCurrent = null; }
    }

    // gen — первой строкой и синхронно: на этом держится takeBuild — forget(), вставший сразу за build(), ещё помечает сборку
    // устаревшей. Вычисление и запись разделены (2c): сборка в своём процессе (2d) вычисляет там, а пишет API
    async runBuild(id, job) {
        const gen = this.forgotten.get(id) || 0;
        try {
            const built = await this.computeIndex(id, job, { tag: process.pid });
            return await this.commitIndex(id, gen, { ...built, tag: process.pid });
        } catch (e) {
            // Диск полон и прочее: недописанное — прочь, прежняя галерея цела (в своём процессе то же делает galleryBuildProc.sweep)
            await this.dropStaged(id, process.pid).catch(() => {});
            throw e;
        }
    }

    // Только файлы: в процессе сборки нет базы, Redis и памяти API (опираться можно на диск игры, _media и свои модули).
    // Ничего из видимого людям не меняет: склейки лежат рядом как `.next`, полы и памяти ждут commitIndex.
    // Возвращает { index, scenes: 'new'|'none'|'keep', floorKeys, visionPending, verdict }: verdict — заменять ли прежнее оглавление
    // (galleryHealth.judge). Решает тот, кто считал: оба оглавления у него в памяти, а API разбирал бы мегабайты в своём потоке
    async computeIndex(id, job, { tag }) {
        const health = new galleryHealth.Health();
        const built = await trouble.watch(health, () => this.computeParts(id, job, { tag }, health));
        const { index } = built;
        const prev = await this.readJson(this.indexPath(id));
        const had = prev && prev.v === INDEX_VERSION && Array.isArray(prev.albums) ? prev : null;
        // Ни одной картинки, а галерея была: папка игры отвалилась — не «игра без картинок». Такое не принимаем и с десятой попытки:
        // сроков (LADDER) тут не заводим, иначе вернувшаяся через два дня папка застала бы пустую галерею, и навсегда
        if (had?.albums.length && !index.albums.length) throw new Error('папка игры пропала или пуста — остаётся прежняя галерея');
        const state = await this.readJson(this.retryPath(id));
        const verdict = galleryHealth.judge({ prev: had, index, sameData: !!had && await this.dataChanged(id) <= had.builtAt, fails: [...health.fails], state: state?.rules === RULES ? state : null, rules: RULES, rulesOf });
        const passport = { ...health.passport(), ...(verdict.less ? { less: verdict.less } : {}), ...(verdict.tries ? { tries: verdict.tries } : {}) };
        if (Object.keys(passport).length) index.health = passport;
        if (verdict.take && verdict.state) index.retryAt = verdict.state.next;
        return { ...built, verdict };
    }

    // Когда последний раз меняли данные игры (события, карты, список плагинов): в отпечатке набора файлов (filesEpoch) только картинки
    // и ролики, а сцен законно меньше и от правки событий. ctime — его не вернуть назад ни распаковкой, ни cp -p; сама папка — файл убрали
    async dataChanged(id) {
        const root = await this.contentRoot(id);
        if (!root) return 0;
        const dir = path.join(root, 'data');
        const files = [dir, path.join(root, 'js', 'plugins.js'), ...(await fsp.readdir(dir).catch(() => [])).map((n) => path.join(dir, n))];
        return (await Promise.all(files.map((f) => fsp.stat(f).then((st) => st.ctimeMs, () => 0)))).reduce((a, b) => Math.max(a, b), 0);
    }

    async computeParts(id, job, { tag }, health) {
        // Склейки: 'keep' — корня игры нет, прежний файл не трогаем; floorKeys — null, полы не чистим
        let sceneFile = 'keep';
        let floorKeys = null;
        // Набор файлов игры { print, extra, at } (filesEpoch): пометку пишет commitIndex. Корня нет — null, пометка прежняя
        let filesOut = null;
        // Начался следующий долгий этап: процесс сборки скажет, что жив (galleryBuildChild.js), — и таймеру на это нужен ход цикла событий
        const beat = () => { job.step = (job.step || 0) + 1; return new Promise((done) => { setTimeout(done, 0); }); };
        const root = await this.contentRoot(id);
        const index = { v: INDEX_VERSION, builtAt: Date.now(), clipCuts: CLIP_CUTS, scenesBuild: SCENES_BUILD, rulesBuild: RULES_BUILD, screen: { w: 816, h: 624 }, counts: {}, albums: [] };
        if (root) {
            index.screen = screenOf(await this.system(root));
            // Данные игры под другим расширением (Cobalt Reach, .lzpack): отметка, что оглавление собрано с их чтением.
            // Старое без отметки соберётся заново один раз (cached), остальные игры её не имеют
            const packed = await packedData(root).catch(() => '');
            if (packed) index.packed = packed;
            const files = [];
            // Папки моделей Spine и Live2D: их картинки — текстуры (руки, глаза, волосы вперемешку на одном листе), не CG
            const rigs = new Set();
            const walk = async (rel) => {
                for (const e of await trouble.readAgain(rel, () => fsp.readdir(path.join(root, rel), { withFileTypes: true })).catch(() => [])) {
                    const r = `${rel}/${e.name}`;
                    if (e.isDirectory()) {
                        if (rel === 'img' && ENGINE_DIRS.has(e.name.toLowerCase())) continue;
                        await walk(r);
                    } else if (e.isFile() && (IMAGE.test(e.name) || VIDEO.test(e.name))) files.push(r);
                    else if (e.isFile() && (rel === 'movies' || rel.startsWith('movies/'))) {
                        const kind = await sniffVideo(path.join(root, r));
                        if (kind) files.push(`${r}#.${kind}`);
                    }
                    // Не верхняя папка: случайный файл модели в img/pictures не делает текстурами все картинки
                    else if (e.isFile() && RIG.test(e.name) && rel.split('/').length >= 3) rigs.add(rel);
                }
            };
            await walk('img');
            // Ролики игры — в movies/ рядом с img/
            await walk('movies');
            // Ролик в двух форматах рядом («fog.mp4» и «fog.webm», так кладут для разных систем) — один раз: mp4 играет везде,
            // в том числе в Safari. Второй не в альбомах, но открывается (избранное)
            const twins = new Set();
            const videoStem = (rel) => `${path.posix.dirname(rel)}/${bareName(path.posix.basename(rel))}`.toLowerCase();
            const videoRank = (rel) => (/\.(?:mp4|m4v)$/i.test(rel) ? 0 : /\.webm$/i.test(rel) ? 1 : 2);
            const bestVideo = new Map();
            for (const rel of files) {
                if (!VIDEO.test(rel)) continue;
                const k = videoStem(rel);
                const had = bestVideo.get(k);
                if (!had) bestVideo.set(k, rel);
                else if (videoRank(rel) < videoRank(had)) { twins.add(had); bestVideo.set(k, rel); } else twins.add(rel);
            }
            if (twins.size) files.splice(0, files.length, ...files.filter((rel) => !twins.has(rel)));
            // Наборы Spine — отдельными альбомами-анимациями; их текстуры (части тела на листе) не картинки для галереи
            const spines = await findSpines(root);
            const spineFiles = new Set(spines.flatMap((x) => [x.atlas, x.skeleton, ...x.pages]));
            if (spineFiles.size) files.splice(0, files.length, ...files.filter((rel) => !spineFiles.has(rel)));
            // Модели Live2D — тоже отдельными альбомами-анимациями, листы их текстур (img/live2d лежит среди «Системных») — не картинки
            const live2d = await findLive2D(root).catch((e) => { trouble.note('модели Live2D', e); return []; });
            const live2dFiles = new Set(live2d.flatMap((x) => x.files));
            if (live2dFiles.size) files.splice(0, files.length, ...files.filter((rel) => !live2dFiles.has(rel)));
            job.total = files.length;
            // Сначала размеры всех файлов, потом разделы: размер экрана уточняем по самим картинкам (screenFor)
            // Порядок в оглавлении — как у файлов на диске, хоть читаем их по несколько сразу
            const entries = new Map(files.map((rel) => [rel, { w: 0, h: 0, size: 0 }]));
            let probeFailed = 0;
            // ffprobe — секунда на ролик (у Mirror Lake их 428): ответы прошлой сборки — по пути и размеру файла
            const probePath = path.join(path.dirname(this.indexPath(id)), 'gallery-probe.json');
            let probed = {};
            try { probed = JSON.parse(await fsp.readFile(probePath, 'utf8')) || {}; } catch { /* нет — спросим */ }
            const probedNow = {};
            // Ключ — для JPEG под именем PNG (imageSize): без него не видно, что внутри
            const imageKey = await mediaKey(root).catch(() => '');
            // Размер и время каждого файла — отпечаток набора файлов игры (filesEpoch): по нему браузер решает, брать ли их заново.
            // changed — самый поздний ctime: его не вернуть назад ни распаковкой, ни cp -p (filesEpoch без пометки)
            const stamps = new Map();
            let changed = 0;
            const stamp = (map, rel, st) => { map.set(rel, `${st.size}:${Math.floor(st.mtimeMs)}`); changed = Math.max(changed, st.ctimeMs); };
            const read = async (rel) => {
                const file = path.join(root, realFile(rel));
                try {
                    if (VIDEO.test(rel)) {
                        const st = await trouble.readAgain(rel, () => fsp.stat(file));
                        stamp(stamps, rel, st);
                        const k = probed[rel];
                        // Записи прошлых сборок из трёх полей — без размера кадра: пробуем заново (одна секунда на ролик)
                        const info = Array.isArray(k) && k.length === 5 && k[0] === st.size ? { duration: k[1], audio: k[2], w: k[3], h: k[4] } : await this.probe(file).catch(() => null);
                        if (!info) { probeFailed++; trouble.note(`ролик ${rel}`); }
                        else probedNow[rel] = [st.size, info.duration, info.audio, info.w || 0, info.h || 0];
                        entries.set(rel, { w: 0, h: 0, vw: info?.w || 0, vh: info?.h || 0, size: st.size, video: true, loop: isLoop(info), audio: !!info?.audio });
                    } else {
                        const [head, st] = await trouble.readAgain(rel, () => Promise.all([readHead(file), fsp.stat(file)]));
                        stamp(stamps, rel, st);
                        // Не PNG по началу — может быть JPEG: под .rpgmvp (подпись сложена с ключом) или с Exif длиннее начала
                        const dims = await imageSize(file, head, imageKey);
                        entries.set(rel, { ...(dims || { w: 0, h: 0 }), ...(dims?.jpeg ? { noAlpha: true } : {}), size: st.size, animated: isAnimated(head) });
                    }
                } catch (e) {
                    // Нечитаемый файл — в «Прочее»
                }
                job.done++;
            };
            // Заголовки — по 16 разом (у Juniper Hollow 25 000 картинок), ffprobe — по 3
            await pool(files.filter((rel) => !VIDEO.test(rel)), 16, read);
            await pool(files.filter((rel) => VIDEO.test(rel)), 3, read);
            // Ключ шифра — тоже в отпечатке: с другим ключом те же байты расшифруются в другое. Порядок — по пути, а не чтения
            const printOf = (map) => crypto.createHash('sha1').update(`${imageKey}\n${[...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([r, x]) => `${r}\t${x}`).join('\n')}`).digest('hex').slice(0, 16);
            // Враги и лица — отдельным отпечатком: в общем они сменили бы его у каждой игры, где они есть, и браузеры скачали бы её всю заново
            const extraStamps = new Map();
            const extras = await this.extraAlbums(root, imageKey, (rel, st) => stamp(extraStamps, rel, st)).catch((e) => { trouble.note('враги и лица', e); return []; });
            const prints = { print: printOf(stamps), extra: printOf(extraStamps) };
            filesOut = { ...prints, at: await this.filesEpoch(id, prints, index.builtAt, changed) };
            // Зашифрованная картинка рядом с рабочим .png того же имени — лишний двойник (так складывают переводные сборки,
            // бывают сотни пар): ключ у .rpgmvp бывает чужой, и он не расшифровывается — пустой кадр в альбоме. Берём .png
            const plainStem = new Set();
            for (const [rel, e] of entries) if (/\.png$/i.test(rel) && e.w > 0) plainStem.add(rel.replace(/\.png$/i, '').toLowerCase());
            const encTwins = files.filter((rel) => /\.(rpgmvp|png_)$/i.test(rel) && plainStem.has(rel.replace(/\.(rpgmvp|png_)$/i, '').toLowerCase()));
            if (encTwins.length) {
                const gone = new Set(encTwins);
                for (const rel of gone) entries.delete(rel);
                files.splice(0, files.length, ...files.filter((rel) => !gone.has(rel)));
            }
            // Папка роликов не прочиталась — ответы про них ещё пригодятся (так же с замерами прозрачности ниже)
            if (health.fails.size) for (const k of Object.keys(probed)) if (!(k in probedNow)) probedNow[k] = probed[k];
            if (Object.keys(probedNow).length) {
                await fsp.mkdir(path.dirname(probePath), { recursive: true });
                await writeAtomic(probePath, JSON.stringify(probedNow)).catch(() => {});
            } else await fsp.rm(probePath, { force: true });
            // События читаем один раз: и для размера экрана (масштаб картинок), и для сцен с альбомами
            // Список плагинов читает десяток модулей, и каждый без него молча обходится: не прочитался — узнаём здесь, один раз
            await readGameText(root, path.join(root, 'js', 'plugins.js')).catch(() => '');
            const loaded = await this.readSources(root, spines.length > 0 || live2d.length > 0).catch((e) => {
                trouble.note('события', e);
                console.warn(`[Галерея] ${id}: события не прочитались: ${e.message}`);
                return { ces: [], sources: [], advRefs: [] };
            });
            if (loaded.codeCg) index.codeCg = galleryCodeCg.CODE_CG_VERSION;
            const note = {};
            index.screen = await this.screenFor(root, entries, loaded.sources, note).catch(async () => screenOf(await this.system(root)));
            const screen = { ...index.screen, alt: altScreens(index.screen, note) };
            // Маленькая петля (108×72 на экране 1280×720: полоска значка, вспышка, курсор) — деталь интерфейса, а не сцена:
            // ни своей анимации, ни «#loop». Меряем по обеим сторонам или по площади — узкая длинная полоса тоже не сцена
            for (const e of entries.values()) {
                if (e.video && e.loop && e.vw && e.vh && ((e.vw * 4 < screen.w && e.vh * 4 < screen.h) || e.vw * e.vh < 0.05 * screen.w * screen.h)) { e.loop = false; e.hud = true; }
            }
            // Сколько картинки непрозрачно — только у тех, что иначе стали бы CG и умеют быть прозрачными. ffmpeg
            // на картинку — до секунды, а вариантов одной сцены бывает полторы сотни: меряем края альбома (и несколько
            // точек внутри большого), и если все по одну сторону порогов — остальным то же; разошлись — меряем каждую
            // Текстура модели — в её папке или во вложенной («model.4096/texture_00.png» у Live2D)
            const rigged = (rel) => { for (let d = path.posix.dirname(rel), k = 0; k < 3 && d.includes('/'); k++, d = path.posix.dirname(d)) if (rigs.has(d)) return true; return false; };
            const side = (e) => (e.opaque < OPAQUE_LAYER && e.cols < NARROW ? 0 : e.opaque < OPAQUE_BASE ? 1 : 2);
            // CG выше, чем шире, и CG не во весь экран по размеру — «персонаж», и в сцены такая картинка не попадала. Решение — на весь
            // альбом: серия не делится между «CG» и «Персонажами». Сразу видно по двум признакам: «CG» в имени и холст, который в той же
            // серии бывает и лежачим (620×876 и 876×620) — у персонажа холст один. Остальных рассудит замер (sceneAlbums, ниже): серию рядом
            // с такими сценами и на том же холсте — всегда, прочие — если под картинкой говорят, показывают её одно-три места и в папке нет набора портретов
            // одного размера (PORTRAIT_SET, его ниже собирает «#set»)
            const picUse = pictureUse(loaded.sources);
            const usedAt = (rel) => (rel.startsWith('img/pictures/') ? picUse.get(rel.slice('img/pictures/'.length).replace(IMAGE, '').toLowerCase()) : undefined);
            const sceneAlbums = [];
            {
                const sizeOf = (e) => `${e.w}x${e.h}`;
                const canvasAt = (rel, e) => `${path.posix.dirname(rel)}|${sizeOf(e)}`;
                const sizes = new Map();       // альбом → размеры всех его картинок, и полноэкранных
                const tall = new Map();
                const sets = new Map();        // папка и размер холста → альбомы портретов: три и больше — набор одного персонажа
                for (const [rel, e] of entries) {
                    if (!rel.startsWith('img/pictures/') || rigged(rel) || !e.w) continue;
                    const key = albumKey(rel);
                    if (!sizes.has(key)) sizes.set(key, new Set());
                    sizes.get(key).add(sizeOf(e));
                    if (classify(e, screen, rel) !== 'portrait') continue;
                    if (!tall.has(key)) tall.set(key, []);
                    tall.get(key).push([rel, e, usedAt(rel)]);
                    const at = canvasAt(rel, e);
                    (sets.get(at) || sets.set(at, new Set()).get(at)).add(key);
                }
                const cast = new Set([...sets].filter(([, keys]) => keys.size >= PORTRAIT_SET).map(([at]) => at.slice(0, at.lastIndexOf('|'))));
                const sceneSize = new Set();
                for (const [key, list] of tall) {
                    const names = list.map(([rel]) => rel.slice('img/pictures/'.length).replace(IMAGE, ''));
                    if (!list.some(([, , u]) => u) || names.some((n) => scenes.NOT_CG.test(n))) { tall.delete(key); continue; }
                    if (!names.every((n) => SCENE_NAME.test(n)) && !list.some(([, e]) => e.w !== e.h && sizes.get(key).has(`${e.h}x${e.w}`))) continue;
                    for (const [rel, e] of list) { e.scene = true; sceneSize.add(canvasAt(rel, e)); }
                    tall.delete(key);
                }
                for (const list of tall.values()) {
                    const same = list.some(([rel, e]) => sceneSize.has(canvasAt(rel, e)));
                    if (!same && (cast.has(path.posix.dirname(list[0][0])) || list.some(([, , u]) => u?.from.size > SCENE_PLACES) || !list.some(([, , u]) => u?.says))) continue;
                    for (const [, e] of list) e.scene = true;
                    // Одиночная фигура — чаще персонаж одной сцены: её берём, только если картинка сплошная
                    sceneAlbums.push({ list, one: !same && list.length < 2 });
                }
            }
            const byAlbum = new Map();
            for (const [rel, e] of entries) {
                // Фон по имени тоже меряем: прозрачный — не фон (героиня в рост «battle_…», дымка «Effect_…»)
                const kind = classify(e, screen, rel);
                if (!e.alpha || rigged(rel) || !(kind === 'cg' || (kind === 'backdrop' && !inBackdropDir(rel)))) continue;
                const key = albumKey(rel);
                if (!byAlbum.has(key)) byAlbum.set(key, []);
                byAlbum.get(key).push([rel, e]);
            }
            // Замеры прошлой сборки — по пути и размеру файла: пересборка (новая версия оглавления) не мерит заново
            const opaquePath = path.join(path.dirname(this.indexPath(id)), 'gallery-opaque.json');
            let known = {};
            try { known = JSON.parse(await fsp.readFile(opaquePath, 'utf8')) || {}; } catch { /* нет — меряем */ }
            const measured = {};
            const measure = async ([rel, e]) => {
                if (e.opaque !== undefined) return;
                const k = known[rel];
                // Запись прошлой сборки: [размер, доля, ширина] и с недавних пор рамка (без рамки — её домерим, только если
                // картинка окажется основой врезки, ниже)
                const fresh = Array.isArray(k) && k[0] === e.size && typeof k[1] === 'number' && typeof k[2] === 'number';
                const m = fresh ? { share: k[1], cols: k[2], ...(k.length >= 7 ? { box: k.slice(3, 7) } : {}) }
                    : await this.opaqueShare(path.join(root, rel), root).catch(() => ({ share: 1, cols: 1, failed: true }));
                e.opaque = m.share;
                e.cols = m.cols;
                if (m.box) e.box = m.box;
                e.cut = solidCutIn(m.share, m.box);
                if (m.failed) e.failed = true;
                // Сбой ffmpeg (таймаут под нагрузкой) не запоминаем: в следующую сборку — замерим ещё раз
                if (!m.failed) measured[rel] = [e.size, e.opaque, e.cols, ...(m.box || (fresh ? [] : [0, 0, 1, 1]))];
            };
            const queue = [...byAlbum.values()];
            job.total += queue.length;
            // Замеры — фоном и с низким приоритетом: по одному на свободное ядро, но не меньше двух и не больше четырёх
            const workers = Math.max(2, Math.min(4, os.cpus().length - 1));
            // Края, а в большом альбоме ещё шесть точек между ними (в одном имени бывают и CG, и прозрачные
            // эффекты, и фигуры в рост — у The Last Lighthouse 525 картинок «hr_01»)
            const edges = (n) => [...new Set([0, n - 1, ...(n > 8 ? [1, 2, 3, 4, 5, 6].map((k) => Math.round((k * (n - 1)) / 7)) : [])])];
            await Promise.all(Array.from({ length: workers }, async () => {
                for (let list; (list = queue.shift());) {
                    const picks = edges(list.length);
                    const probes = picks.map((k) => list[k]);
                    for (const item of probes) await measure(item);
                    const es = probes.map(([, e]) => e);
                    // Все одного вида — остальным осторожная смесь замеров: меньшая доля, большая ширина (вид от этого не
                    // меняется: все замеры по одну сторону порогов)
                    // Только тем, что по размеру файла среди замеренных: в одном имени бывают и плотные фоны, и мелкие детали
                    // на пустом холсте («C4_K2_01_back» и «C4_K2_10_C1_aha02» у Dragon Post Office) — деталь меряем сама
                    if (es.every((e) => side(e) === side(es[0]))) {
                        const mix = { opaque: Math.min(...es.map((e) => e.opaque)), cols: Math.max(...es.map((e) => e.cols)), cut: es.every((e) => e.cut) };
                        const lo = 0.8 * Math.min(...es.map((e) => e.size)), hi = 1.25 * Math.max(...es.map((e) => e.size));
                        for (const item of list) {
                            const e = item[1];
                            if (e.opaque !== undefined) continue;
                            if (e.size >= lo && e.size <= hi) Object.assign(e, mix); else await measure(item);
                        }
                    } else for (const item of list) await measure(item);
                    job.done++;
                }
            }));
            // Плоские рисунки (flatPng), которые по байтам стали бы слоем, — своими альбомами, не вперемешку с CG. В картинку
            // замер идёт, только если с ним она уже не слой (classify): слой остаётся без доли и рамки, как был, — по рамкам
            // слоёв ниже считаются обрезка врезок и портреты разговора. Мусор по тонам (junkTones) — тоже слой. Запоминаем замер
            // в любом случае: долю видимого и тона — после рамки. Края альбома остались слоями — остальные того же веса тоже,
            // без замера (как раньше); хоть один край не слой — меряем каждую: из них выйдут CG, и угадывать по краям не надо
            // И только те, что показывает событие: «Показать картинку» или showPicture в скрипте с именем строкой. Рамку меню
            // (img/Menu__layer у Ashgrove), дым ловушки и подложку врезки, которые кладёт плагин или код игры (Pinemoor:
            // «$picture.show($no, …)»), замер от плоской CG не отличит — они остаются слоями, как раньше. Папка меню целиком
            // интерфейсом не годится: у Ashen Crown в img/Menu__layer лежат и фигура с экрана статуса, и CG главного меню
            const shownByEvents = new Set();
            for (const list of [...loaded.sources.map((s) => s.list), ...(loaded.ces || []).map((c) => c?.list)]) {
                for (const c of Array.isArray(list) ? list : []) {
                    if (c?.code === 231 && typeof c.parameters?.[1] === 'string') shownByEvents.add(c.parameters[1].toLowerCase());
                    else if ((c?.code === 355 || c?.code === 655) && typeof c.parameters?.[0] === 'string') {
                        for (const m of c.parameters[0].matchAll(/showPicture\s*\(\s*[^,()]+,\s*(['"`])([^'"`]+)\1/g)) shownByEvents.add(m[2].toLowerCase());
                    }
                }
            }
            const eventShows = (rel) => rel.startsWith('img/pictures/') && shownByEvents.has(rel.slice('img/pictures/'.length).replace(IMAGE, '').toLowerCase());
            // Бюсты из параметров плагина стоячих картинок, которых события сами не показывают, — портреты: замер их не отличит
            // от CG (бюст во весь холст 2220×1248 у Amber Lane — то «CG», то «слой», смотря сколько в нём рисунка)
            const standing = await this.standingPics(root).catch(() => new Set());
            const bust = (rel) => standing.size > 0 && rel.startsWith('img/pictures/') && !eventShows(rel) && standing.has(rel.slice('img/pictures/'.length).replace(IMAGE, '').toLowerCase());
            // Врезка в рамке (solidCutIn), которую показывает событие, — картинка сцены, а не слой. Окна и плашки интерфейса, которые
            // кладёт плагин, события не показывают — слоями и остаются
            // Заплатка — тоже прямоугольник на пустом холсте, но лежит в альбоме рядом с полной CG (картинка 2 поверх картинки 1):
            // сама она не кадр, её место на CG. Врезка с картинкой во весь экран в одном альбоме — не врезка
            const fullAlbums = new Set();
            for (const [rel, e] of entries) if (e.opaque >= OPAQUE_BASE) fullAlbums.add(albumKey(rel));
            for (const [rel, e] of entries) {
                if (e.cut && e.opaque < OPAQUE_LAYER && eventShows(rel) && !fullAlbums.has(albumKey(rel)) && classify(e, screen, rel) === 'layer') e.framed = true;
            }
            // Узкая фигура на прозрачном холсте во весь экран — тоже картинка сцены, если в имени «CG» или это серия (две картинки и больше),
            // а показывают её одно-три места: говорящий персонаж стоит в десятках разговоров. Серию, которую событие крутит подряд,
            // считаем по самим событиям: анимацию вызывают отовсюду. Как и врезка, она основа кадра, только когда других картинок сцены нет (framed)
            {
                const series = new Map();
                for (const [rel, e] of entries) {
                    if (!rel.startsWith('img/pictures/')) continue;
                    const u = usedAt(rel), key = albumKey(rel);
                    if (u) (series.get(key) || series.set(key, []).get(key)).push([rel, e, u]);
                }
                for (const list of series.values()) {
                    const names = list.map(([rel]) => rel.slice('img/pictures/'.length).replace(IMAGE, ''));
                    const named = names.every((n) => SCENE_NAME.test(n));
                    if ((list.length < 2 && !named) || names.some((n) => scenes.NOT_CG.test(n) || CUTIN_NAME.test(n))) continue;
                    // Полная картинка того же альбома в том же событии — узкая фигура кладётся на неё, а не кадр сама по себе
                    const under = new Set(list.filter(([, e]) => e.opaque >= OPAQUE_BASE).flatMap(([, , u]) => [...u.by]));
                    const inRun = new Map();
                    for (const [, , u] of list) for (const id of u.runs) inRun.set(id, (inRun.get(id) || 0) + 1);
                    const run = [...inRun.values()].some((n) => n >= SCENE_SERIES);
                    if (!named && list.some(([, , u]) => (run ? u.by : u.from).size > SCENE_PLACES)) continue;
                    for (const [rel, e, u] of list) if (![...u.by].some((id) => under.has(id)) && e.opaque < OPAQUE_LAYER && e.cols >= NARROW_MIN && e.cols < NARROW && classify(e, screen, rel) === 'layer') e.framed = true;
                }
            }
            const byFlat = new Map();
            for (const [rel, e] of entries) {
                if (!flatPng(e) || rigged(rel) || !eventShows(rel) || classify(e, screen, rel) !== 'layer') continue;
                const key = albumKey(rel);
                if (!byFlat.has(key)) byFlat.set(key, []);
                byFlat.get(key).push([rel, e]);
            }
            const flatShare = async ([rel, e]) => {
                const k = known[rel];
                const m = Array.isArray(k) && k.length === 10 && k[0] === e.size && k.every((x) => typeof x === 'number')
                    ? { share: k[1], cols: k[2], box: k.slice(3, 7), visible: k[7], tones: k.slice(8) }
                    : await this.opaqueShare(path.join(root, rel), root).catch(() => null);
                // Сбой ffmpeg — остаётся слоем, как без замера, и в следующую сборку мерится снова
                if (!m || m.failed || typeof m.visible !== 'number' || !Array.isArray(m.tones)) return false;
                const got = { opaque: m.share, cols: m.cols, visible: m.visible, ...(m.box ? { box: m.box } : {}) };
                measured[rel] = [e.size, got.opaque, got.cols, ...(m.box || [0, 0, 1, 1]), got.visible, ...m.tones];
                // Сплошная без прозрачности закрывает экран всегда — замер видимого её не отличит от заставки: логотип, титры, обучение
                // на ровном фоне тоже лёгкие. Кадр сцены — от FLAT_OPAQUE_SPREAD разброса яркости (flatPng)
                if (classify({ ...e, ...got }, screen, rel) === 'layer' || junkTones(m.tones) || (e.noAlpha && !(m.tones[1] >= FLAT_OPAQUE_SPREAD))) return false;
                Object.assign(e, got);
                return true;
            };
            const flats = [...byFlat.values()];
            job.total += flats.length;
            await Promise.all(Array.from({ length: workers }, async () => {
                for (let list; (list = flats.shift());) {
                    const picks = edges(list.length);
                    let drawn = false;
                    for (const k of picks) if (await flatShare(list[k])) drawn = true;
                    const sizes = picks.map((k) => list[k][1].size);
                    const lo = 0.8 * Math.min(...sizes), hi = 1.25 * Math.max(...sizes);
                    for (const [i, item] of list.entries()) if (!picks.includes(i) && (drawn || item[1].size < lo || item[1].size > hi)) await flatShare(item);
                    job.done++;
                }
            }));
            // Картинки сцены без «CG» в имени — по замеру: своя сплошная картинка с фоном или тело почти во всю ширину холста. Остальные
            // альбомы — снова персонажи, и замер им не оставляем: он меняет судьбу картинки и в других правилах. Замер сорвался — тоже:
            // за сплошную картинку его здесь не считаем, следующая сборка измерит заново
            for (const { list, one } of sceneAlbums) {
                const seen = list.filter(([, e]) => e.opaque !== undefined || !e.alpha);
                const cg = list.every(([rel, e]) => !e.failed && classify(e, screen, rel) === 'cg');
                if (cg && seen.length && seen.every(([, e]) => !e.alpha || e.opaque >= OPAQUE_BASE)) continue;
                if (cg && !one && seen.every(([, e]) => e.opaque >= SCENE_SHARE && e.cols >= SCENE_COLS)) continue;
                for (const [, e] of list) { delete e.scene; delete e.opaque; delete e.cols; delete e.box; delete e.cut; delete e.visible; }
            }
            const albums = new Map();
            const kindOf = new Map();
            const sizeOfFile = new Map();
            const albumOf = new Map();
            // Имена, под которыми лежат неподвижные картинки: движущиеся (APNG, GIF, WebP) с тем же именем — своим
            // альбомом «#loop»: иначе одна APNG делает «Анимацией» весь альбом (SevenKeys3 — 573 неподвижных в «Анимациях»)
            const stillNames = new Set();
            for (const [rel, entry] of entries) if (!entry.video && !entry.animated) stillNames.add(albumKey(rel));
            // Видеопетля с тем же именем («movies/ending.webm» рядом с «movies/ending.apng») — свой ключ «#loop» занят:
            // картинкам другой, иначе плеер получил бы видео и APNG в одном альбоме
            const videoLoopNames = new Set();
            for (const [rel, entry] of entries) if (entry.video && entry.loop) videoLoopNames.add(albumKey(rel));
            const splitNames = new Set();
            // Бюсты-кандидаты: фигура ли это, решает рамка рисунка. Слои замера не имеют — меряем отдельно, не трогая запись файла
            // (доля и ширина изменили бы его вид); замер запоминаем в тех же записях, что и у CG. Не вышло — как раньше, портрет
            const bustFig = new Map();
            await pool([...entries].filter(([rel, e]) => e.alpha && !rigged(rel) && bust(rel) && ['cg', 'layer'].includes(classify(e, screen, rel))).slice(0, FIGURE_MEASURE), 3, async ([rel, e]) => {
                const k = known[rel];
                const fresh = Array.isArray(k) && k.length >= 7 && k[0] === e.size && k.slice(1, 7).every((x) => typeof x === 'number');
                const m = fresh ? { share: k[1], box: k.slice(3, 7) } : await this.opaqueShare(path.join(root, rel), root).catch(() => null);
                if (!m || m.failed || !Array.isArray(m.box)) return;
                if (!fresh) measured[rel] = [e.size, m.share, m.cols, ...m.box];
                bustFig.set(rel, m.box[3] - m.box[1] >= BUST_HEIGHT && m.share >= BUST_SHARE);
            });
            for (const [rel, entry] of entries) {
                let kind = rigged(rel) && !entry.video ? 'engine' : classify(entry, screen, rel);
                // Бюст — узкая фигура: широкий рисунок из параметров того же плагина (поза «Lorena_Down» лёжа, CG «lorena/rest»,
                // которые плагин кладёт вместо стоячей картинки) — сцена, а не портрет
                if ((kind === 'cg' || kind === 'layer') && bust(rel) && !(entry.cols > BUST_COLS) && bustFig.get(rel) !== false) kind = 'portrait';
                kindOf.set(rel, kind);
                // Петли и ролики-сцены из одной папки («movies/2.webm», «movies/3.webm» — один альбом по имени)
                // — разными альбомами: иначе альбом с одной сценой целиком ушёл бы в «Видео»
                const name = albumKey(rel);
                const moving = kind === 'animation' && !entry.video && stillNames.has(name);
                if (moving) splitNames.add(name);
                const key = name + (entry.video && entry.loop ? '#loop' : moving ? (videoLoopNames.has(name) ? '#img#loop' : '#loop') : '');
                sizeOfFile.set(rel, `${entry.w}x${entry.h}`);
                if (!albums.has(key)) albums.set(key, { key, kind, w: entry.w, h: entry.h, files: [] });
                const album = albums.get(key);
                album.files.push(rel);
                albumOf.set(rel, album);
                // Альбом — по самой «главной» картинке в нём: CG важнее персонажа, фона, слоя
                if (RANK[kind] > RANK[album.kind]) Object.assign(album, { kind, w: entry.w, h: entry.h });
            }
            // Папка позы: игра сама собирает героиню из деталей кодом (Ironhold Keep: «img/elena/desk_sitting» — 707
            // прозрачных деталей на холсте во весь экран, 59 поз), и правильную стопку, не исполняя игру, не собрать. По
            // имени такие детали рассыпались бы на тысячи альбомов (у Elena — 11 922), а плотные (тело) попадали бы в CG.
            // Папка, где деталей на весь экран — POSE_MIN и больше и почти все прозрачные, — один альбом «Слои»
            const poseDirs = [];
            const byDir = new Map();
            for (const [rel, e] of entries) {
                if (e.video) continue;
                const dir = path.posix.dirname(rel);
                if (!byDir.has(dir)) byDir.set(dir, []);
                byDir.get(dir).push(rel);
            }
            for (const [dir, rels] of byDir) {
                // Только вне img/pictures: оттуда картинки показывают события, и сцены из деталей там собираются склейками
                // («img/pictures/evcg/2» у Seven Keys); вне её детали ставит только код игры
                if (rels.length < POSE_MIN || /^img\/pictures(\/|$)/i.test(dir)) continue;
                const full = rels.filter((rel) => { const e = entries.get(rel); return e.w >= 0.95 * index.screen.w && e.h >= 0.95 * index.screen.h; });
                const clear = full.filter((rel) => kindOf.get(rel) === 'layer');
                if (full.length < 0.9 * rels.length || clear.length < 0.8 * rels.length) continue;
                const mine = new Set(rels);
                for (const [key, a] of [...albums]) if (a.files.every((f) => mine.has(f))) albums.delete(key);
                for (const a of albums.values()) a.files = a.files.filter((f) => !mine.has(f));
                for (const [key, a] of [...albums]) if (!a.files.length) albums.delete(key);
                const key = albums.has(dir) ? `${dir}#pose` : dir;
                const pose = { key, kind: 'layer', pose: true, w: index.screen.w, h: index.screen.h, files: rels };
                albums.set(key, pose);
                poseDirs.push({ dir, rels });
                for (const rel of rels) { kindOf.set(rel, 'layer'); albumOf.set(rel, pose); }
            }
            // Номер из четырёх цифр и больше — сцена и кадр («r0106» у Misty'Hill: сцена 01, кадр 06; по
            // имени все 122 были одним альбомом «r»): альбом от NUM_SPLIT картинок делим по номеру без двух последних
            // цифр. Раскадровка («CG0001…CG0300» — кадры подряд) остаётся целой
            for (const [key, a] of [...albums]) {
                if (a.files.length < NUM_SPLIT || a.kind === 'video' || a.kind === 'engine' || a.pose) continue;
                const parts = new Map();
                let ok = true;
                for (const rel of a.files) {
                    const m = /^(.*?)(\d{4,})([a-z]?)$/i.exec(path.posix.basename(rel).replace(IMAGE, ''));
                    if (!m) { ok = false; break; }
                    // «#loop» остаётся в конце ключа: по нему клиент и сборка узнают петлю
                    const sub = `${path.posix.dirname(rel)}/${m[1]}${m[2].slice(0, -2)}${key.endsWith('#loop') ? '#loop' : ''}`;
                    if (!parts.has(sub)) parts.set(sub, []);
                    parts.get(sub).push(rel);
                }
                if (!ok || parts.size < 2 || isFrameSequence(a.files, (f) => sizeOfFile.get(f) || `${entries.get(f)?.w}x${entries.get(f)?.h}`)) continue;
                albums.delete(key);
                for (const [sub, files] of parts) {
                    const top = files.map((f) => kindOf.get(f)).reduce((x, y) => (RANK[y] > RANK[x] ? y : x));
                    const e = entries.get(files.find((f) => kindOf.get(f) === top));
                    const part = { key: albums.has(sub) ? `${sub}#` : sub, kind: top, w: e.w, h: e.h, files };
                    albums.set(part.key, part);
                    for (const f of files) albumOf.set(f, part);
                }
            }
            // Огромный альбом по имени (больше BIG картинок: «hr_01» у The Last Lighthouse — 525, «hero01» у Hollow Spire —
            // 1876) — это не сцена, а целый набор: делим по следующей части имени («hr_01_owls53», «hero01_cutin»), пока
            // он большой и в частях выходит хотя бы по три картинки
            for (let round = 0; round < 2; round++) {
                for (const [key, a] of [...albums]) {
                    if (a.files.length <= BIG || a.kind === 'video' || a.kind === 'engine' || a.pose) continue;
                    const loopSfx = key.endsWith('#loop') ? '#loop' : '';
                    const stem = path.posix.basename(key).replace(/#loop$/, '');
                    const parts = new Map();
                    for (const rel of a.files) {
                        const name = bareName(path.posix.basename(rel));
                        const rest = name.startsWith(stem) ? name.slice(stem.length) : '';
                        const m = /^([_\-\s.@]+)([^_\-\s.@]+)[_\-\s.@]+\S/.exec(rest);
                        const sub = m ? `${key.slice(0, key.length - loopSfx.length)}${m[1]}${m[2]}${loopSfx}` : key;
                        if (!parts.has(sub)) parts.set(sub, []);
                        parts.get(sub).push(rel);
                    }
                    if (parts.size < 2 || a.files.length / parts.size < 3) continue;
                    albums.delete(key);
                    for (const [sub, files] of parts) {
                        const kinds = files.map((f) => kindOf.get(f));
                        const top = kinds.reduce((x, y) => (RANK[y] > RANK[x] ? y : x));
                        const e = entries.get(files.find((f) => kindOf.get(f) === top));
                        const part = { key: albums.has(sub) ? `${sub}#` : sub, kind: top, w: e.w, h: e.h, files };
                        albums.set(part.key, part);
                        for (const f of files) albumOf.set(f, part);
                    }
                }
            }
            // Огромный альбом, который по именам не поделился («Batch_files_42…507» у Agent Vega — 411 разных CG): делим
            // по рисунку. Файлы переименовывали по порядку, так что кадры одной сцены стоят рядом: режем ряд там, где
            // соседние картинки перестают быть похожими (отпечатки dHash, запоминаются в gallery-hash.json)
            const hashPath = path.join(path.dirname(this.indexPath(id)), 'gallery-hash.json');
            let hashKnown = null;
            const hashSeen = {};
            const collate = new Intl.Collator('en', { numeric: true });
            for (const [key, a] of [...albums]) {
                if (a.files.length <= BIG || !['cg', 'layer', 'other'].includes(a.kind) || a.pose || isFrameSequence(a.files, (f) => sizeOfFile.get(f))) continue;
                if (hashKnown === null) { try { hashKnown = JSON.parse(await fsp.readFile(hashPath, 'utf8')) || {}; } catch { hashKnown = {}; } }
                const files = [...a.files].sort(collate.compare);
                const at = new Map(files.map((f, i) => [f, i]));
                const hashes = [];
                await pool(files, Math.max(2, Math.min(4, os.cpus().length - 1)), async (rel) => {
                    const size = entries.get(rel)?.size || 0;
                    const k = hashKnown[rel];
                    const h = Array.isArray(k) && k[0] === size ? k[1] : await this.dhash(path.join(root, rel), root).catch(() => null);
                    if (h) hashSeen[rel] = [size, h];
                    hashes[at.get(rel)] = h;
                });
                const dist = (x, y) => { if (!x || !y) return 64; let v = BigInt(`0x${x}`) ^ BigInt(`0x${y}`), n = 0; while (v) { n += Number(v & 1n); v >>= 1n; } return n; };
                const runs = [[files[0]]];
                for (let i = 1; i < files.length; i++) {
                    const same = sizeOfFile.get(files[i]) === sizeOfFile.get(files[i - 1]) && dist(hashes[i], hashes[i - 1]) <= DHASH_NEAR;
                    if (same) runs[runs.length - 1].push(files[i]); else runs.push([files[i]]);
                }
                if (runs.length < 2 || runs.length > files.length * 0.9) continue;
                albums.delete(key);
                runs.forEach((list, n) => {
                    const top = list.map((f) => kindOf.get(f)).reduce((x, y) => (RANK[y] > RANK[x] ? y : x));
                    const e = entries.get(list.find((f) => kindOf.get(f) === top));
                    const part = { key: `${key}#${n + 1}`, kind: top, w: e.w, h: e.h, files: list };
                    albums.set(part.key, part);
                    for (const f of list) albumOf.set(f, part);
                });
            }
            if (hashKnown !== null) await writeAtomic(hashPath, JSON.stringify(hashSeen)).catch(() => {});
            // Папка — один набор. Портреты одного размера, разложенные по эмоциям («Sprites/Ysolde/Base/angry», «…/happy»: у
            // Rust Ford — 1084 альбома по одному кадру), — один альбом с именем папки. И папка слоёв сцены: файлы начинаются с
            // номера слоя («1-Mia-Base-1», «5-Mia-Face-2»), номеров четыре и больше, и есть и целые картинки, и слои
            // (Wren: на каждую сцену три-десять альбомов) — целые картинки папки вместе, слои — вторым альбомом. Склеить
            // слои в кадры без кода игры нельзя: какой слой с каким, выбирает он. Корень «img/pictures» — не набор
            // Ключ папки, а если он занят чужим альбомом (после того как ушли сливаемые), — запасной
            const mergeSet = (list, kind, want, spare) => {
                const first = list[0];
                const files = list.flatMap((a) => a.files);
                for (const a of list) albums.delete(a.key);
                const key = albums.has(want) ? spare : want;
                const set = { key, kind, w: first.w, h: first.h, files };
                albums.set(key, set);
                for (const f of files) albumOf.set(f, set);
            };
            const folders = new Map();
            for (const a of albums.values()) {
                if (a.pose || a.anim || a.key.includes('#') || !['portrait', 'cg', 'layer'].includes(a.kind)) continue;
                const dir = path.posix.dirname(a.key);
                if (dir === '.' || dir === 'img' || /^img\/pictures$/i.test(dir)) continue;
                if (!folders.has(dir)) folders.set(dir, []);
                folders.get(dir).push(a);
            }
            const lead = (f) => /^(\d+)-/.exec(path.posix.basename(f))?.[1];
            for (const [dir, list] of folders) {
                const portraits = list.filter((a) => a.kind === 'portrait' && a.files.every((f) => path.posix.dirname(f) === dir));
                const sizes = new Map();
                for (const a of portraits) { const k = `${a.w}x${a.h}`; if (!sizes.has(k)) sizes.set(k, []); sizes.get(k).push(a); }
                for (const same of sizes.values()) if (same.length >= PORTRAIT_SET) mergeSet(same, 'portrait', dir, `${dir}#set`);
                const files = list.flatMap((a) => (['cg', 'layer'].includes(a.kind) ? a.files.filter((f) => path.posix.dirname(f) === dir) : []));
                const cgs = list.filter((a) => a.kind === 'cg' && a.files.every((f) => path.posix.dirname(f) === dir && lead(f)));
                const layers = list.filter((a) => a.kind === 'layer' && a.files.every((f) => path.posix.dirname(f) === dir && lead(f)));
                if (new Set(files.map(lead).filter(Boolean)).size >= LAYER_NUMBERS && cgs.length && layers.length >= 3) {
                    // «0.png» в той же папке — пустой холст набора: альбом по номеру получает ключ самой папки
                    const zero = albums.get(dir);
                    if (zero && zero.kind === 'layer' && zero.files.every((f) => path.posix.dirname(f) === dir)) layers.push(zero);
                    // Слои первыми: они освобождают ключ папки («0.png»), и целые картинки занимают его
                    mergeSet(layers, 'layer', `${dir}#layers`, `${dir}#layers2`);
                    mergeSet(cgs, 'cg', dir, `${dir}#cg`);
                }
            }
            // Drill_up: списки кадров из параметров плагинов (drillFrames.js) — альбомы-анимации со своим темпом и порядком. Кадры-окна
            // сцены — CG и для сцен (picKind), и для альбома. Последовательности и картинки диалога — сценам (loaded.drill)
            const drill = await this.drillPlan(root, entries).catch((e) => { trouble.note('анимации Drill', e); console.warn(`[Галерея] ${id}: Drill не разобрался: ${e.message}`); return null; });
            if (drill) {
                for (const l of drill.lists) {
                    l.look = drillLook([...new Set(l.rels)], entries, kindOf, index.screen);
                    if (l.look?.kind === 'cg') for (const r of l.rels) kindOf.set(r, 'cg');
                }
                loaded.drill = drill;
            }
            // События: сцены из слоёв и группы картинок, которые показывает одно событие
            await beat();
            let built = { albums: [], frames: {}, groups: [], pics: new Map(), used: new Set(), shownRels: new Set(), stillRels: new Set(), vscenes: [], ascenes: [], wholeIds: new Set(), spineScenes: [], l2dScenes: [] };
            try {
                const partial = new Set([...entries].filter(([, e]) => e.opaque < OPAQUE_BASE).map(([rel]) => rel));
                built = await this.buildSceneAlbums(root, index.screen, kindOf, loaded, partial, entries, await this.audioOf(id), spines.map((x) => x.skeleton), live2d.map((x) => ({ model: x.model, name: x.name, via: x.via, tags: x.tags, def: x.def, motions: x.motions.map((m) => ({ name: m.name, group: m.group, i: m.i, base: m.base, mname: m.mname })), exps: x.exps.map((e) => e.name) })), { known, measured, vision: await this.visionRead(id).catch(() => ({})) }, note.base);
            } catch (e) {
                trouble.note('сцены из событий', e);
                console.warn(`[Галерея] ${id}: сцены из событий не собрались: ${e.message}`);
            }
            await beat();
            built.floors = built.floors || {};
            // Папки поз: из деталей по коду игры — «стоячая» заготовка в альбоме CG «папка#pose» (galleryPose.js).
            // Сами детали остаются в «Слоях». Нет объявлений в коде и слоёв по имени — заготовок нет, всё как было
            if (poseDirs.length) {
                try {
                    const code = await poses.pluginCode(root);
                    const declared = poses.readDeclared(code), freq = new Map();
                    for (const { dir, rels } of poseDirs) {
                        const stacks = poses.poseFrames(dir, rels.map((rel) => ({ rel, name: path.posix.basename(rel).replace(IMAGE, '') })), code, declared, freq);
                        if (!stacks.length) continue;
                        const key = [`${dir}#pose`, `${dir}#pose#cg`].find((k) => !albums.has(k) && !built.albums.some((x) => x.key === k));
                        const files = stacks.map(({ layers }) => { const h = cgHash(layers); built.frames[h] = layers; return `${CG_PREFIX}${h}`; });
                        built.albums.push({ key, kind: 'cg', w: index.screen.w, h: index.screen.h, files, cover: files[0], ordered: true });
                    }
                } catch (e) {
                    trouble.note('заготовки поз', e);
                    console.warn(`[Галерея] ${id}: заготовки поз не собрались: ${e.message}`);
                }
            }
            // Альбом события — сцена так, как её видит игрок: готовые картинки по порядку показа. Кадр из слоёв (основа,
            // лицо, одежда, эффекты — так собирают CG почти все игры) — склейкой «@cg/…»; целая картинка — файлом, если по
            // имени она ни с чем не сложилась («01», «02», … у Clockwork Vale 2). Общий фон или портрет, который показывают
            // многие события, остаётся в своём разделе. Одна и та же картинка — у одного события (см. «кому что достаётся»)
            const lower = (n) => String(n).toLowerCase();
            // В скольких событиях картинка на главной ветке: больше трёх — общий фон или портрет
            const usesOf = new Map();
            for (const [n, k] of built.uses || []) usesOf.set(lower(n), (usesOf.get(lower(n)) || 0) + k);
            const parts = new Set();       // слои поверх основы: сами по себе не CG
            const bases = new Set();       // основы склеек: они уже в альбоме события — со слоями поверх
            const byEvent = [];
            const wordy = new Set();       // события со словами или паузой в сценарии: их кадр — часть рассказа, а не заготовка
            const scripts = new Map();    // ключ альбома события → сценарий для плеера (картинки — файлами альбома)
            // Сцены-панели (galleryScenes.panelStack: стопки деталей без CG) — альбомом события, только если распознавание
            // уверенно видит сцену хоть в одном кадре; до ответа — ничего не меняем, а три кадра (начало, середина, конец)
            // откладываем ему на пробу (index.visionProbe). Портрет с лицом поверх так и останется в «Персонажах»
            const visionKnown = await this.visionRead(id);
            const probes = [];
            // Рамка непрозрачного у картинки: по ней видно, где на экране стоит фигура. Рамка с прошлой сборки (по пути и
            // размеру файла): панелей и их деталей сотни, ffmpeg на каждую — зря
            const measureBox = async (rel) => {
                const e = entries.get(rel);
                // И замер этой сборки: плоский рисунок, оставшийся слоем (flatShare), рамку уже знает
                const k = [measured[rel], known[rel]].find((x) => Array.isArray(x) && x.length >= 7 && x[0] === e.size);
                if (k) { e.box = k.slice(3, 7); measured[rel] = k; return; }
                const m = await this.opaqueShare(path.join(root, rel), root).catch(() => null);
                if (!m || m.failed || !m.box) return;
                e.box = m.box;
                measured[rel] = [e.size, e.opaque, e.cols, ...m.box];
            };
            const needsBox = (rel) => { const e = rel && entries.get(rel); return !!e && e.alpha && !e.box && !(e.opaque >= OPAQUE_BASE); };
            const canvasPic = (e) => e && e.w >= 0.95 * index.screen.w && e.h >= 0.95 * index.screen.h;
            // Где на экране стоят фигуры кадра панели (пикселы): основа вместе с деталями, эффект на весь экран окна не
            // задаёт. Фигуры — полосы по x, что не касаются друг друга (двое в разговоре: слева и справа). null — чего-то
            // не знаем (рамки нет, масштаб, кадр листа): тогда ничего не решаем
            const figures = (layers) => {
                const spans = [];
                let [y0, y1] = [Infinity, -Infinity];
                for (const [i, l] of layers.entries()) {
                    const le = entries.get(l.rel);
                    if (!le || l.cell || l.o || Number(l.zx ?? 100) !== 100 || Number(l.zy ?? 100) !== 100) return null;
                    const box = le.box || (le.alpha && !(le.opaque >= OPAQUE_BASE) ? null : [0, 0, 1, 1]);
                    if (!box) return null;
                    if (i && box[2] - box[0] >= 0.9 && box[3] - box[1] >= 0.9) continue;
                    spans.push([(Number(l.x) || 0) + box[0] * le.w, (Number(l.x) || 0) + box[2] * le.w]);
                    y0 = Math.min(y0, (Number(l.y) || 0) + box[1] * le.h); y1 = Math.max(y1, (Number(l.y) || 0) + box[3] * le.h);
                }
                if (!spans.length) return null;
                spans.sort((p, q) => p[0] - q[0]);
                const bands = [spans[0].slice()];
                for (const [x0, x1] of spans.slice(1)) { const last = bands[bands.length - 1]; if (x0 <= last[1]) last[1] = Math.max(last[1], x1); else bands.push([x0, x1]); }
                return { bands, y0: Math.max(0, y0), y1: Math.min(index.screen.h, y1) };
            };
            // Портрет разговора — фигура в рост у нижнего края экрана и узкая (до TALK_W ширины): стоит рядом с окном
            // сообщения («NewTamsinL0Base» + слои, «Edwin-Right-Base», «KD6» у Clockwork Vale 2); двое в разговоре — две такие
            // фигуры порознь. Сцена-панель шире: тело и то, что с ним делают. И основа кадра — в TALK_EVENTS событиях и
            // больше: разговаривающий персонаж есть в десятках событий, а узкая сцена («PX-Rear-L0-Man») — в паре. Сначала
            // меряем основы, и только у узких — детали на весь холст. Фигура целиком в кадре, с запасом сверху: CG, что
            // занимает экран от края до края («evcg/24/Miller_0» у Seven Keys, 440×720), — не портрет
            const panelPics = built.groups.filter((g) => g.panel).flatMap((g) => (g.finished || []).map((item) => item.layers
                && item.layers.map((l) => ({ ...l, rel: built.pics.get(lower(l.name)) || '' })).filter((l) => l.rel)).filter((layers) => layers && layers.length >= 2));
            await pool([...new Set(panelPics.map((layers) => layers[0].rel))].filter(needsBox), 3, measureBox);
            const narrowBase = (layers) => { const e = entries.get(layers[0].rel); return !!e && !!e.box && (e.box[2] - e.box[0]) * e.w <= TALK_W * index.screen.w; };
            await pool([...new Set(panelPics.filter(narrowBase).flatMap((layers) => layers.slice(1).map((l) => l.rel)).filter((rel) => canvasPic(entries.get(rel))))].filter(needsBox), 3, measureBox);
            const baseEvents = new Map();
            for (const g of built.groups) {
                if (!g.panel) continue;
                for (const item of g.finished || []) {
                    const rel = item.layers && built.pics.get(lower(item.layers[0].name));
                    if (rel) { if (!baseEvents.has(rel)) baseEvents.set(rel, new Set()); baseEvents.get(rel).add(g); }
                }
            }
            const oldTalking = (layers) => {
                if ((baseEvents.get(layers[0].rel)?.size || 0) < TALK_EVENTS || !narrowBase(layers)) return false;
                const f = figures(layers);
                return !!f && f.bands.every(([x0, x1]) => x1 - x0 <= TALK_W * index.screen.w) && f.y1 - f.y0 >= TALK_H * index.screen.h && f.y1 >= 0.98 * index.screen.h && f.y0 >= 0.02 * index.screen.h;
            };
            // Стоящая у нижнего края основа высотой от 0,4 экрана: у такого кадра меряем все детали без рамки, а не только
            // холст во весь экран — широкий спрайт (в рост, но шире TALK_W) тоже портрет, если фигура узкая
            const standingBase = (layers) => {
                const e = entries.get(layers[0].rel);
                const r = e && e.box && !layers[0].cell && placedRect(layers[0], e, e.box);
                return !!r && Math.min(index.screen.h, r[3]) >= 0.98 * index.screen.h && Math.min(index.screen.h, r[3]) - Math.max(0, r[1]) >= 0.4 * index.screen.h;
            };
            // Рамки этих деталей нужны только для суда о портрете: в e.box их не кладём (по ним считается обрезка, и кадры
            // панелей сжались бы по новым рамкам, а прежнее правило портрета дало бы другой ответ — и решения по группам, что
            // держатся на нём, поплыли бы), а запоминаем рядом в том же файле замеров под ключом «talk:файл»
            const talkBoxes = new Map();
            const measureTalk = async (rel) => {
                const e = entries.get(rel);
                if (!e || e.box) return;
                const k = known[`talk:${rel}`];
                const own = measured[rel];
                let box = Array.isArray(k) && k.length === 5 && k[0] === e.size ? k.slice(1)
                    : Array.isArray(own) && own.length >= 7 && own[0] === e.size ? own.slice(3, 7) : null;
                if (!box) { const m = await this.opaqueShare(path.join(root, rel), root).catch(() => null); box = m && !m.failed && m.box ? m.box : null; }
                if (!box) return;
                talkBoxes.set(rel, box);
                measured[`talk:${rel}`] = [e.size, ...box];
            };
            await pool([...new Set(panelPics.filter((layers) => narrowBase(layers) || standingBase(layers)).flatMap((layers) => layers.slice(1).map((l) => l.rel)))].filter(needsBox), 3, measureTalk);
            const talkEntries = { get: (rel) => { const e = entries.get(rel); return e && !e.box && talkBoxes.has(rel) ? { ...e, box: talkBoxes.get(rel) } : e; } };
            // Семья картинки — имя без номера, холст и рамка: тело с лицами одного персонажа. Говорит тот, чья семья есть в
            // TALK_EVENTS событиях панелей и больше; «hero» из пары событий — сцена
            const rectBox = (e) => e.box || (!e.alpha || e.opaque >= OPAQUE_BASE ? [0, 0, 1, 1] : null);
            const famOf = (rel) => { const e = talkEntries.get(rel); const b = e && rectBox(e); return b ? `${albumKey(rel)}|${e.w}x${e.h}|${b.join(',')}` : null; };
            const fam = new Map();
            for (const g of built.groups) {
                if (!g.panel) continue;
                for (const item of g.finished || []) {
                    const ls = item.layers && item.layers.map((l) => built.pics.get(lower(l.name))).filter(Boolean);
                    if (!ls || ls.length < 2) continue;
                    for (const rel of ls) { const k = famOf(rel); if (!k) continue; if (!fam.has(k)) fam.set(k, new Set()); fam.get(k).add(g); }
                }
            }
            // Одноцветная подложка под кадром-панелью — полосы «кино», затемнение: основой она не бывает, и о кадре судим по тому, что лежит
            // на ней. Иначе полоса с говорящим персонажем поверх проходила как сцена: ни имя персонажа, ни его фигуру никто не смотрел.
            // Ищем среди самых лёгких картинок (FLAT_BYTES) на четверть экрана и больше, остальные одноцветными не бывают
            const veils = new Set();
            await pool([...new Set(panelPics.map((layers) => layers[0].rel))].filter((rel) => {
                const e = entries.get(rel);
                return e && e.alpha && e.size < FLAT_BYTES * e.w * e.h && e.w * e.h >= 0.25 * index.screen.w * index.screen.h;
            }), 3, async (rel) => {
                const e = entries.get(rel);
                const k = known[`veil:${rel}`];
                const m = Array.isArray(k) && k.length === 3 && k[0] === e.size ? { tones: k.slice(1) } : await this.opaqueShare(path.join(root, rel), root).catch(() => null);
                if (!Array.isArray(m?.tones)) return;
                measured[`veil:${rel}`] = [e.size, ...m.tones];
                if (junkTones(m.tones)) veils.add(rel);
            });
            // Портрет по фигурам кадра (рост, ширина, место — см. talkFigures) или по прежнему правилу. Ошибка в новой части — не
            // портрет: сборка из-за неё не падает
            const talkMemo = new Map();
            const talking = (layers) => {
                const h = cgHash(layers);
                if (talkMemo.has(h)) return talkMemo.get(h);
                let r = oldTalking(layers);
                const seen = veils.has(layers[0].rel) ? layers.slice(1) : layers;
                // Каждый слой: врезка сцены рядом с персонажем — уже сцена
                if (!r && seen !== layers) r = seen.every((l) => STANDING.test(l.rel));
                if (!r) {
                    try {
                        const figs = talkFigures(seen, talkEntries, index.screen);
                        r = !!figs && figs.length >= 1 && figs.every((f) => talkFigure(f, index.screen) && (fam.get(famOf(f.base))?.size || 0) >= TALK_EVENTS);
                    } catch { r = false; }
                }
                talkMemo.set(h, r);
                return r;
            };
            // Файлы портретов разговора: из альбомов по имени они уходят в «Слои» (см. очистку ниже), а не остаются CG
            const talkParts = new Set(panelPics.filter(talking).flatMap((layers) => layers.map((l) => l.rel)));
            const talkOf = new Map();       // группа → её кадры, что новое правило признало портретами (прежнее — нет)
            // Группы-разговоры, которые фильтр убрал из CG: все кадры — портреты по новому или прежнему правилу, стоячий портрет,
            // а также группа, у которой новое правило признало портретами часть кадров, а оставшиеся распознавание не взяло
            // (стоячие спрайты «19バック»: сегодня они в CG не остаются). Их сценарии не пропадают, а становятся
            // альбомами «dialogue» без своих картинок (ниже). Прежние портреты среди кадров, которые держит распознавание, —
            // не повод: такая группа не разговор
            const talkBranch = new Set();
            const groupsBefore = built.groups;
            built.groups = built.groups.filter((g) => {
                if (!g.panel) return true;
                // Основа панели — с четверть экрана и больше: полоска интерфейса с искоркой поверх — не сцена
                const big = (layers) => { const e = entries.get(layers[0].rel); return e && e.w * e.h * Math.abs(Number(layers[0].zx ?? 100) * Number(layers[0].zy ?? 100)) / 1e4 >= 0.25 * index.screen.w * index.screen.h; };
                // was — прежние виды кадра (до основы под деталью и до добавки после развилки): оценку им даёт scoreOf, пока у нового нет своей
                const resolve = (ls) => ls.map((l) => ({ ...l, rel: built.pics.get(lower(l.name)) || '' })).filter((l) => l.rel);
                const all = (g.finished || []).map((item) => { const ls = item.layers && resolve(item.layers); if (ls && item.was) ls.was = item.was.map(resolve); return ls; })
                    .filter((layers) => layers && layers.length >= 2 && big(layers));
                const frames = all.filter((layers) => !talking(layers));
                talkOf.set(g, all.filter((layers) => talking(layers) && !oldTalking(layers)).map(cgHash));
                // Все кадры — портреты разговора: не сцена, что бы ни ответило распознавание
                if (!frames.length) { if (all.length) talkBranch.add(g); return false; }
                // Стоячий портрет с выражениями («诺薇拉立绘+表情»: кукла 405×600 без лица) — не сцена, что бы ни ответило
                // распознавание: имя события или основы называет его портретом. Основы смотрим и у новых портретов (кадры без
                // прежних портретов, как и было): «tachie» в имени основы закрывает группу, хоть портрет и новый
                // Исключение: поверх куклы лежит вставка сцены из другой папки («cutin/…» на «tachie/…») того же размера холста или
                // больше, с четверть экрана и больше. Кукла там осталась от разговора под вставкой — судит распознавание, а не имя
                // основы. Мелкая деталь куклы (лицо, выражение, значок) вставкой не считается
                const dirOf = (rel) => path.posix.dirname(rel);
                const coverOver = (layers) => { const b = entries.get(layers[0].rel); return !!b && layers.slice(1).some((l) => { const e = entries.get(l.rel); return e && dirOf(l.rel) !== dirOf(layers[0].rel) && e.w >= b.w && e.h >= b.h && e.w * e.h >= 0.25 * index.screen.w * index.screen.h; }); };
                const byBase = all.filter((layers) => !oldTalking(layers)).some((layers) => STANDING.test(layers[0].rel));
                if (STANDING.test(g.title) || /\bstanding\b/i.test(g.title) || (!all.some(coverOver) && byBase)) { talkBranch.add(g); return false; }
                // Распознавание ответило «не сцена»: если группу называла портретом основа (вставку поверх отдали распознаванию) или
                // большинство её кадров — портреты, это разговор, а не мусор. Сценарий не бросаем, а оставляем диалогом
                // (три кадра без портрета среди сорока — пауза, фон — не делают разговор сценой)
                const notScene = () => { if (byBase || frames.length * 2 < all.length) talkBranch.add(g); return false; }
                // В альбом — те же кадры, что судили (по склейке целиком, с найденными файлами)
                const kept = new Set(frames.map(cgHash));
                g.finished = g.finished.filter((item) => {
                    if (!item.layers) return true;
                    const layers = item.layers.map((l) => ({ ...l, rel: built.pics.get(lower(l.name)) || '' })).filter((l) => l.rel);
                    return layers.length >= 2 && kept.has(cgHash(layers));
                });
                // Своей оценки у кадра с новой основой или добавкой нет (хэш другой, распознавание пересчитывает часами, а не подтверждённая
                // группа пропала бы насовсем): берём оценку его прежнего вида
                const scoreOf = (layers) => {
                    for (const ls of [layers, ...(layers.was || [])]) {
                        const v = visionKnown[this.visionKey(`${CG_PREFIX}${cgHash(ls)}`, 0, ls)];
                        if (v !== undefined) return v;
                    }
                    return undefined;
                };
                if (frames.some((layers) => scoreOf(layers) >= VISION_PROMOTE)) return true;
                // Поручительство: группу сегодня держит сцена-кадр, который теперь портрет, а оставшиеся кадры ещё не оценены —
                // группа остаётся, пока распознавание не ответит про оставшиеся (нечем отвечать — остаётся)
                const vouched = all.some((layers) => !frames.includes(layers) && !oldTalking(layers) && scoreOf(layers) >= VISION_PROMOTE)
                    && frames.some((layers) => scoreOf(layers) === undefined);
                // Ответа ещё нет (или распознавать нечем) — группу не выбрасываем: до ответа она остаётся диалогом. Раньше прежние ответы
                // без модели не спрашивались вовсе, и сборка при недоступном распознавании теряла разговоры
                const wait = () => { if (!vouched) talkBranch.add(g); return vouched; };
                const picks = [...new Set([0, Math.floor(frames.length / 2), frames.length - 1])].map((k) => frames[k]).filter(Boolean);
                if (!picks.length) return notScene();
                if (picks.every((layers) => scoreOf(layers) !== undefined)) {
                    // Три кадра дали «нет», но у склеек одной сцены оценка скачет (тело+лицо без эффекта — 0,5, с эффектом — 0,97):
                    // оставшиеся кадры, которых не судили, проверяем тоже, и группа решается по всем. Ответили все — группа не сцена
                    const rest = frames.filter((layers) => !picks.includes(layers) && scoreOf(layers) === undefined).slice(0, PROBE_REST);
                    if (!rest.length) return notScene();
                    if (!this.vision.available) return wait();
                    if (probes.flat().length >= PROBE_MAX * 3) { trouble.limit('пробы распознавания'); return wait(); }
                    for (const layers of rest) built.frames[cgHash(layers)] = layers;
                    probes.push(rest.map((layers) => `${CG_PREFIX}${cgHash(layers)}`));
                    return wait();
                }
                if (!this.vision.available) return wait();
                // Проб на игру — не больше PROBE_MAX: каждая — склейка и распознавание, а портретов разговора бывают сотни. Все —
                // за один проход и одну пересборку (по 40 за раз пересборки шли десятками подряд); остальные — в следующую
                if (probes.flat().length >= PROBE_MAX * 3) { trouble.limit('пробы распознавания'); return wait(); }
                for (const layers of picks) built.frames[cgHash(layers)] = layers;
                probes.push(picks.map((layers) => `${CG_PREFIX}${cgHash(layers)}`));
                return wait();
            });
            // Сцена-панель признана: в альбом — и её кадры, где стопки деталей нет (одна CG, фон с телом и лицом: analyze, whole)
            for (const g of built.groups) if (g.whole) { const kept = new Set(g.finished); g.finished = g.whole.filter((x) => x.loose || kept.has(x)); }
            const survivors = new Set(built.groups);
            const talkDropped = groupsBefore.filter((g) => !survivors.has(g) && g.script && (talkBranch.has(g) || (talkOf.get(g) || []).length));
            const leftTalk = new Set(built.groups.flatMap((g) => talkOf.get(g) || []));
            // Что событие кладёт в альбом: склейку или целую картинку
            // Кадр с полом из карты (floor): ключ раздачи — по слоям, без пола. Та же фигура у копии сцены в другой комнате (или
            // без комнаты) — тот же кадр: достаётся первому, как и раньше, а не делает копии свой альбом. Файл — с полом (hash)
            const entryOf = (item) => {
                let name = item.name;
                const floor = item.floor && item.floor.key ? item.floor : null;
                if (item.layers) {
                    const layers = item.layers.map((l) => ({ ...l, rel: built.pics.get(lower(l.name)) || '' })).filter((l) => l.rel);
                    // Кадр листа анимации — склейкой и в одиночку: целым файлом был бы весь лист
                    if (layers.length >= 2 || layers[0]?.cell) { const h = frameHash(layers, floor); return { key: cgHash(layers), hash: h, file: `${CG_PREFIX}${h}`, layers, alt: item.alt, ...(floor ? { floor } : {}), ...(item.panel ? { panel: true } : {}) }; }
                    if (!layers.length) return null;
                    name = layers[0].name;
                    // Одна картинка с полом — склейкой из одного слоя, но раздаётся как целая картинка: те же проверки, тот же ключ
                    if (floor) {
                        const rel = layers[0].rel;
                        const a = albumOf.get(rel);
                        if (!a || built.used.has(rel) || !['cg', 'layer', 'other'].includes(a.kind) || (usesOf.get(lower(name)) || 0) > 3) return null;
                        const h = frameHash(layers, floor);
                        return { key: rel, hash: h, file: `${CG_PREFIX}${h}`, layers, album: a, alt: item.alt, floor };
                    }
                }
                const rel = built.pics.get(lower(name));
                const a = rel && albumOf.get(rel);
                if (!a || built.used.has(rel) || !['cg', 'layer', 'other'].includes(a.kind) || (usesOf.get(lower(name)) || 0) > 3) return null;
                return { key: rel, file: rel, album: a, alt: item.alt };
            };
            // at — номер кадра в g.finished: по нему снимки со страницей (g.shots) находят свой файл в альбоме
            // sheet — кадр под шторкой (galleryScenes, markSheets): что положить в альбом вместо него, решаем при раздаче файлов
            const items = built.groups.map((g) => (g.finished || []).map((it, at) => { const e = entryOf(it); return e && { ...e, at, ...(it.sheet >= 0 ? { sheet: it.sheet, twin: it.twin } : {}) }; }).filter(Boolean));
            // Снимки с параллельной страницей: какой файл альбома события чем заменить — в самом конце сборки
            const shotPlan = new Map();      // ключ альбома → Map(файл → { files, plain })
            // Картинка шага сценария — тот же файл, что у этого кадра в альбоме. Кадра, которого в альбоме нет (кадры
            // анимации ушли во «Анимации», картинку показывают и другие сцены), — тоже: плеер показывает сцену как в игре,
            // а не одни её CG. Склейку записываем в описание склеек — её нарисуют по запросу, как кадры альбома
            // decor — склейка нужна только движению сценария (кадр анимации, экран у затемнения): такие склейки меряем после
            // остальных, чтобы их основы не меняли обрезку склеек альбомов. Склейку, которую вызвал и обычный шаг, это не касается
            const decorFrames = new Set();
            // Ветки выбора: их шаги переводим в файлы в самом конце (finishRoutes ниже), после склеек и обрезок главных путей.
            // branchMode — идёт этот перевод: новые склейки веток — в branchFrames (у разговоров — talkFrames), их меряем и
            // обрезаем отдельно, и ни альбомы, ни обрезки, ни сценарии без веток от них не меняются
            let branchMode = false;
            let talkMode = false;
            const branchFrames = new Set();
            const talkFrames = new Set();
            // looksMade — идёт сборка видов героини (sceneLooks.js): их новые склейки — отдельно ото всех
            let looksMade = null;
            const branchNew = (h) => { if (looksMade) looksMade.add(h); else if (branchMode) (talkMode ? talkFrames : branchFrames).add(h); };
            // Бледная картинка шага сценария (затемнение, переход между CG: composeFrames, faint) — склейкой с тем, что под ней,
            // иначе плеер показал бы её во всю яркость. Только когда она ложится на экран (±2 %): сдвинутую и увеличенную
            // оставляем целым файлом, чтобы затемнение не прыгало между рамками. Альбом событий её файл не меняет
            const faintFile = (item) => {
                const rel = built.pics.get(lower(item.name));
                const e = rel && entries.get(rel);
                if (!e || !e.w || !e.h) return rel;
                const r = placedRect(item.faint[item.faint.length - 1], e, [0, 0, 1, 1]);
                const { w, h } = index.screen;
                if (!r || Math.abs(r[0]) > 0.02 * w || Math.abs(r[1]) > 0.02 * h || Math.abs(r[2] - w) > 0.02 * w || Math.abs(r[3] - h) > 0.02 * h) return rel;
                const layers = item.faint.map((l) => ({ ...l, rel: built.pics.get(lower(l.name)) || '' }));
                if (layers.some((l) => !l.rel)) return rel;
                const hash = cgHash(layers);
                if (!built.frames[hash]) { built.frames[hash] = layers; branchNew(hash); }
                return `${CG_PREFIX}${hash}`;
            };
            // force — склейка и из одного слоя без листа (картинка под роликом, не по размеру экрана)
            // peek — только назвать файл, склейку не записывать (кадры сцен, которые, возможно, никому не достанутся)
            const stepFile = (item, decor = false, force = false, peek = false) => {
                if (!item.layers && item.faint) return peek ? '' : faintFile(item);
                if (!item.layers) return built.pics.get(lower(item.name));
                const layers = item.layers.map((l) => ({ ...l, rel: built.pics.get(lower(l.name)) || '' })).filter((l) => l.rel);
                // Пол из карты — и у одной картинки склейкой: целым файлом комнаты под фигурой не видно
                const floor = item.floor && item.floor.key && layers.length === item.layers.length ? item.floor : null;
                if (!layers.length || (!force && !floor && layers.length < 2 && !layers[0]?.cell)) return layers[0]?.rel;
                const h = frameHash(layers, floor);
                if (peek) return `${CG_PREFIX}${h}`;
                if (!built.frames[h]) { built.frames[h] = layers; if (floor) built.floors[h] = floor; if (branchMode) branchNew(h); else if (decor) decorFrames.add(h); } else if (!decor && !branchMode) decorFrames.delete(h);
                return `${CG_PREFIX}${h}`;
            };
            // Шаги сценария с готовыми картинками → шаги с файлами. Одно место на все альбомы со сценарием (альбом события,
            // альбом по имени): новый вид шага с картинками дописывают сюда
            // Картинка под видимым роликом (at — её место на экране игры) ложится на экран склейкой из одного слоя, если файл
            // не по размеру экрана или стоит не на месте: ролик и картинка тогда в одной рамке. Нет картинки (null) — none
            const fits = (rel, at) => { const e = entries.get(rel); return !!e && e.w === index.screen.w && e.h === index.screen.h && !at.x && !at.y && !at.o && at.zx === 100 && at.zy === 100 && at.op === 255; };
            const picOf = (x) => {
                if (!x.item) return { k: 'pic', none: true };
                const rel = x.at && !x.item.layers && !x.item.faint ? built.pics.get(lower(x.item.name)) : null;
                if (rel && !fits(rel, x.at)) return { k: 'pic', f: stepFile({ layers: [{ name: x.item.name, ...x.at }] }, true, true) };
                // geo — место целой картинки на экране игры, только в сценариях со Spine: из него после обрезок выйдет box
                return { k: 'pic', f: stepFile(x.item, x.decor), ...(x.item.geo ? { g: x.item.geo } : {}), ...(x.again ? { again: true } : {}), ...(x.mv ? { mv: x.mv } : {}) };
            };
            // Маршруты веток выбора (choice.routes) — пока пустыми: их шаги переведёт finishRoutes
            const laterRoutes = [];
            // rawOf — из чего вышли шаги: по нему сцену собираем в другом виде героини («Внешность» ниже)
            const rawOf = new Map();
            const stepsOf = (script) => { const steps = filesOf(script); rawOf.set(steps, script); return steps; };
            const filesOf = (script) => script.map((x) => (x.k === 'pic' ? picOf(x)
                : x.k === 'anim' ? { k: 'anim', f: x.items.map((it) => stepFile(it, true)), d: x.d, loop: x.loop, ...(x.r ? { r: x.r } : {}), ...(x.x ? { x: x.x } : {}), ...(x.s ? { s: x.s } : {}) }
                : x.k === 'vid' ? { k: 'vid', v: x.v.map(({ own, ...v }) => v) }
                : x.k === 'choice' && Array.isArray(x.routes) ? { ...x, routes: x.routes.map((r) => { const o = { n: r.n, script: null }; laterRoutes.push({ o, raw: r.script, talk: talkMode }); return o; }) } : x));
            // Целая картинка — в альбом события, если по имени она ни с чем не сложилась, или если альбом по имени
            // слишком широк: его картинки показывают разные события («kr0203…kr1903» у Juniper Hollow — все сцены героини
            // одним именем). Тогда сцены — по событиям, а не по имени
            const shownBy = new Map();
            items.forEach((list, gi) => { for (const e of list) if (e.album && !e.alt) { if (!shownBy.has(e.album)) shownBy.set(e.album, new Set()); shownBy.get(e.album).add(gi); } });
            // Остаётся в альбоме по имени: альбом в несколько картинок, и на главной ветке его показывает одна эта сцена.
            // Своего альбома сцене тогда может не достаться — её сценарий получит этот альбом (nameScenes ниже)
            // Одна картинка с полом из карты, что так остаётся в альбоме по имени, — целая картинка без пола, как раньше: альбом по
            // имени и его сценарий не меняются (кадр с полом увёл бы сцену из альбома по имени, а сценарий, что держался на нём,
            // пропал бы). Комната у такой сцены видна в плеере — у шагов сценария свои склейки
            const byName = (e) => !!e.album && e.album.files.length !== 1 && (shownBy.get(e.album)?.size || 0) < 2;
            for (const list of items) list.forEach((e, i) => { if (e.floor && e.album && e.layers && e.layers.length === 1 && byName(e)) list[i] = { key: e.key, file: e.key, album: e.album, alt: e.alt, at: e.at }; });
            const wholeByName = (e) => !e.floor && byName(e);
            // Файл сценария — одна сцена от начала до конца (ветвей и меню выбора сцен в нём нет): его целые картинки — все
            // ему, иначе сцена делится между альбомом события и альбомом по имени без сценария. Только если реплик не меньше,
            // чем картинок: «просмотрщик CG» без реплик чужие альбомы по имени целиком не забирает. Такой группе keptByName
            // пуст, и сцена по имени (nameScenes) её не трогает — у альбома не бывает двух сценариев
            const whole = (g) => !!built.wholeIds?.has(g.id) && (g.script || []).filter((x) => x.k === 'say').length >= (g.finished || []).length;
            const plans = items.map((list, gi) => (whole(built.groups[gi]) ? list : list.filter((e) => !wholeByName(e))));
            // Что фильтр оставил альбомам по имени — запоминаем сейчас: раздача ниже меняет альбомы
            const keptByName = items.map((list, gi) => list.filter((e) => !e.alt && wholeByName(e) && !plans[gi].includes(e)));
            // Кому что достаётся: сначала картинки главных веток всех событий, потом варианты из других веток (меню выбора
            // сцены перебирает в ветках чужие картинки — они остаются у своей сцены). Событию досталась одна целая картинка
            // — это не альбом: разбираем заново без него
            const dead = new Set();
            let owner = new Map();
            const claim = () => {
                owner = new Map();
                for (const pass of [false, true]) {
                    plans.forEach((plan, gi) => { if (!dead.has(gi)) for (const e of plan) if (!!e.alt === pass && !owner.has(e.key)) owner.set(e.key, gi); });
                }
            };
            // Кадры с полом по ключу раздачи. Хозяин без пола пол у копии не берёт: копия сцены идёт в другом месте (комната повтора,
            // улица после выхода из воспоминания, отель, откуда зовут сцены академии), и её комната — не место сцены
            const floored = new Map();
            for (const plan of plans) for (const e of plan) if (e.floor && !floored.has(e.key)) floored.set(e.key, e);
            // Ключ раздачи у кадра с полом — без пола (entryOf): у события бывает тот же кадр и с полом, и без (сцена сменила
            // комнату или вышла из темноты) — в альбом он идёт один раз. Кадры без пола — как раньше, повторы остаются
            const mineOf = (gi) => { const had = new Set(); return plans[gi].filter((e) => owner.get(e.key) === gi && !(floored.has(e.key) && had.has(e.key)) && (had.add(e.key), true)); };
            // Одна картинка с полом — как целая картинка: событие из неё одной — не альбом
            const solo = (e) => !e.layers || (!!e.floor && e.layers.length === 1 && !e.layers[0].cell);
            const thin = (gi) => { const mine = mineOf(gi); return mine.length < 2 && mine.every(solo); };
            for (let round = 0; round < 8; round++) {
                claim();
                const more = plans.map((_, gi) => gi).filter((gi) => !dead.has(gi) && thin(gi));
                if (!more.length) break;
                for (const gi of more) dead.add(gi);
            }
            claim();
            // Все картинки главной ветки события достались одному другому событию (картинка принадлежит первому): номер
            // этого события, иначе −1. У события без картинок вообще (всё ушло в альбомы по имени) хозяина нет. Общая одна
            // картинка или одна склейка (портрет героини, фон комнаты, врезка) — не сцена: нужны две картинки и больше и у
            // события, и у альбома хозяина, иначе на чужой альбом из одной склейки повесили бы десять разговоров
            // Кадр, что у события есть и с полом, и без (сцена сменила комнату), — один голос, как и одна картинка в альбоме (mineOf)
            const lateOwner = (gi) => {
                const seen = new Set();
                const every = plans[gi].filter((e) => !e.alt && !(floored.has(e.key) && seen.has(e.key)) && (seen.add(e.key), true));
                const main = every;
                const own = new Set(main.map((e) => owner.get(e.key)));
                const [one] = own;
                if (own.size === 1) return one !== undefined && one !== gi && main.length >= 2 && mineOf(one).length >= 2 ? one : -1;
                // Картинки разошлись по нескольким событиям (общий набор кадров на много сцен: «короткая» и «полная» версии
                // одной сцены, часть кадров уже взяла третья): хозяин — тот, у кого больше половины, иначе сцена потерялась бы
                const votes = new Map();
                for (const e of main) { const o = owner.get(e.key); if (o !== undefined) votes.set(o, (votes.get(o) || 0) + 1); }
                const [top, n] = [...votes].sort((x, y) => y[1] - x[1])[0] || [];
                return top !== undefined && top !== gi && main.length >= 2 && n * 2 > main.length && mineOf(top).length >= 2 ? top : -1;
            };
            const eventKey = new Map();     // номер события → ключ его альбома
            const homeless = [];
            built.groups.forEach((g, gi) => {
                // Событие без своего альбома, у которого есть сцена из роликов, — гость альбома ролика (проход i07-B ниже)
                if (dead.has(gi) || thin(gi)) {
                    if (g.script && g.vscene) homeless.push({ gi, id: g.id, title: g.title, script: g.script, ...g.vscene });
                    // Группа, у которой новое правило признало портретами часть кадров, а своего альбома после этого не осталось, —
                    // тоже разговор (стоячие спрайты «19バック»); сцены из роликов остаются гостями, а не диалогами
                    // Но не сцена, чьи остальные кадры — в альбоме другого события: она его гость (late ниже), а разговор перед сценой
                    // разговором её не делает
                    else if (g.script && (talkOf.get(g) || []).length && !(built.groups[lateOwner(gi)]?.script && scenes.readable(g.script) >= scenes.LATE_LINES)) talkDropped.push(g);
                    // Сцена с анимацией или позднее событие (все его картинки уже в альбоме более раннего): тоже гость — альбома
                    // анимации, где крутятся её кадры, или альбома раннего события (проход i07-B ниже)
                    else if (g.script) {
                        const late = lateOwner(gi);
                        const lines = g.ascene || late >= 0 ? scenes.readable(g.script) : 0;
                        if (lines >= scenes.ASCENE_LINES) homeless.push({ gi, id: g.id, title: scenes.guestTitle(g.title, g.script), script: g.script, lines, core: scenes.sayLines(g.script), at: g.srcAt, named: g.srcNamed, ...(g.ascene ? { anim: true } : {}), ...(late >= 0 ? { late } : {}) });
                    }
                    return;
                }
                const files = [];
                const mine = mineOf(gi);
                const lit = mine.some((e) => e.sheet !== 0 && !e.twin);
                for (const e of mine) {
                    // Кадр под шторкой — без неё (склейка и из одного слоя); нечего показать или картинка уже есть — не кладём. Сцена из
                    // одних шторок остаётся как была: пустой альбом потерял бы реплики. Рецепт прежнего кадра — в описании склеек: на нём
                    // может стоять сердечко
                    if (e.sheet >= 0 && e.layers && !built.frames[e.hash || e.key]) { built.frames[e.hash || e.key] = e.layers; decorFrames.add(e.hash || e.key); }
                    if (lit && (e.sheet === 0 || e.twin)) continue;
                    if (e.sheet > 0 && e.layers && e.layers.length > e.sheet) {
                        for (const l of e.layers.slice(1)) parts.add(l.rel);
                        e.layers = e.layers.slice(0, e.sheet);
                        e.hash = cgHash(e.layers);
                        e.file = `${CG_PREFIX}${e.hash}`;
                    }
                    if (e.layers) {
                        built.frames[e.hash || e.key] = e.layers;
                        if (e.floor) built.floors[e.hash] = e.floor;
                        bases.add(e.layers[0].rel);
                        for (const l of e.layers.slice(1)) parts.add(l.rel);
                    }
                    if (e.album && solo(e)) {
                        // Из альбома по имени уходит только эта картинка; ушли все — альбома нет
                        e.album.files = e.album.files.filter((f) => f !== e.key);
                        if (!e.album.files.length) e.album.taken = true;
                    }
                    files.push(e.file);
                }
                // panel — сцена-панель, уже признанная распознаванием: обратно «экраном» её не считаем
                const key = `events/${String(gi).padStart(5, '0')}/${g.title.replace(/\//g, '∕')}`;
                if (g.shots && !g.panel) {
                    const plan = new Map();
                    for (const [at, list, plain] of g.shots) {
                        const e = mineOf(gi).find((x) => x.at === at);
                        const shot = e && list.map((it) => stepFile(it)).filter((f) => f && f !== e.file);
                        if (shot && shot.length) plan.set(e.file, { files: [...new Set(shot)], plain });
                    }
                    if (plan.size) shotPlan.set(key, plan);
                }
                eventKey.set(gi, key);
                // ev — какое событие игры показывает эту сцену (m<карта>e<событие>p<страница>, ce<N>): по нему окно игры отмечает
                // сцены, что человек встретил сам («Путь» пишет их по карте и событию). Ключ альбома номер события не хранит
                const album = { key, kind: 'cg', w: index.screen.w, h: index.screen.h,
                    files, ordered: true, ...(g.id ? { ev: String(g.id) } : {}), ...(g.panel ? { panel: true } : {}) };
                byEvent.push(album);
                if ((g.script || []).some((x) => x.k === 'say' || x.k === 'wait')) wordy.add(album);
                if (g.script) scripts.set(key, stepsOf(g.script));
            });
            // Сцена со сценарием без своего альбома, чьи целые картинки остались в альбоме по имени (keptByName): «Смотреть
            // сцену» — у этого альбома. Решаем в конце, после распознавания: альбом могли слить, опустошить, признать экраном
            const nameScenes = new Map();     // альбом по имени → номер сцены; на главной ветке его показывает только она
            built.groups.forEach((g, gi) => {
                if (!g.script || !(dead.has(gi) || thin(gi))) return;
                for (const e of keptByName[gi]) if (!nameScenes.has(e.album)) nameScenes.set(e.album, gi);
            });
            // Картинку, которую сцена по имени показывает целой, в детали не отдаём: общее событие («持久走チャレンジ失敗») показывает целые кадры,
            // а склейки с фоном достались другому событию — без картинок у сцены пропали бы название и реплики
            const shownWhole = new Set();
            for (const [album, gi] of nameScenes) for (const e of keptByName[gi]) if (e.album === album) shownWhole.add(e.file);
            // Картинки, которых не показывает ни одно событие (вырезанные и запасные варианты: «0155», «0156» лежат
            // между показанными «0154» и «0157»), — в альбом события, где есть соседний номер, рядом с соседом
            const numbered = (rel) => { const m = /^(.*?)(\d+)\.[^./]+$/.exec(rel); return m ? { stem: m[1], n: Number(m[2]) } : null; };
            const near = new Map();       // «папка/приставка:номер» → альбом события
            const addNear = (rel, album) => { const x = numbered(rel); if (x && !near.has(`${x.stem}:${x.n}`)) near.set(`${x.stem}:${x.n}`, album); };
            for (const ev of byEvent) for (const f of ev.files) addNear(f.startsWith(CG_PREFIX) ? built.frames[f.slice(CG_PREFIX.length)]?.[0]?.rel || '' : f, ev);
            const lonely = [...albums.values()]
                .filter((a) => !a.taken && a.kind === 'cg' && a.files.length === 1 && !built.shownRels.has(a.files[0]) && numbered(a.files[0]))
                .sort((x, y) => numbered(x.files[0]).n - numbered(y.files[0]).n);
            for (const a of lonely) {
                const { stem, n } = numbered(a.files[0]);
                const after = near.has(`${stem}:${n - 1}`);
                const ev = near.get(`${stem}:${after ? n - 1 : n + 1}`);
                if (!ev) continue;
                // После соседа с меньшим номером, иначе перед соседом с большим — тем самым, по которому выбрали альбом
                const want = after ? n - 1 : n + 1;
                const at = ev.files.findIndex((f) => { const x = numbered(f.startsWith(CG_PREFIX) ? built.frames[f.slice(CG_PREFIX.length)]?.[0]?.rel || '' : f); return x && x.stem === stem && x.n === want; });
                ev.files.splice(at < 0 ? ev.files.length : after ? at + 1 : at, 0, a.files[0]);
                a.taken = true;
                addNear(a.files[0], ev);
            }
            // Событие с одной склейкой, чья основа — основа большого альбома события («---Watch "…"» у Dragon Post Office: меню
            // повтора показывает первый кадр сцены) — не свой альбом, а кадр той сцены
            // Одна картинка с полом из карты — целая картинка, а не основа под слоями: по ней сцены не сливаем (как и раньше по файлу)
            const baseOf = (f) => { const h = f.startsWith(CG_PREFIX) ? f.slice(CG_PREFIX.length) : ''; const ls = h && built.frames[h]; return ls && !(ls.length === 1 && built.floors[h]) ? ls[0]?.rel || '' : ''; };
            // Основа — только одной большой сцены: общий фон комнаты под разными сценами — не повод сливать
            const bigByBase = new Map();
            for (const ev of byEvent) if (ev.files.length >= 2) for (const b of new Set(ev.files.map(baseOf))) if (b) bigByBase.set(b, bigByBase.has(b) && bigByBase.get(b) !== ev ? null : ev);
            for (let k = byEvent.length - 1; k >= 0; k--) {
                const ev = byEvent[k];
                if (ev.files.length !== 1 || ev.panel) continue;
                const host = bigByBase.get(baseOf(ev.files[0]));
                if (!host || host === ev) continue;
                // Заготовка общего события («основа + волосы» без лица и слов): те же слои уже стоят в кадре большой сцены
                // со всем остальным поверх — отдельным кадром она была бы той же картинкой, но без лица
                const mine = built.frames[ev.files[0].slice(CG_PREFIX.length)];
                const inside = !wordy.has(ev) && mine && host.files.some((f) => {
                    const big = built.frames[f.slice(CG_PREFIX.length)];
                    // Слой — со своим местом и масштабом (layerKey): иначе movedFrames не найдёт кадр, куда переехало сердечко. Заготовка из одного слоя
                    // не переезжает вовсе (movedFrames берёт склейки от двух слоёв) — её убрать нельзя, сердечко повисло бы
                    return big && mine.length >= 2 && big.length > mine.length && mine.every((l) => big.some((b) => JSON.stringify(layerKey(b)) === JSON.stringify(layerKey(l))));
                });
                if (!inside && !host.files.includes(ev.files[0])) host.files.push(ev.files[0]);
                byEvent.splice(k, 1);
            }
            // Ролики-петли сцен — уже в «Анимациях» своей сцены
            for (const rel of built.looped || []) { kindOf.set(rel, 'animation'); const a = albumOf.get(rel); if (a) a.files = a.files.filter((f) => f !== rel); }
            for (const [key, a] of [...albums]) if (!a.files.length) albums.delete(key);
            // Обложка до того, как основы склеек уйдут в альбом события: первый файл раздела. Основа в склейках — всё равно
            // плотная картинка, и сцена, чьей обложкой она была, не должна получить вместо неё кусок тела на прозрачном.
            // Только основы склеек: файл, что ушёл по другой причине (копия языка, фон), обложкой не возвращаем
            const headCover = new Map();
            for (const a of [...byEvent, ...albums.values()]) {
                if (a.taken || a.cover || a.anim || ['engine', 'video'].includes(a.kind)) continue;
                // Порядок, как у альбома ниже: события и анимации — как показывает игра, остальные — по имени
                const first = a.ordered ? a.files : [...a.files].sort(new Intl.Collator('en', { numeric: true }).compare);
                const f = first.find((x) => kindOf.get(x) === a.kind) || first[0];
                if (f && !f.startsWith(CG_PREFIX) && bases.has(f)) headCover.set(a.key, f);
            }
            // Кадры анимаций из событий — только в «Анимациях», основы склеек — только в альбоме события: из альбомов
            // по имени их убираем (иначе та же сцена ещё раз в CG, по картинке без лица и одежды)
            // Фон под склейкой остаётся в «Фонах»: убираем только основы-CG
            for (const [key, a] of [...albums]) {
                if (a.taken || a.kind === 'engine' || a.kind === 'video') continue;
                a.files = a.files.filter((f) => !built.used.has(f) && !(bases.has(f) && kindOf.get(f) !== 'backdrop'));
                if (!a.files.length) albums.delete(key);
            }
            // Детали, которые ушли в склейки, — не CG: альбом из одних деталей — «Слои», смешанный — делим. Прозрачные
            // детали в альбоме CG по имени — тоже (у Dragon Post Office в «C4_K2» плотный фон и лица на пустом холсте: в CG они
            // были белыми карточками с крошкой посередине); кроме раскадровки — её кадры остаются вместе
            const floorCut = floorCutOf(built.frames, entries);
            for (const a of [...albums.values()]) {
                if (a.taken || a.kind === 'engine' || a.kind === 'video') continue;
                // Тела и лица портретов разговора (их кадры ушли из CG) — тоже детали: раскадровку считаем без них, иначе набор
                // «MT0…MT12» стал бы альбомом CG из одних тел
                const talkOwn = a.kind === 'cg' ? a.files.filter((f) => talkParts.has(f)) : [];
                const loose = a.kind === 'cg' && !isFrameSequence(a.files.filter((f) => !talkOwn.includes(f)), (f) => sizeOfFile.get(f));
                // Вырезки без фона (floorCut): покадровая анимация среди них — не детали (её кадры идут подряд по номерам), а сцена по
                // имени (nameScenes) своего альбома не теряет
                let cuts = loose && !nameScenes.has(a) ? a.files.filter((f) => kindOf.get(f) === 'cg' && floorCut(f)) : [];
                if (cuts.length > 1 && isFrameSequence(cuts, (f) => sizeOfFile.get(f))) cuts = [];
                const own = a.files.filter((f) => kindOf.get(f) !== 'animation' && ((parts.has(f) && !shownWhole.has(f)) || talkOwn.includes(f) || (loose && kindOf.get(f) === 'layer') || cuts.includes(f)));
                if (!own.length) continue;
                if (own.length === a.files.length) { a.kind = 'layer'; continue; }
                const gone = new Set(own);
                a.files = a.files.filter((f) => !gone.has(f));
                albums.set(`${a.key}#parts`, { key: `${a.key}#parts`, kind: 'layer', w: a.w, h: a.h, files: own });
                // Остались одни фоны-основы склеек (тела и лица ушли в детали): альбом «CG» из пустой комнаты — не сцена, а «Фон»;
                // иначе «одиночки» ниже пристроили бы голую комнату последним кадром к альбому события
                if (a.kind === 'cg' && a.files.every((f) => bases.has(f) && kindOf.get(f) === 'backdrop')) a.kind = 'backdrop';
            }
            const collator = new Intl.Collator('en', { numeric: true });
            const fileOf = (f) => (f.startsWith(CG_PREFIX) ? built.frames[f.slice(CG_PREFIX.length)]?.[0]?.rel || '' : f);
            // Одинаковые файлы под разными именами (английская и японская копии одной CG — у Saint Lantern 276 из 603):
            // один раз. Сравниваем только файлы одного размера — читать приходится немногие. Остаётся тот, что показывает
            // игра, иначе первый по имени
            const inScenes = new Set([...byEvent.flatMap((a) => a.files.map(fileOf)), ...built.used, ...bases, ...parts]);
            const bySize = new Map();
            for (const [rel, e] of entries) {
                if (e.video || e.size < 4096 || !['cg', 'layer'].includes(kindOf.get(rel))) continue;
                if (!bySize.has(e.size)) bySize.set(e.size, []);
                bySize.get(e.size).push(rel);
            }
            const dropped = new Set();
            const keeperOf = new Map();
            const sameAs = new Map();      // копия по байтам → оставленная (в том числе показанная событием)
            let budget = DEDUPE_BYTES;
            // Отпечаток: начало и конец файла (по 64 КБ) — разные картинки одного размера на них уже расходятся; целиком
            // читаем только совпавшие (у Juniper Hollow полторы тысячи кадров одного размера — читали все целиком)
            const hashOf = async (rel, whole) => {
                const size = entries.get(rel).size;
                const n = whole ? size : Math.min(DEDUPE_SAMPLE, size);
                budget -= whole ? size : 2 * n;
                const fh = await fsp.open(path.join(root, realFile(rel)), 'r');
                try {
                    const h = crypto.createHash('sha1');
                    const buf = Buffer.alloc(n);
                    await fh.read(buf, 0, n, 0);
                    h.update(buf);
                    if (!whole) { await fh.read(buf, 0, n, size - n); h.update(buf); }
                    return h.digest('hex');
                } finally {
                    await fh.close();
                }
            };
            for (const list of bySize.values()) {
                if (list.length < 2 || budget < 0) continue;
                const bySample = new Map();
                for (const rel of list) {
                    if (budget < 0) break;
                    const h = await hashOf(rel, false).catch(() => rel);
                    if (!bySample.has(h)) bySample.set(h, []);
                    bySample.get(h).push(rel);
                }
                for (const same of bySample.values()) {
                    if (same.length < 2 || budget < 0) continue;
                    const first = new Map();
                    for (const rel of same.sort((x, y) => (inScenes.has(y) - inScenes.has(x)) || collator.compare(x, y))) {
                        if (budget < entries.get(rel).size) break;
                        const h = await hashOf(rel, true).catch(() => rel);
                        const keeper = first.get(h);
                        if (!keeper) first.set(h, rel);
                        // Имена различаются только номером («Ann_27_0001» и «Ann_27_0013») — это кадр, повторённый в
                        // своей анимации (игра держит его дольше): не повтор
                        else if (frameStem(rel) !== frameStem(keeper)) {
                            sameAs.set(rel, keeper);
                            if (!inScenes.has(rel)) { dropped.add(rel); keeperOf.set(rel, keeper); }
                        }
                    }
                }
            }
            if (budget < 0) trouble.limit('сверка одинаковых картинок');
            // Папка-копия (img/K_pictures у Tidecaller — та же img/pictures байт в байт): альбом, каждая картинка которого —
            // единственная копия одноимённой картинки одного другого альбома, и тот альбом показывают сцены, а этот — нет.
            // Тогда весь альбом-копия уходит, а картинки того альбома остаются целиком (и те, что сцены не показывают):
            // иначе часть копий осталась бы по имени, и сцена была бы и в альбоме сцены, и в альбоме-копии
            {
                const copiesOf = new Map();
                for (const [rel, k] of sameAs) { if (!copiesOf.has(k)) copiesOf.set(k, []); copiesOf.get(k).push(rel); }
                const pairOf = new Map();
                for (const [k, list] of copiesOf) if (list.length === 1) { pairOf.set(k, list[0]); pairOf.set(list[0], k); }
                const base = (f) => path.posix.basename(f).toLowerCase();
                for (const a of albums.values()) {
                    if (a.taken || a.files.length < 2 || ['engine', 'video'].includes(a.kind)) continue;
                    const pairs = a.files.map((f) => pairOf.get(f));
                    if (pairs.some((x, i) => !x || base(x) !== base(a.files[i]))) continue;
                    const other = new Set(pairs.map((x) => albumOf.get(x)));
                    if (other.size !== 1 || other.has(a) || other.has(undefined)) continue;
                    if (a.files.some((f) => inScenes.has(f)) || !pairs.some((x) => inScenes.has(x))) continue;
                    a.files.forEach((f, i) => {
                        const x = pairs[i];
                        if (dropped.has(x) && keeperOf.get(x) === f) { dropped.delete(x); keeperOf.delete(x); sameAs.delete(x); }
                        dropped.add(f); keeperOf.set(f, x); sameAs.set(f, x);
                    });
                }
            }
            // Повтор картинки из другого альбома уходит из альбома в несколько картинок, только если повторён весь альбом
            // (врезка другой героини с тем же партнёром): иначе в анимации по номерам появились бы дыры. Копии внутри
            // одного альбома (английская и японская одной CG) уходят всегда
            for (const a of albums.values()) {
                if (a.files.length < 2 || a.files.every((f) => dropped.has(f))) continue;
                for (const f of a.files) if (dropped.has(f) && albumOf.get(keeperOf.get(f)) !== a) dropped.delete(f);
            }
            for (const [key, a] of [...albums]) {
                if (a.taken || !dropped.size) continue;
                a.files = a.files.filter((f) => !dropped.has(f));
                if (!a.files.length) albums.delete(key);
            }
            // Копии одной картинки на разных языках («card-ja-JP», «card-zh-CN», «card-en-US»; «2207» и «2207_zh-CN» — Clockwork Vale 2:
            // шесть карточек в трёх языках): одна картинка, по именам они разных альбомов. Иначе распознавание судит каждую
            // отдельно (0.76, 0.65, 0.08 у одной карточки): одни копии остаются в CG, другие уходят в «Прочее». Остаётся
            // английская, нет её — без языка в имени, иначе первая по имени. В альбоме события копия заменяется оставленной
            // на том же месте. Язык — наверняка, только если он с регионом («-ja-JP») или языков у картинки хотя бы два:
            // одиночное «_de» или «_es» бывает и не языком, а «card» и «card_es» одного размера — разными картинками.
            // Другого размера копия бывает (корейская сцена выше остальных: 1440×840 при 1440×810) — такую берём, только если
            // язык в её имени наверняка: с регионом или языков у картинки хотя бы три. «face_it» и «face_de» другого размера —
            // скорее позы, а «title» без языка рядом с «title_en» — другая картинка
            const localeDup = new Set();
            const LOCALE = /[-_.](?:ja|jp|zh|cn|tw|tc|en|ko|kr|ru|de|fr|es|pt|it)(?:[-_](?:JP|CN|TW|US|GB|KR|RU|DE|FR|ES|BR|Hans|Hant))?$/i;
            const localeOf = (rel) => {
                const bare = bareName(path.posix.basename(rel));
                const m = LOCALE.exec(bare);
                return { stem: `${path.posix.dirname(rel)}/${m ? bare.slice(0, m.index) : bare}`.toLowerCase(), loc: m ? m[0] : '' };
            };
            const localeGroups = new Map();
            for (const a of [...byEvent, ...albums.values()]) {
                if (a.taken || a.anim || ['engine', 'video'].includes(a.kind)) continue;
                for (const f of a.files) {
                    if (f.startsWith(CG_PREFIX) || VIDEO.test(f)) continue;
                    const { stem, loc } = localeOf(f);
                    if (!localeGroups.has(stem)) localeGroups.set(stem, new Map());
                    localeGroups.get(stem).set(f, loc);
                }
            }
            const localeKeeper = new Map();      // копия → оставленная
            for (const group of localeGroups.values()) {
                if (group.size < 2 || ![...group.values()].some(Boolean)) continue;
                const locs = [...group.values()].filter(Boolean);
                const langs = new Set(locs.map((l) => l.slice(1, 3).toLowerCase())).size;
                if (!locs.some((l) => l.length > 3) && langs < 2) continue;
                const rank = (f) => (/^[-_.]en/i.test(group.get(f)) ? 0 : group.get(f) ? 2 : 1);
                const [keeper, ...rest] = [...group.keys()].sort((x, y) => rank(x) - rank(y) || collator.compare(x, y));
                const anySize = (f) => group.get(f).length > 3 || (group.get(f) && langs >= 3);
                for (const f of rest) {
                    if (!anySize(f) && sizeOfFile.get(f) !== sizeOfFile.get(keeper)) continue;
                    localeKeeper.set(f, keeper);
                    localeDup.add(f);
                }
            }
            if (localeKeeper.size) {
                const keepers = new Set(localeKeeper.values());
                const inEvents = new Set();
                for (const ev of byEvent) {
                    ev.files = [...new Set(ev.files.map((f) => localeKeeper.get(f) || f))];
                    for (const f of ev.files) inEvents.add(f);
                }
                for (const [key, a] of [...albums]) {
                    if (a.taken) continue;
                    a.files = a.files.filter((f) => !localeKeeper.has(f) && !(inEvents.has(f) && keepers.has(f)));
                    if (!a.files.length) albums.delete(key);
                }
            }
            // Копия-двойник («x_cen», «x_mosaic») рядом с оригиналом «x» — тот же рисунок: плитка остаётся оригиналу, а копия
            // уходит в «parts» (читать её можно). Нет оригинала — копия остаётся как есть
            {
                const TWIN = /_(?:cen|mosaic)$/i;
                const have = new Set([...entries.keys()].filter((rel) => !entries.get(rel).video).map((rel) => `${path.posix.dirname(rel)}/${bareName(path.posix.basename(rel))}`.toLowerCase()));
                for (const [key, a] of [...albums]) {
                    if (a.taken || a.pose || a.anim || ['engine', 'video'].includes(a.kind)) continue;
                    const twin = a.files.filter((f) => {
                        if (f.startsWith(CG_PREFIX) || VIDEO.test(f)) return false;
                        const bare = bareName(path.posix.basename(f));
                        return TWIN.test(bare) && have.has(`${path.posix.dirname(f)}/${bare.replace(TWIN, '')}`.toLowerCase());
                    });
                    if (!twin.length) continue;
                    for (const f of twin) localeDup.add(f);
                    a.files = a.files.filter((f) => !localeDup.has(f));
                    if (!a.files.length) albums.delete(key);
                }
            }
            // Копия по байтам в альбоме события («2207» и «2207_zh-CN» у Clockwork Vale 2 — одна карточка) уходит, если оставленная
            // стоит в том же альбоме: событие показывает обе, и в плитке они были бы дважды
            for (const ev of byEvent) {
                const have = new Set(ev.files);
                ev.files = ev.files.filter((f) => !(sameAs.has(f) && have.has(sameAs.get(f)) && localeDup.add(f)));
            }
            // Одиночки — CG, у которых не нашлось пары ни в событиях, ни по имени: дособираем
            const single = (a) => !a.taken && !a.anim && a.kind === 'cg' && a.files.length === 1 && !a.files[0].startsWith('movies/');
            // 1) Остальные варианты той же CG (то же имя без номера) ушли в альбом одного события — туда же, после соседа
            const keyEvents = new Map();
            for (const ev of byEvent) {
                for (const f of ev.files) {
                    const r = fileOf(f);
                    if (!r) continue;
                    const k = albumKey(r);
                    if (!keyEvents.has(k)) keyEvents.set(k, new Set());
                    keyEvents.get(k).add(ev);
                }
            }
            for (const a of albums.values()) {
                if (!single(a)) continue;
                const f = a.files[0];
                const k = albumKey(f);
                const evs = keyEvents.get(k);
                if (!evs || evs.size !== 1) continue;
                const ev = [...evs][0];
                let at = -1;
                ev.files.forEach((x, i) => { const r = fileOf(x); if (r && albumKey(r) === k && collator.compare(r, f) < 0) at = i; });
                ev.files.splice(at < 0 ? ev.files.length : at + 1, 0, f);
                a.taken = true;
            }
            // 2) Папка сцены («21 旅芸人ダンス/…», «钟表店/第一天用/…»): одиночки папки — к её единственному альбому, иначе вместе.
            // Не верхняя папка (img/pictures, img/CG — там все сцены)
            const gatheredAlbums = new Set();     // ключи альбомов, собранных из одиночек: у них обложка выбирается строже
            const merge = (groups, host) => {
                for (const { key, list } of groups.values()) {
                    const to = host(key);
                    if (!to && list.length < 2) continue;
                    const target = to || { key, kind: 'cg', w: list[0].w, h: list[0].h, files: [] };
                    for (const a of list) {
                        if (a === target) continue;
                        target.files.push(...a.files);
                        a.taken = true;
                    }
                    if (!to) { albums.set(albums.has(key) ? `${key}#` : key, target); gatheredAlbums.add(target.key); }
                }
            };
            const own = (a) => !a.taken && !a.anim && a.kind === 'cg' && a.files.length > 1;
            const dirOf = (a) => path.posix.dirname(a.files[0]);
            // Регистр в именах не важен («_beach_2», «_Beach_X»): имя альбома — по первой картинке
            const groupBy = (keyOf) => {
                const out = new Map();
                for (const a of albums.values()) {
                    if (!single(a)) continue;
                    const k = keyOf(a);
                    if (!k) continue;
                    if (!out.has(k.toLowerCase())) out.set(k.toLowerCase(), { key: k, list: [] });
                    out.get(k.toLowerCase()).list.push(a);
                }
                return out;
            };
            merge(groupBy((a) => (dirOf(a).split('/').length >= 3 ? dirOf(a) : null)), (dir) => {
                const hosts = [...albums.values()].filter((x) => own(x) && x.files.every((f) => path.posix.dirname(f) === dir));
                return hosts.length === 1 ? hosts[0] : null;
            });
            // 3) Общее начало имени — персонаж с эмоциями («Bertin_bebado», «Bertin_Feliz»), слои одной сцены
            // («event-air_ship-hair0», «event-air_ship-steam»): без последней части имени, потом без двух — если начало ещё из двух частей
            const parent = (rel, drop) => {
                const bits = path.posix.basename(rel).replace(IMAGE, '').split(/([_\-\s.@]+)/);
                const keep = bits.length - 2 * drop;
                if (keep < (drop > 1 ? 3 : 1) || !/\p{L}{2}/u.test(bits.slice(0, keep).join(''))) return null;
                return `${path.posix.dirname(rel)}/${bits.slice(0, keep).join('')}`;
            };
            for (const drop of [1, 2]) {
                merge(groupBy((a) => parent(a.files[0], drop)), (key) => {
                    const x = albums.get(key);
                    return x && own(x) ? x : null;
                });
            }
            for (const [key, a] of [...albums]) if (a.taken && !byEvent.includes(a)) albums.delete(key);
            // Что так и осталось по одной, — одним альбомом «Без сцены» в конце, по порядку имён: не сотни плиток вперемешку со сценами
            const loose = [...albums].filter(([, a]) => single(a));
            if (loose.length >= 3) {
                for (const [key] of loose) albums.delete(key);
                albums.set('loose', { key: 'loose', kind: 'cg', loose: true, w: index.screen.w, h: index.screen.h, files: loose.map(([, a]) => a.files[0]) });
            }
            // Порядок — как в игре: по имени первой картинки альбома (авторы нумеруют CG по сюжету: «01», «02», …
            // «ev012»), у склейки — по её основе. Сначала img/pictures (там CG), потом свои папки плагинов, заставки
            // — в конце, ролики movies/ — следом
            // У альбома события — по первой картинке, которая не общий фон: фон («back/Ivent_Garden») лежит под сценами
            // из разных мест сюжета, и по нему они перемешались бы с фонами по алфавиту
            const baseIn = new Map();
            for (const ev of byEvent) for (const f of new Set(ev.files.map(fileOf))) baseIn.set(f, (baseIn.get(f) || 0) + 1);
            const ownOf = (f) => {
                if (!f.startsWith(CG_PREFIX)) return f;
                const layers = built.frames[f.slice(CG_PREFIX.length)] || [];
                const own = layers.find((l) => kindOf.get(l.rel) !== 'backdrop' && (baseIn.get(l.rel) || 0) < 3);
                return (own || layers[0])?.rel || '';
            };
            const firstOf = (a) => a.files.map(a.ordered ? ownOf : fileOf).filter(Boolean).sort(collator.compare)[0] || a.key;
            const group = (rel) => (rel.startsWith('img/pictures/') ? 0 : /^img\/titles/i.test(rel) ? 2 : rel.startsWith('movies/') ? 3 : 1);
            const framesListed = await this.listedFrames(root, entries);
            // Drill_up: альбом на список кадров и на цепочку узла — сразу анимация в порядке и темпе плагина; их кадры уходят из
            // альбомов по имени (имя «Juggler01_02Sit1» склеивало девять состояний в одну кучу)
            if (drill) built.albums.push(...drillAlbums(drill.lists, albums, entries, kindOf));
            const lateCover = new Map();
            const listing = [...byEvent, ...[...albums.values()].filter((a) => !a.taken), ...built.albums];
            for (const [was, now] of uniqueKeys(listing)) {
                if (headCover.has(was)) headCover.set(now, headCover.get(was));
                if (gatheredAlbums.has(was)) gatheredAlbums.add(now);
            }
            index.albums = listing
                .map(({ taken, ordered, ...a }) => {
                    // Альбом события и анимация — в порядке показа в игре; остальные — по имени
                    const sorted = ordered || a.anim ? a.files : a.files.sort(collator.compare);
                    // Кадры подряд по именам — анимация, если события не показывают большую часть этих картинок под
                    // репликами: иначе судим по событию (варианты одежды «KD0…KD11» и страницы сцены — не анимация; боевые
                    // врезки, которые бой крутит без реплик, и петля, у которой под репликой стоит первый кадр, — анимация)
                    const listed = framesListed.some((set) => sorted.every((f) => set.has(f)));
                    // Альбом, от которого отделили «#loop», — не раскадровка, если кадры не перечислил плагин
                    const seq = !ordered && !a.anim && ['cg', 'layer', 'other'].includes(a.kind) && sorted.filter((f) => built.stillRels.has(f)).length * 2 <= sorted.length
                        && (listed || !sorted.some((f) => splitNames.has(albumKey(f)))) && isFrameSequence(sorted, (f) => sizeOfFile.get(f), listed);
                    // Обложка альбома — первая картинка его раздела, а не прозрачный слой
                    // audio — в альбоме есть ролик со звуком: плеер анимаций крутит ролики без звука, а у петель событий звук
                    // бывает (Sky Knight Chronicles — 191 из 210), и его можно включить
                    const audio = sorted.some((f) => entries.get(f)?.audio);
                    // Выбор обложки — coverPicker (выше по файлу); врезка-полоска узнаётся только по обрезке склеек, а она считается позже:
                    // обложку, которую выбрали не мы, а порядок файлов, выбираем ещё раз после обрезок (lateCover ниже)
                    const pick = coverPicker({ sorted, kind: a.kind, frames: built.frames, entries, kindOf, screen: index.screen, head: headCover.get(a.key), gathered: gatheredAlbums.has(a.key), floors: built.floors });
                    const cover = a.cover || pick();
                    if (!a.cover) lateCover.set(a.key, { pick, was: cover });
                    return { ...a, ...(audio ? { audio: true } : {}), files: sorted, cover, ...(seq ? { anim: true, fps: 8 } : {}), first: firstOf({ ...a, ordered }) };
                })
                .sort((a, b) => (!!a.loose - !!b.loose) || group(a.first) - group(b.first) || collator.compare(a.first, b.first) || collator.compare(a.key, b.key));
            // Сцены, у которых «своя» картинка общая с другими (врезки Ember & Frost — одни и те же части в десятках
            // сцен), по именам не упорядочить — имена ничего не говорят о сюжете. Тогда сцены встают на свои места в порядке
            // событий игры (у Hollowmere он совпадает с номерами сцен в названиях: 123, 152, 213, 217…)
            const evAt = index.albums.map((a, i) => (a.key.startsWith('events/') ? i : -1)).filter((i) => i >= 0);
            if (evAt.length >= 4 && new Set(evAt.map((i) => index.albums[i].first)).size < 0.7 * evAt.length) {
                const inOrder = evAt.map((i) => index.albums[i]).sort((a, b) => collator.compare(a.key, b.key));
                evAt.forEach((i, k) => { index.albums[i] = inOrder[k]; });
            }
            index.albums = index.albums.map(({ first, ...a }) => a);
            // Spine: один альбом на набор, кадр — одна анимация скелета («файл#имя»); обложка — первая страница атласа.
            // Файлы набора не в альбомах, но отдаются плееру (spineFile) — перечень в spineFiles
            for (const x of spines) {
                index.albums.push({ key: `${x.rel === '.' || !x.rel ? '' : `${x.rel}/`}${x.stem}`, kind: 'animation', w: 0, h: 0, spine: { atlas: x.atlas, skeleton: x.skeleton, pages: x.pages, version: x.version }, files: x.animations.map((n) => `${x.skeleton}#${n}`), cover: x.pages[0] });
            }
            if (spineFiles.size) index.spineFiles = [...spineFiles];
            // Live2D: кадр — одно движение модели («файл.model3.json#имя»), обложка — первый лист текстуры (в плитке — кадр, снятый
            // при первом просмотре, как у Spine: лист текстуры — части тела вперемешку). Файлы моделей и ядро не в альбомах,
            // но отдаются плееру (live2dFile) — перечень в live2dFiles. exps/motions: [имя, группа, номер] в model3.json
            for (const x of live2d) {
                index.albums.push({
                    key: `${x.rel ? `${x.rel}/` : ''}${x.stem}`, kind: 'animation', w: 0, h: 0,
                    live2d: { model: x.model, moc: x.moc, core: x.core, coreMoc: x.coreMoc, ...(x.name ? { name: x.name } : {}), motions: x.motions.map((m) => [m.name, m.group, m.i]), exps: x.exps.map((e) => e.name) },
                    files: x.motions.map((m) => `${x.model}#${m.name}`), cover: x.textures[0],
                });
            }
            if (live2dFiles.size) index.live2dFiles = [...live2dFiles];
            // Экраны игры по рисунку (galleryVision.js): альбом CG, где ни один кадр не похож на сцену, — во «Всё». Ответы —
            // из прошлого распознавания; чего нет, распознается фоном после сборки. Кадры — те же, что смотрит проход: уже
            // в итоговом порядке альбома
            let visionMissing = probes.length;
            if (probes.length) index.visionProbe = probes;
            // Кадр с полом из карты — новый адрес (frameHash), ответа по нему ещё нет: берём ответ по тому же кадру без пола (его
            // прежний адрес: целый файл у кадра из одной картинки, иначе склейка cgHash). Иначе альбом интерфейса, где кадр получил
            // комнату, до распознавания стал бы CG
            const scoreOf = (rel) => {
                const layers = rel.startsWith(CG_PREFIX) ? built.frames[rel.slice(CG_PREFIX.length)] : null;
                const own = visionKnown[this.visionKey(rel, layers ? 0 : entries.get(rel)?.size || 0, layers)];
                if (own !== undefined || !layers || !built.floors[rel.slice(CG_PREFIX.length)]) return own;
                const one = layers.length === 1 && !layers[0].cell ? visionKnown[this.visionKey(layers[0].rel, entries.get(layers[0].rel)?.size || 0, null)] : undefined;
                return one !== undefined ? one : visionKnown[this.visionKey(`${CG_PREFIX}${cgHash(layers)}`, 0, layers)];
            };
            for (const a of [...index.albums]) {
                if (a.kind !== 'cg' || a.anim || a.panel) continue;
                // Не похожи на сцену: хоть один кадр похож (или его не прочитать) — сцена; иначе нужны ответы по всем кадрам
                // Картинку из «Без сцены», под которой в одном-трёх местах говорят, не выбрасываем и с низкой оценкой: это кадр сцены
                const low = this.visionGroups(a).filter((group) => {
                    const u = a.loose && usedAt(group[0]);
                    if (u && u.says && u.from.size <= SCENE_PLACES) return false;
                    const scores = group.map(scoreOf);
                    if (scores.some((x) => x !== undefined && (x >= VISION_SCENE || x === VISION_FAILED))) return false;
                    if (scores.some((x) => x === undefined)) { visionMissing++; return false; }
                    return true;
                });
                if (!low.length) continue;
                // «Без сцены»: в «Прочее» уходят только такие картинки, остальные — по-прежнему CG
                const out = new Set(low.flat());
                if (a.loose && a.files.some((f) => !out.has(f))) {
                    const files = a.files.filter((f) => out.has(f));
                    index.albums.push({ ...a, key: `${a.key}#other`, kind: 'other', screen: true, files });
                    a.files = a.files.filter((f) => !out.has(f));
                    continue;
                }
                a.kind = 'other';
                a.screen = true;
            }
            // Кадры альбома события, под которыми шла параллельная страница, которую включила сцена: снимок экрана с ней
            // (врезка с петлёй под ней, комната с героиней). Всё остальное — кому что досталось, порядок, обложка,
            // распознавание — уже решено по кадрам самой сцены, как без страниц: здесь меняются только файлы альбома.
            // plain — кадр видели и без страницы: он остаётся первым
            for (const a of index.albums) {
                const plan = shotPlan.get(a.key);
                if (!plan || a.panel) continue;
                a.files = [...new Set(a.files.flatMap((f) => { const s = plan.get(f); return s ? [...(s.plain ? [f] : []), ...s.files] : [f]; }))];
                const c = a.cover && plan.get(a.cover);
                if (c && !c.plain) a.cover = c.files[0];
            }
            // Раздача сцен альбомам после распознавания: каждый проход в своём try/catch, общий реестр hosted (номер сцены →
            // ключ альбома, куда её отдали). Порядок проходов: сначала i12 (альбомы по имени), следующие — после него.
            const hosted = new Map();
            const sourceOf = new Map();       // альбом не события → событие, чью сцену он играет (порядок сцен)
            const framesBefore = new Set(Object.keys(built.frames));
            // Сценарий сцены — её альбому по имени (nameScenes). Альбомы не меняются: только флаг script и файл сценария.
            // Ошибка здесь — без этих сценариев, остальная сборка как была
            if (nameScenes.size) {
                try {
                    const alive = new Set(albums.values());
                    // Ключ → альбом оглавления; два альбома с одним ключом (слияние «key#») — не знаем, который наш
                    const finalOf = new Map();
                    for (const a of index.albums) finalOf.set(a.key, finalOf.has(a.key) ? null : a);
                    // Картинку сравниваем по имени, как её зовёт команда (путь в img/pictures без расширения): копии «x.png» и
                    // «x.rpgmvp» — одна картинка. Не из img/pictures — команды её не показывают
                    const nameOf = (rel) => (rel.startsWith('img/pictures/') ? rel.slice('img/pictures/'.length).replace(IMAGE, '').toLowerCase() : '');
                    // Целая картинка шага — по имени, без записи склеек (stepFile записывает склейку — для отказа это лишнее)
                    const wholeName = (item) => {
                        if (!item) return '';
                        if (!item.layers) return lower(item.name);
                        const layers = item.layers.filter((l) => built.pics.has(lower(l.name)));
                        return layers.length === 1 && !layers[0].cell ? lower(layers[0].name) : '';
                    };
                    const picItems = scenes.shownItems;
                    // Имя целой картинки → сцены, у которых она в кадрах (любая ветка) или названа: варианты сцены и чужие показы
                    const showers = new Map();
                    items.forEach((list, gj) => {
                        for (const e of list) {
                            const n = !e.layers && nameOf(e.file);
                            if (n) { if (!showers.has(n)) showers.set(n, new Set()); showers.get(n).add(gj); }
                        }
                    });
                    // Остановка плеера: реплика с текстом (scene() пустые окна и одни коды «\M[…]» пропускает) или выбор. Без
                    // остановок плеер сразу в конце сцены — кнопка была бы пустой
                    const visible = (x) => x.k === 'choice'
                        || (x.k === 'say' && (!!scenes.speech(x.l || [], x.n || '', x.v || {}).text || (x.l || []).some((l) => /\\n\[\d+\]/i.test(l))));
                    // Результат копим и применяем после цикла: ошибка на середине даёт «всё или ничего», не зависит от порядка
                    const given = [];
                    for (const [album, gi] of nameScenes) {
                        const a = !album.taken && alive.has(album) ? finalOf.get(album.key) : null;
                        if (!a || a.kind !== 'cg' || a.anim || a.screen || a.loose || a.panel || a.spine || scripts.has(a.key) || given.some((x) => x[0] === a.key)) {
                            continue;
                        }
                        const g = built.groups[gi];
                        const shown = new Set(g.script.flatMap(picItems).map(wholeName).filter(Boolean));
                        const main = new Set(items[gi].filter((e) => !e.alt && !e.layers).map((e) => nameOf(e.file)));
                        // Картинку альбома, под которой сцена крутит анимацию с кадрами из другого альбома («Анимации»), шаг сценария
                        // не называет: показ — это сама анимация. Для неё картинки главной ветки сцены считаем показанными
                        const albumNames = new Set(a.files.map(nameOf));
                        const covered = g.script.some((x) => x.k === 'anim' && !picItems(x).some((it) => albumNames.has(wholeName(it))));
                        if (covered) for (const n of main) if (albumNames.has(n)) shown.add(n);
                        // Картинка альбома для этой сцены — как в раздаче выше (главная ветка важнее варианта): mine — её
                        // показывает шаг сценария; own — она у сцены на главной ветке (или названа), потом — только в других
                        // ветках сцены, если на главной её не показывает никто; foreign — её показывают другие события: на
                        // главной ветке (usesOf) или в любой ветке другой сцены (повтор в комнате воспоминаний, меню выбора).
                        // Кого не показывает никто — ничья
                        let mine = 0, own = 0, foreign = 0;
                        for (const n of a.files.map(nameOf)) {
                            if (!n) continue;
                            if (shown.has(n)) mine++;
                            else if (main.has(n)) own++;
                            else if ((usesOf.get(n) || 0) >= 1) foreign++;
                            else if (showers.get(n)?.has(gi)) own++;
                            else if (showers.has(n)) foreign++;
                        }
                        // Сцена — хозяйка альбома: показывает его картинки, у неё их больше, чем у всех других событий вместе
                        // (поровну — альбом общий, кнопка была бы у одной из сцен наугад), и плееру есть где остановиться
                        const ok = mine >= 1 && mine + own > foreign && g.script.some(visible);
                        if (ok) given.push([a.key, gi, stepsOf(g.script), a, g.title]);
                    }
                    for (const [key, gi, steps, a, title] of given) {
                        scripts.set(key, steps);
                        sourceOf.set(key, built.groups[gi].id);
                        if (!hosted.has(gi)) hosted.set(gi, key);
                        // Альбом по имени файла («CG/kr0203») зовётся по файлу — вкладке «Сцены» нужно название сцены из игры
                        if (title) a.title = title;
                    }
                } catch (e) {
                    trouble.note('сценарии альбомов по имени', e);
                    console.warn(`[Галерея] ${id}: сценарии альбомов по имени: ${e.message}`);
                }
            }
            // Сцены из одних роликов (i07-B): гости альбома анимации или ролика, где лежат их ролики. Кандидаты — события без
            // группы (analyze.vscenes) и группы, которым не достался альбом (g.vscene). Тем же проходом — сцены с анимацией
            // (analyze.ascenes и группы без альбома, у которых кадры — анимация): гости альбома, где крутятся их кадры, и
            // позднее событие, чьи картинки целиком в альбоме более раннего, — гость этого альбома (у него может быть своя
            // сцена, она тогда идёт первой). Реестр hosted не даёт отдать сцену
            // второй раз: группу, чей сценарий уже получил альбом по имени (проход выше), здесь пропускаем. Следующий проход
            // (Spine) — после этого. Ошибка здесь гостей отменяет целиком, альбомы остаются как были
            const guests = new Map();
            // Гости, чьи шаги переводим в самом конце, после веток выбора (finishRoutes): их склейки не должны встать раньше прежних и сменить им обрезку
            const lateGuests = [];
            // Сцены, которым в альбоме не хватило места (SCENES_MAX): альбом → сколько. Список без них выглядит полным — пишем в журнал и в отметки сборки
            const crowded = new Map();
            const crowd = (key) => crowded.set(key, (crowded.get(key) || 0) + 1);
            // Плитка гостя — первый кадр из f: ставим вперёд тот, что сцена и правда показывает. Её экраны сложились иначе (под анимацией другая
            // комната) — кадр, где больше всего её же картинок, а не любой кадр альбома
            const layersIn = (f) => (f.startsWith(CG_PREFIX) ? (built.frames[f.slice(CG_PREFIX.length)] || []).map((l) => l.rel) : [f]);
            const leadFirst = (a, f, script) => {
                if (f.length < 2) return f;
                const items = script.flatMap((x) => (x.k === 'pic' ? [x.item] : x.k === 'anim' ? x.items || [] : [])).filter(Boolean);
                const files = new Set(items.map((it) => stepFile(it, true, false, true)));
                const pics = new Set(items.flatMap((it) => it.layers || [it]).map((l) => built.pics.get(lower(l.name || ''))));
                const near = (i) => (files.has(a.files[i]) ? Infinity : layersIn(a.files[i]).filter((rel) => pics.has(rel)).length);
                const k = f.reduce((best, i) => (near(i) > near(best) ? i : best), f[0]);
                return [k, ...f.filter((i) => i !== k)];
            };
            try {
                const lines = (steps) => steps.filter((x) => x.k === 'say').map((x) => JSON.stringify(x.l));
                const inside = (x, y) => { if (!x.length || x.length > y.length) return false; for (let i = 0; i + x.length <= y.length; i++) { let k = 0; while (k < x.length && x[k] === y[i + k]) k++; if (k === x.length) return true; } return false; };
                const vidsOf = (steps) => new Set(steps.flatMap((x) => (x.k === 'vid' ? x.v.map((v) => v.f) : [])));
                // Кадры анимаций сценария — файлы альбома или склейки; без записи склеек (сцена может никому не достаться)
                const framesOf = (script) => [...new Set(script.flatMap((x) => (x.k === 'anim' && (!x.par || x.sole) && Array.isArray(x.items) ? x.items.map((it) => stepFile(it, true, false, true)) : [])).filter(Boolean))];
                // Сцену уже играет альбом (события или по имени): её реплики — подряд внутри его сценария, это не меньше
                // половины его реплик, и её ролики там есть (событие зовёт её и добавляет пару реплик)
                const played = [...scripts.values()].map((x) => ({ seq: lines(x), vids: vidsOf(x) })).filter((x) => x.seq.length);
                for (const x of played) x.set = new Set(x.seq);
                // Не копия: событие говорит своё, а потом зовёт сцену, у которой уже есть альбом. Показанная сцена вся внутри, и сверх неё —
                // от LATE_LINES реплик, которых нет ни в одном альбоме: выбросить её — потерять вступление. Такие — в конце очереди (wide):
                // они только добавляют, а копию, которая входит и без них, не вытесняют
                const shown = new Set(played.flatMap((x) => x.seq));
                const wider = (c, x) => x.seq.every((l) => c.set.has(l)) && [...c.set].filter((l) => !shown.has(l)).length >= scenes.LATE_LINES;
                const hosts = index.albums.filter((a) => !a.key.startsWith('events/') && !a.spine && !a.live2d && (a.kind === 'animation' || a.kind === 'video') && !scripts.has(a.key));
                const holder = new Map();
                hosts.forEach((a, k) => { for (const f of a.files) if (VIDEO.test(f) && !holder.has(f)) holder.set(f, []); for (const f of a.files) if (holder.has(f)) holder.get(f).push(k); });
                // Кадры анимаций из событий (не петли страниц «#par»): файл → хозяева-анимации, где он лежит
                const frameHolder = new Map();
                hosts.forEach((a, k) => { if (a.anim && !a.key.endsWith('#par')) for (const f of a.files) { if (!frameHolder.has(f)) frameHolder.set(f, []); frameHolder.get(f).push(k); } });
                // Та же сцена в двух событиях (копия в комнате воспоминаний с вопросом «посмотреть?», то же событие на двух
                // картах): реплики под её роликами (core) одной — подряд внутри другой, короче не больше чем вдвое, и своих
                // роликов у меньшей нет сверх тех, что у большей. Из копий — та, где меньше реплик вокруг сцены
                const sub = (x, y) => x.every((f) => y.includes(f));
                // Сцена без роликов (анимация, позднее событие) — копия по репликам: кадры у копии могут сложиться иначе, а
                // «воспоминание» из комнаты воспоминаний теряет или меняет пару реплик посередине — подряд внутри чужой сцены
                // оно уже не лежит. Копия — когда общих разных реплик не меньше четырёх пятых у более длинной сцены (половина —
                // уже другая сцена с тем же началом: вторая половина её собственная)
                const framed = (c) => c.anim || c.late !== undefined;
                const alike = (x, y) => { const a = x instanceof Set ? x : new Set(x), b = y instanceof Set ? y : new Set(y); let n = 0; for (const l of a) if (b.has(l)) n++; return n >= 2 && n * 5 >= Math.max(a.size, b.size) * 4; };
                const same = (x, y) => { const [m, n] = x.core.length <= y.core.length ? [x, y] : [y, x]; return framed(m) || framed(n) ? alike(m.set || m.core, n.set || n.core) : m.core.length * 2 >= n.core.length && inside(m.core, n.core) && sub(m.own, n.own); };
                const reps = [], wide = [];
                const add = (c, from = 0) => {
                    // Из копий — с названием из имени события (не «Посмотреть сцену?..»), потом — где меньше реплик вокруг сцены
                    const rank = [c.named ? 0 : 1, lines(c.script).length - c.core.length];
                    const k = reps.findIndex((r) => same(r.c, c));
                    if (k < 0) reps.push({ c, rank }); else if (k >= from && (rank[0] < reps[k].rank[0] || (rank[0] === reps[k].rank[0] && rank[1] < reps[k].rank[1]))) reps[k] = { c, rank };
                };
                let already = 0;
                const anims = (built.ascenes || []).map((c) => ({ ...c, anim: true }));
                for (const c of [...(built.vscenes || []), ...anims, ...homeless].sort((x, y) => (x.at ?? 0) - (y.at ?? 0))) {
                    if (c.gi !== undefined && hosted.has(c.gi)) { already++; continue; }
                    // Кадры сцены с анимацией — её собственные «ролики» для сравнения копий
                    if (!c.own) c.own = c.anim ? framesOf(c.script) : [];
                    if (framed(c)) c.set = new Set(c.core);
                    // Сцену с анимацией и позднее событие узнаём по репликам: кадры в сценарии могли сложиться иначе
                    const had = played.filter((x) => (framed(c) ? alike(c.set, x.set) : c.core.length * 2 >= x.seq.length && inside(c.core, x.seq) && c.own.every((f) => x.vids.has(f))));
                    if (!had.length) add(c); else if (framed(c) && had.every((x) => wider(c, x))) wide.push(c);
                }
                const first = reps.length;
                for (const c of wide) add(c, first);
                const given = new Map();
                for (const { c } of reps) {
                    // Хозяин — альбом, где больше всего её собственных роликов (кадров анимации — не меньше двух); поровну — тот,
                    // чей ключ начинается с «scenes/<событие>/»
                    const home = c.anim ? frameHolder : holder;
                    const own = c.own.filter((f) => home.has(f));
                    let a = null;
                    if (own.length >= (c.anim ? 2 : 1)) {
                        const score = new Map();
                        for (const f of own) for (const k of home.get(f)) score.set(k, (score.get(k) || 0) + 1);
                        const pre = `scenes/${c.id.replace(/p\d+$/, '')}/`;
                        const best = [...score].sort((x, y) => y[1] - x[1] || (hosts[y[0]].key.startsWith(pre) ? 1 : 0) - (hosts[x[0]].key.startsWith(pre) ? 1 : 0) || x[0] - y[0])[0];
                        a = hosts[best[0]];
                    } else if (c.late !== undefined && eventKey.has(c.late) && c.lines >= scenes.LATE_LINES && scripts.has(eventKey.get(c.late))) {
                        // Позднее событие — гость альбома раннего: если в нём не меньше десяти реплик (короче — реплика у двери,
                        // не вторая сцена) и у альбома-хозяина уже есть своя сцена (иначе гость стал бы его единственной «сценой»
                        // с чужим названием). Два альбома с одним ключом — не знаем, который наш
                        const mine = index.albums.filter((x) => x.key === eventKey.get(c.late));
                        if (mine.length === 1 && !mine[0].spine) { a = mine[0]; own.length = 0; own.push(...a.files); }
                    }
                    if (!a) continue;
                    const list = given.get(a.key) || [];
                    if (list.length >= SCENES_MAX) { crowd(a.key); continue; }
                    // Одинаковые названия различаем номером: «Сцена (2)»
                    const twins = list.filter((x) => x.base === c.title).length;
                    list.push({ base: c.title, t: twins ? `${c.title} (${twins + 1})` : c.title, f: leadFirst(a, own.map((f) => a.files.indexOf(f)).filter((i) => i >= 0), c.script), steps: stepsOf(built.branch(c.id, c.script)), id: c.id });
                    given.set(a.key, list);
                }
                for (const [key, list] of given) { guests.set(key, list); for (const x of list) hosted.set(x.id, key); }
                if (already) console.log(`Сцены-гости ${id}: уже отданы альбомам по имени: ${already}`);
            } catch (e) {
                guests.clear();
                trouble.note('сцены-гости', e);
                console.warn(`[Галерея] ${id}: сцены-гости не собрались: ${e.message}`);
            }
            // Сцена, чьи картинки целиком ушли в её же анимацию (поршень на всю сцену: своего альбома у неё нет, а гостем её не взяли —
            // реплик мало или нет вовсе), — сценарий альбома этой анимации: строка сцены и плеер остаются при ней, картинки — в
            // «Анимациях». Альбом с ключом-двойником или уже со сценарием не трогаем. Ошибка здесь — без этих сценариев, остальное цело
            // Сцену, которую уже играет другой альбом (та же сцена другой страницей события или общим событием, что зовёт бой: четыре
            // пятых разных реплик общие, как у гостей выше), второй раз не отдаём — иначе в «Сценах» две строки одной сцены
            try {
                const once = new Map();
                for (const a of index.albums) once.set(a.key, once.has(a.key) ? null : a);
                const said = (steps) => new Set(steps.filter((x) => x.k === 'say').map((x) => JSON.stringify(x.l)));
                // Сценарий альбома, которого уже нет (placed ниже), не в счёт: сцена была бы копией самой себя
                const have = [...[...scripts].filter(([k]) => once.has(k)).map(([, x]) => x), ...[...guests.values()].flat().map((x) => x.steps || [])].map(said).filter((x) => x.size);
                const copy = (set) => have.some((x) => { let n = 0; for (const l of set) if (x.has(l)) n++; return n >= 2 && n * 5 >= Math.max(set.size, x.size) * 4; });
                // Сцены, чья анимация — в альбоме, где уже играет другая: гости этого альбома (ниже, когда все альбомы розданы)
                const more = [];
                const give = (key, sid, script, gi, title) => {
                    const a = once.get(key);
                    if (!a || !a.anim || hosted.has(sid) || (gi !== undefined && hosted.has(gi))) return;
                    // Альбом, которому уже достались сцены-гости, — их хозяин: своя сцена встала бы первой и повторила бы гостя
                    if (scripts.has(key) || guests.has(key)) { more.push({ a, sid, script, gi, title }); return; }
                    // Реплики — по сырому сценарию: stepsOf пишет склейки кадров, а сцена-копия их не получает
                    const set = said(script);
                    if (copy(set)) return;
                    scripts.set(key, stepsOf(script));
                    sourceOf.set(key, sid);
                    if (set.size) have.push(set);
                    hosted.set(sid, key);
                    if (gi !== undefined) hosted.set(gi, key);
                };
                for (const c of built.clipScenes || []) give(c.key, c.id, c.script);
                const clipAlbums = built.clipAlbums || new Map();
                // Группа без своего альбома (её картинки забрала анимация): смена двух картинок — любая, клип — сцена с репликами.
                // Только страница, чей клип в альбоме: молитва со страницы 0 под альбомом анимации со страниц 2–3 того же события
                // открывала бы чужой разговор, где нет ни одного кадра альбома
                // Альбом события был, но его единственную склейку (остальные картинки — в анимации) забрал большой альбом с той же основой:
                // альбома уже нет, и сцена — тоже без альбома
                const placed = (gi) => eventKey.has(gi) && once.has(eventKey.get(gi));
                built.groups.forEach((g, gi) => {
                    if (!g.script || placed(gi) || talkDropped.includes(g)) return;
                    const c = clipAlbums.get(String(g.id).replace(/p\d+$/, ''));
                    if (c && c.pages.has(g.id) && (c.swaps.has(g.id) || scenes.readable(g.script) >= scenes.ASCENE_LINES)) give(c.key, g.id, g.script, gi, g.title);
                });
                // Анимация сцены — повтор чужой, своего альбома у неё нет: после всех своих, в альбом той же петли, если он ещё без сценария
                for (const c of built.clipTwins || []) {
                    const gi = built.groups.findIndex((g) => g.id === c.id);
                    const script = c.script || (gi >= 0 && !placed(gi) && !talkDropped.includes(built.groups[gi]) ? built.groups[gi].script : null);
                    if (script && scenes.readable(script) >= scenes.ASCENE_LINES) give(c.key, c.id, script, gi >= 0 ? gi : undefined, gi >= 0 ? built.groups[gi].title : c.title);
                }
                // Сцена без альбома, чью CG делят её же копии (analyze: art — сплошные CG, под которыми идёт её разговор), — гость альбома, где этих CG
                // больше всего: сами картинки или склейки на них. Кучка разных картинок (loose) и панель хозяином не бывают
                const holders = new Map();
                const drawn = new Set();       // картинки сцен: файлы альбомов CG и анимаций, основы их склеек
                for (const a of once.values()) {
                    if (!a || !['cg', 'animation'].includes(a.kind) || a.loose || a.spine || a.live2d) continue;
                    const rels = new Set(a.files.map((f) => layersIn(f)[0]));
                    for (const rel of rels) drawn.add(rel);
                    if (a.panel) continue;
                    // Альбом, названный по событию, без своей сцены: гость стал бы его единственной «сценой» под чужим названием (как у поздних
                    // событий выше)
                    if (/^(?:events|scenes)\//.test(a.key) && !scripts.has(a.key) && !guests.has(a.key)) continue;
                    for (const rel of rels) (holders.get(rel) || holders.set(rel, []).get(rel)).push(a);
                }
                const byPlace = (x, y) => (x.at ?? Infinity) - (y.at ?? Infinity);
                const homes = built.groups.map((g, gi) => ({ ...g, gi, at: g.srcAt, named: g.srcNamed })).filter((g) => g.script && !placed(g.gi) && !talkDropped.includes(built.groups[g.gi]));
                const arts = [...homes, ...(built.ascenes || []), ...(built.orphans || [])].filter((c) => c.art).sort((x, y) => (y.named ? 1 : 0) - (x.named ? 1 : 0) || byPlace(x, y));
                for (const c of arts) {
                    const score = new Map();
                    for (const n of c.art) for (const a of holders.get(built.pics.get(lower(n))) || []) score.set(a, (score.get(a) || 0) + 1);
                    const a = [...score].sort((x, y) => y[1] - x[1])[0]?.[0];
                    if (a) more.push({ a, sid: c.id, script: c.script, gi: c.gi, title: c.title });
                }
                // Гость — сцена со своим разговором: от LATE_LINES реплик под картинкой, которых нет ни в одной другой сцене, и в ветках её выбора
                // тоже (меньше — та же сцена ещё раз или реплика у двери). Сравниваем по буквам: та же реплика с другим знаком в конце или
                // другим портретом в тексте — не своя, а под лицом говорящего или фоном — разговор, не сцена. Альбом и его первая сцена
                // прежние: гости встают в конец списка
                const letters = (x) => x.l.join('').replace(/\\[a-z_]+\s*(?:\[[^\]]*\]|<[^>]*>)?/gi, '').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
                const told = new Set();
                const tell = (script) => { for (const x of script || []) { if (x.k === 'say') told.add(letters(x)); for (const r of x.routes || []) tell(r.script); } };
                for (const x of [...[...scripts].filter(([k]) => once.has(k)).map(([, x]) => x), ...[...guests.values()].flat().map((x) => x.steps)]) tell(rawOf.get(x) || x);
                const own = (script) => {
                    const face = built.faces.get(script);
                    const out = new Set();
                    let on = false;
                    for (const x of script) {
                        if (x.k === 'pic') on = !!x.item && (x.item.layers || [x.item]).some((l) => drawn.has(built.pics.get(lower(l.name))));
                        else if (x.k === 'anim' || x.k === 'back') on = true;
                        else if (x.k === 'gone') on = false;
                        else if (on && x.k === 'say' && scenes.readable([x]) && !face?.has(JSON.stringify(x.l)) && !told.has(letters(x))) out.add(letters(x));
                    }
                    return out.size;
                };
                const fits = (script) => !copy(said(script)) && own(script) >= scenes.LATE_LINES;
                const join = ({ a, sid, script, title, fresh = false }) => {
                    const list = guests.get(a.key) || [];
                    if (!fits(script)) return false;
                    if (list.length >= SCENES_MAX) { crowd(a.key); return false; }
                    const base = scenes.guestTitle(title, script);
                    const twins = list.filter((x) => x.base === base).length + (scripts.has(a.key) && (a.title || keyName(a.key)) === base ? 1 : 0);
                    // Какие кадры альбома показывает сцена; сложились иначе (под анимацией другая комната) — весь альбом: картинки те же
                    const seen = new Set(script.flatMap((x) => (x.k === 'pic' ? [x.item] : x.k === 'anim' ? x.items : [])).filter(Boolean).map((it) => stepFile(it, true, false, true)));
                    const all = a.files.map((_, i) => i);
                    const f = all.filter((i) => seen.has(a.files[i]));
                    const guest = { base, t: twins ? `${base} (${twins + 1})` : base, f: f.length ? f : leadFirst(a, all, script), steps: null, id: sid, late: true, fresh };
                    list.push(guest);
                    // Другой ход пришёл уже со своими ветками: branch достраивает по главному ходу и подменил бы им этот
                    lateGuests.push({ guest, raw: fresh ? script : built.branch(sid, script) });
                    guests.set(a.key, list);
                    have.push(said(script));
                    tell(script);
                    return true;
                };
                for (const c of more) {
                    if (hosted.has(c.sid) || (c.gi !== undefined && hosted.has(c.gi)) || !join(c)) continue;
                    hosted.set(c.sid, c.a.key);
                    if (c.gi !== undefined) hosted.set(c.gi, c.a.key);
                    await beat();    // ветки выбора гостя (join → branch) — до SCENE_ROUTES_MS
                }
                // Другой ход сцены: событие, где большой кусок разговора лежит в «иначе» («Если героиня уже бывала здесь»), прокручиваем ещё раз с
                // состоянием начала игры. Своих реплик набралось — гость того же альбома, с тем же названием и номером. Сначала — без веток выбора:
                // подходит ли сцена, видно по главному пути, а ветки стоят дороже его в десятки раз, и у сцены без «Если» второй ход — тот же
                const played = new Map([...hosted].filter(([sid]) => typeof sid === 'string').map(([sid, key]) => [sid, { key }]));
                built.groups.forEach((g, gi) => { const key = placed(gi) ? eventKey.get(gi) : hosted.get(gi); if (g.script && key) played.set(g.id, { key, title: g.title, script: g.script, panel: !!g.panel }); });
                for (const c of [...(built.clipScenes || []), ...(built.clipTwins || []), ...(built.ascenes || []), ...(built.orphans || [])]) if (c.script && played.has(c.id) && !played.get(c.id).script) Object.assign(played.get(c.id), { title: c.title, script: c.script });
                for (const [sid, { key, title, script: base, panel }] of played) {
                    const a = once.get(key);
                    if (!base || !built.unsaid.has(sid) || !a || !['cg', 'animation'].includes(a.kind) || a.spine || a.live2d) continue;
                    await beat();
                    let script = built.dress(sid, base.map(({ routes, e, ...x }) => x), scenes.FRESH, panel);
                    if (script && fits(script) && (guests.get(key) || []).length < SCENES_MAX && base.some((x) => x.routes || x.e)) script = built.dress(sid, base, scenes.FRESH, panel);
                    if (script) join({ a, sid, script, title: title || a.title || keyName(a.key), fresh: true });
                }
            } catch (e) {
                trouble.note('сцены анимаций', e);
                console.warn(`[Галерея] ${id}: сцены анимаций не собрались: ${e.message}`);
            }
            // Сцены альбомов Spine (i11d): событие без картинок, где идёт скелет набора и реплики под ним, — сценарий альбома этого
            // набора. Альбомы и файлы не меняются: только флаг script. Ошибка здесь — без этих сценариев, остальное цело
            try {
                for (const sc of built.spineScenes || []) {
                    const a = index.albums.find((x) => x.spine && x.spine.skeleton === sc.set);
                    if (!a || scripts.has(a.key) || hosted.has(sc.id)) continue;
                    scripts.set(a.key, stepsOf(sc.script));
                    sourceOf.set(a.key, sc.id);
                    hosted.set(sc.id, a.key);
                }
            } catch (e) {
                trouble.note('сцены Spine', e);
                console.warn(`[Галерея] ${id}: сцены альбомов Spine не собрались: ${e.message}`);
            }
            // Сцены альбомов Live2D: событие, где на экране модель (картинки — только фон) и под ней идут реплики, — гость альбома
            // этой модели. На модель их несколько, поэтому, как у остальных гостей, каждая своим номером. Копия (то же событие в комнате
            // воспоминаний, на другой карте) — те же модели и движения, число реплик то же с запасом на перевод: показываем одну,
            // где реплик под моделью больше, потом — ранняя. Ошибка здесь — без этих сцен, остальное цело (сцены Spine и Live2D собираются по-разному)
            try {
                const byAlbum = new Map();
                for (const sc of built.l2dScenes || []) {
                    const a = index.albums.find((x) => x.live2d && x.live2d.model === sc.set);
                    if (!a || hosted.has(sc.id)) continue;
                    if (!byAlbum.has(a.key)) byAlbum.set(a.key, { a, list: [] });
                    byAlbum.get(a.key).list.push(sc);
                }
                for (const [key, { a, list }] of byAlbum) {
                    const reps = [];
                    for (const c of list.sort((x, y) => x.at - y.at)) {
                        const k = reps.findIndex((r) => r.sig === c.sig && Math.abs(r.says - c.says) * 10 <= Math.max(r.says, c.says));
                        if (k < 0) reps.push(c); else if (c.under > reps[k].under) reps[k] = c;
                    }
                    const mine = guests.get(key) || [];
                    for (const c of reps.sort((x, y) => x.at - y.at)) {
                        if (mine.length >= SCENES_MAX) { crowd(key); continue; }
                        const twins = mine.filter((x) => x.base === c.title).length;
                        const used = new Set(c.script.filter((x) => x.k === 'l2d' && !x.off && x.s === c.set).flatMap((x) => x.a));
                        mine.push({ base: c.title, t: twins ? `${c.title} (${twins + 1})` : c.title, f: [...used].map((n) => a.files.indexOf(`${c.set}#${n}`)).filter((i) => i >= 0), steps: stepsOf(c.script), id: c.id });
                        hosted.set(c.id, key);
                    }
                    if (mine.length) guests.set(key, mine);
                }
            } catch (e) {
                trouble.note('сцены Live2D', e);
                console.warn(`[Галерея] ${id}: сцены альбомов Live2D не собрались: ${e.message}`);
            }
            for (const [key, n] of crowded) {
                trouble.limit('сцены альбома', n);
                console.log(`[Галерея] ${id}: в альбоме «${key}» уже ${SCENES_MAX} сцен-гостей, не вошло: ${n}`);
            }
            // Склейки, которые добавили сценарии блока выше, и склейки только от движения в сценариях (кадры анимаций, экраны
            // у затемнений): рамку им меряем и обрезку считаем после остальных (см. ниже)
            const hostedFrames = new Set([...Object.keys(built.frames).filter((h) => !framesBefore.has(h)), ...decorFrames]);
            // Кадры панелей: у них рамку меряем и у деталей, а не только у основы
            const plainHashes = new Set(index.albums.filter((a) => !a.panel).flatMap((a) => a.files).filter((f) => f.startsWith(CG_PREFIX)).map((f) => f.slice(CG_PREFIX.length)));
            // И портреты разговора, ушедшие из альбомов уцелевших групп: сцена показывает их рядом с кадрами альбома, и обрезка у них
            // прежняя — основа-прямоугольник, иначе кадр прыгал бы между обрезанным и целым
            const panelFrames = [...new Set([...index.albums.filter((a) => a.panel).flatMap((a) => a.files).filter((f) => f.startsWith(CG_PREFIX)).map((f) => f.slice(CG_PREFIX.length)),
                ...probes.flat().map((f) => f.slice(CG_PREFIX.length)), ...[...leftTalk].filter((h) => built.frames[h])])].filter((h) => !plainHashes.has(h));
            // Основы склеек с прозрачностью, у которых рамки ещё нет (замер прошлых версий), — домериваем: только они
            // нужны для обрезки врезок. И детали панелей на холсте во весь экран: окно панели — рамка основы и деталей вместе
            const canvasOf = (e) => e && e.w >= 0.95 * index.screen.w && e.h >= 0.95 * index.screen.h;
            // Склейки сценариев блока выше меряем и обрезаем отдельно, после остальных: рамка, снятая с их основы, не должна
            // менять обрезку склеек альбомов (слой на весь экран с рамкой уже не «холст без рамки» — окно разрастается до экрана)
            const needBox = [...new Set([...Object.entries(built.frames).filter(([h]) => !hostedFrames.has(h)).map(([, layers]) => layers[0]?.rel),
                ...panelFrames.flatMap((h) => (built.frames[h] || []).slice(1).map((l) => l.rel).filter((rel) => canvasOf(entries.get(rel))))])]
                .filter((rel) => { const e = rel && entries.get(rel); return e && e.alpha && !e.box && !(e.opaque >= OPAQUE_BASE); });
            await pool(needBox, 3, measureBox);
            // Слепые слои врезки: прозрачный слой на холсте без рамки (кадры анимации поверх окна) окном не учтён — обрезка по
            // остальным слоям его бы срезала. У кадров, где окно и так меньше предела, меряем такие слои тоже
            {
                const plainLayer = (l) => !l.cell && !l.o && Number(l.zx ?? 100) === 100 && Number(l.zy ?? 100) === 100;
                const canvasLayer = (l, le) => le && !(Number(l.x) || 0) && !(Number(l.y) || 0) && le.w >= 0.95 * index.screen.w && le.h >= 0.95 * index.screen.h;
                const blind = new Set();
                for (const layers of Object.values(built.frames)) {
                    const e = layers[0] && entries.get(layers[0].rel);
                    if (!e || !e.box || layers.length < 2 || !layers.every(plainLayer)) continue;
                    if (layers.slice(1).some((l) => { const le = entries.get(l.rel); return !le?.box && !canvasLayer(l, le); })) continue;
                    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
                    for (const l of layers) {
                        const le = entries.get(l.rel);
                        if (!le || !le.box) continue;
                        x0 = Math.min(x0, (Number(l.x) || 0) + le.box[0] * le.w); y0 = Math.min(y0, (Number(l.y) || 0) + le.box[1] * le.h);
                        x1 = Math.max(x1, (Number(l.x) || 0) + le.box[2] * le.w); y1 = Math.max(y1, (Number(l.y) || 0) + le.box[3] * le.h);
                    }
                    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(index.screen.w, x1); y1 = Math.min(index.screen.h, y1);
                    if (!(x1 > x0 && y1 > y0) || (x1 - x0) * (y1 - y0) > CROP_MAX * index.screen.w * index.screen.h) continue;
                    for (const l of layers.slice(1)) if (needsBox(l.rel)) blind.add(l.rel);
                }
                await pool([...blind], 3, measureBox);
            }
            // Врезка: основа — окно на пустом холсте во весь экран («cutin/Hero_Back_D» у Ember & Frost: 29 %
            // экрана слева), в игре под ним карта. Кадр обрезаем по окну, иначе он — маленький прямоугольник на чёрном.
            // Только если над основой нет других CG (их рамку не знаем — могли бы обрезать)
            const panelSet = new Set(panelFrames);
            const cropWindow = (hash, layers) => {
                const base = layers[0];
                const e = base && entries.get(base.rel);
                // Склейка из одного слоя (бледная картинка сценария на весь экран) — не врезка: её не обрезаем
                if (!e || !e.box || layers.length < 2 || base.cell || base.o || Number(base.zx ?? 100) !== 100 || Number(base.zy ?? 100) !== 100) return;
                // У каждого слоя — рамка и нет масштаба: слой без рамки (даже холст во весь экран — кадры анимации поверх окна)
                // мог бы выйти за окно, и обрезка срезала бы его; сдвинутый, увеличенный слой тоже
                const plain = (l) => !l.cell && !l.o && Number(l.zx ?? 100) === 100 && Number(l.zy ?? 100) === 100;
                if (layers.slice(1).some((l) => { const le = entries.get(l.rel); return !plain(l) || !le?.box; })) return;
                let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
                for (const l of layers) {
                    const le = entries.get(l.rel);
                    if (!le || !le.box || l.cell || l.o || Number(l.zx ?? 100) !== 100 || Number(l.zy ?? 100) !== 100) continue;
                    // Панель: эффект на весь экран (линии, вспышка, фильтр: рамка [0, 0, 1, 1]) окна не задаёт — окно рисует основа
                    // (SCG/SH у Ashen Crown: окно посреди чёрной плитки 1440×900)
                    if (l !== base && panelSet.has(hash) && le.box[2] - le.box[0] >= 0.9 && le.box[3] - le.box[1] >= 0.9) continue;
                    const lx = Number(l.x) || 0, ly = Number(l.y) || 0;
                    x0 = Math.min(x0, lx + le.box[0] * le.w); y0 = Math.min(y0, ly + le.box[1] * le.h);
                    x1 = Math.max(x1, lx + le.box[2] * le.w); y1 = Math.max(y1, ly + le.box[3] * le.h);
                }
                x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
                x1 = Math.min(index.screen.w, Math.ceil(x1)); y1 = Math.min(index.screen.h, Math.ceil(y1));
                if (!(x1 > x0 && y1 > y0) || (x1 - x0) * (y1 - y0) > CROP_MAX * index.screen.w * index.screen.h) return;
                base.crop = [x0, y0, x1 - x0, y1 - y0];
            };
            for (const [hash, layers] of Object.entries(built.frames)) if (!hostedFrames.has(hash)) cropWindow(hash, layers);
            // Панель — по прямоугольнику основы (детали лежат на ней): иначе кадр — полоска справа на чёрном экране
            // Склейку с той же стопкой в обычном альбоме (общий хэш) не трогаем
            const panelCrop = (h) => {
                const base = built.frames[h]?.[0];
                const e = base && entries.get(base.rel);
                if (!e || base.cell || base.o || base.crop) return;
                const zx = Math.abs(Number(base.zx ?? 100)) / 100, zy = Math.abs(Number(base.zy ?? 100)) / 100;
                const x0 = Math.max(0, Math.floor(Number(base.x) || 0)), y0 = Math.max(0, Math.floor(Number(base.y) || 0));
                const x1 = Math.min(index.screen.w, Math.ceil((Number(base.x) || 0) + e.w * zx)), y1 = Math.min(index.screen.h, Math.ceil((Number(base.y) || 0) + e.h * zy));
                if (x1 - x0 >= 16 && y1 - y0 >= 16 && (x1 - x0) * (y1 - y0) < 0.95 * index.screen.w * index.screen.h) base.crop = [x0, y0, x1 - x0, y1 - y0];
            };
            for (const h of panelFrames) panelCrop(h);
            // Склейки сценариев блока раздачи: рамку основы меряем теперь, когда обрезка остальных уже посчитана
            if (hostedFrames.size) {
                await pool([...new Set([...hostedFrames].map((h) => built.frames[h][0]?.rel))].filter(needsBox), 3, measureBox);
                for (const hash of hostedFrames) cropWindow(hash, built.frames[hash]);
            }
            // Диалоги: сценарии групп-разговоров, что фильтр убрал из CG, — альбомы «dialogue» без своих картинок (только
            // сценарий). Шаги и склейки считаем здесь, после раздачи сцен и обрезок: всё, что решили выше, они не меняют
            // (раздача сцен-гостей не видит этих сценариев, склейки не попадают в panelFrames и cropShots). Новые склейки —
            // портреты: обрезка по основе, как у портретов, ушедших из альбомов (panelCrop), один размер на весь разговор
            const dialogues = new Map();      // ключ альбома → { steps, cover }
            const twinFiles = new Set();
            try {
                const had = new Set(Object.keys(built.frames));
                // Одно событие, скопированное на несколько карт (приветствие торговца, случайная встреча), даёт тот же сценарий —
                // показываем его один раз (первая копия). Номер k у остальных прежний
                const seen = new Set();
                // Ветки выбора разговоров — тоже разговор: их новые склейки обрежет panelCrop (finishRoutes)
                talkMode = true;
                let talked;
                try { talked = talkDropped.map((g, k) => ({ g, k, steps: stepsOf(g.script) })); } finally { talkMode = false; }
                const made = talked.filter(({ steps }) => {
                    // Копии сравниваем по главному пути без веток: номер выбора c у каждой копии свой (место события)
                    const sig = JSON.stringify(scenes.stripBranches(steps));
                    return !seen.has(sig) && seen.add(sig);
                });
                for (const h of Object.keys(built.frames)) if (!had.has(h)) panelCrop(h);
                // Обложка — первая картинка сценария. Склейку портрета без обрезки (двойник с другим хэшем): обрезанный портрет
                // у сотен разговоров одной игры — одно и то же лицо крупным планом
                const firstOf = (steps) => {
                    for (const x of steps) {
                        if (x.k === 'pic' && x.f) return x.f;
                        if (x.k === 'anim') { const f = x.f.find(Boolean); if (f) return f; }
                    }
                    return null;
                };
                for (const { g, k, steps } of made) {
                    let cover = firstOf(steps);
                    const h = cover && cover.startsWith(CG_PREFIX) ? cover.slice(CG_PREFIX.length) : null;
                    if (h && built.frames[h]?.[0]?.crop) {
                        const twin = crypto.createHash('sha1').update(`${h}:full`).digest('hex').slice(0, 20);
                        built.frames[twin] = built.frames[h].map(({ crop, ...l }) => l);
                        cover = `${CG_PREFIX}${twin}`;
                        twinFiles.add(cover);
                    }
                    dialogues.set(`dialogue/${String(k).padStart(5, '0')}/${g.title.replace(/\//g, '∕')}`, { steps, cover });
                }
            } catch (e) {
                dialogues.clear();
                trouble.note('диалоги', e);
                console.warn(`[Галерея] ${id}: диалоги не собрались: ${e.message}`);
            }
            // finishRoutes: шаги веток выбора — теперь, когда склейки и обрезки главных путей решены. Новые склейки веток меряем
            // и обрезаем после них (как склейки блока раздачи), у разговоров — по основе, как их портреты. Вложенные выборы
            // дописывают свои маршруты в тот же список. Сбой — у выборов нет веток, сценарии — прежние
            const routeLists = [];
            try {
                branchMode = true;
                let q = 0;
                const translate = () => {
                    for (; q < laterRoutes.length; q++) {
                        const { o, raw, talk } = laterRoutes[q];
                        talkMode = talk;
                        o.script = stepsOf(Array.isArray(raw) ? raw : []);
                        routeLists.push(o.script);
                    }
                    talkMode = false;
                };
                translate();
                // Поздние гости — по одному: сбой в одном не забирает ни остальных, ни ветки у прежних сцен
                for (const x of lateGuests) {
                    const [from, lists] = [laterRoutes.length, routeLists.length];
                    try {
                        x.guest.steps = stepsOf(x.raw);
                        routeLists.push(x.guest.steps);
                        translate();
                    } catch (e) {
                        x.guest.steps = null;
                        q = laterRoutes.length = from;
                        routeLists.length = lists;
                        talkMode = false;
                        trouble.note('поздняя сцена', e);
                        console.warn(`[Галерея] ${id}: сцена «${x.guest.t}» не разобралась: ${e.message}`);
                    }
                }
                branchMode = false;
                talkMode = false;
                await pool([...new Set([...branchFrames].map((h) => built.frames[h]?.[0]?.rel))].filter(needsBox), 3, measureBox);
                for (const h of branchFrames) cropWindow(h, built.frames[h]);
                for (const h of talkFrames) panelCrop(h);
            } catch (e) {
                for (const { o } of laterRoutes) o.script = null;
                for (const x of lateGuests) x.guest.steps = null;
                routeLists.length = 0;
                trouble.note('ветки выбора', e);
                console.warn(`[Галерея] ${id}: ветки выбора в сценариях: ${e.message}`);
            } finally {
                branchMode = false;
                talkMode = false;
            }
            for (const [key, list] of [...guests]) if (list.some((x) => !x.steps)) { const ready = list.filter((x) => x.steps); if (ready.length) guests.set(key, ready); else guests.delete(key); }
            // Сборка со сбоем спросила не всё (события не прочитались — картинок сцен нет): прежние замеры не выбрасываем, повтору пригодятся
            if (health.fails.size) for (const k of Object.keys(known)) if (!(k in measured)) measured[k] = known[k];
            if (Object.keys(measured).length) {
                await fsp.mkdir(path.dirname(opaquePath), { recursive: true });
                await writeAtomic(opaquePath, JSON.stringify(measured)).catch(() => {});
            } else await fsp.rm(opaquePath, { force: true });
            // Обрезка одинакова у кадров одного плана — после всех обрезок выше: сравнивать надо итог
            cropShots({ frames: built.frames, entries, albums: index.albums, scripts, panelSet, screen: index.screen, follow: { lists: routeLists, fresh: new Set([...branchFrames, ...talkFrames]) } });
            // Кадр с обрезкой (врезка) пола не получает: окно врезки — её место на экране, комнаты вокруг в кадре нет. После всех
            // обрезок и до обложек по ним (lateCover): обложка видит итог
            for (const h of Object.keys(built.floors)) if (!built.frames[h] || Array.isArray(built.frames[h][0]?.crop)) delete built.floors[h];
            // Обложка по готовым обрезкам: врезка-полоска (crop мельче половины экрана) обложкой не станет. Обложку, которую позже
            // подменили (обложка плана, карточки), не трогаем — она уже не та, что выбрали выше
            for (const a of index.albums) {
                const late = lateCover.get(a.key);
                if (!late || a.cover !== late.was) continue;
                const c = late.pick();
                if (c && c !== a.cover && a.files.includes(c)) a.cover = c;
            }
            // Анимация с сырой основой под склейками-окнами — без неё (dropBaseFrame): по готовым обрезкам, до списка файлов в альбомах
            dropBaseFrame(index.albums, built.frames);
            // «Внешность» героини (sceneLooks.js): сцены, что её читают, — ещё и в каждом виде. Всё основное уже решено и от видов не меняется:
            // ни альбомы, ни ключи кадров, ни обрезки. Склейки видов только описаны (built.frames ниже — вместе с ними, в альбомах и parts их
            // нет) и рисуются, когда их попросят. looks — шаги сценария → { sets, by, list: [шаги каждого вида] }. Сбой — без видов
            const looks = new Map();
            const lookFrames = {};
            const lookFloors = {};
            const lookLists = [];
            let lookSets = [];
            try {
                const told = new Map();       // сырой сценарий → { id, panel }: какое событие его дало
                for (const c of [...(built.clipScenes || []), ...(built.clipTwins || []), ...(built.vscenes || []), ...(built.ascenes || []), ...(built.orphans || [])]) if (c.script) told.set(c.script, { id: String(c.id), panel: false });
                for (const g of groupsBefore) if (g.script) told.set(g.script, { id: String(g.id), panel: !!g.panel });
                // Поздние гости — последними: времени на виды одно на игру, прежним сценам его должно хватить, как раньше
                const last = new Set(lateGuests.map((x) => x.guest.steps));
                const shown = [...scripts.values(), ...[...guests.values()].flat().map((x) => x.steps).filter((x) => !last.has(x)), ...[...dialogues.values()].map((d) => d.steps), ...last].filter((x) => told.has(rawOf.get(x)));
                const events = new Set(index.albums.filter((a) => a.ev && (scripts.has(a.key) || guests.has(a.key))).map((a) => a.ev));
                await beat();
                const settings = built.dress ? await sceneLooks.find(root, loaded, events, new Set(shown.map((x) => told.get(rawOf.get(x)).id))) : [];
                if (settings.length) {
                    looksMade = new Set();
                    branchMode = true;
                    const doubles = new Map();     // новая склейка → кадр основного вида на том же месте сцены
                    const until = Date.now() + this.looksMs;
                    let late = 0;
                    for (const steps of shown) {
                        if (looks.has(steps)) continue;
                        if (Date.now() > until) { late++; continue; }
                        await beat();
                        const raw = rawOf.get(steps);
                        const { id: ev, panel } = told.get(raw);
                        const every = sceneLooks.everyLook(ev, raw, settings, (values) => { const left = until - Date.now(); return left > 0 ? built.dress(ev, raw, values, panel, left) : null; });
                        if (!every) continue;
                        const spots = sceneLooks.spotsOf(steps);
                        const list = every.list.map((script) => {
                            const from = laterRoutes.length;
                            const made = stepsOf(script);
                            lookLists.push(made);
                            for (let q = from; q < laterRoutes.length; q++) lookLists.push(laterRoutes[q].o.script = stepsOf(laterRoutes[q].raw));
                            laterRoutes.length = from;
                            for (const [k, { i }] of sceneLooks.spotsOf(made)) {
                                const h = i.startsWith(CG_PREFIX) ? i.slice(CG_PREFIX.length) : '';
                                if (looksMade.has(h) && !doubles.has(h)) doubles.set(h, spots.get(k)?.i || '');
                            }
                            return made;
                        });
                        looks.set(steps, { sets: every.sets, by: every.by, list });
                    }
                    if (late) { trouble.limit('виды героини', late); console.log(`[Галерея] ${id}: внешность героини: вышло время, без видов сцен: ${late}`); }
                    // Окно врезки — то же, что у кадра основного вида на этом месте: вид сменили, а картинка не прыгнула. Кадра на этом месте
                    // нет или основа у него другая — окно по своим рамкам
                    const sizeOf = (l) => { const e = l && entries.get(l.rel); return e ? JSON.stringify([e.w, e.h, l.x || 0, l.y || 0, l.zx ?? 100, l.zy ?? 100, l.o || 0]) : ''; };
                    const twinHash = (h) => (doubles.get(h) || '').slice(CG_PREFIX.length);
                    const alone = [...looksMade].filter((h) => {
                        const [first] = built.frames[h];
                        const base = built.frames[twinHash(h)]?.[0];
                        if (!base || base.cell || first.cell || sizeOf(base) !== sizeOf(first)) return true;
                        if (base.crop) first.crop = [...base.crop];
                        return false;
                    });
                    await pool([...new Set(alone.flatMap((h) => built.frames[h].map((l) => l.rel)))].filter(needsBox), 3, measureBox);
                    for (const h of alone) {
                        cropWindow(h, built.frames[h]);
                        if (panelSet.has(twinHash(h)) || talkFrames.has(twinHash(h))) panelCrop(h);
                    }
                    lookSets = settings;
                }
            } catch (e) {
                looks.clear();
                lookSets = [];
                trouble.note('внешность героини', e);
                console.warn(`[Галерея] ${id}: внешность героини: ${e.message}`);
            } finally {
                branchMode = false;
                // Склейки видов — в стороне: ниже по built.frames собирают то, что лежит в альбомах и parts
                for (const h of looksMade || []) {
                    if (built.floors[h] && !built.frames[h][0].crop && looks.size) lookFloors[h] = built.floors[h];
                    if (looks.size) lookFrames[h] = built.frames[h];
                    delete built.frames[h];
                    delete built.floors[h];
                }
                looksMade = null;
            }
            // Врезка Spine кладётся по месту показанной картинки на экране игры: box = [x, y, w, h] в пикселях игры — окно
            // обрезанной склейки, весь экран у необрезанной, место × масштаб × размер файла у целой картинки (место — g из
            // сценария). Только в сценариях со Spine: остальные байт в байт прежние. Считаем после всех обрезок; сбой — без box
            // (плеер впишет врезку сам)
            try {
                const boxOf = (f, g) => {
                    if (typeof f !== 'string') return null;
                    if (f.startsWith(CG_PREFIX)) return (built.frames[f.slice(CG_PREFIX.length)] || lookFrames[f.slice(CG_PREFIX.length)])?.[0]?.crop || [0, 0, index.screen.w, index.screen.h];
                    const e = entries.get(f);
                    if (!g || !e || !e.w || !e.h) return null;
                    const [x, y, o, zx, zy] = g;
                    const box = [x - o * e.w * Math.abs(zx) / 200, y - o * e.h * Math.abs(zy) / 200, e.w * Math.abs(zx) / 100, e.h * Math.abs(zy) / 100].map(Math.round);
                    return box.every(Number.isFinite) && box[2] > 0 && box[3] > 0 ? box : null;
                };
                for (const steps of [...scripts.values(), ...routeLists, ...lookLists]) {
                    const spiny = steps.some((x) => x.k === 'spine' || x.k === 'l2d');
                    for (const x of steps) {
                        if (x.k === 'pic' && x.f) {
                            const box = spiny ? boxOf(x.f, x.g) : null;
                            if (box) x.box = box;
                        } else if (x.k === 'anim' && spiny) {
                            const box = boxOf(x.f.find(Boolean));
                            if (box) x.box = box;
                        }
                        delete x.g;
                    }
                }
            } catch (e) {
                trouble.note('место врезок Spine', e);
                console.warn(`[Галерея] ${id}: место врезок Spine: ${e.message}`);
            }
            // Пиксельные сцены на карте (gallerySprites.js): анимация спрайта события, которую крутит сцена, — альбом-анимация из
            // клеток листа персонажа. Кадр — склейка «@cg/…» из одной клетки; pixel — плеер увеличивает без сглаживания. Сбой — без них
            try {
                const game = await mapFloor.openGame(root).catch(() => null);
                const sizeOf = async (rel) => pngSize(await readHead(path.join(root, realFile(rel))));
                const have = new Set(index.albums.map((a) => a.key));
                for (const s of await gallerySprites.spriteAlbums(root, { screen: index.screen, sizeOf, tile: game ? game.tile : 48, mz: !!(game && game.mz) })) {
                    if (have.has(s.key)) continue;
                    const files = s.frames.map((layers) => { const h = cgHash(layers); built.frames[h] = layers; return `${CG_PREFIX}${h}`; });
                    index.albums.push({ key: s.key, kind: 'animation', anim: true, pixel: true, w: s.w, h: s.h, files, cover: files[0], fps: s.fps, seq: s.seq, delays: s.delays, ...(s.clips ? { clips: s.clips } : {}) });
                }
            } catch (e) {
                trouble.note('спрайты сцен', e);
                console.warn(`[Галерея] ${id}: спрайты сцен: ${e.message}`);
            }
            const keysNow = new Set(index.albums.map((a) => a.key));
            index.albums.push(...extras.filter((a) => !keysNow.has(a.key)));
            for (const a of index.albums) {
                if (a.spine || a.live2d || !a.files.length) continue;
                // Обложка — только из своих файлов: её картинка могла уйти в склейку (тогда берём склейку на ней) или в другой альбом
                if (!a.files.includes(a.cover)) {
                    a.cover = a.files.find((f) => f.startsWith(CG_PREFIX) && built.frames[f.slice(CG_PREFIX.length)]?.[0]?.rel === a.cover)
                        || coverPicker({ sorted: a.files, kind: a.kind, frames: built.frames, entries, kindOf, screen: index.screen, floors: built.floors })();
                }
                // Размер ролика — из ffprobe: заголовок у него не читаем, и альбом роликов стоял с нулями
                const e = !a.w && entries.get(a.files[0]);
                if (e && (e.vw || e.w)) { a.w = e.vw || e.w; a.h = e.vh || e.h; }
            }
            // Файлы, которых нет в альбомах, но читать их можно: слои склеек (основа под слоями, кадр листа анимации)
            const listed = new Set(index.albums.flatMap((a) => a.files));
            // Убранные повторы — тоже: на копию могли поставить сердечко раньше, в «Избранном» она открывается
            // и пробные кадры сцен-панелей (их смотрит распознавание)
            const unlisted = new Set([...Object.values(built.frames).flatMap((layers) => layers.map((l) => l.rel)), ...dropped, ...localeDup, ...twins, ...probes.flat()].filter((rel) => rel && !listed.has(rel)));
            // Склейки, что описаны, а в альбом не попали: кадр сценария, кадр под шторкой. На них могли поставить сердечко раньше
            const described = Object.keys(built.frames).map((h) => CG_PREFIX + h).filter((f) => !listed.has(f) && !unlisted.has(f) && !twinFiles.has(f));
            await fsp.mkdir(path.dirname(this.indexPath(id)), { recursive: true });
            // Новые адреса склеек прежней сборки (writeMoved) — пока прежний gallery-scenes.json на месте
            // Раздел файла для переезда закладки — по альбому, где он лежит (окно сайта распознавание увело в «Прочее», хоть по замеру
            // это слой), иначе по замеру
            const albumKind = new Map();
            for (const a of index.albums) for (const f of a.files) if (!albumKind.has(f)) albumKind.set(f, a.kind);
            const { moved, left } = await this.writeMoved(id, { ...built.frames, ...lookFrames }, [...listed, ...unlisted], (rel) => albumKind.get(rel) || kindOf.get(rel), listed, this.movedNext(id, tag), described, Object.keys(lookFrames));
            // Не нашлось места в альбоме — описанный кадр открывается сам
            for (const f of described) if (!moved[f.slice(CG_PREFIX.length)]) unlisted.add(f);
            // Прежний кадр, которого разбор больше не складывает и похожего на него нет, остаётся со своим описанием, пока целы его файлы:
            // сердечко на нём открывается. Таких единицы
            for (const [h, layers] of Object.entries(left)) {
                if (h === FLOORS || !layers.every((l) => entries.has(l.rel))) continue;
                built.frames[h] = layers;
                if (left[FLOORS]?.[h]) built.floors[h] = left[FLOORS][h];
                for (const f of [CG_PREFIX + h, ...layers.map((l) => l.rel)]) if (!listed.has(f)) unlisted.add(f);
            }
            if (unlisted.size) index.parts = [...unlisted];
            // Дальше склейки видов — наравне с остальными: их рисуют по тому же описанию
            Object.assign(built.frames, lookFrames);
            Object.assign(built.floors, lookFloors);
            // Склейка в разрешении CG (HIRES): слой во весь экран, файл которого на экране уменьшен, — во сколько раз крупнее рисовать
            const hires = {};
            for (const [h, layers] of Object.entries(built.frames)) { const k = hiresOf(layers, entries, index.screen); if (k > 1) hires[h] = k; }
            const floorsOut = Object.fromEntries(Object.entries(built.floors).filter(([h]) => built.frames[h]));
            // Новый gallery-scenes.json ложится рядом и встаёт на место вместе с оглавлением (commitIndex): раньше он менялся в середине
            // сборки, и склейки прежнего оглавления (хэши другие) до его записи отдавали 404. Полы — туда же
            if (Object.keys(built.frames).length) {
                sceneFile = 'new';
                const all = { ...built.frames, ...(Object.keys(floorsOut).length ? { [FLOORS]: floorsOut } : {}), ...(Object.keys(hires).length ? { [HIRES]: hires } : {}) };
                const text = JSON.stringify(all);
                await fsp.writeFile(this.scenesNext(id, tag), text);
                // Вторая часть версии для браузера (workVersion): склейки те же — его склеенные кадры остаются. Экран — в отпечатке:
                // рецепт кадра от него зависит
                index.scenesPrint = stale.printOf(text, index.screen);
                // Карта миниатюр (thumbMap) — тут же, с отметкой только что записанного файла: rename её не меняет. Не записалась —
                // её построит первый вопрос, как у старых сборок
                await fsp.stat(this.scenesNext(id, tag))
                    .then((st) => fsp.writeFile(this.thumbsNext(id, tag), JSON.stringify({ s: scenesStamp(st), t: this.thumbNames(id, all) })))
                    .catch(() => fsp.rm(this.thumbsNext(id, tag), { force: true }).catch(() => {}));
            } else sceneFile = 'none';
            floorKeys = Object.values(floorsOut).map((f) => f && f.key).filter(Boolean);
            // Сценарии не записались — у сцен нет и кнопки: иначе плеер открывался бы на пустом месте
            // Обрезка склейки — после всех обрезок выше: анимацию с разными окнами у кадров показываем картинкой
            const cropOf = (f) => (typeof f === 'string' && f.startsWith(CG_PREFIX) && built.frames[f.slice(CG_PREFIX.length)]?.[0]?.crop ? JSON.stringify(built.frames[f.slice(CG_PREFIX.length)][0].crop) : '');
            // Альбомы диалогов — в конец: ключи и порядок остальных альбомов прежние. Те, из которых плеер ничего не соберёт
            // (флага script нет) или нечего читать, после записи уходят
            for (const [key, d] of dialogues) index.albums.push({ key, kind: 'dialogue', w: index.screen.w, h: index.screen.h, files: [], cover: d.cover });
            // Самопроверка (galleryHealth.js) — до сценариев: они пишутся по ключу альбома и по номерам его файлов
            const steps = new Map([...scripts, ...[...dialogues].map(([key, d]) => [key, d.steps])]);
            health.fixed.covers = galleryHealth.ownCovers(index.albums, (a) => coverPicker({ sorted: a.files, kind: a.kind, frames: built.frames, entries, kindOf, screen: index.screen, head: headCover.get(a.key), gathered: gatheredAlbums.has(a.key), floors: built.floors })());
            health.fixed.frames = galleryHealth.uniqueFrames(index.albums, guests);
            health.fixed.keys = galleryHealth.uniqueKeys(index.albums, [steps, guests]);
            Object.assign(health.odd, galleryHealth.oddities(index.albums, built.frames, entries));
            await beat();
            await this.writeScripts(id, root, index, steps, { cropOf, hosted: guests, looks }).catch((e) => {
                for (const a of index.albums) { delete a.script; delete a.scenes; delete a.sum; delete a.looks; }
                looks.clear();
                delete index.looks;
                delete index.scripts;
                trouble.note('сценарии сцен', e);
                console.warn(`[Галерея] ${id}: сценарии сцен не записались: ${e.message}`);
            });
            // Разговор без единой реплики и выбора (портреты и звук) — не диалог: смотреть там нечего
            index.albums = index.albums.filter((a) => a.kind !== 'dialogue' || (a.script && (a.sum?.l || a.sum?.c)));
            if (index.looks) {
                // Настройка, которой не досталось ни одной сцены (у видов оказались разные слова), в список не идёт
                index.looks.sets = await Promise.all(lookSets.filter((s) => [...looks.values()].some((x) => x.sets.includes(s.key))).map(async (s) => {
                    const pics = await this.lookSamples(s, looks, lookSets, built.frames, entries, root, index.screen).catch(() => null);
                    return { id: s.key, name: s.name, start: String(s.start), options: s.options.map((o, i) => ({ id: String(o.value), name: o.name, file: pics?.[i] || '' })) };
                }));
                const have = new Set(index.looks.files);
                for (const s of index.looks.sets) for (const o of s.options) if (o.file && !have.has(o.file) && have.add(o.file)) index.looks.files.push(o.file);
            }
            // Порядок и названия сцен — из самой игры (sceneOrder.js). Сбой — порядок по именам картинок, как раньше
            try {
                const read = (rel) => readGameText(root, path.join(root, rel)).catch(() => '');
                const plugin = await sceneOrder.pluginList(pluginEntries(await read('js/plugins.js')) || [], read);
                const rows = sceneOrder.arrange(index, { plugin, world: loaded.world,
                    idOf: (a, n) => a.scenes?.[n]?.id || (n ? '' : a.ev || sourceOf.get(a.key) || ''),
                    fileOf: (a, n) => { const f = a.files[a.scenes?.[n]?.f?.[0]] || a.cover || a.files[0] || ''; return f.startsWith(CG_PREFIX) ? built.frames[f.slice(CG_PREFIX.length)]?.[0]?.rel || '' : f; } });
                sceneOrder.nameAlbums(index, { rows, sources: loaded.sources,
                    usesOf: (f) => usedAt(f.startsWith(CG_PREFIX) ? built.frames[f.slice(CG_PREFIX.length)]?.[0]?.rel || '' : f),
                    titleOf: (s) => { const t = scenes.sceneTitle({ name: s.name, where: s.where, list: [] }, 0); return t.startsWith('#') ? '' : t; } });
            } catch (e) {
                trouble.note('порядок сцен', e);
                console.warn(`[Галерея] ${id}: порядок сцен: ${e.message}`);
            }
            // ev — событие сцены-гостя, со страницей: по нему «Без спойлеров» узнаёт, встретил ли её человек, а «Как открыть» — где она. Другому
            // ходу сцены (fresh) не пишем: «Путь» помнит событие, а не ход, и невиденный разговор открылся бы вместе с виденным
            for (const a of index.albums) for (const g of a.scenes || []) { if (!g.fresh && /^(?:m\d+e\d+p\d+|ce\d+)$/.test(g.id)) g.ev = g.id; delete g.id; delete g.late; delete g.fresh; }
            // Обложка без обрезки — файл, которого в альбомах нет: читать его можно только из parts
            // (только у оставшихся диалогов: у отфильтрованных склейка никому не нужна)
            const twinKept = index.albums.filter((a) => a.kind === 'dialogue' && twinFiles.has(a.cover)).map((a) => a.cover);
            if (twinKept.length) index.parts = [...new Set([...(index.parts || []), ...twinKept])];
            if (visionMissing && this.vision.available) index.visionMissing = visionMissing;
            await this.junkAlbums(id, root, index, entries);
            // Игра, у которой сцены собирает её собственный код: событий, что зовут картинки скриптом или чужой командой плагина,
            // много, а сцен из событий почти нет при десятках CG. Сцены такой игры без исполнения её кода не собрать — окно
            // честно пишет «здесь только картинки» (ownScenes)
            const ownCalls = ownSceneCalls(loaded.sources, built.pics);
            const cgSets = index.albums.filter((a) => a.kind === 'cg' && !a.loose).length;
            const sceneSets = index.albums.filter((a) => a.script && a.kind !== 'dialogue').length;
            if (ownCalls >= OWN_CALLS && cgSets >= OWN_CG && sceneSets < OWN_SHARE * cgSets) index.ownScenes = true;
            // Порядок показа анимаций из событий (play) — номерами по окончательным файлам альбомов (seq, delays)
            index.albums = index.albums.map(playIndex);
            // У диалогов своих файлов нет: в счётчики картинок они не входят. Покадровая анимация (anim) — в «анимациях», как во
            // вкладке: у неё вид CG, слоя или «Прочего», и журнал сборки иначе писал «анимаций 0» при сотнях анимаций Drill. Кадр
            // анимации — один раз: сцена Drill целиком (цепочка узла) и её состояния по отдельности показывают те же файлы
            const animSeen = new Set();
            for (const a of index.albums) {
                if (a.kind === 'dialogue') continue;
                const k = a.anim ? 'animation' : a.kind;
                const n = a.anim ? a.files.filter((f) => !animSeen.has(f) && animSeen.add(f)).length : a.files.length;
                if (n || !a.anim) index.counts[k] = (index.counts[k] || 0) + n;
            }
            // Срок новой попытки — у galleryHealth.judge, как у любого сбоя
            if (probeFailed) console.warn(`[Галерея] ${id}: ffprobe не ответил про ${probeFailed} роликов — без ответа они «Видео»`);
        }
        const visionPending = !!index.visionMissing;
        delete index.visionMissing;
        // filesAt — сразу за builtAt: так его видит builtAtOf по началу файла (filesEpoch, когда пометки нет)
        const out = filesOut ? { v: index.v, builtAt: index.builtAt, filesAt: filesOut.at, ...index } : index;
        return { index: out, scenes: sceneFile, floorKeys, visionPending, files: filesOut };
    }

    // Версия файлов игры (filesAt) для сборки с отпечатком print: пометка с тем же отпечатком — её момент, с другим — эта сборка.
    // Пометки нет, а оглавление есть (собрано до версий файлов) — его filesAt или builtAt: первая пересборка после выкладки не
    // делает файлы у браузеров «новыми». Но только если ни один файл не менялся после той сборки (changed — самый поздний ctime
    // файлов): сравнить отпечаток не с чем, а файл, заменённый руками без forget, браузер держал бы по прежнему адресу /raw год.
    // Нет ничего (новая игра, после forget) — эта сборка. Только файлы: зовёт и процесс сборки
    // extra — отпечаток врагов и лиц. В пометке его ещё нет — прежняя галерея их не показывала, и у браузеров этих файлов нет
    async filesEpoch(id, { print, extra }, builtAt, changed = Infinity) {
        let mark = null;
        try { mark = JSON.parse(await fsp.readFile(this.filesPath(id), 'utf8')); } catch { /* пометки нет */ }
        if (mark && typeof mark.print === 'string') return mark.print === print && (mark.extra === undefined || mark.extra === extra) && mark.at > 0 ? mark.at : builtAt;
        const prev = await this.builtAtOf(id).catch(() => null);
        return prev && changed <= prev.builtAt ? (prev.filesAt || prev.builtAt) : builtAt;
    }

    // Оглавление на диск рядом с настоящим: встанет на место в commitIndex. Процесс сборки пишет его сам (galleryBuildChild.js)
    async stageIndex(id, index, tag) {
        await fsp.mkdir(path.dirname(this.indexPath(id)), { recursive: true });
        try { await fsp.writeFile(this.indexNext(id, tag), JSON.stringify(index)); } catch (e) {
            // Диск полон: сценарии этой сборки уже никто не прочитает, а место нужно
            if (index.scripts) await fsp.rm(path.join(this.mediaDir, id, index.scripts), { recursive: true, force: true }).catch(() => {});
            throw e;
        }
    }

    async dropStaged(id, tag) {
        await Promise.all([this.indexNext(id, tag), this.scenesNext(id, tag), this.thumbsNext(id, tag), this.movedNext(id, tag)].map((f) => fsp.rm(f, { force: true })));
    }

    // Прежние оглавление и склейки — в was/ (wasPath) вторым именем тех же файлов: места не занимают, пока их не сменят новые.
    // Сценарии переезжают туда же после записи нового (dropScripts). Все прежние — сотни МБ на библиотеку, поэтому на почти полном
    // диске копий не держим. Ответ — папка или '' (не вышло: сборку это не держит)
    async setAside(id) {
        const dir = this.wasPath(id);
        try {
            await fsp.rm(dir, { recursive: true, force: true });
            const st = await fsp.statfs(path.join(this.mediaDir, id));
            if (st.bavail * st.bsize < this.viewMinFree) return '';
            await fsp.mkdir(dir, { recursive: true });
            for (const f of [this.indexPath(id), this.scenesPath(id), this.movedPath(id)]) {
                const to = path.join(dir, path.basename(f));
                await fsp.link(f, to).catch((e) => (e.code === 'ENOENT' ? null : fsp.copyFile(f, to)));
            }
            return dir;
        } catch {
            await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
            return '';
        }
    }

    // Новый gallery-scenes.json и оглавление встают на место вместе; прежние лежат до последнего. Только в API.
    // Оглавление пришло в памяти (index: сборка в процессе API) или уже лежит `.next` (info: сборка в своём процессе, его в памяти нет)
    // verdict (galleryHealth.judge) — заменять ли прежнее: сборка со сбоем убирается целиком, как не было, ответ — null
    async commitIndex(id, gen, b) {
        const { index, tag } = b;
        const info = index || b.info;
        const next = this.indexNext(id, tag);
        const scenesNext = this.scenesNext(id, tag);
        const thumbsNext = this.thumbsNext(id, tag);
        const drop = async () => {
            await this.dropStaged(id, tag);
            if (Number.isSafeInteger(info.builtAt)) await fsp.rm(path.join(this.mediaDir, id, `scripts-${info.builtAt}`), { recursive: true, force: true });
        };
        // Игру обновили, пока шла сборка: это оглавление уже про старые файлы, его не пишем
        if ((this.forgotten.get(id) || 0) !== gen) { await drop(); return null; }
        const { take: better = true, state = null, was = 'drop', say = '' } = b.verdict || {};
        if (say) console.warn(`[Галерея] ${id}: ${say}`);
        // Срок повтора — на диск; не записался (диск полон) — таймер всё равно ждёт его, пока сервер жив
        const again = async () => {
            clearTimeout(this.retryTimers.get(id));
            this.retryTimers.delete(id);
            if (!state) return fsp.rm(this.retryPath(id), { force: true });
            await writeAtomic(this.retryPath(id), JSON.stringify(state)).catch(() => {});
            // Пока писали, игру обновили (forget): срок — про старые файлы
            if ((this.forgotten.get(id) || 0) !== gen) return fsp.rm(this.retryPath(id), { force: true });
            this.retryLater(id, state.next);
        };
        if (!better) {
            await drop();
            await again();
            this.memo.delete(id);
            return null;
        }
        if (index) await this.stageIndex(id, index, tag);
        const aside = was === 'new' ? await this.setAside(id) : '';
        if (was === 'new' && !aside) console.warn(`[Галерея] ${id}: копии прежнего оглавления в was/ нет — мало места`);
        if (b.scenes === 'new') {
            await fsp.rename(scenesNext, this.scenesPath(id));
            // Карты нет (не записалась) — прежнюю прочь: по отметке она и так не подошла бы, но лишний файл ни к чему
            await fsp.rename(thumbsNext, this.thumbsPath(id)).catch(() => fsp.rm(this.thumbsPath(id), { force: true }));
        } else if (b.scenes === 'none') await Promise.all([this.scenesPath(id), this.thumbsPath(id)].map((f) => fsp.rm(f, { force: true })));
        // Новые адреса склеек (writeMoved): файла нет — сборке сказать нечего, прежние остаются; пустой ({}) — переездов больше нет
        const moved = await fsp.stat(this.movedNext(id, tag)).catch(() => null);
        if (moved?.size > 2) await fsp.rename(this.movedNext(id, tag), this.movedPath(id));
        else if (moved) await Promise.all([this.movedNext(id, tag), this.movedPath(id)].map((f) => fsp.rm(f, { force: true })));
        // Пометка набора файлов — до оглавления: следующая сборка сверит с ней отпечаток. Не записалась — следующая возьмёт filesAt
        // из этого оглавления (filesEpoch), браузеры ничего не потеряют
        if (b.files) await writeAtomic(this.filesPath(id), JSON.stringify({ at: b.files.at, print: b.files.print, extra: b.files.extra })).catch(() => {});
        // Срок — до оглавления: сразу за ним память сбрасывается, и прежнее оглавление никому больше не отдаётся
        await again();
        await fsp.rename(next, this.indexPath(id));
        this.memo.delete(id);
        this.sceneMemo?.delete(id);
        this.thumbMemo?.delete(id);
        // forget() успел между проверкой и переименованием и стёр файлы игры: записанное — про старые файлы, а rename вернул его
        if ((this.forgotten.get(id) || 0) !== gen) {
            await Promise.all([this.indexPath(id), this.scenesPath(id), this.thumbsPath(id), this.filesPath(id)].map((f) => fsp.rm(f, { force: true })));
            await fsp.rm(this.wasPath(id), { recursive: true, force: true });
            this.memo.delete(id);
            this.sceneMemo?.delete(id);
            this.thumbMemo?.delete(id);
            return null;
        }
        if (b.floorKeys) await this.pruneFloors(id, b.floorKeys).catch(() => {});
        // Поиск по репликам (sceneLines.js) — по новым сценариям; сам поиск про галерею не знает
        if (this.onBuilt) setImmediate(() => this.onBuilt(id));
        // Склейки названы по слоям: пересборка меняет часть имён, и первое открытие такого кадра склеивалось на лету (≈1 с чёрного
        // экрана). Прогрев делается раз за запуск сервера, поэтому игру, которую уже открывали, греем снова — фоном, сборку не держит
        if (this.warmed && this.warmed.delete(id)) setImmediate(async () => { const ix = index || await this.cached(id); if (ix) this.prewarm(id, ix); });
        // Сценарии прежних сборок — уже не нужны: новое оглавление смотрит в свою папку
        await this.dropScripts(id, info.scripts || '', aside).catch(() => {});
        if (was === 'drop') await fsp.rm(this.wasPath(id), { recursive: true, force: true }).catch(() => {});
        // Альбомы CG без ответа распознавания — распознать фоном (оглавление уже записано и открывается)
        if (b.visionPending) setImmediate(() => this.visionPass(id));
        const c = info.counts;
        console.log(`[Галерея] ${id}: CG ${c.cg || 0}, анимаций ${c.animation || 0}, видео ${c.video || 0}, персонажей ${c.portrait || 0}, фонов ${c.backdrop || 0}, слоёв ${c.layer || 0}, прочего ${c.other || 0}, альбомов ${index ? index.albums.length : info.albums} — за ${Math.round((Date.now() - info.builtAt) / 1000)} с${b.note || ''}`);
        return index || true;
    }

    // Файл из оглавления этой игры — иначе null: чужие пути не читаем
    async resolve(id, rel) {
        if (typeof rel !== 'string' || !(await this.cached(id)) || !this.memo.get(id)?.files.has(rel)) return null;
        const root = await this.contentRoot(id);
        if (!root) return null;
        const file = path.resolve(root, realFile(rel));
        if (!file.startsWith(path.resolve(root) + path.sep)) return null;
        return { root, file };
    }

    // Есть ли файл в оглавлении: true/false; оглавления пока нет (строится) — null
    async knows(id, rel) {
        if (!(await this.cached(id))) return null;
        return !!this.memo.get(id)?.files.has(rel);
    }

    // Картинка целиком, расшифрованная: { data, type, tag } (tag — ETag по файлу, statTag). Ролики — не сюда, а video(). ahead —
    // её смотрят: кадры альбома после неё (склейки) делаем заранее
    async image(id, rel, ahead = false) {
        const found = await this.resolve(id, rel);
        if (!found || VIDEO.test(rel)) return null;
        if (rel.startsWith(CG_PREFIX)) return this.sceneFrame(id, rel, found.root, ahead);
        const [raw, st] = await Promise.all([fsp.readFile(found.file), fsp.stat(found.file)]);
        const data = decrypt(raw, await mediaKey(found.root));
        // Тип — по содержимому: в репаках под именем .png бывает WebP. APNG — тот же image/png: браузер
        // проигрывает его сам
        const magic = data.subarray(0, 12).toString('latin1');
        const type = magic.startsWith('RIFF') && magic.endsWith('WEBP') ? 'image/webp'
            : magic.startsWith('GIF8') ? 'image/gif'
                : data[0] === 0xff && data[1] === 0xd8 ? 'image/jpeg' : 'image/png';
        return { data, type, tag: statTag(st) };
    }

    // Файл как на диске, зашифрованный — как есть (GET /raw, режим «на устройстве»: расшифровку и склейку делает браузер): путь
    // или null. Те же файлы, что у image(), и полы из карт (@floor/<файл>), на которые ссылается кадр оглавления. Склейка (@cg/) —
    // не файл: её рецепт отдаёт recipes()
    async raw(id, rel) {
        if (typeof rel !== 'string' || rel.startsWith(CG_PREFIX) || VIDEO.test(rel)) return null;
        if (!rel.startsWith(FLOOR_REL)) return (await this.resolve(id, rel))?.file || null;
        // Имя пола — только «<ключ>.png» или «<ключ>-2x.png» (keyOfFile): ни папок, ни «..»
        const name = rel.slice(FLOOR_REL.length);
        const key = mapFloor.keyOfFile(name);
        if (!key || !(await this.cached(id))) return null;
        const files = this.memo.get(id)?.files;
        const floors = (await this.scenesOf(id))[FLOORS] || {};
        if (!Object.entries(floors).some(([h, f]) => f?.key === key && files?.has(`${CG_PREFIX}${h}`))) return null;
        const file = path.join(this.floorDir(id), name);
        return (await fsp.access(file).then(() => true, () => false)) ? file : null;
    }

    // Рецепты склеек для браузера (POST /frames): кадр → { w, h, screen, crop, layers } или null (не склейка, не в оглавлении, слоёв
    // нет). Слои — те же, что склеил бы сервер (framePlan → drawOf: разрешение CG, пол из карты слоем «@floor/…»), только поля для
    // рисования. gallery-scenes.json целиком не уходит: только кадры, о которых спросили
    async recipes(id, rels) {
        const frames = new Map(rels.map((rel) => [rel, null]));
        // По нескольку: кадр с новым полом ждёт его рисования (mapFloor), остальные — только чтение памяти
        await pool([...frames.keys()], 4, async (rel) => {
            const plan = await this.framePlan(id, rel).catch(() => null);
            if (!plan?.draw?.length) return;
            const layers = plan.draw.map((l) => Object.fromEntries(DRAW_FIELDS.filter((k) => l[k] !== undefined).map((k) => [k, l[k]])));
            // partial — пол из карты не нарисовался, кадр без комнаты: браузер покажет его, но не сохранит (версия склеек живёт
            // дольше одной сборки, и такой кадр остался бы у него до смены склеек)
            frames.set(rel, { w: plan.w, h: plan.h, screen: plan.screen, crop: plan.crop, layers, ...(plan.missed ? { partial: true } : {}) });
        });
        return Object.fromEntries(frames);
    }

    // Кадр сцены из событий: слои склеивает ffmpeg (overlay). Готовый кадр кладём в _media/<игра>/scenes/ — один раз.
    // ahead — кадр смотрят (листают, проигрывают анимацию): следующие кадры того же листа анимации склеиваем заодно, тем же
    // ffmpeg — их сейчас попросят. Миниатюре обложки соседи не нужны
    // Описание склеек игры (gallery-scenes.json), прочитанное один раз
    async scenesOf(id) {
        // По весу (SCENE_MEMO_MB), как оглавления: склейки одной игры — до 14 МБ, у соседних — по 100 КБ. Значение — обёртка
        // { all, bytes }; тесты подставляют простой Map, он с обёрткой работает так же
        this.sceneMemo = this.sceneMemo || new ByteLru((Number(process.env.SCENE_MEMO_MB) || 24) * 2 ** 20);
        const hit = this.sceneMemo.get(id);
        if (hit) return hit.all;
        const bytes = (await fsp.stat(this.scenesPath(id)).catch(() => null))?.size || 0;
        const all = (await this.readJson(this.scenesPath(id))) || {};
        this.sceneMemo.set(id, { all, bytes });
        return all;
    }

    // Файл склеенного кадра: имя — от слоёв и размера экрана
    frameOut(id, layers, screen) {
        return path.join(this.mediaDir, id, 'scenes', `${crypto.createHash('sha1').update(`v1\n${JSON.stringify(layers)}\n${screen.w}x${screen.h}`).digest('hex').slice(0, 24)}.webp`);
    }

    async sceneFrame(id, rel, root, ahead = false) {
        const m = /^@cg\/([0-9a-f]{20})$/.exec(rel);
        if (!m) return null;
        const all = await this.scenesOf(id);
        const layers = all[m[1]];
        if (!layers || !layers.length) return null;
        const index = await this.cached(id);
        const base = index?.screen || screenOf(await this.system(root));
        // Пол из карты и разрешение CG (drawOf): склейка и её файл — от них; миниатюра — от слоёв кадра и ключа пола (cgThumb,
        // после drawOf: сбой пола уводит её на путь без пола)
        const draw = await this.drawOf(id, m[1], layers, all, base, root);
        const screen = draw.screen;
        const outOf = (ls) => this.frameOut(id, ls, screen);
        const out = outOf(draw.layers);
        const thumbs = new Map();
        const thumbOf = (f) => thumbs.get(f);
        thumbs.set(rel, await this.cgThumb(id, rel, all));
        const read = () => Promise.all([fsp.readFile(out), fsp.stat(out)]).then(([data, st]) => (isWebp(data, data.length) ? { data, type: 'image/webp', tag: statTag(st) } : null), () => null);
        const cached = await read();
        if (cached) return cached;
        // Один и тот же кадр, запрошенный дважды сразу (картинка и миниатюра), делается один раз
        this.frameJobs = this.frameJobs || new Map();
        // Пачкой — только кадры одного листа анимации: огромный лист (25 кадров в ширину) декодируется один раз. Обычные
        // склейки быстрее по одной на ядро
        const sheets = new Set(layers.filter((l) => l.cell).map((l) => l.rel));
        const album = ahead && sheets.size && index ? index.albums.find((a) => a.files.includes(rel)) : null;
        const claim = async () => {
            // Пока ждали очереди сбора, кадр могли взять в соседнюю пачку — и даже уже склеить
            if (this.frameJobs.has(out) || (album && await wholeWebp(out))) return;
            const batch = [{ out, layers: draw.layers, thumb: thumbOf(rel) }];
            for (const f of album ? album.files.slice(album.files.indexOf(rel) + 1) : []) {
                if (batch.length >= FRAME_BATCH * FRAME_BATCHES) break;
                const k = /^@cg\/([0-9a-f]{20})$/.exec(f);
                const ls = k && all[k[1]];
                if (!ls || !ls.length) continue;
                if (!ls.some((l) => l.cell && sheets.has(l.rel))) break;
                // Соседа — тем же ffmpeg, только если он того же размера (разрешение CG у кадров листа одно)
                const d = await this.drawOf(id, k[1], ls, all, base, root);
                if (d.screen.w !== screen.w || d.screen.h !== screen.h) break;
                const o = outOf(d.layers);
                if (this.frameJobs.has(o) || batch.some((b) => b.out === o)) continue;
                thumbs.set(f, await this.cgThumb(id, f, all));
                batch.push({ out: o, layers: d.layers, thumb: thumbOf(f) });
            }
            // Заявки на все кадры пачки — сразу, без ожиданий: плеер просит 24 кадра разом, и запрос соседа не заведёт второй
            // ffmpeg на тот же кадр. Кадр, который за время сбора взял запрос без пачки (миниатюра), — его, чужую заявку не трогаем.
            // Соседей, склеенных раньше, не делаем заново; пачки по FRAME_BATCH кадров — каждая своим ffmpeg, на своём ядре
            const mineOnly = batch.filter((b) => !this.frameJobs.has(b.out));
            const plan = (async () => {
                const todo = mineOnly.filter((b) => b === batch[0]);
                for (const b of mineOnly) if (b !== batch[0] && !(await wholeWebp(b.out))) todo.push(b);
                const parts = [];
                for (let i = 0; i < todo.length; i += FRAME_BATCH) parts.push(todo.slice(i, i + FRAME_BATCH));
                return { parts, jobs: parts.map((part) => this.renderFrames(id, part, screen)) };
            })();
            for (const b of mineOnly) {
                const mine = plan.then(({ parts, jobs }) => { const k = parts.findIndex((part) => part.includes(b)); return k < 0 ? null : jobs[k]; })
                    .finally(() => { if (this.frameJobs.get(b.out) === mine) this.frameJobs.delete(b.out); });
                // Соседа не склеили — не беда: попросят ещё раз
                if (b !== batch[0]) mine.catch(() => {});
                this.frameJobs.set(b.out, mine);
            }
        };
        // Сбор пачки ждёт диска (слои и миниатюры соседей), поэтому у игры он по одному: кадры, которые просят разом, иначе собрали
        // бы каждый свою пачку из одних и тех же соседей. Обычной склейке очередь не нужна — от проверки до заявки она не ждёт
        if (!album) await claim();
        else {
            this.claimTurns = this.claimTurns || new Map();
            const turn = (this.claimTurns.get(id) || Promise.resolve()).then(claim);
            const tail = turn.catch(() => {}).then(() => { if (this.claimTurns.get(id) === tail) this.claimTurns.delete(id); });
            this.claimTurns.set(id, tail);
            await turn;
        }
        if (!background.getStore()) boost(this.sceneLane);
        await this.frameJobs.get(out);
        return read();
    }

    // Склейка слоёв: batch — [{ out, layers }], все кадры одним ffmpeg (каждая картинка читается один раз, лист кадров
    // анимации — тоже). Числа из данных игры чистим: не число или чужой размах — слой по умолчанию
    async renderFrames(id, batch, screen) {
        // Своя очередь: миниатюра кадра (она держит общее место) сама зовёт этот метод — на общей встали бы намертво
        const bg = await this.sceneSlot();
        const tmps = [];
        try {
            await this.tidy(id);
            await fsp.mkdir(path.join(this.mediaDir, id, 'scenes'), { recursive: true });
            await fsp.mkdir(path.join(this.mediaDir, id, 'gallery'), { recursive: true });
            // Картинки слоёв — по одному входу на файл; кадр листа анимации — готовым файлом кадра (лист режем один раз)
            const inputs = [];
            const inputOf = new Map();
            const sizeOf = new Map();     // ключ источника → его размер { iw, ih }: по нему graph вырезает видимую часть огромного слоя
            const broken = new Set();     // кадры листов, которые не удалось нарезать
            const { cellOf, srcKey } = compose;
            for (const b of batch) {
                for (const p of b.layers) {
                    const key = p.rel && srcKey(p);
                    if (!key || inputOf.has(key)) continue;
                    const c = cellOf(p);
                    if (c) {
                        const i = Math.max(0, Math.min(c.n - 1, Number(c.i) || 0));
                        const file = (await this.sheetCells(id, p.rel, c.n, c.dir, i).catch(() => null))?.[i];
                        if (!file) { inputOf.set(key, null); broken.add(key); continue; }
                        inputOf.set(key, inputs.length / 2);
                        inputs.push('-i', file);
                        continue;
                    }
                    // Пол из карты — готовый PNG в floorDir: читаем как есть. Файла нет (убрала чистка после сборки) — кадр не склеиваем,
                    // как и без кадра листа: склейка без комнаты легла бы в файл кадра с комнатой навсегда
                    if (p.rel.startsWith(FLOOR_REL)) {
                        const file = path.join(this.floorDir(id), path.basename(p.rel));
                        if (!(await fsp.access(file).then(() => true, () => false))) { inputOf.set(key, null); broken.add(key); continue; }
                        inputOf.set(key, inputs.length / 2);
                        inputs.push('-i', file);
                        continue;
                    }
                    const img = await this.image(id, p.rel);
                    if (!img) { inputOf.set(key, null); continue; }
                    const tmp = path.join(this.mediaDir, id, 'scenes', `${process.pid}-${crypto.randomBytes(4).toString('hex')}.src`);
                    await fsp.writeFile(tmp, img.data);
                    tmps.push(tmp);
                    sizeOf.set(key, sourceSize(img.data));
                    inputOf.set(key, inputs.length / 2);
                    inputs.push('-i', tmp);
                }
            }
            // Кадр без единого слоя не склеить, а без кадра листа (не нарезался) — склеили бы неверно и запомнили навсегда:
            // просили его — ошибка (попросят снова — попробуем снова); сосед — просто без него
            const jobs = batch.filter((b) => b.layers.some((p) => p.rel && inputOf.get(srcKey(p)) != null) && !b.layers.some((p) => p.rel && broken.has(srcKey(p))));
            if (!jobs.includes(batch[0])) throw new Error('нет слоёв');
            const sized = jobs.map((b) => ({ ...b, layers: b.layers.map((p) => ({ ...p, ...sizeOf.get(srcKey(p)) })) }));
            await this.renderInto(sized, screen, { inputs, inputOf, place: true });
        } finally {
            for (const t of tmps) await fsp.rm(t, { force: true });
            this.sceneRelease(bg);
        }
    }

    // Общая часть склейки по готовым входам: граф и ffmpeg — общий построитель (sceneCompose.js, им же склеивает помощник).
    // jobs — [{ out, layers, thumb }]. place: true — файлы встают на свои места (renderFrames): кадр, потом его миниатюра, как
    // раньше; false — ffmpeg пишет сразу в jobs[i].out и .thumb, а что с ними делать, решает вызывающий (renderOwn: сверка кадра помощника)
    async renderInto(jobs, screen, { inputs, inputOf, place }) {
        const g = compose.graph(jobs, screen, inputOf);
        const suffix = () => `${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
        const finals = g.outs.map((o) => (o.kind === 'thumb' ? jobs[o.job].thumb : jobs[o.job].out));
        const files = place ? finals.map((final) => `${final}.${suffix()}`) : finals;
        const outs = [];
        // На место сначала кадр, потом его миниатюра: как и раньше
        g.outs.map((o, i) => i).sort((p, q) => (g.outs[p].job - g.outs[q].job) || ((g.outs[p].kind === 'frame' ? 0 : 1) - (g.outs[q].kind === 'frame' ? 0 : 1)))
            .forEach((i) => outs.push([files[i], finals[i]]));
        try {
            await new Promise((resolve, reject) => {
                const proc = spawn('ffmpeg', compose.argv(inputs, g, files));
                let err = '';
                proc.stderr.on('data', (d) => { err += d; });
                const waits = Math.max(1, Math.ceil(jobs.length / 4), Math.min(FRAME_WAITS, Math.ceil(compose.pointsOf(jobs, screen) / FRAME_POINTS)));
                const timer = setTimeout(() => proc.kill('SIGKILL'), THUMB_TIMEOUT_MS * waits);
                proc.on('error', (e) => { clearTimeout(timer); reject(e); });
                proc.on('close', (code) => { clearTimeout(timer); if (code === 0) resolve(); else reject(new Error(`ffmpeg: ${code} ${err.slice(-200)}`)); });
            });
            if (place) for (const [tmp, out] of outs) await settleFile(tmp, out);
        } catch (e) {
            // Не вышло: недописанное не оставляем (при place: false это сами файлы результата)
            for (const [tmp] of outs) await fsp.rm(tmp, { force: true });
            throw e;
        } finally {
            if (place) for (const [tmp] of outs) await fsp.rm(tmp, { force: true });
        }
    }

    // --- Склейка кадров на помощнике (pictureWork.js): рецепт, источники, запись и сверка ---

    // Старые временные файлы картинок: недоделанные .src и .tmp кадров, миниатюр, копий и клеток игры и загрузки помощника в
    // _media/.helper-up/. Раз за запуск сервера для папки загрузок и раз для каждой игры, старше TIDY_MS: перед первой склейкой игры, а
    // у остальных — проходом prepPass, иначе остатки игры, которую не открывают, лежали бы вечно (у одной — 210 пустых .src)
    async tidy(id) {
        const old = async (dir, test) => {
            for (const name of await fsp.readdir(dir).catch(() => [])) {
                if (!test(name)) continue;
                const file = path.join(dir, name);
                const st = await fsp.stat(file).catch(() => null);
                if (st && Date.now() - st.mtimeMs > TIDY_MS) await fsp.rm(file, { force: true });
            }
        };
        if (!this.tidied.has('')) { this.tidied.add(''); await old(path.join(this.mediaDir, '.helper-up'), () => true); }
        if (this.tidied.has(id)) return;
        this.tidied.add(id);
        for (const dir of ['scenes', 'gallery', 'view', 'cells']) await old(path.join(this.mediaDir, id, dir), (n) => n.endsWith('.src') || n.endsWith('.tmp'));
        await old(this.floorDir(id), (n) => n.endsWith('.tmp'));
        // Недописанные кэши замеров и склейки сборки (writeAtomic, computeIndex) лежат в самой папке игры в _media
        await old(path.join(this.mediaDir, id), (n) => /^gallery[\w-]*\.json\.\d+\.(?:next|tmp)$/.test(n));
    }

    // Полы из карт (mapFloor.renderFloor): PNG по ключу пола, рядом с кадрами игры, не в её папке
    floorDir(id) { return path.join(this.mediaDir, id, 'maps'); }

    // Что склеивать для кадра hash: его слои, под ними пол из карты (FLOORS), всё — в разрешении CG (HIRES, k): слои сдвинуты и
    // увеличены в k раз, экран тоже. Пол рисуется сразу в целом масштабе (тайлы — ближайшим соседом) и ложится на весь экран.
    // Пол не нарисовался (карту убрали, лист битый, ffmpeg по таймауту) — кадр без пола: файл склейки от слоёв, и он тот же, что
    // у кадра без пола, и missed: этот раз без пола, а миниатюра — не на место настоящей (cgThumb), иначе
    // она осталась бы без комнаты навсегда. all — gallery-scenes.json игры. Ответ: { layers, screen, missed } для renderFrames,
    // frameOut и помощника
    async drawOf(id, hash, layers, all, screen, root) {
        const floor = all?.[FLOORS]?.[hash] || null;
        const big = enlarged(hash, layers, all, screen);
        const { k, size } = big;
        let out = big.layers;
        if (floor && floor.map && !Array.isArray(layers[0]?.crop) && root) {
            try {
                const game = await mapFloor.openGame(root);
                const scale = Math.ceil(k);
                const r = game ? await mapFloor.renderFloor(game, floor.map, screen, this.floorDir(id), { scale }) : null;
                // Карты или игры нет (обновили, убрали) — как сбой: кадр без пола, миниатюра не на место настоящей
                if (!r) throw new Error(game ? `карты ${floor.map.id} нет` : 'игра не открылась');
                out = [floorLayer(r.file, k), ...out];
                this.floorMissed.delete(`${id}\n${hash}`);
            } catch (e) {
                // В лог — один раз на кадр, пока не починится: плеер просит кадры десятками
                if (!this.floorMissed.has(`${id}\n${hash}`)) console.warn(`[Галерея] ${id}: пол кадра ${hash}: ${e.message}`);
                // Список не растёт без конца: при переполнении начинаем заново (кадр без пола просто попробует ещё раз)
                if (this.floorMissed.size >= FLOOR_MISSED_MAX) this.floorMissed.clear();
                this.floorMissed.add(`${id}\n${hash}`);
                return { layers: out, screen: size, missed: true };
            }
        }
        return { layers: out, screen: size };
    }

    // Кадры, чей пол в последний раз не нарисовался из-за сбоя («игра\nхэш»)
    get floorMissed() { if (!this._floorMissed) this._floorMissed = new Set(); return this._floorMissed; }

    // Миниатюра склейки: у кадра с полом из карты ключ пола — в имени файла (комната сменилась — новая миниатюра). Пол в
    // последний раз не нарисовался (floorMissed) — путь без пола: миниатюра без комнаты не займёт место настоящей. real — путь
    // настоящей миниатюры, что бы ни было в прошлый раз (её и ищем сначала). all — gallery-scenes.json игры (не дали — прочитаем)
    async cgThumb(id, rel, all = null, real = false) {
        const h = rel.slice(CG_PREFIX.length);
        // Склеек на руках нет — имя из карты (thumbMap), без разбора gallery-scenes.json. Склейки в ней нет — как при all[h] === undefined
        if (!all) {
            const t = await this.thumbMap(id);
            if (t) {
                if (!Object.hasOwn(t, h)) return this.thumbPath(id, rel);
                const n = t[h];
                const name = Array.isArray(n) ? n[real || !this.floorMissed.has(`${id}\n${h}`) ? 0 : 1] : n;
                // Имя — только хэш: путь из файла карты не выведет из папки миниатюр
                if (/^[0-9a-f]{20}$/.test(name)) return path.join(this.mediaDir, id, 'gallery', `${name}.webp`);
            }
            all = await this.scenesOf(id);
        }
        const floor = all?.[FLOORS]?.[h];
        return this.thumbPath(id, rel, all?.[h] || null, floor && floor.key && (real || !this.floorMissed.has(`${id}\n${h}`)) ? floor.key : null);
    }

    // Имена миниатюр всех склеек игры (без .webp) — той же thumbPath, что и cgThumb со склейками на руках. Кадр с полом — пара
    // [с полом, без пола]: какое брать, решает floorMissed в момент вопроса
    thumbNames(id, all) {
        const floors = all[FLOORS] || {};
        const t = {};
        for (const [h, layers] of Object.entries(all)) {
            if (h === FLOORS || h === HIRES) continue;
            const name = (key) => path.basename(this.thumbPath(id, CG_PREFIX + h, layers || null, key), '.webp');
            const key = floors[h]?.key;
            t[h] = key ? [name(key), name(null)] : name(null);
        }
        return t;
    }

    // Имена всех файлов scenes/ и gallery/, которые могут понадобиться по этому оглавлению: всё, что отдают по адресу, сначала проходит через
    // resolve, а значит лежит в indexFiles — и сердечки, и подборки, и люди, и обложки. all — описания склеек, floors — файлы полов игры (floorDir).
    // Для уборки ничьих (galleryStale.js), поэтому с запасом: и кадр без пола (в тот раз не нарисовался, drawOf), и ролик с прозрачностью и без
    liveNames(id, index, all, floors = []) {
        const scenes = new Set(), gallery = new Set(Object.values(this.thumbNames(id, all)).flat().map((n) => `${n}.webp`));
        const keys = new Set(Object.values(all[FLOORS] || {}).map((f) => f?.key));
        // Пол, ключа которого в описаниях нет (данные игры правили без пересборки), — чей угодно
        const strange = floors.filter((f) => !keys.has(mapFloor.keyOfFile(f)));
        for (const [h, layers] of Object.entries(all)) {
            if (!Array.isArray(layers)) continue;
            const { k, layers: big, size } = enlarged(h, layers, all, index.screen);
            const key = all[FLOORS]?.[h]?.key;
            const under = key ? [mapFloor.floorFile('', key, Math.ceil(k)), ...strange].map((f) => [floorLayer(f, k)]) : [];
            for (const floor of [[], ...under]) scenes.add(path.basename(this.frameOut(id, [...floor, ...big], size)));
        }
        for (const rel of indexFiles(index)) for (const r of VIDEO.test(rel) ? [rel, alphaRel(rel)] : [rel]) gallery.add(path.basename(this.thumbPath(id, r)));
        return { scenes, gallery };
    }

    // Собрано ли оглавление нынешними правилами (по другим имена файлов могли быть другими)
    current(index) { return rulesOf(index).startsWith(`${RULES} `) && (!index.codeCg || index.codeCg === galleryCodeCg.CODE_CG_VERSION); }

    // Ничьи картинки одной игры (galleryStale.js, find) — в своём процессе, если он есть
    staleOf(id) { return this.staleHost ? this.staleHost.build(id) : stale.find(this, id); }

    // Проход уборки ничьих картинок (server.js, раз в сутки); второй вызов подряд получает идущий
    sweepStale(ids, opts) {
        if (!this.staleRun) this.staleRun = stale.pass(this, ids, opts).finally(() => { this.staleRun = null; });
        return this.staleRun;
    }

    // Карта миниатюр склеек игры { h: имя | [с полом, без пола] }; null — файла склеек нет. Лента и сетка спрашивают миниатюры
    // склеек десятков игр подряд, и каждая игра вне памяти склеек разбирала gallery-scenes.json (до 14 МБ, 0,15–0,5 с главного
    // потока) — даже когда миниатюра уже лежала на диске. Карта в разы меньше и лежит рядом (gallery-thumbs.json): новым сборкам
    // её пишет computeIndex, старым — первый вопрос. Отметка s — по файлу склеек: его переписали — строим заново
    async thumbMap(id) {
        const st = await fsp.stat(this.scenesPath(id)).catch(() => null);
        if (!st) return null;
        const s = scenesStamp(st);
        this.thumbMemo = this.thumbMemo || new ByteLru(8 * 2 ** 20);
        const hit = this.thumbMemo.get(id);
        if (hit?.s === s) return hit.t;
        let text = await fsp.readFile(this.thumbsPath(id), 'utf8').catch(() => '');
        let map = null;
        try { map = JSON.parse(text); } catch { /* карты нет или она битая — построим */ }
        if (map?.s !== s || !map?.t || typeof map.t !== 'object') {
            // Склейки и отметка — из одного открытого файла, не из sceneMemo: во время commitIndex по пути уже лежит новый файл, а в
            // памяти склеек ещё прежний, и карта прежних имён легла бы с новой отметкой
            const fh = await fsp.open(this.scenesPath(id)).catch(() => null);
            if (!fh) return null;
            try {
                const fst = await fh.stat();
                const all = JSON.parse((await fh.readFile('utf8')).replace(/^\uFEFF/, ''));
                map = { s: scenesStamp(fst), t: this.thumbNames(id, all && typeof all === 'object' ? all : {}) };
            } catch { return null; } finally { await fh.close().catch(() => {}); }
            text = JSON.stringify(map);
            // Записать не вышло (диск полон) — карта в памяти всё равно работает до перезапуска
            await writeAtomic(this.thumbsPath(id), text).catch(() => {});
        }
        this.thumbMemo.set(id, { s: map.s, t: map.t, bytes: text.length });
        return map.t;
    }

    // После сборки: файлы полов, на которые больше не ссылается ни один кадр (карту поправили, сменилась версия рисунка), — прочь.
    // keys — ключи полов новой сборки (массив или Set). Недописанные .tmp не трогаем: их убирает tidy
    async pruneFloors(id, keys) {
        const keep = new Set(keys || []);
        const dir = this.floorDir(id);
        for (const name of await fsp.readdir(dir).catch(() => [])) {
            const key = mapFloor.keyOfFile(name);
            if (key && !keep.has(key)) await fsp.rm(path.join(dir, name), { force: true });
        }
    }

    // Рецепт кадра для доски: где лежат кадр и миниатюра, размеры и предел файлов, ключ распознавания и поколение игры (forget).
    // null — это не склейка или слоёв нет
    async framePlan(id, rel) {
        const m = /^@cg\/([0-9a-f]{20})$/.exec(rel);
        if (!m) return null;
        const layers = (await this.scenesOf(id))[m[1]];
        if (!layers || !layers.length) return null;
        const found = await this.resolve(id, rel);
        if (!found) return null;
        const index = await this.cached(id);
        // Пол из карты и разрешение CG (drawOf): помощник склеивает то же, что сервер; layers — слои кадра (ключ распознавания)
        const draw = await this.drawOf(id, m[1], layers, await this.scenesOf(id), index?.screen || screenOf(await this.system(found.root)), found.root);
        const screen = draw.screen;
        const size = compose.frameSize(draw.layers, screen);
        const thumb = compose.thumbSize(size.w, size.h);
        // Окно врезки берётся у первого слоя, даже нечитаемого (как в graph), и числа чистим так же, как cropOf
        const crop = Array.isArray(draw.layers[0]?.crop) ? draw.layers[0].crop.map((v) => Math.max(0, Math.round(Number(v) || 0))) : null;
        return {
            game: id, rel, out: this.frameOut(id, draw.layers, screen), thumb: await this.cgThumb(id, rel), screen, crop, w: size.w, h: size.h, tw: thumb.w, th: thumb.h,
            max: Math.min(MAX_FRAME_BYTES, 4 * size.w * size.h + 64 * 1024), vkey: this.visionKey(rel, 0, layers), gen: this.forgotten.get(id) || 0, layers, draw: draw.layers,
            missed: !!draw.missed,
        };
    }

    // Картинки слоёв кадра для помощника: { layers: [{ s (sha256), x, y, zx, zy, op, o, b, iw, ih }], sources: [{ sha256, size, read }], cost } или
    // null — слоёв не прочитать, лист не нарезался или источники в сумме больше FRAME_SOURCE_MAX: тогда кадр склеивает сервер. Слой,
    // который не читается, пропускается, как в renderFrames. cost — оценка памяти ffmpeg: 8 байт на точку каждого источника и
    // 4 на точку экрана на слой и два запасных. Хеш источника — из srcMemo, пока файл не менялся (путь, размер, mtime)
    async frameSources(id, plan) {
        const { screen } = plan;
        const sources = [];
        const seen = new Map();
        const layers = [];
        let bytes = 0;
        let points = 0;
        for (const p of plan.draw || plan.layers) {
            if (!p.rel) continue;
            const c = compose.cellOf(p);
            let file;
            const floor = p.rel.startsWith(FLOOR_REL);
            if (floor) {
                // Пол из карты: PNG в floorDir (framePlan его уже нарисовал)
                file = path.join(this.floorDir(id), path.basename(p.rel));
                if (!(await fsp.access(file).then(() => true, () => false))) continue;
            } else if (c) {
                // Нарезка листа — в «Тихо» внутри хода кадров: рецепты не должны занять второе ядро
                const i = Math.max(0, Math.min(c.n - 1, Number(c.i) || 0));
                file = (await inBackground(() => this.sheetCells(id, p.rel, c.n, c.dir, i, (fn) => this.pictureTurn(fn))).catch(() => null))?.[i];
                if (!file) return null;
            } else {
                file = (await this.resolve(id, p.rel))?.file;
                if (!file) continue;
            }
            const read = async () => (c || floor ? await fsp.readFile(file) : (await this.image(id, p.rel))?.data || null);
            const st = await fsp.stat(file);
            const mk = `${file}\n${st.size}\n${st.mtimeMs}`;
            let m = this.srcMemo.get(mk);
            if (m) { this.srcMemo.delete(mk); this.srcMemo.set(mk, m); } else {
                const data = await read();
                if (!data) continue;
                // У JPEG маркер размера бывает дальше начала (Exif) — его ищем во всём файле
                const dims = pngSize(imageHead.isJpeg(data) ? data : data.subarray(0, 512));
                m = { game: id, sha256: crypto.createHash('sha256').update(data).digest('hex'), size: data.length, px: dims?.w && dims?.h ? dims.w * dims.h : 0, dims: sourceSize(data) };
                this.srcMemo.set(mk, m);
                if (this.srcMemo.size > SRC_MEMO) this.srcMemo.delete(this.srcMemo.keys().next().value);
            }
            if (!seen.has(m.sha256)) {
                seen.set(m.sha256, true);
                sources.push({ sha256: m.sha256, size: m.size, read });
                bytes += m.size;
                points += m.px || screen.w * screen.h;
                if (bytes > FRAME_SOURCE_MAX) return null;
            }
            // Размер источника — как у своей склейки (renderFrames): клетке листа и полу он не нужен
            layers.push({ s: m.sha256, ...compose.wireLayer(p), ...(c || floor ? {} : m.dims) });
        }
        if (!layers.length) return null;
        return { layers, sources, cost: 8 * points + 4 * screen.w * screen.h * (layers.length + 2) };
    }

    // Кадр и миниатюра от помощника — на свои места. Временные файлы — в _media/.helper-up/ (та же файловая система, но не папка
    // игры), поколение игры проверяется до и после: пересобрали (forget) — ничего не остаётся. По каждому файлу отдельно: есть —
    // 'exists', иначе rename (жёстких ссылок нет: на SMB их часто нет). Кадр встаёт раньше миниатюры, как у сервера.
    // → { frame, thumb: 'written' | 'exists' } или 'stale'
    async writeFrame(id, plan, { frame, thumb }) {
        const dir = path.join(this.mediaDir, '.helper-up');
        await fsp.mkdir(dir, { recursive: true });
        await this.tidy(id);
        const tag = `${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
        const tmps = { frame: path.join(dir, `${tag}.frame.up`), thumb: path.join(dir, `${tag}.thumb.up`) };
        const written = [];
        try {
            await fsp.writeFile(tmps.frame, frame);
            await fsp.writeFile(tmps.thumb, thumb);
            if ((this.forgotten.get(id) || 0) !== plan.gen) return 'stale';
            await fsp.mkdir(path.join(this.mediaDir, id, 'scenes'), { recursive: true });
            await fsp.mkdir(path.join(this.mediaDir, id, 'gallery'), { recursive: true });
            const res = {};
            for (const [name, dst] of [['frame', plan.out], ['thumb', plan.thumb]]) {
                if (await wholeWebp(dst)) { res[name] = 'exists'; continue; }
                await settleFile(tmps[name], dst);
                res[name] = 'written';
                written.push(dst);
            }
            if ((this.forgotten.get(id) || 0) !== plan.gen) {
                for (const f of written) await fsp.rm(f, { force: true });
                return 'stale';
            }
            return res;
        } finally {
            await fsp.rm(tmps.frame, { force: true });
            await fsp.rm(tmps.thumb, { force: true });
        }
    }

    // Свой кадр сервера по тому же рецепту и тем же общим кодом склейки (renderInto), что у помощника, — для сверки. Во временные
    // файлы _media/.helper-up/; renderFrames не зовётся. src — frameSources. null — не вышло (источник поменяли, ffmpeg упал).
    // → { frame, thumb (байты), frameFile, thumbFile }; файлы остаются, пока их не поставит replaceFrame или не удалит removeOwn
    async renderOwn(id, plan, src) {
        const dir = path.join(this.mediaDir, '.helper-up');
        await fsp.mkdir(dir, { recursive: true });
        const tag = `${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
        const tmps = [];
        const bg = await this.sceneSlot();
        const frameFile = path.join(dir, `${tag}.frame.own`);
        const thumbFile = path.join(dir, `${tag}.thumb.own`);
        try {
            const inputs = [];
            const inputOf = new Map();
            for (const s of src.sources) {
                const data = await s.read();
                if (!data || data.length !== s.size || crypto.createHash('sha256').update(data).digest('hex') !== s.sha256) return null;
                const file = path.join(dir, `${tag}-${inputOf.size}.src`);
                await fsp.writeFile(file, data);
                tmps.push(file);
                inputOf.set(s.sha256, inputs.length / 2);
                inputs.push('-i', file);
            }
            const layers = src.layers.map(compose.unwire);
            if (plan.crop) layers[0].crop = plan.crop;
            await this.renderInto([{ out: frameFile, thumb: thumbFile, layers }], plan.screen, { inputs, inputOf, place: false });
            return { frame: await fsp.readFile(frameFile), thumb: await fsp.readFile(thumbFile), frameFile, thumbFile };
        } catch {
            await this.removeOwn({ frameFile, thumbFile });
            return null;
        } finally {
            for (const t of tmps) await fsp.rm(t, { force: true });
            this.sceneRelease(bg);
        }
    }

    removeOwn(own) {
        return Promise.all([own.frameFile, own.thumbFile].map((f) => fsp.rm(f, { force: true })));
    }

    // Кадр помощника не сошёлся со своим: на место встают файлы сервера (rename перезаписывает). Поколение игры — до и после:
    // пересобрали — своих файлов на месте нет. → true, если встали
    async replaceFrame(id, plan, own) {
        if ((this.forgotten.get(id) || 0) !== plan.gen) { await this.removeOwn(own); return false; }
        await settleFile(own.frameFile, plan.out);
        await settleFile(own.thumbFile, plan.thumb);
        if ((this.forgotten.get(id) || 0) !== plan.gen) {
            await fsp.rm(plan.out, { force: true });
            await fsp.rm(plan.thumb, { force: true });
            return false;
        }
        return true;
    }

    // Кадры заранее через помощника: кадры rels (type 'thumb' — нужна миниатюра, 'image' — сам кадр) встают на доску видом
    // 'compose' (своя очередь на игру, общей цепочки нет), first — вперёд всех (человек открыл галерею). Готовый нужный файл на доску
    // не ставится. Ждём, пока помощник всё сделает. → кадры, которые должен сделать сервер: не склейки, не получилось, отдали
    // серверу, разбор выключили. Помощника со склейкой на связи нет — все
    async composeAhead(id, rels, type, { first = false } = {}) {
        if (!this.work.helping('compose')) return rels;
        const left = [];
        const asked = [];
        for (const rel of rels) {
            const plan = rel.startsWith(CG_PREFIX) ? await this.framePlan(id, rel).catch(() => null) : null;
            if (!plan) { left.push(rel); continue; }
            if (await wholeWebp(type === 'thumb' ? plan.thumb : plan.out)) continue;
            asked.push({ rel, handle: this.work.submit({ game: id, kind: 'compose', rel, key: plan.vkey, layers: plan.layers, type, first }) });
        }
        for (const { rel, handle } of asked) {
            const r = await handle.promise;
            if (!r.value) left.push(rel);
        }
        return left;
    }

    // Образцы распознавания альбомов CG (visionSamples) без ответа и без миниатюры — помощнику, вперёд всей очереди: visionPass
    // дальше ждёт каждый образец вне хода кадров (judge), и миниатюра к тому времени лежит. Само распознавание считает сервер
    async visionAhead(id) {
        if (!this.work.helping('compose') || !this.vision.available || turnedOff()) return;
        const index = await this.cached(id);
        if (!index) return;
        const all = await this.scenesOf(id);
        const { scores, embeds } = await this.visionLoad(id);
        const lists = [...index.albums.filter((a) => a.kind === 'cg' && !a.anim && !a.panel).flatMap((a) => this.visionGroups(a)), ...(index.visionProbe || [])];
        const mine = new Map();
        for (const rel of lists.flat()) {
            const layers = rel.startsWith(CG_PREFIX) ? all[rel.slice(CG_PREFIX.length)] : null;
            if (!layers || mine.has(rel)) continue;
            const key = this.visionKey(rel, 0, layers);
            if (scores[key] !== undefined && (embeds[key] || scores[key] === VISION_FAILED)) continue;
            const plan = await this.framePlan(id, rel).catch(() => null);
            if (!plan || (await wholeWebp(plan.thumb))) continue;
            mine.set(rel, this.work.submit({ game: id, kind: 'compose', rel, key: plan.vkey, layers: plan.layers, type: 'thumb', first: true }));
        }
        if (mine.size) this.sampleWork.set(id, mine);
    }

    // Проход по образцам кончился: что осталось на доске, ему не нужно
    visionAheadEnd(id) {
        const mine = this.sampleWork.get(id);
        this.sampleWork.delete(id);
        if (mine) this.work.release([...mine.values()]);
    }

    // Лист кадров анимации — отдельными файлами кадров (в _media/<игра>/cells/), режем один раз: склейке кадра не нужно
    // каждый раз читать лист в 25 экранов шириной. Ответ — пути кадров по порядку. need — номер нужного кадра: готов ли лист, судим
    // по нему, а не по всем клеткам: их бывает 60, а спрашивают лист на каждый кадр склейки
    // turn — как пустить нарезку (pictureTurn в «Тихо»: помощнику рецепты готовятся рядом с моделями, но второго ядра им не даём)
    async sheetCells(id, rel, n, dir, need, turn = null) {
        const found = await this.resolve(id, rel);
        if (!found) return null;
        const st = await fsp.stat(found.file);
        const dirOut = path.join(this.mediaDir, id, 'cells');
        const stem = crypto.createHash('sha1').update(`${rel}\n${st.size}\n${st.mtimeMs}\n${n}${dir}`).digest('hex').slice(0, 20);
        const files = Array.from({ length: n }, (_, i) => path.join(dirOut, `${stem}_${String(i).padStart(3, '0')}.webp`));
        if (await wholeWebp(files[need])) return files;
        this.cellJobs = this.cellJobs || new Map();
        // Сначала ход, потом заявка: в cellJobs — только нарезка, что уже идёт. Заявку, что сама ждёт хода, ждала бы и склейка, которая этот
        // ход держит (renderFrames внутри pictureTurn), — и оба навсегда
        if (turn && !this.cellJobs.has(stem)) return turn(() => this.sheetCells(id, rel, n, dir, need));
        if (!this.cellJobs.has(stem)) {
            const cut = async () => {
                await fsp.mkdir(dirOut, { recursive: true });
                const img = await this.image(id, rel);
                if (!img) throw new Error('нет листа');
                const tag = `${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
                const src = path.join(dirOut, `${tag}.src`);
                await fsp.writeFile(src, img.data);
                const grid = compose.cellFilter(n, dir);
                if (!grid) throw new Error('сетка листа не сходится');
                try {
                    await new Promise((resolve, reject) => {
                        const proc = spawn('ffmpeg', ['-v', 'error', '-y', '-i', src, '-vf', `format=rgba,${grid}`, '-fps_mode', 'passthrough', '-start_number', '0',
                            '-c:v', 'libwebp', '-quality', '92', '-compression_level', '0', '-f', 'image2', path.join(dirOut, `${tag}_%03d.webp`)]);
                        let err = '';
                        proc.stderr.on('data', (d) => { err += d; });
                        const timer = setTimeout(() => proc.kill('SIGKILL'), THUMB_TIMEOUT_MS * 2);
                        proc.on('error', (e) => { clearTimeout(timer); reject(e); });
                        proc.on('close', (code) => { clearTimeout(timer); if (code === 0) resolve(); else reject(new Error(`ffmpeg: ${code} ${err.slice(-200)}`)); });
                    });
                    // Готовые кадры — под своими именами
                    for (let i = 0; i < n; i++) await settleFile(path.join(dirOut, `${tag}_${String(i).padStart(3, '0')}.webp`), files[i]);
                } finally {
                    await fsp.rm(src, { force: true });
                    for (let i = 0; i < n; i++) await fsp.rm(path.join(dirOut, `${tag}_${String(i).padStart(3, '0')}.webp`), { force: true });
                }
                return files;
            };
            this.cellJobs.set(stem, cut().finally(() => this.cellJobs.delete(stem)));
        }
        return this.cellJobs.get(stem);
    }

    // Склеек сразу — по ядру (не меньше двух и не больше четырёх)
    sceneSlot() { return take(this.sceneLane); }
    sceneRelease(bg) { give(this.sceneLane, bg); }

    // Файл набора Spine для плеера (атлас, скелет, страницы): только из перечня оглавления, под тем же корнем игры
    async spineFile(id, rel) {
        const found = await this.resolve(id, rel);
        if (!found || !this.memo.get(id)?.spine.has(rel)) return null;
        const ext = rel.split('.').pop().toLowerCase();
        const type = { atlas: 'text/plain; charset=utf-8', json: 'application/json', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }[ext];
        return type ? { file: found.file, type } : null;
    }

    // Файл модели Live2D (model3.json, moc3, текстуры, движения; ядро — нет, см. L2D_TYPE) — сейчас только ужатые текстуры для рамки
    // проигрывателя (routes/rigFrame.js, /rig/tex): только из перечня оглавления, регистр букв
    // не важен (игра ссылается на текстуру «Face.png», а на диске «face.png»). max — ужать текстуру до такой стороны (телефону
    // с MAX_TEXTURE_SIZE 4096 не загрузить лист 8192×4096): копия делается один раз и лежит в _media рядом с оглавлением
    async live2dFile(id, rel, max) {
        if (typeof rel !== 'string' || !(await this.cached(id))) return null;
        const set = this.memo.get(id)?.live2d;
        const real = set && (set.exact.has(rel) ? rel : set.lower.get(rel.toLowerCase()));
        if (!real) return null;
        const root = await this.contentRoot(id);
        const file = root && path.resolve(root, real);
        if (!file || !file.startsWith(path.resolve(root) + path.sep)) return null;
        const ext = real.split('.').pop().toLowerCase();
        const type = L2D_TYPE[ext];
        if (!type) return null;
        const side = L2D_MAX.includes(Number(max)) ? Number(max) : 0;
        if (!side || ext !== 'png') return { file, type };
        const size = pngSize(await readHead(file).catch(() => Buffer.alloc(0)));
        if (!size || Math.max(size.w, size.h) <= side) return { file, type };
        const st = await fsp.stat(file);
        const out = path.join(this.mediaDir, id, 'live2d', `${crypto.createHash('sha1').update(`v1\n${real}\n${st.size}\n${st.mtimeMs}\n${side}`).digest('hex').slice(0, 20)}.png`);
        if (!(await fsp.access(out).then(() => true, () => false))) {
            this.l2dJobs = this.l2dJobs || new Map();
            if (!this.l2dJobs.has(out)) {
                const k = side / Math.max(size.w, size.h);
                const job = (async () => {
                    const bg = await this.slot();
                    try {
                        await fsp.mkdir(path.dirname(out), { recursive: true });
                        const tmp = `${out}.${process.pid}.tmp`;
                        try {
                            await new Promise((resolve, reject) => {
                                const proc = spawn('ffmpeg', ['-v', 'error', '-y', '-i', file, '-frames:v', '1', '-vf', `scale=${Math.max(1, Math.round(size.w * k))}:${Math.max(1, Math.round(size.h * k))}:flags=lanczos,format=rgba`, '-c:v', 'png', '-f', 'image2', tmp]);
                                const timer = setTimeout(() => proc.kill('SIGKILL'), 2 * THUMB_TIMEOUT_MS);
                                proc.on('error', (e) => { clearTimeout(timer); reject(e); });
                                proc.on('close', (code) => { clearTimeout(timer); if (code === 0) resolve(); else reject(new Error(`ffmpeg: ${code}`)); });
                            });
                            await fsp.rename(tmp, out);
                        } finally { await fsp.rm(tmp, { force: true }); }
                    } finally { this.release(bg); }
                })().finally(() => this.l2dJobs.delete(out));
                this.l2dJobs.set(out, job);
            }
            // Не вышло ужать — отдаём как есть: браузер, возможно, потянет
            try { await this.l2dJobs.get(out); } catch { return { file, type }; }
        }
        return { file: out, type };
    }

    // Ролик: файл и тип. Отдаёт его server.js через sendFile — с перемоткой (Range), не целиком в память
    async video(id, rel) {
        if (!VIDEO.test(String(rel || ''))) return null;
        const found = await this.resolve(id, rel);
        if (!found) return null;
        return { file: found.file, type: (await videoType(found.file)) || VIDEO_TYPE[rel.split('.').pop().toLowerCase()] };
    }

    // Звук по виду и имени из команды события («se», «Click») → { rel, voice }: для сценариев сцен. Озвучка среди
    // эффектов (audio/se/voice_…) — voice: плеер играет её как голос
    async audioOf(id) {
        this.soundMemo.delete(id);
        const list = await this.sounds(id).catch(() => null);
        const byName = new Map();
        for (const a of list?.albums || []) {
            for (const rel of a.files) {
                const m = /^[^/]+\/([^/]+)\/(.+)\.[^./]+$/.exec(rel);
                const key = m && `${m[1].toLowerCase()}/${m[2].toLowerCase()}`;
                if (key && !byName.has(key)) byName.set(key, { rel, voice: m[1].toLowerCase() === 'se' && soundSection(rel) === 'voice' });
            }
        }
        return byName.size ? (kind, name) => byName.get(`${kind}/${String(name).toLowerCase()}`) || null : null;
    }

    // Сценарии сцен рядом с оглавлением: <index.scripts>/<отпечаток ключа>.json = { files, steps, sounds, actors? }. files — файлы
    // альбома и за ними кадры, которых в альбоме нет (их тоже можно читать: index.parts). Шаги: pic (i — номер в files), say
    // (строки как в игре; a — имена героев, которые сцена задала сама), choice (тоже a), snd (f — номер в sounds), stop,
    // wait, fx (тон, вспышка, тряска; fade — затемнение: o 1 гасит, 0 возвращает, c — цвет), anim (кадры f — номера в files,
    // d — кадров игры на каждый; loop — по кругу с кадра r, иначе один раз и встаёт на последнем; x — плавная смена кадров;
    // s — звуки [когда, номер в sounds, громкость, высота, панорама]; перед ней всегда pic с её первым кадром), rep (o 1 и 0 —
    // границы повторов цикла: нажатие их пропускает), gone (игра картинку убрала, а разговор идёт: прежняя картинка или кадр анимации
    // остаётся приглушённой до следующего pic или anim, d — за сколько кадров игры темнеет; у pic, который вернул её же, — again; прежний
    // интерфейс шаг не знает и пропускает), mv у pic (как эта картинка приходит: d — кадров игры, e — плавность MZ; без at прежний кадр
    // растворяется в ней; at и to — откуда и куда едет, [x, y, ширина, высота] в долях готового кадра, to нет — на место; o — с какой
    // прозрачности; u — под ней прежний кадр. Прежний интерфейс поле не читает и ставит готовый кадр сразу),
    // spine (врезка Spine: s — номер в spines файла сценария, id — слой, a — анимации
    // по порядку, loop, t — счётчик команд: новая пара (s, t) начинает список заново; at — место и масштаб в пикселях игры; off —
    // слой убрали; у pic и anim — box, прямоугольник экрана игры, который занимает картинка, только в сценариях со Spine и Live2D),
    // l2d (врезка Live2D: s — номер в l2ds файла сценария, id — слой, a — имена движений альбома модели по порядку, loop, t, q, ats, at,
    // off — как у spine; e — выражение, c — at это центр модели, а не угол холста, d — кадров игры на переезд к at).
    // Альбому со сценарием — флаг script. cropOf(файл) — обрезка склейки:
    // кадры анимации с разной обрезкой плеер совместить не может, такая анимация — картинкой
    // hosted — сцены-гости (i07-B): ключ альбома → [{ t, f, steps }]; первая сцена — в файле ключа, n-я — в файле «ключ\nn»,
    // альбому они дают scenes [{ t, f }] (f — номера его файлов, где играют ролики сцены)
    // Длинная ветка выбора — своим файлом { steps } рядом (scriptPath, part): плеер загружает её, когда до неё дошли. У выбора тогда
    // far — { вариант: номер файла }, а b[вариант] — «big»; номера картинок и звуков — из самого сценария; parts у сценария — по списку на
    // файл: номера картинок, которые видны только в этой ветке (по ним находят файл, когда сцену открывают на картинке)
    async writeScripts(id, root, index, pending, { cropOf = null, hosted = new Map(), looks = new Map() } = {}) {
        delete index.scripts;
        delete index.looks;
        if (!pending.size && !hosted.size) return;
        const dir = `scripts-${index.builtAt}`;
        await fsp.rm(path.join(this.mediaDir, id, dir), { recursive: true, force: true });
        const readable = new Set([...index.albums.flatMap((a) => a.files), ...(index.parts || [])]);
        // Наборы Spine, которые отдаёт плеер: скелет → { atlas, skeleton, pages, version } (как album.spine)
        const setOf = new Map(index.albums.filter((a) => a.spine).map((a) => [a.spine.skeleton, a.spine]));
        // Модели Live2D, которые отдаёт плеер: файл модели → описание альбома (движения и выражения — для перевода имён в номера)
        const modelOf = new Map(index.albums.filter((a) => a.live2d).map((a) => [a.live2d.model, a.live2d]));
        const extra = new Set();
        const done = [];
        const far = new WeakMap();      // ответ build → шаги его длинных веток по порядку номеров файлов
        const farOps = new WeakMap();   // он же → отличия видов героини в каждой из них (sceneLooks.pack, tails)
        let actors = null;
        // Прозрачные ролики (a): плеер не кладёт их на CG там, где браузер прозрачности WebM не умеет
        const alpha = new Map();
        const alphaOf = async (rel) => { if (!alpha.has(rel)) alpha.set(rel, await videoAlpha(path.join(root, realFile(rel))).catch(() => false)); return alpha.get(rel); };
        // Сценарий альбома: { files, steps, sounds, videos? } или null, если смотреть нечего. like — готовый основной сценарий той же сцены:
        // raw — она же в другом виде героини, и в свои файлы уходят ровно те же ветки, что у него (номер файла у видов один)
        const build = async (a, raw, like = null) => {
            const files = [...a.files];
            const at = new Map(files.map((f, i) => [f, i]));
            const sounds = [];
            const videos = [];
            const spines = [];
            const l2ds = [];
            const lost = new Set();     // слои, чьего набора или модели у плеера нет: их шаги и off тоже вон
            const fileAt = (f) => {
                let i = at.get(f);
                if (i === undefined) { i = files.push(f) - 1; at.set(f, i); }
                return i;
            };
            const soundAt = (f) => {
                let j = sounds.indexOf(f);
                if (j < 0) j = sounds.push(f) - 1;
                return j;
            };
            const videoAt = (f) => {
                let i = videos.indexOf(f);
                if (i < 0) i = videos.push(f) - 1;
                return i;
            };
            // Выборы с ветками: маршруты собираем после главного пути — номера его файлов и звуков прежние, а у маршрута свои made и
            // vis (склейка на краю ветки, затемнения и ролики решаются в его окружении, первая картинка ветки не теряется из-за
            // сравнения с последней картинкой главной ветки)
            const later = [];
            const pass = async (list) => {
                const made = [];
                let vis = null;     // что сейчас на экране: картинка («p<i>») или играющая анимация
                // Последний шаг без меток веток (opt, join): главный путь с ними тот же, что без них
                const lastOf = () => { for (let j = made.length - 1; j >= 0; j--) if (made[j].k !== 'opt' && made[j].k !== 'join') return made[j]; return undefined; };
                const still = (f, box, again, mv) => {
                    if (!f) return;
                    const i = fileAt(f);
                    const last = lastOf();
                    if (!(last?.k === 'pic' && last.i === i && JSON.stringify(last.box) === JSON.stringify(box))) made.push({ k: 'pic', i, ...(box ? { box } : {}), ...(again ? { again } : {}), ...(mv ? { mv } : {}) });
                    // Та же картинка тут же поехала — это её движение, а не новый шаг
                    else if (mv) last.mv = mv;
                    vis = `p${i}`;
                };
                for (const x of list) {
                    // Убрать картинку (под роликом её нет): i = -1
                    if (x.k === 'pic' && x.none) {
                        if (!(lastOf()?.k === 'pic' && lastOf().i === -1)) made.push({ k: 'pic', i: -1 });
                        vis = 'p-1';
                    // Игра картинку убрала, а разговор идёт: прежняя остаётся приглушённой. Нечего приглушать — шага нет. Та же картинка или
                    // та же петля после него — снова шагом (vis другой)
                    } else if (x.k === 'gone') {
                        if (vis && vis !== 'p-1' && vis !== 'gone') { made.push(x); vis = 'gone'; }
                    } else if (x.k === 'pic') still(x.f, x.box, x.again, x.mv);
                    else if (x.k === 'spine') {
                        const sp = x.off ? null : setOf.get(x.s);
                        if (x.off ? lost.has(x.id) : !sp) { lost.add(x.id); continue; }
                        if (x.off) { made.push(x); continue; }
                        let j = spines.findIndex((q) => q.skeleton === sp.skeleton);
                        if (j < 0) j = spines.push({ atlas: sp.atlas, skeleton: sp.skeleton, pages: sp.pages, version: sp.version }) - 1;
                        made.push({ ...x, s: j });
                    }
                    else if (x.k === 'l2d') {
                        const m = x.off ? null : modelOf.get(x.s);
                        if (x.off ? lost.has(x.id) : !m) { lost.add(x.id); continue; }
                        if (x.off) { made.push(x); continue; }
                        let j = l2ds.findIndex((q) => q.model === m.model);
                        if (j < 0) j = l2ds.push(m) - 1;
                        made.push({ ...x, s: j });
                    }
                    else if (x.k === 'vid') {
                        // Ролик — номером в videos; следующий по концу (nx) — так же
                        const v = [];
                        for (const { f, nx, ...y } of x.v) {
                            if (!f) continue;
                            v.push({ ...y, i: videoAt(f), ...(nx && nx.f ? { nx: { loop: nx.loop, x: nx.x, y: nx.y, i: videoAt(nx.f) } } : {}), ...((await alphaOf(f)) ? { a: true } : {}) });
                        }
                        made.push({ k: 'vid', v });
                    } else if (x.k === 'anim') {
                        // Чужой вид анимации пропускаем, а не падаем
                        if (!Array.isArray(x.f) || !Array.isArray(x.d) || x.f.length !== x.d.length) continue;
                        const names = x.f.map((f) => f || null);
                        const lastFrame = names.findLast(Boolean);
                        // Кадры с разной обрезкой друг на друга не лягут: показываем последний кадр картинкой (до файлов в списке)
                        if (cropOf && new Set(names.filter(Boolean).map(cropOf)).size > 1) { still(lastFrame, x.box); continue; }
                        // Файла нет в игре — пустой кадр; кадры, из которых ничего не вышло, берёт сосед
                        const q = scenes.squash(names, x.d, x.r || 0, x.x, x.s, (a, b) => a === b);
                        if (!q) { still(lastFrame, x.box); continue; }
                        const loop = !!x.loop && q.ring;
                        const key = `a${JSON.stringify([q.items, q.d, loop, q.r, q.x])}`;
                        // Тот же цикл уже идёт (после тихой смены в скрытом слое) — не перезапускаем; не-цикл играет заново
                        if (loop && key === vis) continue;
                        const first = fileAt(q.items[0]);
                        if (vis !== `p${first}`) made.push({ k: 'pic', i: first, ...(x.box ? { box: x.box } : {}) });
                        made.push({ k: 'anim', f: q.items.map(fileAt), d: q.d, loop, ...(q.r ? { r: q.r } : {}), ...(q.x.some(Boolean) ? { x: q.x } : {}),
                            ...(q.s.length ? { s: q.s.map(([t, se]) => [t, soundAt(se.f), se.vol, se.pitch, se.pan]) } : {}) });
                        vis = key;
                    } else if (x.k === 'snd') made.push({ ...x, f: soundAt(x.f) });
                    // Выбор с ветками: новый шаг (общий шаг делят альбомы), ветки b — после главного пути
                    else if (x.k === 'choice' && Array.isArray(x.routes)) {
                        const node = { k: 'choice', o: x.o, i: x.i, c: x.c, b: null, ...(x.a ? { a: x.a } : {}) };
                        later.push({ node, x });
                        made.push(node);
                    } else made.push(x);
                }
                // Затемнения — только пары, под которыми что-то сменилось; повторы цикла без шагов внутри — убрать
                return scenes.blinks(scenes.fades(made)).filter((x, i, all) => !(x.k === 'rep' && x.o && all[i + 1]?.k === 'rep' && !all[i + 1].o) && !(x.k === 'rep' && !x.o && all[i - 1]?.k === 'rep' && all[i - 1].o));
            };
            const main = await pass(raw);
            // Кусок маршрута между opt и join своего выбора — в b[n]; вложенные выборы куска дописываются в later по ходу
            for (let q = 0; q < later.length; q++) {
                const { node, x } = later[q];
                const b = x.o.map((_, k) => (k === x.i ? null : x.skip?.[k] || 'big'));
                for (const r of x.routes) {
                    if (!Array.isArray(r.script) || !(r.n >= 0 && r.n < b.length) || r.n === x.i) continue;
                    const all = await pass(r.script);
                    const from = all.findIndex((y) => y.k === 'opt' && y.c === x.c);
                    const to = from < 0 ? -1 : all.findIndex((y, j) => j > from && y.k === 'join' && y.c === x.c);
                    b[r.n] = to > from ? all.slice(from + 1, to) : 'big';
                }
                node.b = b;
                if (x.far) node.far = x.far;
            }
            const steps = choiceTidy(main);
            // Длинные ветки (far у выбора: их пометила сборка веток, galleryScenes routesOf) — своими файлами. Файл сценария всё равно велик —
            // туда же самые длинные из остальных. Мерка — без тех, что уже уходят
            const away = (y, k) => !!y.far && y.far.includes(k);
            const lean = function (name, v) { return name === 'b' && this.far ? v.map((z, k) => (away(this, k) ? 'big' : z)) : v; };
            const bytes = () => JSON.stringify(steps, lean).length + JSON.stringify(files).length;
            // Ветки выборов, что остаются в файле, вместе с вложенными: fn(выбор, вариант, шаги)
            const stay = (list, fn) => { for (const y of list) if (y.k === 'choice' && Array.isArray(y.b)) y.b.forEach((v, k) => { if (Array.isArray(v) && !away(y, k)) { fn(y, k, v); stay(v, fn); } }); };
            while (!like && bytes() > this.scriptBytes) {
                let top = null;
                stay(steps, (y, k, v) => { if (v.length) { const n = JSON.stringify(v).length; if (!top || n > top.n) top = { y, k, n }; } });
                if (!top) break;
                top.y.far = [...(top.y.far || []), top.k];
            }
            const tails = [];
            const forks = (list) => list.filter((y) => y.k === 'choice' && Array.isArray(y.b));
            const part = (list, same) => {
                const twins = same && forks(same);
                forks(list).forEach((y, j) => {
                    const mine = {};
                    y.b.forEach((v, k) => {
                        const to = twins?.[j]?.far?.[k];
                        if (same ? to === undefined : !away(y, k)) { if (Array.isArray(v)) part(v, same && [].concat(twins[j]?.b[k] || [])); return; }
                        // Пустая (вариант сразу ведёт к продолжению) остаётся на месте, файла ей не надо, как и копии другой сцены. Номер 0
                        // говорит плееру, что прежняя сборка её выбрасывала: отпечаток шагов (sceneRoute.shapeOf) — прежний, место в сцене
                        // не теряется
                        if (same ? !to : v === 'copy' || (Array.isArray(v) && !v.length)) { mine[k] = 0; return; }
                        if (!Array.isArray(v)) return;
                        scenes.eachStep(v, (z) => { delete z.far; });    // вложенные длинные — внутри её файла
                        mine[k] = tails.push(v);
                        y.b[k] = 'big';
                    });
                    delete y.far;
                    if (Object.keys(mine).length) y.far = mine;
                });
            };
            part(steps, like && like.steps);
            // Альбом Spine смотрят и без картинок: скелет на чёрном и реплики под ним. Альбомам событий картинка по-прежнему нужна
            if (!steps.some((x) => (x.k === 'pic' && x.i >= 0) || (x.k === 'vid' && x.v.length) || (a.spine && x.k === 'spine' && !x.off) || (a.live2d && x.k === 'l2d' && !x.off)) || !steps.some((x) => x.k === 'say' || x.k === 'snd')) return null;
            for (const f of [...files.slice(a.files.length), ...videos]) if (!readable.has(f)) extra.add(f);
            // Картинки, которых в самом сценарии нет: за каждой — в файл той ветки, где она видна первой
            const picsOf = (list) => { const out = new Set(); scenes.eachStep(list, (y) => { if (y.k === 'pic' && y.i >= 0) out.add(y.i); }); return out; };
            const seen = picsOf(steps);
            const parts = tails.map((v) => [...picsOf(v)].filter((i) => !seen.has(i) && seen.add(i)));
            const out = { files, steps, sounds, ...(videos.length ? { videos } : {}), ...(spines.length ? { spines } : {}), ...(l2ds.length ? { l2ds } : {}), ...(parts.length ? { parts } : {}) };
            far.set(out, tails);
            return out;
        };
        // Сводка сцены для вкладки «Сцены»: сколько реплик (с текстом) и картинок, есть ли голос, выбор, ролик, анимация, кто
        // говорит больше всех и первая реплика (f: плитка диалога показывает её поверх портрета). Считаем по готовым шагам, второго прохода по файлам игры нет. Старое оглавление её не имеет
        // Словарь подписей игры — что уже есть (сборка прохода людей не ждёт и не будит): кто говорит больше всех — как в плеере
        const dict = speakers.dictOf(id, { wake: false });
        const summarize = (out) => {
            const who = new Map();
            const pics = new Set();
            let l = 0, v = 0, c = 0, m = 0, a = 0, f = '';
            for (const x of out.steps) {
                if (x.k === 'say') {
                    let sp = null;
                    try { sp = scenes.speech(x.l || [], x.n || '', x.v || {}, out.actors || [], dict); } catch { /* строка без разбора — не считаем */ }
                    if (!sp || !sp.text) continue;
                    l++;
                    // Одной строкой и не длиннее 80 знаков (по символам, не по кодовым единицам)
                    if (!f) f = Array.from(String(sp.text).replace(/\s+/g, ' ').trim()).slice(0, 80).join('');
                    if (sp.who) who.set(sp.who, (who.get(sp.who) || 0) + 1);
                } else if (x.k === 'choice') c = 1;
                else if (x.k === 'snd' && (x.kind === 'voice' || x.kind === 'vloop')) v = 1;
                else if (x.k === 'vid' && x.v.length) m = 1;
                else if (x.k === 'anim' || ((x.k === 'spine' || x.k === 'l2d') && !x.off)) { a = 1; for (const i of x.f || []) if (i >= 0) pics.add(i); }
                else if (x.k === 'pic' && x.i >= 0) pics.add(x.i);
            }
            const top = [...who].sort((p, q) => q[1] - p[1]).slice(0, 2).map(([name]) => name);
            // b — сколько выборов с ветками (на будущее: значок «ветки» у плитки); l и p — по главному пути, плитки прежние
            let b = 0;
            scenes.eachStep(out.steps, (x) => { if (x.k === 'choice' && Array.isArray(x.b)) b++; });
            return { l, p: pics.size, ...(f ? { f } : {}), ...(top.length ? { w: top } : {}), ...(v ? { v } : {}), ...(c ? { c } : {}), ...(m ? { m } : {}), ...(a ? { a } : {}), ...(b ? { b } : {}) };
        };
        // Виды героини (sceneLooks.js): в файле сценария — отличиями от основного (looks: { sets, by, ops, files?, sounds?, videos?, parts? }; у
        // длинной ветки её отличия — в её файле, ops), в оглавлении —
        // кадры, которые можно читать (index.looks.files), каждому — номер его двойника в основном виде (of), а у сцены (looks) — обложка
        // и кадры живой плитки каждого вида номерами в files. frames — её кадры в альбоме. Старый код поля не замечает
        const lookFiles = new Map();      // кадр → номер
        const lookOf = [];
        const lookAt = (f) => { if (!lookFiles.has(f)) { lookFiles.set(f, lookFiles.size); lookOf.push(-1); } return lookFiles.get(f); };
        const dressed = async (a, steps, out, cover, frames) => {
            const mine = looks.get(steps);
            if (!mine) return null;
            // Файлы, что есть только у видов, — не в parts: там их разбирало бы распознавание
            const had = new Set(extra);
            const made = [];
            for (const x of mine.list) made.push(await build(a, x, out));
            const own = [...extra].filter((f) => !had.has(f));
            for (const f of own) extra.delete(f);
            const packed = sceneLooks.pack(out, made, (x) => far.get(x) || []);
            if (!packed) { looks.delete(steps); return null; }
            const { tails, ...diffs } = packed;
            if (tails) farOps.set(out, tails);
            const spots = (x) => new Map([...sceneLooks.spotsOf(sceneLooks.filled(x.steps, far.get(x) || []))].map(([k, y]) => [k, { i: x.files[y.i] }]));
            const base = spots(out);
            const all = made.map(spots);
            const pics = all.map((one) => {
                const to = sceneLooks.twinOf([base, ...all], one);
                const list = [...new Set(frames.map((f) => to(f) || f))];
                const n = Math.min(LOOK_PEEK, list.length);
                return [to(cover) || cover, ...(list.length < 2 ? [] : Array.from({ length: n }, (_, k) => list[Math.floor((k * list.length) / n)]))].map(lookAt);
            });
            for (const one of all) for (const [k, { i }] of one) { const n = lookAt(i); const twin = sceneLooks.atSpot(base, k); if (lookOf[n] < 0 && twin) lookOf[n] = lookAt(twin); }
            for (const f of own) lookAt(f);
            out.looks = { sets: mine.sets, by: mine.by, ...diffs };
            return { sets: mine.sets, by: mine.by, pics };
        };
        const write = async (key, out) => {
            const tails = far.get(out) || [];
            // Имена героев для «\N[1]» в репликах — из Actors.json, только если сцена их зовёт (или её длинная ветка)
            if ([out.steps, ...tails].some((list) => /\\\\[NnPp]\[/.test(JSON.stringify(list)))) {
                actors = actors || ((await readGameJson(root, path.join(root, 'data', 'Actors.json')).catch(() => null)) || []).map((x) => x?.name || '');
                out.actors = actors;
            }
            const file = this.scriptPath(id, dir, key);
            await fsp.mkdir(path.dirname(file), { recursive: true });
            for (const [i, steps] of tails.entries()) { const ops = farOps.get(out)?.[i]; await fsp.writeFile(this.scriptPath(id, dir, key, i + 1), JSON.stringify({ steps, ...(ops?.some((x) => x.length) ? { ops } : {}) })); }
            await fsp.writeFile(file, JSON.stringify(out));
            return summarize(out);
        };
        const lists = new Map();
        const sums = new Map();
        const worn = new Map();
        // Альбом CG, все кадры которого — кадры одной покадровой анимации (у Dusk River — окошко поцелуя, общее событие, которое
        // в игре идёт только поверх сцен): без реплик, выбора, роликов, голоса, Spine и Live2D его сценарий — та же петля один раз
        // под звук, а не сцена. Сценария ему не даём: строки в «Сценах» нет, в CG он — эта анимация (frontend animStill.js). Голос
        // (озвученный вздох без текста) и врезка Spine/Live2D есть только в сценарии — такой сценарий остаётся
        const animFiles = new Map();
        for (const x of index.albums) {
            if (!x.anim || x.kind === 'engine' || x.spine || x.live2d || !Array.isArray(x.files) || x.files.length < 2) continue;
            for (const f of x.files) (animFiles.get(f) || animFiles.set(f, new Set()).get(f)).add(x);
        }
        const loopStill = (a) => a.kind === 'cg' && !a.anim && Array.isArray(a.files) && a.files.length > 0
            && [...(animFiles.get(a.files[0]) || [])].some((x) => a.files.every((f) => animFiles.get(f)?.has(x)));
        const wordless = (out) => {
            const s = summarize(out);
            return !s.l && !s.c && !s.b && !s.m && !s.v && !out.steps.some((x) => (x.k === 'spine' || x.k === 'l2d') && !x.off);
        };
        for (const a of index.albums) {
            const guests = hosted.get(a.key);
            if (guests) {
                // Сцены, из которых ничего не вышло (нет картинки или ролика, реплик), выпадают: номера идут подряд
                const ok = [];
                // У альбома своя сцена (позднее событие стало гостем альбома раннего): она первая, на любом файле, под названием
                // альбома — как его зовёт список сцен. Плитка — первый кадр из f: впереди обложка альбома, иначе с приходом гостя у прежней
                // сцены сменилась бы картинка
                const first = pending.get(a.key);
                const lead = Math.max(0, a.files.indexOf(a.cover));
                const all = first ? [{ t: a.title || keyName(a.key), f: [lead, ...a.files.keys()].filter((i, k) => !k || i !== lead), steps: first }, ...guests] : guests;
                for (const x of all) {
                    const out = await build(a, x.steps);
                    if (!out) continue;
                    const look = await dressed(a, x.steps, out, a.files[x.f?.[0]] || a.cover || a.files[0] || '', (x.f || []).map((i) => a.files[i]).filter(Boolean));
                    const sum = await write(ok.length ? `${a.key}\n${ok.length}` : a.key, out);
                    ok.push({ t: x.t, f: x.f, sum, ...(x.id ? { id: x.id } : {}), ...(x.late ? { late: true } : {}), ...(x.fresh ? { fresh: true } : {}), ...(look ? { looks: look } : {}) });
                }
                if (ok.length) { lists.set(a, ok); done.push(a); }
                continue;
            }
            const raw = pending.get(a.key);
            if (!raw) continue;
            const out = await build(a, raw);
            if (!out || (loopStill(a) && wordless(out))) continue;
            const look = await dressed(a, raw, out, a.cover || a.files[0] || '', a.files);
            if (look) worn.set(a, look);
            sums.set(a, await write(a.key, out));
            done.push(a);
        }
        // Флаги — когда записаны все: сорвалась запись посередине — оглавление их не получит
        for (const a of done) { a.script = true; if (sums.has(a)) a.sum = sums.get(a); }
        for (const [a, list] of lists) a.scenes = list;
        for (const [a, look] of worn) a.looks = look;
        if (lookFiles.size) index.looks = { sets: [], files: [...lookFiles.keys()], of: lookOf };
        if (extra.size) index.parts = [...(index.parts || []), ...extra];
        if (done.length) index.scripts = dir;
    }

    // Образцы настройки внешности (sceneLooks.js) — по кадру на значение: одно место одной сцены, где виды отличаются сильнее всего. Мерим
    // только слои, которых нет у остальных видов: маленькая копия (32×24) на сетке экрана, и берём место, где наименее похожи два самых похожих
    // вида. looks, sets — из сборки (computeParts), frames — описания склеек. → [файл, …] по порядку значений
    async lookSamples(set, looks, sets, frames, entries, root, screen) {
        const spots = new Map();       // одинаковые наборы кадров меряем раз
        for (const x of looks.values()) {
            if (!x.sets.includes(set.key)) continue;
            const seen = set.options.map((o) => x.list[x.by[x.sets.map((k) => (k === set.key ? o.value : sets.find((y) => y.key === k).start)).join(',')]]);
            if (seen.some((steps) => !steps)) continue;
            const maps = seen.map((steps) => sceneLooks.spotsOf(steps));
            for (const k of maps[0].keys()) {
                const files = maps.map((m) => m.get(k)?.i);
                if (files.every(Boolean)) spots.set(files.join('\n'), { files, kinds: new Set(files).size });
            }
        }
        const top = Math.max(0, ...[...spots.values()].map((x) => x.kinds));
        if (top < 2) return null;
        const best = [...spots.values()].filter((x) => x.kinds === top);
        const few = best.filter((_, i) => i % Math.ceil(best.length / LOOK_TRIES) === 0);
        const small = new Map();
        const pic = async (rel) => {
            if (!small.has(rel)) small.set(rel, (await this.pixels(path.join(root, realFile(rel)), root, 'scale=32:24:flags=area,format=rgba', 32 * 24 * 4).catch(() => null))?.px || null);
            return small.get(rel);
        };
        const paint = async (layers) => {
            const out = new Float32Array(32 * 18 * 4);
            for (const l of layers) {
                const e = entries.get(l.rel);
                const px = e && e.w && e.h && await pic(l.rel);
                if (!px) continue;
                const w = l.cell ? screen.w : e.w * Math.abs(Number(l.zx ?? 100)) / 100, h = l.cell ? screen.h : e.h * Math.abs(Number(l.zy ?? 100)) / 100;
                const x0 = l.cell ? 0 : (Number(l.x) || 0) - (l.o ? w / 2 : 0), y0 = l.cell ? 0 : (Number(l.y) || 0) - (l.o ? h / 2 : 0);
                for (let y = 0; y < 18; y++) for (let x = 0; x < 32; x++) {
                    const u = Math.floor((((x + 0.5) * screen.w / 32 - x0) / w) * 32), v = Math.floor((((y + 0.5) * screen.h / 18 - y0) / h) * 24);
                    if (u < 0 || v < 0 || u > 31 || v > 23) continue;
                    const from = (v * 32 + u) * 4, to = (y * 32 + x) * 4, a = px[from + 3] / 255;
                    for (let c = 0; c < 3; c++) out[to + c] = out[to + c] * (1 - a) + px[from + c] * a;
                    out[to + 3] = out[to + 3] * (1 - a) + 255 * a;
                }
            }
            return out;
        };
        let win = null;
        for (const { files } of few) {
            const stacks = files.map((f) => (f.startsWith(CG_PREFIX) ? frames[f.slice(CG_PREFIX.length)] || [] : [{ rel: f }]));
            const texts = stacks.map((x) => x.map(({ crop, ...l }) => JSON.stringify(l)));
            const seen = await Promise.all(stacks.map((x, i) => paint(x.filter((_, j) => !texts.every((t) => t.includes(texts[i][j]))))));
            let near = Infinity;
            for (let i = 0; i < seen.length; i++) for (let j = i + 1; j < seen.length; j++) {
                if (files[i] === files[j]) continue;
                near = Math.min(near, seen[i].reduce((sum, v, k) => sum + Math.abs(v - seen[j][k]), 0));
            }
            if (!win || near > win.near) win = { near, files };
        }
        return win && win.files;
    }

    // Языки сцен игры (services/sceneLangs.js): таблица переводов, которые игра везёт с собой, только для строк, что
    // есть в сценариях. Лежит рядом со сценариями (langs.json) — со сборкой галереи пропадает и строится заново; в
    // памяти — последние LANG_MEMO игр. Строится один раз, одновременные запросы ждут одну сборку. Нет сценариев — null
    async sceneLangs(id, index = null) {
        index = index || await this.cached(id);
        if (!index || !index.scripts) return null;
        const dir = index.scripts;
        const hit = this.langMemo.get(id);
        if (hit && hit.dir === dir) return hit.table;
        const tag = `${id}|${dir}`;
        if (this.langPending.has(tag)) return this.langPending.get(tag);
        const job = (async () => {
            const file = path.join(this.mediaDir, id, dir, 'langs.json');
            let table = await this.readJson(file);
            if (!table || table.v !== sceneLangs.VERSION) {
                const root = await this.contentRoot(id);
                if (!root) return null;
                table = await sceneLangs.build(root, () => this.wantedLines(id, index));
                // Без mkdir: галерею тем временем пересобрали, папки нет — заново её создавать незачем
                await fsp.writeFile(file, JSON.stringify(table)).catch(() => {});
            }
            if (this.langMemo.size >= LANG_MEMO) this.langMemo.delete(this.langMemo.keys().next().value);
            this.langMemo.set(id, { dir, table });
            return table;
        })().catch((e) => { console.warn(`[Галерея] ${id}: языки сцен не собрались: ${e.message}`); return null; })
            .finally(() => this.langPending.delete(tag));
        this.langPending.set(tag, job);
        return job;
    }

    // Что просят перевести: реплики (ключ — строки окна через перевод строки), наборы и варианты выбора, имена говорящих
    // (без тегов плагинов) — из сценариев всех альбомов со сценарием
    async wantedLines(id, index) {
        const wanted = { msgs: new Map(), optSets: new Set(), opts: new Set(), names: new Set() };
        for (const a of index.albums) {
            if (!a.script) continue;
            // Сцены-гости альбома — в файлах «ключ\nn»
            for (let n = 0; n < (Array.isArray(a.scenes) ? a.scenes.length : 1); n++) {
                const data = await this.readScript(id, index.scripts, n ? `${a.key}\n${n}` : a.key);
                // Реплики веток выбора — тоже: их переводят так же
                scenes.eachStep(Array.isArray(data?.steps) ? data.steps : [], (x) => {
                    if (x.k === 'say') { wanted.msgs.set(x.l.join('\n'), x.l); if (x.n) wanted.names.add(sceneLangs.stripTags(x.n)); }
                    else if (x.k === 'choice') { wanted.optSets.add(x.o.join('\u0000')); for (const o of x.o) wanted.opts.add(o); }
                    // Имена героев, которые сцена задала сама, ищем как имена говорящих
                    if (x.a) for (const v of Object.values(x.a)) wanted.names.add(sceneLangs.stripTags(v));
                });
            }
        }
        return wanted;
    }

    // Кто в сценах (services/sceneCast.js): ряд имён над «Сценами» и «Диалогами» и кто в каждой плитке. Как sceneLangs:
    // лежит рядом со сценариями (cast.json), новая сборка галереи — новая таблица; другая CAST_VERSION — считаем заново.
    // Говорящих даёт тот же speech(), что и плеер, — подпись плитки и ряд не расходятся с тем, что видно в сцене. Нет сценариев — null
    async cast(id, index = null) {
        index = index || await this.cached(id);
        if (!index || !index.scripts) return null;
        const dir = index.scripts;
        const hit = this.castMemo.get(id);
        if (hit && hit.dir === dir) return hit.table;
        const tag = `${id}|${dir}`;
        if (this.castPending.has(tag)) return this.castPending.get(tag);
        const job = (async () => {
            const file = path.join(this.mediaDir, id, dir, 'cast.json');
            let table = await this.readJson(file);
            if (!table || table.v !== sceneCast.CAST_VERSION) {
                // Словарь подписей игры (проход людей) — ждём: таблица пишется на диск, без словаря «Имя: текст» и «【Имя】текст» в игре,
                // которая так пишет, остались бы без говорящего до следующей CAST_VERSION
                const dict = await speakers.dictWait(id).catch(() => null);
                const tabs = { scenes: [], dialogue: [] };
                // Кадры сцены для немых сцен (sceneCast.tabCast, quiet): слои склеек (gallery-scenes.json) — по ним похожие сцены (шаг 3),
                // имена файлов — по ним имя человека (шаг 2, people.scenesOf). Вкладке «Диалоги» не нужны: их немые сцены никто не читает
                const layers = await this.scenesOf(id).catch(() => ({}));
                const framesOf = (files) => {
                    const rels = new Set();
                    const names = new Set();
                    for (const f of Array.isArray(files) ? files : []) {
                        if (rels.size >= CAST_FILES) break;
                        if (typeof f !== 'string') continue;
                        const list = f.startsWith(CG_PREFIX) ? (Array.isArray(layers[f.slice(CG_PREFIX.length)]) ? layers[f.slice(CG_PREFIX.length)] : []).map((l) => String(l?.rel || '')) : [f];
                        for (const rel of list) {
                            if (!rel) continue;
                            rels.add(rel);
                            const name = path.basename(rel).replace(FRAME_EXT, '').slice(0, 60);
                            if (name && names.size < CAST_NAMES) names.add(name);
                        }
                    }
                    return { files: [...rels], names: [...names] };
                };
                for (const a of index.albums) {
                    if (!a.script) continue;
                    const tab = a.kind === 'dialogue' ? 'dialogue' : 'scenes';
                    // Сцены-гости альбома — в файлах «ключ\nn»; ключ строки — как у плитки (SceneList): «ключ\nn» и у первой
                    for (let n = 0; n < (Array.isArray(a.scenes) && a.scenes.length ? a.scenes.length : 1); n++) {
                        const data = await this.readJson(this.scriptPath(id, dir, n ? `${a.key}\n${n}` : a.key));
                        const says = [];
                        let first = '';
                        for (const x of Array.isArray(data?.steps) ? data.steps : []) {
                            if (x.k !== 'say') continue;
                            // Имена героев, которые сцена задала сама, — поверх Actors.json, как в плеере
                            const actors = x.a ? Object.assign([...(data.actors || [])], x.a) : data.actors || [];
                            let sp = null;
                            try { sp = scenes.speech(x.l || [], x.n || '', x.v || {}, actors, dict); } catch { /* строка без разбора — не считаем */ }
                            if (sp && sp.text) { says.push(sp.who); if (!first) first = String(sp.text).split('\n')[0].trim(); }
                        }
                        const row = { key: `${a.key}\n${n}`, says };
                        if (tab === 'scenes') {
                            Object.assign(row, framesOf(data?.files || a.files));
                            // Название сцены-гостя бывает её первой репликой (sceneTitle: у события без имени) — это слова, а не название
                            const t = String(a.scenes?.[n]?.t || '').split(' — ')[0].trim();
                            if (t && first && t.slice(0, 15) === first.slice(0, 15)) row.line = true;
                        }
                        tabs[tab].push(row);
                    }
                }
                // Первый в отряде в начале игры — кандидат в главные герои (sceneCast прячет его, если он в половине сцен)
                const root = await this.contentRoot(id);
                let leader = '';
                if (root) {
                    const lead = (await this.system(root).catch(() => ({}))).partyMembers?.[0];
                    const actors = lead ? await readGameJson(root, path.join(root, 'data', 'Actors.json')).catch(() => null) : null;
                    leader = (Array.isArray(actors) && actors[lead]?.name) || '';
                }
                table = sceneCast.build(tabs, leader);
                // Проход людей сорвался — таблица без словаря неполна: ни на диск, ни в память, при следующем вызове посчитаем заново
                if (!dict && speakers.failed(id)) return table;
                // Без mkdir: галерею тем временем пересобрали, папки нет — заново её создавать незачем
                await fsp.writeFile(file, JSON.stringify(table)).catch(() => {});
            }
            if (this.castMemo.size >= LANG_MEMO) this.castMemo.delete(this.castMemo.keys().next().value);
            this.castMemo.set(id, { dir, table });
            return table;
        })().catch((e) => { console.warn(`[Галерея] ${id}: кто в сценах — не посчиталось: ${e.message}`); return null; })
            .finally(() => this.castPending.delete(tag));
        this.castPending.set(tag, job);
        return job;
    }

    // Сцена для плеера: { files, steps } — файлы альбома и шаги с готовым текстом (реплика { who, text } без кодов).
    // translate(строки) → Map(оригинал → перевод), если игру переводит Mimikin: реплики идут в перевод, как в игре.
    // opts (want, ui, known, mt, client — server.js) включает выбор языка: переводы из игры и Mimikin, язык по цепочке
    // «выбранный, Mimikin, язык интерфейса, знакомые, английский»; ответ дополняют lang и langs, если вариантов два и
    // больше. Без opts — как раньше: только перевод Mimikin. Сбой нового пути не мешает открыть сцену
    // Длинные ветки (writeScripts) в ответе не едут: parts и build говорят плееру, что они есть. opts.part — номер такой ветки, opts.build —
    // сборка, из которой её просят: ответ { steps } тем же путём (язык, перевод, замки). Галерею с тех пор пересобрали — null:
    // номера картинок и веток у новой сборки другие
    async scene(id, key, translate = null, opts = null) {
        const index = await this.cached(id);
        const album = index && index.scripts && typeof key === 'string' ? index.albums.find((a) => a.key === key && a.script) : null;
        // n — номер сцены-гостя (opts.n): у альбома без гостей только 0; чужой номер — сцены нет
        const n = opts?.n ?? 0;
        if (!album || !Number.isInteger(n) || n < 0 || n >= (Array.isArray(album.scenes) ? album.scenes.length : 1)) return null;
        const name = n ? `${key}\n${n}` : key;
        let data = await this.readJson(this.scriptPath(id, index.scripts, name));
        if (!data || !Array.isArray(data.steps)) return null;
        const count = Array.isArray(data.parts) ? data.parts.length : 0;
        const part = opts?.part ?? 0;
        let tail = null;
        if (part) {
            if (!Number.isInteger(part) || part < 1 || part > count || opts.build !== index.scripts) return null;
            tail = await this.readJson(this.scriptPath(id, index.scripts, name, part));
            if (!Array.isArray(tail?.steps)) return null;
        }
        // Вид героини (sceneLooks.js): opts.look — «v6:3,s5:1», какой показать. Реплики у видов одни, меняются только шаги с картинками (в
        // длинных ветках — тоже). В ответе look — настройки, от которых зависит эта сцена, sig — отпечаток для «продолжить с места», общий у
        // всех видов, frame — кадр этого вида на месте кадра opts.frame (сердечко могли поставить при другом виде), at — остановка, где это место
        let looked = {};
        let plain = null;
        let place = null;
        if (data.looks) {
            const picked = sceneLooks.parse(opts?.look, index.looks?.sets);
            if (typeof opts?.look === 'string' && !part) {
                // Не дожидаемся: оба ответа ждут одну и ту же таблицу языков (langWait), и друг за другом они ждали бы её вдвое дольше
                plain = this.scene(id, key, null, { ...opts, look: null, frame: null, line: null, mt: null }).catch(() => null);
                place = opts.frame ? sceneLooks.whereIs(data, picked, opts.frame, await this.readTails(id, index.scripts, name, count)) : null;
                looked = { look: Object.fromEntries([...picked].filter(([k]) => data.looks.sets.includes(k))), ...(place?.frame ? { frame: place.frame } : {}) };
            }
            data = sceneLooks.dress(data, picked, tail);
        } else if (tail) data.steps = tail.steps;
        const reply = async (full) => {
            if (part) return { steps: full.steps };
            const main = await plain;
            return { ...full, ...(count ? { parts: data.parts, build: index.scripts } : {}), ...(main ? { sig: sceneLooks.sigOf(main.steps) } : {}) };
        };
        // Строки для перевода и превращения шагов — и в ветках выбора (b): реплики веток переводятся так же
        const strings = new Set();
        scenes.eachStep(data.steps, (x) => {
            if (x.k === 'say') { for (const l of x.l) strings.add(l); if (x.l.length > 1) strings.add(x.l.join('\n')); if (x.n) strings.add(x.n); } else if (x.k === 'choice') for (const o of x.o) strings.add(o);
            if (x.a) for (const v of Object.values(x.a)) strings.add(v);
        });
        const files = Array.isArray(data.files) ? data.files : album.files;
        // Словарь подписей игры — что уже есть, прохода людей плеер не ждёт (нет словаря — только однозначные формы подписи)
        const dict = speakers.dictOf(id);
        const speech = (lines, name, vars, actors) => scenes.speech(lines, name, vars, actors, dict);
        // «Без спойлеров» (opts.asked — вопросы из «Пути» этого человека): замки — по текстам вариантов до перевода, на любом языке сцены
        if (opts?.asked) data.steps = sceneLangs.lockChoices(data.steps, opts.asked);
        // «Открыть сцену» у строки «Кто есть кто» (opts.line — сырые строки реплики): номер её остановки — at, по нему плеер и встаёт.
        // Номер, что окно посчитало само (near), — лишь запас: реплики без букв («……») и выборы оно не считает
        // «Без спойлеров»: строка в закрытой ветке выбора — встаём на самом выборе (shutStopOf), номер строки ветки окну не отдаём
        // Ищем и в длинных ветках: номер её остановки скажет плееру, какой файл загрузить
        const line = typeof opts?.line === 'string' && opts.line && !part ? opts.line : '';
        let all = data.steps;
        if ((line || place) && count) {
            all = (await this.readScript(id, index.scripts, name).catch(() => null))?.steps || data.steps;
            if (opts.asked) all = sceneLangs.lockChoices(all, opts.asked);
        }
        const lined = line ? scenes.stopOfLine(all, line, Number(opts.near) || 0, data.actors) : -1;
        // Место кадра другого вида (place) — под тем же замком; реплик без текста плеер не получает, в счёт они не идут, как у stopOfLine
        const told = (x) => x.k !== 'say' || !!speech(x.l || [], x.n || '', x.v, x.a ? Object.assign([...(data.actors || [])], x.a) : data.actors).text;
        const found = lined >= 0 || !place ? lined : scenes.stopAt(all, place.stop, told);
        const shut = found >= 0 ? scenes.shutStopOf(all, found, data.actors) : -1;
        const at = shut >= 0 ? shut : found;
        const atOf = at >= 0 ? { at } : {};
        // Звуки анимаций: [когда, номер, громкость, высота, панорама] → с файлом; без файла не отдаём
        data.steps = scenes.mapSteps(data.steps, (x) => (x.k === 'anim' ? { ...x, s: (x.s || []).map(([t, j, vol, pitch, pan]) => ({ t, f: data.sounds?.[j], vol, pitch, pan })).filter((y) => y.f) }
            // Ролики: i — номер в videos → путь для /video; следующий по концу (nx) — так же. Нет файла — слоя нет
            : x.k === 'vid' ? { ...x, v: (x.v || []).map(({ i: n, nx, ...v }) => ({ ...v, f: data.videos?.[n], ...(nx && data.videos?.[nx.i] ? { nx: { loop: nx.loop, x: nx.x, y: nx.y, f: data.videos[nx.i] } } : {}) })).filter((v) => v.f) } : x));
        if (opts) {
            try {
                let timer;
                const T = await Promise.race([this.sceneLangs(id, index).catch(() => null), new Promise((done) => { timer = setTimeout(() => done(null), this.langWait); })]);
                clearTimeout(timer);
                const tr = opts.mt && translate && strings.size ? await translate([...strings]).catch(() => new Map()) : null;
                return await reply({ files, screen: index.screen, ...(data.spines?.length ? { spines: data.spines } : {}), ...(data.l2ds?.length ? { l2ds: data.l2ds } : {}), ...(await this.sceneFaces(id, files)), ...sceneLangs.serve(data, T, { ...opts, tr }, speech), ...atOf, ...looked });
            } catch (e) {
                console.warn(`[Галерея] ${id}: языки сцены: ${e.message}`);
            }
        }
        const tr = translate && strings.size ? await translate([...strings]).catch(() => new Map()) : new Map();
        const tx = (t) => tr.get(t) ?? t;
        // Имена героев, которые сцена задала сама (a), поверх Actors.json — тоже через перевод
        const cast = (x) => (x.a ? Object.assign([...(data.actors || [])], Object.fromEntries(Object.entries(x.a).map(([n, v]) => [n, tx(v)]))) : data.actors);
        // Ветки выбора (b) — тем же превращением, вглубь; у старых шагов ответ прежний
        const conv = (list) => {
            const steps = [];
            for (const x of list) {
                if (x.k === 'say') {
                    const { who, text } = speech(x.l.map(tx), x.n ? tx(x.n) : '', x.v, cast(x));
                    if (text) steps.push({ k: 'say', who, text });
                } else if (x.k === 'choice') {
                    // Условие плагина в подписи («en(v[292]>=1)…») игра не показывает — срезаем; вариант «if(false)» убираем (sceneLangs.choiceStep)
                    steps.push(sceneLangs.choiceStep({ ...x, o: x.o.map((o) => (sceneLangs.choiceLabel(o).hidden ? 'if(false)' : sceneLangs.choiceLabel(tx(o)).text)) },
                        (v) => scenes.speech([v], '', {}, cast(x)).text || scenes.cleanLine(v), conv));
                }
                else if (x.k === 'snd') { const f = data.sounds?.[x.f]; if (f) steps.push({ ...x, f }); }
                else steps.push(x);
            }
            return steps;
        };
        const steps = conv(data.steps);
        return reply({ files, steps, screen: index.screen, ...(data.spines?.length ? { spines: data.spines } : {}), ...(data.l2ds?.length ? { l2ds: data.l2ds } : {}), ...(await this.sceneFaces(id, files)), ...atOf, ...looked });
    }

    // Лица на кадрах сцены (facePass, gallery-faces.json) — плееру для «Заполнить»: увеличенный кадр встаёт лицом посередине.
    // → { faces: { номер в files: [[x, y, w, h]] } } в точках кадра, самые уверенные первыми; ни у одного кадра лиц нет — {}.
    // Разбор помнит кадр по пути и размеру (или слоям склейки); здесь хватает пути: ради середины кадра сверять размер незачем
    async sceneFaces(id, files) {
        const { items } = await this.passLoad(this.facesPath(id), `${this.faces?.version}.${this.tags?.version}`).catch(() => ({ items: {} }));
        const byRel = new Map();
        for (const [k, v] of Object.entries(items)) if (Array.isArray(v) && v.length) byRel.set(k.slice(0, k.lastIndexOf('\n')), v);
        const faces = {};
        // Кадр другого вида героини сам не разобран: лицо — у двойника, окно у них одно
        for (const [i, f] of files.entries()) { const v = byRel.size && (byRel.get(f) || byRel.get(await this.plainFrame(id, f))); if (v) faces[i] = v.slice(0, 3).map((b) => b.slice(0, 4)); }
        return Object.keys(faces).length ? { faces } : {};
    }

    // Звуки игры: список из папки audio/ — читаем при первом запросе, а не при сборке оглавления картинок: оно
    // тяжёлое и общее для всех игр, а ради звука пересобирать его у каждой игры незачем. Обход папки — доли секунды
    // даже у Ironhold Keep (6000 озвучек); запоминаем в памяти, forget() сбрасывает
    async sounds(id) {
        const memo = this.soundMemo.get(id);
        if (memo) return memo.list;
        const root = await this.contentRoot(id);
        const albums = new Map();
        const files = new Set();
        const walk = async (rel) => {
            for (const e of await fsp.readdir(path.join(root, rel), { withFileTypes: true }).catch(() => [])) {
                const r = `${rel}/${e.name}`;
                if (e.isDirectory()) { await walk(r); continue; }
                if (!e.isFile() || !SOUND.test(e.name)) continue;
                const section = soundSection(r);
                // Озвучка среди эффектов (audio/se/voice_..., audio/enemy/voice_...) — отдельным альбомом той же папки
                const key = section === 'voice' && soundSection(rel) !== 'voice' ? `${rel}#voice` : rel;
                if (!albums.has(key)) albums.set(key, { key, name: key.replace(/^audio\//i, '').replace('#voice', ' (voice)'), section, files: [] });
                albums.get(key).files.push(r);
                files.add(r);
            }
        };
        // Папка называется audio, а в репаках бывает Audio (на файловой системе, где регистр важен) — ищем среди папок
        // корня; глубже имена не трогаем
        const top = root && (await fsp.readdir(root, { withFileTypes: true }).catch(() => [])).find((e) => e.isDirectory() && e.name.toLowerCase() === 'audio');
        if (top) await walk(top.name);
        const naturally = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
        const list = [...albums.values()].sort((a, b) => SOUND_SECTIONS.indexOf(a.section) - SOUND_SECTIONS.indexOf(b.section) || naturally.compare(a.key, b.key));
        for (const a of list) a.files.sort(naturally.compare);
        const out = { count: files.size, albums: list };
        if (this.soundMemo.size >= 50) this.soundMemo.delete(this.soundMemo.keys().next().value);
        this.soundMemo.set(id, { list: out, files });
        return out;
    }

    // Звук для плеера: { size, read(start, end), type } — зашифрованный (server.js отдаёт его по Range, читая с диска
    // только нужный кусок), или { file, type } — обычный файл, его отдаст sendFile сам. Только из списка sounds()
    async sound(id, rel) {
        if (typeof rel !== 'string' || !SOUND.test(rel)) return null;
        await this.sounds(id);
        if (!this.soundMemo.get(id)?.files.has(rel)) return null;
        const root = await this.contentRoot(id);
        const file = root && path.resolve(root, rel);
        if (!file || !file.startsWith(path.resolve(root) + path.sep)) return null;
        const type = SOUND_TYPE[rel.split('.').pop().toLowerCase().replace(/_$/, '')];
        // Зашифрованным бывает и файл без «чужого» расширения (в репаках .ogg с заголовком RPGM) — проверим первые байты
        const head = await readHead(file).catch(() => null);
        if (!head) return null;
        const n = rpgCrypt.headOf(head);
        if (!n) return { file, type };
        const size = (await fsp.stat(file)).size - n;
        if (size < 0) return null;
        const key = (await mediaKey(root) || '').match(/../g)?.map((x) => parseInt(x, 16)) || [];
        // Звук в файле лежит после заголовка (16 байт, у ART — 32), и только столько же его первых байт сложено по XOR с ключом
        // (utils/rpgCrypt.js). Озвучек в игре тысячи, а <audio> просит их кусками: целиком файл на каждый запрос не читаем
        const read = (start, end) => {
            let pos = start;
            const out = new Transform({
                transform(chunk, _enc, done) {
                    if (key.length) for (let i = 0; i < chunk.length && pos + i < n; i++) chunk[i] ^= key[(pos + i) % key.length];
                    pos += chunk.length;
                    done(null, chunk);
                },
            });
            return fs.createReadStream(file, { start: n + start, end: n + end }).on('error', (e) => out.destroy(e)).pipe(out);
        };
        return { size, read, type };
    }

    // Музыка титульного экрана для окна игры: System.json → titleBgm.name → файл из audio/bgm в списке sounds() (расширение
    // в System.json не пишут: ogg, m4a или зашифрованные ogg_/rpgmvo). Оглавление картинок не нужно — список звуков строится
    // сам и раньше него. Нет титульной музыки или файла — null
    async theme(id) {
        const root = await this.contentRoot(id);
        if (!root) return null;
        const name = String((await this.system(root))?.titleBgm?.name || '').trim();
        if (!name || /[\\/]/.test(name)) return null;
        await this.sounds(id);
        const files = this.soundMemo.get(id)?.files;
        if (!files) return null;
        const want = name.toLowerCase();
        for (const rel of files) {
            const m = /^audio\/bgm\/([^/]+)\.[a-z0-9_]+$/i.exec(rel);
            if (m && m[1].toLowerCase() === want) return { f: rel };
        }
        return null;
    }

    // Миниатюра шириной 360 — WebP в _media/<игра>/gallery/. Делаем не больше трёх сразу
    // Одна и та же миниатюра, запрошенная дважды сразу, делается один раз
    thumb(id, rel) {
        const key = `${id}\n${rel}`;
        this.thumbsInFlight = this.thumbsInFlight || new Map();
        if (!this.thumbsInFlight.has(key)) {
            this.thumbsInFlight.set(key, this.makeThumb(id, rel).finally(() => this.thumbsInFlight.delete(key)));
        }
        return this.thumbsInFlight.get(key);
    }

    // Миниатюра без ожидания (thumb?ready=1, режим «на устройстве»): готовая — путь; нет — '' сразу, а сама она делается фоном
    // (тем же thumb(): дважды не делается). Плитку браузер пока сделает себе сам, готовая пригодится в следующий раз. null — не из
    // оглавления. У склейки — сначала настоящая (с полом), потом без пола, если в прошлый раз он не нарисовался (как makeThumb)
    async readyThumb(id, rel) {
        if (!(await this.resolve(id, rel))) return null;
        const outs = [await this.thumbOf(id, rel), ...(rel.startsWith(CG_PREFIX) ? [await this.cgThumb(id, rel)] : [])];
        for (const out of outs) if (await wholeWebp(out)) return out;
        inBackground(() => this.thumb(id, rel)).catch(() => {});
        return '';
    }

    // Миниатюра: у склейки — по её слоям (адрес склейки тот же, а слои после пересборки могут уточниться: обрезка врезки) и
    // ключу пола из карты, если он есть (cgThumb)
    thumbPath(id, rel, layers = null, floorKey = null) {
        const key = layers ? `v3\n${rel}\n${JSON.stringify(layers)}${floorKey ? `\n${floorKey}` : ''}` : `v2\n${rel}`;
        return path.join(this.mediaDir, id, 'gallery', `${crypto.createHash('sha1').update(key).digest('hex').slice(0, 20)}.webp`);
    }

    // Где лежит настоящая миниатюра: склейки — по слоям и полу, файла — по пути. У прозрачного ролика имя своё: обложки, снятые
    // прежним декодером, остались бы с серым вместо прозрачного навсегда
    async thumbOf(id, rel) {
        if (rel.startsWith(CG_PREFIX)) return this.cgThumb(id, rel, null, true);
        const file = VIDEO.test(rel) && (await this.resolve(id, rel))?.file;
        return this.thumbPath(id, file && (await alphaDecoder(file)).length ? alphaRel(rel) : rel);
    }

    // Есть ли у кадра готовая миниатюра. Ничего не делает: «Очередь разбора» не должна заставлять сервер собирать их ради показа
    async hasThumb(id, rel) {
        return wholeWebp(await this.thumbOf(id, rel));
    }

    // Очередь разбора для «Настроек» (pictureQueue.js): сырые данные, скрытое и имена добавляет маршрут
    pictureQueueView() { return this.queueLog.view(); }

    async makeThumb(id, rel) {
        const found = await this.resolve(id, rel);
        if (!found) return null;
        // Сначала — настоящая (с полом, если он у кадра есть): миниатюра без пола от прошлого сбоя её не заменяет, кадр склеится заново
        let out = await this.thumbOf(id, rel);
        if (await wholeWebp(out)) return out;
        // Склейку делает ffmpeg вместе с миниатюрой; кадр уже был (склеен раньше, без неё) — миниатюра по-обычному, ниже. Путь —
        // заново: пол кадра мог в этот раз не нарисоваться, и миниатюра тогда — на пути без пола
        if (rel.startsWith(CG_PREFIX)) {
            await this.image(id, rel).catch(() => null);
            out = await this.cgThumb(id, rel);
            if (await wholeWebp(out)) return out;
        }
        const bg = await this.slot();
        try {
            if (await wholeWebp(out)) return out;
            await fsp.mkdir(path.dirname(out), { recursive: true });
            // Миниатюру ffmpeg пишет в файл: в поток он не может вписать размер в заголовок WebP, и браузер
            // такую картинку мог не показать. Читает тоже из файла: анимированный PNG из потока он не
            // открывает («Function not implemented»). Картинку — расшифрованную во временный файл, ролик —
            // прямо с диска: кадр на первой секунде (первый кадр часто чёрный), а ролик не длиннее
            // секунды — первый кадр. Битый или огромный ролик не держит очередь миниатюр: 30 секунд — и хватит
            const tmp = `${out}.${process.pid}.tmp`;
            const src = `${out}.${process.pid}.src`;
            const encode = (input, opts = []) => new Promise((resolve, reject) => {
                const proc = spawn('ffmpeg', ['-v', 'error', '-y', ...FFMPEG_ONE, ...opts, '-i', input, '-frames:v', '1', '-vf', `scale='min(${THUMB_WIDTH},iw)':-2`, '-c:v', 'libwebp', '-quality', '70', '-f', 'webp', tmp]);
                const timer = setTimeout(() => proc.kill('SIGKILL'), THUMB_TIMEOUT_MS);
                proc.on('error', (e) => { clearTimeout(timer); reject(e); });
                proc.on('close', (code, signal) => { clearTimeout(timer); if (code === 0) resolve(); else reject(Object.assign(new Error(`ffmpeg: ${code ?? signal}`), { late: signal === 'SIGKILL' })); });
            });
            const made = async () => (await wholeWebp(tmp)) && (await fsp.stat(tmp)).size > 20;
            try {
                if (VIDEO.test(rel)) {
                    // Кадра на первой секунде нет — ffmpeg, не ругаясь, пишет пустой WebP в 8 байт: не годится. Своего декодера у
                    // прозрачного ролика в этом ffmpeg может не быть — последней пробуем обложку без прозрачности
                    const dec = await alphaDecoder(found.file);
                    // Но не когда декодер есть и его сняли по времени (сервер занят): имя у обложки то же, и серое вместо прозрачного
                    // осталось бы навсегда. Ошибка лучше — спросят ещё раз, сделаем снова
                    const tries = [['-ss', '1', ...dec], dec, ...(dec.length ? [[]] : [])];
                    let late = null;
                    for (const [i, opts] of tries.entries()) {
                        if (late && i === 2) throw late;
                        await encode(found.file, opts).catch((e) => { if (e.late) late = e; if (i === tries.length - 1) throw e; });
                        if (await made()) break;
                    }
                } else {
                    const img = await this.image(id, rel);
                    if (!img) throw new Error('нет картинки');
                    const { data, type } = img;
                    await fsp.writeFile(src, data);
                    try {
                        await encode(src);
                    } catch (e) {
                        // Анимированный WebP ffmpeg не читает — он сам себе миниатюра: уже WebP, браузер покажет
                        if (type !== 'image/webp') throw e;
                        await fsp.writeFile(tmp, data);
                    }
                }
                if (!(await made())) throw new Error('ffmpeg: пустая миниатюра');
                await settleFile(tmp, out);
            } finally {
                await fsp.rm(tmp, { force: true });
                await fsp.rm(src, { force: true });
            }
            return out;
        } finally {
            this.release(bg);
        }
    }

    // Лёгкая копия большого PNG для просмотра: путь к WebP, null — отдавать оригинал, '' — оригинал сейчас, а копия ещё
    // делается (браузеру — ненадолго, чтобы потом он взял её). Оригинал остаётся для всего, что
    // читает файл само (склейки, листы кадров, миниатюры, image()). Копия лежит в _media/<игра>/view/ под именем по
    // пути и размеру оригинала; пустой файл — «копия не вышла или не меньше 80 %»: второй раз не пробуем.
    // GIF, JPEG, WebP, ролики и склейки не трогаем. Файл крупнее VIEW_WAIT_MAX человек не ждёт: оригинал сейчас, копия — фоном
    // near === false — лента: кадры в ней из разных игр и альбомов, соседей по альбому не листают, а место в фоне одно — кадр на экране ждал бы их копий
    async view(id, rel, ahead = false, { near = true } = {}) {
        const found = await this.resolve(id, rel);
        if (!found || !viewable(rel)) return null;
        const st = await fsp.stat(found.file).catch(() => null);
        if (!st || st.size < VIEW_MIN) return null;
        // Просмотр большой картинки — готовим соседние; для маленьких, JPEG и склеек обход альбома не нужен
        if (!ahead && near) this.viewAhead(id, rel);
        const out = this.viewPath(id, rel, st);
        const have = await this.viewReady(out);
        if (have) return have.size > 0 ? out : null;
        this.viewFail = this.viewFail || new Map();
        if (Date.now() - (this.viewFail.get(out) || 0) < VIEW_RETRY_MS) return null;
        this.viewJobs = this.viewJobs || new Map();
        let job = this.viewJobs.get(out);
        if (!job) {
            // Копии делает фон, и человек его не торопит: места для запросов человека остаются миниатюрам и склейкам, которых
            // без сервера не показать, а у копии всегда есть оригинал. Заранее (ahead: соседи, лента, обложки) — ещё и с
            // низким приоритетом: этих копий не ждёт никто
            job = inBackground(() => this.makeView(id, rel, out, ahead))
                .catch(() => { this.viewFail.set(out, Date.now()); return false; }).finally(() => this.viewJobs.delete(out));
            this.viewJobs.set(out, job);
        }
        // Заранее (обход вперёд, очередь ленты, проход по обложкам) ждут до конца, и большие тоже: копии идут по одной
        if (ahead) return (await job) ? out : null;
        if (st.size > this.viewWaitMax || this.viewWaitMs <= 0) return '';
        let timer;
        const late = new Promise((resolve) => { timer = setTimeout(resolve, this.viewWaitMs, 'late'); });
        try {
            const ok = await Promise.race([job, late]);
            return ok === 'late' ? '' : ok ? out : null;
        } finally {
            clearTimeout(timer);
        }
    }

    // Копия лежит в _media/<игра>/view/ под именем по пути, размеру и времени оригинала (st — его stat)
    viewPath(id, rel, st) {
        return path.join(this.mediaDir, id, 'view', `${crypto.createHash('sha1').update(`v1\n${rel}\n${st.size}\n${Math.floor(st.mtimeMs)}`).digest('hex').slice(0, 20)}.webp`);
    }

    // Копия не нужна или уже есть (маркер «не вышла» тоже) — без оглавления: rel пришёл из своего же оглавления (лента, обложки),
    // а сверка через resolve поднимала бы в память оглавления десятков игр — до 45 мс разбора на каждое, и память оглавлений
    // вытесняла бы игру, которую человек листает. Выход за папку игры проверяем всё равно. Нет — копию решает view()
    async viewDone(id, rel) {
        if (!viewable(rel)) return true;
        const root = await this.contentRoot(id).catch(() => null);
        const file = root ? path.resolve(root, realFile(rel)) : '';
        if (!file || !file.startsWith(path.resolve(root) + path.sep)) return true;
        const st = await fsp.stat(file).catch(() => null);
        if (!st || st.size < VIEW_MIN) return true;
        return !!(await this.viewReady(this.viewPath(id, rel, st)));
    }

    // Готовая копия — её stat (пустая — маркер «копия не нужна», makeView), нет её или она битая — null: делаем заново
    async viewReady(out) {
        const st = await fsp.stat(out).catch(() => null);
        return st && (!st.size || await wholeWebp(out)) ? st : null;
    }

    // Кадры, которые лента только что отдала (server.js, /api/pictures/feed): копии — фоном, по одной, пока человек до них листает
    // (окно к тому же берёт следующую ленту заранее). Новая лента — в начало: её смотрят сейчас, а остаток прошлой, может, уже никто.
    // Повтор встаёт на место новой ленты; хвост сверх VIEW_QUEUE_MAX отбрасываем
    queueViews(pairs) {
        const fresh = new Map();
        for (const [id, rel] of pairs) if (typeof id === 'string' && viewable(rel)) fresh.set(`${id}\n${rel}`, [id, rel]);
        if (!fresh.size) return;
        const rest = this.viewQueue.filter(([id, rel]) => !fresh.has(`${id}\n${rel}`));
        this.viewQueue = [...fresh.values(), ...rest].slice(0, VIEW_QUEUE_MAX);
        this.runViewQueue();
    }

    // По одной: место в фоне у копий одно (slot), а очередь, заняв его вся сразу, держала бы обход вперёд и миниатюры фона
    runViewQueue() {
        if (!this.viewQueueRun) {
            this.viewQueueRun = (async () => {
                while (this.viewQueue.length) {
                    const [id, rel] = this.viewQueue.shift();
                    if (await this.viewDone(id, rel).catch(() => true)) continue;
                    await this.view(id, rel, true).catch(() => null);
                }
            })().finally(() => { this.viewQueueRun = null; });
        }
        return this.viewQueueRun;
    }

    // Копии заранее (server.js, раз в 6 ч): обложки альбомов CG — это и первые кадры ленты, и первый кадр открытого альбома, а без
    // копии телефон тянет PNG целиком (первый экран ленты был 3,4 МБ). Только когда людей нет (та же тишина, что у фоновых сборок)
    // и машина не занята; по одной; все копии библиотеки — не больше viewPrepMax; проход — не дольше viewPrepPassMs, остаток —
    // следующему. Первые кадры альбомов дальше обложки не берём: это тысячи копий на диске.
    // Ответ — сколько копий сделано (тестам)
    prepViews(ids) {
        if (!this.viewPrep) this.viewPrep = this.prepPass(ids).finally(() => { this.viewPrep = null; });
        return this.viewPrep;
    }

    // Идёт копия заранее (очередь ленты или проход, а не его ожидание тишины) — для журнала остановок (server.js, watchStalls)
    viewsBusy() { return !!this.viewQueueRun || !!this.viewPrepWorking; }

    async quietTurn(until) {
        const cores = os.cpus().length || 1;
        for (;;) {
            if (Date.now() >= until) return false;
            await this.untilQuiet(until - Date.now());
            if (Date.now() - this.lastHumanAt < this.humanQuietMs) continue;
            if (os.loadavg()[0] < VIEW_PREP_LOAD * cores) return true;
            await new Promise((resolve) => setTimeout(resolve, Math.max(0, Math.min(this.viewPrepPauseMs, until - Date.now()))).unref());
        }
    }

    async prepPass(ids) {
        const until = Date.now() + this.viewPrepPassMs;
        // Место — по viewUsed: папки обходим раз за проход, дальше makeView прибавляет сам
        for (const id of ids) { await this.tidy(id).catch(() => {}); await this.viewUsed(id); }
        const used = () => ids.reduce((n, id) => n + (this.viewBytes.get(id) || 0), 0);
        // Перед чтением оглавления и перед каждой копией: людей нет 25 с и машина не занята (загрузку контейнер видит хостовую —
        // проход уступает CI и сборкам). false — время прохода вышло
        const turn = () => this.quietTurn(until);
        let made = 0;
        for (const id of ids) {
            if (used() >= this.viewPrepMax || Date.now() >= until) break;
            // Все обложки этой сборки уже с копиями (прошлый проход) — оглавление не читаем: отметку builtAtOf берёт из начала файла
            const built = (await this.builtAtOf(id).catch(() => null))?.builtAt;
            if (!built || this.viewPrepDone.get(id) === built) continue;
            if (!(await turn())) return made;
            let all = true;
            for (const rel of await this.prepCovers(id)) {
                if (await this.viewDone(id, rel).catch(() => true)) continue;
                if (!(await turn()) || used() >= this.viewPrepMax) return made;
                this.viewPrepWorking = true;
                try {
                    if (await this.view(id, rel, true).catch(() => null)) made++;
                    else all = false;
                } finally { this.viewPrepWorking = false; }
            }
            if (all) this.viewPrepDone.set(id, built);
            await new Promise((resolve) => setImmediate(resolve));
        }
        return made;
    }

    // Обложки альбомов CG игры (prepPass) — из файла оглавления мимо памяти оглавлений (cached): игра, у которой копии уже есть, не
    // вытесняет из неё игры, которые смотрят люди, и не будит пересборку устаревшего оглавления (их поднимет только сама копия,
    // через resolve)
    async prepCovers(id) {
        const index = await fsp.readFile(this.indexPath(id), 'utf8').then(JSON.parse).catch(() => null);
        if (!index || index.v !== INDEX_VERSION || !Array.isArray(index.albums)) return [];
        const cloud = await fsp.readFile(this.cloudPath(id), 'utf8').then(JSON.parse).catch(() => null);
        const promote = new Set(cloud?.built === index.builtAt && Array.isArray(cloud.promote) ? cloud.promote : []);
        // «X#parts» cached сливает с альбомом «X»: своей обложки у них нет
        const cg = (a) => a.kind === 'cg' || (promote.has(a.key) && CLOUD_PROMOTE.has(a.kind) && !String(a.key).endsWith('#parts'));
        const covers = index.albums.filter((a) => a && cg(a) && !a.anim && !a.panel).map((a) => a.cover || a.files?.[0]);
        return [...new Set(covers.filter((rel) => typeof rel === 'string'))];
    }

    async makeView(id, rel, out, low = false) {
        const bg = await this.slot();
        try {
            const have = await this.viewReady(out);
            if (have) return have.size > 0;
            const dir = path.dirname(out);
            await fsp.mkdir(dir, { recursive: true });
            // Мало места — не пишем даже маркер: освободится, и копия получится
            const st = await fsp.statfs(dir);
            if (st.bavail * st.bsize < this.viewMinFree) return false;
            if (await this.viewUsed(id) >= this.viewDirMax) return false;
            const img = await this.image(id, rel);
            if (!img) return false;
            const tmp = `${out}.${process.pid}.tmp`;
            const src = `${out}.${process.pid}.src`;
            let ok = false;
            let transient = false;
            try {
                // Не PNG под именем .png (WebP, JPEG в репаках) — копия не нужна
                const anim = img.type === 'image/png' ? apngInfo(img.data) : null;
                if (img.type === 'image/png') {
                    await fsp.writeFile(src, img.data);
                    // Анимацию ffmpeg читает только из файла и только как apng; без -loop WebP играет один раз, а
                    // passthrough не даёт ему терять и дублировать кадры по времени
                    const args = anim
                        ? ['-f', 'apng', '-i', src, '-fps_mode', 'passthrough', '-c:v', 'libwebp_anim', '-quality', '85', '-compression_level', '4', '-loop', String(anim.plays), '-f', 'webp', tmp]
                        : ['-i', src, '-frames:v', '1', '-c:v', 'libwebp', '-quality', '85', '-compression_level', '4', '-f', 'webp', tmp];
                    // Маркером отмечаем только отказ ffmpeg по формату (код выхода); таймаут, kill, spawn — не вина файла.
                    // Одно ядро: копию никто не ждёт (VIEW_WAIT_MS 0), а заранее (low) — ещё и nice 15, чтобы не мешать человеку
                    await new Promise((resolve, reject) => {
                        const proc = spawn('ffmpeg', ['-v', 'error', '-y', '-threads', '1', ...args.slice(0, -1), '-threads', '1', args[args.length - 1]]);
                        if (low && proc.pid) try { os.setPriority(proc.pid, 15); } catch { /* уже вышел */ }
                        const timer = setTimeout(() => proc.kill('SIGKILL'), VIEW_TIMEOUT_MS);
                        proc.on('error', (e) => { clearTimeout(timer); reject(e); });
                        proc.on('close', (code) => { clearTimeout(timer); if (code === 0) resolve(); else reject(Object.assign(new Error(`ffmpeg: ${code}`), { exit: code })); });
                    }).catch(async (e) => {
                        transient = typeof e.exit !== 'number';
                        await fsp.rm(tmp, { force: true });
                    });
                    if (transient) throw new Error('ffmpeg: временный сбой');
                    const made = await fsp.stat(tmp).catch(() => null);
                    if (made && made.size > 20 && made.size <= img.data.length * VIEW_RATIO) {
                        if (anim) await fsp.writeFile(tmp, setLastFrameDelay(await fsp.readFile(tmp), anim.delay));
                        await settleFile(tmp, out);
                        this.viewBytes?.set(id, (this.viewBytes.get(id) || 0) + made.size);
                        ok = true;
                    }
                }
                if (!ok) await fsp.writeFile(out, '');
            } finally {
                await fsp.rm(tmp, { force: true });
                await fsp.rm(src, { force: true });
            }
            return ok;
        } finally {
            this.release(bg);
        }
    }

    // Сколько байт уже в view/ игры: считаем один раз, дальше прибавляем по мере записи; forget() сбрасывает
    async viewUsed(id) {
        this.viewBytes = this.viewBytes || new Map();
        if (!this.viewBytes.has(id)) {
            const dir = path.join(this.mediaDir, id, 'view');
            let n = 0;
            for (const f of await fsp.readdir(dir).catch(() => [])) n += (await fsp.stat(path.join(dir, f)).catch(() => null))?.size || 0;
            this.viewBytes.set(id, n);
        }
        return this.viewBytes.get(id);
    }

    // Смотрят картинку — следующие VIEW_AHEAD файлов её альбома готовим фоном: листают обычно вперёд.
    // Одну картинку обходим раз за запуск: пока листают сцену, повторные запросы одного файла обход не множат
    viewAhead(id, rel) {
        this.aheaded = this.aheaded || new Set();
        const mark = `${id}\n${rel}`;
        if (this.aheaded.has(mark)) return;
        if (this.aheaded.size > 5000) this.aheaded.clear();
        this.aheaded.add(mark);
        inBackground(async () => {
            const album = (await this.cached(id))?.albums.find((a) => a.files.includes(rel));
            if (!album) return;
            const next = album.files.indexOf(rel) + 1;
            for (const f of album.files.slice(next, next + VIEW_AHEAD)) await this.view(id, f, true).catch(() => {});
        }).catch(() => {});
    }

    // Открыли галерею — заранее, по одной (остальные ядра — тому, что человек открыл сам): миниатюры обложек CG и анимаций
    // (склейку обложки ffmpeg делает дольше обычной миниатюры), потом обложки первых экранов остальных разделов. Раз за запуск
    // сервера. Начала анимаций и лёгкие копии заранее не делаем: после перезапуска это были минуты работы на большую игру (до
    // тысячи склеек), а кадры и картинки целиком теперь обычно собирает браузер (режим «на устройстве»); в режиме «сервер» они
    // делаются по запросу. Ответ — сам фоновый проход (его ждёт тест)
    // Сцены игры с настройкой внешности показывают обложку в нынешнем виде героини (lookPick.js), а не обложку альбома: её — тоже (lookCovers),
    // но только нынешнего вида, остальные — когда их выберут
    prewarm(id, index, { first = false } = {}) {
        this.warmed = this.warmed || new Set();
        if (this.warmed.has(id)) return null;
        this.warmed.add(id);
        const tab = (a) => (a.anim ? 'animation' : a.kind);
        const covers = (kind, n) => index.albums.filter((a) => tab(a) === kind).slice(0, n).map((a) => a.cover || a.files[0]);
        const run = inBackground(async () => {
            // Помощник со склейкой на связи — кадры уходят ему (composeAhead), серверу остаётся то, что тот не сделал
            // Сетка «Анимаций» показывает по плитке на круг (clips): первый кадр каждого круга греем так же, как обложки
            const worn = await Promise.resolve(this.lookCovers?.(id, index)).catch(() => null) || [];
            const covs = [...new Set([...covers('cg', Infinity), ...worn, ...covers('animation', Infinity), ...index.albums.flatMap((a) => (a.anim ? clipFirsts(a) : []))])];
            for (const rel of await this.composeAhead(id, covs, 'thumb', { first }).catch(() => covs)) await this.thumb(id, rel).catch(() => {});
            for (const rel of ['video', 'portrait', 'backdrop', 'dialogue'].flatMap((kind) => covers(kind, 24))) await this.thumb(id, rel).catch(() => {});
        });
        // Миниатюры есть — теперь можно сравнивать соседние плитки (стопки похожих)
        const done = run.catch(() => {}).then(() => { if (this.warming.get(id) === done) this.warming.delete(id); });
        this.warming.set(id, done);
        done.then(() => this.nearSoon(id, { first }));
        return run;
    }

    // Стопки похожих плиток (galleryNear.js) для открытой галереи: [[ключ альбома, …]] — из готового файла, ничего не считая: стена не
    // должна меняться после показа, поэтому посчитанное позже ждёт следующего открытия. Файл пишется отдельно от оглавления и может
    // быть от прежней сборки: стопку отдаём, только если у каждой её плитки те же обложка и кадры, — чужое она не склеит
    async nearOf(id, index) {
        const saved = await this.readJson(this.nearPath(id));
        const ok = saved?.v === similar.NEAR_REV && Array.isArray(saved.groups);
        // Пересчитать: ответов нет, они от другой сборки, CG стало больше или у части плиток не было миниатюр. После прогрева
        // (prewarm) это сделает он сам
        const old = !ok || saved.built !== index.builtAt || saved.n !== similar.nearCount(index) || (saved.miss > 0 && Date.now() - saved.at > NEAR_AGAIN_MS);
        if (old && !this.warming.has(id)) this.nearSoon(id, { first: true });
        if (!ok || !saved.groups.length) return [];
        const byKey = new Map(index.albums.map((a) => [a.key, a]));
        const out = [];
        for (const g of saved.groups) {
            if (!Array.isArray(g) || g.length < similar.NEAR_MIN) continue;
            const mine = await Promise.all(g.map(async (x) => { const a = byKey.get(x?.k); return !!a && similar.KINDS.includes(a.kind) && !a.anim && (await this.nearTile(id, a)).s === x.s; }));
            if (mine.every(Boolean)) out.push(g.map((x) => x.k));
        }
        return out;
    }

    // Плитка для сравнения: имена миниатюр обложки и кадров — те же, под которыми их делает thumb (имя склейки меняется вместе со слоями)
    async nearTile(id, a) {
        const name = async (rel) => path.basename(rel.startsWith(CG_PREFIX) ? await this.cgThumb(id, rel, null, true) : this.thumbPath(id, rel), '.webp');
        const cover = await name(a.cover || a.files[0]);
        const names = [];
        for (const rel of a.files) names.push(await name(rel));
        return { key: a.key, extra: !!a.extra, cover, names: [...new Set(names)], s: similar.signOf(cover, names) };
    }

    // Поставить игру в очередь на стопки. first — открытая или только что собранная: впереди остальных
    nearSoon(id, { first = false } = {}) {
        const at = this.nearQueue.indexOf(id);
        if (at >= 0) { if (!first) return this.nearRun; this.nearQueue.splice(at, 1); }
        if (first) this.nearQueue.unshift(id); else this.nearQueue.push(id);
        if (!this.nearRun) {
            this.nearRun = (async () => {
                while (this.nearQueue.length) {
                    // Человека рядом нет — или ждали достаточно: счёт на секунды, а галерею он откроет снова
                    await this.untilQuiet();
                    const next = this.nearQueue.shift();
                    if (next) await this.cached(next).then((ix) => this.nearMake(next, ix)).catch((e) => console.warn(`[Галерея] ${next}: стопки похожих: ${e.message}`));
                }
            })().finally(() => { this.nearRun = null; });
        }
        return this.nearRun;
    }

    // Проход по библиотеке (server.js, вместе с копиями заранее): игры, у которых стопок ещё нет или они от прежней сборки. Только когда
    // людей нет и машина не занята; по готовым миниатюрам — новых ради этого не делаем. Ответ — сколько игр посчитано
    async nearPass(ids) {
        const until = Date.now() + this.viewPrepPassMs;
        let n = 0;
        for (const id of ids) {
            const built = (await this.builtAtOf(id).catch(() => null))?.builtAt;
            const saved = built && await this.readJson(this.nearPath(id));
            if (!built || (saved?.v === similar.NEAR_REV && saved.built === built)) continue;
            // Карты миниатюр склеек нет — её построит открытие галереи: разбор всех склеек (до 0,5 с) ради стопок здесь не начинаем
            const [scenesAt, thumbsAt] = await Promise.all([this.scenesPath(id), this.thumbsPath(id)].map((f) => fsp.stat(f).then(() => true, () => false)));
            if (scenesAt && !thumbsAt) continue;
            if (!(await this.quietTurn(until))) break;
            if (await this.cached(id).then((ix) => this.nearMake(id, ix)).catch(() => null)) n++;
        }
        return n;
    }

    // Посчитать стопки игры и записать. Одна игра за раз: открытая и проход по библиотеке могут прийти сюда вместе
    nearMake(id, index) {
        // Счёт обновлений — сразу: пока ждали очереди, игру могли обновить, а имена миниатюр у новых файлов бывают те же
        const gen = this.forgotten.get(id) || 0;
        const run = this.nearLast.then(() => this.nearCalc(id, index, () => (this.forgotten.get(id) || 0) === gen));
        this.nearLast = run.catch(() => {});
        return run;
    }

    // Ответы прошлого раза годятся по отпечаткам плиток: после пересборки считается только новое
    async nearCalc(id, index, alive) {
        if (!index || !alive()) return null;
        const saved = await this.readJson(this.nearPath(id));
        const ours = saved?.v === similar.NEAR_REV && Array.isArray(saved.groups);
        if (ours && saved.built === index.builtAt && saved.n === similar.nearCount(index) && saved.miss === 0) return saved;
        const known = ours && saved.pairs && typeof saved.pairs === 'object' ? saved.pairs : {};
        const tick = slicer();
        const lists = [];
        for (const kind of similar.KINDS) {
            const list = [];
            for (const a of similar.nearTiles(index, kind)) { list.push(await this.nearTile(id, a)); await tick(); }
            lists.push(list);
        }
        const got = await inBackground(() => similar.nearGroups({
            lists, known, alive, fileOf: (name) => path.join(this.mediaDir, id, 'gallery', `${name}.webp`),
            lane: async (fn) => { const bg = await this.slot(); try { return await fn(); } finally { this.release(bg); } },
        }));
        if (!got || !alive()) return null;
        await writeAtomic(this.nearPath(id), JSON.stringify({ v: similar.NEAR_REV, built: index.builtAt, at: Date.now(), n: similar.nearCount(index), ...got }));
        // Игру обновили, пока писали: записанное — про старые файлы
        if (!alive()) { await fsp.rm(this.nearPath(id), { force: true }); return null; }
        return got;
    }

    slot() { return take(this.thumbLane); }

    release(bg) { give(this.thumbLane, bg); }

    // Фоном — оглавления всех игр, у которых их нет, по одной и с паузами: открыть галерею — сразу
    start(listIds) {
        const run = async () => {
            for (const id of await listIds()) {
                if (await this.cached(id)) continue;
                await this.buildQuiet(id, async () => !(await this.cached(id)));
                await new Promise((r) => setTimeout(r, 2000));
            }
        };
        setTimeout(() => run().catch((e) => console.error('[Галерея]', e.message)), 10 * 60 * 1000).unref();
    }
}

module.exports = new GalleryService();
// Список запретов владельца сменился: лента, поиск и индекс тегов считались по прежнему — пусть посчитаются заново
onOwnerChange(() => { const g = module.exports; g.feedMemo?.clear(); g.searchMemo?.clear(); g.tagIndexMemo?.clear(); g.tagMemo?.clear(); });
module.exports.GalleryService = GalleryService;
module.exports.shakeAngle = shakeAngle;
module.exports.soundTables = soundTables;
module.exports.dropBaseFrame = dropBaseFrame;
module.exports.classify = classify;
module.exports.altScreens = altScreens;
module.exports.apngInfo = apngInfo;
module.exports.isRtp = isRtp;
module.exports.isFrameSequence = isFrameSequence;
module.exports.albumKey = albumKey;
module.exports.movedFrames = movedFrames;
module.exports.writeAtomic = writeAtomic;
module.exports.hiresOf = hiresOf;
module.exports.frameHash = frameHash;
module.exports.talkFigures = talkFigures;
module.exports.talkFigure = talkFigure;
module.exports.cropShots = cropShots;
module.exports.coverPicker = coverPicker;
module.exports.uniqueKeys = uniqueKeys;
module.exports.pngSize = pngSize;
module.exports.isAnimated = isAnimated;
module.exports.imageSize = imageSize;
module.exports.isLoop = isLoop;
module.exports.floorCutOf = floorCutOf;
module.exports.paFirstCell = paFirstCell;
module.exports.mocVersion = mocVersion;
module.exports.live2dCore = live2dCore;
module.exports.L2D_MAX = L2D_MAX;
module.exports.findLive2D = findLive2D;
module.exports.videoFlags = videoFlags;
module.exports.videoAlpha = videoAlpha;
module.exports.videoType = videoType;
module.exports.decrypt = decrypt;
module.exports.inBackground = inBackground;
module.exports.SEARCH_GAMES = SEARCH_GAMES;
// Вложения кадров (разметка и размер) нужны и за пределами галереи: «Дальше похожие» (show)
module.exports.EMBED_SCALE = EMBED_SCALE;
module.exports.EMBED_SIZE = EMBED_SIZE;
module.exports.packEmbed = packEmbed;
module.exports.unpackEmbed = unpackEmbed;
module.exports.rectNoFloor = rectNoFloor;
module.exports.insetBox = insetBox;
