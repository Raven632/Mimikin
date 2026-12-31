import { test, expect, openLibrary, openGame } from '../fixtures.js';
import { mockGallery, openTrio } from '../galleryMock.js';

// Просмотр картинки в галерее игры: панель прячется сама, «Назад» и Esc закрывают, колесо не листает, Ctrl+колесо
// увеличивает, Home/End, полный экран — только если браузер его умеет. Три кадра — один CG (варианты)
const img = (page) => page.locator('.gallery-view > img:not(.gallery-layer)');
const view = (page) => page.locator('.gallery-view');
const scale = (page) => img(page).evaluate((el) => { const m = new DOMMatrixReadOnly(getComputedStyle(el).transform); return Math.round(m.a * 100) / 100; });
const opacity = (loc) => loc.evaluate((el) => getComputedStyle(el).opacity);
// Меню «Ещё» панели просмотра (ViewerMore) и его строки
const more = (page) => page.locator('.gallery-view .viewer-more-btn');
const menu = (page) => page.locator('.gallery-view .viewer-more [role="menu"]');
const row = (page, text) => menu(page).locator('.modal-more-item', { hasText: text });

test.describe('галерея: просмотр картинки', () => {
  test.beforeEach(async ({ page }) => { await mockGallery(page); });

  test('окно диалога; счёт виден; «Назад» браузера закрывает просмотр, а не галерею', async ({ page }) => {
    await openTrio(page);
    await expect(view(page)).toHaveAttribute('role', 'dialog');
    await expect(view(page)).toHaveAttribute('aria-modal', 'true');
    await expect(page.locator('.gallery-counter')).toHaveText('Кадр 1 из 3');
    await page.goBack();
    await expect(view(page)).toHaveCount(0);
    await expect(page.locator('.gallery-grid')).toBeVisible();
  });

  test('Esc закрывает, фокус встаёт на плитку, подсказки нет', async ({ page }) => {
    await openTrio(page);
    await page.keyboard.press('Escape');
    await expect(view(page)).toHaveCount(0);
    await expect(page.locator('.gallery-tile').first()).toBeFocused();
    await expect(page.locator('.tip')).toHaveCount(0);
  });

  test('панель гаснет через 2–3 с без движения, мышь возвращает; счёт гаснет с ней, × остаётся; листание клавишами панель не будит', async ({ page }) => {
    await openTrio(page);
    await page.mouse.move(400, 300);
    await expect(view(page)).not.toHaveClass(/ui-off/);
    expect(await opacity(page.locator('.gallery-counter'))).toBe('1');
    await expect(view(page)).toHaveClass(/ui-off/, { timeout: 6000 });
    await expect.poll(() => opacity(page.locator('.gallery-bar'))).toBe('0');
    // Погасшая панель оставляет только картинку и тихий ×
    await expect.poll(() => opacity(page.locator('.gallery-counter'))).toBe('0');
    await expect.poll(() => opacity(page.locator('.gallery-view-close'))).toBe('0.45');
    await page.keyboard.press('ArrowRight');
    await expect(img(page)).toHaveAttribute('src', /p2\.png/);
    await expect(view(page)).toHaveClass(/ui-off/);
    await page.mouse.move(420, 320);
    await expect(view(page)).not.toHaveClass(/ui-off/);
    // Мышь над панелью: не гаснет, пока человек целится в кнопку
    const bar = await page.locator('.gallery-bar').boundingBox();
    await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2);
    await page.waitForTimeout(3500);
    await expect(view(page)).not.toHaveClass(/ui-off/);
  });

  test('клавиши: → ← Home End листают, простое колесо не листает', async ({ page }) => {
    await openTrio(page);
    await page.mouse.move(400, 300);
    for (let i = 0; i < 5; i++) await page.mouse.wheel(0, 120);
    await page.waitForTimeout(300);
    await expect(img(page)).toHaveAttribute('src', /p1\.png/);
    expect(await scale(page)).toBe(1);
    await page.keyboard.press('End');
    await expect(img(page)).toHaveAttribute('src', /p3\.png/);
    await page.keyboard.press('Home');
    await expect(img(page)).toHaveAttribute('src', /p1\.png/);
    await page.keyboard.press('ArrowRight');
    await expect(img(page)).toHaveAttribute('src', /p2\.png/);
  });

  test('Ctrl+колесо увеличивает; варианты одного CG листаются на месте с тем же увеличением', async ({ page }) => {
    await openTrio(page);
    await page.mouse.move(640, 360);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -100);
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Control');
    await expect.poll(() => scale(page)).toBeGreaterThan(1.3);
    const s = await scale(page);
    await page.keyboard.press('ArrowRight');
    await expect(img(page)).toHaveAttribute('src', /p2\.png/);
    expect(await scale(page)).toBe(s);
    await expect(page.locator('.gallery-layer')).toHaveCount(0);
  });

  test('быстрые щелчки всегда листают: два подряд — два кадра, без отката и увеличения', async ({ page }) => {
    await openTrio(page);
    await page.mouse.move(640, 360);
    await page.mouse.dblclick(640, 360);
    await expect(img(page)).toHaveAttribute('src', /p3\.png/);
    expect(await scale(page)).toBe(1);
  });

  test('одиночный щелчок листает вперёд', async ({ page }) => {
    await openTrio(page);
    await img(page).click({ position: { x: 300, y: 200 } });
    await expect(img(page)).toHaveAttribute('src', /p2\.png/);
  });
});

test.describe('галерея: полный экран только там, где он есть', () => {
  test('браузер без полного экрана: «На весь экран» нет ни в панели, ни в «Ещё»; «Только картинки» тоже нет — панель гаснет сама', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => false, configurable: true }));
    await mockGallery(page);
    await openTrio(page);
    await expect(page.locator('.gallery-view [aria-label="На весь экран"]')).toHaveCount(0);
    await expect(page.locator('.gallery-view [aria-label="Только картинка"]')).toHaveCount(0);
    await more(page).click();
    await expect(menu(page)).toBeVisible();
    await expect(row(page, 'На весь экран')).toHaveCount(0);
  });

  test('браузер с полным экраном: кнопка в панели, между сердцем и «Ещё»', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => true, configurable: true }));
    await mockGallery(page);
    await openTrio(page);
    const btns = page.locator('.gallery-view .bar-btns > button, .gallery-view .bar-btns > .viewer-more > button');
    await expect(btns).toHaveCount(4);
    expect(await btns.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent.trim()))).toEqual(['Показ', 'В избранное', 'На весь экран', 'Ещё']);
  });

  test('анимация из кадров: полоса как у ролика — номер кадра и сколько их; пока тянут, стоит, отпустили — идёт дальше', async ({ page }) => {
    await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill({ json: {
      state: 'ready', v: 4, screen: { w: 816, h: 624 }, counts: { cg: 1 },
      albums: [{ key: 'img/pictures/loop', kind: 'cg', anim: true, fps: 4, w: 64, h: 48, files: ['p1.png', 'p2.png', 'p3.png'], cover: 'p1.png' }],
    } }));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await page.locator('.gallery-tile').first().click({ timeout: 20_000 });
    const seek = page.locator('.gallery-view .vseek');
    await expect(seek.locator('.seek-time')).toHaveCount(2);
    await expect(seek.locator('.seek-time').last()).toHaveText('3');
    const play = page.locator('.gallery-view .gallery-bar .gallery-play', { hasText: /Пауза|Проиграть/ });
    await expect(play).toContainText('Пауза');
    // Плашка по центру, не шире полосы сцены, а не черта через весь экран
    const plate = await seek.boundingBox();
    expect(Math.round(plate.width)).toBe(920);
    expect(Math.abs(plate.x + plate.width / 2 - page.viewportSize().width / 2)).toBeLessThanOrEqual(1);
    // Тянем к концу полосы: последний кадр, анимация стоит, пока кнопку мыши держат
    const box = await seek.locator('.seek-line').boundingBox();
    await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(seek.locator('.seek-time.cur')).toHaveText('3');
    await expect(img(page)).toHaveAttribute('src', /p3\.png/);
    await expect(play).toContainText('Проиграть');
    await page.waitForTimeout(700);
    await expect(seek.locator('.seek-time.cur')).toHaveText('3');
    await page.mouse.up();
    await expect(play).toContainText('Пауза');
    // Анимацию остановили кнопкой — перемотка её не запускает
    await play.click();
    await expect(play).toContainText('Проиграть');
    await seek.locator('.seek-line').focus();
    await page.keyboard.press('Home');
    await expect(seek.locator('.seek-time.cur')).toHaveText('1');
    await expect(img(page)).toHaveAttribute('src', /p1\.png/);
    await expect(play).toContainText('Проиграть');
  });

  test('широкий экран (страница в масштабе 1,33): просмотр ровно в окне — кадр не уезжает вниз, панель на экране', async ({ page }) => {
    // От 2500 точек страница увеличена (html { zoom }), а 100dvh растёт вместе с масштабом: просмотр был на треть выше окна
    await mockGallery(page);
    await page.setViewportSize({ width: 2560, height: 1440 });
    await openTrio(page);
    await page.mouse.move(1280, 700);
    const box = await view(page).boundingBox();
    expect(Math.round(box.y)).toBe(0);
    expect(Math.round(box.height)).toBe(1440);
    const pic = await img(page).boundingBox();
    expect(pic.y + pic.height).toBeLessThanOrEqual(1441);
    const bar = await page.locator('.gallery-bar').boundingBox();
    expect(bar.y + bar.height).toBeLessThanOrEqual(1441);
  });
});

test.describe('галерея: подгрузка соседних картинок', () => {
  // Картинки сервер готовит по очереди (лёгкая копия, склейка): первой должна проситься та, к которой листают, а не дальний
  // вариант CG — иначе следующая ждала за десятком других, и экран секунды стоял чёрным
  test('в конце альбома из 20 вариантов первой просится соседняя картинка, дальние — потом', async ({ page }) => {
    await mockGallery(page);
    const files = Array.from({ length: 20 }, (_, i) => `p${i + 1}.png`);
    await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill({ json: {
      state: 'ready', v: 4, screen: { w: 816, h: 624 }, counts: { cg: 1 },
      albums: [{ key: 'img/pictures/twenty', kind: 'cg', w: 64, h: 48, files, cover: 'p1.png' }],
    } }));
    const asked = [];
    page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.endsWith('/image')) asked.push(u.searchParams.get('f')); });
    await openTrio(page);
    asked.length = 0;
    await page.keyboard.press('End');
    await expect(img(page)).toHaveAttribute('src', /p20\.png/);
    await expect.poll(() => asked.includes('p14.png')).toBe(true);
    const at = (f) => asked.indexOf(f);
    expect(at('p19.png')).toBeGreaterThanOrEqual(0);
    expect(at('p19.png')).toBeLessThan(at('p18.png'));
    expect(at('p18.png')).toBeLessThan(at('p14.png'));
  });
});

// Нижняя панель: в панели — чем смотреть, сердце, весь экран и «Ещё»; редкое — строками «Ещё» над кнопкой
test.describe('галерея: панель просмотра и меню «Ещё»', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => true, configurable: true }));
    await mockGallery(page);
  });

  test('мёртвых бледных кнопок нет: каждая кнопка панели видна и нажимается', async ({ page }) => {
    await openTrio(page);
    await page.mouse.move(400, 300);
    const dead = await page.locator('.gallery-view .gallery-bar button').evaluateAll((els) => els
      .filter((e) => e.disabled || e.getAttribute('aria-hidden') === 'true' || getComputedStyle(e).visibility === 'hidden' || Number(getComputedStyle(e).opacity) < 1)
      .map((e) => e.getAttribute('aria-label') || e.textContent.trim()));
    expect(dead).toEqual([]);
  });

  test('«Ещё» — список над кнопкой; «Проиграть кадры» с клавишей; панель не гаснет, пока меню открыто; Esc закрывает меню, а не просмотр', async ({ page }) => {
    await openTrio(page);
    await page.mouse.move(400, 300);
    await more(page).click();
    await expect(menu(page)).toBeVisible();
    await expect(more(page)).toHaveAttribute('aria-expanded', 'true');
    const btn = await more(page).boundingBox();
    const list = await menu(page).boundingBox();
    expect(list.y + list.height).toBeLessThanOrEqual(btn.y);
    await expect(row(page, 'Проиграть кадры')).toContainText('Пробел');
    await page.waitForTimeout(3500);
    await expect(view(page)).not.toHaveClass(/ui-off/);
    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);
    await expect(view(page)).toHaveCount(1);
    // Строка запускает кадры по кругу; та же строка их останавливает, пробел работает как раньше
    await more(page).click();
    await row(page, 'Проиграть кадры').click();
    await expect(menu(page)).toHaveCount(0);
    await expect(img(page)).toHaveAttribute('src', /p2\.png/, { timeout: 5000 });
    await more(page).click();
    await expect(row(page, 'Остановить кадры')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press(' ');
    await more(page).click();
    await expect(row(page, 'Проиграть кадры')).toBeVisible();
  });

  test('нажатие мимо меню только закрывает его: кадр не листается', async ({ page }) => {
    await openTrio(page);
    await more(page).click();
    await expect(menu(page)).toBeVisible();
    await img(page).click({ position: { x: 300, y: 200 } });
    await expect(menu(page)).toHaveCount(0);
    await expect(img(page)).toHaveAttribute('src', /p1\.png/);
  });

  test('показ: вместо четырёх кнопок секунд одна, нажатие меняет 5 → 10 → 20 → 3', async ({ page }) => {
    await openTrio(page);
    await page.locator('.gallery-view .gallery-bar').getByRole('button', { name: 'Показ' }).click();
    const step = page.locator('.gallery-view .gallery-bar .fav-step');
    await expect(step).toHaveCount(1);
    await expect(step).toHaveText('5 с');
    for (const s of ['10 с', '20 с', '3 с', '5 с']) { await step.click(); await expect(step).toHaveText(s); }
  });

  test('альбом движущихся файлов (GIF, APNG): «Проиграть» нет, плитка — «N анимаций», счёт — «анимация i из n»', async ({ page }) => {
    await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill({ json: {
      state: 'ready', v: 4, screen: { w: 816, h: 624 }, counts: { animation: 1 },
      albums: [{ key: 'img/pictures/moves', kind: 'animation', w: 64, h: 48, files: ['p1.png', 'p2.png', 'p3.png'], cover: 'p1.png' }],
    } }));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await expect(page.locator('.tile-cell').first()).toContainText('3 анимации', { timeout: 20_000 });
    await page.locator('.gallery-tile').first().click();
    await expect(page.locator('.gallery-counter')).toHaveText('Анимация 1 из 3');
    await expect(page.locator('.gallery-view .gallery-bar .gallery-play', { hasText: /Пауза|Проиграть/ })).toHaveCount(0);
    await more(page).click();
    await expect(row(page, 'Проиграть кадры')).toHaveCount(0);
    await page.keyboard.press('Escape');
    // Пробел их не крутит: файлы и так движутся сами
    await page.keyboard.press(' ');
    await page.waitForTimeout(600);
    await expect(img(page)).toHaveAttribute('src', /p1\.png/);
  });

  test('альбом роликов: счёт — «ролик i из n»', async ({ page }) => {
    await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill({ json: {
      state: 'ready', v: 4, screen: { w: 816, h: 624 }, counts: { video: 1 },
      albums: [{ key: 'movies/op', kind: 'video', files: ['op1.webm', 'op2.webm'], cover: 'op1.webm' }],
    } }));
    await page.route(/\/api\/gallery\/Starfall_Inn\/video\?/, (route) => route.fulfill({ status: 404, body: '' }));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await page.locator('.gallery-tile').first().click({ timeout: 20_000 });
    await expect(page.locator('.gallery-counter')).toHaveText('Ролик 1 из 2');
  });
});
