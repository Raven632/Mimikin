import { test, expect, openLibrary, menu, openSettingsTab, USER } from '../fixtures.js';

test('выход и вход: вопрос перед выходом, неверный пароль — ошибка, верный — библиотека', async ({ page }) => {
  await openLibrary(page);
  await page.locator('.header-menu-btn').click();
  await page.locator('.menu-logout').click();
  await expect(page.locator('.confirm-title')).toHaveText('Выйти?');
  await page.locator('.confirm-ok').click();
  await expect(page.locator('#auth-title')).toHaveText('Вход в библиотеку');

  await page.locator('input[name=username]').fill(USER.username);
  await page.locator('input[name=password]').fill('wrong-password');
  await page.locator('.auth-submit').click();
  await expect(page.locator('.auth-error')).toHaveText('Неверный логин или пароль');

  await page.locator('input[name=password]').fill(USER.password);
  await page.locator('.auth-submit').click();
  await expect(page.locator('.library > .game-card').first()).toBeVisible();
});

test('забыли пароль: на экране входа — команда сброса, и вход после этого работает', async ({ page }) => {
  await openLibrary(page);
  await page.locator('.header-menu-btn').click();
  await page.locator('.menu-logout').click();
  await page.locator('.confirm-ok').click();
  await expect(page.locator('#auth-title')).toHaveText('Вход в библиотеку');
  await expect(page.locator('.auth-forgot-help')).toHaveCount(0);
  await page.locator('.auth-forgot').click();
  await expect(page.locator('.auth-forgot-help code')).toHaveText('docker exec -it <container> node scripts/reset-password.js');
  await expect(page.locator('.auth-forgot-help')).toContainText('docker ps');
  // Строка не отправляет форму
  await expect(page.locator('.auth-error')).toBeEmpty();
  await page.locator('input[name=username]').fill(USER.username);
  await page.locator('input[name=password]').fill(USER.password);
  await page.locator('.auth-submit').click();
  await expect(page.locator('.library > .game-card').first()).toBeVisible();
});

// Выход не дошёл до сервера (прокси ответил 502, нет сети): вход жив, и экран входа соврал бы — после обновления страницы
// библиотека снова открыта. Остаёмся на месте и говорим об этом; выходим, только когда сервер закрыл вход или его уже нет (401)
const askLogout = async (page) => {
  await page.locator('.header-menu-btn').click();
  await page.locator('.menu-logout').click();
  await page.locator('.confirm-ok').click();
};
const stillIn = async (page) => {
  await expect(page.locator('.toast.error.show')).toContainText('Связь с сервером потеряна');
  await expect(page.locator('#auth-title')).toHaveCount(0);
};

test('выход из меню не прошёл (502, нет сети): экрана входа нет, сообщение видно, после перезагрузки человек во входе', async ({ page }) => {
  await openLibrary(page);
  await page.route('**/api/logout', (route) => route.fulfill({ status: 502, body: 'Bad Gateway' }));
  await askLogout(page);
  await stillIn(page);
  await expect(page.locator('.library > .game-card').first()).toBeVisible();
  await page.reload();
  await expect(page.locator('.library > .game-card').first()).toBeVisible();

  await page.unroute('**/api/logout');
  await page.route('**/api/logout', (route) => route.abort('internetdisconnected'));
  await askLogout(page);
  await stillIn(page);
  await page.reload();
  await expect(page.locator('.library > .game-card').first()).toBeVisible();

  // Связь вернулась — выход как обычно, и вход закрыт на самом сервере
  await page.unroute('**/api/logout');
  await askLogout(page);
  await expect(page.locator('#auth-title')).toHaveText('Вход в библиотеку');
  expect((await page.request.get('/api/me')).status()).toBe(401);
});

test('выход из «Настроек» не прошёл: окно остаётся; пока ответа нет, второе нажатие ничего не шлёт; входа уже нет (401) — экран входа', async ({ page }) => {
  await openLibrary(page);
  await menu(page, 'Настройки');
  await openSettingsTab(page, 'Мой профиль');
  const out = page.locator('.settings-panel').getByRole('button', { name: 'Выйти' });
  let asked = 0;
  let reply;
  await page.route('**/api/logout', async (route) => { asked += 1; await new Promise((done) => { reply = done; }); await route.fulfill({ status: 502, body: 'Bad Gateway' }); });
  await out.click();
  await page.locator('.confirm-ok').click();
  await expect(out).toHaveAttribute('aria-busy', 'true');
  await out.click();
  await expect(page.locator('.confirm-box:visible')).toHaveCount(0);
  reply();
  await stillIn(page);
  expect(asked).toBe(1);
  await expect(out).toBeVisible();
  await expect(out).not.toHaveAttribute('aria-busy', 'true');

  await page.unroute('**/api/logout');
  await page.route('**/api/logout', (route) => route.fulfill({ status: 401, json: { error: 'Требуется авторизация' } }));
  await out.click();
  await page.locator('.confirm-ok').click();
  await expect(page.locator('#auth-title')).toHaveText('Вход в библиотеку');
  await expect(page.locator('.settings-panel')).toHaveCount(0);
});

// Сервер рвёт веб-сокет раньше, чем отвечает на выход, а по мобильной сети и через прокси ответ отстаёт ещё больше.
// Перезагрузка по разрыву обрывала бы его: выход удался, а человек видел бы «Связь с сервером потеряна»
test('выход удался, а ответ пришёл позже разрыва веб-сокета: экран входа, сообщения о связи нет', async ({ page }) => {
  // Страница может перезагрузиться, поэтому увиденное сообщение запоминает localStorage
  await page.addInitScript(() => {
    new MutationObserver(() => { if (document.querySelector('.toast.error')) localStorage.setItem('e2e_lost', '1'); })
      .observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  });
  const live = page.waitForEvent('websocket');
  await openLibrary(page);
  await live;
  await page.route('**/api/logout', async (route) => {
    const response = await route.fetch();
    await new Promise((done) => { setTimeout(done, 60); });
    await route.fulfill({ response });
  });
  await askLogout(page);
  await expect(page.locator('#auth-title')).toHaveText('Вход в библиотеку');
  expect((await page.request.get('/api/me')).status()).toBe(401);
  expect(await page.evaluate(() => localStorage.getItem('e2e_lost'))).toBeNull();
});
