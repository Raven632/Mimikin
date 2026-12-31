import { test, expect, openLibrary, openGame, openMine, menu, openSettingsTab } from '../fixtures.js';
import { mockGallery, openTrio } from '../galleryMock.js';

// Отклик на нажатие (pulse.js): сердечко и звёзды вспыхивают двумя кадрами цвета (атрибут data-f), только при добавлении;
// ручка переключателя идёт ступенями. Кадры живут по 80 мс — их записывает наблюдатель, а проверяем порядок и состав
async function record(page) {
  await page.evaluate(() => {
    window.__f = [];
    new MutationObserver((list) => {
      for (const m of list) {
        const v = m.target.getAttribute('data-f');
        if (v) window.__f.push({ cls: m.target.className, v, i: [...(m.target.parentElement?.children || [])].indexOf(m.target), spark: m.target.hasAttribute('data-spark') });
      }
    }).observe(document.body, { attributes: true, attributeFilter: ['data-f'], subtree: true });
  });
}
const frames = (page) => page.evaluate(() => window.__f);

// Избранное подменяем: кадров p1.png на диске демо-игры нет, и сервер не принял бы такую отметку
async function mockFavorites(page) {
  await page.route(/\/api\/favorites/, (route) => route.fulfill({ json: route.request().method() === 'GET' ? [] : { ok: true } }));
}

test.describe('отклик на нажатие', () => {
  test('сердечко в просмотре галереи: при добавлении два кадра цвета, при снятии вспышки нет', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await mockGallery(page);
    await mockFavorites(page);
    await openTrio(page);
    await record(page);
    const heart = page.locator('.gallery-view .gallery-fav');
    await heart.click();
    await expect(heart).toHaveAttribute('aria-pressed', 'true');
    // Подсказка — про то, что сделает нажатие сейчас: в избранном — «уйдёт», а не «попадёт»
    await expect(heart).toHaveAttribute('data-tip', /уйдёт из «Избранного»/);
    await expect.poll(async () => (await frames(page)).map((f) => f.v).join('')).toBe('12');
    await expect(heart).not.toHaveAttribute('data-f', /.*/);
    await heart.click();
    await expect(heart).toHaveAttribute('aria-pressed', 'false');
    await expect(heart).toHaveAttribute('data-tip', /попадёт в «Избранное»/);
    await page.waitForTimeout(400);
    expect((await frames(page)).length).toBe(2);
  });

  test('уменьшить движение: сердечко без кадров цвета', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mockGallery(page);
    await mockFavorites(page);
    await openTrio(page);
    await record(page);
    const heart = page.locator('.gallery-view .gallery-fav');
    await heart.click();
    await expect(heart).toHaveAttribute('aria-pressed', 'true');
    await page.waitForTimeout(400);
    expect(await frames(page)).toEqual([]);
    await heart.click();
  });

  test('звёзды: вспыхивают только новые горящие, при понижении — только нажатая; искры у нажатой', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await openLibrary(page);
    const id = (await (await page.request.get('/api/games')).json()).find((g) => g.title === 'Tidecaller').id;
    await page.request.post(`/api/games/${encodeURIComponent(id)}/meta`, { data: { rating: 2 } });
    await page.reload();
    await expect(page.locator('.library > .game-card').first()).toBeVisible();
    await openGame(page, 'Tidecaller');
    await openMine(page);
    await expect(page.locator('.rating-star.active')).toHaveCount(2);
    await record(page);
    const stars = page.locator('.rating-star');
    await stars.nth(4).click();
    await expect(page.locator('.rating-star.active')).toHaveCount(5);
    await expect.poll(async () => (await frames(page)).filter((f) => f.v === '1').length).toBe(3);
    // Были две горящие: вспыхнули третья, четвёртая и пятая; искры — только у нажатой (последняя в первом кадре)
    const first = (await frames(page)).filter((f) => f.v === '1');
    expect(first.map((f) => f.i)).toEqual([2, 3, 4]);
    expect(first.map((f) => f.spark)).toEqual([false, false, true]);
    await page.waitForTimeout(500);
    await record(page);
    await stars.nth(1).click();
    await expect(page.locator('.rating-star.active')).toHaveCount(2);
    await expect.poll(async () => (await frames(page)).length).toBeGreaterThan(0);
    await page.waitForTimeout(400);
    expect([...new Set((await frames(page)).map((f) => f.i))]).toEqual([1]);
  });

  test('ручка переключателя идёт четырьмя ступенями; уменьшить движение — без перехода', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await openLibrary(page);
    await menu(page, 'Настройки');
    const knob = (p) => p.locator('.set-toggle input').first().evaluate((el) => {
      const s = getComputedStyle(el, '::after');
      return { fn: s.transitionTimingFunction, dur: s.transitionDuration, prop: s.transitionProperty };
    });
    const on = await knob(page);
    expect(on.fn).toMatch(/steps\(4, (jump-)?start\)/); // jump-start браузер записывает как start
    expect(on.dur.split(',')[0].trim()).toBe('0.16s');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const off = await knob(page);
    // Общее правило «Меньше движения» (motion.css) сводит любой переход к 1 мс, а не к нулю: события transitionend тогда приходят
    expect(off.dur.split(',').every((d) => parseFloat(d) <= 0.001)).toBe(true);
  });
});

// «Клавиша» (styles/press.css): у кнопки нижняя кромка, нажали — утопла на её высоту; занята — пунктир по нижнему краю
// (aria-busy); готово — значок на секунду становится отметкой (useDone, DoneMark). Размеры кнопок при этом не меняются
test.describe('кнопка-клавиша', () => {
  const look = (loc) => loc.evaluate((el) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return { shadow: s.boxShadow, move: s.transform, w: Math.round(r.width), h: Math.round(r.height), ring: s.outlineColor, ringW: s.outlineWidth };
  });
  // Нажали и держим; отпускаем в стороне, на заголовке окна, — нажатие не засчитано: игра не запускается, окно не закрывается
  async function hold(page, loc, check) {
    const b = await loc.boundingBox();
    const t = await page.locator('#modal-title').boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await check();
    await page.mouse.move(t.x + 10, t.y + t.height / 2);
    await page.mouse.up();
  }

  test('«Играть» и значки окна игры: кромка, нажали — утопла, размер прежний; фокус с клавиатуры — светлое кольцо', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Tidecaller');
    const play = page.locator('#modal-play-btn');
    const rest = await look(play);
    expect(rest.shadow).toMatch(/0px 3px 0px 0px$/);
    expect(rest.move).toBe('none');
    await hold(page, play, async () => {
      const down = await look(play);
      expect(down.shadow).toBe('none');
      expect(down.move).toBe('matrix(1, 0, 0, 1, 0, 3)');
      expect([down.w, down.h]).toEqual([rest.w, rest.h]);
    });
    await expect(page.locator('.modal-content')).toBeVisible();
    const icon = page.locator('.modal-actions .act-gallery');
    const iconRest = await look(icon);
    expect(iconRest.shadow).toMatch(/0px 2px 0px 0px$/);
    await hold(page, icon, async () => {
      const down = await look(icon);
      expect(down.shadow).toBe('none');
      expect(down.move).toBe('matrix(1, 0, 0, 1, 0, 2)');
      expect([down.w, down.h]).toEqual([iconRest.w, iconRest.h]);
    });
    await play.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    const ring = await look(play);
    expect(ring.ring).toBe('rgb(224, 191, 102)');
    expect(ring.ringW).toBe('2px');
  });

  test('тихая кнопка — слова без плиты: кромки под ней нет, нажали — не съезжает', async ({ page }) => {
    await openLibrary(page);
    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Источники');
    const quiet = page.locator('.meta-status-btn.subtle.svc-refresh');
    await expect(quiet).toBeEnabled();
    expect((await look(quiet)).shadow).toBe('none');
    const b = await quiet.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    const down = await look(quiet);
    expect([down.shadow, down.move]).toEqual(['none', 'none']);
    // Отпускаем в стороне: проверка источников не нужна
    await page.mouse.move(b.x + b.width / 2, b.y + b.height + 60);
    await page.mouse.up();
  });

  test('«Вперемешку» в галерее: значок на секунду становится отметкой, кнопка той же ширины, потом значок возвращается', async ({ page }) => {
    await mockGallery(page);
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    const shuffle = page.locator('.gallery-tools .gallery-play[aria-pressed]').first();
    await expect(shuffle).toBeVisible({ timeout: 20_000 });
    const before = await look(shuffle);
    await shuffle.click();
    await expect(shuffle).toHaveAttribute('aria-pressed', 'true');
    await expect(shuffle.locator('[data-done-mark]')).toBeVisible();
    await expect(shuffle).toHaveAttribute('data-done', '');
    expect((await look(shuffle)).w).toBe(before.w);
    await expect(shuffle.locator('[data-done-mark]')).toHaveCount(0, { timeout: 3000 });
    await expect(shuffle).not.toHaveAttribute('data-done', /.*/);
    // Выключили — отметки нет: «готово» только про включение
    await shuffle.click();
    await expect(shuffle).toHaveAttribute('aria-pressed', 'false');
    await expect(shuffle.locator('[data-done-mark]')).toHaveCount(0);
  });

  test('сохранение в настройках: пока сервер думает — aria-busy и бегущий пунктир (стоит при «уменьшить движение»), потом отметка; ошибка — без отметки', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    let fail = true;
    // Пароль не меняем: ответ сервера подставлен, с задержкой
    await page.route(/\/api\/account\/password$/, async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      return fail ? route.fulfill({ status: 401, json: { error: 'wrong' } }) : route.fulfill({ json: { ok: true } });
    });
    await openLibrary(page);
    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Мой профиль');
    const form = page.locator('[data-section=password]');
    const fields = form.locator('input[type=password]');
    const save = form.locator('.save-btn');
    const fill = async () => { await fields.nth(0).fill('old-pass-123'); await fields.nth(1).fill('next-pass-456'); await fields.nth(2).fill('next-pass-456'); };
    const line = () => save.evaluate((el) => { const s = getComputedStyle(el, '::after'); return { content: s.content, run: s.animationName }; });
    await fill();
    await save.click();
    await expect(save).toHaveAttribute('aria-busy', 'true');
    expect(await line()).toEqual({ content: '""', run: 'busy-run' });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect((await line()).run).toBe('none');
    await expect(save).not.toHaveAttribute('aria-busy', /.*/);
    await expect(form.locator('.auth-error')).not.toBeEmpty();
    await expect(save.locator('[data-done-mark]')).toHaveCount(0);
    fail = false;
    await fill();
    await save.click();
    await expect(save.locator('[data-done-mark]')).toBeVisible();
    // Слово на месте (спрятано), поэтому кнопка не сжалась до отметки
    await expect(save.locator('.done-word')).toHaveText('Сменить пароль');
    await expect(save.locator('[data-done-mark]')).toHaveCount(0, { timeout: 3000 });
  });
});

// Богатая подсказка (Tip.jsx, richTip.js): имя, одно предложение, низ с клавишей и ценой — у значков без подписи, платного и странного.
// Простые подсказки — как были
test.describe('подсказки кнопок', () => {
  // Подсказка, которая повторяет видимую подпись, молчит: у «Кадры» со словом её нет, у того же значка
  // без слова (окно 701–780) она говорит слово. У значка без подписи (✕, «Изменить») подсказка есть всегда
  test('«Кадры» со словом — без подсказки, без слова — одно слово, и кнопка ссылается на подсказку; у крестика — «Закрыть»', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Tidecaller');
    const btn = page.locator('.modal-actions .act-gallery');
    await expect(btn.locator('.act-word')).toBeVisible();
    await btn.hover();
    await page.waitForTimeout(800);
    await expect(page.locator('.tip')).toHaveCount(0);
    await expect(btn).not.toHaveAttribute('aria-describedby', /.*/);
    await page.locator('.modal-content .modal-close').first().hover();
    await expect(page.locator('.tip')).toHaveText('Закрыть');
    await expect(page.locator('.tip.tip-rich')).toHaveCount(0);
    // Вкладки окна с видимой подписью (data-tip-clipped): подсказка только если подпись обрезана — здесь влезает, подсказки нет
    await page.locator('#tab-guides').hover();
    await page.waitForTimeout(800);
    await expect(page.locator('.tip')).toHaveCount(0);
    // Узкое окно с двумя колонками: у «Кадры» только значок — подсказка называет его
    await page.setViewportSize({ width: 760, height: 900 });
    await expect(btn.locator('.act-word')).toBeHidden();
    await page.mouse.move(0, 0);
    await btn.hover();
    const tip = page.locator('.tip');
    await expect(tip).toHaveText('Кадры');
    await expect(tip).toHaveAttribute('role', 'tooltip');
    await expect(btn).toHaveAttribute('aria-describedby', await tip.getAttribute('id'));
    // Подсказка не выходит за окно
    const box = await tip.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(760);
  });

  test('с клавиатуры: фокус на «глазе» показывает подсказку с клавишей H, Escape её закрывает', async ({ page }) => {
    await openLibrary(page);
    const eye = page.locator('.cover-toggle').first();
    await eye.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(eye).toBeFocused();
    const tip = page.locator('.tip.tip-rich');
    await expect(tip.locator('.tip-name')).toHaveText('Скрыть обложки');
    await expect(tip.locator('kbd')).toHaveText('H');
    await expect(eye).toHaveAttribute('aria-describedby', 'app-tip');
    await page.keyboard.press('Escape');
    await expect(page.locator('.tip')).toHaveCount(0);
    await expect(eye).not.toHaveAttribute('aria-describedby', /.*/);
    // На компьютере строки под группой и записок первого раза нет: то же говорит подсказка
    await expect(page.locator('.help-line')).toHaveCount(0);
    await expect(page.locator('.coach')).toHaveCount(0);
    // Обложки спрятаны — предложение говорит, что нажатие их вернёт
    await eye.click();
    await expect(eye).toHaveAttribute('aria-pressed', 'true');
    await expect(eye).toHaveAttribute('data-tip', /Обложки спрятаны\. Нажмите ещё раз — вернутся/);
    await eye.click();
    await expect(eye).toHaveAttribute('aria-pressed', 'false');
  });

  // Фокус, который поставил код, — не шаг человека: окно, открытое клавишей, само ставит его на кнопку, закрытое — возвращает.
  // Подсказка тогда не всплывает; шагнул Tab — всплывает
  test('окно, открытое клавишей, подсказку на своём фокусе не показывает; Tab — показывает', async ({ page }) => {
    await openLibrary(page);
    // Мышь — с вкладки «Библиотека», где её оставил щелчок: закрыли окно — и её подсказка всплыла бы от наведения
    await page.mouse.move(0, 0);
    const tip = page.locator('.tip');
    // «?» — «Клавиши»: фокус встал на ✕, «Закрыть» не всплыло (богатая пришла бы через 0,4 с — ждём дольше)
    await page.keyboard.press('Shift+Slash');
    await expect(page.locator('.keys-content .modal-close')).toBeFocused();
    await page.waitForTimeout(600);
    await expect(tip).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.keys-content')).toHaveCount(0);
    // Окно игры с карточки по Enter: фокус на «Играть» — без подсказки
    const card = page.locator('.library > .game-card', { hasText: 'Starfall Inn' });
    await card.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#modal-play-btn')).toBeFocused();
    await page.waitForTimeout(600);
    await expect(tip).toHaveCount(0);
    // Tab — человек сам перешёл к следующей кнопке. «Кадры» со словом молчит: подсказка повторяла бы подпись. Ещё Tab — «Изменить»
    // (значок без слова): её подсказка сразу, и кнопка на неё ссылается
    await page.keyboard.press('Tab');
    await expect(page.locator('.modal-content :focus')).toHaveClass(/act-gallery/);
    await page.waitForTimeout(600);
    await expect(tip).toHaveCount(0);
    await page.keyboard.press('Tab');
    const next = page.locator('.modal-content :focus');
    await expect(next).toHaveAttribute('aria-describedby', 'app-tip');
    const name = await next.getAttribute('data-tip-name');
    expect(name).toBeTruthy();
    await expect(tip.locator('.tip-name')).toHaveText(name);
    // Закрыли окно — фокус вернулся на карточку, подсказка снова не всплыла
    await page.keyboard.press('Escape');
    await expect(page.locator('#modal-title')).toHaveCount(0);
    await expect(card).toBeFocused();
    await page.waitForTimeout(600);
    await expect(tip).toHaveCount(0);
  });

  test('платное: у «Искать по смыслу» в подсказке цена из той же оценки, что на кнопке', async ({ page }) => {
    // Нейросети в демо нет: оценку сервера подставляем (цифры выдуманы)
    await page.route(/\/api\/library-search(\?lang=ru)?$/, (route) => route.fulfill({ json: { allowed: true, usd: [0.003, 0.006], peak: false, owner: true, games: 16 } }));
    await openLibrary(page);
    await page.locator('.header-search input').fill('frost');
    const go = page.locator('.words-line .words-go');
    await go.hover();
    const tip = page.locator('.tip.tip-rich');
    await expect(tip.locator('.tip-name')).toHaveText('Искать по смыслу');
    await expect(tip.locator('.tip-foot .tip-paid')).toHaveText('Платно: около 0,3 ¢ за поиск');
    await expect(go.locator('.words-go-cost')).toHaveText('≈ 0,3 ¢');
  });

});
