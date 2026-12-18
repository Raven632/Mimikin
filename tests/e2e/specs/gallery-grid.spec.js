import { test, expect, openLibrary, openGame } from '../fixtures.js';

// Сетка и шапка галереи игры: с какого чипа открывается, узкая строка при прокрутке, подписи и имена плиток, пустые наборы Spine.
// Оглавление подставляем: в демо-играх нет ни анимаций, ни наборов Spine
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const mock = async (page, albums) => {
  await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill({ json: { state: 'ready', v: 31, screen: { w: 816, h: 624 }, counts: { cg: 1 }, albums } }));
  await page.route(/\/api\/gallery\/Starfall_Inn\/(thumb|image)\?/, (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
};
const cg = (n) => Array.from({ length: n }, (_, i) => ({ key: `img/pictures/c${i}`, kind: 'cg', w: 816, h: 624, files: [`c${i}.png`], cover: `c${i}.png` }));
const anim = (n) => Array.from({ length: n }, (_, i) => ({ key: `img/animations/a${i}`, kind: 'animation', w: 816, h: 624, files: [`a${i}.png`], cover: `a${i}.png`, anim: true }));
const open = async (page) => { await openLibrary(page); await openGame(page, 'Starfall Inn'); await page.locator('.act-gallery').click(); };

test.describe('галерея игры: сетка и шапка', () => {
  test('открывается на чипе, где больше всего: у игры из анимаций — «Анимации», а не почти пустой CG', async ({ page }) => {
    await mock(page, [...cg(2), ...anim(9)]);
    await open(page);
    await expect(page.locator('.gallery-tabs .chip.active')).toContainText('Анимации');
    await expect(page.locator('.gallery-tile')).toHaveCount(9);
    // Выбор человека не затирается
    await page.locator('.gallery-tabs .chip', { hasText: 'CG' }).click();
    await expect(page.locator('.gallery-tile')).toHaveCount(2);
  });

  test('при равенстве — CG; плитки CG — формы экрана игры, у плиток есть имя для чтения с экрана, первые не lazy', async ({ page }) => {
    await mock(page, [...cg(30), ...anim(3)]);
    await open(page);
    await expect(page.locator('.gallery-tabs .chip.active')).toContainText('CG');
    const tile = page.locator('.gallery-tile').first();
    await expect(tile).toHaveAttribute('aria-label', 'CG 1');
    const box = await tile.boundingBox();
    expect(Math.abs(box.width / box.height - 816 / 624)).toBeLessThan(0.03);
    await expect(tile.locator('img')).not.toHaveAttribute('loading', 'lazy');
    await expect(page.locator('.gallery-tile').nth(20).locator('img')).toHaveAttribute('loading', 'lazy');
  });

  test('миниатюра не пришла (сервер перезапускается): пока ждёт повтор, значка «битой картинки» на плитке нет, потом картинка встаёт', async ({ page }) => {
    await mock(page, cg(1));
    let asked = 0;
    await page.route(/\/api\/gallery\/Starfall_Inn\/thumb\?/, (route) => (++asked === 1 ? route.fulfill({ status: 503, body: '' }) : route.fulfill({ body: PNG, contentType: 'image/png' })));
    await open(page);
    // Первый ответ — 503, повтор через секунду: в этот промежуток упавшая картинка не должна быть видна
    await expect.poll(() => page.locator('.gallery-tile img.retry-wait').count()).toBe(1);
    const shown = await page.evaluate(() => [...document.querySelectorAll('.gallery-tile img')]
      .filter((img) => img.complete && img.naturalWidth === 0 && getComputedStyle(img).opacity !== '0').length);
    expect(shown).toBe(0);
    await expect(page.locator('.gallery-tile img.loaded')).toHaveCount(1, { timeout: 10_000 });
  });

  test('шапка при прокрутке: сверху остаётся одна строка с названием, разделом, чипом и «Закрыть»', async ({ page }) => {
    await mock(page, [...cg(60), ...anim(3)]);
    await open(page);
    const mini = page.locator('.gallery-mini');
    await expect(mini).not.toHaveClass(/\bon\b/);
    await expect(mini.locator('.gallery-mini-close')).toBeHidden();
    await page.locator('.gallery').evaluate((el) => { el.scrollTop = 600; });
    await expect(mini).toHaveClass(/\bon\b/);
    await expect(mini.locator('.gallery-mini-game')).toContainText('Starfall Inn');
    await expect(mini.locator('.gallery-mini-where')).toContainText('Картинки');
    await expect(mini.locator('.gallery-mini-chip')).toHaveText('CG');
    // Строка лежит у верхнего края окна
    expect((await mini.locator('.gallery-mini-here').boundingBox()).y).toBeLessThanOrEqual(1);
    // Название ведёт обратно к разделам
    await mini.locator('.gallery-mini-here').click();
    await expect.poll(() => page.locator('.gallery').evaluate((el) => el.scrollTop)).toBeLessThan(150);
    await page.locator('.gallery').evaluate((el) => { el.scrollTop = 600; });
    await mini.locator('.gallery-mini-close').click();
    await expect(page.locator('.gallery')).toHaveCount(0);
  });

  // Приоритет — картинка: название и число кадров не лежат на ней, а стоят тусклой строкой под плиткой
  test('подпись плитки — под картинкой, а не поверх неё', async ({ page }) => {
    await mock(page, [
      { key: 'img/pictures/Hall', kind: 'backdrop', w: 816, h: 624, files: ['c.png', 'd.png', 'e.png'], cover: 'c.png' },
    ]);
    await open(page);
    await page.locator('.gallery-tabs .chip', { hasText: 'Фоны' }).click();
    const tile = page.locator('.tile-cell .gallery-tile');
    await expect(tile).toHaveCount(1);
    await expect(tile.locator('.gallery-name, .gallery-count')).toHaveCount(0);
    const cap = page.locator('.tile-cell .tile-cap');
    await expect(cap.locator('.gallery-name')).toHaveText('Hall');
    await expect(cap.locator('.tile-cap-n')).toHaveText('3 кадра');
    const [t, c] = [await tile.boundingBox(), await cap.boundingBox()];
    expect(c.y).toBeGreaterThanOrEqual(t.y + t.height - 1);
    // Нажатие по подписи ничего не открывает — это не кнопка (плитка над ней — кнопка)
    await expect(cap).not.toHaveJSProperty('tagName', 'BUTTON');
  });

  test('«Персонажи» и «Фоны» подписаны именем папки, служебные имена (EV010s) — нет; пустой набор Spine — знак мимика', async ({ page }) => {
    await mock(page, [
      { key: 'img/faces/Alice', kind: 'portrait', w: 144, h: 144, files: ['a.png'], cover: 'a.png' },
      { key: 'img/faces/EV010s', kind: 'portrait', w: 144, h: 144, files: ['b.png'], cover: 'b.png' },
      { key: 'img/pictures/Hall', kind: 'backdrop', w: 816, h: 624, files: ['c.png'], cover: 'c.png' },
      { key: 'spine/hero', kind: 'animation', w: 400, h: 400, files: ['hero/idle', 'hero/walk'], cover: 'hero/idle', spine: { skeleton: 'hero' } },
    ]);
    await page.route(/\/api\/gallery\/Starfall_Inn\/rig-cover/, (route) => route.fulfill({ status: 404, body: '' }));
    await open(page);
    await page.locator('.gallery-tabs .chip', { hasText: 'Персонажи' }).click();
    await expect(page.locator('.tile-cell .gallery-name')).toHaveText(['Alice']);
    await page.locator('.gallery-tabs .chip', { hasText: 'Фоны' }).click();
    await expect(page.locator('.tile-cell .gallery-name')).toHaveText(['Hall']);
    await page.locator('.gallery-tabs .chip', { hasText: 'Анимации' }).click();
    await expect(page.locator('.gallery-tile-empty.rig svg')).toBeVisible();
    await expect(page.locator('.tile-cell .gallery-name')).toHaveText(['hero']);
  });
});
