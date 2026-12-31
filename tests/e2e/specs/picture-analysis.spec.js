import { test, expect, openLibrary, menu, galleryTab, openSettingsTab } from '../fixtures.js';

// Разбор картинок: сервер отвечает подменой — настоящий в тестах выключен (compose.yml), модели не качаются
const mockStatus = async (page, status) => {
  // tagged — пункты картинок в меню: при выключенном разборе они есть, только если что-то уже разобрано
  await page.route(/\/api\/pictures\/status(\?peek=1(&tagged=1)?)?$/, (route) => route.fulfill({ json: { state: 'off', analysis: status.now, tagged: true } }));
};

test.describe('разбор картинок', () => {
  test('строка в «Настройках»: что делает, сколько качает, состояние и переключатель без перезапуска', async ({ page }) => {
    const status = { now: { on: true, state: 'analysing', frames: { done: 12, total: 40 } } };
    await mockStatus(page, status);
    const asked = [];
    await page.route(/\/api\/settings\/options$/, async (route) => {
      asked.push(route.request().postDataJSON());
      await route.fulfill({ json: { options: {} } });
    });
    await openLibrary(page);
    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Разбор');
    const row = page.locator('[data-section="picture-analysis"]');
    await expect(row).toContainText('Разбор картинок');
    // Сколько качает — в одной строке под переключателем (без «около»: число известно)
    await expect(row).toContainText('скачает 740 МБ');
    await expect(row.getByRole('switch')).toBeChecked();
    await expect(row.locator('.set-status')).toHaveText('Разбираю кадры: 12 из 40.');

    // Выключить: сервер остановил очереди, строка говорит, что теперь
    status.now = { on: false, state: 'off' };
    await row.locator('.set-toggle').click();
    await expect(row.getByRole('switch')).not.toBeChecked();
    await expect(row.locator('.set-status')).toHaveText('Новые картинки в поиск и ленту не попадают.');
    expect(asked).toEqual([{ name: 'picture_analysis', value: false }]);

    // Включить: скачивание с ходом, потом разбор — сами, пока окно открыто
    status.now = { on: true, state: 'downloading', download: { done: 120000000, total: 740000000 } };
    await row.locator('.set-toggle').click();
    await expect(row.getByRole('switch')).toBeChecked();
    await expect(row.locator('.set-status')).toHaveText('Скачиваю модели: 120 из 740 МБ.');
    expect(asked.at(-1)).toEqual({ name: 'picture_analysis', value: true });
    status.now = { on: true, state: 'analysing', frames: { done: 0, total: 0 } };
    await expect(row.locator('.set-status')).toHaveText('Начинаю разбор.', { timeout: 10000 });
    status.now = { on: true, state: 'done' };
    await expect(row.locator('.set-status')).toHaveText('Готово: всё разобрано.', { timeout: 20000 });
    await expect(row.locator('.set-status')).toHaveClass(/ok/);
  });

  test('строка в «Настройках»: мало памяти, ошибка моделей, нет модуля', async ({ page }) => {
    const status = { now: { on: false, state: 'off', small: true } };
    await mockStatus(page, status);
    await openLibrary(page);
    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Разбор');
    const row = page.locator('[data-section="picture-analysis"]');
    await expect(row.locator('.set-status')).toContainText('меньше 2 ГБ');
    await expect(row.getByRole('switch')).not.toBeChecked();
    await page.keyboard.press('Escape');

    status.now = { on: true, state: 'failed' };
    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Разбор');
    await expect(row.locator('.set-status')).toContainText('не скачались');
    await page.keyboard.press('Escape');

    // Без модуля включать нечего — переключателя нет
    status.now = { on: false, state: 'unavailable' };
    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Разбор');
    await expect(row.locator('.set-status')).toContainText('недоступен');
    await expect(row.getByRole('switch')).toHaveCount(0);
  });

  test('разбор выключен: лента и поиск говорят об этом и куда идти, а не «идёт сам»', async ({ page }) => {
    await mockStatus(page, { now: { on: false, state: 'off' } });
    let search = { status: 503, json: { error: 'unavailable', off: true } };
    await page.route(/\/api\/pictures\/search\?/, (route) => route.fulfill(search));
    await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: { games: [], off: true } }));
    await openLibrary(page);

    await galleryTab(page, 'Лента');
    await expect(page.locator('.feed .state-title')).toHaveText('Разбор картинок выключен');
    // Куда идти — кнопкой, а не словами про раздел настроек
    await expect(page.locator('.feed')).toContainText('а их пока нет');
    await expect(page.locator('.feed').getByRole('button', { name: 'Открыть настройки' })).toBeVisible();
    await page.keyboard.press('Escape');

    // Модели слов нет и не будет: сразу говорим почему
    // Поиск по картинкам — «Лента» с текстом в строке шапки
    await galleryTab(page, 'Лента');
    await page.locator('.header-search input').fill('горничная');
    await expect(page.locator('.gallery.favorites .state-title')).toHaveText('Разбор картинок выключен');
    await expect(page.locator('.gallery.favorites')).toContainText('Настройки');

    // Модель есть, разобранных игр нет
    search = { json: { games: 0, results: [], more: false, off: true } };
    await page.locator('.header-search input').fill('ванная');
    await expect(page.locator('.gallery.favorites .state-title')).toHaveText('Разбор картинок выключен');

    // Разобранные есть: ищем по ним и добавляем, что новых не будет
    search = { json: { games: 3, results: [], more: false, off: true } };
    await page.locator('.header-search input').fill('лес');
    await expect(page.locator('.pics-covered')).toContainText('новые картинки в поиск не попадают');
  });

  test('разбор включён: подсказка без «откройте галерею»', async ({ page }) => {
    await mockStatus(page, { now: { on: true, state: 'done' } });
    await page.route(/\/api\/pictures\/search\?/, (route) => route.fulfill({ json: { games: 0, results: [], more: false } }));
    await openLibrary(page);
    // Поиск по картинкам — «Лента» с текстом в строке шапки
    await galleryTab(page, 'Лента');
    await page.locator('.header-search input').fill('горничная');
    await expect(page.locator('.gallery.favorites .state-title')).toHaveText('Галереи ещё не разобраны');
    await expect(page.locator('.gallery.favorites')).toContainText('когда сервер их разберёт');
  });
});

// «Помощники разбора»: маршруты владельца пишет сервер (routes/helper.js), здесь они подменены — проверяем окно и список.
// Формы ответов как у сервера: GET → { image: { fixed, name }, helpers: [{ id, name, kind, device, state, paused, lastSeen, lastIp, rate,
// clockSkew, tmpfs }] }; POST и POST …/command → { id, key, command, image } (команду собирает сервер)
const serverCommand = (state, kind, address, key) => {
  const image = state.image?.fixed ? (kind === 'gpu' ? `${state.image.name}` : state.image.name.replace(/mimikin-helper:.*/, 'rpg-library:7.0.0')) : 'mimikin-helper';
  const tail = state.image?.fixed && kind !== 'gpu' ? ' helper' : '';
  const cmd = `docker run -d --name mimikin-helper --restart unless-stopped${kind === 'gpu' ? ' --gpus all' : ' -e MIMIKIN_HELPER_EP=cpu'} -e MIMIKIN_URL=${address} -e MIMIKIN_HELPER=${key} -v mimikin-helper-models:/models --tmpfs /tmp ${image}${tail}`;
  return { image, command: cmd };
};
const mockHelpers = async (page, state) => {
  const calls = [];
  await page.route(/\/api\/settings\/helpers(\/.*)?$/, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/settings/helpers', '');
    calls.push(`${req.method()} ${path || '/'}`);
    if (req.method() === 'GET') return route.fulfill({ json: { image: state.image, helpers: state.helpers } });
    if (req.method() === 'POST' && !path) {
      const body = req.postDataJSON();
      const kind = body.gpu ? 'gpu' : 'cpu';
      state.helpers.push({ id: 'h2', name: body.name, kind, state: 'never', paused: false });
      return route.fulfill({ json: { id: 'h2', key: 'mh1.h2key0001.secretone', ...serverCommand(state, kind, body.address, 'mh1.h2key0001.secretone') } });
    }
    if (path.endsWith('/command')) {
      const h = state.helpers.find((x) => path.includes(x.id));
      return route.fulfill({ json: { id: h.id, key: 'mh1.h2key0001.secrettwo', ...serverCommand(state, h.kind, req.postDataJSON().address, 'mh1.h2key0001.secrettwo') } });
    }
    if (path.endsWith('/pause')) {
      const h = state.helpers.find((x) => path.includes(x.id));
      h.paused = req.postDataJSON().paused;
      return route.fulfill({ json: { ok: true } });
    }
    if (path.endsWith('/recall')) {
      state.helpers = state.helpers.filter((x) => !path.includes(x.id));
      return route.fulfill({ json: { ok: true, recalling: true } });
    }
    if (req.method() === 'DELETE') {
      state.helpers = state.helpers.filter((x) => !path.includes(x.id));
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  return calls;
};

test.describe('помощники разбора', () => {
  const open = async (page) => {
    await mockStatus(page, { now: { on: true, state: 'done' } });
    await openLibrary(page);
    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Разбор');
    return page.locator('[data-section="helpers"]');
  };

  test('подключить компьютер: команда с адресом и ключом, копирование, ключ виден один раз, localhost — предупреждение', async ({ page }) => {
    const state = { image: { fixed: false, name: 'mimikin-helper' }, helpers: [] };
    const calls = await mockHelpers(page, state);
    const block = await open(page);
    await expect(block).toContainText('Помощники разбора');
    await expect(block).toContainText('Помощников пока нет');
    await block.getByRole('button', { name: 'Подключить компьютер' }).click();
    await expect(block.locator('input[type="text"]')).toHaveValue('Компьютер 1');
    await block.locator('input[type="text"]').fill('Игровой ПК');
    await block.getByRole('button', { name: 'Получить команду' }).click();

    const cmd = block.getByTestId('helper-command');
    await expect(cmd).toContainText('-e MIMIKIN_HELPER=mh1.h2key0001.secretone');
    await expect(cmd).toContainText('--gpus all');
    await expect(cmd).toContainText('--tmpfs /tmp');
    // Адрес — тот, с которого открыты настройки
    const origin = await page.evaluate(() => window.location.origin);
    await expect(cmd).toContainText(`-e MIMIKIN_URL=${origin}`);
    // Сервер собран из исходников — поле образа пустое, в подсказке имя образа по умолчанию; своё имя встаёт в команду
    const image = block.locator('input:not([type="checkbox"])').nth(1);
    await expect(image).toHaveValue('');
    await expect(image).toHaveAttribute('placeholder', 'mimikin-helper');
    await expect(cmd).toContainText(/ mimikin-helper$/);
    await image.fill('my/helper:1');
    await expect(cmd).toContainText(/ my\/helper:1$/);
    await expect(block).toContainText('Ключ виден только сейчас');
    await expect(block).toContainText('Docker Desktop');

    // Адрес localhost — предупреждение, 192.168… — нет
    await expect(block.locator('[role="alert"]')).toHaveCount(origin.includes('localhost') || origin.includes('127.') ? 1 : 0);
    const address = block.locator('input:not([type="checkbox"])').first();
    await address.fill('http://localhost:8080');
    await expect(block.locator('[role="alert"]')).toContainText('открывается только на самом сервере');
    await address.fill('http://192.168.1.20');
    await expect(block.locator('[role="alert"]')).toHaveCount(0);
    await expect(cmd).toContainText('-e MIMIKIN_URL=http://192.168.1.20 ');

    // Скопировать — через copyText (запасной путь по http): в буфер уходит ровно показанная команда
    await page.evaluate(() => { document.execCommand = () => { window.copied = document.activeElement.value; return true; }; });
    await block.getByRole('button', { name: 'Скопировать' }).click();
    await expect(page.locator('.toast')).toContainText('Команда скопирована');
    expect(await page.evaluate(() => window.copied)).toBe(await cmd.innerText());

    // Закрыли — в списке строка «Ещё не подключался», ключа в странице больше нет
    await block.getByRole('button', { name: 'Готово' }).click();
    await expect(block.locator('[data-helper="h2"]')).toContainText('Игровой ПК');
    await expect(block.locator('[data-helper="h2"]')).toContainText('Ещё не подключался');
    await expect(page.locator('body')).not.toContainText('secretone');
    expect(calls).toContain('POST /');
  });

  test('список: связь, кадры в минуту, часы, tmpfs; пауза; новая команда даёт другой ключ; отзыв убирает строку', async ({ page }) => {
    const state = {
      image: { fixed: true, name: 'ghcr.io/me/mimikin-helper:latest' },
      helpers: [{ id: 'h1', name: 'Игровой ПК', kind: 'gpu', device: 'NVIDIA GeForce RTX 5070 Ti', state: 'online', paused: false, lastSeen: Date.now(), lastIp: '192.168.1.20', rate: 540, clockSkew: 600, tmpfs: false }],
    };
    const calls = await mockHelpers(page, state);
    const block = await open(page);
    const row = block.locator('[data-helper="h1"]');
    await expect(row).toContainText('NVIDIA GeForce RTX 5070 Ti');
    await expect(row).toContainText('На связи');
    await expect(row).toContainText('Кадров в минуту: 540');
    await expect(row).toContainText('192.168.1.20');
    await expect(row).toContainText('расходятся с сервером на 10 мин');
    await expect(row).toContainText('--tmpfs /tmp');

    await row.getByRole('button', { name: 'Пауза' }).click();
    await expect(row).toContainText('Пауза');
    await expect(row.getByRole('button', { name: 'Продолжить' })).toBeVisible();

    // Новая команда: спрашивает, потом показывает ключ; образ — из ответа сервера, без поля
    await row.getByRole('button', { name: 'Новая команда' }).click();
    await page.locator('.confirm-ok').click();
    const cmd = block.getByTestId('helper-command');
    await expect(cmd).toContainText('mh1.h2key0001.secrettwo');
    await expect(cmd).toContainText('--gpus all');
    await expect(cmd).toContainText('ghcr.io/me/mimikin-helper:latest');
    await expect(block.locator('input:not([type="checkbox"])')).toHaveCount(1);
    await block.getByRole('button', { name: 'Готово' }).click();

    // Отозвать: подтверждение, строка исчезает
    await row.getByRole('button', { name: 'Отозвать ключ' }).click();
    await expect(page.locator('.confirm-box')).toContainText('«Игровой ПК»');
    await page.locator('.confirm-ok').click();
    await expect(row).toHaveCount(0);
    expect(calls).toContain('DELETE /h1');
  });

  test('контрольные кадры не сошлись — «Ответы не сходятся»; «Отозвать и пересчитать» спрашивает и убирает строку', async ({ page }) => {
    const state = {
      image: { fixed: false, name: 'mimikin-helper' },
      helpers: [{ id: 'h1', name: 'Игровой ПК', kind: 'gpu', state: 'mismatch', paused: true, lastSeen: Date.now(), tmpfs: true }],
    };
    const calls = await mockHelpers(page, state);
    const block = await open(page);
    const row = block.locator('[data-helper="h1"]');
    await expect(row).toContainText('Ответы не сходятся с сервером, помощник на паузе');
    await row.getByRole('button', { name: 'Отозвать и пересчитать' }).click();
    await expect(page.locator('.confirm-box')).toContainText('«Игровой ПК»');
    await page.locator('.confirm-ok').click();
    await expect(page.locator('.toast')).toContainText('Ответы сняты');
    await expect(row).toHaveCount(0);
    expect(calls).toContain('POST /h1/recall');
    expect(calls).not.toContain('DELETE /h1');
  });

  test('обычный человек блока не видит и маршруты не спрашивает', async ({ page }) => {
    const calls = await mockHelpers(page, { image: { fixed: false, name: 'mimikin-helper' }, helpers: [] });
    await mockStatus(page, { now: { on: true, state: 'done' } });
    await page.route('**/api/me', async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), isOwner: false, role: 'user', rights: { request: true, download: false, upload: false, view: true } } });
    });
    await openLibrary(page);
    await menu(page, 'Настройки');
    await expect(page.locator('.settings-tab', { hasText: 'Разбор' })).toHaveCount(0);
    await expect(page.getByText('Помощники разбора')).toHaveCount(0);
    expect(calls).toEqual([]);
  });
});

// Склейка кадров у помощника (pictureWork.composeGate): в строке — склеивает ли он сам, а если нет — почему. Старый помощник
// (hello без caps) строки не получает
test.describe('помощники разбора: склейка кадров', () => {
  test('строка в списке: «склеивает сам», выключена с причиной, у помощника без склейки строки нет', async ({ page }) => {
    const seen = Date.now();
    await mockHelpers(page, {
      image: { fixed: true, name: 'ghcr.io/me/mimikin-helper:latest' },
      helpers: [
        { id: 'h1', name: 'Игровой ПК', kind: 'gpu', state: 'online', paused: false, lastSeen: seen, compose: { on: true, reason: '' } },
        { id: 'h2', name: 'Ноутбук', kind: 'cpu', state: 'online', paused: false, lastSeen: seen, compose: { on: false, reason: 'mismatch' } },
        { id: 'h3', name: 'Старый ПК', kind: 'cpu', state: 'online', paused: false, lastSeen: seen, compose: null },
      ],
    });
    await mockStatus(page, { now: { on: true, state: 'done' } });
    await openLibrary(page);
    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Разбор');
    const block = page.locator('[data-section="helpers"]');
    await expect(block.locator('[data-helper="h1"] [data-compose="on"]')).toHaveText('Склеивает кадры сам');
    await expect(block.locator('[data-helper="h2"] [data-compose="off"]')).toHaveText('Кадры склеивает сервер: кадры не сходятся с сервером');
    await expect(block.locator('[data-helper="h3"]')).toContainText('Старый ПК');
    await expect(block.locator('[data-helper="h3"] [data-compose]')).toHaveCount(0);
  });
});
