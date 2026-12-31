import { devices } from '@playwright/test';
import { test, expect, USER, openLibrary, openGame } from '../fixtures.js';

// Меню ⚙ в игре — «Пульт» (rpg-fixes, MENU_LAYOUT): плитки сверху, разделы «Игра» и «Экран», редкое под «Ещё», выход внизу.
// Настоящая страница игры с сервера игр и настоящий rpg-fixes; в игре ничего не включаем
const FRAME = '.game-frame iframe';

async function startGame(page) {
  await openLibrary(page);
  await openGame(page, 'Ember & Frost');
  await page.locator('#modal-play-btn').click();
  await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
  return { frame: await (await page.locator(FRAME).elementHandle()).contentFrame(), game: page.frameLocator(FRAME) };
}

test('меню ⚙ «Пульт»: плитки 4×2 с клавишей в углу, «Игра» и «Экран» с переключателями, «Ещё» раскрывается, выход внизу, Esc закрывает', async ({ page }) => {
  const { frame, game } = await startGame(page);
  await game.locator('#_sys_btn').click();
  const panel = game.locator('#_sys_panel');
  await expect(panel).toBeVisible();
  // Плитки — в порядке макета, короткой подписью; полное имя — читалке экрана, клавиша — в углу
  const tiles = panel.locator('._sys_tiles > ._sys_tile');
  await expect(tiles).toHaveCount(8);
  expect(await tiles.evaluateAll((list) => list.map((el) => el.id))).toEqual(
    ['_sys_shot', '_sys_rewind', '_sys_clean', '_sys_hide', '_sys_hints', '_sys_walk', '_sys_cheat', '_sys_together']);
  expect(await tiles.locator('._sys_label').allTextContents()).toEqual(
    ['Момент', 'Перемотка', 'Без текста', 'Скрыть', 'Подсказки', 'Куда идти', 'Чит-меню', 'Играть вместе']);
  await expect(game.getByRole('button', { name: 'Запомнить момент (P)' })).toBeVisible();
  await expect(game.locator('#_sys_shot kbd')).toHaveText('P');
  const grid = await frame.evaluate(() => [...document.querySelectorAll('._sys_tile')].map((el) => Math.round(el.getBoundingClientRect().top)));
  expect(new Set(grid.slice(0, 4)).size, 'первый ряд — четыре плитки').toBe(1);
  expect(grid[4]).toBeGreaterThan(grid[0]);
  // Разделы: заголовок и его переключатели
  const secs = await frame.evaluate(() => [...document.querySelectorAll('._sys_secs > *')].map((el) => (el.classList.contains('_sys_h')
    ? el.textContent : [...el.querySelectorAll('._sys_item')].map((b) => `${b.id}${b.querySelector('._sys_switch') ? '' : '!'}`).join(' '))));
  expect(secs).toEqual(['Игра', '_sys_auto _sys_instant _sys_mute _sys_turbo', 'Экран', '_sys_stretch _sys_smooth _sys_fs']);
  // «Ещё» свёрнуто; раскрыли — меню открыто, внутри счётчик кадров и журнал
  const more = game.locator('#_sys_more');
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(game.locator('#_sys_fps')).toHaveCount(0);
  await more.click();
  await expect(game.locator('#_sys_more')).toHaveAttribute('aria-expanded', 'true');
  await expect(game.locator('#_sys_fps')).toBeVisible();
  await expect(game.locator('#_sys_keys')).toBeVisible();
  // «Темп авто-текста» ставят один раз на игру — он под «Ещё», текущий темп виден в строке
  await expect(game.locator('#_sys_pace')).toContainText('Темп авто-текста: ');
  await expect(game.locator('#_sys_spikes')).toBeVisible();
  // «Кто есть кто» пунктом ⚙ больше нет: карточку открывает окно имени, список людей — «Подсказки»
  await expect(game.locator('#_sys_people')).toHaveCount(0);
  await expect(panel).toBeVisible();
  // Нижний ряд: «В библиотеку» и тихое «Перезапустить»; взведённый перезапуск занимает весь ряд
  await expect(panel.locator('._sys_foot > ._sys_item')).toHaveText(['В библиотеку', 'Перезапустить']);
  await game.locator('#_sys_restart').click();
  await expect(game.locator('#_sys_restart')).toHaveText('Нажмите ещё раз, чтобы перезапустить');
  await expect(game.locator('#_sys_home')).toBeHidden();
  await expect(game.locator('#_sys_home')).toBeVisible({ timeout: 5000 });
  await expect(game.locator('#_sys_restart')).toHaveText('Перезапустить');
  // Esc закрывает меню и до игры не доходит. Нажимаем настоящую клавишу (фокус — в рамке игры), а слушает, как игра
  // (Input._onKeyDown у RPG Maker), обычный обработчик на document: событие, брошенное в window, мимо document не идёт
  // и не показало бы, что перехват стоит раньше игры
  await frame.evaluate(() => {
    window.__escSeen = 0;
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.__escSeen += 1; });
  });
  await page.locator(FRAME).focus();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  expect(await frame.evaluate(() => window.__escSeen), 'Esc при открытом меню до игры не дошёл').toBe(0);
  // Меню закрыто — Esc снова игре (иначе проверка выше ничего бы не значила: шпион мог не слышать вовсе)
  await page.keyboard.press('Escape');
  await expect.poll(() => frame.evaluate(() => window.__escSeen)).toBe(1);
  await expect(panel).toBeHidden();
  // С клавиатуры: Enter и пробел нажимают то, на чём фокус, и до игры не доходят; «Ещё» перерисовало меню — фокус на месте.
  // Закрыли — фокус снова у игры, иначе следующий Enter опять открыл бы меню
  const focused = () => frame.evaluate(() => document.activeElement.id);
  await frame.evaluate(() => {
    window.__okSeen = 0;
    document.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') window.__okSeen += 1; });
    document.getElementById('_sys_btn').focus();
  });
  await page.keyboard.press('Enter');
  await expect(panel).toBeVisible();
  await page.keyboard.press('Tab');
  expect(await focused()).toBe('_sys_shot');
  expect(await frame.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'рамка наша, а не браузера').toBe('solid');
  await more.focus();
  await page.keyboard.press(' ');
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  expect(await focused()).toBe('_sys_more');
  expect(await frame.evaluate(() => window.__okSeen)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  expect(await focused()).toBe('');
});

// Лёжа на Android справа больше всего строк: «На весь экран» (его нет только на iPhone) и «Касания по игре» (на сенсорных).
// Pixel 7 лёжа — 863×360, Galaxy S9+ — 658×320: всё меню видно сразу, нижняя строка — целиком, панель не листается
for (const name of ['Pixel 7 landscape', 'Galaxy S9+ landscape']) {
  test(`меню ⚙ «Пульт» лёжа на телефоне (${name}): плитки, «Ещё» и выход слева, переключатели справа — без прокрутки`, async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ ...devices[name], baseURL, locale: 'ru-RU', reducedMotion: 'reduce' });
    try {
      expect((await ctx.request.post('/api/login', { data: USER })).ok()).toBeTruthy();
      const page = await ctx.newPage();
      await page.route(/\/api\/handoff\/now\?/, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { game: null } }) : route.fallback()));
      await openLibrary(page);
      await page.locator('.library > .game-card').filter({ hasText: 'Ember & Frost' }).first().locator('.card-title').tap();
      await expect(page.locator('#modal-title')).toHaveText('Ember & Frost');
      await page.locator('#modal-play-btn').tap();
      const game = page.frameLocator(FRAME);
      await expect(game.locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
      const frame = await (await page.locator(FRAME).elementHandle()).contentFrame();
      await game.locator('#_sys_btn').tap();
      await expect(game.locator('#_sys_panel')).toBeVisible();
      // Оба пункта, ради которых справа тесно, на месте
      await expect(game.locator('#_sys_fs')).toBeVisible();
      await expect(game.locator('#_sys_touch')).toBeVisible();
      const box = await frame.evaluate(() => {
        const r = (sel) => document.querySelector(sel).getBoundingClientRect();
        const p = document.getElementById('_sys_panel');
        return { tiles: r('._sys_tiles'), secs: r('._sys_secs'), foot: r('._sys_foot'), fold: r('._sys_fold'), touch: r('#_sys_touch'), panel: r('#_sys_panel'),
          scroll: p.scrollHeight > p.clientHeight, h: innerHeight };
      });
      expect(box.secs.left, 'переключатели — правее плиток').toBeGreaterThanOrEqual(box.tiles.right);
      expect(box.foot.right).toBeLessThanOrEqual(box.secs.left);
      expect(box.fold.top).toBeGreaterThanOrEqual(box.tiles.bottom);
      expect(box.scroll, 'меню влезает целиком').toBe(false);
      expect(box.touch.bottom, '«Касания по игре» видны целиком').toBeLessThanOrEqual(box.panel.bottom);
      expect(box.panel.bottom).toBeLessThanOrEqual(box.h);
    } finally {
      await ctx.close();
    }
  });
}

test('меню ⚙ на компьютере: щелчок мимо только закрывает его и до игры не доходит; следующий щелчок — уже игре', async ({ page }) => {
  const { frame, game } = await startGame(page);
  await frame.evaluate(() => {
    window.__seen = [];
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) document.addEventListener(type, (e) => { if (!e.target.closest('[id^="_"]')) window.__seen.push(type); });
  });
  await game.locator('#_sys_btn').click();
  await expect(game.locator('#_sys_panel')).toBeVisible();
  await page.mouse.click(500, 400);
  await expect(game.locator('#_sys_panel')).toBeHidden();
  await page.waitForTimeout(500);
  expect(await frame.evaluate(() => window.__seen)).toEqual([]);
  await page.mouse.click(500, 400);
  expect(await frame.evaluate(() => window.__seen)).toEqual(['pointerdown', 'mousedown', 'mouseup', 'click']);
});
