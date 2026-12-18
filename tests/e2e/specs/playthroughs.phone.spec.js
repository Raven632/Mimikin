import { test, expect, openLibrary, openGame, openTab } from '../fixtures.js';

// Телефон (390 px): переключатель «Пути» листается вбок и не вылезает за край, цели не меньше 44 px, разрыв переносится,
// прохождения ответа в «Выборах» — строкой под ним

const HOUR = 3_600_000;
const T0 = Date.now() - 20 * HOUR;
const at = (h) => T0 + h * HOUR;
const PATH = [
  { id: 's1', at: at(1), kind: 'start', how: 'new', label: 'The Forest', map: 'The Forest', line: 'r1' },
  { id: 'b', at: at(1.1), kind: 'map', label: 'The Forest', mapId: 3, line: 'r1', playtime: 10 },
  { id: 's2', at: at(10), kind: 'start', how: 'new', label: 'The Forest', map: 'The Forest', line: 'r2' },
  { id: 'f', at: at(10.1), kind: 'map', label: 'The Forest', mapId: 3, line: 'r2', again: true, playtime: 20 },
  { id: 's3', at: at(11), kind: 'start', how: 'load', label: 'Sand City', map: 'A Very Long Place Name Of The Sand City Outskirts', line: 'r2', playtime: 50400 },
  { id: 'j', at: at(11.1), kind: 'map', label: 'Sand City', mapId: 12, line: 'r2', playtime: 50500 },
];
const LINES = { now: 'r2', lines: [
  { id: 'r2', n: 2, from: at(10), to: at(11.1), playtime: 50500, count: 4 },
  { id: 'r1', n: 1, from: at(1), to: at(1.1), playtime: 14 * 3600, count: 2 },
  { id: 'r0', n: 3, from: at(0), to: at(0), playtime: 3600, count: 1 },
  { id: 'legacy', n: 0, from: at(0), to: at(0), playtime: 0, count: 1 },
] };
const CHOICES = [{
  key: 'm3e5p0:4', label: 'Помочь ей?', map: 'The Forest', asked: 2, point: 'p1', partial: false,
  options: [{ text: 'Да', picked: 1, runs: [1] }, { text: 'Нет', picked: 1, runs: [2], now: true }],
}];

test.describe('прохождения игрока, телефон', () => {
  test('Прохождения игрока: «Путь» — переключатель листается вбок, кнопки от 44 px, разрыв переносится; «Выборы» — прохождения строкой под ответом', async ({ page }) => {
    await page.route(/\/api\/marks\/Ember_and_Frost$/, (route) => route.fulfill({ json: [{ id: 'm1', kind: 'own', label: 'Перед боссом', map: 'Hall', at: at(10.4), thumb: false }] }));
    await page.route(/\/api\/journal\/Ember_and_Frost(\?.*)?$/, (route) => route.fulfill({ json: PATH }));
    await page.route(/\/api\/journal\/Ember_and_Frost\/lines$/, (route) => route.fulfill({ json: LINES }));
    await page.route(/\/api\/journal\/Ember_and_Frost\/choices$/, (route) => route.fulfill({ json: CHOICES }));
    await page.route(/\/api\/journal\/Ember_and_Frost\/room$/, (route) => route.fulfill({ json: null }));
    await page.route(/\/api\/journal\/Ember_and_Frost\/endings$/, (route) => route.fulfill({ json: { total: 7 } }));
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await openTab(page, 'Путь');
    const runs = page.locator('.path-runs');
    await expect(runs.locator('.path-run')).toHaveCount(5);
    // Одна строка с прокруткой: ряд не шире экрана, а содержимое шире
    const box = await runs.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(await runs.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    for (const b of await runs.locator('.path-run').all()) expect((await b.boundingBox()).height).toBeGreaterThanOrEqual(43.5);
    // Разрыв: черта скрыта, время на своей строке, текст не выходит за край
    const brk = page.locator('.path-break').nth(1);
    await expect(brk).toContainText('Загружен сейв');
    await expect(brk.locator('i')).toBeHidden();
    const [bb, tb] = await Promise.all([brk.boundingBox(), brk.locator('> small').boundingBox()]);
    expect(bb.x + bb.width).toBeLessThanOrEqual(390);
    expect(tb.y).toBeGreaterThan(bb.y + 10);

    await openTab(page, 'Выборы');
    const row = page.locator('.br-a.now');
    await expect(row.locator('.br-runs')).toHaveText('сейчас');
    const [rb, ub] = await Promise.all([row.boundingBox(), row.locator('.br-runs').boundingBox()]);
    expect(ub.y).toBeGreaterThan(rb.y + 10);
    expect(rb.height).toBeGreaterThanOrEqual(43.5);
  });
});
