import { useEffect, useRef } from 'react';

// Экран не гаснет, пока человек смотрит (плеер сцены, SceneView): иначе телефон блокируется посреди длинной сцены, если её
// не касаться. navigator.wakeLock есть только на https и localhost. Без него на телефоне — как NoSleep.js: крошечный ролик
// в странице, начатый касанием (public/keep-awake.mp4 — 16×16, секунда чёрного с тишиной, H.264 + AAC, 1,5 КБ; сделан
// ffmpeg из пустого кадра и тишины, поэтому наш). Экран браузер держит только ради ролика, который «звучит»: ради ролика без
// звука (muted) его не держат ни Safari, ни Chrome, а Safari — и ради ролика с loop. Поэтому звук у ролика включён — в нём
// тишина, — а по кругу он идёт перемоткой к началу (то же у игры: rpg-fixes.js, setupWakeLock). Пока играет другой ролик
// со звуком, наш стоит: iPhone играет один ролик со звуком за раз, и встал бы ролик сцены, — а тот и сам держит экран.
// 10 минут без касаний и клавиш — экрану можно гаснуть (отошли, уснули); первое касание снова держит. busy() — человек
// смотрит и без касаний («Авто» листает сам). quiet() — у страницы сейчас своего звука нет (звук сцены выключен или она скрыта):
// тогда звук страницы на время ролика — «фоновый» (audioSession 'ambient', как у игры): иначе ролик с тишиной забрал бы звук
// iPhone себе и остановил музыку других приложений. Возвращает «отпустить» (экран снова гаснет как обычно); его sync() —
// звук страницы включили или выключили
const IDLE_MS = 10 * 60 * 1000;
const VIDEO = '/keep-awake.mp4';

export function keepAwake({ busy = () => false, quiet = () => false } = {}) {
  const native = !!navigator.wakeLock?.request;
  // На компьютере экран так быстро не гаснет, а ролик со звуком ему ни к чему
  if (!native && !window.matchMedia?.('(pointer: coarse)').matches) return Object.assign(() => {}, { sync: () => {} });
  let lock = null;
  let asking = false;
  let video = null;
  let dead = false;
  let last = Date.now();
  const idle = () => !busy() && Date.now() - last > IDLE_MS;
  const others = () => [...document.querySelectorAll('video')].some((v) => v !== video && !v.paused && !v.ended && !v.muted);
  // Прежний вид звука страницы, пока наш ролик играет «фоном»; null — не трогали
  let session = null;
  const ambient = (on) => {
    const a = navigator.audioSession;
    if (!a) return;
    try {
      if (on && session === null) { session = a.type; a.type = 'ambient'; } else if (!on && session !== null) { a.type = session; session = null; }
    } catch { session = null; }
  };
  const stopVideo = () => { if (video && !video.paused) video.pause(); ambient(false); };
  const startVideo = () => {
    if (!video) {
      const el = document.createElement('video');
      el.setAttribute('playsinline', '');
      el.setAttribute('aria-hidden', 'true');
      el.preload = 'auto';
      el.tabIndex = -1;
      el.src = VIDEO;
      // В странице и в её пределах: экран держат ради ролика в документе, а Chrome — только ради видимого. Под окнами, точкой
      el.style.cssText = 'position:fixed; right:0; bottom:0; width:2px; height:2px; opacity:0; pointer-events:none; z-index:-1;';
      el.addEventListener('timeupdate', () => { if (el.currentTime > 0.5) el.currentTime = 0; });
      document.body.appendChild(el);
      video = el;
    }
    if (!video.paused || others()) return;
    ambient(quiet());
    // Без касания браузер ролик со звуком не пустит — получится при следующем (touchend, click, keydown ниже)
    video.play()?.catch?.(() => { if (video?.paused) ambient(false); });
  };
  const acquire = () => {
    if (dead || document.visibilityState !== 'visible' || idle()) return;
    if (!native) { startVideo(); return; }
    if (lock || asking) return;
    asking = true;
    navigator.wakeLock.request('screen').then((l) => {
      if (dead) { l.release().catch(() => {}); return; }
      lock = l;
      l.addEventListener('release', () => { if (lock === l) lock = null; });
    }).catch(() => {}).finally(() => { asking = false; });
  };
  const letGo = () => {
    if (lock) { const l = lock; lock = null; l.release().catch(() => {}); }
    stopVideo();
  };
  const onInput = () => { last = Date.now(); acquire(); };
  // Вкладку спрятали — браузер сам снимает блокировку; ролик ставим сами. Вернулись — снова держим
  const onVisible = () => { if (document.hidden) stopVideo(); else acquire(); };
  // Заиграл ролик сцены со звуком (или ему включили звук) — наш стоит; встал — снова наш
  const onPlay = (e) => { if (video && e.target !== video && e.target instanceof HTMLVideoElement && !e.target.paused && !e.target.muted) stopVideo(); };
  const onStop = (e) => { if (video && e.target !== video && e.target instanceof HTMLVideoElement) setTimeout(acquire, 300); };
  const gestures = ['touchend', 'click', 'keydown'];
  const opts = { capture: true, passive: true };
  gestures.forEach((t) => window.addEventListener(t, onInput, opts));
  document.addEventListener('visibilitychange', onVisible);
  if (!native) {
    for (const t of ['play', 'volumechange']) document.addEventListener(t, onPlay, true);
    for (const t of ['pause', 'ended']) document.addEventListener(t, onStop, true);
  }
  const timer = setInterval(() => (idle() ? letGo() : acquire()), 30000);
  acquire();
  const sync = () => { if (video && !video.paused) ambient(quiet()); };
  return Object.assign(() => {
    dead = true;
    clearInterval(timer);
    gestures.forEach((t) => window.removeEventListener(t, onInput, opts));
    document.removeEventListener('visibilitychange', onVisible);
    for (const t of ['play', 'volumechange']) document.removeEventListener(t, onPlay, true);
    for (const t of ['pause', 'ended']) document.removeEventListener(t, onStop, true);
    letGo();
    if (video) { video.removeAttribute('src'); video.load(); video.remove(); video = null; }
  }, { sync });
}

// То же для просмотров кадров («Показ», «Как кино», «Дальше похожие»): пока кадры листаются сами (on), экран не гаснет; 10 минут
// без касаний — гаснуть можно (кадры идут сами и без нас, это не «смотрят»). quiet — у просмотра нет своего звука
// (у «Как кино» он идёт не через ролик страницы, и наш беззвучный его не глушит)
export function useKeepAwake(on, quiet = true) {
  const q = useRef(quiet);
  const awake = useRef(null);
  useEffect(() => {
    if (!on) return undefined;
    const release = keepAwake({ quiet: () => q.current });
    awake.current = release;
    return () => { awake.current = null; release(); };
  }, [on]);
  useEffect(() => { q.current = quiet; awake.current?.sync(); }, [quiet]);
}
