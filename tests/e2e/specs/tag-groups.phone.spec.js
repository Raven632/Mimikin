import { test, expect, openLibrary, openFilters } from '../fixtures.js';
import { stubLibraryGenres } from './tag-groups.helpers.js';

// Теги по разделам на телефоне (390 px): лист снизу, шапки раздела не ниже 44 px, всё нажимается пальцем
test.describe('теги по разделам на телефоне', () => {
  // «Жанр» в Библиотеке — внутри шторки «Фильтры»: разделы, поле поиска, ничего не ложится поверх шторки
  test('библиотека → «Фильтры» → жанр: разделы внутри шторки, поле поиска и список не наезжают друг на друга, ничего не вылезает вбок', async ({ page }) => {
    await stubLibraryGenres(page);
    await openLibrary(page);
    await openFilters(page);
    const sheet = page.locator('.find-fsheet');
    const genre = sheet.locator('.lib-genre');
    await expect(sheet.locator('.picker')).toHaveCount(0);
    const heads = genre.locator('.tgrp-head');
    expect(await heads.count()).toBeGreaterThan(0);
    for (const h of await heads.all()) expect((await h.boundingBox()).height).toBeGreaterThanOrEqual(43.9);
    await heads.first().tap();
    await expect(genre.locator('.tag-row').first()).toBeVisible();
    // Одна прокрутка — у тела шторки: у списка жанров своей нет, а «Язык» (короткие группы идут первыми) виден без прокрутки над кнопкой внизу
    const own = await genre.locator('.lib-genre-list').evaluate((el) => [el.scrollHeight, el.clientHeight, getComputedStyle(el).overflowY]);
    expect(own[0]).toBe(own[1]);
    expect(own[2]).not.toBe('auto');
    const langBox = await sheet.locator('.find-fgroup', { hasText: 'Язык' }).boundingBox();
    const footBox = await sheet.locator('.find-fsheet-foot').boundingBox();
    expect(langBox.y + langBox.height).toBeLessThanOrEqual(footBox.y);
    const row = await genre.locator('.tag-row-main').first().boundingBox();
    expect(row.height).toBeGreaterThanOrEqual(39.9);
    // Поле и список: каждый на своём месте, шторка не растёт и не прыгает, пока набирают
    const box = (loc) => loc.boundingBox();
    const head = await box(sheet.locator('.find-fsheet-head'));
    const foot = await box(sheet.locator('.find-fsheet-foot'));
    const search = await box(genre.locator('.search-box'));
    const list = await box(genre.locator('.lib-genre-list'));
    expect(list.y).toBeGreaterThanOrEqual(search.y + search.height - 1);
    const sheetBefore = await box(sheet);
    await genre.locator('.search-box input').tap();
    await genre.locator('.search-box input').fill('pu');
    const sheetAfter = await box(sheet);
    expect(Math.abs(sheetAfter.y - sheetBefore.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(sheetAfter.height - sheetBefore.height)).toBeLessThanOrEqual(1);
    // Шапка и кнопка внизу листа на месте, друг на друга и на поле не заходят
    expect(head.y + head.height).toBeLessThanOrEqual(search.y + 1);
    expect(foot.y).toBeGreaterThanOrEqual(head.y + head.height);
    await expect(sheet.locator('.find-fshow')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  // «Сбросить» в шторке «Фильтры» — часть черновика: теги картинок снимаются вместе с остальным по «Показать», а крестик их не трогает
  test('библиотека → «Фильтры» → «Сбросить», закрыли крестиком: тег «Что на картинках» остался', async ({ page }) => {
    const ids = (await (await page.request.get('/api/games')).json()).map((g) => g.id);
    const tags = ['sword', 'maid', 'elf'];
    await page.route(/\/api\/pictures\/games$/, (route) => route.fulfill({ json: { covered: ids.length, tags, games: Object.fromEntries(ids.map((id) => [id, [0, 10, 1, 10, 2, 10]])) } }));
    await page.route(/\/api\/pictures\/status/, (route) => route.fulfill({ json: { state: 'off', analysis: { on: false, state: 'off' }, tagged: true } }));
    await openLibrary(page);
    await openFilters(page);
    await page.locator('.lib-fpics').tap();
    const panel = page.locator('.tag-panel');
    // Список тегов приходит после открытия листа: сперва ждём первую строку или заголовок раздела, иначе count() видит пустоту
    await expect(panel.locator('.tag-row, .tgrp-head').first()).toBeVisible();
    if (!(await panel.locator('.tag-row').count())) await panel.locator('.tgrp-head').first().tap();
    await panel.locator('.tag-row-main').first().tap();
    await panel.locator('.tag-apply').tap();
    const chip = page.locator('.all-chip', { hasText: 'Что на картинках' });
    await expect(chip).toBeVisible();
    await openFilters(page);
    await page.locator('.find-fsheet .tag-reset').tap();
    await page.locator('.find-fsheet-x').tap();
    await expect(page.locator('.find-fsheet')).toHaveCount(0);
    await expect(chip).toBeVisible();
  });
});
