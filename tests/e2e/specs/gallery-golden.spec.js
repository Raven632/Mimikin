import { test, expect, openGame } from '../fixtures.js';
import fx from '../../composeFixture.cjs';

// Эталонные склейки: кадр, который браузер собрал на холсте (galleryWork/work.js), против кадра, посчитанного по формулам движка.
// Картинки, рецепты и эталон — те же, что у проверки сервера (api/src/services/sceneCompose.test.js): файл composeFixture.js
// смонтирован сюда из api/src/utils (compose.yml). Игра синтетическая: оглавление, файлы и рецепты подменены у «Starfall Inn»

const ID = 'Starfall_Inn';
const GOLD = fx.FRAMES.map(([name, layers], i) => ({ name, layers, rel: `@cg/${String(i).padStart(20, '0')}`, ...fx.golden(layers) }));
const INDEX = {
  state: 'ready', v: 42, builtAt: 1765000000000, screen: fx.SCREEN, counts: { cg: 1 },
  albums: [{ key: 'events/golden', kind: 'cg', w: fx.SCREEN.w, h: fx.SCREEN.h, files: GOLD.map((g) => g.rel), cover: GOLD[0].rel }],
};

async function mockGame(page) {
  await page.addInitScript(() => { try { localStorage.setItem('rpg_gallery_work', 'device'); } catch { /* без хранилища */ } });
  const ctx = page.context();
  await ctx.route(new RegExp(`/api/gallery/${ID}$`), (route) => route.fulfill({ json: INDEX }));
  await ctx.route(new RegExp(`/api/gallery/${ID}/raw\\?`), (route) => {
    const pic = fx.PICS[new URL(route.request().url()).searchParams.get('f')];
    return pic ? route.fulfill({ body: fx.png(pic), contentType: 'application/octet-stream' }) : route.fulfill({ status: 404, body: '' });
  });
  await ctx.route(new RegExp(`/api/gallery/${ID}/frames$`), (route) => {
    const files = route.request().postDataJSON()?.files || [];
    const recipe = (rel) => { const g = GOLD.find((x) => x.rel === rel); return g ? { w: g.w, h: g.h, screen: fx.SCREEN, crop: g.layers[0].crop || null, layers: g.layers } : null; };
    return route.fulfill({ json: { frames: Object.fromEntries(files.map((f) => [f, recipe(f)])) } });
  });
  await ctx.route(new RegExp(`/api/gallery/${ID}/thumb\\?`), (route) => route.fulfill({ status: 204, body: '' }));
}

// Точки картинки просмотра — RGB всего кадра; пока не раскрылась — пусто
const pixels = (img) => img.evaluate(async (el) => {
  await el.decode?.().catch(() => {});
  if (!el.naturalWidth) return { w: 0, h: 0, px: [] };
  const c = document.createElement('canvas');
  c.width = el.naturalWidth;
  c.height = el.naturalHeight;
  const g = c.getContext('2d');
  g.drawImage(el, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  return { w: c.width, h: c.height, px: Array.from(d).filter((v, i) => i % 4 !== 3) };
});

test('эталон склейки: кадр браузера (canvas) — как по формулам движка: обычные слои, прозрачность, масштаб, врезка, сложение, умножение, экран', async ({ page }) => {
  // Кадров полтора десятка, и каждый раскрывается заново: на медленной машине общих 30 секунд мало
  test.setTimeout(120_000);
  await mockGame(page);
  await page.goto('/');
  await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
  await openGame(page, 'Starfall Inn');
  await page.locator('.act-gallery').click();
  await page.locator('.gallery-tile').first().click();
  const img = page.locator('.gallery-view > img:not(.gallery-layer)');
  await expect(img).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
  for (const [i, g] of GOLD.entries()) {
    if (i) await page.keyboard.press('ArrowRight');
    // Соседние кадры разные: пока на экране прежний, разница большая — ждём свой. Единица-две — округления холста
    let last = null;
    await expect.poll(async () => {
      const got = await pixels(img);
      last = got.w === g.w && got.h === g.h ? fx.differ(got.px, g.px) : { size: `${got.w}×${got.h}` };
      return last.max <= 2 && last.mean < 0.5;
    }, { message: `${g.name}: кадр сошёлся с эталоном`, timeout: 15_000, intervals: [50, 100, 200] }).toBe(true).catch((e) => { throw new Error(`${g.name}: ${JSON.stringify(last)}\n${e.message}`); });
  }
});
