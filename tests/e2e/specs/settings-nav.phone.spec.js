import { test, expect, openLibrary, menu } from '../fixtures.js';

// «Настройки» на телефоне — список с переходом (SettingsModal, вид phone и land): туда и обратно, жест «назад» и Escape,
// человек (не владелец), ссылки на раздел, телефон лёжа
const row = (page, key) => page.locator(`.settings-row[data-key="${key}"]`);
const head = (page) => page.locator('.settings-head-title');
const win = (page) => page.locator('.settings-main');
const scrollTop = (loc) => loc.evaluate((el) => el.scrollTop);

test.describe('настройки на телефоне: список с переходом', () => {
  test('список → раздел → «‹ Настройки»: список там же, где был, строка раздела отмечена ненадолго и в фокусе', async ({ page }) => {
    await openLibrary(page);
    await menu(page, 'Настройки');
    await expect(page.locator('.settings-nav')).toBeVisible();
    // Строку «Нейросеть» подводим на экран: к невидимой список после возврата сам бы прокрутился (так и задумано)
    await row(page, 'llm').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const before = await scrollTop(win(page));
    expect(before).toBeGreaterThan(60);
    await row(page, 'llm').tap();
    // Раздел своим экраном, с начала; фокус — на его названии
    await expect(head(page)).toHaveText('Нейросеть');
    await expect(head(page)).toBeFocused();
    expect(await scrollTop(win(page))).toBe(0);
    await expect(page.locator('.settings-nav')).toHaveCount(0);
    // «Нейросеть (DeepSeek и другие)» сразу под «Нейросетью» не повторяется: первый заголовок короче, «?» при нём
    await expect(page.locator('[data-secret="llm"] .set-title')).toHaveText('Служба и ключ');
    await expect(page.locator('[data-secret="llm"] .set-title .help-mark')).toBeVisible();
    await page.locator('.settings-back').tap();
    await expect(page.locator('.settings-nav')).toBeVisible();
    expect(Math.abs((await scrollTop(win(page))) - before)).toBeLessThan(2);
    await expect(row(page, 'llm')).toHaveClass(/came/);
    await expect(row(page, 'llm')).toBeFocused();
    // Отметка «откуда вернулись» гаснет сама: это не «выбрано»
    await expect(row(page, 'llm')).not.toHaveClass(/came/, { timeout: 4000 });
  });

  test('переход: раздел приезжает справа, назад список слева; «уменьшить движение» — только проявление', async ({ page }) => {
    // В тестах движение по умолчанию уменьшено: сдвиг проверяем при обычном
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await openLibrary(page);
    await menu(page, 'Настройки');
    await expect(page.locator('.settings-nav')).toBeVisible();
    // Окно, открытое списком, ничего не двигает: переход — только после нажатия
    await expect(win(page)).not.toHaveClass(/slide-/);
    const anim = () => page.locator('.settings-main > .settings-body').evaluate((el) => getComputedStyle(el).animationName);
    await row(page, 'look').tap();
    await expect(win(page)).toHaveClass(/slide-in/);
    expect(await anim()).toBe('settings-slide-in');
    await page.locator('.settings-back').tap();
    await expect(win(page)).toHaveClass(/slide-back/);
    expect(await anim()).toBe('settings-slide-back');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await anim()).toBe('settings-slide-fade');
  });

  test('двойное нажатие по строке: второе не срабатывает в открывшемся разделе, нажатие в другом месте проходит', async ({ page }) => {
    await openLibrary(page);
    await menu(page, 'Настройки');
    // Строку «Вид и игра» подводим так, чтобы после открытия под пальцем оказались кнопки языка: где они, берём из пробного
    // открытия (над ними теперь строка про это устройство, высота зависит от текста и языка)
    await row(page, 'look').tap();
    const lb = await page.locator('.settings-panel .set-choice-btn').first().boundingBox();
    const target = lb.y + lb.height / 2;
    await page.locator('.settings-back').tap();
    await expect(page.locator('.settings-nav')).toBeVisible();
    await win(page).evaluate((el, y) => {
      const r = el.querySelector('.settings-row[data-key="look"]').getBoundingClientRect();
      el.scrollTop += r.top + r.height / 2 - y;
    }, target);
    const b = await row(page, 'look').boundingBox();
    const at = [b.x + b.width / 2, b.y + b.height / 2];
    // Как у человека: второе нажатие через 140 мс в то же место
    await page.touchscreen.tap(...at);
    await page.waitForTimeout(140);
    await page.touchscreen.tap(...at);
    await expect(head(page)).toHaveText('Вид и игра');
    // Под пальцем теперь кнопка раздела — без защиты второе нажатие пришлось бы в неё
    expect(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.settings-panel button'), at)).toBe(true);
    await expect(page.locator('.settings-panel [role="radiogroup"]').first().locator('[aria-checked="true"]')).toHaveText('Русский');
    // Сразу за открытием, но в другом месте — обычное нажатие
    await page.locator('.settings-back').tap();
    await expect(page.locator('.settings-nav')).toBeVisible();
  });

  test('Escape и жест «назад» сначала закрывают раздел, окно — следующим', async ({ page }) => {
    await openLibrary(page);
    await menu(page, 'Настройки');
    await row(page, 'backup').tap();
    await expect(head(page)).toHaveText('Копии');
    // «Корзина» — часть «Копий». Пустая: под заголовком части ни второго заголовка, ни повторного «пусто» — одна тихая строка
    const trash = page.locator('.settings-panel .set-part', { hasText: 'Корзина' }).locator('+ .set-section');
    await expect(trash.locator('.set-title')).toHaveCount(0);
    await expect(trash.locator('.set-hint')).toHaveText('Удалённые игры будут лежать здесь 30 дней.');
    await page.keyboard.press('Escape');
    await expect(page.locator('.settings-nav')).toBeVisible();
    await expect(win(page)).toBeVisible();
    await row(page, 'jobs').tap();
    await expect(head(page)).toHaveText('Состояние');
    await page.goBack();
    await expect(page.locator('.settings-nav')).toBeVisible();
    await expect(win(page)).toBeVisible();
    await expect(row(page, 'jobs')).toHaveClass(/came/);
    await page.keyboard.press('Escape');
    await expect(win(page)).toHaveCount(0);
  });

  test('человек: из меню — сразу «Вид и игра», «‹ Настройки» — короткий список; знак в меню открывает «Мой профиль»', async ({ page }) => {
    await page.route('**/api/me', async (route) => {
      const res = await route.fetch();
      return route.fulfill({ response: res, json: { ...(await res.json()), isOwner: false, shared: true } });
    });
    await openLibrary(page);
    await menu(page, 'Настройки');
    await expect(head(page)).toHaveText('Вид и игра');
    await expect(page.locator('.settings-panel [role="radiogroup"]').first()).toBeVisible();
    await page.locator('.settings-back').tap();
    // Человеку — только «Моё»: часть одна, и её названия над списком нет
    await expect(page.locator('.settings-row .settings-row-name')).toHaveText(['Мой профиль', 'Вид и игра', 'Для других', 'Замок и маскировка', 'Что показывать']);
    await expect(page.locator('.settings-nav-title')).toHaveCount(0);
    await expect(row(page, 'account').locator('.settings-row-state')).toHaveText('demo, пользователь');
    await expect(page.locator('.settings-nav-note')).toHaveText('Остальное настраивает главный администратор.');
    await page.locator('.settings-main .modal-close').tap();
    await expect(win(page)).toHaveCount(0);
    await page.locator('.header-menu-btn').tap();
    await page.locator('.menu-person').tap();
    await expect(head(page)).toHaveText('Мой профиль');
    await expect(page.locator('.settings-head-state')).toHaveText('demo, пользователь');
    await page.locator('.settings-back').tap();
    await expect(row(page, 'account')).toHaveClass(/came/);
  });

  test('ссылка на раздел: «Открыть «Нейросеть»» из «Перевода» — экран нейросети, «‹ Настройки» — к списку', async ({ page }) => {
    await openLibrary(page);
    await menu(page, 'Настройки');
    await row(page, 'translate').tap();
    await expect(head(page)).toHaveText('Перевод');
    // «Службы перевода» под «Переводом» не повторяется, вступление на месте
    await expect(page.locator('[data-section="tl-intro"] .set-title')).toBeHidden();
    await expect(page.locator('[data-section="tl-intro"] .set-hint')).toBeVisible();
    await page.locator('.svc-item-head', { hasText: 'Нейросеть' }).tap();
    await page.locator('[data-secret="llm-go"] button').tap();
    await expect(head(page)).toHaveText('Нейросеть');
    await expect(head(page)).toBeFocused();
    expect(await scrollTop(win(page))).toBe(0);
    await page.locator('.settings-back').tap();
    await expect(page.locator('.settings-nav')).toBeVisible();
    await expect(row(page, 'llm')).toHaveClass(/came/);
    await expect(row(page, 'llm')).toBeInViewport();
  });

  test('лёжа: строки слева, раздел справа, у каждой половины своя прокрутка; выбранная строка — на виду', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await openLibrary(page);
    await menu(page, 'Настройки');
    await expect(win(page)).toHaveClass(/is-land/);
    const box = await win(page).boundingBox();
    expect(box.width).toBe(844);
    expect(box.height).toBe(390);
    const nav = page.locator('.settings-nav');
    const panel = page.locator('.settings-panel');
    await expect(nav).toBeVisible();
    await expect(panel).toBeVisible();
    const [n, p] = [await nav.boundingBox(), await panel.boundingBox()];
    expect(p.x).toBeGreaterThanOrEqual(n.x + n.width - 1);
    // Ни уголков, ни крупного названия: раздел и так рядом
    await expect(page.locator('.settings-row-chev')).toHaveCount(0);
    await expect(page.locator('.settings-head')).toHaveCount(0);
    await expect(row(page, 'look')).toHaveAttribute('aria-current', 'true');
    // Половины листаются порознь, окно целиком стоит (на длинном разделе: «Вид и игра» помещается без прокрутки)
    await row(page, 'translate').tap();
    await expect(row(page, 'translate')).toHaveAttribute('aria-current', 'true');
    const navAt = await scrollTop(nav);
    await panel.evaluate((el) => { el.scrollTop = 400; });
    expect(await scrollTop(panel)).toBeGreaterThan(100);
    expect(await scrollTop(nav)).toBe(navAt);
    expect(await scrollTop(win(page))).toBe(0);
    // Новый раздел — справа с начала
    await row(page, 'look').tap();
    await expect(row(page, 'look')).toHaveAttribute('aria-current', 'true');
    await expect(row(page, 'translate')).not.toHaveAttribute('aria-current', 'true');
    await expect.poll(() => scrollTop(panel)).toBe(0);
    await row(page, 'translate').tap();
    // Раздел открыли ссылкой, его строка была ниже края списка — список листается к ней сам
    await nav.evaluate((el) => { el.scrollTop = 0; });
    await expect(row(page, 'llm')).not.toBeInViewport();
    await page.locator('.svc-item-head', { hasText: 'Нейросеть' }).tap();
    await page.locator('[data-secret="llm-go"] button').tap();
    await expect(row(page, 'llm')).toHaveAttribute('aria-current', 'true');
    await expect(row(page, 'llm')).toBeInViewport();
    // Лёжа заголовок раздела — как на компьютере, крупного названия над ним нет
    await expect(page.locator('[data-secret="llm"] .set-title')).toHaveText('Нейросеть (DeepSeek и другие)');
  });
});
