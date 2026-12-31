import { test, expect } from '../fixtures.js';
import { mockScene, openScene, pressRow } from '../scene.js';

// Движение картинки (поле mv шага pic): слой над готовым кадром ведёт к нему за время игры и сам снимается; любой переход оставляет
// готовый кадр. Время движения здесь — часами самой анимации (currentTime), а не ожиданием
const say = (text) => ({ k: 'say', who: '', text });
const files = ['pic0.png', 'pic1.png', 'f1.png', 'f2.png'];
const LONG = 3600;   // минута: движение не кончится, пока тест на него смотрит
const layers = (page) => page.locator('.scene-move');
const still = (page) => page.locator('.scene-stage > .scene-pic:not(.scene-anim)');
const text = (page) => page.locator('.scene-text');
const go = async (page, key, want) => { await page.keyboard.press(key); await expect(text(page)).toHaveText(want); };
// Поставить движение на долю k его времени и прочесть, что видно: прозрачность слоя и место картинки в нём
const at = (page, k, n = 0) => layers(page).nth(n).evaluate((el, q) => {
  const [run] = el.getAnimations({ subtree: true });
  run.pause();
  run.currentTime = run.effect.getComputedTiming().duration * q;
  const ride = el.querySelector('.scene-ride');
  const m = new DOMMatrix(ride ? getComputedStyle(ride).transform : 'none');
  const W = ride ? ride.offsetWidth : 1;
  const round = (v) => Math.round(v * 100) / 100;
  return { op: round(+getComputedStyle(ride || el).opacity), x: round(m.e / W), z: round(m.a), ms: run.effect.getComputedTiming().duration };
}, k);
const finish = (page) => layers(page).first().evaluate((el) => el.getAnimations({ subtree: true }).forEach((a) => a.finish()));
const open = async (page, steps) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await mockScene(page, { scene: () => ({ files, steps }) });
  await openScene(page);
  await expect(text(page)).toHaveText('Line 1');
  await pressRow(page, 'Текст сразу');
};

test.describe('плеер сцены: движение картинки', () => {
  test('проявление: прежний кадр растворяется в готовом за время игры, реплика без ожидания идёт под ним; назад и вперёд — сразу готовый кадр', async ({ page }) => {
    await open(page, [{ k: 'pic', i: 0 }, say('Line 1'), { k: 'pic', i: 1, mv: { d: LONG } }, say('Line 2'), say('Line 3'), { k: 'pic', i: 0 }, say('Line 4')]);
    await expect(layers(page)).toHaveCount(0);
    await go(page, 'ArrowRight', 'Line 2');
    // Готовый кадр уже стоит, над ним — прежний
    await expect(still(page)).toHaveAttribute('src', /pic1\.png/);
    await expect(layers(page).locator('img')).toHaveAttribute('src', /pic0\.png/);
    expect(await at(page, 0.25)).toMatchObject({ op: 0.75, ms: 60_000 });
    // Слой касаний не ловит и лежит под текстом
    expect(await text(page).evaluate((el) => { const r = el.getBoundingClientRect(); return !!document.elementFromPoint(r.x + 5, r.y + 5)?.closest('.scene-box'); })).toBe(true);
    // Следующая реплика той же картинки движение не обрывает, другая картинка — снимает
    await go(page, 'ArrowRight', 'Line 3');
    await expect(layers(page)).toHaveCount(1);
    await go(page, 'ArrowRight', 'Line 4');
    await expect(layers(page)).toHaveCount(0);
    await expect(still(page)).toHaveAttribute('src', /pic0\.png/);
    await go(page, 'ArrowLeft', 'Line 3');
    await expect(still(page)).toHaveAttribute('src', /pic1\.png/);
    await expect(layers(page)).toHaveCount(0);
    // Назад посреди движения: на строке до него — прежняя картинка целиком
    await go(page, 'ArrowLeft', 'Line 2');
    await go(page, 'ArrowLeft', 'Line 1');
    await go(page, 'ArrowRight', 'Line 2');
    await expect(layers(page)).toHaveCount(1);
    await go(page, 'ArrowLeft', 'Line 1');
    await expect(layers(page)).toHaveCount(0);
    await expect(still(page)).toHaveAttribute('src', /pic0\.png/);
    // Доиграло само — слоя нет, стоит готовый кадр
    await go(page, 'ArrowRight', 'Line 2');
    await expect(layers(page)).toHaveCount(1);
    await finish(page);
    await expect(layers(page)).toHaveCount(0);
    await expect(still(page)).toHaveAttribute('src', /pic1\.png/);
    // «Авто» движение не ждёт и не обрывает: листает дальше, а другая картинка его снимает
    await go(page, 'ArrowLeft', 'Line 1');
    await go(page, 'ArrowRight', 'Line 2');
    await expect(layers(page)).toHaveCount(1);
    await page.keyboard.press('KeyA');
    await expect(text(page)).toHaveText('Line 4', { timeout: 20_000 });
    await expect(layers(page)).toHaveCount(0);
    await expect(still(page)).toHaveAttribute('src', /pic0\.png/);
  });

  test('ход: картинка едет с места в игре на своё; игра ждёт — реплика ждёт, нажатие ставит готовый кадр; туда и обратно картинка между ходами стоит там, где её оставил ход', async ({ page }) => {
    // Пауза игры здесь сама не кончается (плеер ждёт не дольше 6 с) — только нажатием: тест не зависит от скорости машины
    await page.addInitScript(() => { const real = window.setTimeout; window.setTimeout = (fn, ms, ...rest) => real(fn, ms === 6000 ? 2 ** 30 : ms, ...rest); });
    await open(page, [{ k: 'pic', i: 0 }, say('Line 1'),
      { k: 'pic', i: 1, mv: { d: LONG, at: [0.5, 0, 2, 2] } }, { k: 'wait', n: LONG }, say('Line 2'),
      { k: 'pic', i: 1, mv: { d: 6, at: [0, 0, 1, 1], to: [-0.5, -0.5, 2, 2] } }, { k: 'wait', n: 60 }, { k: 'pic', i: 1, mv: { d: LONG, at: [-0.5, -0.5, 2, 2] } }, say('Line 3')]);
    await page.keyboard.press('ArrowRight');
    await expect(layers(page)).toHaveCount(1);
    expect(await at(page, 0)).toMatchObject({ x: 0.5, z: 2 });
    expect(await at(page, 0.5)).toMatchObject({ x: 0.25, z: 1.5 });
    // Рамка хода — ровно готовый кадр под ним: в конце картинка не скачет
    await expect.poll(() => page.evaluate(() => {
      const img = document.querySelector('.scene-stage > .scene-pic:not(.scene-anim)');
      const r = document.querySelector('.scene-move .scene-screen').getBoundingClientRect();
      const b = img.getBoundingClientRect();
      const k = Math.min(b.width / img.naturalWidth, b.height / img.naturalHeight);
      return Math.max(Math.abs(r.width - img.naturalWidth * k), Math.abs(r.height - img.naturalHeight * k), Math.abs(r.x + r.width / 2 - b.x - b.width / 2), Math.abs(r.y + r.height / 2 - b.y - b.height / 2)) < 1;
    })).toBe(true);
    await expect(text(page)).toHaveCount(0);
    await go(page, 'ArrowRight', 'Line 2');
    await expect(layers(page)).toHaveCount(0);
    await expect(still(page)).toHaveAttribute('src', /pic1\.png/);
    // Первый ход кончился не на месте — картинка так и стоит, пока не пойдёт второй; одна
    await page.evaluate(() => {
      window.__z = [];
      window.__rides = new Set();
      const look = () => { const list = document.querySelectorAll('.scene-ride'); for (const el of list) window.__rides.add(el); if (list.length || window.__z.length) window.__z.push(list.length); requestAnimationFrame(look); };
      look();
    });
    await go(page, 'ArrowRight', 'Line 3');
    await expect(layers(page)).toHaveCount(1);
    expect(await at(page, 0)).toMatchObject({ x: -0.5, z: 2 });
    expect([...new Set(await page.evaluate(() => window.__z))]).toEqual([1]);
    // Второй ход — на той же картинке, а не на новой: короткие ходы подряд (тряска) телефон не нагружают
    expect(await page.evaluate(() => window.__rides.size)).toBe(1);
    await finish(page);
    await expect(layers(page)).toHaveCount(0);
  });

  test('вместе с приглушённой картинкой и затемнением: новая проявляется из приглушённой, погасшая темнеет за время игры, чёрный экран — над движением', async ({ page }) => {
    const gone = () => page.locator('.scene-gone').evaluate((el) => [el.style.opacity, el.style.transition]);
    await open(page, [{ k: 'pic', i: 0 }, say('Line 1'), { k: 'gone', d: 120 }, say('Line 2'), { k: 'pic', i: 1, mv: { d: LONG } }, say('Line 3'),
      { k: 'fx', t: 'fade', o: 1, n: 1 }, { k: 'pic', i: 0, mv: { d: LONG } }, say('Line 4'), { k: 'fx', t: 'fade', o: 0, n: 1 }, { k: 'gone' }, say('Line 5')]);
    await go(page, 'ArrowRight', 'Line 2');
    expect(await gone()).toEqual(['0.5', 'opacity 2000ms linear']);
    await go(page, 'ArrowRight', 'Line 3');
    await expect(layers(page)).toHaveCount(1);
    expect((await gone())[0]).toBe('0');
    await expect(layers(page).locator('img')).toHaveCSS('opacity', '0.5');
    // Второе растворение поверх первого: снизу новое, сверху — то, что началось раньше
    await go(page, 'ArrowRight', 'Line 4');
    await expect(layers(page)).toHaveCount(2);
    await expect(layers(page).nth(0).locator('img')).toHaveAttribute('src', /pic1\.png/);
    await expect(layers(page).nth(1).locator('img')).toHaveAttribute('src', /pic0\.png/);
    expect(await page.evaluate(() => { const f = document.querySelector('.scene-fade'); return !!(document.querySelector('.scene-move').compareDocumentPosition(f) & Node.DOCUMENT_POSITION_FOLLOWING); })).toBe(true);
    // Картинку убрали посреди движения — готовый кадр, приглушённый
    await go(page, 'ArrowRight', 'Line 5');
    await expect(layers(page)).toHaveCount(0);
    await expect(still(page)).toHaveAttribute('src', /pic0\.png/);
    expect((await gone())[0]).toBe('0.5');
  });

  test('анимация после движения — без слоя над ней; пропуск и «Меньше движения» — сразу готовый кадр', async ({ page }) => {
    const steps = [{ k: 'pic', i: 0 }, say('Line 1'), { k: 'pic', i: 1, mv: { d: LONG } }, say('Line 2'),
      { k: 'pic', i: 2, mv: { d: LONG } }, { k: 'anim', f: [2, 3], d: [6, 6], loop: true }, say('Line 3'), { k: 'pic', i: 0, mv: { d: LONG } }, say('Line 4')];
    await open(page, steps);
    await go(page, 'ArrowRight', 'Line 2');
    await expect(layers(page)).toHaveCount(1);
    await go(page, 'ArrowRight', 'Line 3');
    await expect(page.locator('.scene-stage')).toHaveClass(/animating/);
    await expect(layers(page)).toHaveCount(0);
    // Из анимации картинка проявляется с её кадра
    await go(page, 'ArrowRight', 'Line 4');
    await expect(layers(page).locator('img')).toHaveAttribute('src', /f[12]\.png/);
    await go(page, 'ArrowLeft', 'Line 3');
    // Пропуск (Ctrl держат) посреди движения: снимает его и доходит до конца, новых слоёв по дороге нет
    await go(page, 'ArrowLeft', 'Line 2');
    await go(page, 'ArrowLeft', 'Line 1');
    await go(page, 'ArrowRight', 'Line 2');
    await expect(layers(page)).toHaveCount(1);
    await page.evaluate(() => {
      window.__moves = [];
      const look = () => { window.__moves.push(document.querySelectorAll('.scene-move').length); requestAnimationFrame(look); };
      look();
    });
    await page.keyboard.down('Control');
    await expect(page.locator('.scene-end')).toBeVisible();
    await page.keyboard.up('Control');
    // Сначала — прежний слой, потом ни одного
    expect(await page.evaluate(() => window.__moves.filter((n, k, all) => n !== all[k - 1]))).toEqual([1, 0]);
    // «Меньше движения»
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await go(page, 'ArrowLeft', 'Line 4');
    await go(page, 'ArrowLeft', 'Line 3');
    await go(page, 'ArrowRight', 'Line 4');
    await expect(still(page)).toHaveAttribute('src', /pic0\.png/);
    await expect(layers(page)).toHaveCount(0);
  });
});
