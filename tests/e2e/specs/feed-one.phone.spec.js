import { test, expect, expectBlurred } from '../fixtures.js';
import { demoIds, mockFeed, openFeed } from '../feedMock.js';

// «По одному» (Лента на телефоне, вариант «Свои места»): строка игры сверху и строка кнопок снизу всегда на месте, кадр целиком
// между ними; свайп вверх — следующий кадр, вбок — альбом игры; двойной тап ставит сердечко; лёжа — полоса справа
const one = (page) => page.locator('.feed .gallery-tools .feed-switch', { hasText: 'По одному' });
async function start(page) {
  const ids = await demoIds(page);
  const seen = await mockFeed(page, { ids });
  await openFeed(page, { phone: true });
  await one(page).locator('input').check();
  await expect(page.locator('.feed-one')).toBeVisible();
  return { ids, seen };
}
// Прокрутка дорожки на n слайдов — как жест; scroll-snap держит кадр
const scrollBy = (page, n) => page.locator('.one-track').evaluate((el, k) => { el.scrollTop += k * el.clientHeight; }, n);

test.describe('телефон: «По одному»', () => {
  test('строка игры сверху с «1 из 3», кнопки снизу; кадр целиком между ними; прокрутка меняет кадр и игру', async ({ page }) => {
    const { ids } = await start(page);
    await expect(page.locator('.one-pos')).toHaveText('1 из 3');
    const top = await page.locator('.one-top').boundingBox();
    const bot = await page.locator('.one-bot').boundingBox();
    const pic = await page.locator('.one-slide:first-child .one-pic img').boundingBox();
    expect(pic.y).toBeGreaterThanOrEqual(top.y + top.height - 1);
    expect(pic.y + pic.height).toBeLessThanOrEqual(bot.y + 1);
    expect(top.height).toBeGreaterThanOrEqual(56);
    expect(bot.height).toBeGreaterThanOrEqual(64);
    for (const sel of ['.one-btn', '.one-scene']) for (const b of await page.locator(`.one-bot ${sel}, .one-top ${sel}`).all()) {
      const box = await b.boundingBox();
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    const first = await page.locator('.one-name').textContent();
    await scrollBy(page, 1);
    await expect(page.locator('.one-pos')).toHaveText('2 из 3');
    await scrollBy(page, 2);
    await expect(page.locator('.one-pos')).toHaveText('1 из 3');
    expect(await page.locator('.one-name').textContent()).not.toBe(first);
    expect(ids.length).toBe(3);
  });

  test('двойной тап ставит сердечко, следующий двойной снимает; быстрые тапы и кнопка не расходятся', async ({ page }) => {
    const { seen } = await start(page);
    const heart = page.locator('.one-heart');
    await expect(heart).toHaveAttribute('aria-pressed', 'false');
    const box = await page.locator('.one-track').boundingBox();
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const double = async () => { await page.touchscreen.tap(at.x, at.y); await page.touchscreen.tap(at.x, at.y); };
    await double();
    await expect(heart).toHaveAttribute('aria-pressed', 'true');
    expect(seen.favs.length).toBe(1);
    await page.screenshot({ path: 'e2e/report/fix1130/double-liked.png' });   // для глаз владельца (папка не в git)
    await page.waitForTimeout(500);
    await double();
    await expect(heart).toHaveAttribute('aria-pressed', 'false');
    await page.screenshot({ path: 'e2e/report/fix1130/double-unliked.png' });
    expect(seen.favs.length).toBe(1);
    expect(seen.unfavs.length).toBe(1);
    // Две пары тапов без пауз: поставить и тут же снять — один PUT и один DELETE, в конце сердечко пустое
    await page.waitForTimeout(500);
    await double();
    await double();
    await expect.poll(() => seen.unfavs.length).toBe(2);
    expect(seen.favs.length).toBe(2);
    await expect(heart).toHaveAttribute('aria-pressed', 'false');
    // Кнопка и двойной тап — одно состояние: поставили кнопкой, двойной тап снимает
    await page.waitForTimeout(500);
    await heart.tap();
    await expect(heart).toHaveAttribute('aria-pressed', 'true');
    await double();
    await expect(heart).toHaveAttribute('aria-pressed', 'false');
    expect(seen.favs.length).toBe(3);
    expect(seen.unfavs.length).toBe(3);
  });

  test('двойной тап без связи: сердечко не меняется, тост говорит почему', async ({ page }) => {
    await start(page);
    await page.route(/\/api\/favorites(\?.*)?$/, (route) => route.abort());
    const heart = page.locator('.one-heart');
    const box = await page.locator('.one-track').boundingBox();
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.touchscreen.tap(at.x, at.y);
    await page.touchscreen.tap(at.x, at.y);
    await expect(page.locator('.toast.show')).toContainText('Нет связи с сервером');
    await expect(heart).toHaveAttribute('aria-pressed', 'false');
  });

  test('строка с × лежит под шапкой, а не за ней: × на виду, нажимается и закрывает ленту', async ({ page }) => {
    await start(page);
    const x = page.locator('.one-top .one-btn').last();
    await page.screenshot({ path: 'e2e/report/fix1130/one-close.png' });
    await expect(x).toHaveAttribute('aria-label', 'Закрыть');
    const box = await x.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    const head = await page.evaluate(() => document.querySelector('header').getBoundingClientRect().bottom);
    expect(box.y).toBeGreaterThanOrEqual(head - 1);
    // В точке × лежит сама кнопка, а не шапка поверх неё
    expect(await x.evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })).toBe(true);
    await x.tap();
    await expect(page.locator('.feed-one')).toHaveCount(0);
    await expect(page.locator('.gallery.feed')).toHaveCount(0);
  });

  test('Escape закрывает «По одному» так же, как ×', async ({ page }) => {
    await start(page);
    await page.keyboard.press('Escape');
    await expect(page.locator('.feed-one')).toHaveCount(0);
  });

  test('«Лента столбиком» выключает режим и ставит столбец на тот же кадр; выбор помнится', async ({ page }) => {
    await start(page);
    await scrollBy(page, 1);
    await expect(page.locator('.one-pos')).toHaveText('2 из 3');
    await page.locator('.one-top .one-btn').first().tap();
    await expect(page.locator('.feed-one')).toHaveCount(0);
    await expect(one(page).locator('input')).not.toBeChecked();
    const shown = await page.locator('.feed-frame[data-file]').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { file: e.dataset.file, mid: r.top + r.height / 2 }; }));
    const high = await page.evaluate(() => innerHeight);
    const near = shown.filter((s) => s.mid > 0 && s.mid < high);
    expect(near.map((s) => s.file).join()).toContain('-p1.png');
    await one(page).locator('input').check();
    await page.reload();
    await openFeed(page, { phone: true, again: true });
    await expect(page.locator('.feed-one')).toBeVisible();
  });

  // Журнала вкуса без «По вкусу» нет (frontend/src/framePicks.js): кадр, на который смотрят дольше 4 секунд, отметки не шлёт
  test('через 4 секунды на кадре отметки просмотра нет: журнала вкуса в этой версии нет', async ({ page }) => {
    const { seen } = await start(page);
    await page.waitForTimeout(4600);
    expect(seen.marks).toEqual([]);
  });

  test('два пальца: кадр размыт, строки на месте, листание работает', async ({ page }) => {
    await start(page);
    await page.evaluate(() => document.querySelector('.app-container').classList.add('covers-hidden'));
    await expectBlurred(page.locator('.one-slide:first-child .one-pic img'));
    await expect(page.locator('.one-top')).toBeVisible();
    await expect(page.locator('.one-bot')).toBeVisible();
    await scrollBy(page, 1);
    await expect(page.locator('.one-pos')).toHaveText('2 из 3');
  });

  test('лёжа: полоса справа 68 px, строк нет, кадр целиком в остальном месте', async ({ page }) => {
    await start(page);
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(page.locator('.one-rail')).toBeVisible();
    await expect(page.locator('.one-top')).toHaveCount(0);
    await expect(page.locator('.one-bot')).toHaveCount(0);
    const rail = await page.locator('.one-rail').boundingBox();
    expect(Math.round(rail.width)).toBeGreaterThanOrEqual(68);
    const pic = await page.locator('.one-slide:first-child .one-pic img').boundingBox();
    expect(pic.height).toBeLessThanOrEqual(390);
    expect(pic.x + pic.width).toBeLessThanOrEqual(rail.x + 1);
    for (const b of await page.locator('.one-rail .one-btn').all()) expect((await b.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await expect(page.locator('.one-rail small')).toHaveText('1 из 3');
  });
});
