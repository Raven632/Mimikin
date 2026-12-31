import { devices } from '@playwright/test';
import { test, expect, USER, openLibrary, openGame, morePeople, onStage } from '../fixtures.js';

// «Играть вместе»: задержка нажатия и ровность картинки (api/public/together-host.js, frontend together.js). Замер показал
// три беды: захват кадров по своему таймеру (игра у гостя шла рывками), звук и картинка в одном потоке (задержка росла на
// 20–40 мс через 10–20 с), нажатия в одном упорядоченном канале. Здесь — границы с запасом для CI (headless, программное сжатие,
// нагруженная машина), чтобы поймать возврат к плохому, а не мерить. Подставная игра рисует кадр в Graphics.render, как движок MV/MZ
const FRAME = '.game-frame iframe';
const PRESSES = 8;

async function fakeEngine(page, { gl = false } = {}) {
  const frame = await (await page.locator(FRAME).elementHandle()).contentFrame();
  await frame.evaluate((gl) => {
    const W = 816, H = 624;
    const abs = () => performance.timeOrigin + performance.now();
    window.__cap = [];
    const cs = HTMLCanvasElement.prototype.captureStream;
    HTMLCanvasElement.prototype.captureStream = function (...a) { window.__cap.push(a[0]); return cs.apply(this, a); };
    window.__channels = [];
    window.__pcs = [];
    const PC = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends PC {
      constructor(...a) { super(...a); window.__pcs.push(this); }
      createDataChannel(label, ...a) { window.__channels.push(label); return super.createDataChannel(label, ...a); }
    };
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H; canvas.id = 'tg-fake'; canvas.tabIndex = 0;
    canvas.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;z-index:1';
    document.body.appendChild(canvas);
    // gl: холст WebGL без preserveDrawingBuffer, как у PIXI в MV/MZ: после показа буфер пуст, requestFrame вне отрисовки снял бы чёрное
    const g = gl ? canvas.getContext('webgl', { preserveDrawingBuffer: false }) : canvas.getContext('2d');
    window.__gl = !!(gl && g);
    const ctx = new AudioContext();
    const master = ctx.createGain();
    master.gain.value = 0.2;
    master.connect(ctx.destination);
    const osc = ctx.createOscillator();
    osc.connect(master);
    osc.start();
    document.addEventListener('pointerdown', () => ctx.resume(), true);
    window.Graphics = { _canvas: canvas, width: W, height: H };
    window.WebAudio = { _context: ctx, _masterGainNode: master };
    window.Input = { keyMapper: { 13: 'ok', 39: 'right', 37: 'left', 38: 'up', 40: 'down' }, _currentState: {} };
    window.__touch = { down: 0, up: 0 };
    window.TouchInput = { _screenPressed: false, _onTrigger() { window.__touch.down++; }, _onMove() {}, _onRelease() { window.__touch.up++; } };
    window.Scene_Map = class {};
    window.$gameMessage = { isBusy: () => false };
    window.__on = [];
    let prev = false, n = 0;
    // _sceneStarted, как у MV после старта сцены: иначе сторож загрузки rpg-fixes через 20 с закрывает игру «Игра не догружается»
    window.SceneManager = {
      _scene: new window.Scene_Map(),
      _sceneStarted: true,
      updateInputData() {
        const right = !!window.Input._currentState.right;
        if (right && !prev) window.__on.push(abs());
        prev = right;
      },
    };
    window.Graphics.render = () => {
      if (window.__gl) {
        g.clearColor(0.78, 0.16, 0.63, 1);
        g.clear(g.COLOR_BUFFER_BIT);
        return;
      }
      g.fillStyle = 'rgb(200,40,160)';
      g.fillRect(0, 0, W, H);
      g.fillStyle = '#fff';
      g.fillRect((n++ * 4) % W, 300, 40, 40);
    };
    // __still — игра перестала рисовать (меню без анимации, пауза), но страница жива
    const loop = () => { window.SceneManager.updateInputData(); if (!window.__still) window.Graphics.render(); requestAnimationFrame(loop); };
    loop();
  }, gl);
  await frame.locator('#tg-fake').click({ position: { x: 40, y: 40 } });
  return frame;
}

// Хозяин открывает «Играть вместе» с подставной игрой, гость — свой телефон («Подключиться»); возвращает страницы и закрывалку
async function connect({ page, browser, baseURL }, { gl = false, init = null } = {}) {
  await page.route(/\/api\/saves\/history\/Ember_and_Frost(\?.*)?$/, (route) => route.fulfill({ json: { slots: [] } }));
  await page.route(/\/api\/marks\/Ember_and_Frost$/, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: [] }) : route.continue()));
  await openLibrary(page);
  await openGame(page, 'Ember & Frost');
  // «Играть вместе» — в «⋯» (в общей библиотеке — на странице «Вместе…»)
  await morePeople(page);
  await page.locator('.modal-content .act-together').click();
  await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
  const frame = await fakeEngine(page, { gl });
  await expect(page.locator('.tg-panel .tg-code')).toHaveAttribute('data-code', /^[A-HJ-NP-Z2-9]{6}$/, { timeout: 10_000 });
  const phoneCtx = await browser.newContext({ ...devices['iPhone 13'], baseURL, locale: 'ru-RU', reducedMotion: 'reduce' });
  await phoneCtx.addInitScript(() => {
    const abs = () => performance.timeOrigin + performance.now();
    window.__keys = [];
    window.addEventListener('keydown', (e) => { if (!e.repeat) window.__keys.push(abs()); }, true);
    window.__gpcs = [];
    const PC = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends PC { constructor(...a) { super(...a); window.__gpcs.push(this); } };
  });
  if (init) await phoneCtx.addInitScript(init);
  expect((await phoneCtx.request.post('/api/login', { data: USER })).ok()).toBeTruthy();
  const phone = await phoneCtx.newPage();
  await onStage(phone, 'Starfall_Inn');
  await phone.goto('/');
  await expect(phone.locator('.handoff-bar')).toContainText('Сейчас на компьютере:', { timeout: 10_000 });
  await phone.locator('.handoff-bar').getByRole('button', { name: 'Подключиться' }).click();
  await expect(phone.locator('.tg-bar-control')).toHaveText('Вместе', { timeout: 15_000 });
  await expect.poll(() => phone.evaluate(() => document.querySelector('.tg-video')?.videoWidth || 0), { timeout: 10_000 }).toBeGreaterThan(0);
  return { frame, phone, phoneCtx };
}

test('вместе: нажатие гостя доходит до кадра игры быстро, картинка идёт ровно, звук — отдельным потоком', async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const { frame, phone, phoneCtx } = await connect({ page, browser, baseURL });
  try {
    // Кадры берутся вместе с кадрами игры (captureStream(0) + requestFrame), нажатия идут по быстрому каналу
    const mine = await frame.evaluate(() => ({ cap: window.__cap, channels: window.__channels }));
    expect(mine.cap.includes(0)).toBeTruthy();
    expect(mine.channels).toEqual(expect.arrayContaining(['input', 'fast']));
    // Звук и картинка — в разных потоках (в одном браузер гостя подгоняет картинку под звук и копит задержку)
    const ids = await phone.evaluate(() => {
      const sdp = window.__gpcs[window.__gpcs.length - 1].remoteDescription.sdp;
      const v = (sdp.match(/m=video[\s\S]*?(?=m=|$)/) || [''])[0].match(/a=msid:(\S+)/);
      const a = (sdp.match(/m=audio[\s\S]*?(?=m=|$)/) || [''])[0].match(/a=msid:(\S+)/);
      return [v && v[1], a && a[1]];
    });
    expect(ids[0] && ids[1] && ids[0] !== ids[1]).toBeTruthy();

    // Ровность: интервалы показа кадров у гостя за 4 с (после разгона сжатия). Частоту сравниваем с частотой самой игры, снятой
    // в тот же момент: на нагруженной машине игра и кодер тормозят вместе (замер 7,6 при нагрузке против 15 «с потолка»). Не
    // вышло — окно измеряем ещё раз: один провал в нагрузке не значит, что кадры не идут.
    // Путь кадра — по счётчикам WebRTC хозяина: игра → наш захват (media-source) → кодер браузера (outbound-rtp) → экран гостя.
    // На двух ядрах CI кодер не успевает при любом нашем коде (замер: кадр 816×624 сжимается 80–100 мс, кодер занят 85–99%
    // окна и отправляет 9–13 из 22 кадров игры, гость показывает 7–11). Мерить тогда гостя от игры — мерить машину. Поэтому наш
    // захват должен успевать за игрой всегда, а гостя сравниваем с тем, что кодер успел отправить, — только если кодер занят почти
    // всё окно; свободный кодер, что теряет кадры (частота или битрейт урезаны нашими настройками), по-прежнему провал.
    // Поблажку занятому кодеру даём, только если кадр ему не стал дороже: время сжатия одного кадра (totalEncodeTime / framesEncoded)
    // зависит от наших настроек (размер, кодек, битрейт), а не от того, сколько кадров машина успевает. Замер на двух ядрах
    // CI: 77–88 мс на кадр 816×624 при занятости 97–99%; потолок — с запасом на медленный раннер
    const ENC_MS = 150;
    const host = () => frame.evaluate(async () => {
      const s = { t: performance.now(), cap: 0, sent: 0, enc: 0, encN: 0 };
      for (const pc of window.__pcs) {
        if (pc.connectionState === 'closed') continue;
        (await pc.getStats()).forEach((r) => {
          if (r.type === 'media-source' && r.kind === 'video') s.cap += r.frames || 0;
          if (r.type === 'outbound-rtp' && r.kind === 'video') { s.sent += r.framesSent || 0; s.enc += r.totalEncodeTime || 0; s.encN += r.framesEncoded || 0; }
        });
      }
      return s;
    });
    const measure = async () => {
      const h0 = await host();
      const [gaps, gameGaps] = await Promise.all([
        phone.evaluate(() => new Promise((resolve) => {
          const v = document.querySelector('.tg-video');
          const t = [];
          const end = performance.now() + 4000;
          const step = (now) => { t.push(now); if (now < end) v.requestVideoFrameCallback(step); else resolve(t); };
          v.requestVideoFrameCallback(step);
        })),
        frame.evaluate(() => new Promise((resolve) => {
          const t0 = performance.now();
          const t = [];
          const step = (now) => { t.push(now); if (now - t0 < 4000) requestAnimationFrame(step); else resolve(t); };
          requestAnimationFrame(step);
        })),
      ]);
      const h1 = await host();
      const sec = (h1.t - h0.t) / 1000;
      const gameT = gameGaps;
      const gameFps = (gameT.length - 1) / ((gameT[gameT.length - 1] - gameT[0]) / 1000);
      const p95Of = (t) => { const d = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b); return d[Math.floor(d.length * 0.95)]; };
      return {
        gaps, gameFps: Math.min(gameFps, 60), gameP95: p95Of(gameT), p95: p95Of(gaps), fps: (gaps.length - 1) / ((gaps[gaps.length - 1] - gaps[0]) / 1000),
        capFps: (h1.cap - h0.cap) / sec, sentFps: (h1.sent - h0.sent) / sec, encBusy: (h1.enc - h0.enc) / sec,
        encMs: (1000 * (h1.enc - h0.enc)) / Math.max(1, h1.encN - h0.encN),
      };
    };
    const line = (x) => `гость ${x.fps.toFixed(1)}/с, игра ${x.gameFps.toFixed(1)}/с, захват ${x.capFps.toFixed(1)}/с, кодер ${x.sentFps.toFixed(1)}/с (занят ${(100 * x.encBusy).toFixed(0)}% окна, ${x.encMs.toFixed(0)} мс на кадр); интервал p95 ${x.p95.toFixed(0)} мс (игра ${x.gameP95.toFixed(0)} мс)`;
    await phone.waitForTimeout(1500);
    let m = await measure();
    // С чем сравнивать гостя: с игрой, а кодер занят от 70% окна — с тем, что он отправил (пол тогда 3 кадра/с, а не 8), если кадр
    // сжимается не дольше ENC_MS.
    // Неровность — относительно самой игры: при нагрузке (load ~13) сама игра рисует с провалами по 80 мс и больше, и гостю
    // нечестно ставить 200 мс «с потолка»; настоящий рывок — гость отстаёт от игры (или от кодера) втрое и больше (и не меньше 150 мс)
    const full = (x) => x.encBusy >= 0.7;
    const ref = (x) => (full(x) ? Math.min(x.gameFps, x.sentFps) : x.gameFps);
    const minFps = (x) => Math.max(full(x) ? 3 : 8, 0.6 * ref(x));
    const maxP95 = (x) => Math.max(150, 3 * x.gameP95, 3000 / ref(x));
    const bad = (x) => x.capFps <= 0.6 * x.gameFps || x.fps <= minFps(x) || x.p95 > maxP95(x) || (full(x) && x.encMs > ENC_MS);
    if (bad(m)) { console.log(`[tg-latency] окно 1: ${line(m)} — меряем ещё раз`); m = await measure(); }
    console.log(`[tg-latency] ${line(m)}`);
    expect(m.capFps).toBeGreaterThan(0.6 * m.gameFps);
    expect(m.fps).toBeGreaterThan(minFps(m));
    expect(m.p95).toBeLessThanOrEqual(maxP95(m));
    // Занятый кодер — от машины, а не от того, что наш кадр стал дороже сжимать
    if (full(m)) expect(m.encMs).toBeLessThanOrEqual(ENC_MS);

    // Нажатие: от нажатия у гостя до кадра игры у хозяина
    for (let i = 0; i < PRESSES; i++) {
      await phone.keyboard.down('ArrowRight');
      await phone.waitForTimeout(200);
      await phone.keyboard.up('ArrowRight');
      await phone.waitForTimeout(300);
    }
    const on = await frame.evaluate(() => window.__on);
    const keys = await phone.evaluate(() => window.__keys);
    expect(on.length).toBe(PRESSES);
    const lag = keys.map((k, i) => on[i] - k).sort((a, b) => a - b);
    console.log(`[tg-latency] нажатие → кадр игры: медиана ${lag[Math.floor(lag.length / 2)].toFixed(0)} мс, максимум ${lag[lag.length - 1].toFixed(0)} мс`);
    expect(lag[Math.floor(lag.length / 2)]).toBeLessThan(150);
    expect(lag[lag.length - 1]).toBeLessThan(500);
    expect(lag[0]).toBeGreaterThanOrEqual(-20);
  } finally {
    await phoneCtx.close();
  }
});

// Гость-палец: «отпустил» не доходит (ни по какому каналу) — хозяин не держит касание вечно: сверка «что зажато» (каждые 250 мс)
// говорит, что палец уже не на экране
test('вместе: потерянное «отпустил» палец — касание у хозяина снимается сверкой за доли секунды', async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const { frame, phone, phoneCtx } = await connect({ page, browser, baseURL }, {
    init: () => {
      const send = RTCDataChannel.prototype.send;
      RTCDataChannel.prototype.send = function (d) { if (window.__dropUp && typeof d === 'string' && d.includes('"t":"up"')) { window.__dropped = (window.__dropped || 0) + 1; return; } return send.call(this, d); };
    },
  });
  try {
    await phone.evaluate(() => { window.__dropUp = true; });
    const before = await frame.evaluate(() => ({ ...window.__touch }));
    await phone.locator('.tg-stage').tap();
    await expect.poll(() => frame.evaluate(() => window.__touch.down), { timeout: 3000 }).toBe(before.down + 1);
    expect(await phone.evaluate(() => window.__dropped)).toBe(1);
    const t0 = Date.now();
    await expect.poll(() => frame.evaluate(() => window.TouchInput._screenPressed), { timeout: 3000 }).toBe(false);
    const took = Date.now() - t0;
    console.log(`[tg-latency] «отпустил» потерян → касание снято сверкой за ${took} мс`);
    expect(took).toBeLessThan(900);
    expect(await frame.evaluate(() => window.__touch.up)).toBe(before.up + 1);
  } finally {
    await phoneCtx.close();
  }
});

// Гость ушёл со страницы (blur) с пальцем на экране: «отпустил» идёт по надёжному каналу (input), не по быстрому — быстрый
// мог бы его потерять, и касание у хозяина висело бы до сверки
test('вместе: гость уходит со страницы с пальцем на экране — «отпустил» идёт по надёжному каналу, касание снято', async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const { frame, phone, phoneCtx } = await connect({ page, browser, baseURL }, {
    init: () => {
      window.__ups = [];
      const send = RTCDataChannel.prototype.send;
      RTCDataChannel.prototype.send = function (d) { if (typeof d === 'string' && d.includes('"t":"up"')) window.__ups.push(this.label); return send.call(this, d); };
    },
  });
  try {
    const before = await frame.evaluate(() => ({ ...window.__touch }));
    const box = await phone.locator('.tg-stage').boundingBox();
    await phone.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await phone.mouse.down();
    await expect.poll(() => frame.evaluate(() => window.__touch.down), { timeout: 3000 }).toBe(before.down + 1);
    await phone.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect.poll(() => frame.evaluate(() => window.__touch.up), { timeout: 3000 }).toBe(before.up + 1);
    expect(await phone.evaluate(() => window.__ups)).toEqual(['input']);
    await phone.mouse.up();
  } finally {
    await phoneCtx.close();
  }
});

// WebGL без preserveDrawingBuffer: игра перестала рисовать (меню, пауза) — гостю остаётся последний настоящий кадр, а не чёрные
// (requestFrame вне отрисовки у такого холста снимает пустой буфер)
for (const gl of [true, false]) {
  test(`вместе: игра перестала рисовать (${gl ? 'WebGL' : '2D'}) — у гостя нет чёрных кадров`, async ({ page, browser, baseURL }) => {
    test.setTimeout(120_000);
    const { frame, phone, phoneCtx } = await connect({ page, browser, baseURL }, { gl });
    try {
      test.skip(gl && !(await frame.evaluate(() => window.__gl)), 'в этом браузере нет WebGL');
      const sample = () => phone.evaluate(() => {
        const v = document.querySelector('.tg-video');
        const c = document.createElement('canvas');
        c.width = v.videoWidth; c.height = v.videoHeight;
        const g = c.getContext('2d');
        g.drawImage(v, 0, 0);
        return [...g.getImageData(Math.floor(c.width * 0.8), Math.floor(c.height * 0.8), 1, 1).data].slice(0, 3);
      });
      await phone.waitForTimeout(1500);
      expect((await sample())[0]).toBeGreaterThan(120);
      await frame.evaluate(() => { window.__still = true; });
      const reds = [];
      for (let i = 0; i < 12; i++) { await phone.waitForTimeout(250); reds.push((await sample())[0]); }
      console.log(`[tg-latency] ${gl ? 'WebGL' : '2D'}, игра не рисует 3 с: красный канал у гостя ${reds.join(' ')}`);
      expect(Math.min(...reds)).toBeGreaterThan(120);
      // Игра снова рисует — картинка живая
      await frame.evaluate(() => { window.__still = false; });
      await phone.waitForTimeout(700);
      expect((await sample())[0]).toBeGreaterThan(120);
    } finally {
      await phoneCtx.close();
    }
  });
}
