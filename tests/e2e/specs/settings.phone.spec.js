import { test, expect, openHome, openLibrary, menu } from '../fixtures.js';

// «Настройки» на телефоне: во весь экран, сначала список разделов (значок, название, состояние), раздел — своим экраном
// со строкой «‹ Настройки» наверху. Переходы туда и обратно — settings-nav.phone.spec.js
async function openSettings(page) {
  await menu(page, 'Настройки');
  await expect(page.locator('.settings-content')).toBeVisible();
}
const row = (page, key) => page.locator(`.settings-row[data-key="${key}"]`);
async function openSection(page, key) {
  await openSettings(page);
  await row(page, key).tap();
  await expect(page.locator('.settings-head-title')).toBeVisible();
}

test.describe('настройки на телефоне', () => {
  test('во весь экран; список разделов по группам с состоянием; раздел — своим экраном', async ({ page }) => {
    await page.route(/\/api\/settings\/update$/, (route) => route.fulfill({ json: { current: '6.0.0', latest: '6.1', newer: true, how: 'image', image: 'ghcr.io/me/rpg-library', notes: [], url: 'https://example.org/cl', checkedAt: Date.now() } }));
    // Задач с ошибкой нет: ошибка была бы важнее новой версии в строке под «Состоянием»
    await page.route(/\/api\/settings\/jobs$/, (route) => route.fulfill({ json: { now: Date.now(), keepDays: 30, jobs: [], polls: [], totals: { running: 0, error: 0, runs: 0 } } }));
    await openLibrary(page);
    await openSettings(page);
    const win = await page.locator('.settings-content').boundingBox();
    const view = page.viewportSize();
    expect(win.width).toBe(view.width);
    expect(win.height).toBe(view.height);
    // Список — раздела под ним нет
    await expect(page.locator('.settings-panel')).toHaveCount(0);
    await expect(page.locator('.settings-tabs')).toHaveCount(0);
    // Две части, «Моё» и «Сервер», 13 разделов: личное отдельно от настроек библиотеки
    await expect(page.locator('.settings-nav-title')).toHaveText(['Моё', 'Сервер']);
    // У части — свой значок, как и у раздела; название части прилипает под строкой с крестиком
    await expect(page.locator('.settings-nav-title .settings-nav-ico svg')).toHaveCount(2);
    expect(await page.locator('.settings-nav-title').first().evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
    const rows = page.locator('.settings-row');
    await expect(rows.locator('.settings-row-name')).toHaveText(['Мой профиль', 'Вид и игра', 'Для других', 'Замок и маскировка', 'Что показывать', 'Пользователи', 'Копии', 'Источники', 'Перевод', 'Нейросеть', 'Разбор', 'Связь', 'Состояние']);
    // «Мой профиль» — знак человека, имя и роль; у «Вида и игры» строки нет: язык виден и так; новая версия — у «Состояния» («О программе» — его часть), светлым золотом
    await expect(row(page, 'account').locator('.pmark-wrap')).toBeVisible();
    await expect(row(page, 'account').locator('.settings-row-state')).toHaveText('demo, главный администратор');
    await expect(row(page, 'look').locator('.settings-row-state')).toHaveCount(0);
    await expect(row(page, 'jobs').locator('.settings-row-state')).toHaveText('Вышла версия 6.1');
    await expect(row(page, 'jobs').locator('.settings-row-state')).toHaveClass(/new/);
    await expect(row(page, 'jobs').locator('.settings-row-new')).toBeVisible();
    // Имя строки для экранного диктора — с состоянием
    await expect(row(page, 'jobs')).toHaveAttribute('aria-label', 'Состояние, Вышла версия 6.1');
    // Строки во всю ширину, у каждой значок и уголок
    const first = await rows.first().boundingBox();
    expect(first.x).toBe(0);
    expect(first.width).toBe(view.width);
    await expect(page.locator('.settings-row-ico svg, .settings-row-ico .pmark-wrap')).toHaveCount(13);
    await expect(page.locator('.settings-row-chev')).toHaveCount(13);
    // Нажали — раздел своим экраном: «‹ Настройки», крупное название, без списка
    await row(page, 'sources').tap();
    await expect(page.locator('.settings-nav')).toHaveCount(0);
    await expect(page.locator('.settings-back')).toHaveText('Настройки');
    await expect(page.locator('.settings-head-title')).toHaveText('Источники');
    await expect(page.locator('.svc-item').first()).toBeVisible();
    // Название службы и её состояние — в одной строке
    const top = page.locator('.svc-item-top').first();
    const [name, st] = await Promise.all([top.locator('.svc-item-name').boundingBox(), top.locator('.svc-item-state').boundingBox()]);
    expect(Math.abs((name.y + name.height / 2) - (st.y + st.height / 2))).toBeLessThan(12);
    expect(st.x).toBeGreaterThan(name.x + name.width - 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('пролистали раздел — строка «‹ Настройки» остаётся наверху, название раздела переходит в неё', async ({ page }) => {
    await openLibrary(page);
    // Длинный раздел: «Вид и игра» короткий и не листается
    await openSection(page, 'translate');
    const bar = page.locator('.settings-screen-bar');
    await expect(bar).not.toHaveClass(/titled/);
    await expect(bar.locator('.settings-bar-title')).toBeHidden();
    await page.locator('.settings-content').evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect(bar).toHaveClass(/titled/);
    await expect(bar.locator('.settings-bar-title')).toBeVisible();
    await expect(bar.locator('.settings-bar-title')).toHaveText('Перевод');
    // Место есть — название ровно посередине экрана
    const title = await bar.locator('.settings-bar-title').boundingBox();
    expect(Math.abs(title.x + title.width / 2 - page.viewportSize().width / 2)).toBeLessThan(2);
    // Строка — у верхнего края, «‹ Настройки» и крестик под пальцем
    expect((await bar.boundingBox()).y).toBeLessThan(2);
    await expect(bar.locator('.settings-back')).toBeVisible();
    await expect(bar.locator('.modal-close')).toBeVisible();
    // Вернулись к началу — название снова только крупно
    await page.locator('.settings-content').evaluate((el) => { el.scrollTop = 0; });
    await expect(bar).not.toHaveClass(/titled/);
  });

  test('узкий экран, немецкий: длинное название в строке наверху не заходит под «‹ Einstellungen» и крестик', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('rpg_lang', 'de'));
    await page.setViewportSize({ width: 320, height: 568 });
    // openLibrary ищет вкладку по-русски; меню есть и на Главной
    await openHome(page);
    await menu(page, 'Einstellungen');
    await row(page, 'shown').tap();
    await expect(page.locator('.settings-head-title')).toHaveText('Was angezeigt wird');
    const bar = page.locator('.settings-screen-bar');
    await page.locator('.settings-content').evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect(bar).toHaveClass(/titled/);
    const [back, title, close] = await Promise.all(['.settings-back', '.settings-bar-title', '.modal-close'].map((s) => bar.locator(s).boundingBox()));
    expect(title.x).toBeGreaterThanOrEqual(back.x + back.width - 0.5);
    expect(title.x + title.width).toBeLessThanOrEqual(close.x + 0.5);
    // Не влезло — многоточие, а не обрезанные буквы
    expect(await bar.locator('.settings-bar-title').evaluate((el) => getComputedStyle(el).textOverflow)).toBe('ellipsis');
  });

  test('закладка «В Mimikin» на сенсорном экране не показывается — остаётся подсказка про Telegram-бот', async ({ page }) => {
    await page.route(/\/api\/settings$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), myjd: { set: true } } });
    });
    await openLibrary(page);
    await openSection(page, 'downloads');
    const mark = page.locator('[data-section="jd-bookmark"]');
    await expect(mark.locator('a.jd-bookmark')).toBeHidden();
    await expect(mark.locator('.set-title.jd-touch')).toHaveText('Ссылка с телефона');
    await expect(mark).toContainText('Telegram-бот');
  });

  test('чипы языков переносятся: ничего не уходит за правый край', async ({ page }) => {
    await openLibrary(page);
    // «Языки, которые я знаю» — в «Вид и игра», сразу под языком сайта
    await openSection(page, 'look');
    const view = page.viewportSize().width;
    await expect(page.locator('.known-langs .chip').first()).toBeVisible();
    for (const box of await page.locator('.known-langs .chip').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().right))) expect(box).toBeLessThanOrEqual(view);
  });

  test('«Источники»: у службы с ключом стрелка справа, между строками линия', async ({ page }) => {
    await openLibrary(page);
    await openSection(page, 'sources');
    // Стрелка — у службы с ключом (ScraperAPI); VNDB и Steam открыты без ключа — строкой без стрелки
    await expect(page.locator('.svc-item-chev')).toHaveCount(1);
    await expect(page.locator('.svc-item').first()).toHaveCSS('border-bottom-width', '1px');
    // Название раздела — над ним; своей группы с чужим названием («Данные игр») нет
    await expect(page.locator('.settings-panel .set-title')).toHaveCount(0);
  });

  test('«Загрузки»: группа «Скачивание с сайтов», строка Telegram-бота без закладки', async ({ page }) => {
    await page.route(/\/api\/settings$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), myjd: { set: true } } });
    });
    await openLibrary(page);
    await openSection(page, 'downloads');
    await expect(page.locator('.settings-panel .set-title').first()).toHaveText('Скачивание с сайтов');
    const item = page.locator('[data-section="jd-bookmark"] .svc-item');
    await expect(item.locator('.svc-item-name')).toHaveText('Telegram-бот');
    await expect(item.locator('.svc-item-state')).toContainText('Не подключён');
    await expect(page.locator('[data-section="jd-bookmark"]')).not.toContainText('→');
  });
});
