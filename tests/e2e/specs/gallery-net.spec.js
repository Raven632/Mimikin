import zlib from 'node:zlib';
import { test, expect, openLibrary, openGame, galleryTab } from '../fixtures.js';
import { mockScene, openScene } from '../scene.js';

// Просмотр картинок и сбой сети (galleryNet.js, favSave.js), очередь (открытая — раньше соседей) и клавиша P при спрятанной панели
// (useKeydown.js). Игра синтетическая: оглавление и картинки подменены у «Starfall Inn», картинки рисует код

// PNG w×h одного цвета
function png([r, g, b], w = 64, h = 48) {
  const row = Buffer.alloc(w * 3 + 1);
  for (let x = 0; x < w; x++) row.set([r, g, b], 1 + x * 3);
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
  ihdr.set([8, 2], 8);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}
const cg = (key, files) => ({ key, kind: 'cg', w: 64, h: 48, files, cover: files[0] });
const anim = (key, files, extra = {}) => ({ key, kind: 'cg', anim: true, fps: 10, w: 64, h: 48, files, cover: files[0], ...extra });

// Подмена игры. answer(файл, номер запроса этого файла, метод) — код ответа, 'cut' — обрыв связи, промис — когда ответить; asked — что и
// каким методом просили у /image
async function mockGame(page, albums, answer = () => 200) {
  const asked = [];
  const times = new Map();
  await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill({ json: { state: 'ready', v: 4, screen: { w: 64, h: 48 }, counts: { cg: albums.length }, albums } }));
  await page.route(/\/api\/gallery\/Starfall_Inn\/thumb\?/, (route) => route.fulfill({ body: png([90, 90, 90]), contentType: 'image/png' }));
  await page.route(/\/api\/gallery\/Starfall_Inn\/image\?/, async (route) => {
    const f = new URL(route.request().url()).searchParams.get('f');
    const how = route.request().method();
    if (how === 'GET') times.set(f, (times.get(f) || 0) + 1);
    asked.push(how === 'GET' ? f : `${how} ${f}`);
    const code = await answer(f, times.get(f) || 0, how);
    if (code === 'cut') return route.abort('connectionreset').catch(() => {});
    return route.fulfill(code === 200 ? { body: png([200, 60, 60]), contentType: 'image/png' } : { status: code, body: '' }).catch(() => {});
  });
  return asked;
}
async function openGallery(page) {
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await page.locator('.act-gallery').click();
  await expect(page.locator('.gallery-tile').first()).toBeVisible({ timeout: 20_000 });
}
const picture = (page) => page.locator('.gallery-view > img:not(.gallery-layer)');
// Картинка f на экране и раскрыта целиком
const seen = (page, f) => expect.poll(() => picture(page).evaluate((el) => (el.complete && el.naturalWidth > 0 ? new URL(el.src).searchParams.get('f') : ''))).toBe(f);
const note = (page) => page.locator('.gallery-view-note');
// Какой файл на экране сейчас ('' — ещё не раскрыт)
const curOf = (page) => picture(page).evaluate((el) => (el.complete && el.naturalWidth ? new URL(el.src).searchParams.get('f') : ''));
// Без значка «битой картинки» браузера: вместо неё прозрачная точка, под ней миниатюра (gallery.css, pic-lost)
const noIcon = async (loc) => expect(await loc.evaluate((el) => getComputedStyle(el).content)).toMatch(/^url\(/);
const again = (page) => note(page).getByRole('button', { name: 'Ещё раз' }).click();
const many = (n) => Array.from({ length: n }, (_, i) => `f${String(i).padStart(3, '0')}.png`);
// «Избранное» с этими картинками
async function openFavs(page, items) {
  await page.route(/\/api\/pictures\/status(\?.*)?$/, (route) => route.fulfill({ json: { state: 'ready', analysis: { on: true, state: 'done' }, tagged: true, faved: true } }));
  await page.route(/\/api\/favorites(\?.*)?$/, (route) => route.fulfill({ json: route.request().method() === 'GET' ? items.map((x, i) => ({ game: 'Starfall_Inn', kind: 'cg', at: 9 - i, ...x })) : { ok: true } }));
  await openLibrary(page);
  await galleryTab(page, 'Избранное');
}
const uiOff = (page) => expect(page.locator('.gallery-view')).toHaveClass(/\bui-off\b/, { timeout: 10_000 });

test.describe('клавиша P при спрятанной панели', () => {
  // Нажатие будило панель, React перерисовывал окно между двумя слушателями того же нажатия, и обработчик окна его не получал
  test('галерея игры и «Избранное»: одно нажатие — одно сердечко, ничего не теряется и не ставится дважды', async ({ page }) => {
    const calls = [];
    await page.route(/\/api\/pictures\/status(\?.*)?$/, (route) => route.fulfill({ json: { state: 'ready', analysis: { on: true, state: 'done' }, tagged: true, faved: true } }));
    await page.route(/\/api\/favorites(\?.*)?$/, (route) => {
      const m = route.request().method();
      if (m === 'GET') return route.fulfill({ json: /game=/.test(route.request().url()) ? [] : [{ game: 'Starfall_Inn', file: 'a0.png', kind: 'cg', at: 2 }, { game: 'Starfall_Inn', file: 'b0.png', kind: 'cg', at: 1 }] });
      calls.push(m);
      return route.fulfill({ json: { ok: true } });
    });
    await mockGame(page, [cg('img/a', ['a0.png', 'a1.png']), cg('img/b', ['b0.png'])]);
    await openGallery(page);
    await page.locator('.gallery-tile').first().click();
    await seen(page, 'a0.png');
    const heart = page.locator('.gallery-view .gallery-fav');
    for (const [on, all] of [['true', ['PUT']], ['false', ['PUT', 'DELETE']]]) {
      await uiOff(page);
      await page.keyboard.press('KeyP');
      await expect(heart).toHaveAttribute('aria-pressed', on);
      expect(calls).toEqual(all);
    }
    // Стрелка после P — тоже одна: соседний кадр, а не через один
    await page.keyboard.press('ArrowRight');
    await seen(page, 'a1.png');
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery-view')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery')).toHaveCount(0);
    calls.length = 0;
    await page.goto('/');
    await galleryTab(page, 'Избранное');
    await page.locator('.favorites .gallery-tile').first().click();
    await expect(heart).toHaveAttribute('aria-pressed', 'true');
    for (const [on, all] of [['false', ['DELETE']], ['true', ['DELETE', 'PUT']]]) {
      await uiOff(page);
      await page.keyboard.press('KeyP');
      await expect(heart).toHaveAttribute('aria-pressed', on);
      expect(calls).toEqual(all);
    }
  });
});

test.describe('очередь: открытая картинка — первой', () => {
  test('пока открытая не пришла, соседей не просим; пришла — следующая по ходу первой', async ({ page }) => {
    let free;
    const gate = new Promise((ok) => { free = ok; });
    const asked = await mockGame(page, ['a', 'b', 'c'].map((k) => cg(`img/${k}`, [`${k}0.png`, `${k}1.png`])), (f) => (f === 'a0.png' ? gate.then(() => 200) : 200));
    await openGallery(page);
    await page.locator('.gallery-tile').first().click();
    await expect.poll(() => asked.length).toBeGreaterThan(0);
    await page.waitForTimeout(700);
    expect([...new Set(asked)], 'только открытая').toEqual(['a0.png']);
    free();
    await seen(page, 'a0.png');
    await expect.poll(() => [...new Set(asked)].slice(0, 3)).toEqual(['a0.png', 'a1.png', 'b0.png']);
  });

  test('быстрое листание: запросы пролистанного обрываются, последняя не ждёт за всеми', async ({ page }) => {
    const live = new Set();
    const files = Array.from({ length: 12 }, (_, i) => `a${i}.png`);
    // Все, кроме последней, не отвечают вовсе
    await mockGame(page, [cg('img/a', files)], (f) => (f === 'a0.png' || f === 'a11.png' ? 200 : new Promise(() => {})));
    page.on('request', (r) => { if (/\/image\?/.test(r.url())) live.add(r); });
    for (const e of ['requestfailed', 'requestfinished']) page.on(e, (r) => live.delete(r));
    await openGallery(page);
    await page.locator('.gallery-tile').first().click();
    await seen(page, 'a0.png');
    for (let i = 0; i < 11; i++) { await page.keyboard.press('ArrowRight'); await page.waitForTimeout(60); }
    // У браузера шесть мест на адрес: останься прежние висеть — последняя не дождалась бы никогда
    await seen(page, 'a11.png');
    await page.waitForTimeout(300);
    expect([...live].filter((r) => /a[2-4]\.png/.test(r.url())).length, 'давно пролистанное не висит').toBe(0);
  });
});

test.describe('сбой сети в просмотре', () => {
  test('короткий сбой человек не видит: картинка приходит с повтора, надписи нет', async ({ page }) => {
    const asked = await mockGame(page, [cg('img/a', ['a0.png'])], (f, n) => (n <= 2 ? (n === 1 ? 'cut' : 500) : 200));
    await openGallery(page);
    await page.locator('.gallery-tile').first().click();
    await seen(page, 'a0.png');
    await expect(note(page)).toHaveCount(0);
    expect(asked.filter((f) => f === 'a0.png').length).toBe(3);
  });

  test('сервер не отвечает: повторов — конечное число, потом надпись и «Ещё раз»; сервер ожил — картинка на месте', async ({ page }) => {
    let up = false;
    const asked = await mockGame(page, [cg('img/a', ['a0.png']), cg('img/b', ['b0.png'])], (f) => (up || f !== 'b0.png' ? 200 : 503));
    await openGallery(page);
    await page.locator('.gallery-tile').first().click();
    await seen(page, 'a0.png');
    await page.keyboard.press('ArrowRight');
    await expect(note(page)).toContainText('Кадр не загрузился: сервер не ответил.', { timeout: 15_000 });
    await noIcon(picture(page));
    const n = asked.length;
    await page.waitForTimeout(3000);
    expect(asked.length, 'сами больше не просим').toBe(n);
    expect(asked.filter((f) => f === 'b0.png').length).toBeLessThanOrEqual(6);
    // Нажатие на надпись мимо кнопки не закрывает просмотр и не листает
    await note(page).click({ position: { x: 4, y: 4 } });
    await expect(note(page)).toBeVisible();
    up = true;
    await again(page);
    await seen(page, 'b0.png');
    await expect(note(page)).toHaveCount(0);
  });

  test('файла больше нет (404): сразу сказано, без повторов и без кнопки', async ({ page }) => {
    const asked = await mockGame(page, [cg('img/a', ['a0.png'])], () => 404);
    await openGallery(page);
    await page.locator('.gallery-tile').first().click();
    await expect(note(page)).toHaveText('Этого кадра больше нет в галерее игры.');
    await expect(note(page).locator('button')).toHaveCount(0);
    await page.waitForTimeout(2500);
    expect(asked.filter((f) => f === 'a0.png').length).toBe(1);
  });

  test('анимация: один кадр не приходит — она идёт дальше, прежний кадр стоит за него; не приходит ни один — надпись, «Ещё раз» играет сначала', async ({ page }) => {
    test.setTimeout(60_000);
    const files = Array.from({ length: 6 }, (_, i) => `f${i}.png`);
    let down = false;
    await mockGame(page, [anim('ev/a', files), anim('ev/b', files.map((f) => `x${f}`))], (f) => (f === 'f2.png' || down && f !== 'xf0.png' ? 503 : 200));
    await openGallery(page);
    await page.locator('.gallery-tile').first().click();
    // Какие кадры были на экране за полтора круга после пропавшего
    await expect.poll(() => picture(page).evaluate((el) => new URL(el.src).searchParams.get('f')), { timeout: 15_000 }).toBe('f4.png');
    const shown = await page.evaluate(async () => {
      const out = new Set();
      for (const t0 = performance.now(); performance.now() - t0 < 2500;) { const el = document.querySelector('.gallery-view > img:not(.gallery-layer)'); if (el?.complete) out.add(new URL(el.src).searchParams.get('f') + (el.naturalWidth ? '' : ' пусто')); await new Promise(requestAnimationFrame); }
      return [...out].sort();
    });
    expect(shown).toEqual(['f0.png', 'f1.png', 'f3.png', 'f4.png', 'f5.png']);
    await expect(note(page)).toHaveCount(0);
    down = true;
    await page.keyboard.press('ArrowRight');
    await expect(note(page)).toContainText('Кадр не загрузился', { timeout: 20_000 });
    down = false;
    await again(page);
    await expect.poll(() => picture(page).evaluate((el) => new URL(el.src).searchParams.get('f')), { timeout: 15_000 }).toBe('xf3.png');
    await expect(note(page)).toHaveCount(0);
  });

  test('«Избранное»: то же — надпись и «Ещё раз»; сердечко не сохранилось — тост говорит об этом, а не молчит', async ({ page }) => {
    let up = false;
    await page.route(/\/api\/pictures\/status(\?.*)?$/, (route) => route.fulfill({ json: { state: 'ready', analysis: { on: true, state: 'done' }, tagged: true, faved: true } }));
    await page.route(/\/api\/favorites(\?.*)?$/, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: [{ game: 'Starfall_Inn', file: 'a0.png', kind: 'cg', at: 1 }] }) : route.abort('connectionreset')));
    await mockGame(page, [cg('img/a', ['a0.png'])], () => (up ? 200 : 503));
    await openLibrary(page);
    await galleryTab(page, 'Избранное');
    await page.locator('.favorites .gallery-tile').first().click();
    await expect(note(page)).toContainText('Кадр не загрузился', { timeout: 15_000 });
    await page.keyboard.press('KeyP');
    await expect(page.locator('.toast')).toContainText('Нет связи с сервером');
    await expect(page.locator('.gallery-view .gallery-fav')).toHaveAttribute('aria-pressed', 'true');
    up = true;
    await again(page);
    await seen(page, 'a0.png');
    await expect(note(page)).toHaveCount(0);
  });

  for (const where of ['галерея игры', '«Избранное»']) {
    test(`${where}: ушли от кадра с надписью и вернулись, а сеть уже есть — кадр на месте, старой надписи нет`, async ({ page }) => {
      let up = false;
      const asked = await mockGame(page, [cg('img/a', ['a0.png']), cg('img/b', ['b0.png'])], (f) => (up || f !== 'b0.png' ? 200 : 503));
      if (where === 'галерея игры') await openGallery(page); else await openFavs(page, [{ file: 'a0.png' }, { file: 'b0.png' }]);
      await page.locator('.gallery-tile').first().click();
      await seen(page, 'a0.png');
      await page.keyboard.press('ArrowRight');
      await expect(note(page)).toBeVisible({ timeout: 15_000 });
      await page.keyboard.press('ArrowLeft');
      await seen(page, 'a0.png');
      await expect(note(page)).toHaveCount(0);
      // Ещё раз туда и сразу обратно, пока кадр ждёт повтора: повтор прошлого показа новую картинку не трогает
      const heads = () => asked.filter((x) => x === 'HEAD b0.png').length;
      const was = heads();
      await page.keyboard.press('ArrowRight');
      await expect.poll(heads).toBeGreaterThan(was);
      await page.keyboard.press('ArrowLeft');
      await seen(page, 'a0.png');
      up = true;
      await page.keyboard.press('ArrowRight');
      await seen(page, 'b0.png');
      await picture(page).evaluate((el) => { el.dataset.mine = '1'; });
      await page.waitForTimeout(2000);
      await expect(note(page)).toHaveCount(0);
      await expect(picture(page), 'та же картинка, не пересоздана').toHaveAttribute('data-mine', '1');
    });

    test(`${where}: длинная анимация, связь пропала посередине — надпись за секунды, а не через круг; ушли и вернулись — играет без надписи`, async ({ page }) => {
      test.setTimeout(60_000);
      let down = false;
      const files = many(200);
      // Отказы приходят вразброс, как в жизни: впереди всегда есть кадр, который только что спросили
      await mockGame(page, [anim('ev/a', files), anim('ev/b', ['b0.png', 'b1.png'])], async () => { await new Promise((ok) => { setTimeout(ok, Math.random() * 150); }); return down ? 503 : 200; });
      if (where === 'галерея игры') await openGallery(page); else await openFavs(page, [{ file: files[0], frames: files, fps: 10 }, { file: 'b0.png' }]);
      await page.locator('.gallery-tile').first().click();
      await expect.poll(() => curOf(page), { timeout: 20_000 }).toMatch(/^f0[1-9]/);
      down = true;
      await expect(note(page)).toContainText('Кадр не загрузился', { timeout: 15_000 });
      down = false;
      await page.keyboard.press('ArrowRight');
      await expect.poll(() => curOf(page)).toMatch(/^b/);
      await page.keyboard.press('ArrowLeft');
      await expect.poll(() => curOf(page), { timeout: 15_000 }).toMatch(/^f0(0[3-9]|[1-9])/);
      await expect(note(page)).toHaveCount(0);
      // Пауза: старая надпись не возвращается (в «Избранном» пробел — показ, а не пауза)
      if (where === 'галерея игры') { await page.keyboard.press('Space'); await page.waitForTimeout(300); await expect(note(page)).toHaveCount(0); }
    });

    test(`${where}: у анимации не пришёл и первый кадр — надпись без значка битой картинки, «Ещё раз» играет`, async ({ page }) => {
      let down = true;
      const files = many(12);
      await mockGame(page, [anim('ev/a', files)], () => (down ? 503 : 200));
      if (where === 'галерея игры') await openGallery(page); else await openFavs(page, [{ file: files[0], frames: files, fps: 10 }]);
      await page.locator('.gallery-tile').first().click();
      await expect(note(page)).toBeVisible({ timeout: 15_000 });
      await noIcon(picture(page));
      down = false;
      await again(page);
      await expect.poll(async () => (await curOf(page)) > 'f003.png', { timeout: 15_000 }).toBe(true);
      await expect(picture(page)).not.toHaveClass(/pic-lost/);
      await expect(note(page)).toHaveCount(0);
    });
  }

  test('варианты CG листаются сами (пробел), сеть пропала — надпись, «Ещё раз» пускает их снова', async ({ page }) => {
    let down = false;
    await mockGame(page, [cg('img/a', many(30))], () => (down ? 503 : 200));
    await openGallery(page);
    await page.locator('.gallery-tile').first().click();
    await seen(page, 'f000.png');
    await page.keyboard.press('Space');
    await expect.poll(async () => (await curOf(page)) > 'f001.png').toBe(true);
    down = true;
    await expect(note(page)).toBeVisible({ timeout: 20_000 });
    const was = await curOf(page);
    down = false;
    await again(page);
    await expect.poll(async () => (await curOf(page)) > was).toBe(true);
    await expect(note(page)).toHaveCount(0);
  });

  test('плеер сцены: картинка реплики не пришла — реплики идут, посередине надпись без значка битой картинки; «Ещё раз» ставит её на место', async ({ page }) => {
    let up = false;
    const say = (text) => ({ k: 'say', who: '', text });
    await mockScene(page, { scene: () => ({ files: ['p0.png', 'p1.png', 'p2.png'], screen: { w: 64, h: 48 }, steps: [{ k: 'pic', i: 0 }, say('Line 1'), { k: 'pic', i: 1 }, say('Line 2'), say('Line 3'), { k: 'pic', i: 2 }, say('Line 4')] }) });
    await page.route(/\/api\/gallery\/Starfall_Inn\/image\?/, (route) => (up || !/p1\.png/.test(route.request().url()) ? route.fulfill({ body: png([200, 60, 60]), contentType: 'image/png' }) : route.fulfill({ status: 503, body: '' })));
    await openScene(page);
    const scene = page.locator('.scene');
    const lost = scene.locator('.gallery-view-note');
    const pic = scene.locator('.scene-pic').first();
    await expect(scene).toContainText('Line 1');
    await page.keyboard.press('ArrowRight');
    await expect(scene).toContainText('Line 2');
    await expect(lost).toContainText('Кадр не загрузился: сервер не ответил.');
    await noIcon(pic);
    await page.keyboard.press('ArrowRight');
    await expect(scene).toContainText('Line 3');
    await expect(lost).toBeVisible();
    up = true;
    await lost.getByRole('button', { name: 'Ещё раз' }).click();
    await expect(lost).toHaveCount(0);
    await expect.poll(() => pic.evaluate((el) => el.naturalWidth)).toBe(64);
    await expect(pic).not.toHaveClass(/pic-lost/);
    await expect(scene, 'реплика не сдвинулась').toContainText('Line 3');
    await page.keyboard.press('ArrowRight');
    await expect(scene).toContainText('Line 4');
    await expect(lost).toHaveCount(0);
  });

  test('сердечко: запрос завис — через 8 с тост, и кнопка снова работает', async ({ page }) => {
    const calls = [];
    await page.route(/\/api\/favorites(\?.*)?$/, (route) => {
      const m = route.request().method();
      if (m === 'GET') return route.fulfill({ json: [] });
      calls.push(m);
      return calls.length === 1 ? undefined : route.fulfill({ json: { ok: true } });
    });
    await mockGame(page, [cg('img/a', ['a0.png'])]);
    await openGallery(page);
    await page.locator('.gallery-tile').first().click();
    await seen(page, 'a0.png');
    await page.keyboard.press('KeyP');
    await expect.poll(() => calls.length).toBe(1);
    await page.keyboard.press('KeyP');
    await expect(page.locator('.toast')).toContainText('Нет связи с сервером', { timeout: 12_000 });
    expect(calls).toEqual(['PUT']);
    await page.keyboard.press('KeyP');
    await expect(page.locator('.gallery-view .gallery-fav')).toHaveAttribute('aria-pressed', 'true');
    expect(calls).toEqual(['PUT', 'PUT']);
  });
});

test.describe('плитки', () => {
  test('модель без снимка: на плитке знак; проигрыватель не загрузился — строка и «Ещё раз»', async ({ page }) => {
    let off = true;
    const asked = [];
    await page.route(/\/assets\/Live2DView-[^/]+\.js/, (route) => { asked.push(1); return off ? route.abort('connectionreset') : route.continue(); });
    const L2D = { model: 'm/m.model3.json', moc: 5, core: 'js/core.js', coreMoc: 5, motions: [['go', 'Idle', 0]], exps: [] };
    const rig = { kind: 'animation', w: 0, h: 0, live2d: L2D, files: ['m/m.model3.json#go'], rigCover: false };
    await mockGame(page, [{ ...rig, key: 'm/m', cover: 'm/tex.png' }]);
    await openGallery(page);
    const tile = page.locator('.gallery-tile.animation');
    // Картинка из папки модели (обложка в оглавлении) — лист с деталями вразброс, а не фигура: на плитку она не идёт
    await expect(tile.first().locator('.gallery-tile-empty.rig')).toBeVisible();
    // Перезагрузка за новой сборкой (chunkReload.js) только что была и не помогла: второй раз за минуту страница сама не перезагружается
    await page.evaluate(() => sessionStorage.setItem('chunk-reload-at', String(Date.now())));
    await tile.first().click();
    const why = page.locator('.gallery-view').getByText('Проигрыватель не загрузился.');
    await expect(why).toBeVisible();
    off = false;
    // Chromium помнит, что файла не было, и второй раз его не просит — «Ещё раз» перезагружает страницу. С ней проигрыватель на месте
    await Promise.all([page.waitForEvent('load'), page.locator('.gallery-view').getByRole('button', { name: 'Ещё раз' }).click()]);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await tile.first().click();
    await expect.poll(() => asked.length).toBeGreaterThan(1);
    await expect(page.locator('.gallery-view')).toBeVisible();
    await expect(why).toHaveCount(0);
  });

  test('у альбомов одно имя: вкладку сменили туда и обратно — лишних плиток не осталось', async ({ page }) => {
    const two = [cg('img/x', ['x0.png']), { ...anim('img/x', ['x1.png', 'x2.png']), kind: 'animation' }, cg('img/y', ['y0.png']), { key: 'img/z', kind: 'layer', w: 64, h: 200, files: ['z0.png'], cover: 'z0.png' }];
    await mockGame(page, two);
    await openGallery(page);
    const tab = (name) => page.locator('.gallery-tabs [role="tab"]', { hasText: name }).first();
    const count = () => page.locator('.gallery-grid .gallery-tile').count();
    await tab('CG').click();
    const before = await count();
    await tab('Всё').click();
    await expect(page.locator('.gallery-grid .gallery-tile')).toHaveCount(4);
    // Слой — часть рисунка: на плитке целиком
    await expect(page.locator('.gallery-tile.layer img')).toHaveCSS('object-fit', 'contain');
    await tab('CG').click();
    await expect(page.locator('.gallery-grid .gallery-tile')).toHaveCount(before);
  });
});
