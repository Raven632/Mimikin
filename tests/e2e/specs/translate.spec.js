import { test, expect, openLibrary, openGame, openTab } from '../fixtures.js';

// «Настройки перевода» — окно с разделами; tab — какой раздел открыть
const settings = async (page, tab) => {
  await page.locator('.modal-content .tl-settings-btn').click();
  const win = page.locator('.tl-window');
  await expect(win).toBeVisible();
  if (tab) await win.locator('.settings-tab', { hasText: tab }).click();
  return win;
};

// «Перевод» в окне игры. Служб перевода в тестах нет — ответы сервера подставляем
test('перевод игры: выбрать язык — с вопросом, сколько уйдёт службе; ход перевода, пауза', async ({ page }) => {
  let state = { lang: '', state: '', done: 0, total: 0, failed: 0, engine: '', error: '', engines: ['deepl'] };
  const sent = [];
  await page.route(/\/api\/games\/Starfall_Inn\/translation\/estimate\?lang=en$/, (route) => route.fulfill({ json: { total: 480, todo: 360, chars: 9000, engine: 'deepl', left: 400000 } }));
  await page.route(/\/api\/games\/Starfall_Inn\/translation(\/\w+)?$/, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'POST') {
      sent.push([url.pathname.split('/').pop(), req.postDataJSON?.() || null]);
      if (url.pathname.endsWith('/translation')) state = { ...state, ...req.postDataJSON(), state: 'running', done: 120, total: 480, engine: 'deepl' };
      if (url.pathname.endsWith('/pause')) state = { ...state, state: 'paused' };
    }
    return route.fulfill({ json: state });
  });
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  // В карточке — одна строка: язык выпадающим списком, ход, «Пауза», «Настройки перевода»
  const bar = page.locator('.modal-content .tl-bar');
  // Язык — тот же Picker, что у жанров: кнопка с названием, список строк под ней
  const select = bar.locator('.tl-select .picker-btn');
  const choose = async (name) => { await select.click(); await page.locator('.picker-opt', { hasText: name }).click(); };
  await select.click();
  await expect(page.locator('.picker-opt .picker-name')).toHaveText(['Выкл', 'English', 'Русский', 'Deutsch']);
  await page.keyboard.press('Escape');
  await expect(select).toHaveText('Выкл');
  // Нажал случайно — «Отмена»: ничего не включилось и не ушло на сервер
  await choose('English');
  // Цена — на самой кнопке; под заголовком — игра, язык и служба; подробности свёрнуты под «Подробнее о цене»
  const ask = page.locator('.confirm-box');
  await expect(ask.locator('.confirm-name')).toHaveText('Starfall Inn, на английский через DeepL');
  await expect(ask.locator('.confirm-ok')).toHaveText(/^Перевести около 9\D000 знаков$/);
  await expect(ask.locator('.confirm-more-text')).toBeHidden();
  await ask.locator('.confirm-more', { hasText: 'Подробнее о цене' }).click();
  await expect(ask.locator('.confirm-more-text')).toContainText('В DeepL уйдёт 360 строк — около 9');
  await expect(ask.locator('.confirm-more-text')).toContainText('осталось около 400');
  await page.locator('.confirm-cancel').click();
  await expect(select).toHaveText('Выкл');
  expect(sent).toEqual([]);
  await choose('English');
  await page.locator('.confirm-ok').click();
  await expect(page.locator('.toast.show')).toContainText('со следующего запуска');
  await expect(select).toHaveText('English');
  // Служба — по имени, а не «deepl»
  await expect(bar.locator('.tl-state').first()).toHaveText('Переводится: 120 из 480 строк, DeepL');
  // Подписи «Перевод» в ряду нет (ряд и так во вкладке «Перевод»), это имя группы для чтения с экрана. Ход — своей строкой
  // под языком и кнопками, а не в узком остатке ряда
  await expect(bar).toHaveAttribute('aria-label', 'Перевод');
  await expect(bar.locator('.tl-title')).toHaveCount(0);
  const selBox = await select.boundingBox();
  const runBox = await bar.locator('.tl-row-status').boundingBox();
  expect(runBox.y).toBeGreaterThanOrEqual(selBox.y + selBox.height);
  await bar.locator('button', { hasText: 'Пауза' }).click();
  await expect(bar.locator('.tl-state').first()).toHaveText('На паузе: 120 из 480');
  // В окне — то же: языки чипами, ход, заметка
  const win = await settings(page);
  await expect(win.locator('.tl-langs .chip.active')).toHaveText('English');
  await expect(win).toContainText('Игра на диске не меняется');
  // Службы распознавания картинок в тестах нет — нет и раздела «Текст на картинках» (с ней — отдельная проверка ниже)
  await expect(win.locator('.settings-tab')).toHaveText(['Язык и ход', 'Слова игры', 'Проверка перевода', 'Строки', 'Проверка в игре', 'Файл перевода']);
  // Escape закрывает окно, а окно игры остаётся; открывается снова — и снова закрывается
  await page.keyboard.press('Escape');
  await expect(page.locator('.tl-window')).toHaveCount(0);
  await expect(page.locator('.modal-content')).toBeVisible();
  const again = await settings(page, 'Файл перевода');
  await expect(again.locator('.settings-tab.active')).toHaveText('Файл перевода');
  // Над «Файлом перевода» нет черты: скрытая перед ним «Проверка в игре» разделителя не рисует
  await expect(again.locator('.tl-panel > .set-section:not([hidden])')).toHaveCSS('border-top-width', '0px');
  await again.locator('.modal-close').click();
  await expect(page.locator('.tl-window')).toHaveCount(0);
  await expect(page.locator('.modal-content')).toBeVisible();
  expect(sent.map((s) => s[0])).toEqual(['translation', 'pause']);
  expect(sent[0][1]).toEqual({ lang: 'en' });
});

// В файлах игры уже есть текст на языке перевода (data_ru): перед ценой — вопрос; «Отмена» ничего не отправляет
test('перевод игры: у игры свой язык (data_ru) — сначала предупреждение, потом цена; языка нет в игре — сразу цена', async ({ page }) => {
  const sent = [];
  await page.route(/\/api\/games(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    const games = await res.json();
    games.find((g) => g.id === 'Starfall_Inn').textLang = { main: 'ja', langs: ['ja', 'ru'], original: 'ja', from: { ru: ['data_ru'] } };
    await route.fulfill({ response: res, json: games });
  });
  await page.route(/\/api\/games\/Starfall_Inn\/translation\/estimate\?lang=(ru|en)$/, (route) => route.fulfill({ json: { total: 480, todo: 360, chars: 9000, engine: 'deepl', left: 400000 } }));
  await page.route(/\/api\/games\/Starfall_Inn\/translation$/, async (route) => {
    if (route.request().method() === 'POST') sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { lang: '', state: '', done: 0, total: 0, failed: 0, engine: '', error: '', engines: ['deepl'] } });
  });
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const select = page.locator('.modal-content .tl-bar .tl-select .picker-btn');
  const choose = async (name) => { await select.click(); await page.locator('.picker-opt', { hasText: name }).click(); };
  const ask = page.locator('.confirm-box');
  await choose('Русский');
  await expect(ask).toContainText('В игре уже есть текст на этом языке');
  await expect(ask).toContainText('data_ru');
  await expect(ask).toContainText('это платно');
  await page.locator('.confirm-cancel').click();
  await expect(select).toHaveText('Выкл');
  expect(sent).toEqual([]);
  // «Всё равно перевести» — обычное окно с ценой
  await choose('Русский');
  await ask.locator('.confirm-ok', { hasText: 'Всё равно перевести' }).click();
  await expect(ask.locator('.confirm-ok')).toHaveText(/^Перевести около 9\D000 знаков$/);
  await page.locator('.confirm-cancel').click();
  expect(sent).toEqual([]);
  // Языка нет среди языков игры — предупреждения нет, сразу цена
  await choose('English');
  await expect(ask.locator('.confirm-ok')).toHaveText(/^Перевести около 9\D000 знаков$/);
  await expect(ask).not.toContainText('В игре уже есть текст');
});

// «На экране»: слова, что игра нарисовала в оригинале и прислала серверу; владелец отмечает, видит цену и переводит или отклоняет
test('перевод игры: «На экране» — список от игры, цена на кнопке, «Перевести выбранное» и «Не переводить»', async ({ page }) => {
  let lines = [{ src: '未訳の言葉', n: 2, at: 3 }, { src: '所持金：%1', n: 1, at: 2 }, { src: '残り%1日', n: 1, at: 1 }];
  const sent = [];
  const status = () => ({ lang: 'en', state: 'done', done: 10, total: 10, failed: 0, engine: 'deepl', error: '', engines: ['deepl'], ...(lines.length ? { screen: lines.length } : {}) });
  await page.route(/\/api\/games\/Starfall_Inn\/translation$/, (route) => route.fulfill({ json: status() }));
  await page.route(/\/api\/games\/Starfall_Inn\/translation\/screen(\/\w+)?$/, async (route) => {
    const req = route.request();
    const name = new URL(req.url()).pathname.split('/').slice(-2).join('/');
    if (req.method() === 'GET') return route.fulfill({ json: { lines } });
    const body = req.postDataJSON();
    sent.push([name.replace(/^translation\//, ''), body.lines]);
    if (name.endsWith('/estimate')) return route.fulfill({ json: { total: 10, todo: body.lines.length, chars: 12, engine: 'deepl', left: 400000 } });
    lines = lines.filter((x) => !body.lines.includes(x.src));
    return route.fulfill({ json: name.endsWith('/skip') ? { lines } : status() });
  });
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const alert = page.locator('.modal-content .tl-alert', { hasText: 'На экране остались в оригинале: 3' });
  await alert.click();
  const win = page.locator('.tl-window');
  await expect(win.locator('.settings-tab.active')).toHaveText('На экране');
  await expect(win.locator('.tl-lines .tl-state')).toHaveText('Найдено строк: 3');
  const rows = win.locator('.tl-lines-item');
  await expect(rows).toHaveText(['未訳の言葉', '所持金：%1', '残り%1日']);
  const go = win.locator('button', { hasText: 'Перевести выбранное' });
  await expect(go).toBeDisabled();
  // «Не переводить»: строка уходит из списка, плашка в карточке — на единицу меньше
  await rows.nth(2).locator('.sq-check').check();
  await win.locator('button', { hasText: /^Не переводить \(1\)$/ }).click();
  await expect(rows).toHaveCount(2);
  expect(sent).toEqual([['screen/skip', ['残り%1日']]]);
  // Выбрать всё — цена на кнопке вопроса, как у «Перевести заново»; отмена ничего не отправляет
  await win.locator('.tl-lines-all .sq-check').check();
  await expect(go).toHaveText('Перевести выбранное (2)');
  await go.click();
  const ask = page.locator('.confirm-box');
  await expect(ask).toContainText('Перевести строк с экрана: 2?');
  await expect(ask.locator('.confirm-ok')).toHaveText(/^Перевести около 12 знаков$/);
  await page.locator('.confirm-cancel').click();
  expect(sent.map((x) => x[0])).toEqual(['screen/skip', 'screen/estimate']);
  await go.click();
  await ask.locator('.confirm-ok').click();
  await expect(rows).toHaveCount(0);
  await expect(win.locator('.set-hint', { hasText: 'Пока ничего' })).toBeVisible();
  expect(sent.slice(-1)).toEqual([['screen', ['未訳の言葉', '所持金：%1']]]);
});

test('перевод игры: ключей служб нет — подсказка, куда их вписать', async ({ page }) => {
  const state = { lang: 'en', state: 'error', done: 0, total: 300, failed: 0, engine: '', error: 'no-engine', engines: [] };
  await page.route(/\/api\/games\/Starfall_Inn\/translation$/, (route) => route.fulfill({ json: state }));
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const bar = page.locator('.modal-content .tl-bar');
  await expect(bar.locator('.tl-error')).toContainText('Настройки → Перевод');
  await expect(bar.locator('button', { hasText: 'Продолжить' })).toHaveCount(0);
  // Готовый перевод файлом — в окне, раздел «Файл перевода»
  const win = await settings(page, 'Файл перевода');
  await expect(win.locator('button', { hasText: 'Загрузить перевод' })).toBeEnabled();
});

test('проверка перевода: что слиплось и что не влезает; слипание исправляется кнопкой', async ({ page }) => {
  const state = { lang: 'ru', state: 'done', done: 300, total: 300, failed: 0, engine: '', error: '', engines: ['deepl'] };
  let fixed = false;
  const issues = () => [
    ...(fixed ? [] : [{ kind: 'code', file: 'Map001', src: '一人娘\\C[5]マーベル', text: 'единственная\\C[5]дочь', fix: 'единственная \\C[5]дочь' }]),
    { kind: 'choice', file: 'Map002', src: '協力しない', text: 'Не сотрудничать ни с одной из сил', width: 1185, max: 1064 },
  ];
  const check = () => ({ lang: 'ru', counts: fixed ? { choice: 1 } : { code: 1, choice: 1 }, fixable: fixed ? 0 : 1, issues: issues() });
  await page.route(/\/api\/games\/Starfall_Inn\/translation(\/\w+)?$/, async (route) => {
    const url = route.request().url();
    if (url.endsWith('/check')) return route.fulfill({ json: check() });
    if (url.endsWith('/fix')) { fixed = true; return route.fulfill({ json: { fixed: 1 } }); }
    return route.fulfill({ json: state });
  });
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const bar = await settings(page, 'Проверка перевода');
  await bar.locator('button', { hasText: 'Проверить перевод' }).click();
  await expect(bar.locator('.tl-check')).toContainText('Проверка нашла мест: 2');
  await expect(bar.locator('.tl-check-list li')).toHaveCount(2);
  await expect(bar.locator('.tl-check-list li').first()).toContainText('единственная \\C[5]дочь');
  await bar.locator('button', { hasText: 'Исправить слипание (1)' }).click();
  await expect(page.locator('.toast.show')).toContainText('Исправлено строк: 1');
  await expect(bar.locator('.tl-check-list li')).toHaveCount(1);
  await expect(bar.locator('button', { hasText: 'Исправить слипание' })).toHaveCount(0);
});

test('проверка перевода: слово осталось латиницей — «Перевести заново строки с латиницей» с ценой, после — итог проверки убран', async ({ page }) => {
  const state = { lang: 'ru', state: 'done', done: 300, total: 300, failed: 0, engine: '', error: '', engines: ['deepl'] };
  const issues = [
    { kind: 'code', file: 'Map001', src: '一人娘\\C[5]マーベル', text: 'единственная\\C[5]дочь', fix: 'единственная \\C[5]дочь' },
    { kind: 'latin', file: '', src: '４の陣がルミナスコアの時', text: 'При «Формации 4» с Luminous Core', found: 'Luminous, Core' },
    { kind: 'latin', file: '', src: 'シンプルひよこを手に入れた！', text: 'Я приобрел «Simple Hiyoko»!', found: 'Simple, Hiyoko' },
  ];
  const asked = [];
  const posted = [];
  await page.route(/\/api\/games\/Starfall_Inn\/translation(\/[\w-]+)?$/, async (route) => {
    const req = route.request();
    const tail = new URL(req.url()).pathname.split('/').pop();
    if (tail === 'check') return route.fulfill({ json: { lang: 'ru', counts: { code: 1, latin: 2 }, fixable: 1, issues } });
    if (tail === 'estimate-redo') { asked.push(req.postDataJSON()); return route.fulfill({ json: { total: 300, todo: 2, chars: 60, engine: 'deepl', left: 400000 } }); }
    if (tail === 'redo') { posted.push(req.postDataJSON()); return route.fulfill({ json: { ...state, state: 'queued' } }); }
    return route.fulfill({ json: state });
  });
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const bar = await settings(page, 'Проверка перевода');
  await bar.locator('button', { hasText: 'Проверить перевод' }).click();
  await expect(bar.locator('.tl-check')).toContainText('слово осталось латиницей — 2');
  await expect(bar.locator('.tl-check-list li', { hasText: 'Luminous Core' })).toContainText('слово осталось латиницей');
  // Слипание — бесплатно, латиница — только новым переводом: две разные кнопки
  await expect(bar.locator('button', { hasText: 'Исправить слипание (1)' })).toBeVisible();
  const again = bar.locator('button', { hasText: 'Перевести заново строки с латиницей (2)' });
  // Сначала цена; «Отмена» ничего не шлёт
  await again.click();
  const box = page.locator('.confirm-box');
  await expect(box).toContainText('Перевести заново строк: 2?');
  await expect(box).toContainText(/В DeepL уйдёт 2 строк — около 60 знаков/);
  await page.locator('.confirm-cancel').click();
  await expect(box).toHaveCount(0);
  expect(posted).toEqual([]);
  await again.click();
  await page.locator('.confirm-ok').click();
  await expect(page.locator('.toast.show')).toContainText('со следующего запуска');
  const lines = ['４の陣がルミナスコアの時', 'シンプルひよこを手に入れた！'];
  expect(posted).toEqual([{ lines }]);
  expect(asked).toEqual([{ lines }, { lines }]);
  // Строки ушли в перевод — прежний итог проверки устарел
  await expect(bar.locator('.tl-check')).toHaveCount(0);
});

test('перевод: «Найти строки» — отметить и перевести заново, своё не отмечается; «Перевести заново» — с вопросом; «Сохранить перевод» — файлом', async ({ page }) => {
  const state = { lang: 'ru', state: 'done', done: 300, total: 300, failed: 0, engine: '', error: '', engines: ['deepl'] };
  const posted = [];
  await page.route(/\/api\/games\/Starfall_Inn\/translation(\/[\w-]+)?(\?.*)?$/, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const tail = url.pathname.split('/').pop();
    if (tail === 'lines') {
      return route.fulfill({ json: { lang: 'ru', total: 2, items: [
        { src: 'セイベル「はい」', text: 'Сэйбел: «Да»', origin: 'machine' },
        { src: 'セイベル', text: 'Сэйбл', origin: 'import' },
      ] } });
    }
    if (tail === 'estimate-redo') return route.fulfill({ json: { total: 300, todo: req.postDataJSON().lines ? 1 : 280, chars: 40, engine: 'deepl', left: 787052 } });
    if (tail === 'redo') { posted.push(req.postDataJSON()); return route.fulfill({ json: { ...state, state: 'queued' } }); }
    return route.fulfill({ json: state });
  });
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const bar = await settings(page, 'Файл перевода');
  await expect(bar.locator('a', { hasText: 'Сохранить перевод' })).toHaveAttribute('href', '/api/games/Starfall_Inn/translation/export');

  await bar.locator('.settings-tab', { hasText: 'Строки' }).click();
  await bar.locator('.tl-lines input[type=search]').fill('Сэйбел');
  await bar.locator('.tl-lines button', { hasText: 'Найти' }).click();
  await expect(bar.locator('.tl-lines-item')).toHaveCount(2);
  await expect(bar.locator('.tl-lines-item').nth(1).locator('input')).toBeDisabled();
  await expect(bar.locator('.tl-lines-item').nth(1)).toContainText('свой перевод');
  await bar.locator('.tl-lines-all input').check();
  await bar.locator('.tl-lines button', { hasText: 'Перевести заново (1)' }).click();
  await expect(page.locator('.confirm-box')).toContainText('Перевести заново строк: 1?');
  await page.locator('.confirm-ok').click();
  await expect(page.locator('.toast.show')).toContainText('со следующего запуска');

  // Вся игра — тоже с вопросом; «Отмена» — ничего не уходит
  await bar.locator('.settings-tab', { hasText: 'Язык и ход' }).click();
  await bar.locator('button', { hasText: 'Перевести заново' }).first().click();
  await expect(page.locator('.confirm-box')).toContainText('Перевести игру заново?');
  await expect(page.locator('.confirm-box')).toContainText('Свой перевод из файла и стандартные слова не трогаются');
  await page.locator('.confirm-cancel').click();
  expect(posted).toEqual([{ lines: ['セイベル「はい」'] }]);
});

test('перевод: итог проверки в игре; игра присылала ошибки после перевода — предупреждение и «Выключить перевод»', async ({ page }) => {
  let state = {
    lang: 'en', state: 'done', done: 300, total: 300, failed: 0, engine: '', error: '', engines: ['deepl'],
    check: { at: Date.now() - 600e3, lang: 'en', ok: false, steps: [{ name: 'title', ok: true }, { name: 'play', ok: false }], errors: [{ kind: 'load', message: 'Failed to load', source: 'audio/se/Click Sound 1.ogg' }] },
    gameErrors: [{ kind: 'load', message: 'Failed to load', source: 'audio/se/Click Sound 2.ogg', at: Date.now(), count: 1 }],
  };
  const posted = [];
  await page.route(/\/api\/games\/Starfall_Inn\/translation$/, async (route) => {
    if (route.request().method() === 'POST') {
      posted.push(route.request().postDataJSON());
      state = { ...state, lang: '', gameErrors: [], check: null };
    }
    return route.fulfill({ json: state });
  });
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  // В карточке — что требует внимания; нажатие ведёт в нужный раздел окна
  const row = page.locator('.modal-content .tl-bar');
  await expect(row.locator('.tl-alert.bad')).toHaveText(['Игра присылала ошибки после перевода', 'Проверка в игре нашла ошибки']);
  // С клавиатуры фокус виден рамкой: одна заливка на тёмном фоне почти незаметна
  await row.locator('.tl-alert').first().focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(row.locator('.tl-alert').first()).toBeFocused();
  expect(await row.locator('.tl-alert').first().evaluate((el) => [el.matches(':focus-visible'), getComputedStyle(el).outlineStyle, getComputedStyle(el).outlineWidth]))
    .toEqual([true, 'solid', '2px']);
  await row.locator('.tl-alert', { hasText: 'Проверка в игре' }).click();
  const bar = page.locator('.tl-window');
  await expect(bar.locator('.settings-tab.active')).toHaveText('Проверка в игре');
  await expect(bar.locator('.tl-gamecheck')).toContainText('нашла ошибки');
  await expect(bar.locator('.tl-gamecheck')).toContainText('не загрузился файл');
  await expect(bar.locator('.tl-gamecheck')).toContainText('Click Sound 1.ogg');
  await expect(bar.locator('button', { hasText: 'Проверить в игре' })).toBeVisible();
  await bar.locator('.settings-tab', { hasText: 'Язык и ход' }).click();
  const warn = bar.locator('.tl-warn');
  await expect(warn).toContainText('После включения перевода игра присылала ошибки');
  await expect(warn).toContainText('Click Sound 2.ogg');
  await warn.locator('button', { hasText: 'Выключить перевод' }).click();
  await expect.poll(() => posted).toEqual([{ lang: '' }]);
  await expect(bar.locator('.tl-warn')).toHaveCount(0);
});

test('перевод готов — «проверить в игре» из строки запускает проверку один раз; смена раздела её не перезапускает', async ({ page }) => {
  const state = { lang: 'ru', state: 'done', done: 300, total: 300, failed: 0, engine: '', error: '', engines: ['deepl'], check: null };
  let plays = 0;
  await page.route(/\/api\/games\/Starfall_Inn\/translation$/, (route) => route.fulfill({ json: state }));
  // Сама игра в тестах не нужна: запуск отвечает «не в рамке» — проверка скажет, что не смогла
  await page.route(/\/api\/play\/Starfall_Inn$/, (route) => { plays++; return route.fulfill({ json: { mode: 'page', path: '/' } }); });
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  await page.locator('.modal-content .tl-alert', { hasText: 'проверить в игре' }).click();
  const win = page.locator('.tl-window');
  await expect(win.locator('.settings-tab.active')).toHaveText('Проверка в игре');
  await expect.poll(() => plays).toBe(1);
  await win.locator('.settings-tab', { hasText: 'Язык и ход' }).click();
  await win.locator('.settings-tab', { hasText: 'Проверка в игре' }).click();
  await page.waitForTimeout(300);
  expect(plays).toBe(1);
  // Окно открыли «Настройками» — проверка сама не начинается
  await page.keyboard.press('Escape');
  await settings(page, 'Проверка в игре');
  await page.waitForTimeout(300);
  expect(plays).toBe(1);
});

// «Слова игры»: ответы сервера подставляем. Слова — как их отдаёт GET /translation/words (services/termstore.js, list)
const wordsMock = async (page, { redone = [], saved = [], styles = [], extra = [] } = {}) => {
  const state = { lang: 'en', state: 'done', done: 300, total: 300, failed: 0, engine: '', error: '', engines: ['deepl'] };
  const word = (o) => ({ lines: 10, differ: 0, from: 'auto', kind: 'word', gender: '', prev: '', unchecked: false, ...o });
  let items = [
    word({ src: '虹の村', text: 'Amina', kind: 'name', lines: 62, differ: 9, from: 'game', prev: 'Adina', gender: 'f' }),
    word({ src: 'ヴェルディア', text: 'Veldia', kind: 'place', lines: 106, differ: 22, others: [{ text: 'Werdia', n: 12 }, { text: 'Verdia', n: 6 }] }),
    word({ src: '薬草', text: 'Medicinal Herb', kind: 'item', lines: 15 }),
    word({ src: 'ヒール', text: 'Heal', lines: 4 }),
    word({ src: '攻撃', text: 'Attack', lines: 80, pack: 'rpgmaker', from: 'pack', unchecked: true }),
    ...extra,
  ];
  let honorifics = 'keep';
  await page.route(/\/api\/games\/Starfall_Inn\/translation(\/[\w-]+)?(\?.*)?$/, async (route) => {
    const req = route.request();
    const tail = new URL(req.url()).pathname.split('/').pop();
    if (tail === 'words' && req.method() === 'GET') {
      return route.fulfill({ json: { lang: 'en', style: { honorifics, custom: true }, packs: [{ id: 'rpgmaker', title: { ru: 'Меню и бой', en: 'Menus and battle', de: 'Menü und Kampf' }, unchecked: true }],
        kinds: {}, summary: {}, total: items.length, items } });
    }
    if (tail === 'words') {
      const b = req.postDataJSON();
      saved.push(b);
      items = items.map((x) => {
        if (x.src !== b.src) return x;
        if (b.revert) return { ...x, text: x.prev, from: 'auto' };
        return { ...x, ...(b.text ? { text: b.text, from: b.scope === 'all' ? 'all' : 'game', prev: x.text } : {}), ...(b.gender !== undefined ? { gender: b.gender } : {}) };
      });
      return route.fulfill({ json: { changed: 41, swapped: 0, rest: b.revert || b.text === '' ? 0 : 9, lines: Array.from({ length: 9 }, (_, i) => `行${i}`), estimate: { todo: 9, chars: 1240, engine: 'deepl', left: 400000 }, shared: false } });
    }
    if (tail === 'style') { styles.push(req.postDataJSON()); honorifics = req.postDataJSON().honorifics; return route.fulfill({ json: { honorifics } }); }
    if (tail === 'estimate-redo') return route.fulfill({ json: { total: 300, todo: 9, chars: 1240, engine: 'deepl', left: 400000 } });
    if (tail === 'redo') { redone.push(req.postDataJSON()); return route.fulfill({ json: { ...state, state: 'queued' } }); }
    return route.fulfill({ json: state });
  });
};

test('перевод: «Слова игры» — найти слово, поправить для этой игры, итог и цена, «Перевести эти строки» с вопросом', async ({ page }) => {
  const saved = [];
  const redone = [];
  const styles = [];
  await wordsMock(page, { saved, redone, styles });
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const win = await settings(page, 'Слова игры');
  const words = win.locator('.tl-words');
  // Окно перевода просторнее «Настроек»: список и выбранное слово стоят рядом (1120 в ширину на экране 1440)
  expect(Math.round((await win.boundingBox()).width)).toBe(1120);
  // Виды слов, наборы свёрнуты; другие написания — прямо под словом
  await expect(words.locator('.tl-wb-group-name')).toHaveText(['Имена', 'Места', 'Предметы', 'Другие', 'Меню и бой']);
  await expect(words.locator('.tl-wb-item', { hasText: 'ヴェルディア' })).toContainText('ещё Werdia, Verdia');
  await expect(words.locator('details.pack')).not.toHaveAttribute('open', '');
  await expect(words.locator('.chip.active')).toContainText('Все5');
  await expect(words.locator('.chip', { hasText: 'Переведено по-разному' })).toContainText('2');
  await expect(words.locator('.chip', { hasText: 'Ваши' })).toContainText('1');
  // Поиск открывает и наборы
  await words.locator('.search-box input').fill('attack');
  await expect(words.locator('.tl-wb-item')).toHaveCount(1);
  await expect(words.locator('.tl-wb-item')).toContainText('не проверено');
  await words.locator('.search-box input').fill('');
  await words.locator('.chip', { hasText: 'Переведено по-разному' }).click();
  await expect(words.locator('.tl-wb-item')).toHaveCount(2);
  await words.locator('.chip', { hasText: 'Все' }).click();

  // Слово целиком: как переведено, доли; нажать вариант — он в поле
  await words.locator('.tl-wb-item', { hasText: 'ヴェルディア' }).click();
  const pane = words.locator('aside.tl-wb-pane');
  await expect(pane.locator('.tl-wb-var')).toHaveCount(4);
  await expect(pane.locator('.tl-wb-var.cur')).toContainText('Veldia');
  await expect(pane.locator('.tl-wb-var.cur .n')).toHaveText('84');
  await expect(pane.locator('.tl-wb-var.none')).toContainText('без слова');
  await expect(pane.locator('button', { hasText: 'Сохранить' })).toBeDisabled();
  await pane.locator('.tl-wb-var', { hasText: 'Werdia' }).click();
  await expect(pane.locator('.tl-wb-input')).toHaveValue('Werdia');
  await pane.locator('button', { hasText: 'Сохранить' }).click();
  await expect.poll(() => saved).toEqual([{ src: 'ヴェルディア', scope: 'game', text: 'Werdia' }]);
  // Итог строкой с ценой; «Перевести эти 9 строк» спрашивает, сколько уйдёт службе
  const result = pane.locator('.tl-wb-result');
  await expect(result).toContainText('Сразу поменялось строк: 41.');
  await expect(result).toContainText(/ещё строки: 9 \(1\D240 знаков, DeepL\)/);
  await result.locator('button', { hasText: 'Перевести эти 9 строк' }).click();
  await expect(page.locator('.confirm-box')).toContainText('Перевести заново строк: 9?');
  await expect(page.locator('.confirm-box')).toContainText('В DeepL уйдёт 9 строк');
  await page.locator('.confirm-cancel').click();
  expect(redone).toEqual([]);
  await result.locator('button', { hasText: 'Перевести эти 9 строк' }).click();
  await page.locator('.confirm-ok').click();
  await expect.poll(() => redone).toEqual([{ lines: Array.from({ length: 9 }, (_, i) => `行${i}`) }]);
  // После запуска итог с кнопкой убирается: слова уже уходят в перевод
  await expect(result).toHaveCount(0);

  // Имя: пол кнопками (слово остаётся), «Для всех игр»; своя правка — «Вернуть Adina»
  await words.locator('.tl-wb-item', { hasText: '虹の村' }).click();
  await expect(pane.locator('.tl-wb-gender button[aria-checked=true]')).toHaveText('ж');
  await pane.locator('.tl-wb-gender button', { hasText: 'м' }).click();
  await pane.locator('button', { hasText: 'Сохранить' }).click();
  await expect.poll(() => saved.at(-1)).toEqual({ src: '虹の村', scope: 'game', gender: 'm' });
  await pane.locator('.tl-wb-input').fill('Adina');
  await pane.locator('.catalog-check', { hasText: 'Для всех игр' }).locator('input').check();
  await pane.locator('button', { hasText: 'Сохранить' }).click();
  await expect.poll(() => saved.at(-1)).toEqual({ src: '虹の村', scope: 'all', text: 'Adina' });
  await pane.locator('button', { hasText: 'Вернуть' }).click();
  await expect.poll(() => saved.at(-1)).toEqual({ src: '虹の村', scope: 'all', revert: true });

  // Найденное слово можно не закреплять; обращения — переключатель в «Именах»
  await words.locator('.tl-wb-item', { hasText: 'ヒール' }).click();
  await pane.locator('button', { hasText: 'Не закреплять' }).click();
  await expect.poll(() => saved.at(-1)).toEqual({ src: 'ヒール', scope: 'game', text: '' });
  await words.locator('.tl-wb-group-head .catalog-check input').click();
  await expect.poll(() => styles).toEqual([{ honorifics: 'drop' }]);
  // Подсказка там, где «Перевести заново»: закреплённые слова остаются
  await win.locator('.settings-tab', { hasText: 'Язык и ход' }).click();
  await expect(win).toContainText('Закреплённые слова остаются такими, как заданы в «Слова игры»');
});

test('перевод: «Слова игры» — своя строка-слово не правится здесь; «Не закреплять» всегда для этой игры', async ({ page }) => {
  const saved = [];
  await wordsMock(page, { saved, extra: [{ lines: 3, differ: 0, from: 'own', kind: 'name', gender: '', prev: '', src: '魔王', text: 'Demon Lord' }] });
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const win = await settings(page, 'Слова игры');
  const words = win.locator('.tl-words');
  const pane = words.locator('aside.tl-wb-pane');
  await expect(words.locator('.chip', { hasText: 'Ваши' })).toContainText('2');
  await words.locator('.tl-wb-item', { hasText: '魔王' }).click();
  await expect(pane.locator('.tl-wb-head')).toContainText('ваш перевод строки');
  await expect(pane.locator('.tl-wb-input')).toBeDisabled();
  await expect(pane.locator('.tl-wb-note')).toContainText('правьте её в «Строках»');
  await expect(pane.locator('.tl-wb-gender')).toHaveCount(0);
  await expect(pane.locator('button', { hasText: 'Сохранить' })).toBeDisabled();
  // «Для всех игр» не меняет «Не закреплять»: пустая правка для всех игр ничего не отключила бы
  await words.locator('.tl-wb-item', { hasText: 'ヒール' }).click();
  await pane.locator('.catalog-check', { hasText: 'Для всех игр' }).locator('input').check();
  await pane.locator('button', { hasText: 'Не закреплять' }).click();
  await expect.poll(() => saved.at(-1)).toEqual({ src: 'ヒール', scope: 'game', text: '' });
  // Правка игры будет заменена общей — окно говорит об этом
  await words.locator('.tl-wb-item', { hasText: '虹の村' }).click();
  await pane.locator('.catalog-check', { hasText: 'Для всех игр' }).locator('input').check();
  await expect(pane).toContainText('Ваша правка для этой игры заменится.');
});

test('перевод: «Слова игры» на телефоне — слово раскрывается под своей строкой', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await wordsMock(page);
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const win = await settings(page, 'Слова игры');
  const entry = win.locator('.tl-wb-entry', { hasText: 'ヴェルディア' });
  await entry.locator('.tl-wb-item').click();
  await expect(entry.locator('.tl-wb-pane.inline')).toBeVisible();
  await expect(win.locator('aside.tl-wb-pane')).toHaveCount(0);
  await expect(entry.locator('.tl-wb-input')).toHaveValue('Veldia');
});

// Места и имена условий «Кто есть кто» (GET/PUT /api/people/:id/words, сервер — services/peopleTl.js): своей группой «Слов игры» на языке
// интерфейса — и без перевода игры, тогда только она
test('перевод: «Слова игры» у игры без перевода — группа «Кто есть кто», правка уходит в её маршрут, строка показывает новое', async ({ page }) => {
  const state = { lang: '', state: '', done: 0, total: 0, failed: 0, engine: '', error: '', engines: ['deepl'] };
  const asked = [];
  await page.route(/\/api\/games\/Starfall_Inn\/translation(\/[\w-]+)?(\?.*)?$/, (route) => {
    asked.push(new URL(route.request().url()).pathname.split('/').pop());
    return route.fulfill({ json: state });
  });
  const saved = [];
  let items = [
    { src: '宿屋', kind: 'place', also: '宿屋1F', text: '', from: '' },
    { src: '④－シュンが毒を喰らい中', kind: 'flag', text: 'Шун отравлен', from: 'machine' },
  ];
  const langs = [];
  await page.route(/\/api\/people\/Starfall_Inn\/words(\?.*)?$/, (route) => {
    const req = route.request();
    if (req.method() === 'GET') {
      langs.push(new URL(req.url()).searchParams.get('lang'));
      return route.fulfill({ json: { items } });
    }
    const b = req.postDataJSON();
    saved.push(b);
    items = items.map((x) => (x.src !== b.src ? x : b.revert ? { ...x, text: '', from: '' } : { ...x, text: b.text, from: b.scope }));
    return route.fulfill({ json: { ok: true } });
  });
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const win = await settings(page, 'Слова игры');
  const words = win.locator('.tl-words');
  // Пояснение остаётся; под ним — только группа «Кто есть кто», на языке интерфейса; слова перевода игры не спрашиваются
  await expect(win.locator('.set-section > .set-hint').first()).toHaveText('Слова самой игры появятся здесь, когда игра переведётся.');
  await expect(words.locator('.tl-wb-group-name')).toHaveText(['Кто есть кто']);
  await expect(words.locator('.tl-wb-group-head .tl-wb-pack-note')).toHaveCount(0);
  expect(langs).toEqual(['ru']);
  expect(asked).not.toContain('words');
  await expect(words.locator('.tl-wb-item', { hasText: '宿屋' })).toContainText('как в игре');
  await expect(words.locator('.tl-wb-item', { hasText: 'シュン' })).toContainText('Шун отравлен');
  // Строка целиком: вид и откуда перевод, без строк перевода и цены
  await words.locator('.tl-wb-item', { hasText: 'シュン' }).click();
  const pane = words.locator('aside.tl-wb-pane');
  await expect(pane.locator('.tl-wb-kind')).toHaveText(['Переключатель или число', 'переведено само']);
  await expect(pane.locator('.tl-wb-var')).toHaveCount(0);
  await expect(pane.locator('button', { hasText: 'Не закреплять' })).toHaveCount(0);
  await words.locator('.tl-wb-item', { hasText: '宿屋' }).click();
  await expect(pane.locator('.tl-wb-kind')).toHaveText(['Место', 'как в игре']);
  await pane.locator('.tl-wb-input').fill('Постоялый двор');
  await pane.locator('button', { hasText: 'Сохранить' }).click();
  await expect.poll(() => saved).toEqual([{ lang: 'ru', src: '宿屋', scope: 'game', text: 'Постоялый двор' }]);
  await expect(pane.locator('.tl-wb-result')).toHaveText('Сохранено.');
  await expect(words.locator('.tl-wb-item', { hasText: '宿屋' })).toContainText('Постоялый двор');
  await expect(pane.locator('.tl-wb-kind').nth(1)).toHaveText('ваше, для этой игры');
  // Своя правка — «Вернуть»: строка снова как в игре
  await pane.locator('button', { hasText: 'Вернуть' }).click();
  await expect.poll(() => saved.at(-1)).toEqual({ lang: 'ru', src: '宿屋', scope: 'game', revert: true });
  await expect(words.locator('.tl-wb-item', { hasText: '宿屋' })).toContainText('как в игре');
  expect(asked).not.toContain('words');
});

test('перевод: «Строки» — править строку; коды не совпали — подсказка; слово игры не отмечается', async ({ page }) => {
  const state = { lang: 'ru', state: 'done', done: 300, total: 300, failed: 0, engine: '', error: '', engines: ['deepl'] };
  const sent = [];
  await page.route(/\/api\/games\/Starfall_Inn\/translation(\/[\w-]+)?(\?.*)?$/, async (route) => {
    const req = route.request();
    const tail = new URL(req.url()).pathname.split('/').pop();
    if (tail === 'lines') {
      return route.fulfill({ json: { lang: 'ru', total: 2, items: [
        { src: '\\C[3]攻撃力\\C[0]：20', text: '\\C[3]Сила\\C[0]: 20', origin: 'machine' },
        { src: '【アリス】', text: '【Алиса】', origin: 'word' },
      ] } });
    }
    if (tail === 'line') {
      sent.push(req.postDataJSON());
      if (!req.postDataJSON().text.includes('\\C[3]')) return route.fulfill({ status: 400, json: { error: 'Коды игры должны остаться как в оригинале', reason: 'tl-codes' } });
      return route.fulfill({ json: req.postDataJSON() });
    }
    return route.fulfill({ json: state });
  });
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const win = await settings(page, 'Строки');
  await win.locator('.tl-lines button', { hasText: 'Найти' }).click();
  await expect(win.locator('.tl-lines-item')).toHaveCount(2);
  await expect(win.locator('.tl-lines-item').nth(1)).toContainText('слово игры');
  await expect(win.locator('.tl-lines-item').nth(1).locator('input')).toBeDisabled();
  const first = win.locator('.tl-lines-item').first();
  await first.locator('button', { hasText: 'Править' }).click();
  await first.locator('textarea').fill('Атака: 20');
  await first.locator('button', { hasText: 'Сохранить' }).click();
  await expect(first.locator('[role=alert]')).toHaveText('Коды игры (\\C[3] и другие) должны остаться как в оригинале');
  await first.locator('textarea').fill('\\C[3]Атака\\C[0]: 20');
  await first.locator('button', { hasText: 'Сохранить' }).click();
  await expect(first.locator('textarea')).toHaveCount(0);
  await expect(first).toContainText('\\C[3]Атака\\C[0]: 20');
  await expect(first).toContainText('свой перевод');
  await expect(first.locator('input')).toBeDisabled();
  expect(sent.map((x) => x.src)).toEqual(['\\C[3]攻撃力\\C[0]：20', '\\C[3]攻撃力\\C[0]：20']);
  // Отмена не шлёт ничего
  await win.locator('.tl-lines-item').nth(1).locator('button', { hasText: 'Править' }).click();
  await win.locator('.tl-lines-item').nth(1).locator('button', { hasText: 'Отмена' }).click();
  await expect(win.locator('textarea')).toHaveCount(0);
  expect(sent).toHaveLength(2);
});

test('перевод: «Перевести заново целыми репликами» — только когда есть реплики по строкам, с ценой; реплика в «Строках» — одним пунктом «по строкам»', async ({ page }) => {
  const state = { lang: 'ru', state: 'done', done: 300, total: 300, failed: 0, engine: '', error: '', engines: ['deepl'], legacy: 12 };
  const posted = [];
  const asked = [];
  await page.route(/\/api\/games\/Starfall_Inn\/translation(\/[\w-]+)?(\?.*)?$/, async (route) => {
    const req = route.request();
    const tail = new URL(req.url()).pathname.split('/').pop();
    if (tail === 'lines') {
      return route.fulfill({ json: { lang: 'ru', total: 1, items: [{ src: 'セイベルは言った\nこれで終わりだ', text: 'Сэйбл сказала\nна этом всё', origin: 'lines' }] } });
    }
    if (tail === 'estimate-redo') { asked.push(req.postDataJSON()); return route.fulfill({ json: { total: 300, todo: 31, messages: 12, chars: 1240, engine: 'deepl', left: 400000 } }); }
    if (tail === 'redo') { posted.push(req.postDataJSON()); return route.fulfill({ json: { ...state, state: 'queued' } }); }
    return route.fulfill({ json: state });
  });
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const win = await settings(page);
  const whole = win.locator('button', { hasText: 'Перевести заново целыми репликами' });
  await expect(whole).toBeVisible();
  // Сначала цена; «Отмена» — ничего не уходит
  await whole.click();
  await expect(page.locator('.confirm-box')).toContainText('Перевести реплики целиком?');
  await expect(page.locator('.confirm-box')).toContainText('В DeepL уйдёт 31 строк');
  await expect(page.locator('.confirm-box')).toContainText('Реплик: 12');
  await page.locator('.confirm-cancel').click();
  expect(posted).toEqual([]);
  await whole.click();
  await page.locator('.confirm-ok').click();
  await expect(page.locator('.toast.show')).toContainText('со следующего запуска');
  expect(asked).toEqual([{ mode: 'whole' }, { mode: 'whole' }]);
  expect(posted).toEqual([{ mode: 'whole' }]);
  // «Строки»: реплика — один пункт с отметкой «по строкам», её можно выбрать
  await win.locator('.settings-tab', { hasText: 'Строки' }).click();
  await win.locator('.tl-lines input[type=search]').fill('Сэйбл');
  await win.locator('.tl-lines button', { hasText: 'Найти' }).click();
  await expect(win.locator('.tl-lines-item')).toHaveCount(1);
  await expect(win.locator('.tl-lines-item')).toContainText('по строкам');
  await expect(win.locator('.tl-lines-item input').first()).toBeEnabled();
});

test('перевод: без реплик по строкам кнопки «целыми репликами» нет', async ({ page }) => {
  await page.route(/\/api\/games\/Starfall_Inn\/translation(\/[\w-]+)?(\?.*)?$/, (route) => route.fulfill({ json: { lang: 'ru', state: 'done', done: 300, total: 300, failed: 0, engine: '', error: '', engines: ['deepl'], legacy: 0 } }));
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const win = await settings(page);
  await expect(win.locator('button', { hasText: 'Перевести заново' })).toHaveCount(1);
  await expect(win.locator('button', { hasText: 'целыми репликами' })).toHaveCount(0);
});

test('перевод: вопрос говорит, что будет, когда DeepL кончится; после прогона — сколько потрачено; «Перевести заново то, что сделал Microsoft» — с ценой', async ({ page }) => {
  let state = { lang: '', state: '', done: 0, total: 0, failed: 0, engine: '', error: '', engines: ['deepl', 'microsoft'], spent: {}, mixed: [], namesFixed: null, resumeAt: null };
  // Оценки — как их отдаёт сервер (services/translate.js, estimate): chars — к оплате, after — что будет, когда DeepL кончится
  let estimate = { total: 4903, todo: 4000, messages: 300, chars: 98000, engine: '', left: null, after: 'wait' };
  let redoEstimate = { total: 4903, todo: 200, messages: 0, chars: 5000, engine: 'microsoft', left: 1990000, after: 'wait' };
  const asked = [];
  const posted = [];
  await page.route(/\/api\/games\/Starfall_Inn\/translation\/estimate\?lang=ru$/, (route) => route.fulfill({ json: estimate }));
  await page.route(/\/api\/games\/Starfall_Inn\/translation(\/[\w-]+)?$/, async (route) => {
    const req = route.request();
    const tail = new URL(req.url()).pathname.split('/').pop();
    if (tail === 'estimate-redo') { asked.push(req.postDataJSON()); return route.fulfill({ json: redoEstimate }); }
    if (tail === 'redo') { posted.push(req.postDataJSON()); return route.fulfill({ json: { ...state, state: 'queued' } }); }
    if (req.method() === 'POST' && tail === 'translation') state = { ...state, ...req.postDataJSON(), state: 'running', done: 120, total: 480, engine: 'microsoft' };
    return route.fulfill({ json: state });
  });
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const bar = page.locator('.modal-content .tl-bar');
  const select = bar.locator('.tl-select .picker-btn');
  const choose = async (name) => { await select.click(); await page.locator('.picker-opt', { hasText: name }).click(); };
  const box = page.locator('.confirm-box');
  const cancel = async () => { await page.locator('.confirm-cancel').click(); await expect(box).toHaveCount(0); };
  // Лимиты всех служб сейчас кончились — вопрос всё равно есть: перевод начнётся не сразу
  await choose('Русский');
  await expect(box).toContainText('Бесплатный лимит служб сейчас исчерпан — перевод начнётся сам');
  await cancel();
  // Лимита DeepL не хватит — кто переведёт остальное
  estimate = { ...estimate, engine: 'deepl', left: 60000, after: 'microsoft' };
  await choose('Русский');
  await expect(box).toContainText(/В DeepL уйдёт 4\D000 строк — около 98\D000 знаков/);
  await expect(box).toContainText('на всё не хватит');
  // Что лимита не хватит — видно сразу, не только в свёрнутых подробностях
  await expect(box.locator('.confirm-text')).toHaveText('Бесплатного лимита DeepL на всё не хватит.');
  await expect(box).toContainText('Когда лимит DeepL кончится, дальше переведёт Microsoft, а имена выровняются сами');
  await cancel();
  // Другой службы нет — перевод подождёт и продолжит сам
  estimate = { ...estimate, after: 'wait' };
  await choose('Русский');
  await expect(box).toContainText('Когда лимит DeepL кончится, перевод встанет и продолжится сам');
  await expect(box).not.toContainText('Microsoft');
  await cancel();
  // Хватает — о конце лимита ни слова. Повторы кусков (сломанный ответ уходит ещё раз) — до 15 % сверху, это видно сразу
  estimate = { ...estimate, left: 500000 };
  await choose('Русский');
  await expect(box).toContainText(/около 98\D000 знаков, плюс до 15\s% на повторы\./);
  await expect(box).toContainText(/осталось около 500\D000 знаков бесплатного лимита\./);
  await expect(box).not.toContainText('кончится');
  await page.locator('.confirm-ok').click();
  // Идёт перевод: служба по имени
  await expect(bar.locator('.tl-state').first()).toHaveText('Переводится: 120 из 480 строк, Microsoft');
  // Прогон кончился — сколько знаков ушло каким службам, DeepL первым (как в настройках), и сколько кусков ушло второй раз
  state = { ...state, state: 'done', done: 480, total: 480, spent: { microsoft: 1400, deepl: 9120 }, mixed: ['microsoft'], namesFixed: 12, retried: 37 };
  await expect(bar.locator('.tl-state').first()).toHaveText(/^Переведено: 480 строк, потрачено 9\D120 знаков DeepL \(1\D400 — Microsoft\), повторов: 37$/);
  // Часть перевёл Microsoft — плашка ведёт в «Язык и ход»
  await bar.locator('.tl-alert', { hasText: 'Часть — Microsoft' }).click();
  const win = page.locator('.tl-window');
  await expect(win.locator('.settings-tab.active')).toHaveText('Язык и ход');
  await expect(win.locator('.tl-mixed')).toHaveText('Часть игры перевёл Microsoft — без глоссария имён и выбора «ты/вы». Имена выровнены: 12 строк.');
  const again = win.locator('button', { hasText: 'Перевести заново то, что сделал Microsoft' });
  // DeepL ещё не обновился: заново взялся бы опять Microsoft — не спрашиваем и ничего не шлём
  await again.click();
  await expect(page.locator('.toast.show')).toContainText('Лимит DeepL ещё не обновился');
  await expect(box).toHaveCount(0);
  // Обновился — сначала цена; «Отмена» ничего не шлёт
  redoEstimate = { ...redoEstimate, engine: 'deepl', left: 400000 };
  await again.click();
  await expect(box).toContainText('Перевести заново то, что сделал Microsoft?');
  await expect(box).toContainText(/В DeepL уйдёт 200 строк — около 5\D000 знаков/);
  await expect(box).toContainText('Пока новый перевод не пришёл, остаётся прежний');
  await cancel();
  expect(posted).toEqual([]);
  await again.click();
  await page.locator('.confirm-ok').click();
  await expect.poll(() => posted).toEqual([{ mode: 'engine', engine: 'microsoft' }]);
  expect(asked).toEqual(Array.from({ length: 3 }, () => ({ mode: 'engine', engine: 'microsoft' })));
});

test('перевод: нейросеть — в вопросе цена в $, время и счёт; идёт и «потрачено» — по имени DeepSeek и в $; денег на счёте нет — так и сказано', async ({ page }) => {
  // Русский начинает нейросеть (services/translate.js, ORDER): engines — в порядке языка, имя — от сервера по адресу службы
  let state = { lang: '', state: '', done: 0, total: 0, failed: 0, engine: '', error: '', engines: ['llm', 'deepl'], engineNames: { llm: 'DeepSeek' }, spent: {}, cost: {}, mixed: [], namesFixed: null, resumeAt: null };
  // Оценка нейросети (estimate.cost): usd — [вне часов пик DeepSeek, в пик], sec — время, balance — что на счёте
  const estimate = { total: 4903, todo: 4000, messages: 300, chars: 98000, engine: 'llm', first: 'llm', left: null, after: 'deepl',
    cost: { usd: [0.127, 0.254], sec: 507, base: null, perMap: null, balance: { total: 1.95, currency: 'USD' } } };
  await page.route(/\/api\/games\/Starfall_Inn\/translation\/estimate\?lang=ru$/, (route) => route.fulfill({ json: estimate }));
  await page.route(/\/api\/games\/Starfall_Inn\/translation(\/[\w-]+)?$/, async (route) => {
    const req = route.request();
    if (req.method() === 'POST') state = { ...state, ...req.postDataJSON(), state: 'running', done: 120, total: 480, engine: 'llm' };
    return route.fulfill({ json: state });
  });
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const bar = page.locator('.modal-content .tl-bar');
  await bar.locator('.tl-select .picker-btn').click();
  await page.locator('.picker-opt', { hasText: 'Русский' }).click();
  const box = page.locator('.confirm-box');
  await expect(box).toContainText(/В DeepSeek уйдёт 4\D000 строк — около 98\D000 знаков/);
  await expect(box).toContainText('Это около 13–25 ¢ (дороже — в рабочие часы Пекина), перевод займёт примерно 8 мин. На счёте DeepSeek — $1,95.');
  await expect(box).not.toContainText('бесплатного лимита');
  // На кнопке — цена в $ и время; денег на счёте хватает — предупреждения на виду нет
  await expect(box.locator('.confirm-name')).toHaveText('Starfall Inn, на русский через DeepSeek');
  await expect(box.locator('.confirm-ok')).toHaveText('Перевести 13–25 ¢, около 8 мин');
  await expect(box.locator('.confirm-text')).toHaveCount(0);
  await page.locator('.confirm-ok').click();
  await expect(bar.locator('.tl-state').first()).toHaveText('Переводится: 120 из 480 строк, DeepSeek');
  // Прогон кончился: у нейросети — деньги, у DeepL — знаки
  state = { ...state, state: 'done', done: 480, total: 480, spent: { deepl: 1200, llm: 98000 }, cost: { llm: { usd: 0.034, prompt: 250000, completion: 98000, cached: 100000 } } };
  await expect(bar.locator('.tl-state').first()).toHaveText(/^Переведено: 480 строк, потрачено 3,4 ¢ в DeepSeek \(1\D200 — DeepL\)$/);
});

test('перевод: нейросеть по ходу игры — цена начала и локации; локация дешевле 0,1 ¢ — без «около меньше»', async ({ page }) => {
  // Цены как у Copper Field в настоящей проверке: начало — центы, обычная локация — доли цента
  const estimate = { total: 4959, todo: 4687, messages: 323, chars: 75237, engine: 'llm', first: 'llm', left: null, after: 'wait',
    play: { base: 7366, baseLines: 525, perMap: 184, maps: 138, late: 72, outside: 0 },
    cost: { usd: [0.103, 0.206], sec: 417, base: [0.0358, 0.0717], perMap: [0.00018, 0.00037], balance: { total: 1.94, currency: 'USD' } } };
  await page.route(/\/api\/games\/Starfall_Inn\/translation\/estimate\?lang=ru$/, (route) => route.fulfill({ json: estimate }));
  await page.route(/\/api\/games\/Starfall_Inn\/translation(\/[\w-]+)?$/, (route) => route.fulfill({ json: { lang: '', state: '', done: 0, total: 0, failed: 0, engine: '', error: '', engines: ['llm'], engineNames: { llm: 'DeepSeek' }, spent: {}, cost: {}, mixed: [], mode: 'all', maps: null } }));
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  await page.locator('.modal-content .tl-bar .tl-select .picker-btn').click();
  await page.locator('.picker-opt', { hasText: 'Русский' }).click();
  const box = page.locator('.confirm-box');
  await expect(box).toContainText('По ходу игры начало стоит около 3,6–7,2 ¢, новая локация — меньше 0,1 ¢; вся игра — около 10–21 ¢ (дороже — в рабочие часы Пекина)');
  await expect(box).not.toContainText('около меньше');
  // На кнопках — коротко, центами: цена начала и локации; вся игра — цена и время
  await expect(box.locator('.confirm-ok')).toHaveText('По ходу игры сейчас 3,6–7,2 ¢, локация — меньше 0,1 ¢');
  await expect(box.locator('.confirm-other')).toHaveText('Всю игру сразу 10–21 ¢, около 7 мин');
  await page.locator('.confirm-cancel').click();
  await expect(box).toHaveCount(0);
});

test('перевод: нейросеть одна, и на счёте кончились деньги — не «лимит», а счёт; своя служба без имени — «Нейросеть»', async ({ page }) => {
  let state = { lang: 'ru', state: 'error', done: 120, total: 480, failed: 0, engine: 'llm', error: 'quota', engines: ['llm'], engineNames: { llm: 'DeepSeek' }, spent: { llm: 3200 }, cost: { llm: { usd: 0.0004 } }, mixed: [], namesFixed: null, resumeAt: null };
  await page.route(/\/api\/games\/Starfall_Inn\/translation(\/\w+)?$/, (route) => {
    // «Продолжить»: служба не DeepSeek (имени сервер не знает) не ответила вовремя; цены её не знаем — знаки
    if (route.request().method() === 'POST') state = { ...state, error: 'timeout', engineNames: {}, cost: { llm: { usd: null } } };
    return route.fulfill({ json: state });
  });
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const bar = page.locator('.modal-content .tl-bar');
  await expect(bar.locator('.tl-error')).toHaveText('На счёте DeepSeek кончились деньги.');
  await expect(bar.locator('.tl-wait')).toHaveText('Перевод продолжится сам, когда счёт пополнят.');
  await expect(bar.locator('.tl-state').first()).toHaveText('Потрачено меньше 0,1 ¢ в DeepSeek');
  await bar.locator('button', { hasText: 'Продолжить' }).click();
  await expect(bar.locator('.tl-error')).toHaveText('Служба перевода («Нейросеть») не ответила вовремя.');
  await expect(bar.locator('.tl-state').first()).toHaveText(/^Потрачено 3\D200 знаков «Нейросеть»$/);
});

test('перевод: сбой службы — понятная причина и когда продолжит сам; лимит кончился — без обещания «в следующем месяце»', async ({ page }) => {
  const stopped = { lang: 'ru', state: 'error', done: 120, total: 480, failed: 0, engine: 'deepl', engines: ['deepl'], spent: { deepl: 3200 }, mixed: [], namesFixed: null, resumeAt: null };
  // Что сервер ответит на каждое «Продолжить»; 23 — так таймаут сохранял прежний сервер
  const next = [{ error: 'network' }, { error: 'busy' }, { error: '23' }, { error: 'quota' }];
  let state = { ...stopped, error: 'timeout', resumeAt: new Date(Date.now() + 10 * 60e3 + 20e3).toISOString() };
  await page.route(/\/api\/games\/Starfall_Inn\/translation(\/\w+)?$/, (route) => {
    if (route.request().method() === 'POST') state = { ...stopped, ...next.shift() };
    return route.fulfill({ json: state });
  });
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const bar = page.locator('.modal-content .tl-bar');
  const error = bar.locator('.tl-error');
  const wait = bar.locator('.tl-wait');
  const resume = bar.locator('button', { hasText: 'Продолжить' });
  await expect(error).toHaveText('Служба перевода (DeepL) не ответила вовремя.');
  await expect(wait).toHaveText('Перевод продолжится сам через 10 минут.');
  // Сколько ушло до сбоя — тоже видно
  await expect(bar.locator('.tl-state').first()).toHaveText(/^Потрачено 3\D200 знаков DeepL$/);
  await resume.click();
  await expect(error).toHaveText('Нет связи со службой перевода (DeepL).');
  await expect(wait).toHaveCount(0);
  await resume.click();
  await expect(error).toHaveText('Служба перевода (DeepL) перегружена — слишком много запросов.');
  await resume.click();
  await expect(error).toHaveText('Служба перевода (DeepL) не ответила вовремя.');
  await resume.click();
  await expect(error).toHaveText('Бесплатный лимит DeepL кончился.');
  await expect(wait).toHaveText('Перевод продолжится сам, когда лимит обновится.');
  await expect(bar).not.toContainText('следующем');
  // В окне — то же
  const win = await settings(page);
  await expect(win.locator('.tl-error')).toHaveText('Бесплатный лимит DeepL кончился.');
  await expect(win.locator('.tl-wait')).toHaveText('Перевод продолжится сам, когда лимит обновится.');
});

// «По ходу игры» (services/translate.js, режим play): сразу — меню, база игры и начало, дальше — локации, куда дошёл игрок
test('перевод по ходу игры: вопрос с двумя ценами; ход — локации, где был игрок; «Перевести всю игру» — с ценой', async ({ page }) => {
  let state = { lang: '', state: '', done: 0, total: 0, failed: 0, engine: '', error: '', engines: ['deepl'], spent: {}, mixed: [], mode: 'all', maps: null };
  // Оценка — как её отдаёт сервер: todo и chars — вся игра, play — цена «по ходу игры» (base — сразу, perMap — обычная локация,
  // late — знаки, что переводятся по событию, перед его репликой: 31 000 из 77 600 — около 40 %; outside — до чего по ходу игры
  // перевод не дойдёт вовсе (свои файлы плагинов): 800 — около 1 %)
  let estimate = { total: 4903, todo: 4000, messages: 300, chars: 77600, engine: 'deepl', left: 400000, after: 'wait', play: { base: 7500, baseLines: 610, perMap: 358, maps: 138, late: 31000, outside: 800 } };
  const posted = [];
  await page.route(/\/api\/games\/Starfall_Inn\/translation\/estimate\?lang=ru$/, (route) => route.fulfill({ json: estimate }));
  await page.route(/\/api\/games\/Starfall_Inn\/translation(\/[\w-]+)?$/, async (route) => {
    const req = route.request();
    const tail = new URL(req.url()).pathname.split('/').pop();
    if (req.method() === 'POST') {
      const body = req.postDataJSON();
      posted.push([tail, body]);
      if (tail === 'translation') state = { ...state, lang: body.lang, mode: body.mode || state.mode, state: 'running', done: 120, total: 610, engine: 'deepl', maps: { seen: 1, done: 0, total: 138 } };
      if (tail === 'mode') state = { ...state, mode: body.mode, maps: null, state: 'running', done: 1200, total: 4903 };
    }
    return route.fulfill({ json: state });
  });
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const bar = page.locator('.modal-content .tl-bar');
  const select = bar.locator('.tl-select .picker-btn');
  const choose = async (name) => { await select.click(); await page.locator('.picker-opt', { hasText: name }).click(); };
  const box = page.locator('.confirm-box');
  // Две цены: по ходу игры — сразу и за локацию, вся игра — сразу. Главная кнопка — та, что дешевле
  await choose('Русский');
  await expect(box.locator('.confirm-title')).toHaveText('Как перевести игру?');
  // На виду — одна строка смысла и цена на каждой кнопке; подробности свёрнуты, «Отмена» — последней
  await expect(box.locator('.confirm-name')).toHaveText('Starfall Inn, на русский через DeepL');
  await expect(box.locator('.confirm-text')).toHaveText('По ходу игры дешевле: сейчас меню и начало, а каждая локация — когда до неё дойдёте. Вся игра переводится целиком за один раз.');
  await expect(box.locator('button')).toHaveText([/^По ходу игры сейчас около 7\D500 знаков, локация — около 358$/, /^Всю игру сразу около 77\D600 знаков$/, 'Подробнее о цене', 'Отмена']);
  const more = box.locator('.confirm-more-text');
  await expect(more).toBeHidden();
  await box.locator('.confirm-more').click();
  await expect(box.locator('.confirm-more')).toHaveAttribute('aria-expanded', 'true');
  await expect(more).toBeVisible();
  await expect(more).toContainText(/По ходу игры — сначала в DeepL уйдёт около 7\D500 знаков: меню, предметы и начало игры\. Дальше — около 358 знаков на каждую новую локацию, когда вы до неё дойдёте/);
  await expect(more).toContainText(/Вся игра сразу — около 77\D600 знаков\./);
  // Что переводится в последний момент (игра перед репликой может подождать) и что не переведётся вовсе — сказано прямо
  await expect(more).toContainText(/Сцены больших локаций и события, общие для всей игры \(около 40\D% текста\), переводятся, когда до них доходит игра: перед их первой репликой она может подождать несколько секунд\./);
  await expect(more).toContainText(/Около 1\D% текста — свои файлы плагинов — по ходу игры останется в оригинале: его переводит только «Всю игру сразу»\./);
  await expect(more).toContainText(/осталось около 400\D000 знаков бесплатного лимита\./);
  // Подробности — по левому краю: это чтение, а не вопрос
  await expect(more).toHaveCSS('text-align', 'left');
  // «Отмена» — ничего не ушло
  await page.locator('.confirm-cancel').click();
  await expect(box).toHaveCount(0);
  expect(posted).toEqual([]);
  await choose('Русский');
  await page.locator('.confirm-ok').click();
  await expect(page.locator('.toast.show')).toContainText('со следующего запуска');
  // Ход — локациями, где игрок был, а не строками всей игры; полоса считает то же, что текст: 0 из 1 локации, а не 120 из 610
  // строк. Скобка не рвётся на две строки
  await expect(bar.locator('.tl-state').first()).toHaveText('По ходу игры: переведено локаций 0 из 1, где вы были (в игре их 138), DeepL');
  expect(await bar.locator('.tl-state').first().evaluate((el) => el.textContent.includes('(в\u00A0игре\u00A0их\u00A0138)'))).toBe(true);
  const track = bar.locator('.tl-track');
  await expect(track).toHaveAttribute('aria-valuenow', '0');
  await expect(track).toHaveAttribute('aria-valuemax', '1');
  // Игрок дошёл до второй локации, перевод её догнал — полоса наполовину
  state = { ...state, done: 300, maps: { seen: 2, done: 1, total: 138 } };
  await expect(track).toHaveAttribute('aria-valuemax', '2');
  await expect(track).toHaveAttribute('aria-valuenow', '1');
  await expect(track.locator('span')).toHaveAttribute('style', /width: 50%/);
  // Игрок дошёл до новых локаций, перевод их догнал — сколько потрачено
  state = { ...state, state: 'done', done: 980, total: 980, maps: { seen: 5, done: 3, total: 138 }, spent: { deepl: 9400 } };
  await expect(bar.locator('.tl-state').first()).toHaveText(/^По ходу игры: переведено локаций 3 из 5, где вы были \(в\sигре\sих\s138\), потрачено 9\D400 знаков DeepL$/);
  // «Проверка перевода» предупреждает: локации, где игрок не был, — в оригинале, и это не ошибка
  const win = await settings(page, 'Проверка перевода');
  await expect(win).toContainText('Локации, где вы ещё не были, — в оригинале, это не ошибка.');
  // «Перевести всю игру» — и в окне, рядом с прочими действиями
  await win.locator('.settings-tab', { hasText: 'Язык и ход' }).click();
  await expect(win.locator('.tl-actions button', { hasText: 'Перевести всю игру' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.tl-window')).toHaveCount(0);
  // Сначала цена всего, что осталось; второго ответа в этом вопросе нет; «Отмена» ничего не шлёт
  estimate = { ...estimate, todo: 3600, chars: 70200 };
  const whole = bar.locator('button', { hasText: 'Перевести всю игру' });
  await whole.click();
  await expect(box.locator('.confirm-title')).toHaveText('Перевести всю игру?');
  await expect(box).toContainText(/В DeepL уйдёт 3\D600 строк — около 70\D200 знаков/);
  await expect(box).not.toContainText('останется в оригинале');
  await expect(box).not.toContainText('может подождать');
  await expect(box.locator('.confirm-other')).toHaveCount(0);
  await expect(box.locator('.confirm-ok')).toHaveText(/^Перевести около 70\D200 знаков$/);
  await page.locator('.confirm-cancel').click();
  await expect(box).toHaveCount(0);
  expect(posted.map((p) => p[0])).toEqual(['translation']);
  await whole.click();
  await page.locator('.confirm-ok').click();
  // Вся игра — снова строками; кнопка больше не нужна
  await expect(bar.locator('.tl-state').first()).toHaveText('Переводится: 1200 из 4903 строк, DeepL');
  await expect(whole).toHaveCount(0);
  expect(posted).toEqual([['translation', { lang: 'ru', mode: 'play' }], ['mode', { mode: 'all' }]]);
});

test('перевод по ходу игры: на паузе — тоже локациями; лимит кончился — выбор всё равно с ценой; «Всю игру сразу»', async ({ page }) => {
  let state = { lang: 'ru', mode: 'play', state: 'paused', done: 300, total: 700, failed: 0, engine: '', error: '', engines: ['deepl'], spent: {}, mixed: [], maps: { seen: 4, done: 2, total: 59 } };
  // Меню и начало уже переведены (play.base 0), лимит DeepL кончился (engine пуст)
  const estimate = { total: 4903, todo: 4000, messages: 300, chars: 77600, engine: '', left: null, after: 'wait', play: { base: 0, baseLines: 0, perMap: 327, maps: 59, late: 0, outside: 0 } };
  const posted = [];
  await page.route(/\/api\/games\/Starfall_Inn\/translation\/estimate\?lang=ru$/, (route) => route.fulfill({ json: estimate }));
  await page.route(/\/api\/games\/Starfall_Inn\/translation(\/[\w-]+)?$/, async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const body = req.postDataJSON();
      posted.push(body);
      // Выключили — режим и пройденные локации сервер помнит
      state = body.lang ? { ...state, lang: body.lang, mode: body.mode || state.mode, state: 'queued', maps: body.mode === 'all' ? null : state.maps } : { ...state, lang: '', state: '' };
    }
    return route.fulfill({ json: state });
  });
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const bar = page.locator('.modal-content .tl-bar');
  const select = bar.locator('.tl-select .picker-btn');
  const choose = async (name) => { await select.click(); await page.locator('.picker-opt', { hasText: name }).click(); };
  const box = page.locator('.confirm-box');
  await expect(bar.locator('.tl-state').first()).toHaveText('На паузе. По ходу игры: переведено локаций 2 из 4, где вы были (в игре их 59)');
  await expect(bar.locator('button', { hasText: 'Перевести всю игру' })).toBeVisible();
  // Выключить — без вопроса; выключен — и «Перевести всю игру» нет
  await choose('Выкл');
  await expect(select).toHaveText('Выкл');
  await expect(bar.locator('button', { hasText: 'Перевести всю игру' })).toHaveCount(0);
  // Лимит кончился — выбор всё равно с ценами, и сказано, что начнётся само
  await choose('Русский');
  await expect(box).toContainText(/По ходу игры — меню и начало игры уже переведены\. Дальше в DeepL уйдёт около 327 знаков на каждую новую локацию/);
  await expect(box).toContainText(/Вся игра сразу — около 77\D600 знаков\./);
  // Что начнётся само — на виду, а не в подробностях; начало уже переведено — так и на кнопке
  await expect(box.locator('.confirm-text')).toContainText('Бесплатный лимит служб сейчас исчерпан — перевод начнётся сам');
  await expect(box.locator('.confirm-ok')).toHaveText('По ходу игры начало уже переведено, локация — около 327');
  await expect(box.locator('.confirm-other')).toHaveText(/^Всю игру сразу около 77\D600 знаков$/);
  await expect(box).not.toContainText('осталось около');
  // По ходу игры всё переводится при входе на карту — строк о том, что переводится перед репликой или останется в оригинале, нет
  await expect(box).not.toContainText('останется в оригинале');
  await expect(box).not.toContainText('может подождать');
  await page.locator('.confirm-other').click();
  await expect(bar.locator('.tl-state').first()).toHaveText('Ждёт очереди на перевод');
  await expect(bar.locator('button', { hasText: 'Перевести всю игру' })).toHaveCount(0);
  expect(posted).toEqual([{ lang: '' }, { lang: 'ru', mode: 'all' }]);
});

// Раздел «Текст на картинках» обещает найти подписи — без службы распознавания (OCR_URL пуст) кнопки в нём не было бы
test('перевод: «Текст на картинках» — только когда есть служба распознавания', async ({ page }) => {
  let configured = false;
  await page.route(/\/api\/games\/Starfall_Inn\/translation(\/\w+)?$/, (route) => route.fulfill({ json: { lang: 'ru', state: 'done', done: 480, total: 480, failed: 0, engine: '', error: '', engines: ['deepl'] } }));
  await page.route(/\/api\/games\/Starfall_Inn\/pictures(\?.*)?$/, (route) => route.fulfill({ json: {
    configured, available: configured, state: '', done: 0, total: 0, error: '', found: 0, on: 0, review: 0, pictures: 0,
    estimate: { ui: { count: 3, todo: 3, seconds: 30 }, scene: { count: 0, todo: 0, seconds: 0 } },
  } }));
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const win = await settings(page);
  await expect(win.locator('.settings-tab')).toHaveText(['Язык и ход', 'Слова игры', 'Проверка перевода', 'Строки', 'Проверка в игре', 'Файл перевода']);
  // Служба появилась — после закрытия окна карточка спрашивает снова, и раздел на месте
  configured = true;
  await page.keyboard.press('Escape');
  await expect(page.locator('.tl-window')).toHaveCount(0);
  const again = await settings(page);
  await expect(again.locator('.settings-tab')).toHaveText(['Язык и ход', 'Слова игры', 'Проверка перевода', 'Строки', 'Текст на картинках', 'Проверка в игре', 'Файл перевода']);
});

// Выбор языка сам запускает разбор картинок меню: предложение в вопросе о цене, флаг в запросе, ход — строкой в карточке
test('перевод: картинки меню разбираются вместе с переводом — в вопросе, в запросе и в строке хода', async ({ page }) => {
  const sent = [];
  let tl = { lang: '', state: '', done: 0, total: 0, failed: 0, engine: '', error: '', engines: ['deepl'] };
  let pics = { configured: true, available: true, state: '', done: 0, total: 0, error: '', found: 0, on: 0, review: 0, pictures: 0,
    estimate: { ui: { count: 87, todo: 87, seconds: 180 }, scene: { count: 400, todo: 400, seconds: 900 } } };
  await page.route(/\/api\/games\/Starfall_Inn\/translation\/estimate\?lang=en$/, (route) => route.fulfill({ json: { total: 480, todo: 360, chars: 9000, engine: 'deepl', left: 400000 } }));
  await page.route(/\/api\/games\/Starfall_Inn\/translation(\/\w+)?$/, (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      sent.push(req.postDataJSON());
      tl = { ...tl, ...req.postDataJSON(), state: 'running', done: 10, total: 480, engine: 'deepl' };
      pics = { ...pics, state: 'running', done: 12, total: 87 };
    }
    return route.fulfill({ json: tl });
  });
  await page.route(/\/api\/games\/Starfall_Inn\/pictures(\?.*)?$/, (route) => route.fulfill({ json: pics }));
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Перевод');
  const bar = page.locator('.modal-content .tl-bar');
  await bar.locator('.tl-select .picker-btn').click();
  await page.locator('.picker-opt', { hasText: 'English' }).click();
  const ask = page.locator('.confirm-box');
  await expect(ask).toContainText('Заодно найду текст на картинках меню: 87 шт., около 3 мин');
  await ask.locator('.confirm-ok').click();
  await expect(bar.locator('.tl-row-status')).toContainText('Текст на картинках: проверено 12 из 87');
  expect(sent).toEqual([{ lang: 'en', pictures: true }]);
});
