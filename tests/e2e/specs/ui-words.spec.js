import { test, expect, openLibrary, openGame } from '../fixtures.js';

// «Библиотека на твоём языке» и «Окно игры без тяжёлой фоновой работы». Слова сервер берёт из перевода игр, наборов слов и своего
// словаря (api/src/utils/uiWords.js) и кладёт рядом с названием из игры — здесь их подставляем в ответ /api/games. Картинки
// окно спрашивает быстрым ответом (?light=1, без обхода папки игры)
const STATS = [
  { id: 54, name: '信頼度', value: 185, first: 10, tr: { en: 'Trust', ru: 'Доверие', de: 'Vertrauen' } },
  { id: 62, name: '勇気', value: 203, first: 3, tr: { en: 'Courage', ru: 'Смелость' } },
  { id: 70, name: '謎の値', value: 9, first: 1 },
];

// Подмена ответа /api/games: patch — { id игры: (игра) => поля поверх }
async function patchGames(page, patch) {
  await page.route(/\/api\/games$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    const list = await res.json();
    for (const g of list) if (patch[g.id]) Object.assign(g, patch[g.id](g));
    return route.fulfill({ response: res, json: list });
  });
}

test.describe('слова на языке интерфейса', () => {
  test('«Моя игра»: место и числа персонажа по-русски, название из игры — подсказкой на нём; перевода нет — как в игре', async ({ page }) => {
    await patchGames(page, {
      Starfall_Inn: (g) => ({ progress: { ...g.progress, map: '回想室', mapEn: 'reminiscence room', place: { ru: 'Комната воспоминаний', en: 'Recollection Room' }, stats: STATS } }),
    });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    const mine = page.locator('.modal-content .modal-mine');
    await expect(mine.locator('.modal-fact', { hasText: 'Место' }).locator('.modal-fact-value')).toHaveText('Комната воспоминаний');
    const names = mine.locator('.stat-name');
    await expect(names).toHaveText(['Смелость', 'Доверие', '謎の値']);
    await expect(names.first()).toHaveAttribute('data-tip', '勇気');
    expect(await names.nth(2).getAttribute('data-tip')).toBeNull();
  });

  test('японское название — известное латиницей тихой второй строкой на карточке и в окне игры', async ({ page }) => {
    await patchGames(page, { Hoshifuru_Yado: () => ({ displayTitle: '星降る宿', originalTitle: '', latinTitle: 'Hoshifuru Yado' }) });
    await openLibrary(page);
    const card = page.locator('.library > .game-card').filter({ hasText: '星降る宿' }).first();
    await expect(card.locator('.card-title-latin')).toHaveText('Hoshifuru Yado');
    await expect(page.locator('.library > .game-card').filter({ hasText: 'Starfall Inn' }).locator('.card-title-latin')).toHaveCount(0);
    await openGame(page, '星降る宿');
    await expect(page.locator('.modal-title-block .modal-original-title')).toHaveText('Hoshifuru Yado');
  });
});

test.describe('окно игры без тяжёлой работы', () => {
  test('картинки — быстрым ответом без обхода папки', async ({ page }) => {
    const pictures = [];
    await page.route(/\/api\/games\/Starfall_Inn\/pictures(\?.*)?$/, (route) => {
      pictures.push(new URL(route.request().url()).search);
      return route.fulfill({ json: { configured: true, available: true, state: '', found: 0, on: 0, review: 0, pictures: 0, estimate: null, estimateLater: true } });
    });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await expect.poll(() => pictures.length).toBeGreaterThan(0);
    expect(pictures.every((q) => q === '?light=1')).toBe(true);
  });
});
