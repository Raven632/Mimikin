import { test, expect, openLibrary, menu } from '../fixtures.js';
import { mockGallery } from '../galleryMock.js';
import { mockScene } from '../scene.js';

// Галерея на компьютере: просмотр из Ленты открывается чёрным экраном с миниатюрой, кадры из магазина — в общем
// просмотре, кнопки вкладок Галереи стоят в ряду вкладок в одной точке, «Сцена / Похожие» на плитке Поиска — как в Ленте
const status = (page) => page.route(/\/api\/pictures\/status(\?peek=1(&tagged=1)?)?$/, (route) => route.fulfill({ json: { state: 'ready', analysis: { on: true, state: 'done' }, tagged: true, faved: false } }));
const FRAMES = [1, 2, 3].map((i) => ({ file: `p${i}.png`, w: 64, h: 48, key: 'img/pictures/trio' }));
const scene = () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }] });

test.describe('Галерея на компьютере: просмотр, вкладки и плитки Поиска', () => {
  test('кадр из Ленты — сразу чёрный просмотр с миниатюрой, без шапки «Кадры»; потом на его место встаёт настоящий', async ({ page }) => {
    await status(page);
    await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: { games: [{ id: 'Starfall_Inn', total: 3, frames: FRAMES }] } }));
    await mockGallery(page);
    // Оглавление игры приходит, когда тест отпустит: до этого окно «Кадры» раньше мелькало пустой шапкой
    let release;
    const gate = new Promise((r) => { release = r; });
    await page.route(/\/api\/gallery\/Starfall_Inn$/, async (route) => { await gate; await route.fallback(); });
    await openLibrary(page);
    await menu(page, 'Галерея');
    await page.locator('.feed-open:visible').first().click();
    const ghost = page.locator('.gallery-ghost');
    await expect(ghost).toBeVisible();
    await expect(ghost.locator('img')).toHaveAttribute('src', /thumb\?f=p1\.png/);
    await expect(page.locator('.gallery:not(.feed) .gallery-head')).toBeHidden();
    await expect(page.locator('.gallery:not(.feed) .gallery-grid')).toHaveCount(0);
    release();
    await expect(page.locator('.gallery-view:not(.gallery-ghost)')).toBeVisible();
    await expect(ghost).toHaveCount(0);
    // Esc из просмотра — обратно в ленту; уход доигрывает и закрывает всё окно «Кадры»
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery-view')).toHaveCount(0);
    await expect(page.locator('.gallery:not(.feed)')).toHaveCount(0);
  });

  test('кадр из Ленты, а оглавление игры не пришло: окно показывает шапку с × и «Ещё раз», × закрывает его', async ({ page }) => {
    await status(page);
    await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: { games: [{ id: 'Starfall_Inn', total: 3, frames: FRAMES }] } }));
    await mockGallery(page);
    await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill({ status: 500, json: { error: 'boom' } }));
    await openLibrary(page);
    await menu(page, 'Галерея');
    await page.locator('.feed-open:visible').first().click();
    const close = page.locator('.gallery:not(.feed) .gallery-close');
    await expect(close).toBeVisible();
    await expect(page.locator('.gallery:not(.feed)')).not.toHaveClass(/gallery-direct/);
    await close.click();
    await expect(page.locator('.gallery:not(.feed)')).toHaveCount(0);
  });

  // «Меньше движения» в тестах включено везде; тут нужен настоящий полёт обратно в плитку
  test.describe('с движением', () => {
    test.use({ reducedMotion: 'no-preference' });
    // Окно «Кадры» из Ленты — только носитель просмотра: пока кадр открывается, виден и улетает обратно, его шапка, сетка и фон не
    // рисуются, и под летящей картинкой — сама Лента (на iPhone 1–2 кадра мелькало окно «Кадры»)
    test('кадр из Ленты: при открытии, просмотре и уходе шапка и сетка окна «Кадры» не рисуются, под просмотром — Лента', async ({ page }) => {
      await status(page);
      await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: { games: [{ id: 'Starfall_Inn', total: 3, frames: FRAMES }] } }));
      await mockGallery(page);
      await openLibrary(page);
      await menu(page, 'Галерея');
      await page.evaluate(() => {
        window.__seen = { win: 0, painted: 0, frames: 0 };
        const painted = (el) => !!el && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none';
        const tick = () => {
          // Окно «Кадры» игры — не сама Галерея-вкладка (.lib-tab, в том числе её заглушка gallery-shell на время загрузки)
          const root = document.querySelector('.gallery:not(.feed):not(.lib-tab)');
          if (root) {
            window.__seen.win++;
            const bg = getComputedStyle(root).backgroundColor;
            const parts = [...root.querySelectorAll(':scope > .gallery-head, :scope > .gallery-mini, :scope > .gallery-grid, :scope > .gallery-tabs')];
            if (parts.some(painted) || (bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent')) { window.__seen.painted++; window.__seen.what = `${root.className} | ${bg} | ${parts.filter(painted).map((x) => x.className).join()}`; }
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      await page.locator('.feed-open:visible').first().click();
      await expect(page.locator('.gallery-view:not(.gallery-ghost)')).toBeVisible();
      await page.waitForTimeout(400);
      await page.keyboard.press('Escape');
      await expect(page.locator('.gallery:not(.feed)')).toHaveCount(0);
      const seen = await page.evaluate(() => window.__seen);
      expect(seen.win).toBeGreaterThan(10);
      expect(seen.painted, seen.what).toBe(0);
    });

    // Кадры ухода — посмотреть глазами: анимации ставим на паузу и листаем по времени (tests/e2e/report/look, папка не в git)
    test('кадры ухода просмотра в Ленту (снимки)', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await status(page);
      await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: { games: [{ id: 'Starfall_Inn', total: 3, frames: FRAMES }] } }));
      await mockGallery(page);
      await openLibrary(page);
      await menu(page, 'Галерея');
      await page.locator('.feed-open:visible').first().click();
      await expect(page.locator('.gallery-view:not(.gallery-ghost)')).toBeVisible();
      await page.waitForTimeout(500);
      await page.keyboard.press('Escape');
      await page.evaluate(() => document.getAnimations().forEach((a) => a.pause()));
      const total = await page.evaluate(() => Math.max(...document.getAnimations().map((a) => a.effect.getComputedTiming().duration)));
      for (let k = 0; k < 8; k++) {
        await page.evaluate((ms) => document.getAnimations().forEach((a) => { a.currentTime = ms; }), (total * k) / 7 - (k === 7 ? 1 : 0));
        await page.screenshot({ path: `e2e/report/look/close-${k}.png` });
      }
    });
  });

  test('просмотр из Ленты: два Esc подряд во время ухода закрывают его один раз — Галерея остаётся открытой', async ({ page }) => {
    await status(page);
    await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: { games: [{ id: 'Starfall_Inn', total: 3, frames: FRAMES }] } }));
    await mockGallery(page);
    await openLibrary(page);
    await menu(page, 'Галерея');
    await page.locator('.feed-open:visible').first().click();
    await expect(page.locator('.gallery-view:not(.gallery-ghost)')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery-view')).toHaveCount(0);
    await page.waitForTimeout(600);
    await expect(page.locator('.lib-tabs:visible [role="tab"]', { hasText: 'Лента' })).toBeVisible();
  });

  test('«Теги» и кнопки раздела — в ряду вкладок справа и в одной точке на Ленте, в поиске и на Сценах; отдельного ряда под вкладками нет', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await status(page);
    await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: { games: [{ id: 'Starfall_Inn', total: 3, frames: FRAMES }] } }));
    await page.route(/\/api\/favorites$/, (route) => route.fulfill({ json: [] }));
    await mockScene(page, { scene });
    await openLibrary(page);
    await menu(page, 'Галерея');
    const tag = page.locator('.gallery:not(.gallery-away) .tag-tool:visible');
    const at = [];
    const rows = [];
    // Середина подписи: у вкладки и у кнопки они на одной высоте
    const middle = (loc) => loc.evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); const b = r.getBoundingClientRect(); return b.top + b.height / 2; });
    for (const name of ['Лента', 'поиск', 'Сцены']) {
      // Поиск по картинкам — не вкладка: знак в строке шапки на «Ленте»
      if (name === 'поиск') await page.locator('.header-search input').fill('кровать');
      else await page.locator('.lib-tabs:visible [role="tab"]', { hasText: name }).click();
      await expect(tag).toBeVisible();
      const [t, row] = await Promise.all([
        tag.boundingBox(),
        page.locator('.lib-tabs:visible').boundingBox(),
      ]);
      // Кнопка стоит в строке вкладок: по высоте внутри ряда, правее вкладок
      expect(t.y).toBeGreaterThanOrEqual(row.y - 1);
      // Между кнопкой и линией под рядом — воздух
      expect(row.y + row.height - t.y - t.height).toBeGreaterThanOrEqual(8);
      expect(Math.abs(await middle(page.locator('.lib-tabs:visible [role="tab"]').first()) - await middle(tag))).toBeLessThanOrEqual(1);
      expect(t.x).toBeGreaterThan(row.x + row.width - 1);
      at.push(t.y);
      rows.push(row.height);
    }
    // «Избранное» — вкладка без кнопок: ряд той же высоты, содержимое под ним не прыгает
    await page.locator('.lib-tabs:visible [role="tab"]', { hasText: 'Избранное' }).click();
    await expect(tag).toHaveCount(0);
    rows.push((await page.locator('.lib-tabs:visible').boundingBox()).height);
    expect(Math.max(...rows) - Math.min(...rows)).toBeLessThan(1);
    // Доли пикселя при округлении не в счёт: прыжок, на который жаловались, был 5 px
    expect(Math.max(...at) - Math.min(...at)).toBeLessThan(1);
  });

  test('«Сцена» и «Похожие» на плитке Поиска — как на кадре в Ленте: скрыты, пока нет мыши, квадраты по 36 px', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await status(page);
    await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: { games: [{ id: 'Starfall_Inn', total: 3, frames: FRAMES }] } }));
    await page.route(/\/api\/pictures\/search\?/, (route) => route.fulfill({ json: { games: 1, results: [{ game: 'Starfall_Inn', file: 'p1.png', scene: { key: 'events/00001/x', n: 0, title: 'x' } }], more: false } }));
    await mockGallery(page);
    await mockScene(page, { scene });
    await openLibrary(page);
    await menu(page, 'Галерея');
    await page.locator('.header-search input').fill('inn');
    const tile = page.locator('.pics-tile').first();
    await expect(tile).toBeVisible();
    const acts = tile.locator('.pic-acts');
    await expect(acts).toHaveCSS('opacity', '0');
    await tile.hover();
    await expect(acts).toHaveCSS('opacity', '1');
    for (const b of await acts.locator('.pic-act').all()) {
      const box = await b.boundingBox();
      expect(Math.round(box.height)).toBe(36);
    }
  });
});
