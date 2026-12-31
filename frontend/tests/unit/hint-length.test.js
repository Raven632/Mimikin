import test from 'node:test';
import assert from 'node:assert/strict';
import ru from '../../src/locales/ru.js';
import en from '../../src/locales/en.js';
import de from '../../src/locales/de.js';

// Короткие подсказки — правило варианта B: учим в момент нужды, длинный текст на телефоне никто не читает.
// Лимиты считаем по тому, что реально показывается: подсказка кнопки (richTip) — одна строка-два, записка Coach — две строки на 390 px.
const LANGS = { ru, en, de };
const TIP_MAX = 110;
// Всплывающая подсказка кнопки — до 75 знаков
const TIP_POPUP_MAX = 75;
const COACH_MAX = 90;
const TITLE_WORDS = 5;
const NOTE_MAX = 100;

// Старые тексты, которые не входят в эту правку: ключи подсказок, длиннее лимита, пока не переписаны.
// Формат — 'язык:ключ'. Список только сокращается: новый длинный текст сюда не добавляют, а сокращают.
const EXCEPTIONS = new Set([]);

const walk = (obj, path, out) => {
  for (const [k, v] of Object.entries(obj || {})) {
    if (typeof v === 'string') out.push([`${path}${k}`, v]);
    else if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, `${path}${k}.`, out);
  }
  return out;
};

const check = (lang, name, entries, ok, what) => {
  const bad = entries.filter(([key, text]) => !ok(text) && !EXCEPTIONS.has(`${lang}:${name}${key}`));
  assert.deepEqual(bad.map(([key, text]) => `${lang}:${name}${key} (${text.length}) ${text}`), [], what);
};

for (const [lang, L] of Object.entries(LANGS)) {
  test(`${lang}: подсказки кнопок feel.tip.* не длиннее ${TIP_MAX} знаков`, () => {
    check(lang, 'feel.tip.', walk(L.feel.tip, '', []), (s) => s.length <= TIP_MAX, 'длинная подсказка');
  });

  test(`${lang}: всплывающие подсказки feel.tip.* — до ${TIP_POPUP_MAX} знаков`, () => {
    check(lang, 'feel.tip.', walk(L.feel.tip, '', []), (s) => s.length <= TIP_POPUP_MAX, 'длинная всплывающая подсказка');
  });

  test(`${lang}: записки Coach не длиннее ${COACH_MAX} знаков`, () => {
    const texts = [];
    for (const [key, v] of Object.entries(L.feel.coach || {})) {
      if (v && typeof v === 'object') texts.push([`${key}.title`, v.title || ''], [`${key}.text`, v.text || '']);
    }
    check(lang, 'feel.coach.', texts, (s) => s.length <= COACH_MAX, 'длинная записка');
  });

  test(`${lang}: заголовки пустых экранов — не больше ${TITLE_WORDS} слов`, () => {
    const keys = ['path_empty', 'choices_empty', 'shots_empty', 'shots_empty_own'];
    const entries = keys.map((k) => [k, L[k]]);
    assert.ok(entries.every(([, s]) => typeof s === 'string' && s), 'ключ пустого экрана пропал');
    check(lang, '', entries, (s) => s.trim().split(/\s+/).length <= TITLE_WORDS, 'длинный заголовок');
  });

  test(`${lang}: подсказка общих данных в истории сейвов — одно предложение, не длиннее ${NOTE_MAX} знаков`, () => {
    assert.ok(L.saves_global_hint && L.saves_config && L.saves_global, 'нет текстов настроек и общих данных');
    check(lang, '', [['saves_global_hint', L.saves_global_hint]], (s) => s.length <= NOTE_MAX && !/[.!?]\s+\S/.test(s), 'длинная подсказка');
  });
}

// «Картинки галереи готовит»: подсказка под выбором — одно предложение, не длиннее NOTE_MAX
for (const [lang, t] of Object.entries(LANGS)) {
  test(`${lang}: подсказка «Картинки галереи готовит» — одно предложение, не длиннее ${NOTE_MAX} знаков`, () => {
    assert.ok(t.set_gallery_work && t.set_gallery_work_device && t.set_gallery_work_server, 'нет текстов выбора');
    check(lang, '', [['set_gallery_work_hint', t.set_gallery_work_hint]], (s) => typeof s === 'string' && s.length <= NOTE_MAX && !/[.!?]\s+\S/.test(s), 'длинная подсказка');
  });
}

// «Сохранено на устройстве»: подсказка под строкой — одно предложение, не длиннее NOTE_MAX
for (const [lang, t] of Object.entries(LANGS)) {
  test(`${lang}: подсказка «Сохранено на устройстве» — одно предложение, не длиннее ${NOTE_MAX} знаков`, () => {
    assert.ok(t.set_stored && t.set_stored_clear && t.set_stored_failed && typeof t.set_stored_freed === 'function', 'нет текстов строки');
    check(lang, '', [['set_stored_hint', t.set_stored_hint]], (s) => typeof s === 'string' && s.length <= NOTE_MAX && !/[.!?]\s+\S/.test(s), 'длинная подсказка');
  });
}

// «Место»: непринятые архивы и копии библиотеки — у каждого раздела одно предложение, что с этим можно сделать; у копий — строка под именем
for (const [lang, t] of Object.entries(LANGS)) {
  test(`${lang}: «Место» — подписи непринятых архивов и копий короткие`, () => {
    assert.ok(t.space_failed && t.space_parts.failed && t.space_parts.backups && t.space_backups(2).includes('2'), 'нет текстов');
    check(lang, '', [['space_failed_hint', t.space_failed_hint]], (s) => typeof s === 'string' && s.includes('_inbox/_failed') && s.length <= NOTE_MAX && !/[.!?]\s+\S/.test(s), 'длинная подсказка');
    check(lang, '', [['space_backups_when', t.space_backups_when]], (s) => typeof s === 'string' && !!s && s.length <= TIP_POPUP_MAX, 'длинная строка');
  });
}

// «Для других»: подсказки под полем и переключателем — одно предложение, не длиннее NOTE_MAX; всплывающая подсказка пункта меню — до 75 знаков
for (const [lang, t] of Object.entries(LANGS)) {
  test(`${lang}: подсказки «Для других» — одно предложение, не длиннее ${NOTE_MAX} знаков`, () => {
    const O = t.others;
    const hints = [...Object.entries(O).filter(([key]) => /_hint$/.test(key)), ['set_people.add_shown_hint', t.set_people.add_shown_hint]];
    assert.ok(hints.length >= 4 && hints.every(([, s]) => typeof s === 'string' && s), 'нет подсказок «Для других»');
    check(lang, 'others.', hints, (s) => s.length <= NOTE_MAX && !/[.!?]\s+\S/.test(s), 'длинная подсказка');
  });

  test(`${lang}: подсказка пункта «Скрыть игру от других» — до 75 знаков`, () => {
    check(lang, 'others.', [['game_hide_tip', t.others.game_hide_tip]], (s) => s.length <= 75, 'длинная подсказка');
  });
}

// «Играть вместе» через интернет: причины и подсказки посредника — одно предложение, не длиннее NOTE_MAX; всплывающих тут нет
for (const [lang, t] of Object.entries(LANGS)) {
  test(`${lang}: тексты связи «Играть вместе» — одно предложение, не длиннее ${NOTE_MAX} знаков`, () => {
    const entries = [
      ...Object.entries(t.together.no_path).map(([k, v]) => [`together.no_path.${k}`, v]),
      ...Object.entries(t.together.check).map(([k, v]) => [`together.check.${k}`, v]),
      ['together.host_left', t.together.host_left],
      ...['cf_hint', 'keep_hint', 'turn_text'].map((k) => [`set_together.${k}`, t.set_together[k]]),
    ];
    assert.ok(entries.length >= 20 && entries.every(([, s]) => typeof s === 'string' && s), 'нет текстов связи');
    check(lang, '', entries, (s) => s.length <= NOTE_MAX && !/[.!?]\s+\S/.test(s), 'длинный текст');
  });
}

// «Сейчас здесь» и приглашения: подсказки под переключателем и под выбором вида — одно предложение, не длиннее NOTE_MAX; всплывающие — до 75
for (const [lang, t] of Object.entries(LANGS)) {
  test(`${lang}: подсказки «Сейчас здесь» и приглашений — одно предложение, не длиннее ${NOTE_MAX} знаков`, () => {
    const entries = [
      ['here.show_game_hint', t.here.show_game_hint],
      ['invite.kind_hint.nearby', t.invite.kind_hint.nearby],
      ['invite.kind_hint.together', t.invite.kind_hint.together],
      ['others.share_hidden', t.others.share_hidden],
    ];
    assert.ok(entries.every(([, s]) => typeof s === 'string' && s), 'нет подсказок приглашений');
    check(lang, '', entries, (s) => s.length <= NOTE_MAX && !/[.!?]\s+\S/.test(s), 'длинная подсказка');
  });

  test(`${lang}: всплывающие подсказки «Сейчас здесь» — до 75 знаков`, () => {
    check(lang, '', [['here.open_game', t.here.open_game], ['invite.online', t.invite.online], ['invite.cancel', t.invite.cancel]], (s) => s.length <= 75, 'длинная подсказка');
  });
}

// «Друзья в этой игре»: заголовок строки — до 5 слов. Записки «Обмен прогрессом» в окне игры больше нет: переключатель — в «Для других»
for (const [lang, t] of Object.entries(LANGS)) {
  test(`${lang}: заголовок «Друзья в этой игре» — до ${TITLE_WORDS} слов`, () => {
    const F = t.friends;
    assert.ok(typeof F.title === 'string' && F.title, 'нет заголовка друзей');
    check(lang, '', [['friends.title', F.title]], (s) => s.trim().split(/\s+/).length <= TITLE_WORDS, 'длинный заголовок');
  });
}

// Окно игры: итог платной кнопки и подписи новых мест — короткие. Итог «Пересказать» — одна строка до 75 знаков; «Вместе…»,
// «Действия с игрой» и «Описания» — подписи, до 5 слов
for (const [lang, t] of Object.entries(LANGS)) {
  test(`${lang}: окно игры — итог «Пересказать» до ${TIP_POPUP_MAX} знаков, подписи новых мест до ${TITLE_WORDS} слов`, () => {
    // Итог — с ценой с кнопки: и «меньше 0,1 ¢», и «около 2 ¢»
    check(lang, '', [['about_game.made', t.about_game.made(0.0004)], ['about_game.made', t.about_game.made(0.021)]], (s) => typeof s === 'string' && !!s && s.length <= TIP_POPUP_MAX && !/[.!?]\s+\S/.test(s), 'длинный итог');
    const labels = [['together_more', t.together_more], ['edit_section_tools', t.edit_section_tools], ['ai_tools_title', t.ai_tools_title]];
    check(lang, '', labels, (s) => typeof s === 'string' && !!s && s.trim().split(/\s+/).length <= TITLE_WORDS, 'длинная подпись');
  });
}

// Тихая строка окна игры на RPG Maker XP, VX или VX Ace «игра просит RTP» — до 75 знаков (с самым длинным названием движка)
for (const [lang, t] of Object.entries(LANGS)) {
  test(`${lang}: строки игры RGSS в окне игры — до ${TIP_POPUP_MAX} знаков`, () => {
    const entries = [['game_notice.rtp', t.game_notice.rtp('RPG Maker VX Ace')]];
    assert.ok(entries.every(([, s]) => typeof s === 'string' && s), 'нет строк игры RGSS');
    check(lang, '', entries, (s) => s.length <= TIP_POPUP_MAX, 'длинная строка');
  });
}

// «Настройки»: под переключателем и полем — одно предложение, цена — в нём коротко; как настроить сервер (.env, docker compose, порты) —
// в README, а в окне ссылка «Как подключить». Список — пояснения на виду у переключателей и строк «Настроек»
const SET_MAX = 120;
const SET_HINTS = ['set_preview_hint', 'set_calm_hint', 'exit_note.setting_hint', 'set_ghosts_hint', 'set_ghosts_mine_hint', 'set_hints_hint', 'keys_hint',
  'priv.lock_hint', 'priv.away_hint', 'priv.disguise_hint', 'taste.intro', 'taste.remember_hint', 'set_pictures.hint', 'set_pictures.speed_hint',
  'set_helpers.outside_hint', 'set_helpers.image_hint',
  'set_llm_auto.intro', 'set_llm_auto.recap_llm_hint', 'set_llm_auto.about_llm_hint', 'set_llm_auto.people_llm_hint',
  'set_llm_auto.people_cap_hint', 'set_llm_auto.ask_people_hint', 'set_llm_auto.ask_cap_hint', 'set_llm_check.model_hint', 'set_secret.llm.text', 'set_spend.hint',
  'set_together.fps60_hint', 'set_together.stun_hint', 'set_secret.libre.nearby', 'set_update.check_hint', 'set_journal.auto_hint',
  'bk_place_on_hint', 'bk_same_disk', 'bk_place_calm', 'bk_place_docker', 'set_updater.text', 'set_update.image_hint', 'set_secret.libre.text',
  'set_option.scraper_daily_limit_hint', 'set_option.disk_warn_gb_hint', 'set_tl_llm.text', 'logout_text', 'rig_libs.lead', 'rig_libs.pick_hint', 'rig_libs.isolation'];
const at = (t, key) => key.split('.').reduce((o, k) => (o == null ? o : o[k]), t);
for (const [lang, t] of Object.entries(LANGS)) {
  test(`${lang}: пояснения «Настроек» — одно предложение до ${SET_MAX} знаков, без .env и docker`, () => {
    const entries = SET_HINTS.map((key) => { const v = at(t, key); return [key, typeof v === 'function' ? v(10) : v]; });
    assert.deepEqual(entries.filter(([, s]) => typeof s !== 'string' || !s).map(([key]) => key), [], 'нет пояснения');
    check(lang, '', entries, (s) => s.length <= SET_MAX && !/[.!?]\s+\S/.test(s), 'длинное пояснение');
    check(lang, '', entries, (s) => !/\.env|docker|compose/i.test(s), 'серверное — в README, не в окне');
  });
}

// Плеер сцены: тихая строка до первой CG и под списком без веток — одна короткая фраза; «К картинке» — подпись кнопки до 5 слов
for (const [lang, t] of Object.entries(LANGS)) {
  test(`${lang}: тихие строки плеера сцены — одна фраза до ${TIP_POPUP_MAX} знаков`, () => {
    const entries = [['scene.cg_at', t.scene.cg_at(129)], ['scene.choice_went', t.scene.choice_went]];
    assert.ok(entries.every(([, s]) => typeof s === 'string' && s), 'нет тихих строк сцены');
    check(lang, '', entries, (s) => s.length <= TIP_POPUP_MAX && !/[.!?]\s+\S/.test(s), 'длинная строка');
    check(lang, '', [['scene.to_cg', t.scene.to_cg]], (s) => typeof s === 'string' && !!s && s.trim().split(/\s+/).length <= TITLE_WORDS, 'длинная подпись');
  });
}

// Свои проигрыватели Spine и Live2D: строка галереи «почему модель не играет» — до 75 знаков, кнопка к своим файлам — подпись до 5 слов,
// всплывающие подсказки строки файла — до 75, причины отказа — одна фраза до 75
for (const [lang, t] of Object.entries(LANGS)) {
  test(`${lang}: тексты «Spine и Live2D» — короткие строки галереи и окна`, () => {
    const L = t.rig_libs;
    const notes = [['gallery_l2d_noplayer', t.gallery_l2d_noplayer], ['gallery_l2d_isolation', t.gallery_l2d_isolation], ['rig_libs.sha_copy', L.sha_copy], ['rig_libs.remove', L.remove('pixi-spine.js')],
      ...Object.entries(L.err).map(([k, v]) => [`rig_libs.err.${k}`, typeof v === 'function' ? v(24) : v])];
    assert.ok(notes.every(([, s]) => typeof s === 'string' && s), 'нет текстов');
    check(lang, '', notes, (s) => s.length <= TIP_POPUP_MAX && !/[.!?]\s+\S/.test(s), 'длинная строка');
    check(lang, '', [['gallery_rig_upload', t.gallery_rig_upload], ['set_tab_rigs', t.set_tab_rigs], ['rig_libs.where', L.where]], (s) => typeof s === 'string' && !!s && s.trim().split(/\s+/).length <= TITLE_WORDS, 'длинная подпись');
  });
}
