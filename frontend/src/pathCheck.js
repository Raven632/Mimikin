// Дорога к гостю: почему не соединилось и «Проверить связь». Без socket.io, чтобы проверяться юнит-тестом
// (together.js — только повторяет отсюда)

// Через сколько секунд без связи гость и хозяин сдаются и говорят причину, а не «подключаемся» без конца
export const FAIL_MS = 25000;

// Тип кандидата (host | srflx | relay | prflx) — по строке: поле .type есть не у всех браузеров
export const typeOf = (c) => / typ (\w+)/.exec(c?.candidate || '')?.[1] || '';

// Почему нет дороги. relay — посредник вообще задан; down — владелец его задал, но вход не выдан; auth — посредник отказал
// во входе; local/remote — какие типы кандидатов мы получили/увидели от другой стороны. Те же четыре строки у рамки игры
// (api/public/together-host.js whyOf): у страницы игры модулей нет, поэтому там копия — правя здесь, правь и там
export function pathWhy({ relay, down, auth, local, remote }) {
  if (!relay) return down ? 'down' : 'none';
  if (auth) return 'auth';
  if (!local.has('relay')) return 'here';
  if (!remote.has('relay')) return 'there';
  return 'unknown';
}

const hasTurn = (servers) => (servers || []).some((s) => [].concat(s?.urls || []).some((u) => /^turns?:/i.test(u)));

// «Проверить связь»: настоящая проверка посредника в этом браузере. Два соединения только через посредника (relay) шлют друг
// другу канал данных: открылся — вход и пересылка работают. Без сервера библиотеки и без игры
// -> 'ok' | 'none' | 'auth' | 'unreachable' | 'data'
export async function checkPath(servers, ms = 8000) {
  if (!hasTurn(servers)) return 'none';
  if (typeof RTCPeerConnection === 'undefined') return 'unreachable';
  const cfg = { iceServers: servers, iceTransportPolicy: 'relay' };
  const a = new RTCPeerConnection(cfg);
  const b = new RTCPeerConnection(cfg);
  let auth = false;
  let relay = false;
  let timer = 0;
  try {
    a.onicecandidateerror = (e) => { if (e.errorCode === 401) auth = true; };
    a.onicecandidate = (e) => { if (e.candidate) { if (typeOf(e.candidate) === 'relay') relay = true; b.addIceCandidate(e.candidate).catch(() => {}); } };
    b.onicecandidate = (e) => { if (e.candidate) a.addIceCandidate(e.candidate).catch(() => {}); };
    const dc = a.createDataChannel('check');
    const open = new Promise((resolve) => { dc.onopen = () => resolve(true); });
    const late = new Promise((resolve) => { timer = setTimeout(() => resolve(false), ms); });
    // Safari: явные createOffer / createAnswer, как в самой игре
    await a.setLocalDescription(await a.createOffer());
    await b.setRemoteDescription(a.localDescription);
    await b.setLocalDescription(await b.createAnswer());
    await a.setRemoteDescription(b.localDescription);
    const opened = await Promise.race([open, late]);
    return opened ? 'ok' : auth ? 'auth' : relay ? 'data' : 'unreachable';
  } catch {
    return auth ? 'auth' : 'unreachable';
  } finally {
    clearTimeout(timer);
    try { a.close(); } catch { /* */ }
    try { b.close(); } catch { /* */ }
  }
}
