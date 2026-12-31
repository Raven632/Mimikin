import { test, expect, openLibrary } from '../fixtures.js';

// Телефон: под меню ⚙ игра стоит, а «Авто» не проглатывает реплику, пока её читают, меню открыто или экран скрыт (rpg-fixes: turnMenu,
// autoTurn). Демо-игра — не RPG Maker: цикл сцены и окно реплики кладём в страницу сами, меню, пульт и rpg-fixes — настоящие
const FRAME = '.game-frame iframe';

async function startGame(page, seen = ['keys', 'gestures']) {
  await page.addInitScript((list) => { try { for (const k of list) localStorage.setItem(`rpgfix_${k}_seen`, '1'); } catch { /* без хранилища */ } }, seen);
  await openLibrary(page);
  await page.locator('.library > .game-card').filter({ hasText: 'Ember & Frost' }).first().locator('.card-title').tap();
  await expect(page.locator('#modal-title')).toHaveText('Ember & Frost');
  await page.locator('#modal-play-btn').tap();
  const game = page.frameLocator(FRAME);
  await expect(game.locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
  await expect(game.locator('#_loading_hint')).toHaveCount(0);
  return { frame: await (await page.locator(FRAME).elementHandle()).contentFrame(), game };
}
// Окно реплики, как в rpg_windows.js: страница кончилась — pause; «нажали?» — следующая. said — сколько реплик уже ушло
async function talk(frame) {
  await frame.evaluate(() => {
    const st = window.__st = { frames: 0, said: 0 };
    window.Window_Message = function () { this.pause = false; };
    Object.assign(window.Window_Message.prototype, {
      isTriggered: () => false, startPause() { this.pause = true; }, terminateMessage() { this.pause = false; st.said++; }, newPage() {}, updateWait: () => false,
      update() { if (!this.pause) this.startPause(); else if (this.isTriggered()) this.terminateMessage(); },
    });
    window.$gameMessage = { allText: () => 'Да.', hasText: () => true, isBusy: () => true, isChoice: () => false, isNumberInput: () => false, isItemChoice: () => false };
    window.SceneManager = {
      _scene: { _messageWindow: new window.Window_Message() }, _sceneStarted: true,
      updateScene() { st.frames++; this._scene._messageWindow.update(); },
    };
    const loop = () => { window.SceneManager.updateScene(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  });
  await frame.waitForFunction(() => window.Window_Message.prototype.isTriggered.__rpgSkip);
}
const state = (frame) => frame.evaluate(() => ({ ...window.__st }));

test('меню ⚙ держит игру; «Авто» ждёт под меню, под «Скрыть» и у открытой панели, а потом даёт дочитать реплику; рамка знает о меню; с гостями «Вместе» игра идёт', async ({ page }) => {
  await page.addInitScript(() => { if (window === window.top) { window.__menu = []; window.addEventListener('message', (e) => { if (e.data?.type === 'rpg:menu') window.__menu.push(e.data.on); }); } });
  const { frame, game } = await startGame(page);
  await talk(frame);
  const gear = game.locator('#_sys_btn');
  await gear.tap();
  await game.locator('#_sys_auto').tap();
  await expect(game.locator('#_sys_auto')).toHaveClass(/_on/);
  // Ответ — сам переключатель: строка легла бы на верхние плитки
  await expect(game.locator('#_game_note:visible')).toHaveCount(0);
  const under = await state(frame);
  await page.waitForTimeout(2000);
  expect(await state(frame), 'под меню игра стоит').toEqual(under);
  // «Да.» держится 1,3 с. Закрыли меню — столько же и заново, а не в первый же кадр
  await gear.tap();
  await page.waitForTimeout(600);
  expect((await state(frame)).said, 'реплику дают дочитать').toBe(under.said);
  await expect.poll(async () => (await state(frame)).said).toBe(under.said + 1);
  // То же после «Скрыть»
  await frame.evaluate(() => window.__rpgPanic.set(true));
  const hid = await state(frame);
  await page.waitForTimeout(1600);
  await frame.evaluate(() => window.__rpgPanic.set(false));
  await page.waitForTimeout(600);
  expect((await state(frame)).said, 'после «Скрыть» реплика на месте').toBe(hid.said);
  // Рядом с открытой панелью игра идёт, но не листается; карточка клавиш первого запуска под панель уходит
  await frame.evaluate(() => { const k = document.createElement('div'); k.id = '_keys'; document.body.append(k); window.__rpgPanel.open({ owner: 'probe' }); });
  await expect(game.locator('#_keys')).toHaveCount(0);
  const beside = await state(frame);
  await page.waitForTimeout(1800);
  const later = await state(frame);
  expect(later.said, 'читают панель').toBe(beside.said);
  expect(later.frames, 'игра рядом с панелью идёт').toBeGreaterThan(beside.frames);
  await frame.evaluate(() => window.__rpgPanel.close());
  // Гости смотрят: под меню игра идёт, реплика ждёт хозяина
  await frame.evaluate(() => { window.__rpgTogether = { peers: () => 1 }; });
  await gear.tap();
  const guests = await state(frame);
  await page.waitForTimeout(1800);
  const seen = await state(frame);
  expect(seen.frames, 'у гостей картинка не встаёт').toBeGreaterThan(guests.frames);
  expect(seen.said).toBe(guests.said);
  // Гость ушёл, а меню всё открыто — встаёт
  await frame.evaluate(() => { window.__rpgTogether = { peers: () => 0 }; });
  await page.waitForTimeout(150);
  const alone = await state(frame);
  await page.waitForTimeout(400);
  expect((await state(frame)).frames, 'гостей нет — под меню стоит').toBe(alone.frames);
  await gear.tap();
  // Письмо рамке доходит не в тот же миг — ждём его; лишнее, приди оно, осталось бы в списке
  await expect.poll(() => page.evaluate(() => window.__menu), 'рамке — только перемены').toEqual([true, false, true, false]);
  // Строка, что появилась до меню, под него и уходит: на его плитках её не видно, и палец попадает в них
  await game.locator('#_btn_a').tap();
  await expect(game.locator('#_game_note')).toBeVisible();
  await gear.tap();
  expect(await frame.evaluate(() => {
    const layer = (s) => Number(getComputedStyle(document.querySelector(s)).zIndex);
    return document.getElementById('_game_note').style.display === 'block' && layer('#_game_note') < layer('#_sys_menu_container');
  }), 'строка ниже меню').toBe(true);
});

test('«Скрыть» на загрузке: движок поднялся уже под тёмным экраном — игра стоит и молчит, и ролик, которого нет на странице, тоже; вернули — всё идёт', async ({ page }) => {
  const { frame } = await startGame(page);
  await page.touchscreen.tap(200, 200);
  // Ролик картинкой (плагин MoviePicture): на страницу не кладут и play() не зовут — autoplay
  await frame.evaluate(() => {
    const v = document.createElement('video');
    window.__film = 'идёт';
    Object.defineProperty(v, 'paused', { get: () => window.__film !== 'идёт' });
    v.pause = () => { window.__film = 'стоит'; };
    v.play = () => { window.__film = 'идёт'; return Promise.resolve(); };
    window.__video = v;
    window.__rpgPanic.set(true);
  });
  await talk(frame);
  await frame.evaluate(() => { window.WebAudio = { _context: new AudioContext() }; });
  const sound = () => frame.evaluate(() => window.WebAudio._context.state);
  await expect.poll(sound).toBe('suspended');
  const a = await state(frame);
  await page.waitForTimeout(500);
  expect([await state(frame), await sound(), await frame.evaluate(() => window.__film)]).toEqual([a, 'suspended', 'стоит']);
  await frame.evaluate(() => window.__rpgPanic.set(false));
  await expect.poll(sound).toBe('running');
  await expect.poll(async () => (await state(frame)).frames).toBeGreaterThan(a.frames + 5);
  expect(await frame.evaluate(() => window.__film)).toBe('идёт');
});

test('меню ⚙ на телефоне: с раскрытым «Ещё» выход на месте, открывается с плиток, двойное касание не перезапускает; журнал подтормаживаний не закрывает пульт и закрывается крестиком', async ({ page }) => {
  const { frame, game } = await startGame(page);
  const gear = game.locator('#_sys_btn');
  await game.locator('#_btn_keys').tap();
  await expect(game.locator('#_keys_panel')).toBeVisible();
  await gear.tap();
  await expect(game.locator('#_keys_panel'), 'полоска клавиш под меню не висит').toBeHidden();
  await expect(game.locator('#_btn_moment'), 'из-под меню ничего не торчит').toBeHidden();
  // Долистали до конца и раскрыли «Ещё» — его строки на экране, а не за нижним краем
  await frame.evaluate(() => { document.getElementById('_sys_panel').scrollTop = 999; });
  await game.locator('#_sys_more').tap();
  for (const id of ['_sys_gallery', '_sys_skipread', '_sys_keys', '_sys_fps']) if (await game.locator(`#${id}`).count()) await expect(game.locator(`#${id}`)).toBeInViewport({ ratio: 1 });
  for (const id of ['_sys_home', '_sys_restart']) await expect(game.locator(`#${id}`)).toBeInViewport({ ratio: 1 });
  await game.locator('#_sys_spikes').tap();
  await frame.evaluate(() => { document.getElementById('_sys_panel').scrollTop = 999; });
  await gear.tap();
  await expect(game.locator('#_btn_moment')).toBeVisible();
  // Журнал: пульт свободен, крестик есть
  const log = game.locator('#_spike_panel');
  const [a, ...keys] = await Promise.all(['#_spike_panel', '#_btn_z', '#_btn_x', '#_btn_a', '#_btn_rewind', '#_sys_btn'].map((s) => game.locator(s).boundingBox()));
  for (const b of keys) expect(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height, 'журнал не на кнопках').toBe(false);
  await gear.tap();
  await expect(game.locator('#_sys_shot'), 'снова с начала').toBeInViewport({ ratio: 1 });
  await expect(game.locator('#_sys_spikes')).toHaveClass(/_on/);
  await gear.tap();
  await log.getByRole('button', { name: 'Закрыть' }).tap();
  await expect(log).toBeHidden();
  await gear.tap();
  await expect(game.locator('#_sys_spikes')).not.toHaveClass(/_on/);
  // Второе касание того же двойного — не ответ на «Нажмите ещё раз»
  await frame.evaluate(() => { window.__alive = 1; const el = document.getElementById('_sys_restart'); el._activate(); el._activate(); });
  await page.waitForTimeout(700);
  expect(await frame.evaluate(() => window.__alive), 'игра не перезапущена').toBe(1);
  await expect(game.locator('#_sys_restart')).toHaveText('Нажмите ещё раз, чтобы перезапустить');
  await game.locator('#_sys_restart').tap();
  await expect.poll(() => frame.evaluate(() => window.__alive).catch(() => 1)).toBeUndefined();
});

test('записка первого раза ждёт, пока на экране другая строка, и не считается показанной', async ({ page }) => {
  const { frame, game } = await startGame(page, ['keys']);
  await frame.evaluate(() => { const n = document.createElement('div'); n.id = '_game_note'; n.textContent = 'Нажмите на имя — кто это'; document.body.append(n); });
  await talk(frame);
  await page.waitForTimeout(2200);
  await expect(game.locator('#_game_note')).toHaveText('Нажмите на имя — кто это');
  expect(await frame.evaluate(() => localStorage.getItem('rpgfix_gestures_seen'))).toBeNull();
  await frame.evaluate(() => { document.getElementById('_game_note').style.display = 'none'; });
  await expect(game.locator('#_game_note')).toContainText('Подержите палец');
  expect(await frame.evaluate(() => localStorage.getItem('rpgfix_gestures_seen'))).toBe('1');
});
