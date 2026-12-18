import { test, expect, openLibrary, menu, openSettingsTab } from '../fixtures.js';

// «Надёжность»: сторож в «Уведомлениях» и «когда сайт отвечал» в «Задачах». Ответы сервера подставные: в демо OFFLINE, а проверяется
// то, что рисует интерфейс и о чём он просит сервер; наружу ничего не уходит

async function openTab(page, tab) {
  await menu(page, 'Настройки');
  await expect(page.locator('.settings-content')).toBeVisible();
  await openSettingsTab(page, tab);
}

test.describe('настройки: надёжность', () => {
  test('«Уведомления»: адрес сторожа не задан — подсказка и ни одной проверки; задан — «Проверить» показывает ответ, адрес в странице не виден', async ({ page }) => {
    let checks = 0;
    let set = false;
    await page.route(/\/api\/settings$/, async (route) => {
      const real = await (await route.fetch()).json();
      route.fulfill({ json: { ...real, watchdog: { set, fromEnv: false, tail: '' } } });
    });
    await page.route(/\/api\/settings\/watchdog\/check$/, (route) => { checks++; route.fulfill({ json: { ok: false, status: 502 } }); });
    await openLibrary(page);
    await openTab(page, 'Уведомления');
    const field = page.locator('[data-secret="watchdog"]');
    await expect(field).toContainText('Сторож');
    await expect(field.locator('.set-status')).toHaveText('Адрес не задан — ничего не отправляется');
    await expect(page.locator('.set-row button', { hasText: 'Проверить' })).toHaveCount(0);
    expect(checks).toBe(0);
    // Задали: приходит «задан», появляется кнопка
    set = true;
    await page.route(/\/api\/settings\/watchdog$/, (route) => route.fulfill({ json: { set: true, fromEnv: false, tail: '' } }));
    await field.locator('.set-form input').fill('https://hc-ping.example/00000000-secret');
    await page.route(/\/api\/settings\/watchdog$/, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      route.fulfill({ json: { ...(await (await page.request.get('/api/settings')).json()), watchdog: { set: true, fromEnv: false, tail: '' } } });
    });
    await field.locator('.set-form .set-submit').click();
    await expect(field.locator('.set-status')).toHaveText('Адрес задан');
    await expect(page.locator('body')).not.toContainText('00000000-secret');
    await page.locator('.set-row button', { hasText: 'Проверить' }).click();
    await expect(page.locator('.toast.show')).toContainText('Сторож не ответил: ответ 502');
    expect(checks).toBe(1);
  });

  test('«Задачи»: у сайта видно, когда отвечал нормально и с какого времени не отвечает', async ({ page }) => {
    const NOW = Date.now();
    await page.route(/\/api\/settings\/services(\?fresh=1)?$/, async (route) => {
      const real = await (await route.fetch()).json();
      route.fulfill({ json: { ...real, sites: [
        { site: 'itch', today: 3, back: 1, cap: 300, crawl: 0, crawlCap: 300, week: 20, lastOk: NOW - 5 * 3600e3, failingSince: NOW - 3 * 3600e3, lastError: { at: NOW - 600e3, what: 'timeout' } },
        { site: 'vndb', today: 1, back: 0, cap: 300, crawl: 0, crawlCap: 300, week: 4, lastOk: NOW - 600e3, failingSince: 0, lastError: { at: NOW - 86400e3, what: '503' } },
      ] } });
    });
    await openLibrary(page);
    await openTab(page, 'Задачи');
    await page.locator('.svc-item-head', { has: page.locator('.svc-item-name', { hasText: 'Запросы к сайтам' }) }).click();
    const body = page.locator('[data-section="sites"]');
    await expect(body).toContainText('itch.io');
    await expect(body).toContainText('не отвечает с');
    await expect(body).toContainText('таймаут');
    await expect(body).toContainText('отвечал нормально');
    await expect(body).toContainText('последняя ошибка');
    await expect(body).toContainText('ответ 503');
  });
});
