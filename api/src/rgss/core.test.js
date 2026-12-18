// Закреплённое ядро RGSS (rgss/core.js): берём только сборку с известным sha256; сверка одна на mtime+размер файлов.
// Поддельное ядро — свои маленькие файлы и свои пины (configure); настоящее проверяем, только если оно лежит рядом
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const core = require('./core.js');

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const JS = Buffer.from('// не настоящее ядро\nvar Module = {};\n');
const WASM = Buffer.concat([Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]), crypto.randomBytes(4096)]);
const PIN = { js: sha(JS), wasm: sha(WASM), wasmBytes: WASM.length };

let tmp;
let n = 0;
// Каталог с поддельным ядром, лицензиями и тем, что отдавать нельзя (ссылка, подпапка)
function fakeCore({ js = JS, wasm = WASM } = {}) {
    const dir = path.join(tmp, `core${++n}`);
    fs.mkdirSync(path.join(dir, 'LICENSES', 'nested'), { recursive: true });
    if (js) fs.writeFileSync(path.join(dir, 'mkxp-z_libretro.js'), js);
    if (wasm) fs.writeFileSync(path.join(dir, 'mkxp-z_libretro.wasm.gz'), zlib.gzipSync(wasm));
    fs.writeFileSync(path.join(dir, 'SOURCE.md'), '# source');
    fs.writeFileSync(path.join(dir, 'BUILD-INFO.txt'), 'built');
    fs.writeFileSync(path.join(dir, 'LICENSES', 'mkxp-z.COPYING.txt'), 'GPL');
    fs.writeFileSync(path.join(dir, 'LICENSES', 'nested', 'x.txt'), 'x');
    fs.symlinkSync('/etc/hostname', path.join(dir, 'LICENSES', 'link.txt'));
    return dir;
}

before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rgss-core-')); });
after(() => { core.configure(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('ядро: хеши сошлись — ready() true, info() с путями, w12 и белым списком файлов рядом', async () => {
    const dir = fakeCore();
    core.configure({ dir, pin: PIN });
    assert.strictEqual(core.info(), null, 'до проверки — null');
    assert.strictEqual(await core.ready(), true);
    const info = core.info();
    assert.strictEqual(info.dir, dir);
    assert.strictEqual(info.js, path.join(dir, 'mkxp-z_libretro.js'));
    assert.strictEqual(info.wasmGz, path.join(dir, 'mkxp-z_libretro.wasm.gz'));
    assert.strictEqual(info.gzBytes, fs.statSync(info.wasmGz).size);
    assert.strictEqual(info.wasmBytes, WASM.length);
    assert.strictEqual(info.w12, PIN.wasm.slice(0, 12));
    // Ссылка и подпапка в LICENSES не отдаются; VERSIONS.txt нет — его и нет в списке
    assert.deepStrictEqual([...info.extra.keys()], ['SOURCE.md', 'BUILD-INFO.txt', 'LICENSES/mkxp-z.COPYING.txt']);
    assert.strictEqual(info.extra.get('SOURCE.md'), path.join(dir, 'SOURCE.md'));
});

test('ядро: чужой хеш, другой размер wasm, нет файла, битый gzip — false и info() null', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    const dir = fakeCore();
    core.configure({ dir, pin: { ...PIN, js: sha(Buffer.from('other')) } });
    assert.strictEqual(await core.ready(), false);
    assert.strictEqual(core.info(), null);
    core.configure({ dir, pin: { ...PIN, wasm: sha(Buffer.from('other')) } });
    assert.strictEqual(await core.ready(), false);
    core.configure({ dir, pin: { ...PIN, wasmBytes: WASM.length + 1 } });
    assert.strictEqual(await core.ready(), false);
    core.configure({ dir: fakeCore({ wasm: null }), pin: PIN });
    assert.strictEqual(await core.ready(), false);
    core.configure({ dir: fakeCore({ js: null }), pin: PIN });
    assert.strictEqual(await core.ready(), false);
    core.configure({ dir: path.join(tmp, 'нет такого'), pin: PIN });
    assert.strictEqual(await core.ready(), false);
    const broken = fakeCore();
    fs.writeFileSync(path.join(broken, 'mkxp-z_libretro.wasm.gz'), zlib.gzipSync(WASM).subarray(0, 100));
    core.configure({ dir: broken, pin: PIN });
    assert.strictEqual(await core.ready(), false);
    assert.strictEqual(core.info(), null);
    assert.ok(warn.mock.calls.every((c) => /^\[RGSS\] ядро не прошло проверку/.test(c.arguments[0])), 'в журнал — одной строкой с меткой');
    assert.strictEqual(warn.mock.calls.length, 7);
});

test('ядро: сверка одна на mtime+размер — те же файлы не пересчитываются, изменённые проверяются заново', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    const dir = fakeCore();
    const gz = path.join(dir, 'mkxp-z_libretro.wasm.gz');
    // Время в целых секундах: utimes не вернёт прежнюю долю миллисекунды, а ключ сверки — mtime целиком
    const T = Math.floor(Date.now() / 1000) - 60;
    fs.utimesSync(gz, T, T);
    core.configure({ dir, pin: PIN });
    const [a, b] = await Promise.all([core.ready(), core.ready()]);
    assert.deepStrictEqual([a, b], [true, true]);
    const st = fs.statSync(gz);
    // Подмена того же размера с прежним mtime: сверка не повторяется (ответ из памяти)
    const other = zlib.gzipSync(Buffer.concat([WASM.subarray(0, 8), crypto.randomBytes(WASM.length - 8)]));
    const same = Buffer.alloc(st.size);
    other.copy(same, 0, 0, Math.min(other.length, st.size));
    fs.writeFileSync(gz, same);
    fs.utimesSync(gz, T, T);
    assert.strictEqual(await core.ready(), true);
    assert.strictEqual(warn.mock.calls.length, 0);
    // mtime другой — проверка заново, и подмена видна
    fs.utimesSync(gz, T + 5, T + 5);
    assert.strictEqual(await core.ready(), false);
    assert.strictEqual(core.info(), null);
    assert.strictEqual(warn.mock.calls.length, 1);
    // Прежний файл вернулся — снова true; нет файлов — одна строка в журнале на всё время, пока их нет
    fs.writeFileSync(gz, zlib.gzipSync(WASM));
    assert.strictEqual(await core.ready(), true);
    core.configure({ dir: path.join(tmp, 'пусто'), pin: PIN });
    await core.ready();
    await core.ready();
    assert.strictEqual(warn.mock.calls.length, 2);
});

// Настоящее ядро — в git (api/src/rgss/core): оно ровно закреплённая сборка, и рядом всё, что требует GPL
test('ядро: файлы в api/src/rgss/core — ровно закреплённая сборка 2, рядом SOURCE.md, VERSIONS.txt и лицензии', async () => {
    core.configure();
    assert.strictEqual(await core.ready(), true);
    const info = core.info();
    assert.strictEqual(info.w12, '9abc6552a45b');
    assert.strictEqual(info.wasmBytes, 38047531);
    assert.strictEqual(info.wasmBytes, core.CORE_PIN.wasmBytes);
    for (const name of ['SOURCE.md', 'BUILD-INFO.txt', 'VERSIONS.txt']) assert.ok(info.extra.has(name), name);
    // Лицензии всего, что вкомпилировано, в том числе закрытые после сборки дыры (FreeType, Boost, libretro-common,
    // встроенный шрифт Liberation Sans, рантайм C++ из Emscripten, заголовки GL). Последних четырёх в наборе сборки
    // (tools/rgss-core-kit/kit/licenses) ещё нет — их кладут руками: новая сборка без них упадёт здесь, а не уйдёт к людям без лицензий
    for (const lic of ['mkxp-z.COPYING.txt', 'RetroArch.COPYING.txt', 'ruby.COPYING.txt', 'freetype.FTL.TXT', 'freetype.LICENSE.TXT',
        'boost.LICENSE_1_0.txt', 'libretro-common.LICENSE.txt', 'liberation-fonts.OFL.txt', 'SOURCES.txt',
        'emscripten.libcxx.LICENSE.TXT', 'emscripten.libcxxabi.LICENSE.TXT', 'emscripten.compiler-rt.LICENSE.TXT', 'khronos-registry.NOTICE.txt']) {
        assert.ok(info.extra.has(`LICENSES/${lic}`), lic);
    }
    // Сборка 2 с 12.12.2026 тоже без вшитого GMGSx (заплатка набора kit/patches/mkxp-z-no-gmgsx.patch): дерево mkxp-z — после неё
    const buildInfo = fs.readFileSync(path.join(__dirname, 'core', 'BUILD-INFO.txt'), 'utf8');
    assert.match(buildInfo, /^ *mkxp-z: .*\(tree 958c34a5d1b069f3ed64523b08908b73eae44da6\)$/m, 'ядро без вшитого GMGSx');
    assert.ok(!info.extra.has('LICENSES/GMGSx.sf2.NOTICE.txt'));
    // SHA256SUMS рядом сходится с пинами (по нему человек сверяет файлы сам), SOURCE.md называет архив исходников этой сборки
    const sums = fs.readFileSync(path.join(__dirname, 'core', 'SHA256SUMS'), 'utf8');
    assert.match(sums, new RegExp(`^${core.CORE_PIN.js}  mkxp-z_libretro\\.js$`, 'm'));
    assert.match(sums, new RegExp(`^${core.CORE_PIN.wasm}  mkxp-z_libretro\\.wasm$`, 'm'));
    const gz = crypto.createHash('sha256').update(fs.readFileSync(info.wasmGz)).digest('hex');
    assert.match(sums, new RegExp(`^${gz}  mkxp-z_libretro\\.wasm\\.gz$`, 'm'));
    const source = fs.readFileSync(path.join(__dirname, 'core', 'SOURCE.md'), 'utf8');
    assert.ok(source.includes(core.sourceName(info.w12)), 'SOURCE.md — про архив этой сборки');
    assert.ok(source.includes(core.CORE_PIN.wasm) && source.includes(core.CORE_PIN.js));
    // Открытый репозиторий: ни путей сервера владельца, ни домашних адресов
    for (const f of [...info.extra.values()]) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /\/var\/tmp\/|192\.168\./, f);
});

test('ядро: архив исходников — только файл с хешем этой сборки в папке RGSS_SOURCE_DIR, ссылка и папка — нет', async (t) => {
    const was = process.env.RGSS_SOURCE_DIR;
    t.after(() => { if (was === undefined) delete process.env.RGSS_SOURCE_DIR; else process.env.RGSS_SOURCE_DIR = was; });
    const src = path.join(tmp, 'source');
    fs.mkdirSync(src);
    process.env.RGSS_SOURCE_DIR = src;
    core.configure({ dir: fakeCore(), pin: PIN });
    assert.strictEqual(await core.sourceArchive(), null, 'до проверки ядра — null');
    assert.strictEqual(await core.ready(), true);
    const name = core.sourceName(PIN.wasm.slice(0, 12));
    assert.strictEqual(name, `mkxp-z-core-source-${PIN.wasm.slice(0, 12)}.tar.gz`);
    assert.strictEqual(core.sourceDir(), src);
    assert.strictEqual(await core.sourceArchive(), null, 'архива нет');
    // Архив другой сборки рядом не подходит
    fs.writeFileSync(path.join(src, core.sourceName('0123456789ab')), 'other');
    assert.strictEqual(await core.sourceArchive(), null);
    // Ссылка на настоящий файл и папка с нужным именем — не отдаются
    fs.writeFileSync(path.join(tmp, 'elsewhere.tar.gz'), 'outside');
    fs.symlinkSync(path.join(tmp, 'elsewhere.tar.gz'), path.join(src, name));
    assert.strictEqual(await core.sourceArchive(), null, 'ссылка');
    fs.unlinkSync(path.join(src, name));
    fs.mkdirSync(path.join(src, name));
    assert.strictEqual(await core.sourceArchive(), null, 'папка');
    fs.rmdirSync(path.join(src, name));
    fs.writeFileSync(path.join(src, name), Buffer.alloc(1000, 1));
    assert.deepStrictEqual(await core.sourceArchive(), { file: path.join(src, name), name, size: 1000 });
    // Без RGSS_SOURCE_DIR — папка _media/.rgss-core-source в папке игр
    delete process.env.RGSS_SOURCE_DIR;
    assert.strictEqual(path.basename(core.sourceDir()), '.rgss-core-source');
    assert.strictEqual(path.basename(path.dirname(core.sourceDir())), '_media');
});

// Копия архивов в релизе GitHub (core.sourceUrl): по умолчанию — только для двух закреплённых сборок, их архивы там и лежат; SOURCE.md
// каждой сборки называет тот же адрес, что и сервер. RGSS_SOURCE_URL — своя папка для любой сборки; не http(s) — копии нет
test('ядро: копия архива исходников — релиз GitHub для закреплённых сборок, в SOURCE.md тот же адрес; RGSS_SOURCE_URL', (t) => {
    const was = process.env.RGSS_SOURCE_URL;
    t.after(() => { if (was === undefined) delete process.env.RGSS_SOURCE_URL; else process.env.RGSS_SOURCE_URL = was; });
    delete process.env.RGSS_SOURCE_URL;
    for (const [dir, pin] of [['core', core.CORE_PIN], ...(core.JSPI_PIN ? [['core-jspi', core.JSPI_PIN]] : [])]) {
        const w12 = pin.wasm.slice(0, 12);
        const url = core.sourceUrl(w12);
        assert.strictEqual(url, `${core.SOURCE_RELEASE}/${core.sourceName(w12)}`);
        assert.ok(url.startsWith('https://github.com/Raven632/Mimikin/releases/download/rgss-core-sources-'), url);
        const source = fs.readFileSync(path.join(__dirname, dir, 'SOURCE.md'), 'utf8');
        assert.ok(source.includes(url), `${dir}/SOURCE.md — адрес копии`);
    }
    assert.strictEqual(core.sourceUrl(PIN.wasm.slice(0, 12)), null, 'другая сборка — её архива в релизе нет');
    assert.strictEqual(core.sourceUrl(''), null);
    process.env.RGSS_SOURCE_URL = ' https://mirror.example/src// ';
    assert.strictEqual(core.sourceUrl('0123456789ab'), 'https://mirror.example/src/mkxp-z-core-source-0123456789ab.tar.gz');
    for (const off of ['off', 'ftp://mirror.example/src', '/data/src', 'https://']) {
        process.env.RGSS_SOURCE_URL = off;
        assert.strictEqual(core.sourceUrl('0123456789ab'), null, off);
    }
});

// Сборка 3 (JSPI) — необязательная: пока пина нет, её нет и с файлами; есть пин — та же сверка, что у сборки 2, но отсутствие
// файлов не пишет в журнал (сборки 3 может просто не быть). Подмена файлов — строка с меткой сборки 3
test('ядро сборки 3: без пина нет и с файлами; с пином — та же сверка; нет файлов — молча false', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    t.after(() => core.jspi.configure());
    const dir = fakeCore();
    core.jspi.configure({ dir, pin: null });
    assert.strictEqual(await core.jspi.ready(), false, 'пина нет — сборки 3 нет');
    assert.strictEqual(core.jspi.info(), null);
    const w0 = warn.mock.calls.length;
    assert.strictEqual(w0, 0, 'не закреплена — это не ошибка, без строки в журнале');
    core.jspi.configure({ dir, pin: PIN });
    assert.strictEqual(await core.jspi.ready(), true);
    assert.strictEqual(core.jspi.info().w12, PIN.wasm.slice(0, 12));
    assert.deepStrictEqual([...core.jspi.info().extra.keys()], ['SOURCE.md', 'BUILD-INFO.txt', 'LICENSES/mkxp-z.COPYING.txt']);
    // Сборка 2 от этого не меняется: у неё свой каталог и пин
    assert.notStrictEqual(core.info()?.dir, dir);
    core.jspi.configure({ dir: path.join(tmp, 'нет сборки 3'), pin: PIN });
    assert.strictEqual(await core.jspi.ready(), false);
    assert.strictEqual(warn.mock.calls.length - w0, 0, 'сборки 3 нет — это не ошибка');
    core.jspi.configure({ dir, pin: { ...PIN, wasm: sha(Buffer.from('other')) } });
    assert.strictEqual(await core.jspi.ready(), false);
    assert.strictEqual(warn.mock.calls.length - w0, 1);
    assert.match(warn.mock.calls.at(-1).arguments[0], /^\[RGSS\] ядро сборки 3 \(JSPI\) не прошло проверку/);
});

test('ядро сборки 3: архив исходников — свой, с хешем сборки 3', async (t) => {
    const was = process.env.RGSS_SOURCE_DIR;
    t.after(() => { core.jspi.configure(); if (was === undefined) delete process.env.RGSS_SOURCE_DIR; else process.env.RGSS_SOURCE_DIR = was; });
    const src = path.join(tmp, 'source3');
    fs.mkdirSync(src);
    process.env.RGSS_SOURCE_DIR = src;
    const wasm3 = Buffer.concat([WASM, Buffer.from('build 3')]);
    const pin3 = { js: PIN.js, wasm: sha(wasm3), wasmBytes: wasm3.length };
    core.jspi.configure({ dir: fakeCore({ wasm: wasm3 }), pin: pin3 });
    assert.strictEqual(await core.jspi.ready(), true);
    fs.writeFileSync(path.join(src, core.sourceName(PIN.wasm.slice(0, 12))), 'build 2 source');
    assert.strictEqual(await core.jspi.sourceArchive(), null, 'архив сборки 2 сборке 3 не подходит');
    const name = core.sourceName(pin3.wasm.slice(0, 12));
    fs.writeFileSync(path.join(src, name), 'build 3 source');
    assert.deepStrictEqual(await core.jspi.sourceArchive(), { file: path.join(src, name), name, size: 14 });
});

// В репозитории: есть пин сборки 3 — файлы в core-jspi/ обязаны быть ровно этой сборкой, с SOURCE.md и лицензиями рядом, как у
// сборки 2. Без пина сервер сборку 3 не отдаёт вовсе
test('ядро сборки 3 в репозитории: пина нет — сборки нет; есть пин — файлы в core-jspi ровно эта сборка', async () => {
    core.jspi.configure();
    if (!core.JSPI_PIN) {
        assert.strictEqual(await core.jspi.ready(), false);
        assert.strictEqual(core.jspi.info(), null);
        return;
    }
    assert.strictEqual(await core.jspi.ready(), true);
    const info = core.jspi.info();
    assert.strictEqual(info.wasmBytes, core.JSPI_PIN.wasmBytes);
    for (const name of ['SOURCE.md', 'BUILD-INFO.txt', 'VERSIONS.txt', 'LICENSES/mkxp-z.COPYING.txt', 'LICENSES/RetroArch.COPYING.txt']) {
        assert.ok(info.extra.has(name), name);
    }
    // Лицензии — тот же список, что у сборки 2 в репозитории (те же исходники и тот же emsdk)
    core.configure();
    assert.strictEqual(await core.ready(), true);
    const lic2 = [...core.info().extra.keys()].filter((k) => k.startsWith('LICENSES/'));
    assert.deepStrictEqual([...info.extra.keys()].filter((k) => k.startsWith('LICENSES/')), lic2);
    const sums = fs.readFileSync(path.join(__dirname, 'core-jspi', 'SHA256SUMS'), 'utf8');
    assert.match(sums, new RegExp(`^${core.JSPI_PIN.js}  mkxp-z_libretro\\.js$`, 'm'));
    assert.match(sums, new RegExp(`^${core.JSPI_PIN.wasm}  mkxp-z_libretro\\.wasm$`, 'm'));
    const gz = crypto.createHash('sha256').update(fs.readFileSync(info.wasmGz)).digest('hex');
    assert.match(sums, new RegExp(`^${gz}  mkxp-z_libretro\\.wasm\\.gz$`, 'm'));
    const source = fs.readFileSync(path.join(__dirname, 'core-jspi', 'SOURCE.md'), 'utf8');
    assert.ok(source.includes(core.sourceName(info.w12)), 'SOURCE.md — про архив сборки 3');
    assert.ok(source.includes(core.JSPI_PIN.wasm) && source.includes(core.JSPI_PIN.js));
    for (const f of [...info.extra.values()]) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /\/var\/tmp\/|192\.168\./, f);
    // Сборка 3 — из набора с заплаткой mkxp-z без вшитого GMGSx (tools/rgss-core-kit/kit/patches/mkxp-z-no-gmgsx.patch):
    // дерево mkxp-z в BUILD-INFO.txt — после заплатки, и записки про GMGSx среди лицензий нет
    const buildInfo = fs.readFileSync(path.join(__dirname, 'core-jspi', 'BUILD-INFO.txt'), 'utf8');
    assert.match(buildInfo, /^ *mkxp-z: .*\(tree 958c34a5d1b069f3ed64523b08908b73eae44da6\)$/m, 'ядро без вшитого GMGSx');
    assert.ok(!info.extra.has('LICENSES/GMGSx.sf2.NOTICE.txt'));
});

// Обе сборки в репозитории — без вшитого GMGSx (заплатка набора kit/patches/mkxp-z-no-gmgsx.patch): в отдаваемых js и wasm нет ни его
// имени, ни звукового шрифта вообще (метка sfbk заголовка .sf2). В старой сборке 2 (74bfef91…) было и то и другое. MIDI звучит
// только нашим TimGM6mb (mkxpConfig.js, midiSoundFont)
test('ядро обеих сборок: в js и wasm нет GMGSx и вшитого звукового шрифта', () => {
    for (const dir of ['core', ...(core.JSPI_PIN ? ['core-jspi'] : [])]) {
        const wasm = zlib.gunzipSync(fs.readFileSync(path.join(__dirname, dir, 'mkxp-z_libretro.wasm.gz')));
        const js = fs.readFileSync(path.join(__dirname, dir, 'mkxp-z_libretro.js'));
        for (const [name, buf] of [['wasm', wasm], ['js', js]]) {
            assert.strictEqual(buf.indexOf('GMGSx'), -1, `${dir}/${name}: GMGSx`);
            assert.strictEqual(buf.indexOf('sfbk'), -1, `${dir}/${name}: звуковой шрифт (sfbk)`);
        }
    }
});

// Сборка 3: стек ядра останавливает только ожидание файла. Emscripten (instrumentWasmImports) оборачивает в WebAssembly.Suspending
// импорт, у функции которого isAsync, или чьё имя подходит под importPattern (invoke_*, __asyncjs__*). В emsdk 4.0.8 так помечен и
// fd_sync (libwasi.js): PhysicsFS зовёт fsync при закрытии каждого записанного файла, и запись не из кадра (обработчик страницы)
// роняла бы ядро SuspendError — набор подменяет fd_sync своим синхронным (kit/jspi/library_mimikin_lazy.js, 12.12). invoke_* нет:
// сборка 3 на wasm-SjLj, через кадр JS стек не остановить. В сборке 2 JSPI нет вовсе
test('ядро сборки 3: останавливает стек только mimikin_lazy_wait, fd_sync — обычный импорт; в сборке 2 JSPI нет', () => {
    const build2 = fs.readFileSync(path.join(__dirname, 'core', 'mkxp-z_libretro.js'), 'utf8');
    assert.doesNotMatch(build2, /Suspending|\.isAsync=true/);
    if (!core.JSPI_PIN) return;
    const js = fs.readFileSync(path.join(__dirname, 'core-jspi', 'mkxp-z_libretro.js'), 'utf8');
    const list = /var wasmImports=\{([^}]*)\}/.exec(js);
    assert.ok(list, 'wasmImports в js сборки 3');
    const imports = list[1].split(',').map((pair) => pair.split(':'));
    assert.ok(imports.length > 100 && imports.every((p) => p.length === 2), 'разбор wasmImports');
    const pattern = /importPattern=\/(.+?)\/[;,]/.exec(js);
    assert.ok(pattern, 'importPattern в js сборки 3');
    const byName = new RegExp(pattern[1]);
    const marked = new Set([...js.matchAll(/([\w$]+)\.isAsync=true/g)].map((m) => m[1]));
    const suspending = imports.filter(([name, fn]) => marked.has(fn) || byName.test(name)).map(([name]) => name);
    assert.deepStrictEqual(suspending, ['mimikin_lazy_wait']);
    assert.ok(imports.some(([name]) => name === 'fd_sync'), 'fd_sync среди импортов');
    assert.deepStrictEqual(imports.filter(([name]) => name.startsWith('invoke_')), []);
});
