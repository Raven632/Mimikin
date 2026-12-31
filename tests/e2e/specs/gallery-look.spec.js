import { test, expect, expectBlurred, blurOf, settled } from '../fixtures.js';
import { mockLooks, openScenes, panel, option, covers, wearing, SHOP, ID } from '../lookMock.js';

// «Внешность» над списком сцен: вид из сохранения человека, иначе как в начале игры; нажали образец — все сцены
// в этом виде, выбор помнит сервер. Кнопка — только у игры, где настройка нашлась. Сервер и картинки — lookMock.js
const tool = (page) => page.locator('.gallery-tools .look-tool');
const open = async (page) => { await tool(page).click(); await settled(panel(page)); };
const from = (page) => panel(page).locator('.look-head > span');
const back = (page) => panel(page).getByRole('button', { name: 'Как в игре' });
const scrolled = (page) => page.locator('.gallery').evaluate((e) => e.scrollTop);

test.describe('галерея: «Внешность»', () => {
  test('настройки у игры нет — нет и кнопки', async ({ page }) => {
    await mockLooks(page, { sets: [] });
    await openScenes(page);
    await expect(page.locator('.gallery-tools .tag-tool')).toBeVisible();
    await expect(tool(page)).toHaveCount(0);
  });

  test('кнопка — сразу после «Теги» и только в «Сценах»', async ({ page }) => {
    await mockLooks(page);
    await openScenes(page);
    await expect(page.locator('.gallery-tools > .gallery-play')).toHaveText(['Смотреть подряд', 'Случайная', 'Теги', 'Внешность']);
    await page.locator('.gallery-source', { hasText: 'Картинки' }).click();
    await expect(page.locator('.gallery-tools > .gallery-play').first()).toBeVisible();
    await expect(tool(page)).toHaveCount(0);
  });

  test('вид из сохранения; нажали другой — обложки всех сцен сменились, список на месте; «Как в игре» забывает выбор', async ({ page }) => {
    const server = await mockLooks(page, { save: { v6: '0' } });
    await openScenes(page);
    await wearing(page, 'v6-0');
    await open(page);
    await expect(from(page)).toHaveText('из сохранения');
    await expect(back(page)).toHaveCount(0);
    // Имена — из игры, безымянный — «Вид 3»; одна настройка — без второго заголовка
    await expect(panel(page).locator('.look-name')).toHaveText(['Дорожный плащ', 'Доспех', 'Вид 3']);
    await expect(panel(page).locator('.look-set-head')).toHaveCount(0);
    await expect(page.getByRole('radio', { name: 'Дорожный плащ' })).toBeChecked();
    // Окно — под кнопкой, край в край с ней; образцы одной высоты, подписи на одной линии
    const [btn, win] = [await tool(page).boundingBox(), await panel(page).boundingBox()];
    expect([Math.round(win.x + win.width - btn.x - btn.width), Math.round(win.y - btn.y - btn.height)]).toEqual([0, 8]);
    for (const what of ['.look-pic', '.look-name']) expect(new Set(await panel(page).locator(what).evaluateAll((all) => all.map((e) => { const r = e.getBoundingClientRect(); return `${r.top} ${r.height}`; }))).size, what).toBe(1);
    expect(await panel(page).locator('.look-pic').first().evaluate((e) => e.getBoundingClientRect().height % 1)).toBe(0);
    // Золотая рамка отмеченного — поверх картинки: цвет точек у левого края образца
    const edge = async (name) => {
      const shot = (await option(page, name).locator('.look-pic').screenshot()).toString('base64');
      return page.evaluate(async (b) => {
        const img = await createImageBitmap(new Blob([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], { type: 'image/png' }));
        const g = new OffscreenCanvas(img.width, img.height).getContext('2d');
        g.drawImage(img, 0, 0);
        const [r, , bl] = g.getImageData(1, img.height >> 1, 1, 1).data;
        return r > 150 && r - bl > 70;
      }, shot);
    };
    expect([await edge('Дорожный плащ'), await edge('Доспех')]).toEqual([true, false]);
    // Образцы — все целиком на экране, ни один не обрезан рамкой окна
    for (const pic of await panel(page).locator('.look-pic').all()) await expect(pic).toBeInViewport({ ratio: 1 });
    // Список под окном листается, окно остаётся
    await page.mouse.move(300, 700);
    await page.mouse.wheel(0, 420);
    await expect.poll(() => scrolled(page)).toBeGreaterThan(300);
    const at = await scrolled(page);
    await page.locator('.scene-tile').nth(9).evaluate((e) => { window.__tile = e; window.__img = e.querySelector('img'); });
    await option(page, 'Доспех').click();
    await expect(page.getByRole('radio', { name: 'Доспех' })).toBeChecked();
    await wearing(page, 'v6-1');
    expect(server.puts).toEqual(['v6:1']);
    expect((await covers(page, 8))[7]).toBe('s7~v6-1.png');   // сцена, которую вид не меняет: обложка прежняя (основной сценарий)
    await expect(from(page)).toHaveText('во всех сценах');
    // Плитки те же, не созданы заново, прокрутка та же, окно открыто
    expect(await page.locator('.scene-tile').nth(9).evaluate((e) => e === window.__tile && e.querySelector('img') === window.__img)).toBe(true);
    expect(await scrolled(page)).toBe(at);
    await back(page).click();
    await wearing(page, 'v6-0');
    expect(server.puts).toEqual(['v6:1', null]);
    await expect(from(page)).toHaveText('из сохранения');
    await expect(back(page)).toHaveCount(0);
    // Кнопка ушла, а фокус остался в окне: Tab ведёт к отмеченному
    await page.keyboard.press('Tab');
    await expect(page.getByRole('radio', { name: 'Дорожный плащ' })).toBeFocused();
    // Мимо окна: закрылось оно, а плитка под мышью — нет
    await page.locator('.scene-tile').nth(8).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(page.locator('.scene')).toHaveCount(0);
  });

  test('сохранений нет — «как в начале игры»; нажали на отмеченный — он закреплён', async ({ page }) => {
    const server = await mockLooks(page);
    await openScenes(page);
    await open(page);
    await expect(from(page)).toHaveText('как в начале игры');
    await option(page, 'Доспех').click();
    await expect(from(page)).toHaveText('во всех сценах');
    await expect.poll(() => server.puts).toEqual(['v6:1']);
    await expect(back(page)).toBeVisible();
  });

  test('новая обложка ещё идёт — на плитке прежняя, а не пустота', async ({ page }) => {
    let slow = false;
    await mockLooks(page, { save: { v6: '0' }, late: (f) => (slow && f.includes('v6-2') ? 1500 : 0) });
    await openScenes(page);
    const tile = page.locator('.scene-tile').nth(1);
    await expect(tile.locator('img')).toHaveClass(/loaded/);
    await open(page);
    // Точки обложки, а не адрес: картинка на экране — прежняя, пока новая не пришла
    const mean = () => tile.locator('img').evaluate((e) => { const c = document.createElement('canvas'); c.width = 34; c.height = 26; const g = c.getContext('2d'); g.drawImage(e, 0, 0, 34, 26); return [...g.getImageData(0, 0, 34, 26).data].join(); });
    const was = await tile.screenshot();
    const wasPx = await mean();
    slow = true;
    await option(page, 'Вид 3').click();
    await expect(tile.locator('img')).toHaveAttribute('src', /v6-2/);
    await page.mouse.move(5, 5);
    const during = await tile.screenshot();
    expect(during.equals(was), 'плитка изменилась до прихода новой картинки').toBe(true);
    await expect.poll(async () => (await mean()) !== wasPx, { timeout: 6000 }).toBe(true);
    await expect.poll(async () => (await tile.screenshot()).equals(was)).toBe(false);
  });

  test('живая плитка показывает кадры сцены в нынешнем виде', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await mockLooks(page, { save: { v6: '2' } });
    await openScenes(page);
    const tile = page.locator('.scene-tile').nth(2);
    await tile.hover();
    const seen = new Set();
    await expect.poll(async () => { const s = await tile.locator('img.tile-peek').getAttribute('src', { timeout: 200 }).catch(() => ''); if (s) seen.add(new URL(s, 'http://x').searchParams.get('f')); return [...seen].sort(); }, { timeout: 6000 }).toEqual(['s102~v6-2.png', 's52~v6-2.png']);
  });

  test('не сохранилось — отметка вернулась, причина и «Ещё раз» в окне; окно закрыли раньше — скажет тост', async ({ page }) => {
    let bad = { abort: true };
    const server = await mockLooks(page, { save: { v6: '0' }, fail: () => bad });
    await openScenes(page);
    await open(page);
    await option(page, 'Доспех').click();
    const err = panel(page).getByRole('alert');
    await expect(err).toContainText('Вид не сменился. Нет связи с сервером.');
    await expect(page.getByRole('radio', { name: 'Дорожный плащ' })).toBeChecked();
    await expect(from(page)).toHaveText('из сохранения');
    await wearing(page, 'v6-0');
    bad = { status: 500 };
    await err.getByRole('button', { name: 'Ещё раз' }).click();
    await expect(err.locator('span')).toHaveText('Вид не сменился.');
    bad = null;
    await err.getByRole('button', { name: 'Ещё раз' }).click();
    await wearing(page, 'v6-1');
    await expect(err).toHaveCount(0);
    expect(server.puts).toEqual(['v6:1', 'v6:1', 'v6:1']);
    // Ответ пришёл уже после закрытия окна
    bad = new Promise((done) => setTimeout(() => done({ status: 500 }), 700));
    await option(page, 'Вид 3').click();
    await page.keyboard.press('Escape');
    await expect(panel(page)).toHaveCount(0);
    const toast = page.locator('.toast', { hasText: 'Вид не сменился.' });
    await expect(toast).toBeVisible();
    bad = null;
    await toast.getByRole('button', { name: 'Ещё раз' }).click();
    await wearing(page, 'v6-2');
  });

  test('сохранилось, а новый список не пришёл — так и сказано, «Ещё раз» просит только список', async ({ page }) => {
    let bad = null;
    const server = await mockLooks(page, { save: { v6: '0' }, failIndex: () => bad });
    await openScenes(page);
    await open(page);
    bad = { abort: true };
    await option(page, 'Доспех').click();
    const err = panel(page).getByRole('alert');
    await expect(err).toContainText('Вид сохранён, но обложки не обновились.');
    await expect(page.getByRole('radio', { name: 'Доспех' })).toBeChecked();
    bad = null;
    await err.getByRole('button', { name: 'Ещё раз' }).click();
    await wearing(page, 'v6-1');
    expect(server.puts).toEqual(['v6:1']);
  });

  test('галерею как раз собирают заново, обложек в новом виде пока нет — не молчит, «Ещё раз» приносит их', async ({ page }) => {
    let building = false;
    await mockLooks(page, { save: { v6: '0' } });
    await page.route(new RegExp(`/api/gallery/${ID}$`), (route) => (building ? route.fulfill({ json: { state: 'building', done: 3, total: 10 } }) : route.fallback()));
    await openScenes(page);
    await open(page);
    building = true;
    await option(page, 'Доспех').click();
    const err = panel(page).getByRole('alert');
    await expect(err).toContainText('Вид сохранён, но обложки не обновились.');
    building = false;
    await err.getByRole('button', { name: 'Ещё раз' }).click();
    await wearing(page, 'v6-1');
  });

  test('нажали несколько подряд — остался последний, лишних запросов нет', async ({ page }) => {
    const server = await mockLooks(page, { save: { v6: '0' }, fail: () => new Promise((done) => setTimeout(() => done(null), 400)) });
    await openScenes(page);
    await open(page);
    const before = server.index;
    for (const name of ['Доспех', 'Дорожный плащ', 'Доспех', 'Вид 3']) await option(page, name).click();
    await expect(page.getByRole('radio', { name: 'Вид 3' })).toBeChecked();
    await wearing(page, 'v6-2');
    expect(server.puts).toEqual(['v6:1', 'v6:2']);
    expect(server.index - before).toBe(1);
    await expect(page.getByRole('radio', { name: 'Вид 3' })).toBeChecked();
  });

  test('четыре настройки: каждая отдельно; «убрать» и «вернуть» из лавки — «Нет» и «Есть»; откуда вид — у каждой, если по-разному', async ({ page }) => {
    const server = await mockLooks(page, { sets: SHOP, save: { v1: '1' } });
    await openScenes(page);
    await open(page);
    const sets = panel(page).locator('.look-set');
    const head = (i) => sets.nth(i).locator('.look-set-head > span');
    await expect(sets.locator('.look-set-head > span')).toHaveText(['Ростиз сохранения', 'Hatкак в начале игры', 'Beardкак в начале игры', 'Lanternкак в начале игры']);
    await expect(sets.nth(0).locator('.look-name')).toHaveText(['Низкий', 'Средний', 'Высокий']);
    await expect(sets.nth(1).locator('.look-name')).toHaveText(['Нет', 'Есть']);
    await expect(sets.nth(3).locator('.look-name')).toHaveText(['Нет', 'Есть']);
    await expect(from(page)).toHaveText('во всех сценах');
    // Две пары — в одном ряду
    const [a, b] = [await sets.nth(1).boundingBox(), await sets.nth(2).boundingBox()];
    expect(Math.round(a.y)).toBe(Math.round(b.y));
    await sets.nth(1).locator('.look-item', { hasText: 'Нет' }).click();
    await wearing(page, 'v1-1~s5-0~s6-1~s7-0');
    expect(server.puts).toEqual(['s5:0']);
    await expect(head(1)).toHaveText('Hat');
    await expect(head(0)).toHaveText('Ростиз сохранения');
    // Имя группы — у чтения с экрана: «Нет» есть в трёх группах
    await expect(page.getByRole('radiogroup', { name: 'Hat' }).getByRole('radio', { name: 'Нет' })).toBeChecked();
    await expect(page.getByRole('radiogroup', { name: 'Beard' }).getByRole('radio', { name: 'Есть' })).toBeChecked();
  });

  test('с клавиатуры: Enter открывает, фокус на отмеченном, стрелки меняют вид, Escape закрывает только окно', async ({ page }) => {
    const server = await mockLooks(page, { save: { v6: '0' } });
    await openScenes(page);
    await tool(page).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('radio', { name: 'Дорожный плащ' })).toBeFocused();
    await expect(tool(page)).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('radio', { name: 'Доспех' })).toBeFocused();
    await wearing(page, 'v6-1');
    expect(server.puts).toEqual(['v6:1']);
    await page.keyboard.press('Escape');
    await expect(panel(page)).toHaveCount(0);
    await expect(page.locator('.gallery')).toBeVisible();
    await expect(tool(page)).toBeFocused();
  });

  test('«Без спойлеров»: образцы — кадр ещё не встреченной сцены: размыты, имена выбираются; «Показать» открывает', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('rpg_scenes_nospoil', '1'));
    const server = await mockLooks(page, { save: { v6: '0' }, seen: [2, 3] });
    await openScenes(page);
    await expect(page.locator('.scene-tile.veiled').first()).toBeVisible();
    await open(page);
    const pics = panel(page).locator('.look-pic img');
    await expect(pics).toHaveCount(3);
    for (const p of await pics.all()) await expectBlurred(p);
    await option(page, 'Доспех').click();
    await expect.poll(() => server.puts).toEqual(['v6:1']);
    // Обе кнопки — в шапке окна: строки над образцами ради одного «Показать» нет
    await expect(panel(page).locator('.look-head button')).toHaveText(['Показать', 'Как в игре']);
    await expect(panel(page).locator('.look-set-head')).toHaveCount(0);
    await panel(page).getByRole('button', { name: 'Показать' }).click();
    await expect.poll(() => blurOf(pics.first())).toBe('none');
    await expect(panel(page).getByRole('button', { name: 'Показать' })).toHaveCount(0);
  });

  test('«Без спойлеров»: сцену образца в игре уже встретили — образцы открыты', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('rpg_scenes_nospoil', '1'));
    await mockLooks(page, { seen: [0, 3] });
    await openScenes(page);
    await expect(page.locator('.scene-tile.veiled').first()).toBeVisible();
    await open(page);
    expect(await blurOf(panel(page).locator('.look-pic img').first())).toBe('none');
    await expect(panel(page).getByRole('button', { name: 'Показать' })).toHaveCount(0);
  });

  // Настроек несколько, и ни одного образца в альбомах нет: судят по кадру альбома, с которого они сняты
  test('«Без спойлеров», образцов в альбомах нет: сцену, с которой они сняты, уже встретили — открыты', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('rpg_scenes_nospoil', '1'));
    await mockLooks(page, { sets: SHOP, loose: true, seen: [0, 3] });
    await openScenes(page);
    await expect(page.locator('.scene-tile.veiled').first()).toBeVisible();
    await open(page);
    const pics = panel(page).locator('.look-pic img');
    await expect(pics).toHaveCount(9);
    for (const p of await pics.all()) expect(await blurOf(p)).toBe('none');
    await expect(panel(page).getByRole('button', { name: 'Показать' })).toHaveCount(0);
  });

  test('«Не показывать», образцов в альбомах нет: тег — на кадре, с которого они сняты, и они размыты', async ({ page }) => {
    await page.route(/\/api\/hide-tags$/, (route) => route.fulfill({ json: { tags: ['hat'], mode: 'blur', of: { hat: 'hat' } } }));
    await mockLooks(page, { sets: SHOP, loose: true });
    await openScenes(page);
    await open(page);
    const pics = panel(page).locator('.look-pic img');
    await expect(pics).toHaveCount(9);
    for (const p of await pics.all()) await expectBlurred(p);
    await expect(panel(page).getByRole('button', { name: 'Показать' })).toHaveCount(4);
  });

  test('широкий экран (страница увеличена): окно — под своей кнопкой, край в край, и у «Тегов» так же', async ({ page }) => {
    await mockLooks(page);
    for (const [width, height] of [[2560, 1440], [3840, 2160]]) {
      await page.setViewportSize({ width, height });
      if (width === 2560) await openScenes(page);
      const box = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return { right: r.right, top: r.top, bottom: r.bottom }; });
      for (const [btn, win] of [[tool(page), panel(page)], [page.locator('.gallery-tools .tag-tool'), page.locator('.tag-panel')]]) {
        await btn.click();
        await settled(win);
        const [a, b] = [await box(btn), await box(win)];
        expect(Math.abs(a.right - b.right), `${width}: ${JSON.stringify([a, b])}`).toBeLessThanOrEqual(3);
        expect(b.top - a.bottom).toBeGreaterThan(0);
        await page.keyboard.press('Escape');
        await expect(win).toHaveCount(0);
      }
    }
  });

  test('«Не показывать»: на образце тег из списка — размыт до «Показать»; «Скрыть картинки» размывает и образцы', async ({ page }) => {
    await page.route(/\/api\/hide-tags$/, (route) => route.fulfill({ json: { tags: ['hat'], mode: 'blur', of: { hat: 'hat' } } }));
    await mockLooks(page);
    await openScenes(page);
    await open(page);
    const pics = panel(page).locator('.look-pic img');
    for (const p of await pics.all()) await expectBlurred(p);
    await panel(page).getByRole('button', { name: 'Показать' }).click();
    await expect.poll(() => blurOf(pics.first())).toBe('none');
    await page.keyboard.press('KeyH');
    for (const p of await pics.all()) await expectBlurred(p);
  });

  test('образцы — портреты во весь рост: плитки высокие, окно с экрана не выходит', async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 720 });
    await mockLooks(page, { box: true });
    await openScenes(page);
    await open(page);
    const pic = panel(page).locator('.look-pic').first();
    await expect.poll(() => pic.evaluate((e) => Math.round(100 * e.clientWidth / e.clientHeight))).toBe(80);
    for (const o of await panel(page).locator('.look-item').all()) await expect(o).toBeInViewport({ ratio: 1 });
  });

  test('образцов у настройки нет — остались одни названия', async ({ page }) => {
    await mockLooks(page);
    await page.route(new RegExp(`/api/gallery/${ID}$`), async (route) => {
      const looks = [{ id: 'v6', name: 'Наряд', value: '1', from: 'start', options: ['Плащ', 'Доспех'].map((name, i) => ({ id: String(i), name, file: '' })) }];
      await route.fulfill({ json: { state: 'ready', v: 42, builtAt: 1, screen: { w: 816, h: 624 }, counts: { cg: 1 }, looks, albums: [{ key: 'events/1/A', kind: 'cg', files: ['s0.png'], cover: 's0.png', script: true, sum: { l: 1 } }] } });
    });
    await openScenes(page);
    await open(page);
    await expect(panel(page).locator('.look-pic')).toHaveCount(0);
    await expect(panel(page).locator('.look-set-head')).toHaveText('Наряд');
    await expect(panel(page).locator('.look-name')).toHaveText(['Плащ', 'Доспех']);
    await expect(page.getByRole('radio', { name: 'Доспех' })).toBeChecked();
  });
});
