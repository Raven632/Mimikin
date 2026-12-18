// Размытие «Скрыть картинки» (H) и «Не показывать → размывать» (data-veil) — заранее, один раз на картинку, а не фильтром на каждой
// перерисовке. CSS filter: blur() brightness() saturate() в Safari своего слоя не получает: WebKit заново размывает картинку всякий
// раз, когда перерисовывает её место, и свайп в просмотре, Лента и сетки при H шли 2–8 кадров в секунду вместо 22–55 (замер
// 11.12.2026). Здесь рамка картинки рисуется на маленький холст (десятки точек) так же, как её показал бы браузер (object-fit,
// object-position), размывается и притемняется в JS и ложится фоном того же <img>, а сама картинка уезжает из рамки (styles/blur.css).
// Растянуть маленькую картинку браузеру так же дёшево, как показать обычную.
// Что и насколько размывать, решает по-прежнему CSS: берём вычисленный filter картинки. Не вышло (картинка чужого сайта без разрешения
// читать точки, необычный фильтр) — остаётся CSS filter, как было. Снимает размытие тоже CSS: правило держится на .covers-hidden и
// [data-veil], поэтому H и «Показать» открывают оригинал сразу — он загружен и лежит в том же <img>

// Где размытие включает человек, а не вид окна: H (covers-hidden на корне и на окнах-порталах), «размывать» (data-veil) и «Без спойлеров»
// во вкладке «Сцены» — их листают. Тот же список — в styles/blur.css. Остальные размытые места (письма, очередь картинок) — CSS filter
const CONTEXT = '.covers-hidden, [data-veil], .scene-tile.veiled';
const CONTEXT_CLASS = /(^|\s)(covers-hidden|veiled)(\s|$)/;
// Размытие на холсте — три прохода «коробкой» радиуса R (почти гаусс, σ² = R² + R). Холст берём такого размера, чтобы радиус фильтра
// на экране стал BOX точками холста (σ ≈ 3,5): меньше — заметны ступеньки растяжения, больше — дороже без разницы на глаз
const BOX = 3;
const SIGMA = Math.sqrt(BOX * BOX + BOX);
// Длинная сторона холста не больше: на большом экране размытие тогда чуть сильнее, чем у CSS, — картинке под H это не во вред
const MAX_SIDE = 192;
// Картинку до стольких точек (миниатюры сеток, обложки) печём сразу, до отрисовки; большую сначала уменьшаем не в кадре (shrink)
const SYNC_PX = 600 * 600;
// Сколько мс за кадр можно печь: остальное — в следующих кадрах, а пока на них CSS filter
const BUDGET_MS = 6;
// Сколько готовых копий помним. data: PNG холста 75×128 — около 10 КБ
const KEEP = 300;
// Рамка изменилась (поворот телефона, другая раскладка) больше чем на столько — печём заново; меньше — копия просто растягивается
const REBAKE = 0.03;

// Вычисленный filter → { r — радиус размытия в точках, b — яркость, s — насыщенность } или null: размытия нет или в фильтре есть
// то, что здесь не повторить (drop-shadow, contrast…), — тогда рисует CSS
export function parseBlur(filter) {
  if (!filter || filter === 'none') return null;
  const fx = { r: 0, b: 1, s: 1 };
  let gray = 0;
  const re = /([a-z-]+)\(\s*([-\d.]+)(px|%)?\s*\)/g;
  let rest = filter;
  for (let m = re.exec(filter); m; m = re.exec(filter)) {
    rest = rest.replace(m[0], '');
    const v = Number(m[2]);
    const k = m[3] === '%' ? v / 100 : v;
    if (m[1] === 'blur') fx.r = v;
    else if (m[1] === 'brightness') fx.b = k;
    else if (m[1] === 'saturate') fx.s = k;
    else if (m[1] === 'grayscale') gray = Math.min(1, k);
    else return null;
  }
  if (rest.trim() || !(fx.r > 0)) return null;
  // saturate(a) и grayscale(g) — смешивание с серым, вместе — saturate(a·(1 − g))
  fx.s *= 1 - gray;
  return fx;
}

// Холст на рамку W×H точек при размытии r: { w, h — его размер, k — точек холста на точку рамки, box — радиус «коробки» }
export function bakeBox(W, H, r) {
  let k = SIGMA / r;
  if (Math.max(W, H) * k > MAX_SIDE) k = MAX_SIDE / Math.max(W, H);
  const sigma = r * k;
  return { w: Math.max(2, Math.round(W * k)), h: Math.max(2, Math.round(H * k)), k, box: Math.max(1, Math.round((Math.sqrt(1 + 4 * sigma * sigma) - 1) / 2)) };
}

// object-position (вычисленное: «50% 50%», «0px 10px», «left top») → по оси: свободное место → сдвиг картинки
const axisOf = (v) => {
  if (/%$/.test(v)) { const k = parseFloat(v) / 100; return (free) => free * k; }
  if (/px$/.test(v)) { const d = parseFloat(v); return () => d; }
  const k = { left: 0, top: 0, center: 0.5, right: 1, bottom: 1 }[v] ?? 0.5;
  return (free) => free * k;
};
// Где картинка nw×nh лежит в рамке W×H — как у браузера по object-fit и object-position → { x, y, w, h }
export function placeIn(fit, pos, nw, nh, W, H) {
  if (fit === 'fill' || !nw || !nh) return { x: 0, y: 0, w: W, h: H };
  const s = fit === 'cover' ? Math.max(W / nw, H / nh) : fit === 'contain' ? Math.min(W / nw, H / nh)
    : fit === 'scale-down' ? Math.min(1, W / nw, H / nh) : 1;
  const w = nw * s;
  const h = nh * s;
  const [ax = '50%', ay = '50%'] = String(pos || '').trim().split(/\s+/);
  return { x: axisOf(ax)(W - w), y: axisOf(ay)(H - h), w, h };
}

// Один проход «коробкой» вдоль линий: count линий длиной len, соседние точки линии — через step, линии — через line (строки: step 4,
// line w·4; столбцы: step w·4, line 4). За краем рамки — пусто, как у CSS filter: края картинки мягко уходят в прозрачное
function boxPass(a, o, count, len, step, line, r) {
  const n = 2 * r + 1;
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < 4; c++) {
      const at = i * line + c;
      let sum = 0;
      for (let k = 0; k <= r && k < len; k++) sum += a[at + k * step];
      for (let k = 0; k < len; k++) {
        o[at + k * step] = sum / n;
        if (k + r + 1 < len) sum += a[at + (k + r + 1) * step];
        if (k - r >= 0) sum -= a[at + (k - r) * step];
      }
    }
  }
}

// Размыть и притемнить точки RGBA (как у getImageData) на месте. Размытие — в premultiplied: иначе цвет прозрачных точек (чёрный)
// затекал бы каймой на края. Яркость и насыщенность — матрицы CSS filter в sRGB, как у браузера
// Два рабочих буфера на все печи: новый Float32Array на каждую — лишняя работа сборщику мусора (профиль свайпа: 80 мс на ×4)
let bufs = [new Float32Array(0), new Float32Array(0)];
export function soften(px, w, h, fx, box = BOX) {
  const n = w * h * 4;
  if (bufs[0].length < n) bufs = [new Float32Array(n), new Float32Array(n)];
  let a = bufs[0].subarray(0, n);
  let o = bufs[1].subarray(0, n);
  for (let i = 0; i < n; i += 4) {
    const k = px[i + 3] / 255;
    a[i] = px[i] * k; a[i + 1] = px[i + 1] * k; a[i + 2] = px[i + 2] * k; a[i + 3] = px[i + 3];
  }
  for (let p = 0; p < 3; p++) { boxPass(a, o, h, w, 4, w * 4, box); [a, o] = [o, a]; }
  for (let p = 0; p < 3; p++) { boxPass(a, o, w, h, w * 4, 4, box); [a, o] = [o, a]; }
  const { b = 1, s = 1 } = fx;
  for (let i = 0; i < n; i += 4) {
    const k = a[i + 3] > 0 ? (255 / a[i + 3]) * b : 0;
    const R = a[i] * k, G = a[i + 1] * k, B = a[i + 2] * k;
    px[i] = (0.213 + 0.787 * s) * R + (0.715 - 0.715 * s) * G + (0.072 - 0.072 * s) * B;
    px[i + 1] = (0.213 - 0.213 * s) * R + (0.715 + 0.285 * s) * G + (0.072 - 0.072 * s) * B;
    px[i + 2] = (0.213 - 0.213 * s) * R + (0.715 - 0.715 * s) * G + (0.072 + 0.928 * s) * B;
    px[i + 3] = a[i + 3];
  }
  return px;
}

const ready = new Map();           // ключ (фильтр, рамка, адрес) → 'url("data:…")', последние KEEP
const failed = new Set();          // адреса, которые прочитать нельзя (чужой сайт): им — CSS filter
const looks = new WeakMap();       // <img> → { fx, pos }: снимаем один раз — наше правило ставит filter: none и сдвигает картинку
const shown = new WeakMap();       // <img> → { src, W, H } — чья копия и под какую рамку на нём лежит
const waiting = new WeakSet();     // <img>, которые ждут load
const early = new Set();           // ключи соседей, которые уже пекутся заранее (bakeAhead зовут на каждую загрузку)
const pending = new Set();         // ключи заданий картинок на экране, пока копия не готова: ResizeObserver, MutationObserver и load зовут consider снова и снова
const queue = [];                  // ждут печи: { img, pic?, own?, nw, nh, src, key, look, fit, W, H, ahead? }
let tick = 0;
let canvas = null;
let sizes = null;                  // ResizeObserver: рамка изменилась — испечь заново
const watched = new WeakSet();     // <img> под ним
const watch = (img) => { if (sizes && !watched.has(img)) { watched.add(img); sizes.observe(img); } };

const srcOf = (img) => img.currentSrc || img.src || '';
const q4 = (v) => Math.round(v / 4);
const keyOf = (look, fit, W, H, src) => `${look.fx.r},${look.fx.b},${look.fx.s}|${fit}|${look.pos}|${q4(W)}x${q4(H)}|${src}`;
// Занять ключ: false — задание на него уже в работе, второе не ставим. Освобождает run (взял из очереди) или сорвавшаяся подготовка
export const claim = (key) => !pending.has(key) && !!pending.add(key);
export const release = (key) => pending.delete(key);
const remember = (key, css) => { ready.delete(key); ready.set(key, css); if (ready.size > KEEP) ready.delete(ready.keys().next().value); };
const recall = (key) => { const v = ready.get(key); if (v) { ready.delete(key); ready.set(key, v); } return v; };
const changed = (was, W, H) => !was || Math.abs(W / H - was.W / was.H) > REBAKE * (was.W / was.H) || Math.abs(W - was.W) > 0.25 * was.W;

// Фильтр ещё плывёт (у кадров окна игры transition на filter): вычисленное значение промежуточное — в начале без blur, в середине
// слабее нужного. Читаем после transitionend
const moving = (img) => !!img.getAnimations?.().some((a) => a.transitionProperty === 'filter');

// object-fit картинки. Наше правило прячет оригинал через object-fit: none (при fill и прочих object-position не сдвигает картинку), поэтому
// у картинки с копией вычисленное значение — не её: на миг снимаем data-blur (без перерисовки между) и читаем настоящее
function fitOf(img) {
  const had = img.hasAttribute('data-blur');
  if (had) img.removeAttribute('data-blur');
  const fit = getComputedStyle(img).objectFit;
  if (had) img.setAttribute('data-blur', '');
  return fit;
}

function lookOf(img) {
  let look = looks.get(img);
  if (look) return look;
  if (moving(img)) return null;
  const cs = getComputedStyle(img);
  const fx = parseBlur(cs.filter);
  if (!fx) return null;
  look = { fx, pos: cs.objectPosition || '50% 50%' };
  looks.set(img, look);
  return look;
}

function put(img, src, css, W, H) {
  if (srcOf(img) !== src) return;
  img.style.setProperty('--blur-img', css);
  shown.set(img, { src, W, H });
  if (!img.hasAttribute('data-blur')) img.setAttribute('data-blur', '');
  watch(img);
}

// Испечь: рамка W×H с картинкой nw×nh → маленький холст → размыть и притемнить → data: PNG. pic — сама картинка или её уменьшенная
// копия (ImageBitmap, см. shrink). Чужая картинка без CORS — SecurityError
function bake(pic, nw, nh, look, fit, W, H) {
  const { w, h, k, box } = bakeBox(W, H, look.fx.r);
  canvas ||= document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, w, h);
  const p = placeIn(fit, look.pos, nw, nh, W, H);
  ctx.drawImage(pic, p.x * k, p.y * k, p.w * k, p.h * k);
  const data = ctx.getImageData(0, 0, w, h);
  soften(data.data, w, h, look.fx, box);
  ctx.putImageData(data, 0, 0);
  return `url("${canvas.toDataURL('image/png')}")`;
}

function run() {
  if (tick) cancelAnimationFrame(tick);
  tick = 0;
  const t0 = performance.now();
  while (queue.length && performance.now() - t0 < BUDGET_MS) {
    const { img, pic = img, own, nw, nh, src, key, look, fit, W, H, ahead } = queue.shift();
    pending.delete(key);
    let css = recall(key);
    try {
      if (!css) { css = bake(pic, nw, nh, look, fit, W, H); remember(key, css); }
    } catch {
      failed.add(src);
      if (!ahead && shown.get(img)?.src !== src) img.removeAttribute('data-blur');
      continue;
    } finally {
      if (own) pic.close();
    }
    if (!ahead) put(img, src, css, W, H);
  }
  if (queue.length) tick = requestAnimationFrame(run);
}
const later = () => { if (!tick) tick = requestAnimationFrame(run); };

// Большую картинку уменьшаем до размера на холсте не в кадре: байты картинки (из кэша браузера: у кадров галереи max-age) →
// createImageBitmap(Blob) — Chrome раскодирует и уменьшает его в своём потоке. Из самого <img> (drawImage или createImageBitmap(img))
// Chrome раскодировал картинку заново прямо в кадре: профиль свайпа под H на стенде (×4 замедление) — 400 мс createImageBitmap и кадры
// по 50–67 мс. Не вышло (нет fetch или createImageBitmap, ответ не ok) — img.decode() и рисуем саму картинку
function shrink(job) {
  const { img, look, fit, W, H, nw, nh, src } = job;
  const { k } = bakeBox(W, H, look.fx.r);
  const p = placeIn(fit, look.pos, nw, nh, W, H);
  const plain = () => (img.decode ? img.decode() : Promise.resolve()).then(() => ({ ...job, pic: img }));
  if (typeof createImageBitmap !== 'function' || typeof fetch !== 'function') return plain();
  const size = { resizeWidth: Math.max(1, Math.round(p.w * k)), resizeHeight: Math.max(1, Math.round(p.h * k)), resizeQuality: 'medium' };
  return fetch(src, { cache: 'force-cache' }).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
    .then((blob) => createImageBitmap(blob, size)).then((pic) => ({ ...job, pic, own: true }), plain);
}
// Своя картинка (тот же сайт, blob:, data:) — её точки можно читать. Чужую без CORS браузер не даст — её и не пробуем: CSS filter
const readable = (src) => /^(blob|data):/.test(src) || (() => { try { return new URL(src, location.href).origin === location.origin; } catch { return false; } })();
// mine — задание картинки на экране: ключ занят (claim), и если печь не дойдёт до очереди, его надо освободить
const bakeLater = (job, still, mine = false) => shrink(job).then((next) => {
  if (still()) { queue.push(next); later(); } else { if (mine) release(job.key); if (next.own) next.pic.close(); }
}, () => { if (mine) release(job.key); });

function consider(img) {
  if (!img.isConnected) return;
  const src = srcOf(img);
  // Картинку сменили: копия прежней на ней — чужая. Снимаем сразу (до загрузки новой, её отказа или сбоя печи): пока новой копии нет,
  // картинка размыта CSS filter, а не прежней копией. Вне размытия — чтобы прежняя копия не мелькнула при следующем H
  if (img.hasAttribute('data-blur') && shown.get(img)?.src !== src) img.removeAttribute('data-blur');
  if (!img.closest(CONTEXT)) return;
  // Эту печь нельзя (чужой сайт, не вышло) — копия прежней картинки на этом же <img> не должна остаться вместо неё: CSS filter
  if (!src || failed.has(src) || !readable(src)) { if (shown.get(img)?.src !== src) img.removeAttribute('data-blur'); return; }
  if (!img.complete || !img.naturalWidth) {
    if (!waiting.has(img)) {
      waiting.add(img);
      // Загрузилась — печём в том же обработчике: первой отрисовкой картинки уже будет копия
      const done = () => { waiting.delete(img); consider(img); if (queue.length) run(); };
      img.addEventListener('load', done, { once: true });
      img.addEventListener('error', () => { waiting.delete(img); consider(img); }, { once: true });
    }
    return;
  }
  const W = img.clientWidth;
  const H = img.clientHeight;
  // Рамки ещё нет (окно скрыто, вкладка не открыта) — испечём, когда появится
  if (!W || !H) { watch(img); return; }
  const was = shown.get(img);
  if (was && was.src === src && !changed(was, W, H)) return;
  const look = lookOf(img);
  if (!look) {
    if (moving(img)) img.addEventListener('transitionend', () => { consider(img); if (queue.length) run(); }, { once: true });
    return;
  }
  const fit = fitOf(img);
  const key = keyOf(look, fit, W, H, src);
  const css = recall(key);
  if (css) { put(img, src, css, W, H); return; }
  if (!claim(key)) return;
  const job = { img, src, key, look, fit, W, H, nw: img.naturalWidth, nh: img.naturalHeight };
  if (job.nw * job.nh <= SYNC_PX) { queue.push(job); return; }
  // Большая: уменьшить вне главного потока, потом в очередь
  bakeLater(job, () => srcOf(img) === src, true);
}

// Заранее испечь картинку, которая вот-вот встанет на место like (соседний кадр в просмотре): ленте свайпа копия уже готова.
// source — загруженный Image с тем же адресом, like — <img> на экране, чей фильтр и рамку повторить
export function bakeAhead(source, like) {
  const src = source && srcOf(source);
  if (!like?.isConnected || !src || !source.naturalWidth || !like.closest(CONTEXT) || failed.has(src) || !readable(src)) return;
  // Сосед часто раскодирован раньше, чем загрузился сам кадр на экране: фильтр берём у него сразу, не дожидаясь его копии
  const look = lookOf(like);
  if (!look) return;
  const W = like.clientWidth;
  const H = like.clientHeight;
  const fit = fitOf(like);
  const key = keyOf(look, fit, W, H, src);
  if (!W || !H || ready.has(key) || early.has(key)) return;
  early.add(key);
  bakeLater({ img: source, src, key, look, fit, W, H, nw: source.naturalWidth, nh: source.naturalHeight, ahead: true }, () => !ready.has(key))
    .finally(() => early.delete(key));
}

// Один раз до первой отрисовки (main.jsx): новые картинки, смена адреса, включение H (класс covers-hidden), «размывать» (data-veil) и
// «Без спойлеров» (veiled)
export function watchBlur() {
  if (typeof MutationObserver !== 'function' || typeof document === 'undefined') return;
  if (typeof ResizeObserver === 'function') {
    sizes = new ResizeObserver((list) => {
      for (const { target } of list) {
        // Убранную со страницы не держим
        if (!target.isConnected) { sizes.unobserve(target); watched.delete(target); }
        else consider(target);
      }
      if (queue.length) run();
    });
  }
  const todo = new Set();
  const collect = (node) => {
    if (node instanceof HTMLImageElement) todo.add(node);
    else if (node instanceof Element) for (const img of node.getElementsByTagName('img')) todo.add(img);
  };
  const flush = () => {
    for (const img of todo) consider(img);
    todo.clear();
    if (queue.length) run();
  };
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'childList') m.addedNodes.forEach(collect);
      else if (m.attributeName === 'class') {
        // Только включение: снимает размытие CSS (правило держится на этих классах), JS тут не нужен
        if (m.target.matches?.(CONTEXT) && !CONTEXT_CLASS.test(m.oldValue || '')) collect(m.target);
      } else if (m.attributeName === 'data-veil') {
        if (m.target.hasAttribute('data-veil')) collect(m.target);
      } else if (m.target instanceof HTMLImageElement) todo.add(m.target);
    }
    // Готовые копии — сразу, до отрисовки: копия кадра в ленте свайпа ни одного кадра не рисуется с CSS filter
    if (todo.size) flush();
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset', 'class', 'data-veil'], attributeOldValue: true });
  collect(document.documentElement);
  flush();
}
