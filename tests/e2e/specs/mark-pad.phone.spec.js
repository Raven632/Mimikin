import { test, expect, openLibrary, openGame } from '../fixtures.js';

// Телефон: на экранном пульте две кнопки Mimikin — «момент» и «перемотка» (rpg-fixes, setupTouchControls и setupSceneMarks).
// Настоящая страница игры с сервера игр; точки перемотки и кадры отдаём сами, как в overlays.spec.js
const FRAME = '.game-frame iframe';
const GAME = 'Ember_and_Frost';

async function startGame(page) {
  const games = await (await page.request.get('/api/games')).json();
  const screen = games.find((g) => (g.screens || []).length).screens[0];
  const pic = await (await page.request.get(`/${screen}`)).body();
  const now = Date.now();
  const marks = [
    { id: 'm1', kind: 'auto', why: 'scene', label: 'Ночной разговор', map: 'Rooftop Kitchen', at: now - 40 * 60e3, thumb: true },
    { id: 'm2', kind: 'auto', why: 'battle', label: 'Слизень', map: 'Cellar', at: now - 12 * 60e3, thumb: true },
  ];
  await page.route(new RegExp(`:3001/marks/[^/]+/${GAME}(/[^?]*)?(\\?.*)?$`), (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== 'GET') return route.fulfill({ json: { ok: true } });
    if (/\/thumb$/.test(path)) return route.fulfill({ body: pic, contentType: 'image/png' });
    if (path.endsWith(`/${GAME}`)) return route.fulfill({ json: marks });
    return route.fulfill({ status: 404, json: { error: 'not-found' } });
  });
  await page.route(/\/api\/handoff\/now\?/, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { game: null } }) : route.fallback()));
  await openLibrary(page);
  await page.locator('.library > .game-card').filter({ hasText: 'Ember & Frost' }).first().locator('.card-title').tap();
  await expect(page.locator('#modal-title')).toHaveText('Ember & Frost');
  await page.locator('#modal-play-btn').tap();
  await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
  return (await page.locator(FRAME).elementHandle()).contentFrame();
}

test.describe('телефон: «момент» и «перемотка» на пульте', () => {
  test('две кнопки в ряд над «Пропуском», не меньше 44 px, с подписями; «момент» зовёт мост, «перемотка» открывает плёнку и держится, пока палец на кнопке', async ({ page }) => {
    const frame = await startGame(page);
    const game = page.frameLocator(FRAME);
    const moment = game.locator('#_btn_moment');
    const rewind = game.locator('#_btn_rewind');
    await expect(moment).toBeVisible();
    await expect(rewind).toBeVisible();
    await expect(moment).toHaveAttribute('aria-label', 'Запомнить момент (P)');
    await expect(moment.locator('._cap')).toHaveText('момент');
    await expect(rewind.locator('._cap')).toHaveText('перемотка');
    const box = await frame.evaluate(() => {
      const r = (sel) => { const b = document.querySelector(sel).getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height }; };
      return { moment: r('#_btn_moment'), rewind: r('#_btn_rewind'), skip: r('#_btn_skip'), z: r('#_btn_z'), w: innerWidth };
    });
    for (const b of [box.moment, box.rewind]) {
      expect(b.w).toBeGreaterThanOrEqual(44);
      expect(b.h).toBeGreaterThanOrEqual(44);
      expect(b.r).toBeLessThanOrEqual(box.w);
    }
    expect(Math.abs(box.moment.t - box.rewind.t), 'в один ряд').toBeLessThan(2);
    expect(box.moment.r, 'слева друг от друга').toBeLessThan(box.rewind.l);
    expect(box.rewind.b, 'над «Пропуском»').toBeLessThanOrEqual(box.skip.t);
    // «Момент»: нажатие зовёт мост setupSceneMarks (сам P в демо-игре снять не из чего)
    await frame.evaluate(() => { window.__shots = 0; window.__rpgMarkPad.shot = () => { window.__shots += 1; }; });
    await moment.tap();
    expect(await frame.evaluate(() => window.__shots)).toBe(1);
    // «Перемотка»: нажали — плёнка открыта; отпустили — стоит
    await rewind.dispatchEvent('pointerdown', { pointerId: 7, pointerType: 'touch', isPrimary: true });
    await expect(game.locator('#_rewind')).toBeVisible();
    await expect(game.locator('#_rewind ._rw_card')).toHaveCount(2);
    await rewind.dispatchEvent('pointerup', { pointerId: 7, pointerType: 'touch', isPrimary: true });
    await expect(game.locator('#_rewind')).toBeVisible();
    await game.locator('#_rewind ._rw_x').tap();
    await expect(game.locator('#_rewind')).toBeHidden();
  });

  test('телефон лёжа (844×390): плёнка открыта — выбранная точка и «сейчас» целиком на ленте', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    const frame = await startGame(page);
    const game = page.frameLocator(FRAME);
    await game.locator('#_btn_rewind').dispatchEvent('pointerdown', { pointerId: 7, pointerType: 'touch', isPrimary: true });
    await expect(game.locator('#_rewind ._rw_card')).toHaveCount(2);
    await game.locator('#_btn_rewind').dispatchEvent('pointerup', { pointerId: 7, pointerType: 'touch', isPrimary: true });
    await page.waitForTimeout(600);
    // Кадр стоит слева в том же ряду и сужает ленту: прокрутка должна быть после этого, не до
    const r = await frame.evaluate(() => {
      const b = (sel) => { const e = document.querySelector(sel); if (!e) return null; const x = e.getBoundingClientRect(); return [x.left, x.right]; };
      return { strip: b('#_rewind ._rw_strip'), on: b('#_rewind ._rw_card._on'), now: b('#_rewind ._rw_now') };
    });
    expect(r.on[0]).toBeGreaterThanOrEqual(r.strip[0] - 1);
    expect(r.on[1]).toBeLessThanOrEqual(r.strip[1] + 1);
    expect(r.now[1]).toBeLessThanOrEqual(r.strip[1] + 1);
  });

  test('кнопки прячутся вместе с пультом (клавиатура, геймпад) и возвращаются с ним', async ({ page }) => {
    const frame = await startGame(page);
    const game = page.frameLocator(FRAME);
    await expect(game.locator('#_btn_moment')).toBeVisible();
    await frame.evaluate(() => document.getElementById('_mob_ctrl').classList.add('_off'));
    await expect(game.locator('#_btn_moment')).toBeHidden();
    await expect(game.locator('#_btn_rewind')).toBeHidden();
    await frame.evaluate(() => document.getElementById('_mob_ctrl').classList.remove('_off'));
    await expect(game.locator('#_btn_moment')).toBeVisible();
  });
});
