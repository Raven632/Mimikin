import { test, expect, openLibrary, openGame, openTab } from '../fixtures.js';

// «О чём игра» под описанием (api/src/services/gameAbout.js, GameAbout): строки нейросети с подписью и описание в переводе с
// «Оригиналом»; у владельца без них — кнопка с ценой в «Подсказках» (раздел «Описания», всё платное окна в одном месте), а
// «Перевести описание» (только DeepL) — под самим описанием. Нейросети и DeepL в демо нет: ответы подставляем, а «ничего нового без
// ключей» проверяем на настоящем сервере
const DESC = 'Two sisters, one of fire and one of ice, cross a frozen kingdom to end a winter that has lasted a hundred years.';
const ABOUT = 'Две сестры, огненная и ледяная, идут через замёрзшее королевство.\nПошаговые бои и история о том, как кончить вековую зиму.';
const RU = 'Две сестры — одна огненная, другая ледяная — пересекают замёрзшее королевство, чтобы закончить зиму, длящуюся сто лет.';

test.describe('о чём игра', () => {
  test('есть строки и перевод: описание по-русски с подписью, «Оригинал» показывает как на сайте; под ним «О чём игра»', async ({ page }) => {
    await page.route(/\/api\/games\/Ember_and_Frost\/about\?lang=ru$/, (route) => route.fulfill({ json: { about: ABOUT, desc: RU, engine: 'llm', stale: false, can: { llm: true, deepl: false } } }));
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    const desc = page.locator('.modal-content .modal-description');
    await expect(desc).toHaveText(RU);
    await expect(desc).toHaveAttribute('lang', 'ru');
    await expect(page.locator('.modal-desc-row .about-sign')).toHaveText('перевод нейросетью');
    const block = page.locator('.about-game');
    await expect(block.locator('.about-game-title')).toHaveText('О чём игра');
    await expect(block.locator('p')).toHaveCount(2);
    await expect(block.locator('p').first()).toHaveText('Две сестры, огненная и ледяная, идут через замёрзшее королевство.');
    await expect(block.locator('.about-sign')).toHaveText('пересказ нейросетью');
    // Всё уже есть — кнопки с ценой нет
    await expect(page.locator('.about-make')).toHaveCount(0);
    await page.getByRole('button', { name: 'Оригинал' }).click();
    await expect(desc).toHaveText(DESC);
    await expect(page.locator('.modal-desc-row .about-sign')).toHaveCount(0);
    await page.getByRole('button', { name: 'Перевод' }).click();
    await expect(desc).toHaveText(RU);
  });

  test('владелец, строк ещё нет: «Пересказать — около 0,2 ¢» — в «Подсказках», не под описанием; делает их одним запросом, итог — строкой, сам пересказ — на «Обзоре»', async ({ page }) => {
    const posts = [];
    let made = false;
    await page.route(/\/api\/games\/Ember_and_Frost\/about(\?lang=ru)?$/, (route) => {
      const req = route.request();
      if (req.method() === 'POST') {
        posts.push(req.postDataJSON());
        made = true;
        return route.fulfill({ json: { about: ABOUT, desc: RU, engine: 'llm', stale: false, can: { llm: true, deepl: false } } });
      }
      return route.fulfill({ json: made ? { about: ABOUT, desc: RU, engine: 'llm', stale: false } : { about: null, desc: null, engine: null, stale: false, can: { llm: true, deepl: false }, price: { usd: 0.0021 } } });
    });
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await expect(page.locator('.modal-content .modal-description')).toHaveText(DESC);
    // Под описанием платной кнопки нет: она в «Подсказках», раздел «Описания»
    await expect(page.locator('.about-make')).toHaveCount(0);
    await openTab(page, 'Подсказки');
    const tools = page.locator('.ai-tools');
    await expect(tools.locator('.guides-title')).toHaveText('Описания');
    const make = tools.locator('.about-make');
    await expect(make).toHaveText('Пересказать — около 0,2 ¢');
    await make.click();
    // Итог — строкой с ценой с кнопки
    await expect(tools.locator('.ai-done')).toHaveText('Готово, около 0,2 ¢ — пересказ на «Обзоре»');
    expect(posts).toEqual([{ lang: 'ru' }]);
    await expect(make).toHaveCount(0);
    // Второго запроса нет: «Обзор» читает тот же ответ
    await openTab(page, 'Обзор');
    await expect(page.locator('.about-game p')).toHaveCount(2);
    await expect(page.locator('.modal-content .modal-description')).toHaveText(RU);
    expect(posts).toHaveLength(1);
  });

  test('только DeepL: «Перевести описание» и «≈113 знаков» — под описанием (это перевод того, что над ней); в «Подсказках» раздела нет', async ({ page }) => {
    await page.route(/\/api\/games\/Ember_and_Frost\/about\?lang=ru$/, (route) => route.fulfill({ json: { about: null, desc: null, engine: null, stale: false, can: { llm: false, deepl: true }, price: { chars: 113 } } }));
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await expect(page.locator('.about-make')).toHaveText('Перевести описание ≈113 знаков');
    await openTab(page, 'Подсказки');
    await expect(page.locator('.ai-tools')).toHaveCount(0);
  });

  test('ни ключа нейросети, ни DeepL (настоящий сервер демо): только описание, как было', async ({ page }) => {
    const answer = page.waitForResponse(/\/api\/games\/Ember_and_Frost\/about\?lang=ru$/);
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    expect(await (await answer).json()).toMatchObject({ about: null, desc: null, can: { llm: false, deepl: false } });
    await expect(page.locator('.modal-content .modal-description')).toHaveText(DESC);
    await expect(page.locator('.about-make, .about-game, .modal-desc-row')).toHaveCount(0);
  });
});
