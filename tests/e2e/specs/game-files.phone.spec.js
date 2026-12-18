import { test, expect, openLibrary, openGame } from '../fixtures.js';

// На телефоне (390 px): «Файлы» — раздел «Сведений» в конце «Обзора»; предпросмотр над деревом

test('телефон: раздел «Файлы» достижим, предпросмотр стоит над деревом и ничего не вылезает за экран', async ({ page }) => {
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  const files = page.locator('[data-testid=game-files]');
  await files.scrollIntoViewIfNeeded();
  const www = files.locator('.gf-row', { hasText: 'www' }).first();
  await expect(www).toBeVisible();
  await www.click();
  await files.locator('.gf-row', { hasText: 'data' }).first().click();
  await files.locator('.gf-row', { hasText: 'System.json' }).first().click();
  const preview = files.locator('.gf-side');
  await expect(files.locator('.gf-text')).toBeVisible();
  const [p, tree] = await Promise.all([preview.boundingBox(), files.locator('.gf-tree').boundingBox()]);
  expect(p.y).toBeLessThan(tree.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
