import { test, expect, openLibrary, openGame, openFilters, settled } from '../fixtures.js';
import { touch } from '../scene.js';

// Листы снизу на телефоне: меню «⋯» окна игры помещается на экран, у листов есть ручка, вниз за неё лист закрывается

// Тянем ручку вниз пальцем: через CDP, настоящие pointer-события pointerType=touch. Мышью лист не тянут (sheet.js). Палец стоит
// перед отрывом: без этого короткий рывок счёлся бы броском и закрыл лист
const drag = async (page, handle, dy) => {
  const b = await handle.boundingBox();
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  const t = await touch(page);
  await t.down(x, y);
  await t.move(x, y + dy / 2);
  await t.move(x, y + dy);
  await page.waitForTimeout(150);
  await t.up();
};

test.describe('листы снизу: телефон', () => {
  test('меню «⋯»: лист на экране, пункты по 48, «Удалить игру» последним; ручка закрывает жестом вниз', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.modal-actions .modal-more-btn').tap();
    const list = page.locator('.modal-more-list');
    await expect(list).toBeVisible();
    await settled(list);
    const vh = await page.evaluate(() => window.innerHeight);
    const box = await list.boundingBox();
    expect(box.y + box.height).toBeLessThanOrEqual(vh + 1);
    // Весь лист на экране: в «⋯» только сейвы, «Скачать игру» и «Удалить» — листать не нужно, «Удалить игру» видно сразу
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(await list.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    expect(box.width).toBeGreaterThanOrEqual(389);
    const items = list.locator('.modal-more-item:not(.modal-more-sub)');
    for (const h of await items.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(47.5);
    await expect(list.locator('.modal-more-item').last()).toHaveClass(/danger/);
    const handle = list.locator('.sheet-handle');
    await expect(handle).toBeVisible();
    await drag(page, handle, 160);
    await expect(page.locator('.modal-more-list')).toHaveCount(0);
    await expect(page.locator('.modal-content')).toBeVisible();
  });

  test('меню «⋯» закрывает и нажатие по затемнению', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.modal-actions .modal-more-btn').tap();
    await expect(page.locator('.modal-more-list')).toBeVisible();
    await page.locator('.more-scrim').tap({ position: { x: 20, y: 30 } });
    await expect(page.locator('.modal-more-list')).toHaveCount(0);
  });

  test('шторка «Фильтры»: ручка есть; короткий рывок возвращает на место, длинный закрывает без применения', async ({ page }) => {
    await openLibrary(page);
    await openFilters(page);
    const sheet = page.locator('.find-fsheet');
    const handle = sheet.locator('.sheet-handle');
    await expect(handle).toBeVisible();
    await drag(page, handle, 30);
    await expect(sheet).toBeVisible();
    await expect.poll(() => sheet.evaluate((el) => el.style.transform)).toBe('');
    await drag(page, handle, 200);
    await expect(page.locator('.find-fsheet')).toHaveCount(0);
  });

  // Лист тянется за любое место, не только за ручку (sheet.js, touchstart): палец вниз при прокрутке в самом верху — закрытие
  test('меню «⋯»: смахнуть вниз с середины листа закрывает его, ручка не нужна', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.modal-actions .modal-more-btn').tap();
    const list = page.locator('.modal-more-list');
    await expect(list).toBeVisible();
    // Тянуть — когда лист въехал: drag() берёт рамку пункта один раз, а до конца въезда она ниже на высоту листа
    await settled(list);
    await drag(page, list.locator('.modal-more-item').nth(1), 170);
    await expect(page.locator('.modal-more-list')).toHaveCount(0);
    await expect(page.locator('.modal-content')).toBeVisible();
  });

  test('шторка «Фильтры»: в прокрученной середине вниз листает, а не закрывает; у верха — тянет лист; нажатие по чипу работает', async ({ page }) => {
    await openLibrary(page);
    await openFilters(page);
    const sheet = page.locator('.find-fsheet');
    const body = sheet.locator('.find-fsheet-body');
    // Чип нажимается, как раньше: порог жеста не съедает касание
    const chip = sheet.locator('.find-fchips .chip').nth(1);
    await chip.tap();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    // Тело прокручено вниз: палец вниз едет по списку вверх, лист на месте
    const room = await body.evaluate((el) => { el.scrollTop = 120; return el.scrollTop; });
    if (room > 20) {
      await drag(page, body, 100);
      await expect(sheet).toBeVisible();
      expect(await sheet.evaluate((el) => el.style.transform)).toBe('');
      expect(await body.evaluate((el) => el.scrollTop)).toBeLessThan(room);
    }
    // В самом верху тот же жест ведёт лист вниз и закрывает
    await body.evaluate((el) => { el.scrollTop = 0; });
    await drag(page, body, 200);
    await expect(page.locator('.find-fsheet')).toHaveCount(0);
  });
});
