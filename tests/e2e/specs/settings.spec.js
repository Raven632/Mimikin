import { test, expect, openLibrary, openGame, menu, USER, openSettingsTab } from '../fixtures.js';

async function openSettings(page, tab) {
  await menu(page, 'Настройки');
  await expect(page.locator('.settings-content')).toBeVisible();
  if (tab) await openSettingsTab(page, tab);
}

// Служба — строка списка; щелчок раскрывает её настройку под строкой. По имени строки целиком
const openRow = (page, name) => page.locator('.svc-item-head', { has: page.locator('.svc-item-name', { hasText: new RegExp(`^${name}$`) }) }).click();

test.describe('настройки', () => {
  test('две части, «Моё» и «Сервер», тринадцать разделов; язык меняется сразу; обложки прячет глаз в шапке, в «Настройках» второго переключателя нет', async ({ page }) => {
    await openLibrary(page);
    await openSettings(page);
    const cats = {
      mine: ['Мой профиль', 'Вид и игра', 'Для других', 'Замок и маскировка', 'Что показывать'],
      server: ['Пользователи', 'Копии', 'Источники', 'Перевод', 'Нейросеть', 'Разбор', 'Связь', 'Состояние'],
    };
    await expect(page.locator('.set-cat-name')).toHaveText(['Моё', 'Сервер']);
    // Обе части раскрыты сразу; название части — заголовок, а не кнопка, и прилипает к верху оглавления
    for (const [cat, names] of Object.entries(cats)) await expect(page.locator(`.set-cat[data-cat="${cat}"] .settings-tab-name`)).toHaveText(names);
    await expect(page.locator('.settings-tab:visible')).toHaveCount(13);
    await expect(page.locator('.set-rail button.set-cat-head, .set-rail [aria-expanded]')).toHaveCount(0);
    expect(await page.locator('.set-cat-head').first().evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
    // Бывший раздел — часть другого: «Корзина» открывает «Копии» и прокручивает к своему заголовку
    await openSettingsTab(page, 'Корзина');
    await expect(page.locator('.set-pane-title')).toHaveText('Копии');
    await openSettingsTab(page, 'Вид и игра');
    await expect(page.locator('.set-pane-title')).toHaveText('Вид и игра');

    await page.locator('.set-choice-btn', { hasText: 'English' }).click();
    await expect(page.locator('#settings-title')).toHaveText('Settings');
    await page.locator('.set-choice-btn', { hasText: 'Русский' }).click();
    await expect(page.locator('#settings-title')).toHaveText('Настройки');

    // «Только на этом устройстве» — тихая метка под названием раздела, а не абзац на странице
    await expect(page.locator('.set-pane-head .set-device')).toHaveText('Только на этом устройстве');
    await expect(page.locator('.settings-panel').getByText('только на этом устройстве', { exact: false })).toHaveCount(0);

    // «Скрывать обложки» — тот же глаз в шапке и H: в «Замке» его больше нет, и пояснения-вступления сверху тоже
    await openSettingsTab(page, 'Замок и маскировка');
    await expect(page.locator('.set-pane-head .set-device')).toHaveText('Только на этом устройстве');
    await expect(page.locator('.set-toggle', { hasText: 'Скрывать обложки' })).toHaveCount(0);
    await expect(page.locator('[data-section="covers"]')).toHaveCount(0);
    await expect(page.locator('.settings-panel .set-toggle .set-label')).toHaveText(['Замок по PIN', 'Прятать, когда ухожу со страницы']);
    await expect(page.locator('[data-section="privacy"] > .set-hint')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.settings-content')).toHaveCount(0);
    const eye = page.locator('.cover-toggle');
    await eye.click();
    await expect(page.locator('.app-container')).toHaveClass(/covers-hidden/);
    await eye.click();
    await expect(page.locator('.app-container')).not.toHaveClass(/covers-hidden/);
  });

  test('журнал сервера: отчёт виден до копирования, копируется он же, а отказ буфера оставляет текст для ручного копирования', async ({ page }) => {
    await openLibrary(page);
    await openSettings(page, 'Журнал');
    await page.locator('.meta-status-btn', { hasText: 'Скопировать отчёт о проблеме' }).click();
    const box = page.locator('.report-text');
    await expect(box).toHaveValue(/^Mimikin problem report\nVersion: /);
    await expect(box).toHaveValue(/Recent warnings and errors/);
    await expect(page.locator('.report-box')).toContainText('Названий игр');
    const shown = await box.inputValue();

    // Буфер принял: в него ушёл тот же текст
    await page.evaluate(() => { document.execCommand = () => { window.copied = document.activeElement.value; return true; }; });
    await page.locator('.report-box .confirm-ok').click();
    await expect(page.locator('.toast')).toContainText('Отчёт скопирован');
    expect(await page.evaluate(() => window.copied)).toBe(shown);

    // Обычный HTTP, буфера нет: подсказка и выделенный текст в поле
    await page.evaluate(() => {
      document.execCommand = () => false;
      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    });
    await page.locator('.report-box .confirm-ok').click();
    await expect(page.locator('.report-box .set-error')).toBeVisible();
    await expect(box).toBeFocused();
    expect(await box.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(shown);

    // Escape закрывает только отчёт
    await page.keyboard.press('Escape');
    await expect(page.locator('.report-box')).toHaveCount(0);
    await expect(page.locator('.settings-content')).toBeVisible();
  });

  test('«Прятать, когда ухожу со страницы»: выключено само; свернули — скрыто, как от H, без завесы, игра с hide=1; окно без фокуса — завеса до нажатия', async ({ page }) => {
    // Прятать вкладку в тесте нечем — шлём то же событие, что браузер
    const leave = () => page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await openLibrary(page);
    await leave();
    await expect(page.locator('.app-container')).not.toHaveClass(/covers-hidden/);
    await openSettings(page, 'Замок и маскировка');
    const toggle = page.locator('.set-toggle', { hasText: 'Прятать, когда ухожу со страницы' });
    await expect(toggle.locator('input')).not.toBeChecked();
    await toggle.click();
    await expect(toggle.locator('input')).toBeChecked();
    // Один переключатель — оба прежних выбора этого устройства
    expect(await page.evaluate(() => [localStorage.getItem('rpg_hide_leave'), localStorage.getItem('rpg_blur_away')])).toEqual(['1', '1']);
    await page.keyboard.press('Escape');
    await leave();
    await expect(page.locator('.app-container')).toHaveClass(/covers-hidden/);
    await expect(page).toHaveTitle('Документы');
    // Вернулись — скрыто, пока сам не покажешь (H), и завесы поверх нет: одно действие, а не два
    await expect(page.locator('.away-veil')).toHaveCount(0);
    await page.keyboard.press('h');
    await expect(page.locator('.app-container')).not.toHaveClass(/covers-hidden/);
    // Окно просто потеряло фокус (вкладка видна) — завеса до первого нажатия, обложки потом снова видны
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect(page.locator('.app-container.away-blur')).toHaveCount(1);
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('.app-container.covers-hidden')).toHaveCount(0);
    // Настройка помнится, и игра открывается скрытой
    await page.reload();
    await expect(page.locator('.library > .game-card').first()).toBeVisible();
    await openGame(page, 'Ember & Frost');
    await page.locator('#modal-play-btn').click();
    await expect(page.locator('.game-frame iframe')).toHaveAttribute('src', /[?&]hide=1/);
    // Такая игра прячется сама (rpg-fixes.js, hide=1): свернули — завесы нет
    await leave();
    await expect(page.locator('.away-veil')).toHaveCount(0);
  });

  test('«Прятать, когда ухожу со страницы»: включён один из прежних ключей — включено всё; игру запустили до того — свернули, и её закрывает завеса', async ({ page }) => {
    const leave = () => page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    // Был включён только прежний «Размывать, когда окно не в фокусе»: переключатель включён, и делает он оба дела
    await page.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('rpg_blur_away', '1'); sessionStorage.setItem('seeded', '1'); } });
    await openLibrary(page);
    await openSettings(page, 'Замок и маскировка');
    await expect(page.locator('.set-toggle', { hasText: 'Прятать, когда ухожу со страницы' }).locator('input')).toBeChecked();
    await page.keyboard.press('Escape');
    await leave();
    await expect(page.locator('.app-container')).toHaveClass(/covers-hidden/);
    await page.keyboard.press('h');
    // Выключили, запустили игру (без hide=1), включили снова — эта игра сама не спрячется
    await page.evaluate(() => { localStorage.setItem('rpg_blur_away', '0'); localStorage.setItem('rpg_hide_leave', '0'); });
    await page.reload();
    await expect(page.locator('.library > .game-card').first()).toBeVisible();
    await openGame(page, 'Ember & Frost');
    await page.locator('#modal-play-btn').click();
    await expect(page.locator('.game-frame iframe')).not.toHaveAttribute('src', /[?&]hide=1/);
    // Другая вкладка этого браузера включила — эта узнаёт по событию storage
    await page.evaluate(() => {
      localStorage.setItem('rpg_blur_away', '1');
      localStorage.setItem('rpg_hide_leave', '1');
      window.dispatchEvent(new StorageEvent('storage', { key: 'rpg_blur_away' }));
    });
    await leave();
    await expect(page.locator('.app-container.away-blur')).toHaveCount(1);
    await expect(page.locator('.away-veil')).toBeVisible();
  });

  test('«Не показывать»: список с названиями, крестик возвращает тег, способ переключается', async ({ page }) => {
    const posted = [];
    let tags = ['sword', 'cow print'];
    let mode = 'hide';
    await page.route(/\/api\/hide-tags$/, (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        posted.push(body);
        if (body.remove) tags = tags.filter((x) => !body.remove.includes(x));
        if (body.mode) mode = body.mode;
      }
      return route.fulfill({ json: { tags, mode, of: Object.fromEntries(tags.map((x) => [x, x])) } });
    });
    await openLibrary(page);
    await openSettings(page, 'Что показывать');
    const section = page.locator('[data-section="not-shown"]');
    // Теги картинок — по-английски (русские слова лишь для поиска), остальные — как записаны
    await expect(section.locator('.hid-list .chip')).toHaveText([/sword/, /cow print/]);
    await section.locator('.hid-list .chip', { hasText: 'sword' }).click();
    await expect(section.locator('.hid-list .chip')).toHaveCount(1);
    await expect(section.getByRole('radio', { name: 'Убирать совсем' })).toHaveAttribute('aria-checked', 'true');
    await section.getByRole('radio', { name: 'Размывать' }).click();
    await expect(section.getByRole('radio', { name: 'Размывать' })).toHaveAttribute('aria-checked', 'true');
    await expect(section.locator('.hid-mode .set-hint')).toContainText('Показать');
    expect(posted).toEqual([{ remove: ['sword'] }, { mode: 'blur' }]);
  });

  // Теги по-английски, но набранное по-русски находит тег картинки по переводу (locales/tags.ru.js): «меч» → sword
  test('«Не показывать»: русское слово находит английский тег в подсказках', async ({ page }) => {
    await page.route(/\/api\/hide-tags$/, (route) => route.fulfill({ json: { tags: [], mode: 'hide', of: {} } }));
    await page.route(/\/api\/hide-tags\/suggest$/, (route) => route.fulfill({ json: { tags: [{ tag: 'sword', n: 3 }, { tag: 'maid', n: 2 }] } }));
    await openLibrary(page);
    await openSettings(page, 'Что показывать');
    const section = page.locator('[data-section="not-shown"]');
    await expect(section.locator('.hid-suggest .chip')).toHaveText([/sword/, /maid/]);
    await section.locator('.hid-add input').fill('меч');
    await expect(section.locator('.hid-suggest .chip')).toHaveText([/^sword/]);
    await section.locator('.hid-add input').fill('горнич');
    await expect(section.locator('.hid-suggest .chip')).toHaveText([/^maid/]);
  });

  test('скрытое из подбора: нечего возвращать — раздела нет; «Вернуть всё» очищает и прячет раздел', async ({ page }) => {
    let count = 2;
    await page.route(/\/api\/recommend\/dismissed/, (route) => {
      if (route.request().method() === 'DELETE') { count = 0; return route.fulfill({ json: { ok: true, dismissed: 0 } }); }
      return route.fulfill({ json: { count } });
    });
    await page.goto('/');
    await openSettings(page, 'Что показывать');
    const part = page.locator('[data-section="dismissed-picks"]');
    await expect(part).toContainText('Скрыто: 2');
    await part.getByRole('button', { name: 'Вернуть всё' }).click();
    await expect(part).toHaveCount(0);
    await expect(page.locator('.toast', { hasText: 'Скрытое снова в подборе' })).toBeVisible();
    expect(count).toBe(0);
  });

  test('«Показать клавиши» открывает окно поверх настроек; Escape возвращает в настройки', async ({ page }) => {
    await openLibrary(page);
    await openSettings(page);
    const show = page.locator('.settings-panel button', { hasText: 'Показать клавиши' });
    await show.click();
    const keys = page.locator('.keys-content');
    await expect(keys).toBeVisible();
    // Поверх: в середине окна клавиш под курсором — само это окно, а не настройки
    const onTop = await keys.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    });
    expect(onTop).toBe(true);
    await page.keyboard.press('Escape');
    await expect(keys).toHaveCount(0);
    await expect(page.locator('.settings-content')).toBeVisible();
    await expect(show).toBeFocused();
  });

  test('скорость разбора картинок: выбор только при включённом разборе, уходит на сервер; не сохранилось — остаётся прежнее', async ({ page }) => {
    // В тестовом окружении моделей нет: состояние строки — как их отдаёт сервер, переключение — через те же запросы
    const analysis = { on: false, state: 'off' };
    const posted = [];
    let fail = false;
    let statusDown = false;
    await page.route(/\/api\/pictures\/status/, (route) => (statusDown ? route.fulfill({ status: 500, json: {} }) : route.fulfill({ json: { state: 'ready', analysis } })));
    await page.route(/\/api\/settings\/options$/, (route) => {
      const body = route.request().postDataJSON();
      posted.push(body);
      if (fail) return route.fulfill({ status: 500, json: { error: 'Не удалось сохранить' } });
      if (body.name === 'picture_analysis') Object.assign(analysis, body.value ? { on: true, state: 'done', speed: 'quiet' } : { on: false, state: 'off', speed: undefined });
      if (body.name === 'picture_speed') analysis.speed = body.value;
      return route.fulfill({ json: { options: {} } });
    });
    await openLibrary(page);
    await openSettings(page, 'Разбор');
    const section = page.locator('[data-section="picture-analysis"]');
    const quiet = section.getByRole('radio', { name: 'Тихо' });
    const fast = section.getByRole('radio', { name: 'Быстро' });
    await expect(section).toContainText('Разбор картинок');
    await expect(section.getByRole('radio')).toHaveCount(0);

    await section.locator('.set-toggle').click();
    await expect(quiet).toHaveAttribute('aria-checked', 'true');
    await expect(fast).toHaveAttribute('aria-checked', 'false');

    await fast.click();
    await expect(fast).toHaveAttribute('aria-checked', 'true');
    await expect(quiet).toHaveAttribute('aria-checked', 'false');
    expect(posted.at(-1)).toEqual({ name: 'picture_speed', value: 'fast' });

    fail = true;
    await quiet.click();
    await expect(page.locator('.toast.show')).toBeVisible();
    await expect(fast).toHaveAttribute('aria-checked', 'true');
    await expect(quiet).toHaveAttribute('aria-checked', 'false');
    expect(posted.at(-1)).toEqual({ name: 'picture_speed', value: 'quiet' });

    // Сохранилось, но статус не прочитался: на экране новое значение, а не прежнее
    fail = false;
    statusDown = true;
    await quiet.click();
    await expect(quiet).toHaveAttribute('aria-checked', 'true');
    await expect(fast).toHaveAttribute('aria-checked', 'false');
    statusDown = false;

    await section.locator('.set-toggle').click();
    await expect(section.getByRole('radio')).toHaveCount(0);
  });

  test('смена пароля: неверный прежний — ошибка; верный — сменён, это устройство остаётся со входом', async ({ page }) => {
    await openLibrary(page);
    await openSettings(page, 'Мой профиль');
    const form = page.locator('[data-section=password]');
    const fields = form.locator('input[type=password]');
    const fill = async (current, next) => {
      await fields.nth(0).fill(current); await fields.nth(1).fill(next); await fields.nth(2).fill(next);
      await form.locator('.set-submit').click();
    };
    await fill('wrong-password', 'next-pass-456');
    await expect(form.locator('.auth-error')).toHaveText('Прежний пароль неверный');

    // Пароль возвращаем в finally: упавшая проверка посреди теста иначе оставила бы владельцу чужой пароль,
    // и все следующие входы (и повтор этого теста) падали бы с 401
    // (верный пароль не помнит и лишней неудачной попытки не тратит: если тест дошёл до конца, finally молчит)
    let restored = false;
    try {
      await fill(USER.password, 'next-pass-456');
      await expect(page.locator('.toast.show')).toContainText('Пароль сменён');
      await expect(fields.nth(0)).toHaveValue('');
      // Это устройство со входом: список игр открывается
      expect((await page.request.get('/api/games')).ok()).toBeTruthy();

      // Вернуть прежний — остальным тестам
      await fill('next-pass-456', USER.password);
      // Тост от первой смены ещё на экране и сам по себе ничего не доказывает: следующий тест входил раньше, чем пароль вернулся. Поля очищает только ответ сервера
      await expect(fields.nth(0)).toHaveValue('');
      await expect(page.locator('.toast.show')).toContainText('Пароль сменён');
      restored = true;
    } finally {
      if (!restored) await page.request.post('/api/account/password', { data: { current: 'next-pass-456', next: USER.password } }).catch(() => {});
    }
  });

  test('ключ ScraperAPI: сохраняется, показывается только хвост, убирается', async ({ page }) => {
    await openLibrary(page);
    await openSettings(page, 'Источники');
    await openRow(page, 'ScraperAPI');
    const box = page.locator('[data-secret="scraper"]');
    await expect(box.locator('.set-status')).toHaveText('Ключ не задан');
    await box.locator('.set-form input').fill('not a key');
    await box.locator('.set-form .set-submit').click();
    await expect(box.locator('.set-form .auth-error')).toContainText('не похоже на ключ');

    await box.locator('.set-form input').fill('abcdef0123456789wxyz');
    await box.locator('.set-form .set-submit').click();
    await expect(box.locator('.set-status')).toHaveText('Ключ сохранён (…wxyz)');

    await box.locator('.set-form button', { hasText: 'Убрать ключ' }).click();
    await page.locator('.confirm-ok').click();
    await expect(box.locator('.set-status')).toHaveText('Ключ не задан');
  });

  test('токен бота, пароль копий — в настройках', async ({ page }) => {
    await openLibrary(page);
    await openSettings(page, 'Уведомления');
    const tg = page.locator('[data-secret="telegram"]');
    await tg.locator('.set-form input').fill('not-a-token');
    await tg.locator('.set-form .set-submit').click();
    await expect(tg.locator('.auth-error')).toContainText('не похоже на токен');

    await openSettingsTab(page, 'Копии');
    const backup = page.locator('[data-secret="backup"]');
    await expect(backup.locator('input')).toHaveAttribute('type', 'password');
    await backup.locator('.set-form input').fill('long-enough-pass');
    await backup.locator('.set-form .set-submit').click();
    await expect(backup.locator('.set-status')).toHaveText('Пароль сохранён');
    await backup.locator('.set-form button', { hasText: 'Убрать пароль' }).click();
    await page.locator('.confirm-ok').click();
    await expect(backup.locator('.set-status')).toContainText('Пароль не задан');
  });

  test('параметры из .env — и на сайте: порог места сохраняется и возвращается; помощник обновлений; что только на сервере', async ({ page }) => {
    await openLibrary(page);
    await openSettings(page, 'Уведомления');
    // Без бота порог ничего не делает — поля нет
    await expect(page.locator('[data-option="disk_warn_gb"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.route(/\/api\/settings(\/options)?$/, async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), telegram: { set: true } } });
    });
    await openSettings(page, 'Уведомления');
    const disk = page.locator('[data-option="disk_warn_gb"]');
    await expect(disk.locator('input')).toHaveAttribute('placeholder', '10');
    await disk.locator('input').fill('25');
    await disk.locator('button', { hasText: 'Сохранить' }).click();
    await expect(page.locator('.toast.show')).toContainText('Сохранено');
    await expect(disk.locator('input')).toHaveAttribute('placeholder', '25');
    await disk.locator('button', { hasText: 'Вернуть 10' }).click();
    await expect(disk.locator('input')).toHaveAttribute('placeholder', '10');

    await openSettingsTab(page, 'О программе');
    await openRow(page, 'Помощник обновлений');
    const helper = page.locator('[data-secret="updater"]');
    await helper.locator('input[type=url]').fill('http://mimikin-update:8080/v1/update');
    await helper.locator('input[type=password]').fill('secret-token');
    await helper.locator('button', { hasText: 'Сохранить' }).click();
    await expect(helper.locator('.set-status')).toHaveText('Помощник подключён');
    await helper.locator('button', { hasText: 'Убрать' }).click();
    await page.locator('.confirm-ok').click();
    await expect(helper.locator('.set-status')).toHaveText('Не подключён, вместо кнопки команда');

    await page.locator('.set-server summary').click();
    await expect(page.locator('.set-server')).toContainText('SECRETS_KEY');
    await expect(page.locator('.set-server')).toContainText('GAME_ISOLATION');
  });

  test('любимые теги: выбираются в «Что показывать», в окне игры идут первыми с сердцем, убираются', async ({ page }) => {
    await openLibrary(page);
    await openSettings(page, 'Что показывать');
    const box = page.locator('[data-section="favorites"]');
    await box.locator('.picker-btn').click();
    await page.locator('.picker-search').fill('fantasy');
    await page.locator('.picker-opt', { hasText: /^fantasy$/ }).click();
    await expect(box.locator('.fav-chips .chip')).toHaveText(['fantasy']);
    // Вместо «×» в чипе значок (рядом с сердцем): два svg
    await expect(box.locator('.fav-chips .chip svg')).toHaveCount(2);
    expect((await (await page.request.get('/api/settings/favorite-tags')).json()).tags).toEqual(['fantasy']);
    await page.keyboard.press('Escape');

    // Starfall Inn: теги «2d game, cozy, fantasy, management» — «fantasy» первым и с сердцем
    await openGame(page, 'Starfall Inn');
    await expect(page.locator('.modal-tags .tag-link').first()).toHaveText('fantasy');
    await expect(page.locator('.modal-tags .tag-fav')).toHaveCount(1);
    await page.keyboard.press('Escape');

    await openSettings(page, 'Что показывать');
    await page.locator('[data-section="favorites"] .fav-chips .chip').click();
    await expect(page.locator('[data-section="favorites"] .fav-chips')).toHaveCount(0);
    expect((await (await page.request.get('/api/settings/favorite-tags')).json()).tags).toEqual([]);
  });

  test('«О программе»: знак, версия; вышла новая — мимик у вкладки, что нового и команда; с помощником — кнопка', async ({ page }) => {
    let how = 'image';
    let asked = 0;
    await page.route(/\/api\/settings\/update(\?fresh=1)?$/, (route) => {
      if (route.request().method() === 'POST') { asked++; return route.fulfill({ json: { started: true } }); }
      return route.fulfill({ json: { current: '7.0.0', latest: '7.1', newer: true, how, image: 'ghcr.io/me/rpg-library', notes: ['Seedbox in Settings'], url: 'https://example.org/cl', checkedAt: Date.now() } });
    });
    // Задач с ошибкой нет: ошибка была бы важнее новой версии в строке под «Состоянием»
    await page.route(/\/api\/settings\/jobs$/, (route) => route.fulfill({ json: { now: Date.now(), keepDays: 30, jobs: [], polls: [], totals: { running: 0, error: 0, runs: 0 } } }));
    await openLibrary(page);
    await openSettings(page);
    // «О программе» — часть «Состояния»: мимик новой версии и строка о ней — у «Состояния», видно сразу, без раскрытия
    await expect(page.locator('.settings-tab', { hasText: 'Состояние' }).locator('.settings-tab-new')).toBeVisible();
    await expect(page.locator('.settings-tab', { hasText: 'Состояние' }).locator('.settings-tab-state')).toHaveText('Вышла версия 7.1');
    await openSettingsTab(page, 'О программе');
    await expect(page.locator('.set-about-brand')).toContainText('Mimikin');
    await expect(page.locator('.set-about-brand svg')).toBeVisible();
    await expect(page.locator('.settings-panel')).toContainText(/Версия \d+\.\d+\.\d+/);
    const box = page.locator('.set-update');
    await expect(box.locator('.set-update-title')).toHaveText('Вышла версия 7.1');
    await expect(box.locator('.set-update-notes li')).toHaveText(['Seedbox in Settings']);
    await expect(box.locator('code')).toHaveText('docker pull ghcr.io/me/rpg-library:latest');
    // С помощником обновлений — кнопка; нажали — сервер получил просьбу, страница ждёт новую версию
    how = 'button';
    await openSettingsTab(page, 'Вид и игра');
    await page.keyboard.press('Escape');
    await openSettings(page, 'О программе');
    await box.locator('button', { hasText: 'Обновить' }).click();
    await expect.poll(() => asked).toBe(1);
    await expect(box).toContainText('Страница перезагрузится сама');
  });

  test('строки служб: работает ли, сколько осталось и когда обновится; где остаток посчитан библиотекой — так и сказано', async ({ page }) => {
    let fresh = 0;
    await page.route(/\/api\/settings\/services(\?fresh=1)?$/, (route) => {
      if (route.request().url().includes('fresh=1')) fresh++;
      return route.fulfill({ json: { at: Date.now(), services: {
        // После «Проверить сейчас» DeepL отказывает, хотя его счётчик полный
        deepl: fresh ? { key: true, ok: true, unit: 'chars', used: 0, limit: 1000000, left: 1000000, exhausted: true, resetAt: null, from: 'service' }
          : { key: true, ok: true, unit: 'chars', used: 212948, limit: 1000000, left: 787052, resetAt: null, from: 'service' },
        microsoft: { key: true, ok: null, unit: 'chars', used: 1500, limit: 2000000, left: 1998500, resetAt: Date.UTC(2026, 10, 1), from: 'local' },
        google: { key: false }, libre: { key: false },
        scraper: { key: true, ok: false, today: { used: 3, limit: 30 } },
        telegram: { key: false },
        // Нейросеть: сначала DeepSeek — счёт и $ месяца; после «Проверить сейчас» — служба без цены, кончились деньги (402)
        llm: fresh ? { key: true, ok: null, unit: 'usd', balance: null, usd: null, chars: 233185, exhausted: true, from: 'local' }
          : { key: true, ok: true, unit: 'usd', balance: { total: 4.58, currency: 'USD' }, usd: 0.42, chars: 233185, exhausted: false, from: 'local' },
      } } });
    });
    // Ключей в демо нет — состояние «подключено» берём из настроек
    await page.route(/\/api\/settings$/, async (route) => {
      const real = await (await route.fetch()).json();
      route.fulfill({ json: { ...real, deepl: { set: true, tail: 'ab:fx' }, microsoft: { set: true, tail: 'west' }, scraper: { set: true, tail: 'wxyz' }, llm: { set: true, tail: 'cdef' } } });
    });
    await openLibrary(page);
    await openSettings(page, 'Перевод');
    // Вкладка начинается с заголовка, а не с абзаца в пять строк
    await expect(page.locator('.settings-panel .set-title').first()).toHaveText('Службы перевода');
    const rows = page.locator('.svc-item');
    await expect(rows).toHaveCount(5);
    // Строка — по названию службы: в описаниях есть и чужие имена («после DeepL и нейросети»)
    const row = (name) => rows.filter({ has: page.locator('.svc-item-name', { hasText: name }) });
    const deepl = row('DeepL');
    await expect(deepl.locator('.svc-item-state')).toHaveText('Подключено');
    // Даты обновления DeepL не назвал — не обещаем её: ни в строке, ни в форме ключа
    await expect(deepl.locator('.svc-item-quota')).toHaveText(/^осталось 787\s052 из 1\s000\s000 знаков$/);
    await openRow(page, 'DeepL');
    await expect(deepl).toContainText('Есть бесплатный тариф');
    await expect(deepl).not.toContainText('месяц');
    const ms = row('Microsoft');
    await expect(ms).toContainText('по подсчёту библиотеки');
    await expect(ms).toContainText('обновится 1 ноября');
    await expect(row('Google').locator('.svc-item-state')).toHaveText('Не настроено');
    // Нейросеть: место в очереди — как есть, по языку
    const llm = row('Нейросеть');
    await expect(llm.locator('.svc-item-desc')).toHaveText('Понимает сцену целиком. Первая для русского; для английского и немецкого — после DeepL');
    // Лимита месяца у неё нет: что на счёте (говорит DeepSeek) и $ месяца по подсчёту библиотеки
    await expect(llm.locator('.svc-item-state')).toHaveText('Подключено');
    await expect(llm.locator('.svc-item-quota')).toHaveText('на счёте $4,58, в этом месяце потрачено около 42 ¢ по подсчёту библиотеки');
    await page.locator('.svc-toolbar button', { hasText: 'Проверить сейчас' }).click();
    await expect.poll(() => fresh).toBe(1);
    // DeepL отказывает при полном счётчике: не «осталось 1 000 000», а почему не переводит
    await expect(deepl.locator('.svc-item-state')).toHaveText('Лимит исчерпан');
    await expect(deepl.locator('.svc-item-quota')).toHaveText('знаки тарифа кончились, хотя счётчик показывает остаток; проверка раз в час');
    // Цены службы не знаем — знаки месяца; деньги кончились — «нет денег», а не «лимит исчерпан»
    await expect(llm.locator('.svc-item-quota')).toHaveText(/^в этом месяце отправлено 233\s185 знаков$/);
    await expect(llm.locator('.svc-item-state')).toHaveText('Нет денег на счёте');

    await openSettingsTab(page, 'Источники');
    const scraper = page.locator('.svc-item', { hasText: 'ScraperAPI' });
    await expect(scraper.locator('.svc-item-state')).toHaveText('Не принимает ключ');
    await openRow(page, 'ScraperAPI');
    await expect(scraper).toContainText('сегодня: 3 из 30');
  });

  test('«Проверить модель»: строка службы — сколько подходит; подсказка и поле другой модели; ход камнями; итог таблицей', async ({ page }) => {
    const saved = { model: 'qwen3:14b', deepseek: false };
    const totals = { sec: 52.1, requests: 10, prompt: 14200, completion: 1900, cached: 0, tps: 36, usd: null, usdFrom: null };
    const at = Date.UTC(2026, 10, 13, 12, 0);
    // Прошлый итог сохранённой модели и итог другой, вписанной в «Модель»
    const before = { v: 1, at, lang: 'ru', model: { asked: 'qwen3:14b', reported: 'qwen3:14b' }, partial: false, totals, groups: [
      { id: 'translate', verdict: 'ok', reasons: [{ code: 'passed', n: 6, of: 6 }], sec: 6 },
      { id: 'short', verdict: 'weak', reasons: [{ code: 'format', n: 1, of: 2 }], sec: 4 },
      { id: 'names', verdict: 'skip', reasons: [{ code: 'no_thinking' }], sec: 0 },
    ] };
    const result = { v: 1, at, lang: 'ru', model: { asked: 'vendor/other:free', reported: 'vendor/other-0611' }, partial: false, totals, groups: [
      { id: 'translate', verdict: 'ok', reasons: [{ code: 'passed', n: 6, of: 6 }], sec: 7.2 },
      { id: 'short', verdict: 'bad', reasons: [{ code: 'script', n: 2, of: 2 }], sec: 3.1 },
      { id: 'ask', verdict: 'weak', reasons: [{ code: 'slow', sec: 41.5 }], sec: 41.5 },
      { id: 'names', verdict: 'skip', reasons: [{ code: 'no_thinking' }], sec: 0 },
    ] };
    // Сервер: до нажатия — прошлый итог; POST — проверка пошла; после него один ответ «идёт», дальше итог вписанной модели
    let posted = null;
    let after = 0;
    const models = [];
    await page.route(/\/api\/settings\/llm\/test(\?.*)?$/, (route) => {
      const req = route.request();
      if (req.method() === 'POST') {
        posted = req.postDataJSON();
        return route.fulfill({ status: 202, json: { state: 'running', done: 0, total: 11, task: 'translate', model: posted.model, saved, result: null } });
      }
      // Без ?model= сервер отдаёт итог сохранённой модели, с ним — вписанной
      const asked = new URL(req.url()).searchParams.get('model');
      if (!posted || !asked) return route.fulfill({ json: { state: 'idle', saved, result: before } });
      models.push(asked);
      return route.fulfill({ json: ++after < 2 ? { state: 'running', done: 3, total: 11, task: 'short', model: posted.model, saved, result: null } : { state: 'idle', saved, result } });
    });
    await page.route(/\/api\/settings$/, async (route) => {
      const real = await (await route.fetch()).json();
      route.fulfill({ json: { ...real, llm: { set: true, tail: ':14b' } } });
    });
    await openLibrary(page);
    await openSettings(page, 'Перевод');
    // Без раскрытия: из проверенных задач сколько подходит (непроверенные не в счёт)
    const llmRow = page.locator('.svc-item', { has: page.locator('.svc-item-name', { hasText: /^Нейросеть/ }) });
    await expect(llmRow.locator('.svc-item-quota')).toHaveText('проверка: подходит для 1 из 2');
    // Ключ и проверка модели — на своей вкладке; в «Переводе» у строки только ссылка на неё
    await openRow(page, 'Нейросеть \\(DeepSeek и другие\\)');
    await expect(page.locator('[data-secret="llm"]')).toHaveCount(0);
    await page.locator('.svc-item-body .meta-status-btn', { hasText: 'Открыть «Нейросеть»' }).click();
    await expect(page.locator('.settings-tab.active')).toContainText('Нейросеть');
    const box = page.locator('[data-section="llm-check"]');
    await expect(box.locator('.llmc-title')).toHaveText('Проверить модель');
    await box.locator('.help-mark').click();
    await expect(box).toContainText('Своей модели нужна видеокарта. Gemma 4 31B на 24 ГБ');
    await expect(box.locator('.llmc-row[data-group="short"] .llmc-why')).toHaveText('ответ не в нужном виде: 1 из 2');
    const field = box.locator('input');
    await expect(field).toHaveAttribute('placeholder', 'qwen3:14b');
    await field.fill('vendor/other:free');
    await box.locator('button', { hasText: 'Проверить модель' }).click();
    await expect.poll(() => posted).toEqual({ model: 'vendor/other:free', lang: 'ru' });
    // Идёт: по камню на задачу, готовые горят; кнопка ждёт
    await expect(box.locator('.llmc-gems i')).toHaveCount(11);
    await expect(box.locator('.llmc-run')).toContainText('Проверяю vendor/other:free: готово 3 из 11, сейчас — Короткие названия в меню');
    await expect(box.locator('.llmc-gems i.done')).toHaveCount(3);
    await expect(box.locator('button[type="submit"]')).toBeDisabled();
    // Итог — вписанной модели, строками: итог словом, почему и сколько секунд
    await expect(box.locator('.llmc-row[data-group]')).toHaveCount(4, { timeout: 10000 });
    expect(models.every((m) => m === 'vendor/other:free')).toBe(true);
    const row = (id) => box.locator(`.llmc-row[data-group="${id}"]`);
    await expect(row('translate').locator('.llmc-chip')).toHaveText('подходит');
    await expect(row('translate').locator('.llmc-why')).toHaveText('верно 6 из 6');
    await expect(row('short').locator('.llmc-chip')).toHaveText('не подходит');
    await expect(row('short').locator('.llmc-why')).toHaveText('оставила японский или ответила не на том языке: 2 из 2');
    await expect(row('ask').locator('.llmc-chip')).toHaveText('слабо');
    await expect(row('ask').locator('.llmc-sec')).toHaveText('41,5 с');
    await expect(row('names').locator('.llmc-chip')).toHaveText('не проверено');
    await expect(row('names').locator('.llmc-sec')).toHaveText('');
    await expect(box).toContainText('vendor/other:free (служба называет её vendor/other-0611), проверена 13 ноября');
    await expect(box).toContainText(/Вся проверка — 52,1 с, 10 запросов: 14\s200 токенов в запросах и 1\s900 в ответах, 36 токенов ответа в секунду\. Цену служба не называет/);
    // Строка службы в «Переводе» — про сохранённую модель: итог другой туда не попадает
    await openSettingsTab(page, 'Перевод');
    await expect(llmRow.locator('.svc-item-quota')).toHaveText('проверка: подходит для 1 из 2');
  });

  test('словарь терминов в «Переводе»: слово из переведённых игр — с числом игр, остальные — стандартные; язык переключается', async ({ page }) => {
    await page.route('**/api/games/translation/terms', (route) => route.fulfill({ json: {
      games: { ru: 17, en: 50, de: 0 },
      terms: [
        { ja: '逃げる', ru: { text: 'Побег', votes: 8, total: 14 }, en: { text: 'Escape', votes: 35, total: 48 }, de: { text: 'Fliehen' } },
        { ja: '戦う', ru: { text: 'Сражаться' }, en: { text: 'Fight', votes: 43, total: 49 }, de: { text: 'Kämpfen' } },
      ],
    } }));
    await openLibrary(page);
    await openSettings(page, 'Перевод');
    const terms = page.locator('.set-terms');
    await terms.locator('summary').click();
    await expect(terms).toContainText('Переведённых игр на этом языке: 17. Из них взято слов: 1.');
    await expect(terms.locator('.set-terms-list li').first()).toContainText('Побег');
    await expect(terms.locator('.set-terms-list li').first()).toContainText('8 из 14 игр');
    await expect(terms.locator('.set-terms-list li').nth(1)).toContainText('стандартный');
    await terms.locator('.chip', { hasText: 'Deutsch' }).click();
    await expect(terms).toContainText('Переведённых игр на этом языке в библиотеке нет');
    await expect(terms.locator('.set-terms-list li').first()).toContainText('Fliehen');
  });
  test('словарь терминов в «Переводе»: правка слова для всех игр и «Вернуть»; набор свёрнут, не проверенное помечено', async ({ page }) => {
    const sent = [];
    let own = false;
    const report = () => ({
      games: { ru: 17, en: 50, de: 0 },
      terms: [{ ja: '逃げる', ru: own ? { text: 'Бегство', own: true } : { text: 'Побег', votes: 8, total: 14 }, en: { text: 'Escape' }, de: { text: 'Fliehen' } }],
      packs: [{ id: 'jrpg', title: { ru: 'Слова JRPG', en: 'JRPG words', de: 'JRPG-Wörter' }, unchecked: ['de'], terms: [
        { ja: '勇者', kind: 'class', menu: false, ru: { text: 'Герой' }, en: { text: 'Hero' }, de: { text: 'Held', check: true } },
      ] }],
    });
    await page.route('**/api/games/translation/terms', async (route) => {
      if (route.request().method() === 'PUT') {
        const b = route.request().postDataJSON();
        sent.push(b);
        own = b.text !== '';
      }
      return route.fulfill({ json: report() });
    });
    await openLibrary(page);
    await openSettings(page, 'Перевод');
    const terms = page.locator('.set-terms').first();
    await terms.locator('summary').first().click();
    const row = terms.locator('.set-terms-list').first().locator('li').first();
    await row.locator('button', { hasText: 'Править' }).click();
    await expect(row.locator('button', { hasText: 'Сохранить' })).toBeDisabled();
    await row.locator('.set-terms-input').fill('Бегство');
    await row.locator('button', { hasText: 'Сохранить' }).click();
    await expect(row).toContainText('Бегство');
    await expect(row).toContainText('ваше');
    expect(sent).toEqual([{ lang: 'ru', src: '逃げる', text: 'Бегство' }]);
    await row.locator('button', { hasText: 'Вернуть' }).click();
    await expect(row).toContainText('8 из 14 игр');
    expect(sent.at(-1)).toEqual({ lang: 'ru', src: '逃げる', text: '' });
    // Набор слов — свёрнутой группой, у непроверенного перевода пометка
    const pack = terms.locator('.set-terms-pack');
    await expect(pack).toContainText('Слова JRPG');
    await expect(pack).not.toHaveAttribute('open', '');
    await terms.locator('.chip', { hasText: 'Deutsch' }).click();
    await pack.locator('summary').click();
    await expect(pack.locator('li').first()).toContainText('Held');
    await expect(pack.locator('li').first()).toContainText('не проверено');
  });
  // Оглавление и раздел стоят в окне, листается один раздел: заголовок окна и крестик на месте, а новый раздел открывается с начала
  test('оглавление помещается в окно, на низком экране листается само; листается один раздел, крестик на месте, новый раздел — с начала', async ({ page }) => {
    await openLibrary(page);
    for (const height of [900, 720]) {
      await page.setViewportSize({ width: 1280, height });
      await openSettings(page, 'О программе');
      await expect(page.locator('.settings-tab.active')).toHaveText(/Состояние/);
      const m = await page.evaluate(() => {
        const win = document.querySelector('.settings-content');
        const rail = document.querySelector('.set-rail');
        const last = [...rail.querySelectorAll('.settings-tab')].at(-1).getBoundingClientRect();
        return { win: win.scrollHeight - win.clientHeight, rail: rail.scrollHeight - rail.clientHeight, gap: win.getBoundingClientRect().bottom - last.bottom };
      });
      // Окно не листается никогда. Обе части оглавления раскрыты: на обычном экране оно целиком на виду, на низком листается само,
      // а выбранный раздел — на виду
      expect(m.win, `1280×${height}`).toBe(0);
      if (height === 900) {
        expect(m.rail, `1280×${height}`).toBe(0);
        expect(m.gap, `1280×${height}`).toBeGreaterThanOrEqual(20);
      } else await expect(page.locator('.settings-tab.active')).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Escape');
      await expect(page.locator('.settings-content')).toHaveCount(0);
    }
    // Окно растёт с экраном, но не больше 1120×820
    for (const [w, h, want] of [[1280, 800, { w: 1120, h: 704 }], [1920, 1080, { w: 1120, h: 820 }]]) {
      await page.setViewportSize({ width: w, height: h });
      await openSettings(page);
      const box = await page.locator('.settings-content').boundingBox();
      expect({ w: Math.round(box.width), h: Math.round(box.height) }, `${w}×${h}`).toEqual(want);
      await page.keyboard.press('Escape');
    }
  });
  test('длинный раздел листается сам: крестик на месте; другой раздел открывается с начала', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    await openLibrary(page);
    await openSettings(page, 'Копии');
    const pane = page.locator('.set-pane');
    const close = page.locator('.settings-content .modal-close');
    const at = await close.boundingBox();
    await pane.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    expect(await pane.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    expect(await close.boundingBox()).toEqual(at);
    expect(await page.locator('.settings-content').evaluate((el) => el.scrollTop)).toBe(0);
    await openSettingsTab(page, 'Источники');
    expect(await pane.evaluate((el) => el.scrollTop)).toBe(0);
  });
  test('оглавление: ничего не подключено — подписи нет вместо «0 из 5»; подключили — счётчик', async ({ page }) => {
    const off = Object.fromEntries(['scraper', 'deepl', 'microsoft', 'google', 'libre', 'llm', 'myjd', 'seedbox', 'telegram'].map((k) => [k, { set: false }]));
    await page.route(/\/api\/settings$/, async (route) => {
      const res = await route.fetch();
      await route.fulfill({ json: { ...(await res.json()), ...off, deepl: { set: true, tail: 'ab:fx' } } });
    });
    await page.route(/\/api\/settings\/seedbox$/, (route) => route.fulfill({ json: { set: false } }));
    await openLibrary(page);
    await openSettings(page);
    const state = (name) => page.locator('.settings-tab', { hasText: name }).locator('.settings-tab-state');
    await openSettingsTab(page, 'Источники');
    await expect(state('Источники')).toHaveCount(0);
    await expect(state('Перевод')).toHaveText('1 из 5 служб');
    // «Связь» — загрузки, Telegram и сеть для игры вместе: ничего не подключено — строки нет, хотя свой STUN может работать
    await openSettingsTab(page, 'Связь');
    await expect(state('Связь')).toHaveCount(0);
  });
  test('оглавление: под названием раздела — состояние; ошибка Seedbox видна сразу, счётчик служб тоже', async ({ page }) => {
    // Задан Seedbox, и сервер говорит «не пустил»: красная строка в оглавлении
    await page.route(/\/api\/settings$/, async (route) => {
      const res = await route.fetch();
      const d = await res.json();
      await route.fulfill({ json: { ...d, seedbox: { set: true, fromEnv: false, tail: '…1234' }, scraper: { set: true, fromEnv: true } } });
    });
    await page.route(/\/api\/settings\/seedbox$/, (route) => route.fulfill({ json: { set: true, host: 'box', error: 'Сервер не пустил' } }));
    await openLibrary(page);
    await openSettings(page);
    const state = (name) => page.locator('.settings-tab', { hasText: name }).locator('.settings-tab-state');
    // Язык строкой состояния не пишем: он виден по самому интерфейсу
    await expect(state('Вид и игра')).toHaveCount(0);
    await expect(state('Мой профиль')).toHaveText(/главный администратор/);
    // Обычное состояние справа, под названием раздела, не повторяется; то, что требует внимания, — видно и там
    const paneState = page.locator('.set-pane-head .set-pane-state');
    await openSettingsTab(page, 'Мой профиль');
    await expect(paneState).toHaveCount(0);
    await openSettingsTab(page, 'Связь');
    await expect(paneState).toHaveText('Ошибка у Seedbox');
    // Оглавление раскрыто целиком: ошибка Seedbox — красная строка под «Связью» видна, не открывая раздел
    await expect(state('Связь')).toHaveText('Ошибка у Seedbox');
    await expect(state('Связь')).toHaveClass(/bad/);
    await openSettingsTab(page, 'Источники');
    // Служба с ключом одна — ScraperAPI, и она задана
    await expect(state('Источники')).toHaveText('1 из 1 подключены');
    // У строки службы — наш знак состояния, а не квадратик-галочка; стрелка справа — строка раскрывается
    await expect(page.locator('.svc-item', { hasText: 'ScraperAPI' }).first().locator('.svc-gem')).toBeVisible();
    await expect(page.locator('.svc-item', { hasText: 'ScraperAPI' }).first().locator('.svc-item-chev')).toBeVisible();
    // Корзина — часть «Копий»: сколько в ней игр, видно в самой части
    await openSettingsTab(page, 'Корзина');
    await expect(page.locator('.settings-panel .set-part + .set-section')).toContainText(/Удалённые игры будут лежать здесь|В корзине: \d+/);
  });
  test('«Найти настройку»: находит строку в другом разделе, ведёт к ней и подсвечивает; Escape стирает запрос, не окно', async ({ page }) => {
    await openLibrary(page);
    await openSettings(page);
    const find = page.locator('.set-top .set-find-input');
    await find.fill('ухожу');
    await expect(page.locator('.set-hits-count')).toHaveText(/Найдено: \d+/);
    await expect(page.locator('.set-hit.first .set-hit-name')).toContainText('Прятать, когда ухожу со страницы');
    await expect(page.locator('.set-hit.first .set-hit-where')).toHaveText('Моё, Замок и маскировка');
    // Escape — сначала запрос, окно остаётся
    await find.press('Escape');
    await expect(find).toHaveValue('');
    await expect(page.locator('.settings-content')).toBeVisible();
    await find.fill('ухожу');
    await find.press('Enter');
    await expect(page.locator('.settings-tab.active')).toContainText('Замок и маскировка');
    await expect(page.locator('.set-toggle.set-found', { hasText: 'Прятать, когда ухожу со страницы' })).toBeVisible();
    // Строка в свёрнутом «Для проверки» («О программе» — часть «Состояния»): поиск раскрывает блок и подсвечивает её
    await find.fill('свои устройства');
    await expect(page.locator('.set-hit.first .set-hit-where')).toHaveText('Сервер, Состояние, О программе');
    await find.press('Enter');
    await expect(page.locator('.settings-tab.active')).toContainText('Состояние');
    await expect(page.locator('details[data-section="checks"]')).toHaveAttribute('open', '');
    await expect(page.locator('.set-toggle.set-found', { hasText: 'Видеть и свои устройства' })).toBeVisible();
    // Название части ведёт к её заголовку; «Всегда запрещено» поиск раскрывает. Список копий над «Корзиной» приходит позже
    // прокрутки и раздвигает страницу: «Корзина» всё равно на экране
    await page.route('**/api/backup/copies', async (route) => { await new Promise((ok) => setTimeout(ok, 600)); await route.fallback(); });
    await find.fill('корзина');
    await expect(page.locator('.set-hit.first .set-hit-where')).toHaveText('Сервер, Копии');
    await find.press('Enter');
    await expect(page.locator('.settings-tab.active')).toContainText('Копии');
    await expect(page.locator('.settings-panel')).toContainText('Делать копию раз в сутки');
    await expect(page.locator('.set-part.set-found', { hasText: 'Корзина' })).toBeInViewport();
    await find.fill('запретные темы');
    await find.press('Enter');
    await expect(page.locator('.settings-tab.active')).toContainText('Что показывать');
    await expect(page.locator('details.blk-always')).toHaveAttribute('open', '');
    await expect(page.locator('details.blk-always > summary.set-found')).toBeVisible();
    // Слова нет ни в одной настройке
    await find.fill('zzzqq');
    await expect(page.locator('.set-hits-count')).toHaveText('Такой настройки нет. Попробуйте другое слово.');
  });

  test('«Найти настройку»: человек листает сам — страница не возвращается к найденной строке, когда блоки выше догрузились', async ({ page }) => {
    let answer;
    const waits = new Promise((ok) => { answer = ok; });
    await page.route('**/api/backup/copies', async (route) => { await waits; await route.fallback(); });
    await openLibrary(page);
    await openSettings(page);
    const find = page.locator('.set-top .set-find-input');
    await find.fill('корзина');
    await find.press('Enter');
    await expect(page.locator('.set-part.set-found', { hasText: 'Корзина' })).toBeVisible();
    const pane = page.locator('.set-pane');
    await pane.hover();
    await page.mouse.wheel(0, -2000);
    const tall = await pane.evaluate((el) => el.scrollHeight);
    answer();
    await expect(page.locator('.settings-panel')).toContainText('Делать копию раз в сутки');
    expect(await pane.evaluate((el) => el.scrollHeight)).toBeGreaterThan(tall);
    // Подсветка держится 2,6 с — всё это время страница стоит, где её оставили
    await expect(page.locator('.set-found')).toHaveCount(0);
    expect(await pane.evaluate((el) => el.scrollTop)).toBe(0);
  });
});
