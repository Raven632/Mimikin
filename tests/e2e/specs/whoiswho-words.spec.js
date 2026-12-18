import { test, expect, openLibrary, openGame, openTab } from '../fixtures.js';
import { mockScene } from '../scene.js';

// «Кто есть кто» переводит сам, в фоне, места и имена условий, оставшиеся на языке игры (сервер: services/peopleTl.js). Окно ничего не
// нажимает: пока в ответе списка wordsPending — спрашивает снова, words сменился — «Где встретить» и «Дальше с ней» спрашиваются заново, и
// строки встают на языке человека без нового открытия. Под замком перевод не открывает нового: имя условия или числа с человеком, которого
// ещё не встретили, или похожее на название сцены — как в игре (orig, spoil). Перевода в демо нет — ответы сервера подставляем
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const bare = { role: '', manner: '', face: null, pic: null, scenes: 0, found: 0, met: true, party: false, profile: '', start: [], full: [], refs: [], edited: [], gender: 'f', nameFrom: '' };
const key = (i) => `events/0000${i}/S${i}`;
// Сцены Ивены: S0 найдена, S1 — нет, у неё своё событие: «Дальше с ней»
const ROWS = [
  { k: `${key(0)}\n0`, n: 0, c: 's0.png', f: true, t: 'Утро', ev: 'm3e0p0' },
  { k: `${key(1)}\n0`, n: 0, c: 's1.png', f: false, t: 'Скрытая сцена', ev: 'm3e1p0' },
];
const ivena = (more = {}) => ({ ...bare, id: 'a1', name: 'Ивена', src: 'イヴェナ', lead: 1, group: 'main', scenes: 2, found: 1, cast: ['イヴェナ'],
  strip: ROWS.map((r) => ({ k: r.k, c: r.c, f: r.f })), ...more });
const TOM = { ...bare, id: 'a6', name: 'Том', src: 'トム', gender: 'm', group: 'minor', met: false };

// list(n) — ответ списка на n-й запрос; scenes(pid), unlock(ev) — ответы её страницы
async function mockPeople(page, { list, scenes, unlock }) {
  const state = { list: 0, scenes: [], unlock: [] };
  await page.route(/\/api\/people\/Starfall_Inn\/ready(\?.*)?$/, (route) => route.fulfill({ json: { ready: {} } }));
  await page.route(/\/api\/people\/Starfall_Inn\/[as][0-9a-z]+\/scenes(\?.*)?$/, (route) => {
    const pid = route.request().url().match(/Starfall_Inn\/([^/]+)\/scenes/)[1];
    state.scenes.push(pid);
    const body = scenes(pid);
    return body ? route.fulfill({ json: body }) : route.fulfill({ status: 404, json: { error: 'Нет такого человека' } });
  });
  await page.route(/\/api\/people\/Starfall_Inn(\?.*)?$/, (route) => {
    state.list++;
    return route.fulfill({ json: { places: [], links: [], started: true, state: 'idle', done: 0, total: 0, engine: null, made: null, stale: false, ...list(state.list) } });
  });
  await page.route(/\/api\/gallery\/Starfall_Inn\/unlock\?/, (route) => {
    const ev = new URL(route.request().url()).searchParams.get('ev');
    state.unlock.push(ev);
    return route.fulfill({ json: unlock(ev) || { sure: false } });
  });
  await page.route(/\/api\/gallery\/Starfall_Inn\/image\?/, (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
  return state;
}
const openWho = async (page, nospoil) => {
  await openLibrary(page);
  await page.evaluate((v) => localStorage.setItem('rpg_scenes_nospoil', v), nospoil);
  await openGame(page, 'Starfall Inn');
  await openTab(page, 'Кто есть кто');
  return page.locator('.whois');
};
// «Слова игры» в окне перевода. tl — состояние перевода игры (off — не включён); words — его слова (GET /translation/words), who — строки
// «Кто есть кто» (GET /api/people/:id/words). Правки и чтения пишутся в state
async function mockWords(page, { tl = null, words = [], who = [] }) {
  const state = { tlGet: 0, whoGet: 0, whoLangs: [], tlPut: [], whoPut: [], style: [], honorifics: 'keep', words, who };
  const off = { lang: '', state: '', done: 0, total: 0, failed: 0, engine: '', error: '', engines: ['deepl'] };
  await page.route(/\/api\/games\/Starfall_Inn\/translation(\/[\w-]+)?(\?.*)?$/, (route) => {
    const req = route.request();
    const tail = new URL(req.url()).pathname.split('/').pop();
    if (tail === 'words' && req.method() === 'GET') {
      state.tlGet++;
      return route.fulfill({ json: { lang: tl?.lang || '', style: { honorifics: state.honorifics, custom: true }, packs: [], kinds: {}, summary: {}, total: state.words.length, items: state.words } });
    }
    if (tail === 'words') {
      const b = req.postDataJSON();
      state.tlPut.push(b);
      state.words = state.words.map((x) => (x.src === b.src ? { ...x, text: b.text, from: b.scope } : x));
      return route.fulfill({ json: { changed: 3, swapped: 0, rest: 0, lines: [], shared: false } });
    }
    if (tail === 'style') { state.style.push(req.postDataJSON()); state.honorifics = req.postDataJSON().honorifics; return route.fulfill({ json: req.postDataJSON() }); }
    return route.fulfill({ json: tl || off });
  });
  await page.route(/\/api\/people\/Starfall_Inn\/words(\?.*)?$/, (route) => {
    const req = route.request();
    if (req.method() === 'GET') {
      state.whoGet++;
      state.whoLangs.push(new URL(req.url()).searchParams.get('lang'));
      return route.fulfill({ json: { items: state.who } });
    }
    const b = req.postDataJSON();
    state.whoPut.push(b);
    state.who = state.who.map((x) => (x.src !== b.src ? x : b.revert ? { ...x, text: '', from: '' } : { ...x, text: b.text, from: b.scope }));
    return route.fulfill({ json: { ok: true } });
  });
  return state;
}
const settings = async (page, tab) => {
  await page.locator('.modal-content .tl-settings-btn').click();
  const win = page.locator('.tl-window');
  await expect(win).toBeVisible();
  await win.locator('.settings-tab', { hasText: tab }).click();
  return win;
};
const openAura = async (page, panel) => {
  await panel.locator('.wh-pick .wh-more').click();
  const dialog = page.getByRole('dialog', { name: 'Ивена: страница' });
  await expect(dialog).toBeVisible();
  return dialog;
};

test.describe('кто есть кто: перевод мест и условий', () => {
  test('пока идёт перевод, окно спрашивает само: «Места», «Где встретить» и «Дальше с ней» встают на языке человека без нового открытия; перевод готов — опрос кончился', async ({ page }) => {
    const tl = { on: false };
    const place = () => (tl.on ? 'Постоялый двор' : '宿屋');
    const flag = () => (tl.on ? { name: 'Шун отравлен', orig: '④－シュンが毒を喰らい中', spoil: { who: ['a1'] } } : { name: '④－シュンが毒を喰らい中' });
    const state = await mockPeople(page, {
      list: () => ({ people: [ivena()], places: [{ id: 'm2', maps: [2], src: '宿屋', name: place(), line: 'Тихий двор у дороги.', scenes: 1, found: 1, people: ['a1'], visited: true, rank: 1 }],
        ...(tl.on ? { words: 1764000000000 } : { wordsPending: true, words: 0 }) }),
      scenes: (pid) => (pid === 'a1' ? { rows: ROWS, cg: ROWS.map((r) => ({ f: r.c, k: r.k })), total: 2, found: 1,
        where: [{ map: 2, name: place(), seen: true }], first: { map: 2, place: place(), event: 'Встреча', seen: true } } : null),
      unlock: (ev) => (ev === 'm3e1p0' ? { sure: true, at: { map: place(), seen: true }, need: [{ kind: 'sw', ...flag(), want: true, now: false, where: [] }] } : null),
    });
    const panel = await openWho(page, '0');
    await panel.getByRole('tab', { name: /Места/ }).click();
    await expect(panel.locator('.whois-place .whois-name')).toHaveText('宿屋');
    await panel.getByRole('tab', { name: /Люди/ }).click();
    const dialog = await openAura(page, panel);
    const next = dialog.locator('.wh-next');
    await expect(next).toContainText('宿屋: «④－シュンが毒を喰らい中» включено');
    await dialog.getByRole('tab', { name: 'Где встретить' }).click();
    const route = dialog.locator('.wh-route li');
    await expect(route).toHaveText(['宿屋, вы были здесьвпервые: Встреча']);
    expect(state.scenes.filter((x) => x === 'a1')).toHaveLength(1);
    expect(state.unlock).toEqual(['m3e1p0']);
    // Перевод лёг: следующий опрос списка приносит новую отметку words — страница спрашивает своё заново, ничего не нажимаем
    tl.on = true;
    await expect(route).toHaveText(['Постоялый двор, вы были здесьвпервые: Встреча'], { timeout: 15_000 });
    await expect(next).toContainText('Постоялый двор: «Шун отравлен» включено');
    await expect(next).not.toContainText('④');
    expect(state.scenes.filter((x) => x === 'a1')).toHaveLength(2);
    expect(state.unlock).toEqual(['m3e1p0', 'm3e1p0']);
    // wordsPending нет — окно больше не спрашивает
    const asked = state.list;
    await page.waitForTimeout(6000);
    expect(state.list).toBe(asked);
    await dialog.getByRole('button', { name: 'Закрыть' }).click();
    await panel.getByRole('tab', { name: /Места/ }).click();
    await expect(panel.locator('.whois-place .whois-name')).toHaveText('Постоялый двор');
  });

  test('под замком перевод не открывает нового: условие и число с невстреченным или похожие на сцену — как в игре в «Дальше с ней», «Как открыть» и «Числах персонажа»; без замка — переводом', async ({ page }) => {
    await page.route(/\/api\/games(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const res = await route.fetch();
      const games = await res.json();
      const g = games.find((x) => x.id === 'Starfall_Inn');
      g.progress = { ...(g.progress || {}), savedAt: Date.parse('2026-11-21T12:00:00Z'),
        stats: [{ id: 25, name: 'イヴェナの信頼度', value: 45, first: 38 }, { id: 26, name: 'イヴェナの好感度', value: 10, first: 3 }, { id: 27, name: 'トムへの想い', value: 4, first: 1 }] };
      return route.fulfill({ response: res, json: games });
    });
    // Числа: похоже на сцену; с ней самой (встречена); с Томом (не встречен)
    const stats = [
      { v: 25, name: 'イヴェナの信頼度', tr: { ru: 'Доверие Ивены' }, spoil: { scene: true } },
      { v: 26, name: 'イヴェナの好感度', tr: { ru: 'Симпатия Ивены' }, spoil: { who: ['a1'] } },
      { v: 27, name: 'トムへの想い', tr: { ru: 'Чувства к Тому' }, spoil: { who: ['a6'] } },
    ];
    await mockPeople(page, {
      list: () => ({ people: [ivena({ stats }), TOM], words: 1764000000000 }),
      scenes: (pid) => (pid === 'a1' ? { rows: ROWS, cg: ROWS.map((r) => ({ f: r.c, k: r.k })), total: 2, found: 1 } : null),
      unlock: (ev) => (ev === 'm3e1p0' ? { sure: true, at: { map: 'Баня', seen: true }, need: [
        { kind: 'sw', name: 'Том присоединился', orig: 'トムが仲間になった', spoil: { who: ['a6'] }, want: true, now: false, where: [] },
        { kind: 'var', name: 'Доверие Ивены', orig: 'イヴェナ信頼', spoil: { who: ['a1'] }, want: 5, now: 2, where: [] },
        { kind: 'sw', name: 'Сцена в кузнице', orig: '鍛冶場', spoil: { scene: true }, want: true, now: null, where: [] },
        { kind: 'item', name: 'Ключ от кузницы', want: 1, now: 0, where: [] },
      ] } : null),
    });
    const panel = await openWho(page, '1');
    let dialog = await openAura(page, panel);
    const next = dialog.locator('.wh-next');
    const hint = page.locator('.unlock-hint');
    await expect(next).toContainText('Баня: «トムが仲間になった» включено, пока нет');
    await next.click();
    await expect(hint.locator('.unlock-need li > span:first-child')).toHaveText(['«トムが仲間になった» включено', '«Доверие Ивены» от 5', '«鍛冶場» включено', 'Предмет «Ключ от кузницы»']);
    await page.keyboard.press('Escape');
    await expect(hint).toHaveCount(0);
    await dialog.getByRole('tab', { name: 'О ней' }).click();
    await expect(dialog.locator('.wh-num span')).toHaveText(['イヴェナの信頼度', 'Симпатия Ивены', 'トムへの想い']);
    await dialog.getByRole('button', { name: 'Закрыть' }).click();
    // Без замка — всё переводом
    await page.locator('.tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' }).uncheck();
    dialog = await openAura(page, panel);
    await expect(next).toContainText('Баня: «Том присоединился» включено, пока нет');
    await next.click();
    await expect(hint.locator('.unlock-need li > span:first-child')).toHaveText(['«Том присоединился» включено', '«Доверие Ивены» от 5', '«Сцена в кузнице» включено', 'Предмет «Ключ от кузницы»']);
    await page.keyboard.press('Escape');
    await dialog.getByRole('tab', { name: 'О ней' }).click();
    await expect(dialog.locator('.wh-num span')).toHaveText(['Доверие Ивены', 'Симпатия Ивены', 'Чувства к Тому']);
  });

  test('«Как открыть» в галерее окна игры — то же правило замка: кто встречен, галерея берёт из списка людей окна', async ({ page }) => {
    // Две сцены: m3e5p0 найдена («Путь»), m3e1p0 — нет, у неё ключ «Как открыть»
    await mockScene(page, { albums: [{ key: 'events/00001/Night scene', album: { ev: 'm3e5p0' } }, { key: 'events/00003/Other secret', album: { ev: 'm3e1p0' } }], scene: () => ({ files: [], steps: [] }) });
    await page.route(/\/api\/journal\/Starfall_Inn(?:\?seen=1)?$/, (route) => route.fulfill({ json: [{ id: 'j1', at: 1, kind: 'scene', label: 'x', key: '3:5:40' }] }));
    await mockPeople(page, {
      list: () => ({ people: [ivena(), TOM], words: 1764000000000 }),
      scenes: () => null,
      unlock: (ev) => (ev === 'm3e1p0' ? { sure: true, at: { map: 'Баня', seen: true }, need: [
        { kind: 'sw', name: 'Том присоединился', orig: 'トムが仲間になった', spoil: { who: ['a6'] }, want: true, now: false, where: [] },
        { kind: 'var', name: 'Доверие Ивены', orig: 'イヴェナ信頼', spoil: { who: ['a1'] }, want: 5, now: 2, where: [] },
      ] } : null),
    });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    // Список людей окна пришёл (вкладка есть) — галерея знает, кто встречен
    await expect(page.getByRole('tab', { name: 'Кто есть кто' })).toBeVisible();
    await page.locator('.act-gallery').click();
    await page.locator('.gallery-source').nth(1).click();
    const sw = page.getByRole('switch', { name: 'Без спойлеров' });
    await sw.check();
    const hint = page.getByRole('dialog', { name: 'Как открыть сцену' });
    await page.locator('.scene-cell .tile-key').click();
    await expect(hint.locator('.unlock-need li > span:first-child')).toHaveText(['«トムが仲間になった» включено', '«Доверие Ивены» от 5']);
    await page.keyboard.press('Escape');
    await expect(hint).toHaveCount(0);
    await sw.uncheck();
    await page.locator('.scene-cell .tile-key').click();
    await expect(hint.locator('.unlock-need li > span:first-child')).toHaveText(['«Том присоединился» включено', '«Доверие Ивены» от 5']);
  });

  test('правка в «Словах игры» доходит до открытой вкладки «Кто есть кто»: список перечитан, «Места» — с новым названием без нового открытия окна', async ({ page }) => {
    let place = '宿屋';
    let stamp = 1764000000000;
    const words = await mockWords(page, { who: [{ src: '宿屋', kind: 'place', text: '', from: '' }] });
    // Сервер: правка «Слов игры» меняет и название места в списке, и отметку words
    await page.route(/\/api\/people\/Starfall_Inn\/words(\?.*)?$/, async (route) => {
      if (route.request().method() === 'PUT') { place = route.request().postDataJSON().text || '宿屋'; stamp++; }
      return route.fallback();
    });
    const state = await mockPeople(page, {
      list: () => ({ people: [ivena()], places: [{ id: 'm2', maps: [2], src: '宿屋', name: place, line: 'Тихий двор у дороги.', scenes: 1, found: 1, people: ['a1'], visited: true, rank: 1 }], words: stamp }),
      scenes: (pid) => (pid === 'a1' ? { rows: ROWS, cg: ROWS.map((r) => ({ f: r.c, k: r.k })), total: 2, found: 1, where: [{ map: 2, name: place, seen: true }] } : null),
      unlock: () => null,
    });
    const panel = await openWho(page, '0');
    await panel.getByRole('tab', { name: /Места/ }).click();
    await expect(panel.locator('.whois-place .whois-name')).toHaveText('宿屋');
    // Перевод игры не включён — в «Словах игры» только «Кто есть кто»
    await openTab(page, 'Перевод');
    const win = await settings(page, 'Слова игры');
    const list = win.locator('.tl-words');
    await list.locator('.tl-wb-item', { hasText: '宿屋' }).click();
    const pane = list.locator('aside.tl-wb-pane');
    const asked = state.list;
    await pane.locator('.tl-wb-input').fill('Постоялый двор');
    await pane.locator('button', { hasText: 'Сохранить' }).click();
    await expect(pane.locator('.tl-wb-result')).toHaveText('Сохранено.');
    expect(words.whoPut).toEqual([{ lang: 'ru', src: '宿屋', scope: 'game', text: 'Постоялый двор' }]);
    // Окно игры перечитало список сразу, один раз
    await expect.poll(() => state.list).toBe(asked + 1);
    await page.keyboard.press('Escape');
    await expect(win).toHaveCount(0);
    await openTab(page, 'Кто есть кто');
    await panel.getByRole('tab', { name: /Места/ }).click();
    await expect(panel.locator('.whois-place .whois-name')).toHaveText('Постоялый двор');
    // Её страница тоже по новому ответу
    await panel.getByRole('tab', { name: /Люди/ }).click();
    const dialog = await openAura(page, panel);
    await dialog.getByRole('tab', { name: 'Где встретить' }).click();
    await expect(dialog.locator('.wh-route li')).toHaveText(['Постоялый двор, вы были здесь']);
    expect(state.list).toBe(asked + 1);
  });

  test('«Слова игры» рядом с включённым переводом: группа «Кто есть кто» на языке интерфейса с названием языка; одно слово в двух группах выбирается своей строкой, правка уходит в свой маршрут и перечитывает оба списка', async ({ page }) => {
    const word = (o) => ({ lines: 10, differ: 0, from: 'auto', kind: 'word', gender: '', prev: '', unchecked: false, ...o });
    const words = await mockWords(page, {
      tl: { lang: 'en', state: 'done', done: 300, total: 300, failed: 0, engine: '', error: '', engines: ['deepl'] },
      words: [word({ src: 'イヴェナ', text: 'Ivena', kind: 'name', gender: 'f' }), word({ src: '宿屋', text: 'Inn', kind: 'place' })],
      who: [{ src: '宿屋', kind: 'place', text: 'Постоялый двор', from: 'machine' }, { src: '④－シュンが毒を喰らい中', kind: 'flag', text: 'Шун отравлен', from: 'machine' }],
    });
    // Окну игры список людей нужен лишь для вкладки; ответ пустой
    await page.route(/\/api\/people\/Starfall_Inn(\?.*)?$/, (route) => route.fulfill({ json: { people: [], places: [], links: [], started: true, state: 'idle', done: 0, total: 0, engine: null, made: null, stale: false } }));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Перевод');
    const win = await settings(page, 'Слова игры');
    const list = win.locator('.tl-words');
    await expect(list.locator('.tl-wb-group-name')).toHaveText(['Имена', 'Места', 'Кто есть кто']);
    // Перевод игры — на английский, группа «Кто есть кто» — на языке интерфейса, и это сказано в её шапке
    await expect(list.locator('.tl-wb-group.who .tl-wb-pack-note')).toHaveText('Русский');
    expect(words.whoLangs).toEqual(['ru']);
    await expect(list.locator('.chip.active')).toContainText('Все4');
    const tlRow = list.locator('.tl-wb-group:not(.who) .tl-wb-item', { hasText: '宿屋' });
    const whoRow = list.locator('.tl-wb-group.who .tl-wb-item', { hasText: '宿屋' });
    const pane = list.locator('aside.tl-wb-pane');
    await whoRow.click();
    await expect(whoRow).toHaveAttribute('aria-current', 'true');
    await expect(tlRow).not.toHaveAttribute('aria-current', 'true');
    await expect(pane.locator('.tl-wb-kind')).toHaveText(['Место', 'переведено само']);
    await expect(pane.locator('.tl-wb-input')).toHaveValue('Постоялый двор');
    // Обращения перечитывают слова перевода, а выбранная строка «Кто есть кто» остаётся
    await pane.locator('.tl-wb-input').fill('Гостиница');
    const read = words.tlGet;
    await list.locator('.tl-wb-group-head .catalog-check input').click();
    await expect.poll(() => words.style).toEqual([{ honorifics: 'drop' }]);
    await expect.poll(() => words.tlGet).toBe(read + 1);
    await expect(whoRow).toHaveAttribute('aria-current', 'true');
    await expect(pane.locator('.tl-wb-kind')).toHaveText(['Место', 'переведено само']);
    await expect(pane.locator('.tl-wb-input')).toHaveValue('Гостиница');
    const before = { tl: words.tlGet, who: words.whoGet };
    await pane.locator('button', { hasText: 'Сохранить' }).click();
    await expect(pane.locator('.tl-wb-result')).toHaveText('Сохранено.');
    expect(words.whoPut).toEqual([{ lang: 'ru', src: '宿屋', scope: 'game', text: 'Гостиница' }]);
    expect(words.tlPut).toEqual([]);
    await expect.poll(() => [words.tlGet, words.whoGet]).toEqual([before.tl + 1, before.who + 1]);
    await expect(whoRow).toContainText('Гостиница');
    await expect(tlRow).toContainText('Inn');
    // То же слово в «Местах» перевода — своя строка: строки перевода, правка — в слова перевода
    await tlRow.click();
    await expect(tlRow).toHaveAttribute('aria-current', 'true');
    await expect(whoRow).not.toHaveAttribute('aria-current', 'true');
    await expect(pane.locator('.tl-wb-kind').first()).toHaveText('Место, строк: 10');
    await expect(pane.locator('.tl-wb-input')).toHaveValue('Inn');
    await pane.locator('.tl-wb-input').fill('Tavern');
    await pane.locator('button', { hasText: 'Сохранить' }).click();
    await expect.poll(() => words.tlPut).toEqual([{ src: '宿屋', scope: 'game', text: 'Tavern' }]);
    expect(words.whoPut).toHaveLength(1);
    await expect(tlRow).toContainText('Tavern');
    await expect(whoRow).toContainText('Гостиница');
  });
});
