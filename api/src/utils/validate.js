const path = require('path');

// Ровно один сегмент пути: без слэшей и без "." / ".."
// (иначе path.join(BASE_DIR, id) указывает на саму BASE_DIR или выше неё)
// И не длиннее 255 байт: такого имени на диске быть не может, а stat по нему бросает ENAMETOOLONG
function isSafeSegment(name) {
    return typeof name === 'string' && name !== '' && name !== '.' && name !== '..' && name === path.basename(name) && Buffer.byteLength(name) <= 255;
}

// Для router.param: отбиваем опасный id до входа в роут
function validateIdParam(req, res, next, value) {
    if (!isSafeSegment(value)) return res.status(400).json({ error: 'Некорректный идентификатор' });
    next();
}

module.exports = { isSafeSegment, validateIdParam };
