import { test, expect } from '../fixtures.js';
import { mockScene, openScene, sceneRow, pressRow } from '../scene.js';

// Крупная картинка в плеере сцены на телефоне стоя: «Заполнить» — кадр во всю высоту лицом посередине и держится на следующих
// репликах; панель гаснет через 3 с, касание её места возвращает её и ничего не нажимает; щипок двумя пальцами увеличивает
// весь экран сцены, тихое касание двумя пальцами — нет; экран не гаснет (ролик keep-awake.mp4 без https)

// Кадр 816×459 (16:9, как CG): у телефона стоя поля сверху и снизу. Лицо — справа, x 600–700
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="816" height="459"><rect width="816" height="459" fill="#334"/><rect x="600" y="100" width="100" height="100" fill="#c96"/></svg>';
const say = (text) => ({ k: 'say', who: '', text });
const scene = () => ({
  files: ['pic0.png', 'pic1.png'],
  faces: { 0: [[600, 100, 100, 100]] },
  steps: [{ k: 'pic', i: 0 }, say('One'), say('Two'), { k: 'pic', i: 1 }, say('Three'), say('Four')],
});
// Масштаб и сдвиг экрана сцены, его размер
const stage = (page) => page.evaluate(() => {
  const el = document.querySelector('.scene-stage');
  const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
  return { s: m.a, x: m.e, y: m.f, w: el.offsetWidth, h: el.offsetHeight };
});

test.describe('плеер сцены на телефоне: крупная картинка', () => {
  test.beforeEach(async ({ page }) => {
    await mockScene(page, { scene });
    // Позже заданный маршрут главнее: картинки сцены — кадр 816×459
    await page.route(/\/api\/gallery\/Starfall_Inn\/image\?/, (route) => route.fulfill({ body: SVG, contentType: 'image/svg+xml' }));
  });

  test('«Заполнить»: во всю высоту, лицом посередине, держится на следующих репликах; панель гаснет и возвращается касанием её места', async ({ page }) => {
    await openScene(page);
    const text = page.locator('.scene-text');
    await expect(text).toHaveText('One');
    await page.waitForFunction(() => document.querySelector('.scene-pic')?.naturalWidth === 816);
    // «Заполнить» — строкой «⋯»: панель телефона в один ряд; «Во весь экран» у телефона стоя нет и там
    expect((await page.locator('.scene-bar').boundingBox()).height).toBeLessThanOrEqual(60);
    await expect(await sceneRow(page, 'Заполнить')).toHaveAttribute('aria-checked', 'false');
    await expect(await sceneRow(page, 'Во весь экран')).toHaveCount(0);
    await pressRow(page, 'Заполнить');
    await expect(await sceneRow(page, 'Заполнить')).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    const z = await stage(page);
    const ch = (z.w * 459) / 816;
    expect(z.s).toBeCloseTo(z.h / ch, 2);
    // Середина лица (x 650 из 816) — посередине экрана
    expect(Math.abs(z.x + z.s * ((650 * z.w) / 816) - z.w / 2)).toBeLessThan(1.5);

    // Касание картинки — следующая реплика, увеличение то же
    const same = async () => { const now = await stage(page); for (const k of ['s', 'x', 'y']) expect(now[k]).toBeCloseTo(z[k], 3); };
    await page.touchscreen.tap(z.w / 2, z.h / 3);
    await expect(text).toHaveText('Two');
    await same();
    // Другой кадр без лиц — там же, где смотрели
    await page.touchscreen.tap(z.w / 2, z.h / 3);
    await expect(text).toHaveText('Three');
    await page.waitForTimeout(300);
    await same();

    // 3 с без касаний — панель и полоса реплик гаснут, реплика остаётся
    await expect(page.locator('.scene-ui.bar-off')).toHaveCount(1, { timeout: 6000 });
    await expect(page.locator('.scene-box')).toBeVisible();
    expect(await page.locator('.scene-bar').evaluate((el) => getComputedStyle(el).opacity)).toBe('0');
    // Касание места кнопки «Закрыть» возвращает панель и ничего не нажимает: сцена открыта, реплика та же
    await page.locator('.scene-close').tap();
    await expect(page.locator('.scene-ui.bar-off')).toHaveCount(0);
    await expect(page.locator('.scene')).toBeVisible();
    await expect(text).toHaveText('Three');
    // Ещё раз «Заполнить» — снова целиком
    await pressRow(page, 'Заполнить');
    await expect(await sceneRow(page, 'Заполнить')).toHaveAttribute('aria-checked', 'false');
    expect((await stage(page)).s).toBe(1);
  });

  test('щипок двумя пальцами увеличивает весь экран сцены, тихое касание двумя пальцами — нет; экран не гаснет', async ({ page }) => {
    await openScene(page);
    const text = page.locator('.scene-text');
    await expect(text).toHaveText('One');
    // Без https у браузера нет navigator.wakeLock — экран держит крошечный ролик в странице (keepAwake.js)
    await expect(page.locator('video[src$="/keep-awake.mp4"]')).toHaveCount(1);
    const file = await page.evaluate(() => fetch('/keep-awake.mp4').then(async (r) => ({ ok: r.ok, type: r.headers.get('content-type'), size: (await r.arrayBuffer()).byteLength })));
    expect(file.ok && file.type.startsWith('video/mp4') && file.size < 4096).toBe(true);

    const cdp = await page.context().newCDPSession(page);
    const fingers = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
    // Тихое касание двумя пальцами (дрожь в 2 точки) — не увеличение
    await fingers('touchStart', [[150, 250]]);
    await fingers('touchStart', [[150, 250], [240, 250]]);
    await fingers('touchMove', [[149, 251], [241, 249]]);
    await fingers('touchEnd', []);
    await page.waitForTimeout(200);
    expect((await stage(page)).s).toBe(1);
    // Это было «скрыть» (twoFinger.js) — возвращаем тем же
    await fingers('touchStart', [[150, 250]]);
    await fingers('touchStart', [[150, 250], [240, 250]]);
    await fingers('touchEnd', []);
    await page.waitForTimeout(400);

    // Щипок: пальцы расходятся с 90 до 210 точек — увеличение около двух раз, реплика та же
    await fingers('touchStart', [[150, 250]]);
    await fingers('touchStart', [[150, 250], [240, 250]]);
    for (let k = 1; k <= 10; k++) await fingers('touchMove', [[150 - 6 * k, 250], [240 + 6 * k, 250]]);
    await fingers('touchEnd', []);
    const z = await stage(page);
    expect(z.s).toBeGreaterThan(1.8);
    expect(z.s).toBeLessThan(2.5);
    await expect(text).toHaveText('One');
    // Увеличено щипком — та же строка возвращает целиком
    await expect(await sceneRow(page, 'Заполнить')).toHaveAttribute('aria-checked', 'true');
    await pressRow(page, 'Заполнить');
    expect((await stage(page)).s).toBe(1);

    // Сцену закрыли — ролика больше нет
    await page.keyboard.press('Escape');
    await expect(page.locator('.scene')).toHaveCount(0);
    await expect(page.locator('video[src$="/keep-awake.mp4"]')).toHaveCount(0);
  });
});
