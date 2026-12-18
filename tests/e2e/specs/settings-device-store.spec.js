import { test, expect, openLibrary, menu, openSettingsTab } from '../fixtures.js';
import { seedStore, storeOf } from '../galleryStore.js';

// «Вид и игра» → «Сохранено на устройстве: N МБ» и «Очистить» (SettingsModal DeviceStore): число — учёт хранилища картинок
// галереи в браузере, очистка берёт только его. Настройки устройства (localStorage) остаются. Как это переживает открытая
// галерея и что файлы потом снова идут с сервера — gallery-device.spec.js

const MB = 1024 * 1024;

test.describe('настройки: «Сохранено на устройстве»', () => {
  test('число из хранилища, поиск находит строку; «Очистить» — хранилище пусто, число 0, настройки устройства на месте', async ({ page }) => {
    await openLibrary(page);
    await seedStore(page, 240 * MB);
    await menu(page, 'Настройки');
    await expect(page.locator('.settings-content')).toBeVisible();

    // Поиск настроек ведёт к строке и подсвечивает её: название — без числа
    const find = page.locator('.set-top .set-find-input');
    await find.fill('сохранено на устройстве');
    const hit = page.locator('.set-hit', { hasText: 'Сохранено на устройстве' });
    await expect(hit.locator('.set-hit-where')).toHaveText('Моё, Вид и игра');
    await hit.click();
    await expect(page.locator('.settings-tab.active')).toContainText('Вид и игра');
    await expect(page.locator('.set-line.set-found', { hasText: 'Сохранено на устройстве' })).toBeInViewport();

    const row = page.locator('[data-section="device-store"]');
    await expect(row.locator('.set-stored')).toHaveText('Сохранено на устройстве: 240 МБ');
    await expect(row.locator('.set-hint')).toHaveText(/^Картинки галереи/);
    const clear = row.getByRole('button', { name: 'Очистить' });
    await expect(clear).toBeEnabled();
    // Подсветка от поиска сошла — снимок строки как она есть
    await expect(page.locator('.set-found')).toHaveCount(0, { timeout: 5000 });
    await page.screenshot({ path: 'e2e/report/device-store/desktop.png' });

    // Без окна подтверждения: стирается только то, что снова придёт с сервера
    await clear.click();
    await expect(row.locator('.set-stored')).toHaveText('Сохранено на устройстве: 0 МБ');
    await expect(row.getByRole('status')).toHaveText('Освобождено 240 МБ');
    await expect(clear).toBeDisabled();
    await expect(page.locator('.confirm-actions')).toHaveCount(0);
    expect(await storeOf(page)).toEqual({ files: 0, meta: 0, bytes: 0 });
    // Выборы этого устройства (localStorage; их ставит fixtures.js) — на месте
    expect(await page.evaluate(() => [localStorage.getItem('rpg_gallery_work'), localStorage.getItem('rpg_scenes_nospoil'), localStorage.getItem('mimikin_coach_seen')]))
      .toEqual(['server', '0', expect.stringContaining('words')]);
    await page.screenshot({ path: 'e2e/report/device-store/desktop-cleared.png' });

    // Окно открыли снова — число считается заново и по-прежнему 0
    await expect(async () => {
      await page.keyboard.press('Escape');
      await expect(page.locator('.settings-content')).toHaveCount(0, { timeout: 1000 });
    }).toPass({ timeout: 8000 });
    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Вид и игра');
    await expect(page.locator('[data-section="device-store"] .set-stored')).toHaveText('Сохранено на устройстве: 0 МБ');
  });
});
