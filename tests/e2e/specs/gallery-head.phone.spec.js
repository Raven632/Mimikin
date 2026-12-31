import { test, expect, openLibrary, openGame, settled, released } from '../fixtures.js';
import { mockScene, touch } from '../scene.js';

// Шапка галереи игры на телефоне — одна липкая строка. У «Сцен» всё, кроме разделов, лупы и «Фильтров»,
// лежит в листе: раньше шапка занимала 60 % экрана. Игру, теги, цены и «Путь» подставляем
const WHO = ['Анна', 'Борис', 'Вера'];
const NAMES = ['Разговор на крыше', 'Ливень в подвале', 'Письмо у окна'];
const say = (text) => ({ k: 'say', who: '', text });
const ALBUMS = [
  ...Array.from({ length: 24 }, (_, i) => ({ key: `events/${10001 + i}/Scene ${i + 1}`, album: { ev: `m${i + 1}e5p0`, files: [`s${i}.png`], cover: `s${i}.png`, sum: { l: 5, p: 1, w: [WHO[i % 3]] } } })),
  ...Array.from({ length: 3 }, (_, i) => ({ key: `dialogue/0000${i}/Talk`, album: { kind: 'dialogue', files: [], cover: 's0.png', sum: { l: 5, p: 0, f: 'Привет', w: ['Анна'] } } })),
  { key: 'img/pictures/loose', album: { script: false, files: ['p0.png', 'p1.png'], cover: 'p0.png' } },
];
const rowsOf = Object.fromEntries(ALBUMS.slice(0, 24).map((a, i) => [`${a.key}\n0`, [i % 3]]));
const TITLES = Object.fromEntries(ALBUMS.slice(0, 3).map((a, i) => [`${a.key}\n0`, { t: NAMES[i], g: 'О чём она' }]));

// seen — сколько сцен встречено в игре; todo — сколько сцен без названия (есть — на кнопке «Назвать сцены» цена)
async function mock(page, { seen = 2, todo = 0 } = {}) {
  await mockScene(page, { albums: ALBUMS, scene: () => ({ files: ['s0.png'], steps: [{ k: 'pic', i: 0 }, say('one'), say('two')] }),
    cast: { scenes: { names: WHO.map((x, i) => [x, i === 2 ? 9 : 8]), rows: rowsOf, w: Object.fromEntries(Object.entries(rowsOf).map(([k, [i]]) => [k, [WHO[i]]])) } } });
  const at = (rest) => new RegExp(`/api/gallery/Starfall_Inn/${rest}`);
  const posts = [];
  await page.route(at('titles/estimate'), (route) => route.fulfill({ json: { todo, usd: [0.004, 0.008], sec: 3, engine: 'llm' } }));
  await page.route(at('titles(\\?.*)?$'), (route) => {
    if (route.request().method() === 'POST') posts.push(1);
    return route.fulfill({ json: { state: 'idle', done: 0, total: 0, rows: TITLES } });
  });
  await page.route(at('tags$'), (route) => route.fulfill({ json: { files: ['s0.png', 's1.png'], tags: [{ tag: 'rain', f: [0, 1] }, { tag: 'night', f: [0] }], hidden: [] } }));
  await page.route(at('sounds$'), (route) => route.fulfill({ json: { count: 1, albums: [{ key: 'audio/bgm', section: 'music', files: ['audio/bgm/Sea.ogg'] }] } }));
  await page.route(/\/api\/journal\/Starfall_Inn(?:\?seen=1)?$/, (route) => route.fulfill({ json: Array.from({ length: seen }, (_, i) => ({ id: `a${i}`, at: i + 1, kind: 'scene', label: 'x', key: `${i + 1}:5:40` })) }));
  return posts;
}
async function open(page, n = 3) {
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await page.locator('.act-gallery').tap();
  await expect(page.locator('.gallery-source')).toHaveCount(n, { timeout: 20_000 });
}
const scenes = async (page) => { await page.locator('.gallery-source').nth(1).tap(); await expect(page.locator('.scene-tile').first()).toBeVisible(); };
const filters = (page) => page.locator('.gallery-row .row-filters');
const sheetOf = (page) => page.locator('.find-fsheet');
const openSheet = async (page) => { await filters(page).tap(); await settled(sheetOf(page)); return sheetOf(page); };
const top = (loc) => loc.first().evaluate((e) => e.getBoundingClientRect().top);

test.describe('телефон: шапка галереи одной строкой', () => {
  test('«Сцены»: шапка — не больше 12 % экрана и остаётся при прокрутке; × закрывает; открытый раздел возвращает наверх', async ({ page }) => {
    await mock(page);
    await open(page);
    await scenes(page);
    const h = page.viewportSize().height;
    expect(h).toBe(664);
    // До первой плитки — вместе с отступом
    expect(await top(page.locator('.scene-tile'))).toBeLessThanOrEqual(h * 0.12);
    // Под сценой со своим названием — только оно: от имён рядом с ним оставались обрывки («Капит…»); кто в сцене — в листе «Фильтры»
    const cell = page.locator('.scene-cell');
    await expect(cell.first().locator('.gallery-name')).toBeVisible();
    await expect(cell.first().locator('.tile-sub')).toBeHidden();
    // У «Scene 5» своего названия нет, отличает её только имя: оно видно и целиком
    const who = cell.nth(4).locator('.tile-sub');
    await expect(who).toHaveText('Борис');
    await expect(who).toBeVisible();
    expect(await who.evaluate((e) => e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().right <= e.closest('.scene-cell').getBoundingClientRect().right)).toBe(true);
    const gallery = page.locator('.gallery');
    const row = page.locator('.gallery-row');
    // Значки и × — от 44 точек
    for (const b of await row.locator('.row-ic, .gallery-close').all()) { const r = await b.boundingBox(); expect(r.width).toBeGreaterThanOrEqual(44); expect(r.height).toBeGreaterThanOrEqual(44); }
    await gallery.evaluate((el) => { el.scrollTop = 900; });
    await expect.poll(() => row.evaluate((e) => Math.round(e.getBoundingClientRect().top))).toBe(0);
    expect((await row.boundingBox()).height).toBeLessThanOrEqual(h * 0.12);
    await expect(filters(page)).toBeInViewport({ ratio: 1 });
    await page.locator('.gallery-source.active').tap();
    await expect.poll(() => gallery.evaluate((el) => el.scrollTop)).toBe(0);
    await row.locator('.gallery-close').tap();
    await expect(gallery).toHaveCount(0);
  });

  test('лист «Фильтры»: диалоги, имя, «Без спойлеров», «?» и сброс; число отборов — на кнопке', async ({ page }) => {
    await mock(page);
    await open(page);
    await scenes(page);
    const tiles = page.locator('.scene-tile');
    await expect(filters(page)).toHaveAccessibleName('Фильтры');
    const sheet = await openSheet(page);
    await expect(sheet.locator('h3')).toContainText('Starfall Inn');
    // Имя: первыми — у кого сцен больше; выбрали посреди списка — найденное с начала
    await expect(sheet.locator('.gallery-cast .chip:not(.cast-more)')).toHaveText([/^Все/, /^Вера/, /^Анна/, /^Борис/]);
    await page.locator('.gallery').evaluate((el) => { el.scrollTop = 900; });
    await sheet.locator('.gallery-cast .chip', { hasText: 'Борис' }).tap();
    await expect(tiles).toHaveCount(8);
    await expect(page.locator('.scene-cell .gallery-name').first()).toContainText('Ливень в подвале');
    await expect.poll(() => page.locator('.gallery').evaluate((el) => el.scrollTop)).toBe(0);
    await expect(filters(page)).toHaveAccessibleName('Фильтры: 1');
    await expect(sheet.locator('.find-fshow')).toHaveText('Показать 8 сцен');
    // «Без спойлеров» рядом с «Найдено в игре»
    const spoil = sheet.getByRole('switch', { name: 'Без спойлеров' });
    await expect(sheet.locator('.find-fsub')).toHaveText('Найдено в игре: 2 из 24');
    await sheet.locator('.find-fmine').tap();
    await expect(spoil).toBeChecked();
    await expect(page.locator('.scene-tile.veiled').first()).toBeAttached();
    await sheet.locator('.find-fmine').tap();
    await expect(page.locator('.scene-tile.veiled')).toHaveCount(0);
    // Пояснение раздела
    await expect(sheet.locator('.gallery-hint')).toHaveCount(0);
    await sheet.locator('.help-mark').tap();
    await expect(sheet.locator('.gallery-hint')).toBeVisible();
    // Сброс: имя снято
    await sheet.getByRole('button', { name: 'Сбросить' }).tap();
    await expect(filters(page)).toHaveAccessibleName('Фильтры');
    await expect(sheet.locator('.find-fshow')).toHaveText('Показать 24 сцены');
    // Диалоги — тоже отбор
    await sheet.getByRole('tab', { name: /Диалоги/ }).tap();
    await expect(filters(page)).toHaveAccessibleName('Фильтры: 1');
    await sheet.locator('.find-fshow').tap();
    await expect(sheet).toHaveCount(0);
    await expect(tiles).toHaveCount(3);
  });

  test('лист «Фильтры»: «Смотреть подряд», «Случайная» и «Теги» срабатывают и лист закрывают', async ({ page }) => {
    await mock(page);
    await open(page);
    await scenes(page);
    for (const name of ['Смотреть подряд', 'Случайная']) {
      const sheet = await openSheet(page);
      await sheet.getByRole('button', { name, exact: true }).tap();
      await expect(page.locator('.scene')).toBeVisible();
      await expect(sheet).toHaveCount(0);
      await page.goBack();
      await expect(page.locator('.scene')).toHaveCount(0);
      await expect(filters(page)).toBeVisible();
    }
    const sheet = await openSheet(page);
    await sheet.locator('.tag-tool').tap();
    await expect(sheet).toHaveCount(0);
    const panel = page.locator('.tag-panel');
    await settled(panel);
    // Панель целиком на экране, хотя кнопка «Теги» закрылась вместе с листом
    const box = await panel.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize().width);
    await panel.locator('.tag-row-main').first().tap();
    await panel.locator('.tag-apply').tap();
    await expect(panel).toHaveCount(0);
    await expect(filters(page)).toHaveAccessibleName('Фильтры: 1');
    await expect(page.locator('.scene-tile')).toHaveCount(2);
  });

  test('лист «Фильтры»: игра не начата — «Скрывать ненайденные» закрывает сцены; «Назвать сцены» — цена на кнопке и в вопросе, без согласия ничего не уходит', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('rpg_scenes_nospoil', '1'));
    const posts = await mock(page, { seen: 0, todo: 21 });
    await open(page);
    await scenes(page);
    const sheet = await openSheet(page);
    await expect(sheet.locator('.gallery-offer')).toContainText('не начинали');
    await sheet.getByRole('button', { name: 'Скрывать ненайденные' }).tap();
    await expect(page.locator('.scene-tile.veiled').first()).toBeAttached();
    await expect(sheet.locator('.gallery-offer')).toHaveCount(0);
    await expect(sheet.getByRole('switch', { name: 'Без спойлеров' })).toBeChecked();
    const go = sheet.locator('.titles-go');
    await expect(go).toHaveText('Назвать сцены — около 0,4–0,8 ¢');
    await go.tap();
    const ask = page.getByRole('alertdialog');
    await expect(ask.locator('.confirm-ok .confirm-note')).toHaveText('0,4–0,8 ¢');
    await settled(ask);
    await ask.getByRole('button', { name: 'Отмена' }).tap();
    await expect(ask).toHaveCount(0);
    // Лист остался: ход и отказ видны в нём
    await expect(sheet).toBeVisible();
    expect(posts).toEqual([]);
  });

  test('лист «Фильтры»: у выбранного имени — «Её страница», ведёт в «Кто есть кто»', async ({ page }) => {
    await mock(page);
    const person = { role: '', manner: '', face: null, party: false, profile: '', start: [], full: [], refs: [], edited: [], found: 0 };
    await page.route(/\/api\/people\/Starfall_Inn(\?.*)?$/, (route) => route.fulfill({ json: {
      people: [{ ...person, id: 'a1', name: 'Анна', src: 'Анна', gender: 'f', met: true, scenes: 8, cast: ['Анна'] }, { ...person, id: 'a2', name: 'Борис', src: 'Борис', gender: 'm', met: true, scenes: 8, cast: ['Борис'] }],
      places: [], links: [], state: 'idle', done: 0, total: 0, engine: null, made: null, stale: false } }));
    await open(page);
    await scenes(page);
    const sheet = await openSheet(page);
    await sheet.locator('.gallery-cast .chip', { hasText: 'Анна' }).tap();
    await sheet.getByRole('button', { name: 'Её страница' }).tap();
    await expect(page.locator('.gallery')).toHaveCount(0);
    await expect(sheet).toHaveCount(0);
    await expect(page.locator('.modal-content .modal-tab', { hasText: 'Кто есть кто' })).toHaveAttribute('aria-selected', 'true');
  });

  test('поиск: поле на месте разделов, «Отмена» возвращает их и стирает запрос; «назад» — сначала поиск', async ({ page }) => {
    await mock(page);
    await open(page);
    await scenes(page);
    const tiles = page.locator('.scene-tile');
    const row = page.locator('.gallery-row');
    const before = (await row.boundingBox()).height;
    const input = row.locator('input');
    await row.getByRole('button', { name: 'Найти сцену: название, о чём, кто' }).tap();
    // Фокус — в том же нажатии: иначе iPhone не откроет клавиатуру. Меньше 16 точек — он ещё и увеличит страницу
    await expect(input).toBeFocused();
    expect(await input.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16);
    await expect(row.locator('.gallery-sources')).toBeHidden();
    expect((await row.boundingBox()).height).toBe(before);
    // Подсказка поля помещается целиком
    expect(await input.evaluate((e) => { const c = document.createElement('canvas').getContext('2d'); const s = getComputedStyle(e); c.font = s.font; return c.measureText(e.placeholder).width <= e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight); })).toBe(true);
    await input.fill('ливень');
    await expect(tiles).toHaveCount(1);
    // Клавиатура съела пол-экрана (Android сжимает окно): строка на месте, находка видна
    await page.setViewportSize({ width: 390, height: 330 });
    await expect(input).toBeInViewport({ ratio: 1 });
    await expect(tiles.first()).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 390, height: 664 });
    await row.getByRole('button', { name: 'Отмена' }).tap();
    await expect(input).toHaveCount(0);
    await expect(row.locator('.gallery-sources')).toBeVisible();
    await expect(tiles).toHaveCount(24);
    // «Назад»: поиск, лист, галерея — по одному
    await row.locator('.row-ic').first().tap();
    await input.fill('ливень');
    const sheet = await openSheet(page);
    await page.goBack();
    await expect(sheet).toHaveCount(0);
    await expect(input).toHaveValue('ливень');
    await page.goBack();
    await expect(input).toHaveCount(0);
    await expect(tiles).toHaveCount(24);
    await expect(page.locator('.gallery')).toBeVisible();
    await page.goBack();
    await expect(page.locator('.gallery')).toHaveCount(0);
  });

  // Вкладку сменили в листе, открытом поверх поиска: поиск своё место в истории отдаёт, а «назад» — по-прежнему по одному
  test('поиск, лист, «Диалоги»: «назад» закрывает лист, следующее — галерею', async ({ page }) => {
    await mock(page);
    await open(page);
    await scenes(page);
    await page.locator('.gallery-row .row-ic').first().tap();
    await page.locator('.gallery-row input').fill('ливень');
    const sheet = await openSheet(page);
    await sheet.getByRole('tab', { name: /Диалоги/ }).tap();
    await expect(sheet.locator('.find-fshow')).toHaveText('Показать 3');
    await page.goBack();
    await expect(sheet).toHaveCount(0);
    await expect(page.locator('.scene-tile')).toHaveCount(3);
    await expect(page.locator('.gallery-row input')).toHaveCount(0);
    await expect(page.locator('.gallery-row .gallery-sources')).toBeVisible();
    await page.goBack();
    await expect(page.locator('.gallery')).toHaveCount(0);
  });

  test('много имён: выбрали внизу раскрытого списка — лист остаётся на месте', async ({ page }) => {
    await mock(page);
    const names = Array.from({ length: 24 }, (_, i) => [`Персонаж ${i + 1}`, 1]);
    const rows = Object.fromEntries(Object.keys(rowsOf).map((k, i) => [k, [i]]));
    await page.route(/\/api\/gallery\/Starfall_Inn\/cast/, (route) => route.fulfill({ json: { scenes: { names, rows, w: {} } } }));
    await open(page);
    await scenes(page);
    const sheet = await openSheet(page);
    await sheet.locator('.cast-more').tap();
    const body = sheet.locator('.find-fsheet-body');
    const at = () => body.evaluate((e) => e.scrollTop);
    await body.evaluate((e) => { e.scrollTop = e.scrollHeight; });
    const was = await at();
    expect(was).toBeGreaterThan(100);
    const last = sheet.locator('.gallery-cast .chip', { hasText: 'Персонаж 24' });
    await last.tap();
    await expect(last).toHaveClass(/active/);
    expect(await at()).toBe(was);
  });

  test('поиск: палец повёл список — поле отпускает фокус, запрос остаётся', async ({ page }) => {
    await mock(page);
    await open(page);
    await scenes(page);
    const input = page.locator('.gallery-row input');
    await page.locator('.gallery-row .row-ic').first().tap();
    await input.fill('анна');
    await expect(page.locator('.scene-tile')).toHaveCount(8);
    await expect(input).toBeFocused();
    const finger = await touch(page);
    await finger.down(200, 500);
    await finger.move(200, 380);
    await finger.up();
    await expect(input).not.toBeFocused();
    await expect(input).toHaveValue('анна');
  });

  // Разделы не прыгают: на одном месте в каждом разделе; не помещаются рядом со значками — листаются, край затухает
  for (const lang of ['ru', 'en', 'de']) {
    for (const width of [390, 360]) {
      test(`разделы на одном месте, открытый виден целиком: ${lang}, ${width}`, async ({ page }) => {
        await page.addInitScript((x) => localStorage.setItem('rpg_lang', x), lang);
        await page.setViewportSize({ width, height: 664 });
        await mock(page);
        await page.goto('/');
        await page.locator('.nav-tab').nth(1).tap();
        await page.locator('.library > .game-card', { hasText: 'Starfall Inn' }).tap();
        await page.locator('.act-gallery').tap();
        const tabs = page.locator('.gallery-source');
        await expect(tabs).toHaveCount(3, { timeout: 20_000 });
        const bar = page.locator('.gallery-sources');
        const places = () => tabs.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left * 10) / 10, Math.round(r.top * 10) / 10]; }));
        // Открытый раздел целиком в ряду
        const seen = () => bar.evaluate((el) => { const a = el.querySelector('.active').getBoundingClientRect(); const b = el.getBoundingClientRect(); return a.left >= b.left - 0.5 && a.right <= b.right + 0.5; });
        const first = await places();
        for (const i of [1, 2, 0]) {
          await tabs.nth(i).tap();
          await expect(tabs.nth(i)).toHaveClass(/active/);
          expect(await places()).toEqual(first);
          await expect.poll(seen).toBe(true);
        }
        await tabs.nth(1).tap();
        await expect(filters(page)).toBeVisible();
        // Долистали пальцем (помещаются все — листать нечего): последний виден целиком, край затух слева
        const over = await bar.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
        if (over) {
          await bar.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
          await expect(bar).toHaveAttribute('data-fade', 'left');
        }
        await expect(tabs.nth(2)).toBeInViewport({ ratio: 1 });
        // Лист: ни одна подпись не обрезана, ничего не шире экрана
        const sheet = await openSheet(page);
        expect(await sheet.evaluate((el) => [...el.querySelectorAll('button:not(.help-mark), legend, label')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.left < 0 || r.right > innerWidth || e.scrollWidth > e.clientWidth + 1); }).map((e) => e.className || e.textContent))).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      });
    }
  }

  test('«Картинки» и «Звуки»: их ряды под строкой, лупы и «Фильтров» нет', async ({ page }) => {
    await mock(page);
    await open(page);
    await expect(page.locator('.gallery-tools .tag-tool')).toBeVisible();
    await expect(page.locator('.row-ic')).toHaveCount(0);
    await expect(page.locator('.gallery-head > .gallery-game')).toHaveText('Starfall Inn');
    // Чипы «Картинок» листаются вместе со списком: нажали — ряд под пальцем не сдвинулся
    await page.locator('.gallery').evaluate((el) => { el.scrollTop = 40; });
    const chip = page.locator('.gallery-tabs .chip', { hasText: 'Всё' });
    const y = await top(chip);
    await chip.tap();
    await expect(chip).toHaveClass(/active/);
    await released(chip);
    expect(await top(chip)).toBe(y);
    await page.locator('.gallery-source').nth(2).tap();
    await expect(page.getByText('Sea', { exact: true })).toBeVisible();
    await expect(page.locator('.row-ic')).toHaveCount(0);
  });

  test('вырез iPhone и телефон лёжа: строка ниже выреза и сбоку от него, прокрутка под вырез не выглядывает; лист — снизу во всю ширину', async ({ page }) => {
    // env() в Chromium — нули: ставим сами
    const safe = (v) => page.evaluate((x) => { for (const [k, px] of Object.entries(x)) document.documentElement.style.setProperty(`--safe-${k}`, `${px}px`); }, v);
    await mock(page);
    await open(page);
    await scenes(page);
    await safe({ top: 47, bottom: 34 });
    const row = page.locator('.gallery-row');
    for (const y of [0, 900]) {
      await page.locator('.gallery').evaluate((el, v) => { el.scrollTop = v; }, y);
      await expect.poll(() => row.evaluate((e) => Math.round(e.getBoundingClientRect().top))).toBe(0);
      expect((await row.locator('.gallery-close').boundingBox()).y).toBeGreaterThanOrEqual(47);
    }
    await page.setViewportSize({ width: 844, height: 390 });
    await safe({ top: 0, bottom: 21, left: 47, right: 47 });
    await page.locator('.gallery').evaluate((el) => { el.scrollTop = 0; });
    const [tab, x, tile] = [await page.locator('.gallery-source').first().boundingBox(), await row.locator('.gallery-close svg path').first().boundingBox(), await page.locator('.scene-tile').first().boundingBox()];
    expect(tab.x + 8).toBeGreaterThanOrEqual(47);
    expect(tile.x).toBeGreaterThanOrEqual(47);
    expect(x.x + x.width).toBeLessThanOrEqual(844 - 47);
    expect(tile.y).toBeLessThan(80);
    const sheet = await openSheet(page);
    const box = await sheet.boundingBox();
    expect([box.x, box.width, box.y + box.height]).toEqual([0, 844, 390]);
    // Лёжа теги — окошком, а не листом: кнопка у его края, а не с отступом от выреза
    await sheet.locator('.tag-tool').tap();
    const panel = page.locator('.tag-panel');
    await settled(panel);
    const [p, apply] = [await panel.boundingBox(), await panel.locator('.tag-apply').boundingBox()];
    expect(p.x + p.width - apply.x - apply.width).toBeLessThan(20);
    await page.goBack();
    await expect(panel).toHaveCount(0);
    await openSheet(page);
    await sheet.getByRole('button', { name: 'Случайная' }).scrollIntoViewIfNeeded();
    await sheet.getByRole('button', { name: 'Случайная' }).tap();
    await expect(page.locator('.scene')).toBeVisible();
  });

  test('над игрой: «Игра на паузе» под строкой, лист — в рамке игры; «назад» закрывает лист, потом галерею, игра идёт дальше', async ({ page }) => {
    const FRAME = '.game-frame iframe';
    await mock(page);
    await page.route(/\/api\/recap\/Starfall_Inn\?/, (route) => route.fulfill({ json: { away: 0 } }));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('#modal-play-btn').tap();
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Starfall Inn', { timeout: 15_000 });
    const game = await (await page.locator(FRAME).elementHandle()).contentFrame();
    await game.evaluate(() => { window.__hold = []; window.addEventListener('message', (e) => { if (e.source === window.parent && e.data?.type === 'rpg:hold') window.__hold.push(e.data.on); }); });
    await game.evaluate(() => window.parent.postMessage({ type: 'rpg:gallery-open', id: 'a3', name: 'Анна', line: 'Дождь…' }, '*'));
    const gallery = page.locator('.game-frame > .gallery.over-game');
    await expect(gallery.locator('.scene-tile').first()).toBeVisible();
    await expect(gallery.locator('.gallery-paused')).toHaveText('Игра на паузе: Анна «Дождь…»');
    await filters(page).tap();
    // Внутри рамки: на весь экран видна только она
    const sheet = page.locator('.game-frame > .find-fsheet');
    await settled(sheet);
    await sheet.locator('.gallery-cast .chip', { hasText: 'Вера' }).tap();
    await expect(gallery.locator('.scene-tile')).toHaveCount(8);
    await page.goBack();
    await expect(sheet).toHaveCount(0);
    await expect(gallery.locator('.gallery-paused')).toBeVisible();
    await page.goBack();
    await expect(gallery).toHaveCount(0);
    await expect(page.locator(FRAME)).toBeVisible();
    await expect.poll(() => game.evaluate(() => window.__hold.at(-1))).toBe(false);
  });
});
