import { test, expect, openGame, apiGames, openTogether, settled } from '../fixtures.js';
import { installStubEngine } from '../ghostEngine.js';

// «Сейчас здесь» и приглашения на телефоне (390 × 844): число на знаке не лежит на значке очереди и точке новостей, окно «Вместе» —
// лист снизу, его строки и кнопки не ниже 44 px, окно приглашения листает и достаётся пальцем, полоса внизу невысокая (× в строке с названием), плашка поверх игры не закрывает
// середину экрана. Владелец — телефон, Анна — компьютер (в её окне зовёт она). Для других владелец — «#1»
const FRAME = '.game-frame iframe';
const GAME = 'Ember & Frost';
const ANNA = 'Анна';
const OWNER = '#1';
const SHOT = 'e2e/report';

async function person(page, browser, baseURL, name) {
  const made = await page.request.post('/api/users', { data: { name, shown: name, password: 'temp-pass-1' } });
  const ctx = await browser.newContext({ baseURL, locale: 'ru-RU', reducedMotion: 'reduce', viewport: { width: 960, height: 760 } });
  if (made.ok()) {
    expect((await ctx.request.post('/api/login', { data: { username: name, password: 'temp-pass-1' } })).ok()).toBeTruthy();
    expect((await ctx.request.post('/api/account/password', { data: { current: 'temp-pass-1', next: 'ghost-pass-1' } })).ok()).toBeTruthy();
  } else {
    const id = await personId(page, name);
    if (id) expect((await page.request.post(`/api/users/${id}/state`, { data: { state: '' } })).ok()).toBeTruthy();
    expect((await ctx.request.post('/api/login', { data: { username: name, password: 'ghost-pass-1' } })).ok()).toBeTruthy();
  }
  return ctx;
}
const personId = async (page, name) => (await (await page.request.get('/api/users')).json()).find((p) => p.name === name)?.id;
test.afterEach(async ({ page }) => {
  const id = await personId(page, ANNA).catch(() => null);
  if (id) await page.request.post(`/api/users/${id}/state`, { data: { state: 'removed' } }).catch(() => {});
});

async function openLib(page) {
  await page.goto('/');
  await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
  await expect(page.locator('.library > .game-card').first()).toBeVisible();
}
const box = async (loc) => { const b = await loc.boundingBox(); expect(b).toBeTruthy(); return b; };

test.describe('телефон: сейчас здесь и приглашения', () => {
  test('число на знаке, «Вместе» — лист снизу со строками от 44 px, окно приглашения листает и достаётся пальцем', async ({ page, browser, baseURL }) => {
    test.setTimeout(120_000);
    const anna = await person(page, browser, baseURL, ANNA);
    const apage = await anna.newPage();
    try {
      await openLib(apage);
      await openLib(page);
      const btn = page.locator('.header-menu-btn');
      const chip = btn.locator('.here-n');
      await expect(chip).toHaveText('1', { timeout: 15_000 });
      const b = await box(btn);
      const c = await box(chip);
      // Правый нижний угол знака: внутри кнопки по горизонтали и в нижней половине
      expect(c.x + c.width / 2).toBeGreaterThan(b.x + b.width / 2);
      expect(c.y + c.height / 2).toBeGreaterThan(b.y + b.height / 2);
      await page.screenshot({ path: `${SHOT}/here-phone-chip.png`, clip: { x: 0, y: 0, width: 390, height: 120 } });

      await btn.tap();
      await page.locator('.header-menu-item', { hasText: 'Вместе' }).tap();
      const hub = page.locator('[data-together-hub]');
      await expect(hub).toBeVisible();
      // Лист снизу во всю ширину, с ручкой; «Открыть на телефоне» на самом телефоне нет
      const h = await box(hub);
      expect(h.width).toBeGreaterThanOrEqual(388);
      expect(h.y + h.height).toBeGreaterThanOrEqual(page.viewportSize().height - 1);
      await expect(hub.locator('.sheet-handle')).toBeVisible();
      await expect(hub.locator('[data-hub="phone"]')).toBeHidden();
      const row = hub.locator('.here-row', { hasText: ANNA });
      await expect(row).toBeVisible();
      expect((await box(row)).height).toBeGreaterThanOrEqual(44);
      const invite = row.getByRole('button', { name: 'Позвать' });
      expect((await box(invite)).height).toBeGreaterThanOrEqual(44);
      await page.screenshot({ path: `${SHOT}/here-phone-hub.png` });
      await invite.tap();

      const sheet = page.locator('[data-invite-sheet]');
      await expect(sheet).toBeVisible();
      await settled(sheet);
      const s = await box(sheet);
      expect(s.width).toBeGreaterThanOrEqual(388);
      expect(s.y + s.height).toBeLessThanOrEqual(844 + 1);
      // Список игр листается внутри окна, кнопка достаётся: выбрали игру — «Позвать» доступна
      const game = sheet.locator('.inv-game').first();
      expect((await box(game)).height).toBeGreaterThanOrEqual(44);
      await game.tap();
      const go = sheet.getByRole('button', { name: 'Позвать' });
      await go.scrollIntoViewIfNeeded();
      expect((await box(go)).height).toBeGreaterThanOrEqual(44);
      await page.screenshot({ path: `${SHOT}/here-phone-sheet.png` });
      await go.tap();

      // У Анны полоса; у владельца «Показано» в окне
      await expect(apage.locator('.inv-bar')).toContainText(`${OWNER} зовёт играть рядом:`, { timeout: 10_000 });
      await expect(sheet.locator('.inv-who .inv-st')).toHaveText('Показано', { timeout: 15_000 });
    } finally { await anna.close(); }
  });

  test('полоса внизу библиотеки: × в строке с названием, «Открыть» второй строкой; плашка поверх игры не закрывает середину экрана', async ({ page, browser, baseURL }) => {
    test.setTimeout(180_000);
    const anna = await person(page, browser, baseURL, ANNA);
    const apage = await anna.newPage();
    try {
      await openLib(apage);
      await openLib(page);
      // Анна зовёт владельца: у неё в окне «Вместе» «#1»
      const hub = await openTogether(apage);
      await expect(hub.locator('.here-row', { hasText: OWNER })).toBeVisible({ timeout: 15_000 });
      await hub.locator('.here-row', { hasText: OWNER }).getByRole('button', { name: 'Позвать' }).click();
      const sheet = apage.locator('[data-invite-sheet]');
      await sheet.locator('.inv-game', { hasText: GAME }).first().click();
      await sheet.getByRole('button', { name: 'Позвать' }).click();

      const bar = page.locator('.inv-bar');
      await expect(bar).toContainText('зовёт играть рядом:', { timeout: 10_000 });
      // С 12.12.2026 (library.css, .handoff-bar на телефоне): × справа в строке с названием, «Открыть» — второй строкой во всю ширину.
      // Полоса не выше 130 px: раньше × уходил один на третью строку
      const go = await box(bar.locator('[data-inv="go"]'));
      const no = await box(bar.locator('[data-inv="no"]'));
      const text = await box(bar.locator('.handoff-text'));
      const bb = await box(bar);
      expect(no.y + no.height / 2).toBeLessThan(go.y);
      expect(no.y + no.height / 2).toBeLessThan(text.y + text.height);
      expect(go.width).toBeGreaterThan(bb.width / 2);
      expect(go.height).toBeLessThan(60);
      expect(no.width).toBeGreaterThanOrEqual(44);
      expect(bb.height).toBeLessThan(130);
      expect(bb.x).toBeGreaterThanOrEqual(0);
      expect(bb.x + bb.width).toBeLessThanOrEqual(390);
      await page.screenshot({ path: `${SHOT}/here-phone-bar.png` });

      // Игра у владельца идёт; Анна зовёт в другую игру — плашка
      await bar.locator('[data-inv="no"]').tap();
      await openGame(page, GAME);
      await page.locator('#modal-play-btn').tap();
      await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText(GAME, { timeout: 15_000 });
      const frame = await (await page.locator(FRAME).elementHandle()).contentFrame();
      await frame.evaluate(installStubEngine, { map: 3, x: 5, y: 6, me: 'владелец' });
      const other = (await apiGames(page)).find((g) => g.title !== GAME && !g.shelf);
      const title = other.displayTitle || other.title;
      // Окно Анны всё ещё открыто: «Не сейчас» закрыло приглашение, и «Позвать» снова доступна — выбираем другую игру
      const sheet2 = apage.locator('[data-invite-sheet]');
      await sheet2.locator('.inv-find').fill(title);
      await sheet2.locator('.inv-game', { hasText: title }).first().click();
      await sheet2.getByRole('button', { name: 'Позвать' }).click();

      const plate = page.locator('.game-frame .inv-plate');
      await expect(plate).toBeVisible({ timeout: 15_000 });
      const pb = await box(plate);
      const centre = { x: 195, y: 422 };
      const covers = pb.x <= centre.x && centre.x <= pb.x + pb.width && pb.y <= centre.y && centre.y <= pb.y + pb.height;
      expect(covers, 'плашка закрыла середину экрана').toBe(false);
      for (const name of ['После игры', 'Не сейчас']) expect((await box(plate.getByRole('button', { name }))).height).toBeGreaterThanOrEqual(44);
      await page.screenshot({ path: `${SHOT}/here-phone-plate.png` });
    } finally { await anna.close(); }
  });
});
