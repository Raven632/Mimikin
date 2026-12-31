const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const express = require('express');
const compression = require('compression');
const { errorTail } = require('./asyncRoutes.js');
const { siteFiles } = require('./siteFiles.js');

// Сайт, как его кладёт сборка: код и стили с готовыми .br и .gz рядом. Сжатое внутри отличается от исходного: видно, что отдан
// готовый файл, а не сжатый на лету
const JS = `console.log(${JSON.stringify('исходный '.repeat(400))})`;
async function site(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.mkdirSync(path.join(dir, 'assets'));
    fs.mkdirSync(path.join(dir, 'ui-fonts'));
    const put = (name, body) => fs.writeFileSync(path.join(dir, name), body);
    put('index.html', '<!DOCTYPE html>');
    put('ui-fonts/a.woff2', 'WOFF2');
    for (const name of ['app-1.js', 'index-1.css']) {
        put(`assets/${name}`, JS);
        put(`assets/${name}.br`, zlib.brotliCompressSync(`br ${name}`));
        put(`assets/${name}.gz`, zlib.gzipSync(`gzip ${name}`));
    }
    put('assets/small-1.js', JS);
    const app = express();
    app.use(compression());
    app.use(siteFiles(dir));
    app.use(errorTail);
    const server = http.createServer(app).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    t.after(() => { server.closeAllConnections(); server.close(); });
    // http, а не fetch: тот сам распаковывает и сам пишет Accept-Encoding
    return (url, headers = {}, method = 'GET') => new Promise((ok, no) => {
        http.request({ port: server.address().port, path: url, method, headers }, (res) => {
            const parts = [];
            res.on('data', (d) => parts.push(d));
            res.on('end', () => ok({ status: res.statusCode, h: res.headers, body: Buffer.concat(parts) }));
        }).on('error', no).end();
    });
}

test('код и стили отдаются готовым сжатым файлом: br раньше gzip, тип и Vary на месте', async (t) => {
    const get = await site(t);
    const js = await get('/assets/app-1.js', { 'accept-encoding': 'gzip, deflate, br, zstd' });
    assert.equal(js.status, 200);
    assert.equal(js.h['content-encoding'], 'br');
    assert.equal(zlib.brotliDecompressSync(js.body).toString(), 'br app-1.js');
    assert.match(js.h['content-type'], /^text\/javascript; charset=utf-8$/i);
    assert.equal(js.h.vary, 'Accept-Encoding');
    assert.equal(js.h['cache-control'], 'public, max-age=31536000, immutable');
    assert.equal(Number(js.h['content-length']), js.body.length);
    // По http (дома) браузер br не просит
    const css = await get('/assets/index-1.css', { 'accept-encoding': 'gzip, deflate' });
    assert.equal(css.h['content-encoding'], 'gzip');
    assert.equal(zlib.gunzipSync(css.body).toString(), 'gzip index-1.css');
    assert.match(css.h['content-type'], /^text\/css; charset=utf-8$/i);
    assert.notEqual(css.h.etag, (await get('/assets/index-1.css', { 'accept-encoding': 'br' })).h.etag, 'у разных ответов разные метки');
});

test('клиент без сжатия получает исходный файл, и прокси об этом знает (Vary)', async (t) => {
    const get = await site(t);
    for (const headers of [{}, { 'accept-encoding': 'identity' }, { 'accept-encoding': 'br;q=0, gzip;q=0' }]) {
        const r = await get('/assets/app-1.js', headers);
        assert.equal(r.status, 200);
        assert.equal(r.h['content-encoding'], undefined);
        assert.equal(r.body.toString(), JS);
        assert.equal(r.h.vary, 'Accept-Encoding');
    }
    // Готового нет (мелочь меньше килобайта, старая сборка) — сжимает compression(), как раньше
    const small = await get('/assets/small-1.js', { 'accept-encoding': 'gzip' });
    assert.equal(small.h['content-encoding'], 'gzip');
    assert.equal(zlib.gunzipSync(small.body).toString(), JS);
});

test('HEAD, 304 и чужие методы: заголовки те же, тела нет; чего нет — 404 без Content-Encoding', async (t) => {
    const get = await site(t);
    const br = { 'accept-encoding': 'br' };
    const full = await get('/assets/app-1.js', br);
    const head = await get('/assets/app-1.js', br, 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.body.length, 0);
    for (const h of ['content-encoding', 'content-type', 'content-length', 'etag', 'vary']) assert.equal(head.h[h], full.h[h], h);
    const same = await get('/assets/app-1.js', { ...br, 'if-none-match': full.h.etag });
    assert.equal(same.status, 304);
    assert.equal(same.body.length, 0);
    assert.equal(same.h.etag, full.h.etag);
    assert.equal(same.h.vary, 'Accept-Encoding');
    for (const [url, method] of [['/assets/app-1.js', 'POST'], ['/assets/gone-1.js', 'GET']]) {
        const r = await get(url, br, method);
        assert.ok(r.status >= 400, `${method} ${url}: ${r.status}`);
        assert.equal(r.h['content-encoding'], undefined, `${method} ${url}`);
    }
});

test('отказ по диапазону и по метке (416, 412) — обычный JSON, а не «сжатый код» на год', async (t) => {
    const get = await site(t);
    for (const [status, headers] of [[416, { range: 'bytes=99999999-' }], [412, { 'if-match': '"zzz"' }]]) {
        const r = await get('/assets/app-1.js', { 'accept-encoding': 'br', ...headers });
        assert.equal(r.status, status);
        assert.equal(r.h['content-encoding'], undefined, `${status}`);
        assert.match(r.h['content-type'], /^application\/json/);
        assert.equal(r.h['cache-control'], undefined, `${status}`);
        assert.equal(JSON.parse(r.body).error, 'Запрос не принят');
    }
});

test('шрифты браузер хранит год, страницу переспрашивает всегда', async (t) => {
    const get = await site(t);
    assert.equal((await get('/ui-fonts/a.woff2')).h['cache-control'], 'public, max-age=31536000, immutable');
    assert.equal((await get('/')).h['cache-control'], 'no-cache');
});
