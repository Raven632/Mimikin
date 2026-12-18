// Рубрики тегов картинок (Галерея → «Что на картинках»): те же id и порядок, что у тегов игр (api/src/data/tagcats.json),
// чтобы в обоих списках были одни и те же разделы.
// Теги ставит разметчик (services/galleryTags.js) и показывает только обычные теги из api/src/data/picture-tags.json; на экране они
// по-английски, locales/tags.ru.js — слова для поиска. Общие теги лежат в тех же разделах, что в api/src/data/tagcats.json
// (проверяет tests/unit/pictureTagCats.test.js).
// Разделы pose, face, items, frame — только у картинок (у игр таких тегов нет): иначе в «Прочее» оседали бы позы, выражения лица и
// предметы. В списке игр пустой раздел не рисуется, порядок там не меняется.

export const TAG_CAT_IDS = ['scene', 'character', 'body', 'clothes', 'pose', 'face', 'items', 'place', 'story', 'frame', 'game', 'other'];

const words = (s) => s.split(/\s+/).filter(Boolean);

// Поимённо — каждый тег из picture-tags.json
const GROUPS = {
  character: words(`maid elf dragon slime_(creature) ghost skeleton fairy mermaid vampire angel demon cat dog fox bird horse rabbit fish`),
  body: words(`long_hair short_hair twintails ponytail braid twin_braids blonde_hair black_hair brown_hair white_hair silver_hair red_hair
    blue_hair green_hair purple_hair animal_ears cat_ears tail wings angel_wings horns pointy_ears`),
  clothes: words(`hair_ribbon dress white_dress kimono armor witch_hat school_uniform hat cape cloak hood scarf gloves boots skirt ribbon
    glasses crown tiara necklace robe`),
  pose: words(`sitting standing walking running sleeping flying jumping`),
  face: words(`smile blush`),
  items: words(`sword shield staff holding_sword holding_staff book bag lantern candle key treasure_chest potion cup apple umbrella rose
    feathers leaf bed window door guitar piano`),
  place: words(`castle forest tree flower field sky cloud starry_sky moon full_moon sun sunset ocean beach river lake waterfall mountain
    cave bridge city house church classroom library bedroom kitchen garden ruins tower lighthouse rain snow wind fog night cherry_blossoms`),
};

const MAP = new Map();
for (const [cat, list] of Object.entries(GROUPS)) for (const tag of list) MAP.set(tag, cat);

// Тег не из списка (имя игры или другое слово) — раздел по слову в имени, первое подошедшее правило решает.
// Слово — целое между подчёркиваниями, поэтому «hat» не ловит «chat»
const w = (list) => new RegExp(`(^|_)(${list})(_|$)`);
const RULES = [
  // имена тегов игр, которые иначе схватили бы правила картинок («text_based» — не надпись в кадре)
  ['game', w('text_based|visual_novel|kinetic_novel|rpg|rpgm|game')],
  ['pose', w('sitting|standing|lying|kneeling|squatting|crouching|leaning|walking|running|sleeping|flying|jumping|arms_up|crossed_arms')],
  ['face', w('looking|smile|smiling|grin|laughing|crying|blush|blushing|expression|eyes_closed|closed_eyes|wink|pout|frown|tears')],
  ['items', /^holding_|(^|_)holding$/],
  ['clothes', w('shirt|dress|skirt|pants|shorts|jacket|sweater|coat|hoodie|swimsuit|bikini|socks|stockings|gloves|boots|shoes|hat|cap|helmet|ribbon|bow|scarf|cape|cloak|robe|uniform|armor|glasses|necklace|earrings|crown|tiara|apron|kimono|clothes')],
  ['body', w('hair|hairstyle|eyes?|ears?|tail|horns?|wings?|skin|fangs?|freckles')],
  ['frame', w('theme|border|view|shot|angle|text|screenshot|comic|sketch|lineart|monochrome|greyscale|style|background')],
  ['place', w('room|bedroom|bathroom|kitchen|school|classroom|office|outdoors|indoors|beach|pool|forest|cave|church|city|street|train|castle|ruins|road|shop|library|hospital|garden|field|sky|night|day|sunset|rain|snow|water|lake|river|ocean|mountain|tree|flower|grass')],
  ['items', w('weapons?|swords?|knife|axe|spear|gun|staff|wand|umbrella|shield|candles?|bottles?|cup|glass|camera|food|book|books|bag|key|lantern|phone|smartphone|instrument|guitar|piano')],
  ['character', /^\d+\+?(girls?|boys?|others?)$/],
  ['character', w('solo|girl|girls|boy|boys|man|men|woman|women|elf|demon|angel|monster|knight|princess|witch|ninja|fairy|ghost|animal|cat|dog|fox|bird|horse|rabbit|wolf|dragon|siblings|sisters|twins|family|couple')],
];

// Тег неизвестен (модель отдала своё слово) — «Прочее», а не потеря: его всё равно можно выбрать
export const catsOf = (tag) => {
  const k = String(tag || '').trim().toLowerCase().replace(/ /g, '_');
  return MAP.get(k) || RULES.find(([, re]) => re.test(k))?.[0] || 'other';
};
