import { useLayoutEffect, useRef, useState } from 'react';
import { WAITS, LOST_MS } from './netWaits.js';

// Картинки просмотра и сбой сети: короткий обрыв (телефон сменил сеть, сервер перезапускается) человек видеть не должен — повторяем
// сами, но конечное число раз; дальше окно пишет, что случилось, и даёт «Ещё раз» (PictureNote.jsx)

export { WAITS };
const ASK_MS = 8000;

const abortError = () => Object.assign(new Error('отменено'), { name: 'AbortError' });
export const wait = (ms, signal) => new Promise((ok, no) => {
  if (signal?.aborted) { no(abortError()); return; }
  const timer = setTimeout(() => { signal?.removeEventListener('abort', off); ok(); }, ms);
  const off = () => { clearTimeout(timer); no(abortError()); };
  signal?.addEventListener('abort', off, { once: true });
});

// Почему адрес не открылся картинкой: у <img> кода ответа нет, спрашиваем сервер без тела. 'gone' — такого файла больше нет (игру удалили,
// галерею пересобрали), повторять незачем; 'net' — сервер не ответил или ответил ошибкой; 'bad' — отвечает, но это не картинка
export async function whyNot(url) {
  if (url.startsWith('blob:')) return 'bad';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ASK_MS);
  try {
    const r = await fetch(url, { method: 'HEAD', cache: 'no-store', signal: ctl.signal });
    return r.ok ? 'bad' : r.status === 404 || r.status === 410 ? 'gone' : 'net';
  } catch {
    return 'net';
  } finally {
    clearTimeout(timer);
  }
}

// Картинка заранее: Image, когда раскодирована. signal — больше не нужна: загрузка обрывается и не занимает место в очереди браузера.
// waits — паузы повторов ([] — без них: не вышло у соседа — его спросят, когда откроют). Отказ — ошибка с why (whyNot)
export async function loadPicture(url, { signal, waits = WAITS, keep } = {}) {
  for (let i = 0; ; i++) {
    if (signal?.aborted) throw abortError();
    const img = new Image();
    keep?.(img);
    const stop = () => { img.src = ''; };
    signal?.addEventListener('abort', stop, { once: true });
    img.src = url;
    const ok = await (img.decode ? img.decode() : new Promise((yes, no) => { img.onload = yes; img.onerror = no; })).then(() => true, () => false);
    signal?.removeEventListener('abort', stop);
    if (signal?.aborted) throw abortError();
    if (ok) return img;
    const why = waits.length ? await whyNot(url) : 'net';
    if (why === 'gone' || i >= waits.length) throw Object.assign(new Error('картинка не открылась'), { why });
    await wait(waits[i], signal);
  }
}

// Длинная ветка сцены (SceneView, film.js): шаги её файла с сервера, с теми же повторами. Отказ — ошибка с why: 'gone' — такой ветки больше
// нет (галерею с тех пор пересобрали), 'net' — нет связи. Молчащий сервер ждём не дольше PART_MS
const PART_MS = 20000;
export async function loadPart(url, waits = WAITS) {
  for (let i = 0; ; i++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), PART_MS);
    let why = 'net';
    try {
      const r = await fetch(url, { signal: ctl.signal });
      const d = r.ok ? await r.json() : null;
      if (Array.isArray(d?.steps)) return d.steps;
      if (r.status === 404 || r.status === 410) why = 'gone';
    } catch { /* сеть: ниже — ещё раз */ } finally { clearTimeout(timer); }
    if (why === 'gone' || i >= waits.length) throw Object.assign(new Error('ветка сцены не пришла'), { why });
    await wait(waits[i]);
  }
}

// Кадры анимации, которые не пришли и после повторов. Просим их снова не раньше LOST_MS (early), а файла, которого больше нет (404),
// — никогда; again — начали анимацию заново: пропавшее из-за сети — тоже заново
export class Lost {
  constructor(now = () => performance.now()) { this.map = new Map(); this.now = now; }
  add(key, why) { this.map.set(key, why === 'gone' ? Infinity : this.now() + LOST_MS); }
  has(key) { return this.map.has(key); }
  delete(key) { this.map.delete(key); }
  early(key) { return this.map.get(key) > this.now(); }
  again() { for (const [key, at] of this.map) if (at < Infinity) this.map.delete(key); }
  // Почему нет всех этих: 'gone' — ни одного файла больше нет, иначе 'net'
  why(keys) { return keys.every((key) => this.map.get(key) === Infinity) ? 'gone' : 'net'; }
}

// Картинка на экране. src — её адрес на сервере ('' — повторять нечего). failed — в onError картинки (el — она сама: без значка
// «битой», gallery.css pic-lost); n — в её key: новый номер — новая загрузка того же адреса; why — сами не справились (whyNot; тогда
// же зовём onLost); again — «Ещё раз»
export function usePictureRetry(src, onLost) {
  const [st, setSt] = useState({ src, n: 0, tries: 0, why: '' });
  // Другая картинка — попытки сначала; вернулись к прежней — тоже: она грузится заново, и прошлый сбой уже не о ней. Номер только растёт:
  // тот же адрес на миг ушёл с экрана (пустили и остановили показ) — загруженную картинку не пересоздаём
  const now = st.src === src ? st : { src, n: st.n, tries: 0, why: '' };
  if (now !== st) setSt(now);
  // Какой это показ: повтор ждёт паузу, а за это время успевают уйти и вернуться — у той картинки свои попытки
  const live = useRef(null);
  useLayoutEffect(() => { live.current = src ? {} : null; return () => { live.current = null; }; }, [src]);
  const failed = async (el) => {
    el?.classList.add('pic-lost');
    const mine = live.current;
    if (!mine) return;
    const { n, tries } = now;
    const why = await whyNot(src);
    if (live.current !== mine) return;
    if (why === 'gone' || tries >= WAITS.length) { setSt({ src, n, tries, why }); onLost?.(); return; }
    await wait(WAITS[tries]);
    if (live.current === mine) setSt({ src, n: n + 1, tries: tries + 1, why: '' });
  };
  return { n: now.n, why: now.why, failed, again: () => setSt({ src, n: now.n + 1, tries: 0, why: '' }) };
}
