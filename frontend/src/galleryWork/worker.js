// Рабочий поток галереи (module Worker): сеть, хранилище, расшифровка, разбор картинок и склейка кадров на OffscreenCanvas —
// здесь, а не на странице, чтобы листание и анимация не ждали декодирования. Сама работа — work.js; страница (index.js) шлёт
// задания { id, op, args } и отмены { op: 'abort', id }, ответ — { id, ok, out } или { id, ok: false, error }. Кадр анимации
// (ImageBitmap) передаётся странице без копии
import { createWork } from './work.js';

const OPS = new Set(['still', 'tile', 'frame', 'recipes', 'trim', 'clear']);
let work = null;
const jobs = new Map();

const fail = (id, err) => self.postMessage({ id, ok: false, error: { name: err?.name || 'Error', message: String(err?.message || err), missing: !!err?.missing, net: !!err?.net } });

self.onmessage = async (e) => {
  const m = e.data || {};
  if (m.op === 'init') { work = createWork(m.opts || {}); return; }
  if (m.op === 'abort') { jobs.get(m.id)?.abort(); jobs.delete(m.id); return; }
  // Картинку, которую готовили заранее, теперь ждёт экран (index.js, made): вперёд очередей. Ответа не нужно
  if (m.op === 'up') { work?.up(m.args || {}); return; }
  if (!work || !OPS.has(m.op)) { fail(m.id, new Error(`нет такой работы: ${m.op}`)); return; }
  const ctl = new AbortController();
  jobs.set(m.id, ctl);
  try {
    const out = await work[m.op](m.args || {}, ctl.signal);
    const bitmap = typeof ImageBitmap === 'function' && out instanceof ImageBitmap;
    // Страница уже ушла (отмена) — кадр никому не нужен
    if (ctl.signal.aborted) { if (bitmap) out.close(); return; }
    self.postMessage({ id: m.id, ok: true, out }, bitmap ? [out] : []);
  } catch (err) {
    if (!ctl.signal.aborted) fail(m.id, err);
  } finally {
    jobs.delete(m.id);
  }
};

self.postMessage({ op: 'ready' });
