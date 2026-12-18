const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');

// Модели помощника: берёт у своего сервера (GET /api/helper/models/:имя, с докачкой) в <том>/_models и сверяет sha256, зашитые
// в код (FILES в galleryTags/Vision/Faces.js): подсунуть помощнику чужую модель нельзя. Перезапуск ничего не качает заново

class ModelsError extends Error {
    constructor(message, kind) {
        super(message);
        this.kind = kind;
    }
}

const hashFile = async (file) => {
    const h = crypto.createHash('sha256');
    await pipeline(fs.createReadStream(file), h);
    return h.digest('hex');
};

// Том моделей не на запись (вставили команду без именованного тома, том создан под root) — понятная ошибка вместо падения
async function writable(root) {
    try {
        await fsp.mkdir(root, { recursive: true });
        const probe = path.join(root, `.write-${process.pid}`);
        await fsp.writeFile(probe, '');
        await fsp.rm(probe, { force: true });
    } catch (e) {
        throw new ModelsError(`папка моделей ${root} не доступна для записи (${e.code || e.message}); подключите том: -v mimikin-helper-models:/models`, 'readonly');
    }
}

// Файл уже лежит и сходится по размеру и сумме. Сумма считается раз за жизнь процесса: 378 МБ читаются секунды
const checked = new Map();
async function present(file, spec) {
    const st = await fsp.stat(file).catch(() => null);
    if (!st || st.size !== spec.size) return false;
    if (checked.get(file) === spec.sha256) return true;
    if ((await hashFile(file)) !== spec.sha256) return false;
    checked.set(file, spec.sha256);
    return true;
}

// get(имя, с какого байта, signal) → Response (200 целиком, 206 с места). Оборвалось — часть остаётся в <файл>.part, следующая
// попытка продолжит с неё
async function download(spec, file, { get, stallMs, log }) {
    const part = `${file}.part`;
    let have = (await fsp.stat(part).catch(() => null))?.size || 0;
    if (have > spec.size) { await fsp.rm(part, { force: true }); have = 0; }
    for (let round = 0; round < 3 && have < spec.size; round++) {
        const ac = new AbortController();
        let stall = setTimeout(() => ac.abort(), stallMs);
        try {
            const res = await get(spec.name, have, ac.signal);
            if (res.status === 416) { await fsp.rm(part, { force: true }); have = 0; continue; }
            if (res.status !== 200 && res.status !== 206) throw new ModelsError(`${spec.name}: HTTP ${res.status}`, 'http');
            // Сервер не понял Range и отдал файл с начала — пишем поверх
            const fh = await fsp.open(part, res.status === 206 && have ? 'a' : 'w');
            if (res.status !== 206) have = 0;
            try {
                for await (const chunk of res.body) {
                    clearTimeout(stall);
                    stall = setTimeout(() => ac.abort(), stallMs);
                    await fh.write(chunk);
                    have += chunk.length;
                }
            } finally {
                await fh.close();
            }
        } finally {
            clearTimeout(stall);
        }
    }
    const size = (await fsp.stat(part).catch(() => null))?.size || 0;
    if (size !== spec.size) {
        // Больше, чем ждали, — часть испорчена; меньше — оборвалось, докачаем в следующий раз
        if (size > spec.size) await fsp.rm(part, { force: true });
        throw new ModelsError(`${spec.name}: получено ${size} из ${spec.size} байт`, 'partial');
    }
    if ((await hashFile(part)) !== spec.sha256) {
        await fsp.rm(part, { force: true });
        throw new ModelsError(`${spec.name}: не та контрольная сумма, модель не принята`, 'sha');
    }
    await fsp.rename(part, file);
    checked.set(file, spec.sha256);
    log(`модель ${spec.name} скачана`);
}

// Все модели из specs в <dir>/_models. Бросает ModelsError: 'readonly', 'sha' (чужая модель), 'partial'/'http' (сеть)
async function ensureModels({ dir, specs, get, stallMs = 60 * 1000, log }) {
    const root = path.join(dir, '_models');
    await writable(root);
    for (const spec of specs) {
        const file = path.join(root, spec.name);
        if (await present(file, spec)) continue;
        // Лежит, но не та: старую убираем, а не кормим ею модель
        await fsp.rm(file, { force: true });
        await download(spec, file, { get, stallMs, log });
    }
}

module.exports = { ensureModels, ModelsError, hashFile };
