import { useEffect, useState } from 'react';
import { slotName } from './saveSlots.js';
import { isOwn } from './momentShelves.js';

// Откуда продолжить игру: её сейвы (слоты, у каждого — нынешняя версия) и моменты (rpg-fixes, «Запомнить момент»).
// slots — от свежих к старым, только с нынешним сейвом; marks — так же. Не ответил сервер — пусто и failed.
// Точки перемотки сюда не идут: их игра ставит сама (перед боем, перед выбором), и «Продолжить» с них начинало бы
// прямо перед боем; снимок без сейва — не откуда продолжить. Кроме одной — «Где вышли» (exit: true), когда она свежее
// всех сейвов и моментов: сыгранное после перемотки без сохранения иначе потерялось бы, а сейв из брошенной ветки
// был бы «самым свежим». Она бывает и посреди сцены (mid: iPhone выгрузил свёрнутую вкладку) — тогда на той же реплике.
// Но середину сцены из прежней версии игры (stale: игру обновили) сама не берёт: список команд события мог стать
// другим. Её можно выбрать вручную — на плёнке и во вкладке «Моменты»
// lang — только для подписей сейвов в списке (имя героя, как в «Кто есть кто»); выбору точки он не нужен
export async function loadResume(id, signal, lang = '') {
  let failed = false;
  const get = (url, empty) => fetch(url, { signal }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .catch(() => { failed = true; return empty; });
  const [hist, marks] = await Promise.all([
    get(`/api/saves/history/${encodeURIComponent(id)}${lang ? `?lang=${encodeURIComponent(lang)}` : ''}`, { slots: [] }),
    get(`/api/marks/${encodeURIComponent(id)}`, []),
  ]);
  // Запуск отменили (Escape на чёрном экране): пустой ответ был бы принят за «нет сейвов» и игра бы запустилась
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  return { ...pickResume(hist.slots, marks), failed };
}

// Откуда можно продолжить, из ответов сервера: slots — только с нынешним сейвом, свежие первыми; marks — свои моменты и,
// если она свежее всего, «Где вышли». Точки перемотки (в том числе «перед читом») и кадры без сейва не годятся — см. шапку
export function pickResume(slotsRaw, marksRaw) {
  const slots = (slotsRaw || []).filter((s) => s.current).sort((a, b) => b.current.at - a.current.at);
  const all = Array.isArray(marksRaw) ? marksRaw : [];
  const own = all.filter(isOwn).sort((a, b) => b.at - a.at);
  const exit = all.filter((m) => m.kind === 'auto' && m.why === 'exit' && m.save !== false && !(m.mid && m.stale)).sort((a, b) => b.at - a.at)[0];
  const fresh = exit && (!own[0] || exit.at > own[0].at) && (!slots[0] || exit.at > slots[0].current.at);
  return { slots, marks: fresh ? [{ ...exit, exit: true }, ...own] : own };
}

// Самое свежее: { slot, at, name } или { mark, at, name }, нет ни сейвов, ни моментов — null
export function latestOf({ slots, marks }, t) {
  const s = slots[0];
  const m = marks[0];
  if (!s && !m) return null;
  if (m && (!s || m.at > s.current.at)) return { mark: m.id, at: m.at, name: m.exit ? (m.mid && m.label) || m.map || m.label || '' : m.label || m.map || '', kind: m.exit ? 'exit' : 'moment', map: m.map || '' };
  return { slot: s.key, at: s.current.at, name: [slotName(s.key, t), s.current.summary?.map].filter(Boolean).join(', '), kind: 'save' };
}

// Откуда запускать с этой точки (аргумент launchGame): сейв — slot, момент и «Где вышли» — mark; точки нет — с титула
export const launchPoint = (point) => (point ? (point.slot ? { slot: point.slot } : { mark: point.mark }) : {});


// Из игры вернулись (App, closeGame — рамка закрывается, когда сейвы и «Где вышли» долетели): место «Продолжить» могло смениться.
// useGameClosed — номер, растёт с каждым возвращением: кто показывает место, перечитывает его
export const GAME_CLOSED = 'rpg-game-closed';
export function useGameClosed() {
  const [n, setN] = useState(0);
  useEffect(() => {
    const on = () => setN((v) => v + 1);
    window.addEventListener(GAME_CLOSED, on);
    return () => window.removeEventListener(GAME_CLOSED, on);
  }, []);
  return n;
}

// Для карточки «Продолжить»: откуда продолжит её кнопка. reload — номер, вырос — спросить заново; из игры вернулись — тоже.
// Ответ помним вместе с игрой: карточка перешла на другую игру — прежний не годится, пока не придёт новый. Сервер не ответил —
// остаётся прежний ответ этой игры (а не «с титула» молча). Пока ответа нет — undefined (null — продолжать нечего)
// off — у игры нет мест, откуда продолжать (RPG Maker XP, VX, VX Ace: запуск с сейва и моменты умеет только MV/MZ): сразу null,
// без запросов — кнопка говорит «Играть» и запускает с титула, а не обещает место, на которое игра не встанет
export function useResumePoint(id, t, reload = 0, off = false) {
  const [state, setState] = useState({ id: null, point: null });
  const closed = useGameClosed();
  useEffect(() => {
    let alive = true;
    if (!id || off) return undefined;
    loadResume(id).then((data) => {
      if (!alive) return;
      setState((prev) => (data.failed && prev.id === id ? prev : { id, point: latestOf(data, t) }));
    });
    return () => { alive = false; };
  }, [id, t, reload, closed, off]);
  if (off) return null;
  return state.id === id ? state.point : undefined;
}
