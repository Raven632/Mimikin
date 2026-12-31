import { test as base, expect } from '@playwright/test';

// Учётная запись, которую тест first-run заводит на странице первого запуска
export const USER = { username: 'demo', password: 'demo-pass-123' };

// Каждый тест входит заново: выход и смена пароля в других тестах закрывают прежние сессии.
// Удачный вход ограничитель попыток не считает (api/src/routes/auth.js)
export const test = base.extend({
  page: async ({ page, context }, use) => {
    const res = await context.request.post('/api/login', { data: USER });
    expect(res.ok(), `вход ${USER.username}: ${res.status()}`).toBeTruthy();
    // Сервер тестов без сети (OFFLINE): вкладка «Найти» честно сказала бы, что есть только «Отложенные». Выдача itch.io в тестах
    // подставляется, поэтому по умолчанию считаем, что сеть есть; тест про её отсутствие подставляет свой ответ
    await page.route(/\/api\/recommend\/modes/, (route) => route.fulfill({ json: ONLINE_MODES }));
    // «Сейчас на компьютере» (HandoffBar): тест, кончившийся с открытой игрой, оставляет на сервере свою вкладку на 3 минуты —
    // следующему тесту она встала бы строкой над главной. По умолчанию других вкладок нет; тест «продолжить на телефоне» — свой ответ
    await page.route(/\/api\/handoff\/now\?/, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { game: null } }) : route.fallback()));
    // Подсказки первого раза (Coach.jsx, телефон) по умолчанию уже «усвоены»: записка поверх экрана перехватывала бы нажатия
    // в чужих тестах. Тест про сами записки стирает отметку своим addInitScript (feel.phone.spec.js)
    await context.addInitScript(() => { try { localStorage.setItem('mimikin_coach_seen', '["words","continue","shuffle","scenes_all","nospoil","hide_touch"]'); } catch { /* без хранилища */ } });
    // «Без спойлеров» у нового человека включён сам (foundScenes.js); чужие тесты рассчитаны на выключенный — выбор «0» ставим один раз
    // за вкладку (сессию), чтобы он не затирал выбор, сделанный в самом тесте. Тест про «нового человека» стирает ключ своим addInitScript
    await context.addInitScript(() => { try { if (!sessionStorage.getItem('nospoil-0')) { sessionStorage.setItem('nospoil-0', '1'); localStorage.setItem('rpg_scenes_nospoil', '0'); } } catch { /* без хранилища */ } });
    // Картинки галереи по умолчанию готовит сервер (galleryView.js, readGalleryWork): тесты галереи подменяют его /image и /thumb, а режим
    // «это устройство» берёт файлы игры (/raw) и рецепты склеек. Его проверяет gallery-device.spec.js — он ставит выбор сам, и этот
    // скрипт выбор не перетирает (порядок скриптов страницы и окружения у Playwright не задан)
    await context.addInitScript(() => { try { if (!localStorage.getItem('rpg_gallery_work')) localStorage.setItem('rpg_gallery_work', 'server'); } catch { /* без хранилища */ } });
    await use(page);
    // Тест кончился, а подмена ответа (route.fetch) ещё идёт — её обрыв не ошибка теста
    await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
  },
});

export { expect };

// Ответ /api/recommend/modes, когда сеть есть, а вкус известен (services/recommend.js)
export const ONLINE_MODES = {
  offline: false, taste: { stage: 'known', games: 16 }, modes: ['sites', 'list'],
};

// Обложки на экране загружены (или упали). Первые обложки после запуска сервера делает ffmpeg по три за раз, и они
// занимают все 6 соединений браузера: выход (auth.spec) ждал дольше 7 с, а снимок выходил раньше обложек.
// Ленивые картинки ниже экрана не грузятся вовсе — их не ждём
export async function imagesLoaded(page, timeout = 10000) {
  await page.waitForFunction(() => [...document.images].every((img) => {
    const r = img.getBoundingClientRect();
    const onScreen = r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    return !onScreen || img.complete;
  }), null, { timeout }).catch(() => {});
}

// Размыта ли картинка под H, «размывать» или «Без спойлеров»: CSS filter или испечённая копия (blurBake.js: filter снят, фоном —
// маленькая размытая data:-картинка, сама картинка сдвинута из рамки). → 'blur(…)…', 'baked' или 'none'
export const blurOf = (loc) => loc.evaluate((el) => {
  const cs = getComputedStyle(el);
  if (/blur/.test(cs.filter)) return cs.filter;
  return el.matches('img[data-blur]') && /^url\("data:image\/png/.test(cs.backgroundImage) ? 'baked' : 'none';
});
// Ждать, пока картинка размыта (любым способом)
export const expectBlurred = (loc) => expect.poll(() => blurOf(loc)).not.toBe('none');
// Листы снизу въезжают анимацией sheet-in, списки — pop-in (motion.css). При «Меньше движения» она длится 1 мс, но пока браузер не
// нарисовал кадр, элемент стоит в её начале: лист — ниже экрана на свою высоту (translateY(100%)), список — на 2% меньше (scale(.98)).
// Мерить — когда кончились анимации самого элемента, его предков (их сдвиг двигает и его) и детей. Бесконечные и на паузе не кончатся
export const settled = (loc) => loc.evaluate((el) => {
  const anims = el.getAnimations({ subtree: true });
  for (let p = el.parentElement; p; p = p.parentElement) anims.push(...p.getAnimations());
  return Promise.all(anims.filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => null)));
});
// Нажатая кнопка утоплена на 2–3 px, пока держится :active (press.css). После касания Chromium держит его ещё до 150 мс, если палец
// «задержался» (на занятой машине CI так бывает), — мерить кнопки после нажатия, когда :active сошёл с них
export const released = (loc) => expect.poll(() => loc.evaluate((el) => el.matches(':active') || !!el.querySelector(':active'))).toBe(false);

// Главная: «Продолжить» и полки
export async function openHome(page) {
  await page.goto('/');
  await expect(page.locator('.shelf-card').first()).toBeVisible();
}

// На сцене «Продолжить» — эта игра (наиграна и запущена последней), что бы ни запускали другие тесты. Нужно там, где игра открыта на
// другом устройстве: та же, что на сцене, — «Сейчас на компьютере» внутри сцены, другая — полоса под ней. patch — ещё поля игр (id → поля)
export const onStage = (page, id, patch = {}) => {
  // Одно на все ответы: новое время запуска само заставило бы страницу перечитать, откуда продолжать
  const lastPlayed = Date.now() + 60e3;
  return page.route(/\/api\/games(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    const games = await res.json();
    await route.fulfill({ response: res, json: games.map((g) => ({ ...g, ...(g.id === id ? { playtime: 7200, status: '', lastPlayed } : {}), ...patch[g.id] })) });
  });
};

// Вкладка «Библиотека»: все игры сеткой, поиск и фильтры
export async function openLibrary(page) {
  await openHome(page);
  await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
  await expect(page.locator('.library > .game-card').first()).toBeVisible();
  await imagesLoaded(page);
}

// «Вид» открывается кнопкой-значком (окошко на компьютере, лист на телефоне); тест доводит до нужного
export async function openViewRow(page) {
  const btn = page.locator('.look-btn[aria-expanded]');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  await expect(page.locator('.look-row')).toBeVisible();
}
// «Выбрать игры» — строка в меню «Вид»; режим выбора включён, меню ушло
export async function enterSelect(page) {
  await openViewRow(page);
  await page.getByRole('button', { name: 'Выбрать игры', exact: true }).click();
  await expect(page.locator('.look-row')).toHaveCount(0);
}
export async function openFilters(page) {
  // «Фильтры» библиотеки: значок в ряду над играми (.lib-actions) на любой ширине.
  // Как в «Найти»: на компьютере окошко под кнопкой (.find-fpop), на телефоне шторка снизу (.find-fsheet)
  const btn = page.locator('.controls-zone .filters-toggle, .lib-actions .filters-toggle').first();
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const pop = page.locator('.find-fpop, .find-fsheet');
  await expect(pop).toBeVisible();
  // Тесты сразу меряют окошко и тянут шторку за ручку — после того, как она въехала
  await settled(pop);
}
// Закрыть «Фильтры» библиотеки: шторка телефона применяет выбранное кнопкой «Показать», окошко компьютера уже применило — закрываем Escape
export async function closeFilters(page) {
  const sheet = page.locator('.find-fsheet');
  if (await sheet.count()) await sheet.locator('.find-fshow').click();
  else await page.keyboard.press('Escape');
  await expect(page.locator('.find-fpop, .find-fsheet')).toHaveCount(0);
}
// Жанр библиотеки в окошке «Фильтры»: ищем по названию (разделы закрыты), нажимаем строку; name — как на строке
export async function pickLibGenre(page, name) {
  await openFilters(page);
  await page.locator('.lib-genre .search-box input').fill(name);
  await page.locator('.lib-genre .tag-row-main').filter({ hasText: new RegExp(`^${name}`) }).first().click();
  await closeFilters(page);
}
// Чип группы в окошке «Фильтры» библиотеки («Язык», «Подборки»): по тексту в начале
export async function pickLibChip(page, name) {
  await openFilters(page);
  await page.locator('.find-fpop .find-fchips .chip, .find-fsheet .find-fchips .chip').filter({ hasText: name }).first().click();
  await closeFilters(page);
}

// «Найти → itch.io»: списки фильтров лежат под кнопкой «Фильтры» на любой ширине. Открыто — не нажимаем: состояние помнится
export async function openSiteFilters(scope) {
  const btn = scope.locator('.catalog-filters .filters-toggle');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  await expect(scope.locator('.catalog-filter-list.open')).toBeVisible();
}

// Окно игры по названию на карточке «Вся библиотека»
export async function openGame(page, title) {
  // По названию, а не в середину карточки: там, смотря по её высоте, может оказаться круглая «Играть»
  await page.locator('.library > .game-card').filter({ hasText: title }).first().locator('.card-title').click();
  await expect(page.locator('.modal-content')).toBeVisible();
  await expect(page.locator('#modal-title')).toHaveText(title);
}

// Вкладка окна игры («Обзор», «Кто есть кто», «Путь», «Моменты», «Подсказки», «Перевод»). Вкладок не больше пяти:
// «Сведения» — конец «Обзора» (раздел .modal-facts-sec), «Выборы» — отбор «Выборы» во вкладке «Путь» (карта выборов)
export async function openTab(page, label) {
  if (label === 'Сведения') {
    await openTab(page, 'Обзор');
    await page.locator('.modal-content .modal-facts-sec').scrollIntoViewIfNeeded();
    return;
  }
  if (label === 'Выборы') {
    await openTab(page, 'Путь');
    await page.locator('.modal-content .path-chips .chip', { hasText: 'Выборы' }).click();
    await expect(page.locator('.modal-content .br-wrap')).toBeVisible();
    return;
  }
  // «Перевод» — не вкладка в ряду: «Изменить» → «Перевод игры…» открывает временную вкладку в конце ряда
  if (label === 'Перевод' && !(await page.locator('.modal-content .modal-tab', { hasText: label }).count())) {
    await editTool(page, 'translate');
  } else await page.locator('.modal-content .modal-tab', { hasText: label }).click();
  await expect(page.locator('.modal-content .modal-tab.active')).toContainText(label);
}

// Действие с игрой целиком из окна «Изменить» (раздел «Действия с игрой», GameEdit): 'update', 'patch', 'old', 'identify', 'translate',
// 'series', 'shelf', 'old-delete'. Раньше — пункты меню «⋯». Правка закрывается, действие выполняется
export async function editTool(page, key) {
  await page.locator('.modal-content .modal-actions .act-edit').click();
  await page.locator(`.modal-content .edit-tools [data-tool="${key}"]`).click();
}

// Меню «⋯» окна игры на странице «Вместе…» (играть вместе, позвать, посоветовать, скрыть игру). Пункт один (в библиотеке никого
// больше нет) — он прямо в меню, своей страницы нет
export async function morePeople(page) {
  await page.locator('.modal-content .modal-more-btn').click();
  const people = page.locator('.modal-more-list .act-people');
  if (await people.count()) await people.click();
}

// Оценка и статус видны сразу (строка .mine-quick); «Моя игра» в её конце раскрывает остальное своё: сколько наиграно, подборки, заметку
export async function openMine(page) {
  const fold = page.locator('.modal-content .mine-quick .mine-fold');
  if ((await fold.getAttribute('aria-expanded')) !== 'true') await fold.click();
  await expect(page.locator('.modal-content #modal-mine')).toBeVisible();
}

// Пункт меню «⋯»
export async function menu(page, item) {
  // «Галерея» — вкладка шапки, а не пункт меню: тот же вход, одно нажатие вместо двух
  if (item === 'Галерея') {
    await page.locator('.nav-tab', { hasText: 'Галерея' }).click();
    // Первый вход ждёт ответ сервера (до 0,3 с, startGallery в App.jsx): до того поле в шапке — ещё Библиотеки, и набранное ушло бы в него
    await expect(page.locator('.nav-tab.active')).toContainText('Галерея');
    return;
  }
  await page.locator('.header-menu-btn').click();
  await page.locator('.header-menu-item', { hasText: item }).click();
}

// Окно «Вместе» (TogetherHub): пункт меню человека. Там «Сейчас здесь» с «Позвать», вход по коду, «Открыть на телефоне» (владелец,
// компьютер) и ссылка на «Для других». Возвращает локатор окна
export async function openTogether(page) {
  await menu(page, 'Вместе');
  const hub = page.locator('[data-together-hub]');
  await expect(hub).toBeVisible();
  return hub;
}

// Окно «Галерея» (пункт меню один) сразу на вкладке tab: «Лента», «Избранное», «Сцены» или «Поиск». Полоса вкладок есть у
// каждой открытой вкладки-окна, видна одна
export async function galleryTab(page, tab) {
  await menu(page, 'Галерея');
  await page.locator('.lib-tabs:visible [role="tab"]', { hasText: tab }).click();
  await expect(page.locator('.lib-tabs:visible [role="tab"][aria-selected="true"]')).toHaveText(tab);
}

// «Сегодня» для снимков экрана: демо-библиотека с VISUAL=1 считает даты игр от него (run.sh), браузер —
// тоже. Иначе «добавлена 1 октября» назавтра становится «2 октября», и эталон не сходится
// Раздел окна «Настройки» на компьютере. Обе части оглавления («Моё», «Сервер») раскрыты всегда, а шесть бывших
// разделов — части других: name такого раздела открывает раздел-хозяин и листает к заголовку части, как сделал бы человек (сама
// прокрутка к части по ссылке — tasks.spec «Открыть в Журнале»). «Загрузки» и «Задачи» — прежние названия «Связи» и «Состояния»,
// их содержимое — начало раздела
export const SETTINGS_PARTS = {
  'Корзина': 'Копии', 'Уведомления': 'Связь', 'Играть вместе': 'Связь', 'Журнал': 'Состояние', 'О программе': 'Состояние',
  'Загрузки': 'Связь', 'Задачи': 'Состояние',
};
export async function openSettingsTab(page, name) {
  const host = SETTINGS_PARTS[name] || name;
  await page.locator('.settings-tab', { hasText: host }).click();
  await expect(page.locator('.settings-tab.active')).toContainText(host);
  if (host !== name && !['Загрузки', 'Задачи'].includes(name)) await page.locator('.settings-panel .set-part', { hasText: name }).scrollIntoViewIfNeeded();
}

// Поле поиска страницы — в шапке (.header-search). Ниже 1100 оно закрыто, пока не нажата лупа .header-find-btn: нажимаем её, если поля не видно.
// Возвращает локатор поля
export async function pageSearch(page) {
  const input = page.locator('.header-search input');
  if (!(await input.first().isVisible())) {
    const find = page.locator('.header-find-btn');
    if (await find.isVisible()) await find.click();
  }
  return input;
}

export const DEMO_NOW =new Date('2026-10-03T12:00:00Z');

// Главную не питает ничто из сети, и ряд внизу главной от прогона к прогону не меняется.
// Функция осталась, чтобы спецификации звали её, как и раньше, и не знали об этом
export async function noHot() {}

// Вкладка «Найти», выдача itch.io
export async function openSites(page) {
  await page.locator('.nav-tab', { hasText: 'Найти' }).click();
  await page.locator('.catalog-sources .chip', { hasText: 'itch.io' }).click();
}

// MyJDownloader подключён: иначе «Добавить игру» → «По ссылке» вместо поля просит сначала его подключить. Остальные настройки — настоящие
export async function jdConnected(page) {
  await page.route(/\/api\/settings$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    return route.fulfill({ response: res, json: { ...await res.json(), myjd: { set: true } } });
  });
}

// Игры из API — проверить, что изменение дошло до сервера, а не только до экрана
export async function apiGames(page) {
  const res = await page.request.get('/api/games');
  expect(res.ok()).toBeTruthy();
  return res.json();
}

// Всё, что лежит в корзине или на полке, возвращаем в библиотеку. Тесты корзины, полки и копий убирают игру и
// возвращают её в конце; упавший посреди теста оставлял её там, и повтор (и «Корзина пуста» дальше) падал.
// Вызываем в начале таких тестов, чтобы они шли с чистого места
export async function emptyTrash(page) {
  const res = await page.request.get('/api/games/trash');
  expect(res.ok()).toBeTruthy();
  for (const item of (await res.json()).items || []) {
    if (item.vanished) continue;
    await page.request.post(`/api/games/trash/${encodeURIComponent(item.key)}/restore`);
  }
}
