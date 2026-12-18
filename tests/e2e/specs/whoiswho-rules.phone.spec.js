import { test, expect, openLibrary, openGame, openTab, expectBlurred } from '../fixtures.js';

// «Кто есть кто» на телефоне (390): одна строка над лицами, первое лицо на первом экране, полоса лиц листается вбок, сцены выбранного по две
// в ряду и «ещё N», «Смотреть подряд» во всю ширину с подписью; предложения — цели от 44 px; печать в поиске не двигает окно. «Её страница» —
// во весь экран, ссылка «назад» сверху и главный кадр во всю ширину; касание двумя пальцами её размывает; «назад» снимает по одному слою;
// лёжа карточка выбранного на первом экране, а на странице кадр не шире половины экрана. Ответы сервера подставляем (как в whoiswho-rules.spec.js)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const key = (i) => `events/0000${i}/S${i}`;
const bare = { role: '', manner: '', face: null, pic: null, scenes: 0, found: 0, met: true, party: false, profile: '', start: [], full: [], refs: [], edited: [], gender: 'f', nameFrom: '' };
const ROWS = Array.from({ length: 12 }, (_, i) => ({ k: `${key(i)}\n0`, n: 0, c: `s${i}.png`, f: true, t: `Сцена ${i}` }));
const PEOPLE = [
  { ...bare, id: 'a1', name: 'Ивена', src: 'Ivena', lead: 1, group: 'main', scenes: 12, found: 12, cg: 40, cast: ['Ivena'], strip: ROWS.slice(0, 8).map(({ k, c, f }) => ({ k, c, f })),
    start: [{ t: 'Ивена приходит в академию.', r: [0] }], refs: [{ line: 3, map: 2, ev: 1, place: 'Академия', event: 'Начало' }] },
  ...Array.from({ length: 12 }, (_, i) => ({ ...bare, id: `a${i + 2}`, name: `Человек ${i + 2}`, src: `P${i}`, group: 'scenes', scenes: 1, found: 1, cast: [`P${i}`], strip: [{ k: `${key(i)}\n0`, c: `s${i}.png`, f: true }] })),
];

test.describe('кто есть кто: телефон', () => {
  test('полоса лиц листается вбок, сцены по две в ряд, «Её страница» во весь экран', async ({ page }, testInfo) => {
    await page.route(/\/api\/people\/Starfall_Inn\/face\?/, (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
    await page.route(/\/api\/gallery\/Starfall_Inn\/(thumb|image)\?/, (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
    await page.route(/\/api\/people\/Starfall_Inn\/a1\/scenes(\?.*)?$/, (route) => route.fulfill({ json: { rows: ROWS, cg: ROWS.map((r) => ({ f: r.c, k: r.k })), total: 12, found: 12 } }));
    await page.route(/\/api\/people\/Starfall_Inn\/[as]\d+\/scenes(\?.*)?$/, (route) => route.fulfill({ status: 404, json: {} }));
    await page.route(/\/api\/people\/Starfall_Inn(\?.*)?$/, (route) => route.fulfill({ json: { people: PEOPLE, places: [], links: [], started: false, state: 'idle', done: 0, total: 0, engine: null, made: null, stale: false } }));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Кто есть кто');
    const panel = page.locator('.whois');
    // Заголовка «Кто есть кто» над вкладкой нет — её имя и так в ленте прямо над ней
    await expect(page.locator('.modal-section-label')).toBeHidden();
    // Над лицами — строка «Без спойлеров» под лентой вкладок (он один на игру) и строка разделов с лупой; первое лицо — в верхней половине экрана
    const bar = await panel.locator('.whois-bar').boundingBox();
    expect(bar.height).toBeLessThan(60);
    const face0 = await panel.locator('.wh-rail .wh-face').first().boundingBox();
    expect(face0.y).toBeLessThan(844 / 2);
    // Полоса: одна строка, листается вбок, правый край затухает; выбранный — героиня
    const rail = panel.locator('.wh-rail');
    await expect(rail).toHaveCSS('overflow-x', 'auto');
    await expect(rail).toHaveAttribute('data-fade', 'right');
    expect(await rail.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    // Сцены выбранного: по две в ряд и «ещё 10 — её страница»; «Смотреть подряд» во всю ширину, с подписью
    const row = panel.locator('.wh-pick .wh-row');
    await expect(row.locator('.wh-shot')).toHaveCount(2);
    await expect(row.locator('.wh-more')).toHaveText('ещё10её страница');
    const play = panel.locator('.wh-play-wide .gallery-play');
    await expect(play.locator('.tool-label')).toBeVisible();
    expect(Math.round((await play.boundingBox()).width)).toBe(Math.round((await panel.locator('.wh-pick').boundingBox()).width));
    // Предложение «с начала» — цель от 44 px; раскрытое — «Смотреть с этой реплики» тоже
    const sent = panel.locator('.whois-sent').first();
    expect((await sent.boundingBox()).height).toBeGreaterThanOrEqual(44);
    // Поиск: лупа раскрывает поле во всю строку; печать не прокручивает окно игры к шапке
    const header = page.locator('.modal-header');
    const top0 = await header.evaluate((el) => el.scrollTop);
    await panel.getByRole('button', { name: 'Найти человека' }).click();
    await page.keyboard.type('Чел');
    await expect(panel.locator('.wh-rail .wh-face')).toHaveCount(12);
    expect(await header.evaluate((el) => el.scrollTop)).toBe(top0);
    await panel.getByRole('button', { name: 'Очистить поиск' }).click();
    await panel.locator('.wh-pick .whois-name').click();
    // Лицо в конце полосы выбирается нажатием: полоса само докручивается
    const last = rail.locator('.wh-face').last();
    await last.scrollIntoViewIfNeeded();
    await last.click();
    await expect(panel.locator('.wh-pick .whois-name')).toHaveText('Человек 13');
    await rail.locator('.wh-face').first().click();
    // «Её страница»: во весь экран, ссылка «Кто есть кто» сверху, главный кадр во всю ширину, плитки по две
    await panel.locator('.wh-pick .wh-more').click();
    const dialog = page.getByRole('dialog', { name: 'Ивена: страница' });
    await expect(dialog).toBeVisible();
    const box = await dialog.boundingBox();
    expect(Math.round(box.width)).toBe(390);
    expect(Math.round(box.height)).toBe(page.viewportSize().height);
    await expect(dialog.locator('.wh-key img')).toBeVisible();
    const key0 = await dialog.locator('.wh-key').boundingBox();
    expect(Math.round(key0.width)).toBe(390);
    await expect(dialog.locator('.wh-page-grid')).toHaveCSS('grid-template-columns', /^\d+(\.\d+)?px \d+(\.\d+)?px$/);
    // Разделы — во всю ширину, цели от 44 px
    for (const b of await dialog.locator('.wh-sec').all()) expect((await b.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('whois-page-phone.png') });
    // Тихое касание двумя пальцами по странице — «скрыть», как H: главный кадр и плитки размыты; ещё раз — вернулись
    const cdp = await page.context().newCDPSession(page);
    const fingers = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
    const twoTap = async () => {
      await fingers('touchStart', [[150, 300]]);
      await fingers('touchStart', [[150, 300], [240, 300]]);
      await fingers('touchEnd', []);
    };
    await twoTap();
    await expect(page.locator('.wh-over')).toHaveClass(/covers-hidden/);
    await expectBlurred(dialog.locator('.wh-key img'));
    await page.waitForTimeout(400);
    await twoTap();
    await expect(page.locator('.wh-over')).not.toHaveClass(/covers-hidden/);
    // Нажатие сразу после жеста (до 400 мс) жест гасит как своё (twoFinger.js) — ждём, как ждёт человек
    await page.waitForTimeout(450);
    // Плитка — галерея поверх страницы; «назад» снимает по одному слою: галерея, потом страница
    await dialog.locator('.wh-page-grid .wh-shot').first().click();
    await expect(page.locator('.gallery')).toBeVisible();
    await expect(dialog).toHaveCount(1);
    await page.goBack();
    await expect(page.locator('.gallery')).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Кто есть кто' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.modal-content')).toBeVisible();
    // Лёжа: раскладка компьютера, сжатая по высоте. Вкладка — во всю ширину окна, без колонки «Моя игра» и заголовка; открыли её
    // нажатием — карточка выбранного (лицо, «Смотреть подряд») целиком на первом экране, ряд сцен — ниже
    await page.setViewportSize({ width: 844, height: 390 });
    await openTab(page, 'Обзор');
    await openTab(page, 'Кто есть кто');
    await expect(page.locator('.modal-side')).toBeHidden();
    await expect(page.locator('.modal-section-label')).toBeHidden();
    const shell = await page.locator('.modal-content').boundingBox();
    const bottom = (b) => b.y + b.height;
    await expect.poll(async () => bottom(await panel.locator('.wh-big').boundingBox())).toBeLessThanOrEqual(bottom(shell));
    expect(bottom(await panel.locator('.wh-side .gallery-play').boundingBox())).toBeLessThanOrEqual(bottom(shell));
    // На странице кадр не шире половины экрана, разделы в шапке
    await panel.locator('.wh-pick .wh-more').click();
    await expect(dialog).toBeVisible();
    const key1 = await dialog.locator('.wh-key').boundingBox();
    expect(key1.width).toBeLessThanOrEqual(844 / 2);
    // Колонка с именем справа от кадра — не уже 220 px
    expect((await dialog.locator('.wh-id').boundingBox()).width).toBeGreaterThanOrEqual(220);
    await expect(dialog.locator('.wh-page-grid')).toHaveCSS('grid-template-columns', /^(\d+(\.\d+)?px ){4}\d+(\.\d+)?px$/);
    await page.screenshot({ path: testInfo.outputPath('whois-page-landscape.png') });
  });

  test('цели от 44 px и под замком: «Ещё не встретили», силуэты, «Показать» и «Не надо», карандаш владельца, «Дальше по сюжету»', async ({ page }) => {
    const people = [
      { ...bare, id: 'a1', name: 'Ивена', src: 'Ivena', lead: 1, group: 'main', start: [{ t: 'Ивена приходит в академию.', r: [0] }], full: [{ t: 'Потом она узнаёт правду.', r: [1] }],
        refs: [{ line: 3, map: 2, ev: 1, place: 'Академия', event: 'Начало' }, { line: 9, map: 3, ev: 2, place: 'Подвал', event: 'Тайна' }] },
      { ...bare, id: 'a2', name: 'Том', src: 'Tom', gender: 'm', group: 'minor', met: false },
    ];
    await page.route(/\/api\/people\/Starfall_Inn\/face\?/, (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
    await page.route(/\/api\/people\/Starfall_Inn\/[as]\d+\/scenes(\?.*)?$/, (route) => route.fulfill({ status: 404, json: {} }));
    await page.route(/\/api\/people\/Starfall_Inn(\?.*)?$/, (route) => route.fulfill({ json: { people, places: [], links: [], started: true, state: 'idle', done: 0, total: 0, engine: null, made: null, stale: false } }));
    await openLibrary(page);
    await page.evaluate(() => localStorage.setItem('rpg_scenes_nospoil', '1'));
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Кто есть кто');
    const panel = page.locator('.whois');
    await panel.getByRole('button', { name: 'Ещё не встретили: 1' }).click();
    await panel.getByRole('button', { name: 'Невстреченный человек 1' }).click();
    await expect(panel.locator('.wh-ask')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Дальше по сюжету' })).toBeVisible();
    await expect(panel.locator('.whois-edit-btn')).toBeVisible();
    const small = await panel.evaluate((root) => [...root.querySelectorAll('button')].filter((b) => {
      const r = b.getBoundingClientRect();
      return r.width > 0 && (r.height < 43.5 || r.width < 43.5);
    }).map((b) => `${b.className}: ${b.textContent}`));
    expect(small).toEqual([]);
  });
});
