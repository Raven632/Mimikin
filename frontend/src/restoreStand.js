// Расписание стойки после восстановления из копии (components/BackupCopies.jsx, RestoreStand). Чистая функция: время каждой
// посадки и счёт «N из M» в любой миг. Правила от жалобы «когда много игр, анимации ломаются»:
//  - играют только ряды, видные в стойке без прокрутки: первый — по одной, дальше — рядами;
//  - остальные игры появляются разом одним тихим проявлением, пока счёт добегает до общего числа;
//  - в сумме 3-4 секунды при любом размере копии; уменьшенное движение — только проявление, около секунды.
export const START = 250;   // мс до первой посадки: окно успевает встать на место
const ONE = 150;            // первый ряд: промежуток между играми
const STAG = 24;            // внутри ряда: сдвиг соседних
const LAND = 260;           // первый ряд: сколько игра входит в гнездо
const ROW_LAND = 200;       // остальные ряды
const REST_MS = 450;        // проявление остальных
const TAIL = 350;           // пауза после последней посадки

const ease = (p) => 1 - (1 - p) ** 3;

// present — по каждой игре копии: есть ли файлы; cols — игр в ряду; rows — рядов, видных без прокрутки
export function standPlan({ present, cols, rows, reduced = false }) {
  const total = present.length;
  const c = Math.max(1, cols | 0);
  const seeRows = Math.max(1, rows | 0);
  const vis = Math.min(total, c * seeRows);
  const one = Math.min(ONE, 1200 / c);
  const rowGap = Math.min(200, 1000 / Math.max(1, seeRows - 1));
  const base = START + (c - 1) * one + LAND;
  const slots = [];
  for (let i = 0; i < vis; i++) {
    const r = Math.floor(i / c);
    if (reduced) { slots.push({ at: 100 + r * 90, dur: 200 }); continue; }
    slots.push(r === 0
      ? { at: START + i * one, dur: LAND }
      : { at: base + (r - 1) * rowGap + (i % c) * STAG, dur: ROW_LAND });
  }
  // Миг, когда игра «села» (счёт растёт, кромка загорается): три четверти пути — дальше она только дожимается
  for (const s of slots) s.seat = s.at + s.dur * (reduced ? 1 : 0.75);
  const lastSeat = slots.reduce((m, s) => Math.max(m, s.seat), 0);
  const rest = total - vis;
  const restAt = lastSeat + 150;
  const end = (rest ? restAt + REST_MS : lastSeat) + TAIL;

  // prefix[k] — сколько из первых k игр на месте; игры за видимыми рядами идут по порядку
  const prefix = [0];
  present.forEach((p, i) => prefix.push(prefix[i] + (p ? 1 : 0)));

  // Сколько игр уже посчитано и сколько из них на месте — в миг t
  const countAt = (t) => {
    let n = 0, on = 0;
    slots.forEach((s, i) => { if (s.seat <= t) { n++; if (present[i]) on++; } });
    if (rest && t >= restAt) {
      const k = Math.round(ease(Math.min(1, (t - restAt) / REST_MS)) * rest);
      n += k;
      on += prefix[vis + k] - prefix[vis];
    }
    return { n, on };
  };
  return { total, vis, cols: c, rest, slots, restAt, restMs: REST_MS, end, countAt };
}
