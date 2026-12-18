// Файлы игры RGSS по запросу на странице (lazyFs.js): узлы MEMFS со своим read(), синхронный кусок через x-user-defined,
// повторы и ошибка только FS.ErrnoError, регистр имён, вытеснение давно не читанного, pre архива, фон и списки карт;
// ожидание для ядра сборки 3 (JSPI): node.lazyNeed — Promise вместо синхронного запроса.
// Ядра и браузера здесь нет: файловая система, XMLHttpRequest и fetch — подменённые, сервер — таблица в памяти в том же
// формате, что отдаёт rgss/lazyIndex.js
import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { createLazyGame, defaultBudget, LIMITS } from './lazyFs.js';

const require = createRequire(import.meta.url);
const fx = require('../../utils/rgssFixture.js');
const rgssArchive = require('../../utils/rgssArchive.js');

const BASE = 'http://games.test/g/SECRETKEY123/Lazy_Game/';
const CH = 1024;
const SMALL = 512;
const bytes = (n, seed) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i * 31 + seed * 7 + (i >> 8)) & 0xff; return b; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(cond, ms = 3000, what = 'условие') {
  for (const end = Date.now() + ms; Date.now() < end;) { if (cond()) return; await sleep(5); }
  assert.fail(`не дождались: ${what}`);
}

// ---- игра и сервер ----
function makeGame({ archive = null } = {}) {
  const files = [
    ['game.ini', bytes(100, 1)],
    ['Data/Scripts.rvdata2', bytes(3000, 2)],
    ['Data/Map001.rvdata2', bytes(1500, 3)],
    ['Audio/BGM/Theme.ogg', bytes(SMALL * 10 + 7, 4), SMALL],
    ['Graphics/Characters/Actor1.png', bytes(CH * 3, 5)],
    ['Graphics/Pictures/Big.png', bytes(CH * 12, 6)],
    ['Graphics/Faces/Face1.png', bytes(CH + 1, 7)],
  ];
  if (archive) files.push(['Game.rgss2a', archive, SMALL]);
  const tag = (n) => n.toString(16).padStart(12, '0');
  const index = {
    v: 'abcdef0123', engine: 'vxace', chunk: CH,
    files: files.map(([p, b, ch], n) => (ch ? [p, b.length, tag(n + 1), ch] : [p, b.length, tag(n + 1)])),
    dirs: ['Movies'], inline: { 'mkxp.json': '{"windowTitle":"Mimikin"}' }, total: 0,
    piece: '~f/{tag}/{c}/{path}', arch: null,
    // Стартовый набор: Game.ini и Scripts целиком
    boot: [[0, 0, 0], [1, 0, 2]], bootBytes: 3100,
    // Догрузка: персонаж, лицо, картинка
    warm: [[4, 0, 2], [6, 0, 1], [5, 0, 11]], warmBytes: 0,
    maps: '~maps/abcdef0123.json',
  };
  return { files, index };
}

function makeServer(game, { pre = null } = {}) {
  const srv = {
    log: [], // { how: 'sync' | 'fetch', url, bg }
    indexStatus: 200,
    indexBody: null,
    mapsPending: 0,
    maps: { v: game.index.v, partial: false, maps: {} },
    failSync: 0, // столько синхронных запросов подряд — обрыв
    syncStatus: 0,
    pieceStatus: new Map(), // «i:c» → статус ответа fetch
    bgBusy: 0, // столько фоновых — 429
  };
  const pieceOf = (url) => {
    const m = /~f\/([0-9a-f]{12})\/(\d+)\/(.+)$/.exec(url);
    if (!m) return null;
    const path = m[3].split('/').map(decodeURIComponent).join('/');
    const i = game.files.findIndex(([p]) => p === path);
    if (i < 0 || game.index.files[i][2] !== m[1]) return { status: 404 };
    const ch = game.files[i][2] || CH;
    const c = Number(m[2]);
    const b = game.files[i][1];
    if (c * ch >= b.length && !(c === 0 && !b.length)) return { status: 404 };
    return { status: 200, i, c, body: b.subarray(c * ch, Math.min(b.length, (c + 1) * ch)) };
  };
  srv.handle = (url, { sync = false, bg = false } = {}) => {
    assert.ok(url.startsWith(BASE), `адрес от страницы: ${url}`);
    const rel = url.slice(BASE.length);
    srv.log.push({ how: sync ? 'sync' : 'fetch', rel, bg });
    if (rel === 'mimikin-abc.idx') {
      if (srv.indexStatus !== 200) return { status: srv.indexStatus, json: srv.indexBody };
      return { status: 200, json: srv.indexBody || game.index };
    }
    if (rel.startsWith('~pre/')) return pre ? { status: 200, body: pre } : { status: 404 };
    if (rel === game.index.maps) {
      if (srv.mapsPending > 0) { srv.mapsPending--; return { status: 202, json: { pending: true } }; }
      return { status: 200, json: srv.maps };
    }
    const p = pieceOf(rel);
    if (!p) return { status: 404 };
    if (sync && srv.failSync > 0) { srv.failSync--; return srv.syncStatus ? { status: srv.syncStatus } : { throws: true }; }
    if (!sync && bg && srv.bgBusy > 0) { srv.bgBusy--; return { status: 429, headers: { 'retry-after': '0.05' } }; }
    const st = srv.pieceStatus.get(`${p.i}:${p.c}`);
    if (st && !sync) return { status: st };
    return p;
  };
  // x-user-defined: байты 0x80–0xFF приходят знаками U+F780–U+F7FF — как в браузере
  srv.XMLHttpRequest = class {
    open(method, url, async) { assert.strictEqual(method, 'GET'); assert.strictEqual(async, false, 'промах — синхронный'); this.url = url; }
    overrideMimeType(t) { this.mime = t; }
    send() {
      assert.strictEqual(this.mime, 'text/plain; charset=x-user-defined');
      const r = srv.handle(this.url, { sync: true });
      if (r.throws) throw Object.assign(new Error('NetworkError'), { name: 'NetworkError' });
      this.status = r.status;
      this.responseText = r.body ? Array.from(r.body, (b) => String.fromCharCode(b < 0x80 ? b : 0xf700 + b)).join('') : '';
    }
  };
  srv.fetch = async (url, init = {}) => {
    const r = srv.handle(url, { bg: init.headers?.['X-Mimikin-Bg'] === '1' });
    if (r.throws) throw new TypeError('Failed to fetch');
    const body = r.json !== undefined && r.json !== null ? new TextEncoder().encode(JSON.stringify(r.json)) : r.body || new Uint8Array(0);
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      headers: { get: (h) => r.headers?.[h.toLowerCase()] ?? null },
      arrayBuffer: async () => body.slice().buffer,
      json: async () => JSON.parse(new TextDecoder().decode(body)),
    };
  };
  return srv;
}

// ---- файловая система ядра: только то, что трогает lazyFs (как MEMFS) ----
class ErrnoError { constructor(errno) { this.name = 'ErrnoError'; this.errno = errno; } }
function fakeFS() {
  const memNode = {
    getattr: (n) => ({ size: n.usedBytes, mtime: n.mtime }),
    setattr: (n, a) => { if (a.mtime != null) n.mtime = a.mtime; if (a.size !== undefined) { n.usedBytes = a.size; n.contents = null; } },
  };
  const memStream = {
    llseek: (s, off, whence) => (whence === 2 ? s.node.usedBytes + off : off),
    read: () => { throw new Error('MEMFS read на узле игры'); },
  };
  const fsys = {
    ErrnoError, dirs: new Set(), written: new Map(), nodes: new Map(),
    mkdirTree(p) { fsys.dirs.add(p); },
    writeFile(p, data) { fsys.written.set(p, data); },
    createFile(parent, name) {
      const node = { name, node_ops: memNode, stream_ops: memStream, usedBytes: 0, contents: null };
      fsys.nodes.set(`${parent}/${name}`, node);
      return node;
    },
  };
  return fsys;
}

// Чтение, как у libc (fread дочитывает сам): короткие чтения подряд до конца
function readAll(node, pos, len, buf = new Uint8Array(len)) {
  let got = 0;
  while (got < len) {
    const n = node.stream_ops.read({ node }, buf, got, len - got, pos + got);
    if (!n) break;
    got += n;
  }
  return buf.subarray(0, got);
}

async function ready(over = {}, opts = {}) {
  const game = opts.game || makeGame();
  const srv = makeServer(game, opts);
  const trouble = [];
  const lz = createLazyGame({
    index: 'mimikin-abc.idx', base: BASE, budget: over.budget || 64 * 1024 * 1024, fetch: opts.wrap ? opts.wrap(srv.fetch) : srv.fetch,
    XMLHttpRequest: opts.xhr ? opts.xhr(srv.XMLHttpRequest) : srv.XMLHttpRequest,
    onTrouble: (x) => trouble.push(x), visible: opts.visible, now: opts.now, limits: { bootSlack: 0, quietAfterMissMs: 0, ...over },
    onWait: opts.onWait, online: opts.online,
  });
  const fsys = fakeFS();
  return { game, srv, lz, fsys, trouble };
}
const nodeOf = (fsys, p) => fsys.nodes.get(`/content/game/${p}`);
const syncs = (srv) => srv.log.filter((x) => x.how === 'sync');

test('lazyFs: оглавление и стартовый набор до старта, дерево игры — узлы своего размера, mkxp.json текстом, Game.ini без учёта регистра', async () => {
  const { srv, lz, fsys, game } = await ready();
  const prog = [];
  await lz.prepare((phase, a, b) => prog.push([phase, a, b]));
  assert.deepStrictEqual(prog[0], ['game', 0, 3100], 'прогресс — по стартовому набору, а не по всей игре');
  assert.deepStrictEqual(prog.at(-1).slice(0, 3), ['game', 3100, 3100]);
  const fetched = srv.log.filter((x) => x.rel.startsWith('~f/')).map((x) => x.rel);
  assert.strictEqual(fetched.length, 4, 'Game.ini и три куска Scripts');
  assert.ok(srv.log.every((x) => x.how === 'fetch' && !x.bg), 'до старта — асинхронно и не фоном');
  // Путь — по частям через encodeURIComponent; метка и номер куска на месте
  assert.ok(fetched.includes(`~f/${game.index.files[1][2]}/2/Data/Scripts.rvdata2`), fetched.join(' '));

  const main = lz.mount(fsys, '/content/game');
  assert.strictEqual(main, '/content/game/game.ini', 'Game.ini найден без учёта регистра, путь — как в оглавлении');
  assert.strictEqual(fsys.written.get('/content/game/mkxp.json'), '{"windowTitle":"Mimikin"}');
  assert.ok(fsys.dirs.has('/content/game/Movies'), 'пустая папка из оглавления');
  // Папки игры для папки сейвов (шапка rgss-player.js): у файлов — их папки, пустые — из оглавления
  assert.deepStrictEqual(lz.dirs().sort(), ['Audio/BGM', 'Data', 'Graphics/Characters', 'Graphics/Faces', 'Graphics/Pictures', 'Movies']);
  assert.ok(fsys.dirs.has('/content/game/Graphics/Characters'));
  const n = nodeOf(fsys, 'Audio/BGM/Theme.ogg');
  assert.strictEqual(n.usedBytes, SMALL * 10 + 7, 'размер — из оглавления (его читают stat и llseek)');
  assert.strictEqual(n.node_ops.getattr(n).size, SMALL * 10 + 7);
  assert.strictEqual(n.stream_ops.llseek({ node: n }, 0, 2), SMALL * 10 + 7);
  // Стартовый набор — из памяти, без синхронных запросов
  assert.deepStrictEqual(readAll(nodeOf(fsys, 'Data/Scripts.rvdata2'), 0, 3000), game.files[1][1]);
  assert.strictEqual(syncs(srv).length, 0);
  assert.ok(lz.active);
});

test('lazyFs: промах — один кусок синхронно (x-user-defined, все 256 значений байта), чтение обрывается на конце куска, следующие — асинхронно раньше синхронного', async () => {
  const { srv, lz, fsys, game } = await ready();
  await lz.prepare();
  lz.mount(fsys, '/content/game');
  const node = nodeOf(fsys, 'Graphics/Pictures/Big.png');
  srv.log.length = 0;
  const buf = new Uint8Array(4000);
  const n = node.stream_ops.read({ node }, buf, 0, 4000, 100);
  assert.strictEqual(n, CH - 100, 'короткое чтение — до конца куска: libc дочитает');
  assert.deepStrictEqual(buf.subarray(0, n), game.files[5][1].subarray(100, CH));
  const first = srv.log.findIndex((x) => x.how === 'sync');
  assert.strictEqual(srv.log.filter((x) => x.how === 'sync').length, 1, 'синхронно — один кусок');
  const ahead = srv.log.slice(0, first).filter((x) => x.how === 'fetch').map((x) => x.rel.split('/')[2]);
  assert.deepStrictEqual(ahead, ['1', '2', '3', '4'], 'чтение на 4000 байт (до куска 4) — следующие куски асинхронно и раньше синхронного запроса');
  // Байты 0x80–0xFF приходят знаками U+F780–U+F7FF — разбор берёт младший байт
  const all = new Uint8Array(256).map((_, i) => i);
  game.files[5][1].set(all, 5 * CH);
  assert.deepStrictEqual(readAll(node, 5 * CH, 256), all);
  // Куски 1–4 и после чтения куска 5 — 6–8
  await until(() => lz.stats().aheadBytes >= 7 * CH, 2000, 'упреждение');
  const before = syncs(srv).length;
  assert.deepStrictEqual(readAll(node, CH, 3 * CH), game.files[5][1].subarray(CH, 4 * CH));
  assert.strictEqual(syncs(srv).length, before, 'упреждённые куски — из памяти');
});

test('lazyFs: связь пропала — 2 повтора, потом только FS.ErrnoError (EIO) и onTrouble с именем файла, без адреса и ключа; 404 — без повторов', async () => {
  const { srv, lz, fsys, trouble } = await ready({ ahead: 0, aheadMax: 0 });
  await lz.prepare();
  lz.mount(fsys, '/content/game');
  const node = nodeOf(fsys, 'Graphics/Characters/Actor1.png');
  // Два обрыва подряд — третья попытка приносит кусок
  srv.failSync = 2;
  assert.strictEqual(readAll(node, 0, 10).length, 10);
  assert.strictEqual(syncs(srv).length, 3);
  assert.strictEqual(trouble.length, 0);
  // Три обрыва — EIO
  srv.failSync = 3;
  srv.log.length = 0;
  assert.throws(() => node.stream_ops.read({ node }, new Uint8Array(10), 0, 10, CH), (e) => e instanceof ErrnoError && e.name === 'ErrnoError' && e.errno === 29);
  assert.strictEqual(syncs(srv).length, 3, 'первая попытка и 2 повтора');
  assert.deepStrictEqual(trouble, [{ path: 'Graphics/Characters/Actor1.png', status: 0, kind: 'network' }]);
  assert.doesNotMatch(JSON.stringify(trouble) + lz.line(), /SECRETKEY|http:/, 'ни ключа, ни адреса');
  assert.deepStrictEqual(lz.failure, trouble[0]);
  // 503 от прокси — тоже связь
  srv.failSync = 3;
  srv.syncStatus = 503;
  assert.throws(() => node.stream_ops.read({ node }, new Uint8Array(10), 0, 10, 2 * CH), ErrnoError);
  // Метка устарела (файл на сервере изменился) — 404 сразу, без повторов
  srv.failSync = 0;
  srv.syncStatus = 0;
  srv.log.length = 0;
  game404(srv, lz);
  assert.throws(() => readAll(nodeOf(fsys, 'Graphics/Faces/Face1.png'), 0, 10), (e) => e.errno === 29);
  assert.strictEqual(syncs(srv).length, 1);
  assert.strictEqual(trouble.at(-1).kind, 'changed');
});
// Подменить метку файла на сервере: страница просит старую — 404
function game404(srv) {
  const handle = srv.handle;
  srv.handle = (url, o) => (url.includes('/Graphics/Faces/') ? (srv.log.push({ how: o?.sync ? 'sync' : 'fetch', rel: url }), { status: 404 }) : handle(url, o));
}

test('lazyFs: read() не выпускает в ядро ничего, кроме FS.ErrnoError; запись, mmap и смена размера — ошибка, время можно', async () => {
  const { srv, lz, fsys } = await ready();
  await lz.prepare();
  lz.mount(fsys, '/content/game');
  const node = nodeOf(fsys, 'Data/Scripts.rvdata2');
  // Не тот буфер (сбой внутри read) — EIO, а не TypeError
  assert.throws(() => node.stream_ops.read({ node }, { buffer: {}, byteOffset: 0 }, 0, 10, 0), (e) => e.name === 'ErrnoError' && e.errno === 29);
  // Кусок не того размера — как обрыв: повторы, потом EIO
  const handle = srv.handle;
  srv.handle = (url, o) => { const r = handle(url, o); return o?.sync && r.body ? { ...r, body: r.body.subarray(1) } : r; };
  assert.throws(() => readAll(nodeOf(fsys, 'Graphics/Faces/Face1.png'), 0, 10), (e) => e.name === 'ErrnoError');
  assert.throws(() => node.stream_ops.write({ node }, new Uint8Array(1), 0, 1, 0), (e) => e.errno === 63);
  assert.throws(() => node.stream_ops.mmap({ node }), (e) => e.errno === 43);
  assert.throws(() => node.node_ops.setattr(node, { size: 0 }), (e) => e.errno === 63, 'O_TRUNC не обнуляет файл игры');
  node.node_ops.setattr(node, { mtime: 5 });
  assert.strictEqual(node.mtime, 5);
  assert.strictEqual(node.usedBytes, 3000);
});

test('lazyFs: память под куски — с потолком, вытесняется давно не читанное', async () => {
  const { srv, lz, fsys } = await ready({ ahead: 0, aheadMax: 0, budget: 3 * CH });
  await lz.prepare();
  lz.mount(fsys, '/content/game');
  const node = nodeOf(fsys, 'Graphics/Pictures/Big.png');
  srv.log.length = 0;
  const at = (c) => readAll(node, c * CH, 8);
  for (const c of [0, 1, 2]) at(c);
  assert.strictEqual(syncs(srv).length, 3);
  at(0); // кусок 0 прочитан снова — свежий
  at(3); // места на 3 куска: вытесняется давно не читанный — 1, а не 0
  assert.strictEqual(syncs(srv).length, 4);
  at(0);
  assert.strictEqual(syncs(srv).length, 4, 'кусок 0 остался в памяти');
  at(1);
  assert.strictEqual(syncs(srv).length, 5, 'кусок 1 вытеснен — снова с сервера');
  const s = lz.stats();
  assert.ok(s.held <= 3 * CH && s.evicted >= 2, JSON.stringify(s));
});

test('lazyFs: оглавление недоступно — отказ fallback (страница берёт пакет); 413 — причина и числа; 429 — «HTTP 429» для повтора; нигде нет адреса', async () => {
  const cases = [
    [404, null, (e) => e.fallback === true],
    [500, null, (e) => e.fallback === true],
    [200, { files: 'нет' }, (e) => e.fallback === true],
    [200, { ...makeGame().index, files: [['../../saves/x', 1, '000000000001']] }, (e) => e.fallback === true],
    [200, { ...makeGame().index, files: [['A.png', 1, '000000000001'], ['a.png', 1, '000000000002']] }, (e) => e.fallback === true],
    [413, { error: 'Игра больше 8192 МБ', reason: 'rgss-too-big', params: { size: 9000, limit: 8192 } }, (e) => !e.fallback && e.reason === 'rgss-too-big' && e.params.size === 9000 && e.params.limit === 8192],
    [429, null, (e) => !e.fallback && /HTTP 429\b/.test(e.message)],
  ];
  for (const [status, body, ok] of cases) {
    const { srv, lz } = await ready();
    srv.indexStatus = status;
    srv.indexBody = body;
    const e = await lz.prepare().then(() => null, (x) => x);
    assert.ok(e && ok(e), `${status} ${JSON.stringify(body)?.slice(0, 60)}: ${e && e.message}`);
    assert.doesNotMatch(e.message, /SECRETKEY|http:|Lazy_Game/, 'в тексте ошибки нет адреса');
  }
  // Сеть упала совсем — тоже пакет
  const { srv, lz } = await ready();
  srv.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const lz2 = createLazyGame({ index: 'mimikin-abc.idx', base: BASE, fetch: srv.fetch, XMLHttpRequest: srv.XMLHttpRequest });
  assert.strictEqual((await lz2.prepare().catch((e) => e)).fallback, true);
  assert.deepStrictEqual((await lz2.prepare().catch((e) => e)).lost, { path: 'mimikin.idx', status: 0, kind: 'network' });
  // Кусок стартового набора не приходит (2 повтора) — тоже пакет; какой файл не дошёл — в lost (пакет не поможет — страница
  // скажет его человеку, а не «игра больше 500 МБ»)
  const r = await ready();
  r.srv.pieceStatus.set('1:1', 500);
  const boot = await r.lz.prepare().catch((e) => e);
  assert.strictEqual(boot.fallback, true);
  assert.deepStrictEqual(boot.lost, { path: 'Data/Scripts.rvdata2', status: 500, kind: 'network' });
  // 404 — метка не та: игра на сервере изменилась после оглавления. Пакет не нужен, нужен новый запуск
  const g = await ready();
  g.srv.pieceStatus.set('1:2', 404);
  const gone = await g.lz.prepare().catch((e) => e);
  assert.ok(!gone.fallback, 'без пакета');
  assert.deepStrictEqual(gone.lost, { path: 'Data/Scripts.rvdata2', status: 404, kind: 'changed' });
  assert.doesNotMatch(boot.message + gone.message, /SECRETKEY|http:|Lazy_Game/);
  assert.strictEqual(g.lz.failure, null, 'сбой до старта — не сбой игры: странице его несёт отказ');
  lz.stop();
});

test('lazyFs: архив XP/VX — заголовки из pre без сети (ядро проходит весь архив), чтение обрывается на конце диапазона, данные — кусками', async () => {
  const entries = {
    'Data/Scripts.rvdata': bytes(700, 11),
    'Graphics/Pictures/Pad.png': bytes(SMALL * 6, 12),
    'Data/Map001.rvdata': bytes(300, 13),
    'Graphics/Characters/Hero.png': bytes(900, 14),
  };
  const archive = new Uint8Array(fx.rgssArchive(1, entries));
  // pre — как его строит сервер (lazyIndex.preOf): «MKPR», версия, N, диапазоны, байты
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lazyfs-'));
  let idx;
  try {
    fs.writeFileSync(path.join(dir, 'Game.rgss2a'), archive);
    idx = await rgssArchive.readIndex(path.join(dir, 'Game.rgss2a'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const head = Buffer.alloc(12 + 12 * idx.pre.length);
  head.write('MKPR', 0, 'latin1');
  head.writeUInt32LE(1, 4);
  head.writeUInt32LE(idx.pre.length, 8);
  idx.pre.forEach(([off, len], k) => { head.writeUInt32LE(off, 12 + 12 * k); head.writeUInt32LE(0, 16 + 12 * k); head.writeUInt32LE(len, 20 + 12 * k); });
  const pre = new Uint8Array(Buffer.concat([head, idx.preData]));

  const game = makeGame({ archive });
  const ai = game.files.length - 1;
  game.index.arch = { i: ai, ver: 1, count: 4, partial: false, pre: `~pre/${game.index.files[ai][2]}`, preRanges: idx.pre.length, preBytes: idx.preData.length, dirs: ['Data', 'Graphics/Pictures', 'Graphics/Characters', '/etc', '../up'] };
  const { srv, lz, fsys } = await ready({}, { game, pre });
  await lz.prepare();
  assert.ok(srv.log.some((x) => x.rel.startsWith('~pre/')), 'pre — до старта');
  lz.mount(fsys, '/content/game');
  // Папки внутри архива — тоже для папки сейвов; путь от корня, без выхода наверх
  assert.ok(['Data', 'Graphics/Pictures', 'Graphics/Characters'].every((d) => lz.dirs().includes(d)), lz.dirs().join(' '));
  assert.ok(!lz.dirs().some((d) => d.startsWith('/') || d.includes('..')), lz.dirs().join(' '));
  const node = nodeOf(fsys, 'Game.rgss2a');
  srv.log.length = 0;
  // Обход ядра (rgssad.cpp): заголовок 8 байт, потом у каждой записи длина имени, имя, размер — и прыжок через данные.
  // Читает через буфер stdio (1 КБ): просит больше, чем нужно, и получает до конца диапазона
  const next = (m) => (Math.imul(m, 7) + 3) >>> 0;
  const rd = (pos, len) => { const b = new Uint8Array(1024); const n = node.stream_ops.read({ node }, b, 0, Math.max(len, 1024), pos); assert.ok(n >= len, `чтение ${pos}+${len}: ${n}`); return b.subarray(0, len); };
  const u32 = (pos) => new DataView(rd(pos, 4).buffer).getUint32(0, true);
  assert.strictEqual(String.fromCharCode(...rd(0, 6)), 'RGSSAD');
  const names = [];
  let magic = 0xDEADCAFE;
  for (let pos = 8; pos + 4 <= archive.length;) {
    const len = (u32(pos) ^ magic) >>> 0;
    magic = next(magic);
    const raw = rd(pos + 4, len);
    let name = '';
    for (let k = 0; k < len; k++) { name += String.fromCharCode(raw[k] ^ (magic & 0xff)); magic = next(magic); }
    const size = (u32(pos + 4 + len) ^ magic) >>> 0;
    magic = next(magic);
    names.push(name.replace(/\\/g, '/'));
    pos += 8 + len + size;
  }
  assert.deepStrictEqual(names, Object.keys(entries));
  assert.strictEqual(srv.log.length, 0, 'весь обход — из pre, ни одного запроса');
  assert.ok(lz.stats().preHits > 0);
  // Чтение в диапазоне pre обрывается на его конце: дальше — данные записи, их берут кусками архива
  const first = idx.pre[0];
  const n = node.stream_ops.read({ node }, new Uint8Array(4096), 0, 4096, first[0] + first[1] - 3);
  assert.strictEqual(n, 3);
  const e = idx.entries.find((x) => x.name === 'Data/Map001.rvdata');
  assert.deepStrictEqual(readAll(node, e.off, e.size), archive.subarray(e.off, e.off + e.size));
  assert.ok(syncs(srv).length >= 1 && syncs(srv).every((x) => x.rel.includes('/Game.rgss2a')));
});

test('lazyFs: фон после первой картинки — в кэш браузера (не в память), с пометкой, по 2 сразу, с пределом; 429 — ждать; молчит, пока вкладка скрыта', async () => {
  let shown = false;
  let bgNow = 0;
  let bgPeak = 0;
  // Фоновые запросы длятся 5 мс: так видно, сколько их идёт сразу
  const wrap = (f) => async (url, init) => {
    const bg = init?.headers?.['X-Mimikin-Bg'] === '1';
    if (bg) { bgNow++; bgPeak = Math.max(bgPeak, bgNow); }
    try { await sleep(5); return await f(url, init); } finally { if (bg) bgNow--; }
  };
  const { srv, lz, fsys } = await ready({ warmMax: 6 * CH, hiddenCheckMs: 10, mapsWaitMs: 10 }, { visible: () => shown, wrap });
  await lz.prepare();
  lz.mount(fsys, '/content/game');
  srv.bgBusy = 1;
  const held = lz.stats().held;
  srv.log.length = 0;
  lz.startBackground();
  await sleep(80);
  assert.strictEqual(srv.log.filter((x) => x.bg).length, 0, 'вкладка скрыта — фона нет');
  shown = true;
  lz.startBackground(); // повторный вызов ничего не ломает
  await until(() => lz.stats().warmBytes >= 6 * CH, 3000, 'догрузка до предела');
  await sleep(50);
  const bg = srv.log.filter((x) => x.bg);
  assert.ok(bg.every((x) => x.rel.startsWith('~f/')), 'фоном — только куски');
  assert.ok(lz.stats().warmBytes <= 6 * CH + 2 * CH, `предел догрузки: ${lz.stats().warmBytes}`);
  assert.ok(bgPeak <= LIMITS.bgParallel, `фоновых сразу ${bgPeak}`);
  assert.strictEqual(lz.stats().held, held, 'догрузка — в кэш браузера, память не растёт');
  // 429 был — кусок не потерян: персонаж (первый в оглавлении догрузки) весь
  for (const c of [0, 1, 2]) assert.ok(bg.some((x) => x.status !== 429 && x.rel.endsWith(`/${c}/Graphics/Characters/Actor1.png`)), `кусок ${c}`);
  assert.strictEqual(bg.filter((x) => x.rel.endsWith('/0/Graphics/Characters/Actor1.png')).length, 2, 'кусок после 429 — ещё раз');
  // Догрузка не трогает синхронный путь
  assert.strictEqual(syncs(srv).length, 0);
  lz.stop();
});

test('lazyFs: списки карт — пока сервер строит, ждать; ядро читает карту — её куски в память, соседние карты — фоном', async () => {
  // Без догрузки по оглавлению: фоном здесь идут только соседние карты
  const g = makeGame();
  g.index.warm = [];
  const { srv, lz, fsys, game } = await ready({ mapsWaitMs: 10 }, { game: g });
  srv.mapsPending = 2;
  srv.maps = {
    v: game.index.v, partial: false,
    maps: {
      1: { src: [2, 0, 1500], p: [[4, 0, 2], [6, 0, 1]], n: [2] },
      2: { src: [5, 0, CH * 2], p: [[3, 0, 1]], n: [] },
    },
  };
  await lz.prepare();
  lz.mount(fsys, '/content/game');
  lz.startBackground();
  await until(() => lz.stats().maps === 'ready', 3000, 'списки карт');
  assert.strictEqual(srv.log.filter((x) => x.rel === game.index.maps).length, 3, '202, 202, 200');
  srv.log.length = 0;
  readAll(nodeOf(fsys, 'Data/Map001.rvdata2'), 0, 1500);
  await until(() => lz.stats().mapBytes >= 3 * CH + CH + 1, 3000, 'куски карты');
  const mem = srv.log.filter((x) => x.how === 'fetch' && !x.bg).map((x) => x.rel);
  assert.ok(mem.some((r) => r.includes('/Graphics/Characters/Actor1.png')) && mem.some((r) => r.includes('/Graphics/Faces/Face1.png')), mem.join(' '));
  // Персонаж карты — уже в памяти: чтение без синхронного запроса
  const before = syncs(srv).length;
  readAll(nodeOf(fsys, 'Graphics/Characters/Actor1.png'), 0, 3 * CH);
  assert.strictEqual(syncs(srv).length, before);
  // Соседняя карта 2 и её музыка — фоном
  await until(() => srv.log.some((x) => x.bg && x.rel.includes('/Audio/BGM/Theme.ogg')), 3000, 'соседняя карта фоном');
  assert.ok(srv.log.some((x) => x.bg && x.rel.includes('/Graphics/Pictures/Big.png')), 'файл соседней карты — фоном');
  lz.stop();
});

test('lazyFs: связь пропала — повторы только у первого промаха; следующие — по одной попытке, пока кусок не придёт', async () => {
  const { srv, lz, fsys } = await ready({ ahead: 0, aheadMax: 0 });
  await lz.prepare();
  lz.mount(fsys, '/content/game');
  srv.failSync = 100;
  assert.throws(() => readAll(nodeOf(fsys, 'Graphics/Characters/Actor1.png'), 0, 10), ErrnoError);
  assert.strictEqual(syncs(srv).length, 3, 'первый — с двумя повторами');
  // Игра поймала ошибку и читает дальше: каждый следующий промах — одна попытка (WebKit ждёт 10 с на каждую, Chromium — дольше)
  for (const p of ['Graphics/Faces/Face1.png', 'Graphics/Pictures/Big.png']) {
    srv.log.length = 0;
    assert.throws(() => readAll(nodeOf(fsys, p), 0, 10), ErrnoError);
    assert.strictEqual(syncs(srv).length, 1, p);
  }
  // Связь вернулась: кусок пришёл с одной попытки — дальше снова с повторами
  srv.failSync = 0;
  assert.strictEqual(readAll(nodeOf(fsys, 'Graphics/Faces/Face1.png'), 0, 10).length, 10);
  srv.failSync = 2;
  srv.log.length = 0;
  assert.strictEqual(readAll(nodeOf(fsys, 'Graphics/Pictures/Big.png'), 0, 10).length, 10);
  assert.strictEqual(syncs(srv).length, 3);
  lz.stop();
});

test('lazyFs: сбой куска — причина падения, только если он свежий (игра могла поймать ошибку и идти дальше)', async () => {
  let t = 1000;
  const { srv, lz, fsys } = await ready({ ahead: 0, aheadMax: 0 }, { now: () => t });
  await lz.prepare();
  lz.mount(fsys, '/content/game');
  assert.strictEqual(lz.failedWithin(10e3), null);
  srv.failSync = 3;
  assert.throws(() => readAll(nodeOf(fsys, 'Graphics/Faces/Face1.png'), 0, 10), ErrnoError);
  t += 3000;
  assert.deepStrictEqual(lz.failedWithin(10e3), { path: 'Graphics/Faces/Face1.png', status: 0, kind: 'network' });
  t += 60e3;
  assert.strictEqual(lz.failedWithin(10e3), null, 'через минуту падение — уже не из-за куска');
  lz.stop();
});

test('lazyFs: синхронный промах не стоит в очереди — асинхронных сразу не больше asyncMax, карта приходит раньше своих картинок', async () => {
  let inFlight = 0;
  let peak = 0;
  let srvRef = null;
  // Каждый асинхронный запрос длится 15 мс: так видно, сколько их идёт сразу (у браузера 6 соединений на адрес)
  const wrap = (f) => async (url, init) => {
    srvRef.log.push({ how: 'fetch-start', rel: url.slice(BASE.length), bg: init?.headers?.['X-Mimikin-Bg'] === '1' });
    inFlight++;
    peak = Math.max(peak, inFlight);
    try { await sleep(15); return await f(url, init); } finally { inFlight--; }
  };
  const g = makeGame();
  // Догрузка — длинная: вся большая картинка и персонаж
  g.index.warm = [[5, 0, 11], [4, 0, 2]];
  const { srv, lz, fsys } = await ready({ mapsWaitMs: 10, warmMax: 1e9 }, { game: g, wrap });
  srvRef = srv;
  srv.maps = { v: g.index.v, partial: false, maps: { 1: { src: [2, 0, 1500], p: [[4, 0, 2], [6, 0, 1], [3, 0, 10]], n: [] } } };
  await lz.prepare();
  lz.mount(fsys, '/content/game');
  lz.startBackground();
  await until(() => lz.stats().maps === 'ready', 3000, 'списки карт');
  peak = 0;
  srv.log.length = 0;
  // Ядро читает карту: её синхронный кусок — первым, картинки и звук карты — после
  readAll(nodeOf(fsys, 'Data/Map001.rvdata2'), 0, 1500);
  const first = srv.log.findIndex((x) => x.how === 'sync');
  assert.ok(first >= 0);
  const early = srv.log.slice(0, first).filter((x) => !x.bg && !x.rel.includes('/Map001'));
  assert.deepStrictEqual(early, [], 'до синхронного куска карты — ни одного файла из её списка');
  assert.ok(srv.log.slice(first).some((x) => x.how === 'fetch-start' && x.rel.includes('/Characters/Actor1.png')), 'список карты — после');
  // И промах большой картинки с упреждением — всё вместе не больше asyncMax
  readAll(nodeOf(fsys, 'Graphics/Pictures/Big.png'), 0, 10);
  await until(() => lz.stats().mapBytes >= 3 * CH && lz.stats().warmBytes > 0 && lz.stats().aheadBytes > 0, 3000, 'карта, фон и упреждение');
  await sleep(50);
  assert.ok(peak <= LIMITS.asyncMax && peak >= 3, `асинхронных сразу: ${peak}`);
  lz.stop();
});

test('lazyFs: медленная связь — упреждение после синхронного куска, по одному, идущий фон обрывается и возвращается в очередь', async () => {
  let t = 0;
  let srvRef = null;
  let bgFree = false;
  const held = [];
  const aborted = [];
  let fgNow = 0;
  let fgPeak = 0;
  // Фоновый запрос висит, пока его не оборвут или не отпустят; остальные идут 5 мс
  const wrap = (f) => async (url, init) => {
    const bg = init?.headers?.['X-Mimikin-Bg'] === '1';
    srvRef.log.push({ how: 'fetch-start', rel: url.slice(BASE.length), bg });
    if (bg && !bgFree) {
      await new Promise((resolve, reject) => {
        held.push(resolve);
        init.signal.addEventListener('abort', () => { aborted.push(url); reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); }, { once: true });
      });
    }
    if (!bg) { fgNow++; fgPeak = Math.max(fgPeak, fgNow); }
    try { await sleep(5); return await f(url, init); } finally { if (!bg) fgNow--; }
  };
  const g = makeGame();
  g.index.warm = [[4, 0, 2]];
  // Синхронный кусок «идёт» 2 с по часам страницы
  const xhr = (X) => class extends X { send() { t += 2000; super.send(); } };
  const { srv, lz, fsys } = await ready({ slowMissMs: 1500 }, { game: g, wrap, xhr, now: () => t });
  srvRef = srv;
  await lz.prepare();
  lz.mount(fsys, '/content/game');
  lz.startBackground();
  await until(() => held.length >= 1, 3000, 'фон пошёл');
  const node = nodeOf(fsys, 'Graphics/Pictures/Big.png');
  // Первый промах: связь ещё «быстрая» — упреждение раньше синхронного. Он шёл 2 с — связь медленная
  srv.log.length = 0;
  readAll(node, 0, 10);
  const s1 = srv.log.findIndex((x) => x.how === 'sync');
  assert.ok(srv.log.slice(0, s1).some((x) => x.how === 'fetch-start' && !x.bg), 'упреждение раньше');
  assert.strictEqual(aborted.length, 0, 'быстрая связь — фон не трогаем');
  await until(() => lz.stats().aheadBytes >= 3 * CH && fgNow === 0, 3000, 'упреждение первого промаха');
  // Второй: фон оборван, до синхронного — ни одного запроса, упреждение — после и по одному
  fgPeak = 0;
  srv.log.length = 0;
  readAll(node, 6 * CH, 10);
  assert.ok(aborted.length >= 1, 'идущий фон оборван');
  const s2 = srv.log.findIndex((x) => x.how === 'sync');
  assert.deepStrictEqual(srv.log.slice(0, s2).filter((x) => x.how === 'fetch-start'), [], 'до синхронного — ничего');
  await until(() => lz.stats().aheadBytes >= 6 * CH, 3000, 'упреждение второго промаха');
  assert.strictEqual(fgPeak, 1, 'на медленной связи — по одному');
  // Оборванный кусок фона — снова в очереди: отпустили — он приходит
  bgFree = true;
  held.splice(0).forEach((r) => r());
  await until(() => lz.stats().warmBytes >= 3 * CH, 3000, 'фон после обрыва');
  lz.stop();
});

test('lazyFs: память по устройству — iPhone, iPad (и в виде Mac) и мало памяти — меньше', () => {
  assert.strictEqual(defaultBudget({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X)' }), LIMITS.budgetPhone);
  assert.strictEqual(defaultBudget({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 }), LIMITS.budgetPhone);
  assert.strictEqual(defaultBudget({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', deviceMemory: 4 }), LIMITS.budgetPhone);
  assert.strictEqual(defaultBudget({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', deviceMemory: 16 }), LIMITS.budgetDesktop);
  assert.strictEqual(defaultBudget({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 }), LIMITS.budgetDesktop);
});

// ---- ядро сборки 3 (JSPI): перед чтением оно спрашивает узел (node.lazyNeed), промах ждёт Promise, а не синхронный XHR ----
test('lazyFs (JSPI): байты есть — null; промах — Promise на все куски чтения сразу, без синхронных запросов; потом чтение из памяти', async () => {
  const { srv, lz, fsys, game } = await ready({ ahead: 0, aheadMax: 0 });
  await lz.prepare();
  lz.mount(fsys, '/content/game');
  const ini = nodeOf(fsys, 'game.ini');
  const big = nodeOf(fsys, 'Graphics/Pictures/Big.png');
  assert.strictEqual(typeof big.lazyNeed, 'function', 'крючок для ядра JSPI стоит на каждом узле игры');
  assert.strictEqual(ini.lazyNeed(0, 100), null, 'стартовый набор — в памяти');
  assert.strictEqual(big.lazyNeed(CH * 12, 10), null, 'за концом файла читать нечего');
  srv.log.length = 0;
  // Чтение 4000 байт с 100 — куски 0–4: все сразу, одна остановка ядра вместо пяти
  const wait = big.lazyNeed(100, 4000);
  assert.ok(wait && typeof wait.then === 'function');
  assert.deepStrictEqual(srv.log.map((x) => `${x.how}:${x.rel.split('/')[2]}`), ['fetch:0', 'fetch:1', 'fetch:2', 'fetch:3', 'fetch:4']);
  await wait;
  assert.strictEqual(big.lazyNeed(100, 4000), null, 'пришло — читать можно');
  assert.deepStrictEqual(readAll(big, 100, 4000), game.files[5][1].subarray(100, 4100));
  assert.strictEqual(syncs(srv).length, 0, 'ни одного синхронного запроса');
  // Длинное чтение — не больше waitSpan байт за одну остановку
  const { lz: lz2, fsys: fs2, srv: srv2 } = await ready({ ahead: 0, aheadMax: 0, waitSpan: 2 * CH });
  await lz2.prepare();
  lz2.mount(fs2, '/content/game');
  srv2.log.length = 0;
  await nodeOf(fs2, 'Graphics/Pictures/Big.png').lazyNeed(0, CH * 12);
  assert.strictEqual(srv2.log.filter((x) => x.rel.startsWith('~f/')).length, 2);
  assert.match(lz.line(), /waits 1 \(/, 'ожидания — в строке журнала');
  lz.stop();
  lz2.stop();
});

test('lazyFs (JSPI): кусок не идёт — повторы с паузой, «Жду файл» странице после waitShowMs, потом отказ (EIO у ядра) и onTrouble; 404 — сразу', async () => {
  const waits = [];
  const { srv, lz, fsys, trouble } = await ready({ ahead: 0, aheadMax: 0, waitTries: 3, waitPauseMs: 30, waitShowMs: 40, waitTimeoutMs: 1000 },
    { onWait: (x) => waits.push(x) });
  await lz.prepare();
  lz.mount(fsys, '/content/game');
  const node = nodeOf(fsys, 'Graphics/Characters/Actor1.png');
  srv.pieceStatus.set('4:1', 503);
  srv.log.length = 0;
  await assert.rejects(node.lazyNeed(CH + 5, 10), (e) => e.status === 503);
  assert.strictEqual(srv.log.filter((x) => /\/1\/Graphics\/Characters/.test(x.rel)).length, 3, 'три попытки');
  assert.strictEqual(syncs(srv).length, 0);
  assert.deepStrictEqual(waits, [{ path: 'Graphics/Characters/Actor1.png' }, null], 'строка «Жду файл» — и снята');
  assert.deepStrictEqual(trouble.map((x) => [x.path, x.kind]), [['Graphics/Characters/Actor1.png', 'network']]);
  // Связь уже пропадала и с тех пор ничего не пришло — следующий промах пробует один раз
  srv.log.length = 0;
  srv.pieceStatus.set('4:2', 503);
  await assert.rejects(node.lazyNeed(2 * CH, 10));
  assert.strictEqual(srv.log.length, 1, 'одна попытка, пока связи нет');
  // Пришёл кусок — связь есть, снова с повторами; 404 — файл на сервере изменился, без повторов
  srv.pieceStatus.delete('4:1');
  await node.lazyNeed(CH, 10);
  srv.pieceStatus.set('6:1', 404);
  srv.log.length = 0;
  await assert.rejects(nodeOf(fsys, 'Graphics/Faces/Face1.png').lazyNeed(CH, 1), (e) => e.status === 404);
  assert.strictEqual(srv.log.length, 1);
  assert.strictEqual(trouble.at(-1).kind, 'changed');
  lz.stop();
});

test('lazyFs (JSPI): запрос завис — свой тайм-аут и повтор; событие online обрывает паузу; остановка игры отпускает ожидание', async () => {
  const online = new EventTarget();
  let hang = 1;
  const wrap = (f) => (url, init = {}) => {
    if (/~f\/.+\/Graphics\/Pictures\/Big\.png$/.test(url) && hang > 0) {
      hang--;
      // Сервер молчит: ответ не придёт, пока запрос не оборвут
      return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    }
    return f(url, init);
  };
  const { lz, fsys, srv } = await ready({ ahead: 0, aheadMax: 0, waitTimeoutMs: 80, waitPauseMs: 60_000, waitTries: 3 }, { wrap, online });
  await lz.prepare();
  lz.mount(fsys, '/content/game');
  const node = nodeOf(fsys, 'Graphics/Pictures/Big.png');
  const t0 = Date.now();
  const p = node.lazyNeed(0, 10);
  // Первый запрос оборван тайм-аутом, дальше пауза в минуту — её обрывает online
  await sleep(150);
  online.dispatchEvent(new Event('online'));
  await p;
  assert.ok(Date.now() - t0 < 2000, `online не дал ждать паузу: ${Date.now() - t0} мс`);
  assert.strictEqual(lz.stats().waits, 1);
  // Остановка игры посреди ожидания: Promise отклонён, onTrouble не зовём (это не сбой связи)
  hang = 1;
  const trouble0 = srv.log.length;
  const q = node.lazyNeed(5 * CH, 10);
  await sleep(20);
  lz.stop();
  await assert.rejects(q);
  assert.ok(srv.log.length >= trouble0);
  assert.strictEqual(node.lazyNeed(6 * CH, 10), null, 'после остановки ждать нечего');
});

test('lazyFs (JSPI): ядру ждать нельзя (обработчик события, не promising) — ничего не качаем, кусок берёт синхронное чтение; отказа без обработчика нет', async () => {
  const { srv, lz, fsys, game, trouble } = await ready({ ahead: 0, aheadMax: 0 });
  await lz.prepare();
  let running = false;
  lz.mount(fsys, '/content/game', { canWait: () => running });
  const big = nodeOf(fsys, 'Graphics/Pictures/Big.png');
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on('unhandledRejection', onUnhandled);
  try {
    // Связь лежит: при старом порядке брошенный Promise ожидания отклонился бы без обработчика и пометил связь упавшей
    srv.pieceStatus.set('5:0', 503);
    srv.log.length = 0;
    assert.strictEqual(big.lazyNeed(10, 100), true, '«байтов нет», но ждать не просим');
    assert.strictEqual(srv.log.length, 0, 'ни одного запроса до синхронного чтения');
    srv.pieceStatus.delete('5:0');
    assert.deepStrictEqual(readAll(big, 10, 100), game.files[5][1].subarray(10, 110));
    assert.deepStrictEqual(srv.log.filter((x) => x.rel.startsWith('~f/')).map((x) => x.how), ['sync'], 'кусок пришёл один раз — синхронно');
    await sleep(20);
    assert.deepStrictEqual(unhandled, []);
    assert.deepStrictEqual(trouble, []);
    // Стек promising — тот же вопрос запускает ожидание, как раньше
    running = true;
    const wait = big.lazyNeed(CH * 3, 10);
    assert.ok(wait && typeof wait.then === 'function');
    await wait;
    assert.strictEqual(syncs(srv).length, 1);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    lz.stop();
  }
});

test('lazyFs (JSPI): чтение с первым куском в памяти, но следующим нет — Promise, а не null (иначе синхронный запрос посреди чтения)', async () => {
  const { srv, lz, fsys } = await ready({ ahead: 0, aheadMax: 0 });
  await lz.prepare();
  lz.mount(fsys, '/content/game');
  const big = nodeOf(fsys, 'Graphics/Pictures/Big.png');
  await big.lazyNeed(0, 10);
  assert.strictEqual(big.lazyNeed(0, 10), null, 'кусок 0 пришёл');
  srv.log.length = 0;
  const wait = big.lazyNeed(CH - 10, 20);
  assert.ok(wait && typeof wait.then === 'function', 'читаем через границу кусков 0 и 1');
  await wait;
  assert.strictEqual(big.lazyNeed(CH - 10, 20), null);
  assert.strictEqual(syncs(srv).length, 0);
  lz.stop();
});
