const crypto = require('crypto');
const { secret } = require('../utils/secrets.js');

// Сервер-посредник (TURN) для «Играть вместе»: свой coturn (общий секрет, вход по схеме REST) или Cloudflare Realtime TURN
// (ID ключа и API-токен; временный вход выдаёт их API). Наружу уходит только временный вход: ни общий секрет, ни токен —
// ни гостю, ни хозяину, ни в журнал
// Убранный хозяином или заблокированный гость сохраняет вход до конца срока: отозвать временный вход нельзя ни у coturn, ни у
// Cloudflare. Это принятая цена за один вход на вечер; кик из комнаты и блокировка его не отменяют
const TTL = 12 * 3600;                // с: дольше любой игры вечером; на середине срока комната берёт новый вход (together.js, sweep)
const RETRY_MS = 2 * 60e3;            // не ответили — пробуем снова через 2 минуты
const CHECK_TTL = 600;                // вход для «Проверить связь»: хватает на проверку, и сам скоро гаснет
const CHECK_KEEP = 5 * 60e3;          // один и тот же вход на 5 минут: заодно предел обращений к Cloudflare
const CHECK_KEEP_ERR = 20e3;          // ошибку помним недолго: владелец поправил сеть и жмёт снова
const CF_API = 'https://rtc.live.cloudflare.com/v1/turn/keys';

// Тестам: свои часы и свой fetch (настоящей сети в тестах нет)
const deps = { now: () => Date.now(), fetch: (...a) => fetch(...a) };

const COTURN_URL = /^turns?:[^\s]+$/i;
// Данные из чужого ответа уходят в браузеры, поэтому берём только знакомую форму: адреса stun:/turn:/turns:, без порта 53
// (через него гость мог бы стучаться в чужой DNS), не больше 6 адресов в записи и 3 записей
const ICE_URL = /^(stun|turns?):[A-Za-z0-9.\-[\]:]+(\?transport=(udp|tcp))?$/;
const TEXT_MAX = 512;

// Что настроено: { kind: 'coturn', urls, secret } | { kind: 'cloudflare', keyId, token } | null.
// .env главнее «Настроек»: TURN_SECRET + TURN_KEY_ID — Cloudflare (секрет здесь — API-токен), TURN_SECRET + TURN_URL — coturn.
// Строка в «Настройках» без kind — старая запись, это coturn
function config() {
    if (process.env.TURN_SECRET) {
        if (process.env.TURN_KEY_ID) return { kind: 'cloudflare', keyId: process.env.TURN_KEY_ID, token: process.env.TURN_SECRET };
        return coturn(process.env.TURN_URL, process.env.TURN_SECRET);
    }
    try {
        const o = JSON.parse(secret('turn') || 'null');
        if (!o) return null;
        if (o.kind === 'cloudflare') return o.keyId && o.token ? { kind: 'cloudflare', keyId: String(o.keyId), token: String(o.token) } : null;
        return coturn(o.url, o.secret);
    } catch { return null; }
}
function coturn(url, key) {
    const urls = String(url || '').split(/[\s,]+/).filter((u) => COTURN_URL.test(u)).slice(0, 4);
    return urls.length && key ? { kind: 'coturn', urls, secret: String(key) } : null;
}

// Вход по схеме coturn REST: имя «срок:метка», пароль — HMAC-SHA1 имени общим секретом, base64
function coturnLogin(cfg, label, ttl) {
    const now = deps.now();
    const username = `${Math.floor(now / 1000) + ttl}:${label}`;
    const credential = crypto.createHmac('sha1', cfg.secret).update(username).digest('base64');
    return { servers: [{ urls: cfg.urls, username, credential }], until: now + ttl * 1000, next: now + ttl * 500 };
}

// Ответ Cloudflare — чужие данные: оставляем только знакомые адреса и строки
function clean(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const s of list.slice(0, 3)) {
        const urls = (Array.isArray(s?.urls) ? s.urls : typeof s?.urls === 'string' ? [s.urls] : [])
            .filter((u) => typeof u === 'string' && u.length <= 200 && ICE_URL.test(u) && !/:53(\?|$)/.test(u)).slice(0, 6);
        if (!urls.length) continue;
        const entry = { urls };
        const turnUrl = urls.some((u) => /^turns?:/.test(u));
        const user = typeof s.username === 'string' && s.username.length <= TEXT_MAX ? s.username : '';
        const pass = typeof s.credential === 'string' && s.credential.length <= TEXT_MAX ? s.credential : '';
        if (turnUrl && !(user && pass)) continue;
        if (turnUrl) { entry.username = user; entry.credential = pass; }
        out.push(entry);
    }
    return out;
}

async function cloudflareLogin(cfg, ttl) {
    const now = deps.now();
    const fail = (error) => ({ error, next: now + RETRY_MS });
    let res;
    try {
        res = await deps.fetch(`${CF_API}/${encodeURIComponent(cfg.keyId)}/credentials/generate-ice-servers`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ ttl }),
            signal: AbortSignal.timeout(4000),
        });
    } catch (e) {
        // Текст ошибки сети может содержать адрес, но не токен; всё равно пишем только имя ошибки
        console.warn('[Вместе] Cloudflare TURN:', e?.name || 'error');
        return fail('unreachable');
    }
    if (res.status === 401 || res.status === 403 || res.status === 404) { console.warn('[Вместе] Cloudflare TURN:', res.status); return fail('refused'); }
    if (!(res.status >= 200 && res.status < 300)) { console.warn('[Вместе] Cloudflare TURN:', res.status); return fail('unreachable'); }
    let servers = [];
    try { servers = clean((await res.json())?.iceServers); } catch { /* не JSON — как пустой ответ */ }
    if (!servers.length) { console.warn('[Вместе] Cloudflare TURN: пустой ответ'); return fail('unreachable'); }
    return { servers, until: now + ttl * 1000, next: now + ttl * 500 };
}

// Временный вход на комнату (label — её номер). null — посредника нет; { error, next } — не вышло, пробовать после next
async function issue(label, ttl = TTL, cfg = config()) {
    if (!cfg) return null;
    return cfg.kind === 'cloudflare' ? cloudflareLogin(cfg, ttl) : coturnLogin(cfg, label, ttl);
}

// POST /api/settings/turn: Cloudflare — пробный вход на минуту; неверный ключ → { ok: false }, не ответили → null (сохраняем,
// как другие ключи). Свой coturn запросом не проверить (отвечает только по UDP/TCP): его проверит «Проверить связь» в браузере
async function check(value) {
    let o;
    try { o = JSON.parse(value); } catch { return null; }
    if (o?.kind !== 'cloudflare') return null;
    const r = await issue('check', 60, { kind: 'cloudflare', keyId: String(o.keyId), token: String(o.token) });
    return r?.error === 'refused' ? { ok: false } : r?.error ? null : { ok: true };
}

// «Проверить связь» в настройках: вход на 10 минут, один и тот же 5 минут — повторные нажатия Cloudflare не будят
let cached = null;
async function checkIce() {
    if (cached && deps.now() < cached.until) return cached.value;
    const at = deps.now();
    const r = await issue(`check-${crypto.randomBytes(6).toString('hex')}`, CHECK_TTL);
    const value = !r ? { turn: null, error: 'none' } : r.error ? { turn: null, error: r.error } : { turn: r.servers, error: '' };
    cached = { value, until: at + (value.error ? CHECK_KEEP_ERR : CHECK_KEEP) };
    return value;
}
// Настройки поменялись — прежняя проверка не годится
const forget = () => { cached = null; };

module.exports = { config, issue, check, checkIce, forget, deps, TTL, RETRY_MS };
