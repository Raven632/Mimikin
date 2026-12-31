import { test, expect, openLibrary } from '../fixtures.js';
import { installStubEngine } from '../ghostEngine.js';

// Телефон: листы рамки (GameFrame) над игрой. «Ранее в игре» открывается с заголовка, «Играть» под рукой; вступление под листом
// не проходит невидимым; экран «Игра остановилась» помещается и лёжа; «назад» снимает лист, а с экрана остановки выходит сразу
const FRAME = '.game-frame iframe';
const GAME = 'Starfall_Inn';
const LONG = 'Вы пришли в деревню у озера и помогли пекарю довезти муку с мельницы. Её брат ушёл через перевал и не вернулся к ужину. '.repeat(6);

async function start(page, recap) {
  await page.addInitScript(() => localStorage.setItem('rpg_game_keys', JSON.stringify({ Starfall_Inn: [{ k: 'R', c: 'журнал' }, { k: 'S', c: 'быстрый сейв' }] })));
  await page.route(new RegExp(`/api/recap/${GAME}\\?`), (route) => route.fulfill({ json: recap }));
  await page.route(new RegExp(`/api/journal/${GAME}(?:\\?line=now)?$`), (route) => route.fulfill({ json: [] }));
  await openLibrary(page);
  await page.locator('.library > .game-card', { hasText: 'Starfall Inn' }).tap();
  await page.locator('#modal-play-btn').tap();
  await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Starfall Inn', { timeout: 15_000 });
  return (await page.locator(FRAME).elementHandle()).contentFrame();
}
const inside = (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight + 1; });

test.describe('рамка игры на телефоне', () => {
  test('длинный пересказ: лист открыт с заголовка, «Играть» видна сразу — и стоя, и лёжа', async ({ page }) => {
    await start(page, { away: 12, text: LONG, engine: 'x', note: 'Ключ от подвала — у кузнеца. Вернуться ночью, когда поднимется вода. '.repeat(4) });
    const plate = page.locator('.game-recap');
    const box = plate.locator('.game-recap-box');
    await expect(plate.getByRole('button', { name: 'Играть' })).toBeFocused();
    expect(await box.evaluate((el) => el.scrollTop)).toBe(0);
    for (const size of [{ width: 390, height: 664 }, { width: 750, height: 342 }]) {
      await page.setViewportSize(size);
      expect(await box.evaluate((el) => el.scrollHeight > el.clientHeight), `лист длиннее экрана ${size.width}×${size.height}`).toBe(true);
      await expect.poll(() => inside(plate.locator('.game-recap-title'))).toBe(true);
      await expect.poll(() => inside(plate.getByRole('button', { name: 'Играть' }))).toBe(true);
    }
  });

  test('пока «Ранее в игре» на экране, карта под ним стоит; титул и загрузку лист не держит; «Играть» — игра пошла', async ({ page }) => {
    const game = await start(page, { away: 12, text: 'Вы пришли в деревню у озера.', engine: 'x', note: '' });
    // Подставной движок: титул, потом карта. Кадры сцены считаем там, где их держит rpg-fixes, — в SceneManager.updateScene
    await game.evaluate(installStubEngine, { map: 3, x: 5, y: 6 });
    await game.evaluate(() => {
      window.__frames = 0;
      window.SceneManager.updateScene = () => { window.__frames += 1; };
      window.SceneManager._scene._active = true;
      window.__stub.toTitle();
      window.SceneManager._scene._active = true;
      setInterval(() => window.SceneManager.updateScene(), 16);
    });
    const frames = async () => { const a = await game.evaluate(() => window.__frames); await page.waitForTimeout(500); return await game.evaluate(() => window.__frames) - a; };
    expect(await frames(), 'титул идёт').toBeGreaterThan(5);
    await game.evaluate(() => { window.__stub.toMap(); });
    await page.waitForTimeout(400);
    expect(await frames(), 'карта под листом стоит').toBe(0);
    await page.locator('.game-recap').getByRole('button', { name: 'Играть' }).tap();
    await expect(page.locator('.game-recap')).toHaveCount(0);
    await expect.poll(frames, { message: 'игра пошла' }).toBeGreaterThan(5);
  });

  test('«Игра остановилась» лёжа: заголовок и все кнопки на экране, «В библиотеку» — цель 44 px', async ({ page }) => {
    await page.route(/\/api\/play\/[^/]+\/trouble/, (route) => route.fulfill({ json: { ok: true } }));
    await page.route(/\/api\/game-trouble\//, (route) => route.fulfill({ json: { trouble: null } }));
    // Есть место «Где вышли» — третья кнопка, «Продолжить: <место>»
    await page.route(new RegExp(`/api/marks/${GAME}$`), (route) => route.fulfill({ json: [{ id: 'a1', kind: 'auto', why: 'exit', at: Date.now() - 60e3, map: 'Снежный перевал у старой пещеры за мельницей' }] }));
    const game = await start(page, { away: 0 });
    await page.setViewportSize({ width: 750, height: 342 });
    await game.evaluate(() => parent.postMessage({ type: 'rpg:crashed', message: "Cannot read property 'width' of undefined", plugin: 'YEP_MessageCore.js', line: 1204, engine: 'MV', scene: 'Scene_Map' }, '*'));
    const crash = page.locator('.game-crash');
    await expect(crash.locator('.game-crash-actions button')).toHaveCount(3);
    await expect(crash.getByRole('button', { name: /^Продолжить: Снежный перевал/ })).toBeVisible();
    const leave = crash.getByRole('button', { name: 'В библиотеку' });
    for (const loc of [crash.locator('#game-crash-title'), ...await crash.locator('button').all()]) expect(await inside(loc), await loc.innerText()).toBe(true);
    expect((await leave.boundingBox()).height).toBeGreaterThanOrEqual(44);
  });

  test('«назад»: закрывает «Ранее в игре», а не игру; с экрана «Игра остановилась» выходит сразу, даже если под ним осталась открытой панель игры', async ({ page }) => {
    await page.route(/\/api\/play\/[^/]+\/trouble/, (route) => route.fulfill({ json: { ok: true } }));
    await page.route(/\/api\/game-trouble\//, (route) => route.fulfill({ json: { trouble: null } }));
    const game = await start(page, { away: 12, text: 'Вы пришли в деревню у озера.', engine: 'x', note: '' });
    await expect(page.locator('.game-recap').getByRole('button', { name: 'Играть' })).toBeFocused();
    await page.goBack();
    await expect(page.locator('.game-recap')).toHaveCount(0);
    await expect(page.locator('.game-frame')).toHaveCount(1);
    expect(new URL(page.url()).searchParams.get('play')).toBe(GAME);
    await game.evaluate(() => {
      window.__rpgPanel.open({ owner: 'hints', leave() {} });
      parent.postMessage({ type: 'rpg:crashed', message: 'x', plugin: '', line: 0, engine: 'MV', scene: 'Scene_Map' }, '*');
    });
    await expect(page.locator('.game-crash')).toBeVisible();
    await page.goBack();
    await expect(page.locator('.game-frame')).toHaveCount(0);
    await expect(page.locator('.modal-content')).toBeVisible();
  });
});
