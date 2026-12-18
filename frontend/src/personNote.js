// Записка для входа новому человеку («Настройки → Пользователи → Добавить», страница человека → «Вход»).
// Чистые функции без JSX: их проверяет tests/unit/personNote.test.js

// Такие адреса ведут в сам телефон или компьютер друга: код сработал бы, но открыл бы пустоту
export const isLoopback = (host) => /^(localhost|.+\.localhost|0\.0\.0\.0|127\.\d+\.\d+\.\d+|\[::1\])$/i.test(host);

// Адрес, до которого друг вне дома не дотянется: частные сети, Tailscale/CGNAT, имена без точки и домашние зоны.
// *.ts.net сюда не входит: у Tailscale Funnel адрес публичный
export function isHomeHost(host) {
  const h = String(host).toLowerCase();
  const v4 = h.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  if (h.startsWith('[')) return /^\[(fc|fd|fe8)/.test(h);
  return !h.includes('.') || /\.(local|lan|home|internal)$/.test(h) || h.endsWith('.home.arpa');
}

// [{ url, home }]: свой список владельца (его чистит сервер), потом адрес страницы. Только http(s), один «/» на конце,
// без повторов, без loopback. Порядок: открытый https, открытый http, домашние; первый идёт в QR-код
export function noteAddresses(pageOrigin, saved = []) {
  const seen = new Set();
  const out = [];
  for (const raw of [...saved, pageOrigin]) {
    let u;
    try { u = new URL(raw); } catch { continue; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
    if (isLoopback(u.hostname)) continue;
    const url = `${u.origin}${u.pathname.replace(/\/+$/, '')}/`;
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({ url, home: isHomeHost(u.hostname) });
  }
  const rank = (a) => (a.home ? 2 : a.url.startsWith('https:') ? 0 : 1);
  return out.map((a, i) => ({ a, i })).sort((x, y) => rank(x.a) - rank(y.a) || x.i - y.i).map((x) => x.a);
}

// Текст записки. Пароля здесь нет и быть не может: у функции для него нет параметра, пароль уходит отдельной кнопкой.
// name — логин; shown — имя, под которым человека видят другие (пусто — «#N» из fallback)
export function noteText(t, { name, shown, fallback, addresses }) {
  const P = t.set_people;
  const lines = [P.note_head];
  for (const a of addresses) lines.push(a.home ? P.note_home(a.url) : P.note_addr(a.url));
  lines.push(P.note_login(name), P.note_pass, P.note_phone, P.note_seen(shown || fallback || '', t.settings, t.set_tab_others));
  return lines.join('\n');
}
