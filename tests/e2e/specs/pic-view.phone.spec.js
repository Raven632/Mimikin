import { test, expect, openLibrary, openGame } from '../fixtures.js';

// Просмотр кадров окна игры на телефоне (PicViewer): после свайпа пальцем крестик и стрелки должны нажиматься.
// Раньше признак «жест разобран лентой» оставался от свайпа, и касание кнопки отменялось в touchend как «нажатие после жеста»
test.describe('просмотр кадров окна игры на телефоне', () => {
  test('свайп листает, после него крестик и стрелка нажимаются', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await expect(page.locator('.screen-thumb')).toHaveCount(3);
    await page.locator('.screen-thumb').first().tap();
    const view = page.locator('.pic-view');
    const counter = view.locator('.lightbox-counter');
    await expect(counter).toHaveText('1 / 3');
    await page.waitForFunction(() => document.querySelector('.pic-view > img:not(.gallery-layer)')?.complete);

    // Палец справа налево со скоростью человека — следующая картинка. Нажатие — как человек, не в ту же миллисекунду: касание
    // сразу после быстрого искусственного свайпа Chromium тратит на остановку инерции, и click не рождается ни у какой кнопки
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
    await touch('touchStart', [[300, 420]]);
    for (let k = 1; k <= 10; k++) { await touch('touchMove', [[300 - k * 20, 422]]); await page.waitForTimeout(25); }
    await touch('touchEnd', []);
    await expect(counter).toHaveText('2 / 3');
    await expect(view.locator('.gallery-layer')).toHaveCount(0);
    await page.waitForTimeout(1200);

    // Стрелка после свайпа листает, крестик закрывает
    await view.getByRole('button', { name: 'Следующая картинка' }).tap();
    await expect(counter).toHaveText('3 / 3');
    await view.getByRole('button', { name: 'Закрыть' }).tap();
    await expect(view).toHaveCount(0);
    await expect(page.locator('.modal-content')).toBeVisible();
  });
});
