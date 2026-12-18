const { deviceOf } = require('./gameErrors.js');

// Игра остановилась или не открылась у человека: владельцу — тост и одна строка в Telegram. Страница присылает это сама
// (GameFrame: движок правда встал; launchGame: порт игр не отвечает), сюда тревога доходит уже отобранной. Здесь только
// счёт: не чаще раза в час с одного устройства на одну игру, не больше двух в час от одного человека и пяти в час на всех, чтобы цикл сбоев не засыпал чат.
// Своя планка у человека нужна, чтобы тот, у кого падает несколько игр, не выбрал общие пять и не заглушил настоящий сбой у другого
// Своя авария владельца никого не зовёт: экран он видит сам; в журнал сервера она попадает так же, как чужая
const HOUR = 3600e3;
const PER_DEVICE = HOUR;
const MAX_PER_HOUR = 5;
const MAX_PER_PERSON = 2;
const KINDS = new Set(['crash', 'unreachable']);

// Текст ошибки от страницы: адреса и пути не нужны (в них имена папок), остаётся суть
function plain(text, max) {
    return String(text || '').replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '').replace(/(?:[A-Za-z]:)?[\\/][^\s'"]*[\\/]/g, '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
}

class GameTrouble {
    constructor() {
        this.seen = new Map();          // устройство + игра + вид → когда сообщали
        this.sent = [];                 // когда сообщали за последний час
        this.sentBy = new Map();        // человек → когда сообщали за последний час
        this.toOwner = () => {};        // (событие, данные) → сокет владельца
        this.telegram = null;           // services/telegram.js: gameTrouble()
    }

    setDependencies({ toOwner, telegram }) {
        if (toOwner) this.toOwner = toOwner;
        if (telegram) this.telegram = telegram;
    }

    // person — req.person, game — id игры, title — как её зовёт библиотека, body — { kind, message, plugin, origin, standalone }. Вернёт, ушла ли тревога владельцу
    async report(person, game, body = {}, ua = '', title = game) {
        const kind = KINDS.has(body.kind) ? body.kind : null;
        if (!kind) return { error: 'bad-kind' };
        const device = deviceOf(ua, !!body.standalone);
        const why = kind === 'crash' ? [/^[\w .()-]{1,80}\.js$/.test(body.plugin || '') ? body.plugin : '', plain(body.message, 160)].filter(Boolean).join(': ') : '';
        let origin = '';
        if (kind === 'unreachable') {
            try {
                const url = new URL(String(body.origin || ''));
                if (/^https?:$/.test(url.protocol)) origin = url.origin;
            } catch { /* адрес не прислали или он не адрес */ }
        }
        const who = person.isOwner ? 'owner' : person.name || person.id;
        console.warn(`[Игра ${kind === 'crash' ? 'остановилась' : 'не открылась'}] ${kind === 'crash' ? `${game} ` : ''}(${device}, ${who})${why ? `: ${why}` : ''}${origin ? ` — не ответил ${origin}` : ''}`);
        if (person.isOwner) return { told: false };

        const now = Date.now();
        this.sent = this.sent.filter((at) => now - at < HOUR);
        for (const [id, list] of this.sentBy) {
            const fresh = list.filter((at) => now - at < HOUR);
            if (fresh.length) this.sentBy.set(id, fresh); else this.sentBy.delete(id);
        }
        for (const [key, at] of this.seen) if (now - at >= PER_DEVICE) this.seen.delete(key);
        const key = [person.id, kind, kind === 'crash' ? game : '', device].join('|');
        const mine = this.sentBy.get(person.id) || [];
        if (this.seen.has(key) || this.sent.length >= MAX_PER_HOUR || mine.length >= MAX_PER_PERSON) return { told: false };
        this.seen.set(key, now);
        this.sent.push(now);
        this.sentBy.set(person.id, [...mine, now]);

        const info = { kind, game: kind === 'crash' ? game : '', title: kind === 'crash' ? title : '', name: who, device, why, origin };
        this.toOwner('game-trouble', { kind, game: info.game, title: info.title, name: who, device });
        await this.telegram?.gameTrouble(info).catch((e) => console.error('[Telegram]', e.message));
        return { told: true };
    }
}

module.exports = new GameTrouble();
module.exports.GameTrouble = GameTrouble;
module.exports.plain = plain;
