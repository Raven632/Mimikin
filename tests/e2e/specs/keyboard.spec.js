import { test, expect, openLibrary, openGame } from '../fixtures.js';

test.describe('клавиатура', () => {
  test('«?» — окно клавиш, Escape закрывает; в поле поиска «?» — просто символ', async ({ page }) => {
    await openLibrary(page);
    await page.keyboard.press('Shift+Slash');
    await expect(page.locator('.keys-content')).toBeVisible();
    // Строки «D — к делу» в этой сборке нет
    await expect(page.locator('.keys-row')).toHaveCount(19);
    await expect(page.locator('.keys-row', { has: page.locator('kbd', { hasText: /^D$/ }) })).toHaveCount(0);
    await expect(page.locator('.keys-row', { has: page.locator('kbd', { hasText: /^P$/ }) })).toContainText('сердечко');
    await expect(page.locator('.keys-row', { has: page.locator('kbd', { hasText: /^F$/ }) })).toContainText('во весь экран');
    // Не только клавиши: колесо и правая кнопка плеера сцены, касание двумя пальцами — подписаны словами
    await expect(page.locator('.keys-row kbd', { hasText: 'Колесо мыши' })).toHaveCount(1);
    await expect(page.locator('.keys-row', { hasText: 'Правая кнопка' })).toContainText('картинка без текста');
    await expect(page.locator('.keys-row', { hasText: 'Два пальца' })).toContainText('то же, что H');
    await page.keyboard.press('Escape');
    await expect(page.locator('.keys-content')).toHaveCount(0);

    await page.locator('.search-box input').click();
    await page.keyboard.type('?');
    await expect(page.locator('.keys-content')).toHaveCount(0);
    await expect(page.locator('.search-box input')).toHaveValue('?');
  });

  test('«/» ставит курсор в поиск, Escape в поле его очищает', async ({ page }) => {
    await openLibrary(page);
    await page.keyboard.press('/');
    await expect(page.locator('.search-box input')).toBeFocused();
    await page.keyboard.type('frost');
    await expect(page.locator('.library > .game-card')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('.search-box input')).toHaveValue('');
  });

  test('окно игры: фокус внутри, Tab не уходит к карточкам за окном', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    for (let i = 0; i < 25; i++) await page.keyboard.press('Tab');
    const inside = await page.evaluate(() => !!document.activeElement?.closest('.modal-content'));
    expect(inside).toBe(true);
  });
});
