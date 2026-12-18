// Проигрыватель Spine в рамке на адресе игр (страница /rig/spine.html, routes/rigFrame.js). Набор играет pixi-spine самой игры:
// своего рантайма Spine библиотека не везёт — у него не открытая лицензия (services/spineRuntime.js). Страница стоит рядом
// с файлами игры, на её адресе: код игры работает здесь, как в самой игре, и не видит ни входа, ни API библиотеки.
// Рантайм — игры (spineRuntime.js) или загруженный владельцем (services/rigLibs.js, скрипты { lib: sha256 }).
// Библиотека (frontend rigFrame.js) говорит с рамкой сообщениями:
//   в рамку:  init {mode: view|scene, base, lib, runtime, sets, used, speed, dpr, anim, rect}, view {anim}, speed {k}, snap {id, after},
//             sync {token, map, jump}, place {rect}, warm {i}
//   из рамки: ready {pixi}, synced {token}, snap {id, url}, fail {why: runtime|version|files|webgl}
// Принимаем только от родителя и только с адреса из ?from=, отвечаем только туда же. Сама рамка умеет только рисовать
(function () {
  'use strict';
  // Общее у рамок (rig.js): адрес родителя, адреса файлов, загрузка скриптов, снимок, разбор команд
  const kit = window.rigKit;
  if (!kit) return;
  const { post, num } = kit;

  const SAMPLES_VIEW = 24;    // отсчётов анимации для границ в просмотре альбома: рука, вылетающая за край, не обрежется
  const SAMPLES_SCENE = 12;   // то же для врезки в сцене (граница — объединение всех анимаций набора в сцене)
  const FIT = 0.96;           // доля окна, которую занимает скелет в режиме «вписать»
  const PIC_SHARE = 0.5;      // какая часть врезки должна быть на сцене, чтобы класть её по месту картинки; иначе — вписать
  const LOAD_MS = 30000;      // набор не загрузился за это время — не откроется

  const me = {
    mode: '', reads: [], sets: [], used: {}, speed: 1, rect: null, PIXI: null, NS: null, app: null,
    loaded: new Map(), layers: new Map(), warmed: new Set(), token: 0, view: null, viewBounds: null, viewShown: null, seq: 0,
  };
  const fail = (why) => kit.fail(why);
  const { clean, url } = kit;
  const minorOf = (v) => (/^(\d+\.\d+)/.exec(String(v || '')) || [])[1] || '';

  async function init(m) {
    me.mode = m.mode === 'scene' ? 'scene' : 'view';
    // База — папка игры на этом же адресе: «/g/<ключ>/<игра>/» (или «/<игра>/» без отдельного адреса игр); lib — загруженное владельцем
    if (!kit.setPlaces(m)) return fail('runtime');
    const run = m.runtime && typeof m.runtime === 'object' ? m.runtime : null;
    if (!run || !Array.isArray(run.scripts) || !run.scripts.length || run.scripts.some((s) => !kit.scriptUrl(s))) return fail('runtime');
    me.reads = Array.isArray(run.reads) ? run.reads.filter((x) => typeof x === 'string') : [];
    me.sets = Array.isArray(m.sets) ? m.sets.filter((x) => x && typeof x === 'object') : [];
    me.used = m.used && typeof m.used === 'object' ? m.used : {};
    me.speed = num(m.speed, 1);
    me.rect = Array.isArray(m.rect) ? m.rect : null;
    try {
      await kit.loadScripts(run.scripts, (s) => { if (run.plugin && typeof s === 'string' && /(^|\/)plugins\.js$/i.test(s)) kit.setParams(String(run.plugin)); });
    } catch (e) { return fail('runtime'); }
    // Ошибка в конце плагина не мешает: важно, что PIXI.spine к этому времени есть
    const PIXI = window.PIXI;
    const NS = PIXI && PIXI.spine;
    if (!NS || typeof NS.Spine !== 'function' || !(PIXI.Loader || (PIXI.loaders && PIXI.loaders.Loader))) return fail('runtime');
    me.PIXI = PIXI;
    me.NS = NS;
    const dpr = Math.min(num(m.dpr, 0) || window.devicePixelRatio || 1, me.mode === 'scene' ? 2 : 3);
    me.app = kit.makeApp(PIXI, dpr, me.mode === 'view' || dpr < 2);
    if (!me.app) return fail('webgl');
    window.addEventListener('resize', () => (me.mode === 'view' ? placeView() : layout()));
    post({ t: 'ready', pixi: String(PIXI.VERSION || '') });
    if (me.mode === 'view' && typeof m.anim === 'string') showView(m.anim);
  }

  // Набор так же, как его открывают плагины игр: загрузчик PIXI с промежуточным звеном pixi-spine (атлас по metadata) → spineData.
  // Версию, которую рантайм не читает (по его коду, spineRuntime.readsOf), не открываем вовсе
  function loadSet(sp) {
    const v = minorOf(sp.version);
    if (me.reads.length && v && me.reads.indexOf(v) < 0) return Promise.reject(new Error('version'));
    return new Promise((ok, bad) => {
      const PIXI = me.PIXI;
      const L = new (PIXI.Loader || PIXI.loaders.Loader)();
      const name = `rig${++me.seq}`;
      const timer = setTimeout(() => bad(new Error('files')), LOAD_MS);
      try {
        L.add(name, url(sp.skeleton), { metadata: { spineAtlasFile: url(sp.atlas) }, xhrType: 'json' });
        L.load((loader, res) => {
          clearTimeout(timer);
          const r = res && res[name];
          if (r && r.spineData) ok({ data: r.spineData, atlas: r.spineAtlas || null, loader: L });
          else bad(new Error('files'));
        });
      } catch (e) { clearTimeout(timer); bad(e); }
    });
  }
  const dispose = (s) => {
    try { if (s && s.atlas) s.atlas.dispose(); } catch (e) { /* уже освобождён */ }
    try { if (s && s.loader) s.loader.reset(); } catch (e) { /* то же */ }
  };

  // Набор по номеру: файлы читаем один раз. В сцене граница «вписать» — объединение всех анимаций, что сцена на нём играет
  function getSet(i) {
    let p = me.loaded.get(i);
    if (p) return p;
    const sp = me.sets[i];
    p = (sp ? loadSet(sp) : Promise.reject(new Error('files'))).then((s) => {
      if (me.mode !== 'scene') return s;
      const data = s.data;
      const used = Array.isArray(me.used[i]) ? me.used[i] : [];
      const tmp = new me.NS.Spine(data);
      tmp.autoUpdate = false;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const n of used) {
        const a = data.findAnimation(n);
        if (!a) continue;
        tmp.state.clearTracks();
        tmp.skeleton.setToSetupPose();
        tmp.state.setAnimation(0, n, true);
        for (let k = 0; k < SAMPLES_SCENE; k++) {
          tmp.update(a.duration / SAMPLES_SCENE || 0);
          const b = tmp.getLocalBounds();
          if (!b.width || !b.height) continue;
          x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.width); y1 = Math.max(y1, b.y + b.height);
        }
      }
      if (!(x1 > x0)) { tmp.state.clearTracks(); tmp.skeleton.setToSetupPose(); tmp.update(0); const b = tmp.getLocalBounds(); x0 = b.x; y0 = b.y; x1 = b.x + b.width; y1 = b.y + b.height; }
      try { tmp.destroy({ children: true }); } catch (e) { /* временный — не жалко */ }
      s.fit = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
      return s;
    });
    me.loaded.set(i, p);
    return p;
  }

  // ---- Просмотр альбома: одна анимация по кругу, по центру и целиком ----

  // Запуск анимации anim с нуля и прямоугольник вокруг всех её отсчётов; нет такой анимации — undefined, ничего не тронуто
  function playSpine(spine, anim) {
    const animation = spine.skeleton.data.findAnimation(anim);
    if (!animation) return undefined;
    spine.scale.set(1);
    spine.position.set(0, 0);
    spine.state.clearTracks();
    spine.skeleton.setToSetupPose();
    spine.state.setAnimation(0, anim, true);
    const scale = spine.state.timeScale;
    spine.state.timeScale = 1;
    spine.autoUpdate = false;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < SAMPLES_VIEW; i++) {
      spine.update(animation.duration / SAMPLES_VIEW || 0);
      const b = spine.getLocalBounds();
      if (!b.width || !b.height) continue;
      x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.width); y1 = Math.max(y1, b.y + b.height);
    }
    spine.state.clearTracks();
    spine.skeleton.setToSetupPose();
    spine.state.setAnimation(0, anim, true);
    spine.update(0);
    spine.autoUpdate = true;
    spine.state.timeScale = scale;
    if (x1 > x0) return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    const b = spine.getLocalBounds();
    return { x: b.x, y: b.y, width: b.width, height: b.height };
  }

  function placeView() {
    const b = me.viewBounds;
    const spine = me.view;
    if (!spine || !b || !b.width || !b.height || !me.app) return;
    const w = window.innerWidth, h = window.innerHeight;
    if (!w || !h) return;
    me.app.renderer.resize(w, h);
    const k = Math.min(w / b.width, h / b.height) * FIT;
    spine.scale.set(k);
    spine.x = w / 2 - (b.x + b.width / 2) * k;
    spine.y = h / 2 - (b.y + b.height / 2) * k;
  }

  // Анимацию сменили, пока набор грузился, — играет последняя попросившая
  function showView(anim) {
    me.wantView = anim;
    me.viewShown = getSet(0).then((s) => {
      if (kit.failed) return false;
      if (!me.view) {
        me.view = new me.NS.Spine(s.data);
        me.app.stage.addChild(me.view);
        me.view.state.timeScale = me.speed;
      }
      const b = playSpine(me.view, me.wantView);
      if (b) { me.viewBounds = b; placeView(); }
      return true;
    }, (e) => { fail(e && e.message === 'version' ? 'version' : 'files'); return false; });
  }

  async function snap(id, after) {
    let url = null;
    try {
      if (me.mode === 'view' && me.viewShown && (await me.viewShown)) {
        await new Promise((ok) => setTimeout(ok, Math.max(0, Math.min(num(after, 700), 10000))));
        if (!kit.failed) url = kit.snapshot(me.app);
      }
    } catch (e) { url = null; }
    post({ t: 'snap', id, url });
  }

  // ---- Врезки в плеере сцены: слои sync(слои, прыжок), как SceneSpine до рамки ----

  // Положение и размер каждого слоя: по месту картинки на экране игры (at → rect показанной картинки) или вписано
  function layout() {
    const app = me.app;
    if (!app) return;
    const W = window.innerWidth, H = window.innerHeight;
    if (!W || !H) return;
    const scr = app.renderer.screen;
    if (!scr || scr.width !== W || scr.height !== H) app.renderer.resize(W, H);
    const r = me.rect;
    for (const L of me.layers.values()) {
      const b = L.set.fit;
      if (!b || !b.width || !b.height) continue;
      const at = L.step.at;
      let pic = false;
      let px = 0, py = 0, sx = 1, sy = 1;
      if (Array.isArray(at) && r && r[2] > 0 && r[3] > 0) {
        // Картинка сидит в сцене по contain: её прямоугольник в игре r вписан в сцену, масштаб k — пикселей сцены на пиксель игры
        const k = Math.min(W / r[2], H / r[3]);
        px = (W - r[2] * k) / 2 + (at[0] - r[0]) * k;
        py = (H - r[3] * k) / 2 + (at[1] - r[1]) * k;
        sx = at[2] * k;
        sy = at[3] * k;
        const x0 = px + Math.min(b.x * sx, (b.x + b.width) * sx), x1 = px + Math.max(b.x * sx, (b.x + b.width) * sx);
        const y0 = py + Math.min(b.y * sy, (b.y + b.height) * sy), y1 = py + Math.max(b.y * sy, (b.y + b.height) * sy);
        const inside = Math.max(0, Math.min(x1, W) - Math.max(x0, 0)) * Math.max(0, Math.min(y1, H) - Math.max(y0, 0));
        pic = (x1 - x0) * (y1 - y0) > 0 && inside / ((x1 - x0) * (y1 - y0)) >= PIC_SHARE;
      }
      if (!pic) {
        const k = Math.min(W / b.width, H / b.height) * FIT;
        sx = k;
        sy = k;
        px = W / 2 - (b.x + b.width / 2) * k;
        py = H / 2 - (b.y + b.height / 2) * k;
      }
      L.spine.position.set(px, py);
      L.spine.scale.set(sx, sy);
    }
  }

  // Слою — анимации шага: список с очередью (q) или заново; скин, скорость, прозрачность, скрытие
  function play(L, step, jump) {
    const spine = L.spine;
    const data = spine.skeleton.data;
    let names = (Array.isArray(step.a) ? step.a : []).filter((n) => data.findAnimation(n));
    let loop = !!step.loop;
    // Имени нет в скелете — играет первая анимация по кругу
    if (!names.length) { if (!data.animations.length) return; names = [data.animations[0].name]; loop = true; }
    if (Array.isArray(step.skin) && step.skin.length) {
      try {
        // Класс скина — у рантайма игры (у сборок разных веток он лежит по-разному), иначе — у скинов самого скелета
        const Skin = (me.NS.core || me.NS).Skin || (data.skins[0] && data.skins[0].constructor);
        const skin = typeof Skin === 'function' ? new Skin('scene') : null;
        if (skin && typeof skin.addSkin === 'function') {
          for (const n of step.skin) { const one = data.findSkin(n); if (one) skin.addSkin(one); }
          spine.skeleton.setSkin(skin);
        } else spine.skeleton.setSkinByName(step.skin[0]);
        spine.skeleton.setSlotsToSetupPose();
      } catch (e) { /* скина нет — остаётся прежний */ }
    }
    const ats = Array.isArray(step.ats) ? step.ats : [];
    const last = names.length - 1;
    // Очередь (q): текущий круг доигрывается, дальше идут новые анимации; при прыжке (назад) — сразу и без очереди
    const cur = spine.state.tracks[0];
    const queued = !jump && step.q && cur;
    if (queued) cur.loop = false;
    names.forEach((n, i) => {
      const entry = queued || i > 0 ? spine.state.addAnimation(0, n, i === last && loop, 0) : spine.state.setAnimation(0, n, names.length === 1 && loop);
      if (entry && ats[i]) entry.timeScale = ats[i];
    });
    looks(L, step);
  }
  const looks = (L, step) => {
    L.spine.state.timeScale = num(step.ts, 1) * me.speed;
    L.spine.alpha = num(step.op, 255) / 255;
    L.spine.visible = !step.hide;
  };

  function removeLayer(id) {
    const L = me.layers.get(id);
    if (!L) return;
    try { if (L.spine.parent) L.spine.parent.removeChild(L.spine); L.spine.destroy({ children: true }); } catch (e) { /* уже убран */ }
    me.layers.delete(id);
  }

  // Слои плеера → холст. Ответ synced — когда нужные наборы загружены (или не открылись); новый вызов отменяет старый
  async function sync(token, map, jump) {
    me.token = token;
    try {
      const want = new Map(map);
      for (const id of [...me.layers.keys()]) if (!want.has(id)) removeLayer(id);
      const sets = new Map();
      for (const step of want.values()) if (!sets.has(step.s)) sets.set(step.s, await getSet(step.s).catch(() => null));
      if (token !== me.token || kit.failed) return;
      for (const [id, step] of want) {
        const set = sets.get(step.s);
        let L = me.layers.get(id);
        if (L && L.step.s !== step.s) { removeLayer(id); L = null; }
        if (!set) continue;
        if (!L) {
          L = { spine: new me.NS.Spine(set.data), set, step, key: '' };
          me.app.stage.addChild(L.spine);
          me.layers.set(id, L);
        }
        const key = `${step.s}:${step.t}`;
        L.step = step;
        // Тот же запуск: меняются только скорость, прозрачность и скрытие
        if (L.key !== key) { L.key = key; play(L, step, jump); } else looks(L, step);
      }
      layout();
      // Набор, на котором слоёв не осталось, освобождаем: на телефоне большие атласы по нескольку страниц
      const inUse = new Set([...me.layers.values()].map((L) => L.step.s));
      for (const [i, p] of [...me.loaded]) {
        if (inUse.has(i)) continue;
        me.loaded.delete(i);
        p.then(dispose, () => {});
      }
    } catch (e) { /* сбой одного шага — врезка остаётся, какой была */ } finally {
      if (token === me.token) post({ t: 'synced', token });
    }
  }

  // Подгрузка заранее без разбора в память: адреса попадают в кэш браузера (файлы игры отдаются надолго)
  function warm(i) {
    const sp = me.sets[i];
    if (!sp || me.loaded.has(i) || me.warmed.has(i)) return;
    me.warmed.add(i);
    for (const rel of [sp.atlas, sp.skeleton, ...(Array.isArray(sp.pages) ? sp.pages : [])]) if (clean(rel)) fetch(url(rel)).catch(() => {});
  }

  function setSpeed(k) {
    me.speed = k;
    if (me.mode === 'view') { if (me.view) me.view.state.timeScale = k; return; }
    for (const L of me.layers.values()) L.spine.state.timeScale = num(L.step.ts, 1) * k;
  }

  kit.serve({
    init,
    sync(token, map, jump) {
      if (me.mode !== 'scene') { post({ t: 'synced', token }); return; }
      sync(token, map, jump);
    },
    snap,
    command(m) {
      if (m.t === 'view' && me.mode === 'view' && typeof m.anim === 'string') showView(m.anim);
      else if (m.t === 'speed') setSpeed(num(m.k, 1));
      else if (m.t === 'place' && me.mode === 'scene') { me.rect = Array.isArray(m.rect) ? m.rect : null; layout(); }
      else if (m.t === 'warm' && me.mode === 'scene' && Number.isSafeInteger(m.i)) warm(m.i);
    },
  });
})();
