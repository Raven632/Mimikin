import { test, expect } from '../fixtures.js';
import { mockFeed, openFeed, demoIds } from '../feedMock.js';

// Повторный вход в ленту: прошлая лента — сразу, из памяти вкладки, а свежая приходит в фоне и не подменяет показанную
// (иначе лента прыгнет под пальцем). Кадр ленты просит у сервера /image с near=0: соседей альбома лента не использует
test('лента: повторный вход показывает прошлую ленту до ответа сервера и не подменяет её свежей', async ({ page }) => {
  const ids = await demoIds(page, 3);
  const seen = await mockFeed(page, { ids });
  await openFeed(page);
  const order = () => page.locator('.gallery.feed .feed-game').evaluateAll((els) => els.map((e) => e.querySelector('.feed-frame')?.dataset.game));
  const first = await order();
  expect(first.length).toBe(3);
  expect(seen.feeds.length).toBe(1);

  // Новая лента придёт в другом порядке и с задержкой: показанная до её прихода обязана совпасть с прошлой
  let release;
  const held = new Promise((r) => { release = r; });
  await page.unroute(/\/api\/pictures\/feed(\?.*)?$/);
  await page.route(/\/api\/pictures\/feed(\?.*)?$/, async (route) => {
    seen.feeds.push(new URL(route.request().url()));
    await held;
    await route.fulfill({ json: { games: [...ids].reverse().map((id) => ({ id, total: 3, frames: [{ file: `${id}-p0.png`, w: 16, h: 9, key: 'loose' }] })) } });
  });
  await page.keyboard.press('Escape');
  await expect(page.locator('.gallery.feed')).toHaveCount(0);
  await page.locator('.nav-tab', { hasText: 'Галерея' }).click();
  await expect(page.locator('.feed-frame').first()).toBeVisible();
  expect(await order()).toEqual(first);
  await expect.poll(() => seen.feeds.length).toBe(2);
  release();
  // Свежий ответ пришёл, а показанная лента осталась прежней
  await page.waitForTimeout(300);
  expect(await order()).toEqual(first);
});

test('лента: кадр с сервера просит /image без соседей (near=0)', async ({ page }) => {
  const ids = await demoIds(page, 3);
  const asked = [];
  page.on('request', (r) => { if (/\/api\/gallery\/[^/]+\/image\?/.test(r.url())) asked.push(r.url()); });
  await mockFeed(page, { ids });
  await openFeed(page);
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  expect(asked.every((u) => new URL(u).searchParams.get('near') === '0')).toBe(true);
});
