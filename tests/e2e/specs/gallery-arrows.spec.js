import zlib from 'node:zlib';
import { test, expect, openLibrary, openGame } from '../fixtures.js';

// Стрелки просмотра галереи (владелец 11.12: у всех анимаций стрелка ведёт к следующей, а не по-разному). Шаг — одно «место»:
// анимация из кадров целиком, круг альбома из кругов, файл (вариант CG, движущийся файл). Пришли на анимацию — играет с первого
// кадра; у края ничего не происходит (нет паузы) и кнопки-стрелки в ту сторону нет. ←/→, кнопки и нажатие на картинку — одно и то же.
// В демо-библиотеке анимаций нет — подменяем оглавление «Starfall Inn», как в gallery-clips. Вкладка «Всё», шесть альбомов:
// A0 CG из трёх, A1 анимация, A2 анимация с порядком показа (seq), A3 два круга (второй — «один раз», первый показ долгий),
// A4 два файла, которые движутся сами, A5 анимация

const ID = 'Starfall_Inn';
const ALBUMS = [
  { key: 'img/pictures/trio', kind: 'cg', w: 64, h: 48, files: ['c1.png', 'c2.png', 'c3.png'], cover: 'c1.png' },
  { key: 'img/pictures/blink', kind: 'cg', anim: true, fps: 10, w: 64, h: 48, files: ['a1.png', 'a2.png', 'a3.png'], cover: 'a1.png' },
  { key: 'img/pictures/sway', kind: 'cg', anim: true, fps: 10, w: 64, h: 48, files: ['s1.png', 's2.png', 's3.png'], seq: [0, 1, 0, 2], cover: 's1.png' },
  // Первый показ второго круга — 800 мс: видно, что круг, в который пришли назад, начался с начала, а не встал на последнем кадре
  { key: 'scenes/EV010', kind: 'cg', anim: true, fps: 10, w: 64, h: 48, files: ['p1.png', 'p2.png', 'p3.png', 'p4.png', 'p5.png', 'p6.png'], cover: 'p1.png', clips: [0, 3], once: [1], delays: [100, 100, 100, 800, 100, 100] },
  { key: 'img/pictures/glow#loop', kind: 'animation', w: 64, h: 48, files: ['m1.png', 'm2.png'], cover: 'm1.png' },
  { key: 'img/pictures/wink', kind: 'cg', anim: true, fps: 10, w: 64, h: 48, files: ['z1.png', 'z2.png', 'z3.png'], cover: 'z1.png' },
];
const INDEX = { state: 'ready', v: 5, builtAt: 1765000000000, crypt: '', screen: { w: 64, h: 48 }, counts: { cg: 1, animation: 5 }, albums: ALBUMS };

const img = (page) => page.locator('.gallery-view > img:not(.gallery-layer)');
const counter = (page) => page.locator('.gallery-view .gallery-counter');
const play = (page) => page.locator('.gallery-view .gallery-bar .gallery-play', { hasText: /Пауза|Проиграть/ });
const prev = (page) => page.locator('.gallery-view .lightbox-nav.prev');
const next = (page) => page.locator('.gallery-view .lightbox-nav.next');

// PNG w×h одного цвета
function png(w, h, [r, g, b]) {
  const row = Buffer.alloc(w * 4 + 1);
  for (let x = 0; x < w; x++) row.set([r, g, b, 255], 1 + x * 4);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  const chunk = (type, data) => {
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(td.length + 8);
    out.writeUInt32BE(data.length, 0);
    td.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(td), td.length + 4);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const GREY = png(64, 48, [128, 128, 128]);

// Подмена игры; mode — «сервер» или «это устройство». Файлы игры (/raw — режим устройства, его рабочий поток) — тем же серым PNG
async function mock(page, mode = 'server') {
  await page.addInitScript((m) => { try { localStorage.setItem('rpg_gallery_work', m); } catch { /* без хранилища */ } }, mode);
  const ctx = page.context();
  await ctx.route(new RegExp(`/api/gallery/${ID}$`), (route) => route.fulfill({ json: INDEX }));
  await ctx.route(new RegExp(`/api/gallery/${ID}/(thumb|image|raw)\\?`), (route) => route.fulfill({ body: GREY, contentType: 'image/png' }));
  await page.route(/\/api\/favorites(\?.*)?$/, (route) => route.fulfill({ json: route.request().method() === 'GET' ? [] : { ok: true } }));
}

// Вкладка «Всё», плитка n (у A3 две плитки — по кругу)
async function openAt(page, n) {
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await page.locator('.act-gallery').click();
  await page.locator('.gallery-tabs .chip', { hasText: 'Всё' }).click({ timeout: 20_000 });
  await expect(page.locator('.gallery-tile')).toHaveCount(7);
  await page.locator('.gallery-tile').nth(n).click();
}

// Какие кадры показывает просмотр за ms миллисекунд (имя файла из адреса <img>)
const framesSeen = (page, ms) => page.evaluate(async (dur) => {
  const seen = new Set();
  const t0 = performance.now();
  while (performance.now() - t0 < dur) {
    const el = document.querySelector('.gallery-view > img:not(.gallery-layer)');
    seen.add(((el?.getAttribute('src') || '').match(/[a-z]\d\.png/) || [''])[0]);
    await new Promise((r) => setTimeout(r, 20));
  }
  return [...seen].filter(Boolean).sort();
}, ms);

// Мышь шевельнулась — панель и стрелки снова на виду (спрятанные не нажимаются)
let wiggle = 0;
const wake = (page) => page.mouse.move(400 + (wiggle++ % 2) * 20, 300);

test.describe('галерея: стрелка — следующая анимация', () => {
  test.beforeEach(async ({ page }) => { await mock(page); });

  test('вперёд и назад по всем видам альбомов: анимация играет с начала, у края ничего не происходит; Home и End', async ({ page }) => {
    await openAt(page, 1);
    // Анимация из кадров — одно место: в счёте только альбом
    await expect(counter(page)).toHaveText('Альбом 2 из 6');
    await expect(play(page)).toContainText('Пауза');
    expect(await framesSeen(page, 1200)).toEqual(['a1.png', 'a2.png', 'a3.png']);

    // → следующая анимация целиком, а не кадр 2 на паузе; и та, что с порядком показа, — тоже
    await page.keyboard.press('ArrowRight');
    await expect(counter(page)).toHaveText('Альбом 3 из 6');
    await expect(play(page)).toContainText('Пауза');
    expect(await framesSeen(page, 1200)).toEqual(['s1.png', 's2.png', 's3.png']);

    // Альбом из кругов — по кругам; круг «один раз» играет до конца и встаёт
    await page.keyboard.press('ArrowRight');
    await expect(counter(page)).toHaveText('Альбом 4 из 6, анимация 1 из 2');
    await expect(play(page)).toContainText('Пауза');
    await page.keyboard.press('ArrowRight');
    await expect(counter(page)).toHaveText('Альбом 4 из 6, анимация 2 из 2');
    await expect(img(page)).toHaveAttribute('src', /p6\.png/);
    await expect(play(page)).toContainText('Проиграть');

    // Файлы, которые движутся сами, — по файлам, счёт «анимация i из n»
    await page.keyboard.press('ArrowRight');
    await expect(counter(page)).toHaveText('Альбом 5 из 6, анимация 1 из 2');
    await expect(img(page)).toHaveAttribute('src', /m1\.png/);
    await page.keyboard.press('ArrowRight');
    await expect(counter(page)).toHaveText('Альбом 5 из 6, анимация 2 из 2');
    await expect(img(page)).toHaveAttribute('src', /m2\.png/);

    // Последнее место: стрелки вперёд нет, лишнее → не ставит анимацию на паузу
    await page.keyboard.press('ArrowRight');
    await expect(counter(page)).toHaveText('Альбом 6 из 6');
    await expect(play(page)).toContainText('Пауза');
    await expect(next(page)).toHaveCount(0);
    await expect(prev(page)).toHaveCount(1);
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(300);
    await expect(counter(page)).toHaveText('Альбом 6 из 6');
    await expect(play(page)).toContainText('Пауза');

    // Назад: в альбом движущихся файлов — на его последний файл
    await page.keyboard.press('ArrowLeft');
    await expect(counter(page)).toHaveText('Альбом 5 из 6, анимация 2 из 2');
    await page.keyboard.press('ArrowLeft');
    await expect(counter(page)).toHaveText('Альбом 5 из 6, анимация 1 из 2');
    // В альбом из кругов — на последний круг, и он играет с первого кадра (а не стоит на последнем)
    await page.keyboard.press('ArrowLeft');
    await expect(counter(page)).toHaveText('Альбом 4 из 6, анимация 2 из 2');
    await expect(img(page)).toHaveAttribute('src', /p4\.png/);
    await expect(play(page)).toContainText('Пауза');
    await expect(img(page)).toHaveAttribute('src', /p6\.png/);
    await expect(play(page)).toContainText('Проиграть');
    await page.keyboard.press('ArrowLeft');
    await expect(counter(page)).toHaveText('Альбом 4 из 6, анимация 1 из 2');
    await expect(play(page)).toContainText('Пауза');
    await page.keyboard.press('ArrowLeft');
    await expect(counter(page)).toHaveText('Альбом 3 из 6');
    await expect(play(page)).toContainText('Пауза');
    await page.keyboard.press('ArrowLeft');
    await expect(counter(page)).toHaveText('Альбом 2 из 6');
    await expect(play(page)).toContainText('Пауза');
    // В CG — на последний вариант, без таймера (у картинок «Проиграть кадры» — строка «Ещё», в панели кнопки нет; владелец 12.12)
    await page.keyboard.press('ArrowLeft');
    await expect(counter(page)).toHaveText('Альбом 1 из 6, кадр 3 из 3');
    await expect(img(page)).toHaveAttribute('src', /c3\.png/);
    await expect(play(page)).toHaveCount(0);
    await page.waitForTimeout(400);
    await expect(img(page)).toHaveAttribute('src', /c3\.png/);

    // Home — первое место, стрелки назад нет; End — последнее, анимация играет
    await page.keyboard.press('Home');
    await expect(counter(page)).toHaveText('Альбом 1 из 6, кадр 1 из 3');
    await expect(prev(page)).toHaveCount(0);
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(200);
    await expect(counter(page)).toHaveText('Альбом 1 из 6, кадр 1 из 3');
    await page.keyboard.press('End');
    await expect(counter(page)).toHaveText('Альбом 6 из 6');
    await expect(play(page)).toContainText('Пауза');
  });

  test('кнопки-стрелки и нажатие на картинку листают так же, как клавиши', async ({ page }) => {
    await openAt(page, 1);
    await expect(counter(page)).toHaveText('Альбом 2 из 6');
    await wake(page);
    await next(page).click();
    await expect(counter(page)).toHaveText('Альбом 3 из 6');
    await expect(play(page)).toContainText('Пауза');
    // Нажатие на картинку — вперёд, к первому кругу. По точке, а не по элементу: у играющей анимации <img> новый на каждый кадр
    const box = await page.locator('.gallery-view').boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(counter(page)).toHaveText('Альбом 4 из 6, анимация 1 из 2');
    await expect(play(page)).toContainText('Пауза');
    await wake(page);
    await prev(page).click();
    await expect(counter(page)).toHaveText('Альбом 3 из 6');
    await expect(play(page)).toContainText('Пауза');
  });

  test('полосу кадров потянули мышью — потом стрелка снова листает анимации, а не кадры полосы', async ({ page }) => {
    await openAt(page, 1);
    await expect(counter(page)).toHaveText('Альбом 2 из 6');
    const line = page.locator('.gallery-view .vseek .seek-line');
    await wake(page);
    const box = await line.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2);
    await page.mouse.up();
    await expect(line).not.toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(counter(page)).toHaveText('Альбом 3 из 6');
    await expect(play(page)).toContainText('Пауза');
  });
});

test('режим «это устройство»: стрелка ведёт к следующей анимации, она играет на холсте', async ({ page }) => {
  test.setTimeout(90_000);
  await mock(page, 'device');
  await openAt(page, 1);
  await expect(counter(page)).toHaveText('Альбом 2 из 6');
  await page.keyboard.press('ArrowRight');
  await expect(counter(page)).toHaveText('Альбом 3 из 6');
  await expect(page.locator('.gallery-view canvas.gallery-canvas')).toHaveCount(1);
  await expect(play(page)).toContainText('Пауза');
});
