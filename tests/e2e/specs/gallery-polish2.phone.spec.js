import { test, expect, openLibrary, pageSearch, released } from '../fixtures.js';
import { mockGallery } from '../galleryMock.js';
import { mockScene } from '../scene.js';

// Галерея на телефоне: панель просмотра — одна строка, кнопки не меняют размер и место от «Пауза / Проиграть»;
// «Сцена / Похожие» на плитке Поиска — значками под плиткой, а не на картинке
const status = (page) => page.route(/\/api\/pictures\/status(\?peek=1(&tagged=1)?)?$/, (route) => route.fulfill({ json: { state: 'ready', analysis: { on: true, state: 'done' }, tagged: true, faved: false } }));
const scene = () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }] });

test.describe('Галерея на телефоне: панель просмотра и плитки Поиска', () => {
  test('«Проиграть» и «Пауза» одной ширины, кнопки панели в одной строке и не сдвигаются от нажатия', async ({ page }) => {
    await mockGallery(page);
    // Анимация из кадров: «Пауза» — в панели (у картинок «Проиграть кадры» — строкой «Ещё», владелец 12.12)
    await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill({ json: {
      state: 'ready', v: 4, screen: { w: 816, h: 624 }, counts: { cg: 1 },
      albums: [{ key: 'img/pictures/loop', kind: 'cg', anim: true, fps: 4, w: 64, h: 48, files: ['p1.png', 'p2.png', 'p3.png'], cover: 'p1.png' }],
    } }));
    await openLibrary(page);
    await page.locator('.library > .game-card', { hasText: 'Starfall Inn' }).tap();
    await page.locator('.act-gallery').tap();
    await page.locator('.gallery-tile').first().tap({ timeout: 20_000 });
    const btns = page.locator('.gallery-view .bar-btns');
    await expect(btns).toBeVisible();
    const play = btns.locator('.gallery-play').first();
    // В кнопке всегда оба слова (bar-swap): лишнее спрятано классом off — смотрим видимое
    const word = play.locator('.bar-swap > :not(.off)');
    await expect(word).toHaveText('Пауза');
    const boxes = async () => btns.locator(':scope > .gallery-play, :scope > .viewer-more > .gallery-play').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width)]; }));
    const before = await boxes();
    // Все кнопки — в одной строке
    expect(new Set(before.map((b) => b[1])).size).toBe(1);
    await play.tap();
    await expect(word).toHaveText('Проиграть');
    await released(play);
    const after = await boxes();
    // Первая кнопка не сменила ни ширину, ни место; остальные не уехали
    expect(after[0]).toEqual(before[0]);
    expect(after.slice(1).map((b) => b[0])).toEqual(before.slice(1).map((b) => b[0]));
    expect(new Set(after.map((b) => b[1])).size).toBe(1);
  });

  test('«Похожие» на плитке Поиска — значок под плиткой, не на картинке, не меньше 44 px', async ({ page }) => {
    await status(page);
    await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: { games: [] } }));
    await page.route(/\/api\/pictures\/search\?/, (route) => route.fulfill({ json: { games: 1, results: [{ game: 'Starfall_Inn', file: 'p1.png', scene: { key: 'events/00001/x', n: 0, title: 'x' } }], more: false } }));
    await mockGallery(page);
    await mockScene(page, { scene });
    await openLibrary(page);
    await page.locator('.nav-tab', { hasText: 'Галерея' }).tap();
    // Поиск по картинкам — «Лента» с текстом в строке поиска (своей вкладки у него нет). Строка в шапке — когда окно «Галерея» уже открыто
    await expect(page.locator('.lib-tabs:visible [role="tab"][aria-selected="true"]')).toHaveText('Лента');
    await (await pageSearch(page)).fill('inn');
    const tile = page.locator('.pics-tile').first();
    await expect(tile).toBeVisible();
    const pic = await tile.locator('.gallery-tile').boundingBox();
    for (const b of await tile.locator('.pic-act').all()) {
      const box = await b.boundingBox();
      expect(box.y).toBeGreaterThanOrEqual(pic.y + pic.height - 1);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
    }
  });
});
