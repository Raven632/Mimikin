// «Внешность» в «Сценах» (LookPick.jsx): галерея игры, где у героини есть выбор вида. Сервер подменён целиком и ведёт себя как настоящий
// (services/lookPick.js): помнит выбор, отдаёт обложки сцен в нынешнем виде. Картинки рисуются на месте по имени файла:
// «s3~v6-1~s5-0.png» — сцена 3, плащ 1, без шляпы; box — портретом, а не кадром
import { expect, openLibrary, openGame } from './fixtures.js';
import { mockScene } from './scene.js';

export const ID = 'Starfall_Inn';
// Плащи трёх цветов; имена третьего игра не назвала
export const CLOAKS = { id: 'v6', name: '', start: '1', options: ['Дорожный плащ', 'Доспех', ''] };
// Как в игре с лавкой: размер — тремя словами, шляпа — «снять» и «надеть», борода — «убрать» и «вернуть»
export const SHOP = [
  { id: 'v1', name: 'Рост', start: '0', options: ['Низкий', 'Средний', 'Высокий'] },
  { id: 's5', name: '', start: '1', options: ['Take off hat', 'Put on hat'] },
  { id: 's6', name: '', start: '1', options: ['Beard Remover', 'Beard Cream'] },
  { id: 's7', name: '', start: '0', options: ['Lantern Eraser', 'Lantern'] },
];
const SCENES = 30;
const nameOf = (scene, look) => `${[scene, ...Object.entries(look).map(([k, v]) => `${k}-${v}`)].join('~')}.png`;

const COAT = ['#b9922f', '#5b83ad', '#94473f', '#5f8a59', '#7d6c9e', '#b8b1a2'];
const SKY = ['#1c2740', '#3a2a3f', '#22352f', '#40301f'];
export const draw = (f) => {
  const [scene, ...parts] = f.replace(/\.\w+$/, '').split('~');
  const look = Object.fromEntries(parts.map((x) => x.split('-')));
  const n = Number(/\d+/.exec(scene)?.[0] || 0);
  const tall = !!look.box;
  const k = { 0: 0.8, 1: 1, 2: 1.2 }[look.v1] ?? 1;
  const coat = COAT[look.v6 ?? 0];
  const man = `<g transform="translate(${tall ? 40 : 24 + (n * 13) % 84} 98) scale(${tall ? 1 : k})"><path d="M-17 4L-10-42h20l7 46z" fill="${coat}"/><circle cy="-52" r="10" fill="#d9b48f"/>${look.s6 === '0' ? '' : '<path d="M-8-50q8 16 16 0l-2 12h-12z" fill="#e6e2d8"/>'}${look.s5 === '0' ? '' : `<path d="M-17-58h34l-9-3-3-12h-10l-3 12z" fill="${look.s5 ? '#2b2520' : coat}"/>`}${look.s7 === '1' ? '<path d="M13-30h9v12h-9z" fill="#f0c56c"/>' : ''}</g>`;
  const [w, h] = tall ? [80, 104] : [136, 104];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w * 6}" height="${h * 6}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${SKY[n % 4]}"/><circle cx="${w - 16 - (n % 5) * 6}" cy="18" r="7" fill="#efe7c8"/><path d="M0 80q34-16 68 0t68 0v24H0z" fill="#10141c"/>${man}</svg>`;
};

// sets — настройки ([] — у игры их нет); save — вид в сохранении человека; box — картинки портретом; fail() — { status } или { abort } на PUT;
// late(файл) — мс, сколько ждать картинку; scene(url, вид) — ответ /scene; more — ещё альбомы; seen — номера сцен, встреченных в игре
// count — сколько сцен
// loose — ни одного образца в альбомах нет (настроек несколько, и в сценах героиня одета иначе): кадр альбома называет только like
// → { picked, puts, index, urls, thumbs }: что выбрано, тела PUT, сколько раз просили оглавление, адреса /scene, имена спрошенных миниатюр
export async function mockLooks(page, { sets = [CLOAKS], save = {}, box = false, fail = () => null, failIndex = () => null, late = () => 0, scene, more = [], seen = null, plain = [7], loose = false, count = SCENES } = {}) {
  const state = { picked: {}, puts: [], index: 0, thumbs: [] };
  const now = () => sets.map((s) => {
    const [value, from] = state.picked[s.id] ? [state.picked[s.id], 'pick'] : save[s.id] ? [save[s.id], 'save'] : [s.start, 'start'];
    return { id: s.id, name: s.name, value, from, options: s.options.map((name, i) => ({ id: String(i), name, file: nameOf('s0', { ...start, [s.id]: String(i), ...(box ? { box: 1 } : {}), ...(loose ? { loose: 1 } : {}) }) })), like: nameOf('s0', start) };
  });
  const start = Object.fromEntries(sets.map((s) => [s.id, s.start]));
  const look = () => Object.fromEntries(now().map((s) => [s.id, s.value]));
  // Сцены из plain вид не меняет: у них поля look нет
  const album = (i) => {
    const files = [nameOf(`s${i}`, start), nameOf(`s${i + 50}`, start), nameOf(`s${i + 100}`, start)];
    const dressed = sets.length && !plain.includes(i) ? { look: { cover: nameOf(`s${i}`, look()), peek: [nameOf(`s${i + 50}`, look()), nameOf(`s${i + 100}`, look())] } } : {};
    return { key: `events/${10001 + i}/Сцена ${i + 1}`, kind: 'cg', w: 816, h: 624, files, cover: files[0], script: true, ev: `m${i + 1}e5p0`, o: i, sum: { l: 6, w: [['Марта', 'Йонас', 'Грета'][i % 3]] }, ...dressed };
  };
  const { urls } = await mockScene(page, { scene: (url) => (scene ? scene(url, look()) : { files: [nameOf('s0', look())], steps: [{ k: 'pic', i: 0 }, { k: 'say', who: '', text: 'Line 1' }, { k: 'say', who: '', text: 'Line 2' }], sig: 1, look: look() }) });
  state.urls = urls;
  await page.route(new RegExp(`/api/gallery/${ID}$`), async (route) => {
    state.index += 1;
    const bad = failIndex(state.index);
    if (bad) return bad.abort ? route.abort('failed') : route.fulfill({ status: bad.status, json: { error: 'x' } });
    return route.fulfill({ json: { state: 'ready', v: 42, builtAt: 1765000000000, wv: '1', crypt: '', screen: { w: 816, h: 624 }, counts: { cg: count + more.length }, ...(sets.length ? { looks: now() } : {}), albums: [...Array.from({ length: count }, (_, i) => album(i)), ...more] } });
  });
  await page.route(new RegExp(`/api/gallery/${ID}/look$`), async (route) => {
    const body = route.request().postDataJSON();
    state.puts.push(body.look);
    const bad = await fail(state.puts.length);
    if (bad) return bad.abort ? route.abort('failed') : route.fulfill({ status: bad.status, json: { error: 'look-failed' } });
    if (body.look === null) state.picked = {}; else for (const x of body.look.split(',')) { const [k, v] = x.split(':'); state.picked[k] = v; }
    return route.fulfill({ json: { looks: now() } });
  });
  await page.route(new RegExp(`/api/gallery/${ID}/(thumb|image)\\?`), async (route) => {
    const f = new URL(route.request().url()).searchParams.get('f');
    state.thumbs.push(f);
    const ms = late(f);
    if (ms) await new Promise((done) => setTimeout(done, ms));
    return route.fulfill({ body: draw(f), contentType: 'image/svg+xml' }).catch(() => {});
  });
  await page.route(new RegExp(`/api/gallery/${ID}/tags$`), (route) => route.fulfill({ json: { files: [album(0).files[0], album(1).files[0]], tags: [{ tag: 'night', f: [0, 1] }, { tag: 'hat', f: [0] }], hidden: [] } }));
  if (seen) await page.route(new RegExp(`/api/journal/${ID}\\?seen=1$`), (route) => route.fulfill({ json: seen.map((i) => ({ id: `a${i}`, at: i + 1, kind: 'scene', label: 'x', key: `${i + 1}:5:40` })) }));
  return state;
}

export async function openScenes(page) {
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await page.locator('.act-gallery').click();
  await page.locator('.gallery-source', { hasText: 'Сцены' }).click({ timeout: 20_000 });
  await expect(page.locator('.scene-tile').first()).toBeVisible();
}
export const panel = (page) => page.locator('.look-pick');
export const option = (page, name) => panel(page).locator('.look-item', { hasText: name });
// Обложки сцен на экране: имена файлов по порядку
export const covers = (page, n = 6) => page.locator('.scene-tile > img:not(.tile-peek)').evaluateAll((all, k) => all.slice(0, k).map((e) => new URL(e.src).searchParams.get('f')), n);
// Все обложки — в виде look («v6-2»), кроме сцены 8: её вид не меняет
export const wearing = (page, look) => expect.poll(async () => (await covers(page, 12)).filter((f, i) => i !== 7 && !f.includes(look))).toEqual([]);
