const test = require('node:test');
const assert = require('node:assert');
const invites = require('./invites.js');
const together = require('./together.js');

// «Позвать играть» (routes/invites.js) вместе с настоящей «Играть вместе»: сокеты и io поддельные; часы, доступ и «Для других» — свои
const OWNER = 'owner', ANYA = 'uAnya000000000000', BORYA = 'uBorya00000000000';

function rig(t) {
  const prev = { inv: { ...invites.deps }, tg: { ...together.deps }, timing: { ...invites.TIMING } };
  let clock = 5e9;
  const access = { [OWNER]: null, [ANYA]: new Set(['Hollow', 'Other']), [BORYA]: new Set(['Other']) };
  const names = { [OWNER]: 'Хозяин', [ANYA]: 'Аня', [BORYA]: 'Боря' };
  const state = { off: new Set(), hiddenGames: new Set(), blocks: new Set(), online: new Set(), here: new Set() };
  const blocked = (a, b) => a !== b && (state.blocks.has(`${a}|${b}`) || state.blocks.has(`${b}|${a}`));
  const privacy = {
    ready: async () => {},
    liveIn: (id) => !state.off.has(id),
    blocked,
    hiddenGame: (id, game) => state.hiddenGames.has(`${id}|${game}`),
    visibleTo: (viewer, person) => viewer === person || (!state.off.has(person) && !blocked(viewer, person)),
    displayName: async (id) => names[id],
  };
  const people = async (game, from) => Object.keys(access).filter((id) => id !== from && !blocked(from, id) && (access[id] === null || access[id].has(game))).map((id) => ({ id, name: names[id] }));
  const may = async (userId, game) => (userId in access ? access[userId] === null || access[userId].has(game) : false);
  Object.assign(together.deps, { now: () => clock, may, nameOf: async (id) => names[id], ready: async () => {}, blocked, titleOf: async (g) => `Игра ${g}`, people, turn: async () => null, stunPort: () => 0 });
  Object.assign(invites.deps, {
    now: () => clock, may, privacy, people, titleOf: (g) => together.deps.titleOf(g),
    roomInvite: together.inviteInto, roomUninvite: together.uninvite, roomAlive: (id) => together.rooms.has(id),
    online: (id) => state.online.has(id),
    isHere: async (viewer, person) => state.here.has(person),
  });
  const reset = () => {
    together.rooms.clear(); together.byCode.clear(); together.wanted.clear(); together.counters.clear();
    for (const inv of invites.invites.values()) clearTimeout(inv.timer);
    invites.invites.clear(); invites.counters.clear(); invites.stopSweeper();
  };
  reset();
  t.after(() => { Object.assign(together.deps, prev.tg); Object.assign(invites.deps, prev.inv); Object.assign(invites.TIMING, prev.timing); reset(); });
  const sent = [];
  const sockets = new Map();
  const rooms = new Map();
  const io = {
    sockets: { sockets, adapter: { rooms } },
    to(target) {
      const except = new Set();
      const op = {
        except(id) { except.add(id); return op; },
        emit(event, data) {
          if (rooms.has(target)) { for (const id of rooms.get(target)) if (!except.has(id)) sent.push([id, event, data]); } else sent.push([target, event, data]);
        },
      };
      return op;
    },
  };
  let n = 0;
  const connect = (userId) => {
    const id = `sock${++n}`;
    const handlers = {};
    const socket = { id, disconnected: false, handshake: { headers: {} }, on(ev, fn) { handlers[ev] = fn; } };
    sockets.set(id, socket);
    const room = `user:${userId}`;
    if (!rooms.has(room)) rooms.set(room, new Set());
    rooms.get(room).add(id);
    together.attach(io, socket, { userId });
    invites.attach(io, socket, { userId });
    return {
      id,
      call: (ev, msg) => new Promise((resolve) => handlers[ev](msg, resolve)),
      emit: (ev, msg) => { handlers[ev](msg, () => {}); return new Promise((r) => setImmediate(r)); },
      gone: (reason = 'transport close') => { rooms.get(room).delete(id); sockets.delete(id); handlers.disconnect(reason); },
      got: (event) => sent.filter(([to, e]) => to === id && e === event).map(([, , d]) => d),
    };
  };
  const flush = () => new Promise((r) => setImmediate(r));
  return { connect, sent, access, state, flush, tick: (ms) => { clock += ms; }, now: () => clock };
}
const send = (c, to, extra = {}) => c.call('inv:send', { to, game: 'Hollow', kind: 'nearby', ...extra });

test('приглашение рядом: получателю на все устройства inv:new без лишних id; «показано» только от получателя', async (t) => {
  const r = rig(t);
  const owner = r.connect(OWNER), a1 = r.connect(ANYA), a2 = r.connect(ANYA), borya = r.connect(BORYA);
  r.state.online.add(ANYA);
  const res = await send(owner, ANYA);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.invite.status, 'sending');
  for (const c of [a1, a2]) {
    const [v] = c.got('inv:new');
    assert.deepStrictEqual(Object.keys(v).sort(), ['from', 'game', 'id', 'kind', 'title', 'until']);
    assert.deepStrictEqual([v.from, v.game, v.title, v.kind], [{ id: OWNER, name: 'Хозяин' }, 'Hollow', 'Игра Hollow', 'nearby']);
  }
  assert.deepStrictEqual(borya.got('inv:new'), []);
  const id = res.invite.id;
  // Чужой «показано» ни на что не влияет
  await borya.emit('inv:seen', { id });
  await owner.emit('inv:seen', { id });
  assert.deepStrictEqual(owner.got('inv:status'), []);
  await a2.emit('inv:seen', { id });
  assert.strictEqual(owner.got('inv:status').at(-1).status, 'seen');
  assert.strictEqual(owner.got('inv:status').at(-1).name, 'Аня');
});

test('приглашение: за 15 с без «показано» — «пока не дошло» (none), в Telegram ничего не уходит; без страницы решается сразу; позднее «показано» всё равно доходит', async (t) => {
  const r = rig(t);
  const owner = r.connect(OWNER);
  r.connect(ANYA);
  r.state.online.add(ANYA);
  invites.TIMING.SEEN_MS = 20;
  const res = await send(owner, ANYA);
  assert.deepStrictEqual([res.invite.status, owner.got('inv:status').length], ['sending', 0], 'ждём страницу');
  await new Promise((ok) => setTimeout(ok, 80));
  assert.strictEqual(owner.got('inv:status').at(-1).status, 'none');
  assert.ok(!('telegram' in invites.deps), 'отправки в Telegram у приглашений нет');
  // Страница после этого всё же ответила
  r.connect(ANYA);
  await r.connect(ANYA).emit('inv:seen', { id: res.invite.id });
  assert.strictEqual(owner.got('inv:status').at(-1).status, 'seen');
  // Страницы у получателя нет: none сразу; потом seen всё равно превращает
  const o2 = r.connect(BORYA);
  const r2 = await o2.call('inv:send', { to: OWNER, game: 'Other', kind: 'nearby' });
  assert.strictEqual(r2.ok, true);
  await r.flush();
  assert.strictEqual(o2.got('inv:status').at(-1).status, 'none', 'страницы у Хозяина нет — решено сразу');
  await r.connect(OWNER).emit('inv:seen', { id: r2.invite.id });
  assert.strictEqual(o2.got('inv:status').at(-1).status, 'seen');
});

test('приглашение скрытому получателю: позвавший видит «отправлено» с первого статуса и до ответа; ответ показывается как есть', async (t) => {
  const r = rig(t);
  const owner = r.connect(OWNER), anya = r.connect(ANYA);
  r.state.off.add(ANYA);
  r.state.online.add(ANYA);
  const res = await send(owner, ANYA);
  assert.strictEqual(res.invite.status, 'sent');
  await anya.emit('inv:seen', { id: res.invite.id });
  assert.strictEqual(owner.got('inv:status').at(-1).status, 'sent', 'по «показано» было бы видно, что скрытый в сети');
  const list = await owner.call('inv:list', {});
  assert.strictEqual(list.out[0].status, 'sent');
  assert.deepStrictEqual(await anya.call('inv:answer', { id: res.invite.id, yes: false }), { ok: true, game: 'Hollow', kind: 'nearby' });
  assert.strictEqual(owner.got('inv:status').at(-1).status, 'no');
});

test('приглашение: нет такого человека, нет доступа у него или у меня, блокировка, я сам — одинаковый not-found, получателю ничего', async (t) => {
  const r = rig(t);
  const owner = r.connect(OWNER), anya = r.connect(ANYA), borya = r.connect(BORYA);
  const results = [
    await send(owner, 'uNobody0000000000'),
    await send(owner, BORYA),                       // Боре Hollow закрыта
    await send(borya, OWNER, { game: 'Hollow' }),    // у меня нет доступа
    await send(owner, OWNER),
    await send(anya, OWNER, { game: 'Hollow' }).then(async () => { r.state.blocks.add(`${OWNER}|${ANYA}`); return send(owner, ANYA); }),
  ];
  for (const x of results) assert.deepStrictEqual(x, { error: 'not-found' });
  // Первое приглашение Ани владельцу было настоящим; остальным получателям ничего
  assert.deepStrictEqual(borya.got('inv:new'), []);
  assert.deepStrictEqual(anya.got('inv:new'), []);
  // Формат — bad
  assert.deepStrictEqual(await owner.call('inv:send', { to: ANYA, game: 'Hollow', kind: 'x' }), { error: 'bad' });
  assert.deepStrictEqual(await owner.call('inv:send', { to: ANYA, game: '../etc', kind: 'nearby' }), { error: 'bad' });
  assert.deepStrictEqual(await owner.call('inv:send', { to: ANYA, game: 'Hollow', kind: 'together' }), { error: 'bad' }, 'без комнаты');
  assert.deepStrictEqual(await owner.call('inv:send', { to: ANYA, game: 'Hollow', kind: 'nearby', pad: 'x'.repeat(invites.MAX_MSG) }), { error: 'bad' });
});

test('приглашение: 4-е одному человеку за час и 11-е с человека — slow', async (t) => {
  const r = rig(t);
  const owner = r.connect(OWNER);
  r.connect(ANYA);
  for (let i = 0; i < invites.MAX_PAIR_HOUR; i++) assert.strictEqual((await send(owner, ANYA)).ok, true);
  assert.deepStrictEqual(await send(owner, ANYA), { error: 'slow' });
  r.tick(3600e3 + 1);
  assert.strictEqual((await send(owner, ANYA)).ok, true, 'через час снова можно');
  // 10 в час с человека: второй получатель
  const r2 = rig(t);
  const o2 = r2.connect(OWNER);
  r2.connect(ANYA);
  r2.access[BORYA].add('Hollow');
  r2.connect(BORYA);
  let ok = 0;
  for (let i = 0; ok < invites.MAX_SEND_HOUR; i++) { const x = await send(o2, i % 2 ? ANYA : BORYA); if (x.ok) ok++; if (i > 40) break; }
  assert.deepStrictEqual(await send(o2, ANYA), { error: 'slow' });
});

test('приглашение: игра, скрытая позвавшим или получателем, — как закрытая: inv:send отвечает not-found, открытое гаснет в recheck и на «да»', async (t) => {
  const r = rig(t);
  const owner = r.connect(OWNER), anya = r.connect(ANYA);
  r.state.hiddenGames.add(`${ANYA}|Hollow`);
  assert.deepStrictEqual(await send(owner, ANYA), { error: 'not-found' }, 'получатель скрыл игру');
  assert.deepStrictEqual(anya.got('inv:new'), []);
  r.state.hiddenGames.clear();
  r.state.hiddenGames.add(`${OWNER}|Hollow`);
  assert.deepStrictEqual(await send(owner, ANYA), { error: 'not-found' }, 'позвавший скрыл игру');
  r.state.hiddenGames.clear();
  const res = await send(owner, ANYA);
  assert.strictEqual(res.ok, true);
  r.state.hiddenGames.add(`${ANYA}|Hollow`);
  await invites.recheck(ANYA);
  assert.strictEqual(invites.invites.size, 0);
  assert.deepStrictEqual(anya.got('inv:gone').at(-1), { id: res.invite.id, why: 'expired' });
  // Скрыли между показом и ответом, а recheck ещё не дошёл: «да» всё равно не проходит
  r.state.hiddenGames.clear();
  const res2 = await send(owner, ANYA);
  r.state.hiddenGames.add(`${OWNER}|Hollow`);
  assert.deepStrictEqual(await anya.call('inv:answer', { id: res2.invite.id, yes: true }), { error: 'gone' });
});

test('приглашение: «да» — позвавшему yes, другим устройствам inv:gone, приглашения нет; чужой ответ и ответ после закрытия доступа — gone', async (t) => {
  const r = rig(t);
  const owner = r.connect(OWNER), a1 = r.connect(ANYA), a2 = r.connect(ANYA), borya = r.connect(BORYA);
  const res = await send(owner, ANYA);
  const id = res.invite.id;
  assert.deepStrictEqual(await borya.call('inv:answer', { id, yes: true }), { error: 'gone' });
  assert.deepStrictEqual(await owner.call('inv:answer', { id, yes: true }), { error: 'gone' }, 'позвавший за получателя не отвечает');
  assert.deepStrictEqual(await a1.call('inv:answer', { id, yes: true }), { ok: true, game: 'Hollow', kind: 'nearby' });
  assert.strictEqual(owner.got('inv:status').at(-1).status, 'yes');
  assert.deepStrictEqual(a2.got('inv:gone'), [{ id, why: 'answered' }]);
  assert.deepStrictEqual(a1.got('inv:gone'), [], 'своему устройству повторно не шлём');
  assert.deepStrictEqual(await a2.call('inv:answer', { id, yes: true }), { error: 'gone' });
  assert.deepStrictEqual((await owner.call('inv:list', {})).out, []);
  // Доступ закрыли до ответа
  const r2 = await send(owner, ANYA);
  r.access[ANYA] = new Set();
  assert.deepStrictEqual(await a1.call('inv:answer', { id: r2.invite.id, yes: true }), { error: 'gone' });
  assert.strictEqual(owner.got('inv:status').at(-1).status, 'expired');
});

test('приглашение вместе: только сокет хозяина комнаты; вход без стука до 15 минут, на 16-й — нет; отзыв снимает право, кроме уже вошедшего; комната закрыта — ended', async (t) => {
  const r = rig(t);
  const host = r.connect(OWNER), other = r.connect(OWNER), anya = r.connect(ANYA);
  const { room } = await host.call('tg:host', { game: 'Hollow' });
  assert.deepStrictEqual(await send(other, ANYA, { kind: 'together', room }), { error: 'not-found' }, 'другой сокет того же человека комнату не открывал');
  assert.deepStrictEqual(await send(host, ANYA, { kind: 'together', room: 'нет' }), { error: 'not-found' });
  const res = await send(host, ANYA, { kind: 'together', room });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(anya.got('inv:new')[0].room, room);
  assert.strictEqual(res.invite.room, room);
  r.tick(10 * 60e3);
  together.sweep();
  assert.ok((await anya.call('tg:join', { room })).member, 'на 10-й минуте входит без стука');
  // Новая комната: на 16-й минуте — нет
  const h2 = r.connect(OWNER);
  const r2 = await h2.call('tg:host', { game: 'Hollow' });
  await send(h2, ANYA, { kind: 'together', room: r2.room });
  r.tick(15 * 60e3 + 1);
  together.sweep();
  assert.deepStrictEqual(await r.connect(ANYA).call('tg:join', { room: r2.room }), { error: 'not-found' });
  invites.sweep();
  assert.strictEqual(h2.got('inv:status').at(-1).status, 'expired');
  // Отзыв: право снято (час прошёл — лимит на пару снова пуст)
  r.tick(3600e3 + 1);
  const h3 = r.connect(OWNER);
  const r3 = await h3.call('tg:host', { game: 'Hollow' });
  const sent3 = await send(h3, ANYA, { kind: 'together', room: r3.room });
  assert.deepStrictEqual(await h3.call('inv:cancel', { id: sent3.invite.id }), { ok: true });
  assert.strictEqual(h3.got('inv:status').at(-1).status, 'cancelled');
  assert.deepStrictEqual(await r.connect(ANYA).call('tg:join', { room: r3.room }), { error: 'not-found' });
  // Отзыв после входа право не отнимает
  const sent3b = await send(h3, ANYA, { kind: 'together', room: r3.room });
  assert.ok((await r.connect(ANYA).call('tg:join', { room: r3.room })).member);
  await h3.call('inv:cancel', { id: sent3b.invite.id });
  assert.ok((await r.connect(ANYA).call('tg:join', { room: r3.room })).member, 'вошедший остаётся позванным');
  // Комната закрылась — ended, получателю inv:gone
  const h4 = r.connect(OWNER);
  const r4 = await h4.call('tg:host', { game: 'Hollow' });
  const a4 = r.connect(ANYA);
  const sent4 = await send(h4, ANYA, { kind: 'together', room: r4.room });
  await h4.call('tg:end', { room: r4.room });
  invites.sweep();
  assert.strictEqual(h4.got('inv:status').at(-1).status, 'ended');
  assert.deepStrictEqual(a4.got('inv:gone').at(-1), { id: sent4.invite.id, why: 'ended' });
  // «Да» на закрытую комнату — gone
  r.tick(3600e3 + 1);
  const h5 = r.connect(OWNER);
  const r5 = await h5.call('tg:host', { game: 'Hollow' });
  const sent5 = await send(h5, ANYA, { kind: 'together', room: r5.room });
  together.rooms.delete(r5.room);
  assert.deepStrictEqual(await a4.call('inv:answer', { id: sent5.invite.id, yes: true }), { error: 'gone' });
});

test('приглашение: второе тому же человеку заменяет первое — позвавшему replaced, получателю inv:gone', async (t) => {
  const r = rig(t);
  const owner = r.connect(OWNER), anya = r.connect(ANYA);
  const first = await send(owner, ANYA);
  const second = await send(owner, ANYA, { game: 'Other' });
  assert.notStrictEqual(first.invite.id, second.invite.id);
  assert.deepStrictEqual(anya.got('inv:gone'), [{ id: first.invite.id, why: 'replaced' }]);
  assert.ok(owner.got('inv:status').some((s) => s.id === first.invite.id && s.status === 'replaced'));
  assert.strictEqual(invites.invites.size, 1);
  const list = await anya.call('inv:list', {});
  assert.deepStrictEqual(list.in.map((v) => v.id), [second.invite.id]);
});

test('приглашение: recheck после смены доступа или блокировки гасит его с обеих сторон; inv:list после «переподключения» отдаёт in и out', async (t) => {
  const r = rig(t);
  const owner = r.connect(OWNER), anya = r.connect(ANYA);
  const res = await send(owner, ANYA);
  // Новая страница (переподключение) спрашивает список
  const again = r.connect(ANYA);
  const l = await again.call('inv:list', {});
  assert.deepStrictEqual([l.in.map((v) => v.id), l.out], [[res.invite.id], []]);
  const lo = await r.connect(OWNER).call('inv:list', {});
  assert.deepStrictEqual([lo.in, lo.out.map((v) => v.id)], [[], [res.invite.id]]);
  await invites.recheck(ANYA);
  assert.strictEqual(invites.invites.size, 1, 'ничего не поменялось — приглашение живо');
  r.state.blocks.add(`${ANYA}|${OWNER}`);
  await invites.recheck(OWNER);
  assert.strictEqual(invites.invites.size, 0);
  assert.deepStrictEqual(anya.got('inv:gone').at(-1), { id: res.invite.id, why: 'expired' });
  assert.strictEqual(owner.got('inv:status').at(-1).status, 'expired');
  // Доступ: у позвавшего
  r.state.blocks.clear();
  const res2 = await send(owner, ANYA);
  r.access[ANYA] = new Set();
  await invites.recheck();
  assert.strictEqual(invites.invites.has(res2.invite.id), false);
});

test('приглашение: «не сейчас» из вместе снимает право на вход; inv:people — кто здесь первым, блокировка и закрытая игра; 31-й запрос — slow; остальные inv:* — 60 в минуту', async (t) => {
  const r = rig(t);
  const host = r.connect(OWNER), anya = r.connect(ANYA);
  const { room } = await host.call('tg:host', { game: 'Hollow' });
  const res = await send(host, ANYA, { kind: 'together', room });
  assert.ok((await anya.call('inv:answer', { id: res.invite.id, yes: false })).ok);
  assert.deepStrictEqual(await anya.call('tg:join', { room }), { error: 'not-found' });
  r.access[BORYA].add('Hollow');
  r.state.here.add(BORYA);
  const people = await host.call('inv:people', { game: 'Hollow' });
  assert.deepStrictEqual(people.people, [{ id: BORYA, name: 'Боря', here: true }, { id: ANYA, name: 'Аня', here: false }]);
  r.state.blocks.add(`${OWNER}|${BORYA}`);
  assert.deepStrictEqual((await host.call('inv:people', { game: 'Hollow' })).people.map((p) => p.id), [ANYA]);
  assert.deepStrictEqual(await r.connect(BORYA).call('inv:people', { game: 'Nope' }), { error: 'not-found' });
  assert.deepStrictEqual(await r.connect(BORYA).call('inv:people', { game: '../x' }), { error: 'not-found' });
  const c = r.connect(ANYA);
  for (let i = 0; i < invites.MAX_PEOPLE_MIN; i++) await c.call('inv:people', { game: 'Hollow' });
  assert.deepStrictEqual(await c.call('inv:people', { game: 'Hollow' }), { error: 'slow' });
  const d = r.connect(ANYA);
  let slow = 0;
  for (let i = 0; i < invites.MAX_OTHER_MIN + 3; i++) if ((await d.call('inv:list', {})).error === 'slow') slow++;
  assert.strictEqual(slow, 3);
});

test('приглашение: перезапуск не нужен — таймеры и счётчики сметаются, цикл проверки живёт, пока есть что проверять', async (t) => {
  const r = rig(t);
  const owner = r.connect(OWNER);
  r.connect(ANYA);
  assert.strictEqual(invites.sweeperActive(), false);
  const res = await send(owner, ANYA);
  assert.strictEqual(invites.sweeperActive(), true);
  r.tick(15 * 60e3 + 1);
  invites.sweep();
  assert.strictEqual(owner.got('inv:status').at(-1).status, 'expired');
  assert.strictEqual(res.ok, true);
  r.tick(3600e3 + 1);
  invites.sweep();
  assert.strictEqual(invites.counters.size, 0);
  assert.strictEqual(invites.sweeperActive(), false);
});
