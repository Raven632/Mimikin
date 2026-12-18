// Обновление ждёт, пока в библиотеке не играют. Скрипт выкладки (deploy/pull-deploy.sh) раз в минуту, пока ждёт новое
// обновление, спрашивает приложение «можно ставить?» (POST /api/deploy/gate, изнутри контейнера): перезапуск посреди игры
// обрывает комнату «Играть вместе», распаковку и перевод. Здесь решается ответ и помнится, чего ждём, — страница владельца
// показывает полосу «Обновление ждёт» и кнопку «Установить сейчас». Всё в памяти: после перезапуска (обновление встало)
// ждать больше нечего, а сам скрипт ждёт не дольше трёх часов от первого появления обновления
const SHA = /^[0-9a-f]{7,40}$/;
// Скрипт спрашивает раз в минуту; нет вестей дольше этого — ждать перестали (поставили, откатили, коммит ушёл)
const STALE_MS = 3 * 60e3;

// Что сейчас нельзя обрывать. Источники берём в момент вопроса: тесты подставляют свои (deps.sources)
const sources = () => {
    const handoff = require('../routes/handoff.js');
    const together = require('../routes/together.js');
    const uploads = require('./uploads.js');
    const translate = require('./translate.js');
    const now = Date.now();
    let play = 0;
    for (const tabs of handoff.live.values()) for (const e of tabs.values()) if (now - e.at <= handoff.TTL) play++;
    return {
        play,
        together: together.rooms.size,
        unpack: uploads.jobs.size + uploads.writing.size,
        // Прогон «по ходу игры», что сделал своё и ждёт новых карт (idle), не держит: он продолжится сам после перезапуска
        translate: translate.current && !translate.current.idle ? 1 : 0,
    };
};

const deps = { now: () => Date.now(), sources, emit: () => {}, notify: async () => {} };

class DeployWait {
    constructor() {
        this.bootedAt = Date.now() - process.uptime() * 1000;
        this.reset();
    }

    reset() {
        // sha — коммит, который ждёт; since, deadline — секунды (как у скрипта), reportedAt — когда скрипт спрашивал в последний раз
        this.state = { sha: '', since: 0, deadline: 0, reportedAt: 0, go: false, now: false, told: '', key: '' };
    }

    // [{ kind, n }] — что идёт сейчас
    busy() {
        const s = deps.sources();
        return Object.entries(s).filter(([, n]) => n > 0).map(([kind, n]) => ({ kind, n }));
    }

    // Ответ скрипту: go — можно ставить. Любые неполадки (чужой sha, мусор) — go: ждать по подсказке из воздуха нельзя
    gate({ sha, since, deadline } = {}) {
        if (typeof sha !== 'string' || !SHA.test(sha)) return { go: true };
        const st = this.state;
        if (st.sha !== sha) { this.reset(); Object.assign(this.state, { sha }); }
        // Сроки — секунды от скрипта; чужое число страницей не показываем: вне разумных границ считаем «неизвестно»
        const nowSec = Math.floor(deps.now() / 1000);
        const okSince = Number.isFinite(since) && since > 0 && since <= nowSec + 60;
        const okDeadline = okSince && Number.isFinite(deadline) && deadline >= since && deadline <= since + 24 * 3600;
        Object.assign(this.state, { since: okSince ? since : 0, deadline: okDeadline ? deadline : 0, reportedAt: deps.now() });
        const busy = this.busy();
        this.state.go = this.state.now || !busy.length;
        this.changed(busy);
        // Одно сообщение на обновление, когда оно встало в ожидание
        if (!this.state.go && this.state.told !== sha) {
            this.state.told = sha;
            Promise.resolve().then(() => deps.notify(this.status())).catch((e) => console.error('[Обновление]', e.message));
        }
        return { go: this.state.go };
    }

    status() {
        const st = this.state;
        const fresh = !!st.sha && deps.now() - st.reportedAt < STALE_MS;
        return {
            waiting: fresh && !st.go,
            installing: fresh && st.go,
            sha: fresh ? st.sha : '',
            since: fresh ? st.since * 1000 : 0,
            deadline: fresh ? st.deadline * 1000 : 0,
            now: st.now,
            busy: fresh && !st.go ? this.busy() : [],
            bootedAt: Math.round(this.bootedAt),
        };
    }

    // «Установить сейчас»: только пока что-то ждёт; следующий вопрос скрипта (через минуту) получит go
    installNow() {
        if (!this.status().waiting) return this.status();
        this.state.now = true;
        this.state.go = true;
        this.changed(this.busy());
        return this.status();
    }

    // Владельцу — по сокету, когда изменилось, что ждём (не каждую минуту)
    changed(busy) {
        const key = `${this.state.sha}|${this.state.go}|${busy.map((b) => `${b.kind}${b.n}`).join(',')}`;
        if (key === this.state.key) return;
        this.state.key = key;
        deps.emit('deploy-wait', this.status());
    }
}

module.exports = new DeployWait();
module.exports.DeployWait = DeployWait;
module.exports.deps = deps;
module.exports.STALE_MS = STALE_MS;
