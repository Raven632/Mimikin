import { test, expect, openLibrary, openGame } from '../fixtures.js';

// Вкладка «Кто есть кто» стоит в ряду вместе с остальными с первого кадра: список игр несёт hasPeople (games.people_n, people.js noteCount),
// ответ людей вкладке не нужен. Ответ держим навсегда — вкладка всё равно на месте

const withFlag = (page, flag) => page.route(/\/api\/games(\?.*)?$/, async (route) => {
  const res = await route.fetch();
  const list = await res.json();
  await route.fulfill({ response: res, json: list.map((g) => (g.id === 'Starfall_Inn' ? { ...g, hasPeople: flag } : g)) });
});

test.describe('«Кто есть кто»: вкладка сразу', () => {
  test('hasPeople: true — вкладка в ряду, пока людей ещё не прислали; false — вкладки нет и места под неё нет', async ({ page }) => {
    await page.route(/\/api\/people\/Starfall_Inn(\?.*)?$/, () => {});
    await withFlag(page, true);
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await expect(page.locator('#tab-people')).toBeVisible();
    await expect(page.locator('.modal-tab-hold')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.unroute(/\/api\/games(\?.*)?$/);
    await withFlag(page, false);
    await page.reload();
    await openGame(page, 'Starfall Inn');
    await expect(page.locator('#tab-overview')).toBeVisible();
    await expect(page.locator('#tab-people')).toHaveCount(0);
    await expect(page.locator('.modal-tab-hold')).toHaveCount(0);
  });
});
