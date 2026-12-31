import { test, expect, openLibrary, galleryTab, settled } from '../fixtures.js';
import { mockLooks, openScenes, panel, option, wearing, ID } from '../lookMock.js';

// Сцена в виде, выбранном над списком (LookPick.jsx, SceneView.jsx): место «продолжить», длинная ветка, сердечко, кадр другого вида из
// «Избранного», окно «Сцены» всей библиотеки. Сервер — lookMock.js, ответ сцены — как у services/gallery.js, scene
const text = (page) => page.locator('.scene-text');
const pic = (page) => page.locator('.scene-stage > .scene-pic:not(.scene-anim)');
const say = (list) => list.map((x) => ({ k: 'say', who: '', text: x }));
const whole = (page) => page.addInitScript(() => localStorage.setItem('rpg_scene_whole', '1'));
const wear = async (page, name) => {
  await page.locator('.gallery-tools .look-tool').click();
  await settled(panel(page));
  await option(page, name).click();
  await expect(page.getByRole('radio', { name })).toBeChecked();
};
const shut = async (page) => { await page.keyboard.press('Escape'); await expect(panel(page)).toHaveCount(0); };
const start = async (page) => { await page.locator('.scene-tile').first().click(); await expect(page.locator('.scene')).toBeVisible(); };
const leave = async (page) => { await page.keyboard.press('Escape'); await expect(page.locator('.scene')).toHaveCount(0); };

test.describe('сцена и «Внешность»', () => {
  test('вид сменили между просмотрами — сцена с той же реплики, хотя картинок в новом виде больше; сердечко — у кадра этого вида', async ({ page }) => {
    await whole(page);
    // Во втором виде у сцены на две картинки больше: свой отпечаток шагов у каждого вида был бы разным, сервер шлёт общий (sig)
    const scene = (url, look) => {
      const f = (s) => `${s}~v6-${look.v6}.png`;
      const [a, b, c, d, e] = say(['Line 1', 'Line 2', 'Line 3', 'Line 4', 'Line 5']);
      return look.v6 === '1' ? { files: [f('s0'), f('s50'), f('s100')], steps: [{ k: 'pic', i: 0 }, a, { k: 'pic', i: 1 }, b, c, { k: 'pic', i: 2 }, d, e], sig: 5, look }
        : { files: [f('s0')], steps: [{ k: 'pic', i: 0 }, a, b, c, d, e], sig: 5, look };
    };
    await mockLooks(page, { save: { v6: '0' }, scene });
    const favs = [];
    await page.route(/\/api\/favorites(\?.*)?$/, (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: [] });
      favs.push(route.request().postDataJSON());
      return route.fulfill({ json: { success: true } });
    });
    await openScenes(page);
    await start(page);
    for (const x of ['Line 2', 'Line 3', 'Line 4']) { await page.keyboard.press('ArrowRight'); await expect(text(page)).toHaveText(x); }
    await expect(pic(page)).toHaveAttribute('src', /s0~v6-0/);
    await leave(page);
    await wear(page, 'Доспех');
    await wearing(page, 'v6-1');
    await shut(page);
    await start(page);
    await expect(text(page)).toHaveText('Line 4');
    await expect(pic(page)).toHaveAttribute('src', /s100~v6-1/);
    await page.locator('.scene-bar .gallery-fav').click();
    await expect.poll(() => favs).toMatchObject([{ game: ID, file: 's100~v6-1.png' }]);
    await leave(page);
  });

  test('место в длинной ветке: вид сменили — та же реплика той же ветки, и ветку просят уже в новом виде', async ({ page }) => {
    await whole(page);
    const asked = [];
    const scene = (url, look) => {
      const part = url.searchParams.get('part');
      asked.push([part || '-', url.searchParams.get('look')]);
      if (part) return { steps: [...(look.v6 === '1' ? [{ k: 'pic', i: 0 }] : []), { k: 'pic', i: 1 }, ...say(['Far 1', 'Far 2', 'Far 3'])] };
      const c = 'm1e1p0:5';
      return { files: [`s0~v6-${look.v6}.png`, `s50~v6-${look.v6}.png`], parts: [[1]], build: 'scripts-1', sig: 9, look,
        steps: [...(look.v6 === '1' ? [{ k: 'pic', i: 1 }] : []), { k: 'pic', i: 0 }, ...say(['Line 1']), { k: 'choice', o: ['Left', 'Right'], i: 0, c, b: [null, 'big'], far: { 1: 1 } }, ...say(['Main 1']), { k: 'join', c }, ...say(['After'])] };
    };
    await mockLooks(page, { save: { v6: '0' }, scene });
    await openScenes(page);
    await start(page);
    await expect(text(page)).toHaveText('Line 1');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.scene-choose')).toBeVisible();
    await expect.poll(() => asked.filter(([p]) => p === '1')).toEqual([['1', 'v6:0']]);
    await page.waitForTimeout(350);   // CHOICE_GUARD: цифра у только что вставшего выбора не берётся
    await page.keyboard.press('Digit2');
    await expect(text(page)).toHaveText('Far 1');
    await page.keyboard.press('ArrowRight');
    await expect(text(page)).toHaveText('Far 2');
    await leave(page);
    await wear(page, 'Доспех');
    await wearing(page, 'v6-1');
    await shut(page);
    asked.length = 0;
    await start(page);
    await expect(text(page)).toHaveText('Far 2');
    await expect(pic(page)).toHaveAttribute('src', /s50~v6-1/);
    expect(asked).toEqual([['-', null], ['1', 'v6:1']]);
  });

  test('сцену открыли, пока выбор ещё сохраняется, — она сразу в нём', async ({ page }) => {
    let go;
    const hold = new Promise((done) => { go = done; });
    const scene = (url, look) => { const v = url.searchParams.get('look')?.split(':')[1] || look.v6; return { files: [`s0~v6-${v}.png`], steps: [{ k: 'pic', i: 0 }, ...say(['Line 1'])], sig: 1, look: { v6: v } }; };
    const server = await mockLooks(page, { save: { v6: '0' }, scene, fail: () => hold.then(() => null) });
    await openScenes(page);
    await wear(page, 'Вид 3');
    await shut(page);
    await start(page);
    await expect(pic(page)).toHaveAttribute('src', /s0~v6-2/);
    expect(server.urls.map((u) => u.searchParams.get('look'))).toEqual(['v6:2']);
    go();
    await leave(page);
    await wearing(page, 'v6-2');
    await start(page);
    await expect(pic(page)).toHaveAttribute('src', /s0~v6-2/);
    // Сохранилось — дальше вид помнит сервер, в адресе его нет
    expect(server.urls.at(-1).searchParams.get('look')).toBe(null);
  });

  test('«Смотреть подряд»: каждая следующая сцена — в том же виде', async ({ page }) => {
    await whole(page);
    const scene = (url, look) => { const n = Number(url.searchParams.get('key').split('/')[1]) - 10001; return { files: [`s${n}~v6-${look.v6}.png`], steps: [{ k: 'pic', i: 0 }, ...say([`Scene ${n} line 1`, `Scene ${n} line 2`])], sig: n, look }; };
    const server = await mockLooks(page, { save: { v6: '2' }, scene });
    await openScenes(page);
    await wearing(page, 'v6-2');
    await page.locator('.gallery-tools .gallery-play', { hasText: 'Смотреть подряд' }).click();
    for (const n of [0, 1]) {
      await expect(text(page)).toHaveText(`Scene ${n} line 1`);
      await expect(pic(page)).toHaveAttribute('src', new RegExp(`s${n}~v6-2`));
      await page.keyboard.press('ArrowRight');
      await expect(text(page)).toHaveText(`Scene ${n} line 2`);
      await page.keyboard.press('ArrowRight');
      await expect(page.locator('.scene-end')).toBeVisible();
      await page.keyboard.press('ArrowRight');
    }
    await expect(text(page)).toHaveText('Scene 2 line 1');
    expect(server.urls.every((u) => !u.searchParams.get('look'))).toBe(true);
  });

  test('поиск по репликам: в нынешнем виде у реплики другой номер — плеер встаёт на её текст, картинка — этого вида', async ({ page }) => {
    // Номер реплики в поиске — из основного сценария; в этом виде перед ней на одну реплику больше
    const scene = (url, look) => ({ files: [`s0~v6-${look.v6}.png`], steps: [{ k: 'pic', i: 0 }, ...say(['Extra', 'Line 1', 'Line 2', 'Found line', 'Line 4'])], sig: 1, look });
    await mockLooks(page, { save: { v6: '2' }, scene });
    const found = { game: ID, key: 'events/10001/Сцена 1', n: 0, kind: 'cg', title: 'Сцена 1', cover: 's0~v6-1.png', more: 0, lines: [{ stop: 2, lang: 'en', who: '', text: 'Found line', hl: [[0, 5]], pic: 's0~v6-1.png' }] };
    await page.route(/\/api\/lines\/search\?/, (route) => route.fulfill({ json: { total: 1, games: [{ id: ID, lines: 1, scenes: 1 }], indexed: 1, library: 1, building: null, scenes: [found] } }));
    await openLibrary(page);
    await page.locator('.header-search input').fill('found');
    await page.locator('.line-shelf .line-tile').click();
    await expect(text(page)).toHaveText('Found line');
    await expect(pic(page)).toHaveAttribute('src', /s0~v6-2/);
  });

  test('сцена с кадра другого вида («Избранное»): открывается на его месте, на экране — кадр нынешнего вида', async ({ page }) => {
    const scene = (url, look) => ({ files: ['s0', 's50', 's100'].map((s) => `${s}~v6-${look.v6}.png`), sig: 3, look, ...(url.searchParams.get('f') ? { at: 2, frame: `s100~v6-${look.v6}.png` } : {}),
      steps: [{ k: 'pic', i: 0 }, ...say(['Line 1']), { k: 'pic', i: 1 }, ...say(['Line 2']), { k: 'pic', i: 2 }, ...say(['Line 3', 'Line 4'])] });
    const server = await mockLooks(page, { save: { v6: '0' }, scene });
    await page.route(/\/api\/pictures\/status/, (route) => route.fulfill({ json: { state: 'ready', analysis: { on: true, state: 'done' }, tagged: true, faved: true } }));
    await page.route(/\/api\/favorites(\?film=1)?$/, (route) => route.fulfill({ json: [{ game: ID, file: 's100~v6-2.png', kind: 'cg', at: 5, scene: { key: 'events/10001/Сцена 1', n: 0, title: 'Сцена 1' } }] }));
    await openLibrary(page);
    await galleryTab(page, 'Избранное');
    await page.locator('.favorites .gallery-tile').first().click();
    // В просмотре — сам сохранённый кадр, в сцене — тот же момент в виде из сохранения
    await expect(page.locator('.gallery-view > img:not(.gallery-layer)')).toHaveAttribute('src', /s100~v6-2/);
    await page.keyboard.press('Enter');
    await expect(text(page)).toHaveText('Line 3');
    await expect(pic(page)).toHaveAttribute('src', /s100~v6-0/);
    expect(server.urls[0].searchParams.get('f')).toBe('s100~v6-2.png');
  });

  test('окно «Сцены» библиотеки: обложка и живая плитка — в виде, который отдал сервер', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await mockLooks(page, { save: { v6: '2' } });
    const row = (i, look) => ({ key: `events/${10001 + i}/Сцена ${i + 1}`, kind: 'cg', n: 0, title: `Сцена ${i + 1}`, sum: { l: 3 }, cover: `s${i}~v6-1.png`, peek: [`s${i}~v6-1.png`, `s${i + 50}~v6-1.png`], ...(look ? { look } : {}) });
    await page.route(/\/api\/scenes(\?|$)/, (route) => route.fulfill({ json: { total: 2, counts: { all: 2, scenes: 2, dialogue: 0 }, games: [{ id: ID, count: 2, rows: [row(0, { cover: 's0~v6-2.png', peek: ['s50~v6-2.png', 's100~v6-2.png'] }), row(1)] }] } }));
    await openLibrary(page);
    await galleryTab(page, 'Сцены');
    const tiles = page.locator('.line-search .scene-tile');
    await expect(tiles.nth(0).locator('img')).toHaveAttribute('src', /s0~v6-2/);
    await expect(tiles.nth(1).locator('img')).toHaveAttribute('src', /s1~v6-1/);
    await tiles.nth(0).hover();
    await expect(tiles.nth(0).locator('img.tile-peek')).toHaveAttribute('src', /v6-2/, { timeout: 4000 });
  });
});
