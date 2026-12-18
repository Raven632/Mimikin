const dbService = require('../db/database.js');
const { seal, unseal } = require('../utils/secrets.js');
const { newKey, KEY_PREFIX, HELPER_PROTOCOL } = require('../helper/protocol.js');
const { version } = require('../../package.json');

// Помощники разбора картинок: другой компьютер, лучше с видеокартой, забирает кадры по сети и считает на них модели
// (routes/helper.js). Здесь — их строки в базе: ключ, имя, пауза, отзыв, кто и сколько посчитал. Ключ — «mh1.<id>.<секрет>»; секрет
// лежит запечатанным (utils/secrets.js, seal), привязан к строке и показывается один раз, при создании и в «Новой команде».
// Сам секрет по сети не ходит: им подписывают запросы и ответы (helper/protocol.js).
//
// Доска работ (services/pictureWork.js) узнаёт от этой службы одно: onRevoke(fn) — аренды ключа надо снять (пауза, отзыв,
// новая команда). Что помощник на связи, доска знает сама, по его запросам.
const ONLINE_MS = 60 * 1000;
const SEEN_SAVE_MS = 60 * 1000;
const RATE_MS = 10 * 60 * 1000;
const NAME_MAX = 40;
// compose (8) — не ответ модели, а строка о кадре, который склеил помощник (pictureWork.js, frameUpload): по ней «Отозвать и
// пересчитать» находит файлы кадра. В «кадры» и «в минуту» такие строки не считаются: это не разобранный кадр
const KINDS = { embeds: 1, tags: 2, faces: 4, compose: 8 };
const MODEL_BITS = 7;

const secretName = (id) => `helper:${id}`;

class HelperStore {
    constructor() {
        this.seen = new Map();       // id → { at, ip, old } — что помощник сказал последним, без записи в базу на каждый запрос
        this.saved = new Map();      // id → когда last_seen ушёл в базу: не чаще раза в минуту
        this.revokers = [];
        this.getDb = () => dbService.get();
    }

    onRevoke(fn) {
        this.revokers.push(fn);
    }

    // Аренды этого ключа больше недействительны. Ошибка доски не должна мешать отзыву: ключ уже снят
    drop(id) {
        for (const fn of this.revokers) {
            try { fn(id); } catch (e) { console.warn('[Помощники]', e.message); }
        }
    }

    // Строка и открытый секрет. null — такого нет, отозван, секрета нет (восстановлен из копии) или не расшифровать
    async find(id) {
        if (!/^[0-9a-f]{8}$/.test(String(id))) return null;
        const row = await this.getDb().get('SELECT * FROM analysis_helpers WHERE id = ?', [id]);
        if (!row || row.revoked_at) return null;
        const secret = unseal(row.secret, secretName(id));
        return secret ? { ...row, secretPlain: secret } : null;
    }

    async create({ name, kind }) {
        const db = this.getDb();
        const list = await db.all('SELECT name FROM analysis_helpers WHERE revoked_at = 0');
        // Компьютер 1, 2…: следующий свободный номер, а не число строк (прежнего могли отозвать)
        let n = list.length + 1;
        while (list.some((r) => r.name === `Компьютер ${n}`)) n++;
        const { id, secret, key } = newKey();
        await db.run('INSERT INTO analysis_helpers (id, name, secret, kind, created_at) VALUES (?, ?, ?, ?, ?)',
            [id, cleanName(name) || `Компьютер ${n}`, seal(secret, secretName(id)), kind === 'gpu' ? 'gpu' : 'cpu', Date.now()]);
        return { id, key };
    }

    // Новый секрет той же строке: старый ключ перестаёт работать сразу, работа и статистика остаются. Ключ после восстановления
    // из копии (секрет пуст) заводится так же. kind можно сменить: компьютеру поставили видеокарту
    async renew(id, { kind } = {}) {
        const db = this.getDb();
        const row = await db.get('SELECT id FROM analysis_helpers WHERE id = ? AND revoked_at = 0', [id]);
        if (!row) return null;
        // id в ключе тот же, меняется только секрет
        const { secret } = newKey();
        const fresh = `${KEY_PREFIX}.${id}.${secret}`;
        await db.run('UPDATE analysis_helpers SET secret = ?, kind = COALESCE(?, kind) WHERE id = ?',
            [seal(secret, secretName(id)), kind ? (kind === 'gpu' ? 'gpu' : 'cpu') : null, id]);
        this.seen.delete(id);
        await db.run('UPDATE analysis_helpers SET mismatch = 0 WHERE id = ?', [id]);
        this.drop(id);
        return { id, key: fresh };
    }

    // Галочка «вход не из домашней сети» у ключа: по умолчанию выключена
    async setOutside(id, outside) {
        const r = await this.getDb().run('UPDATE analysis_helpers SET outside = ? WHERE id = ? AND revoked_at = 0', [outside ? 1 : 0, id]);
        return !!r.changes;
    }

    // Пускать ли этот ключ из чужой сети: до разбора тела и подписи, поэтому только по номеру и без расшифровки секрета
    async outsideOk(id) {
        if (!/^[0-9a-f]{8}$/.test(String(id))) return false;
        const row = await this.getDb().get('SELECT outside FROM analysis_helpers WHERE id = ? AND revoked_at = 0', [id]);
        return !!row?.outside;
    }

    async setPaused(id, paused) {
        const r = await this.getDb().run('UPDATE analysis_helpers SET paused = ? WHERE id = ? AND revoked_at = 0', [paused ? 1 : 0, id]);
        if (!r.changes) return false;
        // Причина паузы живёт рядом с самой паузой: снял пауза — забыта, и после перезапуска «Ответы не сходятся» остаётся
        if (paused) this.drop(id); else await this.getDb().run('UPDATE analysis_helpers SET mismatch = 0 WHERE id = ?', [id]);
        return true;
    }

    // Контрольные кадры не сошлись (pictureWork.js, 'mismatch'): пауза с причиной
    async markMismatch(id) {
        if (!(await this.setPaused(id, true))) return false;
        await this.getDb().run('UPDATE analysis_helpers SET mismatch = 1 WHERE id = ?', [id]);
        return true;
    }

    // «Отозвать и пересчитать»: пометка ставится до отзыва ключа и держится, пока ответы не сняты, — перезапуск посреди
    // снятия не оставит ответы помощника навсегда. Отозванный, но недосчитанный, ещё «есть»: повторный вызов доделает
    // → null (нет такого или отозван и досчитан), иначе { revoked }
    async recallState(id) {
        if (!/^[0-9a-f]{8}$/.test(String(id))) return null;
        const row = await this.getDb().get('SELECT revoked_at, recall_pending FROM analysis_helpers WHERE id = ?', [id]);
        if (!row || (row.revoked_at && !row.recall_pending)) return null;
        return { revoked: !!row.revoked_at };
    }

    markRecall(id, pending) {
        return this.getDb().run('UPDATE analysis_helpers SET recall_pending = ? WHERE id = ?', [pending ? 1 : 0, id]);
    }

    async pendingRecalls() {
        return (await this.getDb().all('SELECT id FROM analysis_helpers WHERE recall_pending = 1')).map((r) => r.id);
    }

    // Кадры, ответы на которые принял этот помощник, — для «Отозвать и пересчитать»
    workOf(id) {
        return this.getDb().all('SELECT game, key, kinds FROM helper_work WHERE helper_id = ?', [id]);
    }

    // Ответы сняты — строки о них больше не нужны (кадр посчитает сервер)
    async clearWork(id) {
        await this.getDb().run('DELETE FROM helper_work WHERE helper_id = ?', [id]);
    }

    // Секрет стирается, аренды снимаются, следующий запрос с этим ключом получит 401. Строка остаётся: по ней helper_work
    // помнит, чьи это ответы
    async revoke(id) {
        const r = await this.getDb().run("UPDATE analysis_helpers SET secret = '', revoked_at = ? WHERE id = ? AND revoked_at = 0", [Date.now(), id]);
        if (!r.changes) return false;
        this.seen.delete(id);
        this.drop(id);
        return true;
    }

    // Запрос помощника с верной подписью. В базу last_seen идёт не чаще раза в минуту; hello приносит и сведения о машине
    async touch(id, { ip = '', info = null, skew = null } = {}, now = Date.now()) {
        const prev = this.seen.get(id) || {};
        this.seen.set(id, { ...prev, at: now, ip });
        const fields = {};
        if (info) {
            Object.assign(fields, { device: info.device, app: info.app, tmpfs: info.tmpfs ? 1 : 0 });
        }
        if (skew !== null) fields.clock_skew = skew;
        const late = now - (this.saved.get(id) || 0) >= SEEN_SAVE_MS;
        if (!late && !info) return;
        this.saved.set(id, now);
        const names = Object.keys(fields);
        await this.getDb().run(`UPDATE analysis_helpers SET last_seen = ?, last_ip = ?${names.map((n) => `, ${n} = ?`).join('')} WHERE id = ?`,
            [now, ip, ...names.map((n) => fields[n]), id]);
    }

    // hello вернул 409: в списке — «Устарел», пока не придёт hello, который прошёл
    markOld(id, old) {
        this.seen.set(id, { ...(this.seen.get(id) || {}), old: !!old });
    }

    // Склейка кадров у помощника сейчас: { on, reason } из pictureWork.composeGate (hello и каждая аренда). В памяти, как old:
    // после перезапуска сервера первая же аренда помощника скажет это снова
    markCompose(id, state) {
        this.seen.set(id, { ...(this.seen.get(id) || {}), compose: state ? { on: !!state.on, reason: state.on ? '' : String(state.reason || '') } : null });
    }

    // Принятые ответы: [{ game, key, kinds }] — по строке на кадр, одним куском. Тот же кадр ещё раз — маски сливаются.
    // Ответы двух аренд приходят разом, а соединение с базой одно: пачки пишутся по очереди, и не BEGIN, а SAVEPOINT —
    // BEGIN поверх чужой открытой транзакции падал («cannot start a transaction within a transaction»), и строки пачки
    // пропадали: «Отозвать и пересчитать» потом не находил эти кадры
    recordWork(id, rows, now = Date.now()) {
        if (!rows.length) return Promise.resolve();
        const job = (this.writing || Promise.resolve()).then(() => this.writeWork(id, rows, now));
        this.writing = job.catch(() => {});
        return job;
    }

    async writeWork(id, rows, now) {
        const db = this.getDb();
        await db.exec('SAVEPOINT helper_work');
        try {
            for (const r of rows) {
                await db.run(`INSERT INTO helper_work (helper_id, game, key, kinds, at) VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT(game, key) DO UPDATE SET helper_id = excluded.helper_id, kinds = helper_work.kinds | excluded.kinds, at = excluded.at`,
                [id, r.game, r.key, r.kinds, now]);
            }
            await db.run('UPDATE analysis_helpers SET frames = frames + ? WHERE id = ?', [rows.filter((r) => r.kinds & MODEL_BITS).length, id]);
            await db.exec('RELEASE helper_work');
        } catch (e) {
            await db.exec('ROLLBACK TO helper_work').then(() => db.exec('RELEASE helper_work')).catch(() => {});
            throw e;
        }
    }

    // Кадров в минуту по принятым ответам за последние 10 минут
    async rate(id, now = Date.now()) {
        const { n } = await this.getDb().get('SELECT COUNT(*) AS n FROM helper_work WHERE helper_id = ? AND at > ? AND (kinds & ?) != 0', [id, now - RATE_MS, MODEL_BITS]);
        return Math.round(n / (RATE_MS / 60000));
    }

    // Для «Настроек». state: never, online, seen, paused, old, nokey. Секрет наружу не идёт
    async list(now = Date.now()) {
        const rows = await this.getDb().all('SELECT * FROM analysis_helpers WHERE revoked_at = 0 ORDER BY created_at, id');
        const out = [];
        for (const r of rows) {
            const live = this.seen.get(r.id) || {};
            const at = Math.max(r.last_seen, live.at || 0);
            let state = 'seen';
            if (!r.secret) state = 'nokey';
            else if (r.paused) state = r.mismatch ? 'mismatch' : 'paused';
            else if (live.old) state = 'old';
            else if (!at) state = 'never';
            else if (now - at < ONLINE_MS) state = 'online';
            out.push({
                id: r.id, name: r.name, kind: r.kind, device: r.device, app: r.app, state, lastSeen: at, lastIp: live.ip || r.last_ip,
                frames: r.frames, rate: await this.rate(r.id, now), compose: live.compose || null, clockSkew: r.clock_skew, tmpfs: !!r.tmpfs, paused: !!r.paused, outside: !!r.outside,
            });
        }
        return out;
    }
}

const cleanName = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);

// Образ помощника. Для видеокарты — <реестр>/mimikin-helper:latest рядом с готовым образом сервера (MIMIKIN_IMAGE, без тега): кто
// выкладывает свой образ сервера, кладёт туда и образ помощника (Dockerfile.helper). Без видеокарты у
// готового образа — он сам с командой helper (тег — точная версия сервера, и CUDA на этот компьютер не качается). Сервер собран из
// исходников — образ помощника берётся по умолчанию, одинаковый для обоих видов (без --gpus он сам считает на процессоре) или
// вписанный в поле «Образ помощника», например собранный у себя: docker build -f Dockerfile.helper
const DEFAULT_IMAGE = 'mimikin-helper:latest';
const IMAGE_RE = /^[A-Za-z0-9][A-Za-z0-9._\/:@-]{0,199}$/;
const imageOf = ({ kind, image }, env = process.env, ver = version) => {
    const base = String(env.MIMIKIN_IMAGE || '').trim();
    if (base && IMAGE_RE.test(base)) return kind === 'gpu' ? { image: `${base.replace(/[^/]*$/, '')}mimikin-helper:latest`, tail: '' } : { image: `${base}:${ver}`, tail: ' helper' };
    const own = String(image || '').trim();
    return { image: own && IMAGE_RE.test(own) ? own : DEFAULT_IMAGE, tail: '' };
};

// Адрес сервера для помощника: http(s), без логина, пути и запроса — по нему он ходит на /api/helper
const addressOf = (raw) => {
    let u;
    try { u = new URL(String(raw || '').trim()); } catch { return null; }
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) return null;
    // Адрес попадает в строку команды, а её копируют в оболочку: хост только из букв, цифр, точки, дефиса или [IPv6]
    if (!/^(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])$/.test(u.hostname)) return null;
    return u.origin;
};

// Одна строка, одинаково для PowerShell, cmd и bash: ни кавычек, ни переносов. Ключ в -e виден в docker inspect на той машине:
// для своего компьютера это нормально
function commandOf({ kind, key, address, image }, env = process.env, ver = version) {
    const img = imageOf({ kind, image }, env, ver);
    const cmd = ['docker run -d --name mimikin-helper --restart unless-stopped', kind === 'gpu' ? '--gpus all' : '-e MIMIKIN_HELPER_EP=cpu',
        `-e MIMIKIN_URL=${address}`, `-e MIMIKIN_HELPER=${key}`, '-v mimikin-helper-models:/models --tmpfs /tmp'].filter(Boolean).join(' ');
    const update = `docker pull ${img.image} && docker rm -f -v mimikin-helper`;
    return { image: img.image, command: `${cmd} ${img.image}${img.tail}`, update };
}

module.exports = new HelperStore();
module.exports.HelperStore = HelperStore;
module.exports.commandOf = commandOf;
module.exports.addressOf = addressOf;
module.exports.imageOf = imageOf;
module.exports.cleanName = cleanName;
module.exports.IMAGE_RE = IMAGE_RE;
module.exports.KINDS = KINDS;
module.exports.PROTOCOL = HELPER_PROTOCOL;
