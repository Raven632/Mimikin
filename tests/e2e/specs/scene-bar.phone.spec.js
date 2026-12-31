import { test, expect, settled } from '../fixtures.js';
import { mockScene, sceneRow, sceneMenu, pressRow, touch } from '../scene.js';

// Кнопки под сценой на телефоне: один ряд с зонами 44 px, остальное под «⋯». Лёжа открытое меню держит панель и целиком на экране
const KEY = 'events/00001/Night scene';
const lines = (n) => [{ k: 'pic', i: 0 }, ...Array.from({ length: n }, (_, i) => ({ k: 'say', who: '', text: `Line ${i + 1}` }))];
const LANGS = { lang: 'en', langs: [{ code: 'ja', orig: true }, { code: 'en', n: 8 }, { code: 'ru', n: 8 }] };
const btns = (page) => page.locator('.scene-bar .gallery-play');
const text = (page) => page.locator('.scene-text');

// Сцена из раздела «Сцены» игры; без подписей интерфейса — язык бывает и немецкий
const open = async (page, { size: [width, height], lang = 'ru', n = 8 }) => {
  await page.setViewportSize({ width, height });
  await page.addInitScript((x) => localStorage.setItem('rpg_lang', x), lang);
  await mockScene(page, { albums: [{ key: KEY, album: { sum: { l: n, p: 1 } } }], scene: () => ({ files: ['pic0.png'], ...LANGS, steps: lines(n) }) });
  await page.goto('/');
  await page.locator('.nav-tab').nth(1).tap();
  await page.locator('.library > .game-card', { hasText: 'Starfall Inn' }).tap();
  await page.locator('.act-gallery').tap();
  await page.locator('.gallery-source').nth(1).tap({ timeout: 20_000 });
  await page.locator('.scene-tile').first().tap();
  await expect(text(page)).toHaveText('Line 1');
};
// Ряд один, каждая кнопка — под палец (44 px) и целиком на экране
const oneRow = async (page) => {
  const at = await btns(page).evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { n: el.getAttribute('aria-label') || el.textContent.trim(), x: r.left, r: r.right, y: Math.round(r.top), w: r.width, h: r.height }; }));
  expect(new Set(at.map((b) => b.y)).size, JSON.stringify(at)).toBe(1);
  for (const b of at) {
    expect(Math.min(b.w, b.h), JSON.stringify(b)).toBeGreaterThanOrEqual(43.9);
    expect(b.x, b.n).toBeGreaterThanOrEqual(0);
    expect(b.r, b.n).toBeLessThanOrEqual(page.viewportSize().width);
  }
  expect((await page.locator('.scene-bar').boundingBox()).height).toBeLessThanOrEqual(60);
  return at.map((b) => b.n);
};

test.describe('телефон: кнопки под сценой', () => {
  for (const [lang, no] of [['ru', 'Без текста'], ['de', 'Ohne Text']]) for (const width of [390, 360]) {
    test(`стоя ${width}, ${lang}: один ряд, в нём и «Без текста»; касание прячет реплику, второе возвращает ту же`, async ({ page }) => {
      await open(page, { size: [width, 800], lang });
      const spot = btns(page).nth(3);
      const row = await oneRow(page);
      expect(row).toHaveLength(6);
      expect(row[3]).toBe(no);
      // Кнопка в ряду — строки «⋯» с тем же именем нет
      await expect(await sceneRow(page, no)).toHaveCount(0);
      await page.keyboard.press('Escape');
      await spot.tap();
      await expect(page.locator('.scene-box')).toHaveCount(0);
      await expect(spot).toHaveAttribute('aria-pressed', 'true');
      await oneRow(page);
      await spot.tap();
      await expect(text(page)).toHaveText('Line 1');
      await expect(spot).toHaveAttribute('aria-pressed', 'false');
    });
  }

  test('двойное касание строки «⋯» — одно: реплика под уходящим листом не листается, список темпа остаётся открытым с прежним темпом', async ({ page }) => {
    await open(page, { size: [390, 844] });
    const twice = async (label) => {
      const row = await sceneRow(page, label);
      await settled(sceneMenu(page));
      const b = await row.boundingBox();
      const tap = () => page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
      await tap();
      await page.waitForTimeout(80);
      await tap();
      await page.waitForTimeout(600);
    };
    await twice('Заполнить');
    await expect(text(page)).toHaveText('Line 1');
    await expect(await sceneRow(page, 'Заполнить')).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await twice('Темп «Авто»');
    await expect(page.locator('.scene-pick')).toBeVisible();
    await expect(page.locator('.scene-pick-opt.selected')).toHaveText('Обычно');
    await page.locator('.scene-pick-opt').last().tap();
    await expect((await sceneRow(page, 'Темп «Авто»')).locator('.modal-more-size')).toHaveText('Очень быстро');
  });

  test('«Авто» ждёт, пока открыт лист «⋯» или список темпа: реплики под ними не уходят', async ({ page }) => {
    await open(page, { size: [390, 844], n: 40 });
    await btns(page).nth(2).tap();
    await expect(btns(page).nth(2)).toHaveAttribute('aria-pressed', 'true');
    const row = await sceneRow(page, 'Темп «Авто»');
    const was = await text(page).textContent();
    await page.waitForTimeout(4000);
    await expect(text(page)).toHaveText(was);
    await row.tap();
    await expect(page.locator('.scene-pick')).toBeVisible();
    await page.waitForTimeout(3000);
    await expect(text(page)).toHaveText(was);
    await page.locator('.scene-pick-opt').last().tap();
    await expect(text(page)).not.toHaveText(was);
  });

  test('«Назад» закрывает по одному: список темпа, лист «⋯» после поворота — а не всю сцену', async ({ page }) => {
    await open(page, { size: [390, 844] });
    const pick = page.locator('.scene-pick');
    await (await sceneRow(page, 'Темп «Авто»')).tap();
    await expect(pick).toBeVisible();
    // Записи в истории меняются не сразу: сначала снимается запись листа
    const level = () => page.evaluate(() => window.history.state?.rpgLayer || 0);
    await page.waitForTimeout(300);
    const was = await level();
    await page.goBack();
    await expect(pick).toHaveCount(0);
    await expect.poll(level).toBe(was - 1);
    await expect(text(page)).toHaveText('Line 1');
    // «⋯» при открытом списке — тоже только закрывает его
    await (await sceneRow(page, 'Темп «Авто»')).tap();
    await expect(pick).toBeVisible();
    await page.locator('.scene .viewer-more-btn').tap();
    await expect(pick).toHaveCount(0);
    await expect(sceneMenu(page)).toHaveCount(0);
    // Открыли лёжа, повернули — меню стало листом снизу
    await page.setViewportSize({ width: 844, height: 390 });
    await sceneRow(page, 'Звук');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goBack();
    await expect(sceneMenu(page)).toHaveCount(0);
    await expect(text(page)).toHaveText('Line 1');
    await page.goBack();
    await expect(page.locator('.scene')).toHaveCount(0);
  });

  test('360, немецкий: включённый «Пропуск» — в том же ряду на месте «Авто», одно касание его снимает', async ({ page }) => {
    await open(page, { size: [360, 800], lang: 'de', n: 80 });
    await pressRow(page, 'Überspringen');
    const skip = page.locator('.scene-bar').getByRole('button', { name: 'Überspringen' });
    await expect(skip).toHaveAttribute('aria-pressed', 'true');
    await oneRow(page);
    await expect(text(page)).not.toHaveText('Line 1');
    await skip.tap();
    await expect(skip).toHaveCount(0);
    await expect(btns(page).nth(2)).toContainText('Auto');
  });

  test('стоя: «Назад» закрывает лист «⋯», а не сцену; звук, «Пропуск», темп и язык — в нём', async ({ page }) => {
    await open(page, { size: [390, 844] });
    const rows = await sceneRow(page, /./);
    await expect(rows).toHaveText(['Звук', /^Пропуск/, 'Заполнить', 'Текст сразу', /^Темп «Авто»\s*Обычно$/, /^Язык текста\s*English/]);
    // Клавиш телефону не показываем
    await expect(sceneMenu(page).locator('.viewer-more-key').first()).toBeHidden();
    for (const el of await rows.all()) expect((await el.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await page.goBack();
    await expect(sceneMenu(page)).toHaveCount(0);
    await expect(text(page)).toHaveText('Line 1');
    // Касание затемнения над листом — тоже только закрывает его
    await sceneRow(page, 'Звук');
    await page.touchscreen.tap(195, 60);
    await expect(sceneMenu(page)).toHaveCount(0);
    await page.waitForTimeout(400);
    await expect(text(page)).toHaveText('Line 1');
  });

  for (const [width, height] of [[844, 390], [740, 360], [640, 360]]) {
    test(`лёжа ${width}×${height}: один ряд; открытое «⋯» держит панель, меню и список темпа целиком на экране; «Во весь экран» — строкой`, async ({ page }) => {
      await open(page, { size: [width, height] });
      await oneRow(page);
      const rows = await sceneRow(page, /./);
      // Дольше, чем панель стоит без касаний
      await page.waitForTimeout(4500);
      await expect(page.locator('.scene-ui')).not.toHaveClass(/bar-off/);
      await expect(sceneMenu(page)).toBeVisible();
      const box = await sceneMenu(page).boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
      for (const el of await rows.all()) {
        const b = await el.boundingBox();
        expect(b.height).toBeGreaterThanOrEqual(43.9);
        expect(await el.locator('.viewer-more-label').evaluate((x) => x.scrollWidth <= x.clientWidth), await el.textContent()).toBe(true);
      }
      // Темп — все пять строк сразу, без прокрутки, и целиком на экране
      await (await sceneRow(page, 'Темп «Авто»')).tap();
      await expect(page.locator('.scene-pick-opt')).toHaveCount(5);
      expect(await page.locator('.scene-pick-list').evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
      expect((await page.locator('.scene-pick').boundingBox()).y).toBeGreaterThanOrEqual(0);
      await page.locator('.scene-pick-opt').nth(0).tap();
      await expect((await sceneRow(page, 'Темп «Авто»')).locator('.modal-more-size')).toHaveText('Очень медленно');
      if (await page.evaluate(() => document.fullscreenEnabled)) {
        await pressRow(page, 'Во весь экран');
        await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
        await pressRow(page, 'Выйти из полноэкранного режима');
        await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
      }
    });
  }

  test('лёжа, экран совсем низкий: меню прокручивается пальцем до последней строки', async ({ page }) => {
    await open(page, { size: [844, 176] });
    const last = (await sceneRow(page, /./)).last();
    const box = await sceneMenu(page).boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect((await last.boundingBox()).y + 20).toBeGreaterThan(box.y + box.height);
    const t = await touch(page);
    const x = box.x + box.width / 2;
    await t.down(x, box.y + box.height - 20);
    for (let i = 1; i <= 8; i++) await t.move(x, box.y + box.height - 20 - i * 14);
    await t.up();
    await expect.poll(async () => { const b = await last.boundingBox(); return b.y + b.height <= box.y + box.height + 1; }).toBe(true);
    await expect(sceneMenu(page)).toBeVisible();
    await expect(text(page)).toHaveText('Line 1');
  });

  test('лёжа: пока идёт «Пропуск», панель не гаснет — видно, чем его остановить; остановили — гаснет, как всегда', async ({ page }) => {
    await open(page, { size: [844, 390], n: 90 });
    await pressRow(page, 'Пропуск');
    const ui = page.locator('.scene-ui');
    await page.waitForTimeout(4500);
    await expect(ui).not.toHaveClass(/bar-off/);
    await btns(page).filter({ hasText: 'Пропуск' }).tap();
    await expect(btns(page).filter({ hasText: 'Пропуск' })).toHaveCount(0);
    await expect(ui).toHaveClass(/bar-off/, { timeout: 8000 });
  });
});
