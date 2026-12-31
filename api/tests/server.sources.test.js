// Поиск данных об играх: itch.io, VNDB и Steam, паузы между запросами, «Хочу поиграть».
// common.js — первым: он уводит журнал приложения в stderr и подменяет окружение до загрузки служб
const { API, scraperService, sitePace, libraryRig } = require('./common.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

// ============================================================================
// processParsedData tests (Проверка парсинга данных)
// ============================================================================

test('titleFromFolder: всё после номера версии — служебный хвост', () => {
  const t = (f) => scraperService.titleFromFolder(f);
  assert.strictEqual(t('Echoes_of_the_Old_Lighthouse_2.6-Moon_Studio'), 'Echoes of the Old Lighthouse');
  assert.strictEqual(t('starfall-inn-4.10-rus__example.site'), 'starfall inn');
  assert.strictEqual(t('celestia-ver-3.21-cn-mod-12.4-fixed3-rus__example.site'), 'celestia');
  // Число без точки — часть названия, а не версия
  assert.strictEqual(t('Tiny_Quest_2-v3.2'), 'Tiny Quest 2');
  // Точки между словами — пробелы, точка в версии — нет
  assert.strictEqual(t('Lantern.Keeper.Northern.Isles.PL'), 'Lantern Keeper Northern Isles PL');
  assert.strictEqual(t('Game.Name.v1.03'), 'Game Name', 'точка в версии — не пробел, версия срезана');
});

// ============================================================================
// Политика поиска метаданных (итог попытки и срок следующей)
// ============================================================================
const plan = require('../src/utils/scrapeplan.js');

test('scrapeplan: итог считается по тому, что у игры осталось после попытки', () => {
    const full = { tags: '["rpg"]', link: 'https://store.steampowered.com/app/1', screens: '["a.jpg"]' };
    assert.strictEqual(plan.statusOfRow(full), 'ok');
    assert.strictEqual(plan.statusOfRow({ ...full, screens: '[]' }), 'partial', 'теги есть, картинок нет');
    // Поиск упал, но теги остались с прошлого раза — игра не становится «не найденной»
    assert.strictEqual(plan.statusOfRow({ ...full, screens: '[]' }, ['store.steampowered.com']), 'partial');
    assert.strictEqual(plan.statusOfRow({ tags: '[]' }), 'not_found', 'все ответили «нет»');
    assert.strictEqual(plan.statusOfRow({ tags: '[]' }, ['store.steampowered.com']), 'error', 'кто-то не ответил');
});

test('scrapeplan: паузы растут, а после последней автопоиск останавливается', () => {
    const now = 1_000_000;
    assert.deepStrictEqual(plan.planNext('ok', 3, now), { attempts: 0, retryAt: null }, 'успех обнуляет счётчик');

    let attempts = 0;
    const delays = [];
    for (;;) {
        const next = plan.planNext('not_found', attempts, now);
        attempts = next.attempts;
        if (next.retryAt === null) break;
        delays.push(next.retryAt - now);
    }
    assert.deepStrictEqual(delays, plan.DELAYS.not_found);
    for (let i = 1; i < delays.length; i++) assert.ok(delays[i] > delays[i - 1], 'каждая пауза длиннее предыдущей');

    // Сбой источника — временная беда: первая повторная попытка через час, а не через сутки
    assert.strictEqual(plan.planNext('error', 0, now).retryAt - now, plan.HOUR);
});

test('lookupMetadata: «нигде нет» и «не смогли спросить» — разные итоги', async (t) => {
    const originalFetch = global.fetch;
    t.after(() => { global.fetch = originalFetch; });

    // Все источники ответили, но пусто
    global.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' });
    const none = await scraperService.lookupMetadata('Totally Unknown Game', '');
    assert.strictEqual(none.data, null);
    assert.deepStrictEqual(none.failed, [], 'никто не упал — значит честное «не найдено»');

    // Сеть лежит
    global.fetch = async () => { throw new Error('ECONNRESET'); };
    const down = await scraperService.lookupMetadata('Totally Unknown Game', '');
    assert.strictEqual(down.data, null);
    assert.ok(down.failed.length > 0, 'упавшие источники попали в отчёт');
    assert.ok(down.failed.includes('store.steampowered.com'), `ожидали Steam в ${JSON.stringify(down.failed)}`);
    assert.ok(down.failed.includes('api.vndb.org'), `ожидали VNDB в ${JSON.stringify(down.failed)}`);

    // Лимит 429 — тоже «не смогли спросить», хотя сеть в порядке
    global.fetch = async () => ({ ok: false, status: 429, json: async () => ({}), text: async () => '' });
    const limited = await scraperService.lookupMetadata('Totally Unknown Game', '');
    assert.ok(limited.failed.length > 0);
});

// ============================================================================
// Название для показа и версия
// ============================================================================

// ============================================================================
// Название для показа и версия
// ============================================================================
const { presentTitle, extractVersion } = require('../src/utils/title.js');

test('presentTitle: срезает версии и подписи переводчиков, подзаголовок оставляет', () => {
  const show = (raw, folder = '') => presentTitle(raw, { folder }).title;
  assert.strictEqual(show('Silver Bell v1.0.9 | TL: Marlow & Co'), 'Silver Bell');
  assert.strictEqual(show("Moonlit Harbor: The Keeper's Daughter 2.4.1 Steam 09/23/2341"), "Moonlit Harbor: The Keeper's Daughter");
  assert.strictEqual(show('Звёздный трактир 4.10 (Перевод:Marlow)'), 'Звёздный трактир');
  assert.strictEqual(show('Echoes of the Old Lighthouse Production Version 2.6'), 'Echoes of the Old Lighthouse');
  assert.strictEqual(show('Tessa s Tea Room ver2.15'), "Tessa's Tea Room");
  assert.strictEqual(show('Kettle Song ~Winter Bread, Summer Tea for the Baker~ 2.07'), 'Kettle Song ~Winter Bread, Summer Tea for the Baker~');
  assert.strictEqual(show('Ashgrove Wächter ~ The Second Ember Steam EN2.40 | Перевод: Marlow'), 'Ashgrove Wächter ~ The Second Ember');
  // Число без точки — часть названия
  assert.strictEqual(show('Tiny Quest 2'), 'Tiny Quest 2');
});

test('presentTitle: японское название заменяет английское из имени папки', () => {
  const starfall = presentTitle('スターフォール［ログ：Ｌキー | 早送り：Ctrl］', { folder: 'Starfall_v3.2.0' });
  assert.deepStrictEqual(starfall, { title: 'Starfall', original: 'スターフォール' });
  // Английского взять неоткуда — остаётся как есть
  assert.strictEqual(presentTitle('竜の郵便局最新', { folder: '竜の郵便' }).title, '竜の郵便局最新');
  // Сокращённое имя игры уступает полному из папки
  assert.strictEqual(presentTitle('Lantern 1.2', { folder: 'The_Lantern_Keeper_of_the_Northern_Isles_v1.2_Windows' }).title,
    'The Lantern Keeper of the Northern Isles');
});

test('extractVersion: из названия, иначе из папки; версия перевода после «|» не считается', () => {
  assert.strictEqual(extractVersion('Harbor of Small Lights_v2.3.1', ''), '2.3.1');
  assert.strictEqual(extractVersion('Star Lantern （ver2.08）', ''), '2.08');
  assert.strictEqual(extractVersion('Wanderer Orla', 'Wanderer_Orla'), '');
  assert.strictEqual(extractVersion('Walking to the harbor', 'Walking to the harbor 3.1.0v'), '3.1.0');
  assert.strictEqual(extractVersion('Совы в полдень v2', 'owls-at-noon-ver2.07-rus__example.site'), '2.07');
  assert.strictEqual(extractVersion('Ashgrove | Версия перевода: 1.0', ''), '');
  // «ver» прилип к слову — только в самом конце и только номер с точкой
  assert.strictEqual(extractVersion('', 'The_Lantern_Keepers_of_Harbor_Moonrisever2.10'), '2.10');
  assert.strictEqual(extractVersion('', 'The_Lantern_Keepers_of_Harbor_Moonrisever2.10_a1b2c3'), '2.10', 'папка игры, загруженной человеком');
  assert.strictEqual(extractVersion('', 'Silver_Knight'), '');
  assert.strictEqual(extractVersion('', 'Forever2'), '');
});

test('compareVersions: цепочка чисел, буква в конце, слова вокруг; без чисел — не сравнить', () => {
  const { compareVersions } = require('../src/utils/version.js');
  assert.strictEqual(compareVersions('v2.4.2.33 FULL + DLCs', '2.4.0.17'), 1);
  assert.strictEqual(compareVersions('v1.3', '1.3.0'), 0);
  assert.strictEqual(compareVersions('1.10', '1.9'), 1);
  assert.strictEqual(compareVersions('v0.99a', '0.99'), 1);
  assert.strictEqual(compareVersions('Ver.1.02', 'v1.02 Steam'), 0);
  assert.strictEqual(compareVersions('v2.0', '2.1'), -1);
  assert.strictEqual(compareVersions('Final', '1.0'), null);
  assert.strictEqual(compareVersions('v1.0', ''), null);
  // Одна версия, записанная по-разному
  assert.strictEqual(compareVersions('v1.09', '1.0.9'), 0);
  assert.strictEqual(compareVersions('v1.01', '1.0.1'), 0);
  // Дата вместо номера с номером не сравнивается, дата с датой — да
  assert.strictEqual(compareVersions('2026-08-27', '1.0.0'), null);
  assert.strictEqual(compareVersions('v.260926 Hotfix 2', 'v.250101'), 1);
  assert.strictEqual(compareVersions('v25.03.11', 'ver25.03.11'), 0);
});

test('itch.io: ссылка на игру — из строки ссылок; страница автора и сам itch.io — не игра', () => {
  const { itchGameUrl } = require('../src/utils/itch.js');
  assert.strictEqual(itchGameUrl('https://store.steampowered.com/app/1,https://Moon-Dev.itch.io/Seven-Keys/devlog/1'), 'https://moon-dev.itch.io/seven-keys');
  assert.strictEqual(itchGameUrl('https://moon-dev.itch.io/'), '');
  assert.strictEqual(itchGameUrl('https://itch.io/games/made-with-rpg-maker'), '');
  assert.strictEqual(itchGameUrl('https://www.itch.io/game'), '');
});

test('itch.io: лента каталога — название, жанр, цена, платформы, даты', () => {
  const { parseItchRss } = require('../src/utils/itch.js');
  const xml = `<rss><channel><title>Latest games made with RPG Maker - itch.io</title>
    <item><guid>https://moon-studio.itch.io/lamp-lighter</guid><title>Lamp Lighter [Free] [Role Playing] [Windows]</title><plainTitle>Lamp Lighter</plainTitle>
      <price>$0.00</price><currency>USD</currency><platforms><windows>yes</windows></platforms>
      <description><![CDATA[A quiet game about a lamp.
<img alt="Lamp Lighter" src="https://img.itch.zone/a/315x250/x.png"/>]]></description>
      <imageurl>https://img.itch.zone/a/315x250/x.png</imageurl><link>https://moon-studio.itch.io/lamp-lighter</link>
      <createDate>Tue, 01 Sep 2026 10:00:00 GMT</createDate><updateDate>Thu, 24 Sep 2026 12:00:00 GMT</updateDate></item>
    <item><guid>https://tidewater.itch.io/other</guid><title>small harbor [$5.00] [Adventure] [Windows]</title><plainTitle>small harbor &amp; co</plainTitle>
      <price>$5.00</price><platforms><windows>yes</windows><html>yes</html></platforms><link>https://tidewater.itch.io/other</link></item>
  </channel></rss>`;
  const [a, b] = parseItchRss(xml);
  assert.deepStrictEqual([a.title, a.creator, a.genre, a.price, a.platforms, a.description], ['Lamp Lighter', 'moon-studio', 'Role Playing', '', ['windows'], 'A quiet game about a lamp.']);
  assert.strictEqual(a.updatedAt, Date.parse('Thu, 24 Sep 2026 12:00:00 GMT'));
  assert.deepStrictEqual([b.title, b.price, b.platforms], ['small harbor & co', '$5.00', ['windows', 'html']]);
});

test('itch.io: страница игры — описание до «More information», теги, автор, оценка, кадры', () => {
  const { parseItchPage } = require('../src/utils/itch.js');
  const html = `<html><head><meta content="https://img.itch.zone/c/original/cover.png" property="og:image"/></head><body>
    <h1 itemprop="name" class="game_title">Seven Keys</h1>
    <div class="formatted_description user_formatted"><p>An RPG made with RPG Maker MZ.</p><h1>Summary</h1><p>Follow Mira&#x27;s adventure.</p></div>
    <div class="more_information_toggle"></div><div class="game_info_panel_widget"><table>
    <tr><td>Updated</td><td><abbr title="26 September 2026 @ 17:43 UTC">12 hours ago</abbr></td></tr>
    <tr><td>Rating</td><td><div data-tooltip="4.39 average rating from 802 total ratings"></div></td></tr>
    <tr><td>Author</td><td><a href="https://moon-dev.itch.io">moon-dev</a></td></tr>
    <tr><td>Made with</td><td><a href="https://itch.io/games/made-with-rpg-maker">RPG Maker</a></td></tr>
    <tr><td>Tags</td><td><a href="https://itch.io/games/tag-fantasy">Fantasy</a>, <a href="https://itch.io/games/tag-exploration">exploration</a></td></tr>
    </table></div>
    <div class="screenshot_list"><a href="https://img.itch.zone/s1/original/1.png"><img/></a><a href="https://img.itch.zone/s2/original/2.png"><img/></a></div>
    <a href="https://img.itch.zone/other/original/not-a-screenshot.png"></a></body></html>`;
  const p = parseItchPage(html, 'https://moon-dev.itch.io/seven-keys/');
  assert.strictEqual(p.title, 'Seven Keys');
  assert.strictEqual(p.description, "An RPG made with RPG Maker MZ.\nSummary\nFollow Mira's adventure.");
  assert.deepStrictEqual([p.developer, p.madeWith, p.tags, p.updated], ['moon-dev', 'RPG Maker', ['Fantasy', 'exploration'], '2026-09-26']);
  assert.deepStrictEqual(p.rating, { value: 4.39, count: 802 });
  assert.strictEqual(p.coverUrl, 'https://img.itch.zone/c/original/cover.png');
  assert.deepStrictEqual(p.screens, ['https://img.itch.zone/s1/original/1.png', 'https://img.itch.zone/s2/original/2.png']);
  assert.strictEqual(parseItchPage('<html>Just a moment...</html>', 'x'), null);
});

test('itch.io: каталог — адрес ленты по фильтрам, «в библиотеке», пауза после отказа', async (t) => {
  const itch = require('../src/services/itch.js');
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec('CREATE TABLE games (id TEXT PRIMARY KEY, link TEXT, ready INTEGER DEFAULT 1)');
  await db.run("INSERT INTO games (id, link) VALUES ('Starfall_Inn', 'https://store.steampowered.com/app/1,https://moon-studio.itch.io/starfall-inn')");
  const prev = { db: itch.dbService, paused: itch.pausedUntil };
  itch.setDependencies({ get: () => db });
  const { redisClient } = require('../src/utils/cache.js');
  t.mock.method(redisClient, 'get', async () => null);
  t.mock.method(redisClient, 'set', async () => 'OK');
  t.after(async () => { itch.setDependencies(prev.db); itch.pausedUntil = prev.paused; await db.close(); });

  assert.strictEqual(itch.feedUrl({ sort: 'newest', days: 7, price: 'free', web: true, tags: ['horror', 'fantasy'], page: 2 }),
    'https://itch.io/games/newest/last-7-days/free/made-with-rpg-maker/platform-web/tag-horror/tag-fantasy.xml?page=2');
  assert.strictEqual(itch.feedUrl({}), 'https://itch.io/games/made-with-rpg-maker.xml');

  let asked = '', status = 200;
  t.mock.method(globalThis, 'fetch', async (url) => {
    asked = String(url);
    return { status, ok: status === 200, text: async () => '<rss><item><plainTitle>Starfall Inn</plainTitle><link>https://moon-studio.itch.io/starfall-inn</link><price>$0.00</price></item></rss>' };
  });
  // Неизвестные сортировка, период, цена и теги отбрасываются
  const res = await itch.latest({ sort: 'weird', days: '5', price: 'cheap', tags: 'fantasy,../../x,horror,unknown' });
  assert.strictEqual(asked, 'https://itch.io/games/made-with-rpg-maker/tag-fantasy/tag-horror.xml');
  assert.deepStrictEqual([res.page, res.more, res.items[0].game], [1, false, { id: 'Starfall_Inn' }]);

  // «Слишком часто»: минуту itch.io не спрашиваем вовсе
  status = 429;
  await assert.rejects(() => itch.latest({ sort: 'newest' }), (e) => e.limited === true);
  asked = '';
  await assert.rejects(() => itch.latest({ sort: 'top-rated' }), (e) => e.limited === true);
  assert.strictEqual(asked, '', 'во время паузы запросов нет');
});

test('itch.io: ссылка у игры даёт описание, автора и кадры в поиске метаданных', async (t) => {
  const scraper = require('../src/services/scraper.js');
  const page = `<meta content="https://img.itch.zone/c/original/cover.png" property="og:image"/><h1 class="game_title">Some Game</h1>
    <div class="formatted_description user_formatted"><p>A story about a witch.</p></div><div class="more_information_toggle"></div>
    <table><tr><td>Author</td><td><a href="https://dev.itch.io">dev</a></td></tr>
    <tr><td>Tags</td><td><a href="https://itch.io/games/tag-fantasy">Fantasy</a></td></tr></table>
    <div class="screenshot_list"><a href="https://img.itch.zone/s1/original/1.png"></a></div>`;
  const prevKey = process.env.SCRAPER_API_KEY;
  process.env.SCRAPER_API_KEY = 'test';
  t.after(() => { if (prevKey === undefined) delete process.env.SCRAPER_API_KEY; else process.env.SCRAPER_API_KEY = prevKey; });
  // Кэш страниц itch.io — в Redis; в тесте его нет, иначе второй прогон брал бы из кэша
  const { redisClient } = require('../src/utils/cache.js');
  t.mock.method(redisClient, 'get', async () => null);
  t.mock.method(redisClient, 'set', async () => 'OK');
  const asked = [];
  t.mock.method(scraper, 'fetchViaScraper', async (url) => { asked.push(url); return url.includes('dev.itch.io/some-game') ? page : null; });
  // Остальные источники по названию ничего не находят
  for (const name of ['fetchVNDBMetadata', 'fetchSteamMetadata']) t.mock.method(scraper, name, async () => null);

  const { data } = await scraper.lookupMetadata('Some Game', 'https://dev.itch.io/some-game');
  assert.ok(asked.includes('https://dev.itch.io/some-game'));
  assert.deepStrictEqual([data.description, data.developer, data.tags, data.coverUrl, data.screens],
    ['A story about a witch.', 'dev', ['Fantasy'], 'https://img.itch.zone/c/original/cover.png', ['https://img.itch.zone/s1/original/1.png']]);
  assert.ok(data.link.includes('https://dev.itch.io/some-game'));
});

test('ScraperAPI: дневной запас — в кредитах по цене из ответа; дороже остатка ScraperAPI не выполнит', async (t) => {
  const scraper = require('../src/services/scraper.js');
  const { redisClient } = require('../src/utils/cache.js');
  const prev = { key: process.env.SCRAPER_API_KEY, limit: process.env.SCRAPER_DAILY_LIMIT };
  process.env.SCRAPER_API_KEY = 'test';
  process.env.SCRAPER_DAILY_LIMIT = '12';
  t.after(() => {
    for (const [name, value] of [['SCRAPER_API_KEY', prev.key], ['SCRAPER_DAILY_LIMIT', prev.limit]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });
  let used = 0;
  t.mock.method(redisClient, 'get', async () => String(used));
  t.mock.method(redisClient, 'incrBy', async (key, n) => (used += n));
  t.mock.method(redisClient, 'expire', async () => true);
  t.mock.method(console, 'warn', () => {});
  // Как ScraperAPI: страница itch.io — 10 кредитов, простая страница — 1; цена — в заголовке,
  // дороже max_cost — отказ без списания
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = String(input);
    asked.push(url);
    const cost = decodeURIComponent(url).includes('itch.io') ? 10 : 1;
    const headers = new Headers({ 'sa-credit-cost': String(cost) });
    if (cost > Number(new URL(url).searchParams.get('max_cost'))) return { ok: false, status: 403, headers, text: async () => 'This request exceeds your max_cost.' };
    return { ok: true, status: 200, headers, text: async () => 'page' };
  });

  assert.strictEqual(await scraper.fetchViaScraper('https://dev.itch.io/a'), 'page');
  assert.ok(asked[0].includes('max_cost=12'), asked[0]);
  assert.strictEqual(used, 10, 'списано по цене из ответа, а не «кредит за запрос»');
  // Осталось 2: вторая страница itch.io дороже — ScraperAPI отказал и не списал
  assert.strictEqual(await scraper.fetchViaScraper('https://dev.itch.io/b'), null);
  assert.strictEqual(used, 10);
  // Страница за кредит проходит, пока запас есть
  assert.strictEqual(await scraper.fetchViaScraper('https://example.com/page'), 'page');
  assert.strictEqual(await scraper.fetchViaScraper('https://example.com/page'), 'page');
  assert.strictEqual(used, 12);
  // Запас кончился — запросов нет вовсе
  const sent = asked.length;
  assert.strictEqual(await scraper.fetchViaScraper('https://example.com/page'), null);
  assert.strictEqual(asked.length, sent);

  // Вкладка «Найти»: страница itch.io не открылась, а запаса меньше её цены — окно скажет, что до завтра
  const itch = require('../src/services/itch.js');
  assert.strictEqual(await itch.budgetSpent(), true);
  used = 0;
  assert.strictEqual(await itch.budgetSpent(), false);
});

const WISHLIST_TABLE = `CREATE TABLE wishlist (
  key TEXT PRIMARY KEY, source TEXT NOT NULL, ref TEXT NOT NULL, url TEXT NOT NULL,
  info TEXT NOT NULL DEFAULT '{}', news TEXT NOT NULL DEFAULT '', seen INTEGER NOT NULL DEFAULT 1,
  notified TEXT NOT NULL DEFAULT '', checkedAt INTEGER NOT NULL DEFAULT 0, addedAt INTEGER NOT NULL DEFAULT 0)`;

// Список на базе в памяти; чьи игры в библиотеке — подставные источники
async function wishlistTestDb(t, { library = new Map() } = {}) {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec(WISHLIST_TABLE);
  const wishlist = require('../src/services/wishlist.js');
  const prev = { db: wishlist.dbService, sources: wishlist.sources };
  wishlist.setDependencies({ get: () => db }, { itch: { libraryGames: async () => library } });
  t.after(async () => { wishlist.setDependencies(prev.db, prev.sources); await db.close(); });
  return { db, wishlist };
}

test('«Хочу поиграть»: что сохраняем — только известные поля, картинки своего сайта, адрес собираем сами', () => {
  const { normalize } = require('../src/services/wishlist.js');
  const itch = normalize({ source: 'itch', url: 'https://Moon-Studio.itch.io/Starfall-Inn', title: 'Starfall Inn', evil: '<script>',
    cover: 'https://img.itch.zone/a.png', screens: ['javascript:alert(1)', 'https://evil.example/x.png', 'https://img.itch.zone/2.png'],
    platforms: ['windows', 'dos'] });
  assert.deepStrictEqual([itch.key, itch.url, itch.info.cover, itch.info.screens, itch.info.platforms, itch.info.evil],
    ['itch:https://moon-studio.itch.io/starfall-inn', 'https://moon-studio.itch.io/starfall-inn', 'https://img.itch.zone/a.png',
      ['https://img.itch.zone/2.png'], ['windows'], undefined]);
  assert.strictEqual(normalize({ source: 'itch', url: 'https://moon-studio.itch.io/x', cover: 'http://img.itch.zone/a.png' }).info.cover, '',
    'картинка не по https — не берём');
  for (const bad of [{ source: 'steam', id: 1 }, { source: 'itch', url: 'https://itch.io/games' }, { source: 'itch', url: 'javascript:alert(1)' }, {}]) {
    assert.strictEqual(normalize(bad), null, JSON.stringify(bad));
  }
});

test('«Хочу поиграть»: добавить, убрать, «в библиотеке»', async (t) => {
  const { db, wishlist } = await wishlistTestDb(t, { library: new Map([['https://moon-studio.itch.io/starfall-inn', 'Starfall_Inn']]) });
  const { setIo } = require('../src/utils/cache.js');
  const events = [];
  setIo({ emit: (name) => events.push(name) });
  t.after(() => setIo(null));

  await wishlist.add({ source: 'itch', url: 'https://moon-studio.itch.io/starfall-inn', title: 'Starfall Inn' });
  await wishlist.add({ source: 'itch', url: 'https://dev.itch.io/some-game', title: 'Some' });
  await assert.rejects(() => wishlist.add({ source: 'itch', url: 'https://itch.io/' }), (e) => e.bad === true);
  const { items } = await wishlist.list();
  assert.deepStrictEqual(items.map(x => x.key).sort(), ['itch:https://dev.itch.io/some-game', 'itch:https://moon-studio.itch.io/starfall-inn']);
  const by = Object.fromEntries(items.map(x => [x.key, x]));
  assert.deepStrictEqual(by['itch:https://moon-studio.itch.io/starfall-inn'].game, { id: 'Starfall_Inn' }, 'уже в библиотеке');
  assert.strictEqual(by['itch:https://dev.itch.io/some-game'].game, undefined);

  // Добавили ещё раз — снимок обновляется, запись одна
  await wishlist.add({ source: 'itch', url: 'https://dev.itch.io/some-game', title: 'Some (новое название)' });
  const again = await db.all("SELECT * FROM wishlist WHERE key = 'itch:https://dev.itch.io/some-game'");
  assert.deepStrictEqual([again.length, JSON.parse(again[0].info).title], [1, 'Some (новое название)']);

  assert.strictEqual(await wishlist.remove('itch:https://dev.itch.io/some-game'), true);
  assert.strictEqual(await wishlist.remove('itch:https://dev.itch.io/some-game'), false);
  assert.strictEqual((await wishlist.list()).items.length, 1);
  assert.ok(events.includes('wishlist-changed'), 'другие устройства узнают об изменении');
});

test('названия: слитные слова, хвост релиза, порядок поиска и сверка по полному', () => {
  const { splitWords, stripRelease, searchNames, bestSimilarity, titleSimilarity, presentTitle } = require('../src/utils/title.js');
  assert.strictEqual(splitWords('LampLighter TheGlassOrchard'), 'Lamp Lighter The Glass Orchard');
  assert.strictEqual(splitWords('TinyQuest3'), 'Tiny Quest 3');
  assert.strictEqual(splitWords('RPGMaker'), 'RPG Maker');
  assert.strictEqual(splitWords("Tessa's Tea Room"), "Tessa's Tea Room");
  assert.strictEqual(splitWords('星の迷宮 第3章'), '星の迷宮 第3章');
  assert.strictEqual(stripRelease('TinyQuest3 - English Release by Marlow'), 'TinyQuest3');
  assert.strictEqual(stripRelease('Some Game TL by Marlow'), 'Some Game');
  assert.strictEqual(stripRelease('Stand by Me'), 'Stand by Me');

  // Игра зовёт себя коротко, архив — полно: сверка только по полному
  const sk = searchNames(['LampLighter ov2.3.0', 'LampLighter TheGlassOrchard', '']);
  assert.deepStrictEqual(sk.verify, ['LampLighter TheGlassOrchard']);
  assert.deepStrictEqual(sk.search, ['Lamp Lighter The Glass Orchard', 'LampLighter TheGlassOrchard', 'Lamp Lighter', 'LampLighter']);
  assert.ok(bestSimilarity('Lamp Lighter Quest', sk.verify) < 0.75, 'чужая игра с тем же началом не подходит');
  assert.strictEqual(bestSimilarity('Lamp Lighter: The Glass Orchard', sk.verify), 1);

  // readme полнее всех — и японский подзаголовок сравнивается
  const tq = searchNames(['TinyQuest3', 'TinyQuest3 English Release by Marlow', 'Tiny Quest3 ～星の迷宮～']);
  assert.deepStrictEqual(tq.verify, ['Tiny Quest3 ～星の迷宮～']);
  assert.ok(tq.search.includes('Tiny Quest 3'));
  assert.ok(bestSimilarity('Tiny Quest 3', tq.verify) >= 0.9, 'название в магазине без подзаголовка подходит');
  assert.strictEqual(titleSimilarity('Tiny Quest 3 ～星の迷宮～', 'Tiny Quest3 ～星の迷宮～'), 1);
  assert.strictEqual(titleSimilarity('Pokémon Quest', 'Pokemon Quest'), 1);
  assert.ok(titleSimilarity('星の迷宮', '雪音の旅物語') < 0.3);

  // Карточка: полное имя из архива вместо слитного сокращения
  assert.strictEqual(presentTitle('LampLighter ov2.3.0', { folder: 'LampLighter_TheGlassOrchard_2.1_EN031b' }).title, 'Lamp Lighter The Glass Orchard');
  assert.strictEqual(presentTitle('TinyQuest3', { folder: 'TinyQuest3_-_English_Release_by_Marlow' }).title, 'Tiny Quest 3');
  assert.strictEqual(presentTitle('WhichSwitch', { folder: 'WhichSwitch_v1.0' }).title, 'WhichSwitch', 'два слова — не повод менять название');
});

test('название из readme: 『…』 в первой строке, UTF-8 и Shift_JIS', async (t) => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const scraper = require('../src/services/scraper.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'readme-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const a = path.join(root, 'a'); fs.mkdirSync(a);
  fs.writeFileSync(path.join(a, 'Credit.txt'), '『не то』');
  fs.writeFileSync(path.join(a, 'Readme.txt'), '﻿『Seven Keys3 ～星降る宿～』説明書\r\n\r\nこの度は…');
  assert.strictEqual(await scraper.readmeTitle(a), 'Seven Keys3 ～星降る宿～');
  // Shift_JIS: «『テスト』» — байты 81 77 83 65 83 58 83 67 81 78
  const b = path.join(root, 'b'); fs.mkdirSync(path.join(b, 'www'), { recursive: true });
  fs.writeFileSync(path.join(b, 'www', '説明書.txt'), Buffer.from([0x81, 0x77, 0x83, 0x65, 0x83, 0x58, 0x83, 0x67, 0x81, 0x78, 0x0d, 0x0a]));
  assert.strictEqual(await scraper.readmeTitle(b), 'テスト');
  assert.strictEqual(await scraper.readmeTitle(path.join(root, 'нет такой')), '');
});

test('поиск по названию: игра зовёт себя коротко — ищем по полному имени архива, чужую «Lamp Lighter Quest» не берём', async (t) => {
  const scraper = require('../src/services/scraper.js');
  const asked = [];
  let steamKnowsIt = true;
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = decodeURIComponent(String(input));
    asked.push(url);
    const json = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url.includes('api.vndb.org')) return json({ results: [] });
    if (url.includes('storesearch')) {
      return json(steamKnowsIt && url.includes('Glass')
        ? { items: [{ id: 77, name: 'Lamp Lighter: The Glass Orchard' }] }
        : { items: [{ id: 66, name: 'Lamp Lighter Quest' }] });
    }
    const id = (url.match(/appids=(\d+)/) || [])[1];
    if (id) return json({ [id]: { success: true, data: { name: 'x', short_description: `Game ${id}`, genres: [{ description: 'RPG' }], developers: ['Moon Studio'] } } });
    return { ok: false, status: 404 };
  });

  const { data } = await scraper.lookupMetadata('LampLighter ov2.3.0', '', { altTitle: 'LampLighter TheGlassOrchard' });
  assert.strictEqual(data.link, 'https://store.steampowered.com/app/77');
  assert.deepStrictEqual([data.description, data.tags], ['Game 77', ['RPG']]);
  assert.ok(asked.some((u) => u.includes('storesearch/?term=Lamp Lighter The Glass Orchard')), 'первым — полное название, слова раздельно');

  // В Steam только чужая «Lamp Lighter Quest»: с полным названием она не сходится — данных нет
  steamKnowsIt = false;
  const foreign = await scraper.lookupMetadata('LampLighter ov2.3.0', '', { altTitle: 'LampLighter TheGlassOrchard' });
  assert.strictEqual(foreign.data, null);
});

test('картинки игры: имена по содержимому, прежние — на удаление после записи базы, своя обложка не трогается', async (t) => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const scraper = require('../src/services/scraper.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'media-'));
  const prevDir = scraper.GAMES_DIR;
  scraper.GAMES_DIR = root;
  t.after(() => { scraper.GAMES_DIR = prevDir; fs.rmSync(root, { recursive: true, force: true }); });
  // Без ffmpeg: картинка — это просто её байты, размер — как у кадра
  t.mock.method(scraper, 'toJpeg', async (raw) => raw);
  t.mock.method(scraper, 'jpegSize', () => ({ width: 1280, height: 720 }));
  t.mock.method(scraper, 'imageFingerprint', async () => null);
  const image = (name) => Buffer.alloc(4096, name);
  t.mock.method(globalThis, 'fetch', async (url) => ({ ok: true, arrayBuffer: async () => image(String(url).slice(-1)) }));
  const dir = path.join(root, '_media', 'Game');
  fs.mkdirSync(dir, { recursive: true });
  // С прошлых версий: обложка и кадры под постоянными именами
  for (const f of ['cover.jpg', '1.jpg', '2.jpg', '3.jpg']) fs.writeFileSync(path.join(dir, f), 'old');

  const first = await scraper.saveGameMedia('Game', { coverUrl: 'https://x/a', screens: ['https://x/b', 'https://x/c'] },
    '_media/Game/cover.jpg', ['_media/Game/1.jpg', '_media/Game/2.jpg']);
  assert.match(first.cover, /^_media\/Game\/cover-[0-9a-f]{10}\.jpg$/);
  assert.deepStrictEqual(first.screens.map((p) => path.basename(p).replace(/-[0-9a-f]{10}/, '')), ['1.jpg', '2.jpg']);
  // На cover.jpg, 1.jpg и 2.jpg ещё смотрит база — их удалят потом; 3.jpg не нужен никому — удалён сразу
  assert.deepStrictEqual(first.stale.map((p) => path.basename(p)).sort(), ['1.jpg', '2.jpg', 'cover.jpg']);
  assert.ok(!fs.existsSync(path.join(dir, '3.jpg')));

  // Те же картинки ещё раз — те же адреса, удалять нечего
  for (const f of first.stale) fs.unlinkSync(f);
  const same = await scraper.saveGameMedia('Game', { coverUrl: 'https://x/a', screens: ['https://x/b', 'https://x/c'] }, first.cover, first.screens);
  assert.deepStrictEqual([same.cover, same.screens, same.stale], [first.cover, first.screens, []]);

  // Своя обложка: найденную обложку не пишем, картинка со страницы игры уходит в кадры
  const custom = await scraper.saveGameMedia('Game', { coverUrl: 'https://x/d', screens: [] }, '_media/Game/cover_custom_1.jpg', first.screens);
  assert.strictEqual(custom.cover, null);
  assert.strictEqual(custom.screens.length, 1);
  assert.ok(fs.existsSync(path.join(root, first.cover)), 'прежняя найденная обложка на месте');
  // Ничего не нашлось — всё прежнее остаётся
  for (const f of custom.stale) fs.unlinkSync(f);
  const none = await scraper.saveGameMedia('Game', { coverUrl: '', screens: [] }, first.cover, custom.screens);
  assert.deepStrictEqual([none.cover, none.screens, none.stale], [null, [], []]);
  assert.ok([first.cover, ...custom.screens].every((p) => fs.existsSync(path.join(root, p))));
});

// Игра в базе в памяти: все поля, которые пишет applyLookup
async function lookupTestDb(t, row) {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT, cover TEXT DEFAULT '', tags TEXT DEFAULT '[]', description TEXT DEFAULT '',
    developer TEXT DEFAULT '', releaseDate TEXT DEFAULT '', link TEXT DEFAULT '', screens TEXT DEFAULT '', scraped INTEGER DEFAULT 0, ready INTEGER DEFAULT 1,
    meta_status TEXT DEFAULT 'new', meta_attempts INTEGER DEFAULT 0, meta_retry_at INTEGER, meta_checked_at INTEGER DEFAULT 0, meta_error TEXT DEFAULT '', meta_locked TEXT DEFAULT '[]', links_removed TEXT DEFAULT '[]', meta_rebuild INTEGER DEFAULT 0, meta_log TEXT DEFAULT '')`);
  const keys = Object.keys(row);
  await db.run(`INSERT INTO games (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, keys.map((k) => row[k]));
  const scraper = require('../src/services/scraper.js');
  const prev = { db: scraper.dbService, dir: scraper.GAMES_DIR };
  scraper.dbService = { get: () => db };
  const { redisClient } = require('../src/utils/cache.js');
  t.mock.method(redisClient, 'del', async () => 1);
  t.mock.method(scraper, 'saveGameMedia', async () => ({ cover: null, screens: [], stale: [] }));
  t.after(async () => { scraper.dbService = prev.db; scraper.GAMES_DIR = prev.dir; await db.close(); });
  return { db, scraper };
}

test('повторный поиск: чужая ссылка Steam уходит, если Steam ответил; вписанные руками ссылки не трогаем', async (t) => {
  const steam = 'https://store.steampowered.com/app/9000001';
  const itch = 'https://moon-studio.itch.io/lamp-lighter';
  const { db, scraper } = await lookupTestDb(t, { id: 'LampLighter', title: 'LampLighter ov2.3.0', link: steam, developer: 'Someone Else' });
  const found = { tags: ['rpg'], description: 'Once…', developer: 'Moon Studio', releaseDate: '2026-09-09', link: itch };
  await scraper.applyLookup('LampLighter', { data: found, failed: [] });
  let row = await db.get('SELECT * FROM games');
  assert.deepStrictEqual([row.link, row.developer], [itch, 'Moon Studio'], 'Steam ответил и игру не подтвердил — ссылки нет');

  // Steam не ответил — прежнюю ссылку держим: знание не теряем из-за сбоя
  await db.run('UPDATE games SET link = ?', [`${itch},${steam}`]);
  await scraper.applyLookup('LampLighter', { data: found, failed: ['store.steampowered.com'] });
  row = await db.get('SELECT * FROM games');
  assert.strictEqual(row.link, `${itch},${steam}`);

  // Ссылку вписали руками — остаётся, что бы ни ответил Steam
  await db.run(`UPDATE games SET link = ?, meta_locked = '["link"]'`, [steam]);
  await scraper.applyLookup('LampLighter', { data: found, failed: [] });
  assert.strictEqual((await db.get('SELECT link FROM games')).link, `${steam},${itch}`);
});

test('что подаём в поиск: ссылки Steam и VNDB, найденные по названию, — не как точные; вписанные руками — все', async (t) => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { db, scraper } = await lookupTestDb(t, {
    id: 'LampLighter_TheGlassOrchard_2.1_EN031b', title: 'LampLighter ov2.3.0',
    link: 'https://moon-studio.itch.io/lamp-lighter,https://store.steampowered.com/app/9000001,https://vndb.org/v123',
  });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'inputs-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const game = path.join(root, 'LampLighter_TheGlassOrchard_2.1_EN031b');
  fs.mkdirSync(path.join(game, 'data'), { recursive: true });
  fs.writeFileSync(path.join(game, 'data', 'System.json'), JSON.stringify({ gameTitle: 'LampLighter ov2.3.0' }));
  scraper.GAMES_DIR = root;

  let inputs = await scraper.lookupInputs('LampLighter_TheGlassOrchard_2.1_EN031b');
  assert.deepStrictEqual([inputs.title, inputs.altTitle, inputs.query, inputs.readmeTitle],
    ['LampLighter ov2.3.0', 'LampLighter TheGlassOrchard', 'https://moon-studio.itch.io/lamp-lighter', '']);
  await db.run(`UPDATE games SET meta_locked = '["link"]'`);
  inputs = await scraper.lookupInputs('LampLighter_TheGlassOrchard_2.1_EN031b');
  assert.ok(inputs.query.includes('app/9000001') && inputs.query.includes('vndb.org/v123'));
});

test('«Изменить → Сохранить» без правки ссылок ищет как повторный поиск: Steam и VNDB — заново', () => {
  const scraper = require('../src/services/scraper.js');
  const links = 'https://moon-studio.itch.io/lamp-lighter, https://store.steampowered.com/app/9000001,https://vndb.org/v1,https://example.com/sky-knight';
  assert.deepStrictEqual(scraper.searchableLinks(links, false),
    ['https://moon-studio.itch.io/lamp-lighter', 'https://example.com/sky-knight']);
  assert.strictEqual(scraper.searchableLinks(links, true).length, 4, 'ссылки вписаны или поправлены руками — все как есть');
  assert.deepStrictEqual(scraper.searchableLinks('', false), []);
});

test('ScraperAPI: POST уходит с телом и заголовками (форма запроса)', async (t) => {
  const scraper = require('../src/services/scraper.js');
  const { redisClient } = require('../src/utils/cache.js');
  process.env.SCRAPER_API_KEY = 'test';
  t.after(() => { delete process.env.SCRAPER_API_KEY; });
  t.mock.method(redisClient, 'get', async () => '0');
  t.mock.method(redisClient, 'incrBy', async (key, n) => n);
  t.mock.method(redisClient, 'expire', async () => true);
  let call = null;
  t.mock.method(globalThis, 'fetch', async (url, opts) => { call = { url: String(url), ...opts }; return { ok: true, status: 200, text: async () => 'ok' }; });
  await scraper.fetchViaScraper('https://example.com/form.php', { country: 'jp', method: 'POST', body: 'sql=SELECT+1', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  assert.deepStrictEqual([call.method, call.body, call.headers['Content-Type']], ['POST', 'sql=SELECT+1', 'application/x-www-form-urlencoded']);
  assert.ok(call.url.includes('country_code=jp') && call.url.includes(encodeURIComponent('https://example.com/form.php')));
});

test('Steam: из одноимённых игр — та, чей автор известен от других источников; не совпал ни один — первая', async (t) => {
  const scraper = require('../src/services/scraper.js');
  const asked = [];
  const devs = { 9000002: ['Someone Else'], 9000003: ['Moon Studio', 'Marlow Localize'], 9000004: ['月の工房'] };
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = String(input);
    asked.push(url);
    const json = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url.includes('storesearch')) {
      return json(url.includes('SKYLANTERN')
        ? { total: 1, items: [{ id: 9000004, name: 'SKYLANTERN: The Last Light' }] }
        : { total: 3, items: [{ id: 9000002, name: 'Star Lantern' }, { id: 9000003, name: 'Star Lantern' }, { id: 9000005, name: 'STARDUST: Lantern of Wishes' }] });
    }
    const id = (url.match(/appids=(\d+)/) || [])[1];
    if (id) return json({ [id]: { success: true, data: { name: 'x', developers: devs[id], publishers: [] } } });
    return { ok: false, status: 404 };
  });
  const found = await scraper.fetchSteamMetadata('Star Lantern', ['Star Lantern'], ['Moon Studio']);
  assert.deepStrictEqual([found.link, found.developer], ['https://store.steampowered.com/app/9000003', 'Moon Studio, Marlow Localize']);
  // Автор записан иначе (или неизвестен) — первая по выдаче
  const first = await scraper.fetchSteamMetadata('Star Lantern', ['Star Lantern'], ['Other Author']);
  assert.strictEqual(first.link, 'https://store.steampowered.com/app/9000002');
  // Похожая одна — одна же страница игры, автора не сверяем: Steam пишет его по-японски, itch.io — латиницей
  asked.length = 0;
  const one = await scraper.fetchSteamMetadata('SKYLANTERN', ['SKYLANTERN'], ['Moon Workshop']);
  assert.strictEqual(one.link, 'https://store.steampowered.com/app/9000004');
  assert.strictEqual(asked.filter((u) => u.includes('appdetails')).length, 1);
});

test('полная проверка: ход с игрой «сейчас», итог в базе; вторая поверх идущей не начинается; после перезапуска — «прервалась»', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT DEFAULT '', link TEXT DEFAULT '', ready INTEGER DEFAULT 1, meta_locked TEXT DEFAULT '[]',
    description TEXT DEFAULT '', tags TEXT DEFAULT '[]', screens TEXT DEFAULT '[]', cover TEXT DEFAULT '', developer TEXT DEFAULT '',
    releaseDate TEXT DEFAULT '', meta_status TEXT DEFAULT 'ok', meta_checked_at INTEGER DEFAULT 0, meta_retry_at INTEGER, meta_attempts INTEGER DEFAULT 0)`);
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  await db.run(`INSERT INTO games (id, title, link, tags) VALUES ('Alpha', 'Alpha Game', 'https://store.steampowered.com/app/1', '["rpg","fantasy"]')`);
  await db.run("INSERT INTO games (id, title) VALUES ('Beta', 'Beta Game')");
  const VNDB = 'https://vndb.org/v17';

  const { FullCheck } = require('../src/services/fullcheck.js');
  const order = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  const deps = {
    db: { get: () => db },
    // Очередь поиска: у Alpha нашлась страница VNDB и описание, теги те же, в другом порядке; Beta не нашлась
    scraper: {
      currentId: null,
      async requestScrape(ids) {
        order.push('sources');
        this.currentId = 'Alpha';
        await gate;
        const at = Date.now();
        await db.run("UPDATE games SET link = link || ?, description = 'New', tags = '[\"fantasy\",\"rpg\"]', meta_checked_at = ? WHERE id = 'Alpha'", [`,${VNDB}`, at]);
        await db.run("UPDATE games SET meta_status = 'not_found', meta_checked_at = ? WHERE id = 'Beta'", [at]);
        return ids.length;
      },
    },
  };
  const events = [];
  const check = new FullCheck();
  check.pollMs = 5;
  check.emitGapMs = 0;
  check.setDependencies({ ...deps, emit: (s) => events.push(JSON.parse(JSON.stringify(s))) });
  assert.deepStrictEqual(await check.status(), { running: false, steps: [] }, 'проверок ещё не было');

  const started = await check.start();
  assert.deepStrictEqual([started.running, started.steps.map((s) => s.key)], [true, ['sources']]);
  assert.strictEqual(await check.start(), started, 'вторая поверх идущей — та же');

  // Поиск ещё идёт. Перезапусти сервер сейчас — новый процесс по базе увидит: прервалась, на поиске данных
  for (let i = 0; i < 200 && !order.includes('sources'); i++) await new Promise((r) => setTimeout(r, 5));
  const restarted = new FullCheck();
  restarted.setDependencies({ ...deps, emit: () => {} });
  const cut = await restarted.status();
  assert.deepStrictEqual([cut.running, cut.interrupted, cut.steps.map((s) => s.status)], [false, true, ['running']]);

  release();
  await check.running;
  assert.deepStrictEqual(order, ['sources']);
  const result = await check.status();
  assert.strictEqual(result.running, false);
  assert.ok(result.finishedAt >= result.startedAt);
  assert.deepStrictEqual(result.steps.map((s) => s.status), ['done']);
  assert.ok(result.steps.every((s) => s.current === ''), 'игра «сейчас» после шага не остаётся');
  const [sources] = result.steps;
  assert.deepStrictEqual(sources.result.changed, [
    { id: 'Alpha', title: 'Alpha Game', linksAdded: [VNDB], fields: ['description'] },
    { id: 'Beta', title: 'Beta Game', fields: ['status'], status: 'not_found' },
  ], 'теги в другом порядке — не перемена');
  assert.deepStrictEqual([sources.result.checked, sources.result.total, sources.result.byStatus], [2, 2, { ok: 1, not_found: 1 }]);
  // Итог — в базе: окно закрыли, сервер перезапустили — последняя проверка видна
  const saved = await restarted.status();
  assert.deepStrictEqual([saved.running, saved.interrupted, saved.steps.map((s) => s.status)], [false, undefined, ['done']]);
  assert.strictEqual(events.at(-1).running, false);
});

test('полная проверка: «Отменить» — шаг останавливается, сделанное остаётся', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT DEFAULT '', link TEXT DEFAULT '', ready INTEGER DEFAULT 1, meta_locked TEXT DEFAULT '[]',
    description TEXT DEFAULT '', tags TEXT DEFAULT '[]', screens TEXT DEFAULT '[]', cover TEXT DEFAULT '', developer TEXT DEFAULT '',
    releaseDate TEXT DEFAULT '', meta_status TEXT DEFAULT 'ok', meta_checked_at INTEGER DEFAULT 0, meta_retry_at INTEGER, meta_attempts INTEGER DEFAULT 0)`);
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  await db.run("INSERT INTO games (id, title) VALUES ('Alpha', 'Alpha Game')");
  const { FullCheck } = require('../src/services/fullcheck.js');
  const order = [];
  const check = new FullCheck();
  const events = [];
  check.emitGapMs = 0;
  check.pollMs = 5;
  check.setDependencies({
    db: { get: () => db },
    scraper: { currentId: null, requestScrape: async () => { order.push('sources'); return 1; } },
    emit: (state) => events.push(JSON.parse(JSON.stringify(state))),
  });
  assert.strictEqual((await check.cancel()).running, false, 'нечего отменять — просто итог');

  await check.start();
  for (let i = 0; i < 200 && !order.includes('sources'); i++) await new Promise((r) => setTimeout(r, 5));
  const cancelling = await check.cancel();
  assert.deepStrictEqual([cancelling.running, cancelling.cancelling], [true, true], 'ответ — сразу, проверка ещё идёт');
  assert.strictEqual(await check.cancel(), cancelling, 'второе нажатие — то же');
  await check.running;

  const result = await check.status();
  assert.deepStrictEqual(result.steps.map((s) => s.status), ['cancelled']);
  assert.deepStrictEqual([result.running, result.cancelling, result.cancelled], [false, false, true]);
  assert.ok(events.some((e) => e.running && e.cancelling), 'по сокету — «останавливаю»');
});

test('полная проверка: отменили на поиске данных — игры, до которых очередь не дошла, возвращаются к своему сроку', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT DEFAULT '', link TEXT DEFAULT '', ready INTEGER DEFAULT 1, meta_locked TEXT DEFAULT '[]',
    description TEXT DEFAULT '', tags TEXT DEFAULT '[]', screens TEXT DEFAULT '[]', cover TEXT DEFAULT '', developer TEXT DEFAULT '',
    releaseDate TEXT DEFAULT '', meta_status TEXT DEFAULT 'ok', meta_checked_at INTEGER, meta_retry_at INTEGER, meta_attempts INTEGER DEFAULT 0)`);
  // Beta ждала своей попытки (не нашлась дважды), Alpha и Gamma — в порядке, их не ищут
  await db.run("INSERT INTO games (id, title) VALUES ('Alpha', 'Alpha Game'), ('Gamma', 'Gamma Game')");
  await db.run("INSERT INTO games (id, title, meta_status, meta_retry_at, meta_attempts) VALUES ('Beta', 'Beta Game', 'not_found', 12345, 2)");
  const { FullCheck } = require('../src/services/fullcheck.js');
  const check = new FullCheck();
  check.pollMs = 5;
  check.setDependencies({
    db: { get: () => db },
    // Как настоящая очередь: срок «сейчас» всем, Alpha уже нашлась, до остальных не дошла
    scraper: {
      currentId: 'Beta',
      async requestScrape(ids) {
        const now = Date.now();
        await db.run(`UPDATE games SET meta_retry_at = ?, meta_attempts = 0 WHERE id IN (${ids.map(() => '?').join(',')})`, [now, ...ids]);
        await db.run("UPDATE games SET meta_checked_at = ?, meta_retry_at = NULL WHERE id = 'Alpha'", [now]);
        return ids.length;
      },
    },
  });
  const step = { done: 0, total: 0, current: '' };
  const stop = new AbortController();
  const running = check.check_sources(step, stop.signal);
  for (let i = 0; i < 200 && step.done < 1; i++) await new Promise((r) => setTimeout(r, 5));
  assert.deepStrictEqual([step.done, step.total, step.current], [1, 3, 'Beta Game']);
  stop.abort();
  const result = await running;
  assert.deepStrictEqual([result.stopped, result.checked, result.total], [true, 1, 3]);
  const rows = Object.fromEntries((await db.all('SELECT id, meta_retry_at, meta_attempts FROM games')).map((r) => [r.id, [r.meta_retry_at, r.meta_attempts]]));
  assert.deepStrictEqual(rows, { Alpha: [null, 0], Beta: [12345, 2], Gamma: [null, 0] }, 'Beta — к своему сроку, Gamma — снова без поиска');
});

test('полная проверка: ход по сокету — не чаще раза в emitGapMs, последний не теряется, смена шага — сразу; сколько осталось', async (t) => {
  const { FullCheck } = require('../src/services/fullcheck.js');
  const check = new FullCheck();
  const sent = [];
  check.setDependencies({ emit: (s) => sent.push(s.n) });
  check.emitGapMs = 40;
  check.state = { n: 0 };
  for (let n = 1; n <= 5; n++) { check.state.n = n; check.emit(); }
  assert.deepStrictEqual(sent, [1]);
  await new Promise((r) => setTimeout(r, 80));
  assert.deepStrictEqual(sent, [1, 5]);
  check.state.n = 6;
  check.emit(true);
  assert.deepStrictEqual(sent, [1, 5, 6]);

  // Сколько осталось — по скорости от первого отчёта шага: 10 игр «проверены» сразу
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const step = {};
  const report = check.progress(step);
  report({ done: 10, total: 30, current: 'A' });
  assert.strictEqual(step.eta, 0, 'пока позади меньше двух — не гадаем');
  t.mock.timers.tick(20000);
  report({ done: 12, total: 30, current: 'B' });
  assert.deepStrictEqual(step, { done: 12, total: 30, current: 'B', eta: 180000 }, 'две игры за 20 с — 18 оставшихся за 3 мин');
  t.mock.timers.reset();
});

test('очередь поиска: игры из полной проверки идут вперёд, но как фон; «Искать сейчас» — как действие человека', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const scraper = require('../src/services/scraper.js');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  await db.exec('CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT, ready INTEGER, meta_retry_at INTEGER, meta_attempts INTEGER DEFAULT 0)');
  await db.run("INSERT INTO games (id, title, ready, meta_retry_at) VALUES ('A', 'Alpha', 1, NULL), ('B', 'Beta', 1, NULL)");
  const prev = { db: scraper.dbService, io: scraper.io };
  scraper.dbService = { get: () => db };
  scraper.io = null;
  t.after(() => { Object.assign(scraper, { dbService: prev.db, io: prev.io }); scraper.priority.clear(); scraper.bulk.clear(); });
  const persons = {};
  t.mock.method(scraper, 'processBackgroundScrape', async () => {});
  t.mock.method(scraper, 'lookupInputs', async () => ({ title: 't', query: 't' }));
  t.mock.method(scraper, 'lookupMetadata', async (title, query, o) => { persons[scraper.currentId] = o.person; return {}; });
  t.mock.method(scraper, 'applyLookup', async (id) => { await db.run('UPDATE games SET meta_retry_at = NULL WHERE id = ?', [id]); return { found: false, status: 'x', failed: [] }; });
  await scraper.requestScrape(['A'], { priority: true, bulk: true });
  await scraper.requestScrape(['B'], { priority: true });
  await scraper.runScrapeQueue();
  assert.deepStrictEqual(persons, { A: false, B: true });
  assert.strictEqual(scraper.bulk.size, 0);
});

const SCENE_ID = 'Moon_Flower_v1.0';
const SITE = {
  itch: { link: 'https://moon-studio.itch.io/moon-flower', tags: ['fantasy', 'cozy'], description: 'Description from itch.io', developer: 'Moon Studio', releaseDate: '2026-01-02', coverUrl: 'https://itch.test/cover.jpg', screens: ['https://itch.test/1.jpg'] },
  vndb: { link: 'https://vndb.org/v100', tags: ['visual novel'], description: 'Description from VNDB', coverUrl: 'https://vndb.test/cover.jpg' },
  steam: { link: 'https://store.steampowered.com/app/100', tags: ['steam tag'], description: 'Description from Steam', screens: ['https://steam.test/1.jpg'] },
};
const linksOf = (row) => String(row.link || '').split(',').filter(Boolean);

async function scenario(t, row = {}) {
  const fs = require('fs');
  const os = require('os');
  const { db, scraper } = await lookupTestDb(t, { id: SCENE_ID, title: 'Moon Flower', ...row });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scenario-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  // Папки игры нет: названия — из имени папки
  scraper.GAMES_DIR = root;
  const sites = { know: new Set(Object.keys(SITE)), down: new Set(), asked: [] };
  const ask = (name, host) => {
    sites.asked.push(name);
    if (sites.down.has(name)) {
      if (host) scraper.noteFailed(host);
      return null;
    }
    return sites.know.has(name) ? structuredClone(SITE[name]) : null;
  };
  t.mock.method(scraper, 'fetchItchMetadata', async () => ask('itch', 'itch.io'));
  t.mock.method(scraper, 'fetchVNDBMetadata', async () => ask('vndb', 'api.vndb.org'));
  t.mock.method(scraper, 'fetchSteamMetadata', async () => ask('steam', 'store.steampowered.com'));
  // Картинки не качаем: «сохранённая» обложка — по сайту, с которого она, кадры — сами адреса
  t.mock.method(scraper, 'saveGameMedia', async (folder, data) => ({
    cover: data.coverUrl ? `_media/${folder}/cover-${new URL(data.coverUrl).hostname}.jpg` : null,
    screens: [...(data.screens || []), ...(data.spareScreens || [])].slice(0, 6),
    stale: [],
  }));
  // Поиск, как его делает очередь: что искать — из базы, итог — в базу
  const search = async (options = {}) => {
    sites.asked.length = 0;
    const inputs = await scraper.lookupInputs(SCENE_ID);
    const lookup = await scraper.lookupMetadata(inputs.title, inputs.query, inputs);
    await scraper.applyLookup(SCENE_ID, lookup, options);
    return { lookup, row: await db.get('SELECT * FROM games WHERE id = ?', [SCENE_ID]) };
  };
  return { db, scraper, sites, search };
}

test('ссылки игры: одна страница в разных написаниях — один ключ; убранные руками запоминаются, вписанные обратно — нет', () => {
  const { linkKey, removedAfterEdit } = require('../src/utils/links.js');
  assert.strictEqual(linkKey('https://store.steampowered.com/app/100/Moon_Flower/'), 'steam:100');
  assert.strictEqual(linkKey('http://store.steampowered.com/app/100'), 'steam:100');
  assert.strictEqual(linkKey('https://vndb.org/V100'), 'vndb:v100');
  assert.strictEqual(linkKey('https://www.Moon-Studio.itch.io/moon-flower/'), 'moon-studio.itch.io/moon-flower', 'без «www», хвостового «/» и регистра');
  assert.strictEqual(linkKey('https://moon-studio.itch.io/moon-flower?ref=x#top'), 'moon-studio.itch.io/moon-flower', 'без запроса и якоря');

  const all = `${SITE.itch.link},${SITE.steam.link},${SITE.vndb.link}`;
  const removed = removedAfterEdit(all, SITE.itch.link);
  assert.deepStrictEqual(removed, ['steam:100', 'vndb:v100']);
  assert.deepStrictEqual(removedAfterEdit(SITE.itch.link, `${SITE.itch.link},https://store.steampowered.com/app/100`, removed), ['vndb:v100'], 'Steam вписали обратно');
});

test('сценарий «новая игра»: VNDB и Steam спрашиваются по названию (itch.io — только по ссылке); ссылки нашедших — в карточке, теги и описание — с VNDB, кадры — со Steam', async (t) => {
  const { sites, search } = await scenario(t);
  const { row } = await search();
  assert.deepStrictEqual(sites.asked, ['vndb', 'steam']);
  assert.deepStrictEqual(linksOf(row), [SITE.vndb.link, SITE.steam.link]);
  assert.deepStrictEqual(JSON.parse(row.tags), SITE.vndb.tags);
  assert.strictEqual(row.description, SITE.vndb.description);
  assert.strictEqual(row.cover, `_media/${SCENE_ID}/cover-vndb.test.jpg`);
  assert.deepStrictEqual(JSON.parse(row.screens), SITE.steam.screens, 'кадры Steam — когда других нет');
  assert.strictEqual(row.meta_status, 'ok');
});

test('сценарий «у игры уже всё есть» (страница itch.io и VNDB): сайты дальше по списку всё равно спрашиваются и дописывают свои ссылки, не заменяя лучшее', async (t) => {
  const { sites, search } = await scenario(t, {
    link: `${SITE.itch.link},${SITE.vndb.link}`, tags: JSON.stringify(SITE.itch.tags), description: SITE.itch.description,
    screens: JSON.stringify(SITE.itch.screens), meta_status: 'partial',
  });
  const { row } = await search();
  assert.ok(['itch', 'vndb', 'steam'].every((s) => sites.asked.includes(s)), sites.asked.join(' '));
  assert.ok(linksOf(row).includes(SITE.steam.link), 'ссылка Steam дописана');
  assert.strictEqual(row.description, SITE.itch.description, 'описание itch.io не заменено описанием VNDB');
  assert.deepStrictEqual(JSON.parse(row.tags), SITE.itch.tags);
});

test('сценарий «нашлась только ссылка»: записываем её, а не выбрасываем весь найденный результат', async (t) => {
  const { sites, search } = await scenario(t);
  sites.know = new Set(['steam']);
  SITE.steam.tags.length = 0;
  t.after(() => SITE.steam.tags.push('steam tag'));
  const steam = SITE.steam.description;
  SITE.steam.description = '';
  t.after(() => { SITE.steam.description = steam; });
  const { row } = await search();
  assert.deepStrictEqual(linksOf(row), [SITE.steam.link]);
  assert.strictEqual(row.meta_status, 'not_found', 'теги и описание не нашлись — поиск ещё вернётся к игре');
});

test('сценарий «сайты не ответили»: ничего не теряется — ни ссылки, ни теги itch.io, ни описание, ни обложка', async (t) => {
  const { sites, search } = await scenario(t, { link: SITE.itch.link });
  const first = (await search()).row;
  sites.down = new Set(['itch', 'steam']);
  const { lookup, row } = await search();
  assert.ok(lookup.failed.includes('itch.io') && lookup.failed.includes('store.steampowered.com'), lookup.failed.join(' '));
  assert.deepStrictEqual(linksOf(row).sort(), linksOf(first).sort(), 'ссылки itch.io и Steam остались: их сайты молчали, а не ответили «нет»');
  // Ответил один VNDB: его теги, описание и обложка слабее прежних — прежние остаются
  for (const key of ['tags', 'description', 'developer', 'releaseDate', 'cover', 'screens']) assert.strictEqual(row[key], first[key], key);
  assert.strictEqual(row.meta_status, 'ok');
});

test('сценарий «сайт ответил: такой игры нет»: найденная по названию ссылка уходит, точные остаются', async (t) => {
  const { sites, search } = await scenario(t, { link: SITE.itch.link });
  await search();
  sites.know.delete('steam');
  sites.know.delete('vndb');
  const { row } = await search();
  assert.ok(!linksOf(row).includes(SITE.steam.link), 'чужая игра Steam ушла');
  assert.ok(!linksOf(row).includes(SITE.vndb.link), 'и VNDB');
  assert.ok(linksOf(row).includes(SITE.itch.link), 'страница itch.io — точная ссылка: остаётся, даже если страница пропала');
});

test('сценарий «ничего не нашлось»: ничего и не стирается, игра не становится «не найденной»', async (t) => {
  const { sites, search } = await scenario(t);
  const first = (await search()).row;
  sites.know = new Set();
  const { lookup, row } = await search();
  assert.strictEqual(lookup.data, null);
  for (const key of ['link', 'tags', 'description', 'developer', 'cover', 'screens']) assert.strictEqual(row[key], first[key], key);
  assert.strictEqual(row.meta_status, 'ok');
});

test('сценарий «ссылку убрали руками»: не возвращается, данные с её страницы стираются; вписали обратно — снова в карточке', async (t) => {
  const { removedAfterEdit } = require('../src/utils/links.js');
  const { db, sites, search } = await scenario(t);
  // Нашли VNDB и Steam — и это чужая игра
  sites.know = new Set(['vndb', 'steam']);
  let { row } = await search();
  assert.strictEqual(row.description, SITE.vndb.description);
  // «Изменить»: убрали обе ссылки, вписали страницу itch.io (так делает routes/games.js)
  sites.know = new Set(['vndb', 'steam', 'itch']);
  const typed = SITE.itch.link;
  await db.run(`UPDATE games SET link = ?, links_removed = ?, meta_locked = '["link"]', meta_rebuild = 1`, [typed, JSON.stringify(removedAfterEdit(row.link, typed))]);
  ({ row } = await search({ manual: { link: typed }, replace: true }));
  assert.ok(sites.asked.includes('vndb') && sites.asked.includes('steam'), 'спрашиваются как всегда');
  assert.deepStrictEqual(linksOf(row), [SITE.itch.link], 'убранные ссылки не вернулись');
  assert.strictEqual(row.description, SITE.itch.description, 'описание — со страницы itch.io, не с VNDB');
  assert.deepStrictEqual(JSON.parse(row.screens), SITE.itch.screens, 'кадров Steam не осталось');
  // Следующий фоновый поиск — то же самое
  ({ row } = await search());
  assert.deepStrictEqual(linksOf(row), [SITE.itch.link]);

  // Убрали и страницу: остальные молчат о других страницах — данные чужих игр стираются
  sites.know = new Set();
  await db.run(`UPDATE games SET link = '', links_removed = ?, meta_rebuild = 1`, [JSON.stringify(removedAfterEdit(row.link, '', JSON.parse(row.links_removed)))]);
  ({ row } = await search({ manual: { link: '' } }));
  assert.deepStrictEqual([row.link, row.description, row.tags, row.screens], ['', '', '[]', '[]']);
  assert.strictEqual(row.meta_status, 'not_found');

  // Вписали Steam обратно — он снова свой
  sites.know = new Set(['vndb', 'steam']);
  await db.run(`UPDATE games SET link = ?, links_removed = ?`, [SITE.steam.link, JSON.stringify(removedAfterEdit('', SITE.steam.link, JSON.parse(row.links_removed)))]);
  ({ row } = await search());
  assert.ok(linksOf(row).includes(SITE.steam.link));
  assert.strictEqual(row.description, SITE.steam.description, 'VNDB убран руками, его данные не берём — описание со Steam');
});

test('сценарий «убрали ссылку, а какой-то сайт молчит»: ничего не стирается, данные соберутся заново, когда ответят все', async (t) => {
  const { removedAfterEdit } = require('../src/utils/links.js');
  const { db, sites, search } = await scenario(t, { link: SITE.itch.link });
  // Описание и кадры — со Steam (чужая игра), остальное — со страницы itch.io
  sites.know.delete('vndb');
  const first = (await search()).row;
  await db.run(`UPDATE games SET description = ?, screens = ? WHERE id = ?`, [SITE.steam.description, JSON.stringify(SITE.steam.screens), SCENE_ID]);
  const left = linksOf(first).filter((l) => l !== SITE.steam.link).join(',');
  await db.run(`UPDATE games SET link = ?, links_removed = ?, meta_locked = '["link"]', meta_rebuild = 1`, [left, JSON.stringify(removedAfterEdit(first.link, left))]);
  sites.down = new Set(['itch']);
  const before = Date.now();
  let { row } = await search({ manual: { link: left } });
  assert.ok(!linksOf(row).includes(SITE.steam.link));
  assert.strictEqual(row.description, SITE.steam.description, 'itch.io молчал — ничего не стёрто и не заменено');
  assert.strictEqual(row.meta_rebuild, 1, 'отметка «собрать заново» держится');
  assert.ok(row.meta_retry_at > before && row.meta_retry_at <= before + 2 * 3600e3, 'следующая попытка — скоро, как после сбоя');

  sites.down = new Set();
  ({ row } = await search());
  assert.strictEqual(row.description, SITE.itch.description, 'ответили все — описание с оставшихся страниц');
  assert.ok(!JSON.parse(row.screens).includes(SITE.steam.screens[0]), 'кадров Steam не осталось');
  assert.deepStrictEqual([row.meta_rebuild, row.meta_retry_at], [0, null]);
});

test('сценарий «ручные поля главнее»: автора, вписанного руками, найденный не заменяет', async (t) => {
  const { search } = await scenario(t, { developer: 'Мой автор', meta_locked: '["developer"]', link: SITE.itch.link });
  const { row } = await search();
  assert.strictEqual(row.developer, 'Мой автор');
  assert.strictEqual(row.description, SITE.itch.description, 'остальное найдено как обычно');
});

test('сценарий «сайт не ответил»: повтор через час, потом 6 ч и сутки, и только потом обычные неделя и месяц — не неделя сразу', async (t) => {
  const { sites, search } = await scenario(t);
  sitePace.reset();
  t.after(() => sitePace.reset());
  sites.down.add('steam');
  const before = Date.now();
  const { lookup, row } = await search();
  assert.ok(lookup.failed.includes('store.steampowered.com'));
  assert.strictEqual(row.meta_status, 'partial', 'остальное нашлось, Steam не ответил');
  const wait = row.meta_retry_at - before;
  assert.ok(wait >= plan.HOUR && wait < plan.HOUR + 60e3, `через час, а не через ${Math.round(wait / plan.HOUR)} ч`);
  const ladder = [1, 2, 3, 4, 5, 6].map((n) => plan.planNext('partial', n - 1, 0, { down: true }).retryAt);
  assert.deepStrictEqual(ladder, [plan.HOUR, 6 * plan.HOUR, plan.DAY, 7 * plan.DAY, 30 * plan.DAY, null]);
  assert.strictEqual(plan.planNext('partial', 0, 0).retryAt, 7 * plan.DAY, 'все ответили — как раньше');
  assert.strictEqual(plan.planNext('error', 3, 0, { down: true }).retryAt, plan.DELAYS.error[3], 'у ошибки свои короткие паузы');
});

test('сценарий «папку убрали мимо приложения»: запись — в корзину на 30 дней; вернули папку — игра вернулась со всем', async (t) => {
  const { lib, root, trash, asked, folder, row, fs } = await libraryRig(t);
  folder('Moon', 'Moon Flower');
  await lib.syncDatabase();
  await lib.get().run(`UPDATE games SET rating = 5, playtime = 3600, status = 'playing', tags = '["rpg"]', link = ? WHERE id = 'Moon'`, [SITE.itch.link]);

  fs.renameSync(path.join(root, 'Moon'), path.join(root, '..', `${path.basename(root)}-Moon`));
  t.after(() => fs.rmSync(path.join(root, '..', `${path.basename(root)}-Moon`), { recursive: true, force: true }));
  await lib.syncDatabase();
  assert.strictEqual(await row('Moon'), undefined, 'из библиотеки ушла');
  const [item] = await trash.list();
  assert.deepStrictEqual([item.id, item.vanished, item.taken, item.playtime], ['Moon', true, false, 3600]);
  assert.strictEqual(await trash.count(), 1, 'число игр в корзине — по записям, без подсчёта размеров');
  await assert.rejects(trash.restore(item.key), /Папки игры нет/, 'без папки вернуть нечего');

  fs.renameSync(path.join(root, '..', `${path.basename(root)}-Moon`), path.join(root, 'Moon'));
  await lib.syncDatabase();
  const back = await row('Moon');
  assert.deepStrictEqual([back.rating, back.playtime, back.status, back.tags, back.link], [5, 3600, 'playing', '["rpg"]', SITE.itch.link]);
  assert.deepStrictEqual(await trash.list(), [], 'из корзины запись ушла');
  assert.strictEqual(await trash.count(), 0);
  assert.deepStrictEqual(asked, ['Moon'], 'данные вернулись с записью — искать заново незачем');
});

test('сценарий «новая версия поверх старой»: найденные данные, время и ссылки остаются, название и версия — из новой', async (t) => {
  const { lib, root, folder, row, fs } = await libraryRig(t);
  folder('Moon', 'Moon Flower v1.0');
  await lib.syncDatabase();
  await lib.get().run(`UPDATE games SET playtime = 900, tags = '["rpg"]', description = 'found', link = ? WHERE id = 'Moon'`, [SITE.itch.link]);
  fs.writeFileSync(path.join(root, 'Moon', 'data', 'System.json'), JSON.stringify({ gameTitle: 'Moon Flower v1.2' }));
  await lib.refreshGame('Moon', path.join(root, 'Moon'), { archiveName: 'Moon_Flower_v1.2.zip' });
  const after = await row('Moon');
  assert.deepStrictEqual([after.playtime, after.tags, after.description, after.link], [900, '["rpg"]', 'found', SITE.itch.link]);
  assert.deepStrictEqual([after.title, after.my_version], ['Moon Flower v1.2', '1.2']);
});

test('поиск Moonlit Keeper: игра зовёт себя «… Alpha Ver1.3», в магазине — без «Alpha»', async (t) => {
  const { cleanTitle } = require('../src/utils/title.js');
  assert.strictEqual(cleanTitle('Moonlit Keeper Alpha Ver1.3'), 'Moonlit Keeper');
  assert.strictEqual(cleanTitle('Tidewater Rhapsody Beta Demo'), 'Tidewater Rhapsody');
  assert.strictEqual(cleanTitle('Witch Hunt - Early Access v0.3'), 'Witch Hunt');
  assert.strictEqual(cleanTitle('Project Alpha'), 'Project Alpha', 'одно слово без пометки — это не название');
  assert.strictEqual(cleanTitle('Alpha Squad Heroes'), 'Alpha Squad Heroes', 'в начале и в середине — часть названия');

  const scraper = require('../src/services/scraper.js');
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = decodeURIComponent(String(input));
    const json = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url.includes('api.vndb.org')) return json({ results: [] });
    // Как поиск Steam: все слова запроса должны быть в названии
    if (url.includes('storesearch')) {
      const words = url.split('term=')[1].split('&')[0].toLowerCase().split(/\s+/);
      const all = [{ id: 9000006, name: 'Moonlit Keeper' }, { id: 1, name: 'Keeper of the Dark Moon' }];
      return json({ items: all.filter((x) => words.every((w) => x.name.toLowerCase().split(' ').includes(w))) });
    }
    const id = (url.match(/appids=(\d+)/) || [])[1];
    if (id) return json({ [id]: { success: true, data: { name: 'x', short_description: `Game ${id}`, genres: [{ description: 'RPG' }], developers: ['Moon Studio'] } } });
    return { ok: false, status: 404 };
  });
  const { data } = await scraper.lookupMetadata('Moonlit Keeper Alpha Ver1.3', '', { altTitle: scraper.titleFromFolder('MoonlitKeeper_Alpha'), readmeTitle: '' });
  assert.ok(data?.link.includes('store.steampowered.com/app/9000006'), data?.link);
});

test('журнал поиска: по каждому сайту — что спросили и что он ответил; журнал пишется в игру', async (t) => {
  const { removedAfterEdit } = require('../src/utils/links.js');
  const { db, sites, search } = await scenario(t);
  sites.know = new Set(['vndb']);
  sites.down = new Set(['steam']);
  let { lookup, row } = await search();
  const result = (site) => lookup.journal.steps.filter((s) => s.site === site).map((s) => s.result);
  assert.deepStrictEqual(result('vndb'), ['found']);
  assert.ok(lookup.journal.steps.find((s) => s.site === 'vndb').link === SITE.vndb.link);
  assert.ok(result('steam').includes('down'), 'Steam не ответил');
  assert.deepStrictEqual(JSON.parse(row.meta_log).steps, lookup.journal.steps, 'журнал — в базе');

  // Ссылку Steam убрали руками: поиск её находит, но не берёт — в журнале так и сказано
  sites.know = new Set(['vndb', 'steam']);
  sites.down = new Set();
  await db.run(`UPDATE games SET link = ?, links_removed = ?, meta_locked = '["link"]'`, [SITE.vndb.link, JSON.stringify(removedAfterEdit(`${SITE.vndb.link},${SITE.steam.link}`, SITE.vndb.link))]);
  ({ lookup } = await search());
  assert.ok(lookup.journal.steps.some((s) => s.site === 'steam' && s.result === 'refused' && s.link === SITE.steam.link));
});

test('журнал поиска: похожее, но не подошедшее — с названием, ссылкой и сходством', async (t) => {
  const scraper = require('../src/services/scraper.js');
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = decodeURIComponent(String(input));
    const json = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url.includes('api.vndb.org')) return json({ results: [{ id: 'v252', title: 'Lamp Lighter Quest', description: '', image: null, tags: [] }] });
    if (url.includes('storesearch')) return json({ items: [{ id: 9000001, name: 'Lamp Lighter Quest' }] });
    return { ok: false, status: 404 };
  });
  const { data, journal } = await scraper.lookupMetadata('LampLighter ov2.3.0', '', { altTitle: 'LampLighter TheGlassOrchard', readmeTitle: '' });
  assert.strictEqual(data, null);
  const vndb = journal.near.find((n) => n.site === 'vndb');
  assert.deepStrictEqual([vndb.title, vndb.link], ['Lamp Lighter Quest', 'https://vndb.org/v252']);
  assert.ok(vndb.score >= 0.4 && vndb.score < 0.75, String(vndb.score));
  assert.ok(journal.near.some((n) => n.site === 'steam' && n.link === 'https://store.steampowered.com/app/9000001'));
  assert.ok(journal.steps.some((s) => s.site === 'steam' && s.by === 'title' && s.result === 'none'));
});

test('поиск данных: шаги — сразу, как сделаны; кредиты ScraperAPI — в журнал по сайтам', async (t) => {
  const { lookupRun, newRun, noteStep, noteCredits, journalOf } = require('../src/utils/lookuprun.js');
  const scraper = require('../src/services/scraper.js');
  const { redisClient } = require('../src/utils/cache.js');
  const seen = [];
  const run = newRun((step) => { seen.push(step.site); if (step.site === 'bad') throw new Error('показ упал'); });
  const prev = process.env.SCRAPER_API_KEY;
  process.env.SCRAPER_API_KEY = 'test';
  t.after(() => { if (prev === undefined) delete process.env.SCRAPER_API_KEY; else process.env.SCRAPER_API_KEY = prev; });
  t.mock.method(redisClient, 'get', async () => '0');
  t.mock.method(redisClient, 'incrBy', async (key, n) => n);
  t.mock.method(redisClient, 'expire', async () => true);
  t.mock.method(globalThis, 'fetch', async (input) => ({ ok: true, status: 200, headers: new Headers({ 'sa-credit-cost': decodeURIComponent(String(input)).includes('itch.io') ? '10' : '1' }), text: async () => 'page' }));
  await lookupRun.run(run, async () => {
    noteStep({ site: 'itch', by: 'link', q: 'Game', result: 'found', link: 'https://moon-studio.itch.io/game' });
    noteStep({ site: 'bad', by: 'title', q: 'x', result: 'none' });   // показ вживую упал — поиск идёт дальше
    noteStep({ site: 'steam', by: 'title', q: 'Game', result: 'none' });
    await scraper.fetchViaScraper('https://moon-studio.itch.io/game');
    await scraper.fetchViaScraper('https://tidewater.itch.io/other');
    noteCredits('https://store.steampowered.com/app/100', 1);
  });
  assert.deepStrictEqual(seen, ['itch', 'bad', 'steam']);
  const journal = journalOf(run);
  assert.strictEqual(journal.steps.length, 3);
  assert.deepStrictEqual(journal.credits, { itch: 20, steam: 1 });
  assert.ok(!('credits' in journalOf(newRun())), 'кредитов не тратили — строки о них нет');
});

test('поиск данных: запрос к сайту — с тайм-аутом; тело не дочиталось или не JSON — «сайт не ответил», а не «игры нет»', async (t) => {
  const { lookupRun, newRun } = require('../src/utils/lookuprun.js');
  const { sourceFetch } = require('../src/services/scraper.js');
  const signals = [];
  t.mock.method(globalThis, 'fetch', async (input, opts) => {
    signals.push(opts?.signal);
    const url = String(input);
    return { ok: true, status: 200, text: async () => 'ok', json: async () => (url.includes('steam') ? JSON.parse('<html>') : { results: [] }) };
  });
  const run = newRun();
  await lookupRun.run(run, async () => {
    assert.deepStrictEqual(await (await sourceFetch('https://api.vndb.org/kana/vn', { method: 'POST' })).json(), { results: [] });
    await assert.rejects((await sourceFetch('https://store.steampowered.com/api/storesearch/?term=x')).json());
    const own = AbortSignal.timeout(5000);
    await sourceFetch('https://store.steampowered.com/api/appdetails', { signal: own });
    assert.strictEqual(signals[2], own, 'свой тайм-аут вызова — главнее');
  });
  assert.ok(signals[0] && signals[1], 'без своего — общий');
  assert.deepStrictEqual([...run.failed], ['store.steampowered.com']);
});

test('очередь поиска: попросили сами — первыми и даже на паузе; пауза переживает перезапуск; что ищется и что дальше', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const scraper = require('../src/services/scraper.js');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  await db.exec('CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT, ready INTEGER, meta_retry_at INTEGER, meta_attempts INTEGER DEFAULT 0)');
  const far = Date.now() + 86400000;
  await db.run("INSERT INTO games (id, title, ready, meta_retry_at) VALUES ('A', 'Alpha', 1, 100), ('B', 'Beta', 1, 200), ('C', 'Gamma', 1, 300), ('D', 'Delta', 1, ?), ('E', 'Eps', 0, 50)", [far]);
  const prev = { db: scraper.dbService, io: scraper.io, paused: scraper.paused, live: scraper.live };
  const events = [];
  scraper.dbService = { get: () => db };
  scraper.io = { emit: (name, data) => events.push([name, data]) };
  t.after(() => { Object.assign(scraper, { dbService: prev.db, io: prev.io, paused: prev.paused, live: prev.live }); scraper.priority.clear(); });
  t.mock.method(scraper, 'processBackgroundScrape', async () => {});
  scraper.priority.clear();
  scraper.paused = false;
  scraper.live = null;

  assert.strictEqual((await scraper.nextDue()).id, 'A', 'по сроку');
  await scraper.requestScrape(['C'], { priority: true });
  assert.strictEqual((await scraper.nextDue()).id, 'C', 'попросили сами — первой');
  await scraper.setPaused(true);
  assert.deepStrictEqual(events.at(-1), ['scrape-progress', { left: 3, paused: true }]);
  assert.strictEqual((await scraper.nextDue()).id, 'C', 'на паузе — только то, что попросили');
  scraper.priority.delete('C');
  assert.strictEqual(await scraper.nextDue(), null, 'на паузе остальные ждут');
  scraper.paused = false;
  await scraper.loadPaused();
  assert.strictEqual(scraper.paused, true, 'пауза — из базы, после перезапуска тоже');

  await scraper.requestScrape(['B'], { priority: true });
  scraper.live = { id: 'A', title: 'Alpha', startedAt: 1, steps: [{ site: 'steam', by: 'title', q: 'Alpha', result: 'none' }] };
  const q = await scraper.queueState();
  assert.deepStrictEqual([q.paused, q.left, q.current.id], [true, 2, 'A'], 'та, что ищется, уже не ждёт');
  assert.deepStrictEqual(q.next.map((g) => [g.id, g.first]), [['B', true], ['C', false]], 'сейчас ищется — не в «дальше»; попрошенные — первыми');
  await scraper.setPaused(false);
  assert.strictEqual(scraper.paused, false);
  assert.strictEqual((await db.get("SELECT value FROM settings WHERE key = 'lookup_paused'")).value, '0');
});

// Подмена fetch: что и с какими заголовками спросили; отвечает reply(url) (по умолчанию 200)
function paceFetchMock(t, reply = () => new Response('ok')) {
  const seen = [];
  t.mock.method(globalThis, 'fetch', async (url, opts = {}) => {
    seen.push({ url: String(url), ua: opts.headers?.['User-Agent'] || '', cookie: opts.headers?.Cookie || '' });
    return reply(String(url));
  });
  return seen;
}

test('sitePace: запрос к сайту идёт с честным User-Agent «Mimikin/версия» и вместо чужого; адрес не из списка сайтов — как был', async (t) => {
  const seen = paceFetchMock(t);
  await sitePace.fetch('https://itch.io/games/new', { headers: { 'User-Agent': 'Mozilla/5.0 Chrome/131' } });
  await sitePace.fetch('https://itch.io/search?q=lantern', {});
  await sitePace.fetch('https://example.org/', { headers: { 'User-Agent': 'own' } });
  await sitePace.fetch('https://example.org/plain', {});
  const ua = `Mimikin/${require('../package.json').version}`;
  assert.deepStrictEqual(seen.map((x) => x.ua), [ua, ua, 'own', '']);
  assert.ok(!/https?:|\(/.test(seen[0].ua), 'без адреса и скобок');
});

test('sitePace: отказ ставит сайт на паузу для всех — Retry-After, иначе час и вдвое; пока пауза, запрос не уходит; другие адреса не задеты', async (t) => {
  let reply = () => new Response('', { status: 503 });
  const seen = paceFetchMock(t, () => reply());
  await sitePace.fetch('https://itch.io/games/a', {});
  const until = async () => (await sitePace.status()).find((s) => s.site === 'itch').pausedUntil;
  assert.ok(Math.abs((await until()) - Date.now() - 3600 * 1000) < 5000, 'без Retry-After — час');
  seen.length = 0;
  await assert.rejects(() => sitePace.fetch('https://itch.io/games/b', {}), (e) => e.limited === true && e.why === 'paused');
  await assert.rejects(() => sitePace.background(() => sitePace.fetch('https://itch.io/games/c', {})), (e) => e.why === 'paused');
  assert.strictEqual(seen.length, 0, 'пока пауза — в сеть не ходим');
  await sitePace.fetch('https://example.org/x', {});
  assert.strictEqual(seen.length, 1, 'адрес не из списка сайтов паузы не знает');
  // Retry-After главнее своего часа
  sitePace.reset();
  reply = () => new Response('', { status: 429, headers: { 'Retry-After': '120' } });
  await sitePace.fetch('https://itch.io/games/d', {});
  assert.ok(Math.abs((await until()) - Date.now() - 120000) < 5000, 'по Retry-After');
  assert.strictEqual((await sitePace.status()).find((s) => s.site === 'itch').status, 429);
});

test('sitePace: отказы подряд удваивают паузу, но не больше двух суток; успешный ответ после паузы начинает счёт заново', async (t) => {
  let shift = 0;
  const realNow = Date.now.bind(Date);
  t.mock.method(Date, 'now', () => realNow() + shift);
  let status = 429;
  paceFetchMock(t, () => new Response('', { status }));
  const hours = async () => ((await sitePace.status()).find((s) => s.site === 'itch').pausedUntil - Date.now()) / 3600000;
  const lengths = [];
  for (let i = 0; i < 8; i++) {
    await sitePace.fetch('https://itch.io/x', {});
    lengths.push(Math.round(await hours()));
    shift += 49 * 3600 * 1000;   // пауза кончилась
  }
  assert.deepStrictEqual(lengths, [1, 2, 4, 8, 16, 32, 48, 48]);
  status = 200;
  await sitePace.fetch('https://itch.io/x', {});
  status = 429;
  await sitePace.fetch('https://itch.io/x', {});
  assert.strictEqual(Math.round(await hours()), 1, 'после удачного ответа — снова час');
});

test('sitePace: человек сам попросил данные (asked), а сайт на паузе — раз в 15 минут один гостевой запрос идёт сквозь паузу: ответил — пауза снята, отказал или 500 — осталась; просмотры, фон и запросы с кукой не стучатся', async (t) => {
  let shift = 0;
  const realNow = Date.now.bind(Date);
  t.mock.method(Date, 'now', () => realNow() + shift);
  let status = 403;
  const seen = paceFetchMock(t, () => new Response('', { status }));
  const pages = () => seen.filter((x) => !x.url.endsWith('/robots.txt')).map((x) => x.url.split('/games/')[1]);
  const pause = async () => (await sitePace.status()).find((s) => s.site === 'itch').pausedUntil;
  const asked = (url, opts = {}, how) => sitePace.asked(() => sitePace.fetch(url, opts, how));
  const paused = (e) => e.why === 'paused';
  await sitePace.fetch('https://itch.io/games/a1', {});
  const until = await pause();
  assert.ok(until > Date.now());
  // Сразу после отказа не стучимся
  await assert.rejects(() => asked('https://itch.io/games/b2'), paused);
  shift += 15 * 60 * 1000;
  // Через 15 минут: фон, просмотр (обычный запрос человека), запрос с кукой и запрос аккаунта — по-прежнему нет
  await assert.rejects(() => sitePace.background(() => sitePace.fetch('https://itch.io/games/b2', {})), paused);
  await assert.rejects(() => sitePace.fetch('https://itch.io/games/b2', {}), paused);
  await assert.rejects(() => asked('https://itch.io/games/b2', { headers: { cookie: 'session=1' } }), paused);
  await assert.rejects(() => asked('https://itch.io/games/b2', {}, { account: true }), paused);
  // А человек, который сам попросил, стучится. Отказ: пауза та же, не длиннее; второй раз в те же 15 минут и параллельно — нет
  const [one, two] = await Promise.allSettled([asked('https://itch.io/games/c3'), asked('https://itch.io/games/c4')]);
  assert.deepStrictEqual([one.status, two.status, two.reason?.why], ['fulfilled', 'rejected', 'paused'], 'из двух разом стучится один');
  assert.strictEqual(await pause(), until, 'отказ на стук паузу не продлил');
  await assert.rejects(() => asked('https://itch.io/games/d4'), paused);
  // Ещё через 15 минут сайт ответил 500 — это не «снова отвечает»: пауза осталась
  shift += 15 * 60 * 1000;
  status = 500;
  await asked('https://itch.io/games/e5');
  assert.strictEqual(await pause(), until, '500 паузу не снял');
  // Ещё через 15 минут — 200: пауза снята для всех, фон снова ходит
  shift += 15 * 60 * 1000;
  status = 200;
  await asked('https://itch.io/games/f6');
  assert.strictEqual(await pause(), undefined, 'пауза снята');
  assert.deepStrictEqual(pages(), ['a1', 'c3', 'e5', 'f6'], 'в паузу ушли только стуки');
  // Счёт удвоений остался: отказ раньше обычного удачного ответа — два часа, а не снова час
  status = 403;
  await sitePace.background(() => sitePace.fetch('https://itch.io/games/g7', {}));
  assert.ok(Math.abs((await pause()) - Date.now() - 2 * 3600 * 1000) < 5000, 'два часа');
});

test('sitePace: стук помнится в базе — перезапуск сервера второго стука в те же 15 минут не даёт; пауза, записанная без времени отказа, считается с её начала', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);');
  t.after(() => db.close());
  const holder = { get: () => db };
  let shift = 0;
  const realNow = Date.now.bind(Date);
  t.mock.method(Date, 'now', () => realNow() + shift);
  const seen = paceFetchMock(t, () => new Response('', { status: 403 }));
  const asked = (url) => sitePace.asked(() => sitePace.fetch(url, {}));
  // Запись старого вида: вторая пауза (два часа), времени отказа и стука в ней нет — отказ был только что
  await db.run("INSERT INTO settings (key, value) VALUES ('site_pace', ?)", [JSON.stringify({ pauses: { itch: { until: Date.now() + 2 * 3600 * 1000, step: 2, status: 403, why: 'refused' } }, days: {} })]);
  sitePace.attach(holder);
  t.after(() => sitePace.attach(null));
  await assert.rejects(() => asked('https://itch.io/games/a1'), (e) => e.why === 'paused');
  assert.strictEqual(seen.length, 0, 'старая запись — не «давняя»: сразу не стучимся');
  shift += 15 * 60 * 1000;
  await asked('https://itch.io/games/b2');
  assert.strictEqual(seen.length, 1, 'через 15 минут — стук');
  await new Promise((r) => setTimeout(r, 2200));   // запись в базу — пачкой
  // «Перезапуск»: память пуста, база та же — стук уже был
  sitePace.reset();
  sitePace.attach(holder);
  await assert.rejects(() => asked('https://itch.io/games/c3'), (e) => e.why === 'paused');
  assert.strictEqual(seen.length, 1);
});

test('sitePace: пауза переживает перезапуск (в базе) и видна в «Службах»', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);');
  t.after(() => db.close());
  const holder = { get: () => db };
  sitePace.attach(holder);
  t.after(() => sitePace.attach(null));
  paceFetchMock(t, () => new Response('', { status: 403 }));
  await sitePace.fetch('https://itch.io/games/a', {});
  await new Promise((r) => setTimeout(r, 2200));   // запись в базу — не сразу, а пачкой
  const saved = JSON.parse((await db.get("SELECT value FROM settings WHERE key = 'site_pace'")).value);
  assert.ok(saved.pauses.itch.until > Date.now() + 3500 * 1000, 'час');
  // «Перезапуск»: память пуста, база та же
  sitePace.reset();
  sitePace.attach(holder);
  await assert.rejects(() => sitePace.fetch('https://itch.io/games/b', {}), (e) => e.why === 'paused');
  assert.ok((await sitePace.status()).find((s) => s.site === 'itch').pausedUntil, 'и в «Службах» видно');
});

test('sitePace: между запросами к сайту — пауза: человеку секунда; запросы к разным сайтам друг друга не ждут', async (t) => {
  sitePace.reset({ fast: false });
  paceFetchMock(t);
  const t0 = Date.now();
  await sitePace.fetch('https://itch.io/a', {});
  await sitePace.fetch('https://example.org/a', {});
  assert.ok(Date.now() - t0 < 400, 'другой сайт — без ожидания');
  await sitePace.fetch('https://itch.io/b', {});
  assert.ok(Date.now() - t0 >= 950, 'тот же сайт — не раньше чем через секунду');
});

test('sitePace: фону — дневной предел на сайт (до него считается), человеку предел не мешает; в «Службах» счётчики', async (t) => {
  paceFetchMock(t, (url) => new Response(url.endsWith('/robots.txt') ? '' : 'ok'));
  const cap = sitePace.SITES.itch.cap;
  await sitePace.background(async () => {
    for (let i = 0; i < cap; i++) await sitePace.fetch(`https://itch.io/g${i}`, {});
    await assert.rejects(() => sitePace.fetch('https://itch.io/over', {}), (e) => e.limited === true && e.why === 'cap');
    await sitePace.fetch('https://example.org/other', {}).catch(() => assert.fail('другой сайт не задет'));
  });
  await sitePace.fetch('https://itch.io/person', {});
  const itch = (await sitePace.status()).find((s) => s.site === 'itch');
  assert.deepStrictEqual([itch.back, itch.today, itch.week], [cap, cap + 1, cap + 1]);
});

test('sitePace: обход списков в «Службах» отдельно (crawl / crawlCap), today считается только против cap фона', async (t) => {
  paceFetchMock(t, (url) => new Response(url.endsWith('/robots.txt') ? '' : 'ok'));
  await sitePace.crawl(async () => { for (let i = 0; i < 3; i++) await sitePace.fetch(`https://itch.io/games/newest?page=${i}`, {}); });
  await sitePace.background(() => sitePace.fetch('https://itch.io/games/x', {}));
  await sitePace.fetch('https://itch.io/games/person', {});
  const row = (await sitePace.status()).find((s) => s.site === 'itch');
  assert.deepStrictEqual([row.crawl, row.crawlCap, row.back, row.today], [3, 300, 1, 2], 'today — фон и человек, без обхода');
  assert.ok(row.today <= row.cap, 'в «Службах» запросов сегодня не больше предела');
  assert.strictEqual(sitePace.crawlSpent('itch'), false);
});

test('sitePace: фон смотрит robots.txt (раз в сутки), человек — нет; запрещённый путь не запрашивается и запоминается для «Служб»', async (t) => {
  const seen = paceFetchMock(t, (url) => new Response(url.endsWith('/robots.txt') ? 'User-agent: *\nDisallow: /search\nAllow: /search/ok\n\nUser-agent: Other\nDisallow: /' : 'page'));
  await sitePace.background(async () => {
    await assert.rejects(() => sitePace.fetch('https://itch.io/search?q=lantern', {}), (e) => e.why === 'robots' && e.limited);
    await sitePace.fetch('https://itch.io/search/ok', {});
    await sitePace.fetch('https://itch.io/games/a1', {});
  });
  assert.deepStrictEqual(seen.map((x) => x.url), ['https://itch.io/robots.txt', 'https://itch.io/search/ok', 'https://itch.io/games/a1'], 'robots.txt — один раз, запрещённый путь не ушёл');
  assert.strictEqual((await sitePace.status()).find((s) => s.site === 'itch').robots, '/search');
  seen.length = 0;
  await sitePace.fetch('https://itch.io/search?q=lantern', {});
  assert.deepStrictEqual(seen.map((x) => x.url), ['https://itch.io/search?q=lantern'], 'человек идёт и туда: это его страница');
  // Разбор: группа «Mimikin» важнее «*», самое длинное правило, «$» и «*»
  const rules = sitePace.parseRobots('User-agent: *\nDisallow: /\n\nUser-agent: Mimikin\nDisallow: /a*b$\nAllow: /a/\nDisallow: /a/x');
  assert.deepStrictEqual([['/a/y', true], ['/a/x', false], ['/zab', true], ['/aXb', false], ['/aXbc', true]].map(([p]) => sitePace.robotsAllows(rules, p)), [true, false, true, false, true]);
});

test('sitePace: отказ сайта продлевает срок следующей попытки поиска данных — не раньше конца паузы сайта', async (t) => {
  assert.strictEqual(sitePace.pausedUntilFor(['itch.io', 'store.steampowered.com']), 0);
  sitePace.refuse('itch', { status: 429 });
  const until = sitePace.pausedUntilFor(['store.steampowered.com', 'itch.io']);
  assert.ok(until > Date.now() + 0.9 * 3600 * 1000, 'itch.io — час');
  assert.strictEqual(sitePace.pausedUntilFor(['www.itch.io']), until, 'с «www.» — тот же сайт');
  assert.strictEqual(sitePace.pausedUntilFor(['vndb.org', 'example.org']), 0, 'адреса не из списка сайтов паузы не знают');
});

test('повторный поиск после отказа сайта: срок следующей попытки — не раньше конца паузы сайта, а не через час', async (t) => {
  const { db, scraper } = await lookupTestDb(t, { id: 'Game', title: 'Some Game' });
  await scraper.applyLookup('Game', { data: null, failed: ['itch.io'] });
  const plain = (await db.get('SELECT meta_status, meta_retry_at FROM games'));
  assert.strictEqual(plain.meta_status, 'error');
  assert.ok(plain.meta_retry_at < Date.now() + 2 * 3600 * 1000, 'без паузы сайта — час');
  // Сайт попросил подождать шесть часов (Retry-After)
  sitePace.refuse('itch', { status: 429, retryAfter: 6 * 3600 * 1000 });
  await db.run("UPDATE games SET meta_attempts = 0");
  await scraper.applyLookup('Game', { data: null, failed: ['itch.io'] });
  assert.ok((await db.get('SELECT meta_retry_at FROM games')).meta_retry_at > Date.now() + 5.5 * 3600 * 1000, 'пауза itch.io — шесть часов');
});

test('кадры магазина: берём до SCREENS_MAX (24), а не шесть', () => {
  const { SCREENS_MAX } = require('../src/utils/screens.js');
  const { parseItchPage } = require('../src/utils/itch.js');
  assert.strictEqual(SCREENS_MAX, 24);
  const shots = Array.from({ length: 30 }, (_, n) => `<a href="https://img.itch.zone/s${n}/original/${n}.png"></a>`).join('');
  const page = parseItchPage(`<h1 class="game_title">G</h1><div class="screenshot_list">${shots}</div>`, 'https://d.itch.io/g');
  assert.strictEqual(page.screens.length, SCREENS_MAX);
});

test('журнал расходов: во всех местах, что платят, $ в счётчик месяца идёт через spend — прямых addCost(\'llm\') не осталось', () => {
  const dir = path.join(API, 'src', 'services');
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.js') && n !== 'translate.js')) {
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter((l) => l.includes("addCost('llm'"))) assert.match(line, /pay[:=]/, `${f}: ${line.trim().slice(0, 90)}`);
  }
});

test('robots.txt сайта без встроенных правил: сбой чтения — «запретов нет» только на час, не на шесть; потом читаем снова', async (t) => {
  sitePace.reset();
  t.after(() => { sitePace.attach(null); sitePace.reset(); });
  const clock = t.mock.timers;
  clock.enable({ apis: ['Date'], now: Date.now() });
  let reply = () => new Response('oops', { status: 503 });
  let asked = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).endsWith('/robots.txt')) { asked++; return reply(); }
    return new Response('ok');
  });
  const back = (url) => sitePace.background(() => sitePace.fetch(url)).then((r) => r.status, (e) => e.why);
  const page = 'https://itch.io/games/tag-puzzle';
  assert.strictEqual(await back(page), 200, 'не прочли — как раньше, пускаем');
  await back(page);
  assert.strictEqual(asked, 1, 'в пределах часа повторно не спрашиваем');
  clock.setTime(Date.now() + 2 * 3600e3);
  reply = () => new Response('User-agent: *\nDisallow: /games/\n');
  assert.strictEqual(await back(page), 'robots', 'через два часа файл прочитан заново и закрыл раздел');
  assert.strictEqual(asked, 2);
});
