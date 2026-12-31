import { test, expect, openLibrary, menu } from '../fixtures.js';
import { COPIES, makeItems, mockBackup } from '../backupMock.js';

// Телефон: стойка с обложками по четыре в ряд, 300 игр без листания во время показа
test.use({ reducedMotion: 'no-preference' });

// Раздел открылся под пальцем: второе нажатие в ту же точку настройки 0,4 с пропускают (secondTap в SettingsModal.jsx),
// а строка копии встаёт как раз туда, где была строка раздела
const settle = (page) => page.waitForTimeout(450);

test('телефон: 300 игр — стойка стоит на месте, потом листается', async ({ page }) => {
  await mockBackup(page, { items: makeItems(300) });
  await openLibrary(page);
  await menu(page, 'Настройки');
  await page.locator('.settings-row[data-key="backup"]').tap();
  await expect(page.locator('.bk-row').first()).toBeVisible();
  await settle(page);
  // На телефоне строка нажимается целиком и раскрывает «Восстановить» и «Скачать» под собой, по одной за раз
  const rows = page.locator('.bk-row');
  await expect(rows.first().getByRole('button', { name: 'Восстановить' })).toHaveCount(0);
  await rows.first().locator('.bk-row-tap').tap();
  await rows.first().getByRole('button', { name: 'Восстановить' }).tap();
  await page.locator('.confirm-ok').tap();
  const rack = page.locator('.rb-rack');
  await expect(rack).toBeVisible();
  const cols = await rack.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
  expect(cols).toBe(4);
  const tops = [];
  const t0 = Date.now();
  for (let i = 0; i < 80 && !(await page.locator('.rb-end').innerText()); i++) {
    tops.push(await rack.evaluate((el) => el.scrollTop));
    await page.waitForTimeout(60);
  }
  expect(Date.now() - t0).toBeLessThan(5500);
  expect(tops.every((x) => x === 0)).toBeTruthy();
  await expect(page.locator('.rb-big b')).toHaveText('300');
  await rack.evaluate((el) => { el.scrollTop = 300; });
  expect(await rack.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  // Серое гнездо подписано: игра и что файлов нет
  await expect(page.locator('.rb-slot.off[title="Mock Game 1, файлов нет"]')).toHaveCount(1);
});

test('телефон: список копий — строка раскрывается нажатием, открыта одна за раз; слова «здесь» нет, когда место одно', async ({ page }) => {
  await mockBackup(page, { state: { copies: COPIES.map((c) => ({ ...c, second: false })) } });
  await openLibrary(page);
  await menu(page, 'Настройки');
  await page.locator('.settings-row[data-key="backup"]').tap();
  const rows = page.locator('.bk-row');
  await expect(rows).toHaveCount(2);
  await settle(page);
  await expect(page.locator('.bk-where')).toHaveCount(0);
  const tap = (n) => rows.nth(n).locator('.bk-row-tap');
  expect((await tap(0).boundingBox()).height).toBeGreaterThanOrEqual(44);
  await tap(0).tap();
  await expect(tap(0)).toHaveAttribute('aria-expanded', 'true');
  const act = rows.first().getByRole('button', { name: 'Скачать' });
  await expect(act).toBeVisible();
  expect((await act.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await tap(1).tap();
  await expect(rows.first().getByRole('button', { name: 'Скачать' })).toHaveCount(0);
  await expect(rows.nth(1).getByRole('button', { name: 'Скачать' })).toBeVisible();
});
