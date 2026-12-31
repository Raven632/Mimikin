import { test, expect, openHome, openLibrary, openFilters, closeFilters, pickLibGenre, pickLibChip, openMine, apiGames, noHot, pageSearch, expectBlurred } from '../fixtures.js';
import { stubLibraryGenres } from './tag-groups.helpers.js';

const cards = (page) => page.locator('.library > .game-card');
const titles = (page) => cards(page).locator('.card-title').allTextContents();
const titleOf = (g) => g.displayTitle || g.title;
// То же правило, что в gameStatus.js (playedForReal): 10 минут, с сейвом — три. Соседние спеки запускают игры по-разному, «просто последняя» не годится
const playedReal = (g) => (g.playtime || 0) >= (g.progress ? 180 : 600);
const SAVE = { level: 1, gold: 0, map: 'Hall', savedAt: 1 };

// Кто во что играл: сцена и список зависят от времени запуска, а другие тесты запускают игры. ids — от последней запущенной,
// остальные не запускались. patch — поля отдельных игр (id → поля); читается на каждый запрос, его можно менять между загрузками
const playedOrder = (page, ids, patch = {}) => page.route(/\/api\/games(\?.*)?$/, async (route) => {
  if (route.request().method() !== 'GET') return route.continue();
  const res = await route.fetch();
  const games = await res.json();
  const now = Date.now();
  await route.fulfill({ response: res, json: games.map((g) => {
    const at = ids.indexOf(g.id);
    return { ...g, ...(at < 0 ? { lastPlayed: 0, playtime: 0, status: '' } : { lastPlayed: now - at * 3600e3, playtime: 1800, progress: null }), ...patch[g.id] };
  }) });
});

test.describe('главная', () => {

  test('сцена и одна полка «Что дальше» с переключателем, по шесть; подборка запоминается; сетки всех игр нет', async ({ page }) => {
    const games = await apiGames(page);
    const name = titleOf;
    await openHome(page);
    // Последняя, в которую играли по-настоящему и которую не прошли и не бросили; такой нет — последняя запущенная
    const launched = [...games].filter((g) => g.lastPlayed && !g.shelf).sort((a, b) => b.lastPlayed - a.lastPlayed);
    const last = launched.find((g) => playedReal(g) && !['done', 'dropped'].includes(g.status)) || launched.find(playedReal) || launched[0];
    await expect(page.locator('.continue-strip .continue-title')).toHaveText(name(last));
    // Полка с переключателем — одна; подборки без игр (обновлений в демо нет) не показываются. Вкладки — словами, без чисел:
    // число бывает только у «Обновлений» и «От друзей»
    await expect(page.locator('section.shelf.switch-shelf')).toHaveCount(1);
    const yours = page.locator('section.shelf[aria-label="Что дальше"]');
    await expect(yours.locator('.shelf-tab')).toHaveText(['Не начато', 'Добавленные']);
    await expect(yours.locator('.shelf-tab.active')).toHaveText('Не начато');
    await expect(yours.locator('.shelf-tab svg, .shelf-tab-count')).toHaveCount(0);
    const names = await yours.locator('.shelf-name').allTextContents();
    expect(names.length).toBeLessThanOrEqual(6);
    expect(names).not.toContain(name(last));
    // Другая подборка — и она же после перезагрузки
    await yours.locator('.shelf-tab', { hasText: 'Добавленные' }).click();
    const added = [...games].sort((a, b) => b.addedAt - a.addedAt).slice(0, 6).map(name);
    await expect(yours.locator('.shelf-name')).toHaveText(added);
    // Золотая черта — под выбранной вкладкой
    const under = () => yours.evaluate((el) => {
      const ink = el.querySelector('.shelf-tabs > .tabs-ink').getBoundingClientRect();
      const tab = el.querySelector('.shelf-tab.active').getBoundingClientRect();
      return Math.abs(ink.left - tab.left) <= 1 && Math.abs(ink.width - tab.width) <= 1 && Math.abs(ink.bottom - tab.bottom) <= 1;
    });
    await expect.poll(under).toBe(true);
    await page.reload();
    await expect(yours.locator('.shelf-tab.active')).toHaveText('Добавленные');
    await expect.poll(under).toBe(true);
    await expect(cards(page)).toHaveCount(0);
  });

  test('«Продолжить» — игра, в которую играли: короткие запуски не попадают ни в сцену, ни в «Недавно играли»; строки «Недавно открытые» нет', async ({ page }) => {
    const games = await apiGames(page);
    const [a, b, c, d] = games;
    // b и c открывали на минуту позже, чем a, у b игра успела записать автосейв; d — наиграно 30 минут раньше всех. Остальные пройдены
    const patch = Object.fromEntries(games.slice(4).map((g) => [g.id, { status: 'done' }]));
    await playedOrder(page, [b.id, c.id, a.id, d.id], { ...patch, [b.id]: { status: '', playtime: 40, progress: SAVE }, [c.id]: { status: '', playtime: 70, progress: null }, [a.id]: { status: '' } });
    await openHome(page);
    await expect(page.locator('.continue-title')).toHaveText(titleOf(a));
    await expect(page.locator('.recent-shelf .shelf-name')).toHaveText([titleOf(d)]);
    // С Главной они не пропали: ещё не начаты. А «Путь» и «Моменты» в окне игры есть — её же запускали
    const next = page.locator('section.shelf[aria-label="Что дальше"]');
    await next.locator('.shelf-tab', { hasText: 'Не начато' }).click();
    // Открытая последней — первой, и видно, сколько в ней пробыли
    await expect(next.locator('.shelf-name')).toHaveText([titleOf(b), titleOf(c)]);
    await expect(next.locator('.shelf-card', { hasText: titleOf(c) })).toContainText('1 мин');
    await next.locator('.shelf-card', { hasText: titleOf(c) }).click();
    await expect(page.locator('.modal-content [role="tab"]', { hasText: 'Путь' })).toBeVisible();
    await expect(page.locator('.modal-content [role="tab"]', { hasText: 'Моменты' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.modal-content')).toHaveCount(0);
    // И в «Статистике» числа сходятся: запускали четыре, две из них не начаты
    await page.locator('.header-menu-btn').click();
    await page.locator('.header-menu-item', { hasText: 'Статистика' }).click();
    await expect(page.locator('.stats-legend')).toContainText('Не начато 2');
    await expect(page.locator('.stats-after').first()).toHaveText(`Запускали 4 из ${games.length}, 2 из них — только посмотреть.`);
    await page.keyboard.press('Escape');
    // Третий список недавних убран: такие игры есть во «Добавленных» и в поиске
    await expect(page.locator('.home-glance')).toHaveCount(0);
    await expect(page.locator('.content')).not.toContainText('Недавно открытые');
  });

  test('пройденную и брошенную сцена продолжить не зовёт: там следующая, а пройденная — первой в «Недавно играли»; других нет — остаётся; игра со сцены в «Не начато» не повторяется', async ({ page }) => {
    const [a, b, c, d] = await apiGames(page);
    const patch = { [a.id]: { status: 'done' }, [b.id]: { status: 'dropped' }, [c.id]: { status: '' }, [d.id]: { status: 'playing' } };
    await playedOrder(page, [a.id, b.id, c.id, d.id], patch);
    await openHome(page);
    await expect(page.locator('.continue-title')).toHaveText(titleOf(c));
    await expect(page.locator('.recent-shelf .shelf-name')).toHaveText([a, b, d].map(titleOf));
    patch[c.id] = { status: 'done' };
    patch[d.id] = { status: 'done' };
    await page.reload();
    await expect(page.locator('.continue-title')).toHaveText(titleOf(a));
    // Ни во что не играли, одну открыли посмотреть: она на сцене, и второй раз под ней её нет
    for (const g of [a, b, c, d]) patch[g.id] = { status: '', playtime: g === c ? 60 : 0, lastPlayed: g === c ? Date.now() : 0 };
    await page.reload();
    await expect(page.locator('.continue-title')).toHaveText(titleOf(c));
    const shelf = page.locator('section.shelf[aria-label="Что дальше"]');
    await expect(shelf.locator('.shelf-tab.active')).toHaveText('Не начато');
    await expect(shelf.locator('.shelf-card')).toHaveCount(6);
    await expect(shelf.locator(`.shelf-card[data-id="${c.id}"]`)).toHaveCount(0);
  });

  test('вписал «Играю» сам — игра на Главной, хоть и наиграна минута; пройденная где-то ещё — «начато», а не «только посмотреть»', async ({ page }) => {
    const games = await apiGames(page);
    const [a, b, c] = games;
    await playedOrder(page, [a.id, b.id, c.id], { [a.id]: { status: 'playing', playtime: 60 }, [b.id]: { status: 'playing', playtime: 90 }, [c.id]: { status: 'done', playtime: 60 } });
    await openHome(page);
    await expect(page.locator('.continue-title')).toHaveText(titleOf(a));
    await expect(page.locator('.recent-shelf .shelf-name')).toHaveText([titleOf(b)]);
    await page.locator('.header-menu-btn').click();
    await page.locator('.header-menu-item', { hasText: 'Статистика' }).click();
    await expect(page.locator('.stats-after').first()).toHaveText(`Запускали 3 из ${games.length}.`);
    await page.keyboard.press('Escape');
    await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
    await expect(page.locator('.lib-mast-stats')).toContainText(/ 3 начат/);
    await expect(page.locator('.status-chips .chip', { hasText: 'Не начато' })).toContainText(String(games.length - 3));
  });

  test('оценка под обложкой — своя, и на сцене, и в рядах; не поставлена — места не занимает', async ({ page }) => {
    const [a, b, c] = await apiGames(page);
    await playedOrder(page, [a.id, b.id, c.id], { [a.id]: { rating: 4, status: '' }, [b.id]: { rating: 5 }, [c.id]: { rating: 0 } });
    await openHome(page);
    await expect(page.locator('.continue-facts .card-score')).toHaveText('4');
    await expect(page.locator('.continue-facts .card-score')).toHaveAttribute('data-tip', 'Моя оценка: 4 из 5');
    // В строке «наиграно…», а не своей: на телефоне лишняя строка выталкивала «Что дальше» с первого экрана
    const top = (sel) => page.locator(sel).evaluate((el) => Math.round(el.getBoundingClientRect().y));
    expect(await top('.continue-facts')).toBe(await top('.continue-meta'));
    const scores = page.locator('.recent-shelf .card-score');
    await expect(scores).toHaveText(['5']);
    await expect(scores).toHaveClass(/mine/);
    await expect(page.locator(`.recent-shelf .shelf-card[data-id="${c.id}"] .card-score`)).toHaveCount(0);
  });

  test('«Недавно играли» — ряд обложек под сценой: до шести без игры на сцене, та же карточка, что «Что дальше»; карточка — окно игры, «Все» — библиотека, «Играть» — запуск', async ({ page }) => {
    const games = await apiGames(page);
    const order = games.slice(0, 8);
    await playedOrder(page, order.map((g) => g.id));
    await openHome(page);
    await expect(page.locator('.continue-title')).toHaveText(titleOf(order[0]));
    const row = page.locator('section.shelf[aria-label="Недавно играли"]');
    const tiles = row.locator('.shelf-card');
    await expect(row.locator('.shelf-name')).toHaveText(order.slice(1, 7).map(titleOf));
    // Наиграно, а нет времени — когда запускали
    await expect(tiles.first().locator('.shelf-note')).not.toBeEmpty();
    // Под сценой, во всю её ширину; обложки того же размера, что у «Что дальше»; колонки строк рядом со сценой нет
    const [stage, box, first, next] = await Promise.all([page.locator('.continue-strip').boundingBox(), row.boundingBox(), tiles.first().locator('.shelf-cover').boundingBox(),
      page.locator('section.shelf[aria-label="Что дальше"] .shelf-cover').first().boundingBox()]);
    expect(box.y).toBeGreaterThanOrEqual(stage.y + stage.height);
    expect(Math.abs(box.width - stage.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(first.width - next.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(first.x - stage.x)).toBeLessThanOrEqual(1);
    await expect(page.locator('.home-recent')).toHaveCount(0);
    // Обложки скрыты — и здесь
    await page.keyboard.press('h');
    await expectBlurred(tiles.first().locator('.shelf-cover img'));
    await page.keyboard.press('h');
    // Карточка — окно игры
    await tiles.first().locator('.shelf-name').click();
    await expect(page.locator('#modal-title')).toHaveText(titleOf(order[1]));
    await page.keyboard.press('Escape');
    await expect(page.locator('.modal-content')).toHaveCount(0);
    // С клавиатуры — так же
    await tiles.nth(1).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#modal-title')).toHaveText(titleOf(order[2]));
    await page.keyboard.press('Escape');
    await expect(page.locator('.modal-content')).toHaveCount(0);
    // «Все» — библиотека по времени запуска
    await row.locator('.shelf-all').click();
    await expect(page.locator('.nav-tab.active')).toContainText('Библиотека');
    await expect(page.locator('.picker.sort-order .picker-btn')).toHaveAttribute('aria-label', /Недавно играли/);
    await page.goBack();
    await expect(page.locator('.nav-tab.active')).toContainText('Главная');
    // «Играть» на обложке — сразу в игру, окно игры не открывается; с титула, как везде (продолжает только карточка «Продолжить»)
    await tiles.nth(1).hover();
    await expect(tiles.nth(1).locator('.card-play')).toHaveAttribute('data-tip', 'Играть');
    const launch = () => page.waitForRequest((req) => req.method() === 'POST' && req.url().includes('/api/play/'));
    const [byMouse] = await Promise.all([launch(), tiles.nth(1).locator('.card-play').click()]);
    expect(byMouse.url()).toContain(encodeURIComponent(order[2].id));
    await expect(page.locator('.game-frame iframe')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.modal-content')).toHaveCount(0);
    // С клавиатуры — Shift+Enter, как в Библиотеке
    await page.reload();
    await tiles.nth(1).focus();
    const [byKeys] = await Promise.all([launch(), page.keyboard.press('Shift+Enter')]);
    expect(byKeys.url()).toContain(encodeURIComponent(order[2].id));
    await expect(page.locator('.game-frame iframe')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.modal-content')).toHaveCount(0);
  });

  test('сыграна одна игра: ряда «Недавно играли» нет; сцена во всю ширину, на большом окне обложка 4:3 целиком и не выше 420, на ноутбуке 16:10', async ({ page }) => {
    const games = await apiGames(page);
    await playedOrder(page, [games[0].id]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openHome(page);
    await expect(page.locator('.continue-title')).toHaveText(titleOf(games[0]));
    await expect(page.locator('.recent-shelf')).toHaveCount(0);
    const [stage, cover, shelf] = await Promise.all(['.continue-strip', '.continue-cover', 'section.shelf[aria-label="Что дальше"]'].map((sel) => page.locator(sel).boundingBox()));
    expect(Math.abs(stage.width - shelf.width)).toBeLessThanOrEqual(1);
    expect(cover.width).toBeGreaterThan(540);
    expect(cover.width / cover.height).toBeCloseTo(4 / 3, 2);
    expect(cover.height).toBeLessThanOrEqual(421);
    await page.setViewportSize({ width: 1280, height: 720 });
    const low = await page.locator('.continue-cover').boundingBox();
    expect(low.width / low.height).toBeCloseTo(1.6, 1);
  });

  test('сцена со всем сразу (название 151 знак, место, оценка, заметка): обложка вровень с плитой, на большом окне целиком; кнопки на месте; лёжа — низкая, без скриншотов', async ({ page }) => {
    const long = 'Хроники смотрителя маяка на краю карты: наследство старого картографа, семь писем с севера и последний паром в город, которого больше нет на картах';
    await playedOrder(page, (await apiGames(page)).slice(0, 5).map((g) => g.id), { [(await apiGames(page))[0].id]: {
      displayTitle: long, notes: 'застрял в пещере, нужен ключ от нижней двери', rating: 4,
      progress: { map: 'Обсерватория, второй этаж', level: 16, savedAt: Date.now() },
    } });
    for (const [width, height, ratio] of [[1440, 900, 4 / 3], [1920, 1080, 4 / 3], [1280, 720, 0], [820, 1180, 0], [844, 390, 0]]) {
      await page.setViewportSize({ width, height });
      await openHome(page);
      await expect(page.locator('.continue-facts .card-score')).toBeVisible();
      await expect(page.locator('.continue-note')).toBeVisible();
      const [stage, cover, play] = await Promise.all(['.continue-strip', '.continue-cover', '.continue-btn'].map((sel) => page.locator(sel).boundingBox()));
      const at = `${width}×${height}`;
      expect(Math.abs(cover.y - stage.y) + Math.abs(cover.y + cover.height - stage.y - stage.height), `${at}: полосы у обложки`).toBeLessThanOrEqual(1);
      // Скриншоты уступили место тексту: сцена не растёт, и обложка 4:3 видна вся
      if (ratio) expect(Math.abs(cover.width / cover.height - ratio), at).toBeLessThanOrEqual(0.02);
      expect(play.y + play.height, `${at}: кнопка внутри плиты`).toBeLessThanOrEqual(stage.y + stage.height - 11);
      const shots = page.locator('.continue-shot');
      if (height < 500) {
        await expect(shots.first()).toBeHidden();
        // Телефон лёжа: на первом экране видны и обложки ряда под сценой
        expect((await page.locator('.shelf-cover').first().boundingBox()).y).toBeLessThan(height);
      } else {
        const shot = await shots.first().boundingBox();
        expect(shot.width, at).toBeGreaterThanOrEqual(80);
        expect(shot.width / shot.height, at).toBeCloseTo(4 / 3, 1);
        expect(shot.y + shot.height, `${at}: скриншоты не под кнопками`).toBeLessThanOrEqual(play.y);
      }
    }
  });

  test('скриншоты на сцене занимают место рядом с обложкой: ноутбук, широкое невысокое окно и большой экран, с длинным названием тоже; маленький телефон лёжа — «Продолжить» на первом экране', async ({ page }) => {
    const id = (await apiGames(page))[0].id;
    const patch = {};
    await playedOrder(page, [id], patch);
    for (const [title, sizes] of [
      ["The Cartographer's Winter", [[1280, 720, 200], [1536, 730, 225], [1920, 1080, 270]]],
      ["I Inherited My Grandfather's Lighthouse and Now the Sea Keeps Sending Me Customers", [[1280, 720, 180], [1536, 730, 185], [1920, 1080, 225]]],
    ]) {
      patch[id] = { displayTitle: title };
      await openHome(page);
      for (const [width, height, min] of sizes) {
        await page.setViewportSize({ width, height });
        const [shot, stage] = await Promise.all([page.locator('.continue-shot').first().boundingBox(), page.locator('.continue-strip').boundingBox()]);
        expect(shot.width, `${width}×${height} ${title}`).toBeGreaterThanOrEqual(min);
        expect(stage.height, `${width}×${height}: сцена не выросла`).toBeLessThanOrEqual(421);
      }
    }
    await page.setViewportSize({ width: 667, height: 375 });
    const play = await page.locator('.continue-btn').boundingBox();
    expect(play.y + play.height).toBeLessThanOrEqual(375);
  });

  test('планшет: название в 25 знаков на сцене видно целиком', async ({ page }) => {
    const id = (await apiGames(page))[0].id;
    await playedOrder(page, [id], { [id]: { displayTitle: "The Cartographer's Winter" } });
    await page.setViewportSize({ width: 820, height: 1180 });
    await openHome(page);
    expect(await page.locator('.continue-title').evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  });

  test('первый вход: пока подбор думает, на месте сцены — плита её роста, и полки потом не прыгают', async ({ page }) => {
    await playedOrder(page, []);
    let answer, gate;
    await page.route(/\/api\/recommend\/library\?/, async (route) => { await gate; await route.continue(); });
    const shelf = page.locator('section.shelf[aria-label="Что дальше"]');
    for (const [width, height] of [[390, 844], [360, 740], [844, 390], [820, 1180], [1280, 720], [1440, 900]]) {
      gate = new Promise((r) => { answer = r; });
      await page.setViewportSize({ width, height });
      await openHome(page);
      await expect(page.locator('.pick-scene[aria-hidden]')).toHaveCount(1);
      const was = (await shelf.boundingBox()).y;
      answer();
      await expect(page.locator('.pick-scene .continue-btn')).toBeVisible();
      expect(Math.abs((await shelf.boundingBox()).y - was), `${width}×${height}`).toBeLessThanOrEqual(16);
    }
  });

  test('ни во что не играли: на месте сцены — выбор «Во что поиграть?», «Другую» и ещё четыре; у полки первой «Добавленные» (issue #17)', async ({ page }) => {
    await playedOrder(page, []);
    await openHome(page);
    const scene = page.locator('.pick-scene');
    await expect(scene.locator('.continue-strip')).toBeVisible();
    expect((await scene.boundingBox()).y).toBeLessThan(120);
    expect((await scene.locator('.continue-strip').boundingBox()).height).toBeLessThanOrEqual(400);
    await expect(scene.locator('.continue-where')).toHaveText('Ещё ничего не запускали. Начните с этой');
    await expect(scene.locator('.continue-btn')).toContainText('Играть');
    await expect(scene.locator('.home-recent .shelf-title')).toHaveText('Ещё на выбор');
    await expect(scene.locator('.recent-row')).toHaveCount(4);
    await expect(scene.locator('.recent-all')).toHaveText('Все, что ещё не начато');
    // «Другую» — на сцену следующая из подбора
    const first = await scene.locator('.continue-title').textContent();
    await scene.locator('.continue-more button').click();
    await expect(scene.locator('.continue-title')).not.toHaveText(first);
    // Серой «Во что поиграть?» у полки нет: вопрос уже на сцене
    await expect(page.locator('.shelf-random')).toHaveCount(0);
    const shelf = page.locator('section.shelf[aria-label="Что дальше"]');
    await expect(shelf.locator('.shelf-tab')).toHaveText(['Добавленные', 'Не начато']);
    await expect(shelf.locator('.shelf-tab.active')).toHaveText('Добавленные');
  });

  test('запомненная вкладка «Недавно играли», которой больше нет, — открывается первая', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('rpg_shelf', 'played'));
    await openHome(page);
    const shelf = page.locator('section.shelf[aria-label="Что дальше"]');
    await expect(shelf.locator('.shelf-tab.active')).toContainText('Не начато');
    await expect(shelf.locator('.shelf-tab', { hasText: 'Недавно играли' })).toHaveCount(0);
    await expect(shelf.locator('.shelf-card').first()).toBeVisible();
  });

  test('«Во что поиграть?» — на каждой вкладке', async ({ page }) => {
    const games = await apiGames(page);
    const patch = { [games[1].id]: { lists: ['Вечер'] } };
    await playedOrder(page, [games[0].id], patch);
    await openHome(page);
    const shelf = page.locator('section.shelf[aria-label="Что дальше"]');
    await expect(shelf.locator('.shelf-tab')).toHaveCount(3);
    // Числа на вкладках нет: оно только у «От друзей», когда там ждёт непрочитанное
    await expect(shelf.locator('.shelf-tab-count')).toHaveCount(0);
    for (const tab of ['Добавленные', 'Вечер', 'Не начато']) {
      await shelf.locator('.shelf-tab', { hasText: tab }).click();
      await expect(shelf.locator('.shelf-tools .shelf-random'), tab).toBeVisible();
    }
    await shelf.locator('.shelf-random').click();
    await expect(page.locator('.play-pick')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.play-pick')).toHaveCount(0);
  });

  test('кубик «Во что поиграть?» — и при двух не начатых (в меню пункта нет, вход один); не начатых нет — нет и кубика', async ({ page }) => {
    const disk = (await apiGames(page)).filter((g) => !g.shelf);
    const rest = disk.slice(1);
    // Во что-то играли (сцена «Продолжить» на месте), не начаты только две — остальные пройдены
    const patch = Object.fromEntries(rest.slice(2).map((g) => [g.id, { status: 'done' }]));
    await playedOrder(page, [disk[0].id], patch);
    await openHome(page);
    const shelf = page.locator('section.shelf[aria-label="Что дальше"]');
    await expect(shelf.locator('.shelf-random')).toBeVisible();
    await shelf.locator('.shelf-random').click();
    await expect(page.locator('.play-pick')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.play-pick')).toHaveCount(0);
    // Все начаты — выбирать не из чего
    for (const g of rest.slice(0, 2)) patch[g.id] = { status: 'done' };
    await page.reload();
    await expect(shelf.locator('.shelf-tab').first()).toBeVisible();
    await expect(shelf.locator('.shelf-random')).toHaveCount(0);
  });

  test('сцена: под ней виден первый ряд обложек («Недавно играли»), начало «Что дальше» — на первом экране; на 1920 и 2560 сцена не растёт вслед за шириной', async ({ page }) => {
    // Сцена и ряд на месте при любом порядке тестов: другие запускают игры, и сыгранного может не оказаться
    await playedOrder(page, (await apiGames(page)).slice(0, 5).map((g) => g.id));
    await page.setViewportSize({ width: 1440, height: 900 });
    await openHome(page);
    const shelf = page.locator('section.shelf[aria-label="Недавно играли"]');
    await expect(page.locator('.continue-strip')).toBeVisible();
    expect((await page.locator('.continue-strip').boundingBox()).height).toBeLessThanOrEqual(421);
    const head = await shelf.locator('.shelf-head').boundingBox();
    const cover = await shelf.locator('.shelf-cover').first().boundingBox();
    expect(head.y).toBeGreaterThan(0);
    expect(cover.y + cover.height).toBeLessThanOrEqual(900);
    expect((await page.locator('section.shelf[aria-label="Что дальше"] .shelf-head').boundingBox()).y).toBeLessThan(900);
    for (const [width, height] of [[1920, 1080], [2560, 1440]]) {
      await page.setViewportSize({ width, height });
      // Прямоугольники — в точках экрана, стили — в точках вёрстки: на широком экране делим на масштаб
      await expect.poll(() => page.evaluate(() => {
        const zoom = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
        return document.querySelector('.continue-strip').getBoundingClientRect().height / zoom;
      }), { message: `${width}px` }).toBeLessThanOrEqual(421);
      const bottom = await shelf.locator('.shelf-cover').first().evaluate((el) => el.getBoundingClientRect().bottom);
      expect(bottom, `${width}px`).toBeLessThanOrEqual(height);
    }
  });

  test('кадр сцены: вертикальная обложка целиком; нет обложки — первый скриншот и его нет в ряду; нет и скриншотов — заглушка', async ({ page }) => {
    const patch = {};
    await playedOrder(page, ['Starfall_Inn'], patch);
    await page.route(/tall-cover\.svg/, (route) => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="500"><rect width="300" height="500" fill="#c9a84c"/></svg>' }));
    await openHome(page);
    const art = page.locator('.continue-cover');
    // Обычная обложка — на весь кадр (1440×900 — 4:3), без пикселизации: это картинка игры, а не пиксель-арт
    await expect(art.locator('img')).toHaveCSS('object-fit', 'cover');
    await expect(art.locator('img')).toHaveCSS('image-rendering', 'auto');
    await expect(page.locator('.continue-shot')).toHaveCount(3);
    const box = await art.boundingBox();
    expect(box.width / box.height).toBeCloseTo(4 / 3, 2);

    patch.Starfall_Inn = { cover: 'tall-cover.svg' };
    await page.reload();
    await expect(art).toHaveClass(/whole/);
    await expect(art.locator('img')).toHaveCSS('object-fit', 'contain');

    patch.Starfall_Inn = { cover: '' };
    await page.reload();
    await expect(art.locator('img')).not.toHaveAttribute('src', /tall-cover/);
    await expect(page.locator('.continue-shot')).toHaveCount(2);
    // Номера — как в окне игры: первый из оставшихся скриншотов — второй
    await page.locator('.continue-shot').first().click();
    await expect(page.locator('.lightbox-counter')).toHaveText('2 / 3');
    await page.keyboard.press('Escape');
    await expect(page.locator('.lightbox')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.modal-content')).toHaveCount(0);

    patch.Starfall_Inn = { cover: '', screens: [] };
    await page.reload();
    await expect(art.locator('.shelf-empty')).toBeVisible();
    await expect(art.locator('img')).toHaveCount(0);
    await expect(page.locator('.continue-shot')).toHaveCount(0);
  });

  test('заметка на сцене — одной строкой, сцена от неё не растёт; жанров на сцене нет', async ({ page }) => {
    const patch = {};
    await playedOrder(page, ['Starfall_Inn'], patch);
    await openHome(page);
    const stage = page.locator('.continue-strip');
    const before = (await stage.boundingBox()).height;
    patch.Starfall_Inn = { notes: 'застрял в пещере, нужен ключ\nи ещё одна строка '.repeat(20), tags: ['особый-жанр'] };
    await page.reload();
    const note = page.locator('.continue-note');
    await expect(note).toBeVisible();
    expect((await note.boundingBox()).height).toBeLessThanOrEqual(26);
    await expect(stage).not.toContainText('особый-жанр');
    expect((await stage.boundingBox()).height).toBeLessThanOrEqual(before + 26);
  });

  test('сцена с полными данными: кадр вровень с плитой, баннер целиком, длинное слово с многоточием, уровень виден, два скриншота — как три', async ({ page }) => {
    const banner = /wide-banner\.svg/;
    await page.route(banner, (route) => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="768" height="256"><rect width="768" height="256" fill="#c9a84c"/></svg>' }));
    const patch = {};
    await playedOrder(page, ['Starfall_Inn'], patch);
    await page.setViewportSize({ width: 1100, height: 900 });
    await openHome(page);
    const shots = page.locator('.continue-shot');
    await expect(shots).toHaveCount(3);
    const { screens } = (await apiGames(page)).find((g) => g.id === 'Starfall_Inn');
    patch.Starfall_Inn = {
      cover: 'wide-banner.svg',
      displayTitle: 'Очень_длинное_имя_файла_без_пробелов_'.repeat(6),
      notes: 'заметка',
      progress: { map: 'Крыша старого трактира, кухня и задний двор у самой реки', level: 12 },
    };
    await page.reload();
    const art = page.locator('.continue-cover');
    await expect(art.locator('img')).toHaveCSS('object-fit', 'contain');
    const [box, stage] = await Promise.all([art.boundingBox(), page.locator('.continue-strip').boundingBox()]);
    expect(Math.abs(box.y - stage.y) + Math.abs(box.height - stage.height)).toBeLessThanOrEqual(1);
    const three = (await shots.first().boundingBox()).width;
    patch.Starfall_Inn.screens = screens.slice(0, 2);
    await page.reload();
    await expect(shots).toHaveCount(2);
    expect(Math.abs((await shots.first().boundingBox()).width - three)).toBeLessThanOrEqual(1);
    const fits = (el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1;
    expect(await page.locator('.continue-title').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    const where = page.locator('.continue-where > span');
    await expect(where).toContainText('12');
    expect(await where.evaluate(fits)).toBe(true);
  });

  test('«Кадры» на немецком при 1100 стоят рядом с «Играть»; подпись остаётся в подсказке', async ({ page }) => {
    await playedOrder(page, ['Starfall_Inn']);
    await page.setViewportSize({ width: 1100, height: 900 });
    await openHome(page);
    await page.evaluate(() => localStorage.setItem('rpg_lang', 'de'));
    await page.reload();
    const more = page.locator('.continue-more button').first();
    await expect(more).toBeVisible();
    await expect(more).toHaveAccessibleName(/Bilder/);
    const [play, side] = await Promise.all([page.locator('.continue-btn').boundingBox(), more.boundingBox()]);
    expect(Math.abs((side.y + side.height / 2) - (play.y + play.height / 2))).toBeLessThanOrEqual(2);
    expect(side.x).toBeGreaterThanOrEqual(play.x + play.width);
  });

  test('шапка «Что дальше»: название в одну строку, вкладки не уходят под кнопки', async ({ page }) => {
    await playedOrder(page, ['Starfall_Inn']);
    await openHome(page);
    const head = page.locator('section.shelf[aria-label="Что дальше"] .shelf-head');
    for (const width of [768, 900, 1100]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => head.evaluate((el) => {
        const title = el.querySelector('.shelf-title');
        const tabs = el.querySelector('.shelf-tabs');
        const tools = el.querySelector('.shelf-tools').getBoundingClientRect();
        // Одна строка заголовка, и вкладки либо левее кнопок, либо своей строкой ниже
        const oneLine = title.getBoundingClientRect().height <= parseFloat(getComputedStyle(title).lineHeight) * 1.5;
        const box = tabs.getBoundingClientRect();
        return oneLine && (box.top >= tools.bottom - 1 || tabs.scrollWidth <= tabs.clientWidth + 1 && box.right <= tools.left + 1);
      }), { message: `${width}px` }).toBe(true);
    }
  });

  test('«Недавно играли» на 1920: шесть обложек в ряд, вровень с «Что дальше», без стрелок; заголовок вровень со сценой', async ({ page }) => {
    await playedOrder(page, (await apiGames(page)).slice(0, 7).map((g) => g.id));
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openHome(page);
    const row = page.locator('section.shelf[aria-label="Недавно играли"]');
    const covers = row.locator('.shelf-cover');
    await expect(covers).toHaveCount(6);
    const [a, b, last, next, title, stage] = await Promise.all([covers.nth(0).boundingBox(), covers.nth(1).boundingBox(), covers.nth(5).boundingBox(),
      page.locator('section.shelf[aria-label="Что дальше"] .shelf-cover').nth(5).boundingBox(), row.locator('.shelf-title').boundingBox(), page.locator('.continue-strip').boundingBox()]);
    expect(a.y).toBe(b.y);
    expect(Math.abs(last.x + last.width - (next.x + next.width))).toBeLessThanOrEqual(1);
    expect(Math.abs(title.x - stage.x)).toBeLessThanOrEqual(1);
    await expect(row.locator('.shelf-arrows')).toHaveCount(0);
  });

  test('узкое окно: панель на своём месте, ряд «Недавно играли» под сценой, страница вбок не листается', async ({ page }) => {
    await playedOrder(page, (await apiGames(page)).slice(0, 4).map((g) => g.id));
    await page.setViewportSize({ width: 900, height: 900 });
    await openHome(page);
    // Ниже 1100 поле в шапке открывает лупа: строка — часть шапки, под рядом разделов, и в потоке страницы места не занимает
    const input = await pageSearch(page);
    await expect(input).toBeVisible();
    const header = await page.locator('header').boundingBox();
    const field = await input.boundingBox();
    expect(field.y).toBeGreaterThanOrEqual(await page.locator('.main-nav').evaluate((el) => el.getBoundingClientRect().bottom) - 1);
    expect(field.y + field.height).toBeLessThanOrEqual(header.y + header.height);
    const stage = await page.locator('.continue-strip').boundingBox();
    const recent = page.locator('section.shelf[aria-label="Недавно играли"]');
    const rows = recent.locator('.shelf-card');
    const [a, b] = await Promise.all([rows.nth(0).boundingBox(), rows.nth(1).boundingBox()]);
    expect(a.y).toBeGreaterThanOrEqual(stage.y + stage.height);
    expect(a.y).toBe(b.y);
    expect(b.x).toBeGreaterThan(a.x + a.width - 1);
    await expect(recent.locator('.shelf-all')).toBeVisible();
    const shelf = await page.locator('section.shelf[aria-label="Что дальше"]').boundingBox();
    expect(shelf.y).toBeGreaterThanOrEqual(a.y + a.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test('шапка полки раскладывается по месту: в строку, под названием, значками; подписи не переносятся, ничего не наезжает', async ({ page }) => {
    await openHome(page);
    const head = page.locator('section.shelf[aria-label="Что дальше"] .shelf-head');
    for (const [width, allowed] of [[1200, ['row']], [800, ['row', 'stacked']], [600, ['row', 'stacked', 'compact']], [360, ['stacked', 'compact']]]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(async () => allowed.includes(await head.getAttribute('data-layout')), { message: `${width}px` }).toBe(true);
      // Шапка перемеряется на следующем кадре после смены ширины (ResizeObserver), и каждая полка — своим:
      // ждём, пока раскладка устоится, а не проверяем сразу
      await expect.poll(() => page.evaluate(() => {
        const out = [];
        const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
        for (const h of document.querySelectorAll('.shelf-head[data-layout]')) {
          const chips = [...h.querySelectorAll('.chip, .shelf-tab')];
          for (const c of chips) {
            const label = c.querySelector('.shelf-tab-label') || c;
            const line = parseFloat(getComputedStyle(label).lineHeight) || 20;
            if (label.getClientRects().length && label.getBoundingClientRect().height > line * 1.6) out.push(`перенос: ${c.textContent}`);
          }
          for (const tool of h.querySelectorAll('.shelf-arrow, .shelf-all')) {
            for (const c of chips) if (hit(tool.getBoundingClientRect(), c.getBoundingClientRect())) out.push(`наезжает: ${tool.textContent || tool.ariaLabel} на ${c.textContent}`);
          }
        }
        if (document.documentElement.scrollWidth > innerWidth) out.push('страница листается вбок');
        return out;
      }), { message: `${width}px` }).toEqual([]);
    }
  });

  test('«Все» у «Недавно играли» — библиотека по времени запуска; «назад» — снова главная', async ({ page }) => {
    const games = await apiGames(page);
    await openHome(page);
    await page.locator('section.shelf[aria-label="Недавно играли"] .shelf-all').click();
    await expect(page.locator('.nav-tab.active')).toContainText('Библиотека');
    await expect(page.locator('.picker.sort-order .picker-btn')).toHaveAttribute('aria-label', /Недавно играли/);
    const recent = [...games].sort((a, b) => b.lastPlayed - a.lastPlayed)[0];
    await expect(cards(page).first()).toContainText(recent.displayTitle || recent.title);
    await expect(cards(page)).toHaveCount(games.length);

    await page.goBack();
    await expect(page.locator('.nav-tab.active')).toContainText('Главная');
    await expect(page.locator('.shelf-card').first()).toBeVisible();

    // Вся библиотека — вкладка в шапке; отдельной большой кнопки внизу главной нет
    await expect(page.locator('.home-all-btn')).toHaveCount(0);
    await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
    await expect(cards(page)).toHaveCount(games.length);
  });

  test('с Главной ушли от полки внизу: «Назад» — туда же, и из Библиотеки, и из «Найти»; вкладкой — в начало', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 620 });
    await playedOrder(page, (await apiGames(page)).slice(0, 5).map((g) => g.id));
    await openHome(page);
    const y = () => page.evaluate(() => Math.round(scrollY));
    const away = async (go) => {
      await expect.poll(() => page.evaluate(() => { scrollTo({ top: 300, behavior: 'instant' }); return Math.round(scrollY); })).toBeGreaterThan(200);
      const was = await y();
      await go();
      await page.goBack();
      await expect(page.locator('.nav-tab.active')).toContainText('Главная');
      await page.waitForTimeout(300);
      expect(Math.abs(await y() - was)).toBeLessThanOrEqual(2);
    };
    await away(async () => { await page.locator('.switch-shelf .shelf-all').last().click(); await expect(cards(page).first()).toBeVisible(); });
    await away(async () => { await page.locator('.nav-tab', { hasText: 'Найти' }).click(); await expect(page.locator('.catalog-page')).toBeVisible(); });
    await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
    await expect(cards(page).first()).toBeVisible();
    await page.locator('.nav-tab', { hasText: 'Главная' }).click();
    await expect(page.locator('.switch-shelf')).toBeVisible();
    expect(await y()).toBe(0);
  });

  test('посреди захода в «Фильтрах» выбрали только жанр: свой язык, которого не трогали, после Главной на месте', async ({ page }) => {
    await openLibrary(page);
    const chip = page.locator('.lib-chips .all-chip');
    await pickLibChip(page, 'Япон');
    await expect(chip).toHaveText(['Язык: Японский']);
    const tab = (name) => page.locator('.nav-tab', { hasText: name }).click();
    await tab('Главная');
    await page.locator('section.shelf[aria-label="Недавно играли"] .shelf-all').click();
    await expect(chip).toHaveCount(0);
    await pickLibGenre(page, 'puzzle');
    await expect(chip).toHaveCount(1);
    await tab('Главная');
    await tab('Библиотека');
    await expect(chip).toHaveText([/^Жанр: /, 'Язык: Японский']);
  });

  test('«Все» и тег — разовый заход: свои порядок и статус не затираются и возвращаются, «Назад» из «Найти» ведёт в тот же заход; выбранное в нём руками — своё', async ({ page }) => {
    const games = await apiGames(page);
    const patch = { [games[1].id]: { lists: ['Вечер'] } };
    await playedOrder(page, games.slice(0, 4).map((g) => g.id), patch);
    await openLibrary(page);
    const order = page.locator('.picker.sort-order .picker-btn');
    const chip = page.locator('.status-chips .chip.active');
    const tab = (name) => page.locator('.nav-tab', { hasText: name }).click();
    const own = async () => { await expect(order).toHaveAttribute('aria-label', /По алфавиту/); await expect(chip).toContainText('Не начато'); };
    await order.click();
    await page.locator('.picker-opt', { hasText: 'По алфавиту' }).click();
    await page.locator('.status-chips .chip', { hasText: 'Не начато' }).click();
    // Два захода подряд; между ними — «Найти» и «Назад»
    await tab('Главная');
    await page.locator('section.shelf[aria-label="Недавно играли"] .shelf-all').click();
    await expect(order).toHaveAttribute('aria-label', /Недавно играли/);
    await expect(cards(page)).toHaveCount(games.length);
    await tab('Найти');
    await page.goBack();
    await expect(order).toHaveAttribute('aria-label', /Недавно играли/);
    await tab('Главная');
    const next = page.locator('section.shelf[aria-label="Что дальше"]');
    await next.locator('.shelf-tab', { hasText: 'Вечер' }).click();
    await next.locator('.shelf-all', { hasText: 'Все' }).click();
    await expect(cards(page)).toHaveCount(1);
    // Перезагрузка, «Найти» и вкладка, Главная и вкладка — своё
    await page.reload();
    await own();
    await tab('Главная');
    await next.locator('.shelf-all', { hasText: 'Все' }).click();
    await expect(cards(page)).toHaveCount(1);
    await tab('Найти');
    await tab('Библиотека');
    await own();
    // Тег из окна игры: статус в это время — «Все», и выбранный тут же порядок остаётся
    await cards(page).first().locator('.card-title').click();
    await page.locator('.tag-link').first().click();
    await expect(chip).toContainText('Все');
    await order.click();
    await page.locator('.picker-opt', { hasText: 'По моей оценке' }).click();
    // Тег сняли — заход кончился, своё возвращается сразу, а не после Главной
    await page.locator('.lib-chips .all-chip').click();
    await expect(chip).toContainText('Не начато');
    await tab('Главная');
    await tab('Библиотека');
    await expect(order).toHaveAttribute('aria-label', /По моей оценке/);
    await expect(chip).toContainText('Не начато');
    await expect(page.locator('.lib-chips .all-chip')).toHaveCount(0);
    // Подборки больше нет: запомненная, она пустой Библиотеки не оставляет
    await page.locator('.status-chips .chip', { hasText: 'Все' }).click();
    await pickLibChip(page, 'Вечер');
    await expect(cards(page)).toHaveCount(1);
    delete patch[games[1].id];
    await page.reload();
    await expect(cards(page)).toHaveCount(games.length);
    await expect(chip).toContainText('Все');
  });

  test('«Не начато»: только те, в которые ещё не играли, «Все» — библиотека с этим статусом', async ({ page }) => {
    const games = await apiGames(page);
    const fresh = games.filter((g) => !g.status && !playedReal(g));
    await openHome(page);
    const shelf = page.locator('section.shelf[aria-label="Что дальше"]');
    await shelf.locator('.shelf-tab', { hasText: 'Не начато' }).click();
    // Числа на вкладке нет — оно у статуса в библиотеке, куда ведёт «Все»
    await expect(shelf.locator('.shelf-tab.active')).toHaveText('Не начато');
    for (const name of await shelf.locator('.shelf-name').allTextContents()) {
      expect(fresh.map((g) => g.displayTitle || g.title)).toContain(name);
    }
    await shelf.locator('.shelf-all', { hasText: 'Все' }).click();
    await expect(page.locator('.status-chips .chip.active')).toContainText('Не начато');
    await expect(page.locator('.status-chips .chip.active .chip-count')).toHaveText(String(fresh.length));
    await expect(cards(page)).toHaveCount(fresh.length);
  });

  test('«Продолжить»: где остановился; скриншот — сразу просмотр, «Кадры» — окно игры прямо с галереей; «Моментов» на сцене нет', async ({ page }) => {
    // В «Продолжить» — Starfall Inn: тесты раньше запускали другие игры, а место в сейве есть у неё
    await page.route(/\/api\/games(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      const games = await res.json();
      games.find((g) => g.id === 'Starfall_Inn').lastPlayed = Date.now();
      await route.fulfill({ response: res, json: games });
    });
    await openHome(page);
    const card = page.locator('.home-continue');
    // Где остановился — место из последнего сейва и уровень
    await expect(card.locator('.continue-where')).toHaveText('Rooftop Kitchen ур. 12');
    await card.locator('.continue-shot').first().click();
    await expect(page.locator('.lightbox-counter')).toHaveText('1 / 3');
    await page.keyboard.press('Escape');
    await expect(page.locator('.lightbox')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.modal-content')).toHaveCount(0);
    await card.locator('.continue-more button', { hasText: 'Кадры' }).click();
    await expect(page.locator('.gallery')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.modal-content')).toHaveCount(0);
    // «Моменты» со сцены убраны: «Продолжить» и так берёт самый свежий, остальные — вкладка окна игры. Под названием — только
    // «наиграно», без «когда»: это и так последняя игра
    await expect(card.locator('.continue-more button')).toHaveCount(1);
    await expect(card).not.toContainText('Моменты');
    await expect(card.locator('.continue-meta-part')).toHaveCount(1);
  });

  test('«Продолжить»: кнопка так и зовётся — «Играть» значит с титула; «Где вышли» посреди сцены — реплика, на которой вышли, в подсказке кнопки', async ({ page }) => {
    await page.route(/\/api\/games(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      const games = await res.json();
      games.find((g) => g.id === 'Starfall_Inn').lastPlayed = Date.now();
      await route.fulfill({ response: res, json: games });
    });
    await page.route(/\/api\/saves\/history\/Starfall_Inn$/, (route) => route.fulfill({ json: { slots: [{ key: 'RPG File1', shot: false, versions: [], current: { at: 2000, summary: { map: 'Hall' } } }] } }));
    await page.route(/\/api\/marks\/Starfall_Inn$/, (route) => route.fulfill({ json: [{ id: 'e1', kind: 'auto', why: 'exit', mid: true, label: 'Ты опять опоздал', map: 'Hall', at: Date.now(), save: true }] }));
    await openHome(page);
    // Строки под кнопкой нет: место уже стоит под названием, а с чего продолжит — в подсказке и имени кнопки
    await expect(page.locator('.home-continue .continue-btn')).toHaveAttribute('data-tip', 'С места, где вышли: Ты опять опоздал');
    await expect(page.locator('.home-continue .continue-btn')).toHaveAccessibleName(/С места, где вышли: Ты опять опоздал/);
    await expect(page.locator('.home-continue .continue-resume')).toHaveCount(0);
    await expect(page.locator('.home-continue .continue-btn-text')).toHaveText('Продолжить');
    // Кнопка — с того же места, что и написано в подсказке
    await page.locator('.home-continue .continue-btn').click();
    await expect(page.locator('.game-frame iframe')).toHaveAttribute('src', /[?&]mark=e1(&|$)/);
  });

  test('найденные сейвы: в окне игры вопрос, «Взять» копирует (запрос с from), «Не нужно» убирает; следующий вопрос — про сейвы от прошлой копии', async ({ page }) => {
    const games = await apiGames(page);
    const id = games[0].id;
    await playedOrder(page, [id]);
    let state = { folder: { slots: 6, at: Date.UTC(2026, 10, 2) }, previous: [{ dir: 'Old_Copy', slots: 14, minutes: 92, at: Date.UTC(2026, 3, 30) }] };
    const sent = [];
    await page.route(new RegExp(`/api/saves/found/${id}$`), (route) => route.fulfill({ json: state }));
    await page.route(new RegExp(`/api/saves/found/${id}/(take|skip)$`), (route) => {
      sent.push(`${route.request().url().split('/').pop()} ${route.request().postData()}`);
      route.fulfill({ json: { success: true, slots: 6 } });
    });
    await openHome(page);
    await page.locator('.continue-open').click();
    // Вопрос — строка сообщений («Найдены сейвы»); весь вопрос с обоими ответами — по «Подробнее»
    await page.locator('.game-notice.found').getByRole('button', { name: 'Подробнее' }).click();
    const ask = page.locator('.found-saves');
    await expect(ask).toContainText('В папке игры есть сейвы, слотов: 6');
    await ask.getByRole('button', { name: 'Взять' }).click();
    expect(sent[0]).toMatch(/^take .*"from":"folder"/);
    await expect(ask).toContainText('Нашлись ваши сейвы от прошлой копии, слотов: 14');
    await ask.getByRole('button', { name: 'Не нужно' }).click();
    expect(sent[1]).toMatch(/^skip .*"from":"previous".*"dir":"Old_Copy"/);
    await expect(ask).toHaveCount(0);
  });

  test('знак Mimikin — на главную; «Продолжить» — окно игры', async ({ page }) => {
    const games = await apiGames(page);
    // Сцена — последняя игра, в которую играли по-настоящему и ещё не прошли, а не просто последний запуск
    const last = [...games].sort((a, b) => b.lastPlayed - a.lastPlayed).find((g) => playedReal(g) && !['done', 'dropped'].includes(g.status));
    await openLibrary(page);
    await page.locator('.brand').click();
    await expect(page.locator('.nav-tab.active')).toContainText('Главная');
    await page.locator('.continue-open').click();
    await expect(page.locator('#modal-title')).toHaveText(last.displayTitle || last.title);
  });

  test('H — быстро скрыть обложки и подпись вкладки, ещё раз — вернуть; в поле ввода H — просто буква', async ({ page }) => {
    await openHome(page);
    await page.keyboard.press('h');
    await expect(page.locator('.app-container')).toHaveClass(/covers-hidden/);
    await expect(page).toHaveTitle('Документы');
    await page.keyboard.press('h');
    await expect(page.locator('.app-container')).not.toHaveClass(/covers-hidden/);
    await expect(page).toHaveTitle('Mimikin');
    await page.locator('.search-box input').click();
    await page.keyboard.type('h');
    await expect(page.locator('.app-container')).not.toHaveClass(/covers-hidden/);
  });

  test('поиск с главной сразу показывает найденное в библиотеке', async ({ page }) => {
    await openHome(page);
    await page.locator('.search-box input').fill('lantern road');
    await expect(page.locator('.nav-tab.active')).toContainText('Библиотека');
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page).first()).toContainText('The Lantern Road');
  });

  test('тег в окне игры с главной открывает библиотеку с этим жанром; «назад» — снова главная', async ({ page }) => {
    const games = await apiGames(page);
    await playedOrder(page, [games.find((g) => g.title === 'The Lantern Road').id]);
    await openHome(page);
    await page.locator('.continue-open').click();
    await expect(page.locator('#modal-title')).toHaveText('The Lantern Road');
    await page.locator('.tag-link', { hasText: 'mystery' }).click();
    await expect(page.locator('.modal-content')).toHaveCount(0);
    await expect(page.locator('.nav-tab.active')).toContainText('Библиотека');
    await expect(cards(page)).toHaveCount(games.filter((g) => g.tags.includes('mystery')).length);
    await page.goBack();
    await expect(page.locator('.nav-tab.active')).toContainText('Главная');
  });
});

// Поле поиска в шапке (на компьютере в строке, ниже 1100 — лупой), «глаз» и «Добавить игру» там же. Узел один и тот же и на главной, и в библиотеке
test.describe('панель в шапке главной', () => {
  test.beforeEach(async ({ page }) => { await noHot(page); });

  // Что не так с панелью в шапке: в строке, между разделами и «⋯», ничего не потеряно. Пусто — всё верно
  const headerTrouble = (page) => page.evaluate(() => {
    const rect = (sel) => document.querySelector(sel).getBoundingClientRect();
    const header = rect('header'), nav = rect('.main-nav'), side = rect('.header-side');
    const box = rect('.header-search .search-box'), eye = rect('.header-tools .cover-toggle'), add = rect('.header-tools .upload-btn');
    const out = [];
    if (getComputedStyle(document.querySelector('.controls-zone')).display !== 'contents') out.push('панель в потоке');
    for (const [name, r] of [['поиск', box], ['глаз', eye], ['добавить', add]]) {
      if (!r.width) out.push(`${name}: не виден`);
      if (r.top < header.top || r.bottom > header.bottom) out.push(`${name}: не в строке шапки`);
      if (r.left < nav.right) out.push(`${name}: на разделах`);
    }
    if (box.right > side.left) out.push('поиск: на кнопках шапки');
    if (box.right > eye.left || eye.right > add.left) out.push('наезжают друг на друга');
    if (box.width < 110) out.push(`поле ${box.width}`);
    if (document.documentElement.scrollWidth > innerWidth) out.push('страница листается вбок');
    return out;
  });

  test('в строке шапки на трёх языках и любой ширине от 1100; ниже 1100 — за лупой, в панели только кнопки', async ({ page }) => {
    await openHome(page);
    for (const lang of ['ru', 'en', 'de']) {
      await page.evaluate((code) => localStorage.setItem('rpg_lang', code), lang);
      await page.reload();
      await expect(page.locator('.shelf-card').first()).toBeVisible();
      for (const width of [1100, 1201, 1440, 2560]) {
        await page.setViewportSize({ width, height: 900 });
        await expect.poll(() => headerTrouble(page), { message: `${lang} ${width}px` }).toEqual([]);
      }
    }
    // Значок загрузок и прочее справа в шапке отнимают место: поле уступает, а не наезжает
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.addStyleTag({ content: ".header-side::before { content: ''; width: 180px; }" });
    await expect.poll(() => headerTrouble(page)).toEqual([]);
    // «Добавить игру» — значком рядом с глазом на любой ширине: слово — в имени кнопки и подсказке
    await page.addStyleTag({ content: ".header-side::before { width: 0; }" });
    for (const width of [1100, 1440, 2560]) {
      await page.setViewportSize({ width, height: 900 });
      const add = page.locator('.header-tools .upload-btn');
      // Язык после цикла выше — последний из трёх (немецкий)
      await expect(add).toHaveAccessibleName(/^(Добавить игру|Add game|Spiel hinzufügen)$/);
      await expect(add).toHaveText('');
      const [a, eye] = await Promise.all([add.boundingBox(), page.locator('.header-tools .cover-toggle').boundingBox()]);
      expect(Math.abs(a.width - eye.width), `${width}px`).toBeLessThanOrEqual(1);
      expect(Math.abs(a.height - eye.height), `${width}px`).toBeLessThanOrEqual(1);
    }

    // Ниже 1100 поля в строке нет, пока не нажата лупа
    await page.setViewportSize({ width: 1099, height: 900 });
    const zone = page.locator('.controls-zone');
    await expect(page.locator('.header-find-btn')).toBeVisible();
    await expect(page.locator('.header-search input')).toBeHidden();
    // Главная: кнопок в панели нет, она не рисует ящик на любой ширине
    await expect(zone).toHaveCSS('display', 'contents');
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(zone).toHaveCSS('display', 'contents');
    await expect(page.locator('.header-find-btn')).toBeHidden();
    // Вторая вкладка — «Библиотека» на любом языке: поле остаётся в шапке, а «Фильтры» и «Порядок» стоят в ряду над играми
    await page.locator('.nav-tab').nth(1).click();
    await expect(zone).toHaveCSS('display', 'contents');
    await expect(page.locator('.header-search input')).toBeVisible();
    await expect(page.locator('.lib-actions .sort-order')).toBeVisible();
    // Ниже 1100 поле — за лупой, а «Фильтры» и «Порядок» по-прежнему в ряду над играми: на любой ширине один и тот же верх Библиотеки
    await page.setViewportSize({ width: 1099, height: 900 });
    await expect(page.locator('.header-search input')).toBeHidden();
    await expect(zone).toHaveCSS('display', 'contents');
    // «Порядок» стоит в ряду рядом с «Фильтры», как в «Найти»; окошко «Фильтров» его в себя не берёт
    await expect(page.locator('.lib-actions .sort-order')).toBeVisible();
    await page.locator('.lib-actions .filters-toggle').click();
    await expect(page.locator('.find-fpop')).toBeVisible();
    await expect(page.locator('.find-fpop .sort-order')).toHaveCount(0);
  });

  test('прокрутка учитывает, что кнопок над сценой нет: --sticky-total без панели, тени прилипшей панели нет — на главной; в библиотеке от 1100 так же', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 500 });
    await openHome(page);
    const total = () => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sticky-total')));
    const headerHeight = await page.locator('header').evaluate((el) => el.offsetHeight);
    await expect.poll(total).toBe(headerHeight + 12);
    // Прокрутка — внутри ожидания: полки ниже первой карточки дорисовываются позже, и на высоте 500 страница сперва
    // бывает короче окна — одно scrollTo тогда ничего не делает, и scrollY навсегда 0
    await expect.poll(() => page.evaluate(() => { window.scrollTo(0, 200); return window.scrollY; })).toBeGreaterThan(0);
    await page.waitForTimeout(100);
    expect(await page.locator('.controls-zone').getAttribute('data-stuck')).toBe('');
    await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
    // Поиск Библиотеки тоже в шапке, а кнопки стоят в ряду над играми: сверху закрыта одна шапка, панели под ней нет
    await expect.poll(total).toBe(headerHeight + 12);
    await page.locator('.nav-tab', { hasText: 'Главная' }).click();
    await expect.poll(total).toBe(headerHeight + 12);
  });

  test('поиск с главной: набор уводит в библиотеку, поле то же, фокус и текст на месте', async ({ page }) => {
    await openHome(page);
    const input = page.locator('.search-box input');
    await input.evaluate((el) => { window.__searchNode = el; });
    await input.click();
    await page.keyboard.type('lantern', { delay: 30 });
    await expect(page.locator('.nav-tab.active')).toContainText('Библиотека');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('lantern');
    await page.keyboard.type(' road');
    await expect(input).toHaveValue('lantern road');
    expect(await input.evaluate((el) => el === window.__searchNode)).toBe(true);
    await expect(cards(page)).toHaveCount(1);
    // Поиск Библиотеки — там же, в строке шапки, на месте поиска Главной
    const header = await page.locator('header').boundingBox();
    expect((await input.boundingBox()).y + (await input.boundingBox()).height).toBeLessThanOrEqual(header.y + header.height);
    // «/» с главной — в то же поле
    await page.locator('.nav-tab', { hasText: 'Главная' }).click();
    await page.locator('.search-clear').click();
    await page.locator('body').click({ position: { x: 4, y: 500 } });
    await page.keyboard.press('/');
    await expect(input).toBeFocused();
  });

  test('окна закрывают поле в шапке; загрузка на главной показывается как раньше', async ({ page }) => {
    // Кубик «Во что поиграть?» — когда есть не начатая игра и во что-то уже играли
    const games = await apiGames(page);
    await playedOrder(page, [games[0].id]);
    await openHome(page);
    // Что лежит поверх середины поля поиска
    const onTop = () => page.locator('.search-box input').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('header');
    });
    expect(await onTop()).toBe(true);
    await page.locator('.continue-open').click();
    await expect(page.locator('.modal-content')).toBeVisible();
    await expect.poll(onTop).toBe(false);
    await page.keyboard.press('Escape');
    await expect(page.locator('.modal-content')).toHaveCount(0);
    await expect.poll(onTop).toBe(true);
    await page.locator('.shelf-random').click();
    await expect(page.locator('.play-pick')).toBeVisible();
    await expect.poll(onTop).toBe(false);
    await page.keyboard.press('Escape');
    await expect(page.locator('.play-pick')).toHaveCount(0);
    // Плашка загрузки и выбор файла живут в той же панели
    await page.route(/\/api\/games\/upload\/start$/, (route) => {
      const { name, size } = route.request().postDataJSON();
      return route.fulfill({ json: { id: name, state: 'processing', received: size, size } });
    });
    await page.route(/\/api\/games\/upload\/status\?/, (route) => {
      const id = new URL(route.request().url()).searchParams.get('id');
      return route.fulfill({ json: { id, state: 'processing', step: 'extract', received: 1, size: 1 } });
    });
    await page.locator('.controls-zone input[type=file]').setInputFiles([{ name: 'Shown.zip', mimeType: 'application/octet-stream', buffer: Buffer.from('x') }]);
    const bar = page.locator('.tb');
    await expect(bar).toBeVisible();
    const box = await bar.boundingBox();
    expect(box.y + box.height).toBeGreaterThan(890);
    expect(box.width).toBeGreaterThan(300);
    // У владельца «Добавить игру» — меню: «Файлы или архив» открывает тот же выбор файлов
    await page.locator('.upload-btn').click();
    const chooser = page.waitForEvent('filechooser');
    await page.locator('.add-pop button.header-menu-item').first().click();
    await chooser;
  });
});

test.describe('заметки и подборки', () => {
  test('заметка сохраняется сама, видна снова и находится поиском; закрыли сразу после набора — не пропала', async ({ page }) => {
    await openLibrary(page);
    await cards(page).first().locator('.card-title').click();
    await openMine(page);
    // Пустая заметка свёрнута в кнопку; нажатие открывает поле с курсором
    await expect(page.locator('#game-notes-text')).toHaveCount(0);
    await page.locator('.game-notes-add').click();
    const box = page.locator('#game-notes-text');
    await expect(box).toBeFocused();
    await box.fill('застрял в пещере, нужен ключ');
    await page.keyboard.press('Escape');
    await expect(page.locator('#game-notes-text')).toHaveCount(0);
    await expect.poll(async () => (await apiGames(page)).filter((g) => g.notes === 'застрял в пещере, нужен ключ').length).toBe(1);
    await page.getByPlaceholder('Название или тег').fill('пещере');
    await expect(cards(page)).toHaveCount(1);
    await cards(page).first().locator('.card-title').click();
    await openMine(page);
    await expect(page.locator('#game-notes-text')).toHaveValue('застрял в пещере, нужен ключ');
    await page.locator('#game-notes-text').fill('');
    await page.locator('#game-notes-text').blur();
    await expect.poll(async () => (await apiGames(page)).filter((g) => g.notes).length).toBe(0);
  });

  test('подборка: создать в окне игры, фильтр и вкладка на главной, переименовать и удалить; игры остаются', async ({ page }) => {
    await openLibrary(page);
    const total = await cards(page).count();
    await openFilters(page);
    await expect(page.locator('.find-fgroup legend', { hasText: 'Подборки' })).toHaveCount(0);
    await closeFilters(page);
    for (const n of [0, 1]) {
      await cards(page).nth(n).locator('.card-title').click();
      await openMine(page);
      await page.locator('.game-list-add').click();
      await page.locator('.game-list-new input').fill(n ? 'на вечер' : 'На вечер');
      await page.keyboard.press('Enter');
      await expect(page.locator('.game-list-name')).toHaveText('На вечер');
      await page.keyboard.press('Escape');
      await expect(page.locator('.game-list-panel')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(page.locator('.game-lists')).toHaveCount(0);
    }
    await expect.poll(async () => (await apiGames(page)).filter((g) => g.lists?.includes('На вечер')).length).toBe(2);
    // Имя в окне игры ведёт в библиотеку с этой подборкой
    await cards(page).first().locator('.card-title').click();
    await openMine(page);
    await page.locator('.game-list-name').first().click();
    await expect(cards(page)).toHaveCount(2);
    await expect(page.locator('.list-bar strong')).toHaveText('На вечер');
    // Вкладка на главной, «Все» — та же подборка
    await page.locator('.nav-tab', { hasText: 'Главная' }).click();
    await page.locator('.shelf-tabs button', { hasText: 'На вечер' }).click();
    // Только полка «Что дальше»: выше неё — ряд «Недавно играли» со своими карточками и своим «Все»
    const next = page.locator('section.shelf[aria-label="Что дальше"]');
    await expect(next.locator('.shelf-card')).toHaveCount(2);
    await next.locator('.shelf-all', { hasText: 'Все' }).click();
    await expect(page.locator('.list-bar strong')).toHaveText('На вечер');
    // Переименовать: фильтр идёт за новым именем
    await page.locator('.list-bar .tag-reset', { hasText: 'Переименовать' }).click();
    await page.locator('.list-bar input').fill('Выходные');
    // Экран меняется сразу, запись идёт следом: перезагрузка раньше неё оборвала бы переименование
    const renamed = page.waitForResponse(/\/api\/games\/lists\/change/);
    await page.keyboard.press('Enter');
    await expect(page.locator('.list-bar strong')).toHaveText('Выходные');
    await expect(cards(page)).toHaveCount(2);
    await renamed;
    // «Все» с Главной — разовый заход: после перезагрузки Библиотека такая, какой её оставил человек. Выбранная в «Фильтрах» — помнится
    await page.reload();
    await expect(cards(page)).toHaveCount(total);
    await pickLibChip(page, 'Выходные');
    await page.reload();
    await expect(page.locator('.list-bar strong')).toHaveText('Выходные');
    // Убрать игру крестиком
    await cards(page).first().locator('.card-title').click();
    await openMine(page);
    await page.locator('.game-list-off').click();
    await expect(page.locator('.game-list-chip')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(cards(page)).toHaveCount(1);
    // Удалить: с вопросом, игры на месте, фильтр снят
    await page.locator('.list-bar .tag-reset', { hasText: 'Удалить подборку' }).click();
    await page.locator('.confirm-box button', { hasText: 'Удалить подборку' }).click();
    await expect(page.locator('.list-bar')).toHaveCount(0);
    await expect(cards(page)).toHaveCount(total);
    await openFilters(page);
    await expect(page.locator('.find-fgroup legend', { hasText: 'Подборки' })).toHaveCount(0);
    await closeFilters(page);
    await expect.poll(async () => (await apiGames(page)).filter((g) => g.lists?.length).length).toBe(0);
  });
});

test.describe('подборки: края', () => {
  test('подборка «all» работает как обычная; выбранная и удалённая не оставляет пустой библиотеки; сервер отказал — откат и сообщение', async ({ page }) => {
    await openLibrary(page);
    const total = await cards(page).count();
    const id = (await apiGames(page))[0].id;
    await page.request.post(`/api/games/${encodeURIComponent(id)}/meta`, { data: { lists: ['all'] } });
    await page.evaluate(() => localStorage.setItem('rpg_shelf', 'list:all'));
    await page.reload();
    await page.locator('.nav-tab', { hasText: 'Главная' }).click();
    await expect(page.locator('.shelf-tab.active')).toContainText('all');
    await page.locator('section.shelf[aria-label="Что дальше"] .shelf-all', { hasText: 'Все' }).click();
    await expect(cards(page)).toHaveCount(1);
    await expect(page.locator('.list-bar strong')).toHaveText('all');
    // Сервер отказал: подборка на месте, сказано об этом
    await page.route('**/api/games/lists/change', (route) => route.fulfill({ status: 500, json: { error: 'x' } }));
    await page.locator('.list-bar .tag-reset', { hasText: 'Удалить подборку' }).click();
    await page.locator('.confirm-box button', { hasText: 'Удалить подборку' }).click();
    await expect(page.locator('.toast.show')).toContainText('Не удалось изменить подборку');
    await expect(page.locator('.list-bar strong')).toHaveText('all');
    await expect(cards(page)).toHaveCount(1);
    await page.unroute('**/api/games/lists/change');
    // Подборку убрали мимо этой вкладки: после перезагрузки — вся библиотека, на главной первая вкладка, без падения
    await page.request.post('/api/games/lists/change', { data: { from: 'all' } });
    await page.reload();
    await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
    await expect(cards(page)).toHaveCount(total);
    await expect(page.locator('.list-bar')).toHaveCount(0);
    await page.locator('.nav-tab', { hasText: 'Главная' }).click();
    await expect(page.locator('.shelf-tab.active')).toBeVisible();
  });
});

test.describe('библиотека', () => {
  test('все игры сеткой, статусы — только здесь', async ({ page }) => {
    const games = await apiGames(page);
    await openLibrary(page);
    await expect(cards(page)).toHaveCount(games.length);
    await expect(page.locator('.status-chips')).toBeVisible();
    await expect(page.locator('.shelves')).toHaveCount(0);
    await page.locator('.nav-tab', { hasText: 'Главная' }).click();
    await expect(page.locator('.status-chips')).toHaveCount(0);
    await expect(page.locator('.controls-zone .picker')).toHaveCount(0);
  });

  test('поиск по названию и по тегу, крестик очищает', async ({ page }) => {
    const games = await apiGames(page);
    await openLibrary(page);
    const search = page.locator('.search-box input');
    // «lantern road», а не «lantern»: у студии трёх игр Little Lantern поиск теперь находит и её
    await search.fill('lantern road');
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page).first()).toContainText('The Lantern Road');
    // Строки «Показано N из M» нет, пока показано всё: она нужна, только когда игры догружаются
    await expect(page.locator('.library-info')).toHaveCount(0);
    // Полок главной в библиотеке нет
    await expect(page.locator('.shelves')).toHaveCount(0);

    await search.fill('puzzle');
    await expect(cards(page)).toHaveCount(games.filter((g) => g.tags.includes('puzzle')).length);

    await page.locator('.search-clear').click();
    await expect(search).toHaveValue('');
    await expect(cards(page)).toHaveCount(games.length);
  });

  test('чипы статусов: на каждом — сколько игр он покажет, с учётом поиска', async ({ page }) => {
    const games = await apiGames(page);
    await openLibrary(page);
    for (const [label, status] of [['Пройдено', 'done'], ['В планах', 'wish'], ['Брошено', 'dropped']]) {
      const chip = page.locator('.status-chips .chip', { hasText: label });
      const count = games.filter((g) => g.status === status).length;
      await expect(chip.locator('.chip-count')).toHaveText(String(count));
      await chip.click();
      await expect(cards(page)).toHaveCount(count);
    }
    const all = page.locator('.status-chips .chip', { hasText: 'Все' });
    await expect(all.locator('.chip-count')).toHaveText(String(games.length));
    await all.click();
    await expect(cards(page)).toHaveCount(games.length);
    await page.locator('.search-box input').fill('puzzle');
    await expect(all.locator('.chip-count')).toHaveText(String(games.filter((g) => g.tags.includes('puzzle')).length));
  });

  test('жанры в «Фильтрах»: разделы с числами, частые первыми, выбор и «Все жанры» снимаются тем же нажатием', async ({ page }) => {
    await stubLibraryGenres(page);
    const games = await apiGames(page);
    await openLibrary(page);
    await openFilters(page);
    const genre = page.locator('.lib-genre');
    // Тегов больше пятнадцати — раздел за разделом, закрытые, с числом тегов; строк пока нет
    const heads = genre.locator('.tgrp-head');
    await expect(heads).toHaveText([/Сцены\s*8/, /Персонажи\s*4/, /Одежда\s*3/, /Место\s*3/, /Прочее\s*\d+/]);
    await expect(genre.locator('.tag-row')).toHaveCount(0);
    await heads.first().click();
    await expect(genre.locator('.tag-row')).toHaveCount(8);
    // Выбор жанра: игры отобраны, строка с галочкой, в шапке раздела золотое число
    await genre.locator('.tag-row-main', { hasText: /^festival/ }).click();
    await expect(cards(page)).toHaveCount(3);
    await expect(genre.locator('.tag-row.on')).toHaveCount(1);
    await expect(heads.first().locator('.tgrp-sel')).toHaveText('1');
    // Ещё раз по нему — жанр снят
    await genre.locator('.tag-row-main', { hasText: /^festival/ }).click();
    await expect(cards(page)).toHaveCount(games.length);
    // Поиск — один плоский список, у строки тихо подписан раздел
    await genre.locator('.search-box input').fill('nun');
    await expect(heads).toHaveCount(0);
    await expect(genre.locator('.tag-row')).toHaveCount(1);
    await expect(genre.locator('.tag-row .tgrp-cat')).toHaveText('Персонажи');
  });

  test('сортировка по алфавиту и фильтр по языку', async ({ page }) => {
    const japanese = (await apiGames(page)).filter((g) => g.textLang?.langs?.includes('ja'));
    await openLibrary(page);
    await page.locator('.picker.sort-order .picker-btn').click();
    await page.locator('.picker-opt', { hasText: 'По алфавиту' }).click();
    // По алфавиту языка интерфейса: в русском кириллица идёт раньше латиницы
    await expect(cards(page).first()).toContainText('Кристальный прилив');
    const sorted = await titles(page);
    expect(sorted).toEqual([...sorted].sort(new Intl.Collator('ru').compare));

    await pickLibChip(page, 'Япон');
    await expect(cards(page)).toHaveCount(japanese.length);
    // Японское название библиотека показывает латиницей из имени папки, если оно есть
    await expect(cards(page).first()).toContainText(japanese[0].displayTitle);
  });

  test('поиск находит и студию: «Moon Studio» — её игры, а не «Ничего не найдено»', async ({ page }) => {
    const byStudio = (await apiGames(page)).filter((g) => g.developer === 'Moon Studio');
    expect(byStudio.length).toBeGreaterThan(0);
    await openLibrary(page);
    await page.locator('.search-box input').fill('moon studio');
    await expect(cards(page)).toHaveCount(byStudio.length);
    await expect(cards(page).filter({ hasText: 'Starfall Inn' })).toHaveCount(1);
  });

  test('сортировка и жанр переживают новую вкладку; поиск — нет', async ({ page }) => {
    const games = await apiGames(page);
    await openLibrary(page);
    await page.locator('.picker.sort-order .picker-btn').click();
    await page.locator('.picker-opt', { hasText: 'По алфавиту' }).click();
    await pickLibGenre(page, 'puzzle');
    await page.locator('.search-box input').fill('inn');
    // Новая вкладка того же браузера: localStorage общий, sessionStorage — свой
    const second = await page.context().newPage();
    await openLibrary(second);
    await expect(second.locator('.picker.sort-order .picker-btn')).toHaveAttribute('aria-label', /По алфавиту/);
    await expect(second.locator('.search-box input')).toHaveValue('');
    const puzzles = games.filter((g) => g.tags.includes('puzzle'));
    await expect(second.locator('.library > .game-card')).toHaveCount(puzzles.length);
    const sorted = await second.locator('.library > .game-card .card-title').allTextContents();
    expect(sorted).toEqual([...sorted].sort(new Intl.Collator('ru').compare));
    await second.close();
  });

  test('язык не как у большинства игр — значок на карточке', async ({ page }) => {
    await openLibrary(page);
    await expect(cards(page).filter({ hasText: 'Кристальный прилив' }).locator('.card-lang')).toHaveText('RU');
    await expect(cards(page).filter({ hasText: 'Starfall Inn' }).locator('.card-lang')).toHaveCount(0);
  });

  test.describe('планшет', () => {
    test.use({ viewport: { width: 834, height: 1112 } });

    test('панель — «Фильтры» и «Порядок» в одну строку, «Добавить игру» — в меню', async ({ page }) => {
      await openLibrary(page);
      await expect(page.locator('.filters-toggle')).toBeVisible();
      await expect(page.locator('.sort-order')).toBeVisible();
      await expect(page.locator('.upload-btn')).toBeHidden();
      await expect(page.locator('.find-fpop')).toHaveCount(0);
      await page.locator('.filters-toggle').click();
      await expect(page.locator('.find-fpop .lib-genre')).toBeVisible();
      await page.keyboard.press('Escape');
      await page.locator('.header-menu-btn').click();
      await expect(page.locator('.header-menu-item', { hasText: 'Добавить игру' })).toBeVisible();
    });
  });
});

test.describe('списки панели', () => {
  test('золотая рамка у кнопки списка — пока он открыт; после клика мышью и закрытия её нет', async ({ page }) => {
    await noHot(page);
    await openLibrary(page);
    const btn = page.locator('.picker.sort-order .picker-btn');
    const line = () => btn.evaluate((el) => getComputedStyle(el).borderTopColor);
    const idle = await line();
    await btn.click();
    await expect(btn).toHaveAttribute('aria-expanded', 'true');
    await expect(btn).toHaveClass(/open/);
    await expect.poll(line).not.toBe(idle);
    const open = await line();
    await btn.click();
    await expect(btn).toHaveAttribute('aria-expanded', 'false');
    // Кнопка в фокусе (мышь), но золото ушло: оно только для открытого списка. Мышь ещё над кнопкой — рамка наведения (латунь .6),
    // не прежняя и не золото открытого списка
    await expect(btn).toBeFocused();
    await expect(btn).not.toHaveClass(/open/);
    await expect.poll(line).not.toBe(open);
    expect(await line()).toMatch(/^rgba\(201, 168, 76, 0\.[36]\)$/);
  });

  test('«Фильтры» на 1440: ряд над играми — «Фильтры» и «Порядок» рядом; окошко под кнопкой без списков внутри; число считает и подборку; после перезагрузки окошко закрыто, выбор остался', async ({ page }) => {
    await noHot(page);
    await page.route(/\/api\/games(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      const json = (await res.json()).map((g, i) => ({ ...g, lists: i < 2 ? ['Моя'] : [] }));
      return route.fulfill({ response: res, json });
    });
    await openLibrary(page);
    const toggle = page.locator('.lib-actions .filters-toggle');
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).not.toHaveClass(/active/);
    // Закрыто: в шапке поиск, над играми «Фильтры» и сортировка одним рядом; жанров, языков и подборок нет
    await expect(page.locator('.find-fpop')).toHaveCount(0);
    await expect(page.locator('.lib-actions .sort-order')).toBeVisible();
    const tops = await page.evaluate(() => ['.filters-toggle', '.sort-order'].map((q) => document.querySelector(`.lib-actions ${q}`).getBoundingClientRect().top));
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(12);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const pop = page.locator('.find-fpop');
    await expect(pop.locator('.lib-genre')).toBeVisible();
    await expect(pop.locator('.find-fgroup legend', { hasText: 'Подборки' })).toBeVisible();
    // Окошко — под кнопкой, а не в ряду; сортировка осталась в ряду, один экземпляр; выпадающих списков внутри нет
    const [row, actions] = await page.evaluate(() => ['.find-fpop', '.lib-actions'].map((q) => document.querySelector(q).getBoundingClientRect()).map((r) => [r.top, r.bottom]));
    expect(row[0]).toBeGreaterThanOrEqual(actions[1] - 1);
    await expect(page.locator('.sort-order')).toHaveCount(1);
    await expect(pop.locator('.picker')).toHaveCount(0);
    // Нажатие мимо только закрывает окошко: игра, оказавшаяся под курсором, не открывается
    const under = await page.locator('.library > .game-card').first().boundingBox();
    await page.mouse.click(under.x + 20, under.y + 40);
    await expect(pop).toHaveCount(0);
    await expect(page.locator('#modal-title')).toHaveCount(0);
    await toggle.click();
    await pop.locator('.find-fchips .chip', { hasText: 'Моя' }).click();
    await expect(page.locator('.library > .game-card')).toHaveCount(2);
    await expect(toggle.locator('.filters-count')).toHaveText('1');
    await expect(toggle).toHaveClass(/active/);
    await page.reload();
    await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
    // Выбор помнится, окошко закрыто
    await expect(page.locator('.find-fpop')).toHaveCount(0);
    await expect(page.locator('.lib-actions .filters-toggle .filters-count')).toHaveText('1');
    await expect(page.locator('.library > .game-card')).toHaveCount(2);
  });

  test('«Фильтры» не наезжают друг на друга: поле жанров, разделы и список — каждый на своём месте, поле поиска не прыгает', async ({ page }) => {
    await stubLibraryGenres(page);
    await openLibrary(page);
    await openFilters(page);
    const genre = page.locator('.lib-genre');
    const box = (loc) => loc.boundingBox();
    const legend = await box(genre.locator('legend'));
    const search = await box(genre.locator('.search-box'));
    const list = await box(genre.locator('.lib-genre-list'));
    expect(search.y).toBeGreaterThanOrEqual(legend.y + legend.height - 1);
    expect(list.y).toBeGreaterThanOrEqual(search.y + search.height - 1);
    // Окошко содержит свой список целиком
    const pop = await box(page.locator('.find-fpop'));
    expect(list.y + list.height).toBeLessThanOrEqual(pop.y + pop.height + 1);
    expect(list.x).toBeGreaterThanOrEqual(pop.x);
    expect(list.x + list.width).toBeLessThanOrEqual(pop.x + pop.width + 1);
    // Ввод в поле не двигает ни поле, ни окошко
    await genre.locator('.search-box input').fill('pu');
    const search2 = await box(genre.locator('.search-box'));
    const pop2 = await box(page.locator('.find-fpop'));
    expect(Math.abs(search2.y - search.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(pop2.y - pop.y)).toBeLessThanOrEqual(1);
    // Несуществующий жанр — тихая строка вместо списка
    await genre.locator('.search-box input').fill('нет-такого-жанра');
    await expect(genre.locator('.tag-none')).toBeVisible();
  });

  // Панель тегов большой библиотеки — тысячи строк: все сразу делали каждый выбор секундным
  for (const width of [1600, 2560]) test(`окошко «Фильтры» и панель тегов картинок — ровно под кнопкой, ${width} точек`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await stubLibraryGenres(page);
    const tags = Array.from({ length: 500 }, (_, i) => `tag_${i}`);
    const row = tags.flatMap((_, i) => [i, 500 - i]);
    const ids = (await (await page.request.get('/api/games')).json()).map((g) => g.id);
    await page.route(/\/api\/pictures\/status/, (route) => route.fulfill({ json: { state: 'off', analysis: { on: false, state: 'off' }, tagged: true } }));
    await page.route(/\/api\/pictures\/games$/, (route) => route.fulfill({ json: { covered: ids.length, tags, games: Object.fromEntries(ids.map((id) => [id, row])) } }));
    await openLibrary(page);
    const edges = async (l) => { const b = await l.boundingBox(); return [Math.round(b.x), Math.round(b.x + b.width)]; };
    const near = (a, b) => expect(Math.abs(a[0] - b[0]) <= 1 && Math.abs(a[1] - b[1]) <= 1, `${a} и ${b}`).toBe(true);
    // Строку не режет низ списка: последняя видимая кончается вместе с ним
    const cut = (list) => list.evaluate((l) => {
      const end = l.getBoundingClientRect().bottom - parseFloat(getComputedStyle(l).paddingBottom) * (l.getBoundingClientRect().height / l.offsetHeight);
      return [...l.children].filter((c) => { const r = c.getBoundingClientRect(); return r.top < end - 1 && r.bottom > end + 1; }).length;
    });
    // Окошко «Фильтры» — под кнопкой, список жанров внутри него не режется краем посреди строки
    const button = page.locator('.lib-actions .filters-toggle');
    await openFilters(page);
    await page.locator('.lib-genre .tgrp-head').first().click();
    expect(await cut(page.locator('.lib-genre-list'))).toBe(0);
    // Справа от «Фильтров» ещё два значка, и окошко шире кнопки: оно раскрывается влево, правый край — по правому краю кнопки
    near([(await edges(page.locator('.find-fpop')))[1], 0], [(await edges(button))[1], 0]);
    // «Что на картинках»: окошко закрывается, список тегов встаёт под ту же кнопку «Фильтры»
    await page.locator('.lib-fpics').click();
    await expect(page.locator('.find-fpop')).toHaveCount(0);
    const panel = page.locator('.tag-panel');
    const rows = panel.locator('.tag-row');
    // Все пятьсот «tag_N» неизвестны разметке — лежат одним разделом «Прочее»; открываем его (шапка занимает одну из 120 записей)
    await panel.locator('.tgrp-head').click();
    await expect(rows.first()).toBeVisible();
    const before = await edges(button);
    near([(await edges(panel))[0], 0], [before[0], 0]);
    await expect(rows).toHaveCount(119);
    await rows.first().locator('.tag-row-main').click();
    await expect(rows.first()).toHaveClass(/on/);
    // Сортировка на месте и выключена, пока панель открыта; на «Фильтры» прибавилось число — кнопка шире, панель идёт за её левым краем; низ снова целый
    await expect(page.locator('.sort-order button')).toBeDisabled();
    await expect(button.locator('.filters-count')).toHaveText('1');
    await expect.poll(async () => Math.abs((await edges(panel))[0] - (await edges(button))[0])).toBeLessThanOrEqual(1);
    expect(await cut(panel.locator('.tag-list'))).toBe(0);

    await panel.locator('.tag-list').evaluate((l) => { l.scrollTop = l.scrollHeight; });
    await expect(rows).toHaveCount(239);
    // Поиск находит и тег, которого ещё нет на экране
    await panel.locator('input').fill('tag 480');
    await expect(rows.filter({ hasText: /tag.480/ })).toHaveCount(1);
  });
});
