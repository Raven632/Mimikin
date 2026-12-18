const test = require('node:test');
const assert = require('node:assert');
const presence = require('./presence.js');

// «Сейчас здесь» (routes/presence.js): сокеты и io — поддельные, как в ghosts.test.js; часы, доступ, «Для других» и ghosts.present — свои
const OWNER = 'owner', ANYA = 'uAnya000000000000', BORYA = 'uBorya00000000000';

function rig(t) {
  const prev = { ...presence.deps };
  let clock = 4e9;
  const access = { [OWNER]: null, [ANYA]: new Set(['Hollow', 'Other']), [BORYA]: new Set(['Other']) };
  const names = { [OWNER]: 'Хозяин', [ANYA]: 'Аня', [BORYA]: 'Боря' };
  const state = { off: new Set(), hid: new Set(), blocks: new Set(), showGame: new Set(), ready: async () => {} };
  const privacy = {
    ready: () => state.ready(),
    liveIn: (id, game) => !state.off.has(id) && !(game && state.hid.has(`${id}|${game}`)),
    blocked: (a, b) => a !== b && (state.blocks.has(`${a}|${b}`) || state.blocks.has(`${b}|${a}`)),
    visibleTo: (viewer, person, game) => viewer === person || (privacy.liveIn(person, game) && !privacy.blocked(viewer, person)),
    pref: (id, key) => key === 'show_game' && state.showGame.has(id),
    displayName: async (id) => names[id],
  };
  const present = new Map();
  Object.assign(presence.deps, {
    now: () => clock,
    may: async (userId, game) => (userId in access ? access[userId] === null || access[userId].has(game) : false),
    privacy,
    present: () => present,
  });
  const reset = () => { presence.here.clear(); presence.counters.clear(); presence.stopPush(); presence.stopTimer(); };
  reset();
  t.after(() => { Object.assign(presence.deps, prev); reset(); });
  const sent = [];
  const io = { to: (target) => ({ emit: (event, data) => sent.push([target, event, data]) }) };
  let n = 0;
  const connect = (userId) => {
    const id = `sock${++n}`;
    const handlers = {};
    const socket = { id, disconnected: false, on(ev, fn) { handlers[ev] = fn; } };
    presence.attach(io, socket, { userId });
    return {
      id,
      socket,
      call: (ev, msg) => new Promise((resolve) => handlers[ev](msg, resolve)),
      drop: (reason = 'transport close') => handlers.disconnect(reason),
      lists: () => sent.filter(([to, e]) => to === id && e === 'pr:list').map(([, , d]) => d.people),
      last: () => sent.filter(([to, e]) => to === id && e === 'pr:list').at(-1)?.[2].people,
    };
  };
  const flush = () => new Promise((r) => setImmediate(r));
  // Рассылка без ожидания секунды: тестам нужен результат сразу
  const pushNow = async () => { presence.stopPush(); await presence.pushNow(); };
  return { connect, sent, access, state, present, tick: (ms) => { clock += ms; }, flush, pushNow };
}
const open = (r, socket, game, extra = {}) => r.present.set(socket.id, { socket: socket.id, person: extra.person, game, gone: 0, at: extra.at || 1 });

test('здесь: двое видят друг друга с именем для других; себя и свои другие устройства нет; считаются люди, а не сокеты', async (t) => {
  const r = rig(t);
  const a = r.connect(ANYA), a2 = r.connect(ANYA), o = r.connect(OWNER);
  assert.deepStrictEqual(await a.call('pr:here', { on: true }), { ok: true });
  assert.deepStrictEqual(a.last(), [], 'первый список приходит сразу, даже пустой');
  await a2.call('pr:here', { on: true });
  await o.call('pr:here', { on: true });
  assert.deepStrictEqual(o.last(), [{ id: ANYA, name: 'Аня' }], 'Аня на двух устройствах — одна строка');
  await r.pushNow();
  assert.deepStrictEqual(a.last(), [{ id: OWNER, name: 'Хозяин' }]);
  assert.deepStrictEqual(a2.last(), [{ id: OWNER, name: 'Хозяин' }], 'свои устройства друг друга не видят');
  assert.ok(!JSON.stringify(a.lists()).includes('Аня'));
});

test('здесь: pr:here off убирает после одной рассылки; обрыв сети — ещё 10 с в списке, потом нет; разрыв сервером — сразу', async (t) => {
  const r = rig(t);
  const a = r.connect(ANYA), o = r.connect(OWNER);
  await a.call('pr:here', { on: true });
  await o.call('pr:here', { on: true });
  assert.deepStrictEqual(await a.call('pr:here', { on: false }), { ok: true });
  assert.deepStrictEqual(a.last(), [], 'ушедшему пустой список');
  await r.pushNow();
  assert.deepStrictEqual(o.last(), []);
  // Сеть мигнула
  const b = r.connect(BORYA);
  await b.call('pr:here', { on: true });
  await r.pushNow();
  assert.deepStrictEqual(o.last().map((p) => p.id), [BORYA]);
  b.drop('transport close');
  r.tick(5e3); presence.sweep();
  await r.pushNow();
  assert.deepStrictEqual(o.last().map((p) => p.id), [BORYA], 'ещё в списке');
  assert.strictEqual(presence.online(BORYA), false, 'но приглашения его уже не ждут');
  r.tick(presence.GRACE_MS); presence.sweep();
  await r.flush();
  await r.pushNow();
  assert.deepStrictEqual(o.last(), []);
  // Сервер разорвал сам
  const c = r.connect(BORYA);
  await c.call('pr:here', { on: true });
  c.drop('server namespace disconnect');
  assert.ok(![...presence.here.values()].some((h) => h.person === BORYA));
});

test('здесь: «Меня видно» выключено — pr:here off-ответ, в списке нет; включил и onChange — есть; выключил позже — из здесь убран', async (t) => {
  const r = rig(t);
  const o = r.connect(OWNER), a = r.connect(ANYA);
  await o.call('pr:here', { on: true });
  r.state.off.add(ANYA);
  assert.deepStrictEqual(await a.call('pr:here', { on: true }), { error: 'off' });
  await r.pushNow();
  assert.deepStrictEqual(o.last(), []);
  assert.strictEqual(a.lists().length, 0, 'скрытый списка не получает');
  r.state.off.delete(ANYA);
  assert.deepStrictEqual(await a.call('pr:here', { on: true }), { ok: true });
  await r.pushNow();
  assert.deepStrictEqual(o.last().map((p) => p.id), [ANYA]);
  // Скрылась уже будучи здесь: ей пустой список и записи нет, владелец её больше не видит
  r.state.off.add(ANYA);
  await r.pushNow();
  assert.deepStrictEqual(a.last(), []);
  assert.strictEqual(presence.online(ANYA), false);
  assert.deepStrictEqual(o.last(), []);
});

test('здесь: блокировка в любую сторону — двое друг друга не видят, третий видит обоих', async (t) => {
  const r = rig(t);
  const o = r.connect(OWNER), a = r.connect(ANYA), b = r.connect(BORYA);
  for (const c of [o, a, b]) await c.call('pr:here', { on: true });
  r.state.blocks.add(`${ANYA}|${BORYA}`);
  await r.pushNow();
  assert.deepStrictEqual(a.last().map((p) => p.id), [OWNER]);
  assert.deepStrictEqual(b.last().map((p) => p.id), [OWNER]);
  assert.deepStrictEqual(o.last().map((p) => p.id), [ANYA, BORYA]);
  r.state.blocks.clear();
  r.state.blocks.add(`${BORYA}|${ANYA}`);
  await r.pushNow();
  assert.deepStrictEqual(a.last().map((p) => p.id), [OWNER], 'в другую сторону — то же');
});

test('здесь: игра в строке — только при «Показывать, во что играю», открытой игре и доступе смотрящего; иначе у строки нет ключа game', async (t) => {
  const r = rig(t);
  const o = r.connect(OWNER), a = r.connect(ANYA), b = r.connect(BORYA);
  for (const c of [o, a, b]) await c.call('pr:here', { on: true });
  open(r, a, 'Hollow', { person: ANYA });
  await r.pushNow();
  const row = (c, id) => c.last().find((p) => p.id === id);
  assert.ok(!('game' in row(o, ANYA)), 'без переключателя игры нет');
  r.state.showGame.add(ANYA);
  await r.pushNow();
  assert.strictEqual(row(o, ANYA).game, 'Hollow');
  assert.ok(!('game' in row(b, ANYA)), 'Боре Hollow не открыта: строка есть, игры нет');
  // Самая свежая из двух открытых
  r.present.set('x', { socket: 'x', person: ANYA, game: 'Other', gone: 0, at: 5 });
  await r.pushNow();
  assert.strictEqual(row(o, ANYA).game, 'Other');
  assert.strictEqual(row(b, ANYA).game, 'Other', 'Other Боре открыта');
  // Скрыла самую свежую игру — ключа нет; пропавшая по сети и скрытая смотрящим у себя — тоже
  r.state.hid.add(`${ANYA}|Other`);
  await r.pushNow();
  assert.ok(!('game' in row(o, ANYA)), 'самая свежая скрыта — игры нет, а не старая вместо неё');
  r.state.hid.delete(`${ANYA}|Other`);
  r.present.delete('x');
  r.present.get(a.id).gone = 1;
  await r.pushNow();
  assert.ok(!('game' in row(o, ANYA)), 'пропавшая по сети не называется');
  r.present.get(a.id).gone = 0;
  r.state.hid.add(`${OWNER}|Hollow`);
  await r.pushNow();
  assert.ok(!('game' in row(o, ANYA)), 'кто скрыл игру у себя, чужих в ней не видит');
});

test('здесь: рассылка не чаще раза в секунду и только при изменении; изменение ghosts.present (onPresent) её запускает', async (t) => {
  const r = rig(t);
  const o = r.connect(OWNER), a = r.connect(ANYA);
  await o.call('pr:here', { on: true });
  await a.call('pr:here', { on: true });
  await r.pushNow();
  const before = o.lists().length;
  await r.pushNow();
  await r.pushNow();
  assert.strictEqual(o.lists().length, before, 'то же самое повторно не шлётся');
  // Дебаунс: пять запросов — одна отложенная рассылка
  const mock = t.mock.method(global, 'setTimeout');
  for (let i = 0; i < 5; i++) presence.wantPush();
  assert.strictEqual(mock.mock.calls.filter((c) => c.arguments[1] === presence.PUSH_MS).length, 1);
  mock.mock.restore();
  // Связка с ghosts: onPresent зовётся в начале wantPush призраков
  const ghosts = require('./ghosts.js');
  let n = 0;
  const was = ghosts.deps.onPresent;
  ghosts.deps.onPresent = () => n++;
  t.after(() => { ghosts.deps.onPresent = was; ghosts.stopPush(); });
  assert.strictEqual(typeof was, 'function');
  r.state.showGame.add(ANYA);
  open(r, a, 'Hollow', { person: ANYA });
  ghosts.deps.onPresent();
  assert.strictEqual(n, 1);
  await r.pushNow();
  assert.strictEqual(o.last()[0].game, 'Hollow');
});

test('здесь: 21-й pr:here в минуту — slow; сообщение больше 512 байт и неверный on — bad; закрытый за проверки сокет не регистрируется', async (t) => {
  const r = rig(t);
  const a = r.connect(ANYA);
  for (let i = 0; i < presence.MAX_ON; i++) assert.deepStrictEqual(await a.call('pr:here', { on: true }), { ok: true });
  assert.deepStrictEqual(await a.call('pr:here', { on: true }), { error: 'slow' });
  assert.deepStrictEqual(await a.call('pr:here', { on: true, pad: 'x'.repeat(presence.MAX_MSG) }), { error: 'bad' });
  assert.deepStrictEqual(await a.call('pr:here', { on: 'yes' }), { error: 'bad' });
  // Сокет закрылся, пока сервер читал «Для других»
  const c = r.connect(BORYA);
  let release;
  r.state.ready = () => new Promise((res) => { release = res; });
  const p = c.call('pr:here', { on: true });
  await r.flush();
  c.socket.disconnected = true;
  release();
  assert.deepStrictEqual(await p, { error: 'off' });
  assert.ok(![...presence.here.values()].some((h) => h.person === BORYA));
  // Сбой чтения «Для других» не оставляет записи
  r.state.ready = async () => { throw new Error('boom'); };
  t.mock.method(console, 'error', () => {});
  assert.deepStrictEqual(await r.connect(BORYA).call('pr:here', { on: true }), { error: 'failed' });
});

test('здесь: isHere — нужны оба здесь, смотрящий сам виден, у другого нет скрытия и блокировки; online — сырое «здесь»', async (t) => {
  const r = rig(t);
  const o = r.connect(OWNER), a = r.connect(ANYA);
  assert.strictEqual(await presence.isHere(OWNER, ANYA), false, 'никого нет');
  await o.call('pr:here', { on: true });
  assert.strictEqual(await presence.isHere(OWNER, ANYA), false, 'Ани нет здесь');
  await a.call('pr:here', { on: true });
  assert.strictEqual(await presence.isHere(OWNER, ANYA), true);
  assert.strictEqual(await presence.isHere(ANYA, OWNER), true);
  r.state.off.add(ANYA);
  assert.strictEqual(await presence.isHere(OWNER, ANYA), false, 'Аня скрыта');
  assert.strictEqual(await presence.isHere(ANYA, OWNER), false, 'скрытая сама ничего не видит');
  assert.strictEqual(presence.online(ANYA), true, 'online — без решений о видимости');
  r.state.off.clear();
  r.state.blocks.add(`${ANYA}|${OWNER}`);
  assert.strictEqual(await presence.isHere(OWNER, ANYA), false);
  r.state.ready = async () => { throw new Error('boom'); };
  r.state.blocks.clear();
  assert.strictEqual(await presence.isHere(OWNER, ANYA), false, 'сбой чтения — «нет здесь»');
});
