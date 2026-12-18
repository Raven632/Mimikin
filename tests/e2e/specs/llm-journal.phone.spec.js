import { test, expect, openLibrary, menu } from '../fixtures.js';

// «Нейросеть» (расходы) и «Журнал» на телефоне (390 px): ничего не вылезает вбок, у строки расходов сумма — справа в первой строке,
// кто и «обещано» — под ней. Данные подставные: проверяется вёрстка

const NOW = Date.now();
const spendRow = (id, extra) => ({ id, at: NOW - id * 3600e3, kind: 'translate', game: 'Ember_and_Frost', game_title: 'Ember & Frost with a rather long title', user: 'owner', user_name: null,
  model: 'deepseek-flash', requests: 212, failed: 0, prompt: 300000, completion: 90000, usd: 0.4137, est: 0.35, ...extra });

test.describe('нейросеть и журнал на телефоне', () => {
  test('«Нейросеть»: строка расходов — дело и сумма сверху, кто и обещанное под ними; страница не шире экрана', async ({ page }) => {
    await page.route(/\/api\/settings$/, async (route) => {
      const real = await (await route.fetch()).json();
      route.fulfill({ json: { ...real, llm: { set: true, tail: 'cdef' } } });
    });
    await page.route(/\/api\/settings\/llm\/test(\?.*)?$/, (route) => route.fulfill({ json: { state: 'idle', saved: { model: 'deepseek-flash', deepseek: true }, result: null } }));
    await page.route(/\/api\/settings\/llm\/spend(\?.*)?$/, (route) => route.fulfill({ json: {
      today: { usd: 0.4558, jobs: 5 }, month: { usd: 12.3456, jobs: 80 },
      kinds: [{ kind: 'translate', usd: 12.3, jobs: 8 }, { kind: 'search', usd: 0.0456, jobs: 72 }],
      rows: [spendRow(1, {}), spendRow(2, { kind: 'search', game: '', user: 'u1', user_name: 'Нора', usd: null, est: null, requests: 1, model: 'vendor/some-long-model-name:free' })], more: false,
    } }));
    await openLibrary(page);
    await menu(page, 'Настройки');
    await page.locator('.settings-row[data-key="llm"]').tap();
    const spend = page.locator('[data-section="llm-spend"]');
    await expect(spend.locator('.spend-row:not(.spend-head)')).toHaveCount(2);
    const first = spend.locator('.spend-row:not(.spend-head)').first();
    const [what, usd, who, est] = await Promise.all(['.spend-what', '.spend-usd', '.spend-who', '.spend-est'].map((s) => first.locator(s).boundingBox()));
    expect(Math.abs(what.y - usd.y)).toBeLessThan(14);
    expect(usd.x).toBeGreaterThan(what.x + 100);
    expect(who.y).toBeGreaterThan(what.y + what.height - 4);
    expect(Math.abs(who.y - est.y)).toBeLessThan(14);
    await expect(first.locator('.spend-lbl').first()).toBeVisible();
    // Ничего не шире окна
    const wide = await page.locator('.settings-panel').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(wide).toBeLessThanOrEqual(1);
    await spend.scrollIntoViewIfNeeded();
  });

  test('«Журнал»: уровень, поиск и метки переносятся по строкам; длинная строка не растягивает окно', async ({ page }) => {
    const at = Date.now();
    await page.route(/\/api\/settings\/journal(\?.*)?$/, (route) => route.fulfill({ json: {
      lines: [{ at, level: 'error', tag: 'Кто есть кто', text: `[Кто есть кто] <hidden>: ${'очень-длинное-сообщение-об-ошибке '.repeat(8)}${'x'.repeat(120)}` }, { at: at - 1000, level: 'warn', tag: 'Telegram', text: '[Telegram] вход отклонён' }],
      matched: 2, counts: { error: 1, warn: 1, info: 4 },
      tags: ['Кто есть кто', 'Telegram', 'Галерея', 'Проверка модели', 'ScraperAPI', 'Найти'].map((tag, i) => ({ tag, n: i + 1 })), previous: null,
    } }));
    await openLibrary(page);
    await menu(page, 'Настройки');
    // «Журнал» — часть «Состояния»
    await page.locator('.settings-row[data-key="jobs"]').tap();
    const box = page.locator('[data-section="journal"]');
    await expect(box.locator('.set-journal-line')).toHaveCount(2);
    const wide = await page.locator('.settings-panel').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(wide).toBeLessThanOrEqual(1);
    const view = page.viewportSize();
    for (const sel of ['.jr-search', '.jr-list', '.jr-tags']) {
      const b = await box.locator(sel).boundingBox();
      expect(b.x + b.width, sel).toBeLessThanOrEqual(view.width);
    }
  });
});
