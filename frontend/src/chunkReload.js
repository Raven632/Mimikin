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
  reload();
  return true;
}

export function watchChunkErrors() {
  window.addEventListener('vite:preloadError', (e) => {
    if (reloadOnce()) e.preventDefault();
  });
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
