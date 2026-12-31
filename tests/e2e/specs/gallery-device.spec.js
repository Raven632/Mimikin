import zlib from 'node:zlib';
import { test, expect, openGame, menu, openSettingsTab } from '../fixtures.js';
import { storeOf } from '../galleryStore.js';
import { pressRow } from '../scene.js';

// Режим «это устройство» (galleryDevice.js, galleryWork/): браузер сам берёт файлы игры как на диске (/raw, под шифром RPG Maker MV),
// расшифровывает их ключом из оглавления, склеивает кадры по рецептам сервера (/frames) и играет анимацию на холсте. Второй раз
// файлы берутся из хранилища браузера (IndexedDB), а не с сервера. В режиме «сервер» — как раньше, готовые картинки /image.
// Игра синтетическая: оглавление, файлы и рецепты подменены у «Starfall Inn» (как в galleryMock.js), картинки — маленькие PNG

const ID = 'Starfall_Inn';
const KEY = '0123456789abcdef0123456789abcdef';
const BUILT = 1765000000000;

// PNG w×h одного цвета [r, g, b]
function png(w, h, [r, g, b]) {
  const row = Buffer.alloc(w * 4 + 1);
  for (let x = 0; x < w; x++) row.set([r, g, b, 255], 1 + x * 4);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  const chunk = (type, data) => {
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(td.length + 8);
    out.writeUInt32BE(data.length, 0);
    td.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(td), td.length + 4);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// Как RPG Maker MV: заголовок 16 байт, первые 16 байт картинки сложены с ключом
function rpgm(buf) {
  const out = Buffer.from(buf);
  const k = Buffer.from(KEY, 'hex');
  for (let i = 0; i < 16; i++) out[i] ^= k[i];
  return Buffer.concat([Buffer.from('5250474d560000000003010000000000', 'hex'), out]);
}

const RED = [220, 40, 40];
const GREEN = [40, 200, 60];
const BLUE = [40, 60, 220];
const RAW = {
  'img/pictures/base.rpgmvp': rpgm(png(64, 48, RED)),
  'img/pictures/fig.rpgmvp': rpgm(png(16, 16, GREEN)),
  'img/pictures/mark.rpgmvp': rpgm(png(8, 8, BLUE)),
};
const layer = (rel, extra = {}) => ({ rel, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255, ...extra });
// CG: красная основа и зелёная фигура по центру. Анимация: та же основа и синяя метка, в кадре k — левым краем на x = 8 + 24k
const CG = '@cg/00000000000000000c01';
const ANIM = [0, 1, 2].map((k) => `@cg/000000000000000000a${k}`);
const RECIPES = {
  [CG]: { w: 64, h: 48, screen: { w: 64, h: 48 }, crop: null, layers: [layer('img/pictures/base.rpgmvp'), layer('img/pictures/fig.rpgmvp', { x: 32, y: 24, o: 1 })] },
  ...Object.fromEntries(ANIM.map((rel, k) => [rel, { w: 64, h: 48, screen: { w: 64, h: 48 }, crop: null, layers: [layer('img/pictures/base.rpgmvp'), layer('img/pictures/mark.rpgmvp', { x: 8 + 24 * k, y: 20 })] }])),
};
const INDEX = {
  state: 'ready', v: 42, builtAt: BUILT, crypt: KEY, screen: { w: 64, h: 48 }, counts: { cg: 1, animation: 1 },
  albums: [
    { key: 'events/device-cg', kind: 'cg', w: 64, h: 48, files: [CG], cover: CG },
    { key: 'events/device-anim', kind: 'cg', anim: true, fps: 4, delays: [300, 300, 300], w: 64, h: 48, files: ANIM },
  ],
};
// Картинка сервера (режим «сервер»): серая, чтобы её не спутать со склейкой
const SERVER = png(64, 48, [128, 128, 128]);

// Подмена маршрутов игры; mode — выбор устройства. Ответ — счётчики запросов (их обнуляют между заходами) и index: оглавление,
// которое отдаёт «сервер» (его подменяют между заходами — пересборка)
async function mockGame(page, mode) {
  await page.addInitScript((m) => { try { localStorage.setItem('rpg_gallery_work', m); } catch { /* без хранилища */ } }, mode);
  const n = { raw: 0, frames: 0, ready: 0, thumb: 0, image: 0, index: INDEX };
  const ctx = page.context();
  const f = (route) => new URL(route.request().url()).searchParams.get('f');
  await ctx.route(new RegExp(`/api/gallery/${ID}$`), (route) => route.fulfill({ json: n.index }));
  // Запросы рабочего потока (worker.js) — на уровне окружения: так их видно наверняка
  await ctx.route(new RegExp(`/api/gallery/${ID}/raw\\?`), (route) => {
    n.raw++;
    const body = RAW[f(route)];
    return body ? route.fulfill({ body, contentType: 'application/octet-stream' }) : route.fulfill({ status: 404, body: '' });
  });
  await ctx.route(new RegExp(`/api/gallery/${ID}/frames$`), (route) => {
    n.frames++;
    const files = route.request().postDataJSON()?.files || [];
    return route.fulfill({ json: { frames: Object.fromEntries(files.map((x) => [x, RECIPES[x] || null])) } });
  });
  await ctx.route(new RegExp(`/api/gallery/${ID}/thumb\\?`), (route) => {
    // Готовой миниатюры у «сервера» нет никогда: плитку в режиме устройства собирает браузер
    if (new URL(route.request().url()).searchParams.get('ready') === '1') { n.ready++; return route.fulfill({ status: 204, body: '' }); }
    n.thumb++;
    return route.fulfill({ body: SERVER, contentType: 'image/png' });
  });
  await ctx.route(new RegExp(`/api/gallery/${ID}/image\\?`), (route) => { n.image++; return route.fulfill({ body: SERVER, contentType: 'image/png' }); });
  return n;
}
const zero = (n) => { for (const k of Object.keys(n)) if (typeof n[k] === 'number') n[k] = 0; };

// Окно игры → «Галерея». Не через openLibrary: после перезагрузки страница открывается на прежней вкладке, а не на главной
async function openGallery(page) {
  await page.goto('/');
  await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
  await expect(page.locator('.library > .game-card').first()).toBeVisible();
  await openGame(page, 'Starfall Inn');
  await page.locator('.act-gallery').click();
  await expect(page.locator('.gallery-tile').first()).toBeVisible({ timeout: 20_000 });
}
// Вкладка галереи (CG, «Анимации»): выбранную окно помнит до следующего открытия
const tab = (page, name) => page.locator('.gallery-tabs [role="tab"]', { hasText: name }).click();

// Цвет точек картинки просмотра (blob: того же источника — читается)
const pixelsOf = (img, pts) => img.evaluate(async (el, list) => {
  await el.decode?.().catch(() => {});
  const c = document.createElement('canvas');
  c.width = el.naturalWidth;
  c.height = el.naturalHeight;
  const g = c.getContext('2d');
  g.drawImage(el, 0, 0);
  return { w: el.naturalWidth, h: el.naturalHeight, px: list.map(([x, y]) => [...g.getImageData(x, y, 1, 1).data].slice(0, 3)) };
}, pts);
const near = (got, want) => got.every((v, i) => Math.abs(v - want[i]) <= 8);

// Холст плеера: какой кадр на нём (по синей метке) — каждую отрисовку браузера, ms миллисекунд. Ответ — смены кадра [{ t, k }]
const sampleCanvas = (page, ms) => page.evaluate(async (dur) => {
  const c = document.querySelector('.gallery-view canvas.gallery-canvas');
  const g = c.getContext('2d');
  const out = [];
  const t0 = performance.now();
  while (performance.now() - t0 < dur) {
    if (c.width > 0) {
      const k = [12, 36, 60].findIndex((x) => { const d = g.getImageData(x, 24, 1, 1).data; return d[2] > 150 && d[0] < 100; });
      if (!out.length || out[out.length - 1].k !== k) out.push({ t: performance.now() - t0, k, w: c.width });
    }
    await new Promise((r) => requestAnimationFrame(r));
  }
  return out;
}, ms);

// Кадры идут по кругу 0 → 1 → 2 → 0 с задержкой альбома (300 мс)
function expectPlaying(seen) {
  const real = seen.filter((x) => x.k >= 0);
  expect(new Set(real.map((x) => x.k)).size, JSON.stringify(seen)).toBe(3);
  expect(real.every((x) => x.w === 64)).toBe(true);
  for (let i = 1; i < real.length; i++) expect(real[i].k, JSON.stringify(real)).toBe((real[i - 1].k + 1) % 3);
  const gaps = real.slice(2).map((x, i) => x.t - real[i + 1].t).sort((a, b) => a - b);
  const mid = gaps[Math.floor(gaps.length / 2)];
  expect(mid, JSON.stringify(gaps)).toBeGreaterThan(200);
  expect(mid, JSON.stringify(gaps)).toBeLessThan(450);
}

test.describe('галерея: картинки на устройстве', () => {
  test('склейка CG и анимация на холсте готовит браузер; второй заход — из хранилища, без файлов с сервера', async ({ page }) => {
    test.setTimeout(90_000);
    const n = await mockGame(page, 'device');
    // Ошибка страницы (упал React) — сразу видно в отчёте, а не таймаутом на следующем шаге
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openGallery(page);
    // Плитка: у сервера миниатюры нет (204) — её собрало устройство
    await expect(page.locator('.gallery-tile img').first()).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    expect(n.ready).toBeGreaterThan(0);

    await tab(page, /^CG/);
    await page.locator('.gallery-tile').first().click();
    const img = page.locator('.gallery-view > img:not(.gallery-layer)');
    await expect(img).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    const cg = await pixelsOf(img, [[4, 4], [32, 24], [60, 44]]);
    expect([cg.w, cg.h]).toEqual([64, 48]);
    expect(near(cg.px[0], RED) && near(cg.px[1], GREEN) && near(cg.px[2], RED), JSON.stringify(cg.px)).toBe(true);
    expect(n.raw).toBeGreaterThan(0);
    expect(n.frames).toBeGreaterThan(0);
    expect(n.image).toBe(0);

    // Анимация: холст вместо картинки, кадры идут в темпе альбома
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery-view')).toHaveCount(0);
    expect(errors).toEqual([]);
    await tab(page, 'Анимации');
    await page.locator('.gallery-tile').first().click();
    await expect(page.locator('.gallery-view canvas.gallery-canvas')).toBeVisible();
    await expect(page.locator('.gallery-view > img:not(.gallery-layer)')).toHaveCount(0);
    expectPlaying(await sampleCanvas(page, 3000));
    expect(n.image).toBe(0);

    // Второй заход (новая страница): файлы игры — из IndexedDB, ни одного /raw
    zero(n);
    await page.reload();
    await openGallery(page);
    await tab(page, /^CG/);
    await page.locator('.gallery-tile').first().click();
    await expect(img).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    const again = await pixelsOf(img, [[4, 4], [32, 24]]);
    expect(near(again.px[0], RED) && near(again.px[1], GREEN), JSON.stringify(again.px)).toBe(true);
    await page.keyboard.press('Escape');
    await tab(page, 'Анимации');
    await page.locator('.gallery-tile').first().click();
    expectPlaying(await sampleCanvas(page, 2500));
    expect(n.raw).toBe(0);
    expect(n.image).toBe(0);

    // Пересборка без смены файлов: builtAt новый, версия файлов прежняя (wv «<файлы>~<склейки>»). Файлы — по-прежнему из хранилища,
    // склейки — заново по рецептам из лежащих слоёв
    zero(n);
    n.index = { ...INDEX, builtAt: BUILT + 1000, wv: `${BUILT}~d2` };
    await page.reload();
    await openGallery(page);
    await tab(page, /^CG/);
    await page.locator('.gallery-tile').first().click();
    await expect(img).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    const rebuilt = await pixelsOf(img, [[4, 4], [32, 24]]);
    expect(near(rebuilt.px[0], RED) && near(rebuilt.px[1], GREEN), JSON.stringify(rebuilt.px)).toBe(true);
    await page.keyboard.press('Escape');
    await tab(page, 'Анимации');
    await page.locator('.gallery-tile').first().click();
    expectPlaying(await sampleCanvas(page, 2500));
    expect(n.raw).toBe(0);
    expect(n.frames).toBeGreaterThan(0);
    expect(n.image).toBe(0);
    expect(errors).toEqual([]);
  });

  // Настройки → «Сохранено на устройстве» (SettingsModal DeviceStore, galleryWork clearStored): рабочий поток уже открыл хранилище —
  // очистка идёт через него, и галерея той же страницы работает дальше; после перезагрузки файлы снова идут с сервера
  test('анимация на холсте: сеть пропала до первого кадра — надпись; «Ещё раз», когда сеть есть, — снова на холсте, а не с сервера', async ({ page }) => {
    test.setTimeout(60_000);
    const n = await mockGame(page, 'device');
    let down = false;
    await page.context().route(new RegExp(`/api/gallery/${ID}/(raw|image|frames)`), (route) => (down ? route.fulfill({ status: 503, body: '' }) : route.fallback()));
    await openGallery(page);
    await tab(page, 'Анимации');
    await expect(page.locator('.gallery-tile')).toHaveCount(1);
    down = true;
    await page.locator('.gallery-tile').first().click();
    const note = page.locator('.gallery-view-note');
    await expect(note).toContainText('Кадр не загрузился', { timeout: 30_000 });
    down = false;
    await note.getByRole('button', { name: 'Ещё раз' }).click();
    await expect(page.locator('.gallery-view canvas.gallery-canvas')).toBeVisible();
    expectPlaying(await sampleCanvas(page, 3000));
    await expect(note).toHaveCount(0);
    expect(n.image).toBe(0);
  });

  test('«Очистить» в Настройках: число — то, что положила галерея; хранилище пусто, выбор устройства остался; файлы снова с сервера', async ({ page }) => {
    test.setTimeout(90_000);
    const n = await mockGame(page, 'device');
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openGallery(page);
    await tab(page, /^CG/);
    await page.locator('.gallery-tile').first().click();
    const img = page.locator('.gallery-view > img:not(.gallery-layer)');
    await expect(img).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    // Запись в базу идёт очередью после показа
    await expect.poll(async () => (await storeOf(page)).files, { timeout: 10_000 }).toBeGreaterThan(0);
    const before = await storeOf(page);
    expect(before.bytes).toBeGreaterThan(0);
    // Просмотр, галерея и окно игры закрыты; рабочий поток с хранилищем ещё на странице
    await expect(async () => {
      await page.keyboard.press('Escape');
      await expect(page.locator('.modal-overlay, .gallery-view')).toHaveCount(0, { timeout: 1000 });
    }).toPass({ timeout: 10_000 });

    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Вид и игра');
    const row = page.locator('[data-section="device-store"]');
    // Тестовые картинки крошечные: меньше 0,1 МБ показывается как 0,1, не 0
    await expect(row.locator('.set-stored-n')).toHaveText(/МБ$/);
    const shown = (await row.locator('.set-stored-n').textContent()).trim();
    expect(shown).toMatch(/^\d+(,\d)? МБ$/);
    expect(shown).not.toBe('0 МБ');
    await row.getByRole('button', { name: 'Очистить' }).click();
    await expect(row.locator('.set-stored')).toHaveText('Сохранено на устройстве: 0 МБ');
    await expect(row.getByRole('status')).toHaveText(`Освобождено ${shown}`);
    expect(await storeOf(page)).toEqual({ files: 0, meta: 0, bytes: 0 });
    expect(await page.evaluate(() => localStorage.getItem('rpg_gallery_work'))).toBe('device');
    await expect(async () => {
      await page.keyboard.press('Escape');
      await expect(page.locator('.settings-content')).toHaveCount(0, { timeout: 1000 });
    }).toPass({ timeout: 8000 });

    // Та же страница: в хранилище пусто, готовые картинки окно отпустило, когда закрылось, — файлы игры снова с сервера, CG та же
    zero(n);
    await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
    await expect(page.locator('.library > .game-card').first()).toBeVisible();
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await expect(page.locator('.gallery-tile').first()).toBeVisible({ timeout: 20_000 });
    await tab(page, /^CG/);
    await page.locator('.gallery-tile').first().click();
    await expect(img).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    const same = await pixelsOf(img, [[4, 4], [32, 24]]);
    expect(near(same.px[0], RED) && near(same.px[1], GREEN), JSON.stringify(same.px)).toBe(true);
    expect(n.raw).toBeGreaterThan(0);

    // Новая страница: картинка та же, и она снова в хранилище
    zero(n);
    await page.reload();
    await openGallery(page);
    await tab(page, /^CG/);
    await page.locator('.gallery-tile').first().click();
    await expect(img).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    const again = await pixelsOf(img, [[4, 4], [32, 24]]);
    expect(near(again.px[0], RED) && near(again.px[1], GREEN), JSON.stringify(again.px)).toBe(true);
    expect(n.image).toBe(0);
    await expect.poll(async () => (await storeOf(page)).files, { timeout: 10_000 }).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  test('режим «сервер»: просмотр берёт готовую картинку /image и файлов игры не просит', async ({ page }) => {
    const n = await mockGame(page, 'server');
    await openGallery(page);
    await page.locator('.gallery-tile').first().click();
    await expect(page.locator('.gallery-view > img:not(.gallery-layer)')).toHaveAttribute('src', /\/image\?f=%40cg%2F/);
    await expect.poll(() => n.image).toBeGreaterThan(0);
    expect(n.raw + n.frames + n.ready).toBe(0);
  });
});

test('сцена в режиме устройства: убранная анимация замирает на холсте и темнеет, следующая картинка — светлая; движение — на картинках устройства', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const n = await mockGame(page, 'device');
  n.index = { ...INDEX, albums: [{ ...INDEX.albums[0], script: true }] };
  const say = (text) => ({ k: 'say', who: '', text });
  const files = [CG, ...ANIM];
  const steps = [{ k: 'pic', i: 0 }, say('Line 1'), { k: 'pic', i: 1 }, { k: 'anim', f: [1, 2, 3], d: [6, 6, 6], loop: true }, say('Line 2'), { k: 'gone' }, say('Line 3'),
    { k: 'pic', i: 0, mv: { d: 3600 } }, say('Line 4'), { k: 'pic', i: 1, mv: { d: 3600, at: [0.5, 0, 1, 1], o: 0 } }, say('Line 5')];
  await page.context().route(new RegExp(`/api/gallery/${ID}/scene\\?`), (route) => route.fulfill({ json: { files, steps, screen: { w: 64, h: 48 } } }));
  await page.context().route(new RegExp(`/api/gallery/${ID}/cast`), (route) => route.fulfill({ json: {} }));
  await openGallery(page);
  await page.locator('.gallery-tile').first().click();
  await page.locator('.gallery-play', { hasText: /^\s*(Смотреть сцену|Сцена)\s*$/ }).click();
  const text = page.locator('.scene-text');
  const go = async (key, want) => { await page.keyboard.press(key); await expect(text).toHaveText(want); };
  const dim = () => page.locator('.scene-gone').evaluate((el) => +getComputedStyle(el).opacity);
  await expect(text).toHaveText('Line 1');
  await pressRow(page, 'Текст сразу');
  await go('ArrowRight', 'Line 2');
  const cv = page.locator('.scene-canvas');
  await expect(cv).toHaveAttribute('data-on', '');
  await go('ArrowRight', 'Line 3');
  await expect.poll(dim).toBe(0.5);
  await expect(cv).toHaveAttribute('data-on', '');
  const shot = () => cv.evaluate((c) => [c.width, c.toDataURL()].join());
  const a = await shot();
  expect(a.startsWith('64,')).toBe(true);
  await page.evaluate(() => new Promise((done) => { let k = 0; const f = () => (++k > 40 ? done() : requestAnimationFrame(f)); f(); }));
  expect(await shot()).toBe(a);
  await go('ArrowRight', 'Line 4');
  await expect.poll(dim).toBe(0);
  await expect(cv).not.toHaveAttribute('data-on', '');
  await expect(page.locator('.scene-move')).toHaveCount(0);
  await go('ArrowRight', 'Line 5');
  await expect(page.locator('.scene-ride')).toHaveAttribute('src', /^blob:/);
  await expect(page.locator('.scene-move > .scene-pic')).toHaveAttribute('src', /^blob:/);
  await go('ArrowLeft', 'Line 4');
  await go('ArrowLeft', 'Line 3');
  await expect.poll(dim).toBe(0.5);
  await expect(page.locator('.scene-stage > .scene-pic:not(.scene-anim)')).toHaveAttribute('src', /^blob:/);
  expect(n.image).toBe(0);
});

test('«Внешность» в режиме устройства: сменили вид — обложка с сервера, а кадр этого вида в сцене склеивает браузер', async ({ page }) => {
  const n = await mockGame(page, 'device');
  // Второй вид: та же основа, вместо зелёной фигуры — синяя метка
  const blue = '@cg/00000000000000000c02';
  RECIPES[blue] = { w: 64, h: 48, screen: { w: 64, h: 48 }, crop: null, layers: [layer('img/pictures/base.rpgmvp'), layer('img/pictures/mark.rpgmvp', { x: 28, y: 20 })] };
  const file = { 0: CG, 1: blue };
  let value = '0';
  const looks = () => [{ id: 'v6', name: '', value, from: value === '0' ? 'start' : 'pick', options: ['A', 'B'].map((name, i) => ({ id: String(i), name, file: file[i] })) }];
  const ctx = page.context();
  await ctx.route(new RegExp(`/api/gallery/${ID}$`), (route) => route.fulfill({ json: { ...INDEX, looks: looks(), albums: [{ ...INDEX.albums[0], script: true, sum: { l: 1 }, look: { cover: file[value] } }] } }));
  await ctx.route(new RegExp(`/api/gallery/${ID}/look$`), (route) => { value = route.request().postDataJSON().look.split(':')[1]; return route.fulfill({ json: { looks: looks() } }); });
  await ctx.route(new RegExp(`/api/gallery/${ID}/scene\\?`), (route) => route.fulfill({ json: { files: [file[value]], steps: [{ k: 'pic', i: 0 }, { k: 'say', who: '', text: 'Line 1' }], sig: 1, look: { v6: value }, screen: { w: 64, h: 48 } } }));
  await ctx.route(new RegExp(`/api/gallery/${ID}/cast`), (route) => route.fulfill({ json: {} }));
  await openGallery(page);
  await page.locator('.gallery-source', { hasText: 'Сцены' }).click();
  await page.locator('.gallery-tools .look-tool').click();
  await page.locator('.look-item', { hasText: 'B' }).click();
  const cover = page.locator('.scene-tile img');
  await expect(cover).toHaveAttribute('src', new RegExp(`thumb\\?f=${encodeURIComponent(blue)}`));
  await page.keyboard.press('Escape');
  await cover.click();
  const pic = page.locator('.scene-stage > .scene-pic:not(.scene-anim)');
  await expect(pic).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
  const got = await pixelsOf(pic, [[4, 4], [32, 24]]);
  expect(near(got.px[0], RED) && near(got.px[1], BLUE), JSON.stringify(got.px)).toBe(true);
  expect(n.image).toBe(0);
});
