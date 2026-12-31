// Маршрут сцены с выборами: какие шаги играет плеер (SceneView), если на выборе взять другой вариант. Формат шагов —
// services/galleryScenes.js на сервере:
//   { k: 'choice', o: [подписи], i: главный, c: 'm25e4p0:168', b: [null, [шаги варианта 1], 'copy', 'big', []] }
//   … шаги главного варианта — подряд, как у старого сценария …
//   { k: 'join', c: 'm25e4p0:168' }
//   … продолжение после выбора …
// b[k]: null — главный (его шаги идут в том же списке до join с тем же c); массив — шаги варианта k (пустой — сразу
// продолжение, как «Нет» в игре), внутри бывают свои выборы; 'copy' и 'big' — вариант не играется. У старого сценария b нет,
// и маршрут — сами шаги. Длинная ветка в ответ сцены не входит: b[k] — 'big', а far[k] — номер её файла (сервер: gallery.writeScripts).
// Плеер загружает её, когда до неё дошли, и ставит на место (putPart); 0 — она пустая, загружать нечего. Здесь только чистые функции: их проверяют юнит-тесты (tests/unit/sceneRoute.test.js)

export const isStop = (s) => s?.k === 'say' || s?.k === 'choice';

// Длинная ветка варианта k, которую ещё не загрузили: номер её файла; 0 — ветка на месте или загружать нечего
export const partAt = (s, k) => (s?.far?.[k] && !Array.isArray(s.b[k]) ? s.far[k] : 0);

// Вариант k можно сыграть: главный или своя ветка (длинная — тоже, даже если её ещё не загрузили); копия сцены из списка ('copy') и
// ветка, которой у сборки нет ('big' без far), — нет
export const playable = (s, k) => Array.isArray(s?.b) && k >= 0 && k < (s.o?.length || 0) && (s.b[k] === null || Array.isArray(s.b[k]) || partAt(s, k) > 0);

// Выбор, на котором плеер ждёт человека: у него хотя бы два играбельных варианта. Остальные (старый файл, «Да / Нет» с
// пустым «Нет», все другие — копии) плеер проходит, как раньше, по главному
export const isReal = (s) => s?.k === 'choice' && Array.isArray(s.b) && (s.o || []).filter((_, k) => playable(s, k)).length >= 2;

// Меню, у которого другие варианты пустые («Смотреть? Да / Нет» комнаты воспоминаний, сервер ставит e): плеер проходит его молча,
// как будто его нет. Номер остановки у него остаётся — номера реплик сервера (поиск, место закрытия) не сдвигаются
export const isQuiet = (s) => s?.k === 'choice' && !!s.e && !isReal(s);

// Одно и то же меню бывает по дороге не раз: в ветке и снова после неё, меню по кругу — c у них один. Поэтому вариант помнится по c и по
// тому, который это раз на маршруте, и второй ответ не меняет первый. Первый раз — просто c: места, где сцену закрыли раньше, остаются
const nth = (c, n) => (n > 1 ? `${c}@${n}` : c);
// Само меню (c) по имени, под которым лежит вариант: что уже открывали и какие ветки загрузить, считаем на меню, а не на раз
export const menuOf = (key) => String(key).replace(/@\d+$/, '');
const forks = (s) => s.k === 'choice' && Array.isArray(s.b);
// Под каким именем лежит вариант выбора s, что стоит на маршруте route
export const keyOf = (route, s) => nth(s.c, route.slice(0, route.indexOf(s) + 1).filter((x) => forks(x) && x.c === s.c).length);
// Меню, чья ветка ведёт в него же без конца: после стольких раз идём по главному варианту, иначе маршрут не кончился бы
const REPEATS = 500;

// Какой вариант идёт у выбора: выбранный человеком (picks: имя выбора → номер, имя — keyOf), иначе главный
export const pickOf = (s, picks, key = s.c) => {
  const k = picks?.get(key);
  return k !== undefined && playable(s, k) ? k : s.i;
};

// Линейный список шагов по выбранным вариантам. Метки join в маршрут не идут. Другой вариант — его шаги, потом сразу
// продолжение после join: шаги главного варианта пропускаются. Выбора без join (Spine-сцены режут хвост) — продолжения нет.
// Взятую длинную ветку ещё не загрузили — маршрут кончается на её выборе: что дальше, плеер не знает.
// pick(выбор, имя) — какой вариант идёт
function trace(steps, pick) {
  const out = [];
  const met = new Map();
  const walk = (list) => {
    for (let j = 0; j < list.length; j++) {
      const s = list[j];
      if (s.k === 'join') continue;
      out.push(s);
      if (!forks(s)) continue;
      const n = (met.get(s.c) || 0) + 1;
      met.set(s.c, n);
      const k = n > REPEATS ? s.i : pick(s, nth(s.c, n));
      if (partAt(s, k)) return false;
      if (k === s.i || !Array.isArray(s.b[k])) continue;
      if (!walk(s.b[k])) return false;
      let end = j + 1;
      while (end < list.length && !(list[end].k === 'join' && list[end].c === s.c)) end++;
      if (end >= list.length) return true;
      j = end;
    }
    return true;
  };
  walk(steps || []);
  return out;
}
export const routeOf = (steps, picks) => trace(steps, (s, key) => pickOf(s, picks, key));

// Место, что запомнили, пока вариант помнился просто по c (viewResume, once): он шёл на все разы этого меню — тот же ответ каждому из них
export const everyTime = (steps, picks) => {
  const out = new Map(picks);
  trace(steps, (s, key) => { if (picks.has(s.c)) out.set(key, picks.get(s.c)); return pickOf(s, picks); });
  return out;
};

// Номера остановок у каждого файла свои: j-я остановка длинной ветки p — p × PART_STOP + j, у самой сцены (p = 0) — просто j. Правило —
// одно с сервером (galleryScenes.stopNumbers): загружена ветка или нет, номера не сдвигаются, а по номеру видно, что загрузить
export const PART_STOP = 100000;

// Шаги, подходящие под test, в порядке номеров остановок (план 1.2, то же правило, что stopOrder на сервере): сначала весь
// верхний список по порядку — это ровно прежние номера, старый индекс поиска не сбивается; потом ветки — выборы по порядку,
// у каждого варианты по порядку, вглубь. via — какие варианты ведут к шагу: [[выбор, k], …]; no — номер остановки (не остановка — −1), p — её файл
const ordered = (steps, test) => {
  const out = [];
  // mains — выборы, в главной ветке которых лежит шаг (между выбором и его join): без них находка в закрытом главном варианте
  // не отличается от шага вне выбора
  const counts = new Map();
  const number = (p) => { const j = counts.get(p) || 0; counts.set(p, j + 1); return p * PART_STOP + j; };
  const walk = (list, via, mains, p) => {
    const open = [];
    const at = new Map();
    for (const s of list) {
      if (s.k === 'join') { const i = open.findLastIndex((x) => x.c === s.c); if (i >= 0) open.splice(i, 1); }
      const no = isStop(s) ? number(p) : -1;
      if (test(s)) out.push({ step: s, via, mains: [...mains, ...open], no, p });
      if (s.k === 'choice' && Array.isArray(s.b)) { at.set(s, [...mains, ...open]); open.push(s); }
    }
    for (const s of list) {
      if (s.k !== 'choice' || !Array.isArray(s.b)) continue;
      s.b.forEach((x, k) => { if (Array.isArray(x)) walk(x, [...via, [s, k]], at.get(s), s.far?.[k] || p); });
    }
  };
  walk(steps || [], [], [], 0);
  return out;
};

// Остановки (реплики и выборы) по номерам: поиск по репликам и «Спросить игру» присылают номер в этом порядке
export const stopOrder = (steps) => ordered(steps, isStop);

// Все шаги вместе с ветками, плоским списком: кому нужно знать, что вообще бывает в сцене (наборы Spine)
export const allSteps = (steps) => ordered(steps, () => true).map((x) => x.step);

// Какие длинные ветки загрузить, чтобы открыть сцену на месте at (номер остановки или имя файла кадра) или с выбранными вариантами picks
// (имя выбора → номер). data — ответ сцены; чего нет в сборке или уже на месте, не называем
export function partsFor(data, { at, picks } = {}) {
  const out = new Set();
  if (typeof at === 'string') {
    const i = (data.files || []).indexOf(at);
    if (i >= 0) out.add((data.parts || []).findIndex((x) => x.includes(i)) + 1);
  } else if (at >= PART_STOP) out.add(Math.floor(at / PART_STOP));
  const need = new Set();
  const taken = new Set([...(picks || [])].map(([key, k]) => `${menuOf(key)} ${k}`));
  for (const s of allSteps(data.steps)) {
    if (s.k !== 'choice' || !s.far) continue;
    for (const k of Object.keys(s.far)) if (partAt(s, k) && (out.has(s.far[k]) || taken.has(`${s.c} ${k}`))) need.add(s.far[k]);
  }
  return [...need];
}
// Длинные ветки, что уже на месте: сцену на другом языке плеер берёт вместе с ними
export const partsIn = (steps) => allSteps(steps).flatMap((s) => (s.k === 'choice' && s.far ? Object.entries(s.far).filter(([k, p]) => p && Array.isArray(s.b[k])).map(([, p]) => p) : []));
// Шаги длинной ветки p — на её место. Меняем сам выбор, а не копию: маршрут и плеер держат эти же шаги
export const putPart = (steps, p, list) => { for (const s of allSteps(steps)) if (s.k === 'choice' && s.far) for (const [k, x] of Object.entries(s.far)) if (x === p) s.b[k] = list; };

// Куда встать: at — номер остановки по stopOrder или имя файла кадра (files — data.files; тогда — первая остановка, на
// которой кадр виден, сначала в верхнем списке, потом в ветках). Ответ: picks — варианты, что ведут туда, stop — номер
// остановки на этом маршруте. Кадра в сцене нет — с начала; номер — из длинной ветки, которой нет (не загрузилась), — на её выбор
const find = (steps, at, files) => {
  const byFile = typeof at === 'string';
  const all = ordered(steps, byFile ? (s) => s.k === 'pic' && s.i >= 0 && files?.[s.i] === at : isStop);
  if (byFile) return all[0];
  const no = Number(at) || 0;
  if (no >= PART_STOP) return all.find((x) => x.no === no) || ordered(steps, (s) => s.k === 'choice' && !!s.far && Object.values(s.far).includes(Math.floor(no / PART_STOP)))[0];
  const own = all.filter((x) => !x.p);
  return own[Math.max(0, Math.min(no, own.length - 1))];
};

// Маршрут к шагу goal: via — варианты, что к нему ведут (как у ordered). picks — они же по именам: который это раз на маршруте, видно, когда
// внешние выборы уже взяты. stop — номер остановки: сам шаг, а у картинки — первая после неё. Шага на маршруте нет: стоим на выборе, где маршрут
// пока кончается (длинная ветка не загружена), иначе — с начала. seed — варианты по умолчанию, с которыми сцену сыграет плеер (seedPicks)
const placeOf = (steps, via, goal, seed = (x) => x) => {
  const picks = new Map();
  const route = () => routeOf(steps, seed(picks));
  for (const [s, k] of via) picks.set(keyOf(route(), s), k);
  const path = route();
  const at = path.indexOf(goal);
  const before = path.slice(0, at < 0 && isReal(path.at(-1)) ? path.length : Math.max(0, at)).filter(isStop).length;
  return { picks, stop: Math.max(0, Math.min(before, path.filter(isStop).length - 1)) };
};

export function picksTo(steps, at, files) {
  const hit = find(steps, at, files);
  return hit ? placeOf(steps, hit.via, hit.step) : { picks: new Map(), stop: 0 };
}

// Скелет шагов: виды шагов и устройство веток, без текста. Тот же скелет у сцены на другом языке — значит, это те же шаги,
// и плеер меняет только текст, а место и выбранные варианты остаются (deep — вместе с загруженными длинными ветками).
// По нему же помнится место, где сцену закрыли (viewResume.js), и оно не должно пропасть от того, что сборка стала писать шаги иначе:
// — gone считаем так, как эти шаги писались до него: после анимации — «картинки нет» (pic), после картинки — ничего, и возврат той же
//   картинки (again) — ничего;
// — без deep длинных веток в скелете нет — будто сборка их выбросила, как прежде, загружены они или нет. Выбор, у которого, кроме них,
//   играть нечего, — простой, без join.
// То же правило на сервере — sceneLooks.sigOf, правится вместе
const SHOWS = new Set(['say', 'choice', 'pic', 'anim', 'vid', 'spine', 'l2d']);
export const shapeOf = (steps, deep = false) => {
  let moving = false;   // последний шаг экрана — анимация
  const shape = (list) => {
    const plain = new Set();
    const out = [];
    for (const s of list) {
      if (s.k === 'gone') { if (moving) out.push('pic'); continue; }
      if (s.k === 'pic' || s.k === 'anim') { moving = s.k === 'anim'; if (!s.again) out.push(s.k); continue; }
      if (s.k === 'join') { if (!plain.has(s.c)) out.push([s.k, s.c]); continue; }
      if (s.k !== 'choice' || !Array.isArray(s.b)) { out.push(s.k); continue; }
      const far = (k) => !deep && s.far?.[k] !== undefined;
      if (!deep && s.far && !s.b.some((x, k) => k !== s.i && !far(k) && Array.isArray(x) && x.some((y) => SHOWS.has(y.k)))) { plain.add(s.c); out.push(s.k); continue; }
      // Каждая ветка начинается с экрана до выбора; главная идёт дальше в этом же списке
      const at = moving;
      out.push([s.k, s.c, s.b.map((x, k) => { moving = at; return far(k) ? 'big' : Array.isArray(x) ? shape(x) : x; })]);
      moving = at;
    }
    return out;
  };
  return JSON.stringify(shape(steps || []));
};

// Маршрут, если у выбора s взять вариант k (остальные — как выбраны); at — где на нём сам выбор
export const routeWith = (steps, picks, s, k) => {
  const route = routeOf(steps, seedPicks(steps, new Map(picks).set(keyOf(routeOf(steps, picks), s), k)));
  return { route, at: route.indexOf(s) };
};

// После варианта k сцена кончается: дальше ни реплик, ни картинок (пустая ветка в конце события). Длинную ветку не загрузили — нет
export const endsAfter = (steps, picks, s, k) => {
  if (partAt(s, k)) return false;
  const { route, at } = routeWith(steps, picks, s, k);
  return at >= 0 && !route.slice(at + 1).some((x) => isStop(x) || (x.k === 'pic' && x.i >= 0) || x.k === 'anim' || x.k === 'vid' || x.k === 'spine' || x.k === 'l2d');
};

// Первая картинка варианта k (номер файла) — плеер грузит её заранее, пока выбор на экране; дальше второй реплики не ищем
export const firstPicOf = (steps, picks, s, k) => {
  const { route, at } = routeWith(steps, picks, s, k);
  let lines = 0;
  for (let x = at + 1; at >= 0 && x < route.length; x++) {
    const step = route[x];
    if (step.k === 'pic' && step.i >= 0) return step.i;
    if (step.k === 'anim' && step.f?.length) return step.f[0];
    if (isStop(step) && ++lines >= 2) break;
  }
  return -1;
};

// «Без спойлеров»: сервер ставит у выбора lk — номера вариантов, которые человек в игре не выбирал (api sceneLangs.lockChoices).
// Вариант закрыт, пока его не открыли в этом показе (taken — открытые, как у e.taken): два нажатия, как у плиток сцен
export const isLocked = (s, k, taken) => Array.isArray(s?.lk) && s.lk.includes(k) && !taken?.has(k);

// Вариант по умолчанию там, где главный закрыт, — первый открытый: подсветка и перемотка вперёд через выбор идут по нему, а не
// по закрытой ветке. Выбранные уже (picks) не трогаем; открытых нет — остаётся главный, выбор ждёт человека. taken — что открыли в этом
// показе: то же меню дальше по дороге. Только выборы на маршруте: взяли другой вариант — звать снова
export function seedPicks(steps, picks, taken) {
  const out = new Map(picks);
  trace(steps, (s, key) => {
    const shut = (k) => isLocked(s, k, taken?.get(s.c));
    if (!out.has(key) && shut(s.i)) {
      const k = (s.o || []).findIndex((_, j) => playable(s, j) && !shut(j));
      if (k >= 0) out.set(key, k);
    }
    return pickOf(s, out, key);
  });
  return out;
}

// Закрыты все варианты (человек видел вопрос, но не ответил): дальше этого выбора маршрут не идёт — ни перемотка, ни полоса, ни
// счётчик строк не заглядывают в ветки. Откроют вариант (taken) — выбор перестаёт быть закрытым, и маршрут идёт дальше
export function cutAtShut(route, taken) {
  const i = route.findIndex((s) => isReal(s) && Array.isArray(s.lk) && s.o.every((_, k) => !playable(s, k) || isLocked(s, k, taken?.get(s.c))));
  return i < 0 ? route : route.slice(0, i + 1);
}

// Поиск по репликам и по картинке открывают плеер внутри ветки (at и files — как у picksTo). Если на пути к находке закрытый вариант,
// главный тоже (находка между выбором и его join), встаём на самом выборе, а не за ним: ветку без двух нажатий не показываем.
// Ответ — как у picksTo: { picks, stop }, но на маршруте, что сыграет плеер: у выборов раньше по дороге, где главный закрыт, идёт первый
// открытый (seedPicks), и ветка его бывает другой длины и с тем же меню внутри; null — открывать с начала
export function openAtLock(steps, at, files) {
  if (at === undefined || at === null) return null;
  const hit = find(steps, at, files);
  if (!hit) return { picks: new Map(), stop: 0 };
  // Выборы вокруг находки по порядку: внешний список (ordered) обходится раньше веток. Встаём на первом закрытом, а варианты до него остаются
  const all = allSteps(steps);
  const via = new Map(hit.via);
  const first = all.find((s) => (via.has(s) && isLocked(s, via.get(s))) || (hit.mains.includes(s) && isLocked(s, s.i)));
  const outer = first ? hit.via.filter(([s]) => all.indexOf(s) < all.indexOf(first)) : hit.via;
  return placeOf(steps, outer, first || hit.step, (picks) => seedPicks(steps, picks));
}
