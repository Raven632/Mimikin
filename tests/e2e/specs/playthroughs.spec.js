import { test, expect, openLibrary, openGame, openTab } from '../fixtures.js';

// Прохождения в окне игры: «Путь» с переключателем и разрывами, «Выборы» с отметками, «Сейвы» и «Моменты» с номером. Ответы сервера
// (/api/journal/<игра>, /lines, /choices, /api/marks, /api/saves/history) подставляем: в демо-играх нет ни записей, ни прохождений

const HOUR = 3_600_000;
const T0 = Date.now() - 20 * HOUR;
const at = (h) => T0 + h * HOUR;
// Раньше (legacy), прохождение 1 и нынешнее прохождение 2. Лес и сцена во втором — «снова»
const PATH = [
  { id: 'a', at: at(0), kind: 'map', label: 'Old Town', mapId: 9, line: 'legacy' },
  { id: 's1', at: at(1), kind: 'start', how: 'new', label: 'The Forest', map: 'The Forest', line: 'r1' },
  { id: 'b', at: at(1.1), kind: 'map', label: 'The Forest', mapId: 3, line: 'r1', playtime: 10 },
  { id: 'c', at: at(1.2), kind: 'scene', label: 'Ночной гость', key: '3:5:40', line: 'r1', playtime: 400 },
  { id: 'd', at: at(1.3), kind: 'choice', label: 'Помочь ей?', answer: 'Да', key: 'm3e5p0:4', i: 0, line: 'r1', playtime: 500 },
  { id: 'e', at: at(1.4), kind: 'ending', label: 'BAD END 3', key: 'text:bad end 3', line: 'r1', playtime: 700 },
  { id: 's2', at: at(10), kind: 'start', how: 'new', label: 'The Forest', map: 'The Forest', line: 'r2' },
  { id: 'f', at: at(10.1), kind: 'map', label: 'The Forest', mapId: 3, line: 'r2', again: true, playtime: 20 },
  { id: 'g', at: at(10.2), kind: 'scene', label: 'Ночной гость', key: '3:5:40', line: 'r2', again: true, playtime: 300 },
  { id: 'h', at: at(10.3), kind: 'choice', label: 'Помочь ей?', answer: 'Нет', key: 'm3e5p0:4', i: 1, line: 'r2', playtime: 400 },
  { id: 'i', at: at(10.5), kind: 'ending', label: 'BAD END 3', key: 'text:bad end 3', line: 'r2', again: true, playtime: 900 },
  { id: 's3', at: at(11), kind: 'start', how: 'load', label: 'Sand City', map: 'Sand City', line: 'r2', playtime: 50400 },
  { id: 'j', at: at(11.1), kind: 'map', label: 'Sand City', mapId: 12, line: 'r2', playtime: 50500 },
];
const lines = (now) => ({ now, lines: [
  { id: 'r2', n: 2, from: at(10), to: at(11.1), playtime: 50500, count: 7 },
  { id: 'r1', n: 1, from: at(1), to: at(1.4), playtime: 14 * 3600, count: 5 },
  { id: 'legacy', n: 0, from: at(0), to: at(0), playtime: 0, count: 1 },
] });
const CHOICES = [{
  key: 'm3e5p0:4', label: 'Помочь ей?', map: 'The Forest', asked: 2, point: 'p1', pointRun: 1, partial: false,
  options: [{ text: 'Да', picked: 1, runs: [1] }, { text: 'Нет', picked: 1, runs: [2], now: true }, { text: 'Уйти', picked: 0, runs: [] }],
}];

async function mocks(page, { now = 'r2', list = lines(now), path = PATH } = {}) {
  await page.route(/\/api\/marks\/Ember_and_Frost$/, (route) => route.fulfill({ json: [
    { id: 'm1', kind: 'own', label: 'Перед боссом', map: 'Hall', at: at(10.4), thumb: false, run: 2 },
    { id: 'm2', kind: 'own', label: 'У ручья', map: 'The Forest', at: at(1.3), thumb: false, run: 1 },
  ] }));
  await page.route(/\/api\/journal\/Ember_and_Frost(\?.*)?$/, (route) => route.fulfill({ json: path }));
  await page.route(/\/api\/journal\/Ember_and_Frost\/lines$/, (route) => route.fulfill({ json: list }));
  await page.route(/\/api\/journal\/Ember_and_Frost\/choices$/, (route) => route.fulfill({ json: CHOICES }));
  await page.route(/\/api\/journal\/Ember_and_Frost\/room$/, (route) => route.fulfill({ json: null }));
  await page.route(/\/api\/journal\/Ember_and_Frost\/endings$/, (route) => route.fulfill({ json: { total: 7 } }));
  await page.route(/\/api\/journal\/Ember_and_Frost\/unseen$/, (route) => route.fulfill({ json: null }));
  await page.route(/\/api\/saves\/history\/Ember_and_Frost(\?.*)?$/, (route) => route.fulfill({ json: { slots: [
    { key: 'RPG File2', shot: false, versions: [], current: { at: at(10.6), summary: { map: 'Hall', run: 2 } } },
    { key: 'RPG File1', shot: false, versions: [], current: { at: at(1.3), summary: { map: 'The Forest', run: 1 } } },
  ] } }));
}

test.describe('прохождения игрока', () => {
  test('Прохождения игрока: «Путь» — по умолчанию «Это прохождение» с разрывами, в «Все» разрывы всех, цифры не удваиваются', async ({ page }) => {
    await mocks(page);
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await openTab(page, 'Путь');
    const runs = page.locator('.path-runs');
    await expect(runs.locator('.path-run')).toHaveText([/Это прохождение/, /Все/, /Прохождение 1/, /Раньше/]);
    await expect(runs.locator('.path-run[aria-pressed="true"]')).toHaveText('Это прохождение');
    await expect(runs.locator('.path-run').nth(2)).toHaveAttribute('data-tip', /Прохождение 1: с .*14 ч/);
    // Только прохождение 2: «Новая игра» и «Загружен сейв» с часами, повторы — «снова»
    const brk = page.locator('.path-break');
    await expect(brk).toHaveCount(2);
    await expect(brk.first()).toContainText('Новая игра: прохождение 2');
    await expect(brk.nth(1)).toContainText('Загружен сейв: Sand City, 14 ч');
    await expect(page.locator('.path-again')).toHaveCount(3);
    await expect(page.locator('.path-step .path-txt', { hasText: 'Old Town' })).toHaveCount(0);
    const stat = (n) => page.locator('.path-stats span').nth(n);
    await expect(stat(1)).toContainText('2локации');
    // «Все»: разрывы обоих прохождений; Лес в двух прохождениях — одна локация, концовка дважды — одна
    await runs.getByRole('button', { name: 'Все' }).click();
    await expect(runs.locator('.path-run[aria-pressed="true"]')).toHaveText('Все прохождения');
    await expect(brk).toHaveCount(3);
    await expect(brk.first()).toContainText('Новая игра: прохождение 1');
    await expect(brk.nth(1)).toContainText('Новая игра: прохождение 2');
    await expect(brk.nth(2)).toContainText('Sand City');
    await expect(brk.nth(2).locator('.path-break-run')).toHaveText('Прохождение 2');
    await expect(page.locator('.path-stats')).toContainText('3локации');
    await expect(page.locator('.path-stats')).toContainText('1концовка');
    // Одно прохождение — без «снова» и без чужих разрывов
    await runs.getByRole('button', { name: /Прохождение 1/ }).click();
    await expect(runs.locator('.path-run[aria-pressed="true"]')).toContainText('Прохождение 1');
    await expect(brk).toHaveCount(1);
    await expect(page.locator('.path-again')).toHaveCount(0);
    await runs.getByRole('button', { name: 'Раньше' }).click();
    await expect(page.locator('.path-step')).toHaveCount(1);
    await expect(page.locator('.path-step').first()).toContainText('Old Town');
  });

  test('Прохождения игрока: «Путь» — прохождение одно: переключателя нет; текущее — «Раньше»: кнопки «Раньше» нет; новое без записей — пусто', async ({ page }) => {
    await mocks(page, { list: { now: 'r1', lines: [lines('r1').lines[1]] } });
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await openTab(page, 'Путь');
    await expect(page.locator('.path-step').first()).toBeVisible();
    await expect(page.locator('.path-runs')).toHaveCount(0);
    await expect(page.locator('.path-break')).toHaveCount(0);

    await page.unroute(/\/api\/journal\/Ember_and_Frost\/lines$/);
    await page.route(/\/api\/journal\/Ember_and_Frost\/lines$/, (route) => route.fulfill({ json: lines('legacy') }));
    await openTab(page, 'Обзор');
    await openTab(page, 'Путь');
    await expect(page.locator('.path-runs .path-run')).toHaveText([/Это прохождение/, /Все/, /Прохождение 2/, /Прохождение 1/]);

    await page.unroute(/\/api\/journal\/Ember_and_Frost\/lines$/);
    await page.route(/\/api\/journal\/Ember_and_Frost\/lines$/, (route) => route.fulfill({ json: lines('fresh0') }));
    await openTab(page, 'Обзор');
    await openTab(page, 'Путь');
    await expect(page.locator('.path-run-empty')).toContainText('В этом прохождении пока ничего не записано');
    await expect(page.locator('.path-runs')).toBeVisible();
  });

  test('Прохождения игрока: «Выборы» — «сейчас» золотом, «в прохождении 1», «Откроет прохождение 1»', async ({ page }) => {
    await mocks(page);
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await openTab(page, 'Выборы');
    const now = page.locator('.br-a.now');
    await expect(now).toHaveCount(1);
    await expect(now).toContainText('Нет');
    await expect(now.locator('.br-runs')).toHaveText('сейчас');
    const other = page.locator('.br-a.tried:not(.now)');
    await expect(other.locator('.br-runs')).toHaveText('в прохождении 1');
    expect(await other.evaluate((el) => getComputedStyle(el).color)).not.toBe(await now.evaluate((el) => getComputedStyle(el).color));
    await expect(page.locator('.br-a.fresh .br-runs')).toHaveCount(0);
    await expect(page.locator('.br-note')).toContainText('Откроет прохождение 1');
  });

  test('Прохождения игрока: «Сейвы» и «Моменты» — пометка «Прохождение N», когда их несколько', async ({ page }) => {
    await mocks(page);
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await page.locator('.continue-line-other').click();
    // «Мои» — первыми: у каждого момента — своё прохождение
    await expect(page.locator('.shots-item small').first()).toContainText('Прохождение 2');
    await expect(page.locator('.modal-content').locator('small', { hasText: 'Прохождение 1' }).first()).toBeVisible();
    await page.locator('.shots-seg [role="tab"]', { hasText: 'Сейвы игры' }).click();
    await expect(page.locator('.saves-shelf .save-row-run')).toHaveText(['Прохождение 2', 'Прохождение 1']);
  });
});
