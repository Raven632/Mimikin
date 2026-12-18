import { clipCount } from './animTiming.js';

// Шаг стрелки в просмотре галереи (GameGallery). Одно «место» — то, что человек видит как одну вещь (владелец 11.12: стрелка у
// всех анимаций ведёт к следующей): анимация из кадров без кругов — место целиком, альбом из кругов (clips) — место на круг, у
// остальных (CG, файлы, которые движутся сами, ролики, Spine, Live2D) место — файл. albums — альбомы вкладки без подмены открытого
// круга (baseAlbums); v — { album, index, clip? }

// Куда попадаем в альбоме i, листая в сторону dir: вперёд — первое место, назад — последнее. Анимация — всегда с первого кадра:
// круг «один раз», в который пришли назад, иначе сразу стоял бы на последнем кадре
export function enterAt(albums, i, dir) {
  const a = albums[i];
  const n = clipCount(a);
  if (n) return { album: i, clip: dir > 0 ? 0 : n - 1, index: 0 };
  if (a.anim) return { album: i, index: 0 };
  return { album: i, index: dir > 0 ? 0 : Math.max(0, a.files.length - 1) };
}

// Следующее место в сторону dir; null — дальше некуда (тогда стрелка ничего не делает)
export function stepTo(albums, v, dir) {
  const a = albums[v.album];
  if (!a) return null;
  const n = clipCount(a);
  if (n) {
    const clip = (v.clip || 0) + dir;
    if (clip >= 0 && clip < n) return { album: v.album, clip, index: 0 };
  } else if (!a.anim) {
    const index = v.index + dir;
    if (index >= 0 && index < a.files.length) return { album: v.album, index };
  }
  const to = v.album + dir;
  return to < 0 || to >= albums.length ? null : enterAt(albums, to, dir);
}

// Пришли шагом: анимация из кадров и круг играют сами, как при открытии из сетки; остальное — без таймера показа
export const playsAt = (albums, to) => !!albums[to?.album]?.anim;
