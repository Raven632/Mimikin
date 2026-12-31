import { test, expect, openLibrary, menu } from '../fixtures.js';

// «Место» на настоящем сервере с демо-библиотекой: размеры, статусы и что можно убрать
test('«Место»: полоса диска, что можно убрать — с причиной, все игры по размеру; строка открывает игру', async ({ page }) => {
  await openLibrary(page);
  await menu(page, 'Статистика');
  await page.locator('.library-tab', { hasText: 'Место' }).click();
  const panel = page.locator('.space-panel');
  await expect(panel.locator('.space-legend')).toContainText('Игры');
  await expect(panel.locator('.space-legend')).toContainText('Свободно');
  await expect(panel).toContainText('Удалённая игра и файлы игры с полки 30 дней лежат в корзине и место не освобождают');
  const section = (title) => panel.locator('.stats-section', { hasText: title });
  await expect(section('Пройдены')).toContainText('2');
  await expect(section('Брошены')).toContainText('1');
  const all = section('Все игры по размеру');
  await expect(all).toBeVisible();
  // Самая большая игра демо-библиотеки — первой
  const first = panel.locator('.audit-list').last().locator('.audit-item').first();
  await expect(first).toContainText('Sky Knight Chronicles');
  await first.click();
  await expect(page.locator('#modal-title')).toHaveText('Sky Knight Chronicles');
});

test('«Место»: все прежние версии — одной кнопкой, с вопросом; и у игры, которой уже нет', async ({ page }) => {
  // В демо-библиотеке прежних версий нет — подставляем их в ответ сервера, удаление — ловим здесь
  const GB = 1073741824;
  await page.route('**/api/games/space*', async (route) => {
    const res = await route.fetch();
    const data = await res.json();
    data.suggest.old = [{ id: 'Starfall_Inn', title: 'Starfall Inn', size: 2 * GB }, { id: 'Gone_Game', title: 'Gone Game', size: GB, gone: true }];
    await route.fulfill({ response: res, json: data });
  });
  const deleted = [];
  await page.route('**/api/games/*/old', (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    deleted.push(decodeURIComponent(route.request().url().split('/').at(-2)));
    return route.fulfill({ json: { success: true } });
  });
  await openLibrary(page);
  await menu(page, 'Статистика');
  await page.locator('.library-tab', { hasText: 'Место' }).click();
  const button = page.locator('.space-remove-all');
  await expect(button).toHaveText('Удалить все прежние версии (3 ГБ)');
  await button.click();
  await expect(page.locator('.confirm-title')).toHaveText('Удалить все прежние версии?');
  await expect(page.locator('.confirm-box')).toContainText('Игр с прежними версиями: 2');
  await page.locator('.confirm-cancel').click();
  expect(deleted).toEqual([]);
  await button.click();
  // После удаления «Место» пересчитывается — ждём и этот ответ: иначе тест кончался посреди него
  const recount = page.waitForResponse((r) => r.url().includes('/api/games/space?fresh=1'));
  await page.locator('.confirm-ok').click();
  await recount;
  expect(deleted).toEqual(['Starfall_Inn', 'Gone_Game']);
});

test('«Место»: непринятые архивы — списком с подсказкой, копии библиотеки — строкой; на телефоне ничего не вылезает', async ({ page }) => {
  // В демо-библиотеке ни того ни другого нет — подставляем в ответ сервера
  const GB = 1073741824;
  const MB = 1048576;
  await page.route('**/api/games/space*', async (route) => {
    const res = await route.fetch();
    const data = await res.json();
    expect([data.parts.failed, data.suggest.failed]).toEqual([0, []]);
    data.suggest.failed = [
      { name: 'A_Very_Long_Archive_Name_That_Does_Not_Fit_On_A_Phone_Screen_v1.2.3_Complete.7z', size: 2 * GB, at: Date.now() - 2 * 864e5 },
      { name: 'Broken.zip', size: GB, at: Date.now() - 9 * 864e5 },
    ];
    data.parts.failed = 3 * GB;
    data.parts.backups = 300 * MB;
    data.backups = { count: 10, size: 300 * MB };
    await route.fulfill({ response: res, json: data });
  });
  await openLibrary(page);
  await menu(page, 'Статистика');
  await page.locator('.library-tab', { hasText: 'Место' }).click();
  const panel = page.locator('.space-panel');
  await expect(panel.locator('.space-legend li', { hasText: 'Непринятые архивы' })).toContainText('3 ГБ');
  await expect(panel.locator('.space-legend li', { hasText: 'Копии библиотеки' })).toContainText('300 МБ');
  const title = panel.locator('.stats-section', { hasText: 'Непринятые архивы' });
  await expect(title.locator('.audit-count')).toHaveText('2');
  await expect(title.locator('.space-total')).toHaveText('3 ГБ');
  await expect(panel).toContainText('Лежат в _inbox/_failed: перенесите в _inbox, чтобы попробовать снова, или удалите там сами.');
  const rows = panel.locator('.stats-section:has-text("Непринятые архивы") + .audit-hint + .audit-list .audit-item');
  await expect(rows).toHaveCount(2);
  await expect(rows.last()).toContainText('Broken.zip');
  await expect(rows.last()).toContainText('1 ГБ');
  // Стереть отсюда нельзя: другой копии у человека может не быть
  await expect(rows.locator('button')).toHaveCount(0);
  const copies = panel.locator('.audit-item', { hasText: 'Копий библиотеки: 10' });
  await expect(copies).toContainText('старые стираются сами');
  await expect(copies).toContainText('300 МБ');
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(rows.first()).toBeVisible();
    const over = await panel.evaluate((el) => {
      const right = el.getBoundingClientRect().right + 1;
      return [...el.querySelectorAll('.audit-item, .audit-item > *, .space-legend li, .audit-hint')].filter((x) => x.getBoundingClientRect().right > right).length;
    });
    expect(over, `ширина ${width}`).toBe(0);
  }
});
