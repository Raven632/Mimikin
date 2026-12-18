import { test, expect } from '../fixtures.js';
import { mockFeed, openFeed, framesOf } from '../feedMock.js';

// Лента большой библиотеки рисуется частями: сначала 25 глав (около сотни картинок), следующие — когда до конца нарисованного
// остаётся пара экранов; «Ещё круг» — только когда нарисованы все. Библиотеку на 60 игр подставляем: в демо-библиотеке их 16
test('лента: сначала 25 глав, остальные дорисовываются при прокрутке; конец ленты — после всех', async ({ page }) => {
  const real = await (await page.request.get('/api/games')).json();
  const games = Array.from({ length: 60 }, (_, i) => ({ ...real[i % real.length], id: `${real[i % real.length].id}_${i}`, title: `Игра ${i + 1}` }));
  await page.route(/\/api\/games$/, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: games }) : route.fallback()));
  const ids = games.map((g) => g.id);
  await mockFeed(page, { ids, plain: { games: ids.map((id) => ({ id, total: 4, frames: framesOf(id, 4) })) } });
  await openFeed(page);
  const chapters = page.locator('.gallery.feed .feed-game');
  await expect(chapters).toHaveCount(25);
  await expect(page.locator('.feed-end')).toHaveCount(0);
  // Листаем вниз, пока не нарисуются все: каждый раз — к последней нарисованной главе
  await expect(async () => {
    await page.locator('.gallery.feed').evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    await expect(chapters).toHaveCount(60, { timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  await expect(page.locator('.feed-end')).toBeVisible();
  // Главы не повторяются и идут без пропусков: каждая игра — один раз
  const shown = await chapters.locator('.feed-frame').evaluateAll((els) => [...new Set(els.map((e) => e.dataset.game))]);
  expect(shown.sort()).toEqual([...ids].sort());
});
