import { test, expect } from '../fixtures.js';
import { mockScene, openScene } from '../scene.js';

// Плеер сцены на телефоне. Лёжа (вариант 23А, 12.12.2026): панель и полоса реплик лежали на CG — теперь через 3 с без касаний
// гаснут всегда, рамка реплики опускается к краю, под ней язычок; его касание возвращает панель и ничего не нажимает. Стоя — как
// было: панель на месте. До первой CG (вариант 21А) — строка «CG с реплики N» и «К картинке», касание кнопки не листает дальше

const say = (text) => ({ k: 'say', who: 'Maid', text });
const scene = () => ({ files: ['pic0.png', 'pic1.png'], steps: [say('Intro 1'), say('Intro 2'), { k: 'pic', i: 0 }, say('One'), say('Two'), say('Three')] });

test.describe('плеер сцены на телефоне: панель лёжа и начало без CG', () => {
  test.beforeEach(async ({ page }) => { await mockScene(page, { scene }); });

  test('лёжа: панель и полоса гаснут через 3 с, реплика опускается к краю; язычок возвращает их и ничего не нажимает; касание картинки листает', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await openScene(page);
    // openScene жмёт мышью, и указатель остался над панелью — мышь над панелью держит её (у телефона мыши нет): уводим
    await page.mouse.move(422, 40);
    const text = page.locator('.scene-text');
    const ui = page.locator('.scene-ui');
    await expect(text).toHaveText('Intro 1');
    await page.locator('.scene-intro').getByRole('button', { name: 'К картинке' }).tap();
    await expect(text).toHaveText('One');
    // 3 с без касаний — панели и полосы нет совсем, реплика у нижнего края, под ней язычок
    await expect(ui).toHaveClass(/bar-off/, { timeout: 6000 });
    await expect(page.locator('.scene-bar')).toBeHidden();
    await expect(page.locator('.scene-seek')).toBeHidden();
    await expect(page.locator('.scene-box')).toBeVisible();
    const handle = page.locator('.scene-handle');
    await expect(handle).toBeVisible();
    const boxDown = await page.locator('.scene-box').boundingBox();
    expect(390 - (boxDown.y + boxDown.height)).toBeLessThanOrEqual(30);
    // Касание картинки листает, панель не зовёт
    await page.touchscreen.tap(422, 80);
    await expect(text).toHaveText('Two');
    await expect(ui).toHaveClass(/bar-off/);
    // Касание язычка — панель на месте, реплика та же: под пальцем встала панель, но её кнопка не нажалась
    const pressed = () => page.locator('.scene-bar [aria-pressed="true"]').evaluateAll((els) => els.map((el) => el.textContent || el.getAttribute('aria-label')));
    const before = await pressed();
    await handle.tap();
    await expect(ui).not.toHaveClass(/bar-off/);
    await expect(page.locator('.scene-bar')).toBeVisible();
    await expect(page.locator('.scene-handle')).toHaveCount(0);
    await page.waitForTimeout(400);
    await expect(text).toHaveText('Two');
    expect(await pressed()).toEqual(before);
    // Панель вернулась — рамка снова над ней
    const boxUp = await page.locator('.scene-box').boundingBox();
    expect(boxDown.y).toBeGreaterThan(boxUp.y + 60);
    // И снова гаснет сама
    await expect(ui).toHaveClass(/bar-off/, { timeout: 6000 });
  });

  // Ревью 12.12: касание, что вернуло панель, глотает свой щелчок. Не пришло ни отпускания, ни щелчка (жест ушёл) — ловим не дольше
  // 1,5 с: следующее настоящее касание листает, а не пропадает
  test('лёжа: панель вернули нажатием без отпускания — через 1,5 с касание картинки снова листает', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await openScene(page);
    await page.mouse.move(422, 40);
    const text = page.locator('.scene-text');
    const ui = page.locator('.scene-ui');
    await page.locator('.scene-intro').getByRole('button', { name: 'К картинке' }).tap();
    await expect(text).toHaveText('One');
    await expect(ui).toHaveClass(/bar-off/, { timeout: 6000 });
    // Только нажатие на язычок: ни отпускания, ни щелчка
    await page.locator('.scene-handle').dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, pointerId: 7 });
    await expect(ui).not.toHaveClass(/bar-off/);
    await page.waitForTimeout(1700);
    await page.touchscreen.tap(422, 80);
    await expect(text).toHaveText('Two');
  });

  test('стоя: панель не гаснет; до первой CG — строка и «К картинке», касание кнопки не листает дальше', async ({ page }) => {
    await openScene(page);
    const text = page.locator('.scene-text');
    await expect(text).toHaveText('Intro 1');
    const intro = page.locator('.scene-intro');
    await expect(intro.locator('p')).toHaveText('CG с реплики 3');
    await expect(page.locator('.scene-pic:not(.scene-anim)')).toHaveCount(0);
    // Строка и кнопка — над рамкой реплики, не на ней
    const btn = await intro.getByRole('button', { name: 'К картинке' }).boundingBox();
    const box = await page.locator('.scene-box').boundingBox();
    expect(btn.y + btn.height).toBeLessThan(box.y);
    await intro.getByRole('button', { name: 'К картинке' }).tap();
    await expect(text).toHaveText('One');
    await page.waitForTimeout(500);
    await expect(text).toHaveText('One');
    await expect(intro).toHaveCount(0);
    await page.waitForTimeout(3500);
    await expect(page.locator('.scene-ui')).not.toHaveClass(/bar-off/);
    await expect(page.locator('.scene-bar')).toBeVisible();
  });
});
