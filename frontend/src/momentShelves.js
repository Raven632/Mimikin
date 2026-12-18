// Вкладка «Моменты» в окне игры: что на какой полке. Чистая логика без React — её проверяет tests/unit/momentShelves.test.js.
// Данные — ответ GET /api/marks/<игра> (api/src/utils/marks.js) и слоты сохранений игры:
//   «Мои моменты»  — сам нажал P или «Оставить» (kind 'mark', есть сейв); не стираются, с них «Продолжить»;
//   «Перемотка»    — точки, которые игра ставит сама (kind 'auto', в том числе «перед читом» и «Где вышли»);
//   «Кадры»        — снимок без состояния (kind 'shot', save: false): играть с него нельзя;
//   «Сейвы игры»   — слоты самой игры.

// Свой момент: не точка перемотки и не кадр без сейва. save не пришёл — как раньше, считается сейвом
export const isOwn = (m) => m.kind !== 'auto' && m.kind !== 'shot' && m.save !== false;

// Номер прохождения точки; без номера (записана до того, как Mimikin различал прохождения) — 0, «Раньше»
const runOf = (m) => (Number.isInteger(m.run) ? m.run : 0);

// Новые — первыми, при равном времени порядок как у сервера (id по убыванию)
const newest = (a, b) => b.at - a.at;

// Раскладка по полкам. «Где вышли» хранится по три на прохождение (страховка прореживания), а показываем одну, самую свежую:
// остальные — прошлые выходы того же прохождения, там их место занимают обычные точки
export function shelvesOf(items, slots) {
  const list = Array.isArray(items) ? items : [];
  const own = list.filter(isOwn).sort(newest);
  const pictures = list.filter((m) => m.kind !== 'auto' && !isOwn(m)).sort(newest);
  const auto = list.filter((m) => m.kind === 'auto');
  const exits = [];
  const seen = new Set();
  for (const m of auto.filter((x) => x.why === 'exit').sort(newest)) {
    if (seen.has(runOf(m))) continue;
    seen.add(runOf(m));
    exits.push(m);
  }
  const keep = new Set(exits.map((m) => m.id));
  // От старых к новым: время идёт в одну сторону, как на плёнке в игре
  const rewind = auto.filter((m) => m.why !== 'exit' || keep.has(m.id)).sort((a, b) => a.at - b.at);
  return { own, saves: Array.isArray(slots) ? slots : [], rewind, pictures, exits };
}

// Ряды перемотки по прохождениям: первым — самое новое («Это прохождение»), «Раньше» (без номера) — последним.
// В каждом ряду точки от старых к новым; ended — ряд кончается «Где вышли»
export function runRows(rewind) {
  const by = new Map();
  for (const m of rewind) {
    const n = runOf(m);
    if (!by.has(n)) by.set(n, []);
    by.get(n).push(m);
  }
  const rows = [...by.entries()].sort((a, b) => (a[0] === 0) - (b[0] === 0) || b[0] - a[0])
    .map(([run, points]) => ({ run, points, ended: points[points.length - 1]?.why === 'exit', last: Math.max(...points.map((m) => m.at)) }));
  // Нынешнее — то, где человек был последним: у него самая свежая точка. Номер тут не судья: загрузил сейв из первого
  // прохождения и играл в нём — «Это прохождение» то, первое. Свежесть равна — берём большой номер (ряды уже по номерам)
  let now = 0;
  rows.forEach((r, i) => { if (r.last > rows[now].last) now = i; });
  const ordered = rows.length ? [rows[now], ...rows.filter((_, i) => i !== now)] : [];
  return ordered.map((r, i) => ({ run: r.run, points: r.points, ended: r.ended, current: i === 0 }));
}

// С какой полки открыть вкладку: где что-то есть, «Мои» — первыми
// (кадры без сейва лежат внизу «Моих», поэтому они тоже ведут туда)
export function firstShelf({ own, pictures = [], saves, rewind }) {
  return own.length || pictures.length ? 'mine' : saves.length ? 'saves' : rewind.length ? 'rewind' : 'mine';
}

// Почему точка перемотки здесь: значок и подпись. cheat — «перед читом» (чит-меню и «облегчить бой» ставят её сами)
export const WHY_GROUPS = ['pin', 'scene', 'choice', 'battle', 'map', 'timer', 'back', 'exit', 'cheat'];
export const whyOf = (m) => (m.pin ? 'pin' : WHY_GROUPS.includes(m.why) ? m.why : 'timer');

// Подпись точки: причина и что за ней («Перед боем: Слизни»)
export function whyTitle(m, t) {
  const why = t.shots_why;
  if (m.pin) return m.label ? `${why.pin}: ${m.label}` : why.pin;
  if (m.why === 'scene' || m.why === 'battle' || m.why === 'choice') return m.label ? `${why[m.why]}: ${m.label}` : why[m.why];
  if (m.why === 'map') return `${why.map}${m.map || m.label ? `: ${m.map || m.label}` : ''}`;
  if (m.why === 'back') return why.back;
  // Посреди сцены — реплика, на которой вышли (как «Перед сценой: <реплика>»); на карте — сама карта
  if (m.why === 'exit') return (m.mid && m.label) || m.map ? `${why.exit}: ${(m.mid && m.label) || m.map}` : why.exit;
  // «До облегчения», «До открытия сцен» — подпись и есть причина
  if (m.why === 'cheat') return m.label || why.cheat;
  return m.label || m.map || why.timer;
}
