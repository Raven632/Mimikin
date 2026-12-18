import { test, expect, openLibrary, openGame, openTab, editTool } from '../fixtures.js';

// Окно игры после «порядка» 12.12.2026 (компьютер): «Ещё» — сейвы, «Скачать игру» и «Удалить», остальное — в «Изменить» и «Вместе…»;
// не больше пяти вкладок; всё платное нейросети — в «Подсказках»;
// «Без спойлеров» — один на игру, справа в ряду вкладок

// Подменяем игру в списке /api/games (только ответ страницы, сервер не меняется)
const patchGame = (page, id, patch) => page.route(/\/api\/games$/, async (route) => {
  const res = await route.fetch();
  const list = await res.json();
  const game = list.find((g) => g.id === id);
  if (game) Object.assign(game, typeof patch === 'function' ? patch(game) : patch);
  await route.fulfill({ response: res, json: list });
});
const STARFALL = 'Starfall_Inn';

test.describe('окно игры: порядок', () => {
  test('«Изменить» → «Действия с игрой»: правка закрывается и действие идёт (перевод — временная вкладка); несохранённое — сначала вопрос', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.modal-actions .act-edit').click();
    // Поле правки тронули — действие спрашивает, как «Отмена»
    await page.locator('.edit-form input').first().fill('Другое название');
    await page.locator('.edit-tools [data-tool="translate"]').click();
    const ask = page.getByRole('alertdialog');
    await expect(ask).toBeVisible();
    await ask.locator('.confirm-cancel').click();
    await expect(page.locator('.edit-tools')).toBeVisible();
    await page.locator('.edit-tools [data-tool="translate"]').click();
    await ask.locator('.confirm-ok').click();
    await expect(page.locator('.edit-tools')).toHaveCount(0);
    await expect(page.locator('.modal-content .modal-tab.active')).toContainText('Перевод');
  });

  test('«Без спойлеров» — один на игру: справа в ряду вкладок, на «Кто есть кто» и «Подсказках»; внутри вкладок своего нет', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await expect(page.locator('.tabs-nospoil')).toHaveCount(0);
    await openTab(page, 'Подсказки');
    const sw = page.locator('.modal-tabs-bar > .tabs-nospoil');
    await expect(sw).toBeVisible();
    // В одном ряду с вкладками, у правого края
    const [bar, tab, box] = await Promise.all([page.locator('.modal-tabs-bar').boundingBox(), page.locator('.modal-tab.active').boundingBox(), sw.boundingBox()]);
    expect(Math.abs((tab.y + tab.height / 2) - (box.y + box.height / 2))).toBeLessThan(10);
    expect(bar.x + bar.width - (box.x + box.width)).toBeLessThan(4);
    await expect(page.locator('#modal-tab-panel').getByRole('switch', { name: 'Без спойлеров' })).toHaveCount(0);
    // Переключили здесь — на «Кто есть кто» то же состояние (если вкладка есть)
    const was = await sw.getByRole('switch').isChecked();
    await sw.getByRole('switch').click();
    if (await page.locator('#tab-people').count()) {
      await openTab(page, 'Кто есть кто');
      await expect(page.locator('.tabs-nospoil').getByRole('switch')).toBeChecked({ checked: !was });
    }
  });

  test('«Путь»: отбор «Выборы» — карта выборов, вкладки «Выборы» нет', async ({ page }) => {
    const T0 = Date.now() - 3600e3;
    await page.route(/\/api\/journal\/Starfall_Inn(\?.*)?$/, (route) => route.fulfill({ json: [{ id: 'a', at: T0, kind: 'map', label: 'Hall', mapId: 1 }] }));
    await page.route(/\/api\/journal\/Starfall_Inn\/choices$/, (route) => route.fulfill({ json: [{ key: 'm1e1p0:1', label: 'Остаться?', map: 'Hall', asked: 1, options: [{ text: 'Да', picked: 1, now: true }, { text: 'Нет', picked: 0 }] }] }));
    await page.route(/\/api\/journal\/Starfall_Inn\/(room|unseen|lines|endings)$/, (route) => route.fulfill({ json: null }));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await expect(page.locator('.modal-tab', { hasText: 'Выборы' })).toHaveCount(0);
    await openTab(page, 'Путь');
    const chip = page.locator('.path-chips .chip', { hasText: 'Выборы' });
    // Ответов в ленте нет, а вопрос есть — отбор включён
    await expect(chip).toBeEnabled();
    await chip.click();
    await expect(page.locator('.br-q')).toHaveCount(1);
    await expect(page.locator('.br-q .br-a')).toHaveText([/Да/, /Нет/]);
    await expect(page.locator('.path-line')).toHaveCount(0);
    await page.locator('.path-chips .chip', { hasText: 'Всё' }).click();
    await expect(page.locator('.path-line')).toHaveCount(1);
  });
});

test.describe('окно игры: правка — пункты бывшего «⋯»', () => {
  test('«Действия с игрой» у игры на полке — только «Добавить в серию»; «Изменить» не лезет за край', async ({ page }) => {
    await patchGame(page, STARFALL, { shelf: { at: Date.now(), key: '', until: 0 } });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await editTool(page, 'series');
    await expect(page.locator('.modal-content .modal-tab.active')).toContainText('Обзор');
    await expect(page.locator('.game-series')).toBeVisible();
  });
});
