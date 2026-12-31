import { test, expect, openHome, openLibrary, noHot, pageSearch } from '../fixtures.js';

// Поиск в шапке на телефоне (<1100): рядом с глазом лупа, поле открывается строкой под рядом разделов и остаётся частью шапки
const field = (page) => page.locator('.header-search input');
const findBtn = (page) => page.locator('.header-find-btn');
const status = (page) => page.route(/\/api\/pictures\/status(\?peek=1(&tagged=1)?)?$/, (route) => route.fulfill({ json: { state: 'ready', analysis: { on: true, state: 'done' }, tagged: true, faved: false } }));
async function mockGalleryPage(page) {
  await status(page);
  await page.route(/\/api\/pictures\/feed(\?.*)?$/, (route) => route.fulfill({ json: { games: [] } }));
  await page.route(/\/api\/favorites(\?.*)?$/, (route) => route.fulfill({ json: [] }));
}
const overlap = (a, b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

test.describe('телефон: поиск в шапке', () => {
  test.beforeEach(async ({ page }) => { await noHot(page); await mockGalleryPage(page); });

  // У «Найти» поле своё, в фильтрах itch.io: лупы в шапке там нет
  test('на страницах с полем в шапке лупа 44 × 44: правее разделов, левее глаза', async ({ page }) => {
    await openHome(page);
    for (const name of ['Главная', 'Библиотека', 'Галерея']) {
      await page.locator('.nav-tab', { hasText: name }).tap();
      await expect(page.locator('.nav-tab.active')).toContainText(name);
      await expect(findBtn(page), name).toBeVisible();
      const [header, btn, nav, eye] = await Promise.all([page.locator('header').boundingBox(), findBtn(page).boundingBox(), page.locator('.main-nav').boundingBox(), page.locator('header .cover-toggle').boundingBox()]);
      expect(Math.round(btn.width), name).toBe(44);
      expect(Math.round(btn.height), name).toBe(44);
      expect(btn.y, name).toBeGreaterThanOrEqual(header.y);
      expect(btn.y + btn.height, name).toBeLessThanOrEqual(header.y + header.height + 1);
      expect(btn.x, name).toBeGreaterThanOrEqual(nav.x + nav.width - 1);
      expect(btn.x + btn.width, name).toBeLessThanOrEqual(eye.x + 1);
    }
  });

  test('нажатие открывает строку под рядом разделов и ставит фокус; набор отбирает; ✕ стирает и закрывает, шапка снова 59', async ({ page }) => {
    await openLibrary(page);
    const header = page.locator('header');
    const closed = (await header.boundingBox()).height;
    expect(Math.round(closed)).toBe(59);
    await expect(field(page)).toBeHidden();
    const input = await pageSearch(page);
    await expect(input).toBeVisible();
    await expect(input).toBeFocused();
    const [h, f, nav] = await Promise.all([header.boundingBox(), input.boundingBox(), page.locator('.main-nav').boundingBox()]);
    expect(f.y).toBeGreaterThanOrEqual(nav.y + nav.height - 1);
    expect(f.y + f.height).toBeLessThanOrEqual(h.y + h.height + 1);
    const before = await page.locator('.library > .game-card').count();
    await input.fill('zzzzzz-нет-такой');
    await expect(page.locator('.library > .game-card')).toHaveCount(0);
    await page.locator('.header-search .search-box button').first().tap();
    await expect(input).toHaveValue('');
    await expect(page.locator('.library > .game-card')).toHaveCount(before);
    await expect(input).toBeHidden();
    expect(Math.round((await header.boundingBox()).height)).toBe(59);
  });

  test('лупа ещё раз — строка прячется: и пустая с курсором в поле, и с текстом (он стирается, список целый); третье нажатие снова открывает', async ({ page }) => {
    await openLibrary(page);
    const all = await page.locator('.library > .game-card').count();
    const header = async () => Math.round((await page.locator('header').boundingBox()).height);
    await findBtn(page).tap();
    await expect(field(page)).toBeFocused();
    await findBtn(page).tap();
    await expect(field(page)).toBeHidden();
    expect(await header()).toBe(59);
    await expect(findBtn(page)).toHaveAttribute('aria-expanded', 'false');
    await findBtn(page).tap();
    await field(page).fill('zzzzzz-нет-такой');
    await expect(page.locator('.library > .game-card')).toHaveCount(0);
    await findBtn(page).tap();
    await expect(field(page)).toBeHidden();
    await expect(field(page)).toHaveValue('');
    await expect(page.locator('.library > .game-card')).toHaveCount(all);
    expect(await header()).toBe(59);
    // Текст остался, а клавиатуру уже убрали («Готово») — то же самое
    await findBtn(page).tap();
    await field(page).fill('Star');
    await field(page).evaluate((el) => el.blur());
    await findBtn(page).tap();
    await expect(field(page)).toBeHidden();
    await expect(field(page)).toHaveValue('');
    // Набрали на Главной, перешли в Библиотеку: строка видна из-за текста — прячется с первого нажатия
    await page.locator('.nav-tab', { hasText: 'Главная' }).tap();
    await findBtn(page).tap();
    await field(page).fill('Star');
    await page.locator('.nav-tab', { hasText: 'Библиотека' }).tap();
    await expect(field(page)).toHaveValue('Star');
    await findBtn(page).tap();
    await expect(field(page)).toBeHidden();
    await expect(page.locator('.library > .game-card')).toHaveCount(all);
    // В «Галерее» поле своё, лупа та же
    await page.locator('.nav-tab', { hasText: 'Галерея' }).tap();
    await findBtn(page).tap();
    await expect(field(page)).toBeFocused();
    await findBtn(page).tap();
    await expect(field(page)).toBeHidden();
    await findBtn(page).tap();
    await expect(field(page)).toBeFocused();
  });

  test('запрос в Библиотеке: на Главную и обратно — строка видна с текстом', async ({ page }) => {
    await openLibrary(page);
    const input = await pageSearch(page);
    await input.fill('Star');
    await page.locator('.nav-tab', { hasText: 'Главная' }).tap();
    await expect(page.locator('.shelf-card').first()).toBeVisible();
    await page.locator('.nav-tab', { hasText: 'Библиотека' }).tap();
    await expect(page.locator('.library > .game-card').first()).toBeVisible();
    await expect(field(page)).toBeVisible();
    await expect(field(page)).toHaveValue('Star');
  });

  test('значок раздела «Найти» — не лупа', async ({ page }) => {
    await openHome(page);
    const icon = (loc) => loc.locator('svg').first().evaluate((el) => el.innerHTML);
    const a = await icon(page.locator('.nav-tab', { hasText: 'Найти' }));
    const b = await icon(findBtn(page));
    expect(a).not.toBe(b);
  });

  test('Галерея: верх страницы равен низу шапки при закрытой и открытой строке', async ({ page }) => {
    await openHome(page);
    await page.locator('.nav-tab', { hasText: 'Галерея' }).tap();
    const tabs = page.locator('.lib-tabs:visible').first();
    await expect(tabs).toBeVisible();
    const gap = async () => tabs.evaluate((el) => Math.round(el.getBoundingClientRect().top - document.querySelector('header').getBoundingClientRect().bottom));
    // Отступ галереи — --header-stuck из ResizeObserver шапки (Toolbar.jsx): он ставится в ближайшем кадре, до отрисовки — меряем, когда лёг
    await expect.poll(gap).toBeGreaterThanOrEqual(0);
    const closedGap = await gap();
    expect(closedGap).toBeLessThan(40);
    await findBtn(page).tap();
    await expect(field(page)).toBeVisible();
    await expect.poll(gap).toBe(closedGap);
  });

  test('Библиотека: «Фильтры» в ряду над играми работают', async ({ page }) => {
    await openLibrary(page);
    const btn = page.locator('.lib-actions .filters-toggle');
    await btn.tap();
    await expect(page.locator('.find-fsheet .lib-genre')).toBeVisible();
  });
});

for (const locale of ['ru-RU', 'en-US', 'de-DE']) {
  test.describe(`телефон: шапка с лупой, ${locale}`, () => {
    test.use({ locale });
    test('390 и 360: элементы шапки не наезжают друг на друга, вбок страница не листается', async ({ page }) => {
      await noHot(page);
      await openHome(page);
      await page.locator('.nav-tab').nth(1).tap();
      await expect(page.locator('.library > .game-card').first()).toBeVisible();
      for (const width of [390, 360]) {
        await page.setViewportSize({ width, height: 844 });
        const boxes = [];
        for (const sel of ['.nav-tab >> nth=0', '.nav-tab >> nth=1', '.nav-tab >> nth=2', '.nav-tab >> nth=3', '.header-find-btn', 'header .cover-toggle', '.header-menu-btn']) boxes.push([sel, await page.locator(sel).boundingBox()]);
        for (let i = 0; i < boxes.length; i++) {
          expect(boxes[i][1], `${width}: ${boxes[i][0]} есть`).toBeTruthy();
          expect(boxes[i][1].x + boxes[i][1].width, `${width}: ${boxes[i][0]} в окне`).toBeLessThanOrEqual(width + 0.5);
          for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i][1], boxes[j][1]), `${width}: ${boxes[i][0]} и ${boxes[j][0]}`).toBe(false);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}: без прокрутки вбок`).toBe(true);
      }
    });
  });
}
