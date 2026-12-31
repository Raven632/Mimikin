// Определение игр RPG Maker XP / VX / VX Ace (utils/rgssGame.js) и фикстура (utils/rgssFixture.js): движок, название
// в любой кодировке Windows, RTP, кто главнее — MV или RGSS, обложка. На одно решение опираются загрузка, база и запуск
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const g = require('./rgssGame.js');
const fx = require('./rgssFixture.js');
const { findGameFolder } = require('./archive.js');

let tmp;
let n = 0;
before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rgss-game-')); });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const fresh = () => path.join(tmp, `d${++n}`);
const put = (file, data = '') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); };
// Game.ini руками: байты как есть
const ini = (dir, lines) => put(path.join(dir, 'Game.ini'), Buffer.concat(lines.map((l) => (Buffer.isBuffer(l) ? l : Buffer.from(`${l}\r\n`, 'latin1')))));
const title = (bytes) => Buffer.concat([Buffer.from('Title=', 'latin1'), Buffer.from(bytes), Buffer.from('\r\n')]);

test('marshal: байты как у Ruby (Marshal.dump)', () => {
    const hex = (v) => fx.marshal(v).toString('hex');
    assert.strictEqual(hex([1, 'a', null]), '04085b08690649220661063a06455430');
    assert.strictEqual(hex(300), '040869022c01');
    assert.strictEqual(hex(-300), '040869fed4fe');
    assert.strictEqual(hex(-1), '040869fa');
    assert.strictEqual(hex(122), '0408697f');
    assert.strictEqual(hex(123), '040869017b');
    assert.strictEqual(hex(-123), '04086980');
    assert.strictEqual(hex(-124), '040869ff84');
    assert.strictEqual(hex(2 ** 31), '04086c2b0700000080');
    assert.strictEqual(hex({ a: null }), '04087b0649220661063a06455430');
    // Второй раз символ E — ссылкой ';' на первый
    assert.strictEqual(hex(['a', 'b']), '04085b0749220661063a06455449220662063b0054');
    // Buffer — двоичная строка без пометки кодировки (так лежит сжатый код)
    assert.strictEqual(hex([true, false, Buffer.from('xy')]), '04085b08544622077879');
});

test('фикстура: Game.ini и Scripts.* — [[номер, «Main», код в zlib]], у каждого движка свои имена', () => {
    for (const [engine, ext, lib] of [['vxace', 'rvdata2', 'System\\RGSS300.dll'], ['vx', 'rvdata', 'RGSS202E.dll'], ['xp', 'rxdata', 'RGSS102E.dll']]) {
        const dir = fresh();
        const made = fx.makeGame(dir, { engine, script: 'err' });
        assert.strictEqual(made.scripts, `Data/Scripts.${ext}`);
        const text = fs.readFileSync(path.join(dir, 'Game.ini'), 'latin1');
        assert.match(text, new RegExp(`Library=${lib.replace(/\\/g, '\\\\')}\\r\\n`));
        assert.match(text, new RegExp(`Scripts=Data\\\\Scripts\\.${ext}\\r\\n`));
        const data = fs.readFileSync(path.join(dir, made.scripts));
        assert.strictEqual(data.subarray(0, 4).toString('hex'), '04085b06', 'массив из одного скрипта');
        // Сжатый код лежит в конце двоичной строкой: распаковывается в тот же текст
        const code = zlib.deflateSync(Buffer.from('raise "MIMIKIN-ERR"\n'));
        assert.ok(data.subarray(data.length - code.length).equals(code));
    }
    const ok = fx.scriptCode('ok', 'vxace');
    assert.match(ok, /Color\.new\(201, 168, 76\)/);
    assert.match(ok, /fill_rect\(\(w - 200\) \/ 2, h \/ 2 - 50, 200, 40, gold\)/);
    assert.match(ok, /Save01\.rvdata2/);
    assert.match(ok, /Input\.trigger\?\(Input::C\)/);
    assert.match(fx.scriptCode('ok', 'xp'), /Save02\.rxdata/);
});

test('фикстура: zip без сжатия читается обратно (имена, CRC, верхняя папка)', () => {
    const dir = fresh();
    fx.makeGame(dir, { extra: { 'Graphics/Titles1/Тайтл.png': 'png' } });
    const zip = fx.zipStored(dir, { top: 'Игра' });
    // Центральный каталог: по записи на файл, имена с верхней папкой, бит UTF-8 у русских имён
    const end = zip.length - 22;
    assert.strictEqual(zip.readUInt32LE(end), 0x06054b50);
    const count = zip.readUInt16LE(end + 10);
    let at = zip.readUInt32LE(end + 16);
    const names = [];
    for (let i = 0; i < count; i++) {
        const len = zip.readUInt16LE(at + 28);
        const name = zip.subarray(at + 46, at + 46 + len).toString('utf8');
        const local = zip.readUInt32LE(at + 42);
        const size = zip.readUInt32LE(at + 20);
        const data = zip.subarray(local + 30 + len, local + 30 + len + size);
        if (zlib.crc32) assert.strictEqual(zlib.crc32(data) >>> 0, zip.readUInt32LE(at + 16), name);
        assert.ok(fs.readFileSync(path.join(dir, name.replace(/^Игра\//, ''))).equals(data), name);
        assert.strictEqual(zip.readUInt16LE(at + 8), 0x0800, 'имя в UTF-8');
        names.push(name);
        at += 46 + len;
    }
    assert.deepStrictEqual(names, ['Игра/Data/Scripts.rvdata2', 'Игра/Game.ini', 'Игра/Graphics/Titles1/Тайтл.png']);
    // Латинские имена без верхней папки — без бита UTF-8; одинаковая папка — одинаковые байты
    const plain = fresh();
    fx.makeGame(plain);
    const z1 = fx.zipStored(plain);
    assert.strictEqual(z1.readUInt16LE(6), 0);
    assert.strictEqual(z1.subarray(30, 30 + z1.readUInt16LE(26)).toString(), 'Data/Scripts.rvdata2');
    assert.ok(z1.equals(fx.zipStored(plain)));
});

test('движок: по расширению Scripts, иначе по цифре в Library, иначе по архиву; версия — имя библиотеки', async () => {
    for (const [engine, version] of [['vxace', 'RGSS300'], ['vx', 'RGSS202E'], ['xp', 'RGSS102E']]) {
        const dir = fresh();
        fx.makeGame(dir, { engine });
        const info = await g.detect(dir);
        assert.strictEqual(info.engine, engine);
        assert.strictEqual(info.version, version);
        assert.strictEqual(info.root, dir);
        assert.strictEqual(info.ini, 'Game.ini');
        assert.strictEqual(info.archive, '');
        assert.strictEqual(g.ENGINE_NAMES[info.engine].startsWith('RPG Maker '), true);
        assert.ok(g.isRgssEngine(info.engine));
    }
    // Scripts без расширения RGSS, библиотека RGSS2 → VX; Scripts главнее Library
    const lib = fresh();
    ini(lib, ['[Game]', 'Library=RGSS202J.dll', 'Scripts=Data\\Code.bin', 'Title=X']);
    put(path.join(lib, 'Data', 'Code.bin'), 'x');
    assert.strictEqual((await g.detect(lib)).engine, 'vx');
    const both = fresh();
    ini(both, ['[Game]', 'Library=RGSS104E.dll', 'Scripts=Data\\Scripts.rvdata2']);
    put(path.join(both, 'Data', 'Scripts.rvdata2'), 'x');
    assert.strictEqual((await g.detect(both)).engine, 'vxace');
    // Только архив: v3 → VX Ace, v1 с .rgss2a → VX, v1 с другим именем → XP. Имя роли не играет — смотрим байты
    for (const [engine, name, magic] of [['vxace', 'Game.rgss3a', 3], ['vx', 'Game.rgss2a', 1], ['xp', 'Game.rgssad', 1], ['xp', 'data.pak', 1], ['vxace', 'Game.dat', 3]]) {
        const dir = fresh();
        ini(dir, ['[Game]', 'Title=A', 'Scripts=Data\\Scripts']);
        put(path.join(dir, name), Buffer.from(`RGSSAD\0${String.fromCharCode(magic)}rest`, 'latin1'));
        const info = await g.detect(dir);
        assert.deepStrictEqual([info.engine, info.archive, info.scripts, info.version], [engine, name, '', ''], name);
    }
    // Фикстура archiveOnly — то же самое
    for (const engine of g.RGSS_ENGINES) {
        const dir = fresh();
        fx.makeGame(dir, { engine, archiveOnly: true });
        assert.strictEqual((await g.detect(dir)).engine, engine);
    }
});

test('движок: .rgss3a с чужими байтами — не архив; нет ни скриптов, ни архива — не игра', async () => {
    const fake = fresh();
    ini(fake, ['[Game]', 'Library=System\\RGSS300.dll', 'Scripts=Data\\Scripts.rvdata2', 'Title=X']);
    put(path.join(fake, 'Game.rgss3a'), Buffer.from('PK\x03\x04 not rgss', 'latin1'));
    assert.strictEqual(await g.detect(fake), null);
    // Версия архива не 1 и не 3 — тоже не наш
    put(path.join(fake, 'Game.rgss3a'), Buffer.from('RGSSAD\0\x02', 'latin1'));
    assert.strictEqual(await g.detect(fake), null);
    // Game.ini без признаков RGSS (RPG Maker 2000) — не игра, даже если файл скриптов есть
    const rm2k = fresh();
    ini(rm2k, ['[RPG_RT]', '[Game]', 'Scripts=Data\\Code.bin']);
    put(path.join(rm2k, 'Data', 'Code.bin'), 'x');
    assert.strictEqual(await g.detect(rm2k), null);
    // Перевод: только Data/*.rvdata2 и Game.ini без файла скриптов
    const patch = fresh();
    ini(patch, ['[Game]', 'Library=System\\RGSS300.dll', 'Scripts=Data\\Scripts.rvdata2']);
    put(path.join(patch, 'Data', 'Map001.rvdata2'), 'x');
    assert.strictEqual(await g.detect(patch), null);
    // Пустая папка, нет Game.ini
    const empty = fresh();
    fs.mkdirSync(empty);
    assert.strictEqual(await g.detect(empty), null);
});

test('Game.ini: регистр имён, CRLF, BOM, комментарии, путь Scripts без учёта регистра и только внутрь папки', async () => {
    const dir = fresh();
    put(path.join(dir, 'GAME.INI'), Buffer.from('\uFEFF; комментарий\r\n[game]\r\nTITLE = "Quoted Title"\r\nscripts=data\\SCRIPTS.rvdata2\r\nTitle=Second\r\n', 'utf8'));
    put(path.join(dir, 'Data', 'Scripts.rvdata2'), 'x');
    const info = await g.detect(dir);
    assert.deepStrictEqual([info.title, info.scripts, info.ini, info.engine], ['Quoted Title', 'Data/Scripts.rvdata2', 'GAME.INI', 'vxace']);
    // Выход из папки и абсолютный путь — не файл скриптов
    for (const bad of ['..\\outside\\Scripts.rvdata2', 'C:\\Game\\Data\\Scripts.rvdata2', '\\Data\\Scripts.rvdata2']) {
        const d = fresh();
        ini(d, ['[Game]', `Scripts=${bad}`]);
        put(path.join(d, 'Data', 'Scripts.rvdata2'), 'x');
        put(path.join(d, '..', 'outside', 'Scripts.rvdata2'), 'x');
        assert.strictEqual(await g.detect(d), null, bad);
    }
    const parsed = g.parseIni('a=1\n[Game]\r\n# x\nKey=v=w\n[Other]\nkey=z\n');
    assert.strictEqual(parsed.game.key, 'v=w');
    assert.strictEqual(parsed.other.key, 'z');
    assert.strictEqual(Object.keys(parsed).length, 2, 'ключ до первой секции не берём');
});

test('Game.ini: ссылка вместо файла и файл больше 64 КБ не читаются', async () => {
    const real = fresh();
    fx.makeGame(real);
    const link = fresh();
    fs.mkdirSync(path.join(link, 'Data'), { recursive: true });
    fs.copyFileSync(path.join(real, 'Data', 'Scripts.rvdata2'), path.join(link, 'Data', 'Scripts.rvdata2'));
    fs.symlinkSync(path.join(real, 'Game.ini'), path.join(link, 'Game.ini'));
    assert.strictEqual(await g.detect(link), null);
    const big = fresh();
    fx.makeGame(big);
    fs.appendFileSync(path.join(big, 'Game.ini'), `; ${'x'.repeat(64 * 1024)}\r\n`);
    assert.strictEqual(await g.detect(big), null);
    // Файл скриптов — ссылкой: не считаем
    const slink = fresh();
    fs.mkdirSync(path.join(slink, 'Data'), { recursive: true });
    fs.copyFileSync(path.join(real, 'Game.ini'), path.join(slink, 'Game.ini'));
    fs.symlinkSync(path.join(real, 'Data', 'Scripts.rvdata2'), path.join(slink, 'Data', 'Scripts.rvdata2'));
    assert.strictEqual(await g.detect(slink), null);
});

test('RTP: все непустые RTP, RTP1..RTP3 без повторов; XP и VX', async () => {
    const xp = fresh();
    fx.makeGame(xp, { engine: 'xp', rtp: 'Standard' });
    assert.match(fs.readFileSync(path.join(xp, 'Game.ini'), 'latin1'), /RTP1=Standard/);
    const a = await g.detect(xp);
    assert.deepStrictEqual([a.rtp, a.rtps], ['Standard', ['Standard']]);
    const vx = fresh();
    fx.makeGame(vx, { engine: 'vx', rtp: 'RPGVX' });
    assert.strictEqual((await g.detect(vx)).rtp, 'RPGVX');
    const many = fresh();
    ini(many, ['[Game]', 'Library=RGSS102E.dll', 'Scripts=Data\\Scripts.rxdata', 'RTP1=Standard', 'RTP2=', 'RTP3=standard', 'RTP=Extra']);
    put(path.join(many, 'Data', 'Scripts.rxdata'), 'x');
    assert.strictEqual((await g.detect(many)).rtp, 'Extra, Standard');
    const none = fresh();
    fx.makeGame(none);
    assert.deepStrictEqual([(await g.detect(none)).rtp, (await g.detect(none)).rtps], ['', []]);
    // RTP не делает игру RGSS: без признака (RGSS1–3 в библиотеке, расширение скриптов, архив) — не игра
    const byRtp = fresh();
    ini(byRtp, ['[Game]', 'Library=RGSS.dll', 'Scripts=Data\\Code.bin', 'RTP=RPGVXAce']);
    put(path.join(byRtp, 'Data', 'Code.bin'), 'x');
    assert.strictEqual(await g.detect(byRtp), null, 'без признака RGSS — не игра');
    ini(byRtp, ['[Game]', 'Library=RGSS3.dll', 'Scripts=Data\\Code.bin', 'RTP=RPGVX']);
    assert.strictEqual((await g.detect(byRtp)).engine, 'vxace', 'цифра в библиотеке главнее RTP');
});

test('название: UTF-8, Shift_JIS (кана; кандзи без каны), cp1252, cp1251', async () => {
    const cases = [
        ['Ведьма', Buffer.from('Ведьма', 'utf8')],
        ['ゲーム', [0x83, 0x51, 0x81, 0x5b, 0x83, 0x80]],
        ['魔王', [0x96, 0x82, 0x89, 0xa4]],
        ['Café', [0x43, 0x61, 0x66, 0xe9]],
        ['Über', [0xdc, 0x62, 0x65, 0x72]],
        ['Größe', [0x47, 0x72, 0xf6, 0xdf, 0x65]],
        ['Игра', [0xc8, 0xe3, 0xf0, 0xe0]],
        ['Мир', [0xcc, 0xe8, 0xf0]],
        ['Ведьма', [0xc2, 0xe5, 0xe4, 0xfc, 0xec, 0xe0]],
    ];
    for (const [want, bytes] of cases) {
        const dir = fresh();
        fx.makeGame(dir, { title: Buffer.from(bytes) });
        assert.strictEqual((await g.detect(dir)).title, want, want);
        assert.strictEqual(g.decodeIni(Buffer.from(bytes)), want, `decodeIni ${want}`);
    }
    // Метки порядка байт
    assert.strictEqual(g.decodeIni(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('Мир')])), 'Мир');
    assert.strictEqual(g.decodeIni(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Мир', 'utf16le')])), 'Мир');
    assert.strictEqual(g.decodeIni(Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from('Мир', 'utf16le').swap16()])), 'Мир');
    // Управляющие знаки из названия убраны
    const ctl = fresh();
    fx.makeGame(ctl, { title: Buffer.from('A\tB\x07 ') });
    assert.strictEqual((await g.detect(ctl)).title, 'AB');
});

test('MV главнее только настоящая: www/index.html или index.html + js/rpg_core.js | js/rmmz_core.js', async () => {
    // Одиночный index.html (руководство) RGSS-игру не отменяет
    const manual = fresh();
    fx.makeGame(manual, { extra: { 'index.html': '<a href="https://example.com">manual</a>' } });
    assert.strictEqual(await g.isMvRoot(manual), false);
    assert.strictEqual((await g.detect(manual)).engine, 'vxace');
    for (const extra of [{ 'www/index.html': '' }, { 'WWW/Index.html': '' }, { 'index.html': '', 'js/rpg_core.js': '' }, { 'index.html': '', 'js/rmmz_core.js': '' }]) {
        const dir = fresh();
        fx.makeGame(dir, { extra });
        assert.strictEqual(await g.isMvRoot(dir), true, Object.keys(extra).join(' '));
        assert.strictEqual(await g.detect(dir), null, Object.keys(extra).join(' '));
    }
    // Папка www без index.html — не MV
    const www = fresh();
    fx.makeGame(www, { extra: { 'www/readme.txt': '' } });
    assert.strictEqual(await g.isMvRoot(www), false);
});

test('вложенный Game.ini: игра в подпапке до depth, мельчайшая первой; служебные папки и www — мимо', async () => {
    const top = fresh();
    fx.makeGame(path.join(top, 'Game v1.0', 'inner'), { engine: 'xp', title: 'Deep' });
    fx.makeGame(path.join(top, 'Game v1.0'), { title: 'Shallow' });
    const info = await g.detect(top);
    assert.deepStrictEqual([info.title, info.root], ['Shallow', path.join(top, 'Game v1.0')]);
    assert.strictEqual(await g.detect(top, { depth: 0 }), null);
    const deep = fresh();
    fx.makeGame(path.join(deep, 'a', 'b', 'c'));
    assert.strictEqual(await g.detect(deep), null, 'глубже depth=2 не ищем');
    assert.strictEqual((await g.detect(deep, { depth: 3 })).root, path.join(deep, 'a', 'b', 'c'));
    const hidden = fresh();
    fx.makeGame(path.join(hidden, '__MACOSX'));
    fx.makeGame(path.join(hidden, '.git'));
    fx.makeGame(path.join(hidden, 'www'));
    assert.strictEqual(await g.detect(hidden), null);
    assert.strictEqual(await g.findRgssRoot(hidden), null);
    // Подпапка-ссылка не обходится: она может вести из папки игры наружу
    const linked = fresh();
    fs.mkdirSync(linked);
    fs.symlinkSync(path.join(top, 'Game v1.0'), path.join(linked, 'game'));
    assert.strictEqual(await g.detect(linked), null);
    // Сама папка игры — ссылка (папки игр бывают на другом диске): читается
    const self = path.join(tmp, `link${++n}`);
    fs.symlinkSync(path.join(top, 'Game v1.0'), self);
    assert.strictEqual((await g.detect(self)).title, 'Shallow');
});

test('findRgssRoot и pickGameRoot: кто главнее при загрузке', async () => {
    // manual/index.html рядом с RGSS-игрой → RGSS
    const withManual = fresh();
    fx.makeGame(path.join(withManual, 'Game'), { extra: { 'manual/index.html': '' } });
    assert.strictEqual(await g.findRgssRoot(withManual), path.join(withManual, 'Game'));
    assert.strictEqual(await findGameFolder(withManual), path.join(withManual, 'Game', 'manual'));
    assert.strictEqual(await g.pickGameRoot(withManual, findGameFolder), path.join(withManual, 'Game'));
    // MV на глубине 1, RGSS глубже → MV (папка www, как отдаёт findGameFolder)
    const mvFirst = fresh();
    put(path.join(mvFirst, 'Game', 'www', 'index.html'));
    fx.makeGame(path.join(mvFirst, 'Game', 'tools', 'old'));
    assert.strictEqual(await g.pickGameRoot(mvFirst, findGameFolder), path.join(mvFirst, 'Game', 'www'));
    // RGSS мельче настоящей MV → RGSS
    const rgFirst = fresh();
    fx.makeGame(path.join(rgFirst, 'Game'));
    put(path.join(rgFirst, 'Game', 'extras', 'mvdemo', 'www', 'index.html'));
    assert.strictEqual(await g.pickGameRoot(rgFirst, findGameFolder), path.join(rgFirst, 'Game'));
    // RGSS нет — как раньше; ничего нет — null
    const mvOnly = fresh();
    put(path.join(mvOnly, 'index.html'));
    assert.strictEqual(await g.pickGameRoot(mvOnly, findGameFolder), mvOnly);
    const none = fresh();
    put(path.join(none, 'readme.txt'));
    assert.strictEqual(await g.pickGameRoot(none, findGameFolder), null);
    // Папка, которая одновременно настоящая MV и RGSS, — MV (detect отвечает так же)
    const mixed = fresh();
    fx.makeGame(path.join(mixed, 'G'), { extra: { 'www/index.html': '' } });
    assert.strictEqual(await g.findRgssRoot(mixed), null);
    assert.strictEqual(await g.pickGameRoot(mixed, findGameFolder), path.join(mixed, 'G', 'www'));
    assert.strictEqual(await g.detect(path.join(mixed, 'G')), null);
    // findRgssRoot — до maxDepth = 4
    const deep = fresh();
    fx.makeGame(path.join(deep, '1', '2', '3', '4'));
    assert.strictEqual(await g.findRgssRoot(deep), path.join(deep, '1', '2', '3', '4'));
    assert.strictEqual(await g.findRgssRoot(deep, 3), null);
});

test('обложка: Titles1 у VX Ace, Titles у XP, System/Title.* у VX; самая большая подходящая (мелочь и кнопки — нет); нет — null', async () => {
    // Картинка с настоящим размером в заголовке PNG: выбор смотрит на размер (utils/titleCover.js)
    const pic = (w, h) => { const d = Buffer.alloc(8); d.writeUInt32BE(w, 0); d.writeUInt32BE(h, 4); return Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), d, Buffer.alloc(40)]); };
    const ace = fresh();
    fx.makeGame(ace, { extra: { 'Graphics/Titles1/b.png': pic(640, 480), 'Graphics/Titles1/a.png': pic(544, 416), 'Graphics/Titles1/c_button.png': pic(1280, 720), 'Graphics/Titles1/notes.txt': 'x', 'Graphics/Titles/z.png': pic(640, 480) } });
    assert.strictEqual(await g.rgssCover(ace), path.join(ace, 'Graphics', 'Titles1', 'b.png'));
    const xp = fresh();
    fx.makeGame(xp, { engine: 'xp', extra: { 'GRAPHICS/titles/Title.PNG': pic(640, 480) } });
    assert.strictEqual(await g.rgssCover(xp), path.join(xp, 'GRAPHICS', 'titles', 'Title.PNG'));
    const vx = fresh();
    fx.makeGame(vx, { engine: 'vx', extra: { 'Graphics/System/Window.png': pic(640, 480), 'Graphics/System/Title.png': pic(544, 416) } });
    assert.strictEqual(await g.rgssCover(vx), path.join(vx, 'Graphics', 'System', 'Title.png'));
    const none = fresh();
    fx.makeGame(none, { extra: { 'Graphics/System/Window.png': 'x' } });
    assert.strictEqual(await g.rgssCover(none), null);
    assert.strictEqual(await g.rgssCover(path.join(tmp, 'нет такой')), null);
});

test('сейвы: регулярки слотов и всех файлов папки сейвов', () => {
    for (const ok of ['Save1.rxdata', 'Save01.rvdata2', 'save12.rvdata', 'SAVE100.RVDATA2']) assert.ok(g.RGSS_SLOT_RE.test(ok), ok);
    for (const bad of ['Save.rvdata2', 'Save1000.rvdata2', 'Global.rvdata2', 'Save01.rpgsave', 'x/Save01.rvdata2']) assert.ok(!g.RGSS_SLOT_RE.test(bad), bad);
    for (const ok of ['Save01.rvdata2', 'Global.rvdata2', 'SaveFile1.rvdata2', 'My Save (2).rxdata']) assert.ok(g.RGSS_SAVE_FILE_RE.test(ok), ok);
    for (const bad of ['../Save01.rvdata2', 'a/b.rvdata2', 'file1.rpgsave', 'RPG File1', `${'x'.repeat(81)}.rvdata2`, 'Сейв.rvdata2']) assert.ok(!g.RGSS_SAVE_FILE_RE.test(bad), bad);
    assert.deepStrictEqual(g.RGSS_ENGINES, ['xp', 'vx', 'vxace']);
    assert.ok(!g.isRgssEngine('') && !g.isRgssEngine('renpy') && !g.isRgssEngine(undefined));
});
