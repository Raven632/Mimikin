// Помощники для служб, что ходят по таймеру (seedbox, вторая установка, «Входящие»): сбой не должен писаться в журнал каждую
// минуту и не должен повторяться без пауз.

// Пауза после fails неудач подряд: base, 2·base, 4·base … не больше max (как slowDown() в services/myjd.js)
const backoff = (fails, base, max) => (fails > 0 ? Math.min(base * 2 ** (fails - 1), max) : 0);

// «Об этом уже сказали»: say() пишет в console.error, только если такой же ключ не писали в прошлом проходе и не писали
// в этом. end() забывает ключи, которых в этом проходе не было: беда прошла, вернётся — скажем снова. Память — по числу
// проблем одного прохода
class Said {
    constructor(method = 'error') {
        this.method = method;
        this.old = new Set();
        this.now = new Set();
    }

    begin() { this.now = new Set(); }

    say(key, ...args) {
        const again = this.old.has(key) || this.now.has(key);
        this.now.add(key);
        if (again) return false;
        console[this.method](...args);
        return true;
    }

    end() { this.old = this.now; }
}

module.exports = { backoff, Said };
