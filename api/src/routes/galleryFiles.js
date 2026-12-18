const express = require('express');

// Файлы галереи (services/gallery.js): миниатюра, картинка целиком, а для режима «на устройстве» (frontend/src/galleryWork) —
// файл как на диске и рецепты склеек: расшифровку и склейку там делает браузер, сервер только отдаёт. Отдельным модулем, чтобы
// маршруты проверял galleryClient.test.js на маленьком приложении, без базы и Redis. Замок прав и вход — в server.js, до них
const FRAMES_MAX = 256;       // кадров в одном запросе рецептов
const REL_MAX = 1000;         // длина пути файла в запросе
// Адрес с версией (&v=): у файла игры — версия файлов (первая часть gallery.workVersion), у миниатюры — версия целиком; адреса
// открытых вкладок со старым фронтом — builtAt оглавления. Файлы или склейки сменились — новая версия, а с ней новый адрес, поэтому
// по такому адресу ответ не меняется — браузер держит его год и не переспрашивает
const IMMUTABLE = 'private, max-age=31536000, immutable';

function createGalleryFilesRouter({ gallery, isGameId }) {
    const router = express.Router();
    // Версия в адресе совпала с оглавлением — IMMUTABLE, иначе обычный срок. files — сверять только версию файлов (/raw):
    // пересборка, сменившая лишь склейки, файл игры не меняет
    const cacheOf = async (req, normal, { files = false } = {}) => {
        const v = typeof req.query.v === 'string' ? req.query.v : '';
        const index = v && await gallery.cached(req.params.id);
        if (!index) return normal;
        const wv = gallery.workVersion(index);
        return v === (files ? wv.split('~')[0] : wv) || v === String(index.builtAt) ? IMMUTABLE : normal;
    };

    // ready=1 (режим «на устройстве»): миниатюры ещё нет — 204 сразу, сервер делает её фоном, а плитку браузер пока соберёт сам.
    // Без ready — как раньше: ждём ffmpeg. Год по &v= — только у файлов игры: миниатюру склейки сервер переделывает и без пересборки
    // (отзыв ответов помощника)
    router.get('/:id/thumb', async (req, res) => {
        try {
            const ready = req.query.ready === '1';
            const file = isGameId(req.params.id) && (ready ? await gallery.readyThumb(req.params.id, req.query.f)
                : await gallery.thumb(req.params.id, req.query.f));
            if (file === '') {
                res.setHeader('Cache-Control', 'no-store');
                return res.status(204).end();
            }
            if (!file) return res.status(404).end();
            const own = !String(req.query.f).startsWith('@cg/');
            res.setHeader('Cache-Control', own ? await cacheOf(req, 'private, max-age=604800') : 'private, max-age=604800');
            res.sendFile(file);
        } catch (e) { res.status(500).end(); }
    });

    router.get('/:id/image', async (req, res) => {
        try {
            // Один адрес, два вида: браузеру с WebP — лёгкая копия большого PNG (gallery.view), остальным и по ?orig=1 — оригинал
            res.setHeader('Vary', 'Accept');
            let soon = false;
            if (isGameId(req.params.id) && !req.query.orig && /image\/webp/.test(req.get('accept') || '')) {
                // near=0 — запрос ленты: соседей по альбому не готовим (gallery.view)
                const copy = await gallery.view(req.params.id, req.query.f, false, { near: req.query.near !== '0' });
                if (copy) {
                    res.setHeader('X-Content-Type-Options', 'nosniff');
                    res.setHeader('Cache-Control', 'private, max-age=86400');
                    return res.sendFile(copy);
                }
                // Копия ещё делается: оригинал браузер держит минуту, а не сутки — в следующий раз возьмёт лёгкую
                soon = copy === '';
            }
            const img = isGameId(req.params.id) && await gallery.image(req.params.id, req.query.f, true);
            if (!img) return res.status(404).end();
            res.setHeader('Content-Type', img.type);
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('Cache-Control', soon ? 'private, max-age=60' : 'private, max-age=86400');
            // ETag по размеру и времени файла (gallery.js, statTag): поставленный заранее Express не пересчитывает SHA-1 по всему телу
            if (img.tag) res.setHeader('ETag', img.tag);
            res.send(img.data);
        } catch (e) { res.status(500).end(); }
    });

    // Файл как на диске (зашифрованный — тоже): только файлы оглавления и полы кадров (gallery.raw). Тип — без угадывания: это
    // байты для расшифровки, а не картинка для показа
    router.get('/:id/raw', async (req, res) => {
        try {
            const file = isGameId(req.params.id) && await gallery.raw(req.params.id, req.query.f);
            if (!file) return res.status(404).end();
            res.setHeader('X-Content-Type-Options', 'nosniff');
            const headers = { 'Content-Type': 'application/octet-stream', 'Cache-Control': await cacheOf(req, 'private, max-age=86400', { files: true }) };
            res.sendFile(file, { dotfiles: 'allow', headers }, (err) => {
                if (err && !res.headersSent) res.status(err.status || 500).end();
            });
        } catch (e) { res.status(500).end(); }
    });

    // Версия для устройства (wv), версия оглавления (v — для вкладок со старым фронтом) и ключ картинок (gallery.workKeys) — для
    // просмотров с кадрами разных игр. Галерея не собрана — 404
    router.get('/:id/work', async (req, res) => {
        try {
            const keys = isGameId(req.params.id) && await gallery.workKeys(req.params.id);
            if (!keys) return res.status(404).json({ error: 'not-built' });
            res.setHeader('Cache-Control', 'no-store');
            res.json(keys);
        } catch (e) { res.status(500).json({ error: 'work-failed' }); }
    });

    // Рецепты склеек: { files: [кадр, …] } → { frames: { кадр: рецепт | null } } (gallery.recipes). Только кадры оглавления этой игры
    router.post('/:id/frames', async (req, res) => {
        if (!isGameId(req.params.id)) return res.status(404).json({ error: 'Игра не найдена' });
        const files = req.body?.files;
        if (!Array.isArray(files) || files.length > FRAMES_MAX || !files.every((f) => typeof f === 'string' && f.length <= REL_MAX)) return res.status(400).json({ error: 'bad-request' });
        try {
            res.json({ frames: await gallery.recipes(req.params.id, files) });
        } catch (e) {
            console.error('[Галерея] рецепты кадров:', e.message);
            res.status(500).json({ error: 'frames-failed' });
        }
    });

    return router;
}

module.exports = { createGalleryFilesRouter, FRAMES_MAX, IMMUTABLE };
