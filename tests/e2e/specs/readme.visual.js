// Картинки README, страницы проекта (site/) и og:image — из библиотеки демо-сайта: игры, обложки, сцены и люди выдуманные, всё нарисовано
// кодом (api/scripts/demo-library.js и tests/demo/rich.js). Ничего не сравнивает: только снимает.
//   VISUAL=readme tests/e2e/run.sh                   — все картинки
//   VISUAL=readme tests/e2e/run.sh -g 'phone-scene'  — одна: в названии теста — имя файла
// Складывает в tests/e2e/report/readme/{rest,site}/img, как они лежат в репозитории: просмотреть глазами и скопировать поверх.
// Английские картинки — для README.md и README.de.md, *.ru.webp — для README.ru.md. rest/img/demo.gif собирается не здесь
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { test, expect, imagesLoaded, USER, DEMO_NOW } from '../fixtures.js';

const OUT = '/runner/e2e/report/readme';
const DESK = { viewport: { width: 1440, height: 900 } };
const FRAME = { viewport: { width: 1176, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const WORDS = {
  en: { library: 'Library', gallery: 'Gallery', scenes: 'Scenes', who: "Who's who", moments: 'Moments', hints: 'Hints', settings: 'Settings', analysis: 'Analysis', animations: /^Animations/ },
  ru: { library: 'Библиотека', gallery: 'Галерея', scenes: 'Сцены', who: 'Кто есть кто', moments: 'Моменты', hints: 'Подсказки', settings: 'Настройки', analysis: 'Разбор', animations: /^Анимации/ },
};

// ---- сохранение
// WebP втрое легче PNG, а разница на глаз не видна; page.screenshot его не умеет — снимаем командой самого браузера. scale — точки
// экрана: без него снимок телефона выходит вдвое мельче. Курсор в поле мигает — прячем. В файл идёт одна картинка, без цветового профиля
async function webp(page) {
  await page.evaluate(() => { document.documentElement.style.caretColor = 'transparent'; });
  const clip = await page.evaluate(() => ({ x: scrollX, y: scrollY, width: innerWidth, height: innerHeight, scale: devicePixelRatio }));
  const cdp = await page.context().newCDPSession(page);
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'webp', quality: 90, clip });
  await cdp.detach();
  const file = Buffer.from(data, 'base64');
  const image = file.subarray(file.indexOf('VP8 '));
  const head = Buffer.from('RIFF0000WEBP');
  head.writeUInt32LE(image.length + 4, 4);
  return Buffer.concat([head, image]);
}
const put = (file, data) => { const to = path.join(OUT, file); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, data); };

// Картинки — раскодированные начисто: уменьшенную обложку браузер сначала рисует грубо. Мышь — в пустом месте шапки: наведение
// подсветило бы карточку и запустило «превью на обложке»
async function settle(page, ms = 900) {
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await imagesLoaded(page);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => Promise.race([
    Promise.all([...document.images].filter((img) => img.complete && img.naturalWidth).map((img) => img.decode().catch(() => {}))),
    new Promise((done) => setTimeout(done, 3000)),
  ]));
  await page.waitForTimeout(ms);
}
const away = async (page) => { await page.mouse.move(720, 20); await page.waitForTimeout(300); };

// ---- куда идём
async function home(page) {
  await page.goto('/');
  await page.locator('.nav-tab').first().click(); // второй заход на той же странице открыл бы вкладку, где были
  await expect(page.locator('.shelf-card').first()).toBeVisible();
  await settle(page);
}
async function game(page, w, id) {
  await home(page);
  await page.locator('.nav-tab', { hasText: w.library }).click();
  await page.locator(`.library > .game-card[data-game="${id}"] .card-title`).click();
  await expect(page.locator('.modal-content')).toBeVisible();
  await settle(page);
}
const tab = async (page, name) => { await page.locator('.modal-content .modal-tab', { hasText: name }).click(); await settle(page, 1200); };
async function scenes(page, w) {
  await home(page);
  await page.locator('.nav-tab', { hasText: w.gallery }).click();
  await page.locator('.lib-tabs:visible [role="tab"]', { hasText: w.scenes }).click();
  await expect(page.locator('.scene-tile').first()).toBeVisible({ timeout: 20_000 });
  await settle(page, 1200);
}
async function scene(page, w) {
  await scenes(page, w);
  await page.locator('.scene-tile').first().click();
  await expect(page.locator('.scene .scene-text').first()).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(2500); // реплика допечаталась, кадр проявился
}
async function settings(page, w) {
  await home(page);
  await page.locator('.header-menu-btn').click();
  await page.locator('.header-menu-item', { hasText: w.settings }).click();
  await settle(page);
}

// ---- картинки README: имя файла → экран и путь к нему
const README = {
  library: [DESK, home],
  // Высота — чтобы окно кончалось сразу под рядом кадров, а у «Кто есть кто» помещалось целиком
  game: [{ viewport: { width: 1440, height: 844 } }, (page, w) => game(page, w, 'Starfall_Inn')],
  phone: [PHONE, home],
  'game-who': [{ viewport: { width: 1440, height: 940 } }, async (page, w) => { await game(page, w, 'Ember_and_Frost'); await tab(page, w.who); }],
  'game-moments': [DESK, async (page, w) => { await game(page, w, 'Starfall_Inn'); await tab(page, w.moments); }],
  'game-hints': [DESK, async (page, w) => {
    await game(page, w, 'The_Last_Lighthouse');
    await tab(page, w.hints);
    await page.locator('.modal-content input[type=search], .modal-content input[type=text]').last().fill('lamp');
    await page.keyboard.press('Enter');
    await settle(page, 2500);
  }],
  // Вкладка короткая: экран пониже и крупнее, те же 1440×900 точек
  translation: [{ viewport: { width: 1152, height: 720 }, deviceScaleFactor: 1.25 }, async (page, w) => {
    await game(page, w, 'Kristalnyi_Priliv');
    await page.locator('.modal-content .modal-actions .act-edit').click();
    await page.locator('.modal-content .edit-tools [data-tool="translate"]').click();
    await settle(page, 1200);
  }],
  // Эти три стоят в README рядом: все одной формы, как кадры игр, — сцена и анимация без чёрных полей
  gallery: [{ viewport: { width: 900, height: 689 }, deviceScaleFactor: 1.6 }, scenes],
  scene: [FRAME, scene],
  animation: [FRAME, async (page, w) => {
    // Покадровых анимаций в демо нет: альбом «Two sisters» помечен анимацией в ответе сервера, кадры — его же
    await page.route(/\/api\/gallery\/Ember_and_Frost(\?.*)?$/, async (route) => {
      const res = await route.fetch();
      const data = await res.json();
      for (const a of data.albums || []) if (a.key === 'img/pictures/sisters') Object.assign(a, { anim: true, fps: 2 });
      await route.fulfill({ response: res, json: data });
    });
    await game(page, w, 'Ember_and_Frost');
    await page.locator('.modal-content .act-gallery').click();
    await expect(page.locator('.gallery-tile').first()).toBeVisible({ timeout: 20_000 });
    await page.getByText(w.animations).first().click();
    await settle(page);
    await page.locator('.gallery-tile').first().click();
    await expect(page.locator('.gallery-view')).toBeVisible();
    await settle(page, 1500);
    await page.mouse.move(600, 600);
    await page.waitForTimeout(700);
  }, { hover: true }],
  settings: [DESK, settings],
  'settings-rig': [DESK, async (page, w) => { await settings(page, w); await page.locator('.settings-tab', { hasText: w.analysis }).click(); await settle(page); }],
  'phone-game': [PHONE, (page, w) => game(page, w, 'Starfall_Inn')],
  'phone-scene': [PHONE, scene],
  'phone-gallery': [PHONE, scenes],
  'phone-settings': [PHONE, settings],
};

// ---- игра VX Ace: своя, крошечная — тот же генератор, что у тестов, а картинку рисует её скрипт: ночная деревня и окно реплики
const VILLAGE = `
w, h = 544, 416
bmp = Bitmap.new(w, h)
sky = [[18, 14, 40], [24, 18, 52], [32, 24, 66], [42, 30, 82], [56, 38, 98], [74, 48, 112], [96, 58, 120]]
sky.each_with_index { |c, i| bmp.fill_rect(0, i * 30, w, 31, Color.new(*c)) }
seed = 7
60.times do
  seed = (seed * 1103515245 + 12345) % 2147483648
  x = seed % w
  seed = (seed * 1103515245 + 12345) % 2147483648
  y = seed % 170
  s = (x + y) % 3 == 0 ? 2 : 1
  bmp.fill_rect(x, y, s, s, Color.new(244, 239, 224))
end
(-20..20).each do |dy|
  dx = Math.sqrt(400 - dy * dy).to_i
  bmp.fill_rect(452 - dx, 64 + dy, dx * 2, 1, Color.new(242, 228, 168))
end
(-20..20).each do |dy|
  dx = Math.sqrt(400 - dy * dy).to_i
  bmp.fill_rect(462 - dx, 58 + dy, dx * 2, 1, Color.new(24, 18, 52)) if dy < 14
end
(0...w).each do |x|
  top = 196 + (Math.sin(x / 46.0) * 10).to_i + (Math.sin(x / 17.0) * 4).to_i
  bmp.fill_rect(x, top, 1, h - top, Color.new(22, 40, 34))
end
bmp.fill_rect(0, 252, w, h - 252, Color.new(30, 58, 40))
bmp.fill_rect(0, 300, w, 22, Color.new(120, 96, 62))
[[60, 214, 92, Color.new(150, 60, 48)], [196, 222, 76, Color.new(58, 86, 140)], [330, 210, 104, Color.new(120, 70, 120)]].each do |x, y, bw, roof|
  bh = 300 - y - 26
  (0...26).each { |r| bmp.fill_rect(x - 8 + r, y + r, bw + 16 - r * 2, 1, roof) }
  bmp.fill_rect(x, y + 26, bw, bh, Color.new(196, 160, 112))
  bmp.fill_rect(x + 12, y + 40, 14, 14, Color.new(250, 214, 96))
  bmp.fill_rect(x + bw - 26, y + 40, 14, 14, Color.new(250, 214, 96))
  bmp.fill_rect(x + bw / 2 - 8, 300 - 30, 16, 30, Color.new(72, 46, 30))
end
bmp.fill_rect(470, 238, 8, 62, Color.new(90, 64, 40))
(0...4).each { |i| bmp.fill_rect(474 - 26 + i * 2, 238 + i * 12, 52 - i * 4, 3, Color.new(150, 120, 80)) }
bmp.fill_rect(258, 276, 10, 10, Color.new(242, 201, 160))
bmp.fill_rect(256, 286, 14, 14, Color.new(58, 94, 168))
bmp.fill_rect(258, 270, 10, 6, Color.new(168, 80, 42))
bmp.fill_rect(8, 318, w - 16, 90, Color.new(12, 10, 18))
gold = Color.new(201, 168, 76)
[[8, 318, w - 16, 2], [8, 406, w - 16, 2], [8, 318, 2, 90], [w - 10, 318, 2, 90]].each { |r| bmp.fill_rect(*r, gold) }
bmp.font.size = 22
bmp.font.color = gold
bmp.draw_text(24, 326, 300, 26, "Miller Ada")
bmp.font.color = Color.new(236, 232, 220)
bmp.draw_text(24, 352, w - 48, 26, "The wheel stopped at midnight again.")
bmp.draw_text(24, 376, w - 48, 26, "Someone took the copper key from the brook.")
sprite = Sprite.new
sprite.bitmap = bmp
loop do
  Graphics.update
  Input.update
end
`;
function village() {
  const fx = createRequire(import.meta.url)('/runner/rgssFixture.cjs'); // api/src/utils/rgssFixture.js, подключает compose.yml
  const dir = fs.mkdtempSync('/tmp/readme-rgss-');
  try {
    fx.makeGame(dir, { engine: 'vxace', title: 'Copper Brook', script: VILLAGE });
    return fx.zipStored(dir);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ---- картинка для ссылок (og:image, 1200×630): знак, слово и главная
const OG = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Tiny5; src: url(/ui-fonts/tiny5-latin-400-normal.woff2) format('woff2'); }
body { margin: 0; background: #080706; color: #c9a84c; width: 1200px; height: 630px; position: relative; overflow: hidden; }
.mark { position: absolute; left: 72px; top: 150px; width: 150px; height: 150px; }
.word { position: absolute; left: 72px; top: 336px; font: 400 84px/1 Tiny5; letter-spacing: .06em; }
.rule { position: absolute; left: 72px; top: 450px; width: 96px; height: 4px; background: #7a6030; }
.shot { position: absolute; left: 470px; top: 132px; width: 690px; border: 1px solid rgba(201, 168, 76, .45); border-radius: 12px; }
</style><img class="mark" src="/favicon.svg" alt="">
<div class="word">MIMIKIN</div><div class="rule"></div><img class="shot" src="SHOT" alt="">`;

test.beforeAll(async ({ playwright, baseURL }) => {
  test.setTimeout(300_000);
  // Галереи сервер собирает по первому запросу: без этого «Сцены» и «Кто есть кто» на первых снимках пустые
  const api = await playwright.request.newContext({ baseURL });
  expect((await api.post('/api/login', { data: USER })).ok(), 'вход').toBeTruthy();
  for (const { id } of await (await api.get('/api/games')).json()) {
    await expect.poll(async () => (await (await api.get(`/api/gallery/${encodeURIComponent(id)}`)).json()).state, { timeout: 90_000 }).not.toBe('building');
  }
  // «Из игры» в окне: первый раз — шесть непроверенных кадров, а похожие друг на друга сервер убирает, когда замерит их
  await expect.poll(async () => (await (await api.get('/api/gallery/Starfall_Inn/picks')).json()).frames.length, { timeout: 60_000 }).toBeLessThan(6);
  await api.dispose();
});

const start = async (page, lang) => {
  await page.addInitScript((l) => localStorage.setItem('rpg_lang', l), lang);
  await page.clock.setFixedTime(DEMO_NOW);
};
for (const lang of ['en', 'ru']) {
  for (const [name, [screen, go, { hover } = {}]] of Object.entries(README)) {
    const file = `${name}${lang === 'en' ? '' : `.${lang}`}.webp`;
    test.describe(file, () => {
      test.use({ ...screen, locale: lang });
      test(`rest/img/${file}`, async ({ page }) => {
        await start(page, lang);
        await go(page, WORDS[lang]);
        if (!hover && !screen.isMobile) await away(page);
        put(`rest/img/${file}`, await webp(page));
      });
    });
  }
}

test.describe('страница проекта', () => {
  test.use({ locale: 'en' });
  // Рамка снимка на странице — 1440 / 690 (site.css, .screen). Окну игры — экран больше той же формы: ниже описания видны и кадры
  test('site/img/app-home.webp, app-game.webp, app-phone.webp, og.png', async ({ page, browser, context }) => {
    await start(page, 'en');
    await page.setViewportSize({ width: 1440, height: 690 });
    await home(page); await away(page);
    put('site/img/app-home.webp', await webp(page));
    await page.setViewportSize({ width: 1620, height: 776 });
    await game(page, WORDS.en, 'Starfall_Inn'); await away(page);
    put('site/img/app-game.webp', await webp(page));

    const phone = await browser.newContext({ ...PHONE, locale: 'en', storageState: await context.storageState() });
    const small = await phone.newPage();
    await start(small, 'en');
    await home(small);
    put('site/img/app-phone.webp', await webp(small));
    await phone.close();

    await page.setViewportSize({ width: 1440, height: 900 });
    await home(page); await away(page);
    const shot = await page.screenshot({ clip: { x: 0, y: 0, width: 1440, height: 762 } });
    await page.setViewportSize({ width: 1200, height: 630 });
    // На той же странице, а не на своей: шрифт и знак — с сервера библиотеки
    await page.setContent(OG.replace('SHOT', `data:image/png;base64,${shot.toString('base64')}`));
    await page.evaluate(() => document.fonts.load('84px Tiny5'));
    await settle(page);
    put('site/img/og.png', await page.screenshot());
  });
});

// Последней: игра остаётся в библиотеке и попала бы на другие снимки. Одна на все языки: в рамке игры подписей нет
test('rest/img/rgss.webp', async ({ page }) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => localStorage.setItem('rpg_lang', 'en'));
  await home(page);
  await page.locator('.nav-tab', { hasText: WORDS.en.library }).click();
  let folder = '';
  page.on('response', async (res) => {
    if (!/\/api\/games\/upload\/status\?/.test(res.url())) return;
    const st = await res.json().catch(() => null);
    if (st?.state === 'done') folder = st.folder;
  });
  await page.locator('.controls-zone input[type=file]').setInputFiles([{ name: 'copper-brook.zip', mimeType: 'application/zip', buffer: village() }]);
  await expect.poll(() => folder, { timeout: 60_000 }).not.toBe('');
  await game(page, WORDS.en, folder);
  await page.locator('.modal-content #modal-play-btn').click();
  await expect(page.locator('.game-frame iframe')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(40_000); // ядро 42 МБ без видеокарты рисует первый кадр не сразу
  put('rest/img/rgss.webp', await webp(page));
});
