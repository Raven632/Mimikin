import { test, expect, openHome, openLibrary, openViewRow, imagesLoaded } from '../fixtures.js';
import { LONG, LATIN, stubTitles, gridRows } from './library-rows.helpers.js';

// Вид библиотеки: шапка, четыре вида, размер. Главное условие владельца: первый ряд виден целиком, крутить ради него не нужно
const firstFits = async (page) => {
  const { bottom, height } = await page.evaluate(() => ({ bottom: document.querySelector('.library .game-card').getBoundingClientRect().bottom, height: innerHeight }));
  expect(bottom).toBeLessThanOrEqual(height);
};

test('библиотека: первый ряд виден целиком и в низком окне, и в обычном', async ({ page }) => {
  await openLibrary(page);
  for (const [width, height] of [[1000, 533], [1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    // Пересчёт идёт по изменению окна: ждём, пока сетка догонит
    await expect.poll(async () => page.evaluate(() => document.querySelector('.library .game-card').getBoundingClientRect().bottom <= innerHeight)).toBe(true);
    await firstFits(page);
  }
});

test('библиотека: вид переключается и запоминается, карточка открывает игру в любом виде', async ({ page }) => {
  await openLibrary(page);
  const library = page.locator('.library');
  const view = page.locator('.g-view');
  await expect(library).toHaveClass(/look-grid/);
  for (const [name, cls] of [['Описание', /look-feat/], ['Список', /look-list/], ['Стена', /look-wall/]]) {
    await openViewRow(page);
    await view.getByRole('button', { name, exact: true }).click();
    await expect(library).toHaveClass(cls);
    // Выбор вида закрывает окошко, а значок «Вид» называет текущий вид в aria-label
    await expect(page.locator('.look-row')).toHaveCount(0);
    await expect(page.locator('.look-btn[aria-expanded]')).toHaveAttribute('aria-label', new RegExp(`: ${name}$`));
    await openViewRow(page);
    await expect(view.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(library.locator('.game-card').first()).toBeVisible();
  }
  await page.reload();
  await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
  await expect(page.locator('.library')).toHaveClass(/look-wall/);
  // Окошко каждый раз закрыто, а сам вид помнится
  await expect(page.locator('.look-row')).toHaveCount(0);
  // Мимо «Играть» в середине плитки: у стены карточка — только обложка
  await page.locator('.library .game-card').first().click({ position: { x: 12, y: 12 } });
  await expect(page.locator('#modal-title')).toBeVisible();
});

test('библиотека: «Вид» открывает окошко под значком поверх игр, Escape и нажатие мимо закрывают, фокус возвращается на значок', async ({ page }) => {
  await openLibrary(page);
  const btn = page.locator('.look-btn[aria-expanded]');
  await expect(btn).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.look-row')).toHaveCount(0);
  // Отдельных кнопок «Вид» и «Выбрать» в ряду нет — одна кнопка-значок
  await expect(page.locator('.look-seg, .look-select')).toHaveCount(0);
  const top = () => page.locator('.library .game-card').first().evaluate((el) => el.getBoundingClientRect().top);
  const before = await top();
  await btn.click();
  await expect(btn).toHaveAttribute('aria-expanded', 'true');
  const pop = page.locator('.find-fpop.lib-vpop');
  await expect(pop).toBeVisible();
  await expect(pop).toHaveAttribute('role', 'dialog');
  // Окошко — поверх игр, а не в потоке: сетка не сдвинулась; правый край — по правому краю значка, в экране
  expect(await top()).toBe(before);
  const [p, b] = await Promise.all([pop.boundingBox(), btn.boundingBox()]);
  expect(Math.abs(p.x + p.width - (b.x + b.width))).toBeLessThanOrEqual(1);
  expect(p.x + p.width).toBeLessThanOrEqual(1440);
  expect(p.y).toBeGreaterThanOrEqual(b.y + b.height);
  // Выбор размера не закрывает окошко; Escape — закрывает, и фокус на значке
  const row = page.locator('.look-row');
  await row.getByRole('button', { name: 'Крупнее', exact: true }).click();
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Крупнее', exact: true }).focus();
  await page.keyboard.press('Escape');
  await expect(row).toHaveCount(0);
  await expect(btn).toBeFocused();
  await expect(btn).toHaveAttribute('aria-expanded', 'false');
  // Нажатие мимо закрывает, и игра под курсором не открывается
  await btn.click();
  await expect(row).toBeVisible();
  await page.mouse.click(700, 600);
  await expect(row).toHaveCount(0);
  await expect(page.locator('#modal-title')).toHaveCount(0);
  // Escape в поиске окошко не трогает: оно закрыто
  await page.locator('.search-box input').fill('abc');
  await page.keyboard.press('Escape');
  await expect(row).toHaveCount(0);
});

test('библиотека: размер меняет плитки, в списке и «Описание» его нет; стена даёт «Названия всегда»', async ({ page }) => {
  await openLibrary(page);
  await openViewRow(page);
  const width = () => page.locator('.library .card-cover').first().evaluate((el) => el.getBoundingClientRect().width);
  const row = page.locator('.look-row');
  // Размер и «Названия всегда» — только там, где они что-то делают: в окошке нет групп, которые ничего не меняют
  await expect(row.locator('.g-wall')).toHaveCount(0);
  await row.getByRole('button', { name: 'Мельче', exact: true }).click();
  const small = await width();
  await row.getByRole('button', { name: 'Крупнее', exact: true }).click();
  await expect.poll(width).toBeGreaterThan(small);
  // Выбор вида закрывает окошко: перед каждой проверкой открываем его снова
  await row.getByRole('button', { name: 'Список', exact: true }).click();
  await openViewRow(page);
  await expect(row.locator('.g-size')).toHaveCount(0);
  await row.getByRole('button', { name: 'Описание', exact: true }).click();
  await openViewRow(page);
  await expect(row.locator('.g-size')).toHaveCount(0);
  await row.getByRole('button', { name: 'Стена', exact: true }).click();
  await openViewRow(page);
  await expect(row.locator('.g-size')).toBeVisible();
  const titles = row.getByRole('button', { name: 'Названия всегда', exact: true });
  await expect(page.locator('.library')).not.toHaveClass(/wall-titles/);
  await titles.click();
  await expect(titles).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.library')).toHaveClass(/wall-titles/);
  await expect(row).toBeVisible();
});

test('библиотека: с мышью название в одну строку, целиком — подсказкой; под короткими названиями пустой строки нет, сведения ряда на одной линии', async ({ page }) => {
  await stubTitles(page, ['Starfall Inn', LATIN, LONG]);
  await openLibrary(page);
  const check = async () => {
    const rows = await gridRows(page);
    expect(rows.length).toBeGreaterThan(1);
    // Латинская строка под японским названием занимает место только в своём ряду, и версии соседей остаются вровень с её версией
    expect(rows.map((r) => r.need)).toEqual([2, ...rows.slice(1).map(() => 1)]);
    for (const r of rows) {
      expect(Math.abs(r.room - r.need), `строк под название: ${r.room}`).toBeLessThan(0.4);
      expect(new Set(r.meta).size).toBe(1);
    }
  };
  for (const width of [1440, 1100, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await check();
  }
  const title = page.locator('.library .card-title');
  expect(await title.nth(2).evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await title.nth(2).hover();
  await expect(page.locator('#app-tip')).toHaveText(LONG);
  // Короткое название видно и так — подсказки нет
  await title.nth(0).hover();
  await page.waitForTimeout(600);
  await expect(page.locator('#app-tip')).toHaveCount(0);
});

test('библиотека: плитка «Добавить игру» — высотой с обложку, вровень с последним рядом', async ({ page }) => {
  await stubTitles(page, ['Starfall Inn', LONG], 5);
  await openLibrary(page);
  await openViewRow(page);
  await page.locator('.look-row').getByRole('button', { name: 'Мельче', exact: true }).click();
  await page.keyboard.press('Escape');
  const [cover, tile] = await Promise.all([page.locator('.library .card-cover').last().boundingBox(), page.locator('.lib-add-tile').boundingBox()]);
  expect(Math.abs(tile.y - cover.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(tile.height - cover.height)).toBeLessThanOrEqual(1);
});

test('библиотека: «Подборка» только при подборках, группировка выбирается в ряду', async ({ page }) => {
  await openLibrary(page);
  await openViewRow(page);
  const group = page.locator('.g-group');
  // В демо-библиотеке подборок нет
  await expect(group.locator('.look-opt')).toHaveText(['Нет', 'Статус', 'Дата']);
  await group.getByRole('button', { name: 'Статус', exact: true }).click();
  await expect(group.getByRole('button', { name: 'Статус', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.library > .lib-group').first()).toBeVisible();
  await group.getByRole('button', { name: 'Нет', exact: true }).click();
  await expect(page.locator('.library > .lib-group')).toHaveCount(0);
});

// Окошко «Вид» при каждом языке и ширине: подписи не переносятся и не налезают друг на друга, окошко не выходит за экран
for (const [lang, width] of [['ru', 1440], ['en', 1440], ['de', 1440], ['ru', 1280], ['en', 1280], ['de', 1280], ['ru', 1100], ['en', 1100], ['de', 1100], ['ru', 800], ['de', 800]]) {
  test(`библиотека: ряд «Вид» не переносит подписи на ${width} (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript((code) => localStorage.setItem('rpg_lang', code), lang);
    // Самый длинный набор: стена с названиями и подборки
    await page.addInitScript(() => localStorage.setItem('rpg_libview', 'wall'));
    await page.route(/\/api\/games(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      const json = (await res.json()).map((g, i) => ({ ...g, lists: i < 2 ? ['One'] : [] }));
      return route.fulfill({ response: res, json });
    });
    // Название вкладки зависит от языка: библиотека — вторая
    await openHome(page);
    await page.locator('.nav-tab').nth(1).click();
    await expect(page.locator('.library > .game-card').first()).toBeVisible();
    await openViewRow(page);
    await expect(page.locator('.g-wall')).toBeVisible();
    await expect(page.locator('.g-group .look-opt')).toHaveCount(4);
    const bad = await page.evaluate(() => [...document.querySelectorAll('.look-row .look-opt')].filter((el) => {
      const r = el.getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(el);
      const t = text.getBoundingClientRect();
      // Один ряд (высота не выросла) и текст внутри кнопки целиком
      return r.height > 48 || el.scrollWidth > el.clientWidth + 1 || t.right > r.right + 0.5 || t.left < r.left - 0.5;
    }).map((el) => el.textContent));
    expect(bad).toEqual([]);
    // Группы стоят столбцом (вид, размер, стена, группировка), окошко — внутри экрана
    const tops = await page.evaluate(() => [...document.querySelectorAll('.look-row .look-grp:not(.g-select)')].map((el) => el.getBoundingClientRect().top));
    expect(new Set(tops.map(Math.round)).size).toBe(4);
    expect((await page.locator('.lib-vpop').boundingBox()).x + (await page.locator('.lib-vpop').boundingBox()).width).toBeLessThanOrEqual(width);
  });
}

test('библиотека: первый ряд виден целиком, когда окошко «Вид» открыто', async ({ page }) => {
  await openLibrary(page);
  await openViewRow(page);
  await expect.poll(async () => page.evaluate(() => document.querySelector('.library .game-card').getBoundingClientRect().bottom <= innerHeight)).toBe(true);
});

test('библиотека: в шапке название и сводка, картинки нет; высота прежняя', async ({ page }) => {
  await openLibrary(page);
  const mast = page.locator('.lib-mast');
  await expect(mast.getByRole('heading', { level: 1, name: 'Библиотека' })).toBeVisible();
  await expect(mast.locator('.lib-mast-stats')).toBeVisible();
  await expect(mast.locator('img')).toHaveCount(0);
  expect(Math.round((await mast.boundingBox()).height)).toBe(124);
});

// Свой список игр: поля — поверх настоящих демо-игр. Обложка — нарисованная на месте, нужных пропорций
const ownGames = async (page, list) => {
  await page.route(/\/_media\/t\/\d+x\d+-[a-z]+\.svg/, (route) => {
    const [, w, h, color] = route.request().url().match(/(\d+)x(\d+)-([a-z]+)/);
    return route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${color}"/></svg>` });
  });
  await page.route(/\/api\/games(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch(), now = Date.now();
    const json = (await res.json()).slice(0, list.length).map((g, i) => ({ ...g, latinTitle: '', version: '1.0', rating: 0, playtime: 0, lastPlayed: 0, status: '', series: '', shelf: null, addedAt: now - i * 3600e3, ...list[i] }));
    return route.fulfill({ response: res, json });
  });
};
const cover = (w, h, color = 'teal') => `_media/t/${w}x${h}-${color}.svg`;
const row = (page, name) => page.locator('.library > .game-card').filter({ has: page.locator('.card-title', { hasText: new RegExp(`^${name}$`) }) });

test('«Список»: порядок «Оценка» — оценённые первыми в обе стороны; строка серии — вровень с соседними', async ({ page }) => {
  await ownGames(page, [
    { displayTitle: 'Plain' }, { displayTitle: 'Two stars', rating: 2 }, { displayTitle: 'Five stars', rating: 5 },
    { displayTitle: 'Harbor Days', developer: 'One Team' }, { displayTitle: 'Harbor Days 2', developer: 'One Team' },
  ]);
  await page.addInitScript(() => localStorage.setItem('rpg_libview', 'list'));
  await openLibrary(page);
  await expect(row(page, 'Two stars').locator('.card-cols .star-row')).toBeVisible();
  await expect(row(page, 'Plain').locator('.card-cols .star-row')).toHaveCount(0);
  const order = () => page.locator('.library .card-title').allTextContents();
  const head = page.getByRole('columnheader', { name: 'Оценка', exact: true }).getByRole('button');
  await head.click();
  expect((await order()).slice(0, 2)).toEqual(['Five stars', 'Two stars']);
  await head.click();
  expect((await order()).slice(0, 2)).toEqual(['Two stars', 'Five stars']);
  // Ячейки строки серии — посередине, как у соседей; «Часть 1 из 2» — сразу под названием
  const at = await row(page, 'Harbor Days').evaluate((el) => {
    const b = el.getBoundingClientRect(), cell = el.querySelector('.card-cols > span').getBoundingClientRect(), title = el.querySelector('.card-title').getBoundingClientRect(), part = el.querySelector('.card-part').getBoundingClientRect();
    return { off: Math.abs(cell.top + cell.height / 2 - b.top - b.height / 2), gap: part.top - title.bottom };
  });
  expect(at.off).toBeLessThan(2);
  expect(at.gap).toBeLessThan(5);
});

test('оценка на обложке: повторный щелчок по той же звезде её снимает, как в окне игры', async ({ page }) => {
  await ownGames(page, [{ displayTitle: 'One' }, { displayTitle: 'Two' }]);
  const sent = [];
  await page.route(/\/api\/games\/[^/]+\/meta$/, (route) => { sent.push(route.request().postDataJSON().rating); return route.fulfill({ json: { success: true } }); });
  await openLibrary(page);
  await openViewRow(page);
  await page.locator('.g-view').getByRole('button', { name: 'Стена', exact: true }).click();
  await openViewRow(page);
  await page.locator('.g-view').getByRole('button', { name: 'Сетка', exact: true }).click();
  const card = page.locator('.library > .game-card').first();
  await card.hover();
  await card.locator('.star').nth(2).click();
  await expect(card.locator('.star.active')).toHaveCount(3);
  await card.locator('.star').nth(2).click();
  await expect(card.locator('.star.active')).toHaveCount(0);
  expect(sent).toEqual([3, 0]);
  await expect(page.locator('#modal-title')).toHaveCount(0);
});

test('очень широкая и вертикальная обложки — целиком в «Сетке», «Стене» и на полке Главной; скрытые — закрыты, как остальные', async ({ page }) => {
  await ownGames(page, [
    { displayTitle: 'Wide', cover: cover(768, 256) }, { displayTitle: 'Tall', cover: cover(600, 800) },
    { displayTitle: 'Usual', cover: cover(560, 420) }, { displayTitle: 'Square', cover: cover(500, 500) }, ...Array.from({ length: 3 }, (_, i) => ({ displayTitle: `Rest ${i}` })),
  ]);
  await openLibrary(page);
  // Как лежит картинка и есть ли под ней размытая копия
  const look = (card) => card.locator('.card-cover, .shelf-cover').evaluate((el) => `${getComputedStyle(el.querySelector('img')).objectFit} ${getComputedStyle(el, '::before').content !== 'none'}`);
  const check = async (find) => {
    for (const name of ['Wide', 'Tall']) await expect.poll(() => look(find(name)), name).toBe('contain true');
    for (const name of ['Usual', 'Square']) await expect.poll(() => look(find(name)), name).toBe('cover false');
  };
  await openViewRow(page);
  await page.locator('.g-size').getByRole('button', { name: 'Средне', exact: true }).click();
  await page.keyboard.press('Escape');
  await check((name) => row(page, name));
  await openViewRow(page);
  await page.locator('.g-view').getByRole('button', { name: 'Стена', exact: true }).click();
  await check((name) => row(page, name));
  // Скрыли обложки: копии под картинкой нет, а сама картинка — во всю плитку: полоса посередине выдавала бы, что это за игра
  await page.locator('.cover-toggle').click();
  await expect(page.locator('.app-container')).toHaveClass(/covers-hidden/);
  for (const name of ['Wide', 'Tall']) expect(await look(row(page, name)), name).not.toMatch(/contain|true/);
  await page.locator('.cover-toggle').click();
  await page.evaluate(() => localStorage.setItem('rpg_shelf', 'added'));
  await page.reload();
  await page.locator('.nav-tab', { hasText: 'Главная' }).click();
  await expect(page.locator('.switch-shelf .shelf-card').first()).toBeVisible();
  await imagesLoaded(page);
  await check((name) => page.locator('.switch-shelf .shelf-card').filter({ has: page.locator('.shelf-name', { hasText: name }) }));
});

// Средние окна: планшет, телефон лёжа, окно в пол-экрана. Через одну — с длинным названием; у четвёртой обложка крупная: шире и самого окна,
// в котором страница открылась, — иначе bannerFit.js счёл бы и её маленькой, и тест ничего бы не ловил
const described = async (page, view) => {
  await ownGames(page, Array.from({ length: 6 }, (_, i) => ({ displayTitle: i % 2 ? LONG : 'Starfall Inn', cover: i === 3 ? cover(2240, 1680) : cover(560, 420), version: '1.0', playtime: 7200, lastPlayed: Date.now() - 1000, rating: 4, size: 2e9, description: 'Repair what is broken, trade what is left, and be home before the bell rings. Seven doors, one key and a caretaker. '.repeat(3) })));
  await page.addInitScript((v) => localStorage.setItem('rpg_libview', v), view);
  await openLibrary(page);
};

test('планшет, телефон лёжа и окно в пол-экрана: в «Списке» название целиком', async ({ page }) => {
  await described(page, 'list');
  for (const [width, height] of [[844, 390], [820, 1180], [960, 900]]) {
    await page.setViewportSize({ width, height });
    for (const el of await page.locator('.library .card-title').all()) expect(await el.evaluate((t) => [t.scrollHeight - t.clientHeight, t.scrollWidth - t.clientWidth]), `список ${width}`).toEqual([0, 0]);
    await expect(page.locator('.lib-list-head')).toBeHidden();
  }
});

test('планшет, телефон лёжа и окно в пол-экрана: в «Описании» буквы не лежат на обложке 4:3, и на крупной тоже, и не срезаны; рамка фокуса видна', async ({ page }) => {
  await described(page, 'feat');
  const cards = page.locator('.library > .game-card');
  for (const [width, height] of [[820, 1180], [844, 390], [960, 1000], [1000, 533]]) {
    await page.setViewportSize({ width, height });
    await expect(cards.nth(1).locator('.pic-small')).toBeVisible();
    await cards.nth(3).scrollIntoViewIfNeeded();
    await expect(cards.nth(3).locator('img.loaded')).toBeVisible();
    for (const n of [1, 3]) {
      const seen = await cards.nth(n).evaluate((el) => {
        const right = (s) => { const g = document.createRange(); g.selectNodeContents(el.querySelector(s)); return Math.max(...[...g.getClientRects()].map((r) => r.right)); };
        const img = el.querySelector('.card-cover img').getBoundingClientRect(), box = el.getBoundingClientRect(), title = el.querySelector('.card-title'), play = el.querySelector('.card-feat-play').getBoundingClientRect();
        return { letters: img.left - Math.max(right('.card-title'), right('.card-desc')), plate: img.left - el.querySelector('.card-info').getBoundingClientRect().right, ratio: img.width / img.height, lines: title.clientHeight / parseFloat(getComputedStyle(title).lineHeight), inside: box.bottom - play.bottom, top: title.getBoundingClientRect().top - box.top };
      });
      expect(seen.letters, `буквы до обложки, ${width}, ${n}`).toBeGreaterThan(8);
      expect(seen.plate, `затемнение не заходит на обложку, ${width}, ${n}`).toBeGreaterThanOrEqual(-1);
      expect(seen.ratio, `обложка целиком, ${width}, ${n}`).toBeCloseTo(4 / 3, 1);
      expect(seen.lines, `две строки названия целиком, ${width}, ${n}`).toBeCloseTo(2, 1);
      expect(seen.inside, `«Играть» внутри плиты, ${width}, ${n}`).toBeGreaterThan(6);
      expect(seen.top, `название внутри плиты, ${width}, ${n}`).toBeGreaterThan(6);
    }
  }
  // С клавиатуры видно, какая игра выбрана: рамка у всей плиты, у обложки её срезало бы
  await cards.first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(cards.nth(1)).toBeFocused();
  await expect(cards.nth(1)).toHaveCSS('outline-style', 'solid');
});
