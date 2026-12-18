import { test, expect, openLibrary, menu } from '../fixtures.js';

// «Настройки → Задачи» на телефоне: в списке разделов — «Задачи» и строка с итогом (ошибка важнее «идёт»), раздел открывается экраном.
// Ответ сервера подставной
const NOW = Date.now();
const one = (id, extra = {}) => ({ id, group: 'sites', mode: 'btn', paid: false, every: 3600e3, next: NOW + 600e3, off: '', blocked: '', until: 0, running: null, last: null, strip: [], runs: 0, ...extra });

test.describe('настройки на телефоне: задачи', () => {
  test('в списке разделов «Состояние — 1 с ошибкой»; задачи — начало раздела под своим заголовком, строка раскрывается', async ({ page }) => {
    const jobs = [
      one('lines', { group: 'lib', running: { at: NOW - 360e3, by: 'timer' } }),
      one('lookup', { mode: 'confirm', paid: true, last: { id: 1, at: NOW - 3600e3, ended: NOW - 3500e3, state: 'error', by: 'timer', summary: null, error: 'ScraperAPI ответил HTTP 502' }, strip: ['error'], runs: 1 }),
    ];
    await page.route(/\/api\/settings\/jobs$/, (route) => route.fulfill({ json: { now: NOW, keepDays: 30, jobs, polls: [], totals: { running: 1, error: 1, runs: 1 } } }));
    await page.route(/\/api\/settings\/jobs\/lookup\/history(\?.*)?$/, (route) => route.fulfill({ json: { rows: [], more: false } }));
    await openLibrary(page);
    await menu(page, 'Настройки');
    const row = page.locator('.settings-row[data-key="jobs"]');
    // «Задачи» с журналом и «О программе» — раздел «Состояние»; ошибка задачи — его строка
    await expect(row.locator('.settings-row-name')).toHaveText('Состояние');
    await expect(row.locator('.settings-row-state')).toHaveText('1 с ошибкой');
    await expect(row.locator('.settings-row-state')).toHaveClass(/bad/);
    await row.tap();
    await expect(page.locator('.settings-head-title')).toHaveText('Состояние');
    await expect(page.locator('.settings-head-state')).toHaveText('1 с ошибкой');
    // Крупное название — «Состояние», поэтому заголовок «Фоновые задачи» на месте: он отделяет задачи от журнала и версии ниже
    await expect(page.locator('[data-section="jobs"] > .set-title')).toHaveText('Фоновые задачи');
    await expect(page.locator('.settings-panel .set-part')).toHaveText(['Журнал', 'О программе']);
    await page.locator('.jl-item[data-id="lookup"] .jl-head').tap();
    await expect(page.locator('.jl-item[data-id="lookup"] .jl-about')).toBeVisible();
    // Широкие строки на узком экране не вылезают за край
    const over = await page.locator('.settings-main').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(over).toBeLessThanOrEqual(1);
  });
});
