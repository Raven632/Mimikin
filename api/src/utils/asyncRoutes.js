// Express 4 не ждёт обещание обработчика: `async (req, res) => { await запись; }` при полном диске или чужих правах на файл
// даёт необработанный отказ, а Node на нём завершает процесс — сервер перезапускается у всех, кто играет. Здесь один раз на
// весь процесс: отказ обработчика уходит в next(err), как у Express 5. Грузится до маршрутов (server.js, routes/play.js)
const Layer = require('express/lib/router/layer');

if (!Layer.prototype.handle_request.mimikinAsync) {
    Layer.prototype.handle_request = function handle(req, res, next) {
        const fn = this.handle;
        // Не обычный обработчик (у обработчика ошибок четыре аргумента) — как в Express
        if (fn.length > 3) return next();
        try {
            const result = fn(req, res, next);
            if (result && typeof result.then === 'function') result.then(null, (err) => next(err || new Error('Обработчик отклонён без причины')));
        } catch (err) {
            next(err);
        }
    };
    Layer.prototype.handle_request.mimikinAsync = true;
}

// Последним на приложении: ответ на ошибку, дошедшую до конца. Свой статус (битый JSON — 400, слишком большое тело — 413)
// оставляем, остальное — 500 без подробностей наружу. Ответ уже начат — рвём соединение, как делает сам Express: иначе
// браузер ждал бы конца ответа, которого не будет
// eslint-disable-next-line no-unused-vars
function errorTail(err, req, res, next) {
    const status = Number(err?.status || err?.statusCode);
    const known = status >= 400 && status < 500;
    if (!known) console.error('[Сервер]', req.method, req.path, err?.stack || err);
    if (res.headersSent) return req.socket?.destroy();
    res.status(known ? status : 500).json({ error: known ? 'Запрос не принят' : 'Ошибка сервера' });
}

// Отказ вне обработчика (фоновая работа без catch): в журнал, а процесс живёт — оборвать распаковку, перевод и чужую игру
// хуже, чем пропустить одну фоновую ошибку. Только у запущенного сервера (server.js): в тестах отказ должен быть виден
function keepAlive() {
    process.on('unhandledRejection', (err) => console.error('[Сервер] Необработанный отказ:', err?.stack || err));
}

module.exports = { errorTail, keepAlive };
