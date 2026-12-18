import { test, expect, openLibrary, openFilters } from '../fixtures.js';

// Библиотека → «Что на картинках»: теги картинок по тем же разделам, что в Галерее (раньше был один плоский список).
// Разделы — pictureTagCats.js; пустой раздел не рисуется. То же на телефоне — tag-groups.phone.spec.js
export const PIC_TAGS = ['maid', 'elf', 'ghost', 'long_hair', 'cat_ears', 'red_dress', 'white_shirt', 'boots', 'hat', 'sitting', 'sleeping', 'smile', 'sword', 'lantern', 'bedroom', 'forest'];
test('библиотека → «Что на картинках»: теги по разделам, в «Прочем» ничего', async ({ page }) => {
  const ids = (await (await page.request.get('/api/games')).json()).map((g) => g.id);
  const row = PIC_TAGS.flatMap((_, i) => [i, 10]);
  await page.route(/\/api\/pictures\/games$/, (route) => route.fulfill({ json: { covered: ids.length, tags: PIC_TAGS, games: Object.fromEntries(ids.map((id) => [id, row])) } }));
  await page.route(/\/api\/pictures\/status/, (route) => route.fulfill({ json: { state: 'off', analysis: { on: false, state: 'off' }, tagged: true } }));
  await openLibrary(page);
  await openFilters(page);
  await page.locator('.lib-fpics').click();
  await expect(page.locator('.tag-panel .tgrp-head')).toHaveText([/Персонажи\s*3/, /Внешность\s*2/, /Одежда\s*4/, /Поза\s*2/, /Лицо\s*1/, /Предметы\s*2/, /Место\s*2/]);
});
