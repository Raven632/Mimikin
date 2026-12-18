import { test, expect } from '../fixtures.js';
import { mockScene, openScene, branchSteps } from '../scene.js';

// Выбор кнопками в плеере сцены на телефоне. Стоя — во всю ширину в чёрном поле под картинкой (полоса реплик на выборе
// прячется), от четырёх вариантов — два столбца; лёжа — узкое меню у правого края; касание кнопки — не жест увеличения
const toChoice = async (page, count) => {
  const text = page.locator('.scene-text');
  await expect(text).toHaveText('Line 1');
  await page.touchscreen.tap(195, 120);
  await expect(text).toHaveText('Question?');
  await page.touchscreen.tap(195, 120);
  await expect(page.locator('.scene-choose-opt')).toHaveCount(count);
};
const stage = (page) => page.evaluate(() => new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.scene-stage')).transform).a);

test.describe('телефон стоя: выбор кнопками', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('четыре варианта — два столбца под картинкой, на CG не больше 8 px; полоса реплик на выборе спрятана; касание — ветка', async ({ page }) => {
    const options = ['Only Cake ?', 'Cake + Tea ? and then a long label that wraps', 'No', 'Other scene'];
    await mockScene(page, { scene: () => branchSteps({ options, kinds: ['main', 'branch', 'empty', 'copy'] }) });
    await openScene(page);
    await toChoice(page, 4);
    const menu = await page.locator('.scene-choose').boundingBox();
    const cg = await page.locator('.scene-screen').boundingBox();
    const bar = await page.locator('.scene-bar').boundingBox();
    expect(menu.y).toBeGreaterThanOrEqual(cg.y + cg.height - 8);
    expect(menu.y + menu.height).toBeLessThanOrEqual(bar.y);
    // Во всю ширину (поля .scene-ui — 12 px)
    expect(menu.width).toBeGreaterThan(390 - 30);
    await expect(page.locator('.scene-seek')).toBeHidden();
    // Два столбца: 1 и 2 в одном ряду; кнопки не ниже 40 px; длинная подпись — целиком, переносом
    const opts = page.locator('.scene-choose-opt');
    const [a, b] = [await opts.nth(0).boundingBox(), await opts.nth(1).boundingBox()];
    expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(1);
    for (let k = 0; k < 4; k++) expect((await opts.nth(k).boundingBox()).height).toBeGreaterThanOrEqual(40);
    const label = page.locator('.scene-choose-label').nth(1);
    expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    // Касание варианта — его ветка; полоса снова на месте
    await opts.nth(1).tap();
    await expect(page.locator('.scene-text')).toHaveText('Tea 1');
    await expect(page.locator('.scene-seek')).toBeVisible();
  });

  test('«Без спойлеров»: закрытый вариант — замок, подпись «Не выбирали в игре» на телефоне спрятана; первое касание зовёт нажать ещё раз, второе играет ветку', async ({ page }) => {
    await mockScene(page, { scene: () => branchSteps({ lk: [1] }) });
    await openScene(page);
    await toChoice(page, 2);
    const opt = page.locator('.scene-choose-opt').nth(1);
    await expect(opt.locator('.scene-choose-lock')).toBeVisible();
    // Подпись есть для диктора, но на экране её нет (как у копии и длинной ветки)
    expect((await opt.locator('small').boundingBox()).width).toBeLessThanOrEqual(1);
    await opt.tap();
    await expect(opt.locator('small')).toHaveText('Нажмите ещё раз, чтобы посмотреть');
    expect((await opt.locator('small').boundingBox()).width).toBeGreaterThan(40);
    await expect(page.locator('.scene-choose-opt')).toHaveCount(2);
    await opt.tap();
    await expect(page.locator('.scene-text')).toHaveText('Tea 1');
  });

  test('касание кнопки — не жест увеличения: два пальца, один на кнопке, картинку не увеличивают', async ({ page }) => {
    await mockScene(page, { scene: () => branchSteps() });
    await openScene(page);
    await toChoice(page, 2);
    const btn = await page.locator('.scene-choose-opt').nth(1).boundingBox();
    const cdp = await page.context().newCDPSession(page);
    const touches = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
    const bx = btn.x + btn.width / 2;
    const by = btn.y + btn.height / 2;
    await touches('touchStart', [[bx, by], [195, 400]]);
    for (let i = 1; i <= 6; i++) await touches('touchMove', [[bx, by + i * 8], [195, 400 - i * 25]]);
    await touches('touchEnd', []);
    await page.waitForTimeout(300);
    expect(await stage(page)).toBeCloseTo(1, 3);
    await expect(page.locator('.scene-choose-opt')).toHaveCount(2);
  });
});

test.describe('телефон лёжа: выбор кнопками', () => {
  test.use({ viewport: { width: 844, height: 390 } });

  test('узкое меню у правого края: середина CG свободна, строки вопроса нет, пять вариантов на экране', async ({ page }) => {
    const options = ['Only Cake ?', 'Cake + Tea ?', 'Another scene', 'Cancel', 'Very long'];
    await mockScene(page, { scene: () => branchSteps({ options, kinds: ['main', 'branch', 'copy', 'empty', 'big'] }) });
    await openScene(page);
    await toChoice(page, 5);
    const menu = await page.locator('.scene-choose').boundingBox();
    expect(menu.width).toBeLessThanOrEqual(200);
    expect(menu.x + menu.width).toBeGreaterThanOrEqual(844 - 14);
    expect(menu.x).toBeGreaterThan(844 / 2 + 150);
    expect(menu.y).toBeGreaterThanOrEqual(0);
    await expect(page.locator('.scene-choose-q')).toBeHidden();
    // Меню над полосой реплик, не на ней
    const seek = await page.locator('.scene-seek').boundingBox();
    expect(menu.y + menu.height).toBeLessThanOrEqual(seek.y);
    // Последний вариант виден (список прокручивается, если не влез)
    await page.locator('.scene-choose-opt').nth(4).scrollIntoViewIfNeeded();
    await expect(page.locator('.scene-choose-opt').nth(4)).toBeInViewport();
    await page.locator('.scene-choose-opt').nth(1).tap();
    await expect(page.locator('.scene-text')).toHaveText('Tea 1');
  });
});
