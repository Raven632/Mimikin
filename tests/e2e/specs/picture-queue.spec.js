import { test, expect, openLibrary, menu, openSettingsTab } from '../fixtures.js';

// «Очередь разбора» в «Настройки → Разбор»: лента кадров, список игр, окно с сеткой, телефон 390 px. Настоящий разбор в тестах
// выключен (compose.yml), поэтому ответы /api/pictures/status и /api/pictures/queue — подставные: проверяются вёрстка и поведение

const frame = (game, n, extra = {}) => ({ game, file: `img/${game}-${n}.png`, thumb: true, ...extra });
const NOW = 'Quiet_Lane';

const queue = (over = {}) => ({
  running: true, left: 4834, total: 14252, rate: 553, eta: 9,
  games: [
    { id: NOW, now: true, name: 'Emerald Well', total: 2283, done: 1412 },
    { id: 'Reach', name: 'Sky Reach', total: 679, done: 0, frames: Array.from({ length: 8 }, (_, i) => frame('Reach', i, i === 3 ? { thumb: false } : {})) },
    { id: 'Dusk', name: 'Dusk River', total: 711, done: 0, frames: Array.from({ length: 8 }, (_, i) => frame('Dusk', i)) },
    { id: 'Tide', name: 'Tidecaller', total: 287, done: 0 },
    { hidden: true, total: 515, done: 0 },
    { id: 'Marble', name: 'Marble Well', total: 520, done: 0 },
  ],
  gamesCount: 8,
  finished: [{ id: 'Brass', name: 'Brass Brook', total: 916 }, { hidden: true, total: 300 }], finishedCount: 18,
  work: [
    frame(NOW, 20, { kinds: ['embeds', 'tags'], where: 'server' }),
    ...Array.from({ length: 11 }, (_, i) => frame(NOW, 21 + i, { kinds: ['embeds', 'tags'], where: 'h1' })),
  ],
  workTotal: 13, workNow: 13, by: { server: 1, h1: 12 },
  recent: [
    frame(NOW, 19), { thumb: false, veil: 'gone', by: 'h1' }, frame(NOW, 17, { veil: 'blur' }), frame(NOW, 16, { thumb: false }),
    frame(NOW, 15), frame(NOW, 14), frame('Cinder', 2),
  ],
  next: Array.from({ length: 6 }, (_, i) => frame(NOW, 40 + i, i === 1 ? { thumb: false } : {})),
  helpers: [{ id: 'h1', name: 'Игровой ПК', open: 12 }],
  ...over,
});

// Миниатюры в тестах — маленькие цветные картинки: настоящих у демо-игр под такими именами нет
const stubThumbs = (page) => page.route(/\/api\/gallery\/[^/]+\/thumb\?/, (route) => route.fulfill({
  contentType: 'image/svg+xml',
  body: '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="72"><rect width="96" height="72" fill="#6a5a8a"/><circle cx="48" cy="30" r="14" fill="#d8c8a8"/></svg>',
}));

async function openScan(page, { phone = false, data = queue(), analysis = { frames: { done: 9418, total: 14252 } } } = {}) {
  const asked = { n: 0 };
  await page.route(/\/api\/pictures\/status(\?peek=1(&tagged=1)?)?$/, (route) => route.fulfill({
    json: { state: 'off', analysis: { on: true, state: 'analysing', speed: 'quiet', ...analysis }, tagged: true },
  }));
  await page.route(/\/api\/pictures\/queue$/, (route) => { asked.n++; route.fulfill(typeof data === 'function' ? data() : { json: data }); });
  await stubThumbs(page);
  await openLibrary(page);
  await menu(page, 'Настройки');
  if (phone) await page.locator('.settings-row[data-key="scan"]').click();
  else await openSettingsTab(page, 'Разбор');
  return { asked, row: page.locator('[data-section="picture-analysis"]') };
}

test.describe('очередь разбора', () => {
  test('лента: честный остаток, готовые, текущий в рамке, следующие, кто считает; игры раскрываются списком', async ({ page }) => {
    const { row } = await openScan(page);
    await expect(row.locator('.set-status')).toHaveText('Разбираю кадры: осталось 4 834 из 14 252, около 9 мин.');
    const strip = row.locator('.pq-strip');
    await expect(strip.locator('.pq-side.past .pq-t')).toHaveCount(4);
    await expect(strip.locator('.pq-side.next .pq-t')).toHaveCount(4);
    // Готовые идут от старого к новому: ближе всех к текущему — самый свежий (первый в ответе)
    await expect(strip.locator('.pq-side.past .pq-t.gone')).toHaveCount(1);
    await expect(strip.locator('.pq-side.past .pq-t.veil')).toHaveCount(1);
    await expect(strip.locator('.pq-side.past .pq-t.blank')).toHaveCount(1);
    await expect(strip.locator('.pq-side.past .pq-t.done')).toHaveCount(4);
    // Текущий — свой кадр сервера: золотая рамка, знак сервера; за ним две тонкие рамки — в работе ещё
    await expect(strip.locator('.pq-now .pq-t.big.work .pq-on')).toBeVisible();
    await expect(strip.locator('.pq-now .stack')).toHaveCount(2);
    await expect(strip.locator('.pq-side.next .pq-t.blank')).toHaveCount(1);
    await expect(row.locator('.pq-game')).toHaveText('Emerald Well — теги и векторы');
    // У помощника — сколько кадров он взял (считает несколько сразу), у сервера — сколько в работе
    await expect(row.locator('.pq-who')).toContainText('Помощник Игровой ПК взял 12');
    await expect(row.locator('.pq-who')).toContainText('Этот сервер в работе 1');
    // Картинки только у кадров с миниатюрой: у пустого и у скрытого «убирать» их нет (готовых 2, текущий, следующих 3)
    await expect(strip.locator('img')).toHaveCount(6);

    const fold = row.getByRole('button', { name: /Игр в очереди/ });
    await expect(fold).toHaveText(/Игр в очереди:\s*8/);
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    await expect(row.locator('.pq-list')).toHaveCount(0);
    await fold.click();
    await expect(fold).toHaveAttribute('aria-expanded', 'true');
    const items = row.locator('.pq-list li');
    await expect(items).toHaveCount(6);
    await expect(items.first()).toContainText('Emerald Well');
    await expect(items.first()).toContainText('1 412 / 2 283');
    await expect(items.first()).toHaveClass(/now/);
    await expect(items.nth(4)).toContainText('Скрытая игра');
    await expect(items.nth(4)).not.toContainText('Glade');
    await fold.click();
    await expect(row.locator('.pq-list')).toHaveCount(0);
  });

  test('нажатие на ленту открывает окно: игры сеткой, готово / в работе / ждёт, «ещё N», списки; Escape закрывает', async ({ page }) => {
    const { row } = await openScan(page);
    await row.locator('.pq-strip').click();
    const win = page.getByRole('dialog', { name: 'Очередь разбора' });
    await expect(win).toBeVisible();
    await expect(win).toContainText('Осталось кадров: 4 834, около 9 мин');
    await expect(win.locator('.pq-legend')).toContainText('Готово');
    await expect(win.locator('.pq-legend')).toContainText('Считает этот сервер');
    await expect(win.locator('.pq-who')).toContainText('Помощник Игровой ПК');
    const groups = win.locator('.pq-group');
    await expect(groups).toHaveCount(3);
    await expect(groups.first().locator('.pq-name')).toHaveText('Emerald Well');
    await expect(groups.first().locator('.pq-num')).toHaveText('1 412 / 2 283');
    await expect(groups.first().locator('.pq-t.done')).toHaveCount(6);
    await expect(groups.first().locator('.pq-t.work')).toHaveCount(12);
    await expect(groups.first().locator('.pq-t.work .pq-on')).toHaveCount(1);
    await expect(groups.first().locator('.pq-t.wait')).toHaveCount(6);
    // Остальное: всего 2283 − 1412 готово − 13 в работе − 6 показано следующих; в работе показано 12 из 13
    await expect(groups.first().locator('.pq-t.more')).toHaveText(`ещё ${(2283 - 1412 - 13 - 6) + 1}`);
    await expect(groups.nth(1).locator('.pq-name')).toHaveText('Sky Reach');
    await expect(groups.nth(1).locator('.pq-t.wait')).toHaveCount(8);
    await expect(groups.nth(1).locator('.pq-t.more')).toHaveText('ещё 671');

    const more = win.getByRole('button', { name: /Ещё игр в очереди/ });
    await expect(more).toContainText('5');
    await more.click();
    await expect(win.locator('#pq-more li')).toHaveCount(3);
    await expect(win.locator('#pq-more')).toContainText('Скрытая игра');
    const done = win.getByRole('button', { name: /Готово этим проходом/ });
    await expect(done).toContainText('18');
    await done.click();
    await expect(win.locator('#pq-done li')).toHaveCount(2);
    await expect(win.locator('#pq-done')).toContainText('Brass Brook');

    await page.keyboard.press('Escape');
    await expect(win).toHaveCount(0);
    // Настройки под окном остались
    await expect(row).toBeVisible();
  });

  test('опрос идёт, пока раздел открыт, и прекращается, когда ушли в другой; не владельцу очереди нет, строка прежняя', async ({ page }) => {
    const { asked, row } = await openScan(page);
    await expect(row.locator('.pq-strip')).toBeVisible();
    await expect.poll(() => asked.n, { timeout: 12000 }).toBeGreaterThanOrEqual(2);
    // Ушли в другой раздел — запросов больше нет
    await openSettingsTab(page, 'Копии');
    const seen = asked.n;
    await page.waitForTimeout(5500);
    expect(asked.n).toBe(seen);
  });

  test('очередь недоступна (403): строка как раньше, ленты нет', async ({ page }) => {
    const { row } = await openScan(page, { data: () => ({ status: 403, json: { reason: 'owner-only' } }) });
    await expect(row.locator('.set-status')).toHaveText('Разбираю кадры: 9 418 из 14 252.');
    await expect(row.locator('.pq')).toHaveCount(0);
  });

  test('в работе — кадр другой игры: подпись его игры, в окне — своя группа; «ещё N» у ждущей — только кадры без ответа', async ({ page }) => {
    const games = queue().games.map((g) => (g.id === 'Reach' ? { ...g, done: 600 } : g));
    const data = queue({ games, work: [frame('Cinder', 3, { kinds: ['faces'], where: 'h1', name: 'Cinder Saint' })], workTotal: 1, workNow: 0, by: { h1: 1 } });
    const { row } = await openScan(page, { data });
    await expect(row.locator('.pq-game')).toHaveText('Cinder Saint — лица');
    await row.locator('.pq-strip').click();
    const win = page.getByRole('dialog', { name: 'Очередь разбора' });
    const groups = win.locator('.pq-group');
    await expect(groups).toHaveCount(4);
    await expect(groups.first().locator('.pq-t.work')).toHaveCount(0);
    // У текущей: 2283 − 1412 готово − 6 следующих, в работе у неё ничего
    await expect(groups.first().locator('.pq-t.more')).toHaveText(`ещё ${2283 - 1412 - 6}`);
    await expect(groups.nth(1).locator('.pq-t.more')).toHaveText(`ещё ${679 - 600 - 8}`);
    await expect(groups.last().locator('.pq-name')).toHaveText('Cinder Saint');
    await expect(groups.last().locator('.pq-t.work')).toHaveCount(1);
  });

  test('векторы и теги готовы, идут лица: строка о лицах', async ({ page }) => {
    const { row } = await openScan(page, { analysis: { faces: true }, data: queue({ left: 0, total: 0, eta: null, faces: true, games: [], gamesCount: 0, next: [], recent: [], work: [frame('Cinder', 3, { kinds: ['faces'], where: 'h1', name: 'Cinder Saint' })], workTotal: 1, workNow: 0, by: { h1: 1 } }) });
    await expect(row.locator('.set-status')).toHaveText('Ищу лица в сценах.');
    await expect(row.locator('.pq-game')).toHaveText('Cinder Saint — лица');
  });

  test('помощников нет, скорость ещё неизвестна: строка без времени, на ленте один свой кадр', async ({ page }) => {
    const { row } = await openScan(page, { data: queue({ rate: 0, eta: null, work: [frame(NOW, 20, { kinds: ['tags'], where: 'server' })], workTotal: 1, by: { server: 1 }, helpers: [] }) });
    await expect(row.locator('.set-status')).toHaveText('Разбираю кадры: осталось 4 834 из 14 252.');
    await expect(row.locator('.pq-now .stack')).toHaveCount(0);
    await expect(row.locator('.pq-game')).toHaveText('Emerald Well — теги');
    await expect(row.locator('.pq-who [data-where="helper"]')).toHaveCount(0);
  });
});

test.describe('очередь разбора на телефоне', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('лента: по два кадра с каждой стороны, ничего не шире экрана; окно — сетка по пять в ряд', async ({ page }) => {
    const { row } = await openScan(page, { phone: true });
    await expect(row.locator('.pq-strip')).toBeVisible();
    await expect(row.locator('.pq-side.past .pq-t:visible')).toHaveCount(2);
    await expect(row.locator('.pq-side.next .pq-t:visible')).toHaveCount(2);
    await expect(row.locator('.pq-now .pq-t.big')).toBeVisible();
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(await wide()).toBeLessThanOrEqual(0);
    const box = await row.locator('.pq-strip').boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await row.locator('.pq-strip').click();
    const win = page.getByRole('dialog', { name: 'Очередь разбора' });
    await expect(win).toBeVisible();
    const cols = await win.locator('.pq-grid').first().evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
    expect(cols).toBe(5);
    const wb = await win.boundingBox();
    expect(wb.x).toBeGreaterThanOrEqual(0);
    expect(wb.x + wb.width).toBeLessThanOrEqual(390);
    expect(await wide()).toBeLessThanOrEqual(0);
    await win.getByRole('button', { name: 'Закрыть' }).click();
    await expect(win).toHaveCount(0);
  });
});
