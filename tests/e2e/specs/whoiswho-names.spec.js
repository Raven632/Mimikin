import { test, expect, openLibrary, openGame, openTab } from '../fixtures.js';

// «Кто есть кто», имена на языке человека (api/src/services/people.js, namesFor): имя не оригинал — оригинал в подсказке при наведении
// (с пометкой, откуда имя); транслитерация подчёркнута золотым пунктиром; владельцу — «Перевести имена» с ценой, ответ — один запрос.
// Ответы сервера подставляем: нейросети и игр с японскими именами в демо нет
const bare = { face: null, pic: null, scenes: 0, found: 0, party: false, profile: '', start: [], full: [], refs: [], edited: [], role: '', manner: '', gender: 'f', met: true };
const PEOPLE = [
  { ...bare, id: 'a2', name: 'Лира', src: 'リラ', nameFrom: 'game' },
  { ...bare, id: 'a3', name: 'Нана', src: 'ナナ', nameFrom: 'translit' },
  { ...bare, id: 'a4', name: 'Эрика', src: 'Эрика', nameFrom: '' },
];

async function mockPeople(page) {
  const state = { names: [] };
  await page.route(/\/api\/people\/Starfall_Inn\/names$/, (route) => {
    state.names.push(route.request().postDataJSON());
    return route.fulfill({ json: { named: 1, left: 0, usd: 0.0004 } });
  });
  await page.route(/\/api\/people\/Starfall_Inn(\?.*)?$/, (route) => {
    const priced = new URL(route.request().url()).searchParams.get('price') === '1';
    return route.fulfill({ json: { people: PEOPLE, places: [], links: [], state: 'idle', done: 0, total: 0, engine: 'llm', made: null, stale: false,
      ...(priced ? { estimate: { todo: 0, places: 0, pairs: 0, usd: null, sec: 0, engine: 'llm', names: { left: 1, usd: [0.0004, 0.0008] } } } : {}) } });
  });
  return state;
}

test.describe('кто есть кто: имена', () => {
  test('имя не оригинал — оригинал и источник в подсказке; транслитерация подчёркнута; своё имя — без подсказки; владельцу — «Перевести имена» с ценой', async ({ page }, testInfo) => {
    const state = await mockPeople(page);
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Кто есть кто');
    const panel = page.locator('.whois');
    const faces = panel.locator('.wh-rail .wh-face');
    const name = panel.locator('.wh-pick .whois-name');
    // Имя выбранного — под полосой; в полосе — подписи под лицами
    await expect(faces.locator('.nm')).toHaveText(['Лира', 'Нана', 'Эрика']);
    await expect(name).toHaveText('Лира');
    await expect(name).toHaveAttribute('data-tip', 'リラ — из данных игры');
    await expect(name).not.toHaveClass(/translit/);
    await expect(name).toHaveAttribute('lang', 'ru');
    await faces.nth(1).click();
    await expect(name).toHaveText('Нана');
    await expect(name).toHaveAttribute('data-tip', 'ナナ — транслитерация');
    await expect(name).toHaveClass(/translit/);
    await faces.nth(2).click();
    await expect(name).toHaveText('Эрика');
    await expect(name).not.toHaveAttribute('data-tip', /.+/);
    await faces.nth(1).click();
    await name.hover();
    await expect(page.getByText('ナナ — транслитерация')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('whois-name-tooltip.png'), clip: await panel.boundingBox() });
    // Владелец: цена на кнопке (она в «Подсказках», со всем платным окна), вопрос с ценой, один запрос
    await openTab(page, 'Подсказки');
    const go = page.locator('.ai-tools .whois-tool .meta-status-btn');
    await expect(go).toContainText('Перевести имена');
    await go.click();
    const ask = page.getByRole('alertdialog');
    await expect(ask.locator('.confirm-title')).toHaveText('Перевести имена?');
    await ask.locator('.confirm-ok').click();
    await expect.poll(() => state.names).toEqual([{ lang: 'ru' }]);
  });

  test('платная кнопка одна: «Описать людей» с ценой, в её окне — «и имена» и тихая ссылка «Только имена — около N ¢»; описывать нечего — «Перевести имена»', async ({ page }) => {
    const state = { names: [], posts: [], est: { todo: 3, places: 0, pairs: 0, usd: [0.01, 0.02], sec: 20, engine: 'llm', names: { left: 2, usd: [0.0004, 0.0008] } } };
    await page.route(/\/api\/people\/Starfall_Inn\/names$/, (route) => {
      state.names.push(route.request().postDataJSON());
      // Имена написаны — описывать осталось только людей… а теперь и их нет: следующий ответ без описаний
      state.est = { todo: 0, places: 0, pairs: 0, usd: null, sec: 0, engine: 'llm', names: { left: 1, usd: [0.0004, 0.0008] } };
      return route.fulfill({ json: { named: 1, left: 1, usd: 0.0004 } });
    });
    await page.route(/\/api\/people\/Starfall_Inn(\?.*)?$/, (route) => {
      if (route.request().method() === 'POST') { state.posts.push(route.request().postDataJSON()); return route.fulfill({ json: { state: 'running', done: 0, total: 3 } }); }
      const priced = new URL(route.request().url()).searchParams.get('price') === '1';
      return route.fulfill({ json: { people: PEOPLE, places: [], links: [], state: 'idle', done: 0, total: 0, engine: 'llm', made: null, stale: false, ...(priced ? { estimate: state.est } : {}) } });
    });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Подсказки');
    const tool = page.locator('.ai-tools .whois-tool .meta-status-btn');
    await expect(tool).toHaveCount(1);
    // Копейки (0,01–0,02 $) — в центах: «1–2 ¢»
    await expect(tool).toHaveText(/^Описать людей — около 1–2 ¢$/);
    await tool.click();
    const ask = page.getByRole('alertdialog');
    await expect(ask.locator('.confirm-text')).toContainText('И имена тех, кого игра не назвала сама.');
    const only = ask.getByRole('button', { name: /^Только имена — / });
    await expect(only).toHaveClass(/confirm-link/);
    await page.screenshot({ path: test.info().outputPath('whois-paid-one-button.png') });
    await only.click();
    await expect.poll(() => state.names).toEqual([{ lang: 'ru' }]);
    expect(state.posts).toEqual([]);
    // Описывать нечего, безымянные остались — та же одна кнопка называется «Перевести имена»
    await expect(tool).toHaveCount(1);
    await expect(tool).toHaveText(/^Перевести имена — /);
  });
});
