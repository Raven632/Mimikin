const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { ORT_VERSION, fromEnv } = require('./settings.js');

// `--check`: проверка образа помощника после сборки, без сервера, моделей и видеокарты (после docker build -f Dockerfile.helper).
// Видеокарту в сборке взять негде, поэтому здесь только то, что можно проверить без неё: модули грузятся, onnxruntime той версии,
// что записана в settings.js, библиотека CUDA на месте (если образ с CUDA), TF32 выключен, ffmpeg есть и склеивает кадр.
// Пробная склейка: два цветных слоя по общему построителю (services/sceneCompose.js) во временной папке; результат —
// простой VP8 нужного размера. Версии ffmpeg, swscale и libwebp образа видны в журнале сборки без скачивания образа
async function probeCompose(compose) {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mimikin-compose-'));
    try {
        // Экран как у игр на MV: миниатюра 360×276 проверяет и уменьшение, и округление высоты до чётной
        const screen = { w: 816, h: 624 };
        const jobs = [{ thumb: true, layers: [{ rel: 'red' }, { rel: 'blue', x: 40, y: 30, zx: 50, zy: 50, op: 200 }] }];
        const g = compose.graph(jobs, screen);
        const inputs = g.keys.flatMap((k) => ['-f', 'lavfi', '-i', `color=c=${k}:s=${screen.w}x${screen.h}:d=1`]);
        const files = g.outs.map((o) => path.join(dir, `${o.kind}.webp`));
        await new Promise((resolve, reject) => {
            execFile('ffmpeg', compose.argv(inputs, g, files), { timeout: 60000 }, (e, so, se) => (e ? reject(new Error(`ffmpeg не склеил пробу: ${String(se).slice(-200)}`)) : resolve()));
        });
        const size = compose.frameSize(jobs[0].layers, screen);
        const sizes = { frame: size, thumb: compose.thumbSize(size.w, size.h) };
        for (const [i, o] of g.outs.entries()) {
            const why = compose.checkWebp(await fs.promises.readFile(files[i]), sizes[o.kind]);
            if (why) return `проба склейки: ${o.kind === 'thumb' ? 'миниатюра' : 'кадр'} не прошла проверку: ${why}`;
        }
        return '';
    } finally {
        await fs.promises.rm(dir, { recursive: true, force: true });
    }
}

async function run({ env = process.env, out = (line) => console.log(line) } = {}) {
    const fails = [];
    const say = (line) => out(`[Помощник] ${line}`);
    try {
        const settings = fromEnv(env);
        const ort = require('onnxruntime-node/package.json').version;
        if (ort !== ORT_VERSION) fails.push(`onnxruntime-node ${ort}, а в settings.js ${ORT_VERSION}`);
        const tags = require('../services/galleryTags.js');
        const vision = require('../services/galleryVision.js');
        const faces = require('../services/galleryFaces.js');
        const { FFMPEG_ONE } = require('../services/galleryModels.js');
        const protocol = require('./protocol.js');
        const versions = protocol.versionsOf({ tags, vision, faces });
        if (!Object.values(versions).every(Boolean)) fails.push('у моделей нет версий');
        const prep = protocol.prepCode({ tags, vision, faces, ffmpegOne: FFMPEG_ONE });
        if (settings.ep === 'cuda') {
            const bin = path.join(path.dirname(require.resolve('onnxruntime-node')), '..', 'bin', 'napi-v3', 'linux', 'x64');
            if (!fs.existsSync(path.join(bin, 'libonnxruntime_providers_cuda.so'))) fails.push('нет libonnxruntime_providers_cuda.so: onnxruntime-node собран без CUDA');
            if (env.NVIDIA_TF32_OVERRIDE !== '0') fails.push('NVIDIA_TF32_OVERRIDE не 0: видеокарта считала бы не так, как сервер');
        }
        const ff = await require('./main.js').ffmpegInfo();
        if (!ff.version) fails.push('ffmpeg не найден');
        say(`onnxruntime-node ${ort}, ${settings.ep === 'cuda' ? 'видеокарта (CUDA)' : 'процессор'}, ${ff.version.split(' ').slice(0, 3).join(' ')}`);
        say(`модели ${JSON.stringify(versions)}, подготовка ${prep}`);
        const compose = require('../services/sceneCompose.js');
        say(`склейка: код ${compose.CODE}; ${ff.version}; swscale ${ff.swscale}; libwebp ${ff.webp}`);
        const why = ff.version ? await probeCompose(compose) : '';
        if (why) fails.push(why);
        else if (ff.version) say('проба склейки: кадр и миниатюра в порядке');
    } catch (e) {
        fails.push(e.message);
    }
    for (const f of fails) say(`ОШИБКА: ${f}`);
    if (!fails.length) say('образ в порядке');
    return !fails.length;
}

module.exports = { run };
