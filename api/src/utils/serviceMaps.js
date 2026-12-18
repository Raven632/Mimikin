// Служебные карты игры — не то место, где игрок встречает сцену. Одно правило на «Как открыть сцену» (sceneUnlock.js: такая карта
// не путь к сцене и не «кто ставит условие») и «Кто есть кто» (people.js: отладочной карты нет среди мест условий). Имя — из редактора
// (MapInfos) или с экрана (displayName), сверяем оба.
//
// DEBUG_MAP — отладка и проверки автора. «test» — только словом: «Contest Hall», «Fastest Road» — настоящие места. «デバック» — частое
// написание «デバッグ»
const DEBUG = 'debug|デバッ[グク]|调试|(?<![a-z])test(?![a-z])|テスト|测试|dummy|ダミー';
// Комната воспоминаний одним словом «Flashback» — только как комната или пометка копии: «Flashback Room», «flashback scene», «For
// Flashback», «Residential Area (Flashback)», «Station Front – Flashback» (копия карты для повтора), «★ Flashback». Сюжетная карта-
// воспоминание («Ilka Flashback», «Corvan Flashback 5», «Bernard 1 Flashback») — настоящее место: там говорят, там ставят условия
const FLASHBACK = [
    'flashbacks?[\\s_-]*(?:room|hall|scenes?|list)',
    '(?:room|hall|scenes?|list)[\\s_-]*(?:of[\\s_-]*)?flashbacks?',
    '(?<![a-z])for[\\s_-]*flashbacks?',
    '[(\\[（【「『]\\s*flashbacks?\\s*[)\\]）】」』]',
    '\\s[–—―-]\\s*flashbacks?\\s*$',
    '^[^\\p{L}\\p{N}]*flashbacks?[^\\p{L}\\p{N}]*$',
].join('|');
// SERVICE_MAP — ещё заготовки и неиспользуемые карты, комната воспоминаний («Memory Room», «Hall of Memory») и галерея: там проигрывают
// уже увиденное, сцена идёт не по-настоящему; «CG ROOM» — та же галерея; «Art Gallery» — место сюжета. Без «событие», «концовка», «заставка» из «не места» people.js NOT_PLACE: на таких картах
// сцена идёт в игре
const SERVICE = `${DEBUG}|template|テンプレ|未使用|unused|回想|回憶|回忆|recoll?ection|reminiscence|memor(?:y|ies)\\s*(?:room|hall)|(?:room|hall)\\s*of\\s*(?:the\\s*)?memor(?:y|ies)|(?<!(?:art|photo|picture|shopping)[\\s_-]*)gallery|ギャラリー|(?<![a-z])[cｃ][gｇ][\\s_-]*(?:room|ルーム|部屋)|鑑賞|閲覧|replay|リプレイ|${FLASHBACK}|回放`;

const DEBUG_MAP = new RegExp(DEBUG, 'i');
const SERVICE_MAP = new RegExp(SERVICE, 'iu');
// Карта служебная по любому из имён
const isServiceMap = (...names) => names.some((n) => SERVICE_MAP.test(String(n || '')));

module.exports = { DEBUG_MAP, SERVICE_MAP, isServiceMap };
