import { useEffect, useState } from 'react';
import { lockOf } from './peopleView.js';

// «Найдено в игре»: сцены окна «Сцены», что человек встретил сам. Берём из «Пути» (api/src/utils/journal.js): игра пишет
// сцену как «карта:событие:длина» или «ce:N» (общее событие), а галерея знает сцену как m<карта>e<событие>p<страница> или
// ce<N> (поле ev альбома; у роликов и анимаций — часть ключа scenes/<id>/…). Страницу и длину при сравнении отбрасываем, и у гостей альбома
// тоже: встретил событие — открыты сцены всех его страниц
const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
// «Без спойлеров» — выбор этого браузера; по умолчанию включён: новому человеку не раскрываем невиденное. Явный выбор («0» или «1») — как есть
export const readNoSpoilers = () => read('rpg_scenes_nospoil') !== '0';
// Переключатель есть в «Сценах», «Кто есть кто» и путеводителе, а галерея открывается поверх вкладки, которая остаётся на месте:
// о смене говорим событием, иначе вкладка под галереей так и показывала бы ненайденное. Значение — в событии: хранилища может не быть
const NOSPOIL_EVENT = 'rpg-nospoil';
export const writeNoSpoilers = (on) => {
  const freed = [];
  try {
    localStorage.setItem('rpg_scenes_nospoil', on ? '1' : '0');
    // Включили общий выбор — игры, открытые по одной («выкл» в самой игре), закрываются снова: из библиотеки их списка не видно,
    // и иначе они остались бы открытыми без причины
    if (on) {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith(GAME_PREFIX) && localStorage.getItem(k) === '0') { freed.push(k.slice(GAME_PREFIX.length)); localStorage.removeItem(k); }
      }
    }
  } catch { /* без хранилища */ }
  for (const id of freed) window.dispatchEvent(new CustomEvent(LOCK_EVENT, { detail: { id, on: false, open: false } }));
  window.dispatchEvent(new CustomEvent(NOSPOIL_EVENT, { detail: on }));
};
// [включено, переключить] — общее для всех открытых переключателей
export function useNoSpoilers() {
  const [on, setOn] = useState(readNoSpoilers);
  useEffect(() => {
    const sync = (e) => setOn(!!e.detail);
    window.addEventListener(NOSPOIL_EVENT, sync);
    return () => window.removeEventListener(NOSPOIL_EVENT, sync);
  }, []);
  return [on, writeNoSpoilers];
}

export const eventOfKey = (key) => {
  const m = /^(\d+):(\d+):\d+$/.exec(String(key || '')) || [];
  if (m[1]) return `m${m[1]}e${m[2]}`;
  const ce = /^ce:(\d+)$/.exec(String(key || ''));
  return ce ? `ce${ce[1]}` : '';
};
export const eventOfAlbum = (album) => {
  const id = album.ev || (/^scenes\/([^/]+)\//.exec(album.key || '') || [])[1] || '';
  return /^(?:m\d+e\d+(?:p\d+)?|ce\d+)$/.test(id) ? id.replace(/p\d+$/, '') : '';
};
// Записи «Пути» → множество событий. Просмотр после «Открыть все сцены» (cheat) находкой не считается
export const foundEvents = (entries) => new Set((entries || []).filter((e) => e.kind === 'scene' && !e.cheat).map((e) => eventOfKey(e.key)).filter(Boolean));
// Строка списка сцен: у гостя альбома — своё событие (g.ev), и у первой строки, если она гость; у своей сцены альбома — событие альбома.
// Другой ход сцены и гость из прежней сборки своего не знают — ''. То же правило у сервера (sceneUnlock.js, eventOfScene)
export const sceneEvent = (a, n) => eventOfAlbum({ ev: a.scenes?.[n]?.ev }) || (n > 0 && a.scenes?.length > 1 ? '' : eventOfAlbum(a));
export const rowEvent = (row) => sceneEvent(row.album, row.n);

// «Без спойлеров» закрывает только игру, которую человек начал в Mimikin (в «Пути» есть записи): у остальных закрывать нечего —
// стена замков не помогает, ничего не найдено потому, что играли не здесь. Включить режим для такой игры можно руками —
// выбор помнится по игре в этом браузере
const GAME_PREFIX = 'rpg_scenes_nospoil_game:';
const gameKey = (id) => GAME_PREFIX + id;
// Выбор по игре — одно значение: «1» — закрыта руками, «0» — открыта только эта игра (общий выбор для неё не действует), пусто — как у всех
export const readGameLock = (id) => read(gameKey(id)) === '1';
export const readGameOpen = (id) => read(gameKey(id)) === '0';
const LOCK_EVENT = 'rpg-gamelock';
const writeGameKey = (id, v) => {
  try { if (v) localStorage.setItem(gameKey(id), v); else localStorage.removeItem(gameKey(id)); } catch { /* без хранилища */ }
  window.dispatchEvent(new CustomEvent(LOCK_EVENT, { detail: { id, on: v === '1', open: v === '0' } }));
};
export const writeGameLock = (id, on) => writeGameKey(id, on ? '1' : '');
// Снять «Без спойлеров» только с этой игры: общий выбор остаётся, остальные игры закрыты как были
export const writeGameOpen = (id) => writeGameKey(id, '0');
// «Начата ли игра» — по «увиденному» (seenEntries): сцена, концовка или выбор — значит, играли всерьёз; без них — не меньше трёх карт.
// Короткий запуск «проверить, работает ли» (старт и пара карт) игрой не считается — иначе после минуты запуска закрыта вся галерея.
// То же правило у сервера (api/src/utils/runs.js, startedOf): вкладка «Кто есть кто» и подбор кадров должны сходиться с галереей
export const startedOf = (entries) => {
  const list = Array.isArray(entries) ? entries : [];
  return list.some((e) => e.kind === 'scene' || e.kind === 'ending' || e.kind === 'choice') || list.filter((e) => e.kind === 'map').length >= 3;
};
// Закрыта ли игра «Без спойлеров» для самой игры (rpg-fixes, «Кто есть кто» в игре: launchGame передаёт nospoil=1): общий выбор или замок
// этой игры, включённый руками, — как у вкладки и галереи (peopleView.lockOf). Игру запускают — значит, она уже начата
export const gameLocked = (id) => (readNoSpoilers() && !readGameOpen(id)) || readGameLock(id);
// Переключатель «Без спойлеров» в игре — по игре: «выключить» снимает защиту только с неё, «включить» возвращает (руками, если общий выбор выключен)
export const setGameSpoil = (id, on, { noSpoil, started } = {}) => {
  if (!on) writeGameOpen(id);
  else writeGameLock(id, !(noSpoil && started !== false));
};
// Раскрытые по одному невстреченные («Ещё не встретили» → «Показать» во вкладке «Кто есть кто»): лицо, имя и «с начала» — для этой игры
// в этом браузере. Хранится, а не живёт до перезагрузки, как «Показать» у плитки галереи: кого узнал, того уже не забыть. Его сцены
// остаются под замком, общий переключатель не меняется
const shownKey = (id) => `rpg_whois_shown:${id}`;
export const readShown = (id) => {
  try {
    const v = JSON.parse(read(shownKey(id)) || '[]');
    return new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
};
export const writeShown = (id, set) => { try { localStorage.setItem(shownKey(id), JSON.stringify([...set])); } catch { /* без хранилища — до перезагрузки */ } };
// [раскрытые, раскрыть ещё одного]
export function useShown(id) {
  const [got, setGot] = useState(() => ({ id, set: readShown(id) }));
  const set = got.id === id ? got.set : readShown(id);
  const add = (pid) => {
    const next = new Set(set).add(pid);
    writeShown(id, next);
    setGot({ id, set: next });
  };
  return [set, add];
}

// [включено руками для этой игры, переключить] — галерея и карточка игры видят один и тот же выбор
export function useGameLock(id) {
  const [st, setSt] = useState(() => ({ on: readGameLock(id), open: readGameOpen(id) }));
  useEffect(() => {
    const sync = (e) => { if (e.detail.id === id) setSt({ on: e.detail.on, open: e.detail.open }); };
    window.addEventListener(LOCK_EVENT, sync);
    return () => window.removeEventListener(LOCK_EVENT, sync);
  }, [id]);
  return [st.on, (v) => writeGameLock(id, v), st.open];
}
// [закрыта ли игра, переключить] — один переключатель «Без спойлеров» на игру (ряд вкладок окна игры, GameModal) и всё, что он закрывает
// в окне: «Кто есть кто», «Спросить игру», разбор сцен из статей. Правило одно с галереей и «Кто есть кто» (peopleView.lockOf): начатую в
// Mimikin игру закрывает общий выбор, не начатую (started === false) — только замок руками: у неё закрывать нечего, стена замков не
// помогает. started — из ответа людей игры; нет его (игра в замке, рамка «Ранее в игре») — игра считается начатой, как раньше
export function useLockedGame(id, started) {
  const [noSpoil] = useNoSpoilers();
  const [byHand, , open] = useGameLock(id);
  return [lockOf({ noSpoil, started, byHand, open }), (on) => setGameSpoil(id, on, { noSpoil, started })];
}

// Найденные события игры и начата ли она: { set, started }; null — пока не пришли (или «Путь» не отдался): тогда ничего не рисуем
export function useFoundEvents(gameId, on) {
  const [state, setState] = useState({ id: null, set: null });
  useEffect(() => {
    if (!on) return undefined;
    let alive = true;
    fetch(`/api/journal/${encodeURIComponent(gameId)}?seen=1`).then((r) => (r.ok ? r.json() : null))
      .then((list) => { if (alive && Array.isArray(list)) setState({ id: gameId, set: foundEvents(list), started: startedOf(list) }); }, () => {});
    return () => { alive = false; };
  }, [gameId, on]);
  return state.id === gameId ? state : null;
}
