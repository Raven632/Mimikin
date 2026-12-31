// Правила вкладки «Кто есть кто» без React (PeoplePanel.jsx): замок «Без спойлеров», что показать из «Дальше по сюжету» и «она же», как
// разложить людей по полосе лиц и плитки сцен, что показать на «Её странице». Отдельно — чтобы проверить юнит-тестом (tests/unit/peopleView.test.js)
import { isOwn } from './momentShelves.js';

// Замок — одно правило для вкладки и галереи (GameGallery): общий выбор закрывает игру, которую человек начал в Mimikin; замок этой
// игры, включённый руками, закрывает её всегда — и при выключенном общем выборе: переключатель стоит «вкл», значит, спрятано. started
// нет в ответе (старый сервер) — игра считается начатой: «Без спойлеров» закрывает, как закрывал всегда
export const lockOf = ({ noSpoil, started, byHand, open }) => (!!noSpoil && started !== false && !open) || !!byHand;
// open — защита снята только с этой игры (выбор по игре, foundScenes.setGameSpoil): общий выбор для неё не действует.
// Переключатель показывает замок. Он всегда про эту игру: выключили в начатой — защита снимается только с неё, остальные закрыты как были
export const switchOf = ({ noSpoil, started, byHand, open }) => ({ checked: lockOf({ noSpoil, started, byHand, open }), game: true });

// «Дальше по сюжету»: под замком — предложения, чьи реплики человек видел (s: 1); остальные не показываем, а считаем.
// Правка владельца приходит без s — под замком скрыта вместе с остальными
export function factsShown(list, lock) {
  const all = Array.isArray(list) ? list : [];
  if (!lock) return { shown: all, hidden: 0 };
  const shown = all.filter((x) => x.s);
  return { shown, hidden: all.length - shown.length };
}

// «Она же»: мысли и голос — не секрет; форму и соединённого человека (поворот сюжета) под замком — только когда видел её место
export function akaShown(aka, lock) {
  const all = Array.isArray(aka) ? aka : [];
  return lock ? all.filter((a) => a.how === 'thought' || a.how === 'voice' || a.s) : all;
}

// Поиск без регистра, знаков и пробелов: «Kanon Mizuhara», «kanon-mizuhara» и «kanonmizuhara» — одно
export const fold = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
// Имя, оригинал, роль и «она же»
export const matches = (p, query) => {
  const q = fold(query);
  return !q || [p.name, p.src, p.role, ...(p.aka || []).map((a) => a.name)].some((s) => fold(s).includes(q));
};
// Пол для слов «её/его»: не известен — нейтрально
export const genderKey = (p) => (p?.gender === 'f' || p?.gender === 'm' ? p.gender : 'x');
// Группа: сервер называет её сам (main, scenes, minor); старому серверу — по сценам
export const groupOf = (p) => p.group || (p.scenes > 0 ? 'scenes' : 'minor');

// Полоса лиц. Порядок людей — как отдал сервер (героини первыми, главный герой после них). Не встретили (под замком) — только число.
// Поиск — один плоский список по всем, включая безымянных; без поиска безымянные — одной свёрнутой записью (roles). shown — кого человек
// под замком раскрыл сам («Ещё не встретили» → «Показать», foundScenes.readShown): он в полосе как встреченный. Невстреченные — в
// нейтральном порядке, по ключу: порядок полосы («главные первыми») выдал бы, кто в игре важен
export function railOf(people, { lock, query = '', shown = null }) {
  const list = Array.isArray(people) ? people : [];
  const met = (p) => !lock || !!p.met || !!shown?.has(p.id);
  const seen = list.filter(met);
  const unmet = lock ? list.filter((p) => !met(p)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) : [];
  if (fold(query)) return { groups: [], roles: [], unmet, found: seen.filter((p) => matches(p, query)), query: true };
  const named = seen.filter((p) => !p.nameless);
  const groups = ['main', 'scenes', 'minor'].map((key) => ({ key, list: named.filter((p) => groupOf(p) === key) })).filter((g) => g.list.length);
  return { groups, roles: seen.filter((p) => p.nameless), unmet, found: [], query: false };
}
// Кто выбран: нажатый, если он на виду. Иначе — первая героиня со сценами, а не главный герой: сервер ставит главного первым в группе
// (вес), и выбранным был он (Shuun, Синноске). Героиня — первый со сценами не главный и не мужчина. Главный остаётся выбранным, если он
// сам героиня: так сказано полом, а пол не известен — остальные в его сценах гости, у первой из них меньше половины его сцен (Ивена:
// 139 и у Морвен 38; у Shuun 54 и у Mila 35 — он главный герой). Сцен нет ни у кого — первый по порядку. При поиске — первый найденный
export function pickedOf(rail, id) {
  const all = rail.query ? rail.found : [...rail.groups.flatMap((g) => g.list), ...rail.roles];
  const hit = all.find((p) => p.id === id);
  if (hit || rail.query) return hit || all[0] || null;
  const scened = all.filter((p) => p.scenes > 0);
  const lead = scened.find((p) => p.lead);
  const her = scened.find((p) => !p.lead && p.gender !== 'm');
  if (lead && (lead.gender === 'f' || (lead.gender !== 'm' && (!her || her.scenes * 2 < lead.scenes)))) return lead;
  return her || all[0] || null;
}

// Сцена: у строки «ключ альбома\nномер» альбом — всё до последнего перевода строки; части одного события — один альбом
export const albumOf = (s) => s.k.slice(0, s.k.lastIndexOf('\n'));
// Закрыта ли плитка: найденность известна только у игры с событиями (f: null — не знаем, не закрываем)
export const shut = (s, lock) => !!lock && s.f === false;
// По одной плитке с альбома — части одного события (карта, и та же сцена по главам) почти одинаковые кадры. n — сколько частей
export function byAlbum(list) {
  const out = [];
  const at = new Map();
  for (const s of list) {
    const a = albumOf(s);
    const had = at.get(a);
    if (had) {
      had.parts += 1;
      // Одна часть найдена, а первая нет — плитка открыта: её кадр и ведёт в сцену (иначе найденное осталось бы за замком)
      if (had.f === false && s.f !== false) Object.assign(had, s);
      continue;
    }
    const x = { ...s, parts: 1 };
    at.set(a, x);
    out.push(x);
  }
  return out;
}

// Ряд сцен выбранного во вкладке — одна строка: cols кадров и плитка «ещё N — её страница», единственный вход на её страницу (все сцены
// влезли — та же плитка без числа). Под замком в ряду только найденные, остальное — в числе. total — сколько у человека сцен (как в
// числах карточки), и «ещё N» считает сцены, а не плитки: плитка события с частями (byAlbum, parts) — это несколько сцен. Иначе рядом
// стояли бы «35 сцен» и 4 + «ещё 25»
export function rowOf(list, { total, lock, cols }) {
  const shots = (Array.isArray(list) ? list : []).filter((s) => !shut(s, lock)).slice(0, cols);
  return { shots, rest: Math.max(0, total - shots.reduce((n, s) => n + (s.parts || 1), 0)) };
}

// Числа шапки «Её страницы». Без фильтра — ответ сервера (scenes) или счёт из списка людей; CG под замком — кадры найденных сцен
// (cgFound), а не всех: число всех кадров подсказало бы, сколько впереди. С чипом «с кем» (filtered) — по выбранным строкам: части
// события — отдельные сцены, как считает сервер; CG — кадры этих строк (scenes.cg по k), под замком — только найденных
export function numsOf(p, scenes, wanted, { lock, filtered }) {
  if (filtered) {
    const open = new Set(wanted.filter((s) => !shut(s, lock)).map((s) => s.k));
    return { scenes: wanted.length, found: wanted.filter((s) => s.f !== false).length, cg: scenes?.cg ? scenes.cg.filter((x) => open.has(x.k)).length : null };
  }
  const all = p.cg ?? (scenes?.cg ? scenes.cg.length + (scenes.cgMore || 0) : null);
  return { scenes: scenes?.total ?? p.scenes, found: scenes?.found ?? p.found, cg: lock ? p.cgFound ?? null : all };
}

// «Дальше с ней»: ближайшая ненайденная сцена в порядке галереи, у которой есть своё событие (у гостя альбома его нет)
export const nextOf = (rows) => (Array.isArray(rows) ? rows : []).find((s) => s.f === false && s.ev) || null;
// Первые n таких сцен по порядку: если у первой разбор не уверен («сцена-догадка»), строка берёт следующую, как сервер (people.nextSure)
export const NEXT_TRY = 6;
// Повторы события не считаем: сервер (nextRows) их тоже убирает, иначе они занимают лимит и дают лишние запросы
export const nextList = (rows, n = NEXT_TRY) => (Array.isArray(rows) ? rows : []).filter((s, i, all) => s.f === false && s.ev && all.findIndex((x) => x.f === false && x.ev === s.ev) === i).slice(0, n);
// Место при «не уверен» (sceneUnlock, at): null — писать нечего (карта без имени), { unseen } — под замком человек там не был, иначе { map, many }
export const guessAt = (at, veil) => (!at?.map ? null : veil && at.seen === false ? { unseen: true } : { map: at.map, many: !!at.many });

// Условие «Как открыть» уже выполнено по сейву (ответ /api/gallery/:id/unlock, need[]). Сейва нет (now null) — не знаем, значит, нет
export const needMet = (n) => (n.now === null || n.now === undefined ? false
  : n.kind === 'var' ? (n.eq ? n.now === n.want : n.now >= n.want) : n.kind === 'item' ? n.now >= 1 : n.now === n.want);

// Имя условия, числа или предмета, которое «Кто есть кто» перевёл само (сервер отдаёт orig — имя как в игре — и spoil: { who: [ключи
// людей, названных в имени], scene: похоже на название сцены }). Под замком перевод не открывает нового: имя сцены или имя того, кого
// человек ещё не встретил, остаётся как в игре, как было до перевода. met(ключ) — встречен ли; не знаем, кто встречен (met нет), —
// не встречен никто. Без orig имя не из перевода — оно и так было на экране
export const spoiled = (spoil, lock, met) => !!lock && !!spoil && (!!spoil.scene || (Array.isArray(spoil.who) && spoil.who.some((id) => !met?.(id))));
export const tlName = (x, lock, met) => (x?.orig && spoiled(x.spoil, lock, met) ? x.orig : x?.name);

// «Где встретить»: её места по порядку сюжета (/:pid/scenes, where). Под замком — только те, где человек был; остальные — одной тёмной
// полосой без числа (rest), их названий окно не показывает
export function whereOf(where, lock) {
  const all = Array.isArray(where) ? where : [];
  if (!lock) return { list: all, rest: false };
  const list = all.filter((x) => x.seen);
  return { list, rest: list.length < all.length };
}

// «Впервые» и первая реплика — под замком только у того, чьё первое место человек видел
export const firstShown = (first, lock) => (first && (!lock || first.seen) ? first : null);

// «Как говорит» нейросеть пишет по всем репликам, и по поздним тоже: под замком — только когда видна хоть одна строка «Дальше»
export const mannerShown = (p, lock) => (p.manner && (!lock || factsShown(p.full, lock).shown.length > 0) ? p.manner : '');

// «Ваши моменты с ней»: свои моменты (не перемотка и не кадры без сейва), где говорила она — по ключу человека (ids — и прежние ключи
// склеенных) или по написанию имени, если ключ с тех пор сменился. Старые моменты без говорящего не связываем
export function momentsWith(moments, p) {
  const ids = new Set(Array.isArray(p.ids) && p.ids.length ? p.ids : [p.id]);
  return (Array.isArray(moments) ? moments : []).filter((m) => isOwn(m) && ((m.who && ids.has(m.who)) || (m.whoSrc && m.whoSrc === p.src)));
}

// Главный кадр «Её страницы»: выбор владельца (main — { f, k }: кадр и строка её сцены), пока та сцена открыта; иначе обложка самой длинной
// открытой сцены — у неё больше всего кадров, это почти всегда сама сцена, а не карта; при равенстве — раньше. cg — [{ f, k }]: кадры её сцен.
// Сцена с тегом из «Не показывать → Размывать» (v — сервер ставит его строке и main) наверх не идёт, и выбор владельца тоже: самый крупный
// кадр на экране был бы как раз тем, что человек просил закрыть. Других открытых нет — её кадр с v: окно закроет его «Показать».
// → { f, k, v? } или null
export function keyFrameOf(rows, cg, { lock, main }) {
  const all = rows || [];
  const open = all.filter((s) => !shut(s, lock) && s.c);
  if (main?.f && !main.v && all.some((s) => s.k === main.k && !shut(s, lock) && !s.v)) return { f: main.f, k: main.k };
  const clear = open.filter((s) => !s.v);
  const pool = clear.length ? clear : open;
  if (!pool.length) return null;
  const count = new Map();
  for (const x of cg || []) count.set(x.k, (count.get(x.k) || 0) + 1);
  const best = pool.reduce((a, b) => ((count.get(b.k) || 0) > (count.get(a.k) || 0) ? b : a));
  return { f: best.c, k: best.k, ...(best.v ? { v: best.v } : {}) };
}

// «С кем»: кто ещё в её сценах — по таблице «Кто в сцене» галереи (/api/gallery/:id/cast, scenes: { names: [[имя, число]], rows: { строка: [номера имён] } }).
// Имя таблицы — подпись человека (p.cast). lock — закрытые сцены не считаются. → chips: [{ id, n }] по убыванию, of: строка сцены → множество людей в ней
export function costarsOf(self, people, rows, table, { lock = false } = {}) {
  const names = table?.names || [];
  const byRow = table?.rows || {};
  const own = new Set(self.cast || []);
  const idOf = new Map();
  for (const q of people) {
    if (q.id === self.id) continue;
    for (const label of q.cast || []) if (!own.has(label) && !idOf.has(label)) idOf.set(label, q.id);
  }
  const of = new Map();
  const count = new Map();
  for (const r of rows) {
    // Под замком закрытая сцена не выдаёт, кто в ней: ни чипом, ни числом на нём
    if (shut(r, lock)) { of.set(r.k, new Set()); continue; }
    const ids = new Set((byRow[r.k] || []).map((i) => idOf.get(names[i]?.[0])).filter(Boolean));
    of.set(r.k, ids);
    for (const id of ids) count.set(id, (count.get(id) || 0) + 1);
  }
  return { chips: [...count].sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ id, n })), of };
}

// Ряд «Кто в сцене» галереи — именами «Кто есть кто» на языке человека (shown: подпись → имя, who: подпись → ключ человека,
// /api/gallery/:id/cast?lang=): «リゼ» и «Lise» одной «Лизой», а не двумя чипами на разных языках. Склеиваем по человеку, а не по
// тексту имени: «Мать» двух разных людей — два чипа, выбор одного не выбирает другого. Подпись без человека — сама по себе.
// Число — сцен, где есть хоть одна из подписей (rows: строка → номера подписей). → [{ name, n, idx: [номера подписей в names] }] в порядке ряда
export function castGroups(names, rows, shown, who) {
  const list = Array.isArray(names) ? names : [];
  const by = new Map();
  list.forEach(([label], i) => {
    const key = who?.[label] ?? `l:${label}`;
    (by.get(key) || by.set(key, { name: (shown && shown[label]) || label, idx: [] }).get(key)).idx.push(i);
  });
  return [...by.values()].map(({ name, idx }) => ({
    name, idx, n: idx.length === 1 ? list[idx[0]][1] : Object.values(rows || {}).filter((r) => r.some((k) => idx.includes(k))).length,
  }));
}
