import { test, expect, openLibrary, settled } from '../fixtures.js';
import { GAME, mockMail, pic, rec } from '../friendMailMock.js';

// Советы и картинки друзьям на телефоне (390 × 844) и боком (844 × 390): карточка «От друзей» умещается, ряд ответов переносится без
// ухода за край, окно «Посоветовать» — лист, который листается и достаётся пальцем, лента картинок в окне игры листается вбок;
// цели от 44 px. Анна — просто человек в библиотеке (ей входить не нужно); ящик владельца подставлен (friendMailMock.js)
const TITLE = 'Ember & Frost';
const ANNA = 'Анна';
const SHOT = 'e2e/report';
const personId = async (page, name) => (await (await page.request.get('/api/users')).json()).find((p) => p.name === name)?.id;

// Новый человек — сразу с паролем остальных файлов (ghost-pass-1): база у тестов общая, и следующий файл входит за него с этим паролем
async function settle(playwright, baseURL, name) {
  const ctx = await playwright.request.newContext({ baseURL });
  try {
    expect((await ctx.post('/api/login', { data: { username: name, password: 'temp-pass-1' } })).ok()).toBeTruthy();
    expect((await ctx.post('/api/account/password', { data: { current: 'temp-pass-1', next: 'ghost-pass-1' } })).ok()).toBeTruthy();
  } finally { await ctx.dispose(); }
}

test.beforeEach(async ({ page, playwright, baseURL }) => {
  const made = await page.request.post('/api/users', { data: { name: ANNA, shown: ANNA, password: 'temp-pass-1' } });
  if (made.ok()) await settle(playwright, baseURL, ANNA);
  else {
    const id = await personId(page, ANNA);
    if (id) expect((await page.request.post(`/api/users/${id}/state`, { data: { state: '' } })).ok()).toBeTruthy();
  }
});
test.afterEach(async ({ page }) => {
  const id = await personId(page, ANNA).catch(() => null);
  if (id) await page.request.post(`/api/users/${id}/state`, { data: { state: 'removed' } }).catch(() => {});
});

const box = async (loc) => { const b = await loc.boundingBox(); expect(b).toBeTruthy(); return b; };
const fits = async (loc, width) => {
  const b = await box(loc);
  expect(b.x).toBeGreaterThanOrEqual(-1);
  expect(b.x + b.width).toBeLessThanOrEqual(width + 1);
};
const noSideScroll = (loc) => loc.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);

async function openOwnGame(page, title = TITLE) {
  await openLibrary(page);
  await page.locator('.library > .game-card', { hasText: title }).tap();
  await expect(page.locator('#modal-title')).toHaveText(title);
}

test.describe('телефон: советы и картинки друзьям', () => {
  test('карточка «От друзей» умещается, ответы — от 44 px и без ухода за край; боком то же', async ({ page }) => {
    await mockMail(page, { recs: [rec('r1', { line: 'Очень длинная пара слов о том, чем хороша эта игра, чтобы строка не поместилась в одну линию на узком экране' })], pics: [] });
    await page.goto('/');
    const tab = page.locator('.shelf-tab', { hasText: 'От друзей' });
    await expect(tab).toBeVisible();
    const card = page.locator('.friend-card');
    await expect(card).toBeVisible();
    await fits(card, 390);
    const b = await box(card);
    expect(b.width).toBeLessThanOrEqual(390 * 0.83 + 2);
    expect(await noSideScroll(card)).toBe(true);
    for (const a of await card.locator('.fc-answer').all()) expect((await box(a)).height).toBeGreaterThanOrEqual(44);
    // Строка слов — не больше двух линий
    const line = await box(card.locator('.fc-line'));
    expect(line.height).toBeLessThanOrEqual(2 * 1.4 * 14);
    await page.locator('.switch-shelf').screenshot({ path: `${SHOT}/friendmail-phone-card.png` });
    // Боком
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(card).toBeVisible();
    await fits(card, 844);
    expect(await noSideScroll(card)).toBe(true);
    await page.locator('.switch-shelf').screenshot({ path: `${SHOT}/friendmail-phone-card-landscape.png` });
  });

  test('окно «Посоветовать» — лист на всю ширину: людей и поле достаёт палец, кнопка от 44 px; боком листается', async ({ page }) => {
    // Другая игра, чем в соседних файлах: совет на человека и игру — один раз, а в «Ember & Frost» Анна уже ответила
    await openOwnGame(page, 'Clockwork Vale');
    await page.locator('.modal-content .modal-more-btn').tap();
    // «Посоветовать» — на странице «Вместе…» меню «⋯»
    await page.locator('.modal-more-list .act-people').tap();
    await page.locator('.modal-content .act-recommend').tap();
    const sheet = page.locator('[data-friend-send="recommend"]');
    await expect(sheet).toBeVisible();
    await settled(sheet);
    const s = await box(sheet);
    expect(s.width).toBeGreaterThanOrEqual(388);
    expect(s.y + s.height).toBeLessThanOrEqual(page.viewportSize().height + 1);
    const row = sheet.locator('.fs-row', { hasText: ANNA });
    expect((await box(row)).height).toBeGreaterThanOrEqual(44);
    await row.locator('.fs-pick').tap();
    const input = sheet.locator('[data-fm="line"]');
    expect((await box(input)).height).toBeGreaterThanOrEqual(44);
    expect(await input.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
    const go = sheet.locator('[data-fm="send"]');
    await go.scrollIntoViewIfNeeded();
    expect((await box(go)).height).toBeGreaterThanOrEqual(44);
    await page.screenshot({ path: `${SHOT}/friendmail-phone-sheet.png` });
    // Боком: окно не выше экрана, листается внутри, кнопка достаётся
    await page.setViewportSize({ width: 844, height: 390 });
    const l = await box(sheet);
    expect(l.y).toBeGreaterThanOrEqual(-1);
    expect(l.y + l.height).toBeLessThanOrEqual(390 + 1);
    await go.scrollIntoViewIfNeeded();
    const g = await box(go);
    expect(g.y + g.height).toBeLessThanOrEqual(390 + 1);
    await page.screenshot({ path: `${SHOT}/friendmail-phone-sheet-landscape.png` });
  });

  test('лента картинок в окне игры листается вбок, «Убрать» от 44 px; кадр под замком закрыт', async ({ page }) => {
    await page.addInitScript((game) => { try { localStorage.setItem(`rpg_scenes_nospoil_game:${game}`, '1'); } catch { /* без хранилища */ } }, GAME);
    const pics = [pic('p1', { caption: 'Первая' }), pic('p2', { kind: 'frame', thumb: `/api/gallery/${GAME}/thumb?f=a.png`, full: `/api/gallery/${GAME}/image?f=a.png`, caption: 'Кадр с подписью подлиннее' }),
      pic('p3'), pic('p4', { hidden: true, thumb: undefined, full: undefined }), pic('p5')];
    await mockMail(page, { recs: [], pics });
    await openOwnGame(page);
    const notice = page.locator('.game-notice.friend');
    await expect(notice).toContainText('делится картинками: 5');
    await fits(notice, 390);
    await notice.getByRole('button', { name: 'Посмотреть' }).tap();
    const strip = page.locator('.fm-strip');
    await expect(strip.locator('.fm-item')).toHaveCount(5);
    expect(await strip.evaluate((el) => el.scrollWidth > el.clientWidth + 20)).toBe(true);
    const sb = await box(strip);
    expect(sb.x + sb.width).toBeLessThanOrEqual(391);
    expect((await box(strip.locator('[data-fm="remove"]').first())).height).toBeGreaterThanOrEqual(44);
    expect((await box(strip.locator('.fm-tile').first())).width).toBeGreaterThanOrEqual(100);
    await expect(strip.locator('[data-fm="spoil"]')).toHaveCount(1);
    await page.screenshot({ path: `${SHOT}/friendmail-phone-strip.png` });
    // Сдвинули ленту — страница не уехала вбок
    await strip.evaluate((el) => { el.scrollLeft = 200; });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(strip).toBeVisible();
    await page.screenshot({ path: `${SHOT}/friendmail-phone-strip-landscape.png` });
  });
});
