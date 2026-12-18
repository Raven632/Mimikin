import { test, expect } from '../fixtures.js';

// Код сканируют телефоном с экрана компьютера, поэтому на самом телефоне строки «Открыть на телефоне» нет: ни в меню, ни в окне «Вместе»
test('на телефоне нет «Открыть на телефоне» — ни в меню, ни в окне «Вместе»', async ({ page }) => {
  await page.goto('/');
  await page.locator('.header-menu-btn').click();
  await expect(page.locator('.header-menu-item', { hasText: 'Настройки' })).toBeVisible();
  await expect(page.locator('.header-menu-item', { hasText: 'Открыть на телефоне' })).toHaveCount(0);
  await page.locator('.header-menu-item', { hasText: 'Вместе' }).click();
  const hub = page.locator('[data-together-hub]');
  await expect(hub.locator('[data-hub="join"]')).toBeVisible();
  await expect(hub.locator('[data-hub="phone"]')).toBeHidden();
});
