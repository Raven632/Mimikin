import { test, expect, openLibrary, menu, openSettingsTab } from '../fixtures.js';

// «Настройки» в две части (12.12.2026): «Моё» — то, что каждый настраивает для себя, и «Сервер» — настройки библиотеки.
// Шесть бывших разделов стали частями других, их прежние ключи и названия ведут к своей части. Человек без прав видит только «Моё»

async function openSettings(page) {
  await menu(page, 'Настройки');
  await expect(page.locator('.settings-content')).toBeVisible();
}

test.describe('настройки: «Моё» и «Сервер»', () => {
  test('владелец: обе части раскрыты, оглавление помещается; части разделов — под своими заголовками', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openLibrary(page);
    await openSettings(page);
    await expect(page.locator('.set-cat-name')).toHaveText(['Моё', 'Сервер']);
    await expect(page.locator('.set-cat[data-cat="mine"] .settings-tab')).toHaveCount(5);
    await expect(page.locator('.set-cat[data-cat="server"] .settings-tab')).toHaveCount(8);
    // На обычном экране компьютера оглавление целиком на виду, без прокрутки
    const rail = await page.locator('.set-rail').evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(rail).toBeLessThanOrEqual(1);
    // Раздел-хозяин и его части по порядку
    for (const [tab, parts] of [['Копии', ['Корзина']], ['Связь', ['Уведомления', 'Играть вместе']], ['Состояние', ['Журнал', 'О программе']]]) {
      await openSettingsTab(page, tab);
      await expect(page.locator('.set-pane-title')).toHaveText(tab);
      await expect(page.locator('.settings-panel .set-part')).toHaveText(parts);
    }
    // Остальные разделы — без частей. «Что показывать» тоже: «Вкуса ленты» в этой версии нет (frontend/src/framePicks.js)
    for (const tab of ['Источники', 'Что показывать']) {
      await openSettingsTab(page, tab);
      await expect(page.locator('.settings-panel .set-part')).toHaveCount(0);
    }
  });

  test('владелец, низкое окно: оглавление листается само, название части прилипает к верху', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    await openLibrary(page);
    await openSettings(page);
    const rail = page.locator('.set-rail');
    expect(await rail.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    // Пролистали на две строки: «Моё» стоит у верха оглавления, его строки уходят под него
    await rail.evaluate((el) => { el.scrollTop = 100; });
    const head = await page.locator('.set-cat[data-cat="mine"] .set-cat-head').boundingBox();
    const box = await rail.boundingBox();
    expect(Math.abs(head.y - box.y)).toBeLessThan(2);
    // Долистали до конца: последний раздел виден целиком
    await rail.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect(page.locator('.settings-tab', { hasText: 'Состояние' })).toBeInViewport({ ratio: 1 });
    // Окно само не листается: заголовок и крестик на месте
    expect(await page.locator('.settings-content').evaluate((el) => el.scrollTop)).toBe(0);
  });

  test('человек: только «Моё», без названия части; к настройкам библиотеки не ведут ни строки, ни поиск', async ({ page }) => {
    await page.route('**/api/me', async (route) => {
      const res = await route.fetch();
      return route.fulfill({ response: res, json: { ...(await res.json()), isOwner: false, shared: true } });
    });
    await openLibrary(page);
    await openSettings(page);
    await expect(page.locator('.set-cat-head')).toHaveCount(0);
    await expect(page.locator('.settings-tab .settings-tab-name')).toHaveText(['Мой профиль', 'Вид и игра', 'Для других', 'Замок и маскировка', 'Что показывать']);
    // «Что показывать» у человека — без частей («Вкуса ленты» в этой версии нет); запретного для всех и знакомых языков нет
    await openSettingsTab(page, 'Что показывать');
    await expect(page.locator('.settings-panel .set-part')).toHaveCount(0);
    await expect(page.locator('[data-section="blocked-list"], [data-section="favorites"]')).toHaveCount(0);
    await openSettingsTab(page, 'Вид и игра');
    await expect(page.locator('[data-section="known-langs"]')).toHaveCount(0);
    const find = page.locator('.set-top .set-find-input');
    // И к «Вкусу ленты», которого нет, — тоже
    for (const q of ['корзина', 'seedbox', 'запретные темы', 'запоминать', 'вкус ленты']) {
      await find.fill(q);
      await expect(page.locator('.set-hits-count'), q).toHaveText('Такой настройки нет. Попробуйте другое слово.');
    }
  });
});
