import { test, expect, openLibrary, openGame, openTab, expectBlurred } from '../fixtures.js';
import { mockScene } from '../scene.js';

// «Её страница» (WhoPage, вариант «разделы»): шапка — главный кадр (его сцена), числа, «Смотреть подряд», «Дальше с ней»; разделы «Сцены /
// О ней / Где встретить»; галерея и плеер поверх страницы, Escape снимает по одному слою; замок — «Как открыть сцену» у плитки; режим выбора
// главного кадра владельцем; сетка догружается при прокрутке. И то, что связано со страницей во вкладке: «Впервые» у эпизодического,
// золотая точка у лица, раскрыть одного невстреченного, выбранный человек переживает смену вкладки. Ответы сервера подставляем
// (поля «Кто есть кто: сервер» — first, where, ev у строк, /ready, stats, who у моментов — демо-сервер не знает)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const bare = { role: '', manner: '', face: null, pic: null, scenes: 0, found: 0, met: true, party: false, profile: '', start: [], full: [], refs: [], edited: [], gender: 'f', nameFrom: '' };
const key = (i) => `events/0000${i}/S${i}`;
const strip = (ids, f) => ids.map((i) => ({ k: `${key(i)}\n0`, c: `s${i}.png`, f: f(i) }));
const ref = (line, extra = {}) => ({ line, map: 2, ev: 1, place: 'Таверна', event: 'Бармен', ...extra });
const PEOPLE = [
  { ...bare, id: 'a1', ids: ['a1', 'sold1'], name: 'Ивена', src: 'Ivena', lead: 1, group: 'main', scenes: 5, found: 3, cg: 40, cgFound: 12, cast: ['Ivena'], strip: strip([0, 1, 2, 3], (i) => i < 2),
    start: [{ t: 'Ивена приходит в академию.', r: [0] }], full: [{ t: 'Потом она узнаёт правду.', r: [1] }], manner: 'Говорит прямо и коротко.', profile: 'Возраст: 18\nРост: 160',
    refs: [ref(3), ref(9, { place: 'Подвал', event: 'Тайна' })], stats: [{ v: 25, name: 'Trust (Ivena)', label: 'Доверие Ивены' }] },
  { ...bare, id: 'a2', name: 'Бертрам', src: 'Bertram', gender: 'm', group: 'main', scenes: 3, found: 1, cast: ['Bertram'], strip: strip([0, 2, 4], (i) => i < 1) },
  { ...bare, id: 'a3', name: 'Лиза', src: 'Lise', group: 'scenes', scenes: 2, found: 0, cast: ['Lise'], strip: strip([1, 3], () => false) },
  { ...bare, id: 'a7', name: 'Бодо', src: 'Bodo', gender: 'm', group: 'minor' },
  { ...bare, id: 'a6', name: 'Том', src: 'Tom', gender: 'm', group: 'minor', met: false, cast: ['Tom'], scenes: 1, found: 0, strip: strip([4], () => false) },
];
// Сцены Ивены: S0 — две части события, S1 открыта, S2 закрыта (своё событие — «Как открыть»), S3 закрыта (гость альбома — без события)
const ROWS = [
  { k: `${key(0)}\n0`, n: 0, c: 's0.png', f: true, t: 'Ночь в таверне', ev: 'm3e0p0' },
  { k: `${key(0)}\n1`, n: 1, c: 's0b.png', f: true, t: 'Ночь в таверне', ev: 'm3e0p1' },
  { k: `${key(1)}\n0`, n: 0, c: 's1.png', f: true, t: 'Утро', ev: 'm3e1p0' },
  { k: `${key(2)}\n0`, n: 0, c: 's2.png', f: false, t: 'Скрытая сцена', ev: 'm3e2p0' },
  { k: `${key(3)}\n0`, n: 0, c: 's3.png', f: false },
];
const CG = [...ROWS.slice(0, 4).map((r) => ({ f: r.c, k: r.k })), { f: 'x1.png', k: ROWS[2].k }, { f: 'x2.png', k: ROWS[2].k }];
// «Кто в сцене» галереи: в S1 и S2 — Бертрам, в S2 — ещё Лиза и Том
const TABLE = { scenes: { names: [['Ivena', 5], ['Bertram', 2], ['Lise', 2], ['Tom', 1]],
  rows: { [ROWS[0].k]: [0], [ROWS[1].k]: [0], [ROWS[2].k]: [0, 1], [ROWS[3].k]: [0, 1, 2, 3], [ROWS[4].k]: [0, 2] } } };
const WHERE = [{ map: 2, name: 'Таверна', seen: true }, { map: 3, name: 'Подвал', seen: false }, { map: 4, name: 'Крыша', seen: true }];
const FIRST = { map: 2, place: 'Таверна', event: 'Встреча у стойки', seen: true };

async function mockPeople(page, { people = PEOPLE, started = true, scenes = null, ready = null, unlock = null } = {}) {
  const state = { scenes: [], mains: [], ready: 0, unlock: [] };
  await page.route(/\/api\/people\/Starfall_Inn\/face\?/, (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
  await page.route(/\/api\/people\/Starfall_Inn\/ready(\?.*)?$/, (route) => { state.ready++; return route.fulfill({ json: ready ? ready(state.ready) : { ready: {} } }); });
  await page.route(/\/api\/people\/Starfall_Inn\/[as][0-9a-z]+\/scenes(\?.*)?$/, (route) => {
    const pid = route.request().url().match(/Starfall_Inn\/([^/]+)\/scenes/)[1];
    state.scenes.push(pid);
    const body = scenes && scenes(pid);
    return body ? route.fulfill({ json: body }) : route.fulfill({ status: 404, json: { error: 'Нет такого человека' } });
  });
  await page.route(/\/api\/people\/Starfall_Inn\/[as][0-9a-z]+\/main$/, (route) => {
    state.mains.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });
  await page.route(/\/api\/people\/Starfall_Inn(\?.*)?$/, (route) => route.fulfill({ json: { people, places: [], links: [], started, state: 'idle', done: 0, total: 0, engine: null, made: null, stale: false } }));
  await page.route(/\/api\/gallery\/Starfall_Inn\/unlock\?/, (route) => {
    const ev = new URL(route.request().url()).searchParams.get('ev');
    state.unlock.push(ev);
    return route.fulfill({ json: (unlock && unlock(ev)) || { sure: false } });
  });
  return state;
}
const ivenaScenes = (more = {}) => (pid) => (pid === 'a1' ? { rows: ROWS, cg: CG, total: 5, found: 3, where: WHERE, first: FIRST, ...more } : null);
const openWho = async (page, nospoil = '1') => {
  await openLibrary(page);
  await page.evaluate((v) => localStorage.setItem('rpg_scenes_nospoil', v), nospoil);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Кто есть кто');
  return page.locator('.whois');
};
const openAura = async (page) => {
  const panel = await openWho(page);
  await panel.locator('.wh-pick .wh-more').click();
  const dialog = page.getByRole('dialog', { name: 'Ивена: страница' });
  await expect(dialog).toBeVisible();
  return { panel, dialog };
};

test.describe('кто есть кто: её страница', () => {
  test('шапка: главный кадр с подписью, числа под замком, «с кем» считает выбранное; сетка всех сцен — части события одной плиткой, замки на своих местах; «Её сцены» и главный кадр — поверх страницы, Escape снимает по слою', async ({ page }) => {
    await mockPeople(page, { scenes: ivenaScenes() });
    const { urls } = await mockScene(page, { albums: [0, 1, 2, 3].map(key), cast: TABLE, scene: () => ({ files: ['s1.png'], steps: [{ k: 'pic', i: 0 }, { k: 'say', who: 'Ивена', text: 'Доброе утро.' }] }) });
    const { panel, dialog } = await openAura(page);
    // Вкладка: под замком в ряду только найденные, отдельной кнопки «Её страница» нет — вход один, плиткой
    await expect(panel.getByRole('button', { name: 'Её страница', exact: true })).toHaveCount(0);
    // Главный кадр — самая длинная открытая сцена; подпись — кто ещё в ней и сколько в ней кадров
    await expect(dialog.locator('.wh-key img')).toHaveAttribute('src', '/api/gallery/Starfall_Inn/image?f=s1.png');
    await expect(dialog.locator('.wh-keycap > span')).toHaveText('Ещё в сцене: Бертрам, 3 кадра');
    await expect(dialog.locator('.wh-stat')).toHaveText(['5сцен', '3найдено', '12CG найдено']);
    await expect(dialog).not.toContainText('Чаще всего с');
    // Разделы: «Сцены» выбран, ←/→ с клавиатуры
    const secs = dialog.getByRole('tab');
    await expect(secs).toHaveText(['Сцены', 'О ней', 'Где встретить']);
    await expect(secs.first()).toHaveAttribute('aria-selected', 'true');
    await secs.first().focus();
    await page.keyboard.press('ArrowRight');
    await expect(secs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowLeft');
    await expect(secs.first()).toHaveAttribute('aria-selected', 'true');
    // Сетка: части одной сцены — одна плитка с числом; закрытые — замками на своих местах, кадры не просим; названий на картинках нет
    const grid = dialog.locator('.wh-page-grid');
    await expect(grid.locator('.wh-shot')).toHaveCount(4);
    await expect(grid.locator('.wh-parts')).toHaveText('2');
    await expect(grid.locator('.wh-shot.locked')).toHaveCount(2);
    await expect(grid.locator('.wh-shot.locked img')).toHaveCount(0);
    await expect(grid.locator('.wh-shot').first()).toHaveAttribute('data-tip', 'Ночь в таверне');
    // С кем (под замком — по открытым): Бертрам — в открытой S1; Лиза — только в закрытых, чипа нет; числа считают выбранное
    const chips = dialog.locator('.wh-with .chip');
    await expect(chips).toHaveText(['Все5', 'Бертрам1']);
    await chips.nth(1).click();
    await expect(grid.locator('.wh-shot')).toHaveCount(1);
    await expect(grid.locator('.wh-shot.locked')).toHaveCount(0);
    await expect(dialog.locator('.wh-stat')).toHaveText(['1сцена', '1найдено', '3CG найдено']);
    // «Смотреть подряд» с чипом играет только то, что в сетке: первая сцена — S1 с Бертрамом (без чипа была бы S0), чип и числа остаются
    await dialog.getByRole('button', { name: 'Смотреть подряд' }).click();
    await expect(page.locator('.scene')).toBeVisible();
    expect(urls.at(-1).searchParams.get('key')).toBe(key(1));
    await page.keyboard.press('Escape');
    await expect(page.locator('.scene')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery')).toHaveCount(0);
    await expect(chips.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.locator('.wh-stat')).toHaveText(['1сцена', '1найдено', '3CG найдено']);
    await chips.first().click();
    await expect(grid.locator('.wh-shot')).toHaveCount(4);
    // Без чипа «Смотреть подряд» начинает с первой открытой сцены её списка
    await dialog.getByRole('button', { name: 'Смотреть подряд' }).click();
    await expect(page.locator('.scene')).toBeVisible();
    expect(urls.at(-1).searchParams.get('key')).toBe(key(0));
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery')).toHaveCount(0);
    // «Её сцены» — галерея поверх страницы, страница под ней на месте; Escape закрывает галерею, потом страницу
    await dialog.getByRole('button', { name: 'Её сцены' }).click();
    const gallery = page.locator('.gallery');
    await expect(gallery).toBeVisible();
    await expect(dialog).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(gallery).toHaveCount(0);
    await expect(dialog).toBeVisible();
    // Главный кадр — его сцена в плеере поверх страницы
    await dialog.locator('.wh-key').click();
    await expect(page.locator('.scene')).toBeVisible();
    await expect(page.locator('.scene-text')).toHaveText('Доброе утро.');
    await page.keyboard.press('Escape');
    await expect(page.locator('.scene')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(gallery).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.modal-content')).toBeVisible();
  });

  test('подпись главного кадра: кто ещё в сцене — под замком только встреченные (невстреченный не назван и в найденной сцене); без замка — все', async ({ page }) => {
    await mockPeople(page, { scenes: ivenaScenes() });
    // В главной сцене S1 с Ивеной — Бертрам и ещё не встреченный Том
    const cast = { scenes: { ...TABLE.scenes, rows: { ...TABLE.scenes.rows, [ROWS[2].k]: [0, 1, 3] } } };
    await mockScene(page, { albums: [0, 1, 2, 3].map(key), cast, scene: () => ({ files: ['s1.png'], steps: [{ k: 'pic', i: 0 }] }) });
    const { panel, dialog } = await openAura(page);
    const cap = dialog.locator('.wh-keycap > span');
    await expect(cap).toHaveText('Ещё в сцене: Бертрам, 3 кадра');
    await expect(dialog).not.toContainText('Том');
    await page.keyboard.press('Escape');
    await page.locator('.tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' }).uncheck();
    await panel.locator('.wh-pick .wh-more').click();
    await expect(cap).toHaveText('Ещё в сцене: Бертрам и Том, 3 кадра');
  });

  test('«Дальше с ней» и плитка с замком — один лист «Как открыть сцену» с тем же событием; под замком место, где не был, не названо; выполнено — «Можно открыть сейчас»; гость альбома — галерея', async ({ page }) => {
    const cond = { now: 45 };
    const state = await mockPeople(page, { scenes: ivenaScenes(), unlock: (ev) => (ev === 'm3e2p0'
      ? { sure: true, at: { map: 'Подвал', event: 'Скрытая сцена', how: 'talk', id: 3, seen: false }, need: [{ kind: 'var', name: 'Доверие', want: 50, now: cond.now, where: [] }] } : null) });
    await mockScene(page, { albums: [0, 1, 2, 3].map(key), cast: TABLE, scene: () => ({ files: ['s1.png'], steps: [{ k: 'pic', i: 0 }] }) });
    const { panel, dialog } = await openAura(page);
    const next = dialog.locator('.wh-next');
    await expect(next).toHaveText('Дальше с ней«Доверие» от 50, у вас 45');
    await expect(next).not.toContainText('Подвал');
    await expect(next).not.toContainText('Скрытая сцена');
    await next.click();
    const hint = page.locator('.unlock-hint');
    await expect(hint).toBeVisible();
    expect(state.unlock.every((ev) => ev === 'm3e2p0')).toBe(true);
    await page.keyboard.press('Escape');
    await expect(hint).toHaveCount(0);
    await expect(dialog).toBeVisible();
    // Плитка с замком — тот же лист у плитки, а не галерея
    const locked = dialog.locator('.wh-page-grid .wh-shot.locked');
    await locked.first().click();
    await expect(hint).toBeVisible();
    await expect(page.locator('.gallery')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(hint).toHaveCount(0);
    // Сцена-гость альбома (своего события нет) — галерея, как раньше
    await locked.nth(1).click();
    await expect(page.locator('.gallery')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    // Без замка место названо; условие выполнено — строка начинается с «Можно открыть сейчас»
    cond.now = 55;
    await page.locator('.tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' }).uncheck();
    await panel.locator('.wh-pick .wh-more').click();
    await expect(next).toHaveText('Дальше с нейМожно открыть сейчас: Подвал');
  });

  test('«О ней»: с начала, «Дальше» по увиденному, «Как говорит» — только когда видна строка «Дальше», «Из игры» строками; «Числа персонажа» из сейва не нажимаются, а «Моя игра» их не повторяет; «Ваши моменты с ней» — только её, касание — игра с момента', async ({ page }) => {
    await page.route(/\/api\/games(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const res = await route.fetch();
      const games = await res.json();
      const g = games.find((x) => x.id === 'Starfall_Inn');
      g.progress = { ...(g.progress || {}), savedAt: Date.parse('2026-11-21T12:00:00Z'), stats: [{ id: 25, name: 'Trust (Ivena)', value: 45, first: 38 }, { id: 30, name: 'Gold', value: 12, first: 2 }] };
      return route.fulfill({ response: res, json: games });
    });
    await page.route(/\/api\/marks\/Starfall_Inn$/, (route) => route.fulfill({ json: [
      { id: 'm1', kind: 'mark', who: 'a1', label: 'У окна', at: 5, thumb: true },
      { id: 'm2', kind: 'mark', whoSrc: 'Ivena', at: 4, thumb: true },
      { id: 'm3', kind: 'mark', who: 'a2', at: 3, thumb: true },
      { id: 'm4', kind: 'auto', who: 'a1', at: 6 },
      { id: 'm5', kind: 'mark', who: 'sold1', at: 2, thumb: true },
      { id: 'm6', kind: 'mark', at: 1, thumb: true },
    ] }));
    await page.route(/\/api\/marks\/Starfall_Inn\/m\d\/thumb$/, (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
    await mockPeople(page, { scenes: ivenaScenes() });
    const { panel, dialog } = await openAura(page);
    // «Моя игра» — только общие числа
    await expect(page.locator('.modal-mine')).toContainText('Gold');
    await expect(page.locator('.modal-mine')).not.toContainText('Trust');
    await dialog.getByRole('tab', { name: 'О ней' }).click();
    const about = dialog.locator('.wh-about');
    await expect(about.locator('h5')).toHaveText(['С начала', 'Из игры']);
    await expect(about).toContainText('Ивена приходит в академию.');
    await expect(about).not.toContainText('Потом она узнаёт правду.');
    await expect(about.locator('.whois-edited')).toHaveText(['Ещё 1 строка откроется по ходу игры']);
    await expect(about).not.toContainText('Говорит прямо');
    // «Из игры»: профиль игры — строками, как в игре
    await expect(about.locator('.wh-game').last()).toHaveCSS('white-space', 'pre-line');
    await expect(about.locator('.wh-game')).toHaveText(['Возраст: 18 Рост: 160']);
    // Числа персонажа: значение и изменение из сейва, подпись — из чит-меню; не кнопки
    const nums = dialog.locator('.wh-nums');
    await expect(nums.locator('.wh-num')).toHaveText(['45+7Доверие Ивены']);
    await expect(nums.locator('button')).toHaveCount(0);
    await expect(dialog.locator('.wh-nums-note')).toHaveText('Из сейва 21 ноября. Изменить можно в игре, в чит-меню.');
    // Моменты: её (по ключу, прежнему ключу и написанию), без перемотки, чужих и моментов без говорящего
    const moms = dialog.locator('.wh-mom');
    await expect(moms).toHaveCount(3);
    await expect(dialog.locator('.wh-moms img').first()).toHaveAttribute('src', '/api/marks/Starfall_Inn/m1/thumb');
    // Без замка «Дальше» видно целиком — и «Как говорит» вместе с ним
    await page.keyboard.press('Escape');
    await page.locator('.tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' }).uncheck();
    await panel.locator('.wh-pick .wh-more').click();
    await dialog.getByRole('tab', { name: 'О ней' }).click();
    await expect(about.locator('h5')).toHaveText(['С начала', 'Дальше по сюжету', 'Как говорит', 'Из игры']);
    await expect(about).toContainText('Говорит прямо и коротко.');
    // Момент — игра с этого момента
    await moms.first().click();
    await expect(page.locator('.game-frame iframe')).toHaveAttribute('src', /[?&]mark=m1(&|$)/, { timeout: 15_000 });
  });

  test('«Где встретить»: под замком только места, где был, дальше полоса без названий; «впервые» у первого места. Эпизодический без сцен — «Впервые» и первая реплика во вкладке, «Смотреть с этой реплики»', async ({ page }) => {
    const KEY = 'events/00009/Shelf';
    await mockPeople(page, { scenes: (pid) => (pid === 'a7' ? { rows: [], total: 0, found: 0, first: { map: 5, place: 'Книжная лавка', event: 'Разговор у полки', seen: true,
      line: { who: 'Bodo', text: 'Книги — сила.' }, scene: { key: KEY, n: 0, line: 'm5e1:2' } } } : ivenaScenes()(pid)) });
    const { urls } = await mockScene(page, { albums: [key(0), key(1), KEY], scene: () => ({ files: ['s1.png'], steps: [{ k: 'pic', i: 0 }, { k: 'say', who: 'Bodo', text: 'Книги — сила.' }] }) });
    const { panel, dialog } = await openAura(page);
    await dialog.getByRole('tab', { name: 'Где встретить' }).click();
    const route = dialog.locator('.wh-route li');
    await expect(route).toHaveCount(2);
    await expect(route.first()).toContainText('Таверна');
    await expect(route.first().locator('small')).toHaveText('впервые: Встреча у стойки');
    await expect(route.nth(1)).toContainText('Крыша');
    await expect(dialog).not.toContainText('Подвал');
    await expect(dialog.getByRole('img', { name: 'Дальше — места, где вы ещё не были' })).toBeVisible();
    await expect(dialog.locator('.wh-route li.seen')).toHaveCount(2);
    await dialog.getByRole('button', { name: 'Закрыть' }).click();
    // Бодо: сцен нет — страницы нет, у него во вкладке «Впервые» и первая реплика
    await panel.locator('.wh-rail .wh-face', { hasText: 'Бодо' }).click();
    const pick = panel.locator('.wh-pick');
    await expect(pick.locator('.wh-more')).toHaveCount(0);
    await expect(pick.locator('.wh-first-at')).toHaveText('Впервые: Книжная лавка, Разговор у полки');
    await expect(pick.locator('.wh-first-line q')).toHaveText('Книги — сила.');
    await pick.getByRole('button', { name: 'Смотреть с этой реплики' }).click();
    await expect(page.locator('.scene-text')).toHaveText('Книги — сила.');
    expect(urls.at(-1).searchParams.get('key')).toBe(KEY);
    await page.keyboard.press('Escape');
    await expect(page.locator('.scene')).toHaveCount(0);
  });

  test('владелец меняет главный кадр режимом выбора: на плитках ничего не лежит, нажатие плитки делает её главной, «Вернуть по умолчанию», Escape выходит из режима, а не со страницы', async ({ page }) => {
    const state = await mockPeople(page, { scenes: ivenaScenes() });
    await mockScene(page, { albums: [0, 1, 2, 3].map(key), cast: TABLE, scene: () => ({ files: ['s1.png'], steps: [{ k: 'pic', i: 0 }] }) });
    const { dialog } = await openAura(page);
    const grid = dialog.locator('.wh-page-grid');
    // Значков на картинках нет ни у кого, ни на главном кадре
    await expect(grid.locator('.wh-cell button:not(.wh-shot)')).toHaveCount(0);
    await expect(dialog.locator('.wh-key button')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Сменить кадр' }).click();
    await expect(dialog.locator('.wh-pickbar')).toContainText('Нажмите на кадр — он станет главным');
    // Галерея поверх режима выбора: Escape закрывает её, режим под ней остаётся
    await dialog.getByRole('button', { name: 'Её сцены' }).click();
    await expect(page.locator('.gallery')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery')).toHaveCount(0);
    await expect(dialog.locator('.wh-pickbar')).toBeVisible();
    // Выбрать можно открытые плитки с кадром; нынешний главный — в золотой рамке
    await expect(grid.locator('.wh-shot.pick')).toHaveCount(2);
    await expect(grid.locator('.wh-shot.pick.main')).toHaveCount(1);
    await expect(dialog.getByRole('button', { name: 'Вернуть по умолчанию' })).toHaveCount(0);
    await grid.locator('.wh-shot').first().click();
    await expect(dialog.locator('.wh-key img')).toHaveAttribute('src', '/api/gallery/Starfall_Inn/image?f=s0.png');
    expect(state.mains).toEqual([{ lang: 'ru', f: 's0.png', k: ROWS[0].k }]);
    await expect(page.locator('.gallery')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Вернуть по умолчанию' }).click();
    await expect.poll(() => state.mains.length).toBe(2);
    expect(state.mains.at(-1)).toEqual({ lang: 'ru', f: null });
    await expect(dialog.locator('.wh-key img')).toHaveAttribute('src', '/api/gallery/Starfall_Inn/image?f=s1.png');
    // Escape в режиме — только выход из режима
    await page.keyboard.press('Escape');
    await expect(dialog.locator('.wh-pickbar')).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  test('сетка всех сцен без «ещё N»: 139 сцен рисуются порциями и догружаются при прокрутке', async ({ page }) => {
    const rows = Array.from({ length: 139 }, (_, i) => ({ k: `events/${String(i).padStart(5, '0')}/S\n0`, n: 0, c: `s${i}.png`, f: true }));
    await page.route(/\/api\/gallery\/Starfall_Inn\/(thumb|image)\?/, (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
    await mockPeople(page, { scenes: (pid) => (pid === 'a1' ? { rows, cg: [], total: 139, found: 139 } : null) });
    const { dialog } = await openAura(page);
    const cells = dialog.locator('.wh-page-grid .wh-cell');
    // Сначала — порция (24 и, может быть, следующая, если край близко), а не все 139
    await expect(cells.first()).toBeVisible();
    await page.waitForTimeout(500);
    expect(await cells.count()).toBeLessThan(139);
    expect((await cells.count()) % 24).toBe(0);
    await expect(dialog.locator('.wh-more')).toHaveCount(0);
    const scroller = dialog.locator('.wh-page-scroll');
    await expect.poll(async () => {
      await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight));
      return cells.count();
    }, { timeout: 15_000 }).toBe(139);
  });

  test('золотая точка у лица — сцену с ним можно открыть сейчас: разбор ещё строится — окно спрашивает снова; только у встреченных', async ({ page }) => {
    const state = await mockPeople(page, { ready: (n) => (n === 1 ? { pending: true } : { ready: { a2: 'm3e1p0', a6: 'm3e4p0' } }) });
    const panel = await openWho(page);
    const dot = panel.locator('.wh-rail .wh-face[data-id="a2"] .wh-dot');
    await expect(dot).toBeVisible({ timeout: 8000 });
    await expect(dot).toHaveAttribute('aria-label', 'Сцену с ним можно открыть сейчас');
    await expect(panel.locator('.wh-rail .wh-dot')).toHaveCount(1);
    expect(state.ready).toBe(2);
  });

  test('«Ещё не встретили» раскрывает силуэты; один можно показать по вопросу — лицо и имя видны, сцены и «Дальше» под замком, после перезагрузки тоже, общий переключатель не тронут', async ({ page }) => {
    // У Тома одна ненайденная сцена со своим событием, и её условие разбор знает: «Дальше с ним» у раскрытого всё равно не показываем
    const tom = { rows: [{ k: `${key(4)}\n0`, n: 0, c: 's4.png', f: false, ev: 'm3e4p0' }], cg: [], total: 1, found: 0 };
    const state = await mockPeople(page, { scenes: (pid) => (pid === 'a6' ? tom : null),
      unlock: (ev) => (ev === 'm3e4p0' ? { sure: true, at: { map: 'Подвал', seen: false }, need: [{ kind: 'var', name: 'Доверие', want: 50, now: 10, where: [] }] } : null) });
    await mockScene(page, { albums: [0, 1, 2, 3, 4].map(key), cast: TABLE, scene: () => ({ files: ['s1.png'], steps: [{ k: 'pic', i: 0 }] }) });
    const panel = await openWho(page);
    await expect(panel.locator('.wh-rail .wh-face', { hasText: 'Том' })).toHaveCount(0);
    await panel.getByRole('button', { name: 'Ещё не встретили: 1' }).click();
    const ghost = panel.getByRole('button', { name: 'Невстреченный человек 1' });
    await ghost.click();
    const ask = panel.locator('.wh-ask');
    await expect(ask).toContainText('Это спойлер. Показать этого человека?');
    await ask.getByRole('button', { name: 'Не надо' }).click();
    await expect(ask).toHaveCount(0);
    await ghost.click();
    await ask.getByRole('button', { name: 'Показать' }).click();
    // Том — в полосе и выбран; его сцены под замком: кадров нет
    await expect(panel.locator('.wh-rail .wh-face', { hasText: 'Том' })).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.locator('.wh-pick .whois-name')).toHaveText('Том');
    await expect(panel.locator('.wh-pick .wh-row .wh-shot')).toHaveCount(0);
    await expect(panel.locator('.whois-unmet')).toHaveCount(0);
    await expect(page.locator('.tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' })).toBeChecked();
    expect(await page.evaluate(() => [localStorage.getItem('rpg_whois_shown:Starfall_Inn'), localStorage.getItem('rpg_scenes_nospoil')])).toEqual(['["a6"]', '1']);
    // Его страница: сцена под замком, строки «Дальше с ним» нет, и разбор о ней не спрашивали
    await panel.locator('.wh-pick .wh-more').click();
    const dialog = page.getByRole('dialog', { name: 'Том: страница' });
    await expect(dialog.locator('.wh-page-grid .wh-shot.locked')).toHaveCount(1);
    await page.waitForTimeout(500);
    await expect(dialog.locator('.wh-next')).toHaveCount(0);
    expect(state.unlock).not.toContain('m3e4p0');
    // Плитка с замком у него — галерея, а не «Как открыть сцену»: условия там такой же спойлер, как «Дальше»
    await dialog.locator('.wh-page-grid .wh-shot.locked').click();
    await expect(page.locator('.gallery')).toBeVisible();
    await expect(page.locator('.unlock-hint')).toHaveCount(0);
    expect(state.unlock).not.toContain('m3e4p0');
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await page.reload();
    await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Кто есть кто');
    await expect(page.locator('.whois .wh-rail .wh-face', { hasText: 'Том' })).toHaveCount(1);
  });

  test('портрет в рост — и у человека без листа лиц, у правого края шапки вместо маленького лица; под замком «спойлерный» портрет не показан', async ({ page }) => {
    const TALL = 'e'.repeat(20);
    const people = PEOPLE.map((p) => (p.id === 'a1' ? { ...p, face: null, tall: { u: TALL, spoil: 1 } } : p));
    await page.route(/\/api\/people\/Starfall_Inn\/pic\/[0-9a-f]+$/, (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
    await mockPeople(page, { people, scenes: ivenaScenes() });
    const { panel, dialog } = await openAura(page);
    await expect(dialog.locator('.wh-tall')).toHaveCount(0);
    await expect(dialog.locator('.wh-idline .whois-face')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.locator('.tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' }).uncheck();
    await panel.locator('.wh-pick .wh-more').click();
    await expect(dialog.locator('.wh-tall img')).toHaveAttribute('src', `/api/people/Starfall_Inn/pic/${TALL}`);
    await expect(dialog.locator('.wh-idline .whois-face')).toHaveCount(0);
    // H размывает и его
    await page.keyboard.press('h');
    await expectBlurred(dialog.locator('.wh-tall img'));
    await page.keyboard.press('h');
  });

  test('выбранный человек и открытая страница хранятся окном игры: смена вкладки их не сбрасывает', async ({ page }) => {
    await mockPeople(page, { scenes: ivenaScenes() });
    const panel = await openWho(page);
    await panel.locator('.wh-rail .wh-face', { hasText: 'Бертрам' }).click();
    await openTab(page, 'Обзор');
    await openTab(page, 'Кто есть кто');
    await expect(panel.locator('.wh-pick .whois-name')).toHaveText('Бертрам');
    await expect(panel.locator('.wh-rail .wh-face', { hasText: 'Бертрам' })).toHaveAttribute('aria-pressed', 'true');
  });
});
