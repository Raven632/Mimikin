import { FRAME_PICKS } from './framePicks.js';

// Поиск настройки в окне «Настройки» (SettingsModal): список названий строк и разделов по словам интерфейса. Названия берутся
// из тех же locales, что рисуют сами строки, — поэтому окно потом находит строку на странице по тексту и подсвечивает её.
// sec — раздел, где строка лежит; part — часть раздела, если строка в ней (бывший раздел, см. SETTINGS_ALIAS); label — её название;
// words — пояснение (ищется, но не показывается)
const safe = (fn) => { try { return fn() || ''; } catch { return ''; } };

// Бывшие разделы, ставшие частями других (12.12.2026: 19 разделов → 13), и части, к которым ведут из других мест (rigs — «Spine и
// Live2D» из галереи, 17.12.2026). Ключи прежние: по ним открывают окно из других мест
// (TogetherView — 'together', «Открыть в Журнале» — 'journal') и по ним же записана строка в этом списке. Ключ ведёт к
// разделу-хозяину, окно прокручивает к части. Порядок — порядок частей в разделе
export const SETTINGS_ALIAS = { taste: 'shown', trash: 'backup', notify: 'downloads', together: 'downloads', journal: 'jobs', about: 'jobs', rigs: 'scan' };
// С какого раздела открыть окно и к какой части прокрутить: { tab, part }. asked — ключ, с которым окно открыли: раздел, бывший
// раздел ('together' из TogetherView, 'journal' из «Открыть в Журнале»), прежнее имя 'general' или 'list' — из меню, без раздела.
// part — { key, n }: n отличает повторный переход к той же части. own — разделы, которые видит человек; owner видит все. Раздел, которого
// человеку не видно, — «Вид и игра», без части: иначе окно открылось бы на пустом месте
export function settingsOpening(asked, { owner = false, own = [] } = {}) {
  if (asked === 'list') return { tab: 'look', part: null };
  const key = asked === 'general' ? 'look' : asked;
  const wanted = SETTINGS_ALIAS[key] || key;
  if (!owner && !own.includes(wanted)) return { tab: 'look', part: null };
  return { tab: wanted, part: SETTINGS_ALIAS[key] ? { key, n: 0 } : null };
}
// Раздел, ставший шире своего названия, назван по-новому: «Загрузки» с уведомлениями и сетью — «Связь», «Задачи» с журналом и
// версией — «Состояние». Ключи разделов прежние
const RENAMED = { downloads: 'link', jobs: 'status' };
export const tabName = (t, key) => t[`set_tab_${RENAMED[key] || key}`];

// owner — строки, которые рисуются только владельцу (любимые теги, знакомые языки, скрытое из подбора), человеку не предлагаются:
// иначе результат вёл бы в раздел, где такой строки нет. visible — разделы, которые видит человек (без частей)
export function buildSettingsIndex(t, visible, owner = false) {
  const L = [];
  const add = (key, label, words = '') => {
    const sec = SETTINGS_ALIAS[key] || key;
    if (!visible.has(sec) || !label) return;
    L.push(sec === key ? { sec, label: String(label), words: String(words) } : { sec, part: key, label: String(label), words: String(words) });
  };
  const S = t.set_secret || {};
  // Сами разделы. Прежнее название переименованного раздела ищется тоже: «загрузки» находят «Связь». feel.tip.set — что внутри
  // раздела: раньше это была подсказка при наведении на пункт, теперь только слова для поиска (подсказка повторяла подпись)
  // Пояснение «Что показывать» перечисляет и любимые теги — человеку их нет, по ним раздел не ищется
  for (const key of visible) add(key, tabName(t, key), [key === 'shown' && !owner ? '' : safe(() => t.feel.tip.set[key]), RENAMED[key] ? t[`set_tab_${key}`] : ''].join(' ').trim());
  add('account', t.set_pass_title, t.set_pass_note);
  add('account', t.logout, t.logout_text);
  add('look', t.set_lang);
  add('look', t.set_preview, t.set_preview_hint);
  add('look', t.set_calm, t.set_calm_hint);
  add('look', safe(() => t.exit_note.setting), safe(() => t.exit_note.setting_hint));
  add('look', t.keys_title, t.keys_hint);
  add('look', t.set_hints, t.set_hints_hint);
  add('look', t.set_stored, t.set_stored_hint);
  add('others', safe(() => t.others.name_title), safe(() => t.others.name_hint));
  add('others', safe(() => t.others.visible), safe(() => t.others.visible_hint));
  // Призраки — в «Для других», под «Меня видно другим» (раньше — в «Вид и игра»)
  add('others', t.set_ghosts, t.set_ghosts_hint);
  add('others', safe(() => t.others.share), safe(() => t.others.share_hint));
  add('others', safe(() => t.others.blocked_title), safe(() => t.others.block_add));
  add('others', safe(() => t.others.seen_title), safe(() => t.others.seen_owner));
  add('lock', safe(() => t.priv.lock), safe(() => t.priv.lock_hint));
  add('lock', safe(() => t.priv.disguise), safe(() => t.priv.disguise_hint));
  add('lock', safe(() => t.priv.away), safe(() => t.priv.away_hint));
  add('shown', t.hidden_title, t.hidden_hint);
  // «Вкус ленты» есть только вместе с «По вкусу» (framePicks.js): иначе поиск вёл бы к части, которой на странице нет
  if (FRAME_PICKS) {
    add('taste', safe(() => t.taste.remember), safe(() => t.taste.remember_hint));
    add('taste', safe(() => t.taste.erase_title), safe(() => t.taste.erase_hint));
  }
  if (owner) {
    add('shown', t.fav_title, t.fav_hint);
    // «Языки, которые я знаю» — в «Вид и игра», рядом с языком сайта
    add('look', t.kl_title, t.kl_hint);
    add('shown', t.pick_hidden_title, t.pick_hidden_hint);
    // Свои запретные темы лежат внутри «Всегда запрещено»: строка ведёт к нему и раскрывает его. Прежнее название ищется тоже
    add('shown', t.blk_always, `${t.blk_title} ${t.blk_own} ${t.blk_own_where}`);
  }
  add('backup', t.backup_download, t.set_backup_text);
  add('backup', t.restore_title, t.restore_hint);
  add('backup', safe(() => S.backup.title), safe(() => S.backup.text));
  add('backup', t.tg_backup_title, t.tg_backup_now);
  add('trash', t.trash_title, t.trash_hint);
  add('scan', safe(() => t.set_pictures.title), safe(() => t.set_pictures.hint));
  add('scan', safe(() => t.set_helpers.title), safe(() => t.set_helpers.hint));
  // Свои проигрыватели Spine и Live2D — часть «Разбора» (RigLibs.jsx)
  add('rigs', t.set_tab_rigs, safe(() => t.rig_libs.lead));
  add('sources', 'ScraperAPI', t.set_scraper_text);
  add('sources', safe(() => t.set_option.scraper_daily_limit), safe(() => t.set_option.scraper_daily_limit_hint?.(0)));
  add('translate', 'DeepL', safe(() => S.deepl.text));
  add('translate', 'Microsoft Translator', safe(() => S.microsoft.text));
  add('translate', 'Google Cloud', safe(() => S.google.text));
  add('translate', 'LibreTranslate', safe(() => S.libre.text));
  add('translate', t.set_terms_title, t.set_terms_hint);
  add('llm', safe(() => S.llm.title), safe(() => S.llm.text));
  add('llm', safe(() => t.set_llm_check.title), safe(() => t.set_llm_check.hint));
  for (const k of ['recap_llm', 'about_llm', 'people_llm', 'ask_people']) add('llm', safe(() => t.set_llm_auto[k]), safe(() => t.set_llm_auto[`${k}_hint`]));
  add('downloads', 'MyJDownloader', safe(() => S.myjd.text));
  add('downloads', safe(() => S.seedbox.title), safe(() => S.seedbox.text));
  add('downloads', safe(() => t.set_relay.title), safe(() => t.set_relay.text));
  add('downloads', safe(() => t.jd_mark.title), safe(() => t.jd_mark.hint));
  add('notify', safe(() => S.telegram.title), safe(() => S.telegram.text));
  add('notify', t.tg_what, t.tg_intro);
  add('notify', safe(() => t.set_option.disk_warn_gb), safe(() => t.set_option.disk_warn_gb_hint?.(0)));
  add('together', safe(() => t.set_together.title), safe(() => t.set_together.desc));
  add('together', safe(() => t.set_together.turn_title), safe(() => t.set_together.turn_text));
  add('jobs', t.set_sites_name, t.svc_sites_hint);
  // Заголовок «Журнал сервера» на странице спрятан: над ним заголовок части «Журнал», к нему и ведём
  add('journal', t.set_tab_journal, `${safe(() => t.set_journal.title)} ${safe(() => t.set_journal.hint)}`);
  add('about', safe(() => t.set_update.check_title), safe(() => t.set_update.check_hint));
  add('about', safe(() => t.set_updater.title), safe(() => t.set_updater.desc));
  add('about', safe(() => t.set_server.title), safe(() => t.set_server.intro));
  // «Для проверки» в «О программе» — свёрнутый блок; окно раскрывает его, когда поиск ведёт к строке внутри
  add('about', t.set_checks);
  add('about', t.set_ghosts_mine, t.set_ghosts_mine_hint);
  add('about', t.set_gallery_work, t.set_gallery_work_hint);
  add('about', safe(() => t.set_together.fps60), safe(() => t.set_together.fps60_hint));
  // Части: их названия ведут к заголовку части в разделе-хозяине. В конце: у «Корзины» и «Журнала» выше уже есть запись с подробным
  // пояснением — она и останется. «Вкуса ленты» без «По вкусу» нет (см. выше)
  for (const part of Object.keys(SETTINGS_ALIAS)) if (FRAME_PICKS || part !== 'taste') add(part, t[`set_tab_${part}`], safe(() => t.feel.tip.set[part]));
  // Одно и то же название в двух местах (раздел и строка в нём) — одной записью
  const seen = new Set();
  return L.filter((e) => { const k = `${e.sec}|${e.label}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

const norm = (s) => String(s).toLowerCase().replace(/ё/g, 'е');

// Все слова запроса должны быть в названии, пояснении или названии раздела. Совпадение в названии — выше в списке
export function searchSettings(index, query, sectionName) {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out = [];
  for (const e of index) {
    const head = norm(e.label);
    // Название части тоже: «связь telegram» и «уведомления telegram» находят одну строку
    const body = `${head} ${norm(e.words)} ${norm(sectionName(e.sec))}${e.part ? ` ${norm(sectionName(e.part))}` : ''}`;
    if (!words.every((w) => body.includes(w))) continue;
    out.push({ ...e, score: words.every((w) => head.includes(w)) ? 0 : 1 });
  }
  return out.sort((a, b) => a.score - b.score).slice(0, 40);
}

// Где в названии слово запроса: подчеркнуть его в результате
export function markRange(label, query) {
  const l = norm(label);
  for (const w of norm(query).split(/\s+/).filter(Boolean)) {
    const at = l.indexOf(w);
    if (at >= 0) return [at, at + w.length];
  }
  return null;
}
