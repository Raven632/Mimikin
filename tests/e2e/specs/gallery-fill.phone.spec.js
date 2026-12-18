import { test, expect } from '../fixtures.js';
import { mockGallery, openTrio } from '../galleryMock.js';
import { touch } from '../scene.js';

// Телефон стоя: «Заполнить» в просмотре галереи — широкий кадр во всю высоту, сдвиг пальцем вбок, режим помнится для следующих кадров
// (galleryView.js, useFill). Кадры подставлены широкими (16:9): у 4:3 пиксель-арта «Заполнить» не нужен
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><defs><linearGradient id="g"><stop offset="0" stop-color="#335"/><stop offset="1" stop-color="#a53"/></linearGradient></defs><rect width="1600" height="900" fill="url(#g)"/></svg>';
const img = (page) => page.locator('.gallery-view > img:not(.gallery-layer)');
const m = (page) => img(page).evaluate((el) => { const t = new DOMMatrixReadOnly(getComputedStyle(el).transform); return { a: t.a, e: t.e }; });
const fillBtn = (page) => page.locator('.gallery-view .gallery-bar [aria-label="Заполнить"]');

test.describe('телефон: «Заполнить» в просмотре галереи', () => {
  test.beforeEach(async ({ page }) => {
    await mockGallery(page);
    await page.route(/\/api\/gallery\/Starfall_Inn\/image\?/, (route) => route.fulfill({ body: SVG, contentType: 'image/svg+xml' }));
    await page.route(/\/api\/gallery\/Starfall_Inn\/thumb\?/, (route) => route.fulfill({ body: SVG, contentType: 'image/svg+xml' }));
  });

  test('кнопка есть у широкого кадра; нажали — кадр во всю высоту; следующий кадр так же; сдвиг вбок двигает, а не листает; ещё раз — целиком', async ({ page }) => {
    await openTrio(page);
    await expect(fillBtn(page)).toBeVisible();
    expect((await m(page)).a).toBe(1);
    await fillBtn(page).click();
    await expect.poll(async () => (await m(page)).a).toBeGreaterThan(3);
    // Режим помнится: следующий кадр открывается заполненным
    await page.keyboard.press('ArrowRight');
    await expect(img(page)).toHaveAttribute('src', /p2\.png/);
    await expect.poll(async () => (await m(page)).a).toBeGreaterThan(3);
    // Палец вбок двигает кадр, кадр тот же
    const before = (await m(page)).e;
    const t = await touch(page);
    await t.down(250, 400);
    await t.move(230, 400);
    await t.move(120, 400);
    await t.up();
    await expect.poll(async () => (await m(page)).e).toBeLessThan(before - 40);
    await expect(img(page)).toHaveAttribute('src', /p2\.png/);
    // Ещё раз — снова целиком, режим выключен и для следующих кадров
    await fillBtn(page).click();
    await expect.poll(async () => (await m(page)).a).toBe(1);
    expect(await page.evaluate(() => localStorage.getItem('rpg_gallery_fill'))).toBe('0');
    await page.keyboard.press('ArrowRight');
    await expect(img(page)).toHaveAttribute('src', /p3\.png/);
    expect((await m(page)).a).toBe(1);
  });
});
