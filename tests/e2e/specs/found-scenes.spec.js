import { test, expect, openLibrary, openGame, openTab, expectBlurred } from '../fixtures.js';
import { mockScene } from '../scene.js';

// «Найдено в игре» в окне «Сцены» и концовки в «Пути». Оглавление и «Путь» подставляем: в демо-играх нет ни сценариев, ни записей

test.describe('найдено в игре и концовки', () => {
  const albums = [
    { key: 'events/00001/Night scene', album: { ev: 'm3e5p0' } },
    { key: 'events/00002/Rain', album: { ev: 'ce7' } },
    { key: 'events/00003/Other', album: { ev: 'm4e1p0' } },
  ];

  test('«Сцены»: найдено 1 из 3 (сцена после «Открыть все сцены» не в счёт), золотой уголок, «Без спойлеров» убирает кадр и название', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mockScene(page, { albums, scene: () => ({ files: [], steps: [] }) });
    await page.route(/\/api\/journal\/Starfall_Inn(?:\?seen=1)?$/, (route) => route.fulfill({ json: [
      { id: 'a1', at: 1, kind: 'scene', label: 'x', key: '3:5:40' },
      { id: 'a2', at: 2, kind: 'scene', label: 'y', key: 'ce:7', cheat: true },
    ] }));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await page.locator('.gallery-source').nth(1).click();
    await expect(page.locator('.gallery-found > span')).toHaveText('Найдено в игре: 1 из 3');
    const tiles = page.locator('.gallery-tile.scene-tile');
    await expect(tiles).toHaveCount(3);
    await expect(page.locator('.scene-tile.found')).toHaveCount(1);
    await expect(page.locator('.scene-cell:has(.scene-tile.found) .gallery-name')).toHaveText('Night scene');
    // Уголок — золотой треугольник справа вверху
    expect(await page.locator('.scene-tile.found').evaluate((el) => getComputedStyle(el, '::after').backgroundColor)).toBe('rgb(201, 168, 76)');
    // По умолчанию выключено: ненайденные выглядят как обычно
    const spoil = page.getByRole('switch', { name: 'Без спойлеров' });
    await expect(spoil).not.toBeChecked();
    await expect(page.locator('.scene-tile.veiled')).toHaveCount(0);
    await spoil.check();
    await expect(page.locator('.scene-tile.veiled')).toHaveCount(2);
    await expect(page.locator('.scene-cell:has(.scene-tile.veiled) .gallery-name').first()).toBeHidden();
    await expect(page.locator('.scene-tile.veiled .tile-lock')).toHaveCount(2);   // замок вместо пустой чёрной плитки
    await expect(page.locator('.scene-cell:has(.scene-tile.found) .gallery-name')).toBeVisible();
    // Выбор помнится в этом браузере: закрыли и открыли галерею снова
    await page.locator('.gallery-close').click();
    await page.locator('.act-gallery').click();
    await page.locator('.gallery-source').nth(1).click();
    await expect(page.getByRole('switch', { name: 'Без спойлеров' })).toBeChecked();
    await page.getByRole('switch', { name: 'Без спойлеров' }).uncheck();
  });

  // «Без спойлеров» закрывает игру, которую начали в Mimikin («Путь» не пуст); у остальных всё открыто и есть строка с предложением
  test('«Без спойлеров»: игра не начата — всё открыто и строка с предложением; предложение закрывает ненайденное', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => localStorage.setItem('rpg_scenes_nospoil', '1'));
    await mockScene(page, { albums, scene: () => ({ files: [], steps: [] }) });
    await page.route(/\/api\/journal\/Starfall_Inn(?:\?seen=1)?$/, (route) => route.fulfill({ json: [] }));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await page.locator('.gallery-source').nth(1).click();
    await expect(page.locator('.gallery-offer')).toContainText('не начинали');
    await expect(page.locator('.gallery-tile.scene-tile')).toHaveCount(3);
    await expect(page.locator('.scene-tile.veiled')).toHaveCount(0);
    await expect(page.locator('.scene-cell .gallery-name').first()).toBeVisible();
    await page.locator('.gallery-offer button').click();
    await expect(page.locator('.gallery-offer')).toHaveCount(0);
    await expect(page.locator('.scene-tile.veiled')).toHaveCount(3);
    await expect(page.locator('.gallery-found > span')).toHaveText('Найдено в игре: 0 из 3');
    // Переключатель не начатой игры — её собственный: выключили, и всё снова открыто, общий режим остался включённым
    // Строка с переключателем при этом исчезает (её заменяет предложение), поэтому нажимаем, а не uncheck
    await page.getByRole('switch', { name: 'Без спойлеров' }).click();
    await expect(page.locator('.scene-tile.veiled')).toHaveCount(0);
    await expect(page.locator('.gallery-offer')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('rpg_scenes_nospoil'))).toBe('1');
    await page.evaluate(() => { localStorage.removeItem('rpg_scenes_nospoil_game:Starfall_Inn'); });
  });

  test('«Без спойлеров»: в начатой игре закрытая сцена — размытая миниатюра с «Показать»; нажатие открывает её', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => localStorage.setItem('rpg_scenes_nospoil', '1'));
    await mockScene(page, { albums, scene: () => ({ files: [], steps: [] }) });
    await page.route(/\/api\/journal\/Starfall_Inn(?:\?seen=1)?$/, (route) => route.fulfill({ json: [{ id: 'a1', at: 1, kind: 'scene', label: 'x', key: '3:5:40' }] }));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await page.locator('.gallery-source').nth(1).click();
    await expect(page.locator('.gallery-offer')).toHaveCount(0);
    const veiled = page.locator('.scene-tile.veiled');
    await expect(veiled).toHaveCount(2);
    await expect(veiled.first().locator('.tile-reveal')).toHaveText('Показать');
    // Миниатюра на месте, но размыта; названия нет
    await expect(veiled.first().locator('img')).toBeVisible();
    await expectBlurred(veiled.first().locator('img'));
    await veiled.first().click();
    await expect(page.locator('.scene-tile.veiled')).toHaveCount(1);
    await expect(page.locator('.scene-scene, .scene-box')).toHaveCount(0);   // первое нажатие только открывает, плеер не идёт
  });

  test('«Путь»: концовка — золотая строка «Концовка 2 из 7», «Отметить пройденной?» ставит статус и больше не спрашивает', async ({ page }) => {
    const entries = [
      { id: 'e1', at: Date.now() - 5000, kind: 'ending', label: 'BAD END 3', key: 'text:bad end 3', map: 'Hall' },
      { id: 'e2', at: Date.now() - 1000, kind: 'ending', label: 'Dawn', key: 'title:3:5', map: 'Hall' },
    ];
    // Вкладка «Путь» есть, когда у игры есть моменты или она начата: подставляем один момент
    await page.route(/\/api\/marks\/Ember_and_Frost$/, (route) => route.fulfill({ json: [{ id: 'm1', kind: 'own', label: 'Перед боссом', map: 'Hall', at: Date.now(), thumb: false }] }));
    await page.route(/\/api\/journal\/Ember_and_Frost$/, (route) => route.fulfill({ json: entries }));
    await page.route(/\/api\/journal\/Ember_and_Frost\/room$/, (route) => route.fulfill({ json: null }));
    await page.route(/\/api\/journal\/Ember_and_Frost\/endings$/, (route) => route.fulfill({ json: { total: 7 } }));
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await openTab(page, 'Путь');
    await expect(page.locator('.path-step.ending')).toHaveCount(2);
    await expect(page.locator('.path-step.ending .path-txt').nth(1)).toContainText('Концовка 2 из 7: Dawn');
    await expect(page.locator('.path-step.ending .path-txt').nth(1)).toContainText('вернулись на титул');
    await expect(page.locator('.path-stats')).toContainText('2концовки');
    await page.locator('.path-chips .chip', { hasText: 'Концовки' }).click();
    await expect(page.locator('.path-step')).toHaveCount(2);
    const ask = page.locator('.path-ask');
    await expect(ask).toContainText('Отметить игру пройденной?');
    await ask.getByRole('button', { name: 'Не сейчас' }).click();
    await expect(ask).toHaveCount(0);
    // Ответили — в этом браузере больше не спрашиваем
    await openTab(page, 'Обзор');
    await openTab(page, 'Путь');
    await expect(page.locator('.path-ask')).toHaveCount(0);
  });
});
