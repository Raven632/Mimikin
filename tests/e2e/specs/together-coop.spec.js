import { devices } from '@playwright/test';
import { test, expect, USER, openLibrary, openGame, morePeople, onStage } from '../fixtures.js';
import { installCoopEngine } from '../coopEngine.js';

// «Вдвоём» (api/public/together-host.js, раздел «Вдвоём»; TogetherPanel, TogetherView): хозяин — компьютер с игрой в рамке, гость — свой
// телефон (iPhone 13) в роли второго героя. Демо-игра — не RPG Maker, поэтому движок подставной (tests/e2e/coopEngine.js): те же
// имена и правила, что у MV, — Game_Follower, Game_Followers, Game_Player, события с кнопкой действия, сообщение, переход, бой.
// Старые три режима — together.spec.js
const FRAME = '.game-frame iframe';
const PANEL = '.tg-panel';

// Хозяин открывает «Играть вместе»; движок кладётся в страницу игры позже, чем открыта панель, как в жизни — игра догружается
async function hostOpen(page) {
  await page.route(/\/api\/saves\/history\/Ember_and_Frost(\?.*)?$/, (route) => route.fulfill({ json: { slots: [] } }));
  await page.route(/\/api\/marks\/Ember_and_Frost$/, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: [] }) : route.continue()));
  await openLibrary(page);
  await openGame(page, 'Ember & Frost');
  // «Играть вместе» — в «⋯» (в общей библиотеке — на странице «Вместе…»)
  await morePeople(page);
  await page.locator('.modal-content .act-together').click();
  await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
  await expect(page.locator(`${PANEL} .tg-code`)).toHaveAttribute('data-code', /^[A-HJ-NP-Z2-9]{6}$/, { timeout: 10_000 });
}
async function engine(page, opts) {
  const frame = await (await page.locator(FRAME).elementHandle()).contentFrame();
  await frame.evaluate(installCoopEngine, opts);
  await frame.locator('#tg-fake').click({ position: { x: 40, y: 40 } });
  return frame;
}
// Рамки видимых плашек и кнопок гостя пересекаться не должны: «Ваш ход» не закрывает название, кнопки и подсказку
async function overlaps(phone) {
  return phone.evaluate(() => {
    const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.opacity !== '0'; };
    const els = [...document.querySelectorAll('.tg-turn, .tg-rotate, .tg-bar-game, .tg-bar-host, .tg-bar-control, .tg-bar-btn, .tg-leave')].filter(vis);
    const box = (el) => el.getBoundingClientRect();
    const bad = [];
    for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
      const a = box(els[i]), b = box(els[j]);
      if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) bad.push(`${els[i].className} x ${els[j].className}`);
    }
    const t = document.querySelector('.tg-turn');
    const inside = !t || (box(t).left >= 0 && box(t).right <= innerWidth && box(t).top >= 0);
    return { bad, inside, n: els.length };
  });
}
const coopBtn = (page) => page.locator(`${PANEL} .tg-mode[data-mode="coop"]`);
// Как играем — шагом «Настройки комнаты»; кто второй герой — на первом экране
const settings = (page) => page.locator(`${PANEL} .tg-more`).click();
const main = (page) => page.locator(`${PANEL} .tg-back`).click();

async function guestJoin(page, browser, baseURL) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], baseURL, locale: 'ru-RU', reducedMotion: 'reduce' });
  expect((await ctx.request.post('/api/login', { data: USER })).ok()).toBeTruthy();
  const phone = await ctx.newPage();
  await onStage(phone, 'Ember_and_Frost');
  await phone.goto('/');
  // Та же игра, что в «Продолжить»: сцена говорит это сама, полосы нет
  const stage = phone.locator('.home-continue');
  await expect(stage.locator('.continue-title')).toHaveText('Ember & Frost');
  await expect(stage.locator('.continue-now')).toHaveText('Сейчас на компьютере', { timeout: 10_000 });
  await expect(phone.locator('.handoff-bar')).toHaveCount(0);
  await stage.getByRole('button', { name: /^Вместе/ }).click();
  await expect(phone.locator('.tg-bar-control')).toBeVisible({ timeout: 15_000 });
  return { phone, ctx };
}
// Нажать на экране гостя и подержать: игра идёт 60 кадров в секунду, шаг героя — 8 кадров
const hold = async (page, key, ms) => { await page.keyboard.down(key); await page.waitForTimeout(ms); await page.keyboard.up(key); };
// Клавиши хозяина — в игру: после щелчка по панели фокус ушёл из рамки, возвращаем его на холст игры
const hostHold = async (page, frame, key, ms) => { await frame.locator('#tg-fake').focus(); await hold(page, key, ms); };

test('вдвоём: кнопка неактивна, пока игра грузится и если в ней свой плагин движения; причина написана; «Вместе» остаётся', async ({ page }) => {
  test.setTimeout(90_000);
  await hostOpen(page);
  await settings(page);
  await expect(coopBtn(page)).toBeDisabled();
  await expect(page.locator(`${PANEL} [data-coop-wait]`)).toHaveText('Игра ещё загружается');
  await engine(page, { plugins: [{ name: 'SAN_AnalogMove', status: true }] });
  await expect(page.locator(`${PANEL} [data-coop-off="plugin"]`)).toContainText('плагин', { timeout: 10_000 });
  await expect(coopBtn(page)).toBeDisabled();
  await expect(page.locator(`${PANEL} .tg-mode.on`)).toHaveText('Вместе');
  await expect(page.locator(`${PANEL} [data-coop-wait]`)).toHaveCount(0);
});

test('вдвоём: второй герой гостя ходит сам, стены держат, A говорит с NPC, дверь и переход — только хозяин, B ставит рядом; в бою — свои ходы', async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  await hostOpen(page);
  const frame = await engine(page, {
    plugins: [{ name: 'YEP_BattleEngineCore', status: true }],
    walls: [[10, 6], [10, 7]],
    events: [{ id: 'npc', x: 8, y: 9 }, { id: 'door', x: 6, y: 3, cmds: [{ code: 201, parameters: [] }, { code: 0 }] }],
  });
  await settings(page);
  await expect(coopBtn(page)).toBeEnabled({ timeout: 15_000 });
  const { phone, ctx } = await guestJoin(page, browser, baseURL);
  try {
    // Включили «Вдвоём»: второй герой — этот гость, у него написано кто он
    await coopBtn(page).click();
    await expect(page.locator(`${PANEL} .tg-mode.on`)).toHaveText('Вдвоём');
    await main(page);
    await expect(page.locator(`${PANEL} .tg-holder`)).toContainText('Второй герой:');
    await expect(page.locator(`${PANEL} .tg-more b`)).toHaveText('Вдвоём');
    await expect(phone.locator('.tg-bar-control')).toHaveText('Вы — второй герой', { timeout: 10_000 });
    await expect.poll(() => frame.evaluate(() => window.__coP2().x !== window.__coHero().x || window.__coP2().y !== window.__coHero().y), { timeout: 5000 }).toBe(true);
    // 1. Стрелка гостя двигает второго героя, герой хозяина стоит
    const hero0 = await frame.evaluate(() => window.__coHero());
    const p2a = await frame.evaluate(() => window.__coP2());
    expect(await frame.evaluate(() => window.__coP2().through)).toBe(false);
    await hold(phone, 'ArrowRight', 400);
    await expect.poll(() => frame.evaluate(() => window.__coP2().x), { timeout: 5000 }).toBeGreaterThan(p2a.x);
    expect(await frame.evaluate(() => window.__coHero())).toEqual(hero0);
    // 2. Клавиши хозяина — только его герою, второй не двигается
    const p2b = await frame.evaluate(() => window.__coP2());
    await hostHold(page, frame, 'ArrowDown', 300);
    await expect.poll(() => frame.evaluate(() => window.__coHero().y), { timeout: 5000 }).toBeGreaterThan(hero0.y);
    expect(await frame.evaluate(() => window.__coP2())).toMatchObject({ x: p2b.x, y: p2b.y });
    // Остальные спутники идут за героем хозяина, а не за вторым
    await expect.poll(() => frame.evaluate(() => { const f = window.__coFollower(1), h = window.__coHero(); return Math.abs(f.x - h.x) + Math.abs(f.y - h.y); }), { timeout: 5000 }).toBeLessThanOrEqual(2);
    // 3. Стена держит: ставим второго перед стеной на (10,6) и идём вправо
    await frame.evaluate(() => { window.$gamePlayer.followers().follower(0).locate(8, 6); });
    await hold(phone, 'ArrowRight', 900);
    await phone.waitForTimeout(300);
    expect((await frame.evaluate(() => window.__coP2())).x).toBe(9);
    // 4. A перед NPC: разговор, NPC смотрит на второго
    await frame.evaluate(() => { const f = window.$gamePlayer.followers().follower(0); f.locate(8, 8); f.setDirection(2); });
    await hold(phone, 'Enter', 120);
    await expect.poll(() => frame.evaluate(() => window.__co.text), { timeout: 5000 }).toBe('Здравствуй!');
    expect(await frame.evaluate(() => window.__co.started)).toEqual(['npc']);
    expect(await frame.evaluate(() => window.__coFaced('npc'))).toBe('p2');
    // В сообщении герой гостя стоит, а «дальше» листает строку; два нажатия за 250 мс — одно
    const before = await frame.evaluate(() => window.__co.msgPress);
    // Хозяин жмёт и держит 120 мс (игра смотрит нажатие раз в кадр), гость нажимает сразу за ним
    await hostHold(page, frame, 'Enter', 120);
    await phone.keyboard.press('Enter');
    await expect.poll(() => frame.evaluate(() => window.__co.msgPress), { timeout: 3000 }).toBeGreaterThan(before);
    expect(await frame.evaluate(() => window.__co.msgPress)).toBe(before + 1);
    await phone.waitForTimeout(400);
    await hostHold(page, frame, 'Enter', 120);
    await expect.poll(() => frame.evaluate(() => window.__co.text), { timeout: 3000 }).toBe('');
    // 5. Дверь с переносом: A второго не срабатывает, а у хозяина — да
    await frame.evaluate(() => { const f = window.$gamePlayer.followers().follower(0); f.locate(6, 4); f.setDirection(8); });
    await hold(phone, 'Enter', 120);
    await phone.waitForTimeout(400);
    expect(await frame.evaluate(() => window.__co.transfers)).toBe(0);
    // 6. B: встать рядом с героем хозяина
    await frame.evaluate(() => window.$gamePlayer.followers().follower(0).locate(2, 2));
    await hold(phone, 'x', 150);
    await expect.poll(() => frame.evaluate(() => { const f = window.__coP2(), h = window.__coHero(); return Math.abs(f.x - h.x) + Math.abs(f.y - h.y); }), { timeout: 3000 }).toBe(1);
    // 7. Бой: у героя 1 ход хозяина, у героя 2 — гостя. Чужой ввод не пускают, у гостя «Ваш ход», у хозяина «Ход гостя»
    await frame.evaluate(() => window.__coStart('battle'));
    await hold(phone, 'Enter', 120);
    await phone.waitForTimeout(300);
    expect(await frame.evaluate(() => window.__co.battle)).toEqual([]);   // ход героя 1 — хозяина: ввод гостя не принят
    await expect(phone.locator('.tg-turn')).toHaveCount(0);
    await hostHold(page, frame, 'Enter', 120);
    await expect.poll(() => frame.evaluate(() => window.__co.battle), { timeout: 3000 }).toEqual([0]);
    await expect(phone.locator('.tg-turn')).toHaveText('Ваш ход', { timeout: 5000 });
    // «Ваш ход» не налезает на название, кнопки и подсказку: 320, 390 и 430 px, строка сверху на виду и спрятана
    for (const w of [320, 390, 430]) {
      await phone.setViewportSize({ width: w, height: 664 });
      for (const shown of [true, false]) {
        await phone.locator('.tg-view').dispatchEvent('pointermove', { pointerType: 'mouse' });
        if (!shown) await expect(phone.locator('.tg-view.bar')).toHaveCount(0, { timeout: 6000 });
        await phone.waitForTimeout(400);
        const r = await overlaps(phone);
        expect(r.bad, `${w} px, строка ${shown ? 'на виду' : 'спрятана'}`).toEqual([]);
        expect(r.inside).toBe(true);
        expect(r.n).toBeGreaterThan(shown ? 3 : 0);
      }
    }
    await phone.setViewportSize({ width: 390, height: 664 });
    await phone.locator('.tg-view').dispatchEvent('pointermove', { pointerType: 'mouse' });
    await phone.waitForTimeout(500);
    // Посмотреть глазами (экран телефона и компьютера в бою), не для проверки
    await phone.screenshot({ path: testInfo.outputPath('guest-battle.png') });
    await page.screenshot({ path: testInfo.outputPath('host-battle.png') });
    await expect(frame.locator('#_coop_turn')).toHaveText('Ход гостя');
    await hostHold(page, frame, 'Enter', 120);                                       // хозяин жмёт в ход гостя — не принято
    await phone.waitForTimeout(300);
    expect(await frame.evaluate(() => window.__co.battle)).toEqual([0]);
    await hold(phone, 'Enter', 120);
    await expect.poll(() => frame.evaluate(() => window.__co.battle), { timeout: 3000 }).toEqual([0, 1]);
    await expect(phone.locator('.tg-turn')).toHaveCount(0, { timeout: 5000 });
    await expect(frame.locator('#_coop_turn')).toHaveCount(0);
    // 8. В сейв ничего нашего не попадает; обратно в «Вместе» — второй встаёт к герою, хуки сняты
    expect(await frame.evaluate(() => window.__coSave())).not.toMatch(/coop|Вдвоём/i);
    await frame.evaluate(() => window.__coMap());
    await settings(page);
    await page.locator(`${PANEL} .tg-mode`).first().click();
    await expect(page.locator(`${PANEL} .tg-mode.on`)).toHaveText('Вместе');
    await expect(phone.locator('.tg-bar-control')).toHaveText('Вместе', { timeout: 10_000 });
    await expect.poll(() => frame.evaluate(() => window.__coP2().through), { timeout: 5000 }).toBe(true);
    // 9. В «Вместе» нажатия гостя снова идут герою хозяина
    const h1 = await frame.evaluate(() => window.__coHero());
    await hold(phone, 'ArrowRight', 400);
    await expect.poll(() => frame.evaluate(() => window.__coHero().x), { timeout: 5000 }).toBeGreaterThan(h1.x);
  } finally {
    await ctx.close();
  }
});

test('вдвоём: ошибка в игре — режим сам выключается, хозяину «Вместе» и строка, почему; гость снова жмёт как раньше', async ({ page, browser, baseURL }) => {
  test.setTimeout(150_000);
  await hostOpen(page);
  const frame = await engine(page, {});
  await settings(page);
  await expect(coopBtn(page)).toBeEnabled({ timeout: 15_000 });
  const { phone, ctx } = await guestJoin(page, browser, baseURL);
  try {
    await coopBtn(page).click();
    await expect(phone.locator('.tg-bar-control')).toHaveText('Вы — второй герой', { timeout: 10_000 });
    // Плагин сломал карту посреди игры
    await frame.evaluate(() => { window.$gameMap.screenTileX = () => { throw new Error('плагин сломал карту'); }; });
    await expect(page.locator(`${PANEL} .tg-mode.on`)).toHaveText('Вместе', { timeout: 10_000 });
    await expect(page.locator(`${PANEL} [data-coop-fell="error"]`)).toContainText('ошибка', { timeout: 5000 });
    // Почему режим сменился сам, видно и на первом экране: «Настройки» могли быть закрыты
    await main(page);
    await expect(page.locator(`${PANEL} [data-coop-fell="error"]`)).toBeVisible();
    await expect(phone.locator('.tg-bar-control')).toHaveText('Вместе', { timeout: 10_000 });
    expect(await frame.evaluate(() => window.__coP2().through)).toBe(true);
    // Игра живёт, гость жмёт — идёт герой хозяина
    await frame.evaluate(() => { window.$gameMap.screenTileX = () => 17; });
    const h0 = await frame.evaluate(() => window.__coHero());
    await hold(phone, 'ArrowDown', 400);
    await expect.poll(() => frame.evaluate(() => window.__coHero().y), { timeout: 5000 }).toBeGreaterThan(h0.y);
  } finally {
    await ctx.close();
  }
});

test('вдвоём за одним экраном: второй геймпад входит нажатием, ходит вторым героем, первый — хозяин; отключение отпускает', async ({ page }) => {
  test.setTimeout(120_000);
  await hostOpen(page);
  const frame = await engine(page, {});
  // Два подставных геймпада, как отдаёт браузер: список, где подключённые — по номерам
  await frame.evaluate(() => {
    const mk = (i) => ({ index: i, connected: true, buttons: Array.from({ length: 16 }, () => ({ pressed: false })), axes: [0, 0] });
    window.__pads = [mk(0), mk(1)];
    window.__padSeen = [];
    window.__listPads = [window.__pads[0]];
    navigator.getGamepads = () => window.__listPads;
    window.Input._updateGamepadState = (g) => window.__padSeen.push(g.index);
  });
  await settings(page);
  await expect(coopBtn(page)).toBeEnabled({ timeout: 15_000 });
  await coopBtn(page).click();
  await expect(page.locator(`${PANEL} .tg-mode.on`)).toHaveText('Вдвоём');
  await main(page);
  // Один геймпад — второго нет, написано что делать
  await expect(page.locator(`${PANEL} [data-pad="none"]`)).toContainText('Второй геймпад не найден');
  // Второй подключили: ждёт нажатия; в игре одноразовая записка
  await frame.evaluate(() => { window.__listPads = [window.__pads[0], window.__pads[1]]; });
  await expect(page.locator(`${PANEL} [data-pad="wait"]`)).toContainText('нажмите на нём любую кнопку');
  await expect(frame.locator('#_coop_pad')).toContainText('нажмите A');
  // Первый геймпад: крестовина вниз — героя хозяина двигает, второго нет
  const p20 = await frame.evaluate(() => window.__coP2());
  await frame.evaluate(() => { window.__pads[0].buttons[13].pressed = true; window.Input._currentState.down = true; });
  await page.waitForTimeout(300);
  await frame.evaluate(() => { window.__pads[0].buttons[13].pressed = false; window.Input._currentState.down = false; });
  expect(await frame.evaluate(() => window.__coP2())).toMatchObject({ x: p20.x, y: p20.y });
  // Второй: любая кнопка — вход, записка уходит; это нажатие героя не двигает
  await frame.evaluate(() => { window.__pads[1].buttons[15].pressed = true; });
  await expect(page.locator(`${PANEL} [data-pad="on"]`)).toContainText('Второй геймпад водит');
  await expect(frame.locator('#_coop_pad')).toHaveCount(0);
  await frame.evaluate(() => { window.__pads[1].buttons[15].pressed = false; });
  await page.waitForTimeout(200);
  expect(await frame.evaluate(() => window.__coP2().x)).toBe(p20.x);
  // Теперь вправо — идёт второй герой, хозяин стоит, движку геймпад 1 не виден
  const hero0 = await frame.evaluate(() => window.__coHero());
  await frame.evaluate(() => { window.__pads[1].buttons[15].pressed = true; });
  await expect.poll(() => frame.evaluate(() => window.__coP2().x), { timeout: 5000 }).toBeGreaterThan(p20.x);
  expect(await frame.evaluate(() => window.__coHero())).toEqual(hero0);
  expect(await frame.evaluate(() => { window.Input._updateGamepadState({ index: 1 }); window.Input._updateGamepadState({ index: 0 }); return window.__padSeen; })).toEqual([0]);
  // Отключили, пока кнопка зажата: герой останавливается
  await frame.evaluate(() => { window.__listPads = [window.__pads[0]]; });
  await expect(page.locator(`${PANEL} [data-pad="none"]`)).toBeVisible();
  const stop = await frame.evaluate(() => window.__coP2().x);
  await page.waitForTimeout(400);
  expect(await frame.evaluate(() => window.__coP2().x)).toBe(stop);
});

test('вдвоём: игра так и не ответила — через минуту вместо «загружается» написано, что недоступно', async ({ page }) => {
  test.setTimeout(120_000);
  await hostOpen(page);
  await settings(page);
  await expect(page.locator(`${PANEL} [data-coop-wait]`)).toHaveText('Игра ещё загружается');
  await page.waitForTimeout(30_000);
  await expect(page.locator(`${PANEL} [data-coop-wait]`)).toHaveCount(1);
  await expect(page.locator(`${PANEL} [data-coop-stuck]`)).toHaveText('«Вдвоём» недоступно в этой игре', { timeout: 40_000 });
  await expect(page.locator(`${PANEL} [data-coop-wait]`)).toHaveCount(0);
  await expect(coopBtn(page)).toBeDisabled();
});
