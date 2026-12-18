// Жанры по разделам (components/TagGroups.jsx): 18 тегов с полем cat. Разделов четыре: у «Сцен» восемь тегов, у «Персонажей»
// четыре, у «Одежды» и «Места» по три
const mk = (cat, names) => names.map((name, i) => ({ tag: name.replace(/ /g, '_'), name, n: 100 - i * 5, cat }));
export const CAT_TAGS = [
  ...mk('scene', ['battle', 'cooking', 'festival', 'fishing', 'dancing', 'shopping', 'training', 'camping']),
  ...mk('character', ['elf', 'nun', 'witch', 'knight']),
  ...mk('clothes', ['apron', 'uniform', 'swimsuit']),
  ...mk('place', ['school', 'dungeon', 'bath']),
];

// Жанры библиотеки по разделам: тегов от пятнадцати — окошко «Фильтры» раскладывает их по разделам. Первым трём играм добавляем все теги из
// CAT_TAGS (у каждого тега три игры), карту разделов подставляем (адрес карты — tagCats.js; ловим по концу пути)
export async function stubLibraryGenres(page) {
  const names = CAT_TAGS.map((x) => x.name);
  await page.route(/\/api\/games(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    const json = (await res.json()).map((g, i) => (i < 3 ? { ...g, tags: [...new Set([...(g.tags || []), ...names])] } : g));
    return route.fulfill({ response: res, json });
  });
  await page.route(/\/tag-cats(\?|$)/, (route) => route.fulfill({ json: { map: Object.fromEntries(CAT_TAGS.map((x) => [x.tag, x.cat])) } }));
}
