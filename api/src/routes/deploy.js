const express = require('express');
const deployWait = require('../services/deployWait.js');

// Ожидание обновления (services/deployWait.js). Два роутера: gate — для скрипта выкладки, до входа; owner — для страницы
// владельца, после входа и замка прав (человеку без прав владельца — 403)
const gate = express.Router();
const owner = express.Router();

const LOOP = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
// Только изнутри контейнера: скрипт ходит туда командой `docker compose exec`, и соединение приходит с петли. Снаружи (порт
// на хосте, прокси) адрес другой — а X-Forwarded-For не бывает у соединения, пришедшего не через прокси. Токена нет: как у
// проверки здоровья, ответ ничего не раскрывает. Допущение: порт контейнера наружу публикует обычный docker (источник снаружи —
// адрес моста, не 127.0.0.1); при rootless docker или podman это может быть не так — тогда снаружи можно подделать только
// полосу «Обновление ждёт» и сообщение в Telegram: поставить или остановить обновление эта ручка не может
gate.post('/gate', express.json({ limit: '1kb' }), (req, res) => {
    if (!LOOP.has(req.socket.remoteAddress) || req.headers['x-forwarded-for']) return res.status(404).json({ error: 'not-found' });
    res.json(deployWait.gate(req.body || {}));
});

owner.get('/state', (req, res) => res.json(deployWait.status()));
owner.post('/now', (req, res) => res.json(deployWait.installNow()));

module.exports = { gate, owner };
