import { test, expect, openLibrary, openGame } from '../fixtures.js';
import { mockScene, openScene, branchSteps, twiceSteps, pressRow, sceneRow, sceneMenu } from '../scene.js';

// Выбор в плеере сцены — варианты кнопками, как в игре (SceneChoice, sceneRoute.js): нажал — играет ветка этого варианта,
// ← возвращает к выбору, мимо выбора не пройти пробелом и «Авто». Ответ сцены подставляем (branchSteps): выбор
// «Only Cake ? / Cake + Tea ?», у главного — Main 1–2 (картинка pic1), у второго — Tea 1–3 (pic2), потом After 1–2
const scenePic = (page) => page.locator('.scene-pic:not(.scene-anim):not(.scene-dim)');
const ui = (page) => ({
  text: page.locator('.scene-text'),
  choose: page.locator('.scene-choose'),
  opts: page.locator('.scene-choose .scene-choose-opt'),
  total: page.locator('.scene-seek .seek-time').last(),
  pos: page.locator('.scene-seek .seek-time.cur'),
});
// До выбора: Line 1, Question?, выбор
const toChoice = async (page) => {
  const { text, opts } = ui(page);
  await expect(text).toHaveText('Line 1');
  await page.keyboard.press('Space');
  await expect(text).toHaveText('Question?');
  await page.keyboard.press('Space');
  await expect(opts).toHaveCount(2);
};

test.describe('плеер сцены: выбор кнопками', () => {
  // Общая обвязка (fixtures.js) ставит «Без спойлеров» в «0»; тесты про замки идут с включённым, как у нового человека
  test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem('rpg_scenes_nospoil', '1')); });
  test('цифра — ветка варианта и продолжение; ← до выбора — кнопки снова, у взятого точка; другой вариант; мимо выбора не пройти; полоса — по маршруту', async ({ page }) => {
    await mockScene(page, { scene: () => branchSteps() });
    await openScene(page);
    const { text, choose, opts, total, pos } = ui(page);
    await expect(text).toHaveText('Line 1');
    // Полоса считает реплики главного маршрута; у выбора — засечка
    await expect(total).toHaveText('7');
    await expect(page.locator('.scene-seek .seek-mark')).toHaveCount(1);
    await expect(page.locator('.scene-bar .gallery-play[aria-label="Следующая реплика"]')).toHaveAttribute('data-tip', /у выбора — 1–9 или Enter/);
    await toChoice(page);
    // Кнопки вместо рамки реплики: цифры, подписи, строка вопроса; подсвечен главный
    await expect(page.locator('.scene-box')).toHaveCount(0);
    await expect(choose).toHaveAttribute('role', 'group');
    await expect(choose.locator('.scene-choose-key')).toHaveText(['1', '2']);
    await expect(choose.locator('.scene-choose-label')).toHaveText(['Only Cake ?', 'Cake + Tea ?']);
    await expect(choose.locator('.scene-choose-q')).toHaveText('HarukiQuestion?');
    await expect(opts.nth(0)).toHaveClass(/lit/);
    await expect(pos).toHaveText('3');
    // Мимо выбора не пройти: пробел, →, колесо, нажатие на картинку и кнопка «дальше» стоят
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowRight');
    await page.mouse.move(400, 300);
    await page.mouse.wheel(0, 120);
    await page.mouse.click(400, 300);
    await page.locator('.scene-bar .gallery-play[aria-label="Следующая реплика"]').click();
    await page.waitForTimeout(500);
    await expect(opts).toHaveCount(2);
    // 2 — его ветка со своей картинкой; на маршруте теперь 8 реплик
    await page.keyboard.press('Digit2');
    await expect(text).toHaveText('Tea 1');
    await expect(scenePic(page)).toHaveAttribute('src', /pic2\.png/);
    await expect(total).toHaveText('8');
    await expect(choose).toHaveCount(0);
    for (const next of ['Tea 2', 'Tea 3', 'After 1']) {
      await page.keyboard.press('Space');
      await expect(text).toHaveText(next);
    }
    // ← до выбора: кнопки снова, подсвечен взятый, у него точка
    for (const back of ['Tea 3', 'Tea 2', 'Tea 1']) {
      await page.keyboard.press('ArrowLeft');
      await expect(text).toHaveText(back);
    }
    await page.keyboard.press('ArrowLeft');
    await expect(opts).toHaveCount(2);
    await expect(opts.nth(1)).toHaveClass(/lit/);
    await expect(opts.nth(1).locator('.scene-choose-dot')).toHaveCount(1);
    await expect(opts.nth(0).locator('.scene-choose-dot')).toHaveCount(0);
    // Наведение мышью переносит подсветку; нажатие — главная ветка, реплик снова 7
    await opts.nth(0).hover();
    await expect(opts.nth(0)).toHaveClass(/lit/);
    await opts.nth(0).click();
    await expect(text).toHaveText('Main 1');
    await expect(scenePic(page)).toHaveAttribute('src', /pic1\.png/);
    await expect(total).toHaveText('7');
    // Нажатие на кнопку не пролистнуло дальше первой реплики ветки
    await page.waitForTimeout(400);
    await expect(text).toHaveText('Main 1');
    // Полосой вперёд через выбор — по взятому варианту: End — последняя реплика главного маршрута
    await page.locator('.scene-seek .seek-line').focus();
    await page.keyboard.press('End');
    await expect(text).toHaveText('After 2');
    await expect(pos).toHaveText('7');
    // Полосой к выбору (засечка): кнопки, точки у обоих взятых
    await page.keyboard.press('Home');
    await expect(text).toHaveText('Line 1');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(opts).toHaveCount(2);
    await expect(opts.locator('.scene-choose-dot')).toHaveCount(2);
  });

  test('Enter берёт подсвеченный, но не в первые 300 мс и не повтором зажатой клавиши; ↑/↓ — подсветка по кругу', async ({ page }) => {
    await page.clock.install();
    await mockScene(page, { scene: () => branchSteps() });
    await openScene(page);
    const { text, opts } = ui(page);
    await toChoice(page);
    await page.keyboard.press('Digit2');
    await expect(text).toHaveText('Tea 1');
    // Часы стоят: выбор встаёт снова, Enter сразу — не берёт, ↑ двигает подсветку по кругу
    await page.clock.pauseAt(new Date(Date.now() + 60_000));
    await page.keyboard.press('ArrowLeft');
    await expect(opts).toHaveCount(2);
    await expect(opts.nth(1)).toHaveClass(/lit/);
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await expect(opts.nth(0)).toHaveClass(/lit/);
    await page.keyboard.press('ArrowUp');
    await expect(opts.nth(1)).toHaveClass(/lit/);
    await page.keyboard.press('ArrowUp');
    await expect(opts.nth(0)).toHaveClass(/lit/);
    await page.waitForTimeout(300);
    await expect(opts).toHaveCount(2);
    // Прошло 300 мс: повтор зажатой клавиши (Enter и цифры) — нет, обычное нажатие — подсвеченный вариант
    await page.clock.runFor(350);
    await page.evaluate(() => {
      for (const [key, code] of [['Enter', 'Enter'], ['2', 'Digit2']]) document.dispatchEvent(new KeyboardEvent('keydown', { key, code, repeat: true, bubbles: true }));
    });
    await page.waitForTimeout(300);
    await expect(opts).toHaveCount(2);
    await page.keyboard.press('Enter');
    await expect(text).toHaveText('Main 1');
    await page.clock.resume();
  });

  test('«Авто» ждёт на выборе и после него листает дальше; пропуск встаёт на выборе и после выбора идёт дальше', async ({ page }) => {
    await page.clock.install();
    await mockScene(page, { scene: () => branchSteps() });
    await openScene(page);
    const { text, opts } = ui(page);
    await expect(text).toHaveText('Line 1');
    await page.keyboard.press('KeyA');
    await expect(opts).toHaveCount(2, { timeout: 10_000 });
    // Полминуты — выбор стоит
    await page.clock.runFor(30_000);
    await expect(opts).toHaveCount(2);
    await page.keyboard.press('Digit2');
    await expect(text).toHaveText('Tea 1');
    await expect(text).toHaveText('Tea 2', { timeout: 5000 });
    await page.keyboard.press('KeyA');
    // Пропуск с начала: встаёт на выборе, кнопка нажата
    await page.locator('.scene-seek .seek-line').focus();
    await page.keyboard.press('Home');
    await expect(text).toHaveText('Line 1');
    const skip = page.locator('.scene .gallery-play', { hasText: 'Пропуск' });
    await pressRow(page, 'Пропуск');
    await expect(opts).toHaveCount(2);
    await page.waitForTimeout(800);
    await expect(opts).toHaveCount(2);
    await expect(skip).toHaveAttribute('aria-pressed', 'true');
    // Выбрали — пропуск идёт дальше до конца сцены
    await page.keyboard.press('Digit1');
    await expect(page.locator('.scene-end')).toBeVisible();
  });

  test('очередь «Смотреть подряд» с «Авто»: отсчёт по подсвеченному берёт главный; клавиша и мышь над кнопками его останавливают', async ({ page }) => {
    // Три сцены подряд с настоящими паузами «Авто» — 27 с даже на свободной машине: обычных 30 с мало
    test.setTimeout(90_000);
    await page.clock.install();
    const albums = [1, 2, 3].map((i) => ({ key: `events/0000${i}/Choice ${i}`, album: { sum: { l: 7, p: 3, c: 1 } } }));
    const { urls } = await mockScene(page, { albums, scene: () => branchSteps() });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await page.locator('.gallery-source', { hasText: 'Сцены' }).click({ timeout: 20_000 });
    await page.locator('.gallery-tools .gallery-play', { hasText: 'Смотреть подряд' }).click();
    const { text, opts } = ui(page);
    await expect(text).toHaveText('Line 1');
    await page.keyboard.press('KeyA');
    // Отсчёт: полоска у подсвеченного (главного), 6 с при обычном темпе — и вариант берётся сам
    await expect(opts).toHaveCount(2, { timeout: 10_000 });
    await expect(opts.nth(0)).toHaveClass(/counting/);
    await expect(opts.nth(0)).toHaveAttribute('style', /--count:\s*6000ms/);
    await page.clock.runFor(6200);
    await expect(text).toHaveText('Main 1');
    await expect(page.locator('.scene-end')).toBeVisible({ timeout: 15_000 });
    // Вторая сцена очереди: клавиша останавливает отсчёт, выбор ждёт человека
    await page.keyboard.press('Space');
    await expect.poll(() => urls.length).toBe(2);
    await expect(opts).toHaveCount(2, { timeout: 10_000 });
    await expect(opts.nth(0)).toHaveClass(/counting/);
    await page.keyboard.press('Shift');
    await expect(page.locator('.scene-choose-opt.counting')).toHaveCount(0);
    await page.clock.runFor(10_000);
    await expect(opts).toHaveCount(2);
    await page.keyboard.press('Digit2');
    await expect(text).toHaveText('Tea 1');
    await expect(page.locator('.scene-end')).toBeVisible({ timeout: 15_000 });
    // Третья: мышь над кнопками останавливает тоже
    await page.keyboard.press('Space');
    await expect.poll(() => urls.length).toBe(3);
    await expect(opts).toHaveCount(2, { timeout: 10_000 });
    await expect(opts.nth(0)).toHaveClass(/counting/);
    const box = await opts.nth(1).boundingBox();
    await page.mouse.move(box.x + 20, box.y + box.height / 2);
    await page.mouse.move(box.x + 30, box.y + box.height / 2);
    await expect(page.locator('.scene-choose-opt.counting')).toHaveCount(0);
    await page.clock.runFor(10_000);
    await expect(opts).toHaveCount(2);
  });

  test('очередь с «Авто»: выбор встал под открытым «⋯» — отсчёт ждёт и сам вариант не берёт; меню закрыли — отсчёт идёт', async ({ page }) => {
    test.setTimeout(60_000);
    await page.clock.install();
    // Перед выбором — пауза события: реплики на экране нет, в это время и открывают меню
    await mockScene(page, { scene: () => { const d = branchSteps(); d.steps.splice(3, 0, { k: 'wait', n: 240 }); return d; } });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await page.locator('.gallery-source', { hasText: 'Сцены' }).click({ timeout: 20_000 });
    await page.locator('.gallery-tools .gallery-play', { hasText: 'Смотреть подряд' }).click();
    const { text, opts } = ui(page);
    await expect(text).toHaveText('Line 1');
    await page.keyboard.press('KeyA');
    await expect(text).toHaveText('Question?', { timeout: 10_000 });
    await expect(text).toHaveCount(0);
    await sceneRow(page, /./);
    await expect(opts).toHaveCount(2, { timeout: 10_000 });
    await page.clock.runFor(10_000);
    await expect(opts).toHaveCount(2);
    await expect(page.locator('.scene-choose-opt.counting')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(sceneMenu(page)).toHaveCount(0);
    await expect(opts.nth(0)).toHaveClass(/counting/);
    await page.clock.runFor(6200);
    await expect(text).toHaveText('Main 1');
  });

  test('копия сцены и длинная ветка — бледные, не нажимаются, под подписью — почему; пустой вариант ведёт сразу к продолжению', async ({ page }) => {
    const options = ['Only Cake ?', 'Cake + Tea ?', 'Another scene', 'Cancel', 'Very long'];
    await mockScene(page, { scene: () => branchSteps({ options, kinds: ['main', 'branch', 'copy', 'empty', 'big'] }) });
    await openScene(page);
    const { text, opts } = ui(page);
    await expect(text).toHaveText('Line 1');
    await page.keyboard.press('Space');
    await page.keyboard.press('Space');
    await expect(opts).toHaveCount(5);
    await expect(opts.nth(2)).toHaveClass(/off/);
    await expect(opts.nth(2)).toHaveAttribute('aria-disabled', 'true');
    await expect(opts.nth(2).locator('small')).toHaveText('Этот вариант — отдельная сцена в списке');
    await expect(opts.nth(4).locator('small')).toHaveText('Эту ветку плеер не показывает: она слишком длинная');
    await expect(opts.nth(3)).not.toHaveClass(/off/);
    // Ни цифрой, ни мышью
    await page.keyboard.press('Digit3');
    // Бледный вариант для Playwright «не нажимается» (aria-disabled) — жмём силой, как человек мышью
    await opts.nth(4).click({ force: true });
    await page.waitForTimeout(400);
    await expect(opts).toHaveCount(5);
    // ↓ обходит бледные: с главного — 2, потом 4
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(opts.nth(3)).toHaveClass(/lit/);
    // «Без текста» (V): кнопки остаются, бледнее; цифры работают
    await page.keyboard.press('KeyV');
    await expect(page.locator('.scene-choose.faint')).toBeVisible();
    // Пустой вариант — сразу продолжение
    await page.keyboard.press('Digit4');
    await page.keyboard.press('KeyV');
    await expect(text).toHaveText('After 1');
    await expect(ui(page).total).toHaveText('5');
  });

  test('то же меню второй раз по дороге: другой вариант ведёт в свою ветку, первый ответ остаётся; «назад», полоса, закрыли и продолжили', async ({ page }) => {
    await mockScene(page, { scene: () => twiceSteps() });
    await openScene(page);
    const { text, opts, total, pos } = ui(page);
    const go = async (key, line) => { await page.keyboard.press(key); await expect(text).toHaveText(line); };
    const menu = async (key) => { await page.keyboard.press(key); await expect(opts).toHaveCount(3); };
    await expect(text).toHaveText('Line 1');
    await menu('Space');
    await go('Digit2', 'Seven 1');
    await go('Space', 'Seven 2');
    await go('Space', 'Hall');
    await menu('Space');
    // Меню то же — у пройденного варианта точка, а подсвечен главный: второй раз ещё не отвечали
    await expect(opts.nth(1).locator('.scene-choose-dot')).toHaveCount(1);
    await expect(opts.nth(0)).toHaveClass(/lit/);
    await go('Digit3', 'Again 8');
    await expect(scenePic(page)).toHaveAttribute('src', /pic2\.png/);
    await expect(total).toHaveText('9');
    await expect(pos).toHaveText('7');
    // «Назад» — по тому же пути: ответ второго раза первый не поменял
    await menu('ArrowLeft');
    await expect(opts.nth(2)).toHaveClass(/lit/);
    await go('ArrowLeft', 'Hall');
    await go('ArrowLeft', 'Seven 2');
    await go('Space', 'Hall');
    await menu('Space');
    await go('Digit2', 'Again 7');
    await go('Space', 'End 1');
    await page.keyboard.press('Escape');
    await expect(page.locator('.scene')).toHaveCount(0);
    await page.locator('.gallery-play', { hasText: /^\s*(Смотреть сцену|Сцена)\s*$/ }).click();
    await expect(text).toHaveText('End 1');
    expect([await pos.textContent(), await total.textContent()]).toEqual(['8', '9']);
    await go('ArrowLeft', 'Again 7');
    await menu('ArrowLeft');
    await go('ArrowLeft', 'Hall');
    await go('ArrowLeft', 'Seven 2');
    // Полоса вперёд через оба меню — по взятым вариантам
    await page.locator('.scene-seek .seek-line').focus();
    await go('End', 'End 2');
    await go('ArrowLeft', 'End 1');
    await go('ArrowLeft', 'Again 7');
  });

  test('место, запомненное прежней версией (один ответ на все разы меню), открывается на той же реплике', async ({ page }) => {
    await mockScene(page, { scene: () => twiceSteps() });
    await openScene(page);
    const { text, opts, pos } = ui(page);
    await expect(text).toHaveText('Line 1');
    await page.keyboard.press('Space');
    await expect(opts).toHaveCount(3);
    for (const [key, line] of [['Digit2', 'Seven 1'], ['Space', 'Seven 2'], ['Space', 'Hall']]) { await page.keyboard.press(key); await expect(text).toHaveText(line); }
    await page.keyboard.press('Escape');
    await expect(page.locator('.scene')).toHaveCount(0);
    // Так эту сцену записала бы прежняя версия на седьмой остановке: «Again 7» — второй раз тот же вариант
    await page.evaluate(() => {
      const list = JSON.parse(localStorage.getItem('rpg_scene_at'));
      delete list[0].nth;
      list[0].stop = 6;
      localStorage.setItem('rpg_scene_at', JSON.stringify(list));
    });
    await page.locator('.gallery-play', { hasText: /^\s*(Смотреть сцену|Сцена)\s*$/ }).click();
    await expect(text).toHaveText('Again 7');
    await expect(pos).toHaveText('7');
  });

  test('кнопка-картинка игры («имя|x|y») подписана именем, без букв — номером; в найденной реплике тоже, а открывается сцена на том же выборе', async ({ page }) => {
    const options = ['Tea_Menu|640|410', '012|300|60'];
    const hit = { stop: 2, lang: 'en', who: '', choice: true, text: options.join('\n'), hl: [[4, 8]], pic: 'pic0.png' };
    const found = { game: 'Starfall_Inn', key: 'events/00001/Night scene', n: 0, kind: 'cg', title: 'Ночная сцена', cover: 'pic0.png', lines: [hit], more: 0 };
    await page.route(/\/api\/lines\/search\?/, (route) => route.fulfill({ json: { total: 1, games: [{ id: 'Starfall_Inn', lines: 1, scenes: 1 }], indexed: 1, library: 1, building: null, scenes: [found] } }));
    // Выбор без веток — простым списком
    let kinds = null;
    await mockScene(page, { scene: () => branchSteps({ options, kinds }) });
    await openScene(page);
    for (const line of ['Line 1', 'Question?']) { await expect(ui(page).text).toHaveText(line); await page.keyboard.press('Space'); }
    await expect(page.locator('.scene-choices li')).toHaveText(['Tea Menu', 'Вариант 2']);
    // С ветками — кнопками, и так же у плитки поиска
    kinds = ['main', 'branch'];
    await page.goto('/');
    await page.locator('.header-search input').fill('Menu');
    const tile = page.locator('.line-shelf .line-tile');
    await expect(tile.locator('.tile-quote')).toHaveText('Tea Menu Вариант 2');
    await expect(tile.locator('.line-hit')).toHaveText('Menu');
    await tile.click();
    await expect(page.locator('.scene-choose-label')).toHaveText(['Tea Menu', 'Вариант 2']);
  });

  test('смена языка на выборе и в ветке: текст другой, маршрут и взятый вариант те же', async ({ page }) => {
    const scene = (url) => {
      const lang = url.searchParams.get('lang') === 'en' ? 'en' : 'zh';
      return { ...branchSteps({ tail: lang === 'en' ? ' en' : '' }), lang, langs: [{ code: 'zh', orig: true }, { code: 'en', n: 10 }] };
    };
    await mockScene(page, { scene });
    await openScene(page);
    const { text, opts, total, pos } = ui(page);
    await toChoice(page);
    await page.keyboard.press('Digit2');
    await expect(text).toHaveText('Tea 1');
    await page.keyboard.press('Space');
    await expect(text).toHaveText('Tea 2');
    await page.keyboard.press('KeyL');
    await expect(text).toHaveText('Tea 2 en');
    await expect(total).toHaveText('8');
    await expect(pos).toHaveText('5');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await expect(opts).toHaveCount(2);
    await expect(page.locator('.scene-choose-label')).toHaveText(['Only Cake ? en', 'Cake + Tea ? en']);
    await expect(opts.nth(1)).toHaveClass(/lit/);
    await expect(opts.nth(1).locator('.scene-choose-dot')).toHaveCount(1);
    // Язык на самом выборе: кнопки на месте, подсветка та же
    await page.keyboard.press('KeyL');
    await expect(page.locator('.scene-choose-label')).toHaveText(['Only Cake ?', 'Cake + Tea ?']);
    await expect(opts.nth(1)).toHaveClass(/lit/);
  });

  test('поиск по репликам: реплика в ветке — плеер встаёт в ветке с её картинкой, ← — к выбору', async ({ page }) => {
    // Номер остановки по порядку сервера: верхний список 0–6, ветка 2 — с 7 (Tea 2 — 8)
    const hit = { stop: 8, lang: 'en', who: '', text: 'Tea 2', hl: [[0, 3]], pic: 'pic2.png' };
    const found = { game: 'Starfall_Inn', key: 'events/00001/Night scene', n: 0, kind: 'cg', title: 'Ночная сцена', cover: 'pic0.png', lines: [hit], more: 0 };
    await page.route(/\/api\/lines\/search\?/, (route) => route.fulfill({ json: { total: 1, games: [{ id: 'Starfall_Inn', lines: 1, scenes: 1 }], indexed: 1, library: 1, building: null, scenes: [found] } }));
    await mockScene(page, { scene: () => branchSteps() });
    await openLibrary(page);
    await page.locator('.header-search input').fill('Tea');
    await page.locator('.line-shelf .line-tile').click();
    const { text, opts, total, pos } = ui(page);
    await expect(text).toHaveText('Tea 2');
    await expect(scenePic(page)).toHaveAttribute('src', /pic2\.png/);
    await expect(total).toHaveText('8');
    await expect(pos).toHaveText('5');
    await page.keyboard.press('ArrowLeft');
    await expect(text).toHaveText('Tea 1');
    await page.keyboard.press('ArrowLeft');
    await expect(opts).toHaveCount(2);
    await expect(opts.nth(1)).toHaveClass(/lit/);
  });

  test('«Без спойлеров»: в запросе nospoil=1; закрытый вариант — замок и подпись, нажатие, цифра и Enter меняют подпись, второе играет ветку; открытый дальше не закрывается', async ({ page }) => {
    const { urls } = await mockScene(page, { scene: () => branchSteps({ lk: [1] }) });
    await openScene(page);
    const { text, opts } = ui(page);
    await expect(text).toHaveText('Line 1');
    expect(urls[0].searchParams.get('nospoil')).toBe('1');
    await toChoice(page);
    // Закрыт второй: замок, подпись «Не выбирали в игре»; первый открыт, подсвечен главный
    await expect(opts.nth(1).locator('.scene-choose-lock')).toHaveCount(1);
    await expect(opts.nth(0).locator('.scene-choose-lock')).toHaveCount(0);
    await expect(opts.nth(1).locator('small')).toHaveText('Не выбирали в игре');
    await expect(page.locator('.scene-choose-label').nth(1)).toContainText('Cake + Tea ?');
    await expect(opts.nth(0)).toHaveClass(/lit/);
    // Касание/клик: первое меняет подпись и переносит подсветку, ветка не играет; второе — играет
    await opts.nth(1).click();
    await expect(opts.nth(1).locator('small')).toHaveText('Нажмите ещё раз, чтобы посмотреть');
    await expect(opts.nth(1)).toHaveClass(/lit/);
    await expect(opts).toHaveCount(2);
    await opts.nth(1).click();
    await expect(text).toHaveText('Tea 1');
    // Назад к выбору: вариант открыт в этом показе — замка нет
    await page.keyboard.press('ArrowLeft');
    await expect(opts).toHaveCount(2);
    await expect(opts.nth(1).locator('.scene-choose-lock')).toHaveCount(0);
    await expect(opts.nth(1).locator('small')).toHaveCount(0);
    await page.keyboard.press('Digit1');
    await expect(text).toHaveText('Main 1');
  });

  test('«Без спойлеров»: цифра и Enter — тоже два нажатия', async ({ page }) => {
    await mockScene(page, { scene: () => branchSteps({ lk: [1] }) });
    await openScene(page);
    const { text, opts } = ui(page);
    await toChoice(page);
    await page.keyboard.press('Digit2');
    await expect(opts.nth(1).locator('small')).toHaveText('Нажмите ещё раз, чтобы посмотреть');
    await expect(opts).toHaveCount(2);
    await page.keyboard.press('Digit2');
    await expect(text).toHaveText('Tea 1');
    await page.keyboard.press('ArrowLeft');
    await expect(opts).toHaveCount(2);
    // Открытый в показе вариант с Enter: подсветка на нём (взят) — один Enter
    await page.waitForTimeout(400);
    await page.keyboard.press('Enter');
    await expect(text).toHaveText('Tea 1');
  });

  test('«Без спойлеров»: Enter на закрытом — сначала подпись, потом ветка', async ({ page }) => {
    const { urls } = await mockScene(page, { scene: (url) => branchSteps({ lk: url.searchParams.get('nospoil') ? [1] : null }) });
    await openScene(page);
    const { text, opts } = ui(page);
    await toChoice(page);
    await page.waitForTimeout(400);
    await page.keyboard.press('ArrowDown');
    await expect(opts.nth(1)).toHaveClass(/lit/);
    await page.keyboard.press('Enter');
    await expect(opts.nth(1).locator('small')).toHaveText('Нажмите ещё раз, чтобы посмотреть');
    await page.waitForTimeout(400);
    await page.keyboard.press('Enter');
    await expect(text).toHaveText('Tea 1');
    expect(urls.length).toBe(1);
  });

  test('«Без спойлеров» выключен: запрос без nospoil, замков нет', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('rpg_scenes_nospoil', '0'));
    const { urls } = await mockScene(page, { scene: (url) => branchSteps({ lk: url.searchParams.get('nospoil') ? [1] : null }) });
    await openScene(page);
    await toChoice(page);
    expect(urls[0].searchParams.has('nospoil')).toBe(false);
    await expect(page.locator('.scene-choose-lock')).toHaveCount(0);
  });

  test('«Без спойлеров»: главный закрыт — по умолчанию идёт первый открытый: маршрут и подсветка', async ({ page }) => {
    await mockScene(page, { scene: () => branchSteps({ lk: [0] }) });
    await openScene(page);
    const { text, opts, total } = ui(page);
    // Маршрут по умолчанию — через открытый вариант 2: 8 реплик, а не 7
    await expect(text).toHaveText('Line 1');
    await expect(total).toHaveText('8');
    await toChoice(page);
    await expect(opts.nth(1)).toHaveClass(/lit/);
    await expect(opts.nth(0).locator('.scene-choose-lock')).toHaveCount(1);
    await page.waitForTimeout(400);
    await page.keyboard.press('Enter');
    await expect(text).toHaveText('Tea 1');
  });

  test('«Без спойлеров»: закрыты все варианты — подсвечен главный, у обоих замок', async ({ page }) => {
    await mockScene(page, { scene: () => branchSteps({ lk: [0, 1] }) });
    await openScene(page);
    const { opts } = ui(page);
    await toChoice(page);
    await expect(opts.nth(0)).toHaveClass(/lit/);
    await expect(page.locator('.scene-choose-lock')).toHaveCount(2);
  });

  test('«Без спойлеров»: закрыты все варианты — маршрут кончается на выборе, полоса вперёд встаёт на него', async ({ page }) => {
    await mockScene(page, { scene: () => branchSteps({ lk: [0, 1] }) });
    await openScene(page);
    const { opts, total, pos } = ui(page);
    await expect(total).toHaveText('3');
    await page.locator('.scene-seek .seek-line').focus();
    await page.keyboard.press('End');
    await expect(opts).toHaveCount(2);
    await expect(pos).toHaveText('3');
    // Ветки и продолжения не показаны: на выборе строки нет
    await expect(page.locator('.scene-text')).toHaveCount(0);
  });

  test('«Без спойлеров»: поиск по репликам нашёл реплику в закрытой ветке — плеер встаёт на самом выборе', async ({ page }) => {
    const hit = { stop: 8, lang: 'en', who: '', text: 'Tea 2', hl: [[0, 3]], pic: 'pic2.png' };
    const found = { game: 'Starfall_Inn', key: 'events/00001/Night scene', n: 0, kind: 'cg', title: 'Ночная сцена', cover: 'pic0.png', lines: [hit], more: 0 };
    await page.route(/\/api\/lines\/search\?/, (route) => route.fulfill({ json: { total: 1, games: [{ id: 'Starfall_Inn', lines: 1, scenes: 1 }], indexed: 1, library: 1, building: null, scenes: [found] } }));
    await mockScene(page, { scene: () => branchSteps({ lk: [1] }) });
    await openLibrary(page);
    await page.locator('.header-search input').fill('Tea');
    await page.locator('.line-shelf .line-tile').click();
    const { text, opts } = ui(page);
    await expect(opts).toHaveCount(2);
    await expect(text).toHaveCount(0);
    await expect(opts.nth(1).locator('.scene-choose-lock')).toHaveCount(1);
  });

  test('«Без спойлеров»: поиск по репликам нашёл реплику в закрытом главном варианте — плеер встаёт на самом выборе, а не на строке другой ветки', async ({ page }) => {
    const hit = { stop: 3, lang: 'en', who: '', text: 'Main 1', hl: [[0, 4]], pic: 'pic1.png' };
    const found = { game: 'Starfall_Inn', key: 'events/00001/Night scene', n: 0, kind: 'cg', title: 'Ночная сцена', cover: 'pic0.png', lines: [hit], more: 0 };
    await page.route(/\/api\/lines\/search\?/, (route) => route.fulfill({ json: { total: 1, games: [{ id: 'Starfall_Inn', lines: 1, scenes: 1 }], indexed: 1, library: 1, building: null, scenes: [found] } }));
    await mockScene(page, { scene: () => branchSteps({ lk: [0] }) });
    await openLibrary(page);
    await page.locator('.header-search input').fill('Main');
    await page.locator('.line-shelf .line-tile').click();
    const { text, opts } = ui(page);
    await expect(opts).toHaveCount(2);
    await expect(text).toHaveCount(0);
    await expect(opts.nth(0).locator('.scene-choose-lock')).toHaveCount(1);
    // Выбор пройти нельзя без двух нажатий: первое только взводит подпись
    await opts.nth(0).click();
    await expect(opts.nth(0).locator('small')).toHaveText('Нажмите ещё раз, чтобы посмотреть');
    await expect(opts).toHaveCount(2);
  });

  test('«Без спойлеров»: подсветка ушла с закрытого варианта — первое нажатие снова только взводит', async ({ page }) => {
    await mockScene(page, { scene: () => branchSteps({ lk: [0, 1] }) });
    await openScene(page);
    const { opts } = ui(page);
    await toChoice(page);
    await opts.nth(0).click();
    await expect(opts.nth(0).locator('small')).toHaveText('Нажмите ещё раз, чтобы посмотреть');
    // Стрелка переносит подсветку на другой вариант — первый снова «не выбирали»
    await page.keyboard.press('ArrowDown');
    await expect(opts.nth(1)).toHaveClass(/lit/);
    await expect(opts.nth(0).locator('small')).toHaveText('Не выбирали в игре');
    await opts.nth(0).click();
    await expect(opts.nth(0).locator('small')).toHaveText('Нажмите ещё раз, чтобы посмотреть');
    await expect(opts).toHaveCount(2);
  });

  test('«Без спойлеров»: в очереди отсчёт идёт по открытому варианту и не берёт закрытый; закрыты все — отсчёта нет', async ({ page }) => {
    await page.clock.install();
    const albums = [1, 2].map((i) => ({ key: `events/0000${i}/Choice ${i}`, album: { sum: { l: 7, p: 3, c: 1 } } }));
    let lk = [0];
    await mockScene(page, { albums, scene: () => branchSteps({ lk }) });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await page.locator('.gallery-source', { hasText: 'Сцены' }).click({ timeout: 20_000 });
    await page.locator('.gallery-tools .gallery-play', { hasText: 'Смотреть подряд' }).click();
    const { text, opts } = ui(page);
    await expect(text).toHaveText('Line 1');
    await page.keyboard.press('KeyA');
    // Главный закрыт: полоска у второго, он и берётся
    await expect(opts).toHaveCount(2, { timeout: 10_000 });
    await expect(opts.nth(1)).toHaveClass(/counting/);
    await expect(opts.nth(0)).not.toHaveClass(/counting/);
    await page.clock.runFor(6200);
    await expect(text).toHaveText('Tea 1');
    await expect(page.locator('.scene-end')).toBeVisible({ timeout: 15_000 });
    // Вторая сцена: закрыты оба — отсчёта нет, выбор ждёт человека
    lk = [0, 1];
    await page.keyboard.press('Space');
    await expect(opts).toHaveCount(2, { timeout: 10_000 });
    await expect(page.locator('.scene-choose-opt.counting')).toHaveCount(0);
    await page.clock.runFor(10_000);
    await expect(opts).toHaveCount(2);
  });

  // Список без веток — простым текстом, не кнопками; вариант, по которому идёт сцена, отмечен, под
  // списком — почему касание его не выбирает
  test('старый сценарий: выбор без веток — простой список без рамок, взятый отмечен, пробел проходит его по главному', async ({ page }) => {
    await mockScene(page, { scene: () => branchSteps({ kinds: null }) });
    await openScene(page);
    const { text } = ui(page);
    await expect(text).toHaveText('Line 1');
    await expect(page.locator('.scene-seek .seek-mark')).toHaveCount(0);
    await page.keyboard.press('Space');
    await page.keyboard.press('Space');
    const items = page.locator('.scene-choices li');
    await expect(items).toHaveText(['Only Cake ?', 'Cake + Tea ?']);
    await expect(page.locator('.scene-choices li.taken')).toHaveText('Only Cake ?');
    await expect(page.locator('.scene-choices li.taken')).toHaveAttribute('aria-current', 'true');
    await expect(page.locator('.scene-choices-why')).toHaveText('Сцена идёт по отмеченному варианту');
    // Не похоже на кнопки: ни рамки, ни заливки; отметка взятого — ромб, другой тише
    for (const li of await items.all()) {
      expect(await li.evaluate((el) => { const c = getComputedStyle(el); return [c.borderTopWidth, c.backgroundColor]; })).toEqual(['0px', 'rgba(0, 0, 0, 0)']);
    }
    expect(await page.locator('.scene-choices li.taken').evaluate((el) => getComputedStyle(el, '::before').transform)).not.toBe('none');
    expect(await items.nth(1).evaluate((el) => getComputedStyle(el, '::before').content)).toBe('none');
    await expect(page.locator('.scene-choose')).toHaveCount(0);
    await page.keyboard.press('Space');
    await expect(text).toHaveText('Main 1');
  });

  // Меню, у которого другие варианты пустые («Смотреть? Да / Нет» комнаты воспоминаний, сервер ставит e), — молча мимо: ни списка,
  // ни остановки; «назад» с первой реплики после него не застревает на нём
  test('меню с пустыми другими вариантами (e) плеер проходит молча, «назад» его перешагивает', async ({ page }) => {
    const say = (t) => ({ k: 'say', who: '', text: t });
    const menu = { k: 'choice', o: ['Смотреть?', 'Нет'], i: 0, e: 1 };
    await mockScene(page, { scene: () => ({ files: ['pic0.png', 'pic1.png'], screen: { w: 816, h: 624 }, steps: [
      menu, { k: 'pic', i: 0 }, say('Start'), say('Line 1'), { ...menu }, { k: 'pic', i: 1 }, say('Main 1'), say('Main 2')] }) });
    await openScene(page);
    const { text } = ui(page);
    // Меню в самом начале — сцена сразу с первой реплики
    await expect(text).toHaveText('Start');
    await page.keyboard.press('Space');
    await expect(text).toHaveText('Line 1');
    await page.keyboard.press('Space');
    await expect(text).toHaveText('Main 1');
    await expect(page.locator('.scene-choices, .scene-choose')).toHaveCount(0);
    await expect(scenePic(page)).toHaveAttribute('src', /pic1\.png/);
    // Назад — на реплику до меню, а не на само меню (и не та же реплика)
    await page.keyboard.press('ArrowLeft');
    await expect(text).toHaveText('Line 1');
    await page.keyboard.press('ArrowLeft');
    await expect(text).toHaveText('Start');
    await page.keyboard.press('ArrowLeft');
    await expect(text).toHaveText('Start');
    await page.waitForTimeout(300);
    await expect(page.locator('.scene-choices')).toHaveCount(0);
  });

  // Молчаливое меню в середине и последним в сцене. Полоса в самый конец и «назад» с конца встают на последнюю
  // реплику, а не на меню (иначе плеер уходил к «Конец сцены», а полоса оставалась на меню); «Авто» проходит меню, а выбор
  // с ветками рядом ждёт кнопками, как всегда
  test('молчаливое меню в середине и в конце сцены: полоса, «назад» и «Авто» встают на реплики; выбор с ветками — кнопками', async ({ page }) => {
    await page.clock.install();
    const menu = () => ({ k: 'choice', o: ['Смотреть?', 'Нет'], i: 0, e: 1 });
    const base = branchSteps();
    // Line 1, меню, Question?, выбор с ветками, Main 1–2, After 1–2, меню: остановки 0–8
    const steps = [...base.steps.slice(0, 2), menu(), ...base.steps.slice(2), menu()];
    await mockScene(page, { scene: () => ({ ...base, steps }) });
    await openScene(page);
    const { text, opts, total, pos } = ui(page);
    await expect(text).toHaveText('Line 1');
    await expect(total).toHaveText('9');
    // Вперёд с реплики перед молчаливым меню — реплика после него
    await page.keyboard.press('ArrowRight');
    await expect(text).toHaveText('Question?');
    await expect(pos).toHaveText('3');
    // «Авто»: выбор с ветками ждёт кнопками; после варианта — до конца, мимо последнего меню
    await page.keyboard.press('KeyA');
    await expect(opts).toHaveCount(2, { timeout: 10_000 });
    await page.clock.runFor(20_000);
    await expect(opts).toHaveCount(2);
    await page.keyboard.press('Digit1');
    await expect(text).toHaveText('Main 1');
    for (let i = 0; i < 12 && !(await page.locator('.scene-end').isVisible()); i++) await page.clock.runFor(5000);
    await expect(page.locator('.scene-end')).toBeVisible();
    await page.keyboard.press('KeyA');
    // Назад с конца — последняя реплика, не меню
    await page.keyboard.press('ArrowLeft');
    await expect(text).toHaveText('After 2');
    await expect(pos).toHaveText('8');
    // Полоса в самый конец (на меню) — та же последняя реплика, а не «Конец сцены»
    await page.keyboard.press('ArrowLeft');
    await expect(text).toHaveText('After 1');
    await page.locator('.scene-seek .seek-line').focus();
    await page.keyboard.press('End');
    await expect(text).toHaveText('After 2');
    await expect(pos).toHaveText('8');
    await expect(page.locator('.scene-end')).toHaveCount(0);
    await expect(page.locator('.scene-choices, .scene-choose')).toHaveCount(0);
    // И дальше — конец сцены (пробел на полосе — её клавиша, поэтому кнопкой)
    await page.locator('.scene-bar .gallery-play[aria-label="Следующая реплика"]').click();
    await expect(page.locator('.scene-end')).toBeVisible();
  });
});
