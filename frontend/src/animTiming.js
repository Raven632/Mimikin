// Темп покадровой анимации (галерея игры и «Избранное»). Сервер присылает у анимаций Drill_up порядок показа seq (номера кадров
// альбома, с повторами: «стоит, качнулась, стоит») и задержки delays (мс на каждый показ, а без seq — на каждый кадр). Нет их —
// кадры по кругу в темпе fps, как и раньше. Позиция pos — номер показа в этом порядке; без seq она и есть номер кадра

// Кадр ещё не готов (или вкладка в фоне) — проверяем снова через столько мс, а не через задержку показа: она бывает и в минуту
export const RETRY_MS = 100;

// Порядок показа или null (кадры подряд)
export const playOrder = (a) => (Array.isArray(a?.seq) && a.seq.length >= 2 ? a.seq : null);

// Сколько показов в круге: n — кадров в альбоме
export const playLength = (a, n) => playOrder(a)?.length ?? n;

// Номер кадра на позиции pos
export const frameAt = (a, pos) => {
  const o = playOrder(a);
  return o ? o[((pos % o.length) + o.length) % o.length] : pos;
};

// Сколько мс стоит показ pos: своя задержка, если она есть у каждого показа, иначе 1000 / fps
export const delayAt = (a, pos, fps, len) => {
  const d = a?.delays;
  if (Array.isArray(d) && d.length === len && Number(d[pos]) > 0) return Number(d[pos]);
  return 1000 / fps;
};

// Позиция кадра index: прежняя, если там этот кадр, иначе первый его показ (кадр выбрали полосой или стрелкой)
export const posOf = (a, index, pos) => {
  const o = playOrder(a);
  if (!o) return index;
  if (Number.isInteger(pos) && o[pos] === index) return pos;
  const k = o.indexOf(index);
  return k >= 0 ? k : 0;
};

// Что отправить в избранное вместе с кадрами: порядок и задержки, если они есть
export const timingOf = (a) => ({ ...(playOrder(a) ? { seq: a.seq } : {}), ...(Array.isArray(a?.delays) ? { delays: a.delays } : {}) });

// Клипы: у альбома события сервер пишет clips — позиции начала каждого круга показа (в seq, а без seq — номера кадров), чтобы
// игра и просмотр играли круг за кругом, а не всё склеенное. Нет поля или оно не годится — альбом играет как раньше (0 клипов)
export const clipCount = (a) => {
  const c = a?.clips;
  if (!Array.isArray(c) || c.length < 2 || c[0] !== 0) return 0;
  const n = playLength(a, Array.isArray(a.files) ? a.files.length : 0);
  for (let k = 1; k < c.length; k++) if (!Number.isInteger(c[k]) || c[k] <= c[k - 1] || c[k] >= n) return 0;
  return c.length;
};

// Клип, в котором лежит позиция показа pos
export const clipAt = (a, pos) => {
  const c = clipCount(a);
  let k = 0;
  for (let i = 1; i < c; i++) if (a.clips[i] <= pos) k = i;
  return k;
};

// Клип k как самостоятельный альбом: его кадры в порядке первого показа, seq и delays пересчитаны под них. Обычный таймер
// (frameAt, delayAt, posOf) и плеер устройства играют его без изменений; once — игра показывает круг один раз
export function clipView(a, k) {
  const c = clipCount(a);
  if (!c || !Number.isInteger(k) || k < 0 || k >= c) return a;
  const total = playLength(a, a.files.length);
  const from = a.clips[k];
  const to = k + 1 < c ? a.clips[k + 1] : total;
  const order = playOrder(a);
  const delays = Array.isArray(a.delays) && a.delays.length === total ? a.delays.slice(from, to) : null;
  const once = Array.isArray(a.once) && a.once.includes(k);
  const { clips, once: _once, seq, delays: _delays, ...rest } = a; // eslint-disable-line no-unused-vars
  if (!order) return { ...rest, files: a.files.slice(from, to), ...(delays ? { delays } : {}), once };
  const first = new Map();
  const files = [];
  const mapped = order.slice(from, to).map((i) => {
    if (!first.has(i)) { first.set(i, files.length); files.push(a.files[i]); }
    return first.get(i);
  });
  // Кадры подряд без повторов — порядок не нужен: задержки тогда по кадрам, как у альбома без seq
  const plain = mapped.every((i, p) => i === p);
  return { ...rest, files, ...(plain ? {} : { seq: mapped }), ...(delays ? { delays } : {}), once };
}

// Где в альбоме с клипами лежит кадр-файл: клип и номер кадра в нём (первый клип, где он есть); null — альбом без клипов или кадра нет
export function clipOf(a, file) {
  for (let k = 0; k < clipCount(a); k++) {
    const i = clipView(a, k).files.indexOf(file);
    if (i >= 0) return { clip: k, index: i };
  }
  return null;
}
