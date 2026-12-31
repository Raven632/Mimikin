import { test, expect } from '../fixtures.js';
import { openWall, tile, stacks, inView } from '../nearMock.js';

// Стопки похожих картинок на телефоне: два столбца, подпись и «Свернуть» помещаются в одну строку, нажатие пальцем
for (const width of [390, 360]) {
  test(`стопка на телефоне ${width}: раскрыть, посмотреть, вернуться, свернуть`, async ({ page }) => {
    await page.setViewportSize({ width, height: 664 });
    await openWall(page);
    await expect(stacks(page)).toHaveCount(2);
    const grid = await page.locator('.gallery-grid').boundingBox();
    // Вторая плитка ряда со стопкой — той же ширины и на той же высоте: стопка сетку не раздвигает
    const [a, b] = [await tile(page, 'c2').boundingBox(), await tile(page, 'c11').boundingBox()];
    expect([Math.round(a.y), Math.round(a.width), Math.round(a.height)]).toEqual([Math.round(b.y), Math.round(b.width), Math.round(b.height)]);
    await stacks(page).first().tap();
    await expect(page.locator('.near-open')).toHaveCount(9);
    const cap = page.locator('.near-open .near-cap').first();
    const box = await cap.boundingBox();
    expect(box.height).toBeLessThanOrEqual(44);
    expect(box.x + box.width).toBeLessThanOrEqual(grid.x + grid.width + 1);
    const [n, fold] = [await cap.locator('.near-n').boundingBox(), await cap.locator('.near-fold').boundingBox()];
    expect(n.x + n.width).toBeLessThan(fold.x);
    expect(fold.x + fold.width).toBeLessThanOrEqual(box.x + box.width + 1);
    // Зона касания «Свернуть» — не меньше 44 точек
    const area = await cap.locator('.near-fold').evaluate((el) => { const s = getComputedStyle(el, '::after'); return [parseFloat(s.width), parseFloat(s.height)]; });
    expect(Math.min(...area)).toBeGreaterThanOrEqual(43.5);
    // Просмотр картинки внутри и обратно
    await tile(page, 'c8').tap();
    await expect(page.locator('.gallery-view')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery-view')).toHaveCount(0);
    await expect(tile(page, 'c8')).toBeFocused();
    expect(await inView(tile(page, 'c8'))).toBe(true);
    // Свернули снизу — стопка на экране
    const last = page.locator('.near-fold').last();
    await last.scrollIntoViewIfNeeded();
    await last.tap();
    await expect(page.locator('.near-open')).toHaveCount(0);
    expect(await inView(stacks(page).first())).toBe(true);
    // Ничего не торчит за край экрана
    expect(await page.locator('.gallery').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });
}

// Шапка на телефоне — липкая строка поверх сетки: стопку и плитку подводим под неё, а не за неё
test('стопки под липкой строкой: свернули сверху — стопка не остаётся за строкой; ушли в «Сцены» и вернулись — раскрытое раскрыто', async ({ page }) => {
  await openWall(page, { extra: [{ key: 'events/00001/Talk', kind: 'cg', w: 816, h: 624, files: ['c90.png'], cover: 'c90.png', script: true, sum: { l: 5, p: 1, w: [] } }] });
  const gallery = page.locator('.gallery');
  const top = (loc) => loc.evaluate((el) => el.getBoundingClientRect().top);
  await stacks(page).first().tap();
  await expect(page.locator('.near-open')).toHaveCount(9);
  // Верх первой плитки уехал за строку, а её «Свернуть» — на виду
  const under = await tile(page, 'c2').evaluate((el) => { const g = el.closest('.gallery'); g.scrollTop += el.getBoundingClientRect().top - 20; return el.getBoundingClientRect().top; });
  expect(Math.round(under)).toBe(20);
  await page.locator('.near-fold').first().tap();
  await expect(page.locator('.near-open')).toHaveCount(0);
  expect(await inView(stacks(page).first())).toBe(true);
  // Посреди списка: другой раздел — с начала, обратно — тоже с начала, стопка раскрыта, как оставили
  await stacks(page).first().tap();
  await expect(page.locator('.near-open')).toHaveCount(9);
  await gallery.evaluate((el) => { el.scrollTop = 700; });
  const sections = page.locator('.gallery-row .gallery-source');
  await sections.filter({ hasText: 'Сцены' }).tap();
  await expect(page.locator('.scene-tile')).toHaveCount(1);
  await sections.filter({ hasText: 'Картинки' }).tap();
  await expect(page.locator('.near-open')).toHaveCount(9);
  expect(await gallery.evaluate((el) => el.scrollTop)).toBe(0);
  expect(await top(tile(page, 'c0'))).toBeGreaterThan(52);
  await expect(page.locator('.near-stack')).toHaveCount(1);
});

test('телефон лёжа: вернулись из просмотра высокой плитки — её верх не под строкой', async ({ page }) => {
  await page.setViewportSize({ width: 750, height: 380 });
  await openWall(page, { extra: Array.from({ length: 12 }, (_, i) => ({ key: `p${i}`, kind: 'portrait', w: 460, h: 620, files: [`p${i}.png`], cover: `p${i}.png` })) });
  await expect(page.locator('.gallery-row')).toBeVisible();
  await page.locator('.gallery-tabs .chip', { hasText: 'Персонажи' }).tap();
  await tile(page, 'p7').tap();
  await expect(page.locator('.gallery-view')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tile(page, 'p7')).toBeFocused();
  expect(await inView(tile(page, 'p7'))).toBe(true);
});
