import { test, expect, openLibrary } from '../fixtures.js';
import { mockScene } from '../scene.js';

// Телефон: панель плеера сцены и звук. Баланса «Голос / Музыка» нет (решение владельца 12.12.2026): звук — как в игре
test.describe('телефон: панель и звук сцены', () => {
  test('панель сцены с языками и «Авто» — не выше трёх рядов: язык подписан коротко, темп — значком; полные названия — в списке', async ({ page }) => {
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
    const lang = bar.locator('.bar-choose[aria-label^="Язык"]');
    await expect(lang.locator('.bar-choose-narrow')).toHaveText('English');
    await expect(lang.locator('.bar-choose-name')).toBeHidden();
    await bar.locator('.gallery-play', { hasText: 'Авто' }).tap();
    await expect(bar.locator('.scene-pace')).toBeVisible();
    await expect(bar.locator('.scene-pace .bar-choose-name')).toBeHidden();
    await expect(bar.locator('.scene-pace .bar-choose-narrow svg')).toBeVisible();
    // Три ряда кнопок по 44 px — около 144; четыре было бы под 190
    expect((await bar.boundingBox()).height).toBeLessThanOrEqual(150);
    // Звук выключили — панель не перестраивается; ползунка «Голос / Музыка» нет
    const before = (await bar.boundingBox()).height;
    await bar.getByRole('button', { name: 'Выключить звук' }).tap();
    await expect(bar.locator('.sound-mix-btn, .sound-mix')).toHaveCount(0);
    expect((await bar.boundingBox()).height).toBe(before);
    // В списке языков — полные названия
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
    const bar = page.locator('.scene-bar');
    await bar.getByRole('button', { name: 'Выключить звук' }).tap();
    await expect.poll(type).toBe('ambient');
    await bar.getByRole('button', { name: 'Включить звук' }).tap();
    await expect.poll(type).toBe('auto');
    await bar.getByRole('button', { name: 'Выключить звук' }).tap();
    await expect.poll(type).toBe('ambient');
    // Сцену закрыли — ролика нет, звук страницы как был
    await page.locator('.scene-close').tap();
    await expect(page.locator('.scene')).toHaveCount(0);
    expect(await type()).toBe('auto');
  });
});
