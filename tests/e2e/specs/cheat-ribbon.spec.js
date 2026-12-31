import { test, expect } from '../fixtures.js';
import { startCheats, roomScenes, later, FRAME } from './cheat-demo.js';

// Чит-меню, раскладка «лента значков»: строка с наборами, шагом и «Отменить», «Последние изменения», режимы боя, шторка на телефоне,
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
// Одиннадцать режимов сразу — мимо кнопок, поэтому без «Отменить»
const elevenOn = (frame) => frame.evaluate(() => {
  const a = window.__rpgCheats.actions;
  for (const h of window.$gameParty.members()) a.setGod(h, true);
  a.noclip(true); a.rate('enc', 0.5); a.autoBattle(true); a.rate('exp', 5); a.rate('gold', 2); a.rate('drop', 2); a.speed(6); a.lockSpeed(true); a.enemy('one'); a.freezeVar(3, true); a.freezeGold(true);
});

test('чит-меню: наборы — в строке под списком; включил — одна «Отменить» на 6 секунд, потом «Включено: 3»; крестик в списке не убирает кнопку, которой его сворачивают', async ({ page }) => {
  const { frame, panel } = await startCheats(page, DESK);
  await bridges(frame);
  const bar = panel.locator('._ch_bar');
  const sets = panel.locator('._ch_sets');
  const undo = panel.getByRole('button', { name: /^Отменить/ });
  // Над читами — только поиск
  const [line, first, head] = [await bar.boundingBox(), await panel.locator('[data-cid="god"]').boundingBox(), await panel.locator('._ch_head').boundingBox()];
  expect(line.y).toBeGreaterThan(first.y);
  expect(first.y - head.y - head.height).toBeLessThan(60);
  await bar.getByRole('button', { name: 'Наборы' }).click();
  await expect(sets.locator('._ch_preset')).toHaveCount(2);
  await sets.locator('._ch_preset', { hasText: 'Лёгкая игра' }).getByRole('button', { name: 'Включить' }).click();
  await expect(sets).toBeHidden();
  await expect(undo).toHaveCount(1);
  expect(await modes(frame)).toMatchObject({ enc: 0.5, exp: 2, rates: true });
  // Значок на ⚙ — через мост rpg-fixes
  expect(await frame.evaluate(() => window.__badge.at(-1))).toBe(true);
  // «Готово» погасло — второй «Отменить» не появилось; через 6 секунд нет и первой. Кнопки при этом те же самые, а не новые на их
  // месте: щелчок, начатый до смены и законченный после, пропадал
  const alive = (node) => node.evaluate((e) => e.isConnected);
  const [undoNode, godNode] = [await undo.elementHandle(), await panel.locator('[data-cid="god"] ._ch_sw').elementHandle()];
  await page.waitForTimeout(3000);
  await expect(undo).toHaveCount(1);
  expect(await alive(undoNode)).toBe(true);
  const on = bar.getByRole('button', { name: /^Включено/ });
  await expect(on).toHaveText('Включено: 3', { timeout: 5000 });
  await expect(undo).toHaveCount(0);
  expect(await alive(godNode)).toBe(true);
  // Раскрыть: каждая позиция со своим «Снять», внизу — наборы с описанием
  await on.click();
  await expect(panel.locator('._ch_onrow')).toHaveText(['Бессмертие — весь отряд', 'Случайные бои — реже', 'Опыт за бой ×2']);
  await expect(sets.locator('._ch_preset', { hasText: 'Лёгкая игра' })).toContainText('включён');
  await panel.getByRole('button', { name: 'Снять: Опыт за бой ×2' }).click();
  expect((await modes(frame)).exp).toBe(1);
  await expect(panel.locator('._ch_onrow')).toHaveCount(2);
  await expect(on).toHaveText('Включено: 2');
  await expect(undo).toHaveCount(1);
  // Escape сворачивает список, панель остаётся; щелчок по притушенному списку — тоже, и чит под ним не нажимается
  await page.keyboard.press('Escape');
  await expect(sets).toBeHidden();
  await expect(panel).toBeVisible();
  await expect(on).toHaveText('Включено: 2', { timeout: 8000 });
  await on.click();
  const at = await panel.locator('[data-cid="god"] ._ch_sw').boundingBox();
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(sets).toBeHidden();
  expect(await frame.evaluate(() => window.__rpgCheats.actions.mode.god.size)).toBe(4);
  await on.click();
  await bar.getByRole('button', { name: 'Снять всё' }).click();
  await expect(panel.locator('._ch_onrow')).toHaveCount(0);
  await expect(bar.getByRole('button', { name: 'Наборы' })).toBeVisible();
  expect(await frame.evaluate(() => window.__badge.at(-1))).toBe(false);
  await sets.locator('._ch_preset', { hasText: 'Только сюжет' }).getByRole('button', { name: 'Включить' }).click();
  expect(await modes(frame)).toMatchObject({ enc: 0, autoBattle: true, speed: 5, lockSpeed: true });
});

test('чит-меню: изменённое вспыхивает, «было» и «Отменить» — в строке у ленты; «Последние изменения» откатывают каждое', async ({ page }) => {
  const { frame, panel } = await startCheats(page, DESK);
  const level = panel.locator('._ch_nr', { hasText: /^Уровень/ });
  await level.getByRole('button', { name: 'Больше' }).click();
  await expect(level.locator('._ch_val')).toHaveText('14');
  await expect(level).toHaveClass(/_ch_flash/);
  await expect(panel.locator('._ch_undo')).toContainText('было 13');
  await expect(level).not.toContainText('было');
  await panel.locator('._ch_undo').click();
  await expect(level.locator('._ch_val')).toHaveText('13');
  await expect(panel.locator('._ch_undo')).toHaveCount(0);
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
  await enemy.getByRole('button', { name: '1 HP' }).click();
  expect((await modes(frame)).enemy).toBe('one');
  const enc = panel.locator('._ch_nr', { hasText: /^Как часто нападают/ });
  await expect(enc.locator('._ch_seg button')).toHaveText(['нет', 'реже', 'как в игре', 'чаще']);
  await enc.getByRole('button', { name: 'нет' }).click();
  expect((await modes(frame)).enc).toBe(0);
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
  await god.locator('._ch_sw').click();
  await expect(panel.locator('._ch_seg._heroes button').first().locator('svg')).toHaveCount(1);
  await expect(panel.locator('._ch_seg._heroes button').nth(1).locator('svg')).toHaveCount(0);
  await later(frame);
  await panel.getByRole('tab', { name: 'Герои' }).click();
  await panel.getByRole('button', { name: 'Включено: 1' }).click();
  await expect(panel.locator('._ch_onrow').first()).toHaveText('Бессмертие — героев: 1');
  expect(await frame.evaluate(() => window.__rpgCheats.actions.mode.god.size)).toBe(1);
});

test('чит-меню: золото — у включённого и выбранного; обычные кнопки, «Макс» и рамка числа в покое без него, «Отменить» — с ним', async ({ page }) => {
  const { frame, panel } = await startCheats(page, DESK);
  await page.mouse.move(5, 5);
  // Какие из этих мест окрашены золотом (рамка, слово, значок)
  const golden = (css) => frame.evaluate((sel) => {
    const root = document.querySelector('#_cheats');
    const probe = root.appendChild(document.createElement('i'));
    const golds = ['--mk-gold', '--mk-gold-light', '--mk-gold-line-strong'].map((v) => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color; });
    probe.remove();
    return [...root.querySelectorAll(sel)].filter((e) => e.getClientRects().length).filter((e) => { const s = getComputedStyle(e); return golds.includes(s.color) || (parseFloat(s.borderTopWidth) > 0 && golds.includes(s.borderTopColor)); }).map((e) => e.textContent || e.className);
  }, css);
  const quiet = '._ch_btn, ._ch_btn svg, ._ch_max, ._ch_stepper, ._ch_bb:not(._ch_undo)';
  for (const id of ['heroes', 'things', 'battle', 'map']) {
    await panel.locator(`._ch_rb[data-tab="${id}"]`).click();
    expect(await golden(quiet), id).toEqual([]);
  }
  await panel.locator('._ch_rb[data-tab="things"]').click();
  await panel.locator('[data-cid="item:items:1"]').getByRole('button', { name: 'Больше' }).click();
  expect(await golden('._ch_undo')).toEqual(['Отменитьбыло 0']);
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
  test.use({ hasTouch: true });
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

  test('в «Героях» целиком виден чит; строка не прокручивается со списком и не становится выше от одиннадцати режимов; число — полоса над клавиатурой', async ({ page }) => {
    const { frame, panel } = await startCheats(page, PHONE);
    const list = await panel.locator('._ch_body').boundingBox();
    const whole = await panel.locator('._ch_body [data-cid]').evaluateAll((rows, end) => rows.filter((e) => e.getBoundingClientRect().bottom <= end).map((e) => e.dataset.cid), list.y + list.height);
    expect(whole).toContain('god');
    const bar = panel.locator('._ch_bar');
    const was = await bar.boundingBox();
    await elevenOn(frame);
    await frame.evaluate(() => { document.querySelector('#_cheats ._ch_body').scrollTop = 400; });
    await panel.locator('._ch_rb[data-tab="heroes"]').click();
    await expect(bar).toContainText('Включено: 11');
    expect(await bar.boundingBox()).toEqual(was);
    expect((await panel.locator('._ch_body').boundingBox()).height).toBe(list.height);
    // Число пальцем: полоса с полем inputmode=numeric, «Макс», «Готово»; ленты нет, пока вводят
    await frame.evaluate(() => { document.querySelector('#_cheats ._ch_body').scrollTop = 0; });
    await panel.locator('._ch_nr', { hasText: /^Уровень/ }).locator('._ch_val').click();
    const edit = panel.locator('._ch_edit');
    await expect(edit).toBeVisible();
    await expect(edit.locator('input')).toHaveAttribute('inputmode', 'numeric');
    await expect(edit).toContainText('своё число, от 1 до 99');
    await expect(panel.locator('._ch_rail')).toBeHidden();
    await expect(panel.locator('._ch_bar')).toBeHidden();
    await edit.locator('input').fill('42');
    await edit.getByRole('button', { name: 'Готово' }).click();
    await expect(edit).toBeHidden();
    await expect(panel.locator('._ch_nr', { hasText: /^Уровень/ }).locator('._ch_val')).toHaveText('42');
    // Картинка игры кончается на 359-й точке — шторка встаёт до неё; клавиатура её поднимает, но не под ⚙: он поверх и закрыл бы крестик
    await frame.evaluate(() => { window.Graphics = { _canvas: { getBoundingClientRect: () => ({ height: 298, bottom: 359 }) } }; window.dispatchEvent(new Event('resize')); });
    expect((await panel.boundingBox()).y).toBeCloseTo(359, 0);
    await frame.evaluate(() => { Object.defineProperty(window.visualViewport, 'height', { configurable: true, get: () => 508 }); window.visualViewport.dispatchEvent(new Event('resize')); });
    const [up, gear] = [await panel.boundingBox(), await page.frameLocator(FRAME).locator('#_sys_btn').boundingBox()];
    expect(up.y).toBeGreaterThanOrEqual(gear.y + gear.height);
    expect(up.y + up.height).toBeCloseTo(508, 0);
  });

  test('узкий телефон 320: «Бессмертие» не ломается по слогам, четвёртый герой, прежнее число на «Отменить», «Включено: 11» и поиск из карточки — целиком', async ({ page }) => {
    const { frame, panel } = await startCheats(page, { width: 320, height: 568 });
    const god = panel.locator('[data-cid="god"]');
    const [title, scope] = [await god.locator('._ch_rt').boundingBox(), await god.locator('._ch_seg').boundingBox()];
    expect(title.y + title.height).toBeLessThanOrEqual(scope.y);
    const heroes = panel.locator('._heroes');
    await heroes.locator('button').nth(3).tap();
    await expect(heroes.locator('button').nth(3)).toHaveClass(/_on/);
    const [box, last] = [await heroes.boundingBox(), await heroes.locator('button').nth(3).boundingBox()];
    expect(last.x + last.width).toBeLessThanOrEqual(box.x + box.width + 1);
    await panel.locator('._ch_rb[data-tab="things"]').tap();
    await panel.locator('[data-cid="gold"]').getByRole('button', { name: 'Больше' }).tap();
    const whole = (sel) => panel.locator(sel).evaluate((e) => e.scrollWidth <= e.clientWidth);
    expect(await whole('._ch_undo small')).toBe(true);
    await elevenOn(frame);
    await later(frame);
    await panel.locator('._ch_rb[data-tab="heroes"]').tap();
    await expect(panel.locator('._ch_onb')).toHaveText('Включено: 11');
    expect(await whole('._ch_onb > span')).toBe(true);
    // Из карточки «Кто есть кто» чит-меню открывается уже с поиском: слово видно, хотя в шапке ещё и «‹ Имя»
    await frame.evaluate(() => { window.__rpgCheats.close(); window.__rpgPanel.open({ owner: 'whois', label: 'Селеста', leave() {}, hide() {}, show() {} }); window.__rpgCheats.open({ step: true, query: 'Опыт' }); });
    await expect(panel.locator('._ch_pback')).toHaveText('Селеста');
    expect(await whole('._ch_find input')).toBe(true);
    await expect(panel.getByRole('button', { name: 'Изменения' })).toBeVisible();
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
  test.use({ hasTouch: true });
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
    // Строка меню — вверху, рядом с крестиком; шаг — кнопкой: нажали — выбор на её месте
    const bar = await panel.locator('._ch_bar').boundingBox();
    expect(bar.y).toBe(0);
    await panel.locator('._ch_stepb').click();
    await panel.locator('._ch_bar').getByRole('button', { name: '100', exact: true }).click();
    await expect(panel.locator('._ch_stepb')).toHaveText(/100/);
    expect(await frame.evaluate(() => window.__rpgCheats.readStars().step)).toBe(100);
    await close.click();
    await expect(panel).toBeHidden();
    expect(await frame.evaluate(() => window.__rpgCheatsOpen)).toBe(false);
  });
});

// Настоящие касания (touch-события, за ними щелчок браузера): по ним видно, что нажалось под пальцем
test.describe('чит-меню: пальцем ничего не мимо', () => {
  test.use({ hasTouch: true });
  for (const [name, viewport] of [['телефон 390', PHONE], ['телефон 360', { width: 360, height: 740 }], ['телефон лёжа', { width: 844, height: 390 }]]) {
    test(`${name}: «+» шесть раз в одну точку — шесть раз сработало, строка не сдвинулась; одна запись с первым «было»; «Включено» не сдвигает переключатель`, async ({ page }) => {
      const { frame, panel } = await startCheats(page, viewport);
      await panel.locator('._ch_rb[data-tab="things"]').tap();
      const row = panel.locator('[data-cid="item:items:1"]');
      const plus = row.getByRole('button', { name: 'Больше' });
      // У самого низа списка: строка с «Отменить», если бы она росла, накрыла бы кнопку здесь
      const toBottom = (e) => { const sc = e.closest('._ch_body'); sc.scrollTop += e.getBoundingClientRect().bottom - sc.getBoundingClientRect().bottom; };
      await row.evaluate(toBottom);
      const from = await plus.boundingBox();
      for (let i = 0; i < 6; i++) { await page.touchscreen.tap(from.x + from.width / 2, from.y + from.height / 2); expect((await plus.boundingBox()).y).toBeCloseTo(from.y, 0); }
      await expect(row.locator('._ch_val')).toHaveText('6');
      await expect(panel.locator('._ch_undo')).toContainText('было 0');
      await panel.locator('._ch_undo').tap();
      await expect(row.locator('._ch_val')).toHaveText('0');
      expect(await frame.evaluate(() => window.__rpgCheats.history.length)).toBe(1);
      // Включили первый режим — переключатель остаётся под пальцем
      await panel.locator('._ch_rb[data-tab="heroes"]').tap();
      const god = panel.locator('[data-cid="god"] ._ch_sw');
      if (viewport.height > viewport.width) await panel.locator('[data-cid="god"]').evaluate(toBottom);
      const at = await god.boundingBox();
      for (const size of [4, 0]) {
        await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
        expect(await frame.evaluate(() => window.__rpgCheats.actions.mode.god.size)).toBe(size);
        expect((await god.boundingBox()).y).toBeCloseTo(at.y, 0);
      }
    });
  }

  test('ручка: касание только раскрывает шторку; потянули вниз — закрылась, и касание не дошло до игры', async ({ page }) => {
    const { frame, panel } = await startCheats(page, PHONE);
    await bridges(frame);
    await frame.evaluate(() => { window.__clicks = []; document.addEventListener('click', (e) => window.__clicks.push(e.target.tagName), true); });
    await panel.locator('._ch_rb[data-tab="things"]').tap();
    const cdp = await page.context().newCDPSession(page);
    const send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x, y, id: 1 })) });
    // Взять за полоску ручки и провести на dy
    const pull = async (dy, end) => {
      const b = await panel.locator('._ch_handle').boundingBox();
      const [x, y] = [b.x + b.width / 2, b.y + 14];
      await send('touchStart', [[x, y]]);
      if (dy) for (let i = 1; i <= 6; i++) await send('touchMove', [[x, y + dy * i / 6]]);
      await send(end || 'touchEnd', []);
    };
    const before = await frame.evaluate(() => window.__clicks.length);
    await pull(0);
    await expect(panel).toHaveClass(/_full/);
    await page.waitForTimeout(400);
    expect(await frame.evaluate((n) => [window.__clicks.length - n, window.__rpgCheats.history.length, document.activeElement.tagName === 'INPUT'], before)).toEqual([0, 0, false]);
    await pull(0);
    await expect(panel).not.toHaveClass(/_full/);
    // Подняли почти доверху и вернули: место под шторку — снова половина экрана, а не вся высота, что была под пальцем (игра оставалась крошечной)
    await pull(-250);
    await expect(panel).toHaveClass(/_full/);
    await pull(300);
    await expect(panel).not.toHaveClass(/_full/);
    expect((await frame.evaluate(() => window.__reserve.at(-1))).bottom).toBeLessThan(844 * 0.62);
    // Касание оборвала система — панель остаётся, как была
    await pull(300, 'touchCancel');
    await expect(panel).toBeVisible();
    await expect(panel).not.toHaveClass(/_full/);
    await pull(60);
    await expect(panel).toBeVisible();
    await pull(320);
    await expect(panel).toBeHidden();
    await page.waitForTimeout(400);
    expect(await frame.evaluate((n) => window.__clicks.length - n, before)).toBe(0);
  });

  test('лёжа: крестик ничего не закрывает, у денег видны снежинка и ★; одиннадцать режимов — «Включено: 11», и каждый снимается своим крестиком', async ({ page }) => {
    const { frame, panel } = await startCheats(page, { width: 844, height: 390 });
    const under = () => frame.evaluate(() => {
      const x = document.querySelector('#_cheats ._ch_x2').getBoundingClientRect();
      const sc = document.querySelector('#_cheats ._ch_body').getBoundingClientRect();
      const out = [];
      for (const b of document.querySelectorAll('#_cheats ._ch_col button:not(._ch_x2), #_cheats ._ch_col input')) {
        const r = b.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        if (r.right > innerWidth) out.push(`за край: ${b.getAttribute('aria-label') || b.textContent}`);
        // Видимая часть кнопки: списка нет выше его окна
        const [top, bottom] = b.closest('._ch_body') ? [Math.max(r.top, sc.top), Math.min(r.bottom, sc.bottom)] : [r.top, r.bottom];
        if (bottom > top && r.left < x.right && r.right > x.left && top < x.bottom && bottom > x.top) out.push(`под крестиком: ${b.getAttribute('aria-label') || b.textContent}`);
      }
      return out;
    });
    for (const tab of ['heroes', 'things', 'battle', 'map']) {
      await panel.locator(`._ch_rb[data-tab="${tab}"]`).tap();
      for (const top of [0, 60, 130, 230]) {
        await panel.locator('._ch_body').evaluate((e, y) => { e.scrollTop = y; }, top);
        expect(await under(), `${tab}, прокрутка ${top}`).toEqual([]);
      }
    }
    // Короткое имя: «Только Ю» умещалось рядом с переключателем, и «Бессмертие» рассыпалось по букве в строку
    await frame.evaluate(() => { window.$gameParty.members()[0].name = () => 'Ю'; });
    await panel.locator('._ch_rb[data-tab="heroes"]').tap();
    expect((await panel.locator('[data-cid="god"]').boundingBox()).height).toBeLessThan(130);
    await elevenOn(frame);
    await panel.locator('._ch_rb[data-tab="things"]').tap();
    const on = panel.locator('._ch_onb');
    await expect(on).toHaveText('Включено: 11', { useInnerText: true });
    expect(await on.locator('span').first().evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    expect(await under()).toEqual([]);
    // Раньше крестики списка закрывала строка «Включено»: снимаем все одиннадцать, касаясь каждого там, где он нарисован
    await on.tap();
    const rows = panel.locator('._ch_onrow');
    for (let left = 11; left > 0; left--) {
      await expect(rows).toHaveCount(left);
      const x = await rows.first().locator('._ch_x').boundingBox();
      await page.touchscreen.tap(x.x + x.width / 2, x.y + x.height / 2);
    }
    await expect(rows).toHaveCount(0);
    await expect(panel.locator('._ch_undo')).toHaveCount(1);
  });

  test('поиск: найденное — первым, без наборов и лишнего шага; выбор героя под первой строкой, восемь имён не налезают', async ({ page }) => {
    const { frame, panel } = await startCheats(page, PHONE);
    await frame.evaluate(() => { const list = window.$gameParty.members(); list.push(...list.slice(0, 4).map((h, i) => Object.assign(Object.create(h), { _id: 5 + i, name: () => 'Александра' }))); });
    const q = panel.locator('input._ch_q');
    await q.fill('бессм');
    const sc = await panel.locator('._ch_body').boundingBox();
    const god = await panel.locator('[data-cid="god"]').boundingBox();
    expect(god.y - sc.y).toBeLessThan(50);
    const step = panel.locator('._ch_bar').getByRole('group', { name: 'Шаг для всех чисел' });
    await expect(step).toHaveCount(0);
    // Имя не шире своей кнопки; ряд ездит вбок, выбранный — на виду
    const heroes = panel.locator('._ch_seg._heroes');
    expect((await heroes.boundingBox()).y).toBeGreaterThan(god.y);
    expect(await heroes.evaluate((e) => [...e.querySelectorAll('button')].filter((b) => b.querySelector('b').getBoundingClientRect().right > b.getBoundingClientRect().right).length)).toBe(0);
    await heroes.locator('button').nth(6).click();
    const [box, seven] = [await heroes.boundingBox(), await heroes.locator('button').nth(6).boundingBox()];
    expect(seven.x).toBeGreaterThanOrEqual(box.x - 1);
    expect(seven.x + seven.width).toBeLessThanOrEqual(box.x + box.width + 1);
    // У числа шаг на месте
    await q.fill('урове');
    await expect(step).toBeVisible();
  });

  test('возврат к точке: вопрос — текстом в записи, на кнопке коротко, внизу не повторяется', async ({ page }) => {
    const { frame, panel } = await startCheats(page, { width: 360, height: 740 });
    await roomScenes(page, frame, 13, 3);
    await frame.evaluate(() => { window.__loaded = []; window.__rpgMoments = { rememberPoint: async () => 'p1', loadPoint: async (id) => { window.__loaded.push(id); return true; } }; });
    await panel.locator('._ch_rb[data-tab="scenes"]').tap();
    await panel.getByRole('button', { name: 'Открыть все' }).tap();
    await expect(panel.locator('._ch_bar').getByRole('button', { name: 'Играть отсюда' })).toBeVisible();
    await panel.locator('._ch_hbtn').tap();
    const row = panel.locator('._ch_hist ._ch_nr').first();
    await row.getByRole('button', { name: 'Играть отсюда' }).tap();
    await expect(row.getByText('Всё, что было после этой точки, пропадёт')).toBeVisible();
    const sure = row.getByRole('button', { name: 'Точно, играть отсюда' });
    const b = await sure.boundingBox();
    expect(b.x + b.width).toBeLessThanOrEqual(360);
    expect(await sure.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    await expect(panel.locator('._ch_bar').getByRole('button')).toHaveCount(0);
    expect(await frame.evaluate(() => window.__loaded)).toEqual([]);
    await sure.tap();
    await expect.poll(() => frame.evaluate(() => window.__loaded)).toEqual(['p1']);
  });
});

test('чит-меню: Enter на «+» — выбор остаётся на нём; щёлкнули мышью — стрелки идут герою', async ({ page }) => {
  const { frame, panel } = await startCheats(page, DESK);
  await frame.evaluate(() => { window.__keys = []; document.addEventListener('keydown', (e) => window.__keys.push(e.key)); });
  const level = panel.locator('._ch_nr', { hasText: /^Уровень/ });
  await level.getByRole('button', { name: 'Больше' }).focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
  await expect(level.locator('._ch_val')).toHaveText('16');
  await expect(level.getByRole('button', { name: 'Больше' })).toBeFocused();
  await panel.getByRole('tab', { name: 'Вещи' }).click();
  await page.keyboard.press('ArrowLeft');
  expect(await frame.evaluate(() => window.__keys)).toEqual(['ArrowLeft']);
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
    await panel.locator('._ch_body').evaluate((e) => { e.scrollTop = e.scrollHeight; });
    expect(await panel.locator('._ch_body').evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
    await panel.locator('._ch_rb', { hasText: 'Герои' }).click();
    expect(await panel.locator('._ch_body').evaluate((e) => e.scrollTop)).toBe(0);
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
