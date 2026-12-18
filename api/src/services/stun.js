const dgram = require('dgram');

// Свой маленький STUN для «Играть вместе» (RFC 5389, только Binding): браузер спрашивает «с какого адреса ты меня видишь» и
// получает его в ответе (XOR-MAPPED-ADDRESS). Зачем: браузеры прячут свои адреса в сети за именами *.local, и по Tailscale
// (там нет multicast) или в Wi-Fi с изоляцией клиентов такие имена не находятся — прямой дороги нет. Адрес, который видит
// наш сервер, — это и есть адрес в домашней сети или 100.x в Tailscale: по нему браузеры находят друг друга сами.
// Чужой службы (Google STUN) не нужно. Порт — STUN_PORT (по умолчанию 3478, 0 — выключен); занят — работаем без него.
// Отвечаем только на правильный запрос Binding с «волшебным числом»: ответ ненамного больше запроса, усилителя из него нет.
// Но запрос с подделанным адресом отправителя ушёл бы ответом на чужой адрес — поэтому и счёт (allow). Порт — для дома и
// Tailscale; на роутере его не открывают (README)
const MAGIC = 0x2112a442;
const BINDING = 0x0001;
const SUCCESS = 0x0101;
const XOR_MAPPED = 0x0020;

// Ответ на запрос или null (не STUN, не Binding, битый)
function answer(msg, rinfo) {
    if (!Buffer.isBuffer(msg) || msg.length < 20 || msg.length > 1024) return null;
    const type = msg.readUInt16BE(0);
    const len = msg.readUInt16BE(2);
    if (type !== BINDING || msg.readUInt32BE(4) !== MAGIC || len % 4 || 20 + len > msg.length) return null;
    const tid = msg.subarray(8, 20);
    // Сокет на двух стеках видит адрес IPv4 как ::ffff:a.b.c.d — отвечаем как IPv4
    let address = String(rinfo.address || '');
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    if (mapped) address = mapped[1];
    const v4 = /^\d+\.\d+\.\d+\.\d+$/.test(address);
    let raw;
    if (v4) raw = Buffer.from(address.split('.').map(Number));
    else {
        raw = ipv6Bytes(address);
        if (!raw) return null;
    }
    const xorKey = Buffer.concat([Buffer.alloc(4), tid]);
    xorKey.writeUInt32BE(MAGIC, 0);
    const value = Buffer.alloc(4 + raw.length);
    value.writeUInt8(0, 0);
    value.writeUInt8(v4 ? 0x01 : 0x02, 1);
    value.writeUInt16BE((rinfo.port ^ (MAGIC >>> 16)) & 0xffff, 2);
    for (let i = 0; i < raw.length; i++) value[4 + i] = raw[i] ^ xorKey[i];
    const attr = Buffer.alloc(4);
    attr.writeUInt16BE(XOR_MAPPED, 0);
    attr.writeUInt16BE(value.length, 2);
    const head = Buffer.alloc(20);
    head.writeUInt16BE(SUCCESS, 0);
    head.writeUInt16BE(attr.length + value.length, 2);
    head.writeUInt32BE(MAGIC, 4);
    tid.copy(head, 8);
    return Buffer.concat([head, attr, value]);
}

// «fe80::1%eth0», «2001:db8::1» → 16 байт
function ipv6Bytes(text) {
    const s = text.replace(/%.*$/, '');
    const halves = s.split('::');
    if (halves.length > 2) return null;
    const part = (h) => (h ? h.split(':') : []);
    const head = part(halves[0]);
    const tail = halves.length === 2 ? part(halves[1]) : [];
    const fill = 8 - head.length - tail.length;
    if (fill < 0 || (halves.length === 1 && fill !== 0)) return null;
    const groups = [...head, ...Array(fill).fill('0'), ...tail];
    const out = Buffer.alloc(16);
    for (let i = 0; i < 8; i++) {
        const n = parseInt(groups[i], 16);
        if (!/^[0-9a-f]{1,4}$/i.test(groups[i]) || Number.isNaN(n)) return null;
        out.writeUInt16BE(n, i * 2);
    }
    return out;
}

// Не больше PER_ADDR ответов в секунду на адрес: браузеру при сборе адресов хватает нескольких запросов. И не больше ADDRS
// разных адресов за секунду — столько браузеров у домашней библиотеки не бывает, а память под счёт не растёт от потока
const PER_ADDR = 20;
const ADDRS = 5000;
const counted = { at: 0, n: new Map() };
function allow(address, now = Date.now()) {
    // Новая секунда — новый счёт; часы перевели назад — тоже
    if (now < counted.at || now - counted.at >= 1000) { counted.at = now; counted.n.clear(); }
    const n = (counted.n.get(address) || 0) + 1;
    if (n === 1 && counted.n.size >= ADDRS) return false;
    counted.n.set(address, n);
    return n <= PER_ADDR;
}

const state = { port: 0, listen: 0, status: 'off', socket: null, gen: 0 };

function stop() {
    state.gen++;
    try { state.socket?.close(); } catch { /* уже закрыт */ }
    state.socket = null;
    state.status = 'off';
}

// port — какой порт сообщать браузерам (снаружи), listen — какой слушать здесь (в Docker — свой, 3478). 0 — выключить
function start(port, listen = port) {
    stop();
    counted.n.clear();
    state.port = Number(port) || 0;
    state.listen = Number(listen) || state.port;
    if (!state.port) return Promise.resolve(status());
    // Порт сменили, пока открывался прежний: опоздавший сокет закрывается сам
    const gen = ++state.gen;
    return new Promise((resolve) => {
        const open = (type) => {
            const sock = dgram.createSocket(type === 'udp6' ? { type, ipv6Only: false } : { type });
            sock.on('message', (msg, rinfo) => {
                const out = answer(msg, rinfo);
                if (out && allow(rinfo.address)) sock.send(out, rinfo.port, rinfo.address, () => {});
            });
            let bound = false;
            sock.on('error', (e) => {
                // Открытый сокет: ошибку отправки одному браузеру не считаем поломкой службы (и процесс не падает)
                if (bound) return console.warn('[Вместе] STUN:', e.code || e.message);
                try { sock.close(); } catch { /* */ }
                if (gen !== state.gen) return resolve(status());
                // Без IPv6 в системе — только IPv4. Порт занят — без STUN: «Играть вместе» тогда работает в обычной домашней сети
                if (type === 'udp6' && e.code !== 'EADDRINUSE') return open('udp4');
                state.status = e.code === 'EADDRINUSE' ? 'taken' : 'error';
                console.warn(`[Вместе] STUN на UDP ${state.listen} не открыт: ${e.code || e.message}`);
                resolve(status());
            });
            sock.bind(state.listen, () => {
                bound = true;
                if (gen !== state.gen) { sock.close(); return resolve(status()); }
                state.socket = sock;
                state.status = 'on';
                sock.unref();
                resolve(status());
            });
        };
        open('udp6');
    });
}

// Для «Настроек» и для комнат: порт отдаём браузерам, только когда он и правда открыт
const status = () => ({ port: state.port, listen: state.listen, status: state.status });
const port = () => (state.status === 'on' ? state.port : 0);

module.exports = { answer, allow, start, stop, status, port, PER_ADDR };
