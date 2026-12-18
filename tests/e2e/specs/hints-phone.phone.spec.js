import { test, expect, openLibrary } from '../fixtures.js';
import { mockGallery, openTrio } from '../galleryMock.js';
import { mockScene } from '../scene.js';

// Телефон: подсказки не мешают смотреть. Всплывающей подсказки (Tip.jsx) от касаний нет ни в просмотре картинки, ни в плеере
// сцены, ни после закрытия окна; записка первого раза (Coach.jsx) не лежит поверх просмотра, одна за вкладку и гаснет от
// первого касания, которое при этом доходит до того, на что нажали
const PRICE = { allowed: true, usd: [0.003, 0.006], peak: false, owner: true, games: 16 };
const words = (page) => page.route(/\/api\/library-search(\?lang=ru)?$/, (route) => route.fulfill({ json: PRICE }));
// Новый человек: записки не виденные, «за вкладку» не показывалась (ключ в sessionStorage один раз за тест)
const fresh = (page, seen = []) => page.addInitScript((list) => {
  if (!sessionStorage.getItem('coach-reset')) { localStorage.setItem('mimikin_coach_seen', JSON.stringify(list)); sessionStorage.setItem('coach-reset', '1'); }
}, seen);

test.describe('телефон: подсказки не мешают', () => {
  test('просмотр картинки: после касаний кнопок и закрытия подсказки при наведении нет', async ({ page }) => {
    await mockGallery(page);
    await openTrio(page);
    await page.locator('.lightbox-nav.next').tap();
    await expect(page.locator('.gallery-view > img:not(.gallery-layer)')).toHaveAttribute('src', /p2\.png/);
    await page.waitForTimeout(700);
    await expect(page.locator('.tip')).toHaveCount(0);
    for (const b of await page.locator('.gallery-view button').all()) {
      // «Похожие» открывает поверх просмотра окно поиска — кнопки под ним не нажать; ждать их до конца теста незачем
      if (await b.isVisible()) { await b.tap({ timeout: 1500 }).catch(() => {}); await page.waitForTimeout(100); }
      if (!(await page.locator('.gallery-view').count())) break;
    }
    await page.waitForTimeout(700);
    await expect(page.locator('.tip')).toHaveCount(0);
  });

  test('плеер сцены: после касаний кнопок подсказки при наведении нет', async ({ page }) => {
    const scene = () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, { k: 'say', who: '', text: 'Line 1' }, { k: 'say', who: '', text: 'Line 2' }] });
    await mockScene(page, { albums: [{ key: 'events/00001/Night scene', album: { sum: { l: 2, p: 1 } } }], scene });
    await openLibrary(page);
    await page.locator('.library > .game-card', { hasText: 'Starfall Inn' }).tap();
    await page.locator('.act-gallery').tap();
    await page.locator('.gallery-source', { hasText: 'Сцены' }).tap({ timeout: 20_000 });
    await page.locator('.gallery-tile.scene-tile').first().tap();
    await expect(page.locator('.scene-text')).toHaveText('Line 1');
    for (const name of ['Без текста', 'Без текста']) {
      await page.locator('.scene .gallery-play', { hasText: name }).first().tap();
      await page.waitForTimeout(600);
      await expect(page.locator('.tip')).toHaveCount(0);
    }
  });

  test('записка первого раза не приходит, пока открыт просмотр картинки', async ({ page }) => {
    await fresh(page);
    await words(page);
    await mockGallery(page);
    await openTrio(page);
    await page.waitForTimeout(3000);
    await expect(page.locator('.coach')).toHaveCount(0);
  });

  test('библиотека: записка не стоит над обложками, нажатие на карточку открывает игру', async ({ page }) => {
    await fresh(page);
    await words(page);
    await openLibrary(page);
    await page.waitForTimeout(2500);
    await expect(page.locator('.coach')).toHaveCount(0);
    await page.locator('.library > .game-card', { hasText: 'Starfall Inn' }).tap();
    await expect(page.locator('#modal-play-btn')).toBeVisible();
  });
});
