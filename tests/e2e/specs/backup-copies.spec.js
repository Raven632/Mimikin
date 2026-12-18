import { test, expect, openLibrary, menu, openSettingsTab } from '../fixtures.js';
import { COPIES, makeItems, mockBackup } from '../backupMock.js';

// «Настройки → Копии»: список копий, второе место и стойка после восстановления. Ответы сервера подставлены
// (backupMock.js): серверная часть строится отдельно, а игр без файлов нужного числа в демо-библиотеке нет
const open = async (page) => {
  await openLibrary(page);
  await menu(page, 'Настройки');
  await openSettingsTab(page, 'Копии');
};
const restoreFirst = async (page) => {
  await page.locator('.bk-row').first().getByRole('button', { name: 'Восстановить' }).click();
  await page.locator('.confirm-ok').click();
};

test('копии: список с датой, размером, местом, замком и проверкой; второе место «не подключено» спокойно объясняет, как подключить', async ({ page }) => {
  await mockBackup(page);
  await open(page);
  const rows = page.locator('.bk-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('здесь');
  await expect(rows.first()).toContainText('с паролем');
  await expect(rows.first()).toContainText('проверена');
  await expect(rows.nth(1)).toContainText('здесь и во втором месте');
  await expect(rows.nth(1)).toContainText('не проверена');
  await expect(page.locator('[data-section="backup-auto"]')).toContainText('Проверка');
  const place = page.locator('[data-section="backup-place"]');
  await expect(place).toContainText('Второе место не подключено');
  // Как подключить диск (BACKUP_HOST_DIR, docker compose) — в README: в окне одна фраза и ссылка на раздел копий
  await expect(place).not.toContainText('BACKUP_HOST_DIR');
  await expect(place.locator('a.set-ext', { hasText: 'Как подключить' })).toHaveAttribute('href', /README\.ru\.md#-резервные-копии-и-восстановление$/);
  await expect(place.locator('.bk-warn')).toHaveCount(0);
  await expect(page.locator('.auth-error').first()).toHaveText('');
});

test('копии: «Сделать копию сейчас» и «Проверить сейчас» зовут сервер; «Копии сами» — переключатель; без пароля — заметка', async ({ page }) => {
  const mock = await mockBackup(page, { state: { password: false } });
  let option = null;
  await page.route(/\/api\/settings\/options$/, (route) => { option = route.request().postDataJSON(); return route.fulfill({ json: { ok: true } }); });
  await open(page);
  await expect(page.locator('[data-section="backup-auto"] .bk-note')).toContainText('Пароль копий не задан');
  await page.getByRole('button', { name: 'Сделать копию сейчас' }).click();
  await expect.poll(() => mock.calls.make).toBe(1);
  await page.getByRole('button', { name: 'Проверить сейчас' }).click();
  await expect.poll(() => mock.calls.check).toBe(1);
  await page.locator('[data-section="backup-auto"] .set-toggle').click();
  await expect.poll(() => option).toEqual({ name: 'backup_auto', value: false });
});

test('копии: второе место подключено — состояние, пути, свободное место, предупреждение «тот же диск», переключатель', async ({ page }) => {
  const mock = await mockBackup(page, { state: { place: { path: '/backups', hostPath: '/mnt/usb/mimikin', on: false, state: 'ok', free: 80e9, sameDisk: true } } });
  await open(page);
  const place = page.locator('[data-section="backup-place"]');
  await expect(place).toContainText('подключено');
  await expect(place).toContainText('/mnt/usb/mimikin');
  await expect(place).toContainText('тот же диск');
  await place.locator('.set-toggle').click();
  await expect.poll(() => mock.calls.place).toEqual([{ on: true }]);
});

test('восстановление из копии списка: стойка, счёт, «Только без файлов», «К библиотеке»', async ({ page }) => {
  const mock = await mockBackup(page, { items: makeItems(30) });
  await open(page);
  await restoreFirst(page);
  // Запрос уходит, когда окно подтверждения договорило закрытие, а не в тот же миг, что нажатие
  await expect.poll(() => mock.calls.restore.length).toBeGreaterThan(0);
  expect(mock.calls.restore[0].url).toMatch(/mimikin-backup_2026-11-16_03-00\.7z\/restore$/);
  const stand = page.locator('.rb-stand');
  await expect(stand.locator('.rb-slot')).toHaveCount(30);
  // Конец показа: подсказка на месте, счёт — 30 из 30, на месте 20, без файлов 10
  await expect(stand.locator('.rb-end')).toContainText('Серые игры без файлов');
  await expect(stand.locator('.rb-big b')).toHaveText('30');
  await expect(stand.locator('.rb-split .on b')).toHaveText('20');
  await expect(stand.locator('.rb-split .off b')).toHaveText('10');
  await expect(stand.locator('.rb-slot.off')).toHaveCount(10);
  await expect(page.locator('.set-result')).toContainText('Готово. Игр с файлами: 20, на полке: 10');
  // Только без файлов
  await stand.locator('.set-toggle').click();
  await expect(stand.locator('.rb-slot.on').first()).toBeHidden();
  await expect(stand.locator('.rb-slot.off').first()).toBeVisible();
  await stand.locator('.set-toggle').click();
  await expect(stand.locator('.rb-slot.on').first()).toBeVisible();
  // К библиотеке — окно настроек закрывается
  await stand.getByRole('button', { name: 'К библиотеке' }).click();
  await expect(page.locator('.rb-stand')).toHaveCount(0);
  await expect(page.locator('.settings-content')).toHaveCount(0);
});

test('пароль: копия под другим паролем — строка просит пароль один раз, второй вопрос «Восстановить из этой копии?» не задаётся', async ({ page }) => {
  const mock = await mockBackup(page, {
    items: makeItems(12),
    restore: (body) => (body.password ? undefined : { status: 400, json: { error: 'x', reason: 'backup-password' } }),
  });
  await open(page);
  await restoreFirst(page);
  const field = page.locator('.bk-pass input');
  await expect(field).toBeVisible();
  await expect(page.locator('.bk-pass')).toContainText('другим паролем');
  await expect(page.locator('.rb-stand')).toHaveCount(0);
  await field.fill('old-pass-1234');
  await page.locator('.bk-row').first().getByRole('button', { name: 'Восстановить' }).click();
  await expect(page.locator('.confirm-ok')).toHaveCount(0);
  await expect(page.locator('.rb-stand .rb-slot')).toHaveCount(12);
  expect(mock.calls.restore.map((c) => c.body)).toEqual([{ from: 'here' }, { from: 'here', password: 'old-pass-1234' }]);
});

test('причины словами, а не кодами: проверка, копия, второе место; «копий ещё нет» — не сбой', async ({ page }) => {
  const second = { ok: false, why: 'not-writable' };
  await mockBackup(page, { state: {
    last: { at: Date.parse('2026-11-16T03:00:00Z'), ok: true, why: '', name: 'x', second },
    check: { at: Date.parse('2026-11-16T03:05:00Z'), name: 'x', ok: false, why: 'integrity', games: 0, live: 3, people: 0, saves: 0 },
  } });
  await open(page);
  const auto = page.locator('[data-section="backup-auto"]');
  await expect(auto).toContainText('не прошла: база в копии повреждена');
  await expect(auto).not.toContainText('integrity');
  await expect(auto).toContainText('Во второе место не легла: нет записи в папку');
  // Строка «Копии» в обзоре красная: проверка не прошла
  await expect(page.locator('.settings-tab.active .settings-tab-state')).toHaveText('Проверка копии не прошла');
});

test('«копий ещё нет» в проверке не сбой; неудачная копия — слова, строка «Копии» красная', async ({ page }) => {
  await mockBackup(page, { state: {
    copies: [],
    last: { at: Date.parse('2026-11-16T03:00:00Z'), ok: false, why: 'archive', name: '', second: null },
    check: { at: Date.parse('2026-11-16T03:05:00Z'), name: '', ok: true, why: 'no-copies', games: 0, live: 0, people: 0, saves: 0 },
  } });
  await open(page);
  const auto = page.locator('[data-section="backup-auto"]');
  await expect(auto).toContainText('Копий ещё нет.');
  await expect(auto).not.toContainText('Проверка');
  await expect(auto).toContainText('не вышла: архив не открывается');
  await expect(page.locator('.settings-tab.active .settings-tab-state')).toHaveText('Последняя копия не вышла');
});

test('второе место включено, а диска нет — это поломка, не спокойное «не подключено»', async ({ page }) => {
  await mockBackup(page, { state: { place: { path: '/backups', hostPath: '/mnt/usb', on: true, state: 'not-mounted', free: 0, sameDisk: false } } });
  await open(page);
  const place = page.locator('[data-section="backup-place"]');
  await expect(place.locator('.bk-calm')).toHaveCount(0);
  await expect(place).toContainText('включено, но не подключено');
  await expect(place).toContainText('не подключено: папки нет');
  await expect(place.locator('.bk-warn').first()).toBeVisible();
});

test('копии: слово «здесь» — только когда копии лежат в разных местах', async ({ page }) => {
  await mockBackup(page, { state: { copies: COPIES.map((c) => ({ ...c, second: false })) } });
  await open(page);
  await expect(page.locator('.bk-row')).toHaveCount(2);
  await expect(page.locator('.bk-where')).toHaveCount(0);
  // Кнопки строки — малая ступень, 32 px, а не 25
  const h = await page.locator('.bk-row').first().getByRole('button', { name: 'Восстановить' }).evaluate((el) => el.getBoundingClientRect().height);
  expect(h).toBeGreaterThanOrEqual(32);
});

test('ошибка восстановления — у строки своей копии, а не наверху; «Копии сами» стоит, пока идёт восстановление', async ({ page }) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const mock = await mockBackup(page, { restore: () => ({ status: 500, json: { error: 'x' } }) });
  await page.route(/\/api\/backup\/copies\/mimikin-backup_2026-11-15[^/]*\/restore$/, async (route) => { await gate; return route.fulfill({ status: 409, json: { error: 'busy', reason: 'backup-busy' } }); });
  await open(page);
  const rows = page.locator('.bk-row');
  // Вторая копия: ждёт — переключатель «Копии сами» тускнеет
  await rows.nth(1).getByRole('button', { name: 'Восстановить' }).click();
  await page.locator('.confirm-ok').click();
  await expect(page.locator('[data-section="backup-auto"] .set-toggle')).toHaveClass(/busy/);
  release();
  await expect(rows.nth(1).locator('[role="alert"]')).toContainText('Сейчас идёт копия, проверка или восстановление');
  await expect(page.locator('[data-section="backup-auto"] .set-toggle')).not.toHaveClass(/busy/);
  // Первая: 500 — ошибка у первой строки, у второй пусто
  await restoreFirst(page);
  await expect(rows.first().locator('[role="alert"]')).toHaveCount(1);
  await expect(rows.nth(1).locator('[role="alert"]')).toHaveCount(0);
  await expect(page.locator('[data-section="backup-auto"] [role="alert"]')).toHaveText('');
  expect(mock.calls.restore).toHaveLength(1);
});

test('«Сделать копию сейчас» при занятом замке: слова про копию, проверку и восстановление', async ({ page }) => {
  await mockBackup(page);
  await page.route(/\/api\/backup\/copies$/, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 409, json: { error: 'busy', reason: 'backup-busy' } }) : route.fallback()));
  await open(page);
  await page.getByRole('button', { name: 'Сделать копию сейчас' }).click();
  await expect(page.locator('[data-section="backup-auto"] [role="alert"]')).toHaveText('Сейчас идёт копия, проверка или восстановление. Попробуйте через минуту.');
});

test('«Восстановить из файла»: файл под другим паролем — тот же файл, поле пароля, без второго вопроса', async ({ page }) => {
  const mock = await mockBackup(page, {
    items: makeItems(9),
    restoreFile: (password) => (password ? undefined : { status: 400, json: { error: 'x', reason: 'backup-password' } }),
  });
  await open(page);
  await page.locator('input.set-file').setInputFiles({ name: 'old.7z', mimeType: 'application/x-7z-compressed', buffer: Buffer.from('7z') });
  await page.locator('.confirm-ok').click();
  const field = page.locator('.bk-pass input');
  await expect(field).toBeVisible();
  await expect(page.locator('.bk-pass')).toContainText('другим паролем');
  await field.fill('old-pass-1234');
  await page.locator('.bk-pass').getByRole('button', { name: 'Восстановить' }).click();
  await expect(page.locator('.confirm-ok')).toHaveCount(0);
  await expect(page.locator('.rb-stand .rb-slot')).toHaveCount(9);
  expect(mock.calls.file.map((c) => c.password)).toEqual(['', 'old-pass-1234']);
  await expect(page.locator('.bk-pass')).toHaveCount(0);
});

test('«Обновить»: копия перед обновлением не вышла — тост, обновление всё равно идёт', async ({ page }) => {
  await page.route(/\/api\/settings\/update(\?fresh=1)?$/, (route) => {
    if (route.request().method() === 'POST') return route.fulfill({ json: { started: true, copy: null, copyWarning: 'backup-busy' } });
    return route.fulfill({ json: { current: '6.0.0', latest: '6.1', newer: true, how: 'button', notes: [], checkedAt: Date.now() } });
  });
  await openLibrary(page);
  await menu(page, 'Настройки');
  await openSettingsTab(page, 'О программе');
  await page.locator('.set-update').locator('button', { hasText: 'Обновить' }).click();
  await expect(page.locator('.toast.show')).toContainText('Копию перед обновлением сделать не удалось');
  await expect(page.locator('.set-update')).toContainText('Страница перезагрузится сама');
});

test.describe('300 игр, показ с движением', () => {
  test.use({ reducedMotion: 'no-preference' });
  test('стойка не листается сама, играют только видимые ряды, счёт доходит до 300, прокрутка — после конца, весь показ до 5 секунд', async ({ page }) => {
    await mockBackup(page, { items: makeItems(300) });
    await open(page);
    await restoreFirst(page);
    const t0 = Date.now();
    const rack = page.locator('.rb-rack');
    await expect(rack).toBeVisible();
    const seen = [];
    for (let i = 0; i < 80 && !(await page.locator('.rb-end').innerText()); i++) {
      seen.push(await rack.evaluate((el) => ({ top: el.scrollTop, play: el.classList.contains('rb-play'), overflow: getComputedStyle(el).overflowY, anims: el.getAnimations({ subtree: true }).length })));
      await page.waitForTimeout(60);
    }
    const took = Date.now() - t0;
    expect(seen.length).toBeGreaterThan(5);
    expect(seen.every((s) => s.top === 0), 'стойка листалась').toBeTruthy();
    // Пока показ идёт, стойка не листается и руками (последний замер мог попасть уже на конец)
    const playing = seen.filter((s) => s.play);
    expect(playing.length).toBeGreaterThan(5);
    expect(playing.every((s) => s.overflow === 'hidden')).toBeTruthy();
    // Анимации — только у видимых рядов (не по числу игр)
    expect(Math.max(...seen.map((s) => s.anims))).toBeLessThan(200);
    expect(took).toBeLessThan(5500);
    await expect(page.locator('.rb-big b')).toHaveText('300');
    await expect(page.locator('.rb-split .on b')).toHaveText('200');
    await expect(page.locator('.rb-split .off b')).toHaveText('100');
    // После конца стойка листается
    const done = await rack.evaluate((el) => { el.scrollTop = 400; return { top: el.scrollTop, overflow: getComputedStyle(el).overflowY, play: el.classList.contains('rb-play') }; });
    expect(done).toEqual({ top: 400, overflow: 'auto', play: false });
  });

  test('Esc во время показа пропускает его: конец сразу, окно настроек остаётся', async ({ page }) => {
    await mockBackup(page, { items: makeItems(120) });
    await open(page);
    await restoreFirst(page);
    await expect(page.locator('.rb-rack.rb-play')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.rb-end')).toContainText('Серые игры');
    await expect(page.locator('.rb-big b')).toHaveText('120');
    await expect(page.locator('.rb-rack.rb-play')).toHaveCount(0);
    await expect(page.locator('.settings-content')).toBeVisible();
  });

  test('пока показ идёт, Esc при открытом подтверждении закрывает его, не показ', async ({ page }) => {
    await mockBackup(page, { items: makeItems(300) });
    await open(page);
    await restoreFirst(page);
    await expect(page.locator('.rb-rack.rb-play')).toBeVisible();
    await page.locator('.bk-row').nth(1).getByRole('button', { name: 'Восстановить' }).click();
    await expect(page.locator('.confirm-ok')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.confirm-ok')).toHaveCount(0);
    await expect(page.locator('.rb-rack.rb-play')).toBeVisible();
    await expect(page.locator('.settings-content')).toBeVisible();
    // Теперь Esc — по-прежнему пропуск показа
    await page.keyboard.press('Escape');
    await expect(page.locator('.rb-end')).toContainText('Серые игры');
  });

  test('«Пропустить» — то же', async ({ page }) => {
    await mockBackup(page, { items: makeItems(60) });
    await open(page);
    await restoreFirst(page);
    await page.getByRole('button', { name: 'Пропустить' }).click();
    await expect(page.locator('.rb-end')).toContainText('Серые игры');
    await expect(page.getByRole('button', { name: 'К библиотеке' })).toBeVisible();
  });
});

test('ни у одной игры нет файлов (новый компьютер): итог говорит об этом прямо', async ({ page }) => {
  const items = makeItems(8).map((x) => ({ ...x, there: false }));
  await mockBackup(page, { items });
  await open(page);
  await restoreFirst(page);
  await expect(page.locator('.rb-end')).toContainText('Файлов пока нет ни у одной игры');
  await expect(page.locator('.rb-split .on b')).toHaveText('0');
});

test('все игры на месте: переключателя «Только без файлов» нет', async ({ page }) => {
  const items = makeItems(8).map((x) => ({ ...x, there: true }));
  await mockBackup(page, { items });
  await open(page);
  await restoreFirst(page);
  await expect(page.locator('.rb-end')).toContainText('Все игры на месте');
  await expect(page.locator('.rb-stand .set-toggle')).toHaveCount(0);
});
