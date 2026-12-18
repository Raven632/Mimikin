import test from 'node:test';
import assert from 'node:assert/strict';
import ru from '../../src/locales/ru.js';
import en from '../../src/locales/en.js';
import de from '../../src/locales/de.js';
import { SETTINGS_ALIAS, buildSettingsIndex, markRange, searchSettings, settingsOpening, tabName } from '../../src/settingsSearch.js';
import { FRAME_PICKS } from '../../src/framePicks.js';

// С 12.12.2026 разделов 13 в двух частях: «Моё» (5, их видит и человек) и «Сервер» (8). Шесть бывших разделов — части других
const OWNER = new Set(['account', 'look', 'others', 'lock', 'shown', 'people', 'backup', 'sources', 'translate', 'llm', 'scan', 'downloads', 'jobs']);
const PERSON = new Set(['account', 'look', 'others', 'lock', 'shown']);
const name = (t) => (key) => tabName(t, key);

test('поиск настроек: у каждого из 13 разделов есть своя запись на трёх языках; «Загрузки» — это «Связь», «Задачи» — «Состояние»', () => {
  for (const t of [ru, en, de]) {
    const index = buildSettingsIndex(t, OWNER);
    for (const key of OWNER) assert.ok(index.some((e) => e.sec === key && !e.part && e.label === tabName(t, key)), `${t.lang_id}: ${key}`);
    assert.equal(tabName(t, 'downloads'), t.set_tab_link);
    assert.equal(tabName(t, 'jobs'), t.set_tab_status);
    assert.ok(t.set_tab_link && t.set_tab_status && t.set_cat.mine && t.set_cat.server, t.lang_id);
  }
});

test('поиск настроек: бывшие разделы — части раздела-хозяина; их названия ведут к части, прежние названия хозяина тоже находятся', () => {
  assert.deepEqual(SETTINGS_ALIAS, { taste: 'shown', trash: 'backup', notify: 'downloads', together: 'downloads', journal: 'jobs', about: 'jobs', rigs: 'scan' });
  for (const t of [ru, en, de]) {
    const index = buildSettingsIndex(t, OWNER, true);
    for (const [part, host] of Object.entries(SETTINGS_ALIAS)) {
      // «Вкус ленты» — только вместе с «По вкусу» (framePicks.js); его отдельный тест ниже
      if (part === 'taste' && !FRAME_PICKS) continue;
      assert.ok(index.some((e) => e.sec === host && e.part === part && e.label === t[`set_tab_${part}`]), `${t.lang_id}: ${part}`);
    }
    // Ни одной записи с ключом бывшего раздела: окно не нашло бы такой вкладки
    assert.ok(index.every((e) => OWNER.has(e.sec)), t.lang_id);
  }
  const index = buildSettingsIndex(ru, OWNER, true);
  assert.equal(searchSettings(index, 'корзина', name(ru))[0].part, 'trash');
  assert.equal(searchSettings(index, 'корзина', name(ru))[0].sec, 'backup');
  // Свои проигрыватели — часть «Разбора»: «live2d» ведёт к ней
  assert.ok(searchSettings(index, 'live2d', name(ru)).some((e) => e.sec === 'scan' && e.part === 'rigs'));
  // Прежнее название раздела: «Загрузки» находят «Связь», «задачи» — «Состояние»
  assert.ok(searchSettings(index, 'загрузки', name(ru)).some((e) => e.sec === 'downloads' && e.label === ru.set_tab_link));
  assert.ok(searchSettings(index, 'задачи', name(ru)).some((e) => e.sec === 'jobs' && e.label === ru.set_tab_status));
  // Название части тоже ищется: «уведомления» находят строки Telegram, хоть слова нет ни в названии, ни в пояснении
  assert.ok(searchSettings(index, 'уведомления бот', name(ru)).every((e) => e.part === 'notify'));
  assert.ok(searchSettings(index, 'журнал', name(ru)).some((e) => e.sec === 'jobs' && e.part === 'journal'));
});

test('поиск настроек: «ухожу» ведёт в «Замок и маскировка»; слово в пояснении тоже находит; регистр и «ё» не мешают', () => {
  const index = buildSettingsIndex(ru, OWNER, true);
  const hit = searchSettings(index, 'Ухожу', name(ru));
  assert.equal(hit[0].sec, 'lock');
  assert.equal(hit[0].label, ru.priv.away);
  // «Свернули» есть только в пояснении «Прятать, когда ухожу со страницы»
  assert.ok(searchSettings(index, 'свернули', name(ru)).some((e) => e.label === ru.priv.away));
  assert.deepEqual(searchSettings(index, '   ', name(ru)), []);
  assert.deepEqual(searchSettings(index, 'zzzqq', name(ru)), []);
});

test('поиск настроек: все слова запроса должны найтись; совпадение в названии — выше совпадения в пояснении', () => {
  const index = buildSettingsIndex(ru, OWNER, true);
  assert.deepEqual(searchSettings(index, 'ухожу zzzqq', name(ru)), []);
  const hits = searchSettings(index, 'ключ', name(ru));
  const firstHint = hits.findIndex((h) => h.score === 1);
  assert.ok(hits.length > 3 && (firstHint === -1 || hits.slice(0, firstHint).every((h) => h.score === 0)));
});

test('поиск настроек: человеку (не владельцу) не находятся разделы библиотеки', () => {
  const index = buildSettingsIndex(ru, PERSON, false);
  assert.ok(index.every((e) => PERSON.has(e.sec)));
  // Любимые теги, знакомые языки, скрытое из подбора и запретное для всех рисуются только владельцу
  for (const label of [ru.fav_title, ru.kl_title, ru.pick_hidden_title, ru.blk_always]) assert.ok(!index.some((e) => e.label === label), label);
  assert.deepEqual(searchSettings(index, 'любимые теги', name(ru)), []);
  const own = buildSettingsIndex(ru, OWNER, true);
  for (const label of [ru.fav_title, ru.kl_title, ru.pick_hidden_title, ru.blk_always]) assert.ok(own.some((e) => e.label === label), label);
  // «Языки, которые я знаю» — в «Вид и игра», у языка сайта
  assert.ok(own.some((e) => e.label === ru.kl_title && e.sec === 'look'));
  // Свои запретные темы — внутри «Всегда запрещено»: «запрет» и прежнее «запретные темы» ведут к нему, «свои» — тоже
  for (const q of ['запрет', 'запретные темы', 'ваши']) assert.ok(searchSettings(own, q, name(ru)).some((e) => e.label === ru.blk_always && e.sec === 'shown'), q);
  assert.deepEqual(searchSettings(index, 'DeepL', name(ru)), []);
  // «Прятать, когда ухожу со страницы» и клавиши — его же устройство; «Для проверки» — в «О программе», только у владельца
  for (const label of [ru.priv.away, ru.keys_title]) assert.ok(index.some((e) => e.label === label), label);
  for (const label of [ru.set_checks, ru.set_ghosts_mine, ru.set_gallery_work]) assert.ok(!index.some((e) => e.label === label), label);
});

test('поиск настроек: подчёркивается первое найденное слово названия', () => {
  assert.deepEqual(markRange('Прятать, когда ухожу со страницы', 'ухож'), [15, 19]);
  assert.equal(markRange('Копии', 'ключ'), null);
});

// «Вкус ленты» живёт вместе с «По вкусу»: в этой версии строгого отбора кадров нет (framePicks.js), части в окне нет — и поиск к ней
// не ведёт. Включат отбор — этот тест напомнит вернуть проверку «запоминать» и «стереть журнал» ведут в «Вкус ленты»
test('поиск настроек: «Вкуса ленты» нет — ни «запоминать», ни «стереть журнал», ни названия части; у человека и у владельца', () => {
  assert.equal(FRAME_PICKS, false);
  for (const t of [ru, en, de]) {
    for (const [visible, owner] of [[PERSON, false], [OWNER, true]]) {
      const index = buildSettingsIndex(t, visible, owner);
      assert.deepEqual(index.filter((e) => e.part === 'taste'), [], t.lang_id);
      assert.ok(!index.some((e) => [t.taste.remember, t.taste.erase_title, t.set_tab_taste].includes(e.label)), t.lang_id);
    }
  }
  for (const [t, words] of [[ru, 'вкус ленты'], [en, 'feed taste'], [de, 'feed-geschmack']]) {
    assert.deepEqual(searchSettings(buildSettingsIndex(t, OWNER, true), words, name(t)), [], t.lang_id);
  }
});

test('поиск настроек: «призраки» ведут к переключателю призраков в «Для других» — у человека тоже, на трёх языках', () => {
  for (const [t, word] of [[ru, 'призраки'], [en, 'ghosts'], [de, 'geister']]) {
    const index = buildSettingsIndex(t, PERSON, false);
    const hit = searchSettings(index, word, name(t)).find((e) => e.label === t.set_ghosts);
    assert.ok(hit && hit.sec === 'others', t.lang_id);
    assert.ok(!index.some((e) => e.sec === 'look' && e.label === t.set_ghosts), t.lang_id);
  }
});

test('поиск настроек: «свои устройства», «60 кадров» и «картинки галереи» ведут в «О программе» (блок «Для проверки»), на трёх языках', () => {
  for (const t of [ru, en, de]) {
    const index = buildSettingsIndex(t, OWNER, true);
    // «О программе» — часть «Состояния»
    for (const label of [t.set_checks, t.set_ghosts_mine, t.set_gallery_work, t.set_together.fps60]) {
      assert.ok(index.some((e) => e.sec === 'jobs' && e.part === 'about' && e.label === label), `${t.lang_id}: ${label}`);
    }
    // Прежних мест у них нет: «Вид и игра» и «Играть вместе» — без отладочного
    assert.ok(!index.some((e) => e.part !== 'about' && [t.set_ghosts_mine, t.set_together.fps60].includes(e.label)), t.lang_id);
  }
});

test('«Всегда запрещено»: вторая строка — сколько ваших и встроенных; нет своих — только встроенные; на трёх языках', () => {
  assert.equal(ru.blk_always_sum(1, 83), 'Для всех людей: 1 ваше и 83 встроенных');
  assert.equal(ru.blk_always_sum(0, 81), 'Для всех людей: 81 встроенное');
  assert.equal(ru.blk_always_sum(3, 84), 'Для всех людей: 3 ваших и 84 встроенных');
  assert.equal(en.blk_always_sum(2, 83), 'For everyone: 2 yours and 83 built-in');
  assert.equal(de.blk_always_sum(0, 83), 'Für alle: 83 eingebaute');
  for (const t of [ru, en, de]) assert.ok(t.blk_own && t.blk_own_where && !t.blk_always_n && !t.blk_hint, t.lang_id);
});

test('окно настроек по ссылке: бывший раздел открывает раздел-хозяин и часть ({ key, n: 0 }); человеку чужой раздел — «Вид и игра»', () => {
  const own = [...PERSON];
  // TogetherView («Играть вместе» → настройки) и «Открыть в Журнале» — владелец попадает в раздел-хозяин и к своей части
  assert.deepEqual(settingsOpening('together', { owner: true, own }), { tab: 'downloads', part: { key: 'together', n: 0 } });
  assert.deepEqual(settingsOpening('journal', { owner: true, own }), { tab: 'jobs', part: { key: 'journal', n: 0 } });
  for (const [part, host] of Object.entries(SETTINGS_ALIAS)) assert.deepEqual(settingsOpening(part, { owner: true, own }), { tab: host, part: { key: part, n: 0 } }, part);
  // Обычный раздел — без части; прежнее имя «general» и вход из меню — «Вид и игра»
  assert.deepEqual(settingsOpening('llm', { owner: true, own }), { tab: 'llm', part: null });
  assert.deepEqual(settingsOpening('general', { owner: true, own }), { tab: 'look', part: null });
  assert.deepEqual(settingsOpening('list', { owner: true, own }), { tab: 'look', part: null });
  // Человек: «Вкус ленты» — часть его раздела «Что показывать»; «Играть вместе» и «Журнал» в разделах сервера — ему их не видно
  assert.deepEqual(settingsOpening('taste', { owner: false, own }), { tab: 'shown', part: { key: 'taste', n: 0 } });
  assert.deepEqual(settingsOpening('together', { owner: false, own }), { tab: 'look', part: null });
  assert.deepEqual(settingsOpening('journal', { owner: false, own }), { tab: 'look', part: null });
  assert.deepEqual(settingsOpening('others', { owner: false, own }), { tab: 'others', part: null });
});
