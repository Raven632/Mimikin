import { test, expect, openLibrary, openGame } from '../fixtures.js';
import { mockScene } from '../scene.js';

// Человеческие названия сцен (api/src/services/sceneTitles.js, GameGallery): название вместо имени из файлов, строка о сцене —
// подсказкой плитки и в начале плеера; «Назвать сцены — около $X» у владельца с ценой на кнопке; поиск по названию, строке,
// темам и говорящим; «Без спойлеров» прячет название и строку у невстреченной и не даёт найти её поиском — и у той, про которую
// не узнать, встречена ли она (гость альбома, альбом без события). Нейросети нет — ответы сервера подставляем
const albums = [
  { key: 'events/00001/Night scene', album: { ev: 'm3e5p0' } },
  { key: 'events/00002/Rain', album: { ev: 'ce7' } },
];
const NIGHT = { t: 'Разговор на крыше', g: 'Хозяйка и гость говорят о падающих звёздах.', th: ['романтика'] };
const RAIN = { t: 'Ливень в подвале', g: 'Вода заливает погреб, и всем приходится таскать вёдра.' };
const STEPS = [{ k: 'say', who: 'Mira', text: 'Look, a falling star!' }];
// Встречена ли сцена — не узнать: у гостя альбома своего события нет, у старого оглавления нет события у альбома
const UNKNOWN = [
  { key: 'events/00003/Hall', scenes: [{ t: 'Hall', f: [0] }, { t: 'Hall guest', f: [1] }], album: { ev: 'm4e1p0' } },
  { key: 'events/00004/Letter' },
];
const GUEST = { t: 'Тайник за картиной', g: 'Гость прячет записку за картиной в зале.' };
const LETTER = { t: 'Письмо без адреса', g: 'Хозяйка находит под дверью письмо без подписи.' };

async function mockTitles(page, { rows, running = false, estimate = { todo: 1, usd: [0.004, 0.008], sec: 3, engine: 'llm' } }) {
  const state = { rows, running, posts: [] };
  await page.route(/\/api\/gallery\/Starfall_Inn\/titles\/estimate\?lang=ru$/, (route) => route.fulfill({ json: state.running || Object.keys(state.rows).length >= 2 ? { ...estimate, todo: 0 } : estimate }));
  await page.route(/\/api\/gallery\/Starfall_Inn\/titles(\?lang=ru)?$/, (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      state.posts.push(req.postDataJSON());
      state.running = true;
      return route.fulfill({ json: { state: 'running', done: 1, total: 2, rows: state.rows } });
    }
    // Второй опрос во время прохода — готово: названы обе
    if (state.running && state.polled) { state.running = false; state.rows = { ...state.rows, 'events/00002/Rain\n0': RAIN }; }
    if (state.running) state.polled = true;
    return route.fulfill({ json: { state: state.running ? 'running' : 'idle', done: state.running ? 1 : 0, total: state.running ? 2 : 0, rows: state.rows } });
  });
  return state;
}

async function openScenes(page) {
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await page.locator('.act-gallery').click();
  await page.locator('.gallery-source').nth(1).click();
}

test.describe('названия сцен', () => {
  test('названная сцена: название вместо имени файла, строка о ней — подсказкой и в начале плеера; «Назвать сцены — около 0,4–0,8 ¢» спрашивает с ценой и называет остальные', async ({ page }) => {
    await mockScene(page, { albums, scene: () => ({ files: ['pic0.png'], steps: STEPS }) });
    const state = await mockTitles(page, { rows: { 'events/00001/Night scene\n0': NIGHT } });
    await openScenes(page);
    const tiles = page.locator('.gallery-tile.scene-tile');
    // Название — в подписи под плиткой (TileCap), в обёртке .scene-cell рядом с ней
    const cell = (i) => page.locator('.scene-cell').nth(i);
    await expect(tiles).toHaveCount(2);
    await expect(cell(0).locator('.gallery-name')).toHaveText('Разговор на крыше');
    await expect(tiles.first()).toHaveAttribute('data-tip', NIGHT.g);
    await expect(cell(1).locator('.gallery-name')).toHaveText('Rain');
    // Владелец: цена на кнопке; вопрос — с ценой на «Назвать»
    const go = page.locator('.titles-go');
    await expect(go).toHaveText('Назвать сцены — около 0,4–0,8 ¢');
    await go.click();
    const ask = page.getByRole('alertdialog');
    await expect(ask.locator('.confirm-title')).toHaveText('Назвать сцены?');
    await expect(ask.locator('.confirm-ok')).toContainText('Назвать');
    await expect(ask.locator('.confirm-ok .confirm-note')).toHaveText('0,4–0,8 ¢');
    await ask.locator('.confirm-ok').click();
    await expect(page.locator('.titles-progress')).toHaveText('Называю сцены: 1 из 2');
    expect(state.posts).toEqual([{ lang: 'ru' }]);
    // Проход кончился: обе названы, кнопки и хода нет
    await expect(cell(1).locator('.gallery-name')).toHaveText('Ливень в подвале', { timeout: 10_000 });
    await expect(page.locator('.titles-progress, .titles-go')).toHaveCount(0);
    // Плеер: название и строка о сцене вверху, пока идёт первая реплика
    await tiles.first().click();
    const head = page.locator('.scene-head');
    await expect(head.locator('b')).toHaveText('Разговор на крыше');
    await expect(head.locator('span')).toHaveText(NIGHT.g);
  });

  test('поиск по названию, строке о сцене, теме; ничего — «Таких сцен нет»; «Без спойлеров» — невстреченную и неизвестно, встреченную ли, не найти и строки о них не видно', async ({ page }) => {
    await mockScene(page, { albums: [...albums, ...UNKNOWN], scene: () => ({ files: [], steps: [] }) });
    await mockTitles(page, { rows: { 'events/00001/Night scene\n0': NIGHT, 'events/00002/Rain\n0': RAIN, 'events/00003/Hall\n1': GUEST, 'events/00004/Letter\n0': LETTER }, estimate: { todo: 0, usd: [0, 0], sec: 0, engine: 'llm' } });
    // Встречена только «Разговор на крыше»
    await page.route(/\/api\/journal\/Starfall_Inn(?:\?seen=1)?$/, (route) => route.fulfill({ json: [{ id: 'a1', at: 1, kind: 'scene', label: 'x', key: '3:5:40' }] }));
    await openScenes(page);
    const tiles = page.locator('.gallery-tile.scene-tile');
    // Название — в подписи под плиткой (TileCap), в обёртке .scene-cell рядом с ней
    const cell = (i) => page.locator('.scene-cell').nth(i);
    const search = page.locator('.gallery-scene-search input');
    await search.fill('вёдра');
    await expect(tiles).toHaveCount(1);
    await expect(cell(0).locator('.gallery-name')).toHaveText('Ливень в подвале');
    await search.fill('романтика');
    await expect(tiles).toHaveCount(1);
    await expect(cell(0).locator('.gallery-name')).toHaveText('Разговор на крыше');
    await search.fill('дракон');
    await expect(tiles).toHaveCount(0);
    await expect(page.locator('.gallery .state-title')).toHaveText('Таких сцен нет');
    await search.fill('картиной');
    await expect(tiles).toHaveCount(1);
    await expect(cell(0).locator('.gallery-name')).toHaveText('Тайник за картиной');
    await search.fill('');
    await expect(tiles).toHaveCount(5);
    // Кнопки «Назвать» нет: всё уже названо
    await expect(page.locator('.titles-go')).toHaveCount(0);
    await expect(page.locator('.gallery-found > span')).toHaveText('Найдено в игре: 1 из 5');
    await page.getByRole('switch', { name: 'Без спойлеров' }).check();
    // Открыта только встреченная: невстреченные Rain и Hall, гость Hall и Letter без события закрыты
    await expect(page.locator('.scene-tile.veiled')).toHaveCount(4);
    await expect(tiles.first()).not.toHaveClass(/veiled/);
    for (const i of [1, 2, 3, 4]) await expect(tiles.nth(i)).not.toHaveAttribute('data-tip', /./);
    await expect(tiles.nth(1)).toHaveAttribute('aria-label', 'Сцена, которую вы ещё не встретили в игре. Показать');
    await expect(tiles.nth(4)).toHaveAttribute('aria-label', 'Скрытая сцена: не узнать, встречали ли вы её в игре. Показать');
    await expect(cell(4).locator('.gallery-name')).toBeHidden();
    for (const word of ['вёдра', 'картиной', 'тайник', 'письмо']) {
      await search.fill(word);
      await expect(tiles).toHaveCount(0);
    }
    await search.fill('крыше');
    await expect(tiles).toHaveCount(1);
    await search.fill('');
    await page.getByRole('switch', { name: 'Без спойлеров' }).uncheck();
  });

  // Вариант 25А (12.12.2026): название без переносов строк, без номера двойника «(2)», без кода события в начале и без слова,
  // оборванного посередине (сервер режет первую реплику-название на 60-м знаке) — на плитке, в плеере и у названия от нейросети
  test('названия чистые: без переноса, «(2)», кода события и оборванного слова — на плитке и в плеере', async ({ page }) => {
    const CUT = 'Welcome to the reading rooms of Moonstone Manor... How may\nw';
    await mockScene(page, {
      albums: [{ key: 'events/00001/Night scene', scenes: [{ t: CUT, f: [0] }, { t: 'Day Olav 1 (2)', f: [1] }, { t: 'EV005 阿花醬 (代碼)', f: [0] }], album: { ev: 'm3e5p0' } },
        { key: 'events/00002/Rain', album: { ev: 'ce7' } }],
      scene: () => ({ files: ['pic0.png'], steps: STEPS }),
    });
    await mockTitles(page, { rows: { 'events/00002/Rain\n0': { t: 'Ливень в подвале (2)', g: RAIN.g } }, estimate: { todo: 0, usd: [0, 0], sec: 0, engine: 'llm' } });
    await openScenes(page);
    const names = page.locator('.scene-cell .gallery-name');
    await expect(names).toHaveText(['Welcome to the reading rooms of Moonstone Manor... How may…', 'Day Olav 1', '阿花醬', 'Ливень в подвале']);
    await expect(page.locator('.scene-tile').first()).toHaveAttribute('aria-label', 'Welcome to the reading rooms of Moonstone Manor... How may…');
    // Плеер: имя окна — то же чистое название; у названия от нейросети вверху — тоже без «(2)»
    await page.locator('.gallery-tile.scene-tile').first().click();
    await expect(page.locator('.scene')).toHaveAttribute('aria-label', 'Welcome to the reading rooms of Moonstone Manor... How may…');
    await page.keyboard.press('Escape');
    await page.locator('.gallery-tile.scene-tile').nth(3).click();
    await expect(page.locator('.scene-head b')).toHaveText('Ливень в подвале');
  });
});
