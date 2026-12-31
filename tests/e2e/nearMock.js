// Стена из 70 CG для проверки стопок похожих (GameGallery, nearStack.js): что похоже, говорит сервер (near) — здесь его ответ подменён.
// Картинки рисуются на месте: маяк с луной, у похожих отличается только луна
import { openLibrary, openGame } from './fixtures.js';

export const ID = 'Starfall_Inn';
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `c${from + i}`);
export const NEAR = [range(2, 10), range(20, 22), range(60, 63)];
const TILES = 70;
export const albums = Array.from({ length: TILES }, (_, i) => ({ key: `c${i}`, kind: 'cg', w: 816, h: 624, files: i === 5 ? ['c5.png', 'c5b.png'] : [`c${i}.png`], cover: `c${i}.png` }));

const svg = (name) => {
  const n = Number(/\d+/.exec(name)?.[0] || 0);
  const at = NEAR.findIndex((g) => g.includes(`c${n}`));
  const hue = at >= 0 ? 210 + at * 60 : (n * 47) % 360;
  const moon = at >= 0 ? 20 + NEAR[at].indexOf(`c${n}`) * 2 : 60;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="816" height="624" viewBox="0 0 136 104"><rect width="136" height="104" fill="hsl(${hue} 40% 22%)"/><rect y="66" width="136" height="38" fill="hsl(${hue} 45% 14%)"/><circle cx="${moon}" cy="24" r="8" fill="#f2ecd0"/><path d="M98 70l3-40h8l3 40z" fill="#d8d2c6"/><text x="6" y="98" font-size="9" fill="#fff" opacity=".6">${name.replace(/\..*/, '')}</text></svg>`;
};

// near — что ответит сервер; extra — ещё альбомы; tags — { тег: [ключи альбомов] }; hide — список «Не показывать»; favs — файлы в избранном
export async function mockWall(page, { near = NEAR, extra = [], tags = {}, hide = null, favs = [], work = 'server' } = {}) {
  await page.addInitScript((w) => { try { localStorage.setItem('rpg_gallery_work', w); } catch { /* без хранилища */ } }, work);
  const reply = { near };
  await page.route(new RegExp(`/api/gallery/${ID}$`), (route) => route.fulfill({ json: { state: 'ready', v: 42, builtAt: 1765000000000, wv: '1', crypt: '', screen: { w: 816, h: 624 }, counts: { cg: TILES }, albums: [...albums, ...extra], ...reply } }));
  await page.route(new RegExp(`/api/gallery/${ID}/(thumb|image)\\?`), (route) => route.fulfill({ body: svg(new URL(route.request().url()).searchParams.get('f')), contentType: 'image/svg+xml' }));
  const files = albums.map((a) => a.files[0]);
  await page.route(new RegExp(`/api/gallery/${ID}/tags(\\?|$)`), (route) => route.fulfill({ json: new URL(route.request().url()).searchParams.get('f') ? { tags: [] }
    : { files, tags: Object.entries(tags).map(([tag, keys]) => ({ tag, f: keys.map((k) => files.indexOf(`${k}.png`)) })), hidden: hide?.tags || [] } }));
  await page.route(/\/api\/favorites(\?.*)?$/, (route) => route.fulfill({ json: favs.map((file) => ({ game: ID, file })) }));
  if (hide) await page.route(/\/api\/hide-tags$/, (route) => route.fulfill({ json: { tags: hide.tags, mode: hide.mode, of: Object.fromEntries(hide.tags.map((x) => [x, x])) } }));
  return reply;
}
export async function openWall(page, opts) {
  const reply = await mockWall(page, opts);
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await page.locator('.act-gallery').click();
  await page.locator('.gallery-grid .gallery-tile').first().waitFor();
  return reply;
}
export const tile = (page, key) => page.locator(`.gallery-tile[data-akey="${key}"]`);
export const stacks = (page) => page.locator('.near-stack > .gallery-tile');
// Ключи плиток на стене по порядку
export const keys = (page) => page.locator('.gallery-grid .gallery-tile').evaluateAll((all) => all.map((el) => el.dataset.akey));
// Плитка на экране целиком: не за краем и не под липкой строкой шапки (на телефоне — с разделами, на компьютере — узкая)
export const inView = (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); const bar = document.querySelector('.gallery-row, .gallery-mini.on .gallery-mini-here')?.getBoundingClientRect().bottom || 0; return r.top >= bar - 0.5 && r.bottom <= window.innerHeight; });
