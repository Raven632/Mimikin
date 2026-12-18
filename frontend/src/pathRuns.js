// Прохождения в «Пути» окна игры: что показать для выбранного («Это прохождение», «Все», «Прохождение N», «Раньше»), где
// рисовать разрывы, что считать в цифрах наверху. Чистая логика, без React: её проверяет tests/unit/pathRuns.test.js.
// Данные пишет сервер (api/src/utils/journal.js, правила П1–П13): у записи есть line (номер прохождения) и again (место,
// сцена или концовка уже были в другом прохождении), у разрыва — kind 'start' с how: 'new' | 'load' | 'boot'.
// lines — ответ GET /api/journal/<игра>/lines: { now, lines: [{ id, n, from, to, playtime, count }] }; n = 0 — «Раньше»

export const runName = (n, t) => (n ? t.path_run(n) : t.path_run_old);

// Кнопки переключателя. Он нужен, только если у прохождений с номером их больше одного (считая «Раньше»); /lines не ответил — null.
// Текущее прохождение — отдельной кнопкой «Это прохождение», в общем ряду его нет; остальные — от новых к старым, «Раньше» последним
export function switcherOf(lines) {
  const list = Array.isArray(lines?.lines) ? lines.lines : [];
  if (list.length < 2) return null;
  // «Раньше» (n = 0) — в конец, остальные по номеру вниз
  const others = list.filter((l) => l.id !== lines.now).sort((a, b) => (a.n === 0) - (b.n === 0) || b.n - a.n);
  return { now: lines.now || '', others };
}

// Строки ленты для выбранного: { type: 'step', e } — запись, { type: 'break', … } — разрыв. sel: 'now' | 'all' | id прохождения.
// Прохождение без номера (его нет в lines) разрыва не получает: start такого прохождения скрыт.
// Без переключателя (одно прохождение или /lines не ответил) — лента как была, только без start.
export function viewOf(items, lines, sel) {
  const table = new Map((Array.isArray(lines?.lines) ? lines.lines : []).map((l) => [l.id, l]));
  const multi = table.size > 1;
  const selId = !multi || sel === 'all' ? null : sel === 'now' ? (lines.now || '') : sel;
  const rows = [];
  let prev = null;   // прохождение последней показанной записи или разрыва — для тихого разрыва в «Все»
  for (const e of items || []) {
    const known = e.line ? table.get(e.line) : null;
    if (e.kind === 'start') {
      if (!multi || !known || (selId !== null && e.line !== selId)) continue;
      rows.push({ type: 'break', id: e.id || `b${e.at}`, at: e.at, line: e.line, n: known.n, how: e.how === 'load' ? 'load' : 'new', place: e.map || e.label || '', playtime: e.playtime || 0, quiet: false });
      prev = e.line;
      continue;
    }
    if (selId !== null && e.line !== selId) continue;
    // Смена прохождения без разрыва между записями (старые данные): тихий разрыв с именем прохождения
    if (selId === null && multi && known && prev !== null && prev !== e.line) {
      rows.push({ type: 'break', id: `q${e.id || e.at}`, at: e.at, line: e.line, n: known.n, how: 'quiet', place: '', playtime: 0, quiet: true });
    }
    if (e.line && known) prev = e.line;
    rows.push({ type: 'step', id: e.id, at: e.at, e });
  }
  return rows;
}

// Цифры наверху — разное, а не записи: карта по mapId, сцена и концовка по key (без ключа — по подписи). Иначе в «Все» после
// двух прохождений вышло бы «24 локации» при двенадцати разных. Выборы — записями: повторы подряд сервер уже слил
export function statsOf(rows) {
  const seen = { map: new Set(), scene: new Set(), ending: new Set() };
  let choices = 0;
  for (const r of rows) {
    if (r.type !== 'step') continue;
    const e = r.e;
    if (e.kind === 'choice') choices += 1;
    else if (seen[e.kind]) seen[e.kind].add(e.kind === 'map' ? (e.mapId ?? e.label ?? e.map) : (e.key || e.label || e.id));
  }
  return { places: seen.map.size, scenes: seen.scene.size, choices, endings: seen.ending.size };
}

// «За день» — сумма шагов вперёд между соседними записями одного прохождения; шаг не больше настоящего времени между записями:
// загрузили сейв на 14 ч и сыграли 40 мин новой игры — это 40 мин, а не 13 ч. Часы игры не идут быстрее часов на стене
export function dayPlayOf(rows) {
  const last = new Map();   // прохождение → последняя запись с часами
  let sum = 0;
  for (const r of rows) {
    if (r.type !== 'step' || !(r.e.playtime > 0)) continue;
    const key = r.e.line || '';
    const p = last.get(key);
    if (p) {
      const dp = r.e.playtime - p.playtime;
      if (dp > 0) sum += Math.min(dp, Math.max(0, (r.e.at - p.at) / 1000));
    }
    last.set(key, r.e);
  }
  return Math.round(sum);
}

// Номер концовки — по ключу в порядке первого появления среди всех записей: одна концовка в двух прохождениях не получает двух номеров
export function endingNumbers(items) {
  const byKey = new Map();
  const out = new Map();
  for (const e of items || []) {
    if (e.kind !== 'ending') continue;
    const key = e.key || e.label || e.id;
    if (!byKey.has(key)) byKey.set(key, byKey.size + 1);
    out.set(e.id, byKey.get(key));
  }
  return out;
}

// Последние строки: у больших игр записей до трёх тысяч, а на телефоне столько не нарисовать
export const ROWS_MAX = 600;
export const capRows = (rows, all) => (all || rows.length <= ROWS_MAX ? rows : rows.slice(rows.length - ROWS_MAX));

// Номера в списке разные? Пометку «Прохождение N» рисуем, только когда есть что различать. Нет номера (undefined) в счёт не идёт
export const runsVary = (list, pick) => new Set((list || []).map(pick).filter((n) => Number.isInteger(n))).size > 1;
