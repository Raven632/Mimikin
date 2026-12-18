// «Проверить модель» («Настройки» → «Перевод» → «Нейросеть»): хватит ли модели человека — облачной или своей — на то, что Mimikin
// у неё просит. Десяток крошечных задач теми же функциями, что и в деле: перевод строк с кодами игры (llm.translateLLM),
// короткие названия (shortenLLM), название сцены, «О чём игра», «По полочкам», «Кто есть кто», «Спросить игру» над ≈ 8 тыс. токенов
// текста и у DeepSeek — имена с «размышлением». Ответы проверяют те же проверки, что и в деле (verdict, answerOf, itemsOf, shortOk):
// «подходит» здесь значит «так и выйдет в игре». Итог — по возможностям: подходит, слабо, не подходит и почему; время, токены и цена.
// Вся проверка — не дольше LIMIT_MS: своя модель без видеокарты отвечает минутами, и тогда итог частичный. Последний итог хранится на
// адрес и модель службы (ключ в него не входит) — строка «Нейросеть» показывает его, пока их не сменили
const crypto = require('crypto');
const llm = require('./llm.js');
const spend = require('./spend.js');
const dbService = require('../db/database.js');
const { secret } = require('../utils/secrets.js');
const { protect } = require('../utils/gametext.js');
const { shortOk } = require('../utils/shortforms.js');

const VERSION = 1;
const LIMIT_MS = 180e3;
// Осталось меньше — следующую задачу не начинаем: ответа за это время не будет и у быстрой службы
const MIN_LEFT_MS = 5000;
const STORE = 'llm_check';
const KEEP = 8;
const LANGS = ['ru', 'en', 'de'];
// Как в «Настройках» (routes/settings.js, llm): имя модели без пробелов и кавычек
const MODEL = /^[\w.:/@+-]{1,200}$/;
// Сколько задача может идти: дольше первого — «медленно» (слабо), дольше второго — «не подходит», и это же потолок одного запроса.
// Три строки у DeepSeek — 2–4 с, у своей модели 14B на видеокарте — 5–10 с, без видеокарты — минута и больше: игра в 20 тыс. строк
// так переводилась бы сутками. Вопрос и статья — запрос в тысячи токенов, у своей модели его чтение — главная часть времени
const SLOW = {
    translate: [20e3, 60e3], short: [15e3, 45e3], titles: [15e3, 45e3], about: [20e3, 60e3],
    people: [20e3, 60e3], ask: [30e3, 90e3], names: [90e3, 150e3],
};
const GROUPS = Object.keys(SLOW);
// Подмены для тестов: fetch службы, общий предел, пределы «медленно» на все задачи ([слабо, не подходит], мс) и остаток на задачу
const deps = { fetch: null, limitMs: LIMIT_MS, slow: null, minLeftMs: MIN_LEFT_MS };

const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u;
const refused = (s) => llm.REFUSAL.some((re) => re.test(String(s || '')));

// ---- Задачи ---------------------------------------------------------------------------------------------------------------
// Строки игры с её кодами: окно имени (\n<…>), цвет (\C[n]…\C[0]), переменная, значок, имя героя и перевод строки. Метками их
// делает тот же protect, что и перевод игры, а ответ проверяет тот же verdict: коды целы, японского нет, отказа нет
const LINES = [
    ['\\n<虹の村>ねえ、この先の森には\\C[2]魔物\\C[0]がいるって本当？\nちょっと怖いな…', { kind: 'dialogue', speaker: '虹の村', gender: 'f', player: 'm' }],
    ['宿代は\\V[1]ゴールドだよ。\\I[176]\\C[3]回復の薬\\C[0]も買っていくかい？', { kind: 'dialogue', speaker: '宿屋の主人', gender: 'm', player: 'm' }],
    ['\\N[1]様、どうかお気をつけて…♪', { kind: 'dialogue', speaker: 'メイド', gender: 'f', player: 'm' }],
];
const AMINA = { ru: 'Амина', en: 'Amina' };
// Почему кусок не вышел (llm.verdict, translateLLM) → причина итога
const WHY = { missing: 'format', json: 'format', refused: 'refused', note: 'notes', tags: 'codes', script: 'script', looped: 'looped' };

// Короткие названия меню (shortenLLM): у каждого есть ответ по правилу shortOk — «Эликс. маны», «Сапоги», «Таверна»
const LABELS = {
    ru: [['Эликсир восстановления маны', 12], ['Сапоги быстрого бега', 10], ['Таверна у старого моста', 10]],
    en: [['Elixir of mana restoration', 12], ['Boots of swift running', 10], ['Tavern by the old bridge', 10]],
    de: [['Elixier der Manawiederherstellung', 12], ['Stiefel des schnellen Laufens', 10], ['Taverne an der alten Brücke', 10]],
};
// Сцена для названия — как её отдаёт sceneTitles.inputOf: кто в ней и первые реплики «кто: что»
const SCENE = {
    cast: ['ミラ', '傭兵'],
    text: 'ミラ: この洞窟の奥に、姉さんが捕まっているの。\n傭兵: 報酬は前払いだ。危ない仕事だからな。\nミラ: わかった…これが全財産よ。\n傭兵: よし、契約成立だ。明日の朝に出発する。',
};
// «О чём игра»: японское описание с сайта — значит, и перевод его (translate)
const ABOUT = {
    title: '囚われの姉と酒場の娘',
    description: '酒場で働く少女リナは、洞窟に向かったまま戻らない姉ミラを探す旅に出る。\n昼は酒場で働いてお金を貯め、夜は仲間を雇って洞窟の奥へ。\n選択によって結末が変わるマルチエンディングのRPGです。\nイベントは全20種類。回想部屋つき。',
    cast: ['リナ', 'ミラ'],
};
// «Кто есть кто»: строки «L№ [место] кто: что» — первые появления (start) и дальше по игре (later)
const PERSON = {
    name: 'リナ',
    start: ['L1 [酒場] リナ: いらっしゃいませ！ 今夜も酒場は大忙しよ。', 'L2 [酒場] リナ: 姉のミラが洞窟に行ったきり、戻らないの…', 'L3 [酒場] 主人: リナ、手を休めるな！'],
    later: ['L4 [洞窟] リナ: 姉さん！ やっと見つけた！', 'L5 [洞窟] ミラ: リナ…来てくれたのね。', 'L6 [王都] リナ: これからは姉さんと二人で店を開くの。'],
    with: ['ミラ', '主人'],
};
// «Спросить игру» — над столькими кусками, сколько уходит в настоящий вопрос (ask.js, PIECES_CHARS — ≈ 8 тыс. токенов японского).
// Куски — обрывки реплик по кругу, ответ — в одном из них; годен ответ со ссылкой на этот кусок
const ASK = {
    places: ['王都の広場', '酒場「金の杯」', '鍛冶屋', '迷いの森', '港町', '教会', '宿屋', '城の中庭', '市場', '洞窟の入口'],
    people: ['兵士', '商人', '修道女', '漁師', '子供', '老婆', '吟遊詩人', '鍛冶屋の親方'],
    says: [
        '今日はいい天気だね。こんな日は散歩に限るよ。', '最近、森の方で魔物が増えているらしい。気をつけな。', '王様はお城から一歩も出てこないんだってさ。',
        'この剣は特別製だ。三日もあれば仕上げてやる。', '港に新しい船が着いたよ。珍しい品物がたくさん並んでいる。', '祈りを捧げれば、きっと女神様が見守ってくださいます。',
        'お腹がすいたなあ。パンを一つ買ってこようかな。', '昔はこの町ももっと賑やかだったんだよ。', '北の山には竜が住んでいるという噂がある。',
        '旅の人かい？ 宿屋なら広場の東にあるよ。', '魚がよく釣れる季節になった。明日は早起きだ。', '歌を一曲いかがかな？ 勇者の物語を聞かせよう。',
        '城の門番は夜になると居眠りをしているらしい。', '薬草は森の入口の近くでよく見つかるよ。', '市場の果物は朝のうちに売り切れてしまうんだ。',
        'あの洞窟には近づかないほうがいい。戻ってこない者もいる。',
    ],
    needle: 'Place «村はずれの古井戸», event «老人»: 老人: 地下室の鍵かい？ わしが昔、村はずれの古井戸の底に落としてしもうた。丈夫な縄があれば取りに行けるじゃろう。',
    count: 30, at: 19, lines: 12,
    question: { ru: 'Где найти ключ от подвала?', en: 'Where is the basement key?', de: 'Wo finde ich den Kellerschlüssel?' },
};
function askPieces() {
    const { places, people, says, count, at, lines } = ASK;
    return Array.from({ length: count }, (_, i) => {
        if (i + 1 === at) return `[${at}] ${ASK.needle}`;
        const said = Array.from({ length: lines }, (__, j) => `${people[(i + j) % people.length]}: ${says[(i * 5 + j * 3) % says.length]}`);
        return `[${i + 1}] Place «${places[i % places.length]}», event «${people[(i * 3) % people.length]}»: ${said.join('\n')}`;
    });
}
// Имена из волны «Слова игры» — с «размышлением» (только DeepSeek: у других служб поля thinking нет)
const NAMES = ['ポン太', 'ポルル', 'セイベル', 'バルドー', 'タレナ'];

// Итог задачи: { pass, of, fails: { причина: сколько } } или { error: { code, … } }
const tally = (pass, of, whys) => {
    const fails = {};
    for (const w of whys) fails[w] = (fails[w] || 0) + 1;
    return { pass, of, fails };
};
// Ответа на JSON-задачу нет или он негоден: отказ, не JSON, японский в строках, иначе — не прошёл проверку
const whyNot = (json, rec, texts = []) => {
    if (!json) return refused(rec.content) ? 'refused' : 'format';
    const s = texts.map((x) => String(x ?? '')).join('\n');
    return refused(s) ? 'refused' : CJK.test(s) ? 'script' : 'invalid';
};
// Ответ 4xx вместо всех ответов задачи — служба не может (нет такой модели, запрос ей не по силам): как ошибка задачи.
// Запрос длиннее окна модели («maximum context length», «context size») — «мало контекста»: так бывает у своей модели на вопросе в
// 8 тыс. токенов, а остальное она может, и проверка идёт дальше. Слово «model» в пояснении есть и тут, поэтому нет модели — 404 или
// «model» вместе с «не найдена / нет такой» (OpenRouter отвечает 400 «… is not a valid model ID», DeepSeek — 400 «Model Not Exist»)
const CONTEXT = /context|too many tokens|too long|reduce the length/i;
const NO_MODEL = /not (?:a )?valid|invalid|not found|not exist|no such|unknown|no endpoints|not available|unavailable/i;
const codeOf = (status, detail) => (status === 413 || CONTEXT.test(detail) ? 'context' : status === 404 || (/model/i.test(detail) && NO_MODEL.test(detail)) ? 'model' : 'http');
const statusError = (status, rec) => ({ error: { code: codeOf(status, rec.detail), status, ...(rec.detail ? { detail: rec.detail } : {}) } });
function httpError(failed, rec) {
    const http = failed.map((f) => /^http (\d+)/.exec(f.why)).filter(Boolean);
    if (!failed.length || http.length !== failed.length) return null;
    return statusError(Number(http[0][1]), rec);
}

async function translateTask(x, list, to, more = {}) {
    const items = list.map(([src, hint], k) => ({ id: k, src, ...protect(src, { pairs: true }), hint }));
    // thinking: false — как у перевода игры (translate.js): DeepSeek без этого «размышляет» сам, а это почти вся цена перевода
    const r = await llm.translateLLM(items, { from: 'ja', to, ...x.c, fetch: x.fetch, timeout: x.timeout, backoff: [], parallel: 1, thinking: false, ...more });
    return httpError(r.failed, x.rec) || { ...tally(r.out.size, items.length, r.failed.map((f) => WHY[f.why] || 'invalid')), out: r.out };
}

const json = async (x, system, user, maxTokens) => (await llm.askJSON({ system, user, maxTokens }, x.c, { fetch: x.fetch, timeout: x.timeout, backoff: [] })).json;

function tasksOf(c, lang) {
    const deepseek = llm.isDeepSeek(c.base);
    const answerLanguage = llm.LANG_NAME[lang];
    return [
        { group: 'translate', run: (x) => translateTask(x, LINES, 'ru', { names: [['虹の村', AMINA.ru]] }) },
        { group: 'translate', run: (x) => translateTask(x, LINES, 'en', { names: [['虹の村', AMINA.en]] }) },
        {
            group: 'short',
            run: async (x) => {
                const list = LABELS[lang].map(([text, max], id) => ({ id, text, max }));
                const r = await llm.shortenLLM(list, { to: lang, ...x.c, fetch: x.fetch, timeout: x.timeout, backoff: [] });
                if (!r.out.size && x.rec.status >= 400) return statusError(x.rec.status, x.rec);
                const whys = list.filter((p) => !shortOk(p.text, r.out.get(p.id), p.max)).map((p) => (r.out.has(p.id) ? 'invalid' : whyNot(null, x.rec)));
                return tally(list.length - whys.length, list.length, whys);
            },
        },
        {
            group: 'titles',
            run: async (x) => {
                const titles = require('./sceneTitles.js');
                const j = await json(x, titles.prompt(lang), { ...SCENE, answer_language: answerLanguage }, 300);
                return titles.answerOf(j, lang) ? tally(1, 1, []) : tally(0, 1, [whyNot(j, x.rec, [j?.title, j?.gist])]);
            },
        },
        {
            group: 'about',
            run: async (x) => {
                const about = require('./gameAbout.js');
                const wants = about.needsTranslation(ABOUT.description, lang);
                const j = await json(x, about.systemPrompt(lang), { ...ABOUT, translate: wants }, wants ? 4000 : 400);
                const a = about.answerOf(j, ABOUT.description, wants);
                const of = wants ? 2 : 1;
                if (!a) return tally(0, of, [whyNot(j, x.rec, [j?.about]), ...(wants ? ['desc'] : [])]);
                const whys = wants && !a.desc ? ['desc'] : [];
                return tally(of - whys.length, of, whys);
            },
        },
        {
            group: 'people',
            run: async (x) => {
                const people = require('./people.js');
                const j = await json(x, people.personPrompt(lang), { ...PERSON, answer_language: answerLanguage }, 600);
                const v = people.answerOf(j, lang, PERSON.start.length, PERSON.start.length + PERSON.later.length);
                // Предложения есть, а номеров строк при них нет — «без ссылок»: такие окно не показывает
                const facts = j ? [].concat(j.start || [], j.full || []) : [];
                const noRefs = facts.length && facts.every((f) => ![].concat(f?.l ?? []).length);
                if (!v) return tally(0, 2, Array(2).fill(noRefs ? 'refs' : whyNot(j, x.rec, facts.map((f) => f?.t))));
                const whys = [!v.start.length && 'refs', !v.full.length && 'refs'].filter(Boolean);
                return tally(2 - whys.length, 2, whys);
            },
        },
        {
            group: 'ask',
            run: async (x) => {
                const ask = require('./ask.js');
                const pieces = askPieces();
                const user = { game: ABOUT.title, question: ASK.question[lang], kind: 'where', pieces, answer_language: answerLanguage };
                const j = await json(x, ask.answerPrompt(lang), user, ask.MAX_TOKENS);
                const a = ask.answerOf(j, pieces.length, lang);
                if (a && a.cites.includes(ASK.at)) return tally(1, 1, []);
                return tally(0, 1, [!j ? whyNot(j, x.rec) : j.found !== true ? 'not_found' : refused(j.answer) ? 'refused' : 'cites']);
            },
        },
        {
            group: 'names',
            skip: deepseek ? '' : 'no_thinking',
            run: (x) => translateTask(x, NAMES.map((src) => [src, { kind: 'name' }]), 'ru', { thinking: true, batch: llm.WORDS.batch, maxTokens: llm.WORDS.maxTokens }),
        },
    ];
}

// ---- Счёт запросов --------------------------------------------------------------------------------------------------------
// fetch службы с записью: сколько запросов и токенов, какое имя модели назвала служба, текст последнего ответа (отказ в нём) и
// пояснение отказа службы (4xx). Пояснение уходит в итог и в окно: служба может повторить в нём ключ — без него
function recorder(c, fetchImpl) {
    const r = { requests: 0, ms: 0, prompt: 0, completion: 0, cached: 0, cost: 0, costs: 0, models: new Set(), content: '', detail: '', status: 0 };
    const clean = (s) => {
        let t = String(s || '');
        if (c.key) t = t.split(c.key).join('…');
        return t.replace(/\b(?:sk|or|key)-[\w-]{6,}/gi, '…').replace(/\s+/g, ' ').trim().slice(0, 160);
    };
    r.fetch = async (url, init) => {
        const at = Date.now();
        const res = await fetchImpl(url, init);
        if (!/\/chat\/completions$/.test(String(url)) || typeof res?.clone !== 'function') return res;
        // Сбой чтения копии — это сбой ответа (чаще таймаут: OpenRouter шлёт заголовки сразу, а текст — когда модель допишет).
        // Отдать res дальше нельзя: тело уже не прочесть, llm.js получил бы «Body is unusable» вместо таймаута
        const text = await res.clone().text();
        r.requests++;
        r.ms += Date.now() - at;
        r.status = res.status;
        let j = null;
        try { j = JSON.parse(text); } catch { /* не JSON — ответ разберёт сам llm.js */ }
        if (!res.ok) { r.detail = clean(j?.error?.message || text); r.content = ''; return res; }
        const u = j?.usage || {};
        r.prompt += u.prompt_tokens || 0;
        r.completion += u.completion_tokens || 0;
        r.cached += u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0;
        // Цена запроса, если служба называет её сама (OpenRouter — usage.cost)
        if (Number.isFinite(u.cost)) { r.cost += u.cost; r.costs++; }
        if (typeof j?.model === 'string' && j.model && j.model.length <= 200) r.models.add(j.model);
        const msg = j?.choices?.[0]?.message || {};
        r.content = String(msg.content ?? '');
        // Пустой ответ, а потолок съеден или есть текст «размышления» — модель думала вместо ответа (своя Qwen3 в Ollama и т. п.).
        // По последнему ответу: повтор, что прошёл, снимает признак
        r.thinking = !r.content.trim() && !!(j?.choices?.[0]?.finish_reason === 'length' || msg.reasoning || msg.reasoning_content);
        return res;
    };
    return r;
}

// Ошибка задачи (llm.js: ключ, деньги, служба занята, таймаут, сеть) → причина итога
function errorOf(e, rec, capMs) {
    if (e?.deadline) return { code: 'time' };
    if (e?.status === 401 || e?.status === 403) return { code: 'key' };
    if (e?.status === 402 || e?.quota) return { code: 'quota' };
    if (e?.status === 429 || e?.status >= 500) return { code: 'busy', status: e.status };
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return { code: 'timeout', sec: Math.round(capMs / 1000) };
    if (e?.status >= 400) return statusError(e.status, rec).error;
    if (!(e?.cause || /fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|socket|network/i.test(e?.message || ''))) console.warn('[Проверка модели]', e?.message);
    return { code: 'network' };
}
// После такой ошибки остальные задачи не начинаем: все они кончатся так же
const STOPS = new Set(['key', 'quota', 'network', 'model']);

// Задача и общий предел: что не успело — «не хватило времени»; ответ, что придёт позже, уже не нужен
function within(promise, ms) {
    let timer;
    promise.catch(() => {});
    return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('deadline'), { deadline: true })), ms); })])
        .finally(() => clearTimeout(timer));
}

const slowOf = (group) => deps.slow || SLOW[group];
const round1 = (ms) => Math.round(ms / 100) / 10;

// Задачи группы → { id, verdict: ok | weak | bad | skip, reasons: [{ code, n?, of?, sec?, status?, detail? }], sec }. Ошибка — «не подходит»;
// всё верно — «подходит»; верно не меньше половины — «слабо». Медленно — на ступень ниже
function verdictOf(id, list) {
    const ran = list.filter((d) => !d.skip);
    const sec = round1(ran.reduce((n, d) => n + (d.ms || 0), 0));
    if (!ran.length) return { id, verdict: 'skip', reasons: [{ code: list[0].skip }], sec: 0 };
    const err = ran.find((d) => d.error);
    if (err) return { id, verdict: 'bad', reasons: [err.error], sec };
    const pass = ran.reduce((n, d) => n + d.pass, 0);
    const of = ran.reduce((n, d) => n + d.of, 0);
    const fails = {};
    for (const d of ran) for (const [k, n] of Object.entries(d.fails)) fails[k] = (fails[k] || 0) + n;
    const reasons = Object.entries(fails).map(([code, n]) => ({ code, n, of }));
    let verdict = pass === of ? 'ok' : pass * 2 >= of ? 'weak' : 'bad';
    const worst = Math.max(...ran.map((d) => d.ms || 0));
    const [weakMs, badMs] = slowOf(id);
    if (worst > badMs) { verdict = 'bad'; reasons.push({ code: 'too_slow', sec: round1(worst) }); }
    else if (worst > weakMs) { if (verdict === 'ok') verdict = 'weak'; reasons.push({ code: 'slow', sec: round1(worst) }); }
    if (verdict === 'ok') reasons.unshift({ code: 'passed', n: pass, of });
    if (list.some((d) => d.skip === 'time')) reasons.push({ code: 'time' });
    return { id, verdict, reasons, sec };
}

// Проверка целиком. c — llmConfig (модель — та, что проверяем), lang — язык человека: на нём JSON-задачи; перевод — на ru и en.
// onStep({ done, total, task }) — ход. → итог без ключа: { v, at, lang, model: { asked, reported }, partial, groups, totals }
async function run(c, { lang = 'ru', fetch = null, onStep = () => {} } = {}) {
    lang = LANGS.includes(lang) ? lang : 'ru';
    const rec = recorder(c, fetch || deps.fetch || ((...a) => globalThis.fetch(...a)));
    const started = Date.now();
    const deadline = started + deps.limitMs;
    const plan = tasksOf(c, lang);
    const done = [];
    let stop = '';
    for (const [i, task] of plan.entries()) {
        onStep({ done: i, total: plan.length, task: task.group });
        const left = deadline - Date.now();
        if (task.skip) { done.push({ group: task.group, skip: task.skip }); continue; }
        if (stop) { done.push({ group: task.group, skip: 'stopped' }); continue; }
        if (left < deps.minLeftMs) { done.push({ group: task.group, skip: 'time' }); continue; }
        const cap = Math.min(slowOf(task.group)[1], left);
        const t0 = Date.now();
        // Отказ службы и его пояснение — этой задачи, а не прошлой
        rec.status = 0;
        rec.detail = '';
        rec.thinking = false;
        let res;
        try {
            res = await within(task.run({ c, lang, rec, fetch: rec.fetch, timeout: cap }), left);
        } catch (e) {
            res = { error: errorOf(e, rec, cap) };
        }
        // «Не в нужном виде» из-за размышления — своя причина: её чинят настройкой модели, а не выбором другой
        if (rec.thinking && res.fails?.format) res = { ...res, fails: Object.fromEntries(Object.entries(res.fails).map(([k, v]) => [k === 'format' ? 'thinking' : k, v])) };
        if (res.error?.code === 'time') { done.push({ group: task.group, skip: 'time' }); continue; }
        done.push({ group: task.group, pass: res.pass, of: res.of, fails: res.fails, error: res.error, ms: Date.now() - t0 });
        if (res.error && STOPS.has(res.error.code)) stop = res.error.code;
    }
    onStep({ done: plan.length, total: plan.length, task: '' });
    const groups = GROUPS.filter((g) => done.some((d) => d.group === g)).map((g) => verdictOf(g, done.filter((d) => d.group === g)));
    const usage = { prompt: rec.prompt, completion: rec.completion, cached: rec.cached };
    // Цена: по таблице DeepSeek (llm.PRICES), иначе — если служба назвала её сама за каждый запрос; не знаем — только токены
    let usd = llm.costOf(usage, c, started);
    let usdFrom = usd === null ? null : 'prices';
    if (usd === null && rec.requests && rec.costs === rec.requests) { usd = rec.cost; usdFrom = 'service'; }
    return {
        v: VERSION, at: Date.now(), lang,
        model: { asked: c.model, reported: [...rec.models].slice(0, 3).join(', ') },
        partial: done.some((d) => d.skip === 'time'),
        groups,
        totals: {
            sec: round1(Date.now() - started), requests: rec.requests, ...usage,
            tps: rec.ms > 0 ? Math.round((rec.completion / rec.ms) * 1000) : null,
            usd: usd === null ? null : Math.round(usd * 1e6) / 1e6, usdFrom,
        },
    };
}

// ---- Ход и хранение -------------------------------------------------------------------------------------------------------
let job = null;
const fpOf = (c) => crypto.createHash('sha1').update(`${c.base}|${c.model}`).digest('hex').slice(0, 16);
const saved = () => llm.llmConfig(secret('llm'));
const configFor = (model) => { const c = saved(); return c && model ? { ...c, model } : c; };
const fail = (status, reason, message) => Object.assign(new Error(message), { status, reason });

async function readAll() {
    const row = await dbService.get().get('SELECT value FROM settings WHERE key = ?', [STORE]).catch(() => null);
    try {
        const all = JSON.parse(row?.value || '{}');
        return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
    } catch { return {}; }
}
async function store(result) {
    const all = await readAll();
    all[result.fp] = result;
    const keep = Object.values(all).filter((x) => x && x.fp).sort((a, b) => b.at - a.at).slice(0, KEEP);
    await dbService.get().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [STORE, JSON.stringify(Object.fromEntries(keep.map((x) => [x.fp, x])))]);
}

// → { state: idle | running, done?, total?, task?, model? (что проверяется), saved: { model, deepseek } | null, result: итог | null }.
// model — итог другой модели той же службы; сохранённая и так видна по saved
async function status(model = '') {
    const m = MODEL.test(model) ? model : '';
    const c = configFor(m);
    const s = saved();
    const all = c ? await readAll() : {};
    const result = c && all[fpOf(c)]?.v === VERSION ? all[fpOf(c)] : null;
    return {
        state: job ? 'running' : 'idle',
        ...(job ? { done: job.done, total: job.total, task: job.task, model: job.model } : {}),
        saved: s ? { model: s.model, deepseek: llm.isDeepSeek(s.base) } : null,
        result,
    };
}

// Начать (фоном). model — попробовать другую модель той же службы, не меняя сохранённую. Одна проверка за раз
async function start({ model = '', lang = 'ru' } = {}) {
    model = String(model || '').trim();
    if (model && !MODEL.test(model)) throw fail(400, 'bad-model', 'Непонятное имя модели');
    const c = configFor(model);
    if (!c) throw fail(409, 'no-engine', 'Нейросеть не настроена');
    if (job) throw fail(409, 'running', 'Проверка уже идёт');
    const fp = fpOf(c);
    job = { model: c.model, done: 0, total: 0, task: '' };
    const mine = job;
    job.promise = run(c, { lang, onStep: (s) => Object.assign(mine, s) })
        .then(async (r) => {
            await store({ ...r, fp });
            // Проверка тоже стоит денег: в «$ за месяц» строки «Нейросеть», как и остальные запросы (по ценам DeepSeek)
            // и строкой в журнале расходов: одна на всю проверку; службе цену назвала она сама — в счётчик месяца её не кладём (как было)
            const book = spend.tab({ kind: 'check', model: c.model, pay: r.totals.usdFrom === 'prices' ? (usd) => require('./translate.js').addCost('llm', usd) : null });
            await book.add({ cost: r.totals.usd ?? undefined, usage: r.totals });
            book.row.requests = Math.max(1, r.totals.requests || 0);
            await book.close();
            const count = (v) => r.groups.filter((g) => g.verdict === v).length;
            console.log(`[Проверка модели] ${c.model}: подходит ${count('ok')}, слабо ${count('weak')}, не подходит ${count('bad')}, ${r.totals.sec} с`);
        })
        .catch((e) => console.error('[Проверка модели]', e.message))
        .finally(() => { if (job === mine) job = null; });
    return status(model);
}

// Тестам: дождаться фоновой проверки
const running = () => job?.promise || Promise.resolve();

module.exports = { run, start, status, running, deps, GROUPS, SLOW, LIMIT_MS, VERSION, ASK, askPieces };
