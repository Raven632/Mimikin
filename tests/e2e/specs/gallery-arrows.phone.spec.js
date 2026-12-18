import zlib from 'node:zlib';
import { test, expect, openLibrary, openGame } from '../fixtures.js';
import { touch } from '../scene.js';

// Телефон: свайп по играющей анимации листает к следующей, как стрелка (владелец 11.12). В режиме «сервер» у каждого кадра свой
// адрес картинки, и новый кадр снимал ленту свайпа посреди жеста — свайп не делал ничего. У края свайп не листает и не ставит
// анимацию на паузу. Оглавление «Starfall Inn» подменено, как в gallery-arrows.spec.js; анимация быстрая (20 кадров в секунду)

const ID = 'Starfall_Inn';
const ALBUMS = [
  { key: 'img/pictures/trio', kind: 'cg', w: 64, h: 48, files: ['c1.png', 'c2.png', 'c3.png'], cover: 'c1.png' },
  { key: 'img/pictures/blink', kind: 'cg', anim: true, fps: 20, w: 64, h: 48, files: ['a1.png', 'a2.png', 'a3.png'], cover: 'a1.png' },
  { key: 'img/pictures/sway', kind: 'cg', anim: true, fps: 20, w: 64, h: 48, files: ['s1.png', 's2.png', 's3.png'], seq: [0, 1, 0, 2], cover: 's1.png' },
  { key: 'scenes/EV010', kind: 'cg', anim: true, fps: 10, w: 64, h: 48, files: ['p1.png', 'p2.png', 'p3.png', 'p4.png', 'p5.png', 'p6.png'], cover: 'p1.png', clips: [0, 3], once: [1] },
  { key: 'img/pictures/glow#loop', kind: 'animation', w: 64, h: 48, files: ['m1.png', 'm2.png'], cover: 'm1.png' },
  { key: 'img/pictures/wink', kind: 'cg', anim: true, fps: 20, w: 64, h: 48, files: ['z1.png', 'z2.png', 'z3.png'], cover: 'z1.png' },
];
const INDEX = { state: 'ready', v: 5, builtAt: 1765000000000, crypt: '', screen: { w: 64, h: 48 }, counts: { cg: 1, animation: 5 }, albums: ALBUMS };
const counter = (page) => page.locator('.gallery-view .gallery-counter');
const play = (page) => page.locator('.gallery-view .gallery-bar .gallery-play', { hasText: /Пауза|Проиграть/ });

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

async function mock(page, mode = 'server', index = INDEX) {
  await page.addInitScript((m) => { try { localStorage.setItem('rpg_gallery_work', m); } catch { /* без хранилища */ } }, mode);
  const ctx = page.context();
  await ctx.route(new RegExp(`/api/gallery/${ID}$`), (route) => route.fulfill({ json: index }));
  await ctx.route(new RegExp(`/api/gallery/${ID}/(thumb|image|raw)\\?`), (route) => route.fulfill({ body: GREY, contentType: 'image/png' }));
}

// Вкладка tab, плитка n
async function openAt(page, tab, n) {
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await page.locator('.act-gallery').tap();
  await page.locator('.gallery-tabs .chip', { hasText: tab }).tap({ timeout: 20_000 });
  await page.locator('.gallery-tile').nth(n).tap();
}

// Свайп пальцем по середине кадра: dx < 0 — влево (вперёд). Палец стоит 150 мс перед тем, как подняться: скорость 0, решает путь
async function swipe(page, dx) {
  const t = await touch(page);
  const x0 = dx < 0 ? 300 : 90;
  await t.down(x0, 300);
  await t.move(x0 + Math.sign(dx) * 20, 300);
  await t.move(x0 + dx, 300);
  await new Promise((r) => setTimeout(r, 150));
  await t.up();
}

// Быстрый взмах: касание, сдвиг и отпускание — в одной задаче страницы, поэтому кадр анимации между ними не сменится, и лента едет
// к соседу уже после того, как палец подняли (касания через CDP идут по 0,2 с — пока палец на экране, кадр всегда успевает смениться)
const flick = (page, dx) => page.evaluate((d) => {
  const el = document.querySelector('.gallery-view > img:not(.gallery-layer)');
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const fire = (type, cx) => el.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: cx, clientY: y, bubbles: true, cancelable: true }));
  fire('pointerdown', x);
  fire('pointermove', x + Math.sign(d) * 20);
  fire('pointermove', x + d);
  fire('pointerup', x + d);
}, dx);

test.describe('телефон: свайп по анимации', () => {
  test('режим «сервер»: свайп по играющей анимации — следующая анимация, назад — прежняя; у края ничего', async ({ page }) => {
    await mock(page);
    await openAt(page, 'Всё', 1);
    await expect(counter(page)).toHaveText('Альбом 2 из 6');
    await expect(play(page)).toContainText('Пауза');
    await swipe(page, -200);
    await expect(counter(page)).toHaveText('Альбом 3 из 6');
    await expect(play(page)).toContainText('Пауза');
    await swipe(page, 200);
    await expect(counter(page)).toHaveText('Альбом 2 из 6');
    await expect(play(page)).toContainText('Пауза');
    await page.keyboard.press('Escape');
    // «Анимации»: первая анимация — первое место вкладки. Свайп назад её не листает и не останавливает
    await page.locator('.gallery-tabs .chip', { hasText: 'Анимации' }).tap();
    await page.locator('.gallery-tile').first().tap();
    await expect(counter(page)).toHaveText('Альбом 1 из 5');
    await swipe(page, 200);
    await page.waitForTimeout(300);
    await expect(counter(page)).toHaveText('Альбом 1 из 5');
    await expect(play(page)).toContainText('Пауза');
  });

  test('режим «это устройство»: свайп по анимации на холсте — следующая анимация', async ({ page }) => {
    test.setTimeout(90_000);
    await mock(page, 'device');
    await openAt(page, 'Всё', 1);
    await expect(counter(page)).toHaveText('Альбом 2 из 6');
    await swipe(page, -200);
    await expect(counter(page)).toHaveText('Альбом 3 из 6');
    await expect(play(page)).toContainText('Пауза');
  });
});

// Доезд ленты есть только без «уменьшить движение» (в playwright.config оно включено для всех тестов): с ним лента встаёт на место сразу
test.describe('телефон: быстрый взмах с доездом', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('режим «сервер»: быстрый взмах по играющей анимации тоже листает (ленту снял новый кадр посреди доезда)', async ({ page }) => {
    // 10 кадров в секунду: доезд (не меньше 140 мс) длиннее показа кадра — новый кадр снимает ленту посреди него
    await mock(page, 'server', { ...INDEX, albums: ALBUMS.map((a, i) => (i === 1 || i === 2 ? { ...a, fps: 10 } : a)) });
    await openAt(page, 'Всё', 1);
    await expect(counter(page)).toHaveText('Альбом 2 из 6');
    for (let k = 0; k < 3; k++) {
      await flick(page, -200);
      await expect(counter(page)).toHaveText('Альбом 3 из 6');
      await expect(play(page)).toContainText('Пауза');
      await flick(page, 200);
      await expect(counter(page)).toHaveText('Альбом 2 из 6');
    }
  });
});
