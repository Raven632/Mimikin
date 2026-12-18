import { test, expect, openHome, openLibrary, openGame, menu, apiGames, openSettingsTab } from '../fixtures.js';
import { mockGallery } from '../galleryMock.js';

// «Не показывать»: список тегов человека и способ (убрать совсем или размыть) действуют одинаково в библиотеке, на Главной
// и в галерее. Список — настоящий, на сервере (/api/hide-tags); теги кадров подставные: разметчика картинок в тестах нет.
// В демо-библиотеке тег «horror» есть только у The Last Lighthouse
const set = async (page, body) => expect((await page.request.post('/api/hide-tags', { data: body })).ok()).toBeTruthy();

test.describe('не показывать', () => {
  // Список общий на сервер тестов: после каждого теста — пустой и «убирать», как до него
  test.afterEach(async ({ page }) => {
    const now = await (await page.request.get('/api/hide-tags')).json();
    await set(page, { remove: now.tags, mode: 'hide' });
  });

  test('библиотека: тег из Настроек убирает игру из сетки и с Главной, «1 скрыто», полное название находит её с подписью; «размывать» — обложка до «Показать»', async ({ page }) => {
    await openLibrary(page);
    const cards = page.locator('.library > .game-card');
    await expect(cards.filter({ hasText: 'The Last Lighthouse' })).toHaveCount(1);
    // Настройки: поле с подсказками из тегов библиотеки; набранное — добавляется как есть
    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Что показывать');
    const box = page.locator('[data-section="not-shown"]');
    await expect(box.locator('.hid-suggest .chip').first()).toBeVisible();
    await box.locator('.hid-add input').fill('hor');
    await expect(box.locator('.hid-suggest .chip')).toHaveText([/^horror\s*1$/]);
    await box.locator('.hid-suggest .chip').click();
    await expect(box.locator('.hid-list .chip')).toHaveText(['horror']);
    // Чип нажимают одним касанием: тост с «Отменить» возвращает как было
    const toast = page.locator('.toast.show');
    await expect(toast).toContainText('«horror» больше не показываем');
    await toast.getByRole('button', { name: 'Отменить' }).click();
    await expect(box.locator('.hid-list .chip')).toHaveCount(0);
    expect((await (await page.request.get('/api/hide-tags')).json()).tags).toEqual([]);
    await box.locator('.hid-add input').fill('hor');
    await box.locator('.hid-suggest .chip').click();
    await expect(box.locator('.hid-list .chip')).toHaveText(['horror']);
    await expect(box.locator('.set-choice-btn.active')).toHaveText('Убирать совсем');
    await page.keyboard.press('Escape');

    await expect(cards.filter({ hasText: 'The Last Lighthouse' })).toHaveCount(0);
    await expect(page.locator('.library-bar .hid-count')).toHaveText('1 скрыто');
    // Поиск: часть названия и тег скрытую игру не находят, название целиком — находит, и карточка говорит, почему её не было
    const field = page.locator('.search-box input').first();
    await field.fill('lighthouse');
    await expect(cards).toHaveCount(0);
    await field.fill('The Last Lighthouse');
    await expect(cards).toHaveCount(1);
    await expect(cards.locator('.card-hidden')).toHaveText('Скрыта по тегу «horror»');
    await expect(page.locator('.library-bar .hid-count')).toHaveCount(0);
    await field.fill('');
    // Главная: ни на полках, ни в «Продолжить»
    await page.locator('.nav-tab', { hasText: 'Главная' }).click();
    await expect(page.locator('.shelf-card').first()).toBeVisible();
    await expect(page.getByText('The Last Lighthouse')).toHaveCount(0);

    // «Размывать»: игра на месте, обложка закрыта; первое нажатие открывает картинку, второе — окно игры
    await set(page, { mode: 'blur' });
    await openLibrary(page);
    const veiled = cards.filter({ hasText: 'The Last Lighthouse' });
    await expect(veiled.locator('.card-cover[data-veil]')).toHaveCount(1);
    await expect(page.locator('.card-cover[data-veil]')).toHaveCount(1);
    await expect(page.locator('.library-bar .hid-count')).toHaveCount(0);
    await veiled.locator('.card-cover').click();
    await expect(page.locator('.card-cover[data-veil]')).toHaveCount(0);
    await expect(page.locator('.modal-content')).toHaveCount(0);

    // Окно игры: «Не показывать такое» — теги становятся выбором; скрытый тег помечен, нажатие возвращает его
    await openGame(page, 'The Last Lighthouse');
    const tags = page.locator('.modal-tags').first();
    await tags.locator('.tag-hide-pick').click();
    await expect(tags.locator('.tag-off')).toHaveText(['horror']);
    await tags.locator('.tag-link', { hasText: 'mystery' }).click();
    await expect(tags.locator('.tag-off')).toHaveCount(2);
    expect((await (await page.request.get('/api/hide-tags')).json()).tags).toEqual(['horror', 'mystery']);
    await tags.locator('.tag-link', { hasText: 'horror' }).click();
    await expect(tags.locator('.tag-off')).toHaveText(['mystery']);
    await tags.locator('.tag-hide-pick').click();
    await expect(tags.locator('.tag-pick')).toHaveCount(0);
  });

  test('галерея игры: кадр с тегом из списка убран из альбома, «1 скрыто» и «Показать здесь»; «размывать» — плитка до «Показать»', async ({ page }) => {
    await mockGallery(page);
    // Разметчик «видит» spider на втором кадре альбома и maid на обложке
    await page.route(/\/api\/gallery\/Starfall_Inn\/tags(\?|$)/, async (route) => {
      if (new URL(route.request().url()).searchParams.get('f')) return route.fulfill({ json: { tags: [] } });
      const mine = await (await page.request.get('/api/hide-tags')).json();
      return route.fulfill({ json: { files: ['p1.png', 'p2.png', 'p3.png'], tags: [{ tag: 'spider', f: [1] }, { tag: 'maid', f: [0] }], hidden: mine.tags } });
    });
    await set(page, { add: ['spider'] });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    const note = page.locator('.gallery .gallery-hid');
    await expect(note).toContainText('1 скрыто', { timeout: 20_000 });
    // В альбоме остались два кадра из трёх: после первого — сразу третий
    await page.locator('.gallery-tile').first().click();
    await expect(page.locator('.gallery-view > img:not(.gallery-layer)')).toHaveAttribute('src', /p1\.png/);
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.gallery-view > img:not(.gallery-layer)')).toHaveAttribute('src', /p3\.png/);
    await page.keyboard.press('Escape');
    // «Показать здесь» возвращает кадр в этой галерее, список не меняя
    await note.getByRole('button', { name: 'Показать здесь' }).click();
    await expect(note).not.toContainText('скрыто');
    await page.locator('.gallery-tile').first().click();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.gallery-view > img:not(.gallery-layer)')).toHaveAttribute('src', /p2\.png/);
    await page.keyboard.press('Escape');
    await note.getByRole('button', { name: 'Снова скрыть' }).click();
    await expect(note).toContainText('1 скрыто');
    expect((await (await page.request.get('/api/hide-tags')).json()).tags).toEqual(['spider']);

    // «Размывать» и тег обложки: плитка закрыта, первое нажатие открывает её, просмотр не начинается
    await set(page, { add: ['maid'], remove: ['spider'], mode: 'blur' });
    // Страница помнит вкладку: после перезагрузки снова «Библиотека»
    await page.reload();
    await expect(page.locator('.library > .game-card').first()).toBeVisible();
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    const tile = page.locator('.gallery-tile').first();
    await expect(tile).toHaveAttribute('data-veil', /Starfall_Inn/, { timeout: 20_000 });
    await expect(page.locator('.gallery .gallery-hid')).toHaveCount(0);
    await tile.click();
    await expect(tile).not.toHaveAttribute('data-veil', /./);
    await expect(page.locator('.gallery-view')).toHaveCount(0);
  });

  // Шапка «Библиотеки» показывает обложку последней игры крупно: закрытая «Размывать» игра туда не встаёт
  test('шапка «Библиотеки»: при «размывать» картинка игры со скрытым тегом в шапку не встаёт', async ({ page }) => {
    await openLibrary(page);
    const art = page.locator('.lib-mast-art img');
    await expect(art).toHaveCount(1);
    const src = await art.getAttribute('src');
    const game = (await apiGames(page)).find((g) => g.cover && src.includes(g.cover));
    const tag = (game?.tags || []).map((x) => (typeof x === 'string' ? x : x?.name)).find(Boolean);
    expect(tag, `тег игры из шапки: ${game?.title}`).toBeTruthy();
    await set(page, { add: [tag], mode: 'blur' });
    await page.reload();
    await expect(page.locator('.library > .game-card').first()).toBeVisible();
    await expect(page.locator('.card-cover[data-veil]').first()).toBeVisible();
    if (await art.count()) expect(await art.getAttribute('src')).not.toContain(game.cover);
  });

  // Кнопки «Показ», «Смотреть подряд» и «Случайная» идут мимо плиток: закрытое «Размывать» они не должны открыть сами
  test('галерея: «Размывать» — «Показ» начинает с открытого альбома и закрытый пропускает', async ({ page }) => {
    await page.addInitScript(() => { try { localStorage.setItem('rpg_fav_step', '3'); } catch { /* без хранилища */ } });
    await mockGallery(page);
    await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill({ json: {
      state: 'ready', v: 4, screen: { w: 816, h: 624 }, counts: { cg: 2 },
      albums: [
        { key: 'img/pictures/shut', kind: 'cg', w: 64, h: 48, files: ['p1.png'], cover: 'p1.png' },
        { key: 'img/pictures/open', kind: 'cg', w: 64, h: 48, files: ['p2.png', 'p3.png'], cover: 'p2.png' },
      ],
    } }));
    await page.route(/\/api\/gallery\/Starfall_Inn\/tags(\?|$)/, async (route) => {
      if (new URL(route.request().url()).searchParams.get('f')) return route.fulfill({ json: { tags: [] } });
      return route.fulfill({ json: { files: ['p1.png', 'p2.png', 'p3.png'], tags: [{ tag: 'maid', f: [0] }], hidden: ['maid'] } });
    });
    await set(page, { add: ['maid'], mode: 'blur' });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await expect(page.locator('.gallery-tile').first()).toHaveAttribute('data-veil', /shut/, { timeout: 20_000 });
    // Какие кадры побывали на экране: закрытого среди них быть не должно
    await page.evaluate(() => {
      window.__seen = new Set();
      new MutationObserver(() => {
        const el = document.querySelector('.gallery-view > img:not(.gallery-layer)');
        if (el) window.__seen.add(el.getAttribute('src'));
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
    });
    await page.getByRole('button', { name: 'Показ', exact: true }).first().click();
    const img = page.locator('.gallery-view > img:not(.gallery-layer)');
    await expect(img).toHaveAttribute('src', /p2\.png/);
    await expect(img).toHaveAttribute('src', /p3\.png/, { timeout: 8000 });
    // За последним кадром — не закрытый первый альбом, а снова открытый
    await expect(img).toHaveAttribute('src', /p2\.png/, { timeout: 8000 });
    expect(await page.evaluate(() => [...window.__seen].filter((src) => /p1\.png/.test(src || '')))).toEqual([]);
    await expect(page.locator('.gallery-tile[data-veil]')).toHaveCount(1);
  });

  // Список у каждого свой, и у человека он должен действовать с первой отрисовки, а не после захода в «Настройки»
  // (раньше окно загружало его при старте только владельцу)
  test('обычный человек: его список прячет игру сразу после входа и после перезагрузки, без захода в Настройки', async ({ page, browser, baseURL }, testInfo) => {
    const name = testInfo.retry ? `Nell${testInfo.retry}` : 'Nell';
    const made = await page.request.post('/api/users', { data: { name, password: 'temp-pass-1' } });
    expect(made.ok()).toBeTruthy();
    const personId = (await made.json()).id;
    const ctx = await browser.newContext({ baseURL, locale: 'ru-RU', reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
    try {
      expect((await ctx.request.post('/api/login', { data: { username: name, password: 'temp-pass-1' } })).ok()).toBeTruthy();
      expect((await ctx.request.post('/api/account/password', { data: { current: 'temp-pass-1', next: 'nell-pass-12' } })).ok()).toBeTruthy();
      expect((await ctx.request.post('/api/hide-tags', { data: { add: ['horror'], mode: 'hide' } })).ok()).toBeTruthy();
      const p = await ctx.newPage();
      const cards = p.locator('.library > .game-card');
      for (const again of [false, true]) {
        if (again) await p.reload(); else await p.goto('/');
        await expect(p.locator('.library > .game-card, .shelf-card').first()).toBeVisible();
        if (!(await cards.count())) await p.locator('.nav-tab', { hasText: 'Библиотека' }).click();
        await expect(cards.first()).toBeVisible();
        await expect(cards.filter({ hasText: 'The Last Lighthouse' })).toHaveCount(0);
        await expect(p.locator('.library-bar .hid-count')).toHaveText('1 скрыто');
      }
      // У владельца свой список, пустой: игра на месте
      await openLibrary(page);
      await expect(page.locator('.library > .game-card').filter({ hasText: 'The Last Lighthouse' })).toHaveCount(1);
    } finally {
      await ctx.close();
      // Убираем человека: база у тестов общая, а «людей ещё нет» проверяет people.spec (владельцу без людей вкладки
      // «Запросы» нет — auth.js считает всех, кроме убранных)
      if (personId) await page.request.post(`/api/users/${personId}/state`, { data: { state: 'removed' } });
    }
  });
  // Запретные темы (только владелец), с 12.12.2026: отдельного заголовка нет, свои записи — первой группой «Ваши» внутри свёрнутого
  // «Всегда запрещено», сразу под «Не показывать»: поле ввода «не хочу видеть» на странице одно на виду. Встроенное — только читать
  test('запретные темы: «Всегда запрещено» под «Не показывать», внутри «Ваши» — чипы, «уже всегда», тост с «Отменить», ошибка; встроенное — таблички', async ({ page }) => {
    // Список владельца общий на сервер тестов: что бы ни случилось, после теста он пуст
    try {
      await openHome(page);
      await menu(page, 'Настройки');
      await openSettingsTab(page, 'Что показывать');
      // Порядок раздела: «Не показывать», «Всегда запрещено», любимые теги; «Языки, которые я знаю» — в «Вид и игра»
      const order = await page.locator('.settings-panel > [data-section]').evaluateAll((els) => els.map((el) => el.dataset.section));
      expect(order.slice(0, 3)).toEqual(['not-shown', 'blocked-list', 'favorites']);
      await expect(page.locator('[data-section="known-langs"]')).toHaveCount(0);
      const box = page.locator('[data-section="blocked-list"]');
      await expect(box.getByText('Запретные темы')).toHaveCount(0);
      const always = box.locator('details.blk-always');
      await expect(always).not.toHaveAttribute('open', '');
      await expect(always.locator('summary .blk-sum-name')).toHaveText('Всегда запрещено');
      await expect(always.locator('summary .blk-sum-n')).toHaveText(/^Для всех людей: \d+ встроенн(ое|ых)$/);
      await always.locator('summary').click();
      // Первая группа — свои записи, «Ваши»: где действуют и сколько из лимита
      const own = always.locator('.blk-groups > .blk-group').first();
      await expect(own.locator('.blk-group-head')).toContainText('Ваши');
      await expect(own.locator('.blk-where')).toHaveText('для всех людей: теги, названия и поиск');
      await expect(own.locator('.blk-n')).toHaveText('0 из 500');
      await own.locator('.blk-add input').fill('spiders, clowns');
      await own.locator('.blk-add button[type="submit"]').click();
      await expect(own.locator('.blk-chips .chip .blk-word')).toHaveText(['spiders', 'clowns']);
      await expect(own.locator('.blk-n')).toHaveText('2 из 500');
      await expect(always.locator('summary .blk-sum-n')).toHaveText(/^Для всех людей: 2 ваших и \d+ встроенн(ое|ых)$/);
      // Блок остаётся раскрытым после записи
      await expect(always).toHaveAttribute('open', '');
      const toast = page.locator('.toast.show');
      await expect(toast).toContainText('Под запретом: 2');
      await toast.getByRole('button', { name: 'Отменить' }).click();
      await expect(own.locator('.blk-chips .chip')).toHaveCount(0);
      // Ошибка записи: одна буква закрыла бы пол-библиотеки
      await own.locator('.blk-add input').fill('a');
      await own.locator('.blk-add button[type="submit"]').click();
      await expect(own.locator('.blk-error')).toHaveText('Нужно слово хотя бы из двух букв или цифр.');
      await expect(own.getByText('Можно несколько сразу')).toHaveCount(0);   // пока видна ошибка, подсказку прячем
      // Встроенное ниже своих: таблички без крестиков, объяснение у скрытых — строкой, не за «?»
      await expect(always.locator('.blk-lock').first()).toBeVisible();
      await expect(always.locator('.blk-group:not(.blk-part) button')).toHaveCount(0);
      await expect(always.locator('.blk-hidden')).toContainText('отпечатки');
      // Знакомые языки — у владельца в «Вид и игра», сразу под языком сайта
      await openSettingsTab(page, 'Вид и игра');
      const look = await page.locator('.settings-panel > .set-section').evaluateAll((els) => els.slice(0, 2).map((el) => el.dataset.section || el.querySelector('.set-title')?.textContent));
      expect(look).toEqual(['Язык', 'known-langs']);
    } finally {
      await page.request.post('/api/settings/blocked', { data: { key: '' } });
    }
  });
});
