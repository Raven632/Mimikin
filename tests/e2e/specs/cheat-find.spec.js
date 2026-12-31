import { test, expect } from '../fixtures.js';
import { startCheats, roomScenes, later } from './cheat-demo.js';

// Чит-меню, шаг 2: ★ у чего угодно и вкладка «Отмечено», один поиск сверху, «Найти число с экрана» с заморозкой, сцены
// («Открыто 3 из 13», «Подробнее»), отмеченные карты в списке переноса
const DESK = { width: 1440, height: 900 };

const stars = (frame) => frame.evaluate(() => JSON.parse(localStorage.getItem(`rpgCheatsStars_${window.__RPG.id}`) || '{}'));
const modes = (frame) => frame.evaluate(() => JSON.parse(localStorage.getItem(`rpgCheatsModes_${window.__RPG.id}`) || '{}'));

test('чит-меню: ★ у чита, вещи, числа и карты; вкладка «Отмечено» первая, помнится, строки в ней те же', async ({ page }) => {
  const { frame, panel } = await startCheats(page, DESK, { maps: 6 });
  // Отмеченного нет — вкладки ★ нет
  await expect(panel.getByRole('tab', { name: 'Отмечено' })).toBeHidden();
  const god = panel.locator('._ch_tg', { hasText: 'Бессмертие' });
  await god.getByRole('button', { name: 'Отметить звёздочкой' }).click();
  await expect(panel.getByRole('tab', { name: 'Отмечено' })).toBeVisible();
  // Уровень, потом вещь из «Вещей»
  await panel.locator('._ch_nr', { hasText: /^Уровень/ }).getByRole('button', { name: 'Отметить звёздочкой' }).click();
  await panel.getByRole('tab', { name: 'Вещи' }).click();
  await panel.locator('._ch_nr', { hasText: /^3\. Item 3/ }).getByRole('button', { name: 'Отметить звёздочкой' }).click();
  // Число из «Тонкой настройки» и карта из списка переноса
  await panel.getByRole('tab', { name: 'Тонкая настройка' }).click();
  await panel.locator('._ch_nr', { hasText: /^Var 7/ }).getByRole('button', { name: 'Отметить звёздочкой' }).click();
  await panel.getByRole('tab', { name: 'Карта' }).click();
  await panel.getByRole('combobox', { name: 'Карта' }).click();
  await panel.getByRole('option', { name: /Forest/ }).getByRole('button', { name: 'Отметить звёздочкой' }).click();
  // Список остался открыт, звезда горит
  await expect(panel.getByRole('option', { name: /Forest/ }).locator('._ch_star')).toHaveClass(/_on/);
  expect(await stars(frame)).toMatchObject({ cheats: ['god', 'level'], items: ['i3'], vars: [7], maps: [2], tab: 'map' });
  // Вкладка ★: те же строки, у них же звёзды горят; число и вещь правятся там же
  await panel.getByRole('tab', { name: 'Отмечено' }).click();
  await expect(panel.locator('._ch_h')).toHaveText('Отмечено');
  await expect(panel.locator('._ch_tg', { hasText: 'Бессмертие' })).toBeVisible();
  const item = panel.locator('._ch_nr', { hasText: /^3\. Item 3/ });
  await item.getByRole('button', { name: 'Больше' }).click();
  await expect(item.locator('._ch_val')).toHaveText('1');
  await expect(panel.locator('._ch_nr', { hasText: /^Var 7/ })).toBeVisible();
  await expect(panel.locator('._ch_item', { hasText: 'Forest' })).toBeVisible();
  expect((await stars(frame)).tab).toBe('star');
  // Сняли звезду — строка уходит; снял всё — вкладки нет
  await panel.locator('._ch_item', { hasText: 'Forest' }).getByRole('button', { name: 'Снять звёздочку' }).click();
  await expect(panel.locator('._ch_item', { hasText: 'Forest' })).toHaveCount(0);
  for (let i = 0; i < 4; i++) await panel.getByRole('button', { name: 'Снять звёздочку' }).first().click();
  await expect(panel.getByRole('tab', { name: 'Отмечено' })).toBeHidden();
  await expect(panel.locator('._ch_h')).toHaveText('Герои');
});

test('чит-меню: один поиск сверху — читы с синонимами, вещи, числа, карты; строки живые, Escape стирает запрос', async ({ page }) => {
  const { frame, panel } = await startCheats(page, DESK, { maps: 6 });
  await frame.evaluate(() => { window.$gameVariables.setValue(12, 35); });
  const q = panel.getByRole('textbox', { name: 'Найти чит, вещь, число или карту' });
  await q.fill('неуязв');
  await expect(panel.locator('._ch_label')).toHaveText(['Читы']);
  await expect(panel.locator('._ch_tg', { hasText: 'Бессмертие' })).toBeVisible();
  // Предмет выдаётся прямо из поиска
  await q.fill('item 12');
  await expect(panel.locator('._ch_label')).toHaveText(['Вещи']);
  const item = panel.locator('._ch_nr', { hasText: /^12\. Item 12/ });
  await item.getByRole('button', { name: 'Больше' }).click();
  expect(await frame.evaluate(() => window.__bag.i[12])).toBe(1);
  // Номер: число с таким номером, рядом тихо «№12»
  await q.fill('12');
  await expect(panel.locator('._ch_label')).toContainText(['Вещи', 'Переменные', 'Переключатели']);
  const num = panel.locator('._ch_nr', { hasText: /^Var 12(?!\d)/ });
  await expect(num.locator('._ch_orig')).toHaveText('№12');
  await expect(num.locator('._ch_val')).toHaveText('35');
  // Номера в названии нет
  await expect(num.locator('._ch_rt')).not.toContainText(/^12\./);
  // Карта: перенос из поиска
  await q.fill('forest');
  await panel.locator('._ch_item', { hasText: 'Forest' }).getByRole('button', { name: 'Перенести' }).click();
  await expect(panel).toBeHidden();
  expect(await frame.evaluate(() => window.__moves)).toEqual([[2, 5, 7, 2, 0]]);
  await frame.evaluate(() => window.__rpgCheats.open());
  await page.waitForTimeout(400);
  // Панель открылась заново — запрос стёрт
  await expect(q).toHaveValue('');
  await q.fill('zzzzzz');
  await expect(panel.getByText('Ничего не нашлось')).toBeVisible();
  await q.press('Escape');
  await expect(q).toHaveValue('');
  await expect(panel).toBeVisible();
  await expect(panel.locator('._ch_h')).toHaveText('Герои');
});

test('чит-меню: найти число с экрана — ввёл 35, число изменилось, ввёл новое — одно; подписать, ★, заморозить; помнится и снимается в «Включено»', async ({ page }) => {
  const { frame, panel } = await startCheats(page, DESK);
  await frame.evaluate(() => { for (const id of [12, 30, 44]) window.$gameVariables.setValue(id, 35); });
  await panel.getByRole('tab', { name: 'Тонкая настройка' }).click();
  const box = panel.locator('._ch_find2');
  await expect(box).toContainText('Найти число с экрана');
  // Ноль подходит тысячам чисел — поиск не начинаем
  await box.getByRole('textbox', { name: 'Число на экране' }).fill('0');
  await box.getByRole('button', { name: 'Найти' }).click();
  await expect(box).toContainText('Ноль подходит тысячам чисел');
  await box.getByRole('textbox', { name: 'Число на экране' }).fill('35');
  await box.getByRole('textbox', { name: 'Число на экране' }).press('Enter');
  await expect(box.locator('._ch_fn')).toHaveText('Подходит: 3');
  await frame.evaluate(() => { window.$gameVariables.setValue(12, 36); window.$gameVariables.setValue(30, 20); });
  await box.getByRole('button', { name: 'Стало больше' }).click();
  await expect(box.locator('._ch_fn')).toHaveText('Осталось одно — вот оно');
  await expect(box.locator('._ch_found')).toHaveCount(1);
  await expect(box.locator('._ch_found ._ch_val')).toHaveText('36');
  // Подписать — Enter сохраняет; подпись видна в списке переменных и в поиске
  await box.getByRole('button', { name: 'Подписать' }).click();
  await box.getByRole('textbox', { name: 'Своя подпись' }).fill('Любовь Селесты');
  await box.getByRole('textbox', { name: 'Своя подпись' }).press('Enter');
  await expect(box.locator('._ch_found ._ch_rt')).toContainText('Любовь Селесты');
  expect((await stars(frame)).labels).toEqual({ v: { 12: 'Любовь Селесты' }, s: {} });
  // ★ и заморозка
  await box.locator('._ch_found').getByRole('button', { name: 'Отметить звёздочкой' }).click();
  await box.getByRole('button', { name: 'Заморозить' }).click();
  expect((await modes(frame)).frozen).toEqual({ v: { 12: 36 }, gold: null });
  expect((await modes(frame)).rates).toBe(true);
  expect((await stars(frame)).vars).toEqual([12]);
  await expect(box.getByRole('button', { name: 'Разморозить' })).toBeVisible();
  // Поиск по своей подписи находит число
  const q = panel.getByRole('textbox', { name: 'Найти чит, вещь, число или карту' });
  await q.fill('селест');
  await expect(panel.locator('._ch_nr', { hasText: /^Любовь Селесты/ })).toBeVisible();
  await q.press('Escape');
  // Снять: из «Включено»
  await later(frame);
  await panel.getByRole('tab', { name: 'Тонкая настройка' }).click();
  await panel.getByRole('button', { name: 'Включено: 1' }).click();
  await panel.getByRole('button', { name: 'Снять: Заморожено: Любовь Селесты' }).click();
  expect((await modes(frame)).frozen).toEqual({ v: {}, gold: null });
  // «Начать заново» — раскрытый список сначала свернуть: под ним читы не нажимаются
  await panel.locator('._ch_onb').click();
  await box.getByRole('button', { name: 'Начать заново' }).click();
  await expect(box).toContainText('Введите число, которое видите в игре');
});

test('чит-меню: деньги — значок заморозки в строке; «Начать заново» и «ничего не подходит» понятны', async ({ page }) => {
  const { frame, panel } = await startCheats(page, DESK);
  await panel.getByRole('tab', { name: 'Вещи' }).click();
  await panel.locator('._ch_nr', { hasText: /^Деньги/ }).getByRole('button', { name: /Заморозить/ }).click();
  expect((await modes(frame)).frozen).toEqual({ v: {}, gold: 12450 });
  await later(frame);
  await panel.getByRole('tab', { name: 'Вещи' }).click();
  await panel.getByRole('button', { name: 'Включено: 1' }).click();
  await expect(panel.locator('._ch_onrow')).toHaveText('Деньги заморожены');
  await panel.getByRole('button', { name: 'Снять всё' }).click();
  expect((await modes(frame)).frozen).toEqual({ v: {}, gold: null });
  // Число, которого нет ни в одной переменной: понятный тупик
  await panel.getByRole('tab', { name: 'Тонкая настройка' }).click();
  const box = panel.locator('._ch_find2');
  await box.getByRole('textbox', { name: 'Число на экране' }).fill('12450');
  await box.getByRole('button', { name: 'Найти' }).click();
  await expect(box).toContainText('Такого числа нет среди переменных');
  await expect(box.getByRole('button', { name: 'Начать заново' })).toBeVisible();
});

test('чит-меню: сцены — «Открыто 2 из 5» клетками, одна «Открыть все», строка про момент; номера и счётчики — под «Подробнее»', async ({ page }) => {
  const { frame, panel } = await startCheats(page, DESK);
  await roomScenes(page, frame, 5, 2);
  await panel.getByRole('tab', { name: 'Сцены' }).click();
  await expect(panel.locator('._ch_cnt')).toHaveText('Открыто 2 из 5', { timeout: 15_000 });
  await expect(panel.locator('._ch_cells i')).toHaveCount(5);
  await expect(panel.locator('._ch_cells i._on')).toHaveCount(2);
  await expect(panel.locator('._ch_note2')).toHaveText('Перед этим сохраню момент — можно вернуться');
  await expect(panel.getByRole('button', { name: 'Открыть все', exact: true })).toBeVisible();
  // Два абзаца-предупреждения ушли, номера переключателей — под «Подробнее»
  await expect(panel.getByText(/Меняет эту игру/)).toHaveCount(0);
  await expect(panel.getByText(/Scene Bath 3/)).toHaveCount(0);
  await panel.getByRole('button', { name: 'Подробнее' }).click();
  await expect(panel.getByText(/3\. Scene Bath 3/)).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Скрыть подробности' })).toBeVisible();
});
