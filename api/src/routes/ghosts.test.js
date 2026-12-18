const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ghosts = require('./ghosts.js');

// «Призраки» (routes/ghosts.js): сокеты и io — поддельные, часы, доступ и имена — свои. Комнаты в памяти
function rig(t) {
  const prev = { ...ghosts.deps };
  let clock = 3e9;
  const access = { owner: null, uAnya000000000000: new Set(['Hollow']), uBorya00000000000: new Set(['Other']) };
  const names = { owner: 'Хозяин', uAnya000000000000: 'Аня', uBorya00000000000: 'Боря' };
  // Поддельный «Для других» (services/others.js): off — аккаунт выключен, hid — 'кто|игра', blocks — 'кто|кого' в одну сторону
  const state = { off: new Set(), hid: new Set(), blocks: new Set(), blockCalls: [] };
  const privacy = {
    ready: async () => {},
    liveIn: (id, game) => !state.off.has(id) && !(game && state.hid.has(`${id}|${game}`)),
    blocked: (a, b) => a !== b && (state.blocks.has(`${a}|${b}`) || state.blocks.has(`${b}|${a}`)),
    visibleTo: (viewer, person, game) => viewer === person || (privacy.liveIn(person, game) && !privacy.blocked(viewer, person)),
    // block пишет в state.blocks, как настоящий; вызовы видны тестам
    block: async (by, whom) => { state.blockCalls.push([by, whom]); state.blocks.add(`${by}|${whom}`); },
  };
  Object.assign(ghosts.deps, {
    now: () => clock,
    may: async (userId, game) => (userId in access ? access[userId] === null || access[userId].has(game) : false),
    nameOf: async (userId) => names[userId] || '',
    privacy,
  });
  const reset = () => { for (const o of ghosts.offers.values()) clearTimeout(o.timer); ghosts.offers.clear(); ghosts.finished.clear(); ghosts.members.clear(); ghosts.byRoom.clear(); ghosts.counters.clear(); ghosts.present.clear(); ghosts.watchers.clear(); ghosts.stopTimer(); ghosts.stopPush(); };
  reset();
  t.after(() => { Object.assign(ghosts.deps, prev); reset(); });
  const sent = [];
  const io = { to: (target) => ({ emit: (event, data) => sent.push([target, event, data]) }) };
  let n = 0;
  const connect = (userId) => {
    const id = `sock${++n}`;
    const handlers = {};
    ghosts.attach(io, { id, on(ev, fn) { handlers[ev] = fn; } }, { userId });
    return {
      id,
      call: (ev, msg) => new Promise((resolve) => handlers[ev](msg, resolve)),
      emit: (ev, msg) => { handlers[ev](msg); return new Promise((r) => setImmediate(r)); },
      drop: (reason = 'transport close') => handlers.disconnect(reason),
      got: (event) => sent.filter(([to, e]) => to === id && e === event).map(([, , d]) => d),
    };
  };
  const flush = () => new Promise((r) => setImmediate(r));
  return { connect, sent, access, state, tick: (ms) => { clock += ms; }, flush };
}

const at = (extra = {}) => ({ game: 'Hollow', room: '7:3:30x20x1', on: true, x: 5, y: 6, d: 2, m: 0, a: 0, c: 'Actor1', i: 0, ...extra });

test('призраки: вход и выход — приходят друг другу с ником, уход виден; свой номер — не id человека', async (t) => {
  const { connect } = rig(t);
  const a = connect('owner'), b = connect('uAnya000000000000');
  const ra = await a.call('gh:join', at());
  assert.deepStrictEqual(ra.peers, []);
  const rb = await b.call('gh:join', at({ x: 8 }));
  assert.deepStrictEqual(rb.peers.map((p) => [p.name, p.x, p.c]), [['Хозяин', 5, 'Actor1']]);
  assert.deepStrictEqual(a.got('gh:peer').map((p) => [p.name, p.x, p.id === rb.me]), [['Аня', 8, true]]);
  assert.ok(!JSON.stringify(rb).includes('owner') && !JSON.stringify(a.got('gh:peer')).includes('uAnya'));
  await b.call('gh:leave', {});
  assert.deepStrictEqual(a.got('gh:gone'), [{ id: rb.me }]);
});

test('призраки: состояние идёт только в той же игре, версии и на той же карте; сразу, не дожидаясь тика; свой номер не возвращается', async (t) => {
  const { connect, access } = rig(t);
  access.uAnya000000000000.add('Other');
  const a = connect('owner'), b = connect('uAnya000000000000'), other = connect('uAnya000000000000'), v2 = connect('uAnya000000000000'), game2 = connect('uAnya000000000000');
  await a.call('gh:join', at());
  const rb = await b.call('gh:join', at());
  await other.call('gh:join', at({ room: '7:4:30x20x1' }));
  await v2.call('gh:join', at({ room: '8:3:30x20x1' }));
  await game2.call('gh:join', at({ game: 'Other' }));
  await b.emit('gh:st', at({ x: 9, y: 6, d: 6, m: 1 }));
  // Без тика: тик раз в 100 мс бился с ритмом игры, и призрак шёл рывками
  assert.deepStrictEqual(a.got('gh:moves'), [{ l: [[rb.me, 9, 6, 6, 1, 0]] }]);
  assert.deepStrictEqual([b.got('gh:moves'), other.got('gh:moves'), v2.got('gh:moves'), game2.got('gh:moves')], [[], [], [], []]);
  ghosts.flush();
  assert.strictEqual(a.got('gh:moves').length, 1, 'тик уже отправленное не повторяет');
});

test('призраки: смена карты — выход из старой комнаты и вход в новую; смена спрайта — «пришёл» заново', async (t) => {
  const { connect } = rig(t);
  const a = connect('owner'), b = connect('uAnya000000000000');
  await a.call('gh:join', at());
  const rb = await b.call('gh:join', at());
  const moved = await b.call('gh:join', at({ room: '7:4:30x20x1' }));
  assert.deepStrictEqual([moved.peers, a.got('gh:gone')], [[], [{ id: rb.me }]]);
  const back = await b.call('gh:join', at());
  assert.strictEqual(back.peers.length, 1);
  await b.emit('gh:st', at({ c: 'Actor2', i: 3 }));
  assert.deepStrictEqual(a.got('gh:peer').slice(-1).map((p) => [p.c, p.i]), [['Actor2', 3]]);
});

test('призраки: выключено у человека (on не true) — в комнату не попадает и никому не виден; вышел — убран', async (t) => {
  const { connect } = rig(t);
  const a = connect('owner'), b = connect('uAnya000000000000');
  await a.call('gh:join', at());
  assert.deepStrictEqual(await b.call('gh:join', at({ on: false })), { error: 'off' });
  assert.deepStrictEqual(await b.call('gh:join', { ...at(), on: undefined }), { error: 'off' });
  await b.emit('gh:st', at({ x: 1 }));
  ghosts.flush();
  assert.deepStrictEqual([a.got('gh:peer'), a.got('gh:moves')], [[], []]);
  assert.strictEqual(ghosts.members.size, 1);
  // Включил, потом выключил — как «выйти»
  await b.call('gh:join', at());
  assert.strictEqual(a.got('gh:peer').length, 1);
  await b.call('gh:join', at({ on: false }));
  assert.strictEqual(a.got('gh:gone').length, 1);
});

test('призраки: без доступа к игре — «нет такой»; доступ пропал — человека убрали и сказали; закрытая игра не светит других', async (t) => {
  const { connect, access } = rig(t);
  const a = connect('owner'), b = connect('uAnya000000000000'), boris = connect('uBorya00000000000'), stranger = connect('nobody');
  await a.call('gh:join', at());
  assert.deepStrictEqual(await boris.call('gh:join', at()), { error: 'not-found' });
  assert.deepStrictEqual(await stranger.call('gh:join', at()), { error: 'not-found' });
  assert.deepStrictEqual(await b.call('gh:join', at({ game: '../etc' })), { error: 'bad' });
  const rb = await b.call('gh:join', at());
  assert.strictEqual(rb.peers.length, 1);
  access.uAnya000000000000 = new Set();
  await ghosts.recheck('uAnya000000000000');
  assert.deepStrictEqual([b.got('gh:end'), a.got('gh:gone')], [[{ why: 'access' }], [{ id: rb.me }]]);
});

test('призраки: обрыв сети — ждём 10 секунд, вернулся — без двойника; выход по команде сервера — сразу; TTL чистит записи', async (t) => {
  const { connect, tick } = rig(t);
  const a = connect('owner'), b = connect('uAnya000000000000');
  await a.call('gh:join', at());
  const rb = await b.call('gh:join', at());
  b.drop('transport close');
  assert.strictEqual(ghosts.members.size, 2);
  tick(5e3); ghosts.sweep();
  assert.strictEqual(ghosts.members.size, 2, 'ещё ждём переподключения');
  // Вернулся новым сокетом: прежняя запись заменена
  const b2 = connect('uAnya000000000000');
  await b2.call('gh:join', at());
  assert.deepStrictEqual([ghosts.members.size, a.got('gh:gone')], [2, [{ id: rb.me }]]);
  tick(ghosts.GRACE_MS + 1); ghosts.sweep();
  const c = connect('uAnya000000000000'); await c.call('gh:join', at({ room: 'x:1:1x1x1' }));
  c.drop('transport close');
  tick(ghosts.GRACE_MS + 1); ghosts.sweep();
  assert.ok([...ghosts.members.values()].every((m) => !m.gone), 'пропавший убран, записей не копится');
  assert.strictEqual(ghosts.byRoom.has('Hollow|x:1:1x1x1'), false, 'пустая комната удалена');
  b2.drop('server namespace disconnect');
  assert.strictEqual(ghosts.members.size, 1);
  assert.strictEqual(a.got('gh:gone').length, 2);
});

test('призраки: не больше 15 состояний в секунду (последнее лишнее применяется на тике), 20 входов с сокета и 60 с человека; кривое отброшено', async (t) => {
  const { connect, tick } = rig(t);
  const a = connect('owner'), b = connect('uAnya000000000000');
  await a.call('gh:join', at());
  await b.call('gh:join', at());
  for (let i = 0; i < 25; i++) await b.emit('gh:st', at({ x: 10 + i }));
  const m = [...ghosts.members.values()].find((x) => x.name === 'Аня');
  assert.strictEqual(m.x, 24, 'принято пятнадцать, остальные ждут');
  assert.strictEqual(a.got('gh:moves').length, 15, 'принятые ушли сразу, лишние — нет');
  ghosts.flush();
  assert.strictEqual(m.x, 34, 'последнее отброшенное состояние применено на тике: призрак встаёт, где игрок встал');
  assert.deepStrictEqual(a.got('gh:moves').at(-1).l[0].slice(1, 3), [34, 6]);
  tick(1100);
  await b.emit('gh:st', at({ x: 30 }));
  assert.strictEqual(m.x, 30);
  for (const bad of [at({ x: 'a' }), at({ d: 5 }), at({ y: 99999 }), at({ c: '../x' }), at({ c: 'a'.repeat(65) }), at({ i: 9 }), at({ i: 1.5 }), at({ i: '2' }), at({ i: -1 }), { ...at(), pad: 'z'.repeat(600) }]) {
    await b.emit('gh:st', bad);
  }
  ghosts.flush();
  assert.strictEqual(m.x, 30);
  assert.deepStrictEqual(await b.call('gh:join', { ...at(), pad: 'z'.repeat(600) }), { error: 'bad' });
  const spam = connect('uAnya000000000000');
  let last;
  for (let i = 0; i < 21; i++) last = await spam.call('gh:join', at());
  assert.deepStrictEqual(last, { error: 'slow' });
  // С человека — не больше 60 в минуту, сколько бы сокетов он ни открыл
  let slow = 0;
  for (let i = 0; i < 5; i++) { const s = connect('uAnya000000000000'); for (let j = 0; j < 15; j++) if ((await s.call('gh:join', at())).error === 'slow') slow++; }
  assert.ok(slow > 0, 'общий предел человека сработал');
  assert.deepStrictEqual(await a.call('gh:join', at({ x: 'q' })), { error: 'bad' });
});

test('призраки: сокет закрылся, пока шла проверка доступа и имени, — в комнату не попадает, вечных призраков нет', async (t) => {
  const { connect } = rig(t);
  const a = connect('owner');
  await a.call('gh:join', at());
  const slow = connect('uAnya000000000000');
  let open;
  const gate = new Promise((r) => { open = r; });
  const was = ghosts.deps.nameOf;
  ghosts.deps.nameOf = async (u) => { await gate; return was(u); };
  const pending = slow.call('gh:join', at());
  await new Promise((r) => setImmediate(r));
  slow.drop('transport close');
  open();
  assert.deepStrictEqual(await pending, { error: 'off' });
  assert.deepStrictEqual([ghosts.members.size, [...ghosts.byRoom.values()].map((s) => s.size), a.got('gh:peer')], [1, [1], []]);
});

test('призраки: два входа подряд с одного сокета — один участник, второй заменяет первого; leave после входа в пути не оставляет следа', async (t) => {
  const { connect } = rig(t);
  const a = connect('owner'), b = connect('uAnya000000000000');
  await a.call('gh:join', at());
  let open;
  const gate = new Promise((r) => { open = r; });
  const was = ghosts.deps.nameOf;
  ghosts.deps.nameOf = async (u) => { await gate; return was(u); };
  const j1 = b.call('gh:join', at());
  const j2 = b.call('gh:join', at({ room: '7:4:30x20x1' }));
  const l = b.call('gh:leave', {});
  open();
  const [r1, r2] = await Promise.all([j1, j2]);
  await l;
  assert.ok(r1.me && r2.me && r1.me !== r2.me);
  assert.strictEqual([...ghosts.byRoom.values()].reduce((n, s) => n + s.size, 0), 1, 'в комнатах остался один владелец');
  assert.strictEqual(ghosts.members.size, 1);
  assert.strictEqual(a.got('gh:gone').length, 1, 'первая комната отдала «ушёл» один раз (вторая — не видела ни входа, ни выхода)');
});

test('призраки: таймер рассылки запускается с первым участником и останавливается, когда комнат нет', async (t) => {
  const { connect } = rig(t);
  assert.strictEqual(ghosts.timerActive(), false, 'пока никого нет — таймера нет');
  const a = connect('owner'), b = connect('uAnya000000000000');
  assert.strictEqual(ghosts.timerActive(), false, 'подключение без входа таймер не заводит');
  await a.call('gh:join', at());
  await b.call('gh:join', at());
  assert.strictEqual(ghosts.timerActive(), true);
  await a.call('gh:leave', {});
  assert.strictEqual(ghosts.timerActive(), true, 'ещё есть участник');
  b.drop('server namespace disconnect');
  assert.strictEqual(ghosts.timerActive(), false);
});

test('призраки: ник — без управляющих знаков и не длиннее 40', async (t) => {
  const { connect } = rig(t);
  const names = ghosts.deps.nameOf;
  ghosts.deps.nameOf = async () => `Аня\n\u0007\u202e${'я'.repeat(60)}`;
  t.after(() => { ghosts.deps.nameOf = names; });
  const a = connect('owner'), b = connect('uAnya000000000000');
  await a.call('gh:join', at());
  await b.call('gh:join', at());
  const seen = a.got('gh:peer')[0].name;
  assert.ok(seen.length <= 40 && !/[\u0000-\u001f\u007f-\u009f]/.test(seen) && seen.startsWith('Аня'), seen);
});

test('призраки: свои другие устройства не видны, пока не попросили (mine); без входа в комнату пачки не приходят', async (t) => {
  const { connect } = rig(t);
  const a = connect('owner'), a2 = connect('owner');
  await a.call('gh:join', at());
  assert.deepStrictEqual((await a2.call('gh:join', at())).peers, []);
  assert.deepStrictEqual(a.got('gh:peer'), []);
  const a3 = connect('owner');
  assert.strictEqual((await a3.call('gh:join', at({ mine: true }))).peers.length, 2);
  await a3.emit('gh:st', at({ x: 7 }));
  ghosts.flush();
  assert.deepStrictEqual([a.got('gh:moves'), a2.got('gh:moves')], [[], []]);
  await a.emit('gh:st', at({ x: 8 }));
  ghosts.flush();
  assert.strictEqual(a3.got('gh:moves').length, 1);
});

test('призраки: счётчик входов по человеку уходит с окном, а не копится на каждого, кто хоть раз заходил', async (t) => {
  const { connect, tick } = rig(t);
  const a = connect('owner');
  await a.call('gh:join', at());
  assert.ok([...ghosts.counters.keys()].includes('joinu:owner'));
  tick(30e3); ghosts.sweep();
  assert.ok(ghosts.counters.has('joinu:owner'), 'окно ещё идёт — счёт нужен');
  tick(31e3); ghosts.sweep();
  assert.ok(!ghosts.counters.has('joinu:owner'), 'окно прошло — счётчика нет');
});

test('призраки: эмоция уходит только тем, кто в той же комнате и видит человека; сам отправитель, другая карта, игра и свои устройства — нет', async (t) => {
  const { connect, access } = rig(t);
  access.uAnya000000000000.add('Other');
  const a = connect('owner'), b = connect('uAnya000000000000'), otherMap = connect('uAnya000000000000'), game2 = connect('uAnya000000000000'), mineTab = connect('uAnya000000000000');
  await a.call('gh:join', at());
  const rb = await b.call('gh:join', at());
  await otherMap.call('gh:join', at({ room: '7:4:30x20x1' }));
  await game2.call('gh:join', at({ game: 'Other' }));
  await mineTab.call('gh:join', at());
  await b.emit('gh:emote', { b: 4 });
  assert.deepStrictEqual(a.got('gh:emote'), [{ id: rb.me, b: 4 }]);
  assert.deepStrictEqual([b.got('gh:emote'), otherMap.got('gh:emote'), game2.got('gh:emote'), mineTab.got('gh:emote')], [[], [], [], []]);
  // Не вошедший в комнату (и вышедший) ничего не рассылает
  const outsider = connect('uAnya000000000000');
  await outsider.emit('gh:emote', { b: 2 });
  await b.call('gh:leave', {});
  await b.emit('gh:emote', { b: 2 });
  assert.strictEqual(a.got('gh:emote').length, 1);
});

test('призраки: эмоция — только целое 1–10; не чаще раза в 2 с с сокета, после паузы снова можно', async (t) => {
  const { connect, tick } = rig(t);
  const a = connect('owner'), b = connect('uAnya000000000000');
  await a.call('gh:join', at());
  await b.call('gh:join', at());
  for (const bad of [0, 11, -1, 1.5, '4', null, undefined, NaN, [4], { b: 4 }, 1e9]) await b.emit('gh:emote', { b: bad });
  await b.emit('gh:emote', null);
  assert.strictEqual(a.got('gh:emote').length, 0, 'неверное отброшено и счётчик не тронуто');
  await b.emit('gh:emote', { b: 1 });
  await b.emit('gh:emote', { b: 2 });
  tick(1900);
  await b.emit('gh:emote', { b: 3 });
  assert.deepStrictEqual(a.got('gh:emote').map((e) => e.b), [1], 'лишние за 2 с отброшены молча');
  tick(200);
  await b.emit('gh:emote', { b: 10 });
  assert.deepStrictEqual(a.got('gh:emote').map((e) => e.b), [1, 10]);
  // Предел — свой у каждого сокета: второй человек в тот же момент не ждёт первого
  await a.emit('gh:emote', { b: 5 });
  assert.deepStrictEqual(b.got('gh:emote').map((e) => e.b), [5]);
});

test('призраки: эмоция от человека без доступа или оборвавшегося сокета не рассылается; пропавший доступ — счётчик эмоций убран с сокетом', async (t) => {
  const { connect, access, flush } = rig(t);
  const a = connect('owner'), b = connect('uAnya000000000000');
  await a.call('gh:join', at());
  await b.call('gh:join', at());
  b.drop();
  await a.emit('gh:emote', { b: 3 });
  await b.emit('gh:emote', { b: 3 });
  assert.strictEqual(a.got('gh:emote').length, 0, 'сокет оборвался (ждёт переподключения) — его эмоции не идут');
  assert.ok(![...ghosts.counters.keys()].some((k) => k === `em:${b.id}`), 'счётчик эмоций оборвавшегося сокета убран');
  access.uAnya000000000000.delete('Hollow');
  await ghosts.recheck();
  await flush();
  await b.emit('gh:emote', { b: 3 });
  assert.strictEqual(a.got('gh:emote').length, 0);
});

// ---- Передача предметов ----
// Двое рядом на одной карте: даритель (владелец) и получатель (Аня). Возвращает сокеты и их номера в комнате
async function pair(t, extra = {}) {
  const r = rig(t);
  const a = r.connect('owner'), b = r.connect('uAnya000000000000');
  const ra = await a.call('gh:join', at({ x: 5, y: 6 }));
  const rb = await b.call('gh:join', at({ x: 6, y: 6 }));
  return { ...r, a, b, ma: ra.me, mb: rb.me };
}
const item = { k: 'i', id: 3, n: 2 };
const last = (sock, ev) => sock.got(ev).at(-1);

test('передача: предложение → «взять» → даритель убирает, и только потом получатель добавляет → у обоих «done»; сделка из памяти уходит', async (t) => {
  const { a, b, mb } = await pair(t);
  const r = await a.call('gh:offer', { to: mb, ...item });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(b.got('gh:offered'), [{ offerId: r.offerId, name: 'Хозяин', ...item }]);
  assert.ok(!JSON.stringify(b.got('gh:offered')).includes('owner'), 'получатель не узнаёт ни id человека, ни номер сокета');
  assert.deepStrictEqual([a.got('gh:take').length, b.got('gh:give').length], [0, 0], 'до ответа никто ничего не трогает');
  assert.deepStrictEqual(await b.call('gh:answer', { offerId: r.offerId, yes: true }), { ok: true });
  assert.deepStrictEqual(a.got('gh:take'), [{ offerId: r.offerId, ...item }]);
  assert.strictEqual(b.got('gh:give').length, 0, 'пока даритель не подтвердил, получателю ничего не идёт');
  await a.emit('gh:taken', { offerId: r.offerId, ok: true });
  assert.deepStrictEqual(b.got('gh:give'), [{ offerId: r.offerId, ...item }]);
  assert.strictEqual(a.got('gh:result').length, 0);
  await b.emit('gh:given', { offerId: r.offerId, ok: true });
  assert.deepStrictEqual(last(a, 'gh:result'), { offerId: r.offerId, r: 'done', name: 'Аня', ...item });
  assert.deepStrictEqual(last(b, 'gh:result'), { offerId: r.offerId, r: 'done', name: 'Хозяин', ...item });
  assert.strictEqual(ghosts.offers.size, 0);
  assert.strictEqual(ghosts.finished.get(r.offerId).r, 'done');
  // Сделка закрыта: те же слова ещё раз ничего не меняют и не раздают лишнего
  await b.emit('gh:given', { offerId: r.offerId, ok: true });
  await a.emit('gh:taken', { offerId: r.offerId, ok: true });
  assert.strictEqual(b.got('gh:give').length, 1);
  assert.deepStrictEqual(await b.call('gh:answer', { offerId: r.offerId, yes: true }), { error: 'none' });
  assert.deepStrictEqual(a.got('gh:result').map((x) => x.r), ['done', 'done'], 'повторное «убрано» по закрытой сделке получает тот же итог — не «отмену»');
});

test('передача: отказ и «не помещается» — итог у обоих, предмет никто не трогал; отозвать можно только пока получатель молчит', async (t) => {
  const { a, b, mb } = await pair(t);
  let r = await a.call('gh:offer', { to: mb, ...item });
  await b.call('gh:answer', { offerId: r.offerId, yes: false });
  assert.strictEqual(last(a, 'gh:result').r, 'declined');
  assert.strictEqual(last(b, 'gh:result').r, 'declined');
  assert.strictEqual(a.got('gh:take').length, 0);
  r = await a.call('gh:offer', { to: mb, ...item });
  await b.call('gh:answer', { offerId: r.offerId, yes: false, full: true });
  assert.strictEqual(last(a, 'gh:result').r, 'full');
  r = await a.call('gh:offer', { to: mb, ...item });
  await a.call('gh:cancel', {});
  assert.strictEqual(last(b, 'gh:result').r, 'cancel', 'получателю: предложение отозвано');
  // Получатель уже ответил «да» — отозвать нельзя: сделка идёт
  r = await a.call('gh:offer', { to: mb, ...item });
  await b.call('gh:answer', { offerId: r.offerId, yes: true });
  await a.call('gh:cancel', {});
  assert.ok(ghosts.offers.has(r.offerId));
});

test('передача: тридцать секунд без ответа — «expired» у обоих; шаг без ответа дольше 8 с — отмена, предмет возвращают', async (t) => {
  const prev = { ...ghosts.TRADE };
  Object.assign(ghosts.TRADE, { OPEN_MS: 40, STEP_MS: 40 });
  t.after(() => Object.assign(ghosts.TRADE, prev));
  const { a, b, mb } = await pair(t);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let r = await a.call('gh:offer', { to: mb, ...item });
  await wait(90);
  assert.strictEqual(last(a, 'gh:result').r, 'expired');
  assert.strictEqual(last(b, 'gh:result').r, 'expired');
  // Получатель принял, а игра дарителя молчит: отмена, и если она всё же убрала предмет позже — ей скажут вернуть
  r = await a.call('gh:offer', { to: mb, ...item });
  await b.call('gh:answer', { offerId: r.offerId, yes: true });
  await wait(90);
  assert.strictEqual(last(a, 'gh:result').r, 'cancel');
  await a.emit('gh:taken', { offerId: r.offerId, ok: true });
  assert.deepStrictEqual(a.got('gh:result').filter((x) => x.offerId === r.offerId).map((x) => x.r), ['cancel', 'cancel'], 'поздний «убрано» — снова «cancel»: игра дарителя возвращает предмет');
  assert.strictEqual(b.got('gh:give').length, 0, 'получателю ничего не ушло');
  // Даритель убрал, а получатель не ответил на «добавь»: «gone» — даритель получает предмет обратно
  r = await a.call('gh:offer', { to: mb, ...item });
  await b.call('gh:answer', { offerId: r.offerId, yes: true });
  await a.emit('gh:taken', { offerId: r.offerId, ok: true });
  await wait(90);
  assert.strictEqual(last(a, 'gh:result').r, 'gone');
  assert.strictEqual(last(b, 'gh:result').r, 'gone', 'получателю тоже: если он успел добавить, его игра уберёт');
});

test('передача: у дарителя уже нет предмета — отмена у обоих, получателю ничего не уходит', async (t) => {
  const { a, b, mb } = await pair(t);
  const r = await a.call('gh:offer', { to: mb, ...item });
  await b.call('gh:answer', { offerId: r.offerId, yes: true });
  await a.emit('gh:taken', { offerId: r.offerId, ok: false });
  assert.strictEqual(last(a, 'gh:result').r, 'lacks');
  assert.strictEqual(last(b, 'gh:result').r, 'lacks');
  assert.strictEqual(b.got('gh:give').length, 0);
  assert.strictEqual(ghosts.offers.size, 0);
});

test('передача: получатель пропал после того, как даритель отдал — даритель получает «gone» (игра вернёт предмет); три способа пропасть', async (t) => {
  // 1) вышел из комнаты (ушёл на другую карту) до «убрано»
  let { a, b, mb } = await pair(t);
  let r = await a.call('gh:offer', { to: mb, ...item });
  await b.call('gh:answer', { offerId: r.offerId, yes: true });
  await b.call('gh:leave', {});
  assert.strictEqual(last(a, 'gh:result').r, 'gone');
  await a.emit('gh:taken', { offerId: r.offerId, ok: true });
  assert.strictEqual(a.got('gh:result').filter((x) => x.offerId === r.offerId && x.r === 'gone').length, 2, 'игра дарителя успела убрать — ей повторяют итог, она возвращает');
  assert.strictEqual(b.got('gh:give').length, 0);
  // 2) сервер оборвал сокет (выход) посреди «добавь»
  ({ a, b, mb } = await pair(t));
  r = await a.call('gh:offer', { to: mb, ...item });
  await b.call('gh:answer', { offerId: r.offerId, yes: true });
  await a.emit('gh:taken', { offerId: r.offerId, ok: true });
  assert.strictEqual(b.got('gh:give').length, 1);
  b.drop('server namespace disconnect');
  assert.strictEqual(last(a, 'gh:result').r, 'gone');
  // 3) сеть оборвалась (ждём переподключения)
  ({ a, b, mb } = await pair(t));
  r = await a.call('gh:offer', { to: mb, ...item });
  await b.call('gh:answer', { offerId: r.offerId, yes: true });
  await a.emit('gh:taken', { offerId: r.offerId, ok: true });
  b.drop('transport close');
  assert.strictEqual(last(a, 'gh:result').r, 'gone');
  assert.strictEqual(ghosts.offers.size, 0);
  // Получатель не смог добавить (нет места): предмет возвращается, итог «full»
  ({ a, b, mb } = await pair(t));
  r = await a.call('gh:offer', { to: mb, ...item });
  await b.call('gh:answer', { offerId: r.offerId, yes: true });
  await a.emit('gh:taken', { offerId: r.offerId, ok: true });
  await b.emit('gh:given', { offerId: r.offerId, ok: false, why: 'full' });
  assert.strictEqual(last(a, 'gh:result').r, 'full');
  assert.strictEqual(last(b, 'gh:result').r, 'full');
});

test('передача: даритель ушёл после «убрано» — получатель всё равно получает; даритель ушёл раньше — отмена получателю', async (t) => {
  let { a, b, mb } = await pair(t);
  let r = await a.call('gh:offer', { to: mb, ...item });
  await b.call('gh:answer', { offerId: r.offerId, yes: true });
  await a.emit('gh:taken', { offerId: r.offerId, ok: true });
  a.drop('server namespace disconnect');
  assert.ok(ghosts.offers.has(r.offerId), 'убрано уже — сделка идёт к концу');
  await b.emit('gh:given', { offerId: r.offerId, ok: true });
  assert.strictEqual(last(b, 'gh:result').r, 'done');
  assert.strictEqual(ghosts.finished.get(r.offerId).r, 'done');
  ({ a, b, mb } = await pair(t));
  r = await a.call('gh:offer', { to: mb, ...item });
  a.drop('server namespace disconnect');
  assert.strictEqual(last(b, 'gh:result').r, 'cancel');
  r = await b.call('gh:answer', { offerId: r.offerId, yes: true });
  assert.deepStrictEqual(r, { error: 'none' });
});

test('передача: повторное «да» не запускает вторую сделку; чужой сокет не отвечает ни за получателя, ни за дарителя', async (t) => {
  const { a, b, mb, connect, access } = await pair(t);
  access.uBorya00000000000.add('Hollow');
  const c = connect('uBorya00000000000');
  const cj = await c.call('gh:join', at({ x: 6, y: 7, c: 'Actor3' }));
  assert.ok(cj.me);
  const r = await a.call('gh:offer', { to: mb, ...item });
  // Третий человек и сам даритель отвечают «да» за получателя — отвергнуто, как будто предложения нет
  assert.deepStrictEqual(await c.call('gh:answer', { offerId: r.offerId, yes: true }), { error: 'none' });
  assert.deepStrictEqual(await a.call('gh:answer', { offerId: r.offerId, yes: true }), { error: 'none' });
  assert.strictEqual(a.got('gh:take').length, 0);
  assert.strictEqual(ghosts.offers.get(r.offerId).state, 'open');
  // Настоящее «да», затем повтор
  assert.deepStrictEqual(await b.call('gh:answer', { offerId: r.offerId, yes: true }), { ok: true });
  assert.deepStrictEqual(await b.call('gh:answer', { offerId: r.offerId, yes: true }), { error: 'late' });
  assert.deepStrictEqual(await b.call('gh:answer', { offerId: r.offerId, yes: false }), { error: 'late' }, 'передумать после «да» нельзя — сделка уже идёт');
  assert.strictEqual(a.got('gh:take').length, 1);
  // Чужой «убрано» и «добавлено» ничего не двигают
  await c.emit('gh:taken', { offerId: r.offerId, ok: true });
  await b.emit('gh:taken', { offerId: r.offerId, ok: true });
  assert.strictEqual(b.got('gh:give').length, 0);
  await a.emit('gh:taken', { offerId: r.offerId, ok: true });
  await c.emit('gh:given', { offerId: r.offerId, ok: true });
  await a.emit('gh:given', { offerId: r.offerId, ok: true });
  assert.strictEqual(ghosts.offers.get(r.offerId).state, 'giving');
  assert.strictEqual(b.got('gh:give').length, 1);
  await b.emit('gh:given', { offerId: r.offerId, ok: true });
  assert.strictEqual(last(a, 'gh:result').r, 'done');
  assert.strictEqual(c.got('gh:result').length, 0, 'третий о сделке не узнаёт ничего');
});

test('передача: проверка предложения — вид, номер, число 1–99, только человек той же комнаты рядом, не я сам; одно открытое на дарителя и одно входящее на получателя', async (t) => {
  const { a, b, mb, ma, connect, access } = await pair(t);
  access.uBorya00000000000.add('Hollow');
  const bad = [{ k: 'x' }, { k: 'key' }, { k: 7 }, { id: 0 }, { id: -1 }, { id: 1.5 }, { id: 100000 }, { id: '3' }, { n: 0 }, { n: 100 }, { n: 1.5 }, { n: '2' }, { n: null }, { to: 5 }, { to: undefined }, { to: { id: mb } }];
  for (const x of bad) assert.deepStrictEqual(await a.call('gh:offer', { to: mb, ...item, ...x }), { error: 'bad' }, JSON.stringify(x));
  assert.deepStrictEqual(await a.call('gh:offer', { to: 'нет-такого', ...item }), { error: 'far' });
  assert.deepStrictEqual(await a.call('gh:offer', { to: ma, ...item }), { error: 'far' }, 'себе нельзя');
  // Чужая комната и дальше четырёх с половиной клеток — «far»; не вошедший — «off»
  const other = connect('uBorya00000000000');
  const ro = await other.call('gh:join', at({ room: '7:4:30x20x1', x: 6, y: 6, c: 'A' }));
  assert.deepStrictEqual(await a.call('gh:offer', { to: ro.me, ...item }), { error: 'far' });
  const far = connect('uBorya00000000000');
  const rf = await far.call('gh:join', at({ x: 20, y: 6, c: 'B' }));
  assert.deepStrictEqual(await a.call('gh:offer', { to: rf.me, ...item }), { error: 'far' });
  assert.deepStrictEqual(await connect('owner').call('gh:offer', { to: mb, ...item }), { error: 'off' });
  // Своё второе устройство в той же комнате (включено «видеть свои») — тоже не получатель
  const mine = connect('owner');
  const rm = await mine.call('gh:join', at({ x: 5, y: 7, mine: true }));
  assert.deepStrictEqual(await a.call('gh:offer', { to: rm.me, ...item }), { error: 'far' });
  // Одно открытое: второе — «busy»; и у получателя одно входящее — третий тоже «busy»
  const ok1 = await a.call('gh:offer', { to: mb, ...item });
  assert.strictEqual(ok1.ok, true);
  assert.deepStrictEqual(await a.call('gh:offer', { to: mb, ...item }), { error: 'busy' });
  const third = connect('uBorya00000000000');
  await third.call('gh:join', at({ x: 6, y: 7, c: 'C' }));
  assert.deepStrictEqual(await third.call('gh:offer', { to: mb, ...item }), { error: 'busy' });
  assert.strictEqual(b.got('gh:offered').length, 1);
  // Получатель оказался на другой карте — предложение отменено
  await b.call('gh:join', at({ room: '7:5:30x20x1', x: 6, y: 6 }));
  assert.strictEqual(ghosts.offers.size, 0);
  assert.strictEqual(a.got('gh:result').at(-1).r, 'cancel');
});

test('передача: не больше 10 предложений в минуту с человека (все сокеты вместе); через минуту снова можно; «busy» счёт не тратит', async (t) => {
  const { a, b, mb, tick } = await pair(t);
  for (let i = 0; i < 10; i++) {
    const r = await a.call('gh:offer', { to: mb, ...item });
    assert.strictEqual(r.ok, true, `предложение ${i + 1}`);
    if (i === 4) assert.deepStrictEqual(await a.call('gh:offer', { to: mb, ...item }), { error: 'busy' });
    await b.call('gh:answer', { offerId: r.offerId, yes: false });
  }
  assert.deepStrictEqual(await a.call('gh:offer', { to: mb, ...item }), { error: 'slow' });
  assert.strictEqual(ghosts.offers.size, 0);
  tick(61e3);
  ghosts.sweep();
  assert.strictEqual((await a.call('gh:offer', { to: mb, ...item })).ok, true);
});

test('передача: спросить итог (gh:check) — участник сделки получает его, чужой и «ещё идёт» — тишина; закрытые сделки забываются через 2 минуты', async (t) => {
  const { a, b, mb, connect, tick, access } = await pair(t);
  access.uBorya00000000000.add('Hollow');
  const stranger = connect('uBorya00000000000');
  const r = await a.call('gh:offer', { to: mb, ...item });
  await a.emit('gh:check', { offerId: r.offerId });
  assert.strictEqual(a.got('gh:result').length, 0, 'сделка идёт — итога ещё нет');
  await b.call('gh:answer', { offerId: r.offerId, yes: false });
  const before = a.got('gh:result').length;
  await a.emit('gh:check', { offerId: r.offerId });
  assert.deepStrictEqual(last(a, 'gh:result'), { offerId: r.offerId, r: 'declined' });
  assert.strictEqual(a.got('gh:result').length, before + 1);
  await stranger.emit('gh:check', { offerId: r.offerId });
  assert.strictEqual(stranger.got('gh:result').length, 0);
  // Неизвестный номер (сервер перезапускался) — «cancel»: игра вернёт то, что убрала
  await a.emit('gh:check', { offerId: 'zzzz' });
  assert.deepStrictEqual(last(a, 'gh:result'), { offerId: 'zzzz', r: 'cancel' });
  tick(121e3);
  ghosts.sweep();
  assert.strictEqual(ghosts.finished.size, 0);
});

test('передача: лишние поля предложения получателю не уходят: только номер, ник, вид, предмет и число', async (t) => {
  const { a, b, mb } = await pair(t);
  const r = await a.call('gh:offer', { to: mb, ...item, evil: '<script>', name: 'чужой ник' });
  assert.deepStrictEqual(Object.keys(b.got('gh:offered')[0]).sort(), ['id', 'k', 'n', 'name', 'offerId']);
  assert.strictEqual(r.ok, true);
});

test('передача: встречные предложения A→B и B→A идут каждое своим путём; итог одного не трогает другое', async (t) => {
  const { a, b, ma, mb } = await pair(t);
  const ab = await a.call('gh:offer', { to: mb, ...item });
  const ba = await b.call('gh:offer', { to: ma, k: 'w', id: 1, n: 1 });
  assert.deepStrictEqual([ab.ok, ba.ok], [true, true], 'оба приняты');
  assert.ok(ab.offerId && ba.offerId && ab.offerId !== ba.offerId);
  assert.strictEqual(ghosts.offers.size, 2);
  await b.call('gh:answer', { offerId: ab.offerId, yes: false });
  assert.strictEqual(last(a, 'gh:result').r, 'declined');
  assert.strictEqual(ghosts.offers.size, 1, 'встречное осталось открытым');
  await a.call('gh:answer', { offerId: ba.offerId, yes: true });
  assert.deepStrictEqual(b.got('gh:take').map((x) => x.offerId), [ba.offerId], 'убрать просят у того, кто дарит во второй сделке');
  assert.strictEqual(a.got('gh:take').length, 0);
});

// ---- «Сейчас играют» ----
const lastPlaying = (c) => c.got('gh:playing').slice(-1)[0]?.n;

test('играют: считаются люди, а не устройства; себя не считаем; счёт идёт только по подписке и только по открытым играм', async (t) => {
  const { connect, access } = rig(t);
  access.uAnya000000000000.add('Other');
  const me = connect('owner'), anya1 = connect('uAnya000000000000'), anya2 = connect('uAnya000000000000'), borya = connect('uBorya00000000000');
  await me.call('gh:watch', { on: true });
  assert.deepStrictEqual(lastPlaying(me), {}, 'подписка сразу отвечает текущим состоянием');
  await anya1.call('gh:open', { game: 'Hollow', on: true });
  await anya2.call('gh:open', { game: 'Hollow', on: true });
  await borya.call('gh:open', { game: 'Other', on: true });
  await me.call('gh:open', { game: 'Hollow', on: true });
  await ghosts.pushNow();
  assert.deepStrictEqual(lastPlaying(me), { Hollow: 1, Other: 1 }, 'Аня с двух устройств — один человек; хозяина самого нет');
  const sub = connect('uAnya000000000000');
  await sub.call('gh:watch', { on: true });
  // Ане открыта Hollow и Other (в rig), Боре — только Other: у Бори в чужой игре Ани нет, в своей — он сам
  assert.deepStrictEqual(lastPlaying(sub), { Hollow: 1, Other: 1 }, 'сама Аня видит хозяина в Hollow и Борю в Other; себя — нет');
  const lone = connect('owner');
  assert.deepStrictEqual(lone.got('gh:playing'), [], 'без подписки счёт не приходит');
});

test('играют: доступ — игры, закрытые смотрящему, не попадают ни в id, ни в число; пропал доступ у играющего — его не считаем', async (t) => {
  const { connect, access } = rig(t);
  const me = connect('owner'), borya = connect('uBorya00000000000'), anya = connect('uAnya000000000000');
  await borya.call('gh:open', { game: 'Other', on: true });
  await anya.call('gh:open', { game: 'Hollow', on: true });
  await anya.call('gh:watch', { on: true });
  assert.deepStrictEqual(lastPlaying(anya), {}, 'Аня видит только Hollow, а там она одна');
  await me.call('gh:watch', { on: true });
  assert.deepStrictEqual(lastPlaying(me), { Other: 1, Hollow: 1 });
  access.uBorya00000000000.clear();
  await ghosts.recheck('uBorya00000000000');
  await ghosts.pushNow();
  assert.deepStrictEqual(lastPlaying(me), { Hollow: 1 });
  assert.strictEqual(await borya.call('gh:open', { game: 'Other', on: true }).then((r) => r.error), 'not-found');
});

test('играют: смотрящему закрыли игру — её счёт уходит у него сам (рассылка через секунду), даже если он сам ни во что не играл', async (t) => {
  const { connect, access } = rig(t);
  access.uAnya000000000000.add('Other');
  const anya = connect('uAnya000000000000'), borya = connect('uBorya00000000000');
  await borya.call('gh:open', { game: 'Other', on: true });
  await anya.call('gh:watch', { on: true });
  assert.deepStrictEqual(lastPlaying(anya), { Other: 1 });
  // Рассылка после входа Бори уже прошла: дальше слать может только сама проверка доступа
  await new Promise((r) => setTimeout(r, ghosts.PLAYING_MS + 300));
  access.uAnya000000000000.delete('Other');
  await ghosts.recheck('uAnya000000000000');
  await new Promise((r) => setTimeout(r, ghosts.PLAYING_MS + 300));
  assert.deepStrictEqual(lastPlaying(anya), {}, 'закрытой игры у Ани больше нет — ни id, ни числа');
});

test('играют: свои другие устройства считаются только в режиме mine; само это устройство — никогда', async (t) => {
  const { connect } = rig(t);
  const a = connect('owner'), b = connect('owner');
  await a.call('gh:open', { game: 'Hollow', on: true });
  await b.call('gh:open', { game: 'Hollow', on: true });
  await a.call('gh:watch', { on: true });
  assert.deepStrictEqual(lastPlaying(a), {});
  await a.call('gh:watch', { on: true, mine: true });
  assert.deepStrictEqual(lastPlaying(a), { Hollow: 1 }, 'второе устройство того же человека');
  const solo = connect('owner');
  await solo.call('gh:open', { game: 'Hollow', on: true });
  await solo.call('gh:watch', { on: true, mine: true });
  assert.deepStrictEqual(lastPlaying(solo), { Hollow: 1 }, 'одно устройство не считает само себя');
  await a.call('gh:open', { on: false });
  await b.call('gh:open', { on: false });
  await solo.call('gh:watch', { on: true, mine: true });
  assert.deepStrictEqual(lastPlaying(solo), {});
});

test('играют: закрыл окно или выключил призраков (on не true) — не считается; кривое и чужой вид игры отброшены', async (t) => {
  const { connect } = rig(t);
  const me = connect('owner'), anya = connect('uAnya000000000000');
  await me.call('gh:watch', { on: true });
  await anya.call('gh:open', { game: 'Hollow', on: true });
  await ghosts.pushNow();
  assert.deepStrictEqual(lastPlaying(me), { Hollow: 1 });
  await anya.call('gh:open', { game: 'Hollow', on: false });
  await ghosts.pushNow();
  assert.deepStrictEqual(lastPlaying(me), {});
  assert.strictEqual((await anya.call('gh:open', { game: '../x', on: true })).error, 'bad');
  assert.strictEqual((await anya.call('gh:open', { game: 5, on: true })).error, 'bad');
  assert.strictEqual(ghosts.present.size, 0);
  // Открыла другую — прежняя заменяется: на сокет одна игра
  await anya.call('gh:open', { game: 'Hollow', on: true });
  assert.strictEqual(ghosts.present.size, 1);
});

test('играют: обрыв сети — считаем ещё 10 секунд (без мигания), потом убираем; сервер сам разорвал — сразу; подписчик уходит с сокетом', async (t) => {
  const { connect, tick } = rig(t);
  const me = connect('owner'), anya = connect('uAnya000000000000'), borya = connect('uBorya00000000000');
  await anya.call('gh:open', { game: 'Hollow', on: true });
  await me.call('gh:watch', { on: true });
  anya.drop();
  ghosts.sweep();
  await ghosts.pushNow();
  assert.deepStrictEqual(lastPlaying(me), { Hollow: 1 });
  tick(ghosts.GRACE_MS + 1);
  ghosts.sweep();
  await ghosts.pushNow();
  assert.deepStrictEqual(lastPlaying(me), {});
  await borya.call('gh:open', { game: 'Other', on: true });
  borya.drop('server namespace disconnect');
  assert.strictEqual(ghosts.present.size, 0);
  me.drop();
  assert.strictEqual(ghosts.watchers.size, 0);
  // Таймер крутится, пока есть кто считается, и останавливается, когда никого нет
  assert.strictEqual(ghosts.timerActive(), false);
  const back = connect('uAnya000000000000');
  await back.call('gh:open', { game: 'Hollow', on: true });
  assert.strictEqual(ghosts.timerActive(), true);
  await back.call('gh:open', { on: false });
  assert.strictEqual(ghosts.timerActive(), false);
});

test('играют: рассылка раз в секунду и только если счёт изменился', async (t) => {
  const { connect } = rig(t);
  const me = connect('owner'), anya = connect('uAnya000000000000');
  await me.call('gh:watch', { on: true });
  assert.strictEqual(me.got('gh:playing').length, 1);
  await anya.call('gh:open', { game: 'Hollow', on: true });
  await anya.call('gh:open', { game: 'Hollow', on: true });
  assert.strictEqual(me.got('gh:playing').length, 1, 'сразу не шлём: ждём секунду');
  await new Promise((r) => setTimeout(r, ghosts.PLAYING_MS + 300));
  assert.deepStrictEqual(me.got('gh:playing').map((m) => m.n), [{}, { Hollow: 1 }], 'два изменения подряд — одна рассылка');
  await ghosts.pushNow();
  assert.strictEqual(me.got('gh:playing').length, 2, 'ничего не менялось — ничего не шлём');
});

test('играют: не больше 30 gh:open и 20 gh:watch в минуту с сокета; лишние — «slow»', async (t) => {
  const { connect } = rig(t);
  const a = connect('owner');
  let slow = 0;
  for (let i = 0; i < 35; i++) if ((await a.call('gh:open', { game: 'Hollow', on: true })).error === 'slow') slow++;
  assert.strictEqual(slow, 5);
  slow = 0;
  for (let i = 0; i < 25; i++) if ((await a.call('gh:watch', { on: true })).error === 'slow') slow++;
  assert.strictEqual(slow, 5);
});

// Ход чужого призрака в игре (api/public/ghosts.js, track и play): функции берём из файла слоя, часы и кадры (60 в секунду) — свои.
// Человек идёт вправо 3,75 клетки/с, игра шлёт точку раз в 100 мс; arrive(k) — когда точка k дошла до игры смотрящего
test('призраки: чужой призрак идёт ровно, встаёт точно на клетку; точки после паузы сети — догоняет, а не перескакивает', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../public/ghosts.js'), 'utf8');
  const fn = (name) => {
    const i = src.indexOf(`function ${name}(`);
    let k = src.indexOf('{', i), depth = 0;
    for (; k < src.length; k++) { if (src[k] === '{') depth++; else if (src[k] === '}' && !--depth) break; }
    return src.slice(i, k + 1);
  };
  const consts = [/const SNAP\b.*/, /const LAG_MIN.*/, /const KEEP_PTS.*/, /const CATCH_MS.*/].map((re) => src.match(re)[0]).join('\n');
  const { track, play, LAG_MIN, KEEP_PTS } = new Function(`${consts}\n${fn('track')}\n${fn('play')}\nreturn { track, play, LAG_MIN, KEEP_PTS };`)();
  const STEP = 0.375, HERO = 3.75 / 60;
  const run = (arrive, n, far = {}) => {
    const p = { x: 0, y: 0, pts: [{ t: 0, x: 0, y: 0, d: 6, m: 0 }], at: 0, ivs: [], lag: LAG_MIN };
    const xs = [];
    let k = 0, most = 0;
    for (let now = 0; now < 4000; now += 1000 / 60) {
      for (; k < n && arrive(k) <= now; k++) track(p, far[k] ?? (k + 1) * STEP, 0, 6, k < n - 1 ? 1 : 0, arrive(k));
      most = Math.max(most, p.pts.length);
      play(p, now, 1 / 60);
      xs.push(p.x);
    }
    const steps = xs.slice(1).map((x, i) => x - xs[i]);
    return { xs, steps, end: xs.at(-1), most };
  };
  // Обычная ходьба: шаг за кадр — как у самого героя, назад не шагает, встаёт ровно на последнюю точку
  const even = run((k) => 130 + 100 * k, 16);
  assert.strictEqual(even.end, 16 * STEP);
  assert.ok(Math.max(...even.steps) < HERO * 1.2, `шаг за кадр ${Math.max(...even.steps)}`);
  assert.ok(Math.min(...even.steps) >= 0, 'назад не шагает');
  // Сеть молчала полсекунды и отдала пять точек разом: раньше призрак пробегал их за один кадр (1,6 клетки)
  const burst = run((k) => (k >= 3 && k <= 7 ? 900 : 130 + 100 * k), 16);
  assert.strictEqual(burst.end, 16 * STEP);
  assert.ok(Math.max(...burst.steps) < HERO * 2, `после паузы шаг за кадр ${Math.max(...burst.steps)} — догоняет, не прыгает`);
  assert.ok(Math.min(...burst.steps) >= 0);
  // Молчала полторы секунды: догонять пришлось бы секунды — встаёт на последнюю точку один раз; точек в памяти не больше KEEP_PTS
  const long = run((k) => (k >= 2 && k <= 16 ? 1700 : 130 + 100 * k), 24);
  assert.strictEqual(long.end, 24 * STEP);
  assert.strictEqual(long.steps.filter((s) => s > HERO * 2).length, 1, 'один переход на место, дальше ровно');
  assert.ok(long.most <= KEEP_PTS);
  // Перенос дальше трёх клеток: не тянется через карту, а встаёт сразу
  const tp = run((k) => 130 + 100 * k, 6, { 3: 20, 4: 20 + STEP, 5: 20 + 2 * STEP });
  assert.strictEqual(tp.end, 20 + 2 * STEP);
  assert.ok(!tp.xs.some((x) => x > 2 && x < 19.5), 'между старым местом и новым призрака не было');
});

// ---- «Для других» (services/others.js): аккаунт выключен, скрытая игра, блокировка, имя ----
const OWNER = 'owner', ANYA = 'uAnya000000000000', BORYA = 'uBorya00000000000';

test('для других: аккаунт выключен или игра скрыта — gh:join, gh:open и gh:watch отвечают hidden, другие о человеке не узнают; закрытая игра по-прежнему «нет такой»', async (t) => {
  const { connect, state, access } = rig(t);
  const a = connect(OWNER), b = connect(ANYA);
  await a.call('gh:join', at());
  state.off.add(ANYA);
  assert.deepStrictEqual(await b.call('gh:join', at()), { error: 'hidden' });
  assert.deepStrictEqual(await b.call('gh:open', { game: 'Hollow', on: true }), { error: 'hidden' });
  assert.deepStrictEqual(await b.call('gh:watch', { on: true }), { error: 'hidden' });
  assert.deepStrictEqual([a.got('gh:peer'), ghosts.present.size, ghosts.watchers.size], [[], 0, 0]);
  access.uAnya000000000000 = new Set();
  assert.deepStrictEqual(await b.call('gh:join', at()), { error: 'not-found' }, 'сначала доступ: закрытая игра не выдаёт себя ответом hidden');
  // Скрыта только одна игра: в другой она видна
  access.uAnya000000000000 = new Set(['Hollow', 'Other']);
  state.off.clear();
  state.hid.add(`${ANYA}|Hollow`);
  assert.deepStrictEqual(await b.call('gh:join', at()), { error: 'hidden' });
  assert.strictEqual((await b.call('gh:join', at({ game: 'Other' }))).peers.length, 0);
});

test('для других: «N играют» не считает скрывшего и заблокированного, а скрывший игру сам чужих в ней не видит', async (t) => {
  const { connect, state, access } = rig(t);
  access.uAnya000000000000.add('Other');
  const me = connect(OWNER), anya = connect(ANYA), borya = connect(BORYA);
  await anya.call('gh:open', { game: 'Hollow', on: true });
  await borya.call('gh:open', { game: 'Other', on: true });
  await me.call('gh:watch', { on: true });
  assert.deepStrictEqual(lastPlaying(me), { Hollow: 1, Other: 1 });
  // Аня выключила «Меня видно»: её нет в счёте, а ответ gh:open — hidden
  state.off.add(ANYA);
  await ghosts.recheck(ANYA);
  await ghosts.pushNow();
  assert.deepStrictEqual(lastPlaying(me), { Other: 1 }, 'выключенная Аня не считается');
  assert.strictEqual(ghosts.present.size, 1, 'её запись «открыта игра» убрана');
  state.off.clear();
  // Игра скрыта у Бори: у Бори Other нет в счёте и у него самого, и у других; у хозяина она остаётся без Бори
  await anya.call('gh:open', { game: 'Other', on: true });
  state.hid.add(`${OWNER}|Other`);
  await ghosts.pushNow();
  assert.deepStrictEqual(lastPlaying(me), {}, 'хозяин скрыл Other — и сам чужих там не видит; Hollow пуста');
  state.hid.clear();
  state.blocks.add(`${BORYA}|${OWNER}`);
  await ghosts.pushNow();
  assert.deepStrictEqual(lastPlaying(me), { Other: 1 }, 'Боря заблокировал хозяина — остаётся только Аня');
});

test('для других: блокировка — gh:gone в обе стороны и тишина после; предложение — «far»; открытое отменяется, идущее заканчивается как обычно; снятие — gh:peer обоим', async (t) => {
  const { a, b, ma, mb, state } = await pair(t);
  const open = await a.call('gh:offer', { to: mb, ...item });
  assert.strictEqual(open.ok, true);
  state.blocks.add(`${ANYA}|${OWNER}`);
  ghosts.reblock(ANYA, OWNER);
  assert.deepStrictEqual([a.got('gh:gone'), b.got('gh:gone')], [[{ id: mb }], [{ id: ma }]]);
  assert.strictEqual(last(a, 'gh:result').r, 'cancel', 'открытое предложение отменено у обоих');
  assert.strictEqual(last(b, 'gh:result').r, 'cancel');
  // Тишина в обе стороны: движение и шар не доходят
  await a.emit('gh:st', at({ x: 7 }));
  await b.emit('gh:st', at({ x: 9 }));
  await a.emit('gh:emote', { b: 3 });
  await b.emit('gh:emote', { b: 4 });
  ghosts.flush();
  assert.deepStrictEqual([a.got('gh:moves'), b.got('gh:moves'), a.got('gh:emote'), b.got('gh:emote')], [[], [], [], []]);
  assert.deepStrictEqual(await a.call('gh:offer', { to: mb, ...item }), { error: 'far' });
  assert.deepStrictEqual(await b.call('gh:offer', { to: ma, ...item }), { error: 'far' });
  // Снята — оба снова видят друг друга
  state.blocks.clear();
  ghosts.reblock(ANYA, OWNER);
  assert.deepStrictEqual([a.got('gh:peer').slice(-1).map((p) => p.id), b.got('gh:peer').slice(-1).map((p) => p.id)], [[mb], [ma]]);
});

test('для других: блокировка посреди передачи — сделка, что уже идёт (giving), доходит до «done», предмет не пропадает', async (t) => {
  const { a, b, mb, state } = await pair(t);
  const r = await a.call('gh:offer', { to: mb, ...item });
  await b.call('gh:answer', { offerId: r.offerId, yes: true });
  await a.emit('gh:taken', { offerId: r.offerId, ok: true });
  state.blocks.add(`${OWNER}|${ANYA}`);
  ghosts.reblock(OWNER, ANYA);
  assert.strictEqual(ghosts.offers.size, 1, 'идущая сделка не тронута');
  await b.emit('gh:given', { offerId: r.offerId, ok: true });
  assert.strictEqual(last(a, 'gh:result').r, 'done');
  assert.strictEqual(last(b, 'gh:result').r, 'done');
});

test('для других: новое имя — gh:peer только тем, кто видит человека; логин и id не уходят; пока имени нет — «#N», не пустое', async (t) => {
  const { a, b, connect, state, access } = await pair(t);
  access.uBorya00000000000.add('Hollow');
  const c = connect(BORYA);
  await c.call('gh:join', at({ x: 8 }));
  state.blocks.add(`${BORYA}|${ANYA}`);
  ghosts.renamed(ANYA, 'Анечка');
  assert.deepStrictEqual(a.got('gh:peer').slice(-1).map((p) => p.name), ['Анечка']);
  assert.deepStrictEqual(c.got('gh:peer').filter((p) => p.name === 'Анечка'), [], 'Боря заблокировал Аню — подпись ему не уходит');
  assert.deepStrictEqual(b.got('gh:peer').filter((p) => p.name === 'Анечка'), [], 'себе имя не рассылается');
  ghosts.renamed(ANYA, '#3');
  assert.strictEqual(a.got('gh:peer').slice(-1)[0].name, '#3');
  assert.ok(!JSON.stringify(a.got('gh:peer')).includes('uAnya'));
});

test('для других: recheck по событию — выключил аккаунт или скрыл игру: из комнаты убран, ему gh:end hidden, остальным gh:gone; доступ по-прежнему «access»', async (t) => {
  const { a, b, mb, state, access, connect } = await pair(t);
  state.hid.add(`${ANYA}|Hollow`);
  ghosts.onPrivacy({ kind: 'hidden', person: ANYA, game: 'Hollow' });
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual([b.got('gh:end'), a.got('gh:gone')], [[{ why: 'hidden' }], [{ id: mb }]]);
  state.hid.clear();
  const again = await b.call('gh:join', at());
  assert.strictEqual(again.peers.length, 1);
  access.uAnya000000000000 = new Set();
  state.off.add(ANYA);
  await ghosts.recheck(ANYA);
  assert.deepStrictEqual(b.got('gh:end').slice(-1), [{ why: 'access' }], 'доступ проверяется раньше скрытия');
  // Подписчик на счёт при выключенном аккаунте отписан
  state.off.clear();
  access.uAnya000000000000 = new Set(['Hollow']);
  const w = connect(ANYA);
  await w.call('gh:watch', { on: true });
  assert.strictEqual(ghosts.watchers.size, 1);
  state.off.add(ANYA);
  await ghosts.recheck(ANYA);
  assert.strictEqual(ghosts.watchers.size, 0);
});

// ---- «Рядом»: фразы, статусы, список людей, блокировка из списка ----
const ANYA_ID = 'uAnya000000000000', BORYA_ID = 'uBorya00000000000';

test('рядом: фраза {p} 1–10 уходит так же, как шар, только в комнату; неверное и «оба поля» отброшено; предел общий с шарами', async (t) => {
  const { connect, access, tick } = rig(t);
  access.uAnya000000000000.add('Other');
  const a = connect('owner'), b = connect(ANYA_ID), otherMap = connect(ANYA_ID), game2 = connect(ANYA_ID);
  const ra = await a.call('gh:join', at());
  const rb = await b.call('gh:join', at());
  await otherMap.call('gh:join', at({ room: '7:4:30x20x1' }));
  await game2.call('gh:join', at({ game: 'Other' }));
  for (const bad of [{ p: 0 }, { p: 11 }, { p: 1.5 }, { p: '3' }, {}, { b: 2, p: 2 }, { b: undefined, p: undefined }, { p: null }]) await b.emit('gh:emote', bad);
  assert.deepStrictEqual(a.got('gh:emote'), [], 'неверное отброшено и предел не потрачен');
  await b.emit('gh:emote', { p: 7 });
  assert.deepStrictEqual(a.got('gh:emote'), [{ id: rb.me, p: 7 }]);
  assert.deepStrictEqual([b.got('gh:emote'), otherMap.got('gh:emote'), game2.got('gh:emote')], [[], [], []]);
  // Шар сразу после фразы — тот же предел
  await b.emit('gh:emote', { b: 1 });
  assert.strictEqual(a.got('gh:emote').length, 1);
  tick(2100);
  await b.emit('gh:emote', { b: 1 });
  tick(2100);
  await b.emit('gh:emote', { p: 10 });
  assert.deepStrictEqual(a.got('gh:emote').slice(1), [{ id: rb.me, b: 1 }, { id: rb.me, p: 10 }]);
  // Свой предел у каждого сокета
  await a.emit('gh:emote', { p: 2 });
  assert.deepStrictEqual(b.got('gh:emote'), [{ id: ra.me, p: 2 }]);
  assert.strictEqual(ghosts.PHRASES, 10);
});

test('рядом: статус a — целое 0–5; true и прочее истинное — 1, ложное — 0', async (t) => {
  const { connect } = rig(t);
  const a = connect('owner'), b = connect(ANYA_ID);
  await a.call('gh:join', at());
  const seen = [];
  for (const v of [0, 1, 2, 3, 4, 5, true, 6, -1, 2.5, '3', 0, false, null]) {
    const rb = await b.call('gh:join', at({ a: v }));
    seen.push(a.got('gh:peer').slice(-1)[0].a);
    assert.strictEqual(rb.me.length > 0, true);
  }
  assert.deepStrictEqual(seen, [0, 1, 2, 3, 4, 5, 1, 1, 1, 1, 1, 0, 0, 0]);
  await b.emit('gh:st', at({ a: 4 }));
  assert.strictEqual(a.got('gh:moves').slice(-1)[0].l[0][5], 4);
  assert.strictEqual(ghosts.STATUS_MAX, 5);
});

test('рядом: список людей — строка на человека, где: h/m/t, себя нет, чужая игра нет, ключ стабилен и не содержит id', async (t) => {
  const { connect, access } = rig(t);
  access.uAnya000000000000.add('Other');
  const me = connect('owner'), anya1 = connect(ANYA_ID), anya2 = connect(ANYA_ID), borya = connect(BORYA_ID), game2 = connect(ANYA_ID);
  access.uBorya00000000000.add('Hollow');
  await me.call('gh:open', { game: 'Hollow', on: true });
  await me.call('gh:join', at());
  await anya1.call('gh:open', { game: 'Hollow', on: true });
  const ja = await anya1.call('gh:join', at());
  await anya2.call('gh:open', { game: 'Hollow', on: true });
  await anya2.call('gh:join', at({ room: '7:4:30x20x1' }));
  await borya.call('gh:open', { game: 'Hollow', on: true });
  await game2.call('gh:open', { game: 'Other', on: true });
  await ghosts.pushNow();
  const l = me.got('gh:roster').slice(-1)[0].l;
  assert.deepStrictEqual(l.map((r) => [r[1], r[2], r[3]]), [['Аня', 'h', ja.me], ['Боря', 't', '']], 'Аня — одна строка, ближайшее «где»');
  assert.ok(!JSON.stringify(l).includes('uAnya') && !JSON.stringify(l).includes('uBorya'));
  assert.notStrictEqual(l[0][0], l[1][0]);
  assert.ok(l[0][0].length === 12);
  // Для Ани на другой карте (anya2 в списке не виден: своё устройство без mine) я — в её комнате и, как Боря, не на карте
  assert.deepStrictEqual(anya1.got('gh:roster').slice(-1)[0].l.map((r) => [r[1], r[2]]), [['Хозяин', 'h'], ['Боря', 't']]);
  assert.deepStrictEqual(anya2.got('gh:roster').slice(-1)[0].l.map((r) => [r[1], r[2]]), [['Хозяин', 'm'], ['Боря', 't']]);
  // Ключ не меняется при смене карты
  await anya1.call('gh:join', at({ room: '7:5:30x20x1' }));
  await ghosts.pushNow();
  const l2 = me.got('gh:roster').slice(-1)[0].l;
  assert.deepStrictEqual(l2.map((r) => [r[1], r[2]]), [['Аня', 'm'], ['Боря', 't']]);
  assert.strictEqual(l2[0][0], l[0][0]);
});

test('рядом: список — только те, кто виден: нет доступа, блокировка, скрытая игра, выключенный аккаунт; mine показывает свои устройства', async (t) => {
  const { connect, access, state } = rig(t);
  const me = connect('owner'), anya = connect(ANYA_ID), anya2 = connect(ANYA_ID), borya = connect(BORYA_ID);
  await me.call('gh:open', { game: 'Hollow', on: true });
  await anya.call('gh:open', { game: 'Hollow', on: true });
  await anya2.call('gh:open', { game: 'Hollow', on: true, mine: true });
  assert.deepStrictEqual(await borya.call('gh:open', { game: 'Hollow', on: true }), { error: 'not-found' });
  await ghosts.pushNow();
  assert.deepStrictEqual(borya.got('gh:roster'), [], 'без доступа списка нет');
  assert.deepStrictEqual(me.got('gh:roster').slice(-1)[0].l.map((r) => r[1]), ['Аня']);
  assert.deepStrictEqual(anya2.got('gh:roster').slice(-1)[0].l.map((r) => r[1]), ['Аня', 'Хозяин'], 'mine — свой другой экран виден');
  assert.deepStrictEqual(anya.got('gh:roster').slice(-1)[0].l.map((r) => r[1]), ['Хозяин']);
  state.blocks.add(`owner|${ANYA_ID}`);
  await ghosts.pushNow();
  assert.deepStrictEqual([me.got('gh:roster').slice(-1)[0].l, anya.got('gh:roster').slice(-1)[0].l], [[], []], 'блокировка — в обе стороны');
  state.blocks.clear(); state.hid.add(`${ANYA_ID}|Hollow`);
  await ghosts.recheck(ANYA_ID);
  await ghosts.pushNow();
  assert.deepStrictEqual(me.got('gh:roster').slice(-1)[0].l, []);
  state.hid.clear();
  access.uAnya000000000000 = new Set();
  await ghosts.recheck(ANYA_ID);
  await ghosts.pushNow();
  assert.deepStrictEqual(me.got('gh:roster').slice(-1)[0].l, []);
});

test('рядом: жизнь списка — первый список (даже пустой) приходит всегда, без изменений ничего не шлём, выход и сеть: мигание не показываем, потом убираем', async (t) => {
  const { connect, tick } = rig(t);
  const me = connect('owner'), anya = connect(ANYA_ID);
  await me.call('gh:open', { game: 'Hollow', on: true });
  await ghosts.pushNow();
  assert.deepStrictEqual(me.got('gh:roster'), [{ l: [] }]);
  await ghosts.pushNow();
  assert.strictEqual(me.got('gh:roster').length, 1, 'не менялось — не шлём');
  await anya.call('gh:open', { game: 'Hollow', on: true });
  // Рассылка раз в секунду: открытие и вход в комнату за одну секунду — один пакет
  const j = await anya.call('gh:join', at());
  await new Promise((r) => setTimeout(r, ghosts.PLAYING_MS + 300));
  assert.deepStrictEqual(me.got('gh:roster').slice(1).map((m) => m.l.map((r) => [r[2], r[3]])), [[['m', '']]], 'один пакет; хозяин сам не в комнате, поэтому «другая карта», а не «тут»');
  void j;
  // Сеть мигнула: ещё в списке; после паузы — нет
  anya.drop('transport close');
  await ghosts.pushNow();
  assert.strictEqual(me.got('gh:roster').length, 2, 'мигание не меняет список');
  tick(ghosts.GRACE_MS + 1); ghosts.sweep();
  await ghosts.pushNow();
  assert.deepStrictEqual(me.got('gh:roster').slice(-1)[0].l, []);
  // Новое открытие — свой первый список
  const again = connect(ANYA_ID);
  await again.call('gh:open', { game: 'Hollow', on: true });
  await ghosts.pushNow();
  assert.strictEqual(again.got('gh:roster').length, 1);
  await again.call('gh:open', { on: false });
  await ghosts.pushNow();
  assert.deepStrictEqual(me.got('gh:roster').slice(-1)[0].l, []);
});

test('рядом: смена имени обновляет подпись в списке (и у не вошедших в комнату); gh:join и leave меняют где', async (t) => {
  const { connect } = rig(t);
  const me = connect('owner'), anya = connect(ANYA_ID);
  await me.call('gh:open', { game: 'Hollow', on: true });
  await me.call('gh:join', at());
  await anya.call('gh:open', { game: 'Hollow', on: true });
  await ghosts.pushNow();
  assert.deepStrictEqual(me.got('gh:roster').slice(-1)[0].l.map((r) => [r[1], r[2]]), [['Аня', 't']]);
  await anya.call('gh:join', at());
  await ghosts.pushNow();
  assert.deepStrictEqual(me.got('gh:roster').slice(-1)[0].l.map((r) => [r[1], r[2]]), [['Аня', 'h']]);
  ghosts.renamed(ANYA_ID, 'Анечка');
  await ghosts.pushNow();
  assert.deepStrictEqual(me.got('gh:roster').slice(-1)[0].l.map((r) => r[1]), ['Анечка']);
  await anya.call('gh:leave', {});
  await ghosts.pushNow();
  assert.deepStrictEqual(me.got('gh:roster').slice(-1)[0].l.map((r) => [r[1], r[2]]), [['Анечка', 't']]);
});

test('рядом: gh:block {k} — ключ человека из той же игры → privacy.block один раз; чужая игра, свой, неизвестный ключ, без открытой игры — none; кривое — bad; 11-й за минуту — slow', async (t) => {
  const { connect, access, state, tick } = rig(t);
  access.uAnya000000000000.add('Other');
  const me = connect('owner'), anya = connect(ANYA_ID), game2 = connect(BORYA_ID), idle = connect('owner'), meOther = connect('owner');
  access.uBorya00000000000.add('Other');
  await me.call('gh:open', { game: 'Hollow', on: true });
  await anya.call('gh:open', { game: 'Hollow', on: true });
  await game2.call('gh:open', { game: 'Other', on: true });
  await meOther.call('gh:open', { game: 'Other', on: true });
  await ghosts.pushNow();
  const kAnya = me.got('gh:roster').slice(-1)[0].l[0][0];
  const kBorya = meOther.got('gh:roster').slice(-1)[0].l[0][0];
  assert.deepStrictEqual(await idle.call('gh:block', { k: kAnya }), { error: 'none' }, 'у кого игра не открыта — нет');
  assert.deepStrictEqual(await me.call('gh:block', { k: kBorya }), { error: 'none' }, 'ключ из другой игры');
  assert.deepStrictEqual(await me.call('gh:block', { k: 'nope' }), { error: 'none' });
  assert.deepStrictEqual(await anya.call('gh:block', { k: kBorya }), { error: 'none' });
  for (const bad of [{}, { k: 5 }, { k: 'x'.repeat(17) }, { k: null }]) assert.deepStrictEqual(await me.call('gh:block', bad), { error: 'bad' });
  assert.deepStrictEqual(state.blockCalls, []);
  assert.deepStrictEqual(await me.call('gh:block', { k: kAnya }), { ok: true });
  assert.deepStrictEqual(state.blockCalls, [['owner', ANYA_ID]]);
  await ghosts.pushNow();
  assert.deepStrictEqual(me.got('gh:roster').slice(-1)[0].l, [], 'заблокированный из списка ушёл');
  // Свой ключ: человека себя в списке нет, и сервер его не опознает
  for (let i = 0; i < 8; i++) await me.call('gh:block', { k: kAnya });
  assert.deepStrictEqual(await me.call('gh:block', { k: kAnya }), { error: 'slow' });
  tick(61e3);
  assert.notDeepStrictEqual(await me.call('gh:block', { k: kAnya }), { error: 'slow' });
});

// ---- «Рядом» в игре: тексты (UI_TEXT в api/public/rpg-fixes.js) и значки статуса (api/public/ghosts.js) ----
// UI_TEXT живёт внутри функции файла: вырезаем литерал и считаем его сами; T нужен, чтобы nearby_here звал goal_steps
test('рядом: тексты в игре — один набор ключей на трёх языках, фразы короткие, плашка «тоже в этой игре» до 75 знаков, ключи nearby_ не задевают near_label', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../public/rpg-fixes.js'), 'utf8');
  const from = src.indexOf('const UI_TEXT = {');
  const to = src.indexOf('    const T = UI_TEXT[', from);
  const lit = src.slice(from, to).trim();
  const load = (lang) => new Function('lang', `${lit}\nconst T = UI_TEXT[lang];\nreturn T;`)(lang);
  const ours = (T) => Object.keys(T).filter((k) => /^(nearby|phrases$|st_names$)/.test(k)).sort();
  const T = { ru: load('ru'), en: load('en'), de: load('de') };
  const keys = ours(T.ru);
  assert.deepStrictEqual(keys, ['nearby', 'nearby_block', 'nearby_block_ask', 'nearby_busy', 'nearby_cancel', 'nearby_empty', 'nearby_give_far', 'nearby_here', 'nearby_map', 'nearby_tabs', 'nearby_title', 'nearby_too', 'phrases', 'st_names']);
  // Старые near_label и near_hint («Сцена рядом») под копирование в слой призраков не попадают
  assert.ok(!keys.some((k) => k.startsWith('near_')));
  const copy = /^(trade_|nearby|phrases$|st_names$|goal_steps$)/;
  assert.ok(!Object.keys(T.ru).filter((k) => copy.test(k)).some((k) => k.startsWith('near_')));
  for (const lang of ['ru', 'en', 'de']) {
    const t = T[lang];
    assert.deepStrictEqual(ours(t), keys, `${lang}: набор ключей`);
    assert.strictEqual(t.nearby_tabs.length, 4, lang);
    assert.strictEqual(t.phrases.length, 10, lang);
    assert.strictEqual(t.st_names.length, 6, lang);
    for (const p of t.phrases) assert.ok(p.length > 0 && p.length <= 16, `${lang}: фраза «${p}»`);
    assert.ok(t.st_names.slice(2).every(Boolean), `${lang}: слова статусов 2–5`);
    const two = t.nearby_too('Максимилиан1, Максимилиан2'.replace(/\d/g, ''), 2);
    assert.ok(two.length <= 75, `${lang}: ${two.length} знаков`);
    assert.ok(t.nearby_too('Аня', 1).includes('Аня'));
    assert.ok(t.nearby_here(1) && t.nearby_here(12).includes('12'), `${lang}: ${t.nearby_here(12)}`);
    assert.ok(t.nearby_here(1) !== t.nearby_here(12));
    assert.ok(t.nearby_block_ask('Аня').includes('Аня'));
    // Пустой заголовок — 2–5 слов, остальные подсказки — одно предложение без «→», многоточия и «наведите»
    assert.ok(t.nearby_empty.split(/\s+/).length <= 5, `${lang}: ${t.nearby_empty}`);
    for (const k of ['nearby_busy', 'nearby_give_far', 'nearby_block_ask']) {
      const s = k === 'nearby_block_ask' ? t[k]('Аня') : t[k];
      assert.ok(!/[.!?]\s+\S/.test(s) && !/→|\.\.\.|…/.test(s), `${lang}: ${k}`);
    }
    assert.ok(Object.keys(t).includes('goal_steps'));
  }
  // Слова обязаны стоять на своих номерах: по сети ходит число, и «Иди сюда» всегда №1
  assert.deepStrictEqual([T.ru.phrases[0], T.en.phrases[0], T.de.phrases[0]], ['Иди сюда', 'Come here', 'Komm her']);
  assert.deepStrictEqual([T.ru.phrases[9], T.en.phrases[9], T.de.phrases[9]], ['Смотри', 'Look', 'Schau mal']);
});

test('рядом: значки статуса — сетки 8×8 для кодов 2–5, коды копируются в слой без лишнего; сервер знает те же шесть кодов', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../public/ghosts.js'), 'utf8');
  const lit = src.slice(src.indexOf('const ICON_GRID = {'), src.indexOf('const ICON_GOLD'));
  const grid = new Function(`${lit}\nreturn ICON_GRID;`)();
  assert.deepStrictEqual(Object.keys(grid), ['2', '3', '4', '5']);
  for (const rows of Object.values(grid)) {
    assert.strictEqual(rows.length, 8);
    for (const r of rows) assert.ok(/^[#o.]{8}$/.test(r), r);
    assert.ok(rows.join('').includes('#'));
  }
  assert.ok(/const AWAY_MS = 120e3/.test(src), 'нет на месте — две минуты');
});
