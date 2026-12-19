import { test, expect, openLibrary, openGame, openTab, settled } from '../fixtures.js';

// Окно игры после «порядка» 12.12.2026 (телефон 390): оценка и статус сразу, статус в один ряд и по-немецки; «Ещё» целиком на экране;
// записка «Без спойлеров» не ложится на лица «Кто есть кто»

const bare = { role: '', manner: '', face: null, pic: null, scenes: 0, found: 0, met: true, party: false, profile: '', start: [], full: [], refs: [], edited: [], gender: 'f', nameFrom: '', strip: [] };
const PEOPLE = Array.from({ length: 6 }, (_, i) => ({ ...bare, id: `a${i + 1}`, name: `Человек ${i + 1}`, src: `P${i}`, group: i ? 'scenes' : 'main', lead: i ? 0 : 1, cast: [`P${i}`], met: i < 3 }));

test.describe('окно игры: телефон, порядок', () => {
  test('оценка и статус — сразу над вкладками; статус в один ряд и по-немецки ничего не вылезает', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('rpg_lang', 'de'));
    // Шапка по-немецки — в библиотеку второй вкладкой, а не по слову «Библиотека»
    await page.goto('/');
    await page.locator('.nav-tab').nth(1).click();
    await page.locator('.library > .game-card').filter({ hasText: 'Starfall Inn' }).first().locator('.card-title').click();
    const quick = page.locator('.modal-content .mine-quick');
    await expect(quick.locator('.rating-star')).toHaveCount(5);
    const chips = quick.locator('.status-row .chip');
    await expect(chips).toHaveCount(4);
    const ys = await chips.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(new Set(ys).size).toBe(1);
    expect(await chips.evaluateAll((els) => els.every((e) => e.scrollWidth <= e.clientWidth + 1))).toBe(true);
    const [q, tabs] = await Promise.all([quick.boundingBox(), page.locator('.modal-tabs').boundingBox()]);
    expect(q.x + q.width).toBeLessThanOrEqual(390);
    expect(tabs.y).toBeGreaterThanOrEqual(q.y + q.height);
  });

  test('«Ещё»: сейвы, «Скачать игру» и «Удалить» — лист целиком на экране', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.modal-actions .modal-more-btn').tap();
    const list = page.locator('.modal-more-list');
    await expect(list.locator('.modal-more-item.danger')).toHaveText('Удалить игру');
    await settled(list);
    const box = await list.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize().height + 1);
    expect(await list.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    await expect(list.locator('.modal-more-item', { hasText: 'Поставить новую версию' })).toHaveCount(0);
  });

  test('записка «Без спойлеров» первого раза не ложится на лица', async ({ page }) => {
    await page.addInitScript(() => { localStorage.removeItem('mimikin_coach_seen'); localStorage.setItem('rpg_scenes_nospoil', '1'); });
    await page.route(/\/api\/people\/Starfall_Inn(\?.*)?$/, (route) => route.fulfill({ json: { people: PEOPLE, places: [], links: [], started: true, state: 'idle', done: 0, total: 0, engine: null, made: null, stale: false } }));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Кто есть кто');
    await expect(page.locator('.tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' })).toBeChecked();
    const note = page.locator('.coach[data-coach-note="nospoil"]');
    // Записка встаёт под переключателем; там лица — она ищет место над ним, а нет места — молчит до другого раза. Ни так, ни так
    // на лица она не ложится
    await page.waitForTimeout(2500);
    if (await note.count()) {
      const n = await note.boundingBox();
      const faces = await page.locator('.whois-face').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.bottom > 0 && r.top < innerHeight).map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height })));
      expect(faces.length).toBeGreaterThan(0);
      for (const f of faces) {
        const over = n.x < f.x + f.w && n.x + n.width > f.x && n.y < f.y + f.h && n.y + n.height > f.y;
        expect(over, JSON.stringify({ note: n, face: f })).toBe(false);
      }
    } else {
      // Пришла на «Подсказках» — под тем же переключателем
      await openTab(page, 'Подсказки');
      await expect(note).toBeVisible({ timeout: 6000 });
      const [n, sw] = await Promise.all([note.boundingBox(), page.locator('.tabs-nospoil').boundingBox()]);
      expect(n.y).toBeGreaterThanOrEqual(sw.y + sw.height - 1);
    }
    await expect(note).toContainText('Скрыто то, что вы ещё не встретили в игре');
  });
});
