import { test, expect, openLibrary, openGame } from '../fixtures.js';
import { mockScene, openScene } from '../scene.js';
import { FAKE_PIXI, FAKE_CORE, FAKE_L2D, MODEL } from '../live2dFake.js';

// Модели Live2D играет проигрыватель самой игры в рамке на адресе игр (frontend rigFrame.js, api/src/rig/live2d.js): ни ядро Cubism, ни
// рисовальщик из папки игры не исполняются на адресе библиотеки. В тестах проигрыватель поддельный, наш (live2dFake.js), а страница
// рамки, её скрипты, адрес и ключ сервера игр, мост и запасной проигрыватель — настоящие. В демо-игре проигрывателя нет: настоящий
// ответ rig-frame — runtime: null
const L2D = { model: 'm/m.model3.json', moc: 5, core: 'js/core.js', coreMoc: 5, motions: [['go', 'Idle', 0], ['walk', 'Idle', 1]], exps: ['smile'] };
const RUNTIME = { driver: 'pld', scripts: ['js/libs/fake-pixi.js', 'js/libs/fake-core.js', 'js/libs/fake-l2d.js'], pixi: '0.0.0', lib: '0.3.0', moc: 5 };
const SHA = 'a'.repeat(64);
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

// Проигрыватель — подставной: в ответ rig-frame (остальное в нём настоящее) и файлы «игры» на сервере игр. missing — файлы, которых
// «нет» (404); spare — свой проигрыватель владельца (файл по хешу с /rig/lib); asked — какие адреса рамка просила
async function fakeRuntime(page, { missing = [], runtime = RUNTIME, spare = null } = {}) {
  const asked = [];
  await page.route(/\/api\/gallery\/Starfall_Inn\/rig-frame\?kind=live2d$/, async (route) => {
    const real = await (await route.fetch()).json();
    expect(real.runtime, 'в демо-игре проигрывателя Live2D нет').toBe(null);
    expect(real.lib).toMatch(/^\/rig\/lib\/[0-9a-f]{32}\/Starfall_Inn\/$/);
    await route.fulfill({ json: { ...real, runtime, spare } });
  });
  const files = {
    'js/libs/fake-pixi.js': [FAKE_PIXI, 'text/javascript'], 'js/libs/fake-core.js': [FAKE_CORE, 'text/javascript'], 'js/libs/fake-l2d.js': [FAKE_L2D, 'text/javascript'],
    'm/m.model3.json': [MODEL, 'application/json'], 'm/m.2048/texture_00.png': [PNG, 'image/png'],
  };
  await page.route(/:3001\/(g|rig\/lib|rig\/tex)\/[0-9a-f]{32}\/Starfall_Inn\/(www\/)?/, (route) => {
    const url = new URL(route.request().url());
    asked.push(url.pathname + url.search);
    if (url.pathname.startsWith('/rig/lib/')) return route.fulfill({ body: url.pathname.endsWith(`${SHA}.js`) ? FAKE_L2D : '', status: url.pathname.endsWith(`${SHA}.js`) ? 200 : 404, contentType: 'text/javascript' });
    const rel = decodeURIComponent(/\/Starfall_Inn\/(?:www\/)?(.+)$/.exec(url.pathname)[1]);
    if (missing.includes(rel) || !files[rel]) return route.fulfill({ status: 404, body: '' });
    const [body, contentType] = files[rel];
    return route.fulfill({ body, contentType });
  });
  return asked;
}

const index = (albums) => ({ json: { state: 'ready', v: 4, screen: { w: 816, h: 624 }, counts: { animation: albums.length }, albums } });
const l2dAlbum = (key, extra = {}) => ({ key, kind: 'animation', w: 0, h: 0, live2d: L2D, files: ['m/m.model3.json#go', 'm/m.model3.json#walk'], cover: 'm/m.2048/texture_00.png', ...extra });

async function openGallery(page) {
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await page.locator('.act-gallery').click();
}
const frameIn = async (page, sel) => {
  await expect(page.locator(`${sel} iframe.rig-frame`)).toHaveCount(1);
  return (await page.locator(`${sel} iframe.rig-frame`).elementHandle()).contentFrame();
};
const playing = (f) => f.evaluate(() => (window.__rig && window.__rig.state ? window.__rig.state() : null)).catch(() => null);

test.describe('проигрыватель Live2D из игры', () => {
  test('просмотр модели: рамка на адресе игр, проигрыватель и ядро игры; стрелка, повтор и выражение — в той же рамке; закрыли — рамки нет', async ({ page }) => {
    const asked = await fakeRuntime(page);
    await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill(index([l2dAlbum('m/m', { rigCover: true })])));
    await page.route(/\/api\/gallery\/Starfall_Inn\/rig-cover\?/, (route) => route.fulfill({ contentType: 'image/jpeg', body: JPEG }));
    const library = [];
    page.on('request', (r) => { if (/live2dcubismcore|fake-core|fake-l2d|\/live2d\?/.test(r.url()) && !/:3001\//.test(r.url())) library.push(r.url()); });
    await openGallery(page);
    await page.locator('.gallery-tile.animation').first().click();
    const f = await frameIn(page, '.gallery-spine');
    expect(new URL(f.url()).port, 'рамка — на сервере игр, не на адресе библиотеки').toBe('3001');
    expect(new URL(f.url()).pathname).toBe('/rig/live2d.html');
    await expect.poll(async () => (await playing(f))?.[0]?.motion).toBe('go');
    const one = (await playing(f))[0];
    expect([one.loop, one.anchor]).toEqual([true, 0.5]);
    // Скрипты — по порядку из папки игры, с её ключом; без ядра сборка бы не встала (fake-l2d проверяет)
    expect(asked.filter((u) => /fake-/.test(u)).map((u) => u.replace(/^.*\//, ''))).toEqual(['fake-pixi.js', 'fake-core.js', 'fake-l2d.js']);
    expect(library, 'ни ядро, ни проигрыватель игры на адресе библиотеки не грузились').toEqual([]);
    expect(await page.locator('.gallery-spine iframe').evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await playing(f))?.[0]?.motion).toBe('walk');
    expect(await f.evaluate(() => window.__rig.apps), 'смена движения — без новой сцены WebGL').toBe(1);
    // Повтор выключили — движение доигрывает один раз
    // «Повтор» — в полосе просмотра или, если не влез, в меню «Ещё»
    const loopBtn = page.locator('.gallery-view .gallery-bar button', { hasText: 'Повтор' });
    if (await loopBtn.count()) await loopBtn.first().click();
    else {
      await page.locator('.gallery-view .viewer-more-btn').click();
      await page.locator('.gallery-view .viewer-more [role="menu"] .modal-more-item', { hasText: 'Повтор' }).click();
      await page.keyboard.press('Escape');
    }
    await expect.poll(async () => (await playing(f))?.[0]?.motion).toBe('');
    // Выражение по номеру: после запуска движения оно ставится заново
    await page.locator('.gallery-view button[aria-label="Выражение"]').click();
    await page.getByText('smile', { exact: true }).click();
    await expect.poll(async () => (await playing(f))?.[0]?.exp).toBe(0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery-view')).toHaveCount(0);
    await expect(page.locator('iframe.rig-frame'), 'рамку убрали целиком — с ней ушёл и контекст WebGL').toHaveCount(0);
  });

  test('плитка без обложки: кадр снимает скрытая рамка с проигрывателем игры, он уходит на сервер JPEG-ом и встаёт в плитку', async ({ page }) => {
    await fakeRuntime(page);
    const puts = [];
    await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill(index([l2dAlbum('m/b')])));
    await page.route(/\/api\/gallery\/Starfall_Inn\/rig-cover\?/, (route) => {
      if (route.request().method() !== 'PUT') return route.fulfill({ status: 404, body: '' });
      puts.push({ type: route.request().headers()['content-type'], head: [...route.request().postDataBuffer().subarray(0, 3)] });
      return route.fulfill({ status: 204, body: '' });
    });
    await openGallery(page);
    await expect(page.locator('.gallery-tile.animation').first().locator('img')).toHaveAttribute('src', /^data:image\/jpeg;base64,/, { timeout: 20_000 });
    expect(puts).toEqual([{ type: 'image/jpeg', head: [0xff, 0xd8, 0xff] }]);
    await expect(page.locator('iframe.rig-frame'), 'скрытая рамка убрана после снимка').toHaveCount(0);
  });

  test('в игре нет проигрывателя Live2D: кадр, снятый раньше, строка почему и владельцу «Загрузить свой» — Настройки на «Spine и Live2D» поверх галереи', async ({ page }) => {
    await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill(index([l2dAlbum('m/a', { rigCover: true })])));
    await page.route(/\/api\/gallery\/Starfall_Inn\/rig-cover\?/, (route) => route.fulfill({ contentType: 'image/jpeg', body: JPEG }));
    await openGallery(page);
    await page.locator('.gallery-tile.animation').first().click();
    await expect(page.locator('.gallery-view .gallery-spine-still')).toHaveAttribute('src', /\/api\/gallery\/Starfall_Inn\/rig-cover\?key=m%2Fa$/);
    const note = page.locator('.gallery-view .gallery-view-note');
    await expect(note).toContainText('В игре нет проигрывателя Live2D, модель не играет');
    await expect(page.locator('iframe.rig-frame')).toHaveCount(0);
    await note.getByRole('button', { name: 'Загрузить свой' }).click();
    const part = page.locator('.settings-overlay.above .set-part[data-part="rigs"]');
    await expect(part).toHaveText('Spine и Live2D');
    await expect(page.locator('.settings-overlay .rig-libs button', { hasText: 'Загрузить .js' })).toBeVisible();
    // Окно поверх просмотра; закрыли — просмотр на месте
    await page.keyboard.press('Escape');
    await expect(page.locator('.settings-overlay')).toHaveCount(0);
    await expect(page.locator('.gallery-view')).toHaveCount(1);
  });

  test('проигрыватель игры не встал (ядро 404) — рамка открывается заново со своим, загруженным владельцем, и играет', async ({ page }) => {
    const spare = { driver: 'pld', scripts: ['js/libs/fake-pixi.js', 'js/libs/fake-core-ok.js', { lib: SHA }], pixi: '0.0.0', lib: '0.3.0', moc: 5, spare: true };
    const asked = await fakeRuntime(page, { missing: ['js/libs/fake-core.js'], spare });
    await page.route(/:3001\/g\/[0-9a-f]{32}\/Starfall_Inn\/www\/js\/libs\/fake-core-ok\.js$/, (route) => route.fulfill({ body: FAKE_CORE, contentType: 'text/javascript' }));
    await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill(index([l2dAlbum('m/m', { rigCover: true })])));
    await page.route(/\/api\/gallery\/Starfall_Inn\/rig-cover\?/, (route) => route.fulfill({ contentType: 'image/jpeg', body: JPEG }));
    await openGallery(page);
    await page.locator('.gallery-tile.animation').first().click();
    await expect.poll(() => asked.some((u) => u.startsWith('/rig/lib/') && u.endsWith(`/${SHA}.js`)), { timeout: 15_000 }).toBe(true);
    const f = await frameIn(page, '.gallery-spine');
    await expect.poll(async () => (await playing(f))?.[0]?.motion).toBe('go');
    await expect(page.locator('.gallery-view .gallery-view-note')).toHaveCount(0);
  });

  // Модель в сцене: место по картинке (c — at задаёт центр), выражение по имени, очередь (q) доигрывает круг, выключение убирает слой
  const l2ded = () => ({ files: ['pic0.png', 'pic1.png'], screen: { w: 816, h: 624 }, l2ds: [L2D], steps: [
    { k: 'pic', i: 0, box: [0, 0, 816, 624] }, { k: 'l2d', id: 'i:x', s: 0, a: ['go'], loop: true, t: 1, at: [400, 300, 0.2, 0.2], c: 1, e: 'smile' }, { k: 'say', who: '', text: 'One' },
    { k: 'l2d', id: 'i:x', s: 0, a: ['walk'], loop: true, t: 2, q: true, at: [400, 300, 0.2, 0.2], c: 1, e: 'smile' }, { k: 'say', who: '', text: 'Two' },
    { k: 'l2d', id: 'i:x', off: true }, { k: 'say', who: '', text: 'Three' }] });

  test('сцена: модель играет в рамке проигрывателем игры — движение, выражение, по месту картинки; очередь; выключение убирает слой', async ({ page }) => {
    await fakeRuntime(page);
    await mockScene(page, { scene: l2ded });
    await openScene(page);
    const t0 = Date.now();
    await expect(page.locator('.scene-text')).toContainText('One');
    const f = await frameIn(page, '.scene-stage .scene-spine');
    await expect.poll(async () => (await playing(f))?.[0]?.motion).toBe('go');
    const one = (await playing(f))[0];
    expect([one.exp, one.anchor, one.loop]).toEqual([0, 0.5, true]);
    // По месту картинки: точка (400, 300) экрана игры 816×624, вписанного в сцену, — центр модели
    const box = await page.locator('.scene-stage .scene-spine').boundingBox();
    const k = Math.min(box.width / 816, box.height / 624);
    expect(Math.abs(one.x - ((box.width - 816 * k) / 2 + 400 * k))).toBeLessThan(2);
    expect(Math.abs(one.y - ((box.height - 624 * k) / 2 + 300 * k))).toBeLessThan(2);
    expect(Math.abs(one.k - 0.2 * k)).toBeLessThan(0.01);
    await page.keyboard.press('Space');
    await expect(page.locator('.scene-text')).toContainText('Two');
    // Очередь: go доигрывает круг без повтора, walk — следом, с повтором
    await expect.poll(async () => (await playing(f))?.[0]?.motion, { timeout: 10_000 }).toBe('walk');
    expect((await playing(f))[0].loop).toBe(true);
    await page.keyboard.press('Space');
    await expect(page.locator('.scene-text')).toContainText('Three');
    await expect.poll(async () => (await playing(f))?.length).toBe(0);
    expect(Date.now() - t0, 'ни одна реплика не ждала по шесть секунд').toBeLessThan(12_000);
  });

  test('Настройки: свой проигрыватель — загрузка, вид по тексту, отказ чужому файлу, удаление', async ({ page }) => {
    await openLibrary(page);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('rpg-settings', { detail: 'rigs' })));
    const sec = page.locator('.settings-overlay .rig-libs');
    await expect(sec).toBeVisible();
    const input = sec.locator('input[type="file"]');
    await input.setInputFiles({ name: 'evil.js', mimeType: 'text/javascript', buffer: Buffer.from('alert(1)') });
    await expect(sec.locator('.auth-error')).toHaveText('Это не PixiJS, не pixi-spine, не ядро Live2D и не Live2D для PIXI');
    // Свой проигрыватель — текст с приметами сборки pixi-live2d-display 0.3 (поддельный проигрыватель с номером версии)
    await input.setInputFiles({ name: 'cubism4ForMZ.js', mimeType: 'text/javascript', buffer: Buffer.from(`var VERSION = "0.3.0";\n${FAKE_L2D}`) });
    const row = sec.locator('.rig-lib');
    await expect(row).toHaveCount(1);
    await expect(row.locator('.rig-lib-kind')).toHaveText('Live2D для PIXI 0.3.0');
    await expect(row.locator('.rig-lib-name')).toHaveText('cubism4ForMZ.js');
    await expect(row.locator('.rig-lib-fits')).toHaveText('Для PIXI 5');
    await expect(row.locator('.rig-lib-sha code')).toHaveText(/^[0-9a-f]{12}$/);
    await row.locator('.rig-lib-del').click();
    await page.locator('.confirm-overlay button', { hasText: 'Удалить' }).last().click();
    await expect(row).toHaveCount(0);
  });
});
