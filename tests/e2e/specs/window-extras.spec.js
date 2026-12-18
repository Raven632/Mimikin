import { test, expect, openLibrary, openGame, openTab } from '../fixtures.js';

// Тихий WAV на десятую долю секунды: хватает, чтобы <audio> проиграл и зациклил
const WAV = Buffer.concat([
  Buffer.from('RIFF', 'ascii'), Buffer.from([0x24, 0x08, 0, 0]), Buffer.from('WAVEfmt ', 'ascii'),
  Buffer.from([16, 0, 0, 0, 1, 0, 1, 0, 0x40, 0x1f, 0, 0, 0x80, 0x3e, 0, 0, 2, 0, 16, 0]),
  Buffer.from('data', 'ascii'), Buffer.from([0, 0x08, 0, 0]), Buffer.alloc(0x800),
]);

// Игра «Hoshifuru Yado» получает числа из сейва и титульную музыку
async function dress(page, requests) {
  await page.route(/\/api\/games(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    const games = await res.json();
    const g = games.find((x) => x.id === 'Hoshifuru_Yado');
    g.progress = { ...(g.progress || {}), stats: [
      { id: 1, name: 'Gold', value: 60, first: 48 },
      { id: 2, name: 'Trust', value: 5, first: 5 },
    ] };
    await route.fulfill({ response: res, json: games });
  });
  await page.route(/\/api\/games\/Hoshifuru_Yado\/theme$/, (route) => route.fulfill({ json: { f: 'audio/bgm/Theme1.ogg' } }));
  await page.route(/\/api\/gallery\/Hoshifuru_Yado\/audio\?/, (route) => {
    requests.push(route.request().url());
    return route.fulfill({ body: WAV, contentType: 'audio/wav' });
  });
}

test.describe('окно игры: музыка и состояние', () => {
  test('музыка титула: окно открывается тихим, нота включает музыку только в этом окне, следующее снова тихое', async ({ page }) => {
    const requests = [];
    await dress(page, requests);
    await openLibrary(page);
    await openGame(page, 'Hoshifuru Yado');
    const note = page.locator('.modal-cover-wrapper .theme-toggle');
    await expect(note).toBeVisible();
    await expect(note).toHaveAttribute('aria-pressed', 'false');
    await page.waitForTimeout(600);
    expect(requests, 'выключено — звук не запрашивается').toHaveLength(0);
    await note.click();
    await expect(note).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => requests.length).toBeGreaterThan(0);
    // Выбор не запоминается: окно открыли заново — снова тихо, звук не запрашивается
    await page.keyboard.press('Escape');
    // Прежнее окно доигрывает затухание — счёт берём после него
    await page.waitForTimeout(900);
    const before = requests.length;
    await openGame(page, 'Hoshifuru Yado');
    await expect(page.locator('.modal-cover-wrapper .theme-toggle')).toHaveAttribute('aria-pressed', 'false');
    await page.waitForTimeout(600);
    expect(requests.length, 'новое окно — без музыки').toBe(before);
  });

  test('у игры без титульной музыки ноты нет', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await expect(page.locator('.modal-cover-wrapper .theme-toggle')).toHaveCount(0);
  });

  test('состояние — только то, что менялось', async ({ page }) => {
    await dress(page, []);
    await openLibrary(page);
    await openGame(page, 'Hoshifuru Yado');
    const stat = page.locator('.modal-fact', { hasText: 'Gold' });
    await expect(stat.locator('.stat-pair b')).toHaveText('60');
    await expect(stat.locator('.stat-delta')).toHaveText('+12');
    await expect(page.locator('.modal-fact', { hasText: 'Trust' }), 'число не менялось — не показываем').toHaveCount(0);
  });

  test('разработчик в сведениях — ссылка: ищет по библиотеке', async ({ page }) => {
    await dress(page, []);
    await openLibrary(page);
    await openGame(page, 'Hoshifuru Yado');
    await openTab(page, 'Сведения');
    const dev = page.locator('.meta-item', { hasText: 'Разработчик' }).locator('button');
    await expect(dev).toHaveCount(1);
    const name = (await dev.textContent()).trim();
    await dev.click();
    await expect(page.locator('.search-box input')).toHaveValue(name);
  });

  test('вопрос о сейвах — строка сообщений: «Взять» обычной кнопкой без золота, золотая заливка остаётся у «Играть»', async ({ page }) => {
    await page.route(/\/api\/saves\/found\/Starfall_Inn$/, (route) => route.fulfill({ json: { folder: { slots: 6, at: Date.now() }, previous: [] } }));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    const take = page.locator('.game-notice.found .btn2', { hasText: 'Взять' });
    await expect(take).toBeVisible();
    const bg = (el) => el.evaluate((n) => getComputedStyle(n).backgroundColor);
    // «Взять» — обычная кнопка (плита ступени 2), не золотая: залитая золотом в окне одна — «Играть»
    const gold = await bg(page.locator('#modal-play-btn'));
    expect(gold, '«Играть» залита').not.toMatch(/rgba\(0, 0, 0, 0\)/);
    expect(await bg(take), '«Взять» не золотая').not.toBe(gold);
  });
});
