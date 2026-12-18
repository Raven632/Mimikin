import { test, expect, openLibrary, openGame } from '../fixtures.js';

// Ленты, что листаются вбок (вкладки окна игры, чипы, ряды фильтров), не должны листаться вверх-вниз: на iPhone такую ленту
// утаскивало пальцем и она пружинила (вкладки окна игры: черта выступала на 1px, а overflow-x: auto включал и вертикаль).
// Ищем на экране все такие ленты высотой со строку-две, у которых содержимое выше окна, а overflow-y не hidden
const strips = (page) => page.evaluate(() => [...document.querySelectorAll('*')].filter((el) => {
  const cs = getComputedStyle(el);
  if (!/(auto|scroll)/.test(cs.overflowX) || /(hidden|clip)/.test(cs.overflowY)) return false;
  if (el === document.documentElement || el === document.body || el.clientHeight > 120) return false;
  return el.scrollHeight > el.clientHeight;
}).map((el) => `${el.tagName}.${String(el.className).slice(0, 60)} ${el.clientHeight}/${el.scrollHeight}`));

test('телефон: ленты, что листаются вбок, не утаскиваются вверх-вниз (библиотека, окно игры и его вкладки)', async ({ page }) => {
  await openLibrary(page);
  expect(await strips(page)).toEqual([]);
  await openGame(page, 'Starfall Inn');
  await expect(page.locator('.modal-content .modal-tabs')).toBeVisible();
  expect(await strips(page)).toEqual([]);
  for (const name of ['Кто есть кто', 'Путь', 'Моменты', 'Подсказки']) {
    const tab = page.locator('.modal-content .modal-tab', { hasText: name }).first();
    if (!(await tab.count())) continue;
    await tab.scrollIntoViewIfNeeded();
    await tab.click();
    expect(await strips(page), name).toEqual([]);
  }
});

// Окно игры на телефоне — во весь экран; после нажатия на вкладку лента встаёт наверх окна (под полосу с крестиком) и остаётся там при прокрутке
test('телефон: окно игры на весь экран; нажатие на вкладку ставит ленту вкладок наверх, лента липкая', async ({ page }) => {
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  const win = page.locator('.modal-content');
  const vp = page.viewportSize();
  expect(await win.evaluate((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, Math.round(r.width), Math.round(r.height)]; })).toEqual([0, 0, vp.width, vp.height]);
  const bar = page.locator('.modal-content .modal-tabs');
  const before = (await bar.boundingBox()).y;
  await page.locator('.modal-content .modal-tab', { hasText: 'Подсказки' }).first().click();
  await expect.poll(async () => (await bar.boundingBox()).y).toBeLessThan(before);
  const top = (await bar.boundingBox()).y;
  expect(top).toBeLessThan(90);
  // Прокрутили ниже — лента не уезжает
  await page.locator('.modal-content .modal-header').evaluate((el) => { el.scrollTop += 400; });
  expect(Math.abs((await bar.boundingBox()).y - top)).toBeLessThan(2);
});
