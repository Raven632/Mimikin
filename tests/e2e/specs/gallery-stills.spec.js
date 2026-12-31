import { test, expect, openLibrary, openGame } from '../fixtures.js';
import { mockScene } from '../scene.js';

// Анимация той же сцены в CG и «Сценах» (поцелуи Dusk River были только в «Анимациях», в CG — неподвижным
// кадром без значка). Подменяем оглавление «Starfall Inn»: петля события ce341 — сырая основа k0 и склейки-окна k1…k3 (старое
// оглавление: основа ещё в альбоме), её кадр k2 — альбом CG события ce341 со сценой без реплик; рядом обычный CG и сцена с репликами

const ID = 'Starfall_Inn';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const KISS = { key: 'scenes/ce341/Kiss', kind: 'animation', anim: true, w: 64, h: 48, fps: 10,
  files: ['k0.png', '@cg/k1', '@cg/k2', '@cg/k3'], cover: 'k0.png', seq: [0, 1, 2, 3, 2], delays: [33, 120, 120, 120, 120] };
const STILL = { key: 'events/00012/Kiss', kind: 'cg', w: 64, h: 48, files: ['@cg/k2'], cover: '@cg/k2', ev: 'ce341', script: true, sum: { l: 0, p: 4 } };
const TRIO = { key: 'img/pictures/trio', kind: 'cg', w: 64, h: 48, files: ['p1.png', 'p2.png'], cover: 'p1.png' };
const TALK = { key: 'events/00020/Talk', kind: 'cg', w: 64, h: 48, files: ['p3.png'], cover: 'p3.png', ev: 'ce50', script: true, sum: { l: 5, p: 1 } };
const INDEX = { state: 'ready', v: 42, builtAt: 1765000000000, crypt: '', screen: { w: 64, h: 48 }, counts: { cg: 4, animation: 4 }, albums: [STILL, TRIO, TALK, KISS] };

async function mock(page) {
  await page.addInitScript(() => { try { localStorage.setItem('rpg_gallery_work', 'server'); } catch { /* без хранилища */ } });
  await page.route(new RegExp(`/api/gallery/${ID}$`), (route) => route.fulfill({ json: INDEX }));
  await page.route(new RegExp(`/api/gallery/${ID}/(thumb|image)\\?`), (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
  await page.route(/\/api\/favorites(\?.*)?$/, (route) => route.fulfill({ json: [] }));
}

const tile = (page, key) => page.locator(`.gallery-tile[data-akey="${key}"]`);
// Какие кадры показывает просмотр за ms миллисекунд: имя файла из адреса картинки
const framesSeen = (page, ms) => page.evaluate(async (dur) => {
  const seen = new Set();
  const t0 = performance.now();
  while (performance.now() - t0 < dur) {
    const src = decodeURIComponent(document.querySelector('.gallery-view > img:not(.gallery-layer)')?.getAttribute('src') || '');
    seen.add((src.match(/k\d/) || [''])[0]);
    await new Promise((r) => setTimeout(r, 20));
  }
  return [...seen].filter(Boolean);
}, ms);

test.describe('галерея: анимация той же сцены в CG и «Сценах»', () => {
  // Список «Не показывать» общий на сервер тестов: после каждого теста — пустой и «убирать», как до него
  test.afterEach(async ({ page }) => {
    const now = await (await page.request.get('/api/hide-tags')).json();
    await page.request.post('/api/hide-tags', { data: { remove: now.tags, mode: 'hide' } });
  });

  test('кадр анимации в CG — живая плитка: значок петли, тот же кадр на обложке, нажатие играет петлю; обложка в «Анимациях» — склейка', async ({ page }) => {
    await mock(page);
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await expect(page.locator('.gallery-tabs .chip.active')).toContainText('CG');
    await expect(page.locator('.gallery-grid .gallery-tile')).toHaveCount(3);
    // Значок петли — только у кадра анимации; у сцены без реплик остаётся и облачко сцены
    await expect(tile(page, STILL.key).locator('.gallery-badge.animation')).toHaveCount(1);
    await expect(tile(page, STILL.key).locator('.gallery-scene-mark')).toHaveCount(1);
    await expect(tile(page, TRIO.key).locator('.gallery-badge.animation')).toHaveCount(0);
    await expect(tile(page, TALK.key).locator('.gallery-badge.animation')).toHaveCount(0);
    await expect(tile(page, STILL.key).locator('img')).toHaveAttribute('src', /f=%40cg%2Fk2/);
    // Нажатие — петля играет: кадры сменяют друг друга, кнопка «Пауза»
    await tile(page, STILL.key).click();
    await expect(page.locator('.gallery-view .gallery-bar .gallery-play', { hasText: /Пауза/ })).toBeVisible();
    expect((await framesSeen(page, 1500)).length).toBeGreaterThanOrEqual(2);
    await page.keyboard.press('Escape');
    await expect(tile(page, STILL.key)).toBeFocused();
    // «Анимации»: плитка — первая склейка, а не сырая основа (полоска на чёрном)
    await page.locator('.gallery-tabs .chip', { hasText: 'Анимации' }).click();
    await expect(tile(page, KISS.key).locator('img')).toHaveAttribute('src', /f=%40cg%2Fk1/);
  });

  test('«Сцены»: у сцены события с анимацией — значок анимации, хоть сводка его не знает; у сцены без анимации — нет', async ({ page }) => {
    await mock(page);
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await page.locator('.gallery-source').nth(1).click();
    await expect(page.locator('.gallery-tile.scene-tile')).toHaveCount(2);
    await expect(page.locator('.scene-cell', { hasText: 'Kiss' }).locator('.gallery-badge.anim')).toHaveCount(1);
    await expect(page.locator('.scene-cell', { hasText: 'Talk' }).locator('.gallery-badge.anim')).toHaveCount(0);
  });

  test('«Не показывать»: тег на любом кадре анимации, а не только на кадре альбома CG, убирает живую плитку целиком — «1 скрыто», «Показать здесь» её возвращает', async ({ page }) => {
    await mock(page);
    // Разметчик «видит» gore на склейке k3 — кадре анимации, которого в альбоме CG нет, и maid на кадре обычного CG
    await page.route(new RegExp(`/api/gallery/${ID}/tags(\\?|$)`), (route) => {
      if (new URL(route.request().url()).searchParams.get('f')) return route.fulfill({ json: { tags: [] } });
      return route.fulfill({ json: { files: ['@cg/k3', 'p1.png'], tags: [{ tag: 'gore', f: [0] }, { tag: 'maid', f: [1] }], hidden: ['gore'] } });
    });
    expect((await page.request.post('/api/hide-tags', { data: { add: ['gore'], mode: 'hide' } })).ok()).toBeTruthy();
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    const note = page.locator('.gallery .gallery-hid');
    await expect(note).toContainText('1 скрыто', { timeout: 20_000 });
    await expect(page.locator('.gallery-grid .gallery-tile')).toHaveCount(2);
    await expect(tile(page, STILL.key)).toHaveCount(0);
    await note.getByRole('button', { name: 'Показать здесь' }).click();
    await expect(tile(page, STILL.key)).toHaveCount(1);
    await expect(page.locator('.gallery-grid .gallery-tile')).toHaveCount(3);
  });

  test('«Не показывать» убрал первый кадр альбома с двумя сценами — «Смотреть сцену» открывает сцену кадра на экране, а не первую', async ({ page }) => {
    const { urls } = await mockScene(page, {
      albums: [{ key: 'events/00001/Pair', scenes: [{ t: 'First', f: [0] }, { t: 'Second', f: [1] }] }],
      scene: () => ({ files: ['pic1.png'], steps: [{ k: 'pic', i: 0 }, { k: 'say', who: '', text: 'Second line' }] }),
    });
    await page.route(new RegExp(`/api/gallery/${ID}/tags(\\?|$)`), (route) => {
      if (new URL(route.request().url()).searchParams.get('f')) return route.fulfill({ json: { tags: [] } });
      return route.fulfill({ json: { files: ['pic0.png'], tags: [{ tag: 'gore', f: [0] }], hidden: ['gore'] } });
    });
    expect((await page.request.post('/api/hide-tags', { data: { add: ['gore'], mode: 'hide' } })).ok()).toBeTruthy();
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await expect(page.locator('.gallery .gallery-hid')).toContainText('1 скрыто', { timeout: 20_000 });
    await page.locator('.gallery-tile').first().click();
    await expect(page.locator('.gallery-view > img:not(.gallery-layer)')).toHaveAttribute('src', /pic1/);
    await page.locator('.gallery-view .gallery-play', { hasText: 'Смотреть сцену' }).click();
    await expect(page.locator('.scene-text')).toHaveText('Second line');
    expect(urls.at(-1).searchParams.get('n')).toBe('1');
  });
});
