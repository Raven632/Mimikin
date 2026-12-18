import { test, expect, openLibrary, openGame } from '../fixtures.js';
import { mockScene, openScene } from '../scene.js';

// Плеер сцены: колесо и правая кнопка, как в визуальных новеллах; громкость через soundLevel.js — на iPhone (volume только
// для чтения) уровни идут узлами Web Audio, на компьютере — volume элемента. Баланса «Голос / Музыка» нет: звук — как в игре

// Тихий WAV на десятую долю секунды: <audio> проигрывает и зацикливает его
const WAV = Buffer.concat([
  Buffer.from('RIFF', 'ascii'), Buffer.from([0x24, 0x08, 0, 0]), Buffer.from('WAVEfmt ', 'ascii'),
  Buffer.from([16, 0, 0, 0, 1, 0, 1, 0, 0x40, 0x1f, 0, 0, 0x80, 0x3e, 0, 0, 2, 0, 16, 0]),
  Buffer.from('data', 'ascii'), Buffer.from([0, 0x08, 0, 0]), Buffer.alloc(0x800),
]);

const lines = (n) => Array.from({ length: n }, (_, i) => ({ k: 'say', who: '', text: `Line ${i + 1}` }));

// Колесо без браузера: события ровно с тем шагом и в то время, что у тачпада (настоящее колесо Playwright — только щелчками)
const wheelBurst = (page, deltas, extra = {}) => page.evaluate(({ deltas, extra }) => new Promise((done) => {
  const el = document.querySelector('.scene');
  let i = 0;
  const tick = () => {
    if (i >= deltas.length) { done(); return; }
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: deltas[i++], deltaMode: 0, bubbles: true, cancelable: true, ...extra }));
    setTimeout(tick, 16);
  };
  tick();
}), { deltas, extra });

test.describe('плеер сцены: колесо, правая кнопка, громкость', () => {
  test('колесо вниз — дальше, вверх — назад; инерция тачпада — один шаг; Ctrl, вбок и открытый список — не листают; правая кнопка — без текста', async ({ page }) => {
    const scene = () => ({ files: ['pic0.png'], lang: 'en', langs: [{ code: 'zh', orig: true }, { code: 'en', n: 8 }], steps: [{ k: 'pic', i: 0 }, ...lines(8)] });
    await mockScene(page, { scene });
    await openScene(page);
    const text = page.locator('.scene-text');
    await expect(text).toHaveText('Line 1');
    const box = await page.locator('.scene').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
    // Щелчок колеса мыши — следующая реплика, вверх — предыдущая
    await page.mouse.wheel(0, 100);
    await expect(text).toHaveText('Line 2');
    await page.waitForTimeout(300);
    await page.mouse.wheel(0, -100);
    await expect(text).toHaveText('Line 1');
    // Толчок тачпада: шаг затухает десятки событий подряд — это одна реплика, а не десять
    await page.waitForTimeout(300);
    await wheelBurst(page, [8, 30, 60, 52, 44, 37, 30, 24, 19, 15, 11, 8, 6, 4, 3, 2, 1, 1, 1]);
    await expect(text).toHaveText('Line 2');
    await page.waitForTimeout(400);
    await expect(text).toHaveText('Line 2');
    // Колесо крутят без остановки — не чаще шага в 250 мс
    await wheelBurst(page, [100, 100, 100, 100, 100, 100]);
    await expect(text).toHaveText('Line 3');
    await page.waitForTimeout(300);
    await page.mouse.wheel(0, 100);
    await expect(text).toHaveText('Line 4');
    // Ctrl + колесо (масштаб, щипок тачпада) и прокрутка вбок — не реплики
    await page.waitForTimeout(300);
    await wheelBurst(page, [100], { ctrlKey: true });
    await wheelBurst(page, [10], { deltaX: 120 });
    await page.waitForTimeout(400);
    await expect(text).toHaveText('Line 4');
    // Открыт список языков — колесо ему, реплика стоит
    await page.locator('.scene-lang').click();
    await expect(page.locator('.scene-pick')).toBeVisible();
    await wheelBurst(page, [100]);
    await page.waitForTimeout(400);
    await expect(text).toHaveText('Line 4');
    await page.keyboard.press('Escape');
    await expect(page.locator('.scene-pick')).toHaveCount(0);
    await expect(page.locator('.scene')).toBeVisible();

    // Правая кнопка по картинке — без текста, ещё раз — текст; кнопка «Без текста» показывает то же
    const noText = page.locator('.scene .gallery-play', { hasText: 'Без текста' });
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3, { button: 'right' });
    await expect(page.locator('.scene-box')).toHaveCount(0);
    await expect(noText).toHaveAttribute('aria-pressed', 'true');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3, { button: 'right' });
    await expect(text).toHaveText('Line 4');
    await expect(noText).toHaveAttribute('aria-pressed', 'false');
    // На панели правая кнопка — обычное меню, текст не прячет
    await page.locator('.scene-bar .gallery-play').first().click({ button: 'right' });
    await expect(text).toHaveText('Line 4');
  });

  test('iPhone (volume только для чтения): уровни — узлами Web Audio, контекст один, элемент подключается один раз и отключается; баланса нет', async ({ page }) => {
    await page.addInitScript(() => {
      // Как Safari на iPhone: громкость элемента не меняется
      Object.defineProperty(HTMLMediaElement.prototype, 'volume', { configurable: true, get() { return 1; }, set() {} });
      const Real = window.AudioContext;
      window.__ctx = 0;
      window.__src = [];
      window.__dup = 0;
      window.AudioContext = class extends Real { constructor(...a) { super(...a); window.__ctx++; } };
      const make = Real.prototype.createMediaElementSource;
      Real.prototype.createMediaElementSource = function createMediaElementSource(el) {
        if (window.__src.some((x) => x.el === el)) window.__dup++;
        const node = make.call(this, el);
        const rec = { el, f: new URL(el.src).searchParams.get('f'), gain: null, off: false };
        window.__src.push(rec);
        const connect = node.connect.bind(node);
        node.connect = (to, ...rest) => { rec.gain = to; return connect(to, ...rest); };
        const disconnect = node.disconnect.bind(node);
        node.disconnect = (...rest) => { rec.off = true; return disconnect(...rest); };
        return node;
      };
      const setAt = AudioParam.prototype.setValueAtTime;
      AudioParam.prototype.setValueAtTime = function setValueAtTime(v, t) { this.__last = v; return setAt.call(this, v, t); };
    });
    const scene = () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, { k: 'snd', kind: 'bgm', f: 'audio/bgm/theme.ogg', vol: 80 },
      { k: 'say', who: '', text: 'One' }, { k: 'snd', kind: 'voice', f: 'audio/voice/v1.ogg', vol: 90 }, { k: 'say', who: 'A', text: 'Two' }, { k: 'say', who: '', text: 'Three' }] });
    await mockScene(page, { scene });
    await openScene(page);
    const text = page.locator('.scene-text');
    await expect(text).toHaveText('One');
    const nodes = () => page.evaluate(() => ({ ctx: window.__ctx, dup: window.__dup,
      src: window.__src.map((x) => ({ f: x.f, g: x.gain?.gain.__last, off: x.off })) }));
    const of = async (f) => (await nodes()).src.filter((x) => x.f === f);
    // Музыка события на 80 % — узлом, а не volume: громкость элемента так и осталась 1
    await expect.poll(async () => (await of('audio/bgm/theme.ogg'))[0]?.g).toBeCloseTo(0.8, 5);
    expect((await nodes()).ctx).toBe(1);
    // Ползунка «Голос / Музыка» в панели нет
    await expect(page.locator('.scene-bar .sound-mix, .scene-bar .sound-mix-btn')).toHaveCount(0);
    // Реплика с голосом: голос 90 %, как в событии. Дорожка голоса живёт всё окно (меняет только файл) и остаётся в графе
    await page.keyboard.press('Space');
    await expect(text).toHaveText('Two');
    await expect.poll(async () => (await of('audio/voice/v1.ogg'))[0]?.g).toBeCloseTo(0.9, 5);
    // Закрыли и открыли снова: контекст тот же, ни один элемент не подключён дважды, прежние музыка и голос отключены
    await page.keyboard.press('Escape');
    await expect(page.locator('.scene')).toHaveCount(0);
    await expect.poll(async () => (await of('audio/bgm/theme.ogg'))[0]?.off).toBe(true);
    await expect.poll(async () => (await of('audio/voice/v1.ogg'))[0]?.off).toBe(true);
    await page.locator('.gallery-play', { hasText: 'Смотреть сцену' }).click();
    await expect(text).toHaveText('One');
    await expect.poll(async () => (await of('audio/bgm/theme.ogg')).length).toBe(2);
    const after = await nodes();
    expect(after.ctx).toBe(1);
    expect(after.dup).toBe(0);
    expect((await of('audio/bgm/theme.ogg'))[1].g).toBeCloseTo(0.8, 5);
  });

  test('компьютер: громкость — volume элемента, без Web Audio; старый баланс стёрт, «Звуки» — в полную', async ({ page }) => {
    await page.addInitScript(() => {
      const Real = window.Audio;
      window.__audio = [];
      window.Audio = function Audio(src) { const el = new Real(src); window.__audio.push(el); return el; };
      const Ctx = window.AudioContext;
      window.__ctx = 0;
      window.AudioContext = class extends Ctx { constructor(...a) { super(...a); window.__ctx++; } };
      // Баланс, застрявший у края «Голос» до 12.12: музыка играла бы на нуле
      localStorage.setItem('rpg_sound_mix', '-1');
    });
    await page.route(/\/api\/gallery\/Starfall_Inn\/sounds$/, (route) => route.fulfill({ json: { count: 2, albums: [
      { key: 'audio/bgm', section: 'music', files: ['audio/bgm/theme.ogg'] }, { key: 'audio/voice', section: 'voice', files: ['audio/voice/v1.ogg'] }] } }));
    const scene = () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, { k: 'snd', kind: 'bgm', f: 'audio/bgm/theme.ogg', vol: 80 }, ...lines(3)] });
    await mockScene(page, { scene });
    await openScene(page);
    await expect(page.locator('.scene-text')).toHaveText('Line 1');
    const bgm = () => page.evaluate(() => window.__audio.find((a) => a.src.includes('bgm'))?.volume);
    await expect.poll(bgm).toBeCloseTo(0.8, 5);
    expect(await page.evaluate(() => localStorage.getItem('rpg_sound_mix'))).toBeNull();
    // Звук выключили: кнопки панели не уезжают из-под мыши, и второе нажатие на том же месте снова включает звук, а не «Текст сразу»
    const soundOff = page.getByRole('button', { name: 'Выключить звук' });
    const whole = page.locator('.scene-bar .gallery-play', { hasText: 'Текст сразу' });
    const wholeBefore = await whole.getAttribute('aria-pressed');
    const at = await soundOff.boundingBox();
    await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    const soundOn = page.getByRole('button', { name: 'Включить звук' });
    await expect(soundOn).toBeVisible();
    expect(Math.abs((await soundOn.boundingBox()).x - at.x)).toBeLessThan(1);
    await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    await expect(soundOff).toBeVisible();
    await expect(whole).toHaveAttribute('aria-pressed', wholeBefore);
    await page.keyboard.press('Escape');
    await expect(page.locator('.scene')).toHaveCount(0);
    expect(await page.evaluate(() => window.__ctx)).toBe(0);

    // «Звуки» галереи: ползунка нет, музыка и голоса — в полную
    await page.keyboard.press('Escape');
    await page.locator('.gallery-source', { hasText: 'Звуки' }).click();
    await page.locator('.sound-row', { hasText: 'theme' }).click();
    await expect(page.locator('.sound-bar')).toBeVisible();
    await expect(page.locator('.sound-bar .sound-mix, .sound-bar .sound-mix-btn')).toHaveCount(0);
    const track = () => page.evaluate(() => document.querySelector('.gallery audio')?.volume);
    await expect.poll(track).toBe(1);
    await page.locator('.sound-row', { hasText: 'v1' }).click();
    await expect.poll(track).toBe(1);
  });

  test('звук сцены — свой выбор: выключенный звук петель сцену не глушит, M в сцене петли не трогает', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('rpg_gallery_sound', '0'));
    await mockScene(page, { scene: () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, ...lines(2)] }) });
    await openScene(page);
    await expect(page.locator('.scene-text')).toHaveText('Line 1');
    const btn = page.locator('.scene-bar .gallery-play[aria-label="Выключить звук"]');
    await expect(btn).toHaveAttribute('aria-pressed', 'true');
    const store = () => page.evaluate(() => [localStorage.getItem('rpg_scene_sound'), localStorage.getItem('rpg_gallery_sound')]);
    await page.keyboard.press('m');
    await expect(page.locator('.scene-bar .gallery-play[aria-label="Включить звук"]')).toHaveAttribute('aria-pressed', 'false');
    expect(await store()).toEqual(['0', '0']);
    await page.keyboard.press('m');
    await expect(btn).toHaveAttribute('aria-pressed', 'true');
    expect(await store()).toEqual(['1', '0']);
  });

  // Safari на iPhone пускает звук без касания только у элемента, который уже играл из касания. Здесь так же: play() без жеста
  // (1 с после нажатия) — отказ NotAllowedError, если элемент ещё ни разу не играл из жеста
  test('iPhone без касания: голос первой реплики, которому отказали, звучит на касании (реплика стоит); в «Авто» голоса играют, новых Audio нет', async ({ page }) => {
    await page.addInitScript(() => {
      let until = 0;
      for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, () => { until = performance.now() + 1000; }, true);
      window.__made = 0;
      window.__played = [];
      const Real = window.Audio;
      window.Audio = function Audio(src) { window.__made++; return new Real(src); };
      const proto = HTMLMediaElement.prototype;
      proto.play = function play() {
        if (!this.__ok && performance.now() > until) return Promise.reject(new DOMException('без касания', 'NotAllowedError'));
        this.__ok = true;
        const f = this.src.startsWith('data:') ? null : new URL(this.src, location.href).searchParams.get('f');
        if (f) window.__played.push(f);
        return Promise.resolve();
      };
      proto.pause = function pause() {};
    });
    const voice = (n) => ({ k: 'snd', kind: 'voice', f: `audio/voice/v${n}.ogg`, vol: 90 });
    await mockScene(page, { scene: () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, voice(1), { k: 'say', who: 'A', text: 'Line 1' },
      voice(2), { k: 'say', who: 'A', text: 'Line 2' }, voice(3), { k: 'say', who: 'A', text: 'Line 3' }, { k: 'say', who: '', text: 'Line 4' }] }) });
    // Сцена приходит позже, чем живёт жест нажатия «Смотреть сцену»: первая реплика начинается уже без касания
    await page.route(/\/api\/gallery\/Starfall_Inn\/scene\?/, async (route) => { await new Promise((done) => setTimeout(done, 1500)); return route.fallback(); });
    await openScene(page);
    const text = page.locator('.scene-text');
    await expect(text).toHaveText('Line 1');
    const played = () => page.evaluate(() => window.__played);
    await page.waitForTimeout(300);
    expect(await played()).toEqual([]);
    // Касание: голос этой реплики звучит, реплика стоит
    const box = await page.locator('.scene').boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
    await expect.poll(played).toEqual(['audio/voice/v1.ogg']);
    await expect(text).toHaveText('Line 1');
    const made = await page.evaluate(() => window.__made);
    // «Авто» листает без касаний: голоса 2-й и 3-й реплик играют, новых элементов Audio не появляется
    await page.locator('.scene-bar .gallery-play', { hasText: 'Авто' }).click();
    await expect(text).toHaveText('Line 3', { timeout: 10_000 });
    await expect.poll(played).toEqual(['audio/voice/v1.ogg', 'audio/voice/v2.ogg', 'audio/voice/v3.ogg']);
    expect(await page.evaluate(() => window.__made)).toBe(made);
  });

  test('музыка титула в окне игры: плавно до 20 %, старый баланс не в счёт; закрыли — затихла и встала', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('rpg_sound_mix', '-0.5');
      const Real = window.Audio;
      window.__audio = [];
      window.Audio = function Audio(src) { const el = new Real(src); window.__audio.push(el); return el; };
    });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.route(/\/api\/games\/Hoshifuru_Yado\/theme$/, (route) => route.fulfill({ json: { f: 'audio/bgm/Theme1.ogg' } }));
    await page.route(/\/api\/gallery\/Hoshifuru_Yado\/audio\?/, (route) => route.fulfill({ body: WAV, contentType: 'audio/wav' }));
    await openLibrary(page);
    await openGame(page, 'Hoshifuru Yado');
    await page.locator('.modal-cover-wrapper .theme-toggle').click();
    const theme = () => page.evaluate(() => { const a = window.__audio.find((x) => x.src.includes('Theme1')); return a && { v: Math.round(a.volume * 1000) / 1000, paused: a.paused }; });
    await expect.poll(theme).toEqual({ v: 0.2, paused: false });
    await page.keyboard.press('Escape');
    await expect.poll(theme, { timeout: 3000 }).toEqual({ v: 0, paused: true });
  });
});
