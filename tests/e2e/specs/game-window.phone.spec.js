import { test, expect, openLibrary, openGame } from '../fixtures.js';

// Окно игры на телефоне после уборки: вкладки — 44 px, подсказка под рядом не сдвигает окно, ничего не вылезает вбок

test.describe('окно игры: телефон', () => {
  test('вкладки высотой 44; ничего не вылезает вбок', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    for (const tab of await page.locator('.modal-content .modal-tab').all()) {
      expect((await tab.boundingBox()).height, await tab.textContent()).toBeGreaterThanOrEqual(43.5);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });

  test('шапка B: полоса 52 px над картинкой всегда, ✕ 44 px, картинка под полосой; сообщение — одна строка 44 px', async ({ page }) => {
    await page.route(/\/api\/saves\/found\/Starfall_Inn$/, (route) => (route.request().method() === 'GET'
      ? route.fulfill({ json: { folder: { slots: 2, seconds: 12000, at: Date.now() }, previous: [] } }) : route.fallback()));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    const bar = await page.locator('.modal-actions-top').boundingBox();
    expect(Math.round(bar.height)).toBe(52);
    expect(Math.round(bar.y)).toBe(0);
    const close = await page.locator('.modal-close').boundingBox();
    expect(Math.round(close.width)).toBe(44);
    expect(Math.round(close.height)).toBe(44);
    const cover = await page.locator('.modal-cover-wrapper').boundingBox();
    expect(cover.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
    const row = page.locator('.game-notice.found .game-notice-row');
    await expect(row).toContainText('Найдены сейвы: 3 ч 20 мин');
    expect(Math.round((await row.boundingBox()).height)).toBe(44);
  });

  test('прокрутили: в полосе название и маленькая ▶ (44 px), она играет; наверху их нет', async ({ page }) => {
    let played = 0;
    await page.route('**/api/play/*', (route) => { played++; return route.fulfill({ status: 500, json: { error: 'boom' } }); });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await expect(page.locator('.modal-actions-top .bar-play')).toHaveCount(0);
    await page.locator('.modal-header').evaluate((el) => { el.scrollTop = 520; });
    const bar = page.locator('.modal-actions-top.scrolled');
    await expect(bar).toBeVisible();
    await expect(bar.locator('.bar-title')).toHaveText('Starfall Inn');
    const play = bar.locator('.bar-play');
    expect((await play.boundingBox()).height).toBeGreaterThanOrEqual(43.5);
    // Крестик остался в конце полосы
    const close = await bar.locator('.modal-close').boundingBox();
    expect(close.x + close.width).toBeGreaterThan(380 - 20);
    await play.tap();
    await expect.poll(() => played).toBe(1);
  });

  test('нажатие «⋯» не вставляет подсказку в поток; строки подсказки в окне нет, окно не сдвигается', async ({ page }) => {
    await openLibrary(page);
    // Место под «Продолжить» держится до ответа о сейвах и моментах (у игры с наигранным временем): меряем после ответа, иначе
    // сдвиг — это пришедший ответ, а не «⋯»
    const answered = Promise.all([/\/api\/marks\/Starfall_Inn/, /\/api\/saves\/history\/Starfall_Inn/].map((re) => page.waitForResponse(re)));
    await openGame(page, 'Starfall Inn');
    await answered;
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    // Окно могло прокрутиться под меню — меряем расстояние от «Играть» до строки ниже, а не место на экране
    const y = () => page.evaluate(() => document.querySelector('.mine-fold').getBoundingClientRect().top - document.querySelector('#modal-play-btn').getBoundingClientRect().top);
    const top = await y();
    await page.locator('.modal-actions .modal-more-btn').tap();
    await expect(page.locator('.modal-more-list')).toBeVisible();
    await expect(page.locator('.help-line.modal-help:not(.empty)')).toHaveCount(0);
    expect(Math.abs((await y()) - top)).toBeLessThan(2);
    await page.keyboard.press('Escape');
    // Подсказка значка теперь не строка, а сообщение с «Отменить», и только у переключателя без подписи; «Кадры» открывает
    // галерею — ей подсказка не нужна. Строки в окне нет, расположение не меняется
    await page.locator('.modal-actions .act-gallery').tap();
    await expect(page.locator('.gallery')).toBeVisible();
    await expect(page.locator('.help-line')).toHaveCount(0);
    await expect(page.locator('.toast.show')).toHaveCount(0);
    expect(Math.abs((await y()) - top)).toBeLessThan(2);
  });
});

test.describe('окно игры: «Моя игра» свёрнута', () => {
  // Время стояло без условия и срезалось посреди буквы («5 ч 12 м»), а рядом в «Продолжить» то же число было целиком
  test('наигранное видно целиком на 390 и 360 и стоит у названия; сейв в «Продолжить» уже назвал его — в строке не повторяется, у момента и у сейва без времени остаётся', async ({ page }) => {
    let slots = [];
    let marks = [];
    await page.route(/\/api\/games(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      return route.fulfill({ response: res, json: (await res.json()).map((g) => (g.id === 'Ember_and_Frost' ? { ...g, playtime: 18720, progress: { ...(g.progress || {}), stats: [{ id: 1, name: 'Affection', value: 60, first: 48 }] }, notes: 'застрял у моста' } : g)) });
    });
    await page.route(/\/api\/saves\/history\/Ember_and_Frost(\?.*)?$/, (route) => route.fulfill({ json: { slots } }));
    await page.route(/\/api\/marks\/Ember_and_Frost$/, (route) => route.fulfill({ json: marks }));
    const time = page.locator('.mine-quick .mine-fold-time', { hasText: '5 ч 12 мин' });
    const reopen = async () => { await page.keyboard.press('Escape'); await openGame(page, 'Ember & Frost'); };
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 740 });
      await expect(time).toBeVisible();
      const cut = await time.evaluate((el) => [el, el.parentElement].map((x) => x.scrollWidth - x.clientWidth));
      expect(Math.max(...cut), `срезано на ${width}`).toBeLessThanOrEqual(0);
      // Числам героини места нет — пустота не встаёт между названием и временем, а название не липнет к звезде
      const [star, title, clock] = await Promise.all(['.rating-star:last-child', '.mine-fold-title', '.mine-fold-time'].map((q) => page.locator(`.mine-quick ${q}`).boundingBox()));
      expect(clock.x - (title.x + title.width), `дыра на ${width}`).toBeLessThanOrEqual(12);
      expect(title.x - (star.x + star.width), `звезда вплотную на ${width}`).toBeGreaterThanOrEqual(6);
    }
    slots = [{ key: 'RPG File2', shot: false, versions: [], current: { at: 2000, summary: { map: 'Hall', playtime: 18720 } } }];
    await reopen();
    await expect(page.locator('.continue-line-sub')).toContainText('5 ч 12 мин');
    await expect(page.locator('.mine-quick .mine-fold')).toBeVisible();
    await expect(time).toHaveCount(0);
    // Игра не пишет время в сейв — строке «Продолжить» назвать нечего
    slots = [{ ...slots[0], current: { at: 2000, summary: { map: 'Hall' } } }];
    await reopen();
    await expect(page.locator('.continue-line-what')).toContainText('Hall');
    await expect(time).toBeVisible();
    slots = [];
    marks = [{ id: 'm1', kind: 'own', label: 'Перед боссом', map: 'Hall', at: Date.now(), thumb: false }];
    await reopen();
    await expect(page.locator('.continue-line-what')).toContainText('Перед боссом');
    await expect(time).toBeVisible();
  });
});

test.describe('окно игры: 320 px', () => {
  test.use({ viewport: { width: 320, height: 640 } });
  test('ряд действий в одну строку, «Кадры» — значком; вбок не прокручивается', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    const play = await page.locator('#modal-play-btn').boundingBox();
    const more = await page.locator('.modal-more-btn').boundingBox();
    expect(Math.abs(play.y + play.height / 2 - (more.y + more.height / 2))).toBeLessThan(6);
    await expect(page.locator('.act-gallery .act-word')).toBeHidden();
    await expect(page.locator('.act-gallery')).toHaveAttribute('aria-label', 'Кадры');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    expect(await page.locator('.modal-header').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  });
});
