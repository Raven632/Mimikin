// Громкость звуков библиотеки: плеер сцены, музыка в окне игры, «Звуки» галереи, гость «Играть вместе». Safari на iPhone
// и iPad не даёт странице менять громкость <audio> и <video>: volume там только для чтения и всегда 1, и все уровни и
// затухания звучали на полную. Там звук идёт через Web Audio: элемент → свой GainNode → один общий AudioContext. Где volume
// работает (компьютер, Android), остаётся он: там ничего не меняется, и в фоне звук ведёт себя как раньше.
// Через Web Audio — только когда просят меньше полной громкости: на полной элемент играет сам, как раньше (на iPhone
// так музыка «Звуков» дальше играет и с заблокированным экраном). И только адреса своего сайта:
// чужой звук без CORS пришёл бы тишиной, поток (srcObject) остаётся на volume. Элемент подключается один раз за жизнь —
// второй createMediaElementSource бросает ошибку, а подключённый элемент без графа молчит; release отключает его, когда
// он больше не нужен, чтобы граф не держал в памяти каждую реплику сцены

const STEP_MS = 50; // шаг затухания там, где громкость — volume элемента

let lockedVolume = null;
// Ставим 0,5 и читаем: Safari на iPhone оставляет 1
const volumeLocked = () => {
  if (lockedVolume === null) {
    try { const a = document.createElement('audio'); a.volume = 0.5; lockedVolume = Math.abs(a.volume - 0.5) > 0.01; } catch { lockedVolume = false; }
  }
  return lockedVolume;
};

let ctx = null;
let waking = 0; // сколько запусков контекста из нажатий ещё идёт: Safari отвечает не сразу, но запустит
// Контекст — один на страницу и только из нажатия: Safari запускает звук Web Audio лишь в ответ на жест. Пока он не
// идёт и не запускается, элементы не подключаем: подключённый к остановленному контексту элемент молчал бы
const wake = () => {
  if (!ctx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try { ctx = new Ctx(); } catch { return; }
  }
  // Каждый жест — свой resume(): на iPhone касание засчитывается жестом только на touchend, pointerdown перед ним не в счёт
  if (ctx.state === 'running' || !ctx.resume) return;
  waking++;
  ctx.resume().catch(() => {}).then(() => { waking--; });
};
// Жест — каждый раз, а не один: контекст останавливают звонок, блокировка экрана, уход в другое приложение
if (typeof window !== 'undefined' && volumeLocked()) {
  for (const type of ['pointerdown', 'touchend', 'click', 'keydown']) window.addEventListener(type, wake, { capture: true, passive: true });
  // Вернулись на страницу — пробуем сами; не дали без касания — запустит следующее нажатие
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx && ctx.state !== 'running') ctx.resume?.().catch(() => {}); });
}

const nodes = new WeakMap(); // элемент → { src, gain }
const spent = new WeakSet();  // подключить не вышло или уже отключён — больше не пробуем
const asked = new WeakMap(); // элемент → громкость, которую просили последней
const ramps = new WeakMap(); // элемент → идущее затухание узла { from, to, t0, t1 } (время контекста)
const fades = new WeakMap(); // элемент → «стоп» идущего затухания, на узле и по таймеру

const ownSource = (el) => {
  if (el.srcObject) return false;
  // Сначала атрибут: дорожка плеера сцены меняет файл, а currentSrc до начала загрузки ещё прежний (тихий WAV data:)
  const src = el.getAttribute?.('src') || el.currentSrc || el.src;
  if (!src) return false;
  try { return new URL(src, location.href).origin === location.origin; } catch { return false; }
};

// Узел громкости элемента: уже подключённый — его; нужно подключить (меньше полной) и можно — подключаем
const gainOf = (el, want) => {
  const had = nodes.get(el);
  if (had) return had.gain;
  if (!(want < 1) || !volumeLocked() || spent.has(el) || !ctx || (ctx.state !== 'running' && !waking) || !ownSource(el)) return null;
  try {
    const gain = ctx.createGain();
    const src = ctx.createMediaElementSource(el);
    src.connect(gain);
    gain.connect(ctx.destination);
    nodes.set(el, { src, gain });
    return gain;
  } catch {
    spent.add(el);
    return null;
  }
};

const clamp = (v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 1));

// Громкость элемента от 0 до 1 — вместо el.volume = v
export function setLevel(el, v) {
  if (!el) return;
  const to = clamp(v);
  asked.set(el, to);
  ramps.delete(el);
  const gain = gainOf(el, to);
  if (gain) {
    const now = ctx.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(to, now);
    return;
  }
  try { el.volume = to; } catch { /* элемент без громкости */ }
}

// Громкость сейчас (посреди затухания — где оно). Не по gain.value: тот меняется только со следующим тактом звука
export function levelOf(el) {
  if (!el) return 1;
  const r = ramps.get(el);
  if (r && ctx) return r.from + (r.to - r.from) * Math.min(1, Math.max(0, (ctx.currentTime - r.t0) / (r.t1 - r.t0)));
  return asked.get(el) ?? el.volume;
}

// Плавно к to за ms; done — когда дошли (всегда позже вызова, не внутри него). Возвращает «стоп»: громкость остаётся, где
// застала. Новое затухание прежнее на том же элементе прерывает: два разом тянули бы громкость каждое к своему. В Web Audio — линейный ход узла; иначе — шаги volume по таймеру: таймер, в отличие от requestAnimationFrame,
// идёт и в свёрнутой вкладке, затухание доходит до конца и pause()
export function fadeLevel(el, to, ms, done) {
  fades.get(el)?.();
  const end = clamp(to);
  const from = levelOf(el);
  let over = false;
  const gain = gainOf(el, Math.min(from, end));
  if (gain && ms > 0) {
    const p = gain.gain;
    const now = ctx.currentTime;
    p.cancelScheduledValues(now);
    p.setValueAtTime(from, now);
    p.linearRampToValueAtTime(end, now + ms / 1000);
    const r = { from, to: end, t0: now, t1: now + ms / 1000 };
    ramps.set(el, r);
    asked.set(el, end);
    const timer = setTimeout(() => { over = true; if (ramps.get(el) === r) ramps.delete(el); done?.(); }, ms);
    const stop = () => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      if (ramps.get(el) !== r) return;
      setLevel(el, levelOf(el));
    };
    fades.set(el, stop);
    return stop;
  }
  const t0 = performance.now();
  const tick = () => {
    const k = ms > 0 ? Math.min(1, (performance.now() - t0) / ms) : 1;
    setLevel(el, from + (end - from) * k);
    if (k >= 1) { over = true; clearInterval(timer); done?.(); }
  };
  const timer = setInterval(tick, ms > 0 ? STEP_MS : 0);
  const stop = () => { if (!over) { over = true; clearInterval(timer); } };
  fades.set(el, stop);
  return stop;
}

// Элемент больше не нужен (сцену закрыли, реплика кончилась): узлы отключаем, иначе граф держит его в памяти
export function release(el) {
  const had = el && nodes.get(el);
  if (!had) return;
  try { had.src.disconnect(); had.gain.disconnect(); } catch { /* уже отключён */ }
  nodes.delete(el);
  spent.add(el);
}

// Баланса «Голос / Музыка» больше нет: звук играет, как в игре. Сохранённый баланс стираем один
// раз — ползунок, застрявший у края, держал музыку или голос на нуле во всех сценах
if (typeof window !== 'undefined') { try { localStorage.removeItem('rpg_sound_mix'); } catch { /* без хранилища */ } }
