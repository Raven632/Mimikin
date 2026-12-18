// Проигрыватель Live2D в рамке на адресе игр (страница /rig/live2d.html, routes/rigFrame.js). Модель играет проигрыватель самой игры
// (services/live2dRuntime.js) или загруженный владельцем (services/rigLibs.js): своего библиотека не везёт — у Cubism Framework и ядра
// не открытые лицензии. Страница стоит рядом с файлами игры, на её адресе: код игры работает здесь, как в самой игре, и не видит ни
// входа, ни API библиотеки. Два вида проигрывателя, у обоих один набор действий — открыть модель, размер холста, движение, очередь,
// выражение, скорость:
//   pld  — сборка pixi-live2d-display (PIXI.live2d: Live2DModel, Cubism4ModelSettings);
//   pl2d — плагин со своим рисовальщиком (PIXI.Live2D и звено загрузчика PIXI, которое отдаёт live2dData).
// Библиотека (frontend rigFrame.js) говорит с рамкой сообщениями:
//   в рамку:  init {mode: view|scene, base, lib, tex, runtime, sets, speed, dpr, anim, loop, exp, rect, screen}, view {anim, loop, exp},
//             speed {k}, snap {id, after}, sync {token, map, jump}, place {rect, screen}, warm {i}
//   из рамки: ready {pixi}, synced {token}, snap {id, url}, fail {why: runtime|version|files|webgl}
(function () {
  'use strict';
  // Общее у рамок (rig.js): адрес родителя, адреса файлов, загрузка скриптов, снимок, разбор команд
  const kit = window.rigKit;
  if (!kit) return;
  const { post, num } = kit;

  const FIT = 0.96;           // доля окна, которую занимает модель в режиме «вписать»
  const PIC_SHARE = 0.5;      // какая часть модели должна быть на сцене, чтобы класть её по месту в игре; иначе — вписать
  const LOAD_MS = 30000;      // модель не загрузилась за это время — не откроется
  const SIDES = [1024, 2048, 4096, 8192]; // стороны, на которые сервер ужимает текстуру (gallery.js, L2D_MAX)

  const me = {
    mode: '', driver: '', sets: [], speed: 1, rect: null, screen: null, app: null, L: null, side: 0, seq: 0,
    layers: new Map(), warmed: new Set(), token: 0, chain: Promise.resolve(), view: null, viewShown: null, want: null,
  };
  const fail = (why) => kit.fail(why);
  // На телефоне лист текстур модели — десятки мегабайт видеопамяти: в сцене держим одну модель, самую новую
  const coarse = () => { try { return window.matchMedia('(pointer: coarse)').matches; } catch (e) { return false; } };

  // Путь от папки модели: «../» и «./» из model3.json сворачиваем сами
  function join(dir, p) {
    const out = [];
    for (const s of `${dir}${String(p).replace(/\\/g, '/')}`.split('/')) {
      if (s === '..') out.pop();
      else if (s && s !== '.') out.push(s);
    }
    return out.join('/');
  }

  // Крупнейшая сторона текстуры, которую стоит просить. Предел видеокарты (MAX_TEXTURE_SIZE) бывает 4096 на телефонах, а лист
  // модели — 8192×4096; телефону и 4096×4096 в видеопамяти много (64 МБ на лист), поэтому на касаниях берём не больше 2048.
  // 0 — не ужимать
  function textureSide(app) {
    let limit = 4096;
    try {
      const gl = app.renderer.gl;
      limit = (gl && gl.getParameter(gl.MAX_TEXTURE_SIZE)) || limit;
    } catch (e) { /* предел неизвестен — осторожный */ }
    if (coarse()) limit = Math.min(limit, 2048);
    const side = SIDES.filter((s) => s <= limit).pop() || SIDES[0];
    return side >= SIDES[SIDES.length - 1] ? 0 : side;
  }
  // Адрес файла модели: лист текстуры — ужатая копия, если устройству нужен меньше
  const fileUrl = (rel, png) => (png && me.side ? kit.texUrl(rel, me.side) : kit.url(rel));
  // Свой адрес (рамка на сервере игр) → путь от папки игры или '' (чужое)
  const relOf = (u) => {
    try {
      const x = new URL(u, location.href);
      if (x.origin !== location.origin || !x.pathname.startsWith(kit.base)) return '';
      return decodeURIComponent(x.pathname.slice(kit.base.length));
    } catch (e) { return ''; }
  };

  async function init(m) {
    me.mode = m.mode === 'scene' ? 'scene' : 'view';
    if (!kit.setPlaces(m)) return fail('runtime');
    const run = m.runtime && typeof m.runtime === 'object' ? m.runtime : null;
    me.driver = run && (run.driver === 'pld' || run.driver === 'pl2d') ? run.driver : '';
    if (!me.driver || !Array.isArray(run.scripts) || !run.scripts.length || run.scripts.some((s) => !kit.scriptUrl(s))) return fail('runtime');
    me.sets = Array.isArray(m.sets) ? m.sets.map((x) => (x && typeof x === 'object' && typeof x.model === 'string' && kit.clean(x.model) ? x : null)) : [];
    me.speed = num(m.speed, 1);
    me.rect = Array.isArray(m.rect) ? m.rect : null;
    me.screen = m.screen && typeof m.screen === 'object' ? m.screen : null;
    const empty = Array.isArray(run.empty) ? run.empty.filter((x) => typeof x === 'string') : [];
    try {
      await kit.loadScripts(run.scripts, (s) => { if (run.plugin && typeof s === 'string' && /(^|\/)plugins\.js$/i.test(s)) kit.setParams(String(run.plugin), empty); });
    } catch (e) { return fail('runtime'); }
    // Ошибка в конце плагина не мешает: важно, что проигрыватель к этому времени есть
    const PIXI = window.PIXI;
    const core = window.Live2DCubismCore;
    if (!PIXI || !core || !(PIXI.Loader || (PIXI.loaders && PIXI.loaders.Loader))) return fail('runtime');
    // Ядра 4.x не знают Memory, которого просит Cubism Framework 5: память у них задана при сборке — вызов пустой
    if (!core.Memory) core.Memory = { initializeAmountOfMemory() {} };
    if (me.driver === 'pld') {
      const L = PIXI.live2d;
      if (!L || !L.Live2DModel || !L.Cubism4ModelSettings) return fail('runtime');
      try { if (L.config) L.config.logLevel = L.config.LOG_LEVEL_ERROR; } catch (e) { /* журнал сборки — не беда */ }
      me.L = L;
    } else if (typeof PIXI.Live2D !== 'function') return fail('runtime');
    // Ядро читает модели не новее своей версии moc: просмотр одной модели, которую оно не прочтёт, сразу «version»
    let latest = 0;
    try { latest = core.Version.csmGetLatestMocVersion(); } catch (e) { latest = 0; }
    me.latest = latest;
    if (me.mode === 'view' && latest && me.sets[0] && num(me.sets[0].moc, 0) > latest) return fail('version');
    const dpr = Math.min(num(m.dpr, 0) || window.devicePixelRatio || 1, 2);
    me.app = kit.makeApp(PIXI, dpr, me.mode === 'view' || dpr < 2);
    if (!me.app) return fail('webgl');
    me.side = textureSide(me.app);
    me.last = performance.now();
    me.app.ticker.add(tick);
    window.addEventListener('resize', () => (me.mode === 'view' ? placeView() : layout()));
    post({ t: 'ready', pixi: String(PIXI.VERSION || '') });
    if (me.mode === 'view' && typeof m.anim === 'string') showView({ anim: m.anim, loop: m.loop !== false, exp: num(m.exp, -1) });
  }

  // ---- Модель: открыть, движение, выражение, скорость — у каждого вида проигрывателя по-своему ----

  // pld: настройки модели читаем сами — адрес каждого файла считаем от папки модели (resolveURL), лист текстуры — ужатый на телефоне.
  // Движение запускаем сами: «случайное из Idle» после конца не нужно (idleMotionGroup — несуществующая группа), заранее движения не
  // грузим (у моделей их десятки)
  async function openPld(set) {
    const L = me.L;
    const modelUrl = kit.url(set.model);
    const res = await fetch(modelUrl);
    if (!res.ok) throw new Error('files');
    const json = await res.json();
    json.url = modelUrl;
    const settings = new L.Cubism4ModelSettings(json);
    const dir = set.model.replace(/[^/]*$/, '');
    settings.resolveURL = (p) => fileUrl(join(dir, p), /\.png$/i.test(String(p)));
    const job = L.Live2DModel.from(settings, { autoUpdate: false, autoInteract: false, autoHitTest: false, autoFocus: false, motionPreload: 'NONE', idleMotionGroup: '__none' })
      .then(noMasks);
    let timer = 0;
    let late = false;
    // Модель пришла после срока — её уже никто не заберёт: закрываем, иначе её текстуры так и висели бы в видеопамяти рамки
    job.then((m) => { if (late) { try { m.destroy({ children: true, texture: true, baseTexture: true }); } catch (e) { /* уже закрыта */ } } }, () => {});
    const over = new Promise((ok, bad) => { timer = setTimeout(() => { late = true; bad(new Error('files')); }, LOAD_MS); });
    const model = await Promise.race([job, over]).finally(() => clearTimeout(timer));
    const inner = model.internalModel;
    return { model, w: inner.originalWidth, h: inner.originalHeight, mm: inner.motionManager };
  }
  // У модели без масок (clipping) сборка всё равно обращается к менеджеру масок — при отрисовке и при закрытии — и падает: даём пустой
  function noMasks(model) {
    const r = model.internalModel && model.internalModel.renderer;
    if (r && !r._clippingManager) {
      r._clippingManager = { setGL() {}, release() {}, setupClippingContext() {}, getClippingContextListForDraw: () => [], getClippingMaskBufferSize: () => 0, getRenderTextureCount: () => 0 };
    }
    return model;
  }

  // pl2d: модель открывает загрузчик PIXI со звеном плагина. Вложенные файлы (moc, текстуры, движения) догружаются после его ответа —
  // ждём loading == 0, как сама игра. Лист текстуры на телефоне подменяем до загрузки (pre)
  function openPl2d(set) {
    return new Promise((ok, bad) => {
      const PIXI = window.PIXI;
      const Ld = new (PIXI.Loader || PIXI.loaders.Loader)();
      if (me.side) {
        Ld.pre((res, next) => {
          try {
            const rel = /\.png(?:[?#]|$)/i.test(res.url) && relOf(res.url.replace(/[?#].*$/, ''));
            if (rel) res.url = kit.texUrl(rel, me.side);
          } catch (e) { /* адрес остаётся прежним */ }
          next();
        });
      }
      const name = `l2d${++me.seq}`;
      let data = null;
      let settled = false;
      // Сбой или срок вышел: ответ загрузчика и ожидание файлов после этого модель уже не создают; загрузчик и уже пришедшие листы
      // текстур отпускаем
      const release = () => {
        if (data) for (const t of data.Textures || []) { try { t.destroy(true); } catch (x) { /* не текстура или освобождена */ } }
        try { Ld.reset(); } catch (x) { /* уже сброшен */ }
      };
      const give = (e) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        release();
        bad(e);
      };
      const timer = setTimeout(() => give(new Error('files')), LOAD_MS);
      try {
        Ld.add(name, kit.url(set.model));
        Ld.load((loader, res) => {
          data = (res && res[name] && res[name].live2dData) || null;
          // Ответ пришёл после срока: листы, которые он успел создать, тоже отпускаем
          if (settled) { release(); return; }
          if (!data) { give(new Error('files')); return; }
          const wait = () => {
            if (settled) return;
            if (data.loading > 0) { setTimeout(wait, 50); return; }
            settled = true;
            clearTimeout(timer);
            try {
              const model = new PIXI.Live2D(data);
              // Моргание: в игре его включает команда плагина в событии, у нас событий нет — включаем всегда, как моргала модель в
              // галерее и раньше (группа EyeBlink модели; нет группы — ничего не меняется)
              try { model.animation.setAutoEyeBlink(true, {}); } catch (e) { /* без моргания */ }
              breathe(model);
              const ci = model.model.canvasinfo;
              ok({ model, data, loader: Ld, w: ci.CanvasWidth, h: ci.CanvasHeight });
            } catch (e) { release(); bad(new Error('files')); }
          };
          wait();
        });
      } catch (e) { give(e); }
    });
  }

  // Дыхание для pl2d. В самой игре такая модель не дышит: у рисовальщика плагина дыхания нет. Дышала она в галерее у прежнего
  // проигрывателя (pixi-live2d-display в странице библиотеки), и дышат модели игр с pld — их сборка делает это сама. Без дыхания поза
  // без движения стоит как картинка; оставляем, как было в галерее, — те же стандартные параметры и формула (CubismBreath: смещение +
  // размах × sin, вес 0,5). Прибавляем после движений и выражений, до физики (applyDirection): так за дыханием идут и волосы. Когда
  // кадр посчитан (update), прибавку снимаем — дыхание не копится, даже если версия плагина не возвращает параметры к значениям
  // движений в начале кадра. Нет таких параметров у модели — ничего не меняется
  const BREATH = [['ParamAngleX', 0, 15, 6.5345], ['ParamAngleY', 0, 8, 3.5345], ['ParamAngleZ', 0, 10, 5.5345], ['ParamBodyAngleX', 0, 4, 15.5345], ['ParamBreath', 0.5, 0.5, 3.2345]];
  function breathe(model) {
    const p = model.model && model.model.parameters;
    if (!p || !p.ids || !p.values || typeof model.applyDirection !== 'function' || typeof model.update !== 'function') return;
    const list = BREATH.map(([id, off, peak, cycle]) => [p.ids.indexOf(id), off, peak, cycle]).filter((x) => x[0] >= 0);
    if (!list.length) return;
    let t = 0;
    let added = null;
    const direction = model.applyDirection;
    model.applyDirection = function (delta) {
      direction.call(this, delta);
      t += num(delta, 0);
      added = list.map(([i, off, peak, cycle]) => {
        const v = (off + peak * Math.sin((2 * Math.PI * t) / cycle)) * 0.5;
        p.values[i] += v;
        return v;
      });
    };
    const update = model.update;
    model.update = function (...args) {
      try { return update.apply(this, args); } finally {
        if (added) list.forEach(([i], k) => { p.values[i] -= added[k]; });
        added = null;
      }
    };
  }

  // Модель альбома или слоя сцены: { model, w, h, … } — w, h — холст модели из редактора (его вписываем целиком)
  function open(set) {
    if (!set) return Promise.reject(new Error('files'));
    if (me.latest && num(set.moc, 0) > me.latest) return Promise.reject(new Error('version'));
    const job = me.driver === 'pld' ? openPld(set) : openPl2d(set);
    return job.then((x) => {
      x.set = set;
      x.model.visible = false;
      me.app.stage.addChild(x.model);
      return x;
    });
  }
  function destroy(x) {
    if (!x) return;
    x.gone = true;
    try { if (x.onFinish) x.mm.off('motionFinish', x.onFinish); } catch (e) { /* уже снят */ }
    try { if (x.model.parent) x.model.parent.removeChild(x.model); } catch (e) { /* уже убрана */ }
    try { x.model.destroy(me.driver === 'pld' ? { children: true, texture: true, baseTexture: true } : { children: true }); } catch (e) { /* то же */ }
    if (x.data) for (const t of x.data.Textures || []) { try { t.destroy(true); } catch (e) { /* освобождена */ } }
    try { if (x.loader) x.loader.reset(); } catch (e) { /* то же */ }
  }

  // Имя движения для pl2d: [имя, группа, номер] в оглавлении → Name из model3.json (или «группа01», как называет плагин). Плагин ищет
  // движение по имени или имени файла и берёт первое: при повторе имени в разных группах берём имя файла, если оно своё
  function plName(x, mo) {
    const m = x.data.Motions && x.data.Motions[mo[1]] && x.data.Motions[mo[1]][mo[2]];
    if (!m) return '';
    const all = x.model.animation.motions;
    const count = (n) => all.filter((y) => y.name === n || y.baseName === n).length;
    if (m.Name && count(m.Name) <= 1) return m.Name;
    if (m.BaseName && count(m.BaseName) === 1) return m.BaseName;
    return m.Name || m.BaseName || '';
  }
  const motionOf = (set, name) => (Array.isArray(set.motions) ? set.motions.find((m) => Array.isArray(m) && m[0] === name) : null);

  // Выражение: имя или номер в списке модели; null — без выражения. Запуск движения сбрасывает выражение (pld), поэтому после
  // него ставится заново
  function express(x, exp) {
    const exps = Array.isArray(x.set.exps) ? x.set.exps : [];
    const i = typeof exp === 'number' ? exp : typeof exp === 'string' && exp ? exps.indexOf(exp) : -1;
    if (me.driver === 'pld') {
      if (i >= 0) return x.model.expression(i).catch(() => {});
      try { const em = x.mm.expressionManager; if (em) em.resetExpression(); } catch (e) { /* без выражений */ }
      return undefined;
    }
    const d = x.model.direction;
    if (!d) return undefined;
    if (i >= 0 && exps[i]) d.setExpression(exps[i]);
    else d.clearExpression();
    return undefined;
  }

  // Скорость модели: своя у слоя (ts) × общая. pld обновляем сами с этим множителем (tick); pl2d время берёт сам — через setTimeScale
  function looksSpeed(x, ts) {
    x.k = num(ts, 1) * me.speed;
    if (me.driver === 'pl2d') { try { x.model.animation.setTimeScale(x.k); } catch (e) { /* без движений */ } }
  }

  // Движения цепочкой: list — [имя, группа, номер]; первое играет, остальные — следом; повтор — только у последнего. queue — дописать
  // к тому, что играет (текущий круг доигрывается); иначе — заново
  function play(x, list, loop, queue, exp) {
    if (me.driver === 'pld') {
      if (!list.length) { x.run = (x.run || 0) + 1; x.queue = []; try { x.mm.stopAllMotions(); } catch (e) { /* стоит */ } express(x, exp); return; }
      if (queue && x.mm.isFinished && !x.mm.isFinished()) {
        if (x.cur) x.cur.setIsLoop(false);
        x.queue = [...(x.queue || []), ...list];
        x.qloop = loop;
        x.exp = exp;
        return;
      }
      x.qloop = loop;
      startPld(x, list, exp);
      return;
    }
    const names = list.map((mo) => plName(x, mo)).filter(Boolean);
    const A = x.model.animation;
    if (!names.length) { try { A.clearAnimation(0); } catch (e) { /* стоит */ } express(x, exp); return; }
    const track = A.tracks[0];
    const busy = queue && track && track.active;
    names.forEach((n, i) => {
      const last = i === names.length - 1;
      try {
        const entry = busy || i > 0 ? A.addAnimation(0, n, last && loop) : A.setAnimation(0, n, names.length === 1 && loop);
        if (entry && x.ats && x.ats[i]) entry.timeScale = x.ats[i];
      } catch (e) { /* такого движения нет — следующее */ }
    });
    express(x, exp);
  }
  async function startPld(x, list, exp) {
    const mine = x.run = (x.run || 0) + 1;
    const [, group, i] = list[0];
    x.queue = list.slice(1);
    x.exp = exp;
    const motion = await x.mm.loadMotion(group, i).catch(() => null);
    if (x.gone || mine !== x.run || !motion) return;
    motion.setIsLoop(!x.queue.length && x.qloop);
    x.cur = motion;
    await x.model.motion(group, i, me.L.MotionPriority.FORCE).catch(() => {});
    if (!x.gone && mine === x.run) await express(x, x.exp);
  }
  function watchFinish(x) {
    if (me.driver !== 'pld' || !x.mm || typeof x.mm.on !== 'function') return;
    x.onFinish = () => { if (!x.gone && x.queue && x.queue.length) startPld(x, x.queue, x.exp); };
    x.mm.on('motionFinish', x.onFinish);
  }

  // Кадр: переезд слоёв (pos с dur в игре), потом обновление моделей. pld — со своим временем (скорость), pl2d время берёт сам
  function tick() {
    const now = performance.now();
    const dt = Math.min(100, now - me.last);
    me.last = now;
    const all = me.mode === 'view' ? (me.view ? [me.view] : []) : [...me.layers.values()];
    for (const x of all) {
      if (x.mv && x.target) {
        const t = Math.min(1, (now - x.mv.t0) / x.mv.ms);
        x.model.position.set(x.mv.x + (x.target[0] - x.mv.x) * t, x.mv.y + (x.target[1] - x.mv.y) * t);
        if (t >= 1) x.mv = null;
      }
      try {
        if (me.driver === 'pld') x.model.update(dt * (x.k == null ? me.speed : x.k));
        else x.model.update();
      } catch (e) { /* кадр пропускаем */ }
    }
  }

  // Место модели: anchor — доля холста модели, что встаёт в точку (0 — левый верхний угол, 0,5 — центр). У pl2d якоря у контейнера нет —
  // та же точка через pivot
  function put(x, ax, px, py, sx, sy) {
    if (me.driver === 'pld') x.model.anchor.set(ax, ax);
    else x.model.pivot.set(x.w * ax, x.h * ax);
    x.model.scale.set(sx, sy);
    x.target = [px, py];
    if (!x.mv) x.model.position.set(px, py);
  }

  // ---- Просмотр альбома: одно движение, по центру и целиком ----

  function placeView() {
    const x = me.view;
    if (!x || !me.app || !x.w || !x.h) return;
    const W = window.innerWidth, H = window.innerHeight;
    if (!W || !H) return;
    me.app.renderer.resize(W, H);
    const k = Math.min(W / x.w, H / x.h) * FIT;
    put(x, 0.5, W / 2, H / 2, k, k);
    x.model.visible = true;
  }

  // Движение сменили, пока модель грузилась, — играет последнее попросившее
  function showView(want) {
    const before = me.want;
    me.want = want;
    if (!me.viewOpen) me.viewOpen = open(me.sets[0]);
    me.viewShown = me.viewOpen.then((x) => {
      if (kit.failed) return false;
      if (!me.view) { me.view = x; watchFinish(x); placeView(); looksSpeed(x, 1); }
      const w = me.want;
      const fresh = x.played !== true || !before || before.anim !== w.anim || before.loop !== w.loop;
      x.played = true;
      if (fresh) {
        const mo = motionOf(x.set, w.anim);
        play(x, mo && mo[2] >= 0 ? [mo] : [], w.loop, false, w.exp);
      } else express(x, w.exp);
      return true;
    }, (e) => { fail(e && e.message === 'version' ? 'version' : 'files'); return false; });
  }

  async function snap(id, after) {
    let url = null;
    try {
      if (me.mode === 'view' && me.viewShown && (await me.viewShown)) {
        await new Promise((ok) => setTimeout(ok, Math.max(0, Math.min(num(after, 1500), 10000))));
        if (!kit.failed) url = kit.snapshot(me.app);
      }
    } catch (e) { url = null; }
    post({ t: 'snap', id, url });
  }

  // ---- Модели в плеере сцены: слои sync(слои, прыжок), как SceneLive2D до рамки ----

  // Место каждой модели: игровые пиксели (at) → сцена, как у картинки (она вписана в сцену по contain, её прямоугольник в игре — rect;
  // без картинки — весь экран игры). c — at задаёт центр модели (Live2DInterfaceMZ), иначе левый верхний угол холста (PictureLive2D)
  function layout() {
    const app = me.app;
    if (!app) return;
    const W = window.innerWidth, H = window.innerHeight;
    if (!W || !H) return;
    const scr = app.renderer.screen;
    if (!scr || scr.width !== W || scr.height !== H) app.renderer.resize(W, H);
    const sc = me.screen;
    const r = me.rect || [0, 0, num(sc && sc.w, 816) || 816, num(sc && sc.h, 624) || 624];
    for (const x of me.layers.values()) {
      if (!x.w || !x.h) continue;
      const at = x.step.at;
      let ax = x.step.c ? 0.5 : 0;
      let px = 0, py = 0, sx = 1, sy = 1;
      let placed = false;
      if (Array.isArray(at) && r[2] > 0 && r[3] > 0) {
        const k = Math.min(W / r[2], H / r[3]);
        px = (W - r[2] * k) / 2 + (num(at[0], 0) - r[0]) * k;
        py = (H - r[3] * k) / 2 + (num(at[1], 0) - r[1]) * k;
        sx = num(at[2], 1) * k;
        sy = num(at[3], 1) * k;
        const w = x.w * Math.abs(sx), h = x.h * Math.abs(sy);
        const x0 = px - ax * w, y0 = py - ax * h;
        const inside = Math.max(0, Math.min(x0 + w, W) - Math.max(x0, 0)) * Math.max(0, Math.min(y0 + h, H) - Math.max(y0, 0));
        placed = w * h > 0 && inside / (w * h) >= PIC_SHARE;
      }
      if (!placed) {
        sx = sy = Math.min(W / x.w, H / x.h) * FIT;
        ax = 0.5;
        px = W / 2;
        py = H / 2;
      }
      put(x, ax, px, py, sx, sy);
      x.model.visible = !x.step.hide;
    }
  }

  function removeLayer(id) {
    const x = me.layers.get(id);
    if (!x) return;
    destroy(x);
    me.layers.delete(id);
  }

  // Слои плеера → холст. Ответ synced — когда нужные модели загружены (или не открылись); новый вызов отменяет старый
  function sync(token, map, jump) {
    me.token = token;
    const job = async () => {
      if (token !== me.token) return;
      try {
        let want = new Map(map);
        if (coarse() && want.size > 1) want = new Map([[...want][want.size - 1]]);
        for (const id of [...me.layers.keys()]) if (!want.has(id)) removeLayer(id);
        for (const [id, step] of want) {
          let x = me.layers.get(id);
          if (x && x.step.s !== step.s) { removeLayer(id); x = null; }
          if (!x) {
            x = await open(me.sets[step.s]).catch(() => null);
            if (!x) continue;
            if (token !== me.token || kit.failed) { destroy(x); return; }
            x.step = step;
            watchFinish(x);
            me.layers.set(id, x);
          }
          // Переезд за d кадров игры: едет из прежнего места, если оно было и это не прыжок
          const moved = Array.isArray(x.step.at) && Array.isArray(step.at) && (x.step.at[0] !== step.at[0] || x.step.at[1] !== step.at[1]) && x.key;
          x.mv = !jump && step.d && moved ? { x: x.model.x, y: x.model.y, t0: performance.now(), ms: (num(step.d, 0) * 1000) / 60 / (me.speed || 1) } : null;
          const key = `${step.s}:${step.t}`;
          const expChanged = x.step.e !== step.e;
          x.step = step;
          x.ats = Array.isArray(step.ats) ? step.ats : [];
          looksSpeed(x, step.ts);
          if (x.key !== key) {
            x.key = key;
            const list = (Array.isArray(step.a) ? step.a : []).map((n) => motionOf(x.set, n)).filter((mo) => mo && mo[2] >= 0);
            play(x, list, !!step.loop, !jump && !!step.q, step.e || null);
          } else if (expChanged) express(x, step.e || null);
          x.model.alpha = num(step.op, 255) / 255;
        }
        layout();
      } catch (e) { /* сбой одного шага — модели остаются, какими были */ } finally {
        if (token === me.token) post({ t: 'synced', token });
      }
    };
    me.chain = me.chain.then(job, job);
  }

  // Подгрузка заранее без разбора в память: описание модели попадает в кэш браузера (файлы игры отдаются надолго)
  function warm(i) {
    const set = me.sets[i];
    if (!set || me.warmed.has(i)) return;
    me.warmed.add(i);
    fetch(kit.url(set.model)).catch(() => {});
  }

  function setSpeed(k) {
    me.speed = k;
    if (me.mode === 'view') { if (me.view) looksSpeed(me.view, 1); return; }
    for (const x of me.layers.values()) looksSpeed(x, x.step.ts);
  }

  kit.serve({
    init,
    sync(token, map, jump) {
      if (me.mode !== 'scene') { post({ t: 'synced', token }); return; }
      sync(token, map, jump);
    },
    snap,
    command(m) {
      if (m.t === 'view' && me.mode === 'view' && typeof m.anim === 'string') showView({ anim: m.anim, loop: m.loop !== false, exp: num(m.exp, -1) });
      else if (m.t === 'speed') setSpeed(num(m.k, 1));
      else if (m.t === 'place' && me.mode === 'scene') {
        me.rect = Array.isArray(m.rect) ? m.rect : null;
        if (m.screen && typeof m.screen === 'object') me.screen = m.screen;
        layout();
      } else if (m.t === 'warm' && me.mode === 'scene' && Number.isSafeInteger(m.i)) warm(m.i);
    },
  });
})();
