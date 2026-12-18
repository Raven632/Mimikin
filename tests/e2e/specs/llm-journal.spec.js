import { test, expect, openLibrary, menu, openSettingsTab } from '../fixtures.js';

// «Настройки → Нейросеть» (расходы) и «Настройки → Журнал». Данные подставные: сервер демо без ключа и без трат, а проверяется то,
// что рисует интерфейс и о чём он просит сервер

async function openTab(page, tab) {
  await menu(page, 'Настройки');
  await expect(page.locator('.settings-content')).toBeVisible();
  await openSettingsTab(page, tab);
}

// Ключ в демо не задан — «подключено» берём из настроек, как в settings.spec.js
async function withKey(page) {
  await page.route(/\/api\/settings$/, async (route) => {
    const real = await (await route.fetch()).json();
    route.fulfill({ json: { ...real, llm: { set: true, tail: 'cdef' } } });
  });
  await page.route(/\/api\/settings\/services(\?fresh=1)?$/, (route) => route.fulfill({ json: { at: Date.now(), services: {
    llm: { key: true, ok: true, unit: 'usd', balance: { total: 4.58, currency: 'USD' }, usd: 0.42, chars: 233185, exhausted: false, from: 'local' },
  } } }));
  await page.route(/\/api\/settings\/llm\/test(\?.*)?$/, (route) => route.fulfill({ json: { state: 'idle', saved: { model: 'deepseek-flash', deepseek: true }, result: null } }));
}

const NOW = Date.now();
const row = (id, kind, extra = {}) => ({ id, at: NOW - id * 3600e3, kind, game: '', user: 'owner', user_name: null, game_title: null, model: 'deepseek-flash', requests: 1, failed: 0,
  prompt: 100, completion: 20, usd: 0.001, est: null, ...extra });

test.describe('настройки: нейросеть и журнал', () => {
  test('«Нейросеть»: ключ здесь, а не в «Переводе»; итоги, строки-книга, обещано и вышло, фильтр по виду, страницы', async ({ page }) => {
    await withKey(page);
    const asked = [];
    // Подставные данные — только для проверки вёрстки и запросов: настоящих трат в демо нет
    const first = [
      row(40, 'translate', { game: 'Ember_and_Frost', game_title: 'Ember & Frost', requests: 212, usd: 0.4137, est: 0.35, prompt: 300000, completion: 90000 }),
      row(39, 'ask', { game: 'Starfall_Inn', game_title: 'Starfall Inn', user: 'u1', user_name: 'Нора', usd: 0.0021, est: 0.004 }),
      row(38, 'people', { game: 'Ember_and_Frost', game_title: 'Ember & Frost', requests: 41, failed: 2, usd: 0.0412, est: 0.05 }),
      row(37, 'search', { user: 'u1', user_name: 'Нора', model: 'vendor/other', usd: null }),
    ];
    const second = [row(36, 'recap', { game: 'Starfall_Inn', game_title: 'Starfall Inn', usd: 0.0004 })];
    await page.route(/\/api\/settings\/llm\/spend(\?.*)?$/, (route) => {
      const q = new URL(route.request().url()).searchParams;
      asked.push(Object.fromEntries(q));
      // «Ранее в игре» в этом месяце не тратили, но строка в книге есть — вид остаётся в фильтре
      const kinds = [{ kind: 'translate', usd: 0.4137, jobs: 1 }, { kind: 'people', usd: 0.0412, jobs: 1 }, { kind: 'ask', usd: 0.0021, jobs: 1 }, { kind: 'recap', usd: 0, jobs: 0 }];
      const head = { today: { usd: 0.4558, jobs: 5 }, month: { usd: 0.4558, jobs: 5 }, kinds };
      if (q.get('kind') === 'ask') return route.fulfill({ json: { ...head, rows: [first[1]], more: false } });
      if (q.get('kind') === 'recap') return route.fulfill({ json: { ...head, rows: second, more: false } });
      if (q.get('before')) return route.fulfill({ json: { ...head, rows: second, more: false } });
      return route.fulfill({ json: { ...head, rows: first, more: true } });
    });
    await openLibrary(page);
    await openTab(page, 'Перевод');
    // В «Переводе» нейросеть — одна строка списка, ключа в ней нет, есть переход на вкладку
    await page.locator('.svc-item-head', { has: page.locator('.svc-item-name', { hasText: /^Нейросеть/ }) }).click();
    await expect(page.locator('[data-secret="llm"]')).toHaveCount(0);
    await page.locator('.svc-item-body .meta-status-btn', { hasText: 'Открыть «Нейросеть»' }).click();
    const tab = page.locator('.settings-panel');
    await expect(page.locator('.settings-tab.active')).toContainText('Нейросеть');
    await expect(tab.locator('[data-secret="llm"] input')).toHaveCount(1);
    await expect(tab.locator('[data-line="llm"]')).toContainText('на счёте $4,58');
    await expect(tab.locator('[data-section="llm-check"]')).toBeVisible();

    const spend = tab.locator('[data-section="llm-spend"]');
    await expect(spend.locator('[data-total="today"]')).toHaveText('45,6 ¢');
    await expect(spend.locator('[data-total="month"]')).toHaveText('45,6 ¢');
    await expect(spend.locator('.spend-kind')).toHaveText([/Все виды.*5 дел.*45,6 ¢/, /Перевод игры.*1 дело.*41,4 ¢/, /Кто есть кто.*4,1 ¢/, /Вопрос игре.*0,21 ¢/, /Ранее в игре.*в этом месяце не было/]);
    // Строки — новые сверху: порядок как отдал сервер; игра по названию, человек по имени, обещано рядом с вышедшим
    const rows = spend.locator('.spend-row:not(.spend-head)');
    await expect(rows).toHaveCount(4);
    await expect(rows.nth(0).locator('.spend-what')).toContainText('Перевод игры');
    await expect(rows.nth(0).locator('.spend-what small')).toHaveText(['Ember & Frost', '212 запросов']);
    await expect(rows.nth(0).locator('.spend-who')).toHaveText('владелецdeepseek-flash');
    await expect(rows.nth(0).locator('.spend-est')).toContainText('35 ¢');
    await expect(rows.nth(0).locator('.spend-usd')).toContainText('41,4 ¢');
    await expect(rows.nth(0).locator('.spend-usd')).toHaveClass(/over/);
    await expect(rows.nth(1).locator('.spend-who')).toContainText('Нора');
    // Меньше цента — в центах, как на кнопке «около 0,4 ¢», а не «$0,0040»
    await expect(rows.nth(1).locator('.spend-est')).toContainText('0,4 ¢');
    await expect(rows.nth(1).locator('.spend-usd')).toContainText('0,21 ¢');
    await expect(rows.nth(1).locator('.spend-usd')).not.toHaveClass(/over/);
    await expect(rows.nth(2).locator('.spend-what small').last()).toHaveText('41 запрос, ошибок: 2');
    // Цену службы не знаем — прочерк, а не ноль; обещания не было — тоже
    await expect(rows.nth(3).locator('.spend-usd')).toContainText('—');
    await expect(rows.nth(3).locator('.spend-est')).toContainText('—');
    // У прочерка в «Обещано» — пояснение, почему пусто (своя подсказка, Tip.jsx). Прокрутка панели подсказку гасит, а hover()
    // сам докручивает до строки — наводим ещё раз, когда панель встала
    const none = rows.nth(3).locator('.spend-none');
    await none.scrollIntoViewIfNeeded();
    await expect(async () => {
      await page.mouse.move(0, 0);
      await none.hover();
      await expect(page.locator('#app-tip')).toHaveText('у этой кнопки нет оценки', { timeout: 1500 });
    }).toPass({ timeout: 10_000 });
    await page.mouse.move(0, 0);
    // Ещё страница: с номера последней строки
    await spend.locator('.meta-status-btn', { hasText: 'Показать ещё' }).click();
    await expect(rows).toHaveCount(5);
    expect(asked.at(-1)).toMatchObject({ before: '37', limit: '30' });
    await expect(spend.locator('.meta-status-btn', { hasText: 'Показать ещё' })).toHaveCount(0);
    // Фильтр по виду — вид из итогов; ещё раз — снять
    await spend.locator('.spend-kind[data-kind="ask"]').click();
    await expect(rows).toHaveCount(1);
    expect(asked.at(-1).kind).toBe('ask');
    await spend.locator('.spend-kind[data-kind="ask"]').click();
    await expect(rows).toHaveCount(4);
    // Вид без трат в этом месяце — тоже фильтр: его прошлые строки находятся
    await spend.locator('.spend-kind[data-kind="recap"]').click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first().locator('.spend-what')).toContainText('Ранее в игре');
    expect(asked.at(-1).kind).toBe('recap');
  });

  test('«Нейросеть» без трат: так и сказано; запрос не получился — ошибка, а не пустая книга', async ({ page }) => {
    await withKey(page);
    let fail = true;
    await page.route(/\/api\/settings\/llm\/spend(\?.*)?$/, (route) => (fail
      ? route.fulfill({ status: 500, json: { error: 'x' } })
      : route.fulfill({ json: { today: { usd: 0, jobs: 0 }, month: { usd: 0, jobs: 0 }, kinds: [], rows: [], more: false } })));
    await openLibrary(page);
    await openTab(page, 'Нейросеть');
    const spend = page.locator('[data-section="llm-spend"]');
    await expect(spend).toContainText('Расходы не загрузились');
    fail = false;
    await spend.locator('.meta-status-btn', { hasText: 'Обновить' }).click();
    await expect(spend.locator('.set-status')).toHaveText('Расходов пока нет.');
    await expect(spend.locator('[data-total="month"]')).toHaveText('0 ¢');
  });

  test('«Журнал»: новые сверху, уровень, метки, поиск, само обновляется, копируется; отчёт для GitHub — рядом', async ({ page }) => {
    const asked = [];
    const at = Date.now();
    const lines = [
      { at: at - 1000, level: 'error', tag: 'Telegram', text: '[Telegram] вход отклонён: <hidden>' },
      { at: at - 5000, level: 'warn', tag: 'Кто есть кто', text: '[Кто есть кто] <hidden>: нейросеть занята' },
      { at: at - 9000, level: 'info', tag: 'Галерея', text: '[Галерея] <hidden>: собрана за 3 с' },
    ];
    await page.route(/\/api\/settings\/journal(\?.*)?$/, (route) => {
      const q = new URL(route.request().url()).searchParams;
      asked.push(Object.fromEntries(q));
      const level = q.get('level');
      const shown = lines.filter((l) => (level === 'error' ? l.level === 'error' : level === 'warn' ? l.level !== 'info' : true))
        .filter((l) => !q.get('tag') || l.tag === q.get('tag')).filter((l) => !q.get('q') || l.text.includes(q.get('q')));
      return route.fulfill({ json: {
        lines: shown, matched: shown.length, counts: { error: 1, warn: 1, info: 1 },
        tags: [...new Set(lines.filter((l) => level === 'all' || l.level !== 'info').map((l) => l.tag))].map((tag) => ({ tag, n: 1 })),
        previous: { startedAt: at - 3600e3, endedAt: at - 60e3, clean: false, lines: [{ at: at - 120e3, level: 'error', text: '[DB] <hidden>: диск полон' }] },
      } });
    });
    await openLibrary(page);
    await openTab(page, 'Журнал');
    const box = page.locator('[data-section="journal"]');
    // Владельцу сказано, что здесь скрыты только секреты, а для GitHub есть отчёт
    await expect(box.locator('.set-hint').first()).toContainText('названия игр и пути видны');
    // По умолчанию — предупреждения и ошибки; новые сверху
    await expect(box.locator('.set-journal-line')).toHaveCount(2);
    await expect(box.locator('.set-journal-line').first()).toContainText('вход отклонён');
    await expect(box.locator('.set-journal-line.error .set-journal-level')).toHaveText('ошибка');
    await expect(box.locator('.jr-levels .chip.active')).toContainText('Предупреждения');
    expect(asked.at(-1).level).toBe('warn');
    // Обычные сообщения — по «Всё»
    await box.locator('.jr-levels .chip', { hasText: 'Всё' }).click();
    await expect(box.locator('.set-journal-line')).toHaveCount(3);
    expect(asked.at(-1).level).toBe('all');
    // Метка — чипом; ещё раз — снять
    await box.locator('.jr-tags .chip', { hasText: 'Галерея' }).click();
    await expect(box.locator('.set-journal-line')).toHaveCount(1);
    expect(asked.at(-1).tag).toBe('Галерея');
    await box.locator('.jr-tags .chip', { hasText: 'Галерея' }).click();
    await expect(box.locator('.set-journal-line')).toHaveCount(3);
    // Поиск уходит на сервер, не с каждой буквой
    await box.locator('.jr-search').fill('занята');
    await expect(box.locator('.set-journal-line')).toHaveCount(1);
    expect(asked.at(-1).q).toBe('занята');
    await box.locator('.jr-search').fill('');
    await expect(box.locator('.set-journal-line')).toHaveCount(3);
    // Само обновляется: пока включено — запросы идут
    const before = asked.length;
    await box.locator('.set-toggle', { hasText: 'Обновлять само' }).click();
    await expect.poll(() => asked.length, { timeout: 12_000 }).toBeGreaterThan(before);
    await box.locator('.set-toggle', { hasText: 'Обновлять само' }).click();
    // Копия строк — в порядке записи, с уровнем
    await page.evaluate(() => { document.execCommand = () => { window.copied = document.activeElement.value; return true; }; });
    await box.locator('.meta-status-btn', { hasText: 'Скопировать строки' }).click();
    await expect(page.locator('.toast')).toContainText('Строки скопированы');
    const copied = await page.evaluate(() => window.copied);
    expect(copied.split('\n').map((l) => l.replace(/^\S+ /, ''))).toEqual(['INFO [Галерея] <hidden>: собрана за 3 с', 'WARN [Кто есть кто] <hidden>: нейросеть занята', 'ERROR [Telegram] вход отклонён: <hidden>']);
    // Прошлый запуск и отчёт для GitHub остаются
    await expect(page.locator('.set-journal-prev')).toContainText('оборвался');
    await page.locator('.set-journal-prev .meta-status-btn').click();
    await expect(page.locator('.set-journal-prev .set-journal-line')).toContainText('диск полон');
    await box.locator('.meta-status-btn', { hasText: 'Скопировать отчёт о проблеме' }).click();
    await expect(page.locator('.report-text')).toHaveValue(/^Mimikin problem report\n/);
  });
});
