import { expect } from './fixtures.js';
import { mockGallery } from './galleryMock.js';

// Подмены для «Как кино» и «Дальше похожие»: три альбома по одному кадру (кино ходит по кадрам из /film, p2 — негодный), звук сцены у
// альбома с сценарием, подставной Audio (пишет, что и когда играло), «Дальше похожие» из очереди ответов. Входов в них
// нет (frontend/src/framePicks.js, frame-picks.spec); показ и меню «Ещё» отсюда берут и другие тесты
export const FILM = { 'p1.png': [8, 8, 16, 16], 'p3.png': [] };

export async function mockFilm(page, { frames = FILM, drift = true, steps = null, next = [] } = {}) {
  await mockGallery(page);
  const album = (n, extra = {}) => ({ key: `img/pictures/a${n}`, kind: 'cg', w: 64, h: 48, files: [`p${n}.png`], cover: `p${n}.png`, ...extra });
  await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill({ json: {
    state: 'ready', v: 4, screen: { w: 816, h: 624 }, counts: { cg: 3 },
    albums: [album(1, { script: true }), album(2), album(3)],
  } }));
  await page.route(/\/api\/gallery\/Starfall_Inn\/film$/, (route) => route.fulfill({ json: { frames, drift } }));
  await page.route(/\/api\/gallery\/Starfall_Inn\/scene\?/, (route) => route.fulfill({ json: {
    files: ['p1.png'],
    steps: steps || [{ k: 'snd', kind: 'bgm', f: 'bgm1.ogg', vol: 90 }, { k: 'pic', i: 0 }, { k: 'say', who: '', text: 'раз' }],
  } }));
  const bodies = [];
  const queue = [...next];
  await page.route(/\/api\/pictures\/drift$/, (route) => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ json: { next: queue.shift() ?? null } });
  });
  await page.route(/\/api\/favorites/, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: [] }) : route.fulfill({ json: { success: true } })));
  // Звук: настоящие файлы не нужны, важно, что и когда начали играть
  await page.addInitScript(() => {
    window.__audio = [];
    window.Audio = class extends EventTarget {
      constructor(src) { super(); this.src = src; this.dataset = {}; this.paused = true; this.volume = 1; this.loop = false; this.playbackRate = 1; window.__audio.push(this); }
      play() { this.paused = false; return Promise.resolve(); }
      pause() { this.paused = true; }
      load() {}
      removeAttribute() {}
      getAttribute() { return this.src; }
    };
  });
  return { bodies };
}

// «Показ» в открытом просмотре, шаг 3 секунды (короче тест)
// Показ с шагом 3 с: секунды — одна кнопка, нажатие меняет 3 → 5 → 10 → 20 по кругу
export async function startShow(page) {
  await page.locator('.gallery-bar').getByRole('button', { name: 'Показ' }).click();
  await setStep(page, 3);
}
export async function setStep(page, sec, bar = page.locator('.gallery-bar').last()) {
  const step = bar.locator('.fav-step');
  await expect(step).toHaveCount(1);
  for (let i = 0; i < 4 && (await step.textContent()) !== `${sec} с`; i++) await step.click();
  await expect(step).toHaveText(`${sec} с`);
}

// Меню «Ещё» панели просмотра (ViewerMore): кнопка, лист и строка по подписи. last — верхний просмотр («Дальше похожие» лежит поверх)
export const moreBtn = (page) => page.locator('.gallery-view .viewer-more-btn').last();
export const moreMenu = (page) => page.locator('.gallery-view .viewer-more [role="menu"]');
export const moreRow = (page, text) => moreMenu(page).locator('.modal-more-item', { hasText: text });
export async function moreItem(page, text) {
  if (!(await moreMenu(page).count())) await moreBtn(page).click();
  await moreRow(page, text).click();
}
// «Как кино» — переключатель строкой «Ещё»: включить и закрыть меню
export async function filmOn(page) {
  await moreBtn(page).click();
  const row = moreRow(page, 'Как кино');
  await expect(row).toHaveAttribute('aria-checked', 'false');
  await row.click();
  await expect(row).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(moreMenu(page)).toHaveCount(0);
}
