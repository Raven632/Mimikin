import { test, expect, openLibrary, openGame, menu, openSettingsTab, morePeople } from '../fixtures.js';
import { mockGallery, openTrio } from '../galleryMock.js';
import { GAME, mockMail, pic, rec } from '../friendMailMock.js';

// Советы и картинки друзьям (api/src/routes/friendMail.js; frontend friendMail.js, FriendSend, FriendCard, FriendMailNotices): совет —
// настоящий, два браузера, владелец и Анна. Картинки отправителя (моменты, кадры галереи) в демо-библиотеке негде взять, поэтому ящик
// и «Отправить» подставляем (friendMailMock.js), а людей даёт настоящий сервер. Владелец для других — «#1» (имени для других у него нет)
const TITLE = 'Ember & Frost';
const ANNA = 'Анна';
const OWNER = '#1';
const LINE = 'Первая концовка — огонь';

async function person(page, browser, baseURL, name) {
  const made = await page.request.post('/api/users', { data: { name, shown: name, password: 'temp-pass-1' } });
  const ctx = await browser.newContext({ baseURL, locale: 'ru-RU', reducedMotion: 'reduce', viewport: { width: 1100, height: 800 } });
  if (made.ok()) {
    expect((await ctx.request.post('/api/login', { data: { username: name, password: 'temp-pass-1' } })).ok()).toBeTruthy();
    expect((await ctx.request.post('/api/account/password', { data: { current: 'temp-pass-1', next: 'ghost-pass-1' } })).ok()).toBeTruthy();
  } else {
    const id = await personId(page, name);
    if (id) expect((await page.request.post(`/api/users/${id}/state`, { data: { state: '' } })).ok()).toBeTruthy();
    expect((await ctx.request.post('/api/login', { data: { username: name, password: 'ghost-pass-1' } })).ok()).toBeTruthy();
  }
  return ctx;
}
const personId = async (page, name) => (await (await page.request.get('/api/users')).json()).find((p) => p.name === name)?.id;

// Анну после каждого теста убираем (people.spec проверяет «людей ещё нет»)
test.afterEach(async ({ page }) => {
  const id = await personId(page, ANNA).catch(() => null);
  if (id) await page.request.post(`/api/users/${id}/state`, { data: { state: 'removed' } }).catch(() => {});
});

// Совет, позвать и «Скрыть игру» — на странице «Вместе…» меню «⋯»
const openMore = async (page, item) => {
  await morePeople(page);
  await page.locator(`.modal-content ${item}`).click();
};
const dialog = (page, mode) => page.locator(`[data-friend-send="${mode}"]`);

test.describe('советы друзьям', () => {
  test('«Посоветовать» → Анна, пара слов → тост; у Анны вкладка «От друзей» с карточкой → «Спасибо» → карточка уходит; у владельца тост с ответом и статус в окне', async ({ page, browser, baseURL }) => {
    test.setTimeout(120_000);
    const anna = await person(page, browser, baseURL, ANNA);
    const apage = await anna.newPage();
    try {
      await apage.goto('/');
      await expect(apage.locator('.shelf-tab').first()).toBeVisible();
      await expect(apage.locator('.shelf-tab', { hasText: 'От друзей' })).toHaveCount(0);

      await openLibrary(page);
      await openGame(page, TITLE);
      await openMore(page, '.act-recommend');
      const d = dialog(page, 'recommend');
      await expect(d).toBeVisible();
      const row = d.locator('.fs-row', { hasText: ANNA });
      await expect(row).toBeVisible();
      await expect(d.locator('[data-fm="send"]')).toBeDisabled();
      await row.locator('.fs-pick').click();
      await expect(row.locator('.fs-pick')).toHaveAttribute('aria-pressed', 'true');
      await d.locator('[data-fm="line"]').fill(LINE);
      await d.locator('[data-fm="send"]').click();
      await expect(page.locator('.toast.show')).toContainText(`Совет ушёл: ${ANNA}`);
      await expect(d).toHaveCount(0);

      // Анна: вкладка стоит первой, число — непрочитанное, карточка называет «#1» и показывает слова
      const tab = apage.locator('.shelf-tab', { hasText: 'От друзей' });
      await expect(tab).toBeVisible({ timeout: 15_000 });
      await expect(tab.locator('.shelf-tab-count')).toHaveText('1');
      await expect(apage.locator('.shelf-tab').first()).toContainText('От друзей');
      const card = apage.locator('.friend-card');
      await expect(card).toHaveCount(1);
      await expect(card).toContainText(`${OWNER} советует`);
      await expect(card.locator('.fc-line')).toHaveText(LINE);
      await expect(card.locator('.btn3')).toHaveText(['Спасибо', 'Уже играл', 'Не моё']);
      await card.locator('[data-answer="thanks"]').click();
      await expect(apage.locator('.friend-card')).toHaveCount(0);
      await expect(apage.locator('.shelf-tab', { hasText: 'От друзей' })).toHaveCount(0);

      // Владелец: тост с ответом; в окне «Посоветовать» у Анны — её ответ, выбрать нельзя
      await expect(page.locator('.toast.show')).toContainText(`${ANNA} на ваш совет: «Спасибо»`, { timeout: 15_000 });
      await openMore(page, '.act-recommend');
      const again = dialog(page, 'recommend').locator('.fs-row', { hasText: ANNA });
      await expect(again.locator('[data-fm="status"]')).toHaveText('ответ: «Спасибо»');
      await expect(again.locator('.fs-pick')).toBeDisabled();
    } finally { await anna.close(); }
  });

  test('совет в окне игры: строка с тремя ответами; «Отозвать» у отправителя убирает совет', async ({ page, browser, baseURL }) => {
    test.setTimeout(120_000);
    const anna = await person(page, browser, baseURL, ANNA);
    const apage = await anna.newPage();
    const GAME2 = 'Starfall Inn';
    try {
      await apage.goto('/');
      await openLibrary(page);
      await openGame(page, GAME2);
      await openMore(page, '.act-recommend');
      const d = dialog(page, 'recommend');
      await d.locator('.fs-row', { hasText: ANNA }).locator('.fs-pick').click();
      await d.locator('[data-fm="send"]').click();
      await expect(page.locator('.toast.show')).toContainText(`Совет ушёл: ${ANNA}`);

      await apage.reload();
      await apage.locator('.nav-tab', { hasText: 'Библиотека' }).click();
      await openGame(apage, GAME2);
      const notice = apage.locator('.game-notice.friend');
      await expect(notice).toHaveCount(1);
      await expect(notice).toContainText(`${OWNER} советует эту игру`);
      await expect(notice.locator('.btn3')).toHaveText(['Спасибо', 'Уже играл', 'Не моё']);

      // Отправитель передумал
      await openMore(page, '.act-recommend');
      const row = dialog(page, 'recommend').locator('.fs-row', { hasText: ANNA });
      await expect(row.locator('[data-fm="status"]')).toHaveText('ждёт ответа');
      await row.locator('[data-fm="withdraw"]').click();
      await expect(row.locator('[data-fm="status"]')).toHaveCount(0);
      await expect(row.locator('.fs-pick')).toBeEnabled();
      await expect(apage.locator('.game-notice.friend')).toHaveCount(0, { timeout: 15_000 });
    } finally { await anna.close(); }
  });
});

test.describe('картинки друзей', () => {
  test('«Отправить» в просмотре галереи: окно с превью, пара слов, ссылка на кадр (не копия); «Отменить» в тосте убирает', async ({ page, browser, baseURL }) => {
    test.setTimeout(120_000);
    const anna = await person(page, browser, baseURL, ANNA);
    try {
      await mockGallery(page);
      const log = await mockMail(page, { recs: [], pics: [] });
      await openTrio(page);
      // Панель просмотра гаснет сама и тогда не ловит нажатий: мышь её возвращает
      await page.mouse.move(700, 600);
      // «Отправить другу» — строкой меню «Ещё» панели (владелец 12.12)
      await page.locator('.gallery-view .viewer-more-btn').click();
      await page.locator('[data-fm="send-frame"]').click();
      const d = dialog(page, 'picture');
      await expect(d).toBeVisible();
      await expect(d.locator('.fs-pic img')).toHaveAttribute('src', /thumb\?f=p1\.png/);
      await d.locator('.fs-row', { hasText: ANNA }).locator('.fs-pick').click();
      await d.locator('[data-fm="line"]').fill('Вот тут');
      await d.locator('[data-fm="send"]').click();
      await expect.poll(() => log.sent.length).toBe(1);
      expect(log.sent[0]).toMatchObject({ game: 'Starfall_Inn', kind: 'frame', ref: 'p1.png', caption: 'Вот тут' });
      expect(log.sent[0].to).toBe(await personId(page, ANNA));
      await expect(page.locator('.toast.show')).toContainText(`Отправлено: ${ANNA}`);
      await page.locator('.toast-action', { hasText: 'Отменить' }).click();
      await expect.poll(() => log.deleted).toEqual(['sent1']);
    } finally { await anna.close(); }
  });

  test('«Отправить» у момента: ссылка на момент, окно закрывается, просмотр остаётся', async ({ page, browser, baseURL }) => {
    test.setTimeout(120_000);
    const anna = await person(page, browser, baseURL, ANNA);
    try {
      const log = await mockMail(page, { recs: [], pics: [] });
      const now = Date.now();
      const marks = [
        { id: 'm1', kind: 'mark', why: '', label: 'Свежий хлеб', map: 'Hall', at: now - 5 * 60e3, thumb: true, full: false, save: true, playtime: 0 },
        { id: 'r1', kind: 'auto', why: 'scene', label: 'Разговор', map: 'Hall', at: now - 50 * 60e3, thumb: true, full: false, save: true, playtime: 0, run: 1 },
      ];
      await page.route(new RegExp(`/api/marks/${GAME}/[^/]+/(thumb|shot)`), (route) => route.fulfill({ status: 200, body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'), contentType: 'image/png' }));
      await page.route(new RegExp(`/api/marks/${GAME}$`), (route) => route.fulfill({ json: marks, headers: { 'X-Marks-Limit': '200' } }));
      await page.route(new RegExp(`/api/saves/history/${GAME}(\\?.*)?$`), (route) => route.fulfill({ json: { slots: [] } }));
      await openLibrary(page);
      await openGame(page, TITLE);
      await page.locator('.modal-tab', { hasText: 'Моменты' }).click();
      await page.locator('.shots-card').first().click();
      const view = page.locator('.shots-view');
      await expect(view.locator('.shots-view-cap b')).toHaveText('Свежий хлеб');
      await view.locator('[data-fm="send-moment"]').click();
      const d = dialog(page, 'picture');
      await expect(d.locator('.fs-pic img')).toHaveAttribute('src', new RegExp(`/api/marks/${GAME}/m1/thumb`));
      await d.locator('.fs-row', { hasText: ANNA }).locator('.fs-pick').click();
      await d.locator('[data-fm="send"]').click();
      await expect.poll(() => log.sent.length).toBe(1);
      expect(log.sent[0]).toMatchObject({ game: GAME, kind: 'mark', ref: 'm1', caption: '' });
      // Окно закрылось, просмотр момента остался
      await expect(d).toHaveCount(0);
      await expect(view).toBeVisible();
    } finally { await anna.close(); }
  });

  test('картинки в окне игры: строка «Посмотреть», кадр закрыт «Без спойлеров» до «Показать», скрытое «Не показывать» не просится, «Убрать» и «Убрать все»', async ({ page, browser, baseURL }) => {
    test.setTimeout(120_000);
    const anna = await person(page, browser, baseURL, ANNA);
    try {
      await page.addInitScript((game) => { try { localStorage.setItem(`rpg_scenes_nospoil_game:${game}`, '1'); } catch { /* без хранилища */ } }, GAME);
      const state = {
        recs: [],
        pics: [
          pic('pa1', { caption: 'Смотри' }),
          pic('pa2', { kind: 'frame', thumb: `/api/gallery/${GAME}/thumb?f=a.png`, full: `/api/gallery/${GAME}/image?f=a.png` }),
          pic('pa3', { hidden: true, thumb: undefined, full: undefined, caption: 'Скрыта' }),
        ],
      };
      const log = await mockMail(page, state);
      const asked = [];
      page.on('request', (r) => { if (/friendmail\/picture\/pa3\/(thumb|full)/.test(r.url())) asked.push(r.url()); });
      await openLibrary(page);
      await openGame(page, TITLE);
      const notice = page.locator('.game-notice.friend');
      await expect(notice).toHaveCount(1);
      await expect(notice).toContainText(`${ANNA} делится картинками: 3`);
      // Свёрнута, пока человек не нажал «Посмотреть»: ничего не помечено просмотренным
      await expect(page.locator('[data-fm="pics"]')).toHaveCount(0);
      expect(log.seen).toEqual([]);
      await notice.getByRole('button', { name: 'Посмотреть' }).click();
      const strip = page.locator('[data-fm="pics"]');
      await expect(strip.locator('.fm-item')).toHaveCount(3);
      await expect.poll(() => log.seen).toEqual([GAME]);
      // Кадр галереи закрыт «Без спойлеров» этой игры: размыт, без просмотра; «Показать» открывает
      const spoil = strip.locator('[data-fm="spoil"]');
      await expect(spoil).toHaveCount(1);
      expect(await spoil.locator('img').evaluate((el) => getComputedStyle(el).filter)).toContain('blur');
      await expect(spoil).toHaveAttribute('data-label', 'Показать');
      await spoil.click();
      await expect(strip.locator('[data-fm="spoil"]')).toHaveCount(0);
      // «Не показывать» в режиме «убирать»: плитка с причиной, подпись видна, картинку не просили
      const gone = strip.locator('.fm-item[data-pic="pa3"]');
      await expect(gone.locator('.fm-tile.gone')).toHaveText('Скрыто вашим «Не показывать»');
      await expect(gone.locator('.fm-cap')).toHaveText('Скрыта');
      expect(asked).toEqual([]);
      // Открытая плитка — крупно (PicViewer), листается только по открытым: две из трёх
      await strip.locator('.fm-item[data-pic="pa1"] [data-fm="tile"]').click();
      await expect(page.locator('.lightbox')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('.lightbox')).toHaveCount(0);
      // «Убрать» одну, потом «Убрать все»
      await strip.locator('.fm-item[data-pic="pa1"] [data-fm="remove"]').click();
      await expect.poll(() => log.deleted).toEqual(['pa1']);
      await expect(strip.locator('.fm-item')).toHaveCount(2);
      await strip.locator('[data-fm="remove-all"]').click();
      await expect.poll(() => log.deleted.sort()).toEqual(['pa1', 'pa2', 'pa3']);
      await expect(page.locator('.game-notice.friend')).toHaveCount(0);
    } finally { await anna.close(); }
  });

  test('на главной у игры с новой картинкой — карточка «От друзей» с «Посмотреть»: окно открывается сразу с лентой', async ({ page, browser, baseURL }) => {
    test.setTimeout(120_000);
    const anna = await person(page, browser, baseURL, ANNA);
    try {
      const state = { recs: [], pics: [pic('pb1'), pic('pb2')] };
      const log = await mockMail(page, state);
      await page.goto('/');
      const tab = page.locator('.shelf-tab', { hasText: 'От друзей' });
      await expect(tab).toBeVisible();
      await expect(tab.locator('.shelf-tab-count')).toHaveText('2');
      const card = page.locator('.friend-card');
      await expect(card).toContainText(`${ANNA} делится картинками: 2`);
      await expect(card.locator('.fc-answer')).toHaveCount(0);
      await card.locator('[data-fm="view"]').click();
      await expect(page.locator('#modal-title')).toHaveText(TITLE);
      await expect(page.locator('[data-fm="pics"] .fm-item')).toHaveCount(2);
      await expect.poll(() => log.seen).toEqual([GAME]);
      // Просмотрено — число на вкладке и карточка уходят
      await page.keyboard.press('Escape');
      await expect(page.locator('.shelf-tab', { hasText: 'От друзей' })).toHaveCount(0);
    } finally { await anna.close(); }
  });
});

test.describe('«Для других»: записки и строки о советах', () => {
  test('число записок и «Стереть все»; строки «что о вас видно» про записки, советы и картинки', async ({ page, browser, baseURL }) => {
    test.setTimeout(120_000);
    let n = 3;
    await page.route(/\/api\/map-notes\/mine$/, (route) => {
      if (route.request().method() === 'DELETE') { const removed = n; n = 0; return route.fulfill({ json: { removed } }); }
      return route.fulfill({ json: { n } });
    });
    await openLibrary(page);
    await menu(page, 'Настройки');
    await expect(page.locator('.settings-content')).toBeVisible();
    if (await page.locator('.settings-row').count()) await page.locator('.settings-row', { hasText: 'Для других' }).click(); else await openSettingsTab(page, 'Для других');
    const notes = page.locator('[data-others="notes"]');
    await expect(notes.locator('[data-others="notes-count"]')).toHaveText('Записок на картах: 3');
    await expect(page.locator('[data-others="seen-notes"]')).toContainText('Записки на карте');
    await expect(page.locator('[data-others="seen-mail"]')).toContainText('Советы и картинки видит только тот');
    await notes.getByRole('button', { name: 'Стереть все' }).click();
    await page.locator('.confirm-ok').click();
    await expect(page.locator('[data-others="notes"]')).toHaveCount(0);
  });
});
