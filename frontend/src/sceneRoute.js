// Маршрут сцены с выборами: какие шаги играет плеер (SceneView), если на выборе взять другой вариант. Формат шагов —
// services/galleryScenes.js на сервере:
//   { k: 'choice', o: [подписи], i: главный, c: 'm25e4p0:168', b: [null, [шаги варианта 1], 'copy', 'big', []] }
//   … шаги главного варианта — подряд, как у старого сценария …
//   { k: 'join', c: 'm25e4p0:168' }
//   … продолжение после выбора …
// b[k]: null — главный (его шаги идут в том же списке до join с тем же c); массив — шаги варианта k (пустой — сразу
// продолжение, как «Нет» в игре), внутри бывают свои выборы; 'copy' и 'big' — вариант не играется. У старого сценария b нет,
// и маршрут — сами шаги. Здесь только чистые функции: их проверяют юнит-тесты (tests/unit/sceneRoute.test.js)

export const isStop = (s) => s?.k === 'say' || s?.k === 'choice';

// Вариант k можно сыграть: главный или своя ветка; копия сцены из списка ('copy') и слишком длинная ветка ('big') — нет
export const playable = (s, k) => Array.isArray(s?.b) && k >= 0 && k < (s.o?.length || 0) && (s.b[k] === null || Array.isArray(s.b[k]));

// Выбор, на котором плеер ждёт человека: у него хотя бы два играбельных варианта. Остальные (старый файл, «Да / Нет» с
// пустым «Нет», все другие — копии) плеер проходит, как раньше, по главному
export const isReal = (s) => s?.k === 'choice' && Array.isArray(s.b) && (s.o || []).filter((_, k) => playable(s, k)).length >= 2;

// Меню, у которого другие варианты пустые («Смотреть? Да / Нет» комнаты воспоминаний, сервер ставит e): плеер проходит его молча,
// как будто его нет. Номер остановки у него остаётся — номера реплик сервера (поиск, «К делу», место закрытия) не сдвигаются
export const isQuiet = (s) => s?.k === 'choice' && !!s.e && !isReal(s);

// Какой вариант идёт у выбора: выбранный человеком (picks: c → номер), иначе главный
export const pickOf = (s, picks) => {
  const k = picks?.get(s.c);
  return k !== undefined && playable(s, k) ? k : s.i;
};

// Линейный список шагов по выбранным вариантам. Метки join в маршрут не идут. Другой вариант — его шаги, потом сразу
// продолжение после join: шаги главного варианта пропускаются. Выбора без join (Spine-сцены режут хвост) — продолжения нет
export function routeOf(steps, picks) {
  const out = [];
  const walk = (list) => {
    for (let j = 0; j < list.length; j++) {
      const s = list[j];
      if (s.k === 'join') continue;
      out.push(s);
      if (s.k !== 'choice' || !Array.isArray(s.b)) continue;
      const k = pickOf(s, picks);
      if (k === s.i || !Array.isArray(s.b[k])) continue;
      walk(s.b[k]);
      let end = j + 1;
      while (end < list.length && !(list[end].k === 'join' && list[end].c === s.c)) end++;
      if (end >= list.length) return;
      j = end;
    }
  };
  walk(steps || []);
  return out;
}

// Шаги, подходящие под test, в порядке номеров остановок (план 1.2, то же правило, что stopOrder на сервере): сначала весь
// верхний список по порядку — это ровно прежние номера, старый индекс поиска не сбивается; потом ветки — выборы по порядку,
// у каждого варианты по порядку, вглубь. via — какие варианты ведут к шагу: [[c, k], …]
const ordered = (steps, test) => {
  const out = [];
  // mains — выборы, в главной ветке которых лежит шаг (между выбором и его join): без них находка в закрытом главном варианте
  // не отличается от шага вне выбора
  const walk = (list, via, mains) => {
    const open = [];
    const at = new Map();
    for (const s of list) {
      if (s.k === 'join') { const i = open.findLastIndex((x) => x.c === s.c); if (i >= 0) open.splice(i, 1); }
      if (test(s)) out.push({ step: s, via, mains: [...mains, ...open] });
      if (s.k === 'choice' && Array.isArray(s.b)) { at.set(s, [...mains, ...open]); open.push(s); }
    }
    for (const s of list) {
      if (s.k !== 'choice' || !Array.isArray(s.b)) continue;
      s.b.forEach((x, k) => { if (Array.isArray(x)) walk(x, [...via, [s.c, k]], at.get(s)); });
    }
  };
  walk(steps || [], [], []);
  return out;
};

// Остановки (реплики и выборы) по номерам: поиск по репликам и «Спросить игру» присылают номер в этом порядке
export const stopOrder = (steps) => ordered(steps, isStop);

// Все шаги вместе с ветками, плоским списком: кому нужно знать, что вообще бывает в сцене (наборы Spine)
export const allSteps = (steps) => ordered(steps, () => true).map((x) => x.step);

// Куда встать: at — номер остановки по stopOrder или имя файла кадра (files — data.files; тогда — первая остановка, на
// которой кадр виден, сначала в верхнем списке, потом в ветках). Ответ: picks — варианты, что ведут туда, stop — номер
// остановки на этом маршруте. Кадра в сцене нет — с начала
const find = (steps, at, files) => {
  const byFile = typeof at === 'string';
  const all = ordered(steps, byFile ? (s) => s.k === 'pic' && s.i >= 0 && files?.[s.i] === at : isStop);
  return byFile ? all[0] : all[Math.max(0, Math.min(Number(at) || 0, all.length - 1))];
};

export function picksTo(steps, at, files) {
  const hit = find(steps, at, files);
  if (!hit) return { picks: new Map(), stop: 0 };
  const picks = new Map(hit.via);
  const route = routeOf(steps, picks);
  const j = route.indexOf(hit.step);
  let n = 0;
  for (let x = 0; x < route.length; x++) {
    if (!isStop(route[x])) continue;
    if (x >= j) return { picks, stop: n };
    n++;
  }
  return { picks, stop: Math.max(0, n - 1) };
}

// Скелет шагов: виды шагов и устройство веток, без текста. Тот же скелет у сцены на другом языке — значит, это те же шаги,
// и плеер меняет только текст, а место и выбранные варианты остаются
export const shapeOf = (steps) => {
  const shape = (s) => (s.k === 'choice' && Array.isArray(s.b) ? [s.k, s.c, s.b.map((x) => (Array.isArray(x) ? x.map(shape) : x))]
    : s.k === 'join' ? [s.k, s.c] : s.k);
  return JSON.stringify((steps || []).map(shape));
};

// Маршрут, если у выбора s взять вариант k (остальные — как выбраны); at — где на нём сам выбор
export const routeWith = (steps, picks, s, k) => {
  const route = routeOf(steps, new Map(picks).set(s.c, k));
  return { route, at: route.indexOf(s) };
};

// После варианта k сцена кончается: дальше ни реплик, ни картинок (пустая ветка в конце события)
export const endsAfter = (steps, picks, s, k) => {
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
// по закрытой ветке. Выбранные уже (picks) не трогаем; открытых нет — остаётся главный, выбор ждёт человека
export function seedPicks(steps, picks) {
  const out = new Map(picks);
  for (const s of allSteps(steps)) {
    if (s.k !== 'choice' || !s.c || !Array.isArray(s.lk) || out.has(s.c) || !s.lk.includes(s.i)) continue;
    const k = (s.o || []).findIndex((_, j) => playable(s, j) && !s.lk.includes(j));
    if (k >= 0) out.set(s.c, k);
  }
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
// Ответ — как у picksTo: { picks, stop }; null — открывать с начала
export function openAtLock(steps, at, files) {
  if (at === undefined || at === null) return null;
  const to = picksTo(steps, at, files);
  const hit = find(steps, at, files);
  if (!hit) return to;
  const all = allSteps(steps);
  const shut = [];
  for (const [c, k] of hit.via) { const s = all.find((x) => x.k === 'choice' && x.c === c); if (s && isLocked(s, k)) shut.push(s); }
  for (const s of hit.mains) if (isLocked(s, s.i)) shut.push(s);
  if (!shut.length) return to;
  const route = routeOf(steps, to.picks);
  const at0 = (s) => (route.indexOf(s) < 0 ? Infinity : route.indexOf(s));
  const first = shut.reduce((a, b) => (at0(b) < at0(a) ? b : a));
  const cut = at0(first);
  // Что лежит до закрытого выбора — как было: выбранные варианты внешних выборов остаются
  const kept = new Map();
  for (const [c, k] of to.picks) { const s = all.find((x) => x.k === 'choice' && x.c === c); if (s && s !== first && at0(s) < cut) kept.set(c, k); }
  const before = routeOf(steps, seedPicks(steps, kept));
  const i = before.indexOf(first);
  return { picks: kept, stop: i < 0 ? 0 : before.slice(0, i).filter(isStop).length };
}
