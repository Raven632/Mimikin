import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

// «Кто есть кто» (сервер: api/src/routes/people.js): люди, места и связи игры для вкладки окна игры. Окно спрашивает при открытии —
// вкладка видна, только если людей нашлось; встречен ли человек и найдены ли сцены, сервер решает по «Пути» того, кто спрашивает.
// Пока идёт описание (кнопка владельца), спрашиваем снова, но не дольше POLL_MAX: дальше — по открытию вкладки.
// Картинки людей сервер собирает фоном (1–20 с): пока в ответе picsPending — спрашиваем чаще, но не дольше PICS_MAX.
// Места и условия на языке игры сервер переводит сам, в фоне, один раз на игру и язык (api/src/services/peopleTl.js): пока в ответе
// wordsPending — спрашиваем раз в WORDS_MS, но не дольше WORDS_MAX (нейросеть — 5–30 с на игру, впереди в очереди могут быть другие)
const POLL_MS = 3000;
const POLL_MAX = 15 * 60e3;
const PICS_MS = 2000;
const PICS_MAX = 60e3;
const WORDS_MS = 5000;
const WORDS_MAX = 3 * 60e3;
// Чего ждёт ответ списка — по порядку: идёт описание (кнопка владельца или само, auto), собираются картинки, переводятся места
const WAITS = [
  ['run', (d) => d.state === 'running' || !!d.auto, POLL_MS, POLL_MAX],
  ['pics', (d) => !!d.picsPending, PICS_MS, PICS_MAX],
  ['words', (d) => !!d.wordsPending, WORDS_MS, WORDS_MAX],
];
// Опрос списка — один таймер на всё: запрос приносит и описания, и картинки, и перевод, поэтому шаг — у первого ожидания, что ещё в
// своём пределе. since — с какого времени ждём каждое (вид → мс); ожидание кончилось — его время забыто, начнётся снова — отсчёт
// заново. → { ms — через сколько спросить (0 — не спрашивать), since — новое }
export function pollOf(data, since, now) {
  const next = {};
  let ms = 0;
  for (const [kind, on, every, max] of WAITS) {
    if (!data || !on(data)) continue;
    next[kind] = since[kind] || now;
    if (!ms && now - next[kind] <= max) ms = every;
  }
  return { ms, since: next };
}

// Описания сами (api/src/services/peopleNotes.js): сервер запускает их по первому запросу игры с auto=1, если владелец не выключил в
// настройках. auto=1 уходит, когда открыли саму вкладку «Кто есть кто» (wantAuto из PeoplePanel), а не окно игры: иначе дневной предел
// уходил бы на игры, где вкладку никто не открывал. Просим один раз на игру и язык за сессию окна: при опросе и перезагрузке — уже нет
const autoAsked = new Set();
export const wantAuto = (key) => { if (autoAsked.has(key)) return false; autoAsked.add(key); return true; };
// Запрос не дошёл (сеть, перезапуск сервера) — ничего не запущено, значит, при следующем опросе просим снова
export const retryAuto = (key) => { autoAsked.delete(key); };

// Правка в «Слова игры» (WordsPanel → TranslateBar) — список людей этой игры перечитываем сразу: «Места», ссылки «О ней» и названия
// «Её чисел» берутся из него, а его words (сервер учитывает и правки) заново спросит «Где встретить» и «Дальше с ней». Список живёт в окне
// игры, а «Слова игры» — в окне перевода, поэтому весть идёт событием, а не пропсом
const WORDS_EVENT = 'rpg-people-words';
export const wordsChanged = (gameId) => window.dispatchEvent(new CustomEvent(WORDS_EVENT, { detail: gameId }));

export const peopleApi = (id, rest = '') => `/api/people/${encodeURIComponent(id)}${rest}`;
// Лист лиц — один адрес на лист: у людей с одного листа браузер берёт его один раз. Не через apiUrl.js: модуль грузят юнит-тесты
// без Vite, а «Кто есть кто» в демо нет (frontend/demo/handlers/serverOnly.js) — лиц там не бывает
// eslint-disable-next-line no-restricted-syntax
export const faceUrl = (id, f) => peopleApi(id, `/face?f=${encodeURIComponent(f)}`);
// Картинка человека без листа лиц (кадр в рост, спрайт карты, враг) — по отпечатку из его pic
export const picUrl = (id, hash) => peopleApi(id, `/pic/${hash}`);

// Окно лица из листа (обычно 4×2): размер фона и сдвиг — в долях, как у background-position
export const faceStyle = (id, face) => {
  const c = Math.max(1, face.c || 4);
  const r = Math.max(1, face.r || 2);
  const x = c > 1 ? ((face.i % c) / (c - 1)) * 100 : 0;
  const y = r > 1 ? (Math.floor(face.i / c) / (r - 1)) * 100 : 0;
  return { backgroundImage: `url("${faceUrl(id, face.f)}")`, backgroundSize: `${c * 100}% ${r * 100}%`, backgroundPosition: `${x}% ${y}%` };
};

// → { data (null — ещё нет, false — не загрузилось), reload, start (POST), edit (PUT), names (POST), wantPrice — и цену описания, tabOpen —
// вкладку открыли (описания сами) }. hold — ворота окна игры: ответ ждёт посадки
export function usePeople(gameId, lang, on, hold) {
  const [state, setState] = useState({ key: '', data: null });
  const key = `${gameId}\n${lang}`;
  const [tick, setTick] = useState(0);
  // Цену описания (владельцу) — только когда вкладку открыли: ей нужны реплики со всех карт
  const [pricedFor, setPricedFor] = useState('');
  const priced = pricedFor === key;
  // Вкладку открыли — следующий запрос (он уходит сразу) несёт auto=1, если о этой игре и языке ещё не просили
  const [tabFor, setTabFor] = useState('');
  const tab = tabFor === key;
  const since = useRef({});
  useEffect(() => {
    if (!on) return undefined;
    let alive = true;
    const auto = tab && wantAuto(key);
    fetch(peopleApi(gameId, `?lang=${lang}${priced ? '&price=1' : ''}${auto ? '&auto=1' : ''}`)).then((r) => (r.ok ? r.json() : false))
      .then((d) => { if (d === false && auto) retryAuto(key); if (alive) (hold || ((f) => f()))(() => setState({ key, data: d })); }, () => { if (auto) retryAuto(key); if (alive) setState({ key, data: false }); });
    return () => { alive = false; };
  }, [key, on, tick, priced, tab]); // eslint-disable-line react-hooks/exhaustive-deps
  const data = state.key === key ? state.data : null;
  // Каждый ответ — заново, нужен ли ещё запрос (pollOf): идёт описание (и само, auto), картинки или перевод мест и условий
  useEffect(() => {
    const { ms, since: next } = pollOf(data, since.current, Date.now());
    since.current = next;
    if (!ms) return undefined;
    const timer = setTimeout(() => setTick((n) => n + 1), ms);
    return () => clearTimeout(timer);
  }, [data]);
  useEffect(() => {
    if (!on) return undefined;
    const changed = (e) => { if (e.detail === gameId) setTick((n) => n + 1); };
    window.addEventListener(WORDS_EVENT, changed);
    return () => window.removeEventListener(WORDS_EVENT, changed);
  }, [gameId, on]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  const start = useCallback(async () => {
    // Запрос не дошёл (сервер перезапускается, пропала сеть) — отвечаем причиной, а не исключением: кнопка у того, кто вызвал,
    // иначе осталась бы серой навсегда
    const res = await fetch(peopleApi(gameId), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang }) }).catch(() => null);
    if (!res) return { error: 'offline' };
    const d = await res.json().catch(() => ({}));
    setTick((n) => n + 1);
    return res.ok ? { ok: true } : { error: d.reason || (res.status === 409 ? 'no-engine' : 'busy') };
  }, [gameId, lang]);
  const edit = useCallback(async (pid, fields) => {
    const res = await fetch(peopleApi(gameId, `/${encodeURIComponent(pid)}`), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang, ...fields }) }).catch(() => null);
    if (res?.ok) setTick((n) => n + 1);
    return !!res?.ok;
  }, [gameId, lang]);
  // «Перевести имена»: имена людей, которых игра не назвала сама; запрос короткий, ждём ответ
  const names = useCallback(async () => {
    const res = await fetch(peopleApi(gameId, '/names'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang }) }).catch(() => null);
    if (!res) return { error: 'offline' };
    const d = await res.json().catch(() => ({}));
    setTick((n) => n + 1);
    return res.ok ? { ok: true } : { error: d.reason || (res.status === 409 ? 'no-engine' : 'busy') };
  }, [gameId, lang]);
  // «Сделать главным кадром» её страницы (владелец): frame — { f, k }, null — вернуть кадр по умолчанию. → { main } или false
  const setMain = useCallback(async (pid, frame) => {
    const res = await fetch(peopleApi(gameId, `/${encodeURIComponent(pid)}/main`), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang, f: frame ? frame.f : null, k: frame ? frame.k : undefined }) }).catch(() => null);
    return res?.ok ? { main: frame } : false;
  }, [gameId, lang]);
  const wantPrice = useCallback(() => setPricedFor(key), [key]);
  const tabOpen = useCallback(() => setTabFor(key), [key]);
  return { data, reload, start, edit, names, setMain, wantPrice, tabOpen, priced, lang };
}

// Сцены одного человека для «Её страницы»: { rows, cg, cgMore?, total, found, with?, first?, where? } — все по полному составу, порядок
// галереи; у строки ev — событие для «Как открыть». first — где и как встретили впервые, where — её места по сюжету: их сервер отдаёт и
// людям без сцен (rows: []), поэтому окно спрашивает у любого выбранного. null — идёт запрос, false — не загрузилось (старый сервер,
// сбой): окно берёт ленту из ответа списка. Ответы помним на время окна. ver — отметка перевода мест и условий (words ответа списка):
// сменилась — спрашиваем снова, а до ответа держим прежний: «Где встретить» не мигает загрузкой, а просто встаёт на языке человека
export function usePersonScenes(gameId, pid, lang, on, ver = 0) {
  const key = `${gameId}\n${lang}\n${pid}`;
  const [got, setGot] = useState({});
  const mine = got[key];
  const fresh = !!mine && mine.ver === ver;
  useEffect(() => {
    if (!on || !pid || fresh) return undefined;
    let alive = true;
    const put = (d) => { if (alive) setGot((m) => ({ ...m, [key]: { ver, d } })); };
    fetch(peopleApi(gameId, `/${encodeURIComponent(pid)}/scenes?lang=${lang}`)).then((r) => (r.ok ? r.json() : false))
      .then(put, () => put(false));
    return () => { alive = false; };
  }, [key, on, fresh, ver]); // eslint-disable-line react-hooks/exhaustive-deps
  return mine ? mine.d : null;
}

// Таблица «Кто в сцене» галереи (для «с кем» на её странице); null — пока нет или игра без неё
export function useCastTable(gameId, on) {
  const [state, setState] = useState({ id: '', table: null });
  useEffect(() => {
    if (!on) return undefined;
    let alive = true;
    fetch(`/api/gallery/${encodeURIComponent(gameId)}/cast`).then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive) setState({ id: gameId, table: d?.scenes || null }); }, () => {});
    return () => { alive = false; };
  }, [gameId, on]);
  return state.id === gameId ? state.table : null;
}

// Золотая точка у лица (GET /api/people/:id/ready): у кого ближайшая ненайденная сцена уже открывается по сейву — { pid: ev }. Спрашиваем
// один раз, когда список пришёл. Разбор игры ещё строится (pending) — сервер не ждёт его, а окно спросит снова через READY_MS, не больше
// READY_TRIES раз. Старый сервер или сбой — точек нет
const READY_MS = 3000;
const READY_TRIES = 3;
export function useReady(gameId, lang, on) {
  const key = `${gameId}\n${lang}`;
  const [got, setGot] = useState({ key: '', ready: null, n: 0 });
  const mine = got.key === key ? got : { key, ready: null, n: 0 };
  const waiting = mine.ready === null && mine.n <= READY_TRIES;
  useEffect(() => {
    if (!on || !waiting) return undefined;
    let alive = true;
    const ask = () => fetch(peopleApi(gameId, `/ready?lang=${lang}`)).then((r) => (r.ok ? r.json() : {}))
      .then((d) => { if (alive) setGot(d?.pending ? { key, ready: null, n: mine.n + 1 } : { key, ready: d?.ready || {}, n: mine.n }); },
        () => { if (alive) setGot({ key, ready: {}, n: mine.n }); });
    const timer = setTimeout(ask, mine.n ? READY_MS : 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [key, on, waiting, mine.n]); // eslint-disable-line react-hooks/exhaustive-deps
  return mine.ready || {};
}

// «Дальше с ней» — тот же ответ, что у листа «Как открыть сцену» (GET /api/gallery/:id/unlock?ev=): { sure, at, need }. null — пока нет;
// { sure: false } — разбор не уверен или не ответил: строки тогда нет. ver — отметка перевода мест и условий (words ответа списка):
// сменилась — спрашиваем снова, а до ответа строка остаётся прежней, не пропадает
export function useUnlock(gameId, ev, lang, ver = 0) {
  const [got, setGot] = useState({ key: '', ver: 0, data: null });
  const key = `${gameId}\n${ev || ''}\n${lang || ''}`;
  useEffect(() => {
    if (!ev) return undefined;
    let alive = true;
    const put = (data) => { if (alive) setGot({ key, ver, data }); };
    // lang — места и условия словами «Кто есть кто» на языке человека; без него сервер отвечает названиями из игры
    fetch(`/api/gallery/${encodeURIComponent(gameId)}/unlock?ev=${encodeURIComponent(ev)}${lang ? `&lang=${lang}` : ''}`).then((r) => (r.ok ? r.json() : { sure: false }))
      .then((d) => put(d?.sure ? d : { sure: false }), () => put({ sure: false }));
    return () => { alive = false; };
  }, [key, ver]); // eslint-disable-line react-hooks/exhaustive-deps
  return ev && got.key === key ? got.data : null;
}

// «Дальше с ней»: первая из сцен evs (по порядку галереи), чей путь разбор знает наверняка; сцена-догадка не останавливает строку.
// Спрашиваем по одной, до первой уверенной. → null, пока спрашиваем; { ev, data } — ev '' и data { sure: false }, если уверенной нет.
// ver — как у useUnlock: сменился — спрашиваем заново, а до ответа строка остаётся прежней
export async function firstSure(evs, ask, alive = () => true) {
  for (const ev of evs) {
    const d = await ask(ev);
    if (!alive()) return null;
    if (d?.sure) return { ev, data: d };
  }
  return { ev: '', data: { sure: false } };
}
export function useNextUnlock(gameId, evs, lang, ver = 0) {
  const [got, setGot] = useState({ key: '', ver: 0, res: null });
  const list = Array.isArray(evs) ? evs : [];
  const key = `${gameId}\n${list.join(',')}\n${lang || ''}`;
  useEffect(() => {
    if (!list.length) return undefined;
    let alive = true;
    firstSure(list, (ev) => fetch(`/api/gallery/${encodeURIComponent(gameId)}/unlock?ev=${encodeURIComponent(ev)}${lang ? `&lang=${lang}` : ''}`).then((r) => (r.ok ? r.json() : null)).catch(() => null), () => alive)
      .then((res) => { if (alive) setGot({ key, ver, res }); });
    return () => { alive = false; };
  }, [key, ver]); // eslint-disable-line react-hooks/exhaustive-deps
  return list.length && got.key === key ? got.res : null;
}

// Один «телефон» для вкладки и её страницы — тот же, что у галереи и «Найти»: узкий экран или низкий (телефон лёжа). Лёжа (land) —
// своя раскладка: как на компьютере, только сжатая по высоте. → 'desk' | 'phone' | 'land'
const PHONE = '(max-width: 700px), (max-height: 500px)';
const LAND = '(max-height: 500px) and (orientation: landscape)';
const listenScreen = (fn) => {
  const all = [PHONE, LAND].map((q) => window.matchMedia(q));
  all.forEach((m) => m.addEventListener('change', fn));
  return () => all.forEach((m) => m.removeEventListener('change', fn));
};
const screenNow = () => (window.matchMedia(LAND).matches ? 'land' : window.matchMedia(PHONE).matches ? 'phone' : 'desk');
export const useScreen = () => useSyncExternalStore(listenScreen, screenNow);
