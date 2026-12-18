// Нить моделей onnxruntime (galleryWorker.js): сессии и их прогоны живут здесь, а не в главном потоке node. В 1.21
// session.run выполняется синхронно в потоке, который его позвал, и сервер (API, порт игр) замирал на 1–1,5 с на каждый
// кадр разметчика. Сюда приходят только данные (тип, числа, размеры), сами тензоры через границу потоков не ходят.
// Нить одна на все модели: привязка onnxruntime держит у себя общий указатель на среду V8, и две нити с onnxruntime
// роняют процесс («Entering the V8 API without proper locking»)
const { parentPort } = require('worker_threads');

const ort = require('onnxruntime-node');
const sessions = new Map();
const plain = (t) => ({ type: t.type, data: t.data, dims: t.dims });

parentPort.on('message', async (msg) => {
    try {
        if (msg.op === 'open') {
            // Без арены памяти сессия разметчика занимает 485 МБ вместо 876, а скорость и ответ те же (сверено побитно)
            const session = await ort.InferenceSession.create(msg.file, { enableCpuMemArena: false, ...msg.options });
            sessions.set(msg.sid, session);
            parentPort.postMessage({ id: msg.id, inputNames: session.inputNames, outputNames: session.outputNames });
        } else if (msg.op === 'release') {
            const session = sessions.get(msg.sid);
            sessions.delete(msg.sid);
            await Promise.resolve(session?.release?.()).catch(() => {});
            parentPort.postMessage({ id: msg.id });
        } else {
            const feeds = Object.fromEntries(Object.entries(msg.feeds).map(([k, t]) => [k, new ort.Tensor(t.type, t.data, t.dims)]));
            const out = await sessions.get(msg.sid).run(feeds);
            parentPort.postMessage({ id: msg.id, out: Object.fromEntries(Object.entries(out).map(([k, t]) => [k, plain(t)])) });
        }
    } catch (e) {
        parentPort.postMessage({ id: msg.id, error: e.message });
    }
});
