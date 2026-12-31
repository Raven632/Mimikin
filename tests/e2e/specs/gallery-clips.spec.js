import zlib from 'node:zlib';
import { test, expect, openLibrary, openGame } from '../fixtures.js';

// Альбом события из нескольких кругов (clips, once у сервера) играет по одному кругу, как игра: стрелки листают круги,
// счёт «анимация i из n», круг «один раз» встаёт на последнем кадре, сердечко берёт только круг на экране.
// В демо-библиотеке покадровых анимаций нет, поэтому, как в gallery-viewer, подменяем оглавление «Starfall Inn»:
// шесть кадров, два круга — кадры 1–3 и 4–6; второй игра показывает один раз. Альбомы без clips — в gallery-viewer

const ID = 'Starfall_Inn';
const FILES = ['p1.png', 'p2.png', 'p3.png', 'p4.png', 'p5.png', 'p6.png'];
const ALBUM = { key: 'scenes/EV010', kind: 'cg', anim: true, fps: 10, w: 64, h: 48, files: FILES, cover: 'p1.png', clips: [0, 3], once: [1] };
const INDEX = { state: 'ready', v: 5, builtAt: 1765000000000, crypt: '', screen: { w: 64, h: 48 }, counts: { cg: 1 }, albums: [ALBUM] };
const img = (page) => page.locator('.gallery-view > img:not(.gallery-layer)');
const counter = (page) => page.locator('.gallery-view .gallery-counter');
const play = (page) => page.locator('.gallery-view .gallery-bar .gallery-play', { hasText: /Пауза|Проиграть/ });

// PNG w×h одного цвета (для режима «это устройство»)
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

// Подмена игры. mode — выбор «сервер» или «это устройство»; сердечки — в favs (тело каждого PUT)
async function mock(page, mode, index = INDEX) {
  await page.addInitScript((m) => { try { localStorage.setItem('rpg_gallery_work', m); } catch { /* без хранилища */ } }, mode);
  const favs = [];
  await page.route(new RegExp(`/api/gallery/${ID}$`), (route) => route.fulfill({ json: index }));
  await page.route(new RegExp(`/api/gallery/${ID}/(thumb|image)\\?`), (route) => route.fulfill({ body: GREY, contentType: 'image/png' }));
  await page.route(/\/api\/favorites(\?.*)?$/, (route) => {
    const req = route.request();
    if (req.method() === 'PUT') { favs.push(req.postDataJSON()); return route.fulfill({ json: { success: true } }); }
    return route.fulfill({ json: [] });
  });
  return favs;
}

async function openAlbum(page) {
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await page.locator('.act-gallery').click();
  await page.locator('.gallery-tile').first().click({ timeout: 20_000 });
}

// Какие кадры показывает просмотр за ms миллисекунд (адрес <img> или, на устройстве, нет — тогда не вызывать)
const framesSeen = (page, ms) => page.evaluate(async (dur) => {
  const seen = new Set();
  const t0 = performance.now();
  while (performance.now() - t0 < dur) {
    // Элемент берём заново: просмотр может пересоздать <img> при смене кадра
    const el = document.querySelector('.gallery-view > img:not(.gallery-layer)');
    seen.add(((el?.getAttribute('src') || '').match(/p\d\.png/) || [''])[0]);
    await new Promise((r) => setTimeout(r, 20));
  }
  return [...seen];
}, ms);

test.describe('галерея: анимация по кругам', () => {
  test('режим «сервер»: плитка на каждый круг, счёт по кругам, стрелки листают круги, кадры не выходят за круг', async ({ page }) => {
    const favs = await mock(page, 'server');
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await expect(page.locator('.gallery-tile').first()).toBeVisible({ timeout: 20_000 });
    // Альбом из двух кругов — две плитки: все анимации видно сразу; вкладка считает плитки
    await expect(page.locator('.gallery-tile')).toHaveCount(2);
    await expect(page.locator('.tile-cap-n')).toHaveText(['анимация 1 из 2', 'анимация 2 из 2']);
    // Вторая плитка открывает свой круг, закрытие возвращает фокус на неё же
    await page.locator('.gallery-tile').nth(1).click();
    await expect(counter(page)).toHaveText('Анимация 2 из 2');
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery-tile[data-clip="1"]')).toBeFocused();
    await page.locator('.gallery-tile').first().click();

    await expect(counter(page)).toHaveText('Анимация 1 из 2');
    // Полоса — по кадрам круга, а не всего альбома
    await expect(page.locator('.gallery-view .vseek .seek-time').last()).toHaveText('3');
    expect((await framesSeen(page, 1200)).sort()).toEqual(['p1.png', 'p2.png', 'p3.png']);

    // Сердечко — кругу на экране: три кадра, первый — ключ
    await page.locator('.gallery-view .gallery-fav').click();
    await expect.poll(() => favs.length).toBe(1);
    expect(favs[0].file).toBe('p1.png');
    expect(favs[0].frames).toEqual(['p1.png', 'p2.png', 'p3.png']);

    // Вперёд — второй круг; игра показывает его один раз: встал на последнем кадре, кнопка «Проиграть»
    await page.keyboard.press('ArrowRight');
    await expect(counter(page)).toHaveText('Анимация 2 из 2');
    await expect(img(page)).toHaveAttribute('src', /p6\.png/);
    await expect(play(page)).toContainText('Проиграть');
    await page.waitForTimeout(500);
    await expect(img(page)).toHaveAttribute('src', /p6\.png/);
    // «Проиграть» — с начала круга, и снова до конца
    await play(page).click();
    await expect(img(page)).toHaveAttribute('src', /p6\.png/);
    await expect(play(page)).toContainText('Проиграть');

    // Назад — первый круг, играет сам и по кругу
    await page.keyboard.press('ArrowLeft');
    await expect(counter(page)).toHaveText('Анимация 1 из 2');
    await expect(play(page)).toContainText('Пауза');
    expect((await framesSeen(page, 1200)).sort()).toEqual(['p1.png', 'p2.png', 'p3.png']);
  });

  test('режим «это устройство»: холст играет один круг, стрелка — следующий круг', async ({ page }) => {
    test.setTimeout(90_000);
    // Устройство берёт файлы игры сам: без /raw и рецептов оно уходит на путь сервера — этого хватает, чтобы проверить круги
    await mock(page, 'device');
    await openAlbum(page);
    await expect(counter(page)).toHaveText('Анимация 1 из 2');
    await expect(page.locator('.gallery-view .vseek .seek-time').last()).toHaveText('3');
    await page.keyboard.press('ArrowRight');
    await expect(counter(page)).toHaveText('Анимация 2 из 2');
    await expect(page.locator('.gallery-view .vseek .seek-time').last()).toHaveText('3');
    await page.keyboard.press('ArrowRight');
    // Дальше кругов нет, альбом один — остаёмся на последнем круге
    await expect(counter(page)).toHaveText('Анимация 2 из 2');
  });

  // Одну анимацию показывают несколько сцен: выбор — все сцены круга на экране, в какой миг анимации ни нажми; сцены другого круга в нём нет
  test('«Смотреть сцену» у анимации: сцены круга на экране, выбранная — с её номером', async ({ page }) => {
    const scenes = [{ t: 'Первая', f: [0, 1, 2] }, { t: 'Вторая', f: [1] }, { t: 'Третья', f: [4, 5] }];
    await mock(page, 'server', { ...INDEX, albums: [{ ...ALBUM, script: true, scenes }] });
    const urls = [];
    await page.route(new RegExp(`/api/gallery/${ID}/scene\\?`), (route) => {
      urls.push(new URL(route.request().url()));
      return route.fulfill({ json: { files: ['p1.png'], screen: { w: 64, h: 48 }, steps: [{ k: 'pic', i: 0 }, { k: 'say', who: '', text: 'Реплика' }] } });
    });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    // CG у игры нет — открылись «Сцены»; сама анимация — в «Картинках»
    await page.locator('.gallery-source').first().click({ timeout: 20_000 });
    await page.locator('.gallery-tile').first().click();
    await expect(counter(page)).toHaveText('Анимация 1 из 2');
    const watch = page.locator('.gallery-view .gallery-play', { hasText: 'Смотреть сцену' });
    const rows = page.locator('.scene-pick-opt');
    // Какой бы кадр анимации ни был на экране, обе сцены круга в списке: у второй из трёх кадров только один
    await watch.click();
    await expect(rows).toHaveText(['Первая', 'Вторая']);
    await rows.nth(1).click();
    await expect(page.locator('.scene')).toBeVisible();
    await expect.poll(() => urls.at(-1)?.searchParams.get('n')).toBe('1');
    expect(urls.at(-1).searchParams.get('key')).toBe(ALBUM.key);
    await page.keyboard.press('Escape');
    await expect(page.locator('.scene')).toHaveCount(0);
    // Второй круг: его сцена одна — сразу она
    await page.keyboard.press('ArrowRight');
    await expect(counter(page)).toContainText('2 из 2');
    await watch.click();
    await expect.poll(() => urls.at(-1)?.searchParams.get('n')).toBe('2');
  });
});
