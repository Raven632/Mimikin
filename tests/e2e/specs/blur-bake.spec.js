import { test, expect, openLibrary, blurOf, expectBlurred } from '../fixtures.js';
import { mockGallery, openTrio } from '../galleryMock.js';
import { demoIds, mockFeed, openFeed } from '../feedMock.js';

// Размытие под H и «размывать» — испечённой копией (blurBake.js), а не CSS filter: Safari пересчитывал фильтр на каждой перерисовке,
// и листание при H шло рывками. Здесь — что копия ставится, снимается сразу и не ломает остальное
const viewImg = (page) => page.locator('.gallery-view > img:not(.gallery-layer)');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEAAAAAwCAIAAAAuKetIAAAAY0lEQVR4nO3PQQkAMAzAwMqpfxWTNRF7HINABFzm7H7dcEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAWPXY+gIMS2lVboAAAAAElFTkSuQmCC', 'base64');

test.describe('размытие копией', () => {
  test('H: кадр и плитки — копия без filter, оригинал в том же <img>; снова H — оригинал сразу', async ({ page }) => {
    await mockGallery(page);
    await openTrio(page);
    await page.keyboard.press('h');
    const view = viewImg(page);
    await expect.poll(() => blurOf(view)).toBe('baked');
    await expect(view).toHaveCSS('filter', 'none');
    // Картинка та же и загружена: снять размытие — без ожидания
    await expect(view).toHaveAttribute('src', /p1\.png/);
    expect(await view.evaluate((el) => el.complete && el.naturalWidth > 0)).toBe(true);
    await page.keyboard.press('Escape');
    const tile = page.locator('.gallery-tile img').first();
    await expect.poll(() => blurOf(tile)).toBe('baked');
    // Снова H: правило держится на классе — копия уходит в тот же миг, без ожидания JS и сети
    await page.keyboard.press('h');
    expect(await tile.evaluate((el) => [getComputedStyle(el).backgroundImage, getComputedStyle(el).objectPosition, getComputedStyle(el).filter])).toEqual(['none', '50% 50%', 'none']);
  });

  // Картинка с object-fit: fill (пиксельная графика в просмотре) и вовсе без object-fit: сдвигом object-position оригинал не спрятать,
  // он лежал бы чётким поверх копии. Под скрытием чёткой не должно быть никогда
  test('H: картинка с object-fit: fill и с cover — оригинал спрятан, виден только размытый фон', async ({ page }) => {
    await mockGallery(page);
    await openTrio(page);
    await page.keyboard.press('h');
    await page.keyboard.press('Escape');
    const tile = page.locator('.gallery-tile').first();
    await expect.poll(() => blurOf(tile.locator('img').first())).toBe('baked');
    const src = await tile.locator('img').first().getAttribute('src');
    for (const fit of ['fill', 'cover']) {
      await tile.evaluate((el, [url, f]) => {
        const img = document.createElement('img');
        img.className = `probe-${f}`;
        img.style.cssText = `position:absolute;left:0;top:0;width:90px;height:60px;object-fit:${f}`;
        img.src = url;
        el.append(img);
      }, [src, fit]);
      const probe = tile.locator(`img.probe-${fit}`);
      await expect.poll(() => blurOf(probe)).toBe('baked');
      // Оригинал уехал из рамки при любом object-fit: фильтра нет, фон — копия, а картинка — за краем
      expect(await probe.evaluate((el) => { const cs = getComputedStyle(el); return [cs.objectFit, cs.objectPosition, cs.filter]; })).toEqual(['none', '-10000px 0px', 'none']);
    }
  });

  test('сменили адрес: копия прежней картинки не остаётся, пока новой нет — CSS filter; новая испеклась — копия новой', async ({ page }) => {
    await mockGallery(page);
    await page.route('**/never-loads.png', (route) => route.abort());
    await openTrio(page);
    await page.keyboard.press('h');
    await page.keyboard.press('Escape');
    const tile = page.locator('.gallery-tile').first();
    const img = tile.locator('img').first();
    await expect.poll(() => blurOf(img)).toBe('baked');
    const was = await img.getAttribute('src');
    await img.evaluate((el) => { el.src = '/never-loads.png'; });
    // Новая не загрузится: старая копия на ней не нужна — размыто CSS filter, не чётко и не чужой копией
    await expect(img).not.toHaveAttribute('data-blur', /.*/);
    expect(await blurOf(img)).toMatch(/blur\(/);
    await img.evaluate((el, url) => { el.src = url; }, was);
    await expect.poll(() => blurOf(img)).toBe('baked');
  });

  test('картинка чужого сайта без разрешения читать точки — размыта CSS filter, как раньше', async ({ page }) => {
    await mockGallery(page);
    await page.route('http://pics.other.test/**', (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
    await page.addInitScript(() => localStorage.setItem('rpg_blur', '1'));
    await openTrio(page);
    await page.keyboard.press('Escape');
    await page.locator('.gallery-tile').first().evaluate((tile) => {
      const img = document.createElement('img');
      img.className = 'probe';
      img.src = 'http://pics.other.test/a.png';
      tile.append(img);
    });
    const probe = page.locator('.gallery-tile img.probe');
    await expect.poll(() => probe.evaluate((el) => el.complete && el.naturalWidth)).toBeGreaterThan(0);
    await page.waitForTimeout(300);
    await expect(probe).not.toHaveAttribute('data-blur', /.*/);
    expect(await blurOf(probe)).toMatch(/blur\(18px\)/);
  });

  test('Лента под H: копии миниатюр, полные картинки не грузятся; сняли H — догружаются', async ({ page }) => {
    const ids = await demoIds(page, 2);
    await mockFeed(page, { ids });
    let full = 0;
    page.on('request', (req) => { if (/\/api\/gallery\/[^/]+\/image\?/.test(req.url())) full += 1; });
    await page.addInitScript(() => { localStorage.setItem('rpg_blur', '1'); localStorage.setItem('rpg_gallery_work', 'server'); });
    await openFeed(page);
    const first = page.locator('.feed-open img').first();
    await expect.poll(() => blurOf(first)).toBe('baked');
    await page.waitForTimeout(800);
    expect(full).toBe(0);
    await page.keyboard.press('h');
    await expect.poll(() => full).toBeGreaterThan(0);
    await expect(first).toHaveAttribute('src', /\/image\?/);
  });

  test('«размывать»: обложка — копия, «Показать» открывает оригинал сразу', async ({ page }) => {
    const set = async (body) => expect((await page.request.post('/api/hide-tags', { data: body })).ok()).toBeTruthy();
    await set({ add: ['horror'], mode: 'blur' });
    try {
      await openLibrary(page);
      const cover = page.locator('.card-cover[data-veil]');
      await expect(cover).toHaveCount(1);
      const img = cover.locator('img');
      await expectBlurred(img);
      await expect.poll(() => blurOf(img)).toBe('baked');
      const shown = page.locator('.library > .game-card').filter({ hasText: 'The Last Lighthouse' }).locator('.card-cover img');
      await cover.click();
      await expect(page.locator('.card-cover[data-veil]')).toHaveCount(0);
      expect(await blurOf(shown)).toBe('none');
    } finally {
      const now = await (await page.request.get('/api/hide-tags')).json();
      await set({ remove: now.tags, mode: 'hide' });
    }
  });

  test('анимация в просмотре под H стоит, как в плеере сцены; сняли H — играет', async ({ page }) => {
    const files = ['a1.png', 'a2.png', 'a3.png', 'a4.png'];
    await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill({ json: {
      state: 'ready', v: 4, screen: { w: 64, h: 48 }, counts: { cg: 1 },
      albums: [{ key: 'img/pictures/loop', kind: 'cg', anim: true, fps: 8, w: 64, h: 48, files, cover: files[0] }],
    } }));
    await page.route(/\/api\/gallery\/Starfall_Inn\/(thumb|image)\?/, (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
    await page.addInitScript(() => localStorage.setItem('rpg_gallery_work', 'server'));
    await openLibrary(page);
    await page.locator('.library > .game-card').filter({ hasText: 'Starfall Inn' }).first().locator('.card-title').click();
    await page.locator('.act-gallery').click();
    await page.locator('.gallery-tile').first().click();
    const src = () => viewImg(page).getAttribute('src');
    const changes = (ms) => page.evaluate((wait) => new Promise((done) => {
      const seen = new Set();
      const t = setInterval(() => seen.add(document.querySelector('.gallery-view > img:not(.gallery-layer)')?.getAttribute('src')), 20);
      setTimeout(() => { clearInterval(t); done(seen.size); }, wait);
    }), ms);
    await expect.poll(() => changes(700)).toBeGreaterThan(1);
    await page.keyboard.press('h');
    expect(await changes(900)).toBe(1);
    await expect.poll(() => blurOf(viewImg(page))).toBe('baked');
    const still = await src();
    await page.keyboard.press('h');
    await expect.poll(() => src()).not.toBe(still);
  });
});
