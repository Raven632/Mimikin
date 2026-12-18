// «Две установки»: забор архива у связанной установки — обрыв, тишина, докачка (services/relay.js, take). Сеть подменена
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { RelayService } = require('./relay.js');
const inbox = require('./inbox.js');

const DATA = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 13) & 255));
const link = { url: 'http://peer', keyOut: 'k' };
const file = (o = {}) => ({ path: 'Pkg/Game.zip', name: 'Game.zip', size: DATA.length, mtime: 100, ...o });
const tmps = (dir) => fs.readdirSync(dir).filter((n) => n.endsWith('.seedbox'));

function rig(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-take-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  t.mock.method(console, 'log', () => {});
  const r = new RelayService();
  r.setDependencies({ dir });
  const asked = [];
  // reply(opts, from) → Response; DELETE всегда отвечает
  r.reply = null;
  r.call = async (url, what, opts = {}) => {
    if (opts.method === 'DELETE') return new Response('{}');
    asked.push(opts.headers?.Range || '');
    return r.reply(opts);
  };
  return { r, dir, asked };
}
// Ответ, который отдаёт первые n байт и замолкает; abort по сигналу обрывает поток, как это делает fetch
const stalls = (n) => (opts) => new Response(new ReadableStream({
  start(c) {
    c.enqueue(new Uint8Array(DATA.subarray(0, n)));
    opts.signal.addEventListener('abort', () => c.error(new Error('aborted')));
  },
}));
const rest = (opts) => {
  const from = Number(/bytes=(\d+)-/.exec(opts.headers?.Range || '')?.[1] || 0);
  return new Response(DATA.subarray(from), { status: from ? 206 : 200 });
};

test('Две установки: соседка замолчала посреди архива — перенос обрывается по таймеру, начало остаётся, следующий проход докачивает по Range', async (t) => {
  const { r, dir, asked } = rig(t);
  r.idleMs = 40;
  r.reply = stalls(2000);
  const t0 = Date.now();
  await assert.rejects(r.take(link, file()));
  assert.ok(Date.now() - t0 < 3000, 'не висит');
  const [tmp] = tmps(dir);
  assert.strictEqual(fs.statSync(path.join(dir, tmp)).size, 2000, 'начало осталось');
  r.reply = rest;
  await r.take(link, file());
  assert.deepStrictEqual(asked, ['', 'bytes=2000-']);
  assert.ok(fs.readFileSync(path.join(dir, 'Game.zip')).equals(DATA), 'без дыр');
  assert.deepStrictEqual(tmps(dir), []);
  assert.ok(inbox.whole.has(path.join(dir, 'Game.zip')), 'целый и сверенный — «Входящие» не ждут');
  inbox.whole.delete(path.join(dir, 'Game.zip'));
});

test('Две установки: соседка не умеет остаток (200 вместо 206) или файл у неё другой (время) — качаем с начала', async (t) => {
  const { r, dir, asked } = rig(t);
  r.idleMs = 40;
  r.reply = stalls(2000);
  await assert.rejects(r.take(link, file()));
  r.reply = (opts) => new Response(DATA, { status: 200 }); // Range проигнорирован
  await r.take(link, file());
  assert.ok(fs.readFileSync(path.join(dir, 'Game.zip')).equals(DATA), 'не склеено с начала дважды');
  fs.rmSync(path.join(dir, 'Game.zip'));
  inbox.whole.delete(path.join(dir, 'Game.zip'));
  r.reply = stalls(2000);
  await assert.rejects(r.take(link, file()));
  r.reply = rest;
  asked.length = 0;
  await r.take(link, file({ mtime: 200 }));
  assert.deepStrictEqual(asked, [''], 'другое время — другой файл, Range не просим');
  assert.ok(fs.readFileSync(path.join(dir, 'Game.zip')).equals(DATA));
  inbox.whole.delete(path.join(dir, 'Game.zip'));
});

test('Две установки: пришло не столько, сколько в списке — временный убирается, докачка не пробуется', async (t) => {
  const { r, dir } = rig(t);
  r.reply = () => new Response(DATA.subarray(0, 100));
  await assert.rejects(r.take(link, file()), (e) => e.reason === 'pull-short');
  assert.deepStrictEqual(tmps(dir), []);
});

test('Две установки: у соседки файл другой — старый временный убирается; докачка просит место за остаток', async (t) => {
  const { r, dir } = rig(t);
  r.idleMs = 40;
  const asked = [];
  r.uploads = { room: async (o) => { asked.push(o.have); return { ok: true }; } };
  r.reply = stalls(2000);
  await assert.rejects(r.take(link, file()));
  r.reply = rest;
  await r.take(link, file({ mtime: 200 })); // другое время — другое имя временного
  assert.deepStrictEqual(asked, [0, 0]);
  assert.deepStrictEqual(tmps(dir), [], 'сирота со старым ключом не остался');
  fs.rmSync(path.join(dir, 'Game.zip'));
  inbox.whole.delete(path.join(dir, 'Game.zip'));
  r.reply = stalls(2000);
  await assert.rejects(r.take(link, file()));
  r.reply = rest;
  await r.take(link, file());
  assert.strictEqual(asked.at(-1), 2000, 'room знает, что 2000 байт уже на диске');
  inbox.whole.delete(path.join(dir, 'Game.zip'));
});

test('Две установки: диск не пишется (ENOSPC) — временный файл не копится', async (t) => {
  const { r, dir } = rig(t);
  r.reply = (opts) => new Response(new ReadableStream({
    start(c) { c.enqueue(new Uint8Array(DATA.subarray(0, 1000))); c.error(Object.assign(new Error('no space'), { code: 'ENOSPC' })); },
  }));
  await assert.rejects(r.take(link, file()));
  assert.deepStrictEqual(tmps(dir), []);
});
