import { useRef, useState } from 'react';
import { errorText, httpError } from './apiError.js';

// «Внешность» в «Сценах» (LookPick.jsx): вид персонажа, который игра даёт выбрать, — цвет волос, наряд. Настройки, их нынешнее значение и
// образцы присылает сервер (services/lookPick.js: looks в оглавлении галереи), выбор хранит он же — у телефона и компьютера один.
// У сцены в списке look — её обложка и кадры живой плитки в этом виде (galleryView.js, sceneRows)

// Игра называет выключатель предметами из лавки: «Beard Remover» и «Beard Cream» — чтобы её убрать и чтобы отросла. По названиям видно, какой из двух
// убирает: тогда настройка — «Beard», а варианты — «Нет» и «Есть». Смотрим на названия, а не на положение переключателя: у игр бывает и «выключено — значит есть»
const OFF = /remov(?:er|al|es?)|eras(?:er|es?)|delet(?:er|es?)|shav(?:er|ing|es?)|take off|without|^no (?=\S)|удал\S+|убра\S+|снять|entfern\S*|^ohne (?=\S)|除去|削除|消去/i;
const thingOf = (options) => {
  if (options.length !== 2) return null;
  const off = options.findIndex((o) => OFF.test(o.name));
  if (off < 0 || OFF.test(options[1 - off].name)) return null;
  const thing = options[off].name.replace(OFF, '').replace(/^[\s\-–—:_'’]+|[\s\-–—:_'’]+$/g, '');
  // Второй называет тот же предмет — иначе это не пара, а два разных названия
  if (thing.length < 2 || !options[1 - off].name.toLowerCase().includes(thing.toLowerCase())) return null;
  return { off, name: thing[0].toUpperCase() + thing.slice(1) };
};

// Настройки для показа: [{ id, name, value, from, options: [{ id, name, file }], like }]. like — кадр альбома, с которого сняты образцы. Имени нет: у значения — «Вид N», у настройки — «Внешность
// N», а у единственной — пусто (заголовок окна и так «Внешность»). want — выбранное, но ещё не подтверждённое сервером: { настройка: значение }
export const lookSets = (t, looks, want = {}) => looks.map((s, i) => {
  const thing = thingOf(s.options);
  return {
    id: s.id,
    like: s.like,
    from: s.id in want ? 'pick' : s.from,
    value: want[s.id] ?? s.value,
    name: thing?.name || s.name || (looks.length > 1 ? t.look.nth_set(i + 1) : ''),
    options: s.options.map((o, k) => ({ ...o, name: thing ? (k === thing.off ? t.look.no : t.look.yes) : o.name || t.look.nth(k + 1) })),
  };
});

// Откуда вид, если его выбрал не человек: save, start или '' — выбрал сам. Одно на все настройки; разное — null, тогда подпись у каждой
export const lookFrom = (sets) => {
  const all = new Set(sets.map((s) => (s.from === 'pick' ? '' : s.from)));
  return all.size === 1 ? [...all][0] : null;
};

// Сколько образцов в ряд. Одна настройка: два, три, четыре — одним рядом (на телефоне четыре — два на два), больше — по три. Несколько — общей
// сеткой: по четыре на компьютере, по три на телефоне, и две пары встают рядом
export const lookCols = (sets) => {
  const n = sets[0].options.length;
  return sets.length > 1 ? [4, 3] : [n > 4 ? 3 : n, n === 2 || n === 4 ? 2 : 3];
};

// Что не вышло — словами; причина сервера без своего текста ничего не добавляет
export const lookErrText = (t, err) => {
  if (err.kind === 'list') return t.look.not_shown;
  const why = errorText(t, { status: err.why?.status }, { fallback: ' ' }).trim();
  return why ? `${t.look.not_saved} ${why}.` : t.look.not_saved;
};

const api = (id, tail = '') => `/api/gallery/${encodeURIComponent(id)}${tail}`;
// Молчащий сервер ждём не дольше
const WAIT_MS = 20000;
const ask = async (url, opts) => {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(WAIT_MS) });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw httpError(res, data);
  return data;
};
// pick — { настройка: значение, … } или null: забыть выбор
const save = (id, pick) => ask(api(id, '/look'), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ look: pick && Object.entries(pick).map(([k, v]) => `${k}:${v}`).join(',') }) });

// Смена вида. Нажатое отмечено сразу (want), сервер запоминает, потом оглавление приходит ещё раз — уже с обложками в новом виде. Запросы
// идут по одному: нажали три подряд — уйдут первый и последний, и последний останется. Не вышло — отметка возвращается на прежнее, а err
// говорит, что именно: { kind: 'save' — не сохранилось, 'list' — сохранилось, но обложки прежние, why — ошибка, pick — что выбирали }.
// onLooks(looks) — сервер запомнил; onIndex(оглавление) — новое целиком
export function useLookPick(id, onLooks, onIndex) {
  const [st, setSt] = useState({ want: {}, err: null, busy: false });
  const queue = useRef([]);
  const going = useRef(false);
  const run = async (fresh = false) => {
    if (going.current) return;
    going.current = true;
    let stale = fresh;   // сервер запомнил, а обложки в окне ещё прежние
    let err = null;
    setSt((s) => ({ ...s, err: null, busy: true }));
    while (queue.current.length || stale) {
      const pick = queue.current.shift();
      try {
        if (pick === undefined) {
          const d = await ask(api(id));
          // Галерею как раз собирают заново: обложек в новом виде пока нет — так и скажем, а не промолчим
          if (d.state !== 'ready') throw new Error(d.state);
          // Пока ждали, нажали ещё — это оглавление уже не о том
          if (!queue.current.length) { stale = false; onIndex(d); }
        } else {
          const d = await save(id, pick);
          stale = true;
          err = null;
          onLooks(d.looks || []);
          setSt((s) => ({ ...s, want: Object.fromEntries(Object.entries(s.want).filter(([k, v]) => pick && pick[k] !== v)) }));
        }
      } catch (why) {
        if (pick !== undefined) {
          queue.current = [];
          err = { kind: 'save', why, pick };
          setSt((s) => ({ ...s, want: {} }));
        } else if (!queue.current.length) { stale = false; err ||= { kind: 'list', why }; }
      }
    }
    going.current = false;
    setSt((s) => ({ ...s, err, busy: false }));
  };
  // pick — { настройка: значение } или null: «Как в игре»
  const choose = (pick) => {
    const last = queue.current.at(-1);
    // «Как в игре» отменяет всё, что ещё не ушло; два выбора подряд — одним запросом
    if (!pick) queue.current = [null]; else if (last) Object.assign(last, pick); else queue.current.push({ ...pick });
    setSt((s) => ({ ...s, want: pick ? { ...s.want, ...pick } : {} }));
    run();
  };
  const again = () => (st.err?.kind === 'list' ? run(true) : choose(st.err.pick));
  return { ...st, choose, again };
}
