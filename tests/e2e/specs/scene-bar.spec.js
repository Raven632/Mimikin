import { test, expect } from '../fixtures.js';
import { mockScene, openScene, sceneRow, sceneMenu, pressRow } from '../scene.js';

// Кнопки под сценой на компьютере: один ряд, на виду — то, что нажимают в каждой сцене,
// остальное строками «⋯». Телефон — scene-bar.phone.spec.js
const say = (i) => ({ k: 'say', who: '', text: `Line ${i}` });
const lines = (n) => [{ k: 'pic', i: 0 }, ...Array.from({ length: n }, (_, i) => say(i + 1))];
const LANGS = { lang: 'en', langs: [{ code: 'ja', orig: true }, { code: 'en', n: 8 }, { code: 'ru', n: 8 }] };
const bar = (page) => page.locator('.scene-bar .gallery-play');
const names = (page) => bar(page).evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') || el.textContent.trim()));
const text = (page) => page.locator('.scene-text');

test.describe('плеер сцены: один ряд кнопок', () => {
  test('на виду — один ряд, «Без текста» словом; остальное под «⋯» с клавишами и пояснениями', async ({ page }) => {
    await mockScene(page, { scene: () => ({ files: ['pic0.png'], ...LANGS, steps: lines(8) }) });
    await openScene(page);
    await expect(text(page)).toHaveText('Line 1');
    const full = await page.evaluate(() => document.fullscreenEnabled);
    expect(await names(page)).toEqual(['Предыдущая реплика', 'Следующая реплика', 'Авто', 'Без текста', 'Выключить звук', 'В избранное', ...(full ? ['Во весь экран'] : []), 'Ещё']);
    await expect(bar(page).filter({ hasText: 'Без текста' })).toBeVisible();
    // Одна строка: у всех кнопок один верх
    expect(new Set(await bar(page).evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)))).size).toBe(1);
    // «Назад» и «Дальше» — сдвоенная кнопка: половины вплотную
    const [a, b] = [await bar(page).nth(0).boundingBox(), await bar(page).nth(1).boundingBox()];
    expect(Math.abs(a.x + a.width - b.x)).toBeLessThanOrEqual(1.5);
    // Подсказки с клавишами — у всех кнопок ряда, кроме «Ещё»
    const tips = await bar(page).evaluateAll((els) => els.slice(0, -1).map((el) => /\(key \S+\)/.exec(el.dataset.tip || '')?.[0] || el.dataset.tipKey || ''));
    expect(tips.every(Boolean), tips.join('|')).toBe(true);

    await expect(await sceneRow(page, /./)).toHaveText([/^Пропуск\s*Ctrl$/, 'Текст сразу', /^Темп «Авто»\s*Обычно$/, /^Язык текста\s*English\s*L$/]);
    const row = async (label) => sceneRow(page, label);
    await expect(await row('Текст сразу')).toHaveAttribute('data-tip', /целиком, без печати по буквам/);
    await expect(await row('Темп «Авто»')).toHaveAttribute('data-tip', /Сколько времени на реплику/);
    await expect(await row('Пропуск')).toHaveAttribute('data-tip', /Можно держать Ctrl/);
    // Значки «Без текста» и «Текст сразу» разные
    const icon = (loc) => loc.locator('svg').first().evaluate((el) => el.innerHTML);
    expect(await icon(bar(page).filter({ hasText: 'Без текста' }))).not.toBe(await icon(await row('Текст сразу')));
  });

  test('включённый «Пропуск» горит в ряду на месте «Авто» и снимается одним нажатием', async ({ page }) => {
    await mockScene(page, { scene: () => ({ files: ['pic0.png'], steps: lines(60) }) });
    await openScene(page);
    await expect(text(page)).toHaveText('Line 1');
    const skip = bar(page).filter({ hasText: 'Пропуск' });
    const auto = bar(page).filter({ hasText: 'Авто' });
    await expect(skip).toHaveCount(0);
    await pressRow(page, 'Пропуск');
    await expect(skip).toHaveAttribute('aria-pressed', 'true');
    await expect(auto).toHaveCount(0);
    await expect(text(page)).not.toHaveText('Line 1');
    // Двойным — тоже: второе нажатие не включает «Авто», вставшее на его место
    await skip.dblclick();
    await expect(skip).toHaveCount(0);
    await expect(auto).toHaveAttribute('aria-pressed', 'false');
    const was = await text(page).textContent();
    await page.waitForTimeout(600);
    await expect(text(page)).toHaveText(was);
  });

  test('клавиатура и колесо: в открытом «⋯» пробел, Enter и стрелки сцену не листают, буквы работают; закрыли — фокус в сцене, пробел листает', async ({ page }) => {
    await mockScene(page, { scene: (url) => ({ files: ['pic0.png'], ...LANGS, lang: url.searchParams.get('lang') || 'en', steps: lines(8) }) });
    await openScene(page);
    await expect(text(page)).toHaveText('Line 1');
    const focused = () => page.evaluate(() => document.activeElement?.className || '');
    // Мышью: пробел и Enter — строке меню, а не сцене
    const whole = await sceneRow(page, 'Текст сразу');
    await whole.focus();
    await expect(whole).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Space');
    await expect(whole).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Enter');
    await expect(whole).toHaveAttribute('aria-checked', 'false');
    for (const key of ['ArrowRight', 'ArrowDown', 'Backspace']) await page.keyboard.press(key);
    // Фокус на строку не встал (так в Safari): пробел всё равно не реплике
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('Space');
    // Колесо при открытом меню — не реплике
    await page.mouse.move(400, 200);
    await page.mouse.wheel(0, 100);
    await page.waitForTimeout(400);
    await expect(text(page)).toHaveText('Line 1');
    await expect(sceneMenu(page)).toBeVisible();
    await page.keyboard.press('KeyL');
    await expect((await sceneRow(page, 'Язык текста')).locator('.modal-more-size').first()).toHaveText('Русский');
    // Esc закрывает только меню
    await page.keyboard.press('Escape');
    await expect(sceneMenu(page)).toHaveCount(0);
    await expect.poll(focused).toBe('scene');
    await page.keyboard.press('Space');
    await expect(text(page)).toHaveText('Line 2');

    // С клавиатуры: Enter на «⋯» открывает меню, а не листает; после Esc — тоже в сцену
    await page.locator('.scene .viewer-more-btn').focus();
    await page.keyboard.press('Enter');
    await expect(sceneMenu(page).locator('.modal-more-item').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect.poll(focused).toBe('scene');
    await page.keyboard.press('Enter');
    await expect(text(page)).toHaveText('Line 3');
  });

  test('темп и язык — из списка: текущий отмечен, берётся любой, а не следующий; после списка фокус в сцене', async ({ page }) => {
    const { urls } = await mockScene(page, { scene: () => ({ files: ['pic0.png'], ...LANGS, steps: lines(8) }) });
    await openScene(page);
    await expect(text(page)).toHaveText('Line 1');
    const opts = page.locator('.scene-pick-opt');
    await (await sceneRow(page, 'Темп «Авто»')).click();
    await expect(sceneMenu(page)).toHaveCount(0);
    await expect(opts).toHaveText(['Очень медленно', 'Медленно', 'Обычно', 'Быстро', 'Очень быстро']);
    await expect(page.locator('.scene-pick-opt.selected')).toHaveText('Обычно');
    // Список целиком в окне и над кнопкой
    const pick = await page.locator('.scene-pick').boundingBox();
    const more = await page.locator('.scene .viewer-more-btn').boundingBox();
    expect(pick.x + pick.width).toBeLessThanOrEqual(1440);
    expect(pick.y + pick.height).toBeLessThanOrEqual(more.y);
    await opts.nth(1).click();
    await expect(page.locator('.scene-pick')).toHaveCount(0);
    await expect((await sceneRow(page, 'Темп «Авто»')).locator('.modal-more-size')).toHaveText('Медленно');
    await (await sceneRow(page, 'Язык текста')).click();
    await expect(opts).toHaveText(['日本語, оригинал', 'English', 'Русский']);
    await opts.nth(0).click();
    await expect.poll(() => urls.at(-1).searchParams.get('lang')).toBe('orig');
    await page.keyboard.press('Space');
    await expect(text(page)).toHaveText('Line 2');
  });

  test('языков у сцены не стало, пока открыт их список: список уходит, «Авто» идёт дальше', async ({ page }) => {
    let free;
    const gate = new Promise((done) => { free = done; });
    const steps = lines(30);
    const { urls } = await mockScene(page, { scene: async () => {
      if (urls.length < 2) return { files: ['pic0.png'], ...LANGS, steps };
      await gate;
      return { files: ['pic0.png'], steps };
    } });
    await openScene(page);
    await expect(text(page)).toHaveText('Line 1');
    const pick = page.locator('.scene-pick');
    await (await sceneRow(page, 'Язык текста')).click();
    await page.locator('.scene-pick-opt', { hasText: 'Русский' }).click();
    await expect(pick).toHaveCount(0);
    await (await sceneRow(page, 'Язык текста')).click();
    await expect(pick).toBeVisible();
    free();
    await expect(pick).toHaveCount(0);
    await page.keyboard.press('KeyA');
    await expect(text(page)).not.toHaveText('Line 1', { timeout: 10_000 });
  });

  test('список темпа открыт: «⋯» только закрывает его, а не кладёт меню поверх; строки меню берутся с первого нажатия', async ({ page }) => {
    await mockScene(page, { scene: () => ({ files: ['pic0.png'], ...LANGS, steps: lines(8) }) });
    await openScene(page);
    await expect(text(page)).toHaveText('Line 1');
    const pick = page.locator('.scene-pick');
    await (await sceneRow(page, 'Темп «Авто»')).click();
    await expect(pick).toBeVisible();
    await page.locator('.scene .viewer-more-btn').click();
    await expect(pick).toHaveCount(0);
    await expect(sceneMenu(page)).toHaveCount(0);
    const whole = await sceneRow(page, 'Текст сразу');
    await whole.click();
    await expect(whole).toHaveAttribute('aria-checked', 'true');
    await expect(text(page)).toHaveText('Line 1');
  });

  test('правая кнопка мимо открытого «⋯» или списка только закрывает их, текст остаётся; следующая — прячет текст', async ({ page }) => {
    await mockScene(page, { scene: () => ({ files: ['pic0.png'], ...LANGS, steps: lines(8) }) });
    await openScene(page);
    await expect(text(page)).toHaveText('Line 1');
    const aside = () => page.mouse.click(400, 200, { button: 'right' });
    await sceneRow(page, /./);
    await aside();
    await expect(sceneMenu(page)).toHaveCount(0);
    await expect(text(page)).toHaveText('Line 1');
    await (await sceneRow(page, 'Темп «Авто»')).click();
    await expect(page.locator('.scene-pick')).toBeVisible();
    await aside();
    await expect(page.locator('.scene-pick')).toHaveCount(0);
    await expect(text(page)).toHaveText('Line 1');
    await aside();
    await expect(page.locator('.scene-box')).toHaveCount(0);
  });

  test('клавиатура в «⋯»: ↑ и ↓ ходят по строкам по кругу, Tab не уходит из меню под сцену', async ({ page }) => {
    await mockScene(page, { scene: () => ({ files: ['pic0.png'], ...LANGS, steps: lines(8) }) });
    await openScene(page);
    const rows = await sceneRow(page, /./);
    await expect(rows.first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(rows.nth(1)).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect(rows.last()).toBeFocused();
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => !!document.activeElement.closest('.scene .viewer-more')), `Tab ${i + 1}`).toBe(true);
    }
    await expect(text(page)).toHaveText('Line 1');
  });

  test('«Пропуск» с зажатым Ctrl встаёт на место «Авто» и уходит — фокус клавиатуры остаётся на этой кнопке', async ({ page }) => {
    await mockScene(page, { scene: () => ({ files: ['pic0.png'], steps: lines(60) }) });
    await openScene(page);
    await expect(text(page)).toHaveText('Line 1');
    const spot = bar(page).nth(2);
    await spot.focus();
    await page.keyboard.down('Control');
    await expect(spot).toHaveClass(/scene-skip/);
    await expect(spot).toBeFocused();
    await page.keyboard.up('Control');
    await expect(spot).toContainText('Авто');
    await expect(spot).toBeFocused();
  });
});
