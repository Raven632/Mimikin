// Ответ, который страница попросила ещё до кода (vite.config.js, earlyRequests), — один раз; дальше и при сбое — обычный запрос.
// На dev-сервере Vite заранее ничего не просят, и это просто fetch
export const early = (url, opts) => {
  const asked = window.__early?.[url];
  if (!asked) return fetch(url, opts);
  delete window.__early[url];
  return asked.catch(() => fetch(url, opts));
};

// Вошли или завели запись: заранее спрошенное получило отказ (входа ещё не было) или относится к другому человеку
export const forgetEarly = () => { window.__early = null; };
