import { test, expect, openLibrary } from '../fixtures.js';
import { mockScene, openScene, farScene, twiceSteps, PART_STOP, sceneRow, pressRow } from '../scene.js';

// Длинная ветка выбора — отдельным ответом сервера (sceneRoute.js, SceneView need и hold): плеер берёт её заранее или когда до неё дошли, и
// дальше она такая же, как остальные. Сцена — farScene: Line 1, Question?, выбор; у второго варианта — Far 1–3 (картинка pic2), потом After 1–2
const scenePic = (page) => page.locator('.scene-pic:not(.scene-anim):not(.scene-dim)');
const ui = (page) => ({
  text: page.locator('.scene-text'),
  opts: page.locator('.scene-choose .scene-choose-opt'),
  total: page.locator('.scene-seek .seek-time').last(),
  pos: page.locator('.scene-seek .seek-time.cur'),
  note: page.locator('.scene .gallery-view-note'),
});
const parts = (urls) => urls.filter((u) => u.searchParams.get('part'));
const toChoice = async (page) => {
  const { text, opts } = ui(page);
  await expect(text).toHaveText('Line 1');
  await page.keyboard.press('Space');
  await expect(text).toHaveText('Question?');
  await page.keyboard.press('Space');
  await expect(opts).toHaveCount(2);
};

test.describe('плеер сцены: длинная ветка', () => {
  test('ветка загружена к выбору и играет как остальные: картинка, полоса, «назад», «Пропуск», другой вариант и снова она — без нового запроса', async ({ page }) => {
    const { urls } = await mockScene(page, { scene: (url) => farScene(url) });
    await openScene(page);
    const { text, opts, total, pos } = ui(page);
    await toChoice(page);
    await expect(opts.nth(1)).not.toHaveAttribute('aria-disabled', 'true');
    // Попросили ещё до выбора; номер и сборка — из ответа сцены
    await expect.poll(() => parts(urls).length).toBe(1);
    expect([parts(urls)[0].searchParams.get('part'), parts(urls)[0].searchParams.get('build'), parts(urls)[0].searchParams.get('key')]).toEqual(['1', 'scripts-1', 'events/00001/Night scene']);
    await expect(total).toHaveText('7');
    await page.keyboard.press('Digit2');
    await expect(text).toHaveText('Far 1');
    await expect(scenePic(page)).toHaveAttribute('src', /pic2\.png/);
    await expect(total).toHaveText('8');
    for (const next of ['Far 2', 'Far 3', 'After 1']) { await page.keyboard.press('Space'); await expect(text).toHaveText(next); }
    for (const back of ['Far 3', 'Far 2', 'Far 1']) { await page.keyboard.press('ArrowLeft'); await expect(text).toHaveText(back); }
    await page.keyboard.press('ArrowLeft');
    await expect(opts).toHaveCount(2);
    await expect(opts.nth(1).locator('.scene-choose-dot')).toHaveCount(1);
    // Полоса вперёд через выбор — по взятой длинной ветке
    await page.locator('.scene-seek .seek-line').focus();
    await page.keyboard.press('End');
    await expect(text).toHaveText('After 2');
    await expect(pos).toHaveText('8');
    for (const back of ['After 1', 'Far 3']) { await page.keyboard.press('ArrowLeft'); await expect(text).toHaveText(back); }
    // Другой вариант и снова длинный, «Пропуск» идёт через неё до конца
    await page.locator('.scene-seek .seek-line').focus();
    await page.keyboard.press('Home');
    await toChoice(page);
    await page.keyboard.press('Digit1');
    await expect(text).toHaveText('Main 1');
    await page.keyboard.press('ArrowLeft');
    await expect(opts).toHaveCount(2);
    await page.keyboard.press('Digit2');
    await expect(text).toHaveText('Far 1');
    await pressRow(page, 'Пропуск');
    await expect(page.locator('.scene-end')).toBeVisible({ timeout: 15_000 });
    expect(parts(urls)).toHaveLength(1);
  });

  test('сеть пропала: выбор стоит, видно почему, «Ещё раз» играет ветку; пока ждали, другой вариант берётся сразу', async ({ page }) => {
    let down = true;
    let free = null;
    const { urls } = await mockScene(page, { scene: async (url) => {
      if (url.searchParams.get('part') && down) return { abort: true };
      if (url.searchParams.get('part') && free) await free;
      return farScene(url);
    } });
    await openScene(page);
    const { text, opts, note, total } = ui(page);
    await toChoice(page);
    await page.keyboard.press('Digit2');
    // Повторы идут сами, потом — строка и кнопка; выбор на месте, реплики не ушли
    await expect(note).toContainText('Ветка не загрузилась: сервер не ответил.', { timeout: 15_000 });
    await expect(opts).toHaveCount(2);
    await expect(total).toHaveText('7');
    expect(parts(urls).length).toBeGreaterThanOrEqual(3);
    // Не вышло — главный вариант всё равно играет, и строка уходит
    await page.keyboard.press('Digit1');
    await expect(text).toHaveText('Main 1');
    await expect(note).toHaveCount(0);
    await page.keyboard.press('ArrowLeft');
    await expect(opts).toHaveCount(2);
    // Сеть вернулась, но сервер думает: у варианта видно, что ветка грузится; другой вариант берётся, не дожидаясь её
    down = false;
    let open;
    free = new Promise((done) => { open = done; });
    await page.keyboard.press('Digit2');
    await expect(opts.nth(1).locator('small')).toHaveText('Загружается…', { timeout: 15_000 });
    await page.keyboard.press('Digit1');
    await expect(text).toHaveText('Main 1');
    open();
    await page.keyboard.press('ArrowLeft');
    await expect(opts).toHaveCount(2);
    await page.keyboard.press('Digit2');
    await expect(text).toHaveText('Far 1');
  });

  test('«Ещё раз» после обрыва сети — ветка играет с её начала', async ({ page }) => {
    let down = true;
    await mockScene(page, { scene: (url) => (url.searchParams.get('part') && down ? { abort: true } : farScene(url)) });
    await openScene(page);
    const { text, note } = ui(page);
    await toChoice(page);
    await page.keyboard.press('Digit2');
    await expect(note).toBeVisible({ timeout: 15_000 });
    down = false;
    await note.locator('button', { hasText: 'Ещё раз' }).click();
    await expect(text).toHaveText('Far 1');
    await expect(note).toHaveCount(0);
  });

  test('телефон, девять вариантов: меню занимает пол-экрана, а «Ещё раз» — над ним, и нажатие просит ветку, а не берёт вариант под ним', async ({ page }) => {
    // iPhone с панелями Safari: меню из пяти рядов доходит до середины экрана
    await page.setViewportSize({ width: 390, height: 664 });
    const options = Array.from({ length: 9 }, (_, i) => `Option ${i + 1}`);
    const kinds = ['main', 'big', ...Array(7).fill('branch')];
    let down = true;
    await mockScene(page, { scene: (url) => (url.searchParams.get('part') && down ? { abort: true } : farScene(url, { options, kinds })) });
    await openScene(page);
    const { text, opts, note } = ui(page);
    await expect(text).toHaveText('Line 1');
    await page.keyboard.press('Space');
    await expect(text).toHaveText('Question?');
    await page.keyboard.press('Space');
    await expect(opts).toHaveCount(9);
    await page.keyboard.press('Digit2');
    await expect(note).toBeVisible({ timeout: 15_000 });
    const [n, menu] = [await note.boundingBox(), await page.locator('.scene-choose').boundingBox()];
    expect(n.y + n.height, 'строка и меню не налезают друг на друга').toBeLessThanOrEqual(menu.y);
    down = false;
    await note.locator('button', { hasText: 'Ещё раз' }).click();
    await expect(text).toHaveText('Far 1');
  });

  test('галерею пересобрали, пока сцена открыта: ветки больше нет — «Ещё раз» берёт сцену заново, выбор на том же месте, и новая ветка играет', async ({ page }) => {
    let build = 'scripts-1';
    let down = false;
    const { urls } = await mockScene(page, { scene: (url) => {
      if (down) return { abort: true };
      if (url.searchParams.get('part') && url.searchParams.get('build') !== 'scripts-2') return { status: 404 };
      const d = farScene(url);
      return d.parts ? { ...d, build } : d;
    } });
    await openScene(page);
    const { text, opts, note } = ui(page);
    await toChoice(page);
    await page.keyboard.press('Digit2');
    await expect(note).toContainText('Этой ветки больше нет: галерею собрали заново.');
    // 404 повторять незачем
    expect(parts(urls)).toHaveLength(1);
    build = 'scripts-2';
    // И сеть как раз пропала: «Ещё раз» под «Сцена не открылась» место не теряет
    down = true;
    await note.locator('button', { hasText: 'Ещё раз' }).click();
    const lost = page.locator('.scene-note', { hasText: 'Сцена не открылась' });
    await expect(lost).toBeVisible();
    down = false;
    await lost.locator('button', { hasText: 'Ещё раз' }).click();
    // Прежнее меню стоит в странице, пока сцена грузится, и клавиш не слушает: ждём, когда оно снова живое
    await expect(page.locator('.scene-ui')).not.toHaveAttribute('inert', /.*/);
    await expect(opts).toHaveCount(2);
    await page.keyboard.press('Digit2');
    await expect(text).toHaveText('Far 1');
  });

  test('пока сцена не загрузилась, меню прежней не действует ни клавишами, ни нажатием; Enter на «Ещё раз» просит её снова', async ({ page }) => {
    let build = 'scripts-1';
    let down = false;
    let free = null;
    const { urls } = await mockScene(page, { scene: async (url) => {
      if (down) return { abort: true };
      if (url.searchParams.get('part')) return url.searchParams.get('build') === 'scripts-2' ? farScene(url) : { status: 404 };
      if (free) await free;
      return { ...farScene(url), build };
    } });
    await openScene(page);
    const { text, opts, note } = ui(page);
    await toChoice(page);
    await page.keyboard.press('Digit2');
    await expect(note).toContainText('Этой ветки больше нет');
    build = 'scripts-2';
    down = true;
    await note.locator('button').focus();
    await page.keyboard.press('Enter');
    const lost = page.locator('.scene-note', { hasText: 'Сцена не открылась' });
    await expect(lost).toBeVisible();
    // Прежнее меню: цифра, Enter, пробел, «назад» и нажатие на картинку ничего не играют
    const dead = async () => {
      for (const key of ['Digit1', 'Enter', 'Space', 'ArrowLeft']) await page.keyboard.press(key);
      await page.mouse.click(200, 120);
      await page.waitForTimeout(500);
      await expect(text).toHaveCount(0);
      await expect(page.locator('.scene-ui')).toHaveAttribute('inert', /.*/);
    };
    await dead();
    await expect(lost).toBeVisible();
    down = false;
    let open;
    free = new Promise((done) => { open = done; });
    const asked = urls.length;
    await lost.locator('button').focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => urls.length).toBe(asked + 1);
    await dead();
    open();
    await expect(page.locator('.scene-ui')).not.toHaveAttribute('inert', /.*/);
    await expect(opts).toHaveCount(2);
    await page.keyboard.press('Digit2');
    await expect(text).toHaveText('Far 1');
  });

  test('то же меню второй раз, и ветка у него длинная: играет она, а не ветка первого раза; закрыли в ней — в следующий раз с той же реплики', async ({ page }) => {
    const { urls } = await mockScene(page, { scene: (url) => {
      if (url.searchParams.get('part')) return farScene(url);
      const d = twiceSteps();
      const second = d.steps.filter((x) => x.k === 'choice')[1];
      Object.assign(second, { b: [null, 'big', second.b[2]], far: { 1: 1 } });
      return { ...d, parts: [[]], build: 'scripts-1' };
    } });
    await openScene(page);
    const { text, opts, pos } = ui(page);
    const go = async (key, line) => { await page.keyboard.press(key); await expect(text).toHaveText(line); };
    await expect(text).toHaveText('Line 1');
    await page.keyboard.press('Space');
    await expect(opts).toHaveCount(3);
    await go('Digit3', 'Eight 1');
    await go('Space', 'Hall');
    await page.keyboard.press('Space');
    await expect(opts).toHaveCount(3);
    await go('Digit2', 'Far 1');
    await go('Space', 'Far 2');
    await page.keyboard.press('Escape');
    await expect(page.locator('.scene')).toHaveCount(0);
    await page.locator('.gallery-play', { hasText: /^\s*(Смотреть сцену|Сцена)\s*$/ }).click();
    await expect(text).toHaveText('Far 2');
    await expect(pos).toHaveText('7');
    expect(parts(urls)).toHaveLength(2);
    await go('ArrowLeft', 'Far 1');
    await page.keyboard.press('ArrowLeft');
    await expect(opts).toHaveCount(3);
    await go('ArrowLeft', 'Hall');
    await go('ArrowLeft', 'Eight 1');
  });

  test('смена языка внутри ветки: она приходит на новом языке, место и вариант те же; не пришла — язык прежний', async ({ page }) => {
    let down = false;
    const scene = (url) => {
      const lang = url.searchParams.get('lang') === 'en' ? 'en' : 'zh';
      if (url.searchParams.get('part') && down) return { abort: true };
      const d = farScene(url, { tail: lang === 'en' ? ' en' : '' });
      return d.files ? { ...d, lang, langs: [{ code: 'zh', orig: true }, { code: 'en', n: 10 }] } : d;
    };
    const { urls } = await mockScene(page, { scene });
    await openScene(page);
    const { text, pos, total } = ui(page);
    await toChoice(page);
    await page.keyboard.press('Digit2');
    await expect(text).toHaveText('Far 1');
    await page.keyboard.press('Space');
    await expect(text).toHaveText('Far 2');
    // «⋯» открыто: строка «Язык текста» говорит, какой он сейчас; клавиша L работает и при нём
    const langRow = await sceneRow(page, 'Язык текста');
    const was = await langRow.textContent();
    down = true;
    await page.keyboard.press('KeyL');
    // Язык спросили (сцена и ветка, с повторами) — и остались на прежнем
    await expect.poll(() => parts(urls).filter((u) => u.searchParams.get('lang') === 'en').length, { timeout: 15_000 }).toBe(3);
    await expect(text).toHaveText('Far 2');
    down = false;
    // Язык в строке прежний — значит, прежняя попытка кончилась и клавиша спросит en, а не вернёт назад
    await expect(langRow).toHaveText(was);
    await page.keyboard.press('KeyL');
    await expect(text).toHaveText('Far 2 en', { timeout: 15_000 });
    await expect(total).toHaveText('8');
    await expect(pos).toHaveText('5');
    await page.keyboard.press('Escape');
    await page.keyboard.press('ArrowLeft');
    await expect(text).toHaveText('Far 1 en');
  });

  test('поиск по репликам открывает сцену внутри длинной ветки; без сети — «Сцена не открылась» и «Ещё раз»', async ({ page }) => {
    const hit = { stop: PART_STOP + 1, lang: 'en', who: '', text: 'Far 2', hl: [[0, 3]], pic: 'pic2.png' };
    const found = { game: 'Starfall_Inn', key: 'events/00001/Night scene', n: 0, kind: 'cg', title: 'Ночная сцена', cover: 'pic0.png', lines: [hit], more: 0 };
    await page.route(/\/api\/lines\/search\?/, (route) => route.fulfill({ json: { total: 1, games: [{ id: 'Starfall_Inn', lines: 1, scenes: 1 }], indexed: 1, library: 1, building: null, scenes: [found] } }));
    let down = true;
    await mockScene(page, { scene: (url) => (url.searchParams.get('part') && down ? { abort: true } : farScene(url)) });
    await openLibrary(page);
    await page.locator('.header-search input').fill('Far');
    await page.locator('.line-shelf .line-tile').click();
    const { text, opts, pos } = ui(page);
    const failed = page.locator('.scene-note');
    await expect(failed).toBeVisible({ timeout: 15_000 });
    down = false;
    await failed.locator('button').click();
    await expect(text).toHaveText('Far 2');
    await expect(scenePic(page)).toHaveAttribute('src', /pic2\.png/);
    await expect(pos).toHaveText('5');
    for (const back of ['Far 1', null]) { await page.keyboard.press('ArrowLeft'); if (back) await expect(text).toHaveText(back); }
    await expect(opts).toHaveCount(2);
    await expect(opts.nth(1)).toHaveClass(/lit/);
  });

  test('сцену закрыли посреди длинной ветки — в следующий раз она с той же реплики, хотя ветки в ответе сцены нет', async ({ page }) => {
    await mockScene(page, { scene: (url) => farScene(url) });
    await openScene(page);
    const { text, pos, total } = ui(page);
    await toChoice(page);
    await page.keyboard.press('Digit2');
    for (const line of ['Far 1', 'Far 2']) { await expect(text).toHaveText(line); if (line === 'Far 1') await page.keyboard.press('Space'); }
    await page.keyboard.press('Escape');
    await expect(page.locator('.scene')).toHaveCount(0);
    await page.locator('.gallery-play', { hasText: /^\s*(Смотреть сцену|Сцена)\s*$/ }).click();
    await expect(text).toHaveText('Far 2');
    expect([await pos.textContent(), await total.textContent()]).toEqual(['5', '8']);
    await page.keyboard.press('ArrowLeft');
    await expect(text).toHaveText('Far 1');
  });

  test('сцена с выбором внешности: ветку и другой язык просят в том же виде, что пришёл со сценой; вид сменили — место то же', async ({ page }) => {
    // Вид на сервере: у синего в начале лишняя картинка, и отпечаток шагов у видов разный — общий присылает сервер (sig)
    let look = '1';
    const seen = [];
    const scene = (url) => {
      const lang = url.searchParams.get('lang') === 'en' ? 'en' : 'zh';
      const d = farScene(url, { tail: lang === 'en' ? ' en' : '' });
      seen.push([url.searchParams.get('part') ? 'part' : 'scene', url.searchParams.get('look')]);
      if (!d.files) return d;
      const steps = look === '2' ? [{ k: 'pic', i: 1 }, ...d.steps] : d.steps;
      return { ...d, steps, look: { v5: look, s7: '0' }, sig: 77, lang, langs: [{ code: 'zh', orig: true }, { code: 'en', n: 10 }] };
    };
    await mockScene(page, { scene });
    await openScene(page);
    const { text, pos } = ui(page);
    await toChoice(page);
    // Пока сцена открыта, вид сменили на другом устройстве: этой сцене — всё ещё её прежний
    look = '2';
    await page.keyboard.press('Digit2');
    await expect(text).toHaveText('Far 1');
    expect(seen).toEqual([['scene', null], ['part', 'v5:1,s7:0']]);
    look = '1';
    await page.keyboard.press('KeyL');
    await expect(text).toHaveText('Far 1 en', { timeout: 15_000 });
    expect(seen.slice(2)).toEqual([['scene', 'v5:1,s7:0'], ['part', 'v5:1,s7:0']]);
    await page.keyboard.press('Space');
    await expect(text).toHaveText('Far 2 en');
    await page.keyboard.press('Escape');
    await expect(page.locator('.scene')).toHaveCount(0);
    look = '2';
    await page.locator('.gallery-play', { hasText: /^\s*(Смотреть сцену|Сцена)\s*$/ }).click();
    await expect(text).toHaveText('Far 2 en');
    await expect(pos).toHaveText('5');
  });
});
