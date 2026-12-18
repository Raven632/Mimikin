import { test, expect, openHome, openLibrary, openViewRow, openMine, noHot, imagesLoaded, openSettingsTab } from '../fixtures.js';

// Разгрузка интерфейса: библиотека, Главная, шапка, карточки. Игры подменяем поверх настоящего ответа
const gamesAs = (page, change) => page.route(/\/api\/games(\?.*)?$/, async (route) => {
  if (route.request().method() !== 'GET') return route.continue();
  const res = await route.fetch();
  const real = await res.json();
  return route.fulfill({ response: res, json: change(real) });
});
const fresh = (g) => ({ ...g, status: '', lastPlayed: 0, playtime: 0, shelf: null, rating: 0 });
const noGames = (page) => page.route(/\/api\/games(\?.*)?$/, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: [] }) : route.continue()));
const shot = async (page, name) => {
  await imagesLoaded(page).catch(() => {});
  await page.waitForTimeout(200);
  await page.screenshot({ path: `e2e/report/polish-${name}.png` });
};
// Выдача itch.io: сервер тестов без сети, одна карточка подставляется
const ITCH = { url: 'https://maker1.itch.io/lantern-harbor', title: 'Lantern Harbor', creator: 'maker1', genre: 'Role Playing', price: '', platforms: ['windows'], description: '', cover: '', createdAt: 0, updatedAt: 0 };
const feed = (page) => page.route(/\/api\/itch\/latest/, (route) => route.fulfill({ json: { page: 1, more: false, items: [ITCH] } }));
const openFilters = async (page) => {
  const b = page.locator('.filters-toggle');
  if ((await b.getAttribute('aria-expanded')) !== 'true') await b.click();
  await expect(page.locator('.find-fpop .lib-genre')).toBeVisible();
};
const tagged = (page, yes) => page.route(/\/api\/pictures\/status/, (route) => route.fulfill({ json: { state: 'off', analysis: { on: false, state: 'off' }, tagged: yes } }));

test.describe('чипы статуса', () => {
  test('пустых нет; ноль из-за поиска гаснет, а чип остаётся', async ({ page }) => {
    await gamesAs(page, (list) => list.map((g, i) => ({ ...fresh(g), status: i < 2 ? 'done' : '', tags: i < 2 ? ['only-done'] : g.tags })));
    await openLibrary(page);
    const chips = page.locator('.status-chips .chip');
    await expect(chips).toHaveCount(3);
    await expect(page.locator('.status-chips')).not.toContainText('Брошено');
    await page.locator('.search-box input').fill('Starfall');
    await expect(chips).toHaveCount(3);
    await expect(page.locator('.status-chips .chip.chip-empty')).not.toHaveCount(0);
  });

  test('один статус на всю библиотеку: чипов нет, ряд вида есть', async ({ page }) => {
    await gamesAs(page, (list) => list.map(fresh));
    await openLibrary(page);
    await expect(page.locator('.library > .game-card').first()).toBeVisible();
    await expect(page.locator('.status-chips')).toHaveCount(0);
    await expect(page.locator('.look-btn')).toBeVisible();
    await shot(page, 'library-one-status');
  });
});

test.describe('«Что на картинках»', () => {
  test('нет разобранных игр — кнопки нет, сортировка на месте; есть — кнопка с новым названием', async ({ page }) => {
    await tagged(page, false);
    await openLibrary(page);
    await expect(page.locator('.sort-order')).toBeVisible();
    await openFilters(page);
    await expect(page.locator('.lib-fpics')).toHaveCount(0);
    await page.unroute(/\/api\/pictures\/status/);
    await tagged(page, true);
    await page.reload();
    await openFilters(page);
    await expect(page.locator('.lib-fpics')).toBeVisible();
    await expect(page.locator('.find-fpop .find-fgroup legend', { hasText: 'Что на картинках' })).toBeVisible();
  });
});

test.describe('пустая библиотека', () => {
  test('нет поиска и второй «Добавить игру», глаз есть на Главной и в «Найти», плитка на месте', async ({ page }) => {
    await noGames(page);
    await feed(page);
    await page.goto('/');
    await expect(page.locator('.welcome-drop, .welcome').first()).toBeVisible();
    await expect(page.locator('.search-box')).toHaveCount(0);
    await expect(page.locator('.upload-btn')).toHaveCount(0);
    await expect(page.locator('.cover-toggle')).toBeVisible();
    await shot(page, 'empty-home');
    await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
    await expect(page.locator('.search-box')).toHaveCount(0);
    await expect(page.locator('.controls-zone .picker')).toHaveCount(0);
    await expect(page.locator('.cover-toggle')).toHaveCount(0);
    await page.locator('.nav-tab', { hasText: 'Найти' }).click();
    await expect(page.locator('.cover-toggle')).toBeVisible();
  });
});

test.describe('глаз и «Добавить игру» в шапке', () => {
  test('глаз — в шапке на любой ширине, «Добавить игру» — от 1100; на всех вкладках, в «Найти» глаз работает', async ({ page }) => {
    await noHot(page);
    await openHome(page);
    for (const tab of ['Главная', 'Библиотека', 'Галерея', 'Найти']) {
      await page.locator('.nav-tab', { hasText: tab }).click();
      await expect(page.locator('.header-side .cover-toggle'), tab).toBeVisible();
      await expect(page.locator('.header-side .upload-btn'), tab).toBeVisible();
    }
    await page.locator('.header-side .cover-toggle').click();
    await expect(page.locator('.app-container')).toHaveClass(/covers-hidden/);
    await page.locator('.header-side .cover-toggle').click();
    await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
    // Сортировка больше не обрезается кнопками: вся панель в одной строке и в экране
    const sort = await page.locator('.sort-order').boundingBox();
    expect(sort.x + sort.width).toBeLessThanOrEqual(1440);
    await shot(page, 'library-desktop');
    // Ровно 1100 — ещё шапка: «Добавить игру» не должна стоять и там, и в меню
    await page.setViewportSize({ width: 1100, height: 800 });
    await expect(page.locator('.header-side .upload-btn')).toBeVisible();
    await page.locator('.header-menu-btn').click();
    await expect(page.locator('.header-menu-item.mobile-only:visible')).toHaveCount(0);
    await page.keyboard.press('Escape');
    // Ниже 1100 «Добавить игру» уходит в меню, а глаз остаётся в шапке (на телефоне он нужен на всех вкладках) и не лежит за «Фильтрами»
    await page.setViewportSize({ width: 1099, height: 800 });
    await expect(page.locator('.header-side .cover-toggle')).toBeVisible();
    await expect(page.locator('.header-side .upload-btn')).toHaveCount(0);
    await page.locator('.filters-toggle').click();
    await expect(page.locator('.find-fpop .cover-toggle')).toHaveCount(0);
  });
});

test.describe('повторы', () => {
  test('«Найти» только для читалок; на вкладке «Библиотека» нет числа', async ({ page }) => {
    await openHome(page);
    await expect(page.locator('.nav-tab', { hasText: 'Библиотека' })).toHaveText('Библиотека');
    await page.locator('.nav-tab', { hasText: 'Найти' }).click();
    const head = page.getByRole('heading', { name: 'Найти', exact: true });
    await expect(head).toHaveCount(1);
    expect((await head.boundingBox()).height).toBeLessThanOrEqual(1);
    await shot(page, 'find-desktop');
  });
});

test.describe('«Во что поиграть?» на полке', () => {
  const shelf = (page) => page.locator('section.shelf[aria-label="Что дальше"]');
  test('не начатых нет — кубика нет; есть хоть одна — есть (вход в подбор один); в меню пункта нет ни при каком числе', async ({ page }) => {
    await noHot(page);
    let unstarted = 0;
    // Пройденные запускали: у того, кто ничего не запускал, на месте этой кнопки сцена подбора (PickScene)
    await gamesAs(page, (list) => list.map((g, i) => (i < unstarted ? fresh(g) : { ...g, status: 'done', lastPlayed: g.lastPlayed || Date.now() - i * 60000 })));
    await openHome(page);
    await expect(shelf(page).locator('.shelf-card').first()).toBeVisible();
    await expect(page.locator('.shelf-random')).toHaveCount(0);
    await page.locator('.header-menu-btn').click();
    await expect(page.locator('.header-menu-item', { hasText: 'Настройки' })).toBeVisible();
    await expect(page.locator('.header-menu-item', { hasText: 'Во что поиграть?' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    unstarted = 1;
    await page.reload();
    // Одним кубиком: слово — в подсказке и в имени кнопки, золотая надпись в шапке полки одна — «Все»
    const dice = page.locator('.shelf-random');
    await expect(dice).toBeVisible();
    await expect(dice).toHaveAccessibleName('Во что поиграть?');
    await expect(dice).toHaveAttribute('data-tip', 'Во что поиграть?');
    await expect(dice).toHaveText('');
  });
});

test.describe('«Недавно играли»', () => {
  test('ряд обложек: «Играть» видна под курсором, как у «Что дальше»', async ({ page }) => {
    await noHot(page);
    // Сыгранные есть при любом порядке тестов: первые три запускали только что
    await gamesAs(page, (list) => list.map((g, i) => (i < 3 ? { ...g, lastPlayed: Date.now() - i * 60000, playtime: 1800 } : g)));
    await openHome(page);
    const card = page.locator('.recent-shelf .shelf-card').first();
    await page.mouse.move(0, 0);
    await expect(card.locator('.card-play')).toHaveCSS('opacity', '0');
    await card.hover();
    await expect(card.locator('.card-play')).toHaveCSS('opacity', '1');
    await shot(page, 'home-desktop');
  });
});

test.describe('оценка и звезда на обложке', () => {
  test('на обложке оценки нет, под названием одна звезда; пять звёзд — при наведении (быстрая оценка из сетки)', async ({ page }) => {
    await noHot(page);
    await gamesAs(page, (list) => list.map((g, i) => ({ ...g, rating: i === 0 ? 4 : 0 })));
    await openLibrary(page);
    const card = page.locator('.library > .game-card').first();
    // Своя оценка — залитая звезда под названием (в строке .card-meta), а не метка на картинке
    await expect(card.locator('.card-cover .card-my-rating')).toHaveCount(0);
    const mark = card.locator('.card-meta .card-score.mine');
    await expect(mark).toHaveText('4');
    await page.mouse.move(0, 0);
    await expect(card.locator('.card-rating')).toHaveCSS('opacity', '0');
    await card.hover();
    await expect(card.locator('.card-rating')).toHaveCSS('opacity', '1');
    await openViewRow(page);
    await page.locator('.g-view').getByRole('button', { name: 'Список', exact: true }).click();
    await expect(mark).toBeHidden();
    await openViewRow(page);
    await page.locator('.g-view').getByRole('button', { name: 'Сетка', exact: true }).click();
  });

  test('звезда: не отложенная прячется, с фокусом видна', async ({ page }) => {
    await feed(page);
    await page.route(/\/api\/wishlist(\?.*)?$/, (route) => route.fulfill({ json: { items: [] } }));
    await openHome(page);
    await page.locator('.nav-tab', { hasText: 'Найти' }).click();
    const box = page.locator('.catalog-content .catalog-card-box').first();
    const star = box.locator('.catalog-wish');
    await page.mouse.move(0, 0);
    await expect(star).toHaveCSS('opacity', '0');
    await box.hover();
    await expect(star).toHaveCSS('opacity', '1');
    await page.mouse.move(0, 0);
    await star.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(star).toHaveCSS('opacity', '1');
  });
});

test.describe('окно игры', () => {
  test('не запускали: нет «Пути» и «Моментов», есть момент — появляются; без серии блока нет; «Не привязаны» нет', async ({ page }) => {
    await gamesAs(page, (list) => list.map((g) => ({ ...fresh(g), notes: '', series: '' })));
    await openLibrary(page);
    await page.locator('.library > .game-card').first().locator('.card-title').click();
    const tabs = page.locator('.modal-tabs .modal-tab');
    // «Перевод», «Файлы» и «Сведения» вкладками не стоят: перевод — из «Изменить», сведения и файлы — конец «Обзора»
    await expect(tabs).toHaveText(['Обзор', 'Подсказки']);
    await openMine(page);
    await expect(page.locator('.game-notes-add')).toBeVisible();
    await expect(page.locator('.game-series')).toHaveCount(0);
    await expect(page.locator('.src-off')).toHaveCount(0);
    await shot(page, 'game-unstarted-desktop');
    await page.keyboard.press('Escape');
    await page.route(/\/api\/marks\/[^/]+$/, (route) => route.fulfill({ json: [{ id: 'm1', kind: 'own', label: 'x', at: Date.now() }] }));
    await page.locator('.library > .game-card').first().locator('.card-title').click();
    await expect(page.locator('#tab-shots')).toBeVisible();
    await expect(page.locator('#tab-path')).toBeVisible();
  });
  test('игру запускали: вкладки все', async ({ page }) => {
    await gamesAs(page, (list) => list.map((g) => ({ ...fresh(g), lastPlayed: Date.now() - 1000 })));
    await openLibrary(page);
    await page.locator('.library > .game-card').first().locator('.card-title').click();
    // Вкладки игры: «Выборы» — часть «Пути», «Сведения» — конец «Обзора»; «Моя игра» — в конце строки оценки и статуса, раскрывается на месте
    await expect(page.locator('.modal-tabs .modal-tab')).toHaveText(['Обзор', 'Путь', 'Моменты', 'Подсказки']);
    await expect(page.locator('.mine-quick .mine-fold')).toBeVisible();
    await expect(page.locator('.modal-mine')).toBeHidden();
    await page.locator('.mine-quick .mine-fold').click();
    await expect(page.locator('.modal-mine')).toBeVisible();
  });
});

test.describe('меню', () => {
  const status = (page, json) => page.route(/\/api\/pictures\/status/, (route) => route.fulfill({ json: { state: 'off', ...json } }));
  const items = async (page) => {
    await page.locator('.header-menu-btn').click();
    await page.waitForTimeout(150);
    // Подпись пункта — первое слово в .header-menu-text; серая строка под ним — отдельная
    return page.locator('.header-menu-item:visible .header-menu-text').evaluateAll((els) => els.map((el) => el.firstChild.textContent));
  };
  test('нет разбора и избранного: картинок и «Галереи» в меню нет, подбора тоже (он на Главной); черты на компьютере нет', async ({ page }) => {
    await noHot(page);
    await status(page, { analysis: { on: false }, tagged: false, faved: false });
    await gamesAs(page, (list) => list.map(fresh));
    await openLibrary(page);
    const list = await items(page);
    expect(list).toEqual(expect.arrayContaining(['Статистика', 'Вместе', 'Настройки']));
    // «Галерея» — вкладка шапки (nav.spec.js), в меню её нет. «Во что поиграть?» — кубик у «Что дальше» на Главной: у вещи одно место
    for (const name of ['Галерея', 'Избранное', 'Лента картинок', 'Поиск по картинкам', 'Сцены', 'Во что поиграть?']) expect(list).not.toContain(name);
    // Первая часть меню — «Добавить игру», она только на узком экране: на компьютере пункты одним списком
    await expect(page.locator('.header-menu-sep:visible')).toHaveCount(0);
    await shot(page, 'menu-short');
  });
  test('разбор включён и есть избранное: картин в меню нет', async ({ page }) => {
    await noHot(page);
    await status(page, { analysis: { on: true }, tagged: false, faved: true });
    await gamesAs(page, (list) => list.map((g) => ({ ...fresh(g), status: 'done', lastPlayed: 1 })));
    await openLibrary(page);
    const list = await items(page);
    for (const name of ['Галерея', 'Избранное', 'Лента картинок', 'Поиск по картинкам', 'Сцены']) expect(list).not.toContain(name);
    await shot(page, 'menu-full');
  });
  // Без разбора лента и поиск пусты: вкладка «Галерея» в первый раз открывается на том, что есть, дальше — где закончили. Статус
  // спрашивается при входе, поэтому первое сердечко видно сразу; «где закончили» держится, пока страница не обновлена
  test('без разбора первый вход в «Галерею» — на «Сценах», после первого сердечка и обновления страницы — на «Избранном»; потом где закончили', async ({ page }) => {
    let faved = false;
    await page.route(/\/api\/pictures\/status/, (route) => route.fulfill({ json: { state: 'off', analysis: { on: false }, tagged: false, faved } }));
    await openLibrary(page);
    const selected = page.locator('.lib-tabs:visible [role="tab"][aria-selected="true"]');
    await page.locator('.nav-tab', { hasText: 'Галерея' }).click();
    await expect(selected).toHaveText('Сцены');
    // Поле шапки на «Сценах» в фокусе: первый Esc снимает фокус, второй закрывает
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery')).toHaveCount(0);
    faved = true;
    // Тот же сеанс: помнится «Сцены», где закончили
    await page.locator('.nav-tab', { hasText: 'Галерея' }).click();
    await expect(selected).toHaveText('Сцены');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.reload();
    await expect(page.locator('.nav-tab', { hasText: 'Галерея' })).toBeVisible();
    await page.locator('.nav-tab', { hasText: 'Галерея' }).click();
    await expect(selected).toHaveText('Избранное');
  });
});

test.describe('настройки', () => {
  const settings = (page, extra) => page.route(/\/api\/settings$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), ...extra } });
  });
  const open = async (page, tab) => {
    await page.locator('.header-menu-btn').click();
    await page.locator('.header-menu-item', { hasText: 'Настройки' }).click();
    if (tab) await openSettingsTab(page, tab);
  };
  const off = { telegram: { set: false }, myjd: { set: false } };
  test('две части, «Моё» и «Сервер»; необязательное появляется по делу', async ({ page }) => {
    await noHot(page);
    await page.route(/\/api\/pictures\/hidden$/, (route) => route.fulfill({ json: { tags: [] } }));
    await settings(page, off);
    await openLibrary(page);
    await open(page);
    await expect(page.locator('.set-cat-name')).toHaveText(['Моё', 'Сервер']);
    await expect(page.locator('[data-section="hidden-tags"]')).toHaveCount(0);
    await shot(page, 'settings-general');
    await openSettingsTab(page, 'Уведомления');
    await expect(page.locator('[data-option="disk_warn_gb"]')).toHaveCount(0);
    await openSettingsTab(page, 'Загрузки');
    await expect(page.locator('[data-section="jd-bookmark"]')).toHaveCount(0);
    await openSettingsTab(page, 'Источники');
    await expect(page.locator('.svc-item-name')).toHaveText(['ScraperAPI', 'VNDB', 'Steam']);
    await shot(page, 'settings-sources');
  });
});

test.describe('отложенные', () => {
  test('своя закладка вместо звезды, подборка на полке — свой значок', async ({ page }) => {
    await openHome(page);
    await page.locator('.nav-tab', { hasText: 'Найти' }).click();
    const tab = page.locator('.catalog-wish-tab');
    await expect(tab).toContainText('Отложенные');
    await tab.click();
    await expect(page.locator('.catalog-content .state-empty')).toContainText('закладкой');
    await shot(page, 'find-saved');
  });
  test('на карточке сайта закладка, а не звезда; вкладка своей подборки — словом, как остальные', async ({ page }) => {
    await feed(page);
    await gamesAs(page, (list) => list.map((g, i) => ({ ...g, lists: i < 3 ? ['Вечер'] : [] })));
    await openHome(page);
    await shot(page, 'home-list-tab');
    // Вкладки «Что дальше» — словами, без значков (как вкладки окна игры)
    const tab = page.locator('.shelf-tab', { hasText: 'Вечер' });
    await expect(tab).toHaveText('Вечер');
    await expect(page.locator('.shelf-tab svg')).toHaveCount(0);
    await page.locator('.nav-tab', { hasText: 'Найти' }).click();
    await page.locator('.catalog-sources .chip', { hasText: 'itch.io' }).click();
    await page.locator('.catalog-card-box, .catalog-row-box').first().hover();
    await expect(page.locator('.catalog-wish svg path').first()).toHaveAttribute('d', /M6\.5 4h11/);
    await shot(page, 'find-bookmark');
  });
});
