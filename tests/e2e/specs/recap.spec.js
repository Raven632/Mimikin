import { test, expect, openLibrary, openGame, menu, openSettingsTab } from '../fixtures.js';

// «Ранее в игре» (api/src/services/recap.js, RecapPlate): вернулись после перерыва — над загружающейся игрой плашка. Без ключа
// нейросети (как в демо) — последние записи «Пути» с кадрами; с пересказом — его текст с подписью. Ответы сервера подставляем:
// в демо-играх «Пути» нет
const FRAME = '.game-frame iframe';
const GAME = 'Starfall_Inn';
const ago = (d) => Date.now() - d * 86400e3;
const PATH = [
  { id: 'j1', at: ago(13), kind: 'map', label: 'Rooftop Kitchen', mapId: 2 },
  { id: 'j2', at: ago(13), kind: 'scene', label: 'Пирог для звездочёта', map: 'Rooftop Kitchen', key: '2:4:30', thumb: true },
  { id: 'j3', at: ago(12), kind: 'battle', label: 'Slime', map: 'Cellar' },
  { id: 'j4', at: ago(12), kind: 'choice', label: 'Пустить гостя?', answer: 'Да', map: 'Hall' },
  { id: 'j5', at: ago(12), kind: 'map', label: 'Observatory', mapId: 5 },
  { id: 'j6', at: ago(12), kind: 'shot', label: 'Звёзды', map: 'Observatory' },
  { id: 'j7', at: ago(12), kind: 'scene', label: 'Падающая звезда', map: 'Observatory', key: '5:1:12' },
  // Комната воспоминаний после «Открыть все сцены»: прогнала игра, не человек — в «В прошлый раз» её нет
  { id: 'j8', at: ago(12), kind: 'scene', label: 'Сцена из комнаты', map: 'Gallery Room', key: '9:1:5', cheat: true },
];
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function mockRecap(page, { quick, made = quick }) {
  const asked = [];
  await page.route(new RegExp(`/api/recap/${GAME}\\?`), (route) => {
    const make = new URL(route.request().url()).searchParams.get('make') === '1';
    asked.push(make ? 'make' : 'quick');
    return route.fulfill({ json: make ? made : quick });
  });
  await page.route(new RegExp(`/api/journal/${GAME}(?:\\?line=now)?$`), (route) => route.fulfill({ json: PATH }));
  await page.route(new RegExp(`/api/journal/${GAME}/j\\d/thumb$`), (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
  return asked;
}

test.describe('ранее в игре', () => {
  test('без пересказа: «В прошлый раз, 12 дней назад», пять последних записей «Пути» без боёв и сцен комнаты воспоминаний, место и уровень; «Продолжить» убирает плашку, игра под ней', async ({ page }) => {
    const asked = await mockRecap(page, { quick: { away: 12, text: null, engine: null } });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    // Окно игры, в которую играли, заранее просит пересказ (сделает его сервер, только если владелец включил)
    await expect.poll(() => asked.includes('make')).toBe(true);
    await page.locator('#modal-play-btn').click();
    const plate = page.locator('.game-recap');
    await expect(plate.locator('.game-recap-title')).toHaveText('В прошлый раз, 12 дней назад');
    const steps = plate.locator('.game-recap-step');
    await expect(steps).toHaveCount(5);
    await expect(steps.first()).toContainText('«Пирог для звездочёта»');
    await expect(steps.first().locator('img.game-recap-thumb')).toBeVisible();
    await expect(steps.nth(1)).toContainText('«Пустить гостя?» — Да');
    await expect(plate).not.toContainText('Slime');
    await expect(steps.last()).toContainText('«Падающая звезда»');
    await expect(plate).not.toContainText('Сцена из комнаты');
    await expect(plate.locator('.game-recap-where')).toHaveText('Rooftop Kitchen ур. 12');
    await expect(plate).not.toContainText('пересказ нейросетью');
    // Игра грузится под плашкой, но клавиш не получает
    await expect(page.locator(FRAME)).toHaveAttribute('inert', '');
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Starfall Inn', { timeout: 15_000 });
    await expect(plate.getByRole('button', { name: 'Играть' })).toBeFocused();
    await plate.getByRole('button', { name: 'Играть' }).click();
    await expect(plate).toHaveCount(0);
    await expect(page.locator(FRAME)).not.toHaveAttribute('inert', '');
    // Клавиши снова у игры без щелчка в неё: стрелка доходит до страницы игры
    await expect(page.locator(FRAME)).toBeFocused();
    const inGame = await (await page.locator(FRAME).elementHandle()).contentFrame();
    await inGame.evaluate(() => { window.__keys = []; document.addEventListener('keydown', (e) => window.__keys.push(e.key)); });
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => inGame.evaluate(() => window.__keys)).toEqual(['ArrowDown']);
    // Второй раз в этой вкладке — не встаёт
    await page.goBack();
    await expect(page.locator('.game-frame')).toHaveCount(0, { timeout: 10_000 });
    await page.locator('#modal-play-btn').click();
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Starfall Inn', { timeout: 15_000 });
    await expect(page.locator('.game-recap')).toHaveCount(0);
  });

  test('своя заметка и клавиши игры: под записями «Пути» — «Ваша заметка» и клавиши, что игра прислала в прошлый раз', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('rpg_game_keys', JSON.stringify({ Starfall_Inn: [{ k: 'R', c: 'журнал' }, { k: 'S', c: 'quick save' }, { k: 'TOO-LONG', c: 'x' }] })));
    await mockRecap(page, { quick: { away: 5, text: null, engine: null, note: 'Ключ от подвала — у кузнеца' } });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('#modal-play-btn').click();
    const plate = page.locator('.game-recap');
    await expect(plate.locator('.game-recap-note .game-recap-label')).toHaveText('Ваша заметка');
    await expect(plate.locator('.game-recap-note p')).toHaveText('Ключ от подвала — у кузнеца');
    await expect(plate.locator('.game-recap-keys .game-recap-label')).toHaveText('Клавиши этой игры');
    // Из сообщения игры — только короткие строки
    await expect(plate.locator('.game-recap-keys li')).toHaveText(['Rжурнал', 'Squick save']);
    await expect(plate.locator('.game-recap-keys kbd').first()).toHaveText('R');
  });

  test('заметка на следующий раз: ушли после 20 минут игры — поле со своей заметкой, «Сохранить» пишет её и закрывает игру; «Больше не спрашивать» с Escape — больше не встаёт; меньше 20 минут — выходим сразу', async ({ page }) => {
    await page.clock.install();
    const saved = [];
    await mockRecap(page, { quick: { away: 0, text: null, engine: null, note: 'Старая' } });
    await page.route(new RegExp(`/api/games/${GAME}/meta$`), (route) => {
      const body = route.request().postDataJSON() || {};
      if ('notes' in body) saved.push(body.notes);
      return route.fulfill({ json: { success: true } });
    });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    // Игра сама уходит («В библиотеку» в её меню): rpg-fixes шлёт rpg:leave, когда сейвы долетели
    const play = async (minutes) => {
      await page.locator('#modal-play-btn').click();
      await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Starfall Inn', { timeout: 15_000 });
      if (minutes) await page.clock.fastForward(`${minutes}:00`);
      const inGame = await (await page.locator(FRAME).elementHandle()).contentFrame();
      await inGame.evaluate(() => window.parent.postMessage({ type: 'rpg:leave' }, '*'));
    };
    await play(0);
    await expect(page.locator('.game-frame')).toHaveCount(0);
    await expect(page.locator('.exit-note')).toHaveCount(0);

    await play(21);
    const note = page.locator('.exit-note');
    await expect(note.locator('.game-recap-title')).toHaveText('Заметка на следующий раз');
    const area = note.locator('textarea');
    await expect(area).toHaveValue('Старая');
    await expect(area).toBeFocused();
    // Из игры вышли — её под полем уже нет: ни музыки, ни «Авто»
    await expect(page.locator(FRAME)).toHaveCount(0);
    await area.fill('Старая\nКлюч у кузнеца');
    await note.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.locator('.game-frame')).toHaveCount(0);
    expect(saved).toEqual(['Старая\nКлюч у кузнеца']);

    await play(25);
    await expect(note).toBeVisible();
    await note.getByText('Больше не спрашивать').click();
    await page.keyboard.press('Escape');
    await expect(page.locator('.game-frame')).toHaveCount(0);
    expect(saved).toHaveLength(1);
    await play(30);
    await expect(page.locator('.game-frame')).toHaveCount(0);
    await expect(note).toHaveCount(0);
    // Вернуть можно в «Настройках»: переключатель этого устройства
    await page.goBack();
    await menu(page, 'Настройки');
    const toggle = page.getByRole('switch', { name: /Заметка при выходе из игры/ });
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('rpg_exit_note_off'))).toBe('[]');
  });

  test('заметка на следующий раз: написанное не теряется — касание мимо поля его не закрывает, «Назад» и Escape сохраняют; у поля своя запись в истории — «Назад» не закрывает окно игры под рамкой', async ({ page }) => {
    await page.clock.install();
    const saved = [];
    await mockRecap(page, { quick: { away: 0, text: null, engine: null, note: '' } });
    await page.route(new RegExp(`/api/games/${GAME}/meta$`), (route) => {
      const body = route.request().postDataJSON() || {};
      if ('notes' in body) saved.push(body.notes);
      return route.fulfill({ json: { success: true } });
    });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    const note = page.locator('.exit-note');
    const area = note.locator('textarea');
    const start = async () => {
      await page.locator('#modal-play-btn').click();
      await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Starfall Inn', { timeout: 15_000 });
      await page.clock.fastForward('21:00');
    };
    const leaveInGame = async () => {
      const inGame = await (await page.locator(FRAME).elementHandle()).contentFrame();
      await inGame.evaluate(() => window.parent.postMessage({ type: 'rpg:leave' }, '*'));
      await expect(note).toBeVisible();
    };
    // Вышли «Назад» (игра отправила сейвы или не ответила за 6 с) — поле, игры под ним нет
    await start();
    await page.goBack();
    await page.clock.fastForward(7000);
    await expect(note).toBeVisible();
    await expect(page.locator(FRAME)).toHaveCount(0);
    // Написали и коснулись мимо поля (так на телефоне убирают клавиатуру) — поле на месте, ничего не отправлено
    await area.fill('Ключ у кузнеца');
    await page.mouse.click(8, 8);
    await expect(note).toBeVisible();
    await expect(area).toHaveValue('Ключ у кузнеца');
    expect(saved).toEqual([]);
    // Второе «Назад» — заметка сохранена, рамка закрыта, а окно игры под ней осталось
    await page.goBack();
    await expect(page.locator('.game-frame')).toHaveCount(0);
    expect(saved).toEqual(['Ключ у кузнеца']);
    await expect(page.locator('.modal-content')).toBeVisible();
    await expect(page.locator('#modal-title')).toHaveText('Starfall Inn');
    // Вышли кнопкой в игре, поле не трогали: «Назад» — без сохранения, окно игры на месте
    await start();
    await leaveInGame();
    await page.goBack();
    await expect(page.locator('.game-frame')).toHaveCount(0);
    await expect(page.locator('.modal-content')).toBeVisible();
    expect(saved).toHaveLength(1);
    // Escape с изменённым полем — сохраняет; кнопка закрытия рамки уносит и её запись истории
    await start();
    await leaveInGame();
    await area.fill('Ещё строка');
    await page.keyboard.press('Escape');
    await expect(page.locator('.game-frame')).toHaveCount(0);
    expect(saved).toEqual(['Ключ у кузнеца', 'Ещё строка']);
    await expect(page.locator('.modal-content')).toBeVisible();
    await expect.poll(() => page.evaluate(() => new URLSearchParams(location.search).get('play'))).toBeNull();
  });

  test('заметка на следующий раз: замок запер библиотеку посреди набора — после PIN написанное на месте, Escape под замком заметку не закрывает', async ({ page }) => {
    const PIN = '2468';
    expect((await page.request.post('/api/lock/pin', { data: { pin: PIN, current: PIN } })).ok()).toBeTruthy();
    try {
      await page.clock.install();
      // Замок включён, до запирания по бездействию далеко (60 минут): запираем сами, как это делает другая вкладка (storage)
      await page.context().addInitScript(() => {
        if (localStorage.getItem('e2e_note_lock')) return;
        localStorage.setItem('e2e_note_lock', '1');
        localStorage.setItem('rpg_lock_on', '1');
        localStorage.setItem('rpg_lock_idle', '60');
      });
      await mockRecap(page, { quick: { away: 0, text: null, engine: null, note: '' } });
      await page.route(new RegExp(`/api/games/${GAME}/meta$`), (route) => route.fulfill({ json: { success: true } }));
      await openLibrary(page);
      await openGame(page, 'Starfall Inn');
      await page.locator('#modal-play-btn').click();
      await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Starfall Inn', { timeout: 15_000 });
      await page.clock.fastForward('21:00');
      await page.goBack();
      await page.clock.fastForward(7000);
      const note = page.locator('.exit-note');
      await expect(note).toBeVisible();
      await note.locator('textarea').fill('Ключ у кузнеца');
      await page.evaluate(() => {
        localStorage.setItem('rpg_locked', '1');
        window.dispatchEvent(new StorageEvent('storage', { key: 'rpg_locked' }));
      });
      await expect(page.locator('.lock-screen')).toBeVisible();
      await expect(note).toBeHidden();
      await page.keyboard.press('Escape');
      await page.locator('.lock-pin').fill(PIN);
      await page.keyboard.press('Enter');
      await expect(page.locator('.lock-screen')).toHaveCount(0);
      await expect(note).toBeVisible();
      await expect(note.locator('textarea')).toHaveValue('Ключ у кузнеца');
    } finally {
      await page.request.delete('/api/lock/pin', { data: { current: PIN } });
    }
  });

  test('место на плашке — на языке интерфейса, как в окне игры и в «Продолжить»', async ({ page }) => {
    await page.route(/\/api\/games$/, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const res = await route.fetch();
      const list = await res.json();
      for (const g of list) if (g.id === GAME) g.progress = { ...g.progress, place: { ru: 'Кухня на крыше' } };
      return route.fulfill({ response: res, json: list });
    });
    await mockRecap(page, { quick: { away: 12, text: null, engine: null } });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('#modal-play-btn').click();
    await expect(page.locator('.game-recap .game-recap-where')).toHaveText('Кухня на крыше ур. 12');
  });

  test('кавычки у названий сцен и вопросов — на языке интерфейса', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('rpg_lang', 'de'));
    await mockRecap(page, { quick: { away: 12, text: null, engine: null } });
    await page.goto('/');
    await page.locator('.nav-tab').nth(1).click();
    await page.locator('.library > .game-card').filter({ hasText: 'Starfall Inn' }).first().locator('.card-title').click();
    await page.locator('#modal-play-btn').click();
    const steps = page.locator('.game-recap .game-recap-step');
    await expect(steps.first()).toContainText('„Пирог для звездочёта“');
    await expect(steps.nth(1)).toContainText('„Пустить гостя?“ — Да');
  });

  test('с пересказом: текст нейросети с подписью встаёт на место записей, когда готов; Enter убирает', async ({ page }) => {
    const text = 'Вы открыли таверну на крыше и испекли пирог для звездочёта.\nВ обсерватории вы впервые увидели падающую звезду.';
    await mockRecap(page, { quick: { away: 4, text: null, engine: null }, made: { away: 4, text, engine: 'llm' } });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('#modal-play-btn').click();
    const plate = page.locator('.game-recap');
    await expect(plate.locator('.game-recap-text')).toHaveText(text);
    await expect(plate.locator('.game-recap-sign')).toHaveText('пересказ нейросетью');
    await expect(plate.locator('.game-recap-title')).toHaveText('В прошлый раз, 4 дня назад');
    // Лента кадров — и под пересказом; последний шаг помечен «здесь остановились»
    await expect(plate.locator('.game-recap-step')).toHaveCount(5);
    await expect(plate.locator('.game-recap-step').last().locator('.game-recap-here')).toHaveText('здесь остановились');
    await page.keyboard.press('Enter');
    await expect(plate).toHaveCount(0);
    await expect(page.locator('.game-frame')).toBeVisible();
    await expect(page.locator(FRAME)).toBeFocused();
  });

  test('комната «Играть вместе» открыта вместе с игрой: на телефоне её шторка ждёт под плашкой и «Играть» не закрывает; на «Заметку на следующий раз» не ложится', async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize({ width: 390, height: 664 });
    await mockRecap(page, { quick: { away: 12, text: null, engine: null, note: '' } });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('#modal-play-btn').click();
    const plate = page.locator('.game-recap'), room = page.locator('.tg-panel');
    await expect(plate.locator('.game-recap-step')).toHaveCount(5);
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Starfall Inn', { timeout: 15_000 });
    const say = async (type) => (await (await page.locator(FRAME).elementHandle()).contentFrame()).evaluate((t) => window.parent.postMessage({ type: t }, '*'), type);
    await say('rpg:tg-open');
    await expect(room.locator('.tg-code')).toHaveCount(1, { timeout: 10_000 });
    await expect(room).toBeHidden();
    await plate.getByRole('button', { name: 'Играть' }).click();
    await expect(plate).toHaveCount(0);
    await expect(room).toBeVisible();
    // Играли долго и вышли при открытой комнате: на экране одна заметка, и её кнопки нажимаются
    await page.clock.fastForward('21:00');
    await say('rpg:leave');
    const note = page.locator('.exit-note');
    await expect(note.locator('textarea')).toBeFocused();
    await expect(room).toHaveCount(0);
    await note.getByRole('button', { name: 'Выйти без заметки' }).click();
    await expect(page.locator('.game-frame')).toHaveCount(0);
  });

  test('лента не ныряет: пока «Путь» не пришёл, тело плашки скрыто, потом сразу с пятью шагами; фон плашки сплошной', async ({ page }) => {
    const text = 'Вы открыли таверну на крыше.';
    await mockRecap(page, { quick: { away: 4, text: null, engine: null }, made: { away: 4, text, engine: 'llm' } });
    let release;
    const gate = new Promise((r) => { release = r; });
    await page.route(new RegExp(`/api/journal/${GAME}(?:\\?line=now)?$`), async (route) => { await gate; return route.fulfill({ json: PATH }); });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('#modal-play-btn').click();
    const plate = page.locator('.game-recap');
    await expect(plate.locator('.game-recap-box')).toBeHidden();
    expect(await plate.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(8, 7, 6)');
    release();
    await expect(plate.locator('.game-recap-box')).toBeVisible();
    await expect(plate.locator('.game-recap-step')).toHaveCount(5);
    await expect(plate.getByRole('button', { name: 'Играть' })).toBeFocused();
  });

  test('«С кем вы были»: лица встреченных в последний заход; касание — плашка уходит, а игра открывает карточку этого человека (rpg:whois-card)', async ({ page }) => {
    await mockRecap(page, { quick: { away: 12, text: null, engine: null } });
    const asked = [];
    // Сервер отдаёт только встреченных (people.recentOf): кого не встретили, здесь не бывает
    await page.route(new RegExp(`/api/people/${GAME}/recent(\\?.*)?$`), (route) => {
      asked.push(new URL(route.request().url()).searchParams.get('lang'));
      return route.fulfill({ json: { people: [{ id: 'a2', name: 'Лира', src: 'リラ', gender: 'f', face: null }, { id: 'sb1', name: 'Бармен', src: 'バーテン', gender: 'm', face: null }] } });
    });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('#modal-play-btn').click();
    const plate = page.locator('.game-recap');
    const people = plate.locator('.game-recap-people');
    await expect(people.locator('.game-recap-label')).toHaveText('С кем вы были');
    await expect(people.locator('.game-recap-face')).toHaveText(['Лира', 'Бармен']);
    expect(asked).toEqual(['ru']);
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Starfall Inn', { timeout: 15_000 });
    const inGame = await (await page.locator(FRAME).elementHandle()).contentFrame();
    await inGame.evaluate(() => { window.__got = []; window.addEventListener('message', (e) => { if (e.source === window.parent) window.__got.push(e.data); }); });
    await people.getByRole('button', { name: 'Лира: карточка в игре' }).click();
    await expect(plate).toHaveCount(0);
    await expect.poll(() => inGame.evaluate(() => window.__got.filter((m) => m.type === 'rpg:whois-card'))).toEqual([{ type: 'rpg:whois-card', id: 'a2' }]);
    await expect(page.locator(FRAME)).not.toHaveAttribute('inert', '');
  });

  test('перерыв меньше трёх дней: плашки нет', async ({ page }) => {
    await mockRecap(page, { quick: { away: 0, text: null, engine: null } });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('#modal-play-btn').click();
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Starfall Inn', { timeout: 15_000 });
    await expect(page.locator('.game-recap')).toHaveCount(0);
  });

  test('«Настройки → Нейросеть»: пересказ и «О чём игра» сами — по умолчанию выключены, видны только с ключом; переключатель сохраняется', async ({ page }) => {
    const posts = [];
    let keySet = false;
    await page.route(/\/api\/settings$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const real = await (await route.fetch()).json();
      return route.fulfill({ json: { ...real, llm: keySet ? { set: true, tail: 'cdef' } : { set: false } } });
    });
    await page.route(/\/api\/settings\/options$/, async (route) => {
      posts.push(route.request().postDataJSON());
      const body = await (await route.fetch()).json();
      return route.fulfill({ json: { ...body, llm: { set: true, tail: 'cdef' } } });
    });
    const open = async () => {
      await page.goto('/');
      await menu(page, 'Настройки');
      await openSettingsTab(page, 'Нейросеть');
    };
    await open();
    await expect(page.locator('[data-option="llm-auto"]')).toHaveCount(0);
    keySet = true;
    await open();
    const recap = page.getByRole('switch', { name: /Пересказ «Ранее в игре»/ });
    const about = page.getByRole('switch', { name: /«О чём игра» при открытии окна игры/ });
    await expect(recap).not.toBeChecked();
    await expect(about).not.toBeChecked();
    // Переключатель ждёт ответа сервера (как остальные в «Настройках»): нажатие, а не check()
    await recap.click();
    await expect(recap).toBeChecked();
    expect(posts).toEqual([{ name: 'recap_llm', value: true }]);
    // Обратно — как было: демо-сервер общий для всех тестов
    await recap.click();
    await expect(recap).not.toBeChecked();
    expect(posts.at(-1)).toEqual({ name: 'recap_llm', value: false });
  });
});
