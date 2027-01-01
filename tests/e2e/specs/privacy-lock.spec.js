import { test, expect, openHome, openLibrary, openGame, menu, openSettingsTab, expectBlurred } from '../fixtures.js';

// «Замок и маскировка» (frontend/src/privacy.js): замок по PIN, нейтральная вкладка, размытие при уходе. PIN — настоящий,
// на сервере тестов (/api/lock/*), у учётной записи demo; включён ли замок — в localStorage страницы теста
const PIN = '2468';
const FRAME = '.game-frame iframe';
const setPin = async (page) => expect((await page.request.post('/api/lock/pin', { data: { pin: PIN, current: PIN } })).ok()).toBeTruthy();
// Один раз на страницу: перезагрузка внутри теста не должна стереть «заперто»
const seed = (page, values) => page.context().addInitScript((v) => {
  if (localStorage.getItem('e2e_priv')) return;
  localStorage.setItem('e2e_priv', '1');
  for (const [key, value] of Object.entries(v)) localStorage.setItem(key, value);
}, values);
const privacy = (page) => page.locator('[data-section="privacy"]');
const enter = async (page, pin) => {
  await page.locator('.lock-pin').fill(pin);
  await page.keyboard.press('Enter');
};
const favicon = (page) => page.evaluate(() => document.querySelector('link[rel="icon"]').getAttribute('href'));

test.describe('замок и маскировка', () => {
  // PIN общий на сервер тестов: после каждого теста его нет, как до него
  test.afterEach(async ({ page }) => {
    await page.request.delete('/api/lock/pin', { data: { current: PIN } });
  });

  test('замок: PIN задают в настройках; «Заблокировать» — библиотеки в странице нет; неверный PIN считает попытки, верный открывает; перезагрузка замок не снимает', async ({ page }) => {
    await openHome(page);
    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Замок и маскировка');
    const sec = privacy(page);
    const lock = sec.getByRole('switch', { name: /Замок по PIN/ });
    await expect(lock).not.toBeChecked();
    await expect(sec).toContainText('а не шифрование');
    await lock.click();
    const form = sec.locator('[data-pin-form="set"]');
    await form.locator('input').nth(0).fill('24');
    await form.getByRole('button', { name: 'Сохранить PIN' }).click();
    await expect(form.locator('.auth-error')).toHaveText('PIN — от 4 до 8 цифр');
    // Буквы в поле не попадают
    await form.locator('input').nth(0).fill('2a4b6c8');
    await expect(form.locator('input').nth(0)).toHaveValue(PIN);
    await form.locator('input').nth(1).fill('2469');
    await form.getByRole('button', { name: 'Сохранить PIN' }).click();
    await expect(form.locator('.auth-error')).toHaveText('PIN не совпадает');
    await form.locator('input').nth(1).fill(PIN);
    await form.getByRole('button', { name: 'Сохранить PIN' }).click();
    await expect(lock).toBeChecked();
    await expect(sec.getByRole('radio', { name: '5 мин', exact: true })).toHaveAttribute('aria-checked', 'true');
    expect((await (await page.request.get('/api/me')).json()).pin).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator('.settings-panel')).toHaveCount(0);

    await menu(page, 'Заблокировать');
    await expect(page.locator('.lock-screen')).toBeVisible();
    await expect(page.locator('.lock-pin')).toBeFocused();
    // Ни шапки, ни полок, ни названий — и вкладка подписана нейтрально
    await expect(page.locator('.shelf-card')).toHaveCount(0);
    await expect(page.locator('header, main, .game-card, .modal-content')).toHaveCount(0);
    await expect(page.locator('.app-container')).not.toContainText('Ember');
    await expect(page).toHaveTitle('Документы');

    await enter(page, '1111');
    await expect(page.locator('.lock-error')).toHaveText('Неверный PIN. Осталось попыток: 9');
    await expect(page.locator('.lock-pin')).toHaveValue('');
    await page.reload();
    await expect(page.locator('.lock-screen')).toBeVisible();
    await expect(page.locator('.shelf-card')).toHaveCount(0);

    await enter(page, PIN);
    await expect(page.locator('.lock-screen')).toHaveCount(0);
    await expect(page.locator('.shelf-card').first()).toBeVisible();
    await expect(page).toHaveTitle('Mimikin');

    // «Забыли PIN?»: выход, вход паролем стирает PIN — замка больше нет
    await menu(page, 'Заблокировать');
    await page.getByRole('button', { name: 'Забыли PIN?' }).click();
    await page.getByRole('button', { name: 'Выйти и войти с паролем' }).click();
    await expect(page.locator('.auth-card')).toBeVisible();
    await page.locator('input[autocomplete="username"]').fill('demo');
    await page.locator('input[type="password"]').first().fill('demo-pass-123');
    await page.keyboard.press('Enter');
    await expect(page.locator('.shelf-card').first()).toBeVisible();
    expect((await (await page.request.get('/api/me')).json()).pin).toBe(false);
    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Замок и маскировка');
    await expect(privacy(page).getByRole('switch', { name: /Замок по PIN/ })).not.toBeChecked();
  });

  test('замок: через 5 минут без действий запирает сам, действие начинает отсчёт заново; пункта в меню нет, пока замок выключен', async ({ page }) => {
    await setPin(page);
    await page.clock.install();
    await openHome(page);
    // Замок на устройстве выключен: PIN есть, а пункта «Заблокировать» нет и само не запирает
    await page.locator('.header-menu-btn').click();
    await expect(page.locator('.header-menu-item', { hasText: 'Настройки' })).toBeVisible();
    await expect(page.locator('.header-menu-item', { hasText: 'Заблокировать' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.clock.fastForward('10:00');
    await expect(page.locator('.lock-screen')).toHaveCount(0);

    await page.evaluate(() => { localStorage.setItem('rpg_lock_on', '1'); localStorage.setItem('rpg_lock_idle', '5'); });
    await page.reload();
    await expect(page.locator('.shelf-card').first()).toBeVisible();
    await page.clock.fastForward('04:00');
    await page.mouse.move(300, 300);
    await page.mouse.move(320, 320);
    await page.clock.fastForward('04:00');
    await expect(page.locator('.lock-screen')).toHaveCount(0);
    await page.clock.fastForward('01:10');
    await expect(page.locator('.lock-screen')).toBeVisible();
    await expect(page.locator('.shelf-card')).toHaveCount(0);
    // Открыли страницу позже — заперто сразу, без мелькания библиотеки
    await enter(page, PIN);
    await expect(page.locator('.shelf-card').first()).toBeVisible();
    await page.clock.fastForward('06:00');
    await page.reload();
    await expect(page.locator('.lock-screen')).toBeVisible();
  });

  // Выход, что не дошёл до сервера, оставляет вход живым: снять замок значило бы открыть библиотеку без PIN и пароля
  test('замок: «Забыли PIN?», а выход не прошёл (502, нет сети) — замок стоит; /api/me не ответил — заперто остаётся запертым', async ({ page }) => {
    await setPin(page);
    await seed(page, { rpg_lock_on: '1', rpg_locked: '1' });
    await page.goto('/');
    await expect(page.locator('.lock-screen')).toBeVisible();
    await page.route('**/api/logout', (route) => route.fulfill({ status: 502, body: 'Bad Gateway' }));
    await page.getByRole('button', { name: 'Забыли PIN?' }).click();
    const go = page.getByRole('button', { name: 'Выйти и войти с паролем' });
    await go.click();
    await expect(page.locator('.lock-error')).toHaveText('Связь с сервером потеряна');
    await expect(go).toBeEnabled();
    await page.unroute('**/api/logout');
    await page.route('**/api/logout', (route) => route.abort('internetdisconnected'));
    await go.click();
    await expect(page.locator('.lock-error')).toHaveText('Связь с сервером потеряна');
    expect(await page.evaluate(() => [localStorage.getItem('rpg_locked'), localStorage.getItem('rpg_pin_forgot')])).toEqual(['1', null]);
    await page.unroute('**/api/logout');
    await page.reload();
    await expect(page.locator('.lock-screen')).toBeVisible();
    await expect(page.locator('.shelf-card')).toHaveCount(0);
    // Вход жив, а /api/me не ответил: PIN неизвестен — библиотеку всё равно не открываем
    await page.route('**/api/me', (route) => route.fulfill({ status: 503, body: '' }));
    await page.reload();
    await expect(page.locator('.lock-screen')).toBeVisible();
    await expect(page.locator('.shelf-card')).toHaveCount(0);
    await page.unroute('**/api/me');
    await enter(page, PIN);
    await expect(page.locator('.lock-screen')).toHaveCount(0);
    await expect(page.locator('.shelf-card').first()).toBeVisible();
  });

  // Сервер рвёт веб-сокет раньше, чем отвечает: выход удался, и забытый PIN должен стереться, даже если ответ отстал
  test('замок: «Забыли PIN?», ответ на выход пришёл позже разрыва веб-сокета — после входа паролем PIN стёрт', async ({ page }) => {
    await setPin(page);
    await seed(page, { rpg_lock_on: '1', rpg_locked: '1' });
    const live = page.waitForEvent('websocket');
    await page.goto('/');
    await expect(page.locator('.lock-screen')).toBeVisible();
    await live;
    await page.route('**/api/logout', async (route) => {
      const response = await route.fetch();
      await new Promise((done) => { setTimeout(done, 60); });
      await route.fulfill({ response });
    });
    await page.getByRole('button', { name: 'Забыли PIN?' }).click();
    await page.getByRole('button', { name: 'Выйти и войти с паролем' }).click();
    await expect(page.locator('.auth-card')).toBeVisible();
    await page.locator('input[autocomplete="username"]').fill('demo');
    await page.locator('input[type="password"]').first().fill('demo-pass-123');
    await page.keyboard.press('Enter');
    await expect(page.locator('.shelf-card').first()).toBeVisible();
    expect((await (await page.request.get('/api/me')).json()).pin).toBe(false);
  });

  test('замок: десятый неверный PIN закрывает вход — дальше только пароль', async ({ page }) => {
    await setPin(page);
    await seed(page, { rpg_lock_on: '1', rpg_locked: '1' });
    await page.goto('/');
    await expect(page.locator('.lock-screen')).toBeVisible();
    for (let i = 0; i < 9; i++) {
      await enter(page, '0000');
      await expect(page.locator('.lock-error')).toHaveText(`Неверный PIN. Осталось попыток: ${9 - i}`);
    }
    await enter(page, '0000');
    // Страница входа — с пояснением, почему
    await expect(page.locator('.auth-card [data-pin-out]')).toContainText('Слишком много неверных PIN');
    await expect(page.locator('.lock-screen')).toHaveCount(0);
    expect((await page.request.get('/api/me')).status()).toBe(401);
    // Вошли паролем: замок открыт, PIN прежний (его стирает только «Забыли PIN?»)
    await page.locator('input[autocomplete="username"]').fill('demo');
    await page.locator('input[type="password"]').first().fill('demo-pass-123');
    await page.keyboard.press('Enter');
    await expect(page.locator('.shelf-card').first()).toBeVisible();
    await expect(page.locator('.lock-screen')).toHaveCount(0);
    expect((await (await page.request.get('/api/me')).json()).pin).toBe(true);
  });

  test('замок с открытой игрой: рамка остаётся, но скрыта, игра на паузе, окна под ней и адреса игры нет; после PIN игра та же', async ({ page }) => {
    await setPin(page);
    await seed(page, { rpg_lock_on: '1' });
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await page.locator('#modal-play-btn').click();
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
    const frame = await (await page.locator(FRAME).elementHandle()).contentFrame();
    await frame.waitForFunction(() => !!window.__rpgPanic);
    await frame.evaluate(() => { window.__e2eSame = 1; });
    expect(page.url()).toContain('play=');
    // Заперли из соседней вкладки этого браузера (меню под игрой не достать)
    await page.evaluate(() => { localStorage.setItem('rpg_locked', '1'); window.dispatchEvent(new StorageEvent('storage', { key: 'rpg_locked' })); });
    await expect(page.locator('.lock-screen')).toBeVisible();
    await expect(page.locator('.game-frame.locked')).toHaveCount(1);
    await expect(page.locator(FRAME)).toBeHidden();
    await expect(page.locator(FRAME)).not.toHaveAttribute('title', /.+/);
    await expect(page.locator('.modal-content, .game-card')).toHaveCount(0);
    await expect.poll(() => frame.evaluate(() => window.__rpgPanic.isOn())).toBe(true);
    await expect.poll(() => page.url()).not.toContain('play=');
    await expect(page).toHaveTitle('Документы');

    await enter(page, PIN);
    await expect(page.locator('.lock-screen')).toHaveCount(0);
    await expect(page.locator('.game-frame')).toHaveCount(1);
    await expect(page.locator('.game-frame.locked')).toHaveCount(0);
    await expect(page.locator(FRAME)).toBeVisible();
    // Та же страница игры, а не новая; скрытой она остаётся до нажатия, как после H
    expect(await frame.evaluate(() => window.__e2eSame)).toBe(1);
    expect(await frame.evaluate(() => window.__rpgPanic.isOn())).toBe(true);
    await expect.poll(() => page.url()).toContain('play=');
    await expect(page.locator('.modal-content')).toHaveCount(1);
    await expect(page.locator('.game-frame')).toHaveCount(1);
  });

  test('маскировка: подпись и значок вкладки — «Заметки» всегда или только под H; без маскировки H подписывает по-прежнему', async ({ page }) => {
    await openHome(page);
    expect(await favicon(page)).toBe('/favicon.svg');
    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Замок и маскировка');
    const sec = privacy(page);
    await expect(sec.locator('.priv-preset')).toHaveCount(0);
    await sec.getByRole('radio', { name: 'Всегда' }).click();
    await expect(sec.locator('.priv-preset')).toHaveCount(3);
    await expect(page).toHaveTitle('Документы');
    await sec.getByRole('radio', { name: 'Заметки' }).click();
    await expect(page).toHaveTitle('Заметки');
    await expect(sec.locator('.priv-tab')).toContainText('Заметки');
    const icon = await favicon(page);
    expect(icon).toMatch(/^data:image\/svg\+xml,/);
    expect(await sec.locator('.priv-preset.active img').getAttribute('src')).toBe(icon);
    await sec.getByRole('radio', { name: 'Почта' }).click();
    await expect(page).toHaveTitle('Почта');
    expect(await favicon(page)).not.toBe(icon);
    await page.reload();
    await expect(page).toHaveTitle('Почта');

    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Замок и маскировка');
    await sec.getByRole('radio', { name: 'Пока заперто или скрыто' }).click();
    await expect(page).toHaveTitle('Mimikin');
    expect(await favicon(page)).toBe('/favicon.svg');
    await page.keyboard.press('Escape');
    await expect(page.locator('.settings-panel')).toHaveCount(0);
    await page.keyboard.press('h');
    await expect(page.locator('.app-container.covers-hidden')).toHaveCount(1);
    await expect(page).toHaveTitle('Почта');
    expect(await favicon(page)).toMatch(/^data:image\/svg\+xml,/);
    await page.keyboard.press('h');
    await expect(page).toHaveTitle('Mimikin');
    expect(await favicon(page)).toBe('/favicon.svg');

    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Замок и маскировка');
    await sec.getByRole('radio', { name: 'Выключена' }).click();
    await page.keyboard.press('Escape');
    await expect(page.locator('.settings-panel')).toHaveCount(0);
    await page.keyboard.press('h');
    await expect(page).toHaveTitle('Документы');
    expect(await favicon(page)).toBe('/favicon.svg');
    await page.keyboard.press('h');
  });

  test('«Прятать, когда ухожу со страницы»: окно потеряло фокус — размыто до нажатия; вкладку свернули — скрыто, как от H, без завесы; выключено — ничего', async ({ page }) => {
    await openHome(page);
    const leave = () => page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await leave();
    await expect(page.locator('.app-container.covers-hidden')).toHaveCount(0);

    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Замок и маскировка');
    await privacy(page).getByRole('switch', { name: /Прятать, когда ухожу со страницы/ }).click();
    await page.keyboard.press('Escape');
    await expect(page.locator('.settings-panel')).toHaveCount(0);
    await leave();
    await expect(page.locator('.app-container.covers-hidden.away-blur')).toHaveCount(1);
    await expect(page.locator('.away-veil')).toHaveText('Нажмите, чтобы показать');
    const cover = page.locator('.shelf-cover img').first();
    await expectBlurred(cover);
    // Нажатие снимает размытие и само никуда не попадает: окно игры не открылось
    await page.locator('.shelf-card').first().click({ force: true });
    await expect(page.locator('.app-container.covers-hidden')).toHaveCount(0);
    await expect(page.locator('.away-veil')).toHaveCount(0);
    await expect(page.locator('.modal-content')).toHaveCount(0);
    expect(await cover.evaluate((el) => getComputedStyle(el).filter)).toBe('none');

    // Вкладку свернули
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
    });
    // Скрыто насовсем, как от H (тот же переключатель прячет и при сворачивании): завесы нет, показывает H
    await expect(page.locator('.app-container.covers-hidden')).toHaveCount(1);
    await expect(page.locator('.app-container.away-blur')).toHaveCount(0);
    await page.keyboard.press('h');
    await expect(page.locator('.app-container.covers-hidden')).toHaveCount(0);

    // Клавиша снимает размытие так же, как нажатие
    await leave();
    await expect(page.locator('.app-container.away-blur')).toHaveCount(1);
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('.app-container.covers-hidden')).toHaveCount(0);
  });
});
