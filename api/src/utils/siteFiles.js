const fs = require('fs');
const path = require('path');
const express = require('express');

// Собранный сайт (папка public): код и стили, страница, шрифты
const YEAR = 'public, max-age=31536000, immutable';

function siteFiles(dir) {
    const site = express.Router();
    // Код и стили сборка кладёт уже сжатыми (frontend/scripts/precompress.mjs, рядом с файлом .br и .gz): сервер не сжимает их на
    // каждый запрос, а brotli 11 на пятую часть меньше того, что успевает compression() на лету. Список — один раз при запуске:
    // в образе он не меняется, а в dev сборки нет
    const assets = path.join(dir, 'assets');
    const packed = new Set(fs.existsSync(assets) ? fs.readdirSync(assets).filter((f) => /\.(js|css)\.(br|gz)$/.test(f)) : []);
    site.use('/assets', (req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        // Браузер ставит br последним в списке, а он меньше: спрашиваем его первым
        const enc = req.acceptsEncodings('br') || req.acceptsEncodings('gzip');
        const file = `${req.path.slice(1)}.${enc === 'br' ? 'br' : 'gz'}`;
        if (!enc || !packed.has(file)) return next();
        req.url = `/${file}`;
        res.setHeader('Content-Encoding', enc);
        res.setHeader('Content-Type', `text/${/\.css\./.test(file) ? 'css' : 'javascript'}; charset=UTF-8`);
        res.vary('Accept-Encoding');
        next();
    });
    // Файлы сборки (assets/…-хеш.js) меняют имя вместе с содержимым — их держим в кэше год; страницу
    // index.html браузер переспрашивает всегда, иначе после выкатки он показывал бы прежнюю версию
    site.use(express.static(dir, {
        setHeaders: (res, file) => {
            if (/[\\/]assets[\\/]/.test(file)) res.setHeader('Cache-Control', YEAR);
            else if (file.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
            // Шрифты не меняются, а браузер переспрашивал все девять при каждом открытии. Новый набор букв — новое имя файла
            else if (/[\\/]ui-fonts[\\/]/.test(file)) res.setHeader('Cache-Control', YEAR);
        },
    }));
    // Отказ по файлу (416, 412) — это свой короткий ответ (asyncRoutes.js, errorTail), а не сжатый код: заголовки файла с него снимаем
    site.use('/assets', (err, req, res, next) => {
        for (const h of ['Content-Encoding', 'Content-Type', 'Cache-Control']) res.removeHeader(h);
        next(err);
    });
    return site;
}

module.exports = { siteFiles };
