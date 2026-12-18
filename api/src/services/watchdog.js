const { secret } = require('../utils/secrets.js');
const { OFFLINE } = require('../config/index.js');
const { version } = require('../../package.json');

// «Сторож»: раз в 5 минут сервер сам отмечается по адресу, который владелец вписал в «Настройках» (healthchecks.io, Uptime Kuma push
// и подобные). Пропал или завис сервер — сообщить об этом некому, кроме внешней службы: она сама пишет, когда отметок нет.
// По умолчанию адреса нет — тогда никуда ничего не уходит. Наружу идёт пустой запрос без данных пользователя, библиотеки и
// версий; адрес — секрет (в нём ключ проверки), хранится запечатанным (utils/secrets.js, watchdog). При OFFLINE=1 отметок нет
const EVERY_MS = 5 * 60e3;
const TIMEOUT_MS = 10e3;

class WatchdogService {
    constructor() {
        this.fetch = (...args) => fetch(...args);
        this.last = null;                // { at, ok, status? , error? } — для кнопки «Проверить» и строки в настройках
    }

    // Один запрос. error — короткое слово (timeout, network), не текст ошибки: в нём бывает адрес со ключом
    async ping() {
        const url = secret('watchdog');
        if (!url) return { ok: false, reason: 'off' };
        if (OFFLINE) return { ok: false, reason: 'offline' };
        const at = Date.now();
        try {
            const res = await this.fetch(url, { method: 'GET', headers: { 'User-Agent': `Mimikin/${version}` }, redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS) });
            this.last = { at, ok: res.ok, status: res.status };
            await res.arrayBuffer?.().catch(() => {});
        } catch (e) {
            this.last = { at, ok: false, error: e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'timeout' : 'network' };
        }
        return this.last;
    }

    status() {
        return { set: !!secret('watchdog'), last: this.last };
    }

    start() {
        const run = () => this.ping().then((r) => {
            // Одна строка в журнал при сбое: раз в 5 минут журнал не засоряем, повтор склеит сам журнал сервера
            if (r && r.ok === false && !r.reason) console.warn(`[Сторож] отметка не прошла (${r.status || r.error})`);
        }).catch(() => {});
        setInterval(run, EVERY_MS).unref();
        setTimeout(run, 20e3).unref();
    }
}

module.exports = new WatchdogService();
module.exports.WatchdogService = WatchdogService;
