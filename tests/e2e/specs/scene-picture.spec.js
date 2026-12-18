import zlib from 'node:zlib';
import { test, expect } from '../fixtures.js';
import { mockScene, openScene, watchAudio, audios } from '../scene.js';

// Картинка в плеере сцены (SceneView): анимация не ждёт все кадры, «Сначала» начинает с чистого экрана и тишины, холст анимации
// устройства не остаётся поверх анимации с сервера, «Сцена не открылась» — с «Ещё раз». Причины «картинка зависла» (12.12.2026)

const ID = 'Starfall_Inn';
const KEY = '0123456789abcdef0123456789abcdef';
// PNG w×h одного цвета и шифр RPG Maker MV — как в gallery-device.spec.js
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
function rpgm(buf) {
  const out = Buffer.from(buf);
  const k = Buffer.from(KEY, 'hex');
  for (let i = 0; i < 16; i++) out[i] ^= k[i];
  return Buffer.concat([Buffer.from('5250474d560000000003010000000000', 'hex'), out]);
}

test.describe('плеер сцены: картинка', () => {
  test('анимация с сервера начинается с первыми кадрами, а не ждёт все; реплика ждёт её первый кадр', async ({ page }) => {
    const files = ['pic0.png', 'f1.png', 'f2.png', 'f3.png', 'f4.png', 'f5.png', 'f6.png'];
    await mockScene(page, {
      scene: () => ({ files, steps: [{ k: 'pic', i: 0 }, { k: 'anim', f: [1, 2, 3, 4, 5, 6], d: [6, 6, 6, 6, 6, 6], loop: true }, { k: 'say', who: '', text: 'One' }] }),
      // Первый кадр сервер склеивает 1,5 с, последние три — 8 с (дольше предела ожидания реплики)
      delay: (f) => (f === 'f1.png' ? 1500 : ['f4.png', 'f5.png', 'f6.png'].includes(f) ? 8000 : 0),
    });
    await openScene(page);
    await page.waitForTimeout(700);
    await expect(page.locator('.scene-text')).toHaveCount(0);
    await expect(page.locator('.scene-text')).toHaveText('One', { timeout: 5000 });
    await expect(page.locator('.scene-stage')).toHaveClass(/animating/, { timeout: 3000 });
    const layer = page.locator('.scene-anim').first();
    const seen = new Set();
    for (let i = 0; i < 15; i++) { seen.add(await layer.getAttribute('src')); await page.waitForTimeout(60); }
    expect([...seen].every((x) => /f[123]\.png/.test(x)), JSON.stringify([...seen])).toBe(true);
    expect(seen.size).toBeGreaterThan(1);
  });

  test('«Сначала»: прежняя анимация и музыка не идут во вступлении, на экране не прежняя картинка', async ({ page }) => {
    await watchAudio(page);
    await mockScene(page, { scene: () => ({ files: ['pic0.png', 'pic1.png', 'pic2.png'], steps: [
      { k: 'say', who: '', text: 'Intro 1' }, { k: 'say', who: '', text: 'Intro 2' },
      { k: 'pic', i: 0 }, { k: 'snd', kind: 'bgm', f: 'bgm/A', vol: 90 }, { k: 'anim', f: [1, 2], d: [6, 6], loop: true },
      { k: 'say', who: '', text: 'Line 3' }, { k: 'say', who: '', text: 'Line 4' }, { k: 'say', who: '', text: 'Line 5' }] }) });
    await openScene(page);
    const text = page.locator('.scene-text');
    await expect(text).toHaveText('Intro 1');
    await page.locator('.scene-bar .gallery-play', { hasText: 'Текст сразу' }).click();
    for (const want of ['Intro 2', 'Line 3', 'Line 4']) {
      await page.keyboard.press('ArrowRight');
      await expect(text).toHaveText(want);
    }
    await page.keyboard.press('Escape');
    await page.locator('.gallery-play', { hasText: 'Смотреть сцену' }).click();
    await expect(text).toHaveText('Line 4');
    await expect(page.locator('.scene-stage')).toHaveClass(/animating/, { timeout: 5000 });
    const playing = async (f) => (await audios(page)).filter((a) => a.f === f && a.on).length;
    await expect.poll(() => playing('bgm/A')).toBe(1);
    await page.locator('.scene-bar .gallery-play', { hasText: 'Сначала' }).click();
    await expect(text).toHaveText('Intro 1');
    await page.waitForTimeout(400);
    await expect(page.locator('.scene-anim').first()).not.toHaveAttribute('src', /./);
    await expect(page.locator('.scene-stage')).not.toHaveClass(/animating/);
    await expect(page.locator('.scene-pic:not(.scene-anim):not(.scene-dim)')).toHaveCount(0);
    expect(await playing('bgm/A')).toBe(0);
  });

  // Вариант 21А (12.12.2026): до первой CG — не тусклый кадр (казалось, картинка зависла), а чёрный экран, тихая строка и кнопка;
  // на полосе реплик — засечка там, где CG начинается. С места и «Сначала» — так же
  test('начало без CG: чёрный экран, «CG с реплики 6» и «К картинке»; засечка на полосе; кнопка — к первой CG; с места и «Сначала»', async ({ page }) => {
    const say = (text) => ({ k: 'say', who: '', text });
    await mockScene(page, { scene: () => ({ files: ['pic0.png', 'pic1.png'], steps: [
      ...[1, 2, 3, 4, 5].map((i) => say(`Intro ${i}`)), { k: 'pic', i: 0 }, say('CG 1'), say('CG 2'), { k: 'pic', i: 1 }, ...[3, 4, 5, 6].map((i) => say(`CG ${i}`))] }) });
    await openScene(page);
    const text = page.locator('.scene-text');
    const intro = page.locator('.scene-intro');
    const still = page.locator('.scene-pic:not(.scene-anim)');
    await expect(text).toHaveText('Intro 1');
    await expect(intro.locator('p')).toHaveText('CG с реплики 6');
    // Ни тусклого первого кадра, ни картинки — чёрный экран
    await expect(still).toHaveCount(0);
    // Засечка — у 6-й из 11 реплик (5 из 10 шагов полосы)
    const cue = page.locator('.scene-seek .seek-cue');
    await expect(cue).toHaveCount(1);
    expect(await cue.evaluate((el) => el.style.left)).toBe('50%');
    // Нажатие мимо кнопки листает, как всегда; строка остаётся до CG
    await page.locator('.scene').click({ position: { x: 200, y: 200 } });
    await expect(text).toHaveText('Intro 2');
    await expect(intro).toBeVisible();
    await intro.getByRole('button', { name: 'К картинке' }).click();
    await expect(text).toHaveText('CG 1');
    await expect(intro).toHaveCount(0);
    await expect(still).toHaveAttribute('src', /pic0\.png/);
    // Назад — снова вступление и строка; вперёд — CG, поверх неё ничего
    await page.keyboard.press('ArrowLeft');
    await expect(text).toHaveText('Intro 5');
    await expect(intro).toBeVisible();
    await expect(still).toHaveCount(0);
    await page.keyboard.press('ArrowRight');
    await expect(text).toHaveText('CG 1');
    await expect(intro).toHaveCount(0);
    // Закрыли на вступлении (место помнится с 4-й реплики, viewResume MIN_STOP) — открылась там же, со строкой; «Сначала» — тоже
    await page.keyboard.press('ArrowLeft');
    await expect(text).toHaveText('Intro 5');
    await page.keyboard.press('ArrowLeft');
    await expect(text).toHaveText('Intro 4');
    await page.keyboard.press('Escape');
    await page.locator('.gallery-play', { hasText: 'Смотреть сцену' }).click();
    await expect(text).toHaveText('Intro 4');
    await expect(intro.locator('p')).toHaveText('CG с реплики 6');
    await page.locator('.scene-bar .gallery-play', { hasText: 'Сначала' }).click();
    await expect(text).toHaveText('Intro 1');
    await expect(intro).toBeVisible();
  });

  test('CG с первой реплики — ни строки, ни засечки', async ({ page }) => {
    await mockScene(page, { scene: () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, { k: 'say', who: '', text: 'One' }, { k: 'say', who: '', text: 'Two' }] }) });
    await openScene(page);
    await expect(page.locator('.scene-text')).toHaveText('One');
    await expect(page.locator('.scene-pic:not(.scene-anim)')).toHaveAttribute('src', /pic0\.png/);
    await expect(page.locator('.scene-intro')).toHaveCount(0);
    await expect(page.locator('.scene-seek .seek-cue')).toHaveCount(0);
  });

  test('«Сцена не открылась» — «Ещё раз» просит сцену снова', async ({ page }) => {
    let calls = 0;
    await mockScene(page, { scene: () => (++calls === 1 ? { status: 500 } : { files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, { k: 'say', who: '', text: 'Line 1' }] }) });
    await openScene(page);
    await expect(page.locator('.scene-note')).toContainText('Сцена не открылась');
    await page.locator('.scene-note .gallery-play', { hasText: 'Ещё раз' }).click();
    await expect(page.locator('.scene-text')).toHaveText('Line 1');
    await expect(page.locator('.scene-note')).toHaveCount(0);
    expect(calls).toBeGreaterThanOrEqual(2);
  });

  // Режим «это устройство»: анимация 1 идёт на холсте плеера устройства, у анимации 2 рецептов нет — плеер отказывает, и она идёт
  // кадрами с сервера. Холст анимации 1 при этом уходит, иначе её последний кадр так и стоял бы поверх новой
  test('«это устройство»: анимация не вышла на устройстве — холст прежней убран, новая идёт кадрами сервера', async ({ page }) => {
    const A = [0, 1, 2].map((k) => `@cg/000000000000000000a${k}`);
    const B = [0, 1].map((k) => `@cg/000000000000000000b${k}`);
    const layer = (rel, extra = {}) => ({ rel, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255, ...extra });
    const RAW = { 'img/pictures/base.rpgmvp': rpgm(png(64, 48, [220, 40, 40])), 'img/pictures/mark.rpgmvp': rpgm(png(8, 8, [40, 60, 220])) };
    const RECIPES = Object.fromEntries(A.map((rel, k) => [rel, { w: 64, h: 48, screen: { w: 64, h: 48 }, crop: null, layers: [layer('img/pictures/base.rpgmvp'), layer('img/pictures/mark.rpgmvp', { x: 8 + 24 * k, y: 20 })] }]));
    await page.addInitScript(() => localStorage.setItem('rpg_gallery_work', 'device'));
    const f = (route) => new URL(route.request().url()).searchParams.get('f');
    const ctx = page.context();
    await ctx.route(new RegExp(`/api/gallery/${ID}/work$`), (route) => route.fulfill({ json: { v: '42', wv: '42', crypt: KEY } }));
    await ctx.route(new RegExp(`/api/gallery/${ID}/raw\\?`), (route) => (RAW[f(route)] ? route.fulfill({ body: RAW[f(route)], contentType: 'application/octet-stream' }) : route.fulfill({ status: 404, body: '' })));
    await ctx.route(new RegExp(`/api/gallery/${ID}/frames$`), (route) => {
      const list = route.request().postDataJSON()?.files || [];
      return route.fulfill({ json: { frames: Object.fromEntries(list.map((x) => [x, RECIPES[x] || null])) } });
    });
    await mockScene(page, { scene: () => ({ files: ['pic0.png', ...A, ...B], screen: { w: 64, h: 48 }, steps: [{ k: 'pic', i: 0 },
      { k: 'anim', f: [1, 2, 3], d: [12, 12, 12], loop: true }, { k: 'say', who: '', text: 'One' },
      { k: 'anim', f: [4, 5], d: [12, 12], loop: true }, { k: 'say', who: '', text: 'Two' }] }) });
    await openScene(page);
    const canvas = page.locator('.scene-canvas');
    await expect(page.locator('.scene-text')).toHaveText('One');
    await expect(canvas).toHaveAttribute('data-on', '', { timeout: 8000 });
    await page.keyboard.press('Space');
    await expect(page.locator('.scene-text')).toHaveText('Two');
    await expect(page.locator('.scene-anim').first()).toHaveAttribute('src', /image\?f=%40cg/, { timeout: 8000 });
    await expect(canvas).not.toHaveAttribute('data-on', '');
    expect(await canvas.evaluate((c) => [c.width, c.height])).toEqual([0, 0]);
  });
});
