import { test, expect, openLibrary, openGame, openTab } from '../fixtures.js';

// «Файлы» в окне игры (только владельцу) — раздел «Сведений» в конце «Обзора»: настоящее дерево папки демо-игры, предпросмотр картинки и текста, ничего не пишется

test.describe('окно игры: файлы', () => {
  test('дерево по папкам, картинка и JSON в предпросмотре; запросы только на чтение', async ({ page }) => {
    const writes = [];
    page.on('request', (req) => { if (req.url().includes('/api/game-files/') && req.method() !== 'GET') writes.push(req.method()); });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Сведения');
    const files = page.locator('[data-testid=game-files]');
    const row = (name) => files.locator('.gf-row', { hasText: name }).first();
    await expect(row('www')).toBeVisible();
    await expect(row('package.json')).toBeVisible();
    // Папки раньше файлов
    const names = await files.locator('.gf-name').allTextContents();
    expect(names.indexOf('www')).toBeLessThan(names.indexOf('package.json'));
    await row('www').click();
    await row('img').click();
    await row('pictures').click();
    await row('scene_1.png').click();
    const image = files.locator('.gf-image');
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((el) => el.naturalWidth)).toBeGreaterThan(0);
    await row('data').click();
    await row('System.json').click();
    await expect(files.locator('.gf-text')).toContainText('"gameTitle": "Starfall Inn"');
    // Свернули папку — её содержимого в списке нет
    await row('pictures').click();
    await expect(row('scene_1.png')).toHaveCount(0);
    expect(writes).toEqual([]);
  });

  test('раздела «Файлы» у человека нет, а у владельца вкладки «Файлы» больше нет', async ({ page }) => {
    await page.route(/\/api\/me$/, async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), isOwner: false } });
    });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await expect(page.locator('.modal-content .modal-tab', { hasText: 'Файлы' })).toHaveCount(0);
    await openTab(page, 'Сведения');
    await expect(page.locator('.modal-content .modal-src, .modal-content .info-grid').first()).toBeVisible();
    await expect(page.locator('.modal-content .modal-files')).toHaveCount(0);
  });
});
