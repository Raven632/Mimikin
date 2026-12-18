// «Ранее в игре» (сервер: api/src/services/recap.js): после перерыва в три дня и больше — над загружающейся игрой несколько
// строк о том, что человек в ней уже видел. Пересказ нейросетью сервер делает только с согласия владельца (recap_llm) и
// ключом; он может идти до 20 с, поэтому окно игры спрашивает заранее, при открытии (make=1), а рамка берёт готовое.
// Без пересказа рамка показывает последние записи «Пути» — бесплатно
const KEEP_MS = 5 * 60e3;
const asked = new Map();
const url = (id, lang, make) => `/api/recap/${encodeURIComponent(id)}?lang=${encodeURIComponent(lang)}${make ? '&make=1' : ''}`;
const get = (u) => fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null);

// Окно игры открыли: пусть сервер начнёт пересказ, если он нужен. Ответ помним несколько минут — его возьмёт рамка
export function prefetchRecap(id, lang) {
  const key = `${id}\n${lang}`;
  const hit = asked.get(key);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.promise;
  const promise = get(url(id, lang, true));
  asked.set(key, { at: Date.now(), promise });
  return promise;
}

// Рамке: сразу — без пересказа (away и уже готовый текст), и пересказ, если окно игры его уже заказало или он нужен
// → { quick: Promise, made: () => Promise }
export function recapFor(id, lang) {
  const hit = asked.get(`${id}\n${lang}`);
  const fresh = hit && Date.now() - hit.at < KEEP_MS ? hit.promise : null;
  return { quick: get(url(id, lang, false)), made: () => fresh || prefetchRecap(id, lang) };
}

// Плашку видели в этой вкладке — после перезагрузки посреди игры (?play=) она не встаёт снова
const SEEN = 'rpg_recap_seen';
export const recapSeen = (id) => { try { return JSON.parse(sessionStorage.getItem(SEEN) || '[]').includes(id); } catch { return false; } };
export const markRecapSeen = (id) => {
  try { sessionStorage.setItem(SEEN, JSON.stringify([...new Set([...JSON.parse(sessionStorage.getItem(SEEN) || '[]'), id])].slice(-50))); } catch { /* без хранилища */ }
};

// Клавиши самой игры (её плагины вешают их на свои действия): узнать их можно только в игре — rpg-fixes присылает их рамке
// (rpg:keys, ownGameKeys), а плашка «Ранее в игре» напоминает их в следующий раз. Это об игре, а не о человеке: одно на браузер
const KEYS = 'rpg_game_keys';
const KEYS_GAMES = 100;
const readKeys = () => { try { const v = JSON.parse(localStorage.getItem(KEYS) || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };
// Из сообщения игры — только короткие строки: страница игры чужая, верить ей на слово нельзя
export const cleanKeys = (list) => (Array.isArray(list) ? list : [])
  .filter((x) => x && typeof x.k === 'string' && typeof x.c === 'string' && x.k.length <= 6 && x.c.length <= 30 && x.k.trim())
  .slice(0, 10).map((x) => ({ k: x.k, c: x.c }));
export const gameKeysOf = (id) => cleanKeys(readKeys()[id]);
export const rememberGameKeys = (id, list) => {
  const keys = cleanKeys(list);
  const all = readKeys();
  delete all[id];
  if (keys.length) all[id] = keys;
  const ids = Object.keys(all);
  for (const old of ids.slice(0, Math.max(0, ids.length - KEYS_GAMES))) delete all[old];
  try { localStorage.setItem(KEYS, JSON.stringify(all)); } catch { /* без хранилища — без клавиш в плашке */ }
};

// «Заметка на следующий раз»: уходя из игры после долгой игры (EXIT_NOTE_MS) — одно необязательное поле (ExitNote). «Больше не
// спрашивать» — у каждого своё и только на этом устройстве (люди одного браузера делят хранилище): список выключивших. Вернуть — в
// «Настройках»
export const EXIT_NOTE_MS = 20 * 60e3;
const NOTE_OFF = 'rpg_exit_note_off';
const offList = () => { try { const v = JSON.parse(localStorage.getItem(NOTE_OFF) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
export const exitNoteOn = (who) => !offList().includes(who || 'owner');
export const setExitNoteOn = (who, on) => {
  const id = who || 'owner';
  const next = offList().filter((x) => x !== id);
  if (!on) next.push(id);
  try { localStorage.setItem(NOTE_OFF, JSON.stringify(next.slice(-50))); } catch { /* до перезагрузки */ }
};
