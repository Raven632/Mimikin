// Обложка новой игры из её же титульного экрана — пока поиск не нашёл настоящую. Раньше брали первый по алфавиту файл
// img/titles1, и в шапку попадали кнопка «CONTINUE», полоска-логотип, стандартная картинка RPG Maker или (у зашифрованных
// игр, а таких большинство) иконка 128 px. Теперь: сначала то, что игра сама называет титулом (System.json → title1Name),
// иначе самая большая подходящая картинка. Только читаем; зашифрованную картинку кладём расшифрованной в _media, в папку игры
// не пишем ничего. Без тяжёлых зависимостей (галерея не нужна): этим пользуются и база, и RGSS, и тесты.
const fsp = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const rpgCrypt = require('./rpgCrypt.js');
const imageHead = require('./imageHead.js');
const { readSystem } = require('./gameSystem.js');

// Стандартные картинки RPG Maker (RTP): «папка/имя:размер файла» — тот же список, что у галереи (services/galleryRtp.json)
const RTP = new Set(require('../services/galleryRtp.json'));
// Зашифрованный файл длиннее настоящего на 16 байт заголовка
const isStock = (dirName, file, size) => {
    const m = /^(.+)\.(png|rpgmvp|png_)$/i.exec(file);
    return !!m && RTP.has(`${dirName.toLowerCase()}/${m[1].toLowerCase()}:${/^png$/i.test(m[2]) ? size : size - 16}`);
};

const IMAGE_EXT = /\.(png|jpe?g|webp|bmp|rpgmvp|png_)$/i;
const ENCRYPTED = /\.(rpgmvp|png_)$/i;
// Кнопки меню, логотипы, курсоры, рамки и частицы, которые плагины титула кладут рядом с фоном, — не титульный экран
const NOT_A_TITLE = /continue|new[_\-\s]?game|options?|config|quit|exit|button|btn|cursor|command|logo|mask|frame|particle|patreon|pixiv|fanbox|black|blank|ロゴ|ボタン|黒|(?:^|[^a-z])load(?:[^a-z]|$)/i;
// Чёрное поле: игра не хочет картинки («黒バック» у Moon Witch) — обложкой оно быть не может
const BLACK_FIELD = /black|blank|黒/i;
// Меньше — это иконка или кнопка; шире 2.4:1 — полоска, уже 1:1 — столбик. Нормальные обложки — 4:3, 16:9, баннеры, постеры
const MIN_W = 480, MIN_H = 270, MIN_ASPECT = 1.0, MAX_ASPECT = 2.4;
// Больше — не титул, а что-то странное; такой файл не читаем
const MAX_BYTES = 12 * 1024 * 1024;

// Размер и тип картинки по готовым байтам (уже расшифрованным): { w, h, ext } или null
function imageInfo(b) {
    if (!b || b.length < 30) return null;
    if (b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) && b.subarray(12, 16).toString('latin1') === 'IHDR') {
        return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), ext: 'png' };
    }
    if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') {
        const kind = b.subarray(12, 16).toString('latin1');
        if (kind === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3), ext: 'webp' };
        if (kind === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff, ext: 'webp' };
        if (kind === 'VP8L') { const bits = b.readUInt32LE(21); return { w: 1 + (bits & 0x3fff), h: 1 + ((bits >> 14) & 0x3fff), ext: 'webp' }; }
        return null;
    }
    if (imageHead.isJpeg(b)) { const s = imageHead.jpegHead(b); return s ? { ...s, ext: 'jpg' } : null; }
    if (b[0] === 0x42 && b[1] === 0x4d) return { w: b.readInt32LE(18), h: Math.abs(b.readInt32LE(22)), ext: 'bmp' };
    return null;
}

// Ключ шифрования картинок: из System.json (32 знака hex); нет — из самой картинки (первые 16 байт PNG у всех одни)
const keyFor = (sys, buf) => {
    const own = sys && typeof sys.encryptionKey === 'string' ? sys.encryptionKey : '';
    return /^[0-9a-f]{32}$/i.test(own) ? own : rpgCrypt.pngKey(buf);
};

// Начала файла хватает, чтобы узнать размер (PNG, WebP, BMP — десятки байт; JPEG — блоки до SOF, обычно в первых килобайтах)
const HEAD_BYTES = 64 * 1024;
// Больше кандидатов не разбираем: в папке с сотнями картинок остальное — не титулы
const MAX_CANDIDATES = 60;

// Узнать картинку по началу файла: { file, name, size, w, h, ext, encrypted } или null (не картинка, больше MAX_BYTES, нет размера).
// Файл целиком читает только победитель (fullData) — раньше читали и расшифровывали каждого кандидата ради размера
async function load(dir, name, sys) {
    const file = path.join(dir, name);
    const st = await fsp.lstat(file).catch(() => null);
    // lstat, а не stat: ссылка из папки игры наружу не читается
    if (!st || !st.isFile() || st.size > MAX_BYTES) return null;
    const raw = await fsp.open(file, 'r').then(async (fh) => {
        try {
            const buf = Buffer.alloc(Math.min(st.size, HEAD_BYTES));
            const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
            return buf.subarray(0, bytesRead);
        } finally { await fh.close(); }
    }).catch(() => null);
    if (!raw) return null;
    const encrypted = ENCRYPTED.test(name);
    const info = imageInfo(encrypted ? rpgCrypt.decrypt(raw, keyFor(sys, raw)) : raw);
    return info ? { file, name, size: st.size, ...info, encrypted } : null;
}

// Тот же файл целиком, расшифрованный (байты как дала бы игра); null — прочитать не удалось
async function fullData(got, sys) {
    const raw = await fsp.readFile(got.file).catch(() => null);
    if (!raw) return null;
    return got.encrypted ? rpgCrypt.decrypt(raw, keyFor(sys, raw)) : raw;
}

// Из каталога dir (картинки титулов) выбрать обложку: title1Name игры, иначе самая большая подходящая. dirName — «titles1»:
// от него зависит, стандартная ли картинка (RTP). only — оставить только эти имена (у RGSS из System — только Title.*).
// → прочитанная картинка или null
async function pickFromDir(dir, { sys = null, title1Name = '', dirName = 'titles1', only = null } = {}) {
    const names = (await fsp.readdir(dir).catch(() => [])).filter((n) => IMAGE_EXT.test(n) && (!only || only.test(n)));
    const stem = (n) => n.replace(/\.[^.]+$/, '');
    // 1. То, что игра называет титулом, без учёта регистра и с любым расширением («book2» → Book2.png_). Стандартная
    // картинка и чёрное поле — не в счёт; размер не смотрим: это выбор самой игры
    const own = title1Name && !BLACK_FIELD.test(title1Name)
        ? names.filter((n) => stem(n).toLowerCase() === title1Name.toLowerCase()).sort()
        : [];
    for (const name of own) {
        const got = await load(dir, name, sys);
        if (got && !isStock(dirName, name, got.size)) return got;
    }
    // 2. Запасной выбор: отбросить стандартные, кнопки и логотипы, мелочь и полоски; из оставшихся — самая большая по площади
    let best = null;
    for (const name of names.filter((n) => !NOT_A_TITLE.test(stem(n))).sort().slice(0, MAX_CANDIDATES)) {
        const got = await load(dir, name, sys);
        if (!got || isStock(dirName, name, got.size)) continue;
        const aspect = got.w / (got.h || 1);
        if (got.w < MIN_W || got.h < MIN_H || aspect < MIN_ASPECT || aspect > MAX_ASPECT) continue;
        // Равные по площади — та, что зовётся «title»
        const score = got.w * got.h + (/title|タイトル/i.test(name) ? 1 : 0);
        if (!best || score > best.score) best = { ...got, score };
    }
    return best;
}

// Картинка титула игры на MV/MZ (папка gamePath, корень картинок — рядом с System.json: у MV бывает www/) → прочитанная картинка или null
async function pickTitleImage(gamePath) {
    const sys = await readSystem(gamePath);
    const roots = sys ? [sys.root] : [gamePath, path.join(gamePath, 'www')];
    for (const root of roots) {
        const got = await pickFromDir(path.join(root, 'img', 'titles1'), { sys: sys?.data || null, title1Name: String(sys?.data?.title1Name || '') });
        if (!got) continue;
        // Целиком читаем только выбранную и только зашифрованную: открытая остаётся в папке игры по своему адресу
        const data = got.encrypted ? await fullData(got, sys?.data || null) : null;
        if (got.encrypted && !data) continue;
        return { ...got, data, rel: path.relative(gamePath, got.file).split(path.sep).join('/') };
    }
    return null;
}

// Своя метка обложки, которую мы сами положили в _media: «title-<10 знаков хэша>.<png|webp|jpg>». Это картинка из самой игры, а не
// найденная поиском: найденную заменяет поиск и возвращает сброс своей обложки, а эту — наоборот, поиск заменяет (scraper.js)
const TITLE_FILE = /^title-[0-9a-f]{10}\.(?:png|webp|jpe?g|bmp)$/i;
const isTitleCover = (rel) => /^_media\/[^/]+\//.test(String(rel || '')) && TITLE_FILE.test(path.basename(String(rel)));

// Положить обложку для игры folder: открытая картинка — адрес в самой папке игры, зашифрованная — расшифрованная копия в
// mediaDir (_media/<игра>) как есть, байты те же, что дала бы игра. Остальные title-… файлы там убираем: картинка сменилась.
// → адрес для games.cover или null
async function titleCoverFor(folder, gamePath, mediaDir) {
    const got = await pickTitleImage(gamePath);
    if (!got) return null;
    if (!got.encrypted) return `${folder}/${got.rel}`;
    const name = `title-${crypto.createHash('md5').update(got.data).digest('hex').slice(0, 10)}.${got.ext}`;
    try {
        await fsp.mkdir(mediaDir, { recursive: true });
        await fsp.writeFile(path.join(mediaDir, name), got.data);
        for (const f of await fsp.readdir(mediaDir).catch(() => [])) {
            if (f !== name && TITLE_FILE.test(f)) await fsp.unlink(path.join(mediaDir, f)).catch(() => {});
        }
    } catch (e) {
        return null;
    }
    return `_media/${folder}/${name}`;
}

module.exports = { imageInfo, pickFromDir, pickTitleImage, titleCoverFor, isTitleCover, TITLE_FILE, NOT_A_TITLE };
