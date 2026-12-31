import { expect, openLibrary, openGame } from './fixtures.js';

// Общее для тестов плеера сцены (SceneView): оглавление галереи Starfall_Inn с альбомами со сценарием, ответы сцены и
// картинки подставляем — в демо-играх сценариев нет. Шаги ответа — как отдаёт сервер (services/gallery.js, scene).
// Крошечный WebM (16×16, VP9 с прозрачностью, 0,1 с): ролики подставляем им; все остальные — 404
const WEBM = Buffer.from('GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAJGEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggEiTbuMU6uEHFO7a1OsggIw7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNTkuMjcuMTAwV0GNTGF2ZjU5LjI3LjEwMESJiEBUAAAAAAAAFlSua8WuAQAAAAAAADzXgQFzxYhSa89XcCNYSJyBACK1nIN1bmSIgQCGhVZfVlA5g4EBI+ODhAJiWgDgjbCBELqBEJqBAlPAgQESVMNnQIFzc6BjwIBnyJpFo4dFTkNPREVSRIeNTGF2ZjU5LjI3LjEwMHNz22PAi2PFiFJrz1dwI1hIZ8ilRaOHRU5DT0RFUkSHmExhdmM1OS4zNy4xMDAgbGlidnB4LXZwOWfIokWjiERVUkFUSU9ORIeUMDA6MDA6MDAuMDgwMDAwMDAwAAAfQ7Z1QIHngQCgyaGggQAAAIJJg0IAAPAA9gA4JBwYSgAAMGAAABC///1IjAB1oaSmou6BAaWdgkmDQgAA8AD2ADgkHBhKAAAwYAAAEL///aXMAACgsaGTgQAoAIYAQJKcAFAAAAMgAABCQHWhlqaU7oEBpY+GAECSnABQAAADIAAAQkD7gdgcU7trkbuPs4EAt4r3gQHxggGp8IED', 'base64');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

// albums — ключи альбомов или { key, scenes, album } (сцены-гости: [{ t, f }]; album — остальные поля альбома: kind, files, sum, script…); scene(url) → тело ответа /scene (объект, можно обещанием), { status } для ошибки или { abort: true } — сети нет; delay(f) → мс,
// сколько ждать с картинкой f; video(f) → отдавать ли ролик f (иначе 404); cast — ответ /cast («Кто в сцене», по умолчанию {} —
// ряда нет): { scenes: { names, rows, w? }, shown?: { подпись: имя }, who?: { подпись: ключ человека } } — по who галерея выбирает
// человека из «Её сцен» в игре и ведёт к его странице; id — чья галерея (по умолчанию Starfall_Inn). Возвращает { urls }: адреса
// запросов сцены по порядку
export async function mockScene(page, { albums = ['events/00001/Night scene'], scene, delay = () => 0, video = () => false, cast = {}, id = 'Starfall_Inn' } = {}) {
  const urls = [];
  const at = (rest) => new RegExp(`/api/gallery/${id}${rest}`);
  await page.route(at('$'), (route) => route.fulfill({ json: {
    state: 'ready', v: 28, screen: { w: 816, h: 624 }, counts: { cg: albums.length },
    albums: albums.map((a) => ({ key: a.key || a, kind: 'cg', w: 816, h: 624, files: ['pic0.png', 'pic1.png'], cover: 'pic0.png', script: true, ...(a.scenes ? { scenes: a.scenes } : {}), ...(a.album || {}) })),
  } }));
  await page.route(at('/scene\\?'), async (route) => {
    const url = new URL(route.request().url());
    urls.push(url);
    const body = await scene(url);
    if (body.abort) return route.abort('failed');
    return body.status ? route.fulfill({ status: body.status, body: '' }) : route.fulfill({ json: body });
  });
  await page.route(at('/(thumb|image)\\?'), async (route) => {
    const f = new URL(route.request().url()).searchParams.get('f');
    const ms = delay(f);
    if (ms) await new Promise((done) => setTimeout(done, ms));
    return route.fulfill({ body: PNG, contentType: 'image/png' });
  });
  // ?lang= — галерея просит и имена «Кто есть кто» (cast.shown)
  await page.route(at('/cast(\\?.*)?$'), (route) => route.fulfill({ json: cast }));
  await page.route(at('/audio\\?'), (route) => route.fulfill({ status: 404, body: '' }));
  await page.route(at('/video\\?'), (route) => (video(new URL(route.request().url()).searchParams.get('f')) ? route.fulfill({ body: WEBM, contentType: 'video/webm' }) : route.fulfill({ status: 404, body: '' })));
  return { urls };
}

// Звуки плеера: каждый new Audio запоминаем, play/pause только отмечают «играет» (в тестах звук 404 и не играл бы).
// audios(page) → [{ f, on }] по порядку создания
export async function watchAudio(page) {
  await page.addInitScript(() => {
    const Real = window.Audio;
    window.__audio = [];
    window.Audio = function Audio(src) {
      const el = new Real(src);
      el.__on = false;
      el.play = () => { el.__on = true; return Promise.resolve(); };
      el.pause = () => { el.__on = false; };
      window.__audio.push(el);
      return el;
    };
  });
}
// Закрытая сцена отпускает дорожки (src убран) — у них файла нет
export const audios = (page) => page.evaluate(() => window.__audio.map((a) => ({ f: a.getAttribute('src') ? new URL(a.src).searchParams.get('f') : null, on: a.__on })));

// Касания пальцем через CDP: настоящие pointer-события pointerType=touch
export async function touch(page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  return {
    down: (x, y) => send('touchStart', x, y),
    move: (x, y) => send('touchMove', x, y),
    up: () => send('touchEnd'),
  };
}

// Панель под сценой (SceneView): на виду — кнопки одного ряда, остальное — строками «⋯». sceneRow открывает меню, если оно закрыто, и
// отдаёт строку с этой подписью; pressRow — нажать её и закрыть меню, если строка его не закрыла
// (телефон — касанием: указатель мыши, вставший на панель, не дал бы ей погаснуть)
const press = async (page, el) => ((await page.evaluate(() => matchMedia('(pointer: coarse)').matches)) ? el.tap() : el.click());
export const sceneMenu = (page) => page.locator('.scene .modal-more-list:not(.leaving)');
export async function sceneRow(page, label) {
  const more = page.locator('.scene .viewer-more-btn');
  if ((await more.getAttribute('aria-expanded')) !== 'true') await press(page, more);
  await expect(sceneMenu(page)).toBeVisible();
  return sceneMenu(page).locator('.modal-more-item', { hasText: label });
}
export async function pressRow(page, label) {
  await press(page, await sceneRow(page, label));
  if ((await page.locator('.scene .viewer-more-btn').getAttribute('aria-expanded')) === 'true') await page.keyboard.press('Escape');
  await expect(page.locator('.scene .modal-more-list')).toHaveCount(0);
}

// Сцена с выбором кнопками (формат сервера — services/galleryScenes.js): Line 1, вопрос, выбор, продолжение After 1–2. options —
// подписи вариантов; kinds — что у каждого: 'main' (главный: картинка pic1 и Main 1–2 идут в том же списке до join), 'branch'
// (своя ветка: картинка pic2 и Tea 1–3), 'empty' (пустая — сразу продолжение), 'copy' и 'big' (не играются). Без kinds у
// выбора нет b — старый сценарий. tail — добавка к каждому тексту (другой язык); lk — закрытые «Без спойлеров» варианты. Номера остановок по порядку сервера:
// верхний список 0–6, ветка 'branch' — с 7
export const branchSteps = ({ options = ['Only Cake ?', 'Cake + Tea ?'], kinds = ['main', 'branch'], tail = '', lk = null } = {}) => {
  const say = (text, who = '') => ({ k: 'say', who, text: text + tail });
  const c = 'm1e1p0:5';
  const b = kinds && kinds.map((kind) => (kind === 'main' ? null : kind === 'branch' ? [{ k: 'pic', i: 2 }, say('Tea 1'), say('Tea 2'), say('Tea 3')] : kind === 'empty' ? [] : kind));
  return {
    files: ['pic0.png', 'pic1.png', 'pic2.png'], screen: { w: 816, h: 624 },
    steps: [{ k: 'pic', i: 0 }, say('Line 1'), say('Question?', 'Haruki'),
      { k: 'choice', o: options.map((o) => o + tail), i: 0, ...(b ? { c, b } : {}), ...(lk ? { lk } : {}) },
      { k: 'pic', i: 1 }, say('Main 1'), say('Main 2'), ...(b ? [{ k: 'join', c }] : []),
      say('After 1'), say('After 2')],
  };
};

// Одно и то же меню два раза по дороге: Line 1, меню, его ветка, Hall, снова оно, End 1–2. Номер (c) у него один. Ветки разной длины: возьми
// плеер второй ответ и за первый, он сбился бы с места
export const twiceSteps = () => {
  const c = 'm1e2p0:9#1';
  const say = (...texts) => texts.map((text) => ({ k: 'say', who: '', text }));
  const menu = (...b) => ({ k: 'choice', o: ['Floor 1', 'Floor 7', 'Floor 8'], i: 0, c, b: [null, ...b] });
  const join = { k: 'join', c };
  return {
    files: ['pic0.png', 'pic1.png', 'pic2.png'], screen: { w: 816, h: 624 },
    steps: [{ k: 'pic', i: 0 }, ...say('Line 1'), menu(say('Seven 1', 'Seven 2'), say('Eight 1')), ...say('One 1'), join,
      ...say('Hall'), menu([{ k: 'pic', i: 1 }, ...say('Again 7')], [{ k: 'pic', i: 2 }, ...say('Again 8')]), ...say('Again 1'), join, ...say('End 1', 'End 2')],
  };
};

// Та же сцена, где вторая ветка — длинная: в ответе сцены её нет (far), а шаги — отдельным ответом (?part=1). Картинка ветки — pic2.
// Номера её остановок — с PART_STOP (sceneRoute.js): Far 1 — 100000. lines — сколько в ней реплик
export const PART_STOP = 100000;
export const farScene = (url, { lines = 3, ...opts } = {}) => {
  const tail = opts.tail || '';
  if (url.searchParams.get('part')) return { steps: [{ k: 'pic', i: 2 }, ...Array.from({ length: lines }, (_, j) => ({ k: 'say', who: '', text: `Far ${j + 1}${tail}` }))] };
  const d = branchSteps({ kinds: ['main', 'big'], ...opts });
  Object.assign(d.steps.find((x) => x.k === 'choice'), { far: { 1: 1 } });
  return { ...d, parts: [[2]], build: 'scripts-1' };
};

// Галерея игры → первый альбом (или альбом с этим названием), открытый в просмотре
export async function openAlbum(page, title = '') {
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await page.locator('.act-gallery').click();
  await page.locator('.gallery-tabs .chip', { hasText: 'Всё' }).click({ timeout: 20_000 });
  // Название — в подписи под плиткой (TileCap), а плитка — кнопка рядом с ней в обёртке
  await (title ? page.locator('.tile-cell, .scene-cell', { hasText: title }).locator('.gallery-tile') : page.locator('.gallery-tile')).first().click();
}

// Галерея игры → первый альбом → «Смотреть сцену» (или альбом с этим названием). На телефоне кнопка короче — «Сцена»
export async function openScene(page, title = '') {
  await openAlbum(page, title);
  await page.locator('.gallery-play', { hasText: /^\s*(Смотреть сцену|Сцена)\s*$/ }).click();
  await expect(page.locator('.scene')).toBeVisible();
}
