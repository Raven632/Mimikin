import { test, expect, openLibrary, openGame, menu } from '../fixtures.js';
import { mockGallery } from '../galleryMock.js';
import { startShow, moreItem } from '../filmMock.js';

// «Кадр собран неправильно» (только владелец): строка «Ещё» в просмотре убирает кадр у всех, показ убранные пропускает, список в «Ревизии»
// с «Вернуть». Ответы сервера подставляем
const open = async (page) => {
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await page.locator('.act-gallery').click();
  await page.locator('.gallery-tile').first().click({ timeout: 20_000 });
};
const brokenRoute = async (page, { files = [], frames = [] } = {}) => {
  const posts = [];
  await page.route(/\/api\/pictures\/broken/, (route) => {
    const r = route.request();
    if (r.method() === 'POST') { posts.push(r.postDataJSON()); return route.fulfill({ json: { ok: true } }); }
    return route.fulfill({ json: new URL(r.url()).searchParams.get('game') ? { files } : { frames } });
  });
  return posts;
};

test.describe('кадр собран неправильно', () => {
  test('строка «Ещё» в просмотре: кадр уходит в список, просмотр идёт к следующему', async ({ page }) => {
    await mockGallery(page);
    const posts = await brokenRoute(page);
    await open(page);
    await expect(page.locator('.gallery-view > img:not(.gallery-layer)')).toHaveAttribute('src', /p1\.png/);
    await moreItem(page, 'Кадр собран неправильно');
    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0]).toEqual({ game: 'Starfall_Inn', file: 'p1.png', broken: true });
    await expect(page.locator('.gallery-view > img:not(.gallery-layer)')).toHaveAttribute('src', /p2\.png/);
  });

  test('«Показ» пропускает убранный кадр', async ({ page }) => {
    await mockGallery(page);
    await brokenRoute(page, { files: ['p2.png'] });
    await open(page);
    await startShow(page);
    await expect(page.locator('.gallery-view > img:not(.gallery-layer)')).toHaveAttribute('src', /p3\.png/, { timeout: 8_000 });
  });

  test('«Ревизия»: список убранных кадров, «Вернуть» убирает строку и шлёт запрос', async ({ page }) => {
    const posts = await brokenRoute(page, { frames: [{ game: 'Starfall_Inn', file: '@cg/abc', at: Date.now() - 60_000, off: false }] });
    await openLibrary(page);
    await menu(page, 'Статистика');
    await page.locator('.library-tab', { hasText: 'Ревизия' }).click();
    const row = page.locator('.audit-item-static', { hasText: 'Starfall' });
    await expect(row).toBeVisible({ timeout: 15_000 });
    await row.getByRole('button', { name: 'Вернуть' }).click();
    await expect(row).toHaveCount(0);
    expect(posts[0]).toEqual({ game: 'Starfall_Inn', file: '@cg/abc', broken: false });
  });
});
