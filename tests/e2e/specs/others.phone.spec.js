import { test, expect, openLibrary, openGame, menu } from '../fixtures.js';

// «Для других» на телефоне (390 px): вкладка своим экраном, кнопки не ниже 44 px, список людей и подтверждение блокировки работают пальцем,
// пункт «Скрыть игру от других» в листе «⋯» переключается и сообщает тостом. Снимки — в e2e/report (папка не в git)
const SHOT = 'e2e/report';
const GAME = 'Ember & Frost';
// Тот же человек, что в others.spec.js, а не «Анна» других файлов: база общая, и имя для других у неё своё
const ANNA = 'Ксения';
const SHOWN = 'Ксюша';

// Новый человек — сразу с паролем остальных файлов (ghost-pass-1): база у тестов общая, и следующий файл входит за него с этим паролем
async function settle(playwright, baseURL, name) {
  const ctx = await playwright.request.newContext({ baseURL });
  try {
    expect((await ctx.post('/api/login', { data: { username: name, password: 'temp-pass-1' } })).ok()).toBeTruthy();
    expect((await ctx.post('/api/account/password', { data: { current: 'temp-pass-1', next: 'ghost-pass-1' } })).ok()).toBeTruthy();
  } finally { await ctx.dispose(); }
}

async function ensureAnna(page, playwright, baseURL) {
  const made = await page.request.post('/api/users', { data: { name: ANNA, shown: SHOWN, password: 'temp-pass-1' } });
  if (made.ok()) await settle(playwright, baseURL, ANNA);
  const id = (await (await page.request.get('/api/users')).json()).find((p) => p.name === ANNA)?.id;
  if (id) await page.request.post(`/api/users/${id}/state`, { data: { state: '' } });
  return id;
}

// Сброс владельца записывает только то, что тест поменял: сервер пускает 30 записей в минуту, и сброс «на всякий случай» по каждой игре его выбирал
async function resetOwner(page) {
  const now = await (await page.request.get('/api/account/others')).json().catch(() => null);
  if (!now) return;
  if (now.name || !now.visible || now.share === 'on') await page.request.put('/api/account/others', { data: { name: '', visible: true, share: false } }).catch(() => {});
  for (const g of now.hidden) await page.request.put(`/api/account/others/games/${g.id}`, { data: { hidden: false } }).catch(() => {});
}

test.afterEach(async ({ page }) => {
  const id = (await (await page.request.get('/api/users')).json().catch(() => [])).find?.((p) => p.name === ANNA)?.id;
  await resetOwner(page);
  if (id) {
    await page.request.delete(`/api/account/blocks/${id}`).catch(() => {});
    await page.request.post(`/api/users/${id}/state`, { data: { state: 'removed' } }).catch(() => {});
  }
});

test.describe('телефон: «Для других»', () => {
  test('вкладка своим экраном: всё в ширину экрана, кнопки от 44 px; блокировка человека — выбор и подтверждение пальцем; имя сохраняется', async ({ page, playwright, baseURL }) => {
    await ensureAnna(page, playwright, baseURL);
    await openLibrary(page);
    await menu(page, 'Настройки');
    await page.locator('.settings-row[data-key="others"]').tap();
    await expect(page.locator('.settings-head-title')).toHaveText('Для других');
    await expect(page.locator('[data-others=unset]')).toBeVisible();
    const noOverflow = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await noOverflow();

    // Имя: поле и кнопка влезают, сохранение показывает тост
    await page.locator('input[name=others-name]').fill('Босс');
    const save = page.locator('[data-section=others-name] .save-btn');
    expect((await save.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await save.tap();
    await expect(page.locator('.toast')).toContainText('Теперь вас видят как «Босс»');

    // Блокировка: «Заблокировать человека» → список → подтверждение
    const add = page.locator('.meta-status-btn', { hasText: 'Заблокировать человека' });
    await add.scrollIntoViewIfNeeded();
    await add.tap();
    // Людей в общей базе бывает больше (остались от других тестов): берём Аню
    const pick = page.locator('[data-others=pick] .meta-status-btn', { hasText: SHOWN });
    await expect(pick).toHaveCount(1);
    expect((await pick.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await pick.tap();
    await expect(page.locator('.confirm-title')).toHaveText(`Заблокировать человека «${SHOWN}»?`);
    await page.locator('.confirm-ok').tap();
    await expect(page.locator('[data-others=blocked] .others-row')).toHaveCount(1);
    const unblock = page.locator('[data-others=blocked] .meta-status-btn');
    expect((await unblock.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await page.locator('[data-section=others-seen]').scrollIntoViewIfNeeded();
    await expect(page.locator('[data-others=seen-owner]')).toHaveCount(0);
    await noOverflow();
    await page.screenshot({ path: `${SHOT}/others-phone.png` });
    await unblock.tap();
    await expect(page.locator('[data-others=blocked]')).toHaveCount(0);
  });

  test('лист «⋯» окна игры: «Вместе…» — своя страница; «Скрыть игру от других» — переключатель на всю строку (от 44 px), подпись у значка, тост, меню не закрывается', async ({ page, playwright, baseURL }) => {
    await ensureAnna(page, playwright, baseURL);
    await openLibrary(page);
    await openGame(page, GAME);
    await page.locator('.modal-actions .modal-more-btn').tap();
    // Первая страница: «Вместе…», сейвы, «Скачать игру», «Удалить» — весь лист на экране
    const list = page.locator('.modal-more-list');
    await expect(list.locator('.modal-more-item').first()).toHaveText('Вместе…');
    const sheet = await list.boundingBox();
    expect(sheet.y).toBeGreaterThanOrEqual(0);
    expect(await list.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    await list.locator('.act-people').tap();
    await expect(list.locator('.more-back')).toHaveText('Вместе…');
    await expect(list.locator('.act-recommend')).toBeVisible();
    const item = page.locator('.modal-more-item.switch');
    await expect(item).toBeVisible();
    expect((await item.boundingBox()).height).toBeGreaterThanOrEqual(44);
    // Подпись — сразу за значком, как у соседних строк, а не посередине строки
    const [icon, label, knob] = await Promise.all([item.locator('svg').first().boundingBox(), item.locator('span').first().boundingBox(), item.locator('.others-knob').boundingBox()]);
    expect(label.x - (icon.x + icon.width)).toBeLessThan(16);
    expect(knob.x - (label.x + label.width)).toBeGreaterThan(40);
    await expect(item).toHaveAttribute('aria-checked', 'false');
    await item.tap();
    await expect(page.locator('.toast')).toContainText('Игра скрыта');
    await expect(item).toHaveAttribute('aria-checked', 'true');
    // Тост шириной с текст, а не в половину экрана, и не поверх переключателя, который только что нажали
    const [toast, row] = await Promise.all([page.locator('.toast').boundingBox(), item.boundingBox()]);
    expect(toast.width).toBeGreaterThan(300);
    expect(toast.x).toBeGreaterThanOrEqual(15);
    expect(toast.y + toast.height <= row.y || toast.y >= row.y + row.height).toBe(true);
    await page.screenshot({ path: `${SHOT}/others-phone-menu.png` });
    await item.tap();
    await expect(item).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('.toast')).toContainText('Игра снова видна');
    // Меню закрыли, пока сообщение ещё видно: оно остаётся наверху, а не прыгает вниз. «Игра скрыта…» — самое длинное, до крестика достаёт оно
    await item.tap();
    await expect(page.locator('.toast.show')).toContainText('Игра скрыта');
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    expect((await page.locator('.toast').boundingBox()).y).toBeLessThan(100);
    // …и не поверх крестика: окно закрывается сразу, а не через четыре секунды
    const free = await page.locator('.modal-actions-top .modal-close').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [0.1, 0.5, 0.9].every((k) => el.contains(document.elementFromPoint(r.x + r.width * k, r.y + r.height * k)));
    });
    expect(free).toBe(true);
    await expect(page.locator('.toast.show')).toBeVisible();
  });
});
