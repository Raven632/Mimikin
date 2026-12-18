import { test, expect, openLibrary, openGame, openTab, menu, openSettingsTab } from '../fixtures.js';
import { mockFriends, SECRET_MAP } from '../friendsMock.js';

// «Друзья в этой игре» и имена друзей у вариантов в «Выборах» (отбор во вкладке «Путь»). Ответы сервера (/friends, /choices, /choices/friends) и сохранение
// «Показывать мой прогресс» подставляем: настоящему серверу нужны вторые люди с сыгранной игрой и общим согласием — это проверяют
// серверные тесты (http.test.js). Здесь проверяем страницу: что нарисовано, что и когда она спрашивает и что отправляет
const TITLE = 'Ember & Frost';

test.describe('друзья в этой игре', () => {
  test('строка под «Моя игра»: имена свёрнуто, числа, оценка и статус — раскрыто, мест и дат нет', async ({ page }) => {
    await mockFriends(page, { share: 'on' });
    await openLibrary(page);
    await openGame(page, TITLE);
    const fold = page.locator('.modal-content .friends-fold');
    await expect(fold).toContainText('Друзья в этой игре');
    await expect(fold).toContainText('Анна, Ваня');
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#modal-friends')).toBeHidden();
    // Порядок: «Моя игра» выше, друзья сразу за ней
    const mineY = (await page.locator('.modal-content .mine-fold:not(.friends-fold)').boundingBox()).y;
    const friendsY = (await fold.boundingBox()).y;
    expect(friendsY).toBeGreaterThan(mineY);
    await fold.click();
    const rows = page.locator('#modal-friends .friends-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText('Анна');
    await expect(rows.first()).toContainText('12 ч');
    await expect(rows.first()).toContainText('концовки 2 из 5');
    await expect(rows.first()).toContainText('сцены 14 из 30');
    await expect(rows.first().locator('.friends-rating')).toHaveAttribute('aria-label', 'оценка 5 из 5');
    await expect(rows.first()).toContainText('пройдено');
    await expect(rows.nth(1)).toContainText('40 мин');
    await expect(rows.nth(1)).not.toContainText('оценка');
    await expect(page.locator('#modal-friends')).not.toContainText(SECRET_MAP);
    // Другая игра открывается снова свёрнутой
    await fold.click();
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
  });

  test('записки «Обмен прогрессом» под «Играть» нет, даже когда сервер предлагает: согласие — в «Настройки → Для других»', async ({ page }) => {
    const log = await mockFriends(page, { share: '', offer: true });
    await openLibrary(page);
    await openGame(page, TITLE);
    // Окно село и спросило друзей — записки нет ни свёрнутой, ни среди сообщений; строки друзей тоже (согласия нет)
    await expect.poll(() => log.friends).toBeGreaterThan(0);
    await expect(page.locator('.modal-content .mine-quick')).toBeVisible();
    await expect(page.locator('.game-notice.friends, [data-friends="share"]')).toHaveCount(0);
    await expect(page.locator('.friends-fold')).toHaveCount(0);
    expect(log.put).toEqual([]);
  });

  test('согласие — в «Настройки → Для других»: «Показывать мой прогресс» отправляет share:true, и в окне игры появляется строка друзей', async ({ page }) => {
    const state = { share: '', offer: true };
    const log = await mockFriends(page, state);
    // Список «Для других» читается с сервера (GET) — его согласие подставляем из того же state, что меняет PUT подставного сервера
    await page.route(/\/api\/account\/others$/, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const res = await route.fetch();
      return route.fulfill({ response: res, json: { ...(await res.json()), share: state.share } });
    });
    await openLibrary(page);
    await menu(page, 'Настройки');
    await expect(page.locator('.settings-content')).toBeVisible();
    if (await page.locator('.settings-row').count()) await page.locator('.settings-row', { hasText: 'Для других' }).click();
    else await openSettingsTab(page, 'Для других');
    const sw = page.locator('.set-toggle', { hasText: 'Показывать мой прогресс' }).locator('input');
    await expect(sw).not.toBeChecked();
    await sw.click();
    await expect.poll(() => log.put).toEqual([{ share: true }]);
    await expect(sw).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(page.locator('.settings-content')).toHaveCount(0);
    await openGame(page, TITLE);
    await expect(page.locator('.modal-content .friends-fold')).toContainText('Анна, Ваня');
  });

  test('нет других людей (shared:false): ни /friends, ни /choices/friends не спрашиваются', async ({ page }) => {
    const log = await mockFriends(page, { shared: false, share: 'on' });
    await openLibrary(page);
    await openGame(page, TITLE);
    await openTab(page, 'Выборы');
    await expect(page.locator('.br-q')).toHaveCount(1);
    expect(log.friends).toBe(0);
    expect(log.picks).toBe(0);
    await expect(page.locator('.friends-fold')).toHaveCount(0);
    await expect(page.locator('.br-who')).toHaveCount(0);
  });

  test('«Выборы»: имена друзей у своих вариантов, четверо — «+2», полный список в aria-label', async ({ page }) => {
    const log = await mockFriends(page, { share: 'on', picks: { people: ['Анна', 'Ваня', 'Боря', 'Ира'], picks: { 'm3e5p0:4': { 0: [0], 1: [0, 1, 2, 3] }, 'чужой:1': { 0: [0] } } } });
    await openLibrary(page);
    await openGame(page, TITLE);
    await openTab(page, 'Выборы');
    const ans = page.locator('.br-q .br-a');
    await expect(ans).toHaveCount(3);
    await expect(ans.nth(0).locator('.br-who')).toHaveText('Анна');
    await expect(ans.nth(0).locator('.br-who')).toHaveAttribute('aria-label', 'Выбирали: Анна');
    await expect(ans.nth(1).locator('.br-who')).toHaveText('Анна, Ваня +2');
    await expect(ans.nth(1).locator('.br-who')).toHaveAttribute('aria-label', 'Выбирали: Анна, Ваня, Боря, Ира');
    await expect(ans.nth(2).locator('.br-who')).toHaveCount(0);
    // Вопрос, которого человек не встречал, не нарисован вовсе
    await expect(page.locator('.br-q')).toHaveCount(1);
    expect(log.picks).toBe(1);
    // Фильтр «Только неопробованные» работает, как раньше
    await page.locator('.br-only').click();
    await expect(page.locator('.br-q .br-a')).toHaveCount(3);
  });
});
