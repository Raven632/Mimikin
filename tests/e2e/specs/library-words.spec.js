import { test, expect, openLibrary } from '../fixtures.js';

// «Искать по смыслу» в библиотеке (api/src/services/librarySearch.js, LibraryWords): платный запрос к нейросети по тому, что набрано в поиске
// шапки. Предложение — строка над выдачей, когда по названию нашлось мало, и кнопка на пустом экране; отдельной кнопки в ряду над играми
// нет. Нейросети в демо нет: ответы сервера подставляем (причины выдуманы — только для вида страницы), а «ключа нет — предложения нет»
// проверяем на настоящем сервере
const PRICE = { allowed: true, usd: [0.003, 0.006], peak: false, owner: true, games: 16 };
const FOUND = {
  items: [
    { id: 'Ember_and_Frost', why: 'Две сестры идут через замёрзшее королевство, пошаговые бои' },
    { id: 'Sky_Knight_Chronicles', why: 'Летающие острова и рыцарь; длина не известна' },
  ],
  total: 16, sent: 16, cut: false, usd: 0.0021,
};

const cards = (page) => page.locator('.library > .game-card');
const search = (page) => page.locator('.header-search input');

test.describe('искать по смыслу', () => {
  test('владелец: без набранного и при многих находках строки нет; нашлось мало — строка с ценой; нажатие ищет, итог со «Списано» и «Сбросить»', async ({ page }) => {
    const posts = [];
    await page.route(/\/api\/library-search(\?lang=ru)?$/, (route) => {
      const req = route.request();
      if (req.method() === 'POST') { posts.push(req.postDataJSON()); return route.fulfill({ json: FOUND }); }
      return route.fulfill({ json: PRICE });
    });
    await openLibrary(page);
    const all = await cards(page).count();
    // Отдельной кнопки «Словами» в ряду над играми нет; пустой поиск — ничего лишнего
    await expect(page.getByRole('button', { name: /Словами|Своими словами/ })).toHaveCount(0);
    await expect(page.locator('.words-line')).toHaveCount(0);
    // Нашлось много — обычный поиск справился: платного предложения нет
    await search(page).fill('o');
    await expect.poll(() => cards(page).count()).toBeGreaterThan(3);
    await expect(page.locator('.words-line')).toHaveCount(0);
    // Мало: «Найдено N из M» и справа кнопка с ценой из той же оценки сервера
    await search(page).fill('frost');
    await expect(cards(page)).toHaveCount(1);
    const line = page.locator('.words-line');
    await expect(line.locator('.words-text')).toHaveText(`Найдено 1 из ${all}`);
    const go = line.getByRole('button', { name: /Искать по смыслу/ });
    await expect(go).toContainText('Искать по смыслу');
    await expect(go.locator('.words-go-cost')).toHaveText('≈ 0,3 ¢');
    expect(posts, 'по буквам и без нажатия — ни одного запроса').toEqual([]);
    await go.click();
    await expect(cards(page)).toHaveCount(2);
    expect(posts).toEqual([{ q: 'frost', lang: 'ru' }]);
    await expect(cards(page).nth(0).locator('.card-title')).toHaveText('Ember & Frost');
    await expect(cards(page).nth(0).locator('.card-why')).toHaveText(FOUND.items[0].why);
    await expect(cards(page).nth(1).locator('.card-title')).toHaveText('Sky Knight Chronicles');
    await expect(line.locator('.words-text')).toHaveText(`По смыслу: 2 из ${all}. Списано ≈ 0,2 ¢`);
    // Запрос остаётся в поле шапки; порядок задаёт найденное — «Порядок» выключен, золотой метки нет
    await expect(search(page)).toHaveValue('frost');
    await expect(page.locator('.sort-order .picker-btn')).toBeDisabled();
    await page.screenshot({ path: 'e2e/report/words-desktop.png' });
    // «Сбросить» — обычный поиск и снова предложение
    await line.getByRole('button', { name: 'Сбросить' }).click();
    await expect(cards(page)).toHaveCount(1);
    await expect(page.locator('.card-why')).toHaveCount(0);
    await expect(line.locator('.words-text')).toHaveText(`Найдено 1 из ${all}`);
    await expect(page.locator('.sort-order .picker-btn')).toBeEnabled();
    // Найденное — ответ на тот запрос: поменяли текст в поиске — оно сбрасывается
    await go.click();
    await expect(cards(page)).toHaveCount(2);
    await search(page).fill('frost zzz');
    await expect(page.locator('.card-why')).toHaveCount(0);
    await expect(line).toHaveCount(0);
  });

  test('ничего не нашлось: на пустом экране та же кнопка с ценой; «ничего не подошло» и сбой нейросети — строкой над выдачей', async ({ page }) => {
    let answer = { status: 200, json: { items: [], total: 16, sent: 16, cut: false, usd: 0.002 } };
    await page.route(/\/api\/library-search(\?lang=ru)?$/, (route) => (route.request().method() === 'POST' ? route.fulfill(answer) : route.fulfill({ json: PRICE })));
    await openLibrary(page);
    await search(page).fill('космический корабль');
    await expect(page.getByText('Ничего не найдено')).toBeVisible();
    const go = page.locator('.state-actions .words-go');
    await expect(go).toContainText('Искать по смыслу');
    await expect(go.locator('.words-go-cost')).toHaveText('≈ 0,3 ¢');
    await expect(page.locator('.words-line')).toHaveCount(0);
    await go.click();
    await expect(page.locator('.words-text')).toHaveText('По смыслу ничего не подошло — опишите иначе');
    await expect(page.getByText('Ничего не найдено')).toHaveCount(0);
    await page.locator('.words-line').getByRole('button', { name: 'Сбросить' }).click();
    answer = { status: 502, json: { error: 'x', reason: 'busy' } };
    await page.locator('.state-actions .words-go').click();
    await expect(page.locator('.words-line[role="alert"] .words-text')).toHaveText('Нейросеть не ответила — попробуйте ещё раз.');
    // После сбоя кнопка на пустом экране остаётся: можно повторить
    await expect(page.locator('.state-actions .words-go')).toBeVisible();
  });

  test('человек: цены нет; сегодня кончилось — вместо кнопки объяснение', async ({ page }) => {
    let price = { allowed: true, usd: [0.003, 0.006], peak: false, capLeft: 12.4, games: 16 };
    await page.route(/\/api\/library-search\?lang=ru$/, (route) => route.fulfill({ json: price }));
    await openLibrary(page);
    await search(page).fill('frost');
    const go = page.locator('.words-line .words-go');
    await expect(go).toHaveText('Искать по смыслу');
    await expect(page.locator('.words-go-cost')).toHaveCount(0);
    price = { allowed: false, reason: 'ask-cap', usd: null, capLeft: 0 };
    await page.reload();
    await expect(cards(page).first()).toBeVisible();
    await search(page).fill('frost');
    await expect(page.locator('.words-line .words-why')).toHaveText('На сегодня поиск кончился: деньги, что выделил владелец, потрачены. Завтра снова можно.');
    await expect(page.locator('.words-go')).toHaveCount(0);
  });

  test('ключа нейросети нет (настоящий сервер демо): предложения нет, поиск — как был', async ({ page }) => {
    const answer = page.waitForResponse(/\/api\/library-search\?lang=ru$/);
    await openLibrary(page);
    expect(await (await answer).json()).toEqual({ allowed: false, reason: 'no-engine', usd: null });
    await search(page).fill('frost');
    await expect(cards(page)).toHaveCount(1);
    await expect(page.locator('.words-line, .words-go')).toHaveCount(0);
    await expect(search(page)).toHaveAttribute('placeholder', 'Название или тег…');
  });

  // Игры с «qzx» в названии: ровно k штук, у первой статус «Пройдено» — чтобы чип статуса отсекал часть найденного
  const stub = async (page, k) => {
    await page.route(/\/api\/games(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      const json = (await res.json()).map((g, n) => (n < k ? { ...g, title: `Qzx ${n}`, displayTitle: `Qzx ${n}`, originalTitle: '', status: n === 0 ? 'done' : '' } : g));
      return route.fulfill({ response: res, json });
    });
  };

  test('нашлось, но прячет чип: «Среди выбранного нет» и одна бесплатная кнопка — она снимает чип, а не набранное; после платного поиска так же', async ({ page }) => {
    const found = { ...FOUND, items: FOUND.items.slice(0, 1) };
    await page.route(/\/api\/library-search(\?lang=ru)?$/, (route) => route.fulfill({ json: route.request().method() === 'POST' ? found : PRICE }));
    await openLibrary(page);
    const chip = (name) => page.locator('.status-chips .chip', { hasText: name });
    const show = page.getByRole('button', { name: 'Показать все найденные: 1' });
    await chip('Пройдено').click();
    await search(page).fill('frost');
    await expect(page.getByText('Среди выбранного нет')).toBeVisible();
    await expect(page.getByText('Ничего не найдено')).toHaveCount(0);
    // «Найдено 1 из 16» над пустой сеткой и платные кнопки рядом с бесплатной только путали
    await expect(page.locator('.words-line, .words-go')).toHaveCount(0);
    await expect(page.locator('.state-actions button')).toHaveCount(1);
    await show.click();
    await expect(cards(page).locator('.card-title')).toHaveText(['Ember & Frost']);
    await expect(search(page)).toHaveValue('frost');
    await expect(chip('Все')).toHaveClass(/active/);
    // Заплатили, а найденное отсёк тот же чип: оплаченное не теряется
    await chip('Пройдено').click();
    await search(page).fill('космический корабль');
    await expect(page.getByText('Ничего не найдено')).toBeVisible();
    await page.locator('.state-actions .words-go').click();
    await show.click();
    await expect(page.locator('.card-why')).toHaveText(FOUND.items[0].why);
    await expect(page.locator('.words-text')).toContainText('По смыслу: 1 из');
  });

  test('опечатка и чужая раскладка: похожие игры и строка об этом, и без ключа нейросети; скрытая игра среди них не показывается', async ({ page }) => {
    let tags = [];
    await page.route(/\/api\/hide-tags$/, (route) => route.fulfill({ json: { tags, mode: 'hide', of: { 'story rich': 'story rich' } } }));
    await openLibrary(page);
    const titles = cards(page).locator('.card-title');
    for (const [typed, title] of [['frots', 'Ember & Frost'], ['акщые', 'Ember & Frost'], ['крестальный', 'Кристальный прилив']]) {
      await search(page).fill(typed);
      await expect(titles).toHaveText([title]);
      await expect(page.locator('.words-text')).toHaveText('Точно такого нет, похожие: 1');
    }
    await search(page).fill('жираф');
    await expect(page.getByText('Ничего не найдено')).toBeVisible();
    tags = ['story rich'];
    await page.reload();
    await search(page).fill('frots');
    await expect(page.getByText('Ничего не найдено')).toBeVisible();
  });

  test('порог: ровно 3 находки — строка с предложением, 4 — нет, 0 — кнопка на пустом экране; чип статуса числа не искажает', async ({ page }) => {
    await page.route(/\/api\/library-search(\?lang=ru)?$/, (route) => route.fulfill({ json: PRICE }));
    await stub(page, 4);
    await openLibrary(page);
    const all = await cards(page).count();
    await search(page).fill('qzx');
    await expect(cards(page)).toHaveCount(4);
    await expect(page.locator('.words-line')).toHaveCount(0);
    await search(page).fill('qzx 3');
    await expect(cards(page)).toHaveCount(1);
    await expect(page.locator('.words-text')).toHaveText(`Найдено 1 из ${all}`);
    // Три: чип «Пройдено» оставляет одну карточку, но строка считает по поиску, а не по чипу, и «из M» — вся библиотека
    await page.unroute(/\/api\/games(\?.*)?$/);
    await stub(page, 3);
    await page.reload();
    await search(page).fill('qzx');
    await expect(cards(page)).toHaveCount(3);
    await expect(page.locator('.words-text')).toHaveText(`Найдено 3 из ${all}`);
    await page.locator('.status-chips .chip', { hasText: 'Пройдено' }).click();
    await expect(cards(page)).toHaveCount(1);
    await expect(page.locator('.words-text')).toHaveText(`Найдено 3 из ${all}`);
    // Ноль: строки нет, на пустом экране — кнопка
    await search(page).fill('qzx-нет-такой');
    await expect(page.locator('.words-line')).toHaveCount(0);
    await expect(page.locator('.state-actions .words-go')).toBeVisible();
  });

  test('после поиска по смыслу «Порядок» выключен и называется «по смыслу»; «не найдено» не повторяет строку «ничего не подошло»', async ({ page }) => {
    let answer = FOUND;
    await page.route(/\/api\/library-search(\?lang=ru)?$/, (route) => (route.request().method() === 'POST' ? route.fulfill({ json: answer }) : route.fulfill({ json: PRICE })));
    await openLibrary(page);
    await search(page).fill('frost');
    await page.locator('.words-line .words-go').click();
    await expect(cards(page)).toHaveCount(2);
    const btn = page.locator('.sort-order .picker-btn');
    await expect(btn).toBeDisabled();
    await expect(btn).toHaveAccessibleName('Порядок: по смыслу');
    await expect(btn).toHaveAttribute('data-tip', /по смыслу/);
    await expect(btn).not.toHaveAccessibleName(/Сначала новые/);
    // Ничего не подошло: одно сообщение, под строкой нет второго «Ничего не найдено»
    answer = { items: [], total: 16, sent: 16, cut: false, usd: 0.002 };
    await page.locator('.words-line').getByRole('button', { name: 'Сбросить' }).click();
    await page.locator('.words-line .words-go').click();
    await expect(page.locator('.words-text')).toHaveText('По смыслу ничего не подошло — опишите иначе');
    await expect(page.getByText('Ничего не найдено')).toHaveCount(0);
  });

  test('пока нейросеть думает, «Ничего не найдено» не мелькает; после сбоя причина сказана один раз', async ({ page }) => {
    let release;
    const gate = new Promise((r) => { release = r; });
    await page.route(/\/api\/library-search(\?lang=ru)?$/, async (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ json: PRICE });
      await gate;
      return route.fulfill({ status: 502, json: { error: 'x', reason: 'ask-cap' } });
    });
    await openLibrary(page);
    await search(page).fill('космический корабль');
    await expect(page.getByText('Ничего не найдено')).toBeVisible();
    await page.locator('.state-actions .words-go').click();
    await expect(page.locator('.words-text')).toHaveText('Подбираю игры из библиотеки…');
    await expect(page.getByText('Ничего не найдено')).toHaveCount(0);
    release();
    await expect(page.locator('.words-line[role="alert"]')).toBeVisible();
    // Причина — в строке; второй такой же текст рядом не нужен
    const why = 'На сегодня поиск кончился: деньги, что выделил владелец, потрачены. Завтра снова можно.';
    await expect(page.getByText(why)).toHaveCount(1);
  });
});
