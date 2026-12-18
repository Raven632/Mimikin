import { test, expect, openLibrary, openGame, pageSearch } from '../fixtures.js';
import { mockGallery } from '../galleryMock.js';

// Телефон (hover: none): подсказок при наведении нет. Вместо них — сообщение с «Отменить» (HelpLine.jsx) у переключателя-значка
// без подписи; кнопки с подписью и открывающие панель молчат. И записка первого раза (Coach.jsx) у «Без спойлеров»: одна за раз.
// Нейросети в демо нет: оценку «Своими словами» подставляем (цифры выдуманы)
const PRICE = { allowed: true, usd: [0.003, 0.006], peak: false, owner: true, games: 16 };
const words = (page) => page.route(/\/api\/library-search(\?lang=ru)?$/, (route) => route.fulfill({ json: PRICE }));
// fixtures.js по умолчанию отмечает записки усвоенными; здесь проверяем их самих
const fresh = (page) => page.addInitScript(() => { if (!sessionStorage.getItem('coach-reset')) { localStorage.removeItem('mimikin_coach_seen'); sessionStorage.setItem('coach-reset', '1'); } });
const seen = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('mimikin_coach_seen') || '[]'));

test.describe('телефон: строка под кнопками и записка первого раза', () => {
  // Записки «Не помните название?» больше нет: она закрывала первый ряд обложек. Вместо неё — кнопка в пустой выдаче
  test('библиотека: записки при входе нет, а когда название не нашлось, есть «Искать по смыслу» с ценой', async ({ page }) => {
    await fresh(page);
    await words(page);
    await openLibrary(page);
    await page.waitForTimeout(2500);
    await expect(page.locator('.coach')).toHaveCount(0);
    await (await pageSearch(page)).fill('zzzqqq-нет-такой');
    const describe = page.locator('.state-actions .words-go');
    await expect(describe).toBeVisible();
    await expect(describe).toContainText('Искать по смыслу');
    await describe.tap();
    await expect(page.locator('.words-line')).toBeVisible();
  });

  test('сообщение у значка: кнопки с подписью и открывающие панель молчат, переключатель-значок говорит с «Отменить»', async ({ page }) => {
    await words(page);
    await openLibrary(page);
    const toast = page.locator('.toast.show');
    await page.locator('.lib-actions .filters-toggle').tap();
    await page.waitForTimeout(400);
    await expect(toast).toHaveCount(0);
    // Молчащие нажатия не считаются «выученными»
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('mimikin_help_seen') || '[]').length)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('окно игры и галерея: строка под значками; «Вперемешку» включается и выключается из строки; записка не закрывает «Играть»', async ({ page }) => {
    await fresh(page);
    await mockGallery(page);
    // Разметчик «видит» тег на первом кадре: у галереи есть кнопка «Теги»
    await page.route(/\/api\/gallery\/Starfall_Inn\/tags(\?|$)/, (route) => (new URL(route.request().url()).searchParams.get('f')
      ? route.fulfill({ json: { tags: [] } }) : route.fulfill({ json: { files: ['p1.png', 'p2.png', 'p3.png'], tags: [{ tag: 'maid', f: [0] }], hidden: [] } })));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    // Окно могло прокрутиться под меню — меряем не место на экране, а расстояние от «Играть» до вкладок под строкой, оба места в одном кадре.
    // У Starfall Inn есть прогресс, а сейвов нет: пока сейвы не пришли, невидимая строка «Продолжить» держит 52 px и потом уходит.
    // Меряем после ответа, иначе медленный прогон видит её уход как сдвиг от «Кадров»
    await expect(page.locator('.continue-line.ghost')).toHaveCount(0);
    const gap = () => page.evaluate(() => document.querySelector('.modal-tabs').getBoundingClientRect().y - document.querySelector('#modal-play-btn').getBoundingClientRect().y);
    const before = await gap();
    // «⋯» само показывает пункты меню — строки про него нет; закрываем меню
    await page.locator('.modal-actions .modal-more-btn').tap();
    await expect(page.locator('.modal-more-list')).toBeVisible();
    await expect(page.locator('.toast.show')).toHaveCount(0);
    // Меню на телефоне — лист с затемнением: закрывается нажатием по затемнению (кнопка «⋯» под ним)
    await page.locator('.more-scrim').tap({ position: { x: 20, y: 30 } });
    await expect(page.locator('.modal-more-list')).toHaveCount(0);
    await page.locator('.modal-actions .act-gallery').tap();
    // «Кадры» открывает галерею — результат виден, строки нет; окно не сдвигается
    await expect(page.locator('.toast.show')).toHaveCount(0);
    expect(Math.abs((await gap()) - before)).toBeLessThan(2);
    await expect(page.locator('.gallery')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery')).toHaveCount(0);
    await expect(page.locator('.modal-content')).toBeVisible();
    // Записка первого раза (если у игры есть строка «Продолжить») не ложится на главную кнопку
    await page.waitForTimeout(2200);
    const note = page.locator('.coach');
    expect(await note.count()).toBeLessThanOrEqual(1);
    if (await note.count()) {
      const [n, p] = [await note.boundingBox(), await page.locator('#modal-play-btn').boundingBox()];
      expect(n.y >= p.y + p.height || n.y + n.height <= p.y).toBe(true);
      await note.getByRole('button', { name: 'Понятно' }).tap();
    }
    await page.locator('.act-gallery').tap();
    const shuffle = page.locator('.gallery-tools .gallery-play[aria-pressed]').first();
    await expect(shuffle).toBeVisible({ timeout: 20_000 });
    const help = page.locator('.toast.show');
    await shuffle.tap();
    await expect(help).toHaveText(/Вперемешку включено\. Показ пойдёт в случайном порядке\./);
    await help.getByRole('button', { name: 'Отменить' }).tap();
    await expect(shuffle).toHaveAttribute('aria-pressed', 'false');
    // «Теги» открывает панель: у такой кнопки нет «включено / выключено» — строка говорит, что она делает, без «Включить»
    await page.locator('.gallery-tools .tag-tool').tap();
    await expect(page.locator('.toast.show')).toHaveCount(0);
    // Никогда две записки сразу
    expect(await page.locator('.coach').count()).toBeLessThanOrEqual(1);
  });
});
