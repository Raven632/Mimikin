import { devices } from '@playwright/test';
import { test, expect, USER, openLibrary, openGame } from '../fixtures.js';

// «Продолжить на телефоне» (api/src/routes/handoff.js, HandoffBar, GameFrame): два браузера одного человека. Компьютер играет,
// на главной телефона — «Сейчас на компьютере», «Играть здесь» закрывает игру на компьютере и открывает её на телефоне
// с самого свежего места. Демо-игра не RPG Maker: «Где вышли» она не пишет — его подставляем телефону, как ответ сервера моментов
const FRAME = '.game-frame iframe';

test.describe('продолжить на телефоне', () => {
  test('компьютер играет: на телефоне «Сейчас на компьютере», «Играть здесь» закрывает игру там и открывает здесь с «Где вышли»; «Вернуть сюда» — снова на компьютере', async ({ page, browser, baseURL }) => {
    test.setTimeout(90_000);
    // И компьютеру — то же «Где вышли», когда игру вернут сюда (телефон записал бы его, отдавая игру)
    await page.route(/\/api\/marks\/Ember_and_Frost$/, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: [{ id: 'exit1', kind: 'auto', why: 'exit', label: 'Где вышли', map: 'Hall', at: Date.now(), save: true }] }) : route.continue()));
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await page.locator('#modal-play-btn').click();
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
    // «Играть» — с титула; с места продолжают только «Играть здесь» и «Вернуть сюда»
    expect(await page.locator(FRAME).getAttribute('src')).not.toMatch(/[?&](slot|mark)=/);

    const phoneCtx = await browser.newContext({ ...devices['iPhone 13'], baseURL, locale: 'ru-RU', reducedMotion: 'reduce' });
    try {
      expect((await phoneCtx.request.post('/api/login', { data: USER })).ok()).toBeTruthy();
      const phone = await phoneCtx.newPage();
      // Свежее «Где вышли» — то, что компьютер записал бы, выходя из игры
      await phone.route(/\/api\/marks\/Ember_and_Frost$/, (route) => route.fulfill({ json: [{ id: 'exit1', kind: 'auto', why: 'exit', label: 'Где вышли', map: 'Hall', at: Date.now(), save: true }] }));
      await phone.goto('/');
      const bar = phone.locator('.handoff-bar');
      await expect(bar).toContainText('Сейчас на компьютере:');
      await expect(bar.locator('.handoff-game')).toHaveText('Ember & Frost');
      await bar.getByRole('button', { name: 'Играть здесь' }).click();

      // Компьютер: игра закрылась (сейвы ушли), внизу — где она теперь и «Вернуть сюда»
      await expect(page.locator('.game-frame')).toHaveCount(0, { timeout: 12_000 });
      const away = page.locator('.handoff-away');
      await expect(away).toContainText('Игра продолжена на телефоне:');
      await expect(away.locator('.handoff-game')).toHaveText('Ember & Frost');
      // Телефон: та же игра, с «Где вышли»
      await expect(phone.locator(FRAME)).toHaveAttribute('src', /[?&]mark=exit1(&|$)/, { timeout: 15_000 });
      await expect(phone.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });

      // Теперь игра у телефона: на главной компьютера (под окном игры) — «Сейчас на телефоне»; «Вернуть сюда» запускает игру здесь
      await away.getByRole('button', { name: 'Вернуть сюда' }).click();
      await expect(page.locator(FRAME)).toHaveAttribute('src', /[?&]mark=exit1(&|$)/, { timeout: 15_000 });
      await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
      await expect(page.locator('.handoff-away')).toHaveCount(0);
    } finally {
      await phoneCtx.close();
    }
  });

  test('компьютер не ответил (уснул, игра зависла): здесь ждём не дольше 10 с и запускаем игру с последней точки', async ({ page }) => {
    test.setTimeout(60_000);
    // На компьютере «открыта» игра — так отвечает сервер, а самой вкладки нет: handoff-ready не придёт никогда
    await page.route(/\/api\/handoff\/now\?/, (route) => route.fulfill({ json: { game: 'Ember_and_Frost', title: 'Ember & Frost', place: 'Hall', device: 'computer', at: Date.now() } }));
    const took = [];
    await page.route(/\/api\/handoff\/take$/, (route) => { took.push(route.request().postDataJSON()); return route.fulfill({ json: { ok: true } }); });
    await page.route(/\/api\/marks\/Ember_and_Frost$/, (route) => route.fulfill({ json: [{ id: 'exit1', kind: 'auto', why: 'exit', label: 'Где вышли', map: 'Hall', at: Date.now(), save: true }] }));
    await page.goto('/');
    const bar = page.locator('.handoff-bar');
    await expect(bar).toContainText('Сейчас на компьютере:');
    await bar.getByRole('button', { name: 'Играть здесь' }).click();
    const asked = Date.now();
    await expect(bar.locator('.handoff-wait')).toBeVisible();
    await expect(page.locator(FRAME)).toHaveAttribute('src', /[?&]mark=exit1(&|$)/, { timeout: 15_000 });
    expect(Date.now() - asked, 'ждали ответа той вкладки').toBeGreaterThan(8000);
    expect(took.map((b) => b.game)).toEqual(['Ember_and_Frost']);
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
  });

  test('сейвы и моменты не прочитались (сервер моргнул): «Играть здесь» всё равно открывает игру — с титула, без ошибки', async ({ page }) => {
    test.setTimeout(60_000);
    await page.route(/\/api\/handoff\/now\?/, (route) => route.fulfill({ json: { game: 'Ember_and_Frost', title: 'Ember & Frost', place: 'Hall', device: 'computer', at: Date.now() } }));
    await page.route(/\/api\/handoff\/take$/, (route) => route.fulfill({ json: { ok: true } }));
    await page.route(/\/api\/saves\/history\/Ember_and_Frost(\?.*)?$/, (route) => route.abort());
    await page.route(/\/api\/marks\/Ember_and_Frost$/, (route) => route.fulfill({ status: 500, json: { error: 'x' } }));
    await page.goto('/');
    await page.locator('.handoff-bar').getByRole('button', { name: 'Играть здесь' }).click();
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 20_000 });
    expect(await page.locator(FRAME).getAttribute('src')).not.toMatch(/[?&](slot|mark)=/);
    await expect(page.locator('.toast.error.show')).toHaveCount(0);
  });

  test('на главной — «Сейчас на телефоне» с местом; крестик убирает строку', async ({ page }) => {
    // Телефон играет — так отвечает сервер (настоящую передачу проверяет тест выше)
    await page.route(/\/api\/handoff\/now\?/, (route) => route.fulfill({ json: { game: 'Starfall_Inn', title: 'Starfall Inn', place: 'Rooftop Kitchen', device: 'phone', at: Date.now() } }));
    await page.goto('/');
    const bar = page.locator('.handoff-bar');
    await expect(bar).toContainText('Сейчас на телефоне:');
    await expect(bar.locator('.handoff-game')).toHaveText('Starfall Inn');
    await expect(bar.locator('.handoff-place')).toHaveText('Rooftop Kitchen');
    // Над сценой «Продолжить», а не под ней
    expect((await bar.boundingBox()).y).toBeLessThan((await page.locator('.continue-strip').boundingBox()).y);
    await bar.getByRole('button', { name: 'Скрыть' }).click();
    await expect(page.locator('.handoff-bar')).toHaveCount(0);
  });
});

test.describe('продолжить на телефоне: полоса на узком экране', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('крестик — справа в строке с названием, кнопки — второй строкой; полоса не выше двух строк', async ({ page }) => {
    await page.route(/\/api\/handoff\/now\?/, (route) => route.fulfill({ json: { game: 'Starfall_Inn', title: 'Starfall Inn', place: 'Rooftop Kitchen', device: 'computer', at: Date.now() } }));
    await page.goto('/');
    const bar = page.locator('.handoff-bar');
    await expect(bar.locator('.handoff-game')).toHaveText('Starfall Inn');
    const [box, text, close, play, join] = await Promise.all([bar.boundingBox(), bar.locator('.handoff-text').boundingBox(), bar.locator('.handoff-close').boundingBox(),
      bar.getByRole('button', { name: 'Играть здесь' }).boundingBox(), bar.getByRole('button', { name: 'Подключиться' }).boundingBox()]);
    // × в первой строке, у правого края, вровень с текстом
    expect(close.x).toBeGreaterThan(text.x + text.width - 1);
    expect(close.y).toBeLessThan(play.y);
    expect(box.x + box.width - (close.x + close.width)).toBeLessThanOrEqual(12);
    // Кнопки — одной строкой под ней, во всю ширину
    expect(Math.abs(play.y - join.y)).toBeLessThanOrEqual(1);
    expect(play.y).toBeGreaterThanOrEqual(close.y + close.height - 1);
    // Было почти 150 px (× третьей строкой) — теперь две строки
    expect(box.height).toBeLessThanOrEqual(110);
    await bar.getByRole('button', { name: 'Скрыть' }).tap();
    await expect(page.locator('.handoff-bar')).toHaveCount(0);
  });
});
