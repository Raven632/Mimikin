import { test, expect, openLibrary, openGame, openTab, menu, openSettingsTab, expectBlurred } from '../fixtures.js';
import { mockScene } from '../scene.js';

// «Кто есть кто»: правила вида (frontend/src/peopleView.js, PeoplePanel.jsx) — замок как в галерее (игра не начата — всё открыто),
// полоса лиц по группам с поиском-лупой и свёрнутыми ролями, карточка выбранного и ряд сцен, «Дальше» по увиденному, описания сами
// (auto=1 один раз), «Соединить с…» и пол владельца, настройки. «Её страница» и раскрытие невстреченного — whoiswho-page.spec.js. Ответы сервера подставляем: групп, «главного» и сцен человека демо-сервер не знает
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const bare = { role: '', manner: '', face: null, pic: null, scenes: 0, found: 0, met: true, party: false, profile: '', start: [], full: [], refs: [], edited: [], gender: 'f', nameFrom: '' };
const key = (i) => `events/0000${i}/S${i}`;
const strip = (ids, f) => ids.map((i) => ({ k: `${key(i)}\n0`, c: `s${i}.png`, f: f(i) }));
const PEOPLE = [
  { ...bare, id: 'a1', name: 'Ивена', src: 'Ivena', lead: 1, group: 'main', scenes: 6, found: 2, cg: 40, cgFound: 12, cast: ['Ivena'], strip: strip([0, 1, 2, 3, 4, 5], (i) => i < 2),
    aka: [{ name: 'Мысли Ивены', src: 'Ivena thoughts', how: 'thought' }, { name: 'Падшая Ивена', src: 'Fallen Ivena', how: 'form' }, { name: 'Ивена-тень', src: 'Ivena Shade', how: 'form', s: 1 }] },
  { ...bare, id: 'a2', name: 'Бертрам', src: 'Bertram', gender: 'm', group: 'main', scenes: 3, found: 1, cast: ['Bertram'], strip: strip([0, 2, 4], (i) => i < 1) },
  { ...bare, id: 'a3', name: 'Лиза', src: 'Lise', group: 'scenes', scenes: 2, found: 0, cast: ['Lise'], strip: strip([1, 3], () => false), role: 'служанка' },
  { ...bare, id: 'a4', name: 'Стражник', src: 'Guard', gender: 'm', group: 'scenes', nameless: true, scenes: 1, found: 0, strip: strip([5], () => false) },
  { ...bare, id: 'a5', name: 'Горожанин', src: 'Townsman', gender: 'm', group: 'minor', nameless: true },
  { ...bare, id: 'a6', name: 'Том', src: 'Tom', gender: 'm', group: 'minor', met: false, cast: ['Tom'], scenes: 1, found: 0, strip: strip([4], () => false) },
];

async function mockPeople(page, { people = PEOPLE, started, scenes = null, auto = null, estimate = null } = {}) {
  const state = { gets: [], puts: [], posts: [], scenes: [], mains: [], auto: auto && { ...auto } };
  await page.route(/\/api\/people\/Starfall_Inn\/face\?/, (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
  await page.route(/\/api\/people\/Starfall_Inn\/[as][0-9a-f]+\/scenes(\?.*)?$/, (route) => {
    const pid = route.request().url().match(/Starfall_Inn\/([^/]+)\/scenes/)[1];
    state.scenes.push(pid);
    const body = scenes && scenes(pid);
    return body ? route.fulfill({ json: body }) : route.fulfill({ status: 404, json: { error: 'Нет такого человека' } });
  });
  await page.route(/\/api\/people\/Starfall_Inn\/[as][0-9a-f]+\/main$/, (route) => {
    state.mains.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });
  await page.route(/\/api\/people\/Starfall_Inn\/[as][0-9a-f]+$/, (route) => {
    state.puts.push([route.request().url().split('/').pop(), route.request().postDataJSON()]);
    return route.fulfill({ json: {} });
  });
  await page.route(/\/api\/people\/Starfall_Inn(\?.*)?$/, (route) => {
    const req = route.request();
    if (req.method() !== 'GET') { state.posts.push(req.postDataJSON()); return route.fulfill({ json: { state: 'running', done: 0, total: 1 } }); }
    state.gets.push(new URL(req.url()));
    // Описание идёт, только когда его попросили (auto=1) — как на сервере
    if (new URL(req.url()).searchParams.get('auto') === '1') state.autoAsked = true;
    const live = state.auto && state.autoAsked && state.auto.left-- > 0;
    return route.fulfill({ json: { people, places: [], links: [], ...(started === undefined ? {} : { started }), state: live ? 'running' : 'idle', done: 0, total: live ? 3 : 0,
      ...(live ? { auto: true } : {}), engine: estimate ? 'llm' : null, made: null, stale: false, ...(estimate ? { estimate } : {}) } });
  });
  return state;
}
const openWho = async (page) => {
  await openLibrary(page);
  await page.evaluate(() => localStorage.setItem('rpg_scenes_nospoil', '1'));
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Кто есть кто');
  return page.locator('.whois');
};

test.describe('кто есть кто: правила', () => {
  test('игра не начата здесь — всё открыто, переключатель меняет выбор этой игры; начата — кого не встретили нет, переключатель тоже меняет только эту игру', async ({ page }) => {
    await mockPeople(page, { started: false });
    const panel = await openWho(page);
    const faces = panel.locator('.wh-rail .wh-face');
    const nospoil = page.locator('.tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' });
    // Не начата: «Без спойлеров» включён общим выбором, но закрывать нечего — Том виден, строки «ещё не встретили» нет
    await expect(faces.locator('.nm')).toHaveText(['Ивена', 'Бертрам', 'Лиза', 'Том', 'без имени']);
    await expect(panel.locator('.whois-unmet')).toHaveCount(0);
    await expect(nospoil).not.toBeChecked();
    await expect(faces.filter({ hasText: 'Том' })).toHaveCount(1);
    // Включили руками для этой игры: Том ушёл, общий выбор браузера не тронут
    await nospoil.check();
    await expect(faces.filter({ hasText: 'Том' })).toHaveCount(0);
    await expect(panel.locator('.whois-unmet')).toHaveText('Ещё не встретили: 1');
    expect(await page.evaluate(() => [localStorage.getItem('rpg_scenes_nospoil_game:Starfall_Inn'), localStorage.getItem('rpg_scenes_nospoil')])).toEqual(['1', '1']);
    await nospoil.uncheck();
    await expect(faces.filter({ hasText: 'Том' })).toHaveCount(1);
    // Выключили — игра открыта только для себя («0»): общий выбор («1») по-прежнему закрывает остальные игры
    expect(await page.evaluate(() => [localStorage.getItem('rpg_scenes_nospoil_game:Starfall_Inn'), localStorage.getItem('rpg_scenes_nospoil')])).toEqual(['0', '1']);
  });

  test('игра начата — закрыто сразу, переключатель меняет только эту игру', async ({ page }) => {
    await mockPeople(page, { started: true });
    const panel = await openWho(page);
    const nospoil = page.locator('.tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' });
    await expect(nospoil).toBeChecked();
    await expect(panel.locator('.wh-rail .wh-face').filter({ hasText: 'Том' })).toHaveCount(0);
    await expect(panel.locator('.whois-unmet')).toHaveText('Ещё не встретили: 1');
    await nospoil.uncheck();
    await expect(panel.locator('.wh-rail .wh-face').filter({ hasText: 'Том' })).toHaveCount(1);
    // Общий выбор не тронут — снята защита только с этой игры
    expect(await page.evaluate(() => [localStorage.getItem('rpg_scenes_nospoil'), localStorage.getItem('rpg_scenes_nospoil_game:Starfall_Inn')])).toEqual(['1', '0']);
  });

  test('полоса лиц: группы, героиня выбрана заранее, безымянные одной записью, поиск по имени и роли', async ({ page }) => {
    await mockPeople(page, { started: false });
    const panel = await openWho(page);
    const faces = panel.locator('.wh-rail .wh-face:not(.roles)');
    await expect(panel.locator('.wh-rail-group small')).toHaveText(['Главные2', 'Со сценами1', 'Эпизодические1', 'Безымянные роли2']);
    await expect(faces.locator('.nm')).toHaveText(['Ивена', 'Бертрам', 'Лиза', 'Том']);
    // Героиня выбрана заранее: рамка в полосе, имя, кто это, счёт, «найдено» нет (игра не начата)
    await expect(faces.first()).toHaveAttribute('aria-pressed', 'true');
    const pick = panel.locator('.wh-pick');
    await expect(pick.locator('.whois-name')).toHaveText('Ивена');
    await expect(pick.locator('.wh-role')).toHaveText('главная героиня');
    // Числа справа: сцен и CG; «найдено» — только под замком
    await expect(pick.locator('.wh-side .wh-stat')).toHaveText(['6сцен', '40CG']);
    await expect(pick.locator('.whois-aka')).toHaveText('Она жеМысли Ивены, Падшая Ивена, Ивена-тень');
    await expect(pick.locator('.whois-edit-btn')).toBeVisible();
    // Мужской главный — после героинь; нажатие на лицо меняет выбранного, а сцены и «Её страница» — «Его страница»
    await faces.nth(1).click();
    await expect(pick.locator('.whois-name')).toHaveText('Бертрам');
    await expect(pick.locator('.wh-role')).toHaveCount(0);
    // Сцены одним рядом: все три влезли — плитка страницы без числа, «его страница»; отдельной кнопки страницы нет
    await expect(pick.locator('.wh-row .wh-shot')).toHaveCount(3);
    await expect(pick.locator('.wh-row .wh-more')).toHaveText('его страница');
    await expect(pick.getByRole('button', { name: 'Его страница', exact: true })).toHaveCount(0);
    // Роль без имени — одна запись «+2»; нажатие раскрывает строку, имена в ней выбираются
    const roles = panel.locator('.wh-face.roles');
    await expect(roles.locator('.nm')).toHaveText('без имени');
    await expect(roles.locator('.whois-face')).toHaveText('+2');
    await expect(panel.locator('.wh-roles')).toHaveCount(0);
    await roles.click();
    await expect(panel.locator('.wh-roles .wh-role-btn')).toHaveText(['Стражник1', 'Горожанин']);
    await panel.locator('.wh-role-btn', { hasText: 'Стражник' }).click();
    await expect(pick.locator('.whois-name')).toHaveText('Стражник');
    await roles.click();
    await expect(panel.locator('.wh-roles')).toHaveCount(0);
    // Поиск свёрнут в лупу; касание раскрывает поле с фокусом. По имени, роли и оригиналу — один плоский список, безымянные тоже; нет
    // никого — строка об этом; крестик возвращает полосу
    await expect(panel.getByRole('textbox', { name: 'Найти: имя, роль' })).toHaveCount(0);
    await panel.getByRole('button', { name: 'Найти человека' }).click();
    const find = panel.getByRole('textbox', { name: 'Найти: имя, роль' });
    await expect(find).toBeFocused();
    await find.fill('служан');
    await expect(panel.locator('.wh-rail .wh-face .nm')).toHaveText(['Лиза']);
    await expect(panel.locator('.wh-rail-group small')).toHaveCount(0);
    await expect(pick.locator('.whois-name')).toHaveText('Лиза');
    await find.fill('guard');
    await expect(panel.locator('.wh-rail .wh-face .nm')).toHaveText(['Стражник']);
    await find.fill('ZZZ');
    await expect(panel.locator('.wh-rail .wh-face')).toHaveCount(0);
    await expect(panel.getByText('По такому запросу никого нет')).toBeVisible();
    await panel.getByRole('button', { name: 'Очистить поиск' }).click();
    await expect(panel.locator('.wh-rail-group small')).toHaveCount(4);
    // Пустое поле без фокуса снова сворачивается в лупу
    await panel.locator('.wh-pick .whois-name').click();
    await expect(panel.getByRole('button', { name: 'Найти человека' })).toBeVisible();
  });

  test('один-два человека: лупы над лицами нет, искать некого; с третьего — есть', async ({ page }) => {
    const people = [PEOPLE[0]];
    await mockPeople(page, { people });
    const panel = await openWho(page);
    await expect(panel.locator('.wh-rail .wh-face')).toHaveCount(1);
    await expect(panel.locator('.whois-bar')).toHaveCount(0);
    people.push(PEOPLE[1], PEOPLE[2]);
    await page.keyboard.press('Escape');
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Кто есть кто');
    await expect(panel.locator('.wh-rail .wh-face')).toHaveCount(3);
    await expect(panel.getByRole('button', { name: 'Найти человека' })).toBeVisible();
  });

  test('«Её страница», пока нет сцен с сервера: лента из списка; под замком — «найдено» и CG найденных; без найденных — без кадра, так и сказано', async ({ page }) => {
    await mockPeople(page, { started: true });
    const panel = await openWho(page);
    await panel.locator('.wh-pick .wh-more').click();
    const dialog = page.getByRole('dialog', { name: 'Ивена: страница' });
    await expect(dialog.locator('.wh-key img')).toHaveAttribute('src', '/api/gallery/Starfall_Inn/image?f=s0.png');
    // Под замком: сцен, найдено и CG только найденных (cgFound) — число всех кадров подсказало бы, сколько впереди
    await expect(dialog.locator('.wh-stat')).toHaveText(['6сцен', '2найдено', '12CG найдено']);
    await expect(dialog.locator('.wh-with')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Закрыть' }).click();
    // Лиза: найденных нет — во вкладке так и сказано, а плитка страницы остаётся; на странице главного кадра нет
    await panel.locator('.wh-rail .wh-face', { hasText: 'Лиза' }).click();
    await expect(panel.locator('.wh-pick .wh-empty')).toHaveText('Сцен с ней пока не нашли');
    await expect(panel.locator('.wh-pick .wh-more')).toHaveText('ещё2её страница');
    await panel.locator('.wh-pick .wh-more').click();
    const rose = page.getByRole('dialog', { name: 'Лиза: страница' });
    // Переключателя на странице нет — не советуем его выключить, а говорим как есть
    await expect(rose.locator('.wh-key')).toHaveCount(0);
    await expect(rose.locator('.wh-empty')).toHaveText('Сцен с ней пока не нашли');
    await expect(rose.getByRole('button', { name: 'Смотреть подряд' })).toHaveCount(0);
  });

  test('«Дальше по сюжету» у человека без сцен — во вкладке, по увиденному, остальное «Ещё N строк откроются»; без замка — всё; «она же» под замком — без неувиденных форм', async ({ page }) => {
    // Без сцен страницы нет — всё о нём здесь (со сценами «Дальше» — на её странице, whoiswho-page.spec.js)
    const people = PEOPLE.map((p) => (p.id === 'a3' ? { ...p, scenes: 0, found: 0, strip: [], start: [{ t: 'Лиза служит в таверне.', r: [] }],
      full: [{ t: 'Потом она узнала правду.', r: [], s: 1 }, { t: 'В конце она предаёт героя.', r: [] }, { t: 'И уходит.', r: [] }] } : p));
    await mockPeople(page, { people, started: true });
    const panel = await openWho(page);
    await panel.locator('.wh-rail .wh-face', { hasText: 'Лиза' }).click();
    const details = panel.locator('.whois-details');
    await details.getByRole('button', { name: 'Дальше по сюжету' }).click();
    await expect(panel.locator('.wh-pick .whois-text')).toHaveCount(2);
    await expect(details).toContainText('Потом она узнала правду.');
    await expect(details).not.toContainText('предаёт героя');
    await expect(details.getByText('Ещё 2 строки откроются по ходу игры')).toBeVisible();
    await page.locator('.tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' }).uncheck();
    await expect(details).toContainText('В конце она предаёт героя.');
    await expect(details).toContainText('И уходит.');
    await expect(details.getByText(/откроются по ходу игры/)).toHaveCount(0);
    // «Она же» у Ивены: под замком форма без увиденного места скрыта
    await page.locator('.tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' }).check();
    await panel.locator('.wh-rail .wh-face', { hasText: 'Ивена' }).click();
    await expect(panel.locator('.whois-aka')).toHaveText('Она жеМысли Ивены, Ивена-тень');
    await page.locator('.tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' }).uncheck();
    await expect(panel.locator('.whois-aka')).toHaveText('Она жеМысли Ивены, Падшая Ивена, Ивена-тень');
  });

  test('описания сами: auto=1 уходит при первом открытии вкладки, а не окна игры, и один раз; пока идёт — строка для всех и опрос без auto, кончилось — строка ушла', async ({ page }) => {
    test.setTimeout(60_000);
    const state = await mockPeople(page, { started: false, auto: { left: 2 } });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    // Окно игры спросило людей (видна ли вкладка), но описания не просило: вкладку ещё не открывали
    await expect(page.locator('.modal-content .modal-tab', { hasText: 'Кто есть кто' })).toBeVisible();
    await page.waitForTimeout(800);
    expect(state.gets.length).toBeGreaterThan(0);
    expect(state.gets.map((u) => u.searchParams.get('auto'))).not.toContain('1');
    await openTab(page, 'Кто есть кто');
    const panel = page.locator('.whois');
    await expect(panel.locator('.whois-auto')).toHaveText('Пишу короткие описания людей…');
    await expect(panel.locator('.whois-auto')).toHaveCount(0, { timeout: 15_000 });
    const asked = state.gets.map((u) => u.searchParams.get('auto'));
    expect(asked.length).toBeGreaterThanOrEqual(3);
    expect(asked.filter((x) => x === '1')).toEqual(['1']);
    expect(asked.indexOf('1')).toBeGreaterThan(0);
  });

  test('«Без спойлеров» показывает то, что делает: общий выбор выключен, игра не начата — включили для этой игры, и невстреченных нет; галерея прячет те же сцены', async ({ page }) => {
    await mockPeople(page, { started: false });
    await mockScene(page, { albums: [0, 1, 2, 3, 4, 5].map((i) => ({ key: key(i), album: { ev: `m3e${i}p0`, files: [`s${i}.png`], cover: `s${i}.png` } })), scene: () => ({ files: ['s0.png'], steps: [{ k: 'pic', i: 0 }] }) });
    await page.route(/\/api\/journal\/Starfall_Inn(?:\?seen=1)?$/, (route) => route.fulfill({ json: [] }));
    await openLibrary(page);
    await page.evaluate(() => localStorage.setItem('rpg_scenes_nospoil', '0'));
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Кто есть кто');
    const panel = page.locator('.whois');
    const nospoil = page.locator('.tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' });
    await expect(nospoil).not.toBeChecked();
    await expect(panel.locator('.wh-rail .wh-face').filter({ hasText: 'Том' })).toHaveCount(1);
    // Включили для этой игры при выключенном общем выборе: «вкл» — и правда спрятано
    await nospoil.check();
    await expect(nospoil).toBeChecked();
    await expect(panel.locator('.wh-rail .wh-face').filter({ hasText: 'Том' })).toHaveCount(0);
    await expect(panel.locator('.whois-unmet')).toHaveText('Ещё не встретили: 1');
    expect(await page.evaluate(() => [localStorage.getItem('rpg_scenes_nospoil_game:Starfall_Inn'), localStorage.getItem('rpg_scenes_nospoil')])).toEqual(['1', '0']);
    // Галерея: тот же замок — ненайденные сцены закрыты, переключатель «вкл». Во вкладке под замком в ряду только найденные; закрытая
    // плитка — на её странице, и без события (лента списка) она ведёт в галерею
    await expect(panel.locator('.wh-pick .wh-shot.locked')).toHaveCount(0);
    await panel.locator('.wh-pick .wh-more').click();
    await page.locator('.wh-page .wh-shot.locked').first().click();
    const gallery = page.locator('.gallery');
    await expect(gallery.locator('.scene-tile')).toHaveCount(6);
    await expect(gallery.locator('.scene-tile.veiled')).toHaveCount(6);
    await expect(gallery.getByRole('switch', { name: 'Без спойлеров' })).toBeChecked();
  });

  test('«Её страница» скрывается под рукой: H размывает главный кадр и плитки; кадр сцены с тегом из «Размывать» наверх не идёт, а если другой нет — закрыт «Показать»; сцены не загрузились — так и сказано', async ({ page }) => {
    await page.route(/\/api\/hide-tags$/, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { tags: ['кровь'], mode: 'blur', of: {} } }) : route.fallback()));
    const row = (i, more = {}) => ({ k: `${key(i)}\n0`, n: 0, c: `s${i}.png`, f: true, ...more });
    const cg = [{ f: 's0.png', k: row(0).k }, { f: 's1.png', k: row(1).k }, { f: 's1b.png', k: row(1).k }];
    // Ивена: самая длинная сцена S1 — с тегом из «размывать»; Бертрам: открыта только она; Лиза: сцены не пришли
    await mockPeople(page, { started: true, scenes: (pid) => (pid === 'a1' ? { rows: [row(0), row(1, { v: 'кровь' })], cg, total: 2, found: 2 }
      : pid === 'a2' ? { rows: [row(1, { v: 'кровь' }), row(2, { f: false })], cg, total: 2, found: 1 } : null) });
    await mockScene(page, { albums: [0, 1, 2].map(key), scene: () => ({ files: ['s0.png'], steps: [{ k: 'pic', i: 0 }] }) });
    const panel = await openWho(page);
    await panel.locator('.wh-pick .wh-more').click();
    const dialog = page.getByRole('dialog', { name: 'Ивена: страница' });
    await expect(dialog.locator('.wh-key img')).toHaveAttribute('src', '/api/gallery/Starfall_Inn/image?f=s0.png');
    await expect(dialog.locator('.wh-key')).not.toHaveAttribute('data-veil', /.+/);
    // H — размыты и главный кадр, и плитки (страница — окно в body, вне контейнера библиотеки); ещё раз — вернулись
    await page.keyboard.press('h');
    await expect(page.locator('.wh-over')).toHaveClass(/covers-hidden/);
    await expectBlurred(dialog.locator('.wh-key img'));
    await expectBlurred(dialog.locator('.wh-shot img').first());
    await page.keyboard.press('h');
    await expect(page.locator('.wh-over')).not.toHaveClass(/covers-hidden/);
    await expect(dialog.locator('.wh-key img')).toHaveCSS('filter', 'none');
    await dialog.getByRole('button', { name: 'Закрыть' }).click();
    // Бертрам: других открытых сцен нет — кадр есть, но закрыт до «Показать»
    await panel.locator('.wh-rail .wh-face', { hasText: 'Бертрам' }).click();
    await panel.locator('.wh-pick .wh-more').click();
    const bertram = page.getByRole('dialog', { name: 'Бертрам: страница' });
    await expect(bertram.locator('.wh-key')).toHaveAttribute('data-veil', /.+/);
    await expectBlurred(bertram.locator('.wh-key img'));
    // Нажатие на закрытый кадр — «Показать», а не его сцена
    await bertram.locator('.wh-key').click();
    await expect(bertram.locator('.wh-key')).not.toHaveAttribute('data-veil', /.+/);
    await expect(page.locator('.gallery')).toHaveCount(0);
    await bertram.getByRole('button', { name: 'Закрыть' }).click();
    // Лиза: сцены страницы не пришли — плитки из ленты списка, и об этом сказано
    await panel.locator('.wh-rail .wh-face', { hasText: 'Лиза' }).click();
    await panel.locator('.wh-pick .wh-more').click();
    await expect(page.getByRole('dialog', { name: 'Лиза: страница' }).locator('.whois-note.warn')).toHaveText('Сцены не загрузились');
  });

  test('лицо из сцены со скрытым тегом при «Размывать»: в полосе размыто без «Показать» — нажатие выбирает человека; в карточке — «Показать», и лицо открыто везде', async ({ page }) => {
    await page.route(/\/api\/hide-tags$/, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { tags: ['кровь'], mode: 'blur', of: {} } }) : route.fallback()));
    await page.route(/\/api\/people\/Starfall_Inn\/pic\//, (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
    await mockPeople(page, { people: PEOPLE.map((p) => (p.id === 'a2' ? { ...p, pic: { u: 'ab12', cg: true, v: 'кровь' } } : p)), started: false });
    const panel = await openWho(page);
    const rail = panel.locator('.wh-rail .wh-face', { hasText: 'Бертрам' }).locator('.whois-face');
    await expect(rail).toHaveClass(/veil-face/);
    await expect(rail).not.toHaveAttribute('data-veil', /.+/);
    await expectBlurred(rail.locator('img'));
    await rail.click();
    await expect(panel.locator('.wh-pick .whois-name')).toHaveText('Бертрам');
    const big = panel.locator('.wh-pick .wh-big .whois-face');
    await expect(big).toHaveAttribute('data-veil', 'face:Starfall_Inn:a2');
    await expect(big).toHaveAttribute('data-veil-label', 'Показать');
    await big.click();
    await expect(big).not.toHaveAttribute('data-veil', /.+/);
    await expect(big.locator('img')).toHaveCSS('filter', 'none');
    await expect(rail).not.toHaveClass(/veil-face/);
  });

  test('«Соединить с…»: человек вливается в выбранного (PUT с join), тост «Отменить» разделяет обратно; соединённый — переключателем «тот же человек»', async ({ page }) => {
    const people = PEOPLE.map((p) => (p.id === 'a3' ? { ...p, also: [{ id: 'sd0a1b2c3d4', src: 'Rosa', joined: 1 }] } : p));
    const state = await mockPeople(page, { people, started: false });
    const panel = await openWho(page);
    await panel.locator('.wh-rail .wh-face', { hasText: 'Бертрам' }).click();
    await panel.locator('.wh-pick .whois-edit-btn').click();
    const form = panel.locator('.whois-edit');
    await expect(form.getByText('Описание устареет: появятся строки второго облика')).toBeVisible();
    await form.locator('.picker-btn').click();
    await page.locator('.picker-opt', { hasText: 'Лиза' }).click();
    await expect.poll(() => state.puts.length).toBe(1);
    expect(state.puts[0]).toEqual(['a2', { lang: 'ru', join: { a3: true } }]);
    const toast = page.locator('.toast');
    await expect(toast).toContainText('«Лиза» теперь в записи «Бертрам»');
    await toast.getByRole('button', { name: 'Отменить' }).click();
    await expect.poll(() => state.puts.length).toBe(2);
    expect(state.puts[1]).toEqual(['a2', { lang: 'ru', join: { a3: false } }]);
    // У человека с соединённым написанием — переключатель; выключили — уходит join: false, а не apart
    await panel.locator('.wh-rail .wh-face', { hasText: 'Лиза' }).click();
    await panel.locator('.wh-pick .whois-edit-btn').click();
    const same = form.getByRole('switch', { name: '«Rosa» — тот же человек' });
    await expect(same).toBeChecked();
    await same.click();
    await form.getByRole('button', { name: 'Сохранить' }).click();
    await expect.poll(() => state.puts.length).toBe(3);
    expect(state.puts[2]).toEqual(['a3', { lang: 'ru', join: { sd0a1b2c3d4: false } }]);
  });

  test('пол владельца — тремя кнопками, уходит один gender; «По игре» снимает', async ({ page }) => {
    const people = PEOPLE.map((p) => (p.id === 'a3' ? { ...p, gender: 'm', genderFrom: 'edit' } : p));
    const state = await mockPeople(page, { people, started: false });
    const panel = await openWho(page);
    await panel.locator('.wh-rail .wh-face', { hasText: 'Лиза' }).click();
    await panel.locator('.wh-pick .whois-edit-btn').click();
    const form = panel.locator('.whois-edit');
    const gender = form.getByRole('group', { name: 'Пол' });
    await expect(gender.getByRole('button', { name: 'Мужчина' })).toHaveAttribute('aria-pressed', 'true');
    await gender.getByRole('button', { name: 'Женщина' }).click();
    await form.getByRole('button', { name: 'Сохранить' }).click();
    await expect.poll(() => state.puts.length).toBe(1);
    expect(state.puts[0]).toEqual(['a3', { lang: 'ru', gender: 'f' }]);
    await panel.locator('.wh-pick .whois-edit-btn').click();
    await gender.getByRole('button', { name: 'По игре' }).click();
    await form.getByRole('button', { name: 'Сохранить' }).click();
    await expect.poll(() => state.puts.length).toBe(2);
    expect(state.puts[1]).toEqual(['a3', { lang: 'ru', gender: null }]);
  });

  test('настройки: описания людей сами — по умолчанию включены, предел дня виден и меняется', async ({ page }) => {
    const posts = [];
    await page.route(/\/api\/settings$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const real = await (await route.fetch()).json();
      return route.fulfill({ json: { ...real, llm: { set: true, tail: 'cdef' } } });
    });
    await page.route(/\/api\/settings\/options$/, async (route) => {
      if (route.request().method() === 'POST') posts.push(route.request().postDataJSON());
      const body = await (await route.fetch()).json();
      return route.fulfill({ json: { ...body, llm: { set: true, tail: 'cdef' } } });
    });
    await page.goto('/');
    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Нейросеть');
    const people = page.getByRole('switch', { name: /Короткие описания людей/ });
    await expect(people).toBeChecked();
    const cap = page.locator('[data-option="people_daily_cents"]');
    await expect(cap.locator('input')).toHaveAttribute('placeholder', '10');
    await expect(cap).toContainText('Не больше центов в день на описания людей');
    await people.click();
    await expect(people).not.toBeChecked();
    expect(posts).toEqual([{ name: 'people_llm', value: false }]);
    await expect(cap).toHaveCount(0);
    // Обратно — как было: демо-сервер общий для всех тестов
    await people.click();
    await expect(people).toBeChecked();
    expect(posts.at(-1)).toEqual({ name: 'people_llm', value: true });
  });
});
