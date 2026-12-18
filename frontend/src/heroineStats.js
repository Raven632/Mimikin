// Состояние героини (api/src/utils/heroineStats.js): числа из сейва с названиями из самой игры — на языке интерфейса, если их перевод известен. Сервер хранит переменные,
// похожие на состояние, вместе с первым увиденным значением (first); окно показывает только те, что с тех пор менялись, —
// до четырёх, самые заметные первыми. Служебные счётчики с похожими именами в основном стоят на месте и сюда не попадают
const SHOWN = 4;

// Название на языке интерфейса: сервер кладёт перевод (tr) из перевода игр, наборов слов и своего словаря; нет — как в игре.
// orig — название из игры: подсказкой и ключом (моменты сравниваются по нему)
const shownName = (name, tr, lang) => (lang && typeof tr?.[lang] === 'string' && tr[lang]) || name;

// love — симпатия и дружба (сервер): только на странице человека, в «Моей игре» их нет. skip — названия, привязанные к людям (people.view → p.stats): они стоят в «Её числах» на её странице, а в «Моей игре» — только общие
export const savedStats = (game, lang, { skip = null } = {}) => (Array.isArray(game.progress?.stats) ? game.progress.stats : [])
  .filter((x) => Number.isFinite(x.value) && Number.isFinite(x.first) && x.value !== x.first && !x.love && !skip?.has(x.name))
  .sort((a, b) => Math.abs(b.value - b.first) - Math.abs(a.value - a.first))
  .slice(0, SHOWN)
  .map((x) => ({ name: shownName(x.name, x.tr, lang), orig: x.name, value: x.value, delta: x.value - x.first }));

// Какие названия показывать у моментов: те же, что в окне, а если сейвов нет (играют на P и перемотке) — те, чьё число
// отличается между моментами этой игры
export function momentStatNames(game, moments) {
  const range = new Map();
  for (const m of moments) {
    for (const [name, v] of m.stats || []) {
      const r = range.get(name);
      range.set(name, r ? [Math.min(r[0], v), Math.max(r[1], v)] : [v, v]);
    }
  }
  const moved = [...range].filter(([, [a, b]]) => a !== b).sort((x, y) => (y[1][1] - y[1][0]) - (x[1][1] - x[1][0])).map(([name]) => name);
  return [...new Set([...savedStats(game).map((x) => x.orig), ...moved])].slice(0, SHOWN);
}

// Перевод названия — из самого момента (третье значение), у старых моментов — из сейва игры с тем же названием
export function statsOfMoment(moment, names, game, lang) {
  const known = new Map((Array.isArray(game?.progress?.stats) ? game.progress.stats : []).map((x) => [x.name, x.tr]));
  return (moment.stats || []).filter(([name]) => names.includes(name))
    .map(([name, value, tr]) => ({ name: shownName(name, tr || known.get(name), lang), orig: name, value }));
}

// «Её числа» на её странице: переменные с её именем (сервер привязывает их к человеку — p.stats: [{ v, name, tr?, label? }]) со значением
// из того же сейва, что и «Моя игра». Подпись — из подписей чит-меню (label), иначе перевод названия, иначе как в игре. Числа нет в
// сейве (сервер помнит не все переменные) — строки нет. Изменение — от первого увиденного значения, как в «Моей игре»
export function personStats(game, p, lang) {
  const saved = Array.isArray(game.progress?.stats) ? game.progress.stats : [];
  return (Array.isArray(p.stats) ? p.stats : []).map((s) => {
    const x = saved.find((y) => s.v !== undefined && y.id === s.v) || saved.find((y) => y.name === s.name);
    if (!x || !Number.isFinite(x.value)) return null;
    return { name: s.label || shownName(s.name, s.tr || x.tr, lang), orig: s.name, value: x.value, delta: Number.isFinite(x.first) ? x.value - x.first : 0 };
  }).filter(Boolean);
}

// Какие названия ушли к людям — их «Моя игра» не показывает (savedStats, skip)
export const statsOfPeople = (people) => new Set((Array.isArray(people) ? people : []).flatMap((p) => (Array.isArray(p.stats) ? p.stats : []).map((s) => s.name)));
