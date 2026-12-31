import { test, expect, openLibrary, openGame, openTab, editTool } from '../fixtures.js';

// Окно игры после уборки и перестановки (компьютер): ряд действий, строка фактов, «Моя игра» строкой, вкладки, временная вкладка
// «Перевод», сообщения в одном месте, оценка на плитке

// Подменяем игру в списке /api/games (только ответ страницы, сервер не меняется)
const patchGame = (page, id, patch) => page.route(/\/api\/games$/, async (route) => {
  const res = await route.fetch();
  const list = await res.json();
  const game = list.find((g) => g.id === id);
  if (game) Object.assign(game, typeof patch === 'function' ? patch(game) : patch);
  await route.fulfill({ response: res, json: list });
});

const STARFALL = 'Starfall_Inn';

test.describe('окно игры: компьютер', () => {
  test('ряд действий: «Кадры» со словом, «Изменить» и «⋯» — значки одного вида (.btn4); «Играть вместе» — первый пункт «⋯»; в «⋯» — сейвы, «Скачать игру» и «Удалить»', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    const row = page.locator('.modal-actions');
    await expect(row.locator('.act-gallery')).toHaveClass(/btn4/);
    await expect(row.locator('.act-gallery')).toContainText('Кадры');
    await expect(row.getByRole('button', { name: 'Галерея' })).toHaveCount(0);
    await expect(row.locator('.act-edit')).toHaveClass(/btn4/);
    await expect(row.locator('.modal-more-btn')).toHaveClass(/btn4/);
    // В ряду «Играть вместе» нет ни на какой ширине — одно место, меню
    await expect(row.locator('> .act-together')).toHaveCount(0);
    await row.locator('.modal-more-btn').click();
    const first = page.locator('.modal-more-list .modal-more-item').first();
    await expect(first).toHaveClass(/act-together/);
    await expect(first).toHaveText('Играть вместе');
    // В библиотеке никого больше нет — «Играть вместе» прямо в меню; дальше только то, что с игрой как с файлом
    await expect(page.locator('.modal-more-list > :not(.sheet-handle)')).toHaveText(['Играть вместе', '', 'Скачать сейвы', 'Загрузить сейвы из файла', /Скачать игру/, '', 'Удалить игру']);
    // Правка файлов и места в библиотеке — в «Изменить», под карточкой
    await page.keyboard.press('Escape');
    await row.locator('.act-edit').click();
    await expect(page.locator('.edit-tools .modal-more-item')).toHaveText(['Поставить новую версию', 'Поставить патч или мод…', 'Перевод игры…', 'Добавить в серию', 'Убрать на полку']);
  });

  test('язык — в строке фактов под названием, без отдельных плашек', async ({ page }) => {
    await patchGame(page, STARFALL, { textLang: { main: 'en', langs: ['en'] } });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    const facts = page.locator('.modal-summary');
    await expect(facts.locator('.lang-set')).toContainText('EN');
    await expect(page.locator('.modal-ids')).toHaveCount(0);
    // Название вкладки не повторяется крупным заголовком внутри неё: он остаётся для читалок
    await openTab(page, 'Подсказки');
    const label = page.locator('#modal-tab-panel > h3.modal-section-label.sr-only');
    await expect(label).toHaveText('Подсказки');
    expect((await label.boundingBox()).width).toBeLessThanOrEqual(1);
  });

  test('оценка и статус — сразу, одной строкой под действиями; «Моя игра» в её конце раскрывает остальное; подборки и заметка — одним рядом', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    const quick = page.locator('.mine-quick');
    await expect(quick.locator('.rating-star')).toHaveCount(5);
    await expect(quick.locator('.status-row .chip')).toHaveText(['Играю', 'Пройдено', 'Брошено', 'В планах']);
    // Одной строкой: звёзды, статус и «Моя игра» на одной высоте
    const [star, chip, mineBox] = await Promise.all([quick.locator('.rating-star').first().boundingBox(), quick.locator('.status-row').boundingBox(), quick.locator('.mine-fold').boundingBox()]);
    expect(Math.abs((star.y + star.height / 2) - (chip.y + chip.height / 2))).toBeLessThan(8);
    expect(Math.abs((star.y + star.height / 2) - (mineBox.y + mineBox.height / 2))).toBeLessThan(8);
    const fold = quick.locator('.mine-fold');
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#modal-mine')).toBeHidden();
    // Записки «Обмен прогрессом» под «Играть» больше нет: переключатель — в «Настройки → Для других»
    await expect(page.locator('.game-notice.friends')).toHaveCount(0);
    // Слева от вкладок колонки нет: вкладки на всю ширину окна
    const tabs = await page.locator('.modal-tabs').boundingBox();
    const win = await page.locator('.modal-header').boundingBox();
    expect(tabs.width).toBeGreaterThan(win.width * 0.9);
    await fold.click();
    await expect(page.locator('#modal-mine')).toBeVisible();
    // Оценка и статус не повторяются в раскрытом
    await expect(page.locator('#modal-mine .rating-star')).toHaveCount(0);
    const [lists, note] = await Promise.all([page.locator('.game-list-add').boundingBox(), page.locator('.game-notes-add').boundingBox()]);
    expect(Math.abs(lists.y - note.y)).toBeLessThan(4);
    // «Последний запуск» не повторяется, когда строка «Продолжить» уже есть
    const hasContinue = await page.locator('.continue-line:not(.ghost)').count();
    await expect(page.locator('#modal-mine').getByText('Последний запуск', { exact: true })).toHaveCount(hasContinue ? 0 : 1);
    await fold.click();
    await expect(page.locator('#modal-mine')).toBeHidden();
  });

  test('планшет и телефон лёжа: статусы без переноса; на планшете «Моя игра» рядом со звёздами — ничего не уходит за край окна', async ({ page }) => {
    await page.setViewportSize({ width: 834, height: 1112 });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    const [win, fold] = await Promise.all([page.locator('.modal-content').boundingBox(), page.locator('.mine-quick .mine-fold').boundingBox()]);
    expect(fold.x + fold.width).toBeLessThanOrEqual(win.x + win.width);
    const tallest = () => page.locator('.mine-quick .status-row .chip').evaluateAll((els) => Math.max(...els.map((e) => e.getBoundingClientRect().height)));
    expect(await tallest(), 'слово статуса порвалось на строки').toBeLessThan(40);
    await page.setViewportSize({ width: 844, height: 390 });
    expect(await tallest(), 'лёжа').toBeLessThan(40);
    await page.setViewportSize({ width: 834, height: 1112 });
    await page.locator('.mine-quick .mine-fold').click();
    await expect(page.locator('#modal-mine')).toBeVisible();
  });

  test('по-немецки на 1200 и 1340: время в строке «Моя игра» видно целиком, она в окне', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('rpg_lang', 'de'));
    await patchGame(page, 'Moonlit_Library', { playtime: 18720, progress: null, status: 'playing', notes: 'x' });
    await page.goto('/');
    await page.locator('.nav-tab').nth(1).click();
    await page.locator('.library > .game-card', { hasText: 'Moonlit Library' }).first().click();
    const time = page.locator('.mine-quick .mine-fold-time');
    for (const width of [1200, 1340]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(time).toHaveText('5 Std 12 Min');
      expect(await time.evaluate((el) => el.scrollWidth - el.clientWidth), `срезано на ${width}`).toBeLessThanOrEqual(0);
      await expect(page.locator('.mine-quick .mine-fold-note')).toBeInViewport();
    }
  });

  test('вкладки: не больше пяти, «Сведения» — конец «Обзора»; «Перевод игры…» из «Изменить» открывает временную вкладку, крестик возвращает', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    const tabs = page.locator('.modal-content .modal-tab');
    await expect(tabs.filter({ hasText: 'Перевод' })).toHaveCount(0);
    await expect(tabs.filter({ hasText: 'Файлы' })).toHaveCount(0);
    await expect(tabs.filter({ hasText: 'Сведения' })).toHaveCount(0);
    await expect(tabs.filter({ hasText: 'Выборы' })).toHaveCount(0);
    expect(await tabs.count()).toBeLessThanOrEqual(5);
    await openTab(page, 'Сведения');
    // Сведения, источники и файлы — разделы в конце «Обзора»
    await expect(page.locator('#modal-tab-panel .modal-facts-sec')).toContainText('Размер');
    await expect(page.locator('#modal-tab-panel .modal-files')).toBeVisible();
    await editTool(page, 'translate');
    const tl = page.locator('.modal-content .modal-tab', { hasText: 'Перевод' });
    await expect(tl).toHaveAttribute('aria-selected', 'true');
    // Временная вкладка — последняя в ряду
    const names = await page.locator('.modal-content .modal-tab').allTextContents();
    expect(names.at(-1)).toContain('Перевод');
    await page.getByRole('button', { name: 'Закрыть вкладку «Перевод»' }).click();
    await expect(page.locator('.modal-content .modal-tab', { hasText: 'Перевод' })).toHaveCount(0);
    await expect(page.locator('.modal-content .modal-tab.active')).toContainText('Обзор');
  });

  test('человеку: нет «Перевод игры…», «Изменить» и файлов, а «Играть вместе» и «Кадры» на месте', async ({ page }) => {
    await page.route(/\/api\/me$/, async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), isOwner: false } });
    });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await expect(page.locator('.act-edit')).toHaveCount(0);
    await expect(page.locator('.act-gallery')).toBeVisible();
    await page.locator('.modal-more-btn').click();
    await expect(page.locator('.act-together')).toBeVisible();
    await expect(page.locator('.edit-tools')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await openTab(page, 'Сведения');
    await expect(page.locator('.modal-files')).toHaveCount(0);
  });
});

test.describe('окно игры: сообщения в одном месте', () => {
  // Четыре сообщения сразу: не запускается, найденные сейвы, источники не ответили, «Похоже, это игра с полки»
  async function manyNotices(page) {
    await patchGame(page, STARFALL, () => ({
      meta: { status: 'error', error: 'timeout', attempts: 2, retryAt: Date.now() + 36e5 },
      shelfMatch: { id: 'Clockwork_Vale', title: 'Clockwork Vale', playtime: 5400, why: ['name'] },
    }));
    await page.route(/\/api\/saves\/found\/Starfall_Inn$/, (route) => (route.request().method() === 'GET'
      ? route.fulfill({ json: { folder: { slots: 6, at: Date.now() }, previous: [] } }) : route.fallback()));
    await page.route(/\/api\/game-trouble\/Starfall_Inn/, (route) => route.fulfill({ json: { trouble: { since: Date.now() - 3 * 864e5, updated: false } } }));
  }

  test('строки под «Играть»: не больше трёх, остальные за «Ещё N»; «Подробнее» раскрывает на месте; «Играть» не сдвигается', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    const before = await page.locator('#modal-play-btn').boundingBox();
    await page.keyboard.press('Escape');
    await manyNotices(page);
    await page.reload();
    await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
    await openGame(page, 'Starfall Inn');
    const rows = page.locator('.game-notices > .game-notice');
    await expect(rows).toHaveCount(4);
    await expect(page.locator('.game-notices > .game-notice:visible')).toHaveCount(3);
    // По важности: не запускается, найденные сейвы, источники не ответили
    await expect(rows.nth(0)).toHaveClass(/trouble/);
    await expect(rows.nth(1)).toHaveClass(/found/);
    await expect(rows.nth(2)).toHaveClass(/meta/);
    // «Играть» стоит там же, ниже него — сообщения, ещё ниже — «Продолжить»/вкладки
    const after = await page.locator('#modal-play-btn').boundingBox();
    expect(Math.abs(after.y - before.y)).toBeLessThan(2);
    const notes = await page.locator('.game-notices').boundingBox();
    expect(notes.y).toBeGreaterThan(after.y + after.height - 1);
    // Главное действие строки — обычная кнопка, золота в строках нет
    await expect(rows.nth(1).getByRole('button', { name: 'Взять' })).toHaveClass(/btn2/);
    await page.getByRole('button', { name: 'Ещё 1' }).click();
    await expect(page.locator('.game-notices > .game-notice:visible')).toHaveCount(4);
    await page.getByRole('button', { name: 'Свернуть' }).last().click();
    await expect(page.locator('.game-notices > .game-notice:visible')).toHaveCount(3);
    // «Подробнее» раскрывает прежний блок вопроса; кнопка строки при этом уступает месту кнопке блока
    await rows.nth(1).getByRole('button', { name: 'Подробнее' }).click();
    await expect(page.locator('.found-saves')).toContainText('В папке игры есть сейвы, слотов: 6');
    expect(Math.abs((await page.locator('#modal-play-btn').boundingBox()).y - before.y)).toBeLessThan(2);
  });

  test('строка сейвов показывает время игры, если сервер его прислал', async ({ page }) => {
    await page.route(/\/api\/saves\/found\/Starfall_Inn$/, (route) => route.fulfill({ json: { folder: { slots: 2, seconds: 12000, at: Date.now() }, previous: [] } }));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await expect(page.locator('.game-notice.found')).toContainText('Найдены сейвы: 3 ч 20 мин');
  });

  test('«Взять» в строке отправляет ответ сразу, без раскрытия', async ({ page }) => {
    const sent = [];
    await page.route(/\/api\/saves\/found\/Starfall_Inn\/(take|skip)$/, (route) => {
      sent.push(route.request().url().split('/').pop());
      route.fulfill({ json: { success: true, slots: 6 } });
    });
    await page.route(/\/api\/saves\/found\/Starfall_Inn$/, (route) => (route.request().method() === 'GET'
      ? route.fulfill({ json: { folder: { slots: 6, at: Date.now() }, previous: [] } }) : route.fallback()));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    const row = page.locator('.game-notice.found');
    await expect(row).toContainText('Найдены сейвы, слотов: 6');
    await row.getByRole('button', { name: 'Взять' }).click();
    expect(sent).toEqual(['take']);
    await expect(row).toHaveCount(0);
  });
});

test.describe('плитка: оценка', () => {
  test('на обложке оценки нет; под названием одна звезда — своя, залитая; у игры без своей оценки звезды нет', async ({ page }) => {
    await openLibrary(page);
    await expect(page.locator('.card-cover .card-my-rating')).toHaveCount(0);
    const mine = page.locator('.game-card', { hasText: 'Starfall Inn' }).locator('.card-score.mine');
    await expect(mine).toHaveCount(1);
    await expect(mine).toHaveAttribute('data-tip', /Моя оценка: 5 из 5/);
    await expect(page.locator('.game-card', { hasText: 'Ember & Frost' }).locator('.card-score')).toHaveCount(0);
    expect(await mine.locator('svg').first().evaluate((el) => getComputedStyle(el).fill)).not.toBe('none');
  });
});
