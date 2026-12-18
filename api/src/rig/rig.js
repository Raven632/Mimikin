// Общее у рамок проигрывателей на адресе игр (страницы /rig/spine.html и /rig/live2d.html, routes/rigFrame.js): откуда принимать
// команды, куда отвечать, где файлы игры и загруженные владельцем, загрузка скриптов по порядку, параметры плагина игры, снимок кадра
// и разбор команд. Сами проигрыватели — spine.js и live2d.js; им этот файл даёт window.rigKit.
// Принимаем только от родителя и только с адреса из ?from=, отвечаем только туда же. Сама рамка умеет только рисовать
(function () {
  'use strict';
  window.rigKit = null;
  let from = '';
  try { from = new URL(new URLSearchParams(location.search).get('from') || '').origin; } catch (e) { from = ''; }
  if (!from || from === 'null' || window.parent === window) return;
  const post = (m) => { try { window.parent.postMessage(m, from); } catch (e) { /* родитель ушёл */ } };
  const num = (x, d) => (typeof x === 'number' && isFinite(x) ? x : d);

  // Путь файла игры от её папки: только вниз, без адресов сайтов. Каждая часть — в кодировке адреса (имена бывают японские)
  const clean = (rel) => {
    const s = String(rel || '').replace(/\\/g, '/');
    if (!s || s.startsWith('/') || /^[a-z]+:/i.test(s) || s.split('/').some((x) => x === '..' || x === '.')) return '';
    return s;
  };
  const enc = (rel) => clean(rel).split('/').map(encodeURIComponent).join('/');
  // Папка на этом же адресе: «/g/<ключ>/<игра>/» (файлы игры), «/rig/lib/…/» (загруженное владельцем), «/rig/tex/…/» (ужатые текстуры)
  const folder = (x, head) => {
    const s = String(x || '');
    return head.test(s) && s.endsWith('/') && !s.split('/').includes('..') ? s : '';
  };

  const kit = {
    from, post, num, clean, base: '', lib: '', tex: '', failed: false,
    // Адреса из init. Без папки игры рамка не играет; lib и tex бывают не у всех
    setPlaces(m) {
      kit.base = folder(m.base, /^\/[^/]/);
      kit.lib = folder(m.lib, /^\/rig\/lib\/[^/]+\/[^/]+\/$/);
      kit.tex = folder(m.tex, /^\/rig\/tex\/[^/]+\/[^/]+\/$/);
      return !!kit.base;
    },
    url: (rel) => kit.base + enc(rel),
    // Ужатая копия текстуры (сервер игр, live2dFile): только листы из оглавления игры
    texUrl: (rel, side) => (kit.tex && side ? `${kit.tex}${enc(rel)}?max=${side}` : kit.url(rel)),
    // Скрипт: путь в папке игры или { lib: sha256 } — файл, загруженный владельцем. Чужое — ''
    scriptUrl(s) {
      if (typeof s === 'string') return clean(s) && /\.js$/i.test(s) ? kit.url(s) : '';
      if (s && typeof s === 'object' && typeof s.lib === 'string' && /^[0-9a-f]{64}$/.test(s.lib) && kit.lib) return `${kit.lib}${s.lib}.js`;
      return '';
    },
    // Скрипты — по одному и по порядку, как их грузит сама игра. after(s) — после каждого (параметры плагина после plugins.js)
    async loadScripts(list, after) {
      const urls = (Array.isArray(list) ? list : []).map((s) => kit.scriptUrl(s));
      if (!urls.length || urls.some((u) => !u)) throw new Error('runtime');
      for (const [i, src] of urls.entries()) {
        await new Promise((ok, bad) => {
          const el = document.createElement('script');
          el.src = src;
          el.async = false;
          el.onload = () => ok();
          el.onerror = () => bad(new Error('script'));
          document.head.appendChild(el);
        });
        if (after) after(list[i]);
      }
    },
    // Плагину нужны его параметры: в игре их ставит main.js из $plugins (PluginManager.setup). Здесь — только этому плагину,
    // остальные плагины игры не грузим. empty — параметры-списки, которым ставим «[]»: иначе плагин начал бы грузить всё сам
    setParams(name, empty) {
      try {
        const list = window.$plugins;
        const e = Array.isArray(list) && list.find((x) => x && x.name === name);
        const PM = window.PluginManager;
        if (!PM || typeof PM.setParameters !== 'function') return;
        if (!e && !(empty && empty.length)) return;
        const p = Object.assign({}, (e && e.parameters) || {});
        for (const k of empty || []) p[k] = '[]';
        PM.setParameters(e ? e.name : name, p);
      } catch (e) { /* без параметров — плагин возьмёт свои по умолчанию */ }
    },
    fail(why) {
      if (kit.failed) return;
      kit.failed = true;
      post({ t: 'fail', why });
    },
    // Кадр → JPEG 320 px в ширину. Сразу после render буфер WebGL ещё цел — его можно скопировать без preserveDrawingBuffer. Пустой
    // кадр и почти чёрный (движение гасит свет) — null: такой кадр не должен стать обложкой
    snapshot(app) {
      if (!app || !app.view.width || !app.view.height) return null;
      app.renderer.render(app.stage);
      const c = document.createElement('canvas');
      c.width = 320;
      c.height = Math.round(320 * app.view.height / app.view.width);
      const g = c.getContext('2d');
      g.drawImage(app.view, 0, 0, c.width, c.height);
      g.globalCompositeOperation = 'destination-over';
      g.fillStyle = '#000';
      g.fillRect(0, 0, c.width, c.height);
      const px = g.getImageData(0, 0, c.width, c.height).data;
      let lit = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i] > 12 || px[i + 1] > 12 || px[i + 2] > 12) lit++;
      if (lit < c.width * c.height * 0.02) return null;
      return c.toDataURL('image/jpeg', 0.7);
    },
    // Приложение PIXI с настройками сразу для PIXI 4 и 5 (transparent, autoResize) и новее (backgroundAlpha, autoDensity). Потеря
    // контекста WebGL — fail('webgl')
    makeApp(PIXI, dpr, antialias) {
      let app = null;
      try {
        app = new PIXI.Application({ width: window.innerWidth || 800, height: window.innerHeight || 600, transparent: true, backgroundAlpha: 0,
          antialias, resolution: dpr, autoResize: true, autoDensity: true });
      } catch (e) { app = null; }
      if (!app) return null;
      document.body.appendChild(app.view);
      app.view.addEventListener('webglcontextlost', (e) => { e.preventDefault(); kit.fail('webgl'); });
      try { if (PIXI.utils && PIXI.utils.skipHello) PIXI.utils.skipHello(); } catch (e) { /* приветствие в консоли — не беда */ }
      return app;
    },
    // Команды родителя. init — один раз; остальные ждут конца загрузки; после сбоя молчат, кроме sync и snap (их ждёт плеер)
    serve(h) {
      let start = null;
      window.addEventListener('message', (e) => {
        if (e.source !== window.parent || e.origin !== from) return;
        const m = e.data;
        if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
        if (m.t === 'init') {
          if (!start) start = Promise.resolve().then(() => h.init(m)).catch(() => kit.fail('runtime'));
          return;
        }
        if (!start) return;
        start.then(() => {
          if (m.t === 'sync') {
            if (kit.failed || !Number.isSafeInteger(m.token) || !Array.isArray(m.map)) { if (Number.isSafeInteger(m.token)) post({ t: 'synced', token: m.token }); return; }
            h.sync(m.token, m.map.filter((x) => Array.isArray(x) && x.length === 2 && x[1] && typeof x[1] === 'object'), !!m.jump);
          } else if (m.t === 'snap') {
            if (Number.isSafeInteger(m.id)) h.snap(m.id, m.after);
          } else if (!kit.failed) h.command(m);
        });
      });
    },
  };
  window.rigKit = kit;
})();
