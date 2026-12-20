import { test, expect, openLibrary, released } from '../fixtures.js';
import { mockGallery, openTrio } from '../galleryMock.js';
import { touch } from '../scene.js';

// Телефон: кнопки просмотра не меньше 44 точек, касание по спрятанной панели только возвращает её (не листает)
const img = (page) => page.locator('.gallery-view > img:not(.gallery-layer)');

test.describe('телефон: просмотр картинки', () => {
  test.beforeEach(async ({ page }) => { await mockGallery(page); });

  test('кнопки панели, стрелки и закрытие — не меньше 44 точек', async ({ page }) => {
    await openTrio(page);
    for (const sel of ['.gallery-view .gallery-bar .gallery-play', '.gallery-view .lightbox-nav', '.gallery-view .gallery-view-close']) {
      const boxes = await page.locator(sel).evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return [r.width, r.height]; }));
      expect(boxes.length).toBeGreaterThan(0);
      for (const [w, h] of boxes) { expect(w).toBeGreaterThanOrEqual(43.5); expect(h).toBeGreaterThanOrEqual(43.5); }
    }
  });

  test('панель погасла — × остаётся на месте и закрывает просмотр одним касанием', async ({ page }) => {
    await openTrio(page);
    await expect(page.locator('.gallery-view')).toHaveClass(/ui-off/, { timeout: 6000 });
    // Просмотр закрывает и шапку: без видимого × из картинки было не выйти
    const close = page.locator('.gallery-view-close');
    await expect(close).toBeVisible();
    expect(Number(await close.evaluate((e) => getComputedStyle(e).opacity))).toBeGreaterThan(0.3);
    await close.tap();
    await expect(page.locator('.gallery-view')).toHaveCount(0);
  });

  test('панель гаснет; первое касание её возвращает и не листает, второе листает', async ({ page }) => {
    await openTrio(page);
    await expect(page.locator('.gallery-view')).toHaveClass(/ui-off/, { timeout: 6000 });
    await img(page).tap({ position: { x: 150, y: 100 } });
    await expect(page.locator('.gallery-view')).not.toHaveClass(/ui-off/);
    await expect(img(page)).toHaveAttribute('src', /p1\.png/);
    await page.waitForTimeout(400);
    await img(page).tap({ position: { x: 150, y: 100 } });
    await expect(img(page)).toHaveAttribute('src', /p2\.png/);
    // Быстрые касания тоже листают, увеличения от двойного касания нет
    await img(page).tap({ position: { x: 150, y: 100 } });
    await expect(img(page)).toHaveAttribute('src', /p3\.png/);
    expect(await img(page).evaluate((el) => getComputedStyle(el).transform)).toBe('none');
  });

  test('свайп с чёрного поля вокруг кадра листает; touch-action окна — none', async ({ page }) => {
    await openTrio(page);
    expect(await page.locator('.gallery-view').evaluate((el) => getComputedStyle(el).touchAction)).toBe('none');
    // Кадр 4:3 на вертикальном телефоне (пиксель-арт — целым множителем): над ним чёрное поле. Свайп начинаем в нём
    const y = 60;
    const t = await touch(page);
    await t.down(300, y);
    await t.move(280, y);
    await t.move(100, y);
    await new Promise((r) => setTimeout(r, 150));
    await t.up();
    await expect(img(page)).toHaveAttribute('src', /p2\.png/);
  });
});

// Панель на телефоне (владелец 12.12, вариант A): не больше пяти кнопок в одну строку, сердце и «Ещё» — всегда справа на своих местах,
// редкое — в листе «Ещё» снизу (как «Ещё» окна игры)
const btnsOf = (page) => page.locator('.gallery-view .bar-btns > button, .gallery-view .bar-btns > .viewer-more > button');
const boxesOf = (page) => btnsOf(page).evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { label: e.getAttribute('aria-label') || e.textContent.trim(), x: r.x, y: r.y, w: r.width }; }));
const sheet = (page) => page.locator('.gallery-view .viewer-more [role="menu"]');

async function openAlbum(page, album) {
  await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill({ json: { state: 'ready', v: 4, screen: { w: 816, h: 624 }, counts: { cg: 1 }, albums: [album] } }));
  await openLibrary(page);
  await page.locator('.library > .game-card', { hasText: 'Starfall Inn' }).tap();
  await page.locator('.act-gallery').tap();
  await expect(page.locator('.gallery-tile').first()).toBeVisible({ timeout: 20_000 });
  // У альбома со сценой галерея открывается на «Сценах», где плитка запускает сцену: кадры — в «Картинках»
  if (album.script) await page.locator('.gallery-source').first().tap();
  await page.locator(`.gallery-tile[data-akey="${album.key}"]`).first().tap();
  await expect(page.locator('.gallery-view .gallery-bar')).toBeVisible();
}

test.describe('телефон: панель просмотра — одна строка, остальное в «Ещё»', () => {
  test.beforeEach(async ({ page }) => { await mockGallery(page); });

  test('картинка: одна строка в экране, «Ещё» крайняя справа, сердце рядом; листать вбок нечего', async ({ page }) => {
    await openTrio(page);
    const b = await boxesOf(page);
    expect(b.length).toBeLessThanOrEqual(5);
    expect(new Set(b.map((x) => Math.round(x.y))).size).toBe(1);
    for (const x of b) { expect(x.x).toBeGreaterThanOrEqual(0); expect(x.x + x.w).toBeLessThanOrEqual(390); }
    expect(b.at(-1).label).toBe('Ещё');
    expect(b.at(-2).label).toBe('В избранное');
    expect(b[0].label).toBe('Показ');
    // Правая группа прижата к краю панели
    const bar = await page.locator('.gallery-view .gallery-bar').boundingBox();
    expect(bar.x + bar.width - (b.at(-1).x + b.at(-1).w)).toBeLessThan(16);
  });

  test('анимация со сценой: «Сцена», «Пауза», справа сердце и «Ещё»; «Показ» — строкой в листе', async ({ page }) => {
    await openAlbum(page, { key: 'scenes/ce1/hold', kind: 'cg', anim: true, fps: 4, script: true, w: 64, h: 48, files: ['p1.png', 'p2.png', 'p3.png'], cover: 'p1.png' });
    const b = await boxesOf(page);
    expect(b.length).toBeLessThanOrEqual(5);
    expect(b[0].label).toBe('Сцена');
    expect(b[1].label).toMatch(/Пауза/);
    expect(b.map((x) => x.label)).not.toContain('Показ');
    expect(b.at(-1).label).toBe('Ещё');
    for (const x of b) expect(x.x + x.w).toBeLessThanOrEqual(390);
    await btnsOf(page).last().tap();
    await expect(sheet(page).locator('.modal-more-item', { hasText: 'Показ' })).toBeVisible();
    await expect(sheet(page).locator('.modal-more-item', { hasText: 'Скорость' })).toContainText('1×');
    // Название сцены — шапкой листа
    await expect(page.locator('.viewer-more-title')).toHaveText('hold');
  });

  test('«Ещё» — лист снизу во всю ширину; «Скорость» меняется, лист не закрывается; затемнение закрывает лист, а не просмотр', async ({ page }) => {
    await openAlbum(page, { key: 'img/pictures/loop', kind: 'cg', anim: true, fps: 4, w: 64, h: 48, files: ['p1.png', 'p2.png', 'p3.png'], cover: 'p1.png' });
    await btnsOf(page).last().tap();
    await expect(sheet(page)).toBeVisible();
    const box = await sheet(page).boundingBox();
    const vp = page.viewportSize();
    expect(Math.round(box.x)).toBe(0);
    expect(Math.round(box.width)).toBe(vp.width);
    expect(Math.round(box.y + box.height)).toBeGreaterThanOrEqual(vp.height - 1);
    const speed = sheet(page).locator('.modal-more-item', { hasText: 'Скорость' });
    await speed.tap();
    await expect(speed).toContainText('2×');
    await expect(sheet(page)).toBeVisible();
    await page.locator('.gallery-view .more-scrim').tap({ position: { x: 100, y: 80 } });
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.locator('.gallery-view')).toHaveCount(1);
  });

  test('«Назад» при открытом листе «Ещё» закрывает лист, просмотр остаётся; следующее «Назад» закрывает просмотр', async ({ page }) => {
    await openAlbum(page, { key: 'img/pictures/loop', kind: 'cg', anim: true, fps: 4, w: 64, h: 48, files: ['p1.png', 'p2.png', 'p3.png'], cover: 'p1.png' });
    await btnsOf(page).last().tap();
    await expect(sheet(page)).toBeVisible();
    await page.goBack();
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.locator('.gallery-view')).toHaveCount(1);
    await page.goBack();
    await expect(page.locator('.gallery-view')).toHaveCount(0);
    // Лист закрыли затемнением — его запись ушла вместе с ним: «Назад» после этого закрывает просмотр, а не пустой шаг
    await page.locator('.gallery-tile[data-akey="img/pictures/loop"]').first().tap();
    await expect(page.locator('.gallery-view .gallery-bar')).toBeVisible();
    const level = () => page.evaluate(() => window.history.state?.rpgLayer || 0);
    const viewer = await level();
    await btnsOf(page).last().tap();
    await expect(sheet(page)).toBeVisible();
    await expect.poll(level).toBe(viewer + 1);
    await page.locator('.gallery-view .more-scrim').tap({ position: { x: 100, y: 80 } });
    await expect(sheet(page)).toHaveCount(0);
    await expect.poll(level).toBe(viewer);
    await page.goBack();
    await expect(page.locator('.gallery-view')).toHaveCount(0);
  });

  test('показ: «Показ» и одна кнопка секунд, всё в одной строке', async ({ page }) => {
    await openTrio(page);
    await page.locator('.gallery-view .gallery-bar').getByRole('button', { name: 'Показ' }).tap();
    await expect(page.locator('.gallery-view .fav-step')).toHaveCount(1);
    await released(page.locator('.gallery-view .bar-btns'));
    const b = await boxesOf(page);
    expect(b.length).toBeLessThanOrEqual(5);
    expect(new Set(b.map((x) => Math.round(x.y))).size).toBe(1);
    for (const x of b) expect(x.x + x.w).toBeLessThanOrEqual(390);
  });

  test('теги кадра ещё не разобраны: строка «Теги появятся…» переносится, а не уходит за край', async ({ page }) => {
    await page.route(/\/api\/gallery\/Starfall_Inn\/tags\?f=/, (route) => route.fulfill({ json: { tags: [] } }));
    await openTrio(page);
    await btnsOf(page).last().tap();
    await sheet(page).locator('.modal-more-item', { hasText: 'Теги кадра' }).tap();
    await page.locator('.gallery-view .more-scrim').tap({ position: { x: 100, y: 80 } });
    const none = page.locator('.gallery-tags-none');
    await expect(none).toBeVisible();
    const r = await none.boundingBox();
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(390);
    expect(await page.locator('.gallery-tags').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  });
});
