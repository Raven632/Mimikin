// Ряды «Сетки» библиотеки: свои названия у демо-игр и где в каждом ряду стоят название и сведения (library-look.spec.js, library.phone.spec.js)
export const LONG = 'The Last Lighthouse: Chronicles of the Forgotten Keeper, Complete Edition';
export const LATIN = { displayTitle: '星降る宿', latinTitle: 'Hoshifuru Yado' };

// Первые игры получают названия по порядку (строка или поля игры), остальные — «Game N». Сведения у всех одинаковые: только версия
export async function stubTitles(page, titles, count) {
  await page.route(/\/api\/games(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    const now = Date.now();
    const json = (await res.json()).slice(0, count).map((g, i) => {
      const name = titles[i] ?? `Game ${i + 1}`;
      return { ...g, latinTitle: '', version: '1.0', rating: 0, playtime: 0, addedAt: now - i * 3600e3, ...(typeof name === 'string' ? { displayTitle: name } : name) };
    });
    return route.fulfill({ response: res, json });
  });
}

// Ряд — карточки на одной высоте. need — сколько строк нужно самому длинному названию ряда (латинская строка — тоже строка),
// room — сколько места под названием на деле; meta — где начинаются сведения у каждой карточки
export const gridRows = (page) => page.locator('.library > .game-card').evaluateAll((cards) => {
  const rows = [];
  for (const card of cards) {
    const top = card.getBoundingClientRect().top;
    const title = card.querySelector('.card-title');
    const text = document.createRange();
    text.selectNodeContents(title);
    const line = parseFloat(getComputedStyle(title).lineHeight);
    const lines = Math.min(2, new Set([...text.getClientRects()].map((r) => Math.round(r.top))).size) + (card.querySelector('.card-title-latin') ? 1 : 0);
    const meta = card.querySelector('.card-meta').getBoundingClientRect().top;
    const room = (meta - title.getBoundingClientRect().top) / line;
    let row = rows.at(-1);
    if (!row || Math.abs(row.top - top) > 1) rows.push(row = { top, need: 0, room: 0, meta: [] });
    row.need = Math.max(row.need, lines);
    row.room = Math.max(row.room, room);
    row.meta.push(Math.round(meta));
  }
  return rows;
});
