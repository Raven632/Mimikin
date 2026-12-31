import { test, expect } from '../fixtures.js';
import { mockScene, openScene, pressRow } from '../scene.js';

// Игра убрала картинку, а разговор идёт (шаг gone): прежняя картинка остаётся, приглушённая наполовину, новая — сразу яркая
const say = (text) => ({ k: 'say', who: '', text });
const files = ['pic0.png', 'pic1.png', 'f1.png', 'f2.png'];
const STEPS = [{ k: 'pic', i: 0 }, say('Line 1'), { k: 'gone' }, say('Line 2'), say('Line 3'), { k: 'pic', i: 1 }, say('Line 4'),
  { k: 'pic', i: 2 }, { k: 'anim', f: [2, 3], d: [6, 6], loop: true }, say('Line 5'), { k: 'gone' }, say('Line 6'), { k: 'pic', i: 0 }, say('Line 7')];
const dim = (page) => page.locator('.scene-gone').evaluate((el) => +getComputedStyle(el).opacity);
const still = (page) => page.locator('.scene-pic:not(.scene-anim)');

test.describe('плеер сцены: игра убрала картинку', () => {
  test('вперёд, назад и полоса: прежняя картинка темнеет наполовину, новая сразу светлая; текст и сердечко на месте', async ({ page }) => {
    await mockScene(page, { scene: () => ({ files, steps: STEPS }) });
    await openScene(page);
    const text = page.locator('.scene-text');
    const go = async (key, want) => { await page.keyboard.press(key); await expect(text).toHaveText(want); };
    await expect(text).toHaveText('Line 1');
    await pressRow(page, 'Текст сразу');
    expect(await dim(page)).toBe(0);
    await go('ArrowRight', 'Line 2');
    await expect.poll(() => dim(page)).toBe(0.5);
    await expect(still(page)).toHaveAttribute('src', /pic0\.png/);
    // Слой — под текстом: реплика и панель нажимаются, их ничего не накрывает
    expect(await text.evaluate((el) => { const r = el.getBoundingClientRect(); return !!document.elementFromPoint(r.x + 5, r.y + 5)?.closest('.scene-box'); })).toBe(true);
    await expect(page.locator('.scene-bar .gallery-fav')).toBeVisible();
    // Новая картинка — без хода обратно: светлая с первого же кадра с ней
    await go('ArrowRight', 'Line 3');
    await page.evaluate(() => {
      window.__dim = [];
      const look = () => { const img = document.querySelector('.scene-pic:not(.scene-anim)'); if (/pic1/.test(img?.src || '')) window.__dim.push(+getComputedStyle(document.querySelector('.scene-gone')).opacity); requestAnimationFrame(look); };
      look();
    });
    await go('ArrowRight', 'Line 4');
    await expect.poll(() => page.evaluate(() => window.__dim.length)).toBeGreaterThan(2);
    expect(await page.evaluate(() => Math.max(...window.__dim))).toBe(0);
    // Назад — снова приглушённая прежняя, сразу; ещё назад — светлая
    await go('ArrowLeft', 'Line 3');
    await expect(still(page)).toHaveAttribute('src', /pic0\.png/);
    await expect.poll(() => dim(page)).toBe(0.5);
    await go('ArrowLeft', 'Line 2');
    await go('ArrowLeft', 'Line 1');
    await expect.poll(() => dim(page)).toBe(0);
    // Полоса: конец сцены — светлая, реплика 6 — приглушённый кадр анимации, и она стоит
    const seek = page.locator('.scene-seek .seek-line');
    await seek.focus();
    await page.keyboard.press('End');
    await expect(text).toHaveText('Line 7');
    await expect.poll(() => dim(page)).toBe(0);
    await go('ArrowLeft', 'Line 6');
    await expect.poll(() => dim(page)).toBe(0.5);
    await expect(still(page)).toHaveAttribute('src', /f1\.png/);
    await expect(page.locator('.scene-stage')).not.toHaveClass(/animating/);
    // Полосу тянут и держат на реплике 3 (2 из 6 шагов): картинка под пальцем — тоже приглушённая; на реплике 4 — светлая
    const bar = await seek.boundingBox();
    const y = bar.y + bar.height / 2;
    await page.mouse.move(bar.x + bar.width * 0.9, y);
    await page.mouse.down();
    await page.mouse.move(bar.x + (bar.width * 2) / 6, y, { steps: 4 });
    await expect(text).toHaveText('Line 3');
    await expect(still(page)).toHaveAttribute('src', /pic0\.png/);
    await expect.poll(() => dim(page)).toBe(0.5);
    await page.mouse.move(bar.x + (bar.width * 3) / 6, y, { steps: 4 });
    await expect(still(page)).toHaveAttribute('src', /pic1\.png/);
    await expect.poll(() => dim(page)).toBe(0);
    await page.mouse.up();
    await expect(text).toHaveText('Line 4');
  });

  test('анимация: замирает на своём кадре и темнеет; «меньше движения» — темнеет сразу', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mockScene(page, { scene: () => ({ files, steps: STEPS.slice(7) }) });
    await openScene(page);
    const text = page.locator('.scene-text');
    await expect(text).toHaveText('Line 5');
    await expect(page.locator('.scene-stage')).toHaveClass(/animating/, { timeout: 5000 });
    await page.keyboard.press('ArrowRight');
    await expect(text).toHaveText('Line 6');
    expect(await page.locator('.scene-gone').evaluate((el) => [el.style.transition, getComputedStyle(el).opacity])).toEqual(['none', '0.5']);
    // Кадр тот же и через десяток кадров игры
    const layer = page.locator('.scene-anim').first();
    const src = await layer.getAttribute('src');
    expect(src).toMatch(/f[12]\.png/);
    await page.evaluate(() => new Promise((done) => { let n = 0; const step = () => (++n > 30 ? done() : requestAnimationFrame(step)); step(); }));
    expect(await layer.getAttribute('src')).toBe(src);
    await page.keyboard.press('ArrowRight');
    await expect(text).toHaveText('Line 7');
    await expect(still(page)).toHaveAttribute('src', /pic0\.png/);
    await expect.poll(() => dim(page)).toBe(0);
    await expect(page.locator('.scene-stage')).not.toHaveClass(/animating/);
  });

  test('на приглушённой картинке: язык, увеличение и «Без текста» её не трогают; «Авто» доводит до новой — она светлая; пропуск — до конца', async ({ page }) => {
    const scene = (url) => {
      const lang = url.searchParams.get('lang') === 'en' ? 'en' : 'ja';
      const steps = STEPS.slice(0, 7).map((x) => (x.k === 'say' && lang === 'en' ? { ...x, text: `${x.text} en` } : x));
      return { files, steps: [...steps, say('Line 5'), { k: 'gone' }, say('Last')], lang, langs: [{ code: 'ja', orig: true }, { code: 'en', n: 4 }] };
    };
    await mockScene(page, { scene });
    await openScene(page);
    const text = page.locator('.scene-text');
    await expect(text).toHaveText('Line 1');
    await pressRow(page, 'Текст сразу');
    await page.keyboard.press('ArrowRight');
    await expect(text).toHaveText('Line 2');
    await expect.poll(() => dim(page)).toBe(0.5);
    await page.keyboard.press('KeyL');
    await expect(text).toHaveText('Line 2 en');
    expect(await dim(page)).toBe(0.5);
    await expect(still(page)).toHaveAttribute('src', /pic0\.png/);
    await page.keyboard.press('+');
    await page.keyboard.press('KeyV');
    await expect(text).toHaveCount(0);
    expect(await dim(page)).toBe(0.5);
    // «Авто» листает само: через реплику — новая картинка, светлая
    await page.keyboard.press('KeyV');
    await page.keyboard.press('KeyA');
    await expect(text).toHaveText('Line 4 en', { timeout: 20_000 });
    await expect(still(page)).toHaveAttribute('src', /pic1\.png/);
    expect(await dim(page)).toBe(0);
    await page.keyboard.press('KeyA');
    // Пропуск мимо убранной картинки — до конца, она темнеет сразу
    await page.keyboard.down('Control');
    await expect(page.locator('.scene-end')).toBeVisible();
    await page.keyboard.up('Control');
    expect(await page.locator('.scene-gone').evaluate((el) => [el.style.transition, getComputedStyle(el).opacity])).toEqual(['none', '0.5']);
  });
});
