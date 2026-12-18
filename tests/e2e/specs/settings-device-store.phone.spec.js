import { test, expect, openLibrary, menu } from '../fixtures.js';
import { seedStore, storeOf } from '../galleryStore.js';

// «Сохранено на устройстве» на телефоне (390 точек, как iPhone 12–16): строка, число и «Очистить» помещаются, окно не уезжает вбок.
// Что считается и что стирается — settings-device-store.spec.js

const MB = 1024 * 1024;

test('телефон: «Сохранено на устройстве» помещается в 390 точек; «Очистить» — 0 МБ и «Освобождено 240 МБ», выборы устройства на месте', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openLibrary(page);
  await seedStore(page, 240 * MB);
  await menu(page, 'Настройки');
  await page.locator('.settings-row[data-key="look"]').tap();
  const row = page.locator('[data-section="device-store"]');
  await row.scrollIntoViewIfNeeded();
  await expect(row.locator('.set-stored')).toHaveText('Сохранено на устройстве: 240 МБ');
  const clear = row.getByRole('button', { name: 'Очистить' });
  for (const el of [row, row.locator('.set-stored'), row.locator('.set-hint'), clear]) {
    const b = await el.boundingBox();
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(390);
  }
  // Число — на одной строке с подписью и не переносится по частям; кнопка под текстом, как у «Подсказок»
  const [label, n, hint] = [await row.locator('.set-label').boundingBox(), await row.locator('.set-stored-n').boundingBox(), await row.locator('.set-hint').boundingBox()];
  expect(Math.abs(n.y - label.y)).toBeLessThan(5);
  expect(n.height).toBeLessThan(30);
  expect((await clear.boundingBox()).y).toBeGreaterThan(hint.y + hint.height - 1);
  // Кнопка — с зоной касания не меньше 40 точек
  expect((await clear.boundingBox()).height).toBeGreaterThanOrEqual(40);
  expect(await page.locator('.settings-content').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: 'e2e/report/device-store/phone.png' });

  await clear.tap();
  await expect(row.locator('.set-stored')).toHaveText('Сохранено на устройстве: 0 МБ');
  await expect(row.getByRole('status')).toHaveText('Освобождено 240 МБ');
  await expect(clear).toBeDisabled();
  expect(await storeOf(page)).toEqual({ files: 0, meta: 0, bytes: 0 });
  expect(await page.evaluate(() => [localStorage.getItem('rpg_gallery_work'), localStorage.getItem('mimikin_coach_seen')])).toEqual(['server', expect.stringContaining('words')]);
  expect(await page.locator('.settings-content').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: 'e2e/report/device-store/phone-cleared.png' });
});
