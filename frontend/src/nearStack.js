// Стопки в сетке «Картинок»: почти одинаковые картинки подряд — одной плиткой. Что похоже, решает сервер (galleryNear.js) и присылает
// вместе с оглавлением (near: [[ключ альбома, …], …]); здесь — только как из плиток получается стена. Порядок альбомов и стрелки в
// просмотре стопок не знают: листается всё подряд
export const NEAR_MIN = 3;

// Ключ альбома → { id: номер стопки, cover: обложка, по которой её признали }
export function nearMap(near, albums) {
  const of = new Map();
  if (!Array.isArray(near) || !near.length) return of;
  const covers = new Map(albums.map((a) => [a.key, a.cover || a.files[0]]));
  for (const keys of near) if (Array.isArray(keys)) for (const k of keys) if (covers.has(k)) of.set(k, { id: keys[0], cover: covers.get(k) });
  return of;
}

// Плитки сетки → стена. Подряд стоят от трёх плиток одной стопки — вместо них одна: stack — все её плитки, а показана первая незакрытая
// («Не показывать»: closed). Раскрытая (open) — те же плитки на своих местах с pile: по нему видно первую и последнюю.
// Отбор убрал из середины или сменил альбому обложку — он уже не из стопки, и осталось меньше трёх подряд — стоят как есть
export function stackTiles(tiles, of, open, closed = () => false) {
  if (!of.size) return tiles;
  const idOf = ({ a, k }) => { const s = k === undefined && !a.anim ? of.get(a.key) : null; return s && s.cover === (a.cover || a.files[0]) ? s.id : null; };
  const out = [];
  // Анимация посередине (в CG её показывает плитка кадра) или слой во «Всём» рвут стопку сервера на две. Это разные стопки на стене:
  // номер у каждой свой, иначе нажатие раскрыло бы обе, а «Свернуть» у второй увело бы к первой
  const runs = new Map();
  for (let i = 0; i < tiles.length;) {
    const group = idOf(tiles[i]);
    let j = i + 1;
    while (group !== null && j < tiles.length && idOf(tiles[j]) === group) j++;
    const run = tiles.slice(i, j);
    i = j;
    if (run.length < NEAR_MIN) { out.push(...run); continue; }
    runs.set(group, (runs.get(group) || 0) + 1);
    const id = runs.get(group) > 1 ? `${group}\n${runs.get(group)}` : group;
    if (open.has(id)) out.push(...run.map((x, at) => ({ ...x, pile: { id, at, n: run.length } })));
    else out.push({ ...(run.find((x) => !closed(x)) || run[0]), stack: run, stackId: id });
  }
  return runs.size ? out : tiles;
}

// Где на стене плитка альбома album (круг clip); -1 — нет. Закрытую стопку, в которой она лежит, отдаёт целиком
export const wallAt = (wall, album, clip) => {
  const mine = (x) => x.i === album && (x.k === undefined || x.k === (clip || 0));
  return wall.findIndex((x) => (x.stack ? x.stack.some(mine) : mine(x)));
};
