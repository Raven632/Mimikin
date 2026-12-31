import { test, expect } from '../fixtures.js';
import { mockHead, openHead } from '../headMock.js';

// «Сцены» в окне игры на компьютере: над картинками два ряда вместо четырёх — сверху вкладки, «Без спойлеров»
// со счётом и кнопки, ниже имена слева и поиск справа. Форма кнопок: действие — прямоугольник, отбор и всё поверх картинок — овал
const PARTS = { tabs: '.gallery-tabs', spoil: '.gallery-found:not(.gallery-offer)', tools: '> .gallery-tools', cast: '.gallery-cast', person: '.gallery-person', titles: '.gallery-tools:has(.titles-go)', search: '.gallery-scene-search', offer: '.gallery-offer' };
// Что в каком ряду: части сверху вниз и слева направо. Ряд — у кого середины по высоте рядом (раскрытые имена меряем по первой строке)
const rows = (page) => page.locator('.gallery').evaluate((g, parts) => {
  const line = g.querySelector('.gallery-lv2').getBoundingClientRect();
  const out = [];
  for (const [name, sel] of Object.entries(parts)) {
    const e = g.querySelector(`.gallery-lv2 ${sel}`);
    if (!e) continue;
    const r = e.getBoundingClientRect();
    if (r.left < line.left - 1 || r.right > line.right + 1) throw new Error(`${name} выходит за край ряда`);
    const first = name === 'cast' ? e.firstElementChild.getBoundingClientRect() : r;
    const mid = first.top + first.height / 2;
    const row = out.find((x) => Math.abs(x.mid - mid) < 6);
    if (row) row.parts.push([r.left, name]); else out.push({ mid, parts: [[r.left, name]] });
  }
  return out.sort((a, b) => a.mid - b.mid).map((x) => x.parts.sort((a, b) => a[0] - b[0]).map((p) => p[1]).join(' '));
}, PARTS);
const box = (page, sel) => page.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; });
// Подсказка в поле видна целиком
const hintFits = (page) => page.locator('.gallery-scene-search input').evaluate((e) => {
  const s = getComputedStyle(e); const g = document.createElement('canvas').getContext('2d'); g.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
  return g.measureText(e.placeholder).width <= e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
});
const german = (page) => page.addInitScript(() => localStorage.setItem('rpg_lang', 'de'));
const names = (page) => page.locator('.gallery-cast .chip:not(.cast-more):visible');

for (const width of [1440, 1100]) {
  test.describe(`«Сцены» в окне игры, ${width}`, () => {
    test.use({ viewport: { width, height: 800 } });

    test('два ряда: вкладки, «Без спойлеров», счёт и кнопки; имена слева, поиск справа', async ({ page }) => {
      await mockHead(page);
      await openHead(page);
      await expect(page.locator('.gallery-found')).toHaveText('Без спойлеровНайдено 7 из 30');
      await expect(names(page)).toHaveCount(5);
      expect(await rows(page)).toEqual(['tabs spoil tools', 'cast search']);
      // Поиск — у правого края, под кнопками; картинки начинаются выше, чем раньше (было 309)
      const [line, search, tile] = [await box(page, '.gallery-lv2'), await box(page, '.gallery-scene-search'), await box(page, '.scene-tile')];
      expect(Math.abs(line.right - search.right)).toBeLessThan(1);
      expect(tile.top).toBeLessThanOrEqual(222);
      // Диалоги: переключателя у них нет, остальное на своих местах, картинки не прыгают
      await page.getByRole('tab', { name: /Диалоги/ }).click();
      await expect(page.locator('.gallery-found')).toHaveCount(0);
      expect((await rows(page))[0]).toBe('tabs tools');
    });

    test('двадцать имён: «Ещё N» раскрывается вниз, поиск остаётся у первой строки', async ({ page }) => {
      await mockHead(page, { names: 20 });
      await openHead(page);
      const more = page.locator('.cast-more');
      await expect(more).toHaveText(/^Ещё \d+$/);
      expect(await names(page).count()).toBeGreaterThanOrEqual(5);
      const was = await box(page, '.gallery-scene-search input');
      const chip = await box(page, '.gallery-cast .chip');
      await more.click();
      await expect(names(page)).toHaveCount(21);
      expect(await rows(page)).toEqual(['tabs spoil tools', 'cast search']);
      const now = await box(page, '.gallery-scene-search input');
      expect(Math.abs(now.top - was.top)).toBeLessThan(3);
      // Первая строка имён под нажатием не сдвигается
      expect(Math.abs((await box(page, '.gallery-cast .chip')).top - chip.top)).toBeLessThan(0.5);
      expect((await box(page, '.scene-tile')).top).toBeGreaterThan((await box(page, '.gallery-cast')).bottom);
      // Имена и поле друг на друга не заходят
      expect((await box(page, '.gallery-cast')).right).toBeLessThan(now.left);
    });

    test('«Назвать сцены» и «Её страница» — перед поиском; выбор имени не сворачивает раскрытый ряд', async ({ page }) => {
      await mockHead(page, { names: 20, todo: 20, person: true });
      await openHead(page);
      await expect(page.locator('.titles-go')).toBeVisible();
      expect(await rows(page)).toEqual(['tabs spoil tools', 'cast titles search']);
      await page.locator('.cast-more').click();
      await names(page).nth(1).click();
      await expect(page.locator('.gallery-person')).toHaveText('Её страница');
      await expect(page.locator('.cast-more')).toHaveAttribute('aria-expanded', 'true');
      expect(await rows(page)).toEqual(['tabs spoil tools', 'cast person titles search']);
    });

    test('имён нет — на их месте «Без спойлеров»; нет и «Диалогов» — поиск сверху; игру не начинали — ряд один', async ({ page }) => {
      await mockHead(page, { names: 0 });
      await openHead(page);
      await expect.poll(() => rows(page)).toEqual(['tabs tools', 'spoil search']);
      await page.locator('.gallery-close').click();
      await mockHead(page, { names: 0, talks: 0 });
      await page.reload();
      await openHead(page);
      await expect.poll(() => rows(page)).toEqual(['search tools', 'spoil']);
      await mockHead(page, { names: 0, talks: 0, seen: null });
      await page.reload();
      await openHead(page);
      await expect.poll(() => rows(page)).toEqual(['search tools']);
    });

    test('имён нет и сцен мало — поиска нет, «Без спойлеров» в верхнем ряду, второго ряда нет', async ({ page }) => {
      await mockHead(page, { names: 0, talks: 0, seen: 1, scenes: 6 });
      await openHead(page);
      await expect(page.locator('.gallery-found')).toHaveText('Без спойлеровНайдено 1 из 6');
      await expect.poll(() => rows(page)).toEqual(['spoil tools']);
      await expect(page.locator('.gallery-cast-line')).toHaveCount(0);
    });

    test('по-немецки те же два ряда, подсказка в поле видна целиком', async ({ page }) => {
      await german(page);
      await mockHead(page, { names: 20 });
      await openHead(page);
      await expect(page.locator('.gallery-found')).toHaveText('Ohne Spoiler7 von 30 gefunden');
      expect(await rows(page)).toEqual(['tabs spoil tools', 'cast search']);
      expect(await hintFits(page)).toBe(true);
    });
  });
}

test.describe('«Сцены» в окне игры, 768', () => {
  test.use({ viewport: { width: 768, height: 1024 } });
  test('кнопкам нужен свой ряд, имена и поиск — всё равно в одном', async ({ page }) => {
    await mockHead(page, { names: 20 });
    await openHead(page);
    expect(await rows(page)).toEqual(['tabs spoil', 'tools', 'cast search']);
    expect(await names(page).count()).toBeGreaterThanOrEqual(3);
    expect(await hintFits(page)).toBe(true);
  });
});

// Сервер отвечает по-разному быстро: что пришло позже, когда в поиске уже печатают, поле из-под рук не уводит
for (const [late, url, json, head, then] of [
  ['имён в игре не оказалось', /\/api\/gallery\/Starfall_Inn\/cast(\?.*)?$/, {}, { names: 0, talks: 0 }, ['search tools', 'spoil']],
  ['пришёл счёт найденного', /\/api\/journal\/Starfall_Inn(\?seen=1)?$/, [{ id: 'a0', at: 1, kind: 'scene', label: 'x', key: '1:5:40' }], { talks: 0 }, ['spoil tools', 'cast search']],
]) {
  test(`печатают в поиске, а ${late} — поле на месте, текст и фокус целы; стёрли и ушли — встаёт на своё место`, async ({ page }) => {
    let free;
    const gate = new Promise((done) => { free = done; });
    await mockHead(page, head);
    await page.route(url, async (route) => { await gate; await route.fulfill({ json }); });
    await openHead(page);
    const input = page.locator('.gallery-scene-search input');
    await input.click();
    await page.keyboard.type('Сцена');
    const was = await input.boundingBox();
    const got = page.waitForResponse(url);
    free();
    await got;
    await page.waitForTimeout(300);
    await page.keyboard.type(' 12');
    await expect(input).toHaveValue('Сцена 12');
    await expect(input).toBeFocused();
    expect((await input.boundingBox()).y).toBe(was.y);
    await expect(page.locator('.gallery-found')).toBeVisible();
    await input.fill('');
    await input.blur();
    await expect.poll(() => rows(page)).toEqual(then);
  });
}

test('форма: действие — прямоугольник 6 px, отбор и кнопки поверх картинок — овал', async ({ page }) => {
  const radius = (sel) => page.locator(sel).evaluateAll((all) => [...new Set(all.filter((e) => e.offsetWidth).map((e) => getComputedStyle(e).borderRadius))]);
  await mockHead(page, { names: 20, todo: 20 });
  await openHead(page);
  await expect(page.locator('.titles-go')).toBeVisible();
  expect(await radius('.gallery-tools .gallery-play')).toEqual(['6px']);
  expect(await radius('.gallery-lv2 .chip')).toEqual(['999px']);
  // Кнопки и отбор одного ряда — одной высоты
  expect(await page.locator('.gallery-lv2').evaluate((e) => [...new Set([...e.querySelectorAll('.chip, .gallery-play')].filter((x) => x.offsetWidth).map((x) => Math.round(x.getBoundingClientRect().height)))])).toEqual([32]);
  // Плеер сцены
  await page.locator('.scene-tile').first().click();
  await expect(page.locator('.scene-bar')).toBeVisible();
  expect(await radius('.scene-bar .gallery-play')).toEqual(['999px 0px 0px 999px', '0px 999px 999px 0px', '999px']); // «назад» и «дальше» — половины одного овала
  await page.keyboard.press('Escape');
  await expect(page.locator('.scene')).toHaveCount(0);
  // Просмотр картинки
  await page.locator('.gallery-source', { hasText: 'Картинки' }).click();
  await page.locator('.gallery-tile').first().click();
  await expect(page.locator('.gallery-bar')).toBeVisible();
  expect(await radius('.gallery-bar .gallery-play')).toEqual(['999px']);
  await page.keyboard.press('Escape');
  await expect(page.locator('.gallery-view')).toHaveCount(0);
  // Звуки: кнопка раздела и полоса внизу — не поверх картинки
  await page.locator('.gallery-source', { hasText: 'Звуки' }).click();
  await page.locator('.sound-section .gallery-play').first().click();
  await expect(page.locator('.sound-bar')).toBeVisible();
  expect(await radius('.sound-room .gallery-play')).toEqual(['6px']);
});
