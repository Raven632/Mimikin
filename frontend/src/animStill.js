import { clipCount, clipView } from './animTiming.js';
import { eventOfAlbum } from './foundScenes.js';

// Анимация той же сцены в CG и «Сценах» (иначе она лежит только в «Анимациях», а в CG и «Сценах»
// стоит неподвижный кадр без значка, и её не находят). Анимация — покадровый альбом (anim) вкладки «Анимации»: не ролик-петля,
// не набор Spine и не модель Live2D. Связь — то же событие (album.ev ↔ ключ «scenes/<событие>/…») или те же кадры

const CG = '@cg/';
const isCg = (f) => typeof f === 'string' && f.startsWith(CG);
const framesAnim = (a) => !!a.anim && a.kind !== 'engine' && !a.spine && !a.live2d && Array.isArray(a.files) && a.files.length >= 2;
// Сцена, ради которой открывают сам альбом CG: реплики, выбор, гости (у них свои кадры). Сводки нет (старое оглавление) — не знаем,
// считаем, что есть. Сцена без реплик — тот же круг кадров один раз (поцелуй Dusk River): её место заняла бы анимация
const talks = (a) => !!a.script && (!!a.scenes?.length || !a.sum || a.sum.l > 0 || !!a.sum.c || !!a.sum.b);

// Альбом CG, у которого все кадры — кадры одной анимации (у альбома из кругов — одного круга): в сетке CG вместо него — эта
// анимация (плитка со значком петли, нажатие её играет), под его ключом, названием, событием и сценой. Обложка — его кадр: в CG
// плитка та же, только живая. Альбом со своими кадрами, «Отдельные картинки» и CG со сценой с репликами остаются как были:
// там анимация — часть, и нажатие открывает кадры и «Смотреть сцену»
function stillOf(a, byFile) {
  if (a.kind !== 'cg' || a.anim || a.loose || !Array.isArray(a.files) || !a.files.length || talks(a)) return null;
  const tried = new Set();
  for (const f of a.files) {
    for (const x of byFile.get(f) || []) {
      if (tried.has(x)) continue;
      tried.add(x);
      const n = clipCount(x);
      for (let k = 0; k < (n || 1); k++) {
        const v = n ? clipView(x, k) : x;
        const have = new Set(v.files);
        if (!a.files.every((g) => have.has(g))) continue;
        // Сцена и событие — альбома CG: у анимации бывает своя сцена (сценарий сцены, все кадры которой ушли в анимацию), но
        // ключ теперь его, а сценарий сервер ищет по ключу
        const { script, scenes, sum, ev, title, clips, ...anim } = v; // eslint-disable-line no-unused-vars
        return { ...anim, key: a.key, kind: 'cg', anim: true, cover: a.cover || a.files[0], of: x.key,
          ...(a.ev ? { ev: a.ev } : {}), ...(a.title ? { title: a.title } : {}), ...(a.label ? { label: a.label } : {}), ...(a.script ? { script: a.script, ...(a.sum ? { sum: a.sum } : {}) } : {}) };
      }
    }
  }
  return null;
}

// Связи оглавления — один раз на список альбомов (оглавление не меняется, пока его не пришлют заново): события анимаций, кадр →
// анимации с ним и альбомы CG, которые в сетке CG — анимация (альбом → то, что показать вместо него)
const MEMO = new WeakMap();
const NONE = { events: new Set(), byFile: new Map(), stills: new Map() };
export function animLinks(albums) {
  if (!Array.isArray(albums)) return NONE;
  const had = MEMO.get(albums);
  if (had) return had;
  const events = new Set();
  const byFile = new Map();
  for (const a of albums) {
    if (!a || !framesAnim(a)) continue;
    const ev = /^scenes\//.test(a.key || '') ? eventOfAlbum(a) : '';
    if (ev) events.add(ev);
    for (const f of new Set(a.files)) { const list = byFile.get(f); if (list) list.push(a); else byFile.set(f, [a]); }
  }
  const stills = new Map();
  if (byFile.size) for (const a of albums) { const s = a && stillOf(a, byFile); if (s) stills.set(a, s); }
  const out = { events, byFile, stills };
  MEMO.set(albums, out);
  return out;
}

// Есть ли у сцены анимация того же события или хотя бы два кадра одной анимации (сцена показывает, как она движется); ev — событие
// строки (у гостя альбома его нет), files — её кадры. Значок петли на плитке сцены — и тогда, когда сценарий проходит круг один раз
export function sceneHasAnim(ev, files, links) {
  if (ev && links.events.has(ev)) return true;
  const seen = new Map();
  for (const f of new Set(files || [])) {
    for (const x of links.byFile.get(f) || []) {
      const n = (seen.get(x) || 0) + 1;
      if (n >= 2) return true;
      seen.set(x, n);
    }
  }
  return false;
}

// Обложка плитки анимации: первый кадр — сырой файл, а остальные — склейки «@cg/…» (основа петли, не обрезанная по окну врезки:
// картинка во весь экран, окно — полоска наверху на чёрном) — первая склейка. Обложку, выбранную иначе, не трогаем. Для старого
// оглавления: новая сборка такой кадр убирает сама
export const animCover = (files, cover = files?.[0]) => (Array.isArray(files) && files.length >= 2 && cover === files[0] && !isCg(files[0]) && files.slice(1).every(isCg) ? files[1] : cover);

// «N скрыто» над сеткой CG — по тому, что убрала сетка: у альбома CG — скрытые кадры (они уходят по одному), у кадра анимации
// (stillOf) — одна плитка: скрыт любой её кадр — уходит вся анимация. hiddenIn(files) — тег из «Не показывать» на одном из кадров
export const cgHidden = (a, hiddenIn) => (a.anim ? (hiddenIn(a.files) ? 1 : 0) : a.files.filter((f) => hiddenIn([f])).length);
