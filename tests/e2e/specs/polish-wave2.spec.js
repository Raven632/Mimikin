import { test, expect, openLibrary, openGame, menu, openViewRow, enterSelect } from '../fixtures.js';

// Волна 2 полировки: Статистика с неподвижной полосой, порядок Tab и «История сейвов» в окне игры

test('Статистика: вкладки и крестик не уезжают при прокрутке, окно не меняет высоту при смене вкладки', async ({ page }) => {
  await openLibrary(page);
  await menu(page, 'Статистика');
  const win = page.locator('.library-content');
  await expect(win).toBeVisible();
  const h0 = (await win.boundingBox()).height;
  const body = page.locator('.library-body');
  // Листается содержимое, а не окно
  await body.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(page.locator('.library-tabs')).toBeInViewport();
  await expect(win.locator('.modal-close')).toBeInViewport();
  for (const tab of ['Ревизия', 'Место', 'Статистика']) {
    await page.locator('.library-tab', { hasText: tab }).click();
    await expect(page.locator('.library-tab.active')).toHaveText(tab);
    expect(Math.abs((await win.boundingBox()).height - h0)).toBeLessThanOrEqual(1);
  }
});

test.describe('окно игры', () => {
  const slot = { key: 'RPG File2', shot: false, versions: [], current: { at: 2000, summary: { map: 'Hall' } } };
  const mocks = async (page, slots) => {
    await page.route(/\/api\/saves\/history\/Ember_and_Frost(\?.*)?$/, (route) => route.fulfill({ json: { slots } }));
    await page.route(/\/api\/marks\/Ember_and_Frost$/, (route) => route.fulfill({ json: [] }));
  };

  test('Tab идёт сверху вниз: «Продолжить», потом «Моя игра», а не после «Играть»', async ({ page }) => {
    await mocks(page, [slot]);
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    const order = await page.locator('.modal-content').evaluate((root) => {
      const top = (sel) => root.querySelector(sel).getBoundingClientRect().top;
      const all = [...root.querySelectorAll('button, a[href], input, [tabindex="0"]')];
      const at = (sel) => all.indexOf(root.querySelector(sel));
      return { play: at('#modal-play-btn'), cont: at('.continue-line-go'), mine: at('.mine-fold'), tabs: at('.modal-tab.active'), mineBelowContinue: top('.mine-fold') > top('.continue-line') };
    });
    expect(order.mineBelowContinue).toBe(true);
    expect(order.play).toBeLessThan(order.cont);
    expect(order.cont).toBeLessThan(order.mine);
    expect(order.mine).toBeLessThan(order.tabs);
  });

  test('«История сейвов»: «← Моменты» слева над заголовком, «Моя игра» спрятана; прежних версий нет нигде — одна строка', async ({ page }) => {
    await mocks(page, [slot]);
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await page.locator('.continue-line-other').click();
    await page.locator('.saves-shelf .continue-from-all').click();
    const hist = page.locator('.save-history');
    await expect(hist).toBeVisible();
    const back = hist.locator('.save-history-back');
    await expect(back).toHaveText('Моменты');
    const [b, close] = await Promise.all([back.boundingBox(), page.locator('.modal-content > .modal-actions-top .modal-close').boundingBox()]);
    expect(b.x + b.width).toBeLessThan(close.x - 100);
    await expect(page.locator('.mine-quick, #modal-mine')).toHaveCount(0);
    await expect(hist.locator('.save-version-none')).toHaveCount(0);
    await expect(hist).toContainText('Прежних версий пока нет ни у одного слота');
    await back.click();
    await expect(hist).toHaveCount(0);
    await expect(page.locator('.mine-quick .mine-fold')).toBeVisible();
  });
});

test('режим выбора в «Списке»: отметка — своя узкая колонка слева от миниатюры, а не на ней', async ({ page }) => {
  await openLibrary(page);
  await openViewRow(page);
  await page.locator('.g-view').getByRole('button', { name: 'Список', exact: true }).click();
  await enterSelect(page);
  const card = page.locator('.library > .game-card').first();
  await expect(card.locator('.card-check')).toBeVisible();
  await expect(card.locator('.card-cover .card-check')).toHaveCount(0);
  const [check, cover] = await Promise.all([card.locator('.card-check').boundingBox(), card.locator('.card-cover').boundingBox()]);
  expect(check.x + check.width).toBeLessThanOrEqual(cover.x);
});
