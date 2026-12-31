import { test, expect, openLibrary } from '../fixtures.js';
import { mockScene, sceneRow, pressRow } from '../scene.js';

// Телефон: панель плеера сцены и звук. Баланса «Голос / Музыка» нет: звук — как в игре
test.describe('телефон: панель и звук сцены', () => {
  test('панель сцены с языками и «Авто» — один ряд; звук, темп и язык — строками «⋯»: язык подписан коротко, полные названия — в списке', async ({ page }) => {
    const scene = () => ({ files: ['pic0.png'], lang: 'en', langs: [{ code: 'ja', orig: true }, { code: 'en', n: 3, mt: true }, { code: 'ru', n: 2 }],
      steps: [{ k: 'pic', i: 0 }, { k: 'say', who: '', text: 'Line 1' }, { k: 'say', who: '', text: 'Line 2' }, { k: 'say', who: '', text: 'Line 3' }] });
    await mockScene(page, { albums: [{ key: 'events/00001/Night scene', album: { sum: { l: 3, p: 1 } } }], scene });
    await openLibrary(page);
    await page.locator('.library > .game-card', { hasText: 'Starfall Inn' }).tap();
    await page.locator('.act-gallery').tap();
    await page.locator('.gallery-source', { hasText: 'Сцены' }).tap({ timeout: 20_000 });
    await page.locator('.gallery-tile.scene-tile').first().tap();
    await expect(page.locator('.scene-text')).toHaveText('Line 1');
    const bar = page.locator('.scene-bar');
    await bar.locator('.gallery-play', { hasText: 'Авто' }).tap();
    // Один ряд кнопок по 44 px — 56; два было бы под 110
    const before = (await bar.boundingBox()).height;
    expect(before).toBeLessThanOrEqual(60);
    // Звук выключили — панель не перестраивается, меню открыто и показывает новое состояние; ползунка «Голос / Музыка» нет
    const row = await sceneRow(page, 'Звук');
    await row.tap();
    await expect(row).toHaveAttribute('aria-checked', 'false');
    await expect(bar.locator('.sound-mix-btn, .sound-mix')).toHaveCount(0);
    expect((await bar.boundingBox()).height).toBe(before);
    await expect((await sceneRow(page, 'Темп «Авто»')).locator('.modal-more-size')).toHaveText('Обычно');
    // В строке — только язык, в списке — полные названия
    const lang = await sceneRow(page, 'Язык текста');
    await expect(lang.locator('.modal-more-size').first()).toHaveText('English');
    await lang.tap();
    await expect(page.locator('.scene-pick')).toContainText('перевод Mimikin');
  });

  test('экран не гаснет без https: звук сцены выключен — ролик с тишиной звучит «фоном» (audioSession ambient) и не останавливает музыку других приложений; включили звук — как было', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto' }, configurable: true });
      // Ролик «играет» без декодера: H.264 в тестовом браузере может не быть
      const proto = HTMLMediaElement.prototype;
      Object.defineProperty(proto, 'paused', { get() { return !this.__on; }, configurable: true });
      proto.play = function play() { this.__on = true; return Promise.resolve(); };
      proto.pause = function pause() { this.__on = false; };
    });
    const scene = () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, { k: 'say', who: '', text: 'Line 1' }, { k: 'say', who: '', text: 'Line 2' }] });
    await mockScene(page, { albums: [{ key: 'events/00001/Night scene', album: { sum: { l: 2, p: 1 } } }], scene });
    await openLibrary(page);
    await page.locator('.library > .game-card', { hasText: 'Starfall Inn' }).tap();
    await page.locator('.act-gallery').tap();
    await page.locator('.gallery-source', { hasText: 'Сцены' }).tap({ timeout: 20_000 });
    await page.locator('.gallery-tile.scene-tile').first().tap();
    await expect(page.locator('.scene-text')).toHaveText('Line 1');
    const type = () => page.evaluate(() => navigator.audioSession.type);
    const playing = () => page.evaluate(() => !!document.querySelector('video[src$="/keep-awake.mp4"]') && !document.querySelector('video[src$="/keep-awake.mp4"]').paused);
    await expect.poll(playing).toBe(true);
    // Звук сцены включён — ролик звучит как обычно
    expect(await type()).toBe('auto');
    await pressRow(page, 'Звук');
    await expect.poll(type).toBe('ambient');
    await pressRow(page, 'Звук');
    await expect.poll(type).toBe('auto');
    await pressRow(page, 'Звук');
    await expect.poll(type).toBe('ambient');
    // Сцену закрыли — ролика нет, звук страницы как был
    await page.locator('.scene-close').tap();
    await expect(page.locator('.scene')).toHaveCount(0);
    expect(await type()).toBe('auto');
  });
});
