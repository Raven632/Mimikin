import { test, expect } from '../fixtures.js';
import { startTalk, talkLook, FRAME } from '../talkEngine.js';

// Компьютер: «Реплики» перемотки списком (rpg-fixes) — клавиши, колесо и тачпад
test('«Реплики» с клавиатуры и мышью: колесо открывает на прошлой, ↑ ↓ — по репликам, ← → — по вкладкам, «S оставить» нет; тачпад прокручивает; Enter — ровно в выбранную; имя и слова — какими были на экране', async ({ page }) => {
  const { frame, game, say, loaded } = await startTalk(page);
  // Имя — из окна имени, из кода \n<…> плагинов MV и подписью первой строкой; герой и переменная — именем и числом. Перевод сменили
  // посреди разговора: прошлые реплики остаются, какими их видели
  await frame.evaluate(() => { window.__RPG.translateText = (s) => (s === 'ミルタ' ? 'Мирта' : s); });
  // Свои коды плагинов раскрывает окно игры: имя врага, целая реплика ключом. <br> и <WordWrap> — перенос строк (Yanfly)
  await frame.evaluate(() => {
    window.Window_Base = class { convertEscapeCharacters(t) { this.touched = true; return String(t).replace(/\\/g, '\x1b').replace(/\x1ben\[3\]/g, 'Слизень').replace(/\x1bTEXT_KEY\[hello\]/g, '\x1bn<Вальда>Добрый день!'); } };
  });
  await say([['ミルタ', '\\C[2]Доброе\\C[0] утро, \\N[1]!'], ['', '\\n<Тарн>Осталось \\V[2] шагов.'], ['', '【Лира】', 'Идём.'], ['\\en[3]', '<WordWrap>Буль.<br>Буль.'], ['', '\\TEXT_KEY[hello]']]);
  expect(await frame.evaluate(() => window.SceneManager._scene._messageWindow.touched), 'окна игры не коснулись').toBeUndefined();
  await frame.evaluate(() => { window.__RPG.translateText = (s) => (s === 'ミルタ' ? 'Myrte' : s); });
  await say([['ミルタ', 'Guten Morgen!'], ...Array.from({ length: 36 }, (_, i) => ['Тарн', `Реплика ${i + 5}.`])]);
  await page.locator(FRAME).hover();
  await page.mouse.wheel(0, -120);
  const cards = game.locator('#_rewind ._rw_card'), on = async () => (await talkLook(frame)).on;
  await expect(cards).toHaveCount(42);
  await expect(cards.nth(40)).toHaveClass(/_on/);
  expect(await frame.evaluate(() => [...document.querySelectorAll('#_rewind ._rw_card')].slice(0, 6).map((c) => [...c.querySelectorAll('._rw_who, ._rw_say')].map((e) => e.textContent)))).toEqual([
    ['Мирта', 'Доброе утро, Лира!'], ['Тарн', 'Осталось 30 шагов.'], ['Лира', 'Идём.'], ['Слизень', 'Буль. Буль.'], ['Вальда', 'Добрый день!'], ['Myrte', 'Guten Morgen!'],
  ]);
  const keys = game.locator('#_rewind ._rw_keys');
  await expect(keys).toContainText('↑ ↓');
  await expect(keys).not.toContainText('оставить');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  expect(await on()).toBe(38);
  await page.keyboard.press('s');
  await page.keyboard.press('ArrowRight');
  await expect(game.locator('#_rewind ._rw_tab._on')).not.toContainText('Реплики');
  await expect(keys).toContainText('← →');
  await page.keyboard.press('ArrowUp');
  await expect.poll(on, 'вернулись на вкладку — выбор прежний').toBe(38);
  // Держат ↑ — список идёт сам, выбранная всегда целиком на экране
  for (let i = 0; i < 30; i++) await page.keyboard.down('ArrowUp');
  await page.keyboard.up('ArrowUp');
  expect(await on()).toBe(8);
  await expect.poll(() => frame.evaluate(() => { const c = document.querySelector('#_rewind ._rw_card._on').getBoundingClientRect(), s = document.querySelector('#_rewind ._rw_strip').getBoundingClientRect(); return c.top >= s.top - 1 && c.bottom <= s.bottom + 1; })).toBe(true);
  // Щелчок колеса — на реплику, и сбоку от списка; тачпад (много мелких событий) прокрутку отдаёт браузеру
  await page.mouse.move(60, 500);
  await page.mouse.wheel(0, 120);
  await expect.poll(on).toBe(9);
  await page.waitForTimeout(300);
  const pad = await frame.evaluate(() => [1, 2, 3].map(() => { const e = new WheelEvent('wheel', { deltaY: -20, bubbles: true, cancelable: true }); Object.defineProperty(e, 'wheelDeltaY', { value: 60 }); document.querySelector('#_rewind ._rw_strip').dispatchEvent(e); return e.defaultPrevented; }));
  expect([pad, await on()]).toEqual([[false, false, false], 9]);
  await page.keyboard.press('Enter');
  await expect(game.locator('#_rewind')).toBeHidden();
  await expect.poll(loaded).toEqual([9]);
});
