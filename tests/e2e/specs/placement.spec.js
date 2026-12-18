import { test, expect, openHome, openLibrary, openSites } from '../fixtures.js';

// Одно правило места для списков и меню (frontend/src/placement.js): вниз, если помещается; иначе вверх; иначе туда, где больше,
// с потолком высоты. Страницу ради списка не крутим. Берём «Порядок» библиотеки и сдвигаем его строку, чтобы кнопка встала
// у нужного края окна
const order = (page) => page.locator('.picker.sort-order').first();
const moveBarTo = (page, bottomY) => order(page).locator('.picker-btn').evaluate((btn, y) => {
  const bar = btn.closest('.picker').parentElement;
  // Сдвинутая строка заходит на сетку игр: обложки, что идут в разметке позже, легли бы поверх кнопки и списка. Строку и её
  // предков до общего с сеткой поднимаем над ней
  const grid = document.querySelector('.library');
  for (let el = bar; el && el !== document.body && !el.contains(grid); el = el.parentElement) {
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    el.style.zIndex = '50';
  }
  bar.style.transform = '';
  const dy = y - btn.getBoundingClientRect().bottom;
  bar.style.transform = `translateY(${dy}px)`;
}, bottomY);

test.describe('список открывается там, где помещается', () => {
  test('у нижнего края — вверх, целиком видно, страница не прокручена; у верхнего — вниз; вернули — снова вниз', async ({ page }) => {
    await openLibrary(page);
    const btn = order(page).locator('.picker-btn');
    const pop = order(page).locator('.picker-pop');
    const vh = page.viewportSize().height;
    const scroll0 = await page.evaluate(() => window.scrollY);
    await moveBarTo(page, vh - 24);
    await btn.click();
    await expect(pop).toBeVisible();
    await expect(pop).toHaveAttribute('data-side', 'up');
    const b = await btn.boundingBox();
    const p = await pop.boundingBox();
    expect(p.y + p.height, 'список над кнопкой').toBeLessThanOrEqual(b.y + 1);
    expect(p.y, 'сверху виден').toBeGreaterThanOrEqual(0);
    expect(await page.evaluate(() => window.scrollY), 'страницу не крутили').toBe(scroll0);
    await page.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);
    // У верхнего края — вниз
    await moveBarTo(page, 160);
    await btn.click();
    await expect(pop).toBeVisible();
    await expect(pop).not.toHaveAttribute('data-side', 'up');
    const b2 = await btn.boundingBox();
    const p2 = await pop.boundingBox();
    expect(p2.y, 'список под кнопкой').toBeGreaterThanOrEqual(b2.y + b2.height - 1);
  });

  test('окно слишком низкое для списка и сверху, и снизу — потолок высоты и прокрутка внутри, край окна не пересекает', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 330 });
    await openLibrary(page);
    const btn = order(page).locator('.picker-btn');
    const pop = order(page).locator('.picker-pop');
    await moveBarTo(page, 200);
    await btn.click();
    await expect(pop).toBeVisible();
    const p = await pop.boundingBox();
    expect(p.y + p.height, 'нижний край в окне').toBeLessThanOrEqual(330);
    expect(p.y, 'верхний край в окне').toBeGreaterThanOrEqual(0);
    const capped = await pop.evaluate((el) => el.style.maxHeight);
    expect(capped, 'потолок высоты задан').toMatch(/px$/);
    // Пересчёт при прокрутке страницы не сбрасывает прокрутку внутри списка
    const top = await pop.evaluate(async (el) => {
      const sc = [el, ...el.querySelectorAll('*')].find((e) => e.scrollHeight > e.clientHeight + 4 && getComputedStyle(e).overflowY !== 'visible') || el;
      sc.scrollTop = 40;
      const before = sc.scrollTop;
      window.dispatchEvent(new Event('resize'));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return [before, sc.scrollTop];
    });
    expect(top[1], 'прокрутка списка осталась').toBe(top[0]);
  });
});

// Выдача itch.io: сервер тестов без сети, одна карточка подставляется
const ITCH = { url: 'https://maker1.itch.io/lantern-harbor', title: 'Lantern Harbor', creator: 'maker1', genre: 'Role Playing', price: '', platforms: ['windows'], description: '', cover: '', createdAt: 0, updatedAt: 0 };

test.describe('список «Найти» — на всю ширину содержимого', () => {
  test('строки списка кончаются там же, где переключатель вида: правая колонка у правого края', async ({ page }) => {
    await page.addInitScript(() => { localStorage.setItem('mimikin.catalog.view', 'list'); });
    await page.route(/\/api\/itch\/latest/, (route) => route.fulfill({ json: { page: 1, more: false, items: [ITCH] } }));
    await openHome(page);
    await openSites(page);
    const rows = page.locator('.catalog-rows');
    await expect(rows).toBeVisible();
    const r = await rows.boundingBox();
    const toggle = await page.locator('.catalog-view').first().boundingBox();
    expect(Math.abs(r.x + r.width - (toggle.x + toggle.width)), 'правый край списка и переключателя').toBeLessThanOrEqual(60);
    const stats = await page.locator('.catalog-row-stats').first().boundingBox();
    expect(r.x + r.width - (stats.x + stats.width), 'числа у правого края (за вычетом закладки)').toBeLessThanOrEqual(70);
  });
});
