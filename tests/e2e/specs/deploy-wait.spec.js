import { test, expect, openHome } from '../fixtures.js';

// «Обновление ждёт» (frontend/src/components/DeployWait.jsx, api/src/services/deployWait.js): пока в библиотеке играют, под шапкой
// владельца — что идёт и до какого часа; «Установить сейчас» спрашивает и просит сервер не ждать. Ответы сервера подставляем:
// настоящая выкладка в демо-библиотеке не идёт
const WAITING = {
  waiting: true, installing: false, sha: 'abc1234def', since: Date.now() - 3600e3, deadline: Date.now() + 2 * 3600e3, now: false,
  busy: [{ kind: 'play', n: 2 }, { kind: 'translate', n: 1 }], bootedAt: 1000,
};

test.describe('обновление ждёт', () => {
  test('нет ожидания — полосы нет', async ({ page }) => {
    await page.route(/\/api\/deploy\/state$/, (route) => route.fulfill({ json: { ...WAITING, waiting: false, busy: [] } }));
    await openHome(page);
    await expect(page.locator('.deploy-wait')).toHaveCount(0);
  });

  test('ждёт: видно что идёт; «Установить сейчас» спрашивает, шлёт запрос и говорит, что начнётся; страница обновится, когда сервер перезапустится', async ({ page }) => {
    let pressed = 0;
    let boot = 1000;
    await page.route(/\/api\/deploy\/state$/, (route) => route.fulfill({ json: { ...WAITING, bootedAt: boot } }));
    await page.route(/\/api\/deploy\/now$/, (route) => { pressed++; return route.fulfill({ json: { ...WAITING, waiting: false, installing: true, now: true, busy: [], bootedAt: boot } }); });
    await openHome(page);
    const strip = page.locator('.deploy-wait');
    await expect(strip).toContainText('Обновление ждёт: идёт игра на 2 устройствах, идёт перевод');
    await page.locator('.deploy-wait-btn').click();
    await expect(page.locator('.confirm-title')).toHaveText('Установить обновление сейчас?');
    await expect(page.locator('.confirm-text')).toContainText('идёт игра на 2 устройствах, идёт перевод');
    // Отказ — ничего не уходит
    await page.keyboard.press('Escape');
    await expect(page.locator('.confirm-title')).toHaveCount(0);
    expect(pressed).toBe(0);
    await page.locator('.deploy-wait-btn').click();
    await page.locator('.confirm-ok').click();
    await expect(strip).toContainText('Установка начнётся в течение минуты');
    await expect(page.locator('.deploy-wait-btn')).toHaveCount(0);
    expect(pressed).toBe(1);
    // Сервер перезапустился (другой bootedAt) — страница обновляется сама
    const reload = page.waitForEvent('load', { timeout: 20_000 });
    boot = 2000;
    await reload;
  });
});
