import { test, expect, openLibrary, openGame } from '../fixtures.js';
import { mockFilm, startShow, moreBtn, moreMenu, moreRow } from '../filmMock.js';
import { demoIds, mockFeed, openFeed } from '../feedMock.js';

// «Как кино», «Дальше похожие» и «По вкусу» в этой версии без входов (frontend/src/framePicks.js): строгого отбора кадров нет, и эти
// места были бы всегда пусты. Даже когда сервер (подмена /film) отдал бы годные кадры, меню «Ещё» их не предлагает, а окно не спрашивает
// /film, ?film=1 и /api/taste. «Вкуса ленты» в Настройках тоже нет — settings-split.spec
const img = (page) => page.locator('.gallery-view > img:not(.gallery-layer)');

test.describe('кадры строгого отбора: входов нет', () => {
  test('галерея игры: ни «Дальше похожие» у кадра, ни «Как кино» в показе; /film не спрашивается', async ({ page }) => {
    const asked = [];
    page.on('request', (r) => { if (/\/film$|[?&]film=1|\/api\/taste/.test(r.url())) asked.push(r.url()); });
    await mockFilm(page);
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await page.locator('.gallery-tile').first().click({ timeout: 20_000 });
    await expect(img(page)).toHaveAttribute('src', /p1\.png/);
    await moreBtn(page).click();
    await expect(moreMenu(page)).toBeVisible();
    await expect(moreRow(page, 'Дальше похожие')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await startShow(page);
    await moreBtn(page).click();
    await expect(moreMenu(page)).toBeVisible();
    await expect(moreRow(page, 'Как кино')).toHaveCount(0);
    expect(asked).toEqual([]);
  });

  test('Лента: переключателя «По вкусу» нет, запомненный на устройстве режим не включается', async ({ page }) => {
    const ids = await demoIds(page);
    const seen = await mockFeed(page, { ids });
    await page.addInitScript(() => localStorage.setItem('rpg_feed_taste', '1'));
    await openFeed(page);
    await expect(page.locator('.feed .feed-switch', { hasText: 'По вкусу' })).toHaveCount(0);
    await expect(page.locator('.feed-title .taste-mark')).toHaveCount(0);
    expect(seen.feeds.length).toBeGreaterThan(0);
    expect(seen.feeds.every((u) => !u.searchParams.has('taste'))).toBe(true);
  });
});
