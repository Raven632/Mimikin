import { test, expect } from '../fixtures.js';
import { startTalk, talkLook } from '../talkEngine.js';

// Телефон: вкладка «Реплики» перемотки — разговор списком, как журнал в новеллах: имя и вся реплика, свежие внизу (rpg-fixes)
const LONG = ['Вчера вернулся почтальон. Говорит, тропа', 'чистая до самой сторожки, а дальше снег', 'по колено, и ветер сбивает с ног.', 'Он ждал там два дня, пока не стихло.'];
const TALK = [
  ['Мирта', 'Доброе утро! Хлеб ещё горячий.'], ['Тарн', 'Утро. Мы ненадолго.'], ['Лира', 'А что слышно с перевала?'], ['Тарн', 'Два дня!'], ['Лира', 'Значит, выйдем пораньше.'], ['', 'Часы на площади пробили девять.'],
  ['Мирта', 'Держит. За мостом сверните налево', 'и дальше всё время вдоль ручья.'], ['Тарн', 'Запомнили.'], ['Мирта', ...LONG], ['Мирта', 'Возьмите тёплый плащ.'], ['Тарн', 'Передадим из рук в руки.'],
  ['', 'Мирта завернула хлеб в полотенце.'], ['Мирта', 'К вечеру обещают снег.'], ['Лира', 'Успеем до темноты.'], ['Мирта', 'И берегите себя в дороге.'],
];
const openLines = async (game) => {
  await game.locator('#_btn_rewind').dispatchEvent('pointerdown', { pointerId: 7, pointerType: 'touch', isPrimary: true });
  await game.locator('#_btn_rewind').dispatchEvent('pointerup', { pointerId: 7, pointerType: 'touch', isPrimary: true });
  await expect(game.locator('#_rewind ._rw_go')).toBeEnabled();
  const tab = game.locator('#_rewind ._rw_tab', { hasText: 'Реплики' });
  if (await tab.count()) await tab.tap();
};

test('«Реплики» списком: имя и реплика целиком, свежие внизу, кнопка на месте соседней вкладки; повернули — выбранная на экране; касание выбирает, «Играть отсюда» возвращает ровно туда и оставляет «До перемотки», а второе касание второпях не гасит экран', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { frame, game, writes, say, loaded } = await startTalk(page, { tap: true });
  await say(TALK);
  await openLines(game);
  const cards = game.locator('#_rewind ._rw_card');
  await expect(cards).toHaveCount(TALK.length);
  // Четыре строки окна — целиком, без многоточия; у рассказчика имени нет, у остальных — у каждой реплики
  await expect(cards.nth(8).locator('._rw_say')).toHaveText(LONG.join(' '));
  await expect(cards.nth(9).locator('._rw_who')).toHaveText('Мирта');
  await expect(cards.nth(11).locator('._rw_who')).toHaveCount(0);
  await expect(game.locator('#_rewind').locator('img:visible, ._rw_cap:visible')).toHaveCount(0);
  const a = await talkLook(frame);
  expect(a.whole, 'реплик целиком на экране').toBeGreaterThanOrEqual(8);
  expect(a.on, 'выбрана последняя').toBe(TALK.length - 1);
  expect(a.minRow, 'строка — под палец').toBeGreaterThanOrEqual(44);
  expect(a.go.b, 'кнопка под большим пальцем').toBeLessThanOrEqual(30);
  // Крестик — круг 44 в 12 px от угла, как у всех панелей поверх игры
  expect(a.x).toMatchObject({ r: 12, t: 12, w: 44, h: 44 });
  // Повернули телефон, выбрав верхнюю на экране, — строки стали другими, но выбранная по-прежнему видна целиком: «Играть отсюда» — в неё
  await cards.nth(7).tap();
  for (const [width, height] of [[844, 390], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => talkLook(frame), `${width}×${height}`).toMatchObject({ on: 7, seen: true });
  }
  // Реплика в шести шагах назад, список — посередине; на соседнюю вкладку и обратно — кнопка и вкладки не прыгают, выбор и прокрутка на месте
  await frame.evaluate(() => { document.querySelector('#_rewind ._rw_strip').scrollTop = 200; });
  await cards.nth(8).tap();
  await expect(cards.nth(8)).toHaveClass(/_on/);
  const b = await talkLook(frame);
  expect(b.top).toBe(200);
  await game.locator('#_rewind ._rw_tab').nth(1).tap();
  await expect(game.locator('#_rewind ._rw_cap b')).toBeVisible();
  const near = await frame.evaluate(() => ['._rw_go', '._rw_tabs'].map((s) => Math.round(document.querySelector(`#_rewind ${s}`).getBoundingClientRect().top)));
  expect(near).toEqual([844 - b.go.b - b.go.h, b.tabs.t]);
  await game.locator('#_rewind ._rw_tab', { hasText: 'Реплики' }).tap();
  await expect.poll(() => talkLook(frame)).toEqual(b);
  // Реплики — минутной давности и старше: свежее «До перемотки» не пишут (ниже)
  await frame.evaluate(() => { const now = Date.now; Date.now = () => now() + 61e3; });
  // Стучат второпях: под «Играть отсюда» на пульте стоит «скрыть» — второе касание экран не гасит
  const eye = await game.locator('#_btn_hide').boundingBox();
  for (let n = 0; n < 2; n++) await page.touchscreen.tap(eye.x + 22, eye.y + 22);
  await expect(game.locator('#_rewind')).toBeHidden();
  await expect(game.locator('#_panic')).toBeHidden();
  await expect.poll(loaded, 'сейв именно этой реплики').toEqual([8]);
  await expect.poll(() => writes.map(([, body]) => body && body.why)).toContain('back');
  // Реплики после неё — другое будущее: игра показала её снова, второй раз она не записана
  await say([TALK[8]]);
  await openLines(game);
  await expect(cards).toHaveCount(9);
  // Только что прочитанную перечитали ещё раз: терять нечего, а хранится таких точек пять — первую, ради которой они и есть, не вытесняем
  await game.locator('#_rewind ._rw_x').tap();
  await say([['Мирта', 'Возьмите тёплый плащ.']]);
  await openLines(game);
  await expect(cards).toHaveCount(10);
  const backs = () => writes.filter(([, body]) => body && body.why === 'back').length;
  const were = backs();
  await game.locator('#_rewind ._rw_go').tap();
  await expect.poll(async () => (await loaded()).length).toBe(2);
  await page.waitForTimeout(300);
  expect(backs()).toBe(were);
});

test('«Реплики»: две реплики — внизу у кнопки, без имён — без пустого столбца; лёжа длинное имя целиком, список и кнопка на экране, а на самом узком — и четыре вкладки с крестиком', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { frame, game, say } = await startTalk(page, { tap: true });
  await say([['', 'Доброе утро!'], ['', 'Возьмём два.']]);
  await openLines(game);
  const two = await talkLook(frame);
  expect(two.whole).toBe(2);
  expect(844 - two.go.b - two.go.h - two.last, 'разговор растёт снизу').toBeLessThan(60);
  await page.setViewportSize({ width: 844, height: 390 });
  await game.locator('#_rewind ._rw_x').tap();
  // Имён нет — реплика начинается от края, а не после столбца под имена
  await openLines(game);
  const left = () => frame.evaluate(() => Math.round([...document.querySelectorAll('#_rewind ._rw_say')].at(-1).getBoundingClientRect().left));
  expect(await left()).toBeLessThan(30);
  await game.locator('#_rewind ._rw_x').tap();
  await say([...TALK, ['Бургомистр Деревни-у-Озера', 'Мост починим.']]);
  await openLines(game);
  const land = await talkLook(frame);
  expect(await left()).toBeGreaterThan(100);
  expect(land.whole, 'лёжа реплик целиком').toBeGreaterThanOrEqual(5);
  expect([land.go.b >= 0, land.go.r >= 12, land.go.l > 844 / 2], 'кнопка — в правом нижнем углу').toEqual([true, true, true]);
  const name = await frame.evaluate(() => { const e = [...document.querySelectorAll('#_rewind ._rw_who')].at(-1), b = e.getBoundingClientRect(), s = document.querySelector('#_rewind ._rw_strip').getBoundingClientRect(); return [e.textContent, e.scrollWidth <= e.clientWidth + 1, b.bottom <= s.bottom]; });
  expect(name).toEqual(['Бургомистр Деревни-у-Озера', true, true]);
  // Самый узкий телефон лёжа: четыре вкладки не уводят крестик за край и не режут подписи
  await expect(game.locator('#_rewind ._rw_tab')).toHaveCount(4);
  await page.setViewportSize({ width: 568, height: 320 });
  await expect.poll(async () => { const { tabs, x } = await talkLook(frame); return [x.r, x.l >= 568 - tabs.r]; }).toEqual([12, true]);
  expect(await frame.evaluate(() => [...document.querySelectorAll('#_rewind ._rw_tabs, #_rewind ._rw_tab')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent))).toEqual([]);
});
