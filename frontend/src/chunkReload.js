// После выкладки старых кусков сборки на сервере уже нет: ленивая загрузка («Найти», «Галерея», «Настройки») падает, и
// вкладка, открытая с вечера, показала бы «Страница сломалась». Один тихий перезагруз берёт новую сборку. Защита от
// цикла — метка времени в sessionStorage: если перезагрузка не помогла (сервер лёг), второй раз не пытаемся минуту
const KEY = 'chunk-reload-at';
const GAP = 60e3;

const CHUNK_ERROR = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Loading chunk .* failed|Unable to preload CSS/i;

export const isChunkError = (e) => !!e && (e.name === 'ChunkLoadError' || CHUNK_ERROR.test(String(e.message || e)));

// Идёт игра (открыта рамка GameFrame): страницу сами не перезагружаем — потеряется несохранённое. Вместо этого событие: рамка
// показывает тихую строку «Вышла новая версия — обновить», обновляет только сам человек
export const STALE_EVENT = 'rpg-new-version';
let playing = false;
export const setPlaying = (on) => { playing = !!on; };

// Перезагрузка начата: шаг назад по истории её отменил бы (layers.js). Не вечно: пока файл игры загружается, браузер
// переспросит, и человек может остаться на странице
let reloadAt = 0;
export const reloading = () => Date.now() - reloadAt < 5e3;

// true — перезагрузка начата (или, во время игры, о новой версии сказано строкой)
export function reloadOnce(now = Date.now(), storage = window.sessionStorage, reload = () => window.location.reload()) {
  if (playing) { window.dispatchEvent(new Event(STALE_EVENT)); return true; }
  try {
    const last = Number(storage.getItem(KEY)) || 0;
    if (now - last < GAP) return false;
    storage.setItem(KEY, String(now));
  } catch {
    return false; // без sessionStorage цикл не удержать — лучше показать заглушку
  }
  reloadAt = now;
  reload();
  return true;
}

export function watchChunkErrors() {
  window.addEventListener('vite:preloadError', (e) => {
    if (!waiting && reloadOnce()) e.preventDefault();
  });
}

// Куски, которые страница догружает сама после Главной (laterView.jsx): сбой там — не повод перезагружать её под человеком.
// Сервер не отвечает — пропала сеть или он перезапускается: ждём и просим снова, перезагрузка сменила бы библиотеку страницей
// ошибки браузера. Отвечает, а куска нет — вышла новая версия (или Chromium запомнил сбой: упавший import он не повторяет): ошибка
// идёт тому, кто ждёт окно, и страница перезагружается один раз, как с любым куском (ErrorBoundary)
let waiting = 0;
const serverAnswers = () => fetch('/', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(8000) }).then((r) => r.ok, () => false);
const sleepers = new Set();
const pause = (ms) => new Promise((r) => { sleepers.add(r); setTimeout(() => { sleepers.delete(r); r(); }, ms); });
// Окно открыли: просим кусок сейчас, а не досыпаем паузу
export const wakeChunks = () => { for (const r of sleepers) r(); sleepers.clear(); };
export async function loadChunk(load, { answers = serverAnswers, sleep = pause } = {}) {
  for (let ms = 1000; ; ms = Math.min(ms * 2, 15e3)) {
    waiting++;
    try { return await load(); } catch (e) { if (await answers()) throw e; } finally { waiting--; }
    await sleep(ms);
  }
}

// Главный скрипт сборки (хэш в имени меняется с каждой выкладкой) — из текста страницы; у dev-сервера Vite такого нет
export const buildOf = (html) => (/<script[^>]+src="([^"]*\/assets\/index-[^"]+\.js)"/.exec(String(html || '')) || [])[1] || '';

// Пока идёт игра, ленивый кусок после выкладки не загрузится, а «Страница сломалась» снимет и игру — до строки «Вышла новая версия»
// дело не дойдёт. Поэтому новую сборку ловим заранее: раз в несколько минут сверяем главный скрипт страницы с тем, что отдаёт
// сервер. Нашли другой — то же событие, что при ошибке куска. Возвращает функцию «остановить»
export function watchNewBuild(every = 180e3) {
  const mine = buildOf(document.documentElement.innerHTML);
  if (!mine) return () => {};
  let stopped = false;
  const check = async () => {
    try {
      const r = await fetch('/', { cache: 'no-store' });
      if (!stopped && r.ok && ((buildOf(await r.text())) || mine) !== mine) window.dispatchEvent(new Event(STALE_EVENT));
    } catch { /* сеть пропала — в следующий раз */ }
  };
  const timer = setInterval(check, every);
  const onShow = () => { if (!document.hidden) check(); };
  document.addEventListener('visibilitychange', onShow);
  return () => { stopped = true; clearInterval(timer); document.removeEventListener('visibilitychange', onShow); };
}
