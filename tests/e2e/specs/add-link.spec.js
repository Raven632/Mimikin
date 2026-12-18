import { test, expect, openHome, jdConnected } from '../fixtures.js';

// «Добавить игру» у владельца: меню «Файлы или архив» / «По ссылке» (AddGameMenu.jsx). Ссылка уходит туда же, куда из окна игры «Найти»:
// POST /api/downloads { url }. Снимки — для владельца (e2e/report/addlink)
const shot = (page, name) => page.screenshot({ path: `e2e/report/addlink/${name}.png` });
const LINK = 'https://mega.nz/file/AbCdEf12#key';

// MyJDownloader не подключён: настройки как есть, но без ключа
const jdOff = (page) => page.route(/\/api\/settings$/, async (route) => {
  if (route.request().method() !== 'GET') return route.continue();
  const res = await route.fetch();
  const body = await res.json().catch(() => null);
  return route.fulfill({ response: res, json: { ...body, myjd: { set: false } } }).catch(() => {});
});

test('«Добавить игру»: меню с выбором, «Файлы или архив» открывает выбор файлов', async ({ page }) => {
  await jdConnected(page);
  await openHome(page);
  await page.locator('.upload-btn').click();
  const menu = page.locator('.add-pop');
  await expect(menu).toBeVisible();
  await expect(menu.locator('.header-menu-item').first()).toHaveText('Файлы или архив');
  await expect(menu.locator('.add-link-name')).toHaveText('По ссылке');
  await expect(menu.locator('input[type=url]')).toBeVisible();
  await shot(page, '01 Меню');
  const chooser = page.waitForEvent('filechooser');
  await menu.locator('.header-menu-item').first().click();
  await chooser;
  await expect(menu).toHaveCount(0);
});

test('«По ссылке»: ссылка уходит на сервер, меню закрывается, сообщение о начале загрузки', async ({ page }) => {
  await jdConnected(page);
  const sent = [];
  await page.route('**/api/downloads', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { key: 'link:0123456789ab' } });
  });
  await openHome(page);
  await page.locator('.upload-btn').click();
  const field = page.locator('.add-pop input[type=url]');
  const go = page.locator('.add-pop .cat-link-form button');
  await expect(go).toBeDisabled();
  await field.fill(LINK);
  await shot(page, '02 По ссылке');
  await go.click();
  await expect(page.locator('.toast.show')).toContainText('Загрузка пошла');
  await expect(page.locator('.add-pop')).toHaveCount(0);
  expect(sent).toEqual([{ url: LINK }]);
});

test('«По ссылке»: отказ сервера — причина под полем, ссылка остаётся', async ({ page }) => {
  await jdConnected(page);
  await page.route('**/api/downloads', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    return route.fulfill({ status: 400, json: { error: 'Не ссылка на файл', reason: 'site' } });
  });
  await openHome(page);
  await page.locator('.upload-btn').click();
  await page.locator('.add-pop input[type=url]').fill('https://example.com/page');
  await page.locator('.add-pop .cat-link-form button').click();
  await expect(page.locator('.add-pop .add-link-bad')).toContainText('не ссылка на файл известного файлообменника');
  await expect(page.locator('.add-pop input[type=url]')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('.add-pop input[type=url]')).toHaveValue('https://example.com/page');
  await shot(page, '03 Ошибка ссылки');
});

test('MyJDownloader не подключён: вместо поля строка и кнопка в настройки', async ({ page }) => {
  await jdOff(page);
  await openHome(page);
  await page.locator('.upload-btn').click();
  const menu = page.locator('.add-pop');
  await expect(menu.locator('.cat-code-note')).toContainText('MyJDownloader');
  await expect(menu.locator('input[type=url]')).toHaveCount(0);
  await shot(page, '04 MyJDownloader не подключён');
  await menu.locator('.state-action').click();
  await expect(menu).toHaveCount(0);
  // Настройки открылись сразу на «Связи» (бывшие «Загрузки»); ждём, пока они дочитают свои ответы, и только потом кончаем тест
  await expect(page.locator('.settings-tab.active, .settings-tab[aria-selected=true]', { hasText: 'Связь' }).first()).toBeVisible();
  await page.waitForLoadState('networkidle');
});

test('Escape и нажатие мимо закрывают меню', async ({ page }) => {
  await jdConnected(page);
  await openHome(page);
  await page.locator('.upload-btn').click();
  await expect(page.locator('.add-pop')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.add-pop')).toHaveCount(0);
  await page.locator('.upload-btn').click();
  await page.mouse.click(300, 600);
  await expect(page.locator('.add-pop')).toHaveCount(0);
});

test('Enter в поле отправляет; ссылка без схемы получает https://; повторный Enter при запросе не шлёт второй раз', async ({ page }) => {
  await jdConnected(page);
  const sent = [];
  await page.route('**/api/downloads', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent.push(route.request().postDataJSON());
    await new Promise((r) => setTimeout(r, 600));
    return route.fulfill({ json: { key: 'link:0123456789ab' } });
  });
  await openHome(page);
  await page.locator('.upload-btn').click();
  await expect(page.locator('.upload-btn')).toHaveAttribute('aria-expanded', 'true');
  const field = page.locator('.add-pop input[type=url]');
  await field.fill('mega.nz/file/AbCdEf12#key');
  await field.press('Enter');
  await field.press('Enter');
  await expect(page.locator('.toast.show')).toContainText('Загрузка пошла');
  expect(sent).toEqual([{ url: 'https://mega.nz/file/AbCdEf12#key' }]);
});

test('ошибка под полем сбрасывается, когда ссылку правят', async ({ page }) => {
  await jdConnected(page);
  await page.route('**/api/downloads', (route) => (route.request().method() !== 'POST' ? route.fallback()
    : route.fulfill({ status: 400, json: { error: 'x', reason: 'site' } })));
  await openHome(page);
  await page.locator('.upload-btn').click();
  const field = page.locator('.add-pop input[type=url]');
  await field.fill('https://example.com/a');
  await field.press('Enter');
  await expect(page.locator('.add-link-bad')).toBeVisible();
  await field.fill('https://example.com/ab');
  await expect(page.locator('.add-link-bad')).toHaveCount(0);
});

test('меню закрыли, пока шёл запрос: отказ приходит сообщением', async ({ page }) => {
  await jdConnected(page);
  await page.route('**/api/downloads', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await new Promise((r) => setTimeout(r, 500));
    return route.fulfill({ status: 400, json: { error: 'x', reason: 'site' } });
  });
  await openHome(page);
  await page.locator('.upload-btn').click();
  await page.locator('.add-pop input[type=url]').fill('https://example.com/a');
  await page.locator('.add-pop input[type=url]').press('Enter');
  await page.keyboard.press('Escape');
  await expect(page.locator('.add-pop')).toHaveCount(0);
  await expect(page.locator('.toast.show')).toContainText('не ссылка на файл известного файлообменника');
});

test('человек с правом загрузки: кнопка сразу открывает выбор файлов, меню нет', async ({ page }) => {
  await page.route('**/api/me', async (route) => {
    const res = await route.fetch();
    return route.fulfill({ response: res, json: { ...(await res.json()), isOwner: false, role: 'user', rights: { request: true, download: false, upload: true, view: true } } });
  });
  await openHome(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.upload-btn').click();
  await chooser;
  await expect(page.locator('.add-pop')).toHaveCount(0);
});

test('узкая шапка: «Добавить игру» из меню шапки открывает окошко у правого края, не у левого', async ({ page }) => {
  await jdConnected(page);
  await page.setViewportSize({ width: 900, height: 800 });
  await openHome(page);
  await page.locator('.header-menu-btn').click();
  await page.locator('.header-menu-item', { hasText: 'Добавить игру' }).click();
  const pop = page.locator('.add-pop');
  await expect(pop).toBeVisible();
  const box = await pop.boundingBox();
  expect(box.x + box.width).toBeGreaterThan(880 - 1);
  expect(box.width).toBeLessThanOrEqual(381);
  await shot(page, '07 Узкая шапка');
});
