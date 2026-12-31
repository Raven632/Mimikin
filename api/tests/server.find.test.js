// «Найти» и «Во что поиграть»: подбор, вкус, списки «Не показывать» и запретов.
// common.js — первым: он уводит журнал приложения в stderr и подменяет окружение до загрузки служб
const { API, nativeFetch, dbService, fakeLLM, libraryRig, withPersonalDb, b2Key, b2Translate, hiddenDb } = require('./common.js');
const test = require('node:test');
const assert = require('node:assert');
const fsp = require('fs').promises;
const os = require('os');
const path = require('path');

test('полка: загруженная как новая — та же, что «на полке», если совпали название или страница магазина и загружена после полки; «нет» помнится', () => {
  const { shelfMatches } = require('../src/utils/audit.js');
  const steam = (id) => `https://store.steampowered.com/app/${id}`;
  const T = 1767225600000;
  const rows = [
    // Та же игра новой версией: название без версии одно
    { id: 'Stonemere-2.3', title: 'Stonemere', link: '', shelved_at: T, playtime: 3600 },
    { id: 'Stonemere v2.4', title: 'Stonemere v2.4', link: '', addedAt: T + 1000 },
    // Японская папка и английская — по странице в Steam; две полки одной игры — берём самую свежую
    { id: 'Orla_old', title: "Orla's Errand", link: steam(9000001), shelved_at: T - 5000 },
    { id: 'Orla_v2', title: "Orla's Errand", link: steam(9000001), shelved_at: T },
    { id: 'Orla_jp', title: 'オルラの仕事', link: steam(9000001), addedAt: T + 1 },
    // Страница в Steam одна, но новая лежала в библиотеке ещё до полки — это не «загрузили заново»
    { id: 'Early', title: 'Early One', link: steam(55), addedAt: T - 1 },
    { id: 'Early_shelf', title: 'Other Name', link: steam(55), shelved_at: T },
    // На «это она?» ответили «нет» — больше не спрашиваем
    { id: 'Moon', title: 'Moon Flower', link: '', shelved_at: T },
    { id: 'Moon_1', title: 'Moon Flower', link: '', addedAt: T + 5, shelf_dismissed: 'Moon' },
    // Обе на месте — просто одна игра в двух папках, не полка
    { id: 'Twin A', title: 'Twin Game', link: '', addedAt: T + 9 },
    { id: 'Twin B', title: 'Twin Game', link: '', addedAt: T + 10 },
    // По цепочке — нет: новая совпала названием с игрой на месте, а та с полкой — страницей; с полкой у новой общего нет
    { id: 'Chain_new', title: 'Chain Story', link: '', addedAt: T + 3 },
    { id: 'Chain_here', title: 'Chain Story', link: steam(3333333), addedAt: T - 10 },
    { id: 'Chain_shelf', title: 'Totally Other', link: steam(3333333), shelved_at: T },
    // Две копии на полке: «нет» про обе помнится — не спрашиваем по кругу то про одну, то про другую
    { id: 'Dup_a', title: 'Dupe Quest', link: '', shelved_at: T - 1 },
    { id: 'Dup_b', title: 'Dupe Quest', link: '', shelved_at: T },
    { id: 'Dup_new', title: 'Dupe Quest', link: '', addedAt: T + 7, shelf_dismissed: 'Dup_b\nDup_a' },
    { id: 'Dup_new2', title: 'Dupe Quest', link: '', addedAt: T + 8, shelf_dismissed: 'Dup_b' },
  ];
  const got = [...shelfMatches(rows)].map(([id, m]) => [id, m.row.id, m.why.sort().join(',')]).sort();
  assert.deepStrictEqual(got, [
    ['Dup_new2', 'Dup_a', 'name'],
    ['Orla_jp', 'Orla_v2', 'page'],
    ['Stonemere v2.4', 'Stonemere-2.3', 'name'],
  ]);
});

// ============================================================================
// «Во что поиграть?»: подбор (services/recommend.js)
// ============================================================================
const recommendNow = Date.parse('2026-10-31T12:00:00Z');
const recommendDay = 86400000;
// Строка как в базе; теги — списком, в JSON её превращает сама
const recRow = (id, { tags = [], ...over } = {}) => ({
  id, title: id, developer: '', playtime: 0, lastPlayed: 0, rating: 0, status: '', favorite: 0,
  shelved_at: 0, ready: 1, text_lang: null, language: '', addedAt: recommendNow - recommendDay, link: '', meta_locked: '',
  ...over, tags: JSON.stringify(tags),
});
const recPlayed = (hours) => ({ playtime: hours * 3600, lastPlayed: recommendNow - recommendDay });
const recIds = (list) => list.items.map((x) => x.id);

test('подбор: вкус идёт от наигранного — десятки не запущенных игр с другим тегом его не перевешивают', () => {
  const { buildTaste, rankLibrary } = require('../src/services/recommend.js');
  const rows = [
    recRow('Played', { tags: ['dungeon', 'rpg'], ...recPlayed(20) }),
    recRow('Want', { tags: ['dungeon', 'rpg'] }),
    recRow('Other', { tags: ['romance', 'rpg'] }),
    ...Array.from({ length: 30 }, (_, i) => recRow(`Idle${i}`, { tags: ['romance', 'rpg'] })),
    // Иначе «romance» оказался бы на большей части библиотеки и выпал бы сам по себе
    ...Array.from({ length: 30 }, (_, i) => recRow(`Pad${i}`)),
  ];
  const taste = buildTaste(rows);
  assert.ok(taste.tags.get('dungeon') > taste.tags.get('romance') * 5, 'один настоящий тег весит много больше');
  assert.ok(!taste.tags.has('rpg'), 'теги формата вкуса не выдают');
  const list = rankLibrary(rows, { now: recommendNow });
  assert.strictEqual(list.cold, false);
  assert.ok(recIds(list).indexOf('Want') < recIds(list).indexOf('Other'));
  assert.strictEqual(list.items[0].id, 'Want');
  assert.deepStrictEqual(list.items[0].reasons[0], { code: 'tags-like', params: { tags: ['dungeon'], game: 'Played', gameId: 'Played' } });
  // Тег на большей части библиотеки — тоже мимо, даже у наигранных игр
  const most = buildTaste(Array.from({ length: 12 }, (_, i) => recRow(`M${i}`, { tags: ['puzzle'], ...recPlayed(5) })));
  assert.ok(!most.tags.has('puzzle'), 'тег у всех вкуса не выдаёт');
});

test('подбор: бросил или поставил единицу — тег падает, понравилась — растёт, спорные сигналы — ноль', () => {
  const { buildTaste, rankLibrary, gameSignal } = require('../src/services/recommend.js');
  const base = [recRow('Fine', { tags: ['romance'], ...recPlayed(5) }), recRow('A', { tags: ['dungeon'] }), recRow('B', { tags: ['romance'] })];
  const dropped = [recRow('Bad', { tags: ['dungeon'], status: 'dropped', ...recPlayed(5) }), ...base];
  assert.ok(buildTaste(dropped).tags.get('dungeon') < 0, 'брошенная игра тянет тег вниз');
  assert.deepStrictEqual(recIds(rankLibrary(dropped, { now: recommendNow, seed: 'x' })), ['B', 'A']);
  assert.ok(buildTaste([recRow('Bad', { tags: ['dungeon'], rating: 2 }), ...base]).tags.get('dungeon') < 0, 'двойка — тоже');
  assert.ok(gameSignal({ playtime: 3600, lastPlayed: 1, rating: 5 }).weight > gameSignal({ playtime: 3600, lastPlayed: 1 }).weight, 'пятёрка поднимает');
  assert.ok(gameSignal({ playtime: 3600, lastPlayed: 1, status: 'done' }).weight > gameSignal({ playtime: 3600, lastPlayed: 1 }).weight, 'пройдена — поднимает');
  assert.strictEqual(gameSignal({ playtime: 3600, lastPlayed: 1, rating: 5, status: 'dropped' }).weight, 0, 'пятёрка и «бросил» спорят');
  assert.ok(gameSignal({ playtime: 60, lastPlayed: 1 }).weight < 0.1, 'минута «посмотреть» — почти ничего');
});

test('подбор: кого предлагать — не начатые и «в планы»; что оставлено — отдельным списком', () => {
  const { rankLibrary, resumeList } = require('../src/services/recommend.js');
  const rows = [
    recRow('Never'),
    recRow('Looked', { playtime: 120, lastPlayed: recommendNow - recommendDay }),
    // Сейв не решает всё сам: автосейв есть и у открытой на минуту. С сейвом хватает трёх минут, без него — десяти (как на странице, gameStatus.js)
    recRow('LookedSaved', { playtime: 179, progress: '{"level":1}', lastPlayed: recommendNow - recommendDay }),
    recRow('NineMinutes', { playtime: 599, lastPlayed: recommendNow - 30 * recommendDay }),
    recRow('SavedLeft', { playtime: 180, progress: '{"level":1}', lastPlayed: recommendNow - 30 * recommendDay }),
    recRow('Wish', { status: 'wish', playtime: 7200, lastPlayed: recommendNow - 90 * recommendDay }),
    recRow('WishBad', { status: 'wish', rating: 1 }),
    recRow('Rated', { rating: 5 }),
    recRow('Started', { playtime: 7200, lastPlayed: recommendNow - 30 * recommendDay }),
    recRow('MoreStarted', { playtime: 9000, lastPlayed: recommendNow - 15 * recommendDay }),
    recRow('NoDate', { playtime: 3000 }),
    recRow('Recent', { playtime: 9000, lastPlayed: recommendNow - 13 * recommendDay }),
    recRow('ManualPlaying', { status: 'playing', playtime: 1000, lastPlayed: recommendNow - 40 * recommendDay }),
    recRow('Done', { status: 'done', playtime: 9000, lastPlayed: recommendNow - 90 * recommendDay }),
    recRow('Dropped', { status: 'dropped', playtime: 9000, lastPlayed: recommendNow - 90 * recommendDay }),
    recRow('Hated', { rating: 1, playtime: 9000, lastPlayed: recommendNow - 90 * recommendDay }),
    recRow('Disliked', { rating: 2, status: 'playing', playtime: 9000, lastPlayed: recommendNow - 90 * recommendDay }),
    recRow('Shelved', { shelved_at: 5 }),
    recRow('ShelvedLeft', { shelved_at: 5, playtime: 9000, lastPlayed: recommendNow - 90 * recommendDay }),
    recRow('Unready', { ready: 0 }),
  ];
  assert.deepStrictEqual(recIds(rankLibrary(rows, { now: recommendNow })).sort(), ['Looked', 'LookedSaved', 'Never', 'NineMinutes', 'Wish']);
  const left = resumeList(rows, { now: recommendNow });
  assert.deepStrictEqual(left.map((x) => x.id), ['MoreStarted', 'Started', 'NoDate', 'ManualPlaying', 'SavedLeft'], 'больше наиграно — выше');
  assert.deepStrictEqual(left[0].reasons, [{ code: 'left', params: { playtime: 9000, at: recommendNow - 15 * recommendDay } }]);
  assert.strictEqual(left[2].reasons[0].params.at, 0, 'когда играли, неизвестно — так и сказано');
  assert.deepStrictEqual(resumeList(rows, { now: recommendNow, dismissed: ['Started'] }).map((x) => x.id), ['MoreStarted', 'NoDate', 'ManualPlaying', 'SavedLeft']);
});

test('подбор: скрытый тег не даёт вкуса, не называется и убирает игру из предложений', () => {
  const { buildTaste, rankLibrary, resumeList } = require('../src/services/recommend.js');
  const rows = [
    recRow('Played', { tags: ['dungeon', 'romance'], ...recPlayed(20) }),
    recRow('HasHidden', { tags: ['dungeon', 'romance'] }),
    recRow('Clean', { tags: ['romance'] }),
    recRow('LeftHidden', { tags: ['dungeon'], playtime: 3600, lastPlayed: recommendNow - 30 * recommendDay }),
  ];
  const hidden = ['Dungeon'];
  const taste = buildTaste(rows, { hidden, favorites: ['dungeon', 'romance'] });
  assert.ok(!taste.tags.has('dungeon') && !taste.favorites.has('dungeon'), 'и любимым скрытый не становится');
  const list = rankLibrary(rows, { now: recommendNow, hidden, favorites: ['dungeon', 'romance'] });
  assert.deepStrictEqual(recIds(list), ['Clean']);
  assert.ok(!JSON.stringify(list).includes('dungeon'));
  assert.deepStrictEqual(resumeList(rows, { now: recommendNow, hidden }).map((x) => x.id), [], 'и оставленную с ним не напоминаем');
  // Теги кадров: скрытый не считается и через подчёркивание
  const picTaste = buildTaste(rows, { hidden: ['red_hair'], pictures: { Played: ['red_hair', 'sword'], Clean: ['sword'] } });
  assert.ok(!picTaste.pictureTags.has('red_hair') && picTaste.pictureTags.has('sword'));
});

test('подбор: скрытый тег с кадров находит и игру, у которой словарь зовёт его иначе', () => {
  const { buildTaste, rankLibrary, resumeList } = require('../src/services/recommend.js');
  // «pure love» словарь (data/tagmap.json) сводит к «romance»
  const rows = [
    recRow('Played', { tags: ['pure love', 'comedy'], ...recPlayed(20) }),
    recRow('Raw', { tags: ['Pure Love', 'comedy'] }),
    recRow('Canon', { tags: ['romance'] }),
    recRow('Clean', { tags: ['comedy'] }),
    recRow('LeftRaw', { tags: ['Pure Love'], playtime: 3600, lastPlayed: recommendNow - 30 * recommendDay }),
  ];
  const hidden = ['pure_love'];
  const favorites = ['romance', 'comedy'];
  const list = rankLibrary(rows, { now: recommendNow, hidden, favorites });
  assert.deepStrictEqual(recIds(list), ['Clean']);
  assert.ok(!JSON.stringify(list).includes('romance'), 'и в причинах его нет');
  assert.deepStrictEqual(resumeList(rows, { now: recommendNow, hidden }), []);
  const taste = buildTaste(rows, { hidden, favorites });
  assert.ok(!taste.tags.has('romance') && !taste.favorites.has('romance'));
  // Тег, который словарь разворачивает в два: скрыть его не значит скрыть всё с любой из частей
  assert.deepStrictEqual(recIds(rankLibrary([recRow('Fantasy', { tags: ['fantasy'] })], { now: recommendNow, hidden: ['dark_fantasy'] })), ['Fantasy']);
});

test('подбор: теги в базе не списком не роняют ответ', () => {
  const { rankLibrary, resumeList } = require('../src/services/recommend.js');
  for (const bad of ['{"a":1}', '5', 'true', '"text"', 'null', null, '{oops']) {
    const rows = [
      { ...recRow('Fresh'), tags: bad },
      { ...recRow('Left', { playtime: 3600, lastPlayed: recommendNow - 30 * recommendDay }), tags: bad },
    ];
    assert.deepStrictEqual(recIds(rankLibrary(rows, { now: recommendNow })), ['Fresh'], String(bad));
    assert.deepStrictEqual(resumeList(rows, { now: recommendNow }).map((x) => x.id), ['Left'], String(bad));
  }
});

test('подбор: теги кадров — небольшая добавка, у игры без них балл тот же', () => {
  const { rankLibrary } = require('../src/services/recommend.js');
  const rows = [
    recRow('Played', { tags: ['romance'], ...recPlayed(10) }),
    recRow('Match', { tags: ['romance'] }),
    recRow('Miss', { tags: ['romance'] }),
    recRow('NoPictures', { tags: ['romance'] }),
  ];
  const score = (list, id) => list.items.find((x) => x.id === id).score;
  const without = rankLibrary(rows, { now: recommendNow });
  const pictures = { Played: ['red_hair', 'sword'], Match: ['red_hair', 'sword'], Miss: ['blue_sky', 'tree', 'cat', 'dog'] };
  const withThem = rankLibrary(rows, { now: recommendNow, pictures });
  assert.strictEqual(score(withThem, 'NoPictures'), score(without, 'NoPictures'), 'разметка других игр её не трогает');
  assert.ok(score(withThem, 'Match') > score(withThem, 'NoPictures') && score(withThem, 'Miss') < score(withThem, 'NoPictures'));
  assert.ok(score(withThem, 'Match') - score(without, 'Match') <= 0.2 + 1e-9, 'меньше, чем теги игры');
  assert.ok(!JSON.stringify(withThem).includes('red_hair'), 'причиной не называем');
});

test('подбор: причина всегда правда про эту игру (случайные библиотеки)', () => {
  const { rankLibrary, resumeList } = require('../src/services/recommend.js');
  const { normalizeTags } = require('../src/utils/tags.js');
  // Автор бывает составным («Ann/Bob»): сверяем по частям, как сам подбор
  const devKeys = (name) => String(name || '').split('/').map((x) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')).filter((k) => k.length >= 3);
  const TAGS = ['dungeon', 'romance', 'comedy', 'horror', 'tragedy', 'mystery', 'monsters', 'fantasy', 'farming', 'pixel art', 'rpg'];
  const DEVS = ['Moon Studio', 'Pine', 'Ann/Bob', 'Bob', 'Solo', ''];
  const LANGS = [null, '', '{"main":"en","langs":["en"]}', '{"main":"ja","langs":["ja"]}', '{"main":"ja","langs":["ja","ru"]}'];
  let state = 12345;
  const rand = (n) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor(state / 65536) % n; };
  const seen = new Set();
  for (let round = 0; round < 40; round++) {
    const rows = Array.from({ length: 5 + rand(30) }, (_, i) => recRow(`G${i}`, {
      tags: TAGS.filter(() => rand(3) === 0),
      developer: DEVS[rand(DEVS.length)],
      playtime: [0, 0, 0, 60, 900, 3600, 72000][rand(7)],
      lastPlayed: rand(2) ? recommendNow - rand(60) * recommendDay : 0,
      rating: [0, 0, 0, 0, 1, 2, 3, 4, 5][rand(9)],
      status: ['', '', '', 'wish', 'done', 'dropped', 'playing'][rand(7)],
      text_lang: LANGS[rand(LANGS.length)],
    }));
    const favorites = rand(2) ? ['romance'] : [];
    const known = rand(2) ? ['en', 'ru'] : [];
    const translated = Object.fromEntries(rows.filter(() => rand(4) === 0).map((r) => [r.id, 'ru']));
    const byId = new Map(rows.map((r) => [r.id, r]));
    const tagsOf = (id) => normalizeTags(JSON.parse(byId.get(id).tags));
    const devsOf = (id) => devKeys(byId.get(id).developer);
    const list = rankLibrary(rows, { now: recommendNow, favorites, known, translated });
    for (const item of list.items) {
      const row = byId.get(item.id);
      assert.ok(item.reasons.length <= 3);
      for (const { code, params } of item.reasons) {
        seen.add(code);
        const label = `${code} ${item.id} ${JSON.stringify(params)}`;
        if (code === 'tags-like') {
          assert.ok(params.tags.length && params.tags.every((t) => tagsOf(item.id).includes(t) && tagsOf(params.gameId).includes(t)), label);
          assert.notStrictEqual(params.gameId, item.id, label);
          const source = byId.get(params.gameId);
          assert.ok(source.playtime >= 600 || source.rating >= 3 || source.status === 'done' || source.status === 'playing', label);
          assert.ok(!(source.rating >= 1 && source.rating <= 2) && source.status !== 'dropped', label);
        } else if (code === 'favorite-tags') {
          assert.ok(params.tags.every((t) => favorites.includes(t) && tagsOf(item.id).includes(t)), label);
        } else if (code === 'same-dev') {
          assert.ok(devKeys(params.dev).some((k) => devsOf(item.id).includes(k) && devsOf(params.gameId).includes(k)), label);
          const source = byId.get(params.gameId);
          assert.ok(source.playtime >= 3600 || source.rating >= 4 || source.status === 'done', label);
          assert.strictEqual(params.playtime, source.playtime, label);
          assert.notStrictEqual(params.gameId, item.id, label);
        } else if (code === 'planned') {
          assert.ok(row.status === 'wish' && params.at === row.addedAt, label);
        } else if (code === 'known-lang') {
          assert.ok(known.includes(params.lang) && JSON.parse(row.text_lang).langs.includes(params.lang), label);
        } else if (code === 'translation') {
          assert.ok(known.includes(params.lang) && params.site === 'mimikin', label);
          assert.strictEqual(translated[item.id], params.lang, label);
          seen.add('translation-here');
        } else assert.fail(`неизвестная причина: ${label}`);
      }
    }
    for (const item of resumeList(rows, { now: recommendNow })) {
      const row = byId.get(item.id);
      assert.ok(row.playtime >= 600 && !['done', 'dropped', 'wish'].includes(row.status));
      assert.ok(!(row.rating >= 1 && row.rating <= 2));
      assert.deepStrictEqual(item.reasons[0].params, { playtime: row.playtime, at: row.lastPlayed });
    }
  }
  assert.deepStrictEqual([...seen].sort(), ['favorite-tags', 'known-lang', 'planned', 'same-dev', 'tags-like', 'translation', 'translation-here'], 'проверены все причины');
});

test('подбор: без наигранного — по любимым тегам, с честными причинами и cold', () => {
  const { rankLibrary } = require('../src/services/recommend.js');
  const rows = [
    recRow('Plain', { tags: ['dungeon'], developer: 'Moon Studio' }),
    recRow('Favorite', { tags: ['romance'] }),
    recRow('Twin', { tags: ['dungeon'], developer: 'Moon Studio' }),
  ];
  const seed = { now: recommendNow, seed: 'a' };
  const plain = rankLibrary(rows, seed);
  assert.strictEqual(plain.cold, true);
  const codes = (list, id) => list.items.find((x) => x.id === id).reasons.map((r) => r.code);
  assert.deepStrictEqual(codes(plain, 'Plain'), []);
  const fav = rankLibrary(rows, { ...seed, favorites: ['romance'] });
  assert.strictEqual(fav.items[0].id, 'Favorite');
  assert.deepStrictEqual(fav.items[0].reasons, [{ code: 'favorite-tags', params: { tags: ['romance'] } }]);
  // Любимые теги уже дают порядок и причину: «вкус не учтён» было бы неправдой. Скрытый любимый тег вкуса не даёт
  assert.strictEqual(fav.cold, false);
  assert.strictEqual(rankLibrary(rows, { ...seed, favorites: ['romance'], hidden: ['romance'] }).cold, true);
  assert.ok(!JSON.stringify([plain, fav]).match(/tags-like|same-dev/), 'похожих на сыгранные нет: играть было не во что');
  assert.deepStrictEqual(rankLibrary([], seed), { cold: true, total: 0, items: [] });
  // Минуты «посмотреть» — ещё не вкус
  assert.strictEqual(rankLibrary([...rows, recRow('Look', { playtime: 60, lastPlayed: recommendNow - recommendDay })], seed).cold, true);
  assert.strictEqual(rankLibrary([...rows, recRow('Done', { status: 'done' })], seed).cold, false);
});

test('подбор: тот же автор — сильная причина и первая; почти одинаковые игры не занимают весь верх', () => {
  const { rankLibrary } = require('../src/services/recommend.js');
  const rows = [
    recRow('Played', { tags: ['dungeon', 'horror', 'comedy'], developer: 'Moon Studio', ...recPlayed(30) }),
    ...Array.from({ length: 6 }, (_, i) => recRow(`Same${i}`, { tags: ['dungeon', 'horror', 'comedy'], developer: 'moon studio' })),
    ...Array.from({ length: 6 }, (_, i) => recRow(`Twin${i}`, { tags: ['dungeon', 'horror', 'romance'], developer: `Dev ${i}` })),
    recRow('Far1', { tags: ['dungeon', 'farming'], developer: 'Far One' }),
    recRow('Far2', { tags: ['horror', 'fantasy'], developer: 'Far Two' }),
    // Без этих теги оказались бы на большей части библиотеки и вкуса бы не выдавали
    ...Array.from({ length: 20 }, (_, i) => recRow(`Pad${i}`)),
  ];
  for (const seed of ['a', 'b', 'c', 'd', 'e']) {
    const list = rankLibrary(rows, { now: recommendNow, seed });
    const top = list.items.slice(0, 4).map((x) => x.id);
    assert.ok(top.filter((x) => x.startsWith('Same')).length <= 2, `одного автора немного: ${top}`);
    assert.ok(top.filter((x) => x.startsWith('Twin')).length <= 2, `почти одинаковых немного: ${top}`);
    assert.ok(list.items.some((x) => x.id === 'Same0') && list.total === 34, 'никого не выбросили, только отодвинули');
    const same = list.items.find((x) => x.id === 'Same0');
    assert.strictEqual(same.reasons[0].code, 'same-dev');
    assert.deepStrictEqual(same.reasons[0].params, { dev: 'moon studio', game: 'Played', gameId: 'Played', playtime: 108000 });
  }
  // Минута у автора или игра, что не понравилась, — не «тот же автор»
  const weak = rankLibrary([
    recRow('Peek', { developer: 'Moon Studio', playtime: 60, lastPlayed: recommendNow - recommendDay }),
    recRow('Hated', { developer: 'Pine', status: 'dropped', ...recPlayed(10) }),
    recRow('Kind', { developer: 'Pine' }),
    recRow('Next', { developer: 'Moon Studio' }),
    recRow('Calm'),
  ], { now: recommendNow, seed: 'a' });
  assert.ok(!JSON.stringify(weak).includes('same-dev'));
  const score = (id) => weak.items.find((x) => x.id === id).score;
  assert.ok(score('Kind') < score('Calm'), 'автор брошенной игры — ниже');
});

test('подбор: один день — один порядок, день сменился — верх другой, а баллы те же', () => {
  const { rankLibrary, dayKey } = require('../src/services/recommend.js');
  const rows = [
    recRow('Played', { tags: ['dungeon'], ...recPlayed(5) }),
    ...Array.from({ length: 30 }, (_, i) => recRow(`G${i}`, { tags: ['dungeon'], developer: `Dev ${i}` })),
  ];
  const on = (time) => rankLibrary(rows, { now: time });
  assert.deepStrictEqual(on(recommendNow), on(recommendNow + 3600 * 1000), 'в тот же день — то же');
  const tops = new Set();
  for (let d = 0; d < 7; d++) tops.add(recIds(on(recommendNow + d * recommendDay)).slice(0, 3).join());
  assert.ok(tops.size >= 5, `верх меняется: ${tops.size}`);
  const scores = (list) => list.items.map((x) => [x.id, x.score]).sort();
  assert.deepStrictEqual(scores(on(recommendNow)), scores(on(recommendNow + recommendDay)));
  assert.strictEqual(dayKey(recommendNow), '2026-10-31');
});

test('подбор: язык — незнакомый понижает, но не убирает; перевод и незнание языка — честно', () => {
  const { rankLibrary } = require('../src/services/recommend.js');
  const text = (main, langs = [main]) => JSON.stringify({ main, langs });
  const rows = [
    recRow('Known', { text_lang: text('ru') }),
    recRow('Foreign', { text_lang: text('ja') }),
    recRow('Unread'),
    recRow('Build', { text_lang: text('ja', ['ja', 'ru']) }),
    recRow('Here', { text_lang: text('ja') }),
    recRow('Typed', { language: 'Russian' }),
  ];
  const list = rankLibrary(rows, { now: recommendNow, known: ['ru', 'en'], translated: { Here: 'en' } });
  const item = (id) => list.items.find((x) => x.id === id);
  assert.ok(item('Foreign'), 'не исключена');
  assert.ok(item('Foreign').score < item('Unread').score && item('Unread').score < item('Known').score, 'чужой < не определён < знакомый');
  assert.deepStrictEqual(item('Foreign').reasons, []);
  assert.deepStrictEqual(item('Known').reasons, [{ code: 'known-lang', params: { lang: 'ru' } }]);
  assert.deepStrictEqual(item('Build').reasons, [{ code: 'known-lang', params: { lang: 'ru' } }], 'в сборке есть знакомый язык');
  assert.deepStrictEqual(item('Here').reasons, [{ code: 'translation', params: { lang: 'en', site: 'mimikin' } }]);
  assert.deepStrictEqual(item('Typed').reasons, [{ code: 'known-lang', params: { lang: 'ru' } }], 'язык вписан руками, текст не читали');
  // Какие языки знает — не указано: никто не «чужой»
  const open = rankLibrary(rows, { now: recommendNow });
  assert.ok(open.items.every((x) => x.score === open.items[0].score && !x.reasons.length));
});

// Подбор с поддельной базой: настройки — в памяти
function recService({ rows = [], settings = {}, ...opts } = {}) {
  const store = new Map(Object.entries(settings).map(([k, v]) => [k, JSON.stringify(v)]));
  const db = { get: () => ({
    all: async (sql) => (/game_translation/.test(sql) ? [] : rows),
    get: async (sql, [key]) => (/FROM games/.test(sql) ? rows.find((r) => r.id === key) : store.has(key) ? { value: store.get(key) } : undefined),
    run: async (_sql, [key, value]) => { store.set(key, value); },
  }) };
  const { createRecommend } = require('../src/services/recommend.js');
  const service = createRecommend({
    db, gallery: { libraryTags: async () => { throw new Error('разбор выключен'); } }, pictureGames: async () => [],
    hiddenTags: async () => opts.hidden || [], isGameId: (id) => /^[A-Za-z0-9_]+$/.test(id), ...opts,
  });
  return { service, store };
}
const noWarn = (t) => t.mock.method(console, 'warn', () => {});

test('подбор: что знаем о вкусе — стадия приходит в шапке, любимые теги считаются, хотя cold про них не знает', async () => {
  const stage = async (options) => (await recService(options).service.modes()).taste;
  assert.deepStrictEqual(await stage({}), { stage: 'new', games: 0 });
  assert.deepStrictEqual(await stage({ settings: { favorite_tags: ['romance'] } }), { stage: 'known', games: 0 }, 'выбрал тег — вкус есть и без игр');
  assert.deepStrictEqual(await stage({ rows: [recRow('A'), recRow('B', { playtime: 60, lastPlayed: recommendNow })] }), { stage: 'collection', games: 2 }, 'пара минут — ещё не игра');
  assert.deepStrictEqual(await stage({ rows: [recRow('A', recPlayed(1))] }), { stage: 'known', games: 1 });
  assert.deepStrictEqual(await stage({ rows: [recRow('A')], settings: { favorite_tags: ['romance'] } }), { stage: 'known', games: 1 });
  assert.deepStrictEqual(await stage({ rows: [recRow('A')], settings: { favorite_tags: ['horror'] }, hidden: ['horror'] }), { stage: 'collection', games: 1 }, 'скрытый любимый тег вкуса не даёт');
});

test('подбор: режим один — свои игры; без сети ответ тот же, но сказано offline', async () => {
  const full = await recService().service.modes();
  assert.deepStrictEqual(full, { offline: false, taste: { stage: 'new', games: 0 }, modes: ['list'] });
  const off = await recService({ offline: true }).service.modes();
  assert.deepStrictEqual(off, { offline: true, taste: { stage: 'new', games: 0 }, modes: ['list'] });
});

test('подбор: «не интересно» и отмена — в настройках; игра уходит из списков; чужой ключ — код причины; два нажатия сразу', async (t) => {
  noWarn(t);
  const rows = [recRow('Keep'), recRow('Hide_Me'), recRow('Left', { playtime: 3600, lastPlayed: recommendNow - 30 * recommendDay })];
  const { service, store } = recService({ rows });
  assert.deepStrictEqual(await service.dismiss('Hide_Me'), { ok: true, dismissed: 1 });
  assert.deepStrictEqual(JSON.parse(store.get('recommend_dismissed')), ['Hide_Me']);
  await service.dismiss('Left');
  let list = await service.library({ now: recommendNow });
  assert.deepStrictEqual([recIds(list), list.resume, list.total], [['Keep'], [], 1]);
  assert.deepStrictEqual(await service.dismiss('Hide_Me', { undo: true }), { ok: true, dismissed: 1 });
  await service.dismiss('Left', { undo: true });
  list = await service.library({ now: recommendNow });
  assert.deepStrictEqual([recIds(list).sort(), list.resume.map((x) => x.id)], [['Hide_Me', 'Keep'], ['Left']]);
  assert.deepStrictEqual(await service.dismiss('Hide_Me', { undo: true }), { ok: true, dismissed: 0 }, 'отмена того, чего нет, — не ошибка');

  await Promise.all([service.dismiss('itch:123'), service.dismiss('itch:456'), service.dismiss('itch:789')]);
  assert.deepStrictEqual(JSON.parse(store.get('recommend_dismissed')), ['itch:123', 'itch:456', 'itch:789'], 'ни одно не потерялось');
  await service.dismiss('itch:123');
  assert.strictEqual(JSON.parse(store.get('recommend_dismissed')).length, 3, 'второй раз — не второй ключ');

  for (const bad of ['', null, 42, 'itch:abc', 'itch:0123', 'itch:../x', 'evil:1', 'a b', 'No_Such_Game']) {
    await assert.rejects(service.dismiss(bad), (e) => e.status === 400 && e.reason === 'bad-key', String(bad));
  }
  assert.deepStrictEqual(await service.dismiss('Gone_Game', { undo: true }), { ok: true, dismissed: 3 }, 'отменить можно и то, чего уже нет');
  // Испорченная настройка — как пустая, запись работает дальше
  store.set('recommend_dismissed', '{oops');
  assert.deepStrictEqual(await service.dismiss('Keep'), { ok: true, dismissed: 1 });
});

test('подбор: список «не интересно» не прочитался — запись не затирает его, сбой виден', async (t) => {
  noWarn(t);
  let saved = JSON.stringify(['itch:1', 'itch:2']);
  let broken = true;
  const { service } = recService({
    db: { get: () => ({
      all: async () => [],
      get: async () => { if (broken) throw new Error('база занята'); return { value: saved }; },
      run: async (_sql, [, value]) => { saved = value; },
    }) },
  });
  await assert.rejects(service.dismiss('itch:3'), /база занята/);
  assert.deepStrictEqual(JSON.parse(saved), ['itch:1', 'itch:2']);
  assert.deepStrictEqual((await service.library({ now: recommendNow })).items, [], 'показ работает и без настройки');
  broken = false;
  assert.deepStrictEqual(await service.dismiss('itch:3'), { ok: true, dismissed: 3 }, 'очередь записей после сбоя не встала');
  assert.deepStrictEqual(JSON.parse(saved), ['itch:1', 'itch:2', 'itch:3']);
});

test('подбор: разметка кадров недоступна — список всё равно есть; настройки подхватываются', async (t) => {
  noWarn(t);
  const rows = [recRow('Played', { tags: ['romance'], ...recPlayed(5) }), recRow('Fav', { tags: ['horror'], text_lang: '{"main":"ru","langs":["ru"]}' }), recRow('Other', { tags: ['comedy'], text_lang: '{"main":"ja","langs":["ja"]}' })];
  const { service } = recService({ rows, settings: { favorite_tags: ['horror'], known_langs: ['ru'] } });
  const list = await service.library({ now: recommendNow });
  assert.strictEqual(list.cold, false);
  assert.strictEqual(list.items[0].id, 'Fav');
  assert.deepStrictEqual(list.items[0].reasons.map((r) => r.code), ['favorite-tags', 'known-lang']);
  // С разметкой: пары «номер имени, кадров» из gallery.libraryTags превращаются в имена
  const seen = [];
  const { createRecommend } = require('../src/services/recommend.js');
  const db = { get: () => ({ all: async (sql) => (/game_translation/.test(sql) ? [] : rows), get: async () => undefined, run: async () => {} }) };
  const withPictures = createRecommend({
    db, pictureGames: async () => ['Played', 'Fav', 'Other'], hiddenTags: async () => ['hidden_one'],
    gallery: { libraryTags: async (ids, opts) => { seen.push(ids, opts); return { covered: 2, tags: ['red_hair', 'sword'], games: { Played: [0, 5, 1, 3], Fav: [0, 2], Other: [] } }; } },
  });
  const pictured = await withPictures.library({ now: recommendNow });
  assert.deepStrictEqual(seen, [['Played', 'Fav', 'Other'], { hide: ['hidden_one'] }]);
  assert.strictEqual(pictured.total, 2);
});

test('дни игры: прибавляется разница, меньшее и пустое не считается, владелец и человек отдельно, сбой таблицы не мешает времени', async (t) => {
  const db = await withPersonalDb(t);
  const { notePlaytime, updateProgress } = require('../src/utils/saveprogress.js');
  const personStores = require('../src/utils/personStores.js');
  const { redisClient } = require('../src/utils/cache.js');
  t.mock.method(redisClient, 'del', async () => 1);
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'play-days-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  t.mock.method(personStores, 'storesFor', () => ({ root: dir }));
  await db.run("INSERT INTO games (id, playtime) VALUES ('G', 1000)");
  const anna = { id: 'uanna', isOwner: false };
  const owner = { id: 'owner', isOwner: true };
  const seconds = async (user) => (await db.all("SELECT seconds FROM play_days WHERE user_id = ? AND game_id = 'G'", [user])).reduce((sum, r) => sum + r.seconds, 0);

  // Прежнее время не считается игрой сегодня, только то, что прибавилось
  await notePlaytime('G', 1100, owner);
  assert.strictEqual(await seconds('owner'), 100);
  await notePlaytime('G', 1130, owner);
  assert.strictEqual(await seconds('owner'), 100, 'меньше минуты сверх записанного время не менялось — и день тоже');
  await notePlaytime('G', 500, owner);
  await notePlaytime('G', undefined, owner);
  assert.strictEqual(await seconds('owner'), 100, 'меньшее и пустое ничего не прибавляют');
  await notePlaytime('G', 1200, owner);
  assert.strictEqual(await seconds('owner'), 200, 'то, что не записали за прошлый раз, не теряется');
  assert.strictEqual(await seconds('uanna'), 0);

  await notePlaytime('G', 300, anna);
  assert.strictEqual(await seconds('uanna'), 300);
  assert.strictEqual(await seconds('owner'), 200);

  // Сейв: тоже разница. Сейв и точка разом не считают один кусок дважды
  const slot = (s) => JSON.stringify({ system: { _framesOnSave: s * 60 }, party: { _gold: 5 }, map: { _mapId: 0 }, actors: { _data: [] } });
  await fsp.mkdir(path.join(dir, 'G'), { recursive: true });
  await fsp.writeFile(path.join(dir, 'G', 'MZ_file1.json'), slot(1000));
  await Promise.all([updateProgress('G', anna), notePlaytime('G', 1000, anna), notePlaytime('G', 900, anna)]);
  assert.strictEqual(await seconds('uanna'), 1000);
  await fsp.writeFile(path.join(dir, 'G', 'MZ_file1.json'), slot(50));
  await updateProgress('G', anna);
  assert.strictEqual(await seconds('uanna'), 1000, 'откатили сейв — ничего');

  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  assert.deepStrictEqual((await db.all('SELECT DISTINCT day FROM play_days')).map((r) => r.day), [today], 'день — по часам сервера');

  // Несуществующая игра владельца: строки нет, день не появляется
  await notePlaytime('Нет такой', 5000, owner);
  assert.strictEqual((await db.get("SELECT COUNT(*) AS n FROM play_days WHERE game_id = 'Нет такой'")).n, 0);

  // Игру загрузили заново к старым сейвам: 40 часов — не сегодняшний день, время при этом записано. Дальше считается как обычно
  await db.run("INSERT INTO games (id, playtime) VALUES ('Old', 0)");
  const oldDays = async (user) => (await db.all("SELECT seconds FROM play_days WHERE user_id = ? AND game_id = 'Old'", [user])).map((r) => r.seconds);
  for (const who of [owner, anna]) {
    await notePlaytime('Old', 40 * 3600, who);
    assert.deepStrictEqual(await oldDays(who.id), []);
    await notePlaytime('Old', 40 * 3600 + 120, who);
    assert.deepStrictEqual(await oldDays(who.id), [120]);
  }
  assert.strictEqual((await db.get("SELECT playtime FROM games WHERE id = 'Old'")).playtime, 40 * 3600 + 120);
  await fsp.mkdir(path.join(dir, 'Old'), { recursive: true });
  await fsp.writeFile(path.join(dir, 'Old', 'MZ_file1.json'), slot(100 * 3600));
  await updateProgress('Old', anna);
  assert.deepStrictEqual(await oldDays('uanna'), [120], 'и через сейв');

  t.mock.method(console, 'warn', () => {});
  await db.exec('DROP TABLE play_days');
  await notePlaytime('G', 9000, owner);
  assert.strictEqual((await db.get("SELECT playtime FROM games WHERE id = 'G'")).playtime, 9000, 'время записано, ошибка наружу не вышла');
});

test('дни игры: при слиянии уезжают к оставшейся и складываются, и у владельца, и у человека', async (t) => {
  const db = await withPersonalDb(t);
  const personal = require('../src/services/personal.js');
  await db.run(`INSERT INTO play_days VALUES ('owner', 'drop', '2026-11-01', 10), ('owner', 'keep', '2026-11-01', 5), ('uanna', 'drop', '2026-11-02', 7), ('uanna', 'other', '2026-11-02', 1)`);
  await personal.carry('drop', 'keep');
  assert.deepStrictEqual(await db.all('SELECT user_id, game_id, day, seconds FROM play_days ORDER BY user_id, game_id'), [
    { user_id: 'owner', game_id: 'keep', day: '2026-11-01', seconds: 15 },
    { user_id: 'uanna', game_id: 'keep', day: '2026-11-02', seconds: 7 },
    { user_id: 'uanna', game_id: 'other', day: '2026-11-02', seconds: 1 },
  ]);
});

test('дни игры: корзина держит их при игре, стирание навсегда убирает', async (t) => {
  const { lib, trash, folder } = await libraryRig(t);
  folder('Doomed', 'Doomed');
  await lib.get().run("INSERT INTO games (id, title) VALUES ('Doomed', 'Doomed')");
  await lib.get().run("INSERT INTO play_days VALUES ('owner', 'Doomed', '2026-11-01', 60), ('uanna', 'Doomed', '2026-11-01', 30), ('owner', 'Stays', '2026-11-01', 5)");
  const left = async () => (await lib.get().all('SELECT game_id FROM play_days')).map((r) => r.game_id).sort();
  const { key } = await trash.trashGame('Doomed');
  assert.deepStrictEqual(await left(), ['Doomed', 'Doomed', 'Stays'], 'пока в корзине, игру можно вернуть');
  await trash.remove(key);
  assert.deepStrictEqual(await left(), ['Stays']);
});

test('личное: подбор человеку — его оценки и играно, свой список «Не показывать», настройки владельца пусты; владельцу всё как было', async (t) => {
  noWarn(t);
  const db = await withPersonalDb(t);
  const rows = [recRow('Played', { tags: ['dungeon', 'horror'], developer: 'Moon Studio', ...recPlayed(10), rating: 5 }), recRow('Fresh', { tags: ['dungeon'] }), recRow('Shown', { tags: ['dungeon'] })];
  const settings = { favorite_tags: ['romance'], known_langs: ['ru'], recommend_dismissed: ['Fresh'] };
  // «Не показывать» у каждого своё (services/hidden.js): у владельца — horror, у человека список пуст
  const asked = [];
  const hiddenTags = async (person) => { asked.push(person ? person.id : 'owner'); return person ? [] : ['horror']; };
  const owner = recService({ rows, settings, hiddenTags });
  const person = { id: 'uvera', isOwner: false };

  // Владелец: «не интересно» и его скрытые теги действуют, играно учитывается
  const ownerList = await owner.service.library({ now: recommendNow });
  assert.deepStrictEqual(recIds(ownerList), ['Shown']);
  assert.strictEqual(ownerList.cold, false);

  // Человек без своих игр: вкус пустой, настройки и «Не показывать» владельца не его — «не интересно» и horror владельца ему не прячут
  const user = recService({ rows, settings, hiddenTags });
  const lib = await user.service.library({ person, now: recommendNow });
  assert.deepStrictEqual(recIds(lib).sort(), ['Fresh', 'Played', 'Shown'], 'его оценок и времени нет, все три не начаты');
  assert.ok(asked.includes('uvera'), 'список «Не показывать» спрошен у него самого');
  assert.strictEqual(lib.cold, true);
  assert.deepStrictEqual(lib.resume, []);
  assert.deepStrictEqual((await user.service.modes({ person })).taste, { stage: 'collection', games: 3 }, 'играно у него нет: игры есть, вкуса нет');

  // Свои оценки человека вкус дают
  await db.run("INSERT INTO user_games (user_id, game_id, playtime, lastPlayed, rating, status) VALUES ('uvera', 'Fresh', 7200, ?, 5, 'done')", [recommendNow - recommendDay]);
  assert.strictEqual((await user.service.modes({ person })).taste.stage, 'known');
});

// «Своими словами» в библиотеке (services/librarySearch.js): своя база — игры с тем, что о них знает список, люди и их доступ
async function wordsDb(t) {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT, link TEXT DEFAULT '', meta_locked TEXT DEFAULT '[]', tags TEXT DEFAULT '[]', description TEXT DEFAULT '',
      developer TEXT DEFAULT '', text_lang TEXT, language TEXT DEFAULT '', status TEXT DEFAULT '',
      playtime INTEGER DEFAULT 0, lastPlayed INTEGER DEFAULT 0, rating INTEGER DEFAULT 0, addedAt INTEGER DEFAULT 0, shelved_at INTEGER DEFAULT 0, ready INTEGER DEFAULT 1);
    CREATE TABLE game_about (game_id TEXT NOT NULL, lang TEXT NOT NULL, src TEXT NOT NULL DEFAULT '', about TEXT NOT NULL DEFAULT '', desc_text TEXT NOT NULL DEFAULT '',
      engine TEXT NOT NULL DEFAULT '', usd REAL NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game_id, lang));
    CREATE TABLE game_translation (id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE ask_log (user_id TEXT NOT NULL, game_id TEXT NOT NULL, qhash TEXT NOT NULL, spoilers INTEGER NOT NULL DEFAULT 0, seen TEXT NOT NULL DEFAULT '',
      answer TEXT NOT NULL DEFAULT '', sources TEXT NOT NULL DEFAULT '[]', usd REAL NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE users (id TEXT PRIMARY KEY, state TEXT NOT NULL DEFAULT '', games_limited INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE user_game_access (user_id TEXT NOT NULL, game_id TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id));
    CREATE TABLE user_games (user_id TEXT NOT NULL, game_id TEXT NOT NULL, playtime INTEGER NOT NULL DEFAULT 0, lastPlayed INTEGER NOT NULL DEFAULT 0,
      rating INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT '', favorite INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '',
      lists TEXT NOT NULL DEFAULT '[]', progress TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id));`);
  const prev = dbService.db;
  dbService.db = db;
  t.after(async () => { dbService.db = prev; await db.close(); });
  return db;
}

test('своими словами: список своих игр в запросе (теги, язык и перевод, наиграно, «о чём»), ответ — по номерам из списка, «без хоррора» сверяем сами; повтор — даром; людям — только открытые игры и по правилам «Спросить игру»; сбой не кешируется', async (t) => {
  const ls = require('../src/services/librarySearch.js');
  const llm = require('../src/services/llm.js');
  const options = require('../src/utils/options.js');
  const db = await wordsDb(t);
  const tl = b2Translate();
  Object.assign(ls.deps, { translate: tl, fetch: null, backoff: [1] });
  t.after(() => Object.assign(ls.deps, { translate: null, fetch: null, backoff: null }));
  const setOpt = (name, v) => { options.setOption(name, v); t.after(() => options.setOption(name, null)); };
  const OWNER = { id: 'owner', isOwner: true };
  // Доступ человека помнится на самом объекте (gameAccess) — каждый вызов с новым, как каждый запрос
  const nora = () => ({ id: 'u00000000000000a1', isOwner: false });
  const add = (id, cols) => db.run(`INSERT INTO games (id, ${Object.keys(cols).join(', ')}) VALUES (?, ${Object.keys(cols).map(() => '?').join(', ')})`, [id, ...Object.values(cols)]);
  await add('Sister_Agatha', { title: 'Sister Agatha', tags: JSON.stringify(['Nun', 'female protagonist', '2dcg']), text_lang: JSON.stringify({ main: 'ru', langs: ['ru'], original: 'ja' }), description: 'A young nun guards the chapel at night.', addedAt: 3 });
  await add('Chapel_Dark', { title: 'Chapel of Shadows', tags: JSON.stringify(['nun', 'хоррор']), text_lang: JSON.stringify({ main: 'en', langs: ['en'], original: 'ja' }), description: 'A nun and the thing in the crypt.', addedAt: 2 });
  await add('Long_Road', { title: 'Long Road', tags: JSON.stringify(['fantasy']), text_lang: JSON.stringify({ main: 'ja', langs: ['ja'] }), description: 'Knight story.', addedAt: 1 });
  await add('Secret_Game', { title: 'Secret Nun Story', tags: JSON.stringify(['nun']), description: 'Closed to Nora.', addedAt: 4 });
  await db.run("INSERT INTO game_about (game_id, lang, about) VALUES ('Long_Road', 'ru', 'Длинная история о рыцаре.'), ('Long_Road', 'en', 'A long knight story.')");
  await db.run("INSERT INTO game_translation (id, lang, state, done) VALUES ('Long_Road', 'ru', 'done', 120)");
  await db.run("INSERT INTO users (id, games_limited) VALUES ('u00000000000000a1', 1), ('u00000000000000b2', 0)");
  await db.run("INSERT INTO user_game_access (user_id, game_id) VALUES ('u00000000000000a1', 'Sister_Agatha'), ('u00000000000000a1', 'Chapel_Dark'), ('u00000000000000a1', 'Long_Road')");
  await db.run("INSERT INTO user_games (user_id, game_id, playtime, status) VALUES ('u00000000000000a1', 'Long_Road', 7200, 'dropped')");
  const Q = 'игра, где героиня — монахиня, без хоррора, есть русский перевод, короткая';

  // Без ключа нейросети — нельзя, и ни одного запроса
  assert.deepStrictEqual(await ls.price(OWNER, 'ru'), { allowed: false, reason: 'no-engine', usd: null });
  assert.deepStrictEqual((await ls.search(OWNER, { q: Q, lang: 'ru' })).json.reason, 'no-engine');

  let reply = null;
  const { base, seen } = await fakeLLM(t, (body, user) => reply(user, body));
  b2Key(t, 'sk-test0123456789abcdef');
  ls.deps.fetch = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init);
  const nOf = (user, title) => user.games.findIndex((l) => l.includes(title)) + 1;
  reply = (user) => ({ content: { exclude_tags: ['horror'], results: [
    { n: nOf(user, 'Chapel of Shadows'), why: 'Монахиня, склеп' }, { n: nOf(user, 'Sister Agatha'), why: 'Монахиня, текст на русском' },
    { n: 99, why: 'нет такой' }, { n: nOf(user, 'Sister Agatha'), why: 'второй раз' }] } });

  const price = await ls.price(OWNER, 'ru');
  assert.ok(price.allowed && price.owner && price.games === 4 && price.usd[1] > price.usd[0] && price.usd[1] < 0.01, `цена поиска меньше цента: ${JSON.stringify(price)}`);
  assert.strictEqual(seen.length, 0, 'цена — без запроса');

  const r1 = await ls.search(OWNER, { q: Q, lang: 'ru' });
  assert.strictEqual(r1.status, 200);
  assert.deepStrictEqual(r1.json.items, [{ id: 'Sister_Agatha', why: 'Монахиня, текст на русском' }], 'хоррор убран, хоть модель его и выбрала; чужой номер и повтор — долой');
  assert.deepStrictEqual([r1.json.total, r1.json.sent, r1.json.cut], [4, 4, false]);
  assert.ok(r1.json.usd > 0 && tl.spent.length === 1 && tl.spent[0][0] === 'llm', 'расход — в счётчик месяца');
  const sent = seen[0];
  assert.deepStrictEqual([sent.body.max_tokens, sent.user.request, Object.keys(sent.user)], [900, Q, ['request', 'common_tags', 'games']]);
  assert.match(sent.body.messages[0].content, /why: one short line in Russian/);
  const line = (title) => sent.user.games.find((l) => l.includes(title));
  assert.match(line('Sister Agatha'), /^\d+\. Sister Agatha \| tags: female protagonist, nun \| text: Russian \(translated from Japanese\) \| not started \| about: A young nun guards the chapel at night\.$/);
  assert.match(line('Long Road'), /text: Japanese; machine translation to Russian in the library \| not started \| about: Длинная история о рыцаре\./, '«о чём» — на языке человека');
  assert.match(line('Chapel of Shadows'), /tags: horror, nun/, 'теги — словами словаря');
  assert.ok(!sent.user.games.join('\n').includes('2dcg'), 'формат игры — не тег');
  const logged = await db.all('SELECT user_id, game_id, answer, usd FROM ask_log');
  assert.deepStrictEqual(logged.map((r) => [r.user_id, r.game_id]), [['owner', '']]);
  assert.ok(!JSON.stringify(logged).includes('монахиня'), 'в журнале — отпечаток запроса, не текст');

  // Тот же запрос по той же библиотеке — из журнала, без запроса; библиотека изменилась — снова к нейросети
  const again = await ls.search(OWNER, { q: ` ${Q.toUpperCase()} `, lang: 'ru' });
  assert.deepStrictEqual([seen.length, again.json.cached, again.json.usd, again.json.items], [1, true, 0, r1.json.items]);
  await db.run("UPDATE games SET status = 'done' WHERE id = 'Sister_Agatha'");
  await ls.search(OWNER, { q: Q, lang: 'ru' });
  assert.strictEqual(seen.length, 2);
  assert.match(seen[1].user.games.find((l) => l.includes('Sister Agatha')), /\| finished, not started \|/);

  // Люди: выключено — нельзя и без запроса; включено — только открытые игры, со своим наигранным
  assert.deepStrictEqual(await ls.price(nora(), 'ru'), { allowed: false, reason: 'ask-off', usd: null });
  assert.deepStrictEqual([(await ls.search(nora(), { q: Q, lang: 'ru' })).status, seen.length], [403, 2]);
  setOpt('ask_people', true);
  setOpt('ask_daily_cents', 20);
  const np = await ls.price(nora(), 'ru');
  assert.ok(np.allowed && !np.owner && np.games === 3 && np.capLeft === 20, JSON.stringify(np));
  reply = (user) => ({ content: { exclude_tags: [], results: user.games.map((l, i) => ({ n: i + 1, why: 'подходит' })) } });
  const r2 = await ls.search(nora(), { q: 'что-нибудь про монахиню', lang: 'ru' });
  assert.deepStrictEqual(r2.json.items.map((x) => x.id).sort(), ['Chapel_Dark', 'Long_Road', 'Sister_Agatha'], 'закрытой игры нет ни в запросе, ни в ответе');
  assert.ok(!seen[2].user.games.join('\n').includes('Secret'), 'название закрытой игры нейросети не уходит');
  assert.match(seen[2].user.games.find((l) => l.includes('Long Road')), /\| dropped, played 2 h \|/, 'статус и время — её, не владельца');
  assert.match(seen[2].user.games.find((l) => l.includes('Sister Agatha')), /\| not started \|/, 'статус владельца ей не виден');
  // Потолок дня — общий с вопросами к играм: кончился — ни цены, ни запроса
  await db.run("INSERT INTO ask_log (user_id, game_id, qhash, usd, at) VALUES ('u00000000000000b2', 'Some_Game', 'x', 0.25, ?)", [Date.now()]);
  assert.deepStrictEqual(await ls.price(nora(), 'ru'), { allowed: false, reason: 'ask-cap', usd: null, capLeft: 0 });
  assert.deepStrictEqual([(await ls.search(nora(), { q: 'другое', lang: 'ru' })).json.reason, seen.length], ['ask-cap', 3]);
  assert.strictEqual((await ls.search(OWNER, { q: 'другое', lang: 'ru' })).status, 200, 'владелец ищет без потолка');

  // Ответ не по делу — сбой, не «ничего не подошло», и в кеш не идёт; денег нет — отметка «кончились»
  reply = () => ({ content: 'просто слова' });
  const bad = await ls.search(OWNER, { q: 'короткая игра', lang: 'ru' });
  await ls.search(OWNER, { q: 'короткая игра', lang: 'ru' });
  assert.deepStrictEqual([bad.status, bad.json.reason, seen.length], [502, 'bad-answer', 6]);
  reply = () => ({ status: 402, text: '{"error":{"message":"Insufficient Balance"}}' });
  const broke = await ls.search(OWNER, { q: 'длинная игра', lang: 'ru' });
  assert.deepStrictEqual([broke.json.reason, tl.marked], ['quota', ['llm']]);
  // В запросе ничего не исключено («без», «no») — «исключённое» моделью искомого не убирает
  reply = (user) => ({ content: { exclude_tags: ['nun'], results: [{ n: nOf(user, 'Sister Agatha'), why: 'Монахиня' }] } });
  assert.deepStrictEqual((await ls.search(OWNER, { q: 'игра про монахиню', lang: 'ru' })).json.items.map((x) => x.id), ['Sister_Agatha']);
  assert.deepStrictEqual((await ls.search(OWNER, { q: 'не играл ещё, с монахиней', lang: 'ru' })).json.items.map((x) => x.id), ['Sister_Agatha'], '«не» — о статусе, не исключение');
  // Модель выбрала страшную игру и тега не назвала — «no horror» в запросе убирает её всё равно
  reply = (user) => ({ content: { exclude_tags: [], results: [{ n: nOf(user, 'Chapel of Shadows'), why: 'Монахиня' }, { n: nOf(user, 'Sister Agatha'), why: 'Монахиня' }] } });
  assert.deepStrictEqual((await ls.search(OWNER, { q: 'монахиня, no horror', lang: 'ru' })).json.items.map((x) => x.id), ['Sister_Agatha']);
  // Модели нет в таблице цен, и служба цену не назвала: человеку в счёт дня — худший случай (цент), и при ответе не по делу тоже;
  // владельцу — как есть
  {
    const ask = require('../src/services/ask.js');
    const noPrice = t.mock.method(llm, 'llmConfig', () => ({ base: llm.DEEPSEEK.base, model: 'no-price-model', key: 'k' }));
    options.setOption('ask_daily_cents', 1000);
    const was = await ask.spentToday();
    const unpriced = await ls.search(nora(), { q: 'монахиня без цены', lang: 'ru' });
    assert.deepStrictEqual([unpriced.status, unpriced.json.usd], [200, 0]);
    assert.ok(Math.abs((await ask.spentToday()) - was - 0.01) < 1e-9, 'в счёте дня — цент');
    reply = () => ({ content: 'просто слова' });
    assert.strictEqual((await ls.search(nora(), { q: 'монахиня без цены и ответа', lang: 'ru' })).json.reason, 'bad-answer');
    assert.ok(Math.abs((await ask.spentToday()) - was - 0.02) < 1e-9, 'ответ не по делу — тоже цент');
    reply = (user) => ({ content: { exclude_tags: [], results: user.games.map((l, i) => ({ n: i + 1, why: 'подходит' })) } });
    const ownerWas = (await ask.today()).owner.usd;
    assert.strictEqual((await ls.search(OWNER, { q: 'монахиня без цены владельцу', lang: 'ru' })).status, 200);
    assert.strictEqual((await ask.today()).owner.usd, ownerWas, 'владельцу без потолка лишнего не пишем');
    options.setOption('ask_daily_cents', 20);
    noPrice.mock.restore();
  }
  assert.strictEqual((await ls.search(OWNER, { q: '', lang: 'ru' })).status, 400);
  assert.strictEqual((await ls.search(OWNER, { q: 'x'.repeat(301), lang: 'ru' })).status, 400);
});

test('своими словами: «no horror» убирает и страшное (scary), и слово horror в названии или описании без тега, но не «No horror»; причина не утверждает, чего в игре нет', async (t) => {
  const ls = require('../src/services/librarySearch.js');
  const llm = require('../src/services/llm.js');
  const db = await wordsDb(t);
  Object.assign(ls.deps, { translate: b2Translate(), fetch: null, backoff: [1] });
  t.after(() => Object.assign(ls.deps, { translate: null, fetch: null, backoff: null }));
  const add = (id, title, tags, description) => db.run('INSERT INTO games (id, title, tags, description) VALUES (?, ?, ?, ?)', [id, title, JSON.stringify(tags), description]);
  // Тег-сосед (scary) и слово в описании без тега — тоже хоррор; «No horror», «ホラー要素なし» — нет
  await add('Saint_Lantern_Forest', 'Saint Lantern', ['scary', 'nun'], 'A saint keeps vigil in a haunted forest.');
  await add('Bell_Tower', 'Bell Tower Nights', ['teacher', 'nun'], 'Strategy RPG with horror elements.');
  await add('Pure_Nun', 'Pure Nun', ['nun', 'romance'], 'A nun and her beloved. No horror, just a warm story. ホラー要素なし。');
  await add('Quiet_Abbey', 'Quiet Abbey', ['nun'], 'A quiet abbey.');
  const { base, seen } = await fakeLLM(t, (body, user) => ({ content: { exclude_tags: [], results: user.games.map((l, i) => ({ n: i + 1, why: 'Монахиня' })) } }));
  b2Key(t, 'sk-test0123456789abcdef');
  ls.deps.fetch = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init);
  const OWNER = { id: 'owner', isOwner: true };
  const r = await ls.search(OWNER, { q: 'монахиня, no horror', lang: 'ru' });
  assert.deepStrictEqual(r.json.items.map((x) => x.id).sort(), ['Pure_Nun', 'Quiet_Abbey']);
  assert.match(seen[0].body.messages[0].content, /Never say a game lacks something \("no horror", "without X"\): a missing tag is not a fact/);
  // Без «no» — ничего не убирается
  const all = await ls.search(OWNER, { q: 'монахиня', lang: 'ru' });
  assert.strictEqual(all.json.items.length, 4);
});

test('своими словами: большая библиотека — список в пределах, сначала игры со словами запроса (но не со словом после «без»), у остальных строка короче; маленькая — целиком', () => {
  const ls = require('../src/services/librarySearch.js');
  const none = { about: new Map(), mt: new Map() };
  const row = (i, tags, desc = '') => ({ id: `G${i}`, title: `Game number ${i}`, tags: JSON.stringify(tags), description: desc || `Story ${i} `.repeat(40), addedAt: i, lastPlayed: 0 });
  const many = Array.from({ length: 400 }, (_, i) => ls.infoOf(row(i, ['fantasy', `tag${i % 37}`, 'magic', i % 3 ? 'horror' : 'cozy']), none, 'ru'));
  many.push(ls.infoOf(row(900, ['nun', 'magic'], 'A nun in a quiet abbey.'), none, 'ru'));
  const cat = ls.catalogOf(many, 'героиня монахиня nun, no horror', 'ru');
  const chars = cat.lines.reduce((s, l) => s + l.length + 4, 0);
  assert.ok(cat.cut && cat.total === 401 && cat.ids.length <= ls.GAMES_MAX && chars <= ls.CATALOG_CHARS, `${cat.ids.length} игр, ${chars} знаков`);
  assert.strictEqual(cat.ids[0], 'G900', 'игра со словом запроса — первой');
  assert.match(cat.lines[0], /about: A nun in a quiet abbey/);
  // «no horror»: игры с horror не поднимаются — дальше просто самые новые, как и без него
  assert.deepStrictEqual(cat.ids.slice(1, 4), ['G399', 'G398', 'G397']);
  assert.ok(cat.lines.slice(1).every((l) => !l.includes('about:')), 'у игр без слов запроса — без «о чём»');
  assert.deepStrictEqual(cat.common, ['fantasy', 'magic'], 'тег почти всех игр — в шапке, не в строках');
  assert.ok(!cat.lines.some((l) => /tags: [^|]*\b(?:magic|fantasy)\b/.test(l)));
  assert.deepStrictEqual(ls.wordsOf('nun, no horror, short', 'en'), ['nun', 'short']);
  const small = ls.catalogOf(many.slice(0, 20), 'nun', 'ru');
  assert.deepStrictEqual([small.cut, small.ids.length, small.ids[0]], [false, 20, 'G19'], 'всё влезло — целиком, новые первыми');
  // Ответ модели: только номера из списка, по разу, не больше RESULTS; отказ и иероглифы вместо причины — пустая строка
  const a = ls.answerOf({ exclude_tags: ['хоррор', 5], results: [{ n: 2, why: 'ок' }, { n: '3', why: "I'm sorry, but I can't help with that." }, { n: 2 }, { n: 0 }, { n: 4, why: '修道女のゲーム' }] }, 4);
  assert.deepStrictEqual(a, { items: [{ n: 2, why: 'ок' }, { n: 3, why: '' }, { n: 4, why: '' }], exclude: ['horror'] });
  assert.strictEqual(ls.answerOf({ results: 'нет' }, 4), null);
  assert.strictEqual(ls.answerOf(null, 4), null);
});

test('не показывать: запись списка ловит тему под всеми именами — тег игры, сырой тег сайта, тег картинки; соседи как в «Своими словами»', () => {
  const { matcher, expand, gameHit, clean, plain, NEAR_TAGS } = require('../src/utils/hiddenTags.js');
  const m = matcher(['Horror', 'Boys_Love']);
  // Теги игр: канонические, как их пишут сайты (словарь tagmap.json), и соседи темы (NEAR_TAGS)
  for (const tag of ['horror', 'Horror', 'хоррор', 'scary', 'Psychological Horror', 'jump scare']) assert.strictEqual(m.tag(tag), 'horror', tag);
  for (const tag of ['no horror', 'comedy', 'maid', '', null, undefined, 7]) assert.strictEqual(m.tag(tag), '', String(tag));
  // Теги картинок — с подчёркиванием, теги игр — с пробелом: одно и то же
  assert.strictEqual(m.tag('boys_love'), 'boys love');
  assert.strictEqual(m.tag('male/male'), 'boys love', 'сосед темы');
  assert.strictEqual(m.picture('jump_scare'), 'horror');
  assert.ok(m.pictures.includes('horror') && m.pictures.includes('boys_love') && !m.pictures.some((n) => n.includes(' ')));
  // Список карточки «Найти»: строки и объекты; причина — первая подошедшая запись
  assert.strictEqual(m.first(['Fantasy', { name: 'Horror' }]), 'horror');
  assert.strictEqual(m.first([{ name: 'Fantasy' }, 'male/male']), 'boys love');
  assert.strictEqual(m.first(['Fantasy']), '');
  assert.strictEqual(m.first('не список'), '');
  // Игра: строка tags из базы как есть; испорченная строка — не скрыта и не роняет
  assert.strictEqual(gameHit(m, '["Maid","Psychological Horror"]'), 'horror');
  assert.strictEqual(gameHit(m, ['maid']), '');
  assert.strictEqual(gameHit(m, 'не json'), '');
  assert.strictEqual(gameHit(matcher([]), '["horror"]'), '', 'пустой список ничего не прячет');
  // Сосед действует в одну сторону: скрыть «scary» — не значит скрыть horror
  const scary = matcher(['scary']);
  assert.deepStrictEqual([scary.tag('scary'), scary.tag('horror')], ['scary', '']);
  assert.deepStrictEqual([matcher(['violence']).tag('Gore'), matcher(['spiders']).tag('spider')], ['violence', 'spiders']);
  // Синонимы разметчика картинок (galleryTagWords.json): «cat girl» — и cat_ears
  assert.ok(expand('Cat Girl').has('cat ears'));
  assert.ok(NEAR_TAGS.horror.includes('scary'), 'ту же таблицу берёт поиск «Своими словами»');
  // В список не попадает мусор и темы, которые библиотека не показывает никогда
  assert.deepStrictEqual(clean(['  Cat_Ears ', 'cat ears', '', 7, null, 'x'.repeat(101), 'test-blocked']), ['cat ears']);
  assert.strictEqual(plain(' Jump_Scares  '), 'jump scares');
});

test('не показывать: список у каждого человека свой — владелец в settings, люди в user_hidden; способ «убирать» или «размывать»', async (t) => {
  const db = await hiddenDb(t);
  const hidden = require('../src/services/hidden.js');
  const anna = { id: 'uanna', isOwner: false };
  const boris = { id: 'uboris', isOwner: false };
  assert.deepStrictEqual(await hidden.read(), { tags: [], mode: 'hide' });
  // Прежний список владельца (теги картинок через подчёркивание) читается как есть
  await db.run("INSERT INTO settings (key, value) VALUES ('hidden_tags', ?)", [JSON.stringify(['jump_scare', 'maid'])]);
  assert.deepStrictEqual((await hidden.read({ id: 'owner', isOwner: true })).tags, ['jump scare', 'maid']);
  assert.deepStrictEqual((await hidden.read(anna)).tags, [], 'список владельца — не список человека');
  // Добавить, повтор не удваивает, убрать; способ меняется отдельно и переживает правку списка
  assert.deepStrictEqual(await hidden.change(anna, { add: ['Horror', 'horror', 'Spiders'], mode: 'blur' }), { tags: ['horror', 'spiders'], mode: 'blur' });
  assert.deepStrictEqual(await hidden.change(anna, { remove: ['SPIDERS'] }), { tags: ['horror'], mode: 'blur' });
  assert.deepStrictEqual(await hidden.change(anna, { mode: 'мусор' }), { tags: ['horror'], mode: 'blur' });
  assert.deepStrictEqual(await hidden.change(null, { add: ['Gore'], remove: ['maid'] }), { tags: ['jump scare', 'gore'], mode: 'hide' });
  assert.deepStrictEqual(JSON.parse((await db.get("SELECT value FROM settings WHERE key = 'hidden_tags'")).value), ['jump scare', 'gore']);
  assert.deepStrictEqual(await db.all('SELECT user_id, tags, mode FROM user_hidden'), [{ user_id: 'uanna', tags: '["horror"]', mode: 'blur' }]);
  // Испорченные строки — как пустой список
  await db.run("INSERT INTO user_hidden (user_id, tags, mode) VALUES ('uboris', 'не json', 'странный')");
  assert.deepStrictEqual(await hidden.read(boris), { tags: [], mode: 'hide' });

  // Игры: скрытые у человека — по тегам игры, с записью-причиной
  assert.deepStrictEqual([...await hidden.gamesOf(anna)], [['Haunt', 'horror'], ['Scare', 'horror']]);
  assert.deepStrictEqual([...await hidden.gamesOf(null)], [['Gore', 'gore']]);
  assert.deepStrictEqual([...await hidden.gamesOf(boris)], []);
  // Картинки и подбор: у «убирать» имена идут в hide, у «размывать» — в veil, и подбор при нём игр не убирает
  const mine = await hidden.forPerson(anna);
  assert.deepStrictEqual([mine.hide, mine.veil.includes('scary'), await hidden.namesFor(anna)], [[], true, []]);
  const own = await hidden.forPerson(null);
  assert.deepStrictEqual([own.veil, own.hide.includes('jump_scare'), (await hidden.namesFor(null)).includes('blood')], [[], true, true]);
  // Ответ окну: таблица «имя темы → запись», по ней окно сверяет теги игр и карточек «Найти»
  const view = await hidden.view(anna);
  assert.deepStrictEqual([view.tags, view.mode, view.of.scary, view.of['хоррор'], view.of.maid], [['horror'], 'blur', 'horror', 'horror', undefined]);

  // Подсказки: теги игр человека, частые первыми, без формата; теги картинок — только те, которых среди тегов игр нет
  const pictures = { tags: ['maid', 'spider', 'red_hair'], games: { Haunt: [0, 5, 1, 3], Calm: [1, 2, 2, 9], Чужая: [2, 4] } };
  const all = await hidden.suggest(anna, { pictures });
  // Первыми — темы, которые обычно прячут (в том числе с картинок), потом остальные, частые раньше
  assert.deepStrictEqual(all.slice(0, 5).map((x) => x.tag), ['gore', 'psychological horror', 'scary', 'spider', 'maid']);
  assert.ok(all.some((x) => x.tag === 'scary' && x.n === 1) && !all.some((x) => x.tag === '2dcg'));
  assert.deepStrictEqual(all.filter((x) => x.pic), [{ tag: 'spider', n: 2, pic: true }, { tag: 'red hair', n: 1, pic: true }]);
  // Человеку с ограниченным списком игр — только из открытых ему
  assert.deepStrictEqual((await hidden.suggest(boris, { pictures })).map((x) => x.tag).sort(), ['cozy', 'maid', 'no horror', 'red hair', 'spider']);
});

test('не показывать: подсказки — тег, что есть у большей части игр, в конце: промах по такому чипу убрал бы почти всю библиотеку', async (t) => {
  const db = await hiddenDb(t);
  const hidden = require('../src/services/hidden.js');
  // maid и scary — у трёх игр из пяти: в конце, хоть scary и тема, которую обычно прячут
  await db.run(`UPDATE games SET tags = '["Gore","Monster","Maid","Scary"]' WHERE id = 'Gore'`);
  await db.run(`UPDATE games SET tags = '["Cozy","Maid","No Horror","Scary"]' WHERE id = 'Calm'`);
  const tags = (await hidden.suggest({ id: 'uanna', isOwner: false })).map((x) => x.tag);
  assert.deepStrictEqual(tags, ['gore', 'psychological horror', 'cozy', 'monster', 'no horror', 'nun', 'maid', 'scary']);
});

test('не показывать: кадры, сцены и ленты людей — кадр с тегом находится по файлу тегов; «убирать» выкидывает, «размывать» помечает', async (t) => {
  const db = await hiddenDb(t);
  const hidden = require('../src/services/hidden.js');
  const { GalleryService } = require('../src/services/gallery.js');
  const { LibraryScenes } = require('../src/services/libraryScenes.js');
  const real = require('../src/services/galleryTags.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'hidden-tags-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.tags = { version: 'wd', unpack: real.unpack, list: async () => [null, 'maid', 'horror', 'jump_scare'] };
  await fsp.mkdir(path.join(root, '_media', 'G'), { recursive: true });
  const write = (items) => fsp.writeFile(svc.tagsPath('G'), JSON.stringify({ model: 'wd', items }));
  await write({ 'a.png\n1': real.pack([1, 230]), 'b.png\n1': real.pack([1, 200, 2, 240]), 'c.png\n1': real.pack([3, 250]), 'weak.png\n1': real.pack([2, 20]), 'none.png\n1': '' });
  const anna = { id: 'uanna', isOwner: false };
  await hidden.change(anna, { add: ['horror'] });
  const mine = await hidden.forPerson(anna);
  // Картинки: файл → тег разметчика; слабая уверенность кадр не закрывает
  const files = await svc.filesWithTags('G', mine.hide);
  assert.deepStrictEqual([...files], [['b.png', 'horror'], ['c.png', 'jump_scare']]);
  assert.deepStrictEqual([mine.match.picture(files.get('b.png')), mine.match.picture(files.get('c.png'))], ['horror', 'horror']);
  assert.strictEqual(await svc.filesWithTags('G', mine.hide), files, 'тот же файл и список — из памяти');
  assert.deepStrictEqual([...await svc.filesWithTags('G', [])], []);
  assert.deepStrictEqual([...await svc.filesWithTags('Нет', mine.hide)], [], 'игра не размечена');
  await write({ 'a.png\n1': real.pack([2, 240]) });
  await fsp.utimes(svc.tagsPath('G'), new Date(), new Date(Date.now() + 5000));
  assert.deepStrictEqual([...await svc.filesWithTags('G', mine.hide)], [['a.png', 'horror']], 'разбор дописал файл — читаем заново');

  // Сцены: «убирать» — строки нет, «размывать» — строка с veil; сцена закрыта, если тег есть на любом её кадре
  const index = path.join(root, 'index.json');
  const tagsFile = path.join(root, 'tags.json');
  await fsp.writeFile(index, '{}');
  await fsp.writeFile(tagsFile, '{}');
  const albums = [
    { key: 'e/One', script: 's', kind: 'cg', files: ['a.png', 'b.png'] },
    { key: 'e/Two', script: 's', kind: 'cg', files: ['c.png'] },
    { key: 'e/Three', script: 's', kind: 'cg', files: ['d.png'] },
  ];
  const gallery = { indexPath: () => index, tagsPath: () => tagsFile, cached: async () => ({ albums }), gameTags: async () => ({ files: ['a.png', 'b.png', 'c.png'], tags: [{ tag: 'maid', f: [0, 2] }, { tag: 'horror', f: [1] }] }) };
  const lib = new LibraryScenes();
  lib.setDependencies({ gallery });
  const rowsOf = (r) => r.games.flatMap((g) => g.rows.map((x) => [x.title, x.veil || '']));
  assert.deepStrictEqual(rowsOf(await lib.list(['G'], { hide: mine.hide })), [['Two', ''], ['Three', '']]);
  assert.deepStrictEqual(rowsOf(await lib.list(['G'], { veil: mine.hide })), [['One', 'horror'], ['Two', ''], ['Three', '']]);
  assert.deepStrictEqual(rowsOf(await lib.list(['G'], {})), [['One', ''], ['Two', ''], ['Three', '']], 'пометка не остаётся в памяти строк');

  // Ленты «Кто есть кто»: ключ плитки — «альбом\nномер сцены»
  const scenes = await hidden.scenesOf(lib, 'G', mine.hide);
  assert.deepStrictEqual([...scenes], [['e/One\n0', 'horror']]);
  const view = { people: [{ id: 'p1', scenes: 2, strip: [{ k: 'e/One\n0', c: 'a.png' }, { k: 'e/Two\n0', c: 'c.png' }] }, { id: 'p2' }], places: [] };
  const cut = await hidden.peopleView(anna, 'G', view, lib);
  assert.deepStrictEqual(cut.people.map((p) => (p.strip || []).map((s) => s.k)), [['e/Two\n0'], []]);
  assert.strictEqual(cut.people[0].scenes, 2);
  await hidden.change(anna, { mode: 'blur' });
  const blur = await hidden.peopleView(anna, 'G', view, lib);
  assert.deepStrictEqual(blur.people[0].strip, [{ k: 'e/One\n0', c: 'a.png', v: 'horror' }, { k: 'e/Two\n0', c: 'c.png' }]);
  assert.strictEqual(await hidden.peopleView(null, 'G', view, lib), view, 'у владельца список пуст — ответ тот же объект');
  // Главный кадр человека (main) — кадр сцены: скрытая сцена не всплывает через него, и у человека без ленты тоже
  const withMain = { people: [{ id: 'p1', strip: [{ k: 'e/Two\n0', c: 'c.png' }], main: { f: 'a.png', k: 'e/One\n0' } }, { id: 'p2', main: { f: 'a.png', k: 'e/One\n0' } }, { id: 'p3', main: { f: 'c.png', k: 'e/Two\n0' } }], places: [] };
  await hidden.change(anna, { mode: 'hide' });
  const cutMain = await hidden.peopleView(anna, 'G', withMain, lib);
  assert.deepStrictEqual(cutMain.people.map((p) => p.main?.k), [undefined, undefined, 'e/Two\n0'], 'убирать: чужой скрытой сцены в main нет');
  await hidden.change(anna, { mode: 'blur' });
  const blurMain = await hidden.peopleView(anna, 'G', withMain, lib);
  assert.deepStrictEqual(blurMain.people.map((p) => [p.main.k, p.main.v]), [['e/One\n0', 'horror'], ['e/One\n0', 'horror'], ['e/Two\n0', undefined]], 'размывать: у скрытой сцены v');
  const bare = { people: [{ id: 'p2' }] };
  assert.strictEqual(await hidden.peopleView(anna, 'G', bare, { rowsOf: async () => { throw new Error('не звать'); } }), bare, 'лент нет — сцены не читаем');
  await db.run('DELETE FROM user_hidden');
});

// --- Журнал вкуса и лента «По вкусу» (services/taste.js) ---
// Игры с векторами во временной папке: cluster 'x' и 'y' — два «вкуса» (векторы почти параллельны внутри и перпендикулярны между собой)
async function tasteRig(t, games, { strictOf, now0 = 1_700_000_000_000, ...opts } = {}) {
  const { GalleryService } = require('../src/services/gallery.js');
  const real = require('../src/services/galleryTags.js');
  const { createTaste } = require('../src/services/taste.js');
  const { lib } = await libraryRig(t);
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'taste-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: root });
  svc.vision = { available: true, version: 'v', embedModel: 'clip' };
  const names = ['kimono', 'maid', 'toddler', 'no_humans'];
  svc.tags = Object.assign(Object.create(real), { version: 'v', list: async () => names });
  svc.frameSize = async () => null;
  const pack = (...ids) => real.pack(ids.flatMap((i) => [i, 200]));
  const vec = (cluster, j) => Buffer.from(Int8Array.from({ length: 512 }, (_, k) => (k === (cluster === 'x' ? 1 : 2) ? 120 : k === 10 + j ? 8 : 0))).toString('base64');
  const indexes = {};
  svc.cached = async (id) => indexes[id] || null;
  const files = {};
  for (const [id, spec] of Object.entries(games)) {
    // spec: { cluster, tags?: { файл: [теги] } }; два альбома по два кадра: id-1.png, id-1b.png, id-2.png, id-2b.png
    const list = ['1', '1b', '2', '2b'].map((n) => `${id}-${n}.png`);
    files[id] = list;
    indexes[id] = { albums: [{ key: 'a1', kind: 'cg', w: 800, h: 600, files: list.slice(0, 2), cover: list[0] }, { key: 'a2', kind: 'cg', w: 800, h: 600, files: list.slice(2), cover: list[2] }] };
    await fsp.mkdir(path.join(root, id), { recursive: true });
    await fsp.writeFile(svc.tagsPath(id), JSON.stringify({ model: 'v', items: Object.fromEntries(list.map((f) => [`${f}\n1`, pack(...((spec.tags || {})[f] || [0]))])) }));
    await fsp.writeFile(svc.picturesPath(id), JSON.stringify({ model: 'clip', items: Object.fromEntries(list.map((f, i) => [`${f}\n1`, vec(spec.cluster, i)])) }));
    await lib.get().run('INSERT INTO games (id, title, shelved_at) VALUES (?, ?, 0)', [id, `Игра ${id}`]);
  }
  // Строгая карта: по умолчанию в ней все кадры; подменяется в тесте
  const strict = { of: strictOf || (async (id) => (files[id] ? new Map(files[id].map((f) => [f, { a: 'x', face: null }])) : null)) };
  let clock = now0;
  const taste = createTaste({ db: lib, gallery: svc, strict, now: () => clock, rng: () => 0.5, ...opts });
  return { lib, svc, taste, strict, files, ids: Object.keys(games), advance: (ms) => { clock += ms; }, at: () => clock };
}
const tasteGames = (xs, ys) => ({
  ...Object.fromEntries(Array.from({ length: xs }, (_, i) => [`X${i}`, { cluster: 'x' }])),
  ...Object.fromEntries(Array.from({ length: ys }, (_, i) => [`Y${i}`, { cluster: 'y' }])),
});

test('лента по вкусу: до 12 отметок — главы без меток, ответ говорит, сколько из 12', async (t) => {
  const { taste, ids } = await tasteRig(t, tasteGames(6, 6));
  for (let i = 0; i < 3; i++) await taste.mark({ isOwner: true }, 'X0', `X0-${i}.png`, 'heart');
  const out = await taste.feed({ isOwner: true }, ids);
  assert.deepStrictEqual([out.ready, out.marks, out.need], [false, 3, 12]);
  assert.strictEqual(out.games.length, 12, 'все игры пула');
  assert.ok(out.games.every((g) => !g.pick && !g.why && g.frames.length === 2 && g.total === 2));
});

// 20 игр одного вкуса и 4 другого: у отметок на «x» все семь глав по вкусу — из «x» (топ 2T из четырнадцати — только они)
async function tasteReady(t, extra = {}) {
  const rig = await tasteRig(t, tasteGames(20, 4), extra);
  const owner = { isOwner: true };
  for (let i = 0; i < 14; i++) { rig.advance(1000); await rig.taste.mark(owner, `X${i}`, `X${i}-1.png`, i % 2 ? 'similar' : 'heart'); }
  return { ...rig, owner };
}
test('лента по вкусу: в круге 7 глав по вкусу и 3 наугад на местах 3, 6, 9; главы по вкусу — игры, похожие на отмеченные', async (t) => {
  const { taste, ids, owner } = await tasteReady(t);
  const out = await taste.feed(owner, ids);
  assert.deepStrictEqual([out.ready, out.marks, out.round], [true, 14, { taste: 7, random: 3 }]);
  assert.strictEqual(out.games.length, 10);
  assert.deepStrictEqual(out.games.map((g) => g.pick), ['taste', 'taste', 'random', 'taste', 'taste', 'random', 'taste', 'taste', 'random', 'taste']);
  for (const g of out.games.filter((x) => x.pick === 'taste')) {
    assert.ok(g.id.startsWith('X'), `по вкусу — только игры вкуса x, а не ${g.id}`);
    assert.ok(g.why.length >= 1 && g.why.length <= 3 && g.why.every((w) => ['look', 'similar', 'heart'].includes(w.kind) && w.game.startsWith('X')));
  }
  assert.ok(out.games.filter((x) => x.pick === 'random').every((g) => !g.why));
});

test('лента по вкусу: игры прошлых кругов (seen) не повторяются, пока есть другие; меньше 10 игр — 70/30 с округлением', async (t) => {
  const { taste, ids, owner } = await tasteReady(t);
  const first = await taste.feed(owner, ids);
  const seen = first.games.map((g) => g.id);
  const second = await taste.feed(owner, ids, { seen });
  assert.strictEqual(second.games.length, 10);
  assert.deepStrictEqual(second.games.filter((g) => seen.includes(g.id)), [], 'ни одной из прошлого круга');
  const small = await tasteRig(t, tasteGames(5, 0));
  for (let i = 0; i < 12; i++) { small.advance(1000); await small.taste.mark({ isOwner: true }, `X${i % 5}`, `X${i % 5}-${['1', '1b', '2', '2b'][i % 4]}.png`, 'heart'); }
  const few = await small.taste.feed({ isOwner: true }, small.ids);
  assert.deepStrictEqual(few.round, { taste: 4, random: 1 }, 'пять игр: 3,5 → 4 по вкусу и 1 наугад');
});

test('лента по вкусу: строгий отсев — альбом, которого нет в строгой карте, не идёт; игра со строгой картой null — не идёт вовсе; детский тег кадра — тоже', async (t) => {
  let cut = null;
  const games = { ...tasteGames(4, 0), K: { cluster: 'x', tags: { 'K-1.png': [2] } } };
  const rig = await tasteRig(t, games, { strictOf: async (id) => {
    if (id === 'X1') return null;
    const all = ['1', '1b', '2', '2b'].map((n) => `${id}-${n}.png`);
    return new Map(all.filter((f) => f !== cut).map((f) => [f, { a: 'x', face: null }]));
  } });
  const some = (list, id) => list.find((g) => g.id === id);
  let out = await rig.taste.feed({ isOwner: true }, rig.ids);
  assert.strictEqual(some(out.games, 'X1'), undefined, 'игра без строгой карты в новых местах не показывается');
  assert.strictEqual(some(out.games, 'K'), undefined, 'у K кадр с тегом про детей: игры в ленте нет (feedAlbums)');
  assert.deepStrictEqual(some(out.games, 'X0').frames.map((f) => f.file).sort(), ['X0-1.png', 'X0-2.png']);
  cut = 'X0-1b.png';
  out = await rig.taste.feed({ isOwner: true }, rig.ids);
  assert.deepStrictEqual(some(out.games, 'X0').frames.map((f) => f.file).sort(), ['X0-1.png', 'X0-2.png'], 'второго кадра альбома нет в карте — альбом остаётся, кадр не берётся');
  cut = 'X0-1.png';
  out = await rig.taste.feed({ isOwner: true }, rig.ids);
  assert.strictEqual(some(out.games, 'X0'), undefined, 'первого кадра альбома нет в карте — альбома нет, а с одним альбомом игра не глава');
});

test('лента по вкусу: «почему» — до трёх кадров журнала из пула, вид отметки; кадр под строгим отсевом и со скрытым тегом не показываются', async (t) => {
  let cut = new Set();
  const games = { ...tasteGames(20, 4), M: { cluster: 'x', tags: { 'M-1.png': [1], 'M-2.png': [1] } } };
  const rig = await tasteRig(t, games, { strictOf: async (id) => new Map(['1', '1b', '2', '2b'].map((n) => `${id}-${n}.png`).filter((f) => !cut.has(f)).map((f) => [f, { a: 'x', face: null }])) });
  const owner = { isOwner: true };
  for (let i = 0; i < 12; i++) { rig.advance(1000); await rig.taste.mark(owner, `X${i}`, `X${i}-1.png`, 'heart'); }
  await rig.taste.mark(owner, 'M', 'M-1.png', 'heart');
  const whys = (out) => out.games.flatMap((g) => g.why || []);
  let out = await rig.taste.feed(owner, rig.ids);
  assert.ok(whys(out).length > 0 && out.games.every((g) => !g.why || g.why.length <= 3));
  assert.ok((await rig.taste.pool(['M'])).get('M').ok.has('M-1.png') && !(await rig.taste.pool(['M'], { hide: ['maid'] })).get('M')?.ok.has('M-1.png'), 'кадр с тегом maid в пуле есть, а при скрытом maid — нет');
  cut = new Set(['X0-1.png', 'X1-1.png', 'X2-1.png', 'X3-1.png', 'X4-1.png', 'X5-1.png']);
  out = await rig.taste.feed(owner, rig.ids);
  assert.ok(!whys(out).some((w) => cut.has(w.file)), 'кадры вне строгой карты в «почему» не попадают');
  out = await rig.taste.feed(owner, rig.ids, { hide: ['maid'] });
  assert.ok(!whys(out).some((w) => w.file === 'M-1.png'), 'кадр со скрытым тегом в «почему» не попадает');
});

test('детское в новых местах: названия работ — японские слова (и «魔法少女») и child/kids/preteen; «Younger Sister», «Baby» — не детское', () => {
  const { blockedTitle } = require('../src/utils/blockedTags.js');
  for (const bad of ['魔法少女 まじかる', 'ツルペタ学園', 'Kindergarten Days', 'Preteen Quest', 'Child of the Harbor', 'Children', 'Kids Room', 'ランドセル少女']) assert.strictEqual(blockedTitle(bad), true, bad);
  for (const ok of ['Younger Sister', 'Baby Doll', 'Useless Princess', 'Kindred Spirits', '触尾の塔']) assert.strictEqual(blockedTitle(ok), false, ok);
  assert.strictEqual(blockedTitle('Baby', 'Younger Sister', ''), false);
  assert.strictEqual(blockedTitle('Fine', 'こどもの部屋'), true, 'японское название — второй аргумент');
});

test('лента по вкусу: пока вкус не набран, векторы разбора (searchData) не читаются; набран — читаются', async (t) => {
  const { taste, svc, ids } = await tasteRig(t, tasteGames(6, 6));
  const owner = { isOwner: true };
  let reads = 0;
  const real = svc.searchData.bind(svc);
  svc.searchData = async (id) => { reads++; return real(id); };
  for (let i = 0; i < 11; i++) await taste.mark(owner, `X${i % 6}`, `X${i % 6}-${['1', '1b', '2', '2b'][i % 4]}.png`, 'heart');
  const cold = await taste.feed(owner, ids);
  assert.deepStrictEqual([cold.ready, reads], [false, 0], 'вкуса нет — файлы разбора не поднимались');
  await taste.mark(owner, 'X0', 'X0-2b.png', 'heart');
  await taste.mark(owner, 'X1', 'X1-2b.png', 'heart');
  const warm = await taste.feed(owner, ids);
  assert.deepStrictEqual([warm.ready, reads > 0], [true, true]);
});

test('журнал вкуса — не в списке восстановления: по всему телу RESTORE_TABLES', async () => {
  const src = await fsp.readFile(path.join(API, 'src/routes/backup.js'), 'utf8');
  const from = src.indexOf('RESTORE_TABLES = [');
  const body = src.slice(from, src.indexOf('\n];', from));
  assert.ok(from > 0 && body.length > 200, 'тело списка найдено целиком');
  assert.ok(!/taste_log/.test(body));
});

test('«Не показывать» и любимые теги: слово по-русски, которое знает словарь, хранится английским именем', async () => {
  const { englishTag } = require('../src/utils/tags.js');
  const { matcher } = require('../src/utils/hiddenTags.js');
  assert.strictEqual(englishTag('магия'), 'magic');
  // Скрытый «beach» прячет и карточку, где тег записан по-русски
  assert.strictEqual(matcher(['beach']).first(['пляж']), 'beach');
});

// ---- «Для других» (services/others.js) ----
// База в памяти с теми же таблицами; кэш сервиса перечитывается перед каждым тестом (reload)
async function othersDb(t) {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, ready INTEGER DEFAULT 1, shelved_at INTEGER DEFAULT 0);
    CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT '', games_limited INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE user_game_access (user_id TEXT NOT NULL, game_id TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id));
    CREATE TABLE person_public (user_id TEXT PRIMARY KEY, shown TEXT NOT NULL DEFAULT '', visible INTEGER NOT NULL DEFAULT 1, share TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0, show_game INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE person_hidden_games (user_id TEXT NOT NULL, game_id TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id));
    CREATE TABLE gallery_looks (user_id TEXT NOT NULL, game_id TEXT NOT NULL, setting TEXT NOT NULL, value TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id, setting));
    CREATE TABLE person_blocks (user_id TEXT NOT NULL, other_id TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, other_id));
    INSERT INTO games (id) VALUES ('G1'), ('G2'), ('Shelf');
    UPDATE games SET shelved_at = 5 WHERE id = 'Shelf';
    INSERT INTO users (id, name, created_at, state) VALUES ('uvera', 'vera-login', 5, 'removed');
    INSERT INTO users (id, name, created_at, games_limited) VALUES ('uanna', 'anna-login', 10, 1), ('uboris', 'boris-login', 20, 1);
    INSERT INTO user_game_access (user_id, game_id) VALUES ('uanna', 'G1'), ('uanna', 'Shelf'), ('uboris', 'G2'), ('uboris', 'Shelf');`);
  const prev = dbService.db;
  dbService.db = db;
  const others = require('../src/services/others.js');
  await others.reload();
  others.forgetWrites();
  t.after(async () => { dbService.db = prev; await db.close(); others.forgetWrites(); });
  return { db, others };
}

test('для других: имя — «#N» по порядку создания (убранные номер хранят), логин не светится; 1–24 знака, без невидимых и «#число»; повтор без учёта регистра занят, своё — можно', async (t) => {
  const { others } = await othersDb(t);
  assert.deepStrictEqual(await Promise.all(['owner', 'uvera', 'uanna', 'uboris'].map((id) => others.displayName(id))), ['#1', '#2', '#3', '#4']);
  const seen = [];
  const on = (e) => seen.push(e);
  others.events.on('changed', on);
  t.after(() => others.events.off('changed', on));
  assert.deepStrictEqual((await others.setOwn('uanna', { name: '  Аня ' })).name, 'Аня');
  assert.strictEqual(await others.displayName('uanna'), 'Аня');
  assert.deepStrictEqual(seen, [{ kind: 'name', person: 'uanna', name: 'Аня' }]);
  assert.deepStrictEqual(await others.checkName('аня', 'uboris'), { status: 409, reason: 'shown-taken' });
  assert.strictEqual(await others.checkName('АНЯ', 'uanna'), null, 'своё имя — можно');
  for (const bad of ['#5', '#12345', 'a'.repeat(25), '​Аня2', 'Бо\nря', ' ', 'x\u0007']) assert.deepStrictEqual(await others.checkName(bad, 'uboris'), { status: 400, reason: 'shown-bad' }, JSON.stringify(bad));
  assert.strictEqual(await others.checkName('я'.repeat(24), 'uboris'), null);
  assert.strictEqual(await others.checkName('#гость', 'uboris'), null, 'решётка в начале — не беда, если дальше не одни цифры');
  // Логины имён не занимают: по ответу нельзя узнать, есть ли такой логин
  assert.strictEqual(await others.checkName('anna-login', 'uboris'), null);
  for (const patch of [{ name: 5 }, { visible: 'yes' }, { share: 1 }, { admin: true }, null]) await assert.rejects(others.setOwn('uboris', patch), (e) => e.status === 400 && e.reason === 'bad', JSON.stringify(patch));
  // Пустое имя — убрать: снова «#N»
  assert.strictEqual((await others.setOwn('uanna', { name: '' })).name, '');
  assert.strictEqual(await others.displayName('uanna'), '#3');
  assert.strictEqual((await others.mine('uanna')).fallback, '#3');
  // Владелец — тот же путь, без users
  await others.setOwn('owner', { name: 'Хозяин' });
  assert.deepStrictEqual([...(await others.namesOf(['owner', 'uanna', 'uboris']))], [['owner', 'Хозяин'], ['uanna', '#3'], ['uboris', '#4']]);
  assert.strictEqual(await others.checkName('хозяин', 'uboris').then((r) => r.reason), 'shown-taken');
  // Без записи в таблице — тоже «#N», а не пусто
  assert.strictEqual(await others.displayName('uunknown'), '#?');
});

test('для других: видимость — liveIn, visibleTo и blocked взаимны; скрытая игра закрывает и присутствие, и прогресс; progressVisible — по обе стороны и на игру; сорвавшееся перечитывание кэш не открывает', async (t) => {
  const { others } = await othersDb(t);
  assert.deepStrictEqual([others.liveIn('uanna'), others.shareState('uanna'), others.sharesProgress('uanna'), others.pref('uanna', 'visible')], [true, '', false, true], 'по умолчанию видно, прогресс не выбран');
  await others.setOwn('uanna', { visible: false });
  assert.deepStrictEqual([others.liveIn('uanna'), others.liveIn('uanna', 'G1'), others.visibleTo('owner', 'uanna'), others.visibleTo('uanna', 'uanna')], [false, false, false, true], 'себя виден всегда');
  await others.setOwn('uanna', { visible: true });
  await others.setHidden('uanna', 'G1', true);
  assert.deepStrictEqual([others.liveIn('uanna', 'G1'), others.liveIn('uanna', 'G2'), others.hiddenGame('uanna', 'G1'), others.visibleTo('owner', 'uanna', 'G1'), others.visibleTo('owner', 'uanna')], [false, true, true, false, true]);
  assert.deepStrictEqual((await others.mine('uanna')).hidden, ['G1']);
  await others.setHidden('uanna', 'G1', false);
  // Прогресс
  await others.setOwn('uanna', { share: true });
  await others.setOwn('owner', { share: true });
  assert.deepStrictEqual([others.shareState('uanna'), others.shareState('uboris')], ['on', '']);
  assert.strictEqual(await others.progressVisible('owner', 'uanna', 'G1'), true);
  assert.strictEqual(await others.progressVisible('uanna', 'owner', 'G1'), true);
  assert.strictEqual(await others.progressVisible('owner', 'uanna', 'G2'), false, 'Ане игра закрыта');
  assert.strictEqual(await others.progressVisible('owner', 'owner', 'G1'), false, 'себя — нет');
  await others.setHidden('owner', 'G1', true);
  assert.deepStrictEqual([others.sharesProgress('owner'), others.sharesProgress('owner', 'G1'), await others.progressVisible('uanna', 'owner', 'G1')], [true, false, false], 'скрыл игру — прогресс в ней закрыт для всех, и сам чужого в ней не видит');
  await others.setHidden('owner', 'G1', false);
  await others.setOwn('uanna', { visible: false });
  assert.deepStrictEqual([others.sharesProgress('uanna', 'G1'), await others.progressVisible('owner', 'uanna', 'G1'), await others.progressVisible('uanna', 'owner', 'G1')], [false, false, false],
    '«Меня видно» выключено — прогресс закрыт в обе стороны, хотя «Показывать» включён');
  await others.setOwn('uanna', { visible: true });
  await others.setOwn('uanna', { share: false });
  assert.deepStrictEqual([others.shareState('uanna'), await others.progressVisible('owner', 'uanna', 'G1')], ['off', false]);
  await others.setOwn('uanna', { share: true });
  await others.block('uanna', 'owner');
  assert.deepStrictEqual([others.blocked('owner', 'uanna'), others.blocked('uanna', 'owner'), others.visibleTo('owner', 'uanna'), await others.progressVisible('owner', 'uanna', 'G1')], [true, true, false, false], 'блокировка — в обе стороны и сильнее всего');
  assert.strictEqual(others.blocked('uanna', 'uanna'), false);
  // Не загружено (сбой чтения) — закрыто, а не «видно»
  const db = dbService.db;
  await db.exec('ALTER TABLE person_blocks RENAME TO person_blocks_x');
  await assert.rejects(others.reload());
  assert.strictEqual(others.blocked('owner', 'uanna'), true, 'прежний кэш остаётся, пока новая загрузка не удалась');
  await db.exec('ALTER TABLE person_blocks_x RENAME TO person_blocks');
  await others.reload();
  assert.strictEqual(others.blocked('owner', 'uanna'), true);
});

test('для других: кого можно заблокировать — общая открытая игра; себя и свои блокировки не видно, заблокировавшие вас остаются; peopleFor без заблокированных в обе стороны; блокировка взаимна и тиха', async (t) => {
  const { others } = await othersDb(t);
  const ids = (list) => list.map((p) => p.id);
  assert.deepStrictEqual(ids(await others.reachable('owner')), ['uanna', 'uboris'], 'убранной Веры нет; Аня и Боря — через общие игры (у владельца открыто всё)');
  assert.deepStrictEqual(ids(await others.reachable('uanna')), ['owner'], 'у Ани с Борей общая только игра с полки, а она не в счёт — у них нет общей настоящей игры');
  await assert.rejects(others.block('uanna', 'uboris'), (e) => e.status === 404 && e.reason === 'not-found');
  await assert.rejects(others.block('uanna', 'uanna'), (e) => e.status === 404);
  await assert.rejects(others.block('uanna', 'uvera'), (e) => e.status === 404, 'убранного нет');
  const seen = [];
  const on = (e) => seen.push(e);
  others.events.on('changed', on);
  t.after(() => others.events.off('changed', on));
  await others.block('uanna', 'owner');
  assert.deepStrictEqual(seen, [{ kind: 'block', person: 'uanna', other: 'owner' }]);
  assert.deepStrictEqual(others.blockedBy('uanna'), ['owner']);
  assert.deepStrictEqual(ids(await others.reachable('uanna')), [], 'свои блокировки убраны');
  assert.deepStrictEqual(ids(await others.reachable('owner')), ['uanna', 'uboris'], 'заблокировавшая владельца Аня в его списке остаётся');
  assert.deepStrictEqual(ids(await others.peopleFor('G1', 'owner')), [], 'приглашать некого: Аня заблокирована (в обе стороны), Боре игра закрыта');
  assert.deepStrictEqual(ids(await others.peopleFor('G1', 'uanna')), []);
  assert.deepStrictEqual(ids(await others.peopleFor('G2', 'owner')), ['uboris']);
  await others.unblock('uanna', 'owner');
  assert.deepStrictEqual(ids(await others.peopleFor('G1', 'owner')), ['uanna']);
  await assert.rejects(others.unblock('uanna', 'owner'), (e) => e.status === 404, 'снимать нечего');
  // Общие игры у Ани и Бори появились — теперь они достижимы
  await dbService.db.run("INSERT INTO user_game_access (user_id, game_id) VALUES ('uboris', 'G1')");
  assert.deepStrictEqual(ids(await others.reachable('uanna')), ['owner', 'uboris']);
  // Без учётных записей людей нет
  const access = require('../src/utils/access.js');
  access.flags.accountsOn = false;
  t.after(() => { access.flags.accountsOn = true; });
  assert.deepStrictEqual([await others.peopleFor('G1', 'owner'), await others.reachable('owner')], [[], []]);
});

test('для других: не больше 30 записей в минуту с человека — 31-я «slow»; у другого человека счёт свой', async (t) => {
  const { others } = await othersDb(t);
  for (let i = 0; i < others.MAX_WRITES; i++) await others.setHidden('uanna', 'G1', i % 2 === 0);
  await assert.rejects(others.setHidden('uanna', 'G1', true), (e) => e.status === 429 && e.reason === 'slow');
  assert.strictEqual((await others.setHidden('uboris', 'G2', true)).hidden[0], 'G2');
});

test('для других: personal.carry переносит скрытые игры на новую (старая остаётся) и перечитывает кэш; чужие и повтор не мешают', async (t) => {
  const db = await withPersonalDb(t);
  const personal = require('../src/services/personal.js');
  const others = require('../src/services/others.js');
  t.after(async () => { await others.reload().catch(() => {}); });
  await db.run("INSERT INTO person_hidden_games (user_id, game_id) VALUES ('uanna', 'drop'), ('owner', 'drop'), ('uboris', 'other'), ('uanna', 'keep')");
  await others.reload();
  assert.deepStrictEqual([others.liveIn('uanna', 'keep'), others.liveIn('uboris', 'drop')], [false, true]);
  await personal.carry('drop', 'keep');
  assert.deepStrictEqual((await db.all('SELECT user_id, game_id FROM person_hidden_games ORDER BY user_id, game_id')).map((r) => `${r.user_id}|${r.game_id}`),
    ['owner|drop', 'owner|keep', 'uanna|drop', 'uanna|keep', 'uboris|other'], 'у Ани и владельца новая скрыта; у Бори с чужой игрой — ничего; старые строки на месте');
  assert.deepStrictEqual([others.liveIn('owner', 'keep'), others.liveIn('uanna', 'keep'), others.liveIn('uboris', 'keep')], [false, false, true], 'кэш уже знает');
  await personal.carry('drop', 'keep');
  assert.strictEqual((await db.get('SELECT COUNT(*) AS n FROM person_hidden_games')).n, 5, 'повторный перенос строк не плодит');
});

test('Для других: show_game — по умолчанию выключен, setOwn({showGame}) пишет, mine и pref знают', async (t) => {
  await othersDb(t);
  const others = require('../src/services/others.js');
  assert.deepStrictEqual(others.PREFS, { visible: 1, show_game: 0 });
  assert.strictEqual(others.pref('uanna', 'show_game'), false);
  assert.strictEqual((await others.mine('uanna')).showGame, false);
  const seen = [];
  others.events.on('changed', (e) => seen.push(e));
  t.after(() => others.events.removeAllListeners('changed'));
  const mine = await others.setOwn('uanna', { showGame: true });
  assert.strictEqual(mine.showGame, true);
  assert.strictEqual(mine.visible, true, 'соседний переключатель не тронут');
  assert.strictEqual(others.pref('uanna', 'show_game'), true);
  assert.deepStrictEqual(seen.map((e) => [e.kind, e.key, e.person]), [['pref', 'show_game', 'uanna']]);
  await others.reload();
  assert.strictEqual(others.pref('uanna', 'show_game'), true, 'записано в базу');
  assert.strictEqual(others.pref('uboris', 'show_game'), false);
  await assert.rejects(others.setOwn('uanna', { showGame: 'yes' }), (e) => e.status === 400);
});

test('свой список запретов владельца: запись как тег, формат строк и запятых, теги по границе «_», латиница — целым словом, CJK — подстрокой', (t) => {
  const bans = require('../src/utils/blockedTags.js');
  const { setSavedSecret } = require('../src/utils/secrets.js');
  const env = process.env.BLOCKED_TAGS;
  delete process.env.BLOCKED_TAGS;
  t.after(() => { setSavedSecret('blocked', ''); if (env !== undefined) process.env.BLOCKED_TAGS = env; });
  // Строки и запятые — одно и то же; повторы по нормализованному виду отбрасываются; пространство имён уходит
  assert.deepStrictEqual(bans.ownerLines(' ARC, Body  Horror\n\nbody-horror\r\nfemale:Foo_Bar ,猫耳'), ['ARC', 'Body  Horror', 'female:Foo_Bar', '猫耳']);
  assert.strictEqual(bans.ownerValid('a'), false, 'одна латинская буква закрыла бы половину названий');
  assert.strictEqual(bans.ownerValid('猫'), true);
  assert.deepStrictEqual(['!!', 'a b', '. .'].map((x) => bans.ownerValid(x)), [false, false, false], 'знаки и по одной букве — не слово');
  assert.deepStrictEqual(['18', 'a bc', 'body_x'].map((x) => bans.ownerValid(x)), [true, true, true]);
  assert.strictEqual(bans.ownerValid('x'.repeat(81)), false);
  assert.strictEqual(bans.ownerValid(Array.from({ length: 501 }, (_, i) => `tag${i}`).join('\n')), false);
  assert.strictEqual(bans.ownerValid(Array.from({ length: 500 }, (_, i) => `tag${i}`).join('\n')), true);
  setSavedSecret('blocked', 'ARC\nbody horror, 猫耳\nfemale:Foo-Bar');
  // Теги: «_», «-» и пробел равны, пространство имён не мешает; граница — «_», а не любая буква
  for (const tag of ['arc', 'female:ARC', 'male arc', 'big_arc_scene', 'body_horror', 'Body-Horror', 'foo bar', 'female:foo_bar', '猫耳少女']) assert.ok(bans.blockedTag(tag), `${tag} — закрыто`);
  for (const tag of ['search', 'march', 'foo', 'bar', 'horror', 'body']) assert.ok(!bans.blockedTag(tag), `${tag} — открыто`);
  assert.ok(bans.blockedWord('Foo Bar') && !bans.blockedWord('foo'), 'blockedWord берёт тот же список');
  assert.strictEqual(bans.tagsClear([{ tag: 'sole female' }, 'big hat']), true);
  assert.strictEqual(bans.tagsClear([{ tag: 'sole female' }, 'male:arc']), false, 'tagsClear — по списку владельца тоже');
  // Названия и тексты: латиница — целым словом (с любыми знаками между словами записи), CJK — подстрокой
  for (const text of ['My ARC game', 'arc.', 'Body   Horror (v2)', 'body-horror', 'foo bar', '猫耳の子']) assert.ok(bans.blockedTitle(text), `${text} — закрыто`);
  for (const text of ['Search', 'Marching ARCs', 'horror of body', 'foobar', 'A Normal Game']) assert.ok(!bans.blockedTitle(text), `${text} — открыто`);
  assert.ok(bans.blockedTitle('чистое', 'второй текст: arc'), 'любое из названий');
  // Знаки регулярного выражения в записи — просто знаки
  setSavedSecret('blocked', 'cc++\n(ab|cd)\n.*');
  assert.ok(bans.blockedTitle('learn cc++ today') && !bans.blockedTitle('learn cc today'));
  assert.ok(!bans.blockedTitle('anything at all'), '«.*» — не «всё» (и записью не считается: в ней нет слова)');
});

test('свой список запретов: .env главнее «Настроек», сохранённое действует сразу без перезапуска, кеши сбрасываются, отпечаток меняется', (t) => {
  const bans = require('../src/utils/blockedTags.js');
  const { setSavedSecret, secretFromEnv, describeSecret } = require('../src/utils/secrets.js');
  const env = process.env.BLOCKED_TAGS;
  delete process.env.BLOCKED_TAGS;
  t.after(() => { setSavedSecret('blocked', ''); if (env !== undefined) process.env.BLOCKED_TAGS = env; else delete process.env.BLOCKED_TAGS; bans.ownerRefresh(); });
  setSavedSecret('blocked', '');
  assert.strictEqual(bans.ownerKey(), '', 'списка нет — отпечатка нет, ключи кешей прежние');
  let dropped = 0;
  bans.onOwnerChange(() => { dropped++; });
  assert.ok(!bans.blockedTag('zzfirst'));
  setSavedSecret('blocked', 'zzfirst');
  assert.ok(bans.blockedTag('zzfirst'), 'сохранили — проверка видит сразу, БД не читается');
  bans.ownerRefresh();   // так делает маршрут «Настроек» после сохранения
  const first = bans.ownerKey();
  assert.match(first, /^[0-9a-f]{12}$/);
  assert.strictEqual(dropped, 1, 'кеши, посчитанные по прежнему списку, отпущены один раз');
  bans.ownerRefresh();
  assert.strictEqual(dropped, 1, 'список не менялся — второй раз не сбрасываем');
  // Порядок и повторы отпечаток не меняют, состав — меняет
  setSavedSecret('blocked', 'ZZFIRST\nzzfirst');
  assert.strictEqual(bans.ownerKey(), first);
  setSavedSecret('blocked', 'zzfirst\nzzsecond');
  assert.notStrictEqual(bans.ownerKey(), first);
  // .env главнее: вписанное в «Настройках» молчит, пока он задан; убрали из .env — снова оно
  process.env.BLOCKED_TAGS = 'zzenv';
  assert.ok(!bans.blockedTag('zzenv'), 'горячая проверка .env на каждом вызове не читает: список пересобирается по ownerRefresh');
  bans.ownerRefresh();
  assert.ok(secretFromEnv('blocked') && bans.blockedTag('zzenv') && !bans.blockedTag('zzsecond'), 'в силе только .env');
  assert.deepStrictEqual(describeSecret('blocked'), { set: true, fromEnv: true, tail: '', list: 'zzenv' });
  delete process.env.BLOCKED_TAGS;
  bans.ownerRefresh();
  assert.ok(bans.blockedTag('zzsecond') && !bans.blockedTag('zzenv'));
  setSavedSecret('blocked', '');
  assert.ok(!bans.blockedTag('zzsecond') && bans.ownerKey() === '', 'очистили — запретов владельца нет');
});

test('свой список запретов: поколение растёт на каждой смене, подписчик зовётся один раз, сбой подписчика не мешает остальным', (t) => {
  const bans = require('../src/utils/blockedTags.js');
  const { setSavedSecret } = require('../src/utils/secrets.js');
  const env = process.env.BLOCKED_TAGS;
  delete process.env.BLOCKED_TAGS;
  t.after(() => { setSavedSecret('blocked', ''); if (env !== undefined) process.env.BLOCKED_TAGS = env; });
  setSavedSecret('blocked', '');
  let first = 0;
  let second = 0;
  let boom = true;
  bans.onOwnerChange(() => { first++; if (boom) { boom = false; throw new Error('сбой подписчика'); } });
  bans.onOwnerChange(() => { second++; });
  const gen = bans.ownerGen();
  const quiet = t.mock.method(console, 'error', () => {});
  setSavedSecret('blocked', 'zzgen');
  quiet.mock.restore();
  assert.deepStrictEqual([bans.ownerGen() - gen, first, second], [1, 1, 1], 'один раз каждому, хотя первый упал');
  setSavedSecret('blocked', 'ZZGEN');
  bans.ownerRefresh();
  assert.deepStrictEqual([bans.ownerGen() - gen, first, second], [1, 1, 1], 'тот же список — поколение и подписчики на месте');
  setSavedSecret('blocked', 'zzgen\nzzmore');
  assert.deepStrictEqual([bans.ownerGen() - gen, first, second], [2, 2, 2]);
});

test('список «Не показывать»: включили и выключили список владельца — записи человека те же', (t) => {
  const { setSavedSecret } = require('../src/utils/secrets.js');
  const hiddenTags = require('../src/utils/hiddenTags.js');
  const env = process.env.BLOCKED_TAGS;
  delete process.env.BLOCKED_TAGS;
  t.after(() => { setSavedSecret('blocked', ''); if (env !== undefined) process.env.BLOCKED_TAGS = env; });
  const mine = ['zzmine', 'sole female', 'big zzmine'];
  setSavedSecret('blocked', '');
  const before = hiddenTags.clean(mine);
  assert.deepStrictEqual(before, mine);
  setSavedSecret('blocked', 'zzmine');
  assert.deepStrictEqual(hiddenTags.clean(before), mine, 'пока список владельца включён, записи человека целы (и чужой список не выпытать)');
  setSavedSecret('blocked', '');
  assert.deepStrictEqual(hiddenTags.clean(hiddenTags.clean(before)), mine);
});
