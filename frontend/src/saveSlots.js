import { formatPlaytime } from './formatUnits.js';

// Как слот зовётся в игре: «RPG File3» и «MZ_file3» — слот 3, «MZ_file0» — автосохранение MZ
// Настройки и общие данные (config, global) в окне истории — не слоты: у них свои названия
// Сейвы RPG Maker XP, VX и VX Ace — файлы движка: «Save01.rvdata2» — слот 1 (номер с конца имени дал бы «2» из «rvdata2»).
// Свои файлы скриптов игры (Global.rvdata2, SaveFile1.rvdata2) называем как есть: что в них, знает только игра
const RGSS_FILE = /\.(?:rxdata|rvdata2?)$/i;
export function slotName(key, t) {
  if (RGSS_FILE.test(key)) {
    const n = key.match(/^save(\d+)\./i)?.[1];
    return n ? t.saves_slot(Number(n)) : key;
  }
  if (/(^|[_ ])global$/i.test(key)) return t.saves_global;
  if (/(^|[_ ])config$/i.test(key)) return t.saves_config;
  const n = Number(key.match(/(\d+)$/)?.[1] ?? 0);
  return n === 0 && /^MZ_/i.test(key) ? t.saves_autosave : t.saves_slot(n);
}

// Части подписи сейва (сервер, api/src/utils/saveCaption.js): где, сколько наиграно, кто ведёт отряд и его уровень, сколько сцен
// найдено к этому сейву. Уровень 1 и 0 сцен — у многих игр так всю игру, это шум, а не прогресс. Строка сейва в «Сейвах» ставит
// их порознь, каждую со своим значком; summary нет — null
export function saveParts(summary, t) {
  if (!summary) return null;
  return {
    place: summary.map || '',
    play: formatPlaytime(summary.playtime, t),
    hero: summary.leader || '',
    level: summary.level > 1 ? summary.level : 0,
    scenes: summary.scenes > 0 ? summary.scenes : 0,
  };
}

// Та же подпись одной строкой для MetaLine («История сейвов», строка «Продолжить»): части по порядку, деньги — последними.
// Строка в узком месте обрезается с конца, а деньги говорят о прогрессе меньше всего; 0 денег — тоже шум.
// place: false — место уже написано рядом
export function saveFacts(summary, t, lang, { place = true } = {}) {
  const p = saveParts(summary, t);
  if (!p) return [];
  return [
    place && p.place,
    p.play,
    p.hero ? (p.level ? t.saves_who(p.hero, p.level) : p.hero) : p.level ? t.saves_level(p.level) : '',
    p.scenes ? t.saves_scenes(p.scenes) : '',
    summary.gold > 0 ? `${summary.gold.toLocaleString(lang)} ${summary.currency || 'G'}` : '',
  ];
}
