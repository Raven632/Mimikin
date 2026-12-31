import { test, expect, menu, openTogether } from '../fixtures.js';

// Окно «Вместе» (TogetherHub): всё про других людей и свои устройства в одном месте. Раньше «Сейчас здесь» стояло
// над пунктами меню, «Присоединиться по коду» и «Открыть на телефоне» были отдельными пунктами, а призраки — в «Вид и игра».
// Проверяем, что в одном окне есть всё: кто здесь и «Позвать», вход по коду, «Открыть на телефоне» (владелец), ссылка на «Для
// других», где лежат призраки и обмен прогрессом; у обычного человека — то же без телефона; у одиночки — только код и телефон
const ANNA = 'Аня';

async function person(page, browser, baseURL, name) {
  const made = await page.request.post('/api/users', { data: { name, shown: name, password: 'temp-pass-1' } });
  const ctx = await browser.newContext({ baseURL, locale: 'ru-RU', reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  if (made.ok()) {
    expect((await ctx.request.post('/api/login', { data: { username: name, password: 'temp-pass-1' } })).ok()).toBeTruthy();
    expect((await ctx.request.post('/api/account/password', { data: { current: 'temp-pass-1', next: 'hub-pass-1' } })).ok()).toBeTruthy();
  } else {
    const id = await personId(page, name);
    if (id) expect((await page.request.post(`/api/users/${id}/state`, { data: { state: '' } })).ok()).toBeTruthy();
    expect((await ctx.request.post('/api/login', { data: { username: name, password: 'hub-pass-1' } })).ok()).toBeTruthy();
  }
  return ctx;
}
const personId = async (page, name) => (await (await page.request.get('/api/users')).json()).find((p) => p.name === name)?.id;
test.afterEach(async ({ page }) => {
  const id = await personId(page, ANNA).catch(() => null);
  if (id) await page.request.post(`/api/users/${id}/state`, { data: { state: 'removed' } }).catch(() => {});
});

async function openLib(page) {
  await page.goto('/');
  await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
  await expect(page.locator('.library > .game-card').first()).toBeVisible();
}

test('владелец: одно окно «Вместе» — кто здесь и «Позвать», вход по коду, «Открыть на телефоне», «Что видят другие» ведёт к призракам и прогрессу', async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const anna = await person(page, browser, baseURL, ANNA);
  const apage = await anna.newPage();
  try {
    await openLib(apage);
    await openLib(page);
    await expect(page.locator('.header-menu-btn .here-n')).toHaveText('1', { timeout: 15_000 });

    // В меню один пункт вместо трёх мест: ни списка людей, ни «Присоединиться по коду», ни «Открыть на телефоне»
    await page.locator('.header-menu-btn').click();
    const items = page.locator('.header-menu-item');
    await expect(items.filter({ hasText: 'Вместе' })).toHaveCount(1);
    await expect(items.filter({ hasText: /Присоединиться по коду|Открыть на телефоне/ })).toHaveCount(0);
    await expect(page.locator('.header-menu-list .here-row')).toHaveCount(0);
    // «Вместе» — сразу после «Статистики»
    const names = (await items.allTextContents()).map((s) => s.replace(/\d+$/, '').trim());
    expect(names.indexOf('Вместе')).toBe(names.indexOf('Статистика') + 1);
    await page.keyboard.press('Escape');

    const hub = await openTogether(page);
    await expect(hub.getByRole('heading', { level: 2 })).toHaveText('Вместе');
    // Порядок частей: кто здесь, код, телефон, ссылка
    expect(await hub.locator('[data-hub]').evaluateAll((els) => els.map((el) => el.dataset.hub).filter((k) => k !== 'here-empty')))
      .toEqual(['here', 'join', 'phone', 'others']);
    await expect(hub.locator('[data-hub="here"] h3')).toHaveText('Сейчас здесь');
    await expect(hub.locator('.here-row', { hasText: ANNA }).getByRole('button', { name: 'Позвать' })).toBeVisible();
    // Вход по коду: шесть клеток, кнопка — когда набраны все шесть
    const join = hub.locator('[data-hub="join"]');
    await expect(join.locator('.tg-join-cells span')).toHaveCount(6);
    const go = join.getByRole('button', { name: 'Присоединиться' });
    await expect(go).toBeDisabled();
    await join.locator('.tg-join-field input').fill('ab-12 c');
    await expect(go).toBeDisabled();
    await join.locator('.tg-join-field input').fill('ab-12 cd');
    await expect(go).toBeEnabled();
    await expect(hub.locator('[data-hub="phone"]')).toContainText('Открыть на телефоне');
    await expect(hub.locator('[data-hub="phone"]').getByRole('button', { name: 'Показать код' })).toBeVisible();
    // Крестик — на линии заголовка окна, а не в углу рамки
    const mid = async (loc) => { const b = await loc.boundingBox(); return b.y + b.height / 2; };
    expect(Math.abs(await mid(hub.locator('.modal-close')) - await mid(hub.locator('#tg-hub-title')))).toBeLessThanOrEqual(3);
    await page.screenshot({ path: 'e2e/report/together-hub-owner.png' });

    // «Позвать» открывает окно приглашения поверх; закрыли его — «Вместе» на месте
    await hub.locator('.here-row', { hasText: ANNA }).getByRole('button', { name: 'Позвать' }).click();
    const sheet = page.locator('[data-invite-sheet]');
    await expect(sheet.locator('.inv-who-name')).toHaveText(ANNA);
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(hub).toBeVisible();

    // «Что видят другие» — «Настройки → Для других»: там призраки этого устройства и обмен прогрессом
    await hub.locator('[data-hub="others"]').click();
    await expect(hub).toHaveCount(0);
    await expect(page.locator('.settings-tab.active')).toContainText('Для других');
    await expect(page.locator('.set-toggle', { hasText: 'Призраки других игроков в игре' }).locator('input')).toBeChecked();
    await expect(page.locator('.set-toggle', { hasText: 'Показывать мой прогресс' })).toBeVisible();
  } finally { await anna.close(); }
});

test('человек: в «Вместе» кто здесь, код и «Что видят другие», без «Открыть на телефоне»', async ({ page, browser, baseURL }) => {
  test.setTimeout(90_000);
  const anna = await person(page, browser, baseURL, ANNA);
  const apage = await anna.newPage();
  try {
    await openLib(page);
    await openLib(apage);
    const hub = await openTogether(apage);
    await expect(hub.locator('.here-row', { hasText: '#1' })).toBeVisible({ timeout: 15_000 });
    await expect(hub.locator('[data-hub="join"]')).toBeVisible();
    await expect(hub.locator('[data-hub="phone"]')).toHaveCount(0);
    await expect(hub.locator('[data-hub="others"]')).toHaveText('Что видят другие');
    await apage.screenshot({ path: 'e2e/report/together-hub-person.png' });
  } finally { await anna.close(); }
});

test('один владелец без других людей: в «Вместе» только вход по коду и «Открыть на телефоне»; призраки — в «Для других», не в «Вид и игра»', async ({ page }) => {
  // Других людей в библиотеке может оставить соседний тест: ответ «кто я» правим на «один», как у свежей библиотеки
  await page.route(/\/api\/me$/, async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), shared: false } });
  });
  await openLib(page);
  const hub = await openTogether(page);
  await expect(hub.locator('[data-hub="here"]')).toHaveCount(0);
  await expect(hub.locator('[data-hub="others"]')).toHaveCount(0);
  await expect(hub.locator('[data-hub="join"]')).toBeVisible();
  await expect(hub.locator('[data-hub="phone"]')).toBeVisible();
  // Окно на месте и не листается: три строки помещаются целиком
  expect(await hub.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(hub).toHaveCount(0);

  await menu(page, 'Настройки');
  await page.locator('.settings-tab', { hasText: 'Вид и игра' }).click();
  await expect(page.locator('[data-section="exit-note"]')).toBeVisible();
  await expect(page.locator('.set-toggle', { hasText: 'Призраки других игроков в игре' })).toHaveCount(0);
});
