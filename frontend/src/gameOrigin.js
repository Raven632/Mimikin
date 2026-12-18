// Страница открыта по обычному http с домашнего адреса (IP, localhost, .local, .lan…): игры берём прямо с порта игр, а не
// через GAME_ORIGIN — тот нужен для интернета и HTTPS, а дома и по VPN прокси даёт лишний круг. Решает браузер, а не
// сервер: Host за прокси подменяют, и «домашним» стал бы посетитель из интернета. Имя без точки (compose-хост) не домашнее
export const isHomeHost = (hostname) => {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':') || host === 'localhost' || /\.(local|lan|internal)$|\.home\.arpa$/.test(host);
};

// Адрес сервера игр из ответа /api/play. Через URL — в том же виде, что e.origin у сообщений игры: порт 443 браузер не пишет
export const gameOrigin = (data, loc = window.location) => {
  const { protocol, hostname } = loc;
  const proxied = data.origin && !(protocol === 'http:' && isHomeHost(hostname));
  return new URL(proxied ? data.origin : `${protocol}//${hostname}:${data.port}`).origin;
};

// Исходники и лицензии ядра игр XP / VX / VX Ace (GPL) лежат рядом с самим ядром на адресе игр: /rgss/core/<сборка>/SOURCE.md
// (api/src/routes/rgssPlay.js). srv — ответ /api/settings/server: rgssCore — 12 hex сборки, пока ядро прошло проверку. Ядра нет
// или игры не на своём адресе (там ядро не отдаётся) — ссылки нет
export const coreSourceUrl = (srv, loc = window.location) => {
  if (!srv?.isolation || !/^[0-9a-f]{12}$/.test(String(srv.rgssCore || ''))) return '';
  try {
    return `${gameOrigin({ port: srv.gamePort, origin: srv.gameOrigin }, loc)}/rgss/core/${srv.rgssCore}/SOURCE.md`;
  } catch {
    return '';
  }
};
