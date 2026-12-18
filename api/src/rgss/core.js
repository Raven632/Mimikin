// Ядро для игр RPG Maker XP / VX / VX Ace: mkxp-z, собранный для браузера (libretro + RetroArch, WebAssembly).
// Это чужой код, который мы отдаём людям в браузер, поэтому берём только одну, закреплённую сборку: её sha256 записан
// здесь, файлы рядом (api/src/rgss/core/) сверяются с ним при каждом изменении. Другая сборка, подменённый или
// обрезанный файл — ядра нет, игры RGSS не загружаются и не запускаются с понятным отказом (rgss-core).
// Ядро лежит в git (сборка 2: без сети и без OpenAL/Asyncify, набор сборки — tools/rgss-core-kit). wasm хранится сжатым
// (gzip -9 -n, ≈12 МБ из 38): так его и отдаём браузеру, без распаковки на сервере.
// GPL: рядом с ядром отдаём SOURCE.md, BUILD-INFO.txt, VERSIONS.txt, LICENSES/ и архив исходников — свой, если администратор
// положил (sourceArchive ниже), иначе переадресацию на копию в релизе GitHub (sourceUrl): кто получил ядро, тот там же получает
// и исходники.
// Сборок две (makeCore): сборка 2 (core/, CORE_PIN) — всегда, без неё игр RGSS нет; сборка 3 (core-jspi/, JSPI_PIN; jspi ниже) —
// та же, но чтение файла игры ждёт сеть без остановки страницы (JSPI). Она необязательна: страница берёт её, только если
// сервер её дал, а браузер умеет JSPI, иначе — сборку 2 (rgss-player.js, chooseCore).
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { Writable } = require('stream');
const { pipeline } = require('stream/promises');
const { GAMES_DIR } = require('../config/index.js');

// Сборка 2, пересобранная 12.12.2026 без вшитого звукового шрифта GMGSx (BUILD-INFO.txt, VERSIONS.txt): js и несжатый wasm
const CORE_PIN = Object.freeze({
    js: '892ac66571e5afdf72df91202ccc7c0c5d2f8118955378b1584631f8acb90c94',
    wasm: '9abc6552a45b44bc5fe997de46b4d3fa8923ddc6196b635a314d6dfc4182e7d1',
    wasmBytes: 38047531,
});
// Сборка 3 (JSPI; tools/rgss-core-kit, цель jspi) от 12.12.2026, тем же заходом набора, что и сборка 2. null здесь — сборки 3 нет:
// сервер отдаёт только закреплённое, поэтому без пина её нет, даже если файлы в core-jspi/ лежат
const JSPI_PIN = Object.freeze({
    js: '42ce36f69c6d52b249db4da73f4c8f0f936a4cb49f2ac0b420d43d1f53fcda1b',
    wasm: 'ae8bc04014f7de48cfafe1f75fe4b6cb72b7ce5d048f76026bc0c5107170e839',
    wasmBytes: 38060287,
});
const JS_NAME = 'mkxp-z_libretro.js';
const WASM_GZ = 'mkxp-z_libretro.wasm.gz';
// Что ещё отдаём рядом с ядром (GPL: откуда исходники и под какими лицензиями части). VERSIONS.txt — точные исходники,
// на него ссылается BUILD-INFO.txt
const EXTRA_TOP = ['SOURCE.md', 'BUILD-INFO.txt', 'VERSIONS.txt'];
const SAFE_NAME = /^[\w.+-]{1,120}$/;

const DEFAULT_DIR = path.join(__dirname, 'core');
const JSPI_DIR = path.join(__dirname, 'core-jspi');

// sha256 файла потоком (у wasm — уже распакованного) и сколько байт вышло
async function digest(file, gunzip = false) {
    const hash = crypto.createHash('sha256');
    let bytes = 0;
    const sink = new Writable({ write(chunk, _enc, cb) { hash.update(chunk); bytes += chunk.length; cb(); } });
    await pipeline(...[fs.createReadStream(file), gunzip && zlib.createGunzip(), sink].filter(Boolean));
    return { hex: hash.digest('hex'), bytes };
}

// Белый список файлов рядом с ядром: имя для адреса → полный путь. Только обычные файлы (ссылки — мимо)
async function listExtra(base) {
    const extra = new Map();
    for (const name of EXTRA_TOP) {
        const st = await fsp.lstat(path.join(base, name)).catch(() => null);
        if (st && st.isFile()) extra.set(name, path.join(base, name));
    }
    const lic = await fsp.readdir(path.join(base, 'LICENSES'), { withFileTypes: true }).catch(() => []);
    for (const i of lic.sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (i.isFile() && SAFE_NAME.test(i.name)) extra.set(`LICENSES/${i.name}`, path.join(base, 'LICENSES', i.name));
    }
    return extra;
}

// Одна сборка ядра: свой каталог и пин, своя сверка. optional — сборки может не быть (сборка 3): нет пина или файлов — false
// без строки в журнале; файлы есть, но не те — строка, как у сборки 2
function makeCore({ label, defaultDir, defaultPin, optional = false }) {
    let dir = defaultDir;
    let pin = defaultPin;
    // Последняя проверка: { key, promise, info }. key — каталог, mtime и размер обоих файлов: пока они те же, проверка одна
    let current = null;

    // Только тесты: свой каталог с поддельным ядром и свои пины. pin: null — «сборка не закреплена» (без pin — пин из кода)
    function configure({ dir: d, pin: p } = {}) {
        dir = d || defaultDir;
        pin = p === undefined ? defaultPin : p;
        current = null;
    }

    function fail(why) {
        console.warn(`[RGSS] ${label} не прошло проверку: ${why}`);
        return false;
    }

    async function check(entry, base, want, jsFile, gzFile, gzBytes) {
        try {
            const js = await digest(jsFile);
            if (js.hex !== want.js) return fail(`${JS_NAME}: sha256 ${js.hex.slice(0, 12)}…, ждали ${want.js.slice(0, 12)}…`);
            const wasm = await digest(gzFile, true);
            if (wasm.hex !== want.wasm) return fail(`${WASM_GZ}: sha256 распакованного ${wasm.hex.slice(0, 12)}…, ждали ${want.wasm.slice(0, 12)}…`);
            if (want.wasmBytes && wasm.bytes !== want.wasmBytes) return fail(`${WASM_GZ}: ${wasm.bytes} байт, ждали ${want.wasmBytes}`);
            entry.info = Object.freeze({
                dir: base,
                js: jsFile,
                wasmGz: gzFile,
                gzBytes,
                wasmBytes: wasm.bytes,
                w12: want.wasm.slice(0, 12),
                extra: await listExtra(base),
            });
            return true;
        } catch (e) {
            return fail(e.message);
        }
    }

    // Ядро на месте и это ровно закреплённая сборка. Сверка — один раз на mtime+размер файлов (распаковка и sha256 38 МБ —
    // около полсекунды), дальше тот же промис. Сервер запускает её фоном при старте, загрузка и запуск ждут этот промис.
    // Никогда не отклоняется: любая беда — false и строка в журнале
    async function ready() {
        const base = dir;
        const want = pin;
        if (!want) return false;
        const jsFile = path.join(base, JS_NAME);
        const gzFile = path.join(base, WASM_GZ);
        const [js, gz] = await Promise.all([fsp.stat(jsFile).catch(() => null), fsp.stat(gzFile).catch(() => null)]);
        const present = js && gz && js.isFile() && gz.isFile();
        const key = present ? `${base}|${js.mtimeMs}:${js.size}|${gz.mtimeMs}:${gz.size}` : `${base}|нет`;
        // configure() во время stat — этот ответ уже не про нынешние каталог и пины
        if (base !== dir || want !== pin) return ready();
        if (!current || current.key !== key) {
            const entry = { key, info: null, promise: null };
            entry.promise = present
                ? check(entry, base, want, jsFile, gzFile, gz.size)
                : Promise.resolve(optional ? false : fail(`нет ${js ? WASM_GZ : JS_NAME} в ${base}`));
            current = entry;
        }
        return current.promise;
    }

    // Пути и размеры для отдачи — только когда последняя сверка прошла (ready() === true), иначе null.
    // extra — Map: 'SOURCE.md' | 'BUILD-INFO.txt' | 'VERSIONS.txt' | 'LICENSES/<файл>' → полный путь
    function info() {
        return (pin && current && current.info) || null;
    }

    // Архив исходников этой сборки (см. «архив исходников» ниже)
    async function sourceArchive() {
        const ci = info();
        if (!ci) return null;
        const name = sourceName(ci.w12);
        const file = path.join(sourceDir(), name);
        const st = await fsp.lstat(file).catch(() => null);
        return st && st.isFile() ? { file, name, size: st.size } : null;
    }

    return { configure, ready, info, sourceArchive };
}

// ---------- архив исходников (GPL) ----------
// Полный исходный код ядра одним архивом (tools/rgss-core-kit/make-source-archive.sh, сотни МБ) в git не кладём — его кладёт
// администратор. Папка — RGSS_SOURCE_DIR, по умолчанию <папка игр>/_media/.rgss-core-source: имя с точкой не бывает ни игрой,
// ни папкой обложек игры, и уборка «лишних папок» и копии его пропускают. Имя файла — с хешем сборки (как адрес ядра):
// архив от другой сборки не отдастся под видом исходников этой
// Относительный путь — от папки запуска: sendFile принимает только абсолютный
const sourceDir = () => path.resolve(process.env.RGSS_SOURCE_DIR || path.join(GAMES_DIR, '_media', '.rgss-core-source'));
const sourceName = (w12) => `mkxp-z-core-source-${w12}.tar.gz`;

// Копия архивов обеих закреплённых сборок — в релизе проекта на GitHub (тег rgss-core-sources-2026-12-12, имена те же, с хешем
// сборки). Своего архива нет — адрес архива на сервере игр ведёт туда (routes/rgssPlay.js, 302): исходники доступны у любой
// установки, даже если администратор архив не положил. RGSS_SOURCE_URL — своя папка с архивами (своя сборка ядра, своё
// зеркало), не http(s) — переадресации нет. По умолчанию — только для этих двух сборок: архива другой сборки в релизе нет
const SOURCE_RELEASE = 'https://github.com/Raven632/Mimikin/releases/download/rgss-core-sources-2026-12-12';
const RELEASED = new Set([CORE_PIN, JSPI_PIN].filter(Boolean).map((p) => p.wasm.slice(0, 12)));
function sourceUrl(w12) {
    if (!w12) return null;
    const own = String(process.env.RGSS_SOURCE_URL || '').trim().replace(/\/+$/, '');
    if (own) return /^https?:\/\/[^\s/]+/i.test(own) ? `${own}/${sourceName(w12)}` : null;
    return RELEASED.has(w12) ? `${SOURCE_RELEASE}/${sourceName(w12)}` : null;
}

// sourceArchive() сборки: { file, name, size } — архив для неё лежит, и это обычный файл; иначе null. Ссылку не отдаём: сервер
// показывает наружу только то, что положили именно сюда, а не то, куда она ведёт. Сборка не проверена — тоже null.
// У каждой сборки свой архив (имя — с её хешем): исходники сборки 3 — это исходники сборки 2 плюс набор с kit/jspi

const build2 = makeCore({ label: 'ядро', defaultDir: DEFAULT_DIR, defaultPin: CORE_PIN });
// Сборка 3 — та же проверка, свой каталог и пин; сборки может не быть
const jspi = makeCore({ label: 'ядро сборки 3 (JSPI)', defaultDir: JSPI_DIR, defaultPin: JSPI_PIN, optional: true });

module.exports = {
    CORE_PIN, JSPI_PIN, configure: build2.configure, ready: build2.ready, info: build2.info, sourceArchive: build2.sourceArchive,
    sourceDir, sourceName, sourceUrl, SOURCE_RELEASE, jspi,
};
