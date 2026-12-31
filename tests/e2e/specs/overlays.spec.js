import { test, expect, openLibrary, openGame } from '../fixtures.js';

// Окна поверх игры (rpg-fixes): перемотка и подсказки — в стиле библиотеки и меню ⚙. Демо-игра — не RPG Maker: точки
// перемотки, их кадры и подсказки отдаём сами, окна, стили и шрифты с сервера игр — настоящие
const FRAME = '.game-frame iframe';
const GAME = 'Ember_and_Frost';

async function startGame(page, { marks: own, writes = [] } = {}) {
  // Кадр точки — снимок демо-игры из библиотеки
  const games = await (await page.request.get('/api/games')).json();
  const screen = games.find((g) => (g.screens || []).length).screens[0];
  const pic = await (await page.request.get(`/${screen}`)).body();
  const now = Date.now();
  const marks = own || [
    { id: 'm1', kind: 'auto', why: 'map', label: '', map: 'Rooftop Kitchen', at: now - 52 * 60e3, thumb: true },
    { id: 'm2', kind: 'auto', why: 'scene', label: 'Ночной разговор', map: 'Rooftop Kitchen', at: now - 40 * 60e3, thumb: true },
    { id: 'm3', kind: 'auto', why: 'battle', label: 'Слизень', map: 'Cellar', at: now - 12 * 60e3, thumb: true },
    { id: 'm4', kind: 'auto', why: 'timer', label: '', map: 'Festival Square', at: now - 2 * 60e3, thumb: true },
  ];
  await page.route(new RegExp(`:3001/marks/[^/]+/${GAME}(/[^?]*)?(\\?.*)?$`), (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== 'GET') { writes.push([route.request().method(), path, route.request().postData()]); return route.fulfill({ json: { ok: true } }); }
    if (/\/thumb$/.test(path)) return route.fulfill({ body: pic, contentType: 'image/png' });
    if (path.endsWith(`/${GAME}`)) return route.fulfill({ json: marks });
    return route.fulfill({ status: 404, json: { error: 'not-found' } });
  });
  await page.route(new RegExp(`:3001/hints/[^/]+/${GAME}(\\?.*)?$`), (route) => route.fulfill({ json: {
    docs: [{ name: 'readme.txt', rel: 'readme.txt' }],
    guides: [{ title: 'Где пятая звезда', url: 'https://example.org/g', site: 'example.org' }],
    note: '',
  } }));
  await openLibrary(page);
  await openGame(page, 'Ember & Frost');
  await page.locator('#modal-play-btn').click();
  await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
  return (await page.locator(FRAME).elementHandle()).contentFrame();
}

// Шрифт с сервера игр пришёл (не системный вместо него)
const fontsLoaded = (frame) => frame.evaluate(async () => {
  await Promise.all(["600 24px 'MimikinUI'", "14px 'MimikinUI'"].map((f) => document.fonts.load(f, 'Перемотка').catch(() => [])));
  return ['MimikinUI'].map((name) => [...document.fonts].some((f) => f.family.replace(/["']/g, '') === name && f.status === 'loaded'));
});

test.describe('окна поверх игры', () => {
  test('перемотка: шрифты библиотеки с сервера игр, подпись под кадром, значок причины под кадром, крестик значком, клавиши как в меню ⚙, лента — старое слева, «сейчас» справа', async ({ page }) => {
    const frame = await startGame(page);
    await page.locator(FRAME).focus();
    await page.keyboard.press('Backspace');
    const cards = page.frameLocator(FRAME).locator('#_rewind ._rw_card');
    await expect(cards).toHaveCount(4);
    await expect(page.frameLocator(FRAME).locator('#_rewind ._rw_preview img')).toBeVisible();
    expect(await fontsLoaded(frame)).toEqual([true]);
    const look = await frame.evaluate(async () => {
      const img = document.querySelector('#_rewind ._rw_preview img');
      await img.decode().catch(() => {});
      const css = (sel) => getComputedStyle(document.querySelector(sel));
      const family = (sel) => css(sel).fontFamily.replace(/["']/g, '').split(',')[0].trim();
      const cap = document.querySelector('#_rewind ._rw_cap').getBoundingClientRect();
      const cardEls = [...document.querySelectorAll('#_rewind ._rw_card')];
      return {
        title: [family('#_rewind ._rw_title'), css('#_rewind ._rw_title').color],
        text: family('#_rewind ._rw_label'),
        captionBelow: Math.round(cap.top) >= Math.round(img.getBoundingClientRect().bottom),
        x: [!!document.querySelector('#_rewind ._rw_x svg'), document.querySelector('#_rewind ._rw_x').textContent.trim()],
        key: [css('#_rewind ._rw_keys kbd').borderBottomWidth, css('#_rewind ._rw_keys kbd').color, css('#_rewind ._rw_keys kbd').borderTopLeftRadius],
        unselected: cardEls.filter((c) => !c.classList.contains('_on')).map((c) => [getComputedStyle(c).opacity, getComputedStyle(c.querySelector('img')).filter]),
        selected: getComputedStyle(document.querySelector('#_rewind ._rw_card._on img')).filter,
        now: [...document.querySelectorAll('#_rewind ._rw_strip > *')].pop().className,
        labels: cardEls.map((c) => c.querySelector('._rw_label').textContent),
        badge: [css('#_rewind ._rw_why').backgroundColor, css('#_rewind ._rw_why').borderTopLeftRadius],
        go: [css('#_rewind ._rw_go').backgroundColor, css('#_rewind ._rw_go').borderTopLeftRadius],
        headTop: document.querySelector('#_rewind ._rw_head').getBoundingClientRect().top,
      };
    });
    expect(look.title).toEqual(['MimikinUI', 'rgb(224, 191, 102)']);
    expect(look.text).toBe('MimikinUI');
    expect(look.captionBelow, 'подпись под кадром, а не на окне текста игры').toBe(true);
    expect(look.x).toEqual([true, '']);
    expect(look.key).toEqual(['2px', 'rgb(170, 136, 68)', '3px']);
    // Невыбранный кадр чуть темнее, подпись под ним читается: тускнеет только картинка
    expect(look.unselected).toEqual([['1', 'brightness(0.72)'], ['1', 'brightness(0.72)'], ['1', 'brightness(0.72)']]);
    expect(look.selected).toBe('none');
    expect(look.now, 'справа — метка «сейчас»').toBe('_rw_now');
    // Причина — значком под кадром, а не меткой поверх картинки; в подписи только имя
    expect(look.labels).toEqual(['Rooftop Kitchen', 'Ночной разговор', 'Слизень', 'Festival Square']);
    expect(look.badge).toEqual(['rgb(23, 21, 18)', '3px']);
    expect(look.go).toEqual(['rgb(201, 168, 76)', '6px']);
    expect(look.headTop, 'заголовок не ушёл за верх экрана').toBeGreaterThanOrEqual(0);
    // На крупном кадре метки нет — там причина словами, а карта не повторяется дважды
    await expect(page.frameLocator(FRAME).locator('#_rewind ._rw_cap b')).toHaveText('Festival Square');
    await expect(page.frameLocator(FRAME).locator('#_rewind ._rw_cap small')).not.toContainText('Festival Square');
    // Кнопка — одно слово действия; «Вернётесь сюда» в подписи больше нет
    await expect(page.frameLocator(FRAME).locator('#_rewind ._rw_go')).toHaveText('Играть отсюда');
    await expect(page.frameLocator(FRAME).locator('#_rewind ._rw_cap small')).toContainText('назад');
    await cards.nth(2).click();
    await expect(page.frameLocator(FRAME).locator('#_rewind ._rw_cap b')).toHaveText('Перед боем: Слизень');
    await page.frameLocator(FRAME).locator('#_rewind ._rw_x').click();
    await expect(page.frameLocator(FRAME).locator('#_rewind')).toBeHidden();
  });

  test('перемотка: три вкладки вместо фильтров; «Мои» — по дням, вместо «Оставить» — «Подписать» (PATCH), без «S оставить»; «Оставить» на других — POST keep', async ({ page }) => {
    const now = Date.now();
    // Вчера в полдень: «Вчера» не зависит от того, в котором часу идёт тест
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    yesterday.setHours(12, 0, 0, 0);
    const marks = [
      { id: 'm1', kind: 'auto', why: 'map', label: '', map: 'Rooftop Kitchen', at: now - 52 * 60e3, thumb: true },
      { id: 'm2', kind: 'auto', why: 'cheat', label: 'До открытия сцен', map: 'Rooftop Kitchen', at: now - 40 * 60e3, thumb: true },
      { id: 'm3', kind: 'auto', why: 'battle', label: 'Слизень', map: 'Cellar', at: now - 12 * 60e3, thumb: true },
      { id: 'o1', kind: 'mark', save: true, why: '', label: 'Перед покупкой меча', map: 'Festival Square', at: yesterday.getTime(), thumb: true },
      { id: 'o2', kind: 'mark', save: true, why: '', label: 'Ночной разговор', map: 'Cellar', at: now - 1000, thumb: true },
    ];
    const writes = [];
    await startGame(page, { marks, writes });
    const game = page.frameLocator(FRAME);
    await page.locator(FRAME).focus();
    await page.keyboard.press('Backspace');
    const tabs = game.locator('#_rewind ._rw_tab');
    // Нет трассы пути — точки самой игры в «Других», свои моменты — во «Моих» (и в «Других» они же, вне пути)
    await expect(tabs).toHaveText(['Мои 2', 'Другие прохождения 5']);
    await expect(game.locator('#_rewind ._rw_keys')).toContainText('играть отсюда');
    await expect(game.locator('#_rewind ._rw_keys')).toContainText('оставить');
    // Окно узкое — подсказок клавиш меньше, а крестик по-прежнему в первой строке справа (падал на вторую, в левый угол)
    await page.setViewportSize({ width: 900, height: 700 });
    const [x, title] = await Promise.all(['._rw_x', '._rw_title'].map((s) => game.locator(`#_rewind ${s}`).boundingBox()));
    expect(x.x).toBeGreaterThan(780);
    expect(x.y).toBeLessThan(title.y + title.height);
    await page.setViewportSize({ width: 1440, height: 900 });
    // Выбрана самая новая — свой момент: «Оставить» ему ни к чему
    await expect(game.locator('#_rewind ._rw_keep')).toContainText('Оставлено');
    // «Мои»: по дням — «Вчера», «Сегодня»; вместо «Оставить» — «Подписать»; клавиши «S оставить» нет
    await tabs.nth(0).click();
    await expect(game.locator('#_rewind ._rw_card')).toHaveCount(2);
    await expect(game.locator('#_rewind ._rw_day span')).toHaveText(['Вчера', 'Сегодня']);
    await expect(game.locator('#_rewind ._rw_keep')).toContainText('Подписать');
    await expect(game.locator('#_rewind ._rw_keys')).not.toContainText('оставить');
    await game.locator('#_rewind ._rw_keep').click();
    const input = game.locator('#_rewind ._rw_cap input');
    await expect(input).toBeFocused();
    await input.fill('Перед боссом');
    await input.press('Enter');
    await expect.poll(() => writes.filter(([m]) => m === 'PATCH').map(([m, path, body]) => [m, path.endsWith(`/${GAME}/o2`), body])).toEqual([['PATCH', true, '{"label":"Перед боссом"}']]);
    await expect(game.locator('#_rewind ._rw_cap b')).toHaveText('Перед боссом');
    // Esc в поле — только поле, плёнка остаётся
    await game.locator('#_rewind ._rw_keep').click();
    await input.press('Escape');
    await expect(game.locator('#_rewind')).toBeVisible();
    await expect(input).toHaveCount(0);
    // Другие: «Оставить» — POST …/keep
    await tabs.nth(1).click();
    await expect(game.locator('#_rewind ._rw_card')).toHaveCount(5);
    await game.locator('#_rewind ._rw_card').nth(2).click();
    await expect(game.locator('#_rewind ._rw_cap b')).toHaveText('До открытия сцен');
    await expect(game.locator('#_rewind ._rw_why svg')).toHaveCount(5);
    await game.locator('#_rewind ._rw_keep').click();
    await expect.poll(() => writes.some(([m, path]) => m === 'POST' && path.endsWith('/m2/keep'))).toBe(true);
  });

  test('карточка клавиш: клавиши рамкой, как в меню ⚙; на телефоне 375×667 не заходит на окно текста внизу', async ({ page }) => {
    const frame = await startGame(page);
    await page.setViewportSize({ width: 375, height: 667 });
    const game = page.frameLocator(FRAME);
    await game.locator('#_sys_btn').click();
    // Справка по клавишам — под «Ещё» (плиток 4×2)
    await game.locator('#_sys_more').click();
    await game.locator('#_sys_panel ._sys_item', { hasText: 'Клавиши' }).click();
    const card = game.locator('#_keys');
    await expect(card).toBeVisible();
    await expect(card.locator('kbd._mk_key').first()).toHaveText('P');
    await expect(card.locator('div:has(> kbd)').first()).not.toContainText('—');
    const look = await frame.evaluate(() => {
      const r = document.querySelector('#_keys').getBoundingClientRect();
      const kbd = getComputedStyle(document.querySelector('#_keys kbd'));
      return { key: [kbd.borderBottomWidth, kbd.borderTopLeftRadius], top: r.top, bottom: r.bottom, left: r.left, right: r.right, h: innerHeight, w: innerWidth };
    });
    expect(look.key).toEqual(['2px', '3px']);
    expect(look.left).toBeGreaterThanOrEqual(0);
    expect(look.right).toBeLessThanOrEqual(look.w);
    // Окно текста RPG Maker — нижняя четверть кадра
    expect(look.bottom, 'карточка выше окна текста игры').toBeLessThanOrEqual(look.h * 0.75);
  });

  test('подсказки: заголовок шрифтом интерфейса (Fira Sans), разделы кремовые, строки скруглены, крестик значком', async ({ page }) => {
    const frame = await startGame(page);
    const game = page.frameLocator(FRAME);
    await game.locator('#_sys_btn').click();
    await game.locator('#_sys_panel ._sys_item', { hasText: 'Подсказки' }).click();
    // Первый экран: строки-шаги «Куда идти ›» и «В самой игре ›» (под ними черта, без скругления) и строки файлов автора
    await expect(game.locator('#_hints ._h_navs ._h_step')).toHaveCount(2);
    await expect(game.locator('#_hints ._h_row')).toHaveCount(4);
    const look = await frame.evaluate(() => {
      const css = (sel) => getComputedStyle(document.querySelector(sel));
      const file = [...document.querySelectorAll('#_hints ._h_row')].find((r) => !r.closest('._h_navs'));
      return {
        title: [css('#_hints ._h_title').fontFamily.replace(/["']/g, '').split(',')[0].trim(), css('#_hints ._h_title').color],
        section: css('#_hints h3').color,
        row: getComputedStyle(file).borderTopLeftRadius,
        x: [!!document.querySelector('#_hints ._h_x svg'), document.querySelector('#_hints ._h_x').textContent.trim(), css('#_hints ._h_x').borderTopLeftRadius],
        panel: css('#_hints').backgroundColor,
      };
    });
    expect(look).toEqual({ title: ['MimikinUI', 'rgb(224, 191, 102)'], section: 'rgb(232, 223, 200)', row: '6px', x: [true, '', '50%'], panel: 'rgb(23, 21, 18)' });
    // × панели стоит там, где была ⚙ (полоса справа её прячет), а нажатие ⚙ 0,35 с гасит следующий щелчок в той же точке (onTap):
    // так быстро ⚙ → «Подсказки» → × человек не нажимает
    await page.waitForTimeout(400);
    await game.locator('#_hints ._h_x').click();
    await expect(game.locator('#_hints')).toBeHidden();
  });
});
