// Игра остановилась или не открылась: сообщаем серверу — владелец узнает (api/src/services/gameTrouble.js: тост, строка в
// Telegram, счёт «не чаще раза в час»). Не дошло — не страшно: человек экран уже видит
export function reportTrouble(id, body) {
  let standalone = false;
  try { standalone = !!(navigator.standalone || matchMedia('(display-mode: standalone)').matches); } catch { /* без этого можно */ }
  return fetch(`/api/play/${encodeURIComponent(id)}/trouble`, {
    method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, standalone }),
  }).catch(() => {});
}

// Отчёт для «Скопировать отчёт» на экране остановки. Название игры не кладём: такой текст несут в открытый issue
export function crashReport(crash) {
  return [
    'Mimikin game stop report',
    `Time: ${new Date().toISOString().slice(0, 19)}Z`,
    `Engine: ${crash.engine || 'unknown'}`,
    `Scene: ${crash.scene || 'unknown'}`,
    `Error: ${crash.message || 'unknown'}`,
    `Plugin: ${crash.plugin ? `${crash.plugin}${crash.line ? `:${crash.line}` : ''}` : 'none'}`,
    `Browser: ${String(navigator.userAgent || '').slice(0, 300)}`,
    // Игры RGSS: как шли файлы по запросу (промахи, что пришло по сети, память) — страница плеера шлёт строкой
    ...(crash.files ? [`Files: ${crash.files}`] : []),
  ].join('\n');
}

// Адрес игры для другой точки входа: «Перезапустить» — с титула, «Продолжить: <место>» — на сейве или моменте. Прежние
// mark и slot (игру открыли сразу на моменте) снимаем: упасть на том же месте ещё раз незачем
export function frameUrl(url, point) {
  const u = new URL(url);
  u.searchParams.delete('mark');
  u.searchParams.delete('slot');
  if (point?.slot) u.searchParams.set('slot', point.slot);
  else if (point?.mark) u.searchParams.set('mark', point.mark);
  return u.toString();
}

// Падала ли игра на старте раньше (api/src/routes/gameTrouble.js): { since, last, where, updated } или null. before — начало этого
// запуска: свежий сбой, из-за которого экран остановки и открылся, за «раньше» не считается. Нет ответа — null: строка не нужна
export async function loadTrouble(id, before = 0) {
  try {
    const r = await fetch(`/api/game-trouble/${encodeURIComponent(id)}${before ? `?before=${Math.round(before)}` : ''}`);
    return r.ok ? (await r.json()).trouble || null : null;
  } catch { return null; }
}

// «27.11» — день и месяц короткими числами, как велит язык интерфейса
export const troubleDay = (ms, t) => new Date(ms).toLocaleDateString(t.lang_id, { day: 'numeric', month: 'numeric' });

// «Windows · Firefox» от сервера (deviceOf) → система и браузер для фразы «в Firefox на Windows». «другое» — системы нет,
// «веб-приложение» — вместо браузера (слово языка интерфейса)
export function deviceWords(where, t) {
  const [os = '', browser = ''] = String(where || '').split(' · ');
  return { os: os === 'другое' ? '' : os, browser: browser === 'веб-приложение' ? t.game_crash.web_app : browser };
}
