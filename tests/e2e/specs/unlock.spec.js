import { test, expect, openLibrary, openGame } from '../fixtures.js';
import { mockScene } from '../scene.js';

// «Как открыть сцену» (api/src/services/sceneUnlock.js, SceneList, UnlockHint): у невстреченной плитки «Сцен» — ключ; по нажатию
// — где игра её ставит и что нужно, со значением из сейва. Не разобрать — «Условие сложное». Название сцены в подсказке не пишется.
// Оглавление, «Путь» и ответы разбора подставляем: в демо-играх сценариев нет
const albums = [
  { key: 'events/00001/Night scene', album: { ev: 'm3e5p0' } },
  { key: 'events/00002/Rain', album: { ev: 'ce7' } },
  { key: 'events/00003/Other secret', album: { ev: 'm4e1p2' } },
];
const SURE = {
  sure: true,
  at: { map: 'Таверна', event: 'Бармен', how: 'talk' },
  need: [
    { kind: 'var', name: '星の村度', want: 50, now: 45, where: [{ map: 'Бар', event: 'Стойка' }, { map: 'Спальня', event: 'Кровать' }, { map: 'Бар', event: 'Окно' }] },
    { kind: 'sw', name: 'Знакомы с барменом', want: true, now: true, where: [{ map: 'Таверна', event: 'Бармен' }] },
  ],
};

async function openScenes(page) {
  await mockScene(page, { albums, scene: () => ({ files: [], steps: [] }) });
  await page.route(/\/api\/journal\/Starfall_Inn(?:\?seen=1)?$/, (route) => route.fulfill({ json: [{ id: 'a1', at: 1, kind: 'scene', label: 'x', key: '3:5:40' }] }));
  const asked = [];
  await page.route(/\/api\/gallery\/Starfall_Inn\/unlock\?/, (route) => {
    const ev = new URL(route.request().url()).searchParams.get('ev');
    asked.push(ev);
    return route.fulfill({ json: ev === 'm4e1p2' ? SURE : { sure: false } });
  });
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await page.locator('.act-gallery').click();
  await page.locator('.gallery-source').nth(1).click();
  await expect(page.locator('.gallery-found > span')).toHaveText('Найдено в игре: 1 из 3');
  return asked;
}

test.describe('как открыть сцену', () => {
  test('ключ — только у невстреченных; подсказка: событие и карта, условие со значением из сейва, где оно меняется; выполненное — тише; названия сцены нет', async ({ page }) => {
    const asked = await openScenes(page);
    await expect(page.locator('.tile-key')).toHaveCount(2);
    await expect(page.locator('.scene-tile.found')).toHaveCount(1);
    // Обёртка .scene-cell теперь у каждой плитки (подпись под ней): у встреченной сцены нет ключа
    await expect(page.locator('.scene-cell', { has: page.locator('.scene-tile.found') }).locator('.tile-key')).toHaveCount(0);
    const key = page.locator('.scene-cell', { hasText: 'Other secret' }).locator('.tile-key');
    await expect(key).toHaveAccessibleName('Как открыть');
    await key.click();
    const hint = page.getByRole('dialog', { name: 'Как открыть сцену' });
    await expect(hint.locator('.unlock-at')).toContainText('Событие «Бармен» на карте «Таверна»');
    await expect(hint.locator('.unlock-at small')).toHaveText('Подойти и нажать кнопку действия');
    const need = hint.locator('.unlock-need li');
    await expect(need).toHaveCount(2);
    await expect(need.first()).toContainText('«星の村度» от 50');
    await expect(need.first().locator('.unlock-now')).toHaveText('у вас 45');
    await expect(need.first().locator('small')).toHaveText('Меняется: «Бар», «Спальня»');
    await expect(need.nth(1)).toHaveClass('met');
    await expect(need.nth(1).locator('.unlock-now')).toHaveText('уже так');
    await expect(hint).not.toContainText('Other secret');
    expect(asked).toEqual(['m4e1p2']);
    // Escape закрывает подсказку, галерея остаётся
    await page.keyboard.press('Escape');
    await expect(hint).toHaveCount(0);
    await expect(page.locator('.gallery')).toBeVisible();
    // Не разобрать — так и говорим
    await page.locator('.scene-cell', { hasText: 'Rain' }).locator('.tile-key').click();
    await expect(page.getByRole('dialog', { name: 'Как открыть сцену' }).locator('.unlock-at')).toContainText('Условие сложное');
    // Нажатие мимо закрывает и плитку под пальцем не открывает
    await page.locator('.gallery-head h2').click();
    await expect(page.getByRole('dialog', { name: 'Как открыть сцену' })).toHaveCount(0);
    await expect(page.locator('.scene')).toHaveCount(0);
  });

  test('«Без спойлеров»: ключ остаётся на закрытой плитке, сама плитка по-прежнему играет сцену (после «Показать»)', async ({ page }) => {
    await openScenes(page);
    await page.getByRole('switch', { name: 'Без спойлеров' }).check();
    await expect(page.locator('.scene-tile.veiled')).toHaveCount(2);
    await expect(page.locator('.scene-cell .tile-key')).toHaveCount(2);
    // Первое нажатие по закрытой плитке открывает её («Показать»), второе играет сцену. Закрытая — та, что с ключом: .scene-cell есть у каждой плитки
    const shut = page.locator('.scene-cell', { has: page.locator('.tile-key') }).first().locator('.scene-tile');
    await shut.click();
    await expect(page.locator('.scene-tile.veiled')).toHaveCount(1);
    await expect(page.locator('.scene')).toHaveCount(0);
    await shut.click();
    await expect(page.locator('.scene')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('switch', { name: 'Без спойлеров' }).uncheck();
  });
});
