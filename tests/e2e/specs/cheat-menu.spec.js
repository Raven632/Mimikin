import { test, expect } from '../fixtures.js';
import { startCheats, FRAME } from './cheat-demo.js';

// Чит-меню поверх настоящей страницы игры с сервера игр и настоящего rpg-fixes. Демо-игра — не RPG Maker (своих героев и
// предметов у неё нет), поэтому движок в миниатюре кладём в страницу сами (cheat-demo.js); панель и её стили — настоящие
const startGame = async (page, viewport) => (await startCheats(page, viewport)).frame;

const measure = (frame) => frame.evaluate(() => {
  const box = (s) => document.querySelector(`#_cheats ${s}`).getBoundingClientRect();
  const panel = document.querySelector('#_cheats').getBoundingClientRect();
  // Прокручивается тело (компьютер) или вся середина (шторка на телефоне: наборы и шаг уходят вместе со списком)
  const scroller = [...document.querySelectorAll('#_cheats ._ch_body, #_cheats ._ch_sc')].find((n) => getComputedStyle(n).overflowY === 'auto');
  return {
    rail: box('._ch_rail').height,
    rb: [...document.querySelectorAll('#_cheats ._ch_rb')].map((n) => n.getBoundingClientRect().height).find((h) => h > 0),
    fits: panel.top >= 0 && panel.left >= 0 && panel.bottom <= innerHeight && panel.right <= innerWidth,
    scrolls: !!scroller && scroller.scrollHeight > scroller.clientHeight,
  };
});

// Вкладка «Мир» с картами как в больших играх библиотеки (800). Герой на карте 1 «Town», у карты 7 «Forest» в сейве есть свои
// переключатели событий — она в «Уже были». Перенос и клавиши, которые дошли бы до игры (её слушатель — на документе), записываем
async function startWorld(page, viewport) {
  const frame = await startGame(page, viewport);
  await frame.evaluate(() => {
    const names = { 1: 'Town', 7: 'Forest', 512: 'ダンジョン１Ｆ' };
    window.$dataMapInfos = [null, ...Array.from({ length: 800 }, (_, i) => ({ id: i + 1, name: names[i + 1] || `Map ${i + 1}`, order: i + 1, parentId: i + 1 > 500 ? 500 : 0 }))];
    window.$gameSelfSwitches = { _data: { '7,3,A': true } };
    window.Scene_Map = class {};
    window.SceneManager = { _scene: new window.Scene_Map() };
    window.__moves = [];
    Object.assign(window.$gamePlayer, { x: 1, y: 1, direction: () => 2, reserveTransfer: (...a) => window.__moves.push(a) });
    window.__gameKeys = [];
    document.addEventListener('keydown', (e) => window.__gameKeys.push(e.key));
  });
  const panel = page.frameLocator(FRAME).locator('#_cheats');
  await panel.getByRole('tab', { name: 'Карта' }).click();
  return { frame, panel, field: panel.getByRole('combobox', { name: 'Карта' }), list: panel.getByRole('listbox') };
}

test('чит-меню: числа — одно правило: [−] значение [+], общий шаг, «Макс», своё число с цифровой клавиатурой; системных списков нет', async ({ page }) => {
  const { frame, panel } = await startCheats(page, { width: 1280, height: 720 });
  await expect(panel.getByText('Вылечить всех')).toBeVisible();
  expect(await frame.evaluate(() => document.querySelectorAll('#_cheats select').length)).toBe(0);
  // Характеристики — теми же строками, что уровень и деньги
  const attack = panel.locator('._ch_nr', { hasText: /^Атака/ });
  await expect(attack.locator('._ch_val')).toHaveText('64');
  await panel.locator('._ch_step button', { hasText: /^10$/ }).click();
  await attack.getByRole('button', { name: 'Больше' }).click();
  await expect(attack.locator('._ch_val')).toHaveText('74');
  // Шаг один на всю панель и запоминается на игру
  await panel.getByRole('tab', { name: 'Вещи' }).click();
  await expect(panel.locator('._ch_step button._on')).toHaveText('10');
  expect(await frame.evaluate(() => JSON.parse(localStorage.getItem(`rpgCheatsStars_${window.__RPG.id}`) || '{}').step)).toBe(10);
  // «−» гаснет на нуле
  const item = panel.locator('._ch_nr', { hasText: /^1\. Item 1/ });
  await expect(item.getByRole('button', { name: 'Меньше' })).toBeDisabled();
  await item.getByRole('button', { name: 'Больше' }).click();
  await expect(item.locator('._ch_val')).toHaveText('10');
  // Нажал на число — точное значение: поле с цифровой клавиатурой
  await item.locator('._ch_val').click();
  const field = panel.locator('input._ch_val');
  await expect(field).toHaveAttribute('inputmode', 'numeric');
  await expect(field).toHaveAttribute('enterkeyhint', 'done');
  await field.fill('250');
  await field.press('Enter');
  // Выше предела движка (99) не уйти
  await expect(item.locator('._ch_val')).toHaveText('99');
  await expect(item.getByRole('button', { name: 'Больше' })).toBeDisabled();
  // Esc отменяет ввод, панель остаётся
  await item.locator('._ch_val').click();
  await panel.locator('input._ch_val').fill('5');
  await panel.locator('input._ch_val').press('Escape');
  await expect(item.locator('._ch_val')).toHaveText('99');
  await expect(panel).toBeVisible();
  // «Макс» у денег: предел отряда
  const gold = panel.locator('._ch_nr', { hasText: /^Деньги/ });
  await gold.getByRole('button', { name: 'Макс' }).click();
  await expect(gold.locator('._ch_val')).toHaveText('99 999 999');
});

test.describe('чит-меню: вкладки', () => {
  for (const [name, viewport, tuneName] of [
    ['компьютер', { width: 1280, height: 720 }, 'Тонкая настройка'],
    ['телефон', { width: 390, height: 844 }, 'Настройка'],
    ['телефон лёжа', { width: 844, height: 390 }, 'Настройка'],
  ]) {
    test(`${name}: лента значков на месте, длинный список её не выдавливает, назад на «Герои» можно, панель не вылезает за экран`, async ({ page }) => {
      const { frame, panel } = await startCheats(page, viewport);
      const heroes = panel.getByRole('tab', { name: 'Герои' });
      await expect(panel.getByText('Вылечить всех')).toBeVisible();
      // «Изменения» на телефоне — кнопкой в шапке шторки, а не в ленте
      await expect(panel.getByRole('tab')).toHaveCount(viewport.width <= 760 ? 6 : 7);
      const start = await measure(frame);
      expect(start.rb).toBeGreaterThanOrEqual(44);
      for (const [tab, row] of [['Вещи', 'Item 1'], [tuneName, 'Var 1']]) {
        await panel.getByRole('tab', { name: tab }).click();
        await expect(panel.locator('._ch_item', { hasText: row }).first()).toBeVisible();
        const now = await measure(frame);
        // Список и правда длиннее панели: иначе ленте нечем было бы мешать
        expect(now.scrolls).toBe(true);
        expect(now.rail).toBe(start.rail);
        expect(now.fits).toBe(true);
        // Настоящий щелчок: Playwright проверит, что под точкой — сам значок, а не список
        await heroes.click();
        await expect(heroes).toHaveAttribute('class', /_on/);
        await expect(panel.getByText('Вылечить всех')).toBeVisible();
      }
    });
  }
});

test('чит-меню: телепорт — карта поиском среди 800: номер и название, стрелки, Enter выбирает, второй Enter переносит; игра клавиш не видит', async ({ page }) => {
  const { frame, panel, field, list } = await startWorld(page, { width: 1280, height: 720 });
  await expect(panel.locator('select')).toHaveCount(0);
  await expect(field).toHaveAttribute('placeholder', '1. Town');
  await expect(list).toBeHidden();
  await field.click();
  // Без запроса: где герой, где были, дальше все по порядку — не больше 60 строк, остальное числом
  await expect(list).toBeVisible();
  await expect(list.getByRole('option')).toHaveCount(60);
  await expect(list.getByRole('option').nth(0)).toContainText('Town');
  await expect(list.getByRole('option').nth(1)).toContainText('Forest');
  await expect(list).toContainText('Уже были и отмеченные');
  await expect(list).toContainText('и ещё 740');
  // Набор перерисовывает только список: фокус остаётся в поле
  await field.pressSequentially('51');
  await expect(field).toBeFocused();
  await expect(list.getByRole('option').first()).toHaveText(/^51\s*Map 51$/);
  await expect(list.getByRole('option').nth(1)).toContainText('510');
  await field.fill('５１２');
  await expect(list.getByRole('option').first()).toContainText('ダンジョン１Ｆ');
  await field.fill('forest');
  await expect(list.getByRole('option')).toHaveCount(1);
  // ↓↓ без запроса: с выбранной Town — на Forest, потом на Map 2; Enter выбирает и закрывает список
  await field.fill('');
  await field.press('ArrowDown');
  await field.press('ArrowDown');
  await expect(list.locator('._ch_map._act')).toContainText('Map 2');
  await field.press('Enter');
  await expect(list).toBeHidden();
  await expect(field).toHaveAttribute('placeholder', '2. Map 2');
  await expect(field).toBeFocused();
  // Esc: первый закрывает только список, второй — панель
  await field.press('ArrowDown');
  await expect(list).toBeVisible();
  await field.press('Escape');
  await expect(list).toBeHidden();
  await expect(panel).toBeVisible();
  await field.press('Escape');
  await expect(panel).toBeHidden();
  expect(await frame.evaluate(() => window.__gameKeys)).toEqual([]);
  // Открыли снова — карта снова та, где герой; набрали, Enter, Enter — перенос
  await frame.evaluate(() => window.__rpgCheats.open());
  await page.waitForTimeout(400);
  await expect(field).toHaveAttribute('placeholder', '1. Town');
  await field.click();
  await field.pressSequentially('Forest');
  await field.press('Enter');
  await field.press('Enter');
  await expect(panel).toBeHidden();
  expect(await frame.evaluate(() => window.__moves)).toEqual([[7, 1, 1, 2, 0]]);
  expect(await frame.evaluate(() => window.__gameKeys)).toEqual([]);
  // Панель закрыта — клавиши снова игре
  await page.keyboard.press('ArrowLeft');
  expect(await frame.evaluate(() => window.__gameKeys)).toEqual(['ArrowLeft']);
});

test.describe('чит-меню: телепорт пальцем', () => {
  test.use({ hasTouch: true });
  for (const [name, viewport] of [['телефон', { width: 390, height: 844 }], ['телефон лёжа', { width: 844, height: 390 }]]) {
    test(`${name}: касание открывает список, касание строки выбирает и прячет клавиатуру, панель в экране`, async ({ page }) => {
      const { frame, panel, field, list } = await startWorld(page, viewport);
      await field.tap();
      await expect(list).toBeVisible();
      expect((await measure(frame)).fits).toBe(true);
      await field.fill('fore');
      const row = list.locator('._ch_map', { hasText: 'Forest' });
      expect((await row.boundingBox()).height).toBeGreaterThanOrEqual(36);
      await row.tap();
      await expect(list).toBeHidden();
      await expect(field).not.toBeFocused();
      await expect(field).toHaveAttribute('placeholder', '7. Forest');
      expect((await measure(frame)).fits).toBe(true);
      await panel.getByRole('button', { name: 'Перенести' }).tap();
      await expect(panel).toBeHidden();
      expect(await frame.evaluate(() => window.__moves)).toEqual([[7, 1, 1, 2, 0]]);
    });
  }
});

// Подписи переменных и переключателей (services/cheatNames.js). Нейросети в e2e нет: ответы сервера подменены, подписи и цена —
// выдуманные, снимки показывают только вид
test('чит-меню: подписи переменных — кнопка владельца с ценой и ход; подпись вместо имени автора, оно при наведении; поиск по обоим; группы', async ({ page }) => {
  let info = { labels: { v: {}, s: {} }, state: 'idle', done: 0, total: 0, price: { todo: 412, usd: 0.0194, sec: 150 } };
  const posts = [];
  await page.route(/:3001\/hints\/[^/]+\/[^/]+\/cheat-names(\?.*)?$/, (route) => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().postDataJSON());
      info = { ...info, state: 'running', done: 0, total: 412 };
    }
    return route.fulfill({ json: info });
  });
  const frame = await startGame(page, { width: 1280, height: 720 });
  await frame.evaluate(() => {
    Object.assign(window.$dataSystem.variables, { 1: '好感度_リラ', 2: '\\C[2]所持金', 3: 'EV012', 4: 'カメラX' });
    window.$dataSystem.switches[1] = '鍛冶場シーン見た';
  });
  const panel = page.frameLocator(FRAME).locator('#_cheats');
  await panel.getByRole('tab', { name: 'Тонкая настройка' }).click();
  const go = panel.getByRole('button', { name: 'Подписать понятными словами — около 1,9 ¢' });
  await expect(go).toBeVisible();
  await expect(panel).toContainText('Нейросеть прочтёт имена автора (412) и где игра их меняет и подпишет по-русски, примерно за 3 мин.');
  await page.screenshot({ path: 'e2e/report/cheat-names-offer.png' });
  await go.click();
  expect(posts).toEqual([{ lang: 'ru' }]);
  await expect(panel.getByRole('status')).toHaveText('Подписываю: 0 из 412');
  info = { ...info, done: 160 };
  await expect(panel.getByRole('status')).toHaveText('Подписываю: 160 из 412', { timeout: 6000 });
  // Проход дошёл: список перерисовался сам, кнопки больше нет
  info = { labels: { v: { 1: { t: 'Симпатия Лиры', g: 'love' }, 2: { t: 'Деньги', g: 'money' }, 4: { t: 'Камера: X', g: 'tech' } }, s: { 1: { t: 'Сцена в кузнице пройдена', g: 'scene' } } },
    state: 'idle', done: 0, total: 0, price: { todo: 0, usd: 0, sec: 0 } };
  const rows = panel.locator('._ch_item');
  // Номера в названии нет: он в подсказке; служебные — в конце списка
  await expect(rows.first()).toContainText('Симпатия Лиры', { timeout: 6000 });
  await expect(rows.first()).not.toContainText('1.');
  await expect(rows.first().locator('._ch_rt[title]')).toHaveAttribute('title', 'Номер в игре: 1\nВ игре: 好感度_リラ');
  // Служебная — в самом конце списка, за пределом первых строк: ищем её
  const find = panel.getByRole('textbox', { name: 'Поиск: подпись, имя в игре или номер' });
  await find.fill('камера');
  await expect(rows.first().locator('._ch_rt[title]')).toHaveAttribute('title', 'Номер в игре: 4\nВ игре: カメラX\nСлужебная: её меняет сама игра');
  await find.fill('');
  await expect(go).toHaveCount(0);
  await expect(panel.getByRole('status')).toHaveCount(0);
  await page.screenshot({ path: 'e2e/report/cheat-names-labels.png' });
  // Группы: только те, что есть у подписей; служебные — без чипа
  const body = panel.locator('._ch_body');
  await expect(body.locator('._ch_chips').nth(1).locator('._ch_chip')).toHaveText(['Все', 'Деньги', 'Симпатия']);
  await body.locator('._ch_chip', { hasText: /^Деньги$/ }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Деньги');
  await body.locator('._ch_chip', { hasText: /^Все$/ }).click();
  // Поиск по имени автора: строка нашлась — имя видно рядом; набор не сбивает фокус
  const search = panel.getByRole('textbox', { name: 'Поиск: подпись, имя в игре или номер' });
  await search.fill('好感度');
  await expect(rows).toHaveCount(1);
  await expect(rows.first().locator('._ch_orig')).toHaveText('好感度_リラ');
  await expect(search).toBeFocused();
  await search.fill('деньги');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Деньги');
  await expect(rows.first().locator('._ch_orig')).toHaveCount(0);
  await body.locator('._ch_chip', { hasText: /^Переключатели$/ }).click();
  await expect(rows.first()).toContainText('Сцена в кузнице пройдена');
  await expect(body.locator('._ch_chips').nth(1).locator('._ch_chip')).toHaveText(['Все', 'Сцены']);
  await page.screenshot({ path: 'e2e/report/cheat-names-switches.png' });
});
