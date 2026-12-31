// «Настройки → Службы»: по каждой службе — есть ли ключ, отвечает ли она, сколько осталось и когда
// лимит обновится. Остаток — у самой службы, где она его отдаёт бесплатно: DeepL (/v2/usage) и ScraperAPI
// (/account) — эти запросы ни знаков, ни кредитов не тратят. Microsoft и Google по одному ключу остаток не
// отдают — там наш счётчик (services/translate.js считает отправленные знаки), так и помечено (local).
// Telegram и LibreTranslate — только «отвечает ли». У нейросети лимита месяца нет: у DeepSeek — остаток на счёте (/user/balance,
// тоже бесплатно) и $ за месяц по нашей цене; у другой службы — знаки за месяц. Ответ храним 5 минут: окно настроек открывают часто
const { secret } = require('../utils/secrets.js');
const { llmConfig, isDeepSeek } = require('./llm.js');

const TTL_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 15 * 1000;

// Первое число следующего месяца (UTC) — так считает и наш счётчик (месяц по UTC)
const nextMonth = (now) => {
    const d = new Date(now);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
};

// Следующая дата обновления подписки ScraperAPI: тот же день месяца, что у даты подписки
function nextRenewal(since, now) {
    const start = new Date(since);
    if (Number.isNaN(start.getTime())) return null;
    const d = new Date(now);
    let at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), Math.min(start.getUTCDate(), 28));
    if (at <= now) at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, Math.min(start.getUTCDate(), 28));
    return at;
}

const getJson = async (url, headers = {}) => {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const data = await res.json().catch(() => null);
    return { status: res.status, ok: res.ok, data };
};

class QuotaService {
    constructor() {
        this.translate = null;     // services/translate.js — счётчики Microsoft и Google, лимиты, проверка ключей
        this.scraper = null;       // services/scraper.js — дневной запас ScraperAPI
        this.telegram = null;
        this.cache = null;
        this.pending = null;
        this.generation = 0;        // растёт, когда сменили ключ: ответ, начатый раньше, в память не идёт
        this.deeplLast = null;      // последний ответ /v2/usage (deeplCached)
    }

    // Ключ сменился — сводку спросить заново
    invalidate() {
        this.generation++;
        this.cache = null;
        this.pending = null;
        this.deeplLast = null;
    }

    // Остаток DeepL не старше maxAge — для перевода (services/translate.js, deeplBack): он спрашивает перед каждой пачкой, вернулся
    // ли DeepL, а /v2/usage хватит раза в 5 минут. Запоминается и «не ответил» — иначе каждая пачка ждала бы его таймаут.
    // at — когда спросили
    async deeplCached({ maxAge = TTL_MS, now = Date.now() } = {}) {
        if (this.deeplLast && now - this.deeplLast.at < maxAge) return this.deeplLast;
        return this.deepl();
    }

    setDependencies({ translate, scraper, telegram }) {
        Object.assign(this, { translate, scraper, telegram });
    }

    // ok: true — отвечает и принял ключ, false — не принял, null — не ответил или проверить нельзя. Каждый ответ запоминается
    // (deeplLast, с временем at) — для deeplCached
    async deepl() {
        const at = Date.now();
        const gen = this.generation;
        const out = await this.deeplAsk();
        if (gen === this.generation) this.deeplLast = { ...out, at };
        return { ...out, at };
    }

    // Строка «Настроек»: DeepL отвечает и называет остаток, а переводить отказывается (отметка translate.js стоит) — так и сказать.
    // Лишнего запроса нет: deeplBack берёт этот же ответ
    async deeplState(now) {
        const out = await this.deepl();
        if (!out.ok || !(await this.translate.exhausted('deepl', now)) || (await this.translate.deeplBack(now))) return out;
        return { ...out, exhausted: true };
    }

    async deeplAsk() {
        const key = secret('deepl');
        if (!key) return { key: false };
        const host = key.endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com';
        try {
            const r = await getJson(`${host}/v2/usage`, { Authorization: `DeepL-Auth-Key ${key}` });
            if (r.status === 403) return { key: true, ok: false };
            if (!r.ok || !r.data) return { key: true, ok: null };
            const used = Number(r.data.character_count) || 0;
            const limit = Number(r.data.character_limit) || 0;
            // Pro отдаёт границы расчётного периода; бесплатный — нет: тогда «в начале месяца подписки»
            const end = Date.parse(r.data.end_time || '') || null;
            return { key: true, ok: true, unit: 'chars', used, limit, left: Math.max(0, limit - used), resetAt: end, from: 'service' };
        } catch (e) {
            return { key: true, ok: null };
        }
    }

    async scraperapi(now) {
        const key = secret('scraper');
        if (!key) return { key: false };
        const today = this.scraper ? await this.scraper.scraperDayState() : null;
        try {
            const r = await getJson(`https://api.scraperapi.com/account?api_key=${encodeURIComponent(key)}`);
            if (r.status === 401 || r.status === 403) return { key: true, ok: false, today };
            if (!r.ok || !r.data) return { key: true, ok: null, today };
            const used = Number(r.data.requestCount) || 0;
            const limit = Number(r.data.requestLimit) || 0;
            return {
                key: true, ok: true, unit: 'credits', used, limit, left: Math.max(0, limit - used),
                resetAt: nextRenewal(r.data.subscriptionDate, now), from: 'service', today,
            };
        } catch (e) {
            return { key: true, ok: null, today };
        }
    }

    // Microsoft, Google: остатка служба не отдаёт — наш счётчик за месяц и бесплатный лимит
    async counted(engine, now) {
        if (!secret(engine)) return { key: false };
        const used = await this.translate.usage(engine, now);
        const limit = this.translate.FREE[engine] || 0;
        const exhausted = await this.translate.exhausted(engine, now);
        // «Отвечает ли» по ключу не узнать без перевода (знаки) — ok неизвестно; кончился лимит — служба сказала сама
        return {
            key: true, ok: null, exhausted, unit: 'chars', used, limit,
            left: exhausted ? 0 : Math.max(0, limit - used), resetAt: nextMonth(now), from: 'local',
        };
    }

    async libre() {
        const value = secret('libre');
        if (!value) return { key: false };
        const [url] = value.split('|');
        try {
            const r = await getJson(`${url.replace(/\/+$/, '')}/languages`);
            return { key: true, ok: r.ok ? true : null, unit: 'chars', limit: 0, from: 'service' };
        } catch (e) {
            return { key: true, ok: null };
        }
    }

    async telegramState() {
        const token = secret('telegram');
        if (!token || !this.telegram) return { key: !!token };
        const r = await this.telegram.checkToken(token).catch(() => null);
        return { key: true, ok: r ? r.ok : null };
    }

    // Нейросеть. Остаток на счёте — только у DeepSeek: у другой службы (OpenRouter, Ollama) такого адреса нет, и запрос ушёл бы зря.
    // Ответ счёта — общий с переводом (translate.llmBalance, не чаще раза в 5 минут; fresh — спросить сейчас). За месяц — $ по нашей
    // цене (translate.costMonth: только DeepSeek, null — не считали) и знаки, как у всех служб. «Денег нет» — служба сказала сама
    // (is_available) или стоит отметка 402, которую ещё не снял llmBack (как в usageReport; счёт он спрашивает, только пока она стоит,
    // и только у DeepSeek: у другой службы отметка — до нового месяца или нового ключа)
    async llmState(now, fresh) {
        const value = secret('llm');
        if (!value) return { key: false };
        const c = llmConfig(value);
        const tl = this.translate;
        if (!c || !tl) return { key: true, ok: null };
        const deepseek = isDeepSeek(c.base);
        const q = deepseek ? await tl.llmBalance({ now, ...(fresh ? { maxAge: 0 } : {}) }).catch(() => null) : null;
        const marked = (await tl.exhausted('llm', now)) && !(await tl.llmBack(now, { ask: deepseek }));
        return {
            key: true, ok: q?.ok ? true : null, unit: 'usd',
            balance: q?.ok ? { total: q.total, currency: q.currency } : null,
            // $ месяца — только у DeepSeek: сменили на другую службу — у неё цены нет, а прежние $ DeepSeek были бы не про неё
            usd: deepseek ? await tl.costMonth('llm', now) : null, chars: await tl.usage('llm', now),
            exhausted: !!(q?.ok && !q.available) || marked, from: 'local',
        };
    }

    // Сводка: { at, services: { deepl: {…}, … } }. fresh — спросить заново, а не из памяти
    async report({ fresh = false, now = Date.now() } = {}) {
        if (!fresh && this.cache && now - this.cache.at < TTL_MS) return this.cache;
        if (!this.pending) {
            const gen = this.generation;
            const run = (async () => {
                const [deepl, microsoft, google, libre, llm, scraper, telegram] = await Promise.all([
                    this.deeplState(now), this.counted('microsoft', now), this.counted('google', now), this.libre(),
                    this.llmState(now, fresh).catch(() => ({ key: true, ok: null })), this.scraperapi(now), this.telegramState(),
                ]);
                const result = { at: now, services: { deepl, microsoft, google, libre, llm, scraper, telegram } };
                if (gen === this.generation) this.cache = result;
                return result;
            })().finally(() => { if (this.pending === run) this.pending = null; });
            this.pending = run;
        }
        return this.pending;
    }
}

module.exports = new QuotaService();
module.exports.QuotaService = QuotaService;
module.exports.nextRenewal = nextRenewal;
