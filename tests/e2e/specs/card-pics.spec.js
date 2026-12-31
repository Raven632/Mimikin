import { test, expect, openLibrary, openGame } from '../fixtures.js';
import { mockGallery } from '../galleryMock.js';

// Картинки в карточке: «Из магазина» (сохранённые кадры) и «Из игры» (CG из галереи самой игры). Настоящий сервер и демо-игра
// с тремя кадрами магазина. Подбор CG (фоны, спойлеры, зерно дня) проверяют тесты API: картинки демо-игры слишком мелкие для
// раздела «CG», поэтому ответ подбора и галерея здесь подставлены (galleryMock.js)
const picks = (page, requests) => page.route(/\/api\/gallery\/Starfall_Inn\/picks/, (route) => {
  const url = route.request().url();
  requests.push(url);
  return route.fulfill({ json: url.includes('nospoil=1')
    ? { frames: [], total: 3, held: true }
    : { frames: ['p1.png', 'p2.png', 'p3.png'].map((file) => ({ file, w: 64, h: 48, album: 'img/pictures/trio' })), total: 3, held: false } });
});

test.describe('карточка игры: картинки', () => {
  test('переключатель «Из магазина / Из игры»: по умолчанию «Из игры» (CG из галереи), кадры магазина — по выбору, «Все кадры 3» открывает её', async ({ page }) => {
    await mockGallery(page);
    await picks(page, []);
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    const store = page.locator('.card-pics-switch button', { hasText: 'Из магазина' });
    const own = page.locator('.card-pics-switch button', { hasText: 'Из игры' });
    await expect(store).toHaveText('Из магазина 3');
    // Если у игры есть кадры, первым открыт «Из игры»
    await expect(own).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.card-pics-more')).toHaveText('Все кадры 3');
    await store.click();
    await expect(store).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.game-screens .screen-thumb')).toHaveCount(3);
    // Кадры не притемнены (на телефоне наведения нет, и тёмными они были бы всегда)
    await expect(page.locator('.game-screens img').first()).toHaveCSS('filter', 'none');
    await own.click();
    await expect(own).toHaveAttribute('aria-pressed', 'true');
    const cg = page.locator('[data-testid=card-cg] img');
    await expect(cg.first()).toBeVisible();
    expect(await cg.count()).toBeLessThanOrEqual(6);
    // Рамка — по кадру RPG Maker 816×624: в 4:3 по бокам оставались чёрные полоски
    await expect(cg.first()).toHaveCSS('aspect-ratio', '17 / 13');
    await expect(cg.first()).toHaveAttribute('src', /\/api\/gallery\/Starfall_Inn\/thumb\?f=/);
    await page.locator('.card-pics-more').click();
    await expect(page.locator('.gallery-tile').first()).toBeVisible({ timeout: 20_000 });
  });

  test('кадр «Из игры» открывает галерею сразу на этом кадре: его альбом и место в альбоме', async ({ page }) => {
    await mockGallery(page);
    await picks(page, []);
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('[data-testid=card-cg] .screen-thumb').nth(1).click();
    // Просмотр открыт на втором кадре альбома, а не на сетке галереи и не на первом кадре
    await expect(page.locator('.gallery-view > img:not(.gallery-layer)')).toHaveAttribute('src', /p2\.png/, { timeout: 20_000 });
  });

  test('«Без спойлеров»: в CG только найденные сцены; у игры без найденных — сказано об этом и есть путь в галерею', async ({ page }) => {
    const asked = [];
    await mockGallery(page);
    await picks(page, asked);
    await page.addInitScript(() => localStorage.setItem('rpg_scenes_nospoil', '1'));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    // Начата, ничего не найдено: открыт ряд магазина, «Из игры» — по выбору
    const store = page.locator('.card-pics-switch button', { hasText: 'Из магазина' });
    await expect(store).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.game-screens .screen-thumb')).toHaveCount(3);
    await page.locator('.card-pics-switch button', { hasText: 'Из игры' }).click();
    await expect(page.locator('.state-empty')).toBeVisible();
    expect(asked.every((u) => u.includes('nospoil=1'))).toBe(true);
    await expect(page.locator('.state-empty')).toContainText('Без спойлеров');
    await expect(page.locator('[data-testid=card-cg]')).toHaveCount(0);
    await expect(page.locator('.card-pics-more')).toBeVisible();
  });

  test('«Скрывать ненайденные» для не начатой игры доходит до карточки (force=1)', async ({ page }) => {
    const asked = [];
    await mockGallery(page);
    await picks(page, asked);
    await page.addInitScript(() => { localStorage.setItem('rpg_scenes_nospoil', '1'); localStorage.setItem('rpg_scenes_nospoil_game:Starfall_Inn', '1'); });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await expect.poll(() => asked.some((u) => u.includes('force=1'))).toBe(true);
  });

  test('игра без галереи: переключателя нет, кадры магазина как раньше', async ({ page }) => {
    await page.route(/\/api\/gallery\/Starfall_Inn\/picks/, (route) => route.fulfill({ json: { frames: [], total: 0, held: false } }));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await expect(page.locator('.game-screens .screen-thumb')).toHaveCount(3);
    await expect(page.locator('.card-pics-switch')).toHaveCount(0);
  });
});
