import { test, expect, openLibrary, openGame } from '../fixtures.js';

// Вкладка «Моменты» в окне игры (ShotsPanel): три полки — «Мои моменты», «Перемотка», «Сейвы игры». Демо-игра без моментов:
// список, кадры, сейвы и маршруты «убрать» / «вернуть» подставляем (формат — api/src/routes/marks.js), кадр берём из демо-библиотеки
const GAME = 'Ember_and_Frost';
const NOW = Date.now();
// «N минут назад» — сегодня в любое время суток: после полуночи дню столько ещё нет, и минуты короче, порядок тот же
const min = (n) => NOW - n * Math.min(60e3, (NOW - new Date(NOW).setHours(0, 0, 0, 0)) / 61);

async function setup(page, { marks, slots = [], limit = 200 }) {
  const games = await (await page.request.get('/api/games')).json();
  const screen = games.find((g) => (g.screens || []).length).screens[0];
  const pic = await (await page.request.get(`/${screen}`)).body();
  const state = { marks: [...marks], trash: [], removed: [], restored: [] };
  await page.route(new RegExp(`/api/marks/${GAME}/[^/]+/(thumb|shot)`), (route) => route.fulfill({ body: pic, contentType: 'image/png' }));
  await page.route(new RegExp(`/api/marks/${GAME}$`), (route) => route.fulfill({ json: state.marks, headers: { 'X-Marks-Limit': String(limit), 'X-Shots-Limit': '300' } }));
  await page.route(new RegExp(`/api/marks/${GAME}/remove$`), (route) => {
    const { ids } = route.request().postDataJSON();
    state.removed.push(ids);
    state.trash.push(...state.marks.filter((m) => ids.includes(m.id)));
    state.marks = state.marks.filter((m) => !ids.includes(m.id));
    return route.fulfill({ json: { removed: ids } });
  });
  await page.route(new RegExp(`/api/marks/${GAME}/restore$`), (route) => {
    const { ids } = route.request().postDataJSON();
    state.restored.push(ids);
    state.marks = [...state.marks, ...state.trash.filter((m) => ids.includes(m.id))];
    state.trash = state.trash.filter((m) => !ids.includes(m.id));
    return route.fulfill({ json: { restored: ids, failed: [] } });
  });
  await page.route(new RegExp(`/api/saves/history/${GAME}(\\?.*)?$`), (route) => route.fulfill({ json: { slots } }));
  return state;
}

const own = (id, label, map, at, extra = {}) => ({ id, kind: 'mark', why: '', label, map, at, thumb: true, full: false, save: true, playtime: 0, ...extra });
const auto = (id, why, label, map, at, extra = {}) => ({ id, kind: 'auto', why, label, map, at, thumb: true, full: false, save: true, playtime: 0, ...extra });
const MARKS = () => [
  own('m1', 'Свежий хлеб', 'Hall', min(5)),
  own('m2', '', 'Cellar', min(20)),
  own('m3', 'Ворота', 'Square', min(40)),
  // «Вчера» — полдень вчерашнего дня: «26 часов назад» ночью до 02:00 — уже позавчера, и тест падал по часам
  own('m4', 'Лавка', 'Market', new Date(new Date(NOW).setHours(0, 0, 0, 0)).getTime() - 12 * 3600e3),
  auto('r1', 'scene', 'Ночной разговор', 'Hall', min(50), { run: 2 }),
  auto('r2', 'battle', 'Слизни', 'Cellar', min(30), { run: 2 }),
  auto('r3', 'exit', '', 'Hall', min(10), { run: 2 }),
  auto('r4', 'exit', '', 'Hall', min(15), { run: 2 }),
  auto('c1', 'cheat', 'До открытия сцен', 'Hall', min(12), { run: 2 }),
  auto('o1', 'timer', '', 'Forest', NOW - 3 * 86400e3, { run: 1 }),
  { id: 's1', kind: 'shot', why: '', label: 'В бою', map: 'Cellar', at: min(3), thumb: true, full: true, save: false, playtime: 0 },
];
const SLOT = { key: 'RPG File1', shot: false, versions: [], current: { at: min(60), summary: { map: 'Hall', playtime: 4500 } } };

async function open(page, state) {
  await openLibrary(page);
  await openGame(page, 'Ember & Frost');
  await page.locator('.modal-tab', { hasText: 'Моменты' }).click();
  await expect(page.locator('.shots-seg')).toBeVisible();
  return state;
}

test.describe('Вкладка «Моменты»: полки', () => {
  test('«Мои» открыта первой: счётчик «N из 200», дни, кадр целиком; системные точки и кадры без сейва — не среди своих', async ({ page }) => {
    await setup(page, { marks: MARKS(), slots: [SLOT] });
    await open(page, null);
    const tabs = page.locator('.shots-seg [role="tab"]');
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(tabs.nth(0)).toContainText('Мои моменты');
    await expect(tabs.nth(0).locator('.n')).toHaveText('4');
    // «Перемотка»: сцена, бой, «перед читом», точка трёхдневной давности и одна, самая свежая «Где вышли» на прохождение
    await expect(tabs.nth(1).locator('.n')).toHaveText('5');
    await expect(tabs.nth(2).locator('.n')).toHaveText('1');
    await expect(page.locator('.shots-meter')).toHaveText('4 из 200');
    await expect(page.locator('.shots-day-head h4')).toHaveText(['Сегодня', 'Вчера']);
    await expect(page.locator('.shots-item .shots-cap-name')).toHaveText(['Свежий хлеб', 'Cellar', 'Ворота', 'Лавка']);
    // Кадр целиком, без обрезки
    expect(await page.locator('.shots-card img').first().evaluate((el) => getComputedStyle(el).objectFit)).toBe('contain');
    // Число на вкладке окна — свои моменты
    await expect(page.locator('.modal-tab', { hasText: 'Моменты' }).locator('.modal-tab-count')).toHaveText('4');
    // Кадры без сейва — отдельной свёрнутой полкой «Кадры»
    const frames = page.locator('.shots-frames-head');
    await expect(frames).toContainText('Кадры');
    await expect(page.locator('.shots-frames .shots-item')).toHaveCount(0);
    await frames.click();
    await expect(page.locator('.shots-frames .shots-item')).toHaveCount(1);
  });

  test('короткие дни стоят в одном ряду, длинный — с нового; черта под датой на всю ширину дня; порядок кадров прежний', async ({ page }) => {
    // Полдень n дней назад: «сколько-то часов назад» ночью попало бы в другой день
    const noon = (n, k = 0) => new Date(new Date(NOW).setHours(0, 0, 0, 0)).getTime() - (n - 0.5) * 86400e3 - k * 60e3;
    const shot = (id, at) => ({ ...own(id, id, 'Cellar', at), kind: 'shot', save: false });
    await setup(page, { marks: [
      own('today', 'today', 'Hall', min(0)), own('d1', 'd1', 'Hall', noon(1)), own('d3', 'd3', 'Hall', noon(3)),
      ...Array.from({ length: 8 }, (_, k) => own(`long${k}`, `long${k}`, 'Hall', noon(5, k))),
      own('pair0', 'pair0', 'Hall', noon(9)), own('pair1', 'pair1', 'Hall', noon(9, 1)),
      shot('s1', noon(1)), shot('s2', noon(2)),
    ] });
    await open(page, null);
    await page.locator('.shots-frames-head').click();
    const read = () => page.locator('.shots-day').evaluateAll((days) => days.map((day) => {
      const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: Math.round(r.y), right: r.right, w: r.width }; };
      const head = day.querySelector('.shots-day-head');
      return { ...box(day), line: box(head).w, lineWidth: getComputedStyle(head).borderBottomWidth, cards: [...day.querySelectorAll('.shots-card')].map(box) };
    }));
    for (const [width, cols] of [[1440, 6], [1100, 4], [768, 3]]) {
      await page.setViewportSize({ width, height: 900 });
      const shelf = (await page.locator('.shots').boundingBox()).width;
      const [a, b, c, long, pair, f1, f2] = await read();
      const all = [a, b, c, long, pair, f1, f2];
      expect([a.y, b.y, c.y], `${width}: три дня по одному кадру — рядом`).toEqual([a.y, a.y, a.y]);
      expect(a.right).toBeLessThan(b.x);
      expect(b.right).toBeLessThan(c.x);
      expect(long.x).toBe(a.x);
      expect(long.y).toBeGreaterThan(a.y);
      expect(new Set(long.cards.slice(0, cols).map((r) => r.y)).size, `${width}: у длинного дня полный ряд`).toBe(1);
      expect(long.cards[cols].y).toBeGreaterThan(long.cards[0].y);
      expect(pair.y).toBeGreaterThan(long.cards.at(-1).y);
      expect(pair.cards[1].y).toBe(pair.cards[0].y);
      // Кадры без сейва раскладывает та же сетка
      expect(f2.y).toBe(f1.y);
      // Кадр везде одной ширины — той же, что у обычной сетки «сколько войдёт по 190 px»; черта доходит до края последнего кадра дня
      expect(cols).toBe(Math.floor((shelf + 14) / (190 + 14)));
      for (const w of all.flatMap((d) => d.cards.map((r) => r.w))) expect(Math.abs(w - (shelf - (cols - 1) * 14) / cols)).toBeLessThan(0.5);
      for (const d of all) {
        expect(d.lineWidth).toBe('1px');
        expect(Math.abs(d.x + d.line - Math.max(...d.cards.map((r) => r.right)))).toBeLessThan(1);
      }
      // Tab и читалка идут по разметке: она совпадает с тем, как кадры стоят на экране, — слева направо, сверху вниз
      const order = all.slice(0, 5).flatMap((d) => d.cards);
      expect(order).toEqual([...order].sort((p, q) => p.y - q.y || p.x - q.x));
    }
    await expect(page.locator('.shots > .shots-days .shots-cap-name')).toHaveText(['today', 'd1', 'd3', ...Array.from({ length: 8 }, (_, k) => `long${k}`), 'pair0', 'pair1']);
  });

  test('счётчик по заголовку X-Marks-Limit; у лимита клетки теплеют', async ({ page }) => {
    await setup(page, { marks: MARKS(), limit: 4 });
    await open(page, null);
    await expect(page.locator('.shots-meter')).toHaveText('4 из 4');
    await expect(page.locator('.shots-meter')).toHaveClass(/near/);
  });

  test('выбрать несколько → «Убрать» (одно подтверждение, один запрос) → «Вернуть» в строке инструментов', async ({ page }) => {
    const state = await setup(page, { marks: MARKS() });
    await open(page, state);
    await page.locator('.shots-select').click();
    await expect(page.locator('.shots-danger')).toBeDisabled();
    // Выбранный кадр — золотая рамка и свой флажок (не флажок браузера)
    await page.locator('.shots-card').nth(0).click();
    await page.locator('.shots-card').nth(2).click();
    await expect(page.locator('.shots-sel-n')).toHaveText('Выбрано 2');
    await expect(page.locator('.shots-item.on')).toHaveCount(2);
    await expect(page.locator('input[type="checkbox"]')).toHaveCount(0);
    await page.locator('.shots-danger').click();
    await page.locator('.confirm-ok').click();
    await expect(page.locator('.shots-undo-t')).toContainText('Убрано 2 момента');
    await expect(page.locator('.shots-undo-t')).toContainText('Хранятся в корзине 30 дней');
    expect(state.removed).toEqual([['m1', 'm3']]);
    await expect(page.locator('.shots-item')).toHaveCount(2);
    await expect(page.locator('.shots-seg [role="tab"]').first().locator('.n')).toHaveText('2');
    await expect(page.locator('.shots-select')).toHaveCount(0);
    await page.locator('.shots-undo .save-btn').click();
    await expect(page.locator('.shots-undo')).toHaveCount(0);
    expect(state.restored).toEqual([['m1', 'm3']]);
    await expect(page.locator('.shots-item')).toHaveCount(4);
    await expect(page.locator('.shots-meter')).toHaveText('4 из 200');
  });

  test('«Отмена» выходит из выбора, ничего не убрав', async ({ page }) => {
    const state = await setup(page, { marks: MARKS() });
    await open(page, state);
    await page.locator('.shots-select').click();
    await page.locator('.shots-card').first().click();
    await page.locator('.shots-plain').click();
    await expect(page.locator('.shots-item.on')).toHaveCount(0);
    await expect(page.locator('.shots-select')).toBeVisible();
    expect(state.removed).toEqual([]);
  });

  test('убрать один момент с кадра: подтверждение, «Убрано 1 момент», «Вернуть»', async ({ page }) => {
    const state = await setup(page, { marks: MARKS() });
    await open(page, state);
    await page.locator('.shots-item').nth(1).hover();
    await page.locator('.shots-item').nth(1).getByRole('button', { name: 'Убрать' }).click();
    await page.locator('.confirm-ok').click();
    await expect(page.locator('.shots-undo-t')).toContainText('Убрано 1 момент');
    expect(state.removed).toEqual([['m2']]);
  });

  test('«Перемотка»: старое слева, справа «вышли»; «Где вышли» одна на прохождение; «перед читом» здесь, а не среди своих; одно слово «Играть отсюда»', async ({ page }) => {
    await setup(page, { marks: MARKS() });
    await open(page, null);
    await page.locator('.shots-seg [role="tab"]', { hasText: 'Перемотка' }).click();
    const runs = page.locator('.shots-run');
    await expect(runs.locator('.shots-day-head h4')).toHaveText(['Это прохождение', 'Прохождение 1']);
    const first = runs.first();
    // Время слева направо: сцена (50 мин назад), бой (30), «перед читом» (12), «Где вышли» (10 — свежее другой, 15, которую не показываем)
    const names = await first.locator('.shots-rw-name').allTextContents();
    expect(names).toEqual(['Ночной разговор', 'Слизни', 'До открытия сцен', 'Hall']);
    const xs = await first.locator('.shots-rw').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().x));
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    await expect(first.locator('.shots-tl-end')).toHaveText('вышли');
    // У прошлого прохождения без «Где вышли» черты нет: «сейчас» там было бы неправдой
    await expect(runs.nth(1).locator('.shots-tl-end')).toHaveCount(0);
    // Нажали кадр — под рядом что это; «Играть отсюда» и «Оставить»
    await first.locator('.shots-rw').nth(1).click();
    await expect(first.locator('.shots-detail-text b')).toHaveText('Перед боем: Слизни');
    await expect(first.locator('.shots-detail .save-btn')).toHaveText('Играть отсюда');
    await expect(first.locator('.shots-detail .meta-status-btn')).toHaveText('Оставить');
    await first.locator('.shots-detail .save-btn').click();
    await expect(page.locator('.game-frame iframe')).toHaveAttribute('src', /[?&]mark=r2(&|$)/);
  });

  test('«Оставить» переносит точку перемотки в «Мои»: запрос keep, список перечитывается', async ({ page }) => {
    const state = await setup(page, { marks: MARKS() });
    let kept = '';
    await page.route(new RegExp(`/api/marks/${GAME}/r2/keep$`), (route) => {
      kept = 'r2';
      state.marks = state.marks.map((m) => (m.id === 'r2' ? { ...m, kind: 'mark' } : m));
      return route.fulfill({ json: { id: 'r2' } });
    });
    await open(page, state);
    await page.locator('.shots-seg [role="tab"]', { hasText: 'Перемотка' }).click();
    await page.locator('.shots-rw', { hasText: 'Слизни' }).click();
    await page.locator('.shots-detail .meta-status-btn').click();
    await expect.poll(() => kept).toBe('r2');
    await expect(page.locator('.shots-seg [role="tab"]').first().locator('.n')).toHaveText('5');
  });

  test('«Сейвы игры»: строка сейва, «История сейвов»; игра с сейва', async ({ page }) => {
    await setup(page, { marks: [], slots: [SLOT] });
    await open(page, null);
    await expect(page.locator('.shots-seg [role="tab"]').nth(2)).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.saves-shelf .shots-note')).toHaveText('Сохранения самой игры, самые надёжные.');
    await expect(page.locator('.saves-shelf .save-row-place')).toHaveText('Hall');
    await expect(page.locator('.saves-shelf .continue-from-all')).toHaveText('История сейвов');
    await page.locator('.saves-shelf .save-row').click();
    await expect(page.locator('.game-frame iframe')).toHaveAttribute('src', /[?&]slot=RPG%20File1(&|$)/);
  });

  test('кадр целиком: «Играть отсюда» — игра на этом моменте; стрелки листают; Escape закрывает', async ({ page }) => {
    await setup(page, { marks: MARKS() });
    await open(page, null);
    await page.locator('.shots-card').first().click();
    const view = page.locator('.shots-view');
    await expect(view.locator('.shots-view-cap b')).toHaveText('Свежий хлеб');
    await page.keyboard.press('ArrowRight');
    await expect(view.locator('.shots-view-cap b')).toHaveText('Cellar');
    await page.keyboard.press('Escape');
    await expect(view).toHaveCount(0);
    await page.locator('.shots-card').first().click();
    await view.locator('.shots-view-play').click();
    await expect(page.locator('.game-frame iframe')).toHaveAttribute('src', /[?&]mark=m1(&|$)/);
  });

  test('подпись: «Подписать» на кадре открывает поле, Enter сохраняет (PATCH)', async ({ page }) => {
    const state = await setup(page, { marks: MARKS() });
    let body = null;
    await page.route(new RegExp(`/api/marks/${GAME}/m2$`), (route) => {
      body = route.request().postDataJSON();
      state.marks = state.marks.map((m) => (m.id === 'm2' ? { ...m, label: body.label } : m));
      return route.fulfill({ json: { success: true } });
    });
    await open(page, state);
    await page.locator('.shots-item').nth(1).hover();
    await page.locator('.shots-item').nth(1).getByRole('button', { name: 'Подписать' }).click();
    await page.locator('.shots-view-input').fill('Подвал');
    await page.keyboard.press('Enter');
    await expect.poll(() => body).toEqual({ label: 'Подвал' });
    await page.keyboard.press('Escape');
    await expect(page.locator('.shots-item .shots-cap-name').nth(1)).toHaveText('Подвал');
  });

  test('строка «Продолжить»: свои моменты и сейвы; системные точки и «перед читом» ею не становятся; «Другое место…» — на «Мои»', async ({ page }) => {
    await setup(page, { marks: [auto('c1', 'cheat', 'До открытия сцен', 'Hall', min(1)), own('m1', 'Перед боссом', 'Hall', min(30))], slots: [SLOT] });
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await expect(page.locator('.continue-line-what')).toHaveText('Продолжить: Перед боссом');
    await page.locator('.continue-line-other').click();
    await expect(page.locator('.shots-seg [role="tab"]').first()).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.shots-item')).toHaveCount(1);
  });

  test('убрали единственный свой момент при сейве: окно остаётся на «Моих», «Вернуть» на месте и возвращает', async ({ page }) => {
    const state = await setup(page, { marks: [own('m1', 'Свежий хлеб', 'Hall', min(5))], slots: [SLOT] });
    await open(page, state);
    await page.locator('.shots-item').first().hover();
    await page.locator('.shots-item').first().getByRole('button', { name: 'Убрать' }).click();
    await page.locator('.confirm-ok').click();
    await expect(page.locator('.shots-undo-t')).toContainText('Убрано 1 момент');
    await expect(page.locator('.shots-seg [role="tab"]').first()).toHaveAttribute('aria-selected', 'true');
    // Перешли на другую полку — «Вернуть» всё равно под рукой
    await page.locator('.shots-seg [role="tab"]').nth(2).click();
    await page.locator('.shots-undo .save-btn').click();
    await expect(page.locator('.shots-undo')).toHaveCount(0);
    expect(state.restored).toEqual([['m1']]);
  });

  test('второе «Убрать» подряд: «Вернуть» возвращает оба', async ({ page }) => {
    const state = await setup(page, { marks: MARKS() });
    await open(page, state);
    for (let k = 0; k < 2; k++) {
      await page.locator('.shots-item').first().hover();
      await page.locator('.shots-item').first().getByRole('button', { name: 'Убрать' }).click();
      await page.locator('.confirm-ok').click();
      await expect(page.locator('.shots-undo-t')).toContainText(k ? 'Убрано 2 момента' : 'Убрано 1 момент');
    }
    await page.locator('.shots-undo .save-btn').click();
    expect(state.restored).toEqual([['m1', 'm2']]);
  });

  test('«Другое место…» работает и когда «Моменты» уже открыты: полка возвращается на «Мои»', async ({ page }) => {
    await setup(page, { marks: MARKS(), slots: [SLOT] });
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await page.locator('.continue-line-other').click();
    await page.locator('.shots-seg [role="tab"]').nth(1).click();
    await expect(page.locator('.shots-seg [role="tab"]').nth(1)).toHaveAttribute('aria-selected', 'true');
    await page.locator('.modal-tab', { hasText: 'Обзор' }).click();
    await page.locator('.continue-line-other').click();
    await expect(page.locator('.shots-seg [role="tab"]').first()).toHaveAttribute('aria-selected', 'true');
  });
});
