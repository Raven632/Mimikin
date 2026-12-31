import { test, expect, openHome, openLibrary, noHot, imagesLoaded } from '../fixtures.js';

const fresh = (g) => ({ ...g, status: '', lastPlayed: 0, playtime: 0, shelf: null });
const shot = async (page, name) => {
  await imagesLoaded(page).catch(() => {});
  await page.waitForTimeout(200);
  await page.screenshot({ path: `e2e/report/polish-${name}.png` });
};

test.describe('телефон: разгрузка', () => {
  test('кубик значком рядом со «Все», своей строки нет', async ({ page }) => {
    await noHot(page);
    await page.route(/\/api\/games(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      const list = await res.json();
      // Первую запускали: у того, кто ничего не запускал, кубика у полки нет — вопрос уже на сцене (PickScene)
      return route.fulfill({ response: res, json: list.map((g, i) => (i ? fresh(g) : { ...g, lastPlayed: g.lastPlayed || Date.now() - 60000 })) });
    });
    await openHome(page);
    const shelf = page.locator('section.shelf[aria-label="Что дальше"]');
    const dice = shelf.locator('.shelf-random');
    await expect(dice).toBeVisible();
    await expect(dice).toHaveAttribute('aria-label', 'Во что поиграть?');
    await expect(dice).toHaveText('');
    const [d, all] = await Promise.all([dice.boundingBox(), shelf.locator('.shelf-tools .shelf-all').last().boundingBox()]);
    expect(Math.abs(d.y - all.y)).toBeLessThanOrEqual(2);
    await expect(page.locator('.shelf-sub')).toHaveCount(0);
    await shot(page, 'home-phone');
    await dice.tap();
    await expect(page.locator('.play-pick')).toBeVisible();
  });

  test('«Библиотека» скрыта для глаз, сводка осталась; оценка — меткой', async ({ page }) => {
    await noHot(page);
    await page.route(/\/api\/games(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      const list = await res.json();
      return route.fulfill({ response: res, json: list.map((g, i) => ({ ...g, rating: i === 0 ? 5 : 0 })) });
    });
    await openLibrary(page);
    const head = page.getByRole('heading', { name: 'Библиотека', exact: true });
    await expect(head).toHaveCount(1);
    expect((await head.boundingBox()).height).toBeLessThanOrEqual(1);
    await expect(page.locator('.lib-top-count')).toBeVisible();
    await expect(page.locator('.game-card .card-rating').first()).toBeHidden();
    await expect(page.locator('.game-card .card-my-rating')).toHaveCount(0);
    await expect(page.locator('.game-card .card-score.mine').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(page, 'library-phone');
    await page.locator('.nav-tab', { hasText: 'Найти' }).tap();
    await expect(page.locator('.catalog-sources')).toBeVisible();
    await shot(page, 'find-phone');
  });
  test('окно игры: оценка и статус сразу над вкладками, «Моя игра» в конце строки раскрывает заметку и подборки', async ({ page }) => {
    await noHot(page);
    await page.route(/\/api\/games(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      return route.fulfill({ response: res, json: (await res.json()).map((g) => ({ ...g, rating: 4, status: 'playing', playtime: 3600, lastPlayed: Date.now() })) });
    });
    await openLibrary(page);
    await page.locator('.library > .game-card').first().click();
    const quick = page.locator('.mine-quick');
    const fold = quick.locator('.mine-fold');
    await expect(fold).toBeVisible();
    await expect(fold).toContainText('Моя игра');
    await expect(quick.locator('.rating-star.active')).toHaveCount(4);
    await expect(quick.locator('.status-row .chip.active')).toHaveText('Играю');
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.modal-mine')).toBeHidden();
    const [line, tabs, play] = await Promise.all([quick.boundingBox(), page.locator('.modal-tabs').boundingBox(), page.locator('#modal-play-btn').boundingBox()]);
    expect(line.y).toBeGreaterThan(play.y);
    expect(tabs.y).toBeGreaterThanOrEqual(line.y + line.height);
    // Две строки: звёзды с «Моя игра», под ними статус в один ряд
    expect(line.height).toBeLessThanOrEqual(110);
    const ys = await quick.locator('.status-row .chip').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(new Set(ys).size, 'статус — в один ряд').toBe(1);
    expect(await page.evaluate(() => document.querySelector('.modal-header').scrollWidth <= document.querySelector('.modal-header').clientWidth + 1)).toBe(true);
    await shot(page, 'game-phone');
    await fold.tap();
    await expect(page.locator('.modal-mine')).toBeVisible();
    await expect(page.locator('.game-notes')).toBeVisible();
    await shot(page, 'game-phone-open');
    await page.locator('.modal-close').tap();
  });

  test('«Моя игра» свёрнута: значок говорит, что заметка есть', async ({ page }) => {
    await noHot(page);
    await page.route(/\/api\/games(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      return route.fulfill({ response: res, json: (await res.json()).map((g, i) => ({ ...g, notes: i ? '' : 'застрял у моста' })) });
    });
    await openLibrary(page);
    await page.locator('.library > .game-card').first().click();
    await expect(page.locator('.mine-quick .mine-fold-note')).toBeVisible();
    await expect(page.locator('.game-notes')).toBeHidden();
    await page.locator('.modal-close').tap();
    await page.locator('.library > .game-card').nth(1).click();
    await expect(page.locator('.mine-quick .mine-fold')).toBeVisible();
    await expect(page.locator('.mine-quick .mine-fold-note')).toHaveCount(0);
    await page.locator('.modal-close').tap();
  });

  test('настройки: список разделов во всю ширину, с подписями групп', async ({ page }) => {
    await noHot(page);
    await openLibrary(page);
    await page.locator('.header-menu-btn').tap();
    await page.locator('.header-menu-item', { hasText: 'Настройки' }).tap();
    await expect(page.locator('.settings-nav-title').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(page, 'settings-phone');
  });
  test('длинная «Поставить новую версию» на 320 по-немецки: окно не вылезает за край', async ({ page }) => {
    await noHot(page);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.addInitScript(() => localStorage.setItem('rpg_lang', 'de'));
    await page.route(/\/api\/games(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      return route.fulfill({ response: res, json: (await res.json()).map((g) => ({ ...g, shelf: { at: Date.now(), files: false } })) });
    });
    // Все игры на полке — полок Главной нет, поэтому сразу на вкладку библиотеки
    await page.goto('/');
    await page.locator('.nav-tab').nth(1).click();
    await page.locator('.library > .game-card').first().click();
    const play = page.locator('#modal-play-btn');
    await expect(play).toBeVisible();
    await expect(play).toContainText('Neue Version');
    const box = await play.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    expect(await play.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await shot(page, 'shelf-de-320');
  });
  test('«Моя игра» свёрнута: числа персонажа в строке без переноса; «Путь»: фильтры в одну строку, название концовки не рвётся', async ({ page }) => {
    await noHot(page);
    await page.route(/\/api\/games(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      const games = await res.json();
      const g = games.find((x) => x.id === 'Ember_and_Frost');
      g.progress = { ...(g.progress || {}), stats: [{ id: 1, name: 'Gold', value: 60, first: 48 }, { id: 2, name: 'Trust', value: 9, first: 5 }, { id: 3, name: 'Fame', value: 3, first: 1 }] };
      return route.fulfill({ response: res, json: games });
    });
    await page.route(/\/api\/marks\/Ember_and_Frost$/, (route) => route.fulfill({ json: [{ id: 'm1', kind: 'own', label: 'Перед боссом', map: 'Hall', at: Date.now(), thumb: false }] }));
    await page.route(/\/api\/journal\/Ember_and_Frost$/, (route) => route.fulfill({ json: [{ id: 'e1', at: Date.now() - 5000, kind: 'ending', label: 'BAD END 3', key: 'text:bad end 3', map: 'Hall' }] }));
    await page.route(/\/api\/journal\/Ember_and_Frost\/room$/, (route) => route.fulfill({ json: null }));
    await page.route(/\/api\/journal\/Ember_and_Frost\/endings$/, (route) => route.fulfill({ json: { total: 7 } }));
    await openLibrary(page);
    await page.locator('.game-card', { hasText: 'Ember & Frost' }).first().click();
    const stats = page.locator('.mine-quick .mine-fold-stats');
    await expect(stats).toContainText('Gold 60');
    await expect(stats).toContainText('Trust 9');
    await expect(stats).not.toContainText('Fame');
    const fold = await page.locator('.mine-quick .mine-fold').boundingBox();
    expect(fold.height, 'строка не переносится').toBeLessThan(70);
    await page.getByRole('tab', { name: 'Путь' }).tap();
    const chips = page.locator('.path-chips .chip');
    // Фильтры рисуются после ответа журнала: без ожидания ряд иногда пуст и сравнение падает
    await expect(chips.first()).toBeVisible();
    const ys = await chips.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(new Set(ys).size, 'все фильтры в одной строке').toBe(1);
    // Ряд листается вбок: край, за которым есть ещё, затухает, а не режет слово. Фильтр без записей бледный — видно, что он не нажимается
    const row = page.locator('.path-chips');
    await expect(row).toHaveAttribute('data-fade', 'right');
    expect(await row.evaluate((el) => getComputedStyle(el).webkitMaskImage)).toContain('linear-gradient');
    const empty = chips.filter({ hasText: 'Бои' });
    await expect(empty).toBeDisabled();
    await expect(empty).toHaveCSS('opacity', '0.45');
    await expect(chips.filter({ hasText: 'Концовки' })).toHaveCSS('opacity', '1');
    // Вопрос о концовке начинается на той же линии, что фильтры
    expect(await page.evaluate(() => ['.path-ask span', '.path-chips'].map((q) => Math.round(document.querySelector(q).getBoundingClientRect().left)))).toEqual([15, 15]);
    const title = page.locator('.path-step.ending .path-txt b');
    await expect(title).toHaveAttribute('title', 'BAD END 3');
    expect(await title.evaluate((el) => el.getBoundingClientRect().height < 30)).toBe(true);
    await shot(page, 'path-phone');
  });
});

test.describe('телефон: нажатие', () => {
  test('без серо-синей подсветки касания; нажатый чип выглядит как наведённый и отпускается', async ({ page }) => {
    await openLibrary(page);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).webkitTapHighlightColor)).toBe('rgba(0, 0, 0, 0)');
    const chip = page.locator('.status-chips .chip:not(.active)').first();
    await chip.scrollIntoViewIfNeeded();
    const border = () => chip.evaluate((el) => getComputedStyle(el).borderTopColor);
    const idle = await border();
    const box = await chip.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect.poll(border).toBe('rgb(201, 168, 76)');
    await page.mouse.up();
    await page.mouse.move(1, 1);
    await expect.poll(border).toBe(idle);
  });
});
