// Перевод игр: строки и реплики, слова, нейросеть, проверка перевода, текст на картинках.
// common.js — первым: он уводит журнал приложения в stderr и подменяет окружение до загрузки служб
const {
  API, nativeFetch, dbService, scraperService, llm, fakeLLM, makeGame, tlGame, pngOf, mapsRig, cheatsWith, wordsService, fixesWrapBody,
  fixesBody, b2Db, b2Key, b2Translate, titlesRig,
} = require('./common.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const fsp = require('fs').promises;
const os = require('os');
const path = require('path');

// ============================================================================
// translateText tests (Проверка переводчика)
// ============================================================================

test('translateText: корректно обрабатывает пустой текст', async () => {
  // Вызываем через объект скрапера
  const result = await scraperService.translateText('');
  assert.strictEqual(result, '');
});

test('translateText: возвращает оригинальный текст при ошибке API', async (t) => {
  const originalFetch = global.fetch;
  global.fetch = async () => { throw new Error('Network error'); };

  t.after(() => { global.fetch = originalFetch; });

  // Вызываем через объект скрапера
  const result = await scraperService.translateText('Original text');
  assert.strictEqual(result, 'Original text', 'При сбое сети должен вернуться оригинал');
});

test('llmConfig: голый ключ — DeepSeek; иначе адрес, модель и ключ', () => {
  assert.deepStrictEqual(llm.llmConfig('sk-0123456789abcdef0123'), { base: 'https://api.deepseek.com', model: 'deepseek-flash', key: 'sk-0123456789abcdef0123' });
  // Из «Настроек» — через «|», из .env — через пробел; «/» в конце адреса не мешает
  assert.deepStrictEqual(llm.llmConfig('https://openrouter.ai/api/v1/|deepseek/deepseek-chat|sk-or-v1-abc'), { base: 'https://openrouter.ai/api/v1', model: 'deepseek/deepseek-chat', key: 'sk-or-v1-abc' });
  assert.deepStrictEqual(llm.llmConfig(' http://192.168.1.40:11434/v1  qwen3:14b '), { base: 'http://192.168.1.40:11434/v1', model: 'qwen3:14b', key: '' });
  for (const bad of ['', 'http://localhost:11434/v1', 'sk-abc qwen3', 'http://x/v1 m k extra']) assert.strictEqual(llm.llmConfig(bad), null, bad);
});

test('llm.check: 200 — принят, 401 и 404 — отказ с причиной, служба молчит или не отвечает — не проверено', async (t) => {
  const http = require('http');
  const seen = [];
  const srv = http.createServer((req, res) => {
    seen.push([req.url, req.headers.authorization || '']);
    if (req.url.startsWith('/hang')) return;
    const code = req.url !== '/v1/models' ? 404 : req.headers.authorization === 'Bearer good' || !req.headers.authorization ? 200 : 401;
    res.writeHead(code, { 'content-type': 'application/json' }).end(code === 200 ? '{"data":[{"id":"qwen3"}]}' : '{}');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  assert.deepStrictEqual(await llm.check(`${base}/v1|qwen3|good`), { ok: true });
  assert.deepStrictEqual(seen.pop(), ['/v1/models', 'Bearer good'], 'ключ — заголовком');
  const refused = await llm.check(`${base}/v1|qwen3|bad`);
  assert.strictEqual(refused.ok, false);
  assert.match(refused.message, /не принял ключ \(ответ 401\)/);
  assert.match((await llm.check(`${base}|qwen3`)).message, /кончается на \/v1/, 'адрес без /v1 — подсказка');
  // Своя модель без ключа — без заголовка
  assert.deepStrictEqual(await llm.check(`${base}/v1|qwen3`), { ok: true });
  assert.deepStrictEqual(seen.pop(), ['/v1/models', '']);
  assert.strictEqual(await llm.check(`${base}/hang|qwen3`, { timeout: 100 }), null, 'не ответила вовремя — сохраним без проверки');
  const closed = http.createServer();
  await new Promise((r) => closed.listen(0, '127.0.0.1', r));
  const gone = closed.address().port;
  await new Promise((r) => closed.close(r));
  assert.strictEqual(await llm.check(`http://127.0.0.1:${gone}/v1|qwen3`), null, 'сети нет — сохраним без проверки');
});

// «Модель»: свои слова по словарю, метки не трогает
const LLM_RU = [['虹の村', 'Амина'], ['は強い。', ' сильная.'], ['行こう！', 'Пойдём!'], ['はい', 'Да'], ['ありがとう', 'Спасибо'], ['行く？', 'Идём?']];
const llmRu = (s) => LLM_RU.reduce((x, [a, b]) => x.split(a).join(b), s);
const llmReply = (user, fn = llmRu) => Object.fromEntries(Object.entries(user.pieces || {}).map(([k, p]) => [k, fn(p.text, k)]));
// Куски — как у DeepL (planRequests): цвет — парой, перевод строки — меткой
function llmItems() {
  const { protect } = require('../src/utils/gametext.js');
  const src = '\\C[2]虹の村\\C[0]は強い。\n行こう！';
  return [
    { id: 'a', src, ...protect(src, { pairs: true }), hint: { kind: 'dialogue', speaker: '虹の村', gender: 'f', player: 'm' } },
    { id: 'b', src: 'はい', text: 'はい', hint: { kind: 'choice', question: '行く？', player: 'm' } },
    { id: 'c', src: 'ありがとう', text: 'ありがとう', hint: 'Speaker: Torum (male). Fantasy RPG dialogue.' },
  ];
}
const llmOpts = (base, more = {}) => ({ from: 'ja', to: 'ru', base, model: 'm1', key: 'k1', fetch: nativeFetch, backoff: [1, 1], ...more });

test('нейросеть: пачки по порядку, ответ JSON по номерам ложится на свои куски, метки целы, расход сложен', async (t) => {
  const { base, seen } = await fakeLLM(t, (body, user, n) => ({
    content: llmReply(user),
    usage: n === 1 ? { prompt_tokens: 100, completion_tokens: 20, prompt_cache_hit_tokens: 60 } : { prompt_tokens: 50, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 40 } },
  }));
  const items = llmItems();
  const r = await llm.translateLLM(items, llmOpts(base, { batch: { pieces: 2 }, parallel: 1, names: [['虹の村', 'Амина'], ['トルム', 'Торум']] }));
  assert.deepStrictEqual([...r.out], [['a', '<c i="0">Амина</c> сильная.<x i="1"/>Пойдём!'], ['b', 'Да'], ['c', 'Спасибо']]);
  assert.deepStrictEqual(r.failed, []);
  assert.deepStrictEqual(r.usage, { prompt: 150, completion: 30, cached: 100 }, 'кеш — и полем DeepSeek, и полем OpenAI');
  // Строку игры из ответа собирает тот же readAnswer, что и у DeepL
  assert.strictEqual(require('../src/services/translate.js').readAnswer(items[0], r.out.get('a')), '\\C[2]Амина\\C[0] сильная.\nПойдём!');
  assert.strictEqual(seen.length, 2, 'по пачке на запрос');
  const [first, second] = seen;
  assert.deepStrictEqual([first.url, first.auth, first.body.model, first.body.response_format], ['/v1/chat/completions', 'Bearer k1', 'm1', { type: 'json_object' }]);
  const system = first.body.messages[0].content;
  assert.match(system, /into Russian/);
  assert.match(system, /ты or вы/);
  assert.match(system, /Drop the honorifics/, 'русский — без -сан и -тян');
  assert.strictEqual(system, second.body.messages[0].content, 'подсказка одна на все запросы — у службы она из кеша');
  // В подсказке — только имена из этой пачки; пол игрока, общий для пачки, — сверху
  assert.deepStrictEqual(first.user.glossary, { '虹の村': 'Амина' });
  assert.strictEqual(first.user.player, 'male');
  assert.deepStrictEqual(first.user.pieces, {
    1: { text: items[0].text, kind: 'dialogue', speaker: '虹の村 (female)' },
    2: { text: 'はい', kind: 'choice', question: '行く？' },
  });
  assert.deepStrictEqual(second.user.pieces, { 1: { text: 'ありがとう', note: 'Speaker: Torum (male). Fantasy RPG dialogue.' } });
  assert.ok(!('glossary' in second.user) && !('player' in second.user));
  // Английский — обращения остаются
  assert.match(llm.systemPrompt('en', 'keep'), /Keep Japanese honorifics.*Amina-chan/);
});

test('нейросеть: сломанная метка и оборванный ответ — кусок ещё раз один, второй ответ берём', async (t) => {
  const { base, seen } = await fakeLLM(t, (body, user, n) => {
    if (n > 1) return { content: llmReply(user) };
    // Первый ответ: у первого куска потерян перевод строки, третий оборван — кончились токены
    const content = '{"1": "<c i=\\"0\\">Амина</c> сильная. Пойдём!", "2": "Да", "3": "Спа';
    return { content, finish: 'length' };
  });
  const r = await llm.translateLLM(llmItems(), llmOpts(base));
  assert.deepStrictEqual(Object.fromEntries(r.out), { a: '<c i="0">Амина</c> сильная.<x i="1"/>Пойдём!', b: 'Да', c: 'Спасибо' });
  assert.deepStrictEqual(r.failed, []);
  assert.strictEqual(seen.length, 3);
  assert.deepStrictEqual(seen.slice(1).map((s) => Object.keys(s.user.pieces).length), [1, 1], 'повтор — по одному куску');
  assert.deepStrictEqual(seen.slice(1).map((s) => s.user.pieces[1].text).sort(), [llmItems()[0].text, 'ありがとう'].sort());
  assert.strictEqual(r.requests, 3);
});

test('нейросеть: отказ («I can\'t…») и японский в ответе — кусок не вышел; ответ не JSON — пачка пополам', async (t) => {
  const { base, seen } = await fakeLLM(t, (body, user) => ({
    content: llmReply(user, (s) => (s === 'ありがとう' ? "I can't help with this request." : s === 'はい' ? 'はい' : llmRu(s))),
  }));
  const r = await llm.translateLLM(llmItems(), llmOpts(base));
  assert.deepStrictEqual([...r.out.keys()], ['a']);
  assert.deepStrictEqual(r.failed.sort((x, y) => x.id.localeCompare(y.id)), [{ id: 'b', why: 'script' }, { id: 'c', why: 'refused' }]);
  assert.strictEqual(seen.length, 3, 'негодный кусок — ещё раз один, и всё');
  // «I can't…» в самой игре — реплика, а не отказ
  assert.deepStrictEqual(llm.verdict({ text: 'できない…' }, "I can't do it…", { from: 'ja', to: 'en' }), { text: "I can't do it…" });
  // Отказ на всю пачку текстом вместо JSON: пачка делится пополам, пока куски не пройдут
  const two = await fakeLLM(t, (body, user) => (Object.keys(user.pieces).length > 1 ? { content: "I'm sorry, but I can't assist with that." } : { content: llmReply(user) }));
  const items = [...llmItems(), { id: 'd', text: '行く？' }];
  const r2 = await llm.translateLLM(items, llmOpts(two.base));
  assert.deepStrictEqual(Object.fromEntries(r2.out), { a: '<c i="0">Амина</c> сильная.<x i="1"/>Пойдём!', b: 'Да', c: 'Спасибо', d: 'Идём?' });
  assert.deepStrictEqual(two.seen.map((s) => Object.keys(s.user.pieces).length), [4, 2, 1, 1, 2, 1, 1], '4 → 2 + 2 → по одному');
  assert.deepStrictEqual(r2.failed, []);
});

test('нейросеть: 429 — пауза и повтор; response_format не понят — без него; ключ не принят, служба молчит — ошибка с тем, что успело', async (t) => {
  const tl = require('../src/services/translate.js');
  const busy = await fakeLLM(t, (body, user, n) => (n === 1 ? { status: 429, headers: { 'retry-after': '0' }, text: '{}' } : { content: llmReply(user) }));
  const r = await llm.translateLLM(llmItems().slice(1, 2), llmOpts(busy.base));
  assert.deepStrictEqual([[...r.out], busy.seen.length], [[['b', 'Да']], 2]);
  // Служба без response_format (LM Studio): 400 — тот же запрос без него, ответ — JSON внутри текста
  const plain = await fakeLLM(t, (body, user) => (body.response_format
    ? { status: 400, text: '{"error":{"message":"response_format type json_object is not supported"}}' }
    : { content: `Вот перевод:\n\`\`\`json\n${JSON.stringify(llmReply(user))}\n\`\`\`` }));
  const r2 = await llm.translateLLM(llmItems().slice(1), llmOpts(plain.base, { model: 'plain' }));
  assert.deepStrictEqual(Object.fromEntries(r2.out), { b: 'Да', c: 'Спасибо' });
  assert.deepStrictEqual(plain.seen.map((s) => !!s.body.response_format), [true, false]);
  await llm.translateLLM(llmItems().slice(1, 2), llmOpts(plain.base, { model: 'plain' }));
  assert.strictEqual(plain.seen[2].body.response_format, undefined, 'служба запомнена');
  // Ключ не принят — сразу ошибка, без повторов
  const denied = await fakeLLM(t, () => ({ status: 401, text: '{"error":{"message":"Authentication Fails"}}' }));
  await assert.rejects(llm.translateLLM(llmItems(), llmOpts(denied.base)), (e) => e.status === 401 && /не принял ключ/.test(e.message));
  assert.strictEqual(denied.seen.length, 1);
  // Служба занята и после повторов — busy для хода перевода
  const down = await fakeLLM(t, () => ({ status: 503, text: '{}' }));
  await assert.rejects(llm.translateLLM(llmItems(), llmOpts(down.base)), (e) => tl.failureOf(e) === 'busy');
  assert.strictEqual(down.seen.length, 3, 'запрос и два повтора');
  // Служба молчит на втором куске — таймаут; первый уже переведён
  const hang = await fakeLLM(t, (body, user) => (user.pieces[1].text === 'ありがとう' ? { hang: true } : { content: llmReply(user) }));
  const err = await llm.translateLLM(llmItems().slice(1), llmOpts(hang.base, { batch: { pieces: 1 }, parallel: 1, timeout: 200, backoff: [1] })).then(() => null, (e) => e);
  assert.ok(err, 'должна быть ошибка');
  assert.strictEqual(tl.failureOf(err), 'timeout');
  assert.deepStrictEqual([...err.partial.out], [['b', 'Да']]);
});

test('нейросеть: thinking: false — DeepSeek отвечает без «размышления»; другим службам поля нет, не задано — как было', async (t) => {
  const { base, seen } = await fakeLLM(t, (body, user) => ({ content: llmReply(user) }));
  // Адрес DeepSeek, а отвечает поддельная служба: поле thinking уходит только к DeepSeek
  const fetch = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init);
  const one = llmItems().slice(1, 2);
  for (const thinking of [false, true, undefined]) await llm.translateLLM(one, llmOpts(llm.DEEPSEEK.base, { fetch, thinking }));
  await llm.translateLLM(one, llmOpts(base, { thinking: false }));
  assert.deepStrictEqual(seen.map((s) => s.body.thinking), [{ type: 'disabled' }, { type: 'enabled' }, undefined, undefined]);
  assert.deepStrictEqual(seen.map((s) => s.body.max_tokens), [8192, 8192, 8192, undefined], 'первые три и правда ушли как к DeepSeek');
});

test('нейросеть: пробелы по краям куска — как в оригинале, даже если модель их обрезала или написала свои', async (t) => {
  const ru = { from: 'ja', to: 'ru' };
  // Отступ выравнивания (Copper Field: широкие и обычные пробелы перед «残りMPの上限») и хвост широких пробелов после реплики
  assert.deepStrictEqual(llm.verdict({ text: '　　   残りHP' }, 'Остаток HP', ru), { text: '　　   Остаток HP' });
  assert.deepStrictEqual(llm.verdict({ text: 'はい<x i="0"/>　　　' }, ' Да<x i="0"/> ', ru), { text: 'Да<x i="0"/>　　　' });
  assert.deepStrictEqual(llm.verdict({ text: 'はい' }, '  Да\n', ru), { text: 'Да' }, 'у оригинала краёв нет — и у ответа нет');
  // Весь путь: кусок как у DeepL, строку игры собирает readAnswer — отступ на месте
  const { protect } = require('../src/utils/gametext.js');
  const src = '　　   ありがとう';
  const { base } = await fakeLLM(t, (body, user) => ({ content: llmReply(user, (s) => llmRu(s).trim()) }));
  const items = [{ id: 'a', src, ...protect(src, { pairs: true }) }];
  const r = await llm.translateLLM(items, llmOpts(base));
  assert.strictEqual(require('../src/services/translate.js').readAnswer(items[0], r.out.get('a')), '　　   Спасибо');
});

test('нейросеть: английский кусок без перемен — годный ответ для en, но не для ru и de', async (t) => {
  // Английская вставка в японской игре: en отбраковывал её дважды (в пачке, потом одну) — два лишних запроса, строка — оригинал
  const piece = { text: 'You should bring a rope!' };
  assert.deepStrictEqual(llm.verdict(piece, 'You should bring a rope!', { from: 'ja', to: 'en' }), { text: 'You should bring a rope!' });
  for (const to of ['ru', 'de']) assert.deepStrictEqual(llm.verdict(piece, 'You should bring a rope!', { from: 'ja', to }), { why: 'script' }, to);
  const { base, seen } = await fakeLLM(t, (body, user) => ({ content: llmReply(user, (s) => (s === 'ありがとう' ? 'Thank you' : s)) }));
  const r = await llm.translateLLM([{ id: 'a', text: '(Variable Player Current Lamp >= 0)' }, { id: 'b', text: 'ありがとう' }], llmOpts(base, { to: 'en' }));
  assert.deepStrictEqual([Object.fromEntries(r.out), r.failed, seen.length], [{ a: '(Variable Player Current Lamp >= 0)', b: 'Thank you' }, [], 1]);
});

test('нейросеть: таймаут — один повтор, дальше решает ход перевода; 200 без конца тела — тоже таймаут', async (t) => {
  const tl = require('../src/services/translate.js');
  // Заголовки 200 пришли, тело не дочитать: такой ответ служба, скорее всего, уже посчитала — три повтора здесь и три у хода
  // перевода давали до 16 оплаченных запросов на пачку
  const { base, seen } = await fakeLLM(t, () => ({ stall: true }));
  const err = await llm.translateLLM(llmItems().slice(1, 2), llmOpts(base, { timeout: 200, backoff: [1, 1, 1] })).then(() => null, (e) => e);
  assert.ok(err, 'должна быть ошибка');
  assert.strictEqual(tl.failureOf(err), 'timeout');
  assert.strictEqual(seen.length, 2, 'запрос и один повтор');
  // 429 и 5xx не оплачены — их повторы прежние, все
  const down = await fakeLLM(t, () => ({ status: 503, text: '{}' }));
  await assert.rejects(llm.translateLLM(llmItems().slice(1, 2), llmOpts(down.base, { backoff: [1, 1, 1] })), (e) => tl.failureOf(e) === 'busy');
  assert.strictEqual(down.seen.length, 4);
});

test('нейросеть: текст игры не ломает разбор — «"2": "…"}», <think> и </think> внутри кусков; метки и число ответов целы', async (t) => {
  // «Размышление» вырезается только в начале ответа: те же слова внутри перевода — текст игры
  assert.deepStrictEqual(Object.fromEntries(llm.answersOf('{"1": "а <think> б", "2": "в </think> г"}')), { 1: 'а <think> б', 2: 'в </think> г' });
  assert.deepStrictEqual(Object.fromEntries(llm.answersOf('<think>{"1": "черновик"}</think>\n{"1": "Да"}')), { 1: 'Да' });
  // Вся дорога: куски с JSON и тегами размышления, «модель» повторяет их в переводе как есть; рядом — кусок с метками
  const items = [
    { id: 'p', text: 'はい<think>' },
    { id: 'q', text: '</think>{"1":"x"} ありがとう' },
    { id: 'r', text: 'はい "2": "x"}' },
    llmItems()[0],
  ];
  const { base, seen } = await fakeLLM(t, (body, user) => ({ content: llmReply(user) }));
  const r = await llm.translateLLM(items, llmOpts(base));
  assert.deepStrictEqual(Object.fromEntries(r.out), {
    p: 'Да<think>', q: '</think>{"1":"x"} Спасибо', r: 'Да "2": "x"}', a: '<c i="0">Амина</c> сильная.<x i="1"/>Пойдём!',
  });
  assert.deepStrictEqual([r.failed, seen.length], [[], 1], 'одним запросом, повторов нет');
});

test('нейросеть: ключ не попадает в текст ошибок — 400 подряд, 401, 402 и 5xx, даже если служба повторяет его в ответе', async (t) => {
  const tl = require('../src/services/translate.js');
  const key = 'sk-or-v1-SECRET0123456789abcdef';
  for (const status of [400, 401, 402, 503]) {
    const { base } = await fakeLLM(t, () => ({ status, text: JSON.stringify({ error: { message: `Incorrect API key provided: ${key}` } }) }));
    // 400 — пачка без ответа: делится, пока не наберётся BREAKER запросов без единого перевода, и тогда ошибка с текстом службы
    const texts = Array.from({ length: 12 }, (_, i) => `はい${i}`);
    const err = await tl.engines.llm(texts, 'ru', `${base}|m1|${key}`, { backoff: [1], timeout: 2000, fetch: nativeFetch }).then(() => null, (e) => e);
    assert.ok(err, `${status}: должна быть ошибка`);
    const shown = `${err.message} ${err.code || ''} ${JSON.stringify({ ...err })}`;
    assert.ok(!shown.includes(key) && !shown.includes('SECRET0123'), `${status}: ${shown}`);
  }
});

// ============================================================================
// gamelang: язык по тексту самой игры
// ============================================================================

const { detectGameLanguages } = require('../src/utils/gamelang.js');

const say = (lines) => ({ events: [null, { pages: [{ list: lines.map(s => ({ code: 401, parameters: [s] })) }] }] });

test('gamelang: русский перевод японской игры', async (t) => {
  const phrase = 'Ты правда думаешь, что мы успеем дойти до города до заката? Нам ещё идти через лес.';
  const dir = await makeGame(t, {
    'data/System.json': { locale: 'ja_JP' },
    // Имена карт видит только автор — по ним и узнаём язык оригинала
    'data/MapInfos.json': [null, { name: 'はじまりの村' }, { name: 'まおうのしろ' }],
    'data/Map001.json': say(Array(20).fill(phrase)),
  });
  assert.deepStrictEqual(await detectGameLanguages(dir), { main: 'ru', langs: ['ru'], original: 'ja' });
});

test('gamelang: таблица переводов даёт все языки, коды \\TEXT_KEY[...] — не текст', async (t) => {
  const ja = 'はぁ……いい天気だな。今日はどこへ行こうか。';
  const en = 'Hah… the weather feels great. Where should we go today, and what do you want to do?';
  const csv = ['Original,jp,en', ...Array(40).fill(`"${ja}","${ja}","${en}"`)].join('\n');
  const dir = await makeGame(t, {
    'data/System.json': { locale: 'en_US' },
    'data/MapInfos.json': [null, { name: 'Town' }],
    // Карты Ironhold Keep: вместо реплик ссылки на файлы перевода
    'data/Map001.json': say(Array(50).fill('\\TEXT_KEY[map03_ev05_p1_elena_7]')),
    'game_messages.csv': csv,
  });
  const found = await detectGameLanguages(dir);
  assert.deepStrictEqual([...found.langs].sort(), ['en', 'ja']);
});

test('gamelang: откуда язык — data_ru рядом, файл Hakubox; у игры с одним языком поля from нет', async (t) => {
  const ru = 'Ты правда думаешь, что мы успеем дойти до города до заката? Нам ещё идти через лес.';
  const ja = 'はぁ……いい天気だな。今日はどこへ行こうか。明日は市場へ行って、それから山へ向かおう。';
  const dir = await makeGame(t, {
    'data/System.json': { locale: 'ja_JP' },
    'data/MapInfos.json': [null, { name: 'はじまりの村' }, { name: 'まおうのしろ' }],
    'data/Map001.json': say(Array(20).fill(ja)),
    'data_ru/Map001.json': say(Array(20).fill(ru)),
    'data/Hakubox-Translate-EN.json': { a: Array(20).fill('Hah, the weather feels great. Where should we go today, and what do you want to do?') },
  });
  const found = await detectGameLanguages(dir);
  assert.deepStrictEqual([found.main, [...found.langs].sort()], ['ja', ['en', 'ja', 'ru']]);
  assert.deepStrictEqual(found.from, { ru: ['data_ru'], en: ['Hakubox-Translate-EN.json'] }, 'главный язык — без записи: он из самих реплик data');
  const one = await makeGame(t, { 'data/System.json': { locale: 'ja_JP' }, 'data/MapInfos.json': [null, { name: 'はじまりの村' }, { name: 'まおうのしろ' }], 'data/Map001.json': say(Array(20).fill(ja)) });
  assert.ok(!('from' in (await detectGameLanguages(one))), 'один язык — ответ прежний');
});

test('gamelang: text_lang с несколькими языками без from при запуске сбрасывается на пересчёт, с from и с одним языком — нет', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec('CREATE TABLE games (id TEXT PRIMARY KEY, text_lang TEXT)');
  const rows = { A: '{"main":"ja","langs":["ja","ru"],"original":"ja"}', B: '{"main":"ja","langs":["ja","ru"],"original":"ja","from":{"ru":["data_ru"]}}', C: '{"main":"en","langs":["en"],"original":"en"}', D: '' };
  for (const [id, v] of Object.entries(rows)) await db.run('INSERT INTO games VALUES (?, ?)', [id, v]);
  // Тот же запрос, что при запуске (db/database.js): базу целиком поднимать незачем
  const src = fs.readFileSync(path.join(API, 'src/db/database.js'), 'utf8');
  const sql = src.match(/UPDATE games SET text_lang = NULL WHERE text_lang LIKE [^`]+/)[0];
  await db.run(sql);
  assert.deepStrictEqual((await db.all('SELECT id FROM games WHERE text_lang IS NULL')).map((r) => r.id), ['A']);
});

test('Перевод: служба отказала — код с названием и ответом, слова к нему пишет страница', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { TranslateService } = require('../src/services/translate.js');
  const secrets = require('../src/utils/secrets.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-refused-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  tlGame(root);
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  await db.exec(`CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
  await db.exec(`CREATE TABLE game_translation (id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, engine TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0,
    check_at INTEGER NOT NULL DEFAULT 0, check_result TEXT NOT NULL DEFAULT '')`);
  secrets.setSavedSecret('deepl', 'k:fx');
  t.after(() => secrets.setSavedSecret('deepl', ''));
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'warn', () => {});
  const real = global.fetch;
  t.after(() => { global.fetch = real; });
  global.fetch = async () => ({ ok: false, status: 403, json: async () => ({}) });
  const svc = new TranslateService();
  svc.setDependencies({ dbService: { get: () => db }, gamesDir: root });
  svc.retryMs = 0;
  svc.glossaries = { create: async () => { throw new Error('нет'); }, remove: async () => {} };
  await svc.setLang('G', 'ru');
  await svc.running;
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.error], ['error', 'engine:DeepL:403']);
});

test('данные игры: System.json и события в AES (пароль — в коде игры), ключ картинок — из System.json или из самой картинки', async (t) => {
  const { readGameJson, mediaKey, forgetGame } = require('../src/utils/gameData.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gamedata-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  for (const d of ['js', 'data', 'img/pictures']) await fsp.mkdir(path.join(root, d), { recursive: true });
  // Как CryptoJS.AES.encrypt(text, "пароль"): OpenSSL «Salted__», ключ и IV — EVP_BytesToKey на MD5
  const nodeCrypto = require('crypto');
  const encrypt = (text, pass) => {
    const salt = nodeCrypto.randomBytes(8);
    let d = Buffer.alloc(0), prev = Buffer.alloc(0);
    while (d.length < 48) { prev = nodeCrypto.createHash('md5').update(Buffer.concat([prev, Buffer.from(pass), salt])).digest(); d = Buffer.concat([d, prev]); }
    const c = nodeCrypto.createCipheriv('aes-256-cbc', d.subarray(0, 32), d.subarray(32, 48));
    return Buffer.concat([Buffer.from('Salted__'), salt, c.update(text, 'utf8'), c.final()]).toString('base64');
  };
  const pass = '%8nG3()-=b%4/?#@!c5zA';
  await fsp.writeFile(path.join(root, 'js', 'rmmz_managers.js'), `DataManager.decrypt = function(file) {\n  const b = CryptoJS.AES.decrypt(file, "${pass}");\n};`);
  const key = '00112233445566778899aabbccddeeff';
  await fsp.writeFile(path.join(root, 'data', 'System.json'), encrypt(JSON.stringify({ gameTitle: 'Шпионка', encryptionKey: key }), pass));
  await fsp.writeFile(path.join(root, 'data', 'CommonEvents.json'), encrypt('[null,{"id":1,"list":[]}]', pass));
  assert.strictEqual((await readGameJson(root, path.join(root, 'data', 'System.json'))).gameTitle, 'Шпионка');
  assert.strictEqual((await readGameJson(root, path.join(root, 'data', 'CommonEvents.json'))).length, 2);
  assert.strictEqual(await mediaKey(root), key);
  // Ключа в System.json нет — он в самой картинке: первые 16 байт PNG у всех одинаковые
  await fsp.writeFile(path.join(root, 'data', 'System.json'), JSON.stringify({ gameTitle: 'Без ключа' }));
  const head = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const other = 'fedcba98765432100123456789abcdef';
  const enc = Buffer.from(head.map((b, i) => b ^ Buffer.from(other, 'hex')[i]));
  await fsp.writeFile(path.join(root, 'img', 'pictures', 'a.png_'), Buffer.concat([Buffer.from('RPGMV\0\0\0\0\x03\x01\0\0\0\0\0', 'latin1'), enc, Buffer.alloc(32)]));
  forgetGame(root);
  assert.strictEqual(await mediaKey(root), other);
  // Обычная игра — как раньше; неверный пароль — текст как есть, без падения
  await fsp.writeFile(path.join(root, 'data', 'Plain.json'), '﻿{"a":1}');
  assert.deepStrictEqual(await readGameJson(root, path.join(root, 'data', 'Plain.json')), { a: 1 });
  await fsp.writeFile(path.join(root, 'data', 'Bad.json'), encrypt('{"a":2}', 'другой пароль'));
  assert.strictEqual(await readGameJson(root, path.join(root, 'data', 'Bad.json')), null);
});

test('данные игры под другим расширением (LZString base64) и без MapInfos.json: читаются, .json главнее, копии не база, отметка обычной игры прежняя', async (t) => {
  const { readGameJson, packedData, dataStamp, forgetGame } = require('../src/utils/gameData.js');
  const { endingPlaces, endingLabels } = require('../src/utils/endings.js');
  const LZ = require('lz-string');
  const mk = async (prefix) => {
    const r = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
    t.after(() => fsp.rm(r, { recursive: true, force: true }));
    await fsp.mkdir(path.join(r, 'data'), { recursive: true });
    return r;
  };
  const root = await mk('gamepacked-');
  const d = (n) => path.join(root, 'data', n);
  const pack = (v) => LZ.compressToBase64(JSON.stringify(v));
  await fsp.writeFile(d('System.json'), JSON.stringify({ gameTitle: 'Упакованная' }));
  await fsp.writeFile(d('Actors.lzpack'), pack([null, { id: 1, name: 'Мария' }]));
  await fsp.writeFile(d('Items.lzpack'), pack([null, { id: 1, name: 'Ключ' }]));
  await fsp.writeFile(d('CommonEvents.lzpack'), pack([null, { id: 1, name: 'Финал', list: [{ code: 101, indent: 0, parameters: ['', 0, 0, 2] }, { code: 401, indent: 0, parameters: ['THE END'] }] }]));
  // Не база: копия и двойное расширение; свой .json главнее упакованного
  await fsp.writeFile(d('Skills.bak'), pack([null, { id: 9 }]));
  await fsp.writeFile(d('Troops.json.bak_pre_update'), pack([null, { id: 9 }]));
  await fsp.writeFile(d('Classes.json'), JSON.stringify([null, { id: 1, name: 'Рыцарь' }]));
  await fsp.writeFile(d('Classes.lzpack'), pack([null, { id: 1, name: 'Не тот' }]));
  await fsp.writeFile(d('Map001.json'), '{"autoplayBgm":true,"displayName":"Дом \\"1\\"","events":[]}');
  await fsp.writeFile(d('Map003.json'), '{"autoplayBgm":true,"events":[]}');
  assert.strictEqual(await packedData(root), 'lzpack');
  assert.strictEqual((await readGameJson(root, d('Actors.json')))[1].name, 'Мария');
  assert.strictEqual((await readGameJson(root, d('CommonEvents.json')))[1].name, 'Финал');
  assert.strictEqual((await readGameJson(root, d('Classes.json')))[1].name, 'Рыцарь', '.json главнее');
  assert.strictEqual(await readGameJson(root, d('Skills.json')), null, '.bak — не база');
  assert.strictEqual(await readGameJson(root, d('Troops.json')), null, 'двойное расширение — не база');
  const infos = await readGameJson(root, d('MapInfos.json'));
  assert.deepStrictEqual(infos.map((x) => x && [x.id, x.name, x.parentId]), [null, [1, 'Дом "1"', 0], null, [3, '', 0]]);
  assert.match(await dataStamp(root), /^[\d.]+\|\d+\|packed:lzpack\|maps:2$/);
  // Концовки: общие события читаются и из упакованного файла
  assert.deepStrictEqual(await endingPlaces(root), [{ label: 'the end', ce: 1, event: 'Финал' }]);
  assert.deepStrictEqual([...await endingLabels(root)], ['the end']);
  // Битый существующий .json — null, без догадок
  await fsp.writeFile(d('Skills.json'), '{oops');
  assert.strictEqual(await readGameJson(root, d('Skills.json')), null);
  forgetGame(root);
  // Обычная игра: отметка — прежняя «mtime|size», ничего упакованного нет
  const plain = await mk('gameplain-');
  await fsp.writeFile(path.join(plain, 'data', 'System.json'), '{}');
  await fsp.writeFile(path.join(plain, 'data', 'MapInfos.json'), '[null]');
  await fsp.writeFile(path.join(plain, 'data', 'Map001.json'), '{"events":[]}');
  const st = await fsp.stat(path.join(plain, 'data', 'System.json'));
  assert.strictEqual(await dataStamp(plain), `${st.mtimeMs}|${st.size}`);
  assert.strictEqual(await packedData(plain), '');
  assert.deepStrictEqual(await readGameJson(plain, path.join(plain, 'data', 'MapInfos.json')), [null]);
  assert.strictEqual(await readGameJson(plain, path.join(plain, 'data', 'Troops.json')), null);
});

test('шифр Art Encrypter (32 байта заголовка «ART…», ключ — MD5 ключа игры): размер картинки, ключ игры, картинка и звук расшифровываются; штатный RPGM — как раньше', async (t) => {
  const rpgCrypt = require('../src/utils/rpgCrypt.js');
  const { pngSize, isAnimated } = require('../src/services/gallery.js');
  const { mediaKey, forgetGame } = require('../src/utils/gameData.js');
  const { pngInfo, decrypt: pictureDecrypt } = require('../src/utils/picturetext.js');
  const nodeCrypto = require('crypto');
  // Так шифрует плагин: ключ — MD5 строки encryptionKey и он же задом наперёд, сложены первые 32 байта файла
  const own = '0123456789abcdef0123456789abcdef';
  const md5 = nodeCrypto.createHash('md5').update(own).digest();
  const key = Buffer.concat([md5, Buffer.from(md5).reverse()]);
  const art = (plain) => Buffer.concat([Buffer.from('ART\0ENCRYPTER100FREE\0VERSION\0\0\0\0', 'latin1'), Buffer.from(plain.subarray(0, 32).map((b, i) => b ^ key[i])), plain.subarray(32)]);
  const png = Buffer.alloc(6000);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(png);
  png.writeUInt32BE(1280, 16); png.writeUInt32BE(720, 20); png[24] = 8; png[25] = 6;
  const pic = art(png);
  assert.strictEqual(rpgCrypt.headOf(pic), 32);
  assert.strictEqual(rpgCrypt.pngKey(pic), key.toString('hex'), 'ключ картинки ART — из неё самой');
  assert.strictEqual(rpgCrypt.artKey(own), key.toString('hex'));
  assert.ok(rpgCrypt.decrypt(pic).equals(png) && rpgCrypt.decrypt(pic, key.toString('hex')).equals(png), 'картинка — без ключа и с ключом');
  // Галерея по началу файла: без размера все картинки игры уходили в «Прочее», и разбор их не брал
  const head = pic.subarray(0, 4096);
  assert.deepStrictEqual([pngSize(head).w, pngSize(head).h, pngSize(head).alpha], [1280, 720, true]);
  assert.strictEqual(isAnimated(head), false);
  assert.deepStrictEqual(pngInfo(head, 'CG/a.rpgmvp'), { w: 1280, h: 720, alpha: true }, '«Перевести картинки» видит размер');
  assert.ok(pictureDecrypt(pic, 'CG/a.rpgmvp').equals(png));
  // Ключ игры: из encryptionKey (MD5), а без него — из картинки; звук им расшифровывается
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'art-crypt-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  for (const d of ['data', 'img/pictures', 'audio/se']) await fsp.mkdir(path.join(root, d), { recursive: true });
  await fsp.writeFile(path.join(root, 'img', 'pictures', 'a.rpgmvp'), pic);
  await fsp.writeFile(path.join(root, 'data', 'System.json'), JSON.stringify({ hasEncryptedImages: true, encryptionKey: own }));
  assert.strictEqual(await mediaKey(root), key.toString('hex'), 'не сам encryptionKey: у ART ключ — его MD5');
  await fsp.writeFile(path.join(root, 'data', 'System.json'), JSON.stringify({ hasEncryptedImages: true }));
  forgetGame(root);
  assert.strictEqual(await mediaKey(root), key.toString('hex'), 'нет ключа в System.json — из картинки');
  await fsp.writeFile(path.join(root, 'data', 'System.json'), JSON.stringify({ hasEncryptedImages: true, encryptionKey: 'fedcba98765432100123456789abcdef' }));
  forgetGame(root);
  assert.strictEqual(await mediaKey(root), key.toString('hex'), 'ключ в System.json не подходит к картинкам (переупакованная сборка) — из картинки');
  const ogg = Buffer.concat([Buffer.from('OggS\0\x02'), nodeCrypto.randomBytes(200)]);
  await fsp.writeFile(path.join(root, 'audio', 'se', 'hit.rpgmvo'), art(ogg));
  const audio = require('../src/services/audio.js');
  assert.ok((await audio.decryptRpgmvo(path.join(root, 'audio', 'se', 'hit.rpgmvo'), root)).equals(ogg), 'звук ART');
  // Штатный RPGM: 16 байт заголовка, размер виден без ключа, ключ — сам encryptionKey
  const rpgm = Buffer.concat([Buffer.from('RPGMV\0\0\0\0\x03\x01\0\0\0\0\0', 'latin1'), Buffer.from(png.subarray(0, 16).map((b, i) => b ^ Buffer.from(own, 'hex')[i])), png.subarray(16)]);
  assert.deepStrictEqual([pngSize(rpgm).w, pngSize(rpgm).h], [1280, 720]);
  assert.ok(rpgCrypt.decrypt(rpgm, own).equals(png));
  await fsp.writeFile(path.join(root, 'img', 'pictures', 'a.rpgmvp'), rpgm);
  await fsp.writeFile(path.join(root, 'data', 'System.json'), JSON.stringify({ encryptionKey: own }));
  forgetGame(root);
  assert.strictEqual(await mediaKey(root), own);
  // Чужой заголовок (платная версия плагина) — файл как есть
  const paid = Buffer.concat([Buffer.from('ART\0ENCRYPTER100PAID'), png]);
  assert.strictEqual(rpgCrypt.headOf(paid), 0);
  assert.strictEqual(rpgCrypt.decrypt(paid), paid);
});

// ============================================================================
// Перевод игр (utils/gametext.js, services/translate.js): ничего в игре не ломается
// ============================================================================

test('перевод: видимый текст — да; скрипты, заметки, команды плагинов, переключатели — нет; строки из кода защищены', () => {
  const { eachShown, codeStrings, makeGuard } = require('../src/utils/gametext.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-'));
  try {
    const { data } = tlGame(root);
    const shown = [];
    const code = [];
    for (const f of fs.readdirSync(data)) {
      const v = JSON.parse(fs.readFileSync(path.join(data, f), 'utf8'));
      eachShown(f.slice(0, -5), v, (s) => shown.push(s));
      codeStrings(f.slice(0, -5), v, code);
    }
    for (const s of ['\\N[1]、こんにちは！\\!元気？', 'はい', 'いいえ', 'よかった。', '昔々、ある村に…', '森の入口', 'ポーション', '剣士', '戦う', '%1の勝利！', '炎', 'アリス']) {
      assert.ok(shown.includes(s), `видимое: ${s}`);
    }
    for (const s of ['イベント済み', '好感度', 'EV001', '共通', 'Actor1', 'ゲーム']) assert.ok(!shown.includes(s), `не видимое: ${s}`);
    const guard = makeGuard({ scripts: code, plugins: fs.readFileSync(path.join(root, 'G', 'www', 'js', 'plugins.js'), 'utf8') });
    assert.ok(guard('ボブ'), 'имя из скрипта (355) и заметки — защищено');
    assert.ok(guard('アリス'), 'имя из условия (111) — защищено');
    assert.ok(guard('ハイポーション'), 'предмет из заметки другого предмета — защищён');
    assert.ok(guard('森の入口'), 'строка из команды плагина — защищена');
    assert.ok(!guard('冒険'), 'подпись из параметра плагина («Title») — видимый текст, переводится');
    assert.ok(!guard('ポーション'), 'часть чужого значения («ハイポーション») — не повод не переводить');
    assert.ok(!guard('よかった。') && !guard('はい'), 'обычная реплика и вариант ответа — не защищены');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('перевод: коды игры переводчик не видит; потерял или повторил код — строка остаётся оригинальной', () => {
  const { protect, restore } = require('../src/utils/gametext.js');
  const p = protect('\\N[1]、こんにちは！\\!元気？\\C[2]50\\C[0]G <WordWrap> %1');
  assert.strictEqual(p.codes.join(' '), '\\N[1] \\! \\C[2] \\C[0] <WordWrap> %1');
  assert.ok(!/\\|%1|WordWrap/.test(p.text), p.text);
  // Служба вернула метки с пробелами вокруг — коды на месте, лишних пробелов у кодов нет
  const back = restore('<x i="0"/>, hello! <x i="1"/> How are you? <x i="2"/>50<x i="3"/>G <x i="4"/> <x i="5"/>', p.codes);
  assert.strictEqual(back, '\\N[1], hello! \\! How are you? \\C[2]50\\C[0]G <WordWrap> %1');
  // В японском пробелов нет, и служба оставляет метку вплотную к словам: «единственная\\C[5]дочь» на экране
  // слиплось бы — перед кодом между буквами ставится пробел, у перевода строки — нет
  const glued = protect('一人娘\\C[5]マーベル\\C[0]よ\nはい');
  assert.strictEqual(restore('единственная<x i="0"/>дочь<x i="1"/>Сэйбл<x i="2"/>да', glued.codes), 'единственная \\C[5]дочь \\C[0]Сэйбл\nда');
  const one = (src, out) => restore(out, protect(src).codes);
  assert.strictEqual(one('あ\\C[2]\\I[5]い', 'а<x i="0"/><x i="1"/>б'), 'а \\C[2]\\I[5]б', 'серия кодов — один пробел перед ней');
  assert.strictEqual(one('あ\\C[2]い', 'а <x i="0"/>б'), 'а \\C[2]б', 'пробел уже есть — второй не ставим');
  assert.strictEqual(one('あ\\.\\.い', 'Н<x i="0"/><x i="1"/>ет'), 'Н\\.\\.ет', 'паузу внутри слова не разрываем');
  assert.strictEqual(one('アリス\\C[2]は', 'アリス<x i="0"/>は'), 'アリス\\C[2]は', 'между японскими буквами пробелов нет');
  assert.strictEqual(restore('hello <x i="0"/> <x i="1"/>', p.codes), null, 'потеряны коды');
  assert.strictEqual(restore('<x i="0"/><x i="0"/><x i="1"/><x i="2"/><x i="3"/><x i="4"/><x i="5"/>', p.codes), null, 'код повторён');
  assert.strictEqual(restore('<x i="9"/>', protect('\\C[1]').codes), null, 'чужой код');
  // Перевод строки внутри описания — тоже код: остаётся на своём месте
  const d = protect('村の剣士。\nよろしく。');
  assert.strictEqual(restore('Village swordswoman.<x i="0"/>Nice to meet you.', d.codes), 'Village swordswoman.\nNice to meet you.');
  // Google и Microsoft закрывают метку отдельным тегом
  assert.strictEqual(restore('A <x i="0"></x>B', protect('A\\!B').codes), 'A \\!B');  // Строка из одних кодов — не текст: переводить нечего
  const { isText } = require('../src/utils/gametext.js');
  assert.ok(!isText('\\V[7]') && !isText('\\I[64]\\C[2]') && isText('\\C[2]Alice'));
});

test('перевод: код плагина с цифрами или аргументом — одной меткой целиком (\\F1[…], \\I[\\V[1]], \\nc<>); буква кода — не слово', () => {
  const { protect, restore, codeSet, isText, spaceCodes } = require('../src/utils/gametext.js');
  const { polish } = require('../src/utils/polish.js');
  // Лицо и движение LL_StandingPicture: служба видела «1[NLA_Yawn]» и переводила имя картинки («\F1 [NLA_Использовать]»)
  const p = protect('\\AA[N]\\F1[NLA_Yawn]\\F2[MOB]\\M1[jump]あなたは', { pairs: true });
  assert.deepStrictEqual(p.codes, ['\\AA[N]', '\\F1[NLA_Yawn]', '\\F2[MOB]', '\\M1[jump]']);
  assert.strictEqual(p.text, '<x i="0"/><x i="1"/><x i="2"/><x i="3"/>あなたは');
  assert.strictEqual(restore('<x i="0"/><x i="1"/><x i="2"/><x i="3"/>Ты', p.codes, p.pairs), '\\AA[N]\\F1[NLA_Yawn]\\F2[MOB]\\M1[jump]Ты');
  // Код внутри аргумента и <…> после букв — тоже целиком: «]» и «<>» службе не видны
  assert.deepStrictEqual(protect('\\I[\\V[19]]はい').codes, ['\\I[\\V[19]]']);
  assert.deepStrictEqual(protect('\\F1[\\v[7]]はい').codes, ['\\F1[\\v[7]]']);
  assert.deepStrictEqual(protect('\\nc<>はい').codes, ['\\nc<>']);
  assert.deepStrictEqual(protect('\\js<$dataItems[1].name>を得た').codes, ['\\js<$dataItems[1].name>']);
  // Строка из одних таких кодов — не текст; цифры без скобки — текст («\G50000» — валюта и число)
  assert.ok(!isText('\\F1[NLA]\\F2[MOB]') && isText('\\G50000'));
  assert.deepStrictEqual(protect('\\G50000').codes, ['\\G']);
  // Окно имени с текстом — пара, как раньше; с кодом внутри — одна метка
  assert.deepStrictEqual(protect('\\n<アリス>はい', { pairs: true }).codes, ['\\n<']);
  assert.deepStrictEqual(protect('\\n<\\V[201]>はい', { pairs: true }).codes, ['\\n<\\V[201]>']);
  // Скобка не закрыта — как раньше: до первой «]»
  assert.deepStrictEqual(protect("my \\C[10'friend'\\C[0].").codes, ["\\C[10'friend'\\C[0]"]);
  // Импорт и правка руками: служба перевела аргумент — коды не те
  assert.notStrictEqual(codeSet('\\F1[NLA]はい').join(' '), codeSet('\\F1 [NLA_Использовать]Да').join(' '));
  assert.strictEqual(codeSet('\\F1[NLA]はい').join(' '), codeSet('\\F1[NLA]Да').join(' '));
  // Буква самого кода (\n, \N) — не слово: пробел перед «<\V[201]>» ломал окно имени; между словами пробел — как раньше
  assert.strictEqual(spaceCodes('\\n<\\V[201]>Текст'), '\\n<\\V[201]>Текст');
  assert.strictEqual(spaceCodes('\\N<\\N[1]>Текст'), '\\N<\\N[1]>Текст');
  assert.strictEqual(spaceCodes('слово\\F1[NLA]слово'), 'слово\\F1[NLA]слово');
  assert.strictEqual(spaceCodes('одна\\C[2]дочь\\C[0]'), 'одна \\C[2]дочь\\C[0]');
  // 【】 возвращаются в скобки текста, а не в скобки кода с цифрой
  assert.strictEqual(polish('\\F1[NLA][Notice] Сегодня праздник', '\\F1[NLA]【お知らせ】今日は祭り', 'ru', []), '\\F1[NLA]【Notice】 Сегодня праздник');
});

test('перевод игры: пачками через первую службу, лимит кончился — следующая; плохой перевод — оригинал; данные игры меняются только в тексте', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { TranslateService, QuotaError } = require('../src/services/translate.js');
  const secrets = require('../src/utils/secrets.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-job-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { data } = tlGame(root);
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  await db.exec(`CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
  await db.exec(`CREATE TABLE game_translation (id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, engine TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0,
    check_at INTEGER NOT NULL DEFAULT 0, check_result TEXT NOT NULL DEFAULT '')`);
  secrets.setSavedSecret('deepl', 'k:fx');
  secrets.setSavedSecret('microsoft', 'key|westeurope');
  t.after(() => { secrets.setSavedSecret('deepl', ''); secrets.setSavedSecret('microsoft', ''); });

  const svc = new TranslateService();
  svc.setDependencies({ dbService: { get: () => db }, gamesDir: root });
  svc.retryMs = 0;
  const asked = [];
  // «Перевод»: [EN] перед текстом, метки кодов — как есть. DeepL после первой пачки упирается в лимит;
  // строку «よかった。» Microsoft портит — теряет метку не может (в ней нет кодов), а вот у реплики с кодами — теряет
  const fake = (name) => async (texts) => {
    asked.push([name, texts.length]);
    return texts.map((s) => (s.includes('こんにちは') && name === 'microsoft' ? 'Hello!' : `[EN] ${s}`));
  };
  let deeplCalls = 0;
  svc.engines = {
    deepl: async (texts, lang, key) => { if (++deeplCalls > 1) throw new QuotaError('limit'); return fake('deepl')(texts, lang, key); },
    microsoft: fake('microsoft'),
  };
  // Пачки по 3 строки — видно смену службы
  const { BATCH } = require('../src/services/translate.js');
  const prevBatch = JSON.parse(JSON.stringify(BATCH));
  BATCH.deepl.lines = 3;
  BATCH.microsoft.lines = 3;
  t.after(() => Object.assign(BATCH, prevBatch));
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});
  await svc.setLang('G', 'en');
  await svc.running;
  const st = await svc.status('G');
  assert.strictEqual(st.state, 'done');
  assert.ok(st.done === st.total && st.total > 10, JSON.stringify(st));
  assert.deepStrictEqual(asked[0], ['deepl', 2], 'первая пачка — DeepL: имена героев (слова игры идут первыми; 剣士 собирается из набора без службы)');
  assert.ok(asked.slice(1).every(([n]) => n === 'microsoft'), 'DeepL упёрся в лимит — дальше Microsoft: ' + JSON.stringify(asked));
  assert.strictEqual(st.failed, 1, 'реплику, у которой Microsoft потерял коды, не записали');
  assert.strictEqual((await db.get("SELECT value FROM settings WHERE key LIKE 'tl_exhausted_deepl'")).value, new Date().toISOString().slice(0, 7), 'DeepL до конца месяца не спрашиваем');

  // Подстановка: тот же JSON, только видимый текст переведён; защищённое и код — байт в байт
  const before = JSON.parse(fs.readFileSync(path.join(data, 'Map001.json'), 'utf8'));
  const out = JSON.parse(await svc.overlay('G', 'Map001', fs.readFileSync(path.join(data, 'Map001.json'))));
  const list = out.events[1].pages[0].list;
  const was = before.events[1].pages[0].list;
  assert.strictEqual(list[0].parameters[4], 'アリス', 'имя говорящего — защищено (с ним сравнивает условие)');
  assert.deepStrictEqual(list[2].parameters[0], ['[EN] はい', '[EN] いいえ']);
  assert.strictEqual(list[4].parameters[0], '[EN] よかった。');
  assert.deepStrictEqual([list[5], list[6], list[7]], [was[5], was[6], was[7]], 'скрипт, команда плагина, условие — как были');
  assert.strictEqual(out.displayName, '森の入口', 'имя карты из команды плагина — защищено');
  // Всё, кроме строк, — то же: числа, коды команд, отступы
  const shape = (v) => (Array.isArray(v) ? v.map(shape) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)])) : typeof v === 'string' ? 's' : v);
  assert.deepStrictEqual(shape(out), shape(before));
  // Реплика с кодами: служба потеряла коды — в игре оригинал, а не сломанная строка
  assert.strictEqual(list[1].parameters[0], was[1].parameters[0]);
  // Остальные файлы: заметки и настройки системы не тронуты
  const sys = JSON.parse(await svc.overlay('G', 'System', fs.readFileSync(path.join(data, 'System.json'))));
  assert.deepStrictEqual([sys.switches, sys.variables, sys.gameTitle], [['', 'イベント済み'], ['', '好感度'], 'ゲーム']);
  assert.strictEqual(sys.terms.messages.victory, '%1 was victorious!', 'сообщение боя — стандартное слово набора, служба его не переводила');
  const items = JSON.parse(await svc.overlay('G', 'Items', fs.readFileSync(path.join(data, 'Items.json'))));
  assert.deepStrictEqual([items[1].note, items[2].name], ['<Upgrade:ハイポーション>', 'ハイポーション'], 'предмет, на который ссылается заметка, — защищён');
  assert.strictEqual(items[1].description, '[EN] HPを\\C[2]50\\C[0]回復する。');
  // Выключили — подстановки нет: игра получает оригинал
  await svc.setLang('G', '');
  assert.strictEqual(await svc.overlay('G', 'Map001', fs.readFileSync(path.join(data, 'Map001.json'))), null);
});

test('импорт готового перевода: JSON «оригинал → перевод» (MTool), массив пар, CSV; строки с другими кодами — нет', () => {
  const { parseImport } = require('../src/services/translate.js');
  assert.deepStrictEqual(parseImport('{"はい":"Yes","いいえ":"","\\\\C[2]赤":"\\\\C[2]Red"}'), [['はい', 'Yes'], ['\\C[2]赤', '\\C[2]Red']], 'пустой перевод — не перевод');
  assert.deepStrictEqual(parseImport('[["はい","Yes"],["x"]]'), [['はい', 'Yes']]);
  assert.deepStrictEqual(parseImport('﻿はい,Yes\r\n"こんにちは、世界","Hello, ""world"""\n'), [['はい', 'Yes'], ['こんにちは、世界', 'Hello, "world"']]);
});

test('проверка перевода: слипание находится и исправляется, ложных находок нет; размеры экрана — из данных игры', () => {
  const { glued, layoutOf, checkGame, textWidth } = require('../src/utils/tlcheck.js');
  assert.deepStrictEqual(glued('единственная\\C[5]дочь'), { kind: 'code', fix: 'единственная \\C[5]дочь' });
  assert.deepStrictEqual(glued('дело.Её зовут'), { kind: 'punct', fix: 'дело. Её зовут' });
  assert.deepStrictEqual(glued('единственнаяФон'), { kind: 'case', fix: 'единственная Фон' });
  assert.deepStrictEqual(glued('Sabelфон', 'マーベル'), { kind: 'script' });
  // Не слипание: сокращение, код в начале, латинское имя, пауза внутри слова, смесь из оригинала
  for (const ok of ['т.е. Иван', '\\C[2]Алиса', 'iPhone ок', 'Hello. World', 'Н\\.\\.\\.ет', 'Всё хорошо']) assert.strictEqual(glued(ok), null, ok);
  assert.strictEqual(glued('Нет \\I[1]кадаｄ', 'だめです\\I[1]かだかｄ'), null, 'смесь букв была в оригинале');

  // MV: ширина экрана — из плагина, шрифт и поля — только из плагина ядра; MZ — из System.json
  const mv = layoutOf({}, 'var $plugins = [{"name":"YEP_CoreEngine","status":true,"parameters":{"Screen Width":"1100","Font Size":"30","Window Padding":"18"}},{"name":"Other","status":true,"parameters":{"Font Size":"12"}}];');
  assert.deepStrictEqual([mv.mz, mv.width, mv.font, mv.padding], [false, 1100, 30, 18]);
  assert.deepStrictEqual([layoutOf({}, '').width, layoutOf({}, '').font], [816, 28], 'без плагинов — стандартные MV');
  const mz = layoutOf({ advanced: { uiAreaWidth: 1280, fontSize: 36 } }, '');
  assert.deepStrictEqual([mz.mz, mz.width, mz.font], [true, 1280, 36]);
  assert.ok(textWidth('Привет', 28) > textWidth('Пр', 28) && textWidth('あ', 20) === 20, 'японские — во всю клетку');

  // Не влезает: только то, что игра не ужмёт сама. Длинное слово реплики — переносится по буквам
  const long = 'Очень длинное описание предмета, которое никак не помещается в две строки окна подсказки даже мелким шрифтом, потому что в нём слишком много слов и подробностей про то, что он делает и откуда взялся в этом мире';
  const files = [
    ['System', { currencyUnit: 'G' }],
    ['Actors', [null, { name: 'アリス', profile: '剣士' }]],
    ['Items', [null, { name: '薬', description: '回復する。' }, { name: '剣', description: '長い説明' }]],
    ['Map001', { events: [null, { pages: [{ list: [
      { code: 101, parameters: ['', 0, 0, 2] },
      { code: 401, parameters: ['うわぁああ'] },
      { code: 102, parameters: [['はい', 'いいえ']] },
    ] }] }] }],
  ];
  const dict = new Map([
    ['うわぁああ', 'У' + 'а'.repeat(120)],
    ['はい', 'Да'],
    ['いいえ', 'Нет, я не буду ни с кем сотрудничать и не пойду ни в одну из сторон этого огромного мира, пока не узнаю всю правду о том, что здесь произошло'],
    ['回復する。', 'Восстанавливает здоровье на пятьдесят единиц, если выпить сразу после боя.'],
    ['長い説明', long],
    ['剣士', 'Мечница'],
  ]);
  const issues = checkGame(files, dict, () => false, layoutOf({}, ''));
  assert.deepStrictEqual(issues.map((x) => [x.kind, x.src]).sort(), [['choice', 'いいえ'], ['description', '長い説明']]);
});

test('проверка перевода в сервисе: оценка перед включением, проверка игры, исправление слипания в словаре', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { TranslateService } = require('../src/services/translate.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-check-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  tlGame(root);
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  await db.exec(`CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
  await db.exec(`CREATE TABLE game_translation (id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, engine TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0,
    check_at INTEGER NOT NULL DEFAULT 0, check_result TEXT NOT NULL DEFAULT '')`);
  const svc = new TranslateService();
  const changed = [];
  svc.setDependencies({ dbService: { get: () => db }, gamesDir: root, onChange: (id) => changed.push(id) });

  // Ключей служб нет — тратить нечего: оценка без службы и лимита
  const est = await svc.estimate('G', 'ru');
  // Стандартные слова (戦う, 炎, 魔法…) — из словаря терминов, в службу не уходят
  assert.ok(est.todo > 10 && est.todo < est.total && est.chars > est.todo, JSON.stringify(est));
  assert.deepStrictEqual([est.engine, est.left], ['', null]);
  await assert.rejects(svc.estimate('G', 'xx'), /Такого языка нет/);
  await assert.rejects(svc.check('G'), /Перевод не включён/);

  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'ru', 'done')");
  await db.run("INSERT INTO translations (src, lang, text) VALUES ('HPを\\C[2]50\\C[0]回復する。', 'ru', 'Восстанавливает\\C[2]50\\C[0]HP.'), ('よかった。', 'ru', 'Хорошо.Пошли'), ('はい', 'ru', 'Да')");
  // Свой перевод (загружен файлом) тоже слипся — но его делал человек: показываем, сами не правим
  await db.run("INSERT INTO translations (src, lang, text, origin) VALUES ('いいえ', 'ru', 'Нет.Никогда', 'import')");
  svc.version++;                                    // запись мимо сервиса — словарь перечитать
  const before = await svc.check('G');
  assert.deepStrictEqual(before.counts, { code: 1, punct: 2 }, JSON.stringify(before.issues));
  assert.strictEqual(before.fixable, 2);
  assert.ok(!before.issues.find((x) => x.src === 'いいえ').fix);
  assert.strictEqual((await svc.estimate('G', 'ru')).todo, est.todo - 4, 'переведённое уже не считается');

  assert.deepStrictEqual(await svc.fix('G'), { fixed: 2 });
  assert.deepStrictEqual(changed, ['G'], 'игра получит исправленный текст со следующего запуска');
  const rows = await db.all("SELECT src, text FROM translations WHERE lang = 'ru' ORDER BY src");
  assert.deepStrictEqual(Object.fromEntries(rows.map((r) => [r.src, r.text])), {
    'HPを\\C[2]50\\C[0]回復する。': 'Восстанавливает \\C[2]50\\C[0]HP.', 'いいえ': 'Нет.Никогда', 'はい': 'Да', 'よかった。': 'Хорошо. Пошли',
  });
  assert.deepStrictEqual((await svc.check('G')).counts, { punct: 1 });
  assert.deepStrictEqual(await svc.fix('G'), { fixed: 0 }, 'второй раз исправлять нечего');
});

test('перевод интерфейса: подписи и подсказки из параметров плагинов, цель задания в переменной; файлы, звуки, ключи — нет', () => {
  const { pluginTexts, overlayPlugins, makeGuard, eachShown, codeStrings, displayText } = require('../src/utils/gametext.js');
  const { termOf } = require('../src/utils/glossary.js');
  // Меню как у LL_MenuScreenCustomMV: список структур в строке JSON; рядом — картинка, звук, переключатель
  const help = JSON.stringify([JSON.stringify({ symbol: 'アイテム', helpText: '入手したアイテムを使用します。' })]);
  const src = `// шапка
var $plugins =
${JSON.stringify([
    { name: 'Menu', status: true, parameters: { menuHelpTexts: help, leftBlockLabel: '現在地：', 'ピクチャ1': 'わく', fileName: 'あみ', 'Switch': '開始', 'Command Name': 'Load', 'テキスト1': '探索度', 'Name': '画像名' } },
    { name: 'Off', status: false, parameters: { 'Help Text': '使わない' } },
  ])};
`;
  assert.deepStrictEqual(pluginTexts(src).sort(), ['アイテム', '入手したアイテムを使用します。', '現在地：', '探索度', '画像名'].sort());
  // Картинки, файлы, переключатели — защищены (имя файла игры в подписи — это решает сервис: tl-terms ниже)
  const guard = makeGuard({ plugins: src });
  assert.ok(guard('わく') && guard('あみ') && guard('開始'), 'картинки, файлы, переключатели — защищены');
  const dict = new Map([['アイテム', 'Предметы'], ['入手したアイテムを使用します。', 'Использовать предмет…'], ['現在地：', 'Где я:'], ['わく', 'Рамка']]);
  const out = overlayPlugins(src, (s) => (guard(s) ? undefined : dict.get(s)));
  assert.ok(out.startsWith('// шапка\nvar $plugins =\n'), 'остальной файл — как был');
  const list = JSON.parse(out.match(/\$plugins =\n(\[[\s\S]*\]);/)[1]);
  const menu = list[0].parameters;
  assert.deepStrictEqual(JSON.parse(JSON.parse(menu.menuHelpTexts)[0]), { symbol: 'Предметы', helpText: 'Использовать предмет…' }, 'вложенный JSON — снова строкой, как ждёт плагин');
  assert.deepStrictEqual([menu.leftBlockLabel, menu['ピクチャ1'], menu.fileName], ['Где я:', 'わく', 'あみ']);
  assert.strictEqual(list[1].parameters['Help Text'], '使わない', 'выключенный плагин не трогаем');
  assert.strictEqual(overlayPlugins(src, () => undefined), null, 'нечего переводить — оригинал');

  // Комментарии плагина (справка) не защищают; строка = имя параметра — чтение параметра; стандартное слово
  // меню кодом плагина не защищается, если так сказано (exempt)
  const plugin = "/*:\n * @param 常時ダッシュ\n * @default ゲーム終了\n */\nvar p = getParam(['AlwaysDash', '常時ダッシュ']); if (type === 'アイテム') {}\n";
  const params = 'var $plugins = [{"name":"Cfg","status":true,"parameters":{"常時ダッシュ":"true"}}];';
  const g2 = makeGuard({ plugins: params, pluginFiles: [plugin], exempt: (s) => !!termOf(s, 'en') });
  assert.ok(!g2('ゲーム終了') && !g2('常時ダッシュ') && !g2('アイテム'));
  assert.ok(makeGuard({ pluginFiles: [plugin] })('アイテム'), 'без exempt — защищено, как раньше');
  assert.ok(makeGuard({ scripts: ["if (x === 'アイテム') {}"], exempt: () => true })('アイテム'), 'скрипт события защищает и стандартное слово');

  // Цель задания: «переменная = 'текст'» — видимый текст; в кавычках перевод экранируется
  const map = { events: [null, { pages: [{ list: [
    { code: 122, parameters: [4, 4, 0, 4, "'北門警備隊詰所へ'"] },
    { code: 122, parameters: [5, 5, 0, 4, '$gameVariables.value(4) + 1'] },
    { code: 0, parameters: [] },
  ] }] }] };
  const shown = [];
  eachShown('Map001', map, (v, set) => { shown.push(v); set("К посту 'Север'"); });
  assert.deepStrictEqual(shown, ['北門警備隊詰所へ']);
  assert.strictEqual(map.events[1].pages[0].list[0].parameters[4], "'К посту \\'Север\\''");
  assert.strictEqual(map.events[1].pages[0].list[1].parameters[4], '$gameVariables.value(4) + 1', 'скрипт — как был');
  // Перевод строки в переводе — экранирован: иначе скрипт события не разберётся и игра упадёт
  const m2 = { events: [null, { pages: [{ list: [{ code: 122, parameters: [4, 4, 0, 4, '"北へ"'] }, { code: 122, parameters: [5, 5, 0, 4, "'door_open'"] }] }] }] };
  const seen2 = [];
  eachShown('Map001', m2, (v, set) => { seen2.push(v); set('На\nсевер "сейчас"\u2028'); });
  assert.deepStrictEqual(seen2, ['北へ'], 'латиница в кавычках — ключ, не текст');
  const lit = m2.events[1].pages[0].list[0].parameters[4];
  assert.strictEqual(eval(lit), 'На\nсевер "сейчас"\u2028');
  assert.ok(!/[\n\u2028]/.test(lit));
  // Имя события и общего события плагин ищет как есть — не переводим
  assert.deepStrictEqual(pluginTexts('var $plugins = [{"name":"P","status":true,"parameters":{"Event Name":"宝箱","Common Event Name":"回復","Map Name":"森"}}];'), []);
  const code = [];
  codeStrings('Map001', { events: [null, { pages: [{ list: [{ code: 122, parameters: [4, 4, 0, 4, "'北へ'"] }, { code: 108, parameters: ['<選択肢ヘルプ>'] }] }] }] }, code);
  assert.deepStrictEqual(code, ['<選択肢ヘルプ>'], 'текст в кавычках — не код; комментарий события — код');

  // Стандартные слова — по одному образцу, «ＨＰ» и «HP» — одно; троеточие — обычными точками
  assert.deepStrictEqual([termOf('最大ＨＰ', 'ru'), termOf('最大HP', 'en'), termOf('攻撃力', 'de'), termOf('BGM音量', 'ru'), termOf('勇者', 'ru')], ['Макс. HP', 'Max HP', 'Angriff', 'Громкость музыки', undefined]);
  assert.strictEqual(displayText('То есть… Ну・・・ да‥'), 'То есть... Ну... да..');
});

test('перевод: стандартные слова — из словаря терминов поверх машинного, свой перевод главнее; новые строки игры — «на паузе»', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { TranslateService } = require('../src/services/translate.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-terms-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { data } = tlGame(root);
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  await db.exec(`CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
  await db.exec(`CREATE TABLE game_translation (id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, engine TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0,
    check_at INTEGER NOT NULL DEFAULT 0, check_result TEXT NOT NULL DEFAULT '')`);
  const svc = new TranslateService();
  svc.setDependencies({ dbService: { get: () => db }, gamesDir: root });
  t.mock.method(console, 'log', () => {});
  await db.run("INSERT INTO translations (src, lang, text) VALUES ('戦う', 'ru', 'Бороться')");
  await db.run("INSERT INTO translations (src, lang, text, origin) VALUES ('逃げる', 'ru', 'Удрать', 'import')");
  const text = await svc.gameText('G');
  await svc.applyTerms(text.strings, 'ru');
  const rows = Object.fromEntries((await db.all("SELECT src, text, origin FROM translations WHERE lang = 'ru'")).map((r) => [r.src, [r.text, r.origin]]));
  assert.deepStrictEqual(rows['戦う'], ['Сражаться', 'glossary'], 'машинный перевод термина — заменён образцом');
  assert.deepStrictEqual(rows['逃げる'], ['Удрать', 'import'], 'свой перевод — не трогаем');
  assert.deepStrictEqual(rows['炎'], ['Огонь', 'glossary']);
  assert.strictEqual(await svc.applyTerms(text.strings, 'ru'), 0, 'второй раз менять нечего');

  // Подписи плагинов попадают в текст игры; plugins.js отдаётся с переводом
  assert.ok(text.strings.includes('冒険'), 'Title из параметров плагина');
  // Картинка с именем, как у реплики: реплика переводится, параметр-ссылка на картинку — нет
  fs.mkdirSync(path.join(root, 'G', 'www', 'img', 'pictures'), { recursive: true });
  fs.writeFileSync(path.join(root, 'G', 'www', 'img', 'pictures', 'よかった。.png'), '');
  fs.writeFileSync(path.join(root, 'G', 'www', 'js', 'plugins.js'), 'var $plugins = [{"name":"Quest","status":true,"parameters":{"Title":"冒険","Help Text":"よかった。"}}];');
  svc.cache.clear();
  const text2 = await svc.gameText('G');
  assert.ok(text2.strings.includes('よかった。'), 'реплика с текстом, как имя картинки, — переводится');
  await db.run("INSERT INTO translations (src, lang, text) VALUES ('よかった。', 'ru', 'Хорошо.')");
  await db.run("INSERT INTO game_translation (id, lang, state, done, total) VALUES ('G', 'ru', 'done', ?, ?)", [text.all.length, text.all.length]);
  await db.run("INSERT INTO translations (src, lang, text) VALUES ('冒険', 'ru', 'Приключение…')");
  svc.version++;
  const js = await svc.overlayPlugins('G', fs.readFileSync(path.join(root, 'G', 'www', 'js', 'plugins.js'), 'utf8'));
  assert.match(js, /"Title":"Приключение\.\.\."/);
  assert.match(js, /"Help Text":"よかった。"/, 'параметр, равный имени картинки, — как был');
  assert.strictEqual((await svc.status('G')).state, 'done');
  // Игру обновили — строк стало больше: «на паузе», «Продолжить» переведёт новое
  const map = JSON.parse(fs.readFileSync(path.join(data, 'Map001.json'), 'utf8'));
  map.events[1].pages[0].list.splice(1, 0, { code: 401, indent: 0, parameters: ['新しい台詞'] });
  fs.writeFileSync(path.join(data, 'Map001.json'), JSON.stringify(map));
  svc.cache.clear();
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.total], ['paused', text.all.length + 1]);
});

test('словарь терминов из переведённых игр: голоса по местам в System.json, явное большинство — главнее встроенного', async (t) => {
  const { TermLibrary, languageOf } = require('../src/services/termlib.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'termlib-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const JA = ['戦う', '逃げる', '攻撃', '防御', 'アイテム', 'スキル', '装備', 'ステータス', '並び替え', 'セーブ', 'ゲーム終了', 'オプション'];
  const game = (name, commands, params = [], messages = {}, www = false) => {
    const dir = path.join(root, name, ...(www ? ['www'] : []), 'data');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'System.json'), '﻿' + JSON.stringify({ terms: { commands, params, basic: [], messages } }));
  };
  const ru = (flee, opt) => ['Бой', flee, 'Атака', 'Защита', 'Предметы', 'Навыки', 'Экипировка', 'Статус', 'Порядок', 'Сохранить', 'Выйти', opt];
  game('R1', ru('Побег', 'Параметры'), ['Макс. HP', 'Макс. MP', '\\I[5]Атака'], { alwaysDash: 'Всегда бежать' });
  game('R2', ru('Побег', 'Параметры'), ['Макс. HP', 'MaxMP', 'Сила атаки'], { alwaysDash: 'Всегда бежать' }, true);
  game('R3', ru('побег', 'Настройки'), ['Макс. HP', '', 'Атака'], { alwaysDash: 'всегда бежать' });
  game('R4', ru('Бежать', 'Параметры'), ['Макс. HP', '', 'Атака'], { alwaysDash: '{dash}' });
  game('J1', JA);                                            // японская — не считается
  game('E1', ['Fight', 'Escape', 'Attack', 'Guard', 'Item', 'Skill', 'Equip', 'Status', 'Formation', 'Save', 'Game End', 'Options']);
  // Необычные System.json: команды строкой, пустой файл — не ломают подсчёт; французская — не английская
  fs.mkdirSync(path.join(root, 'Odd', 'data'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Odd', 'data', 'System.json'), JSON.stringify({ terms: { commands: 'Fight', params: {} } }));
  fs.mkdirSync(path.join(root, 'Empty', 'data'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Empty', 'data', 'System.json'), '');
  game('F1', ['Combattre', 'Fuir', 'Attaquer', 'Défendre', 'Objets', 'Compétences', 'Équiper', 'Statut', 'Formation', 'Sauver', 'Quitter', 'Options']);
  fs.mkdirSync(path.join(root, '_old', 'X', 'data'), { recursive: true });
  fs.writeFileSync(path.join(root, '_old', 'X', 'data', 'System.json'), JSON.stringify({ terms: { commands: ru('Удрать', 'Опции') } }));
  assert.deepStrictEqual([languageOf(ru('Побег', 'Опции')), languageOf(JA), languageOf(['Kämpfen', 'Fliehen', 'Angriff', 'Abwehr', 'Gegenstände', 'Fähigkeiten', 'Ausrüstung', 'Status'])], ['ru', null, 'de']);

  const lib = new TermLibrary();
  lib.setDir(root);
  const l = await lib.load();
  assert.deepStrictEqual([l.langs.ru.games, l.langs.en.games, l.langs.de.games], [4, 1, 0]);
  const ruTerms = Object.fromEntries([...l.langs.ru.terms.values()].map((x) => [x.ja, [x.text, x.votes, x.total]]));
  // «побег» и «Побег» — один голос, пишется частый вариант; код значка \I[5] — не часть слова
  assert.deepStrictEqual(ruTerms['逃げる'], ['Побег', 3, 4]);
  assert.deepStrictEqual(ruTerms['攻撃力'], ['Атака', 3, 4]);
  assert.deepStrictEqual(ruTerms['最大HP'], ['Макс. HP', 4, 4]);
  assert.deepStrictEqual(ruTerms['常時ダッシュ'], ['Всегда бежать', 3, 3], 'заготовка {dash} не голосует');
  assert.deepStrictEqual(ruTerms['オプション'], ['Параметры', 3, 4]);
  assert.ok(!ruTerms['最大MP'], 'одна игра (латиница в русской не считается) — мало голосов');
  assert.ok(!l.langs.en.terms.size, 'одна английская игра — меньше 3 голосов');

  // Сервис: термин из библиотеки — поверх встроенного («Бежать» → «Побег»), встроенный — где голосов мало
  const { TranslateService } = require('../src/services/translate.js');
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec(`CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
  const svc = new TranslateService();
  svc.setDependencies({ dbService: { get: () => db }, gamesDir: root });
  await svc.applyTerms(['逃げる', '最大MP', '勇者'], 'ru');
  const rows = Object.fromEntries((await db.all('SELECT src, text FROM translations')).map((r) => [r.src, r.text]));
  assert.deepStrictEqual(rows, { '逃げる': 'Побег', '最大MP': 'Макс. MP' });
  const report = await svc.termsReport();
  assert.deepStrictEqual(report.games, { en: 1, ru: 4, de: 0 });
  const flee = report.terms.find((r) => r.ja === '逃げる');
  assert.deepStrictEqual([flee.ru, flee.en], [{ text: 'Побег', votes: 3, total: 4 }, { text: 'Escape' }]);
});

test('глоссарий DeepL: имена героев — первой пачкой, потом глоссарий из имён и характеристик; английские вставки — без него', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { TranslateService, BATCH, sourceOf } = require('../src/services/translate.js');
  const secrets = require('../src/utils/secrets.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-gloss-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { data } = tlGame(root);
  // Героиня, имя которой нигде в коде нет (переводится), и английская строка в японской игре
  const actors = JSON.parse(fs.readFileSync(path.join(data, 'Actors.json'), 'utf8'));
  actors.push({ id: 3, name: 'クレア', nickname: '', profile: '', note: '', characterName: '', faceName: '' });
  fs.writeFileSync(path.join(data, 'Actors.json'), JSON.stringify(actors));
  const map = JSON.parse(fs.readFileSync(path.join(data, 'Map001.json'), 'utf8'));
  map.events[1].pages[0].list.splice(0, 0, { code: 101, indent: 0, parameters: ['', 0, 0, 2] }, { code: 401, indent: 0, parameters: ['Game Over'] });
  fs.writeFileSync(path.join(data, 'Map001.json'), JSON.stringify(map));
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  await db.exec(`CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
  await db.exec(`CREATE TABLE game_translation (id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, engine TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0,
    check_at INTEGER NOT NULL DEFAULT 0, check_result TEXT NOT NULL DEFAULT '')`);
  secrets.setSavedSecret('deepl', 'k:fx');
  t.after(() => secrets.setSavedSecret('deepl', ''));
  const prev = JSON.parse(JSON.stringify(BATCH));
  BATCH.deepl.lines = 4;
  t.after(() => Object.assign(BATCH, prev));
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});

  const run = async (createFails) => {
    await db.exec('DELETE FROM translations; DELETE FROM game_translation');
    const svc = new TranslateService();
    svc.setDependencies({ dbService: { get: () => db }, gamesDir: root });
    svc.retryMs = 0;
    const calls = [];
    const made = [];
    const removed = [];
    // Перевод — без японского: с глоссарием японское в ответе — повод спросить ещё раз без него
    svc.engines = { deepl: async (texts, lang, key, opts) => { calls.push([texts.slice(), opts || null]); return texts.map((x) => (x === 'クレア' ? 'Клэр' : `[RU] ${x.replace(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]+/gu, 'ja')}`)); } };
    svc.glossaries = {
      create: async (key, source, target, entries) => { if (createFails) throw new Error('DeepL: глоссарий не создан (400)'); made.push([source, target, entries]); return 'g1'; },
      remove: async (key, id) => { removed.push(id); },
    };
    await svc.setLang('G', 'ru');
    await svc.running;
    return { svc, calls, made, removed };
  };

  assert.strictEqual(sourceOf(['こんにちは', 'Game Over']), 'ja');
  const { svc, calls, made, removed } = await run(false);
  assert.strictEqual((await svc.status('G')).state, 'done');
  // Первыми идут слова игры (имена героев — вид «name», с подсказкой DeepL) и без глоссария: его ещё не из чего делать
  // Порядок строго: пачка имён героев (вид «name», своя подсказка, без глоссария), затем пачки других видов слов
  // (тоже с подсказкой), и только потом строки игры — уже с глоссарием и без подсказки
  assert.deepStrictEqual(calls[0], [['アリス', 'ボブ', 'クレア'], { context: 'Names of characters in a Japanese fantasy RPG' }], JSON.stringify(calls[0]));
  const wordHint = (o) => / in a Japanese fantasy RPG$/.test(o?.context || '');
  const lineAt = calls.findIndex(([, o]) => !wordHint(o));
  assert.ok(lineAt >= 1, 'слова перед строками');
  assert.ok(calls.slice(0, lineAt).every(([, o]) => o.context && !o.glossary), 'до первой строки — только слова с подсказкой, без глоссария');
  assert.ok(calls.slice(lineAt).every(([, o]) => !wordHint(o)), 'после слов подсказки о словах нет ни у одной пачки');
  assert.strictEqual(calls.slice(lineAt).find(([x]) => x.some((s) => /[\u3040-\u30ff\u4e00-\u9fff]/.test(s)))[1]?.glossary, 'g1', 'первая пачка японских строк идёт уже с глоссарием');
  assert.deepStrictEqual(made.map(([s, l]) => [s, l]), [['ja', 'ru']]);
  const entries = Object.fromEntries(made[0][2]);
  assert.strictEqual(entries['クレア'], 'Клэр', 'имя — как его перевели');
  assert.ok(!('最大HP' in entries) && !('炎' in entries) && !('攻撃' in entries), 'в глоссарии только имена');
  // Строки с японским — с глоссарием, «Game Over» — отдельным запросом без него
  const rest = calls.slice(lineAt);
  const withG = rest.filter(([, o]) => o?.glossary);
  const without = rest.filter(([, o]) => !o?.glossary);
  assert.ok(withG.length && withG.every(([, o]) => o.glossary === 'g1' && o.source === 'ja'));
  const plain = without.flatMap(([x]) => x);
  assert.ok(plain.includes('Game Over') && plain.every((x) => !/[\u3040-\u30ff\u4e00-\u9fff]/.test(x)), JSON.stringify(plain));
  assert.ok(withG.flatMap(([x]) => x).every((x) => /[\u3040-\u30ff\u4e00-\u9fff]/.test(x)));
  assert.deepStrictEqual(removed, ['g1'], 'после перевода глоссарий удалён');

  // Глоссарий не создался — переводим без него, перевод не останавливается
  const r2 = await run(true);
  // DeepL отказал в переводе с глоссарием (не лимит) — пачка повторяется без глоссария, перевод доходит до конца
  {
    await db.exec('DELETE FROM translations; DELETE FROM game_translation');
    const svc3 = new TranslateService();
    svc3.setDependencies({ dbService: { get: () => db }, gamesDir: root });
    svc3.retryMs = 0;
    svc3.parallel = 1;                              // по одному: считаем попытки с подсказкой и с глоссарием
    const calls3 = [];
    const removed3 = [];
    svc3.engines = { deepl: async (texts, lang, key, opts) => {
      calls3.push(!!opts);
      if (opts) throw new Error('DeepL ответил 400');
      return texts.map((x) => `[RU] ${x}`);
    } };
    svc3.glossaries = { create: async () => 'g3', remove: async (k, id) => { removed3.push(id); } };
    await svc3.setLang('G', 'ru');
    await svc3.running;
    const st3 = await svc3.status('G');
    assert.deepStrictEqual([st3.state, st3.done === st3.total], ['done', true]);
    assert.deepStrictEqual(calls3.filter(Boolean).length, 2, 'одна попытка с подсказкой слов и одна с глоссарием');
    assert.deepStrictEqual(removed3, ['g3']);
  }
  assert.strictEqual((await r2.svc.status('G')).state, 'done');
  assert.ok(r2.calls.every(([, o]) => !o?.glossary));
  assert.deepStrictEqual(r2.removed, []);
});

test('службы: нейросеть — у DeepSeek остаток на счёте и $ за месяц, у другой службы — только знаки и без запроса счёта; денег нет — так и сказано', async (t) => {
  const http = require('http');
  const { QuotaService } = require('../src/services/quota.js');
  const secrets = require('../src/utils/secrets.js');
  const { svc } = await queueEnv(t);
  const prevEnv = process.env.LLM_API;
  delete process.env.LLM_API;
  t.after(() => { if (prevEnv !== undefined) process.env.LLM_API = prevEnv; });
  // Поддельный DeepSeek: /user/balance как у них (суммы строками, валюта счёта); у «другой службы» (…/v1) такого адреса нет — 404
  const asked = [];
  let money = { is_available: true, balance_infos: [{ currency: 'USD', total_balance: '4.58', granted_balance: '0.00', topped_up_balance: '4.58' }] };
  const srv = http.createServer((req, res) => {
    asked.push(req.url);
    if (req.url === '/user/balance' && req.headers.authorization === 'Bearer sk-test0123456789abcdef') return res.writeHead(money ? 200 : 500, { 'content-type': 'application/json' }).end(JSON.stringify(money || {}));
    res.writeHead(404, { 'content-type': 'application/json' }).end('{}');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  svc.llmTuning = { fetch: (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init) };
  // Остальные службы сводки — без сети: DeepL из queueEnv «не ответил»
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('fetch failed'); });
  const q = new QuotaService();
  q.setDependencies({ translate: svc });
  assert.deepStrictEqual((await q.report()).services.llm, { key: false }, 'без ключа — «не настроено»');
  secrets.setSavedSecret('llm', 'sk-test0123456789abcdef');
  t.after(() => secrets.setSavedSecret('llm', ''));
  q.invalidate();
  const now = Date.now();
  await svc.addUsage('llm', 233185, now);
  await svc.addCost('llm', 0.42, now);
  const s = (await q.report({ now })).services.llm;
  assert.deepStrictEqual(s, { key: true, ok: true, unit: 'usd', balance: { total: 4.58, currency: 'USD' }, usd: 0.42, chars: 233185, exhausted: false, from: 'local' });
  assert.deepStrictEqual(asked, ['/user/balance']);
  // Счёт — общий с переводом (llmBalance, 5 минут): цена в вопросе его не спросит ещё раз; «Проверить сейчас» (fresh) — спросит
  assert.strictEqual((await svc.llmBalance({ now: now + 1000 })).total, 4.58);
  assert.strictEqual(asked.length, 1);
  money = { is_available: false, balance_infos: [{ currency: 'USD', total_balance: '0.00' }] };
  const broke = (await q.report({ fresh: true, now: now + 2000 })).services.llm;
  assert.deepStrictEqual([broke.balance, broke.exhausted, asked.length], [{ total: 0, currency: 'USD' }, true, 2]);
  // Счёт в юанях — в юанях, без пересчёта; $ месяца — по-прежнему в $ (наша цена)
  money = { is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '12.50' }] };
  const cny = (await q.report({ fresh: true, now: now + 3000 })).services.llm;
  assert.deepStrictEqual([cny.balance, cny.usd, cny.exhausted], [{ total: 12.5, currency: 'CNY' }, 0.42, false]);
  // Счёт не ответил как надо — остатка нет, а $ и знаки месяца есть
  money = null;
  const down = (await q.report({ fresh: true, now: now + 4000 })).services.llm;
  assert.deepStrictEqual([down.ok, down.balance, down.usd, down.chars], [null, null, 0.42, 233185]);
  // Другая служба: счёт не спрашиваем, $ DeepSeek — не про неё; знаки месяца — да
  secrets.setSavedSecret('llm', `${base}/v1|m1|k1`);
  q.invalidate();
  svc.llmLast = null;
  const n = asked.length;
  const other = (await q.report({ fresh: true, now })).services.llm;
  assert.deepStrictEqual([other.key, other.ok, other.balance, other.usd, other.chars, other.exhausted], [true, null, null, null, 233185, false]);
  assert.strictEqual(asked.length, n, 'у другой службы /user/balance нет — запроса не было');
  // 402 у другой службы — «нет денег», пока отметку не снимет новый месяц или новый ключ; счёт и тут не спрашиваем: медленная служба
  // (Ollama) держала бы окно настроек до 4 с
  await svc.markExhausted('llm', now);
  const m = asked.length;
  // Ответ счёта, запомненный при отказе, устарел (5 минут прошли)
  svc.llmLast = null;
  assert.strictEqual((await q.report({ fresh: true, now })).services.llm.exhausted, true);
  await svc.db().run("UPDATE settings SET value = '2000-01' WHERE key = 'tl_exhausted_llm'");
  svc.llmLast = null;
  assert.strictEqual((await q.report({ fresh: true, now })).services.llm.exhausted, false);
  assert.strictEqual(asked.length, m, 'отметка у другой службы — без запроса счёта');
});

test('перевести заново: машинный перевод — ещё раз, свой из файла и стандартные слова — нет; поиск строк; перевод файлом', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { TranslateService } = require('../src/services/translate.js');
  const secrets = require('../src/utils/secrets.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-redo-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  tlGame(root);
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  await db.exec(`CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
  await db.exec(`CREATE TABLE game_translation (id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, engine TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0,
    check_at INTEGER NOT NULL DEFAULT 0, check_result TEXT NOT NULL DEFAULT '')`);
  secrets.setSavedSecret('deepl', 'k:fx');
  t.after(() => secrets.setSavedSecret('deepl', ''));
  t.mock.method(console, 'log', () => {});
  const svc = new TranslateService();
  svc.setDependencies({ dbService: { get: () => db }, gamesDir: root });
  svc.retryMs = 0;
  const sent = [];
  svc.engines = { deepl: async (texts) => { sent.push(...texts); return texts.map((x) => `[NEW] ${x}`); } };
  svc.glossaries = { create: async () => 'g', remove: async () => {} };
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'ru', 'done')");
  await db.run(`INSERT INTO translations (src, lang, text, origin) VALUES ('よかった。', 'ru', 'Хорошо.', 'machine'), ('はい', 'ru', 'Да', 'import'),
    ('戦う', 'ru', 'Сражаться', 'glossary'), ('いいえ', 'ru', '', 'failed')`);

  const all = await svc.redoSet((await svc.gameText('G')).strings, 'ru', 'all');
  assert.ok(all.has('よかった。') && all.has('いいえ') && !all.has('はい') && !all.has('戦う'));
  assert.strictEqual((await svc.redoSet(['よかった。'], 'ru', ['よかった。', 'не из игры'])).size, 1, 'чужие строки — нет');

  // Поиск строк: по переводу и по оригиналу, с отметкой, чей перевод
  const found = await svc.lines('G', 'хорош');
  assert.deepStrictEqual(found.items, [{ src: 'よかった。', text: 'Хорошо.', origin: 'machine' }]);
  assert.deepStrictEqual((await svc.lines('G', 'はい')).items.map((x) => x.origin), ['import']);

  // Заново — выбранные: машинная и не вышедшая — в службу, своя — нет
  const est = await svc.estimate('G', 'ru', ['よかった。', 'はい', 'いいえ']);
  assert.strictEqual(est.todo >= 2, true);
  await svc.redo('G', ['よかった。', 'はい', 'いいえ']);
  await svc.running;
  assert.ok(sent.includes('よかった。') && sent.includes('いいえ') && !sent.includes('はい'), JSON.stringify(sent));
  const rows = Object.fromEntries((await db.all("SELECT src, text, origin FROM translations WHERE lang = 'ru'")).map((r) => [r.src, [r.text, r.origin]]));
  assert.deepStrictEqual(rows['よかった。'], ['[NEW] よかった。', 'machine']);
  assert.deepStrictEqual(rows['いいえ'], ['[NEW] いいえ', 'machine'], 'не вышедшая раньше — теперь переведена');
  assert.deepStrictEqual(rows['はい'], ['Да', 'import']);
  await assert.rejects(svc.redo('G', 'не список'), /Нужен список строк/);

  // Шаблон: служба потеряла число — та же строка ещё раз, с метками; переведённые раньше шаблоны — один раз заново
  const map2 = JSON.parse(fs.readFileSync(path.join(root, 'G', 'www', 'data', 'Map001.json'), 'utf8'));
  map2.events[1].pages[0].list.splice(0, 0, { code: 101, indent: 0, parameters: ['', 0, 0, 2] }, { code: 401, indent: 0, parameters: ['%1日目の朝'] });
  fs.writeFileSync(path.join(root, 'G', 'www', 'data', 'Map001.json'), JSON.stringify(map2));
  svc.cache.clear();
  const asked = [];
  svc.engines = { deepl: async (texts) => { asked.push(...texts); return texts.map((x) => (/71/.test(x) ? 'Morning of the day' : x.replace('<x i="0"/>日目の朝', 'Morning of day <x i="0"/>'))); } };
  await svc.redo('G', ['%1日目の朝']);
  await svc.running;
  assert.deepStrictEqual(asked.filter((x) => x.includes('日目の朝')), ['71日目の朝', '<x i="0"/>日目の朝']);
  assert.strictEqual((await db.get("SELECT text FROM translations WHERE src = '%1日目の朝' AND lang = 'ru'")).text, 'Morning of day %1');
  assert.ok((await db.get("SELECT value FROM settings WHERE key = 'tl_numbers_v1_ru_G'"))?.value, 'шаблоны этой игры переведены числами — второй раз не переводим (у каждой игры — своя отметка)');

  // Файлом: все строки игры с переводом — как у MTool, и его же можно загрузить обратно
  const file = await svc.exportFile('G');
  assert.deepStrictEqual([file.lang, file.data['はい'], file.data['よかった。']], ['ru', 'Да', '[NEW] よかった。']);
  assert.ok(!('いいえX' in file.data));
  // «Перевести заново» ждёт в очереди — обычный запуск поверх него его не теряет, «всю игру» — поглощает строки
  const q = new TranslateService();
  q.running = new Promise(() => {});                 // очередь не разбирается — смотрим только, что в ней
  q.enqueue('G', 'ru', ['a']);
  q.enqueue('G', 'ru');
  assert.deepStrictEqual(q.queue, [{ id: 'G', lang: 'ru', redo: ['a'] }]);
  q.enqueue('G', 'ru', ['b']);
  assert.deepStrictEqual(q.queue[0].redo, ['a', 'b']);
  q.enqueue('G', 'ru', 'all');
  assert.strictEqual(q.queue[0].redo, 'all');
  q.enqueue('G', 'en');
  assert.deepStrictEqual(q.queue, [{ id: 'G', lang: 'en', redo: null }], 'другой язык — прежний «заново» не нужен');

  await db.run("UPDATE game_translation SET lang = '' WHERE id = 'G'");
  await assert.rejects(svc.redo('G'), /Перевод не включён/);
  await assert.rejects(svc.exportFile('G'), /Перевод не включён/);
});

test('перевод с любой игрой: тип параметра — из шапки плагина, файлы на любой глубине, строки из кода плагинов — только на экране', async (t) => {
  const { pluginParamTypes, pluginTexts, pluginLiterals, pluginDisplayTexts, makeGuard, overlayPlugins } = require('../src/utils/gametext.js');
  // Как UXPolish у 花の丘: «…SeName» — файл (@type file), «…Label» — строка; «戦闘の難しさ» — строка без «говорящего» имени
  const header = `/*:
 * @param msgAdvanceSeName
 * @type file
 * @dir audio/se
 * @default amina/other/クリック音７
 *
 * @param msgButtonSaveLabel
 * @type string
 * @default セーブ
 *
 * @param 難易度
 * @type string
 *
 * @param Rows
 * @type struct<Row>[]
 *
 * @command show
 * @arg picture
 * @type file
 */
/*~struct~Row:
 * @param icon
 * @type number
 * @param caption
 * @type string
 */
var x = 1;`;
  const types = pluginParamTypes(header);
  assert.deepStrictEqual([...types.not].sort(), ['icon', 'msgAdvanceSeName']);
  assert.deepStrictEqual([...types.text].sort(), ['caption', 'msgButtonSaveLabel', '難易度']);
  const rows = JSON.stringify([JSON.stringify({ icon: '12', caption: '回復' })]);
  const plugins = `var $plugins = [${JSON.stringify({ name: 'UX/Polish', status: true, parameters: {
    msgAdvanceSeName: 'amina/other/クリック音７', msgButtonSaveLabel: 'セーブ', '難易度': 'やさしい', Rows: rows,
    soundName: 'クリック音', scriptName: '$gameVariables.value(4)', helpText: '\\C[2]完了', otherPath: 'img/pictures/タイトル.png',
  } })}];`;
  const map = new Map([['UX/Polish', types]]);
  assert.deepStrictEqual(pluginTexts(plugins, map).sort(), ['\\C[2]完了', 'セーブ', '回復'].sort());
  // «Строка» только по шапке, имя ничего не говорит — может быть ключом: в файле не меняем, на экране — да
  assert.deepStrictEqual(pluginDisplayTexts(plugins, map), ['やさしい']);
  const g = makeGuard({ plugins, types: map });
  assert.ok(g('amina/other/クリック音７') && g('$gameVariables.value(4)') && g('やさしい'), 'файл, код и возможный ключ — в защиту');
  const out = overlayPlugins(plugins, (x) => ({ 'amina/other/クリック音７': 'Click Sound 7', 'セーブ': 'Save' }[x]), map);
  assert.match(out, /"msgAdvanceSeName":"amina\/other\/クリック音７"/, 'имя файла звука — как было: игра его загружает');
  assert.match(out, /"msgButtonSaveLabel":"Save"/);

  // Строки из кода плагина: подписи настроек — да; справка в комментариях, пути и код — нет
  const code = `/*: @help 「ヘルプの説明」 */
const LEVELS = [{ label: 'ゲーム標準' }, { label: "瞬間" }];
this._list.push({ name: "全体 音量", symbol: "masterVolume" }); // 'コメント'
ImageManager.loadPicture('タイトル/背景.png');
this.drawPageTitle('操作説明（1/3）操作');
const se = 'amina/other/クリック音７';
console.log('デバッグ：読み込み完了');
throw new Error('データが壊れています');
const msg = \`\${name}が仲間になった\`;`;
  assert.deepStrictEqual(pluginLiterals(code), ['ゲーム標準', '瞬間', '全体 音量', '操作説明（1/3）操作', 'amina/other/クリック音７'],
    'без справки, файлов с расширением, отладки и шаблонов; косая черта — не повод (имя файла игры отсекает сервис)');
  // Шаблоны: \`所持SP：\${sp()}\` → «所持SP：%1»; без японского или без подстановок — нет
  const tpl = "this.drawText(\`所持SP：\${sp()}\`); const a = \`\${day}日目／30日\`; const b = \`plain \${x}\`; const c = \`固定\`; console.log(\`読込\${n}件\`);";
  assert.deepStrictEqual(require('../src/utils/gametext.js').pluginTemplates(tpl), ['所持SP：%1', '%1日目／30日']);
  // Параметр без @type — строка (так в RPG Maker); многострочный (@type note) с «текстовым» именем — на экран
  const t2 = pluginParamTypes(`/*:\n * @param 確認文\n * @default 使う\n *\n * @param 补充说明JP\n * @type note\n *\n * @param Script\n * @type note\n */`);
  assert.ok(t2.text.has('確認文') && t2.note.has('补充说明JP'));
  const p2 = `var $plugins = [${JSON.stringify({ name: 'P2', status: true, parameters: { '確認文': '使う', '补充说明JP': '"効果不明の状態"', Script: '"攻撃する"' } })}];`;
  assert.deepStrictEqual(pluginDisplayTexts(p2, new Map([['P2', t2]])).sort(), ['使う', '効果不明の状態'].sort());

  // Сервис: строки только для экрана — защищённые и из кода плагинов; файлы и плагины в подпапках находятся
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { TranslateService } = require('../src/services/translate.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-any-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { data } = tlGame(root);
  const www = path.join(root, 'G', 'www');
  fs.mkdirSync(path.join(www, 'audio', 'se', 'amina', 'other'), { recursive: true });
  fs.writeFileSync(path.join(www, 'audio', 'se', 'amina', 'other', 'クリック音２.ogg'), '');
  fs.mkdirSync(path.join(www, 'js', 'plugins', 'Author'), { recursive: true });
  fs.writeFileSync(path.join(www, 'js', 'plugins', 'Author', 'Opt.js'), "/*:\n * @param seName\n * @type string\n */\nthis._list.push({ name: 'メッセージ速度' });");
  fs.writeFileSync(path.join(www, 'js', 'plugins.js'), `var $plugins = [{"name":"Author/Opt","status":true,"parameters":{"seName":"amina/other/クリック音２","Title":"冒険"}}];`);
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec(`CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
  await db.exec(`CREATE TABLE game_translation (id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, engine TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0,
    check_at INTEGER NOT NULL DEFAULT 0, check_result TEXT NOT NULL DEFAULT '')`);
  const svc = new TranslateService();
  svc.setDependencies({ dbService: { get: () => db }, gamesDir: root });
  const text = await svc.gameText('G');
  assert.ok(text.files.has('amina/other/クリック音２') && text.files.has('クリック音２'), 'имя файла — и с подпапками');
  assert.ok(!text.all.includes('amina/other/クリック音２'), 'строковый параметр, равный имени файла, — не переводится');
  assert.ok(text.display.includes('メッセージ速度'), 'строка из кода плагина в подпапке — для экрана');
  assert.ok(text.display.includes('アリス') && !text.strings.includes('アリス'), 'защищённое имя — только на экране');
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'en', 'done')");
  await db.run("INSERT INTO translations (src, lang, text) VALUES ('メッセージ速度', 'en', 'Text Speed…'), ('アリス', 'en', 'Alice'), ('はい', 'en', 'Yes')");
  svc.version++;
  const shown = (await svc.displayDict('G')).words;
  assert.deepStrictEqual({ 'メッセージ速度': shown['メッセージ速度'], 'アリス': shown['アリス'], 'はい': shown['はい'] }, { 'メッセージ速度': 'Text Speed...', 'アリス': 'Alice', 'はい': 'Yes' },
    'строки для экрана и короткие строки данных (плагины рисуют их сами), точки — обычные');
  // Стандартные слова и сообщения боя этой игры собираются из набора при чтении словаря — службы и записи в базу не нужны
  assert.deepStrictEqual([shown['戦う'], shown['%1の勝利！']], ['Fight', '%1 was victorious!']);
  // В файлах защищённое — как было: условие «name() == "アリス"» продолжает работать
  const map1 = JSON.parse(await svc.overlay('G', 'Map001', fs.readFileSync(path.join(data, 'Map001.json'))));
  assert.strictEqual(map1.events[1].pages[0].list[0].parameters[4], 'アリス');
  await db.run("UPDATE game_translation SET lang = '' WHERE id = 'G'");
  assert.strictEqual(await svc.displayDict('G'), null);
});

test('перевод не ломает игру: запасной файл по переведённому имени, итог проверки в игре, ошибки после включения перевода', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { TranslateService } = require('../src/services/translate.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-safe-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  tlGame(root);
  const se = path.join(root, 'G', 'www', 'audio', 'se', 'amina', 'other');
  fs.mkdirSync(se, { recursive: true });
  fs.writeFileSync(path.join(se, 'クリック音７.ogg'), 'ogg');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec(`CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
  await db.exec(`CREATE TABLE game_translation (id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, engine TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0,
    check_at INTEGER NOT NULL DEFAULT 0, check_result TEXT NOT NULL DEFAULT '')`);
  await db.exec(`CREATE TABLE game_errors (id INTEGER PRIMARY KEY AUTOINCREMENT, game TEXT, sig TEXT, device TEXT, kind TEXT, message TEXT, source TEXT,
    line INTEGER, stack TEXT, scene TEXT, count INTEGER, first_at INTEGER, last_at INTEGER)`);
  const svc = new TranslateService();
  svc.setDependencies({ dbService: { get: () => db }, gamesDir: root });
  await db.run("INSERT INTO game_translation (id, lang, state, at) VALUES ('G', 'en', 'done', 1000)");
  await db.run("INSERT INTO translations (src, lang, text) VALUES ('amina/other/クリック音７', 'en', 'amina/other/Click Sound 7'), ('クリック音７', 'en', 'Click Sound…')");
  svc.version++;

  // Игра попросила файл по переведённому имени — отдаём настоящий; чужое, выход из папки, без перевода — нет
  const real = path.join(se, 'クリック音７.ogg');
  assert.strictEqual(await svc.originalFile('G', 'G/www/audio/se/amina/other/Click Sound 7.ogg'), real);
  assert.strictEqual(await svc.originalFile('G', 'G/www/audio/se/amina/other/Click Sound....ogg'), real, 'перевели только имя, с обычными точками');
  assert.strictEqual(await svc.originalFile('G', 'G/www/audio/se/amina/other/Nothing.ogg'), null);
  assert.strictEqual(await svc.originalFile('G', 'G/www/audio/se/../../../../etc/passwd.ogg'), null);
  assert.strictEqual(await svc.originalFile('G', 'G/www/data/Click Sound 7.ogg'), null, 'не папка картинок и звуков');
  // Два файла перевелись одинаково — какой из них, не угадать: не подменяем
  fs.writeFileSync(path.join(se, 'クリック音２.ogg'), 'ogg2');
  svc.cache.clear();
  await db.run("INSERT INTO translations (src, lang, text) VALUES ('クリック音２', 'en', 'Click Sound…')");
  svc.version++;
  assert.strictEqual(await svc.originalFile('G', 'G/www/audio/se/amina/other/Click Sound....ogg'), null);
  assert.strictEqual(await svc.originalFile('G', 'G/www/audio/se/amina/other/Click Sound 7.ogg'), real, 'путь целиком — по-прежнему однозначен');
  // Плеер сцен галереи спрашивает переводы строк реплик: переведённое показывает, защищённое («アリス» есть и в коде игры) и
  // непереведённое — нет; у игры без перевода — пусто
  const line = '\\N[1]、こんにちは！\\!元気？';
  await db.run('INSERT INTO translations (src, lang, text) VALUES (?, ?, ?), (?, ?, ?)', [line, 'en', '\\N[1], hello!\\! How are you?', 'アリス', 'en', 'Alice']);
  svc.version++;
  assert.deepStrictEqual([...await svc.lookup('G', [line, 'アリス', 'нет такой'])], [[line, '\\N[1], hello!\\! How are you?']]);
  assert.deepStrictEqual([...await svc.lookup('Other', [line])], [], 'перевод этой игре не включён');

  // Ошибки игры после включения перевода — в состоянии; итог проверки в игре — тоже, и ошибки до проверки уже не тревожат
  await db.run(`INSERT INTO game_errors (game, sig, kind, message, source, count, first_at, last_at) VALUES ('G', 'a', 'load', 'Failed to load', 'audio/se/x.ogg', 1, 500, 500),
    ('G', 'b', 'load', 'Failed to load', 'audio/se/Click Sound 7.ogg', 2, 2000, 2000), ('G', 'c', 'error', 'old bug', '', 5, 100, 3000)`);
  let st = await svc.status('G');
  assert.deepStrictEqual(st.gameErrors.map((x) => x.source), ['audio/se/Click Sound 7.ogg'], 'только появившиеся после включения перевода: старая ошибка игры — не его');
  assert.strictEqual(st.check, null);
  st = await svc.saveCheck('G', { ok: false, steps: [{ name: 'title', ok: true }, { name: 'play', ok: false, extra: 'x' }], errors: [{ kind: 'load', message: 'Failed to load', source: 'audio/se/y.ogg', junk: 1 }] });
  assert.deepStrictEqual([st.check.ok, st.check.lang, st.check.steps, st.check.errors], [false, 'en', [{ name: 'title', ok: true }, { name: 'play', ok: false }], [{ kind: 'load', message: 'Failed to load', source: 'audio/se/y.ogg' }]]);
  assert.ok(st.check.at > 0);
  assert.deepStrictEqual(st.gameErrors, [], 'ошибки до проверки — уже в её итоге');
  // Перевод включили заново (другой язык, новый перевод) — прежний итог проверки к нему не относится
  await svc.setLang('G', 'ru');
  await svc.setLang('G', 'en');
  await svc.pause('G');
  assert.strictEqual((await svc.status('G')).check, null);
  await db.run("UPDATE game_translation SET lang = '' WHERE id = 'G'");
  assert.strictEqual(await svc.originalFile('G', 'G/www/audio/se/amina/other/Click Sound 7.ogg'), null, 'перевод выключен — подмены нет');
  await assert.rejects(svc.saveCheck('G', { ok: true }), /Перевод не включён/);
});

test('перевод на экране (rpg-fixes): что нарисовано в оригинале и словарь не знает — игра шлёт серверу (числа в %n, ≥2 знака, потолки), готовое долетает в запущенную игру', async () => {
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf('function setupTranslationDisplay()');
  let depth = 0; let end = src.indexOf('{', start);
  for (let i = end; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) { end = i + 1; break; } }
  const rig = ({ empty, ...cfg }, answers) => {
    const window = { __RPG: { tl: 'en', ...cfg } };
    const timers = [];
    const posts = [];
    class XMLHttpRequest { open() {} send() { this.status = 200; this.responseText = JSON.stringify(empty ? {} : { '装備': 'Equip' }); } }
    class Bitmap { drawText(t) { return t; } }
    class Window_Base { drawTextEx(t) { return t; } textSizeEx(t) { return t; } textWidth(t) { return t; } }
    const fetch = (url, opt) => {
      posts.push([url, JSON.parse(opt.body).lines, opt.keepalive]);
      const a = answers.shift();
      return a instanceof Error ? Promise.reject(a) : Promise.resolve({ ok: a !== 429, status: a === 429 ? 429 : 200, json: async () => a || {} });
    };
    const setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
    new Function('window', 'XMLHttpRequest', 'setInterval', 'setTimeout', 'Bitmap', 'Window_Base', 'fetch',
      `${src.slice(start, end)}; setupTranslationDisplay();`)(window, XMLHttpRequest, () => 0, setTimeout, Bitmap, Window_Base, fetch);
    timers.length = 0;     // таймеры самой подмены экрана (не сбора) — не в счёт
    const tick = async () => { const t = timers.shift(); t.fn(); await new Promise((r) => setImmediate(r)); return t.ms; };
    return { window, timers, posts, bitmap: new Bitmap(), win: new Window_Base(), tick };
  };
  // Адреса нет (перевод включён без подсказок) — ничего не собираем и не шлём
  const off = rig({}, []);
  off.bitmap.drawText('未訳の言葉');
  assert.deepStrictEqual([off.timers.length, off.posts.length], [0, 0]);
  // Сбор: в словаре есть (装備), без японских (ABC), один знак (光), «5日» (после числа один знак) — не берём; числа — в %n
  const answers = [{ words: { '所持金：%1': 'Gold: %1' }, wait: true }, { words: { '未訳の言葉': 'Untranslated words' }, wait: false }];
  const on = rig({ tlScreen: '/hints/k/G/screen' }, answers);
  for (const x of ['装備', 'ABC', '光', '5日', 12, 'a\nb', '日'.repeat(121)]) on.bitmap.drawText(x);
  assert.strictEqual(on.timers.length, 0, 'ничего не годится — таймера нет');
  on.bitmap.drawText('未訳の言葉');
  on.win.drawTextEx('所持金：120');
  on.win.drawTextEx('所持金：500');
  on.bitmap.drawText('残り３日');
  on.win.textWidth('測定だけの文字');
  assert.strictEqual(on.timers.length, 1, 'один таймер на пачку');
  assert.strictEqual(await on.tick(), 5000, 'первый раз — через 5 секунд');
  assert.deepStrictEqual(on.posts, [['/hints/k/G/screen', ['未訳の言葉', '所持金：%1', '残り%1日'], true]]);
  // Готовое слово — в словарь: «所持金：120» теперь переводится (шаблон), в ответе wait — опрос раз в 15 секунд
  assert.strictEqual(on.window.__RPG.translateText('所持金：77'), 'Gold: 77');
  assert.strictEqual(on.timers.length, 1);
  assert.strictEqual(await on.tick(), 15000);
  assert.deepStrictEqual(on.posts[1], ['/hints/k/G/screen', [], true]);
  assert.strictEqual(on.window.__RPG.translateText('未訳の言葉'), 'Untranslated words');
  assert.strictEqual(on.timers.length, 0, 'wait снят — опроса больше нет');
  // Повтор той же строки и новая: второй запрос не раньше чем через 20 секунд после первого
  on.bitmap.drawText('未訳の言葉');
  on.bitmap.drawText('新しい文字列');
  assert.ok((await on.tick()) >= 5000);
  assert.deepStrictEqual(on.posts[2][1], ['新しい文字列']);
  // Сбои (нет сервера) игре не мешают; пять сбоев подряд — больше не пробуем
  const bad = rig({ tlScreen: '/s' }, Array.from({ length: 6 }, () => new Error('нет связи')));
  bad.bitmap.drawText('失敗する文字列');
  for (let i = 0; i < 5; i++) await bad.tick();
  assert.strictEqual(bad.posts.length, 5);
  assert.strictEqual(bad.timers.length, 0, 'после пятого сбоя таймеров нет');
  assert.strictEqual(bad.bitmap.drawText('失敗する文字列'), '失敗する文字列', 'рисование не затронуто');
  // Лимит сервера (429) останавливает и отправку, и опрос
  const lim = rig({ tlScreen: '/s' }, [{ words: {}, wait: true }, 429]);
  lim.bitmap.drawText('制限される文字列');
  await lim.tick();
  assert.strictEqual(lim.timers.length, 1, 'ждёт — опрос запланирован');
  await lim.tick();
  assert.deepStrictEqual([lim.timers.length, lim.posts.length], [0, 2], 'после 429 опроса нет');
  lim.bitmap.drawText('もう一つの文字列');
  assert.strictEqual(lim.timers.length, 0, 'и новых отправок час нет');
  // По ходу игры, пока словарь пуст, строки не собираем: строки текста игры ещё не пришли
  const early = rig({ tlScreen: '/s', tlMode: 'play', empty: true }, []);
  early.bitmap.drawText('まだ早い文字列');
  assert.strictEqual(early.timers.length, 0);
  // Потолок: 300 разных строк за сеанс
  const cap = rig({ tlScreen: '/s' }, []);
  for (let i = 0; i < 320; i++) cap.bitmap.drawText(`文字列${'あいうえおかきくけこ'[i % 10]}${'さしすせそたちつてと'[Math.floor(i / 10) % 10]}${'なにぬねのはひふへほ'[Math.floor(i / 100)]}語`);
  const queued = cap.timers.length;
  await cap.tick();
  assert.deepStrictEqual([queued, cap.posts[0][1].length], [1, 40], 'в запросе не больше 40');
  let total = cap.posts[0][1].length;
  while (cap.timers.length) { await cap.tick(); total += cap.posts[cap.posts.length - 1][1].length; }
  assert.ok(total <= 300, `за сеанс не больше 300: ${total}`);
});

test('перевод на экране (rpg-fixes): точное совпадение, шаблоны с подстановками, слово в рамке; без зависаний и ложных срабатываний', () => {
  // Функцию берём прямо из rpg-fixes.js и запускаем с заглушками браузера и движка
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf('function setupTranslationDisplay()');
  let depth = 0; let end = src.indexOf('{', start);
  for (let i = end; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) { end = i + 1; break; } }
  const dict = {
    '装備': 'Equip', '服': 'Clothes', '武器': 'Weapon', 'constructor': undefined,
    '所持SP：%1': 'SP: %1', '%2を%1に変更': 'Change %2 to %1', '%2の%1': 'тесно', '先に「%1」を覚える必要がある。': 'Learn "%1" first.',
    '%1': 'X', '%1%2日': 'bad', '解放数：%1 / %2（%3%）': 'Unlocked: %1 / %2 (%3%)', 'Power Slash': 'Power Slash',
    '%1／30日目・%2': 'Day %1/30 · %2', '%1時%2分': '%1:%2', '%1年%2月': '%2/%1', '%1は%2に': '%1 goes to %2', '昼': 'Noon', 'ソウタと時間を過ごす': 'Spending Time with Sota', 'ソウタの家': "Sota's House", '攻撃力': 'Attack',
  };
  delete dict.constructor;
  const window = { __RPG: { tl: 'en' } };
  class XMLHttpRequest { open() {} send() { this.status = 200; this.responseText = JSON.stringify(dict); } }
  // Движок — заглушки: рисование и замер ширины возвращают то, что им передали
  class Bitmap { drawText(t) { return t; } measureTextWidth(t) { return t; } }
  class Window_Base { drawTextEx(t) { return t; } textSizeEx(t) { return t; } textWidth(t, extra) { return [t, extra, this.tag]; } }
  const fn = new Function('window', 'XMLHttpRequest', 'setInterval', 'setTimeout', 'Bitmap', 'Window_Base',
    `${src.slice(start, end)}; setupTranslationDisplay(); return window.__RPG.translateText;`);
  const tr = fn(window, XMLHttpRequest, () => 0, () => 0, Bitmap, Window_Base);
  // Замер ширины — по переводу (плагин ставит число за подписью по её ширине); прочее — как было
  const w = new Window_Base();
  w.tag = 'self';
  assert.deepStrictEqual(w.textWidth('装備', 'x'), ['Equip', 'x', 'self']);
  assert.deepStrictEqual(w.textWidth(5), [5, undefined, 'self']);
  assert.strictEqual(new Bitmap().measureTextWidth('装備'), 'Equip');
  assert.ok(Window_Base.prototype.textWidth.__rpgTl && Bitmap.prototype.measureTextWidth.__rpgTl);
  // Картинка с разметкой: при загрузке подписи стираются и пишутся переводом; без перевода — как была
  {
    const calls = [];
    let failDraw = false;
    class Bmp {
      constructor() { this.context = { getImageData: (...a) => ({ piece: a }), putImageData: (p, x, y) => calls.push(['restore', x, y]) }; }
      addLoadListener(f) { f(this); }
      clearRect(...a) { calls.push(['clear', ...a]); }
      drawText(t, x, y, w, h, al) { if (failDraw) throw new Error('шрифт'); calls.push(['draw', t, x, y, w, h, al, this.fontSize]); }
      measureTextWidth(t) { return t; }
      _setDirty() { calls.push(['dirty']); }
    }
    const ImageManager = { loadBitmap(folder, name) { return new Bmp(); } };
    const win = { __RPG: { tl: 'en' } };
    const data = { words: { '装備': 'Equip', '宝物庫': 'Treasure' }, images: [{ path: 'img/pictures/sub/labels', style: { color: '#fff' }, labels: [
      { text: '装備', x: 10, y: 20, w: 40, h: 20 }, { text: '宝物庫', x: 50, y: 60, w: 30, h: 18, maxW: 80, align: 'center' }, { text: '未訳', x: 0, y: 0, w: 5, h: 5 },
    ] }] };
    class XHR { open() {} send() { this.status = 200; this.responseText = JSON.stringify(data); } }
    const run = new Function('window', 'XMLHttpRequest', 'setInterval', 'setTimeout', 'ImageManager', 'Bitmap',
      `${src.slice(start, end)}; setupTranslationDisplay(); return ImageManager;`);
    const im = run(win, XHR, () => 0, () => 0, ImageManager, Bmp);
    im.loadBitmap('img/pictures/', 'sub/labels');
    assert.deepStrictEqual(calls, [
      ['clear', 7, 17, 46, 26], ['draw', 'Equip', 10, 20, 40, 20, 'left', 19],
      ['clear', 47, 57, 36, 24], ['draw', 'Treasure', 25, 60, 80, 18, 'center', 17],
    ]);
    calls.length = 0;
    im.loadBitmap('img/pictures/', 'other');
    assert.deepStrictEqual(calls, [], 'картинка без разметки — не трогаем');
    // Нарисовать не вышло — стёртый кусок возвращается как был; закодированное имя и «./» — тот же путь
    failDraw = true;
    im.loadBitmap('./img/pictures/', encodeURIComponent('sub/labels'));
    assert.deepStrictEqual(calls.filter((c) => c[0] === 'restore'), [['restore', 7, 17], ['restore', 47, 57]]);
    assert.ok(calls.some((c) => c[0] === 'dirty'));
  }
  assert.strictEqual(tr('装備'), 'Equip');
  assert.strictEqual(tr('所持SP：6'), 'SP: 6');
  assert.strictEqual(tr('先に「Power Slash」を覚える必要がある。'), 'Learn "Power Slash" first.');
  assert.strictEqual(tr('音量を50に変更'), 'Change 音量 to 50', 'порядок подстановок — как в переводе');
  assert.strictEqual(tr('剣の村'), '剣の村', 'один японский знак в постоянной части — шаблон подходил бы к чему угодно');
  assert.strictEqual(tr('解放数：3 / 10（30%）'), 'Unlocked: 3 / 10 (30%)', 'знак % в шаблоне — просто знак');
  assert.strictEqual(tr('― 武器 ―'), '― Weapon ―');
  assert.strictEqual(tr('【装備】'), '【Equip】');
  assert.strictEqual(tr('― 服 ―'), '― Clothes ―', 'один знак в рамке — целое слово');
  assert.strictEqual(tr('3／30日目・昼'), 'Day 3/30 · Noon', 'значение шаблона из одного знака — тоже слово');
  assert.strictEqual(tr('ソウタと時間を過ごす（ソウタの家）'), "Spending Time with Sota（Sota's House）", 'склейка из переводимых кусков');
  assert.strictEqual(tr('攻撃力：28'), 'Attack：28');
  assert.strictEqual(tr('7時00分'), '7:00', 'шаблон из однознаковых кусков — тоже, целиком от начала до конца');
  assert.strictEqual(tr('7時00分ごろ'), '7時00分ごろ', 'лишнее в конце — уже не этот шаблон');
  assert.strictEqual(tr('2026年10月'), '10/2026');
  assert.strictEqual(tr('昨年の十二月'), '昨年の十二月', 'однознаковые куски — подстановки только числа');
  assert.strictEqual(tr('俺は今日、学校に'), '俺は今日、学校に', '«%1は%2に» не цепляется к обычной реплике');
  assert.strictEqual(tr('ソウタと時間を過ごす（村の外）'), 'ソウタと時間を過ごす（村の外）', 'кусок без перевода — всё как было, без смеси языков');
  // Не трогаем: одиночный знак (MV рисует по букве), «服。» (знак препинания — не рамка), чужое, числа,
  // свойства объекта, шаблон «%1» без постоянной части и шаблон с подстановками вплотную
  for (const x of ['服', '服。', 'こんにちは', '123/456', 'constructor', 'toString', '8日']) assert.strictEqual(tr(x), x, x);
  // Длинная строка без совпадений — быстро (шаблоны отсекаются дешёвой проверкой)
  const t0 = Date.now();
  for (let i = 0; i < 2000; i++) tr(`所持SP：${i}${'あ'.repeat(250)}x`);
  assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} мс`);
});

test('перевод шаблонов числами; строки с кодами и переводами строк в переменных', () => {
  const { numberTemplate, numbersBack, eachShown } = require('../src/utils/gametext.js');
  const nt = numberTemplate('%1／30日目・%2');
  assert.deepStrictEqual([nt.text, nt.map], ['71／30日目・83', { 1: '71', 2: '83' }]);
  assert.strictEqual(numbersBack('Day 71/30 · 83', nt), 'Day %1/30 · %2');
  assert.strictEqual(numbersBack('Day 71/30', nt), null, 'число потерялось — прежним способом');
  assert.strictEqual(numbersBack('Day 71/30 · 83 (83)', nt), null, 'число повторилось — тоже');
  const nt2 = numberTemplate('解放数：%1 / %2（%3%） 71回');
  assert.ok(!Object.values(nt2.map).includes('71'), 'числа из самой строки не берём');
  assert.strictEqual(numbersBack(nt2.text.replace('解放数：', 'Unlocked: '), nt2), 'Unlocked: %1 / %2（%3%） 71回');
  const twice = numberTemplate('%1と%1');
  assert.strictEqual(numbersBack('71 and 71', twice), '%1 and %1');
  assert.strictEqual(numberTemplate('ただの文'), null);

  // «переменная = "\\FS[18]…\n…"» — код игры и перевод строки внутри; назад — экранированной JS-строкой
  const map = { events: [null, { pages: [{ list: [
    { code: 122, parameters: [32, 32, 0, 4, '"\\\\FS[18]いつか海を見たい。\\nとっても楽しみ！"'] },
    { code: 0, parameters: [] },
  ] }] }] };
  const seen = [];
  eachShown('Map001', map, (v, set) => { seen.push(v); set('\\FS[18]Someday I want to see the sea.\nI can hardly wait!'); });
  assert.deepStrictEqual(seen, ['\\FS[18]いつか海を見たい。\nとっても楽しみ！']);
  const lit = map.events[1].pages[0].list[0].parameters[4];
  assert.strictEqual(eval(lit), '\\FS[18]Someday I want to see the sea.\nI can hardly wait!');
  // Перевод с кавычками обоих видов и \u — назад валидной JS-строкой
  const m2 = { events: [null, { pages: [{ list: [{ code: 122, parameters: [1, 1, 0, 4, "'今日\\u3002'"] }] }] }] };
  eachShown('Map001', m2, (v, set) => { assert.strictEqual(v, '今日。'); set(`He said "it's" ok`); });
  assert.strictEqual(eval(m2.events[1].pages[0].list[0].parameters[4]), `He said "it's" ok`);
  // Редкие экранирования — не трогаем (строка остаётся кодом)
  for (const raw of ['"\\x41あ"', '"\\u{1F600}あ"', '"\\101あ"', '"あ\\\nい"']) {
    const m3 = { events: [null, { pages: [{ list: [{ code: 122, parameters: [1, 1, 0, 4, raw] }] }] }] };
    const got = [];
    eachShown('Map001', m3, (v) => got.push(v));
    assert.deepStrictEqual(got, [], raw);
  }
  // Сравнение с той же строкой в другом скрипте (в нём — экранированной) защищает её
  const { makeGuard } = require('../src/utils/gametext.js');
  const guard = makeGuard({ scripts: ['if ($gameVariables.value(5) === "\\\\C[2]赤\\n札") {}'] });
  assert.ok(guard('\\C[2]赤\n札'));
});

test('подписи на картинках: разметка по хэшу файла, тексты — в перевод, перерисовка в памяти при загрузке', async (t) => {
  const crypto = require('crypto');
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { TranslateService } = require('../src/services/translate.js');
  // Разметки из api/src/data/image-labels: у каждой — путь, хэш и подписи с местами. Своей разметки в поставке нет —
  // в тесте своя: экран меню, где подписи нарисованы прямо на картинке
  const dir = path.join(API, 'src', 'data', 'image-labels');
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith('.json')) : []) {
    const own = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    assert.ok(/^[0-9a-f]{40}$/.test(own.sha1) && own.file && own.labels.length, f);
    for (const l of own.labels) assert.ok(l.text && [l.x, l.y, l.w, l.h].every(Number.isFinite), `${f}: ${l.text}`);
  }
  const set = {
    file: 'img/pictures/メニュー/メニュー_見出し.png', sha1: '0'.repeat(40), size: 1000,
    style: { color: '#f4ecd8', outline: 'rgba(0, 0, 0, 0.8)', outlineWidth: 3, bold: true },
    labels: [{ text: '星降る宿', x: 48, y: 40, w: 96, h: 30 }, { text: '攻撃力レベル：', x: 172, y: 52, w: 120, h: 22 }, { text: '仲間との思い出', x: 48, y: 104, w: 168, h: 22 }],
  };
  // Игра с этой картинкой по тому же пути: совпал хэш — разметка есть; другой файл — нет
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-img-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  tlGame(root);
  const file = path.join(root, 'G', 'www', ...set.file.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'другая картинка');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec(`CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
  await db.exec(`CREATE TABLE game_translation (id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, engine TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0,
    check_at INTEGER NOT NULL DEFAULT 0, check_result TEXT NOT NULL DEFAULT '')`);
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'en', 'done')");
  const svc = new TranslateService();
  svc.setDependencies({ dbService: { get: () => db }, gamesDir: root });
  let text = await svc.gameText('G');
  assert.deepStrictEqual(text.images, [], 'хэш другой (автор обновил картинку) — разметка не применяется');
  // Разметка с хэшем нашего файла (подставляем сервису, файлов в исходниках не пишем); размер тоже должен совпасть
  const sha1 = crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
  const svc2 = new TranslateService();
  svc2.setDependencies({ dbService: { get: () => db }, gamesDir: root });
  svc2.labelSets = [{ ...set, sha1, size: 999 }];
  assert.deepStrictEqual((await svc2.gameText('G')).images, [], 'размер другой — хэш даже не считаем');
  svc2.cache.clear();
  svc2.labelSets = [{ ...set, sha1, size: fs.statSync(file).size }, { ...set, file: '../../outside.png', sha1 }];
  text = await svc2.gameText('G');
  assert.strictEqual(text.images.length, 1, 'разметка с путём за пределы игры — мимо');
  assert.strictEqual(text.images[0].path, set.file.replace(/\.png$/, ''));
  assert.ok(text.display.includes('攻撃力レベル：') && text.display.includes('仲間との思い出'), 'подписи — в перевод для экрана');
  await db.run("INSERT INTO translations (src, lang, text) VALUES ('攻撃力レベル：', 'en', 'Attack Level:')");
  svc2.version++;
  const dd = await svc2.displayDict('G');
  assert.strictEqual(dd.words['攻撃力レベル：'], 'Attack Level:');
  assert.strictEqual(dd.images[0].labels.length, set.labels.length);
});

test('сохранение до перевода: строки переменных и герои — переводом при загрузке; плагин с переносом по буквам — по словам', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { TranslateService } = require('../src/services/translate.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-saved-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  tlGame(root);
  // Описание — строка в переменной (скрипт в «変数の操作»); титул с ней же сравнивает код — защищён
  fs.writeFileSync(path.join(root, 'G', 'www', 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: '共通', list: [
    { code: 122, indent: 0, parameters: [30, 30, 0, 4, '"雨の中を走るとか考えられない！\\n寒いし…"'] },
    { code: 122, indent: 0, parameters: [24, 24, 0, 4, '"町で一番早い配達人"'] },
    { code: 111, indent: 0, parameters: [12, '$gameVariables.value(24) === "町で一番早い配達人"'] },
    { code: 0, indent: 0, parameters: [] },
  ] }]));
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec(`CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
  await db.exec(`CREATE TABLE game_translation (id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, engine TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0,
    check_at INTEGER NOT NULL DEFAULT 0, check_result TEXT NOT NULL DEFAULT '')`);
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'en', 'done')");
  for (const [src, text] of [['雨の中を走るとか考えられない！\n寒いし…', "Can't imagine it!\nCold…"], ['町で一番早い配達人', 'Fastest Courier'],
    ['剣士', 'Swordsman'], ['村の剣士。\nよろしく。', 'Village swordsman.\nHi.'], ['アリス', 'Alice']]) {
    await db.run("INSERT INTO translations (src, lang, text) VALUES (?, 'en', ?)", [src, text]);
  }
  const svc = new TranslateService();
  svc.setDependencies({ dbService: { get: () => db }, gamesDir: root });
  const dd = await svc.displayDict('G');
  // Тот же перевод, что в файлах (displayText: «…» → «...»); защищённое (титул, «アリス» из скрипта) — нет
  assert.deepStrictEqual(dd.saved, {
    vars: { '雨の中を走るとか考えられない！\n寒いし…': "Can't imagine it!\nCold..." },
    actors: { '剣士': 'Swordsman', '村の剣士。\nよろしく。': 'Village swordsman.\nHi.' },
  });
  const ce = JSON.parse(await svc.overlay('G', 'CommonEvents', fs.readFileSync(path.join(root, 'G', 'www', 'data', 'CommonEvents.json'), 'utf8')));
  assert.strictEqual(eval(ce[1].list[0].parameters[4]), dd.saved.vars['雨の中を走るとか考えられない！\n寒いし…'], 'события теперь пишут то же самое');
  const actorsTl = JSON.parse(await svc.overlay('G', 'Actors', fs.readFileSync(path.join(root, 'G', 'www', 'data', 'Actors.json'), 'utf8')));
  assert.deepStrictEqual([actorsTl[1].nickname, actorsTl[1].profile], [dd.saved.actors['剣士'], dd.saved.actors['村の剣士。\nよろしく。']], 'и база героев — тоже');

  // rpg-fixes: загрузка сохранения подменяет только точные совпадения; файл сохранения — как был
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const fnBody = (name) => {
    const start = src.indexOf(`function ${name}()`);
    let depth = 0; let end = src.indexOf('{', start);
    for (let i = end; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) { end = i + 1; break; } }
    return src.slice(start, end);
  };
  {
    class XHR { open() {} send() { this.status = 200; this.responseText = JSON.stringify(dd); } }
    const vars = { _data: [] };
    const actors = { _data: [] };
    const saveFile = { vars: [0, 'x', '雨の中を走るとか考えられない！\n寒いし…', '町で一番早い配達人', 7, undefined, null], actors: [null, { _name: 'アリス', _nickname: '剣士', _profile: '村の剣士。\nよろしく。' }] };
    const DataManager = { extractSaveContents(c) { vars._data = c.vars.slice(); actors._data = c.actors.map((a) => (a ? { ...a } : a)); return 'ok'; } };
    const run = new Function('window', 'XMLHttpRequest', 'setInterval', 'setTimeout', 'DataManager', '$gameVariables', '$gameActors',
      `${fnBody('setupTranslationDisplay')}; setupTranslationDisplay(); return DataManager;`);
    const dm = run({ __RPG: { tl: 'en' } }, XHR, () => 0, () => 0, DataManager, vars, actors);
    assert.strictEqual(dm.extractSaveContents(saveFile), 'ok');
    assert.deepStrictEqual(vars._data, [0, 'x', "Can't imagine it!\nCold...", '町で一番早い配達人', 7, undefined, null]);
    assert.deepStrictEqual(actors._data[1], { _name: 'アリス', _nickname: 'Swordsman', _profile: 'Village swordsman.\nHi.' });
    assert.strictEqual(saveFile.vars[2], '雨の中を走るとか考えられない！\n寒いし…');
    // Словарь прежнего вида (без saved) — загрузку сохранения не трогаем
    const plain = { extractSaveContents() { return 'plain'; } };
    class OldXHR { open() {} send() { this.status = 200; this.responseText = JSON.stringify({ words: { '装備': 'Equip' }, images: [] }); } }
    run({ __RPG: { tl: 'en' } }, OldXHR, () => 0, () => 0, plain, vars, actors);
    assert.ok(!plain.extractSaveContents.__rpgTl);
  }

  // Окно плагина режет строку на буквы и переносит по ним — с переводом буквы слова идут одним куском
  {
    class Window_Base { initialize() {} }
    function Win() { this.initialize(); }
    Win.prototype = Object.create(Window_Base.prototype);
    Win.prototype.constructor = Win;
    Win.prototype.initialize = function() { Window_Base.prototype.initialize.call(this); };
    Win.prototype.tokenizeLine = function(line) { return line.match(/[\x1b\\][A-Z]+\[\d+\]|[\s\S]/g) || []; };
    Win.prototype.wrapLineToWidth = function(line, max) {
      const out = [];
      let cur = '';
      for (const tk of this.tokenizeLine(line)) {
        const w = (cur + tk).replace(/\x1b[A-Z]+\[\d+\]/g, '').length;
        if (w <= max || cur === '') cur += tk; else { out.push(cur); cur = tk; }
      }
      if (cur) out.push(cur);
      return out;
    };
    function Other() { this.initialize(); }
    Other.prototype = Object.create(Window_Base.prototype);
    Other.prototype.tokenizeLine = (line) => [...line];
    const run = new Function('window', 'setInterval', 'setTimeout', 'Window_Base', `${fnBody('setupTranslationWrap')}; setupTranslationWrap();`);
    run({ __RPG: { tl: 'en' } }, () => 0, () => 0, Window_Base);
    const w = new Win();
    assert.deepStrictEqual(w.wrapLineToWidth('I want to be with you all the time.', 18), ['I want to be with ', 'you all the time.']);
    assert.deepStrictEqual(w.tokenizeLine('\x1bFS[18]Hi there…'), ['\x1bFS[18]', 'Hi ', 'there…']);
    assert.deepStrictEqual(w.tokenizeLine('a\\C[2]bc d'), ['a', '\\C[2]', 'bc ', 'd'], 'код игры — отдельно, и с «\\», и с ESC');
    assert.deepStrictEqual(w.tokenizeLine('x'.repeat(25)), ['x'.repeat(20), 'x'.repeat(5)], 'слово длиннее 20 букв режется, а не вылезает за рамку');
    assert.deepStrictEqual(w.wrapLineToWidth('いつか海を見たい。', 4), ['いつか海', 'を見たい', '。'], 'японское — по буквам, как было');
    new Other();
    assert.deepStrictEqual(Other.prototype.tokenizeLine('ab c'), ['a', 'b', ' ', 'c'], 'без своего переноса (wrapLineToWidth) окно не трогаем');
  }
});

test('перевод: lng.txt без файла — «en» при data_en, а с включённым переводом — «jp» (data/, куда сервер подставляет перевод); выбор игрока — как был', () => {
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const fnBody = (name) => {
    const start = src.indexOf(`function ${name}()`);
    let depth = 0; let end = src.indexOf('{', start);
    for (let i = end; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) { end = i + 1; break; } }
    return src.slice(start, end);
  };
  // Игра с data_en/: HEAD data_en/System.json — 200, lng.txt на сервере нет (404)
  const nodeFs = (rpg, saved = new Map()) => {
    class XHR {
      open(method, url) { this.url = url; this.method = method; }
      overrideMimeType() {}
      send() { this.status = this.url === 'data_en/System.json' ? 200 : 404; this.responseText = ''; }
    }
    const store = { get: (k) => (saved.has(k) ? saved.get(k) : null), set: (k, v) => saved.set(k, v), remove: (k) => saved.delete(k), list: () => [] };
    const window = { __RPG: rpg };
    new Function('window', 'location', 'XMLHttpRequest', 'mockPath', 'gameStorage', 'toLibrary', 'require',
      `${fnBody('setupBrowserStubs')}; setupBrowserStubs();`)(window, { href: 'http://g/G/index.html', pathname: '/G/index.html' }, XHR, '/G/index.html', store, () => {}, undefined);
    return window.require('fs');
  };
  assert.strictEqual(nodeFs({}).readFileSync('lng.txt', 'utf-8'), 'en', 'без перевода — английский игры, как раньше');
  assert.strictEqual(nodeFs(undefined).readFileSync('lng.txt', 'utf-8'), 'en', 'и без настроек сервера');
  assert.strictEqual(nodeFs({ tl: 'ru' }).readFileSync('lng.txt', 'utf-8'), 'jp', 'перевод включён — данные из data/, перевод виден');
  assert.strictEqual(nodeFs({ tl: 'en' }).readFileSync('lng.txt', 'utf-8'), 'jp', 'и английский перевод — тоже из data/');
  // Язык, выбранный в меню игры (игра пишет lng.txt), остаётся выбором игрока
  const saved = new Map([['FILE path:lng.txt', 'en']]);
  assert.strictEqual(nodeFs({ tl: 'ru' }, saved).readFileSync('lng.txt', 'utf-8'), 'en');
  // Чужой файл без значения по умолчанию — «нет файла», как в Node
  assert.throws(() => nodeFs({ tl: 'ru' }).readFileSync('other.txt'), { code: 'ENOENT' });
});

test('картинки игры: расшифровка, размер и прозрачность из заголовка; сверка распознанного со строками игры', () => {
  const P = require('../src/utils/picturetext.js');
  const png = pngOf(40, 20);
  // Зашифрованная картинка RPG Maker: заголовок «RPGMV» и 16 байт, сложенных с ключом, — ключ не нужен
  const enc = Buffer.concat([Buffer.from('5250474D56000000000301000000000000', 'hex').subarray(0, 16), Buffer.alloc(16, 0xaa), png.subarray(16)]);
  assert.ok(P.decrypt(enc, 'a.rpgmvp').equals(png));
  assert.ok(P.decrypt(enc, 'a.png_').equals(png));
  assert.strictEqual(P.decrypt(png, 'a.png'), png);
  assert.strictEqual(P.decrypt(Buffer.alloc(10), 'a.png_'), null);
  assert.deepStrictEqual(P.pngInfo(enc.subarray(0, 64), 'x.rpgmvp'), { w: 40, h: 20, alpha: true });
  assert.deepStrictEqual(P.pngInfo(pngOf(816, 624, [10, 20, 30, 255]), 'x.png'), { w: 816, h: 624, alpha: false });
  assert.strictEqual(P.pngInfo(Buffer.from('not a png at all, really not'), 'x.png'), null);

  const lex = P.lexiconOf(['攻撃力：28', 'きっぷ', 'ドルティア領', 'ドルカス領', 'それは、違う', 'ポーション']);
  // Маленькая кана, китайское начертание, двоеточие — строка игры, и «проверь» снимается
  assert.deepStrictEqual(P.snap({ text: 'きつぷ', paddle: 'きつぷ', unsure: true }, lex), { text: 'きっぷ', paddle: 'きつぷ', unsure: false, known: true });
  assert.strictEqual(P.snap({ text: '攻擊力:', paddle: '攻擊力:' }, lex).text, '攻撃力:');
  // На знак от строки игры — она, но без снятия «проверь»; два похожих варианта — ничего
  assert.deepStrictEqual(P.snap({ text: 'リドルテイア領', paddle: 'リドルテイア領', unsure: true }, lex), { text: 'ドルティア領', paddle: 'リドルテイア領', unsure: true, known: true });
  assert.strictEqual(P.snap({ text: 'バルテス領', paddle: 'バルテス領' }, lex).known, false);
  // manga-ocr «дочитал» к пятну рисунка частое слово из реплик — без согласия Paddle строкой игры не считается
  assert.strictEqual(P.snap({ text: 'それは', paddle: '足', manga: 'それは、', unsure: true }, lex).known, false);
  assert.ok(P.agreement('オルダン領', 'アルダン領') >= 0.75 && P.agreement('足', 'それは') === 0);
  const { plausibleDate } = require('../src/services/pictures.js');
  assert.deepStrictEqual(['1987年10月12日', '1日87年10月12日', '2028年10月72日', '20127年4月10日', '男性', '3日'].map(plausibleDate), [true, false, false, false, true, true]);
});

test('перевести картинки: очередь, кэш по хэшу, сверка, разметка в перевод; правки с экрана «Картинки»; обновлённый файл не трогаем', async (t) => {
  const http = require('http');
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { TranslateService } = require('../src/services/translate.js');
  const { PictureService } = require('../src/services/pictures.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-pics-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  tlGame(root);
  // В игре есть «攻撃力» — по нему сверка поправит китайское начертание с картинки
  const sysFile = path.join(root, 'G', 'www', 'data', 'System.json');
  const sys = JSON.parse(fs.readFileSync(sysFile, 'utf8'));
  sys.terms.params = ['最大HP', '最大MP', '攻撃力'];
  fs.writeFileSync(sysFile, JSON.stringify(sys));
  const pics = path.join(root, 'G', 'www', 'img', 'pictures');
  fs.mkdirSync(path.join(pics, 'ui'), { recursive: true });
  fs.writeFileSync(path.join(pics, 'ui', 'status.png'), pngOf(120, 40));
  const enc = pngOf(60, 30);
  fs.writeFileSync(path.join(pics, 'button.rpgmvp'), Buffer.concat([Buffer.alloc(16, 1), Buffer.alloc(16, 0xaa), enc.subarray(16)]));
  fs.writeFileSync(path.join(pics, 'scene.png'), pngOf(816, 624, [5, 5, 5, 255]));
  // Испорченная (служба: 422), со сбоем службы (500) и с ручной разметкой — в службу не идёт вовсе
  fs.writeFileSync(path.join(pics, 'broken.png'), pngOf(70, 20));
  fs.writeFileSync(path.join(pics, 'flaky.png'), pngOf(71, 20));
  const marked = pngOf(72, 20);
  fs.writeFileSync(path.join(pics, 'marked.png'), marked);

  // Служба распознавания понарошку: по размеру картинки — что на ней «написано»
  const seen = [];
  let ocrVersion = 4;
  const PATCH = pngOf(10, 20).toString('base64');
  const label = (text, extra = {}) => ({ text, paddle: text, manga: text, score: 0.98, agree: 1, unsure: false, vertical: false, box: [2, 2, 30, 12],
    x: 4, y: 3, w: 28, h: 10, maxW: 60, align: 'left', size: 12, color: '#ffffff', outline: null, outlineWidth: 0, bold: true, patchBox: [1, 1, 10, 10], patch: PATCH, ...extra });
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/health') return res.end(JSON.stringify({ ok: true, version: ocrVersion }));
      if (req.url === '/boxes') return res.end(JSON.stringify({ version: ocrVersion, labels: [label('手書き', { manual: true })] }));
      const w = body.readUInt32BE(16);
      seen.push(w);
      if (w === 70) { res.statusCode = 422; return res.end(JSON.stringify({ error: 'bad-image' })); }
      if (w === 71) { res.statusCode = 500; return res.end(JSON.stringify({ error: 'MemoryError' })); }
      const labels = w === 120 ? [label('ポーション'), label('攻擊力:', { paddle: '攻擊力:', unsure: true }), label('1日87年10月12日')]
        : w === 60 ? [label('剣士')] : [];
      res.end(JSON.stringify({ version: ocrVersion, w, h: body.readUInt32BE(20), bilingual: false, labels }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());

  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec(`CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
  await db.exec(`CREATE TABLE game_translation (id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, engine TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0,
    check_at INTEGER NOT NULL DEFAULT 0, check_result TEXT NOT NULL DEFAULT '')`);
  // Таблицы картинок — те же, что в db/database.js
  const schema = fs.readFileSync(path.join(API, 'src', 'db', 'database.js'), 'utf8');
  for (const m of schema.matchAll(/CREATE TABLE IF NOT EXISTS (?:picture_text|picture_patches|game_pictures|picture_jobs)[\s\S]*?\)(?=`|')/g)) await db.exec(m[0]);
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'en', 'done')");
  await db.exec('CREATE TABLE games (id TEXT PRIMARY KEY)');
  await db.run("INSERT INTO games (id) VALUES ('G')");
  for (const [src, text] of [['ポーション', 'Potion'], ['攻撃力:', 'Attack:'], ['剣士', 'Swordsman']]) await db.run("INSERT INTO translations (src, lang, text) VALUES (?, 'en', ?)", [src, text]);

  const tr = new TranslateService();
  tr.setDependencies({ dbService: { get: () => db }, gamesDir: root });
  const enqueued = [];
  tr.enqueue = (id, lang) => enqueued.push([id, lang]);
  // Свой клиент вместо глобального fetch: соседние тесты подменяют его на заглушки
  const httpFetch = (url, opts = {}) => new Promise((resolve, reject) => {
    const req = http.request(url, { method: opts.method || 'GET', headers: opts.headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString();
        resolve({ ok: res.statusCode < 400, status: res.statusCode, json: async () => JSON.parse(body) });
      });
    });
    req.on('error', reject);
    req.end(opts.body);
  });
  const svc = new PictureService();
  svc.fetch = httpFetch;
  svc.url = `http://127.0.0.1:${server.address().port}`;
  svc.setDependencies({ dbService: { get: () => db }, translate: tr });
  svc.markupSets = [{ sha1: require('crypto').createHash('sha1').update(marked).digest('hex') }];
  tr.pictures = svc;

  const before = await svc.status('G');
  assert.deepStrictEqual([before.configured, before.available, before.estimate.ui.count, before.estimate.scene.count], [true, true, 5, 1]);
  svc.start('G', 'ui');
  await svc.running;
  assert.deepStrictEqual(seen.sort((a, b) => a - b), [60, 70, 71, 120], 'картинка сцены — только по желанию; зашифрованная — расшифрована; с ручной разметкой — нет');
  assert.deepStrictEqual(enqueued, [['G', 'en']], 'новые подписи — в перевод');
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.done, st.total, st.found, st.on, st.review, st.pictures], ['done', 5, 5, 4, 3, 1, 2]);
  // Испорченная и с ручной разметкой — разобраны (без подписей); со сбоем службы — ещё нет
  assert.strictEqual(st.estimate.ui.todo, 1);

  // Сверка: «攻擊力:» — строка игры «攻撃力», дата «1日87年» — «проверь» и выключена
  const review = await svc.review('G');
  const status = review.find((p) => p.key === 'img/pictures/ui/status');
  assert.deepStrictEqual(status.labels.map((l) => [l.text, l.on, l.unsure, l.translation]), [
    ['ポーション', true, false, 'Potion'], ['攻撃力:', true, false, 'Attack:'], ['1日87年10月12日', false, true, ''],
  ]);
  // Для игры — включённые подписи со стилем и заплаткой рядом со страницей; тексты — в перевод для экрана
  const text = await tr.gameText('G');
  assert.ok(text.pictureTexts.includes('ポーション') && !text.pictureTexts.includes('1日87年10月12日'));
  const dd = await tr.displayDict('G');
  const im = dd.images.find((x) => x.path === 'img/pictures/ui/status');
  assert.strictEqual(im.labels.length, 2);
  assert.match(im.labels[0].patch, /^mimikin-tl\/patch\/[0-9a-f]{40}\.png$/);
  assert.deepStrictEqual([im.labels[0].outline, im.labels[0].bold, im.labels[0].size], [null, true, 12], '«обводки нет» доходит до игры');
  assert.strictEqual(dd.words['剣士'], 'Swordsman');
  const hash = im.labels[0].patch.match(/([0-9a-f]{40})/)[1];
  assert.ok((await svc.patch(hash)).equals(Buffer.from(PATCH, 'base64')));
  assert.strictEqual(await svc.patch('../x'), null);
  // Картинка для экрана «Картинки» — расшифрованная; чужой ключ — нет
  assert.ok((await svc.image('G', 'img/pictures/button')).equals(enc));
  assert.strictEqual(await svc.image('G', '../../etc/passwd'), null);

  // Правки: включить сомнительную, поправить текст; обведённая рукой; убрать
  const date = status.labels[2];
  await svc.setLabel('G', status.sha1, date.id, { text: '1987年10月12日', on: true });
  const added = await svc.addBox('G', 'img/pictures/ui/status', [10, 10, 40, 16]);
  assert.deepStrictEqual([added.text, added.source, added.on, added.checked], ['手書き', 'manual', true, true]);
  assert.strictEqual(await svc.setLabel('G', 'f'.repeat(40), 1, { on: false }), null, 'чужая картинка — нет');
  let labels = (await svc.review('G')).find((p) => p.key === 'img/pictures/ui/status').labels;
  assert.deepStrictEqual(labels.map((l) => [l.text, l.on, l.checked]), [
    ['ポーション', true, false], ['攻撃力:', true, false], ['1987年10月12日', true, true], ['手書き', true, true],
  ]);
  assert.ok(await svc.removeLabel('G', status.sha1, added.id));
  assert.ok(await svc.removeLabel('G', status.sha1, labels[0].id));
  labels = (await svc.review('G')).find((p) => p.key === 'img/pictures/ui/status').labels;
  assert.deepStrictEqual(labels.map((l) => [l.text, l.on]), [['ポーション', false], ['攻撃力:', true], ['1987年10月12日', true]], 'найденная — выключена, обведённая — убрана');

  // Повторный запуск: та же картинка той же версией — служба не спрашивается; не вышедшая из-за сбоя — снова
  seen.length = 0;
  svc.start('G', 'ui');
  await svc.running;
  assert.deepStrictEqual(seen, [71]);
  // Ручную разметку добавили, когда картинку уже разобрало распознавание, — найденное (не правленное) убирается
  const buttonSha = (await db.get("SELECT sha1 FROM game_pictures WHERE key = 'img/pictures/button'")).sha1;
  svc.markupSets.push({ sha1: buttonSha });
  await db.run('UPDATE picture_text SET version = 3 WHERE sha1 = ?', [buttonSha]);
  svc.start('G', 'ui');
  await svc.running;
  assert.strictEqual((await db.get('SELECT labels FROM picture_text WHERE sha1 = ?', [buttonSha])).labels, '[]');
  svc.markupSets.pop();
  // Служба стала лучше (новая версия) — разобранная игра пересчитывается сама; картинка с правками — нет
  seen.length = 0;
  ocrVersion = 9;
  const better = new PictureService();
  better.fetch = httpFetch;
  better.url = svc.url;
  better.markupSets = [];
  better.setDependencies({ dbService: { get: () => db }, translate: tr });
  await better.upgrade();
  await better.running;
  assert.ok(seen.includes(60) && !seen.includes(121), `пересчитаны: ${seen}`);
  // Второй раз пересчитывать нечего: картинка с правками и картинки чужого охвата пересчёт по кругу не гоняют
  seen.length = 0;
  await better.upgrade();
  assert.ok(!better.running && !seen.length, `второй пересчёт: ${seen}`);
  ocrVersion = 4;
  // Службу обновили без перезапуска сервера — пересчёт запускается сам, один раз
  const bump = new PictureService();
  let ver = 5;
  let ups = 0;
  bump.url = 'http://ocr.invalid';
  bump.fetch = async () => ({ ok: true, json: async () => ({ ok: true, version: ver }) });
  bump.upgrade = async () => { ups++; };
  await bump.available({ fresh: true });
  ver = 6;
  await bump.available({ fresh: true });
  await bump.available({ fresh: true });
  assert.strictEqual(ups, 1);
  // Служба поднялась, когда recover её уже не дождался, — тоже пересчёт
  const late = new PictureService();
  late.url = 'http://ocr.invalid';
  late.fetch = bump.fetch;
  late.upgrade = async () => { ups++; };
  late.recovered = true;
  await late.available({ fresh: true });
  assert.strictEqual(ups, 2);
  // «Продолжить» сразу после паузы, пока дочитывается текущая картинка, — встаёт в очередь следом
  const queued = new PictureService();
  queued.current = { id: 'G', stop: true };
  queued.running = Promise.resolve();
  queued.start('G', 'ui');
  assert.deepStrictEqual(queued.queue, [{ id: 'G', scope: 'ui' }]);
  // Запущенное рукой — раньше фонового пересчёта; идущий пересчёт уступает и встаёт первым из фоновых
  const order = new PictureService();
  order.running = Promise.resolve();
  order.start('A', 'ui', { auto: true });
  order.start('B', 'all', { auto: true });
  order.start('C', 'ui');
  assert.deepStrictEqual(order.queue.map((q) => q.id), ['C', 'A', 'B']);
  order.current = { id: 'X', scope: 'ui', auto: true, stop: false };
  order.start('D', 'all');
  assert.ok(order.current.yield);
  assert.deepStrictEqual(order.queue.map((q) => [q.id, !!q.auto]), [['C', false], ['D', false], ['X', true], ['A', true], ['B', true]]);
  order.start('X', 'ui');
  assert.deepStrictEqual(order.queue.map((q) => q.id), ['C', 'D', 'X', 'A', 'B'], 'уступившую игру запустили рукой — она среди запущенных рукой');
  assert.ok(!order.queue[2].auto);
  // Файл картинки поменялся (обновление игры) — его разметку игре не отдаём, пока не разберут снова
  fs.writeFileSync(path.join(pics, 'ui', 'status.png'), pngOf(121, 40));
  tr.cache.clear();
  assert.ok(!(await tr.displayDict('G')).images.some((x) => x.path === 'img/pictures/ui/status'));

  // Служба не отвечает — разбор не начинается, ошибка понятна
  const down = new PictureService();
  down.fetch = httpFetch;
  down.url = 'http://127.0.0.1:9';
  down.setDependencies({ dbService: { get: () => db }, translate: tr });
  assert.strictEqual(await down.available(), null);
  // После перезапуска сервера разбор продолжается, но службу сначала ждут (она грузит модели дольше сервера)
  await db.run("UPDATE picture_jobs SET state = 'running' WHERE game_id = 'G'");
  const t0 = Date.now();
  await down.recover({ waitMs: 60, stepMs: 20 });
  // Таймеры libuv считают от усечённого до мс времени и срабатывают на ~1 мс раньше: запас на это
  assert.ok(Date.now() - t0 >= 50);
  await down.running;
  assert.strictEqual((await down.status('G')).error, 'ocr-down');
  // Службы нет совсем — не ждём, задача остаётся на паузе
  const none = new PictureService();
  none.url = '';
  none.setDependencies({ dbService: { get: () => db }, translate: tr });
  await db.run("UPDATE picture_jobs SET state = 'running' WHERE game_id = 'G'");
  await none.recover({ waitMs: 5000, stepMs: 1000 });
  assert.deepStrictEqual([none.running, (await db.get("SELECT state FROM picture_jobs WHERE game_id = 'G'")).state], [null, 'paused']);
  // Служба отвечает сбоем на каждую картинку — после пяти подряд разбор останавливается с ошибкой
  const flaky = new PictureService();
  flaky.fetch = async (u) => (u.endsWith('/health') ? { ok: true, status: 200, json: async () => ({ ok: true, version: 9 }) } : { ok: false, status: 500, json: async () => ({}) });
  flaky.url = 'http://ocr';
  flaky.setDependencies({ dbService: { get: () => db }, translate: tr });
  for (let i = 0; i < 6; i++) fs.writeFileSync(path.join(pics, `extra${i}.png`), pngOf(80 + i, 20));
  flaky.start('G', 'ui');
  await flaky.running;
  const fst = await flaky.status('G');
  assert.deepStrictEqual([fst.state, fst.error], ['error', 'ocr-down']);
});

test('картинки: новая версия разбора пересчитывает и подписи, которые только включали и выключали (выбор переносится по рамке и тексту); правленные рукой — нет; надпись на рисунке выключена и в игру не идёт; пересчёт в фоне не разбирает текст игры каждые 20 картинок', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { PictureService } = require('../src/services/pictures.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-pics6-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'www', 'data'), { recursive: true });
  fs.mkdirSync(path.join(root, 'www', 'img', 'pictures'), { recursive: true });
  const file = path.join(root, 'www', 'img', 'pictures', 'menu.png');
  const png = pngOf(90, 40);
  fs.writeFileSync(file, png);
  const st = fs.statSync(file);
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  const schema = fs.readFileSync(path.join(API, 'src', 'db', 'database.js'), 'utf8');
  for (const m of schema.matchAll(/CREATE TABLE IF NOT EXISTS (?:picture_text|picture_patches|game_pictures|picture_jobs)[\s\S]*?\)(?=`|')/g)) await db.exec(m[0]);
  const hash = require('crypto').createHash('sha1').update(png).digest('hex');
  const old = [
    { id: 1, text: 'ラベル', box: [2, 2, 30, 12], on: false, checked: true, source: 'auto' },
    { id: 2, text: 'こうげき', box: [2, 20, 30, 12], on: true, checked: true, unsure: true, source: 'auto' },
    { id: 3, text: 'まほう', box: [50, 2, 30, 12], on: false, checked: true, source: 'auto' },
  ];
  await db.run('INSERT INTO picture_text (sha1, version, w, h, labels, at) VALUES (?, 5, 90, 40, ?, 1)', [hash, JSON.stringify(old)]);
  const e = { key: 'img/pictures/menu', rel: 'img/pictures/menu.png', file, size: st.size, mtime: Math.floor(st.mtimeMs), w: 90, h: 40, kind: 'ui' };
  await db.run("INSERT INTO game_pictures (game_id, key, rel, sha1, size, mtime, kind) VALUES ('G', ?, ?, ?, ?, ?, 'ui')", [e.key, e.rel, hash, e.size, e.mtime]);
  const PATCH = pngOf(10, 20).toString('base64');
  const label = (text, box, extra = {}) => ({ text, paddle: text, manga: '', score: 0.99, agree: 1, unsure: false, vertical: false, box, x: box[0], y: box[1], w: box[2],
    h: box[3], maxW: 60, align: 'left', size: 12, color: '#ffffff', outline: null, outlineWidth: 0, bold: false, patchBox: box, patch: PATCH, ...extra });
  let asked = 0;
  const svc = new PictureService();
  svc.url = 'http://ocr';
  svc.fetch = async () => {
    asked++;
    return { ok: true, status: 200, json: async () => ({ version: 6, w: 90, h: 40, bilingual: false, labels: [
      label('ラベル', [3, 2, 30, 12]), label('こうげき', [2, 21, 30, 12], { unsure: true }), label('まほ', [50, 2, 30, 12]),
      label('任務完了', [0, 0, 90, 40], { kind: 'art', patch: '' }), label('so can we meet up?', [40, 20, 48, 18], { latin: true, lines: 2 }),
    ] }) };
  };
  const tl = { dataDir: async () => path.join(root, 'www', 'data'), langOf: async () => '', enqueue() {}, forget() {}, version: 0 };
  svc.setDependencies({ dbService: { get: () => db }, translate: tl });
  svc.version = 6;
  // Только включали и выключали — это не правка: картинка разбирается новой версией
  assert.strictEqual((await svc.knownOf('G')).get(e.key).kept, false);
  assert.strictEqual(await svc.processOne('G', e, { lexicon: require('../src/utils/picturetext.js').lexiconOf([]), markup: new Set() }), 5);
  assert.strictEqual(asked, 1);
  const row = await db.get('SELECT version, labels FROM picture_text WHERE sha1 = ?', [hash]);
  const got = JSON.parse(row.labels);
  assert.strictEqual(row.version, 6);
  assert.deepStrictEqual(got.map((l) => [l.text, l.on, l.checked]), [
    ['ラベル', false, true],           // та же рамка и текст — выключена, как решил человек
    ['こうげき', true, true],          // сомнительную включили рукой — включена
    ['まほ', false, true],             // текст прочитан иначе, а место выключали — выключена
    ['任務完了', false, false],        // надпись на рисунке — выключена
    ['so can we meet up?', true, false],
  ]);
  assert.deepStrictEqual([got[3].kind, got[3].patch, got[4].latin, got[4].lines], ['art', '', true, 2]);
  // В игру — без надписи на рисунке, даже если её включили; абзац латиницей — с числом строк
  got[3].on = true;
  got[0].on = true;
  await db.run('UPDATE picture_text SET labels = ? WHERE sha1 = ?', [JSON.stringify(got), hash]);
  const forGame = await svc.forGame('G');
  assert.deepStrictEqual(forGame[0].labels.map((l) => l.text), ['ラベル', 'こうげき', 'so can we meet up?']);
  assert.strictEqual(forGame[0].labels[2].lines, 2);
  // Текст поправили рукой — следующая версия картинку не трогает
  got[1].edited = true;
  await db.run('UPDATE picture_text SET labels = ?, version = 5 WHERE sha1 = ?', [JSON.stringify(got), hash]);
  assert.strictEqual((await svc.knownOf('G')).get(e.key).kept, true);
  assert.strictEqual(await svc.processOne('G', e, { lexicon: require('../src/utils/picturetext.js').lexiconOf([]), markup: new Set() }), 0);
  assert.strictEqual(asked, 1, 'служба не спрошена');
  // Пересчёт в фоне (auto): текст игры — один раз в конце, а не каждые 20 картинок; запущенный рукой — как раньше
  const changed = (auto) => {
    const run = new PictureService();
    let n = 0;
    run.url = 'http://ocr';
    run.markupSets = [];
    run.available = async () => ({ version: 6 });
    run.list = async () => Array.from({ length: 45 }, (_, i) => ({ key: `k${i}`, kind: 'ui', order: 0 }));
    run.knownOf = async () => new Map();
    run.lexicon = async () => null;
    run.saveJob = async () => {};
    run.processOne = async () => 1;
    run.changed = () => { n++; };
    run.translate = { langOf: async () => '' };
    run.current = { id: 'G', scope: 'ui', auto, done: 0, total: 0, stop: false };
    return run.run('G', 'ui').then(() => n);
  };
  assert.strictEqual(await changed(true), 1);
  assert.strictEqual(await changed(false), 3);
  // Новый разбор склеил строки в абзац, рамка выросла и не совпадает наполовину: выключенное рукой место остаётся выключенным.
  // Надпись на рисунке не включается прежним «включена»; новая подпись в другом месте — по умолчанию
  const { carryChoices } = require('../src/services/pictures.js');
  const before = [
    { text: 'so we', box: [40, 20, 20, 8], on: false, checked: true, source: 'auto' },
    { text: '任務完了', box: [0, 0, 90, 40], on: true, checked: true, source: 'auto' },
    { text: 'ラベル', box: [2, 2, 30, 12], on: true, checked: true, source: 'auto' },
  ];
  const after = carryChoices([
    { text: 'so can we meet up?', box: [40, 20, 48, 18], on: true, checked: false },
    { text: '任務完了', box: [0, 0, 90, 40], on: false, checked: false, kind: 'art' },
    { text: 'ラベノレ', box: [2, 2, 30, 12], on: true, checked: false },
    { text: 'まほう', box: [50, 2, 30, 12], on: true, checked: false },
  ], before);
  assert.deepStrictEqual(after.map((l) => [l.on, l.checked]), [[false, true], [false, false], [true, false], [true, false]]);
});

test('текст на картинках: вместе с переводом — в очередь только картинки интерфейса; службы нет — молча; выключили перевод — пауза, но не у готового', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { PictureService } = require('../src/services/pictures.js');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  const schema = fs.readFileSync(path.join(API, 'src', 'db', 'database.js'), 'utf8');
  for (const m of schema.matchAll(/CREATE TABLE IF NOT EXISTS (?:picture_text|game_pictures|picture_jobs)[\s\S]*?\)(?=`|')/g)) await db.exec(m[0]);
  const svc = new PictureService();
  svc.url = 'http://ocr.invalid';
  svc.setDependencies({ dbService: { get: () => db }, translate: {} });
  svc.kick = () => {}; // сам разбор здесь не нужен — только очередь
  const log = t.mock.method(console, 'log', () => {});
  // Службы нет: перевод не падает, в очереди пусто
  svc.fetch = async () => { throw new Error('down'); };
  assert.strictEqual(await svc.startWithTranslation('G'), false);
  assert.deepStrictEqual(svc.queue, []);
  assert.ok(log.mock.calls.some((c) => /служба распознавания не отвечает/.test(String(c.arguments[0]))));
  // Служба есть: игра в очереди, область — только интерфейс; второй вызов дублей не плодит
  svc.health = { at: 0, value: null }; // ответ «не отвечает» помнится на время HEALTH_MS
  svc.fetch = async () => ({ ok: true, json: async () => ({ ok: true, version: 4 }) });
  assert.strictEqual(await svc.startWithTranslation('G'), true);
  await svc.startWithTranslation('G');
  assert.deepStrictEqual(svc.queue.map((q) => [q.id, q.scope]), [['G', 'ui']]);
  // Выключили перевод: ждущая игра — на паузу и из очереди
  await svc.stopIfRunning('G');
  assert.deepStrictEqual(svc.queue, []);
  assert.strictEqual((await db.get("SELECT state FROM picture_jobs WHERE game_id = 'G'")).state, 'paused');
  // Готовую игру не трогаем: по строке 'done' работает пересчёт при новой версии службы
  await db.run("INSERT INTO picture_jobs (game_id, state, scope) VALUES ('H', 'done', 'ui')");
  await svc.stopIfRunning('H');
  assert.strictEqual((await db.get("SELECT state FROM picture_jobs WHERE game_id = 'H'")).state, 'done');
});

test('текст на картинках: окно игры — без обхода папки (подписи по своим файлам), список картинок помнится по ревизии папки', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { PictureService } = require('../src/services/pictures.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pics-light-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'G', 'data'), { recursive: true });
  fs.writeFileSync(path.join(root, 'G', 'data', 'System.json'), '{}');
  const pics = path.join(root, 'G', 'img', 'pictures');
  fs.mkdirSync(pics, { recursive: true });
  fs.writeFileSync(path.join(pics, 'a.png'), pngOf(60, 30));
  fs.writeFileSync(path.join(pics, 'b.png'), pngOf(61, 30));
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  const schema = fs.readFileSync(path.join(API, 'src', 'db', 'database.js'), 'utf8');
  for (const m of schema.matchAll(/CREATE TABLE IF NOT EXISTS (?:picture_text|game_pictures|picture_jobs)[\s\S]*?\)(?=`|')/g)) await db.exec(m[0]);
  // a.png уже разобрана: две подписи, одна ждёт проверки
  const st = fs.statSync(path.join(pics, 'a.png'));
  await db.run("INSERT INTO picture_text (sha1, version, labels) VALUES ('s1', 4, ?)", [JSON.stringify([{ id: 1, text: 'ア', on: true }, { id: 2, text: 'イ', on: false, unsure: true }])]);
  await db.run("INSERT INTO game_pictures (game_id, key, rel, sha1, size, mtime, kind) VALUES ('G', 'img/pictures/a', 'img/pictures/a.png', 's1', ?, ?, 'ui')", [st.size, Math.floor(st.mtimeMs)]);
  await db.run("INSERT INTO picture_jobs (game_id, state, scope) VALUES ('G', 'done', 'ui')");
  const svc = new PictureService();
  svc.url = 'http://ocr.invalid';
  svc.fetch = async () => ({ ok: true, json: async () => ({ ok: true, version: 4 }) });
  svc.setDependencies({ dbService: { get: () => db }, translate: { dataDir: async () => path.join(root, 'G', 'data') } });
  // Тяжёлая работа обхода — открытие каждого файла (первые байты); имена папок для ревизии читаются дёшево
  const walks = t.mock.method(fs.promises, 'open');
  const light = await svc.status('G', { light: true });
  assert.deepStrictEqual([light.state, light.found, light.review, light.pictures, light.estimate, light.estimateLater], ['done', 2, 1, 1, null, true]);
  assert.strictEqual(walks.mock.callCount(), 0, 'окно игры файлы не открывает');
  // Полный ответ («Текст на картинках» открыт) — обход один раз; дальше — из памяти, пока ревизия та же
  const full = await svc.status('G');
  assert.deepStrictEqual([full.estimate.ui.count, full.estimate.ui.todo, full.estimateLater], [2, 1, undefined]);
  const once = walks.mock.callCount();
  assert.ok(once > 0);
  await svc.status('G');
  const known = await svc.status('G', { light: true });
  assert.deepStrictEqual([walks.mock.callCount(), known.estimate.ui.count, known.estimateLater], [once, 2, undefined], 'список этой ревизии уже есть — и быстрый ответ с ним');
  // Новая картинка — другая ревизия папки: список заново
  fs.writeFileSync(path.join(pics, 'c.png'), pngOf(62, 30));
  fs.utimesSync(pics, new Date(), new Date(Date.now() + 60e3));
  assert.strictEqual((await svc.status('G', { light: true })).estimateLater, true);
  assert.strictEqual((await svc.status('G')).estimate.ui.count, 3);
  assert.ok(walks.mock.callCount() > once);
  // Разобранную картинку заменили (обновление игры) — её подписи не считаются, и обхода для этого не нужно
  const after = walks.mock.callCount();
  fs.writeFileSync(path.join(pics, 'a.png'), pngOf(90, 30));
  const changed = await svc.status('G', { light: true });
  assert.deepStrictEqual([changed.found, changed.review, walks.mock.callCount()], [0, 0, after]);
  // Новая картинка во вложенной папке (img/pictures/ev/) время самой img/pictures не меняет — ревизия должна это увидеть,
  // иначе «осталось разобрать» занижено до шести часов
  const ev = path.join(pics, 'ev');
  fs.mkdirSync(ev);
  fs.writeFileSync(path.join(ev, 'd.png'), pngOf(63, 30));
  const n = (await svc.status('G')).estimate.ui.count;
  assert.strictEqual((await svc.status('G', { light: true })).estimateLater, undefined, 'список этой ревизии уже есть');
  const picsTime = fs.statSync(pics).mtimeMs;
  fs.writeFileSync(path.join(ev, 'e.png'), pngOf(64, 30));
  fs.utimesSync(ev, new Date(), new Date(Date.now() + 120e3));
  assert.strictEqual(fs.statSync(pics).mtimeMs, picsTime, 'время верхней папки не менялось');
  assert.strictEqual((await svc.status('G', { light: true })).estimateLater, true, 'вложенная папка изменилась — список устарел');
  assert.strictEqual((await svc.status('G')).estimate.ui.count, n + 1);
});

test('подписи, найденные на картинках: свой стиль, заплатка по маске, холст — сразу при загрузке, картинка по адресу', async () => {
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf('function setupTranslationDisplay()');
  let depth = 0; let end = src.indexOf('{', start);
  for (let i = end; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) { end = i + 1; break; } }
  const order = [];
  // Заплатка 2×1: сверху новые пиксели (1,2,3,4) и (5,6,7,8), снизу маска — менять только первый
  const patchData = new Uint8ClampedArray([1, 2, 3, 4, 5, 6, 7, 8, 255, 255, 255, 255, 0, 0, 0, 0]);
  class Image { set src(v) { this._src = v; setTimeout(() => { this.width = 2; this.height = 2; this.onload(); }, 0); } }
  const document = { createElement: () => ({ getContext: () => ({ drawImage() {}, getImageData: () => ({ data: patchData }) }) }) };
  let put = null;
  const drawn = [];
  class Bmp {
    constructor() {
      this._ctx = { getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(9) }), putImageData: (d, x, y) => { put = [Array.from(d.data), x, y]; },
        save: () => drawn.push('save'), restore: () => drawn.push('restore'), translate: (x, y) => drawn.push(['translate', x, y]), rotate: (a) => drawn.push(['rotate', a]) };
    }
    get context() { order.push('context'); return this._ctx; }
    addLoadListener(f) { f(this); order.push('listener-done'); }
    clearRect() { drawn.push('clear'); }
    measureTextWidth(t) { return t.length * this.fontSize; }
    drawText(t, x, y, w, h, al) { drawn.push([t, x, y, w, h, al, this.fontSize, this.textColor, this.outlineColor, this.outlineWidth, this.fontBold]); }
  }
  const ImageManager = { loadNormalBitmap() { return new Bmp(); } };
  const data = { words: { 'ラベル': 'Label', 'トイレ': 'Toilet' }, images: [{ path: 'img/pictures/sign', labels: [
    { text: 'トイレ', x: 10, y: 20, w: 20, h: 80, align: 'center', size: 12, color: '#ffffff', outline: null, outlineWidth: 0, bold: false, vertical: true },
  ] }, { path: 'img/pictures/Sub/ラベル', labels: [
    { text: 'ラベル', x: 4, y: 6, w: 20, h: 10, maxW: 40, align: 'left', size: 10, color: '#123456', outline: null, outlineWidth: 0, bold: true,
      patch: 'mimikin-tl/patch/aa.png', patchBox: [0, 0, 2, 1] },
  ] }] };
  class XHR { open() {} send() { this.status = 200; this.responseText = JSON.stringify(data); } }
  const run = new Function('window', 'XMLHttpRequest', 'setInterval', 'setTimeout', 'ImageManager', 'Bitmap', 'Image', 'document',
    `${src.slice(start, end)}; setupTranslationDisplay(); return ImageManager;`);
  const im = run({ __RPG: { tl: 'en' } }, XHR, () => 0, setTimeout, ImageManager, Bmp, Image, document);
  await new Promise((r) => setTimeout(r, 10));        // заплатки грузятся вместе со словарём
  im.loadNormalBitmap('img/pictures/sub/%E3%83%A9%E3%83%99%E3%83%AB.png', 0);
  // Холст — до конца слушателя загрузки (спрайт возьмёт текстуру уже с него); заплатка готова — рисуем сразу
  assert.deepStrictEqual(order, ['context', 'context', 'listener-done']);
  assert.deepStrictEqual(put, [[1, 2, 3, 4, 9, 9, 9, 9], 0, 0], 'заменён только пиксель под маской');
  assert.ok(!drawn.includes('clear'), 'с заплаткой прямоугольник не стирается');
  // Перевод длиннее места — шрифт меньше (до половины, не меньше 8 px); «обводки нет» — прозрачная и нулевая
  assert.deepStrictEqual(drawn, [['Label', 4, 6, 40, 10, 'left', 8, '#123456', 'rgba(0, 0, 0, 0)', 0, true]]);
  // Вертикальная надпись: перевод повёрнут и идёт вдоль столбца (место — его высота), по центру
  drawn.length = 0;
  im.loadNormalBitmap('img/pictures/sign.png', 0);
  assert.deepStrictEqual(drawn, ['clear', 'save', ['translate', 20, 60], ['rotate', Math.PI / 2], ['Toilet', -40, -10, 80, 20, 'center', 12, '#ffffff', 'rgba(0, 0, 0, 0)', 0, false], 'restore']);
});

test('подписи на картинках: мельче до половины, две строки в высоту надписи, сжатие не сильнее 80%, потом короткая форма, иначе оригинал; заливка без контраста — белая с обводкой; жирный в строке шрифта', async () => {
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf('function setupTranslationDisplay()');
  let depth = 0; let end = src.indexOf('{', start);
  for (let i = end; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) { end = i + 1; break; } }
  // Заплатка 2×1: оба пикселя заменяются тёмно-серым (60) — фон под надписью после стирания
  const patchData = new Uint8ClampedArray([60, 60, 60, 255, 60, 60, 60, 255, 255, 255, 255, 255, 255, 255, 255, 255]);
  class Image { set src(v) { this._src = v; setTimeout(() => { this.width = 2; this.height = 2; this.onload(); }, 0); } }
  const document = { createElement: () => ({ getContext: () => ({ drawImage() {}, getImageData: () => ({ data: patchData }) }) }) };
  let puts = 0;
  const drawn = [];
  class Bmp {
    constructor() { this._ctx = { getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(9) }), putImageData: () => { puts++; } }; }
    get context() { return this._ctx; }
    addLoadListener(f) { f(this); }
    clearRect() { drawn.push('clear'); }
    measureTextWidth(t) { return t.length * this.fontSize * 0.5; }
    drawText(t, x, y, w, h) { drawn.push([t, y, h, this.fontSize, this.textColor, this.outlineColor, this.outlineWidth, this._makeFontNameText()]); }
  }
  const ImageManager = { loadNormalBitmap() { return new Bmp(); } };
  const lab = (text, extra) => ({ text, x: 10, y: 20, w: 40, h: 30, maxW: 100, align: 'left', size: 28, color: '#ffffff', outline: null, outlineWidth: 0, bold: false,
    patch: 'mimikin-tl/patch/aa.png', patchBox: [0, 0, 2, 1], ...extra });
  const data = {
    words: { 'こうげき': 'Атака', 'しんが': 'Истинное Я — Атман —', 'ながい': 'Очень длинное название без места', 'みじかい': 'Предметы инвентаря', 'くろ': 'Тёмный', 'ふたつ': 'Can we meet up right now please' },
    short: { 'Предметы инвентаря': 'Предметы' },
    images: [
      { path: 'img/pictures/a', labels: [lab('こうげき', { bold: true })] },
      { path: 'img/pictures/b', labels: [lab('しんが', { maxW: 163 })] },
      { path: 'img/pictures/c', labels: [lab('ながい', { maxW: 60 })] },
      { path: 'img/pictures/d', labels: [lab('みじかい', { maxW: 90 })] },
      { path: 'img/pictures/e', labels: [lab('くろ', { color: '#505050' })] },
      { path: 'img/pictures/f', labels: [lab('ふたつ', { h: 60, size: 26, maxW: 220, lines: 2 })] },
    ],
  };
  class XHR { open() {} send() { this.status = 200; this.responseText = JSON.stringify(data); } }
  const rpg = { tl: 'ru' };
  const im = new Function('window', 'XMLHttpRequest', 'setInterval', 'setTimeout', 'ImageManager', 'Bitmap', 'Image', 'document',
    `${src.slice(start, end)}; setupTranslationDisplay(); return ImageManager;`)({ __RPG: rpg }, XHR, () => 0, setTimeout, ImageManager, Bmp, Image, document);
  await new Promise((r) => setTimeout(r, 10));
  const show = (name) => { drawn.length = 0; puts = 0; im.loadNormalBitmap(`img/pictures/${name}.png`, 0); return drawn.slice(); };
  // Влезает — как есть; жирный — в строке шрифта холста (MV её без «bold» собирает); фон тёмный, белая заливка — без замены
  assert.deepStrictEqual(show('a'), [['Атака', 20, 30, 28, '#ffffff', 'rgba(0, 0, 0, 0)', 0, 'bold 28px RpgTlFont, GameFont']]);
  // 33 знака в 60 px: и вдвое мельче, и сжатое до 80% не влезает, короткой формы нет
  assert.deepStrictEqual(show('c'), [], 'ничего не влезло — оригинал как был');
  assert.strictEqual(puts, 0, 'и не стёрт');
  const b = show('b');
  assert.strictEqual(b.length, 1);
  assert.ok(b[0][3] >= 14 && b[0][3] < 28, `шрифт меньше, не меньше половины: ${b[0][3]}`);
  // Полное не влезает и сжатым — короткая форма названия
  assert.deepStrictEqual(show('d').map((x) => [x[0], x[3]]), [['Предметы', 22]]);
  // Заливка почти как фон после стирания (#505050 на 60,60,60) — белая с тёмной обводкой
  assert.deepStrictEqual(show('e').map((x) => [x[4], x[5], x[6]]), [['#ffffff', 'rgba(0, 0, 0, 0.85)', 4]]);
  // Абзац в две строки высотой 60 — перевод тоже в две строки, по середине места
  const f = show('f');
  assert.deepStrictEqual(f.map((x) => x[0]), ['Can we meet up', 'right now please']);
  assert.ok(f[1][1] > f[0][1] && f[0][3] >= 13, JSON.stringify(f));
  // Чистая подборка: та же функция для экрана «Картинки» и тестов
  const fit = rpg.fitLabel;
  const m = (t, s) => t.length * s * 0.5;
  assert.deepStrictEqual(fit(m, 'Атака', { width: 163, height: 30, size0: 28 }), { lines: ['Атака'], size: 28 });
  assert.deepStrictEqual(fit(m, 'abcdefghijk', { width: 40, height: 30, size0: 10 }), { lines: ['abcdefghijk'], size: 8 }, 'сжатие до 80% — можно');
  assert.strictEqual(fit(m, 'abcdefghijklmn', { width: 40, height: 30, size0: 10 }), null, 'сильнее 80% — нет');
  assert.deepStrictEqual(fit(m, 'Да', { width: 40, height: 6, size0: 6 }), { lines: ['Да'], size: 6 }, 'мелкая надпись — не крупнее оригинала');
});

test('перевод: защита — части тегов заметок и параметры плагинов, в том числе с экранированием', () => {
  const { makeGuard } = require('../src/utils/gametext.js');
  const guard = makeGuard({
    scripts: ['<Drop: 薬草 3>\n<Steal:毒消し,2>', "if (v === '\\\\C[2]鍵') {}"],
    plugins: 'var $plugins = [{"name":"Shop","parameters":{"Items":"[\\"{\\\\\\"name\\\\\\":\\\\\\"黄金の剣\\\\\\"}\\"]","Msg":"\\\\C[2]完了"}}];',
    pluginFiles: ["const NAME = 'ゴブリン'; const t = \"\\\\C[3]注意\";"],
  });
  for (const s of ['薬草', '毒消し', 'ゴブリン', '\\C[3]注意']) assert.ok(guard(s), s);
  // Имя товара и сообщение в параметрах — видимый текст: переводится тем же словарём, что и предмет
  for (const s of ['黄金の剣', '\\C[2]完了', '冒険の始まり']) assert.ok(!guard(s), s);
});

test('перевод: одна игра разбирается один раз на все запросы; не вышедшие строки не шлются снова; выключили — перевод встаёт', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { TranslateService } = require('../src/services/translate.js');
  const secrets = require('../src/utils/secrets.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-once-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  tlGame(root);
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  await db.exec(`CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
  await db.exec(`CREATE TABLE game_translation (id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, engine TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0,
    check_at INTEGER NOT NULL DEFAULT 0, check_result TEXT NOT NULL DEFAULT '')`);
  secrets.setSavedSecret('deepl', 'k:fx');
  t.after(() => secrets.setSavedSecret('deepl', ''));
  const svc = new TranslateService();
  svc.setDependencies({ dbService: { get: () => db }, gamesDir: root });
  t.mock.method(console, 'log', () => {});
  const read = t.mock.method(svc, 'readGameText');
  await Promise.all(Array.from({ length: 20 }, () => svc.gameText('G')));
  assert.strictEqual(read.mock.callCount(), 1, 'двадцать запросов разом — один разбор');

  // Служба портит все строки с кодами — их отмечаем и второй раз не шлём
  const sent = [];
  svc.engines = { deepl: async (texts) => { sent.push(...texts); return texts.map((s) => (s.includes('<x') ? 'broken' : `[EN] ${s}`)); } };
  await svc.setLang('G', 'en');
  await svc.running;
  const firstFailed = (await svc.status('G')).failed;
  assert.ok(firstFailed > 0);
  sent.length = 0;
  svc.enqueue('G', 'en');
  await svc.running;
  assert.deepStrictEqual(sent, [], 'второй раз нечего слать: переведённое — в словаре, испорченное — отмечено');
  assert.strictEqual(await svc.overlay('G', 'Map001', fs.readFileSync(path.join(root, 'G', 'www', 'data', 'Map001.json'))) !== null, true);

  // Перевод на другой язык идёт, а его выключили — следующую пачку уже не шлём
  let release;
  const gate = new Promise((r) => { release = r; });
  let calls = 0;
  let firstCall;
  const asked = new Promise((r) => { firstCall = r; });
  svc.engines = { deepl: async (texts) => { calls++; firstCall(); await gate; return texts.map((s) => `[RU] ${s}`); } };
  const { BATCH } = require('../src/services/translate.js');
  const prev = BATCH.deepl.lines;
  BATCH.deepl.lines = 2;
  t.after(() => { BATCH.deepl.lines = prev; });
  await svc.setLang('G', 'ru');
  // Ждём сам первый вызов, а не опрашиваем полсекунды: на медленном раннере чтение карт дольше, и
  // выключение приходило бы раньше первого вызова (тогда calls = 0)
  await asked;
  await svc.setLang('G', '');
  release();
  await svc.running;
  assert.ok(calls >= 1 && calls <= svc.parallel, `после выключения служба больше не спрашивается: ушли только запросы, отправленные разом (${calls})`);

  // Лимит, отмеченный у службы, снимается новым ключом; после перезапуска «идёт» не висит
  await db.run("INSERT INTO settings (key, value) VALUES ('tl_exhausted_deepl', '2026-10')");
  await svc.clearExhausted('deepl');
  assert.strictEqual(await db.get("SELECT value FROM settings WHERE key = 'tl_exhausted_deepl'"), undefined);
  await db.run("UPDATE game_translation SET lang = 'ru', state = 'running' WHERE id = 'G'");
  const fresh = new TranslateService();
  fresh.setDependencies({ dbService: { get: () => db }, gamesDir: root });
  fresh.engines = { deepl: async (texts) => texts.map((s) => `[RU] ${s}`) };
  await fresh.recover();
  await fresh.running;
  assert.strictEqual((await fresh.status('G')).state, 'done', 'прерванный перезапуском — доделан');
});

test('перевод: лимит месяца отличаем от сбоя — по ответу службы', async (t) => {
  const { TranslateService, QuotaError } = require('../src/services/translate.js');
  const svc = new TranslateService();
  const reply = (status, body) => t.mock.method(globalThis, 'fetch', async () => ({ ok: status < 300, status, json: async () => body }));
  const kind = async (engine) => svc.engines[engine](['x'], 'en', 'k|r').then(() => 'ok', (e) => (e instanceof QuotaError ? 'quota' : 'error'));
  reply(403, { error: { code: 403001, message: 'quota' } });
  assert.strictEqual(await kind('microsoft'), 'quota');
  reply(429, { error: { code: 429001 } });
  assert.strictEqual(await kind('microsoft'), 'error', '«слишком часто» — повтор, а не лимит месяца');
  reply(403, { error: { code: 401000 } });
  assert.strictEqual(await kind('microsoft'), 'error');
  reply(403, { error: { status: 'RESOURCE_EXHAUSTED', errors: [{ reason: 'rateLimitExceeded' }] } });
  assert.strictEqual(await kind('google'), 'quota');
  reply(403, { error: { status: 'PERMISSION_DENIED', errors: [{ reason: 'accessNotConfigured' }] } });
  assert.strictEqual(await kind('google'), 'error', 'API выключен — не лимит');
  reply(456, {});
  assert.strictEqual(await kind('deepl'), 'quota');
});

test('галерея: сценарий сцены — картинки, реплики с именем, звук и паузы по порядку; другие ветки и повторы цикла не пишутся', async (t) => {
  const { runList, analyze, speech } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const snd = (code, name, volume = 90, pitch = 100) => c(code, [{ name, volume, pitch, pan: 0 }]);
  const files = { bgm: { theme: 'audio/bgm/Theme.ogg' }, se: { door: 'audio/se/Door.ogg', hey: 'audio/se/voice_hey.ogg' } };
  const audioOf = (kind, name) => { const rel = files[kind]?.[name.toLowerCase()]; return rel ? { rel, voice: /voice_/.test(rel) } : null; };
  const names = ['cg/body', 'cg/over', 'cg/yes'];
  const ctx = { names, has: (n) => names.includes(n), audio: audioOf };
  const list = [
    snd(241, 'Theme', 80), show(1, 'cg/body'),
    c(101, ['', 0, 0, 2, 'Anna']), c(401, ['\\C[2]Hello,']), c(401, ['second line.']),
    snd(250, 'Door'), snd(250, 'Hey', 70, 120), snd(250, 'Нет такого'),
    c(230, [60]),
    c(122, [5, 5, 0, 0, 7]),
    show(2, 'cg/over'), c(101, ['', 0, 0, 2]), c(401, ['\\n<Bob>Hi \\V[5]!']),
    c(242, [2]),
    // Выбор: идём по первой ветке с картинками; вторая — вариант, в сценарий не попадает
    c(102, [['Yes', 'No'], 1, 0, 2, 0]),
    c(402, [0, 'Yes']), show(3, 'cg/yes', 1), c(101, ['', 0, 0, 2], 1), c(401, ['You said yes'], 1), c(0, [], 1),
    c(402, [1, 'No'], 0), c(101, ['', 0, 0, 2], 1), c(401, ['You said no'], 1), c(0, [], 1),
    c(404, []),
    // Цикл идёт три раза, а реплика в сценарии одна
    c(122, [9, 9, 0, 0, 0]), c(112),
    c(122, [9, 9, 1, 0, 1], 1), c(101, ['', 0, 0, 2], 1), c(401, ['tick'], 1), c(111, [1, 9, 0, 3, 0], 1), c(113, [], 2), c(412, [], 1), c(413),
    c(0)];
  const r = runList(list, [], ctx);
  const short = (x) => (x.k === 'pics' ? `pics:${x.pics.map((p) => p.name).join('+')}` : x.k === 'say' ? `say:${x.n || ''}|${x.l.join('/')}` : x.k === 'snd' ? `snd:${x.kind}:${x.f}:${x.vol}:${x.pitch}`
    : x.k === 'choice' ? `choice:${x.o.join(',')}:${x.i}` : x.k === 'stop' ? `stop:${x.kind}:${x.fade}` : `${x.k}:${x.n}`);
  assert.deepStrictEqual(r.scenario.map(short), [
    'snd:bgm:audio/bgm/Theme.ogg:80:100', 'pics:cg/body', 'say:Anna|\\C[2]Hello,/second line.',
    'snd:se:audio/se/Door.ogg:90:100', 'snd:voice:audio/se/voice_hey.ogg:70:120', 'wait:60',
    'pics:cg/body+cg/over', 'say:|\\n<Bob>Hi \\V[5]!', 'stop:bgm:2',
    'choice:Yes,No:0', 'pics:cg/body+cg/over+cg/yes', 'say:|You said yes', 'say:|tick']);
  assert.deepStrictEqual(r.scenario.find((x) => x.k === 'say' && x.l[0].includes('Bob')).v, { 5: 7 }, 'значение переменной, пока событие её не сменило');

  // Группа сцены: шаг-картинка — готовая картинка альбома; без реплик и звука сценария нет
  const kinds = { 'cg/body': 'cg', 'cg/over': 'layer', 'cg/yes': 'layer' };
  const { groups } = analyze([{ id: 'ce1', name: 'Сцена', where: '', list }], [], (n) => kinds[n] || null, () => false, names, [], () => false, audioOf);
  assert.strictEqual(groups.length, 1);
  const pics = groups[0].script.filter((x) => x.k === 'pic');
  assert.deepStrictEqual(pics.map((x) => x.item.name || x.item.layers.map((l) => l.name)), ['cg/body', ['cg/body', 'cg/over'], ['cg/body', 'cg/over', 'cg/yes']]);
  const quiet = analyze([{ id: 'ce2', name: 'Тихо', where: '', list: [show(1, 'cg/body'), c(231, [2, 'cg/over', 0, 0, 0, 0, 100, 100, 255, 0]), c(230, [30]), c(0)] }], [], (n) => kinds[n] || null, () => false, names, [], () => false, audioOf);
  assert.ok(quiet.groups.every((g) => !g.script), 'ни реплик, ни звука — смотреть нечего');

  // Строки окна сообщения → говорящий и текст: окно имени, «\n<Имя>», «【Имя】», «Имя:» над текстом; коды убираются, слова остаются
  assert.deepStrictEqual(speech(['\\C[4]【Maren】\\C[0]', '"Hey \\V[3] there"'], '', { 3: 5 }), { who: 'Maren', text: '"Hey 5 there"' });
  assert.deepStrictEqual(speech(['\\n<\\N[1]>Hello \\N[2]!'], '', {}, [null, 'Ann', 'Bob']), { who: 'Ann', text: 'Hello Bob!' });
  assert.deepStrictEqual(speech(['Torvin:', '　Edge of the Sea'], ''), { who: 'Torvin', text: 'Edge of the Sea' });
  assert.deepStrictEqual(speech(['\\C[17]【King】', '\\C[0]Hm?'], ''), { who: 'King', text: 'Hm?' });
  assert.deepStrictEqual(speech(['hi \\{big\\} \\! \\.'], '\\C[2]Bob\\C[0]'), { who: 'Bob', text: 'hi big' });
  assert.deepStrictEqual(speech(['Time: 5'], ''), { who: '', text: 'Time: 5' }, 'не имя, если в строке есть что-то после двоеточия');
  assert.strictEqual(speech(['the sleeping potion, but', 'she fell asleep.', 'Next.'], '').text, 'the sleeping potion, but she fell asleep.\nNext.', 'строки окна одной фразы склеиваются');
  assert.strictEqual(speech(['こんにちは', '元気ですか'], '').text, 'こんにちは\n元気ですか');
  assert.strictEqual(speech(['Value \\V[9]'], '').text, 'Value ?', 'переменной не знаем — вопрос, а не пусто');
  // Коды из чужих плагинов («\-» в «\-finish.\-») и любые односимвольные не показываем
  assert.deepStrictEqual(speech(['\\-finish.\\-'], ''), { who: '', text: 'finish.' });
  assert.strictEqual(speech(['a\\~b\\_c'], '').text, 'abc');
  // Переменная сама несёт код («\x1bN[14]» с ESC вместо косой — её кладёт скрипт события): разбираем вложенно, как игра
  assert.deepStrictEqual(speech(['\\N<\\V[631]>Wow'], '', { 631: '\x1bN[14]' }, Object.assign([], { 14: 'Kain' })), { who: 'Kain', text: 'Wow' });
  assert.strictEqual(speech(['\\V[1]!'], '', { 1: '\\V[2]', 2: 'deep' }).text, 'deep!', 'переменная в переменной');
  assert.strictEqual(speech(['\\V[5]'], '', { 5: '\\V[5]' }).text, '', 'самоссылка не вешает разбор');
  // Перед окном имени — любые коды с номером («\OC[31]», «\CE[83]»), не только «\C»
  assert.deepStrictEqual(speech(['\\CE[83]\\C[13]\\OC[31]\\N<\\N[1]>Ah'], '', {}, [null, 'Ann']), { who: 'Ann', text: 'Ah' });
  // Окно имени по центру и справа (YEP «\nc<…>», «\nr<…>») и пустое окно: имя — говорящий, в тексте ни «c<>», ни имени
  assert.deepStrictEqual(speech(['\\nc<Студентка>Привет'], ''), { who: 'Студентка', text: 'Привет' });
  assert.deepStrictEqual(speech(['\\nc<>Текст'], ''), { who: '', text: 'Текст' });
  assert.deepStrictEqual(speech(['\\C[2]\\nr<Bob>Hi', 'there'], ''), { who: 'Bob', text: 'Hi there' });
  assert.deepStrictEqual(speech(['\\nc<>Текст'], 'Анна'), { who: 'Анна', text: 'Текст' }, 'имя из MZ, а окно в тексте пустое');
  // Имя одно в первой строке, реплика в кавычках — во второй: имя не приклеивается к реплике
  assert.deepStrictEqual(speech(['Ilse Hart', '"Ah..."'], ''), { who: 'Ilse Hart', text: '"Ah..."' });
  assert.deepStrictEqual(speech(['\\C[3]Marta\\C[0]', '「はい」'], ''), { who: 'Marta', text: '「はい」' });
  assert.deepStrictEqual(speech(['◆Rina', '(Hm...)'], ''), { who: 'Rina', text: '(Hm...)' });
  // Не имя: знаки предложения, слова со строчной, одна строка, ♡ в первой строке, вторая не в кавычках, одна цифра
  assert.deepStrictEqual(speech(['Suddenly, a bell.', '"Hey"'], ''), { who: '', text: 'Suddenly, a bell.\n"Hey"' });
  assert.strictEqual(speech(['Recall the days of', '"the past"'], '').who, '');
  assert.deepStrictEqual(speech(['Marta'], ''), { who: '', text: 'Marta' });
  assert.strictEqual(speech(['Marta♡', '"Hi"'], '').who, '');
  assert.deepStrictEqual(speech(['Marta', 'smiles.'], ''), { who: '', text: 'Marta smiles.' });
  assert.strictEqual(speech(['2', '「…」'], '').who, '');
  // Концовка и заголовок игры над репликой — не говорящий, строка остаётся в тексте
  assert.deepStrictEqual(speech(['\\C[27]Lantern End\\C[0]', '『Too Late』'], ''), { who: '', text: 'Lantern End\n『Too Late』' });
  assert.strictEqual(speech(['BAD END 4', '"No…"'], '').who, '');
  assert.strictEqual(speech(['【TIPS】Нажмите Shift'], '').who, '');
  assert.strictEqual(speech(['Legend', '"x"'], '').who, 'Legend');
  assert.strictEqual(speech(['Torvin:', '"Sea"'], '').who, 'Torvin', '«Имя:» — как раньше');
  // Строка в скрипте события: «\x1b» — настоящий знак, а не «x1b»
  assert.strictEqual(require('../src/services/galleryScenes.js').tokenize("'\\x1bN[14]'")[0].v, '\x1bN[14]');

  // Сборка альбома: сценарий пишется рядом с оглавлением, плеер получает файлы альбома и готовый текст (с переводом, если он есть)
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-script-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  for (const d of ['bgm', 'se']) await fsp.mkdir(path.join(game, 'audio', d), { recursive: true });
  await fsp.writeFile(path.join(game, 'audio', 'bgm', 'Theme.ogg'), 'OggS....');
  await fsp.writeFile(path.join(game, 'audio', 'se', 'Door.ogg'), 'OggS....');
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=816x624', '-vf', 'noise=alls=100:allf=t', '-frames:v', '1', path.join(game, 'img', 'pictures', 'base.png')]);
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue@0.0:s=816x624,format=rgba', '-frames:v', '1', path.join(game, 'img', 'pictures', 'layer.png')]);
  const events = [snd(241, 'Theme'), c(231, [1, 'base', 0, 0, 0, 0, 100, 100, 255, 0]), c(101, ['', 0, 0, 2, 'Anna']), c(401, ['one']),
    snd(250, 'Door'), c(231, [2, 'layer', 0, 0, 0, 0, 100, 100, 255, 0]), c(101, ['', 0, 0, 2]), c(401, ['two']), c(320, [1, 'Boris']), c(101, ['', 0, 0, 2]), c(401, ['\\n<\\N[1]>three']), c(0)];
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: 'Сцена', list: events }]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  const album = index.albums.find((a) => a.key.startsWith('events/'));
  assert.ok(album && album.script === true, 'альбом со сценарием помечен');
  const scene = await svc.scene('G', album.key);
  assert.deepStrictEqual(scene.files, album.files);
  assert.deepStrictEqual(scene.steps.map((x) => (x.k === 'pic' ? `pic:${x.i}` : x.k === 'say' ? `say:${x.who}|${x.text}` : `${x.k}:${x.kind}:${x.f}`)),
    ['snd:bgm:audio/bgm/Theme.ogg', 'pic:0', 'say:Anna|one', 'snd:se:audio/se/Door.ogg', 'pic:1', 'say:|two', 'say:Boris|three']);
  // Выше (без Actors.json и без переводчика) имя от сцены (a) уже дошло до реплики: «Boris»
  // Перевод: строки идут в переводчик как в игре (по одной строке окна), показывается ответ; имя, которое сцена задала сама, — тоже
  const tr = await svc.scene('G', album.key, async (strings) => new Map(strings.filter((s) => s === 'one' || s === 'Boris').map((s) => [s, s === 'one' ? 'раз' : 'Борис'])));
  assert.deepStrictEqual(tr.steps.filter((x) => x.k === 'say').map((x) => `${x.who}|${x.text}`), ['Anna|раз', '|two', 'Борис|three']);
  assert.strictEqual(await svc.scene('G', 'img/pictures/base'), null, 'не альбом со сценарием');
  assert.strictEqual(await svc.scene('G', 'events/nope'), null);
  assert.strictEqual(await svc.scene('G', ['events']), null);
  assert.match(index.scripts, /^scripts-\d+$/, 'сценарии — в папке своей сборки');
});

// ---- Слова игры: наборы и правила (utils/terms.js) ----
// Свои нейтральные наборы: настоящие слова игр здесь не нужны, проверяются правила
const wgPacks = () => [
  { id: 'a', title: {}, unchecked: [], terms: [
    { ja: '聖水', kind: 'item', match: 'word', en: 'Holy Water', ru: 'Святая вода', de: 'Weihwasser' },
    { ja: 'ヒール', kind: 'skill', match: 'word', en: 'Heal', ru: 'Лечение', de: 'Heilung' },
    { ja: '光', kind: 'element', match: 'word', en: 'Light', ru: 'Свет', de: 'Licht' },
    { ja: ['攻撃力', '攻撃'], kind: 'param', match: 'line', menu: true, en: 'Attack', ru: 'Атака', de: 'Angriff' },
    { ja: 'は毒にかかった！', kind: 'state-msg', match: 'line', en: ' is poisoned!', ru: ': отравление!', de: '' },
  ] },
];

test('слова игры: наборы из папки — нет папки или файла — пусто, битый — пропуск; без необязательного набора работает', () => {
  const terms = require('../src/utils/terms.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wg-packs-'));
  try {
    assert.deepStrictEqual(terms.loadPacks(path.join(root, 'нет'), () => {}), [], 'нет папки — нет наборов');
    assert.deepStrictEqual(terms.loadPacks(root, () => {}), [], 'пустая папка');
    const good = (id, ja) => JSON.stringify({ id, title: { ru: id }, terms: [{ ja, kind: 'word', match: 'word', en: 'x', ru: 'икс' }, { ja: '', en: 'пустое слово' }, { kind: 'word', en: 'нет слова' }, { ja: '無', kind: 'word' }] });
    fs.writeFileSync(path.join(root, 'z-last.json'), good('z-last', '甲'));
    fs.writeFileSync(path.join(root, 'jrpg.json'), good('jrpg', '乙'));
    fs.writeFileSync(path.join(root, 'rpgmaker.json'), '﻿' + good('rpgmaker', '丙'));
    fs.writeFileSync(path.join(root, 'broken.json'), '{ не json');
    fs.writeFileSync(path.join(root, 'nope.json'), '{"id":"nope"}');
    fs.writeFileSync(path.join(root, 'readme.txt'), 'не набор');
    const warned = [];
    const packs = terms.loadPacks(root, (...a) => warned.push(a.join(' ')));
    assert.deepStrictEqual(packs.map((p) => p.id), ['rpgmaker', 'jrpg', 'z-last'], 'сначала rpgmaker и jrpg, дальше по имени');
    assert.strictEqual(warned.length, 2, 'битый файл и файл без terms — предупреждение, остальные читаются');
    assert.ok(warned.every((w) => /broken|nope/.test(w)));
    assert.deepStrictEqual(packs.map((p) => p.terms.length), [1, 1, 1], 'записи без слова или без перевода отброшены');
    assert.strictEqual(terms.lineTerm('甲', 'ru', { packs }), 'икс');
    assert.strictEqual(terms.lineTerm('甲', 'de', { packs }), undefined, 'нет перевода на язык — не подставляем пустое');
    // Встроенные наборы читаются; без любого необязательного набора слова остальных работают
    const real = terms.loadPacks();
    assert.ok(real.length >= 2 && real[0].id === 'rpgmaker' && real[1].id === 'jrpg');
    const only = path.join(root, 'only');
    fs.mkdirSync(only);
    fs.copyFileSync(path.join(terms.TERMS_DIR, 'rpgmaker.json'), path.join(only, 'rpgmaker.json'));
    const solo = terms.loadPacks(only, () => {});
    assert.deepStrictEqual(solo.map((p) => p.id), ['rpgmaker']);
    assert.strictEqual(terms.lineTerm('戦う', 'en', { packs: solo }), 'Fight');
    assert.strictEqual(terms.lineTerm('スライム', 'en', { packs: solo }), undefined, 'слова другого набора без него не берутся, ничего не падает');
    // Все русские слова меню: фанатское большинство; свои «Снять всё», «Настройки», «Громкость …» остались
    const ru = (ja) => terms.lineTerm(ja, 'ru', { packs: real });
    assert.deepStrictEqual(['装備', '逃げる', '並び替え', 'ゲーム終了', '大事なもの', '最強装備', '魔法力', '命中率', '常時ダッシュ', 'コマンド記憶'].map(ru),
      ['Экипировка', 'Побег', 'Построение', 'Выйти', 'Важное', 'Лучшее', 'Маг. сила', 'Точность', 'Всегда бежать', 'Запоминать команды']);
    assert.deepStrictEqual(['全て外す', 'オプション', 'BGM 音量'].map(ru), ['Снять всё', 'Настройки', 'Громкость музыки']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('слова игры: стандартные строки — ＨＰ и HP, %1, хвосты MV; меню и одна буква — только целой строкой', () => {
  const terms = require('../src/utils/terms.js');
  const { termOf, isMenuTerm, TERMS } = require('../src/utils/glossary.js');
  const real = terms.defaultPacks();
  const line = (s, l) => terms.lineTerm(s, l, { packs: real });
  assert.deepStrictEqual([line('ＨＰ', 'ru'), line('HP', 'en'), line('ＴＰ', 'de'), line('Lv', 'ru'), line('EXP', 'ru')], ['HP', 'HP', 'TP', 'Ур.', 'Опыт']);
  assert.strictEqual(line('%1は %2 のダメージを受けた！', 'ru'), '%1 получает %2 урона!');
  assert.strictEqual(line('%1は　%2　のダメージを受けた！', 'en'), '%1 took %2 damage!', 'пробелы любой ширины — один');
  assert.strictEqual(line('お金を %1\\G 手に入れた！', 'en'), '%1\\G found!');
  // Хвост MV идёт после имени; в MZ то же с %1 впереди
  assert.deepStrictEqual([line('は毒にかかった！', 'en'), line('%1は毒にかかった！', 'en'), line('%1は眠った！', 'ru')], [' is poisoned!', '%1 is poisoned!', '%1 засыпает!']);
  // Все 51 сообщения терминов MV и MZ есть в наборе (одинаковые японские строки у actor/enemy — одна запись)
  const sys = ['%1には効かなかった！', '%1の反撃！', '痛恨の一撃！！', '会心の一撃！！', '%1が出現！', 'しかし逃げることはできなかった！', '%1は逃げ出した！', '%1は攻撃をかわした！', '次の%1まで', '現在の%1', '%1は魔法を打ち消した！', '%1は魔法を跳ね返した！', '%1 の%2を獲得！', '%1を手に入れた！', '%1を覚えた！', '%1たち', '%1は先手を取った！', '%1が%2をかばった！', '%1は不意をつかれた！', '%1は%2を使った！', '%1の勝利！', 'オートセーブ', 'タッチUI', '%1の%2が上がった！', '%1の%2が下がった！', '%1の%2が元に戻った！'];
  for (const s of sys) for (const l of ['en', 'ru', 'de']) assert.ok(line(s, l), `${s} (${l})`);
  // Меню — слова меню (их не защищает код плагина), состояния и сообщения — нет
  assert.deepStrictEqual(['装備', '最大HP', 'Lv', 'BGM音量', 'レベル'].map((s) => isMenuTerm(s)), [true, true, true, true, true]);
  assert.deepStrictEqual(['毒', '%1の勝利！', '勇者', 'HP'].map((s) => isMenuTerm(s)), [false, false, false, false]);
  assert.strictEqual(Object.keys(TERMS).length, 84, '81 прежнее слово, Lv и команды «話し掛ける», «調べる»');
  assert.deepStrictEqual(TERMS['攻撃力'], ['Attack', 'Атака', 'Angriff'], 'подпись прежняя: [en, ru, de]');
  assert.strictEqual(termOf('魔法防御', 'de'), 'Mag. Verteidigung', 'одно слово с 防御力');
  // Одна буква и слово «line»: только целая строка, во фразе не ищется
  const packs = wgPacks();
  assert.strictEqual(terms.lineTerm('光', 'en', { packs }), 'Light');
  const m = terms.makeMatcher(['光', '聖水']);
  assert.deepStrictEqual(terms.findTerms('光の聖水', m).map((h) => h.src), ['聖水'], 'одна буква во фразе не находится');
  const found = terms.candidatesOf([], { packs, strings: ['聖水を買う', '攻撃力が上がる'] });
  assert.deepStrictEqual(found.map((c) => c.src), ['聖水'], 'кандидат из набора — только word и только найденное в тексте');
  // Свой перевод для игры главнее библиотеки, она — набора
  const lib = new Map([['聖水', 'Святая влага']]);
  const own = new Map([['聖水', 'Освящённая вода']]);
  assert.deepStrictEqual([terms.lineTerm('聖水', 'ru', { packs }), terms.lineTerm('聖水', 'ru', { packs, overrides: lib }), terms.lineTerm('聖水', 'ru', { packs, overrides: lib, game: own })],
    ['Святая вода', 'Святая влага', 'Освящённая вода']);
});

test('слова игры: сборка без службы — \\C[9]Имя\\C[0]:, 【好感度】3, \\C[3]攻撃力\\C[0]─27, 攻撃力：, голова до двоеточия; «炎！» не трогается', () => {
  const { compose } = require('../src/utils/terms.js');
  const dict = new Map([['アリス', 'Alice'], ['好感度', 'Affection'], ['攻撃力', 'Attack'], ['炎', 'Fire'], ['種', 'Seed']]);
  assert.strictEqual(compose('\\C[9]アリス\\C[0]:', dict), '\\C[9]Alice\\C[0]:', 'подпись: имя внутри цвета, как в оригинале');
  assert.strictEqual(compose('\\C[9]アリス\\C[0]：', dict), '\\C[9]Alice\\C[0]:', 'двоеточие, скобки — ASCII');
  assert.strictEqual(compose('【好感度】3', dict), '【Affection】3', '【】остаются');
  assert.strictEqual(compose('\\C[3]攻撃力\\C[0]─27', dict), '\\C[3]Attack\\C[0]─27');
  assert.strictEqual(compose('攻撃力：', dict), 'Attack:');
  assert.strictEqual(compose('（攻撃力）+５％', dict), '(Attack)+５％');
  assert.strictEqual(compose('・炎', dict), '・Fire', '«・» в начале — украшение');
  assert.strictEqual(compose('攻撃力', dict), 'Attack', 'целая строка');
  assert.strictEqual(compose('炎！', dict), null, 'знаки речи не снимаются: это фраза, её переведёт служба');
  assert.strictEqual(compose('炎の魔法', dict), null);
  assert.strictEqual(compose('', dict), null);
  assert.strictEqual(compose('１２３', dict), null, 'одни украшения — слова нет');
  // Голова до двоеточия: перевод слова + остаток от службы, и только если у службы тоже двоеточие
  assert.strictEqual(compose('好感度：Lv %1', dict, 'Favorability: Lv %1'), 'Affection: Lv %1');
  assert.strictEqual(compose('種：銀かぼちゃ', dict, 'Seed: Silver Pumpkin'), 'Seed: Silver Pumpkin');
  assert.strictEqual(compose('好感度：Lv %1', dict, 'Лояльность Lv %1'), null, 'у службы двоеточия нет — как было');
  assert.strictEqual(compose('好感度：Lv %1', dict), null, 'службы ещё не было');
  assert.strictEqual(compose('勇者：行くぞ', dict, 'Hero: Let us go'), null, 'головы нет в словаре — реплику не трогаем');
  // lookup может быть функцией; слова в других написаниях (ＨＰ) ищет он сам
  assert.strictEqual(compose('【ＨＰ】', (w) => (w === 'HP' ? 'HP' : undefined)), '【HP】');
});

test('слова игры: кандидаты — защищённое имя, говорящие (101, подпись, 【】, \\n<>), катакана да, ドキドキ и «…して» нет, ядро, серии', () => {
  const { candidatesOf } = require('../src/utils/terms.js');
  const say = (...lines) => lines.map((l) => ({ code: 401, indent: 0, parameters: [l] }));
  const show = (face, ...lines) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, face] }, ...say(...lines)];
  const katas = ['ヴェルディアの街だ。', 'ヴェルディアに着いた。', 'ヴェルディアは遠い。', 'ヴェルディアへ行く。', 'ヴェルディアの王。'];
  const maps = [1, 2].map((i) => ['Map00' + i, { displayName: i === 1 ? '東の森' : '', events: [null, { pages: [{ list: [
    ...show('アリス', '\\C[3]ミサ\\C[0]：こんにちは', ...katas.map((l, k) => (k % 2 ? l : l + 'ドキドキ'))),
    ...show('', '【店員】いらっしゃい', 'スキップして', 'スキップして進む', 'スキップして', 'スキップして', 'スキップして'),
    ...show('', '\\n<ボブ>やあ', '\\C[3]ミサ\\C[0]：またね'),
    ...show('', '客A：どうも'), ...show('', '客B：やあ'), ...show('', '【店員】どうも'),
  ] }] }] }]);
  const database = [
    ['Actors', [null, { name: '虹の村', nickname: '', profile: 'プロフィール' }]],
    ['Items', [null, { name: '種：銀かぼちゃ' }, { name: '種：紅い実' }, { name: '種：青い実' }, { name: '薬草' }]],
    ['Skills', [null, { name: 'ヒール' }]],
  ];
  const strings = ['【好感度】0', '【好感度】1', '【好感度】２', '\\C[3]体力\\C[0]─17', 'はい', 'はい！', 'はい！！'];
  const got = Object.fromEntries(candidatesOf([...database, ...maps], { strings }).map((c) => [c.src, c.kind]));
  assert.strictEqual(got['虹の村'], 'name');
  assert.strictEqual(got['ヒール'], 'skill');
  assert.strictEqual(got['薬草'], 'item');
  assert.strictEqual(got['東の森'], 'place');
  assert.strictEqual(got['アリス'], 'speaker', '101');
  assert.strictEqual(got['ボブ'], 'speaker', 'окно имени \\n<…>');
  assert.strictEqual(got['ミサ'], 'speaker', 'подпись «Имя：» — повторяется');
  assert.strictEqual(got['店員'], 'speaker', '【Имя】 — повторяется');
  assert.ok(!('プロフィール' in got), 'описание — не слово');
  assert.strictEqual(got['ヴェルディア'], 'word', 'катакана: ≥5 строк в ≥2 событиях');
  assert.ok(!('ドキドキ' in got), 'повтор слога — не слово');
  assert.ok(!('スキップ' in got), 'катакана перед して — глагол');
  assert.strictEqual(got['好感度'], 'word', 'повторяющееся ядро');
  assert.strictEqual(got['体力'], undefined, 'одна строка с украшениями — мало');
  assert.ok(!('はい' in got), 'знаки речи — другая строка, ядра нет');
  assert.strictEqual(got['種'], 'series', 'общий префикс до «：» у трёх названий');
  assert.strictEqual(got['客'], 'series', 'корень говорящих «客A», «客B»');
  // Один раз встреченное и в одном событии не берётся
  const one = [['Map001', { events: [null, { pages: [{ list: show('', ...katas) }] }] }]];
  assert.ok(!candidatesOf(one).some((c) => c.src === 'ヴェルディア'), 'одно событие — мало');
});

test('слова игры: во фразе — самое длинное, катакана в катакане нет, с ちゃん да', () => {
  const { makeMatcher, findTerms } = require('../src/utils/terms.js');
  const m = makeMatcher(['ヒール', 'ヒールリング', '虹の村', '聖水', '水', '聖水の泉']);
  const at = (t) => findTerms(t, m).map((h) => h.src);
  assert.deepStrictEqual(at('ヒールリングが現れた'), ['ヒールリング'], 'самое длинное раньше');
  assert.deepStrictEqual(at('ヒールをかけた'), ['ヒール']);
  assert.deepStrictEqual(at('カタリナの店'), [], '虹の村 внутри カタリナ — нет');
  assert.deepStrictEqual(at('虹の村ちゃんと聖水'), ['虹の村', '聖水'], 'с ちゃん — да, порядок как в тексте');
  assert.deepStrictEqual(at('ヒールリングーが出た'), [], 'за катаканой идёт ещё катакана (ー)');
  assert.deepStrictEqual(at('聖水の泉で'), ['聖水の泉']);
  assert.deepStrictEqual(at('ＡＢ'), [], 'нет слов — пусто');
  assert.deepStrictEqual(findTerms('虹の村', makeMatcher([])), []);
  const hit = findTerms('Ａ虹の村', m)[0];
  assert.deepStrictEqual([hit.src, hit.index, hit.end], ['虹の村', 1, 4], 'позиции — в тексте после NFKC');
  assert.strictEqual(findTerms('ヒール', makeMatcher([{ src: 'ヒール', id: 7 }]))[0].item.id, 7, 'объект записи возвращается как есть');
});

test('слова игры: основа ru/de/en, Левенштейн, голосование, замена варианта', () => {
  const { stemOf, hasTerm, levenshtein, variantsOf, swapVariant } = require('../src/utils/terms.js');
  assert.deepStrictEqual([stemOf('Адину', 'ru'), stemOf('Амине', 'ru'), stemOf('Лу', 'ru'), stemOf('Святая вода', 'ru')], [['адин'], ['амин'], ['лу'], ['свят', 'вод']]);
  assert.deepStrictEqual(stemOf('Ёлка', 'ru'), ['елк'], 'ё → е, окончание снято');
  // ru: любая из ≈30 форм; другое имя — нет
  assert.ok(hasTerm('Мы пошли к Амине.', 'Амина', 'ru'));
  assert.ok(hasTerm('Взять святую воду', 'Святая вода', 'ru') && !hasTerm('Взять воду', 'Святая вода', 'ru'), 'все слова выражения, по порядку');
  assert.ok(hasTerm('Адина пришла', 'Амина', 'ru') === false, 'другое написание — не то же слово');
  // en: регистр и -s/-es; de: окончания и внутри сложного слова
  assert.ok(hasTerm('two Holy Waters', 'Holy Water', 'en'));
  assert.ok(!hasTerm('Orchestra', 'Orc', 'en'), 'не по началу слова');
  assert.ok(hasTerm('Das Schwertkämpfer-Dorf', 'Kämpfer', 'de'), 'внутри сложного');
  assert.ok(hasTerm('Der Helden Weg', 'Held', 'de'));
  assert.ok(hasTerm('The ATK is up', 'Attack', 'en', ['ATK']), 'alt');
  assert.deepStrictEqual([levenshtein('Adina', 'Amina'), levenshtein('Werdia', 'Veldia'), levenshtein('', 'abc'), levenshtein('Ордану', 'Ордан'), levenshtein('abcdef', 'xyzxyz', 2)], [1, 2, 3, 1, 3]);
  // Голосование: как игра переводит слово — то, что есть в строках со словом и редко в остальных
  const pairs = [];
  for (let i = 0; i < 6; i++) pairs.push({ src: `ヴェルディアの${i}`, text: `${i} The road to Veldia is long.` });
  for (let i = 0; i < 3; i++) pairs.push({ src: `ヴェルディアの町${i}`, text: `from afar we saw Werdia ${i}.` });
  for (let i = 0; i < 8; i++) pairs.push({ src: `別の話${i}`, text: `The way is long, ${i}.` });
  const v = variantsOf('ヴェルディア', pairs, { lang: 'en' });
  assert.deepStrictEqual(v.map((x) => [x.text, x.n]), [['Veldia', 6], ['Werdia', 3]], '«The» есть и в других строках — не вариант');
  assert.deepStrictEqual(variantsOf('なし', pairs), []);
  const ruVotes = variantsOf('虹の村', [
    { src: '虹の村が来た', text: 'Адина пришла.' }, { src: '虹の村に会う', text: 'Увидеть Адину.' }, { src: '虹の村は笑う', text: 'Адина смеётся.' }, { src: 'ほか', text: 'Ничего.' }], { lang: 'ru' });
  assert.deepStrictEqual([ruVotes[0].text, ruVotes[0].n, ruVotes[0].forms], ['Адина', 3, ['Адина', 'Адину']], 'падежи — одно слово по основе');
  // Замена варианта: en/de целым словом, заглавная сохраняется; ru — только при той же основе и окончании
  assert.strictEqual(swapVariant('Werdia is far. I love werdia, Werdian and Werdia\'s gate.', 'Werdia', 'Veldia', 'en'), "Veldia is far. I love Veldia, Werdian and Veldia's gate.");
  assert.strictEqual(swapVariant('orc here. Orc there.', 'orc', 'Goblin', 'en'), 'Goblin here. Goblin there.', 'слово ставится как дано; заглавная нужна, только если была у найденного');
  assert.strictEqual(swapVariant('Hello. orc!', 'Orc', 'goblin', 'en'), 'Hello. goblin!', 'нижний регистр найденного — как у нового слова');
  assert.strictEqual(swapVariant('Kein Werdia mehr', 'Werdia', 'Veldia', 'de'), 'Kein Veldia mehr');
  assert.strictEqual(swapVariant('Адина видела Адину у Адины.', 'Адина', 'Амина', 'ru'), 'Амина видела Амину у Амины.');
  assert.strictEqual(swapVariant('Вельдии нет', 'Вельдия', 'Вердия', 'ru'), 'Вердии нет');
  assert.strictEqual(swapVariant('Адина', 'Адина', 'Алиса Мэй', 'ru'), null, 'не одно слово — заново');
  assert.strictEqual(swapVariant('Орк', 'Орк', 'Слизь', 'ru'), null, 'разное склонение (Слизь, ь) — заново');
  assert.strictEqual(swapVariant('Нет тут', 'Адина', 'Амина', 'ru'), 'Нет тут', 'нечего менять — текст как есть');
});

test('слова игры: обращения keep/drop, 様 по полу', () => {
  const { honorificForms, defaultHonorifics } = require('../src/utils/terms.js');
  const by = (forms) => Object.fromEntries(forms.map((f) => [f.ja, f.text]));
  assert.deepStrictEqual([defaultHonorifics('en'), defaultHonorifics('ru'), defaultHonorifics('de')], ['keep', 'drop', 'drop']);
  const en = by(honorificForms('虹の村', 'Amina', { lang: 'en' }));
  assert.deepStrictEqual([en['虹の村ちゃん'], en['虹の村さん'], en['虹の村君'], en['虹の村くん'], en['虹の村様'], en['虹の村殿']], ['Amina-chan', 'Amina-san', 'Amina-kun', 'Amina-kun', 'Amina-sama', 'Amina-dono']);
  const keepRu = by(honorificForms('虹の村', 'Амина', { lang: 'ru', style: 'keep' }));
  assert.deepStrictEqual([keepRu['虹の村ちゃん'], keepRu['虹の村さま'], keepRu['虹の村殿']], ['Амина-тян', 'Амина-сама', 'Амина-доно']);
  // ru и de по умолчанию убирают: имя, а 様/さま/殿 — по полу
  const ru = by(honorificForms('虹の村', 'Амина', { lang: 'ru', gender: 'f' }));
  assert.deepStrictEqual([ru['虹の村ちゃん'], ru['虹の村様'], ru['虹の村さま'], ru['虹の村殿']], ['Амина', 'госпожа Амина', 'госпожа Амина', 'госпожа Амина']);
  assert.strictEqual(by(honorificForms('ボブ', 'Боб', { lang: 'ru', gender: 'm' }))['ボブ殿'], 'господин Боб');
  assert.strictEqual(by(honorificForms('虹の村', 'Amina', { lang: 'de', gender: 'f' }))['虹の村様'], 'Frau Amina');
  assert.strictEqual(by(honorificForms('ボブ', 'Bob', { lang: 'de', gender: 'm' }))['ボブ様'], 'Herr Bob');
  assert.strictEqual(by(honorificForms('ボブ', 'Bob', { lang: 'en', style: 'drop', gender: 'm' }))['ボブ様'], 'Lord Bob');
  assert.strictEqual(by(honorificForms('虹の村', 'Amina', { lang: 'de' }))['虹の村様'], 'Amina', 'пола нет — просто имя');
  assert.deepStrictEqual(honorificForms('', 'x'), []);
});

test('перевод: защита плагинов снимается только со слов меню, не с состояний', () => {
  const { makeGuard } = require('../src/utils/gametext.js');
  const { isMenuTerm } = require('../src/utils/glossary.js');
  const plugin = "/*:\n * @param 常時ダッシュ\n */\nvar p = getParam(['常時ダッシュ']); if (type === 'アイテム' || state === '毒' || state === '戦闘不能') {}\n";
  const params = 'var $plugins = [{"name":"Cfg","status":true,"parameters":{"常時ダッシュ":"true"}}];';
  const guard = makeGuard({ plugins: params, pluginFiles: [plugin], exempt: isMenuTerm });
  assert.ok(!guard('アイテム') && !guard('常時ダッシュ'), 'слова меню — переводятся');
  assert.ok(guard('毒') && guard('戦闘不能'), 'состояние, с которым сравнивает код, остаётся как есть');
});

// --- «Слова игры»: отправка службам (парные коды, слова первыми по видам, глоссарий, строки без японского) ---
{
// Служба перевода в памяти: свои таблицы, нейтральные наборы (настоящие слова игр здесь не нужны), ключ DeepL
async function p2Env(t, packs = []) {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { TranslateService } = require('../src/services/translate.js');
  const secrets = require('../src/utils/secrets.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-p2-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  await db.exec(`CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
  await db.exec(`CREATE TABLE game_translation (id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, engine TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0,
    check_at INTEGER NOT NULL DEFAULT 0, check_result TEXT NOT NULL DEFAULT '', style TEXT NOT NULL DEFAULT '{}')`);
  await db.exec(`CREATE TABLE terms (game TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL, src TEXT NOT NULL, text TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'word', origin TEXT NOT NULL DEFAULT 'auto', gender TEXT NOT NULL DEFAULT '', prev TEXT NOT NULL DEFAULT '',
    at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game, lang, src))`);
  secrets.setSavedSecret('deepl', 'k:fx');
  t.after(() => secrets.setSavedSecret('deepl', ''));
  const svc = new TranslateService();
  svc.setDependencies({ dbService: { get: () => db }, gamesDir: root });
  svc.retryMs = 0;
  svc.termPacks = packs;
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});
  return { svc, db, root };
}

// Маленькая игра: базы и одно событие с репликами (строки 401 — по одному окну на строку)
function p2Game(root, { actors = [], skills = [], enemies = [], lines = [], events = null, system = null } = {}) {
  const data = path.join(root, 'G', 'www', 'data');
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(path.join(root, 'G', 'www', 'js', 'plugins'), { recursive: true });
  fs.writeFileSync(path.join(root, 'G', 'www', 'js', 'plugins.js'), 'var $plugins = [];');
  const w = (name, v) => fs.writeFileSync(path.join(data, `${name}.json`), JSON.stringify(v));
  const row = (name, i) => ({ id: i + 1, name, description: '', note: '' });
  w('System', system || { gameTitle: 'ゲーム', currencyUnit: 'G', elements: [''], skillTypes: [''], weaponTypes: [''], armorTypes: [''], equipTypes: [''],
    terms: { basic: [], commands: [], params: [], messages: {} }, switches: [''], variables: [''] });
  w('Actors', [null, ...actors.map(row)]);
  w('Skills', [null, ...skills.map(row)]);
  w('Enemies', [null, ...enemies.map(row)]);
  const page = (ls) => ({ list: [...ls.map((l) => ({ code: 401, indent: 0, parameters: [l] })), { code: 0, indent: 0, parameters: [] }] });
  w('Map001', { displayName: '', note: '', events: [null, ...(events || [lines]).map((ls, i) => ({ id: i + 1, name: `EV${i + 1}`, note: '', pages: [page(ls)] }))] });
  return data;
}

test('перевод: цвет и окно имени — парной меткой, текст внутри цел; пустая или потерянная пара — плоскими; незакрытый цвет как раньше', async (t) => {
  const { protect, restore, codeSet } = require('../src/utils/gametext.js');
  const { escape } = require('../src/services/translate.js');
  // Разбор: цвет и окно имени — пары, \N[1] — плоская метка; без pairs всё по-старому
  const p = protect('これは\\C[3]ヒールリング\\C[0]を\\N[1]装備\\n<アリス>だ', { pairs: true });
  assert.strictEqual(p.text, 'これは<c i="0">ヒールリング</c>を<x i="1"/>装備<c i="2">アリス</c>だ');
  assert.strictEqual(escape(p.text), p.text, 'метки пар служба видит как теги, а & < > текста экранируются');
  assert.strictEqual(escape('a<b>&c'), 'a&lt;b&gt;&amp;c');
  assert.deepStrictEqual(protect('\\C[3]あ\\C[0]').codes, ['\\C[3]', '\\C[0]'], 'без pairs — две плоские метки, как раньше');
  assert.strictEqual(restore('This is <c i="0">Heal Bear</c>, <x i="1"/> equipped <c i="2">Alice</c>.', p.codes, p.pairs), 'This is \\C[3]Heal Bear\\C[0], \\N[1] equipped \\n<Alice>.');
  // Пробелы по краям текста уходят из цвета наружу; слово вплотную за закрытием — пробел после него
  assert.strictEqual(restore('A <c i="0"> Heal Bear </c>B <x i="1"/><c i="2">X</c>', p.codes, p.pairs), 'A \\C[3]Heal Bear\\C[0] B \\N[1]\\n<X>');
  // Пара пустая, потерялась, повторилась или метка ушла из неё наружу — null (вызывающий пробует плоскими)
  const inner = protect('A\\C[3]x\\N[1]y\\C[0]z', { pairs: true });
  assert.strictEqual(restore('A <c i="0">x<x i="1"/>y</c>z', inner.codes, inner.pairs), 'A \\C[3]x \\N[1]y\\C[0] z', 'метка внутри пары остаётся внутри');
  assert.strictEqual(restore('A <c i="0">xy</c><x i="1"/>z', inner.codes, inner.pairs), null, 'метка вышла наружу');
  assert.strictEqual(restore('A <c i="0"></c><x i="1"/>z', inner.codes, inner.pairs), null, 'пустая пара');
  assert.strictEqual(restore('A <x i="1"/>z', inner.codes, inner.pairs), null, 'пара потерялась');
  assert.strictEqual(restore('A <c i="0">x<x i="1"/></c> <c i="0">y</c>', inner.codes, inner.pairs), null, 'пара повторилась');
  assert.strictEqual(restore('<c i="5">x</c>', inner.codes, inner.pairs), null, 'чужая пара');
  // Незакрытый цвет, пара без текста и имя из кода — не пары: остаются плоскими метками
  assert.deepStrictEqual(protect('\\C[3]あ', { pairs: true }).pairs, {});
  assert.deepStrictEqual(protect('\\C[3]\\I[5]\\C[0]あ', { pairs: true }).pairs, {});
  assert.deepStrictEqual(protect('\\n<\\N[1]>あ', { pairs: true }).pairs, {}, 'имя героя из игры — код, а не текст');
  // Сверка кодов при импорте: имя в окне имени в счёт не идёт, закрывающий код — идёт
  assert.deepStrictEqual(codeSet('\\n<アリス>やあ'), codeSet('\\n<Alice>Hi'));
  assert.notDeepStrictEqual(codeSet('\\C[3]あ\\C[0]'), codeSet('\\C[3]a'));

  // В службе: пара — с первой попытки; не вышла (служба вернула пустую пару) — второй раз плоскими метками; не вышло и так — failed
  const { svc, db, root } = await p2Env(t);
  p2Game(root, { lines: ['これは\\C[3]ヒールリング\\C[0]を装備した。', '\\n<アリス>こんにちは。', '\\C[2]炎\\C[0]の魔法。', '\\C[5]赤\\C[0]'] });
  const asked = [];
  svc.engines = { deepl: async (texts) => { asked.push(texts.slice()); return texts.map((x) => {
    if (x.includes('<c i="0">ヒールリング</c>')) return 'This is <c i="0"></c> equipped.';                      // пустая пара
    if (x.startsWith('<x i="0"/>アリス')) return x;                                                                      // плоская попытка — как есть
    if (x.includes('<c i="0">アリス</c>')) return '<c i="0">Alice</c>Hello.';
    if (x.includes('炎')) return 'A magic of fire.';                                                                    // метки потерялись и так, и так
    if (x.includes('<c i="0">赤</c>')) return '<c i="0">Red</c>';
    return `[EN] ${x}`;
  }); } };
  await svc.setLang('G', 'en');
  await svc.running;
  const got = Object.fromEntries((await db.all("SELECT src, text, origin FROM translations WHERE lang = 'en'")).map((r) => [r.src, [r.text, r.origin]]));
  assert.deepStrictEqual(got['\\n<アリス>こんにちは。'], ['\\n<Alice>Hello.', 'machine'], 'имя в окне имени переведено');
  assert.deepStrictEqual(got['\\C[5]赤\\C[0]'], ['\\C[5]Red\\C[0]', 'machine']);
  assert.strictEqual(got['これは\\C[3]ヒールリング\\C[0]を装備した。'][0], '[EN] これは\\C[3]ヒールリング\\C[0]を装備した。', 'пустая пара — строка ушла ещё раз плоскими метками');
  assert.ok(asked.flat().some((x) => x.includes('<x i="0"/>ヒールリング<x i="1"/>')), 'второй раз — две плоские метки вместо пары');
  assert.strictEqual(got['\\C[2]炎\\C[0]の魔法。'][1], 'failed', 'не вышло и плоскими — оригинал, отметка failed');
  assert.strictEqual((await svc.status('G')).failed, 1);

  // Импорт: \n<アリス> против \n<Alice> — тот же набор кодов; потерянный закрывающий код — нет
  const res = await svc.importFile('G', 'en', JSON.stringify({ '\\n<アリス>こんにちは。': '\\n<Alice>Hi.', '\\C[5]赤\\C[0]': '\\C[5]Red' }));
  assert.deepStrictEqual([res.pairs, res.matched], [2, 1]);
});

test('перевод: слова игры первыми по видам, подсказка context только у них; отказ на context — дальше без неё', async (t) => {
  const { svc, db, root } = await p2Env(t);
  svc.parallel = 1;                                 // запросы по одному: считаем, сколько раз отказали на подсказку
  p2Game(root, { actors: ['クレア'], enemies: ['オーク'], skills: ['ヒール'], lines: ['こんにちは。', 'さようなら。'] });
  const run = async (engine) => {
    await db.exec("DELETE FROM translations; DELETE FROM game_translation; DELETE FROM terms");
    svc.version++;                                  // запись мимо сервиса — словарь перечитать (status его уже прочитал)
    const calls = [];
    svc.engines = { deepl: async (texts, lang, key, opts) => { calls.push([texts.slice(), opts || null]); return engine(texts, opts); } };
    svc.glossaries = { create: async () => 'g1', remove: async () => {} };
    await svc.setLang('G', 'en');
    await svc.running;
    return calls;
  };
  // Перевод — без японского: с глоссарием японское в ответе — повод спросить ещё раз без него
  const calls = await run((texts) => texts.map((x) => ({ クレア: 'Claire', オーク: 'Orc', ヒール: 'Heal' }[x] || `[EN] ${x.replace(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]+/gu, 'ja')}`)));
  assert.deepStrictEqual(calls.slice(0, 3).map(([x, o]) => [x, o?.context]), [
    [['クレア'], 'Names of characters in a Japanese fantasy RPG'],
    [['オーク'], 'Names of enemies and monsters in a Japanese fantasy RPG'],
    [['ヒール'], 'Names of skills and spells in a Japanese fantasy RPG'],
  ], 'слова — первыми, каждый вид отдельной пачкой со своей подсказкой');
  const rest = calls.slice(3);
  assert.ok(rest.length && rest.every(([x, o]) => !/^Names of/.test(o?.context || '') && o?.glossary === 'g1' && x.every((s) => /[ぁ-ん]/.test(s))), 'остальные строки — с глоссарием, подсказка — не о словах');
  const pinned = await db.all("SELECT game, src, text, kind, origin FROM terms WHERE lang = 'en' ORDER BY src");
  assert.deepStrictEqual(pinned.map((r) => [r.game, r.src, r.text, r.kind, r.origin]),
    [['G', 'オーク', 'Orc', 'enemy', 'auto'], ['G', 'クレア', 'Claire', 'name', 'auto'], ['G', 'ヒール', 'Heal', 'skill', 'auto']], 'первый перевод слова закреплён');
  assert.strictEqual((await svc.status('G')).state, 'done');

  // DeepL не принял context — первая пачка повторяется без него, дальше подсказки нет, перевод доходит до конца
  const bad = await run((texts, opts) => {
    if (opts?.context) throw new Error('DeepL ответил 400');
    return texts.map((x) => `[EN] ${x}`);
  });
  assert.strictEqual(bad.filter(([, o]) => o?.context).length, 1, 'на подсказку отказали один раз — больше её не шлём');
  assert.deepStrictEqual(bad.map(([, o]) => !!o?.context).slice(0, 2), [true, false]);
  assert.strictEqual((await svc.status('G')).state, 'done');
  assert.strictEqual((await svc.status('G')).failed, 0);
});

test('глоссарий DeepL: слова игры, в том числе защищённые имена, и обращения по стилю игры; одной буквы и кодов в нём нет', async (t) => {
  const { svc, db, root } = await p2Env(t);
  // アリス и ボブ стоят в скрипте (защищены), говорящий «ア» — одна буква, \C[2]ボブ — с кодом
  const data = p2Game(root, { actors: ['アリス', 'ボブ', 'クレア'], lines: ['こんにちは。'] });
  const map = JSON.parse(fs.readFileSync(path.join(data, 'Map001.json'), 'utf8'));
  map.events[1].pages[0].list.unshift({ code: 101, indent: 0, parameters: ['', 0, 0, 2, 'ア'] },
    { code: 355, indent: 0, parameters: ["if ($gameActors.actor(1).name() === 'アリス' || n === 'ボブ') {}"] });
  fs.writeFileSync(path.join(data, 'Map001.json'), JSON.stringify(map));
  const names = { アリス: 'Алиса', ボブ: 'Боб', クレア: 'Клэр' };
  const made = [];
  svc.engines = { deepl: async (texts) => texts.map((x) => names[x] || `[RU] ${x}`) };
  svc.glossaries = { create: async (key, source, target, entries) => { made.push(Object.fromEntries(entries)); return 'g1'; }, remove: async () => {} };
  await svc.setLang('G', 'ru');
  await svc.running;
  assert.strictEqual((await svc.status('G')).state, 'done');
  const g = made[0];
  assert.deepStrictEqual([g['アリス'], g['ボブ'], g['クレア']], ['Алиса', 'Боб', 'Клэр'], 'защищённые имена — тоже в глоссарии');
  assert.deepStrictEqual([g['アリスちゃん'], g['アリスさん'], g['アリス様']], ['Алиса', 'Алиса', 'Алиса'], 'ru по умолчанию: обращение убрано, пола нет — просто имя');
  assert.ok(Object.keys(g).every((k) => [...k].length >= 2 && !/[\t\r\n\\<>]/.test(k + g[k])), 'одной буквы и кодов нет: ' + Object.keys(g).join(' '));

  // Пол героини — «госпожа», стиль «оставлять» — суффикс; делает хранилище слов, глоссарий берёт его сочетания
  const text = await svc.gameText('G');
  made.length = 0;
  await svc.words.set('G', 'ru', { src: 'アリス', text: 'Алиса', scope: 'game', gender: 'f', kind: 'name' });
  await svc.makeGlossary('G', text, 'ru', 'ja');
  assert.deepStrictEqual([made[0]['アリス様'], made[0]['アリスさま'], made[0]['アリスちゃん']], ['госпожа Алиса', 'госпожа Алиса', 'Алиса']);
  await db.run("UPDATE game_translation SET style = '{\"honorifics\":\"keep\"}' WHERE id = 'G'");
  made.length = 0;
  await svc.makeGlossary('G', text, 'ru', 'ja');
  assert.deepStrictEqual([made[0]['アリスちゃん'], made[0]['ボブさん'], made[0]['アリス様']], ['Алиса-тян', 'Боб-сан', 'Алиса-сама']);
});

test('перевод: строки без японского не уходят службе, латинское слово от трёх букв — уходит; не японская игра — всё как раньше', async (t) => {
  const { needsService } = require('../src/services/translate.js');
  // «あ» одна — вздох: её переводит своя таблица звуков, а «か» — буква, ей нужна служба
  assert.deepStrictEqual(['♪', '１２３', 'OK', '\\C[2]\\I[5]', 'Game Over', 'か', 'Quest', 'あ'].map((s) => needsService(s, 'ja')), [false, false, false, false, true, true, true, false]);
  assert.strictEqual(needsService('OK', null), true, 'английская игра — шлём всё');
  const { svc, db, root } = await p2Env(t);
  p2Game(root, { lines: ['こんにちは。', '♪', '１２３', 'OK', 'Game Over', '\\V[3]', 'さようなら。', 'もう一度。', 'はじめまして。', 'ありがとう。'] });
  const sent = [];
  svc.engines = { deepl: async (texts) => { sent.push(...texts); return texts.map((x) => `[EN] ${x}`); } };
  svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  await svc.setLang('G', 'en');
  await svc.running;
  assert.ok(sent.includes('Game Over') && sent.includes('こんにちは。'));
  assert.ok(!sent.some((x) => ['♪', '１２３', 'OK', '\\V[3]'].includes(x)), 'число, значок и «OK» службе не нужны: ' + JSON.stringify(sent));
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.done, st.failed], ['done', st.total, 0], 'такие строки считаются сделанными');
  assert.strictEqual((await db.get("SELECT COUNT(*) AS n FROM translations WHERE src IN ('♪', 'OK')")).n, 0);
  // Английская игра: «OK» уходит
  const eng = await p2Env(t);
  p2Game(eng.root, { lines: ['Hello there.', 'OK', 'Good bye.'] });
  const sent2 = [];
  eng.svc.engines = { deepl: async (texts) => { sent2.push(...texts); return texts.map((x) => `[DE] ${x}`); } };
  await eng.svc.setLang('G', 'de');
  await eng.svc.running;
  assert.ok(sent2.includes('OK'), 'в английской игре нет японского — строки не отсеиваем');
});

test('перевод: на экране — сервер копит присланное игрой (отсев: уже в игре, в словаре, не нужно службе), владелец смотрит, считает цену, принимает и отклоняет; принятое — слово экрана и в ответе игре', async (t) => {
  const { svc, db, root } = await p2Env(t);
  p2Game(root, { lines: ['こんにちは。', 'さようなら。'], actors: ['アリス'] });
  svc.engines = { deepl: async (texts) => texts.map((x) => `[EN] ${x}`) };
  svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  assert.deepStrictEqual(await svc.screenAdd('G', ['所持金：5']), { words: {}, wait: false }, 'перевод выключен — ничего');
  await svc.setLang('G', 'en');
  await svc.running;
  const log = [];
  t.mock.method(console, 'log', (m) => log.push(String(m)));
  // Числа — %n (даже если игра прислала с числом), «こんにちは。» уже в тексте игры, «1日» — один знак, «OK» — латиница
  const got = await svc.screenAdd('G', ['所持金：500', '所持金：%1', '残り３日', 'こんにちは。', '5日', 'OK', 12, 'x\ny', '未訳の言葉'], 1000);
  assert.deepStrictEqual(got, { words: { 'こんにちは。': '[EN] こんにちは。' }, wait: false }, 'то, что уже переведено, — в ответ');
  assert.deepStrictEqual((await svc.screenList('G')).lines.map((x) => [x.src, x.n]).sort(), [['未訳の言葉', 1], ['残り%1日', 1], ['所持金：%1', 1]].sort(), 'число — %n; две записи одной строки в запросе — одна');
  assert.ok(log.some((m) => /на экране — .*fresh 3/.test(m)), `счётчик причин: ${log.join(' | ')}`);
  assert.strictEqual((await svc.status('G')).screen, 3);
  // Цена выбранного совпадает с «перевести заново» тех же строк после приёма
  const pick = ['未訳の言葉', '所持金：%1'];
  const before = await svc.estimate('G', 'en');
  const price = await svc.screenEstimate('G', pick);
  assert.deepStrictEqual([price.todo, price.chars], [2, '未訳の言葉'.length + '所持金：%1'.length], JSON.stringify(price));
  assert.strictEqual((await svc.estimate('G', 'en')).todo, before.todo, 'пока не приняли — игра прежняя');
  await svc.screenSkip('G', ['残り%1日']);
  assert.ok(!(await svc.screenList('G')).lines.some((x) => x.src === '残り%1日'));
  assert.strictEqual((await svc.screenAdd('G', ['残り２日'])).words['残り%1日'], undefined);
  assert.ok(!(await svc.screenList('G')).lines.some((x) => x.src === '残り%1日'), 'не переводить — больше не принимается');
  const sent = [];
  svc.engines = { deepl: async (texts) => { sent.push(...texts); return texts.map((x) => `[EN] ${x}`); } };
  await svc.screenAccept('G', pick);
  await svc.running;
  // Шаблон служба получает с образцом числа вместо «%1» (как у шаблонов из кода плагинов), числа в ответе возвращаются метками
  assert.deepStrictEqual(sent.map((x) => x.replace(/\d+/, '%1')).sort(), [...pick].sort(), 'службе ушло ровно выбранное');
  assert.ok(!(await svc.screenList('G')).lines.some((x) => pick.includes(x.src)), 'принятое ушло из списка');
  // Слово экрана: в словаре перевода, в displayDict (mimikin-tl.json) и в ответе игре
  const dict = await svc.displayDict('G');
  assert.strictEqual(dict.words['未訳の言葉'], '[EN] 未訳の言葉');
  assert.strictEqual(dict.words['所持金：%1'], '[EN] 所持金：%1');
  assert.deepStrictEqual(await svc.screenAdd('G', []), { words: { '未訳の言葉': '[EN] 未訳の言葉', '所持金：%1': '[EN] 所持金：%1' }, wait: false });
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.done, st.total], ['done', st.total, st.total]);
  assert.strictEqual(st.screen, undefined, 'список разобран — плашки нет');
  assert.strictEqual((await db.get("SELECT COUNT(*) AS n FROM translations WHERE src = '未訳の言葉'")).n, 1);
  // Выбрать то, чего нет в списке, нельзя
  await assert.rejects(svc.screenAccept('G', ['чужая строка']), /Нужен список строк/);
  // Потолок списка: самые давние забываются
  const many = Array.from({ length: 40 }, (_, i) => `語彙${'あいうえおかきくけこ'[i % 10]}${'さしすせそたちつてと'[Math.floor(i / 10)]}`);
  for (let k = 0; k < 8; k++) await svc.screenAdd('G', many.map((x) => `${x}${'ぬねのはひふへ'[k]}`), 2000 + k);
  assert.strictEqual((await svc.screenList('G')).lines.length, 300);
  // При переполнении уходят одиночные и давние, а повторявшаяся строка остаётся даже среди потока новых
  await svc.screenAdd('G', ['大事な言葉一'], 100000);
  await svc.screenAdd('G', ['大事な言葉一'], 100001);
  for (let k = 0; k < 8; k++) await svc.screenAdd('G', many.map((x) => `${x}${'ぬねのはひふへ'[k]}む`), 200000 + k);
  const left = (await svc.screenList('G')).lines;
  assert.strictEqual(left.length, 300);
  assert.deepStrictEqual(left.find((x) => x.src === '大事な言葉一')?.n, 2, 'строка, что приходила не раз, не вытеснена потоком новых');
});

test('перевод: английский выпуск → English — службе только строки с буквой не латиницей; ru и de, японские игры — как раньше', async (t) => {
  const { needsService } = require('../src/services/translate.js');
  const eng = ['Hello there.', 'OK', "Don't go", '\\C[2]Quest\\C[0]', 'Café ♥', 'Ça va, señor Müller ß', '１２３', 'Btn_Skipon|300|200'];
  assert.deepStrictEqual(eng.map((s) => needsService(s, null, undefined, 'en')), eng.map(() => false), 'латиница, акценты, знаки и ключи — не остаток');
  const foreign = ['你好，旅行者。', 'Hello 你好', 'こんにちは', 'Привет', '한국어', '\\C[2]勇者\\C[0]'];
  assert.deepStrictEqual(foreign.map((s) => needsService(s, null, undefined, 'en')), foreign.map(() => true));
  for (const lang of ['de', 'ru', undefined]) assert.deepStrictEqual(eng.slice(0, 5).map((s) => needsService(s, null, undefined, lang)), [true, true, true, true, true], `${lang}: английское переводят`);
  assert.strictEqual(needsService('Game Over', 'ja', undefined, 'en'), true, 'японская игра — как раньше');
  assert.strictEqual(needsService('OK', 'ja', undefined, 'en'), false);
  // Игра: 22 английские реплики (письмо — английское) и одна китайская
  const lines = [...Array.from({ length: 22 }, (_, i) => [`You are not alone here, number ${i}.`]), ['你好，旅行者。'], ['Good bye.']];
  const { svc, db, root } = await p2Env(t);
  p2Game(root, { events: lines });
  const sent = [];
  svc.engines = { deepl: async (texts) => { sent.push(...texts); return texts.map((x) => `[EN] ${x}`); } };
  svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  const est = await svc.estimate('G', 'en');
  assert.deepStrictEqual([est.todo, est.chars], [1, '你好，旅行者。'.length], JSON.stringify(est));
  await svc.setLang('G', 'en');
  await svc.running;
  assert.deepStrictEqual(sent, ['你好，旅行者。'], 'английские строки службе не уходят');
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.done, st.total, st.failed, st.legacy || 0], ['done', st.total, st.total, 0, 0]);
  assert.strictEqual((await db.get("SELECT COUNT(*) AS n FROM translations WHERE src LIKE 'You are%'")).n, 0);
  // Тот же английский выпуск на немецкий — уходит всё
  const de = await p2Env(t);
  p2Game(de.root, { events: lines });
  const sentDe = [];
  de.svc.engines = { deepl: async (texts) => { sentDe.push(...texts); return texts.map((x) => `[DE] ${x}`); } };
  de.svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  assert.ok((await de.svc.estimate('G', 'de')).todo > 20);
  await de.svc.setLang('G', 'de');
  await de.svc.running;
  assert.ok(sentDe.includes('Good bye.') && sentDe.includes('You are not alone here, number 3.') && sentDe.includes('你好，旅行者。'));
});

test('перевод: английская игра — слова меню по английскому слову набора поверх машинного («Guard» → «Защита»), HP и SP как есть, свой перевод главнее; японская — как раньше', async (t) => {
  const { enTerm, loadPacks } = require('../src/utils/terms.js');
  // Индекс по en: одно en с разными переводами на языке — ключа нет
  const packs = [{ id: 'p', title: {}, unchecked: [], terms: [{ ja: '攻撃', en: 'Attack', ru: 'Атака' }, { ja: '攻撃力', en: 'Attack', ru: 'Атака' },
    { ja: '守る', en: 'Defend', ru: 'Защита' }, { ja: '守備', en: 'Defend', ru: 'Оборона' }]}];
  assert.deepStrictEqual([enTerm('Attack', 'ru', { packs }), enTerm(' attack ', 'ru', { packs }), enTerm('Defend', 'ru', { packs }), enTerm('Attack', 'en', { packs })],
    ['Атака', 'Атака', undefined, undefined]);
  assert.strictEqual(enTerm('Attack', 'ru', { packs, overrides: new Map([['攻撃', 'Удар']]) }), 'Удар', 'правка слова для всех игр главнее набора');
  assert.ok(loadPacks().length, 'встроенные наборы есть');
  const sys = (basic, commands) => ({ gameTitle: 'Game', currencyUnit: 'G', elements: [''], skillTypes: [''], weaponTypes: [''], armorTypes: [''], equipTypes: [''],
    terms: { basic, commands, params: [], messages: {} }, switches: [''], variables: [''] });
  // Реплики из одного слова набора («Hit», «Escape», «Talk») и сокращение в реплике — не меню: перевод по смыслу не трогаем
  const lines = [...Array.from({ length: 22 }, (_, i) => [`You are not alone here, number ${i}.`]), ['Hit'], ['Escape'], ['Talk'], ['MP']];
  const { svc, db, root } = await p2Env(t);
  p2Game(root, { events: lines, system: sys(['Level', 'Lv', 'HP', 'HP', 'SP', 'SP', 'TP', 'TP', 'Experience', 'EXP'], ['Fight', 'Flee', 'Attack', 'Guard', 'Items', 'Save', 'Options', 'To Title']) });
  await tr(db, 'ru', [['HP', 'Мобильный телефон'], ['SP', 'ОС'], ['TP', 'Шина'], ['Guard', 'гвардия'], ['To Title', 'Заглавие'], ['Options', 'Своё', 'import'],
    ['Hit', 'Попал!'], ['Escape', 'Беги!']]);
  const text = await svc.gameText('G');
  assert.strictEqual(text.source, null, 'английская игра');
  await svc.applyTerms(text.all, 'ru', text);
  const rows = Object.fromEntries((await db.all("SELECT src, text, origin FROM translations WHERE lang = 'ru'")).map((r) => [r.src, [r.text, r.origin]]));
  assert.deepStrictEqual(rows.Guard, ['Защита', 'glossary']);
  assert.deepStrictEqual(rows['To Title'], ['В главное меню', 'glossary']);
  assert.deepStrictEqual(rows.Attack, ['Атака', 'glossary']);
  assert.deepStrictEqual([rows.HP, rows.SP, rows.TP, rows.EXP], [['HP', 'glossary'], ['SP', 'glossary'], ['TP', 'glossary'], ['EXP', 'glossary']], 'сокращения из System — как есть');
  assert.deepStrictEqual(rows.Options, ['Своё', 'import'], 'свой перевод не трогаем');
  assert.deepStrictEqual([rows.Hit, rows.Escape, rows.Talk, rows.MP], [['Попал!', 'machine'], ['Беги!', 'machine'], undefined, undefined], 'реплика из слова набора — не меню');
  const dict = await svc.dictionary('G', 'ru', { fresh: true });
  assert.deepStrictEqual([dict.get('Guard'), dict.get('HP'), dict.get('SP')], ['Защита', 'HP', 'SP']);
  // Японская игра: английское слово в ней не трогаем — по en только у английского оригинала
  const ja = await p2Env(t);
  p2Game(ja.root, { lines: ['こんにちは。'], system: sys(['レベル', 'Lv', 'HP', 'HP', 'SP', 'SP', 'TP', 'TP', '経験値', 'EXP'], ['戦う', 'Guard']) });
  await tr(ja.db, 'ru', [['Guard', 'гвардия'], ['SP', 'ОС']]);
  const jt = await ja.svc.gameText('G');
  assert.strictEqual(jt.source, 'ja');
  await ja.svc.applyTerms(jt.all, 'ru', jt);
  const jrows = Object.fromEntries((await ja.db.all("SELECT src, text FROM translations WHERE lang = 'ru'")).map((r) => [r.src, r.text]));
  assert.deepStrictEqual([jrows.Guard, jrows.SP, jrows['戦う']], ['гвардия', 'ОС', 'Сражаться']);
});

test('перевод: подпись на картинке английской игры — слово меню переводом слова игры (攻撃 → как «Attack», 防御 → как «Guard»); прочие — службе с пометкой «картинка» и словами меню игры', async (t) => {
  const sys = { gameTitle: 'Game', currencyUnit: 'G', elements: [''], skillTypes: ['', 'True Self -Echo-'], weaponTypes: [''], armorTypes: [''], equipTypes: [''],
    terms: { basic: ['Level', 'Lv', 'HP', 'HP', 'SP', 'SP', 'TP', 'TP', 'Experience', 'EXP'], commands: ['Fight', 'Flee', 'Attack', 'Guard', 'Items'], params: [], messages: {} },
    switches: [''], variables: [''] };
  const lines = Array.from({ length: 22 }, (_, i) => [`You are not alone here, number ${i}.`]);
  const { svc, db, root } = await p2Env(t);
  p2Game(root, { events: lines, system: sys });
  const labels = [{ text: '攻撃' }, { text: '防御' }, { text: '真我-シンガ-' }].map((l, i) => ({ ...l, x: 20, y: 560 + i * 36, w: 60, h: 30 }));
  svc.pictures = { forGame: async () => [{ path: 'img/pictures/yajirusi', labels }] };
  await tr(db, 'ru', [['True Self -Echo-', 'Истинное Я — Атман —'], ['Attack', 'Удар', 'import'], ['Guard', 'гвардия']]);
  const calls = [];
  svc.engines = { deepl: async (texts, lang, key, opts) => {
    calls.push([texts.slice(), opts || null]);
    return texts.map((x) => (x === '真我-シンガ-' && /True Self -Echo- = Истинное Я — Атман —/.test(opts?.context || '') ? 'Истинное Я — Атман —' : `[RU] ${x}`));
  } };
  svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  await svc.setLang('G', 'ru');
  await svc.running;
  const pic = calls.find(([texts]) => texts.includes('真我-シンガ-'));
  assert.ok(pic, 'подпись не из набора — службе');
  assert.match(pic[1].context, /^Short label drawn on a game picture/);
  assert.match(pic[1].context, /Attack = Удар; Guard = Защита/, 'слова меню игры — с переводом');
  assert.ok(!calls.some(([texts]) => texts.includes('攻撃') || texts.includes('防御')), 'слова меню на картинке — без службы');
  const { words } = await svc.displayDict('G');
  assert.deepStrictEqual([words['攻撃'], words['防御'], words['真我-シンガ-']], ['Удар', 'Защита', 'Истинное Я — Атман —']);
  // Свой перевод подписи — главнее
  await tr(db, 'ru', [['攻撃', 'Бей', 'import']]);
  svc.version++;
  assert.strictEqual((await svc.displayDict('G')).words['攻撃'], 'Бей');
  // Японская игра — подпись переводится как есть, без подмены словом игры
  const ja = await p2Env(t);
  p2Game(ja.root, { lines: ['こんにちは。'], system: { ...sys, terms: { ...sys.terms, commands: ['戦う', '逃げる', '攻撃', '防御'] }, skillTypes: ['', '真我'] } });
  ja.svc.pictures = svc.pictures;
  const jt = await ja.svc.gameText('G');
  assert.ok(jt.source === 'ja' && jt.pictureTexts.includes('攻撃'));
  assert.deepStrictEqual([...(await ja.svc.pictureWords(jt, new Map([['Attack', 'Удар']]), 'ru'))], []);
  assert.strictEqual(jt.notes.lines.get('真我-シンガ-').menu, undefined, 'японской игре слова меню в подсказке не нужны');
});

test('перевод: игра на французском или немецком → English переводится вся (не «уже английская»); английская — только остатки', async (t) => {
  const games = {
    fr: Array.from({ length: 22 }, (_, i) => [`Vous n'êtes pas seul ici, numéro ${i}, mon ami.`]),
    de: Array.from({ length: 22 }, (_, i) => [`Du bist hier nicht allein, Nummer ${i}, mein Freund.`]),
  };
  for (const [name, events] of Object.entries(games)) {
    const { svc, root } = await p2Env(t);
    p2Game(root, { events: [...events, ['你好，旅行者。']] });
    const sent = [];
    svc.engines = { deepl: async (texts) => { sent.push(...texts); return texts.map((x) => `[EN] ${x}`); } };
    svc.glossaries = { create: async () => 'g1', remove: async () => {} };
    assert.ok((await svc.estimate('G', 'en')).todo > 20, `${name}: цена — вся игра`);
    await svc.setLang('G', 'en');
    await svc.running;
    assert.ok(sent.length > 20 && sent.some((x) => /seul|allein/.test(x)), `${name}: уходит всё: ${sent.length}`);
  }
  // Мало строк — язык не определить: как раньше, всё службе
  const { svc, root } = await p2Env(t);
  p2Game(root, { lines: ['Hello there.', 'Good bye.'] });
  assert.ok((await svc.estimate('G', 'en')).todo >= 2, 'Hello there. и Good bye. — службе');
});

test('перевод: английский выпуск → English — реплика с одной чужой строкой уходит целиком; по ходу игры письмо «zh», карты — по языку', async (t) => {
  const { svc, root } = await p2Env(t);
  const filler = Array.from({ length: 22 }, (_, i) => [`This is the plain line ${i}.`]);
  const data = p2Game(root, { events: filler });
  // Реплика из четырёх строк в одном окне сообщения (101 + 401): мягкие границы — единица «реплика целиком»
  const map = JSON.parse(fs.readFileSync(path.join(data, 'Map001.json'), 'utf8'));
  map.events[1].pages[0].list = [...wholeMsg(['(Welcome, traveler,', 'take this sword,', '你好，旅行者,', 'and farewell)']), ...map.events[1].pages[0].list];
  fs.writeFileSync(path.join(data, 'Map001.json'), JSON.stringify(map));
  const sent = [];
  svc.engines = { deepl: async (texts) => { sent.push(...texts); return texts.map((x) => `[EN] ${x}`); } };
  svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  await svc.setLang('G', 'en');
  await svc.running;
  assert.strictEqual(sent.length, 1, JSON.stringify(sent));
  for (const l of ['Welcome, traveler,', 'take this sword,', '你好，旅行者,', 'and farewell)']) assert.ok(sent[0].includes(l), `${l} — в реплике целиком: ${sent[0]}`);
  // По ходу игры: оригинал английский, ждут только остатки — клиент узнаёт их по иероглифам
  await svc.storeMode('G', 'play');
  assert.deepStrictEqual(await svc.playOf('G'), { mode: 'play', src: 'zh' });
  // Список карт с текстом зависит от языка: у английской игры на English карта с остатком одна, на немецкий — те же карты с текстом
  const text = await svc.gameText('G');
  const en = svc.textMapsOf(text, 'en');
  const de = svc.textMapsOf(text, 'de');
  assert.deepStrictEqual(en, ['Map001']);
  assert.strictEqual(svc.textMapsOf(text, 'en'), en, 'список по языку запоминается');
  assert.ok(de.length >= en.length);
  const clean = await p2Env(t);
  p2Game(clean.root, { events: filler });
  const ct = await clean.svc.gameText('G');
  assert.deepStrictEqual([clean.svc.textMapsOf(ct, 'en'), clean.svc.textMapsOf(ct, 'de')], [[], ['Map001']], 'без остатков карт с текстом для English нет, для немецкого есть');
});

test('перевод: слово не из строк — отдельно и без context в таблицу строк, закреплено auto; во второй раз службе не уходит', async (t) => {
  const { svc, db, root } = await p2Env(t);
  // ヴェルディア — катакана в шести строках двух событий: слово игры, но не строка
  p2Game(root, { events: [
    ['ヴェルディアの町へようこそ。', 'ここはヴェルディアだ。', 'ヴェルディアは広い。'],
    ['ヴェルディアに行こう。', 'ヴェルディアの夜。', 'ヴェルディアを守る。'],
  ] });
  const calls = [];
  svc.engines = { deepl: async (texts, lang, key, opts) => { calls.push([texts.slice(), opts || null]); return texts.map((x) => (x === 'ヴェルディア' ? 'Veldia' : `[EN] ${x}`)); } };
  svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  const made = [];
  svc.glossaries.create = async (key, source, target, entries) => { made.push(Object.fromEntries(entries)); return 'g1'; };
  await svc.setLang('G', 'en');
  await svc.running;
  const word = calls.filter(([x]) => x.includes('ヴェルディア'));
  assert.deepStrictEqual(word.map(([x, o]) => [x, o?.context]), [[['ヴェルディア'], 'Game terms and stats in a Japanese fantasy RPG']], 'слово — отдельной пачкой, один раз');
  assert.strictEqual((await db.get("SELECT COUNT(*) AS n FROM translations WHERE src = 'ヴェルディア'")).n, 0, 'строки у слова нет — в таблицу строк оно не пишется');
  assert.deepStrictEqual(await db.get("SELECT text, kind, origin FROM terms WHERE src = 'ヴェルディア' AND lang = 'en'"), { text: 'Veldia', kind: 'word', origin: 'auto' });
  assert.ok(!(made[0] || {})['ヴェルディア'], 'в глоссарии только имена: слово игры — нет');
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.done === st.total], ['done', true], 'слово не из строки в счёт перевода не входит');

  // Во второй раз (всё заново) слово уже закреплено — службе не уходит
  calls.length = 0;
  await svc.redo('G');
  await svc.running;
  assert.ok(calls.length && !calls.some(([x]) => x.includes('ヴェルディア')), 'закреплённое слово не отправляется: ' + JSON.stringify(calls.map(([x]) => x)));
  // «Не закреплять»: слово, отклонённое человеком, не уходит и без закрепления
  await db.exec("DELETE FROM terms; DELETE FROM translations");
  await db.run("INSERT INTO terms (game, lang, src, text, kind, origin) VALUES ('G', 'en', 'ヴェルディア', '', 'word', 'user')");
  calls.length = 0;
  await svc.redo('G');
  await svc.running;
  assert.ok(calls.length && !calls.some(([x]) => x.includes('ヴェルディア')), 'отклонённое слово не отправляется');
});

test('перевод: слово не из строк службе повторно не шлётся (пустой ответ, перевод равен оригиналу); estimate его считает; «перевести заново» пробует снова', async (t) => {
  const { svc, db, root } = await p2Env(t);
  // Слова не из строк — катакана из реплик (≥5 строк в ≥2 событиях)
  const ev = ['ヴェルディア', 'ガルド'].flatMap((w) => ['の街だ。', 'に着いた。', 'は遠い。', 'へ行く。', 'の王。'].map((x) => w + x));
  p2Game(root, { events: [ev, ev] });
  const calls = [];
  let n = 0;
  // В переведённых строках слова нет — засев голосованием его не закрепит, значит, дело в отметке failed
  svc.engines = { deepl: async (texts, lang, key, opts) => { calls.push(texts.slice()); return texts.map((x) => (x === 'ヴェルディア' ? '' : x === 'ガルド' ? 'ガルド' : `t${n++}`)); } };
  svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  const text = await svc.gameText('G');
  const loose = text.terms.map((c) => c.src).filter((s) => !text.all.includes(s));
  assert.ok(loose.includes('ヴェルディア') && loose.includes('ガルド'), JSON.stringify(text.terms));
  // До перевода цена включает и слова, и строки
  const before = await svc.estimate('G', 'en');
  assert.strictEqual(before.todo, text.all.filter((s) => s !== 'G').length + loose.length, '«G» (знак валюты) службе не нужна');
  await svc.setLang('G', 'en');
  await svc.running;
  assert.strictEqual((await svc.status('G')).state, 'done');
  assert.ok(calls.flat().includes('ヴェルディア') && calls.flat().includes('ガルド'), 'в первый раз слова ушли в службу');
  assert.strictEqual((await svc.status('G')).failed, 0, 'слово не из строк в счёт строк не идёт');
  assert.strictEqual((await db.get("SELECT origin FROM translations WHERE src = 'ヴェルディア' AND lang = 'en'")).origin, 'failed', 'пустой ответ — отметка failed');
  const pin = await db.get("SELECT text, origin FROM terms WHERE src = 'ガルド' AND lang = 'en'");
  assert.deepStrictEqual([pin.text, pin.origin], ['ガルド', 'auto'], 'перевод равен оригиналу — закреплён');
  // Второй запуск ничего не шлёт, цена — ноль
  calls.length = 0;
  svc.enqueue('G', 'en');
  await svc.running;
  assert.deepStrictEqual(calls, [], 'второй запуск: ни слов, ни строк');
  assert.strictEqual((await svc.estimate('G', 'en')).todo, 0);
  // «Перевести заново» всю игру: слово с пустым ответом пробуем ещё раз, закреплённое не шлётся
  svc.enqueue('G', 'en', 'all');
  await svc.running;
  assert.ok(calls.flat().includes('ヴェルディア') && !calls.flat().includes('ガルド'), JSON.stringify(calls));
  // «Перевести заново» выбранных строк слов не трогает
  calls.length = 0;
  assert.strictEqual((await svc.estimate('G', 'en', ['ヴェルディアの街だ。'])).todo, 1);
});

test('перевод: имя, место и враг, которых служба не тронула, не закрепляются; «заново» выбранных строк слов не шлёт', async (t) => {
  const { svc, db, root } = await p2Env(t);
  const ev = ['ヴェルディア', 'ガルド'].flatMap((w) => ['の街だ。', 'に着いた。', 'は遠い。', 'へ行く。', 'の王。'].map((x) => w + x));
  p2Game(root, { events: [ev, ev] });
  const text = await svc.gameText('G');
  text.terms.find((c) => c.src === 'ヴェルディア').kind = 'place';
  text.terms.find((c) => c.src === 'ガルド').kind = 'item';
  const calls = [];
  svc.engines = { deepl: async (texts) => { calls.push(texts.slice()); return texts.map((x) => (x === 'ヴェルディア' || x === 'ガルド' ? x : `[EN] ${x}`)); } };
  svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  await svc.setLang('G', 'en');
  await svc.running;
  assert.ok(calls.flat().includes('ヴェルディア'));
  const pins = Object.fromEntries((await db.all("SELECT src, text FROM terms WHERE lang = 'en'")).map((r) => [r.src, r.text]));
  assert.strictEqual(pins['ヴェルディア'], undefined, 'место, оставшееся японским, — не перевод');
  assert.strictEqual(pins['ガルド'], 'ガルド', 'катакана-предмет, равная оригиналу, закрепляется как раньше');
  // Место не закреплено, но отмечено failed: обычный запуск его снова не шлёт (знаки платные)
  assert.strictEqual((await db.get("SELECT origin FROM translations WHERE src = 'ヴェルディア' AND lang = 'en'"))?.origin, 'failed');
  calls.length = 0;
  svc.enqueue('G', 'en');
  await svc.running;
  assert.deepStrictEqual(calls, [], 'второй обычный запуск ничего не шлёт');
  // «Заново» части строк слов не шлёт, и цена с этим согласна
  svc.enqueue('G', 'en', ['ヴェルディアの街だ。']);
  await svc.running;
  assert.ok(calls.length && !calls.flat().includes('ヴェルディア'), JSON.stringify(calls));
  assert.strictEqual((await svc.estimate('G', 'en', ['ヴェルディアの街だ。'])).todo, 1);
});

test('перевод: отказ на context отключает подсказку только при настоящем отказе (400/403), не при таймауте, 429 и 5xx', async (t) => {
  for (const [msg, off] of [['The operation was aborted due to timeout', false], ['DeepL ответил 429', false], ['DeepL ответил 503', false], ['DeepL ответил 400', true], ['DeepL ответил 403', true]]) {
    const { svc, db, root } = await p2Env(t);
    svc.parallel = 1;                               // по одному: повтор — следующий запрос
    p2Game(root, { actors: ['クレア'], enemies: ['オーク'], lines: ['こんにちは。'] });
    const calls = [];
    let failed = 0;
    svc.engines = { deepl: async (texts, lang, key, opts) => {
      calls.push([texts.slice(), opts?.context || '']);
      if (opts?.context && failed < 1) { failed++; throw new Error(msg); }
      return texts.map((x) => `[EN] ${x}`);
    } };
    svc.glossaries = { create: async () => 'g1', remove: async () => {} };
    await svc.setLang('G', 'en');
    await svc.running;
    assert.strictEqual((await svc.status('G')).state, 'done', msg);
    const words = calls.filter(([x]) => x.includes('クレア') || x.includes('オーク'));
    // Первая попытка (отказ) и повтор: при ошибке не про подсказку повтор идёт с ней, при отказе — без неё
    assert.strictEqual(words[1][1] !== '', !off, `${msg}: повтор ${off ? 'без' : 'с'} подсказки`);
    const enemy = words.find(([x]) => x.includes('オーク'));
    assert.strictEqual(enemy[1] !== '', !off, `${msg}: следующий вид слов ${off ? 'без' : 'с'} подсказки`);
  }
});

test('перевод: DeepL отказал (400) на запрос с подсказкой, а без подсказки тоже отказ — причина в тексте: подсказки остаются на всю игру', async (t) => {
  const { svc, root } = await p2Env(t);
  p2Game(root, { actors: ['クレア'], enemies: ['オーク'], lines: ['こんにちは。'] });
  const calls = [];
  let bad = 2;           // первый запрос (слово クレア) не принят дважды: с подсказкой и без неё
  svc.engines = { deepl: async (texts, lang, key, opts) => {
    calls.push([texts.slice(), opts?.context || '']);
    if (texts.includes('クレア') && bad-- > 0) throw new Error('DeepL ответил 400');
    return texts.map((x) => `[EN] ${x}`);
  } };
  svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  await svc.setLang('G', 'en');
  await svc.running;
  assert.strictEqual((await svc.status('G')).state, 'done');
  const claire = calls.filter(([x]) => x.includes('クレア'));
  assert.deepStrictEqual(claire.map(([, c]) => c !== ''), [true, false, true], 'с подсказкой — отказ, без неё — отказ, повтор — снова с подсказкой');
  const enemy = calls.find(([x]) => x.includes('オーク'));
  assert.ok(enemy[1], 'следующий вид слов — с подсказкой');
});
}

// --- «Слова игры»: хранение, применение, проверки (services/termstore.js, utils/tlcheck.js) ---

const tr = (db, lang, rows, origin = 'machine') => Promise.all(rows.map(([src, text, o]) => db.run('INSERT OR REPLACE INTO translations (src, lang, text, engine, origin, at) VALUES (?, ?, ?, ?, ?, 1)', [src, lang, text, 'test', o || origin])));

test('перевод: подпись с \C[9]имя\C[0]: не теряет имя — потерянный текст узнаётся, звук без кодов не в счёт', () => {
  const { lostText } = require('../src/utils/gametext.js');
  assert.strictEqual(lostText('\\C[9]アルベルト\\C[0]:', '\\C[9]\\C[0]:'), true);
  assert.strictEqual(lostText('\\C[3]\\V[41]\\C[0]を\\C[9]\\V[23]\\C[0]個', '\\C[3]\\V[41]\\C[0]\\C[9], \\V[23], \\C[0]'), true);
  assert.strictEqual(lostText('\\C[9]アルベルト\\C[0]:', '\\C[9]Albert\\C[0]:'), false);
  assert.strictEqual(lostText('………っ♪', '………♪'), false, 'без кодов');
  assert.strictEqual(lostText('\\C[2]！\\C[0]', '\\C[2]!\\C[0]'), false, 'в оригинале и так нет букв');
});

test('перевод: сохранённая подпись без имени («\\C[9]\\C[0]:») не отдаётся, строка идёт в перевод заново; свой перевод не трогаем', async (t) => {
  const { svc, db, root } = await wordsService(t);
  tlGame(root);
  const text = await svc.gameText('G');
  ['\\C[6]船員\\C[0]:', '\\C[7]門番\\C[0]:'].forEach((s) => text.all.push(s));
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'en', 'done')");
  await tr(db, 'en', [['\\C[6]船員\\C[0]:', '\\C[6]\\C[0]:'], ['\\C[7]門番\\C[0]:', '\\C[7]\\C[0]:', 'import']]);
  const dict = await svc.dictionary('G', 'en', { fresh: true });
  assert.ok(![...dict.values()].includes('\\C[6]\\C[0]:'), 'машинная битая строка не показывается');
  assert.strictEqual(dict.get('\\C[7]門番\\C[0]:'), '\\C[7]\\C[0]:', 'свой перевод владельца остаётся как есть');
  assert.strictEqual((await db.get("SELECT text FROM translations WHERE src = ?", ['\\C[6]船員\\C[0]:'])).text, '\\C[6]\\C[0]:', 'в базе ничего не стёрто');
});

test('слова игры: словарь — свой перевод > правка игры > для всех > библиотека > набор > закреплённое > машинный; другая игра не задета; без terms как раньше', async (t) => {
  const pack = { id: 'neutral', title: {}, unchecked: [], terms: [{ ja: 'アリス', kind: 'name', match: 'word', en: 'PackAlice' }] };
  const { svc, db, root } = await wordsService(t);
  tlGame(root);
  const text = await svc.gameText('G');
  const at = (s) => text.all.push(s);
  ['【アリス】', '\\C[9]アリス\\C[0]:', 'アリスちゃん'].forEach(at);
  text.terms = [{ src: 'アリス', kind: 'name' }];
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'en', 'done')");
  await tr(db, 'en', [['アリス', 'Alice'], ['【アリス】', '[]'], ['\\C[9]アリス\\C[0]:', '\\C[9]\\C[0]:']]);
  const word = async (id = 'G') => (await svc.words.resolve(id, 'en', text, await svc.dictionary(id, 'en', { fresh: true }))).get('アリス');
  const line = async (s, id = 'G') => (await svc.dictionary(id, 'en', { fresh: true })).get(s);

  // Машинный: слово — перевод самой строки; подпись с пустой парой собирается из слова
  assert.deepStrictEqual([(await word()).text, (await word()).from], ['Alice', 'machine']);
  assert.strictEqual(await line('\\C[9]アリス\\C[0]:'), '\\C[9]Alice\\C[0]:', 'имя возвращается в метки цвета');
  assert.strictEqual(await line('【アリス】'), '【Alice】');
  assert.strictEqual(await line('アリスちゃん'), 'Alice-chan', 'по умолчанию английский оставляет обращения');
  svc.version++;
  const built = await svc.builtOf('G', 'en');
  assert.ok(built.has('【アリス】') && !built.has('アリス'), 'собранные строки отмечены, само слово не изменилось');

  // Закреплённое главнее машинного
  await db.run("INSERT INTO terms (game, lang, src, text, kind, origin) VALUES ('G', 'en', 'アリス', 'Alissa', 'name', 'auto')");
  svc.version++;
  assert.deepStrictEqual([(await word()).text, (await word()).from], ['Alissa', 'auto']);
  assert.strictEqual(await line('【アリス】'), '【Alissa】');
  assert.strictEqual(await line('アリス'), 'Alissa', 'слово, закреплённое иначе, меняет и свою строку');
  // Набор главнее закреплённого, библиотека — набора
  svc.termPacks = [pack];
  svc.version++;
  assert.deepStrictEqual([(await word()).text, (await word()).from, (await word()).pack], ['PackAlice', 'pack', 'neutral']);
  svc.terms.overrides = async () => new Map([['アリス', 'LibAlice']]);
  svc.version++;
  assert.strictEqual((await word()).text, 'LibAlice');
  // Правка для всех игр — главнее библиотеки, для этой игры — главнее правки для всех
  await db.run("INSERT INTO terms (game, lang, src, text, kind, origin) VALUES ('', 'en', 'アリス', 'AllAlice', 'name', 'user')");
  svc.version++;
  assert.deepStrictEqual([(await word()).text, (await word()).from], ['AllAlice', 'all']);
  await db.run("INSERT INTO terms (game, lang, src, text, kind, origin) VALUES ('G', 'en', 'アリス', 'GameAlice', 'name', 'user') ON CONFLICT(game, lang, src) DO UPDATE SET text = excluded.text, origin = 'user'");
  svc.version++;
  assert.deepStrictEqual([(await word()).text, (await word()).from], ['GameAlice', 'game']);
  assert.strictEqual(await line('\\C[9]アリス\\C[0]:'), '\\C[9]GameAlice\\C[0]:');
  // Другая игра той же библиотеки: правка игры G её не касается, правка для всех — да
  assert.deepStrictEqual([(await word('H')).text, (await word('H')).from], ['AllAlice', 'all']);
  // «Не закреплять» для этой игры бьёт и правку для всех, и набор, и библиотеку: слово уходит из словаря игры G, у H остаётся
  await db.run("UPDATE terms SET text = '' WHERE game = 'G' AND lang = 'en' AND src = 'アリス'");
  svc.version++;
  assert.strictEqual(await word(), undefined, 'отклонённое слово не держим');
  assert.strictEqual((await word('H')).text, 'AllAlice');
  await db.run("UPDATE terms SET text = 'GameAlice' WHERE game = 'G' AND lang = 'en' AND src = 'アリス'");
  svc.version++;
  // Свой перевод строки (import) главнее всего
  await tr(db, 'en', [['【アリス】', 'Мой вариант']], 'import');
  svc.version++;
  assert.strictEqual(await line('【アリス】'), 'Мой вариант');
  assert.ok(!(await svc.builtOf('G', 'en')).has('【アリス】'), 'свою строку собранной не считаем');

  // Старая база без таблицы слов: слов игры нет, словарь прежний, ничего не падает
  const old = await wordsService(t, { terms: false });
  tlGame(old.root);
  const oldText = await old.svc.gameText('G');
  oldText.terms = [{ src: 'アリス', kind: 'name' }];
  await tr(old.db, 'en', [['アリス', 'Alice']]);
  const dict = await old.svc.dictionary('G', 'en', { fresh: true });
  assert.strictEqual(dict.get('アリス'), 'Alice');
  assert.strictEqual((await old.svc.words.resolve('G', 'en', oldText, dict)).get('アリス').from, 'machine');
});

test('слова игры: свой перевод строки (import) главнее закрепления и правки; строки и глоссарий DeepL берут его', async (t) => {
  const { svc, db, root } = await wordsService(t);
  tlGame(root);
  const text = await svc.gameText('G');
  text.all.push('【アリス】');
  text.terms = [{ src: 'アリス', kind: 'name' }];
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'ru', 'done')");
  await db.run("INSERT INTO terms (game, lang, src, text, kind, origin) VALUES ('G', 'ru', 'アリス', 'Алиса', 'name', 'auto')");
  const made = [];
  svc.glossaries = { create: async (key, source, target, entries) => { made.push(entries); return 'g1'; }, remove: async () => {} };
  const word = async () => (await svc.words.resolve('G', 'ru', text, await svc.dictionary('G', 'ru', { fresh: true }))).get('アリス');
  const line = async () => (await svc.dictionary('G', 'ru', { fresh: true })).get('【アリス】');
  assert.deepStrictEqual([(await word()).text, (await word()).from, await line()], ['Алиса', 'auto', '【Алиса】']);

  // Загрузили свой перевод строки アリス — он главнее закреплённого: слово, сборка строк и глоссарий меняются
  await tr(db, 'ru', [['アリス', 'Элис']], 'import');
  svc.version++;
  assert.deepStrictEqual([(await word()).text, (await word()).from, await line()], ['Элис', 'own', '【Элис】']);
  const entries = async () => { made.length = 0; await svc.makeGlossary('G', text, 'ru', 'ja'); return Object.fromEntries(made[0]); };
  const g1 = await entries();
  assert.strictEqual(g1['アリス'], 'Элис');
  assert.ok(Object.entries(g1).filter(([k]) => k.startsWith('アリス')).every(([, v]) => v.startsWith('Элис')), JSON.stringify(g1));
  // Правка для игры главнее закреплённого, но не своего перевода строки
  await db.run("INSERT INTO terms (game, lang, src, text, kind, origin) VALUES ('G', 'ru', 'アリス', 'Алисса', 'name', 'user') ON CONFLICT(game, lang, src) DO UPDATE SET text = excluded.text, origin = 'user'");
  svc.version++;
  assert.deepStrictEqual([(await word()).text, (await word()).from], ['Элис', 'own']);
  // Своего перевода нет — правка игры снова главнее закреплённого
  await db.run("DELETE FROM translations WHERE src = 'アリス'");
  svc.version++;
  assert.deepStrictEqual([(await word()).text, (await word()).from, await line()], ['Алисса', 'game', '【Алисса】']);
  assert.strictEqual((await entries())['アリス'], 'Алисса');
});

test('слова игры: изменить слово — сборка сразу, прежний вариант бесплатно (en; ru при той же основе), остальное с ценой; import не тронут', async (t) => {
  const { svc, db, root, changed } = await wordsService(t);
  tlGame(root);
  const text = await svc.gameText('G');
  const lines = ['\\C[9]アリス\\C[0]:', 'アリスは笑った。', 'アリスに会った。', 'アリスの剣は重い。', 'アリスです。'];
  text.all.push(...lines);
  text.terms = [{ src: 'アリス', kind: 'name' }];
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'en', 'done')");
  await tr(db, 'en', [['アリス', 'Adina'], ['アリスは笑った。', 'Adina laughed.'], ['アリスに会った。', 'I met Adina.'], ['アリスの剣は重い。', 'The sword is heavy.'], ['\\C[9]アリス\\C[0]:', '\\C[9]\\C[0]:']]);
  await tr(db, 'en', [['アリスです。', 'Adina here.']], 'import');
  svc.version++;

  const res = await svc.words.apply('G', 'en', { src: 'アリス', text: 'Amina', scope: 'game' });
  assert.strictEqual(res.changed, 2, 'сразу поменялись слово и подпись с цветом: ' + JSON.stringify(res));
  assert.strictEqual(res.swapped, 2, 'прежний вариант заменён в двух машинных строках бесплатно');
  assert.deepStrictEqual([res.rest, res.lines], [1, ['アリスの剣は重い。']], 'строка без имени — в список на новый перевод');
  assert.deepStrictEqual(res.estimate, { todo: 1, chars: 'アリスの剣は重い。'.length, engine: '', left: null }, 'цена только строк из списка');
  assert.ok(res.shared && changed.includes('G'));
  const rows = Object.fromEntries((await db.all("SELECT src, text, origin FROM translations WHERE lang = 'en'")).map((r) => [r.src, [r.text, r.origin]]));
  assert.deepStrictEqual(rows['アリスは笑った。'], ['Amina laughed.', 'machine']);
  assert.deepStrictEqual(rows['アリスに会った。'], ['I met Amina.', 'machine']);
  assert.deepStrictEqual(rows['アリスです。'], ['Adina here.', 'import'], 'свой перевод не тронут');
  const dict = await svc.dictionary('G', 'en', { fresh: true });
  assert.strictEqual(dict.get('\\C[9]アリス\\C[0]:'), '\\C[9]Amina\\C[0]:');
  const saved = await db.get("SELECT text, origin, prev FROM terms WHERE game = 'G' AND src = 'アリス'");
  assert.deepStrictEqual({ ...saved }, { text: 'Amina', origin: 'user', prev: 'Adina' });
  // Второй раз то же слово — менять нечего
  const again = await svc.words.apply('G', 'en', { src: 'アリス', text: 'Amina', scope: 'game' });
  assert.deepStrictEqual([again.changed, again.swapped, again.rest], [0, 0, 1]);

  // Русский: та же основа (Алиса → Амина) заменяется бесплатно в любом падеже, другое склонение — в список
  await db.run("UPDATE game_translation SET lang = 'ru' WHERE id = 'G'");
  await tr(db, 'ru', [['アリス', 'Алиса'], ['アリスは笑った。', 'Алиса смеётся.'], ['アリスに会った。', 'Я видел Алису.']]);
  svc.version++;
  const ru = await svc.words.apply('G', 'ru', { src: 'アリス', text: 'Амина', scope: 'game' });
  assert.deepStrictEqual([ru.swapped, ru.rest], [2, 0]);
  assert.strictEqual((await db.get("SELECT text FROM translations WHERE src = 'アリスに会った。' AND lang = 'ru'")).text, 'Я видел Амину.');
  const other = await svc.words.apply('G', 'ru', { src: 'アリス', text: 'Лис', scope: 'game' });
  assert.deepStrictEqual([other.swapped, other.rest], [0, 2], 'другое склонение — не подмена, а список с ценой');

  // «Вернуть»: правка снимается, закреплённое возвращается
  await svc.words.apply('G', 'ru', { src: 'アリス', revert: true });
  const back = await svc.words.resolve('G', 'ru', text, await svc.dictionary('G', 'ru', { fresh: true }));
  assert.deepStrictEqual([back.get('アリス').from, back.get('アリス').text], ['auto', 'Алиса'], 'после двух правок — исходное закрепление, не промежуточная правка');
  await assert.rejects(svc.words.set('G', 'ru', { src: 'アリス', text: 'a\nb' }), /одна строка/);
  await assert.rejects(svc.words.set('G', 'xx', { src: 'アリス', text: 'a' }), /Такого языка/);
});

test('слова игры: список — другие написания слова и прежний вариант для окна', async (t) => {
  const { svc, db, root } = await wordsService(t);
  tlGame(root);
  const text = await svc.gameText('G');
  const phrases = [['ヴェルディアは街だ。', 'Veldia is a city.'], ['ヴェルディアへ行く。', 'We go to Veldia.'], ['ヴェルディアから戻る。', 'Back from Veldia.'],
    ['ヴェルディアの王。', 'King of Werdia.'], ['ヴェルディアの城。', 'The Werdia castle.'], ['もう一度。', 'Once more.'], ['さようなら。', 'Farewell.']];
  text.all.push(...phrases.map(([s]) => s));
  text.terms = [{ src: 'ヴェルディア', kind: 'place' }];
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'en', 'done')");
  await tr(db, 'en', [...phrases, ['ヴェルディア', 'Veldia']]);
  svc.version++;
  const x = (await svc.words.list('G', {})).items.find((y) => y.src === 'ヴェルディア');
  assert.deepStrictEqual(x.others, [{ text: 'Werdia', n: 2 }], 'Werdia в двух строках — другое написание, сам Veldia в список не входит');
  assert.strictEqual(x.prev, '');
  assert.strictEqual(x.differ, 2);
});

test('слова игры: стиль обращений и пол — сборка по keep/drop, 様 по полу', async (t) => {
  const { svc, db, root } = await wordsService(t);
  tlGame(root);
  const text = await svc.gameText('G');
  text.all.push('アリスちゃん', 'アリス様');
  text.terms = [{ src: 'アリス', kind: 'name' }];
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'ru', 'done')");
  await tr(db, 'ru', [['アリス', 'Алиса']]);
  const line = async (s) => (await svc.dictionary('G', 'ru', { fresh: true })).get(s);
  assert.strictEqual(await line('アリスちゃん'), 'Алиса', 'русский по умолчанию убирает обращение');
  assert.deepStrictEqual(await svc.words.setStyle('G', { honorifics: 'keep' }), { honorifics: 'keep', custom: true });
  assert.strictEqual(await line('アリスちゃん'), 'Алиса-тян');
  await svc.words.setStyle('G', { honorifics: 'drop' });
  await svc.words.apply('G', 'ru', { src: 'アリス', gender: 'f' });
  assert.strictEqual(await line('アリス様'), 'госпожа Алиса', '様 при drop — по полу');
  assert.strictEqual((await db.get("SELECT origin, gender, text FROM terms WHERE game = 'G'")).origin, 'auto', 'только пол — слово остаётся закреплённым, а не правкой');
  await assert.rejects(svc.words.setStyle('G', { honorifics: 'x' }), /keep или drop/);
});

test('слова игры: пол для всех игр действует в сборке; правка для всех игр заменяет правку этой игры', async (t) => {
  const { svc, db, root } = await wordsService(t);
  tlGame(root);
  const text = await svc.gameText('G');
  text.all.push('アリス様');
  text.terms = [{ src: 'アリス', kind: 'name' }];
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'ru', 'done')");
  await tr(db, 'ru', [['アリス', 'Алиса']]);
  await svc.words.setStyle('G', { honorifics: 'drop' });
  const line = async () => (await svc.dictionary('G', 'ru', { fresh: true })).get('アリス様');
  await svc.words.set('G', 'ru', { src: 'アリス', text: 'Алиса', scope: 'all', gender: 'f', kind: 'name' });
  assert.strictEqual(await line(), 'госпожа Алиса', 'пол, заданный для всех игр, не терялся: build читал его только из строки игры');
  // Правка для игры, поверх — для всех игр: правка игры стирается, действует общая
  await svc.words.set('G', 'ru', { src: 'アリス', text: 'Элис', scope: 'game', kind: 'name' });
  await svc.words.set('G', 'ru', { src: 'アリス', text: 'Лиса', scope: 'all', kind: 'name' });
  assert.deepStrictEqual({ ...await db.get("SELECT text, origin FROM terms WHERE game = 'G'") }, { text: '', origin: 'gone' }, 'правка игры — только след снятия');
  assert.strictEqual(await line(), 'госпожа Лиса');
});

test('слова игры: готовая игра — засев голосованием, службе ничего; «Перевести заново» и estimate слова не берут', async (t) => {
  const { svc, db, root } = await wordsService(t);
  tlGame(root);
  const text = await svc.gameText('G');
  const sent = [];
  svc.send = async (...a) => { sent.push(a); throw new Error('служба не нужна'); };
  const phrases = [['ヴェルディアは街だ。', 'Veldia is a city.'], ['ヴェルディアへ行く。', 'We go to Veldia.'], ['ヴェルディアから戻る。', 'Back from Veldia.'], ['ヴェルディアの王。', 'King of Werdia.']];
  text.all.push(...phrases.map(([s]) => s), '【アリス】', 'アリスは笑った。');
  text.terms = [{ src: 'ヴェルディア', kind: 'word' }, { src: 'アリス', kind: 'name' }];
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'en', 'done')");
  await tr(db, 'en', [...phrases, ['アリス', 'Alice'], ['【アリス】', '[]'], ['アリスは笑った。', 'Alice laughed.']]);
  svc.version++;
  const dict = await svc.dictionary('G', 'en', { fresh: true });
  assert.strictEqual(await svc.words.seed('G', 'en', text, dict), 2);
  const pins = Object.fromEntries((await db.all("SELECT src, text, origin FROM terms WHERE game = 'G'")).map((r) => [r.src, [r.text, r.origin]]));
  assert.deepStrictEqual(pins, { 'ヴェルディア': ['Veldia', 'auto'], 'アリス': ['Alice', 'auto'] }, 'строка-слово — её перевод, остальное — голосованием по строкам');
  assert.strictEqual(await svc.words.seed('G', 'en', text, dict), 0, 'второй раз ничего не пишет');
  assert.deepStrictEqual(sent, [], 'службе ничего не ушло');
  // Окно: слова, строки и расхождения — «Werdia» в одной строке из четырёх
  const list = await svc.words.list('G', {});
  const veldia = list.items.find((x) => x.src === 'ヴェルディア');
  assert.deepStrictEqual([veldia.text, veldia.from, veldia.lines, veldia.differ], ['Veldia', 'auto', 4, 1]);
  assert.deepStrictEqual((await svc.words.list('G', { differ: true })).items.map((x) => x.src), ['ヴェルディア']);
  assert.deepStrictEqual((await svc.words.list('G', { q: 'alice' })).items.map((x) => x.src), ['アリス']);
  // Собранная строка («【アリス】») — не «машинная»: «Перевести заново» и оценка её не берут
  const again = await svc.redoSet(text.all, 'en', 'all', 'G');
  assert.ok(!again.has('【アリス】') && again.has('アリスは笑った。'));
  const items = (await svc.lines('G', 'アリス')).items;
  assert.strictEqual(items.find((x) => x.src === '【アリス】').origin, 'word');
  assert.strictEqual(items.find((x) => x.src === 'アリスは笑った。').origin, 'machine');
  assert.ok(!(await svc.redoSet(text.all, 'en', ['【アリス】'], 'G')).has('【アリス】'));
});

test('проверка перевода: spelling с «Исправить», term по основе, lost, long; только машинный перевод', async (t) => {
  const { svc, db, root } = await wordsService(t);
  const { data } = tlGame(root);
  const items = JSON.parse(fs.readFileSync(path.join(data, 'Items.json'), 'utf8'));
  items.push({ id: 3, name: '伝説の勇者が使った非常に長い名前の剣', description: '', note: '' });
  fs.writeFileSync(path.join(data, 'Items.json'), JSON.stringify(items));
  const text = await svc.gameText('G');
  const phrases = ['アリスは笑った。', 'アリスの話。', 'エリクサーを飲んだ。', 'エリクサーは高い。', '\\C[3]エリクサー\\C[0]を飲む', '\\C[3]ボブ\\C[0]が来た'];
  text.all.push(...phrases);
  text.terms = [{ src: 'アリス', kind: 'name' }, { src: 'エリクサー', kind: 'word' }, { src: 'ボブ', kind: 'name' }];
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'en', 'done')");
  await db.run("INSERT INTO terms (game, lang, src, text, kind, origin) VALUES ('G', 'en', 'アリス', 'Amina', 'name', 'auto'), ('G', 'en', 'エリクサー', 'Elixir', 'word', 'auto'), ('G', 'en', 'ボブ', 'Bob', 'name', 'auto')");
  await tr(db, 'en', [['アリス', 'Amina'], ['アリスは笑った。', 'Adina laughed.'], ['エリクサーを飲んだ。', 'Drank the potion.'], ['エリクサーは高い。', 'Elixirs are pricey.'],
    ['\\C[3]エリクサー\\C[0]を飲む', '\\C[3]\\C[0] to drink'], ['\\C[3]ボブ\\C[0]が来た', '\\C[3]Bob\\C[0] came'],
    ['伝説の勇者が使った非常に長い名前の剣', 'The Very Long Legendary Sword Once Used By The Hero Of Old']]);
  await tr(db, 'en', [['アリスの話。', 'About Adina.']], 'import');
  svc.version++;
  const { issues } = await svc.issuesOf('G');
  const by = (kind) => issues.filter((x) => x.kind === kind);
  assert.deepStrictEqual(by('spelling').map((x) => [x.src, x.found, x.expected, x.fix]), [['アリスは笑った。', 'Adina', 'Amina', 'Amina laughed.']], 'свой перевод (import) не проверяется');
  assert.deepStrictEqual(by('term').map((x) => [x.src, x.word, x.expected]).sort(), [['\\C[3]エリクサー\\C[0]を飲む', 'エリクサー', 'Elixir'], ['エリクサーを飲んだ。', 'エリクサー', 'Elixir']], '«Elixirs» держит основу «Elixir»');
  assert.deepStrictEqual(by('lost').map((x) => x.src), ['\\C[3]エリクサー\\C[0]を飲む']);
  assert.deepStrictEqual(by('long').map((x) => x.src), ['伝説の勇者が使った非常に長い名前の剣']);
  assert.strictEqual(by('long')[0].file, 'Items');
  // «Исправить» чинит написание в машинной строке
  assert.strictEqual((await svc.fix('G')).fixed >= 1, true);
  assert.strictEqual((await db.get("SELECT text FROM translations WHERE src = 'アリスは笑った。' AND lang = 'en'")).text, 'Amina laughed.');
  assert.strictEqual((await db.get("SELECT text FROM translations WHERE src = 'アリスの話。' AND lang = 'en'")).text, 'About Adina.');
  assert.deepStrictEqual((await svc.check('G')).counts.spelling, undefined);
  // Свой перевод строки и слова вне найденного: проверка молчит
  const { checkTerms } = require('../src/utils/tlcheck.js');
  assert.deepStrictEqual(checkTerms({ strings: ['アリス'], dict: new Map([['アリス', 'Adina']]), entries: [{ src: 'アリス', text: 'Amina', kind: 'name' }], lang: 'en', skip: new Set(['アリス']) }), []);
});

test('слова игры: строка руками — коды как в оригинале; термины для всех игр видны в отчёте настроек', async (t) => {
  const pack = { id: 'neutral', title: { ru: 'Нейтральный' }, unchecked: ['de'], terms: [{ ja: '戦う', kind: 'command', match: 'line', en: 'Fight', ru: 'Бой', check: ['ru'] }] };
  const { svc, db, root } = await wordsService(t, { packs: [pack] });
  tlGame(root);
  await svc.gameText('G');
  await assert.rejects(svc.setLine('G', 'よかった。', 'Хорошо.'), /Перевод не включён/);
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'en', 'done')");
  await assert.rejects(svc.setLine('G', '\\N[1]、こんにちは！\\!元気？', 'Hello!'), (e) => e.status === 400 && e.reason === 'tl-codes');
  await assert.rejects(svc.setLine('G', 'нет такой строки', 'x'), /нет/);
  assert.deepStrictEqual(await svc.setLine('G', '\\N[1]、こんにちは！\\!元気？', '\\N[1], hello!\\! How are you?'), { src: '\\N[1]、こんにちは！\\!元気？', text: '\\N[1], hello!\\! How are you?' });
  assert.strictEqual((await db.get("SELECT origin FROM translations WHERE src LIKE '%こんにちは%'")).origin, 'import');
  await svc.words.set('', 'en', { src: '戦う', scope: 'all', text: 'Combat' });
  const rep = await svc.termsReport();
  const cell = rep.packs[0].terms[0];
  assert.deepStrictEqual([rep.packs[0].id, rep.packs[0].unchecked, cell.en, cell.ru], ['neutral', ['de'], { text: 'Combat', own: true }, { text: 'Бой', check: true }]);
  assert.strictEqual(rep.terms.find((x) => x.ja === '戦う').en.own, true);
  await svc.words.set('', 'en', { src: '戦う', scope: 'all', revert: true });
  assert.strictEqual((await svc.termsReport()).packs[0].terms[0].en.text, 'Fight');
});

// --- Перевод: звуки и чистка ответа (utils/sounds.js, utils/polish.js), наборы слов (data/terms) ---

// --- Перевод: звуки и чистка ответа (utils/sounds.js, utils/polish.js), наборы слов (data/terms) ---
test('перевод: звуки — строка из одних звуков: своя таблица ru/en/de, коды и ♪ на месте; слова и фразы — не звук', () => {
  const { isSoundLine, soundOf } = require('../src/utils/sounds.js');
  // Вздохи, крики, смех и звукоподражания (катаканой — повтор или слово таблицы) из реплик игр — звук
  const sounds = ['\\N<ナオ>うっ…おおおお…', '\\N<トモ>…っ！？？', '\\N<ナツ>…っはぁ…はぁ…！', '\\C[4](うおぉぉぉ…！)', '\\{「ああぁぁぁぁ…」', '「あぁー…」',
    '\\NK[1]ぶくっ、ぷしゅっぷしゅッ♪\\NK[0]', '\\NK[1]ぶくぶく♪♪ぱちぱちぱち♪♪♪\\NK[0]', '\\NK[1]ぽんっ！\\NK[0]', '「あはっ\\I[2]あははっ\\I[2]はっはっ\\I[2]', '　ひえぇぇぇっ\\I[2]」',
    '\\NK[1]ぷしゅうううううッッ♪♪♪♪どきっどきッッ♪♪ぱちぱちッ♪♪♪ぶくぶくぶくぶくぶく\\NK[0]', '「ふぉ゛ッ\\I[1]ふぉッふぉッ…\\I[1]はぁ…ッ…\\I[1]」', 'ドキッ', 'ブクブクッ', 'ふふ♪'];
  for (const l of sounds) assert.ok(isSoundLine(l), `звук: ${l}`);
  // Подпись, ответы, слова из тех же букв, слова катаканой, фразы, строка без звуков — нет
  const words = ['\\C[5]セイベル\\C[0]:', 'はい', 'いいえ…', 'うんうん', 'ハイ！', 'じゃあ…', 'いくぞっ！', 'いったーい…', 'いっぱい…', 'ちくしょーーー！！',
    'ポーション', 'ベッド', 'バッチ', 'ピクニック', 'だいっ…じょうぶっ…', 'でしょ？', '「ちょ、ちょっと待ちなさいよ', 'ありがとう♪', '試合会場', '……！？', '\\V[3]', ''];
  for (const l of words) assert.ok(!isSoundLine(l), `не звук: ${l}`);
  // Таблица: вздох с «っ» — «Ах», бульканье и хлопок — словом, протяжка — чёрточкой или буквой, коды и значки на месте
  assert.deepStrictEqual(['ru', 'en', 'de'].map((l) => soundOf('あっ♪', l)), ['Ах♪', 'Ah♪', 'Ah♪']);
  assert.deepStrictEqual(['ru', 'en'].map((l) => soundOf('\\NK[1]ぶくぶく♪♪ぱちぱちぱち♪♪♪\\NK[0]', l)),
    ['\\NK[1]Буль-буль♪♪ хлоп-хлоп-хлоп♪♪♪\\NK[0]', '\\NK[1]Blub-blub♪♪ clap-clap-clap♪♪♪\\NK[0]']);
  assert.deepStrictEqual(['ru', 'en', 'de'].map((l) => soundOf('ぱちっぱちっ', l)), ['Хлоп-хлоп', 'Clap-clap', 'Klatsch-klatsch']);
  assert.deepStrictEqual(['ru', 'en'].map((l) => soundOf('はぁ', l)), ['Хаа', 'Haa']);
  assert.strictEqual(soundOf('\\N<ナツ>…っはぁ…はぁ…！', 'ru'), '\\N<ナツ>…Хаа… хаа…!', 'после «…» — пробел, «っ» в начале — просто обрыв');
  assert.deepStrictEqual(['ru', 'en', 'de'].map((l) => soundOf('「あぁー…」', l)), ['«А-а-а…»', '"Aaa…"', '„Aaa…“'], 'кавычки — как пишут на языке');
  assert.deepStrictEqual(['ru', 'en'].map((l) => soundOf('んっ', l)), ['М-м', 'Mm']);
  assert.deepStrictEqual(['ru', 'en'].map((l) => soundOf('えっ？', l)), ['Э?', 'Eh?']);
  assert.strictEqual(soundOf('\\C[4](うおぉぉぉ…！)', 'ru'), '\\C[4](Уо-о-о…!)');
  assert.strictEqual(soundOf('\\NK[1]ぶくっ、ぷしゅっぷしゅッ♪\\NK[0]', 'en'), '\\NK[1]Blub, pssh-pssh♪\\NK[0]');
  // Худший сбой замера (280 повторов слога на восемь строк окна) — короткая строка
  const worst = soundOf('\\NK[1]ぷしゅうううううッッ♪♪♪♪どきっどきッッ♪♪ぱちぱちッ♪♪♪ぶくぶくぶくぶくぶく\\NK[0]', 'ru');
  assert.strictEqual(worst, '\\NK[1]Пшш♪♪♪♪ тук-тук♪♪ хлоп-хлоп♪♪♪ буль-буль-буль-буль\\NK[0]');
  // Не звук, чужой язык, от строки ничего не осталось — null: перевод берётся как обычно
  assert.deepStrictEqual([soundOf('こんにちは', 'ru'), soundOf('あっ♪', 'fr'), soundOf('っ', 'ru'), soundOf(null, 'ru')], [null, null, null, null]);
});

test('перевод: звуки — до отправки повтор каны сжат, счётное слово после числа убрано; зацикленный ответ виден', () => {
  const { preclean, looped } = require('../src/utils/sounds.js');
  assert.strictEqual(preclean('ちゅるるるるるッッ♪'), 'ちゅるるッッ♪', 'повтор длиннее двух — до двух, «ッッ» как было');
  assert.strictEqual(preclean('集めた数：\\V[215]匹'), '集めた数：\\V[215]', 'служба писала «животных»');
  assert.strictEqual(preclean('今日の見学者総数\\V[64]/25個'), '今日の見学者総数\\V[64]/25');
  assert.strictEqual(preclean('薬草を３枚、毒消しを2個。'), '薬草を３、毒消しを2。');
  // Счётное слово — часть слова или за ним слово: не трогаем
  for (const s of ['2回目', '３～１２回復する', '150匹仲間になった', '３体以上', '3人で行こう', '\\V[5]体力']) assert.strictEqual(preclean(s), s);
  assert.strictEqual(preclean(undefined), undefined);
  // Зацикленный ответ: слог подряд больше шести раз, или у строки без иероглифов — шире оригинала в 2,5 раза
  assert.strictEqual(looped('ちゅるるるるる', `Чу${'-ру'.repeat(280)}`), true);
  assert.strictEqual(looped('おおおお', 'Оооооооооо'), true);
  assert.strictEqual(looped('んっ……あっ', 'Хм, интересно, что же там такое, правда'), true);
  assert.strictEqual(looped('\\C[3]ぁ\\C[0]', '\\C[3]А\\C[0]'), false, 'коды не в счёт');
  // Честный перевод не зацикленный: иероглифы по длине не судим, кана — по ширине на экране
  assert.strictEqual(looped('試合会場', 'Место проведения матча'), false);
  assert.strictEqual(looped('今日の見学者総数\\V[64]/25個', 'Сегодняшнее общее количество посетителей небольшой выставки \\V[64] / 25 экземпляров'), false);
  assert.strictEqual(looped('おはよう', 'Доброе утро'), false);
  assert.strictEqual(looped('ありがとうございます', 'Большое спасибо'), false);
  assert.strictEqual(looped('ははは', 'Ха-ха-ха'), false);
  // Короткая строка (до шести знаков) по длине не судится: «ほら» → «Here you go!» — перевод, а не цикл
  assert.deepStrictEqual([looped('ほら', 'Here you go!'), looped('え？', 'What? What did you say?'), looped('んっ', 'Хм, интересно, что же там такое')], [false, false, false]);
  assert.strictEqual(looped(null, 'x'), false);
});

test('перевод: чистка — обращения после имени (ru, de — долой, en — одним куском), коды цвета, 【】, звёздочки, кавычки, неверные написания', () => {
  const { polish } = require('../src/utils/polish.js');
  // ru и de убирают суффикс после имени с большой буквы, «я сама» — не обращение; стиль «оставлять» — как есть
  assert.strictEqual(polish('Такую милую, как Полу-чан, Амину-чан и Гарио-сама!', 'ポルルちゃん、虹の村ちゃん、ガリオ様', 'ru'), 'Такую милую, как Полу, Амину и Гарио!');
  assert.strictEqual(polish('Это поле я сама создала!', '私が作った', 'ru'), 'Это поле я сама создала!');
  assert.strictEqual(polish('Амина-чан', '虹の村ちゃん', 'ru', null, { honorifics: 'keep' }), 'Амина-чан');
  assert.strictEqual(polish('Lily-chan ist da', 'リリーちゃんだ', 'de'), 'Lily ist da');
  // Обращения в оригинале нет — «-тан» часть слова или имени игры, не трогаем; убирается только то, что есть в оригинале
  assert.strictEqual(polish('Это Афган-тан, а там Амина-чан', 'アフガンと虹の村ちゃん', 'ru'), 'Это Афган-тан, а там Амина');
  assert.strictEqual(polish('Kara-Tan ist da', 'カラだ', 'de'), 'Kara-Tan ist da');
  assert.strictEqual(polish('Позови Амину-сан', '虹の村サンを呼んで', 'ru'), 'Позови Амину', 'обращение катаканой');
  // en: «Lily-chan» не трогаем; «Mr.» и «Lord» вместо さん и 様 — имя с суффиксом
  assert.strictEqual(polish('Lily-chan is here', 'リリーちゃんだ', 'en'), 'Lily-chan is here');
  const names = new Map([['トルム', 'Torum'], ['ガリオ', 'Gario']]);
  assert.strictEqual(polish('Mr. Torum said that Lord Gario left.', 'トルムさんが、ガリオ様は…', 'en', names), 'Torum-san said that Gario-sama left.');
  assert.strictEqual(polish('Lord Gario left.', 'ガリオは…', 'en', names), 'Lord Gario left.', 'обращения в оригинале нет — титул от службы');
  // тире вне цвета, код посреди слова, пробелы у кодов цвета
  assert.strictEqual(polish('\\C[3]Сила атаки —\\C[0] 40', '\\C[3]攻撃力\\C[0]─45', 'ru'), '\\C[3]Сила атаки\\C[0] — 40');
  assert.strictEqual(polish('сходить \\C[17]к Нами в та\\C[0]верну', '\\C[17]酒場のナミさん\\C[0]から', 'ru'), 'сходить \\C[17]к Нами в таверну\\C[0]');
  assert.strictEqual(polish('\\C[17]Name\\C[0]и', '\\C[17]名\\C[0]と', 'ru'), '\\C[17]Name\\C[0] и', 'слово целое — не хватает пробела');
  assert.strictEqual(polish('если не сложно, \\C[17] не мог бы ты к Нами \\C[0]…?', '「良かったら\\C[17]ナミさん\\C[0]から…？」', 'ru'), 'если не сложно, \\C[17]не мог бы ты к Нами\\C[0]…?');
  assert.strictEqual(polish('\\C[3]Информация \\C[0]— Началось', '\\C[3]情報\\C[0]─オルダン', 'ru'), '\\C[3]Информация\\C[0] — Началось');
  assert.strictEqual(polish('\\C[2]――Глава――\\C[0]', '\\C[2]――第一章――\\C[0]', 'ru'), '\\C[2]――Глава――\\C[0]', 'тире внутри цвета в оригинале — украшение, не трогаем');
  assert.strictEqual(polish('\\C[2] Огонь', '\\C[2] 炎', 'ru'), '\\C[2] Огонь', 'в оригинале пробел за кодом есть — оставляем');
  // 【】 — сколько было в оригинале; скобки кодов не трогаются
  assert.strictEqual(polish('[Магическое снаряжение] Кольцо \\C[3]x\\C[0] [1]', '【魔法装備】指輪\\C[3]x\\C[0]', 'ru'), '【Магическое снаряжение】 Кольцо \\C[3]x\\C[0] [1]');
  // Звёздочки и кавычки вокруг всего ответа — только если их нет в оригинале
  assert.strictEqual(polish('*The Tale of the Silver Bell*', '銀の鐘物語', 'en'), 'The Tale of the Silver Bell');
  assert.strictEqual(polish('*Note*', '*注意*', 'en'), '*Note*');
  assert.strictEqual(polish('\\C[8]"Text here"', '\\C[8]テキスト', 'en'), '\\C[8]Text here');
  assert.strictEqual(polish('«Квота»', '「クオタ」', 'ru'), '«Квота»');
  assert.strictEqual(polish('«Да», — сказал он. «Нет»', 'はい、と彼は言った。いいえ', 'ru'), '«Да», — сказал он. «Нет»', 'кавычки внутри — не вокруг всего');
  // неверное написание службы из набора — верное, окончание и заглавная — как у службы; слова нет в оригинале — не трогаем
  assert.strictEqual(polish('Кольцо из мисрила. Мисриловый шлем.', 'ミスリルの指輪', 'ru'), 'Кольцо из мифрила. Мифриловый шлем.');
  assert.strictEqual(polish('Листок дерева Югдрасиль', '世界樹ユグドラシルの葉', 'ru'), 'Листок дерева Иггдрасиль');
  assert.strictEqual(polish('мисрил', '指輪', 'ru'), 'мисрил');
  const packs = [{ id: 't', terms: [{ ja: '聖水', ru: 'Святая вода', wrong: { ru: { 'святая влаг': 'святая вод' } } }] }];
  assert.strictEqual(polish('Святая влага', '聖水', 'ru', null, { packs }), 'Святая вода', 'наборы — свои у вызывающего');
  assert.deepStrictEqual([polish('', 'あ', 'ru'), polish(null, 'あ', 'ru'), polish('x', null, 'ru')], ['', null, 'x']);
});

test('перевод: чистка — окончание за закрытием цвета остаётся у слова («\\C[3]Меч\\C[0]ом» → «\\C[3]Мечом\\C[0]»), отдельное слово — через пробел', () => {
  const { polish } = require('../src/utils/polish.js');
  const { protect, restore, spaceCodes } = require('../src/utils/gametext.js');
  assert.strictEqual(polish('\\C[3]Меч\\C[0]ом', '\\C[3]剣\\C[0]で', 'ru'), '\\C[3]Мечом\\C[0]');
  assert.strictEqual(polish('«\\C[3]Райан\\C[0]у»', '「\\C[3]ライアン\\C[0]に」', 'ru'), '«\\C[3]Райану\\C[0]»');
  assert.strictEqual(polish('\\C[3]Ryan\\C[0]s Schwert', '\\C[3]ライアン\\C[0]の剣', 'de'), '\\C[3]Ryans\\C[0] Schwert');
  assert.strictEqual(polish('\\C[17]Name\\C[0]и', '\\C[17]名\\C[0]と', 'ru'), '\\C[17]Name\\C[0] и', 'союз — отдельное слово');
  // Одна заглавная в цвете — буквица: слово не рвём пробелом
  assert.strictEqual(polish('\\C[2]H\\C[0]ealth up', '\\C[2]H\\C[0]ealth', 'en'), '\\C[2]H\\C[0]ealth up');
  assert.strictEqual(polish('\\C[2]З\\C[0]доровье', '\\C[2]体\\C[0]力', 'ru'), '\\C[2]З\\C[0]доровье');
  // restore (пара и плоские метки) не ставит пробел перед окончанием — его решает polish; перед словом ставит, как раньше
  const src = '\\C[3]剣\\C[0]で戦う';
  const p = protect(src, { pairs: true });
  assert.strictEqual(polish(restore('сражаться <c i="0">Меч</c>ом', p.codes, p.pairs), src, 'ru'), 'сражаться \\C[3]Мечом\\C[0]');
  assert.strictEqual(restore('<c i="0">меч</c>и щит', p.codes, p.pairs), '\\C[3]меч\\C[0] и щит');
  assert.strictEqual(spaceCodes('сражаться \\C[3]Меч\\C[0]ом'), 'сражаться \\C[3]Меч\\C[0]ом');
  assert.strictEqual(spaceCodes('дочь\\C[0]Сэйбл'), 'дочь \\C[0]Сэйбл');
});

test('перевод: наборы — читаются, записи целы; хвосты MV, меню, 図鑑; шаблон «<предмет>を手に入れた！»', () => {
  const terms = require('../src/utils/terms.js');
  const raw = Object.fromEntries(fs.readdirSync(terms.TERMS_DIR).filter((f) => f.endsWith('.json')).map((f) => [f, JSON.parse(fs.readFileSync(path.join(terms.TERMS_DIR, f), 'utf8'))]));
  const warned = [];
  const packs = terms.loadPacks(terms.TERMS_DIR, (...a) => warned.push(a.join(' ')));
  assert.deepStrictEqual(warned, [], 'все наборы читаются');
  assert.deepStrictEqual(packs.map((p) => p.id), ['rpgmaker', 'jrpg']);
  for (const p of packs) assert.strictEqual(p.terms.length, raw[`${p.id}.json`].terms.length, `${p.id}: ни одна запись не отброшена`);
  for (const p of packs) {
    for (const t of p.terms) {
      const ja = Array.isArray(t.ja) ? t.ja.join(' ') : t.ja;
      for (const l of ['en', 'ru', 'de']) assert.ok(typeof t[l] === 'string' && t[l], `${p.id} ${ja}: ${l}`);
      if (t.pattern) assert.strictEqual((Array.isArray(t.ja) ? t.ja : [t.ja]).every((s) => s.split('%1').length === 2) && ['en', 'ru', 'de'].every((l) => t[l].includes('%1')), true, `шаблон ${ja}`);
      for (const [l, fixes] of Object.entries(t.wrong || {})) {
        for (const [bad, right] of Object.entries(fixes)) assert.ok(bad === bad.toLowerCase() && right && terms.hasTerm(right, t[l], l), `${ja}: ${bad} → ${right}`);
      }
    }
  }
  // хвосты MV, что идут после имени, и их вид MZ с %1
  const line = (s, l) => terms.lineTerm(s, l, { packs });
  assert.deepStrictEqual(['は逃げてしまった。', '%1は逃げてしまった。', 'の攻撃！', 'は身を守っている。', 'は%1を唱えた！'].map((s) => line(s, 'ru')),
    [' сбегает.', '%1 сбегает.', ' атакует!', ' защищается.', ' применяет %1!']);
  assert.deepStrictEqual([line('は様子を見ている。', 'en'), line('%1は%2を唱えた！', 'de')], [' is waiting.', '%1 wirkt %2!']);
  // меню и одно слово на 図鑑
  assert.deepStrictEqual([line('話し掛ける', 'ru'), line('話しかける', 'en'), line('調べる', 'ru'), line('調べる', 'en'), line('図鑑', 'en'), line('図鑑', 'ru')],
    ['Поговорить', 'Talk', 'Осмотреть', 'Examine', 'Encyclopedia', 'Энциклопедия']);
  assert.ok(terms.isMenuTerm('調べる', packs));
  // Шаблон: строка события по слову игры, цвет вокруг слова или всей строки; слово неизвестно или деньги — служба
  const words = new Map([['ポーション', 'Зелье'], ['桜かかし', 'Чучело'], ['トバルカイト', 'Тобалькит']]);
  const find = (w) => words.get(w) ?? line(w, 'ru');
  assert.deepStrictEqual(['ポーションを手に入れた！', '\\C[3]桜かかし\\C[0]を手に入れた！', '\\C[14]トバルカイトを入手した！\\C[0]', '\\I[176]ポーションを手に入れた'].map((s) => terms.compose(s, find, undefined, { packs })),
    ['Получено: Зелье!', 'Получено: \\C[3]Чучело\\C[0]!', '\\C[14]Получено: Тобалькит!\\C[0]', 'Получено: \\I[176]Зелье']);
  assert.deepStrictEqual(['ついに伝説の剣を手に入れた！', '2500\\Gを手に入れた！', 'を手に入れた！'].map((s) => terms.compose(s, find, undefined, { packs })), [null, null, null]);
  assert.strictEqual(terms.compose('ポーションを手に入れた！', find, undefined, { packs: wgPacks() }), null, 'шаблоны — только из наборов с pattern');
});

test('перевод: наборы — стандартное сообщение и хвост MV службе не уходят; «<предмет>を手に入れた！» собирается из слова', async (t) => {
  const terms = require('../src/utils/terms.js');
  const secrets = require('../src/utils/secrets.js');
  const { svc, root } = await wordsService(t, { packs: terms.defaultPacks() });
  secrets.setSavedSecret('deepl', 'k:fx');
  t.after(() => secrets.setSavedSecret('deepl', ''));
  svc.retryMs = 0;
  svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  const data = path.join(root, 'G', 'www', 'data');
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(path.join(root, 'G', 'www', 'js', 'plugins'), { recursive: true });
  fs.writeFileSync(path.join(root, 'G', 'www', 'js', 'plugins.js'), 'var $plugins = [];');
  const w = (name, v) => fs.writeFileSync(path.join(data, `${name}.json`), JSON.stringify(v));
  w('System', { gameTitle: 'ゲーム', currencyUnit: 'G', elements: [''], skillTypes: [''], weaponTypes: [''], armorTypes: [''], equipTypes: [''],
    terms: { basic: [], commands: [], params: [], messages: { actorGain: '%1の%2が %3 増えた！', obtainItem: '%1を手に入れた！' } }, switches: [''], variables: [''] });
  w('Skills', [null, { id: 1, name: '逃走', description: '', message1: 'は逃げてしまった。', message2: '', note: '' }]);
  w('Items', [null, { id: 1, name: 'ポーション', description: '', note: '' }]);
  const page = (lines) => ({ list: [...lines.map((l) => ({ code: 401, indent: 0, parameters: [l] })), { code: 0, indent: 0, parameters: [] }] });
  w('Map001', { displayName: '', note: '', events: [null, { id: 1, name: 'EV1', note: '', pages: [page(['\\C[17]ポーション\\C[0]を手に入れた！'])] },
    { id: 2, name: 'EV2', note: '', pages: [page(['こんにちは。'])] }] });
  const asked = [];
  svc.engines = { deepl: async (texts) => { asked.push(...texts); return texts.map((x) => ({ ポーション: 'Зелье', 逃走: 'Побег' }[x] || `[RU] ${x}`)); } };
  await svc.setLang('G', 'ru');
  await svc.running;
  assert.strictEqual((await svc.status('G')).state, 'done');
  // Строка события ушла в службу один раз: слова в начале прогона ещё не было (её сборка из слова — уже после)
  assert.ok(asked.length && !asked.some((x) => /増えた|逃げてしまった|^<x i="0"\/>を手に入れた/.test(x)), `стандартные строки службе не нужны: ${asked.join(' | ')}`);
  const dict = await svc.dictionary('G', 'ru', { fresh: true });
  assert.deepStrictEqual(['%1の%2が %3 増えた！', '%1を手に入れた！', 'は逃げてしまった。'].map((s) => dict.get(s)), ['%1: %2 растёт на %3!', 'Получено: %1!', ' сбегает.']);
  assert.strictEqual(dict.get('\\C[17]ポーション\\C[0]を手に入れた！'), 'Получено: \\C[17]Зелье\\C[0]!', 'строка события — шаблон набора со словом игры');
  assert.ok((await svc.builtOf('G', 'ru')).has('\\C[17]ポーション\\C[0]を手に入れた！'), 'собрана из слов: «Перевести заново» её не возьмёт');
  assert.ok(dict.get('こんにちは。').startsWith('[RU]'));
});

// --- Слова игры: редкие случаи ---
test('перевод: проверка — неверное написание из набора в прежнем переводе («мисрил») чинится бесплатно', () => {
  const { checkTerms } = require('../src/utils/tlcheck.js');
  const dict = new Map([['ミスリルの剣', 'Меч из мисрила'], ['ミスリルの盾', 'Мифриловый щит']]);
  const issues = checkTerms({ strings: [...dict.keys()], dict, entries: [], lang: 'ru' }).filter((x) => x.kind === 'spelling');
  // Верное написание не трогается; неверное — с правкой и с тем, что на что меняется
  assert.deepStrictEqual(issues.map((x) => [x.src, x.fix, x.found, x.expected]), [
    ['ミスリルの剣', 'Меч из мифрила', 'мисрила', 'мифрила'],
  ]);
  // Слова в оригинале нет — «мисрил» не наш случай; другой язык — своих неверных написаний нет
  assert.deepStrictEqual(checkTerms({ strings: ['魔物が現れた！'], dict: new Map([['魔物が現れた！', 'Появился мисрил!']]), entries: [], lang: 'ru' }), []);
  assert.deepStrictEqual(checkTerms({ strings: ['ミスリルの剣'], dict: new Map([['ミスリルの剣', 'A misril sword']]), entries: [], lang: 'en' }), []);
});

test('слова игры: findTerms на 20 000 строк — быстро (соседние символы по индексу), суррогаты рядом с катаканой', () => {
  const { makeMatcher, findTerms, candidatesOf } = require('../src/utils/terms.js');
  const lines = Array.from({ length: 20000 }, (_, i) => (i % 4 === 0 ? `ゴブリンが${i}体現れた` : `普通の行${i}`));
  const t0 = Date.now();
  const hits = findTerms(lines.join('\n'), makeMatcher(['ゴブリン']));
  assert.strictEqual(hits.length, 5000);
  const pack = { terms: [{ ja: 'ゴブリン', kind: 'word', match: 'word' }] };
  assert.ok(candidatesOf([], { strings: lines, packs: [pack] }).some((c) => c.src === 'ゴブリン'));
  assert.ok(Date.now() - t0 < 2000, `долго: ${Date.now() - t0} мс`);
  // Символ вне BMP перед или после слова — не катакана, слово находится
  assert.deepStrictEqual(findTerms('😀ゴブリン😀', makeMatcher(['ゴブリン'])).map((h) => h.src), ['ゴブリン']);
});

test('проверка перевода: короткое имя не даёт «Исправить» на обычных словах (Rin: «in», «ring»)', () => {
  const { checkTerms } = require('../src/utils/tlcheck.js');
  const run = (t) => checkTerms({ strings: ['リンは来た。'], dict: new Map([['リンは来た。', t]]), entries: [{ src: 'リン', text: 'Rin', kind: 'name' }], lang: 'en' });
  for (const t of ['She was in the room.', 'Her ring.']) {
    const sp = run(t).filter((x) => x.kind === 'spelling');
    assert.ok(sp.every((x) => x.fix === undefined), t);
  }
});

test('слова игры: строка руками с окном имени (\\n<アリス> → \\n<Alice>) принимается; вторая правка слова не теряет исходное закрепление', async (t) => {
  const { svc, db, root } = await wordsService(t);
  tlGame(root);
  const text = await svc.gameText('G');
  text.all.push('\\n<アリス>おはよう');
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'en', 'done')");
  assert.deepStrictEqual(await svc.setLine('G', '\\n<アリス>おはよう', '\\n<Alice>Good morning'), { src: '\\n<アリス>おはよう', text: '\\n<Alice>Good morning' });
  // Было auto Adina → правка Amina → правка Irina: «Вернуть» возвращает Adina
  await db.run("INSERT INTO terms (game, lang, src, text, kind, origin, prev, at) VALUES ('G', 'en', 'アリス', 'Adina', 'name', 'auto', '', 1)");
  await svc.words.set('G', 'en', { src: 'アリス', text: 'Amina' });
  await svc.words.set('G', 'en', { src: 'アリス', text: 'Irina' });
  assert.strictEqual((await db.get("SELECT prev FROM terms WHERE game = 'G' AND src = 'アリス'")).prev, 'Adina');
  await svc.words.set('G', 'en', { src: 'アリス', revert: true });
  const back = await db.get("SELECT text, origin FROM terms WHERE game = 'G' AND src = 'アリス'");
  assert.deepStrictEqual({ ...back }, { text: 'Adina', origin: 'gone' }, 'правка снята: закреплённое осталось, строка — след снятия');
});

test('слова на языке интерфейса: место — целиком или никак (partial: false): «城下町: Inn» не отдаём, тогда сработает английская догадка; у состояния героини имя впереди остаётся', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { uiWords } = require('../src/utils/uiWords.js');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec(`CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
  await db.run(`INSERT INTO translations (src, lang, text) VALUES ('宿屋', 'en', 'Inn'), ('宿屋', 'ru', 'Постоялый двор'), ('森', 'en', 'Forest'),
    ('港町', 'en', 'Port Town')`);
  const list = ['城下町：宿屋', '第1章：森', '港町：宿屋', '宿屋'];
  const half = await uiWords('G', list, { db: () => db });
  assert.strictEqual(half.get('城下町：宿屋').en, '城下町: Inn', 'по умолчанию (состояние героини) — имя впереди как в игре');
  const place = await uiWords('G', list, { db: () => db, partial: false });
  assert.ok(!place.has('城下町：宿屋') && !place.has('第1章：森'), 'голова не переведена — места нет совсем');
  assert.deepStrictEqual(place.get('港町：宿屋'), { en: 'Port Town: Inn' }, 'переведено целиком — годится');
  assert.strictEqual(place.get('宿屋').ru, 'Постоялый двор', 'без головы — как раньше');
  // Места зовут именно так: «Где остановился», подписи сейвов, моменты
  for (const f of ['src/utils/saveprogress.js', 'src/utils/saveCaption.js', 'src/routes/marks.js']) {
    const code = fs.readFileSync(path.join(API, f), 'utf8');
    assert.ok(/await uiWords\(.*partial: false \}\)/.test(code), f);
  }
});

test('слова на языке интерфейса: числа персонажа и место — «Слова игры», переводы строк, наборы, свой словарь; обрамление и имя впереди', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { uiWords, partsOf } = require('../src/utils/uiWords.js');
  const heroine = require('../src/utils/heroineStats.js');
  const { readProgress } = require('../src/utils/saveprogress.js');
  const dbService = require('../src/db/database.js');
  assert.deepStrictEqual(['[月の郵便局]お金', '【村の記録】(128)探索回数', '★お金', '小雪：お金', 'シズクの好感度↓', '回想室'].map(partsOf), [
    { head: '', core: 'お金' }, { head: '', core: '探索回数' }, { head: '', core: 'お金' }, { head: '小雪', core: 'お金' },
    { head: 'シズク', core: '好感度' }, { head: '', core: '回想室' },
  ]);
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec(`CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
  await db.exec(`CREATE TABLE terms (game TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL, src TEXT NOT NULL, text TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'word', origin TEXT NOT NULL DEFAULT 'auto', gender TEXT NOT NULL DEFAULT '', prev TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (game, lang, src))`);
  await db.run(`INSERT INTO translations (src, lang, text, origin) VALUES ('お金', 'en', 'Pocket Money', 'machine'), ('お金', 'ru', 'Мелочь', 'machine'),
    ('回想室', 'ru', 'Комната воспоминаний', 'machine'), ('小雪', 'ru', 'Коюки', 'machine'), ('経験値', 'de', '', 'failed'), ('南区２番街', 'ru', 'Южный район, 2-я улица', 'machine')`);
  await db.run(`INSERT INTO terms (game, lang, src, text) VALUES ('G', 'ru', 'お金', 'Кошелёк'), ('', 'ru', 'お金', 'Деньжата'), ('Other', 'ru', '経験値', 'Чужое'), ('', 'de', '経験値', 'Erfahrung')`);
  const words = await uiWords('G', ['お金', '[月の郵便局]お金', '小雪：お金', '回想室', 'Savings', '謎の数値', '経験値', '南区２番街', '空'],
    { db: () => db, known: { 謎の数値: { en: 'Mystery' } } });
  // Правка «Слов игры» для этой игры сильнее правки для всех и готовой строки; чужой игры — не в счёт; failed — не перевод
  assert.deepStrictEqual(words.get('お金'), { en: 'Pocket Money', ru: 'Кошелёк' });
  assert.deepStrictEqual(words.get('[月の郵便局]お金'), { en: 'Pocket Money', ru: 'Кошелёк' }, 'ярлык группы снят');
  assert.deepStrictEqual(words.get('小雪：お金'), { en: '小雪: Pocket Money', ru: 'Коюки: Кошелёк' }, 'имя впереди — переводом, если он есть');
  assert.deepStrictEqual(words.get('回想室'), { ru: 'Комната воспоминаний' });
  assert.deepStrictEqual(words.get('謎の数値'), { en: 'Mystery' }, 'свой словарь — последним');
  assert.deepStrictEqual(words.get('経験値'), { en: 'EXP', ru: 'Опыт', de: 'Erfahrung' }, 'набор слов — после базы');
  assert.deepStrictEqual(words.get('南区２番街'), { ru: 'Южный район, 2-я улица' }, 'ключ базы — строка как в игре, с широкими цифрами');
  assert.ok(!words.has('Savings') && !words.has('空'), 'латиница — как есть; не нашлось — слова нет');
  // Числа персонажа: свой словарь (statWords.json, names) дополняет то, чего нет у наборов; базы нет — наборы всё равно
  assert.strictEqual((await heroine.shownNames('G', ['お金'], { db: () => db })).get('お金').de, 'Geld');
  assert.deepStrictEqual((await uiWords('G', ['経験値'], { db: () => { throw new Error('нет базы'); } })).get('経験値'), { en: 'EXP', ru: 'Опыт', de: 'EP' });

  // «Моя игра»: названия у чисел и место — на трёх языках интерфейса; общая база — эта временная
  const games = fs.mkdtempSync(path.join(os.tmpdir(), 'uiwords-games-'));
  const saves = fs.mkdtempSync(path.join(os.tmpdir(), 'uiwords-saves-'));
  t.after(() => { fs.rmSync(games, { recursive: true, force: true }); fs.rmSync(saves, { recursive: true, force: true }); });
  fs.mkdirSync(path.join(games, 'G', 'data'), { recursive: true });
  fs.writeFileSync(path.join(games, 'G', 'data', 'System.json'), JSON.stringify({ variables: ['', '[月の郵便局]お金', 'Savings'] }));
  fs.writeFileSync(path.join(games, 'G', 'data', 'Map003.json'), JSON.stringify({ displayName: '回想室', data: [] }));
  fs.mkdirSync(path.join(saves, 'G'), { recursive: true });
  fs.writeFileSync(path.join(saves, 'G', 'RPG%20File1.json'), JSON.stringify({ system: { _framesOnSave: 600 }, map: { _mapId: 3 }, variables: { _data: [null, 12, 3] } }));
  const prev = dbService.db;
  dbService.db = db;
  t.after(() => { dbService.db = prev; });
  // Английская догадка места (placeInEnglish) — служба перевода: в тестах её нет, и кэша нет
  const { redisClient } = require('../src/utils/cache.js');
  t.mock.method(redisClient, 'get', async () => null);
  t.mock.method(redisClient, 'set', async () => 'OK');
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  const { mapName } = require('../src/utils/saveprogress.js');
  assert.strictEqual(await mapName('G', 3, games), '回想室');
  const p = await readProgress('G', saves, [], games);
  assert.deepStrictEqual(p.stats.map((x) => [x.name, x.tr]), [['[月の郵便局]お金', { en: 'Pocket Money', ru: 'Кошелёк', de: 'Geld' }], ['Savings', undefined]]);
  // Место: русское — из переводов строк, английское и немецкое — из своего словаря (комната воспоминаний); догадки службы нет — mapEn пуст
  assert.deepStrictEqual([p.map, p.place, p.mapEn], ['回想室', { en: 'Recollection Room', ru: 'Комната воспоминаний', de: 'Erinnerungsraum' }, null]);
});

test('проверка перевода: spelling не даёт «Исправить», когда похожее слово — другое имя из прочих строк', () => {
  const { checkTerms } = require('../src/utils/tlcheck.js');
  const entries = [{ src: 'マリサ', text: 'Marisa', kind: 'name' }];
  const lines = ['マリサは笑った。', 'マリアは泣いた。', 'マリアが来た。'];
  const dict = new Map([['マリサは笑った。', 'Maria laughed.'], ['マリアは泣いた。', 'Maria cried.'], ['マリアが来た。', 'Maria came.']]);
  const issues = checkTerms({ strings: lines, dict, entries, lang: 'en', layout: null });
  const sp = issues.filter((x) => x.kind === 'spelling');
  assert.strictEqual(sp.length, 1);
  assert.strictEqual(sp[0].fix, undefined, 'Maria — своё имя в двух других строках: только отметка, без автоправки');
  // Без таких строк — автоправка есть
  const one = checkTerms({ strings: ['マリサは笑った。'], dict, entries, lang: 'en', layout: null }).filter((x) => x.kind === 'spelling');
  assert.strictEqual(one[0].fix, 'Marisa laughed.');
});

test('слова игры: снятая правка не возвращается из старой копии, а правка позже снятия побеждает', async (t) => {
  const { WordStore } = require('../src/services/termstore.js');
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { filename } = { filename: ':memory:' };
  const db = await open({ filename, driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec(`CREATE TABLE terms (game TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL, src TEXT NOT NULL, text TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'word', origin TEXT NOT NULL DEFAULT 'auto', gender TEXT NOT NULL DEFAULT '', prev TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game, lang, src))`);
  const svc = { version: 0, db: () => db, terms: { overrides: async () => new Map() } };
  const words = new WordStore(svc);
  const row = (game, src) => db.get('SELECT text, origin FROM terms WHERE game = ? AND src = ?', [game, src]);
  await db.run("INSERT INTO terms (game, lang, src, text, origin, prev, at) VALUES ('G', 'en', 'a', 'Amina', 'user', 'Adina', 100), ('', 'en', 'b', 'Bee', 'user', '', 100)");
  await words.set('G', 'en', { src: 'a', revert: true });
  await words.set('', 'en', { src: 'b', scope: 'all', revert: true });
  assert.deepStrictEqual({ ...await row('G', 'a') }, { text: 'Adina', origin: 'gone' }, 'закреплённое вернулось, след остался');
  assert.deepStrictEqual({ ...await row('', 'b') }, { text: '', origin: 'gone' });
  // Сборка слов: 'gone' с текстом — закреплённое, без текста — слова нет
  const built = await words.build('G', 'en', { terms: [{ src: 'a', kind: 'name' }, { src: 'b' }] }, new Map());
  assert.deepStrictEqual([built.entries.get('a')?.from, built.entries.get('a')?.text, built.entries.has('b')], ['auto', 'Adina', false]);
  // Правка поверх следа — снова правка, прежнее закрепление не потеряно
  await words.set('G', 'en', { src: 'a', text: 'Irina' });
  assert.deepStrictEqual({ ...await row('G', 'a') }, { text: 'Irina', origin: 'user' });
  assert.strictEqual((await db.get("SELECT prev FROM terms WHERE src = 'a'")).prev, 'Adina');
  assert.ok(/WHEN 'gone' THEN 2/.test(fs.readFileSync(path.join(API, 'src/routes/backup.js'), 'utf8')), 'слияние ставит след на ступень правки');
});

test('слова игры: после снятия правки без прежнего закрепления слово закрепляется заново; правка для всех игр оставляет след', async (t) => {
  const { WordStore } = require('../src/services/termstore.js');
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec(`CREATE TABLE terms (game TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL, src TEXT NOT NULL, text TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'word', origin TEXT NOT NULL DEFAULT 'auto', gender TEXT NOT NULL DEFAULT '', prev TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game, lang, src))`);
  const svc = {
    version: 0, db: () => db, terms: { overrides: async () => new Map() },
    writeMany: async (sql, rows) => { let n = 0; for (const r of rows) n += (await db.run(sql, r)).changes; return n; },
  };
  const words = new WordStore(svc);
  const row = (game, src) => db.get('SELECT text, origin FROM terms WHERE game = ? AND src = ?', [game, src]);
  await db.run("INSERT INTO terms (game, lang, src, text, origin, prev, at) VALUES ('G', 'en', 'a', 'Amina', 'user', '', 100), ('G', 'en', 'b', 'Bee', 'user', 'Bea', 100), ('G', 'en', 'c', 'Cat', 'user', '', 100)");
  await words.set('G', 'en', { src: 'a', revert: true });
  await words.set('G', 'en', { src: 'b', revert: true });
  assert.deepStrictEqual({ ...await row('G', 'a') }, { text: '', origin: 'gone' });
  // Пустой след — «слова нет»: новый перевод закрепляется. След с прежним значением и правка человека остаются
  const n = await words.pinAuto('G', 'en', [{ src: 'a', text: 'Adina', kind: 'name' }, { src: 'b', text: 'Other' }, { src: 'c', text: 'Kit' }]);
  assert.strictEqual(n, 1);
  assert.deepStrictEqual({ ...await row('G', 'a') }, { text: 'Adina', origin: 'auto' });
  assert.deepStrictEqual({ ...await row('G', 'b') }, { text: 'Bea', origin: 'gone' });
  assert.deepStrictEqual({ ...await row('G', 'c') }, { text: 'Cat', origin: 'user' });
  // Правка для всех игр заменяет правку игры, но строку оставляет следом: старая копия её уже не вернёт
  await words.set('G', 'en', { src: 'c', scope: 'all', text: 'Kitty' });
  assert.deepStrictEqual({ ...await row('G', 'c') }, { text: '', origin: 'gone' });
  assert.deepStrictEqual({ ...await row('', 'c') }, { text: 'Kitty', origin: 'user' });
  const built = await words.build('G', 'en', { terms: [{ src: 'c' }] }, new Map());
  assert.deepStrictEqual([built.entries.get('c')?.from, built.entries.get('c')?.text], ['all', 'Kitty']);
});

// Реплика, переведённая целиком: куски с меткой U+2060 игра склеивает и переносит по настоящей ширине
test('реплика целиком: метка U+2060 склеивает куски, не доходит до измерения; тег плагина — без нашего переноса', () => {
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf('function setupTranslationWrap()');
  let depth = 0; let end = src.indexOf('{', start);
  for (let i = end; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) { end = i + 1; break; } }
  const body = src.slice(start, end);
  const M = '\u2060';
  // Окно: каждая буква 10 пикселей, ширина 400 (строка до 396). Меряемый текст запоминаем: метки в нём быть не должно
  const run = (texts, withContents = true) => {
    const measured = [];
    let captured;
    const W = function() {};
    W.prototype.startMessage = function() { captured = global.$gameMessage._texts; };
    W.prototype.textWidth = function(t) { measured.push(String(t)); return String(t).length * 10; };
    W.prototype.windowWidth = () => 400;
    W.prototype.padding = 0;
    const prev = global.$gameMessage; const prevW = global.Window_Message;
    global.$gameMessage = { _texts: texts, faceName: () => '' };
    global.Window_Message = W;
    try {
      const win = new W(); win.contents = withContents ? {} : null;
      new Function('window', 'setInterval', 'setTimeout', 'Window_Base', `${body}; setupTranslationWrap();`)({ __RPG: { tl: true, translateText: (x) => x } }, () => 1, () => 1, function() {});
      W.prototype.startMessage.call(win);
    } finally { global.$gameMessage = prev; global.Window_Message = prev ? prevW : undefined; }
    return { out: captured && Array.from(captured), measured };
  };
  const word = 'abcdefghi'; // 9 букв = 90 пикселей, 4 слова на строку (4*9+3 = 39 знаков = 390)
  // Куски с меткой склеиваются в абзац; пустой кусок пропускается; цепочка кончается на куске без метки
  const joined = run([`${word}${M}`, `  ${word} ${M}`, `${M}`, `${M}`, `${word} ${word} ${word}`, 'следующая']);
  assert.deepStrictEqual(joined.out, [`${word} ${word} ${word} ${word}`, `${word}`, 'следующая']);
  assert.ok(joined.measured.every((t) => !t.includes(M)), 'метка не доходит до textWidth');
  assert.ok(joined.out.every((t) => !t.includes(M)));
  // Пустые куски: вся цепочка пустая — одна пустая строка
  assert.deepStrictEqual(run([M, ` ${M}`, '', 'z']).out, ['', 'z']);
  // Строка без метки — как раньше: перенос и центровка по отступу
  assert.deepStrictEqual(run([`${word} ${word}`, 'ab']).out, [`${word} ${word}`, 'ab']);
  const lead = run(['               ab']).out[0];
  assert.ok(lead.startsWith(' ') && lead.trim() === 'ab', 'центровка строки без метки осталась');
  // Мерить нечем (нет win.contents): метки сняты, куски как есть
  assert.deepStrictEqual(run([`あ${M}`, 'い'], false).out, ['あ', 'い']);
  // Тег плагина: переносит плагин — склейка в одну строку, наш перенос не вмешивается, тег ширины не имеет
  const tagged = run([`<WordWrap>${word} ${word}${M}`, `${word} ${word} ${word} ${word}`]);
  assert.deepStrictEqual(tagged.out, [`<WordWrap>${word} ${word} ${word} ${word} ${word} ${word}`]);
  assert.ok(tagged.measured.every((t) => !t.includes(M)));
  const br = run([`${word}${M}`, `<br>${word}`]);
  assert.deepStrictEqual(br.out, [`${word} <br>${word}`]);
  // Тег в обычной (не помеченной) строке в ширину не считается: 4 слова по 9 букв + тег помещаются в одну строку
  const plainTag = run([`<left>${word} ${word} ${word} ${word}`]);
  assert.deepStrictEqual(plainTag.out, [`<left>${word} ${word} ${word} ${word}`]);
  // Имя окна \N<имя> — не тег: абзац переносится нами
  const named = run([`\\N<Alice>${word} ${word} ${word} ${word} ${word}${M}`, 'x']);
  assert.ok(named.out.length >= 2, 'имя окна не отключает перенос');
  // Ничего не ломается, если реплики нет (движок звал startMessage без текста)
  assert.doesNotThrow(() => run(null));
});

test('перевод: ширина строк автора (widestLines) — 99,9-я доля в японских знаках, без лица и с лицом; коды сняты, имя героя — по имени; английская игра и мало строк — null', () => {
  const { widestLines } = require('../src/utils/gametext.js');
  const msg = (face, lines) => [{ code: 101, parameters: [face, 0, 2, 2] }, ...lines.map((l) => ({ code: 401, parameters: [l] }))];
  const map = (list) => ['Map001', { events: [null, { pages: [{ list: [...list, { code: 0, parameters: [] }] }] }] }];
  const base = [['Actors', [null, { name: 'アヤ' }]], ['System', { currencyUnit: 'G' }]];
  // 1000 строк без лица: 998 по 20 знаков, одна в 24, одна в 40 (автор вывел за рамку) — берём 24, а не 40
  const plain = [...Array(998).fill('あ'.repeat(20)), 'あ'.repeat(24), 'あ'.repeat(40)];
  // С лицом — 50 строк по 15 знаков. Со сменой шрифта (\{) строку не меряем
  const faced = [...Array(50).fill('い'.repeat(15)), '\\{' + 'う'.repeat(60)];
  assert.deepStrictEqual(widestLines([...base, map([...msg('', plain), ...msg('Actor1', faced)])]), { text: 24, face: 15 });
  // Коды: \C[2] — ноль, \N[1] — «アヤ» (2), латиница и цифры — ½, \V[5] — три цифры (1,5), значок — 1,5
  const one = 'あ\\C[2]い\\N[1]ab\\V[5]\\I[3]';
  assert.deepStrictEqual(widestLines([...base, map(msg('', Array(400).fill(one)))]), { text: 8, face: 0 });
  // С лицом меньше 30 строк — ширины с лицом нет (0)
  assert.strictEqual(widestLines([...base, map([...msg('', plain), ...msg('Actor1', Array(10).fill('い'))])]).face, 0);
  // Японских строк меньше 300 или меньше половины — null
  assert.strictEqual(widestLines([...base, map(msg('', Array(299).fill('あ'.repeat(20))))]), null);
  assert.strictEqual(widestLines([...base, map(msg('', [...Array(400).fill('あ'.repeat(20)), ...Array(500).fill('Hello there, friend.')]))]), null);
  assert.strictEqual(widestLines([...base, map(msg('', Array(1000).fill('Hello there, friend.')))]), null);
});

// ============================================================================
// Перевод репликой целиком (utils/gametext.js messagesOf/unitSource/unitBack, services/translate.js)
// ============================================================================

// ============================================================================
// Перевод репликой целиком (utils/gametext.js messagesOf/unitSource/unitBack, services/translate.js)
// ============================================================================
// Окно сообщения: 101 и строки 401 подряд
const wholeMsg = (lines, who = '') => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, who] }, ...lines.map((l) => ({ code: 401, indent: 0, parameters: [l] }))];
const WH = {
  soft: ['お前がそんな顔をして', 'いるなんて思わなかったよ。', '「ありがとう」'],   // 1→2 мягкая, 2→3 жёсткая (конец фразы и 「)
  hard: ['はい。', 'それでは行きましょう。'],                                              // мягких границ нет — по строкам; «はい。» есть и отдельным окном
  dots: ['あの人がそんなことを言っていたけど', 'えっ……本当に', '……', 'それは本当ですか？'],     // 1→2 мягкая, «……» — не текст
};
// Игра: tlGame и вторая карта с репликами из WH (и отдельное окно «はい。»)
function wholeGame(root, extra = []) {
  const { data } = tlGame(root);
  const list = [...wholeMsg(WH.soft, 'アリス'), ...wholeMsg(WH.hard), ...wholeMsg(['はい。']), ...wholeMsg(WH.dots), ...extra, { code: 0, indent: 0, parameters: [] }];
  fs.writeFileSync(path.join(data, 'Map002.json'), JSON.stringify({ displayName: '', note: '', events: [null, { id: 1, name: 'EV002', note: '', pages: [{ list }] }] }));
  return { data };
}
async function wholeService(t, extra = []) {
  const rig = await wordsService(t);
  const { data } = wholeGame(rig.root, extra);
  const secrets = require('../src/utils/secrets.js');
  secrets.setSavedSecret('deepl', 'k:fx');
  t.after(() => secrets.setSavedSecret('deepl', ''));
  rig.svc.retryMs = 0;
  rig.data = data;
  rig.calls = [];
  // «Служба»: знает ответы на несколько фраз, остальное возвращает с пометкой; метки кодов не трогает
  const known = [
    [/お前がそんな顔をしているなんて/, 'I never thought you would look like that.<x i="0"/>"Thank you"'],
    [/^それでは行きましょう。$/, 'Let us go then.'],
    [/^あの人が/, 'Somebody told me so, eh, really<x i="0"/>...<x i="1"/>Is it true?'],
    [/^はい。$/, 'Yes.'],
  ];
  rig.svc.engines = {
    deepl: async (texts) => {
      rig.calls.push(texts);
      return texts.map((x) => known.find(([re]) => re.test(x))?.[1] ?? `[EN] ${x}`);
    },
  };
  return rig;
}
const wholeLists = (map) => map.events[1].pages[0].list;

test('реплика целиком: границы реплик (перевод) — подпись отдельно, мягкая и жёсткая граница, что не склеиваем', () => {
  const { messageOf, messagesOf } = require('../src/utils/gametext.js');
  const LONG = 'あのねあのねあのねあのね、';   // строка заполнена: короткие строки (списки) не склеиваем
  const body = (lines, guard) => messageOf(lines, guard)?.body ?? null;
  // Подпись говорящего — не в теле; тело из одной строки — не единица
  const m = messageOf(['\\C[2]アリス\\C[0]：', ...WH.soft], () => false);
  assert.deepStrictEqual([m.from, m.body.lines, m.body.soft, m.body.n], [1, WH.soft, [true, false], 3]);
  assert.strictEqual(messageOf(['アリス：', 'こんにちは'], () => false), null, 'после подписи одна строка — по строкам');
  assert.strictEqual(messageOf(['アリス：こんにちは、', 'お元気ですか'], () => false).from, 0, '«Имя：слова» — реплика, а не подпись');
  // Границы: конец фразы, открывающая скобка, центр, пустая строка и строка без текста — жёсткие
  assert.deepStrictEqual(body([LONG, 'それはね'], () => false).soft, [true]);
  const hard = (b) => ({ soft: (b && b.soft) || [false] });
  assert.deepStrictEqual(hard(body(['あのね。', 'それはね'], () => false)).soft, [false], 'конец фразы');
  assert.deepStrictEqual(hard(body([LONG, '「それはね」'], () => false)).soft, [false], 'новая скобка');
  assert.deepStrictEqual(hard(body([LONG, '　　　中央'], () => false)).soft, [false], 'по центру');
  assert.deepStrictEqual(body([LONG, 'それはね、', ''], () => false).soft, [true, false], 'пустая строка');
  assert.deepStrictEqual(body(WH.dots, () => false).soft, [true, false, false], '«……» не текст — граница жёсткая с обеих сторон');
  assert.strictEqual(body(WH.hard, () => false), null, 'ни одной мягкой границы — по строкам');
  // Латиница и китайский: точка, двоеточие и «;» кончают фразу, запятая — нет
  assert.deepStrictEqual(body(['I told you so.', 'Then he left quickly, and', 'never came back'], () => false).soft, [false, true]);
  // Короткие строки — пункты списка (характеристики врага), а не разорванная фраза: мягких нет — по строкам
  assert.strictEqual(body(['\\C[6]ゴブリン\\C[0]', '\\C[3]攻撃力\\C[0]─27', '\\C[3]体力\\C[0]─9'], () => false), null);
  assert.strictEqual(body(['你好。', '再见'], () => false), null);
  assert.strictEqual(body(['He said it first;', 'listen'], () => false), null);
  // Не единицы: защищённая строка, перенос внутри строки, тег плагина, слишком длинное
  assert.strictEqual(body([LONG, 'それはね'], (l) => l === 'それはね'), null, 'защищённая строка');
  assert.strictEqual(body([LONG, 'それは\nね'], () => false), null);
  assert.strictEqual(body(['<WordWrap>あのね、', 'それはね'], () => false), null, 'тег плагина');
  assert.strictEqual(body(['あのね、<br>', 'それはね'], () => false), null);
  assert.ok(body(['\\n<アリス>あのねあのねあのねあのね、', 'それはね'], () => false), 'окно имени — не тег');
  assert.strictEqual(body(Array.from({ length: 10 }, (_, i) => `あのね${i}、`), () => false), null, '10 строк подряд — по строкам');
  assert.strictEqual(body(['あ'.repeat(400), 'い'.repeat(400)], () => false), null, 'длиннее 600 знаков');
  // Обход: 401 без 101 и прокрутка (405) единицей не бывают
  const seen = [];
  messagesOf('CommonEvents', [null, { list: wholeMsg(WH.soft) }, { list: [{ code: 401, parameters: [LONG] }, { code: 401, parameters: ['それはね'] }, { code: 105, parameters: [2, false] }, { code: 405, parameters: [LONG] }, { code: 405, parameters: ['それはね'] }] }], () => false, (u) => seen.push(u.key));
  assert.deepStrictEqual(seen, [WH.soft.join('\n')]);
});

test('реплика целиком: службе — мягкие места склеены без метки, жёсткие меткой, цвет через строку одной парой; обратно ровно N кусков', () => {
  const { messageOf, unitSource, unitBack, unitPieces, unitShown, protect, restore, FLOW } = require('../src/utils/gametext.js');
  const u = messageOf(WH.soft, () => false).body;
  assert.strictEqual(unitSource(u.lines, u.soft), 'お前がそんな顔をしているなんて思わなかったよ。\n「ありがとう」', 'японское склеено вплотную');
  const en = messageOf(['I told them everything I saw,', 'and then I left that place.', 'Never again.'], () => false).body;
  assert.strictEqual(unitSource(en.lines, en.soft), 'I told them everything I saw, and then I left that place.\nNever again.', 'латиница — через пробел');
  const indent = messageOf(['あのねあのねあのねあのね、', '　それはね'], () => false).body;
  assert.strictEqual(unitSource(indent.lines, indent.soft), 'あのねあのねあのねあのね、それはね', 'отступ продолжения снят');
  // Цвет через строку становится одной парой
  const col = messageOf(['\\C[2]赤い大きなきれいな花畑の', '花\\C[0]が咲く'], () => false).body;
  const p = protect(unitSource(col.lines, col.soft), { pairs: true });
  assert.ok(/<c i="0">赤い大きなきれいな花畑の花<\/c>/.test(p.text), p.text);
  // Обратно: жёсткие куски — по метке, мягкие режутся у пробела вне кода пропорционально строкам
  const p2 = protect(unitSource(u.lines, u.soft), { pairs: true });
  const back = restore('I never thought you would look like that.<x i="0"/>"Thank you"', p2.codes, p2.pairs);
  const text = unitBack(back, u.lines, u.soft);
  assert.strictEqual(text.split('\n').length, 3, text);
  assert.strictEqual(text.split('\n').slice(0, 2).join(' '), 'I never thought you would look like that.');
  assert.strictEqual(text.split('\n')[2], '"Thank you"');
  assert.strictEqual(unitBack('одна часть', u.lines, u.soft), null, 'жёстких кусков не два — реплика не вышла');
  // Нет пробелов (служба вернула японское) — режем по знакам, код не рвём
  const jp = unitBack('お前がそんなに\\C[2]顔を\\C[0]していた\n「ありがとう」', u.lines, u.soft).split('\n');
  assert.strictEqual(jp.length, 3);
  assert.ok(jp.every((x) => (x.match(/\\C\[2\]/g) || []).length === (x.match(/\\C\[0\]/g) || []).length || !/\\C/.test(x)) || jp.join('').includes('\\C[2]顔を\\C[0]'));
  // Показ: FLOW на мягкой границе, на жёсткой и у последней — нет; другое число переносов режется заново
  assert.deepStrictEqual(unitShown('a b\nc d\ne', u.lines, u.soft), [`a b${FLOW}`, 'c d', 'e']);
  assert.strictEqual(unitPieces('one two three four', u.lines, u.soft).pieces.length, 3);
  assert.deepStrictEqual(unitShown('', ['あのね、', 'それはね'], [true]).map((x) => x.replace(FLOW, '<F>')), ['<F>', ''], 'пустой кусок: метка, чтобы игра склеила');
  // Строка без текста («……») в теле остаётся на месте, куски считаются по строкам с текстом
  const dots = { lines: WH.dots.slice(1), soft: [false, false] };
  assert.deepStrictEqual(unitShown('Eh, really\n...\nIs it true?', dots.lines, dots.soft), ['Eh, really', '...', 'Is it true?']);
});

test('реплика целиком: новая игра — тело уходит службе один раз и хранится с N-1 переносами; подстановка — куски с FLOW, число команд то же; та же строка отдельным окном переводится', async (t) => {
  const { FLOW } = require('../src/utils/gametext.js');
  const { svc, db, calls, data } = await wholeService(t);
  await db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  const text = await svc.gameText('G');
  const key = WH.soft.join('\n');
  assert.ok(text.units.has(key) && !text.units.has(WH.hard.join('\n')) && text.units.has(WH.dots.join('\n')), 'без мягких границ — по строкам');
  assert.ok(text.all.includes('はい。'), '«はい。» стоит и отдельным окном, и внутри тела: строка остаётся в all');
  assert.ok(!text.all.includes(WH.soft[0]) && text.covered.has(WH.soft[0]), 'строки внутри тела — не отдельные пункты');
  assert.ok(text.lineTotal > text.all.length, 'ход считается строками');
  const est = await svc.estimate('G', 'ru');
  assert.strictEqual(est.messages, 2, 'две реплики целиком');
  await svc.translateGame('G', 'ru');
  const sent = calls.flat();
  assert.strictEqual(sent.filter((x) => x.includes('お前が')).length, 1, 'тело ушло один раз, одним куском');
  assert.ok(sent.every((x) => !x.includes('お前がそんな顔をして<x') && !x.includes('をして<')), 'мягкий перенос склеен без метки');
  assert.strictEqual(sent.filter((x) => x === 'はい。').length, 1, 'отдельное окно «はい。» переведено');
  const stored = (await db.get('SELECT text, origin FROM translations WHERE src = ? AND lang = ?', [key, 'ru']));
  assert.strictEqual(stored.text.split('\n').length, 3);
  assert.strictEqual(stored.origin, 'machine');
  assert.ok(!(await db.get('SELECT 1 FROM translations WHERE src = ?', [WH.soft[0]])), 'строка из тела отдельно не записана');
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.done, st.total], ['done', text.lineTotal, text.lineTotal]);
  assert.strictEqual(st.legacy, 0);
  const paid = await svc.estimate('G', 'ru');
  assert.deepStrictEqual([paid.todo, paid.messages, paid.chars, paid.total], [0, 0, 0, est.total], 'после перевода платить нечем');
  // Подстановка
  const raw = fs.readFileSync(path.join(data, 'Map002.json'));
  const before = wholeLists(JSON.parse(raw));
  const after = wholeLists(JSON.parse(await svc.overlay('G', 'Map002', raw)));
  assert.strictEqual(after.length, before.length);
  assert.deepStrictEqual(after.map((c) => [c.code, c.indent]), before.map((c) => [c.code, c.indent]));
  const lines = after.filter((c) => c.code === 401).map((c) => c.parameters[0]);
  assert.ok(lines[0].endsWith(FLOW) && !lines[1].endsWith(FLOW) && lines[2] === '"Thank you"', JSON.stringify(lines));
  assert.strictEqual(`${lines[0].replace(FLOW, '')} ${lines[1]}`, 'I never thought you would look like that.');
  assert.deepStrictEqual(lines.slice(3, 6), ['Yes.', 'Let us go then.', 'Yes.']);
  assert.deepStrictEqual(lines.slice(6), [`Somebody told me so,${FLOW}`, 'eh, really', '……', 'Is it true?'], 'тело с «……»: строка без текста на месте');
  assert.ok(lines.slice(0, 6).every((x, i) => i === 0 || !x.endsWith(FLOW)));
  // «……» осталась на месте
  assert.ok(lines.includes('……'));
  // Выключить и включить — повторно в службу ничего не уходит
  calls.length = 0;
  await svc.translateGame('G', 'ru');
  assert.deepStrictEqual(calls, []);
});

test('реплика целиком: тело без мягких границ с прежним переводом под ключом тела (служба, файл перевода) — единица, как до правила; без записи — по строкам', async (t) => {
  const own = ['ねえ。', 'おはよう。'];        // перевод из файла (import) — до правила
  const none = ['うん。', 'またね。'];         // записи нет — по строкам
  const late = ['よし。', '行こう。'];         // файл перевода с этим телом придёт позже
  const { svc, db, calls, data } = await wholeService(t, [...wholeMsg(own), ...wholeMsg(none), ...wholeMsg(late)]);
  await db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  const hardKey = WH.hard.join('\n');
  await db.run("INSERT INTO translations (src, lang, text, engine, origin) VALUES (?, 'ru', ?, 'deepl', 'machine')", [hardKey, 'Да.\nТогда пойдём.']);
  await db.run("INSERT INTO translations (src, lang, text, engine, origin) VALUES (?, 'ru', ?, 'import', 'import')", [own.join('\n'), 'Слушай.\nПривет.']);
  const text = await svc.gameText('G');
  assert.ok(text.units.has(hardKey) && text.units.has(own.join('\n')), 'тело с записью — единица');
  assert.ok(!text.units.has(none.join('\n')) && text.all.includes(none[0]) && !text.units.has(late.join('\n')), 'без записи — по строкам');
  const shown = async () => wholeLists(JSON.parse(await svc.overlay('G', 'Map002', fs.readFileSync(path.join(data, 'Map002.json'))))).filter((c) => c.code === 401).map((c) => c.parameters[0]);
  const lines = await shown();
  assert.deepStrictEqual(lines.slice(3, 5), ['Да.', 'Тогда пойдём.'], 'машинный перевод тела виден');
  assert.deepStrictEqual(lines.slice(-6, -4), ['Слушай.', 'Привет.'], 'перевод из файла виден');
  // Файл перевода с телом без мягких границ: тело — единица сразу, без 10 минут ожидания разбора игры
  const res = await svc.importFile('G', 'ru', JSON.stringify({ [late.join('\n')]: 'Хорошо.\nПошли.' }));
  assert.strictEqual(res.matched, 1);
  assert.ok((await svc.gameText('G')).units.has(late.join('\n')));
  assert.deepStrictEqual((await shown()).slice(-2), ['Хорошо.', 'Пошли.']);
  // Прогон: тела с записью в службу не идут, тело без записи — строками
  await svc.translateGame('G', 'ru');
  const sent = calls.flat();
  assert.ok(!sent.some((x) => /それでは行きましょう|おはよう|行こう/.test(x)), JSON.stringify(sent));
  assert.ok(sent.includes('またね。') && sent.includes('うん。'), JSON.stringify(sent));
});

test('реплика целиком: не вышло — плоскими метками, потом строками; тело с отметкой не шлётся, а его строки догоняются и после обрыва', async (t) => {
  const { svc, db, calls } = await wholeService(t);
  await db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  const key = WH.soft.join('\n');
  // Служба теряет метку жёсткого переноса в теле — реплика не вышла
  const base = svc.engines.deepl;
  svc.engines.deepl = async (texts, ...a) => {
    const out = await base(texts, ...a);
    return out.map((x, k) => (texts[k].includes('お前がそんな顔をしているなんて') ? 'I never thought you would look like that. "Thank you"' : x));
  };
  calls.length = 0;
  await svc.translateGame('G', 'ru');
  assert.strictEqual((await db.get('SELECT origin FROM translations WHERE src = ?', [key])).origin, 'failed');
  // Строки тела ушли по одной и переведены; сбой реплики в счёт ошибок строк игры не идёт
  for (const l of WH.soft) assert.ok((await db.get('SELECT text FROM translations WHERE src = ? AND lang = ?', [l, 'ru'])), `строка: ${l}`);
  assert.strictEqual((await svc.status('G')).failed, 0);
  const text = await svc.gameText('G');
  const dict = await svc.dictionary('G', 'ru', { fresh: true });
  assert.ok(!dict.has(key) || (await svc.legacyOf('G', 'ru')).has(key) === false, 'у новой игры реплика по чужим строкам не считается готовой');
  // Повторный запуск: реплика с отметкой не шлётся, строки не шлются
  calls.length = 0;
  await svc.translateGame('G', 'ru');
  assert.ok(calls.flat().every((x) => !x.includes('お前が') && !x.includes('ありがとう')), JSON.stringify(calls));
  // Подстановка пока без тела: строки идут по одной, как раньше
  const lines = wholeLists(JSON.parse(await svc.overlay('G', 'Map002', fs.readFileSync(path.join(text && svc.gamesDir, 'G', 'www', 'data', 'Map002.json'))))).filter((c) => c.code === 401).map((c) => c.parameters[0]);
  assert.ok(lines[0].startsWith('[EN]') && lines[2].startsWith('[EN]'), JSON.stringify(lines));

  // Обрыв: отметка на теле есть, а его строки не переведены (прогон остановили) — следующий запуск их догонит
  await db.run("DELETE FROM translations WHERE src IN (?, ?, ?)", WH.soft);
  svc.version++;
  calls.length = 0;
  await svc.translateGame('G', 'ru');
  assert.deepStrictEqual(calls.flat().filter((x) => /お前が|いるなんて|ありがとう/.test(x)).length, 3, 'три строки ушли по одной: ' + JSON.stringify(calls));
  assert.strictEqual((await svc.estimate('G', 'ru')).todo, 0);
});

test('реплика целиком: готовая игра по строкам — «Продолжить» и estimate ничего не шлют, подстановка прежняя без FLOW, «……» не мешает', async (t) => {
  const { FLOW } = require('../src/utils/gametext.js');
  const { needsService } = require('../src/services/translate.js');
  const { svc, db, calls, data } = await wholeService(t);
  const text = await svc.gameText('G');
  // Прежний перевод: каждая строка отдельно (как до реплик целиком), для строк без текста записей нет
  const old = [...text.all.filter((s) => !text.units.has(s)), ...text.covered].filter((s) => needsService(s, text.source));
  assert.ok(old.includes(WH.dots[0]) && !old.includes('……'));
  await tr(db, 'ru', old.map((s) => [s, `[RU] ${s}`]));
  await db.run("INSERT INTO game_translation (id, lang, state, done, total) VALUES ('G', 'ru', 'done', ?, ?)", [text.lineTotal, text.lineTotal]);
  await db.run("INSERT INTO settings (key, value) VALUES ('tl_numbers_v1_ru_G', '1')");
  const est = await svc.estimate('G', 'ru');
  assert.deepStrictEqual([est.todo, est.messages, est.chars], [0, 0, 0]);
  svc.engines.deepl = async () => { throw new Error('служба не нужна'); };
  svc.enqueue('G', 'ru');
  await svc.running;
  assert.deepStrictEqual(calls, []);
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.done, st.total, st.legacy], ['done', text.lineTotal, text.lineTotal, 2]);
  // На экране — то, что показывали: куски по строкам, без FLOW
  const raw = fs.readFileSync(path.join(data, 'Map002.json'));
  const lines = wholeLists(JSON.parse(await svc.overlay('G', 'Map002', raw))).filter((c) => c.code === 401).map((c) => c.parameters[0]);
  assert.deepStrictEqual(lines.slice(0, 3), WH.soft.map((l) => `[RU] ${l}`));
  assert.deepStrictEqual(lines.slice(-3), ['[RU] えっ......本当に', '……', '[RU] それは本当ですか？']);
  assert.ok(lines.every((x) => !x.includes(FLOW)));
  // «Строки»: реплика — один пункт «по строкам»; файл — по строкам, как раньше
  const list = await svc.lines('G', '');
  const item = list.items.find((x) => x.src === WH.soft.join('\n'));
  assert.deepStrictEqual([item.origin, item.text], ['lines', WH.soft.map((l) => `[RU] ${l}`).join('\n')]);
  const file = await svc.exportFile('G', 'ru');
  assert.strictEqual(file.data[WH.soft[0]], `[RU] ${WH.soft[0]}`);
  assert.ok(!(WH.soft.join('\n') in file.data));
  // Проверка и замена слов видят строки, а не ключ реплики
  assert.ok((await svc.rowItems('G', 'ru', text)).includes(WH.soft[0]));
  // Общая запись коротких строк у НОВОЙ игры реплику «готовой» не делает
  await db.run("DELETE FROM game_translation WHERE id = 'G'");
  await db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  svc.version++;
  const fresh = await svc.estimate('G', 'ru');
  assert.strictEqual(fresh.messages, 2, 'новая игра: реплики пойдут целиком');
});

test('реплика целиком: «Перевести заново целыми репликами» — цена только реплик по строкам без своего перевода; строчные записи остаются', async (t) => {
  const { FLOW } = require('../src/utils/gametext.js');
  const { needsService } = require('../src/services/translate.js');
  const { svc, db, calls, data } = await wholeService(t);
  const text = await svc.gameText('G');
  const old = [...text.all.filter((s) => !text.units.has(s)), ...text.covered].filter((s) => needsService(s, text.source));
  await tr(db, 'ru', old.map((s) => [s, `[RU] ${s}`]));
  // Одна строка третьей реплики — свой перевод (MTool): эту реплику заново не шлём
  await db.run("UPDATE translations SET origin = 'import' WHERE src = ?", [WH.dots[0]]);
  await db.run("INSERT INTO game_translation (id, lang, state, done, total) VALUES ('G', 'ru', 'done', ?, ?)", [text.lineTotal, text.lineTotal]);
  await db.run("INSERT INTO settings (key, value) VALUES ('tl_numbers_v1_ru_G', '1')");
  const whole = await svc.estimate('G', 'ru', 'whole');
  assert.strictEqual(whole.messages, 1, 'одна реплика; во второй есть своя строка, третья без мягких границ — по строкам');
  assert.strictEqual(whole.chars, WH.soft.join('').length, 'цена — знаки к оплате: мягкий перенос склеен, жёсткий — метка, её DeepL не считает');
  assert.strictEqual(whole.todo, 3, 'в строках игры: 3');
  // Привычное «заново» (все) остаётся строчным: реплики не меняют раскладку молча
  const all = await svc.estimate('G', 'ru', 'all');
  assert.strictEqual(all.messages, 0);
  assert.ok(all.todo > 5);
  // Само заново: в службу — две реплики, строки остаются; подстановка — с FLOW
  await svc.redo('G', null, 'whole');
  await svc.running;
  assert.strictEqual(calls.flat().filter((x) => x.includes('お前が')).length, 1);
  assert.strictEqual(calls.flat().length, 1, 'ничего лишнего');
  assert.ok(await db.get('SELECT 1 FROM translations WHERE src = ? AND origin = ?', [WH.soft[0], 'machine']), 'строчные записи на месте');
  const lines = wholeLists(JSON.parse(await svc.overlay('G', 'Map002', fs.readFileSync(path.join(data, 'Map002.json'))))).filter((c) => c.code === 401).map((c) => c.parameters[0]);
  assert.ok(lines[0].endsWith(FLOW));
  assert.strictEqual(lines[2], '"Thank you"');
  assert.deepStrictEqual(lines.slice(-3), ['[RU] えっ......本当に', '……', '[RU] それは本当ですか？'], 'реплика со своей строкой — по строкам');
  assert.strictEqual((await svc.status('G')).legacy, 1);
  // Очередь: «целиком» поверх ждущего «заново» строк не превращает режим в набор букв
  svc.queue = [{ id: 'X', lang: 'ru', redo: ['a'] }];
  svc.running = Promise.resolve();
  svc.enqueue('X', 'ru', 'whole');
  assert.deepStrictEqual(svc.queue.find((q) => q.id === 'X').redo, { whole: true, lines: ['a'] });
  svc.enqueue('X', 'ru', 'all');
  assert.strictEqual(svc.queue.find((q) => q.id === 'X').redo, 'all');
  svc.queue = [];
});

test('реплика целиком: подстановка — свой перевод реплики главнее, одна своя строка куски не рвёт, пустой кусок с меткой', async (t) => {
  const { FLOW } = require('../src/utils/gametext.js');
  const { svc, db, data } = await wholeService(t);
  const key = WH.soft.join('\n');
  await db.run("INSERT INTO game_translation (id, lang, state, done) VALUES ('G', 'ru', 'paused', 1)");
  const shown = async () => wholeLists(JSON.parse(await svc.overlay('G', 'Map002', fs.readFileSync(path.join(data, 'Map002.json'))))).filter((c) => c.code === 401).map((c) => c.parameters[0]);
  // Машинная запись реплики и своя строка из тела: показывается реплика целиком, а своя строка остаётся поверх неё
  await tr(db, 'ru', [[key, 'Part one of a sentence\nand its end.\n"Thank you"'], [WH.soft[0], 'Своя строка', 'import']]);
  svc.version++;
  const a = await shown();
  assert.deepStrictEqual(a.slice(0, 3), [`Своя строка${FLOW}`, 'and its end.', '"Thank you"']);
  // Все строки свои — реплика «по строкам»: куски свои, без метки
  await tr(db, 'ru', [[WH.soft[1], 'Вторая своя', 'import'], [WH.soft[2], 'Третья своя', 'import']]);
  await db.run('DELETE FROM translations WHERE src = ?', [key]);
  svc.version++;
  assert.deepStrictEqual((await shown()).slice(0, 3), ['Своя строка', 'Вторая своя', 'Третья своя']);
  // Свой перевод всей реплики — главнее всего; число переносов другое — режется заново
  await tr(db, 'ru', [[key, 'Totally my own words here for this message', 'import']]);
  svc.version++;
  const own = (await shown()).slice(0, 3);
  assert.strictEqual(own.length, 3);
  assert.strictEqual(own.map((x) => x.replace(FLOW, '')).join(' ').replace(/\s+/g, ' ').trim(), 'Totally my own words here for this message');
  // Пустой кусок: метка на предыдущем, число команд то же
  await tr(db, 'ru', [[key, 'Only\n\n"Thank you"', 'import']]);
  svc.version++;
  const empty = (await shown()).slice(0, 3);
  assert.deepStrictEqual(empty, [`Only${FLOW}`, '', '"Thank you"']);
});

test('реплика целиком: файл перевода и правка — реплика ключом с переносами туда и обратно, MTool по строкам принимается, «Править» режет заново', async (t) => {
  const { svc, db } = await wholeService(t);
  await db.run("INSERT INTO game_translation (id, lang, state, done) VALUES ('G', 'ru', 'paused', 1)");
  const key = WH.soft.join('\n');
  await tr(db, 'ru', [[key, 'One two\nthree four\n"Thank you"']]);
  svc.version++;
  const file = await svc.exportFile('G', 'ru');
  assert.strictEqual(file.data[key], 'One two\nthree four\n"Thank you"');
  // Тот же файл обратно: ключ с переносами принят, другое число переносов режется на три куска
  const imp = await svc.importFile('G', 'ru', JSON.stringify({ [key]: 'Mine alpha beta gamma delta\n"Thanks"' }));
  assert.strictEqual(imp.matched, 1);
  const row = await db.get('SELECT text, origin FROM translations WHERE src = ?', [key]);
  assert.strictEqual(row.origin, 'import');
  assert.strictEqual(row.text.split('\n').length, 3, row.text);
  // MTool: пары по строкам — строки внутри тела наши (matched > 0), реплика целиком без своей записи — по строкам
  const mt = await svc.importFile('G', 'ru', JSON.stringify({ [WH.dots[0]]: 'Somebody said so', 'えっ……本当に': 'Eh, really', 'それは本当ですか？': 'Is it true?', 'нет такой': 'x' }));
  assert.strictEqual(mt.matched, 3);
  const legacy = await svc.legacyOf('G', 'ru');
  assert.ok(legacy.has(WH.dots.join('\n')), 'все строки свои — реплика по строкам');
  assert.strictEqual((await svc.dictionary('G', 'ru')).get(WH.dots.join('\n')), 'Somebody said so\nEh, really\n……\nIs it true?');
  // «Править» реплики: число переносов любое, коды как в оригинале
  const set = await svc.setLine('G', key, 'Edited text for the whole message "Thank you"');
  assert.strictEqual(set.text.split('\n').length, 3);
  await assert.rejects(svc.setLine('G', key, 'x \\C[2] y'), /Коды игры/);
  // Строка внутри тела правится как своя строка
  assert.deepStrictEqual(await svc.setLine('G', WH.soft[1], 'Вторая'), { src: WH.soft[1], text: 'Вторая' });
});

test('реплика целиком: проверка перевода — слипание в теле правит запись тела, реплика по строкам — по строкам; замена слова видит строки', async (t) => {
  const { checkGame } = require('../src/utils/tlcheck.js');
  const { messageOf } = require('../src/utils/gametext.js');
  const key = WH.soft.join('\n');
  const files = [['Map002', { events: [null, { pages: [{ list: wholeMsg(WH.soft) }] }] }]];
  const layout = { mz: false, width: 816, font: 28, padding: 18, face: 168, icon: 36 };
  const dict = new Map([[key, 'Мама сказала.Она пришла\nвчера\n"ок"'], [WH.soft[0], 'один.Два']]);
  const found = checkGame(files, dict, () => false, layout);
  assert.deepStrictEqual(found.map((x) => [x.kind, x.src]), [['punct', key]], 'одна находка на реплику, исправляется запись реплики');
  assert.strictEqual(found[0].fix, 'Мама сказала. Она пришла\nвчера\n"ок"');
  // Реплика по строкам: проверка идёт по строкам, как раньше
  const legacy = checkGame(files, dict, () => false, layout, new Set([key]));
  assert.deepStrictEqual(legacy.map((x) => [x.kind, x.src]), [['punct', WH.soft[0]]]);
  assert.ok(messageOf(WH.soft, () => false));
  // Весь путь: issues и «Исправить» по записи реплики
  const { svc, db } = await wholeService(t);
  await db.run("INSERT INTO game_translation (id, lang, state, done) VALUES ('G', 'ru', 'paused', 1)");
  await tr(db, 'ru', [[key, 'Мама сказала.Она пришла\nвчера\n"ок"']]);
  svc.version++;
  const checked = await svc.check('G');
  assert.strictEqual(checked.fixable, 1);
  assert.deepStrictEqual(await svc.fix('G'), { fixed: 1 });
  assert.strictEqual((await db.get('SELECT text FROM translations WHERE src = ?', [key])).text, 'Мама сказала. Она пришла\nвчера\n"ок"');
});

test('реплика целиком: сцены галереи — lookup реплики с подписью, мягкие места через пробел, жёсткие переносом; реплика по строкам не меняется', async (t) => {
  const { svc, db } = await wholeService(t, wholeMsg(['アリス：', ...WH.soft]));
  await db.run("INSERT INTO game_translation (id, lang, state, done) VALUES ('G', 'ru', 'paused', 1)");
  const key = WH.soft.join('\n');
  await tr(db, 'ru', [[key, 'Never thought\nyou would.\n"Thank you"'], ['アリス：', 'Алиса:']]);
  svc.version++;
  const said = ['アリス：', ...WH.soft].join('\n');
  const got = await svc.lookup('G', [said, WH.soft[0]]);
  assert.strictEqual(got.get(said), 'Алиса:\nNever thought you would.\n"Thank you"');
  assert.ok(!got.has(WH.soft[0]));
  // Реплика по строкам (готовая игра): ключа реплики нет — сцена берёт строки по одной
  await db.run('DELETE FROM translations WHERE src = ?', [key]);
  await tr(db, 'ru', WH.soft.map((l) => [l, `[RU] ${l}`]));
  await db.run("UPDATE game_translation SET state = 'done'");
  svc.version++;
  const old = await svc.lookup('G', [said, ...WH.soft]);
  assert.ok(!old.has(said) && old.get(WH.soft[0]) === `[RU] ${WH.soft[0]}`);
  // Сцена выбирает перевод реплики по ключу из всех строк
  const { serve } = require('../src/services/sceneLangs.js');
  const data = { steps: [{ k: 'say', l: WH.soft }] };
  const shown = serve(data, null, { mt: 'ru', tr: new Map([[key, 'Never thought\nyou would.\n"Thank you"']]) }, (lines) => ({ text: lines.join('\n') }));
  assert.strictEqual(shown.steps[0].text, 'Never thought\nyou would.\n"Thank you"');
});

test('реплика целиком: английское тело, тег плагина и длинная реплика — по правилам; строка и в теле, и сама по себе переводится', async (t) => {
  const en = ['I told you so.', 'Then he left quickly, and', 'never came back'];
  const tagged = ['<WordWrap>あのね、', 'それはね'];
  const long = Array.from({ length: 10 }, (_, i) => `長い話の${i}行目で、`);
  const { svc, db, calls } = await wholeService(t, [...wholeMsg(en), ...wholeMsg(tagged), ...wholeMsg(long)]);
  const text = await svc.gameText('G');
  assert.ok(text.units.has(en.join('\n')) && !text.units.has(tagged.join('\n')) && !text.units.has(long.join('\n')));
  assert.ok(text.covered.has('Then he left quickly, and') && text.strings.includes(tagged[1]) && !text.covered.has(tagged[1]), 'тег и длина — строки отдельно');
  assert.strictEqual(text.units.get(en.join('\n')).soft.join(), 'false,true', 'латиница: точка кончает фразу, запятая нет');
  // Английское тело: служба получает «Then he left, and never came back» одним куском через пробел
  await db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'de')");
  await svc.translateGame('G', 'de');
  assert.ok(calls.flat().some((x) => x === 'I told you so.<x i="0"/>Then he left quickly, and never came back'), JSON.stringify(calls.flat().filter((x) => /told/.test(x))));
});

test('реплика целиком: оценка равна отправке — chars ключей, MTool-пары и «заново» выбранного тела не перепутаны', async (t) => {
  const { svc, db, calls } = await wholeService(t);
  await db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  const est = await svc.estimate('G', 'ru');
  await svc.translateGame('G', 'ru');
  const sent = calls.flat();
  const keys = [WH.soft.join('\n'), WH.hard.join('\n'), WH.dots.join('\n')];
  assert.ok(keys.every((k) => est.chars >= k.length));
  // Выбранное тело заново: estimate видит его, redoSet пропускает тело, где все строки свои
  const again = await svc.redoSet((await svc.gameText('G')).all, 'ru', [keys[0]], 'G');
  assert.deepStrictEqual([...again], [keys[0]]);
  assert.ok(sent.length > 0);
});

test('реплика целиком: замена слова (перевод) — в записи реплики и в строках реплики «по строкам», свой перевод строки не трогается', async (t) => {
  const A = ['アリスは楽しそうに笑いながら', 'こう言った。'];
  const B = ['アリスは悲しそうに泣いて、', 'そして去った。'];
  const { svc, db } = await wholeService(t, [...wholeMsg(A), ...wholeMsg(B)]);
  const text = await svc.gameText('G');
  text.terms = [{ src: 'アリス', kind: 'name' }];
  await db.run("INSERT INTO game_translation (id, lang, state, done, total) VALUES ('G', 'en', 'done', 1, 1)");
  // Реплика A переведена целиком (запись реплики), реплика B — прежними записями по строкам; игра переведена раньше
  await tr(db, 'en', [[A.join('\n'), 'Alice said\nwhile laughing.'], [B[0], 'Alice cried,'], [B[1], 'and left.'], ['アリス', 'Alice']]);
  svc.version++;
  const legacy = await svc.legacyOf('G', 'en');
  assert.deepStrictEqual([legacy.has(A.join('\n')), legacy.has(B.join('\n'))], [false, true]);
  const out = await svc.words.apply('G', 'en', { src: 'アリス', text: 'Alisa', scope: 'game' });
  assert.strictEqual(out.swapped, 2, JSON.stringify(out));
  assert.strictEqual((await db.get('SELECT text FROM translations WHERE src = ?', [A.join('\n')])).text, 'Alisa said\nwhile laughing.');
  assert.strictEqual((await db.get('SELECT text FROM translations WHERE src = ?', [B[0]])).text, 'Alisa cried,');
  assert.strictEqual(out.rest, 0);
});

test('реплика целиком: шаблон %1 в готовой игре по строкам ничего не шлёт, импорт не больше total, своя строка тела видна, строка тела «заново» — телом', async (t) => {
  const { needsService } = require('../src/services/translate.js');
  const { svc, db, calls, data } = await wholeService(t, wholeMsg(['%1 の大切な言葉をしっかりと', '聞いてください。']));
  const text = await svc.gameText('G');
  const key = WH.soft.join('\n');
  const tpl = ['%1 の大切な言葉をしっかりと', '聞いてください。'];
  // Готовая игра по строкам, флага шаблонов (tl_numbers_v1) нет: первое «Продолжить» не шлёт реплику с %1 целиком
  const old = [...text.all.filter((s) => !text.units.has(s)), ...text.covered].filter((s) => needsService(s, text.source));
  assert.ok(old.includes(tpl[0]));
  await tr(db, 'ru', old.map((s) => [s, `[RU] ${s}`]));
  await db.run("INSERT INTO game_translation (id, lang, state, done, total) VALUES ('G', 'ru', 'done', ?, ?)", [text.lineTotal, text.lineTotal]);
  assert.strictEqual((await svc.estimate('G', 'ru')).todo, 0);
  await svc.translateGame('G', 'ru');
  // Шаблоны-одиночки игры (tlGame) по-прежнему уходят один раз заново; реплика с %1 по строкам — нет
  assert.ok(calls.flat().every((x) => !x.includes('言葉')), 'реплика с %1 по строкам в службу без кнопки не уходит');
  assert.ok((await svc.legacyOf('G', 'ru')).has(tpl.join('\n')));
  // Импорт в игру: «загружено» не больше «всего», когда пары попадают в строки внутри реплик
  const imp = await svc.importFile('G', 'ru', JSON.stringify({ [WH.soft[0]]: 'Один', [WH.soft[1]]: 'Два', [WH.hard[1]]: 'Три' }));
  assert.ok(imp.matched <= imp.total, JSON.stringify(imp));
  assert.strictEqual(imp.total, text.lineTotal);
  // Строка внутри тела не по строкам: правка видна на экране поверх машинного перевода тела
  await db.run("DELETE FROM translations WHERE origin = 'import'");
  await db.run("DELETE FROM translations WHERE src IN (?, ?, ?)", WH.soft);
  await db.run("DELETE FROM settings WHERE key = 'tl_numbers_v1_ru_G'");
  await db.run("INSERT INTO settings (key, value) VALUES ('tl_whole_ru_G', '1')");
  await tr(db, 'ru', [[key, 'One sentence\nends here.\n"Thank you"']]);
  svc.version++;
  assert.ok(!(await svc.legacyOf('G', 'ru')).has(key));
  await svc.setLine('G', WH.soft[1], 'Моя вторая');
  const shown = wholeLists(JSON.parse(await svc.overlay('G', 'Map002', fs.readFileSync(path.join(data, 'Map002.json'))))).filter((c) => c.code === 401).map((c) => c.parameters[0]);
  assert.ok(shown[0].startsWith('One sentence') && shown[1] === 'Моя вторая' && shown[2] === '"Thank you"', JSON.stringify(shown));
  // «Заново» выбранной строки из тела уходит телом (на экране строку перекрывает тело), а не платной строкой впустую
  const base = await svc.estimate('G', 'ru');
  const again = await svc.estimate('G', 'ru', [WH.soft[0]]);
  assert.deepStrictEqual([again.messages - base.messages, again.chars - base.chars], [1, WH.soft.join('').length]);
});

// ---- Запрос к службе: planRequests, подсказка, «ты/вы», глоссарий, счёт DeepL ----
// Служба с ключом DeepL и маленькой игрой: герои и строки одного события (401 без 101 — по окну на строку)
async function tqEnv(t, { lines = [], actors = [] } = {}) {
  const rig = await wordsService(t);
  const secrets = require('../src/utils/secrets.js');
  secrets.setSavedSecret('deepl', 'k:fx');
  t.after(() => secrets.setSavedSecret('deepl', ''));
  rig.svc.retryMs = 0;
  const data = path.join(rig.root, 'G', 'www', 'data');
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(path.join(rig.root, 'G', 'www', 'js', 'plugins'), { recursive: true });
  fs.writeFileSync(path.join(rig.root, 'G', 'www', 'js', 'plugins.js'), 'var $plugins = [];');
  const w = (name, v) => fs.writeFileSync(path.join(data, `${name}.json`), JSON.stringify(v));
  w('System', { gameTitle: 'ゲーム', terms: { basic: [], commands: [], params: [], messages: {} }, switches: [''], variables: [''] });
  w('Actors', [null, ...actors.map((name, i) => ({ id: i + 1, name, profile: '', nickname: '', note: '' }))]);
  w('Map001', { displayName: '', note: '', events: [null, { id: 1, name: 'EV1', note: '', pages: [{ list: [...lines.map((l) => ({ code: 401, indent: 0, parameters: [l] })), { code: 0, indent: 0, parameters: [] }] }] }] });
  return rig;
}

test('перевод: целиком — только реплика с мягким переносом; \\V[n] перед частицей — мягкий, цвет-пункт и звук — жёсткие; подсказки из данных игры', () => {
  const { messageOf, notesOf, dbGender } = require('../src/utils/gametext.js');
  const LONG = 'あのねあのねあのねあのね、';
  assert.strictEqual(messageOf(['\\C[6]スライム\\C[0]', '\\C[3]攻撃力\\C[0]─35', '\\C[3]体力\\C[0]─8'], () => false), null, 'список характеристик — по строкам');
  assert.strictEqual(messageOf(['\\C[2]アリス\\C[0]：', 'はい。', 'それでは。'], () => false), null, 'подпись и строки без мягких границ — по строкам');
  const v = messageOf(['\\V[118] ', 'に手紙を渡しますか？'], () => false);
  assert.deepStrictEqual([v.body.soft, v.body.n], [[true], 1], 'код со значением перед частицей — одна фраза');
  assert.strictEqual(messageOf(['\\V[118]', '勝負だ！'], () => false), null, 'без частицы — отдельно');
  assert.strictEqual(messageOf(['あのねあのねあのねあのね。', '\\C[2]アリス\\C[0]が来た'], () => false), null, 'строка с цветом после конца фразы — новый пункт');
  assert.deepStrictEqual(messageOf([LONG, '\\C[2]アリス\\C[0]が来た'], () => false).body.soft, [true], 'цвет посреди фразы — та же фраза');
  assert.deepStrictEqual(messageOf([LONG, 'それはね、とても', 'あっ♪'], () => false).body.soft, [true, false], 'строка из звуков — граница жёсткая');
  // Подсказки: говорящий — из подписи и окна имени, строки реплики по строкам знают её текст, варианты ответа — вопрос
  const list = [
    { code: 101, parameters: ['Face', 0, 0, 2, ''] }, { code: 401, parameters: ['\\C[2]店員\\C[0]：'] },
    { code: 401, parameters: ['いらっしゃいませ。'] }, { code: 401, parameters: ['何にしますか？'] },
    { code: 102, parameters: [['買う', 'やめる'], 1, 0, 2, 0] },
    { code: 101, parameters: ['', 0, 0, 2, ''] }, { code: 401, parameters: ['\\N<リオ>オレと一緒にあっちの森の奥まで来て'] }, { code: 401, parameters: ['くれないか'] },
    { code: 0, parameters: [] },
  ];
  const n = notesOf([['Map001', { events: [null, { pages: [{ list }] }] }], ['Items', [null, { id: 1, name: '薬草', description: 'HPを回復する。' }]],
    ['Actors', [null, { id: 1, name: 'ユウ', profile: '村の少年。', nickname: '' }, { id: 2, name: 'リオ', profile: '', nickname: '' }]], ['System', { partyMembers: [1], terms: { messages: { victory: '%1の勝利！' } } }]]);
  assert.deepStrictEqual(n.lines.get('いらっしゃいませ。'), { kind: 'dialogue', speaker: '店員', face: true, message: 'いらっしゃいませ。 何にしますか？' });
  assert.deepStrictEqual(n.lines.get('\\C[2]店員\\C[0]：').kind, 'label');
  assert.deepStrictEqual(n.lines.get('買う'), { kind: 'choice', question: 'いらっしゃいませ。 何にしますか？', speaker: '店員' });
  assert.deepStrictEqual(n.lines.get('\\N<リオ>オレと一緒にあっちの森の奥まで来て\nくれないか'), { kind: 'dialogue', speaker: 'リオ', face: false }, 'тело — под своим ключом, говорящий из окна имени');
  assert.deepStrictEqual([n.lines.get('HPを回復する。').kind, n.lines.get('%1の勝利！').kind], ['description', 'ui']);
  assert.strictEqual(n.player, 'ユウ');
  // Пол — по базе (описание героя, слова в имени), не по речи: リオ говорит «オレ», но пола в данных нет
  assert.deepStrictEqual([dbGender('ユウ', n.actors), dbGender('リオ', n.actors), dbGender('村の娘', n.actors)], ['m', '', 'f']);
});

test('перевод: текст — тире и «・» в начале строки — новый пункт; цвет в начале — пункт только у «\\C[n]…\\C[0]─/：» и после конца фразы; 「 без 」 склеивает строки', () => {
  const { messageOf } = require('../src/utils/gametext.js');
  const soft = (lines) => messageOf(lines, () => false)?.body.soft ?? null;
  // Сводка новостей (Copper Field): пункты «─…» по строкам, а не одним абзацем «…деятельности — В провинции Ордан…»
  assert.strictEqual(soft(['\\C[9]商人組合\\C[0]の動き', '─ヴェルディア港内での大規模な濃霧の影響でさらに運賃値上げか？', '─無許可営業の可能性がある屋台を何軒も撤去した模様',
    '─オルダン港では灯台の職人による試験点灯のようなものを目撃したとのこと']), null, 'пункты с «─»');
  for (const dash of ['―', '—', '・', '\\C[3]─']) assert.strictEqual(soft(['あのねあのねあのねあのねあのね', `${dash}それはね`]), null, dash);
  // Цвет — пункт списка (характеристика, подпись) или после конца фразы: граница жёсткая
  assert.strictEqual(soft(['オルダン祭り１２　オルダン名物花火の大輪', '\\C[3]情報\\C[0]─オルダン港名物の花火の大会だ！', '\\C[3]補正\\C[0]─４の屋台がルミナスコアの時入場料がなくなる！',
    '\\C[3]報酬\\C[0]─２８００G']), null, 'список «\\C[3]情報\\C[0]─…»');
  assert.strictEqual(soft(['あのねあのねあのねあのねあのね', '\\C[3]攻撃力：\\C[0]２０']), null, 'двоеточие внутри цвета');
  assert.strictEqual(soft(['あのねあのねあのねあのね。', '\\C[2]アリス\\C[0]が来た']), null, 'после конца фразы');
  // Цвет посреди фразы — слово, а не пункт: реплика целиком (Copper Field, сцена 6)
  assert.deepStrictEqual(soft(['平べったいほうのかごと', '姉のアンナ様と同じ柄の少し小さめのかごとどっちに', '\\C[27]焼きたてパンをつめ\\C[0]ましょうか？\\I[3]']), [true, true]);
  assert.deepStrictEqual(soft(['「峠道は急な坂と濃い霧がずっと続きます、', '　\\C[14]広場の道具屋で外套を買って出発する\\C[0]事をお勧め致します」']), [true]);
  assert.deepStrictEqual(soft(['\\C[6]スライム\\C[0]と\\C[6]ゴブリン\\C[0]の中に紛れた金色の一匹だけは見逃しちゃいけない！', '近くで見ないとわからないからそいつだけは最初に探して足の速い\\C[6]灰色狼\\C[0]や',
    '\\C[6]ケルベロス\\C[0]の相手は後に回す！ってのが賢いと思うぜ！']), [false, true]);
  // Кавычка открыта и не закрыта на строке — фраза идёт дальше, и после «…», «！», и на короткой строке
  assert.deepStrictEqual(soft(['「あの…走って薬を取って参りますので…', '　25000\\G程お借りできないでしょうか…」']), [true]);
  assert.deepStrictEqual(soft(['\\N<黒い影>「新航路の計画…南港は間に合うな…', '潮の流れを北の運河に引き込んでしまうとは…」']), [true], 'окно имени перед кавычкой');
  assert.deepStrictEqual(soft(['「なるほど！', 'そうだったのか。', 'じゃあ『本』を返して」', 'と言った。']), [true, true, false], 'середина цитаты — тоже; после 」 — как обычно');
  assert.strictEqual(soft(['「あのね」と言った。', 'それはね']), null, 'кавычка закрыта на той же строке');
  assert.strictEqual(soft(['「あのね…', '「それはね」']), null, 'новая кавычка — новый пункт');
  // Строка из звуков — жёсткая и в кавычках (своя таблица); пустая строка — не текст
  assert.strictEqual(soft(['「ちょ、ちょっと待ちなさいよ　　　　', '　ンッ・・・\\I[4]\\I[5]」', '　　　　　　　　']), null);
});

test('перевод: текст — цвет на шве кусков: \\C[0] из начала куска — в конец прошлого, пробел у шва один; чистка «силу \\C[0] и» и половины цитаты', () => {
  const { unitBack, unitPieces, unitShown, FLOW } = require('../src/utils/gametext.js');
  const { polish } = require('../src/utils/polish.js');
  // Ответ режется у пробела перед \C[0]: кусок «\C[0] и радиус» давал на экране «силу  и» (Copper Field, сцена 2b)
  assert.strictEqual(unitBack('усилил силу \\C[0] и радиус', ['タレナ港の風車を最大限に活用', 'フレイムランプの照度と高さ'], [true]), 'усилил силу\\C[0]\nи радиус');
  // Сохранённый перевод (и до этого правила): закрывающий — назад, открывающий с конца куска — вперёд, пробелы у кодов на шве — долой
  assert.deepStrictEqual(unitPieces('чтобы ты усилил силу \n\\C[0] и радиус действия \\C[4]\n заклинания\\C[0]', ['あ', 'い', 'う'], [true, true]).pieces,
    ['чтобы ты усилил силу\\C[0]', 'и радиус действия', '\\C[4]заклинания\\C[0]']);
  assert.deepStrictEqual(unitPieces('Я хочу, чтобы ты усилил \\C[4]силу\n\\C[0] и \\C[4]радиус действия \\C[0] заклинания', ['あ', 'い'], [true]).pieces,
    ['Я хочу, чтобы ты усилил \\C[4]силу\\C[0]', 'и \\C[4]радиус действия\\C[0] заклинания'], 'сцена 2b: и внутри куска код между двумя пробелами — один пробел');
  assert.deepStrictEqual(unitShown('силу\n\\C[0]\\C[4]и\\C[0] силой полёта', ['その渡り鳥の速度、体重、飛行力', 'を記録してるんだ！'], [true]), [`силу\\C[0]${FLOW}`, '\\C[4]и\\C[0] силой полёта']);
  assert.deepStrictEqual(unitPieces('　Отступ\n\\C[0]', ['あ', 'い'], [false]).pieces, ['　Отступ\\C[0]', ''], 'кусок из одного кода — к прошлому; отступ автора на месте');
  // Чистка: пробелы с обеих сторон закрытия цвета — один, после кода
  assert.strictEqual(polish('чтобы ты усилил силу \\C[0] и радиус', 'フレイムランプの\\C[4]威力\\C[0]と', 'ru'), 'чтобы ты усилил силу\\C[0] и радиус');
  // Половина цитаты (реплика по строкам): служба закрывает 「 без 」 и открывает строку с одной 」
  assert.strictEqual(polish('«Эй, погоди же ты...»　　', '「ちょ、ちょっと待ちなさいよ　　', 'ru'), '«Эй, погоди же ты...　　');
  assert.strictEqual(polish('　"Could I get around 25,000 \\G...?"', '　25000\\G程お借りできないでしょうか…」', 'en'), '　Could I get around 25,000 \\G...?"');
  assert.strictEqual(polish('“Um… so…', '「その…ので…', 'en'), '“Um… so…', 'закрывающей нет — нечего убирать');
  assert.strictEqual(polish('Он сказал: «Да»', '「はい」と言った', 'ru'), 'Он сказал: «Да»', 'цитата целиком — как есть');
  assert.strictEqual(polish('«Да»', '「はい', 'ru'), '«Да');
});

test('перевод: текст — сдвиг цвета (colourShifted): союз или кавычка снаружи в паре, доля цвета в разы иная; верный перевод — не сдвиг', () => {
  const { colourShifted } = require('../src/utils/polish.js');
  // Пара на союзе (Copper Field, Map038 ev16): повтор плоскими метками
  assert.strictEqual(colourShifted('その渡り鳥の\\C[4]速度\\C[0]、\\C[4]体重\\C[0]、\\C[4]飛行力\\C[0]\nを記録してるんだ！', 'Я наблюдаю за \\C[4]скоростью\\C[0], \\C[4]весом\\C[0]\n\\C[4]и\\C[0] силой полёта'), true);
  assert.strictEqual(colourShifted('特に高いところから鳴いてくる\\C[6]スピナー\\C[0]はすぐ撮りたいな！', 'Catch the Spinner \\C[6]and Spinner\\C[0] first!'), true, 'пара с союза');
  assert.strictEqual(colourShifted('なんと\\C[3]星のランプ\\C[0]が２個も屋根から転がり落ちてきた！', 'Не поверить, но упали целых два фонарика «\\C[3]» и «\\C[0]»!'), true, 'цвет снаружи кавычек');
  assert.strictEqual(colourShifted('\\C[4]メテオ\\C[0]は花火の名前だ！', '\\C[4]«Метеор» (\\C[0]) — это название фейерверка!'), true, 'пара кончается открывающей скобкой');
  assert.strictEqual(colourShifted('\\C[3]飾り風車（赤）\\C[0]を注文できるようになった！', '\\C[3]Теперь можно заказать декоративные ветряки (красные)\\C[0]!'), true, 'цвет на всю фразу');
  assert.strictEqual(colourShifted('\\C[4]北部街道を照らす大きなランタンを点灯する\\C[0]を詠唱する・・・', '\\C[4]Произношу\\C[0] заклинание, зажигающее большие фонари, которые освещают северную дорогу...'), true, 'цвет сжался');
  // Верно: название из иероглифов в переводе длиннее (вес иероглифа), союз внутри пары, цвет на месте, у автора так же
  assert.strictEqual(colourShifted('\\C[3]報酬\\C[0]─２８００G', '\\C[3]Вознаграждение\\C[0] — 2800 G'), false);
  assert.strictEqual(colourShifted('お前のために\\C[3]傘\\C[0]借りてきてやったんだよ！', 'Я специально для тебя \\C[3]зонтик\\C[0] одолжил и принёс!'), false);
  assert.strictEqual(colourShifted('\\C[3]剣と盾\\C[0]を手に入れた', 'Получены \\C[3]меч и щит\\C[0]'), false);
  assert.strictEqual(colourShifted('もし落とし物の届け出があったら\\C[3]保管\\C[0]してください\n正しく返せたらセイベル様にはごほうびも出ますよ！', 'Если принесут потерянную вещь, \\C[3]сохраните её\\C[0].\nЗа верный возврат Сэйбел получит награду!'), false);
  assert.strictEqual(colourShifted('Take the sword \\C[2]and\\C[0] the shield', 'Возьми меч \\C[2]и\\C[0] щит'), false, 'союз в цвете у автора');
  assert.strictEqual(colourShifted('色なし', 'без цвета'), false);
  assert.strictEqual(colourShifted('\\C[2]花\\C[0]', null), false);
});

test('перевод: текст — надписи над событиями (namePop): текст — строка игры, перевод в заметке с неразрывным пробелом, сдвиг и цвет целы; код игры их защищает', async (t) => {
  const { eachShown, codeStrings, makeGuard, notesOf } = require('../src/utils/gametext.js');
  const map = () => ({ displayName: '', note: '', events: [null,
    { id: 1, note: '<namePop:宿屋 0,-12 red>', pages: [{ list: [{ code: 0, parameters: [] }] }] },
    { id: 2, note: '<on11:A><NamePop:村長><get 402>', pages: [] },
    { id: 3, note: '<namePop:\\C[2]♥×\\V[118]>', pages: [] },
    { id: 4, note: '<namePop:武器屋 1,1>', pages: [{ list: [{ code: 355, parameters: ["if (name === '武器屋') go();"] }, { code: 0, parameters: [] }] }] },
    { id: 5, note: '', pages: [] }, null] });
  const data = map();
  const code = [];
  codeStrings('Map001', data, code);
  const guard = makeGuard({ scripts: code });
  const seen = [];
  eachShown('Map001', data, (s, set, kind) => { seen.push([s, kind, guard(s)]); if (!guard(s)) set(`Перевод ${s} <b>`); });
  assert.deepStrictEqual(seen, [['宿屋', 'label', false], ['村長', 'label', false], ['武器屋', 'label', true]], 'счётчик без текста — не строка; скрипт сравнивает с «武器屋» — защищена');
  const nb = '\u00A0';
  assert.deepStrictEqual(data.events.slice(1, 5).map((e) => e.note), [`<namePop:Перевод${nb}宿屋${nb}b 0,-12 red>`, `<on11:A><NamePop:Перевод${nb}村長${nb}b><get 402>`,
    '<namePop:\\C[2]♥×\\V[118]>', '<namePop:武器屋 1,1>']);
  // Как разбирает движок (DataManager.extractMetadata) и плагин (split(' ')): текст целиком, сдвиг и цвет на месте
  const meta = (note) => { const m = {}; for (const x of note.matchAll(/<([^<>:]+)(:?)([^>]*)>/g)) m[x[1]] = x[2] === ':' ? x[3] : true; return m; };
  assert.deepStrictEqual(meta(data.events[1].note).namePop.split(' '), [`Перевод${nb}宿屋${nb}b`, '0,-12', 'red']);
  assert.deepStrictEqual(Object.keys(meta(data.events[2].note)), ['on11', 'NamePop', 'get 402']);
  assert.deepStrictEqual(notesOf([['Map001', map()]]).lines.get('宿屋'), { kind: 'label', pop: true });
  // Через перевод игры: надпись в строках игры, служба её переводит, подстановка пишет перевод в заметку карты
  const rig = await wholeService(t);
  fs.writeFileSync(path.join(rig.data, 'Map003.json'), JSON.stringify(map()));
  await rig.db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  const text = await rig.svc.gameText('G');
  assert.ok(text.strings.includes('宿屋') && text.strings.includes('村長') && !text.strings.includes('武器屋') && text.display.includes('武器屋'), 'защищённая — только на экран');
  await rig.svc.translateGame('G', 'ru');
  assert.ok(rig.calls.flat().includes('宿屋'), JSON.stringify(rig.calls));
  const { contextOf } = require('../src/services/translate.js');
  assert.match(contextOf({ src: '宿屋', note: notesOf([['Map001', map()]]).lines.get('宿屋') }), /^Name label /, 'подсказка — подпись, не рассказ');
  const out = JSON.parse(await rig.svc.overlay('G', 'Map003', fs.readFileSync(path.join(rig.data, 'Map003.json'))));
  assert.strictEqual(out.events[1].note, `<namePop:[EN]${nb}宿屋 0,-12 red>`);
  assert.strictEqual(out.events[4].note, '<namePop:武器屋 1,1>');
});

test('перевод: запрос — подсказка с говорящим, полом, о ком речь и героем; «ты/вы» по реплике для ru и de, для en никогда; запросы по одной подсказке', () => {
  const { planRequests, formalityOf } = require('../src/services/translate.js');
  const words = new Map([
    ['リオ', { text: 'Рио', kind: 'speaker', gender: 'f' }], ['トルム', { text: 'Торум', kind: 'name', gender: 'f' }], ['ユウ', { text: 'Ю', kind: 'name', gender: '' }],
  ]);
  const game = { player: 'ユウ', actors: new Map([['ユウ', '村の少年。']]) };
  const say = (src, speaker) => ({ src, note: { kind: 'dialogue', speaker, face: true } });
  const units = [
    say('お前、トルムさんの所へ行ってこいよ。', 'リオ'), say('オレも行くぜ。', 'リオ'), say('いらっしゃいませ。何にいたしますか？', '店員'),
    say('よし、行こうぜ！', 'リオ'), { src: 'はい', note: { kind: 'choice', question: '本当に行くの？', speaker: '' } }, { src: 'HPを50回復する。', note: { kind: 'description' } },
  ];
  const ru = planRequests(units, 'ru', words, { game });
  const got = ru.requests.map((r) => [r.items.map((x) => x.src), r.context, r.formality]);
  assert.deepStrictEqual(got, [
    [['お前、トルムさんの所へ行ってこいよ。'], 'Speaker: Рио (female). Mentioned: Торум (female). Player: male. Fantasy RPG dialogue.', 'prefer_less'],
    [['オレも行くぜ。', 'よし、行こうぜ！'], 'Speaker: Рио (female). Player: male. Fantasy RPG dialogue.', 'prefer_less'],
    [['いらっしゃいませ。何にいたしますか？'], 'Speaker: 店員. Player: male. Fantasy RPG dialogue.', ''],
    [['はい'], 'Answer options for the player in a Fantasy RPG. Question: 本当に行くの？', ''],
    [['HPを50回復する。'], 'Item or skill description in a Fantasy RPG.', ''],
  ], JSON.stringify(got));
  assert.deepStrictEqual(ru.requests[1].texts, ['オレも行くぜ。', 'よし、行こうぜ！'], 'одинаковая подсказка — один запрос');
  assert.ok(planRequests(units, 'en', words, { game }).requests.every((r) => !r.formality), 'en — без «ты/вы»');
  assert.ok(planRequests(units, 'de', words, { game }).requests.some((r) => r.formality === 'prefer_less'));
  // Пол — только из слов игры и базы: без пола в словах «オレ» мужчиной не делает
  const noGender = new Map(words);
  noGender.set('リオ', { text: 'Рио', kind: 'speaker', gender: '' });
  assert.ok(planRequests([say('オレも行くぜ。', 'リオ')], 'ru', noGender).requests[0].context.startsWith('Speaker: Рио. '));
  // Вежливое и служащий — параметр не шлём; простая речь — prefer_less
  assert.deepStrictEqual([formalityOf('お前、ここで何してるんだ？', '', 'ru'), formalityOf('ここで何してるんだ？', '受付', 'de'), formalityOf('なぜ来たの？', '', 'ru'), formalityOf('お前だ', '', 'en')],
    ['prefer_less', '', '', '']);
  // Другая служба подсказку и «ты/вы» не знает — все куски одной очередью; DeepL отказал на подсказку — тоже
  assert.deepStrictEqual(planRequests(units, 'ru', words, { game, engine: 'microsoft' }).requests.map((r) => [r.items.length, r.context, r.formality]), [[6, '', '']]);
  assert.deepStrictEqual(planRequests(units, 'ru', words, { game, contextOff: true }).requests.map((r) => [r.items.length, r.context, r.formality]), [[6, '', '']]);
});

test('перевод: окно имени \\N<…> — имя из слов игры, службе не уходит, код как был; тело без «: » в начале; без перевода имени — как раньше', () => {
  const { planRequests, readAnswer } = require('../src/services/translate.js');
  const { soundOf } = require('../src/utils/sounds.js');
  const words = new Map([['ナツ', { text: 'Нацу', kind: 'speaker' }], ['リオ', { text: 'Рио', kind: 'speaker' }]]);
  const lines = ['\\N<リオ>：皆の前でこの歌を披露できて本当に', 'よかったと思うよ'];
  const plan = planRequests([{ src: '\\N<ナツ>…っはぁ…' }, { src: lines.join('\n'), lines, soft: [true], note: { kind: 'dialogue', speaker: 'リオ' } },
    { src: '\\n<ナツ>' }, { src: '\\N<リオ>、はい。' }, { src: '\\N<だれか>こんにちは。' }], 'en', words);
  // Вздох после окна имени и окно имени без текста — без службы
  assert.deepStrictEqual(plan.local, [{ src: '\\N<ナツ>…っはぁ…', text: `\\N<Нацу>${soundOf('…っはぁ…', 'en')}` }, { src: '\\n<ナツ>', text: '\\n<Нацу>' }]);
  const sent = plan.requests.flatMap((r) => r.texts);
  assert.ok(sent.every((x) => !/リオ|ナツ/.test(x)), 'имя в окне службе не уходит: ' + JSON.stringify(sent));
  assert.ok(sent.includes('皆の前でこの歌を披露できて本当によかったと思うよ'), 'тело — без окна имени и без «：» в начале');
  assert.ok(sent.includes('はい。'));
  assert.ok(sent.includes('<c i="0">だれか</c>こんにちは。'), 'имени нет в словах — окно уходит парной меткой, как раньше');
  const item = (src) => plan.requests.flatMap((r) => r.items).find((x) => x.src === src);
  const body = readAnswer(item(lines.join('\n')), ': I am so glad I could do this in front of everyone', { lines, soft: [true] });
  assert.ok(body.startsWith('\\N<Рио>I am') && body.split('\n').length === 2, body);
  assert.strictEqual(readAnswer(item('\\N<リオ>、はい。'), ', Yes.'), '\\N<Рио>Yes.');
});

test('перевод: окно имени с цветом или шрифтом внутри («\\n<\\c[27]リゼ\\c>») — имя из слов игры, коды как были; буква кода — не слово', () => {
  const { planRequests, readAnswer } = require('../src/services/translate.js');
  const { nameBoxOf, spaceCodes, restore, codeSet, messageOf } = require('../src/utils/gametext.js');
  const { candidatesOf } = require('../src/utils/terms.js');
  // Коды оформления — часть open и close, имя — только текст; коды со значением (\N[1], \V[12]) — окно остаётся кодом
  assert.deepStrictEqual(nameBoxOf('\\n<\\c[27]リゼ\\c>What?'), { lead: '', open: '\\n<\\c[27]', name: 'リゼ', close: '\\c>', rest: 'What?' });
  assert.strictEqual(nameBoxOf('\\n<\\fn[TitleFont]\\c[24]伊尔梅拉>你好').name, '伊尔梅拉');
  assert.strictEqual(nameBoxOf('\\nr<\\C[202]Девушка\\C[0]>Да').close, '\\C[0]>');
  assert.strictEqual(nameBoxOf('\\n<\\N[1]>Hi'), null);
  assert.strictEqual(nameBoxOf('\\n<Mila (lv.\\V[12])>Hi'), null);
  // Реплика с таким окном — единица, как с обычным окном имени (окно — не тег плагина)
  assert.ok(messageOf(['\\n<\\c[27]リゼ\\c>Just because you learned to bake a proper loaf, I am not bragging too much,', 'am I...！'])?.body);
  // Говорящий в словах игры — имя без кодов
  const map = { events: [null, { pages: [{ list: [{ code: 101, parameters: ['', 0, 0, 2] }, { code: 401, parameters: ['\\n<\\c[27]リゼ\\c>What?'] }, { code: 0, parameters: [] }] }] }] };
  assert.deepStrictEqual(candidatesOf([['Map001', map]]).map((c) => [c.src, c.kind]), [['リゼ', 'speaker']]);
  // Имя из слов игры, коды на месте; имени нет в словах — пара с кодами внутри, имя переводит служба
  const words = new Map([['リゼ', { text: 'Лизе', kind: 'speaker' }], ['Kain', { text: 'Кейн', kind: 'name' }]]);
  const plan = planRequests([{ src: '\\n<\\c[27]リゼ\\c>What is this?' }, { src: '\\n<\\c[1]Kain\\c>' }, { src: '\\n<\\c[3]ガレリック\\c>Hi' }], 'ru', words);
  assert.deepStrictEqual(plan.local, [{ src: '\\n<\\c[1]Kain\\c>', text: '\\n<\\c[1]Кейн\\c>' }]);
  const items = plan.requests.flatMap((r) => r.items);
  assert.deepStrictEqual(items.map((x) => x.text), ['What is this?', '<c i="0"><x i="1"/>ガレリック<x i="2"/></c>Hi']);
  assert.strictEqual(readAnswer(items[0], 'Что это?'), '\\n<\\c[27]Лизе\\c>Что это?');
  assert.strictEqual(readAnswer(items[1], '<c i="0"><x i="1"/>Гоблид<x i="2"/></c>Привет'), '\\n<\\c[3]Гоблид\\c>Привет');
  // Правка руками и импорт: имя в окне в сверку кодов не входит, коды оформления — входят
  assert.deepStrictEqual(codeSet('\\n<\\c[27]リゼ\\c>What?'), codeSet('\\n<\\c[27]Лизе\\c>Что?'));
  assert.notDeepStrictEqual(codeSet('\\n<\\c[27]リゼ\\c>What?'), codeSet('\\n<Лизе>Что?'));
  // Буква кода (\n, \nc, \fb) — не слово: пробела после неё нет (было «\n <…>», окно имени ломалось); между словами — как раньше
  assert.strictEqual(restore('<x i="0"/><x i="1"/>Он…', ['\\n', '<\\c[1]ケイン\\c>']), '\\n<\\c[1]ケイン\\c>Он…');
  assert.strictEqual(spaceCodes('\\nc<\\C[2]Lise\\C[0]>Он'), '\\nc<\\C[2]Lise\\C[0]>Он');
  assert.strictEqual(spaceCodes('\\fb\\C[2]Привет\\C[0]'), '\\fb\\C[2]Привет\\C[0]');
  assert.strictEqual(spaceCodes('одна\\C[2]дочь\\C[0]'), 'одна \\C[2]дочь\\C[0]');
});

test('перевод: реплика без мягкого переноса — по строкам с текстом реплики в подсказке, с мягким — одним куском; звуки службе не уходят', async (t) => {
  const { FLOW } = require('../src/utils/gametext.js');
  const { soundOf } = require('../src/utils/sounds.js');
  const V = ['\\V[118] ', 'に手紙を渡しますか？'];
  const rude = ['お前、ここで何してるんだ？', 'さっさと帰れ。'];
  const breath = ['あのねあのねあのねあのね、', 'それはね', 'あっ♪'];
  const { svc, db, data } = await wholeService(t, [...wholeMsg(V), ...wholeMsg(rude), ...wholeMsg(breath), ...wholeMsg(['どきっ♪'])]);
  const sent = [];
  const strip = (x) => x.replace(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]+/gu, 'ja');
  svc.engines.deepl = async (texts, lang, key, opts) => {
    sent.push({ texts: texts.slice(), opts: opts || null });
    return texts.map((x) => (x.startsWith('<x i="0"/>に手紙') ? 'Give <x i="0"/>?' : x.includes('お前がそんな') ? 'I never thought you would look like that.<x i="0"/>"Thank you"' : `[T] ${strip(x)}`));
  };
  await db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  await svc.translateGame('G', 'ru');
  assert.strictEqual(sent.filter((r) => r.texts.some((x) => x.includes('お前がそんな'))).length, 1, 'реплика с мягким переносом — одним куском');
  const hard = sent.find((r) => r.texts.includes('はい。'));
  assert.ok(hard.texts.includes('それでは行きましょう。') && / Message: はい。 それでは行きましょう。$/.test(hard.opts?.context), JSON.stringify(hard));
  const r = sent.find((x) => x.texts.includes(rude[0]));
  assert.deepStrictEqual([r.texts.includes(rude[1]), r.opts?.formality], [true, 'prefer_less'], 'простая речь — «ты», строки реплики — одним запросом');
  assert.ok(!sent.find((x) => x.texts.some((s) => s.includes('本当ですか'))).opts?.formality, 'вежливая реплика — без параметра');
  // Звуки: строка-звук службе не уходит, внутри тела — меткой; на экране — своя таблица
  const all = sent.flatMap((x) => x.texts);
  assert.ok(all.every((x) => !/あっ♪|どきっ/.test(x)), JSON.stringify(all));
  const shown = wholeLists(JSON.parse(await svc.overlay('G', 'Map002', fs.readFileSync(path.join(data, 'Map002.json'))))).filter((c) => c.code === 401).map((c) => c.parameters[0]);
  const at = (l) => shown[wholeLists(JSON.parse(fs.readFileSync(path.join(data, 'Map002.json'), 'utf8'))).filter((c) => c.code === 401).findIndex((c) => c.parameters[0] === l)];
  assert.deepStrictEqual([at(V[0]), at(V[1])], [`Give${FLOW}`, '\\V[118]?'], 'код со значением получает свой кусок — \\V[118] не повторяется');
  assert.deepStrictEqual([at('あっ♪'), at('どきっ♪')], [soundOf('あっ♪', 'ru'), soundOf('どきっ♪', 'ru')]);
  // en: «ты/вы» не шлём никогда
  sent.length = 0;
  await svc.translateGame('G', 'en');
  assert.ok(sent.length && sent.every((x) => !x.opts?.formality));
});

test('перевод: DeepL — show_billed_characters, tag_handling v2 и formality в запросе; счёт месяца — по billed_characters; лимит — из /v2/usage', async (t) => {
  const { svc } = await tqEnv(t, { lines: ['こんにちは。'] });
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    bodies.push([String(url), JSON.parse(opts.body)]);
    return new Response(JSON.stringify({ translations: JSON.parse(opts.body).text.map((x, k) => ({ text: `т${k}`, billed_characters: 4 + k })) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  const out = await svc.send('deepl', ['\\C[2]こんにちは\\C[0]', 'さようなら'], ['<c i="0">こんにちは</c>', 'さようなら'], 'ru', { formality: 'prefer_less', context: 'Speaker: Рио.' });
  assert.deepStrictEqual([...out], ['т0', 'т1']);
  const [url, body] = bodies[0];
  assert.ok(url.startsWith('https://api-free.deepl.com/v2/translate'));
  assert.deepStrictEqual([body.show_billed_characters, body.tag_handling, body.tag_handling_version, body.formality, body.context], [true, 'xml', 'v2', 'prefer_less', 'Speaker: Рио.']);
  assert.ok(!['model_type', 'custom_instructions', 'style_id', 'split_sentences', 'preserve_formatting'].some((k) => k in body), 'бесполезное по замеру не шлём');
  assert.strictEqual(await svc.usage('deepl'), 9, 'в счёт — сколько взял DeepL (4 + 5), а не длина строк с кодами');
  await svc.send('deepl', ['a'], ['a'], 'en', null);
  assert.ok(!('formality' in bodies[1][1]) && !('context' in bodies[1][1]));
  // Лимит месяца — у ключа свой: что сказал /v2/usage, то и помним; DeepL не ответил — помним прежний
  svc.quota = { deepl: async () => ({ ok: true, limit: 1000000, used: 613040, left: 386960 }) };
  assert.strictEqual((await svc.estimate('G', 'ru')).left, 386960);
  svc.quota = { deepl: async () => ({ ok: null }) };
  assert.strictEqual((await svc.estimate('G', 'ru')).left, 1000000 - (await svc.usage('deepl')));
  assert.strictEqual(svc.FREE.deepl, 0, 'своего числа для DeepL нет');
});

test('перевод: глоссарий DeepL — имя установки; 456 при создании — свои убраны, одна новая попытка; чужой свежий не трогаем, брошенный убираем', async (t) => {
  const { QuotaError } = require('../src/services/translate.js');
  const { svc } = await tqEnv(t);
  const name = await svc.glossaryName();
  assert.match(name, /^mimikin-[0-9a-f]{8}$/);
  const day = 24 * 3600 * 1000;
  const ago = (ms) => new Date(Date.now() - ms).toISOString();
  let list = [
    { glossary_id: 'own', name, creation_time: ago(60000) }, { glossary_id: 'fresh', name: 'mimikin-0badf00d', creation_time: ago(3600000) },
    { glossary_id: 'stale', name: 'mimikin-0badf00d', creation_time: ago(2 * day) }, { glossary_id: 'legacy', name: 'mimikin', creation_time: ago(3 * day) },
    { glossary_id: 'user', name: 'my words', creation_time: ago(30 * day) },
  ];
  const deleted = [];
  const posts = [];
  let refuse = 1;
  t.mock.method(globalThis, 'fetch', async (url, opts = {}) => {
    const json = (status, v) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });
    if (opts.method === 'DELETE') {
      const id = decodeURIComponent(String(url).split('/').pop());
      deleted.push(id);
      list = list.filter((g) => g.glossary_id !== id);
      return new Response(null, { status: 204 });
    }
    if (opts.method === 'POST') { posts.push(JSON.parse(opts.body)); return refuse-- > 0 ? json(456, { message: 'Too many glossaries' }) : json(201, { glossary_id: 'new' }); }
    return json(200, { glossaries: list });
  });
  assert.strictEqual(await svc.createGlossary('ja', 'ru', [['虹の村', 'Амина']]), 'new');
  assert.strictEqual(posts.length, 2, 'одна новая попытка');
  assert.ok(posts.every((b) => b.name === name), 'имя — своей установки');
  assert.deepStrictEqual(deleted.sort(), ['legacy', 'own', 'stale'], 'свой и брошенные убраны; чужой свежий и не наш — нет');
  // Снова 456 — глоссарий держит другой сервер: в журнал настоящая причина, это не лимит месяца; попыток две
  posts.length = 0;
  refuse = 5;
  await assert.rejects(svc.createGlossary('ja', 'ru', [['虹の村', 'Амина']]), (e) => /другим сервером/.test(e.message) && /Too many glossaries/.test(e.message) && !(e instanceof QuotaError));
  assert.strictEqual(posts.length, 2);
  // При старте — та же уборка: свой убирается, чужой свежий остаётся
  list.push({ glossary_id: 'own2', name, creation_time: ago(1000) });
  deleted.length = 0;
  assert.strictEqual(await svc.cleanGlossaries(), 1);
  assert.deepStrictEqual(deleted, ['own2']);
  let cleaned = 0;
  svc.cleanGlossaries = async () => { cleaned++; return 0; };
  await svc.recover();
  assert.strictEqual(cleaned, 1, 'уборка — при старте сервера');
});

test('перевод: глоссарий — только имена с проверенным переводом; кана или «deepl.internal» после глоссария — этот кусок ещё раз без него', async (t) => {
  const { glossaryEntries } = require('../src/services/translate.js');
  const g = Object.fromEntries(glossaryEntries(new Map([
    ['虹の村', { text: 'Амина', kind: 'name' }], ['カード', { text: 'Карты', kind: 'name' }], ['プレイ', { text: 'Играть', kind: 'word' }],
    ['ヨシッ', { text: 'Есть!', kind: 'speaker' }], ['デース', { text: 'Дес', kind: 'speaker' }], ['ゲーム', { text: 'играть', kind: 'name' }],
    ['ポーション', { text: 'Зелье', kind: 'item' }], ['オイ', { text: 'Эй', kind: 'speaker' }], ['ヒバリ', { text: 'ヒバリ', kind: 'speaker' }],
  ]), 'ru'));
  assert.ok(g['虹の村'] === 'Амина' && g['虹の村ちゃん'] === 'Амина' && Object.keys(g).every((k) => k.startsWith('虹の村')), JSON.stringify(g));
  const { svc, db } = await tqEnv(t, { actors: ['虹の村'], lines: ['興味深いわ…', '補正がかかった。', 'こんにちは。'] });
  const calls = [];
  svc.engines = { deepl: async (texts, lang, key, opts) => {
    calls.push([texts.slice(), opts?.glossary || null]);
    return texts.map((x) => {
      if (x === '虹の村') return 'Амина';
      if (opts?.glossary && x === '興味深いわ…') return '興味深いわ…';
      if (opts?.glossary && x === '補正がかかった。') return 'deepl.internal補正 сработал.';
      return `[RU] ${x.length}`;
    });
  } };
  const made = [];
  svc.glossaries = { create: async (k, s, l, entries) => { made.push(Object.fromEntries(entries)); return 'g1'; }, remove: async () => {} };
  await svc.setLang('G', 'ru');
  await svc.running;
  assert.strictEqual(made[0]['虹の村'], 'Амина');
  const again = calls.filter(([, gl]) => !gl).flatMap(([x]) => x).filter((x) => x !== '虹の村');
  assert.deepStrictEqual(again.sort(), ['興味深いわ…', '補正がかかった。'].sort(), 'без глоссария — только эти два куска');
  for (const s of ['興味深いわ…', '補正がかかった。', 'こんにちは。']) {
    const row = await db.get('SELECT text FROM translations WHERE src = ? AND lang = ?', [s, 'ru']);
    assert.ok(row && !/deepl\.internal|[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u.test(row.text), `${s} → ${row?.text}`);
  }
  assert.deepStrictEqual([(await svc.status('G')).state, (await svc.status('G')).failed], ['done', 0]);
});

// ---- Очередь и живучесть перевода: порядок игры, «сначала то, где играют», сам продолжит,
// DeepL вернулся по /v2/usage, сбой связи — кодом, потрачено по службам, имена после Microsoft, «заново» по службе ----
// Игра с картами и переходами: старт — Map003 → Map005 → Map002; Map004 никуда не ведёт из старта, но сама ведёт на Map001 и
// зовёт общее событие 2 (а оно — 3). Реплика из двух строк с мягким переносом — тело целиком
function queueGame(root, { start = 3 } = {}) {
  const data = path.join(root, 'G', 'www', 'data');
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(path.join(root, 'G', 'www', 'js', 'plugins'), { recursive: true });
  fs.writeFileSync(path.join(root, 'G', 'www', 'js', 'plugins.js'), 'var $plugins = [{"name":"Menu","status":true,"parameters":{"Title":"冒険の書"}}];');
  const w = (name, v) => fs.writeFileSync(path.join(data, `${name}.json`), JSON.stringify(v));
  const say = (...ls) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, ''] }, ...ls.map((l) => ({ code: 401, indent: 0, parameters: [l] }))];
  const go = (n) => ({ code: 201, indent: 0, parameters: [0, n, 1, 1, 2, 0] });
  const call = (n) => ({ code: 117, indent: 0, parameters: [n] });
  const end = { code: 0, indent: 0, parameters: [] };
  const map = (...list) => ({ displayName: '', note: '', events: [null, { id: 1, name: 'EV1', note: '', pages: [{ list: [...list.flat(), end] }] }] });
  w('System', { gameTitle: 'ゲーム', currencyUnit: 'G', startMapId: start, elements: [''], skillTypes: [''], weaponTypes: [''], armorTypes: [''], equipTypes: [''],
    terms: { basic: [], commands: [], params: [], messages: {} }, switches: [''], variables: [''] });
  w('Actors', [null, { id: 1, name: 'クレア', nickname: '', profile: '', note: '' }]);
  w('Map004', map(say('四番目のマップです。'), go(1), call(2)));
  w('Map001', map(say('一番目のマップです。')));
  w('Map005', map(say('五番目のマップです。'), go(2)));
  w('Map003', map(say('始まりの村へようこそ。'), say('お前がそんな顔をして', 'いるなんて思わなかったよ。'), say('またね。'), go(5)));
  w('Map002', map(say('二番目のマップです。')));
  w('CommonEvents', [null, { id: 1, name: 'c1', list: [...say('共通の出来事です。'), end] }, { id: 2, name: 'c2', list: [...say('二番目の共通。'), call(3), end] },
    { id: 3, name: 'c3', list: [...say('三番目の共通。'), end] }]);
  w('Troops', [null, { id: 1, name: 't1', pages: [{ list: [...say('敵が現れた！'), end] }] }]);
  return data;
}
const BODY = 'お前がそんな顔をして\nいるなんて思わなかったよ。';

// Сервис перевода на базе в памяти с ключом DeepL (как p2Env) и маленькая игра: строки 401 — по окну на строку
async function queueEnv(t) {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { TranslateService } = require('../src/services/translate.js');
  const secrets = require('../src/utils/secrets.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-queue-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  await db.exec(`CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
  await db.exec(`CREATE TABLE game_translation (id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, engine TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0,
    check_at INTEGER NOT NULL DEFAULT 0, check_result TEXT NOT NULL DEFAULT '', style TEXT NOT NULL DEFAULT '{}')`);
  await db.exec(`CREATE TABLE terms (game TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL, src TEXT NOT NULL, text TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'word', origin TEXT NOT NULL DEFAULT 'auto', gender TEXT NOT NULL DEFAULT '', prev TEXT NOT NULL DEFAULT '',
    at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game, lang, src))`);
  secrets.setSavedSecret('deepl', 'k:fx');
  t.after(() => secrets.setSavedSecret('deepl', ''));
  const svc = new TranslateService();
  svc.setDependencies({ dbService: { get: () => db }, gamesDir: root });
  svc.retryMs = 0;
  svc.termPacks = [];
  svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  return { svc, db, root };
}
function lineGame(root, { actors = [], lines = [] } = {}) {
  const data = path.join(root, 'G', 'www', 'data');
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(path.join(root, 'G', 'www', 'js', 'plugins'), { recursive: true });
  fs.writeFileSync(path.join(root, 'G', 'www', 'js', 'plugins.js'), 'var $plugins = [];');
  const w = (name, v) => fs.writeFileSync(path.join(data, `${name}.json`), JSON.stringify(v));
  w('System', { gameTitle: 'ゲーム', currencyUnit: 'G', elements: [''], skillTypes: [''], weaponTypes: [''], armorTypes: [''], equipTypes: [''],
    terms: { basic: [], commands: [], params: [], messages: {} }, switches: [''], variables: [''] });
  w('Actors', [null, ...actors.map((name, i) => ({ id: i + 1, name, nickname: '', profile: '', note: '' }))]);
  w('Map001', { displayName: '', note: '', events: [null, ...lines.map((l, i) => ({ id: i + 1, name: `EV${i + 1}`, note: '',
    pages: [{ list: [{ code: 401, indent: 0, parameters: [l] }, { code: 0, indent: 0, parameters: [] }] }] }))] });
  return data;
}

test('перевод: очередь — порядок игры: база и меню, общие события, отряды, карты от стартовой по переходам, остальные по номеру; реплика — на месте первой строки', async (t) => {
  const { BATCH } = require('../src/services/translate.js');
  const { svc, root } = await queueEnv(t);
  queueGame(root);
  const text = await svc.gameText('G');
  const order = ['クレア', '冒険の書', '共通の出来事です。', '二番目の共通。', '三番目の共通。', '敵が現れた！', '始まりの村へようこそ。', BODY, 'またね。',
    '五番目のマップです。', '二番目のマップです。', '一番目のマップです。', '四番目のマップです。'];
  assert.deepStrictEqual(text.all.filter((s) => order.includes(s)), order, 'старт Map003 → Map005 → Map002, потом Map001 и Map004 по номеру');
  assert.ok(!text.all.includes('お前がそんな顔をして'), 'строка тела — внутри тела, отдельно не переводится');
  assert.deepStrictEqual(text.links.get('Map004'), { maps: ['Map001'], commons: [2] });
  // Перевод идёт тем же порядком: после слов игры — меню, события, карта старта раньше прочих
  const prev = JSON.parse(JSON.stringify(BATCH));
  BATCH.deepl.lines = 2;
  t.after(() => Object.assign(BATCH, prev));
  const sent = [];
  svc.engines = { deepl: async (texts) => { sent.push(...texts); return texts.map((x) => (x === 'クレア' ? 'Claire' : `EN${x.length}`)); } };
  svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  await svc.setLang('G', 'en');
  await svc.running;
  const at = (s) => sent.findIndex((x) => x.includes(s));
  assert.ok(at('クレア') === 0 && at('冒険の書') < at('共通の出来事') && at('敵が現れた') < at('始まりの村') && at('始まりの村') < at('一番目のマップ'), sent.join(' | '));
  assert.ok(at('お前がそんな顔') > at('始まりの村') && at('お前がそんな顔') < at('またね'), 'реплика целиком — между соседними строками своей карты');
});

test('перевод: очередь — карта, которую попросила игра, идёт первой вместе с соседними и вызванными общими событиями; сервер игр её называет', async (t) => {
  const { svc, root } = await queueEnv(t);
  queueGame(root);
  const sent = [];
  let asked = 0;
  svc.engines = {
    deepl: async (texts) => {
      // Пока переводятся слова игры, игрок вошёл на Map004 (сервер игр отдал data/Map004.json)
      if (!asked++) assert.ok(svc.want('G', 'Map004'));
      sent.push(...texts);
      return texts.map((x) => (x === 'クレア' ? 'Claire' : `EN${x.length}`));
    },
  };
  svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  assert.strictEqual(svc.want('G', 'Map004'), false, 'перевод не идёт — поднимать нечего');
  await svc.setLang('G', 'en');
  assert.ok(!svc.want('Other', 'Map004') && !svc.want('G', 'System'), 'чужая игра и не карта — мимо');
  await svc.running;
  assert.strictEqual((await svc.status('G')).state, 'done');
  const at = (s) => sent.findIndex((x) => x.includes(s));
  // Сама карта, соседняя по переходу (Map001), и общие события по цепочке вызовов (2 → 3) — раньше меню, старта и прочих
  for (const s of ['四番目のマップ', '一番目のマップ', '二番目の共通', '三番目の共通']) {
    assert.ok(at(s) > 0 && at(s) < at('冒険の書') && at(s) < at('始まりの村') && at(s) < at('共通の出来事'), `${s}: ${sent.join(' | ')}`);
  }
  assert.ok(at('クレア') === 0, 'слова игры — всё равно первыми: из них глоссарий');
  assert.ok(at('五番目のマップ') > at('始まりの村'), 'карта без связи с запрошенной — своим порядком');

  // Сервер игр: запрос data/MapNNN.json при включённом переводе называет карту сервису
  const { play, root: games, raw, gameUrl } = await mapsRig(t);
  const dir = path.join(games, 'Game', 'data');
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, 'Map007.json'), JSON.stringify({ events: [] }));
  const wanted = [];
  play.setTranslation({ langOf: async () => 'en', overlay: async () => null, want: (id, name) => wanted.push([id, name]), langs: ['en'] });
  assert.strictEqual((await raw(`${await gameUrl('Game')}/data/Map007.json`)).status, 200);
  assert.deepStrictEqual(wanted, [['Game', 'Map007']]);
});

// ---- Перевод по ходу игры («только то, во что играю»): база при включении, карта — когда игрок на неё вошёл,
// событие — когда его реплика ещё японская; ожидание с пределом, режим «вся игра» по кнопке ----
// Игра для перевода по ходу. Старт Map001 ведёт на Map002, Map003 (большая: сверх предела — при входе только название и
// автозапуск), Map004 и Map007 (сосед сверх запаса); Map002 зовёт общее событие 1, Map004 — 2 (а оно 3: вместе сверх предела),
// событие 2 карты Map003 — общее 4. Map005 ни с чем не связана, у Map006 текста нет. Пределы теста — playEnv: карта 25 знаков,
// соседи 30. p — приставка ко всем репликам: у второй игры свои строки (словарь общий на все игры)
function playGame(root, id = 'G', p = '') {
  const data = path.join(root, id, 'www', 'data');
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(path.join(root, id, 'www', 'js', 'plugins'), { recursive: true });
  fs.writeFileSync(path.join(root, id, 'www', 'js', 'plugins.js'), `var $plugins = [{"name":"Menu","status":true,"parameters":{"Title":"${p}冒険の書"}}];`);
  const w = (name, v) => fs.writeFileSync(path.join(data, `${name}.json`), JSON.stringify(v));
  const say = (l) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, ''] }, { code: 401, indent: 0, parameters: [p + l] }];
  const go = (n) => ({ code: 201, indent: 0, parameters: [0, n, 1, 1, 2, 0] });
  const call = (n) => ({ code: 117, indent: 0, parameters: [n] });
  const end = { code: 0, indent: 0, parameters: [] };
  const ev = (k, list, trigger = 0) => ({ id: k, name: `EV${k}`, note: '', pages: [{ trigger, list: [...list.flat(), end] }] });
  const map = (evs, displayName = '') => ({ displayName, note: '', events: [null, ...evs] });
  w('System', { gameTitle: 'ゲーム', currencyUnit: 'G', startMapId: 1, elements: [''], skillTypes: [''], weaponTypes: [''], armorTypes: [''], equipTypes: [''],
    terms: { basic: [], commands: [], params: [], messages: {} }, switches: [''], variables: [''] });
  w('Actors', [null, { id: 1, name: `${p}クレア`, nickname: '', profile: '', note: '' }]);
  w('Map001', map([ev(1, [say('始まりの村へようこそ。'), go(2), go(3), go(4), go(7)])]));
  w('Map002', map([ev(1, [say('二番目のマップです。'), call(1)])]));
  w('Map003', map([ev(1, [say('自動で始まる話です。')], 3), ev(2, [say('長い話その一です。'), call(4)]), ev(3, [say('長い話その二です。')])], `${p}おおきな町`));
  w('Map004', map([ev(1, [say('四番目のマップです。'), call(2)])]));
  w('Map005', map([ev(1, [say('五番目のマップです。')])]));
  w('Map006', map([]));
  w('Map007', map([ev(1, [say('ななばんめのマップのお話です。')])]));
  w('CommonEvents', [null, { id: 1, name: 'c1', list: [...say('共通の出来事です。'), end] }, { id: 2, name: 'c2', list: [...say('二番目の共通の長いお話です。'), call(3), end] },
    { id: 3, name: 'c3', list: [...say('三番目の共通の長いお話です。'), end] }, { id: 4, name: 'c4', list: [...say('四番目の共通。'), end] }]);
  w('Troops', [null, { id: 1, name: 't1', pages: [{ list: [...say('敵が現れた！'), end] }] }]);
  return data;
}

// Сервис (queueEnv) с пределами теста и поддельной DeepL: sent — что ушло службе, gate — пока не открыт, служба не отвечает.
// stop() в конце теста — прогон, что ждёт новых карт, не переживает базу. until — ждать условия, не дольше ms
async function playEnv(t, games = null) {
  const env = await queueEnv(t);
  const { svc, db } = env;
  if (games) svc.setDependencies({ dbService: { get: () => db }, gamesDir: games });
  Object.assign(svc.playOpts, { mapCap: 25, prefetch: 30, idleMs: 5000 });
  const sent = [];
  let gate = null;
  const engine = {
    deepl: async (texts) => {
      if (gate) await gate.promise;
      sent.push(...texts);
      return texts.map((x) => (x === 'クレア' ? 'Claire' : `EN${x.length}`));
    },
  };
  svc.engines = engine;
  const hold = () => { let open; gate = { promise: new Promise((r) => { open = r; }) }; gate.open = () => { const g = gate; gate = null; open(); return g; }; return gate; };
  const until = async (f, ms = 3000) => {
    const end = Date.now() + ms;
    while (!(await f())) {
      if (Date.now() > end) throw new Error(`не дождались: ${f}`);
      await new Promise((r) => setTimeout(r, 5));
    }
  };
  const idle = (id = 'G') => until(() => svc.current?.id === id && svc.current.idle);
  const stop = async () => {
    gate?.open();
    svc.queue = [];
    if (svc.current) { svc.current.stop = true; svc.current.wake?.(); }
    await svc.running;
  };
  t.after(stop);
  return { ...env, sent, hold, until, idle, stop, root: games || env.root };
}

test('перевод: по ходу игры — что входит: база и стартовая карта; карта целиком до предела, иначе то, что видно при входе; вызовы и соседи в пределах', async (t) => {
  const { svc, root } = await playEnv(t);
  playGame(root);
  const text = await svc.gameText('G');
  const has = (sc, s) => sc.keys.has(s);
  const base = svc.scopeOf(text);
  for (const s of ['クレア', '冒険の書', '敵が現れた！', '始まりの村へようこそ。']) assert.ok(has(base, s), `база: ${s}`);
  for (const s of ['二番目のマップです。', '共通の出来事です。', '五番目のマップです。', '自動で始まる話です。']) assert.ok(!has(base, s), `не база: ${s}`);
  // Вход на старт: сама карта, соседи Map002 и Map004 (по 10 знаков); Map003 больше предела, Map007 не влезает в запас 30
  const start = svc.scopeOf(text, { want: 'Map001' });
  assert.deepStrictEqual([...start.keys], ['始まりの村へようこそ。', '二番目のマップです。', '四番目のマップです。']);
  // Вызов общего события — вместе с картой, пока все вместе в пределе; цепочка 2 → 3 больше предела — без неё
  assert.deepStrictEqual([...svc.scopeOf(text, { want: 'Map002' }).keys], ['二番目のマップです。', '共通の出来事です。']);
  assert.deepStrictEqual([...svc.scopeOf(text, { want: 'Map004' }).keys], ['四番目のマップです。']);
  // Большая карта — название и автозапуск; её реплики — по событию (часть «Map003.E2» и её вызов)
  assert.deepStrictEqual([...svc.scopeOf(text, { maps: ['Map003'], base: false }).keys].sort(), ['おおきな町', '自動で始まる話です。'].sort());
  assert.deepStrictEqual([...svc.scopeOf(text, { want: 'Map003.E2' }).keys], ['長い話その一です。', '四番目の共通。']);
  // Знаки считаются по тому, что ещё ждёт службы: переведённая Map003 уже ничего не стоит и идёт целиком
  assert.strictEqual(svc.scopeOf(text, { maps: ['Map003'], base: false, need: () => false }).keys.size, 4);
  // Соседи — в пределах запаса: с запасом 15 только Map002
  svc.playOpts.prefetch = 15;
  assert.deepStrictEqual([...svc.scopeOf(text, { want: 'Map001' }).keys], ['始まりの村へようこそ。', '二番目のマップです。']);
});

test('перевод: по ходу игры — включили: переводятся база и стартовая карта, остальное ждёт входа; состояние и цена по договору', async (t) => {
  const { svc, db, root, sent, idle } = await playEnv(t);
  playGame(root);
  const est = await svc.estimate('G', 'en');
  for (const k of ['total', 'todo', 'messages', 'chars', 'engine', 'left', 'after']) assert.ok(k in est, k);
  assert.deepStrictEqual(Object.keys(est.play).sort(), ['base', 'baseLines', 'late', 'maps', 'outside', 'perMap']);
  // Что входом на карту не переводится: реплики большой Map003 (кроме названия и автозапуска; общее 4, что зовёт её событие,
  // входит цепочкой карты) и цепочка общих 2 → 3 сверх предела. Общее 1 зовёт Map002 — дойдёт. Это переводит часть по ходу
  // (rpg-fixes просит событие перед его репликой) — late; до чего не дойдёт и она (outside), у этой игры нет
  const late = ['長い話その一です。', '長い話その二です。', '二番目の共通の長いお話です。', '三番目の共通の長いお話です。'];
  assert.deepStrictEqual([est.play.late, est.play.outside], [late.reduce((n, s) => n + s.length, 0), 0]);
  assert.ok(est.play.base > 0 && est.play.base < est.chars, JSON.stringify(est));
  // Карт с текстом шесть (у Map006 текста нет); медиана — 11 знаков: 10, 10, 10, 11, 15, 33 (одна большая карту не перекашивает)
  assert.deepStrictEqual([est.play.maps, est.play.perMap], [6, 11]);
  await svc.setLang('G', 'en', 'play');
  assert.strictEqual((await db.get("SELECT value FROM settings WHERE key = 'tl_mode_G'")).value, 'play');
  // Странице игры — режим и письмо оригинала (window.__RPG.tlMode, tlSrc)
  assert.deepStrictEqual(await svc.playOf('G'), { mode: 'play', src: 'ja' });
  await idle();
  for (const s of ['クレア', '冒険の書', '敵が現れた！', '始まりの村へようこそ。']) assert.ok(sent.includes(s), `${s}: ${sent.join(' | ')}`);
  for (const s of ['二番目のマップです。', '共通の出来事です。', '五番目のマップです。', '自動で始まる話です。', '長い話その一です。']) assert.ok(!sent.includes(s), `${s} ждёт входа`);
  const st = await svc.status('G');
  assert.strictEqual(st.state, 'done', 'своё сделал и ждёт новых карт — для окна «готово»');
  assert.strictEqual(st.mode, 'play');
  assert.deepStrictEqual(st.maps, { seen: 0, done: 0, total: 6 });
  // Ход — по тому, что входит в прогон, а не по всей игре; цена в вопросе — та, что прогон и взял
  const text = await svc.gameText('G');
  assert.ok(st.total > 0 && st.total < text.lineTotal && st.done === st.total, JSON.stringify(st));
  assert.strictEqual(st.spent.deepl, est.play.base, 'потрачено ровно столько, сколько обещал вопрос');
  // Вся игра — режим 'all' и без карт
  await svc.storeMode('G', 'all');
  assert.deepStrictEqual([(await svc.status('G')).mode, (await svc.status('G')).maps], ['all', null]);
  assert.deepStrictEqual(await svc.playOf('G'), { mode: 'all' });
  await svc.storeMode('G', 'play');
  await assert.rejects(svc.setLang('G', 'en', 'some'), (e) => e.status === 400);
});

test('перевод: по ходу игры — вход на карту: переведена и отдана с переводом за время ожидания, соседи — заранее, карта без текста — сразу', async (t) => {
  const { play, root: games, raw, gameUrl } = await mapsRig(t);
  const { svc, db, sent, idle, hold, until } = await playEnv(t, games);
  playGame(games);
  play.setTranslation({
    langOf: (id) => svc.langOf(id), overlay: (id, n, r) => svc.overlay(id, n, r), want: (id, n) => svc.want(id, n),
    enter: (id, n) => svc.enter(id, n), part: (id, n) => svc.part(id, n), langs: ['en', 'ru', 'de'],
  });
  await svc.setLang('G', 'en', 'play');
  await idle();
  const url = `${await gameUrl('G')}/www/data`;
  const lineOf = (r, k = 1) => JSON.parse(r.body.toString()).events[k].pages[0].list[1].parameters[0];
  // Вошли на Map002: она и её общее событие переведены, пока игра ждала файла; карта записана как пройденная
  const r2 = await raw(`${url}/Map002.json`, {});
  assert.strictEqual(r2.status, 200);
  assert.strictEqual(lineOf(r2), 'EN10');
  assert.ok(sent.includes('共通の出来事です。'), 'вызов карты — с ней');
  assert.deepStrictEqual(JSON.parse((await db.get("SELECT value FROM settings WHERE key = 'tl_seen_G'")).value).maps, ['Map002']);
  assert.deepStrictEqual((await svc.status('G')).maps, { seen: 1, done: 1, total: 6 });
  // Вход на старт (он уже переведён): соседи — заранее, в пределах запаса. Запас считается по тому, что ещё не оплачено:
  // Map002 уже переведена, и Map007 теперь влезает; большая Map003 — нет
  await raw(`${url}/Map001.json`, {});
  await until(() => sent.includes('四番目のマップです。') && sent.includes('ななばんめのマップのお話です。'));
  await idle();
  assert.ok(!sent.includes('長い話その一です。') && !sent.includes('自動で始まる話です。'), sent.join(' | '));
  // Служба молчит: карта ждёт не дольше hold.map и уходит как есть; карта без текста — сразу
  svc.playOpts.hold.map = 1500;
  const gate = hold();
  let at = Date.now();
  const r5 = await raw(`${url}/Map005.json`, {});
  const waited = Date.now() - at;
  assert.ok(waited >= 1450 && waited < 4000, `ждали ${waited} мс`);
  assert.strictEqual(lineOf(r5), '五番目のマップです。');
  at = Date.now();
  assert.strictEqual((await raw(`${url}/Map006.json`, {})).status, 200);
  assert.ok(Date.now() - at < 1000, 'переводить нечего — не ждём');
  gate.open();
  await until(() => sent.includes('五番目のマップです。'));
  // Большая карта: ждём только то, что видно при входе (название, автозапуск), реплики событий — нет
  await idle();
  const r3 = JSON.parse((await raw(`${url}/Map003.json`, {})).body.toString());
  assert.deepStrictEqual([r3.displayName, r3.events[1].pages[0].list[1].parameters[0], r3.events[2].pages[0].list[1].parameters[0]], ['EN5', 'EN10', '長い話その一です。']);
});

test('перевод: по ходу игры — событие по ходу: только эта часть и её вызов, left, нет такой — 404', async (t) => {
  const { play, root: games, raw, gameUrl } = await mapsRig(t);
  const { svc, sent, idle, hold } = await playEnv(t, games);
  playGame(games);
  play.setTranslation({ langOf: (id) => svc.langOf(id), overlay: (id, n, r) => svc.overlay(id, n, r), enter: (id, n) => svc.enter(id, n), part: (id, n) => svc.part(id, n), langs: ['en'] });
  await svc.setLang('G', 'en', 'play');
  await idle();
  const url = `${await gameUrl('G')}/www/mimikin-tl/part`;
  const r = await raw(`${url}/Map003.E2.json`, {});
  assert.strictEqual(r.status, 200);
  const got = JSON.parse(r.body.toString());
  assert.deepStrictEqual([got.left, got.pages.length, got.pages[0].list.map((c) => c.code)], [0, 1, [101, 401, 117, 0]]);
  assert.strictEqual(got.pages[0].list[1].parameters[0], 'EN9');
  assert.ok(sent.includes('四番目の共通。') && !sent.includes('長い話その二です。') && !sent.includes('自動で始まる話です。'), sent.join(' | '));
  await idle();
  const ce = JSON.parse((await raw(`${url}/CE3.json`, {})).body.toString());
  assert.deepStrictEqual([ce.left, ce.list[1].parameters[0]], [0, 'EN14']);
  assert.deepStrictEqual((await svc.seenOf('G')).parts, ['Map003.E2', 'CE3']);
  for (const bad of ['Map003.E9', 'Map099.E1', 'CE99', 'Map003', 'bogus']) assert.strictEqual((await raw(`${url}/${bad}.json`, {})).status, 404, bad);
  // Служба молчит — часть отдаётся как есть после hold.part, left говорит, что перевод ещё будет
  svc.playOpts.hold.part = 100;
  const gate = hold();
  const slow = JSON.parse((await raw(`${url}/Map003.E3.json`, {})).body.toString());
  assert.deepStrictEqual([slow.left, slow.pages[0].list[1].parameters[0]], [1, '長い話その二です。']);
  gate.open();
});

test('перевод: по ходу игры — перебор частей: больше 10 новых за 10 с — как есть, без записи и очереди; та же часть снова и после срока — как обычно', async (t) => {
  const { svc, root, idle } = await playEnv(t);
  const data = playGame(root);
  const say = (l) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, ''] }, { code: 401, indent: 0, parameters: [l] }];
  fs.writeFileSync(path.join(data, 'CommonEvents.json'), JSON.stringify([null, ...Array.from({ length: 15 }, (_, k) => ({ id: k + 1, name: `c${k + 1}`, list: [...say(`共通${k + 1}番の話。`), { code: 0, indent: 0, parameters: [] }] }))]));
  await svc.setLang('G', 'en', 'play');
  await idle();
  const want = [];
  svc.playWant = async (id, lang, name) => { want.push(name); return true; };
  const now = Date.now();
  const got = [];
  for (let k = 1; k <= 15; k++) got.push(await svc.part('G', `CE${k}`, now + k));
  assert.deepStrictEqual(want, Array.from({ length: 10 }, (_, k) => `CE${k + 1}`));
  // Сверх предела часть всё равно отдаётся — с тем, что уже переведено (здесь ничего), left — сколько ждёт
  assert.deepStrictEqual([got[14].list[1].parameters[0], got[14].left], ['共通15番の話。', 1]);
  // Та же часть снова — не новая; сверх предела новая — нет; срок вышел — новая снова вперёд очереди
  await svc.part('G', 'CE3', now + 20);
  await svc.part('G', 'CE11', now + 20);
  await svc.part('G', 'CE11', now + 10011);
  assert.deepStrictEqual(want.slice(10), ['CE3', 'CE11']);
  // Несуществующие части (404) предел не занимают
  for (let k = 20; k < 40; k++) assert.strictEqual(await svc.part('G', `CE${k}`, now + 10012), null);
  await svc.part('G', 'CE12', now + 10013);
  assert.deepStrictEqual(want.slice(12), ['CE12']);
});

test('перевод: по ходу игры — пауза, лимит, выключен: не ждём, вход записан; продолжение, revive и recover — только пройденное; подгрузка плагином — не вход', async (t) => {
  const { QuotaError } = require('../src/services/translate.js');
  const { svc, db, root, sent, idle, until, stop } = await playEnv(t);
  playGame(root);
  await svc.setLang('G', 'en', 'play');
  await idle();
  await svc.pause('G');
  await svc.running;
  let at = Date.now();
  assert.strictEqual(await svc.enter('G', 'Map005'), false);
  assert.ok(Date.now() - at < 200 && !svc.current && !svc.queue.length, 'на паузе — не ждём и не ставим');
  assert.deepStrictEqual((await svc.seenOf('G')).maps, ['Map005']);
  // Подгрузка карт плагином: больше пяти разных карт за 2 с — не вход
  const now = Date.now() - 60000;
  for (const m of ['Map010', 'Map011', 'Map012', 'Map013', 'Map014']) await svc.enter('G', m, now);
  assert.strictEqual(await svc.enter('G', 'Map015', now + 10), false);
  assert.ok((await svc.seenOf('G')).maps.includes('Map014') && !(await svc.seenOf('G')).maps.includes('Map015'), 'шестая карта за 2 с не записана');
  svc.seenMemo.get('G').maps = ['Map005'];
  // «Продолжить» — то, где игрок был, а не вся игра
  svc.enqueue('G', 'en');
  await idle();
  assert.ok(sent.includes('五番目のマップです。') && !sent.includes('ななばんめのマップのお話です。'), sent.join(' | '));
  // Лимит: встал с 'quota', вход записан и не ждёт; служба вернулась — revive переводит пройденное
  svc.engines.deepl = async () => { throw new QuotaError('limit'); };
  assert.strictEqual(await svc.enter('G', 'Map007'), false, 'встал — файл уходит с тем, что есть');
  await until(async () => (await svc.status('G')).error === 'quota');
  await svc.running;
  at = Date.now();
  assert.strictEqual(await svc.enter('G', 'Map004'), false);
  assert.ok(Date.now() - at < 200, 'без лимита ждать некого');
  assert.deepStrictEqual((await svc.seenOf('G')).maps, ['Map005', 'Map007', 'Map004']);
  await db.run("DELETE FROM settings WHERE key LIKE 'tl_exhausted_%'");
  svc.engines.deepl = async (texts) => { sent.push(...texts); return texts.map((x) => `EN${x.length}`); };
  assert.strictEqual(await svc.revive(), 1);
  await idle();
  assert.ok(sent.includes('ななばんめのマップのお話です。') && sent.includes('四番目のマップです。'), 'revive — то, где игрок был');
  assert.ok(!sent.includes('長い話その一です。') && !sent.includes('二番目の共通の長いお話です。'), 'остальная игра ждёт');
  // Перезапуск сервера посреди прогона: recover продолжает тем же режимом
  await stop();
  await db.run("UPDATE game_translation SET state = 'running' WHERE id = 'G'");
  svc.seenMemo.clear();
  await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['tl_seen_G', JSON.stringify({ maps: ['Map005', 'Map007', 'Map004', 'Map002'], parts: [] })]);
  t.after(() => clearInterval(svc.reviveTimer));
  await svc.recover();
  await idle();
  assert.ok(sent.includes('二番目のマップです。') && !sent.includes('長い話その一です。'), sent.join(' | '));
  // Выключили — входы не записываются и не ждут; режим и пройденное остаются
  await svc.setLang('G', '');
  await svc.running;
  assert.strictEqual(await svc.enter('G', 'Map003'), false);
  assert.ok(!(await svc.seenOf('G')).maps.includes('Map003'));
  assert.strictEqual(await svc.modeOf('G'), 'play');
});

test('перевод: по ходу игры — вся игра по кнопке и обратно; «заново всё» и его цена — только оплаченное', async (t) => {
  const { BATCH } = require('../src/services/translate.js');
  const { svc, root, sent, idle, until, hold } = await playEnv(t);
  playGame(root);
  await svc.setLang('G', 'en', 'play');
  await idle();
  await svc.enter('G', 'Map002');
  await idle();
  // «Заново всё»: строки с машинной записью, а не вся игра; цена в вопросе — то, что и ушло
  const paid = new Set(sent);
  const est = await svc.estimate('G', 'en', 'all');
  sent.length = 0;
  await svc.redo('G');
  await until(() => sent.length > 0);
  await idle();
  assert.ok(sent.every((s) => paid.has(s)) && !sent.includes('五番目のマップです。'), sent.join(' | '));
  assert.strictEqual(est.chars, sent.reduce((n, s) => n + s.length, 0), 'цена «заново» — то, что ушло');
  // Вся игра: по кнопке — всё, что осталось
  const st = await svc.setMode('G', 'all');
  assert.strictEqual(st.mode, 'all');
  await until(async () => !svc.current && (await svc.status('G')).state === 'done');
  for (const s of ['五番目のマップです。', 'ななばんめのマップのお話です。', '長い話その二です。', '三番目の共通の長いお話です。']) assert.ok(sent.includes(s), s);
  // Обратно по ходу игры, пока идёт перевод всей игры: он встаёт после волны, дальше — по ходу
  const prev = JSON.parse(JSON.stringify(BATCH));
  BATCH.deepl.lines = 1;
  t.after(() => Object.assign(BATCH, prev));
  svc.parallel = 1;
  sent.length = 0;
  const gate = hold();
  await svc.setLang('G', 'ru', 'all');
  await until(() => svc.current?.play === false && svc.current.pending);
  await svc.setMode('G', 'play');
  gate.open();
  await idle();
  assert.strictEqual((await svc.status('G')).mode, 'play');
  assert.ok(!sent.includes('五番目のマップです。') && !sent.includes('ななばんめのマップのお話です。'), `после волны — только по ходу: ${sent.join(' | ')}`);
});

test('перевод: по ходу игры — вход в игру, пока переводится вся другая: та уступает после волны и продолжает, потрачено копится; ждущий прогон уступает очереди', async (t) => {
  const { BATCH } = require('../src/services/translate.js');
  const { svc, root, sent, idle, until, hold } = await playEnv(t);
  playGame(root, 'A', 'Ａ');
  playGame(root, 'B');
  const prev = JSON.parse(JSON.stringify(BATCH));
  BATCH.deepl.lines = 1;
  t.after(() => Object.assign(BATCH, prev));
  svc.parallel = 1;
  await svc.storeMode('B', 'play');
  await svc.db().run("INSERT INTO game_translation (id, lang, state) VALUES ('B', 'en', 'done')");
  const gate = hold();
  await svc.setLang('A', 'en');
  await until(() => svc.current?.id === 'A' && svc.current.play === false && svc.current.pending);
  // Игрок вошёл на карту B: A уступает после текущей волны, B переводит базу и карту, A продолжает
  const entered = svc.enter('B', 'Map002');
  gate.open();
  assert.strictEqual(await entered, true, 'карта B переведена за время ожидания');
  const firstB = sent.indexOf('二番目のマップです。');
  assert.ok(firstB > 0 && sent.slice(0, firstB).some((s) => s.startsWith('Ａ')), 'A начала раньше');
  await until(async () => (await svc.status('A')).state === 'done');
  assert.ok(sent.slice(firstB).some((s) => s.startsWith('Ａ')), 'A продолжила после B');
  const charged = (list) => list.filter((s) => s.startsWith('Ａ')).reduce((n, s) => n + s.length, 0);
  const spentA = (await svc.status('A')).spent.deepl;
  assert.ok(spentA >= charged(sent) && charged(sent) > charged(sent.slice(0, firstB)), `потрачено — за всё задание, с уступкой: ${spentA}`);
  // B ждёт новых карт; другая игра в очереди — B уступает сразу
  await svc.enter('B', 'Map004');
  await idle('B');
  await svc.setLang('A', 'ru');
  await until(() => svc.current?.id === 'A');
  assert.strictEqual((await svc.status('B')).state, 'done');
});

test('перевод: по ходу игры — проверка молчит о непереведённых картах, сцены не зовут want, «готово» не становится «на паузе»', async (t) => {
  const { svc, root, idle, stop } = await playEnv(t);
  playGame(root);
  await svc.setLang('G', 'en', 'play');
  await idle();
  const found = await svc.issuesOf('G');
  assert.ok(!found.issues.some((x) => /五番目|長い話|共通の/.test(x.src)), JSON.stringify(found.issues));
  const want = t.mock.method(svc, 'want');
  const enter = t.mock.method(svc, 'enter');
  const got = await svc.lookup('G', ['五番目のマップです。', '始まりの村へようこそ。']);
  assert.deepStrictEqual([...got], [['始まりの村へようこそ。', 'EN11']], 'непереведённое — как есть');
  assert.deepStrictEqual([want.mock.callCount(), enter.mock.callCount()], [0, 0], 'галерея не тратит знаки');
  await stop();
  const st = await svc.status('G');
  assert.strictEqual(st.state, 'paused', 'прогон остановили');
  await svc.db().run("UPDATE game_translation SET state = 'done' WHERE id = 'G'");
  const done = await svc.status('G');
  assert.ok(done.state === 'done' && done.total < (await svc.gameText('G')).lineTotal, 'по ходу игры «готово» — про пройденное');
});

test('перевод: по ходу игры — ждущий прогон уступает, когда в игре новое (подписи с картинок, «Продолжить», тот же язык): новый разбор, потрачено копится, попрошенные карты — следующему', async (t) => {
  const { svc, root, sent, idle, until } = await playEnv(t);
  const data = playGame(root);
  await svc.setLang('G', 'en', 'play');
  await idle();
  const first = svc.current;
  const spent = (await svc.status('G')).spent.deepl;
  // Распознавание картинок кончилось (pictures.js: changed, потом enqueue) — в игре новое. Ждущий прогон держит прежний разбор:
  // он уступает, следующий разбирает игру заново. Новое здесь — второй герой в базе данных (база переводится сразу)
  fs.writeFileSync(path.join(data, 'Actors.json'), JSON.stringify([null, { id: 1, name: 'クレア', nickname: '', profile: '', note: '' }, { id: 2, name: 'ミレイユ', nickname: '', profile: '', note: '' }]));
  svc.cache.delete('G');
  svc.version++;
  svc.enqueue('G', 'en');
  // Игра попросила карту, пока ждущий прогон кончается: её (с вызовом общего 1) переводит следующий
  svc.want('G', 'Map002');
  await until(() => svc.current && svc.current !== first && svc.current.idle);
  assert.ok(sent.includes('ミレイユ'), `новое переведено: ${sent.join(' | ')}`);
  assert.ok(sent.includes('二番目のマップです。') && sent.includes('共通の出来事です。'), `попрошенная карта: ${sent.join(' | ')}`);
  const st = await svc.status('G');
  assert.strictEqual(st.state, 'done');
  assert.ok(st.spent.deepl > spent, `потрачено копится: ${spent} → ${st.spent.deepl}`);
  // Тот же язык ещё раз («Продолжить» — то же), нового нет: новый прогон, в службу ничего
  const n = sent.length;
  const second = svc.current;
  await svc.setLang('G', 'en');
  await until(() => svc.current && svc.current !== second && svc.current.idle);
  assert.deepStrictEqual(sent.slice(n), []);
});

test('перевод: по ходу игры — два входа сразу: оба дождались, пройденное без повторов; служба молчит — оба уходят после ожидания, ожидающих не остаётся', async (t) => {
  const { svc, root, idle, until, hold } = await playEnv(t);
  playGame(root);
  await svc.setLang('G', 'en', 'play');
  await idle();
  const gate = hold();
  const both = Promise.all([svc.enter('G', 'Map002'), svc.enter('G', 'Map002'), svc.enter('G', 'Map004')]);
  await until(() => svc.waiters.length === 3);
  gate.open();
  assert.deepStrictEqual(await both, [true, true, true]);
  // Входы идут вперемешку: порядок записи — какой вышел, повтора нет
  assert.deepStrictEqual([...(await svc.seenOf('G')).maps].sort(), ['Map002', 'Map004']);
  assert.strictEqual(svc.waiters.length, 0);
  svc.playOpts.hold.map = 100;
  const slow = hold();
  assert.deepStrictEqual(await Promise.all([svc.enter('G', 'Map005'), svc.enter('G', 'Map007')]), [false, false]);
  assert.strictEqual(svc.waiters.length, 0, 'срок вышел — ожидающих нет');
  slow.open();
});

test('перевод: по ходу игры — смена режима на паузе: «по ходу игры» паузу не снимает, «вся игра» (ответ на вопрос с ценой) ставит', async (t) => {
  const { svc, root, sent, idle, until } = await playEnv(t);
  playGame(root);
  await svc.setLang('G', 'en', 'play');
  await idle();
  await svc.pause('G');
  await svc.running;
  await svc.storeMode('G', 'all');
  const st = await svc.setMode('G', 'play');
  assert.deepStrictEqual([st.state, st.mode, !!svc.current, svc.queue.length], ['paused', 'play', false, 0]);
  const n = sent.length;
  assert.ok(['running', 'queued'].includes((await svc.setMode('G', 'all')).state));
  await until(async () => !svc.current && (await svc.status('G')).state === 'done');
  assert.ok(sent.slice(n).includes('五番目のマップです。'), sent.slice(n).join(' | '));
});

test('перевод: по ходу игры — файлы для частей в памяти: минута, не больше предела знаков (последний остаётся)', async (t) => {
  const { svc, root } = await playEnv(t);
  playGame(root);
  const names = () => [...svc.fileMemo.keys()].map((k) => k.split('\n')[1]);
  const at = Date.now();
  await svc.dataFile('G', 'Map001', at);
  const got = await svc.dataFile('G', 'Map002', at);
  assert.deepStrictEqual(names(), ['Map001', 'Map002']);
  assert.strictEqual(await svc.dataFile('G', 'Map002', at + 1000), got, 'в течение минуты — тот же разбор');
  svc.playOpts.fileMemo = svc.fileMemo.get('G\nMap002').size;
  await svc.dataFile('G', 'Map003', at);
  assert.deepStrictEqual(names(), ['Map003'], 'сверх предела уходят старые, последний остаётся');
  svc.playOpts.fileMemo = 1e9;
  await svc.dataFile('G', 'Map004', at + 61000);
  assert.deepStrictEqual(names(), ['Map004'], 'через минуту прежних нет');
  assert.strictEqual(await svc.dataFile('G', 'Map099', at + 61000), null);
});

// rpg-fixes, setupTranslationParts: реплика по ходу игры ещё японская — интерпретатор ждёт её часть у сервера («mimikin-tl/part/…»),
// ответ ложится в живой список ($dataMap / $dataCommonEvents). Движок — маленький интерпретатор: executeCommand как у MV
// (this._params, Show Text сам сдвигает индекс и возвращает false) или как у MZ (параметры аргументом, true). fetch — поддельный:
// ответ отдаёт тест (answer), время — свои часы (clock), интервалы (надпись «Перевожу…») тест крутит сам (tick)
function partsRig({ rpg = { tl: 'en', tlMode: 'play', tlSrc: 'ja' }, mz = false, $dataMap = { events: [] }, $dataCommonEvents = [null], mapId = 12, $dataTemplateEvents, $plugins, gameEvents = [], globals = {}, plugins = null, player, mapEvents } = {}) {
  const src = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  const start = src.indexOf('function setupTranslationParts()');
  let depth = 0; let end = src.indexOf('{', start);
  for (let i = end; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) { end = i + 1; break; } }
  const clock = { now: 1e9 };
  const asked = [];
  const kinds = [];                 // заголовок X-Mimikin-Part у каждого вопроса: run, soon или ''
  const pending = [];
  const shown = [];
  const intervals = [];
  const els = [];
  const $gameMessage = { busy: false, isBusy() { return this.busy; } };
  const fetch = (url, opts) => { asked.push(url); kinds.push(opts?.headers?.['X-Mimikin-Part'] || ''); return new Promise((resolve, reject) => pending.push({ url, resolve, reject })); };
  const answer = (body, status = 200) => pending.shift().resolve({ status, ok: status === 200, json: async () => body });
  const fail = () => pending.shift().reject(new TypeError('fetch failed'));
  const document = {
    body: { appendChild: (el) => els.push(el) }, head: { appendChild: () => {} },
    createElement: (tag) => ({ tag, on: false, classList: { toggle(c, v) { this.owner.on = v; }, contains() { return this.owner.on; } } }),
  };
  const make = document.createElement;
  document.createElement = (tag) => { const el = make(tag); el.classList.owner = el; return el; };
  class Game_Interpreter {
    constructor(d = 0) { this._depth = d; this._list = null; this._index = 0; this._eventId = 0; this._mapId = mapId; }
    setup(list, eventId = 0) { this._list = list; this._index = 0; this._eventId = eventId; }
    currentCommand() { return this._list && this._list[this._index]; }
    nextEventCode() { const c = this._list[this._index + 1]; return c ? c.code : 0; }
    lines(code) { const out = []; while (this.nextEventCode() === code) { this._index++; out.push(this.currentCommand().parameters[0]); } return out; }
  }
  Game_Interpreter.prototype.executeCommand = mz ? function () {
    const c = this.currentCommand();
    if (!c) { this._list = null; return true; }
    const m = this[`command${c.code}`];
    if (m && !m.call(this, c.parameters)) return false;
    this._index++;
    return true;
  } : function () {
    const c = this.currentCommand();
    if (!c) { this._list = null; return true; }
    this._params = c.parameters;
    const m = this[`command${c.code}`];
    if (m && !m.call(this)) return false;
    this._index++;
    return true;
  };
  if (mz) {
    Game_Interpreter.prototype.command101 = function (params) {
      if ($gameMessage.isBusy()) return false;
      shown.push([params[4], ...this.lines(401)].filter(Boolean).join('\n'));
      return true;
    };
    Game_Interpreter.prototype.command102 = function (params) { if ($gameMessage.isBusy()) return false; shown.push(params[0].join('/')); return true; };
  } else {
    Game_Interpreter.prototype.command101 = function () {
      if ($gameMessage.isBusy()) return false;
      shown.push(this.lines(401).join('\n'));
      this._index++;
      return false;
    };
  }
  // Плагины игры (заглушки ExternMessage, KNS_CsvReader) — до rpg-fixes, как в игре; их таблицы — глобальные (globals)
  if (plugins) plugins(Game_Interpreter, { shown, $gameMessage });
  const plain = Game_Interpreter.prototype.executeCommand;
  const T = { tl_wait: 'Перевожу…' };
  new Function('window', 'fetch', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'T', 'Game_Interpreter', '$dataMap',
    '$dataCommonEvents', '$gameMap', '$gameMessage', 'document', 'AbortController', '$dataTemplateEvents', '$plugins', '$externMessage', 'KNS_CsvReader', '$csvSheets',
    '$csvCommons', 'stackCol', '$gamePlayer', `${src.slice(start, end)}; setupTranslationParts();`)(
    { __RPG: rpg }, fetch, () => 0, () => {}, (f) => intervals.push(f), (id) => { intervals[id - 1] = null; }, { now: () => clock.now }, T,
    Game_Interpreter, $dataMap, $dataCommonEvents, { mapId: () => mapId, event: (id) => gameEvents[id], ...(mapEvents ? { events: () => mapEvents } : {}) }, $gameMessage, document, undefined, $dataTemplateEvents, $plugins,
    globals.$externMessage, globals.KNS_CsvReader, globals.$csvSheets, globals.$csvCommons, () => {}, player);
  // Один кадр интерпретатора: команды подряд, пока какая-то не попросит подождать (как Game_Interpreter.update)
  const frame = (it) => { for (let n = 0; it._list && n < 50; n++) if (!it.executeCommand()) break; };
  const tick = (ms = 0) => { clock.now += ms; intervals.forEach((f) => f && f()); };
  // Прошло ms: кадры каждые 100 мс, интервалы — тоже
  const run = (it, ms) => { for (let n = 0; n < ms; n += 100) { clock.now += 100; frame(it); tick(); } };
  const flush = () => new Promise((r) => setImmediate(r));
  const hint = () => els.find((e) => e.id === '_tl_wait');
  return { Interp: Game_Interpreter, plain, frame, tick, run, flush, answer, fail, asked, kinds, pending, shown, clock, $gameMessage, hint };
}
const tlSay = (...lines) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, ''] }, ...lines.map((l) => ({ code: 401, indent: 0, parameters: [l] }))];
const tlEnd = { code: 0, indent: 0, parameters: [] };
const tlCopy = (list, map) => list.map((c) => ({ ...c, parameters: c.code === 401 ? [map[c.parameters[0]] ?? c.parameters[0]] : c.parameters.slice() }));

test('перевод: по ходу игры — rpg-fixes: японская реплика ждёт своё событие и выходит переведённой, все страницы — тоже, следующий запуск сразу; переведённое не спрашивает (MV)', async () => {
  const npc = { id: 7, pages: [{ list: [...tlSay('こんにちは。', '良い天気ですね。'), tlEnd] }, { list: [...tlSay('またね。'), tlEnd] }] };
  const sign = { id: 3, pages: [{ list: [...tlSay('Welcome to town.'), tlEnd] }] };
  const $dataMap = { events: [null, null, null, sign, null, null, null, npc] };
  const rig = partsRig({ $dataMap });
  const it = new rig.Interp();
  // Реплика без японских знаков — уже переведена: сразу и без вопроса
  it.setup(sign.pages[0].list, 3);
  rig.frame(it);
  assert.deepStrictEqual([rig.shown, rig.asked], [['Welcome to town.'], []]);
  // Японская: интерпретатор ждёт, вопрос один на часть (номер карты — из трёх цифр, как у файла)
  it.setup(npc.pages[0].list, 7);
  rig.frame(it);
  rig.run(it, 500);
  assert.deepStrictEqual([rig.shown.length, rig.asked, rig.hint()], [1, ['mimikin-tl/part/Map012.E7.json'], undefined]);
  // Ждём дольше секунды — «Перевожу…» в углу
  rig.run(it, 700);
  // Плашка и три золотых пикселя — общие для окон поверх игры (setupUiLook)
  assert.deepStrictEqual([rig.hint()?.textContent, rig.hint()?.on, rig.hint()?.className], ['Перевожу…', true, '_mk_plate _mk_dots']);
  const tr = { 'こんにちは。': 'Hello.', '良い天気ですね。': 'Nice weather.', 'またね。': 'See you.' };
  rig.answer({ pages: npc.pages.map((p) => ({ list: tlCopy(p.list, tr) })), left: 0 });
  await rig.flush();
  rig.frame(it);
  assert.deepStrictEqual(rig.shown, ['Welcome to town.', 'Hello.\nNice weather.']);
  assert.strictEqual(npc.pages[1].list[1].parameters[0], 'See you.', 'перевод лёг во все страницы события в $dataMap');
  rig.tick(400);
  assert.strictEqual(rig.hint().on, false, 'дождались — надписи нет');
  // Вторая страница и повторный разговор — сразу, без вопроса
  it.setup(npc.pages[1].list, 7);
  rig.frame(it);
  it.setup(npc.pages[0].list, 7);
  rig.frame(it);
  assert.deepStrictEqual([rig.shown.slice(2), rig.asked.length], [['See you.', 'Hello.\nNice weather.'], 1]);
});

test('перевод: по ходу игры — rpg-fixes: слова части (текст команд плагинов, words) — в словарь экрана (addWords); сбой addWords реплике не мешает', async () => {
  const say = (addWords) => {
    const npc = { id: 7, pages: [{ list: [...tlSay('宝箱だ。'), tlEnd] }] };
    const rig = partsRig({ $dataMap: { events: [null, null, null, null, null, null, null, npc] }, rpg: { tl: 'en', tlMode: 'play', tlSrc: 'ja', addWords } });
    const it = new rig.Interp();
    it.setup(npc.pages[0].list, 7);
    rig.frame(it);
    rig.run(it, 200);
    rig.answer({ pages: [{ list: tlCopy(npc.pages[0].list, { '宝箱だ。': 'A chest.' }) }], left: 0, words: { '宝箱を見つけた！': 'Found a chest!' } });
    return rig.flush().then(() => { rig.frame(it); return rig.shown; });
  };
  const added = [];
  assert.deepStrictEqual(await say((w) => added.push(w)), ['A chest.']);
  assert.deepStrictEqual(added, [{ '宝箱を見つけた！': 'Found a chest!' }]);
  assert.deepStrictEqual(await say(() => { throw new Error('словарь'); }), ['A chest.'], 'текст команды — в оригинале, реплика — переводом');
});

test('перевод: по ходу игры — rpg-fixes: не дождались за 1,5 с, сбой связи, 404 — реплика в оригинале, игра идёт; список не из данных игры и выключенный режим — не ждут', async () => {
  const ev = (k, ...texts) => ({ id: k, pages: [{ list: [...texts.flatMap((x) => tlSay(x)), tlEnd] }] });
  const slow = ev(1, '一つ目。', '二つ目。');
  const broken = ev(2, '壊れた。', 'もう一度。');
  const gone = ev(3, '消えた。');
  const rig = partsRig({ $dataMap: { events: [null, slow, broken, gone] } });
  const it = new rig.Interp();
  // Служба молчит: ждём 1,5 секунды, потом — оригинал. Следующая реплика той же части уже не ждёт, второго вопроса нет
  it.setup(slow.pages[0].list, 1);
  rig.frame(it);
  rig.clock.now += 1400;
  rig.frame(it);
  assert.deepStrictEqual(rig.shown, []);
  rig.clock.now += 200;
  rig.frame(it);
  assert.deepStrictEqual(rig.shown, ['一つ目。']);
  rig.frame(it);
  assert.deepStrictEqual([rig.shown, rig.asked.length], [['一つ目。', '二つ目。'], 1]);
  // Опоздавший ответ всё равно ложится в список: следующий запуск события — переведён
  rig.answer({ pages: [{ list: tlCopy(slow.pages[0].list, { '一つ目。': 'First.', '二つ目。': 'Second.' }) }], left: 0 });
  await rig.flush();
  it.setup(slow.pages[0].list, 1);
  rig.frame(it);
  rig.frame(it);
  assert.deepStrictEqual(rig.shown.slice(2), ['First.', 'Second.']);
  // Сбой связи — оригинал в следующем кадре; ждавшая часть 30 с больше не держит реплику (спрашивает в фоне)
  it.setup(broken.pages[0].list, 2);
  rig.frame(it);
  rig.fail();
  await rig.flush();
  rig.frame(it);
  assert.deepStrictEqual(rig.shown.slice(4), ['壊れた。']);
  rig.clock.now += 3500;
  rig.frame(it);
  assert.deepStrictEqual([rig.shown.slice(4), rig.asked.length], [['壊れた。', 'もう一度。'], 3]);
  rig.answer({ pages: [{ list: broken.pages[0].list }], left: 2 });
  // Такой части сервер не знает (404) — оригинал и больше не спрашиваем
  it.setup(gone.pages[0].list, 3);
  rig.frame(it);
  rig.answer({}, 404);
  await rig.flush();
  rig.frame(it);
  rig.clock.now += 60000;
  it.setup(gone.pages[0].list, 3);
  rig.frame(it);
  assert.deepStrictEqual([rig.shown.slice(6), rig.asked.length], [['消えた。', '消えた。'], 4]);
  // Список не из данных игры (плагин, копия TemplateEvent) — не ждём
  it.setup([...tlSay('知らない。'), tlEnd], 1);
  rig.frame(it);
  assert.deepStrictEqual([rig.shown.at(-1), rig.asked.length], ['知らない。', 4]);
  // Вся игра или перевод выключен — хука нет
  for (const rpg of [{ tl: 'en', tlMode: 'all' }, { tlMode: 'play' }, {}]) {
    const off = partsRig({ rpg, $dataMap: { events: [null, slow] } });
    assert.strictEqual(off.Interp.prototype.executeCommand, off.plain, JSON.stringify(rpg));
  }
});

test('перевод: по ходу игры — rpg-fixes: общее событие из события карты — спрашивается само общее; окно занято прошлой репликой — спросили заранее, срок с того кадра, как ждём мы (MZ)', async () => {
  const thanks = [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, 'ナミ'] }, { code: 401, indent: 0, parameters: ['ありがとう。'] },
    { code: 102, indent: 0, parameters: [['はい', 'いいえ'], 1, 0, 2, 0] }, { code: 402, indent: 0, parameters: [0, 'はい'] }, { code: 0, indent: 1, parameters: [] },
    { code: 402, indent: 0, parameters: [1, 'いいえ'] }, { code: 0, indent: 1, parameters: [] }, { code: 404, indent: 0, parameters: [] }, tlEnd];
  const $dataCommonEvents = [null, null, null, { id: 3, list: thanks }];
  const npc = { id: 7, pages: [{ list: [{ code: 117, indent: 0, parameters: [3] }, tlEnd] }] };
  const rig = partsRig({ mz: true, $dataMap: { events: [null, null, null, null, null, null, null, npc] }, $dataCommonEvents });
  // Событие карты 7 зовёт общее 3 (command117 → дочерний интерпретатор с номером события карты, список — общего события)
  const child = new rig.Interp(1);
  child.setup(thanks, 7);
  // Прошлая реплика ещё на экране: вопрос ушёл сразу, а ждёт пока окно
  rig.$gameMessage.busy = true;
  rig.frame(child);
  assert.deepStrictEqual(rig.asked, ['mimikin-tl/part/CE3.json']);
  rig.clock.now += 6000;
  rig.frame(child);
  rig.tick();
  assert.deepStrictEqual([rig.shown, rig.hint()], [[], undefined], 'ждёт окно, не перевод: надписи нет');
  // Окно освободилось — теперь ждём перевода, и 5 секунд — с этого кадра
  rig.$gameMessage.busy = false;
  rig.frame(child);
  rig.clock.now += 1000;
  rig.frame(child);
  assert.deepStrictEqual(rig.shown, []);
  const tr = thanks.map((c) => ({ ...c, parameters: c.code === 101 ? ['', 0, 0, 2, 'Nami'] : c.code === 401 ? ['Thank you.'] : c.code === 102 ? [['Yes', 'No'], 1, 0, 2, 0] : c.code === 402 ? [c.parameters[0], c.parameters[0] ? 'No' : 'Yes'] : c.parameters }));
  rig.answer({ list: tr, left: 0 });
  await rig.flush();
  rig.frame(child);
  // MZ берёт параметры аргументом — уже переведённые
  assert.deepStrictEqual(rig.shown, ['Nami\nThank you.', 'Yes/No']);
  assert.strictEqual($dataCommonEvents[3].list[3].parameters[1], 'Yes');
  // Ответ другой формы (событие изменилось) — список не трогаем
  const other = [...tlSay('別の話。'), tlEnd];
  const rig2 = partsRig({ mz: true, $dataCommonEvents: [null, null, null, null, { id: 4, list: other }] });
  const it = new rig2.Interp();
  it.setup(other, 0);
  rig2.frame(it);
  rig2.answer({ list: [...tlSay('Another.', 'Extra line.'), tlEnd], left: 0 });
  await rig2.flush();
  rig2.frame(it);
  assert.deepStrictEqual([rig2.asked, rig2.shown], [['mimikin-tl/part/CE4.json'], ['別の話。']]);
});

test('перевод: по ходу игры — rpg-fixes: события карты-шаблона (TemplateEvent под любым именем файла) — части этой карты; копия шаблона у события и следующие копии — без нового вопроса', async () => {
  const make = () => [null, { id: 1, pages: [{ list: [...tlSay('いらっしゃい。'), tlEnd] }] }, { id: 2, pages: [{ list: [...tlSay('さようなら。'), tlEnd] }] }];
  const tpl = make();
  // Номер карты-шаблона — из параметров включённого плагина, имя файла не важно (Hollow Spire: JsScript104Set)
  const $plugins = [{ name: 'Other', status: true, parameters: {} }, { name: 'JsScript104Set', status: true, parameters: { TemplateMapId: '1' } }];
  // Шаблон с заметкой события (IntegrateNote): у событий 6 и 7 свои копии шаблона 2
  const copy = () => JSON.parse(JSON.stringify(tpl[2]));
  const gameEvents = [null, null, null, null, null, null, { _templateId: 2, _templateEvent: copy() }, { _templateId: 2, _templateEvent: copy() }];
  const rig = partsRig({ $dataTemplateEvents: tpl, $plugins, gameEvents, mapId: 9 });
  const it = new rig.Interp();
  // Событие 5 по шаблону 1 (общий список из $dataTemplateEvents) — часть карты-шаблона, не текущей карты
  it.setup(tpl[1].pages[0].list, 5);
  rig.frame(it);
  assert.deepStrictEqual(rig.asked, ['mimikin-tl/part/Map001.E1.json']);
  rig.answer({ pages: [{ list: tlCopy(tpl[1].pages[0].list, { 'いらっしゃい。': 'Welcome.' }) }], left: 0 });
  await rig.flush();
  rig.frame(it);
  assert.deepStrictEqual(rig.shown, ['Welcome.']);
  // Копия шаблона у события 6: та же часть Map001.E2; полный ответ запомнен — копия у события 7 переведена без вопроса
  it.setup(gameEvents[6]._templateEvent.pages[0].list, 6);
  rig.frame(it);
  assert.deepStrictEqual(rig.asked.slice(1), ['mimikin-tl/part/Map001.E2.json']);
  rig.answer({ pages: [{ list: tlCopy(tpl[2].pages[0].list, { 'さようなら。': 'Goodbye.' }) }], left: 0 });
  await rig.flush();
  rig.frame(it);
  it.setup(gameEvents[7]._templateEvent.pages[0].list, 7);
  rig.frame(it);
  assert.deepStrictEqual([rig.shown.slice(1), rig.asked.length], [['Goodbye.', 'Goodbye.'], 2]);
  // Без плагина шаблонов эти списки — не из данных игры: не ждём
  const fresh = make();
  const plain = partsRig({ $dataTemplateEvents: fresh, gameEvents, mapId: 9 });
  const it2 = new plain.Interp();
  it2.setup(fresh[1].pages[0].list, 5);
  plain.frame(it2);
  assert.deepStrictEqual([plain.shown, plain.asked], [['いらっしゃい。'], []]);
});

test('перевод: по ходу игры — rpg-fixes: ответ меняет только текст; скрипты, условия и переменные, изменённые игрой по ходу, остаются (MV)', async () => {
  const disk = () => [
    { code: 111, indent: 0, parameters: [12, '$gameVariables.value(5) > 0'] },
    { code: 122, indent: 0, parameters: [5, 5, 0, 0, 1] },
    { code: 122, indent: 0, parameters: [6, 6, 0, 4, "'森の入口'"] },
    { code: 122, indent: 0, parameters: [7, 7, 0, 4, "'城'"] },
    { code: 355, indent: 0, parameters: ['$gameSwitches.setValue(3, true)'] },
    ...tlSay('森へ行こう。'), tlEnd];
  const live = disk();
  const rig = partsRig({ $dataCommonEvents: [null, { id: 1, list: live }] });
  const it = new rig.Interp();
  it.setup(live, 0);
  rig.frame(it);
  assert.deepStrictEqual(rig.asked, ['mimikin-tl/part/CE1.json']);
  // Пока ждём ответа, скрипт игры правит общее событие ($dataCommonEvents[1].list[k].parameters)
  live[0].parameters[1] = '$gameVariables.value(5) > 9';
  live[1].parameters[4] = 7;
  live[3].parameters.splice(3, 2, 0, 3);
  live[4].parameters[0] = 'changed()';
  // Ответ собран из файла на диске: там прежние значения, переведены реплика и «переменная = 'текст'»
  const tr = disk();
  tr[2].parameters[4] = "'Forest entrance'";
  tr[3].parameters[4] = "'Castle'";
  tr[6].parameters[0] = 'Let us go to the forest.';
  rig.answer({ list: tr, left: 0 });
  await rig.flush();
  rig.frame(it);
  assert.deepStrictEqual(rig.shown, ['Let us go to the forest.']);
  assert.deepStrictEqual(live.slice(0, 5).map((c) => c.parameters), [[12, '$gameVariables.value(5) > 9'], [5, 5, 0, 0, 7], [6, 6, 0, 4, "'Forest entrance'"], [7, 7, 0, 0, 3], ['changed()']]);
});

test('перевод: по ходу игры — rpg-fixes: запрос упал, пока окно занято другим интерпретатором, — следующий не раньше чем через 3 с, а не каждый кадр (MV)', async () => {
  const npc = { id: 4, pages: [{ list: [...tlSay('待っていたよ。'), tlEnd] }] };
  const rig = partsRig({ $dataMap: { events: [null, null, null, null, npc] } });
  const it = new rig.Interp();
  it.setup(npc.pages[0].list, 4);
  // Окно держит реплика другого интерпретатора: команда повторяется каждый кадр, вопрос ушёл заранее и упал
  rig.$gameMessage.busy = true;
  rig.frame(it);
  rig.fail();
  await rig.flush();
  rig.run(it, 2900);
  assert.deepStrictEqual([rig.asked.length, rig.shown], [1, []]);
  rig.run(it, 200);
  assert.strictEqual(rig.asked.length, 2);
  // Окно свободно, второй вопрос ещё идёт — реплика ждёт его и выходит переведённой
  rig.$gameMessage.busy = false;
  rig.frame(it);
  assert.deepStrictEqual(rig.shown, []);
  rig.answer({ pages: [{ list: tlCopy(npc.pages[0].list, { '待っていたよ。': 'I was waiting.' }) }], left: 0 });
  await rig.flush();
  rig.frame(it);
  assert.deepStrictEqual([rig.shown, rig.asked.length], [['I was waiting.'], 2]);
});

test('перевод: по ходу игры — rpg-fixes: плагин заменил executeCommand после нас — обёртка ставится снаружи один раз, реплика ждёт и выходит переведённой (MV)', async () => {
  const npc = { id: 2, pages: [{ list: [...tlSay('ようこそ。'), tlEnd] }] };
  const rig = partsRig({ $dataMap: { events: [null, null, npc] } });
  const proto = rig.Interp.prototype;
  const ours = proto.executeCommand;
  let calls = 0;
  proto.executeCommand = function () { calls++; return ours.apply(this, arguments); };
  // Раз в секунду хук проверяет, не заменили ли его: заменили — ставится снова, поверх плагина; дальше — не ставится
  rig.tick(1000);
  const top = proto.executeCommand;
  assert.ok(top !== ours && top.__rpgTlPart);
  rig.tick(1000);
  assert.strictEqual(proto.executeCommand, top);
  const it = new rig.Interp();
  it.setup(npc.pages[0].list, 2);
  rig.run(it, 500);
  assert.deepStrictEqual([rig.asked, rig.shown], [['mimikin-tl/part/Map012.E2.json'], []]);
  rig.answer({ pages: [{ list: tlCopy(npc.pages[0].list, { 'ようこそ。': 'Welcome.' }) }], left: 0 });
  await rig.flush();
  rig.frame(it);
  assert.deepStrictEqual([rig.shown, rig.asked.length], [['Welcome.'], 1]);
  assert.ok(calls > 0, 'команды идут и через плагин');
});

test('перевод: по ходу игры — страница игры знает режим (__RPG.tlMode, tlSrc): только по ходу игры; не узнали — страница без них', async (t) => {
  const { play, root, raw, gameUrl, zlib } = await mapsRig(t);
  await fsp.mkdir(path.join(root, 'Game'), { recursive: true });
  await fsp.writeFile(path.join(root, 'Game', 'index.html'), '<!doctype html><title>G</title><body></body>');
  let lang = 'ru';
  let how = async () => ({ mode: 'play', src: 'ja' });
  play.setTranslation({ langOf: async () => lang, playOf: (id) => how(id), overlay: async () => null, langs: ['ru'] });
  const page = async () => {
    const r = await raw(`${await gameUrl('Game')}/index.html`);
    assert.strictEqual(r.status, 200);
    return (r.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(r.body) : r.body).toString();
  };
  assert.match(await page(), /"tl":"ru","tlMode":"play","tlSrc":"ja"/);
  how = async () => ({ mode: 'play', src: '' });
  assert.match(await page(), /"tlMode":"play","tlSrc":"other"/);
  how = async () => ({ mode: 'all' });
  assert.doesNotMatch(await page(), /"tlMode"|"tlSrc"/);
  how = async () => { throw new Error('файл игры не разобрался'); };
  const broken = await page();
  assert.match(broken, /"tl":"ru"/);
  assert.doesNotMatch(broken, /"tlMode"/);
  lang = '';
  assert.doesNotMatch(await page(), /"tl"|"tlMode"/);
});

test('перевод: по ходу игры — rpg-fixes: готовые части (__RPG.tlDone) — без вопроса и без ожидания; остальные спрашиваются, когда событие началось, а не на реплике (английская игра)', async () => {
  const say = (...l) => tlSay(...l);
  const walk = { code: 205, indent: 0, parameters: [-1, { list: [{ code: 0 }], repeat: false, skippable: false, wait: true }] };
  const done = { id: 7, pages: [{ list: [...say('Welcome back.'), tlEnd] }] };
  const fresh = { id: 8, pages: [{ list: [walk, ...say('Who are you?'), tlEnd] }] };
  const rig = partsRig({ rpg: { tl: 'ru', tlMode: 'play', tlSrc: 'other', tlDone: ['Map012.E7'] }, $dataMap: { events: [null, null, null, null, null, null, null, done, fresh] } });
  const it = new rig.Interp();
  // Готовая часть: по буквам не видно, переведена ли реплика, но список с сервера говорит — да. Ни вопроса, ни ожидания
  it.setup(done.pages[0].list, 7);
  rig.frame(it);
  assert.deepStrictEqual([rig.shown, rig.asked], [['Welcome back.'], []]);
  // Новая: вопрос ушёл, как только событие началось (игрок в нём — run), до первой реплики
  it.setup(fresh.pages[0].list, 8);
  assert.deepStrictEqual([rig.asked, rig.kinds], [['mimikin-tl/part/Map012.E8.json'], ['run']]);
  rig.frame(it);
  rig.frame(it);
  assert.deepStrictEqual(rig.shown, ['Welcome back.'], 'реплика ждёт уже начатый вопрос, второго нет');
  rig.answer({ pages: [{ list: tlCopy(fresh.pages[0].list, { 'Who are you?': 'Кто ты?' }) }], left: 0 });
  await rig.flush();
  rig.frame(it);
  assert.deepStrictEqual([rig.shown, rig.asked.length], [['Welcome back.', 'Кто ты?'], 1]);
});

test('перевод: по ходу игры — rpg-fixes: общие события из 117 и параллельные — ранним запросом (soon) при начале события, без повтора; реплика после раннего спрашивает сама и ждёт (MV)', async () => {
  const wait = { code: 230, indent: 0, parameters: [60] };
  const call = (n) => ({ code: 117, indent: 0, parameters: [n] });
  const ce = (k, text) => ({ id: k, trigger: 0, list: text ? [...tlSay(text), tlEnd] : [{ code: 121, indent: 0, parameters: [1, 1, 0] }, tlEnd] });
  const $dataCommonEvents = [null, ce(1, '一番目。'), ce(2, ''), ce(3, '三番目。'), ce(4, '四番目。'), ce(5, '五番目。'), ce(6, '六番目。'), ce(7, '七番目。'), ce(8, '八番目。')];
  const npc = { id: 7, pages: [{ trigger: 0, list: [wait, call(1), call(2), call(3), call(4), call(5), call(6), call(7), call(1), ...tlSay('話そう。'), tlEnd] }] };
  const rain = { id: 9, pages: [{ trigger: 4, list: [...tlSay('雨だ。'), wait, tlEnd] }] };
  const rig = partsRig({ $dataMap: { events: [null, null, null, null, null, null, null, npc, null, rain] }, $dataCommonEvents });
  const it = new rig.Interp();
  it.setup(npc.pages[0].list, 7);
  // Событие — сразу (run); вызовы — ранним запросом, не больше пяти за раз, без общих событий без реплик (CE2) и без повторов (CE1)
  assert.deepStrictEqual(rig.asked, ['mimikin-tl/part/Map012.E7.json', 'mimikin-tl/part/CE1.json', 'mimikin-tl/part/CE3.json', 'mimikin-tl/part/CE4.json',
    'mimikin-tl/part/CE5.json', 'mimikin-tl/part/CE6.json']);
  assert.deepStrictEqual(rig.kinds, ['run', 'soon', 'soon', 'soon', 'soon', 'soon']);
  // Событие началось снова (вышли и заговорили опять) — вопросы ещё идут: новых нет
  it.setup(npc.pages[0].list, 7);
  assert.strictEqual(rig.asked.length, 6);
  // Ранние ответили сразу, перевода ещё нет (left)
  rig.answer({ pages: [{ list: npc.pages[0].list }], left: 1 });
  for (const k of [1, 3, 4, 5, 6]) rig.answer({ list: $dataCommonEvents[k].list, left: 1 });
  await rig.flush();
  // Вызов CE3 (дочерний интерпретатор): ранний запрос уже был, реплика спрашивает сама (run) и ждёт ответа
  const child = new rig.Interp(1);
  child.setup($dataCommonEvents[3].list, 7);
  assert.strictEqual(rig.asked.length, 6, 'начало общего события — ранний вопрос уже был');
  rig.frame(child);
  assert.deepStrictEqual([rig.asked.slice(6), rig.kinds.slice(6), rig.shown], [['mimikin-tl/part/CE3.json'], ['run'], []]);
  rig.answer({ list: tlCopy($dataCommonEvents[3].list, { '三番目。': 'Third.' }), left: 0 });
  await rig.flush();
  rig.frame(child);
  assert.deepStrictEqual(rig.shown, ['Third.']);
  // Ранний ещё в пути, а реплика уже пришла — ждёт его; он ответил без перевода — реплика спрашивает сама и ждёт дальше
  const one = ce(1, '一つ。');
  const host = { id: 1, pages: [{ trigger: 0, list: [call(1), tlEnd] }] };
  const rig2 = partsRig({ $dataCommonEvents: [null, one], $dataMap: { events: [null, host] } });
  new rig2.Interp().setup(host.pages[0].list, 1);
  assert.deepStrictEqual([rig2.asked, rig2.kinds], [['mimikin-tl/part/CE1.json'], ['soon']], 'у события без реплик — только его вызов');
  const c = new rig2.Interp(1);
  c.setup(one.list, 1);
  rig2.frame(c);
  assert.deepStrictEqual([rig2.shown, rig2.asked.length], [[], 1]);
  rig2.answer({ list: one.list, left: 1 });
  await rig2.flush();
  rig2.frame(c);
  assert.deepStrictEqual([rig2.shown, rig2.asked.length, rig2.kinds[1]], [[], 2, 'run']);
  rig2.answer({ list: tlCopy(one.list, { '一つ。': 'One.' }), left: 0 });
  await rig2.flush();
  rig2.frame(c);
  assert.deepStrictEqual(rig2.shown, ['One.']);
  // Параллельное событие карты — ранним запросом; начинается заново каждые несколько кадров — вопрос один на 30 с
  const par = new rig.Interp();
  const n = rig.asked.length;
  par.setup(rain.pages[0].list, 9);
  par.setup(rain.pages[0].list, 9);
  rig.answer({ pages: [{ list: rain.pages[0].list }], left: 1 });
  await rig.flush();
  rig.clock.now += 5000;
  par.setup(rain.pages[0].list, 9);
  assert.deepStrictEqual([rig.asked.slice(n), rig.kinds.slice(n)], [['mimikin-tl/part/Map012.E9.json'], ['soon']]);
});

test('перевод: по ходу игры — rpg-fixes: большая карта (__RPG.tlBig) — события рядом с игроком заранее: ближние первыми, только «действие» и «касание» с репликой, не чаще раза в 5 с', async () => {
  const ev = (k, x, y, trigger, text) => {
    const list = text ? [...tlSay(text), tlEnd] : [tlEnd];
    return { data: { id: k, pages: [{ trigger, list }] }, game: { x, y, eventId: () => k, page: () => ({ trigger, list }) } };
  };
  const all = [ev(1, 12, 10, 0, '近い。'), ev(2, 30, 30, 0, '遠い。'), ev(3, 11, 11, 4, '並列。'), ev(4, 10, 12, 1, '済んだ。'), ev(5, 10, 9, 0, ''), ev(6, 10, 11, 2, 'すぐそば。')];
  // Списки страниц — те же, что в $dataMap (как у Game_Event.page)
  for (const e of all) e.game.page = ((pg) => () => pg)(e.data.pages[0]);
  const $dataMap = { events: [null, ...all.map((e) => e.data)] };
  const player = { x: 10, y: 10 };
  const rig = partsRig({ rpg: { tl: 'en', tlMode: 'play', tlSrc: 'ja', tlBig: ['Map012'], tlDone: ['Map012.E4'] }, $dataMap, player, mapEvents: all.map((e) => e.game) });
  rig.tick(1000);
  assert.deepStrictEqual(rig.asked, ['mimikin-tl/part/Map012.E6.json', 'mimikin-tl/part/Map012.E1.json']);
  assert.deepStrictEqual(rig.kinds, ['soon', 'soon']);
  // Через секунду — ещё рано; через 5 с — уже спрошенные не спрашиваем снова
  player.x = 29;
  player.y = 29;
  rig.tick(1000);
  assert.strictEqual(rig.asked.length, 2);
  rig.tick(4500);
  assert.deepStrictEqual(rig.asked.slice(2), ['mimikin-tl/part/Map012.E2.json']);
  // Карта не большая — не спрашиваем
  const small = partsRig({ rpg: { tl: 'en', tlMode: 'play', tlSrc: 'ja', tlBig: ['Map003'] }, $dataMap, player: { x: 10, y: 10 }, mapEvents: all.map((e) => e.game) });
  small.tick(1000);
  assert.deepStrictEqual(small.asked, []);
});

test('перевод: по ходу игры — готовые части для страницы (__RPG.tlDone): ровно те, где ничего не ждёт службы (как left 0 у части), «не вышло» — тоже; большие карты — tlBig; сверх предела — без списка', async (t) => {
  const { play, root: games, raw, gameUrl, zlib } = await mapsRig(t);
  const { svc, db, idle } = await playEnv(t, games);
  playGame(games);
  await svc.setLang('G', 'en', 'play');
  await idle();
  const text = await svc.gameText('G');
  const left = async (n) => (await svc.needOf('G', 'en', text, svc.partKeys(text, n))).length;
  let pp = await svc.playParts('G', 'en');
  // При включении переведены база и стартовая карта: её событие готово, остальные ждут входа
  assert.ok(pp.done.includes('Map001.E1'), pp.done.join(' '));
  for (const n of ['Map002.E1', 'Map003.E2', 'CE1', 'CE4']) assert.ok(!pp.done.includes(n), n);
  const names = [...text.events.keys(), ...[...text.parts.keys()].filter((n) => /^CE\d+$/.test(n))];
  for (const n of names) assert.strictEqual(pp.done.includes(n), (await left(n)) === 0, n);
  // Строка, что у службы не вышла, не ждёт: часть готова
  await db.run("INSERT INTO translations (src, lang, text, engine, origin, at) VALUES ('五番目のマップです。', 'en', '', 'deepl', 'failed', 0)");
  svc.version++;
  pp = await svc.playParts('G', 'en');
  assert.ok(pp.done.includes('Map005.E1'));
  assert.deepStrictEqual(pp.big, ['Map003'], 'текст больше mapCap');
  await fsp.writeFile(path.join(games, 'G', 'www', 'index.html'), '<!doctype html><title>G</title><body></body>');
  play.setTranslation({ langOf: (id) => svc.langOf(id), playOf: (id) => svc.playOf(id), playParts: (id, l) => svc.playParts(id, l), overlay: async () => null, langs: ['en'] });
  const page = async () => {
    const r = await raw(`${await gameUrl('G')}/www/index.html`);
    assert.strictEqual(r.status, 200);
    return (r.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(r.body) : r.body).toString();
  };
  const html = await page();
  assert.match(html, /"tlDone":\[[^\]]*"Map001\.E1"/);
  assert.match(html, /"tlBig":\["Map003"\]/);
  // Готовых больше seenMax.parts — страница без списка, всё как раньше
  svc.playOpts.seenMax.parts = 1;
  svc.version++;
  const over = await page();
  assert.doesNotMatch(over, /"tlDone"/);
  assert.match(over, /"tlMode":"play"/);
});

test('перевод: по ходу игры — ранний запрос части (soon): вперёд очереди без ожидания и без записи пройденным; свой предел и знаки на вход на карту; предел обычных частей не трогает', async (t) => {
  const { play, root: games, raw, gameUrl } = await mapsRig(t);
  const { svc, sent, idle, hold, until } = await playEnv(t, games);
  const data = playGame(games);
  const say = (l) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, ''] }, { code: 401, indent: 0, parameters: [l] }];
  // CE41 короткое, но зовёт (117) длинное CE42: цена раннего запроса — с цепочкой
  fs.writeFileSync(path.join(data, 'CommonEvents.json'), JSON.stringify([null, ...Array.from({ length: 40 }, (_, k) => ({ id: k + 1, name: `c${k + 1}`, list: [...say(`共通${k + 1}。`), { code: 0, indent: 0, parameters: [] }] })),
    { id: 41, name: 'c41', list: [...say('呼ぶ。'), { code: 117, indent: 0, parameters: [42] }, { code: 0, indent: 0, parameters: [] }] },
    { id: 42, name: 'c42', list: [...say('とても長い呼び出し先の台詞です。'), { code: 0, indent: 0, parameters: [] }] }]));
  play.setTranslation({ langOf: (id) => svc.langOf(id), overlay: (id, n, r) => svc.overlay(id, n, r), enter: (id, n) => svc.enter(id, n), part: (id, n, now, how) => svc.part(id, n, now, how), langs: ['en'] });
  await svc.setLang('G', 'en', 'play');
  await idle();
  // Служба молчит: ранний ответ — сразу (заголовок X-Mimikin-Part: soon), перевод встал в очередь и придёт, пройденным часть не стала
  svc.playOpts.hold.part = 3000;
  const gate = hold();
  let at = Date.now();
  const r = await raw(`${await gameUrl('G')}/www/mimikin-tl/part/CE1.json`, { 'x-mimikin-part': 'soon' });
  assert.ok(Date.now() - at < 1000, `ждали ${Date.now() - at} мс`);
  assert.strictEqual(JSON.parse(r.body.toString()).left, 1);
  assert.deepStrictEqual((await svc.seenOf('G')).parts, []);
  gate.open();
  await until(() => sent.includes('共通1。'));
  await idle();
  // Предел: 20 новых за 10 с; та же часть снова — не новая. Обычные части после них — все вперёд очереди
  const want = [];
  svc.playWant = async (id, lang, name, ms, o) => { want.push(`${name}${o?.seen === false ? ' soon' : ''}`); return true; };
  const now = Date.now() + 60000;
  svc.soonLeft.set('G', 10000);
  for (let k = 2; k <= 22; k++) await svc.part('G', `CE${k}`, now + k, { soon: true });
  await svc.part('G', 'CE2', now + 30, { soon: true });
  assert.deepStrictEqual(want, Array.from({ length: 20 }, (_, k) => `CE${k + 2} soon`));
  for (let k = 23; k <= 32; k++) await svc.part('G', `CE${k}`, now + 40 + k, { rush: true });
  assert.deepStrictEqual(want.slice(20), Array.from({ length: 10 }, (_, k) => `CE${k + 23}`), 'ранние не съели предел обычных');
  // Знаки: ранним — не больше prefetch на вход на карту; сверх — ничего в очередь, ответ — что есть. Вход на карту — заново
  want.length = 0;
  svc.soonLeft.set('G', 12);
  for (const k of [33, 34, 35]) await svc.part('G', `CE${k}`, now + 20000 + k, { soon: true });
  assert.deepStrictEqual(want, ['CE33 soon', 'CE34 soon']);
  await svc.enter('G', 'Map002', now + 20100);
  await svc.part('G', 'CE35', now + 20200, { soon: true });
  assert.deepStrictEqual(want.slice(2), ['Map002', 'CE35 soon']);
  // Цепочка общих событий — в цене: сама часть в остаток влезает, а с вызовом нет — ранний запрос не уходит
  want.length = 0;
  svc.soonLeft.set('G', 10);
  await svc.part('G', 'CE41', now + 40000, { soon: true });
  assert.deepStrictEqual(want, [], 'вызов дороже остатка');
  svc.soonLeft.set('G', 200);
  await svc.part('G', 'CE41', now + 40100, { soon: true });
  assert.deepStrictEqual([want, svc.soonLeft.get('G')], [['CE41 soon'], 200 - 3 - 16]);
  // Перебор упёрся в предел обычных частей — ранних сверх него нет; окно прошло — снова можно
  want.length = 0;
  svc.soonLeft.set('G', 10000);
  for (let k = 1; k <= 10; k++) await svc.part('G', `CE${k}`, now + 50000 + k);
  await svc.part('G', 'CE40', now + 50020, { soon: true });
  assert.deepStrictEqual(want, Array.from({ length: 10 }, (_, k) => `CE${k + 1}`));
  await svc.part('G', 'CE40', now + 70000, { soon: true });
  assert.deepStrictEqual(want.slice(10), ['CE40 soon']);
});

test('перевод: по ходу игры — часть, где игрок сейчас (run): первые реплики — отдельным запросом, не дожидаясь ушедшей волны; ответ — когда готовы они; второй раз ничего не уходит, потрачено — верно', async (t) => {
  // Ворота — до playEnv: его stop() в конце ждёт прогон, а тот — ворота (тест упал раньше, чем открыл их)
  let open;
  let opened = false;
  const gate = new Promise((r) => { open = () => { opened = true; r(); }; });
  t.after(() => open());
  const calls = [];
  const { svc, root, idle, until } = await playEnv(t);
  const data = playGame(root);
  const say = (l) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, ''] }, { code: 401, indent: 0, parameters: [l] }];
  const lines = Array.from({ length: 12 }, (_, k) => `長い場面の${k + 1}行目です。`);
  const ces = JSON.parse(fs.readFileSync(path.join(data, 'CommonEvents.json'), 'utf8'));
  ces.push({ id: 5, name: 'c5', list: [...lines.flatMap(say), { code: 0, indent: 0, parameters: [] }] });
  fs.writeFileSync(path.join(data, 'CommonEvents.json'), JSON.stringify(ces));
  // Волна с Map002 висит, пока тест не откроет: так у нейросети волна идёт 2–9 с
  svc.engines = { deepl: async (texts) => {
    calls.push({ texts: [...texts], during: !opened });
    if (texts.includes('二番目のマップです。')) await gate;
    return texts.map((x) => `EN${x.length}`);
  } };
  await svc.setLang('G', 'en', 'play');
  await idle();
  svc.playOpts.hold.part = 3000;
  const entering = svc.part('G', 'Map002.E1', Date.now());
  await until(() => calls.some((c) => c.texts.includes('二番目のマップです。')));
  const t0 = Date.now();
  const got = await svc.part('G', 'CE5', Date.now(), { rush: true });
  const waited = Date.now() - t0;
  assert.ok(waited < 1500, `ждали ${waited} мс`);
  assert.ok(!opened);
  // Первые восемь реплик — переведены (отдельный запрос, пока волна висит), остальные четыре — следом
  assert.deepStrictEqual(got.list.filter((c) => c.code === 401).map((c) => c.parameters[0]), [...lines.slice(0, 8).map((l) => `EN${l.length}`), ...lines.slice(8)]);
  assert.strictEqual(got.left, 4);
  const early = calls.filter((c) => c.during).flatMap((c) => c.texts);
  assert.deepStrictEqual(lines.map((l) => early.includes(l)), lines.map((_, k) => k < 8));
  open();
  await entering;
  await until(() => calls.some((c) => c.texts.includes(lines[11])));
  await idle();
  const all = calls.flatMap((c) => c.texts);
  assert.strictEqual(new Set(all).size, all.length, `второй раз: ${all.filter((x, k) => all.indexOf(x) !== k).join(' | ')}`);
  assert.strictEqual((await svc.part('G', 'CE5', Date.now())).left, 0);
  // Потрачено — все знаки, что ушли службе, ровно по разу
  assert.strictEqual((await svc.status('G')).spent.deepl, all.reduce((n, x) => n + x.length, 0));
});

test('перевод: по ходу игры — первые реплики части (run): служба упала на них, пока волна идёт, — реплика оригиналом, ключи назад в очередь и уходят с волной; записаны по разу, «сделано» и «потрачено» — верно', async (t) => {
  let open;
  let opened = false;
  const gate = new Promise((r) => { open = () => { opened = true; r(); }; });
  t.after(() => open());
  const calls = [];
  const { svc, root, idle, until } = await playEnv(t);
  const data = playGame(root);
  const say = (l) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, ''] }, { code: 401, indent: 0, parameters: [l] }];
  const lines = Array.from({ length: 12 }, (_, k) => `長い場面の${k + 1}行目です。`);
  const ces = JSON.parse(fs.readFileSync(path.join(data, 'CommonEvents.json'), 'utf8'));
  ces.push({ id: 5, name: 'c5', list: [...lines.flatMap(say), { code: 0, indent: 0, parameters: [] }] });
  fs.writeFileSync(path.join(data, 'CommonEvents.json'), JSON.stringify(ces));
  // Волна с Map002 висит, пока тест не откроет; отдельный запрос первых реплик (пока волна висит) служба не принимает
  svc.engines = { deepl: async (texts) => {
    const call = { texts: [...texts], ok: false };
    calls.push(call);
    if (texts.includes('二番目のマップです。')) await gate;
    if (!opened && texts.includes(lines[0])) throw new Error('DeepL ответил 503');
    call.ok = true;
    return texts.map((x) => `EN${x.length}`);
  } };
  await svc.setLang('G', 'en', 'play');
  await idle();
  svc.playOpts.hold.part = 800;
  const entering = svc.part('G', 'Map002.E1', Date.now());
  await until(() => calls.some((c) => c.texts.includes('二番目のマップです。')));
  const got = await svc.part('G', 'CE5', Date.now(), { rush: true });
  // Не вышло — реплики оригиналом (срок ожидания вышел), игра идёт
  assert.deepStrictEqual(got.list.filter((c) => c.code === 401).map((c) => c.parameters[0]), lines);
  assert.ok(calls.some((c) => !c.ok && c.texts.includes(lines[0])), 'первые реплики уходили отдельно');
  open();
  await entering;
  await until(() => calls.some((c) => c.ok && c.texts.includes(lines[0])) && calls.some((c) => c.ok && c.texts.includes(lines[11])));
  await idle();
  // Каждая реплика переведена (записана) ровно один раз; не вышедшие — вернулись и ушли с волной
  const ok = calls.filter((c) => c.ok).flatMap((c) => c.texts);
  assert.strictEqual(new Set(ok).size, ok.length, `второй раз: ${ok.filter((x, k) => ok.indexOf(x) !== k).join(' | ')}`);
  assert.deepStrictEqual(lines.map((l) => ok.filter((x) => x === l).length), lines.map(() => 1));
  assert.strictEqual((await svc.part('G', 'CE5', Date.now())).left, 0);
  // Потрачено — знаки принятых запросов, не вышедший не в счёт; «сделано» не больше всего
  const st = await svc.status('G');
  assert.strictEqual(st.spent.deepl, ok.reduce((n, x) => n + x.length, 0));
  assert.ok(st.done <= st.total, `сделано ${st.done} из ${st.total}`);
});

test('перевод: по ходу игры — первые реплики части (run) у нейросети: ответ оборвался на середине — готовые куски (e.done) сразу в игре и в счёт знаков, остальное уходит с волной; ни одна реплика не уходит второй раз', async (t) => {
  let open;
  let opened = false;
  const gate = new Promise((r) => { open = () => { opened = true; r(); }; });
  t.after(() => open());
  const calls = [];
  const { svc, root, idle, until } = await playEnv(t);
  const data = playGame(root);
  const say = (l) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, ''] }, { code: 401, indent: 0, parameters: [l] }];
  const lines = Array.from({ length: 12 }, (_, k) => `長い場面の${k + 1}行目です。`);
  const ces = JSON.parse(fs.readFileSync(path.join(data, 'CommonEvents.json'), 'utf8'));
  ces.push({ id: 5, name: 'c5', list: [...lines.flatMap(say), { code: 0, indent: 0, parameters: [] }] });
  fs.writeFileSync(path.join(data, 'CommonEvents.json'), JSON.stringify(ces));
  // Своя модель (адрес в домашней сети): русский переводит нейросеть, DeepL не нужен
  const secrets = require('../src/utils/secrets.js');
  secrets.setSavedSecret('llm', 'http://127.0.0.1:9/v1|m1|k1');
  t.after(() => secrets.setSavedSecret('llm', ''));
  const ru = (x) => `RU${x.length}`;
  // Волна с Map002 висит, пока тест не откроет; отдельный запрос первых реплик (пока волна висит) обрывается на третьем куске:
  // первые три пришли (e.done, как у translateLLM), остальных нет
  svc.engines = { deepl: async () => { throw new Error('DeepL не нужен: русский переводит нейросеть'); }, llm: async (texts, lang, value, opts) => {
    const call = { texts: [...texts], ok: false, done: [], short: !!opts?.shorten };
    calls.push(call);
    if (call.short) { call.ok = true; return texts.map(() => ''); }
    if (texts.includes('二番目のマップです。')) await gate;
    if (!opened && texts.includes(lines[0])) {
      call.done = texts.slice(0, 3);
      throw Object.assign(new Error('нейросеть оборвала ответ'), { done: texts.map((x, k) => (k < 3 ? ru(x) : undefined)) });
    }
    call.ok = true;
    return texts.map(ru);
  } };
  await svc.setLang('G', 'ru', 'play');
  await idle();
  svc.playOpts.hold.part = 800;
  const entering = svc.part('G', 'Map002.E1', Date.now());
  await until(() => calls.some((c) => c.texts.includes('二番目のマップです。')));
  const got = await svc.part('G', 'CE5', Date.now(), { rush: true });
  const cut = calls.find((c) => c.done.length);
  assert.ok(cut, 'первые реплики уходили отдельно');
  assert.deepStrictEqual(cut.done, lines.slice(0, 3));
  // Готовое из оборванного ответа — уже в игре; остальное — оригиналом (срок ожидания вышел), игра идёт
  assert.deepStrictEqual(got.list.filter((c) => c.code === 401).map((c) => c.parameters[0]), [...lines.slice(0, 3).map(ru), ...lines.slice(3)]);
  assert.ok(!opened);
  open();
  await entering;
  await until(() => lines.slice(3).every((l) => calls.some((c) => c.ok && c.texts.includes(l))));
  await idle();
  // Каждая реплика переведена ровно один раз: готовые куски второй раз не уходят, не пришедшие ушли с волной
  const took = [...calls.flatMap((c) => c.done), ...calls.filter((c) => c.ok && !c.short).flatMap((c) => c.texts)];
  assert.deepStrictEqual(lines.map((l) => took.filter((x) => x === l).length), lines.map(() => 1), took.join(' | '));
  assert.strictEqual((await svc.part('G', 'CE5', Date.now())).left, 0);
  // Знаки — за принятое: ответы целиком и готовые куски оборванного, не пришедшие куски не в счёт
  const chars = [...calls.flatMap((c) => c.done), ...calls.filter((c) => c.ok).flatMap((c) => c.texts)].reduce((n, x) => n + x.length, 0);
  assert.strictEqual(await svc.usage('llm'), chars);
  const st = await svc.status('G');
  assert.ok(st.done <= st.total, `сделано ${st.done} из ${st.total}`);
});

test('перевод: разбор игры старше часа, пока в игру играют, — ответ сразу прежним, новый читается в фоне и один раз; простой 10 минут — новый разбор, как раньше', async (t) => {
  const { svc, root } = await queueEnv(t);
  tlGame(root);
  let loads = 0;
  let release = null;
  const load = svc.loadGameText.bind(svc);
  svc.loadGameText = async (...a) => { loads++; if (release) await release.promise; return load(...a); };
  const t0 = Date.now();
  const first = await svc.parsedText('G', t0);
  // Словарь по прежнему разбору: после перечтения — тоже сразу прежний, а новый собирается в фоне (не дописыванием: разбор другой).
  // Здесь, пока часы теста не ушли вперёд: словарь берёт разбор по настоящим часам
  const d0 = await svc.dictionary('G', 'en');
  const k0 = svc.dicts.get('G\nen');
  // Играют: обращения чаще, чем раз в 10 минут
  for (let m = 9; m <= 54; m += 9) assert.strictEqual(await svc.parsedText('G', t0 + m * 60000), first);
  assert.strictEqual(loads, 1);
  release = {};
  release.promise = new Promise((r) => { release.open = r; });
  const r = release;
  t.after(() => r.open());
  const late = t0 + 61 * 60000;
  assert.strictEqual(await svc.parsedText('G', late), first, 'прежний — сразу');
  assert.strictEqual(await svc.parsedText('G', late + 1000), first);
  assert.strictEqual(loads, 2, 'перечтение одно');
  release = null;
  r.open();
  for (let k = 0; k < 200 && svc.cache.get('G') === first; k++) await new Promise((x) => setTimeout(x, 5));
  const fresh = await svc.parsedText('G', late + 2000);
  assert.ok(fresh && fresh !== first && fresh.at === late, 'новый встал на место прежнего');
  assert.strictEqual(loads, 2);
  k0.at = Date.now() - 6000;
  assert.strictEqual(await svc.dictionary('G', 'en'), d0, 'словарь — прежний сразу');
  for (let k = 0; k < 400 && svc.dicts.get('G\nen') === k0; k++) await new Promise((x) => setTimeout(x, 5));
  assert.ok(svc.dicts.get('G\nen') !== k0 && svc.dicts.get('G\nen').text !== k0.text, 'словарь собран по новому разбору');
  assert.ok((await svc.dictionary('G', 'en')) instanceof Map);
  assert.strictEqual(loads, 2);
  // Простой больше 10 минут — разбор заново на пути запроса, как раньше
  const back = await svc.parsedText('G', late + 2000 + 11 * 60000);
  assert.ok(back !== fresh && loads === 3);
});

// Словарь дописывается записями прогона (translate.js, wrote → catchUp) — проверка сравнением: после каждой записи он такой же,
// как словарь, собранный с нуля другим сервисом на той же базе
function dictGame(root, id = 'G', extra = []) {
  tlGame(root);
  if (id !== 'G') fs.cpSync(path.join(root, 'G'), path.join(root, id), { recursive: true });
  const data = path.join(root, id, 'www', 'data');
  const msg = (...l) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, ''] }, ...l.map((x) => ({ code: 401, indent: 0, parameters: [x] }))];
  fs.writeFileSync(path.join(data, 'Map002.json'), JSON.stringify({ displayName: '町', note: '', events: [null, { id: 1, name: 'E', note: '', pages: [{ list: [
    ...msg('やあ、今日は朝からずっと歩いてきたけど', 'いい天気だね。'), ...msg('はい。'), ...msg('ポーションを店でたくさん買ったんだけど', '持ちきれなくて', 'よかった。'),
    ...msg('アリスが村の入口の方からゆっくりと', 'はい。'), ...extra.flatMap((x) => msg(...x)),
    { code: 0, indent: 0, parameters: [] }] }] }] }));
  return data;
}
async function sameDict(svc, db, root, id, lang) {
  const { TranslateService } = require('../src/services/translate.js');
  const fresh = new TranslateService();
  fresh.setDependencies({ dbService: { get: () => db }, gamesDir: root });
  fresh.termPacks = svc.termPacks;
  const a = await svc.dictionary(id, lang, { fresh: true });
  const b = await fresh.dictionary(id, lang);
  const sorted = (m) => [...m].sort((x, y) => (x[0] < y[0] ? -1 : 1));
  assert.deepStrictEqual(sorted(a), sorted(b));
  const ma = await svc.metaOf(id, lang);
  const mb = await fresh.metaOf(id, lang);
  for (const k of ['built', 'legacy', 'owned']) assert.deepStrictEqual([...ma[k]].sort(), [...mb[k]].sort(), k);
}

test('перевод: словарь дописывается записями прогона — после случайных записей (строки, реплики целиком, строки реплик, «не вышло», свои, правка, слово игры) он такой же, как собранный с нуля; сборка целиком — только где нужно', async (t) => {
  const { svc, db, root } = await queueEnv(t);
  dictGame(root);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  let builds = 0;
  const build = svc.buildDict.bind(svc);
  svc.buildDict = async (...a) => { builds++; return build(...a); };
  for (const legacy of [true, false]) {
    await db.run("INSERT OR REPLACE INTO game_translation (id, lang, state, done) VALUES ('G', 'en', 'done', 5)");
    if (!legacy) await db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('tl_whole_en_G', '1')");
    await db.run('DELETE FROM translations');
    svc.version++;
    await svc.dictionary('G', 'en');
    const hit = svc.dicts.get('G\nen');
    const text = await svc.gameText('G');
    assert.ok([...text.units.values()].some((u) => u.lines.length > 1), 'есть реплики из нескольких строк');
    const lines = [...hit.plain].filter((s) => !hit.terms.has(s));
    const units = [...text.units.keys()];
    const terms = [...hit.terms];
    assert.ok(lines.length > 5 && units.length > 2 && terms.length > 0);
    let patched = 0;
    for (let step = 0; step < 60; step++) {
      const r = rnd();
      const before = builds;
      let expectBuild = false;
      if (r < 0.65) {
        const srcs = [...new Set(Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => pick(rnd() < 0.5 ? lines : units)))];
        for (const s of srcs) {
          const origin = pick(['machine', 'machine', 'machine', 'failed', 'import']);
          const t = origin === 'failed' ? '' : text.units.has(s) ? s.split('\n').map((l, k) => `${origin}${step}.${k}`).join('\n') : `${origin}${step}`;
          await db.run('INSERT OR REPLACE INTO translations (src, lang, text, engine, origin, at) VALUES (?, ?, ?, ?, ?, 0)', [s, 'en', t, origin === 'import' ? 'import' : 'deepl', origin]);
        }
        svc.wrote('en', srcs);
        patched++;
      } else if (r < 0.75) {
        // Слово игры переписано прогоном: от него зависят собранные строки — сборка целиком
        const s = pick(terms);
        await db.run('INSERT OR REPLACE INTO translations (src, lang, text, engine, origin, at) VALUES (?, ?, ?, ?, ?, 0)', [s, 'en', `Term${step}`, 'deepl', 'machine']);
        svc.wrote('en', [s]);
        expectBuild = true;
      } else if (r < 0.85) {
        // Правка руками — как раньше, мимо прогона (this.version)
        await svc.setOwn(pick(lines), 'en', `Own${step}`);
        expectBuild = true;
      } else if (r < 0.92) {
        await svc.words.pinAuto('G', 'en', [{ src: pick(terms), text: `Pin${step}`, kind: 'name' }]);
        expectBuild = null;
      } else {
        // Запись другой игры: этих строк здесь нет — словарь тот же, без сборки
        await db.run("INSERT OR REPLACE INTO translations (src, lang, text, engine, origin, at) VALUES ('よそのゲームの行。', 'en', ?, 'deepl', 'machine', 0)", [`Other${step}`]);
        svc.wrote('en', ['よそのゲームの行。']);
      }
      await sameDict(svc, db, root, 'G', 'en');
      if (expectBuild === false) assert.strictEqual(builds, before, `шаг ${step}: без сборки целиком`);
      if (expectBuild === true) assert.strictEqual(builds, before + 1, `шаг ${step}: сборка целиком`);
    }
    assert.ok(patched > 20, `дописываний: ${patched}`);
  }
});

test('перевод: запись строк одной игры не собирает словарь другой (assemble не зовётся), общая строка дописывается в обе; большая запись — сборка в фоне, запрос получает прежний словарь', async (t) => {
  const { svc, db, root } = await queueEnv(t);
  dictGame(root);
  dictGame(root, 'B', [['ビーだけの長い行で、まだまだ続いていくのですが', '続きです。']]);
  for (const id of ['G', 'B']) await db.run("INSERT OR REPLACE INTO game_translation (id, lang, state, done) VALUES (?, 'en', 'done', 5)", [id]);
  await svc.dictionary('G', 'en');
  await svc.dictionary('B', 'en');
  const calls = [];
  const assemble = svc.assemble.bind(svc);
  svc.assemble = async (id, lang, text, map, own, lines, ...rest) => { calls.push([id, lines.length]); return assemble(id, lang, text, map, own, lines, ...rest); };
  await db.run("INSERT INTO translations (src, lang, text, engine, origin, at) VALUES ('ビーだけの長い行で、まだまだ続いていくのですが', 'en', 'Only B', 'deepl', 'machine', 0)");
  svc.wrote('en', ['ビーだけの長い行で、まだまだ続いていくのですが']);
  assert.strictEqual((await svc.dictionary('G', 'en')).get('ビーだけの長い行で、まだまだ続いていくのですが'), undefined);
  assert.deepStrictEqual(calls, [], 'словарь G не тронут');
  const b = await svc.dictionary('B', 'en');
  assert.strictEqual(b.get('ビーだけの長い行で、まだまだ続いていくのですが'), 'Only B');
  assert.deepStrictEqual(calls, [['B', 1]], 'у B — одна строка, не вся игра');
  // Общая строка — в обе
  calls.length = 0;
  await db.run("INSERT INTO translations (src, lang, text, engine, origin, at) VALUES ('いい天気だね。', 'en', 'Nice day.', 'deepl', 'machine', 0)");
  svc.wrote('en', ['いい天気だね。']);
  assert.strictEqual((await svc.dictionary('G', 'en')).get('いい天気だね。'), 'Nice day.');
  assert.strictEqual((await svc.dictionary('B', 'en')).get('いい天気だね。'), 'Nice day.');
  assert.deepStrictEqual(calls, [['G', 1], ['B', 1]]);
  // Больше PATCH_MAX строк за раз — сборка целиком в фоне: запрос сразу получает прежний словарь, следующий — новый
  const g0 = await svc.dictionary('G', 'en');
  const all = [...svc.dicts.get('G\nen').plain];
  const many = [...all, 'よその行。'];
  for (const s of all) await db.run("INSERT OR REPLACE INTO translations (src, lang, text, engine, origin, at) VALUES (?, 'en', ?, 'deepl', 'machine', 0)", [s, `X ${s}`]);
  svc.dicts.get('G\nen').at = 0;
  svc.patchMax = 3;
  svc.wrote('en', many);
  assert.strictEqual(await svc.dictionary('G', 'en'), g0, 'прежний — сразу');
  await svc.dictPending.get('G\nen');
  assert.strictEqual((await svc.dictionary('G', 'en')).get('いい天気だね。'), 'X いい天気だね。');
  // Прошлая сборка была только что (меньше 5 с): запрос получает прежний, а сборка идёт сама, когда 5 с выйдут, — без нового запроса
  for (const s of all) await db.run("UPDATE translations SET text = ? WHERE src = ? AND lang = 'en'", [`Y ${s}`, s]);
  const g1 = svc.dicts.get('G\nen');
  g1.at = Date.now() - 4800;
  svc.wrote('en', many);
  assert.strictEqual(await svc.dictionary('G', 'en'), g1.map, 'прежний — сразу');
  assert.ok(!svc.dictPending.has('G\nen') && svc.dictLater.has('G\nen'), 'сборка отложена, а не пропущена');
  const until = Date.now() + 5000;
  while (svc.dicts.get('G\nen') === g1 && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(svc.dicts.get('G\nen').map.get('いい天気だね。'), 'Y いい天気だね。');
  assert.ok(!svc.dictLater.has('G\nen'));
});

// ---- Нейросеть в переводе игры (services/translate.js: engines.llm → llm.translateLLM) ----
// Поддельная служба как у OpenAI на 127.0.0.1: «модель» меняет японское на «Ру<длина>» (ru), «En<длина>» (en), метки не трогает.
// Запросы — в seen (тело и разобранный текст запроса); status(n, user) — код ответа запроса n (402 — денег нет); balance() — что
// на счёте (/user/balance как у DeepSeek). deepseek — ключ как у DeepSeek (голый «sk-…»): адрес их, а запросы уходят сюда (fetch в
// llmTuning) — так видны цена и «размышление». Ключ из «Настроек»; t.after его убирает
// «Перевод» поддельной модели: японское подряд → «Ру<длина>»; длинное — словами по три знака, чтобы реплику было где разрезать по строкам
const llmFake = (text, tag = 'Ру') => text.replace(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー。、！？]+/gu, (m) => {
  const n = [...m].length;
  return n <= 6 ? `${tag}${n}` : Array.from({ length: Math.ceil(n / 3) }, (_, i) => `${tag}${n}-${i}`).join(' ');
});
async function llmRig(t, svc, { status = () => 200, balance = () => ({ is_available: true, total: '1.00' }), deepseek = false, usage = { prompt_tokens: 1000, completion_tokens: 100, prompt_cache_hit_tokens: 600 }, reply = () => undefined, delay = () => 0 } = {}) {
  const http = require('http');
  const secrets = require('../src/utils/secrets.js');
  const seen = [];
  const balances = [];
  let live = 0;
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (req.url.endsWith('/user/balance')) {
        const b = balance();
        balances.push(b.total);
        return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ is_available: b.is_available, balance_infos: [{ currency: 'USD', total_balance: b.total }] }));
      }
      const body = JSON.parse(raw || '{}');
      const user = JSON.parse(body.messages?.[1]?.content || '{}');
      seen.push({ url: req.url, body, user, live: ++live });
      const code = status(seen.length, user);
      if (code !== 200) { live--; return res.writeHead(code, { 'content-type': 'application/json' }).end('{"error":{"message":"Insufficient Balance"}}'); }
      const tag = user.target_language === 'English' ? 'En' : 'Ру';
      const out = Object.fromEntries(Object.entries(user.pieces || {}).map(([k, p]) => [k, reply(p, body) ?? llmFake(p.text, tag)]));
      const send = () => { live--; res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) }, finish_reason: 'stop' }], usage })); };
      const ms = delay(body, user);
      if (ms) setTimeout(send, ms); else send();
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  secrets.setSavedSecret('llm', deepseek ? 'sk-test0123456789abcdef' : `${base}/v1|m1|k1`);
  t.after(() => secrets.setSavedSecret('llm', ''));
  // fetch — свой и у своей службы: другие тесты подменяют globalThis.fetch
  const fetch = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init);
  svc.llmTuning = { backoff: [1, 1], timeout: 5000, fetch };
  svc.engines = { ...svc.engines, llm: require('../src/services/translate.js').engines.llm };
  return { base, seen, balances };
}
// Игра для нейросети: имя героя (слово игры), реплика из двух строк с мягким переносом — она идёт службе одним куском, и строка
function llmGameData(root) {
  const data = lineGame(root, { actors: ['クレア'] });
  const say = (...ls) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, 'クレア'] }, ...ls.map((l) => ({ code: 401, indent: 0, parameters: [l] }))];
  const ev = (k, list) => ({ id: k, name: `EV${k}`, note: '', pages: [{ list: [...list, { code: 0, indent: 0, parameters: [] }] }] });
  fs.writeFileSync(path.join(data, 'Map001.json'), JSON.stringify({ displayName: '', note: '', events: [null,
    ev(1, say('クレアはとても強くて', '一緒に行こうと言った。')), ev(2, say('さようなら。'))] }));
  return data;
}

test('нейросеть: очередь по языку — русский начинает нейросеть, английский и немецкий — DeepL, потом она; без ключа — как было', async (t) => {
  const { svc, db, root } = await queueEnv(t);
  llmGameData(root);
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'ru', 'done')");
  // Без ключа нейросети — очередь прежняя на любом языке
  for (const lang of ['ru', 'en', '']) assert.deepStrictEqual(svc.availableEngines(lang), ['deepl'], lang);
  assert.strictEqual(await svc.pickEngine('ru'), 'deepl');
  assert.deepStrictEqual([(await svc.status('G')).engines, (await svc.status('G')).engineNames], [['deepl'], {}]);
  assert.strictEqual((await svc.estimate('G', 'ru')).cost, undefined);
  const { balances } = await llmRig(t, svc);
  const secrets = require('../src/utils/secrets.js');
  secrets.setSavedSecret('microsoft', 'k|westeurope');
  t.after(() => secrets.setSavedSecret('microsoft', ''));
  assert.deepStrictEqual(svc.availableEngines('ru'), ['llm', 'deepl', 'microsoft']);
  for (const lang of ['en', 'de', '']) assert.deepStrictEqual(svc.availableEngines(lang), ['deepl', 'llm', 'microsoft'], lang);
  assert.deepStrictEqual([await svc.pickEngine('ru'), await svc.pickEngine('en'), await svc.pickEngine('de')], ['llm', 'deepl', 'deepl']);
  assert.ok(svc.better('llm', 'deepl', 'ru') && !svc.better('llm', 'deepl', 'en'));
  // Окно игры: службы — в порядке языка игры; имя знаем только у DeepSeek (своя служба — «Нейросеть» словами окна)
  const st = await svc.status('G');
  assert.deepStrictEqual([st.engines, st.engineNames, st.cost], [['llm', 'deepl', 'microsoft'], {}, {}]);
  // Цена в вопросе: русский — нейросеть, время и счёт; цены своей службы не знаем (usd null). Английский — DeepL, как было
  const ru = await svc.estimate('G', 'ru');
  assert.deepStrictEqual([ru.engine, ru.first, ru.cost.usd, ru.cost.balance], ['llm', 'llm', null, { total: 1, currency: 'USD' }]);
  assert.ok(ru.chars > 0 && ru.cost.sec > 0, JSON.stringify(ru));
  assert.ok(balances.length >= 1, 'счёт спросили');
  const en = await svc.estimate('G', 'en');
  assert.deepStrictEqual([en.engine, en.first, en.cost, en.after], ['deepl', 'deepl', undefined, 'llm']);
  // Лимит DeepL кончился — английский переводит нейросеть, а первая в очереди по-прежнему DeepL
  await svc.markExhausted('deepl');
  const en2 = await svc.estimate('G', 'en');
  assert.deepStrictEqual([en2.engine, en2.first, en2.after], ['llm', 'deepl', 'microsoft']);
  assert.strictEqual(await svc.pickEngine('en'), 'llm');
});

test('нейросеть: игра на русский — слова игры с «размышлением», строки и реплика целиком без него; подсказка и имена как у DeepL; потрачено — знаки, токены и $', async (t) => {
  const { svc, db, root } = await queueEnv(t);
  llmGameData(root);
  svc.engines = { ...svc.engines, deepl: async () => { throw new Error('DeepL не нужен: русский начинает нейросеть'); } };
  const { seen } = await llmRig(t, svc, { deepseek: true });
  await svc.setLang('G', 'ru');
  await svc.running;
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.error, st.failed], ['done', '', 0], JSON.stringify(st));
  // Сначала слова игры — с «размышлением» (DeepSeek), потом строки — без него; к другим службам поле не уходит (llm.js)
  const kinds = seen.map((s) => [Object.values(s.user.pieces).map((p) => p.text), s.body.thinking?.type, s.body.max_tokens]);
  assert.deepStrictEqual(kinds[0], [['クレア'], 'enabled', 32768], JSON.stringify(kinds));
  assert.ok(kinds.slice(1).length && kinds.slice(1).every(([, th, max]) => th === 'disabled' && max === 8192), JSON.stringify(kinds));
  // Подсказка — та же, что ушла бы DeepL (contextOf): слово — что за слова, реплика — говорящий; имя героя — из волны слов
  assert.match(seen[0].user.pieces[1].note, /^Names of /);
  const body = seen.slice(1).flatMap((s) => Object.values(s.user.pieces)).find((p) => p.text.includes('一緒に'));
  assert.ok(body, 'реплика — куском');
  assert.strictEqual(body.text, 'クレアはとても強くて一緒に行こうと言った。', 'реплика целиком, одним куском');
  assert.match(body.note, /Speaker: Ру3/);
  assert.deepStrictEqual(seen.find((s) => JSON.stringify(s.user.pieces).includes('一緒に')).user.glossary, { 'クレア': 'Ру3' });
  // Строки игры — из ответа, собраны тем же readAnswer, что у DeepL: реплика — снова две строки
  const dict = await svc.dictionary('G', 'ru', { fresh: true });
  const whole = dict.get('クレアはとても強くて\n一緒に行こうと言った。');
  assert.ok(whole && whole.split('\n').length === 2 && whole.split('\n').every(Boolean), whole);
  assert.strictEqual(whole.replace('\n', ' '), llmFake('クレアはとても強くて一緒に行こうと言った。'));
  assert.strictEqual(dict.get('さようなら。'), 'Ру6');
  const engines = await db.all("SELECT DISTINCT engine FROM translations WHERE lang = 'ru' AND origin = 'machine'");
  assert.deepStrictEqual(engines.map((r) => r.engine), ['llm']);
  // Потрачено: знаки оригинала (счётчик месяца, как у всех служб), токены всех запросов и $ по цене DeepSeek этого часа
  const n = seen.length;
  assert.deepStrictEqual([st.cost.llm.prompt, st.cost.llm.completion, st.cost.llm.cached], [1000 * n, 100 * n, 600 * n]);
  const c = llm.llmConfig('sk-test0123456789abcdef');
  const one = (at) => llm.costOf({ prompt: 1000, completion: 100, cached: 600 }, c, at) * n;
  const peak = one(Date.parse('2026-11-09T02:00:00Z'));
  assert.ok([peak, peak / 2].some((x) => Math.abs(x - st.cost.llm.usd) < 1e-9), `${st.cost.llm.usd} — ни пик, ни вне пика`);
  assert.ok(st.spent.llm > 0 && (await svc.usage('llm')) === st.spent.llm);
  assert.deepStrictEqual(st.engineNames, { llm: 'DeepSeek' });
  // $ этого прогона — и в счётчике месяца (строка «Нейросеть» в «Настройках»): те же запросы, та же цена
  assert.ok(Math.abs((await svc.costMonth('llm')) - st.cost.llm.usd) < 1e-9, `${await svc.costMonth('llm')} ≠ ${st.cost.llm.usd}`);
  // Цена DeepSeek в вопросе — в $: [вне пика, в пик] и время; перевести больше нечего — ноль
  assert.strictEqual((await svc.estimate('G', 'ru')).todo, 0);
  const e = llm.estimateOf({ chars: 6000, words: 90 }, c);
  assert.ok(e.usd[0] > 0 && Math.abs(e.usd[0] * 2 - e.usd[1]) < 1e-12 && e.sec > 0, JSON.stringify(e));
});

// Таблица коротких форм — как в db/database.js (queueEnv её не создаёт: у старой базы её нет, и без неё всё идёт как раньше)
const shortTable = (db) => db.exec(`CREATE TABLE short_forms (lang TEXT NOT NULL, full TEXT NOT NULL, short TEXT NOT NULL DEFAULT '', max INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (lang, full))`);

test('перевод: короткие формы названий — шире оригинала больше чем в 1,3 раза, одним запросом нейросети и один раз; в словарь экрана этой игры; цена — в вопросе; DeepL — нет', async (t) => {
  const { shortMax, shortOk } = require('../src/utils/shortforms.js');
  // Сколько знаков можно: столько букв перевода, сколько их влезает в ширину оригинала (японская буква — клетка), +15 %
  assert.strictEqual(shortMax('秘密の道具', 'Мистические инструменты'), 10);
  assert.strictEqual(shortMax('使用裝備', 'Использовать снаряжение'), 8);
  assert.strictEqual(shortMax('Secret Tools', 'Мистические инструменты'), 12, 'латиница — по ширинам букв');
  // Не шире в 1,3 раза, перевод короче 8 букв, несколько строк, коды, фраза, длинная строка — не название для короткой формы
  for (const [src, full] of [['ポーション', 'Зелье'], ['薬草', 'Трава'], ['秘密の\n道具', 'Мистические\nинструменты'], ['\\C[2]秘密の道具', '\\C[2]Мистические инструменты'],
    ['秘密の道具を手に入れた！', 'Получены мистические инструменты!'], ['あ'.repeat(41), 'Абв'.repeat(30)]]) assert.strictEqual(shortMax(src, full), 0, src);
  // Ответ: кавычки долой; не короче, длиннее max + 2, многоточие, без числа, японское или латиница вместо кириллицы — негоден
  // (слова — из полного: тест «окно игры: короткая форма — …»)
  const full = 'Мистические инструменты';
  assert.deepStrictEqual([shortOk(full, ' «Мист. инстр.» ', 10), shortOk(full, 'Мистические', 10), shortOk(full, full, 10), shortOk(full, 'Мистические инстр.', 10),
    shortOk(full, 'Мист. инстр...', 12), shortOk(full, '神秘', 10), shortOk(full, 'Mystic', 10), shortOk(full, undefined, 10)],
  ['Мист. инстр.', 'Мистические', '', '', '', '', '', '']);
  assert.deepStrictEqual([shortOk('Зелье лечения 2', 'Зелье 2', 8), shortOk('Зелье лечения 2', 'Зелье', 8)], ['Зелье 2', '']);

  const { svc, db, root } = await queueEnv(t);
  await shortTable(db);
  const data = lineGame(root, { actors: ['アイニク（戦闘不能）'] });
  fs.writeFileSync(path.join(data, 'Items.json'), JSON.stringify([null, ...['秘密の道具', '強化素材', 'ポーション'].map((name, i) => ({ id: i + 1, name, description: '', note: '' }))]));
  const ru = { 'アイニク（戦闘不能）': 'Айник (не может сражаться)', '秘密の道具': 'Мистические инструменты', '強化素材': 'Материалы для улучшения', 'ポーション': 'Зелье' };
  for (const [src, text] of Object.entries(ru)) await db.run("INSERT INTO translations (src, lang, text, engine) VALUES (?, 'ru', ?, 'llm')", [src, text]);
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'ru', 'done')");
  // Короткая форма другой игры — в её словарь экрана, не в этот
  await db.run("INSERT INTO short_forms (lang, full, short, max) VALUES ('ru', 'Чужое длинное название', 'Чужое', 8)");
  // Без нейросети — не спрашиваем
  assert.strictEqual(await svc.shortPass('G', 'ru'), null);
  const secrets = require('../src/utils/secrets.js');
  secrets.setSavedSecret('llm', 'sk-test0123456789abcdef');
  t.after(() => secrets.setSavedSecret('llm', ''));
  svc.llmTuning = { fetch: async () => { throw new TypeError('fetch failed'); } };   // счёт DeepSeek не узнать — сети нет
  const calls = [];
  const answers = { 'Айник (не может сражаться)': 'Айник (не сраж.)', 'Мистические инструменты': '«Мист. инстр.»', 'Материалы для улучшения': 'Материалы для улучшения оружия' };
  svc.engines = { ...svc.engines, llm: async (texts, lang, value, opts) => {
    calls.push({ texts: texts.slice(), lang, opts });
    return Object.assign(texts.map((x) => answers[x]), { usage: { prompt: 120, completion: 30, cached: 0 }, cost: 0.0001 });
  } };
  // Цена в вопросе: переводить нечего, а короткие формы ещё впереди — они и стоят
  const before = await svc.estimate('G', 'ru');
  assert.ok(before.todo === 0 && before.engine === 'llm' && before.cost.usd[1] > 0, JSON.stringify(before));
  const out = await svc.shortPass('G', 'ru');
  assert.strictEqual(calls.length, 1, 'один запрос');
  assert.strictEqual(calls[0].opts.shorten, true);
  assert.deepStrictEqual(new Map(calls[0].opts.items.map((x) => [x.text, x.max])), new Map([['Айник (не может сражаться)', 21], ['Мистические инструменты', 10], ['Материалы для улучшения', 8]]));
  assert.deepStrictEqual(calls[0].texts.slice().sort(), Object.keys(answers).sort(), '«Зелье» уже короче оригинала');
  // В таблице — годный ответ; негодный — пустой строкой: второй раз за него не платим
  assert.deepStrictEqual(await db.all("SELECT full, short, max FROM short_forms WHERE lang = 'ru' AND full != 'Чужое длинное название' ORDER BY max"), [
    { full: 'Материалы для улучшения', short: '', max: 8 }, { full: 'Мистические инструменты', short: 'Мист. инстр.', max: 10 }, { full: 'Айник (не может сражаться)', short: 'Айник (не сраж.)', max: 21 }]);
  // Деньги — как у перевода (send): знаки в счётчике месяца, $ — в счётчике $
  assert.strictEqual(out.charged, Object.keys(answers).join('').length);
  assert.strictEqual(await svc.usage('llm'), out.charged);
  assert.ok(Math.abs((await svc.costMonth('llm')) - 0.0001) < 1e-12);
  assert.strictEqual(await svc.shortPass('G', 'ru'), null, 'спрошено — второй раз не спрашиваем');
  assert.strictEqual(calls.length, 1);
  assert.deepStrictEqual((await svc.estimate('G', 'ru')).cost.usd, [0, 0], 'спрашивать больше нечего — ноль');
  // Словарь экрана: короткие формы этой игры
  svc.version++;
  assert.deepStrictEqual((await svc.displayDict('G')).short, { 'Айник (не может сражаться)': 'Айник (не сраж.)', 'Мистические инструменты': 'Мист. инстр.' });
  // Английский: первой переводит DeepL — у неё короткую форму не попросить; лимит нейросети кончился — тоже нет
  await db.run("UPDATE game_translation SET lang = 'en' WHERE id = 'G'");
  assert.strictEqual(await svc.shortPass('G', 'en'), null);
  await db.run("DELETE FROM short_forms");
  await svc.markExhausted('llm');
  assert.strictEqual(await svc.shortPass('G', 'ru'), null);
  assert.strictEqual(calls.length, 1);
});

test('окно игры: короткая форма — слова из полного названия: обрубок от трёх букв с точкой, от четырёх без неё, по порядку, первое слово на месте; другие буквы, синоним, без главного слова — нет; кривая из базы на экран не выходит и спрашивается ещё раз, один раз', async (t) => {
  const { shortOk, shortWhy } = require('../src/utils/shortforms.js');
  const ok = (full, short) => shortOk(full, short, [...short].length);
  // Живая проверка (DeepSeek): «Метан.» — другие буквы («метан»), «Демон» — главное слово выпало
  assert.deepStrictEqual([ok('Метательные навыки', 'Метан.'), ok('Метательные навыки', 'Метат. навыки'), ok('Повелитель демонов', 'Демон'),
    ok('Повелитель демонов', 'Повелитель'), ok('Артефакты и реликвии', 'Артефакты')], ['', 'Метат. навыки', '', 'Повелитель', 'Артефакты']);
  assert.match(shortWhy('Метательные навыки', 'Метан.'), /первое слово «Метательные»/);
  // Регистр и «ё» не мешают, пробел после точки и сама точка — по желанию, знаки и числа полного — можно
  assert.deepStrictEqual([ok('Лёгкая броня', 'лег. броня'), ok('Мистические инструменты', 'Мист.инструм'), ok('Маг. сила', 'Маг.сила'), ok('Местоположение:', 'Место:'),
    ok('(Нет доступных действий)', '(Нет действий)'), ok('Зелье лечения 2', 'Зелье 2')], ['лег. броня', 'Мист.инструм', 'Маг.сила', 'Место:', '(Нет действий)', 'Зелье 2']);
  // «Ё» в начале слова и апостроф внутри слова (’ и ' — одно): слово то же; другие буквы до апострофа — уже другое имя
  assert.deepStrictEqual([ok('Ёмкость сумки', 'Ёмк. сумки'), ok('Ёмкость сумки', 'емк. сумки'), ok("Rina's Ancient Sword", "Rina's Sword"),
    ok('Rina’s Ancient Sword', "Rina's Sword"), ok("Rina's Ancient Sword", "Rin's Sword")], ['Ёмк. сумки', 'емк. сумки', "Rina's Sword", "Rina's Sword", '']);
  // Не годится: синоним, другая форма слова, обрубок короче трёх букв, слова не по порядку, слово целиком с чужой точкой, знак не из
  // полного, подмена после метки клавиши, полное или длиннее
  for (const [full, short] of [['Таинственные артефакты', 'Реликвии'], ['Важные предметы', 'Важное'], ['Остановка времени', 'Останов. вр.'],
    ['Сопротивление стихиям огня', 'Сопр. огня стих.'], ['Магическая защита', 'Магическая. защ.'], ['Большой щит', 'Щит+'], ['X: Выйти', 'X: Нет'],
    ['Маг. защита', 'Маг. защита'], ['Маг. защита', 'Магическая защита']]) assert.strictEqual(ok(full, short), '', `${full} → ${short}`);
  // Английский и немецкий — то же
  assert.deepStrictEqual([ok('Throwing Tricks', 'Thr. Tricks'), ok('Throwing Tricks', 'throwing'), ok('Throwing Tricks', 'Tricks'), ok('Throwing Tricks', 'Throws'),
    ok('Small restoration potion', 'Sm. potion'), ok('Small restoration potion', 'Small potion')], ['Thr. Tricks', 'throwing', '', '', '', 'Small potion']);
  assert.deepStrictEqual([ok('Geheimnisvolle Artefakte', 'Geheimn. Artefakte'), ok('Größerer Heiltrank', 'größ. Heiltr.'), ok('Geheimnisvolle Artefakte', 'Relikte'),
    ok('Herrscher der Dämonen', 'Dämon')], ['Geheimn. Artefakte', 'größ. Heiltr.', '', '']);
  // Примеры из подсказки нейросети — по этому же правилу: модель повторяет то, что видит в примерах
  const { shortPrompt } = require('../src/services/llm.js');
  for (const to of ['ru', 'en', 'de']) {
    const [, input, output] = shortPrompt(to).match(/Example: (\{.*\}) → (\{.*\})$/m);
    const answers = JSON.parse(output);
    for (const [k, v] of Object.entries(JSON.parse(input).labels)) assert.strictEqual(shortOk(v.text, answers[k], v.max), answers[k], `${to}: ${v.text}`);
  }

  // Записанные до правила — через ту же проверку при отдаче: «Метан.» и «Демон» в базе есть, на экран не выходят
  const { svc, db, root } = await queueEnv(t);
  await shortTable(db);
  const data = lineGame(root);
  fs.writeFileSync(path.join(data, 'Items.json'), JSON.stringify([null, ...['投擲の心得', '魔王', '秘密の道具', '強化素材'].map((name, i) => ({ id: i + 1, name, description: '', note: '' }))]));
  const ru = { '投擲の心得': 'Метательные навыки', '魔王': 'Повелитель демонов', '秘密の道具': 'Мистические инструменты', '強化素材': 'Материалы для улучшения' };
  for (const [src, text] of Object.entries(ru)) await db.run("INSERT INTO translations (src, lang, text, engine) VALUES (?, 'ru', ?, 'llm')", [src, text]);
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'ru', 'done')");
  // max 0 (запись без него) — предел этой игры (shortMax: 10 и 8), не «без предела»: «Материалы для улучш.» из 20 знаков в 8 не влезут
  for (const [full, short, max] of [['Метательные навыки', 'Метан.', 8], ['Повелитель демонов', 'Демон', 4], ['Мистические инструменты', 'Мист. инстр.', 0],
    ['Материалы для улучшения', 'Материалы для улучш.', 0]]) {
    await db.run("INSERT INTO short_forms (lang, full, short, max) VALUES ('ru', ?, ?, ?)", [full, short, max]);
  }
  assert.deepStrictEqual((await svc.displayDict('G')).short, { 'Мистические инструменты': 'Мист. инстр.' });

  // Кривые из базы нейросеть получает ещё раз: годный ответ ложится поверх, снова кривой — пустой строкой, и больше не спрашиваем.
  // Годная запись не спрашивается
  const secrets = require('../src/utils/secrets.js');
  secrets.setSavedSecret('llm', 'sk-test0123456789abcdef');
  t.after(() => secrets.setSavedSecret('llm', ''));
  svc.llmTuning = { fetch: async () => { throw new TypeError('fetch failed'); } };   // счёт DeepSeek не узнать — сети нет
  const calls = [];
  const answers = { 'Метательные навыки': 'Метат. нав.', 'Повелитель демонов': 'Демон', 'Материалы для улучшения': 'Матер.' };
  svc.engines = { ...svc.engines, llm: async (texts) => {
    calls.push(texts.slice());
    return Object.assign(texts.map((x) => answers[x]), { usage: { prompt: 120, completion: 30, cached: 0 }, cost: 0.0001 });
  } };
  assert.ok((await svc.estimate('G', 'ru')).cost.usd[1] > 0, 'кривые — в цене вопроса');
  await svc.shortPass('G', 'ru');
  assert.deepStrictEqual(calls.map((c) => c.slice().sort()), [Object.keys(answers).sort()]);
  assert.deepStrictEqual(await db.all("SELECT full, short, max FROM short_forms WHERE lang = 'ru' ORDER BY full"), [
    { full: 'Материалы для улучшения', short: 'Матер.', max: 8 }, { full: 'Метательные навыки', short: 'Метат. нав.', max: 10 },
    { full: 'Мистические инструменты', short: 'Мист. инстр.', max: 0 }, { full: 'Повелитель демонов', short: '', max: 4 }]);
  assert.strictEqual(await svc.shortPass('G', 'ru'), null, 'спрошено ещё раз — хватит');
  assert.strictEqual(calls.length, 1);
  assert.deepStrictEqual((await svc.estimate('G', 'ru')).cost.usd, [0, 0]);
  svc.version++;
  assert.deepStrictEqual((await svc.displayDict('G')).short, { 'Метательные навыки': 'Метат. нав.', 'Мистические инструменты': 'Мист. инстр.', 'Материалы для улучшения': 'Матер.' });
});

test('перевод: короткие формы в прогоне — вся игра: после строк; по ходу игры: когда прогон сделал своё и ждёт карт; раз за прогон, $ — в «потрачено»', async (t) => {
  const { svc, db, root } = await queueEnv(t);
  await shortTable(db);
  const data = lineGame(root, { lines: ['こんにちは。'] });
  fs.writeFileSync(path.join(data, 'Items.json'), JSON.stringify([null, { id: 1, name: '秘密の道具', description: '', note: '' }]));
  const secrets = require('../src/utils/secrets.js');
  secrets.setSavedSecret('llm', 'http://127.0.0.1:9/v1|m1|k1');
  t.after(() => secrets.setSavedSecret('llm', ''));
  const calls = [];
  const tl = { '秘密の道具': 'Мистические инструменты', 'こんにちは。': 'Привет.' };
  svc.engines = { ...svc.engines, deepl: async () => { throw new Error('DeepL не нужен: русский начинает нейросеть'); }, llm: async (texts, lang, value, opts) => {
    calls.push(opts?.shorten ? 'short' : 'tl');
    if (opts?.shorten) return Object.assign(texts.map(() => 'Мист. инстр.'), { usage: { prompt: 10, completion: 5, cached: 0 }, cost: 0.002 });
    return Object.assign(texts.map((x) => tl[x] ?? 'Ру'), { usage: { prompt: 100, completion: 10, cached: 0 }, cost: 0.001 });
  } };
  await svc.setLang('G', 'ru');
  await svc.running;
  const st = await svc.status('G');
  assert.strictEqual(st.state, 'done', JSON.stringify(st));
  assert.ok(calls.length >= 2 && calls[calls.length - 1] === 'short' && calls.filter((c) => c === 'short').length === 1, calls.join());
  assert.ok(Math.abs(st.cost.llm.usd - (0.001 * (calls.length - 1) + 0.002)) < 1e-12, JSON.stringify(st.cost));
  assert.strictEqual((await db.get("SELECT short FROM short_forms WHERE full = 'Мистические инструменты'")).short, 'Мист. инстр.');
  // По ходу игры: переводить нечего — прогон ждёт карт, короткие формы — в это время, один раз
  await db.run('DELETE FROM short_forms');
  svc.playOpts.idleMs = 50;
  calls.length = 0;
  await svc.setLang('G', 'ru', 'play');
  await svc.running;
  assert.deepStrictEqual(calls, ['short']);
});

test('нейросеть: на счёте нет денег (402) — дальше DeepL, отметка держится до пополнения счёта; пополнили — снова нейросеть', async (t) => {
  const { svc, db, root } = await queueEnv(t);
  llmGameData(root);
  const deepl = [];
  svc.engines = { ...svc.engines, deepl: async (texts) => { deepl.push(...texts); return texts.map((x) => `[DL] ${x.replace(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー。、！？]+/gu, 'ру')}`); } };
  let money = '0.00';
  let broke = true;
  const { seen } = await llmRig(t, svc, { status: () => (broke ? 402 : 200), balance: () => ({ is_available: money !== '0.00', total: money }) });
  await svc.setLang('G', 'ru');
  await svc.running;
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.error], ['done', ''], JSON.stringify(st));
  assert.strictEqual(seen.length, 1, 'после 402 нейросеть больше не спрашиваем');
  assert.ok(deepl.length > 0, 'перевела DeepL');
  assert.ok((await svc.dictionary('G', 'ru', { fresh: true })).get('さようなら。').startsWith('[DL]'));
  // Отметка — не до конца месяца, а до пополнения: счёт тот же — DeepL; больше, чем при отказе, — снова нейросеть
  const seenAt = JSON.parse((await db.get("SELECT value FROM settings WHERE key = 'tl_exhausted_seen_llm'")).value);
  assert.strictEqual(seenAt.total, 0);
  svc.llmLast = null;
  assert.strictEqual(await svc.pickEngine('ru'), 'deepl');
  money = '2.00';
  broke = false;
  svc.llmLast = null;
  assert.strictEqual(await svc.pickEngine('ru'), 'llm');
  assert.strictEqual(await db.get("SELECT value FROM settings WHERE key = 'tl_exhausted_llm'"), undefined);
  // Счёта не узнать (служба без /user/balance) — как у остальных служб: отметка до нового месяца
  await svc.markExhausted('llm');
  svc.llmLast = { ok: false, at: Date.now() };
  assert.strictEqual(await svc.pickEngine('ru'), 'deepl');
  await db.run("UPDATE settings SET value = '2000-01' WHERE key = 'tl_exhausted_llm'");
  assert.strictEqual(await svc.pickEngine('ru'), 'llm');
  // Нейросеть одна, и денег нет — встал с «лимитом», окно скажет «на счёте кончились деньги»
  require('../src/utils/secrets.js').setSavedSecret('deepl', '');
  await svc.markExhausted('llm');
  svc.llmLast = { ok: true, available: false, total: 0, currency: 'USD', at: Date.now() };
  assert.strictEqual(await svc.pickEngine('ru'), null);
  // Новый ключ — остаток на счёте, запомненный у прежнего, забыт: цена в вопросе и llmBack спросят службу заново
  await svc.clearExhausted('llm');
  assert.strictEqual(svc.llmLast, null);
});

test('нейросеть: $ за месяц — каждый ответ в счётчик месяца, оплаченное до ошибки — тоже, один раз; цены не знаем — не пишем; новый месяц — с нуля', async (t) => {
  const { svc, db } = await queueEnv(t);
  // Служба-заглушка: ответ с cost (как engines.llm) или ошибка с e.cost — токены запросов до неё оплачены
  const next = [];
  const calls = [];
  svc.engines = { ...svc.engines, llm: async (texts) => {
    calls.push(texts);
    const x = next.shift();
    if (x.e) throw x.e;
    return Object.assign(texts.map(() => 'Ру'), { usage: { prompt: 10, completion: 5, cached: 0 }, cost: x.cost });
  } };
  next.push({ cost: 0.01 }, { e: Object.assign(new Error('DeepSeek ответил 429'), { status: 429, cost: 0.002 }) }, { cost: null }, { e: new Error('сбой связи') });
  await svc.send('llm', ['あ'], ['あ'], 'ru');
  await assert.rejects(svc.send('llm', ['いい'], ['いい'], 'ru'), /429/, 'ошибка — та же, счётчик её не прячет');
  await svc.send('llm', ['う'], ['う'], 'ru');
  await assert.rejects(svc.send('llm', ['え'], ['え'], 'ru'), /сбой связи/);
  assert.strictEqual(calls.length, 4);
  assert.ok(Math.abs((await svc.costMonth('llm')) - 0.012) < 1e-12, String(await svc.costMonth('llm')));
  assert.strictEqual(await svc.usage('llm'), 2, 'знаки — только за ответы, как было');
  // Служба без цены (DeepL, своя модель) — строки $ нет вовсе: «не считали», а не «$0»
  svc.engines.deepl = async (texts) => texts;
  await svc.send('deepl', ['お'], ['お'], 'ru');
  assert.strictEqual(await svc.costMonth('deepl'), null);
  assert.strictEqual(await db.get("SELECT 1 AS x FROM settings WHERE key LIKE 'tl_usd_deepl_%'"), undefined);
  // Месяц — по UTC, как знаки: в следующем — свой ключ, прошлый не трогается
  const d = new Date();
  const later = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 30);
  assert.strictEqual(await svc.costMonth('llm', later), null);
  await svc.addCost('llm', 0.5, later);
  assert.strictEqual(await svc.costMonth('llm', later), 0.5);
  assert.ok(Math.abs((await svc.costMonth('llm')) - 0.012) < 1e-12);
});

test('нейросеть: LLM_API из .env не разбирается (адрес без модели, два слова) — службы нет, русский переводит DeepL, а не встаёт на 400', async (t) => {
  const { svc, root } = await queueEnv(t);
  llmGameData(root);
  const deepl = [];
  svc.engines = { ...svc.engines, llm: require('../src/services/translate.js').engines.llm, deepl: async (texts) => { deepl.push(...texts); return texts.map((x) => `[DL] ${x.replace(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー。、！？]+/gu, 'ру')}`); } };
  const was = process.env.LLM_API;
  t.after(() => { if (was === undefined) delete process.env.LLM_API; else process.env.LLM_API = was; });
  for (const bad of ['http://127.0.0.1:9/v1', 'foo bar']) {
    process.env.LLM_API = bad;
    assert.deepStrictEqual([svc.availableEngines('ru'), svc.availableEngines('en')], [['deepl'], ['deepl']], bad);
  }
  await svc.setLang('G', 'ru');
  await svc.running;
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.error, st.engines], ['done', '', ['deepl']], JSON.stringify(st));
  assert.ok(deepl.includes('さようなら。'), deepl.join(' | '));
});

// Волна слов у нейросети в два шага (translate.js, nameWave): имена героев и говорящих, подписи с ролью и катакана внутри них (タレナ
// в タレナ領兵) — сначала, одной пачкой с «размышлением»; остальные слова — потом, без него, по 4 запроса сразу
function llmNamesGame(root) {
  const data = lineGame(root, { actors: ['セイベル・フォン・オルダン'] });
  const w = (name, v) => fs.writeFileSync(path.join(data, `${name}.json`), JSON.stringify(v));
  const items = ['タレナの薬', ...[...'赤青黄緑白黒金銀銅鉄'].flatMap((a) => [...'剣盾弓杖斧槍鎧兜靴環'].map((b) => `${a}${b}`))];
  w('Items', [null, ...items.map((name, k) => ({ id: k + 1, name, description: '', note: '' }))]);
  const say = (who, line) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, who] }, { code: 401, indent: 0, parameters: [line] }];
  const ev = (k, list) => ({ id: k, name: `EV${k}`, note: '', pages: [{ list: [...list, { code: 0, indent: 0, parameters: [] }] }] });
  const who = ['セイベル', 'セイベルパパ', 'タレナ領兵', '村長', 'セイベル'];
  fs.writeFileSync(path.join(data, 'Map001.json'), JSON.stringify({ displayName: 'セイベルの部屋', note: '', events: [null,
    ...who.map((s, k) => ev(k + 1, say(s, k === 4 ? 'セイベル・フォン・オルダンはタレナへ行く。' : `タレナへ行こう、${'一二三四'[k]}度目だ。`)))] }));
  return items;
}
// «Модель»: имена — как решила бы она; два ответа пишут имя иначе, чем решено (Сейбел, Талена), — их правит sameName
const LLM_NAMES = { 'セイベル': 'Сейбл', 'セイベル・フォン・オルダン': 'Сейбел фон Ордан', 'セイベルパパ': 'Папа Сейбл', 'タレナ領兵': 'Солдат Тарены',
  '村長': 'Староста', 'タレナ': 'Тарена', 'セイベルの部屋': 'Комната Сейбел', 'タレナの薬': 'Зелье Талена' };
const LLM_WAVE = ['セイベル・フォン・オルダン', 'セイベル', 'セイベルパパ', 'タレナ領兵', '村長', 'タレナ'];
const isWordAsk = (s) => Object.values(s.user.pieces).every((p) => /^(?:Names|Name prefixes|Game terms) /.test(p.note || ''));

test('нейросеть: волна слов — сначала имена одной пачкой с «размышлением», потом остальные слова без него, по 4 сразу, с решёнными именами в подсказке', async (t) => {
  const { svc, root } = await queueEnv(t);
  const items = llmNamesGame(root);
  svc.engines = { ...svc.engines, deepl: async () => { throw new Error('DeepL не нужен: русский начинает нейросеть'); } };
  // Ответ на слова без размышления — не сразу: так видно, сколько запросов уходит одновременно
  const { seen } = await llmRig(t, svc, { deepseek: true, reply: (p) => LLM_NAMES[p.text], delay: (body, user) => (body.thinking?.type === 'disabled' && Object.values(user.pieces).every((p) => /^(?:Names|Game terms) /.test(p.note || '')) ? 80 : 0) });
  await svc.setLang('G', 'ru');
  await svc.running;
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.error, st.failed], ['done', '', 0], JSON.stringify(st));
  const texts = (s) => Object.values(s.user.pieces).map((p) => p.text);
  // 1. Первый запрос — все имена волны, один, с размышлением и потолком ответа побольше; больше размышления нет ни у кого
  assert.deepStrictEqual([texts(seen[0]).slice().sort(), seen[0].body.thinking, seen[0].body.max_tokens], [LLM_WAVE.slice().sort(), { type: 'enabled' }, 32768], JSON.stringify(texts(seen[0])));
  assert.ok(seen.slice(1).every((s) => s.body.thinking?.type === 'disabled' && s.body.max_tokens === 8192), JSON.stringify(seen.map((s) => s.body.thinking)));
  // 2. Остальные слова — после имён, все до строк: 101 слово — 4 пачки по 30, и все четыре в пути сразу
  const rest = seen.slice(1).filter(isWordAsk);
  const asked = rest.flatMap(texts);
  assert.deepStrictEqual(asked.slice().sort(), [...items, 'セイベルの部屋'].sort(), 'каждое из остальных слов — один раз');
  assert.deepStrictEqual(rest.map((s) => texts(s).length), [30, 30, 30, 12]);
  assert.ok(seen.indexOf(rest[3]) === 4 && seen.slice(5).every((s) => !isWordAsk(s)), 'строки — после слов');
  assert.strictEqual(Math.max(...rest.map((s) => s.live)), 4, JSON.stringify(rest.map((s) => s.live)));
  // 3. В подсказке остальных — решённые имена: имя человека и катакана семьи (タレナ), только те, что есть в словах запроса
  const room = rest.find((s) => texts(s).includes('セイベルの部屋'));
  const drug = rest.find((s) => texts(s).includes('タレナの薬'));
  assert.strictEqual(room.user.glossary?.['セイベル'], 'Сейбл', JSON.stringify(room.user.glossary));
  assert.strictEqual(drug.user.glossary?.['タレナ'], 'Тарена', JSON.stringify(drug.user.glossary));
  assert.ok(rest.filter((s) => s !== room && s !== drug).every((s) => !s.user.glossary), 'запрос без имён внутри — без подсказки имён');
  assert.strictEqual(seen[0].user.glossary, undefined, 'у имён решённых имён ещё нет');
});

test('нейросеть: слово пишет решённое имя иначе — правится по решённому (sameName): в словаре, в словах игры и в именах для строк', async (t) => {
  const { svc, db, root } = await queueEnv(t);
  llmNamesGame(root);
  svc.engines = { ...svc.engines, deepl: async () => { throw new Error('DeepL не нужен'); } };
  const { seen } = await llmRig(t, svc, { deepseek: true, reply: (p) => LLM_NAMES[p.text] });
  await svc.setLang('G', 'ru');
  await svc.running;
  assert.strictEqual((await svc.status('G')).state, 'done');
  // В пачке имён полное имя вышло «Сейбел фон Ордан», а само имя — «Сейбл»; место и предмет второго шага — «Сейбел» и «Талена»
  const pinned = Object.fromEntries((await db.all("SELECT src, text FROM terms WHERE lang = 'ru' AND game = 'G'")).map((r) => [r.src, r.text]));
  assert.deepStrictEqual([pinned['セイベル・フォン・オルダン'], pinned['セイベルの部屋'], pinned['タレナの薬'], pinned['セイベル'], pinned['タレナ']],
    ['Сейбл фон Ордан', 'Комната Сейбл', 'Зелье Тарена', 'Сейбл', 'Тарена'], JSON.stringify(pinned));
  const dict = await svc.dictionary('G', 'ru', { fresh: true });
  assert.deepStrictEqual([dict.get('セイベル・フォン・オルダン'), dict.get('セイベルの部屋'), dict.get('タレナの薬')], ['Сейбл фон Ордан', 'Комната Сейбл', 'Зелье Тарена']);
  // Строкам — уже поправленное полное имя
  const line = seen.find((s) => Object.values(s.user.pieces).some((p) => p.text.startsWith('セイベル・フォン・オルダンは')));
  assert.strictEqual(line?.user.glossary?.['セイベル・フォン・オルダン'], 'Сейбл фон Ордан', JSON.stringify(line?.user));
});

const isThink = (s) => s.body.thinking?.type === 'enabled';
const piecesOf = (s) => Object.values(s.user.pieces).map((p) => p.text);

test('нейросеть: волна имён у другой службы (не DeepSeek) — та же одна пачка, но без max_tokens и без поля thinking', async (t) => {
  const { svc, root } = await queueEnv(t);
  llmNamesGame(root);
  svc.engines = { ...svc.engines, deepl: async () => { throw new Error('DeepL не нужен'); } };
  // Другая служба на max_tokens выше своего потолка отвечает 400: потолок волны (32 768) — только DeepSeek
  const { seen } = await llmRig(t, svc, { reply: (p) => LLM_NAMES[p.text] });
  await svc.setLang('G', 'ru');
  await svc.running;
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.error, st.failed], ['done', '', 0], JSON.stringify(st));
  assert.deepStrictEqual(piecesOf(seen[0]).slice().sort(), LLM_WAVE.slice().sort());
  assert.deepStrictEqual([...new Set(seen.map((s) => `${s.body.max_tokens}|${JSON.stringify(s.body.thinking)}`))], ['undefined|undefined']);
});

test('нейросеть: пачка имён не уложилась в таймаут — целиком не повторяется, дальше половины, по одной', async (t) => {
  const { svc, root } = await queueEnv(t);
  llmNamesGame(root);
  svc.engines = { ...svc.engines, deepl: async () => { throw new Error('DeepL не нужен'); } };
  // Над пачкой больше трёх имён служба думает дольше таймаута; над половиной — 100 мс: так видно, ушли половины по одной или сразу
  const { seen } = await llmRig(t, svc, { deepseek: true, reply: (p) => LLM_NAMES[p.text], delay: (body, user) => (body.thinking?.type !== 'enabled' ? 0 : Object.keys(user.pieces).length > 3 ? 1500 : 100) });
  svc.llmTuning.timeout = 300;
  await svc.setLang('G', 'ru');
  await svc.running;
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.error, st.failed], ['done', '', 0], JSON.stringify(st));
  const think = seen.filter(isThink);
  // Оборванный ответ оплачен: целиком пачка ушла один раз (и в llm.js без повтора), дальше — две половины
  assert.deepStrictEqual(think.map((s) => piecesOf(s).length), [6, 3, 3], JSON.stringify(think.map(piecesOf)));
  assert.deepStrictEqual(think.slice(1).flatMap(piecesOf).sort(), LLM_WAVE.slice().sort());
  // Пачка целиком ещё «в пути» у службы (ответ через 1,5 с); вторая половина пришла, когда первой уже ответили
  assert.strictEqual(think[2].live, think[1].live, JSON.stringify(think.map((s) => s.live)));
});

test('нейросеть: имён больше одной пачки — пачки имён по одной, и в подсказке второй — имена, решённые первой', async (t) => {
  const { svc, root } = await queueEnv(t);
  // タレナ и 200 имён по 6 знаков — больше 1 200 знаков (llm.WORDS): вторая пачка — последнее имя и подпись タレナ領兵
  const kana = [...'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルロワ'];
  const many = Array.from({ length: 200 }, (_, k) => `${kana[k % kana.length]}${kana[Math.floor(k / kana.length)]}ミドール`);
  const data = lineGame(root, { actors: ['タレナ', ...many] });
  const ev = { id: 1, name: 'EV1', note: '', pages: [{ list: [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, 'タレナ領兵'] },
    { code: 401, indent: 0, parameters: ['タレナへ行こう。'] }, { code: 0, indent: 0, parameters: [] }] }] };
  fs.writeFileSync(path.join(data, 'Map001.json'), JSON.stringify({ displayName: '', note: '', events: [null, ev] }));
  svc.engines = { ...svc.engines, deepl: async () => { throw new Error('DeepL не нужен'); } };
  const { seen } = await llmRig(t, svc, { deepseek: true, reply: (p) => LLM_NAMES[p.text], delay: (body) => (body.thinking?.type === 'enabled' ? 50 : 0) });
  await svc.setLang('G', 'ru');
  await svc.running;
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.error, st.failed], ['done', '', 0], JSON.stringify(st));
  const think = seen.filter(isThink);
  assert.deepStrictEqual(think.map((s) => piecesOf(s).length), [200, 2]);
  assert.ok(piecesOf(think[0]).includes('タレナ') && piecesOf(think[1]).includes('タレナ領兵'), JSON.stringify(piecesOf(think[1])));
  assert.deepStrictEqual(think.map((s) => s.live), [1, 1], 'вторая — после ответа на первую');
  assert.strictEqual(think[0].user.glossary, undefined);
  assert.strictEqual(think[1].user.glossary?.['タレナ'], 'Тарена', JSON.stringify(think[1].user.glossary));
});

test('нейросеть: имя, поправленное человеком, — основа волны: пачка имён видит его, свежие ответы пишут его так же, правка не меняется', async (t) => {
  const { svc, db, root } = await queueEnv(t);
  llmNamesGame(root);
  await db.run("INSERT INTO terms (game, lang, src, text, kind, origin, at) VALUES ('G', 'ru', 'セイベル', 'Сейбел', 'speaker', 'user', 1)");
  svc.engines = { ...svc.engines, deepl: async () => { throw new Error('DeepL не нужен'); } };
  // «Модель» пишет «Сейбл» (LLM_NAMES): «Папа Сейбл» правится по слову человека
  const { seen } = await llmRig(t, svc, { deepseek: true, reply: (p) => LLM_NAMES[p.text] });
  await svc.setLang('G', 'ru');
  await svc.running;
  assert.strictEqual((await svc.status('G')).state, 'done');
  const think = seen.filter(isThink);
  assert.strictEqual(think.length, 1);
  assert.ok(!piecesOf(think[0]).includes('セイベル'), 'решённое человеком службе не идёт');
  assert.strictEqual(think[0].user.glossary?.['セイベル'], 'Сейбел', JSON.stringify(think[0].user.glossary));
  const rows = Object.fromEntries((await db.all("SELECT src, text, origin FROM terms WHERE lang = 'ru' AND game = 'G'")).map((r) => [r.src, `${r.text}|${r.origin}`]));
  assert.deepStrictEqual([rows['セイベル'], rows['セイベルパパ'], rows['セイベルの部屋'], rows['セイベル・フォン・オルダン']],
    ['Сейбел|user', 'Папа Сейбел|auto', 'Комната Сейбел|auto', 'Сейбел фон Ордан|auto'], JSON.stringify(rows));
});

// Сбой посреди запроса нейросети: пачки по одному куску, по порядку — до «さようなら。» реплика уже переведена и оплачена
async function llmMidFail(t, code, fails) {
  const { svc, db, root } = await queueEnv(t);
  llmGameData(root);
  const deepl = [];
  svc.engines = { ...svc.engines, deepl: async (texts) => { deepl.push(...texts); return texts.map((x) => `[DL] ${x.replace(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー。、！？]+/gu, 'ру')}`); } };
  let left = fails;
  const rig = await llmRig(t, svc, { status: (n, user) => (Object.values(user.pieces).some((p) => p.text === 'さようなら。') && left-- > 0 ? code : 200) });
  svc.llmTuning = { ...svc.llmTuning, batch: { pieces: 1 }, parallel: 1 };
  await svc.setLang('G', 'ru');
  await svc.running;
  const asked = (s) => rig.seen.filter((x) => Object.values(x.user.pieces).some((p) => p.text === s)).length;
  return { svc, db, deepl, asked, seen: rig.seen };
}
const LLM_BODY = 'クレアはとても強くて一緒に行こうと言った。';

test('нейросеть: 429 посреди запроса и после повторов — готовые куски в словаре и второй раз не оплачиваются; ещё раз идёт только остальное', async (t) => {
  const { svc, db, deepl, asked } = await llmMidFail(t, 429, 3);
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.error, st.failed], ['done', '', 0], JSON.stringify(st));
  assert.strictEqual(asked(LLM_BODY), 1, 'реплика переведена до сбоя — второй раз её не шлём');
  assert.strictEqual(asked('さようなら。'), 4, 'три раза 429 (запрос и два повтора), потом ход перевода — ещё раз, только её');
  assert.deepStrictEqual(deepl, []);
  const dict = await svc.dictionary('G', 'ru', { fresh: true });
  assert.strictEqual(dict.get('クレアはとても強くて\n一緒に行こうと言った。').replace('\n', ' '), llmFake(LLM_BODY));
  assert.strictEqual(dict.get('さようなら。'), 'Ру6');
  assert.deepStrictEqual((await db.all("SELECT DISTINCT engine FROM translations WHERE lang = 'ru' AND origin = 'machine'")).map((r) => r.engine), ['llm']);
});

test('нейросеть: деньги кончились (402) посреди запроса — переведённое до отказа остаётся, DeepL получает только остальное', async (t) => {
  const { svc, db, deepl, asked } = await llmMidFail(t, 402, Infinity);
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.error], ['done', ''], JSON.stringify(st));
  assert.strictEqual(asked(LLM_BODY), 1);
  assert.ok(deepl.includes('さようなら。'), deepl.join(' | '));
  assert.ok(!deepl.some((x) => x.includes('一緒に')), `реплику DeepL не переводил: ${deepl.join(' | ')}`);
  const row = await db.get("SELECT engine FROM translations WHERE lang = 'ru' AND src = ?", ['クレアはとても強くて\n一緒に行こうと言った。']);
  assert.strictEqual(row?.engine, 'llm');
  assert.ok(st.cost.llm.prompt > 0, 'токены запросов до отказа — в счёт');
});

test('нейросеть: по ходу игры — часть, что игра попросила, переводит нейросеть: тот же выбор службы, что у прогона', async (t) => {
  const { play, root: games, raw, gameUrl } = await mapsRig(t);
  const { svc, sent, idle } = await playEnv(t, games);
  playGame(games);
  const { seen } = await llmRig(t, svc);
  play.setTranslation({ langOf: (id) => svc.langOf(id), overlay: (id, n, r) => svc.overlay(id, n, r), enter: (id, n) => svc.enter(id, n), part: (id, n) => svc.part(id, n), langs: ['ru'] });
  await svc.setLang('G', 'ru', 'play');
  await idle();
  assert.strictEqual(await svc.canHold('G'), true);
  const r = await raw(`${await gameUrl('G')}/www/mimikin-tl/part/Map003.E2.json`, {});
  assert.strictEqual(r.status, 200);
  const got = JSON.parse(r.body.toString());
  assert.deepStrictEqual([got.left, got.pages[0].list[1].parameters[0]], [0, llmFake('長い話その一です。')]);
  const asked = seen.flatMap((s) => Object.values(s.user.pieces).map((p) => p.text));
  assert.ok(asked.includes('長い話その一です。') && asked.includes('始まりの村へようこそ。'), asked.join(' | '));
  assert.deepStrictEqual(sent, [], 'DeepL не звали');
  await idle();
});

test('перевод: лимит — встал из-за лимита: при старте и раз в сутки снова в очередь, если служба вернулась; отметку DeepL снимает /v2/usage, а не календарь', async (t) => {
  const { svc, db, root } = await queueEnv(t);
  lineGame(root, { lines: ['こんにちは。'] });
  const sent = [];
  svc.engines = { deepl: async (texts) => { sent.push(...texts); return texts.map((x) => `EN${x.length}`); } };
  svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  // Остаток DeepL по его /v2/usage (services/quota.js, deeplCached): бесплатно, сколько раз спросили — считаем
  let usage = { ok: true, limit: 1000000, left: 0 };
  let asks = 0;
  svc.quota = { deeplCached: async () => { asks++; return { ...usage, at: Date.now() }; } };
  t.after(() => clearInterval(svc.reviveTimer));
  const lastMonth = new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 7);
  await db.run("INSERT INTO game_translation (id, lang, state, error) VALUES ('G', 'en', 'error', 'quota')");
  await db.run("INSERT INTO settings (key, value) VALUES ('tl_exhausted_deepl', ?)", [lastMonth]);
  // По календарю уже новый месяц, а DeepL говорит «остатка нет» (у Free свой день обновления) — отметка держится, игра ждёт
  await svc.recover();
  assert.ok(svc.reviveTimer, 'проверка раз в сутки заведена');
  assert.ok(asks > 0, 'спросили DeepL, а не календарь');
  assert.deepStrictEqual([(await svc.status('G')).state, svc.queue.length, sent.length], ['error', 0, 0]);
  assert.strictEqual((await svc.status('G')).resumeAt, null, 'у лимита срока нет: окно говорит «когда лимит обновится»');
  // DeepL обновился — снова в очередь сама, отметки больше нет
  usage = { ok: true, limit: 1000000, left: 500000 };
  assert.strictEqual(await svc.revive(), 1);
  await svc.running;
  assert.strictEqual((await svc.status('G')).state, 'done');
  assert.deepStrictEqual(sent, ['こんにちは。']);
  assert.strictEqual(await db.get("SELECT value FROM settings WHERE key = 'tl_exhausted_deepl'"), undefined);
  assert.strictEqual(await svc.revive(), 0, 'готовую игру не трогаем');
  // DeepL отказал при остатке 50 знаков: отметка снимается, только когда остаток станет больше, — не на каждой пачке
  usage = { ok: true, limit: 1000000, left: 50 };
  await svc.markExhausted('deepl');
  assert.strictEqual(await svc.pickEngine(), null);
  usage = { ok: true, limit: 1000000, left: 900000 };
  assert.strictEqual(await svc.pickEngine(), 'deepl');
  // /v2/usage не ответил — как раньше: отметка до конца календарного месяца
  usage = { ok: null };
  await svc.markExhausted('deepl');
  assert.strictEqual(await svc.pickEngine(), null);
  await db.run("UPDATE settings SET value = ? WHERE key = 'tl_exhausted_deepl'", [lastMonth]);
  assert.strictEqual(await svc.pickEngine(), 'deepl');
  // Ключ без лимита (character_limit 0, остаток всегда 0) — как без ответа: до конца календарного месяца, а не навсегда
  usage = { ok: true, limit: 0, left: 0 };
  await svc.markExhausted('deepl');
  assert.strictEqual(await svc.pickEngine(), null);
  await db.run("UPDATE settings SET value = ? WHERE key = 'tl_exhausted_deepl'", [lastMonth]);
  assert.strictEqual(await svc.pickEngine(), 'deepl');
  // При отказе /v2/usage не ответил, вскоре ответил «50» — это остаток при отказе: отметка не снимается и не ставится заново
  // на каждой пачке, а ждёт остатка больше
  const seenLeft = async () => JSON.parse((await db.get("SELECT value FROM settings WHERE key = 'tl_exhausted_seen_deepl'")).value).left;
  usage = { ok: null };
  await svc.markExhausted('deepl');
  assert.strictEqual(await seenLeft(), null);
  usage = { ok: true, limit: 1000000, left: 50 };
  assert.strictEqual(await svc.pickEngine(), null);
  assert.strictEqual(await seenLeft(), 50);
  assert.strictEqual(await svc.pickEngine(), null);
  usage = { ok: true, limit: 1000000, left: 900000 };
  assert.strictEqual(await svc.pickEngine(), 'deepl');
  // Ответ пришёл не вскоре (запись из старой версии или сервер стоял) — как раньше: остаток есть — пробуем
  usage = { ok: null };
  await svc.markExhausted('deepl', Date.now() - 864e5);
  await db.run("UPDATE settings SET value = ? WHERE key = 'tl_exhausted_deepl'", [new Date().toISOString().slice(0, 7)]);
  usage = { ok: true, limit: 1000000, left: 50 };
  assert.strictEqual(await svc.pickEngine(), 'deepl');
  // Остаток полный — лимит обновился, что бы ни запомнили при отказе
  usage = { ok: true, limit: 1000000, left: 50 };
  await svc.markExhausted('deepl');
  usage = { ok: true, limit: 1000000, left: 1000000 };
  assert.strictEqual(await svc.pickEngine(), 'deepl');
});

test('перевод: лимит — DeepL отказывает при полном остатке: пробуем раз в час, а не на каждой пачке; «Настройки» говорят об отказе', async (t) => {
  const { svc, db } = await queueEnv(t);
  t.mock.method(console, 'warn', () => {});
  svc.engines = { deepl: async (texts) => texts };   // пробу после часа не отправляем в настоящий DeepL
  const { QuotaService } = require('../src/services/quota.js');
  const q = new QuotaService();
  q.setDependencies({ translate: svc });
  let used = 0;
  let asks = 0;
  q.deeplAsk = async () => { asks++; return { key: true, ok: true, unit: 'chars', used, limit: 1000000, left: 1000000 - used, resetAt: null, from: 'service' }; };
  svc.quota = q;
  const now = Date.now();
  assert.strictEqual((await q.deeplState(now)).exhausted, undefined, 'отказа не было — строка обычная');
  await svc.markExhausted('deepl', now);
  asks = 0;
  for (let i = 0; i < 20; i++) assert.strictEqual(await svc.pickEngine('', now + i * 60e3), null);
  assert.ok(asks <= 1, `счётчик не спрашивали на каждой пачке: ${asks}`);
  const row = await q.deeplState(now + 60e3);
  assert.deepStrictEqual([row.exhausted, row.left, row.limit], [true, 1000000, 1000000]);
  // Час прошёл — одна проба; снова отказ — снова час
  const later = now + 3600e3;
  assert.strictEqual(await svc.pickEngine('', later), 'deepl');
  await svc.markExhausted('deepl', later);
  assert.strictEqual(await svc.pickEngine('', later + 60e3), null);
  assert.strictEqual(await svc.pickEngine('', later + 3600e3), 'deepl');
  // Остаток кончился по-настоящему — в строке это тоже видно, и ждём обновления, а не часа
  used = 1000000;
  await svc.markExhausted('deepl', now);
  assert.strictEqual(await svc.pickEngine('', now + 2 * 3600e3), null);
  assert.strictEqual((await q.deeplState(now)).exhausted, true);
  used = 10;
  q.invalidate();
  assert.strictEqual((await q.deeplState(now)).exhausted, undefined);
  assert.strictEqual(await db.get("SELECT value FROM settings WHERE key = 'tl_exhausted_deepl'"), undefined);
});

// Ключ DeepL Free: 1 000 000 знаков один раз; кончились — /v2/translate отвечает 456, а /v2/usage пишет «0 из 1 000 000».
// Отметку после часа снимает только короткая проба, а не счётчик. impl — ответ подставного DeepL на пробу
async function probeEnv(t, impl) {
  const env = await queueEnv(t);
  const { QuotaError } = require('../src/services/translate.js');
  t.mock.method(console, 'warn', () => {});
  const calls = [];
  env.svc.engines = { deepl: async (texts) => { calls.push(texts); return impl(texts, QuotaError); } };
  env.usage = { ok: true, limit: 1000000, left: 1000000 };
  env.svc.quota = { deeplCached: async () => ({ ...env.usage, at: Date.now() }) };
  const now = Date.now();
  await env.svc.markExhausted('deepl', now);
  const mark = () => env.db.get("SELECT value FROM settings WHERE key = 'tl_exhausted_deepl'");
  const seenAt = async () => JSON.parse((await env.db.get("SELECT value FROM settings WHERE key = 'tl_exhausted_seen_deepl'")).value).at;
  const back = () => console.log.mock.calls.filter((c) => /снова переводит/.test(String(c.arguments[0])));
  return { ...env, calls, now, later: now + 3600e3 + 1, mark, seenAt, back };
}

test('перевод: лимит — счётчик полный, час прошёл: проба отказала 456 — отметка стоит, пачка в DeepL не ушла, «снова переводит» нет, следующая проба через час', async (t) => {
  const { svc, calls, now, later, mark, seenAt, back } = await probeEnv(t, (x, QuotaError) => { throw new QuotaError('DeepL: лимит исчерпан'); });
  assert.strictEqual(await svc.pickEngine('', now + 60e3), null, 'час не прошёл — без пробы');
  assert.strictEqual(calls.length, 0);
  assert.strictEqual(await svc.pickEngine('', later), null);
  assert.deepStrictEqual(calls, [['テスト']], 'ушла одна короткая проба, настоящих строк нет');
  assert.ok(await mark(), 'отметка осталась');
  assert.strictEqual(await seenAt(), later, 'срок следующей пробы считается от этой');
  assert.strictEqual(await svc.pickEngine('', later + 60e3), null);
  assert.strictEqual(calls.length, 1, 'второй пробы сразу нет');
  assert.strictEqual(await svc.pickEngine('', later + 3600e3 + 1), null);
  assert.strictEqual(calls.length, 2, 'через час — снова проба');
  assert.strictEqual(back().length, 0);
});

test('перевод: лимит — счётчик полный, час прошёл: проба прошла — отметка снята, DeepL снова переводит', async (t) => {
  const { svc, calls, later, mark, back } = await probeEnv(t, (x) => x.map(() => 'test'));
  assert.strictEqual(await svc.pickEngine('', later), 'deepl');
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(await mark(), undefined);
  assert.strictEqual(back().length, 1);
});

test('перевод: лимит — проба не дошла (сеть, 5xx): отметка стоит, повтор не раньше чем через час, без шторма запросов', async (t) => {
  const { svc, calls, later, mark, back } = await probeEnv(t, () => { throw new Error('fetch failed'); });
  for (let i = 0; i < 5; i++) assert.strictEqual(await svc.pickEngine('', later + i * 60e3), null);
  assert.strictEqual(calls.length, 1, 'проба одна, не по пробе на каждую пачку');
  assert.ok(await mark());
  assert.strictEqual(await svc.pickEngine('', later + 3600e3 + 1), null);
  assert.strictEqual(calls.length, 2);
  assert.strictEqual(back().length, 0);
});

test('перевод: лимит — три вызова разом (пачки, «Настройки») делают одну пробу; пробу, что не отвечает, не ждут дольше 4 секунд', async (t) => {
  let release;
  const { svc, calls, later, mark } = await probeEnv(t, (x) => new Promise((resolve) => { release = () => resolve(x); }));
  const all = Promise.all([svc.pickEngine('', later), svc.deeplBack(later), svc.usageReport(later)]);
  await new Promise((r) => setTimeout(r, 50));
  release();
  const [engine, back, report] = await all;
  assert.deepStrictEqual([engine, back, report.deepl.exhausted, calls.length], ['deepl', true, false, 1]);
  assert.strictEqual(await mark(), undefined);
});

test('перевод: лимит — честный счётчик (остаток вырос после отказа): отметка снимается без пробы', async (t) => {
  const { svc, calls, db, usage } = await probeEnv(t, () => { throw new Error('проба не нужна'); });
  await db.run("UPDATE settings SET value = ? WHERE key = 'tl_exhausted_seen_deepl'", [JSON.stringify({ at: Date.now(), left: 50 })]);
  usage.left = 900000;
  assert.strictEqual(await svc.pickEngine(), 'deepl');
  assert.strictEqual(calls.length, 0);
});

test('перевод: лимит — счётчик не ответил, новый месяц: DeepL Free не обновляется, поэтому календарь отметку не снимает — спрашиваем пробой', async (t) => {
  const { svc, db, calls, mark, usage } = await probeEnv(t, (x, QuotaError) => { throw new QuotaError('DeepL: лимит исчерпан'); });
  Object.assign(usage, { ok: null });
  await db.run("UPDATE settings SET value = ? WHERE key = 'tl_exhausted_deepl'", [new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 7)]);
  assert.strictEqual(await svc.pickEngine(), null);
  assert.deepStrictEqual([calls.length, !!(await mark())], [1, true]);
  calls.length = 0;
  svc.engines.deepl = async (texts) => { calls.push(texts); return texts; };
  svc.deeplProbeFail = 0;
  assert.strictEqual(await svc.pickEngine(), 'deepl');
  assert.strictEqual(calls.length, 1, 'проба прошла — отметка прошлого месяца больше не держит');
  // Счётчик всё молчит, а перевод идёт пачка за пачкой: отметки больше нет, и проб — тоже
  for (let i = 0; i < 5; i++) assert.strictEqual(await svc.pickEngine(), 'deepl');
  assert.deepStrictEqual([calls.length, await mark()], [1, undefined], 'по пробе на каждую пачку не шлём');
});

test('перевод: лимит — при отказе счётчик молчал, потом назвал остаток полным: это не доказательство, отметку снимает только проба, и не раньше чем через час', async (t) => {
  const { svc, db, calls, mark, later } = await probeEnv(t, (x, QuotaError) => { throw new QuotaError('DeepL: лимит исчерпан'); });
  await db.run("UPDATE settings SET value = ? WHERE key = 'tl_exhausted_seen_deepl'", [JSON.stringify({ at: later - 3600e3 - 1, left: null })]);
  assert.deepStrictEqual([await svc.pickEngine('', later - 60e3), calls.length], [null, 0], 'час не прошёл — ни пробы, ни пачки');
  assert.deepStrictEqual([await svc.pickEngine('', later), calls.length, !!(await mark())], [null, 1, true]);
});

test('перевод: лимит — /v2/usage для перевода спрашивается не чаще раза в 5 минут, и «не ответил» тоже запоминается', async (t) => {
  const { QuotaService } = require('../src/services/quota.js');
  const secrets = require('../src/utils/secrets.js');
  secrets.setSavedSecret('deepl', 'k:fx');
  t.after(() => secrets.setSavedSecret('deepl', ''));
  const q = new QuotaService();
  let calls = 0;
  let up = true;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    if (!up) throw new TypeError('fetch failed');
    return { ok: true, status: 200, json: async () => ({ character_count: 999000, character_limit: 1000000 }) };
  });
  const a = await q.deeplCached();
  assert.deepStrictEqual([a.ok, a.left, calls], [true, 1000, 1]);
  assert.ok(Number.isFinite(a.at));
  await q.deeplCached();
  assert.strictEqual(calls, 1, 'из памяти');
  assert.strictEqual((await q.deeplCached({ maxAge: 0 })).left, 1000);
  assert.strictEqual(calls, 2, 'maxAge 0 — спросить заново');
  up = false;
  assert.strictEqual((await q.deeplCached({ maxAge: 0 })).ok, null);
  await q.deeplCached();
  assert.strictEqual(calls, 3, 'не ответил — тоже из памяти: пачки не ждут его таймаут');
  q.invalidate();
  await q.deeplCached();
  assert.strictEqual(calls, 4, 'ключ сменили — спросить заново');
});

test('перевод: очередь — сбой связи: паузы, потом стоп с кодом timeout, network или busy (не «23») и сам продолжит; отказ службы — как раньше', async (t) => {
  const { failureOf } = require('../src/services/translate.js');
  const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  assert.strictEqual(timeout.code, 23, 'так AbortSignal.timeout и сохранялся раньше');
  const cases = [timeout, new TypeError('fetch failed'), Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }),
    Object.assign(new Error('DeepL ответил 503'), { status: 503 }), new Error('DeepL ответил 429'), Object.assign(new Error('DeepL ответил 403'), { status: 403 }), new Error('битый ответ')];
  assert.deepStrictEqual(cases.map(failureOf), ['timeout', 'network', 'network', 'busy', 'busy', '', '']);

  const { svc, root } = await queueEnv(t);
  lineGame(root, { lines: ['こんにちは。'] });
  svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  // Паузы перед повтором — по порядку, у каждой своя; потом стоп, и сам продолжит через resumeMs
  svc.retryMs = [20, 40, 80];
  svc.resumeMs = 300;
  let down = true;
  const at = [];
  svc.engines = { deepl: async (texts) => { at.push(Date.now()); if (down) throw timeout; return texts.map((x) => `EN${x.length}`); } };
  await svc.setLang('G', 'en');
  await svc.running;
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.error], ['error', 'timeout'], 'код, а не «23»');
  assert.strictEqual(at.length, 4, 'сразу и после трёх пауз');
  const gaps = at.slice(1).map((x, k) => x - at[k]);
  assert.ok(gaps[0] >= 18 && gaps[1] >= 38 && gaps[2] >= 78, `паузы растут: ${gaps}`);
  const wait = Date.parse(st.resumeAt) - Date.now();
  assert.ok(wait > 0 && wait <= 300, `продолжит сам: ${st.resumeAt}`);
  down = false;
  const until = Date.now() + 5000;
  while ((await svc.status('G')).state !== 'done' && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
  const back = await svc.status('G');
  assert.deepStrictEqual([back.state, back.resumeAt, back.error], ['done', null, ''], 'продолжил сам и дошёл до конца');

  // Отказ службы (403) — не сбой связи: три попытки, код службы, сам не продолжает
  const { svc: svc2, root: root2 } = await queueEnv(t);
  lineGame(root2, { lines: ['こんにちは。'] });
  svc2.glossaries = svc.glossaries;
  svc2.resumeMs = 50;
  let tries = 0;
  svc2.engines = { deepl: async () => { tries++; throw Object.assign(new Error('DeepL ответил 403'), { code: 'engine:DeepL:403', status: 403 }); } };
  await svc2.setLang('G', 'en');
  await svc2.running;
  await new Promise((r) => setTimeout(r, 120));
  const st2 = await svc2.status('G');
  assert.deepStrictEqual([st2.state, st2.error, st2.resumeAt, tries], ['error', 'engine:DeepL:403', null, 3]);

  // «Пауза» во время долгой паузы перед повтором — перевод встаёт сразу, а не через две минуты
  const { svc: svc3, root: root3 } = await queueEnv(t);
  lineGame(root3, { lines: ['こんにちは。'] });
  svc3.glossaries = svc.glossaries;
  svc3.retryMs = [120000, 120000, 120000];
  svc3.engines = { deepl: async () => { setTimeout(() => svc3.pause('G'), 20); throw timeout; } };
  const t0 = Date.now();
  await svc3.setLang('G', 'en');
  await svc3.running;
  assert.ok(Date.now() - t0 < 5000, 'пауза не ждёт повтора');
  assert.strictEqual((await svc3.status('G')).state, 'paused');
});

test('перевод: лимит — DeepL кончился посреди игры: дальше Microsoft, имена выровнены, потрачено по службам без двойной оплаты; «то, что сделал Microsoft» — заново с ценой и только DeepL', async (t) => {
  const { BATCH, QuotaError } = require('../src/services/translate.js');
  const secrets = require('../src/utils/secrets.js');
  const { svc, db, root } = await queueEnv(t);
  svc.parallel = 1;                                 // по одному: какой запрос куда ушёл — по порядку
  secrets.setSavedSecret('microsoft', 'key|westeurope');
  t.after(() => secrets.setSavedSecret('microsoft', ''));
  lineGame(root, { actors: ['クレア'], lines: ['こんにちは。', 'さようなら。', 'クレアさん、ありがとう。'] });
  const prev = JSON.parse(JSON.stringify(BATCH));
  BATCH.deepl.lines = 1;
  BATCH.microsoft.lines = 1;
  t.after(() => Object.assign(BATCH, prev));
  svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  const en = { クレア: 'Claire', 'こんにちは。': 'Hello.', 'さようなら。': 'Goodbye.', 'クレアさん、ありがとう。': 'Thank you, Claire-san.' };
  let out = 0;            // DeepL кончается после стольких удачных запросов
  let busy = 1;           // первый запрос строки — 503: повтор той же пачки оплачивается один раз
  const sent = { deepl: [], microsoft: [] };
  svc.engines = {
    deepl: async (texts) => {
      if (out <= 0) throw new QuotaError('DeepL: лимит месяца исчерпан');
      if (texts[0] === 'こんにちは。' && busy-- > 0) throw Object.assign(new Error('DeepL ответил 503'), { status: 503 });
      out--;
      sent.deepl.push(...texts);
      return Object.assign(texts.map((x) => en[x]), { billed: 7 * texts.length });
    },
    microsoft: async (texts) => { sent.microsoft.push(...texts); return texts.map((x) => (x.startsWith('クレア') ? 'Thank you, Clare.' : `MS ${en[x]}`)); },
  };
  out = 2;
  await svc.setLang('G', 'en');
  await svc.running;
  const st = await svc.status('G');
  assert.strictEqual(st.state, 'done');
  assert.deepStrictEqual(sent.deepl, ['クレア', 'こんにちは。']);
  assert.deepStrictEqual(sent.microsoft, ['さようなら。', 'クレアさん、ありがとう。'], 'DeepL кончился — дальше Microsoft');
  assert.deepStrictEqual(st.spent, { deepl: 14, microsoft: 'さようなら。'.length + 'クレアさん、ありがとう。'.length }, 'DeepL — по billed_characters, повтор после 503 — одна оплата');
  const month = new Date().toISOString().slice(0, 7);
  assert.strictEqual(Number((await db.get('SELECT value FROM settings WHERE key = ?', [`tl_used_deepl_${month}`])).value), 14, 'счёт месяца без двойной оплаты');
  assert.deepStrictEqual(st.mixed, ['microsoft']);
  // У Microsoft нет глоссария: «Clare» вместо «Claire» — правка в конце прогона выровняла сама
  assert.ok(st.namesFixed >= 1, JSON.stringify(st));
  assert.strictEqual((await db.get("SELECT text FROM translations WHERE src = 'クレアさん、ありがとう。'")).text, 'Thank you, Claire.');

  // «Перевести заново то, что сделал Microsoft»: DeepL ещё не вернулся — цена говорит «Microsoft», заново не ставится
  const same = await svc.estimate('G', 'en', { engine: 'microsoft' });
  assert.deepStrictEqual([same.engine, same.todo], ['microsoft', 2]);
  await assert.rejects(svc.redo('G', null, 'engine', 'microsoft'), (e) => e.status === 409 && e.reason === 'tl-same-engine');
  await assert.rejects(svc.redo('G', null, 'engine', 'yandex'), (e) => e.status === 400);
  // DeepL обновился: цена — строки Microsoft, знаки к оплате; заново уходят только они и только в DeepL
  await db.run("DELETE FROM settings WHERE key LIKE 'tl_exhausted_%'");
  out = 10;
  const est = await svc.estimate('G', 'en', { engine: 'microsoft' });
  assert.deepStrictEqual([est.engine, est.todo, est.chars, est.after], ['deepl', 2, 'さようなら。'.length + 'クレアさん、ありがとう。'.length, 'microsoft']);
  sent.deepl.length = 0;
  await svc.redo('G', null, 'engine', 'microsoft');
  await svc.running;
  assert.deepStrictEqual(sent.deepl.sort(), ['さようなら。', 'クレアさん、ありがとう。'].sort());
  const after = await svc.status('G');
  assert.deepStrictEqual([after.state, after.mixed, after.namesFixed, after.spent], ['done', [], null, { deepl: 14 }]);
  assert.deepStrictEqual((await db.all("SELECT DISTINCT engine FROM translations WHERE lang = 'en' AND origin = 'machine'")).map((r) => r.engine), ['deepl']);
});

test('перевод: звуки — имя игры из повторных слогов («ルル», «ププ») не звук: уходит в службу и в слова, закрепление и правка слова таблицей не перебиваются', async (t) => {
  const { isSoundLine, soundOf } = require('../src/utils/sounds.js');
  const { needsService } = require('../src/services/translate.js');
  const names = new Set(['ルル', 'ププ', 'ア']);
  // Без имён — звук (так и было), с именами — нет; «ルル！» и «ルルルル…» (сжатое) — тоже имя; одна буква «ア» звук не прячет
  assert.deepStrictEqual(['ルル', 'ルル！', 'ルルルル…', 'ププ'].map((l) => isSoundLine(l)), [true, true, true, true]);
  assert.deepStrictEqual(['ルル', 'ルル！', 'ルルルル…', 'ププ'].map((l) => isSoundLine(l, names)), [false, false, false, false]);
  assert.deepStrictEqual([isSoundLine('ア…！', names), isSoundLine('あっ♪', names), soundOf('ルル！', 'ru', names)], [true, true, null]);
  assert.deepStrictEqual([needsService('ルル', 'ja'), needsService('ルル', 'ja', names), needsService('あっ♪', 'ja', names)], [false, true, false]);

  // Имя героини закреплено «Лулу» до перевода: словарь показывает его, а не «Ру-ру» из таблицы звуков
  const pinned = await tqEnv(t, { actors: ['ルル'], lines: ['ルル！', 'あっ♪'] });
  await pinned.svc.words.pinAuto('G', 'ru', [{ src: 'ルル', text: 'Лулу', kind: 'name' }]);
  const dict = await pinned.svc.dictionary('G', 'ru', { fresh: true });
  assert.deepStrictEqual([dict.get('ルル'), dict.get('あっ♪')], ['Лулу', soundOf('あっ♪', 'ru')]);

  // Без закрепления: имя и реплика из имени уходят в службу (имя — словом игры, первым), вздох — нет
  const { svc, db } = await tqEnv(t, { actors: ['ルル', 'ププ'], lines: ['ルル！', 'あっ♪', 'こんにちは。'] });
  const sent = [];
  const ru = { ルル: 'Лулу', ププ: 'Пупу', 'ルル！': 'Лулу!', 'こんにちは。': 'Привет.' };
  svc.engines = { deepl: async (texts) => { sent.push(...texts); return texts.map((x) => ru[x] ?? `[RU] ${x}`); } };
  svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  await db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  await svc.translateGame('G', 'ru');
  assert.deepStrictEqual(sent.slice(0, 2).sort(), ['ププ', 'ルル'], 'имена — словами игры, первыми');
  assert.ok(sent.includes('ルル！') && !sent.includes('あっ♪'), JSON.stringify(sent));
  const after = await svc.dictionary('G', 'ru', { fresh: true });
  assert.deepStrictEqual([after.get('ルル'), after.get('ププ'), after.get('ルル！'), after.get('あっ♪')], ['Лулу', 'Пупу', 'Лулу!', soundOf('あっ♪', 'ru')]);
  // Правка владельца в «Словах игры» главнее машинного перевода — и таблица звуков её не перебивает
  await svc.words.set('G', 'ru', { src: 'ルル', text: 'Лула', scope: 'game', kind: 'name' });
  assert.strictEqual((await svc.dictionary('G', 'ru', { fresh: true })).get('ルル'), 'Лула');
  // Слово, которое человек дал строке-вздоху, тоже главнее таблицы
  await svc.words.set('G', 'ru', { src: 'あっ♪', text: 'Ой♪', scope: 'game', kind: 'word' });
  assert.strictEqual((await svc.dictionary('G', 'ru', { fresh: true })).get('あっ♪'), 'Ой♪');
  // Цена согласна с прогоном: имя без перевода — к оплате, вздох — нет
  const fresh = await tqEnv(t, { actors: ['ルル'], lines: ['あっ♪'] });
  const est = await fresh.svc.estimate('G', 'ru');
  assert.deepStrictEqual([est.todo, est.chars], [1, 'ルル'.length]);
});

test('перевод: реплика не вышла — её строки идут по одной, а строка, что и так в очереди (отдельным окном), второй раз в службу не уходит', async (t) => {
  // «「ありがとう」» — и в теле реплики, и отдельным окном; реплика целиком не делится обратно (служба потеряла границу)
  const { svc, db } = await wholeService(t, wholeMsg(['「ありがとう」']));
  svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  const sent = [];
  svc.engines.deepl = async (texts) => {
    sent.push(...texts);
    return texts.map((x) => (x.includes('お前がそんな顔をしているなんて') ? 'I never thought you would look like that. "Thank you"' : `[EN] ${x}`));
  };
  await db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'en')");
  await svc.translateGame('G', 'en');
  const count = (s) => sent.filter((x) => x === s).length;
  assert.deepStrictEqual([count('「ありがとう」'), count('お前がそんな顔をして'), count('いるなんて思わなかったよ。')], [1, 1, 1], JSON.stringify(sent));
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.done, st.failed], ['done', st.total, 0]);
  const dict = await svc.dictionary('G', 'en', { fresh: true });
  assert.strictEqual(dict.get('「ありがとう」'), '[EN] 「ありがとう」');
});

test('перевод: продолжение прерванного прогона — «потрачено» за всё задание; прогон после «готово» считает с нуля', async (t) => {
  const { QuotaError, BATCH } = require('../src/services/translate.js');
  const { svc, db, root } = await queueEnv(t);
  lineGame(root, { lines: ['こんにちは。', 'さようなら。', 'ありがとう。'] });
  const prev = JSON.parse(JSON.stringify(BATCH));
  BATCH.deepl.lines = 1;
  t.after(() => Object.assign(BATCH, prev));
  let out = 1;           // DeepL кончается после стольких удачных запросов
  svc.engines = { deepl: async (texts) => {
    if (out-- <= 0) throw new QuotaError('DeepL: лимит месяца исчерпан');
    return Object.assign(texts.map((x) => `EN ${x}`), { billed: 5 * texts.length });
  } };
  await db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'en')");
  await svc.translateGame('G', 'en');
  const stopped = await svc.status('G');
  assert.deepStrictEqual([stopped.state, stopped.error, stopped.spent], ['error', 'quota', { deepl: 5 }]);
  // Лимит вернулся — продолжение тем же заданием: потраченное до остановки остаётся в счёте
  await db.run("DELETE FROM settings WHERE key LIKE 'tl_exhausted_%'");
  out = 10;
  await svc.translateGame('G', 'en');
  const done = await svc.status('G');
  assert.deepStrictEqual([done.state, done.spent], ['done', { deepl: 15 }]);
  // После «готово» новый прогон («Перевести заново» всё) — свой счёт
  await svc.translateGame('G', 'en', 'all');
  assert.deepStrictEqual((await svc.status('G')).spent, { deepl: 15 }, 'три строки заново — 15, без прежних 15');
});

test('перевод: лимит — цена: знаки к оплате без кодов, звуков и строк из слов игры; after — следующая служба или ожидание', async (t) => {
  const terms = require('../src/utils/terms.js');
  const secrets = require('../src/utils/secrets.js');
  const { svc, root, db } = await wordsService(t, { packs: terms.defaultPacks() });
  secrets.setSavedSecret('deepl', 'k:fx');
  t.after(() => { secrets.setSavedSecret('deepl', ''); secrets.setSavedSecret('microsoft', ''); });
  svc.retryMs = 0;
  svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  const data = path.join(root, 'G', 'www', 'data');
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(path.join(root, 'G', 'www', 'js', 'plugins'), { recursive: true });
  fs.writeFileSync(path.join(root, 'G', 'www', 'js', 'plugins.js'), 'var $plugins = [];');
  const w = (name, v) => fs.writeFileSync(path.join(data, `${name}.json`), JSON.stringify(v));
  w('System', { gameTitle: 'ゲーム', currencyUnit: 'G', elements: [''], skillTypes: [''], weaponTypes: [''], armorTypes: [''], equipTypes: [''],
    terms: { basic: [], commands: [], params: [], messages: {} }, switches: [''], variables: [''] });
  w('Items', [null, { id: 1, name: 'ホタルダケ', description: '', note: '' }]);
  const page = (lines) => ({ list: [...lines.map((l) => ({ code: 401, indent: 0, parameters: [l] })), { code: 0, indent: 0, parameters: [] }] });
  w('Map001', { displayName: '', note: '', events: [null, { id: 1, name: 'EV1', note: '', pages: [page(['\\C[2]赤い\\C[0]花です。'])] },
    { id: 2, name: 'EV2', note: '', pages: [page(['あっ♪'])] }, { id: 3, name: 'EV3', note: '', pages: [page(['\\C[17]ホタルダケ\\C[0]を手に入れた！'])] }] });
  const est = await svc.estimate('G', 'ru');
  // Коды цвета DeepL не оплачивает; вздох — своей таблицей; «получено: …» соберётся из слова, когда оно переведётся
  assert.strictEqual(est.chars, 'ホタルダケ'.length + '赤い花です。'.length, JSON.stringify(est));
  assert.deepStrictEqual([est.engine, est.after], ['deepl', 'wait'], 'другой службы нет — подождёт обновления лимита');
  secrets.setSavedSecret('microsoft', 'key|westeurope');
  assert.strictEqual((await svc.estimate('G', 'ru')).after, 'microsoft');
  await db.run("INSERT INTO settings (key, value) VALUES ('tl_exhausted_microsoft', ?)", [new Date().toISOString().slice(0, 7)]);
  assert.strictEqual((await svc.estimate('G', 'ru')).after, 'wait', 'у Microsoft лимит тоже кончился');
  await db.run("INSERT INTO settings (key, value) VALUES ('tl_exhausted_deepl', ?)", [new Date().toISOString().slice(0, 7)]);
  assert.deepStrictEqual([(await svc.estimate('G', 'ru')).engine, (await svc.estimate('G', 'ru')).after], ['', 'wait']);
  await db.run("DELETE FROM settings WHERE key LIKE 'tl_exhausted_%'");
  secrets.setSavedSecret('microsoft', '');
  // Перевод: строка события со словом игры службе не уходит ни разу — словарь собрал её из перевода слова
  const asked = [];
  svc.engines = { deepl: async (texts) => { asked.push(...texts); return texts.map((x) => ({ ホタルダケ: 'Светогриб' }[x] || `RU${x.length}`)); } };
  await svc.setLang('G', 'ru');
  await svc.running;
  assert.strictEqual((await svc.status('G')).state, 'done');
  assert.ok(!asked.some((x) => x.includes('手に入れた')), asked.join(' | '));
  assert.strictEqual((await svc.dictionary('G', 'ru', { fresh: true })).get('\\C[17]ホタルダケ\\C[0]を手に入れた！'), 'Получено: \\C[17]Светогриб\\C[0]!');
  assert.strictEqual((await svc.status('G')).done, (await svc.status('G')).total);
});

// ---- Слова игры на готовой игре (проверка на Copper Field) ----
// Игра с репликами (101 + 401): lists — [[строки реплики], …]; actors — имена героев
function f2Game(root, { lists = [], actors = [] } = {}) {
  const data = path.join(root, 'G', 'www', 'data');
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(path.join(root, 'G', 'www', 'js', 'plugins'), { recursive: true });
  fs.writeFileSync(path.join(root, 'G', 'www', 'js', 'plugins.js'), 'var $plugins = [];');
  const w = (name, v) => fs.writeFileSync(path.join(data, `${name}.json`), JSON.stringify(v));
  w('System', { gameTitle: 'ゲーム', currencyUnit: 'G', elements: [''], skillTypes: [''], weaponTypes: [''], armorTypes: [''], equipTypes: [''],
    terms: { basic: [], commands: [], params: [], messages: {} }, switches: [''], variables: [''] });
  w('Actors', [null, ...actors.map((name, i) => ({ id: i + 1, name, profile: '', nickname: '', note: '' }))]);
  const say = (ls) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, ''] }, ...ls.map((l) => ({ code: 401, indent: 0, parameters: [l] }))];
  w('Map001', { displayName: '', note: '', events: [null, { id: 1, name: 'EV1', note: '', pages: [{ list: [...lists.flatMap(say), { code: 0, indent: 0, parameters: [] }] }] }] });
}

test('перевод: слова — готовая игра: говорящий берёт свою прежнюю подпись, голосование только у имени катаканой; «Это», «Член», косвенный падеж не закрепляются', async (t) => {
  const { svc, db, root } = await wordsService(t);
  tlGame(root);
  const text = await svc.gameText('G');
  const old = [
    // Подпись целой строкой и в начале строки; сдвинутый цвет и запятая в начале — след старой поломки, слово из неё чистое
    ['\\C[9]伝令兵ライアン\\C[0]：', '\\C[9]Глашатай Райан\\C[0]:'], ['伝令兵ライアンは走った。', 'Райан побежал.'], ['伝令兵ライアンが来た。', 'Райан пришёл.'],
    ['東門警備兵：敵だ！', 'Страж Восточных ворот: Враг!'], ['東門警備兵：退け！', 'Страж Восточных ворот: Отступайте!'],
    ['\\C[6]執事\\C[0]：', '\\C[6]\\C[0], дворецкий:'],
    // Подпись, сдвинутая на предлог, — не слово; роль без подписи голосованием не берётся («Тип»)
    ['\\C[6]こども\\C[0]：', '\\C[6]\\C[0] для детей:'], ['釣り長老は笑った。', 'Тип засмеялся.'], ['釣り長老が来た。', 'Тип пришёл.'],
    // Катакана: «Это» в начале фраз — служебное слово; имя — именительным, а не самой частой формой «Вердии»
    ['ハリセンボンだ！', 'Это рыба-ёж!'], ['ハリセンボンがいる。', 'Это рыба-ёж.'],
    ['ヴェルディアは街だ。', 'Вердия — город.'], ['ヴェルディアへ行く。', 'Едем в Вердию.'], ['ヴェルディアから戻る。', 'Вернулись из Вердии.'], ['ヴェルディアの王。', 'Король Вердии.'],
    ['今日はいい日だ。', 'Сегодня хороший день.'],
  ];
  text.all.push(...old.map(([s]) => s));
  text.terms = [['伝令兵ライアン', 'speaker'], ['東門警備兵', 'speaker'], ['執事', 'speaker'], ['こども', 'speaker'], ['釣り長老', 'speaker'], ['ハリセンボン', 'word'], ['ヴェルディア', 'word']]
    .map(([src, kind]) => ({ src, kind }));
  await db.run("INSERT INTO game_translation (id, lang, state, done, total) VALUES ('G', 'ru', 'done', 1, 1)");
  await tr(db, 'ru', old);
  svc.version++;
  const dict = await svc.dictionary('G', 'ru', { fresh: true });
  assert.strictEqual(await svc.words.seed('G', 'ru', text, dict), 4);
  const pins = Object.fromEntries((await db.all("SELECT src, text FROM terms WHERE game = 'G'")).map((r) => [r.src, r.text]));
  assert.deepStrictEqual(pins, { '伝令兵ライアン': 'Глашатай Райан', '東門警備兵': 'Страж Восточных ворот', '執事': 'Дворецкий', 'ヴェルディア': 'Вердия' });
  svc.version++;
  const after = await svc.dictionary('G', 'ru', { fresh: true });
  assert.strictEqual(after.get('\\C[9]伝令兵ライアン\\C[0]：'), '\\C[9]Глашатай Райан\\C[0]:', 'подпись на экране — как была');
  assert.strictEqual(after.get('\\C[6]執事\\C[0]：'), '\\C[6]Дворецкий\\C[0]:', 'сдвинутый цвет — на месте');
  assert.strictEqual(after.get('東門警備兵：敵だ！'), 'Страж Восточных ворот: Враг!');
  // Голосование само по себе: составное имя и роль — нет; слово в разы короче оригинала («Ян» за マクシミリアン) — нет; одна форма
  // в косвенном падеже («Тарены») — нет, именительный среди форм — да
  const { voteWord } = require('../src/utils/terms.js');
  const lines = (src, ...ts) => ts.map((x, i) => ({ src: `${src}${'がはのに'[i]}来た。`, text: x }));
  assert.strictEqual(voteWord('マクシミリアン', lines('マクシミリアン', 'Ян пришёл.', 'Ян ушёл.'), 'ru'), undefined);
  assert.strictEqual(voteWord('タレナ', lines('タレナ', 'Войска Тарены.', 'Король Тарены.'), 'ru'), undefined);
  assert.strictEqual(voteWord('タレナ', lines('タレナ', 'Войска Тарены.', 'Король Тарены.', 'Тарена — город.'), 'ru')?.text, 'Тарена');
  assert.strictEqual(voteWord('東門警備兵', lines('東門警備兵', 'Член отряда.', 'Член отряда.'), 'ru'), undefined);
  assert.strictEqual(voteWord('セイベル・フォン・オルダン', lines('セイベル・フォン・オルダン', 'Сэйбл пришла.', 'Сэйбл ушла.'), 'ru'), undefined);
});

test('слова игры: японские имена на -ами, -ими («Наками», «Юкими») — не косвенный падеж и закрепляются; «Героями», «Северных» — косвенный', () => {
  const { obliqueWord, pinnable } = require('../src/utils/terms.js');
  for (const w of ['Наками', 'Тамами', 'Юкими', 'Мисами']) {
    assert.strictEqual(obliqueWord(w, 'ru'), false, w);
    assert.strictEqual(pinnable('ナカミ', w, 'ru'), true, w);
  }
  for (const w of ['Героями', 'рыцарями', 'Северных', 'Восточного']) assert.strictEqual(obliqueWord(w, 'ru'), true, w);
});

test('перевод: слова — в глоссарии и «Mentioned» только имена: роль (村長, おじさん, 東門警備兵, オルダン家の執事) и одно слово в косвенном падеже — нет', () => {
  const { glossaryEntries, planRequests } = require('../src/services/translate.js');
  const words = new Map([
    ['虹の村', { text: 'Амина', kind: 'name' }], ['伝令兵ライアン', { text: 'Глашатай Райан', kind: 'speaker' }],
    ['セイベル・フォン・オルダン', { text: 'Сэйбл фон Ордан', kind: 'name' }],
    ['村長', { text: 'Староста', kind: 'speaker' }], ['おじさん', { text: 'Дядя', kind: 'speaker' }], ['東門警備兵', { text: 'Член', kind: 'speaker' }],
    ['オルダン家の執事', { text: 'Дворецкий семьи Ордан', kind: 'speaker' }], ['ノルド', { text: 'Северных', kind: 'speaker' }],
    ['ヴォスト', { text: 'Восточного', kind: 'name' }], ['ハリセンボン', { text: 'Это', kind: 'speaker' }],
    ['シャドウメイジ', { text: 'Тёмный заклинатель', kind: 'speaker' }],
  ]);
  const g = glossaryEntries(words, 'ru');
  const bases = g.map(([s]) => s).filter((s) => !/(?:さん|ちゃん|くん|君|たん|様|さま|殿)$/.test(s));
  assert.deepStrictEqual(bases, ['虹の村', '伝令兵ライアン', 'セイベル・フォン・オルダン']);
  // Китайская игра: катаканы нет и у имён — говорящий-иероглифы остаётся
  assert.deepStrictEqual(glossaryEntries(new Map([['李明', { text: 'Ли Мин', kind: 'speaker' }]]), 'ru', { source: 'zh' }).slice(0, 1), [['李明', 'Ли Мин']]);
  // «Mentioned» — только с известным полом (без него подсказка ничего не даёт); роль — и с полом нет
  const gendered = new Map([...words, ['虹の村', { text: 'Амина', kind: 'name', gender: 'f' }], ['村長', { text: 'Староста', kind: 'speaker', gender: 'm' }]]);
  const made = planRequests([{ src: '村長は虹の村と話した。', note: { kind: 'dialogue', speaker: '', face: true } }], 'ru', gendered);
  const context = made.requests[0].context;
  assert.ok(context.includes('Mentioned: Амина (female).') && !context.includes('Староста'), context);
});

test('перевод: слова — составное слово с именем пишет имя так же (セイベル・フォン・オルダン, セイベル人形); правка человека и другое имя (アンナ) не трогаются', async (t) => {
  const { svc, db, root } = await wordsService(t);
  tlGame(root);
  const text = await svc.gameText('G');
  text.all.push('セイベル・フォン・オルダン');
  text.terms = [['セイベル', 'speaker'], ['セイベル・フォン・オルダン', 'name'], ['セイベル人形', 'speaker'], ['セイベルパパ', 'speaker'], ['セイベルの部屋', 'place'],
    ['アン', 'name'], ['アンナ', 'name']].map(([src, kind]) => ({ src, kind }));
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'ru', 'done')");
  await db.run(`INSERT INTO terms (game, lang, src, text, kind, origin) VALUES ('G', 'ru', 'セイベル', 'Сэйбел', 'speaker', 'auto'),
    ('G', 'ru', 'セイベル人形', 'Кукла Сэйбл', 'speaker', 'auto'), ('G', 'ru', 'セイベルパパ', 'Папа Сэйбл', 'speaker', 'auto'),
    ('G', 'ru', 'セイベルの部屋', 'Комната Сэйбл', 'place', 'user'), ('G', 'ru', 'アン', 'Энн', 'name', 'auto'), ('G', 'ru', 'アンナ', 'Энна', 'name', 'auto')`);
  await tr(db, 'ru', [['セイベル・フォン・オルダン', 'Сэйбл фон Ордан']]);
  svc.version++;
  const words = () => svc.words.resolve('G', 'ru', text, new Map()).then((m) => Object.fromEntries([...m].filter(([, e]) => e.kind !== 'form').map(([s, e]) => [s, e.text])));
  const dict = await svc.dictionary('G', 'ru', { fresh: true });
  assert.deepStrictEqual(await svc.words.resolve('G', 'ru', text, dict).then((m) => m.get('セイベル・フォン・オルダン').text), 'Сэйбел фон Ордан');
  assert.strictEqual(dict.get('セイベル・フォン・オルダン'), 'Сэйбел фон Ордан', 'строка-имя на экране — тем же написанием');
  assert.deepStrictEqual(await words(), {
    'セイベル': 'Сэйбел', 'セイベル人形': 'Кукла Сэйбел', 'セイベルパパ': 'Папа Сэйбел', 'セイベルの部屋': 'Комната Сэйбл', 'アン': 'Энн', 'アンナ': 'Энна',
  });
  // Правка имени — составные слова идут за ним; глоссарий DeepL — тем же написанием
  await svc.words.set('G', 'ru', { src: 'セイベル', text: 'Сейбел' });
  assert.deepStrictEqual([(await words())['セイベル人形'], (await words())['セイベルパパ']], ['Кукла Сейбел', 'Папа Сейбел']);
  const { glossaryEntries } = require('../src/services/translate.js');
  const known = await svc.knownWords('G', 'ru', text, await svc.dictionary('G', 'ru', { fresh: true }));
  assert.strictEqual(Object.fromEntries(glossaryEntries(known, 'ru'))['セイベル・フォン・オルダン'], 'Сейбел фон Ордан');
});

test('перевод: слова — «<предмет>を手に入れた！» с незнакомым предметом: предмет идёт пачкой слов, строка — «Получено: …!» поверх машинной, свой перевод цел', async (t) => {
  const terms = require('../src/utils/terms.js');
  const { svc, db, root } = await wordsService(t, { packs: terms.defaultPacks() });
  const secrets = require('../src/utils/secrets.js');
  secrets.setSavedSecret('deepl', 'k:fx');
  t.after(() => secrets.setSavedSecret('deepl', ''));
  svc.retryMs = 0;
  svc.glossaries = { create: async () => 'g1', remove: async () => {}, list: async () => [] };
  const got = ['\\C[3]シンプルかかし\\C[0]を手に入れた！', 'シンプルかかしを手に入れた！', '\\C[3]ミルクかかし\\C[0]を手に入れた！', 'ついに伝説の剣を手に入れた！', 'こんにちは。'];
  f2Game(root, { lists: got.map((l) => [l]) });
  const text = await svc.gameText('G');
  const cands = text.terms.filter((c) => c.kind === 'item').map((c) => c.src);
  assert.deepStrictEqual(cands.sort(), ['シンプルかかし', 'ミルクかかし'], 'имя предмета — в цвете или без хираганы; фраза («ついに伝説の剣») — нет');
  // Готовая игра: октябрьские машинные строки, одна — свой перевод (import)
  await db.run("INSERT INTO game_translation (id, lang, state, done, total) VALUES ('G', 'ru', 'done', 5, 5)");
  await tr(db, 'ru', [[got[0], '\\C[3]Я приобрел «Simple Kakashi»\\C[0]!'], [got[1], 'Я получил простое чучело!'], [got[3], 'Наконец-то я получил легендарный меч!'], [got[4], 'Привет.']]);
  await tr(db, 'ru', [[got[2], 'Моя ручная «Молочная кукла»!']], 'import');
  const asked = [];
  svc.engines = { deepl: async (texts) => { asked.push(...texts); return texts.map((x) => ({ シンプルかかし: 'Простое чучело', ミルクかかし: 'Молочное чучело' }[x] || `[RU] ${x}`)); } };
  await svc.translateGame('G', 'ru');
  assert.deepStrictEqual(asked.sort(), ['シンプルかかし', 'ミルクかかし'], 'службе — только слова, строки готовы');
  const dict = await svc.dictionary('G', 'ru', { fresh: true });
  assert.deepStrictEqual(got.map((s) => dict.get(s)), ['Получено: \\C[3]Простое чучело\\C[0]!', 'Получено: Простое чучело!', 'Моя ручная «Молочная кукла»!',
    'Наконец-то я получил легендарный меч!', 'Привет.']);
  assert.ok((await svc.builtOf('G', 'ru')).has(got[0]), 'собрана из слов');
});

test('перевод: слова — «целыми репликами» берёт и реплики по строкам, где «Проверка» нашла пустой цвет или код вплотную', async (t) => {
  const { svc, db, root } = await wordsService(t);
  const LONG = 'あのねあのねあのねあのね、';
  f2Game(root, { lists: [
    ['\\C[3]エリクサー\\C[0]を飲んだ。', '元気が出た！'],       // без мягкого переноса: по строкам, первая — с пустым цветом
    ['いい天気だ。', '散歩しよう。'],                         // по строкам, без поломки
    [LONG, 'それはね、とても'],                                // тело с мягким переносом, «по строкам» с октября
    ['\\C[2]剣\\C[0]を拾った。', 'よし。'],                     // пустой цвет, но строка своя (import)
  ] });
  const text = await svc.gameText('G');
  await db.run("INSERT INTO game_translation (id, lang, state, done, total) VALUES ('G', 'ru', 'done', 8, 8)");
  await tr(db, 'ru', [['\\C[3]エリクサー\\C[0]を飲んだ。', '\\C[3]\\C[0] Выпил эликсир.'], ['元気が出た！', 'Стало лучше!'], ['いい天気だ。', 'Хорошая погода.'],
    ['散歩しよう。', 'Пойдём гулять.'], [LONG, 'Слушай, слушай,'], ['それはね、とても', 'это очень'], ['よし。', 'Хорошо.']]);
  await tr(db, 'ru', [['\\C[2]剣\\C[0]を拾った。', '\\C[2]\\C[0] Подобрал меч.']], 'import');
  svc.version++;
  const unit = [...text.units.keys()][0];
  assert.ok((await svc.legacyOf('G', 'ru')).has(unit));
  const again = await svc.redoSet(text.all, 'ru', 'whole', 'G');
  assert.deepStrictEqual([...again].sort(), [unit, '\\C[3]エリクサー\\C[0]を飲んだ。', '元気が出た！'].sort(), 'вся реплика с поломкой; целая и своя — нет');
  const est = await svc.estimate('G', 'ru', 'whole');
  assert.deepStrictEqual([est.todo, est.messages], [4, 1], 'цена — тело (две строки) и две строки реплики с поломкой');
});

test('перевод: слова — повторы кусков (плоскими метками, без глоссария, по строкам, сдвинутый цвет) — в итоге прогона, журнале и status', async (t) => {
  const { svc, db, root } = await wordsService(t);
  const secrets = require('../src/utils/secrets.js');
  secrets.setSavedSecret('deepl', 'k:fx');
  t.after(() => secrets.setSavedSecret('deepl', ''));
  svc.retryMs = 0;
  svc.glossaries = { create: async () => 'g1', remove: async () => {}, list: async () => [] };
  const logged = [];
  console.log.mock.mockImplementation((...a) => { logged.push(a.join(' ')); });
  // colourShifted — правило чистки ответа (utils/polish.js): здесь — по метке в ответе службы
  const polishing = require('../src/utils/polish.js');
  const had = Object.prototype.hasOwnProperty.call(polishing, 'colourShifted');
  const orig = polishing.colourShifted;
  polishing.colourShifted = (src, out) => /СДВИГ/.test(out);
  t.after(() => { if (had) polishing.colourShifted = orig; else delete polishing.colourShifted; });
  const LONG = 'あのねあのねあのねあのね、';
  f2Game(root, { actors: ['虹の村'], lists: [['\\C[2]赤い\\C[0]花だ。'], ['\\C[3]攻撃力\\C[0]と防御力が上がる。'], ['虹の村が来た。'], [LONG, 'それはね、とても']] });
  const keep = (x) => x.split(/(<[^>]+>)/).map((p, i) => (i % 2 ? p : p.replace(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー、。！？…]+/gu, 'слово'))).join('');
  const sent = [];
  svc.engines = { deepl: async (texts, lang, key, opts) => texts.map((x) => {
    sent.push(x);
    if (x === '虹の村') return 'Амина';
    if (x.includes('あのね') && x.includes('それはね')) return '';                                  // тело не вышло — по строкам
    if (x.includes('赤い') && x.includes('<c ')) return 'Красный цветок.';                           // пара потерялась
    if (x.includes('攻撃力') && x.includes('<c ')) return '<c i="0">СДВИГ</c> атака и защита растут.';   // цвет не на том слове
    if (opts?.glossary && x.includes('虹の村')) return '虹の村 пришла.';                              // кана после глоссария
    return keep(x);
  }) };
  await svc.setLang('G', 'ru');
  await svc.running;
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.retried], ['done', 5], 'по одному: цвет, сдвиг, глоссарий; тело — двумя строками');
  assert.strictEqual(JSON.parse((await db.get("SELECT value FROM settings WHERE key = 'tl_run_G'")).value).retried, 5);
  assert.ok(logged.some((l) => /G → ru: .*повторов: 5/.test(l)), logged.join('\n'));
  assert.ok(sent.some((x) => x.includes('攻撃力') && x.includes('<x ')), 'сдвинутый цвет — второй раз плоскими метками');
  assert.strictEqual(sent.filter((x) => x.includes('攻撃力')).length, 2, 'и только один раз');
});

// --- Повтор куска после паузы, скобки мыслей, пол героя по обращениям ---
test('перевод: повтор куска — сразу за его пачкой; пауза после пачки его не теряет — продолжение шлёт его сразу плоскими метками, первый заход второй раз не оплачивается', async (t) => {
  const { svc, db, root } = await wordsService(t);
  const secrets = require('../src/utils/secrets.js');
  secrets.setSavedSecret('deepl', 'k:fx');
  t.after(() => secrets.setSavedSecret('deepl', ''));
  svc.retryMs = 0;
  svc.parallel = 1;                                 // по одному: «сразу за пачкой» — следующий запрос
  svc.glossaries = { create: async () => 'g1', remove: async () => {}, list: async () => [] };
  f2Game(root, { actors: ['虹の村'] });
  // Четыре реплики, у каждой свой говорящий — четыре запроса (подсказки разные); цветные теряют пару в первом заходе
  const say = (who, l) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, who] }, { code: 401, indent: 0, parameters: [l] }];
  const lines = [['虹の村', '\\C[2]赤い\\C[0]花だ。'], ['ユウ', '青い空だ。'], ['ケン', '\\C[3]黄色い\\C[0]月だ。'], ['ナミ', '白い雲だ。']];
  fs.writeFileSync(path.join(root, 'G', 'www', 'data', 'Map001.json'), JSON.stringify({ displayName: '', note: '', events: [null, { id: 1, name: 'EV1', note: '',
    pages: [{ list: [...lines.flatMap(([w, l]) => say(w, l)), { code: 0, indent: 0, parameters: [] }] }] }] }));
  const names = { 虹の村: 'Амина', ユウ: 'Ю', ケン: 'Кен', ナミ: 'Нами' };
  const keep = (x) => x.split(/(<[^>]+>)/).map((p, i) => (i % 2 ? p : p.replace(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー、。！？…]+/gu, 'слово'))).join('');
  let sent = [];
  const form = (x) => (x.includes('<c ') ? ' пара' : x.includes('<x ') ? ' плоско' : '');
  svc.engines = { deepl: async (texts) => texts.map((x) => {
    if (names[x]) return names[x];
    const m = x.match(/赤い|青い|黄色い|白い/);
    if (m) sent.push(m[0] + form(x));
    if (x.includes('<c ') && x.includes('赤い')) return 'Красный цветок.';                               // пара потерялась
    if (x.includes('<c ') && x.includes('黄色い')) { svc.pause('G'); return 'Жёлтая луна.'; }              // то же, и нажали «Пауза»
    return keep(x);
  }) };
  await svc.setLang('G', 'ru');
  await svc.running;
  assert.deepStrictEqual(sent, ['赤い пара', '赤い плоско', '青い', '黄色い пара'], 'повтор — сразу за своей пачкой, а не в конце очереди');
  assert.strictEqual((await svc.status('G')).state, 'paused');
  const run = JSON.parse((await db.get("SELECT value FROM settings WHERE key = 'tl_run_G'")).value);
  assert.deepStrictEqual([run.open, run.retry.flat, run.retry.lines], [true, ['\\C[3]黄色い\\C[0]月だ。'], []], 'ждёт второго захода — в итоге прогона');
  // «Продолжить»: кусок сразу плоскими метками — провальный первый заход не повторяется
  sent = [];
  svc.enqueue('G', 'ru');
  await svc.running;
  assert.deepStrictEqual(sent, ['黄色い плоско', '白い']);
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.retried], ['done', 2]);
  assert.strictEqual(JSON.parse((await db.get("SELECT value FROM settings WHERE key = 'tl_run_G'")).value).retry, null, 'прогон дошёл до конца — повторов не хранит');
  assert.ok((await db.get("SELECT text FROM translations WHERE src = ? AND lang = 'ru'", ['\\C[3]黄色い\\C[0]月だ。'])).text.includes('\\C[3]'));
});

test('перевод: реплика, что не вышла и пошла по строкам, в «целыми репликами» после паузы целиком снова не идёт; цена в вопросе — так же', async (t) => {
  const { needsService } = require('../src/services/translate.js');
  const { svc, db, calls } = await wholeService(t);
  svc.parallel = 1;                                 // по одному: «Пауза» после этой реплики — соседняя ещё не ушла
  const text = await svc.gameText('G');
  const old = [...text.all.filter((s) => !text.units.has(s)), ...text.covered].filter((s) => needsService(s, text.source));
  await tr(db, 'ru', old.map((s) => [s, `[RU] ${s}`]));
  await db.run("INSERT INTO game_translation (id, lang, state, done, total) VALUES ('G', 'ru', 'done', ?, ?)", [text.lineTotal, text.lineTotal]);
  await db.run("INSERT INTO settings (key, value) VALUES ('tl_numbers_v1_ru_G', '1')");
  const key = WH.soft.join('\n');
  assert.strictEqual((await svc.estimate('G', 'ru', 'whole')).messages, 2);
  // Служба теряет жёсткий перенос в теле — реплика не вышла и пошла по строкам (они уже переведены), — и тут нажали «Пауза»
  const base = svc.engines.deepl;
  svc.engines.deepl = async (texts, ...a) => {
    const out = await base(texts, ...a);
    return out.map((x, k) => {
      if (!texts[k].includes('お前がそんな顔をしているなんて')) return x;
      svc.pause('G');
      return 'I never thought you would look like that. "Thank you"';
    });
  };
  await svc.redo('G', null, 'whole');
  await svc.running;
  assert.strictEqual((await svc.status('G')).state, 'paused');
  assert.strictEqual((await db.get("SELECT origin FROM translations WHERE src = ? AND lang = 'ru'", [key])).origin, 'failed');
  assert.deepStrictEqual(JSON.parse((await db.get("SELECT value FROM settings WHERE key = 'tl_run_G'")).value).retry.lines, [key]);
  // «Целыми репликами» ещё раз: эта реплика — своими прежними строками, вторая идёт целиком
  assert.strictEqual((await svc.estimate('G', 'ru', 'whole')).messages, 1);
  calls.length = 0;
  await svc.redo('G', null, 'whole');
  await svc.running;
  assert.ok(calls.flat().every((x) => !x.includes('お前が')), JSON.stringify(calls));
  assert.strictEqual(calls.flat().filter((x) => x.startsWith('あの人が')).length, 1, JSON.stringify(calls));
});

test('перевод: текст — скобка «（» без «）» на строке держит фразу, как 「; лишняя «)» от службы на строке без своей скобки — долой', () => {
  const { messageOf } = require('../src/utils/gametext.js');
  const { polish } = require('../src/utils/polish.js');
  const soft = (lines) => messageOf(lines, () => false)?.body.soft ?? null;
  // Мысли на две строки: первая кончается «♥» или «…» (конец фразы), но скобка не закрыта — одна фраза
  assert.deepStrictEqual(soft(['（今日のケーキ、本当においしかったなぁ♥', 'また明日も焼いてくれるかな……♪）']), [true]);
  assert.deepStrictEqual(soft(['\\N<ピコット>むしゃむしゃ…', '（たしか…あんまり見てなかった…', '　あの夜は、灯りもぼんやりしてたし）']), [false, true], 'строка со скобки — новый пункт, дальше — та же фраза');
  assert.deepStrictEqual(soft(['(I wonder what...', 'that thing is?)']), [true], 'и латинская скобка');
  assert.strictEqual(soft(['（あのね）と言った。', 'それはね']), null, 'скобка закрыта на той же строке');
  assert.strictEqual(soft(['1)　薬草を買う。', '2)　宿に泊まる。']), null, 'закрывающая без открывающей — не скобка');
  assert.deepStrictEqual(soft(['「あの…1)走って薬を取って参りますので…', '　25000\\G程お借りできないでしょうか…」']), [true], 'лишняя «)» кавычку не закрывает');
  // Реплика по строкам: служба закрывает скобку, которой на строке нет, и открывает у строки с одной «）»
  assert.strictEqual(polish('(За мостом начинается северный сад… Там бродят собаки.)', '（この橋の先は北の果樹園……　野犬がうろついてるって', 'ru'),
    '(За мостом начинается северный сад… Там бродят собаки.');
  assert.strictEqual(polish('(Так говорил дядя с переправы.)', '　渡し船のおじさんが言ってたっけ）', 'ru'), 'Так говорил дядя с переправы.)');
  assert.strictEqual(polish('(I think… I wasn’t really looking much…)', '（たしか…あんまり見てなかった…', 'en'), '(I think… I wasn’t really looking much…');
  assert.strictEqual(polish('(Синий столб (большой))', '（青い柱（大）を', 'ru'), '(Синий столб (большой)');
  // Не трогаем: служба потеряла открывающую оригинала (скобка в ответе — своя), скобки оригинала закрыты, закрыть нечего
  assert.strictEqual(polish('Поставь столб (синий)', '（柱（青）を置け', 'ru'), 'Поставь столб (синий)');
  assert.strictEqual(polish('(\\C[4]Доверие: 30\\C[0]) Я починю сарай!', '（\\C[4]ミリアムの信頼度30\\C[0]）小屋を直してやるよ！', 'ru'), '(\\C[4]Доверие: 30\\C[0]) Я починю сарай!');
  assert.strictEqual(polish('(Дальше лес', '（ここから先は森', 'ru'), '(Дальше лес');
});

test('перевод: пол героя — по обращениям к нему других («セイベルお嬢様», «\\N[2]お兄ちゃん»), только когда уверенно; пол из слов — и на подписи, и на полном имени', () => {
  const { notesOf, addressGender } = require('../src/utils/gametext.js');
  const { planRequests } = require('../src/services/translate.js');
  // Copper Field: героиня говорит «だぞ», в базе о поле ни слова, а солдат зовёт её «お嬢様» — DeepL обращался к ней «ты мог… усилил»
  const list = [
    { code: 101, parameters: ['', 0, 0, 2, '兵士'] }, { code: 401, parameters: ['これはセイベルお嬢様！'] },
    { code: 101, parameters: ['', 0, 0, 2, 'セイベル'] }, { code: 401, parameters: ['北門の鍵番だぞ！'] },
    { code: 101, parameters: ['', 0, 0, 2, ''] }, { code: 401, parameters: ['\\N[2]お兄ちゃん、待って！'] },
    { code: 0, parameters: [] },
  ];
  const actors = [null, { id: 1, name: 'セイベル・フォン・オルダン', profile: '町いちばんの北門の鍵番だ！', nickname: '' }, { id: 2, name: 'ユウ', profile: '', nickname: '' },
    { id: 3, name: 'アリス', profile: '', nickname: '' }];
  const n = notesOf([['Map001', { events: [null, { pages: [{ list }] }] }], ['Actors', actors], ['System', { partyMembers: [1] }]]);
  assert.deepStrictEqual([...n.gender].sort(), [['セイベル', 'f'], ['セイベル・フォン・オルダン', 'f'], ['ユウ', 'm']]);
  const say = (src, speaker) => ({ src, note: { kind: 'dialogue', speaker, face: false } });
  assert.strictEqual(planRequests([say('北門の鍵番だぞ！', 'セイベル')], 'ru', new Map(), { game: n }).requests[0].context,
    'Speaker: セイベル (female). Player: female. Fantasy RPG dialogue.');
  // Не уверенно — пола нет: обращения обоих полов, «君» (так зовут и девушку), первая часть имени у двух героев, имя внутри слова
  assert.deepStrictEqual([...addressGender(['アリス姫が来た', 'アリスお兄ちゃん'], ['アリス'])], []);
  assert.deepStrictEqual([...addressGender(['アリス姫が来た', 'アリス君、おはよう'], ['アリス'])], []);
  assert.deepStrictEqual([...addressGender(['ユウ君、おはよう'], ['ユウ'])], []);
  assert.deepStrictEqual([...addressGender(['リナお嬢様'], ['リナ・A', 'リナ・B'])], []);
  assert.deepStrictEqual([...addressGender(['マリアンナ姫'], ['アンナ'])], []);
  assert.deepStrictEqual([...addressGender(['アリス姫', 'アリス君主'], ['アリス'])], [['アリス', 'f']], '«君主» — не обращение');
  // Пол, поставленный в «Словах игры», — главнее обращений: на подписи говорящего («セイベル») и на полном имени героя
  const game = { player: 'セイベル・フォン・オルダン', actors: new Map([['セイベル・フォン・オルダン', '']]), gender: new Map([['セイベル', 'f']]) };
  const bySpeaker = new Map([['セイベル', { text: 'Сэйбл', kind: 'speaker', gender: 'm' }]]);
  assert.match(planRequests([say('だぞ！', '兵士')], 'ru', bySpeaker, { game }).requests[0].context, /Player: male\./);
  const byName = new Map([['セイベル・フォン・オルダン', { text: 'Сэйбл фон Ордан', kind: 'name', gender: 'm' }]]);
  assert.match(planRequests([say('だぞ！', 'セイベル')], 'ru', byName, { game }).requests[0].context, /^Speaker: セイベル \(male\)\. Player: male\./);
});

// --- «Проверка» и окно: звуки — не слипание, latin, имя после обращения и внутри составного ---
test('проверка перевода: строки таблицы звуков — не слипание, «Исправить» не вставляет туда пробелы', () => {
  const { checkGame, glued } = require('../src/utils/tlcheck.js');
  const { soundOf } = require('../src/utils/sounds.js');
  const { messageOf } = require('../src/utils/gametext.js');
  const layout = { mz: false, width: 816, font: 28, padding: 18, face: 168, icon: 36 };
  const breathSrc = 'おっ\\I[2]おおっ\\I[2]';
  const breath = soundOf(breathSrc, 'ru');
  assert.ok(/[а-я]\\I\[2\][а-я]/i.test(breath), `значок между вздохами вплотную, как в оригинале: ${breath}`);
  assert.strictEqual(glued(breath, breathSrc).kind, 'code', 'без таблицы звуков это было бы слипанием');
  assert.strictEqual(glued(breath, breathSrc, [breath]), null);
  // Одна строка, строка с окном имени и строка от службы: служба склеила — это находка, таблица — нет
  const box = `\\n<アリス>${breathSrc}`;
  const slap = 'ぺちッ\\I[1]ぺちッ\\I[1]';
  const body = ['お前がそんな顔をして', 'いるなんて思わなかったよ。', breathSrc];
  assert.ok(messageOf(body, () => false), 'реплика целиком');
  const one = (l) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2] }, { code: 401, indent: 0, parameters: [l] }];
  const files = [['Map001', { events: [null, { pages: [{ list: [...one(breathSrc), ...one(box), ...one(slap), ...wholeMsg(body), { code: 0, indent: 0, parameters: [] }] }] }] }]];
  const key = body.join('\n');
  const dict = new Map([[breathSrc, breath], [box, `\\n<Алиса>${breath}`], [slap, 'Хлоп\\I[1]хлоп\\I[1]'],
    [key, `Не думал, что у тебя будет\nтакое\\C[2]лицо.\n${breath}`]]);
  const found = checkGame(files, dict, () => false, layout);
  assert.deepStrictEqual(found.map((x) => [x.kind, x.src, x.fix]), [
    ['code', slap, 'Хлоп \\I[1]хлоп\\I[1]'],
    ['code', key, `Не думал, что у тебя будет\nтакое \\C[2]лицо.\n${breath}`],
  ], 'в реплике целиком правится слово службы, строка звуков остаётся как есть');
});

test('проверка перевода: latin — слово латиницей в русском переводе, когда в оригинале латиницы нет', () => {
  const { checkTerms } = require('../src/utils/tlcheck.js');
  const dict = new Map([
    ['４の屋台がルミナスコアの時', 'При «Лавке 4» с Luminous Core'],
    ['\\C[3]シンプルかかし\\C[0]を手に入れた！', 'Я приобрел «\\C[3]Simple Kakashi\\C[0]»!'],
    ['ポーションを飲んだ', 'Выпил Potion'],
    ['エリクサーを飲んだ', 'Выпил Elixir'],
    ['ハードモード', 'Режим Hard'],
    ['攻撃力と防御力、経験値', 'ATK и DEF, Exp'],
    ['第三章', 'Глава III'],
    ['\\C[2]アリス\\C[0]が来た', '\\C[2]Алиса\\C[0] пришла'],
    ['\\N<アリス>やあ', '\\N<Alice>Привет'],
    ['ＳＴＲＥＮＧＴＨが上がる', 'Strength растёт'],
    ['HPを回復する', 'Восстанавливает Health'],
  ]);
  const entries = [{ src: 'ポーション', text: 'Potion', kind: 'word', from: 'game' }, { src: 'エリクサー', text: 'Elixir', kind: 'word', from: 'auto' }];
  const packs = [{ id: 'p', terms: [{ ja: 'ハードモード', kind: 'basic', match: 'line', ru: 'Режим Hard' }] }];
  const run = (lang, more = {}) => checkTerms({ strings: [...dict.keys()], dict, entries, lang, packs, ...more }).filter((x) => x.kind === 'latin');
  // Слово игры от человека и слово набора — нарочно; закреплённое голосованием — та же служба, это ошибка. Сокращения игр,
  // римская цифра, коды игры, слово латиницей из оригинала (и полноширинное) — не находки; слово, которого в оригинале нет, — находка
  // и при латинице в оригинале («HP» → «Health»)
  assert.deepStrictEqual(run('ru').map((x) => [x.src, x.found]), [
    ['４の屋台がルミナスコアの時', 'Luminous, Core'],
    ['\\C[3]シンプルかかし\\C[0]を手に入れた！', 'Simple, Kakashi'],
    ['エリクサーを飲んだ', 'Elixir'],
    ['HPを回復する', 'Health'],
  ]);
  assert.deepStrictEqual(run('ru', { packs: [] }).map((x) => x.src).includes('ハードモード'), true, 'без набора «Hard» — находка');
  // У en и de латиница — свои буквы
  assert.deepStrictEqual([run('en').length, run('de').length], [0, 0]);
  // Защищённая строка и строка, собранная из слов, — не проверяются
  assert.strictEqual(run('ru', { guard: (s) => s.startsWith('４'), skip: new Set(['エリクサーを飲んだ', 'HPを回復する']) }).length, 1);
});

test('проверка перевода: latin в сервисе — только машинный перевод', async (t) => {
  const { svc, db, root } = await wordsService(t);
  tlGame(root);
  const text = await svc.gameText('G');
  text.all.push('ルミナスコアの時', 'シンプルかかしを手に入れた！');
  await db.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'ru', 'done')");
  await tr(db, 'ru', [['ルミナスコアの時', 'С Luminous Core']]);
  await tr(db, 'ru', [['シンプルかかしを手に入れた！', 'Получено: Simple Kakashi!']], 'import');
  svc.version++;
  const { counts, issues } = await svc.check('G');
  assert.deepStrictEqual(issues.filter((x) => x.kind === 'latin').map((x) => [x.src, x.found]), [['ルミナスコアの時', 'Luminous, Core']], 'свой перевод (import) — не находка');
  assert.strictEqual(counts.latin, 1);
});

test('проверка перевода: spelling — имя после обращения («миледи Сэйбл») и внутри составного слова', () => {
  const { checkTerms } = require('../src/utils/tlcheck.js');
  // Как у Copper Field: имя «Сэйбел», а составные слова, закреплённые голосованием, пишут его «Сэйбл»
  const entries = [
    { src: 'セイベル・フォン・オルダン', text: 'Сэйбл фон Ордан', kind: 'name', from: 'auto' },
    { src: 'セイベル', text: 'Сэйбел', kind: 'speaker', from: 'auto' },
    { src: 'セイベル人形', text: 'Сэйбл', kind: 'speaker', from: 'auto' },
    { src: 'セイベルの部屋', text: 'Комната Сэйбел', kind: 'place', from: 'auto' },
  ];
  const dict = new Map([
    ['これはセイベル様！私はこの温室を預かる庭師です！', 'Это миледи Сэйбл! Я смотрю за этой оранжереей!'],
    ['「セイベル様！！！！」', '«Миледи Сэйбл!!!!»'],
    ['ミス・セイベル、どうぞ', 'Мисс Сэйбл, прошу'],
    ['セイベル・フォン・オルダンです', 'Я Сэйбл фон Ордан'],
    ['セイベル人形だ', 'Это кукла Сэйбл'],
    ['セイベルの部屋に入った', 'Вошла в комнату Сэйбл'],
    ['セイベル様が来た', 'Пришла миледи Сэйбел'],
  ]);
  const run = (d) => checkTerms({ strings: [...d.keys()], dict: d, entries, lang: 'ru' }).filter((x) => x.kind === 'spelling');
  const sp = run(dict);
  assert.deepStrictEqual(sp.map((x) => [x.src, x.found, x.expected, x.fix]), [
    ['これはセイベル様！私はこの温室を預かる庭師です！', 'Сэйбл', 'Сэйбел', 'Это миледи Сэйбел! Я смотрю за этой оранжереей!'],
    ['「セイベル様！！！！」', 'Сэйбл', 'Сэйбел', '«Миледи Сэйбел!!!!»'],
    ['ミス・セイベル、どうぞ', 'Сэйбл', 'Сэйбел', 'Мисс Сэйбел, прошу'],
    ['セイベル・フォン・オルダンです', 'Сэйбл', 'Сэйбел', 'Я Сэйбел фон Ордан'],
    ['セイベル人形だ', 'Сэйбл', 'Сэйбел', 'Это кукла Сэйбел'],
    ['セイベルの部屋に入った', 'Сэйбл', 'Сэйбел', 'Вошла в комнату Сэйбел'],
  ]);
  // После «Исправить» находок нет: составное слово не спорит со своим именем
  assert.deepStrictEqual(run(new Map(sp.map((x) => [x.src, x.fix]))), []);
  // Другое имя той же строки — не ошибка написания; то же имя в строке без второго имени — ошибка
  const two = [{ src: '虹の村', text: 'Amina', kind: 'name' }, { src: 'アリサ', text: 'Amira', kind: 'name' }];
  const d2 = new Map([['虹の村とアリサが来た', 'Amira and Amira came'], ['虹の村が来た', 'Amira came']]);
  const sp2 = checkTerms({ strings: [...d2.keys()], dict: d2, entries: two, lang: 'en' }).filter((x) => x.kind === 'spelling');
  assert.deepStrictEqual(sp2.map((x) => [x.src, x.word]), [['虹の村が来た', '虹の村']]);
});

test('перевод: запросы DeepL — по четыре сразу, ответы по порядку; не вышедший посреди — снова, соседние не теряются; 429 — вдвое меньше; «Mentioned» — только с полом', async (t) => {
  const { BATCH, planRequests } = require('../src/services/translate.js');
  // О ком речь без пола подсказке ничего не даёт, а запросы дробит: реплики одного говорящего с разными именами — одним запросом
  const words = new Map([['リオ', { text: 'Рио', kind: 'speaker', gender: 'f' }], ['トルム', { text: 'Торум', kind: 'name', gender: 'f' }],
    ['ユウ', { text: 'Ю', kind: 'name', gender: '' }], ['ケン', { text: 'Кен', kind: 'name', gender: '' }]]);
  const say = (src) => ({ src, note: { kind: 'dialogue', speaker: 'リオ', face: true } });
  assert.deepStrictEqual(planRequests([say('ユウはどこ？'), say('ケンが来た。'), say('トルムさんだ。')], 'en', words).requests.map((r) => [r.items.length, r.context]), [
    [2, 'Speaker: Рио (female). Fantasy RPG dialogue.'], [1, 'Speaker: Рио (female). Mentioned: Торум (female). Fantasy RPG dialogue.']]);

  // Десять строк — десять запросов (по строке в запросе): уходят по четыре; второй не дождался ответа (таймаут) — его повтор с тремя
  // следующими; пятый — 429 «слишком часто»: дальше по два. Ответы соседей не теряются и не оплачиваются дважды
  const { svc, db, root } = await queueEnv(t);
  const lines = ['一つ目だ。', '二つ目だ。', '三つ目だ。', '四つ目だ。', '五つ目だ。', '六つ目だ。', '七つ目だ。', '八つ目だ。', '九つ目だ。', '十個目だ。'];
  lineGame(root, { lines });
  const prev = BATCH.deepl.lines;
  BATCH.deepl.lines = 1;
  t.after(() => { BATCH.deepl.lines = prev; });
  const calls = [];
  let flying = 0;
  const fail = new Map([['二つ目だ。', 'timeout'], ['五つ目だ。', 429]]);
  svc.engines = { deepl: async (texts) => {
    flying++;
    calls.push([texts[0], flying]);
    await new Promise((r) => setTimeout(r, 5));
    flying--;
    const status = fail.get(texts[0]);
    fail.delete(texts[0]);
    if (status === 'timeout') throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    if (status) throw Object.assign(new Error(`DeepL ответил ${status}`), { status });
    return Object.assign(texts.map((x) => `[EN] ${x}`), { billed: texts.join('').length });
  } };
  assert.strictEqual(svc.parallel, 4);
  await svc.setLang('G', 'en');
  await svc.running;
  assert.deepStrictEqual(calls.map(([x]) => lines.indexOf(x) + 1), [1, 2, 3, 4, 2, 5, 6, 7, 5, 8, 9, 10], 'по четыре; не вышедший — первым в следующей четвёрке');
  assert.deepStrictEqual(calls.map(([, n]) => n), [1, 2, 3, 4, 1, 2, 3, 4, 1, 2, 1, 2], 'после 429 — по два');
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.failed, st.spent.deepl], ['done', 0, lines.join('').length], 'всё переведено, оплата — один раз');
  const rows = await db.all("SELECT src, text FROM translations WHERE lang = 'en' AND origin = 'machine'");
  assert.deepStrictEqual(rows.map((r) => r.text).sort(), lines.map((x) => `[EN] ${x}`).sort());
});

test('перевод: запрос, что не выходит никогда, — три повтора и стоп, хоть соседи по волне и проходят; не вышедшие — назад по порядку', async (t) => {
  const { BATCH } = require('../src/services/translate.js');
  // Двадцать строк, по строке в запросе. Второй всегда «не дождался ответа», третий — один раз. Счёт повторов не сбрасывают ответы
  // соседей: раньше каждая волна начинала его заново, и запрос шёл с паузой в каждой волне до конца игры
  const { svc, db, root } = await queueEnv(t);
  const nums = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十'];
  const lines = nums.map((n) => `${n}番目の話だ。`);
  lineGame(root, { lines });
  const prev = BATCH.deepl.lines;
  BATCH.deepl.lines = 1;
  t.after(() => { BATCH.deepl.lines = prev; clearTimeout(svc.resumeTimers.get('G')); });
  svc.resumeMs = 60000;
  const calls = [];
  let once = true;
  svc.engines = { deepl: async (texts) => {
    calls.push(lines.indexOf(texts[0]) + 1);
    await new Promise((r) => setTimeout(r, 2));
    if (texts[0] === lines[1] || (texts[0] === lines[2] && once && !(once = false))) {
      throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    }
    return Object.assign(texts.map((x) => `[EN] ${x}`), { billed: texts.join('').length });
  } };
  await svc.setLang('G', 'en');
  await svc.running;
  assert.deepStrictEqual(calls, [1, 2, 3, 4, 2, 3, 5, 6, 2, 7, 8, 9, 2, 10, 11, 12], 'второй и третий — назад первыми, по порядку; второй — сразу и после трёх пауз');
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.error], ['error', 'timeout']);
  const done = [1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((k) => lines[k - 1]);
  const rows = await db.all("SELECT src FROM translations WHERE lang = 'en' AND origin = 'machine'");
  assert.deepStrictEqual(rows.map((r) => r.src).sort(), [...done].sort(), 'ответы соседей записаны, до стопа');
  assert.strictEqual(st.spent.deepl, done.join('').length, 'оплачено только то, что вышло');
});

test('перевод: звуки — повтор буквы, что есть уже в оригинале («Hyaaaaaaah!!»), — не цикл: английский возглас переводится; полуширинная «ｰ» сжимается', async (t) => {
  const { looped, preclean } = require('../src/utils/sounds.js');
  // Повтор от шести раз в оригинале — ответ с тем же повтором честный; судим только по ширине
  assert.deepStrictEqual([looped('Hyaaaaaaah!!', 'Хьяаааааах!!'), looped('Wheeeeeeeee!', 'Уиииииии!'), looped('aaaaaaaaaaaaaaaaaa', 'аааааааааааааааааа')], [false, false, false]);
  assert.strictEqual(looped('Hyaaaaaaah!!', `Хья${'а'.repeat(60)}х!!`), true, 'в разы шире оригинала — цикл');
  assert.strictEqual(looped('ちゅるるるるる', `Чу${'-ру'.repeat(50)}`), true, 'у каны повтор сжат до отправки — цикл как раньше');
  // Готовый перевод прежней версии (повтор каны не сжимался): «は» девять раз — «Ха» восемь раз честно; ширина — против оригинала как есть
  assert.strictEqual(looped('ははははははははは\\I[1]', 'Ха-ха-ха-ха-ха-ха-ха-ха\\I[1]'), false);
  assert.strictEqual(looped('ちゅるるるるるるるるるる', `Чу${'-ру'.repeat(280)}`), true);
  assert.strictEqual(preclean('ｷﾀｰｰｰｰｰｰｰ!!'), 'ｷﾀｰｰ!!');
  // Прогон: английская строка японской игры получает перевод, а не отметку «не вышло»
  const { svc, db } = await tqEnv(t, { lines: ['こんにちは。', 'Hyaaaaaaah!!'] });
  const ru = { 'こんにちは。': 'Привет.', 'Hyaaaaaaah!!': 'Хьяаааааах!!' };
  svc.engines = { deepl: async (texts) => texts.map((x) => ru[x] ?? `[RU] ${x}`) };
  svc.glossaries = { create: async () => 'g1', remove: async () => {} };
  await db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  await svc.translateGame('G', 'ru');
  const row = await db.get("SELECT text, origin FROM translations WHERE src = 'Hyaaaaaaah!!' AND lang = 'ru'");
  assert.deepStrictEqual([row.text, row.origin], ['Хьяаааааах!!', 'machine']);
});

test('перевод: звуки — настоящие слова с протяжкой (はいいい, おいしーー, いっぱーい, ヤッタヤッタ, кашель えほっ) — службе; え, あ, へ, えい, う～ん — междометием', () => {
  const { isSoundLine, soundOf } = require('../src/utils/sounds.js');
  // Слова, сказанные с протяжкой или подряд, — не звук: буквами выходило «Хаи-и», «Оишиии», «Эхо-эхо» (кашель)
  const words = ['はいいいい！！', 'は、はぃいい', 'おいしーーー！！！', '「うーん…おいしい…♪」', 'ちょうだいいいい！！', 'いっぱーい♪', 'やったーー！！', 'がんばるぞぉおおっ！！♪♪',
    'ヤッタヤッタヤッタッ！！♪♪」', 'いいじゃん', 'すごーい……ッ♪♪♪', '「えほっえほっ……', 'あれぇ？', 'いえーーい！！', 'ええい！', 'ふ～ん', 'ううん'];
  for (const l of words) assert.strictEqual(isSoundLine(l), false, l);
  // Вздохи из тех же гласных — звук, как были: слово и любые гласные после него — не слово
  for (const l of ['おおお…？ええおおあ…', 'あっ♪', 'んっ…', 'あ、ああああああ！', 'う～ん…']) assert.strictEqual(isSoundLine(l), true, l);
  // Одна гласная и короткие междометия — словом: по-английски буквами они читались «E?», «A», «He?»; «えい» — «Эй», а не «Эи»
  const say = (l) => ['ru', 'en', 'de'].map((g) => soundOf(l, g));
  assert.deepStrictEqual(say('え？'), ['Э?', 'Eh?', 'Eh?']);
  assert.deepStrictEqual(say('あ…'), ['А…', 'Ah…', 'Ah…']);
  assert.deepStrictEqual(say('へ？'), ['Хе?', 'Huh?', 'Hä?']);
  assert.deepStrictEqual(say('えい！'), ['Эй!', 'Hey!', 'Hey!']);
  assert.deepStrictEqual(say('う～ん…'), ['Хм…', 'Hmm…', 'Hmm…'], 'волна перед «ん» — протяжка, а не «У~ м»');
  assert.deepStrictEqual(say('あ、ああああああ！'), ['А, а-а!', 'Ah, aa!', 'Ah, aa!']);
  assert.deepStrictEqual(say('ぉ♪'), ['О♪', 'Oh♪', 'Oh♪'], 'маленькая гласная — как большая');
  // Выдох с «っ» — по-прежнему по слогам
  assert.deepStrictEqual([soundOf('あっ♪', 'en'), soundOf('えっ？', 'ru'), soundOf('えっ？', 'en')], ['Ah♪', 'Э?', 'Eh?']);
});

test('перевод: звуки — готовый перевод службы таблица не перебивает, только зацикленный или японский; свой прежний ответ таблицы — обновляется', async (t) => {
  const { soundOf } = require('../src/utils/sounds.js');
  const { svc, db } = await tqEnv(t, { lines: ['あっ♪', 'え？', 'ちゅるるるるる', 'んっ…', 'えい！', 'はぁ…'] });
  // Готовая английская игра (Amina en): DeepL дал «Ahh♪» и «What?»; один ответ зациклился, в другом остался японский
  await tr(db, 'en', [['あっ♪', 'Ahh♪'], ['え？', 'What?'], ['ちゅるるるるる', `Chu${'-ru'.repeat(80)}`], ['んっ…', 'んっ…']]);
  // Ответ своей таблицы прошлой версии (engine local) — не перевод службы: новая таблица его заменяет
  await db.run("INSERT INTO translations (src, lang, text, engine, origin, at) VALUES ('えい！', 'en', 'Ei!', 'local', 'machine', 1)");
  const dict = await svc.dictionary('G', 'en', { fresh: true });
  assert.deepStrictEqual(['あっ♪', 'え？', 'ちゅるるるるる', 'んっ…', 'えい！', 'はぁ…'].map((s) => dict.get(s)),
    ['Ahh♪', 'What?', soundOf('ちゅるるるるる', 'en'), soundOf('んっ…', 'en'), 'Hey!', soundOf('はぁ…', 'en')]);
  assert.ok(!(await svc.builtOf('G', 'en')).has('あっ♪'), 'перевод службы — не «собран из слов»');
});

test('перевод: слова — код лица в подписи («ピップ\\F[qpp06]») не режется пополам: такая строка не собирается из слова, кусок с половиной кода — не слово игры', () => {
  const { compose, candidatesOf } = require('../src/utils/terms.js');
  // Слово с половиной кода лица (так его собрал прежний разбор) и само имя: подпись не собирается — её переведёт служба, код цел
  const find = (w) => ({ 'ピップ': 'Pip', 'ピップ\\F[qpp': 'Пип \\F [tpp' })[w];
  assert.strictEqual(compose('ピップ\\F[qpp06]', find), null);
  assert.strictEqual(compose('マルタ\\FH[ON]\\F[mr05]', find), null);
  // Украшения как раньше: цвет, скобки, число
  assert.deepStrictEqual([compose('\\C[3]ピップ\\C[0]', find), compose('【ピップ】3', find)], ['\\C[3]Pip\\C[0]', '【Pip】3']);
  // Разбор слов игры: повторяющееся ядро с половиной кода не берётся, обычное — берётся
  const strings = ['ピップ\\F[qpp06]', 'ピップ\\F[qpp07]', 'ピップ\\F[qpp08]', '\\C[3]薬草\\C[0]1', '\\C[3]薬草\\C[0]2', '【薬草】3'];
  const words = candidatesOf([], { strings }).map((c) => c.src);
  assert.ok(words.includes('薬草') && !words.some((w) => w.includes('\\')), JSON.stringify(words));
});

test('перевод: звуки — счётное слово снимается только в конце строки или перед знаком: «ガラス４個　木彫りの笛２つ» не трогаем', () => {
  const { preclean } = require('../src/utils/sounds.js');
  // Перед пробелом и следующим предметом 個 — часть списка: без него DeepL читал «４» номером («стекло № 4»)
  assert.strictEqual(preclean('輝くガラス４個　木彫りの笛２つ'), '輝くガラス４個　木彫りの笛２つ');
  assert.strictEqual(preclean('りんご３個 みかん２個'), 'りんご３個 みかん２');
  // В конце, перед знаком и перед кодом в конце — как раньше
  assert.deepStrictEqual(['集めた数：\\V[215]匹', '薬草を３枚、毒消しを2個。', '薬草×３個\\C[0]', '３個 ', '残り５回！'].map(preclean),
    ['集めた数：\\V[215]', '薬草を３、毒消しを2。', '薬草×３\\C[0]', '３ ', '残り５！']);
});

test('перевод: текст — 『 внутри открытой 「 — цитата в цитате, фраза идёт дальше; новая 「 и 『 без открытой кавычки — новый пункт', () => {
  const { messageOf } = require('../src/utils/gametext.js');
  const soft = (lines) => messageOf(lines, () => false)?.body.soft ?? null;
  // Storm Wharf: по строкам DeepL открывал на второй строке свою «» и писал «Говорил» с большой буквы
  assert.deepStrictEqual(soft(['「ピップさんは……、', '『朝に焼くパンは最高』と言っていました」']), [true]);
  assert.deepStrictEqual(soft(['（あいつの言った', '『また明日』って何だろう…）']), [true], 'в скобке мыслей — так же');
  assert.strictEqual(soft(['「あのね…', '「それはね」']), null, 'новая 「 — новый пункт');
  assert.strictEqual(soft(['あのねあのねあのねあのねあのね', '『本』を返して']), null, '『 без открытой кавычки — новый пункт');
});

test('перевод: чистка — точка или запятая в начале строки — в конец прошлой; многоточие и строка оригинала со знака — как есть', () => {
  const { polish } = require('../src/utils/polish.js');
  const src = '銀月亭でも出されているお茶\n落ち着いた味で旅の疲れを癒してくれる';
  // С подсказкой описаний DeepL ставил точку после метки строки (Storm_Wharf-28)
  assert.strictEqual(polish('Чай, который подают и в «Гингэцу-тей»\n. Его вкус снимает усталость.', src, 'ru', new Map()),
    'Чай, который подают и в «Гингэцу-тей».\nЕго вкус снимает усталость.');
  assert.strictEqual(polish('Incense used at the Mugen Inn\n, its calm scent soothes you.', src, 'en', new Map()), 'Incense used at the Mugen Inn,\nits calm scent soothes you.');
  assert.strictEqual(polish('Он сказал.\n! Хватит.', src, 'ru', new Map()), 'Он сказал.\nХватит.', 'знак уже есть — лишний долой');
  for (const t of ['Он сказал\n...и ушёл.', 'Цена\n.5 золота']) assert.strictEqual(polish(t, src, 'ru', new Map()), t);
  assert.strictEqual(polish('Первая\n. вторая', '一行目\n。二行目', 'ru', new Map()), 'Первая\n. вторая', 'оригинал сам начинает строку знаком');
  assert.strictEqual(polish('Что?\n?? Кто там?', '何？\n???誰だ', 'ru', new Map()), 'Что?\n?? Кто там?', 'и ASCII-знаками');
});

test('перевод: слова — готовая игра: слово из одной буквы («種：…») по подписи не закрепляется, подпись из двух букв — как раньше', async (t) => {
  const { svc, db, root } = await wordsService(t);
  tlGame(root);
  const text = await svc.gameText('G');
  // Copper Field: «種：霜かぶ ×3» — «Семена: …»; подпись «Сорт» закрепилась бы словом и перебила все такие строки
  const old = [['種：霜かぶ ×\\V[136]', 'Сорт: Морозная репа ×\\V[136]'], ['種：星の大麦 ×\\V[129]', 'Семена: Звёздный ячмень ×\\V[129]'],
    ['種：月にんじん ×\\V[128]', 'Сорт: Лунная морковь ×\\V[128]'], ['村長：やあ！', 'Староста: Привет!'], ['村長：元気か？', 'Староста: Как дела?']];
  text.all.push(...old.map(([s]) => s));
  text.terms = [{ src: '種', kind: 'speaker' }, { src: '村長', kind: 'speaker' }];
  await db.run("INSERT INTO game_translation (id, lang, state, done, total) VALUES ('G', 'ru', 'done', 1, 1)");
  await tr(db, 'ru', old);
  svc.version++;
  assert.strictEqual(await svc.words.seed('G', 'ru', text, await svc.dictionary('G', 'ru', { fresh: true })), 1);
  const pins = Object.fromEntries((await db.all("SELECT src, text FROM terms WHERE game = 'G'")).map((r) => [r.src, r.text]));
  assert.deepStrictEqual(pins, { '村長': 'Староста' });
  svc.version++;
  const after = await svc.dictionary('G', 'ru', { fresh: true });
  assert.strictEqual(after.get('種：星の大麦 ×\\V[129]'), 'Семена: Звёздный ячмень ×\\V[129]', 'строка — как была');
});

test('перевод: текст — латиница: строка без конца фразы, а следующая со строчной буквы (или первая кончается запятой) — одна фраза и на коротких строках', () => {
  const { messageOf } = require('../src/utils/gametext.js');
  const soft = (lines) => messageOf(lines, () => false)?.body.soft ?? null;
  // Fallow Hearth (Map005): английский перевод рвёт строки по ширине японского окна; по строкам DeepL дал «Мы обменяем любые / вы нашли в»
  assert.deepStrictEqual(soft(['\\n<両替屋>This is the money changer.', "We'll swap any", 'coins or trinkets', 'you picked up in']), [false, true, true]);
  assert.deepStrictEqual(soft(["I'm sorry,", 'but could you go to the basement?']), [true], 'запятая');
  assert.deepStrictEqual(soft(['Well,', 'I think so.']), [true], 'запятая и заглавная');
  assert.deepStrictEqual(soft(['\\C[2]Kain\\C[0] said', 'nothing at all.']), [true], 'цвет посреди фразы');
  assert.deepStrictEqual(soft(['Level 5', 'and above can enter.']), [true], 'цифра в конце строки');
  // Сознательно: список со строчной буквы или через запятую тоже склеится и встанет на экране одной фразой, а не пунктами.
  // В случайных склейках из многих игр таких списков не было, все — продолжение фразы
  assert.deepStrictEqual(soft(['apple', 'banana']), [true], 'список со строчной');
  assert.deepStrictEqual(soft(['Apples,', 'Oranges']), [true], 'список через запятую');
  // По строкам, как было: список и подпись (с заглавной), после конца фразы, короткие японские строки
  assert.strictEqual(soft(['Attack 30', 'Defense 20']), null, 'список');
  assert.strictEqual(soft(['Shiori Kanzaki', 'Hello there.']), null, 'подпись');
  assert.strictEqual(soft(['Done.', 'next time then']), null, 'после точки');
  assert.strictEqual(soft(['Wait...', 'what?']), null, 'после многоточия');
  assert.strictEqual(soft(['あのね', 'それはね']), null, 'японские — по прежнему правилу');
});

test('перевод: запрос — английская реплика с японским окном имени — без глоссария (source_lang JA для английского текста), японская — с ним', () => {
  const { planRequests } = require('../src/services/translate.js');
  const plan = planRequests([{ src: '\\n<両替屋>This is the money changer.' }, { src: '\\n<両替屋>ここは両替屋だ。' }], 'ru', new Map(), { glossary: true });
  assert.deepStrictEqual(plan.requests.map((r) => [r.items.map((x) => x.src), r.glossary]),
    [[['\\n<両替屋>This is the money changer.'], false], [['\\n<両替屋>ここは両替屋だ。'], true]]);
});

test('перевод: фраза через два окна — пары окон: тот же говорящий, латиница без конца фразы, следующее окно со строчной; что не пара', () => {
  const { joinsOf, joinParts } = require('../src/utils/gametext.js');
  const SHOP = ['\\n<両替屋>This is the money changer.', "We'll swap any", 'coins or trinkets', 'you picked up in'];
  const pairs = (list, isUnit = () => false) => {
    const out = [];
    joinsOf('Map001', { events: [null, { pages: [{ list: [...list, { code: 0, parameters: [] }] }] }] }, () => false, isUnit, (j) => out.push(j));
    return out;
  };
  const shop = SHOP.join('\n');
  // Fallow Hearth (Map005): окно 1 — тело-единица (один ключ), окно 2 — строка; граница окон мягкая
  const [j] = pairs([...wholeMsg(SHOP), ...wholeMsg(['markets into Silver.'])], (k) => k === shop);
  assert.deepStrictEqual([j.keys, j.counts, j.soft], [[shop, 'markets into Silver.'], [4, 1], [false, true, true, true]]);
  assert.deepStrictEqual(pairs([...wholeMsg(['Hello there, you found']), ...wholeMsg(['the key!'])])[0].keys, ['Hello there, you found', 'the key!'], 'окна-строки');
  // Лицо — часть говорящего: то же лицо — пара, другое лицо или другая картинка того же файла — нет
  const faced = (lines, face, index = 0) => [{ code: 101, indent: 0, parameters: [face, index, 0, 2, ''] }, ...lines.map((l) => ({ code: 401, indent: 0, parameters: [l] }))];
  assert.strictEqual(pairs([...faced(['You found it'], 'Actor1', 2), ...faced(['and then?'], 'Actor1', 2)]).length, 1);
  // Подпись говорящего своей строкой («【Kain】») — в ключи пары не входит: у неё свой перевод. Та же подпись — пара; у второго окна
  // подписи нет — тот же говорящий продолжает
  assert.deepStrictEqual(pairs([...wholeMsg(['【Kain】', 'You found it and']), ...wholeMsg(['【Kain】', 'the key!'])]).map((p) => p.keys), [['You found it and', 'the key!']]);
  assert.strictEqual(pairs([...wholeMsg(['【Kain】', 'You found it and']), ...wholeMsg(['the key!'])]).length, 1);
  // Не пара: конец фразы, заглавная, другой говорящий, подпись или лицо, команда между окнами (ожидание, выбор, картинка), японское,
  // код на шве (окно имени, \\pop, цвет)
  const none = [
    [...wholeMsg(['【Kain】', 'You found it and']), ...wholeMsg(['【Lise】', 'the key!'])],
    [...wholeMsg(['You found it and']), ...wholeMsg(['【Lise】', 'the key!'])],
    [...wholeMsg(['You found it']), { code: 102, indent: 0, parameters: [['Yes', 'No'], 1, 0, 2, 0] }, { code: 402, indent: 0, parameters: [0, 'Yes'] },
      ...wholeMsg(['and then?']).map((c) => ({ ...c, indent: 1 })), { code: 0, indent: 1, parameters: [] }, { code: 404, indent: 0, parameters: [] }],
    [...wholeMsg(['You found it']), { code: 231, indent: 0, parameters: [1, 'cg01', 0, 0, 0, 0, 100, 100, 255, 0] }, ...wholeMsg(['and then?'])],
    [...wholeMsg(['You found it.']), ...wholeMsg(['and then?'])],
    [...wholeMsg(['You found it']), ...wholeMsg(['Then what?'])],
    [...wholeMsg(['You found it'], 'Kain'), ...wholeMsg(['and then?'], 'Lise')],
    [...faced(['You found it'], 'Actor1'), ...faced(['and then?'], 'Actor2')],
    [...faced(['You found it'], 'Actor1', 0), ...faced(['and then?'], 'Actor1', 3)],
    [...wholeMsg(['You found it']), { code: 230, parameters: [30] }, ...wholeMsg(['and then?'])],
    [...wholeMsg(['あのねあのねあのねあのね、']), ...wholeMsg(['それはね'])],
    [...wholeMsg(['\\n<Kain>You found']), ...wholeMsg(['\\n<Kain>the key'])],
    [...wholeMsg(['\\pop[13]They say he lived,']), ...wholeMsg(['\\pop[13]but I wonder.'])],
    [...wholeMsg(['You found \\C[2]it\\C[0]']), ...wholeMsg(['and then?'])],
  ];
  for (const list of none) assert.deepStrictEqual(pairs(list), [], JSON.stringify(list.map((c) => c.parameters[0])));
  // Окно — не больше чем в одной паре: из трёх окон подряд — одна пара
  assert.strictEqual(pairs([...wholeMsg(['one and']), ...wholeMsg(['two and']), ...wholeMsg(['three.'])]).length, 1);
  // Ответ — по ключам окон; пустой кусок окна — null
  assert.deepStrictEqual(joinParts('a\nb\nc\nd\ne', j), ['a\nb\nc\nd', 'e']);
  assert.strictEqual(joinParts('a\nb\nc\nd\n', j), null);
  assert.strictEqual(joinParts('a\nb', j), null);
});

test('перевод: фраза через два окна — уходит службе одним куском, перевод ложится под ключи окон; второе окно без FLOW в конце первого; не вышла — окна по одному', async (t) => {
  const { FLOW } = require('../src/utils/gametext.js');
  const SHOP = ['This is the money changer.', "We'll swap any", 'coins or trinkets', 'you picked up in'];
  const { svc, db, calls, data } = await wholeService(t, [...wholeMsg(SHOP), ...wholeMsg(['markets into Silver.'])]);
  const RU = 'Это обменный пункт.<x i="0"/>Мы обменяем любые предметы или снаряжение, которые вы найдёте в подземельях, на золото.';
  const plain = svc.engines.deepl;
  svc.engines.deepl = async (texts, ...rest) => (texts.some((x) => x.includes('money changer')) ? (calls.push(texts), texts.map((x) => (x.includes('money changer') ? RU : `[EN] ${x}`))) : plain(texts, ...rest));
  await db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  const text = await svc.gameText('G');
  const key = SHOP.join('\n');
  assert.deepStrictEqual([...text.joins.values()].map((j) => j.keys), [[key, 'markets into Silver.']]);
  const est = await svc.estimate('G', 'ru');
  await svc.translateGame('G', 'ru');
  const sent = calls.flat();
  assert.deepStrictEqual(sent.filter((x) => x.includes('changer') || x.includes('markets')), ['This is the money changer.<x i="0"/>We\'ll swap any coins or trinkets you picked up in markets into Silver.'], 'одним куском');
  const row = async (s) => (await db.get('SELECT text FROM translations WHERE src = ? AND lang = ?', [s, 'ru']))?.text;
  const a = await row(key);
  const b = await row('markets into Silver.');
  assert.strictEqual(a.split('\n').length, 4);
  assert.strictEqual(a.split('\n')[0], 'Это обменный пункт.');
  assert.ok(b && b.trim(), 'второе окно получило свой кусок');
  assert.strictEqual(`${a.split('\n').slice(1).join(' ')} ${b}`, 'Мы обменяем любые предметы или снаряжение, которые вы найдёте в подземельях, на золото.');
  assert.ok(!(await row(`${key}\u0000markets into Silver.`)), 'ключа пары в базе нет');
  const st = await svc.status('G');
  assert.deepStrictEqual([st.state, st.done], ['done', text.lineTotal]);
  assert.strictEqual((await svc.estimate('G', 'ru')).chars, 0, 'платить нечем');
  assert.ok(est.chars > 0);
  // Показ: окно 1 — куски с FLOW внутри окна, последняя строка окна — без FLOW; окно 2 — свой кусок
  const raw = fs.readFileSync(path.join(data, 'Map002.json'));
  const lines = wholeLists(JSON.parse(await svc.overlay('G', 'Map002', raw))).filter((c) => c.code === 401).map((c) => c.parameters[0]);
  const at = lines.indexOf('Это обменный пункт.');
  assert.ok(at >= 0, JSON.stringify(lines));
  assert.ok(lines[at + 1].endsWith(FLOW) && lines[at + 2].endsWith(FLOW) && !lines[at + 3].endsWith(FLOW), JSON.stringify(lines.slice(at)));
  assert.strictEqual(lines[at + 4], b);
});

test('перевод: фраза через два окна — ответ без метки (не делится) — окна уходят по одному, отметки на паре нет', async (t) => {
  const SHOP = ['This is the money changer.', "We'll swap any", 'coins or trinkets', 'you picked up in'];
  const { svc, db, calls } = await wholeService(t, [...wholeMsg(SHOP), ...wholeMsg(['markets into Silver.'])]);
  const plain = svc.engines.deepl;
  svc.engines.deepl = async (texts, ...rest) => (texts.some((x) => x.includes('markets into Silver.') && x.includes('changer')) ? (calls.push(texts), texts.map(() => 'Сломано')) : plain(texts, ...rest));
  await db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  await svc.translateGame('G', 'ru');
  const sent = calls.flat();
  assert.strictEqual(sent.filter((x) => x.includes('changer') && x.includes('markets')).length, 1, 'пара — один раз');
  assert.ok(sent.includes('markets into Silver.') && sent.some((x) => x.startsWith('This is the money changer.') && !x.includes('markets')), JSON.stringify(sent));
  const rows = await db.all("SELECT src, origin FROM translations WHERE lang = 'ru' AND (src LIKE '%changer%' OR src LIKE 'markets%')");
  assert.deepStrictEqual(rows.map((r) => r.origin).sort(), ['machine', 'machine'], JSON.stringify(rows));
  const st = await svc.status('G');
  assert.strictEqual(st.state, 'done');
});

test('перевод: фраза через два окна — пара не вышла, и тут «Пауза»: продолжение шлёт окна по одному, пару второй раз не оплачивает', async (t) => {
  const SHOP = ['This is the money changer.', "We'll swap any", 'coins or trinkets', 'you picked up in'];
  const { svc, db, calls } = await wholeService(t, [...wholeMsg(SHOP), ...wholeMsg(['markets into Silver.'])]);
  svc.parallel = 1;                                 // по одному: «Пауза» после пары — окна ещё не ушли
  const plain = svc.engines.deepl;
  const pair = (x) => x.includes('changer') && x.includes('markets');
  svc.engines.deepl = async (texts, ...rest) => {
    if (!texts.some(pair)) return plain(texts, ...rest);
    calls.push(texts);
    svc.pause('G');
    return texts.map(() => 'Сломано');
  };
  await db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  await svc.translateGame('G', 'ru');
  assert.strictEqual((await svc.status('G')).state, 'paused');
  const key = `${SHOP.join('\n')}\u0000markets into Silver.`;
  assert.ok(JSON.parse((await db.get("SELECT value FROM settings WHERE key = 'tl_run_G'")).value).retry.lines.includes(key), 'пара, что пошла по окнам, — в итоге прогона');
  calls.length = 0;
  await svc.translateGame('G', 'ru');
  const sent = calls.flat();
  assert.ok(!sent.some(pair), JSON.stringify(sent));
  assert.ok(sent.includes('markets into Silver.') && sent.some((x) => x.startsWith('This is the money changer.')), JSON.stringify(sent));
  assert.strictEqual((await svc.status('G')).state, 'done');
});

test('перевод: фраза через два окна — с подписью говорящего («【Kain】»): подпись своей строкой, пара — одним куском с подсказкой говорящего', async (t) => {
  const { FLOW } = require('../src/utils/gametext.js');
  const A = 'Hello there, you found';
  const B = 'the key in the old well.';
  const { svc, db, data } = await wholeService(t, [...wholeMsg(['【Kain】', A]), ...wholeMsg(['【Kain】', B])]);
  const sent = [];
  const plain = svc.engines.deepl;
  svc.engines.deepl = async (texts, lang, key, opts) => { sent.push(...texts.map((x) => [x, opts?.context || ''])); return plain(texts, lang, key, opts); };
  await db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  assert.deepStrictEqual([...(await svc.gameText('G')).joins.values()].map((j) => j.keys), [[A, B]]);
  await svc.translateGame('G', 'ru');
  const piece = sent.filter(([x]) => /Hello|old well/.test(x));
  assert.deepStrictEqual(piece.map(([x]) => x), [`${A} ${B}`], 'одним куском, без подписей');
  // Говорящий — имя из подписи (своим переводом: служба тут — заглушка «[EN] …»)
  assert.ok(/Speaker: [^.]*Kain\./.test(piece[0][1]) && !piece[0][1].includes('Message:'), piece[0][1]);
  const row = async (s) => (await db.get('SELECT text FROM translations WHERE src = ? AND lang = ?', [s, 'ru']))?.text;
  assert.strictEqual(`${await row(A)} ${await row(B)}`, `[EN] ${A} ${B}`);
  // На экране: подпись — своим переводом (здесь собрана из слова игры «Kain»), под ней — кусок своего окна
  const lines = wholeLists(JSON.parse(await svc.overlay('G', 'Map002', fs.readFileSync(path.join(data, 'Map002.json'))))).filter((c) => c.code === 401).map((c) => c.parameters[0].replace(FLOW, ''));
  const [l1, a, l2, b] = lines.slice(-4);
  assert.ok(l1 === l2 && /^【.*Kain】$/.test(l1), JSON.stringify(lines));
  assert.deepStrictEqual([a, b], [await row(A), await row(B)]);
  assert.strictEqual((await svc.status('G')).state, 'done');
});

test('перевод: игра, начатая репликами целиком (tl_whole), с прежними записями коротких английских строк по одной: тело теперь единица — в цене одна реплика, на экране до перевода прежние строки', async (t) => {
  // Правило латиницы (gametext, latinFlow): у Fallow Hearth такие тела переводились обрывками по строкам. Отметка tl_whole —
  // строки чужих записей реплику «готовой» не делают (legacyOn): тело переведётся целиком один раз, а до того экран — прежний
  const { needsService } = require('../src/services/translate.js');
  const { FLOW } = require('../src/utils/gametext.js');
  const BODY = ["We'll swap any", 'coins or trinkets'];
  const { svc, db, data, calls } = await wholeService(t, wholeMsg(BODY));
  const text = await svc.gameText('G');
  const key = BODY.join('\n');
  assert.ok(text.units.has(key));
  const old = [...text.all.filter((s) => !text.units.has(s)), ...text.covered].filter((s) => needsService(s, text.source));
  await tr(db, 'ru', [...old.map((s) => [s, `[RU] ${s}`]), ...[...text.units.keys()].filter((k) => k !== key).map((k) => [k, k.split('\n').map((l) => `[RU] ${l}`).join('\n')])]);
  await db.run("INSERT INTO game_translation (id, lang, state, done, total) VALUES ('G', 'ru', 'done', ?, ?)", [text.lineTotal, text.lineTotal]);
  await db.run("INSERT INTO settings (key, value) VALUES ('tl_numbers_v1_ru_G', '1'), ('tl_whole_ru_G', '1')");
  const shown = async () => wholeLists(JSON.parse(await svc.overlay('G', 'Map002', fs.readFileSync(path.join(data, 'Map002.json'))))).filter((c) => c.code === 401).map((c) => c.parameters[0].replace(FLOW, '')).slice(-2);
  assert.deepStrictEqual(await shown(), BODY.map((l) => `[RU] ${l}`), 'до перевода — прежние строки');
  const est = await svc.estimate('G', 'ru');
  assert.deepStrictEqual([est.todo, est.messages, est.chars], [2, 1, BODY.join(' ').length], JSON.stringify(est));
  await svc.translateGame('G', 'ru');
  assert.deepStrictEqual(calls.flat(), [BODY.join(' ')], 'только это тело, один раз');
  assert.strictEqual((await shown()).join(' '), `[EN] ${BODY.join(' ')}`);
  assert.strictEqual((await db.get('SELECT text FROM translations WHERE src = ? AND lang = ?', [BODY[0], 'ru'])).text, `[RU] ${BODY[0]}`, 'записи строк целы');
  assert.strictEqual((await svc.estimate('G', 'ru')).chars, 0);
});

test('перевод: фраза через два окна — переведённое окно второй раз не платится: запись одного окна (и тела под прежним ключом) — другое идёт одно; на экране оба', async (t) => {
  const { FLOW } = require('../src/utils/gametext.js');
  const SHOP = ['This is the money changer.', "We'll swap any", 'coins or trinkets', 'you picked up in'];
  const HERB = ['I pay well for herbs that', 'grow by the river and'];
  const INN = ['This is the inn.', 'Rest here if you'];          // без мягких границ: единица только с записью под ключом тела (прежние версии)
  const SMITH = ['This is the smithy.', 'We repair what you'];    // без мягких границ и без записи: в паре — строки окна по одной
  const { svc, db, calls, data } = await wholeService(t, [
    ...wholeMsg(SHOP), ...wholeMsg(['markets into Silver.']),
    ...wholeMsg(HERB), ...wholeMsg(['the lake to the east.']),
    ...wholeMsg(INN), ...wholeMsg(['need to recover.']),
    ...wholeMsg(SMITH), ...wholeMsg(['break in battle.']),
  ]);
  await db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  await tr(db, 'ru', [
    [SHOP.join('\n'), 'Это обменный пункт.\nМы обменяем\nлюбые предметы,\nчто вы найдёте'],
    ['the lake to the east.', 'у озера к востоку.'],
    [INN.join('\n'), 'Это гостиница.\nОтдохните, если'],
  ]);
  const text = await svc.gameText('G');
  assert.deepStrictEqual([...text.joins.values()].map((j) => j.keys), [
    [SHOP.join('\n'), 'markets into Silver.'], [HERB.join('\n'), 'the lake to the east.'], [INN.join('\n'), 'need to recover.'], [...SMITH, 'break in battle.'],
  ], 'пары — по ключам, под которыми лежат записи');
  await svc.translateGame('G', 'ru');
  const sent = calls.flat().filter((x) => /changer|markets|herbs|lake|inn\.|recover|smithy|battle/.test(x));
  assert.deepStrictEqual(sent, [
    'markets into Silver.', 'I pay well for herbs that grow by the river and', 'need to recover.', 'This is the smithy.<x i="0"/>We repair what you break in battle.',
  ], 'окно с записью не уходит, другое — одно; пара без записей — одним куском');
  const row = async (s) => (await db.get('SELECT text FROM translations WHERE src = ? AND lang = ?', [s, 'ru']))?.text;
  assert.deepStrictEqual([await row(SHOP.join('\n')), await row('the lake to the east.'), await row(INN.join('\n'))],
    ['Это обменный пункт.\nМы обменяем\nлюбые предметы,\nчто вы найдёте', 'у озера к востоку.', 'Это гостиница.\nОтдохните, если'], 'прежние записи целы');
  assert.strictEqual(await row('This is the smithy.'), '[EN] This is the smithy.');
  assert.strictEqual(`${await row('We repair what you')} ${await row('break in battle.')}`, 'We repair what you break in battle.', 'строки окна в паре — каждая под своим ключом, рез у пробела');
  assert.strictEqual((await svc.status('G')).state, 'done');
  assert.strictEqual((await svc.estimate('G', 'ru')).chars, 0);
  const lines = wholeLists(JSON.parse(await svc.overlay('G', 'Map002', fs.readFileSync(path.join(data, 'Map002.json'))))).filter((c) => c.code === 401).map((c) => c.parameters[0].replace(FLOW, ''));
  for (const s of ['Это обменный пункт.', 'что вы найдёте', '[EN] markets into Silver.', 'у озера к востоку.', 'Это гостиница.', 'Отдохните, если', '[EN] need to recover.']) assert.ok(lines.includes(s), `${s}: ${JSON.stringify(lines)}`);
});

test('перевод: фраза через два окна — игра, переведённая раньше по строкам: пар нет, в службу и в цену ничего, на экране прежние строки', async (t) => {
  const { needsService } = require('../src/services/translate.js');
  const SHOP = ['This is the money changer.', "We'll swap any", 'coins or trinkets', 'you picked up in'];
  const { svc, db, data } = await wholeService(t, [...wholeMsg(SHOP), ...wholeMsg(['markets into Silver.'])]);
  const text = await svc.gameText('G');
  assert.strictEqual(text.joins.size, 1);
  const old = [...text.all.filter((s) => !text.units.has(s)), ...text.covered].filter((s) => needsService(s, text.source));
  await tr(db, 'ru', old.map((s) => [s, `[RU] ${s}`]));
  await db.run("INSERT INTO game_translation (id, lang, state, done, total) VALUES ('G', 'ru', 'done', ?, ?)", [text.lineTotal, text.lineTotal]);
  await db.run("INSERT INTO settings (key, value) VALUES ('tl_numbers_v1_ru_G', '1')");
  const est = await svc.estimate('G', 'ru');
  assert.deepStrictEqual([est.todo, est.messages, est.chars], [0, 0, 0]);
  const asked = [];
  svc.engines.deepl = async (texts) => { asked.push(...texts); throw new Error('служба не нужна'); };
  await svc.translateGame('G', 'ru');
  assert.deepStrictEqual(asked, []);
  assert.strictEqual((await svc.status('G')).state, 'done');
  const lines = wholeLists(JSON.parse(await svc.overlay('G', 'Map002', fs.readFileSync(path.join(data, 'Map002.json'))))).filter((c) => c.code === 401).map((c) => c.parameters[0]);
  assert.deepStrictEqual(lines.slice(-5), [...SHOP, 'markets into Silver.'].map((l) => `[RU] ${l}`));
});

test('перевод: фраза через два окна — цена: пара — один кусок и одна реплика, строки хода те же; прогон шлёт её один раз', async (t) => {
  const A = 'Hello there, you found';
  const B = 'the key in the old well.';
  const { svc, db, calls } = await wholeService(t, [...wholeMsg([A]), ...wholeMsg([B])]);
  await db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  await svc.translateGame('G', 'ru');
  // В игре прибавилась пара (обновление): обе строки ещё без перевода
  await db.run('DELETE FROM translations WHERE src IN (?, ?)', [A, B]);
  svc.version++;
  const est = await svc.estimate('G', 'ru');
  assert.deepStrictEqual([est.todo, est.messages, est.chars], [2, 1, `${A} ${B}`.length], JSON.stringify(est));
  calls.length = 0;
  await svc.translateGame('G', 'ru');
  assert.deepStrictEqual(calls.flat(), [`${A} ${B}`]);
  const row = async (s) => (await db.get('SELECT text FROM translations WHERE src = ? AND lang = ?', [s, 'ru']))?.text;
  const [a, b] = [await row(A), await row(B)];
  assert.ok(a && b, JSON.stringify([a, b]));
  assert.strictEqual(`${a} ${b}`, `[EN] ${A} ${B}`);
  assert.deepStrictEqual([(await svc.status('G')).done, (await svc.estimate('G', 'ru')).chars], [(await svc.gameText('G')).lineTotal, 0]);
});

test('перевод: реплика не вышла целиком (ответ зациклился) — её строки по одной идут с подсказкой реплики (кто говорит, «Message:»), и в следующий запуск тоже', async (t) => {
  // Брандт (Fallow Hearth, платная проверка): целиком DeepL ответил «Оооо…» сотни раз, а строки без подсказки — «О, это так вкусно.»
  const COLD = ['Ohhh, it is so cold!! A place', 'like this is no place for', 'a lady to stay in.'];
  const { svc, db } = await wholeService(t, wholeMsg(COLD, 'ブラント'));
  await db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  const sent = [];
  const plain = svc.engines.deepl;
  const whole = (x) => x.startsWith('Ohhh, it is so cold!! A place like');
  svc.engines.deepl = async (texts, lang, key, opts) => {
    sent.push(...texts.map((x) => [x, opts?.context || '']));
    return texts.some(whole) ? texts.map((x) => (whole(x) ? 'О'.repeat(300) : `[EN] ${x}`)) : plain(texts, lang, key, opts);
  };
  const check = () => {
    for (const l of COLD) {
      const ctx = sent.filter(([x]) => x === l).map(([, c]) => c);
      assert.strictEqual(ctx.length, 1, `${l}: ${JSON.stringify(sent.filter(([x]) => /cold|place|lady/.test(x)))}`);
      assert.ok(ctx[0].includes('Speaker: ') && ctx[0].includes(`Message: ${COLD.join(' ')}`), ctx[0]);
    }
  };
  await svc.translateGame('G', 'ru');
  assert.strictEqual(sent.filter(([x]) => whole(x)).length, 1);
  assert.ok(!sent.find(([x]) => whole(x))[1].includes('Message:'), 'целиком — без «Message:»: в куске и так вся реплика');
  assert.strictEqual((await db.get('SELECT origin FROM translations WHERE src = ?', [COLD.join('\n')])).origin, 'failed');
  check();
  // Строки не дошли (прогон оборвался): следующий запуск шлёт их по отметке failed на реплике — с той же подсказкой
  await db.run('DELETE FROM translations WHERE src IN (?, ?, ?)', COLD);
  svc.version++;
  sent.length = 0;
  await svc.translateGame('G', 'ru');
  check();
});

// ---- Проверка на нетронутой китайской игре (CLOCKWORK VALLEY): общие правила по её находкам ----
test('перевод по ходу игры: чтение карт чит-меню и счёта сцен (X-Mimikin-Scan) — с переводом, но не вход: не записана, не ждёт, не в очереди', async (t) => {
  const { play, root: games, raw, gameUrl } = await mapsRig(t);
  const { svc, idle, hold } = await playEnv(t, games);
  playGame(games);
  play.setTranslation({ langOf: (id) => svc.langOf(id), overlay: (id, n, r) => svc.overlay(id, n, r), want: (id, n) => svc.want(id, n), enter: (id, n) => svc.enter(id, n), part: (id, n) => svc.part(id, n), langs: ['en'] });
  await svc.setLang('G', 'en', 'play');
  await idle();
  const url = `${await gameUrl('G')}/www/data`;
  const lineOf = (r) => JSON.parse(r.body.toString()).events[1].pages[0].list[1].parameters[0];
  // Служба молчит: вход ждал бы hold.map. Чтение карт — сразу, с тем, что уже переведено (стартовая карта — база)
  svc.playOpts.hold.map = 1500;
  const gate = hold();
  const at = Date.now();
  const scanned = [];
  for (const m of ['Map001', 'Map002', 'Map005']) scanned.push(await raw(`${url}/${m}.json`, { 'x-mimikin-scan': '1' }));
  assert.ok(Date.now() - at < 1000, `ждали ${Date.now() - at} мс`);
  assert.deepStrictEqual(scanned.map((r) => r.status), [200, 200, 200]);
  assert.strictEqual(lineOf(scanned[0]), 'EN11', 'перевод отдаётся, как всем');
  assert.strictEqual(lineOf(scanned[2]), '五番目のマップです。');
  assert.deepStrictEqual((await svc.seenOf('G')).maps, [], 'карты не записаны пройденными');
  assert.ok(!svc.current.wanted?.length, 'и не встали вперёд очереди');
  assert.strictEqual((await svc.status('G')).maps.seen, 0, 'окно не пишет «52 из 52, где вы были»');
  gate.open();
  // Игра сама попросила карту — вход, как раньше
  await raw(`${url}/Map005.json`, {});
  assert.deepStrictEqual((await svc.seenOf('G')).maps, ['Map005']);
  // cheats.js шлёт заголовок на каждое чтение карт: фоном (по одной) и из чит-меню (все разом, перевод включён — по восемь)
  const asked = [];
  const reply = (u) => (u.includes('mimikin-maps') ? { ok: false, status: 404, text: async () => '{}' } : { ok: true, status: 200, text: async () => JSON.stringify({ width: 1, events: [] }) });
  const fetch = async (u, opts) => { asked.push([u, opts?.headers?.['X-Mimikin-Scan']]); return reply(u); };
  const infos = [null, { id: 1, name: '町' }, { id: 2, name: '森' }];
  await cheatsWith({ infos, fetch }).roomStatus({ pace: 1 });
  await cheatsWith({ infos, fetch }).scanMaps();
  assert.deepStrictEqual(asked, [['data/Map001.json', '1'], ['data/Map002.json', '1'], ['data/mimikin-maps.json', '1'], ['data/Map001.json', '1'], ['data/Map002.json', '1']]);
});

test('перевод: имя говорящего с меткой плагина («罗丝妲<e7>») защищено, как без метки — плагин портретов ищет его по своему списку', () => {
  const { makeGuard, eachShown } = require('../src/utils/gametext.js');
  // Hakubox_NPCTachie: список портретов (JSON в JSON); второе имя сравнивает скрипт события
  const list = JSON.stringify([JSON.stringify({ note: '罗丝妲', name: '罗丝妲', folder: 'tachie/esta/' })]);
  const plugins = `var $plugins = ${JSON.stringify([{ name: 'Hakubox_NPCTachie', status: true, parameters: { TachieList: list } }])};`;
  const guard = makeGuard({ plugins, scripts: ["if ($gameMessage.speakerName() === '利安') x();"] });
  for (const s of ['罗丝妲', '罗丝妲<e7>', ' 罗丝妲<e7> ', '利安<e1>', '<b>利安</b>']) assert.strictEqual(guard(s), true, s);
  // Метка — не всё: другое имя, одна метка, фраза с именем внутри — как раньше
  for (const s of ['伊薇娜<e7>', '<e7>', '<e7> ', '罗丝妲<e7>来了', '罗丝妲来了']) assert.strictEqual(guard(s), false, s);
  // В данных: подпись 101 с меткой остаётся оригиналом, реплика переводится
  const data = { events: [null, { pages: [{ list: [{ code: 101, parameters: ['', 0, 0, 2, '罗丝妲<e7>'] }, { code: 401, parameters: ['…！'] }, { code: 401, parameters: ['走吧。'] }, { code: 0, parameters: [] }] }] }] };
  eachShown('Map001', data, (s, set) => { if (!guard(s)) set(`[RU] ${s}`); });
  const cmds = data.events[1].pages[0].list;
  assert.deepStrictEqual([cmds[0].parameters[4], cmds[2].parameters[0]], ['罗丝妲<e7>', '[RU] 走吧。']);
  // Японская игра: «<WordWrap>» (YEP_MessageCore) в начале реплики — тоже метка. Реплика, которой нет в коде игры, защиты не
  // получает; та, что без метки равна строке скрипта («はい»), защищена, как и без метки
  const ja = makeGuard({ scripts: ["if ($gameVariables.value(1) === 'はい') x();"] });
  for (const s of ['<WordWrap>はい、行きましょう。', '<WordWrap>虹の村です。', '<WordWrap>', '\\n<虹の村>はい、行きましょう。']) assert.strictEqual(ja(s), false, s);
  assert.deepStrictEqual([ja('はい'), ja('<WordWrap>はい')], [true, true]);
});

test('перевод: текст — надписи Hakubox_MapLabel («<label:帽子工房の店,,,|12>»): текст до запятой — строка игры, перевод без запятых, поля целы; код игры их защищает', async (t) => {
  const { eachShown, codeStrings, makeGuard, notesOf } = require('../src/utils/gametext.js');
  const map = () => ({ displayName: '', note: '', events: [null,
    { id: 1, note: '<label:帽子工房の店,,,|12>', pages: [{ list: [{ code: 0, parameters: [] }] }] },
    { id: 2, note: '<namePop:宿屋 0,-12><label: 村长 , npc, 8, 0|0>', pages: [] },
    { id: 3, note: '<Label:酒店，event，8>', pages: [] },
    { id: 4, note: '<label:,shop,8,0|-35,S59&!S27>', pages: [] },
    { id: 5, note: '<label:武器屋,,8>', pages: [{ list: [{ code: 355, parameters: ["if (label === '武器屋') go();"] }, { code: 0, parameters: [] }] }] },
    null] });
  const data = map();
  const code = [];
  codeStrings('Map001', data, code);
  const guard = makeGuard({ scripts: code });
  const seen = [];
  eachShown('Map001', data, (s, set, kind) => { seen.push([s, kind, guard(s)]); if (!guard(s)) set(`Лавка, ${s} <b>`); });
  assert.deepStrictEqual(seen, [['帽子工房の店', 'label', false], ['宿屋', 'label', false], ['村长', 'label', false], ['酒店', 'label', false], ['武器屋', 'label', true]],
    'пустая надпись — не строка; скрипт сравнивает с «武器屋» — защищена');
  const nb = ' ';
  assert.deepStrictEqual(data.events.slice(1, 6).map((e) => e.note), ['<label:Лавка 帽子工房の店 b,,,|12>', `<namePop:Лавка,${nb}宿屋${nb}b 0,-12><label: Лавка 村长 b, npc, 8, 0|0>`,
    '<Label:Лавка 酒店 b，event，8>', '<label:,shop,8,0|-35,S59&!S27>', '<label:武器屋,,8>']);
  // Как разбирает плагин: /<label:\s*(.+?)>/gi и деление по «,» или «，» — текст целиком, вид, сторона и сдвиг на месте
  const plugin = (note) => [...note.matchAll(/<label:\s*(.+?)>/gi)].map((m) => m[1].split(/,|，/).map((s) => s.trim()));
  assert.deepStrictEqual(plugin(data.events[1].note), [['Лавка 帽子工房の店 b', '', '', '|12']]);
  assert.deepStrictEqual(plugin(data.events[2].note), [['Лавка 村长 b', 'npc', '8', '0|0']]);
  assert.deepStrictEqual(plugin(data.events[3].note), [['Лавка 酒店 b', 'event', '8']]);
  assert.deepStrictEqual(notesOf([['Map001', map()]]).lines.get('帽子工房の店'), { kind: 'label', pop: true });
  // Через перевод игры: надпись в строках игры, подстановка пишет перевод в заметку карты
  const rig = await wholeService(t);
  fs.writeFileSync(path.join(rig.data, 'Map003.json'), JSON.stringify(map()));
  await rig.db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  const text = await rig.svc.gameText('G');
  assert.ok(text.strings.includes('帽子工房の店') && text.strings.includes('村长') && !text.strings.includes('武器屋'), 'защищённая — нет');
  await rig.svc.translateGame('G', 'ru');
  const out = JSON.parse(await rig.svc.overlay('G', 'Map003', fs.readFileSync(path.join(rig.data, 'Map003.json'))));
  assert.deepStrictEqual([out.events[1].note, out.events[5].note], ['<label:[EN] 帽子工房の店,,,|12>', '<label:武器屋,,8>']);
});

test('нейросеть: русский ответ с английским словом внутри — повтор; сокращения, латиница оригинала, имена игры и перевод на en — годны', async (t) => {
  const ru = { from: 'zh', to: 'ru' };
  // CLOCKWORK VALLEY: «Проверка» (latin) такие строки находила, а сама не чинила
  assert.deepStrictEqual(llm.verdict({ text: '（背后莫名瘙痒。）' }, '(Спина inexplicably зудит.)', ru), { why: 'script' });
  assert.deepStrictEqual(llm.verdict({ text: '要是明天还能再见一次的话……' }, 'Если будет chance снова увидеться……', ru), { why: 'script' });
  assert.deepStrictEqual(llm.verdict({ text: 'また来てね' }, 'Приходи ещё, okay?', { from: 'ja', to: 'ru' }), { why: 'script' });
  assert.deepStrictEqual(llm.verdict({ text: '恢复了<x i="0"/>生命' }, 'Восстановлено<x i="0"/> HP и EXP, ok.', ru), { text: 'Восстановлено<x i="0"/> HP и EXP, ok.' }, 'сокращения и два знака');
  assert.deepStrictEqual(llm.verdict({ text: '去Zeta城' }, 'Идём в город Zeta', ru), { text: 'Идём в город Zeta' }, 'латиница в оригинале');
  assert.deepStrictEqual(llm.verdict({ text: '妮娜来了' }, 'Пришла Nina', { ...ru, names: [['妮娜', 'Nina']] }), { text: 'Пришла Nina' }, 'так записано имя игры');
  // Японская игра — так же: латинское имя героя из имён игры не повтор, без него то же слово — повтор
  const ja = { from: 'ja', to: 'ru' };
  assert.deepStrictEqual(llm.verdict({ text: '虹の村が来た' }, 'Пришла Amina', { ...ja, names: [['虹の村', 'Amina']] }), { text: 'Пришла Amina' }, 'имя японской игры');
  assert.deepStrictEqual(llm.verdict({ text: '虹の村が来た' }, 'Пришла Amina', ja), { why: 'script' });
  assert.deepStrictEqual(llm.verdict({ text: '背后莫名瘙痒' }, 'Inexplicably itchy', { from: 'zh', to: 'en' }), { text: 'Inexplicably itchy' });
  assert.deepStrictEqual(llm.verdict({ text: '背后莫名瘙痒' }, 'Unerklärlich juckt es', { from: 'zh', to: 'de' }), { text: 'Unerklärlich juckt es' });
  // Весь путь: такой ответ в пачке — кусок ещё раз одним, и годный ответ ложится
  const { base, seen } = await fakeLLM(t, (body, user, n) => ({ content: llmReply(user, (s) => (s === 'ありがとう' && n === 1 ? 'Спасибо, thanks' : llmRu(s))) }));
  const r = await llm.translateLLM([{ id: 'b', text: 'はい' }, { id: 'c', text: 'ありがとう' }], llmOpts(base));
  assert.deepStrictEqual([Object.fromEntries(r.out), r.failed, seen.length], [{ b: 'Да', c: 'Спасибо' }, [], 2]);
});

test('перевод: чистка — пара скобок разной ширины «（…)» — обе узкие; пара одной ширины и скобка без пары — как есть', () => {
  const { polish } = require('../src/utils/polish.js');
  const p = (out, src) => polish(out, src, 'ru', new Map());
  assert.strictEqual(p('（Лиан смотрит в окно.)', '（利安看着窗外。）'), '(Лиан смотрит в окно.)');
  assert.strictEqual(p('(Лиан смотрит в окно.）', '（利安看着窗外。）'), '(Лиан смотрит в окно.)');
  assert.strictEqual(p('Он сказал: «Иди»（тихо).', '他说：“走”（小声）。'), 'Он сказал: «Иди»(тихо).');
  assert.strictEqual(p('（Он сказал (тихо))', '（他说（小声））'), '(Он сказал (тихо))', 'внешняя пара разная, внутренняя — нет');
  assert.strictEqual(p('（Тук… тук…）', '（哒哒…哒哒…）'), '（Тук… тук…）', 'как у автора — широкие');
  assert.strictEqual(p('（Он сказал (тихо)）', '（他说（小声））'), '（Он сказал (тихо)）', 'каждая пара одной ширины');
  assert.strictEqual(p('（Дальше идут монстры', '（这里开始是怪物'), '（Дальше идут монстры', 'без пары');
  assert.strictEqual(p('Конец)', '结束）'), 'Конец)');
  // Японская игра — те же правила: широкая пара мыслей — как у автора, разная — узкая, в том числе разная у самого автора
  assert.strictEqual(p('（Хм, да.）', '（ふふ、そうね。）'), '（Хм, да.）');
  assert.strictEqual(p('(Хм, да.)', '（ふふ、そうね。）'), '(Хм, да.)');
  assert.strictEqual(p('（Хм, да.)', '（ふふ、そうね。）'), '(Хм, да.)');
  assert.strictEqual(p('（Хм)', '（ふふ)'), '(Хм)', 'разная пара в оригинале');
  assert.strictEqual(p('Alice (синие) и（Боб）', 'アリス（青）とボブ（ボブ）'), 'Alice (синие) и（Боб）', 'две пары, каждая одной ширины');
  assert.strictEqual(p('（Дальше идут монстры.)', '（この橋の先は野犬が出るって聞いたっけ'), '（Дальше идут монстры.', 'мысль на две строки: лишняя «)» — долой, «（» без пары');
});

test('окно перевода: число строк — «1 строка оставлена», «2 строки», «5 строк»; en и de — единственное число', async (t) => {
  const dir = path.join(API, '..', 'frontend', 'src', 'locales');
  if (!fs.existsSync(dir)) return t.skip('нет frontend (тесты в контейнере)');
  const { pathToFileURL } = require('url');
  const load = async (l) => (await import(pathToFileURL(path.join(dir, `${l}.js`)).href)).default;
  const [ru, en, de] = await Promise.all(['ru', 'en', 'de'].map(load));
  assert.deepStrictEqual([1, 2, 5, 11, 21, 22, 480].map((n) => ru.tl_failed(n).split(' как ')[0]),
    ['1 строка оставлена', '2 строки оставлены', '5 строк оставлены', '11 строк оставлены', '21 строка оставлена', '22 строки оставлены', '480 строк оставлены']);
  assert.deepStrictEqual([1, 3, 480].map((n) => ru.tl_state.done(n)), ['Переведено: 1 строка', 'Переведено: 3 строки', 'Переведено: 480 строк']);
  assert.deepStrictEqual([en.tl_state.done(1), en.tl_state.done(2), de.tl_state.done(1), de.tl_state.done(2)], ['Translated: 1 line', 'Translated: 2 lines', 'Übersetzt: 1 Zeile', 'Übersetzt: 2 Zeilen']);
  assert.match(en.tl_failed(1), /^1 line kept /);
  assert.match(de.tl_failed(1), /^1 Zeile bleibt /);
  assert.match(en.tl_failed(2), /^2 lines kept /);
});

test('проверка перевода: китайский оригинал — без term (поиск подстрокой) и без spelling у говорящих-ролей; имена и японская игра — как раньше', () => {
  const { checkTerms } = require('../src/utils/tlcheck.js');
  const entries = [{ src: '教会', text: 'Церковь', kind: 'word' }, { src: '客人', text: 'Гость', kind: 'speaker' }, { src: '利安', text: 'Лиан', kind: 'name' }];
  const dict = new Map([['我要教会剑士小姐。', 'Я научу госпожу мечницу.'], ['好极了，客人…', 'Отлично, гостья…'], ['利安来了。', 'Пришла Лиен.']]);
  const run = (o) => checkTerms({ strings: [...dict.keys()], dict, entries, lang: 'ru', ...o }).map((x) => [x.kind, x.word]).sort();
  // Без языка оригинала (как японская игра) — все три
  assert.deepStrictEqual(run({}), [['spelling', '利安'], ['spelling', '客人'], ['term', '教会']]);
  // Китайская: «教会» внутри «教会剑士» — другое слово, «гостья» — род роли; «Лиен» у имени героя — ошибка
  assert.deepStrictEqual(run({ source: 'zh', people: new Set(['利安']) }), [['spelling', '利安']]);
  // Говорящий-имя (к нему обращаются, zhPeople) — проверяется, как имя
  const named = [{ src: '罗丽娅', text: 'Ария', kind: 'speaker' }];
  const d2 = new Map([['罗丽娅大人来了。', 'Пришла госпожа Арья.']]);
  assert.deepStrictEqual(checkTerms({ strings: [...d2.keys()], dict: d2, entries: named, lang: 'ru', source: 'zh', people: new Set(['罗丽娅']) }).map((x) => x.kind), ['spelling']);
});

test('перевод: пол героя китайской игры по обращениям («利安小姐», «利安她…», «罗德里克他…») — для подсказки DeepL; японские правила — как были', () => {
  const { addressGender, notesOf } = require('../src/utils/gametext.js');
  const actors = ['利安', '罗德里克', '罗丝妲'];
  const zh = (texts) => [...addressGender(texts, actors, new Map(), 'zh')].sort();
  assert.deepStrictEqual(zh(['看着利安她的样子', '罗德里克他走了。', '这是罗丝妲大人。']), [['利安', 'f'], ['罗德里克', 'm']], '大人 — пола не говорит');
  assert.deepStrictEqual(zh(['谢谢你，利安小姐。', '罗德里克哥哥！', '罗丝妲她们来了']), [['利安', 'f'], ['罗丝妲', 'f'], ['罗德里克', 'm']]);
  assert.deepStrictEqual(zh(['利安他们走了。']), [], '«他们» — и о смешанной компании');
  assert.deepStrictEqual(zh(['利安她来了', '利安先生']), [], 'обращения обоих полов — не уверены');
  // Без языка оригинала — японские правила: китайских обращений там нет, имя посреди иероглифов не ищется
  assert.deepStrictEqual([...addressGender(['看着利安她的样子', '谢谢你，利安小姐。'], actors)], []);
  // notesOf с языком: пол и имена (people) — из строк игры
  const list = [{ code: 101, parameters: ['', 0, 0, 2, '店员'] }, { code: 401, parameters: ['谢谢你，利安小姐。'] }, { code: 0, parameters: [] }];
  const n = notesOf([['Map001', { events: [null, { pages: [{ list }] }] }], ['Actors', [null, { id: 1, name: '利安', profile: '', nickname: '' }]]], () => false, undefined, 'zh');
  assert.deepStrictEqual([[...n.gender], [...n.people]], [[['利安', 'f']], ['利安']]);
  assert.strictEqual(notesOf([['Actors', [null, { id: 1, name: '虹の村' }]]]).people, undefined, 'у японской игры people нет');
});

test('слова игры: китайские обращения — 大人 по полу, 小姐 «госпожа», 先生 «господин» (и при keep); у японской игры их нет', () => {
  const { honorificForms } = require('../src/utils/terms.js');
  const by = (forms) => Object.fromEntries(forms.map((f) => [f.ja, f.text]));
  assert.deepStrictEqual(by(honorificForms('罗丝妲', 'Эста', { lang: 'ru', gender: 'f', source: 'zh' })), { '罗丝妲大人': 'госпожа Эста', '罗丝妲小姐': 'госпожа Эста', '罗丝妲先生': 'господин Эста' });
  assert.strictEqual(by(honorificForms('罗丝妲', 'Эста', { lang: 'ru', source: 'zh' }))['罗丝妲大人'], 'Эста', 'пола нет — просто имя');
  assert.strictEqual(by(honorificForms('罗德里克', 'Roderick', { lang: 'en', gender: 'm', source: 'zh' }))['罗德里克大人'], 'Lord Roderick', 'en: keep — как drop, японского суффикса нет');
  assert.deepStrictEqual(Object.values(by(honorificForms('利安', 'Lian', { lang: 'en', source: 'zh' }))), ['Lian', 'Miss Lian', 'Mr. Lian']);
  assert.strictEqual(by(honorificForms('利安', 'Lian', { lang: 'de', source: 'zh' }))['利安小姐'], 'Frau Lian');
  const ja = by(honorificForms('虹の村', 'Амина', { lang: 'ru', gender: 'f' }));
  assert.ok(!('虹の村先生' in ja) && !('虹の村大人' in ja) && ja['虹の村様'] === 'госпожа Амина', JSON.stringify(ja));
});

test('перевод: китайская игра — в глоссарии и «Mentioned» только имена (герои и те, к кому обращаются 大人/小姐/先生), не роли', () => {
  const { zhPeople, notesOf } = require('../src/utils/gametext.js');
  const { glossaryEntries, planRequests } = require('../src/services/translate.js');
  const texts = ['罗丝妲大人，早上好。', '罗丽娅小姐来了。', '这位铁匠先生你好。', '沉默的守卫：守卫大人！', '老头说话了。', '诶，那个船夫…', '船夫大人！'];
  const speakers = ['罗丝妲<e7>', '罗丽娅', '铁匠', '守卫', '沉默的守卫', '老头', '船夫', '利安'];
  const people = zhPeople(texts, ['利安', '罗德里克'], speakers);
  // Указательное слово («这位铁匠», «那个船夫») и хвост другого говорящего («沉默的守卫») — роль; 老头 — к нему не обращаются
  assert.deepStrictEqual([...people].sort(), ['罗德里克', '罗丽娅', '罗丝妲', '利安'].sort());
  const words = new Map([
    ['利安', { text: 'Лиан', kind: 'name' }], ['罗丝妲<e7>', { text: 'Эста', kind: 'speaker' }], ['罗丝妲', { text: 'Эста', kind: 'speaker' }],
    ['老头', { text: 'Старик', kind: 'speaker' }], ['铁匠', { text: 'Воин', kind: 'speaker' }], ['罗丽娅', { text: 'Ария', kind: 'speaker' }],
  ]);
  const game = { people, gender: new Map([['罗丝妲', 'f']]), actors: new Map() };
  const g = Object.fromEntries(glossaryEntries(words, 'ru', { source: 'zh', game }));
  assert.deepStrictEqual(Object.keys(g).filter((s) => !/(?:大人|小姐|先生)$/.test(s)), ['利安', '罗丝妲', '罗丽娅'], 'роли и метки — нет');
  assert.deepStrictEqual([g['罗丝妲大人'], g['罗丽娅大人'], g['利安小姐']], ['госпожа Эста', 'Ария', 'госпожа Лиан'], 'пол — по обращениям в тексте');
  // Не знаем имён (people нет) — все говорящие, как раньше
  assert.ok('老头' in Object.fromEntries(glossaryEntries(words, 'ru', { source: 'zh' })));
  // «Mentioned» — то же правило
  const gendered = new Map([...words, ['老头', { text: 'Старик', kind: 'speaker', gender: 'm' }], ['罗丽娅', { text: 'Ария', kind: 'speaker', gender: 'f' }]]);
  const made = planRequests([{ src: '老头和罗丽娅说话了。', note: { kind: 'dialogue', speaker: '', face: true } }], 'ru', gendered, { source: 'zh', game });
  assert.ok(made.requests[0].context.includes('Mentioned: Ария (female).') && !made.requests[0].context.includes('Старик'), made.requests[0].context);
  // notesOf: имена — из говорящих и строк игры
  const list = [{ code: 101, parameters: ['', 0, 0, 2, '罗丽娅'] }, { code: 401, parameters: ['…'] }, { code: 101, parameters: ['', 0, 0, 2, '老头'] }, { code: 401, parameters: ['罗丽娅大人！'] }, { code: 0, parameters: [] }];
  assert.deepStrictEqual([...notesOf([['Map001', { events: [null, { pages: [{ list }] }] }]], () => false, undefined, 'zh').people], ['罗丽娅']);
});

test('перевод: подсказка к пачке слов — с языком оригинала: китайской игре «Chinese», японской и неизвестной — «Japanese»', () => {
  const { planRequests } = require('../src/services/translate.js');
  const ctx = (source) => planRequests([{ src: '利安', kind: 'name' }, { src: '魔杖', kind: 'item' }], 'ru', new Map(), source === undefined ? {} : { source }).requests.map((r) => r.context);
  assert.deepStrictEqual(ctx('zh'), ['Names of characters in a Chinese fantasy RPG', 'Names of items, weapons and armor in a Chinese fantasy RPG']);
  assert.deepStrictEqual(ctx('ja'), ['Names of characters in a Japanese fantasy RPG', 'Names of items, weapons and armor in a Japanese fantasy RPG']);
  assert.deepStrictEqual(ctx(undefined), ctx('ja'));
  assert.deepStrictEqual(ctx(null), ctx('ja'), 'язык не узнали — как раньше');
});

// ---- Перевод всех игр библиотеки: правила для всех игр ----------------------------------------------------------
test('перевод всех игр: текст команд плагинов — только на экран (D_TEXT, ShowInfo, addLog, CommonPopup, аргументы MZ и варианты в JSON); файл тот же; по ходу игры — со своей частью', async (t) => {
  const { commandTexts } = require('../src/utils/gametext.js');
  const cmds = [
    { code: 356, parameters: ['D_TEXT Freshly baked pies...♪ 32'] },
    { code: 356, parameters: ['D_TEXT \\oc[7]HP　\\v[118]/\\v[119] 24'] },
    { code: 356, parameters: ['ShowInfo \\I[512]\\c[14]Look⠀around⠀on⠀the⠀bridge!\\c[0]'] },
    { code: 356, parameters: ['addLog Picked up \\I[23]\\C[5]Lantern\\C[0].'] },
    { code: 356, parameters: ['CommonPopup add text:\\I[2]\\C[1]Blue Key\\C[0]+1 count:60 eventId:-1 sx:50'] },
    { code: 356, parameters: ['CommonPopup add text:\\I[318] count:200 bx:20'] },
    { code: 356, parameters: ['skit show sumire t right'] },
    { code: 357, parameters: ['MNKR_TMLogWindowMZ', 'addLog', 'ログ', { text: 'The lantern is lit.' }] },
    { code: 357, parameters: ['TorigoyaMZ_NotifyMessage', 'notify', '通知', { message: 'Records updated.', icon: '5' }] },
    { code: 357, parameters: ['LL_GalgeChoiceWindow', 'showChoice', '選択肢', { messageText: 'So which lesson do you want to take?',
      choices: JSON.stringify([JSON.stringify({ label: 'baking lesson', switchId: '', resultNumber: '1' }), JSON.stringify({ label: 'fishing lesson', switchId: '', resultNumber: '2' })]) }] },
    { code: 357, parameters: ['VisuMZ_4_ProximityMessages', 'EventSetProximityMessageText', '', { 'Text:json': JSON.stringify('\\{This way!!') }] },
    { code: 357, parameters: ['SimpleVoice', 'PLAY_VOICE', '', { name: 'amina/other/お皿の音', condition: '$gameSwitches.value(3)' }] },
    { code: 357, parameters: ['PKD_VPlayer', 'ShowVAnim', '', { id: 'Juggle 8', order: 'Screen, below windows' }] },
    { code: 357, parameters: ['auramz/choices', 'setChoiceOption', '', { text_cte: 'door_open', condition: '$gameParty.leader().mp >= 10' }] },
  ];
  const got = [];
  commandTexts('Map001', { events: [null, { pages: [{ list: cmds }] }] }, (s) => got.push(s));
  assert.deepStrictEqual(got, ['Freshly baked pies...♪', '\\oc[7]HP　\\v[118]/\\v[119]', '\\I[512]\\c[14]Look⠀around⠀on⠀the⠀bridge!\\c[0]',
    'Picked up \\I[23]\\C[5]Lantern\\C[0].', '\\I[2]\\C[1]Blue Key\\C[0]+1', 'The lantern is lit.', 'Records updated.',
    'So which lesson do you want to take?', 'baking lesson', 'fishing lesson', '\\{This way!!'], 'имя файла, условие, номер и идентификатор — нет');
  // Через разбор игры: строки — только на экран, в базе по ходу игры их нет, ответ части несёт перевод
  const rig = await wholeService(t, [{ code: 356, indent: 0, parameters: ['ShowInfo 宝箱を見つけた！'] },
    { code: 357, indent: 0, parameters: ['TorigoyaMZ_NotifyMessage', 'notify', '', { message: '記録が更新された。' }] }]);
  await rig.db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  const text = await rig.svc.gameText('G');
  assert.ok(text.display.includes('宝箱を見つけた！') && text.display.includes('記録が更新された。') && !text.strings.includes('宝箱を見つけた！'));
  assert.ok(text.commandOnly.has('宝箱を見つけた！') && !rig.svc.scopeOf(text).keys.has('宝箱を見つけた！'), 'не в базе');
  assert.ok(text.parts.get('Map002').includes('宝箱を見つけた！') && text.events.get('Map002.E1').includes('記録が更新された。'), 'в своей части');
  await tr(rig.db, 'ru', [['宝箱を見つけた！', 'Нашёл сундук…'], ['記録が更新された。', 'Запись обновлена.']]);
  rig.svc.version++;
  const raw = fs.readFileSync(path.join(rig.data, 'Map002.json'), 'utf8');
  const out = await rig.svc.overlay('G', 'Map002', raw);
  assert.ok(!out || JSON.parse(out).events[1].pages[0].list.some((c) => c.code === 356 && c.parameters[0] === 'ShowInfo 宝箱を見つけた！'), 'команда в файле та же');
  const part = await rig.svc.part('G', 'Map002.E1');
  assert.deepStrictEqual(part.words, { '宝箱を見つけた！': 'Нашёл сундук...', '記録が更新された。': 'Запись обновлена.' });
  assert.strictEqual((await rig.svc.displayDict('G')).words['宝箱を見つけた！'], 'Нашёл сундук...');
  // rpg-fixes: слова части — в словарь экрана (и при пустом словаре по ходу игры), надпись DTextPicture — по тексту команды
  const body = fixesBody('setupTranslationDisplay');
  class XMLHttpRequest { open() {} send() { this.status = 200; this.responseText = '{}'; } }
  class Bitmap { drawText(t) { return t; } measureTextWidth(t) { return t; } }
  class Window_Base { drawTextEx(t) { return t; } textSizeEx(t) { return t; } textWidth(t) { return t; } }
  class Game_Screen { setDTextPicture(v, size) { return [v, size]; } }
  const rpg = { tl: 'ru', tlMode: 'play' };
  new Function('window', 'XMLHttpRequest', 'setInterval', 'setTimeout', 'Bitmap', 'Window_Base', 'Game_Screen', `${body}; setupTranslationDisplay();`)(
    { __RPG: rpg }, XMLHttpRequest, () => 0, () => 0, Bitmap, Window_Base, Game_Screen);
  assert.strictEqual(new Window_Base().drawTextEx('Records updated.'), 'Records updated.');
  rpg.addWords({ 'Records updated.': 'Запись обновлена.', 'Freshly baked pies...♪': 'Огромные тыквы…♪' });
  assert.strictEqual(new Window_Base().drawTextEx('Records updated.'), 'Запись обновлена.', 'промах до слов не мешает');
  assert.deepStrictEqual(new Game_Screen().setDTextPicture('Freshly baked pies...♪', 32), ['Огромные тыквы…♪', 32]);
  assert.strictEqual(new Bitmap().drawText('baking lesson'), 'baking lesson');
  // Слово части с подстановкой — шаблоном, как у словаря при старте: нарисованная строка со значением узнаётся
  assert.strictEqual(new Window_Base().drawTextEx('所持金：350G'), '所持金：350G');
  rpg.addWords({ '所持金：%1G': 'Деньги: %1 G' });
  assert.strictEqual(new Window_Base().drawTextEx('所持金：350G'), 'Деньги: 350 G');
  rpg.addWords({ '所持金：%1G': 'Золото: %1' });
  assert.strictEqual(new Window_Base().drawTextEx('所持金：12G'), 'Золото: 12', 'новый перевод того же шаблона — без второго шаблона');
});

test('перевод: цели заданий DestinationWindow (DW_SET_DESTINATION, с значком, японские имена, регистр, «\\n») — на экран; значок и команда в файле те же; код имени переводится до раскрытия', async (t) => {
  const { commandTexts } = require('../src/utils/gametext.js');
  const cmds = [
    { code: 356, parameters: ['DW_SET_DESTINATION_WITH_ICON 0 Climb to the lamp room of the lighthouse'] },
    { code: 356, parameters: ['DW_SET_DESTINATION Go to the mill\\nThen rest'] },
    { code: 356, parameters: ['dw_set_destination_with_icon 12 Talk to \\N[3]'] },
    { code: 356, parameters: ['DW_アイコン付き目標設定 5 森へ向かう'] },
    { code: 356, parameters: ['DW_目標設定 宿屋に戻る'] },
    { code: 356, parameters: ['DW_SET_DESTINATION_WITH_ICON 7'] },
    { code: 356, parameters: ['DW_OTHER_COMMAND 1 2'] },
  ];
  const got = [];
  commandTexts('Map001', { events: [null, { pages: [{ list: cmds }] }] }, (s) => got.push(s));
  assert.deepStrictEqual(got, ['Climb to the lamp room of the lighthouse', 'Go to the mill', 'Then rest', 'Talk to \\N[3]', '森へ向かう', '宿屋に戻る'],
    'значок — не текст, «\\n» делит цель на строки, чужая команда и цель без текста — мимо');
  // Через разбор игры: строки — только на экран (в своей части), команда со значком в файле та же
  const rig = await wholeService(t, [{ code: 356, indent: 0, parameters: ['DW_SET_DESTINATION_WITH_ICON 3 宿屋に戻る'] }]);
  await rig.db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  const text = await rig.svc.gameText('G');
  assert.ok(text.commandOnly.has('宿屋に戻る') && text.display.includes('宿屋に戻る') && text.parts.get('Map002').includes('宿屋に戻る'));
  await tr(rig.db, 'ru', [['宿屋に戻る', 'Вернуться в гостиницу']]);
  rig.svc.version++;
  const raw = fs.readFileSync(path.join(rig.data, 'Map002.json'), 'utf8');
  const out = await rig.svc.overlay('G', 'Map002', raw);
  assert.ok(!out || JSON.parse(out).events[1].pages[0].list.some((c) => c.code === 356 && c.parameters[0] === 'DW_SET_DESTINATION_WITH_ICON 3 宿屋に戻る'), 'команда и значок в файле те же');
  assert.strictEqual((await rig.svc.displayDict('G')).words['宿屋に戻る'], 'Вернуться в гостиницу');
  // rpg-fixes: окно цели раскрывает коды (convertEscapeCharacters), а рисует потом drawText — строку с кодом имени переводим до раскрытия;
  // окно реплик — нет
  const body = fixesBody('setupTranslationDisplay');
  class XMLHttpRequest { open() {} send() { this.status = 200; this.responseText = JSON.stringify({ words: { 'Talk to \\N[3]': 'Поговорить с \\N[3]' } }); } }
  class Bitmap { drawText(s) { return s; } measureTextWidth(s) { return s; } }
  class Window_Base { drawTextEx(s) { return s; } textSizeEx(s) { return s; } textWidth(s) { return s; } convertEscapeCharacters(s) { return s.replace(/\\N\[3\]/g, 'Мидори'); } }
  class Window_Message extends Window_Base {}
  new Function('window', 'XMLHttpRequest', 'setInterval', 'setTimeout', 'Bitmap', 'Window_Base', 'Window_Message', `${body}; setupTranslationDisplay();`)(
    { __RPG: { tl: 'ru' } }, XMLHttpRequest, () => 0, () => 0, Bitmap, Window_Base, Window_Message);
  assert.strictEqual(new Window_Base().convertEscapeCharacters('Talk to \\N[3]'), 'Поговорить с Мидори');
  assert.strictEqual(new Window_Message().convertEscapeCharacters('Talk to \\N[3]'), 'Talk to Мидори', 'реплики — данные игры, не словарь экрана');
  assert.strictEqual(new Window_Base().convertEscapeCharacters('Talk to \\N[2]'), 'Talk to \\N[2]', 'нет в словаре — как есть');
});

test('перевод всех игр: условие варианта ответа (if(…), en(…)) — код одной меткой с пробелом; вариант из одних условий — не текст', () => {
  const { protect, restore, isText } = require('../src/utils/gametext.js');
  const p = protect('\\I[612]Rabbit en(v[130]==4) if(v[130]>=2)', { pairs: true });
  assert.strictEqual(p.text, '<x i="0"/>Rabbit<x i="1"/><x i="2"/>');
  assert.deepStrictEqual(p.codes, ['\\I[612]', ' en(v[130]==4)', ' if(v[130]>=2)']);
  assert.strictEqual(restore('<x i="0"/>Кролик<x i="1"/><x i="2"/>', p.codes, p.pairs), '\\I[612]Кролик en(v[130]==4) if(v[130]>=2)');
  assert.strictEqual(restore('<x i="0"/>Кролик, если', p.codes, p.pairs), null, 'условие потеряно — оригинал');
  const q = protect('Paladin if(s[27] && (v[3] > 1))');
  assert.deepStrictEqual([q.text, q.codes], ['Paladin<x i="0"/>', [' if(s[27] && (v[3] > 1))']]);
  assert.ok(!isText('\\n[27] en(false) if(v[130]==1)'), 'без текста — не переводится, выдумывать нечего');
  // Слово, что кончается на «en», и обычные скобки — не условие
  assert.deepStrictEqual(protect('Kitchen(2) and if you (want)').codes, []);
});

test('перевод всех игр: английская игра — латинские подписи плагинов на экран (имя-подпись, не путь, не идентификатор, не цвет); японская — только японские', () => {
  const { pluginDisplayTexts, makeGuard } = require('../src/utils/gametext.js');
  const plugins = `var $plugins = [{"name":"Menu","status":true,"parameters":{"Command Name":"Equip","Help Text":"Change your equipment.","Title Format":"Day %1",
"File Name":"menu_bg","Symbol Name":"menuStatus","Key Name":"door_open","Text Color":"ffffff","Show Label":"true","Max Count":"10","難易度":"ふつう"}}];`;
  assert.deepStrictEqual(pluginDisplayTexts(plugins, new Map(), true), ['Equip', 'Change your equipment.', 'Day %1', 'ふつう']);
  assert.deepStrictEqual(pluginDisplayTexts(plugins, new Map(), false), ['ふつう'], 'не английская игра — как раньше');
  // Тип из шапки: файл и выбор из списка — не текст и в английской игре
  const types = new Map([['Menu', { text: new Set(), not: new Set(['Command Name']), note: new Set() }]]);
  assert.ok(!pluginDisplayTexts(plugins, types, true).includes('Equip'));
  // Защита та же: в файле plugins.js латинская подпись не меняется
  assert.ok(makeGuard({ plugins })('Equip'));
});

test('перевод всех игр: переводы строки внутри одной 401 — мягкие места пробелом без метки, жёсткие — меткой; только у реплик', () => {
  const { softJoin } = require('../src/utils/gametext.js');
  const { planRequests } = require('../src/services/translate.js');
  const line = "(I can't let that dog run off with my hat!! I have\na long road ahead of me...!!!)";
  assert.strictEqual(softJoin(line), "(I can't let that dog run off with my hat!! I have a long road ahead of me...!!!)");
  assert.strictEqual(softJoin('Thank you.\nNext one, please.'), 'Thank you.\nNext one, please.', 'конец фразы — жёсткая');
  assert.strictEqual(softJoin('We will swap any coins or\ntrinkets you picked up in markets\ninto Silver.\n"Deal?"'), 'We will swap any coins or trinkets you picked up in markets into Silver.\n"Deal?"');
  const plan = (note) => planRequests([{ src: line, note }], 'ru', new Map(), { engine: 'llm', source: null }).requests[0].items[0];
  const said = plan({ kind: 'dialogue', speaker: '', face: false });
  assert.deepStrictEqual([said.text.includes('<x'), said.codes], [false, []]);
  assert.strictEqual(plan({ kind: 'choice' }).codes.length, 1, 'не реплика — как была');
});

test('перевод всех игр: надписи EventLabel, YEP Mini Label, KMS ActiveMessage, MOG event_text — в заметке и в комментарии страницы; перевод в ту же метку', () => {
  const { eachShown, codeStrings, makeGuard, notesOf } = require('../src/utils/gametext.js');
  const map = () => ({ events: [null,
    { note: '<LB: To Harbour Stairs><LB_X:-4>', pages: [{ list: [
      { code: 108, parameters: ['event_text : Wandering Merchant '] }, { code: 108, parameters: ['<ActiveMessage: 好冷...>'] },
      { code: 408, parameters: ['<Mini Label: 図書館>'] }, { code: 108, parameters: ['<Mini Label: \\I[212]>'] }, { code: 108, parameters: ['<Mini Label Range: 9>'] },
      { code: 0, parameters: [] }] }] },
    { note: '<LB>', pages: [] }, { note: 'event_text : not a comment', pages: [] }] });
  const data = map();
  const code = [];
  codeStrings('Map001', data, code);
  assert.ok(!makeGuard({ scripts: code })('Wandering Merchant') && !makeGuard({ scripts: code })('好冷...'), 'текст надписи — не код');
  const seen = [];
  eachShown('Map001', data, (s, set, kind) => { seen.push([s, kind]); set(`Пере : вод <${s}>`); });
  assert.deepStrictEqual(seen, [['To Harbour Stairs', 'label'], ['Wandering Merchant', 'label'], ['好冷...', 'label'], ['図書館', 'label']], '«<LB>» — имя события, не трогаем');
  assert.strictEqual(data.events[1].note, '<LB: Пере : вод To Harbour Stairs><LB_X:-4>');
  assert.deepStrictEqual(data.events[1].pages[0].list.slice(0, 5).map((c) => c.parameters[0]), ['event_text : Пере: вод Wandering Merchant',
    '<ActiveMessage: Пере : вод 好冷...>', '<Mini Label: Пере : вод 図書館>', '<Mini Label: \\I[212]>', '<Mini Label Range: 9>']);
  assert.deepStrictEqual(notesOf([['Map001', map()]]).lines.get('好冷...'), { kind: 'label', pop: true });
});

test('перевод всех игр: подпись говорящего — имя из слов через пробел, коды перед 【】, короткая строка без двоеточия перед кавычкой; «Well then:», «Hm?», «ええと», «はい» — не подпись', () => {
  const { messageOf, notesOf } = require('../src/utils/gametext.js');
  const { LABEL_NAME, LABEL_BRACKET } = require('../src/utils/terms.js');
  const body = ['Hello there young man, how are you', 'doing today?'];
  const from = (first) => messageOf([first, ...body], () => false)?.from;
  assert.deepStrictEqual(['Old Man:', 'Suspicious Woman：', '\\c[4]Young Girl\\c[0]:', '\\C[17]【River Halfling】 \\C[0]', 'Well then:'].map(from), [1, 1, 1, 1, 0]);
  assert.deepStrictEqual([('Old Man:'.match(LABEL_NAME) || [])[1], ('\\C[4]【Maren】\\C[0]'.match(LABEL_BRACKET) || [])[1]], ['Old Man', 'Maren']);
  const q = ['"Hey, hey! Where on earth do you think', 'you are going?"'];
  assert.deepStrictEqual(['◆Huh?', 'Hisame', 'Hm?', 'I see,'].map((l) => messageOf([l, ...q], () => false)?.from), [1, 1, 0, 0]);
  // Японская строка без пробелов: имя и роль (катакана, иероглифы, обращение на конце) — подпись; кончается хираганой (глагол,
  // частица, междометие) или со знаком внутри — реплика
  const ja = (first, next) => messageOf([first, next, 'それで、どうするつもりなの？」'], () => false)?.from;
  assert.deepStrictEqual(['カオリ', '釣り人', 'お姉さん', '黒髪の旅の娘', '◆ええと', 'ハルカ＆ピップ'].map((l) => ja(l, '「あのね、')), [1, 1, 1, 1, 1, 1]);
  assert.deepStrictEqual(['ええと', 'はい', '今度の旅は', 'え？あ、そうなの'].map((l) => ja(l, '「あのね、')), [0, 0, 0, 0]);
  assert.deepStrictEqual([ja('ええと', '（どうしよう、'), ja('リリア', '（どうしよう、')], [0, 1]);
  const jlist = [{ code: 101, parameters: ['', 0, 0, 2, ''] }, { code: 401, parameters: ['はい'] }, { code: 401, parameters: ['「わかりました」'] }, { code: 0, parameters: [] }];
  assert.strictEqual(notesOf([['Map001', { events: [null, { pages: [{ list: jlist }] }] }]]).lines.get('「わかりました」').speaker, '', 'не говорящий');
  const list = [{ code: 101, parameters: ['', 0, 0, 2, ''] }, { code: 401, parameters: ['Hisame'] }, { code: 401, parameters: ['"Whoa!!"'] }, { code: 0, parameters: [] }];
  const n = notesOf([['Map001', { events: [null, { pages: [{ list }] }] }]]);
  assert.deepStrictEqual([n.lines.get('Hisame').kind, n.lines.get('"Whoa!!"').speaker], ['label', 'Hisame']);
  assert.ok(/】$/.test('【Name】') && messageOf(['あのねあのねあのねあのね【名前】', 'それでね'], () => false) === null, '】 — конец фразы');
});

test('перевод всех игр: окно имени — защищённое имя, что совпало с файлом, на экран; строка из одного \\n<Имя> — текст; \\V[n] внутри имени — метка пары', async (t) => {
  const { isText, protect, restore } = require('../src/utils/gametext.js');
  assert.deepStrictEqual([isText('\\n<Orc>'), isText('\\n<\\N[1]>'), isText('\\n<>')], [true, false, false]);
  const p = protect('\\n<Vanessa (lv.\\V[23])>Hello', { pairs: true });
  assert.deepStrictEqual([p.text, p.pairs], ['<c i="0">Vanessa (lv.<x i="1"/>)</c>Hello', { 0: { close: '>', inside: [1] } }]);
  assert.strictEqual(restore('<c i="0">Ванесса (ур.<x i="1"/>)</c>Привет', p.codes, p.pairs), '\\n<Ванесса (ур.\\V[23])>Привет');
  assert.strictEqual(protect('\\n<\\N[1]>Hi', { pairs: true }).text, '<x i="0"/>Hi', 'имя из кода — код');
  // Имя говорящего MZ, с которым сравнивает скрипт и которое совпало с именем картинки: в файле — как было, на экран — переводом
  const rig = await wholeService(t, [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, 'Ivena'] }, { code: 401, indent: 0, parameters: ['やあ'] },
    { code: 355, indent: 0, parameters: ["if (name === 'Ivena') go();"] }]);
  fs.mkdirSync(path.join(rig.data, '..', 'img', 'pictures'), { recursive: true });
  fs.writeFileSync(path.join(rig.data, '..', 'img', 'pictures', 'Ivena.png'), '');
  const text = await rig.svc.gameText('G');
  assert.ok(text.files.has('Ivena') && text.display.includes('Ivena') && !text.strings.includes('Ivena'));
});

test('перевод всех игр: язык оригинала — по репликам: английский выпуск с японскими окнами имени, меню и файлами — английский, короткое «No» уходит службе', () => {
  const { sourceOf, needsService } = require('../src/services/translate.js');
  const lines = Array.from({ length: 30 }, (_, k) => (k % 3 ? `\\n<リゼ>Line number ${k} of the story.` : `Line ${k}`));
  const strings = [...lines, ...Array.from({ length: 30 }, (_, k) => `メニュー${k}`)];
  assert.strictEqual(sourceOf(strings), 'ja', 'по всем строкам — японская');
  assert.strictEqual(sourceOf(strings, lines), null);
  assert.strictEqual(sourceOf(strings, [...lines, ...Array.from({ length: 40 }, (_, k) => `セリフ${k}です。`)]), 'ja', 'реплик японских больше — японская');
  assert.strictEqual(sourceOf(strings, lines.slice(0, 10)), 'ja', 'реплик мало — по всем строкам');
  assert.deepStrictEqual([needsService('No', null), needsService('No', 'ja')], [true, false]);
});

test('перевод всех игр: пол в английской игре — роль в имени («Female Teacher», «Old Man») и местоимения одного пола в описании героя', () => {
  const { dbGender } = require('../src/utils/gametext.js');
  const actors = new Map([['Brenna', 'A female guard who carries a spear. She is calm.'], ['Bramble', 'A cook. He likes his soup.'], ['Wisp', 'She looks after her brother; he is shy.']]);
  assert.deepStrictEqual(['Brenna', 'Bramble', 'Wisp', 'Female Teacher', 'Old Man', 'Woman', 'Mansion Guard', 'Human', 'Gentleman', 'Dog Loving Villager'].map((n) => dbGender(n, actors)),
    ['f', 'm', '', 'f', 'm', 'f', '', '', 'm', ''], 'слово перед -ing — дополнение');
  assert.strictEqual(dbGender('アリス', new Map([['アリス', '村の少女。']])), 'f', 'японские правила — как были');
});

test('перевод всех игр: js/plugins.js не строгий JSON — комментарии, висячие запятые, ключи без кавычек и в одинарных кавычках разбираются; подписи и подстановка как у JSON', () => {
  const { pluginTexts, overlayPlugins, makeGuard } = require('../src/utils/gametext.js');
  const loose = `// generated
var $plugins =
[
  {name: "Shop", status: true, // магазин
   description: 'It\\'s "cheap"', parameters: {
    "Buy Text": "買う", 変数を使う: "true", 'Sell Text': '売る', "Url": "http://x.y//z", "Help": "Don't // stop, it's 'fine'", /* старое */ },
  },
];
`;
  assert.deepStrictEqual(pluginTexts(loose, new Map()), ['買う', '売る']);
  const out = overlayPlugins(loose, (s) => ({ 買う: 'Купить' })[s], new Map());
  const list = new Function(`${out}; return $plugins;`)();
  assert.deepStrictEqual(list[0].parameters, { 'Buy Text': 'Купить', 変数を使う: 'true', 'Sell Text': '売る', Url: 'http://x.y//z', Help: "Don't // stop, it's 'fine'" },
    '«//» и «\'» внутри строки в двойных кавычках — часть строки');
  assert.strictEqual(list[0].description, 'It\'s "cheap"');
  assert.ok(makeGuard({ plugins: loose })('true') && !makeGuard({ plugins: loose })('買う'), 'защита — по параметрам, а не по каждой строке в кавычках');
  assert.strictEqual(overlayPlugins('var $plugins = [{name: ];', () => 'x', new Map()), null, 'не разобрался — как был');
});

test('перевод всех игр: ключ поиска и имя кнопки-картинки (части через «_» или «|» без пробелов) службе не уходят', () => {
  const { needsService } = require('../src/services/translate.js');
  for (const s of ['Btn_Skipon|300|200', 'edict_req_breadprices', '_common_database_text_3', '選択肢_はい']) assert.strictEqual(needsService(s, null), false, s);
  for (const s of ['Hello world', "Don't go", 'Mr.Smith', 'well-known', 'Item_1 is here']) assert.strictEqual(needsService(s, null), true, s);
});

test('перевод всех игр: подпись говорящего с именем из плагина портретов (команда плагина, параметр) — в файле как была, на экран переводом; имя из скрипта — переводится', async (t) => {
  const { makeGuard } = require('../src/utils/gametext.js');
  const plugins = 'var $plugins = [{"name":"TRP_Skit","status":true,"parameters":{"actor1":"Sumire"}}];';
  const guard = makeGuard({ scripts: ["if ($gameParty.leader().name() === 'アリス') go();", 'StandPicture Norna 1'], commands: ['StandPicture Norna 1'], plugins });
  assert.deepStrictEqual(['Sumire：', '\\C[10]Norna\\C[0]', '【Norna】', 'Norna:', 'アリス：', 'Sumire, wait!'].map(guard), [true, true, true, true, false, false]);
  assert.ok(guard('Sumire') && guard('アリス'), 'сами имена защищены, как раньше');
  // Через разбор игры: подпись «ボブ：» (ボブ — в списке плагина) в файле та же, на экране и в сцене галереи — переводом
  const rig = await wholeService(t, wholeMsg(['ボブ：', ...WH.soft]));
  fs.writeFileSync(path.join(rig.data, '..', 'js', 'plugins.js'), 'var $plugins = [{"name":"TRP_Skit","status":true,"parameters":{"actor2":"ボブ"}}];');
  await rig.db.run("INSERT INTO game_translation (id, lang, state, done) VALUES ('G', 'ru', 'paused', 1)");
  const text = await rig.svc.gameText('G');
  assert.ok(text.display.includes('ボブ：') && !text.strings.includes('ボブ：'));
  await tr(rig.db, 'ru', [['ボブ：', 'Боб:'], [WH.soft.join('\n'), 'Never thought\nyou would.\n"Thank you"']]);
  rig.svc.version++;
  const out = JSON.parse(await rig.svc.overlay('G', 'Map002', fs.readFileSync(path.join(rig.data, 'Map002.json'))));
  assert.ok(out.events[1].pages[0].list.some((c) => c.code === 401 && c.parameters[0] === 'ボブ：'), 'в файле — как была');
  assert.strictEqual((await rig.svc.displayDict('G')).words['ボブ：'], 'Боб:');
  const said = ['ボブ：', ...WH.soft].join('\n');
  assert.strictEqual((await rig.svc.lookup('G', [said])).get(said), 'Боб:\nNever thought you would.\n"Thank you"');
});

test('перевод всех игр: список «Метка: значение» — граница жёсткая, строки не склеиваются', () => {
  const { messageOf } = require('../src/utils/gametext.js');
  assert.strictEqual(messageOf(['West: Pine Woods and the old', 'East: Mt. Tarragon and beyond'], () => false), null);
  assert.deepStrictEqual(messageOf(['Collect mushrooms in the forest and', 'bring them back to me.'], () => false).body.soft, [true], 'обычная фраза — мягкая');
});

test('перевод всех игр: строка-звук в подсказку «Message» не идёт — модель не пишет звук второй раз', () => {
  const { notesOf } = require('../src/utils/gametext.js');
  const list = [{ code: 101, parameters: ['', 0, 0, 2, ''] }, { code: 401, parameters: ['おっ'] }, { code: 401, parameters: ['ここから下に行けるよ'] }, { code: 0, parameters: [] }];
  const n = notesOf([['Map001', { events: [null, { pages: [{ list }] }] }]]);
  assert.strictEqual(n.lines.get('ここから下に行けるよ').message, 'ここから下に行けるよ');
});

test('проверка перевода: latin — и в английской игре: слово латиницей, которого нет в оригинале («стvol»); имена из оригинала — не находка', () => {
  const { strayLatin } = require('../src/utils/tlcheck.js');
  assert.deepStrictEqual(strayLatin('That is a big trunk.', 'Это большой стvol.', 'ru'), ['vol']);
  assert.deepStrictEqual(strayLatin('Ivena looked at Morwen.', 'Ivena посмотрела на Morwen.', 'ru'), []);
  assert.deepStrictEqual(strayLatin('Take the EXP.', 'Возьми EXP.', 'ru'), [], 'сокращение');
  assert.deepStrictEqual(strayLatin('Hello', 'Hello there', 'en'), []);
});

test('окно игры: английская игра — рамка-картинка уже окна (обычный фон, рамку окна спрятал плагин, как WindowBackImage): абзац — по строкам автора его шрифтом; рамка окна видна, «затемнение» — как было', async (t) => {
  const { widestLines } = require('../src/utils/gametext.js');
  // Сервер: 1000 строк автора — 995 по 40 знаков, 4 по 60, одна в 120 (вывел за рамку); перевод строки внутри одной 401 — граница строк.
  // Строки возле 99,9-й доли и её место среди них: на нём — строка в 60 знаков
  const msg = (lines, face = '') => [{ code: 101, parameters: [face, 0, 0, 2] }, ...lines.map((l) => ({ code: 401, parameters: [l] }))];
  const map = (list) => ['Map001', { events: [null, { pages: [{ list: [...list, { code: 0, parameters: [] }] }] }] }];
  const L = (n, i) => `${'x'.repeat(n - 4)}${String(i).padStart(4, '0')}`;   // разные строки: язык оригинала — по репликам без повторов
  const lines = [...Array.from({ length: 995 }, (_, i) => L(40, i)), ...Array.from({ length: 4 }, (_, i) => L(60, i)), L(120, 0)];
  const list = [];
  for (let i = 0; i < lines.length; i += 2) list.push(...msg([lines.slice(i, i + 2).join('\n')]));
  const w = widestLines([['Actors', [null]], ['System', {}], map(list)], { latin: true });
  assert.deepStrictEqual([w.lines.text.length, w.lines.text[w.at.text].length, w.lines.face], [17, 60, []]);
  assert.strictEqual(widestLines([map(list)]), null, 'счёт в японских знаках — как было');
  // Разбор английской игры отдаёт строки автора окну игры (widestOf)
  const rig = await wordsService(t);
  const { data } = tlGame(rig.root);
  fs.writeFileSync(path.join(data, 'Map002.json'), JSON.stringify({ displayName: '', note: '', events: [null, { id: 1, name: 'E', note: '', pages: [{ list: [...list, { code: 0, parameters: [] }] }] }] }));
  await rig.db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  assert.strictEqual((await rig.svc.widestOf('G')).lines.text.length, 17);

  // Окно игры (как DUSK FIELD): экран 1440, окно во весь экран сдвинуто на x 350 — место до края экрана 1072. Шрифт игры — 10 px на букву, с нашим
  // RpgTlFont впереди — 12: строки автора меряются шрифтом игры (600), перевод — нашим
  const prev = [global.$gameMessage, global.Window_Message, global.Graphics];
  function Bitmap() {}
  Bitmap.prototype._makeFontNameText = function() { return `${this.fontSize}px RpgTlFont, GameFont`; };
  function W() {}
  Object.assign(W.prototype, {
    padding: 18,
    textWidth(s) { return String(s).length * (/RpgTl/.test(this.contents._makeFontNameText()) ? 12 : 10); },
    windowWidth: () => 1440,
    move(x, y, w2, h) { Object.assign(this, { x, y, width: w2, height: h }); },
    updatePlacement() { this.x = 350; },
    startMessage() { this.seen = Array.from(global.$gameMessage._texts); },
  });
  const text = Array(40).fill('abcdefghi').join(' ');
  const longest = (out) => Math.max(...out.map((l) => l.length * 12));
  try {
    global.Graphics = { boxWidth: 1440 };
    global.Window_Message = W;
    const widest = { text: 0, face: 0, lines: { text: Array(31).fill('x'.repeat(60)), face: [] }, at: { text: 15, face: 0 } };
    new Function('window', 'setInterval', 'setTimeout', 'Window_Base', `${fixesWrapBody()}; setupTranslationWrap();`)({ __RPG: { tl: 'ru', translateText: (x) => x, widest } }, () => 1, () => 1, function() {});
    const say = (frame, bg = 0) => {
      const win = Object.assign(new W(), { x: 0, y: 0, width: 1440, height: 180, contents: Object.assign(new Bitmap(), { fontSize: 26 }) }, frame);
      global.$gameMessage = { _texts: [text], faceName: () => '', background: () => bg };
      W.prototype.startMessage.call(win);
      assert.ok(!Object.prototype.hasOwnProperty.call(win.contents, '_makeFontNameText'), 'шрифт холста вернули');
      return longest(win.seen);
    };
    const mz = say({ frameVisible: false });
    assert.ok(mz <= 600 - 4 && mz > 500, `рамка спрятана (MZ): ${mz}`);
    const mv = say({ _windowFrameSprite: { visible: false } });
    assert.ok(mv <= 600 - 4 && mv > 500, `рамка спрятана (MV): ${mv}`);
    const shown = say({ frameVisible: true });
    assert.ok(shown <= 1072 - 4 && shown > 950, `рамка окна видна: ${shown}`);
    const dim = say({ frameVisible: false }, 1);
    assert.ok(dim <= 1072 - 4 && dim > 950, `затемнение: ${dim}`);
  } finally { [global.$gameMessage, global.Window_Message, global.Graphics] = prev; }
});

test('перевод всех игр: правила реплики поменялись после перевода — тело, как при переводе, и записанный перевод виден («Sketchy Old Fisherman:» был в теле; «Well then:» был подписью; имя из плагина портретов теперь защищено); без записи и с записью под нынешним телом — по-новому', async (t) => {
  const fortune = ['Sketchy Old Fisherman:', "If you're looking for a bench to sit on, there's one on the upper", "deck of the ferry, the lighthouse, the bakery, and the main square."];
  const guard = ['Grumpy Old Guard:', 'You should not be walking around here at night,', 'it is far too dangerous for a girl.'];
  const well = ['Well then:', "let's go to the market and buy", 'some bread for the trip.'];
  const both = ['Tired Old Merchant:', 'I have been selling these wares for years,', 'and nobody ever buys a single thing.'];
  // Имя из плагина портретов (параметр) теперь защищено: тело с ним — не единица, а перевод записан под телом целиком
  const skit = ['Grumble', '-- A grumpy old troll who guards the river bridge', 'all day long, and his temper is known to all.'];
  const { svc, db, calls, data } = await wholeService(t, [...wholeMsg(fortune), ...wholeMsg(guard), ...wholeMsg(well), ...wholeMsg(both), ...wholeMsg(skit)]);
  fs.writeFileSync(path.join(data, '..', 'js', 'plugins.js'), 'var $plugins = [{"name":"TRP_Skit","status":true,"parameters":{"actor3":"Grumble"}}];');
  await db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  const { messageOf } = require('../src/utils/gametext.js');
  assert.deepStrictEqual([messageOf(fortune, () => false).from, messageOf(well, () => false).from], [1, 0], 'нынешнее деление');
  // Переводы, записанные при прежнем делении (у «both» — ещё и при нынешнем: подпись и тело, столько же строк — нынешнее деление)
  await tr(db, 'ru', [
    [fortune.join('\n'), 'Подозрительный рыбак:\nЕсли ищешь, где присесть, скамейка есть на верхней\nпалубе парома, у маяка, у пекарни и на площади.'],
    [well.slice(1).join('\n'), 'давай сходим на рынок и купим\nхлеба в дорогу.'],
    ['Well then:', 'Что ж:'],
    [both.join('\n'), 'Старый торговец:\nСтарое.\nСтарое.'],
    [both.slice(1).join('\n'), 'Я продаю это годами,\nи никто ничего не покупает.'],
    ['Tired Old Merchant:', 'Усталый старый торговец:'],
    [skit.join('\n'), 'Грамбл\n-- Ворчливый старый тролль, что стережёт мост\nвесь день, и его нрав всем известен.'],
  ]);
  const text = await svc.gameText('G');
  assert.ok(text.units.has(fortune.join('\n')) && text.units.has(well.slice(1).join('\n')), 'делим, как при переводе');
  assert.ok(text.units.has(guard.slice(1).join('\n')) && !text.units.has(guard.join('\n')), 'без записи — по-новому');
  assert.ok(text.units.has(both.slice(1).join('\n')) && !text.units.has(both.join('\n')), 'запись под нынешним телом — по-новому');
  const shown = wholeLists(JSON.parse(await svc.overlay('G', 'Map002', fs.readFileSync(path.join(data, 'Map002.json')))))
    .filter((c) => c.code === 401).map((c) => c.parameters[0].replace(/⁠/g, ''));
  assert.deepStrictEqual(shown.slice(10, 13), ['Подозрительный рыбак:', 'Если ищешь, где присесть, скамейка есть на верхней', 'палубе парома, у маяка, у пекарни и на площади.']);
  assert.deepStrictEqual(shown.slice(16, 19), ['Что ж:', 'давай сходим на рынок и купим', 'хлеба в дорогу.']);
  assert.deepStrictEqual(shown.slice(20, 22), ['Я продаю это годами,', 'и никто ничего не покупает.']);
  // Защищённое имя в файле — как было, на экране — кусок перевода реплики
  assert.ok(text.guard('Grumble') && text.units.has(skit.join('\n')));
  assert.deepStrictEqual(shown.slice(22, 25), ['Grumble', '-- Ворчливый старый тролль, что стережёт мост', 'весь день, и его нрав всем известен.']);
  assert.strictEqual((await svc.displayDict('G')).words.Grumble, 'Грамбл');
  // Галерея сцен — так же
  const said = fortune.join('\n');
  assert.strictEqual((await svc.lookup('G', [said])).get(said), 'Подозрительный рыбак:\nЕсли ищешь, где присесть, скамейка есть на верхней палубе парома, у маяка, у пекарни и на площади.');
  // Прогон: записанное в службу не идёт, реплика без записи — идёт
  await svc.translateGame('G', 'ru');
  const sent = calls.flat().join('\n');
  assert.ok(!/Sketchy|upper|market|bread/.test(sent), sent);
  assert.ok(/walking around here/.test(sent), sent);
  // Второй язык после первого — тем же делением, что у записей первого: разбор один на все языки, и записи немецкого ложатся под
  // теми же ключами, что русские (выбор деления по записям всех языков)
  const asked = calls.length;
  await svc.translateGame('G', 'de');
  const pieces = calls.slice(asked).flat();
  assert.ok(pieces.some((x) => /Sketchy Old Fisherman[\s\S]*upper/.test(x)), `подпись — в теле, как у русских записей: ${pieces.join(' | ')}`);
  assert.ok(pieces.some((x) => /market/.test(x)) && !pieces.some((x) => /Well then[\s\S]*market/.test(x)), `«Well then:» — отдельно: ${pieces.join(' | ')}`);
});

// ============================================================================
// Перевод вне data/*.json: файлы реплик плагинов (utils/externText.js, services/translate.js externOf/externFile)
// ============================================================================

// ============================================================================
// Перевод вне data/*.json: файлы реплик плагинов (utils/externText.js, services/translate.js externOf/externFile)
// ============================================================================
// Парсеры самих плагинов — перенесены дословно: по ним видно, что файл с переводом игра читает так же
const extPlugins = {
  // ExternMessage (CsvImportor): «"» ищет следующую «"» без «\» перед ней, «""» не снимает; на «\"» плагин зацикливается — здесь ошибка
  em(text) {
    text = text.replace(/\r\n/g, '\n');
    const result = []; let line = []; let begin = 0; let index;
    const token = (b, n) => (text[b] === '"' ? text.substr(b + 1, n - 2) : text.substr(b, n));
    const push = (i) => { line.push(token(begin, i - begin)); begin = i + 1; };
    const next = (i) => { i = text.indexOf('"', i); if (i > 0 && text[i - 1] === '\\') throw new Error('loop on \\"'); return i; };
    for (index = 0; index < text.length; ++index) {
      const c = text[index];
      if (c === ',') push(index);
      else if (c === '"') { index = next(index + 1); if (index < 0) throw new Error('unclosed quote'); }
      else if (c === '\n') { push(index); result.push(line); line = []; }
    }
    if (index !== begin || line.length > 0) { push(text.length); result.push(line); }
    const map = {};
    for (const l of result) map[l[0]] = l.slice(1);
    return map;
  },
  // DialogFromCSVwithPic: запись — 4 строки, ячейки — split(',') и trim
  dlg(text) {
    const lines = text.split(/\r?\n/); const map = new Map();
    for (let i = 0; i < lines.length; i += 4) {
      if (lines[i].trim() === '') continue;
      const c = lines[i].split(',').map((x) => x.trim());
      const ls = [c[2] || ''];
      for (let k = 1; k < 4; k++) ls.push(i + k < lines.length ? (lines[i + k].split(',').map((x) => x.trim())[2] || '') : '');
      if (c[0]) map.set(c[0], { name: c[1] || '', lines: ls, notes: c.slice(3) });
    }
    return map;
  },
  // Csv.js (MEO) у KNS_CsvReader
  csv(str) {
    const Data = [[]]; let entry = ''; let row = 0; let lock = false;
    for (let i = 0; i < str.length + 1; i++) {
      const char = str[i];
      if (char === undefined) { Data.pop(); break; }
      if (lock && char === '"' && (str[i + 1] === ',' || str[i + 1] === '\n')) { lock = false; continue; }
      else if (!lock && entry === '' && char === '"') { lock = true; continue; }
      if (!lock && (char === ',' || char === '"' && str[i + 1] === ',' || char === '\n')) { Data[row].push(entry); entry = ''; if (char === '\n') { Data.push([]); row++; } }
      else { if (char === '"' && str[i + 1] === '"') i++; entry += char; }
    }
    return Data;
  },
  // TS_ADVsystem: строки стека (пустые и «;» — долой, «\n» буквами — перевод строки)
  adv(text) {
    const out = [];
    for (let l of text.split('\n')) { l = l.replace(/\r$/, '').trim(); if (l === '' || l[0] === ';') continue; out.push(l.replace(/\\n/g, '\n')); }
    return out;
  },
};
const extXor = (s, key = 255) => [...s].map((c) => String.fromCharCode(c.charCodeAt(0) ^ key)).join('');
const extDecode = (b) => (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? b.subarray(3) : b).toString('utf8');

test('перевод вне data: файлы плагинов — без перевода те же байты; с переводом («,», «"», кириллица) парсер плагина видит те же записи, текст на месте; ключи, коды, другие столбцы, BOM, CRLF и шифр — как были', () => {
  const X = require('../src/utils/externText.js');
  const same = (p, buf) => assert.ok(Buffer.compare(p.write(new Map(p.slots.map((s, i) => [i, s.text]))), buf) === 0, 'перевод = оригинал — те же байты');
  const mut = (p) => new Map(p.slots.map((s, i) => [i, `Ж${s.text}, "ё"`]));

  // ExternMessage: BOM, CRLF, имя в «:name[Имя,лицо]», «:script…:end», ссылка «\M[…]», имя — ключ другой строки
  const em = Buffer.from('\uFEFFA1,":name[Alice,face1]\nHello there,\nhow are you?"\r\nB1,Fine.\r\nS1,":script\nvar x = 1;\n:end\nAfter the script"\r\n' +
    'R1,\\M[B1]\r\nAlice,x\r\nN1,":name[Alice]\nKey name"\r\n', 'utf8');
  let p = X.parseExtern(em, { encoding: 'shift_jis', column: 1, lineMax: 4 });
  same(p, em);
  assert.deepStrictEqual(p.slots.map((s) => s.text), ['Hello there,', 'how are you?', 'Fine.', 'After the script', 'x', 'Key name'],
    'имя-ключ строки «Alice» — не текст, «var x» скрипта и «\\M[B1]» — не текст');
  assert.deepStrictEqual(X.parseExtern(Buffer.from('A1,":name[Bob,f]\nHi"\r\n'), {}).slots.map((s) => [s.kind, s.text]), [['speaker', 'Bob'], ['line', 'Hi']]);
  let out = p.write(mut(p));
  assert.deepStrictEqual([...out.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'BOM');
  assert.ok(extDecode(out).includes('\r\n') && !/[^\r]\n[A-Z]\d,/.test(extDecode(out)), 'CRLF между строками — как было');
  let a = extPlugins.em(extDecode(em));
  let b = extPlugins.em(extDecode(out));
  assert.deepStrictEqual(Object.keys(b), Object.keys(a), 'те же ключи');
  for (const k of Object.keys(a)) assert.strictEqual(b[k][0].split('\n').length, a[k][0].split('\n').length, `${k}: строк в ячейке столько же`);
  assert.ok(b.A1[0].startsWith(':name[Alice,face1]\nЖHello there,, “ё”'), b.A1[0]);
  assert.ok(b.S1[0].startsWith(':script\nvar x = 1;\n:end\nЖAfter'), 'скрипт — как был');
  assert.strictEqual(b.R1[0], '\\M[B1]');
  assert.ok(!Object.values(b).some((v) => v[0].includes('"')), 'кавычки перевода — типографские: «"» внутри ячейки подвесил бы плагин');
  const named = X.parseExtern(Buffer.from('A1,":name[Bob,f]\nHi"\r\n'), {});
  assert.ok(extDecode(named.write(new Map([[0, 'Боб, [друг]']]))).includes(':name[Боб‚ (друг),f]'), 'имя: запятая и скобки не режут «:name[…]»');
  // «\» в конце перевода перед закрывающей кавычкой — плагин искал бы кавычку дальше
  const slash = X.parseExtern(Buffer.from('A1,"Hi,\nthere"\r\n'), {});
  assert.doesNotThrow(() => extPlugins.em(extDecode(slash.write(new Map([[1, 'end\\']])))));
  // shift_jis без BOM (как в параметре плагина) — с переводом UTF-8 с BOM: в shift_jis нет «ä»
  const sjis = Buffer.from([0x41, 0x31, 0x2c, 0x82, 0xa0, 0x0d, 0x0a]);
  const q = X.parseExtern(sjis, { encoding: 'shift_jis', column: 1 });
  assert.deepStrictEqual(q.slots.map((s) => s.text), ['あ']);
  assert.strictEqual(q.write(new Map([[0, 'ä']])).toString('utf8'), '\uFEFFA1,ä\r\n');

  // DialogFromCSVwithPic: запись — 4 строки; запятая перевода — «‚», столбцы 3+ (заметки автора) — как были
  const dlg = Buffer.from('1,\\px[114]Emily,Good morning.,note,x\r\n,,How are you?,,\r\n,,,,\r\n,,,,\r\n2,,Second,,\r\n,,,,\r\n,,,,\r\n,,,,\r\n', 'utf8');
  p = X.parseDialog(dlg);
  same(p, dlg);
  assert.deepStrictEqual(p.slots.map((s) => [s.kind, s.text]), [['speaker', 'Emily'], ['line', 'Good morning.'], ['line', 'How are you?'], ['line', 'Second']], 'код перед именем — не имя');
  out = p.write(mut(p));
  a = extPlugins.dlg(extDecode(dlg));
  b = extPlugins.dlg(extDecode(out));
  assert.deepStrictEqual([...b.keys()], [...a.keys()]);
  assert.deepStrictEqual(b.get('1'), { name: '\\px[114]ЖEmily‚ “ё”', lines: ['ЖGood morning.‚ “ё”', 'ЖHow are you?‚ “ё”', '', ''], notes: ['note', 'x'] });
  assert.strictEqual(extDecode(out).split('\r\n').length, extDecode(dlg).split('\r\n').length, 'строк файла столько же');

  // KNS_CsvReader (Csv.js): столбец языка, «/» в конце строки — перенос, скрипт и ключи — как были; запятая — ячейка в кавычках
  const kns = Buffer.from(',,日本語,英語\r\n$map2,,,\r\n$event4,,,\r\n$page1,,,\r\n$text1,$v[1] = 0,"こんにちは/\nよろしく","Hello/\nNice to meet you"\r\n$text2,,"引用""です""",Quote\r\n', 'utf8');
  for (const lang of [0, 1]) {
    p = X.parseKns(kns, { file: 'sheet', lang });
    same(p, kns);
    out = p.write(mut(p));
    a = extPlugins.csv(extDecode(kns).replace(/\r/g, ''));
    b = extPlugins.csv(extDecode(out).replace(/\r/g, ''));
    assert.strictEqual(b.length, a.length);
    a.forEach((r, i) => r.forEach((c, j) => {
      if (j === 2 + lang && /^\$text/.test(r[0]) && c) assert.ok(b[i][j].startsWith('Ж') && b[i][j].includes('“ё”'), `${i}:${j} ${b[i][j]}`);
      else assert.strictEqual(b[i][j], c, `${i}:${j} — как был`);
    }));
  }
  assert.deepStrictEqual(X.parseKns(kns, { file: 'sheet', lang: 1 }).windows.map((w) => w.where), ['$map2.$event4.$page1.$text1', '$map2.$event4.$page1.$text2']);
  assert.strictEqual(X.knsOwner('$map2.$event4.$page1.$text1'), 'Map002.E4');
  assert.strictEqual(X.knsOwner('$common12.$text3'), 'CE12');

  // TS_ADVsystem: XOR TS_Decode — и с переводом XOR; макросы, метки, комментарии и голос «/v001» — как были
  const plain = '@bg f=room\n;note\n*label\n[Alice:/v001]Hello\\nWorld\nNarration\n';
  const adv = Buffer.from(extXor(plain), 'utf8');
  p = X.parseAdv(adv, { key: 255 });
  assert.ok(p.coded);
  same(p, adv);
  assert.deepStrictEqual(p.slots.map((s) => s.text), ['Alice', 'Hello', 'World', 'Narration']);
  out = p.write(new Map([[0, 'Алиса: друг'], [1, 'Привет, "мир"'], [2, 'Мир'], [3, '@не макрос']]));
  const back = extXor(out.toString('utf8'));
  assert.deepStrictEqual(extPlugins.adv(back), ['@bg f=room', '*label', '[Алиса  друг:/v001]Привет, "мир"\nМир', '\u200b@не макрос'], 'реплика с «@» — не макрос');
  assert.strictEqual(X.parseAdv(Buffer.from(plain), { key: 255 }).coded, false, 'обычный текст — без шифра');
  // Реплики «AutMessageLoad» — без макросов: шифр узнаётся по знакам, как у rpg-fixes
  const auto = X.parseAdv(Buffer.from(extXor('\nPush your luck.\n\nOkay then.\n'), 'utf8'), { key: 255 });
  assert.deepStrictEqual([auto.coded, auto.slots.map((x) => x.text)], [true, ['Push your luck.', 'Okay then.']]);
});

// Игра с файлами реплик всех четырёх плагинов: карта 2 зовёт строку ExternMessage, запись диалога, сценарий и строку KNS
function extGame(root, id = 'G') {
  const { data } = tlGame(root);
  const www = path.join(root, id, 'www');
  fs.writeFileSync(path.join(www, 'js', 'plugins.js'), `var $plugins = ${JSON.stringify([
    { name: 'ExternMessage', status: true, parameters: { 'Line Max': '4', 'Csv File Path': 'ExternMessage.csv', 'Csv File Encode': 'shift_jis', 'Default Reference Column Index': '1' } },
    { name: 'DialogFromCSVwithPic', status: true, parameters: {} },
    { name: 'TS_ADVsystem', status: true, parameters: {} },
    { name: 'TS_Decode', status: true, parameters: { Decode: 'true', Key: '255' } },
    { name: 'KNS_CsvReader', status: true, parameters: {} },
  ])};`);
  const head = { code: 101, indent: 0, parameters: ['', 0, 0, 2, ''] };
  const say = (l) => ({ code: 401, indent: 0, parameters: [l] });
  const ev = (k, list) => ({ id: k, name: `EV${k}`, note: '', pages: [{ trigger: 0, list: [...list, { code: 0, indent: 0, parameters: [] }] }] });
  fs.writeFileSync(path.join(data, 'Map002.json'), JSON.stringify({ displayName: '', note: '', events: [null,
    ev(1, [head, say('\\M[A1]')]),
    ev(2, [{ code: 357, indent: 0, parameters: ['DialogFromCSVwithPic', 'showDialogById', '', { dialogId: '2', csvFile: 'Talk.csv' }] }]),
    ev(3, [{ code: 356, indent: 0, parameters: ['AdvLoad s01'] }]),
    ev(4, [head, say('_event_data_base_text_1')]),
  ] }));
  fs.writeFileSync(path.join(data, 'ExternMessage.csv'), '\uFEFFA1,":name[グレタ,face1]\nおはよう、\n元気？"\r\nB1,呼ばれない台詞。\r\n');
  // В событии — «Talk.csv», на диске — «talk.csv»: игры собирают на Windows
  fs.writeFileSync(path.join(data, 'talk.csv'), '1,,一番目の台詞,,\n,,,,\n,,,,\n,,,,\n2,\\px[114]ケン,二番目の台詞,メモ,\n,,続きの台詞,,\n,,,,\n,,,,\n');
  fs.mkdirSync(path.join(www, 'scenario'));
  fs.writeFileSync(path.join(www, 'scenario', 's01.sl'), extXor('@bg f=room\n[グレタ:/v001]シナリオの台詞\n'));
  fs.mkdirSync(path.join(www, 'csv'));
  fs.writeFileSync(path.join(www, 'csv', 'language.csv'), 'jp\nen\n');
  fs.writeFileSync(path.join(www, 'csv', 'sheet.csv'), ',,日本語,英語\r\n$map2,,,\r\n$event4,,,\r\n$page1,,,\r\n$text1,$v[1] = 0,シートの台詞です。,Sheet line.\r\n');
  return { data, www };
}

test('перевод вне data: разбор игры — строки файлов плагинов в тексте игры, заглушки событий — нет; окна — в части события, что их зовёт; подстановка — по записям перевода, без службы; не файл игры и без перевода — null', async (t) => {
  const rig = await wordsService(t);
  const { data, www } = extGame(rig.root);
  await rig.db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  const text = await rig.svc.gameText('G');
  assert.deepStrictEqual([...text.ext.keys()].sort(), ['csv/sheet.csv', 'data/externmessage.csv', 'data/talk.csv', 'scenario/s01.sl']);
  assert.strictEqual(text.ext.get('csv/sheet.csv').opts.lang, 0, 'японская игра — столбец «jp» из csv/language.csv');
  for (const s of ['グレタ', '呼ばれない台詞。', '一番目の台詞', 'ケン', '二番目の台詞', 'シナリオの台詞', 'シートの台詞です。']) assert.ok(text.strings.includes(s), s);
  assert.ok(!text.strings.includes('Sheet line.'), 'столбец другого языка — нет');
  assert.deepStrictEqual(await rig.svc.needOf('G', 'ru', text, ['_event_data_base_text_1']), [], 'ключ строки KNS в событии службе не уходит');
  const has = (part, re) => (text.events.get(part) || []).some((k) => re.test(k));
  assert.ok(has('Map002.E1', /おはよう/) && !has('Map002.E1', /呼ばれない/), 'строка «\\M[A1]» — в событии, другая строка файла — нет');
  assert.ok(has('Map002.E2', /二番目の台詞/) && !has('Map002.E2', /一番目/), 'запись 2 — в событии с командой диалога');
  assert.ok(has('Map002.E3', /シナリオの台詞/) && has('Map002.E4', /シートの台詞/));
  assert.ok(text.parts.get('ext:data/externmessage.csv').includes('呼ばれない台詞。'), 'ничья строка — в части файла');
  assert.ok(text.parts.get('Map002').some((k) => /シナリオ/.test(k)), 'и в части карты');
  assert.strictEqual((await rig.svc.part('G', 'Map002.E2')).left, 3, 'left части считает и окно файла (имя и две строки записи)');
  // Перевод — из записей (общие для всех игр): служба не нужна, подстановка в файлы — по ним
  const rows = text.all.map((k) => [k, k.split('\n').map((l) => `Р${l}`).join('\n')]);
  await tr(rig.db, 'ru', rows);
  rig.svc.version++;
  assert.deepStrictEqual(await rig.svc.needOf('G', 'ru', text, text.events.get('Map002.E2')), [], 'ничего не ждёт службы');
  const file = (rel) => rig.svc.externFile('G', path.join(www, rel), { wait: false });
  const em = extPlugins.em(extDecode(await file('data/ExternMessage.csv')));
  assert.ok(em.A1[0].startsWith(':name[Рグレタ,face1]\n') && em.A1[0].includes('Рおはよう'), em.A1[0]);
  const dlg = extPlugins.dlg(extDecode(await file('data/talk.csv')));
  assert.deepStrictEqual(dlg.get('2'), { name: '\\px[114]Рケン', lines: ['Р二番目の台詞', 'Р続きの台詞', '', ''], notes: ['メモ', ''] });
  assert.deepStrictEqual(extPlugins.adv(extXor((await file('scenario/s01.sl')).toString('utf8'))), ['@bg f=room', '[Рグレタ:/v001]Рシナリオの台詞'], 'шифр — как был');
  assert.deepStrictEqual(extPlugins.csv(extDecode(await file('csv/sheet.csv')).replace(/\r/g, ''))[4], ['$text1', '$v[1] = 0', 'Рシートの台詞です。', 'Sheet line.']);
  assert.strictEqual(await rig.svc.externFile('G', path.join(data, 'Map002.json')), null, 'не файл реплик');
  assert.strictEqual(await rig.svc.externFile('G', path.join(www, 'csv', 'language.csv')), null);
  await rig.db.run("UPDATE game_translation SET lang = '' WHERE id = 'G'");
  assert.strictEqual(await file('data/talk.csv'), null, 'перевод выключен — файл как есть');
  // Файл диалога вне data/ («../x.csv») — не файл игры
  const out = path.join(rig.root, 'G', 'x.csv');
  fs.writeFileSync(out, '1,,外の台詞,,\n');
  const map = JSON.parse(fs.readFileSync(path.join(data, 'Map002.json'), 'utf8'));
  map.events[2].pages[0].list[0].parameters[3].csvFile = '../../x.csv';
  fs.writeFileSync(path.join(data, 'Map002.json'), JSON.stringify(map));
  rig.svc.cache.clear();
  assert.ok(!(await rig.svc.gameText('G')).strings.includes('外の台詞'));
});

test('перевод вне data: сервер игр — файл реплик с переводом и no-cache, без перевода — как есть; по ходу игры сценарий ждёт своего перевода, чтение счёта сцен — нет', async (t) => {
  const { play, root: games, raw, gameUrl } = await mapsRig(t);
  const rig = await wordsService(t);
  rig.svc.setDependencies({ dbService: { get: () => rig.db }, gamesDir: games });
  extGame(games);
  play.setTranslation({ langOf: (id) => rig.svc.langOf(id), overlay: (id, n, r) => rig.svc.overlay(id, n, r), externFile: (id, f, o) => rig.svc.externFile(id, f, o), langs: ['ru'] });
  const url = `${await gameUrl('G')}/www`;
  const orig = fs.readFileSync(path.join(games, 'G', 'www', 'data', 'talk.csv'));
  let r = await raw(`${url}/data/Talk.csv`, {});
  assert.ok(r.status === 200 && Buffer.compare(r.body, orig) === 0, 'перевод выключен — файл как есть');
  await rig.db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  await tr(rig.db, 'ru', [['二番目の台詞', 'Вторая реплика'], ['ケン', 'Кэн']]);
  rig.svc.version++;
  r = await raw(`${url}/data/Talk.csv`, {});
  assert.strictEqual(r.headers['cache-control'], 'no-cache');
  assert.match(r.headers['content-type'], /text\/plain; charset=utf-8/);
  assert.deepStrictEqual(extPlugins.dlg(r.body.toString('utf8')).get('2').lines[0], 'Вторая реплика');
  // По ходу игры: сценарий (игра читает его при реплике) — часть «ext:…»: записан пройденным и встаёт в очередь; чтение счёта сцен — нет
  const entered = [];
  rig.svc.enter = async (id, name) => { entered.push(name); return true; };
  await raw(`${url}/scenario/s01.sl`, {});
  await raw(`${url}/scenario/s01.sl`, { 'x-mimikin-scan': '1' });
  await raw(`${url}/csv/sheet.csv`, {});
  assert.deepStrictEqual(entered, ['ext:scenario/s01.sl'], 'файл, что читают при запуске (KNS), не ждёт');
});

test('перевод вне data: файл реплик — тот же файл и словарь — тот же ответ из памяти, без нового разбора; новая запись перевода — новый ответ', async (t) => {
  const rig = await wordsService(t);
  const { www } = extGame(rig.root);
  await rig.db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  await tr(rig.db, 'ru', [['二番目の台詞', 'Вторая реплика']]);
  rig.svc.version++;
  const file = () => rig.svc.externFile('G', path.join(www, 'data', 'talk.csv'), { wait: false });
  const a = await file();
  assert.deepStrictEqual(extPlugins.dlg(extDecode(a)).get('2').lines.slice(0, 2), ['Вторая реплика', '続きの台詞']);
  // Разбор и запись дают каждый раз новый буфер: тот же объект — значит, из памяти
  assert.strictEqual(await file(), a, 'повтор — из памяти');
  await tr(rig.db, 'ru', [['続きの台詞', 'Продолжение']]);
  rig.svc.version++;
  const b = await file();
  assert.notStrictEqual(b, a, 'словарь другой — разбор заново');
  assert.deepStrictEqual(extPlugins.dlg(extDecode(b)).get('2').lines.slice(0, 2), ['Вторая реплика', 'Продолжение']);
  assert.strictEqual(await file(), b);
});

// Плагин KNS_CsvReader читает свои таблицы так (onLoadSheet — sheet.csv, onLoadCommons — commonSheet.csv): регулярки без якорей,
// номера — строками, повтор места — последняя строка
const knsSheets = (rows) => {
  const sheets = {};
  let m = -1; let e = -1; let p = -1;
  for (const r of rows) {
    if (r[0].length === 0) continue;
    if (/\$map(\d+)/.test(r[0])) { m = RegExp.$1; sheets[m] ||= {}; } else if (/\$event(\d+)/.test(r[0])) e = RegExp.$1;
    else if (/\$page(\d+)/.test(r[0])) p = RegExp.$1; else if (/\$text(\d+)/.test(r[0])) { const t = RegExp.$1; sheets[m][e] ||= {}; sheets[m][e][p] ||= {}; sheets[m][e][p][t] = r; }
  }
  return sheets;
};
const knsCommons = (rows) => {
  const commons = {};
  let cur = {};
  for (const r of rows) {
    if (/\$common(\d+)/.test(r[0])) { const id = RegExp.$1; cur = commons[id] || {}; commons[id] = cur; } else if (/\$text(\d+)/.test(r[0])) cur[RegExp.$1] = r;
  }
  return commons;
};

test('перевод вне data: ячейки таблиц плагинов (cells) — то же значение, что плагин прочтёт из файла с переводом (write); непереведённых нет; место — как его берёт плагин', () => {
  const X = require('../src/utils/externText.js');
  const tries = [(s) => `Ж${s.text}, "ё"`, (s) => `${s.text}\\`, () => 'Боб, [друг]\nи всё'];
  // ExternMessage: «,» «"» перевод строки, «\» в конце ячейки, имя с «,» и «[», «:script», строка короче столбца (берёт первый), столбец 2
  const em = Buffer.from('﻿A1,":name[Alice,face1]\nHello there,\nhow are you?"\r\nB1,Fine.\r\nS1,":script\nvar x = 1;\n:end\nAfter the script"\r\n' +
    'R1,\\M[B1]\r\nT1,one,two\r\nV1,first,"second, quoted",third\r\n', 'utf8');
  for (const column of [1, 2]) {
    const p = X.parseExtern(em, { column, lineMax: 4 });
    for (const f of tries) {
      const all = new Map(p.slots.map((s, i) => [i, f(s)]));
      for (const tr of [all, new Map([...all].filter(([i]) => i % 2))]) {
        const back = extPlugins.em(extDecode(p.write(tr)));
        const cells = p.cells(tr);
        assert.deepStrictEqual(cells.map((c) => c.path).sort(), [...new Set([...tr.keys()].map((i) => p.slots[i].key))].sort(), 'по ячейке на строку с переводом');
        for (const c of cells) assert.strictEqual(back[c.path][c.col], c.value, `столбец ${column}, ${c.path}[${c.col}]`);
      }
    }
    assert.deepStrictEqual(p.cells(new Map()), []);
    assert.deepStrictEqual(p.cells(new Map(p.slots.map((s, i) => [i, s.text]))), [], 'перевод = оригинал — ячеек нет');
    assert.deepStrictEqual(p.cells(new Map([[p.slots.findIndex((s) => s.key === 'V1'), 'Ж']])).map((c) => [c.path, c.col]), [['V1', column === 2 ? 1 : 0]]);
  }
  // KNS_CsvReader: «/\n» — перенос, ячейка с «""» — одним слотом, запятая в ячейке без кавычек, другой язык, «$map02» — «02», повтор места
  const kns = Buffer.from(',,日本語,英語\r\n$map02,,,\r\n$event4,,,\r\n$page1,,,\r\n$text1,$v[1] = 0,"こんにちは/\nよろしく","Hello/\nNice"\r\n' +
    '$text2,,"引用""です""",Quote\r\n$text3,,一行,One\r\n$text3,,二度目,Two\r\n$map3,,,\r\n$event1,,,\r\n$page2,,,\r\n$text1,,地図三,Map three\r\n', 'utf8');
  for (const lang of [0, 1]) {
    const p = X.parseKns(kns, { file: 'sheet', lang });
    for (const f of tries) {
      const tr = new Map(p.slots.map((s, i) => [i, f(s)]));
      const sheets = knsSheets(extPlugins.csv(extDecode(p.write(tr)).replace(/\r/g, '')));
      const cells = p.cells(tr);
      assert.deepStrictEqual(cells.map((c) => c.path.join('.')), ['02.4.1.1', '02.4.1.2', '02.4.1.3', '3.1.2.1'], 'место — как у плагина, повтор — последняя строка');
      for (const c of cells) assert.strictEqual(sheets[c.path[0]][c.path[1]][c.path[2]][c.path[3]][c.col], c.value, `${lang} ${c.path}`);
      assert.ok(cells.every((c) => c.col === 2 + lang));
      // Ячейка без кавычек целиком — с запятой перевода она уходит в кавычки, а не теряет запятую
      if (f === tries[0]) assert.ok(cells[2].value.endsWith(', “ё”'), cells[2].value);
    }
  }
  // commonSheet: строка до «$common» плагин не держит; «$common05» — «05»; DB_* и logsheet — не реплики
  const common = Buffer.from(',,日本語,英語\n$text1,,迷子,Lost\n$common5,,,\n$text1,,共通の台詞,Common\n$common05,,,\n$text2,,"ゼロ/\n次",Zero\n', 'utf8');
  const c = X.parseKns(common, { file: 'commonSheet', lang: 0 });
  const ctr = new Map(c.slots.map((s, i) => [i, `Р${s.text}`]));
  const commons = knsCommons(extPlugins.csv(extDecode(c.write(ctr)).replace(/\r/g, '')));
  assert.deepStrictEqual(c.cells(ctr), [{ path: ['5', '1'], col: 2, value: 'Р共通の台詞' }, { path: ['05', '2'], col: 2, value: 'Рゼロ/\nР次' }]);
  assert.deepStrictEqual([commons['5']['1'][2], commons['05']['2'][2]], ['Р共通の台詞', 'Рゼロ/\nР次']);
  const db = X.parseKns(Buffer.from('id,名前,説明\n$id=1,薬草,回復\n', 'utf8'), { file: 'DB_Item', lang: 0 });
  assert.deepStrictEqual(db.cells(new Map(db.slots.map((s, i) => [i, `Р${s.text}`]))), []);
});

test('перевод вне data: по ходу игры ответ части несёт строки файлов, что игра читает при запуске (ExternMessage, KNS), — ячейками их таблиц; диалог и сценарий — нет; вся игра и без перевода — как раньше; предел; файл разбирается один раз', async (t) => {
  const rig = await wordsService(t);
  const { www } = extGame(rig.root);
  await rig.db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  await rig.db.run("INSERT INTO settings (key, value) VALUES ('tl_mode_G', 'play')");
  rig.svc.playWant = async () => true;
  const text = await rig.svc.gameText('G');
  assert.deepStrictEqual(text.extOwned.get('Map002.E1'), [['data/externmessage.csv', 'A1']]);
  assert.deepStrictEqual(text.extOwned.get('Map002.E4'), [['csv/sheet.csv', '$map2.$event4.$page1.$text1']]);
  assert.ok(!text.extOwned.has('Map002.E2') && !text.extOwned.has('Map002.E3'), 'файлы, что игра читает при реплике, — сами по себе');
  assert.strictEqual((await rig.svc.part('G', 'Map002.E1')).ext, undefined, 'перевода нет — строк нет');
  await tr(rig.db, 'ru', text.all.map((k) => [k, k.split('\n').map((l) => `Р${l}`).join('\n')]));
  rig.svc.version++;
  const e1 = await rig.svc.part('G', 'Map002.E1');
  const file = (rel) => rig.svc.externFile('G', path.join(www, rel), { wait: false });
  const em = extPlugins.em(extDecode(await file('data/ExternMessage.csv')));
  assert.ok(em.A1[0].includes('Рおはよう'));
  assert.deepStrictEqual([e1.left, e1.ext], [0, [{ kind: 'ExternMessage', rows: [['A1', 0, em.A1[0]]] }]], 'ячейка — как плагин прочтёт её из файла с переводом');
  const e4 = await rig.svc.part('G', 'Map002.E4');
  const sheet = extPlugins.csv(extDecode(await file('csv/sheet.csv')).replace(/\r/g, ''));
  assert.deepStrictEqual(e4.ext, [{ kind: 'KNS:sheet', rows: [[['2', '4', '1', '1'], 2, sheet[4][2]]] }]);
  assert.strictEqual(sheet[4][2], 'Рシートの台詞です。');
  for (const name of ['Map002.E2', 'Map002.E3', 'CE1']) assert.strictEqual((await rig.svc.part('G', name))?.ext, undefined, name);
  await file('data/talk.csv');
  await file('scenario/s01.sl');
  assert.deepStrictEqual([...rig.svc.externDocs.keys()].sort(), ['G\ncsv/sheet.csv', 'G\ndata/externmessage.csv'], 'в памяти — только разборы, чьи строки уходят в ответах частей');
  // Разбор файла — один на части и подстановку: новый словарь — новый файл, тот же разбор
  const doc = rig.svc.externDocs.get('G\ndata/externmessage.csv').doc;
  await tr(rig.db, 'ru', [['おはよう、', 'Утро,']]);
  rig.svc.version++;
  assert.ok(extPlugins.em(extDecode(await file('data/ExternMessage.csv'))).A1[0].includes('Утро,'));
  assert.ok((await rig.svc.part('G', 'Map002.E1')).ext[0].rows[0][2].includes('Утро,'));
  assert.strictEqual(rig.svc.externDocs.get('G\ndata/externmessage.csv').doc, doc, 'тот же разбор');
  // Файл поменялся — разбор заново
  fs.appendFileSync(path.join(www, 'data', 'ExternMessage.csv'), 'C1,新しい\r\n');
  await rig.svc.part('G', 'Map002.E1');
  assert.notStrictEqual(rig.svc.externDocs.get('G\ndata/externmessage.csv').doc, doc);
  // Вопросы разом — файл читается и разбирается один раз
  rig.svc.externDocs.clear();
  const reads = t.mock.method(fs.promises, 'readFile');
  const both = await Promise.all([rig.svc.part('G', 'Map002.E1'), rig.svc.part('G', 'Map002.E1')]);
  assert.strictEqual(reads.mock.calls.filter((c) => /ExternMessage\.csv$/.test(String(c.arguments[0]))).length, 1);
  assert.deepStrictEqual(both[0].ext, both[1].ext);
  reads.mock.restore();
  // Предел строк и байт ответа
  rig.svc.playOpts.extRows = 0;
  assert.strictEqual((await rig.svc.part('G', 'Map002.E1')).ext, undefined);
  Object.assign(rig.svc.playOpts, { extRows: 300, extBytes: 20 });
  assert.strictEqual((await rig.svc.part('G', 'Map002.E4')).ext, undefined);
  rig.svc.playOpts.extBytes = 256 * 1024;
  // Вся игра — ответ как раньше; перевод выключен — части нет
  await rig.db.run("UPDATE settings SET value = 'all' WHERE key = 'tl_mode_G'");
  const all = await rig.svc.part('G', 'Map002.E1');
  assert.deepStrictEqual(Object.keys(all).sort(), ['left', 'pages']);
  await rig.db.run("UPDATE game_translation SET lang = '' WHERE id = 'G'");
  assert.strictEqual(await rig.svc.part('G', 'Map002.E1'), null);
});

// Заглушки плагинов для partsRig: ExternMessage раскрывает «\M[ключ]» при показе по своей таблице _map; KNS_CsvReader копирует
// список в setup и показывает вместо заглушки строки $csvSheets / $csvCommons
function emStub(map) {
  const $externMessage = {
    _map: Object.assign([], map), ValueReferenceColumnIndex: 1,
    getValue(k) { const l = this._map[k]; if (!l) return undefined; return l.length <= this.ValueReferenceColumnIndex ? l[0] : l[this.ValueReferenceColumnIndex - 1]; },
  };
  const open = (s, d = 0) => (d > 8 ? s : s.replace(/\\M\[([^\]]*)\]/g, (a, k) => { const v = $externMessage.getValue(k); return v === undefined ? a : open(v, d + 1); }));
  const plugin = (I, env) => {
    I.prototype.command101 = function () {
      if (env.$gameMessage.isBusy()) return false;
      env.shown.push(this.lines(401).map((l) => open(l)).join('\n'));
      this._index++;
      return false;
    };
  };
  return { $externMessage, plugin };
}
function knsStub({ sheets, commons, $dataCommonEvents, mapId = 12 }) {
  const KNS_CsvReader = {
    RE_MESSAGE_CALL: /event_data_base_text_(\d+)(?:-(\d+))?/, RE_COMMON_CALL: /common_database_text_(\d+)(?:-(\d+))?/,
    getEventMessage(m, e, p, t) { const r = sheets[m]?.[e]?.[p]?.[t]; return r ? [r[1], r[2].replace(/\/\n/g, '\n')] : null; },
    getCommonMessage(c, t) { const r = commons[c]?.[t]; return r ? [r[1], r[2].replace(/\/\n/g, '\n')] : null; },
  };
  const plugin = (I, env) => {
    const setup = I.prototype.setup;
    I.prototype.setup = function (list) {
      setup.apply(this, arguments);
      this._knsCommonEventId = $dataCommonEvents.findIndex((c) => c && c.list === list);
      this._list = JSON.parse(JSON.stringify(this._list));
      this._knsMessageMapId = mapId;
      this._knsPageIndex = 1;
    };
    I.prototype.command101 = function () {
      if (env.$gameMessage.isBusy()) return false;
      const line = this._list[this._index + 1].parameters[0];
      const texts = [];
      let m = KNS_CsvReader.RE_MESSAGE_CALL.exec(line);
      const got = [];
      if (m) for (let t = +m[1]; t <= +(m[2] || m[1]); t++) got.push(KNS_CsvReader.getEventMessage(this._knsMessageMapId, this._eventId, this._knsPageIndex, t));
      else if ((m = KNS_CsvReader.RE_COMMON_CALL.exec(line))) got.push(KNS_CsvReader.getCommonMessage(this._knsCommonEventId, +m[1]));
      // Строки нет — плагин её пропускает (пишет в консоль)
      for (const x of got) if (x) texts.push(x[1]);
      const lines = this.lines(401);
      env.shown.push(texts.length ? texts.join('\n') : lines.join('\n'));
      this._index++;
      return false;
    };
  };
  return { KNS_CsvReader, $csvSheets: sheets, $csvCommons: commons, plugin };
}

test('перевод вне data: по ходу игры — rpg-fixes: ExternMessage — оригинал узнаётся по строке за «\\M[ключ]» (цепочкой), ответ кладёт перевод в $externMessage._map до показа; чужие и битые строки — мимо, ключ из переменной — спрашиваем (MV)', async () => {
  const { $externMessage, plugin } = emStub({ A1: ['おはよう。', 'Morning.'], B1: ['Hello.'], C1: ['\\M[A1]'] });
  const npc = { id: 7, pages: [{ list: [...tlSay('\\M[C1]'), tlEnd] }] };
  const sign = { id: 3, pages: [{ list: [...tlSay('\\M[B1]'), tlEnd] }] };
  const odd = { id: 5, pages: [{ list: [...tlSay('\\M[\\V[3]]'), tlEnd] }] };
  const rig = partsRig({ $dataMap: { events: [null, null, null, sign, null, odd, null, npc] }, globals: { $externMessage }, plugins: plugin });
  const it = new rig.Interp();
  it.setup(sign.pages[0].list, 3);
  rig.frame(it);
  assert.deepStrictEqual([rig.shown, rig.asked], [['Hello.'], []], 'за ключом — английский: не спрашиваем');
  it.setup(npc.pages[0].list, 7);
  rig.run(it, 500);
  assert.deepStrictEqual([rig.shown.length, rig.asked], [1, ['mimikin-tl/part/Map012.E7.json']], 'за ключом — японский: ждём часть');
  rig.answer({ pages: [{ list: npc.pages[0].list }], left: 0, ext: [
    { kind: 'ExternMessage', rows: [['A1', 0, 'Доброе утро.'], ['ZZ', 0, 'нет'], ['B1', 5, 'нет'], ['B1', 0, 7], ['B1', -1, 'нет'], ['B1', 0.5, 'нет'], [['B1'], 0, 'нет'], 'B1', null] },
    { kind: 'Другой', rows: [['B1', 0, 'нет']] }, null, { kind: 'KNS:sheet', rows: [[['12', '7'], 2, 'нет']] }, { kind: 'ExternMessage' },
  ] });
  await rig.flush();
  rig.frame(it);
  assert.deepStrictEqual(rig.shown.slice(1), ['Доброе утро.'], 'реплика, что ждала, — переводом');
  assert.deepStrictEqual([$externMessage._map.A1, $externMessage._map.B1, Object.prototype.hasOwnProperty.call($externMessage._map, 'ZZ')], [['Доброе утро.', 'Morning.'], ['Hello.'], false]);
  // Ключ из переменной не прочесть — часть спрашиваем, пока сервер не скажет, что всё переведено
  it.setup(odd.pages[0].list, 5);
  rig.frame(it);
  assert.deepStrictEqual(rig.asked.slice(1), ['mimikin-tl/part/Map012.E5.json']);
  rig.answer({ pages: [{ list: odd.pages[0].list }], left: 0 });
  await rig.flush();
  rig.frame(it);
  it.setup(odd.pages[0].list, 5);
  rig.frame(it);
  assert.deepStrictEqual([rig.shown.length, rig.asked.length], [4, 2]);
  // Без плагина «\M[…]» — просто текст
  const bare = partsRig({ $dataMap: { events: [null, null, null, sign] } });
  const it2 = new bare.Interp();
  it2.setup(sign.pages[0].list, 3);
  bare.frame(it2);
  assert.deepStrictEqual([bare.shown, bare.asked], [['\\M[B1]'], []]);
});

test('перевод вне data: по ходу игры — rpg-fixes: KNS_CsvReader — копия списка из setup узнаётся по событию, заглушка — по строке $csvSheets / $csvCommons, ответ пишет их ячейки и ложится в копию; плагин поставлен позже — обёртка снаружи; дольше 1,5 с не ждём (MV)', async () => {
  const row = (t, ja) => [`$text${t}`, '', ja, 'English'];
  const sheets = { 12: { 7: { 1: { 1: row(1, 'シートの台詞。'), 2: row(2, '二行目。'), 3: row(9, 'ズレた行。') } } } };
  const commons = { 4: { 1: row(1, '共通の台詞。') } };
  const $dataCommonEvents = [null, null, null, null, { id: 4, list: [...tlSay('_common_database_text_1'), tlEnd] }];
  const npc = { id: 7, pages: [{ list: [...tlSay('_event_data_base_text_1-2'), tlEnd] }] };
  const plain = { id: 8, pages: [{ list: [...tlSay('普通の台詞。'), tlEnd] }] };
  const kns = knsStub({ sheets, commons, $dataCommonEvents });
  const rig = partsRig({ $dataMap: { events: [null, null, null, null, null, null, null, npc, plain] }, $dataCommonEvents, globals: kns, plugins: kns.plugin });
  assert.ok(rig.Interp.prototype.setup.__rpgTlCopy, 'setup — снаружи плагина');
  const it = new rig.Interp();
  it.setup(npc.pages[0].list, 7);
  assert.notStrictEqual(it._list, npc.pages[0].list, 'плагин идёт по копии');
  rig.run(it, 500);
  assert.deepStrictEqual([rig.shown, rig.asked], [[], ['mimikin-tl/part/Map012.E7.json']], 'копия — часть своего события, текст — из листа');
  rig.answer({ pages: [{ list: npc.pages[0].list }], left: 0, ext: [{ kind: 'KNS:sheet', rows: [
    [['12', '7', '1', '1'], 2, 'Строка листа.'], [['12', '7', '1', '2'], 2, 'Вторая.'], [['12', '7', '1', '3'], 2, 'нет'], [['12', '7', '1', '2'], 3, 5],
    [['12', '7', '2', '1'], 2, 'нет'], [['12', '7', '1', '1'], 9, 'нет'], ['12', 2, 'нет'], [[], 2, 'нет'],
  ] }, { kind: 'KNS:commonSheet', rows: [[['4', '9'], 2, 'нет']] }] });
  await rig.flush();
  rig.frame(it);
  assert.deepStrictEqual(rig.shown, ['Строка листа.\nВторая.']);
  assert.deepStrictEqual([sheets[12][7][1][1], sheets[12][7][1][3][2], sheets[12][7][2], commons[4][9]], [['$text1', '', 'Строка листа.', 'English'], 'ズレた行。', undefined, undefined], 'чужое место и не текст — мимо');
  // Обычная японская строка в копии: ответ ложится и в копию, что ждала, и в список события
  it.setup(plain.pages[0].list, 8);
  rig.frame(it);
  assert.deepStrictEqual(rig.asked.slice(1), ['mimikin-tl/part/Map012.E8.json']);
  rig.answer({ pages: [{ list: tlCopy(plain.pages[0].list, { '普通の台詞。': 'Обычная реплика.' }) }], left: 0 });
  await rig.flush();
  rig.frame(it);
  assert.deepStrictEqual([rig.shown.at(-1), plain.pages[0].list[1].parameters[0]], ['Обычная реплика.', 'Обычная реплика.']);
  // Общее событие (дочерний интерпретатор): ответа нет 1,5 с — оригинал, игра идёт; опоздавший ответ — к следующему показу
  const child = new rig.Interp(1);
  child.setup($dataCommonEvents[4].list, 7);
  rig.frame(child);
  rig.clock.now += 1400;
  rig.frame(child);
  assert.deepStrictEqual([rig.shown.length, rig.asked.at(-1)], [2, 'mimikin-tl/part/CE4.json']);
  rig.clock.now += 200;
  rig.frame(child);
  assert.strictEqual(rig.shown.at(-1), '共通の台詞。');
  rig.answer({ list: $dataCommonEvents[4].list, left: 0, ext: [{ kind: 'KNS:commonSheet', rows: [[['4', '1'], 2, 'Общая реплика.']] }] });
  await rig.flush();
  child.setup($dataCommonEvents[4].list, 7);
  rig.frame(child);
  assert.deepStrictEqual([rig.shown.at(-1), rig.asked.length], ['Общая реплика.', 3]);
  // Плагин поставил свой setup после нас: копию не видно, пока обёртка не встанет снова — снаружи (раз в секунду)
  const late = knsStub({ sheets: { 12: { 7: { 1: { 1: row(1, '遅い台詞。') } } } }, commons: {}, $dataCommonEvents: [null] });
  const rig2 = partsRig({ $dataMap: { events: [null, null, null, null, null, null, null, npc] }, globals: late });
  late.plugin(rig2.Interp, rig2);
  const it2 = new rig2.Interp();
  it2.setup(npc.pages[0].list, 7);
  rig2.frame(it2);
  // Начало события видно и изнутри (список из данных игры — вопрос сразу), а копию — нет: реплика не ждёт
  assert.deepStrictEqual([rig2.asked, rig2.shown.length], [['mimikin-tl/part/Map012.E7.json'], 1], 'обёртка внутри — копии не видно');
  rig2.tick(1000);
  const top = rig2.Interp.prototype.setup;
  assert.ok(top.__rpgTlCopy);
  rig2.tick(1000);
  assert.strictEqual(rig2.Interp.prototype.setup, top, 'один раз');
  it2.setup(npc.pages[0].list, 7);
  rig2.frame(it2);
  assert.deepStrictEqual(rig2.asked, ['mimikin-tl/part/Map012.E7.json']);
  // Вся игра или перевод выключен — ни executeCommand, ни setup не трогаем
  for (const rpg of [{ tl: 'en', tlMode: 'all' }, { tlMode: 'play' }, {}]) {
    const off = partsRig({ rpg, globals: kns, plugins: kns.plugin });
    assert.ok(!off.Interp.prototype.setup.__rpgTlCopy && off.Interp.prototype.executeCommand === off.plain, JSON.stringify(rpg));
  }
});

// ============================================================================
// Таблицы языков плагинов (utils/langtables.js): плагин пишет базу по номеру поверх перевода — перевод кладём и в таблицу
// ============================================================================
// Разбор CSV — копия parseCSV плагинов таблиц (langchange, Item_lang, Enemy_lang, DestinationLang у Lorena)
function langCsvPlugin(text) {
  const rows = []; let cur = ''; let inQuotes = false; let row = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') { if (inQuotes && text[i + 1] === '"') { cur += '"'; i++; continue; } inQuotes = !inQuotes; continue; }
    if (!inQuotes && (ch === ',' || ch === '\n' || ch === '\r')) {
      if (ch === '\r' && text[i + 1] === '\n') continue;
      row.push(cur); cur = '';
      if (ch === '\n') { rows.push(row); row = []; }
      continue;
    }
    cur += ch;
  }
  if (cur !== '' || row.length) row.push(cur);
  if (row.length) rows.push(row);
  return rows;
}

test('таблицы языков: ROC — только поля базы, типы и термины; реплики, прочие тексты, заметки, номера и отряды — как были', () => {
  const { overlayRoc, rocStrings } = require('../src/utils/langtables.js');
  const bundle = { language: 'zh_tw', actors: [null, { id: 1, name: '艾莉絲', nickname: '', profile: '村裡的劍士。', note: '<Friend:鮑勃>' }],
    items: [null, { id: 1, name: '藥水', description: '回復HP。', note: '<Up:高級藥水>' }], troops: [null, { id: 1, name: '史萊姆', members: [] }],
    skillTypes: ['', '魔法'], terms: { basic: ['等級'], commands: ['戰鬥'], params: ['最大HP'], messages: { victory: '%1勝利！' } },
    talks: { 你好: '你好啊' }, othertexts: { a: '其他文字' }, casttexts: { b: '角色' }, pictures: { c: 'pic' } };
  const raw = JSON.stringify(bundle);
  assert.deepStrictEqual(rocStrings(raw).sort(), ['%1勝利！', '回復HP。', '戰鬥', '最大HP', '村裡的劍士。', '等級', '艾莉絲', '藥水', '魔法'].sort());
  const out = JSON.parse(overlayRoc(raw, (s) => (s === '藥水' ? undefined : `RU ${s}`)));
  for (const k of ['language', 'talks', 'othertexts', 'casttexts', 'pictures', 'troops']) assert.deepStrictEqual(out[k], bundle[k], k);
  assert.deepStrictEqual(out.actors[1], { id: 1, name: 'RU 艾莉絲', nickname: '', profile: 'RU 村裡的劍士。', note: '<Friend:鮑勃>' });
  assert.deepStrictEqual(out.items[1], { id: 1, name: '藥水', description: 'RU 回復HP。', note: '<Up:高級藥水>' }, 'без перевода — как было');
  assert.deepStrictEqual([out.skillTypes, out.terms.commands, out.terms.messages.victory], [['', 'RU 魔法'], ['RU 戰鬥'], 'RU %1勝利！']);
  assert.strictEqual(overlayRoc(raw, () => undefined), null, 'ничего не перевелось — файл как есть');
});

test('таблицы языков: CSV «id, jp, en…» — меняются только ячейки языка оригинала; BOM, CRLF и LF, «,» «""» и «\\n» буквами, части [actors]/[classes], ключи и note — как были; не таблица — null', () => {
  const { csvTable, csvShown, csvSource, overlayCsv, tableFiles } = require('../src/utils/langtables.js');
  const items = '\uFEFFid,jp,en,cn,desc_jp,desc_en,desc_cn,note\r\n1,薬草,Herb,药草,"HPを回復する、少し。",Heals HP,回复HP,<x:1>\r\nhint_914,ヒント,Hint,提示,一行目\\n二行目,Line,行,\n';
  const parts = csvTable(items);
  assert.ok(parts);
  const known = new Set(['薬草', 'HPを回復する、少し。']);
  assert.strictEqual(csvSource(parts, (s) => known.has(s), null), 'jp', 'язык — по строкам, что есть в данных игры');
  assert.strictEqual(csvSource(parts, () => false, 'zh'), 'cn', 'ни одной — по языку игры');
  assert.deepStrictEqual([...csvShown(parts, 'jp')].map((x) => x.text), ['薬草', 'HPを回復する、少し。', 'ヒント', '一行目\n二行目']);
  const out = overlayCsv(items, (s) => `RU "${s}", да`, 'jp');
  assert.ok(out.startsWith('\uFEFF') && (out.match(/\r\n/g) || []).length === 2 && out.endsWith('\n'), 'BOM и концы строк — как были');
  const a = langCsvPlugin(items.replace(/^\uFEFF/, ''));
  const b = langCsvPlugin(out.replace(/^\uFEFF/, ''));
  assert.strictEqual(b.length, a.length);
  a.forEach((r, i) => r.forEach((c, j) => {
    if (i > 0 && (j === 1 || j === 4)) assert.strictEqual(b[i][j].replace(/\\n/g, '\n'), `RU "${c.replace(/\\n/g, '\n')}", да`, `${i}:${j}`);
    else assert.strictEqual(b[i][j], c, `${i}:${j} — как был`);
  }));
  assert.ok(out.includes('"RU ""一行目\\n二行目"", да"'), 'перевод строки — так же буквами');
  // Части «[actors]» и «[classes]» со своей шапкой
  const actors = '[actors]\nid,name_jp,name_en,profile_jp,profile_en\n1,アリス,Alice,剣士,Swordswoman\n[classes]\nid,name_jp,name_en\n1,剣士,Fighter\n';
  assert.deepStrictEqual([...csvShown(csvTable(actors), 'jp')].map((x) => x.text), ['アリス', '剣士', '剣士']);
  assert.strictEqual(overlayCsv(actors, (s) => `RU ${s}`, 'jp'), '[actors]\nid,name_jp,name_en,profile_jp,profile_en\n1,RU アリス,Alice,RU 剣士,Swordswoman\n[classes]\nid,name_jp,name_en\n1,RU 剣士,Fighter\n');
  // Не таблицы языков: реплики Hendrix, CSV-диалог без шапки, DB_* Pinemoor
  for (const t of ['Original,Translation\nこんにちは,Hello\n', '1,,台詞,,\n,,,,\n', '$id=0,free,JPN_NAME,DESCRIPTION,ENG_NAME,DESCRIPTION\n$id=2,,薬草,説明,Herb,Desc\n']) assert.strictEqual(csvTable(t), null, t);
  // Какие файлы — по включённым плагинам: ROC, строка «….csv» в коде, параметр с путём; выключенный, «..» и «${…}» — нет
  const list = [{ name: 'ROC_MultiLanguage', status: true, parameters: {} }, { name: 'Item_lang', status: true, parameters: {} },
    { name: 'DestinationLang', status: true, parameters: { csvPath: 'data/lang/destinations.csv' } }, { name: 'Off_lang', status: false, parameters: { csvPath: 'data/lang/off.csv' } },
    { name: 'Bad', status: true, parameters: { a: '../x.csv', b: 'data/${x}.csv' } }];
  const sources = new Map([['Item_lang', "var f = 'data/lang/items.csv'; var g = `data/${lang}.csv`;"], ['Off_lang', "'data/lang/off2.csv'"], ['Bad', "'../../y.csv'"]]);
  const got = tableFiles(list, sources);
  assert.deepStrictEqual([got.roc, [...got.csv].sort()], [true, ['data/lang/destinations.csv', 'data/lang/items.csv']]);
  assert.strictEqual(tableFiles(list.slice(1), sources).roc, false);
});

// ---- Кэш разбора на диске (utils/parseCache.js, translate.js loadGameText) ----
// Служба, как на сервере: папка кэша и встроенные наборы слов; разбор кладётся на диск сразу (parseMinMs 0). make() — «новый
// запуск» с той же папкой и базой; rig.code — версия кода у следующих запусков (null — по файлам кода), rig.labels — подписи картинок
// из распознавания (pictures.forGame). saved — дождаться записи на диск
async function parseRig(t) {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { TranslateService } = require('../src/services/translate.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-parse-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const games = path.join(root, 'games');
  const cache = path.join(root, 'media', '.tl-parse');
  fs.mkdirSync(games);
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  await db.exec(`CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang))`);
  await db.exec(`CREATE TABLE game_translation (id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, engine TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0,
    check_at INTEGER NOT NULL DEFAULT 0, check_result TEXT NOT NULL DEFAULT '', style TEXT NOT NULL DEFAULT '{}')`);
  await db.exec(`CREATE TABLE terms (game TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL, src TEXT NOT NULL, text TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'word', origin TEXT NOT NULL DEFAULT 'auto', gender TEXT NOT NULL DEFAULT '', prev TEXT NOT NULL DEFAULT '',
    at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game, lang, src))`);
  await db.exec('CREATE TABLE games (id TEXT PRIMARY KEY, shelved_at INTEGER DEFAULT 0)');
  await db.run("INSERT INTO games (id) VALUES ('G')");
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});
  const rig = {
    db, games, cache, code: null, labels: [],
    make: (parseDir = cache) => {
      const svc = new TranslateService();
      svc.setDependencies({ dbService: { get: () => db }, gamesDir: games, parseDir });
      svc.terms.overrides = async () => new Map();
      svc.pictures = { forGame: async () => rig.labels.map((x) => ({ ...x })) };
      svc.parseMinMs = 0;
      svc.parseCode = rig.code;
      return svc;
    },
    // Новый запуск; read — сколько раз он разобрал игру заново
    restart: () => {
      const svc = rig.make();
      return { svc, read: t.mock.method(svc, 'readGameText') };
    },
    saved: (svc) => Promise.all(svc.parseSaving.values()),
  };
  return rig;
}

// Игра для кэша разбора: файлы реплик четырёх плагинов (extGame), реплика из двух строк без мягких границ (единицей — только с записью
// перевода, readGameText: hardStored) и картинка
function parseGame(root) {
  const { data, www } = extGame(root);
  const say = (l) => ({ code: 401, indent: 0, parameters: [l] });
  fs.writeFileSync(path.join(data, 'Map003.json'), JSON.stringify({ displayName: '', note: '', events: [null, { id: 1, name: 'EV1', note: '', pages: [{ trigger: 0, list: [
    { code: 101, indent: 0, parameters: ['', 0, 0, 2, ''] }, say('ねえ。'), say('おはよう。'), { code: 0, indent: 0, parameters: [] }] }] }] }));
  fs.mkdirSync(path.join(www, 'img', 'pictures'), { recursive: true });
  fs.writeFileSync(path.join(www, 'img', 'pictures', '看板.png'), 'PNG');
  return { data, www };
}

// Что лежит в папке: пути, размеры и время — и у папок (новый файл меняет время папки)
function treeSnapshot(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      const st = fs.lstatSync(p);
      out.push([path.relative(dir, p), e.isDirectory() ? 'd' : st.size, st.mtimeMs]);
      if (e.isDirectory()) walk(p);
    }
  };
  walk(dir);
  return out.sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

const PARSE_BODY = 'ねえ。\nおはよう。';
const parsedFields = ({ at, guard, was, used, ...rest }) => rest;

test('перевод: кэш разбора — после перезапуска разбор с диска: без нового разбора, поля те же, защита, was и подстановка — как у свежего; в папке игры ничего не пишется', async (t) => {
  const parseCache = require('../src/utils/parseCache.js');
  for (const build of [parseGame, rocGame]) {
    const rig = await parseRig(t);
    const { data } = build(rig.games);
    await rig.db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
    await rig.db.run("INSERT INTO translations (src, lang, text) VALUES (?, 'ru', 'Слушай.\nПривет.'), ('よかった。', 'ru', 'Хорошо.'), ('アリス', 'ru', 'Алиса')", [PARSE_BODY]);
    const before = treeSnapshot(path.join(rig.games, 'G'));
    const a = rig.make();
    const now = Date.now();
    const fresh = await a.gameText('G', now);
    await rig.saved(a);
    assert.deepStrictEqual(fs.readdirSync(rig.cache), [parseCache.nameOf('G')], build.name);
    if (build === parseGame) assert.ok(fresh.units.has(PARSE_BODY) && fresh.ext.size === 4, 'игра: тело единицей по записи, файлы реплик');
    else assert.ok(fresh.tables.size === 2, 'игра: таблицы языков');
    const { svc: b, read } = rig.restart();
    const loaded = await b.gameText('G', now + 1000);
    assert.strictEqual(read.mock.callCount(), 0, `${build.name}: разбор с диска`);
    assert.strictEqual(loaded.at, now + 1000, 'время разбора — время загрузки: десять минут в памяти — от неё');
    assert.deepStrictEqual(parsedFields(loaded), parsedFields(fresh), build.name);
    const all = new Set([...fresh.strings, ...fresh.display, ...fresh.all, 'ボブ', 'Quest', 'Actor1', 'アイテム', '\\C[4]【アリス】\\C[0]', 'アリス：']);
    for (const s of all) assert.strictEqual(loaded.guard(s), fresh.guard(s), s);
    for (const k of [...fresh.stored.keys(), ...fresh.units.keys(), PARSE_BODY]) assert.strictEqual(loaded.was(k.split('\n')), fresh.was(k.split('\n')), k);
    for (const f of fs.readdirSync(data).filter((x) => /^Map\d+\.json$/.test(x))) {
      const raw = fs.readFileSync(path.join(data, f));
      assert.strictEqual(await b.overlay('G', f.slice(0, -5), raw), await a.overlay('G', f.slice(0, -5), raw), f);
    }
    assert.deepStrictEqual(treeSnapshot(path.join(rig.games, 'G')), before, `${build.name}: папка игры не тронута`);
  }
});

test('перевод: кэш разбора — битый, обрезанный или чужой файл не мешает: разбор заново и новый файл; двадцать запросов разом — один разбор и одна запись, *.tmp не остаётся', async (t) => {
  const parseCache = require('../src/utils/parseCache.js');
  const rig = await parseRig(t);
  parseGame(rig.games);
  const a = rig.make();
  const read = t.mock.method(a, 'readGameText');
  const write = t.mock.method(parseCache, 'write');
  const all = await Promise.all(Array.from({ length: 20 }, () => a.gameText('G')));
  await rig.saved(a);
  assert.deepStrictEqual([read.mock.callCount(), write.mock.callCount(), new Set(all).size], [1, 1, 1]);
  const file = parseCache.fileOf(rig.cache, 'G');
  const good = fs.readFileSync(file);
  const nl = good.indexOf(10);
  const cases = [
    ['обрезан', good.subarray(0, good.length >> 1)],
    ['без тела', good.subarray(0, nl + 1)],
    ['мусор', Buffer.from('not a cache')],
    ['пустой', Buffer.alloc(0)],
    ['чужая версия кода', Buffer.concat([Buffer.from(good.subarray(0, nl).toString().replace(/"code":"[^"]+"/, '"code":"x"') + '\n'), good.subarray(nl + 1)])],
    ['чужая игра', Buffer.concat([Buffer.from(good.subarray(0, nl).toString().replace('"id":"G"', '"id":"H"') + '\n'), good.subarray(nl + 1)])],
    ['тело не gzip', Buffer.concat([good.subarray(0, nl + 1), Buffer.from('garbage')])],
  ];
  for (const [why, bytes] of cases) {
    fs.writeFileSync(file, bytes);
    const { svc, read: again } = rig.restart();
    const text = await svc.gameText('G');
    assert.ok(text?.strings.includes('よかった。'), why);
    assert.strictEqual(again.mock.callCount(), 1, `${why}: разбор заново`);
    await rig.saved(svc);
    const next = rig.restart();
    await next.svc.gameText('G');
    assert.strictEqual(next.read.mock.callCount(), 0, `${why}: новый файл читается`);
  }
  assert.deepStrictEqual(fs.readdirSync(rig.cache), [parseCache.nameOf('G')], 'ни *.tmp, ни лишнего');
  // Битый файл уходит, даже когда новый разбор на диск не идёт (короткий): иначе его читали бы при каждом открытии
  fs.writeFileSync(file, 'not a cache');
  const quick = rig.make();
  quick.parseMinMs = 60000;
  await quick.gameText('G');
  assert.ok(!fs.existsSync(file));
});

test('перевод: кэш разбора — чистка: игра в корзине и на полке — файл долой, сверх предела — давно не открытые (открытие освежает время), *.tmp оборванной записи — долой', async (t) => {
  const parseCache = require('../src/utils/parseCache.js');
  const rig = await parseRig(t);
  parseGame(rig.games);
  for (const id of ['H', 'K']) {
    fs.cpSync(path.join(rig.games, 'G'), path.join(rig.games, id), { recursive: true });
    await rig.db.run('INSERT INTO games (id) VALUES (?)', [id]);
  }
  const has = (id) => fs.existsSync(parseCache.fileOf(rig.cache, id));
  const svc = rig.make();
  for (const id of ['G', 'H', 'K']) await svc.gameText(id);
  await rig.saved(svc);
  assert.deepStrictEqual(['G', 'H', 'K'].map(has), [true, true, true]);
  // Корзина стирает строку игры (services/trash.js), полка ставит shelved_at. Оборванная запись — *.tmp старше 10 минут; свежий — пишется
  await rig.db.run("DELETE FROM games WHERE id = 'H'");
  await rig.db.run("UPDATE games SET shelved_at = 1 WHERE id = 'K'");
  const old = path.join(rig.cache, `${parseCache.nameOf('G')}.1.1.tmp`);
  const writing = path.join(rig.cache, `${parseCache.nameOf('G')}.1.2.tmp`);
  fs.writeFileSync(old, 'x');
  fs.writeFileSync(writing, 'x');
  fs.utimesSync(old, new Date(Date.now() - 11 * 60000), new Date(Date.now() - 11 * 60000));
  assert.strictEqual(await svc.pruneParses(), 3);
  assert.deepStrictEqual([has('G'), has('H'), has('K'), fs.existsSync(old), fs.existsSync(writing)], [true, false, false, false, true]);
  fs.rmSync(writing);
  // Сверх предела: у G время давнее, но его открыли — он свежее K; уходит H, самый давний
  await rig.db.run("INSERT INTO games (id) VALUES ('H')");
  await rig.db.run("UPDATE games SET shelved_at = 0 WHERE id = 'K'");
  const again = rig.make();
  for (const id of ['H', 'K']) await again.gameText(id);
  await rig.saved(again);
  const ago = (id, min) => fs.utimesSync(parseCache.fileOf(rig.cache, id), new Date(Date.now() - min * 60000), new Date(Date.now() - min * 60000));
  ago('G', 30); ago('H', 20); ago('K', 10);
  const { svc: next, read } = rig.restart();
  await next.gameText('G');
  assert.strictEqual(read.mock.callCount(), 0);
  next.parseMax = fs.statSync(parseCache.fileOf(rig.cache, 'G')).size * 2.5;
  assert.strictEqual(await next.pruneParses(), 1);
  assert.deepStrictEqual(['G', 'H', 'K'].map(has), [true, false, true]);
  // Без таблицы игр (не знаем, какие есть) — по играм не чистим, только предел
  await rig.db.exec('DROP TABLE games');
  assert.strictEqual(await next.pruneParses(), 0);
  assert.deepStrictEqual(['G', 'K'].map(has), [true, true]);
  // forget (импорт перевода, новые подписи картинок) — и из памяти, и с диска
  await next.forget('G');
  assert.deepStrictEqual([has('G'), next.cache.has('G')], [false, false]);
});

test('перевод: кэш разбора — неполный разбор (файл не прочитался) на диск не идёт; без папки кэша и с наборами слов тестов — только в памяти, как раньше', async (t) => {
  const parseCache = require('../src/utils/parseCache.js');
  const rig = await parseRig(t);
  parseGame(rig.games);
  const real = fs.promises.readFile;
  const fail = t.mock.method(fs.promises, 'readFile', function (p, ...a) {
    if (/talk\.csv$|Map003\.json$/.test(String(p))) return Promise.reject(Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }));
    return real.call(this, p, ...a);
  });
  const a = rig.make();
  const text = await a.gameText('G');
  await rig.saved(a);
  assert.ok(text.strings.includes('よかった。') && !text.strings.includes('二番目の台詞'), 'разбор — без того, что не прочиталось');
  assert.ok(!fs.existsSync(parseCache.fileOf(rig.cache, 'G')), 'на диск — нет');
  fail.mock.restore();
  const { svc: b, read } = rig.restart();
  assert.ok((await b.gameText('G')).strings.includes('二番目の台詞'));
  assert.strictEqual(read.mock.callCount(), 1);
  await rig.saved(b);
  assert.ok(fs.existsSync(parseCache.fileOf(rig.cache, 'G')));
  // Без папки — ни файла, ни папки; с наборами слов тестов (termPacks) — с диска не берём и не кладём
  fs.rmSync(rig.cache, { recursive: true, force: true });
  const off = rig.make('');
  await off.gameText('G');
  await rig.saved(off);
  const packs = rig.make();
  packs.termPacks = [];
  await packs.gameText('G');
  await rig.saved(packs);
  assert.ok(!fs.existsSync(rig.cache));
  // Короткий разбор (меньше parseMinMs) — тоже только в памяти
  const quick = rig.make();
  quick.parseMinMs = 60000;
  await quick.gameText('G');
  await rig.saved(quick);
  assert.ok(!fs.existsSync(rig.cache));
});

test('перевод: кэш разбора — на диск не кладётся (на месте папки файл, места нет) — игра открывается как без кэша, сбой — в журнал, без повторов; ярлык в никуда в папке игры — отпечаток есть, ожил — другой', async (t) => {
  const parseCache = require('../src/utils/parseCache.js');
  const rig = await parseRig(t);
  const { www } = parseGame(rig.games);
  const failed = () => console.warn.mock.calls.filter((c) => /не записался/.test(String(c.arguments[0]))).map((c) => String(c.arguments[0]));
  // На месте папки кэша — файл: ни папку создать, ни прочесть
  fs.mkdirSync(path.dirname(rig.cache), { recursive: true });
  fs.writeFileSync(rig.cache, 'не папка');
  const a = rig.make();
  assert.ok((await a.gameText('G')).strings.includes('よかった。'));
  await rig.saved(a);
  assert.strictEqual(failed().length, 1);
  assert.strictEqual(a.parseSaving.size, 0);
  // Тот же запуск — из памяти, записи больше не пробует; новый запуск — разбор заново, одна попытка
  await a.gameText('G');
  const { svc: b, read } = rig.restart();
  assert.ok((await b.gameText('G')).strings.includes('よかった。'));
  await b.gameText('G');
  await rig.saved(b);
  assert.deepStrictEqual([read.mock.callCount(), failed().length], [1, 2]);
  // Места на диске нет — то же, и *.tmp не остаётся
  fs.rmSync(rig.cache);
  const real = fs.promises.writeFile;
  const full = t.mock.method(fs.promises, 'writeFile', function (p, ...x) {
    if (String(p).endsWith('.tmp')) return Promise.reject(Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }));
    return real.call(this, p, ...x);
  });
  const c = rig.make();
  assert.ok((await c.gameText('G')).strings.includes('よかった。'));
  await rig.saved(c);
  full.mock.restore();
  assert.match(failed()[2], /ENOSPC/);
  assert.deepStrictEqual(fs.readdirSync(rig.cache), []);
  // Ярлык в никуда среди плагинов — отпечаток считается, разбор идёт; ярлык ожил — отпечаток другой
  const link = path.join(www, 'js', 'plugins', 'Gone.js');
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(path.join(rig.games, 'nowhere.js'), link);
  const dead = await parseCache.treeKey(www);
  assert.ok((await parseCache.treeEntries(www)).some((e) => e[0] === '?' && e[1] === 'js/plugins/Gone.js' && e[2] === 'ENOENT'));
  assert.ok((await rig.make().gameText('G')).strings.includes('よかった。'));
  fs.writeFileSync(path.join(rig.games, 'nowhere.js'), '//');
  assert.notStrictEqual(await parseCache.treeKey(www), dead);
});

test('перевод: кэш разбора — всё, что читает разбор, в ключе: файлы — в отпечатке папки игры целиком (картинки — по имени), модули — в версии кода', async (t) => {
  const parseCache = require('../src/utils/parseCache.js');
  const rig = await parseRig(t);
  // Все читатели сразу: файлы реплик четырёх плагинов, таблицы языков ROC и CSV, файл плагина, картинка
  rocGame(rig.games);
  const pluginsJs = path.join(rig.games, 'G', 'www', 'js', 'plugins.js');
  const roc = fs.readFileSync(pluginsJs, 'utf8');
  const { www } = parseGame(rig.games);
  const list = (src) => JSON.parse(src.replace(/^var \$plugins = /, '').replace(/;\s*$/, ''));
  fs.writeFileSync(pluginsJs, `var $plugins = ${JSON.stringify([...list(fs.readFileSync(pluginsJs, 'utf8')), ...list(roc)])};`);
  const seen = { readFile: [], readdir: [], stat: [], access: [], open: [] };
  const spies = Object.keys(seen).map((k) => {
    const real = fs.promises[k];
    return t.mock.method(fs.promises, k, function (p, ...a) { seen[k].push(path.resolve(String(p))); return real.call(this, p, ...a); });
  });
  const svc = rig.make('');
  const text = await svc.gameText('G');
  for (const s of spies) s.mock.restore();
  assert.ok(text.ext.size === 4 && text.tables.size === 2, 'фикстура: все читатели');
  const entries = await parseCache.treeEntries(www);
  const kind = new Map(entries.map(([k, rel]) => [rel, k]));
  const inside = (p) => p === www || p.startsWith(www + path.sep);
  const rel = (p) => path.relative(www, p).split(path.sep).join('/');
  for (const [k, list] of Object.entries(seen)) {
    for (const p of list) {
      if (p.startsWith(path.join(API, 'src'))) continue;
      assert.ok(inside(p), `${k} ${p}: только под папкой игры с data/`);
    }
  }
  for (const p of seen.readFile) if (fs.existsSync(p)) assert.strictEqual(kind.get(rel(p)), 'f', `прочитан ${rel(p)}: в отпечатке — с размером и временем`);
  for (const p of seen.readdir) if (fs.existsSync(p) && p !== www) assert.strictEqual(kind.get(rel(p)), 'd', `папка ${rel(p)}`);
  assert.strictEqual(kind.get('img/pictures/看板.png'), 'n', 'картинка — по имени');
  // Модули: функции модулей, что зовёт translate.js, — с отметкой «позвали» (до того, как translate.js разберёт их по именам). Всё,
  // что позвал разбор, — в версии кода разбора (parseFiles). Отдельный процесс: в этом модули уже разобраны
  const script = `
    const path = require('path'); const fs = require('fs');
    const src = path.join(process.cwd(), 'src'); const tl = path.join(src, 'services', 'translate.js');
    const used = new Set(); let on = false;
    for (const m of fs.readFileSync(tl, 'utf8').matchAll(/require\\('(\\.\\.?\\/[^']+)'\\)/g)) {
      const file = require.resolve(path.resolve(path.dirname(tl), m[1]));
      const mod = require(file);
      if (!mod || typeof mod !== 'object') continue;
      for (const [k, f] of Object.entries(mod)) if (typeof f === 'function' && !/^[A-Z]/.test(k)) mod[k] = function (...a) { if (on) used.add(path.relative(src, file)); return f.apply(this, a); };
    }
    const { TranslateService, parseFiles } = require(tl);
    (async () => {
      console.log = console.warn = () => {};
      const { open } = require('sqlite'); const sqlite3 = require('sqlite3');
      const db = await open({ filename: ':memory:', driver: sqlite3.Database });
      await db.exec("CREATE TABLE translations (src TEXT, lang TEXT, text TEXT, engine TEXT DEFAULT '', origin TEXT DEFAULT 'machine', at INTEGER DEFAULT 0)");
      const svc = new TranslateService();
      svc.setDependencies({ dbService: { get: () => db }, gamesDir: process.env.TL_GAMES });
      on = true; const text = await svc.readGameText('G', Date.now()); on = false;
      process.stdout.write(JSON.stringify({ used: [...used], code: parseFiles().map((f) => path.relative(src, f)), ok: !!text?.ext?.size }));
      process.exit();
    })();`;
  const { execFileSync } = require('child_process');
  const got = JSON.parse(execFileSync(process.execPath, ['-e', script], { cwd: API, env: { ...process.env, TL_GAMES: rig.games }, encoding: 'utf8', timeout: 60000 }));
  assert.ok(got.ok && got.used.includes('utils/gametext.js'), JSON.stringify(got.used));
  for (const m of got.used) assert.ok(got.code.includes(m), `${m}: разбор зовёт его, а в версии кода его нет — PARSE_UTILS`);
});

// Игра с ROC_MultiLanguage (японский пакет и английский) и таблицей CSV, что называет код плагина («Data/Lang/Items.csv», на диске — строчными)
function rocGame(root) {
  const { data } = tlGame(root);
  const www = path.join(root, 'G', 'www');
  fs.writeFileSync(path.join(www, 'js', 'plugins.js'), `var $plugins = ${JSON.stringify([
    { name: 'ROC_MultiLanguage', status: true, parameters: {} }, { name: 'Item_lang', status: true, parameters: {} }])};`);
  fs.writeFileSync(path.join(www, 'js', 'plugins', 'Item_lang.js'), "var url = 'Data/Lang/Items.csv';");
  fs.mkdirSync(path.join(www, 'languages'));
  fs.writeFileSync(path.join(www, 'languages', 'languages.list'), JSON.stringify([{ name: '日本語', filename: 'jp_jp.json' }, { name: 'English', filename: 'en_us.json' }]));
  const bundle = (names, extra) => JSON.stringify({ actors: [null, { id: 1, name: names[0], nickname: '', profile: '', note: '' }, { id: 2, name: names[1], nickname: '', profile: '', note: '' }],
    items: [null, { id: 1, name: names[2], description: extra, note: '' }, { id: 2, name: names[3], description: '', note: '' }], talks: { a: names[0] } });
  fs.writeFileSync(path.join(www, 'languages', 'jp_jp.json'), bundle(['アリス', 'ボブ', 'ポーション', 'ハイポーション'], 'パックだけの説明'));
  fs.writeFileSync(path.join(www, 'languages', 'en_us.json'), bundle(['Alice', 'Bob', 'Potion', 'Hi-Potion'], 'Pack only'));
  fs.mkdirSync(path.join(data, 'lang'));
  fs.writeFileSync(path.join(data, 'lang', 'items.csv'), 'id,jp,en\r\n1,ポーション,Potion\r\n2,ハイポーション,Hi-Potion\r\n');
  return { data, www };
}

test('таблицы языков: разбор игры — пакет языка оригинала и столбцы CSV, свои строки — с подписями (база); подстановка тем же переводом, защищённое — как было; не таблица и без перевода — null; сервер — no-cache', async (t) => {
  const { play, root: games, raw, gameUrl } = await mapsRig(t);
  const rig = await wordsService(t);
  rig.svc.setDependencies({ dbService: { get: () => rig.db }, gamesDir: games });
  const { data, www } = rocGame(games);
  await rig.db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  const text = await rig.svc.gameText('G');
  assert.deepStrictEqual(Object.fromEntries(text.tables), { 'languages/jp_jp.json': { kind: 'roc', code: undefined }, 'data/lang/items.csv': { kind: 'csv', code: 'jp' } });
  assert.ok(text.ui.includes('パックだけの説明') && text.all.includes('パックだけの説明'), 'своя строка пакета — с базой');
  assert.ok(!text.strings.includes('Pack only'), 'пакет другого языка — нет');
  await tr(rig.db, 'ru', [['アリス', 'Алиса'], ['ボブ', 'Боб'], ['ポーション', 'Зелье'], ['パックだけの説明', 'Только в пакете']]);
  rig.svc.version++;
  const roc = JSON.parse(await rig.svc.overlayTable('G', path.join(www, 'languages', 'jp_jp.json')));
  assert.deepStrictEqual([roc.actors[1].name, roc.actors[2].name, roc.items[1].name, roc.items[1].description, roc.items[2].name, roc.talks.a],
    ['アリス', 'ボブ', 'Зелье', 'Только в пакете', 'ハイポーション', 'アリス'], 'имена защищены скриптом; без перевода и реплики — как были');
  assert.strictEqual(await rig.svc.overlayTable('G', path.join(data, 'lang', 'items.csv')), 'id,jp,en\r\n1,Зелье,Potion\r\n2,ハイポーション,Hi-Potion\r\n');
  assert.strictEqual(await rig.svc.overlayTable('G', path.join(www, 'languages', 'en_us.json')), null);
  assert.strictEqual(await rig.svc.overlayTable('G', path.join(data, 'Items.json')), null);
  // Сервер игр: таблица — с переводом и no-cache; не таблица — обычный файл
  play.setTranslation({ langOf: (id) => rig.svc.langOf(id), overlay: (id, n, r) => rig.svc.overlay(id, n, r), overlayTable: (id, f) => rig.svc.overlayTable(id, f), langs: ['ru'] });
  const url = `${await gameUrl('G')}/www`;
  let r = await raw(`${url}/data/lang/items.csv`, {});
  assert.deepStrictEqual([r.headers['cache-control'], r.body.toString()], ['no-cache', 'id,jp,en\r\n1,Зелье,Potion\r\n2,ハイポーション,Hi-Potion\r\n']);
  r = await raw(`${url}/languages/jp_jp.json`, {});
  assert.strictEqual(JSON.parse(r.body.toString()).items[1].name, 'Зелье');
  r = await raw(`${url}/languages/en_us.json`, {});
  assert.strictEqual(JSON.parse(r.body.toString()).items[1].name, 'Potion');
  await rig.db.run("UPDATE game_translation SET lang = '' WHERE id = 'G'");
  assert.strictEqual(await rig.svc.overlayTable('G', path.join(data, 'lang', 'items.csv')), null, 'перевод выключен');
  r = await raw(`${url}/data/lang/items.csv`, {});
  assert.strictEqual(r.body.toString(), 'id,jp,en\r\n1,ポーション,Potion\r\n2,ハイポーション,Hi-Potion\r\n');
});

test('таблицы языков: заменять нечего — те же байты, и не в UTF-8; сервер — тип и no-cache у CSV и JSON таблиц; data/*.json — подстановкой базы, таблицей их не спрашивают', async (t) => {
  const { play, root: games, raw, gameUrl } = await mapsRig(t);
  const rig = await wordsService(t);
  rig.svc.setDependencies({ dbService: { get: () => rig.db }, gamesDir: games });
  const { data } = rocGame(games);
  // Столбец другого языка — в Latin-1 («café»): строкой из utf8 байт 0xE9 стал бы «�»
  const orig = Buffer.concat([Buffer.from('id,jp,en\r\n1,ポーション,Potion caf'), Buffer.from([0xe9]), Buffer.from('\r\n2,ハイポーション,Hi-Potion\r\n')]);
  fs.writeFileSync(path.join(data, 'lang', 'items.csv'), orig);
  await rig.db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  assert.deepStrictEqual((await rig.svc.gameText('G')).tables.get('data/lang/items.csv'), { kind: 'csv', code: 'jp' });
  const same = await rig.svc.overlayTable('G', path.join(data, 'lang', 'items.csv'));
  assert.ok(Buffer.isBuffer(same) && same.equals(orig), 'перевода нет — файл байт в байт');
  const asked = [];
  const overlaid = [];
  play.setTranslation({ langOf: (id) => rig.svc.langOf(id), overlay: (id, n, r) => { overlaid.push(n); return rig.svc.overlay(id, n, r); },
    overlayTable: (id, f) => { asked.push(path.basename(f)); return rig.svc.overlayTable(id, f); }, langs: ['ru'] });
  const url = `${await gameUrl('G')}/www`;
  let r = await raw(`${url}/data/lang/items.csv`, {});
  assert.ok(r.status === 200 && r.body.equals(orig), 'сервер — те же байты');
  assert.deepStrictEqual([r.headers['content-type'], r.headers['cache-control']], ['text/csv; charset=utf-8', 'no-cache']);
  await tr(rig.db, 'ru', [['ポーション', 'Зелье']]);
  rig.svc.version++;
  r = await raw(`${url}/languages/jp_jp.json`, {});
  assert.deepStrictEqual([r.headers['content-type'], r.headers['cache-control'], JSON.parse(r.body.toString()).items[1].name],
    ['application/json; charset=utf-8', 'no-cache', 'Зелье']);
  r = await raw(`${url}/data/Items.json`, {});
  assert.strictEqual(JSON.parse(r.body.toString())[1].name, 'Зелье');
  assert.deepStrictEqual(overlaid, ['Items'], 'data/*.json — подстановкой базы');
  assert.deepStrictEqual(asked, ['items.csv', 'jp_jp.json'], 'data/*.json таблицей не спрашивают');
});

// ============================================================================
// Метки заметок (gametext NOTE_TEXTS, noteKindsOf): текст, что рисует включённый плагин, — строки игры; ключи — только на экране
// ============================================================================
const NOTE_PLUGINS = ['SceneGlossary', 'StateHelp', 'EnemyBook', 'DescriptionExtend', 'KRD_MZ_NeighborMessage', 'YEP_X_ItemCategories', 'TemplateEvent', 'Keke_VariableActorCommand'];
function notesGame(root, on = true) {
  const { data } = tlGame(root);
  fs.writeFileSync(path.join(root, 'G', 'www', 'js', 'plugins.js'), `var $plugins = ${JSON.stringify(NOTE_PLUGINS.map((name) => ({ name, status: on, parameters: name === 'DescriptionExtend' ? { notePrefix: 'DE_' } : {} })))};`);
  const w = (name, v) => fs.writeFileSync(path.join(data, `${name}.json`), JSON.stringify(v));
  const system = JSON.parse(fs.readFileSync(path.join(data, 'System.json'), 'utf8'));
  w('System', { ...system, skillTypes: ['', 'Craft Skills'] });
  w('Items', [null, { id: 1, name: 'ポーション', description: 'HPを回復する。', note: '<SG説明:森で採れる薬草。\n苦い。>\n<SGカテゴリ:薬,道具>\n<TE:宝箱>\n<Menu Category: 薬品>\n<DE_ExtendDesc:効果は三十秒続く。>' },
    { id: 2, name: 'ハイポーション', description: 'HPを大きく回復する。', note: '' }]);
  w('States', [null, { id: 1, name: '毒', message1: 'は毒にかかった！', note: '<STATE_HELP>\r\n毒に侵されている。\r\n毎ターン傷つく。\r\n</STATE_HELP>\r\n<Category:Buff>' }]);
  w('Enemies', [null, { id: 1, name: 'スライム', note: '<desc1:森に住むスライム。>' }]);
  w('Skills', [null, { id: 1, name: '技', description: '', note: '<コマンド:スキル/Craft Skills,12,技,48>', stypeId: 1 }]);
  w('Map002', { displayName: '', note: '', events: [null, { id: 1, name: 'EV1', note: '<msgText:"こんにちは、旅の人","また来てね">', pages: [{ trigger: 0, list: [{ code: 0, indent: 0, parameters: [] }] }] }] });
  return { data };
}

test('перевод всех игр: метки заметок — текст включённого плагина (словарь, справка состояния, книга врагов, доп. описание с приставкой, реплики рядом) в файл той же меткой; ключи и группы — только на экран; плагины выключены — как раньше; ключ из нескольких слов в метке защищён', async (t) => {
  const rig = await wordsService(t);
  const { data } = notesGame(rig.root);
  await rig.db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  let text = await rig.svc.gameText('G');
  const texts = ['森で採れる薬草。\n苦い。', '効果は三十秒続く。', '毒に侵されている。\n毎ターン傷つく。', '森に住むスライム。', 'こんにちは、旅の人', 'また来てね'];
  for (const s of texts) assert.ok(text.strings.includes(s), s);
  for (const s of ['薬', '道具', '薬品']) assert.ok(text.display.includes(s) && !text.strings.includes(s), `${s}: ключ — на экран`);
  for (const s of ['宝箱', 'Buff']) assert.ok(!text.strings.includes(s) && !text.display.includes(s), `${s}: ключ шаблона и группа состояния — не текст`);
  assert.ok(text.guard('Craft Skills'), '«Craft Skills» из <コマンド:…> защищён: тип навыка ищут по имени');
  const { protect } = require('../src/utils/gametext.js');
  assert.deepStrictEqual(protect('Deals \\C[3]%power\\C[0], MP%mp_cost, 100%off, %s').codes, ['\\C[3]', '%power', '\\C[0]', '%mp_cost', '%s'],
    'подстановки HelpWindow_Extension и «%s» — коды, «100%off» — нет');
  // По ходу игры: страница словаря — своя часть «Notes», не с базой; справка состояния и описание врага — с базой; реплики рядом — с событием
  const base = rig.svc.scopeOf(text).keys;
  assert.ok(text.parts.get('Notes').includes(texts[0]) && !base.has(texts[0]) && !text.parts.get('Items').includes(texts[0]));
  assert.ok(base.has(texts[2]) && base.has(texts[3]) && base.has(texts[1]));
  assert.ok(text.events.get('Map002.E1').includes('また来てね'));
  // Подстановка: перевод в ту же метку; CRLF блока, другие метки и ключи — как были
  await tr(rig.db, 'ru', texts.map((s) => [s, s.split('\n').map((l) => `Р ${l}`).join('\n')]));
  rig.svc.version++;
  const ov = async (name) => JSON.parse((await rig.svc.overlay('G', name, fs.readFileSync(path.join(data, `${name}.json`), 'utf8'))) || 'null');
  assert.strictEqual((await ov('Items'))[1].note, '<SG説明:Р 森で採れる薬草。\nР 苦い。>\n<SGカテゴリ:薬,道具>\n<TE:宝箱>\n<Menu Category: 薬品>\n<DE_ExtendDesc:Р 効果は三十秒続く。>');
  assert.strictEqual((await ov('States'))[1].note, '<STATE_HELP>\r\nР 毒に侵されている。\r\nР 毎ターン傷つく。\r\n</STATE_HELP>\r\n<Category:Buff>');
  assert.strictEqual((await ov('Enemies'))[1].note, '<desc1:Р 森に住むスライム。>', 'запись под текстом метки — та же, что везде');
  assert.strictEqual((await ov('Map002')).events[1].note, '<msgText:"Р こんにちは、旅の人","Р また来てね">');
  await tr(rig.db, 'ru', [['Craft Skills', 'Особые навыки']]);
  rig.svc.version++;
  const sys = await ov('System');
  assert.ok(!sys || sys.skillTypes[1] === 'Craft Skills', 'тип навыка в System.json — как был');
  // Плагины выключены — заметки как раньше: не текст и не меняются
  rig.svc.cache.clear();
  notesGame(rig.root, false);
  text = await rig.svc.gameText('G');
  for (const s of texts) assert.ok(!text.strings.includes(s), s);
  assert.strictEqual(text.noteKinds, null);
  const items = await ov('Items');
  assert.ok(!items || items[1].note === JSON.parse(fs.readFileSync(path.join(data, 'Items.json'), 'utf8'))[1].note);
});

test('перевод всех игр: строка латиницей в переменной, что показывает \\V[n], — только на экран и со своим событием; файл и переменная — как были; не показанная, ключ и японская игра — нет; rpg-fixes подменяет \\V[n] при рисовании, \\\\V[n] — нет', async (t) => {
  const { varRefs, latinVars } = require('../src/utils/gametext.js');
  const set = (n, v) => ({ code: 122, indent: 0, parameters: [n, n, 0, 4, JSON.stringify(v)] });
  const shown = varRefs('{"parameters":["Goal: \\\\V[11]"]} \\\\v[13]', new Set());
  assert.deepStrictEqual([...shown].sort(), [11, 13]);
  const latin = latinVars(shown);
  assert.deepStrictEqual([set(11, 'Find the blue key'), set(12, 'Hidden text here'), set(13, 'door_open'), set(13, 'img/pictures/x'), set(11, 'Forest'), set(11, '$gameParty.gold()')].map(latin),
    ['Find the blue key', null, null, null, 'Forest', null]);
  // Английская игра: строка — на экран (текст команд), в своём событии; в файле — та же
  const rig = await wordsService(t);
  const { data } = tlGame(rig.root);
  const say = (l) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, ''] }, { code: 401, indent: 0, parameters: [l] }];
  const eng = Array.from({ length: 22 }, (_, i) => say(`Line number ${i} of the story.`)).flat();
  const list = [set(11, 'Find the blue key'), set(12, 'Hidden text here'), ...say('Goal: \\V[11]'), ...eng, { code: 0, indent: 0, parameters: [] }];
  fs.writeFileSync(path.join(data, 'Map002.json'), JSON.stringify({ displayName: '', note: '', events: [null, { id: 1, name: 'EV1', note: '', pages: [{ trigger: 0, list }] }] }));
  await rig.db.run("INSERT INTO game_translation (id, lang) VALUES ('G', 'ru')");
  const text = await rig.svc.gameText('G');
  assert.strictEqual(text.source, null);
  assert.ok(text.commandOnly.has('Find the blue key') && text.display.includes('Find the blue key') && !text.strings.includes('Find the blue key'));
  assert.ok(text.events.get('Map002.E1').includes('Find the blue key') && !rig.svc.scopeOf(text).keys.has('Find the blue key'), 'с событием, не с базой');
  assert.ok(!text.all.includes('Hidden text here'), '\\V[12] нигде нет — службе не уходит');
  await tr(rig.db, 'ru', [['Find the blue key', 'Найди синий ключ']]);
  rig.svc.version++;
  const out = await rig.svc.overlay('G', 'Map002', fs.readFileSync(path.join(data, 'Map002.json'), 'utf8'));
  assert.ok(!out || JSON.parse(out).events[1].pages[0].list[0].parameters[4] === '"Find the blue key"', 'переменная в файле — та же');
  assert.strictEqual((await rig.svc.displayDict('G')).words['Find the blue key'], 'Найди синий ключ');
  // rpg-fixes: «\V[11]» — переводом при рисовании, переменная — как была; «\\V[11]» (косая буквой) и число — как есть
  const body = fixesBody('setupTranslationDisplay');
  class XMLHttpRequest { open() {} send() { this.status = 200; this.responseText = '{}'; } }
  class Window_Base { convertEscapeCharacters(t) { return `E:${t}`; } drawTextEx(t) { return t; } }
  const vars = { 11: 'Find the blue key', 12: 7 };
  const $gameVariables = { value: (n) => vars[n] };
  const rpg = { tl: 'ru', tlMode: 'play' };
  new Function('window', 'XMLHttpRequest', 'setInterval', 'setTimeout', 'Window_Base', '$gameVariables', `${body}; setupTranslationDisplay();`)(
    { __RPG: rpg }, XMLHttpRequest, () => 0, () => 0, Window_Base, $gameVariables);
  rpg.addWords({ 'Find the blue key': 'Найди синий ключ\\!' });
  const w = new Window_Base();
  assert.strictEqual(w.convertEscapeCharacters('Goal: \\V[11] (\\v[12])'), 'E:Goal: Найди синий ключ\\\\! (\\v[12])', 'обратная косая перевода — буквами');
  assert.strictEqual(w.convertEscapeCharacters('\\\\V[11]'), 'E:\\\\V[11]');
  assert.strictEqual(vars[11], 'Find the blue key');
});

test('нейросеть: askJSON — цену запроса берём у самой службы (usage.cost, OpenRouter), когда своей таблицы цен на неё нет; у DeepSeek — по таблице', async (t) => {
  const { base } = await fakeLLM(t, () => ({ content: { ok: true }, usage: { prompt_tokens: 5200, completion_tokens: 180, cost: 0.0019 } }));
  const other = await llm.askJSON({ system: 'S', user: 'u' }, { base, model: 'vendor/model', key: 'k' }, { fetch: nativeFetch, backoff: [1] });
  assert.strictEqual(other.cost, 0.0019);
  const ds = await llm.askJSON({ system: 'S', user: 'u' }, { base: llm.DEEPSEEK.base, model: llm.DEEPSEEK.model, key: 'k' },
    { fetch: (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init), backoff: [1] });
  assert.ok(ds.cost > 0 && ds.cost !== 0.0019, `у DeepSeek — своя таблица: ${ds.cost}`);
});

test('нейросеть: askJSON — один запрос без «размышления» у DeepSeek, ответ объектом и цена; не JSON — null; 402 и 401 — ошибка', async (t) => {
  const { base, seen } = await fakeLLM(t, (body, user, n) => (n === 1 ? { content: '```json\n{"text": "Готово"}\n```' } : n === 2 ? { content: 'просто слова' }
    : n === 3 ? { status: 402, text: '{"error":{"message":"Insufficient Balance"}}' } : { status: 401, text: '{}' }));
  const c = { base, model: 'm1', key: 'k1' };
  const r = await llm.askJSON({ system: 'S', user: { a: 1 }, maxTokens: 100 }, c, { fetch: nativeFetch, backoff: [1] });
  assert.deepStrictEqual(r.json, { text: 'Готово' });
  assert.deepStrictEqual(r.usage, { prompt: 100, completion: 20, cached: 60 });
  assert.strictEqual(r.cost, 0, 'своя модель на этой машине (подставная служба слушает 127.0.0.1) — бесплатно; чужая служба без цены — null, это в «спросить игру»');
  assert.deepStrictEqual([seen[0].body.max_tokens, seen[0].body.thinking, seen[0].body.response_format, JSON.parse(seen[0].body.messages[1].content)], [100, undefined, { type: 'json_object' }, { a: 1 }]);
  assert.strictEqual((await llm.askJSON({ system: 'S', user: 'u' }, c, { fetch: nativeFetch, backoff: [1] })).json, null);
  await assert.rejects(llm.askJSON({ system: 'S', user: 'u' }, c, { fetch: nativeFetch, backoff: [1] }), (e) => e.status === 402 && e.quota === true);
  await assert.rejects(llm.askJSON({ system: 'S', user: 'u' }, c, { fetch: nativeFetch, backoff: [1] }), (e) => e.status === 401);
  // DeepSeek: без «размышления», цена по их таблице
  const ds = llm.llmConfig('sk-test0123456789abcdef');
  const fetch = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base.replace(/\/v1$/, '')), init);
  const { base: base2, seen: seen2 } = await fakeLLM(t, () => ({ content: { text: 'x' } }));
  const fetch2 = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base2), init);
  const d = await llm.askJSON({ system: 'S', user: 'u' }, ds, { fetch: fetch2 });
  assert.deepStrictEqual(seen2[0].body.thinking, { type: 'disabled' });
  assert.ok(d.cost > 0, 'цена DeepSeek посчитана');
  assert.ok(typeof fetch === 'function');
  const est = llm.estimateAsk({ requests: 10, prompt: 1000, cached: 300, completion: 80 }, ds);
  assert.ok(est.usd[0] > 0 && est.usd[1] === est.usd[0] * 2 && est.sec > 0, JSON.stringify(est));
  assert.strictEqual(llm.estimateAsk({ requests: 1, prompt: 10 }, c).usd, null);
});

test('О чём игра: без ключей — ничего; нейросеть — строки и перевод описания, цена до начала; описание сменилось — устарело; about_llm — сам; DeepL — только описание', async (t) => {
  const about = require('../src/services/gameAbout.js');
  const gallery = require('../src/services/gallery.js');
  const secrets = require('../src/utils/secrets.js');
  const { setOption } = require('../src/utils/options.js');
  const db = await b2Db(t);
  const ID = 'About_Game';
  const JA = '灯台守リラは手紙を届けるために港町で暮らすことになった。\n昼は配達、夜は灯台の仕事。';
  await db.run("INSERT INTO games (id, title, description) VALUES (?, 'About Title', ?)", [ID, JA]);
  t.mock.method(gallery, 'cast', async () => ({ scenes: { names: [['リラ', 5], ['バーテン', 2]] } }));
  const owner = { id: 'owner', isOwner: true };
  const nora = { id: 'u0123456789abcdef', isOwner: false };
  const sent = [];
  const tl = b2Translate({ send: async (engine, batch, texts, lang) => { sent.push([engine, texts, lang]); return texts.map((x) => `DE:${x}`); } });
  Object.assign(about.deps, { translate: tl, backoff: [1] });
  t.after(() => Object.assign(about.deps, { translate: null, fetch: null, backoff: null }));
  t.after(() => setOption('about_llm', null));

  assert.deepStrictEqual(await about.about(ID, 'ru', owner), { about: null, desc: null, engine: null, stale: false, can: { llm: false, deepl: false } });
  assert.strictEqual(await about.make(ID, 'ru'), null, 'нечем');
  assert.strictEqual(await about.about('Nope', 'ru', owner), null);

  const { base, seen } = await fakeLLM(t, (body, user) => (/ZQX/.test(user.description) ? { content: { about: '', desc: '' } }
    // Короткое английское — «перевод» английским же, чуть иначе (так отвечала настоящая нейросеть)
    : /tavern story/.test(user.description) ? { content: { about: 'A tavern story.\nCards decide.', desc: user.description.replace('fate', 'destiny') } }
    : { content: { about: 'Лира работает в таверне, чтобы вернуть долг.\nДнём приключения, ночью работа.', desc: user.translate ? 'Искательница приключений Лира работает в таверне.' : '' } }));
  b2Key(t, 'sk-test0123456789abcdef');
  about.deps.fetch = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init);
  const ask = await about.about(ID, 'ru', owner);
  assert.deepStrictEqual([ask.about, ask.can, seen.length], [null, { llm: true, deepl: false }, 0], 'about_llm выключен — само не делается');
  assert.ok(ask.price.usd > 0 && ask.price.usd < 0.01, JSON.stringify(ask.price));
  assert.strictEqual(await about.make(ID, 'ru'), 'llm');
  assert.strictEqual(seen.length, 1);
  assert.deepStrictEqual([seen[0].user.translate, seen[0].user.cast, seen[0].body.thinking], [true, ['リラ', 'バーテン'], { type: 'disabled' }]);
  assert.ok(tl.spent.length === 1 && tl.spent[0][1] > 0, '$ — в счётчик месяца');
  const done = await about.about(ID, 'ru', owner);
  assert.deepStrictEqual([done.about, done.desc, done.engine, done.stale, done.price], ['Лира работает в таверне, чтобы вернуть долг.\nДнём приключения, ночью работа.', 'Искательница приключений Лира работает в таверне.', 'llm', false, undefined]);
  // Человеку — то же, но без цены и кнопок
  assert.deepStrictEqual(await about.about(ID, 'ru', nora), { about: done.about, desc: done.desc, engine: 'llm', stale: false });
  // Описание сменилось — устарело, цена снова видна; about_llm включён — делается само при открытии
  await db.run('UPDATE games SET description = ? WHERE id = ?', [`${JA}\n新しい章`, ID]);
  const stale = await about.about(ID, 'ru', owner);
  assert.deepStrictEqual([stale.stale, stale.about, !!stale.price], [true, done.about, true]);
  setOption('about_llm', true);
  const auto = await about.about(ID, 'ru', nora);
  assert.deepStrictEqual([auto.stale, seen.length], [false, 2]);
  // Ответ без строк — ничего не записано; само (about_llm) — не раньше чем через час
  await db.run("INSERT INTO games (id, title, description) VALUES ('About_Bad', 'Bad', 'ZQX 説明文です。')");
  assert.deepStrictEqual([(await about.about('About_Bad', 'ru', nora)).about, (await about.about('About_Bad', 'ru', nora)).about, seen.length], [null, null, 3]);
  // Описание уже на языке человека — переводить нечего
  await db.run("INSERT INTO games (id, title, description) VALUES ('About_En', 'En', ?)", ['Lira works in a tavern to pay off her debt. By day she goes on adventures, by night she serves drinks in the old tavern of the town, and the regulars tell her their stories when the night is long.']);
  setOption('about_llm', null);
  await about.make('About_En', 'en');
  assert.deepStrictEqual([seen.at(-1).user.translate, (await about.about('About_En', 'en', owner)).desc], [false, null]);
  // Короткое английское язык не узнаёт (меньше 20 слов) — просим перевод, но «перевод» почти слово в слово не храним
  await db.run("INSERT INTO games (id, title, description) VALUES ('About_Short', 'Short', ?)", ['A short tavern story where cards guide your fate.']);
  await about.make('About_Short', 'en');
  const short = await about.about('About_Short', 'en', owner);
  assert.deepStrictEqual([seen.at(-1).user.translate, short.about, short.desc], [true, 'A tavern story.\nCards decide.', null]);
  assert.strictEqual(about.sameText('Escape from a farm run by goblins!', 'Flucht von einer Farm, die von Goblins betrieben wird!'), false, 'настоящий перевод');

  // Без нейросети, с DeepL — только описание, по строкам; уже на языке человека — DeepL нечего делать
  secrets.setSavedSecret('llm', '');
  secrets.setSavedSecret('deepl', 'k:fx');
  t.after(() => secrets.setSavedSecret('deepl', ''));
  const viaDeepl = await about.about(ID, 'de', owner);
  assert.deepStrictEqual([viaDeepl.can, viaDeepl.price], [{ llm: false, deepl: true }, { chars: JA.length + 5 }]);
  assert.strictEqual(await about.make(ID, 'de'), 'deepl');
  assert.deepStrictEqual(sent, [['deepl', ['灯台守リラは手紙を届けるために港町で暮らすことになった。', '昼は配達、夜は灯台の仕事。', '新しい章'], 'de']]);
  const de = await about.about(ID, 'de', owner);
  assert.deepStrictEqual([de.about, de.desc, de.engine], [null, 'DE:灯台守リラは手紙を届けるために港町で暮らすことになった。\nDE:昼は配達、夜は灯台の仕事。\nDE:新しい章', 'deepl']);
  assert.strictEqual(await about.make('About_En', 'en'), null);
  assert.deepStrictEqual((await about.about('About_En', 'en', owner)).can, { llm: false, deepl: false });
});
test('окно игры: короткая форма — команда меню первым словом («Использовать», «Просмотр», «View») может уйти, если предмет команды на месте; главное слово — нет', () => {
  const { shortOk, shortWhy } = require('../src/utils/shortforms.js');
  const ok = (full, short) => shortOk(full, short, [...short].length);
  // WILLOW GLEN: записанные «Снаряж.» и «Статус» правило первого слова отсеяло, и «Использовать сн…» обрезал край окна
  assert.deepStrictEqual([ok('Использовать снаряжение', 'Снаряж.'), ok('Просмотр статуса', 'Статус'), ok('Управление оружием', 'Оружие'),
    ok('View Status', 'Status'), ok('Use Items', 'Items'), ok('Ausrüstung verwenden', 'Ausrüstung'), ok('Использовать снаряжение', 'Использ. снаряж.')],
  ['Снаряж.', 'Статус', 'Оружие', 'Status', 'Items', 'Ausrüstung', 'Использ. снаряж.']);
  // Без команды — предмет по тому же правилу: начало слова, от трёх букв; одной команды мало; синоним — нет
  for (const [full, short] of [['Использовать снаряжение', 'Экип.'], ['Использовать снаряжение', 'Сн.'], ['Use Items', 'Things'], ['Сражаться', 'Бой'],
    ['Спросить о задании', 'Задание'], ['Повелитель демонов', 'Демон'], ['Метательные навыки', 'Метан.'], ['Айник (не может сражаться)', 'Айник (не боец)'],
    ['Throwing Tricks', 'Skills'], ['Громкость музыки', 'Музыка']]) assert.strictEqual(ok(full, short), '', `${full} → ${short}`);
  assert.match(shortWhy('Повелитель демонов', 'Демон'), /первое слово «Повелитель»/);
  assert.match(shortWhy('Использовать снаряжение', 'Экип.'), /первое слово «Использовать»/, 'причина — по полному названию');
});

test('окно игры: короткая форма — обрубок без точки от четырёх букв, скобка с парой, без предлога в конце (WILLOW GLEN, повторный запрос)', () => {
  const { shortOk, shortWhy } = require('../src/utils/shortforms.js');
  const ok = (full, short) => shortOk(full, short, [...short].length);
  // Ответ DeepSeek на повторный запрос WILLOW GLEN: «Пре», «Вый», «Под» читаются опечаткой, у «Спрос о» пропало, о чём спросить, у «(Нет пред.
  // для» скобка без пары. Немецкий и английский — то же
  for (const [full, short] of [['Предметы', 'Пре'], ['X: Выйти', 'X: Вый'], ['Z: Подтвердить', 'Z: Под'], ['Спросить о задании', 'Спрос о'],
    ['(Нет предметов для подарка)', '(Нет пред. для'], ['(Сейчас нет заданий)', '(Сейч. нет'], ['Herrscher der Dämonen', 'Herrscher der'],
    ['Potion of healing', 'Potion of'], ['Inventory', 'Inv']]) assert.strictEqual(ok(full, short), '', `${full} → ${short}`);
  assert.match(shortWhy('Предметы', 'Пре'), /обрубок «Пре» короче четырёх букв/);
  assert.match(shortWhy('(Нет предметов для подарка)', '(Нет пред. для'), /скобка «\(» без пары/);
  assert.match(shortWhy('Спросить о задании', 'Спрос о'), /обрывается на «о»/);
  // Годны: обрубок с точкой от трёх букв, без точки — от четырёх, скобка закрыта, предлог внутри; записанные «Снаряж.», «Статус»,
  // «Айник» — по-прежнему
  assert.deepStrictEqual([ok('Предметы', 'Пред.'), ok('Предметы', 'Предм'), ok('Z: Подтвердить', 'Z: Подтв.'), ok('(Нет предметов для подарка)', '(Нет пред.)'),
    ok('Спросить о задании', 'Спрос. о зад.'), ok('Материалы для улучшения', 'Матер. для улучш.'), ok('Использовать снаряжение', 'Снаряж.'),
    ok('Просмотр статуса', 'Статус'), ok('Айник (не может сражаться)', 'Айник')],
  ['Пред.', 'Предм', 'Z: Подтв.', '(Нет пред.)', 'Спрос. о зад.', 'Матер. для улучш.', 'Снаряж.', 'Статус', 'Айник']);
});

// Игра RPG Maker для подписей чит-меню: data/ рядом с img в своей временной папке, подписи — в своей _media
function cheatNamesRig(t, id) {
  const gallery = require('../src/services/gallery.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cheat-names-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const www = path.join(dir, id, 'www');
  fs.mkdirSync(path.join(www, 'img'), { recursive: true });
  fs.mkdirSync(path.join(www, 'data'), { recursive: true });
  const prevMedia = gallery.mediaDir;
  gallery.mediaDir = path.join(dir, '_media');
  t.after(() => { gallery.mediaDir = prevMedia; });
  t.mock.method(gallery, 'contentRoot', async (x) => (x === id ? www : null));
  const put = (name, value) => fs.writeFileSync(path.join(www, 'data', name), JSON.stringify(value));
  const cmd = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  // Переменные: 1 и 5 — одно имя (спросится раз), 2 — «EV012», 3 — пустая, 4 — деньги; переключатели: 1 — сцена, 2 и 3 — заглушка и разделитель
  const system = (v4 = '\\C[2]所持金\\C[0]') => put('System.json', { variables: ['', '好感度_リラ', 'EV012', '', v4, '好感度_リラ'], switches: ['', '鍛冶場シーン確認済', '予約', '↓ストーリー↓'] });
  system();
  put('Actors.json', [null, { id: 1, name: 'リラ' }]);
  put('MapInfos.json', [null, { id: 1, name: '酒場' }]);
  put('Map001.json', { displayName: '', events: [null, { id: 1, name: 'リラ', pages: [
    { conditions: { switch1Valid: true, switch1Id: 1 }, list: [cmd(101, ['', 0, 0, 2]), cmd(401, ['リラ「ありがとう！」']), cmd(122, [1, 1, 1, 0, 1]),
      cmd(111, [1, 4, 0, 100, 1]), cmd(121, [1, 1, 0]), cmd(412), cmd(0)] }] }] });
  put('CommonEvents.json', [null, { id: 1, name: 'お金', list: [cmd(401, ['所持金：\\V[4]G']), cmd(355, ['$gameVariables.setValue(4, 0)']), cmd(0)] }]);
  return { www, system, media: gallery.mediaDir };
}

test('Подписи читов: цена до начала, пустые и заглушки не спрашиваются, одно имя — раз; в запросе места и реплики; хранится по имени и языку', async (t) => {
  const names = require('../src/services/cheatNames.js');
  const ID = 'Cheat_Names';
  const rig = cheatNamesRig(t, ID);
  // Без ключа — кнопки нет и подписывать нечем
  const bare = await names.state(ID, 'ru', { owner: true });
  assert.deepStrictEqual(bare, { labels: { v: {}, s: {} }, state: 'idle', done: 0, total: 0 });
  await assert.rejects(names.start(ID, 'ru'), (e) => e.status === 409 && e.reason === 'no-engine');

  const { base, seen } = await fakeLLM(t, () => ({ content: { v1: { t: '«Симпатия Лиры»', g: 'love' }, v4: { t: 'Деньги', g: 'cash' }, s1: { t: '鍛冶場', g: 'scene' } } }));
  b2Key(t, `${base}|m1|k1`);
  const tl = b2Translate();
  // Имена героев — как в «Кто есть кто» (people.shownNames): модель сама решала, «Рина» или «Лина»
  Object.assign(names.deps, { translate: tl, fetch: nativeFetch, backoff: [1], names: async (id, l) => new Map(id === ID && l === 'ru' ? [['リラ', 'Лира']] : []) });
  t.after(() => Object.assign(names.deps, { translate: null, fetch: null, backoff: null, names: null }));
  const before = await names.state(ID, 'ru', { owner: true });
  assert.deepStrictEqual([before.price.todo, before.price.usd], [3, null], 'три имени со смыслом; цены своей службы не знаем');
  assert.strictEqual((await names.state(ID, 'ru')).price, undefined, 'не владельцу — без цены и кнопки');

  const started = await names.start(ID, 'ru');
  assert.deepStrictEqual([started.state, started.total], ['running', 3]);
  await names.running(ID);
  assert.strictEqual(seen.length, 1, 'одна пачка');
  const { user, body } = seen[0];
  assert.deepStrictEqual(user.items.map((x) => [x.id, x.kind, x.name]), [['v1', 'variable', '好感度_リラ'], ['v4', 'variable', '所持金'], ['s1', 'switch', '鍛冶場シーン確認済']]);
  assert.deepStrictEqual(user.actors, [{ name: 'リラ', as: 'Лира' }]);
  assert.match(body.messages[0].content, /an actor's name — exactly its "as" when given/);
  const [v1, v4, s1] = user.items;
  assert.deepStrictEqual([v1.ops, v1.n, v1.use], [['+1'], 1, ['酒場/リラ — リラ「ありがとう！」']]);
  assert.deepStrictEqual(v4.ops, ['if ≥100', 'shown', 'script'], 'условие, «\\V[4]» в реплике и скрипт');
  assert.ok(v4.use.some((u) => u.includes('所持金：#G')), JSON.stringify(v4.use));
  assert.deepStrictEqual(s1.ops, ['page if ON', 'ON']);
  assert.strictEqual(Object.keys(user).at(-1), 'answer_language', 'язык ответа — последним');
  assert.ok(/Russian/.test(body.messages[0].content) && !/リラ/.test(body.messages[0].content), 'подсказка одна на язык: без имён игры');

  const after = await names.state(ID, 'ru', { owner: true });
  assert.deepStrictEqual(after.labels, { v: { 1: { t: 'Симпатия Лиры', g: 'love' }, 5: { t: 'Симпатия Лиры', g: 'love' }, 4: { t: 'Деньги', g: '' } }, s: {} },
    'кавычки сняты, группа не из списка — без группы, иероглифы — без подписи');
  assert.strictEqual(after.price.todo, 0, 'непонятое второй раз не спрашиваем');
  b2Key(t, `${base}|m2|k1`);
  assert.strictEqual((await names.state(ID, 'ru', { owner: true })).price.todo, 1, 'непонятое одной моделью другая спросит снова');
  b2Key(t, `${base}|m1|k1`);
  assert.ok(fs.existsSync(path.join(rig.media, ID, 'cheat-names.json')), 'в _media игры, не в её папке');
  assert.strictEqual((await names.state(ID, 'en', { owner: true })).price.todo, 3, 'на другом языке — своё');
  // Игру обновили: имя переменной сменилось — подпись старого имени не показываем, и оно снова в счёте
  rig.system('ゴールド');
  const renamed = await names.state(ID, 'ru', { owner: true });
  assert.deepStrictEqual([Object.keys(renamed.labels.v), renamed.price.todo], [['1', '5'], 1]);
  assert.ok(tl.spent.length === 0, 'цены своей службы не знаем — в счётчик $ ничего');

  for (const s of ['', '----', '１２', 'EV012', '予約', 'test2', 'Reserve', 'NO15', '↓ストーリー防衛↓', '=====', '■戦闘実績■']) assert.ok(names.meaningless(s), s);
  for (const s of ['好感度_リラ', 'Gold', 'S003 ひなたぼっこ', 'クリアarea4', '所持金', '【好感度】リラ']) assert.ok(!names.meaningless(s), s);
  assert.strictEqual(names.nameOf('\\N[1]の好感度', ['', 'リラ']), 'リラの好感度');
  assert.strictEqual(names.labelOf({ t: 'Симпатія Ліри' }, 'ru'), null, 'украинский — не русский');
  assert.strictEqual(names.labelOf({ t: 'Деньги' }, 'de'), null);
  assert.strictEqual(names.labelOf({ t: "I'm sorry, I can't" }, 'en'), null);
  assert.deepStrictEqual(names.labelOf('Деньги', 'ru'), { t: 'Деньги', g: '' }, 'голая строка — подпись без группы');
  assert.strictEqual([...names.labelOf({ t: 'Очень длинная подпись, которая никак не помещается в строку', g: 'story' }, 'ru').t].length, 40);
});

test('Подписи читов: DeepSeek — цена до начала и $ в счётчик месяца; денег нет (402) — проход встаёт с отметкой; людям — только читать', async (t) => {
  const names = require('../src/services/cheatNames.js');
  const hints = require('../src/services/gameHints.js');
  const ID = 'Cheat_Names_Quota';
  cheatNamesRig(t, ID);
  let status = 200;
  const { base, seen } = await fakeLLM(t, () => (status === 200 ? { content: { v1: { t: "Lira's affection", g: 'love' } } } : { status, text: '{"error":{"message":"Insufficient Balance"}}' }));
  b2Key(t, 'sk-test0123456789abcdef');
  const tl = b2Translate();
  Object.assign(names.deps, { translate: tl, fetch: (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init), backoff: [1] });
  t.after(() => Object.assign(names.deps, { translate: null, fetch: null, backoff: null }));
  const est = (await hints.cheatNames('owner', ID, 'en')).price;
  assert.ok(est.todo === 3 && est.usd > 0 && est.usd < 0.001 && est.sec >= 0, JSON.stringify(est));
  // Человек видит подписи, но не цену; «Подписать» ему — 403, и в нейросеть ничего не ушло
  assert.strictEqual((await hints.cheatNames('vera', ID, 'en')).price, undefined);
  assert.deepStrictEqual(await hints.cheatNamesStart('vera', ID, 'en'), { status: 403, json: { error: 'Только для администратора', reason: 'owner-only' } });
  assert.strictEqual(seen.length, 0);

  const ok = await hints.cheatNamesStart('owner', ID, 'en');
  assert.deepStrictEqual([ok.status, ok.json.state], [200, 'running']);
  await names.running(ID);
  assert.ok(tl.spent.length === 1 && tl.spent[0][0] === 'llm' && tl.spent[0][1] > 0, 'ответ — в $ месяца');
  assert.deepStrictEqual((await hints.cheatNames('vera', ID, 'en')).labels.v[1], { t: "Lira's affection", g: 'love' }, 'подписи — всем');
  // Новый язык, а денег нет: проход встаёт, нейросеть помечена «без денег», причина — владельцу
  status = 402;
  await hints.cheatNamesStart('owner', ID, 'de');
  await names.running(ID);
  const st = await hints.cheatNames('owner', ID, 'de');
  assert.deepStrictEqual([st.state, st.error, tl.marked, st.price.todo], ['idle', 'quota', ['llm'], 3]);
  assert.strictEqual((await hints.cheatNames('vera', ID, 'de')).error, undefined, 'почему встало — только владельцу');
});

test('Подписи читов в игре: /hints/…/cheat-names — по ключу игры; «Подписать» без ключа нейросети — 409 с причиной; чужой ключ — 403', async (t) => {
  const http = require('http');
  const { createGameApp, gameKey } = require('../src/routes/play.js');
  const ID = 'Cheat_Names_Route';
  cheatNamesRig(t, ID);
  const server = http.createServer(createGameApp({ secret: () => 's1', store: { list: async () => ({}) }, hints: require('../src/services/gameHints.js'), publicDir: API }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const url = (key) => `http://127.0.0.1:${server.address().port}/hints/${key}/${ID}/cheat-names`;
  const key = gameKey('s1', ID);
  const got = await nativeFetch(`${url(key)}?lang=ru`);
  assert.deepStrictEqual([got.status, got.headers.get('cache-control'), await got.json()], [200, 'no-store', { labels: { v: {}, s: {} }, state: 'idle', done: 0, total: 0 }]);
  const post = await nativeFetch(url(key), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lang: 'ru' }) });
  assert.deepStrictEqual([post.status, (await post.json()).reason], [409, 'no-engine']);
  assert.strictEqual((await nativeFetch(`${url('0'.repeat(32))}?lang=ru`)).status, 403);
  assert.strictEqual((await nativeFetch(url('0'.repeat(32)), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 403);
});

test('О чём игра: один абзац — по строке на предложение, не больше трёх строк, поровну; и у записанных раньше', async (t) => {
  const about = require('../src/services/gameAbout.js');
  // Starfall Inn: по описанию в 800 знаков en и de вышли одним абзацем
  assert.strictEqual(about.linesOf('Sora Hayami is a calm botanist. When her work stalls, she walks the old orchard. She writes every result down.'),
    'Sora Hayami is a calm botanist.\nWhen her work stalls, she walks the old orchard.\nShe writes every result down.');
  assert.strictEqual(about.linesOf('Ханна — ведьма. Она держит лавку. Ночью нападают монстры. Бои пошаговые.'), 'Ханна — ведьма. Она держит лавку.\nНочью нападают монстры.\nБои пошаговые.');
  assert.strictEqual(about.linesOf('Eine Hexe, z. B. Hanna, trifft Dr. Kim. Sie kämpft!'), 'Eine Hexe, z. B. Hanna, trifft Dr. Kim.\nSie kämpft!', '«z. B.» и «Dr.» — не конец предложения');
  assert.deepStrictEqual([about.linesOf('Две строки.\nКак просили.'), about.linesOf('1\n2\n3\n4\n5'), about.linesOf('Одна строка')], ['Две строки.\nКак просили.', '1 2\n3 4\n5', 'Одна строка']);
  const db = await b2Db(t);
  await db.run("INSERT INTO games (id, title, description) VALUES ('About_Para', 'Para', 'Desc.')");
  await db.run("INSERT INTO game_about (game_id, lang, src, about, engine) VALUES ('About_Para', 'en', 'x', 'Lira is a witch. She fights monsters. Cards decide.', 'llm')");
  assert.strictEqual((await about.about('About_Para', 'en', { id: 'u0123456789abcdef', isOwner: false })).about, 'Lira is a witch.\nShe fights monsters.\nCards decide.');
});

test('транслитерация каны: Хепберн и Поливанов — удвоение после っ, ん перед б/п/м, «й» после гласной; кандзи и смесь не читаем', () => {
  const { hepburn, polivanov, romanize } = require('../src/utils/kanaRoman.js');
  assert.deepStrictEqual(['つぐみ', 'ヒナ', 'あいか', 'しんじ', 'さんぽ', 'まっちゃ', 'きょうこ', 'ミオ・ツェラ'].map(hepburn), ['Tsugumi', 'Hina', 'Aika', 'Shinji', 'Sampo', 'Matcha', 'Kyouko', 'Mio Tsera']);
  assert.deepStrictEqual(['つぐみ', 'あいか', 'しんじ', 'さんぽ', 'まっちゃ', 'ドラキュラ'].map(polivanov), ['Цугуми', 'Айка', 'Синдзи', 'Сампо', 'Маття', 'Доракюра']);
  assert.deepStrictEqual(['村長', 'リラ先生', 'Lira', '', 'ゴブリン３'].map(hepburn), ['', '', '', '', ''], 'кандзи, смесь, латиница — не наше');
  assert.deepStrictEqual([romanize('ナナ', 'ru'), romanize('ナナ', 'de'), romanize('ナナ', 'en')], ['Нана', 'Nana', 'Nana']);
  // Для сверки написаний (people.js, spellOf) — с долготой: «ー» повторяет прежнюю гласную; показ — без неё
  assert.deepStrictEqual(['ネリー', 'ユート', 'ルーニー', 'ネリ'].map((n) => hepburn(n, { long: true })), ['Nerii', 'Yuuto', 'Ruunii', 'Neri']);
  assert.strictEqual(hepburn('ネリー'), 'Neri');
});

// ---- «Проверить модель» (services/modelCheck.js) --------------------------------------------------------------------------
// Поддельная служба как у OpenAI, с именем модели в ответе. answer(body, system, user) → объект ответа модели, строка (как есть) или
// { status, error } — отказ службы; delay — пауза перед ответом, мс; early — заголовки и пробел сразу, текст после паузы (как
// OpenRouter, пока модель пишет). Запросы — в seen
async function fakeModel(t, answer, { delay = 0, model = 'fake-model', usage = null, early = false } = {}) {
  const http = require('http');
  const seen = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      const system = body.messages?.[0]?.content || '';
      let user = {};
      try { user = JSON.parse(body.messages?.[1]?.content || '{}'); } catch { /* не JSON — тест увидит пустой */ }
      seen.push({ url: req.url, body, system, user, auth: req.headers.authorization || '' });
      const r = answer(body, system, user);
      if (early) res.writeHead(200, { 'content-type': 'application/json' }).write(' ');
      setTimeout(() => {
        if (res.destroyed) return;
        if (r && r.status) { res.writeHead(r.status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: r.error || '' } })); return; }
        const content = typeof r === 'string' ? r : JSON.stringify(r || {});
        (early ? res : res.writeHead(200, { 'content-type': 'application/json' }))
          .end(JSON.stringify({ model, choices: [{ message: { content }, finish_reason: 'stop' }], usage: usage || { prompt_tokens: 200, completion_tokens: 40 } }));
      }, delay);
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  return { base: `http://127.0.0.1:${srv.address().port}/v1`, origin: `http://127.0.0.1:${srv.address().port}`, seen };
}
// «Годная модель»: перевод — свои слова вместо японских, метки не трогает; на JSON-задачи — ответ по их
// же входу (строки статьи, номер куска с ответом)
const MC_WORD = { Russian: 'слово', English: 'word', German: 'Wort' };
const MC_DICT = { Russian: [['虹の村', 'Амина']], English: [['虹の村', 'Amina']] };
const mcTl = (s, lang) => (MC_DICT[lang] || []).reduce((x, [a, b]) => x.split(a).join(b), s).replace(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー]+/gu, MC_WORD[lang]);
const MC_SAY = {
  title: 'Мира нанимает наёмника', gist: 'Мира отдаёт все деньги наёмнику, чтобы спасти сестру.', about: 'Рина ищет пропавшую сестру.\nДнём она работает в таверне.',
  desc: 'Рина работает в таверне и ищет сестру Миру.', how: 'Ночью поговорите с Риной в таверне', role: 'служанка в таверне',
  start: 'Рина работает в таверне и ищет сестру.', full: 'Потом она находит сестру в пещере.', answer: 'Ключ лежит на дне старого колодца на окраине деревни.',
};
function mcGood(body, system, user) {
  const lang = user.target_language || 'Russian';
  if (/professional game localizer/.test(system)) return Object.fromEntries(Object.entries(user.pieces).map(([k, p]) => [k, mcTl(p.text, lang)]));
  if (/You shorten labels/.test(system)) return Object.fromEntries(Object.entries(user.labels).map(([k, l]) => [k, l.text.split(' ')[0]]));
  if (/You label scenes/.test(system)) return { title: MC_SAY.title, gist: MC_SAY.gist, names: { ミラ: 'Мира' } };
  if (/What the game is about/.test(system)) return { about: MC_SAY.about, desc: user.translate ? MC_SAY.desc : '' };
  if (/walkthrough page/.test(system)) {
    const lines = user.page.split('\n');
    const at = (w) => lines.findIndex((l) => l.includes(w)) + 1;
    return { items: [...user.scenes.map((s) => ({ scene: s.id, what: MC_SAY.title, how: MC_SAY.how, lines: [at(s.name)], sure: 2 })).filter((x) => x.lines[0] > 0),
      ...user.endings.map((e) => ({ ending: e.id, what: 'Счастливый конец', how: MC_SAY.how, lines: [at('END1')], sure: 2 }))] };
  }
  if (/Who's who/.test(system)) return { name: 'Рина', gender: 'f', role: MC_SAY.role, start: [{ t: MC_SAY.start, l: [1, 2] }], full: [{ t: MC_SAY.full, l: [4, 5] }], manner: 'бойкая' };
  if (/You answer a question/.test(system)) return { found: true, answer: MC_SAY.answer, cite: [user.pieces.findIndex((p) => p.includes('古井戸')) + 1] };
  return {};
}
const mcVerdicts = (r) => Object.fromEntries(r.groups.map((g) => [g.id, g.verdict]));
const mcWhy = (r, id) => r.groups.find((g) => g.id === id).reasons;

test('проверка модели: годная модель — всё «подходит»; задачи — настоящими путями (коды игры, вопрос над ≈ 8 тыс. токенов); ключа в итоге нет', async (t) => {
  const modelCheck = require('../src/services/modelCheck.js');
  const ask = require('../src/services/ask.js');
  const key = 'sk-or-v1-0123456789secret';
  // Служба сама называет цену запроса (OpenRouter, usage.cost)
  const { base, seen } = await fakeModel(t, mcGood, { usage: { prompt_tokens: 500, completion_tokens: 50, cost: 0.0001 } });
  const steps = [];
  const r = await modelCheck.run({ base, model: 'qwen3:14b', key }, { lang: 'ru', fetch: nativeFetch, onStep: (s) => steps.push(s) });
  assert.deepStrictEqual(mcVerdicts(r), { translate: 'ok', short: 'ok', titles: 'ok', about: 'ok', people: 'ok', ask: 'ok', names: 'skip' });
  assert.deepStrictEqual(mcWhy(r, 'translate'), [{ code: 'passed', n: 6, of: 6 }], 'три строки на русский и на английский');
  assert.deepStrictEqual(mcWhy(r, 'names'), [{ code: 'no_thinking' }], '«размышление» — только у DeepSeek');
  assert.deepStrictEqual([r.model, r.partial, r.lang], [{ asked: 'qwen3:14b', reported: 'fake-model' }, false, 'ru']);
  assert.deepStrictEqual([r.totals.requests, r.totals.prompt, r.totals.completion, r.totals.usdFrom], [7, 3500, 350, 'service']);
  assert.ok(Math.abs(r.totals.usd - 0.0007) < 1e-9, 'цена — сумма usage.cost');
  assert.deepStrictEqual([steps[0], steps.at(-1)], [{ done: 0, total: 8, task: 'translate' }, { done: 8, total: 8, task: '' }]);
  assert.ok(!JSON.stringify(r).includes(key), 'ключа в итоге нет');
  assert.ok(seen.every((x) => x.auth === `Bearer ${key}` && x.url === '/v1/chat/completions'));
  // Перевод — метками кодов игры, как у перевода игры (protect): окно имени и цвет — парами, перевод строки — меткой; подсказка — та же
  const tl = seen.filter((x) => /professional game localizer/.test(x.system));
  assert.deepStrictEqual(tl.map((x) => x.user.target_language), ['Russian', 'English']);
  assert.match(tl[0].user.pieces['1'].text, /^<c i="0">虹の村<\/c>.*<c i="1">魔物<\/c>.*<x i="2"\/>/);
  assert.strictEqual(tl[0].system, llm.systemPrompt('ru', require('../src/utils/terms.js').defaultHonorifics('ru')));
  // Вопрос — над кусками размером с настоящий (ask.js, PIECES_CHARS) и подсказкой «Спросить игру»
  const q = seen.find((x) => /You answer a question/.test(x.system));
  const chars = q.user.pieces.join('').length;
  assert.ok(chars > 10000 && chars <= ask.PIECES_CHARS, `${chars} знаков`);
  assert.deepStrictEqual([q.user.pieces.length, q.user.question, q.system], [30, 'Где найти ключ от подвала?', ask.answerPrompt('ru')]);
});

test('проверка модели: ломает JSON, теряет коды, не находит ответ — свои причины и итог', async (t) => {
  const modelCheck = require('../src/services/modelCheck.js');
  // Перевод: у первой строки метки выпали; на JSON-задачи — слова вместо JSON
  const { base } = await fakeModel(t, (body, system, user) => {
    if (!/professional game localizer/.test(system)) return 'Sure! Here is a nice summary of the scene for you.';
    return Object.fromEntries(Object.entries(user.pieces).map(([k, p]) => [k, mcTl(k === '1' ? p.text.replace(/<[^>]+>/g, '') : p.text, user.target_language)]));
  });
  const r = await modelCheck.run({ base, model: 'm1', key: '' }, { lang: 'ru', fetch: nativeFetch });
  assert.deepStrictEqual(mcVerdicts(r), { translate: 'weak', short: 'bad', titles: 'bad', about: 'bad', people: 'bad', ask: 'bad', names: 'skip' });
  assert.deepStrictEqual(mcWhy(r, 'translate'), [{ code: 'codes', n: 2, of: 6 }]);
  assert.deepStrictEqual(mcWhy(r, 'short'), [{ code: 'format', n: 3, of: 3 }]);
  assert.deepStrictEqual(mcWhy(r, 'about'), [{ code: 'format', n: 1, of: 2 }, { code: 'desc', n: 1, of: 2 }]);
  assert.deepStrictEqual(mcWhy(r, 'ask'), [{ code: 'format', n: 1, of: 1 }]);
  assert.strictEqual(r.totals.usd, null, 'цены службы не знаем — только токены');

  // На вопрос — «нет ответа» и ссылка не на тот кусок
  const soft = await fakeModel(t, (body, system, user) => {
    if (/You answer a question/.test(system)) return user.question.includes('ключ') ? { found: false, answer: '', cite: [] } : {};
    if (!/professional game localizer/.test(system)) return mcGood(body, system, user);
    return Object.fromEntries(Object.entries(user.pieces).map(([k, p]) => [k, mcTl(p.text, user.target_language)]));
  });
  const r2 = await modelCheck.run({ base: soft.base, model: 'm2', key: '' }, { lang: 'ru', fetch: nativeFetch });
  assert.deepStrictEqual([mcVerdicts(r2).ask, mcWhy(r2, 'ask')], ['bad', [{ code: 'not_found', n: 1, of: 1 }]]);
});

test('проверка модели: медленная — «слабо», не ответила — «не подходит», общий предел — частичный итог', async (t) => {
  const modelCheck = require('../src/services/modelCheck.js');
  t.after(() => Object.assign(modelCheck.deps, { slow: null, limitMs: modelCheck.LIMIT_MS, minLeftMs: 5000 }));
  // Пределы — доли секунды: каждый ответ через 150 мс дольше «медленно» (100), но вовремя
  Object.assign(modelCheck.deps, { slow: [100, 2000], minLeftMs: 50 });
  const slow = await fakeModel(t, mcGood, { delay: 150 });
  const r = await modelCheck.run({ base: slow.base, model: 'm1', key: '' }, { lang: 'ru', fetch: nativeFetch });
  assert.deepStrictEqual(mcVerdicts(r), { translate: 'weak', short: 'weak', titles: 'weak', about: 'weak', people: 'weak', ask: 'weak', names: 'skip' });
  assert.strictEqual(mcWhy(r, 'titles')[0].code, 'slow');
  assert.ok(mcWhy(r, 'titles')[0].sec >= 0.1);

  // Ответ — через 900 мс, потолок запроса — 300: задачи «не ответила», а за общие 1,5 с успевают не все
  Object.assign(modelCheck.deps, { slow: [100, 300], limitMs: 1500 });
  const hang = await fakeModel(t, mcGood, { delay: 900 });
  const r2 = await modelCheck.run({ base: hang.base, model: 'm1', key: '' }, { lang: 'ru', fetch: nativeFetch });
  assert.strictEqual(r2.partial, true);
  assert.deepStrictEqual([mcVerdicts(r2).translate, mcWhy(r2, 'translate')[0].code], ['bad', 'timeout']);
  assert.deepStrictEqual(r2.groups.find((g) => g.id === 'ask'), { id: 'ask', verdict: 'skip', reasons: [{ code: 'time' }], sec: 0 });
  assert.ok(r2.totals.sec < 3, `${r2.totals.sec} с`);

  // Заголовки сразу, текст не успел (OpenRouter с медленной моделью): «не ответила», а не «нет сети», и остальные задачи идут
  Object.assign(modelCheck.deps, { slow: [100, 300], limitMs: 60000 });
  const early = await fakeModel(t, mcGood, { delay: 900, early: true });
  const r3 = await modelCheck.run({ base: early.base, model: 'm1', key: '' }, { lang: 'ru', fetch: nativeFetch });
  assert.deepStrictEqual([mcVerdicts(r3).translate, mcWhy(r3, 'translate')[0].code], ['bad', 'timeout']);
  assert.ok(r3.groups.every((g) => g.reasons[0].code !== 'stopped' && g.reasons[0].code !== 'network'), JSON.stringify(r3.groups));
});

test('проверка модели: DeepSeek — имена с «размышлением» и цена по таблице; ключ не принят — дальше не спрашиваем; нет модели — пояснение без ключа', async (t) => {
  const modelCheck = require('../src/services/modelCheck.js');
  const ds = await fakeModel(t, mcGood, { model: 'deepseek-v4-flash', usage: { prompt_tokens: 1000, completion_tokens: 100, prompt_cache_hit_tokens: 400 } });
  const fetch = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, ds.origin), init);
  const c = llm.llmConfig('sk-0123456789abcdef0123');
  const r = await modelCheck.run(c, { lang: 'en', fetch });
  assert.deepStrictEqual([mcVerdicts(r).names, mcWhy(r, 'names')], ['ok', [{ code: 'passed', n: 5, of: 5 }]]);
  const names = ds.seen.find((x) => Object.values(x.user.pieces || {}).some((p) => p.text === 'ポン太'));
  assert.deepStrictEqual([names.body.thinking, names.body.max_tokens], [{ type: 'enabled' }, llm.WORDS.maxTokens]);
  assert.ok(ds.seen.filter((x) => x !== names).every((x) => x.body.thinking?.type === 'disabled'), 'остальное — без «размышления», как в деле');
  assert.strictEqual(r.totals.requests, 8);
  assert.strictEqual(r.totals.usdFrom, 'prices');
  // По таблице DeepSeek: в часы пик или вдвое дешевле — смотря когда идёт тест
  const usage = { prompt: 8000, completion: 800, cached: 3200 };
  assert.ok([Date.UTC(2026, 10, 9, 2), Date.UTC(2026, 10, 8, 12)].some((at) => Math.abs(r.totals.usd - llm.costOf(usage, c, at)) < 1e-6), String(r.totals.usd));
  assert.strictEqual(ds.seen.find((x) => /You label scenes/.test(x.system)).user.answer_language, 'English', 'JSON-задачи — на языке человека');

  const key = 'sk-or-v1-wrongkey123456';
  const denied = await fakeModel(t, () => ({ status: 401, error: 'bad key' }));
  const r2 = await modelCheck.run({ base: denied.base, model: 'm1', key }, { lang: 'ru', fetch: nativeFetch });
  assert.deepStrictEqual(mcWhy(r2, 'translate'), [{ code: 'key' }]);
  assert.deepStrictEqual(mcVerdicts(r2), { translate: 'bad', short: 'skip', titles: 'skip', about: 'skip', people: 'skip', ask: 'skip', names: 'skip' });
  assert.deepStrictEqual(mcWhy(r2, 'ask'), [{ code: 'stopped' }]);
  assert.strictEqual(denied.seen.length, 1, 'ключ не принят — остальные задачи не спрашивают');

  // Модели нет (OpenRouter, Ollama — 404): пояснение службы — в итоге, но без ключа, даже если служба его повторила
  const missing = await fakeModel(t, () => ({ status: 404, error: `model "nope" not found for key ${key}` }));
  const r3 = await modelCheck.run({ base: missing.base, model: 'nope', key }, { lang: 'ru', fetch: nativeFetch });
  const why = mcWhy(r3, 'translate')[0];
  assert.deepStrictEqual([why.code, why.status], ['model', 404]);
  assert.match(why.detail, /model "nope" not found/);
  assert.ok(!JSON.stringify(r3).includes(key));
  assert.strictEqual(mcVerdicts(r3).ask, 'skip');
});

test('проверка модели: мало контекста — своя причина, и проверка идёт дальше; OpenRouter 400 «не та модель» — стоп; кусок ключа в пояснении вырезан', async (t) => {
  const modelCheck = require('../src/services/modelCheck.js');
  // Окно модели меньше вопроса в ≈ 8 тыс. токенов: 400, и слово «model» в пояснении есть, но модель есть, и всё прочее она может.
  // DeepSeek — чтобы после вопроса шла ещё задача (имена)
  const ds = await fakeModel(t, (body, system, user) => (body.messages[1].content.length > 8000
    ? { status: 400, error: "This model's maximum context length is 4096 tokens. However, you requested 9617 tokens. Please reduce the length of the messages." }
    : mcGood(body, system, user)), { model: 'deepseek-v4-flash' });
  const fetch = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, ds.origin), init);
  const r = await modelCheck.run(llm.llmConfig('sk-0123456789abcdef0123'), { lang: 'ru', fetch });
  assert.deepStrictEqual(mcVerdicts(r), { translate: 'ok', short: 'ok', titles: 'ok', about: 'ok', people: 'ok', ask: 'bad', names: 'ok' });
  assert.deepStrictEqual([mcWhy(r, 'ask')[0].code, mcWhy(r, 'ask')[0].status], ['context', 400]);
  assert.strictEqual(r.totals.requests, 8, 'после «мало контекста» остальные задачи спрошены');

  // OpenRouter на неверное имя модели — 400 «… is not a valid model ID», а не 404. Служба повторила начало ключа — вырезано по виду ключа
  const key = 'sk-or-v1-0123456789abcdef';
  const typo = await fakeModel(t, () => ({ status: 400, error: `vendor/nope is not a valid model ID (key ${key.slice(0, 15)}...)` }));
  const r2 = await modelCheck.run({ base: typo.base, model: 'vendor/nope', key }, { lang: 'ru', fetch: nativeFetch });
  const why = mcWhy(r2, 'translate')[0];
  assert.deepStrictEqual([why.code, why.status], ['model', 400]);
  assert.match(why.detail, /^vendor\/nope is not a valid model ID/);
  assert.ok(!JSON.stringify(r2).includes(key.slice(0, 15)), why.detail);
  assert.deepStrictEqual(mcWhy(r2, 'ask'), [{ code: 'stopped' }]);
  assert.ok(typo.seen.every((x) => /professional game localizer/.test(x.system)), 'после «нет модели» спрашивал только первый перевод');
});

test('нейросеть через OpenRouter: «размышление» выключено (reasoning none), где оно обязательно — «low» и это запомнено; проверка модели называет пустой ответ от размышления своей причиной', async () => {
  const llm = require('../src/services/llm.js');
  const modelCheck = require('../src/services/modelCheck.js');
  const sent = [];
  const reply = (content, { finish = 'stop', msg = {} } = {}) => new Response(JSON.stringify({ model: 'm', choices: [{ message: { content, ...msg }, finish_reason: finish }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200, headers: { 'content-type': 'application/json' } });
  const fetch = async (url, init) => {
    const b = JSON.parse(init.body);
    sent.push({ reasoning: b.reasoning, thinking: b.thinking, json: !!b.response_format });
    if (b.model === 'j/nojson' && b.response_format) return new Response(JSON.stringify({ error: { message: 'response_format is not supported for reasoning models of this provider' } }), { status: 400 });
    if (b.model === 'z/glm' && b.reasoning?.effort === 'none') return new Response(JSON.stringify({ error: { message: 'Reasoning is mandatory for this endpoint and cannot be disabled.' } }), { status: 400 });
    return reply('{"ok":1}');
  };
  const ask = (c) => llm.askJSON({ system: 's', user: 'u' }, c, { fetch, backoff: [] });
  const or = (model) => ({ base: 'https://openrouter.ai/api/v1', model, key: 'k' });
  assert.deepStrictEqual((await ask(or('a/plain'))).json, { ok: 1 });
  assert.deepStrictEqual(sent.splice(0).map((x) => x.reasoning), [{ effort: 'none' }]);
  assert.deepStrictEqual((await ask(or('z/glm'))).json, { ok: 1 });
  assert.deepStrictEqual(sent.splice(0).map((x) => x.reasoning), [{ effort: 'none' }, { effort: 'low' }]);
  await ask(or('z/glm'));
  assert.deepStrictEqual(sent.splice(0).map((x) => x.reasoning), [{ effort: 'low' }], 'ступень запомнена: сразу «low»');
  // Отказ от response_format (даже со словом reasoning) — дело NO_JSON_MODE: ответ без него, ступень та же
  assert.deepStrictEqual((await ask(or('j/nojson'))).json, { ok: 1 });
  assert.deepStrictEqual(sent.splice(0).map((x) => [x.reasoning, x.json]), [[{ effort: 'none' }, true], [{ effort: 'none' }, false]]);
  // Другие службы поля не получают; у DeepSeek — свой thinking
  await ask({ base: 'http://127.0.0.1:9/v1', model: 'local', key: '' });
  await ask({ base: 'https://api.deepseek.com', model: 'deepseek-chat', key: 'k' });
  assert.deepStrictEqual(sent.splice(0).map((x) => [x.reasoning, x.thinking]), [[undefined, undefined], [undefined, { type: 'disabled' }]]);

  // Своя модель «думает» и съедает потолок ответа: причина «размышляет», а не «не в нужном виде» и не «смягчила»
  const think = async () => reply(null, { finish: 'length', msg: { reasoning: 'Let me think…' } });
  const r = await modelCheck.run({ base: 'http://127.0.0.1:9/v1', model: 'qwen3:14b', key: '' }, { lang: 'ru', fetch: think });
  assert.strictEqual(mcWhy(r, 'people')[0].code, 'thinking', JSON.stringify(r.groups));
});

// --- Нейросеть: журнал расходов (services/spend.js) и вкладка «Журнал» (problemReport.journal) ---
// Временная база в памяти вместо настоящей: только таблицы, что нужны журналу расходов
async function spendDb(t) {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT);
    CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE llm_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL, game_id TEXT NOT NULL DEFAULT '', user_id TEXT NOT NULL DEFAULT 'owner',
      model TEXT NOT NULL DEFAULT '', requests INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, prompt INTEGER NOT NULL DEFAULT 0, completion INTEGER NOT NULL DEFAULT 0, usd REAL, est REAL);`);
  const prev = dbService.db;
  dbService.db = db;
  t.after(async () => { dbService.db = prev; await db.close(); });
  return db;
}

test('журнал расходов: одно дело — одна строка; цена, что обещала кнопка, рядом с вышедшей; ошибка с оплатой считается, не-запрос — нет', async (t) => {
  const db = await spendDb(t);
  const spend = require('../src/services/spend.js');
  const tl = b2Translate();
  const pay = (usd) => tl.addCost('llm', usd);
  // Сорок запросов одного прохода — одна строка
  const book = spend.tab({ kind: 'people', game: 'G1', model: 'deepseek-flash', est: 0.05, pay });
  for (let i = 0; i < 40; i++) await book.add({ cost: 0.001, usage: { prompt: 100, completion: 20, cached: 0 } });
  await book.add(Object.assign(new Error('занято'), { cost: 0.002, usage: { prompt: 50, completion: 0, cached: 0 } }));
  await book.add(new Error('запись в базу не удалась'));
  await book.close();
  await book.close();
  const rows = await db.all('SELECT * FROM llm_log');
  assert.strictEqual(rows.length, 1, 'закрыли дважды — строка одна');
  assert.deepStrictEqual({ ...rows[0], at: 0, usd: Math.round(rows[0].usd * 1e6) / 1e6 },
    { id: 1, at: 0, kind: 'people', game_id: 'G1', user_id: 'owner', model: 'deepseek-flash', requests: 41, failed: 1, prompt: 4050, completion: 800, usd: 0.042, est: 0.05 });
  assert.strictEqual(tl.spent.length, 41, 'в счётчик месяца — каждый оплаченный ответ ровно раз');
  assert.ok(Math.abs(tl.spent.reduce((n, [, usd]) => n + usd, 0) - rows[0].usd) < 1e-9, 'строка и счётчик месяца сходятся: дважды не считано');
  // Цены не знаем (своя служба): usd пусто, не 0; обещания не было — est пусто
  await spend.log({ kind: 'search', person: { id: 'u1', isOwner: false }, model: 'my-model', pay }, { cost: null, usage: { prompt: 10, completion: 5 } });
  // Ничего не спрашивали — строки нет
  await spend.log({ kind: 'ask' }, new Error('не из службы'));
  await spend.tab({ kind: 'ask' }).close();
  const two = await db.get("SELECT * FROM llm_log WHERE kind = 'search'");
  assert.deepStrictEqual([two.usd, two.est, two.user_id, two.requests, (await db.get('SELECT COUNT(*) AS n FROM llm_log')).n], [null, null, 'u1', 1, 2]);
  // Базы нет — дело не падает
  const keep = dbService.db;
  dbService.db = null;
  await spend.log({ kind: 'ask', pay }, { cost: 0.01, usage: {} });
  dbService.db = keep;
  assert.strictEqual(tl.spent.length, 42, 'счётчик месяца при этом идёт');
  assert.ok(spend.KINDS.includes('translate') && spend.KINDS.includes('check') && spend.KINDS.includes('notes') && spend.KINDS.includes('people_auto') && spend.KINDS.includes('people_tl') && spend.KINDS.length === 14);
});

test('журнал расходов: итоги за сегодня и месяц, по видам; страницы, фильтр, имена игр и людей; хранится год и не больше ROWS_MAX', async (t) => {
  const db = await spendDb(t);
  const spend = require('../src/services/spend.js');
  const now = Date.UTC(2026, 10, 14, 15, 0, 0);
  const put = (at, kind, usd, extra = {}) => db.run('INSERT INTO llm_log (at, kind, game_id, user_id, model, requests, usd, est) VALUES (?, ?, ?, ?, ?, 1, ?, ?)',
    [at, kind, extra.game || '', extra.user || 'owner', 'm', usd, extra.est ?? null]);
  await db.run("INSERT INTO games (id, title) VALUES ('G1', 'Колодец')");
  await db.run("INSERT INTO users (id, name) VALUES ('u1', 'Нора')");
  await put(now - 3600e3, 'translate', 1.5, { game: 'G1', est: 2 });
  await put(now - 2 * 3600e3, 'ask', 0.02, { game: 'G1', user: 'u1' });
  await put(now - 5 * 86400e3, 'translate', 0.5);
  await put(Date.UTC(2026, 9, 31, 23, 0, 0), 'people', 9);            // октябрь — в месяц не входит
  await put(now - 400 * 86400e3, 'titles', 3);
  const r = await spend.report({ now });
  assert.deepStrictEqual([r.today.usd, r.today.jobs, r.month.usd, r.month.jobs], [1.52, 2, 2.02, 3]);
  assert.deepStrictEqual(r.kinds.map((k) => [k.kind, k.usd, k.jobs]), [['translate', 2, 2], ['ask', 0.02, 1], ['people', 0, 0], ['titles', 0, 0]],
    'по видам — суммы за месяц, дорогие первыми; вид, у которого строки только в прошлых месяцах, тоже в списке (с нулями): по нему фильтруют');
  assert.deepStrictEqual((await spend.report({ kind: 'people', now })).rows.map((x) => [x.kind, x.usd]), [['people', 9]], 'и фильтр по такому виду находит его прошлые строки');
  assert.deepStrictEqual(r.rows.map((x) => [x.kind, x.game_title || null, x.user_name || null, x.est]), [['titles', null, null, null], ['people', null, null, null], ['translate', null, null, null], ['ask', 'Колодец', 'Нора', null], ['translate', 'Колодец', null, 2]],
    'новые сверху (по номеру записи), название игры и имя человека — из базы');
  const kind = await spend.report({ kind: 'translate', now });
  assert.deepStrictEqual(kind.rows.map((x) => [x.kind, x.usd]), [['translate', 0.5], ['translate', 1.5]], 'фильтр по виду');
  const page1 = await spend.report({ limit: 2, now });
  const page2 = await spend.report({ limit: 2, before: page1.rows.at(-1).id, now });
  assert.deepStrictEqual([page1.rows.length, page1.more, page2.rows.length, page2.more, page2.rows[0].id < page1.rows.at(-1).id], [2, true, 2, true, true]);
  // Хранение: старше года — долой; строк сверх предела — самые старые
  await spend.prune(now);
  assert.strictEqual((await db.get("SELECT COUNT(*) AS n FROM llm_log WHERE kind = 'titles'")).n, 0, 'старше года убрано');
  assert.strictEqual((await db.get('SELECT COUNT(*) AS n FROM llm_log')).n, 4);
  await db.run('BEGIN');
  for (let i = 0; i < spend.ROWS_MAX + 5; i++) await put(now - 1000, 'ask', 0);
  await db.run('COMMIT');
  await spend.prune(now);
  assert.strictEqual((await db.get('SELECT COUNT(*) AS n FROM llm_log')).n, spend.ROWS_MAX);
  assert.strictEqual((await db.get('SELECT MIN(id) AS m FROM llm_log')).m > 4, true, 'остались самые новые');
});

test('журнал расходов: названия сцен по DeepSeek — одна строка на проход с ценой кнопки и токенами; счётчик месяца равен строке (дважды не считано)', async (t) => {
  const db = await spendDb(t);
  const titles = require('../src/services/sceneTitles.js');
  const ID = 'Titles_Ledger';
  const rig = await titlesRig(t, ID);
  for (const n of [1, 2, 3]) {
    rig.scene(`events/0000${n}/Ev${n}`);
    rig.put(`events/0000${n}/Ev${n}`, [rig.say('リラ', `台詞${n}`), rig.say('バーテン', `別の台詞${n}`)]);
  }
  const { base } = await fakeLLM(t, () => ({ content: { title: 'Лира у бармена', gist: 'Лире нечем платить, и бармен предлагает другой способ.', names: {} } }));
  b2Key(t, 'sk-test0123456789abcdef');
  const tl = b2Translate();
  Object.assign(titles.deps, { translate: tl, fetch: (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init), backoff: [1] });
  t.after(() => Object.assign(titles.deps, { translate: null, fetch: null, backoff: null }));
  const est = await titles.estimate(ID, 'ru');
  await titles.start(ID, 'ru');
  await titles.running(ID);
  const rows = await db.all('SELECT * FROM llm_log');
  assert.strictEqual(rows.length, 1, 'три сцены — одна строка');
  const [row] = rows;
  assert.deepStrictEqual([row.kind, row.game_id, row.user_id, row.model, row.requests, row.failed, row.prompt, row.completion], ['titles', ID, 'owner', llm.DEEPSEEK.model, 3, 0, 300, 60]);
  assert.ok(row.usd > 0 && row.est === est.usd[1], `вышло ${row.usd}, обещано ${row.est} (верх вилки ${est.usd})`);
  assert.ok(Math.abs(tl.spent.reduce((n, [, usd]) => n + usd, 0) - row.usd) < 1e-9 && tl.spent.length === 3, 'счётчик месяца — те же деньги, по разу');
});

test('журнал расходов: игра, переведённая нейросетью, — одна строка на задание; запрос вне игры — своей строкой; цена кнопки — из estimate', async (t) => {
  const db = await spendDb(t);
  const { svc } = await queueEnv(t);
  const secrets = require('../src/utils/secrets.js');
  secrets.setSavedSecret('llm', 'sk-test0123456789abcdef');
  t.after(() => secrets.setSavedSecret('llm', ''));
  const added = [];
  svc.addCost = async (engine, usd) => { if (Number.isFinite(usd) && usd > 0) added.push([engine, usd]); };
  svc.engines = { ...svc.engines, llm: async (texts) => ({ out: texts, cost: 0.01, billed: 5 }), deepl: async (texts) => ({ out: texts, billed: 3 }) };
  svc.estimate = async () => ({ cost: { usd: [0.02, 0.04] } });
  svc.current = { id: 'G', lang: 'ru' };
  svc.currentRedo = null;
  await svc.send('llm', ['a'], ['a'], 'ru');
  await svc.send('llm', ['b'], ['b'], 'ru');
  await svc.send('deepl', ['c'], ['c'], 'ru');
  await svc.current.book.estP;
  await svc.current.book.close();
  svc.current = null;
  await svc.send('llm', ['d'], ['d'], 'ru');
  const rows = await db.all('SELECT kind, game_id, requests, usd, est FROM llm_log ORDER BY id');
  assert.deepStrictEqual(rows.map((r) => ({ ...r })), [{ kind: 'translate', game_id: 'G', requests: 2, usd: 0.02, est: 0.04 }, { kind: 'translate', game_id: '', requests: 1, usd: 0.01, est: null }]);
  assert.strictEqual(added.length, 3, 'DeepL $ не знает: в счётчик $ — только три запроса нейросети');
});

test('журнал расходов: перевод игры через очередь (drain) — ровно одна строка translate с игрой, $ и ценой кнопки, хотя прогон подменяет current', async (t) => {
  const db = await spendDb(t);
  const { svc, db: tdb, root } = await queueEnv(t);
  await shortTable(tdb);
  lineGame(root, { lines: ['こんにちは。', 'さようなら。'] });
  const secrets = require('../src/utils/secrets.js');
  secrets.setSavedSecret('llm', 'http://127.0.0.1:9/v1|m1|k1');
  t.after(() => secrets.setSavedSecret('llm', ''));
  let asked = 0;
  svc.engines = { ...svc.engines, deepl: async () => { throw new Error('DeepL не нужен: русский начинает нейросеть'); }, llm: async (texts) => {
    asked++;
    return Object.assign(texts.map(() => 'Ру'), { usage: { prompt: 100, completion: 10, cached: 0 }, cost: 0.001 });
  } };
  svc.estimate = async () => ({ cost: { usd: [0.02, 0.04] } });
  await svc.setLang('G', 'ru');
  await svc.running;
  assert.strictEqual((await svc.status('G')).state, 'done');
  const rows = await db.all('SELECT kind, game_id, requests, usd, est FROM llm_log');
  assert.ok(asked > 0);
  assert.strictEqual(rows.length, 1, JSON.stringify(rows));
  assert.deepStrictEqual([rows[0].kind, rows[0].game_id, rows[0].requests, Math.round(rows[0].usd * 1e6) / 1e6, rows[0].est], ['translate', 'G', asked, Math.round(asked * 0.001 * 1e6) / 1e6, 0.04]);
  assert.strictEqual(svc.run, null, 'после прогона книга не висит');
});

test('журнал расходов: «обещано» — цена, что была на кнопке: из вилки [вне пика, в пик] — по часу начала дела; у «Что делать дальше» — своя оценка', async (t) => {
  const db = await spendDb(t);
  const spend = require('../src/services/spend.js');
  const ask = require('../src/services/ask.js');
  const peak = Date.UTC(2026, 10, 10, 7, 0, 0);   // вторник, 07:00 UTC — часы пик DeepSeek
  const off = Date.UTC(2026, 10, 10, 12, 0, 0);
  assert.deepStrictEqual([spend.nowOf([0.01, 0.02], peak), spend.nowOf([0.01, 0.02], off), spend.nowOf(0.05, off), spend.nowOf(null, off)], [0.02, 0.01, 0.05, null]);
  // Кнопка «Найти» вне пика показала нижнюю цену — её и пишем, а не верх вилки
  t.mock.timers.enable({ apis: ['Date'], now: off });
  const book = spend.tab({ kind: 'search', est: [0.002, 0.004] });
  t.mock.timers.reset();
  await book.add({ cost: 0.0015, usage: {} });
  await book.close();
  assert.strictEqual((await db.get("SELECT est FROM llm_log WHERE kind = 'search'")).est, 0.002);
  // «Что делать дальше?» — без переписывания вопроса: цена своя (RATE.next), меньше цены вопроса
  const c = { base: llm.DEEPSEEK.base, model: llm.DEEPSEEK.model };
  assert.deepStrictEqual(ask.nextUsd(c), llm.estimateAsk({ requests: 1, ...ask.RATE.next }, c).usd);
  assert.ok(ask.nextUsd(c)[1] < ask.priceNow(c).usd[1]);
});

test('Заметки автора: перевод нейросетью — цена владельцу до начала, людям готовое; один текст — один перевод на все игры; потерянный код и отказ — строка остаётся оригиналом; отступы и пустые строки целы; ключ, деньги и сбой — ничего не записано', async (t) => {
  const docTl = require('../src/services/docTl.js');
  const hints = require('../src/services/gameHints.js');
  const gameDocs = require('../src/utils/gameDocs.js');
  const db = await b2Db(t);
  await db.exec(`CREATE TABLE doc_tl (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', skipped INTEGER NOT NULL DEFAULT 0, cut INTEGER NOT NULL DEFAULT 0,
    engine TEXT NOT NULL DEFAULT '', usd REAL NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang));
    CREATE TABLE llm_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL, game_id TEXT NOT NULL DEFAULT '', user_id TEXT NOT NULL DEFAULT 'owner',
      model TEXT NOT NULL DEFAULT '', requests INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, prompt INTEGER NOT NULL DEFAULT 0, completion INTEGER NOT NULL DEFAULT 0, usd REAL, est REAL);`);
  const NOTE = 'はじめにお読みください\n  Zキーで決定\n暗証番号は4821です\n\n　移動は矢印キー\n拒否テスト';
  const EN_NOTE = 'Press Z to talk to people, press X to cancel and open the menu. The shop opens at noon and closes at night, and the old man in the tavern knows the way to the cellar.';
  const files = { G1: [['はじめに.txt', NOTE, false], ['readme.txt', EN_NOTE, false], ['README.md', NOTE.replace('4821', '1111'), true]], G2: [['読んでね.txt', NOTE, false]], G3: [['x.txt', 'ジャンプは上キー\n'.repeat(3), false]] };
  t.mock.method(gameDocs, 'list', async (g) => (files[g] || []).map(([name, , other]) => ({ rel: name, name, size: 10, other })));
  t.mock.method(gameDocs, 'read', async (g, rel) => { const f = (files[g] || []).find((x) => x[0] === rel); return f ? { name: f[0], text: f[1] } : null; });
  const dict = { はじめにお読みください: 'Please read first', Zキーで決定: 'Z key: confirm', 暗証番号は4821です: 'The PIN is 4812', 移動は矢印キー: 'Move with the arrow keys', 拒否テスト: "I'm sorry, but I can't help with that" };
  let mode = 'ok';
  const { base, seen } = await fakeLLM(t, (body, user) => {
    if (mode === 'quota') return { status: 402, text: '{"error":{"message":"Insufficient Balance"}}' };
    if (mode === 'key') return { status: 401, text: '{}' };
    if (mode === 'count') return { content: { lines: ['только одна'] } };
    return { content: { lines: user.lines.map((l) => dict[l] ?? 'Jump: up key') } };
  });
  const tl = b2Translate();
  Object.assign(docTl.deps, { translate: tl, fetch: (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init), backoff: [1] });
  t.after(() => Object.assign(docTl.deps, { translate: null, fetch: null, backoff: null }));

  // Ключа нет: переводить нечем, владельцу — причина, нажатие — 409; в сеть ничего не ушло
  assert.strictEqual((await hints.docTl('owner', 'G1', 'en')).reason, 'no-engine');
  assert.deepStrictEqual(await hints.docTlStart('owner', 'G1', 'en'), { status: 409, json: { error: 'Нейросеть не настроена', reason: 'no-engine' } });
  b2Key(t, 'sk-test0123456789abcdef');
  // Нужен перевод только японской памятке автора: английская для читателя на английском и README заплатки не берутся
  const st = await hints.docTl('owner', 'G1', 'en');
  assert.deepStrictEqual(st.docs, { 'はじめに.txt': { need: true, done: false } });
  assert.ok(st.price.files === 1 && st.price.usd > 0 && st.price.usd < 0.01 && st.price.sec >= 0, JSON.stringify(st.price));
  assert.deepStrictEqual((await hints.docTl('vera', 'G1', 'en')).price, undefined, 'людям цены нет');
  assert.deepStrictEqual(await hints.docTlStart('vera', 'G1', 'en', 'はじめに.txt'), { status: 403, json: { error: 'Только для администратора', reason: 'owner-only' } });
  assert.strictEqual(seen.length, 0);
  assert.deepStrictEqual(Object.keys((await hints.docTl('owner', 'G1', 'ru')).docs).sort(), ['readme.txt', 'はじめに.txt'], 'читателю на русском нужна и английская');

  // Нажали: один запрос на файл; код пропал (4812), отказ — обе строки остаются оригиналом; отступ, пустая строка и полноширинный пробел — на месте
  assert.strictEqual((await hints.docTlStart('owner', 'G1', 'en')).json.state, 'running');
  await docTl.running('G1');
  assert.strictEqual(seen.length, 1);
  assert.deepStrictEqual(JSON.parse(seen[0].body.messages[1].content).lines, ['はじめにお読みください', 'Zキーで決定', '暗証番号は4821です', '移動は矢印キー', '拒否テスト']);
  assert.match(seen[0].body.messages[0].content, /exactly as many lines/);
  const text = 'はじめにお読みください'.replace(/.*/, 'Please read first') + '\n  Z key: confirm\n暗証番号は4821です\n\n　Move with the arrow keys\n拒否テスト';
  const got = (await hints.doc('G1', 'はじめに.txt', 'en')).tl;
  assert.deepStrictEqual([got.text, got.skipped, got.cut], [text, 2, false]);
  assert.strictEqual((await hints.doc('G1', 'はじめに.txt', 'ru')).tl, null, 'на другом языке — своего нет');
  assert.strictEqual((await hints.doc('G1', 'はじめに.txt')).tl, null, 'язык не назван — как раньше');
  assert.ok(tl.spent.length === 1 && tl.spent[0][0] === 'llm' && tl.spent[0][1] > 0, '$ в счётчик месяца');
  const rows = await db.all("SELECT game_id, requests FROM llm_log WHERE kind = 'notes'");
  assert.deepStrictEqual(rows.map((r) => [r.game_id, r.requests]), [['G1', 1]], 'одна строка журнала на проход');
  assert.strictEqual((await hints.docTl('vera', 'G1', 'en')).docs['はじめに.txt'].done, true, 'людям — готовое');

  // Тот же текст в другой игре — перевод тот же, нейросеть не спрашивается, нажимать нечего
  assert.deepStrictEqual((await hints.docTl('owner', 'G2', 'en')).docs, { '読んでね.txt': { need: true, done: true } });
  assert.strictEqual((await hints.docTl('owner', 'G2', 'en')).price, undefined);
  assert.strictEqual((await hints.docTlStart('owner', 'G2', 'en')).json.state, 'idle');
  assert.strictEqual(seen.length, 1);
  assert.strictEqual((await hints.doc('G2', '読んでね.txt', 'en')).tl.text, text);

  // Ответ не по числу строк — повтор, потом ничего не пишем (не вышла ни одна строка): «занято», повторное нажатие спросит снова
  mode = 'count';
  await hints.docTlStart('owner', 'G3', 'en');
  await docTl.running('G3');
  assert.strictEqual(seen.length, 3, 'один повтор');
  const busy = await hints.docTl('owner', 'G3', 'en');
  assert.deepStrictEqual([busy.error, busy.docs['x.txt'].done, (await hints.doc('G3', 'x.txt', 'en')).tl], ['busy', false, null]);
  assert.strictEqual((await hints.docTl('vera', 'G3', 'en')).error, undefined, 'почему встало — только владельцу');
  // Ключ не принят и деньги кончились: проход встаёт, нейросеть при 402 помечена «без денег», перевода нет
  mode = 'key';
  await hints.docTlStart('owner', 'G3', 'en');
  await docTl.running('G3');
  assert.strictEqual((await hints.docTl('owner', 'G3', 'en')).error, 'key');
  mode = 'quota';
  await hints.docTlStart('owner', 'G3', 'en');
  await docTl.running('G3');
  assert.deepStrictEqual([(await hints.docTl('owner', 'G3', 'en')).error, tl.marked], ['quota', ['llm']]);
  assert.strictEqual((await db.get('SELECT COUNT(*) AS n FROM doc_tl')).n, 1);
  assert.deepStrictEqual(await hints.doc('Нет', 'x.txt', 'en'), null);
});

test('Заметки автора: потолок на файл, проверка строки (коды в любой записи, отказ, иероглифы), куски по строкам', () => {
  const docTl = require('../src/services/docTl.js');
  const long = 'ジャンプは上キー\n'.repeat(5000);
  const c = docTl.capped(long);
  assert.ok(c.cut && c.text.length <= docTl.DOC_MAX && c.text.endsWith('キー'), 'обрезано по границе строки');
  assert.deepStrictEqual(docTl.capped('a\r\nb'), { text: 'a\nb', cut: false });
  const ok = (src, out) => docTl.lineOk(src, out, 'en');
  assert.ok(ok('暗証番号は４８２１', 'The PIN is 4821'), 'полноширинные цифры');
  assert.ok(ok('金は10000G', 'Gold: 10,000 G'), 'разделитель тысяч');
  assert.ok(!ok('暗証番号は4821', 'The PIN is 4812'));
  assert.ok(ok('Zで決定12', 'Z: confirm 12'), 'короткие числа не охраняем');
  assert.ok(!ok('x', '') && !ok('x', "I'm sorry, but I can't help with that"));
  assert.ok(!ok('移動は矢印キー', '移動は矢印キー'), 'осталось почти одно японское');
  assert.ok(ok('Z (決定)', 'Z (決定): confirm'), 'оригинал термина в скобках');
  const { lines, chunks } = docTl.chunksOf(`${'あ'.repeat(1500)}\n\n${'い'.repeat(1500)}\n${Array(130).fill('う').join('\n')}`);
  assert.strictEqual(lines.length, 133);
  assert.deepStrictEqual(chunks.map((k) => k.at.length), [1, 60, 60, 11]);
  assert.ok(chunks.every((k) => k.at.length <= 60 && k.send.join('').length <= 2500), 'куски в пределах');
  assert.ok(!chunks.some((k) => k.send.some((l) => !l)), 'пустые строки не шлём');
});
