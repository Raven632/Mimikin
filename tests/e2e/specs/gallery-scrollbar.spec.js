import { test, expect } from '../fixtures.js';
import { mockHead, openHead } from '../headMock.js';

// Полоса прокрутки, которая занимает место (Windows, Linux, мышь на Mac). Без окна Playwright полосы прячет, поэтому свой запуск браузера
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

test('имена «Сцен» раскрыли, и картинки перестали влезать: ряд не мигает по кругу, страница прокручивается до низа', async ({ page }) => {
  await mockHead(page, { names: 20, scenes: 13 });
  await openHead(page);
  const cast = page.locator('.gallery-cast');
  const more = page.locator('.cast-more');
  // Высота, на которой полоса появляется от самого раскрытия, своя у каждого набора шрифтов и плиток: проходим весь промежуток
  for (let height = 800; height <= 960; height += 20) {
    await page.setViewportSize({ width: 1440, height });
    await more.click();
    await expect(cast).toHaveClass(/open/);
    const flips = await cast.evaluate((el) => new Promise((done) => {
      let n = 0;
      const watch = new MutationObserver((list) => { n += list.length; });
      watch.observe(el, { attributes: true, attributeFilter: ['class'] });
      setTimeout(() => { watch.disconnect(); done(n); }, 300);
    }));
    // Замер после раскрытия — один-два прохода, а не каждый кадр
    expect(flips, `высота ${height}`).toBeLessThanOrEqual(4);
    expect(await page.locator('.gallery').evaluate((g) => { g.scrollTop = 1e6; return Math.abs(g.scrollHeight - g.clientHeight - g.scrollTop); }), `высота ${height}`).toBeLessThanOrEqual(1);
    await more.click();
    await expect(cast).not.toHaveClass(/open/);
  }
});
