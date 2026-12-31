import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import fx from '../../rgssFixture.cjs';
import { test, expect, openLibrary } from '../fixtures.js';

// Игры на RPG Maker XP, VX и VX Ace, шаг 1: своя крошечная игра VX Ace (api/src/utils/rgssFixture.js, смонтирована в раннер,
// compose.yml) — настоящая загрузка через поле файла, окно игры без того, что держится на MV/MZ, ядро в рамке, сейвы на сервере,
// остановка игры с её собственным текстом. Чужих игр здесь нет и не будет (права, сотни мегабайт).
// Файлы игры — по запросу (оглавление, куски; api/src/rgss/player/lazyFs.js); нет оглавления — пакет целиком (запасной путь).
// Игра VX в зашифрованном архиве RGSS2A проверяет подсказку pre: ядро проходит заголовки всего архива, не качая его
// Ядро лежит в git (api/src/rgss/core/) и попадает в образ, так что тест идёт до конца и в GitHub CI. Если файлов ядра нет или они
// не прошли сверку, сервер отказывает понятными словами (rgss-core) — тогда тест это проверяет и пропускается, дальше идти не с чем.
// Проект rgss идёт последним (playwright.config.js): игры добавляет он

const FRAME = '.game-frame iframe';
const OK_TITLE = 'Mimikin RGSS Play';
const ERR_TITLE = 'Mimikin RGSS Crash';

// Кого убрать в корзину после теста: игры добавляет сам тест, чужие счётчики игр и корзины их видеть не должны
const added = [];
test.afterEach(async ({ page }) => {
  while (added.length) await page.request.delete(`/api/games/${encodeURIComponent(added.pop())}`);
});

// Архив игры. Метка времени в файле — каждый прогон своё содержимое: сервер не примет архив за прежнюю загрузку или
// уже лежащую игру (сверка файлов). archive — скрипты внутри архива движка (Game.rgss2a у VX, Game.rgss3a у VX Ace): сначала
// они, потом картинка на 3 МБ и маленькая в конце (её заголовок — у самого конца архива), отдельной папки Data нет;
// Mimikin/Flag.dat и файлы extra — тоже в архиве, в папке их нет
// scriptOpts и extra — добавки к игре (rgssFixture.scriptCode: музыка, перезапуск, файл по «Да»)
const ARCHIVES = { xp: ['Game.rgssad', 1], vx: ['Game.rgss2a', 1], vxace: ['Game.rgss3a', 3] };
function gameZip(script, title, { engine = 'vxace', archive = false, scriptOpts = {}, extra = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rgss-'));
  try {
    // Mimikin/Flag.dat игра перезаписывает до Save01 (см. scriptCode): не вышло — Save01 нет, тест падает
    const g = fx.makeGame(dir, { engine, title, script, scriptOpts, extra: { 'mimikin-run.txt': String(Date.now()), 'Mimikin/Flag.dat': 'game', ...extra } });
    if (archive) {
      const [name, version] = ARCHIVES[engine];
      const pad = Buffer.alloc(3 * 1024 * 1024);
      for (let i = 0; i < pad.length; i++) pad[i] = (i * 131 + (i >> 9)) & 0xff;
      fs.writeFileSync(path.join(dir, name), fx.rgssArchive(version, {
        [g.scripts]: fs.readFileSync(path.join(dir, g.scripts)),
        ...Object.fromEntries(Object.keys(extra).map((rel) => [rel, fs.readFileSync(path.join(dir, rel))])),
        'Graphics/Pictures/Pad.png': pad,
        'Graphics/Pictures/Last.png': Buffer.from('mimikin'),
        // Перезаписываемый файл — внутри архива: его папку страница знает только из оглавления (arch.dirs)
        'Mimikin/Flag.dat': fs.readFileSync(path.join(dir, 'Mimikin/Flag.dat')),
      }));
      for (const rel of ['Data', 'Mimikin', ...Object.keys(extra)]) fs.rmSync(path.join(dir, rel), { recursive: true, force: true });
    }
    return fx.zipStored(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Загрузка, как у человека, — через поле файла. Чем кончилась распаковка, видно из ответов сервера странице:
// { state: 'done', folder } или { state: 'error', reason }. Без ядра — отказ rgss-core тостом, и тест пропускается
async function upload(page, script, title, opts) {
  const states = [];
  const onResponse = async (res) => {
    if (!/\/api\/games\/upload\/status\?/.test(res.url())) return;
    const st = await res.json().catch(() => null);
    if (st) states.push(st);
  };
  page.on('response', onResponse);
  const name = `rgss-${script}-${Date.now()}.zip`;
  await page.locator('.controls-zone input[type=file]').setInputFiles([{ name, mimeType: 'application/zip', buffer: gameZip(script, title, opts) }]);
  const end = () => states.find((s) => s.state === 'done' || s.state === 'error');
  await expect.poll(() => !!end(), { timeout: 30_000, message: `распаковка ${name}` }).toBe(true);
  page.off('response', onResponse);
  const st = end();
  if (st.state === 'error' && st.reason === 'rgss-core') {
    await expect(page.locator('.toast.show')).toContainText('Движок для игр на VX Ace, VX и XP здесь не установлен');
    test.skip(true, 'ядра RGSS в этой сборке нет (api/src/rgss/core/)');
  }
  expect(st, JSON.stringify(st)).toMatchObject({ state: 'done' });
  added.push(st.folder);
  return st.folder;
}

// Окно новой игры — по её папке (id), название — из Game.ini
async function openAdded(page, id, title) {
  const card = page.locator(`.library > .game-card[data-game="${id}"]`);
  await expect(card).toBeVisible({ timeout: 15_000 });
  await card.locator('.card-title').click();
  const modal = page.locator('.modal-content');
  await expect(modal).toBeVisible();
  await expect(modal.locator('#modal-title')).toHaveText(title);
  return modal;
}

// Золотой прямоугольник игры в рамке (200×40 точек при её 544×416 — 5:1 при любом масштабе): самая высокая полоса строк, где золото
// идёт подряд одной длины, не короче 150 точек. Мимик загрузчика страницы тоже золотой, но из клеток разной ширины — такой полосы
// у него нет. Картинку рисует WebGL ядра, из холста её не прочитать: снимок рамки разбираем в самой странице (createImageBitmap)
async function goldBand(page) {
  const png = await page.locator(FRAME).screenshot();
  return page.evaluate(async ({ b64, gold }) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    const { data, width, height } = ctx.getImageData(0, 0, bmp.width, bmp.height);
    const near = (i) => Math.abs(data[i] - gold[0]) <= 24 && Math.abs(data[i + 1] - gold[1]) <= 24 && Math.abs(data[i + 2] - gold[2]) <= 24;
    const runs = [];
    for (let y = 0; y < height; y++) {
      let run = 0;
      let best = 0;
      for (let x = 0; x < width; x++) {
        run = near((y * width + x) * 4) ? run + 1 : 0;
        if (run > best) best = run;
      }
      runs.push(best);
    }
    let band = { w: 0, h: 0 };
    for (let y = 0; y < height;) {
      if (runs[y] < 150) { y++; continue; }
      let end = y;
      while (end + 1 < height && Math.abs(runs[end + 1] - runs[y]) <= 4) end++;
      if (end - y + 1 > band.h) band = { w: runs[y], h: end - y + 1 };
      y = end + 1;
    }
    return band;
  }, { b64: png.toString('base64'), gold: fx.GOLD });
}

// Сейвы игры на сервере — ключ = имя файла движка, значение = base64 его байтов. Marshal начинается с 04 08: в base64 это «BA» и
// третий знак g…j (в нём уже два бита следующего байта; у Hash «{», как в сейве фикстуры, — «BAh»)
const MARSHAL = /^BA[g-j]$/;
const saveHead = async (page, id, file) => {
  const res = await page.request.get(`/api/saves/${encodeURIComponent(id)}`);
  return res.ok() ? ((await res.json())[file]?.value || '').slice(0, 3) : '';
};
// Игра перезаписала Mimikin/Flag.dat во вложенной папке и прочла обратно — в Save01 строка "flag" (rgssFixture.scriptCode)
const flagWritten = async (page, id, file) => {
  const res = await page.request.get(`/api/saves/${encodeURIComponent(id)}`);
  const value = res.ok() ? (await res.json())[file]?.value || '' : '';
  return Buffer.from(value, 'base64').toString('latin1').includes('flag');
};

// Запросы страницы плеера к файлам игры: оглавление, куски (номер, путь, фоновый ли), pre, пакет
const IDX = /\/mimikin-[0-9a-f]{10}\.idx$/;
const PKG = /\/mimikin-[0-9a-f]{10}\.mkxpz$/;
function watchFiles(page) {
  const seen = { idx: 0, pkg: 0, pre: 0, pieces: [] };
  page.on('request', (req) => {
    const url = req.url();
    if (IDX.test(url)) seen.idx++;
    else if (PKG.test(url)) seen.pkg++;
    else if (/\/~pre\/[0-9a-f]{12}$/.test(url)) seen.pre++;
    else {
      const m = /\/~f\/[0-9a-f]{12}\/(\d+)\/(.+)$/.exec(url);
      if (m) seen.pieces.push({ c: Number(m[1]), path: decodeURIComponent(m[2]), bg: req.headers()['x-mimikin-bg'] === '1' });
    }
  });
  return seen;
}

// Ядро: какие сборки страница качала (12 hex сборки в адресе) и какие ей дал сервер (конфиг страницы в рамке)
const buildOf = (url) => (/\/rgss\/core\/([0-9a-f]{12})\//.exec(url || '') || [])[1];
function watchCores(page) {
  const cores = new Set();
  page.on('request', (req) => {
    if (/\/rgss\/core\/[0-9a-f]{12}\/mkxp-z_libretro\.wasm$/.test(req.url())) cores.add(buildOf(req.url()));
  });
  return cores;
}
const frameConfig = async (page) => JSON.parse(await page.frameLocator(FRAME).locator('#rgss-config').textContent());
const hasJspi = (page) => page.evaluate(() => typeof WebAssembly.Suspending === 'function' && typeof WebAssembly.promising === 'function');
// Браузер без JSPI (Safari до 27, Firefox до 153): прячем его до загрузки страниц, рамки игры тоже
const hideJspi = (page) => page.addInitScript(() => { delete WebAssembly.Suspending; delete WebAssembly.promising; });

// Замеры в рамке игры (addInitScript — в каждом кадре страницы, до её скриптов), всё в window.__mk:
//   - звук ядра: rwebaudio отдаёт его кусками AudioBufferSourceNode по ~10 мс — самый громкий отсчёт (peak) и сколько кусков не
//     тихие (loud);
//   - долгие задачи главного потока (longtask: [начало по часам, мс]; в WebKit их нет) и кадры самой страницы (raf). Свой цикл
//     requestAnimationFrame — исходной функцией: обёртку плеера (темп, пауза) он не трогает;
//   - какие импорты ядра останавливают стек (WebAssembly.Suspending): у сборки 3 — только ожидание файла
function probe() {
  if (window.__mk) return;
  const mk = { peak: 0, loud: 0, long: [], raf: [], suspending: null };
  window.__mk = mk;
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) mk.long.push([performance.timeOrigin + e.startTime, e.duration]);
    }).observe({ type: 'longtask', buffered: true });
  } catch { /* WebKit */ }
  const raf = window.requestAnimationFrame.bind(window);
  const tick = () => {
    mk.raf.push(performance.timeOrigin + performance.now());
    if (mk.raf.length > 4000) mk.raf.splice(0, 1000);
    raf(tick);
  };
  raf(tick);
  const Src = window.AudioBufferSourceNode;
  if (Src) {
    const start = Src.prototype.start;
    Src.prototype.start = function (...args) {
      try {
        const b = this.buffer;
        if (b) {
          let m = 0;
          for (let c = 0; c < b.numberOfChannels; c++) {
            const d = b.getChannelData(c);
            for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > m) m = Math.abs(d[i]);
          }
          if (m > mk.peak) mk.peak = m;
          if (m > 0.01) mk.loud++;
        }
      } catch { /* замер не мешает звуку */ }
      return start.apply(this, args);
    };
  }
  const WA = window.WebAssembly;
  if (WA) {
    // Обёртки Suspending помним сами: WebKit отдаёт вместо объекта Suspending обычную функцию, instanceof её не узнаёт
    const made = new Set();
    const Suspending = WA.Suspending;
    if (typeof Suspending === 'function') {
      WA.Suspending = function (f) { const s = new Suspending(f); made.add(s); return s; };
      WA.Suspending.prototype = Suspending.prototype;
    }
    const look = (imports) => {
      if (!made.size || !imports) return;
      // Emscripten кладёт один и тот же набор и в env, и в wasi_snapshot_preview1 — имена без повторов
      const out = new Set();
      for (const mod of Object.values(imports)) for (const [k, v] of Object.entries(mod || {})) if (made.has(v)) out.add(k);
      mk.suspending = [...out].sort();
    };
    for (const name of ['instantiateStreaming', 'instantiate']) {
      const f = WA[name];
      if (typeof f === 'function') WA[name] = function (src, imports, ...rest) { look(imports); return f.call(this, src, imports, ...rest); };
    }
  }
}
// Рамка игры как Frame (для evaluate)
const gameFrame = async (page) => (await page.locator(FRAME).elementHandle()).contentFrame();
const mk = async (page, f, arg) => (await gameFrame(page)).evaluate(f, arg);
// Выйти из игры кнопкой страницы: пока игра идёт, она сначала спрашивает, уходит второе нажатие (картинки ещё нет — сразу). Вопрос
// держится 4 с: на занятой машине второе нажатие может опоздать и спросить заново, поэтому нажимаем, пока рамка не ушла
async function toLibrary(page) {
  const home = page.frameLocator(FRAME).getByRole('button', { name: /библиотек/i });
  await home.click();
  await expect(async () => {
    if (await page.locator('.game-frame').count()) await home.click({ timeout: 2000 }).catch(() => {});
    await expect(page.locator('.game-frame')).toHaveCount(0, { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
}
// «Да» (Enter) — дольше кадра: движок опрашивает кнопки раз в кадр
async function pressOk(page) {
  await page.frameLocator(FRAME).locator('canvas').first().focus();
  await page.keyboard.down('Enter');
  await page.waitForTimeout(300);
  await page.keyboard.up('Enter');
}
// Байты сейва (Marshal) — строкой latin1: по ней ищем метки, которые игра положила в сейв
const saveText = async (page, id, file) => {
  const res = await page.request.get(`/api/saves/${encodeURIComponent(id)}`);
  return res.ok() ? Buffer.from((await res.json())[file]?.value || '', 'base64').toString('latin1') : '';
};
const MIDI = { 'Audio/BGM/Mimikin.mid': fx.midiFile() };

test('игра на VX Ace: загрузка, окно без кадров и моментов, картинка в рамке, сейвы на сервере, выход в библиотеку', async ({ page }) => {
  await openLibrary(page);
  const id = await upload(page, 'ok', OK_TITLE);
  const modal = await openAdded(page, id, OK_TITLE);

  // Кнопок, которые держатся на MV/MZ, нет — и строки, объясняющей их отсутствие, тоже (RTP игра не просит). Сейвы скачать и
  // загрузить можно
  await expect(modal.locator('.game-notice.rgss')).toHaveCount(0);
  await expect(modal.locator('.act-gallery')).toHaveCount(0);
  await modal.locator('.modal-more-btn').click();
  await expect(page.locator('.modal-more-item', { hasText: 'Скачать сейвы' })).toBeVisible();
  await expect(page.locator('.act-together')).toHaveCount(0);
  await expect(page.locator('.act-translate')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Сервер занят (429 на оглавление) — страница сама повторяет запуск через 5 с, нажимать ничего не нужно
  const files = watchFiles(page);
  const cores = watchCores(page);
  let indexAsks = 0;
  await page.route(IDX, (route) => (indexAsks++
    ? route.fallback()
    : route.fulfill({ status: 429, headers: { 'Retry-After': '5', 'Cache-Control': 'no-store' }, body: '' })));

  await modal.locator('#modal-play-btn').click();
  await expect(page.locator(FRAME)).toBeVisible();
  // Скрипт игры пишет Save01 сразу: дошёл до сервера — ядро стартовало и игра идёт
  await expect.poll(() => saveHead(page, id, 'Save01.rvdata2'), { timeout: 75_000, message: 'Save01.rvdata2 на сервере' }).toMatch(MARSHAL);
  expect(indexAsks, 'после 429 оглавление попросили ещё раз').toBeGreaterThanOrEqual(2);
  // Сборка 3 (JSPI) — там, где браузер её умеет (Chromium 137+), иначе сборка 2. На сборку 2 страница откатывается молча, поэтому без
  // этой проверки тест прошёл бы и с неподнявшейся сборкой 3
  const cfg = await frameConfig(page);
  expect(cfg.coreJspi, 'сервер дал сборку 3 рядом со сборкой 2').toBeTruthy();
  const jspi = await hasJspi(page);
  expect([...cores], jspi ? 'браузер с JSPI — только сборка 3' : 'без JSPI — сборка 2').toEqual([buildOf(jspi ? cfg.coreJspi.wasm : cfg.core.wasm)]);
  expect(await flagWritten(page, id, 'Save01.rvdata2'), 'файл игры во вложенной папке перезаписан').toBe(true);
  // Файлы по запросу: игра пришла кусками (Game.ini и скрипты — стартовым набором), пакета не было
  expect(files.pkg, 'пакет целиком не нужен').toBe(0);
  expect(files.pieces.map((p) => p.path)).toEqual(expect.arrayContaining(['Game.ini', 'Data/Scripts.rvdata2']));
  // Не нашли — в отчёте последняя полоса { w, h }
  await expect.poll(async () => {
    const band = await goldBand(page);
    return band.h >= 30 && band.w >= 4 * band.h && band.w <= 6 * band.h ? 'ok' : JSON.stringify(band);
  }, { timeout: 20_000, message: 'золотой прямоугольник игры в рамке' }).toBe('ok');

  // «Да» (Enter) — игра пишет Save02. Клавишу держим дольше кадра: движок опрашивает кнопки раз в кадр.
  // Сейв уходит, как только игра закрыла файл: опрос папки отдал бы его не раньше чем через секунду после записи
  let sentAt = 0;
  page.on('request', (req) => { if (!sentAt && req.method() !== 'GET' && /Save02\.rvdata2/.test(decodeURIComponent(req.url()))) sentAt = Date.now(); });
  await page.frameLocator(FRAME).locator('canvas').first().focus();
  const downAt = Date.now();
  await page.keyboard.down('Enter');
  await page.waitForTimeout(300);
  await page.keyboard.up('Enter');
  await expect.poll(() => saveHead(page, id, 'Save02.rvdata2'), { timeout: 20_000, message: 'Save02.rvdata2 на сервере' }).toMatch(MARSHAL);
  expect(sentAt - downAt, 'Save02 ушёл при закрытии файла, а не опросом').toBeLessThan(1000);

  await toLibrary(page);
  // Сыгранная игра: сейвы есть, а «Продолжить» и «Моменты» всё так же нет — встать на место умеет только MV/MZ
  await expect(modal.locator('.continue-line')).toHaveCount(0);
  await expect(modal.locator('.modal-tab', { hasText: 'Моменты' })).toHaveCount(0);
});

// Браузер без JSPI (Safari до 27, Firefox до 153) берёт сборку 2. В Chromium JSPI есть, поэтому прячем его до загрузки страниц,
// рамки игры тоже: иначе сборку 2 в браузере не проверил бы ни один тест. Игра ставит музыку MIDI: своего звукового шрифта в ядре
// нет (обе сборки без GMGSx) — звучит только наш TimGM6mb. Игра и её .mid — в Game.rgss3a: в папке .mid не видно, и шрифт ей
// дают за сам архив (mkxpConfig.usesMidi), иначе музыка молчала бы
test('игра на VX Ace в браузере без JSPI: сборка 2 ядра; игра и MIDI в архиве RGSS3A, MIDI звучит через TimGM6mb', async ({ page }) => {
  await hideJspi(page);
  await page.addInitScript(probe);
  await openLibrary(page);
  const id = await upload(page, 'ok', OK_TITLE, { archive: true, scriptOpts: { bgm: 'Audio/BGM/Mimikin' }, extra: MIDI });
  const modal = await openAdded(page, id, OK_TITLE);
  const cores = watchCores(page);
  const font = [];
  page.on('response', (res) => { if (/\/rgss\/soundfonts\/TimGM6mb\.sf2/.test(res.url())) font.push(res.status()); });
  await modal.locator('#modal-play-btn').click();
  await expect(page.locator(FRAME)).toBeVisible();
  await expect.poll(() => saveHead(page, id, 'Save01.rvdata2'), { timeout: 75_000, message: 'Save01.rvdata2 на сервере' }).toMatch(MARSHAL);
  expect(await flagWritten(page, id, 'Save01.rvdata2'), 'файл игры во вложенной папке перезаписан').toBe(true);
  expect([...cores], 'только сборка 2').toEqual([buildOf((await frameConfig(page)).core.wasm)]);
  expect(font, 'звуковой шрифт скачан').toEqual([200]);
  await expect.poll(() => mk(page, () => window.__mk.loud), { timeout: 20_000, message: 'звук MIDI на выходе ядра' }).toBeGreaterThan(20);
  expect(await mk(page, () => window.__mk.peak), 'громкость MIDI').toBeGreaterThan(0.05);
  await toLibrary(page);
});

// Дом стоит там, где у игр MV меню ⚙: одно нажатие не должно обрывать игру. На телефоне клавиши H нет — «Скрыть» двумя пальцами
test.describe('телефон', () => {
  test.use({ hasTouch: true });
  test('игра на VX Ace: дом сначала спрашивает; кнопка «скрыть» и касание двумя пальцами прячут игру, второе касание подряд её не возвращает; «Назад» телефона спрашивает, как дом; кнопки мимо картинки видны и лёжа', async ({ page }) => {
    await page.addInitScript(() => { if (window === window.top) { window.__row = []; window.addEventListener('message', (e) => { if (e.data?.type === 'rpg:pad-row') window.__row.push(e.data.right); }); } });
    await openLibrary(page);
    const id = await upload(page, 'ok', OK_TITLE);
    const modal = await openAdded(page, id, OK_TITLE);
    await modal.locator('#modal-play-btn').click();
    await expect(page.locator(FRAME)).toBeVisible();
    await expect.poll(async () => (await goldBand(page)).h >= 30, { timeout: 75_000, message: 'первая картинка' }).toBe(true);
    await page.setViewportSize({ width: 844, height: 390 });
    const g = page.frameLocator(FRAME);
    const home = g.getByRole('button', { name: /библиотек/i });
    const ask = g.locator('.leave-ask');

    // Одно нажатие — вопрос, игра на месте; касание картинки — играть дальше
    await home.tap();
    await expect(ask).toBeVisible();
    await expect(ask).toContainText('Несохранённое пропадёт');
    await page.touchscreen.tap(422, 200);
    await expect(ask).toBeHidden();
    // Не ответили — вопрос уходит сам, и следующее нажатие снова спрашивает, а не закрывает
    await home.tap();
    await expect(ask).toBeVisible();
    await expect(ask).toBeHidden({ timeout: 6000 });
    await home.tap();
    await expect(ask).toBeVisible();
    // Клавиши остались игре: Enter («да») — не нажатие дома
    await page.keyboard.press('Enter');
    await expect(ask).toBeHidden();
    await expect(page.locator('.game-frame')).toHaveCount(1);

    // Два пальца по очереди, как рука: первый, второй, первый поднялся, второй поднялся
    const cdp = await page.context().newCDPSession(page);
    const send = (type, xs) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: xs.map((x) => ({ x, y: 150, id: x })) });
    const two = async (hold = 0) => {
      // Разом, не дожидаясь ответа на каждое: ответ приходит, когда страница разобрала событие, а её главный поток занят ядром
      await Promise.all([send('touchStart', [380]), send('touchStart', [380, 460])]);
      if (hold) await page.waitForTimeout(hold);
      await Promise.all([send('touchEnd', [460]), send('touchEnd', [])]);
    };
    const quiet = g.locator('.quiet');
    await two(600);
    await page.waitForTimeout(300);
    await expect(quiet, 'долгое касание — не скрытие').toBeHidden();
    await two();
    await expect(quiet).toBeVisible();
    await page.waitForTimeout(300);
    await expect(quiet, 'поднятые пальцы не вернули игру').toBeVisible();
    // Первые 0,6 с тёмный экран касаний не слушает: второпях касаются дважды
    await page.waitForTimeout(500);
    await two();
    await expect(quiet).toBeHidden();
    // «Скрыть» на пульте: лёжа над джойстиком, стоя внизу посередине, вровень с «меню»
    const hide = g.getByRole('button', { name: 'Скрыть игру' });
    const mid = (l) => l.evaluate((el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    expect(Math.abs((await mid(hide))[0] - (await mid(g.locator('.stick')))[0])).toBeLessThan(2);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(async () => Math.round((await mid(hide))[0])).toBe(195);
    expect(Math.abs((await mid(hide))[1] - (await mid(g.locator('.btn-cancel')))[1])).toBeLessThan(2);
    await page.setViewportSize({ width: 844, height: 390 });
    await expect.poll(async () => Math.round((await mid(hide))[0])).toBeLessThan(100);
    const at = await mid(hide);
    await Promise.all([page.touchscreen.tap(...at), page.touchscreen.tap(...at)]);
    await page.waitForTimeout(300);
    await expect(quiet, 'второе касание подряд картинку не вернуло').toBeVisible();
    await page.waitForTimeout(500);
    // Возвращают тоже двумя касаниями, и второе — по «скрыть» под пальцем — игру снова не гасит
    await page.touchscreen.tap(...at);
    await page.waitForTimeout(120);
    await page.touchscreen.tap(...at);
    await page.waitForTimeout(600);
    await expect(quiet).toBeHidden();

    // Узкий экран: кнопки лежат на картинке, «скрыть» встаёт под дом и говорит рамке, сколько места заняла, — приглашение на неё не ляжет
    await page.setViewportSize({ width: 667, height: 375 });
    await expect(hide).toHaveClass(/top/);
    await expect.poll(() => page.evaluate(() => window.__row.at(-1))).toBe(56);
    await page.setViewportSize({ width: 844, height: 390 });
    await expect.poll(() => page.evaluate(() => window.__row.at(-1))).toBe(0);

    // Лёжа кнопки по бокам от картинки: ничего не закрывают и в покое видны
    const pad = g.locator('.pad');
    await expect(g.locator('.stick')).toBeVisible();
    await expect(pad).toHaveClass(/idle/, { timeout: 8000 });
    await expect.poll(() => pad.evaluate((el) => Number(getComputedStyle(el).opacity))).toBeCloseTo(0.7, 2);

    // «Назад» телефона — тот же вопрос, игра на месте; не ответили — играем дальше
    await page.goBack();
    await expect(ask).toBeVisible();
    await expect(ask).toBeHidden({ timeout: 6000 });
    await expect(page.locator('.game-frame')).toHaveCount(1);

    // Второе нажатие дома — уйти. И второе «Назад» — тоже
    await home.tap();
    await expect(ask).toBeVisible();
    await page.waitForTimeout(500);
    await page.goBack();
    await expect(page.locator('.game-frame')).toHaveCount(0, { timeout: 10_000 });
  });
});

test('игра на VX Ace упала при запуске: экран остановки с её текстом, без «Продолжить»', async ({ page }) => {
  await openLibrary(page);
  const id = await upload(page, 'err', ERR_TITLE);
  const modal = await openAdded(page, id, ERR_TITLE);
  await modal.locator('#modal-play-btn').click();
  const crash = page.locator('.game-crash');
  await expect(crash).toBeVisible({ timeout: 75_000 });
  await expect(crash).toContainText('MIMIKIN-ERR');
  await expect(crash.getByRole('button', { name: 'Перезапустить' })).toBeVisible();
  await expect(crash.getByRole('button', { name: /^Продолжить/ })).toHaveCount(0);
  await crash.getByRole('button', { name: 'В библиотеку' }).click();
  await expect(page.locator('.game-frame')).toHaveCount(0, { timeout: 10_000 });
});

test('игра на VX Ace без оглавления: запасной путь — пакет целиком; пакет занят — повтор через 5 с', async ({ page }) => {
  await openLibrary(page);
  const id = await upload(page, 'ok', OK_TITLE);
  const modal = await openAdded(page, id, OK_TITLE);
  const files = watchFiles(page);
  // Оглавления нет (сервер старый, сбой) — страница берёт пакет, ядро тем временем качается дальше
  await page.route(IDX, (route) => route.fulfill({ status: 404, headers: { 'Cache-Control': 'no-store' }, body: '' }));
  let packageAsks = 0;
  await page.route(PKG, (route) => (packageAsks++
    ? route.fallback()
    : route.fulfill({ status: 429, headers: { 'Retry-After': '5', 'Cache-Control': 'no-store' }, body: '' })));
  await modal.locator('#modal-play-btn').click();
  await expect(page.locator(FRAME)).toBeVisible();
  await expect.poll(() => saveHead(page, id, 'Save01.rvdata2'), { timeout: 75_000, message: 'Save01.rvdata2 на сервере' }).toMatch(MARSHAL);
  expect(packageAsks, 'после 429 пакет попросили ещё раз').toBeGreaterThanOrEqual(2);
  expect(await flagWritten(page, id, 'Save01.rvdata2'), 'файл игры во вложенной папке перезаписан (папки — из каталога ZIP64)').toBe(true);
  expect(files.pieces, 'кусков нет — игра из пакета').toEqual([]);
  await toLibrary(page);
});

// Файл стартового набора не дошёл, страница откатилась на пакет, а пакет ограничен 500 МБ (у файлов по запросу —
// 8 ГБ) — человек видел «Игра — 1944 МБ, в браузере до 500 МБ», хотя «Играть» игру пустил. Теперь — какой файл не дошёл
test('игра на VX Ace: файл стартового набора не дошёл, пакет «слишком большой» — экран «не догружается» с именем файла; «Перезапустить» поднимает игру', async ({ page }) => {
  await openLibrary(page);
  const id = await upload(page, 'ok', OK_TITLE);
  const modal = await openAdded(page, id, OK_TITLE);
  const files = watchFiles(page);
  const SCRIPTS = /\/~f\/[0-9a-f]{12}\/\d+\/Data\/Scripts\.rvdata2$/;
  await page.route(SCRIPTS, (route) => route.fulfill({ status: 500, headers: { 'Cache-Control': 'no-store' }, body: '' }));
  await page.route(PKG, (route) => route.fulfill({
    status: 413, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' },
    body: JSON.stringify({ error: 'x', reason: 'rgss-too-big', params: { size: 1944, limit: 500 } }),
  }));
  await modal.locator('#modal-play-btn').click();
  const crash = page.locator('.game-crash');
  await expect(crash.locator('#game-crash-title')).toHaveText('Игра не догружается', { timeout: 75_000 });
  await expect(crash.locator('.game-crash-why')).toContainText('Scripts.rvdata2');
  await expect(crash).not.toContainText('1944');
  expect(files.pkg, 'пакет попросили один раз — и не поверили его пределу').toBe(1);
  // Связь вернулась — новый запуск идёт по файлам
  await page.unroute(SCRIPTS);
  await page.unroute(PKG);
  await crash.getByRole('button', { name: 'Перезапустить' }).click();
  await expect.poll(() => saveHead(page, id, 'Save01.rvdata2'), { timeout: 75_000, message: 'Save01.rvdata2 на сервере' }).toMatch(MARSHAL);
  await expect(crash).toHaveCount(0);
  await toLibrary(page);
});

// Скрыли, пока ядро поднималось: картинки под тёмным экраном не будет, сколько ни жди, — это не «игра не догружается»
test('игра на VX Ace, скрытая на загрузке: и через полторы минуты темно, без экрана остановки; вернули — игра идёт', async ({ page }) => {
  await openLibrary(page);
  const id = await upload(page, 'ok', OK_TITLE);
  const modal = await openAdded(page, id, OK_TITLE);
  await modal.locator('#modal-play-btn').click();
  const g = page.frameLocator(FRAME);
  await expect(g.locator('.loader')).toBeVisible();
  await page.locator(FRAME).evaluate((el) => el.contentWindow.postMessage({ type: 'rpg:quiet-set', on: true }, '*'));
  await expect(g.locator('.quiet')).toBeVisible();
  // Загрузчик уходит через 15 с после старта ядра. Дальше — часы страницы вперёд: сторож смотрит раз в 5 с
  await expect(g.locator('.loader')).toBeHidden({ timeout: 75_000 });
  await mk(page, () => { const now = Date.now; Date.now = () => now() + 100e3; });
  await page.waitForTimeout(6000);
  await expect(page.locator('.game-crash')).toHaveCount(0);
  await page.locator(FRAME).evaluate((el) => el.contentWindow.postMessage({ type: 'rpg:quiet-set', on: false }, '*'));
  await expect.poll(async () => (await goldBand(page)).h >= 30, { timeout: 20_000, message: 'картинка вернулась' }).toBe(true);
  await toLibrary(page);
});

test('игра на VX в архиве RGSS2A: заголовки архива — из подсказки pre, архив целиком не качается', async ({ page }) => {
  await openLibrary(page);
  const title = 'Mimikin RGSS2A Play';
  const id = await upload(page, 'ok', title, { engine: 'vx', archive: true });
  const modal = await openAdded(page, id, title);
  const files = watchFiles(page);
  await modal.locator('#modal-play-btn').click();
  await expect(page.locator(FRAME)).toBeVisible();
  // Скрипты лежат только в архиве: Save01 на сервере — ядро нашло их через архив
  await expect.poll(() => saveHead(page, id, 'Save01.rvdata'), { timeout: 75_000, message: 'Save01.rvdata на сервере' }).toMatch(MARSHAL);
  expect(await flagWritten(page, id, 'Save01.rvdata'), 'файл внутри архива перезаписан (папки — из arch.dirs)').toBe(true);
  expect(files.pre, 'подсказка pre').toBeGreaterThanOrEqual(1);
  expect(files.pkg).toBe(0);
  // Без pre ядро прочло бы заголовок последней записи — у конца архива (3 МБ, кусок 12 из 256 КиБ). Не фоном игра брала только
  // начало: скрипты и упреждение за ними
  const arch = files.pieces.filter((p) => p.path === 'Game.rgss2a');
  expect(arch.length, 'скрипты — из архива кусками').toBeGreaterThan(0);
  const far = arch.filter((p) => !p.bg && p.c >= 8);
  expect(far, JSON.stringify(arch)).toEqual([]);
  await toLibrary(page);
});

// Три движка на том ядре, что выбрал браузер: титул (золотой прямоугольник), «Да» → Save02, перезапись файла во вложенной папке,
// музыка MIDI (XP и VX ставят звуковой шрифт при старте движка, VX Ace — при первом MIDI). Сейв закрывается через PhysicsFS, а
// она зовёт fsync: в сборке 3 это обычный импорт, не остановка стека (иначе запись не из кадра роняла бы ядро),
// поэтому останавливает стек только ожидание файла. Второй запуск: сейв прошлой сессии дошёл до игры — она пишет Save03
for (const [engine, name, ext] of [['xp', 'XP', 'rxdata'], ['vx', 'VX', 'rvdata'], ['vxace', 'VX Ace', 'rvdata2']]) {
  test(`игра на ${name}: титул, «Да», сейвы, MIDI через TimGM6mb; после перезапуска игра видит свой сейв`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.addInitScript(probe);
    await openLibrary(page);
    const title = `Mimikin ${name} Round`;
    const id = await upload(page, 'ok', title, { engine, scriptOpts: { bgm: 'Audio/BGM/Mimikin', again: true }, extra: MIDI });
    const modal = await openAdded(page, id, title);
    const cores = watchCores(page);
    const font = [];
    page.on('response', (res) => { if (/\/rgss\/soundfonts\/TimGM6mb\.sf2/.test(res.url())) font.push(res.status()); });

    await modal.locator('#modal-play-btn').click();
    await expect(page.locator(FRAME)).toBeVisible();
    await expect.poll(() => saveHead(page, id, `Save01.${ext}`), { timeout: 75_000, message: `Save01.${ext} на сервере` }).toMatch(MARSHAL);
    expect(await flagWritten(page, id, `Save01.${ext}`), 'файл игры во вложенной папке перезаписан').toBe(true);
    const cfg = await frameConfig(page);
    const jspi = await hasJspi(page);
    expect([...cores], jspi ? 'браузер с JSPI — только сборка 3' : 'без JSPI — сборка 2').toEqual([buildOf(jspi ? cfg.coreJspi.wasm : cfg.core.wasm)]);
    await expect.poll(async () => {
      const band = await goldBand(page);
      return band.h >= 30 && band.w >= 4 * band.h && band.w <= 6 * band.h ? 'ok' : JSON.stringify(band);
    }, { timeout: 20_000, message: 'золотой прямоугольник игры в рамке' }).toBe('ok');
    expect(font, 'звуковой шрифт скачан').toEqual([200]);
    await expect.poll(() => mk(page, () => window.__mk.loud), { timeout: 20_000, message: 'звук MIDI на выходе ядра' }).toBeGreaterThan(20);
    expect(await mk(page, () => window.__mk.peak), 'громкость MIDI').toBeGreaterThan(0.05);
    if (jspi) expect(await mk(page, () => window.__mk.suspending), 'стек останавливает только ожидание файла').toEqual(['mimikin_lazy_wait']);

    await pressOk(page);
    await expect.poll(() => saveHead(page, id, `Save02.${ext}`), { timeout: 20_000, message: `Save02.${ext} на сервере` }).toMatch(MARSHAL);
    expect(await saveHead(page, id, `Save03.${ext}`), 'Save03 — только после перезапуска').toBe('');
    await toLibrary(page);

    await modal.locator('#modal-play-btn').click();
    await expect(page.locator(FRAME)).toBeVisible();
    await expect.poll(() => saveText(page, id, `Save03.${ext}`), { timeout: 75_000, message: 'игра увидела Save02 прошлой сессии' }).toContain('again');
    await toLibrary(page);
  });
}

// Файл по запросу приходит посреди игры, сервер отвечает поздно. Игра читает Mimikin/Late.dat только по «Да» и кладёт его байты
// в Save02. Сборка 3: кадр ядра ждёт (страница живая: свои кадры идут, долгих задач нет), через 2 с — «Жду файл…»; байты пришли —
// игра идёт дальше с ними. Сборка 2: прежний синхронный запрос — страница стоит, но байты те же
const LATE = /\/~f\/[0-9a-f]{12}\/\d+\/Mimikin\/Late\.dat$/;
function lateGame() {
  const mark = `MIMIKIN-LATE-${Date.now()}`;
  const body = Buffer.from(mark + 'L'.repeat(64 * 1024));
  return { mark, extra: { 'Mimikin/Late.dat': body }, scriptOpts: { late: 'Mimikin/Late.dat' } };
}
// Держит ответы на куски Late.dat, пока тест не отпустит (hold), и помнит запросы. До hold — без задержки (фон после первой картинки)
function holdLate(page) {
  const st = { asks: [], gate: null, release: () => {} };
  st.hold = () => { st.gate = new Promise((r) => { st.release = r; }); };
  return page.route(LATE, async (route) => {
    st.asks.push({ at: Date.now(), bg: route.request().headers()['x-mimikin-bg'] === '1', held: !!st.gate });
    if (st.gate) await st.gate;
    await route.fallback();
  }).then(() => st);
}

test('сборка 3 (JSPI): файл игры пришёл поздно — «Жду файл…», страница живая, игра идёт дальше с этими байтами', async ({ page }) => {
  await page.addInitScript(probe);
  await openLibrary(page);
  test.skip(!(await hasJspi(page)), 'в этом браузере нет JSPI — сборка 3 не берётся');
  const late = lateGame();
  const id = await upload(page, 'ok', OK_TITLE, late);
  const modal = await openAdded(page, id, OK_TITLE);
  const st = await holdLate(page);
  await modal.locator('#modal-play-btn').click();
  await expect(page.locator(FRAME)).toBeVisible();
  await expect.poll(() => saveHead(page, id, 'Save01.rvdata2'), { timeout: 75_000, message: 'Save01.rvdata2 на сервере' }).toMatch(MARSHAL);
  expect((await frameConfig(page)).coreJspi, 'сервер дал сборку 3').toBeTruthy();
  await expect.poll(async () => (await goldBand(page)).h >= 30, { timeout: 20_000, message: 'первая картинка' }).toBe(true);

  st.hold();
  const t0 = Date.now();
  await pressOk(page);
  const wait = page.frameLocator(FRAME).locator('.wait');
  await expect(wait).toBeVisible({ timeout: 8_000 });
  await expect(wait).toContainText('Жду файл с сервера…');
  await expect(wait.getByRole('button', { name: 'Выйти' })).toBeVisible();
  // Ждём ещё: страница рисует свои кадры, пока кадр ядра стоит
  await page.waitForTimeout(Math.max(0, t0 + 5000 - Date.now()));
  const t1 = Date.now();
  st.release();
  await expect.poll(() => saveText(page, id, 'Save02.rvdata2'), { timeout: 20_000, message: 'Save02 с байтами Late.dat' }).toContain(late.mark);
  await expect(wait).toBeHidden();
  expect(st.asks.some((a) => a.held && !a.bg), JSON.stringify(st.asks)).toBe(true);
  const m = await mk(page, () => ({ long: window.__mk.long, raf: window.__mk.raf }));
  // Окно ожидания — от нажатия (+0,5 с: кадр, в котором игра начала читать) до ответа сервера
  const longest = Math.max(0, ...m.long.filter(([at]) => at >= t0 + 500 && at <= t1).map(([, ms]) => ms));
  const frames = m.raf.filter((at) => at >= t0 + 1000 && at <= t1).length;
  const note = `сборка 3: ожидание ${t1 - t0} мс, кадров страницы ${frames}, самая долгая задача ${Math.round(longest)} мс`;
  test.info().annotations.push({ type: 'wait', description: note });
  console.log(note);
  expect(longest, 'главный поток не стоит').toBeLessThan(200);
  expect(frames / ((t1 - t0 - 1000) / 1000), 'кадров страницы в секунду').toBeGreaterThan(20);
  await toLibrary(page);
});

test('сборка 2: файл игры пришёл поздно — синхронный запрос по-прежнему отдаёт игре те же байты', async ({ page, browserName }) => {
  await hideJspi(page);
  await page.addInitScript(probe);
  await openLibrary(page);
  const late = lateGame();
  const id = await upload(page, 'ok', OK_TITLE, late);
  const modal = await openAdded(page, id, OK_TITLE);
  const st = await holdLate(page);
  await modal.locator('#modal-play-btn').click();
  await expect(page.locator(FRAME)).toBeVisible();
  await expect.poll(() => saveHead(page, id, 'Save01.rvdata2'), { timeout: 75_000, message: 'Save01.rvdata2 на сервере' }).toMatch(MARSHAL);
  await expect.poll(async () => (await goldBand(page)).h >= 30, { timeout: 20_000, message: 'первая картинка' }).toBe(true);
  st.hold();
  // Синхронный запрос держит страницу, и даже отпускание клавиши ждёт его конца: отпускаем ответ по таймеру теста
  const t0 = Date.now();
  let t1 = 0;
  const timer = setTimeout(() => { t1 = Date.now(); st.release(); }, 3000);
  await pressOk(page);
  clearTimeout(timer);
  if (!t1) { t1 = Date.now(); st.release(); }
  await expect.poll(() => saveText(page, id, 'Save02.rvdata2'), { timeout: 20_000, message: 'Save02 с байтами Late.dat' }).toContain(late.mark);
  await expect(page.frameLocator(FRAME).locator('.wait')).toBeHidden();
  // Синхронный XHR WebKit мимо page.route: там проверяем только байты
  if (browserName !== 'webkit') expect(st.asks.some((a) => a.held && !a.bg), JSON.stringify(st.asks)).toBe(true);
  const m = await mk(page, () => ({ long: window.__mk.long, raf: window.__mk.raf }));
  const longest = Math.max(0, ...m.long.filter(([at]) => at >= t0 - 1000 && at <= t1 + 1000).map(([, ms]) => ms));
  const frames = m.raf.filter((at) => at >= t0 + 1000 && at <= t1).length;
  const note = `сборка 2: ожидание ${t1 - t0} мс, кадров страницы ${frames}, самая долгая задача ${Math.round(longest)} мс`;
  test.info().annotations.push({ type: 'wait', description: note });
  console.log(note);
  await toLibrary(page);
});

// Сборка 3 не собралась в этом браузере (сломанный wasm) — страница сама берёт сборку 2, игра идёт, и отказ запоминается для этой
// сборки: следующий запуск сборку 3 уже не качает. Обрыв скачивания — дело связи: сборка 2 сейчас, но в следующий раз снова сборка 3
const CORE_WASM = /\/rgss\/core\/[0-9a-f]{12}\/mkxp-z_libretro\.wasm$/;
const NO_JSPI_KEY = 'mimikin.rgss.noJspi';
for (const [how, breakIt, remember] of [
  ['не собралась (сломанный wasm)', (route) => route.fulfill({ status: 200, contentType: 'application/wasm', headers: { 'Cache-Control': 'no-store' }, body: Buffer.concat([Buffer.from('0061736d01000000', 'hex'), Buffer.alloc(4096, 0xff)]) }), true],
  ['не скачалась (обрыв)', (route) => route.abort('connectionreset'), false],
]) {
  test(`сборка 3 ${how}: игра идёт на сборке 2; отказ запомнен — ${remember ? 'да' : 'нет'}`, async ({ page }) => {
    test.setTimeout(240_000);
    await openLibrary(page);
    test.skip(!(await hasJspi(page)), 'в этом браузере нет JSPI — сборка 3 не берётся');
    const id = await upload(page, 'ok', OK_TITLE);
    const modal = await openAdded(page, id, OK_TITLE);
    const asked = [];
    let broken = '';
    await page.route(CORE_WASM, (route) => {
      asked.push(buildOf(route.request().url()));
      if (!broken) { broken = buildOf(route.request().url()); return breakIt(route); }
      return route.fallback();
    });
    await modal.locator('#modal-play-btn').click();
    await expect(page.locator(FRAME)).toBeVisible();
    await expect.poll(() => saveHead(page, id, 'Save01.rvdata2'), { timeout: 90_000, message: 'Save01.rvdata2 на сервере' }).toMatch(MARSHAL);
    const cfg = await frameConfig(page);
    expect(broken, 'первой просили сборку 3').toBe(buildOf(cfg.coreJspi.wasm));
    expect(asked, 'потом сборку 2').toEqual([buildOf(cfg.coreJspi.wasm), buildOf(cfg.core.wasm)]);
    expect(await mk(page, (key) => localStorage.getItem(key), NO_JSPI_KEY)).toBe(remember ? buildOf(cfg.coreJspi.js) : null);
    await toLibrary(page);

    asked.length = 0;
    await modal.locator('#modal-play-btn').click();
    await expect(page.locator(FRAME)).toBeVisible();
    await expect.poll(() => asked.length, { timeout: 60_000, message: 'ядро попросили' }).toBeGreaterThan(0);
    await expect.poll(async () => (await goldBand(page)).h >= 30, { timeout: 75_000, message: 'первая картинка' }).toBe(true);
    expect(asked, remember ? 'запомнила: сразу сборка 2' : 'не запомнила: снова сборка 3').toEqual([buildOf(remember ? cfg.core.wasm : cfg.coreJspi.wasm)]);
    await toLibrary(page);
  });
}
