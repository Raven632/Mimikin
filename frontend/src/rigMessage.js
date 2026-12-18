// Сообщения рамки проигрывателей Spine и Live2D (components/rigFrame.js, api/src/rig/) — чистые функции без браузера: их проверяют
// быстрые тесты. В рамке работает чужой код (проигрыватель игры или загруженный владельцем), поэтому всё, что она присылает, проверяем
const SNAP_MAX = 256 * 1024; // обложка — JPEG не больше этого (PUT rig-cover принимает столько же)
const JPEG = 'data:image/jpeg;base64,';
// Почему не играет: none — в игре нет проигрывателя (знает сервер), server — сервер игр не ответил; остальные шлёт рамка
const WHY = new Set(['none', 'runtime', 'version', 'files', 'webgl', 'server']);

// Ответ рамки → проверенное сообщение или null (чужое, битое, лишнее)
export function readRigMessage(d) {
  if (!d || typeof d !== 'object' || typeof d.t !== 'string') return null;
  if (d.t === 'ready') return { t: 'ready', pixi: typeof d.pixi === 'string' ? d.pixi.slice(0, 20) : '' };
  if (d.t === 'fail') return { t: 'fail', why: WHY.has(d.why) ? d.why : 'runtime' };
  if (d.t === 'synced') return Number.isSafeInteger(d.token) ? { t: 'synced', token: d.token } : null;
  if (d.t === 'snap') {
    if (!Number.isSafeInteger(d.id)) return null;
    const u = d.url;
    const ok = typeof u === 'string' && u.startsWith(JPEG) && u.length <= JPEG.length + Math.ceil(SNAP_MAX / 3) * 4 && /^[A-Za-z0-9+/]*={0,2}$/.test(u.slice(JPEG.length));
    return { t: 'snap', id: d.id, url: ok ? u : null };
  }
  return null;
}

// Ответ сервера о рамке (GET /api/gallery/:id/rig-frame) → почему набор или модель не играет или '' (играет). none — ни в игре, ни
// среди загруженных владельцем проигрывателя нет (spare — запасной из загруженного); isolation — игры идут с адреса библиотеки
// (GAME_ISOLATION=off): рамка стояла бы рядом со входом библиотеки, и её не открываем, даже если сервер (старый) прислал адрес не на
// сервере игр
export function rigInfoWhy(d) {
  const any = d?.runtime || d?.spare;
  if (d?.why === 'isolation' || (any && d.mode !== 'frame')) return 'isolation';
  if (!any || typeof d.base !== 'string' || typeof d.page !== 'string') return 'none';
  return '';
}

// Какие анимации набора бывают в сцене (номер набора → имена): по ним рамка считает границу «вписать»
export function usedAnims(steps) {
  const used = {};
  for (const x of steps || []) {
    if (x.k !== 'spine' || x.off || !Number.isInteger(x.s)) continue;
    (used[x.s] ||= []).push(...(Array.isArray(x.a) ? x.a : []));
  }
  for (const k of Object.keys(used)) used[k] = [...new Set(used[k])];
  return used;
}
