import { useEffect, useRef } from 'react';
import { writeSpineCover } from '../galleryView';
import { isOwner } from '../me';

// Обложки плиток наборов Spine и моделей Live2D. Сервер их не рисует, поэтому кадр снимает рамка проигрывателя игры (rigFrame.js): при
// первом просмотре альбома (SpineView, Live2DView) или фоном, не дожидаясь просмотра (captureRig, useRigCovers). Снятое кладётся в браузер
// (galleryView.js) и уходит на сервер (saveRigCover) — на других устройствах плитка с картинкой сразу

// Обложку — в браузер и на сервер (первая присланная там остаётся: PUT повторно ничего не меняет, кроме почти пустой — её заменяет полная). Ошибка сети не страшна
export function saveRigCover(gameId, key, dataUrl) {
  writeSpineCover(gameId, key, dataUrl);
  // На сервер обложку кладёт только владелец: человеку PUT отвечает отказом, и в журнале копился бы шум
  if (!isOwner()) return;
  try {
    const bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
    const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
    fetch(`/api/gallery/${encodeURIComponent(gameId)}/rig-cover?key=${encodeURIComponent(key)}`, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: bytes }).catch(() => {});
  } catch { /* не вышло — обложка осталась в этом браузере */ }
}

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
// Размер скрытого окна: того же вида 4:3, что у окна просмотра, но меньше — плитка 320 px, а память и время съёмки на телефоне дороги
const W = 480, H = 360;
// Сколько движений пробуем, пока кадр не получится непустым
const TRIES = 3;

// Снять обложку альбома album (набор Spine или модель Live2D) в скрытом окне: проигрыватель самой игры в скрытой рамке (rigFrame.js)
// играет то же, что в просмотре, — подождать кадр после начала движения, снять, рамку убрать. → JPEG-строка или null (закрыли, пустой
// кадр). Рамка не открылась (в игре нет проигрывателя) — исключение: этот альбом в сеансе больше не пробуем
export async function captureRig(gameId, album, isDead = () => false) {
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${W}px;height:${H}px;pointer-events:none;overflow:hidden`;
  document.body.appendChild(host);
  try {
    const { openRig } = await import('./rigFrame');
    if (isDead()) return null;
    // Spine: «скелет.json#анимация», снимок через 0,7 с; Live2D: «модель.model3.json#движение», через 1,5 с (у моделей движение
    // разгоняется дольше)
    const l2d = album.live2d;
    const head = l2d ? l2d.model : album.spine.skeleton;
    const nameOf = (f) => f.slice(head.length + 1);
    const after = l2d ? 1500 : 700;
    let why = '';
    const init = l2d
      ? { mode: 'view', sets: [l2d], anim: nameOf(album.files[0]), loop: true, exp: -1, speed: 1, dpr: 1 }
      : { mode: 'view', sets: [album.spine], anim: nameOf(album.files[0]), speed: 1, dpr: 1 };
    const rig = openRig(host, gameId, l2d ? 'live2d' : 'spine', init, { fail: (w) => { why = w; } });
    try {
      await rig.ready;
      for (const [k, f] of album.files.slice(0, TRIES).entries()) {
        if (k) rig.send(l2d ? { t: 'view', anim: nameOf(f), loop: true, exp: -1 } : { t: 'view', anim: nameOf(f) });
        const url = await rig.snap(after);
        if (isDead()) return null;
        if (url) return url;
        if (why) throw new Error(why);
      }
      return null;
    } finally {
      rig.destroy();
    }
  } finally {
    host.remove();
  }
}

// Не вышло в этом сеансе — повторно не пробуем (ключ игра/альбом)
const failed = new Set();

// Ждём, пока вкладка видна и браузер не занят, плюс пауза между кадрами: съёмка грузит главный поток на секунды,
// и без перерыва страница (чип «CG», прокрутка) отзывалась бы с задержкой. false — эффект закрыли
async function breathe(isDead) {
  await wait(1500);
  while (!isDead() && document.hidden) await wait(1000);
  if (isDead()) return false;
  await new Promise((ok) => (window.requestIdleCallback ? window.requestIdleCallback(ok, { timeout: 4000 }) : setTimeout(ok, 200)));
  return !isDead();
}

// Фоновая съёмка обложек: albums — наборы без обложки в видимом списке; по одному, с паузами, пока не paused (открыт
// просмотр или плеер сцены — там свой холст WebGL). Снято — onCover(key, dataUrl). Сбой одного не мешает остальным и галерее.
// Очередь читаем из ref на каждом шаге: снятая обложка убирает альбом из списка, и эффект не должен из-за этого
// перезапускаться — иначе начатая съёмка следующего бросалась бы и шла заново (лишние окна и контексты WebGL)
export function useRigCovers(gameId, albums, paused, onCover) {
  const cb = useRef(onCover);
  const queue = useRef(albums);
  useEffect(() => { cb.current = onCover; queue.current = albums; });
  const any = albums.some((a) => !failed.has(`${gameId}/${a.key}`));
  useEffect(() => {
    if (paused || !any) return undefined;
    let dead = false;
    const done = new Set();
    (async () => {
      let first = true;
      while (!dead) {
        const a = queue.current.find((x) => !failed.has(`${gameId}/${x.key}`) && !done.has(x.key));
        if (!a) { await wait(500); continue; }
        if (!first && !(await breathe(() => dead))) return;
        first = false;
        const id = `${gameId}/${a.key}`;
        try {
          const url = await captureRig(gameId, a, () => dead);
          if (dead) return;
          if (!url) { failed.add(id); continue; }
          done.add(a.key);
          saveRigCover(gameId, a.key, url);
          cb.current(a.key, url);
        } catch { if (!dead) failed.add(id); }
      }
    })();
    return () => { dead = true; };
  }, [gameId, paused, any]);
}
