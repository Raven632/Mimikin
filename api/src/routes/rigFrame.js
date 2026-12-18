// Страницы проигрывателей Spine и Live2D (рамки /rig/spine.html и /rig/live2d.html, api/src/rig/): анимацию играет проигрыватель самой
// игры, поэтому страница стоит на адресе игр, рядом с её файлами (routes/play.js, createGameApp), под тем же запретом на чужие сайты
// (CSP), что игры. Только там: на адресе библиотеки (GAME_ISOLATION=off) код игры получил бы её вход — такой рамки нет (server.js,
// rig-frame). Наш код, без сторонних пакетов. Лежит в api/src, а не в api/public: в dev примонтирован только api/src.
// Здесь же — что рамка берёт сверх файлов игры, и только по ключу игры (тот же, что у её файлов, checkKey):
//   /rig/tex/<ключ>/<игра>/<путь>?max= — ужатая копия листа текстуры модели Live2D (телефону не по силам лист 8192);
//   /rig/lib/<ключ>/<игра>/<sha256>.js — проигрыватель, загруженный владельцем (services/rigLibs.js): лицензии этих файлов не наши,
//   их получает только тот, кому открыта игра
const fsp = require('fs').promises;
const path = require('path');

const DIR = path.join(__dirname, '..', 'rig');
const PAGES = { spine: 'spine.html', live2d: 'live2d.html' };
const SCRIPTS = ['rig.js', 'spine.js', 'live2d.js'];
const FILES = [...Object.values(PAGES), ...SCRIPTS].map((f) => path.join(DIR, f));
const TEX_MAX = [1024, 2048, 4096, 8192]; // как L2D_MAX в gallery.js: копии любой ширины заполнили бы диск

// Версия для адресов скриптов — время изменения файлов рамок (проверяем не чаще раза в 10 секунд): новый скрипт выкачается сразу
let seen = { at: 0, v: '' };
async function rigVersion() {
    if (Date.now() - seen.at > 10e3) {
        const st = await Promise.all(FILES.map((f) => fsp.stat(f).catch(() => null)));
        seen = { at: Date.now(), v: String(Math.round(Math.max(0, ...st.map((x) => (x ? x.mtimeMs : 0)))) || Date.now()) };
    }
    return seen.v;
}

// checkKey — проверка ключа игры сервера игр; tex(game, rel, max) → { file, type } или null (gallery.live2dFile); lib(sha) → путь
// файла или null (rigLibs.file). Без них (тесты, старые вызовы) — только страницы и скрипты
function rigRoutes(app, { checkKey = null, tex = null, lib = null } = {}) {
    for (const [kind, file] of Object.entries(PAGES)) {
        app.get(`/rig/${kind}.html`, async (req, res) => {
            try {
                const html = (await fsp.readFile(path.join(DIR, file), 'utf8')).replaceAll('__V__', await rigVersion());
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                res.setHeader('Cache-Control', 'no-cache');
                res.send(html);
            } catch (e) { res.status(500).end(); }
        });
    }
    for (const file of SCRIPTS) {
        app.get(`/rig/${file}`, (req, res) => {
            res.sendFile(path.join(DIR, file), req.query.v ? { maxAge: '365d', immutable: true } : { maxAge: 0 }, (err) => { if (err && !res.headersSent) res.status(404).end(); });
        });
    }
    if (checkKey && tex) {
        app.get('/rig/tex/:key/:game/*', checkKey, async (req, res) => {
            try {
                const rel = String(req.params[0] || '');
                const max = Number(req.query.max);
                if (!TEX_MAX.includes(max) || !/\.(?:png|jpe?g|webp)$/i.test(rel)) return res.status(404).end();
                const part = await tex(req.params.game, rel, max);
                if (!part || !/^image\//.test(part.type)) return res.status(404).end();
                res.sendFile(part.file, { dotfiles: 'allow', headers: { 'Content-Type': part.type, 'Cache-Control': 'private, max-age=86400' } }, (err) => {
                    if (err && !res.headersSent) res.status(err.status || 500).end();
                });
            } catch (e) { res.status(500).end(); }
        });
    }
    if (checkKey && lib) {
        app.get('/rig/lib/:key/:game/:file', checkKey, async (req, res) => {
            try {
                const sha = /^([0-9a-f]{64})\.js$/.exec(req.params.file)?.[1];
                const file = sha && await lib(sha);
                if (!file) return res.status(404).end();
                // Адрес — по хешу содержимого: файл под ним не меняется
                res.sendFile(file, { dotfiles: 'allow', headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'private, max-age=31536000, immutable' } }, (err) => {
                    if (err && !res.headersSent) res.status(err.status || 500).end();
                });
            } catch (e) { res.status(500).end(); }
        });
    }
}

module.exports = { rigRoutes, rigVersion };
