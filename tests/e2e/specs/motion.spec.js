import { test, expect, openLibrary, openGame, menu, openSettingsTab } from '../fixtures.js';

// Мера движения. Общий конфиг гоняет тесты с «уменьшить движение»: здесь, где проверяется сам уход
// и переезд черты, движение включаем

test.describe('меньше движения: переключатель в настройках', () => {
  test('включается, помнится на устройстве и ставит html.calm', async ({ page }) => {
    await openLibrary(page);
    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Вид и игра');
    const row = page.locator('.set-toggle', { hasText: 'Меньше движения' });
    await expect(row).toBeVisible();
    await expect(page.locator('html')).not.toHaveClass(/calm/);
    await row.click();
    await expect(page.locator('html')).toHaveClass(/calm/);
    await page.reload();
    await expect(page.locator('html')).toHaveClass(/calm/);
    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Вид и игра');
    await page.locator('.set-toggle', { hasText: 'Меньше движения' }).click();
    await expect(page.locator('html')).not.toHaveClass(/calm/);
    expect(await page.evaluate(() => localStorage.getItem('rpg_calm'))).toBe('0');
  });

  test('с ним переходы стоят: длительность 1 мс', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('rpg_calm', '1'));
    await openLibrary(page);
    const ms = await page.evaluate(() => { const el = document.querySelector('.game-card'); return getComputedStyle(el).transitionDuration; });
    expect(ms.split(',').every((d) => parseFloat(d) <= 0.001)).toBe(true);
  });
});

test.describe('движение включено', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('список «Порядок» уходит коротким уходом, а не за кадр', async ({ page }) => {
    await openLibrary(page);
    const btn = page.locator('.picker-btn').first();
    await btn.click();
    const pop = page.locator('.picker-pop');
    await expect(pop).toBeVisible();
    // Уход идёт 90 мс — опрос тестом его может проскочить на медленном процессоре; поэтому следим за классом в самой странице
    await page.evaluate(() => {
      window.__popLeft = false;
      new MutationObserver(() => { if (document.querySelector('.picker-pop.leaving')) window.__popLeft = true; })
        .observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    });
    await page.keyboard.press('Escape');
    // Нажатия сквозь него не ловит, но в разметке он ещё доигрывает исчезновение
    await expect(pop).toHaveCount(0);
    expect(await page.evaluate(() => window.__popLeft)).toBe(true);
  });

  test('одна золотая черта под вкладками окна игры переезжает под выбранную', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    const ink = page.locator('.modal-tabs > .tabs-ink');
    await expect(ink).toHaveCount(1);
    const tabs = page.locator('.modal-content .modal-tab:not(.modal-tab-hold)');
    const at = async (i) => tabs.nth(i).evaluate((el) => el.offsetLeft);
    await tabs.nth(1).click();
    await expect(page.locator('.modal-content .modal-tab.active')).toHaveText(await tabs.nth(1).textContent());
    // Через 0,3 с черта стоит под новой вкладкой; у самой вкладки золотой кромки нет
    await expect.poll(async () => ink.evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m41)).toBeCloseTo(await at(1), 0);
    await expect(tabs.nth(1)).toHaveCSS('border-bottom-color', 'rgba(0, 0, 0, 0)');
  });

  // Шрифт приходит между постановкой черты и первым отчётом наблюдателя: слово уже другой ширины, а отчёт этот раньше пропускали, и черта
  // торчала вбок до смены ширины окна
  test('черта под разделом шапки: ширина слова сменилась сразу после постановки — черта встаёт по нему', async ({ page }) => {
    await page.addInitScript(() => {
      const observe = ResizeObserver.prototype.observe;
      ResizeObserver.prototype.observe = function patched(el, ...rest) {
        observe.call(this, el, ...rest);
        if (el.matches?.('.main-nav') && !document.getElementById('late-font')) {
          const style = document.createElement('style');
          style.id = 'late-font';
          // Ширина вкладок с этого мига постоянная: иначе черту поправил бы следующий отчёт, когда догрузится настоящий шрифт
          style.textContent = '.main-nav .nav-tab { flex: none !important; width: 130px !important; }';
          document.head.append(style);
        }
      };
    });
    await page.goto('/');
    await expect(page.locator('.shelf-card').first()).toBeVisible();
    await expect(page.locator('#late-font')).toHaveCount(1);
    const gap = () => page.evaluate(() => {
      const tab = document.querySelector('.main-nav [aria-current="page"]'), ink = document.querySelector('.main-nav > .tabs-ink');
      const inset = parseFloat(getComputedStyle(ink).getPropertyValue('--ink-inset')) || 0, m = new DOMMatrixReadOnly(getComputedStyle(ink).transform);
      return Math.abs(m.m41 - tab.offsetLeft - inset) + Math.abs(m.a - (tab.offsetWidth - 2 * inset));
    });
    await expect.poll(gap).toBeLessThan(1);
  });

  test('окно подтверждения закрывается уходом: .closing, потом пропадает', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.modal-content .modal-more-btn').click();
    await page.locator('.modal-more-item.danger').last().click();
    const box = page.locator('.confirm-overlay');
    await expect(box).toBeVisible();
    await page.locator('.confirm-cancel').click();
    await expect(page.locator('.confirm-overlay.closing')).toHaveCount(1);
    await expect(box).toHaveCount(0);
  });
});
