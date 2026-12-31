import { test, expect, openLibrary, openGame, galleryTab } from '../fixtures.js';
import { mockGallery, openTrio } from '../galleryMock.js';
import { mockScene, openAlbum, openScene, sceneRow, pressRow } from '../scene.js';

// Удобство просмотра галереи: сетка возвращается к кадру, где закрыли; миниатюра под любым кадром; F и Enter; галерея и сцена
// продолжаются с места (viewResume.js). Сервер подменён: в демо-библиотеке своих картинок нет
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const img = (page) => page.locator('.gallery-view > img:not(.gallery-layer)');
const lines = (n) => Array.from({ length: n }, (_, i) => ({ k: 'say', who: '', text: `Line ${i + 1}` }));
const open = async (page) => {
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await page.locator('.act-gallery').click();
};

test.describe('галерея: сетка возвращается к кадру, где закрыли', () => {
  test('закрыли на плитке дальше первых 48 — сетка догружается, плитка в фокусе и на виду', async ({ page }) => {
    const albums = Array.from({ length: 70 }, (_, i) => ({ key: `img/pictures/a${i}`, kind: 'cg', w: 64, h: 48, files: [`p${i}.png`], cover: `p${i}.png` }));
    await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill({ json: { state: 'ready', v: 4, screen: { w: 816, h: 624 }, counts: { cg: 70 }, albums } }));
    await page.route(/\/api\/gallery\/Starfall_Inn\/(thumb|image)\?/, (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
    await open(page);
    await page.locator('.gallery-tile').first().click({ timeout: 20_000 });
    await expect(img(page)).toBeVisible();
    // End — последний кадр списка: его плитки в сетке ещё нет (подгружено 48)
    await expect(page.locator('.gallery-tile')).toHaveCount(48);
    await page.keyboard.press('End');
    await expect(img(page)).toHaveAttribute('src', /p69\.png/);
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery-view')).toHaveCount(0);
    const last = page.locator('.gallery-tile[data-akey="img/pictures/a69"]');
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport();
    expect(await page.locator('.gallery-tile').count()).toBeGreaterThanOrEqual(70);
  });
});

test.describe('галерея: миниатюра под кадром', () => {
  test('кадр, открытый не с обложки, пока грузится целиком, лежит на своей миниатюре', async ({ page }) => {
    await mockGallery(page);
    // Второй кадр отдаём медленно: миниатюра обязана быть под ним
    await page.route(/\/api\/gallery\/Starfall_Inn\/image\?f=p2\.png/, async (route) => {
      await new Promise((done) => setTimeout(done, 1500));
      await route.fallback();
    });
    await openTrio(page);
    await page.keyboard.press('ArrowRight');
    await expect(img(page)).toHaveAttribute('src', /p2\.png/);
    expect(await img(page).evaluate((el) => getComputedStyle(el).backgroundImage)).toContain('thumb?f=p2.png');
    await expect.poll(() => img(page).evaluate((el) => getComputedStyle(el).backgroundImage), { timeout: 5000 }).toBe('none');
  });
});

test.describe('галерея: F и Enter в просмотре', () => {
  test('F — весь экран и обратно', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => true, configurable: true }));
    await mockGallery(page);
    await openTrio(page);
    await page.keyboard.press('KeyF');
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className || '')).toContain('gallery-view');
    await page.keyboard.press('KeyF');
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
  });

  test('Enter на кадре со сценой запускает «Смотреть сцену»', async ({ page }) => {
    await mockScene(page, { scene: () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, ...lines(3)] }) });
    await openAlbum(page);
    await expect(page.locator('.scene')).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(page.locator('.scene')).toBeVisible();
    await expect(page.locator('.scene-text')).toHaveText('Line 1');
  });
});

test.describe('галерея и сцены продолжаются с места', () => {
  test('галерея открывается на том же чипе, над сеткой — «Дальше с кадра …», нажатие открывает тот кадр', async ({ page }) => {
    const albums = [
      { key: 'img/pictures/cg1', kind: 'cg', w: 64, h: 48, files: ['p1.png'], cover: 'p1.png' },
      { key: 'img/pictures/ch1', kind: 'portrait', w: 64, h: 48, files: ['p2.png', 'p3.png'], cover: 'p2.png' },
      { key: 'img/pictures/ch2', kind: 'portrait', w: 64, h: 48, files: ['p4.png'], cover: 'p4.png' },
    ];
    await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill({ json: { state: 'ready', v: 4, screen: { w: 816, h: 624 }, counts: { cg: 1, portrait: 2 }, albums } }));
    await page.route(/\/api\/gallery\/Starfall_Inn\/(thumb|image)\?/, (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
    await open(page);
    await expect(page.locator('.gallery-resume')).toHaveCount(0);
    await page.locator('.gallery-tabs .chip', { hasText: 'Персонажи' }).click({ timeout: 20_000 });
    await page.locator('.gallery-tile').nth(0).click();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(img(page)).toHaveAttribute('src', /p4\.png/);
    await page.keyboard.press('Escape');
    // Закрыли саму галерею и открыли заново: чип «Персонажи», строка о втором альбоме
    await page.locator('.gallery-close').click();
    await expect(page.locator('.gallery')).toHaveCount(0);
    await page.locator('.act-gallery').click();
    await expect(page.locator('.gallery-tabs .chip.active')).toContainText('Персонажи', { timeout: 20_000 });
    const line = page.locator('.gallery-resume .tag-reset');
    await expect(line).toHaveText('Дальше с кадра 2 из 2');
    await line.click();
    await expect(img(page)).toHaveAttribute('src', /p4\.png/);
    // Строка остаётся в потоке (плитки не сдвинутся, когда просмотр закроют), но под просмотром невидима
    await expect(page.locator('.gallery-resume')).toBeHidden();
  });

  test('сцену закрыли посреди — в следующий раз она с той же реплики, в «⋯» — «Сначала»', async ({ page }) => {
    await mockScene(page, { scene: () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, ...lines(6)] }) });
    await openScene(page);
    const text = page.locator('.scene-text');
    await expect(text).toHaveText('Line 1');
    await expect(await sceneRow(page, 'Сначала')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await pressRow(page, 'Текст сразу');
    for (let i = 2; i <= 4; i++) {
      await page.keyboard.press('ArrowRight');
      await expect(text).toHaveText(`Line ${i}`);
    }
    await page.keyboard.press('Escape');
    await expect(page.locator('.scene')).toHaveCount(0);
    await page.locator('.gallery-play', { hasText: 'Смотреть сцену' }).click();
    await expect(text).toHaveText('Line 4');
    // Первой строкой «⋯»: сцена продолжилась с середины
    await expect((await sceneRow(page, /./)).first()).toHaveText('Сначала');
    await pressRow(page, 'Сначала');
    await expect(text).toHaveText('Line 1');
    await expect(await sceneRow(page, 'Сначала')).toHaveCount(0);
    await page.keyboard.press('Escape');
    // С начала — и забыто: закрыли сразу, в следующий раз снова с первой
    await page.keyboard.press('Escape');
    await page.locator('.gallery-play', { hasText: 'Смотреть сцену' }).click();
    await expect(text).toHaveText('Line 1');
  });

  test('досмотрели до конца — сцена в следующий раз с начала', async ({ page }) => {
    await mockScene(page, { scene: () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, ...lines(3)] }) });
    await openScene(page);
    const text = page.locator('.scene-text');
    await pressRow(page, 'Текст сразу');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(text).toHaveText('Line 3');
    await page.keyboard.press('Escape');
    await page.locator('.gallery-play', { hasText: 'Смотреть сцену' }).click();
    await expect(text).toHaveText('Line 1');
  });
});

test.describe('«Избранное»: сетка, F и Enter', () => {
  const item = (n, extra = {}) => ({ game: 'Starfall_Inn', file: `p${n}.png`, kind: 'cg', at: 100 - n, ...extra });
  test('закрыли на третьем кадре — в фокусе третья плитка; F — весь экран; Enter запускает сцену кадра', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => true, configurable: true }));
    await mockScene(page, { scene: () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, ...lines(2)] }) });
    await page.route(/\/api\/pictures\/status/, (route) => route.fulfill({ json: { state: 'ready', analysis: { on: true, state: 'done' }, tagged: true, faved: true } }));
    await page.route(/\/api\/favorites(\?film=1)?$/, (route) => route.fulfill({ json: [item(1), item(2), item(3, { scene: { key: 'events/00001/Night scene', n: 0, title: 'Сцена' } }), item(4)] }));
    await openLibrary(page);
    await galleryTab(page, 'Избранное');
    await page.locator('.favorites .gallery-tile').first().click();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('KeyF');
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className || '')).toContain('gallery-view');
    await page.keyboard.press('KeyF');
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
    await page.keyboard.press('Enter');
    await expect(page.locator('.scene')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.scene')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.favorites .gallery-view')).toHaveCount(0);
    await expect(page.locator('.favorites .gallery-tile').nth(2)).toBeFocused();
  });
});
