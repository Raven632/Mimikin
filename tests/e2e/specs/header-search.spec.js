import { test, expect, openHome, openLibrary, noHot, menu } from '../fixtures.js';
import { mockScene } from '../scene.js';

// Поле поиска — в шапке справа на Главной, в Библиотеке и во вкладках Галереи (компьютер ≥1100); на телефоне — за лупой, см.
// header-search.phone.spec.js. Страница в слот кладёт своё поле порталом: на одной странице одно видимое поле, подпись у каждой вкладки
// своя. У «Найти» поле своё, в фильтрах itch.io
const field = (page) => page.locator('.header-search input');
const status = (page) => page.route(/\/api\/pictures\/status(\?peek=1(&tagged=1)?)?$/, (route) => route.fulfill({ json: { state: 'ready', analysis: { on: true, state: 'done' }, tagged: true, faved: false } }));
const FRAMES = [[1280, 720], [800, 600], [600, 800]].map(([w, h], i) => ({ file: `p${i}.png`, w, h, key: 'events/00001/Night scene' }));
async function mockGalleryPage(page) {
  await status(page);
  await page.route(/\/api\/pictures\/feed(\?.*)?$/, (route) => route.fulfill({ json: { games: [{ id: 'Starfall_Inn', total: 3, frames: FRAMES }] } }));
  await page.route(/\/api\/favorites(\?.*)?$/, (route) => route.fulfill({ json: [] }));
  await mockScene(page, { scene: () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }] }) });
}
// Подпись поля помещается целиком: ширина текста — не больше места для текста в поле
const placeholderFits = (page) => field(page).evaluate(async (el) => {
  await document.fonts.ready;
  const cs = getComputedStyle(el);
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  return ctx.measureText(el.placeholder).width <= el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
});
// Одно видимое поле страницы, оно в границах шапки, правее разделов и левее правой группы кнопок; ниже шапки своих полей нет
async function expectHeaderField(page, label) {
  await expect(field(page), label).toHaveCount(1);
  await expect(field(page), label).toBeVisible();
  const [header, box, nav, side] = await Promise.all([
    page.locator('header').boundingBox(), field(page).boundingBox(),
    page.locator('.main-nav').boundingBox(), page.locator('.header-side').boundingBox(),
  ]);
  expect(box.y, label).toBeGreaterThanOrEqual(header.y);
  expect(box.y + box.height, label).toBeLessThanOrEqual(header.y + header.height + 1);
  expect(box.x, label).toBeGreaterThanOrEqual(nav.x + nav.width - 1);
  expect(box.x + box.width, label).toBeLessThanOrEqual(side.x + 1);
  expect(await placeholderFits(page), `${label}: подпись помещается`).toBe(true);
  expect(await page.locator('.search-box input:visible').count(), `${label}: поле одно на странице`).toBe(1);
  // Класс .find-search у поля в шапке остался; полей «Найти» ниже шапки нет
  expect(await page.locator('.find-search').evaluateAll((els) => els.filter((el) => !el.closest('header')).length), `${label}: .find-search ниже шапки`).toBe(0);
  for (const sel of ['.pics-search .search-box', '.controls-zone .search-box']) await expect(page.locator(sel), `${label}: ${sel} не рисуется`).toHaveCount(0);
}

for (const width of [1440, 1120]) {
  test.describe(`поле в шапке, ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });
    test.beforeEach(async ({ page }) => { await noHot(page); });

    test('Главная, Библиотека, вкладки Галереи: одно поле в шапке со своей подписью', async ({ page }) => {
      await mockGalleryPage(page);
      await openHome(page);
      await expectHeaderField(page, 'Главная');
      await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
      await expect(page.locator('.library > .game-card').first()).toBeVisible();
      await expectHeaderField(page, 'Библиотека');
      await page.locator('.nav-tab', { hasText: 'Галерея' }).click();
      const tabs = page.locator('.lib-tabs:visible [role="tab"]');
      const holders = { 'Лента': 'Искать картинки…', 'Избранное': 'Игра в избранном…', 'Сцены': 'Слова из реплик…' };
      for (const [name, holder] of Object.entries(holders)) {
        await tabs.filter({ hasText: name }).click();
        await expect(tabs.filter({ hasText: name })).toHaveAttribute('aria-selected', 'true');
        await expectHeaderField(page, `Галерея › ${name}`);
        await expect(field(page)).toHaveAttribute('placeholder', holder);
      }
    });

    test('«/» ставит фокус в поле в Библиотеке и Галерее › Сцены; при открытом окне игры не ставит', async ({ page }) => {
      await mockGalleryPage(page);
      await openLibrary(page);
      await page.locator('body').click({ position: { x: 5, y: 400 } });
      await page.keyboard.press('/');
      await expect(field(page)).toBeFocused();
      await field(page).blur();
      await page.locator('.nav-tab', { hasText: 'Галерея' }).click();
      await page.locator('.lib-tabs:visible [role="tab"]', { hasText: 'Сцены' }).click();
      await field(page).blur();
      await page.keyboard.press('/');
      await expect(field(page)).toBeFocused();
      // Окно игры открыто: «/» поле не трогает
      await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
      await page.locator('.library > .game-card').first().click();
      await expect(page.locator('.modal-content')).toBeVisible();
      await page.keyboard.press('/');
      await expect(field(page)).not.toBeFocused();
    });

    test('Галерея: Escape стирает текст, на пустом поле снимает фокус, вкладка остаётся; второй Escape закрывает Галерею', async ({ page }) => {
      await mockGalleryPage(page);
      await openLibrary(page);
      await menu(page, 'Галерея');
      await page.locator('.lib-tabs:visible [role="tab"]', { hasText: 'Сцены' }).click();
      await field(page).fill('привет');
      await page.keyboard.press('Escape');
      await expect(field(page)).toHaveValue('');
      await expect(field(page)).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(field(page)).not.toBeFocused();
      await expect(page.locator('.lib-tabs:visible [role="tab"][aria-selected="true"]')).toHaveText('Сцены');
      await page.keyboard.press('Escape');
      await expect(page.locator('.nav-tab.active')).not.toContainText('Галерея');
    });

    test('Лента: набор переводит в поиск по картинкам с тем же текстом, фокус остаётся; у «Сцен» текст свой', async ({ page }) => {
      await mockGalleryPage(page);
      await openLibrary(page);
      await menu(page, 'Галерея');
      const tab = (name) => page.locator('.lib-tabs:visible [role="tab"]', { hasText: name });
      await expect(tab('Лента')).toHaveAttribute('aria-selected', 'true');
      await field(page).fill('кот');
      // Своей вкладки у поиска нет (владелец 12.12): подчёркнута по-прежнему «Лента»
      await expect(page.getByRole('dialog', { name: 'Поиск по картинкам' })).toBeVisible();
      await expect(tab('Лента')).toHaveAttribute('aria-selected', 'true');
      await expect(field(page)).toHaveValue('кот');
      await expect(field(page)).toBeFocused();
      await tab('Сцены').click();
      await field(page).fill('слово');
      await tab('Лента').click();
      await expect(field(page)).toHaveValue('');
      await tab('Сцены').click();
      await expect(field(page)).toHaveValue('слово');
    });
  });
}

for (const [locale, code] of [['en-US', 'en'], ['de-DE', 'de']]) {
  test.describe(`поле в шапке, ${code}`, () => {
    test.use({ locale, viewport: { width: 1120, height: 900 } });
    test('Библиотека: поле одно, в шапке, подпись помещается', async ({ page }) => {
      await noHot(page);
      await openHome(page);
      await page.locator('.nav-tab').nth(1).click();
      await expect(page.locator('.library > .game-card').first()).toBeVisible();
      await expectHeaderField(page, `${code}: Library`);
    });
  });
}
