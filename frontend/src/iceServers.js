// Вынесено из together.js, чтобы проверяться юнит-тестом без socket.io
// Дорога между браузерами: свой STUN библиотеки — по тому адресу, по которому открыли эту страницу (дома это адрес в сети,
// в Tailscale — 100.x), и сервер-посредник, если владелец его задал
export function iceServers(ice) {
  const list = [];
  const host = window.location.hostname;
  if (ice?.stun && host) list.push({ urls: `stun:${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${ice.stun}` });
  // Сервер отдаёт готовый список записей [{ urls, username, credential }] (coturn, Cloudflare); старая форма — одна запись-объект
  if (Array.isArray(ice?.turn)) list.push(...ice.turn.filter((t) => t?.urls?.length));
  else if (ice?.turn?.urls?.length) list.push({ urls: ice.turn.urls, username: ice.turn.username, credential: ice.turn.credential });
  return list;
}
