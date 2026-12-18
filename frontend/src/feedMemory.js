// Память ленты картинок на время вкладки (PictureFeed.jsx). Окно «Галерея» размонтируется при уходе, и каждый вход в ленту был
// новым расчётом на сервере (0,6–1 с) плюс отрисовкой. Теперь повторный вход сразу показывает прошлую ленту, а свежая приходит
// тихо и ложится в память для следующего входа: показанную подменять нельзя, лента прыгнет под пальцем.
// Ключ — адрес ленты (feedUrl): «По вкусу» и отбор по тегам у каждого свой.
export const FEED_KEEP_MS = 10 * 60e3;
const memory = new Map();

export const recallFeed = (key, now = Date.now()) => {
  const m = memory.get(key);
  if (!m) return null;
  if (now - m.at > FEED_KEEP_MS) { memory.delete(key); return null; }
  return m.games;
};

// Пустую ленту не помним: «пусто» чаще значит, что разбор ещё идёт, и при входе должен быть свежий ответ
export const rememberFeed = (key, games, now = Date.now()) => {
  if (!Array.isArray(games) || !games.length) { memory.delete(key); return; }
  memory.set(key, { games, at: now });
  // Тегов и вкусов может быть сколько угодно: держим немного последних
  while (memory.size > 6) memory.delete(memory.keys().next().value);
};

export const forgetFeeds = () => memory.clear();
