const fsp = require('fs').promises;
const path = require('path');
const { execFile } = require('child_process');
const sceneCompose = require('../services/sceneCompose.js');
const protocol = require('./protocol.js');
const { FrameError } = require('./procs.js');

// Склейка одного кадра по рецепту сервера (задание type 'frame'): те же строки фильтров и аргументы ffmpeg, что у сервера
// (services/sceneCompose.js), поэтому кадр и миниатюра получаются теми же байтами. Источники — из кэша по sha256 слоя. Файлы
// результата остаются во временной папке: на миниатюре и кадре потом считаются модели, и это те самые байты, что уходят серверу.
// Ошибки: FrameError('source') — картинки нет в кэше (сервер пришлёт её целиком), FrameError('compose') — ffmpeg не справился
// или файл не прошёл проверку, которую всё равно сделает сервер
async function composeJob(job, { cache, dir, seq, timeoutMs = 60 * 1000, signal }) {
    const recipe = job.compose;
    if (!recipe || !Array.isArray(recipe.layers) || !recipe.layers.length || !recipe.screen || !recipe.thumb) throw new FrameError('compose', 'в задании нет рецепта');
    const layers = recipe.layers.map((l) => ({ rel: l.s, x: l.x, y: l.y, zx: l.zx, zy: l.zy, op: l.op, o: l.o }));
    // Окно врезки сервер считает у первого слоя, как в graph
    if (recipe.crop) layers[0].crop = recipe.crop;
    const g = sceneCompose.graph([{ thumb: true, layers }], recipe.screen);
    const inputs = [];
    for (const sha of g.keys) {
        const file = cache.file(sha);
        if (!file || !(await fsp.access(file).then(() => true, () => false))) throw new FrameError('source', 'картинки слоя нет в кэше');
        inputs.push('-i', file);
    }
    const thumbFile = path.join(dir, `c${seq}.thumb.webp`);
    const frameFile = path.join(dir, `c${seq}.frame.webp`);
    const files = g.outs.map((o) => (o.kind === 'thumb' ? thumbFile : frameFile));
    const clean = () => Promise.all(files.map((f) => fsp.rm(f, { force: true })));
    try {
        await new Promise((resolve, reject) => {
            execFile('ffmpeg', sceneCompose.argv(inputs, g, files), { timeout: timeoutMs, killSignal: 'SIGKILL', signal, maxBuffer: 1 << 20 }, (e, out, err) => {
                if (e) reject(new FrameError('compose', `ffmpeg не склеил кадр: ${e.killed ? 'время вышло' : String(err).replace(/\/\S+/g, '…').slice(-160)}`));
                else resolve();
            });
        });
        const thumb = await fsp.readFile(thumbFile);
        const frame = await fsp.readFile(frameFile);
        const why = sceneCompose.checkWebp(frame, { w: job.w, h: job.h, max: recipe.max })
            || sceneCompose.checkWebp(thumb, { w: recipe.thumb.w, h: recipe.thumb.h, max: protocol.MAX_THUMB_BYTES });
        if (why) throw new FrameError('compose', `склеенный файл не прошёл проверку: ${why}`);
        return { frame, thumb, frameFile, thumbFile };
    } catch (e) {
        await clean();
        throw e instanceof FrameError ? e : new FrameError('compose', e.message);
    }
}

module.exports = { composeJob };
