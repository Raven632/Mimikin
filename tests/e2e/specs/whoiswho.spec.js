import { test, expect, openLibrary, openGame, openTab, expectBlurred } from '../fixtures.js';
import { mockScene } from '../scene.js';

// «Кто есть кто» (api/src/services/people.js, PeoplePanel, PeopleLinks): вкладка окна игры с людьми игры — полоса лиц (лицо из листа
// лиц, имя), под ней у выбранного имя, кто это, «3 сцены, найдено 1», сцены плитками, строки «с начала» с золотыми номерами реплик
// (место, событие, «Открыть сцену»), «Дальше по сюжету». «Без спойлеров»: кого не встретили — в полосе нет, только «Ещё не встретили:
// N», лист лиц для них не просим; мест, где не были, не видно. Правила замка, «Её страница», описания сами, «Соединить с…» —
// whoiswho-rules.spec.js.
// Места и «Связи» — своими разделами. Владельцу — «Описать людей» с ценой и правка текста. Нейросети и данных игры в демо нет —
// ответы сервера подставляем. Без листа лиц — картинка из игры (pic): спрайт карты крупными пикселями, при «Без спойлеров» — ранний
// вид u0; картинка не загрузилась — значок-бюст
const PIC_SPRITE = 'd'.repeat(20);
const PIC_LATE = 'b'.repeat(20);
const PIC_EARLY = 'c'.repeat(20);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const KEY = 'events/00001/Night scene';
const ref = (line, extra = {}) => ({ line, map: 2, ev: 1, place: 'Таверна', event: 'Бармен', ...extra });
const PEOPLE = [
  { id: 'a1', name: 'Герой', src: 'Hero', gender: 'm', role: '', manner: '', face: null, pic: { u: PIC_SPRITE, px: 1 }, scenes: 0, found: 0, met: true, party: true, profile: '',
    start: [], full: [], refs: [], edited: [] },
  { id: 'a2', name: 'Лира', src: 'リラ', gender: 'f', role: 'служанка таверны', manner: '', face: { f: 'Actor1', i: 5, c: 4, r: 2 }, scenes: 3, found: 1, met: true, party: false, profile: '',
    start: [{ t: 'Лира встречает героя в таверне.', r: [0] }], full: [{ t: 'Позже она уходит ночью в пещеру.', r: [1] }],
    refs: [ref(12), ref(1, { map: undefined, ev: undefined, ce: 7, place: 'Пещера', event: 'Ночь', scene: { key: KEY, n: 0 } })], edited: [],
    // Владельцу: игра зовёт её и «Lira» — склеены в одну
    also: [{ id: 's0a1b2c3d4e', src: 'Lira' }] },
  { id: 'sb1c2d3e4f5', name: 'Бармен', src: 'バーテン', gender: '', role: '', manner: '', face: null, pic: { u: PIC_LATE, u0: PIC_EARLY }, scenes: 1, found: 0, met: true, party: false, profile: 'Держит таверну.',
    start: [], full: [], refs: [], edited: [] },
  { id: 'a9', name: 'Королева тьмы', src: '闇の女王', gender: 'f', role: 'тайная правительница', manner: '', face: { f: 'Secret', i: 1, c: 4, r: 2 }, scenes: 2, found: 0, met: false, party: false, profile: '',
    start: [{ t: 'Она правит из тени.', r: [0] }], full: [], refs: [ref(3)], edited: [] },
];
const PLACES = [
  { id: 'm2', maps: [2], src: 'Tavern', name: 'Таверна', line: 'Шумная таверна у дороги.', scenes: 2, found: 1, people: ['a2', 'sb1c2d3e4f5', 'a9'], visited: true, rank: 1 },
  { id: 'm4', maps: [4], src: 'Cave', name: 'Пещера', line: '', scenes: 1, found: 0, people: ['a2'], visited: false, rank: 2 },
];
const LINKS = [
  { a: 'a2', b: 'sb1c2d3e4f5', scenes: 1, events: 4, w: 6, label: 'хозяин и служанка' },
  { a: 'a1', b: 'a2', scenes: 0, events: 3, w: 3, label: '' },
  { a: 'a2', b: 'a9', scenes: 2, events: 0, w: 4, label: 'враги' },
  { a: 'a1', b: 'sb1c2d3e4f5', scenes: 0, events: 1, w: 1, label: '' },
];

async function mockPeople(page, { people = PEOPLE, estimate = { todo: 4, places: 2, pairs: 1, usd: [0.012, 0.024], sec: 30, engine: 'llm' } } = {}) {
  const state = { posts: [], puts: [], faces: [], pics: [], running: false, priced: [] };
  // Все сцены человека (сервер куска «Кто есть кто: сервер») здесь не подставляем: окно берёт ленту из ответа списка
  await page.route(/\/api\/people\/Starfall_Inn\/[as][0-9a-f]+\/scenes(\?.*)?$/, (route) => route.fulfill({ status: 404, json: { error: 'Нет такого человека' } }));
  // Картинки людей: поздний вид Бармена не отдаём — окно показывает букву
  await page.route(/\/api\/people\/Starfall_Inn\/pic\/[0-9a-f]+$/, (route) => {
    const hash = route.request().url().split('/').pop();
    state.pics.push(hash);
    return hash === PIC_LATE ? route.fulfill({ status: 404, json: { error: 'Нет такой картинки' } }) : route.fulfill({ body: PNG, contentType: 'image/png' });
  });
  await page.route(/\/api\/people\/Starfall_Inn\/face\?/, (route) => {
    state.faces.push(new URL(route.request().url()).searchParams.get('f'));
    return route.fulfill({ body: PNG, contentType: 'image/png' });
  });
  await page.route(/\/api\/people\/Starfall_Inn\/[as][0-9a-f]+$/, (route) => {
    state.puts.push([route.request().url().split('/').pop(), route.request().postDataJSON()]);
    return route.fulfill({ json: {} });
  });
  await page.route(/\/api\/people\/Starfall_Inn(\?.*)?$/, (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      state.posts.push(req.postDataJSON());
      state.running = true;
      return route.fulfill({ json: { state: 'running', done: 0, total: 7 } });
    }
    const priced = new URL(req.url()).searchParams.get('price') === '1';
    state.priced.push(priced);
    return route.fulfill({ json: { people, places: PLACES, links: LINKS, state: state.running ? 'running' : 'idle', done: 0, total: state.running ? 7 : 0,
      engine: estimate ? 'llm' : null, made: null, stale: false, ...(priced && estimate ? { estimate } : {}) } });
  });
  return state;
}

test.describe('кто есть кто', () => {
  test('люди: лицо в полосе, у выбранного — кто это, сцены и найденное, номера реплик ведут к месту и сцене; «Без спойлеров» — нет в полосе и без листа лиц; места и связи; владельцу — цена, правка и «это разные люди»', async ({ page }) => {
    const state = await mockPeople(page);
    const { urls } = await mockScene(page, { albums: [KEY], scene: () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, { k: 'say', who: 'Лира', text: 'Ночь тиха.' }] }) });
    await openLibrary(page);
    await page.evaluate(() => localStorage.setItem('rpg_scenes_nospoil', '1'));
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Кто есть кто');
    const panel = page.locator('.whois');
    const faces = panel.locator('.wh-rail .wh-face');
    const face = (name) => faces.filter({ hasText: name });
    // «Без спойлеров»: королевы, которую ещё не встретили, нет — ни имени, ни текста, ни её листа лиц; «полностью» не раскрыть до конца
    await expect(faces).toHaveCount(3);
    await expect(panel).not.toContainText('Королева тьмы');
    await expect(panel).not.toContainText('Она правит из тени.');
    await expect(panel.locator('.whois-unmet')).toHaveText('Ещё не встретили: 1');
    // Строка раскрывает ряд силуэтов без имён
    await panel.getByRole('button', { name: 'Ещё не встретили: 1' }).click();
    await expect(panel.locator('.wh-ghosts .whois-face.veiled')).toHaveCount(1);
    await expect.poll(() => state.faces.length).toBeGreaterThan(0);
    expect(state.faces).not.toContain('Secret');
    // Группы по порядку: со сценами — Лира и Бармен, без — Герой; первым выбран Лира
    await expect(panel.locator('.wh-rail-group small')).toHaveText(['Со сценами2', 'Эпизодические1']);
    await expect(faces).toHaveText(['Лира', 'Бармен', 'Герой']);
    await expect(faces.first()).toHaveAttribute('aria-pressed', 'true');
    // Без листа лиц: Герой — спрайт карты крупными пикселями; Бармен — ранний вид (u0), поздний не просим
    await expect(face('Герой').locator('.whois-face.px img')).toHaveCSS('image-rendering', 'pixelated');
    await expect(face('Бармен').locator('.whois-face.pic img')).toHaveAttribute('src', `/api/people/Starfall_Inn/pic/${PIC_EARLY}`);
    await expect(face('Бармен').locator('.whois-face.pic img')).toHaveAttribute('alt', 'Бармен');
    expect(state.pics).not.toContain(PIC_LATE);
    // Места: где не были — не видно, только число
    await panel.getByRole('tab', { name: /Места/ }).click();
    await expect(panel.locator('.whois-place')).toHaveCount(1);
    await expect(panel.locator('.whois-place .whois-name')).toHaveText('Таверна');
    await expect(panel.locator('.whois-place-line')).toHaveText('Шумная таверна у дороги.');
    await expect(panel.locator('.whois-visited')).toHaveText('вы были здесь');
    await expect(panel.locator('.whois-place-who .whois-face')).toHaveCount(2);
    await expect(panel.locator('p.whois-unmet')).toHaveText('Ещё 1 место, где вы не были');
    // Связи: только между встреченными; в центре — у кого их больше; наведение — с кем и сколько
    await panel.getByRole('tab', { name: 'Связи' }).click();
    await expect(panel.locator('.whois-links line')).toHaveCount(3);
    await expect(panel.locator('.whois-node')).toHaveCount(3);
    await expect(panel.locator('.whois-node.center .whois-node-name')).toHaveText('Лира');
    await panel.locator('.whois-node', { hasText: 'Бармен' }).hover();
    await expect(panel.locator('.whois-links-note li:not(.self)').first()).toContainText('Лира');
    await expect(panel.locator('.whois-links-note li:not(.self)').first()).toContainText('1 общая сцена, 4 разговора');
    // Наведённый держится, пока мышь идёт к строкам под схемой (по дороге — над другими лицами): показанную строку можно нажать
    const toLira = panel.locator('.whois-links-note .whois-link-row', { hasText: 'Лира' });
    const box = await toLira.boundingBox();
    await page.mouse.move(box.x + 20, box.y + box.height / 2, { steps: 12 });
    await expect(panel.locator('.whois-links-note li.self')).toHaveText('Бармен');
    await toLira.click();
    await expect(panel.locator('.wh-pick .whois-name')).toHaveText('Лира');
    await expect(panel.getByRole('tab', { name: /Люди/ })).toHaveAttribute('aria-selected', 'true');
    // Лицо в «Местах» — кнопка к человеку
    await panel.getByRole('tab', { name: /Места/ }).click();
    await panel.getByRole('button', { name: 'К человеку: Бармен' }).click();
    await expect(panel.locator('.wh-pick .whois-name')).toHaveText('Бармен');
    await expect(panel.getByRole('tab', { name: /Люди/ })).toHaveAttribute('aria-selected', 'true');
    // Нажатие в «Связях» закрепляет: строки под схемой — переходы к людям, первая — он сам. Имя ведёт в «Люди» на этом человеке
    await panel.getByRole('tab', { name: 'Связи' }).click();
    await panel.locator('.whois-node', { hasText: 'Бармен' }).click();
    await page.mouse.move(0, 0);
    await expect(panel.locator('.whois-links-note li.self')).toHaveText('Бармен');
    await panel.locator('.whois-links-note .whois-link-row', { hasText: 'Лира' }).click();
    await expect(panel.locator('.wh-pick .whois-name')).toHaveText('Лира');
    await panel.getByRole('tab', { name: 'Связи' }).click();
    await page.locator('.tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' }).uncheck();
    await expect(panel.locator('.whois-node')).toHaveCount(4);
    expect(state.faces).toContain('Secret');
    // Поздний вид Бармена не загрузился — в узле бюст, и он в своей рамке, а не поверх подписи (правило слоя линий его не тянет)
    const ava = panel.locator('.whois-node', { hasText: 'Бармен' }).locator('.whois-face.avatar');
    await expect(ava.locator('svg')).toBeVisible();
    const [frame, art] = [await ava.boundingBox(), await ava.locator('svg').boundingBox()];
    expect(art.width < frame.width && art.y + art.height <= frame.y + frame.height + 0.5, JSON.stringify({ frame, art })).toBe(true);

    await panel.getByRole('tab', { name: /Люди/ }).click();
    await expect(faces).toHaveCount(4);
    const pick = panel.locator('.wh-pick');
    await expect(pick.locator('.whois-name')).toHaveText('Лира');
    await expect(pick.locator('.wh-role')).toHaveText('служанка таверны');
    // «Без спойлеров» выключен выше: «найдено» — только под замком
    await expect(pick.locator('.wh-side .wh-stat')).toHaveText(['3сцены']);
    // Лицо — окно листа 4×2: шестое лицо — второй ряд, второй столбец
    const lice = face('Лира').locator('.whois-face');
    await expect(lice).toHaveCSS('background-size', '400% 200%');
    await expect(lice).toHaveCSS('background-position', /^33\.33\d*% 100%$/);
    // Поздний вид Бармена не загрузился — значок-бюст вместо буквы, не завеса
    await expect(face('Бармен').locator('.whois-face.avatar svg rect').first()).toBeVisible();
    await expect(face('Бармен').locator('.whois-face.veiled')).toHaveCount(0);
    expect(state.pics).toContain(PIC_LATE);
    // У Бармена есть сцена — «Из игры» на его странице, а не во вкладке
    await face('Бармен').click();
    await expect(pick.locator('.whois-name')).toHaveText('Бармен');
    await expect(pick.locator('.whois-profile')).toHaveCount(0);
    await face('Лира').click();
    // Предложение «с начала» — кнопка целиком: номер реплики в конце; раскрывается откуда строка
    const sent = pick.locator('.whois-sent');
    await expect(sent.first()).toHaveText('Лира встречает героя в таверне.1');
    await expect(sent.first()).toHaveAttribute('aria-expanded', 'false');
    await sent.first().click();
    await expect(sent.first()).toHaveAttribute('aria-expanded', 'true');
    // Подпись — место и событие, без внутреннего номера реплики
    await expect(pick.locator('.whois-src')).toHaveText('Таверна, событие «Бармен»');
    await expect(pick.locator('.whois-src-play')).toHaveCount(0);
    // «Дальше по сюжету» — на её странице, в «О ней»; оттуда — «Смотреть с этой реплики»
    await expect(pick.getByRole('button', { name: 'Дальше по сюжету' })).toHaveCount(0);
    await pick.locator('.wh-more').click();
    const lira = page.getByRole('dialog', { name: 'Лира: страница' });
    await lira.getByRole('tab', { name: 'О ней' }).click();
    const later = lira.locator('.wh-about .whois-text').nth(1);
    await expect(later).toContainText('Позже она уходит ночью в пещеру.');
    await expect(later.locator('.whois-refs')).toHaveText('2');
    await later.locator('.whois-sent').click();
    await expect(later.locator('.whois-src')).toContainText('Пещера, событие «Ночь»');
    await later.locator('.whois-src-play').click();
    await expect(page.locator('.scene')).toBeVisible();
    await expect(page.locator('.scene-text')).toHaveText('Ночь тиха.');
    expect(urls[0].searchParams.get('key')).toBe(KEY);
    // Escape снимает по одному слою: плеер, потом страница
    await page.keyboard.press('Escape');
    await expect(page.locator('.scene')).toHaveCount(0);
    await expect(lira).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(lira).toHaveCount(0);
    await expect(page.locator('.modal-content .modal-tab.active')).toContainText('Кто есть кто');

    // Владелец: платная кнопка — не здесь, а в «Подсказках» (всё платное окна игры в одном месте): цена на кнопке (спросили, когда
    // открыли ту вкладку), вопрос с ценой, ответ — ход; ход виден и здесь
    await expect(panel.locator('.whois-tool')).toHaveCount(0);
    expect(state.priced).not.toContain(true);
    await openTab(page, 'Подсказки');
    const tools = page.locator('.ai-tools');
    const go = tools.locator('.whois-tool .meta-status-btn');
    await expect(go).toHaveText('Описать людей — около 1,2–2,4 ¢');
    expect(state.priced).toContain(true);
    await go.click();
    const ask = page.getByRole('alertdialog');
    await expect(ask.locator('.confirm-title')).toHaveText('Описать людей и места?');
    await expect(ask.locator('.confirm-ok .confirm-note')).toHaveText('1,2–2,4 ¢');
    await ask.locator('.confirm-ok').click();
    await expect(tools.locator('.whois-tool [role="status"]')).toHaveText('Описываю: 0 из 7');
    expect(state.posts).toEqual([{ lang: 'ru' }]);
    await openTab(page, 'Кто есть кто');
    await expect(panel.locator('> .whois-note[role="status"]')).toHaveText('Описываю: 0 из 7');
    // Правка: уходит только то, что поменяли
    await pick.locator('.whois-edit-btn').click();
    const form = pick.locator('.whois-edit');
    await form.getByLabel('Кто это').fill('хозяйка таверны');
    await form.getByRole('button', { name: 'Сохранить' }).click();
    await expect(form).toHaveCount(0);
    expect(state.puts).toEqual([['a2', { lang: 'ru', role: 'хозяйка таверны' }]]);
    // «Это разные люди»: переключатель второго написания выключен — уходит только он
    await pick.locator('.whois-edit-btn').click();
    const same = form.getByRole('switch', { name: '«Lira» — тот же человек' });
    await expect(same).toBeChecked();
    await same.click();
    await form.getByRole('button', { name: 'Сохранить' }).click();
    await expect(form).toHaveCount(0);
    expect(state.puts[1]).toEqual(['a2', { lang: 'ru', apart: { s0a1b2c3d4e: true } }]);
  });

  test('сцены выбранного одним рядом и «ещё N — её страница»; «Без спойлеров» — в ряду только найденные, ненайденные кадры не просим; «Её сцены» — галерея поверх страницы с человеком в ряду «Кто в сцене» (все его написания), переключение в галерее видно под ней; плитка — плеер; на телефоне — по две в ряд', async ({ page }, testInfo) => {
    // Десять сцен Лиры (S0…S9): в ряду галереи она — «Лира» (восемь) и «Lira» (S1 и S9, второе написание); найдена только S0
    const key = (i) => `events/0000${i}/S${i}`;
    const albums = Array.from({ length: 10 }, (_, i) => ({ key: key(i), album: { ev: `m3e${i}p0`, files: [`s${i}.png`], cover: `s${i}.png` } }));
    const rowsOf = (ids) => Object.fromEntries(ids.map(([i, who]) => [`${key(i)}\n0`, who]));
    const cast = { scenes: { names: [['Лира', 8], ['Lira', 2], ['Бармен', 2]],
      rows: rowsOf([[0, [0]], [1, [1]], [2, [0, 2]], [3, [0]], [4, [0]], [5, [0]], [6, [0]], [7, [0, 2]], [8, [0]], [9, [1]]]) } };
    const { urls } = await mockScene(page, { albums, cast, scene: () => ({ files: ['s1.png'], steps: [{ k: 'pic', i: 0 }, { k: 'say', who: 'Лира', text: 'Ты пришёл.' }] }) });
    await page.route(/\/api\/journal\/Starfall_Inn(?:\?seen=1)?$/, (route) => route.fulfill({ json: [{ id: 'j1', at: 1, kind: 'scene', label: 'S0', key: '3:0:10' }] }));
    const bare = { role: '', manner: '', face: null, met: true, party: false, profile: '', start: [], full: [], refs: [], edited: [] };
    const people = [
      { ...bare, id: 'a2', name: 'Лира', src: 'リラ', gender: 'f', scenes: 10, found: 1, cast: ['Лира', 'Lira'],
        strip: Array.from({ length: 8 }, (_, i) => ({ k: `${key(i)}\n0`, c: `s${i}.png`, f: i === 0 })) },
      { ...bare, id: 'sb1', name: 'Бармен', src: 'バーテン', gender: '', scenes: 2, found: 0, cast: ['Бармен'],
        strip: [2, 7].map((i) => ({ k: `${key(i)}\n0`, c: `s${i}.png`, f: false })) },
    ];
    await mockPeople(page, { people, estimate: null });
    const thumbs = [];
    page.on('request', (r) => { if (/\/api\/gallery\/Starfall_Inn\/thumb\?/.test(r.url())) thumbs.push(new URL(r.url()).searchParams.get('f')); });
    await openLibrary(page);
    await page.evaluate(() => localStorage.setItem('rpg_scenes_nospoil', '1'));
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Кто есть кто');
    const panel = page.locator('.whois');
    const pick = panel.locator('.wh-pick');
    const row = pick.locator('.wh-row');
    const tiles = row.locator('.wh-shot');
    const more = row.locator('.wh-more');
    // На компьютере ряд — четыре места. «Без спойлеров»: найденная — с кадром, ненайденных в ряду нет, остальное — «ещё 9»; кадры закрытых не просим
    expect(await row.evaluate((el) => getComputedStyle(el).getPropertyValue('--cols').trim())).toBe('4');
    await expect(tiles).toHaveCount(1);
    await expect(tiles.nth(0).locator('img')).toHaveAttribute('src', '/api/gallery/Starfall_Inn/thumb?f=s0.png');
    await expect(row.locator('.wh-shot.locked')).toHaveCount(0);
    await expect(more).toHaveText('ещё9её страница');
    await expect.poll(() => thumbs.includes('s0.png')).toBe(true);
    expect(thumbs.filter((f) => /^s[1-9]\.png$/.test(f))).toEqual([]);
    // «ещё 9» — её страница; «Её сцены» на ней — галерея «Сцены» поверх страницы с Лирой в ряду, без плеера. В ряду она под двумя
    // написаниями — одним чипом (обе подписи ведут к ней: cast людей окна, даже когда сервер не прислал who), он выбран: все десять сцен
    await more.click();
    const lira = page.getByRole('dialog', { name: 'Лира: страница' });
    await lira.getByRole('button', { name: 'Её сцены' }).click();
    const gallery = page.locator('.gallery');
    const picked = gallery.locator('.gallery-cast .chip.active');
    await expect(picked).toHaveText(['Лира10']);
    await expect(gallery.locator('.scene-tile')).toHaveCount(10);
    await expect(page.locator('.scene')).toHaveCount(0);
    await expect(lira).toHaveCount(1);
    // «Без спойлеров» выключили в галерее — страница и ряд под ней узнают сразу, без нового открытия окна
    await gallery.getByRole('switch', { name: 'Без спойлеров' }).uncheck();
    await gallery.locator('.gallery-close').click();
    await expect(gallery).toHaveCount(0);
    await expect(lira.locator('.wh-shot.locked')).toHaveCount(0);
    await lira.getByRole('button', { name: 'Закрыть' }).click();
    await expect(page.locator('.tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' })).not.toBeChecked();
    // Без «Без спойлеров» — четыре кадра ленты и «ещё 6». S1 — сцена второго написания: плеер — на ней, как нажатие её плитки
    await expect(tiles).toHaveCount(4);
    await expect(more).toHaveText('ещё6её страница');
    await expect(tiles.nth(1).locator('img')).toHaveAttribute('src', '/api/gallery/Starfall_Inn/thumb?f=s1.png');
    await page.screenshot({ path: testInfo.outputPath('whois-row-desktop.png'), clip: await pick.boundingBox() });
    await tiles.nth(1).click();
    await expect(page.locator('.scene')).toBeVisible();
    await expect(page.locator('.scene-text')).toHaveText('Ты пришёл.');
    expect(urls.at(-1).searchParams.get('key')).toBe(key(1));
    await page.keyboard.press('Escape');
    await expect(page.locator('.scene')).toHaveCount(0);
    await expect(picked).toHaveText(['Лира10']);
    await expect(gallery.locator('.scene-tile')).toHaveCount(10);
    // …и включили в галерее — ряд снова только из найденных
    await gallery.getByRole('switch', { name: 'Без спойлеров' }).check();
    await gallery.locator('.gallery-close').click();
    await expect(page.locator('.tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' })).toBeChecked();
    await expect(tiles).toHaveCount(1);
    // Телефон: две в ряд
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => row.evaluate((el) => getComputedStyle(el).getPropertyValue('--cols').trim())).toBe('2');
    await page.locator('.tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' }).uncheck();
    await expect(tiles).toHaveCount(2);
    await expect(more).toHaveText('ещё8её страница');
    await row.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('whois-row-phone.png'), clip: await pick.boundingBox() });
  });

  test('окно игры лёжа (844×390, 932×430; 667×375 — только вбок): лента вкладок стоит на одном месте на всех вкладках, и на «Кто есть кто», «Играть» на первом экране', async ({ page }) => {
    await mockPeople(page);
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await expect(page.locator('.modal-content .modal-tab', { hasText: 'Кто есть кто' })).toBeVisible();
    for (const [width, height] of [[844, 390], [932, 430], [667, 375]]) {
      await page.setViewportSize({ width, height });
      const names = await page.locator('.modal-content .modal-tab').allTextContents();
      expect(names.length).toBeGreaterThan(2);
      const spots = [];
      for (let i = 0; i < names.length; i++) {
        // Лента шире экрана листается вбок: вернуть к началу, иначе нажатая раньше последняя вкладка оставит первую за краем
        await page.locator('.modal-content .modal-tabs').evaluate((el) => { el.scrollLeft = 0; });
        // Нажатие в коде: Playwright у края ленты с затуханием считает вкладку вне экрана
        await page.locator('.modal-content .modal-tab').nth(i).evaluate((el) => el.click());
        await expect(page.locator('.modal-content .modal-tab').nth(i)).toHaveClass(/active/);
        await page.locator('.modal-content .modal-tabs').evaluate((el) => { el.scrollLeft = 0; });
        spots.push(await page.locator('.modal-content .modal-tabs').evaluate((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]; }));
      }
      // Вбок и вверх-вниз лента не прыгает: левая «Моя игра» то есть, то нет, а вкладки стоят
      // Уже 701 px окно — одна колонка с липкой лентой (её высота зависит от прокрутки): там проверяем только место вбок
      const seen = new Set(spots.map(([x, y]) => (width > 700 ? `${x},${y}` : `${x}`)));
      expect(seen.size, `${width}×${height}: ${JSON.stringify(spots)}`).toBe(1);
    }
    // «Обзор» — «Играть» на виду без прокрутки
    await page.setViewportSize({ width: 844, height: 390 });
    await page.locator('.modal-content .modal-tabs').evaluate((el) => { el.scrollLeft = 0; });
    await page.locator('.modal-content .modal-tab').first().evaluate((el) => el.click());
    const play = await page.locator('#modal-play-btn').boundingBox();
    expect(play.y + play.height).toBeLessThanOrEqual(390);
  });

  test('окно игры на 667×375: прокрутили вниз — «Подсказки» и «Кто есть кто» поднимают ленту наверх, содержимое вкладки видно', async ({ page }) => {
    await mockPeople(page);
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.setViewportSize({ width: 667, height: 375 });
    for (const name of ['Подсказки', 'Кто есть кто']) {
      await page.locator('.modal-content .modal-header').evaluate((el) => { el.scrollTop = el.scrollHeight; });
      await page.locator('.modal-content .modal-tab', { hasText: name }).evaluate((el) => el.click());
      await expect(page.locator('.modal-content .modal-tab.active')).toContainText(name);
      await expect.poll(() => page.locator('.modal-content .modal-tabs').evaluate((el) => Math.round(el.getBoundingClientRect().top))).toBeLessThan(120);
      const panel = await page.locator('#modal-tab-panel').boundingBox();
      expect(panel.y, name).toBeLessThan(375 - 60);
      expect(panel.y + panel.height, name).toBeGreaterThan(120);
    }
  });

  test('в ряду «Кто в сцене» одно имя: из «Кто есть кто» ряд всё равно виден, и «Все» возвращает сцены без этого человека', async ({ page }) => {
    // Три сцены, Кёко — в двух; у третьей никого. Одного имени ряд обычно не показывает — но тогда фильтр нечем снять
    const key = (i) => `events/0000${i}/S${i}`;
    const albums = [0, 1, 2].map((i) => ({ key: key(i), album: { files: [`s${i}.png`], cover: `s${i}.png` } }));
    const cast = { scenes: { names: [['Кёко', 2]], rows: { [`${key(0)}\n0`]: [0], [`${key(2)}\n0`]: [0] } } };
    await mockScene(page, { albums, cast, scene: () => ({ files: ['s0.png'], steps: [{ k: 'pic', i: 0 }] }) });
    const bare = { role: '', manner: '', face: null, met: true, party: false, profile: '', start: [], full: [], refs: [], edited: [] };
    await mockPeople(page, { people: [{ ...bare, id: 'a3', name: 'Кёко', src: '京子', gender: 'f', scenes: 2, found: 0, cast: ['Кёко'],
      strip: [0, 2].map((i) => ({ k: `${key(i)}\n0`, c: `s${i}.png`, f: false })) }], estimate: null });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Кто есть кто');
    // «Её страница» → «Её сцены»: галерея поверх страницы с Кёко в ряду, без плеера
    await page.locator('.whois .wh-pick .wh-more').click();
    await page.locator('.wh-page .wh-galbtn').click();
    await expect(page.locator('.wh-page')).toHaveCount(1);
    const gallery = page.locator('.gallery');
    const names = gallery.getByRole('group', { name: 'Кто в сцене' }).locator('.chip');
    const tiles = gallery.locator('.scene-tile');
    await expect(names).toHaveText(['Все3', 'Кёко2']);
    await expect(names.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(tiles).toHaveCount(2);
    // «Все» — три сцены, а ряд не пропадает из-под руки
    await names.first().click();
    await expect(tiles).toHaveCount(3);
    await expect(names).toHaveText(['Все3', 'Кёко2']);
    await expect(names.first()).toHaveAttribute('aria-pressed', 'true');
  });

  test('нет своей картинки — значок-бюст: цвет от исходного имени, у стражи свой шлем, непознанных закрывает завеса', async ({ page }, testInfo) => {
    const bare = { face: null, pic: null, scenes: 0, found: 0, party: false, profile: '', start: [], full: [], refs: [], edited: [], role: '', manner: '', gender: 'm' };
    const people = [
      { ...bare, id: 's1', name: 'Стражник', src: 'Guard', met: true },
      { ...bare, id: 's2', name: 'Анна', src: 'アンナ', gender: 'f', met: true },
      { ...bare, id: 's3', name: 'Безымянный', src: 'アンナ', gender: 'f', met: false },
    ];
    await mockPeople(page, { people });
    await openLibrary(page);
    await page.evaluate(() => localStorage.setItem('rpg_scenes_nospoil', '1'));
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Кто есть кто');
    const panel = page.locator('.whois');
    const faces = panel.locator('.wh-rail .wh-face');
    await expect(faces).toHaveCount(2);
    await expect(faces.nth(0).locator('.whois-face.avatar')).toHaveAttribute('data-role', 'guard');
    await expect(faces.nth(1).locator('.whois-face.avatar')).not.toHaveAttribute('data-role', /.+/);
    await expect(faces.nth(1).locator('.whois-face.avatar svg')).toHaveAttribute('shape-rendering', 'crispEdges');
    // Не встреченный (при «Без спойлеров») — завеса, а не значок: по значку видно цвет и пол
    await panel.locator('.wh-unmet-btn').click();
    await expect(panel.locator('.whois-unmet .whois-face.veiled')).toHaveCount(1);
    await expect(panel.locator('.whois-unmet .whois-face.avatar')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('whois-avatars.png'), clip: await panel.boundingBox() });
  });

  test('картинки людей ещё собираются — окно спрашивает снова, и картинка встаёт без нового открытия; собрались — больше не спрашивает', async ({ page }) => {
    const state = { ready: false, asked: 0 };
    const guard = { id: 's1', name: 'Стражник', src: 'Guard', gender: 'm', role: '', manner: '', face: null, scenes: 0, found: 0, met: true, party: false, profile: '',
      start: [], full: [], refs: [], edited: [] };
    await page.route(/\/api\/people\/Starfall_Inn\/pic\/[0-9a-f]+$/, (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
    await page.route(/\/api\/people\/Starfall_Inn(\?.*)?$/, (route) => {
      state.asked++;
      // Сервер собирает картинки фоном: пока не собрал — picsPending и человек без картинки
      const people = [state.ready ? { ...guard, pic: { u: PIC_SPRITE, px: 1 } } : guard];
      return route.fulfill({ json: { people, places: [], links: [], state: 'idle', done: 0, total: 0, engine: null, made: null, stale: false,
        ...(state.ready ? {} : { picsPending: true }) } });
    });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Кто есть кто');
    const row = page.locator('.wh-rail .wh-face').first();
    await expect(row.locator('.whois-face.avatar')).toBeVisible();
    state.ready = true;
    await expect(row.locator('.whois-face.px img')).toHaveAttribute('src', `/api/people/Starfall_Inn/pic/${PIC_SPRITE}`);
    const asked = state.asked;
    await page.waitForTimeout(3000);
    expect(state.asked).toBe(asked);
  });

  test('запрос не дошёл до сервера: «Описать людей» снова можно нажать и сказано почему; правка не застревает на «Сохранить»', async ({ page }) => {
    await mockPeople(page);
    // Раньше остальных: POST и PUT обрываем (сервер перезапускается), чтение идёт в подставные ответы выше
    await page.route(/\/api\/people\/Starfall_Inn(\/[as][0-9a-f]+)?(\?.*)?$/, (route) => (route.request().method() === 'GET' ? route.fallback() : route.abort()));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    // «Описать людей» — в «Подсказках», правка — во «Кто есть кто»
    await openTab(page, 'Подсказки');
    const tools = page.locator('.ai-tools');
    const go = tools.locator('.whois-tool .meta-status-btn');
    await expect(go).toContainText('Описать людей');
    await go.click();
    await page.getByRole('alertdialog').locator('.confirm-ok').click();
    await expect(tools.locator('.whois-note.warn')).toHaveText('Нет связи с сервером');
    await expect(go).toBeEnabled();
    await openTab(page, 'Кто есть кто');
    const panel = page.locator('.whois');
    const row = panel.locator('.wh-pick');
    await expect(row.locator('.whois-name')).toHaveText('Лира');
    await row.locator('.whois-edit-btn').click();
    const form = row.locator('.whois-edit');
    await form.getByLabel('Кто это').fill('хозяйка таверны');
    const save = form.getByRole('button', { name: 'Сохранить' });
    await save.click();
    await expect(save).toBeEnabled();
    await expect(form).toBeVisible();
  });

  test('«Смотреть с этой реплики» у предложения — с той реплики, на которую строка опирается; под замком ненайденная не открывается; H размывает плеер', async ({ page }) => {
    const people = PEOPLE.map((p) => (p.id === 'a2' ? { ...p,
      start: [{ t: 'Лира купается.', r: [0] }, { t: 'Лира прячется.', r: [1] }, { t: 'Лира поёт.', r: [2] }], full: [],
      refs: [ref(3, { scene: { key: KEY, n: 0, from: 2, f: true } }), ref(9, { scene: { key: 'events/00002/Hidden', n: 0, f: false } }),
        ref(7, { scene: { key: KEY, n: 0, from: 2, f: true, line: 'm2e1:7' } })] } : p));
    await mockPeople(page, { people, estimate: null });
    // Сервер нашёл реплику строки в сцене (line) — ответ at главнее счёта окна (from): тот не видит «……» и выборов
    const { urls } = await mockScene(page, { albums: [KEY, 'events/00002/Hidden'], scene: (url) => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 },
      { k: 'say', who: 'Лира', text: 'Первая.' }, { k: 'say', who: 'Лира', text: 'Вторая.' }, { k: 'say', who: 'Лира', text: 'Третья.' }],
      ...(url.searchParams.get('line') === 'm2e1:7' ? { at: 1 } : {}) }) });
    await openLibrary(page);
    await page.evaluate(() => localStorage.setItem('rpg_scenes_nospoil', '1'));
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Кто есть кто');
    const details = page.locator('.whois .wh-pick');
    // Номер 1: сцена найдена — открывается сразу на третьей реплике, а не с начала
    await details.locator('.whois-sent').first().click();
    await expect(details.locator('.whois-src')).toHaveText('Таверна, событие «Бармен»Смотреть с этой реплики');
    await details.locator('.whois-src-play').click();
    await expect(page.locator('.scene-text')).toHaveText('Третья.');
    expect(urls.at(-1).searchParams.get('key')).toBe(KEY);
    // H — плеер размыт, как в галерее
    await page.keyboard.press('h');
    await expect(page.locator('.wh-scene')).toHaveClass(/covers-hidden/);
    await expectBlurred(page.locator('.wh-scene .scene-pic').first());
    await page.keyboard.press('h');
    await expect(page.locator('.wh-scene')).not.toHaveClass(/covers-hidden/);
    await page.keyboard.press('Escape');
    await expect(page.locator('.scene')).toHaveCount(0);
    // Номер 2: сцена не найдена, «Без спойлеров» включён — кнопки нет (строки «с начала» замок не прячет, а сцена из них — спойлер)
    await details.locator('.whois-sent').nth(1).click();
    await expect(details.locator('.whois-src')).toHaveText('Таверна, событие «Бармен»');
    await expect(details.locator('.whois-src-play')).toHaveCount(0);
    // Без замка — есть
    await page.locator('.tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' }).uncheck();
    await expect(details.locator('.whois-src-play')).toHaveCount(1);
    // Номер 3: окно знает, где строка в игре, — сцена встаёт на реплику, что нашёл сервер (вторая), а не на счёт окна (третья)
    await details.locator('.whois-sent').nth(2).click();
    await details.locator('.whois-src-play').click();
    await expect(page.locator('.scene-text')).toHaveText('Вторая.');
    expect([urls.at(-1).searchParams.get('line'), urls.at(-1).searchParams.get('at')]).toEqual(['m2e1:7', '2']);
    await page.keyboard.press('Escape');
  });

  test('галерея: «Кто в сцене» — имена «Кто есть кто» на языке человека, написания одного человека — одним чипом; из вкладки выбран он', async ({ page }) => {
    const key = (i) => `events/0000${i}/S${i}`;
    const albums = [0, 1, 2, 3].map((i) => ({ key: key(i), album: { files: [`s${i}.png`], cover: `s${i}.png` } }));
    // Ряд игры: «リゼ» и «Lise» — одна героиня, «ベルナン» и «Bernan» — один; сервер отдал имена «Кто есть кто» (shown) и чьи это подписи (who)
    const cast = { scenes: { names: [['リゼ', 2], ['Lise', 2], ['Bernan', 1], ['ベルナン', 1]], rows: { [`${key(0)}\n0`]: [0], [`${key(1)}\n0`]: [0, 1], [`${key(2)}\n0`]: [1, 2], [`${key(3)}\n0`]: [3] },
      w: { [`${key(0)}\n0`]: ['リゼ'], [`${key(1)}\n0`]: ['リゼ', 'Lise'] } }, shown: { リゼ: 'Лиза', Lise: 'Лиза', Bernan: 'Бернан', ベルナン: 'Бернан' },
      who: { リゼ: 'a3', Lise: 'a3', Bernan: 'a7', ベルナン: 'a7' } };
    const asked = [];
    page.on('request', (r) => { if (/\/api\/gallery\/Starfall_Inn\/cast/.test(r.url())) asked.push(new URL(r.url()).searchParams.get('lang')); });
    await mockScene(page, { albums, cast, scene: () => ({ files: ['s0.png'], steps: [{ k: 'pic', i: 0 }] }) });
    const bare = { role: '', manner: '', face: null, met: true, party: false, profile: '', start: [], full: [], refs: [], edited: [] };
    await mockPeople(page, { people: [{ ...bare, id: 'a3', name: 'Лиза', src: 'リゼ', gender: 'f', scenes: 3, found: 0, cast: ['リゼ', 'Lise'],
      strip: [0, 1, 2].map((i) => ({ k: `${key(i)}\n0`, c: `s${i}.png`, f: true })) }], estimate: null });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Кто есть кто');
    await page.locator('.whois .wh-pick .wh-more').click();
    await page.locator('.wh-page .wh-galbtn').click();
    const gallery = page.locator('.gallery');
    const names = gallery.getByRole('group', { name: 'Кто в сцене' }).locator('.chip');
    await expect(names).toHaveText(['Все4', 'Лиза3', 'Бернан2']);
    expect(asked).toContain('ru');
    // Из её страницы выбрана она — один чип, все три её сцены
    await expect(names.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(gallery.locator('.scene-tile')).toHaveCount(3);
    // Под названием — те же имена: «リゼ, Lise» — одна «Лиза»
    // Говорящие — в подписи под плиткой (TileCap), а не на кадре
    await expect(gallery.locator('.scene-cell').nth(1)).toContainText('Лиза');
    await expect(gallery.locator('.scene-cell').nth(1)).not.toContainText('リゼ');
    // Нажатие на «Бернан» — обе его подписи
    await names.nth(2).click();
    await expect(gallery.locator('.scene-tile')).toHaveCount(2);
  });

  test('людей не нашлось — вкладки нет', async ({ page }) => {
    const state = await mockPeople(page, { people: [], estimate: null });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await expect(page.locator('.modal-content .modal-tab', { hasText: 'Обзор' })).toBeVisible();
    await expect.poll(() => state.priced.length).toBeGreaterThan(0);
    await expect(page.locator('.modal-content .modal-tab', { hasText: 'Кто есть кто' })).toHaveCount(0);
    expect(state.priced.every((x) => !x)).toBe(true);
  });

  test('без ключа нейросети — люди из игры, без кнопки и без цены', async ({ page }) => {
    const state = await mockPeople(page, { estimate: null });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Кто есть кто');
    await expect(page.locator('.wh-rail .wh-face')).toHaveCount(4);
    await openTab(page, 'Подсказки');
    await expect(page.locator('.whois-tool, .ai-tools')).toHaveCount(0);
    expect(state.priced.every((x) => !x)).toBe(true);
  });
});
