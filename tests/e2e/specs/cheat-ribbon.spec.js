import { test, expect } from '../fixtures.js';
import { startCheats } from './cheat-demo.js';

// Чит-меню, раскладка «лента значков»: наборы и «Включено», отмена и «Последние изменения», режимы боя, шторка на телефоне,
// игра уменьшается под панелью (__rpgReserve), значок на ⚙ (__rpgCheatsBadge)
const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

// Мост rpg-fixes подменяем своим: записываем, что чит-меню просит у игры
async function bridges(frame) {
  await frame.evaluate(() => {
    window.__reserve = [];
    window.__badge = [];
    window.__rpgReserve = (r) => window.__reserve.push(r);
    window.__rpgCheatsBadge = (on) => window.__badge.push(on);
  });
}
const modes = (frame) => frame.evaluate(() => JSON.parse(localStorage.getItem(`rpgCheatsModes_${window.__RPG.id}`) || '{}'));

test('чит-меню: наборы над содержимым; включил — строка «Включено», набор подсвечен; «Снять всё» возвращает «Как в игре»', async ({ page }) => {
  const { frame, panel } = await startCheats(page, DESK);
  await bridges(frame);
  await expect(panel.locator('._ch_pre1')).toContainText('Как в игре');
  await expect(panel.locator('._ch_strip')).toHaveCount(0);
  const easy = panel.getByRole('button', { name: 'Лёгкая игра' });
  await easy.click();
  await expect(easy).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.locator('._ch_strip')).toContainText('Включено: бессмертие, бои реже, опыт ×2');
  expect(await modes(frame)).toMatchObject({ enc: 0.5, exp: 2, rates: true });
  // Значок на ⚙ — через мост rpg-fixes
  expect(await frame.evaluate(() => window.__badge.at(-1))).toBe(true);
  // Раскрыть: каждая позиция со своим «Снять», внизу — наборы с описанием
  await panel.getByRole('button', { name: 'Что включено' }).click();
  await expect(panel.locator('._ch_onrow')).toHaveText(['Бессмертие — весь отряд', 'Случайные бои — реже', 'Опыт за бой ×2']);
  await panel.getByRole('button', { name: 'Снять: Опыт за бой ×2' }).click();
  expect((await modes(frame)).exp).toBe(1);
  await expect(panel.locator('._ch_onrow')).toHaveCount(2);
  await panel.getByRole('button', { name: 'Снять всё' }).click();
  await expect(panel.locator('._ch_strip')).toHaveCount(0);
  await expect(panel.locator('._ch_pre1')).toContainText('Как в игре');
  expect(await frame.evaluate(() => window.__badge.at(-1))).toBe(false);
  // «Только сюжет»: нажал второй раз — снял
  const story = panel.getByRole('button', { name: 'Только сюжет' });
  await story.click();
  await expect(story).toHaveAttribute('aria-pressed', 'true');
  expect(await modes(frame)).toMatchObject({ enc: 0, autoBattle: true, speed: 5, lockSpeed: true });
  await story.click();
  await expect(panel.locator('._ch_strip')).toHaveCount(0);
});

test('чит-меню: изменённое вспыхивает, рядом «Отменить»; «Последние изменения» откатывают каждое', async ({ page }) => {
  const { frame, panel } = await startCheats(page, DESK);
  const level = panel.locator('._ch_nr', { hasText: /^Уровень/ });
  await level.getByRole('button', { name: 'Больше' }).click();
  await expect(level.locator('._ch_val')).toHaveText('14');
  await expect(level).toHaveClass(/_ch_flash/);
  await expect(level.locator('._ch_rsub')).toContainText('было 13');
  await level.getByRole('button', { name: 'Отменить' }).click();
  await expect(level.locator('._ch_val')).toHaveText('13');
  // Две правки, потом — список
  await level.getByRole('button', { name: 'Больше' }).click();
  await panel.getByRole('button', { name: 'Вылечить всех' }).click();
  await panel.getByRole('tab', { name: 'Изменения' }).click();
  const rows = panel.locator('._ch_hist ._ch_nr');
  await expect(rows.first()).toContainText('Лечение отряда');
  await expect(rows.nth(1)).toContainText('Уровень — Лира');
  await expect(rows.nth(1)).toContainText('13 → 14');
  await expect(panel).toContainText('последние 20 изменений');
  await rows.nth(1).getByRole('button', { name: 'Отменить' }).click();
  await expect(rows.nth(1)).toContainText('отменено');
  await panel.getByRole('button', { name: 'Назад' }).click();
  await expect(panel.locator('._ch_nr', { hasText: /^Уровень/ }).locator('._ch_val')).toHaveText('13');
  // Победа: нельзя вернуть — запись есть, кнопки «Отменить» нет
  await frame.evaluate(() => { window.__battle = true; });
});

test('чит-меню: бой — сила врагов и частота боёв одной строкой, режим запоминается; подсказка по (i) раскрывается текстом', async ({ page }) => {
  const { frame, panel } = await startCheats(page, DESK);
  await bridges(frame);
  await frame.evaluate(() => { window.__battle = true; });
  await panel.getByRole('tab', { name: 'Бой' }).click();
  await expect(panel.getByText('Идёт бой, врагов: 3')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Победить сразу' })).toBeEnabled();
  // Дублей нет: ни «Врагам 1 HP», ни «Облегчить этот бой», ни «Куда идти», ни второго бессмертия
  await expect(panel.getByText(/Врагам 1 HP|Облегчить этот бой|Куда идти/)).toHaveCount(0);
  const enemy = panel.locator('._ch_nr', { hasText: /^Сила врагов/ });
  await enemy.getByRole('button', { name: 'вдвое слабее' }).click();
  expect((await modes(frame)).enemy).toBe(0.5);
  await expect(panel.locator('._ch_strip')).toContainText('враги вдвое слабее');
  await enemy.getByRole('button', { name: '1 HP' }).click();
  expect((await modes(frame)).enemy).toBe('one');
  const enc = panel.locator('._ch_nr', { hasText: /^Как часто нападают/ });
  await expect(enc.locator('._ch_seg button')).toHaveText(['нет', 'реже', 'как в игре', 'чаще']);
  await enc.getByRole('button', { name: 'нет' }).click();
  expect((await modes(frame)).enc).toBe(0);
  await expect(panel.locator('._ch_strip')).toContainText('без случайных боёв');
  // Подсказка — текстом по (i), не только title
  await expect(panel.getByText(/Бой кончится поражением/)).toHaveCount(0);
  await panel.getByRole('button', { name: 'Подсказка' }).click();
  await expect(panel.getByText(/Бой кончится поражением/)).toBeVisible();
  // Победа — без «Отменить»: запись помечена «вернуть нельзя»
  await panel.getByRole('button', { name: 'Победить сразу' }).click();
  await panel.getByRole('tab', { name: 'Изменения' }).click();
  await expect(panel.locator('._ch_hist ._ch_nr').first()).toContainText('вернуть нельзя');
  await expect(panel.locator('._ch_hist ._ch_nr').first().getByRole('button')).toHaveCount(0);
});

test('чит-меню: бессмертие — одно, «весь отряд» или «только герой»; значок щита у героя в ленте героев', async ({ page }) => {
  const { frame, panel } = await startCheats(page, DESK);
  const god = panel.locator('._ch_tg', { hasText: 'Бессмертие' });
  await expect(panel.getByText('Бессмертие')).toHaveCount(1);
  await panel.getByRole('button', { name: 'Только Лира' }).click();
  await god.locator('._ch_toggle').click();
  await expect(panel.locator('._ch_seg._heroes button').first().locator('svg')).toHaveCount(1);
  await expect(panel.locator('._ch_seg._heroes button').nth(1).locator('svg')).toHaveCount(0);
  await expect(panel.locator('._ch_strip')).toContainText(/бессмертие/i);
  await panel.locator('._ch_exp').click();
  await expect(panel.locator('._ch_onrow').first()).toHaveText('Бессмертие — героев: 1');
  expect(await frame.evaluate(() => window.__rpgCheats.actions.mode.god.size)).toBe(1);
});

test('чит-меню: перенос записывается — «Вернуться» ведёт на прежнее место', async ({ page }) => {
  const { frame, panel } = await startCheats(page, DESK, { maps: 10 });
  await panel.getByRole('tab', { name: 'Карта' }).click();
  await panel.getByRole('combobox', { name: 'Карта' }).click();
  await panel.getByRole('option', { name: /Forest/ }).click();
  await panel.getByRole('button', { name: 'Перенести' }).click();
  await expect(panel).toBeHidden();
  expect(await frame.evaluate(() => window.__moves)).toEqual([[2, 5, 7, 2, 0]]);
  await frame.evaluate(() => window.__rpgCheats.open());
  await page.waitForTimeout(400);
  await panel.getByRole('tab', { name: 'Изменения' }).click();
  await expect(panel.locator('._ch_hist ._ch_nr').first()).toContainText('Телепорт: Town → Forest');
  await panel.locator('._ch_hist ._ch_nr').first().getByRole('button', { name: 'Вернуться на прежнее место' }).click();
  expect(await frame.evaluate(() => window.__moves.at(-1))).toEqual([1, 5, 7, 2, 0]);
});

test('чит-меню: игра уменьшается под панелью — мост __rpgReserve: справа на компьютере, пусто при закрытии', async ({ page }) => {
  const { frame, panel } = await startCheats(page, DESK);
  await bridges(frame);
  await frame.evaluate(() => { window.__rpgCheats.close(); window.__rpgCheats.open(); });
  await page.waitForTimeout(450);
  const width = await frame.evaluate(() => document.querySelector('#_cheats').getBoundingClientRect().width);
  const last = await frame.evaluate(() => window.__reserve.filter((r) => r.right).at(-1));
  expect(last.right).toBeGreaterThanOrEqual(width);
  expect(last.right).toBeLessThanOrEqual(width + 40);
  await panel.getByRole('button', { name: 'Закрыть' }).first().click();
  expect(await frame.evaluate(() => window.__reserve.at(-1))).toEqual({});
});

test.describe('чит-меню: шторка на телефоне', () => {
  test('полэкрана снизу, игра видна сверху; за ручку — во весь экран; мост __rpgReserve; все цели от 44 px', async ({ page }) => {
    const { frame, panel } = await startCheats(page, PHONE);
    await bridges(frame);
    await frame.evaluate(() => { window.__rpgCheats.close(); window.__rpgCheats.open(); });
    await page.waitForTimeout(450);
    const box = await panel.boundingBox();
    expect(box.y + box.height).toBeCloseTo(844, 0);
    // Полэкрана, как «Подсказки» (место П, rpg-fixes): высота окна больше ширины — шторка
    expect(box.height).toBeGreaterThanOrEqual(844 * 0.49);
    expect(box.height).toBeLessThan(844 * 0.62);
    const half = await frame.evaluate(() => window.__reserve.at(-1));
    expect(half.bottom).toBeGreaterThanOrEqual(844 * 0.49);
    expect(half.bottom).toBeLessThan(844 * 0.62);
    // Лента внизу под большим пальцем, «Тонкая настройка» — «Настройка», звёздочки пока нет (отмечать будет шаг 2)
    const rail = await panel.locator('._ch_rail').boundingBox();
    expect(rail.y + rail.height).toBeCloseTo(844, 0);
    await expect(panel.getByRole('tab', { name: 'Настройка' })).toBeVisible();
    // Цели
    const small = await frame.evaluate(() => [...document.querySelectorAll('#_cheats button, #_cheats input')].map((n) => ({ n, r: n.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && r.height > 0 && (r.height < 43.5 || r.width < 43.5))
      .map(({ n, r }) => `${n.className || n.tagName} ${Math.round(r.width)}×${Math.round(r.height)}`));
    expect(small).toEqual([]);
    // Во весь экран: игру не трогаем
    await panel.locator('._ch_handle').click();
    await expect(panel).toHaveClass(/_full/);
    expect((await panel.boundingBox()).height).toBeCloseTo(844, 0);
    expect(await frame.evaluate(() => window.__reserve.at(-1))).toEqual({});
    await panel.locator('._ch_handle').click();
    await expect(panel).not.toHaveClass(/_full/);
    expect((await frame.evaluate(() => window.__reserve.at(-1))).bottom).toBeGreaterThan(300);
  });

  test('«Включено» на месте при прокрутке; пока ничего не включено — «Как в игре» и два набора; число — полоса над клавиатурой', async ({ page }) => {
    const { frame, panel } = await startCheats(page, PHONE);
    await expect(panel.locator('._ch_pre1')).toContainText('Как в игре');
    await expect(panel.getByRole('button', { name: 'Только сюжет' })).toBeVisible();
    await panel.getByRole('button', { name: 'Лёгкая игра' }).click();
    await expect(panel.locator('._ch_strip')).toBeVisible();
    await frame.evaluate(() => { document.querySelector('#_cheats ._ch_sc').scrollTop = 400; });
    const strip = await panel.locator('._ch_strip').boundingBox();
    const sc = await panel.locator('._ch_sc').boundingBox();
    expect(Math.abs(strip.y - sc.y)).toBeLessThan(2);
    // Число пальцем: полоса с полем inputmode=numeric, «Макс», «Готово»; ленты нет, пока вводят
    await frame.evaluate(() => { document.querySelector('#_cheats ._ch_sc').scrollTop = 0; });
    await panel.locator('._ch_nr', { hasText: /^Уровень/ }).locator('._ch_val').click();
    const bar = panel.locator('._ch_edit');
    await expect(bar).toBeVisible();
    await expect(bar.locator('input')).toHaveAttribute('inputmode', 'numeric');
    await expect(bar).toContainText('своё число, от 1 до 99');
    await expect(panel.locator('._ch_rail')).toBeHidden();
    await bar.locator('input').fill('42');
    await bar.getByRole('button', { name: 'Готово' }).click();
    await expect(bar).toBeHidden();
    await expect(panel.locator('._ch_nr', { hasText: /^Уровень/ }).locator('._ch_val')).toHaveText('42');
  });

  test('список карт телепорта поверх клавиатуры: у списка есть своя высота, панель в экране', async ({ page }) => {
    const { frame, panel } = await startCheats(page, PHONE, { maps: 60 });
    await panel.getByRole('tab', { name: 'Карта' }).click();
    const field = panel.getByRole('combobox', { name: 'Карта' });
    await field.click();
    await expect(panel.getByRole('listbox')).toBeVisible();
    const fits = await frame.evaluate(() => { const r = document.querySelector('#_cheats').getBoundingClientRect(); return r.bottom <= innerHeight && r.top >= 0; });
    expect(fits).toBe(true);
  });
});

test.describe('чит-меню: телефон боком', () => {
  test('полоса 320 справа во всю высоту, лента слева только значками (56), крестик в панели, всё в экране', async ({ page }) => {
    const { frame, panel } = await startCheats(page, { width: 844, height: 390 });
    const box = await panel.boundingBox();
    expect([Math.round(box.x), Math.round(box.y), Math.round(box.width), Math.round(box.height)]).toEqual([524, 0, 320, 390]);
    expect(Math.round((await panel.locator('._ch_rail').boundingBox()).width)).toBe(56);
    const rail = await panel.locator('._ch_rail').boundingBox();
    expect(rail.x - box.x).toBeLessThan(4);
    expect(rail.width).toBeLessThan(box.width / 3);
    await expect(panel.getByRole('tab')).toHaveCount(7);
    const close = panel.locator('._ch_x2');
    await expect(close).toBeVisible();
    expect((await close.boundingBox()).height).toBeGreaterThanOrEqual(44);
    // Включено что-то — строка «Включено» лежит под крестиком, но не закрывает его
    await panel.locator('._ch_rb', { hasText: 'Герои' }).click();
    await frame.evaluate(() => window.__rpgCheats.actions.noclip(true));
    await frame.evaluate(() => window.__rpgCheats.close());
    await frame.evaluate(() => window.__rpgCheats.open());
    await page.waitForTimeout(400);
    await expect(panel.locator('._ch_strip')).toBeVisible();
    await close.click();
    await expect(panel).toBeHidden();
    expect(await frame.evaluate(() => window.__rpgCheatsOpen)).toBe(false);
  });
});

test.describe('чит-меню: правки по замечаниям проверки', () => {
  test('боком: все кнопки ленты в экране и от 44 px, «Настройка» коротко; поиск закрывается вместе с запросом', async ({ page }) => {
    const { panel } = await startCheats(page, { width: 844, height: 390 });
    const boxes = await panel.locator('._ch_rail ._ch_rb:visible').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.height), Math.round(r.bottom)]; }));
    expect(boxes.length).toBeGreaterThanOrEqual(8);
    for (const [h, bottom] of boxes) { expect(h).toBeGreaterThanOrEqual(44); expect(bottom).toBeLessThanOrEqual(390); }
    await expect(panel.locator('._ch_rb', { hasText: 'Настройка' })).toBeVisible();
    await panel.locator('._ch_rs').click();
    await panel.locator('input._ch_q').fill('item');
    await expect(panel.getByText('Item 3').first()).toBeVisible();
    await panel.locator('._ch_rs').click();
    await expect(panel.locator('input._ch_q')).toHaveValue('');
    await expect(panel.getByText('Item 3')).toHaveCount(0);
  });

  test('телефон: после прокрутки списка вещей вкладка «Герои» открывается сверху', async ({ page }) => {
    const { frame, panel } = await startCheats(page, PHONE);
    await panel.locator('._ch_rb', { hasText: 'Вещи' }).click();
    await panel.locator('._ch_sc').evaluate((e) => { e.scrollTop = e.scrollHeight; });
    expect(await panel.locator('._ch_sc').evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
    await panel.locator('._ch_rb', { hasText: 'Герои' }).click();
    expect(await panel.locator('._ch_sc').evaluate((e) => e.scrollTop)).toBe(0);
    expect(await frame.evaluate(() => !!window.__rpgCheats)).toBe(true);
  });

  test('карта: «Запомнить, где стою» — одной кнопкой; место стоит под своей картой, «Перенести» точно в клетку, ★ убирает; не на карте — текстом', async ({ page }) => {
    const { frame, panel } = await startCheats(page, DESK, { maps: 10 });
    await panel.getByRole('tab', { name: 'Карта' }).click();
    await expect(panel.getByText('Запомненные места')).toHaveCount(0);
    await panel.getByRole('button', { name: 'Запомнить, где стою' }).click();
    await frame.evaluate(() => { window.$gamePlayer.x = 9; window.$gamePlayer.y = 3; });
    await panel.getByRole('button', { name: 'Запомнить, где стою' }).click();
    const places = await frame.evaluate(() => JSON.parse(localStorage.getItem(`rpgCheatsStars_${window.__RPG.id}`)).places);
    expect(places).toEqual([{ m: 1, x: 5, y: 7 }, { m: 1, x: 9, y: 3 }]);
    await panel.getByRole('combobox', { name: 'Карта' }).click();
    const rows = panel.locator('._ch_place');
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText('5, 7');
    await rows.nth(1).getByRole('button', { name: 'Перенести' }).click();
    expect(await frame.evaluate(() => window.__moves.at(-1))).toEqual([1, 9, 3, 2, 0]);
    // ★ у места снимает его
    await frame.evaluate(() => window.__rpgCheats.open());
    await page.waitForTimeout(400);
    await panel.getByRole('tab', { name: 'Карта' }).click();
    await panel.getByRole('combobox', { name: 'Карта' }).click();
    await panel.locator('._ch_place').first().getByRole('button', { name: 'Снять звёздочку' }).click();
    await expect(panel.locator('._ch_place')).toHaveCount(1);
    // Не на карте: причина написана, а не спрятана в title
    await frame.evaluate(() => { window.SceneManager._scene = {}; });
    await panel.getByRole('tab', { name: 'Бой' }).click();
    await panel.getByRole('tab', { name: 'Карта' }).click();
    await expect(panel.getByText('Только на карте').first()).toBeVisible();
  });
});
