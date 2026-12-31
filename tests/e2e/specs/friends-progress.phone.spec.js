import { test, expect, openLibrary } from '../fixtures.js';
import { mockFriends } from '../friendsMock.js';

// «Друзья в этой игре» на телефоне: стоймя (390 × 844) строка от 44 px и без ухода за край, боком (844 × 390) раздел открыт под «Моя игра»;
// у вариантов «Выборов» имена переносятся под текст и не выходят за край
const TITLE = 'Ember & Frost';
const SHOT = 'e2e/report';
const PICKS = { people: ['Анна', 'Ваня', 'Боря', 'Ира'], picks: { 'm3e5p0:4': { 0: [0], 1: [0, 1, 2, 3] } } };

const box = async (loc) => { const b = await loc.boundingBox(); expect(b).toBeTruthy(); return b; };
const noSideScroll = (loc) => loc.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
async function openOwnGame(page) {
  await openLibrary(page);
  await page.locator('.library > .game-card', { hasText: TITLE }).tap();
  await expect(page.locator('#modal-title')).toHaveText(TITLE);
}

test.describe('телефон: друзья в этой игре', () => {
  test('стоймя: строка от 44 px, список умещается; боком раздел открыт сразу', async ({ page }) => {
    await mockFriends(page, { share: 'on', picks: PICKS });
    await openOwnGame(page);
    const fold = page.locator('.friends-fold');
    await expect(fold).toBeVisible();
    expect((await box(fold)).height).toBeGreaterThanOrEqual(44);
    expect((await box(fold)).x + (await box(fold)).width).toBeLessThanOrEqual(390 + 1);
    await fold.tap();
    const list = page.locator('#modal-friends');
    await expect(list).toBeVisible();
    expect(await noSideScroll(list)).toBe(true);
    const lb = await box(list);
    expect(lb.x).toBeGreaterThanOrEqual(-1);
    expect(lb.x + lb.width).toBeLessThanOrEqual(390 + 1);
    await list.screenshot({ path: `${SHOT}/friends-phone-list.png` });
    // Боком: строки нет, раздел открыт под «Моя игра»
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(fold).toBeHidden();
    await expect(list).toBeVisible();
    await expect(page.locator('#modal-friends-title')).toBeVisible();
    expect(await noSideScroll(list)).toBe(true);
    await page.screenshot({ path: `${SHOT}/friends-phone-landscape.png` });
  });

  test('«Выборы»: имена у ответов не выходят за край и не рвут ответ ни стоймя, ни боком', async ({ page }) => {
    await mockFriends(page, { share: 'on', picks: PICKS });
    await openOwnGame(page);
    // «Выборы» — отбор во вкладке «Путь» (карта выборов)
    await page.locator('.modal-tab', { hasText: 'Путь' }).tap();
    await page.locator('.path-chips .chip', { hasText: 'Выборы' }).tap();
    const who = page.locator('.br-who');
    await expect(who).toHaveCount(2);
    for (const w of await who.all()) {
      const b = await box(w);
      expect(b.x + b.width).toBeLessThanOrEqual(390 + 1);
    }
    await expect.poll(() => page.locator('.br-ans').first().evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.locator('.br-q').first().screenshot({ path: `${SHOT}/friends-phone-choices.png` });
    await page.setViewportSize({ width: 844, height: 390 });
    for (const w of await who.all()) {
      const b = await box(w);
      expect(b.x + b.width).toBeLessThanOrEqual(844 + 1);
    }
    // Имена и «в прохождении 1» отбирали у ответа всё место, и «Да» рвалось по буквам в столбик: ответ — одной строкой, имена ниже
    const lines = await page.locator('.br-a').evaluateAll((els) => els.map((el) => {
      const r = document.createRange();
      r.selectNode([...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE));
      return r.getClientRects().length;
    }));
    expect(lines).toEqual([1, 1, 1]);
    await page.locator('.br-q').first().screenshot({ path: `${SHOT}/friends-phone-choices-landscape.png` });
  });
});
