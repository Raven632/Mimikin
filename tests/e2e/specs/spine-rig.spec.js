import { test, expect, openLibrary, openGame } from '../fixtures.js';
import { mockScene, openScene } from '../scene.js';
import { FAKE_PIXI, FAKE_SPINE, SKELETON, ATLAS } from '../spineFake.js';

// Наборы Spine играет рантайм самой игры в рамке на адресе игр (frontend spineFrame.js, api/src/rig/spine.js): своего рантайма
// Spine у библиотеки нет. В тестах «рантайм» поддельный, наш (spineFake.js), а страница рамки, её скрипт, адрес и ключ сервера
// игр и мост — настоящие. В демо-игре проигрывателя нет: настоящий ответ rig-frame — runtime: null
const SET = { atlas: 'sp/a.atlas', skeleton: 'sp/a.json', pages: ['sp/a.png'], version: '3.8.87' };
const RUNTIME = { scripts: ['js/libs/fake-pixi.js', 'js/libs/fake-spine.js'], reads: ['3.8'], binary: false, pixi: '0.0.0' };
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');

// Рантайм — подставной: в ответ rig-frame (остальное в нём настоящее) и файлы «игры» на сервере игр
// missing — файлы, которых «нет» (404)
async function fakeRuntime(page, missing = []) {
  await page.route(/\/api\/gallery\/Starfall_Inn\/rig-frame$/, async (route) => {
    const real = await (await route.fetch()).json();
    expect(real.runtime, 'в демо-игре проигрывателя Spine нет').toBe(null);
    await route.fulfill({ json: { ...real, runtime: RUNTIME } });
  });
  const files = { 'js/libs/fake-pixi.js': [FAKE_PIXI, 'text/javascript'], 'js/libs/fake-spine.js': [FAKE_SPINE, 'text/javascript'], 'sp/a.json': [SKELETON, 'application/json'], 'sp/a.atlas': [ATLAS, 'text/plain'] };
  await page.route(/:3001\/g\/[0-9a-f]{32}\/Starfall_Inn\/www\/(js\/libs\/fake-(?:pixi|spine)\.js|sp\/a\.(?:json|atlas))$/, (route) => {
    const rel = /\/www\/(.+)$/.exec(new URL(route.request().url()).pathname)[1];
    if (missing.includes(rel)) return route.fulfill({ status: 404, body: '' });
    const [body, contentType] = files[rel];
    return route.fulfill({ body, contentType });
  });
}

// Оглавление с наборами Spine: у первого обложка уже снята (фоновой съёмки нет), у второго — нет
const index = (albums) => ({ json: { state: 'ready', v: 4, screen: { w: 816, h: 624 }, counts: { animation: albums.length }, albums } });
const spineAlbum = (key, extra = {}) => ({ key, kind: 'animation', w: 0, h: 0, spine: SET, files: ['sp/a.json#idle', 'sp/a.json#walk'], cover: 'sp/a.png', ...extra });

async function openGallery(page) {
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await page.locator('.act-gallery').click();
}
// Рамка внутри элемента (просмотр альбома или врезка сцены) и что в ней играет
const frameIn = async (page, sel) => {
  await expect(page.locator(`${sel} iframe.rig-frame`)).toHaveCount(1);
  return (await page.locator(`${sel} iframe.rig-frame`).elementHandle()).contentFrame();
};
const playing = (f) => f.evaluate(() => (window.__rig && window.__rig.state ? window.__rig.state() : null)).catch(() => null);

test.describe('проигрыватель Spine из игры', () => {
  test('просмотр альбома: рамка на адресе игр играет анимацию; стрелка — следующая в той же рамке, скорость доходит; закрыли — рамки нет', async ({ page }) => {
    await fakeRuntime(page);
    await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill(index([spineAlbum('sp/a', { rigCover: true })])));
    await page.route(/\/api\/gallery\/Starfall_Inn\/rig-cover\?/, (route) => route.fulfill({ contentType: 'image/jpeg', body: JPEG }));
    await openGallery(page);
    await page.locator('.gallery-tile.animation').first().click();
    const f = await frameIn(page, '.gallery-spine');
    expect(new URL(f.url()).port, 'рамка — на сервере игр, не на адресе библиотеки').toBe('3001');
    expect(new URL(f.url()).pathname).toBe('/rig/spine.html');
    await expect.poll(async () => (await playing(f))?.[0]?.anim).toBe('idle');
    // Касание проходит сквозь рамку: она не ловит указатель
    expect(await page.locator('.gallery-spine iframe').evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await playing(f))?.[0]?.anim).toBe('walk');
    expect(await f.evaluate(() => window.__rig.apps), 'смена анимации — без новой сцены WebGL').toBe(1);
    await page.locator('.gallery-view .viewer-more-btn').click();
    await page.locator('.gallery-view .viewer-more [role="menu"] .modal-more-item', { hasText: 'Скорость' }).click();
    await expect.poll(async () => (await playing(f))?.[0]?.ts).toBe(2);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery-view')).toHaveCount(0);
    await expect(page.locator('iframe.rig-frame'), 'рамку убрали целиком — с ней ушёл и контекст WebGL').toHaveCount(0);
  });

  test('плитка без обложки: кадр снимает скрытая рамка с рантаймом игры, он уходит на сервер JPEG-ом и встаёт в плитку', async ({ page }) => {
    await fakeRuntime(page);
    const puts = [];
    await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill(index([spineAlbum('sp/b')])));
    await page.route(/\/api\/gallery\/Starfall_Inn\/rig-cover\?/, (route) => {
      if (route.request().method() !== 'PUT') return route.fulfill({ status: 404, body: '' });
      puts.push({ type: route.request().headers()['content-type'], head: [...route.request().postDataBuffer().subarray(0, 3)] });
      return route.fulfill({ status: 204, body: '' });
    });
    await openGallery(page);
    const tile = page.locator('.gallery-tile.animation').first();
    await expect(tile.locator('img')).toHaveAttribute('src', /^data:image\/jpeg;base64,/, { timeout: 20_000 });
    expect(puts).toEqual([{ type: 'image/jpeg', head: [0xff, 0xd8, 0xff] }]);
    await expect(page.locator('iframe.rig-frame'), 'скрытая рамка убрана после снимка').toHaveCount(0);
  });

  test('в игре нет проигрывателя Spine: в просмотре — снятый раньше кадр и строка почему, рамки нет', async ({ page }) => {
    await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill(index([spineAlbum('sp/a', { rigCover: true })])));
    await page.route(/\/api\/gallery\/Starfall_Inn\/rig-cover\?/, (route) => route.fulfill({ contentType: 'image/jpeg', body: JPEG }));
    await openGallery(page);
    await page.locator('.gallery-tile.animation').first().click();
    await expect(page.locator('.gallery-view .gallery-spine-still')).toHaveAttribute('src', /\/api\/gallery\/Starfall_Inn\/rig-cover\?key=sp%2Fa$/);
    const note = page.locator('.gallery-view .gallery-view-note');
    await expect(note).toContainText('В игре нет проигрывателя Spine, анимация не играет');
    // Владельцу — к своим проигрывателям (Настройки → «Разбор» → «Spine и Live2D»)
    await expect(note.getByRole('button', { name: 'Загрузить свой' })).toBeVisible();
    await expect(page.locator('iframe.rig-frame')).toHaveCount(0);
    // Листать можно как прежде
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.gallery-counter')).toContainText('2 из 2');
  });

  // Врезка в сцене: слой встаёт с репликой, выключение убирает его; ни одна реплика не ждёт по шесть секунд
  const spined = () => ({ files: ['pic0.png', 'pic1.png'], screen: { w: 816, h: 624 }, spines: [SET], steps: [
    { k: 'pic', i: 0, box: [0, 0, 816, 624] }, { k: 'spine', id: 'p64', s: 0, a: ['go'], loop: true, t: 1, skin: ['red', 'hat'], at: [400, 300, 1, 1] }, { k: 'say', who: '', text: 'One' },
    { k: 'spine', id: 'p64', s: 0, a: ['idle'], loop: true, t: 2, q: true }, { k: 'say', who: '', text: 'Two' }, { k: 'spine', id: 'p64', off: true }, { k: 'say', who: '', text: 'Three' }] });

  test('сцена: врезка играет в рамке рантаймом игры — анимация, скин, очередь, по месту картинки; выключение убирает слой', async ({ page }) => {
    await fakeRuntime(page);
    await mockScene(page, { scene: spined });
    await openScene(page);
    const t0 = Date.now();
    await expect(page.locator('.scene-text')).toContainText('One');
    const f = await frameIn(page, '.scene-stage .scene-spine');
    await expect.poll(async () => (await playing(f))?.[0]?.anim).toBe('go');
    const one = (await playing(f))[0];
    expect(one.skin).toBe('red+hat');
    // По месту картинки: точка (400, 300) экрана игры 816×624, вписанного в сцену, — у середины сцены
    const box = await page.locator('.scene-stage .scene-spine').boundingBox();
    const k = Math.min(box.width / 816, box.height / 624);
    expect(Math.abs(one.x - ((box.width - 816 * k) / 2 + 400 * k))).toBeLessThan(2);
    expect(Math.abs(one.y - ((box.height - 624 * k) / 2 + 300 * k))).toBeLessThan(2);
    await page.keyboard.press('Space');
    await expect(page.locator('.scene-text')).toContainText('Two');
    // Очередь (q): текущий круг доигрывает, idle — следом
    await expect.poll(async () => (await playing(f))?.[0]?.queue).toEqual(['idle']);
    await page.keyboard.press('Space');
    await expect(page.locator('.scene-text')).toContainText('Three');
    await expect.poll(async () => (await playing(f))?.length).toBe(0);
    expect(Date.now() - t0, 'ни одна реплика не ждала по шесть секунд').toBeLessThan(9000);
  });

  test('сцена: набор не открылся (404) — реплики идут до конца без ожидания, слоя нет, рамка жива', async ({ page }) => {
    await fakeRuntime(page, ['sp/a.json']);
    await mockScene(page, { scene: spined });
    await openScene(page);
    const t0 = Date.now();
    for (const text of ['One', 'Two', 'Three']) {
      await expect(page.locator('.scene-text')).toContainText(text, { timeout: 4000 });
      await page.keyboard.press('Space');
    }
    await expect(page.locator('.scene-end')).toBeVisible({ timeout: 4000 });
    expect(Date.now() - t0).toBeLessThan(9000);
    const f = await frameIn(page, '.scene-stage .scene-spine');
    expect(await playing(f)).toEqual([]);
  });
});
