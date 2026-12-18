import { test, expect, openLibrary, menu, openSettingsTab } from '../fixtures.js';

// «Настройки → Задачи» (BackgroundJobs). Ответы сервера подставные, как в llm-journal.spec.js: в демо задачи не идут (OFFLINE), а
// проверяется то, что рисует интерфейс и о чём он просит сервер. «Запустить сейчас» по-настоящему не вызывается никогда:
// POST перехвачен, в ScraperAPI и Telegram ничего не уходит
const NOW = Date.now();
const MIN = 60e3;

const job = (id, extra = {}) => ({
  id, group: 'lib', mode: 'btn', paid: false, every: 3 * 3600e3, next: NOW + 20 * MIN, off: '', blocked: '', until: 0, running: null, last: null, strip: [], runs: 0, ...extra,
});
const ran = (state, agoMin, extra = {}) => ({ id: 1, at: NOW - agoMin * MIN, ended: NOW - agoMin * MIN + 64e3, state, by: 'timer', summary: null, error: '', ...extra });

const JOBS = [
  job('lines', { running: { at: NOW - 6 * MIN, by: 'timer' }, last: ran('ok', 186, { summary: { indexed: 12 } }), strip: ['ok', 'ok', 'partial'], runs: 40 }),
  job('lookup', { group: 'sites', mode: 'confirm', paid: true, every: 6 * 3600e3, last: ran('error', 340, { error: 'ScraperAPI ответил HTTP 502: сервис недоступен' }), strip: ['error', 'ok', 'ok', 'ok'], runs: 4 }),
  job('bkp', { every: 3600e3, last: ran('ok', 22, { id: 3, summary: { made: 1 } }), strip: ['ok'], runs: 9 }),
  job('tlr', { every: 86400e3, blocked: 'paused', until: NOW + 90 * MIN, last: ran('skipped', 50, { id: 4, summary: { why: 'paused', site: 'deepl', until: NOW + 90 * MIN } }), strip: ['skipped'], runs: 1 }),
  job('tgd', { group: 'link', every: 86400e3, off: 'offline', blocked: 'offline' }),
  job('full', { mode: 'check', every: 0, next: 0, last: ran('ok', 8650, { id: 7, summary: { steps: 6, errors: 0 } }), strip: ['ok'], runs: 1 }),
  job('trash', { group: 'service', mode: 'none', every: 6 * 3600e3, last: ran('interrupted', 3000, { id: 8 }), strip: ['interrupted'], runs: 1 }),
  job('tgb', { group: 'link', every: 3600e3, last: null }),
];
const POLLS = [{ id: 'inbox', every: 15, on: true }, { id: 'seedbox', every: 60, on: false }, { id: 'relay', every: 30, on: false }];
const report = (extra = {}) => ({ now: NOW, keepDays: 30, jobs: JOBS, polls: POLLS, totals: { running: 1, error: 1, runs: 57 }, ...extra });

async function openJobs(page) {
  await menu(page, 'Настройки');
  await expect(page.locator('.settings-content')).toBeVisible();
  await openSettingsTab(page, 'Задачи');
}

test.describe('настройки: задачи', () => {
  test('список: итоги, «Сейчас» с идущим и упавшим, группы, причина у ошибки и пропуска, опросы; без «Запустить сейчас» у полной проверки и уборки', async ({ page }) => {
    await page.route(/\/api\/settings\/jobs$/, (route) => route.fulfill({ json: report() }));
    await openLibrary(page);
    await openJobs(page);
    const tab = page.locator('[data-section="jobs"]');
    await expect(tab.locator('[data-total="running"]')).toHaveText('1');
    await expect(tab.locator('[data-total="error"]')).toHaveText('1');
    await expect(tab.locator('[data-total="error"]')).toHaveClass(/jobs-bad/);
    await expect(tab.locator('[data-total="runs"]')).toHaveText('57');
    // Сначала «Сейчас»: идущее и упавшее; остальные — по группам (пустая группа не показывается), свёрнутые уборки — в «Служебных»
    await expect(tab.locator('.jl-cap')).toHaveText(['Сейчас', 'Библиотека', 'Связь', 'Служебные']);
    const now = tab.locator('.jl-items').first().locator('.jl-item');
    await expect(now).toHaveCount(2);
    await expect(now.nth(0)).toContainText('Индекс реплик');
    await expect(now.nth(0)).toContainText('Идёт');
    await expect(now.nth(1)).toContainText('Очередь поиска данных');
    await expect(now.nth(1).locator('.jl-line')).toHaveText('ScraperAPI ответил HTTP 502: сервис недоступен');
    // Спокойная «Готово» — без второй строки; пропущено — с причиной; выключена — со словом и причиной
    const bkp = tab.locator('.jl-item[data-id="bkp"]');
    await expect(bkp.locator('.jl-line')).toHaveCount(0);
    await expect(tab.locator('.jl-item[data-id="tlr"] .jl-line')).toContainText('сайт просит подождать до');
    await expect(tab.locator('.jl-item[data-id="tgd"]')).toContainText('Выключена');
    await expect(tab.locator('.jl-item[data-id="tgb"]')).toContainText('начнёт через 20 мин.');
    await expect(tab.locator('.jl-item[data-id="trash"] .jl-line')).toContainText('сервер перезапустили');
    // Опросы — одной коротким списком, без истории
    await expect(tab.locator('.poll-list li')).toHaveCount(3);
    await expect(tab.locator('.poll-list li[data-poll="seedbox"]')).toContainText('ждёт');
    await expect(tab.locator('.poll-list li[data-poll="inbox"]')).toContainText('работает');
    // Полная проверка: ссылка «Проверить всё», своей кнопки нет; у уборки кнопки нет совсем
    await tab.locator('.jl-item[data-id="full"] .jl-head').click();
    await expect(tab.locator('.jl-item[data-id="full"]').getByRole('button', { name: 'Проверить всё' })).toBeVisible();
    await expect(tab.locator('.jl-item[data-id="full"]').getByRole('button', { name: 'Запустить сейчас' })).toHaveCount(0);
    await tab.locator('.jl-item[data-id="trash"] .jl-head').click();
    await expect(tab.locator('.jl-item[data-id="trash"]').getByRole('button', { name: 'Запустить сейчас' })).toHaveCount(0);
  });

  test('раскрытая строка: описание, «Шла / Дальше / По расписанию», полоса из прошлых запусков, история и «Показать ещё» (с номера последней строки)', async ({ page }) => {
    const asked = [];
    const first = Array.from({ length: 30 }, (_, i) => ({ id: 100 - i, at: NOW - (i + 1) * 3 * 3600e3, ended: NOW - (i + 1) * 3 * 3600e3 + 62e3, state: i === 1 ? 'error' : 'ok', by: i === 4 ? 'manual' : 'timer', summary: i === 1 ? null : { checked: 12, found: i }, error: i === 1 ? 'ScraperAPI ответил HTTP 502' : '' }));
    await page.route(/\/api\/settings\/jobs$/, (route) => route.fulfill({ json: report() }));
    await page.route(/\/api\/settings\/jobs\/lookup\/history(\?.*)?$/, (route) => {
      const q = new URL(route.request().url()).searchParams;
      asked.push(Object.fromEntries(q));
      route.fulfill({ json: q.get('before') ? { rows: [{ id: 70, at: NOW - 40 * 3600e3, ended: NOW - 40 * 3600e3 + 5e3, state: 'ok', by: 'manual', summary: { asked: 9, found: 8 }, error: '' }], more: false } : { rows: first, more: true } });
    });
    await openLibrary(page);
    await openJobs(page);
    const lookup = page.locator('.jl-item[data-id="lookup"]');
    await lookup.locator('.jl-head').click();
    await expect(lookup.locator('.jl-head')).toHaveAttribute('aria-expanded', 'true');
    await expect(lookup.locator('.jl-about')).toContainText('по одной');
    await expect(lookup.locator('.jl-facts')).toContainText('раз в 6 часов, платная');
    await expect(lookup.locator('.jl-facts')).toContainText('1 мин 4 с');
    await expect(lookup.locator('.jl-gems .job-gem')).toHaveCount(4);
    const hist = lookup.locator('.jl-hist li');
    await expect(hist).toHaveCount(30);
    await expect(hist.nth(1)).toContainText('Ошибка');
    await expect(hist.nth(1)).toContainText('ScraperAPI ответил HTTP 502');
    await expect(hist.nth(4)).toContainText('вручную');
    await expect(hist.nth(0)).toContainText('проверено 12, найдено 0');
    await lookup.getByRole('button', { name: 'Показать ещё' }).click();
    await expect(hist).toHaveCount(31);
    expect(asked.at(-1)).toMatchObject({ before: '71', limit: '30' });
    await expect(lookup.getByRole('button', { name: 'Показать ещё' })).toHaveCount(0);
    // У ошибки — ссылка в «Журнал»: он часть того же раздела «Состояние», окно прокручивает к нему
    await lookup.getByRole('button', { name: 'Открыть в Журнале' }).click();
    await expect(page.locator('.settings-tab.active')).toContainText('Состояние');
    await expect(page.locator('.set-part', { hasText: 'Журнал' })).toBeInViewport();
  });

  test('«Запустить сейчас»: обычная задача уходит сразу; платная — через окно с цифрами от самой службы; отмена ничего не посылает; выключенная объясняет причину', async ({ page }) => {
    const posts = [];
    await page.route(/\/api\/settings\/jobs$/, (route) => route.fulfill({ json: report() }));
    await page.route(/\/api\/settings\/jobs\/[a-z0-9]+\/history(\?.*)?$/, (route) => route.fulfill({ json: { rows: [], more: false } }));
    await page.route(/\/api\/settings\/jobs\/lookup\/info$/, (route) => route.fulfill({ json: { info: { due: 12, used: 0, limit: 30, left: 30 } } }));
    await page.route(/\/api\/settings\/jobs\/[a-z0-9]+\/run$/, (route) => {
      posts.push({ url: route.request().url().split('/').slice(-2, -1)[0], body: route.request().postDataJSON() });
      route.fulfill({ json: { started: true } });
    });
    await openLibrary(page);
    await openJobs(page);
    // Обычная: без окна, confirmed — false
    const tgb = page.locator('.jl-item[data-id="tgb"]');
    await tgb.locator('.jl-head').click();
    await tgb.getByRole('button', { name: 'Запустить сейчас' }).click();
    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0]).toEqual({ url: 'tgb', body: { confirmed: false } });
    await expect(page.locator('.confirm-box')).toHaveCount(0);
    // Очередь поиска тратит кредиты ScraperAPI на itch.io — через окно, с числами очереди и дневного запаса; «Отмена» — ничего не ушло
    const lookup = page.locator('.jl-item[data-id="lookup"]');
    await lookup.locator('.jl-head').click();
    await lookup.getByRole('button', { name: 'Запустить сейчас' }).click();
    const box = page.locator('.confirm-box');
    await expect(box).toContainText('Запустить «Очередь поиска данных» сейчас?');
    await expect(box).toContainText('В очереди 12 игр');
    await expect(box).toContainText('осталось 30 из 30');
    await box.getByRole('button', { name: 'Отмена' }).click();
    await expect(box).toHaveCount(0);
    expect(posts.length).toBe(1);
    // «Запустить» — уходит с confirmed: true
    await lookup.getByRole('button', { name: 'Запустить сейчас' }).click();
    await page.locator('.confirm-box').getByRole('button', { name: 'Запустить сейчас' }).click();
    await expect.poll(() => posts.length).toBe(2);
    expect(posts[1]).toEqual({ url: 'lookup', body: { confirmed: true } });
    // Служба просит подождать — кнопка выключена, причина в подсказке
    const tlr = page.locator('.jl-item[data-id="tlr"]');
    await tlr.locator('.jl-head').click();
    const blocked = tlr.getByRole('button', { name: 'Запустить сейчас' });
    await expect(blocked).toBeDisabled();
    await expect(blocked).toHaveAttribute('data-tip', /Сайт просит подождать до/);
    // Сервер без выхода в сеть — тоже
    const tgd = page.locator('.jl-item[data-id="tgd"]');
    await tgd.locator('.jl-head').click();
    await expect(tgd.getByRole('button', { name: 'Запустить сейчас' })).toBeDisabled();
    // Идущая — кнопка выключена: «Уже идёт»
    const lines = page.locator('.jl-item[data-id="lines"]');
    await lines.locator('.jl-head').click();
    await expect(lines.getByRole('button', { name: 'Запустить сейчас' })).toHaveAttribute('data-tip', 'Уже идёт');
    expect(posts.length).toBe(2);
  });

  test('список обновляется сам: идущая задача кончается — слово меняется без перезагрузки', async ({ page }) => {
    // Список просит и окно настроек (итоги для списка разделов), и сама вкладка: считать запросы нельзя — «кончилось» включаем сами
    let finished = false;
    await page.route(/\/api\/settings\/jobs$/, (route) => {
      if (!finished) return route.fulfill({ json: report() });
      const jobs = JOBS.map((j) => (j.id === 'lines' ? { ...j, running: null, last: ran('ok', 0, { summary: { indexed: 3 } }) } : j));
      return route.fulfill({ json: report({ jobs, totals: { running: 0, error: 1, runs: 58 } }) });
    });
    await openLibrary(page);
    await openJobs(page);
    await expect(page.locator('[data-total="running"]')).toHaveText('1');
    finished = true;
    await expect(page.locator('[data-total="running"]')).toHaveText('0', { timeout: 15_000 });
    await expect(page.locator('.jl-items').first().locator('.jl-item')).toHaveCount(1);
  });
});
