// Чит-меню Mimikin — для игр RPG Maker MV и MZ. Открывается пунктом «Чит-меню» в меню ⚙ (rpg-fixes.js грузит этот
// файл при первом нажатии). Панель поверх игры; разделы — по цели игрока: герои (бессмертие, лечение, уровень, опыт,
// характеристики), вещи (предметы, оружие, броня, деньги), бой (победа, сила врагов, автобой, награды, случайные бои), карта
// (скорость, сквозь стены, телепорт), сцены (открыть всё в комнате воспоминаний) и тонкая настройка (переменные и
// переключатели). Разделы — лентой значков: слева на компьютере, внизу шторки на телефоне; игра при этом уменьшается и
// остаётся видна (__rpgReserve в rpg-fixes).
// Сделано для пальца и мыши: касания и клавиши в панели до игры не доходят. Всё изменённое можно отменить («Отменить»
// рядом и «Последние изменения»). Сохраняется только то, что игра сохраняет сама (деньги, предметы, переменные); бессмертие
// живёт, пока игра открыта, а скорость, сквозь стены, случайные бои, автобой, сила врагов и множители — на эту игру
(() => {
    if (window.__rpgCheats) return;

    const TEXT = {
        ru: {
            tab_heroes: 'Герои', tab_things: 'Вещи', tab_battle: 'Бой', tab_map: 'Карта', tab_tune: 'Тонкая настройка', tab_tune_short: 'Настройка',
            sheet_toggle: 'Потянуть вверх — весь экран, вниз — закрыть', changes: 'Изменения', changes_title: 'Последние изменения', changes_back: 'Назад', changes_empty: 'Пока ничего не меняли.',
            changes_foot: 'Здесь — последние 20 изменений в этой игре. «Отменить» возвращает прежнее значение.',
            undo: 'Отменить', undone: 'отменено', other_save: 'в другом сейве', one_way: 'вернуть нельзя', one_way_hint: 'Кнопки «Отменить» нет: это уже случилось. Вернуться можно перемоткой.',
            ago_now: 'только что', ago_min: (n) => `${n} мин`, ago_hour: (n) => `${n} ч`,
            undo_scenes_ask: 'Всё, что было после этой точки, пропадёт', undo_scenes_do: 'Играть отсюда', undo_scenes_sure: 'Точно, играть отсюда', undo_place: 'Вернуться на прежнее место', clear_q: 'Стереть', undo_failed: 'Не получилось вернуть. Попробуйте ещё раз.', place_at: (x, y) => `Клетка ${x}, ${y}`, place_have: 'Это место уже запомнено', place_saved: 'Место запомнено', remember_here: 'Запомнить, где стою',
            warn_hint: 'Плагины игры, которые следят за уровнем и местом, при откате не сработают.', was: (v) => `было ${v}`, max: 'Макс', step: 'Шаг', step_all: 'Шаг для всех чисел', n_less: 'Меньше', n_more: 'Больше', num_exact: (min, max) => (max == null ? `своё число, от ${min}` : `своё число, от ${min} до ${max}`),
            num_done: 'Готово', num_edit: 'Ввести число', hint_btn: 'Подсказка',
            presets: 'Наборы', preset_story: 'Только сюжет', preset_story_sub: 'Без случайных боёв, автобой, бег быстрее', preset_easy: 'Лёгкая игра', preset_easy_sub: 'Бессмертие, опыт ×2, бои реже',
            preset_on: 'включён', preset_go: 'Включить', c_preset: (n) => `Набор «${n}»`,
            on_now: 'Включено', clear_all: 'Снять всё', off_one: 'Снять',
            act_god_all: 'Бессмертие — весь отряд', act_god_n: (n) => `Бессмертие — героев: ${n}`,
            act_enemy_half: 'Враги вдвое слабее', act_enemy_one: 'Враги: 1 HP', act_eased: 'Этот бой облегчён',
            foes: 'Враги', enemy_power: 'Сила врагов', enemy_power_hint: 'Во всех боях, пока не вернёте', enemy_words: ['как в игре', 'вдвое слабее', '1 HP'],
            rewards: 'Награда за бой', drop_hint: 'Вещи с врагов выпадают чаще', enc_how: 'Как часто нападают', enc_words: ['нет', 'реже', 'как в игре', 'чаще'],
            in_battle: (n) => `Идёт бой, врагов: ${n}`, win_hint: 'Победа — с обычной наградой. Отменить её нельзя: вернуться можно перемоткой, к точке «Перед боем».',
            scope_all: 'Весь отряд', scope_one: (n) => `Только ${n}`,
            heal_all: 'Вылечить всех', heal_hint: 'Вернёт HP и MP и снимет состояния всему отряду',
            states: 'Состояния', states_none: 'нет', exp_next: (n, lv) => `ещё ${num(n)} до ${lv}-го`,
            c_level: (n) => `Уровень — ${n}`, c_exp: (n) => `Опыт — ${n}`, c_param: (n, p) => `${p} — ${n}`, c_heal: 'Лечение отряда', c_clear: 'Состояния сняты',
            walk: 'Ходьба', speed_words: ['медленно', 'как в игре', 'быстрее', 'очень быстро'], noclip_hint: 'Герой проходит сквозь стены и людей',
            things_kind: (label, n) => `${label} ${n}`,
            title: 'Чит-меню', close: 'Закрыть', not_started: 'Откроется в игре: начните новую или загрузите сейв.', party_empty: 'В отряде пока никого.',
            god: 'Бессмертие', god_hint: 'HP, MP и TP не убывают',
            clear_states: 'Снять состояния', level: 'Уровень', level_short: 'Ур.', exp: 'Опыт', stats: 'Характеристики',
            gold: 'Деньги', params: ['Макс. HP', 'Макс. MP', 'Атака', 'Защита', 'Маг. атака', 'Маг. защита', 'Ловкость', 'Удача'],
            kind_items: 'Предметы', kind_weapons: 'Оружие', kind_armors: 'Броня', search: 'Поиск по названию или номеру',
            have: 'есть', nothing: 'Ничего не нашлось', more: (n) => `и ещё ${n} — уточните поиск`,
            kind_vars: 'Переменные', kind_switches: 'Переключатели',
            names_go: (usd) => `Подписать понятными словами${usd == null ? '' : ` — ${usd < 0.001 ? 'меньше 0,1 ¢' : `около ${(usd * 100).toLocaleString('ru', { maximumFractionDigits: usd < 0.1 ? 1 : 0 })} ¢`}`}`,
            names_more: (n, usd) => `Подписать ещё ${n}${usd == null ? '' : ` — ${usd < 0.001 ? 'меньше 0,1 ¢' : `около ${(usd * 100).toLocaleString('ru', { maximumFractionDigits: usd < 0.1 ? 1 : 0 })} ¢`}`}`,
            names_hint: (n, sec) => `Нейросеть прочтёт имена автора (${n}) и где игра их меняет и подпишет по-русски, ${sec < 60 ? 'меньше чем за минуту' : `примерно за ${Math.round(sec / 60)} мин`}. Один раз на игру: подписи увидят все, кто открывает чит-меню.`,
            names_running: (done, total) => `Подписываю: ${done} из ${total}`,
            names_why: { key: 'Нейросеть не приняла ключ', quota: 'На счёте нейросети кончились деньги', busy: 'Нейросеть не ответила — попробуйте позже', 'no-engine': 'Ключ нейросети не задан', 'no-data': 'У игры нет данных RPG Maker MV/MZ' },
            names_orig: 'В игре', names_tech: 'Служебная: её меняет сама игра', search_vars: 'Поиск: подпись, имя в игре или номер',
            g_all: 'Все', g_money: 'Деньги', g_love: 'Симпатия', g_stat: 'Параметры', g_story: 'Сюжет', g_scene: 'Сцены',
            speed: 'Скорость героя', speed_lock: 'Не сбрасывать (события её не меняют)', noclip: 'Сквозь стены',
            battle: 'Бой', win: 'Победить сразу', not_in_battle: 'Сейчас не бой',
            lose: 'Проиграть сразу', lose_hint: 'Бой кончится поражением, как его обрабатывает игра: у некоторых игр это отдельная ветка сюжета. Если бой проиграть нельзя, игра покажет «Игра окончена» — вернитесь перемоткой к точке «Перед боем», её игра ставит сама.',
            auto_battle: 'Автобой', auto_battle_hint: 'Герои сражаются сами: ход за них выбирает движок игры',
            exp_rate: 'Опыт за бой', gold_rate: 'Деньги за бой', drop_rate: 'Добыча', encounters: 'Случайные бои',
            teleport: 'Телепорт', map: 'Карта', go: 'Перенести', places: 'Запомненные места',
            only_map: 'Только на карте', done: 'Готово', map_here: 'Сейчас здесь', map_known: 'Уже были и отмеченные', map_all: 'Все карты',
            tab_scenes: 'Сцены', scenes_loading: 'Ищу сцены…', scenes_maps_failed: 'Не все карты игры прочитались — открыть сцены безопасно нельзя. Зайдите на вкладку ещё раз.',
            scenes_not_started: 'Откроется в игре: начните новую или загрузите сейв — на титульном экране открывать нечего.',
            scenes_none: 'Сцен не нашлось: у игры нет комнаты воспоминаний, которую видно отсюда. Переключатели — во вкладке «Тонкая настройка».',
            scenes_room: (rooms) => `Комната воспоминаний: ${rooms}`,
            scenes_open_all: 'Открыть все сцены', scenes_unlock: 'Открыть все', scenes_all_open: 'Всё уже открыто', scenes_safe_open: 'Безопасные открыты',
            scenes_story: (n) => `Ещё ${n} держит сюжет: их открывают сюжетные переключатели и счётчики, а от них игра сама запускает события — сцены сюжета, анимации. Прохождение может поехать; откат — момент «До открытия сцен».`,
            scenes_open_story: (n) => `Открыть ещё ${n}`, scenes_story_no_moment: 'Момент не запомнился — без отката это не открываю. Откройте «Сцены» на карте.',
            scenes_moment: 'До открытия сцен',
            scenes_no_moment: 'Момент «До открытия сцен» не запомнился — отката не будет. Лучше открыть «Сцены» на карте. Открыть всё равно — нажмите ещё раз.', scenes_open_anyway: 'Открыть без отката',
            scenes_done: 'Готово. Точка «До открытия сцен» — в перемотке. Сохранитесь — комната воспоминаний берёт открытое из сейвов.',
            scenes_done_nomoment: 'Готово, но момент не запомнился (это можно только на карте). Сохранитесь — комната берёт открытое из сейвов.',
            scenes_vars: 'Счётчики', scenes_selfs: (n) => `Событий комнаты: ${n}`, scenes_items: (n) => `Предметов: ${n}`,
            scenes_events: 'Игра откроет сама (может спросить)', scenes_plugin: 'Галерея плагина откроется целиком',
            scenes_more: (n) => `и ещё ${n}`,
            room_go: 'В комнату воспоминаний', room_go_anyway: 'Идти без отката',
            room_no_moment: 'Момент «Перед комнатой воспоминаний» не запомнился — вернуться сюда будет нечем. Идти всё равно — нажмите ещё раз.', room_searching: 'Ищу вход в комнату…', room_moment: 'Перед комнатой воспоминаний',
            room_done: 'Иду в комнату. Вернуться сюда — точка «Перед комнатой воспоминаний» в перемотке.',
            room_done_nomoment: 'Иду в комнату. Момент не запомнился — назад только своим ходом или сейвом.',
            room_none: 'Не нашёл, как попасть в комнату воспоминаний.', room_busy: 'Сейчас идёт событие — дождитесь его конца на карте.',
            scenes_all_label: 'Открыть всё (переключатель игры)', scenes_list: 'Сцены',
            tab_star: 'Отмечено', star_add: 'Отметить звёздочкой', star_del: 'Снять звёздочку', find_ph: 'Найти чит, вещь, число или карту', find_ph_short: 'Найти', find_label: 'Поиск',
            star_tip: 'Закрыли панель на этой вкладке — откроется на ней. Отметить можно что угодно — звёздочка в конце любой строки.',
            g_cheats: 'Читы', g_items: 'Вещи', g_vars: 'Переменные', g_sw: 'Переключатели', g_maps: 'Карты', num_hit: (id) => `№${id}`, num_hint: (id) => `Номер в игре: ${id}`, var_n: (id) => `Число №${id}`,
            find_title: 'Найти число с экрана', find_again: 'Начать заново', find_hint: 'Введите число, которое видите в игре: деньги, очки, симпатию. Найду, где оно лежит.',
            find_input: 'Число на экране', find_num: 'Число', find_go: 'Найти', find_left: (n) => `Подходит: ${num(n)}`,
            find_next_hint: 'Пусть число в игре изменится — поговорите, подарите, подождите. Потом введите новое или скажите, как оно изменилось.',
            find_more: 'Стало больше', find_less: 'Стало меньше', find_same: 'Не изменилось', find_diff: 'Стало другим',
            find_one: 'Осталось одно — вот оно', find_none: 'Такого числа нет среди переменных: его считает сама игра.', find_zero: 'Ноль подходит тысячам чисел. Введите число, когда оно станет другим.',
            find_bad: 'Введите число', find_gold: 'Похоже, это деньги: они во вкладке «Вещи».', find_rest: (n) => `и ещё ${num(n)}`,
            find_name: 'Подписать', find_name_ph: 'Своя подпись', find_name_ok: 'Подписано',
            freeze: 'Заморозить', unfreeze: 'Разморозить', freeze_hint: 'Игра не сможет менять это число, пока оно заморожено. Если сцена встала — снимите заморозку в «Включено».',
            act_frozen: (n) => `Заморожено: ${n}`, act_frozen_gold: 'Деньги заморожены', c_freeze: (n) => `Заморозка — ${n}`, c_unfreeze: (n) => `Разморозка — ${n}`,
            scenes_count: (before, total) => `Открыто ${before} из ${total}`, scenes_moment_note: 'Перед этим сохраню момент — можно вернуться', scenes_more_btn: 'Подробнее', scenes_less_btn: 'Скрыть подробности',
            places_empty: 'Пока нет: нажмите «Запомнить» на карте.',
        },
        en: {
            tab_heroes: 'Heroes', tab_things: 'Items', tab_battle: 'Battle', tab_map: 'Map', tab_tune: 'Fine tuning', tab_tune_short: 'Tuning',
            sheet_toggle: 'Drag up for full screen, down to close', changes: 'Changes', changes_title: 'Recent changes', changes_back: 'Back', changes_empty: 'Nothing changed yet.',
            changes_foot: 'The last 20 changes in this game. “Undo” puts the old value back.',
            undo: 'Undo', undone: 'undone', other_save: 'in another save', one_way: 'cannot be undone', one_way_hint: 'No “Undo” here: it has already happened. Go back with rewind.',
            ago_now: 'just now', ago_min: (n) => `${n} min`, ago_hour: (n) => `${n} h`,
            undo_scenes_ask: 'Everything after this point will be lost', undo_scenes_do: 'Play from here', undo_scenes_sure: 'Yes, play from here', undo_place: 'Go back to the old place', clear_q: 'Clear', undo_failed: 'Could not go back. Try again.', place_at: (x, y) => `Tile ${x}, ${y}`, place_have: 'This place is already saved', place_saved: 'Place saved', remember_here: 'Remember where I stand',
            warn_hint: 'Game plugins that watch level and place will not react to the undo.', was: (v) => `was ${v}`, max: 'Max', step: 'Step', step_all: 'Step for all numbers', n_less: 'Less', n_more: 'More', num_exact: (min, max) => (max == null ? `your own number, from ${min}` : `your own number, ${min} to ${max}`),
            num_done: 'Done', num_edit: 'Enter a number', hint_btn: 'Hint',
            presets: 'Sets', preset_story: 'Story only', preset_story_sub: 'No random battles, auto battle, faster walking', preset_easy: 'Easy mode', preset_easy_sub: 'God mode, EXP ×2, fewer battles',
            preset_on: 'on', preset_go: 'Turn on', c_preset: (n) => `Set “${n}”`,
            on_now: 'On', clear_all: 'Turn all off', off_one: 'Turn off',
            act_god_all: 'God mode — whole party', act_god_n: (n) => `God mode — heroes: ${n}`,
            act_enemy_half: 'Enemies at half strength', act_enemy_one: 'Enemies: 1 HP', act_eased: 'This battle is eased',
            foes: 'Enemies', enemy_power: 'Enemy strength', enemy_power_hint: 'In every battle until you switch it back', enemy_words: ['as in the game', 'half', '1 HP'],
            rewards: 'Battle rewards', drop_hint: 'Enemies drop items more often', enc_how: 'How often they attack', enc_words: ['none', 'fewer', 'as in the game', 'more'],
            in_battle: (n) => `In a battle, enemies: ${n}`, win_hint: 'The win comes with the usual reward. It cannot be undone: go back with rewind, to the “Before a battle” point.',
            scope_all: 'Whole party', scope_one: (n) => `Only ${n}`,
            heal_all: 'Heal everyone', heal_hint: 'Restores HP and MP and clears states for the whole party',
            states: 'States', states_none: 'none', exp_next: (n, lv) => `${num(n)} more to level ${lv}`,
            c_level: (n) => `Level — ${n}`, c_exp: (n) => `EXP — ${n}`, c_param: (n, p) => `${p} — ${n}`, c_heal: 'Party healed', c_clear: 'States cleared',
            walk: 'Walking', speed_words: ['slow', 'as in the game', 'faster', 'very fast'], noclip_hint: 'The hero walks through walls and people',
            things_kind: (label, n) => `${label} ${n}`,
            title: 'Cheat menu', close: 'Close', not_started: 'Opens in the game: start a new one or load a save.', party_empty: 'Nobody is in the party yet.',
            god: 'God mode', god_hint: 'HP, MP and TP never drop',
            clear_states: 'Clear states', level: 'Level', level_short: 'Lv.', exp: 'EXP', stats: 'Stats',
            gold: 'Gold', params: ['Max HP', 'Max MP', 'Attack', 'Defense', 'M. Attack', 'M. Defense', 'Agility', 'Luck'],
            kind_items: 'Items', kind_weapons: 'Weapons', kind_armors: 'Armor', search: 'Search by name or number',
            have: 'have', nothing: 'Nothing found', more: (n) => `and ${n} more — narrow the search`,
            kind_vars: 'Variables', kind_switches: 'Switches',
            names_go: (usd) => `Label in plain words${usd == null ? '' : ` — ${usd < 0.001 ? 'under 0.1¢' : `about ${(usd * 100).toLocaleString('en', { maximumFractionDigits: usd < 0.1 ? 1 : 0 })}¢`}`}`,
            names_more: (n, usd) => `Label ${n} more${usd == null ? '' : ` — ${usd < 0.001 ? 'under 0.1¢' : `about ${(usd * 100).toLocaleString('en', { maximumFractionDigits: usd < 0.1 ? 1 : 0 })}¢`}`}`,
            names_hint: (n, sec) => `The language model reads the author's names (${n}) and where the game changes them, and labels them in English, ${sec < 60 ? 'in under a minute' : `in about ${Math.round(sec / 60)} min`}. Once per game: everyone who opens the cheat menu sees the labels.`,
            names_running: (done, total) => `Labelling: ${done} of ${total}`,
            names_why: { key: 'The language model refused the key', quota: 'The language model account is out of money', busy: "The language model didn't answer — try later", 'no-engine': 'No language model key', 'no-data': 'The game has no RPG Maker MV/MZ data' },
            names_orig: 'In the game', names_tech: 'Internal: the game changes it itself', search_vars: 'Search: label, name in the game or number',
            g_all: 'All', g_money: 'Money', g_love: 'Affection', g_stat: 'Stats', g_story: 'Story', g_scene: 'Scenes',
            speed: 'Hero speed', speed_lock: 'Keep it (events cannot change it)', noclip: 'Walk through walls',
            battle: 'Battle', win: 'Win now', not_in_battle: 'Not in battle',
            lose: 'Lose now', lose_hint: 'The battle ends as a defeat, handled by the game itself: some games continue the story from there. If the battle cannot be lost, the game shows Game Over — go back with rewind to the “Before a battle” point, the game sets it by itself.',
            auto_battle: 'Auto battle', auto_battle_hint: 'The heroes fight on their own: the game engine picks their moves',
            exp_rate: 'EXP per battle', gold_rate: 'Gold per battle', drop_rate: 'Drops', encounters: 'Random battles',
            teleport: 'Teleport', map: 'Map', go: 'Go', places: 'Saved places',
            only_map: 'Only on the map', done: 'Done', map_here: 'You are here', map_known: 'Visited and starred', map_all: 'All maps',
            tab_scenes: 'Scenes', scenes_loading: 'Looking for scenes…', scenes_maps_failed: 'Not all of the game’s maps could be read — scenes can’t be unlocked safely. Open the tab again.',
            scenes_not_started: 'Opens in the game: start a new one or load a save — there is nothing to unlock on the title screen.',
            scenes_none: 'No scenes found: the game has no recollection room that can be seen from here. Switches are on the Fine tuning tab.',
            scenes_room: (rooms) => `Recollection room: ${rooms}`,
            scenes_open_all: 'Unlock all scenes', scenes_unlock: 'Unlock all', scenes_all_open: 'Everything is unlocked', scenes_safe_open: 'Safe ones unlocked',
            scenes_story: (n) => `${n} more are held by the story: story switches and counters open them, and those make the game start events by itself — story scenes, animations. Your playthrough may go off track; the way back is the moment “Before unlocking scenes”.`,
            scenes_open_story: (n) => `Unlock ${n} more`, scenes_story_no_moment: 'The moment was not remembered — without a way back I won’t unlock these. Open “Scenes” on the map.',
            scenes_moment: 'Before unlocking scenes',
            scenes_no_moment: 'The moment “Before unlocking scenes” was not remembered — there will be no going back. Better open “Scenes” on the map. To unlock anyway, press again.', scenes_open_anyway: 'Unlock without going back',
            scenes_done: 'Done. The point “Before unlocking scenes” is in rewind. Save the game — the recollection room reads unlocked scenes from saves.',
            scenes_done_nomoment: 'Done, but the moment was not remembered (that works only on the map). Save the game — the room reads unlocked scenes from saves.',
            scenes_vars: 'Counters', scenes_selfs: (n) => `Room events: ${n}`, scenes_items: (n) => `Items: ${n}`,
            scenes_events: 'The game unlocks it itself (it may ask)', scenes_plugin: 'The plugin gallery unlocks completely',
            scenes_more: (n) => `and ${n} more`,
            room_go: 'To the recollection room', room_go_anyway: 'Go without a way back',
            room_no_moment: 'The moment “Before the recollection room” was not remembered — there will be no way back here. To go anyway, press again.', room_searching: 'Looking for the way in…', room_moment: 'Before the recollection room',
            room_done: 'Going to the room. To come back here — the point “Before the recollection room” in rewind.',
            room_done_nomoment: 'Going to the room. The moment was not remembered — come back on your own or by a save.',
            room_none: 'Found no way into the recollection room.', room_busy: 'An event is running — wait on the map until it ends.',
            scenes_all_label: 'Unlock all (the game\'s own switch)', scenes_list: 'Scenes',
            tab_star: 'Starred', star_add: 'Add a star', star_del: 'Remove the star', find_ph: 'Find a cheat, item, number or map', find_ph_short: 'Find', find_label: 'Search',
            star_tip: 'Close the panel on this tab and it opens here next time. You can star anything — the star at the end of any row.',
            g_cheats: 'Cheats', g_items: 'Items', g_vars: 'Variables', g_sw: 'Switches', g_maps: 'Maps', num_hit: (id) => `#${id}`, num_hint: (id) => `Number in the game: ${id}`, var_n: (id) => `Number #${id}`,
            find_title: 'Find a number from the screen', find_again: 'Start over', find_hint: 'Type a number you see in the game: money, points, affection. I will find where it is kept.',
            find_input: 'Number on screen', find_num: 'Number', find_go: 'Find', find_left: (n) => `Matching: ${num(n)}`,
            find_next_hint: 'Let the number change in the game — talk, give a gift, wait. Then type the new one or say how it changed.',
            find_more: 'Went up', find_less: 'Went down', find_same: 'Did not change', find_diff: 'Changed',
            find_one: 'One left — here it is', find_none: 'No such number among the variables: the game counts it itself.', find_zero: 'Zero fits thousands of numbers. Type a number once it becomes different.',
            find_bad: 'Type a number', find_gold: 'This looks like money: it is in “Items”.', find_rest: (n) => `and ${num(n)} more`,
            find_name: 'Name it', find_name_ph: 'Your own name', find_name_ok: 'Named',
            freeze: 'Freeze', unfreeze: 'Unfreeze', freeze_hint: 'The game cannot change this number while it is frozen. If a scene gets stuck, unfreeze it under “On”.',
            act_frozen: (n) => `Frozen: ${n}`, act_frozen_gold: 'Money frozen', c_freeze: (n) => `Freeze — ${n}`, c_unfreeze: (n) => `Unfreeze — ${n}`,
            scenes_count: (before, total) => `${before} of ${total} open`, scenes_moment_note: 'I save a moment first — you can go back', scenes_more_btn: 'Details', scenes_less_btn: 'Hide details',
            places_empty: 'None yet: press “Remember” on the map.',
        },
        de: {
            tab_heroes: 'Helden', tab_things: 'Dinge', tab_battle: 'Kampf', tab_map: 'Karte', tab_tune: 'Feintuning', tab_tune_short: 'Tuning',
            sheet_toggle: 'Nach oben ziehen: ganzer Bildschirm, nach unten: schließen', changes: 'Änderungen', changes_title: 'Letzte Änderungen', changes_back: 'Zurück', changes_empty: 'Noch nichts geändert.',
            changes_foot: 'Hier die letzten 20 Änderungen in diesem Spiel. „Rückgängig“ stellt den alten Wert wieder her.',
            undo: 'Rückgängig', undone: 'rückgängig gemacht', other_save: 'in einem anderen Spielstand', one_way: 'nicht umkehrbar', one_way_hint: 'Kein „Rückgängig“: Es ist schon passiert. Zurück geht es mit dem Zurückspulen.',
            ago_now: 'gerade eben', ago_min: (n) => `${n} Min.`, ago_hour: (n) => `${n} Std.`,
            undo_scenes_ask: 'Alles nach diesem Punkt geht verloren', undo_scenes_do: 'Von hier spielen', undo_scenes_sure: 'Ja, von hier spielen', undo_place: 'Zurück an den alten Ort', clear_q: 'Löschen', undo_failed: 'Zurück ging nicht. Noch einmal versuchen.', place_at: (x, y) => `Feld ${x}, ${y}`, place_have: 'Dieser Ort ist schon gemerkt', place_saved: 'Ort gemerkt', remember_here: 'Merken, wo ich stehe',
            warn_hint: 'Plugins des Spiels, die auf Stufe und Ort achten, reagieren auf das Rückgängigmachen nicht.', was: (v) => `war ${v}`, max: 'Max', step: 'Schritt', step_all: 'Schritt für alle Zahlen', n_less: 'Weniger', n_more: 'Mehr', num_exact: (min, max) => (max == null ? `eigene Zahl, ab ${min}` : `eigene Zahl, ${min} bis ${max}`),
            num_done: 'Fertig', num_edit: 'Zahl eingeben', hint_btn: 'Hinweis',
            presets: 'Sets', preset_story: 'Nur Handlung', preset_story_sub: 'Keine Zufallskämpfe, Autokampf, schneller laufen', preset_easy: 'Leichtes Spiel', preset_easy_sub: 'Unsterblich, EP ×2, seltener Kämpfe',
            preset_on: 'an', preset_go: 'Einschalten', c_preset: (n) => `Set „${n}“`,
            on_now: 'Aktiv', clear_all: 'Alles aus', off_one: 'Ausschalten',
            act_god_all: 'Unsterblich — ganze Gruppe', act_god_n: (n) => `Unsterblich — Helden: ${n}`,
            act_enemy_half: 'Gegner halb so stark', act_enemy_one: 'Gegner: 1 HP', act_eased: 'Dieser Kampf ist erleichtert',
            foes: 'Gegner', enemy_power: 'Stärke der Gegner', enemy_power_hint: 'In jedem Kampf, bis du es zurückstellst', enemy_words: ['wie im Spiel', 'halb so stark', '1 HP'],
            rewards: 'Belohnung pro Kampf', drop_hint: 'Gegner lassen öfter Gegenstände fallen', enc_how: 'Wie oft sie angreifen', enc_words: ['nie', 'seltener', 'wie im Spiel', 'öfter'],
            in_battle: (n) => `Im Kampf, Gegner: ${n}`, win_hint: 'Der Sieg kommt mit der üblichen Belohnung. Er lässt sich nicht rückgängig machen: Mit dem Zurückspulen kommst du zum Punkt „Vor dem Kampf“ zurück.',
            scope_all: 'Ganze Gruppe', scope_one: (n) => `Nur ${n}`,
            heal_all: 'Alle heilen', heal_hint: 'Stellt HP und MP wieder her und entfernt Zustände der ganzen Gruppe',
            states: 'Zustände', states_none: 'keine', exp_next: (n, lv) => `noch ${num(n)} bis Stufe ${lv}`,
            c_level: (n) => `Stufe — ${n}`, c_exp: (n) => `EP — ${n}`, c_param: (n, p) => `${p} — ${n}`, c_heal: 'Gruppe geheilt', c_clear: 'Zustände entfernt',
            walk: 'Laufen', speed_words: ['langsam', 'wie im Spiel', 'schneller', 'sehr schnell'], noclip_hint: 'Der Held geht durch Wände und Leute',
            things_kind: (label, n) => `${label} ${n}`,
            title: 'Cheat-Menü', close: 'Schließen', not_started: 'Öffnet sich im Spiel: starte ein neues oder lade einen Spielstand.', party_empty: 'In der Gruppe ist noch niemand.',
            god: 'Unsterblich', god_hint: 'HP, MP und TP sinken nicht',
            clear_states: 'Zustände entfernen', level: 'Stufe', level_short: 'St.', exp: 'EP', stats: 'Werte',
            gold: 'Geld', params: ['Max. HP', 'Max. MP', 'Angriff', 'Verteidigung', 'Mag. Angriff', 'Mag. Abwehr', 'Agilität', 'Glück'],
            kind_items: 'Gegenstände', kind_weapons: 'Waffen', kind_armors: 'Rüstung', search: 'Nach Name oder Nummer suchen',
            have: 'hast', nothing: 'Nichts gefunden', more: (n) => `und ${n} weitere — Suche eingrenzen`,
            kind_vars: 'Variablen', kind_switches: 'Schalter',
            names_go: (usd) => `Verständlich beschriften${usd == null ? '' : ` — ${usd < 0.001 ? 'unter 0,1 ¢' : `etwa ${(usd * 100).toLocaleString('de', { maximumFractionDigits: usd < 0.1 ? 1 : 0 })} ¢`}`}`,
            names_more: (n, usd) => `Noch ${n} beschriften${usd == null ? '' : ` — ${usd < 0.001 ? 'unter 0,1 ¢' : `etwa ${(usd * 100).toLocaleString('de', { maximumFractionDigits: usd < 0.1 ? 1 : 0 })} ¢`}`}`,
            names_hint: (n, sec) => `Das Sprachmodell liest die Namen des Autors (${n}) und wo das Spiel sie ändert, und beschriftet sie auf Deutsch, ${sec < 60 ? 'in weniger als einer Minute' : `in etwa ${Math.round(sec / 60)} Min.`}. Einmal pro Spiel: Die Beschriftungen sieht jeder, der das Cheat-Menü öffnet.`,
            names_running: (done, total) => `Beschrifte: ${done} von ${total}`,
            names_why: { key: 'Das Sprachmodell lehnt den Schlüssel ab', quota: 'Auf dem Konto des Sprachmodells ist kein Geld mehr', busy: 'Das Sprachmodell antwortet nicht — später versuchen', 'no-engine': 'Kein Schlüssel für das Sprachmodell', 'no-data': 'Das Spiel hat keine RPG-Maker-MV/MZ-Daten' },
            names_orig: 'Im Spiel', names_tech: 'Intern: Das Spiel ändert sie selbst', search_vars: 'Suche: Beschriftung, Name im Spiel oder Nummer',
            g_all: 'Alle', g_money: 'Geld', g_love: 'Zuneigung', g_stat: 'Werte', g_story: 'Handlung', g_scene: 'Szenen',
            speed: 'Tempo des Helden', speed_lock: 'Beibehalten (Ereignisse ändern es nicht)', noclip: 'Durch Wände',
            battle: 'Kampf', win: 'Sofort gewinnen', not_in_battle: 'Gerade kein Kampf',
            lose: 'Sofort verlieren', lose_hint: 'Der Kampf endet mit einer Niederlage, die das Spiel selbst abwickelt: Manche Spiele führen die Handlung dann weiter. Lässt sich der Kampf nicht verlieren, zeigt das Spiel Game Over — mit dem Zurückspulen kommst du zum Punkt „Vor dem Kampf“ zurück, den das Spiel selbst setzt.',
            auto_battle: 'Autokampf', auto_battle_hint: 'Die Helden kämpfen allein: Die Spiel-Engine wählt ihre Züge',
            exp_rate: 'EP pro Kampf', gold_rate: 'Geld pro Kampf', drop_rate: 'Beute', encounters: 'Zufallskämpfe',
            teleport: 'Teleport', map: 'Karte', go: 'Los', places: 'Gemerkte Orte',
            only_map: 'Nur auf der Karte', done: 'Erledigt', map_here: 'Du bist hier', map_known: 'Besucht und markiert', map_all: 'Alle Karten',
            tab_scenes: 'Szenen', scenes_loading: 'Suche Szenen…', scenes_maps_failed: 'Nicht alle Karten des Spiels ließen sich lesen — Szenen lassen sich nicht sicher freischalten. Öffne den Tab noch einmal.',
            scenes_not_started: 'Öffnet sich im Spiel: starte ein neues oder lade einen Spielstand — auf dem Titelbildschirm gibt es nichts freizuschalten.',
            scenes_none: 'Keine Szenen gefunden: Das Spiel hat keinen Erinnerungsraum, der von hier aus sichtbar ist. Schalter gibt es im Tab „Feintuning“.',
            scenes_room: (rooms) => `Erinnerungsraum: ${rooms}`,
            scenes_open_all: 'Alle Szenen freischalten', scenes_unlock: 'Alle freischalten', scenes_all_open: 'Alles ist freigeschaltet', scenes_safe_open: 'Sichere freigeschaltet',
            scenes_story: (n) => `${n} weitere hängen an der Geschichte: Story-Schalter und Zähler schalten sie frei, und davon startet das Spiel selbst Ereignisse — Story-Szenen, Animationen. Der Spielverlauf kann durcheinandergeraten; zurück geht es mit dem Moment „Vor dem Freischalten“.`,
            scenes_open_story: (n) => `${n} weitere freischalten`, scenes_story_no_moment: 'Der Moment wurde nicht gemerkt — ohne Rückweg schalte ich das nicht frei. Öffne „Szenen“ auf der Karte.',
            scenes_moment: 'Vor dem Freischalten',
            scenes_no_moment: 'Der Moment „Vor dem Freischalten“ wurde nicht gemerkt — es gibt kein Zurück. Öffne „Szenen“ besser auf der Karte. Trotzdem freischalten — nochmal drücken.', scenes_open_anyway: 'Ohne Zurück freischalten',
            scenes_done: 'Erledigt. Der Punkt „Vor dem Freischalten“ liegt im Zurückspulen. Speichere — der Erinnerungsraum liest Freigeschaltetes aus den Spielständen.',
            scenes_done_nomoment: 'Erledigt, aber der Moment wurde nicht gemerkt (das geht nur auf der Karte). Speichere — der Raum liest Freigeschaltetes aus den Spielständen.',
            scenes_vars: 'Zähler', scenes_selfs: (n) => `Ereignisse im Raum: ${n}`, scenes_items: (n) => `Gegenstände: ${n}`,
            scenes_events: 'Das Spiel schaltet es selbst frei (fragt vielleicht)', scenes_plugin: 'Die Galerie des Plugins wird komplett freigeschaltet',
            scenes_more: (n) => `und ${n} weitere`,
            room_go: 'In den Erinnerungsraum', room_go_anyway: 'Ohne Rückweg gehen',
            room_no_moment: 'Der Moment „Vor dem Erinnerungsraum“ wurde nicht gemerkt — es gibt keinen Weg zurück hierher. Trotzdem gehen — nochmal drücken.', room_searching: 'Suche den Eingang…', room_moment: 'Vor dem Erinnerungsraum',
            room_done: 'Auf in den Raum. Zurück hierher — Punkt „Vor dem Erinnerungsraum“ im Zurückspulen.',
            room_done_nomoment: 'Auf in den Raum. Der Moment wurde nicht gemerkt — zurück nur selbst oder per Spielstand.',
            room_none: 'Keinen Weg in den Erinnerungsraum gefunden.', room_busy: 'Gerade läuft ein Ereignis — warte auf der Karte, bis es vorbei ist.',
            scenes_all_label: 'Alles freischalten (Schalter des Spiels)', scenes_list: 'Szenen',
            tab_star: 'Markiert', star_add: 'Mit Stern markieren', star_del: 'Stern entfernen', find_ph: 'Cheat, Ding, Zahl oder Karte suchen', find_ph_short: 'Suchen', find_label: 'Suche',
            star_tip: 'Schließt du das Fenster auf diesem Reiter, öffnet es sich dort wieder. Markieren kannst du alles — der Stern am Ende jeder Zeile.',
            g_cheats: 'Cheats', g_items: 'Dinge', g_vars: 'Variablen', g_sw: 'Schalter', g_maps: 'Karten', num_hit: (id) => `Nr. ${id}`, num_hint: (id) => `Nummer im Spiel: ${id}`, var_n: (id) => `Zahl Nr. ${id}`,
            find_title: 'Zahl vom Bildschirm finden', find_again: 'Neu anfangen', find_hint: 'Gib eine Zahl ein, die du im Spiel siehst: Geld, Punkte, Zuneigung. Ich finde, wo sie liegt.',
            find_input: 'Zahl auf dem Bildschirm', find_num: 'Zahl', find_go: 'Suchen', find_left: (n) => `Passend: ${num(n)}`,
            find_next_hint: 'Lass die Zahl im Spiel sich ändern — sprich, schenke, warte. Dann gib die neue ein oder sag, wie sie sich geändert hat.',
            find_more: 'Gestiegen', find_less: 'Gesunken', find_same: 'Gleich geblieben', find_diff: 'Anders geworden',
            find_one: 'Eine übrig — hier ist sie', find_none: 'Diese Zahl steckt in keiner Variablen: das Spiel zählt sie selbst.', find_zero: 'Null passt zu Tausenden Zahlen. Gib eine Zahl ein, sobald sie anders ist.',
            find_bad: 'Zahl eingeben', find_gold: 'Das sieht nach Geld aus: es steht unter „Dinge“.', find_rest: (n) => `und ${num(n)} weitere`,
            find_name: 'Benennen', find_name_ph: 'Eigener Name', find_name_ok: 'Benannt',
            freeze: 'Einfrieren', unfreeze: 'Auftauen', freeze_hint: 'Das Spiel kann diese Zahl nicht ändern, solange sie eingefroren ist. Hängt eine Szene, tau sie unter „Aktiv“ auf.',
            act_frozen: (n) => `Eingefroren: ${n}`, act_frozen_gold: 'Geld eingefroren', c_freeze: (n) => `Einfrieren — ${n}`, c_unfreeze: (n) => `Auftauen — ${n}`,
            scenes_count: (before, total) => `${before} von ${total} offen`, scenes_moment_note: 'Vorher speichere ich einen Moment — du kannst zurück', scenes_more_btn: 'Mehr', scenes_less_btn: 'Weniger anzeigen',
            places_empty: 'Noch keine: auf der Karte „Merken“ drücken.',
        },
    };
    // Язык — тот же, что у меню ⚙ (rpg-fixes): из адреса (?lang=) или выбранный в библиотеке
    const LANG = (() => {
        let lang = null;
        try { lang = new URLSearchParams(location.search).get('lang'); } catch (e) { /* без адреса */ }
        if (!TEXT[lang]) try { lang = localStorage.getItem('rpg_lang'); } catch (e) { /* без хранилища */ }
        return TEXT[lang] ? lang : 'ru';
    })();
    const T = TEXT[LANG];
    const num = (n) => Number(n).toLocaleString(LANG);

    // ------------------------------------------------------------------------------------------------------------
    // Режимы, которые держатся, пока игра открыта: бессмертие, скорость, сквозь стены, случайные бои (enc: 0 — нет, 0,5 —
    // реже, 1 — как в игре, 2 — чаще), автобой, сила врагов (enemy: 1 — как в игре, 0,5 — вдвое слабее, 'one' — 1 HP) и множители
    // боя (опыт, деньги, добыча). easyTroop — отряд врагов, чей бой облегчён (номер в Troops.json): до победы над ним, его
    // ставит только перемотка после второго поражения (rpg-fixes)
    // frozen — замороженные числа: v { номер переменной: значение } и gold (число или null). Помним на игру (как и остальное)
    const emptyFrozen = () => ({ v: {}, gold: null });
    const mode = { god: new Set(), speed: 0, lockSpeed: false, noclip: false, autoBattle: false, exp: 1, gold: 1, drop: 1, enc: 1, enemy: 1, easyTroop: 0, frozen: emptyFrozen() };
    const frozenIds = () => Object.keys(mode.frozen.v).map(Number);
    const frozenCount = () => frozenIds().length + (mode.frozen.gold !== null ? 1 : 0);
    // Какие значения можно выбрать: другие числа из хранилища (правили руками, старая версия) — как в игре
    const RATE_STEPS = { exp: [1, 2, 5], gold: [1, 2, 5], drop: [1, 2, 5], enc: [0, 0.5, 1, 2] };
    const ENEMY_STEPS = [1, 0.5, 'one'];
    const RATES = Object.keys(RATE_STEPS);
    // Облегчённый бой: максимум HP, атака и магическая атака врагов (номера параметров движка: 0, 2, 4) — вдвое
    const EASED_PARAMS = [0, 2, 4];
    const easedNow = () => !!mode.easyTroop && typeof $gameTroop !== 'undefined' && !!$gameTroop && $gameTroop._troopId === mode.easyTroop;
    // Скорость с «держать», «сквозь стены», случайные бои, автобой, сила врагов и множители — на эту игру, в браузере: раньше
    // они сбрасывались при каждом запуске (Turbo в меню ⚙ тоже запоминается на игру). Бессмертие — нет: оно у героя, а герои у
    // сейвов разные. Облегчённый бой — тоже нет: он про один бой. rpg-fixes грузит чит-меню при запуске, только если в записи
    // есть «true» (injectCheats), — у одних чисел для этого флаг rates
    const modesKey = () => `rpgCheatsModes_${(window.__RPG && window.__RPG.id) || location.pathname}`;
    // Что-то из запоминаемого не как в игре — тот же признак у флага rates и у значка на ⚙ (rpg-fixes: __rpgCheatsBadge)
    const keptOn = () => mode.lockSpeed || mode.noclip || mode.autoBattle || RATES.some((k) => mode[k] !== 1) || mode.enemy !== 1 || frozenCount() > 0;
    const saveModes = () => {
        const rates = RATES.some((k) => mode[k] !== 1) || mode.enemy !== 1 || frozenCount() > 0;
        try {
            localStorage.setItem(modesKey(), JSON.stringify({ speed: mode.lockSpeed ? mode.speed : 0, lockSpeed: mode.lockSpeed, noclip: mode.noclip,
                autoBattle: mode.autoBattle, exp: mode.exp, gold: mode.gold, drop: mode.drop, enc: mode.enc, enemy: mode.enemy, frozen: mode.frozen, rates }));
        } catch (e) { /* без хранилища — до перезапуска */ }
        // Страницы игры без значка (старый rpg-fixes из кэша) просто не получают его
        try { if (typeof window.__rpgCheatsBadge === 'function') window.__rpgCheatsBadge(keptOn()); } catch (e) { /* значок — не главное */ }
    };
    let patched = false;
    // Вернуть замороженное на место: кто-то записал мимо setValue / gainGold
    function holdFrozen() {
        const f = mode.frozen;
        if (typeof $gameVariables !== 'undefined' && $gameVariables && $gameVariables._data) {
            for (const [id, v] of Object.entries(f.v)) {
                if ($gameVariables._data[id] !== v) { $gameVariables._data[id] = v; if (typeof $gameVariables.onChange === 'function') $gameVariables.onChange(); }
            }
        }
        if (f.gold !== null && typeof $gameParty !== 'undefined' && $gameParty && $gameParty._gold !== undefined && $gameParty._gold !== f.gold) $gameParty._gold = f.gold;
    }
    function patchGame() {
        if (patched || typeof Game_BattlerBase === 'undefined') return;
        patched = true;
        const isGod = (b) => typeof Game_Actor !== 'undefined' && b instanceof Game_Actor && mode.god.has(b.actorId());
        const wrap = (proto, name, make) => { if (proto && typeof proto[name] === 'function') proto[name] = make(proto[name]); };
        // Любая потеря HP, MP и TP идёт через setHp/setMp/setTp — у бессмертного они не убывают. Перехват — у самого
        // героя (Game_Actor), поверх плагинов: они переопределяют setHp героя и зовут запомненную базовую функцию,
        // так что перехват у базового класса обошли бы
        const actor = typeof Game_Actor !== 'undefined' ? Game_Actor.prototype : null;
        wrap(actor, 'setHp', (orig) => function(v) { return orig.call(this, isGod(this) ? Math.max(v, this.mhp) : v); });
        wrap(actor, 'setMp', (orig) => function(v) { return orig.call(this, isGod(this) ? Math.max(v, this.mmp) : v); });
        wrap(actor, 'setTp', (orig) => function(v) { return orig.call(this, isGod(this) ? Math.max(v, this.maxTp()) : v); });
        // Смерть — состояние: бессмертному его не дать
        wrap(actor, 'addState', (orig) => function(id) {
            if (isGod(this) && id === this.deathStateId()) return undefined;
            return orig.apply(this, arguments);
        });
        if (typeof Game_Player !== 'undefined') {
            wrap(Game_Player.prototype, 'setMoveSpeed', (orig) => function(v) { return orig.call(this, mode.lockSpeed && mode.speed ? mode.speed : v); });
            // И после загрузки сейва: в нём своя скорость, setMoveSpeed её не трогает
            wrap(Game_Player.prototype, 'realMoveSpeed', (orig) => function() { return mode.lockSpeed && mode.speed ? mode.speed + (this.isDashing() ? 1 : 0) : orig.apply(this, arguments); });
            wrap(Game_Player.prototype, 'isThrough', (orig) => function() { return mode.noclip || orig.apply(this, arguments); });
            wrap(Game_Player.prototype, 'canEncounter', (orig) => function() { return mode.enc !== 0 && orig.apply(this, arguments); });
            // Случайные бои реже или чаще: шаг героя убавляет счётчик до боя на это значение (у движка ×2 в кустах, ×0,5 у
            // «Встреч вдвое меньше»), наш множитель — сверху
            wrap(Game_Player.prototype, 'encounterProgressValue', (orig) => function() { return orig.apply(this, arguments) * mode.enc; });
        }
        // Автобой — родной у движка: герой с ним ходит сам (makeAutoBattleActions), а когда так весь отряд, движок и не
        // ждёт ввода (canInput). Перехват — у героя, как setHp: плагины переопределяют его на Game_Actor
        wrap(actor, 'isAutoBattle', (orig) => function() { return mode.autoBattle || orig.apply(this, arguments); });
        // Награды — там, откуда их берёт движок после победы (BattleManager.makeRewards) и плагины окна наград (YEP Victory
        // Aftermath берёт их оттуда же). Добыча — вероятность: у движка ×2 даёт «Двойная добыча», наш множитель — сверху
        if (typeof Game_Troop !== 'undefined') {
            wrap(Game_Troop.prototype, 'expTotal', (orig) => function() { return Math.round(orig.apply(this, arguments) * mode.exp); });
            wrap(Game_Troop.prototype, 'goldTotal', (orig) => function() { return Math.round(orig.apply(this, arguments) * mode.gold); });
        }
        if (typeof Game_Enemy !== 'undefined') {
            wrap(Game_Enemy.prototype, 'dropItemRate', (orig) => function() { return orig.apply(this, arguments) * mode.drop; });
            // Враги вдвое слабее — во всех боях (режим «сила врагов») или в одном, облегчённом перемоткой: множитель параметра
            // врага (paramRate — в него же складываются черты врага). HP врага ставится от максимума при начале боя — уже от
            // уменьшенного
            wrap(Game_Enemy.prototype, 'paramRate', (orig) => function(paramId) {
                const rate = orig.apply(this, arguments);
                return (mode.enemy === 0.5 || easedNow()) && EASED_PARAMS.includes(paramId) ? rate * 0.5 : rate;
            });
        }
        // Заморозка чисел: запись в замороженную переменную даёт замороженное значение (условия события в том же кадре его и
        // видят), деньги не меняются (loseGold в MV и MZ зовёт gainGold(-n)). Плагины, что пишут в _data и _gold напрямую,
        // ловим каждый кадр
        if (typeof Game_Variables !== 'undefined') {
            wrap(Game_Variables.prototype, 'setValue', (orig) => function(id, value) {
                return orig.call(this, id, Object.prototype.hasOwnProperty.call(mode.frozen.v, id) ? mode.frozen.v[id] : value);
            });
        }
        if (typeof Game_Party !== 'undefined') wrap(Game_Party.prototype, 'gainGold', (orig) => function() { return mode.frozen.gold !== null ? undefined : orig.apply(this, arguments); });
        if (typeof SceneManager !== 'undefined') wrap(SceneManager, 'updateScene', (orig) => function() { holdFrozen(); return orig.apply(this, arguments); });
        // Победили облегчённый бой — дальше игра как была: следующий бой с этим же отрядом — обычный
        if (typeof BattleManager !== 'undefined') {
            // 1 HP у врагов — после того, как движок собрал отряд и поставил им полное здоровье
            wrap(BattleManager, 'startBattle', (orig) => function() {
                const out = orig.apply(this, arguments);
                if (mode.enemy === 'one') enemiesToOne();
                return out;
            });
            wrap(BattleManager, 'processVictory', (orig) => function() {
                const won = easedNow();
                try { return orig.apply(this, arguments); } finally { if (won) mode.easyTroop = 0; }
            });
        }
    }

    // Запомненные режимы — когда игра загрузила плагины (за загрузочной сценой): плагин, заменивший isThrough или
    // canEncounter без вызова прежнего, иначе снял бы наш перехват. rpg-fixes грузит чит-меню сразу, если тут что-то включено
    try {
        const saved = JSON.parse(localStorage.getItem(modesKey()) || '{}') || {};
        mode.speed = Number(saved.speed) || 0;
        mode.lockSpeed = !!saved.lockSpeed && mode.speed > 0;
        mode.noclip = !!saved.noclip;
        mode.autoBattle = !!saved.autoBattle;
        for (const k of RATES) mode[k] = saved[k] != null && RATE_STEPS[k].includes(Number(saved[k])) ? Number(saved[k]) : 1;
        // Старая запись: «без случайных боёв» отдельным флагом — теперь это enc 0. Прежняя версия писала флаг вместе с enc: 1,
        // поэтому 1 при флаге — не выбор игрока, а след старого формата
        if (saved.noEncounters && (saved.enc == null || Number(saved.enc) === 1)) mode.enc = 0;
        mode.enemy = saved.enemy === 'one' ? 'one' : ENEMY_STEPS.includes(Number(saved.enemy)) ? Number(saved.enemy) : 1;
        // Заморозка: только номера и значения, которые похожи на правду
        const fz = saved.frozen || {};
        for (const [id, v] of Object.entries(fz.v || {})) if (Number(id) > 0 && (typeof v === 'number' || typeof v === 'string')) mode.frozen.v[id] = v;
        mode.frozen.gold = typeof fz.gold === 'number' && Number.isFinite(fz.gold) ? fz.gold : null;
    } catch (e) { /* без хранилища */ }
    if (keptOn()) {
        const wait = setInterval(() => {
            const scene = typeof SceneManager !== 'undefined' && SceneManager._scene;
            if (!scene || (typeof Scene_Boot !== 'undefined' && scene instanceof Scene_Boot)) return;
            clearInterval(wait);
            patchGame();
        }, 300);
        setTimeout(() => clearInterval(wait), 120000);
    }

    const hasParty = () => typeof $gameParty !== 'undefined' && $gameParty && typeof $gameParty.members === 'function' && $gameParty.members().length > 0;
    // Вкладкам нужна начатая игра, а не отряд: бывают игры, где он пуст до первой сцены, а на титульном экране
    // отряд уже есть — это заготовка новой игры, и всё, что там поменяли, «Новая игра» и загрузка сейва выбросят
    const inGame = () => {
        if (typeof $gameSwitches === 'undefined' || !$gameSwitches || typeof SceneManager === 'undefined') return false;
        const scene = SceneManager._scene;
        return !!scene && !(typeof Scene_Title !== 'undefined' && scene instanceof Scene_Title) && !(typeof Scene_Boot !== 'undefined' && scene instanceof Scene_Boot);
    };
    // Название без кодов игры («\I[12]Зелье» → «Зелье»)
    const plain = (s) => String(s || '').replace(/\\[A-Za-z]+\[[^\]]*\]|\\[A-Za-z{}|.!<>^$]/g, '').trim();

    // Действия — отдельно от панели: их проверяют тесты (tests/server.game.test.js), без страницы
    // Конец боя проверяет сам движок (BattleManager.checkBattleEnd), но не пока игрок выбирает команды: в фазе ввода MV и MZ
    // ждут начала хода, а MV с YEP Battle Engine Core после падения всего отряда не начинает его вовсе — бой висел (проверено
    // в настоящих играх). Поэтому в фазе ввода ту же проверку зовём сами; дальше processDefeat или processVictory, сообщение
    // и выход из боя — как у игры. Посреди события отряда и сообщения не трогаем: движок и сам не кончает бой посреди них
    function battleOver() {
        if (typeof BattleManager === 'undefined' || BattleManager._phase !== 'input' || typeof BattleManager.checkBattleEnd !== 'function') return;
        if ($gameTroop.isEventRunning() || $gameMessage.isBusy() || !BattleManager.checkBattleEnd()) return;
        // Команды отряда и героя движок закрывает сам, а окно цели, умения или предмета MV оставил бы на экране
        const scene = SceneManager._scene;
        for (const name of ['_actorWindow', '_enemyWindow', '_skillWindow', '_itemWindow']) {
            const w = scene && scene[name];
            if (w && w.active && typeof w.deactivate === 'function') { w.deactivate(); w.hide(); }
        }
    }
    // Отмена: каждое действие возвращает функцию, которая вернёт прежнее. oneWay — вернуть нельзя (бой уже кончился),
    // warn — вернуть можно, но у плагинов могли сработать свои хуки (уровень, события на новом месте)
    const mark = (undo, flags) => Object.assign(undo, flags);
    const copy = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
    // Снимок героя: возвращаем полями, мимо setHp: бессмертие не дало бы опустить HP
    // parts — что именно действие меняет: hp (HP/MP/TP), states, level (уровень, опыт, навыки, прибавки), plus (прибавки).
    // Откат возвращает только эти поля: иначе отмена бессмертия стёрла бы прогресс, который герой успел набрать после него
    const ACTOR_PARTS = {
        hp: (a) => ({ hp: a._hp, mp: a._mp, tp: a._tp }),
        states: (a) => ({ states: copy(a._states), turns: copy(a._stateTurns), steps: copy(a._stateSteps) }),
        level: (a) => ({ level: a._level, exp: copy(a._exp), skills: copy(a._skills), plus: copy(a._paramPlus), hp: a._hp, mp: a._mp, tp: a._tp }),
        plus: (a) => ({ plus: copy(a._paramPlus), hp: a._hp, mp: a._mp, tp: a._tp }),
    };
    const snapActor = (a, parts = ['hp', 'states', 'level']) => Object.assign({ a }, ...parts.map((p) => ACTOR_PARTS[p](a)));
    const restoreActor = (s) => {
        const a = s.a;
        for (const [k, v] of [['_hp', s.hp], ['_mp', s.mp], ['_tp', s.tp], ['_level', s.level], ['_exp', copy(s.exp)], ['_skills', copy(s.skills)], ['_paramPlus', copy(s.plus)],
            ['_states', copy(s.states)], ['_stateTurns', copy(s.turns)], ['_stateSteps', copy(s.steps)]]) if (v !== undefined) a[k] = v;
        if (typeof a.refresh === 'function') a.refresh();
    };
    // Все запоминаемые режимы одним снимком (наборы и «снять всё» откатываются целиком); бессмертие — списком героев
    const snapMode = () => ({ ...mode, god: [...mode.god], frozen: copy(mode.frozen) });
    const restoreMode = (s) => {
        const { god, frozen, ...rest } = s;
        Object.assign(mode, rest);
        mode.god = new Set(god);
        mode.frozen = copy(frozen) || emptyFrozen();
        saveModes();
    };
    // Скорость героя до чита: к ней возвращает «Как в игре» и снятие скорости (в MV обычная — 4)
    let speedBase = 0;
    const playerReady = () => typeof $gamePlayer !== 'undefined' && $gamePlayer && typeof $gamePlayer.setMoveSpeed === 'function';
    const noteSpeedBase = () => { if (!mode.speed && playerReady() && typeof $gamePlayer.moveSpeed === 'function') speedBase = $gamePlayer.moveSpeed(); };
    const resetSpeed = () => { if (playerReady()) $gamePlayer.setMoveSpeed(speedBase || 4); speedBase = 0; };
    const hereNow = () => (typeof $gameMap !== 'undefined' && $gameMap && typeof $gameMap.mapId === 'function' ? $gameMap.mapId() : 0);
    // Враги — 1 HP; вернуть — HP тех, кто был жив
    function enemiesToOne() {
        const before = $gameTroop.aliveMembers().map((e) => [e, e._hp]);
        for (const e of $gameTroop.aliveMembers()) { e.setHp(1); e.refresh(); }
        return () => { for (const [e, hp] of before) { e._hp = hp; if (typeof e.refresh === 'function') e.refresh(); } };
    }
    // Врагам этого боя — пересчитать здоровье от нового максимума (refresh)
    const refreshTroop = () => {
        if (typeof $gameTroop !== 'undefined' && $gameTroop && typeof $gameTroop.members === 'function') for (const e of $gameTroop.members()) if (typeof e.refresh === 'function') e.refresh();
    };
    // Изменить режим: undo возвращает только то, что это действие поменяло. Целый снимок откатил бы и более новые изменения
    // (опыт ×5, заморозку), поэтому целиком режим возвращают только наборы и «Снять всё». Режимы — на игру, а не на сейв:
    // отметка anySave — запись не гаснет после загрузки другого сейва
    const modeChange = (fn) => {
        const before = snapMode();
        const speedBefore = typeof $gamePlayer !== 'undefined' && $gamePlayer && typeof $gamePlayer.moveSpeed === 'function' ? $gamePlayer.moveSpeed() : 0;
        fn();
        const after = snapMode();
        const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
        const keys = Object.keys(after).filter((k) => k !== 'god' && k !== 'frozen' && !same(after[k], before[k]));
        const ids = new Set([...Object.keys(before.frozen.v), ...Object.keys(after.frozen.v)]);
        const vars = [...ids].filter((id) => !same(before.frozen.v[id], after.frozen.v[id]));
        const gold = !same(before.frozen.gold, after.frozen.gold);
        return mark(() => {
            for (const k of keys) mode[k] = before[k];
            for (const id of vars) { if (id in before.frozen.v) mode.frozen.v[id] = before.frozen.v[id]; else delete mode.frozen.v[id]; }
            if (gold) mode.frozen.gold = before.frozen.gold;
            saveModes();
            if ((keys.includes('speed') || keys.includes('lockSpeed')) && typeof $gamePlayer !== 'undefined' && $gamePlayer && typeof $gamePlayer.setMoveSpeed === 'function' && speedBefore) $gamePlayer.setMoveSpeed(speedBefore);
            refreshTroop();
        }, { anySave: true });
    };
    const actions = {
        setGod(actor, on) {
            patchGame();
            const was = mode.god.has(actor.actorId());
            const s = snapActor(actor, ['hp']);
            if (on) mode.god.add(actor.actorId()); else mode.god.delete(actor.actorId());
            if (on) actor.recoverAll();
            return () => { if (was) mode.god.add(actor.actorId()); else mode.god.delete(actor.actorId()); restoreActor(s); };
        },
        isGod: (actor) => mode.god.has(actor.actorId()),
        heal() {
            const snaps = $gameParty.members().map((a) => snapActor(a, ['hp', 'states']));
            for (const a of $gameParty.members()) { a.recoverAll(); a.refresh(); }
            return () => snaps.forEach(restoreActor);
        },
        clearStates() {
            const snaps = $gameParty.members().map((a) => snapActor(a, ['states']));
            for (const a of $gameParty.members()) { a.clearStates(); a.refresh(); }
            return () => snaps.forEach(restoreActor);
        },
        level(actor, delta) {
            const s = snapActor(actor, ['level']);
            const max = typeof actor.maxLevel === 'function' ? actor.maxLevel() : 99;
            actor.changeLevel(Math.max(1, Math.min(max, actor.level + delta)), false);
            actor.refresh();
            // Плагины уровня (очки, события) при откате не сработают — вернуть можно, но не всё
            return mark(() => restoreActor(s), { warn: true });
        },
        exp(actor, amount) {
            const s = snapActor(actor, ['level']);
            actor.changeExp(Math.max(0, actor.currentExp() + amount), false);
            actor.refresh();
            return mark(() => restoreActor(s), { warn: true });
        },
        param(actor, id, delta) {
            const s = snapActor(actor, ['plus']);
            actor.addParam(id, delta);
            actor.refresh();
            return () => restoreActor(s);
        },
        gold(delta) {
            const before = typeof $gameParty.gold === 'function' ? $gameParty.gold() : null;
            // Деньги заморожены — меняем само замороженное число: gainGold у игры теперь молчит
            const to = (target) => { mode.frozen.gold = target; $gameParty._gold = target; saveModes(); };
            if (mode.frozen.gold !== null) to(Math.max(0, mode.frozen.gold + delta));
            else if (delta >= 0) $gameParty.gainGold(delta); else $gameParty.loseGold(-delta);
            // Через gainGold — как и вперёд: хуки денег у плагинов сработают и в обратную сторону
            return () => {
                if (before === null) return;
                if (mode.frozen.gold !== null) { to(before); return; }
                const d = before - $gameParty.gold(); if (d >= 0) $gameParty.gainGold(d); else $gameParty.loseGold(-d);
            };
        },
        give(item, n) {
            const before = $gameParty.numItems ? $gameParty.numItems(item) : 0;
            $gameParty.gainItem(item, n, false);
            return () => { if ($gameParty.numItems) $gameParty.gainItem(item, before - $gameParty.numItems(item), false); };
        },
        setVariable(id, value) {
            const v = typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value)) ? Number(value) : value;
            const old = $gameVariables.value(id);
            // Замороженное число правим вместе с заморозкой: setValue у игры отдаёт замороженное
            const cold = Object.prototype.hasOwnProperty.call(mode.frozen.v, id);
            const keep = cold ? mode.frozen.v[id] : undefined;
            if (cold) { mode.frozen.v[id] = v; saveModes(); }
            $gameVariables.setValue(id, v);
            return () => { if (cold && Object.prototype.hasOwnProperty.call(mode.frozen.v, id)) { mode.frozen.v[id] = keep; saveModes(); } $gameVariables.setValue(id, old === undefined ? 0 : old); };
        },
        // Заморозить число (переменную или деньги) на нынешнем значении; вернуть — отмена
        freezeVar(id, on) {
            patchGame();
            return modeChange(() => {
                if (on) { const v = $gameVariables.value(id); mode.frozen.v[id] = v === undefined ? 0 : v; } else delete mode.frozen.v[id];
                saveModes();
            });
        },
        freezeGold(on) {
            patchGame();
            return modeChange(() => { mode.frozen.gold = on ? $gameParty.gold() : null; saveModes(); });
        },
        toggleSwitch(id) {
            const old = $gameSwitches.value(id);
            $gameSwitches.setValue(id, !old);
            return () => $gameSwitches.setValue(id, old);
        },
        // Сцены (findScenes): включить переключатели, поднять счётчики, личные переключатели событий комнаты, выдать
        // предметы, запустить общие события «открыть всё» автора и «открыть всё» плагинов галерей. Поштучно не вернуть:
        // откат — загрузка точки «До открытия сцен» (вкладка «Сцены» ставит его сама)
        openScenes(plan, { plugins = true } = {}) {
            for (const sc of [...(plan.all || []), ...(plan.scenes || [])]) $gameSwitches.setValue(sc.id, true);
            for (const v of plan.vars || []) if ((Number($gameVariables.value(v.id)) || 0) < v.value) $gameVariables.setValue(v.id, v.value);
            for (const key of plan.selfs || []) $gameSelfSwitches.setValue(key.split(',').map((x, i) => (i < 2 ? Number(x) : x)), true);
            for (const it of plan.items || []) {
                const data = it.kind === 8 ? $dataItems : it.kind === 9 ? $dataWeapons : $dataArmors;
                if (data && data[it.id] && !$gameParty.hasItem(data[it.id], true)) $gameParty.gainItem(data[it.id], 1);
            }
            // Общее событие «открыть всё» автора — одно (в MV в очереди и помещается одно)
            for (const ev of (plan.events || []).slice(0, 1)) $gameTemp.reserveCommonEvent(ev.id);
            return plugins ? pluginUnlock(window) : [];
        },
        speed(v) {
            patchGame();
            noteSpeedBase();
            return modeChange(() => {
                mode.speed = v;
                if (typeof $gamePlayer !== 'undefined' && $gamePlayer) $gamePlayer.setMoveSpeed(v);
                saveModes();
            });
        },
        lockSpeed(on) { patchGame(); return modeChange(() => { mode.lockSpeed = on; saveModes(); }); },
        // Снять скорость из «Включено»: как в игре — вернуть ту, что была до чита (иначе герой так и бегал бы быстро)
        speedOff() {
            patchGame();
            return modeChange(() => { mode.lockSpeed = false; mode.speed = 0; resetSpeed(); saveModes(); });
        },
        noclip(on) { patchGame(); return modeChange(() => { mode.noclip = on; saveModes(); }); },
        // Старое имя: «без случайных боёв» — это enc 0
        noEncounters(on) { return actions.rate('enc', on ? 0 : 1); },
        // Бой: врагам — 0 HP (и падают, как от удара) или 1 HP. Победу засчитывает сам движок (battleOver). Обратно не
        // отыграть: бой кончился (вернуться — перемоткой к точке «Перед боем»)
        win() {
            for (const e of $gameTroop.aliveMembers()) {
                e.setHp(0);
                e.refresh();
                if (e.isDead() && typeof e.performCollapse === 'function') e.performCollapse();
            }
            battleOver();
            return mark(() => {}, { oneWay: true });
        },
        // Поражение — тем же путём, что победа: отряд падает, а движок сам зовёт processDefeat и по canLose решает —
        // продолжить игру или «Игра окончена». Бессмертие на миг снимаем: иначе оно не даст упасть
        lose() {
            for (const a of $gameParty.members()) {
                const god = mode.god.delete(a.actorId());
                try { a.setHp(0); a.refresh(); } finally { if (god) mode.god.add(a.actorId()); }
            }
            battleOver();
            return mark(() => {}, { oneWay: true });
        },
        enemiesToOne,
        autoBattle(on) { patchGame(); return modeChange(() => { mode.autoBattle = !!on; saveModes(); }); },
        // kind — exp, gold, drop, enc; значение — только из RATE_STEPS
        rate(kind, value) {
            patchGame();
            return modeChange(() => {
                if (RATE_STEPS[kind] && RATE_STEPS[kind].includes(value)) mode[kind] = value;
                saveModes();
            });
        },
        // Сила врагов во всех боях: 1 — как в игре, 0,5 — вдвое слабее, 'one' — 1 HP. Посреди боя действует сразу
        enemy(value) {
            patchGame();
            if (!ENEMY_STEPS.includes(value)) return () => {};
            const hp = typeof $gameTroop !== 'undefined' && $gameTroop && $gameParty.inBattle() ? $gameTroop.aliveMembers().map((e) => [e, e._hp]) : [];
            const undo = modeChange(() => { mode.enemy = value; saveModes(); });
            refreshTroop();
            if (value === 'one' && hp.length) enemiesToOne();
            const back = () => { undo(); for (const [e, h] of hp) { e._hp = h; if (typeof e.refresh === 'function') e.refresh(); } };
            return hp.length ? back : mark(back, { anySave: true });
        },
        // Облегчить бой с отрядом id (0 — вернуть как было). Из перемотки после второго проигрыша (rpg-fixes) — ещё до боя:
        // rpg-fixes загружает точку перед ним. В самом чит-меню строки для этого больше нет: там — «сила врагов»
        easeTroop(id) {
            patchGame();
            const was = mode.easyTroop;
            mode.easyTroop = Number(id) || 0;
            refreshTroop();
            return () => { mode.easyTroop = was; refreshTroop(); };
        },
        isEased: easedNow,
        teleport(mapId, x, y) {
            const back = typeof $gamePlayer.x === 'number' ? [hereNow(), $gamePlayer.x, $gamePlayer.y, $gamePlayer.direction()] : null;
            $gamePlayer.reserveTransfer(mapId, x, y, $gamePlayer.direction(), 0);
            if (typeof $gameTemp !== 'undefined' && $gameTemp.clearDestination) $gameTemp.clearDestination();
            // На новом месте могли сработать события — «вернуть» ведёт на прежнее место, но их не отменит
            return back ? mark(() => { $gamePlayer.reserveTransfer(back[0], back[1], back[2], back[3], 0); }, { warn: true, undoText: T.undo_place }) : () => {};
        },
        mode,
    };

    // ------------------------------------------------------------------------------------------------------------
    // Сцены: что открыть, чтобы в комнате воспоминаний были все сцены. Спрашиваем саму игру, а не угадываем:
    //   all    — переключатель «открыть всё», который оставил автор («回想全開放», «全開放スイッチ», «Unlock Hidden
    //            Scenes», параметр плагина вроде allUnlockSwitchId). Самое надёжное — им игра и открывает всё сама;
    //   lists  — список сцен плагина комнаты (RecollectionMode MV и MZ): у каждой сцены свой переключатель и название;
    //   комната — карта «回想部屋», «Recollection Room», «Memory Room»: событие, которое со своим переключателем
    //            запускает сцену (зовёт общее событие, переносит на карту сцены), а без него закрыто.
    // Переключатели состояния («回想中», «昼», «移動禁止», «毒状態») не трогаем: включённые, они ломают игру.
    // У большинства игр что-то из этого находится
    // «回憶室» (WILLOW GLEN), «回忆空间» (Ashen Crown), «回想の部屋» (Hollow Spire), «CG ROOM» (Brine), «Reminiscence room»,
    // «Flashback Room», «recall theater», «Screening Room» (Clockwork Vale), «recolection_hall» (опечатка, Salt Bay), «CG» (Seven Keys), «Комната воспоминаний», «Вспоминания» (Ashen Crown) — так тоже называют комнату
    const ROOM = /回想(?:部屋|室|の間|ルーム|房|屋|空間)|回想の部屋|回[憶忆](?:部屋|室|の間|房|屋|空间|空間)|recoll?ection\s*(?:room|hall)|memor(?:y|ies)\s*(?:room|hall)|hall of memor|gallery|ギャラリー|鑑賞(?:室|部屋)|\bcg\s*room\b|reminisc(?:ent|ence)\s*room|flashback\s*room|screening\s*room|^[\s★☆■◆]*flashback\s*scenes?[\s★☆■◆]*$|recall\s*theater|комнат\S*\s+вос+поминани|^[\s★☆✨️■◆]*(?:回想|recoll?ection|memory|memories|cg|в(?:ос|с)поминани[яе])[\s★☆■◆]*$/iu;
    // Карты самих сцен и служебные («回想用MAP», «回想部屋初期化», «体験版回想») — не комната
    const NOT_ROOM = /用|初期化|test|テスト|前の|trial|体験版/i;
    const ALL_WORD = /全.{0,4}(?:開放|解放|开放|解锁|开)|一括(?:開放|解放)|(?:unlock|open)\s*all|(?:all|full)\s*open|all\s*(?:scenes?|recollections?|memories)|unlock\s+.*scenes|gallery\s*unlock|回想.{0,3}(?:開放|解放|解锁)|recollection.{0,6}unlock|unlock.{0,6}recollection|全回想|回想全/i;
    // «全開放» — сцен, а не района («南门已完全开放» — открыт восточный район, это сюжет)
    const SCENE_WORD = /回想|【回】|シーン|scene|cg|ｃｇ|gallery|ギャラリー|イベント|event|エクストラ|extra|図鑑|recollection|memor|裏切り/i;
    const STATE = /禁止|不可|不能|一時|準備|初期化|フェード|スキップ|テスト|デバッグ|ワープ|移動|テレポ|体験版|封印|説明|チュートリアル|ヒント|待機|汎用|便利|表示|画面|カーソル|音量|演出|時間帯|横スク|立ち絵|操作|自動|管理|状態|カットイン|処理|曜日|天気|メニュー|開閉|切り?替え?|モード|にいる|居る|保存用|^\s*(?:昼|夜|深夜|朝|夕方|白天|晚上|夜间|day|night)\s*$/i;
    // Латиница — целыми словами, и в camelCase тоже: «unlockedModelShip2» — не «mode», «Trademore», «Demon» — не «demo»
    // и в формах «Skipping», «Debugging», «Menus»; «BGMOff», «BGMVolume» — по началу слова. «Tests» — нет: у Seven Keys
    // «u_testsPassed…» — счётчик сюжета про экзамены, а отладочный флаг пишут «Test»
    const STATE_WORDS = new Set(['skip', 'test', 'debug', 'warp', 'trial', 'demo', 'sealed', 'explanation', 'tutorial', 'hint', 'menu', 'mode', 'cutin',
        'skipping', 'skips', 'debugging', 'warping', 'hints', 'menus', 'tutorials', 'modes']);
    const latinWords = (name) => String(name || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/cut-in/gi, 'cutin')
        .toLowerCase().split(/[^a-z]+/).filter(Boolean);
    const stateWord = (w) => STATE_WORDS.has(w) || /^bgm/.test(w);
    const stripTail = (s) => String(s || '').replace(/[\s\p{P}\p{S}_]+$/u, '');
    // «【回想】港の管理人２», «回想：ベルリーヌA» — флаг сцены, хоть в названии и есть «管理»: слабые слова состояния его
    // не делают состоянием. Сильные — делают всегда: «回想：禁止», «Recollection Mode», «…中»
    const SCENE_FLAG = /^\s*(?:【(?:回想|回憶|回忆)】|(?:回想|回憶|回忆)[：:])/;
    const STRONG_STATE = /禁止|不可|不能|モード|スキップ|テスト|デバッグ|メニュー|体験版|待機/;
    const STRONG_WORDS = new Set(['mode', 'skip', 'test', 'debug', 'menu', 'trial', 'demo']);
    const isState = (name) => /中$|用$/.test(stripTail(name)) || STRONG_STATE.test(name)
        || latinWords(name).some((w) => STRONG_WORDS.has(w) || w === 'skipping' || w === 'debugging' || w === 'menus')
        || (!SCENE_FLAG.test(name) && (STATE.test(name) || latinWords(name).some(stateWord)));
    // «回想未解放» — «ещё не открыто», это не «открыть всё»
    const isAll = (name) => ALL_WORD.test(name) && !/未(?:開放|解放|解锁)|非開放|关闭|全关/.test(name) && (SCENE_WORD.test(name)
        || name.replace(ALL_WORD, '').replace(/スイッチ|switch|on|後|済|した/gi, '').replace(/[\s\p{P}\p{S}_]/gu, '').length <= 2);
    // ---- Решатель комнаты воспоминаний ----
    // Вход в сцену — событие комнаты, у которого есть страница, запускающая сцену: перенос на карту сцены, картинка,
    // ролик, бой, команда плагина — сама или через общее событие. Вход открыт, когда его страница со сценой активна
    // (условия страницы) и до запуска сцены пропускают ветвления «Если…» — в самом событии и в общих событиях, которые
    // оно зовёт. Решатель проходит закрытые входы и выставляет то, что их держит: переключатель — ВКЛ, переменную — не
    // меньше нужного, личный переключатель события комнаты, предмет. Не трогает: переключатели и переменные состояния
    // (STATE: «回想中», «昼», «移動禁止»), «выключить», «переменная = числу» (это выбор сцены или координаты возврата).
    // В новой игре открыта примерно треть входов, после решателя — почти все; поиск по одним именам переключателей
    // открывал две трети
    const SCENE_START = new Set([201, 231, 261, 301, 356, 357]);
    const OPS = [(a, b) => a === b, (a, b) => a >= b, (a, b) => a <= b, (a, b) => a > b, (a, b) => a < b, (a, b) => a !== b];
    const MAX_DEPTH = 4;
    const MAX_PATHS = 40;
    const MAX_EVERY = 400;
    // Есть ли в списке запуск сцены (сам или через общее событие). Общие события — с памятью: их зовут сотни раз
    const startMemo = new WeakMap();
    function hasSceneStart(list, ces) {
        return (list || []).some((c) => c && (SCENE_START.has(c.code) || (c.code === 117 && ceHasStart(c.parameters[0], ces))));
    }
    // Обход графа вызовов с отметкой «уже был» (циклы A → B → A); в память — только итог для того, с кого начали:
    // так ответ не зависит от порядка обхода
    function ceHasStart(id, ces) {
        if (!ces || typeof ces !== 'object') return false;
        let memo = startMemo.get(ces);
        if (!memo) { memo = new Map(); startMemo.set(ces, memo); }
        if (memo.has(id)) return memo.get(id);
        const seen = new Set();
        const visit = (cid) => {
            if (seen.has(cid)) return false;
            seen.add(cid);
            return ((ces[cid] && ces[cid].list) || []).some((c) => c && (SCENE_START.has(c.code)
                || (c.code === 117 && (memo.get(c.parameters[0]) === true || visit(c.parameters[0])))));
        };
        const v = visit(id);
        memo.set(id, v);
        return v;
    }
    // «Если…»: true / false, null — не знаем (кнопка, скрипт, таймер): такое считаем проходимым (оценка
    // оптимистичная — «откроется» бывает чуть больше, чем на деле). Метки и переходы, циклы — не разбираем
    function check111(p, st, ctx) {
        switch (p[0]) {
            case 0: return st.sw(p[1]) === (p[2] === 0);
            case 1: {
                const a = st.vr(p[1]);
                const b = p[2] === 0 ? p[3] : st.vr(p[3]);
                return OPS[p[4]] ? OPS[p[4]](Number(a) || 0, Number(b) || 0) : null;
            }
            case 2: return st.self(`${ctx.map},${ctx.ev},${p[1]}`) === (p[2] === 0);
            case 8: case 9: case 10: return st.item(p[0], p[1]);
            default: return null;
        }
    }
    // Что нужно, чтобы «Если…» пропустило (inElse — команда в «Иначе»). Выставить можно не всё: «выключить»,
    // «= числу» (выбор сцены, координаты возврата) — нельзя; тогда { impossible }
    function want111(p, inElse, ctx) {
        if (p[0] === 0) return (p[2] === 0) !== inElse ? { sw: p[1] } : { impossible: true };
        if (p[0] === 1 && p[2] === 0) {
            const op = p[4];
            // «= N» — обычно выбор сцены или координаты, такое не подгоняем. Но если в комнате переменную сравнивают
            // только с одним N («KV01 = 1» у Seven Keys) — это флаг «сцена открыта»: поднимаем до N
            const flag = op === 0 && !inElse && p[3] > 0 && ctx.flagEq && ctx.flagEq(p[1], p[3]);
            const min = flag ? p[3] : !inElse ? (op === 1 ? p[3] : op === 3 ? p[3] + 1 : null) : (op === 4 ? p[3] : op === 2 ? p[3] + 1 : null);
            return min !== null ? { vr: p[1], min } : { impossible: true };
        }
        if (p[0] === 2 && p[2] === 0 && !inElse) return { self: `${ctx.map},${ctx.ev},${p[1]}` };
        if ((p[0] === 8 || p[0] === 9 || p[0] === 10) && !inElse) return { item: [p[0], p[1]] };
        return { impossible: true };
    }
    // Условие пункта выбора в его тексте (MPP_ChoiceEX и похожие): «if(…)» — пункт скрыт, «en(…)» — серый, пока условие
    // ложно. Так закрывают сцены в меню комнаты («подкатегории»: персонаж → список его сцен, у каждой «en(s[305])»).
    // Понимаем «s[N]», «v[N]» и сравнение с числом, «!», «&&», «||», скобки, true/false; остальное (скрипт) — не знаем,
    // такой пункт считаем доступным, как непонятное «Если…»
    const GATE_TOKEN = /\s*(s\[\d+\]|v\[\d+\]|\d+|true|false|&&|\|\||[!=]==?|>=|<=|[<>!()])/y;
    const GATE_CMP = { '==': 0, '===': 0, '>=': 1, '<=': 2, '>': 3, '<': 4, '!=': 5, '!==': 5 };
    const GATE_FLIP = [0, 2, 1, 4, 3, 5];
    function parseGate(expr) {
        const toks = [];
        GATE_TOKEN.lastIndex = 0;
        while (GATE_TOKEN.lastIndex < expr.length) {
            const at = GATE_TOKEN.lastIndex;
            const m = GATE_TOKEN.exec(expr);
            if (!m) { if (/^\s*$/.test(expr.slice(at))) break; return null; }
            toks.push(m[1]);
        }
        let i = 0;
        const operand = () => {
            const t = toks[i++];
            let m;
            if (t === '(') { const n = or(); if (toks[i++] !== ')') throw new Error('gate'); return n; }
            if (t === '!') return { not: operand() };
            if ((m = /^s\[(\d+)\]$/.exec(t || ''))) return { sw: Number(m[1]) };
            if ((m = /^v\[(\d+)\]$/.exec(t || ''))) return { vr: Number(m[1]) };
            if (/^\d+$/.test(t || '')) return { num: Number(t) };
            if (t === 'true' || t === 'false') return { num: t === 'true' ? 1 : 0 };
            throw new Error('gate');
        };
        const cmp = () => {
            const a = operand();
            if (!Object.prototype.hasOwnProperty.call(GATE_CMP, toks[i] || '')) return a;
            const op = GATE_CMP[toks[i++]];
            const b = operand();
            if (a.vr !== undefined && a.op === undefined && b.num !== undefined) return { vr: a.vr, op, k: b.num };
            if (b.vr !== undefined && b.op === undefined && a.num !== undefined) return { vr: b.vr, op: GATE_FLIP[op], k: a.num };
            return { unknown: true };
        };
        const and = () => { let n = cmp(); while (toks[i] === '&&') { i++; n = { and: [n, cmp()] }; } return n; };
        const or = () => { let n = and(); while (toks[i] === '||') { i++; n = { or: [n, and()] }; } return n; };
        try { const n = or(); return i === toks.length ? n : null; } catch { return null; }
    }
    // Меню перемещения («テレポート», «ワープ», «Fast travel»): пункты закрыты, пока место не открыто, а перенос в
    // решателе — тоже «запуск сцены». Условия таких пунктов не читаем — включили бы все места (North Ridge). Читаем их
    // вообще только там, где меню сцен: в самом событии комнаты и в общем событии воспоминаний, которое оно зовёт прямо
    const TRAVEL = /テレポ|ワープ|転移|移動|ファストトラベル|ルーラ|teleport|warp|travel/i;
    // Условие только из переключателей (без переменных: «en(v[880]>=2)» — бывает выбор настройки, а не замок сцены)
    const switchGate = (n) => n.sw !== undefined || n.num !== undefined || (!!n.not && switchGate(n.not)) || (!!(n.and || n.or) && (n.and || n.or).every(switchGate));
    const gateMemo = new Map();
    function choiceGates(text) {
        const s = String(text || '');
        if (gateMemo.has(s)) return gateMemo.get(s);
        const out = [];
        const re = /\b(?:if|en)\(/g;
        let m;
        while ((m = re.exec(s))) {
            let depth = 1;
            let j = re.lastIndex;
            for (; j < s.length && depth; j++) if (s[j] === '(') depth++; else if (s[j] === ')') depth--;
            if (depth) break;
            const node = parseGate(s.slice(re.lastIndex, j - 1));
            if (node) out.push(node);
            re.lastIndex = j;
        }
        if (gateMemo.size > 5000) gateMemo.clear();
        gateMemo.set(s, out);
        return out;
    }
    // { val: true / false / null (не знаем), ways: [[требования]] — чем сделать условие истинным }
    const GATE_YES = { val: true, ways: [[]] };
    const GATE_NO = { val: false, ways: [] };
    const GATE_MAYBE = { val: null, ways: [[]] };
    function gateEval(n, st, ctx) {
        if (n.sw !== undefined) return st.sw(n.sw) ? GATE_YES : { val: false, ways: [[{ sw: n.sw }]] };
        if (n.vr !== undefined && n.op === undefined) return (Number(st.vr(n.vr)) || 0) !== 0 ? GATE_YES : { val: false, ways: [[{ vr: n.vr, min: 1 }]] };
        if (n.vr !== undefined) {
            const p = [1, n.vr, 0, n.k, n.op];
            if (check111(p, st, ctx)) return GATE_YES;
            const req = want111(p, false, ctx);
            return { val: false, ways: req.impossible ? [] : [[req]] };
        }
        if (n.num !== undefined) return n.num ? GATE_YES : GATE_NO;
        if (n.not) { const v = gateEval(n.not, st, ctx); return v.val === null ? GATE_MAYBE : v.val ? GATE_NO : GATE_YES; }
        if (n.and) {
            const [a, b] = n.and.map((x) => gateEval(x, st, ctx));
            if (a.val === false && b.val === false) return { val: false, ways: a.ways.slice(0, 4).flatMap((x) => b.ways.slice(0, 4).map((y) => [...x, ...y])) };
            if (a.val === false || b.val === false) return a.val === false ? a : b;
            return a.val === null || b.val === null ? GATE_MAYBE : GATE_YES;
        }
        if (n.or) {
            const [a, b] = n.or.map((x) => gateEval(x, st, ctx));
            if (a.val === true || b.val === true) return GATE_YES;
            if (a.val === null || b.val === null) return GATE_MAYBE;
            return { val: false, ways: [...a.ways, ...b.ways] };
        }
        return GATE_MAYBE;
    }
    // Что нужно, чтобы пункт стал доступен: [] — уже доступен (или не знаем), иначе самый короткий путь; нет пути — impossible
    function gateNeed(n, st, ctx) {
        const v = gateEval(n, st, ctx);
        if (v.val !== false) return [];
        const ways = v.ways.filter((w) => w.every((r) => !r.impossible)).sort((a, b) => a.length - b.length);
        return ways.length ? ways[0] : [{ impossible: true }];
    }
    // Пути к запуску сцены: для каждого запуска — что держит его ветвления ([] — путь открыт). Ветки выбора и
    // «Иначе» — разные пути: выставлять будем один, самый короткий. Закрытых путей — не больше MAX_PATHS (у меню на
    // десятки сцен их сотни), но открытый ищется до конца списка: найден — сразу ответ [[]]
    // every — все пути, открытые тоже (решателю: открыть каждый пункт меню), до MAX_EVERY. У пути — branch: пункт выбора
    // со своим условием в тексте, внутри которого запуск (самый вложенный), или null. Пункт без сцены внутри, после
    // которого сцена идёт общей частью («en(s[834])Глава 2» только ставит номер главы) — путь к этой сцене через него
    function scenePaths(list, st, ctx, ces, depth, every = false) {
        const out = [];
        const stack = [];
        const cap = every ? MAX_EVERY : MAX_PATHS;
        let pending = [];
        for (const cmd of list || []) {
            if (!cmd) continue;
            while (stack.length && cmd.indent <= stack[stack.length - 1].indent && !(cmd.code === 411 && cmd.indent === stack[stack.length - 1].indent)) {
                const b = stack.pop();
                if (every && b.branch && !b.emitted && b.gates.every(switchGate)) pending.push(b);
            }
            // Вышли из блока, где стояло меню, — его пункты к следующим сценам уже не относятся
            if (pending.length) pending = pending.filter((b) => cmd.indent >= b.indent);
            if (cmd.code === 411 && stack.length && stack[stack.length - 1].indent === cmd.indent) { stack[stack.length - 1].inElse = true; continue; }
            if (cmd.code === 111) { stack.push({ indent: cmd.indent, p: cmd.parameters, inElse: false }); continue; }
            // Ветка выбора: условия в тексте пункта («en(s[305])Event 03») держат её, как «Если…». Пункт без условий — не
            // рамка: ничего не держит (обход и так самый горячий у больших игр)
            if (cmd.code === 402 || cmd.code === 403) {
                const gates = cmd.code === 402 && !ctx.noGates ? choiceGates(cmd.parameters[1]) : [];
                if (gates.length) stack.push({ indent: cmd.indent, branch: cmd, gates, emitted: false });
                continue;
            }
            const viaCe = cmd.code === 117 && depth < MAX_DEPTH && ceHasStart(cmd.parameters[0], ces);
            // «Включить личный переключатель», за которым страница со сценой (stage) — тоже начало сцены
            const staged = (cmd.code === 123 && cmd.parameters[1] === 0 && ctx.stage && ctx.stage.has(cmd.parameters[0])) || ceByVar(cmd, ctx.ceVars, ces);
            // Вход из меню воспоминаний — одна привязка картинки к сцене, остальные команды меню — не он
            if (ctx.only ? cmd !== ctx.only : !SCENE_START.has(cmd.code) && !viaCe && !staged) continue;
            const reqs = [];
            let branch = null;
            for (const b of stack) {
                if (b.branch) { if (every) branch = b.branch; for (const g of b.gates) reqs.push(...gateNeed(g, st, ctx)); continue; }
                const v = check111(b.p, st, ctx);
                if (v !== null && v === b.inElse) reqs.push(want111(b.p, b.inElse, ctx));
            }
            // Внутрь общего события — все пути, только если и там пункты со своими условиями; иначе хватит одного
            const ceName = viaCe ? plain(ces[cmd.parameters[0]].name) : '';
            const quiet = viaCe && !ctx.noGates && (depth > 0 || !REC.test(ceName) || TRAVEL.test(ceName));
            const subs = viaCe ? scenePaths(ces[cmd.parameters[0]].list, st, quiet ? { ...ctx, noGates: true } : ctx, ces, depth + 1, every && depth === 0 && ceGated(cmd.parameters[0], ces)) : [[]];
            if (every) for (const b of stack) if (b.branch) b.emitted = true;
            for (const sub of subs) {
                if (!every && !reqs.length && !sub.length) return [[]];
                if (out.length >= cap) continue;
                const path = [...reqs, ...sub];
                if (every) path.branch = sub.branch || branch;
                out.push(path);
            }
            // Пункты без сцены перед этим запуском: путь — их условие и то, что держит сам запуск. Только запуск на уровне
            // самого меню, после него: сцена соседнего пункта (она глубже) — не «после меню»
            const before = pending.length ? pending.filter((b) => b.indent === cmd.indent) : pending;
            if (before.length && subs.length) {
                const sub = subs.reduce((a, b) => (b.length < a.length ? b : a));
                for (const b of before) {
                    if (out.length >= cap) break;
                    const path = [...reqs, ...sub];
                    for (const g of b.gates) path.push(...gateNeed(g, st, ctx));
                    path.branch = b.branch;
                    out.push(path);
                }
            }
            if (before.length) pending = pending.filter((b) => b.indent !== cmd.indent);
        }
        return out;
    }
    const reachable = (list, st, ctx, ces) => scenePaths(list, st, ctx, ces, 0).some((r) => r.length === 0);
    // Меню, где у пунктов свои условия в тексте: сама страница события комнаты или общее событие воспоминаний, которое она
    // зовёт прямо («回想シーンAB01» у Clockwork Vale), — каждый такой пункт своя сцена. Общее событие с другим именем — не меню
    // сцен («◆StampEvent» у Tidecaller переносит по фермам, «if(s[90])» — где уже был). Глубже — уже сама сцена: выбор в
    // её шаблоне («Вспомнить (простая версия)» у Hollow Spire) — не замок. Без таких пунктов — как всегда: один путь на вход
    const isGated = (c) => !!c && c.code === 402 && choiceGates(c.parameters[1]).length > 0;
    const gatedCeMemo = new WeakMap();
    function ceGated(id, ces) {
        if (!ces || typeof ces !== 'object') return false;
        let memo = gatedCeMemo.get(ces);
        if (!memo) { memo = new Map(); gatedCeMemo.set(ces, memo); }
        if (!memo.has(id)) memo.set(id, !!ces[id] && REC.test(plain(ces[id].name)) && !TRAVEL.test(plain(ces[id].name)) && (ces[id].list || []).some(isGated));
        return memo.get(id);
    }
    const gatedMemo = new WeakMap();
    function gatedPage(pg, ces) {
        if (!pg || typeof pg !== 'object') return false;
        const m = gatedMemo.get(pg);
        if (m && m.ces === ces) return m.v;
        const v = (pg.list || []).some((c) => isGated(c) || (!!c && c.code === 117 && ceGated(c.parameters[0], ces)));
        gatedMemo.set(pg, { ces, v });
        return v;
    }
    function pageMeets(c, st, ctx, need) {
        let ok = true;
        const no = (req) => { ok = false; if (need) need.push(req); };
        if (c.switch1Valid && !st.sw(c.switch1Id)) no({ sw: c.switch1Id });
        if (c.switch2Valid && !st.sw(c.switch2Id)) no({ sw: c.switch2Id });
        if (c.variableValid && st.vr(c.variableId) < c.variableValue) no({ vr: c.variableId, min: c.variableValue });
        if (c.selfSwitchValid && !st.self(`${ctx.map},${ctx.ev},${c.selfSwitchCh}`)) no({ self: `${ctx.map},${ctx.ev},${c.selfSwitchCh}` });
        if (c.itemValid && !st.item(8, c.itemId)) no({ item: [8, c.itemId] });
        // «Герой в отряде» не знаем — считаем выполненным (как неизвестное «Если…»); выставлять его решатель не станет
        return ok;
    }
    // Комнаты: карты с именем комнаты воспоминаний и карты, куда переносит общее событие с таким именем («回想部屋» в
    // Starfall Inn ведёт на «●Old Debug Room»)
    const ROOM_CE = /回想(?:部屋|室|の間|ルーム|房|屋)|回想の部屋|回[憶忆](?:部屋|室|空间|空間)|recoll?ection\s*room|screening\s*room|memor(?:y|ies)\s*room|ギャラリー|gallery|\bcg\s*room\b|reminisc(?:ent|ence)\s*room|flashback\s*room|комнат\S*\s+вос+поминани/iu;
    function roomMaps(infos, ces) {
        const ids = new Set((infos || []).filter((m) => m && ROOM.test(m.name || '') && !NOT_ROOM.test(m.name || '')).map((m) => m.id));
        for (const c of ces || []) {
            if (!c || !ROOM_CE.test(c.name || '') || NOT_ROOM.test(c.name || '')) continue;
            for (const cmd of c.list || []) if (cmd && cmd.code === 201 && cmd.parameters[0] === 0 && infos[cmd.parameters[1]]) ids.add(cmd.parameters[1]);
        }
        return [...ids].map((id) => infos[id]).filter(Boolean);
    }
    // Комната без «комнатного» имени («Hall of Whispers» у Tidepool, «Recollection Check» у cinder hearth, «Harbour Lane» у
    // Hollow): узнаём по устройству — на карте не меньше HUB_MIN событий, которые включают «воспоминание»: переключатель
    // или общее событие с «回想», «memory», «replay»… в имени, команду плагина про это. Только если по имени нет ни одной.
    // У настоящих комнат таких событий от 18; 8–9 — склад событий и карта концовок у Pinemoor
    const HUB_MIN = 10;
    const REC = /回想|回憶|回忆|recollect|memor|replay|回放|reminisc|思い出/i;
    function recTest(names, ces) {
        const sw = new Set();
        (names || []).forEach((n, i) => { if (n && REC.test(n)) sw.add(i); });
        const ce = new Set((ces || []).filter((c) => c && REC.test(c.name || '')).map((c) => c.id));
        return (c) => (c.code === 121 && c.parameters[2] === 0 && sw.has(c.parameters[0])) || (c.code === 117 && ce.has(c.parameters[0]))
            || ((c.code === 356 || c.code === 357) && REC.test(JSON.stringify(c.parameters)));
    }
    // Сколько событий карты начинают воспоминание (страницы «по кнопке», «касанием»)
    const hubScore = (map, isRec) => ((map && map.events) || []).filter((ev) => ev && (ev.pages || []).some((pg) => pg && (pg.trigger || 0) <= 2
        && (pg.list || []).some((c) => c && isRec(c)))).length;
    // Второй признак — «зал сцен» («among echoes» у Kestrel, «Warehouse» у GrandpasSaga, «Library» у Agent Vega,
    // «資料室» у Pine Crest): не меньше SCENE_HALL_MIN событий по нажатию запускают сцену — сами показывают картинки
    // (две и больше), ролик или зовут общее событие с картинками, — это не меньше трети событий карты, и сцен, которые
    // начинаются сами (автозапуск, касание), почти нет: на сюжетных картах их много (у Juniper Hollow в городе — 31).
    // Отладочные, тестовые, склады событий, портреты, костюмы — не залы
    const SCENE_HALL_MIN = 12;
    const NOT_HALL = /debug|デバッグ|test|テスト|倉庫|storage|立[繪绘]|dresser|ドレッサー|カスタム|custom|装備|設定|template|テンプレ/i;
    const picCount = (list) => (list || []).filter((c) => c && c.code === 231).length;
    function hallTest(ces) {
        const sceneCe = new Set((ces || []).filter((c) => c && (picCount(c.list) >= 2 || (c.list || []).some((x) => x && x.code === 261))).map((c) => c.id));
        const launches = (list) => picCount(list) >= 2 || (list || []).some((c) => c && (c.code === 261 || (c.code === 117 && sceneCe.has(c.parameters[0]))));
        return (map, name) => {
            if (NOT_HALL.test(name || '')) return 0;
            const evs = ((map && map.events) || []).filter(Boolean);
            const byButton = evs.filter((ev) => (ev.pages || []).some((pg) => pg && !pg.trigger && launches(pg.list))).length;
            const bySelf = evs.filter((ev) => (ev.pages || []).some((pg) => pg && pg.trigger >= 1 && pg.trigger <= 3 && launches(pg.list))).length;
            return byButton >= SCENE_HALL_MIN && byButton * 3 >= evs.length && bySelf <= 1 ? byButton : 0;
        };
    }
    // Комнаты игры: по имени, если в них есть входы в сцены; иначе по устройству. maps — { id: карта } целиком
    function pickRooms({ infos = [], maps = {}, names = [], vnames = [], ces = [] } = {}) {
        const named = roomMaps(infos, ces);
        return roomLive(named, maps, ces, vnames) ? named : hubRooms({ infos, maps, names, ces });
    }
    // maps — { id: карта } целиком; ответ — карты-комнаты, главная первой: сначала по «воспоминанию», нет — залы сцен
    function hubRooms({ infos = [], maps = {}, names = [], ces = [] } = {}) {
        const isRec = recTest(names, ces);
        const pick = (score) => Object.entries(maps).map(([id, m]) => [Number(id), score(m, id)]).filter(([id, n]) => n > 0 && infos[id])
            .sort((a, b) => b[1] - a[1]).map(([id]) => infos[id]);
        const rec = pick((m) => { const n = hubScore(m, isRec); return n >= HUB_MIN ? n : 0; });
        if (rec.length) return rec;
        const hall = hallTest(ces);
        return pick((m, id) => hall(m, (infos[id] || {}).name));
    }

    // Общее событие «открыть всё», которое оставил автор («回想全开», «◎回想全解放»): игра выставит всё сама. Имя — явно
    // про сцены (не «All Open Door Event»), и только у игры с комнатой или списком сцен; берём одно — первое
    const EVENT_ALL = /回想|【回】|recollect|memor|gallery|ギャラリー|シーン|scene|ｃｇ|\bcg\b/i;
    const allEvents = (ces) => (ces || []).filter((c) => c && c.list && c.list.length > 1 && isAll(plain(c.name)) && EVENT_ALL.test(plain(c.name)) && !isState(plain(c.name)))
        .slice(0, 1).map((c) => ({ id: c.id, name: plain(c.name) }));

    // Входы в сцены комнат: [{ map, ev, pages }]
    // Вход в два шага (Seven Keys, 480 входов): страница «по кнопке» спрашивает «смотреть?» и включает личный
    // переключатель A, а сцену играет страница с условием A на автозапуске. Вход — первая страница; включить A заранее —
    // значит запустить сцену сразу. stage — такие буквы: их включает одна страница, от них зависит страница со сценой
    function stagedSelfs(pages, ces) {
        const gated = new Set((pages || []).filter((pg) => pg && pg.conditions && pg.conditions.selfSwitchValid && hasSceneStart(pg.list, ces))
            .map((pg) => pg.conditions.selfSwitchCh));
        const stage = new Set();
        for (const pg of pages || []) for (const c of (pg && pg.list) || []) if (c && c.code === 123 && c.parameters[1] === 0 && gated.has(c.parameters[0])) stage.add(c.parameters[0]);
        return stage;
    }
    // Сцена по номеру: событие пишет в переменную «номер общего события для воспоминания» (amber-weir: «回想で呼ぶ
    // コモンイベント番号» = 257), а играет её общий механизм комнаты. ceVars — такие переменные (по имени)
    const CE_VAR = /コモン|common\s*event|イベント番号|\bce\s*(?:id|no|num)/i;
    const ceVarIds = (vnames) => new Set((vnames || []).map((n, i) => (n && CE_VAR.test(n) ? i : 0)).filter(Boolean));
    const ceByVar = (c, ceVars, ces) => !!(c && c.code === 122 && ceVars && ceVars.size && c.parameters[0] === c.parameters[1] && c.parameters[2] === 0
        && c.parameters[3] === 0 && ceVars.has(c.parameters[0]) && ces && ces[c.parameters[4]] && hasSceneStart(ces[c.parameters[4]].list, ces));
    const startsScene = (pg, e, ces) => !!e.only || hasSceneStart(pg.list, ces) || (pg.list || []).some((c) => ceByVar(c, e.ceVars, ces)) || (e.stage.size > 0 && (pg.list || []).some((c) => c && c.code === 123 && c.parameters[1] === 0 && e.stage.has(c.parameters[0])));
    // Страница за «готовящей» на автозапуске — не цель: включить её букву заранее значит запустить сцену сразу. «По
    // кнопке» — можно (Briar Gate, Station 2077): сцена ждёт нажатия
    const behindStage = (pg, e) => !!(pg.conditions && pg.conditions.selfSwitchValid && e.stage.has(pg.conditions.selfSwitchCh)
        && (pg.trigger === 3 || pg.trigger === 4));
    // Вход — то, что запускает игрок: страница «по кнопке» или касанием, которая начинает сцену (сама или через свою букву).
    // События только на автозапуске («ReplayCheck» при «回想準備» у Tidecaller) — механика комнаты, не сцены
    // Дверь, выход, лестница, переход между залами комнаты — не сцена: страница только переносит, и туда, где комната,
    // или событие и названо как дверь
    // Латиница — целыми словами: «Flashback 3», «Background», «Doorman» — не двери
    const EXIT = /出入口|出口|入口|戻る|帰る|扉|ドア|階段|移動|ワープ/;
    const EXIT_WORDS = new Set(['exit', 'leave', 'return', 'back', 'entrance', 'door', 'doors', 'stairs', 'warp']);
    const isLeaving = (name) => EXIT.test(name || '') || latinWords(name).some((w) => EXIT_WORDS.has(w));
    const onlyMoves = (pg, e, ces, roomIds, name) => {
        const starts = (pg.list || []).filter((c) => c && (SCENE_START.has(c.code) || (c.code === 117 && ceHasStart(c.parameters[0], ces))
            || (c.code === 123 && c.parameters[1] === 0 && e.stage.has(c.parameters[0])) || ceByVar(c, e.ceVars, ces)));
        return starts.length > 0 && starts.every((c) => c.code === 201) && (isLeaving(name) || starts.every((c) => c.parameters[0] === 0 && roomIds.has(c.parameters[1])));
    };
    function roomEntries(rooms, maps, ces, vnames) {
        const out = [];
        const ceVars = ceVarIds(vnames);
        const roomIds = new Set(rooms.map((m) => m.id));
        for (const m of rooms) {
            for (const ev of (maps[m.id] && maps[m.id].events) || []) {
                if (!ev) continue;
                const e = { map: m.id, ev: ev.id, pages: ev.pages || [], stage: stagedSelfs(ev.pages, ces), ceVars, noGates: TRAVEL.test(plain(ev.name)) };
                if (e.pages.some((pg) => pg && (pg.trigger || 0) <= 2 && startsScene(pg, e, ces) && !onlyMoves(pg, e, ces, roomIds, ev.name))) out.push(e);
            }
        }
        return out.concat(menuEntries(ces));
    }
    // Комната по имени живая, если в ней хоть что-то запускает сцену — даже автозапуск (dungeonwithknight: комната
    // открывает глоссарий CG плагина) — или есть меню воспоминаний. Иначе — пустая карта, ищем по устройству
    const roomLive = (rooms, maps, ces, vnames) => rooms.length > 0 && roomEntries(rooms, maps, ces, vnames).length > 0
        || rooms.some((m) => ((maps[m.id] && maps[m.id].events) || []).some((ev) => ev && (ev.pages || []).some((pg) => pg && hasSceneStart(pg.list, ces))));
    // Меню воспоминаний из картинок (Moon Witch: «回想戻し用» ставит картинки сцен и привязывает к каждой общее событие
    // сцены — PictureCallCommon «P_CALL_CE 10 240»): общее событие с «回想», «memory»… в имени, где не меньше трёх
    // привязок к общим событиям со сценой. Каждая привязка — вход: её держат ветвления меню перед ней
    const PIC_CALL = /(?:P_CALL_CE|ピクチャのボタン化)\s+\d+\s+(\d+)/i;
    function picCallTarget(c) {
        if (c.code === 356) { const m = PIC_CALL.exec(String(c.parameters[0])); return m ? Number(m[1]) : 0; }
        if (c.code === 357 && /PictureCallCommon/i.test(String(c.parameters[0]))) {
            const m = /"?commonEventId"?\s*[:=]\s*"?(\d+)/i.exec(JSON.stringify(c.parameters[3] || {}));
            return m ? Number(m[1]) : 0;
        }
        return 0;
    }
    const menuMemo = new WeakMap();
    // Меню: [{ ce, binds: [команда привязки] }], больше привязок — раньше
    function recMenus(ces) {
        if (!ces || typeof ces !== 'object') return [];
        if (menuMemo.has(ces)) return menuMemo.get(ces);
        const out = [];
        for (const c of ces) {
            if (!c || !REC.test(c.name || '')) continue;
            const binds = (c.list || []).filter((x) => { const t = x && picCallTarget(x); return t && ces[t] && hasSceneStart(ces[t].list, ces); });
            if (binds.length >= 3) out.push({ ce: c, binds });
        }
        out.sort((a, b) => b.binds.length - a.binds.length);
        menuMemo.set(ces, out);
        return out;
    }
    // Одна сцена — один вход, даже если её ставят несколько меню (у Moon Witch — «回想代表», «全開放)回想代表», «回想戻し用»)
    function menuEntries(ces) {
        const seen = new Set();
        const out = [];
        for (const { ce, binds } of recMenus(ces)) {
            const pages = [{ conditions: {}, trigger: 0, list: ce.list }];
            for (const only of binds) {
                const target = picCallTarget(only);
                if (seen.has(target)) continue;
                seen.add(target);
                out.push({ map: 0, ev: ce.id, pages, stage: new Set(), only });
            }
        }
        return out;
    }
    // Открыт ли вход: активная страница (старшая, чьи условия выполнены) доходит до сцены
    function entryOpen(e, st, ces) {
        const ctx = { map: e.map, ev: e.ev, stage: e.stage, only: e.only, ceVars: e.ceVars, noGates: e.noGates };
        for (let i = e.pages.length - 1; i >= 0; i--) {
            if (pageMeets(e.pages[i].conditions || {}, st, ctx)) return reachable(e.pages[i].list, st, ctx, ces);
        }
        return false;
    }

    // «Открыть всё» автора бывает только отметкой «уже открыли» («全開放した», «★全開放済み», «全開放後»): кнопка игры
    // включает её вместе с десятками переключателей сцен, а пункты комнаты смотрят на них. Одна отметка сцен не открывает,
    // а кнопка игры потом отвечает «уже всё открыто». Поэтому берём и то, что кнопка включает рядом с отметкой — в той же
    // ветке, на том же уровне вложенности, — если там не меньше BULK_MIN других переключателей. Ищем во всех картах
    // (у кого они есть) и общих событиях; ответ помним на карты игры
    const BULK_MIN = 10;
    const bulkMemo = new WeakMap();
    function bulkOn(ids, maps, ces) {
        const out = new Set();
        if (!ids.length) return out;
        const key = ids.join(',');
        const memo = bulkMemo.get(maps || bulkMemo);
        if (memo && memo.ces === ces && memo.key === key) return memo.out;
        const want = new Set(ids);
        const lists = [];
        for (const c of ces || []) if (c && c.list) lists.push(c.list);
        for (const m of Object.values(maps || {})) for (const ev of (m && m.events) || []) for (const pg of (ev && ev.pages) || []) if (pg && pg.list) lists.push(pg.list);
        for (const list of lists) {
            const open = new Map();
            const flush = (set) => { if (set.size > BULK_MIN && [...want].some((id) => set.has(id))) for (const id of set) out.add(id); };
            for (const c of list) {
                if (!c) continue;
                for (const [ind, set] of open) if (ind > c.indent) { flush(set); open.delete(ind); }
                if (c.code !== 121) continue;
                if (!open.has(c.indent)) open.set(c.indent, new Set());
                const set = open.get(c.indent);
                // «Выключить» в том же куске — кнопка его не открывает
                if (c.parameters[2] !== 0) { for (let k = c.parameters[0]; k <= c.parameters[1] && k - c.parameters[0] < 5000; k++) set.delete(k); continue; }
                for (let k = c.parameters[0]; k <= c.parameters[1] && set.size < 5000; k++) set.add(k);
            }
            for (const set of open.values()) flush(set);
        }
        if (maps && typeof maps === 'object') bulkMemo.set(maps, { ces, key, out });
        return out;
    }

    // names / vnames — $dataSystem.switches / variables; infos — $dataMapInfos; maps — { id: карта } для комнат;
    // ces — $dataCommonEvents; lists — [{ title, switchId }] плагинов; params — «открыть всё» из параметров плагинов;
    // state — нынешнее состояние игры ({ sw(id), vr(id), self(key), item(kind, id) }), без него — новая игра.
    // Ответ: что включить (all — «открыть всё» автора, scenes — сцены), какие переменные поднять (vars), личные
    // переключатели событий комнаты (selfs), предметы (items) и сколько входов комнаты открыто сейчас и откроется
    // risky — что запускает события само (riskyConds): не трогаем
    function findScenes({ names = [], vnames = [], infos = [], maps = {}, ces = [], lists = [], params = [], state = null, risky = null, roomList = null } = {}) {
        const name = (id) => plain(names[id]);
        const vname = (id) => plain(vnames[id]);
        const danger = risky || { sw: new Set(), vr: new Set(), self: new Set() };
        const valid = (id) => Number.isInteger(id) && id > 0 && id < names.length && !danger.sw.has(id);
        const all = new Map();
        for (let id = 1; id < names.length; id++) if (valid(id) && isAll(name(id)) && !isState(name(id))) all.set(id, name(id));
        for (const id of params) if (valid(id) && !isState(name(id))) all.set(id, name(id));
        const scenes = new Map();
        for (const s of lists) if (valid(s.switchId) && !all.has(s.switchId)) scenes.set(s.switchId, plain(s.title) || name(s.switchId));
        const rooms = roomList || roomMaps(infos, ces);

        const base = state || { sw: () => false, vr: () => 0, self: () => false, item: () => false };
        const now = { sw: (id) => !!base.sw(id), vr: (id) => Number(base.vr(id)) || 0, self: (key) => !!base.self(key), item: (k, id) => !!base.item(k, id) };
        const vars = new Map();
        const selfs = new Set();
        const items = new Set();
        const st = {
            sw: (id) => all.has(id) || scenes.has(id) || now.sw(id),
            vr: (id) => Math.max(vars.has(id) ? vars.get(id) : -Infinity, now.vr(id)),
            self: (key) => selfs.has(key) || now.self(key),
            item: (kind, id) => items.has(`${kind}:${id}`) || now.item(kind, id),
        };
        const entries = roomEntries(rooms, maps, ces || [], vnames);
        // С какими числами в комнате сравнивают переменные («Если переменная = N»): в событиях комнаты и в их общих событиях
        const eqVals = new Map();
        const addEq = (id, v) => { if (!eqVals.has(id)) eqVals.set(id, new Set()); eqVals.get(id).add(v); };
        const gateEq = (n) => { if (n.vr !== undefined && n.op === 0) addEq(n.vr, n.k); for (const x of n.and || n.or || []) gateEq(x); };
        // Переключатель, который где-то в условии пункта стоит с «не» («if(!s[761])»), — ход разговора: включённый, он
        // прячет свой пункт («Kiss» у Moonlit Library ждёт двух реплик, а они после выбора исчезают). Такие не включаем
        const negSw = new Set();
        const gateNeg = (n) => { if (n.not && n.not.sw !== undefined) negSw.add(n.not.sw); for (const x of n.and || n.or || []) gateNeg(x); if (n.not) gateNeg(n.not); };
        const scanEq = (list, depth) => {
            for (const c of list || []) {
                if (!c) continue;
                if (c.code === 111 && c.parameters[0] === 1 && c.parameters[2] === 0 && c.parameters[4] === 0) {
                    if (!eqVals.has(c.parameters[1])) eqVals.set(c.parameters[1], new Set());
                    eqVals.get(c.parameters[1]).add(c.parameters[3]);
                }
                if (c.code === 402) for (const g of choiceGates(c.parameters[1])) { gateEq(g); gateNeg(g); }
                if (c.code === 117 && depth < 2 && ces && ces[c.parameters[0]]) scanEq(ces[c.parameters[0]].list, depth + 1);
            }
        };
        // Со всех событий комнаты, не только со входов: выбор сцены сравнивает и в событиях без сцены
        for (const m of rooms) for (const ev of (maps[m.id] && maps[m.id].events) || []) for (const pg of (ev && ev.pages) || []) scanEq(pg && pg.list, 0);
        for (const e of entries) if (!e.map) for (const pg of e.pages || []) scanEq(pg && pg.list, 0);
        const flagEq = (id, value) => eqVals.has(id) && eqVals.get(id).size === 1 && eqVals.get(id).has(value);
        // Кнопка автора включает и сцены рядом с отметкой «уже открыли» — их тоже (bulkOn); ход разговора — нет
        for (const id of bulkOn([...all.keys()], maps, ces)) if (valid(id) && !all.has(id) && !scenes.has(id) && !isState(name(id)) && !negSw.has(id)) scenes.set(id, name(id));
        const count = (s) => entries.filter((e) => entryOpen(e, s, ces || [])).length;
        const before = count(now);
        // Состояние не трогаем, даже если в имени есть «回想»: «回想中», «回想モード» — это «идёт воспоминание»
        const okSwitch = (id) => valid(id) && !isState(name(id)) && !negSw.has(id);
        const okVar = (id) => Number.isInteger(id) && id > 0 && id < vnames.length && !isState(vname(id)) && !danger.vr.has(id);
        const doable = (req) => !req.impossible && (req.sw === undefined || okSwitch(req.sw)) && (req.vr === undefined || okVar(req.vr))
            && !(req.self && danger.self.has(req.self));
        const apply = (req) => {
            if (req.sw !== undefined) { if (st.sw(req.sw)) return false; scenes.set(req.sw, name(req.sw)); return true; }
            if (req.vr !== undefined) { if (st.vr(req.vr) >= req.min) return false; vars.set(req.vr, req.min); return true; }
            if (req.self) { if (selfs.has(req.self)) return false; selfs.add(req.self); return true; }
            if (req.item) { const k = req.item.join(':'); if (items.has(k)) return false; items.add(k); return true; }
            return false;
        };
        // По кругу, пока что-то меняется: открытое одним входом может понадобиться следующему. Для входа — один путь
        // к сцене, самый короткий из выполнимых целиком; невыполнимый (держит состояние, «= числу») не трогаем вовсе:
        // менять счётчики без толку нельзя. Меню в событии комнаты, где у пунктов свои условия («подкатегории»: персонаж →
        // список его сцен, «en(s[305])Event 03») — путь на каждый такой пункт, и у открытого входа тоже: открыт один
        // пункт — ещё не все. Прочие выборы (сюжетные вопросы на картах сцен) — как раньше, один путь на вход
        for (let round = 0; round < 8; round++) {
            let changed = false;
            for (const e of entries) {
                const open = entryOpen(e, st, ces || []);
                const gated = (pg) => !e.noGates && gatedPage(pg, ces || []);
                if (open && !e.pages.some(gated)) continue;
                const ctx = { map: e.map, ev: e.ev, stage: e.stage, only: e.only, ceVars: e.ceVars, noGates: e.noGates, flagEq };
                // Нужна старшая страница, которая запускает сцену: её условия и ветвления до сцены. Нет у неё выполнимого
                // пути — следующая ниже (вариант той же сцены). У открытого входа — только его активная страница
                for (let i = e.pages.length - 1; i >= 0; i--) {
                    const pg = e.pages[i];
                    const pageNeed = [];
                    const meets = pageMeets(pg.conditions || {}, st, ctx, pageNeed);
                    if (open && !meets) continue;
                    let found = false;
                    if (!behindStage(pg, e) && startsScene(pg, e, ces || [])) {
                        const best = new Map();
                        for (const path of scenePaths(pg.list, st, ctx, ces || [], 0, gated(pg))) {
                            const k = path.branch || null;
                            if (best.get(k) === true) continue;
                            const all = [...pageNeed, ...path];
                            if (!all.length) best.set(k, true);
                            else if (all.every(doable) && (!best.has(k) || all.length < best.get(k).length)) best.set(k, all);
                        }
                        // Вне таких пунктов у открытого входа менять нечего — как раньше
                        for (const [k, need] of best) {
                            // Путь уже открыт: у закрытого входа страницы ниже перекрыты этой — дальше не идём, как раньше
                            if (need === true) { if (!open) found = true; continue; }
                            if (open && k === null) continue;
                            found = true;
                            for (const req of need) if (apply(req)) changed = true;
                        }
                    }
                    if (open || found) break;
                }
            }
            if (!changed) break;
        }
        return {
            all: [...all].map(([id, n]) => ({ id, name: n })),
            scenes: [...scenes].map(([id, n]) => ({ id, name: n })),
            vars: [...vars].map(([id, value]) => ({ id, name: vname(id), value })),
            selfs: [...selfs],
            items: [...items].map((k) => { const [kind, id] = k.split(':').map(Number); return { kind, id }; }),
            events: rooms.length || lists.length ? allEvents(ces) : [],
            rooms: rooms.map((m) => plain(m.name)),
            count: { before, after: count(st), total: entries.length },
            // Какие входы так и остались закрытыми — для разбора («карта/событие»)
            closed: entries.filter((e) => !entryOpen(e, st, ces || [])).map((e) => `${e.map}/${e.ev}`),
        };
    }

    // Открыть сцены и не запустить игру саму: переключатели сцен бывают и условиями страниц «автозапуск» и «параллельно»
    // на других картах или запуском общих событий. У Clockwork Vale 2 это сюжетные «BadEnd», «母の尋問4» (21 автозапуск
    // по дому и городу), у Ember & Frost — «Pia Animated» (38 параллельных анимаций); по всей библиотеке старый план
    // включал 1108 таких страниц. Что именно план включит — видно, только посчитав: страница становится активной, если
    // её условия выполнены, а у старших — нет. Каждое такое условие запрещаем и считаем план заново, пока лишнего нет.
    // allMaps — { id: карта } всех карт игры, state — как у findScenes
    function turnedOn(plan, allMaps, ces, state) {
        const base = state || { sw: () => false, vr: () => 0, self: () => false, item: () => false };
        const sw = new Set([...plan.all, ...plan.scenes].map((x) => x.id));
        const vr = new Map(plan.vars.map((v) => [v.id, v.value]));
        const selfs = new Set(plan.selfs);
        const items = new Set(plan.items.map((x) => `${x.kind}:${x.id}`));
        const at = (after) => ({
            sw: (id) => (after && sw.has(id)) || !!base.sw(id),
            vr: (id) => Math.max(after && vr.has(id) ? vr.get(id) : -Infinity, Number(base.vr(id)) || 0),
            self: (key) => (after && selfs.has(key)) || !!base.self(key),
            item: (kind, id) => (after && items.has(`${kind}:${id}`)) || !!base.item(kind, id),
        });
        const was = at(false);
        const now = at(true);
        const out = { sw: new Set(), vr: new Set(), self: new Set() };
        // Из условий страницы — то, что дал план
        const blame = (c, ctx) => {
            for (const [ok, id] of [[c.switch1Valid, c.switch1Id], [c.switch2Valid, c.switch2Id]]) if (ok && !was.sw(id)) out.sw.add(id);
            if (c.variableValid && was.vr(c.variableId) < c.variableValue) out.vr.add(c.variableId);
            const key = `${ctx.map},${ctx.ev},${c.selfSwitchCh}`;
            if (c.selfSwitchValid && !was.self(key)) out.self.add(key);
        };
        for (const c of ces || []) if (c && (c.trigger === 1 || c.trigger === 2) && c.switchId && !was.sw(c.switchId) && now.sw(c.switchId)) out.sw.add(c.switchId);
        for (const [id, m] of Object.entries(allMaps || {})) {
            for (const ev of (m && m.events) || []) {
                if (!ev || !ev.pages) continue;
                const ctx = { map: Number(id), ev: ev.id };
                const active = (s) => { for (let i = ev.pages.length - 1; i >= 0; i--) if (pageMeets(ev.pages[i].conditions || {}, s, ctx)) return i; return -1; };
                const a = active(now);
                if (a < 0 || a === active(was)) continue;
                const pg = ev.pages[a];
                if (pg.trigger === 3 || pg.trigger === 4) blame(pg.conditions || {}, ctx);
            }
        }
        return out;
    }
    function safeScenes(args, allMaps) {
        const risky = { sw: new Set(), vr: new Set(), self: new Set() };
        let plan = findScenes({ ...args, risky });
        for (let round = 0; round < 12; round++) {
            const t = turnedOn(plan, allMaps, args.ces, args.state);
            if (!t.sw.size && !t.vr.size && !t.self.size) return plan;
            for (const k of ['sw', 'vr', 'self']) for (const x of t[k]) risky[k].add(x);
            plan = findScenes({ ...args, risky });
        }
        // Не сошлось — осторожно: ничего из условий автозапуска и параллельных страниц вообще
        return findScenes({ ...args, risky: riskyConds(allMaps, args.ces) });
    }
    // Все условия страниц «автозапуск» и «параллельно» и переключатели запуска общих событий
    function riskyConds(maps, ces) {
        const r = { sw: new Set(), vr: new Set(), self: new Set() };
        for (const c of ces || []) if (c && (c.trigger === 1 || c.trigger === 2) && c.switchId) r.sw.add(c.switchId);
        for (const [id, m] of Object.entries(maps || {})) {
            for (const ev of (m && m.events) || []) {
                for (const pg of (ev && ev.pages) || []) {
                    if (!pg || (pg.trigger !== 3 && pg.trigger !== 4)) continue;
                    const c = pg.conditions || {};
                    if (c.switch1Valid) r.sw.add(c.switch1Id);
                    if (c.switch2Valid) r.sw.add(c.switch2Id);
                    if (c.variableValid) r.vr.add(c.variableId);
                    if (c.selfSwitchValid) r.self.add(`${id},${ev.id},${c.selfSwitchCh}`);
                }
            }
        }
        return r;
    }

    // ---- Вход в комнату воспоминаний ----
    // Как игры туда пускают (входы игр с комнатой разобраны по их файлам): своё окно плагина (RecollectionMode, …MZ, …2,
    // TS_ReplayMode); общее событие «回想部屋へ飛ぶ», «ギャラリー移動», «0_回想部屋へ移動»; событие на карте — кристалл,
    // дверь, «回想部屋へ», «Recollection Lantern» (так у большинства); у пары игр — только телепорт с отладочной карты.
    // Идём своим путём игры: она сама спросит «пойти?» и выставит, что ей нужно. Нет пути — просто перенос в комнату
    const ENTRANCE = /回想|recollect|memor(?:y|ies)|gallery|ギャラリー|鑑賞/i;
    // Общее событие — только «переход в комнату» («回想部屋へ飛ぶ», «ギャラリー移動», «回想部屋案内»): события с
    // «回想» в имени чаще всего — сама сцена («花火回想»), её запуск проиграл бы сцену
    const ENTRANCE_CE = /(?:回想|recollect|memor(?:y|ies)|gallery|ギャラリー).{0,6}(?:部屋|室|ルーム|room|hall|へ|に|移動|飛ぶ|入口|導入|ワープ|warp|開始)|^[\s\d_.:：・★☆■◆✨️]*(?:回想部屋|回想室|ギャラリー|gallery)/i;
    const NOT_ENTRANCE = /初期化|終了|戻る|復帰|出口|exit|leave|debug|デバッグ|テスト|test|体験版|trial/i;
    // Есть ли в списке (и в общих событиях, которые он зовёт) команда, подходящая под test
    function anyCmd(list, ces, test, depth = 0) {
        return (list || []).some((c) => c && (test(c) || (c.code === 117 && depth < MAX_DEPTH && ces && ces[c.parameters[0]]
            && anyCmd(ces[c.parameters[0]].list, ces, test, depth + 1))));
    }
    // Вход не показывает сцену сам: ни картинок, ни роликов, ни боя
    const showsScene = (list, ces) => anyCmd(list, ces, (c) => c.code === 231 || c.code === 261 || c.code === 301);
    // Вход сохраняет игру сам («SaveCommand save 1» у Ashen Crown) — такой не запускаем: он затёр бы сейв игрока
    const SAVE = /save|セーブ/i;
    const savesGame = (list, ces) => anyCmd(list, ces, (c) => (c.code === 352)
        || ((c.code === 355 || c.code === 655 || c.code === 356 || c.code === 357) && SAVE.test(JSON.stringify(c.parameters))));
    // Перенос на карту комнаты в списке: [mapId, x, y, d] или null
    function transferInto(list, roomIds) {
        for (const cmd of list || []) if (cmd && cmd.code === 201 && cmd.parameters[0] === 0 && roomIds.has(cmd.parameters[1])) return cmd.parameters.slice(1, 5);
        return null;
    }
    // Пустит ли вход сейчас: ветвления «Если…» над переносом в комнату пропускают при нынешнем состоянии игры. У одной игры
    // вход — «если комната открыта (переключатель 84) — пойти?, иначе „круг ещё не открыт“»: закрыт — переносим сами
    function entranceOpen(list, roomIds, st, ctx) {
        const stack = [];
        for (const cmd of list || []) {
            if (!cmd) continue;
            while (stack.length && cmd.indent <= stack[stack.length - 1].indent && !(cmd.code === 411 && cmd.indent === stack[stack.length - 1].indent)) stack.pop();
            if (cmd.code === 411 && stack.length && stack[stack.length - 1].indent === cmd.indent) { stack[stack.length - 1].inElse = true; continue; }
            if (cmd.code === 111) { stack.push({ indent: cmd.indent, p: cmd.parameters, inElse: false }); continue; }
            if (cmd.code !== 201 || cmd.parameters[0] !== 0 || !roomIds.has(cmd.parameters[1])) continue;
            if (stack.every((b) => { const v = check111(b.p, st, ctx); return v === null || v !== b.inElse; })) return true;
        }
        return false;
    }
    // ces, infos, rooms — как у findScenes; maps — { id: карта } для всех карт игры (что успели прочитать)
    function findRoomEntry({ infos = [], ces = [], rooms = [], maps = {} } = {}) {
        const roomIds = new Set(rooms.map((m) => m.id));
        if (!roomIds.size) return null;
        // 0) Меню воспоминаний из картинок, которое переносит в комнату: без него комната — пустая карта
        for (const { ce } of recMenus(ces)) {
            if (NOT_ENTRANCE.test(ce.name || '')) continue;
            const to = transferInto(ce.list, roomIds);
            if (to) return { kind: 'event', ce: ce.id, name: plain(ce.name), to, menu: true, saves: savesGame(ce.list, ces) };
        }
        // 1) Общее событие, которое переносит в комнату и называется как вход
        for (const c of ces || []) {
            if (!c || !ENTRANCE_CE.test(c.name || '') || NOT_ENTRANCE.test(c.name || '') || showsScene(c.list, ces)) continue;
            const to = transferInto(c.list, roomIds);
            if (to) return { kind: 'event', ce: c.id, name: plain(c.name), to, saves: savesGame(c.list, ces) };
        }
        // 2) Событие на карте с именем входа: сначала на обычных картах, потом на картах сцен (возврат после сцены)
        let best = null;
        const coords = new Map();
        for (const m of infos || []) {
            if (!m || roomIds.has(m.id) || !maps[m.id]) continue;
            const sceneMap = ENTRANCE.test(m.name || '');
            for (const ev of maps[m.id].events || []) {
                for (const pg of (ev && ev.pages) || []) {
                    const to = transferInto(pg.list, roomIds);
                    if (!to) continue;
                    const key = to.join(',');
                    if (to[1] || to[2]) coords.set(key, (coords.get(key) || 0) + 1);
                    const named = ENTRANCE.test(ev.name || '') && !NOT_ENTRANCE.test(ev.name || '') && !showsScene(pg.list, ces);
                    const rank = (named ? 2 : 0) + (sceneMap ? 0 : 1);
                    if (named && (!best || rank > best.rank)) best = { kind: 'event', list: pg.list, name: plain(ev.name), map: plain(m.name), to, saves: savesGame(pg.list, ces), rank };
                }
            }
        }
        if (best) { delete best.rank; return best; }
        // 3) Перенос туда, куда чаще всего переносят игра и сцены; ничего — середина главной комнаты
        const top = [...coords].sort((a, b) => b[1] - a[1])[0];
        if (top) return { kind: 'teleport', to: top[0].split(',').map(Number) };
        // Карта комнаты не прочиталась — не знаем, куда встать: лучше «не нашёл», чем в стену
        const main = rooms[0];
        const map = maps[main.id];
        return map ? { kind: 'teleport', to: [main.id, Math.floor(map.width / 2), Math.floor(map.height / 2), 2] } : null;
    }
    // Своё окно плагина комнаты — есть ли и как открыть
    function roomScene(win) {
        for (const name of ['Scene_Recollection', 'Scene_Replay']) if (typeof win[name] === 'function') return name;
        return '';
    }

    // Списки сцен плагинов комнаты: RecollectionMode (MV) держит их в глобальной переменной, RecollectionModeMZ
    // — в файле, имя которого в его параметрах (img/system/RecollectionModeMZData.json)
    function pluginScenes(win) {
        const lists = [];
        const params = [];
        try {
            const mv = win.rngd_recollection_mode_settings && win.rngd_recollection_mode_settings.rec_cg_set;
            for (const s of Object.values(mv || {})) if (s) lists.push({ title: s.title, switchId: Number(s.switch_id) });
            for (const p of win.$plugins || []) {
                if (!p || !p.status) continue;
                const prm = p.parameters || {};
                if (p.name === 'RecollectionModeMZ' && Array.isArray(win[prm.recoCgSettingList])) {
                    for (const s of win[prm.recoCgSettingList]) if (s) lists.push({ title: s.title, switchId: Number(s.switch_id) });
                }
                // RecollectionMode2 — тот же список, но в параметре плагина: массив строк JSON
                if (/^RecollectionMode2/.test(p.name) && prm.Recollections) {
                    for (const raw of JSON.parse(prm.Recollections) || []) {
                        const sc = typeof raw === 'string' ? JSON.parse(raw) : raw;
                        if (sc && sc.switch_id) lists.push({ title: sc.title, switchId: Number(sc.switch_id) });
                    }
                }
                // «Открыть всё» в параметрах плагинов (allUnlockSwitchId) и «открыть комнату» у TitleRecollectionCommand.
                // Просто «recollection… switch» — нет: так называют и «идёт回想» (у одной игры)
                for (const [k, v] of Object.entries(prm)) {
                    const id = String(v).trim();
                    if (!/^\d+$/.test(id)) continue;
                    if (/all.?unlock|unlock.?all/i.test(k) || (p.name === 'TitleRecollectionCommand' && k === 'recollectionSwitchId')) params.push(Number(id));
                }
            }
        } catch (e) { /* чужой формат — без плагинов */ }
        return { lists, params };
    }

    // Карты комнат — файлами игры (data/MapNNN.json рядом со страницей); не больше 40 (у Lantern Bay их 19).
    // Состояние — нынешней игры: что уже открыто, решатель не трогает
    const gameState = () => ({
        sw: (id) => $gameSwitches.value(id),
        vr: (id) => $gameVariables.value(id),
        self: (key) => $gameSelfSwitches.value(key.split(',').map((x, i) => (i < 2 ? Number(x) : x))),
        item: (kind, id) => {
            const data = kind === 8 ? $dataItems : kind === 9 ? $dataWeapons : $dataArmors;
            return !!(data && data[id] && $gameParty.hasItem(data[id], true));
        },
    });
    // Все карты игры — один раз за открытие страницы: сервер отдаёт их одним ответом без плиток (data/mimikin-maps.json,
    // routes/play.js), а не вышло — по восемь за раз (у Lantern Bay их 583, 25 МБ: пара секунд, дальше браузер
    // берёт из кэша). Держим не всё: карты комнат — целиком, у остальных — условия и
    // запуск страниц (что запустится само) и команды страниц с переносом (входы в комнату). Часть карт не прочиталась —
    // ответ не запоминаем: что запустится само на непрочитанной карте, не знаем. Нет файла (404) или он битый — карты нет
    // и в игре (движок её тоже не откроет); больше MAX_MAPS — хвост не прочитан
    const MAX_MAPS = 2000;
    let scan = null;
    // Пауза между пачками карт: «Ещё не видели» читает их фоном, пока человек играет, — не подряд (roomStatus)
    let scanPace = 0;
    const scanAt = { done: 0, total: 0 };
    // pace — фоном («Ещё не видели»): по карте с паузой. Без него (чит-меню) — подряд; начатое фоном чтение тоже
    // ускоряется, а не ждёт своего медленного хода
    function scanMaps(pace = 0) {
        if (!pace) scanPace = 0;
        else if (!scan) scanPace = pace;
        if (!scan) {
            scan = readMaps().then((r) => { if (r.failed) scan = null; return r; }, (e) => { scan = null; throw e; })
                .finally(() => { scanPace = 0; });
        }
        return scan;
    }
    // Запрос с пределом времени (считается и чтение ответа): зависший запрос оставлял «Ищу сцены…» до перезагрузки страницы.
    // В браузере без AbortSignal.timeout — без предела, как раньше. X-Mimikin-Scan — серверу: это чтение карт, а не вход на
    // них (routes/play.js): при переводе по ходу игры карта иначе записалась бы пройденной и перевелась
    const timedFetch = (url, ms) => fetch(url, Object.assign({ headers: { 'X-Mimikin-Scan': '1' } },
        typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(ms) } : {}));
    // Всё сразу. Нет ответа (перевод включён, старый сервер, сбой) — null, и это не ошибка: прочитаем по одной
    async function readWhole() {
        try {
            const r = await timedFetch('data/mimikin-maps.json', 60000);
            if (!r.ok) return null;
            const all = JSON.parse(await r.text());
            return all && typeof all === 'object' && !Array.isArray(all) ? all : null;
        } catch (e) { return null; }
    }
    async function readMaps() {
        const infos = (typeof $dataMapInfos !== 'undefined' && $dataMapInfos) || [];
        const ces = (typeof $dataCommonEvents !== 'undefined' && $dataCommonEvents) || [];
        const named = roomMaps(infos, ces);
        const roomIds = new Set(named.map((m) => m.id));
        // Комнаты по имени нет — ищем по устройству: такие карты держим целиком
        // Признаки устройства считаем всегда: комната по имени бывает пустой («回想部屋» без событий у Mira — настоящие
        // «Full Version 'Side' Room» и соседние)
        const isRec = recTest((typeof $dataSystem !== 'undefined' && $dataSystem && $dataSystem.switches) || [], ces);
        const hall = hallTest(ces);
        const hubs = [];
        const halls = [];
        const slim = (d) => ({ width: d.width, height: d.height, events: (d.events || []).map((ev) => ev && { id: ev.id, name: ev.name,
            pages: (ev.pages || []).map((pg) => pg && { conditions: pg.conditions, trigger: pg.trigger, list: (pg.list || []).some((c) => c && c.code === 201) ? pg.list : [] }) }) });
        const all = infos.filter(Boolean).map((m) => m.id);
        const ids = all.slice(0, MAX_MAPS);
        const maps = {};
        let failed = all.length - ids.length;
        const take = (id, d) => {
            if (!d) return;
            const hub = isRec ? hubScore(d, isRec) : 0;
            if (hub >= HUB_MIN) hubs.push([id, hub]);
            const hallN = hall ? hall(d, (infos[id] || {}).name) : 0;
            if (hallN) halls.push([id, hallN]);
            maps[id] = roomIds.has(id) || hub >= HUB_MIN || hallN ? d : slim(d);
        };
        scanAt.done = 0;
        scanAt.total = 0;
        // Фоном (scanPace) — только по одной: разбор большого ответа разом остановил бы игру, пока человек играет
        const whole = scanPace ? null : await readWhole();
        scanAt.total = ids.length;
        if (whole) {
            // Карта странного вида — сбой этой карты, как и при чтении по одной, а не всего чтения
            for (const id of ids) { try { take(id, whole[id]); } catch (e) { failed++; } }
            scanAt.done = ids.length;
            scanTick();
        } else {
            // Фоном (scanPace) — по одной карте: большие карты разбираются долго, восемь подряд останавливали игру на секунды.
            // Шаг — заново на каждом круге: открыли чит-меню посреди фонового чтения — дальше подряд
            for (let i = 0, step = 8; i < ids.length; i += step) {
                step = scanPace ? 1 : 8;
                await Promise.all(ids.slice(i, i + step).map((id) => timedFetch(`data/Map${String(id).padStart(3, '0')}.json`, 30000)
                    .then((r) => { if (r.status === 404) return ''; if (!r.ok) throw new Error(String(r.status)); return r.text(); })
                    .then((text) => {
                        let d = null;
                        try { d = text ? JSON.parse(text.replace(/^\uFEFF/, '')) : null; } catch (e) { d = null; }
                        take(id, d);
                    }).catch(() => { failed++; })));
                scanAt.done = Math.min(i + step, ids.length);
                if (scanPace) await new Promise((r) => setTimeout(r, scanPace));
                scanTick();
            }
        }
        const best = (list) => list.sort((a, b) => b[1] - a[1]).map(([id]) => infos[id]).filter(Boolean);
        const vnames = (typeof $dataSystem !== 'undefined' && $dataSystem && $dataSystem.variables) || [];
        const rooms = roomLive(named, maps, ces, vnames) ? named : hubs.length ? best(hubs) : best(halls);
        return { maps, failed, rooms };
    }
    // Счётчик «прочитано карт» — во всех подписях ._ch_scan панели (у маленьких игр не нужен)
    function scanTick() {
        if (!root) return;
        for (const n of root.querySelectorAll('._ch_scan')) n.textContent = scanAt.total > 40 ? ` ${scanAt.done} / ${scanAt.total}` : '';
    }
    async function loadScenes(win) {
        const infos = (typeof $dataMapInfos !== 'undefined' && $dataMapInfos) || [];
        const ces = (typeof $dataCommonEvents !== 'undefined' && $dataCommonEvents) || [];
        const { maps, failed, rooms } = await scanMaps();
        if (failed) throw new Error('maps');
        const plug = pluginScenes(win);
        const args = { names: $dataSystem.switches, vnames: $dataSystem.variables, infos, maps, ces, ...plug, state: gameState(), roomList: rooms };
        const safe = safeScenes(args, maps);
        // Сцены, которые держит сюжет (у Clockwork Vale 2 — 17 из 111): открыть можно, но только отдельной кнопкой и с откатом
        const raw = findScenes(args);
        if (raw.count.after > safe.count.after) safe.story = raw;
        safe.sys = $gameSystem;   // для какой игры считали: загрузили другой сейв — план уже не тот
        return safe;
    }

    // Вход в комнату в этой игре: своё окно плагина — сразу; общее событие-вход — без чтения карт; иначе читаем все
    // карты игры (scanMaps) и ищем событие-вход. Ответ запоминаем до перезагрузки страницы
    // Помним обещание, а не ответ: второе нажатие во время поиска не читает карты заново. Часть карт не прочиталась
    // (сеть моргнула) — ответ не запоминаем: в следующий раз прочитаем снова
    let roomEntry = null;
    function loadRoomEntry(win) {
        if (!roomEntry) roomEntry = findRoomEntryIn(win).then((r) => { if (!r.complete) roomEntry = null; return r.entry; }, (e) => { roomEntry = null; throw e; });
        return roomEntry;
    }
    async function findRoomEntryIn(win) {
        const scene = roomScene(win);
        if (scene) return { entry: { kind: 'scene', scene }, complete: true };
        const infos = (typeof $dataMapInfos !== 'undefined' && $dataMapInfos) || [];
        const ces = (typeof $dataCommonEvents !== 'undefined' && $dataCommonEvents) || [];
        // Сначала карты (их уже прочитала вкладка «Сцены»): комната по имени бывает пустой, настоящая — по устройству
        const { maps, failed, rooms } = await scanMaps();
        if (!rooms.length) return { entry: null, complete: !failed };
        return { entry: findRoomEntry({ infos, ces, rooms, maps }), complete: !failed };
    }
    // Можно идти: на карте, не в переносе и не в событии (окно плагина поверх боя или меню — тоже нельзя)
    const canGo = () => SceneManager._scene instanceof Scene_Map && !$gamePlayer.isTransferring() && !$gameMap.isEventRunning();
    // Перейти: окно плагина, общее событие, команды события-входа (игра спросит сама) или перенос — и когда вход игры
    // сейчас закрыт (комнату ещё не открыли по сюжету) или сам сохраняет игру
    function goRoom(entry, st = gameState()) {
        if (!canGo()) return false;
        if (entry.kind === 'scene') { SceneManager.push(window[entry.scene]); return true; }
        const roomIds = new Set([entry.to[0]]);
        // Команды входа идут с событием 0, как у общего: его личные переключатели — не того события, считаем выключенными
        const ctx = { map: $gameMap.mapId(), ev: 0 };
        const ce = !entry.saves && entry.ce && $dataCommonEvents[entry.ce];
        if (ce && (entry.menu || entranceOpen(ce.list, roomIds, st, ctx))) $gameTemp.reserveCommonEvent(entry.ce);
        else if (!entry.saves && entry.list && entranceOpen(entry.list, roomIds, st, ctx)) $gameMap._interpreter.setup(entry.list, 0);
        else $gamePlayer.reserveTransfer(entry.to[0], entry.to[1], entry.to[2], entry.to[3] || 2, 0);
        return true;
    }

    // Свои «открыть всё» у плагинов галерей: TS_ReplayMode (Clockwork Vale) — отладочные ReplayAllOpen и CGAllOpen;
    // KNS_Gallery (Pinemoor) — прогресс каждой сцены до предела. Ответ — что сработало
    function pluginUnlock(win) {
        const done = [];
        try { if (typeof win.ReplayAllOpen === 'function') { win.ReplayAllOpen(); done.push('ReplayAllOpen'); } } catch (e) { /* не вышло — без него */ }
        try { if (typeof win.CGAllOpen === 'function') { win.CGAllOpen(); done.push('CGAllOpen'); } } catch (e) { /* не вышло — без него */ }
        try {
            const kns = win.KNS_Gallery;
            const list = win.$csvGalleryList;
            if (kns && typeof kns.setProgress === 'function' && list) {
                for (const chara of Object.keys(list)) for (const scene of Object.keys(list[chara] || {})) kns.setProgress(chara, scene, kns.maxProgress || 99);
                done.push('KNS_Gallery');
            }
        } catch (e) { /* не вышло — без него */ }
        return done;
    }

    // Запомненные места — на эту игру, в браузере
    // «Открыть все сцены» нажали — сервер запомнит: сцены, что комната воспоминаний покажет дальше, «Найдено в игре» не считает
    const markUnlocked = () => {
        try {
            const R = window.__RPG;
            // Прохождение — из самой игры: метка ставится ему, а не «текущему» по записям сервера (его последняя запись может быть в другом)
            let line = '';
            try { line = $gameSystem._rpgLine || ''; } catch (e) { line = ''; }
            if (R && R.journal && R.id) fetch(`${R.journal}/${encodeURIComponent(R.id)}/unlocked`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ line }) }).catch(() => {});
        } catch (e) { /* без метки */ }
    };
    const placesKey = () => `rpgCheatsPlaces_${(window.__RPG && window.__RPG.id) || location.pathname}`;
    // Запомненные места лежат в записи отмеченного (places). Старая запись rpgCheatsPlaces_<игра> при первом чтении переходит
    // сюда; сам старый ключ не удаляем — откат на прежнюю версию не потеряет места
    const loadPlaces = () => {
        const st = readStars();
        if (Array.isArray(st.places)) return st.places;
        let old = [];
        try { old = JSON.parse(localStorage.getItem(placesKey()) || '[]') || []; } catch (e) { old = []; }
        if (!Array.isArray(old)) old = [];
        if (old.some(Boolean)) writeStars({ places: old });
        return old;
    };
    const savePlaces = (list) => writeStars({ places: list });

    // ------------------------------------------------------------------------------------------------------------
    // Панель. Раскладка «лента значков»: разделы столбиком значков с подписями — на компьютере слева, на телефоне внизу
    // шторки под большим пальцем. Над содержимым — только поиск; наборы, шаг чисел и «Отменить» — одной строкой у ленты; чисел
    // везде одно правило
    const CSS = `
        /* Цвета, скругления и шрифт — общие для окон поверх игры (rpg-fixes, setupUiLook: --mk-…), как в библиотеке */
        /* Место П (rpg-fixes, __rpgPanel): полоса справа во всю высоту, вплотную к краю, той же ширины, что карточка и «Подсказки»
           (--rpg-pw: 440, на низком экране 320); вырез справа — полем внутри полосы. Высота окна больше ширины — шторка снизу */
        #_cheats { position: fixed; z-index: 2147483610; top: 0; right: 0; bottom: 0; box-sizing: border-box; width: calc(var(--rpg-pw, 440px) + env(safe-area-inset-right)); padding-right: env(safe-area-inset-right);
            display: flex; flex-direction: column;
            border-radius: 0; background: var(--mk-bg-card, #171512); border: 1px solid var(--mk-line-window, rgba(232,210,160,0.14)); border-width: 0 0 0 1px;
            color: var(--mk-text, #e8dfc8); font: 500 14px/1.35 var(--mk-font, system-ui, sans-serif); overflow: hidden;
            touch-action: pan-y; -webkit-user-select: none; user-select: none; }
        #_cheats * { box-sizing: border-box; }
        #_cheats svg { width: 18px; height: 18px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
        #_cheats button { font: inherit; color: inherit; }
        #_cheats ._ch_head { position: relative; z-index: 1; flex: none; display: flex; align-items: center; gap: 8px; padding: 12px 12px 6px; border-bottom: 1px solid var(--mk-hair); }
        #_cheats ._ch_title { flex: none; color: var(--mk-gold-light); font-size: 16px; font-weight: 600; }
        /* Открыто шагом из карточки «Кто есть кто» — «‹ Vesna» слева в шапке, без рамки: вернуться к ней */
        #_cheats ._ch_pback { flex: none; display: none; align-items: center; gap: 4px; min-height: 44px; max-width: 45%; padding: 0 6px 0 0; border: 0; background: transparent;
            color: var(--mk-gold-light); font-weight: 600; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        #_cheats._step ._ch_pback { display: inline-flex; }
        #_cheats._step ._ch_title { display: none; }
        #_cheats ._ch_handle { position: relative; z-index: 0; display: none; flex: none; height: 44px; margin-bottom: -24px; align-items: flex-start; justify-content: center; border: 0; background: transparent; touch-action: none; cursor: grab; }
        #_cheats ._ch_handle::before { content: ''; margin-top: 10px; width: 44px; height: 4px; border-radius: 2px; background: var(--mk-gold-line-strong); }
        /* Закрыть — общий круглый крестик окон поверх игры (_mk_x, rpg-fixes); правила панели для кнопок и значков выше перебили бы его */
        #_cheats ._mk_x svg { width: 20px; height: 20px; stroke-width: 1.8; }
        #_cheats ._mk_x:active { color: var(--mk-gold-light); }
        @media (hover: hover) { #_cheats ._mk_x:hover { color: var(--mk-gold-light); } }
        /* Снять одно из «Включено» — квадратный крестик в строке списка */
        #_cheats ._ch_x { flex: none; width: 32px; height: 32px; padding: 0; display: flex; align-items: center; justify-content: center; border-radius: var(--mk-radius-sm); border: 1px solid var(--mk-gold-line);
            background: transparent; color: var(--mk-text-dim); cursor: pointer; }
        #_cheats ._ch_x2 { display: none; }
        @media (hover: hover) { #_cheats ._ch_x:hover { color: var(--mk-text); border-color: var(--mk-gold-line-strong); } }
        #_cheats ._ch_x:active { color: var(--mk-text); border-color: var(--mk-gold-line-strong); }
        #_cheats ._ch_hbtn { flex: none; display: none; align-items: center; gap: 6px; min-height: 32px; padding: 0 12px; border-radius: var(--mk-radius-sm); border: 1px solid var(--mk-gold-line); background: transparent; cursor: pointer; }
        #_cheats ._ch_main { flex: 1 1 auto; min-height: 0; display: flex; }
        /* Лента значков: слева на компьютере, внизу на телефоне */
        #_cheats ._ch_rail { flex: none; width: 72px; display: flex; flex-direction: column; padding: 6px 0; border-right: 1px solid var(--mk-hair); overflow-y: auto; }
        #_cheats ._ch_rb { position: relative; min-height: 58px; padding: 8px 0 6px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; border: 0; background: transparent;
            color: var(--mk-text-dim); font-size: 12px; line-height: 1.15; text-align: center; cursor: pointer; }
        #_cheats ._ch_rb svg { width: 22px; height: 22px; }
        #_cheats ._ch_rb._on { color: var(--mk-gold-light); background: var(--mk-gold-fill); box-shadow: inset 2px 0 0 var(--mk-gold); }
        #_cheats ._ch_rb._last { margin-top: auto; }
        #_cheats ._ch_ls { display: none; }
        @media (hover: hover) { #_cheats ._ch_rb:hover { color: var(--mk-text); } }
        #_cheats ._ch_col { flex: 1 1 auto; min-width: 0; min-height: 0; display: flex; flex-direction: column; position: relative; }
        /* Одна строка на всё меню (renderBar): слева «Наборы» или «Включено: 3», справа шаг чисел; «Отменить» и сообщения встают в неё же.
           Высота её постоянна: раньше всё это стояло над списком, росло и сдвигало «+» из-под пальца. Длинное сообщение растёт поверх
           списка (_ch_bar1), а не отодвигает его */
        #_cheats { --ch-bar: 47px; }
        #_cheats ._ch_bar { flex: none; position: relative; height: var(--ch-bar); }
        #_cheats ._ch_bar1 { position: absolute; left: 0; right: 0; bottom: 0; z-index: 5; display: flex; align-items: center; gap: 8px; min-height: 100%; padding: 6px 12px; border-top: 1px solid var(--mk-hair); background: var(--mk-bg-card, #171512); }
        #_cheats ._ch_bl { flex: 1 1 0; min-width: 0; display: flex; }
        #_cheats ._ch_br { flex: none; max-width: 100%; margin-left: auto; display: flex; align-items: center; gap: 8px; }
        #_cheats ._ch_bl:empty, #_cheats ._ch_br:empty { display: none; }
        #_cheats ._ch_bb { flex: 0 1 auto; min-width: 0; display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 8px 0 12px; border: 1px solid var(--mk-line-chip); border-radius: var(--mk-radius-sm); background: transparent; cursor: pointer; white-space: nowrap; }
        #_cheats ._ch_bb > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
        #_cheats ._ch_bb svg { transition: transform .15s; }
        /* Стрелка смотрит туда, где раскроется список: строка внизу — вверх, лёжа строка вверху — вниз */
        #_cheats ._ch_onb[aria-expanded=false] svg { transform: rotate(180deg); }
        #_cheats ._ch_onb._has { border-color: var(--mk-gold); color: var(--mk-gold-light); background: var(--mk-gold-fill); }
        #_cheats ._ch_off { padding: 0 12px; }
        #_cheats ._ch_stepb { display: none; }
        #_cheats ._ch_sl { color: var(--mk-text-dim); font-size: 13px; }
        /* Тесно рядом с «Включено: 11» — слово «Шаг» уступает место (fitBar) */
        #_cheats ._undo ._ch_sl, #_cheats ._tight ._ch_sl { display: none; }
        /* «Отменить» — золотая своим правилом: обычные кнопки в покое без золота */
        #_cheats ._ch_undo { padding: 0 10px 0 8px; border-color: var(--mk-gold); color: var(--mk-gold-light); background: var(--mk-gold-fill); font-size: 13px; font-weight: 600; line-height: 1.15; text-align: left; }
        #_cheats ._ch_undo > span { display: flex; align-items: baseline; gap: 6px; }
        #_cheats ._ch_undo small { min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--mk-text); font-size: 12px; font-weight: 500; }
        /* И так не помещается (экран 320, «было 88 888 888») — без значка: обрезанное число обмануло бы */
        #_cheats ._tighter ._ch_undo { padding: 0 6px; }
        #_cheats ._tighter ._ch_undo svg { display: none; }
        /* Сообщение; не видно — только читалке экрана («Готово» рядом с «Отменить» ничего не добавляет) */
        #_cheats ._ch_note { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); font-size: 13px; }
        #_cheats ._ch_note._show { position: static; flex: 1 1 0; min-width: 0; width: auto; height: auto; clip: auto; overflow-wrap: anywhere; }
        #_cheats._hist ._ch_bar:not(._said) { display: none; }
        /* Раскрытое «Наборы» / «Включено» — поверх списка; список под ним притушен и нажатий не берёт, касание по нему закрывает раскрытое */
        #_cheats ._ch_sets { display: none; }
        #_cheats._sets ._ch_sets { display: block; position: absolute; left: 0; right: 0; bottom: var(--ch-bar); z-index: 4; max-height: calc(100% - var(--ch-bar)); overflow-y: auto; overscroll-behavior: contain; border-top: 1px solid var(--mk-line-window); background: var(--mk-bg-raise, #1c1a17); }
        #_cheats._sets ._ch_body { opacity: .35; }
        #_cheats._sets ._ch_body > * { pointer-events: none; }
        #_cheats ._ch_onrow { display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; }
        #_cheats ._ch_onrow + ._ch_onrow, #_cheats ._ch_preset + ._ch_preset { border-top: 1px solid rgba(255,255,255,0.05); }
        #_cheats ._ch_sets ._ch_label { padding: 10px 12px 0; }
        #_cheats ._ch_preset { display: flex; align-items: center; gap: 12px; padding: 10px 12px; }
        #_cheats ._ch_preset ._ch_dim { display: block; }
        #_cheats ._ch_body { flex: 1 1 auto; min-height: 0; overflow-y: auto; overflow-anchor: none; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; padding: 8px 12px 12px; display: flex; flex-direction: column; gap: 10px; }
        /* Дети тела не сжимаются: у блоков с overflow:hidden (выбор героя, рамка выбора) минимальная высота — ноль, и они пропадали */
        #_cheats ._ch_body > * { flex: none; }
        #_cheats ._ch_body > ._ch_label { padding-top: 6px; }
        #_cheats ._ch_h { margin: 2px 0 0; padding-bottom: 8px; border-bottom: 1px solid var(--mk-hair); color: var(--mk-text); font-size: 16px; font-weight: 600; }
        #_cheats ._ch_chips { display: flex; gap: 6px; flex-wrap: wrap; }
        #_cheats ._ch_chip, #_cheats ._ch_btn { min-height: 32px; padding: 5px 11px; border-radius: var(--mk-radius-pill); border: 1px solid var(--mk-gold-line); background: transparent; cursor: pointer; white-space: nowrap; }
        #_cheats ._ch_chip._on { border-color: var(--mk-gold); color: var(--mk-gold-light); background: var(--mk-gold-fill); }
        #_cheats ._ch_btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; border-radius: var(--mk-radius-sm); border-color: var(--mk-line-chip); color: var(--mk-text); }
        #_cheats ._ch_btn svg { color: var(--mk-text-dim); }
        /* Длинная подпись («Подписать понятными словами — около 0,4 ¢») переносится: цена платного — на виду, а не за краем */
        #_cheats ._ch_row > ._ch_btn { max-width: 100%; white-space: normal; }
        #_cheats ._ch_btn:disabled { opacity: .45; cursor: default; }
        #_cheats ._ch_btn:active:not(:disabled), #_cheats ._ch_chip:active { background: var(--mk-gold-fill); }
        /* Выбор из нескольких: одна рамка, золотая черта под выбранным (как вкладки галереи) */
        #_cheats ._ch_seg { display: flex; border: 1px solid var(--mk-gold-line); border-radius: var(--mk-radius-sm); overflow: hidden; }
        #_cheats ._ch_seg button { flex: 1 1 0; min-width: 0; min-height: 32px; padding: 4px 10px; border: 0; border-left: 1px solid var(--mk-gold-line); border-bottom: 2px solid transparent; background: transparent; color: var(--mk-text-dim); cursor: pointer; font-size: 13px; }
        #_cheats ._ch_seg button:first-child { border-left: 0; }
        #_cheats ._ch_seg button._on { color: var(--mk-gold-light); background: var(--mk-gold-fill); border-bottom-color: var(--mk-gold); }
        #_cheats ._ch_seg._fit { flex: none; }
        #_cheats ._ch_seg._fit button { flex: none; }
        /* Герои не поместились — ряд ездит вбок: у панели touch-action pan-y, поэтому вбок разрешаем здесь. Больше четырёх — кнопки
           чуть уже, чтобы последняя была обрезана: видно, что ряд листается */
        #_cheats ._ch_seg._heroes { overflow-x: auto; overscroll-behavior-x: contain; touch-action: pan-x pan-y; scrollbar-width: none; }
        #_cheats ._ch_seg._heroes::-webkit-scrollbar { display: none; }
        #_cheats ._ch_seg._heroes button { flex: 1 0 82px; display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 0; padding: 6px 10px; min-height: 48px; text-align: left; }
        #_cheats ._ch_seg._many button { flex-basis: 78px; padding: 6px 8px; }
        #_cheats ._ch_seg._heroes b { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        #_cheats ._ch_seg._heroes button > span:first-child { display: flex; align-items: center; justify-content: space-between; width: 100%; gap: 4px; }
        #_cheats ._ch_seg._heroes ._ch_hl { font-size: 12px; color: var(--mk-text-dim); }
        #_cheats ._ch_seg._heroes button._on ._ch_hl { color: var(--mk-text-dim); }
        /* Слово и его короткий вид («Уровень» / «Ур.», «Шаг» / «±»): второй — где тесно */
        #_cheats ._ch_ws { display: none; }
        #_cheats ._ch_sec { display: flex; flex-direction: column; gap: 6px; }
        #_cheats ._ch_label { color: var(--mk-text-dim); font-size: 12px; text-transform: none; }
        #_cheats ._ch_row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        #_cheats ._ch_grow { flex: 1 1 auto; min-width: 0; }
        #_cheats ._ch_dim { color: var(--mk-text-dim); font-size: 12px; }
        #_cheats ._ch_facts { display: flex; flex-wrap: wrap; gap: 0 14px; }
        #_cheats ._ch_facts b { color: var(--mk-text); font-weight: 600; }
        #_cheats input[type=text], #_cheats input[type=number], #_cheats input[inputmode] { min-height: 32px; padding: 5px 8px; border-radius: var(--mk-radius-sm); border: 1px solid var(--mk-gold-line);
            background: rgba(0,0,0,0.35); color: inherit; font: inherit; -webkit-user-select: text; user-select: text; min-width: 0; }
        #_cheats input:focus { outline: none; border-color: var(--mk-gold); }
        #_cheats :focus-visible { outline: 2px solid var(--mk-gold); outline-offset: 2px; }
        /* Внутри рамок с overflow рамку фокуса снаружи обрезало бы */
        #_cheats ._ch_seg button:focus-visible, #_cheats ._ch_stepper button:focus-visible, #_cheats ._ch_rb:focus-visible, #_cheats ._ch_toggle:focus-visible { outline-offset: -2px; }
        /* Строка с одним значением: слева название и пояснения, справа то, чем меняют */
        #_cheats ._ch_nr, #_cheats ._ch_item { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 8px; margin: 0 -8px; padding: 6px 4px 6px 6px; border-bottom: 1px solid rgba(255,255,255,0.05); border-left: 2px solid transparent; }
        #_cheats ._ch_rl { flex: 1 1 96px; min-width: 0; display: flex; flex-direction: column; }
        #_cheats ._ch_rt { font-weight: 600; overflow-wrap: anywhere; }
        #_cheats ._ch_rsub { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 10px; color: var(--mk-text-dim); font-size: 12px; }
        #_cheats ._ch_rsub:empty { display: none; }
        #_cheats ._ch_flow { margin-left: auto; max-width: 100%; }
        #_cheats ._ch_wide ._ch_flow { margin-left: 0; flex: 1 0 100%; }
        #_cheats ._ch_wide ._ch_flow ._ch_seg { width: 100%; }
        #_cheats ._ch_wide ._ch_seg._fit button { flex: 1 1 0; }
        #_cheats ._ch_info { flex: 1 0 100%; color: var(--mk-text-dim); font-size: 12px; user-select: text; }
        #_cheats ._ch_flash { background: var(--mk-gold-wash); border-left-color: var(--mk-gold); animation: _ch_pulse .9s ease-out; }
        @keyframes _ch_pulse { from { background: var(--mk-gold-dim); } to { background: var(--mk-gold-wash); } }
        @media (prefers-reduced-motion: reduce) { #_cheats ._ch_flash { animation: none; } }
        /* «Начать заново» у поиска числа */
        #_cheats ._ch_again { flex: none; display: inline-flex; align-items: center; gap: 4px; min-height: 24px; padding: 0 2px; border: 0; background: transparent; color: var(--mk-text-dim); font-weight: 600; font-size: 12px; cursor: pointer; }
        #_cheats ._ch_again svg { width: 14px; height: 14px; }
        #_cheats ._ch_ctl { display: flex; align-items: center; gap: 4px; margin-left: auto; }
        #_cheats ._ch_stepper { display: flex; align-items: stretch; border: 1px solid var(--mk-line-chip); border-radius: var(--mk-radius-sm); overflow: hidden; }
        #_cheats ._ch_pm { width: 32px; min-height: 32px; padding: 0; display: flex; align-items: center; justify-content: center; border: 0; background: transparent; color: var(--mk-text); cursor: pointer; }
        #_cheats ._ch_pm:disabled { opacity: .3; cursor: default; }
        #_cheats ._ch_pm:active:not(:disabled) { background: var(--mk-gold-fill); }
        #_cheats ._ch_val { min-width: 64px; padding: 0 6px; display: flex; align-items: center; justify-content: center; border: 0; border-left: 1px solid var(--mk-gold-line); border-right: 1px solid var(--mk-gold-line); background: rgba(0,0,0,0.25);
            font-variant-numeric: tabular-nums; font-weight: 600; cursor: text; }
        #_cheats button._ch_val span { border-bottom: 1px dashed var(--mk-text-dim); line-height: 1.15; }
        #_cheats input._ch_val { width: 88px; text-align: center; border-radius: 0; min-height: 32px; }
        #_cheats ._ch_max { min-height: 32px; min-width: 40px; padding: 0 4px; border: 0; background: transparent; color: var(--mk-text-dim); font-size: 13px; cursor: pointer; }
        #_cheats ._ch_max:active:not(:disabled) { color: var(--mk-gold-light); }
        #_cheats ._ch_max:disabled { opacity: .3; cursor: default; }
        #_cheats ._ch_toggle { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; min-height: 40px; padding: 6px 0; border: 0; background: transparent; text-align: left; cursor: pointer; }
        #_cheats ._ch_tg { display: flex; flex-direction: column; margin: 0 -8px; padding: 2px 4px 2px 6px; border-bottom: 1px solid rgba(255,255,255,0.05); border-left: 2px solid transparent; }
        #_cheats ._ch_toggle ._ch_rl { flex: 1 1 auto; }
        /* Деньги: справа ещё и снежинка — подписи хватит меньшего, иначе число уходит под неё второй строкой */
        #_cheats [data-cid=gold] ._ch_rl { flex-basis: 56px; }
        /* «Бессмертие»: пояснение рядом с названием, а кому — под ним, в той же строке (_scoped), а не отдельным рядом */
        #_cheats ._scoped { position: relative; }
        #_cheats ._scoped ._ch_toggle { min-height: 64px; }
        #_cheats ._scoped ._ch_rl { align-self: flex-start; flex-direction: row; align-items: baseline; gap: 0 8px; }
        #_cheats ._scoped ._ch_rt { flex: none; }
        #_cheats ._scoped ._ch_rl ._ch_dim { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        #_cheats ._scoped > ._ch_seg { position: absolute; left: 6px; bottom: 4px; max-width: calc(100% - 118px); }
        /* Тот же переключатель, что и в меню игры и в Настройках библиотеки: 44×24, золотая рамка */
        #_cheats ._ch_sw { position: relative; flex-shrink: 0; width: 44px; height: 24px; border-radius: var(--mk-radius-pill); background: rgba(255,255,255,0.12); border: 1px solid var(--mk-gold-line); }
        #_cheats ._ch_sw::after { content: ''; position: absolute; top: 2px; left: 2px; width: 18px; height: 18px; border-radius: 50%; background: var(--mk-text-dim); transition: transform .15s; }
        #_cheats ._ch_toggle._on ._ch_sw { background: var(--mk-gold-dim); border-color: var(--mk-gold); }
        #_cheats ._ch_toggle._on ._ch_sw::after { transform: translateX(20px); background: var(--mk-gold-light); }
        /* Длинные списки (переменные-переключатели, сцены): квадрат слева, 44px-переключатель на каждой строке слишком крупный */
        #_cheats ._ch_toggle._sq { justify-content: flex-start; }
        #_cheats ._ch_toggle._sq ._ch_sw { width: 18px; height: 18px; border-radius: var(--mk-radius-xs); border-color: var(--mk-gold-line-strong); background: rgba(8,7,6,0.6); }
        #_cheats ._ch_toggle._sq ._ch_sw::after { display: none; }
        #_cheats ._ch_toggle._sq._on ._ch_sw { background: var(--mk-gold); border-color: var(--mk-gold); }
        #_cheats ._ch_list { display: flex; flex-direction: column; gap: 2px; }
        #_cheats ._ch_item ._ch_btn { min-height: 28px; padding: 3px 9px; }
        #_cheats ._ch_item input[type=text] { width: 96px; }
        /* Значок «i» у подсказки: нажатие раскрывает текст под строкой, а не прячет его в title */
        #_cheats ._ch_i { position: relative; flex: none; width: 24px; height: 24px; padding: 0; display: inline-flex; align-items: center; justify-content: center; border: 0; background: transparent; color: var(--mk-text-dim); cursor: pointer; }
        #_cheats ._ch_i svg { width: 16px; height: 16px; }
        #_cheats ._ch_i[aria-expanded=true] { color: var(--mk-gold); }
        /* Подписи нейросети: служебная переменная — тусклее (её меняет сама игра); имя автора рядом — только когда строка нашлась по нему */
        #_cheats ._ch_tech { color: var(--mk-text-dim); }
        #_cheats ._ch_orig { margin-left: 8px; color: var(--mk-text-dim); font-size: 12px; overflow-wrap: anywhere; }
        #_cheats ._ch_sub ._ch_chip { min-height: 28px; padding: 3px 10px; font-size: 13px; }
        /* Карта телепорта (mapPicker): поле со стрелкой и строки под ним, в самой панели — второй прокрутки внутри панели
           пальцу не поймать. Строка под клавишами — золотой заливкой, выбранная карта — светлым золотом */
        #_cheats ._ch_pick { display: flex; flex-direction: column; gap: 4px; }
        #_cheats ._ch_mapbox { position: relative; display: flex; }
        #_cheats ._ch_mapbox input { flex: 1 1 auto; padding-right: 32px; }
        #_cheats ._ch_chev { position: absolute; top: 0; right: 9px; bottom: 0; display: flex; align-items: center; color: var(--mk-text-dim); pointer-events: none; }
        #_cheats ._ch_chev svg { width: 16px; height: 16px; transition: transform .15s; }
        #_cheats ._ch_mapq._open + ._ch_chev { color: var(--mk-gold); }
        #_cheats ._ch_mapq._open + ._ch_chev svg { transform: rotate(180deg); }
        #_cheats ._ch_mapq::placeholder { color: var(--mk-text); opacity: 1; }
        #_cheats ._ch_mapq._open::placeholder { color: var(--mk-text-dim); }
        #_cheats ._ch_maps { display: flex; flex-direction: column; gap: 1px; overflow-y: auto; overscroll-behavior: contain; }
        #_cheats ._ch_maps[hidden] { display: none; }
        #_cheats ._ch_maps ._ch_label { padding: 6px 8px 2px; }
        #_cheats ._ch_maps ._ch_dim { padding: 4px 8px; }
        #_cheats ._ch_map { display: flex; align-items: center; gap: 8px; min-height: 36px; padding: 6px 8px; border-radius: var(--mk-radius-sm); cursor: pointer; }
        #_cheats ._ch_mapid { flex: none; min-width: 3ch; text-align: right; color: var(--mk-text-dim); font-size: 12px; font-variant-numeric: tabular-nums; }
        #_cheats ._ch_mapname { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
        #_cheats ._ch_mapup { flex: 0 1 auto; max-width: 40%; color: var(--mk-text-dim); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        @media (hover: hover) { #_cheats ._ch_map:hover { background: var(--mk-gold-wash); } }
        #_cheats ._ch_map._act { background: var(--mk-gold-fill); }
        #_cheats ._ch_map._pick { color: var(--mk-gold-light); }
        /* Своё число: на телефоне — полоса над клавиатурой, на компьютере число меняется прямо в строке */
        #_cheats ._ch_edit { flex: none; display: none; align-items: center; gap: 8px; padding: 8px 12px; border-top: 1px solid var(--mk-hair); background: var(--mk-bg-card, #171512); }
        #_cheats ._ch_edit._open { display: flex; }
        #_cheats ._ch_edit input { width: 120px; min-height: 44px; font-size: 18px; border-color: var(--mk-gold); }
        #_cheats ._ch_hist ._ch_nr { align-items: flex-start; }
        #_cheats ._ch_hist ._ch_nr._gone ._ch_rt { text-decoration: line-through; color: var(--mk-text-dim); }
        #_cheats ._ch_hist ._ch_ago { color: var(--mk-text-dim); font-size: 12px; white-space: nowrap; }
        #_cheats ._ch_hist ._ch_ask { flex: 1 0 100%; font-size: 13px; }
        #_cheats ._ch_back { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; padding: 0 8px 0 2px; border: 0; background: transparent; color: var(--mk-gold-light); cursor: pointer; font-weight: 600; font-size: 15px; }
        /* ★ в конце строки: пустая — контур, отмеченная — золотая заливка. Заморозка — тот же значок-кнопка */
        #_cheats ._ch_star { flex: none; width: 32px; height: 32px; padding: 0; display: inline-flex; align-items: center; justify-content: center; border: 0; background: transparent; color: var(--mk-text-dim); cursor: pointer; }
        #_cheats ._ch_star svg { width: 18px; height: 18px; }
        #_cheats ._ch_star._on { color: var(--mk-gold); }
        #_cheats ._ch_star._on svg { fill: currentColor; }
        #_cheats ._ch_frz._on svg { fill: none; }
        @media (hover: hover) { #_cheats ._ch_star:hover { color: var(--mk-gold-light); } }
        /* ★ — всегда у правого края: у переключателя на одной линии с ним, у ряда кнопок — на линии первой */
        #_cheats ._ch_tg._star { flex-flow: row wrap; align-items: center; gap: 0 6px; }
        #_cheats ._ch_tg._star > ._ch_toggle { flex: 1 1 0; min-width: 0; }
        #_cheats ._ch_row._star { align-items: flex-start; gap: 4px; margin-right: -4px; }
        #_cheats ._ch_btns { flex: 1 1 0; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
        /* Под «Победить» и «Проиграть»: слева слова, справа «i» — под звездой */
        #_cheats ._ch_under { padding-right: 10px; }
        #_cheats ._ch_under > ._ch_dim { flex: 1 1 0; min-width: 0; }
        #_cheats ._ch_map ._ch_star { width: 28px; height: 28px; margin: -4px -4px -4px 0; }
        #_cheats ._ch_rb[hidden] { display: none; }
        #_cheats ._ch_rs { display: none; order: -1; }
        /* Поиск по всему: в шапке, золотой значок слева, стереть — справа */
        #_cheats ._ch_find { position: relative; flex: 1 1 auto; min-width: 0; display: flex; align-items: center; }
        #_cheats ._ch_find > svg { position: absolute; left: 10px; width: 16px; height: 16px; color: var(--mk-text-dim); pointer-events: none; }
        #_cheats input._ch_q { flex: 1 1 auto; width: 100%; padding-left: 32px; padding-right: 34px; }
        /* Пусто — крестика справа нет, и место под него отдаём подсказке: иначе она обрывается на полуслове */
        #_cheats input._ch_q:placeholder-shown { padding-right: 2px; }
        #_cheats input::placeholder { color: var(--mk-text-dim); opacity: 1; }
        #_cheats ._ch_qx { position: absolute; top: 0; right: 0; bottom: 0; width: 32px; padding: 0; display: flex; align-items: center; justify-content: center; border: 0; background: transparent; color: var(--mk-text-dim); cursor: pointer; }
        #_cheats ._ch_qx[hidden] { display: none; }
        /* «Найти число с экрана»: полоса с золотой чертой слева, без рамки-карточки */
        #_cheats ._ch_find2 { display: flex; flex-direction: column; gap: 8px; padding: 2px 0 8px 10px; border-left: 2px solid var(--mk-gold-line-strong); }
        #_cheats ._ch_fh { display: flex; align-items: center; gap: 8px; color: var(--mk-gold-light); }
        #_cheats ._ch_fh svg { width: 16px; height: 16px; }
        #_cheats ._ch_fn { color: var(--mk-gold-light); font-size: 18px; font-weight: 600; }
        #_cheats ._ch_fq { flex: 1 1 100px; }
        #_cheats ._ch_nm { flex: 1 1 140px; }
        #_cheats ._ch_fv { color: var(--mk-gold-light); font-weight: 600; font-variant-numeric: tabular-nums; }
        #_cheats ._ch_found { display: flex; flex-direction: column; gap: 4px; padding: 2px 0 8px; border-bottom: 1px solid rgba(255,255,255,0.08); }
        #_cheats ._ch_btn._on { border-color: var(--mk-gold); background: var(--mk-gold-fill); }
        @media (hover: hover) {
            #_cheats ._ch_btn:hover:not(:disabled), #_cheats ._ch_pm:hover:not(:disabled), #_cheats ._ch_chip:hover, #_cheats ._ch_bb:hover, #_cheats ._ch_seg button:hover { background: var(--mk-gold-fill); }
            #_cheats ._ch_btn:hover:not(:disabled) { border-color: var(--mk-gold); }
            #_cheats ._ch_chip:hover, #_cheats ._ch_bb:hover { border-color: var(--mk-gold-line-strong); }
            #_cheats ._ch_chip._on:hover, #_cheats ._ch_onb._has:hover, #_cheats ._ch_undo:hover { border-color: var(--mk-gold); }
            #_cheats ._ch_max:hover:not(:disabled) { color: var(--mk-gold-light); }
        }
        /* Сцены: счёт, клетки (сколько открыто), строка про момент, «Подробнее» */
        #_cheats ._ch_cnt { color: var(--mk-gold-light); font-size: 18px; font-weight: 600; }
        #_cheats ._ch_cells { display: flex; gap: 3px; height: 6px; }
        #_cheats ._ch_cells i { flex: 1 1 0; background: rgba(255,255,255,0.12); }
        #_cheats ._ch_cells i._on { background: var(--mk-gold); }
        #_cheats ._ch_note2 { display: flex; align-items: center; gap: 6px; color: var(--mk-text-dim); font-size: 12px; }
        #_cheats ._ch_note2 svg { width: 14px; height: 14px; }
        #_cheats ._ch_morebtn { display: flex; align-items: center; gap: 6px; min-height: 36px; padding: 0 2px; border: 0; border-top: 1px solid rgba(255,255,255,0.06); background: transparent; color: var(--mk-text-dim); font-size: 13px; cursor: pointer; }
        #_cheats ._ch_morebtn svg { width: 16px; height: 16px; }
        #_cheats ._ch_morebtn._open svg { transform: rotate(180deg); }
        /* Высота окна больше ширины — шторка снизу: до низа картинки игры (growSheet), за ручку — во весь экран; лента значков внизу */
        @media (orientation: portrait) {
            #_cheats { top: auto; left: 0; right: 0; width: auto; bottom: 0; height: var(--ch-h, 50dvh); border-radius: var(--mk-radius-lg, 12px) var(--mk-radius-lg, 12px) 0 0; border-width: 1px 0 0; padding-right: 0; padding-bottom: env(safe-area-inset-bottom); }
            #_cheats._full { height: var(--ch-h, 100dvh); border-radius: 0; border-width: 0; padding-top: env(safe-area-inset-top); }
            #_cheats ._ch_handle { display: flex; }
            #_cheats ._ch_head { padding: 4px 12px 8px; border-bottom: 0; pointer-events: none; }
            #_cheats ._ch_head > * { pointer-events: auto; }
            #_cheats ._ch_title { display: none; }
            #_cheats ._ch_hbtn { display: inline-flex; }
            /* Шагом из карточки в шапке ещё и «‹ Имя»: «Изменения» — одним значком, иначе от заданного поиска видна одна буква */
            #_cheats._step ._ch_hbtn { gap: 0; font-size: 0; }
            /* Экран 320, «Включено: 11»: число важнее стрелки */
            #_cheats ._tighter ._ch_onb { padding: 0 6px; }
            #_cheats ._tighter ._ch_onb svg { display: none; }
            #_cheats ._ch_main { flex-direction: column-reverse; }
            #_cheats ._ch_rail { width: auto; flex-direction: row; padding: 0; border-right: 0; border-top: 1px solid var(--mk-hair); overflow: hidden; }
            /* Ширина — по подписи: поровну «Настройка» на 360 px не помещалась */
            #_cheats ._ch_rb { flex: 1 1 auto; min-width: 44px; min-height: 54px; padding: 6px 0; font-size: 12px; }
            #_cheats ._ch_rb._on { box-shadow: inset 0 2px 0 var(--mk-gold); }
            #_cheats ._ch_rb._last { display: none; }
            #_cheats ._ch_lf { display: none; }
            #_cheats ._ch_ls { display: inline; }
            #_cheats ._ch_h { display: none; }
            #_cheats._edit ._ch_rail, #_cheats._edit ._ch_bar, #_cheats._edit ._ch_sets { display: none; }
        }
        /* Телефон боком: полоса 320, лента слева только значками (56), шапки нет. Крестик — справа в строке меню, а она здесь вверху:
           поверх списка он закрывал бы переключатели и звёзды */
        @media (max-height: 500px) and (orientation: landscape) {
            #_cheats ._ch_head { display: none; padding: 2px 6px 2px 8px; }
            /* Поиск — кнопкой «Поиск» вверху ленты: открыла — над строкой встала шапка с полем и крестиком, на том же месте */
            #_cheats._find ._ch_head, #_cheats._step ._ch_head { display: flex; }
            #_cheats ._ch_rs { display: flex; }
            #_cheats._find ._ch_title { display: none; }
            #_cheats ._ch_x2 { display: flex; position: absolute; top: 2px; right: 6px; z-index: 6; }
            #_cheats._find ._ch_x2, #_cheats._step ._ch_x2 { display: none; }
            #_cheats ._ch_bar { order: -1; }
            #_cheats ._ch_bar1 { top: 0; bottom: auto; padding: 2px 8px; border-top: 0; border-bottom: 1px solid var(--mk-hair); }
            #_cheats:not(._find):not(._step) ._ch_bar1 { padding-right: 56px; }
            #_cheats ._ch_onb[aria-expanded=false] svg { transform: none; }
            #_cheats ._ch_onb[aria-expanded=true] svg { transform: rotate(180deg); }
            #_cheats._sets ._ch_sets { top: var(--ch-bar); bottom: auto; border-top: 0; border-bottom: 1px solid var(--mk-line-window); }
            #_cheats ._ch_bb { padding: 0 6px 0 10px; }
            /* Рядом с крестиком и «Включено: 3» четыре шага не помещаются: шаг — кнопкой, нажали — строка стала выбором шага */
            #_cheats ._ch_stepb { display: inline-flex; }
            #_cheats ._ch_sl, #_cheats ._ch_br ._ch_seg, #_cheats ._steps ._ch_bl, #_cheats ._steps ._ch_stepb { display: none; }
            #_cheats ._steps ._ch_br ._ch_seg { display: flex; }
            #_cheats ._steps ._ch_br { margin-left: 0; }
            #_cheats ._tight ._ch_stepb ._ch_w { display: none; }
            #_cheats ._tight ._ch_stepb ._ch_ws { display: inline; }
            #_cheats ._tighter ._ch_stepb { gap: 0; padding: 0 8px; }
            #_cheats ._tighter ._ch_stepb svg { display: none; }
            /* Раскрыто: справа ещё «Снять всё» или «Отменить» — число включённых видно и по строкам списка */
            #_cheats._sets ._ch_onb ._ch_n, #_cheats ._ch_br ._ch_undo small, #_cheats._sets ._ch_br ._ch_undo svg { display: none; }
            #_cheats._sets ._ch_bar1 { gap: 4px; }
            #_cheats._sets ._ch_br ._ch_bb { padding: 0 8px; }
            /* Длинное сообщение — во всю ширину, кнопка под ним */
            #_cheats ._ch_bar1._long { flex-wrap: wrap; }
            #_cheats ._long ._ch_note._show { flex: 1 0 100%; }
            /* «Изменения»: слева в строке у крестика — «Назад» */
            #_cheats._hist:not(._find):not(._step) ._ch_bar:not(._said) { display: block; visibility: hidden; }
            #_cheats:not(._find):not(._step) ._ch_top { position: absolute; top: 0; left: 0; right: 56px; z-index: 1; height: 48px; margin: 0; padding: 0 0 0 8px; flex-wrap: nowrap; }
            #_cheats ._ch_body { padding: 4px 8px 8px; gap: 8px; }
            /* Строка с числом: снежинка и ★ — на линии названия, иначе за край уходят обе */
            #_cheats ._ch_nr, #_cheats ._ch_tg, #_cheats ._ch_item { position: relative; margin: 0; padding-left: 4px; padding-right: 0; }
            #_cheats ._ch_nr > ._ch_ctl > ._ch_star, #_cheats ._ch_nr._star > ._ch_star { position: absolute; top: 0; right: 0; height: 40px; }
            /* Выбор из трёх («Добыча»): со звёздочкой в строке не помещается — название своей строкой, как у чисел */
            #_cheats ._ch_nr._star > ._ch_rl { flex: 1 0 100%; padding-right: 48px; }
            #_cheats ._ch_nr > ._ch_ctl > ._ch_frz:not(:last-child) { right: 44px; }
            #_cheats ._ch_nr._ch_item > ._ch_rl { flex: 1 0 100%; min-height: 34px; padding-right: 48px; justify-content: center; }
            #_cheats ._ch_nr._frz > ._ch_rl { padding-right: 92px; }
            /* «Бессмертие»: в 247 px пояснение и выбор героя рядом с переключателем не встают — выбор своей строкой ниже */
            #_cheats ._scoped ._ch_rl { flex-wrap: wrap; }
            #_cheats ._scoped ._ch_rl ._ch_dim { white-space: normal; }
            #_cheats ._ch_tg._scoped > ._ch_toggle { flex-basis: calc(100% - 50px); }
            #_cheats ._scoped > ._ch_seg { position: static; order: 3; max-width: 100%; margin: 2px 0 6px; }
            #_cheats ._ch_btns > ._ch_btn { padding: 0 8px; }
            /* Четверо героев в ряд: с обычными полями имени рядом со щитом бессмертия не оставалось места */
            #_cheats ._ch_seg._heroes button { flex-basis: 60px; padding: 6px 4px; }
            #_cheats ._ch_seg._many button { flex-basis: 56px; }
            #_cheats ._ch_hl ._ch_w { display: none; }
            #_cheats ._ch_hl ._ch_ws { display: inline; }
            #_cheats ._ch_seg._heroes svg { width: 14px; height: 14px; }
            /* Четыре слова в ряд не помещаются — два на два */
            #_cheats ._ch_wide ._ch_seg._four { display: grid; grid-template-columns: 1fr 1fr; }
            #_cheats ._ch_seg._four button:nth-child(odd) { border-left: 0; }
            #_cheats ._ch_seg._four button:nth-child(n+3) { border-top: 1px solid var(--mk-gold-line); }
            #_cheats ._ch_rail { width: 56px; padding: 0; }
            #_cheats ._ch_rb { min-height: 44px; padding: 4px 2px; gap: 2px; font-size: 10px; }
            /* Подписи ленты — только читалке экрана: в 56 px слово не влезает */
            #_cheats ._ch_rb > span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
            #_cheats ._ch_rb._ch_rs { font-size: 0; }
            #_cheats ._ch_rb svg { width: 20px; height: 20px; }
            #_cheats ._ch_h { display: none; }
        }
        /* Цели на пальце — от 44 px; телефон боком — тоже палец */
        @media (orientation: portrait), (max-height: 500px), (pointer: coarse) {
            #_cheats { --ch-bar: 59px; }
            #_cheats ._ch_bb { height: 44px; }
            /* «Отменить» — в две строки: слово и прежнее значение */
            #_cheats ._ch_undo { gap: 8px; padding: 0 12px 0 10px; font-size: 14px; }
            #_cheats ._ch_undo > span, #_cheats ._ch_undo small { display: block; }
            #_cheats ._ch_undo small { margin-top: 2px; }
            #_cheats ._ch_seg button { min-width: 44px; }
            #_cheats ._ch_x { width: 44px; height: 44px; }
            #_cheats ._ch_hbtn, #_cheats ._ch_chip, #_cheats ._ch_btn, #_cheats ._ch_back { min-height: 44px; }
            #_cheats ._ch_seg button { min-height: 44px; }
            #_cheats ._ch_seg._heroes button { min-height: 48px; }
            #_cheats ._scoped ._ch_toggle { min-height: 76px; }
            #_cheats ._ch_pm { width: 44px; min-height: 44px; }
            #_cheats ._ch_val, #_cheats input._ch_val { min-height: 44px; min-width: 60px; }
            #_cheats ._ch_rl { flex-basis: 72px; }
            #_cheats ._ch_max { min-height: 44px; min-width: 48px; }
            #_cheats ._ch_toggle { min-height: 44px; }
            #_cheats ._ch_i { width: 44px; height: 44px; margin: -10px; }
            #_cheats ._ch_item ._ch_btn { min-height: 44px; }
            #_cheats input[type=text], #_cheats input[type=number], #_cheats input[inputmode] { min-height: 44px; }
            #_cheats ._ch_map { min-height: 44px; }
            #_cheats ._ch_rb { min-height: 54px; }
            #_cheats ._ch_onrow { min-height: 52px; }
            #_cheats ._ch_again { min-height: 44px; padding: 0 8px; }
            #_cheats ._ch_star { width: 44px; height: 44px; }
            #_cheats ._ch_map ._ch_star { width: 44px; height: 44px; margin: -8px -8px -8px 0; }
            #_cheats ._ch_qx { width: 44px; }
            #_cheats ._ch_morebtn { min-height: 44px; }
        }
        /* Телефон боком: кнопок ленты девять, высота экрана 390 — ровно 44 px на кнопку (правило стоит после «целей на пальце»,
           иначе они его перебивают), подписи короткие */
        @media (max-height: 500px) and (orientation: landscape) {
            #_cheats { --ch-bar: 49px; }
            #_cheats ._ch_undo { padding: 0 10px 0 8px; }
            #_cheats ._scoped ._ch_toggle { min-height: 44px; }
            #_cheats ._ch_rail { overflow-y: auto; }
            #_cheats ._ch_rb { min-height: 44px; flex: none; padding: 2px 2px; gap: 1px; }
            #_cheats ._ch_rb svg { width: 18px; height: 18px; }
            #_cheats ._ch_lf { display: none; }
            #_cheats ._ch_ls { display: inline; }
        }
        @media (max-width: 374px) {
            #_cheats ._ch_bar1 { gap: 6px; }
            #_cheats ._ch_undo { gap: 6px; padding: 0 8px; }
            #_cheats ._ch_btns > ._ch_btn { gap: 4px; padding: 0 6px; }
        }
    `;

    // Значки — простые линии 24×24, как в rpg-fixes
    const ICONS = {
        heroes: '<circle cx="8.5" cy="8.5" r="3"/><circle cx="16.5" cy="10" r="2.5"/><path d="M3 19c.6-3 2.8-4.6 5.5-4.6S13.4 16 14 19M15 14.6a5 5 0 0 1 1.5-.2c2.3 0 4 1.4 4.5 4"/>',
        things: '<path d="M5 8.5h14l-1.2 11.5H6.2z"/><path d="M9 8.5V7a3 3 0 0 1 6 0v1.5"/>',
        battle: '<path d="M4.5 4.5l10 10M19.5 4.5l-10 10"/><path d="M12.5 17.5l5-5M6.5 12.5l5 5"/><path d="M15.5 15.5l4 4M8.5 15.5l-4 4"/>',
        map: '<path d="M3 6.5l6-2.5 6 2.5 6-2.5v13.5l-6 2.5-6-2.5-6 2.5z"/><path d="M9 4v13.5M15 6.5V20"/>',
        scenes: '<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><path d="M7.5 4.5v15M16.5 4.5v15M3.5 9.5h4M3.5 14.5h4M16.5 9.5h4M16.5 14.5h4"/>',
        tune: '<path d="M4 7h9M18 7h2M4 17h3M11 17h9"/><circle cx="15.5" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>',
        clock: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4v4h4"/><path d="M12 8.5V12l2.8 1.8"/>',
        close: '<path d="M6 6l12 12M18 6L6 18"/>',
        shield: '<path d="M12 3.2l7 2.8v5.6c0 4.4-3 7.7-7 9.2-4-1.5-7-4.8-7-9.2V6z"/>',
        heal: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.2 4.2 0 0 1 12 7.3a4.2 4.2 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z"/><path d="M12 10.5v5M9.5 13h5"/>',
        cure: '<path d="M12 3.8s-5.5 6.1-5.5 10a5.5 5.5 0 0 0 11 0c0-3.9-5.5-10-5.5-10z"/><path d="M4.5 4.5l15 15"/>',
        minus: '<path d="M6 12h12"/>',
        plus: '<path d="M12 6v12M6 12h12"/>',
        undo: '<path d="M9 5.5L4.5 10 9 14.5"/><path d="M5 10h9.5a5 5 0 0 1 0 10H12"/>',
        book: '<path d="M5 4.5h10.5a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h10.5M9 8.5h6"/>',
        feather: '<path d="M19.5 4.5c-7 0-12 4.5-12 11.5V20"/><path d="M7.5 15.5c5 0 9.5-3.5 11-9"/><path d="M11 12.5h4"/>',
        info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>',
        down: '<path d="M7 9.5l5 5 5-5"/>',
        back: '<path d="M14.5 6l-6 6 6 6"/>',
        flag: '<path d="M5.5 21V4"/><path d="M5.5 4.5h12l-2.5 4 2.5 4h-12"/>',
        xcirc: '<circle cx="12" cy="12" r="8.5"/><path d="M9.2 9.2l5.6 5.6M14.8 9.2l-5.6 5.6"/>',
        pin: '<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
        bolt: '<path d="M13 3L5.5 13.5H11L10 21l7.5-10.5H12z"/>',
        star: '<path d="M12 3.6l2.5 5.2 5.7.8-4.1 4 1 5.7L12 16.6l-5.1 2.7 1-5.7-4.1-4 5.7-.8z"/>',
        search: '<circle cx="10.5" cy="10.5" r="5.8"/><path d="M15 15l5 5"/>',
        hash: '<path d="M9 4L7.5 20M16.5 4L15 20M4.5 9h15M4 15h15"/>',
        edit: '<path d="M4.5 19.5l1-4.2L16 4.8a1.8 1.8 0 0 1 2.6 0l.6.6a1.8 1.8 0 0 1 0 2.6L8.7 18.5z"/><path d="M14.5 6.5l3 3"/>',
        snow: '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9"/><path d="M9.5 4.8L12 6.5l2.5-1.7M9.5 19.2l2.5-1.7 2.5 1.7"/>',
        unlock: '<rect x="5" y="10.5" width="14" height="9.5" rx="1.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 6.8-1.2"/>',
        bookmark: '<path d="M7 4.5h10V20l-5-3.8L7 20z"/>',
    };
    const icon = (name) => {
        const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        node.setAttribute('viewBox', '0 0 24 24');
        node.setAttribute('aria-hidden', 'true');
        node.innerHTML = ICONS[name] || '';
        return node;
    };

    let root = null;
    let body = null;
    const toTop = () => { if (body) body.scrollTop = 0; };
    let bar = null;          // строка у ленты (renderBar) и её части: слева, сообщение, справа
    let barL = null;
    let note = null;
    let barR = null;
    let setsBox = null;      // раскрытое «Наборы» / «Включено»
    let qInput = null;       // поле поиска сверху
    let qClear = null;
    let backBtn = null;      // «‹ Имя» в шапке: открыли шагом из карточки «Кто есть кто»
    let slot = null;         // место плашки после P в панели
    let rail = null;
    let editBar = null;
    let tab = 'heroes';
    let view = 'tabs';       // tabs — разделы, history — «Последние изменения»
    let sheetFull = false;   // шторка на телефоне: false — до низа картинки (growSheet), true — во весь экран
    let keyboard = 0;        // высота клавиатуры телефона (visualViewport), px
    // Шаг чисел — общий на всю панель, помним на игру (тот же ключ, что у отмеченного — шаг 2)
    const starsKey = () => `rpgCheatsStars_${(window.__RPG && window.__RPG.id) || location.pathname}`;
    const readStars = () => { try { return JSON.parse(localStorage.getItem(starsKey()) || '{}') || {}; } catch (e) { return {}; } };
    const writeStars = (patch) => { try { localStorage.setItem(starsKey(), JSON.stringify({ ...readStars(), ...patch })); } catch (e) { /* без хранилища — до перезапуска */ } };
    const STEPS = [1, 10, 100, 1000];
    // ★: что человек отметил в этой игре — читы, вещи (i12, w3, a5), числа, переключатели, карты. Лежит рядом с шагом чисел
    const STAR_KINDS = ['cheats', 'items', 'vars', 'sw', 'maps'];
    const starList = (kind) => { const l = readStars()[kind]; return Array.isArray(l) ? l : []; };
    const isStarred = (kind, id) => starList(kind).some((x) => String(x) === String(id));
    const starCount = () => STAR_KINDS.reduce((n, k) => n + starList(k).length, 0);
    function toggleStar(kind, id) {
        const list = starList(kind);
        writeStars({ [kind]: isStarred(kind, id) ? list.filter((x) => String(x) !== String(id)) : [...list, id] });
    }
    // Свои подписи чисел и переключателей («Любовь Селесты») — без нейросети и без денег; поиск находит и их
    const ownLabels = (kind) => { const l = (readStars().labels || {})[kind === 'vars' ? 'v' : 's']; return l && typeof l === 'object' ? l : {}; };
    function setOwnLabel(kind, id, text) {
        const st = readStars();
        const labels = { v: { ...((st.labels || {}).v || {}) }, s: { ...((st.labels || {}).s || {}) } };
        const key = kind === 'vars' ? 'v' : 's';
        const t = String(text || '').trim();
        if (t) labels[key][id] = t; else delete labels[key][id];
        writeStars({ labels });
    }
    const state = { actor: 0, step: STEPS.includes(Number(readStars().step)) ? Number(readStars().step) : 1, godScope: 'all', itemKind: 'items', itemQuery: '', varKind: 'vars', varQuery: '', varGroup: 'all',
        mapQuery: '', mapPick: 0, mapOpen: false, onOpen: false, stepOpen: false, scenesMore: false, query: '' };
    // Свернуть раскрытое в строке: список наборов и включённого, а лёжа — ещё и выбор шага
    const fold = () => Object.assign(state, { onOpen: false, stepOpen: false });

    const el = (tag, props = {}, kids = []) => {
        const node = document.createElement(tag);
        for (const [k, v] of Object.entries(props)) {
            if (k === 'class') node.className = v;
            else if (k === 'text') node.textContent = v;
            else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
            else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? '' : v);
        }
        for (const kid of [].concat(kids)) if (kid) node.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
        return node;
    };
    // Шторка — по тому же правилу, что место П у rpg-fixes: высота окна больше ширины. По ширине (760 px) телефон лёжа 667×375 получал
    // шторку, после которой игре оставалось 165 px
    const sheet = () => typeof matchMedia === 'function' && matchMedia('(orientation: portrait)').matches;

    // Число в границах: delta — на сколько сдвинуть (0 — просто привести к границам). max без предела (Infinity, null) — только снизу
    function clampStep(value, delta, min, max) {
        let v = Number(value) + Number(delta || 0);
        if (!Number.isFinite(v)) v = min;
        v = Math.round(v);
        if (max != null && Number.isFinite(max)) v = Math.min(max, v);
        return Math.max(min, v);
    }

    // История изменений (до 20, новые первыми): запись {id, at, label, was, now, undo, sys, oneWay, warn, undone}.
    // Отмена годится, пока это та же игра: запись помнит $gameSystem, а загрузили другой сейв — «Отменить» гаснет
    const history = [];
    let historySeq = 0;
    let lastChange = null;   // {cid, e, until}: что только что поменяли — подсветка строки и «Отменить» в строке у ленты, 6 с
    const curSys = () => (typeof $gameSystem !== 'undefined' ? $gameSystem : null);
    const fmtVal = (v) => (typeof v === 'number' ? num(v) : String(v));
    function record(meta, undo) {
        const sys = undo.anySave ? null : curSys();
        // Второе нажатие по тому же числу подряд — та же запись: 25 нажатий «+» занимали весь список, и каким число было сначала,
        // не узнать. Отмены — цепочкой, новая первой: снимок героя и вещи (возвращаются разницей) придут к первому значению
        const prev = history[0];
        if (prev && meta.cid && prev.cid === meta.cid && prev.sys === sys && !prev.undone && !prev.oneWay && !undo.oneWay && meta.was != null && prev.now === meta.was && Date.now() - prev.at < 6000) {
            const older = prev.undo;
            Object.assign(prev, { at: Date.now(), now: meta.now, undo: () => { undo(); older(); } });
            keepChange({ cid: meta.cid, e: prev }, 6000);
            return prev;
        }
        const e = { id: ++historySeq, at: Date.now(), label: undo.label || meta.label || '', was: meta.was, now: meta.now, undo, cid: meta.cid || '', sys, oneWay: !!undo.oneWay, warn: !!undo.warn, ask: undo.ask || '', undoText: undo.undoText || '', undone: false };
        history.unshift(e);
        history.length = Math.min(history.length, 20);
        keepChange({ cid: meta.cid || '', e }, 6000);
        return e;
    }
    // Сколько строка подсвечена и «Отменить» стоит в строке у ленты
    function keepChange(what, ms) {
        lastChange = { ...what, until: Date.now() + ms };
        clearTimeout(keepChange.t);
        keepChange.t = setTimeout(() => {
            lastChange = null;
            if (!root) return;
            renderBar();
            // Список заново не рисуем, только гасим подсветку: касание, начатое в этот миг, пришлось бы на снятую кнопку, а поле
            // потеряло бы ввод. В «Изменениях» погас ещё и вопрос «Точно…» — там перерисовать
            body.querySelectorAll('._ch_flash').forEach((n) => n.classList.remove('_ch_flash'));
            if (window.__rpgCheatsOpen && view === 'history') render();
        }, ms);
    }
    const askedNow = (e) => !!e.asked && Date.now() - e.asked < 8000;
    function undoEntry(e) {
        if (e.undone || e.oneWay) return;
        if (e.sys && e.sys !== curSys()) { flash(T.other_save); return; }
        // Откат точкой: всё после неё пропадёт — спрашиваем вторым нажатием
        if (e.ask && !askedNow(e)) { e.asked = Date.now(); keepChange({ cid: '', e }, 8000); render(); return; }
        let r;
        try { r = e.undo(); } catch (err) { flash(String(err && err.message || err)); render(); return; }
        // Откат точкой идёт по сети и при неудаче отдаёт false: запись остаётся, нажать можно ещё раз
        if (r && typeof r.then === 'function') {
            r.then((ok) => { if (ok === false) flash(T.undo_failed); else { e.undone = true; flash(T.undone); if (lastChange && lastChange.e === e) lastChange = null; } render(); })
                .catch((err) => { flash(String(err && err.message || err)); render(); });
            return;
        }
        e.undone = true;
        flash(T.undone);
        if (lastChange && lastChange.e === e) lastChange = null;
        render();
    }
    const rowOf = (cid, box = body) => (box && cid ? [...box.querySelectorAll('[data-cid]')].find((n) => n.dataset.cid === cid) : null);
    // Нажатая строка остаётся под пальцем: строка состояний или фактов над ней могла стать выше — на столько же прокручиваем. Safari
    // сам так не умеет, а Chrome — не от самого верха, поэтому его способ выключен (overflow-anchor)
    function holdRow(cid) {
        const row = rowOf(cid);
        if (!row) return () => {};
        const top = row.getBoundingClientRect().top;
        return () => {
            const now = window.__rpgCheatsOpen && rowOf(cid);
            if (now) body.scrollTop += now.getBoundingClientRect().top - top;
        };
    }
    // Изменение: сделать, записать в историю (если действие вернуло отмену), показать «Готово» и подсветить строку cid
    function change({ cid, label, read, fn, msg = T.done }) {
        const stay = holdRow(cid);
        let was = null;
        try { was = read ? read() : null; } catch (e) { was = null; }
        try {
            const undo = fn();
            if (typeof undo === 'function') {
                let now = null;
                try { now = read ? read() : null; } catch (e) { now = null; }
                record({ cid, label, was, now }, undo);
            }
            flash(msg);
        } catch (e) { flash(String(e && e.message || e)); }
        render();
        stay();
    }
    // Сообщение в строке у ленты. hold — не гаснет само (пока идёт поиск); flash — гаснет: длинную подсказку («сохранись…») держим
    // дольше, её надо успеть прочитать
    let said = null;   // [текст или узел, …]
    function say(kids, ms) {
        clearTimeout(say.t);
        said = kids;
        if (ms) say.t = setTimeout(() => say(null), ms);
        renderBar();
    }
    const hold = (kids) => say([].concat(kids).filter(Boolean));
    const flash = (msg) => say([msg], Math.max(2500, String(msg).length * 60));
    // Действие → перерисовать вкладку и показать «Готово» (или ошибку — в игре бывает всякое)
    const act = (fn, msg = T.done, meta = {}) => () => change({ ...meta, fn, msg });
    const btn = (label, fn, opts = {}) => el('button', { type: 'button', class: '_ch_btn', disabled: opts.disabled, title: opts.title, onclick: act(fn, opts.msg, { label: opts.label || (typeof label === 'string' ? label : ''), cid: opts.cid }) },
        [opts.icon ? icon(opts.icon) : null, label]);
    const chips = (items, current, onPick) => el('div', { class: '_ch_chips' }, items.map(([key, label]) =>
        el('button', { type: 'button', class: `_ch_chip${key === current ? ' _on' : ''}`, onclick: () => { onPick(key); render(); } }, label)));
    // Выбор из нескольких в одной рамке; onPick сам решает, перерисовывать ли (по умолчанию — да)
    const seg = (items, current, onPick, cls = '') => el('div', { class: `_ch_seg ${cls}`, role: 'group' }, items.map(([key, label]) =>
        el('button', { type: 'button', class: key === current ? '_on' : '', 'aria-pressed': String(key === current), onclick: () => onPick(key) }, label)));
    // Значок «i»: нажали — текст раскрылся под строкой, ещё раз — убрался
    const infoBtn = (text) => {
        const b = el('button', { type: 'button', class: '_ch_i', 'aria-label': T.hint_btn, 'aria-expanded': 'false', onclick: () => {
            const host = b.closest('._ch_item, ._ch_nr, ._ch_tg, ._ch_row');
            if (!host) return;
            const old = host.querySelector(':scope > ._ch_info');
            if (old) { old.remove(); b.setAttribute('aria-expanded', 'false'); return; }
            host.appendChild(el('div', { class: '_ch_info', role: 'note' }, text));
            b.setAttribute('aria-expanded', 'true');
        } }, icon('info'));
        return b;
    };
    // Переключатель. cid — чтобы после нажатия строка вспыхнула; hint — текст под названием;
    // square — для длинных списков: квадрат слева вместо переключателя справа
    const toggle = (label, on, fn, hint, square, cid) => {
        const button = el('button', { type: 'button', class: `_ch_toggle${on ? ' _on' : ''}${square ? ' _sq' : ''}`, 'aria-pressed': String(on), title: square ? hint : undefined,
            onclick: act(() => fn(!on), T.done, { label: typeof label === 'string' ? label : '', cid }) },
        square ? [el('span', { class: '_ch_sw' }), el('span', { class: '_ch_grow' }, label)]
            : [el('span', { class: '_ch_rl' }, [el('span', { class: '_ch_rt' }, label), hint ? el('span', { class: '_ch_dim' }, hint) : null]), el('span', { class: '_ch_sw' })]);
        return square ? button : el('div', { class: '_ch_tg', 'data-cid': cid }, button);
    };
    // Числа, которые меняет сама игра (HP, деньги), — обновляются на месте, без перерисовки вкладки: перерисовка
    // между касанием и отпусканием пальца съела бы нажатие кнопки
    let lives = [];
    // Строка фактов («Уровень 1», «HP 450/450»): массив — каждый факт своим словом с промежутком, без точек между ними
    const paint = (node, v) => {
        if (!Array.isArray(v)) { node.textContent = v; return; }
        node.textContent = '';
        for (const x of v) node.appendChild(el('span', {}, x));
    };
    const live = (node, text) => { paint(node, text()); lives.push([node, text]); return node; };
    const section = (label, kids) => el('div', { class: '_ch_sec' }, [label ? el('div', { class: '_ch_label' }, label) : null, ...kids]);
    const row = (kids) => el('div', { class: '_ch_row' }, kids);

    // Одно правило для чисел: [−] значение [+], «Макс»; шаг — общий (1/10/100/1000). «−» гаснет на нижней границе, «+» и
    // «Макс» — на верхней; нажал на число — точное значение (inputmode=numeric: на телефоне цифры). apply(v) — действие
    // (возвращает отмену), meta.label — как запись называется в «Последних изменениях». max без предела — «Макс» не показываем
    function numRow({ cid, label, orig, tech, sub, hint, get, min = 0, max, apply, meta = {}, star, extra = [] }) {
        const cur = get();
        const hasMax = max != null && Number.isFinite(max);
        const go = (target) => {
            const t = clampStep(target, 0, min, max);
            if (t === get()) return;
            change({ cid, label: meta.label || label, read: get, fn: () => apply(t) });
        };
        const minus = el('button', { type: 'button', class: '_ch_pm', 'aria-label': T.n_less, disabled: cur <= min, onclick: () => go(get() - state.step) }, icon('minus'));
        const plus = el('button', { type: 'button', class: '_ch_pm', 'aria-label': T.n_more, disabled: hasMax && cur >= max, onclick: () => go(get() + state.step) }, icon('plus'));
        const shown = el('span', {});
        const val = el('button', { type: 'button', class: '_ch_val', 'aria-label': `${label}: ${T.num_edit}`, onclick: () => startEdit() }, shown);
        live(shown, () => num(get()));
        function startEdit() {
            const raw = String(get());
            const commit = (text) => { const n = Number(String(text).replace(/[\s ]/g, '').replace(',', '.')); if (Number.isFinite(n)) go(n); };
            if (sheet()) { openEditor({ label, hint: T.num_exact(num(min), hasMax ? num(max) : null), value: raw, max: hasMax ? max : null, commit }); return; }
            const input = el('input', { type: 'text', class: '_ch_val', inputmode: 'numeric', enterkeyhint: 'done', pattern: '[0-9]*', 'aria-label': label, value: raw });
            let done = false;
            const finish = (ok) => { if (done) return; done = true; if (ok) commit(input.value); else render(); };
            input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); } });
            input.addEventListener('blur', () => finish(true));
            val.replaceWith(input);
            input.focus();
            input.select();
        }
        const ctl = [hint ? infoBtn(hint) : null, el('div', { class: '_ch_stepper' }, [minus, val, plus])];
        if (hasMax) ctl.push(el('button', { type: 'button', class: '_ch_max', disabled: cur >= max, onclick: () => go(max) }, T.max));
        ctl.push(...extra.filter(Boolean));
        if (star) ctl.push(starBtn(star[0], star[1]));
        return el('div', { class: `_ch_nr _ch_item${extra.some(Boolean) ? ' _frz' : ''}`, 'data-cid': cid }, [el('div', { class: '_ch_rl' }, [el('span', { class: `_ch_rt${tech ? ' _ch_tech' : ''}`, title: hint }, [label, orig ? el('span', { class: '_ch_orig' }, orig) : null]), el('div', { class: '_ch_rsub' }, sub ? [sub] : [])]), el('div', { class: '_ch_ctl' }, ctl)]);
    }
    // Полоса «своё число» над клавиатурой телефона
    let editing = null;
    function openEditor(spec) {
        editing = spec;
        editBar.replaceChildren();
        const input = el('input', { type: 'text', inputmode: 'numeric', enterkeyhint: 'done', pattern: '[0-9]*', 'aria-label': spec.label, value: spec.value });
        const done = () => { const s = editing; closeEditor(); if (s) s.commit(input.value); };
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); done(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeEditor(); } });
        const kids = [el('div', { class: '_ch_rl _ch_grow' }, [el('span', { class: '_ch_rt' }, spec.label), el('span', { class: '_ch_dim' }, spec.hint)]), input];
        if (spec.max != null) kids.push(el('button', { type: 'button', class: '_ch_btn', onclick: () => { input.value = String(spec.max); input.focus(); } }, T.max));
        kids.push(el('button', { type: 'button', class: '_ch_btn', onclick: done }, T.num_done));
        editBar.append(...kids);
        editBar.classList.add('_open');
        root.classList.add('_edit');
        input.focus();
        input.select();
        reserve();
    }
    function closeEditor() {
        editing = null;
        // Не открыт — и место просить незачем: каждая просьба перемеряет картинку (growSheet), а меню при открытии зовёт это первым делом
        if (!editBar || !editBar.classList.contains('_open')) return;
        editBar.classList.remove('_open');
        editBar.replaceChildren();
        if (root) root.classList.remove('_edit');
        reserve();
    }

    // ------------------------------------------------------------------------------------------------------------
    // Реестр читов: у каждого постоянный id и вкладка (по цели игрока). Из него строятся вкладки; ★ и поиск по всему (шаг 2) —
    // читают его же. kind: toggle — включил/выключил, action — один раз, number — точное число, choice — выбор из нескольких.
    // group — подзаголовок внутри вкладки; words — чем ещё его найти. Списки (предметы, переменные, сцены, карты) — не здесь:
    // их рисует вкладка
    // ★ в конце строки: отметить / снять. after — что перерисовать (по умолчанию вкладку; список карт перерисовывает себя сам)
    const starBtn = (kind, id, after = () => render()) => {
        const on = isStarred(kind, id);
        const b = el('button', { type: 'button', class: `_ch_star${on ? ' _on' : ''}`, 'aria-pressed': String(on), 'aria-label': on ? T.star_del : T.star_add, title: on ? T.star_del : T.star_add,
            onclick: (e) => { e.stopPropagation(); toggleStar(kind, id); after(); } }, icon('star'));
        return b;
    };
    // Звезда у уже готовой строки: у переключателя — справа от него, у строки с числом — в конец органов управления, у широкого
    // выбора — рядом с названием (сам выбор уходит под него), у ряда кнопок — справа (кнопки в своей обёртке переносятся без неё)
    function withStar(node, kind, id) {
        if (!node || !node.classList) return node;
        const b = starBtn(kind, id);
        const ctl = node.querySelector(':scope > ._ch_ctl');
        if (node.classList.contains('_ch_tg')) { node.classList.add('_star'); node.appendChild(b); }
        else if (ctl) ctl.appendChild(b);
        else if (node.classList.contains('_ch_wide')) node.querySelector('._ch_rl').after(b);
        else if (node.classList.contains('_ch_row')) { node.classList.add('_star'); node.append(el('div', { class: '_ch_btns' }, [...node.childNodes]), b); }
        else { node.classList.add('_star'); node.appendChild(b); }
        return node;
    }
    // Значок заморозки у числа: у денег — всегда, у переменной — когда заморожена (снять)
    const frzBtn = (on, name, flip) => el('button', { type: 'button', class: `_ch_star _ch_frz${on ? ' _on' : ''}`, 'aria-pressed': String(on), 'aria-label': `${on ? T.unfreeze : T.freeze}: ${name}`, title: on ? T.unfreeze : T.freeze,
        onclick: (e) => { e.stopPropagation(); change({ label: on ? T.c_unfreeze(name) : T.c_freeze(name), fn: () => flip(!on) }); } }, icon('snow'));
    const members = () => (hasParty() ? $gameParty.members() : []);
    const curActor = () => { const m = members(); return m[Math.min(state.actor, m.length - 1)]; };
    const onMapNow = () => typeof SceneManager !== 'undefined' && typeof Scene_Map !== 'undefined' && SceneManager._scene instanceof Scene_Map;
    const inBattleNow = () => typeof $gameParty !== 'undefined' && !!$gameParty && typeof $gameParty.inBattle === 'function' && $gameParty.inBattle();
    const enemyCount = () => (inBattleNow() && typeof $gameTroop !== 'undefined' && $gameTroop && $gameTroop.aliveMembers ? $gameTroop.aliveMembers().length : 0);
    const finiteMax = (v) => (Number.isFinite(v) ? v : undefined);
    const heroName = (a) => plain(a.name()) || `#${a.actorId()}`;

    // Бессмертие: «весь отряд» или «только выбранный герой»; включено, когда оно есть у всех, кого выбрали
    const godSet = (list, on) => { const undos = list.map((a) => actions.setGod(a, on)); return () => undos.reverse().forEach((u) => u()); };
    const godTargets = () => (state.godScope === 'all' ? members() : [curActor()]);

    // Выбор «как в игре / …» для режима: items — [[значение, подпись]]; do(v) — действие (возвращает отмену)
    const choiceRow = ({ id, label, rec, sub, items, current, get = () => current, apply, wide }) => el('div', { class: `_ch_nr${wide ? ' _ch_wide' : ''}`, 'data-cid': id }, [
        el('div', { class: '_ch_rl' }, [el('span', { class: '_ch_rt' }, label), el('div', { class: '_ch_rsub' }, sub ? [sub] : [])]),
        el('div', { class: '_ch_flow' }, [seg(items, current, (v) => { if (v !== current) change({ cid: id, label: rec || label, read: () => (items.find(([k]) => k === get()) || [])[1], fn: () => apply(v) }); }, items.length === 4 ? '_fit _four' : '_fit')])]);
    const rateItems = (kind) => RATE_STEPS[kind].map((v) => [v, `×${v}`]);
    const rateChoice = (kind, label, sub) => choiceRow({ id: `${kind}_rate`, label, sub, items: rateItems(kind), current: mode[kind], get: () => mode[kind], apply: (v) => actions.rate(kind, v) });
    const SPEEDS = [3, 4, 5, 6];
    const speedWord = (v) => T.speed_words[SPEEDS.indexOf(v)] || v;

    const CHEATS = [
        { id: 'god', tab: 'heroes', kind: 'toggle', label: () => T.god, words: () => 'god immortal invincible бессмертие бессмертный неуязвимость неуязвимый unsterblich unverwundbar', build() {
            const targets = godTargets();
            const on = targets.length > 0 && targets.every((a) => actions.isGod(a));
            const line = toggle(T.god, on, (want) => godSet(godTargets(), want), T.god_hint, false, 'god');
            line.classList.add('_scoped');
            line.appendChild(seg([['all', T.scope_all], ['one', T.scope_one(heroName(curActor()))]], state.godScope, (v) => { state.godScope = v; render(); }, '_fit'));
            return [line];
        } },
        { id: 'heal', tab: 'heroes', kind: 'action', label: () => T.heal_all, words: () => 'heal hp mp лечение лечить вылечить здоровье восстановить heilen gesundheit', build: () => [row([btn(T.heal_all, actions.heal, { icon: 'heal', cid: 'heal', label: T.c_heal }), btn(T.clear_states, actions.clearStates, { icon: 'cure', cid: 'clear_states', label: T.c_clear })]),
            el('div', { class: '_ch_dim' }, T.heal_hint)] },
        { id: 'level', tab: 'heroes', kind: 'number', label: () => T.level, words: () => 'level lvl уровень levelup stufe', build() {
            const a = curActor();
            return [numRow({ cid: `level:${a.actorId()}`, label: T.level, get: () => a.level, min: 1, max: finiteMax(typeof a.maxLevel === 'function' ? a.maxLevel() : 99),
                apply: (v) => actions.level(a, v - a.level), meta: { label: T.c_level(heroName(a)) } })];
        } },
        { id: 'exp', tab: 'heroes', kind: 'number', label: () => T.exp, words: () => 'exp xp experience опыт erfahrung ep', build() {
            const a = curActor();
            const top = typeof a.maxLevel === 'function' && typeof a.expForLevel === 'function' ? finiteMax(a.expForLevel(a.maxLevel())) : undefined;
            const next = el('span', {});
            live(next, () => (typeof a.nextRequiredExp === 'function' && a.level < (typeof a.maxLevel === 'function' ? a.maxLevel() : 99) ? T.exp_next(a.nextRequiredExp(), a.level + 1) : ''));
            return [numRow({ cid: `exp:${a.actorId()}`, label: T.exp, sub: next, get: () => a.currentExp(), min: 0, max: top, apply: (v) => actions.exp(a, v - a.currentExp()), meta: { label: T.c_exp(heroName(a)) } })];
        } },
        ...Array.from({ length: 8 }, (_, i) => ({ id: `param${i}`, tab: 'heroes', kind: 'number', group: () => T.stats, label: () => T.params[i], words: () => `${TEXT.ru.params[i]} ${TEXT.en.params[i]} ${TEXT.de.params[i]}`, build() {
            const a = curActor();
            const top = typeof a.paramMax === 'function' ? finiteMax(a.paramMax(i)) : undefined;
            return [numRow({ cid: `param${i}:${a.actorId()}`, label: T.params[i], get: () => a.param(i), min: 0, max: top, apply: (v) => actions.param(a, i, v - a.param(i)), meta: { label: T.c_param(heroName(a), T.params[i]) } })];
        } })),
        { id: 'gold', tab: 'things', kind: 'number', label: () => T.gold, words: () => 'gold money деньги золото монеты geld münzen заморозка freeze einfrieren', build: () => [numRow({ cid: 'gold', label: T.gold, get: () => $gameParty.gold(),
            min: 0, max: finiteMax(typeof $gameParty.maxGold === 'function' ? $gameParty.maxGold() : 99999999), apply: (v) => actions.gold(v - $gameParty.gold()),
            extra: [frzBtn(mode.frozen.gold !== null, T.gold, (want) => actions.freezeGold(want))] })] },
        { id: 'win', tab: 'battle', kind: 'action', label: () => T.win, words: () => 'win victory победа победить выиграть sieg gewinnen', build() {
            const fight = inBattleNow();
            return [row([btn(T.win, actions.win, { disabled: !fight, icon: 'flag', cid: 'win' }), btn(T.lose, actions.lose, { disabled: !fight, icon: 'xcirc', cid: 'lose' })]),
                el('div', { class: '_ch_row _ch_under' }, [el('span', { class: '_ch_dim' }, fight ? T.win_hint : T.not_in_battle), infoBtn(T.lose_hint)])];
        } },
        { id: 'enemy', tab: 'battle', kind: 'choice', group: () => T.foes, label: () => T.enemy_power, words: () => 'enemy enemies hp враги сила слабее gegner schwächer', build: () => [choiceRow({ id: 'enemy', label: T.enemy_power, sub: T.enemy_power_hint,
            items: ENEMY_STEPS.map((v, i) => [v, T.enemy_words[i]]), current: mode.enemy, get: () => mode.enemy, apply: (v) => actions.enemy(v), wide: true })] },
        { id: 'auto_battle', tab: 'battle', kind: 'toggle', label: () => T.auto_battle, words: () => 'auto battle автобой авто автобитва autokampf', build: () => [toggle(T.auto_battle, mode.autoBattle, actions.autoBattle, T.auto_battle_hint, false, 'auto_battle')] },
        { id: 'exp_rate', tab: 'battle', kind: 'choice', group: () => T.rewards, label: () => T.exp_rate, words: () => 'exp xp опыт множитель ep', build: () => [rateChoice('exp', T.exp_rate)] },
        { id: 'gold_rate', tab: 'battle', kind: 'choice', group: () => T.rewards, label: () => T.gold_rate, words: () => 'gold деньги золото множитель geld', build: () => [rateChoice('gold', T.gold_rate)] },
        { id: 'drop_rate', tab: 'battle', kind: 'choice', group: () => T.rewards, label: () => T.drop_rate, words: () => 'drop loot добыча лут выпадение beute', build: () => [rateChoice('drop', T.drop_rate, T.drop_hint)] },
        { id: 'enc', tab: 'battle', kind: 'choice', group: () => T.encounters, label: () => T.encounters, words: () => 'random encounters случайные бои встречи нападения zufallskämpfe kämpfe', build: () => [choiceRow({ id: 'enc', label: T.enc_how, rec: T.encounters,
            items: RATE_STEPS.enc.map((v, i) => [v, T.enc_words[i]]), current: mode.enc, get: () => mode.enc, apply: (v) => actions.rate('enc', v), wide: true })] },
        { id: 'speed', tab: 'map', kind: 'choice', group: () => T.walk, label: () => T.speed, words: () => 'speed скорость ходьба бег tempo geschwindigkeit', build() {
            const speed = mode.speed || (typeof $gamePlayer !== 'undefined' && $gamePlayer && $gamePlayer.moveSpeed ? $gamePlayer.moveSpeed() : 4);
            return [choiceRow({ id: 'speed', label: T.speed, items: SPEEDS.map((v, i) => [v, T.speed_words[i]]), current: speed, get: () => mode.speed || speed, apply: (v) => actions.speed(v), wide: true }),
                toggle(T.speed_lock, mode.lockSpeed, (on) => { const u1 = on && !mode.speed ? actions.speed(speed) : null; const u2 = actions.lockSpeed(on); return mark(() => { u2(); if (u1) u1(); }, { anySave: true }); }, null, false, 'speed_lock')];
        } },
        { id: 'noclip', tab: 'map', kind: 'toggle', group: () => T.walk, label: () => T.noclip, words: () => 'noclip walls through стены сквозь проходить wände durch', build: () => [toggle(T.noclip, mode.noclip, actions.noclip, T.noclip_hint, false, 'noclip')] },
    ];
    const entriesOf = (name) => CHEATS.filter((c) => c.tab === name);
    // Строки чита: как их строит реестр, плюс ★ на первой (одна и та же и во вкладке, и в «Отмечено», и в поиске)
    function cheatNodes(c) {
        const out = c.build();
        out[0] = withStar(out[0], 'cheats', c.id);
        return out;
    }
    // В поиске и в «Отмечено»: строки героя правят выбранного, поэтому выбор — на экране. Стоит под первой такой строкой: над ней он
    // отодвигал бы за край то, что искали
    function heroPicker() {
        let put = false;
        return (c) => {
            const rows = cheatNodes(c);
            if (put || c.tab !== 'heroes' || !hasParty()) return rows;
            put = true;
            return [...rows, heroSeg(members(), curActor())];
        };
    }
    // Построить вкладку из реестра: подзаголовок, когда группа меняется
    function fromRegistry(name) {
        const out = [];
        let group = null;
        for (const c of entriesOf(name)) {
            const g = c.group ? c.group() : null;
            if (g !== group) { group = g; if (g) out.push(el('div', { class: '_ch_label' }, g)); }
            out.push(...cheatNodes(c));
        }
        return out;
    }

    const heroSeg = (list, actor) => el('div', { class: `_ch_seg _heroes${list.length > 4 ? ' _many' : ''}`, role: 'group' }, list.map((a, i) => el('button', { type: 'button', class: a === actor ? '_on' : '', 'aria-pressed': String(a === actor), onclick: () => { state.actor = i; render(); } },
        [el('span', {}, [el('b', {}, heroName(a)), actions.isGod(a) ? icon('shield') : null]), el('span', { class: '_ch_hl' }, [el('span', { class: '_ch_w' }, T.level), el('span', { class: '_ch_ws' }, T.level_short), ` ${a.level}`])])));
    function heroesTab() {
        const list = members();
        const actor = curActor();
        const out = [];
        // Герой нужен только числам, поэтому его выбор — после «Бессмертия» и лечения, прямо над уровнем
        for (const c of entriesOf('heroes').filter((x) => !x.group)) {
            out.push(...cheatNodes(c));
            if (c.id === 'heal') out.push(heroSeg(list, actor), live(el('div', { class: '_ch_dim _ch_facts' }), () => [`HP ${actor.hp}/${actor.mhp}`, `MP ${actor.mp}/${actor.mmp}`, `${T.states}: ${stateNames(actor)}`]));
        }
        let group = null;
        for (const c of entriesOf('heroes').filter((x) => x.group)) {
            if (c.group() !== group) { group = c.group(); out.push(el('div', { class: '_ch_label' }, group)); }
            out.push(...cheatNodes(c));
        }
        return out;
    }
    // Состояния героя словами: до трёх названий, остальное числом; нет — «нет»
    function stateNames(actor) {
        let list = [];
        try { list = typeof actor.states === 'function' ? actor.states() : []; } catch (e) { list = []; }
        const names = list.map((s) => plain(s && s.name)).filter(Boolean);
        if (!names.length) return T.states_none;
        return names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', ');
    }

    // ------------------------------------------------------------------------------------------------------------
    // Наборы и «Включено». Набор — несколько режимов за одно нажатие; «Как в игре» — не набор, а состояние:
    // когда ничего не включено, и «снять всё» возвращает именно его
    const DEFAULT_MODE = { speed: 0, lockSpeed: false, noclip: false, autoBattle: false, exp: 1, gold: 1, drop: 1, enc: 1, enemy: 1, easyTroop: 0 };
    const PRESETS = {
        story: { name: () => T.preset_story, sub: () => T.preset_story_sub, icon: 'book', set: { enc: 0, autoBattle: true, speed: 5, lockSpeed: true } },
        easy: { name: () => T.preset_easy, sub: () => T.preset_easy_sub, icon: 'feather', set: { exp: 2, enc: 0.5 }, god: true },
        game: { set: {} },
    };
    // Применить набор одной записью: снимок всего (режимы, бессмертие, здоровье героев) — отмена возвращает его целиком
    function applyPreset(id) {
        const p = PRESETS[id];
        if (!p) return () => {};
        patchGame();
        const before = snapMode();
        const wasEasy = presetNow() === 'easy';
        const snaps = members().map((a) => snapActor(a, ['hp', 'states']));
        const speedBefore = typeof $gamePlayer !== 'undefined' && $gamePlayer && typeof $gamePlayer.moveSpeed === 'function' ? $gamePlayer.moveSpeed() : 0;
        // «Только сюжет» и «Лёгкая игра» заменяют бои, опыт и скорость, но не трогают заморозки, «Сквозь стены» и бессмертие: их ставили
        // отдельно (бессмертие уходит, только если его поставила «Лёгкая игра»). Снимает всё только «Как в игре»
        const keepOwn = id === 'game' ? {} : { noclip: mode.noclip };
        const keepFrozen = id === 'game' ? emptyFrozen() : mode.frozen;
        if (p.set.speed) noteSpeedBase();
        Object.assign(mode, DEFAULT_MODE, keepOwn, p.set);
        if (id === 'game' || wasEasy) mode.god = new Set();
        mode.frozen = keepFrozen;
        if (p.god) for (const a of members()) { mode.god.add(a.actorId()); a.recoverAll(); }
        if (p.set.speed && playerReady()) $gamePlayer.setMoveSpeed(p.set.speed);
        else if (before.speed) resetSpeed();
        saveModes();
        refreshTroop();
        return () => {
            restoreMode(before);
            snaps.forEach(restoreActor);
            if (speedBefore && typeof $gamePlayer !== 'undefined' && $gamePlayer && typeof $gamePlayer.setMoveSpeed === 'function') $gamePlayer.setMoveSpeed(speedBefore);
            refreshTroop();
        };
    }
    // Какой набор сейчас в точности (режимы совпали до последнего поля) — его кнопка подсвечена. Бессмертие из «Лёгкой игры»
    // после перезапуска не вернётся (оно у героя) — подсветка тогда гаснет, и это честно. «Только сюжет» на бессмертие не смотрит:
    // своё, поставленное отдельно, он не снимает
    function presetNow() {
        const list = members();
        for (const id of ['story', 'easy']) {
            const p = PRESETS[id];
            const want = { ...DEFAULT_MODE, ...p.set };
            if (!Object.keys(want).every((k) => k === 'noclip' || mode[k] === want[k])) continue;
            const god = list.length > 0 && list.every((a) => mode.god.has(a.actorId())) && mode.god.size === list.length;
            if (!p.god || god) return id;
        }
        return null;
    }
    // Что сейчас не «как в игре»: [{ id, text }] — строки раскрытого «Включено»
    function activeModes(m, { godCount = 0, partySize = 0, nameOf = (id) => T.var_n(id) } = {}) {
        const out = [];
        if (godCount) out.push({ id: 'god', text: partySize && godCount >= partySize ? T.act_god_all : T.act_god_n(godCount) });
        if (m.noclip) out.push({ id: 'noclip', text: T.noclip });
        if (m.enc !== 1) out.push({ id: 'enc', text: `${T.encounters} — ${T.enc_words[RATE_STEPS.enc.indexOf(m.enc)]}` });
        if (m.autoBattle) out.push({ id: 'autoBattle', text: T.auto_battle });
        if (m.exp !== 1) out.push({ id: 'exp', text: `${T.exp_rate} ×${m.exp}` });
        if (m.gold !== 1) out.push({ id: 'gold', text: `${T.gold_rate} ×${m.gold}` });
        if (m.drop !== 1) out.push({ id: 'drop', text: `${T.drop_rate} ×${m.drop}` });
        if (m.lockSpeed && m.speed) out.push({ id: 'speed', text: `${T.speed} — ${speedWord(m.speed)}` });
        if (m.enemy !== 1) out.push({ id: 'enemy', text: m.enemy === 'one' ? T.act_enemy_one : T.act_enemy_half });
        if (m.easyTroop) out.push({ id: 'easy', text: T.act_eased });
        const fz = m.frozen || emptyFrozen();
        for (const id of Object.keys(fz.v)) out.push({ id: `freeze:v:${id}`, text: T.act_frozen(nameOf(Number(id))) });
        if (fz.gold !== null && fz.gold !== undefined) out.push({ id: 'freeze:gold', text: T.act_frozen_gold });
        return out;
    }
    // Снять одну позицию из «Включено»; возвращает отмену
    function turnOff(id) {
        switch (id) {
            case 'god': return godSet(members(), false);
            case 'noclip': return actions.noclip(false);
            case 'enc': return actions.rate('enc', 1);
            case 'autoBattle': return actions.autoBattle(false);
            case 'exp': case 'gold': case 'drop': return actions.rate(id, 1);
            case 'speed': return actions.speedOff();
            case 'enemy': return actions.enemy(1);
            case 'easy': return actions.easeTroop(0);
            case 'freeze:gold': return actions.freezeGold(false);
            default: return /^freeze:v:\d+$/.test(id) ? actions.freezeVar(Number(id.slice(9)), false) : () => {};
        }
    }
    // Строки раскрытого: что включено, каждое со своим «Снять», и под ними наборы; ничего не включено — только наборы
    function setsRows(list) {
        const now = presetNow();
        const rows = list.map((x) => el('div', { class: '_ch_onrow' }, [el('span', { class: '_ch_grow _ch_rt' }, x.text),
            el('button', { type: 'button', class: '_ch_x', 'aria-label': `${T.off_one}: ${x.text}`, title: T.off_one, onclick: () => change({ label: `${T.off_one}: ${x.text}`, fn: () => turnOff(x.id) }) }, icon('close'))]));
        if (list.length) rows.push(el('div', { class: '_ch_label' }, T.presets));
        return [...rows, ...['story', 'easy'].map((id) => el('div', { class: '_ch_preset' }, [icon(PRESETS[id].icon), el('div', { class: '_ch_grow' }, [el('div', { class: '_ch_rt' }, PRESETS[id].name()), el('span', { class: '_ch_dim' }, PRESETS[id].sub())]),
            now === id ? el('span', { class: '_ch_dim' }, T.preset_on)
                : el('button', { type: 'button', class: '_ch_btn', onclick: () => { fold(); change({ label: T.c_preset(PRESETS[id].name()), fn: () => applyPreset(id) }); } }, T.preset_go)]))];
    }

    // Строка у ленты. Слева — «Наборы» или «Включено: 3» (раскрывает список), после изменения на 6 секунд — «Отменить, было 12»; пока
    // список раскрыт, кнопка слева остаётся (иначе свернуть нечем), а «Отменить» стоит справа вместо «Снять всё». Справа — шаг чисел,
    // если они на экране есть. Сообщения — тут же. Рисуется целиком из состояния: двух «Отменить» сразу не бывает, а то, что не
    // изменилось, не трогаем — таймер не выдернет кнопку из-под пальца
    const NUMBER_TABS = ['heroes', 'things', 'tune'];
    let hasNumbers = false;   // на экране есть числа: шаг нужен (render)
    let barKey = '';
    function renderBar() {
        if (!root) return;
        let list = [];
        try { list = activeModes(mode, { godCount: mode.god.size, partySize: members().length, nameOf: varName }); } catch (e) { /* игра ещё не началась */ }
        const fresh = lastChange && Date.now() <= lastChange.until && !lastChange.e.undone && !lastChange.e.oneWay ? lastChange : null;
        const host = fresh && rowOf(fresh.cid);
        if (host) host.classList.add('_ch_flash');
        // В «Последних изменениях» отмена стоит у каждой записи
        const e = fresh && view !== 'history' ? fresh.e : null;
        const sure = !!e && askedNow(e);
        const words = sure ? [e.ask] : said || [];
        const text = words.map((x) => (typeof x === 'string' ? x : x.textContent)).join('');
        // «Готово» и «отменено» рядом с «Отменить», в раскрытом списке и в записи «Изменений» и так видны — это только читалке экрана
        const show = !!text && !([T.done, T.undone].includes(text) && (e || state.onOpen || view === 'history'));
        const long = show && text.length > 26;
        const was = e && !sure && e.was != null && e.was !== e.now ? T.was(fmtVal(e.was)) : '';
        const key = JSON.stringify([view, state.onOpen, state.stepOpen, state.step, hasNumbers, list, state.onOpen && presetNow(), e && e.id, sure, was, show, long]);
        if (note.textContent !== text) note.replaceChildren(...words);
        if (key !== barKey) {
            barKey = key;
            const seat = focusSeat([bar, setsBox]);
            const undo = e ? [el('button', { type: 'button', class: '_ch_bb _ch_undo', onclick: () => undoEntry(e) }, [icon('undo'), el('span', {}, [sure ? T.undo_scenes_sure : e.ask ? T.undo_scenes_do : e.undoText || T.undo, was ? el('small', {}, was) : null])])] : null;
            const sets = [el('button', { type: 'button', class: `_ch_bb _ch_onb${list.length ? ' _has' : ''}`, 'aria-expanded': String(state.onOpen), onclick: () => { const on = !state.onOpen; fold(); state.onOpen = on; renderBar(); } },
                [el('span', {}, list.length ? [T.on_now, el('span', { class: '_ch_n' }, `: ${list.length}`)] : T.presets), icon('down')])];
            const step = hasNumbers && !long ? [el('span', { class: '_ch_sl' }, T.step),
                seg(STEPS.map((v) => [v, num(v)]), state.step, (v) => { state.step = v; state.stepOpen = false; writeStars({ step: v }); renderBar(); }, '_fit'),
                el('button', { type: 'button', class: '_ch_bb _ch_stepb', 'aria-expanded': 'false', 'aria-label': `${T.step_all}: ${num(state.step)}`, onclick: () => { state.stepOpen = true; renderBar(); } },
                    [el('span', {}, [el('span', { class: '_ch_w' }, `${T.step} `), el('span', { class: '_ch_ws' }, '±'), num(state.step)]), icon('down')])] : [];
            const off = list.length ? [el('button', { type: 'button', class: '_ch_bb _ch_off', onclick: () => change({ label: T.clear_all, fn: () => applyPreset('game') }) }, el('span', {}, T.clear_all))] : [];
            const past = view === 'history';
            barL.replaceChildren(...(past ? [] : state.onOpen ? sets : show ? [] : undo || sets));
            barR.replaceChildren(...(past ? [] : state.onOpen ? undo || (show ? [] : off) : show && undo ? undo : step));
            for (const s of barR.querySelectorAll('._ch_seg')) s.setAttribute('aria-label', T.step_all);
            setsBox.replaceChildren(...(state.onOpen ? setsRows(list) : []));
            note.classList.toggle('_show', show);
            bar.classList.toggle('_said', show);
            root.classList.toggle('_sets', state.onOpen);
            const line = bar.firstChild;
            line.classList.toggle('_long', long);
            line.classList.toggle('_undo', !!e && !state.onOpen);
            line.classList.toggle('_steps', state.stepOpen);
            seat();
        }
        fitBar();
    }
    // Слева не помещается — справа короче: стоя прячется слово «Шаг», лёжа вместо него «±», а потом и стрелка, а у «Отменить» — значок
    function fitBar() {
        const line = bar.firstChild;
        const cut = () => [...barL.querySelectorAll('span, small')].some((n) => n.scrollWidth > n.clientWidth && n.clientWidth > 0);
        line.classList.remove('_tight', '_tighter');
        for (const cls of ['_tight', '_tighter']) if (cut()) line.classList.add(cls);
    }

    // «Последние изменения»: откат каждого. Запись другой игры (загрузили другой сейв) отменить нельзя
    const ago = (at) => {
        const min = Math.floor((Date.now() - at) / 60000);
        return min < 1 ? T.ago_now : min < 60 ? T.ago_min(min) : T.ago_hour(Math.floor(min / 60));
    };
    function historyView() {
        const out = [el('div', { class: '_ch_row _ch_top' }, [el('button', { type: 'button', class: '_ch_back', onclick: () => { view = 'tabs'; render(); } }, [icon('back'), T.changes_back]), el('span', { class: '_ch_h', style: 'border: 0; padding: 0; margin: 0' }, T.changes_title)])];
        if (!history.length) { out.push(el('div', { class: '_ch_dim' }, T.changes_empty)); return out; }
        out.push(el('div', { class: '_ch_hist' }, history.map((e) => {
            const other = !!e.sys && e.sys !== curSys();
            const detail = e.was != null && e.now != null && e.was !== e.now ? `${fmtVal(e.was)} → ${fmtVal(e.now)}` : '';
            const sub = [detail ? el('span', {}, detail) : null, e.oneWay ? el('span', {}, [icon('bolt'), ` ${T.one_way}`]) : e.warn ? el('span', {}, [icon('bolt')]) : null].filter(Boolean);
            const label = e.undone ? T.undone : other ? T.other_save : e.ask ? (askedNow(e) ? T.undo_scenes_sure : T.undo_scenes_do) : e.undoText || T.undo;
            const kids = [el('div', { class: '_ch_rl' }, [el('span', { class: '_ch_rt' }, e.label), el('div', { class: '_ch_rsub' }, sub),
                e.oneWay ? el('div', { class: '_ch_dim' }, T.one_way_hint) : null]),
            el('span', { class: '_ch_ago' }, ago(e.at))];
            if (!e.oneWay) kids.push(el('button', { type: 'button', class: '_ch_btn', disabled: e.undone || other, onclick: () => undoEntry(e) }, [e.undone || other || e.ask ? null : icon('undo'), label]));
            if (e.ask && askedNow(e) && !e.undone && !other) kids.splice(2, 0, el('div', { class: '_ch_ask' }, e.ask));
            return el('div', { class: `_ch_nr${e.undone ? ' _gone' : ''}` }, kids);
        })));
        // Значок у записи, а что он значит — один раз под списком
        if (history.some((e) => e.warn && !e.undone)) out.push(el('div', { class: '_ch_note2' }, [icon('bolt'), T.warn_hint]));
        out.push(el('div', { class: '_ch_dim' }, T.changes_foot));
        return out;
    }

    // Поле поиска: перерисовываем только список под ним, иначе поле теряло бы фокус на каждой букве
    function searchList(value, onInput, fill) {
        const list = el('div', { class: '_ch_list' });
        const input = el('input', { type: 'text', value, placeholder: T.search, 'aria-label': T.search, enterkeyhint: 'search',
            oninput: (e) => { onInput(e.target.value); list.replaceChildren(...fill()); } });
        list.replaceChildren(...fill());
        return [input, list];
    }
    const matches = (query, id, name) => {
        const q = query.trim().toLowerCase();
        return !q || String(id) === q || name.toLowerCase().includes(q);
    };
    const LIMIT = 60;

    // Карты для телепорта (в играх библиотеки их до восьмисот с лишним). Без запроса — три группы: где герой сейчас, где
    // уже были, остальные — в порядке дерева редактора, как их разложил автор. «Уже были» — запомненные места и карты, у
    // событий которых в сейве есть свои переключатели (ключ «карта,событие,буква» — так и в MV, и в MZ): это переживает
    // перезапуск и облачные сейвы без своей записи. С запросом: номер точно, начало номера, название с начала, название
    // где угодно, название папки (у «1F» под «Подземельем»); в равных знакомые выше. NFKC — «１２» и полуширинная катакана
    // с японской клавиатуры ищутся как обычные
    function mapChoices({ infos, here = 0, places = [], selfKeys = [], starred = [], query = '', limit = LIMIT }) {
        const norm = (s) => String(s || '').normalize('NFKC').toLowerCase();
        const list = (infos || []).filter((m) => m && Number(m.id) > 0);
        const byId = new Map(list.map((m) => [Number(m.id), m]));
        const known = new Set();
        for (const p of places || []) if (p && byId.has(Number(p.m))) known.add(Number(p.m));
        for (const key of selfKeys || []) if (byId.has(parseInt(key, 10))) known.add(parseInt(key, 10));
        // Отмеченные ★ — тоже «знакомые», и в своей группе — первыми
        const stars = new Set((starred || []).map(Number).filter((id) => byId.has(id)));
        for (const id of stars) known.add(id);
        const group = (id) => (id === Number(here) ? 'here' : known.has(id) ? 'known' : 'all');
        const GROUP = { here: 0, known: 1, all: 2 };
        const q = norm(query).trim();
        const qid = /^#?\d+$/.test(q) ? String(Number(q.replace('#', ''))) : '';
        // «#12» в названиях ищем как «12»
        const qn = qid ? q.replace('#', '') : q;
        const rank = (m, id) => {
            if (!q) return 0;
            if (qid && String(id) === qid) return 1;
            if (qid && String(id).startsWith(qid)) return 2;
            const name = norm(plain(m.name));
            if (name.startsWith(qn)) return 3;
            if (name.includes(qn)) return 4;
            const up = byId.get(Number(m.parentId));
            return up && norm(plain(up.name)).includes(qn) ? 5 : -1;
        };
        const found = [];
        for (const m of list) {
            const id = Number(m.id);
            const r = rank(m, id);
            if (r >= 0) found.push({ m, id, r, g: group(id), s: stars.has(id) ? 0 : 1 });
        }
        const order = (x) => (Number.isFinite(Number(x.m.order)) ? Number(x.m.order) : x.id);
        found.sort((a, b) => a.r - b.r || GROUP[a.g] - GROUP[b.g] || a.s - b.s || order(a) - order(b) || a.id - b.id);
        const rows = found.slice(0, limit).map(({ m, id, g, s }) => {
            const up = byId.get(Number(m.parentId));
            return { id, name: plain(m.name), parent: up ? plain(up.name) : '', group: g, ...(s === 0 ? { star: true } : {}) };
        });
        return { rows, more: found.length - rows.length };
    }

    // Вещи: деньги и предметы, оружие, броня — у каждой вещи своё число по общему правилу. Поиск перерисовывает только список.
    // Ключ вещи в «Отмечено»: i12 — предмет, w3 — оружие, a5 — броня
    const ITEM_KEYS = { items: 'i', weapons: 'w', armors: 'a' };
    const itemData = () => ({ items: typeof $dataItems !== 'undefined' ? $dataItems : [], weapons: typeof $dataWeapons !== 'undefined' ? $dataWeapons : [], armors: typeof $dataArmors !== 'undefined' ? $dataArmors : [] });
    const namedItems = (kind) => (itemData()[kind] || []).filter((it) => it && plain(it.name));
    function itemRow(kind, it) {
        const first = plain(String(it.description || '').split('\n')[0]);
        const top = typeof $gameParty.maxItems === 'function' ? finiteMax($gameParty.maxItems(it)) : undefined;
        return numRow({ cid: `item:${kind}:${it.id}`, label: `${it.id}. ${plain(it.name)}`, sub: first ? el('span', {}, first) : null,
            get: () => $gameParty.numItems(it), min: 0, max: top, apply: (v) => actions.give(it, v - $gameParty.numItems(it)), meta: { label: plain(it.name) }, star: ['items', ITEM_KEYS[kind] + it.id] });
    }
    function thingsTab() {
        const fill = () => {
            const found = namedItems(state.itemKind).filter((it) => matches(state.itemQuery, it.id, plain(it.name)));
            if (!found.length) return [el('div', { class: '_ch_dim' }, T.nothing)];
            const rows = found.slice(0, LIMIT).map((it) => itemRow(state.itemKind, it));
            if (found.length > LIMIT) rows.push(el('div', { class: '_ch_dim' }, T.more(found.length - LIMIT)));
            return rows;
        };
        return [...entriesOf('things').flatMap((c) => cheatNodes(c)),
            chips([['items', T.kind_items], ['weapons', T.kind_weapons], ['armors', T.kind_armors]].map(([k, label]) => [k, T.things_kind(label, namedItems(k).length)]), state.itemKind, (k) => { state.itemKind = k; }),
            ...searchList(state.itemQuery, (v) => { state.itemQuery = v; }, fill)];
    }

    // Подписи переменных и переключателей (сервер: services/cheatNames.js через /hints/…/cheat-names): на языке меню, одни на игру.
    // Владельцу сервер присылает ещё цену — тогда во вкладке кнопка «Подписать понятными словами — около N ¢». Пока подписывает —
    // строка хода над списком (её освежаем на месте); готово — вкладка перерисовывается, если в панели ничего не печатают
    const NAMES_URL = (() => {
        const r = window.__RPG;
        return r && r.hints && r.id && typeof fetch === 'function' ? `${r.hints}/${encodeURIComponent(r.id)}/cheat-names` : '';
    })();
    const GROUPS = ['money', 'love', 'stat', 'story', 'scene'];
    const names = { info: null, asked: false, busy: false, error: '', timer: 0, line: null };
    // Своя подпись главнее подписи нейросети; g: 'own' — отдельной группы-чипа у неё нет
    const labelsOf = (kind) => {
        const out = { ...((names.info && names.info.labels && names.info.labels[kind === 'vars' ? 'v' : 's']) || {}) };
        for (const [id, t] of Object.entries(ownLabels(kind))) if (typeof t === 'string' && t) out[id] = { t, g: 'own' };
        return out;
    };
    // Как число зовётся человеку: своя подпись, подпись нейросети, имя автора; ничего нет — «Число №12»
    function varName(id) {
        const l = labelsOf('vars')[id];
        if (l && l.t) return l.t;
        const n = typeof $dataSystem !== 'undefined' && $dataSystem ? plain($dataSystem.variables[id]) : '';
        return n || T.var_n(id);
    }
    const namesChanged = () => {
        if (tab !== 'tune' || !window.__rpgCheatsOpen) return;
        const a = document.activeElement;
        if (a && root && root.contains(a) && a.tagName === 'INPUT') return;
        render();
    };
    function loadNames() {
        if (!NAMES_URL) return;
        names.asked = true;
        clearTimeout(names.timer);
        fetch(`${NAMES_URL}?lang=${LANG}`, { credentials: 'same-origin', cache: 'no-store' })
            .then((res) => { if (!res.ok) throw new Error(String(res.status)); return res.json(); })
            .then((info) => {
                const was = names.info;
                names.info = info;
                if (info.state === 'running') {
                    // Панель закрыли — не спрашиваем: откроют вкладку снова — спросим заново
                    if (window.__rpgCheatsOpen) names.timer = setTimeout(loadNames, 2000);
                    else names.asked = false;
                    if (was && was.state === 'running' && names.line) { names.line.textContent = T.names_running(info.done, info.total); return; }
                }
                namesChanged();
            })
            // Сбой — до следующего открытия панели: иначе каждая перерисовка вкладки спрашивала бы снова
            .catch(() => {});
    }
    function startNames() {
        if (names.busy || !NAMES_URL) return;
        names.busy = true;
        names.error = '';
        render();
        fetch(NAMES_URL, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang: LANG }) })
            .then((res) => res.json().catch(() => null).then((d) => ({ res, d })))
            .then(({ res, d }) => {
                names.busy = false;
                if (!res.ok || !d || !d.labels) names.error = (d && d.reason) || 'busy';
                else names.info = d;
                if (names.info && names.info.state === 'running') names.timer = setTimeout(loadNames, 2000);
                namesChanged();
            })
            .catch(() => { names.busy = false; names.error = 'busy'; namesChanged(); });
    }
    // Кнопка владельца с ценой и строка «что будет» под ней; идёт проход — строка хода; не вышло — почему
    function namesBlock() {
        const info = names.info;
        names.line = null;
        if (!info) return null;
        if (info.state === 'running') {
            names.line = el('div', { class: '_ch_dim', role: 'status' }, T.names_running(info.done, info.total));
            return names.line;
        }
        const p = info.price;
        const why = names.error || info.error;
        const out = [];
        if (p && p.todo > 0) {
            const has = Object.keys(info.labels.v || {}).length + Object.keys(info.labels.s || {}).length > 0;
            out.push(row([el('button', { type: 'button', class: '_ch_btn', disabled: names.busy, onclick: startNames }, has ? T.names_more(p.todo, p.usd) : T.names_go(p.usd))]));
            if (!has) out.push(el('div', { class: '_ch_dim' }, T.names_hint(p.todo, p.sec || 0)));
        }
        if (why) out.push(el('div', { class: '_ch_dim' }, T.names_why[why] || T.names_why.busy));
        return out.length ? section(null, out) : null;
    }
    // Разделитель в списке имён автора: «----», «——素材——», «==Флаги==», «■■■» — имя целиком из знаков или обёрнуто ими с двух
    // сторон по два и больше. Номера у него нет смысла показывать; найти его можно только по номеру
    const isDivider = (name) => {
        const t = String(name || '').normalize('NFKC').trim();
        if (!t) return false;
        return /^[\s\p{P}\p{S}_ー＝=-]*$/u.test(t) || /^[\p{P}\p{S}_ー＝=-]{2,}[\s\S]*[\p{P}\p{S}_ー＝=-]{2,}$/u.test(t);
    };
    // Строки «Переменных» и «Переключателей»: подпись (своя, нейросети) или имя автора. Поиск — номер, подпись и имя автора
    // (NFKC: «１２» и полуширинная катакана японского ввода — как обычные); group — только подписи этой группы. Без запроса строки без
    // имени и без подписи не показываем (их сотни пустых), разделители — тоже; служебные (tech) — в конце после остальных.
    // → { rows: [{ id, name, label, by, hit }], more }; by — строка нашлась по имени автора, а не по подписи: его видно рядом;
    // hit — по номеру: рядом тихо «№12»
    function varRows({ names: list, labels = {}, query = '', group = 'all', limit = LIMIT }) {
        const norm = (s) => String(s || '').normalize('NFKC').toLowerCase();
        const q = norm(query).trim();
        const found = [];
        for (let id = 1; id < (list || []).length; id++) {
            const name = plain(list[id]);
            const label = (labels && labels[id]) || null;
            if (group !== 'all' && (!label || label.g !== group)) continue;
            if (!q) { if ((name || label) && !isDivider(name)) found.push({ id, name, label, by: false, hit: false }); continue; }
            const inLabel = !!label && norm(label.t).includes(q);
            const hit = String(id) === q;
            if (!hit && !inLabel && isDivider(name)) continue;
            if (hit || inLabel || norm(name).includes(q)) found.push({ id, name, label, by: !!label && !inLabel && !hit, hit });
        }
        // Служебные — в конец, порядок внутри групп прежний
        const isTech = (x) => !!x.label && x.label.g === 'tech';
        const sorted = [...found.filter((x) => !isTech(x)), ...found.filter(isTech)];
        return { rows: sorted.slice(0, limit), more: Math.max(0, sorted.length - limit) };
    }

    // Поиск по всему сразу: читы (по названию и словам: «бессмертие, неуязвимость, god»), вещи, переменные, переключатели, карты.
    // Порядок в группе: номер точно → начало слова → внутри; в равных отмеченное ★ выше. Чистая функция — строки рисуют те же
    // построители, что и во вкладках. → { groups: [{ kind, rows, more }] }, до limit строк в группе
    function searchAll({ query = '', cheats = [], items = [], vars = [], switches = [], maps = [], labels = {}, stars = {}, limit = 8 } = {}) {
        const norm = (x) => String(x || '').normalize('NFKC').toLowerCase();
        const q = norm(query).trim();
        if (!q) return { groups: [] };
        const qid = /^#?\d+$/.test(q) ? String(Number(q.replace('#', ''))) : '';
        const qn = qid ? q.replace('#', '') : q;
        const starred = (kind, id) => (stars[kind] || []).some((x) => String(x) === String(id));
        // 0 — номер точно, 1 — с начала слова, 2 — внутри, -1 — нет
        const rank = (id, texts) => {
            if (qid && String(id) === qid) return 0;
            let best = -1;
            for (const raw of texts) {
                const t = norm(raw);
                if (!t) continue;
                if (t.startsWith(qn) || t.split(/[^\p{L}\p{N}]+/u).some((w) => w && w.startsWith(qn))) return 1;
                if (t.includes(qn)) best = 2;
            }
            return best;
        };
        const take = (kind, list) => {
            const sorted = list.map((x, i) => ({ ...x, i })).sort((a, b) => a.r - b.r || (b.star ? 1 : 0) - (a.star ? 1 : 0) || a.i - b.i);
            return sorted.length ? { kind, rows: sorted.slice(0, limit).map(({ r, star, i, ...row }) => row), more: Math.max(0, sorted.length - limit) } : null;
        };
        const groups = [];
        const hits = (arr, make) => { const out = []; arr.forEach((x) => { const r = make(x); if (r) out.push(r); }); return out; };
        groups.push(take('cheats', hits(cheats, (c) => { const r = rank(c.id, [c.label, c.words]); return r < 0 ? null : { id: c.id, label: c.label, r, star: starred('cheats', c.id) }; })));
        groups.push(take('items', hits(items, (it) => { const r = rank(it.id, [it.name]); return r < 0 ? null : { key: it.key, id: it.id, kind: it.kind, name: it.name, r, star: starred('items', it.key) }; })));
        const named = (kind, list, lab) => hits(Array.from({ length: Math.max(0, (list || []).length - 1) }, (_, i) => i + 1), (id) => {
            const name = plain(list[id]);
            const label = (lab && lab[id]) || null;
            if (!name && !label) return null;
            const r = rank(id, [label && label.t, name]);
            if (r < 0) return null;
            // Разделитель находят только по номеру
            if (isDivider(name) && r !== 0) return null;
            const inLabel = !!label && norm(label.t).includes(qn);
            return { id, name, label, by: !!label && !inLabel && r !== 0, hit: r === 0, r, star: starred(kind, id) };
        });
        groups.push(take('vars', named('vars', vars, labels.v)));
        groups.push(take('sw', named('sw', switches, labels.s)));
        groups.push(take('maps', hits(maps.filter((m) => m && Number(m.id) > 0), (m) => {
            const up = maps.find((x) => x && Number(x.id) === Number(m.parentId));
            const r = rank(m.id, [plain(m.name), up ? plain(up.name) : '']);
            return r < 0 ? null : { id: Number(m.id), name: plain(m.name), parent: up ? plain(up.name) : '', r, star: starred('maps', m.id) };
        })));
        return { groups: groups.filter(Boolean) };
    }

    // «Найти число с экрана» (как Cheat Engine): ввели число — остались все переменные с таким значением; игра изменила его —
    // «стало больше / меньше / другим / не изменилось» или новое число сужают список, пока не останется одна. Чистое ядро:
    // size — сколько переменных у игры, value(id) — значение сейчас. Не заданная в игре переменная — это ноль
    function varFinder({ size, value }) {
        const val = (id) => { const v = value(id); return v === undefined || v === null ? 0 : v; };
        const asNum = (x) => (typeof x === 'string' && x.trim() === '' ? NaN : Number(x));
        // '35' и 35 — одно число; строки сравниваются как есть
        const same = (a, b) => { const x = asNum(a); const y = asNum(b); return Number.isFinite(x) && Number.isFinite(y) ? x === y : a === b; };
        let ids = null;
        let snap = new Map();
        const take = () => { snap = new Map(ids.map((id) => [id, val(id)])); };
        const keep = (test) => { ids = ids.filter((id) => test(val(id), snap.get(id))); take(); return ids.slice(); };
        return {
            start(v) { ids = []; for (let id = 1; id < size; id++) if (same(val(id), v)) ids.push(id); take(); return ids.slice(); },
            next(op, v) {
                if (!ids) return [];
                switch (op) {
                    case 'eq': return keep((cur) => same(cur, v));
                    case 'more': return keep((cur, old) => asNum(cur) > asNum(old));
                    case 'less': return keep((cur, old) => asNum(cur) < asNum(old));
                    case 'changed': return keep((cur, old) => !same(cur, old));
                    case 'same': return keep((cur, old) => same(cur, old));
                    default: return ids.slice();
                }
            },
            ids: () => (ids ? ids.slice() : null),
            reset() { ids = null; snap = new Map(); },
        };
    }

    // Строка переменной или переключателя — одна и во вкладке, и в поиске, и в «Отмечено». Без номера: его не знает человек;
    // номер — в подсказке (i), а нашли по номеру — тихо рядом «№12»
    function varRow(kind, { id, name, label, by, hit }) {
        const text = label ? label.t : name || T.var_n(id);
        const tech = !!label && label.g === 'tech';
        // Имя автора и номер — подсказкой; служебной — ещё и что её меняет сама игра
        const hint = [T.num_hint(id), label && name ? `${T.names_orig}: ${name}` : '', tech ? T.names_tech : ''].filter(Boolean).join('\n');
        const kids = [el('span', tech ? { class: '_ch_tech' } : {}, text), by ? el('span', { class: '_ch_orig' }, name) : null, hit ? el('span', { class: '_ch_orig' }, T.num_hit(id)) : null];
        if (kind === 'switches') {
            return el('div', { class: '_ch_item', 'data-cid': `sw:${id}` }, [toggle(kids, !!$gameSwitches.value(id), () => actions.toggleSwitch(id), hint, true), infoBtn(hint), starBtn('sw', id)]);
        }
        const cur = $gameVariables.value(id);
        // Число — по общему правилу (вниз не ниже нуля или того, с чего начали); имя или строка — полем текста
        if (typeof cur === 'number') {
            const cold = Object.prototype.hasOwnProperty.call(mode.frozen.v, id);
            return numRow({ cid: `var:${id}`, label: text, orig: by ? name : hit ? T.num_hit(id) : '', tech, hint, get: () => Number($gameVariables.value(id)) || 0, min: Math.min(0, cur),
                apply: (v) => actions.setVariable(id, String(v)), meta: { label: text }, star: ['vars', id], extra: [cold ? frzBtn(true, text, (want) => actions.freezeVar(id, want)) : null] });
        }
        const cap = el('span', { class: '_ch_grow', title: hint }, kids);
        const input = el('input', { type: 'text', value: String(cur), 'aria-label': text,
            onchange: (e) => change({ label: text, read: () => $gameVariables.value(id), fn: () => actions.setVariable(id, e.target.value) }),
            onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); } });
        return el('div', { class: '_ch_item' }, [cap, infoBtn(hint), input, starBtn('vars', id)]);
    }

    // «Найти число с экрана»: состояние — ядро поиска, что ввели, пояснение и строка, у которой правят подпись
    const finder = { fin: null, text: '', msg: '', editing: 0 };
    function finderBlock() {
        const fin = finder.fin;
        const ids = fin ? fin.ids() : null;
        const again = () => { finder.fin = null; finder.text = ''; finder.msg = ''; finder.editing = 0; render(); };
        const go = () => {
            const raw = finder.text.trim().replace(/[\s ]/g, '').replace(',', '.');
            const n = Number(raw);
            if (raw === '' || !Number.isFinite(n)) { flash(T.find_bad); return; }
            finder.text = '';
            if (!finder.fin) {
                // Ноль — у тысяч чисел сразу: список ничего не скажет
                if (n === 0) { finder.msg = T.find_zero; render(); return; }
                finder.fin = varFinder({ size: $dataSystem.variables.length, value: (id) => $gameVariables.value(id) });
                finder.fin.start(n);
                finder.msg = typeof $gameParty !== 'undefined' && $gameParty && typeof $gameParty.gold === 'function' && $gameParty.gold() === n ? T.find_gold : '';
            } else { finder.fin.next('eq', n); finder.msg = ''; }
            render();
        };
        const narrow = (op) => { finder.fin.next(op); finder.text = ''; finder.msg = ''; render(); };
        const input = el('input', { type: 'text', class: '_ch_fq', inputmode: 'numeric', enterkeyhint: 'search', autocomplete: 'off', 'aria-label': T.find_input, placeholder: T.find_num, value: finder.text,
            oninput: (e) => { finder.text = e.target.value; }, onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } } });
        const head = el('div', { class: '_ch_fh' }, [icon('hash'), el('b', { class: '_ch_grow' }, T.find_title),
            fin ? el('button', { type: 'button', class: '_ch_again', onclick: again }, [icon('undo'), T.find_again]) : null]);
        const kids = [head];
        const ask = () => row([input, el('button', { type: 'button', class: '_ch_btn', onclick: go }, [icon('search'), T.find_go])]);
        if (!fin) {
            kids.push(el('div', { class: '_ch_dim' }, T.find_hint), ask());
        } else if (!ids.length) {
            kids.push(el('div', { class: '_ch_dim' }, T.find_none));
        } else {
            kids.push(el('div', { class: '_ch_fn' }, ids.length === 1 ? T.find_one : T.find_left(ids.length)));
            if (ids.length > 1) {
                kids.push(el('div', { class: '_ch_dim' }, T.find_next_hint), ask(),
                    row([['more', T.find_more], ['less', T.find_less], ['same', T.find_same], ['changed', T.find_diff]].map(([op, label]) =>
                        el('button', { type: 'button', class: '_ch_btn', onclick: () => narrow(op) }, label))));
            }
            // Мало осталось — строки целиком (подписать, ★, заморозить); много — коротко, по значению
            const full = ids.length <= 5;
            for (const id of ids.slice(0, 5)) kids.push(full ? finderRow(id) : finderShort(id));
            if (ids.length > 5) kids.push(el('div', { class: '_ch_dim' }, T.find_rest(ids.length - 5)));
            if (full) kids.push(el('div', { class: '_ch_dim' }, T.freeze_hint));
        }
        if (finder.msg) kids.push(el('div', { class: '_ch_dim', role: 'status' }, finder.msg));
        return el('div', { class: '_ch_find2' }, kids);
    }
    const finderShort = (id) => el('div', { class: '_ch_item' }, [el('span', { class: '_ch_grow' }, varName(id)), el('span', { class: '_ch_fv' }, String($gameVariables.value(id))), starBtn('vars', id)]);
    function finderRow(id) {
        const text = varName(id);
        const cur = $gameVariables.value(id);
        const cold = Object.prototype.hasOwnProperty.call(mode.frozen.v, id);
        const game = typeof $dataSystem !== 'undefined' && $dataSystem ? plain($dataSystem.variables[id]) : '';
        const hint = [T.num_hint(id), game ? `${T.names_orig}: ${game}` : ''].filter(Boolean).join('\n');
        const top = typeof cur === 'number'
            ? numRow({ cid: `var:${id}`, label: text, hint, get: () => Number($gameVariables.value(id)) || 0, min: Math.min(0, cur), apply: (v) => actions.setVariable(id, String(v)), meta: { label: text }, star: ['vars', id] })
            : el('div', { class: '_ch_item' }, [el('span', { class: '_ch_grow' }, text), el('span', { class: '_ch_fv' }, String(cur)), starBtn('vars', id)]);
        let second;
        if (finder.editing === id) {
            const own = ownLabels('vars')[id] || '';
            const save = () => { if (finder.editing !== id) return; finder.editing = 0; setOwnLabel('vars', id, nm.value); flash(T.find_name_ok); render(); };
            const nm = el('input', { type: 'text', class: '_ch_nm', maxlength: '60', placeholder: T.find_name_ph, 'aria-label': T.find_name_ph, value: own,
                onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finder.editing = 0; render(); } } });
            second = row([nm, el('button', { type: 'button', class: '_ch_btn', onclick: save }, T.num_done)]);
            setTimeout(() => { try { nm.focus(); } catch (e) { /* без фокуса */ } }, 0);
        } else {
            second = row([el('button', { type: 'button', class: '_ch_btn', onclick: () => { finder.editing = id; render(); } }, [icon('edit'), T.find_name]),
                el('button', { type: 'button', class: `_ch_btn${cold ? ' _on' : ''}`, 'aria-pressed': String(cold), onclick: () => change({ label: cold ? T.c_unfreeze(text) : T.c_freeze(text), fn: () => actions.freezeVar(id, !cold) }) }, [icon('snow'), cold ? T.unfreeze : T.freeze])]);
        }
        return el('div', { class: '_ch_found' }, [top, second]);
    }

    function tuneTab() {
        if (!names.asked) loadNames();
        const list = state.varKind === 'vars' ? $dataSystem.variables : $dataSystem.switches;
        const labels = labelsOf(state.varKind);
        // Группы — чипами, только те, что есть у подписей этого вида; служебные — без чипа, они просто тусклее
        const groups = GROUPS.filter((g) => Object.values(labels).some((l) => l && l.g === g));
        if (state.varGroup !== 'all' && !groups.includes(state.varGroup)) state.varGroup = 'all';
        const fill = () => {
            const { rows: found, more } = varRows({ names: list, labels, query: state.varQuery, group: state.varGroup });
            if (!found.length) return [el('div', { class: '_ch_dim' }, T.nothing)];
            const rows = found.map((r) => varRow(state.varKind, r));
            if (more) rows.push(el('div', { class: '_ch_dim' }, T.more(more)));
            return rows;
        };
        const named = Object.keys(labels).length > 0;
        const [input, box] = searchList(state.varQuery, (v) => { state.varQuery = v; }, fill);
        if (named) { input.placeholder = T.search_vars; input.setAttribute('aria-label', T.search_vars); }
        const sub = groups.length ? chips([['all', T.g_all], ...groups.map((g) => [g, T[`g_${g}`]])], state.varGroup, (g) => { state.varGroup = g; }) : null;
        if (sub) sub.classList.add('_ch_sub');
        return [finderBlock(), chips([['vars', T.kind_vars], ['switches', T.kind_switches]], state.varKind, (k) => { state.varKind = k; state.varQuery = ''; state.varGroup = 'all'; }),
            namesBlock(), sub, input, box].filter(Boolean);
    }

    // Список карт на телефоне — поверх клавиатуры: высота от поля до верха клавиатуры (visualViewport), а не до края окна
    function fitMaps() {
        if (!root || !sheet()) return;
        const list = root.querySelector('._ch_maps:not([hidden])');
        const input = root.querySelector('._ch_mapq');
        if (!list || !input) return;
        const vv = window.visualViewport;
        const room = (vv ? vv.height + vv.offsetTop : window.innerHeight) - input.getBoundingClientRect().bottom - 8;
        list.style.maxHeight = `${Math.max(132, Math.round(room))}px`;
    }
    // Выбор карты для телепорта: поле с поиском и список под ним вместо системного списка — тот не ищет, а сотни карт в нём
    // не пролистать. Фокус всё время в поле, строки его не забирают: буквы, стрелки, P, V и Backspace остаются полю (горячие
    // клавиши rpg-fixes поля ввода пропускают, до игры панель их не пускает). Набор перерисовывает только список.
    // Открывают фокус, касание и ↓; Enter выбирает строку, а при закрытом списке переносит (как «Перенести»)
    function mapPicker({ infos, here, onEnter }) {
        const label = (id) => { const m = infos.find((x) => Number(x.id) === id); return m && plain(m.name) ? `${id}. ${plain(m.name)}` : `#${id}`; };
        let rows = [];   // строки списка по порядку, [{ id, node }]: по ним ходят стрелки
        let at = -1;
        let touch = false;
        let places = [];
        let selfKeys = [];
        const input = el('input', { type: 'text', class: '_ch_mapq', role: 'combobox', 'aria-label': T.map, 'aria-autocomplete': 'list', 'aria-controls': '_ch_maps',
            'aria-expanded': 'false', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go' });
        // Нажатие на строку не уводит фокус из поля: иначе список закрылся бы по blur раньше, чем дойдёт щелчок
        const list = el('div', { class: '_ch_maps', id: '_ch_maps', role: 'listbox', 'aria-label': T.map, hidden: true,
            onmousedown: (e) => e.preventDefault(), onpointerdown: (e) => { touch = e.pointerType !== 'mouse'; } });
        const chev = el('span', { class: '_ch_chev', 'aria-hidden': 'true' });
        chev.innerHTML = '<svg viewBox="0 0 24 24"><path d="M7 10l5 5 5-5"/></svg>';
        const mark = (i, scroll) => {
            if (rows[at]) rows[at].node.classList.remove('_act');
            at = i;
            if (!rows[at]) { input.removeAttribute('aria-activedescendant'); return; }
            rows[at].node.classList.add('_act');
            input.setAttribute('aria-activedescendant', rows[at].node.id);
            if (scroll) rows[at].node.scrollIntoView({ block: 'nearest' });
        };
        const fill = () => {
            const query = state.mapQuery.trim();
            const pick = state.mapPick || here;
            const { rows: found, more } = mapChoices({ infos, here, places, selfKeys, starred: starList('maps'), query });
            const caption = { here: T.map_here, known: T.map_known, all: T.map_all };
            const kids = [];
            let group = null;
            rows = [];
            at = -1;
            for (const r of found) {
                if (!query && r.group !== group) { group = r.group; kids.push(el('div', { class: '_ch_label', 'aria-hidden': 'true' }, caption[group])); }
                const node = el('div', { class: `_ch_map${r.id === pick ? ' _pick' : ''}`, id: `_ch_map_${r.id}`, role: 'option', 'aria-selected': String(r.id === pick),
                    // Пальцем — выбрали и убрали клавиатуру телефона, она закрывает полэкрана
                    onclick: () => { choose(r.id); if (touch) input.blur(); } },
                [el('span', { class: '_ch_mapid' }, String(r.id)), el('span', { class: '_ch_mapname' }, r.name || '—'), r.parent ? el('span', { class: '_ch_mapup' }, r.parent) : null,
                    starBtn('maps', r.id, () => { fill(); syncRail(); })]);
                rows.push({ id: r.id, node });
                kids.push(node);
                for (const p of places) if (p && Number(p.m) === r.id) kids.push(placeRow(p, () => { places = loadPlaces(); fill(); syncRail(); }));
            }
            if (!found.length) kids.push(el('div', { class: '_ch_dim' }, T.nothing));
            if (more) kids.push(el('div', { class: '_ch_dim' }, T.more(more)));
            list.replaceChildren(...kids);
            // С запросом — первая подходящая, без него — выбранная карта
            mark(query ? 0 : Math.max(0, rows.findIndex((r) => r.id === pick)), false);
        };
        const show = (on) => {
            state.mapOpen = on;
            input.classList.toggle('_open', on);
            input.setAttribute('aria-expanded', String(on));
            list.hidden = !on;
            input.placeholder = on ? T.search : label(state.mapPick || here);
            if (on) {
                // Где были — один раз на открытие списка, а не на каждую букву
                places = loadPlaces();
                if (sheet()) input.scrollIntoView({ block: 'start' });
                try { selfKeys = Object.keys((typeof $gameSelfSwitches !== 'undefined' && $gameSelfSwitches && $gameSelfSwitches._data) || {}); } catch (e) { selfKeys = []; }
                fill();
                fitMaps();
                return;
            }
            list.style.maxHeight = '';
            state.mapQuery = '';
            input.value = '';
            rows = [];
            at = -1;
            list.replaceChildren();
            input.removeAttribute('aria-activedescendant');
        };
        const choose = (id) => { state.mapPick = id; show(false); };
        input.addEventListener('focus', () => { if (!state.mapOpen) show(true); });
        // Фокус уже в поле (список закрыли Enter или Esc) — щелчок открывает снова
        input.addEventListener('click', () => { if (!state.mapOpen) show(true); });
        input.addEventListener('blur', () => { if (state.mapOpen) show(false); });
        input.addEventListener('input', () => { state.mapQuery = input.value; if (state.mapOpen) fill(); else show(true); });
        input.addEventListener('keydown', (e) => {
            // Идёт набор иероглифов (IME): стрелки, Enter и Escape — ему
            if (e.isComposing || e.keyCode === 229) return;
            const k = e.key;
            const n = rows.length;
            if (!state.mapOpen) {
                if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); show(true); }
                // Зажатый Enter не переносит: первый выбрал строку, повторы — не второе нажатие
                else if (k === 'Enter') { e.preventDefault(); if (!e.repeat) onEnter(); }
                return;
            }
            if (k === 'ArrowDown' || k === 'ArrowUp') {
                e.preventDefault();
                const d = k === 'ArrowDown' ? 1 : -1;
                if (n) mark(at < 0 ? (d > 0 ? 0 : n - 1) : (at + d + n) % n, true);
            } else if (k === 'PageDown' || k === 'PageUp') {
                e.preventDefault();
                if (n) mark(Math.min(n - 1, Math.max(0, at + (k === 'PageDown' ? 8 : -8))), true);
            } else if (k === 'Enter') {
                e.preventDefault();
                if (rows[at]) choose(rows[at].id);
            } else if (k === 'Escape') {
                // Панель этот Escape не закрывает (её слушатель пропускает открытый список) — закрываем только список
                e.preventDefault();
                show(false);
            } else if (k === 'Tab') show(false);
        });
        // Вкладку перерисовали — список закрыт, что бы ни было в прошлой
        state.mapOpen = false;
        input.placeholder = label(state.mapPick || here);
        return el('div', { class: '_ch_pick' }, [el('div', { class: '_ch_mapbox' }, [input, chev]), list]);
    }

    function battleTab() {
        const n = enemyCount();
        const out = [];
        if (n) out.push(el('div', { class: '_ch_label', role: 'status' }, T.in_battle(n)));
        out.push(...fromRegistry('battle'));
        return out;
    }

    const allMaps = () => (typeof $dataMapInfos !== 'undefined' && $dataMapInfos ? $dataMapInfos : []).filter(Boolean);
    const mapNameOf = (id) => { const m = allMaps().find((x) => x.id === id); return m ? plain(m.name) : `#${id}`; };
    // Перенос на карту: на ту же клетку (x, y), что и сейчас, если не сказано иное; панель закрываем — она закрывала бы игру
    function teleportTo(to, x, y) {
        const undo = actions.teleport(to, x, y);
        undo.label = `${T.teleport}: ${mapNameOf(hereNow())} → ${mapNameOf(to)}`;
        close();
        return undo;
    }
    // Строка карты вне вкладки «Карта» (поиск, «Отмечено»): название, папка, «Перенести», ★
    function mapRow(m) {
        const onMap = onMapNow();
        return el('div', { class: '_ch_item', 'data-cid': `map:${m.id}` }, [el('span', { class: '_ch_grow' }, [el('span', { class: '_ch_rt' }, m.name || `#${m.id}`), m.parent ? el('span', { class: '_ch_orig' }, m.parent) : null]),
            btn(T.go, () => teleportTo(m.id, $gamePlayer.x, $gamePlayer.y), { icon: 'pin', disabled: !onMap, label: T.teleport }), starBtn('maps', m.id)]);
    }
    // Запомненные места лежат в списке карт строкой под своей картой (★ снимает место, «Перенести» — точно в клетку) и в
    // «Отмечено». Запомнить — одной кнопкой: где герой стоит сейчас
    const placeList = () => loadPlaces().filter((p) => p && Number.isFinite(Number(p.m)));
    const sameSpot = (p, q) => Number(p.m) === Number(q.m) && Number(p.x) === Number(q.x) && Number(p.y) === Number(q.y);
    const forgetPlace = (p) => savePlaces(placeList().filter((q) => !sameSpot(p, q)));
    function placeRow(p, after) {
        const onMap = onMapNow();
        const kill = el('button', { type: 'button', class: '_ch_star _on', 'aria-pressed': 'true', 'aria-label': T.star_del, title: T.star_del,
            onclick: (e) => { e.stopPropagation(); forgetPlace(p); if (after) after(); else render(); } }, icon('star'));
        return el('div', { class: '_ch_map _ch_place', role: 'group', 'aria-label': `${mapNameOf(p.m)} (${p.x}, ${p.y})` }, [el('span', { class: '_ch_mapid', 'aria-hidden': 'true' }, icon('pin')),
            el('span', { class: '_ch_mapname' }, T.place_at(p.x, p.y)),
            btn(T.go, () => teleportTo(p.m, p.x, p.y), { disabled: !onMap, label: T.teleport }), kill]);
    }
    function rememberRow() {
        const onMap = onMapNow();
        return row([btn(T.remember_here, () => {
            const now = { m: $gameMap.mapId(), x: $gamePlayer.x, y: $gamePlayer.y };
            const list = placeList();
            if (list.some((q) => sameSpot(now, q))) throw new Error(T.place_have);
            savePlaces([...list, now]);
        }, { disabled: !onMap, icon: 'pin', msg: T.place_saved }), !onMap ? el('span', { class: '_ch_dim' }, T.only_map) : null]);
    }
    function placesBlock() {
        const list = placeList();
        return section(T.places, [...list.map((p) => placeRow(p)), list.length ? null : el('div', { class: '_ch_dim' }, T.places_empty), rememberRow()]);
    }
    function mapTab() {
        const out = fromRegistry('map');
        // Телепорт: карта — поиском по номеру и названию (mapPicker), клетка — по умолчанию та, где стоит герой
        const onMap = onMapNow();
        const infos = (typeof $dataMapInfos !== 'undefined' ? $dataMapInfos : []).filter(Boolean);
        const mapName = (id) => { const m = infos.find((x) => x.id === id); return m ? plain(m.name) : `#${id}`; };
        const here = $gameMap.mapId();
        const xIn = el('input', { type: 'text', inputmode: 'numeric', value: $gamePlayer.x, 'aria-label': 'X', style: 'width: 72px' });
        const yIn = el('input', { type: 'text', inputmode: 'numeric', value: $gamePlayer.y, 'aria-label': 'Y', style: 'width: 72px' });
        const ready = onMap && infos.length > 0;
        // Запись «Перенос: Лес → Гильдия» с «вернуть на прежнее место»; панель закрываем — она закрывала бы игру
        const go = () => {
            const to = state.mapPick || here;
            const undo = actions.teleport(to, Number(xIn.value) || 0, Number(yIn.value) || 0);
            undo.label = `${T.teleport}: ${mapName(here)} → ${mapName(to)}`;
            close();
            return undo;
        };
        const picker = mapPicker({ infos, here, onEnter: () => { if (ready) act(go, T.done, { label: T.teleport })(); else flash(onMap ? T.nothing : T.only_map); } });
        out.push(section(T.teleport, [!onMap ? el('div', { class: '_ch_dim' }, T.only_map) : null, picker, row([xIn, yIn, btn(T.go, go, { disabled: !ready, label: T.teleport })]), rememberRow()]));
        return out;
    }

    // Данные для строк: вещь по ключу ('i12' → предмет 12), строка переменной или переключателя по номеру
    function itemByKey(key) {
        const kind = Object.keys(ITEM_KEYS).find((k) => ITEM_KEYS[k] === String(key)[0]);
        const it = kind ? (itemData()[kind] || [])[Number(String(key).slice(1))] : null;
        return it && plain(it.name) ? { kind, it } : null;
    }
    const numRowData = (kind, id) => {
        const list = kind === 'vars' ? $dataSystem.variables : $dataSystem.switches;
        return { id, name: plain(list[id]), label: labelsOf(kind)[id] || null, by: false, hit: false };
    };
    const mapData = (id) => { const infos = allMaps(); const m = infos.find((x) => Number(x.id) === Number(id)); const up = m ? infos.find((x) => Number(x.id) === Number(m.parentId)) : null; return m ? { id: Number(m.id), name: plain(m.name), parent: up ? plain(up.name) : '' } : null; };
    // Вкладка «Отмечено»: то, что человек отметил в этой игре, — теми же строками, что и во вкладках
    function starTab() {
        const out = [];
        const group = (label, rows) => { if (rows.length) out.push(el('div', { class: '_ch_label' }, label), ...rows); };
        const cheats = CHEATS.filter((c) => isStarred('cheats', c.id) && (c.tab !== 'heroes' || hasParty()));
        group(T.g_cheats, cheats.flatMap(heroPicker()));
        group(T.g_items, starList('items').map(itemByKey).filter(Boolean).map(({ kind, it }) => itemRow(kind, it)));
        group(T.g_vars, starList('vars').map(Number).filter((id) => id > 0 && id < $dataSystem.variables.length).map((id) => varRow('vars', numRowData('vars', id))));
        group(T.g_sw, starList('sw').map(Number).filter((id) => id > 0 && id < $dataSystem.switches.length).map((id) => varRow('switches', numRowData('sw', id))));
        group(T.g_maps, starList('maps').map(mapData).filter(Boolean).map(mapRow));
        if (placeList().length) out.push(placesBlock());
        out.push(el('div', { class: '_ch_dim' }, T.star_tip));
        return out;
    }
    // Поиск сверху: по читам, вещам, переменным, переключателям и картам сразу; строки — те же построители
    function searchView() {
        const q = state.query.trim();
        const found = searchAll({ query: q,
            cheats: CHEATS.filter((c) => c.tab !== 'heroes' || hasParty()).map((c) => ({ id: c.id, label: c.label(), words: c.words ? c.words() : '' })),
            items: Object.keys(ITEM_KEYS).flatMap((kind) => namedItems(kind).map((it) => ({ key: ITEM_KEYS[kind] + it.id, id: it.id, kind, name: plain(it.name) }))),
            vars: $dataSystem.variables, switches: $dataSystem.switches, maps: allMaps(), labels: { v: labelsOf('vars'), s: labelsOf('switches') },
            stars: { cheats: starList('cheats'), items: starList('items'), vars: starList('vars'), sw: starList('sw'), maps: starList('maps') } });
        if (!found.groups.length) return [el('div', { class: '_ch_dim' }, T.nothing)];
        const out = [];
        const withHeroes = heroPicker();
        for (const g of found.groups) {
            out.push(el('div', { class: '_ch_label' }, T[`g_${g.kind}`]));
            for (const r of g.rows) {
                try {
                    if (g.kind === 'cheats') out.push(...withHeroes(CHEATS.find((x) => x.id === r.id)));
                    else if (g.kind === 'items') out.push(itemRow(r.kind, itemData()[r.kind][r.id]));
                    else if (g.kind === 'vars') out.push(varRow('vars', r));
                    else if (g.kind === 'sw') out.push(varRow('switches', r));
                    else out.push(mapRow(r));
                } catch (e) { /* строка не строится вне своей вкладки (нет отряда) — пропускаем */ }
            }
            if (g.more) out.push(el('div', { class: '_ch_dim' }, T.more(g.more)));
        }
        return out;
    }

    // Сцены считаются (игра могла уйти вперёд); карты комнат браузер уже держит в кэше.
    // Общее событие «открыть всё» и «открыть всё» галереи плагина — один раз за открытие игры
    // Точка перемотки «перед читом» (rememberPoint; в старом кэше страницы его нет — прежний remember). Её id нужен, чтобы
    // откатить открытие сцен
    const rememberAt = async (label) => {
        const m = window.__rpgMoments;
        if (!m) return false;
        try { return (await (m.rememberPoint || m.remember)(label)) || false; } catch (e) { return false; }
    };
    // Открытые сцены поштучно не вернуть: запись в «Последних изменениях» откатывается загрузкой этой точки, с вопросом —
    // всё, что было после неё, пропадёт. Точки нет — вернуть нельзя совсем
    const recordScenes = (point) => {
        const m = window.__rpgMoments;
        const canLoad = (typeof point === 'string' || typeof point === 'number') && m && typeof m.loadPoint === 'function';
        record({ label: T.scenes_open_all }, canLoad ? mark(() => m.loadPoint(point), { ask: T.undo_scenes_ask }) : mark(() => {}, { oneWay: true }));
    };
    let scenesFound = null;
    let scenesLoading = false;
    let scenesBonusFor = null;   // $gameSystem той игры, где уже запускали; загрузили другой сейв — снова можно
    // Момент «До открытия сцен» не запомнился — открыть можно, но только вторым нажатием (время первого)
    let scenesNoMomentAt = 0;
    let roomNoMomentAt = 0;
    let roomGoing = false;
    let openGen = 0;     // растёт при каждом закрытии панели: начатое до него — отменено
    let closeTimer = 0;
    let openedAt = 0;    // когда открыли панель: щелчки первые 0,35 с — не нам (см. build)
    function scenesTab() {
        if (!scenesFound) {
            if (!scenesLoading) {
                scenesLoading = true;
                loadScenes(window).then((r) => { scenesFound = r; }, () => { scenesFound = { failed: true }; })
                    .then(() => { scenesLoading = false; if (tab === 'scenes') render(); });
            }
            return [el('div', { class: '_ch_dim' }, [T.scenes_loading, el('span', { class: '_ch_scan' })])];
        }
        // Не все карты прочитались — не открываем: не знаем, что запустится само. Следующий заход на вкладку — заново
        if (scenesFound.failed) { scenesFound = null; return [el('div', { class: '_ch_dim' }, T.scenes_maps_failed)]; }
        const r = scenesFound;
        const plugin = typeof window.ReplayAllOpen === 'function' || !!(window.KNS_Gallery && window.$csvGalleryList);
        const switches = [...r.all, ...r.scenes];
        const pendingSwitches = switches.filter((sc) => !$gameSwitches.value(sc.id)).length;
        const scenesBonusDone = scenesBonusFor !== null && scenesBonusFor === $gameSystem;
        const bonusPending = !scenesBonusDone && (r.events.length > 0 || plugin);
        const pending = pendingSwitches + r.vars.length + r.selfs.length + r.items.length + (bonusPending ? 1 : 0);
        if (!switches.length && !r.vars.length && !r.selfs.length && !r.items.length && !r.events.length && !plugin && !r.count.total) {
            return [el('div', { class: '_ch_dim' }, T.scenes_none)];
        }
        // Наверху — счёт, одна «Открыть все» и строка про момент; всё остальное (комнаты, сюжетные сцены, номера, счётчики) —
        // под «Подробнее»
        const out = [];
        const detail = [];
        if (r.rooms.length) detail.push(el('div', { class: '_ch_dim' }, T.scenes_room(r.rooms.slice(0, 3).join(', '))));
        // Сначала момент «До открытия сцен» (откат одним нажатием), потом — само открытие. Момент не запомнился (не на
        // карте, нет места) — без отката открываем только вторым нажатием, и об этом сказано
        const confirming = Date.now() - scenesNoMomentAt < 10000;
        const unlock = el('button', { type: 'button', class: '_ch_btn', disabled: !pending, onclick: async () => {
            unlock.disabled = true;
            let saved = false;
            // Время второго нажатия — сейчас, а не когда рисовали кнопку
            if (Date.now() - scenesNoMomentAt >= 10000) {
                saved = await rememberAt(T.scenes_moment);
                if (!saved) { scenesNoMomentAt = Date.now(); flash(T.scenes_no_moment); render(); return; }
            }
            scenesNoMomentAt = 0;
            const plan = scenesBonusDone ? { ...r, events: [] } : r;
            let ok = true;
            try { markUnlocked(); actions.openScenes(plan, { plugins: !scenesBonusDone }); recordScenes(saved); flash(saved ? T.scenes_done : T.scenes_done_nomoment); } catch (e) { ok = false; flash(String(e && e.message || e)); }
            const ranEvent = ok && !scenesBonusDone && r.events.length > 0;
            if (ok) scenesBonusFor = $gameSystem;
            scenesFound = null;
            // Общее событие «открыть всё» автора может спросить само — панель убираем, чтобы его было видно
            if (ranEvent) close(); else render();
        } }, [icon('unlock'), !pending ? (r.story ? T.scenes_safe_open : T.scenes_all_open) : confirming ? T.scenes_open_anyway : T.scenes_unlock]);
        // Сцены, которые держит сюжет: открытие запустит события игры само. Только с моментом «До открытия сцен»: без
        // отката такое не делаем вовсе
        let story = null;
        if (r.story) {
            const more = r.story.count.after - r.count.after;
            // Сюжетные переключатели посреди события сломали бы его; план — только для той игры, для которой считали
            const stale = () => r.sys !== $gameSystem;
            const openStory = el('button', { type: 'button', class: '_ch_btn', onclick: async () => {
                if (stale()) { scenesFound = null; render(); return; }
                if (!canGo()) { flash(T.room_busy); return; }
                openStory.disabled = true;
                let saved = await rememberAt(T.scenes_moment);
                if (!saved) { flash(T.scenes_story_no_moment); openStory.disabled = false; return; }
                if (stale() || !canGo()) { scenesFound = null; render(); return; }
                try { markUnlocked(); actions.openScenes({ ...r.story, events: [] }, { plugins: false }); recordScenes(saved); flash(T.scenes_done); } catch (e) { flash(String(e && e.message || e)); openStory.disabled = false; return; }
                scenesFound = null;
                // Игра может сразу пойти сама — панель убираем, чтобы было видно
                clearTimeout(closeTimer);
                closeTimer = setTimeout(close, 1500);
            } }, T.scenes_open_story(more));
            story = section(null, [el('div', { class: '_ch_dim' }, T.scenes_story(more)), row([openStory])]);
        }
        // В комнату воспоминаний — своим путём игры; перед этим момент «Перед комнатой воспоминаний» (вернуться). Не
        // запомнился — без него идём только вторым нажатием, как у «Открыть все сцены». Пока искали вход и запоминали
        // момент, панель закрыли или сменилась карта — никуда не идём
        // Одно нажатие за раз; закрыли панель (даже если потом открыли снова) — переход отменён: иначе он срабатывал
        // позже, при следующем открытии панели, и казалось, что меню само кидает в комнату
        const roomConfirming = Date.now() - roomNoMomentAt < 10000;
        const toRoom = el('button', { type: 'button', class: '_ch_btn', disabled: roomGoing, onclick: async () => {
            if (roomGoing) return;
            roomGoing = true;
            toRoom.disabled = true;
            const gen = openGen;
            const map = $gameMap.mapId();
            const still = () => gen === openGen && $gameMap.mapId() === map;
            const fail = (msg) => { if (still()) { flash(msg); toRoom.disabled = false; } };
            try {
                if (!canGo()) return fail(T.room_busy);
                hold([T.room_searching, el('span', { class: '_ch_scan' })]);
                scanTick();
                const entry = await loadRoomEntry(window).catch(() => null);
                if (!still()) return;
                if (!entry) return fail(T.room_none);
                if (!canGo()) return fail(T.room_busy);
                let saved = false;
                if (Date.now() - roomNoMomentAt >= 10000) {
                    saved = await rememberAt(T.room_moment);
                    if (!still()) return;
                    if (!saved) { roomNoMomentAt = Date.now(); flash(T.room_no_moment); render(); return; }
                }
                roomNoMomentAt = 0;
                if (!goRoom(entry)) return fail(T.room_busy);
                flash(saved ? T.room_done : T.room_done_nomoment);
                clearTimeout(closeTimer);
                closeTimer = setTimeout(close, 1500);
            } finally {
                roomGoing = false;
                // Панель закрыли и открыли снова во время поиска — на ней новая кнопка, выключенная: перерисовать
                if (gen !== openGen && window.__rpgCheatsOpen && tab === 'scenes') render();
            }
        } }, [icon('scenes'), roomConfirming ? T.room_go_anyway : T.room_go]);
        const canRoom = r.rooms.length > 0 || !!roomScene(window);
        if (r.count.total) {
            // Клетками: сколько сцен открыто (до 40 клеток — больше глаз не различит)
            const cells = Math.min(r.count.total, 40);
            const lit = Math.min(cells, Math.max(r.count.before > 0 ? 1 : 0, Math.round(r.count.before / r.count.total * cells)));
            out.push(el('div', { class: '_ch_cnt' }, T.scenes_count(r.count.before, r.count.total)),
                el('div', { class: '_ch_cells', 'aria-hidden': 'true' }, Array.from({ length: cells }, (_, i) => el('i', { class: i < lit ? '_on' : '' }))));
        }
        out.push(row(canRoom ? [unlock, toRoom] : [unlock]), el('div', { class: '_ch_note2' }, [icon('bookmark'), T.scenes_moment_note]));
        const toggles = (items) => items.slice(0, LIMIT).map((sc) => toggle(`${sc.id}. ${sc.name || '—'}`, !!$gameSwitches.value(sc.id), () => actions.toggleSwitch(sc.id), null, true))
            .concat(items.length > LIMIT ? [el('div', { class: '_ch_dim' }, T.scenes_more(items.length - LIMIT))] : []);
        if (story) detail.push(story);
        if (r.events.length && !scenesBonusDone) detail.push(section(T.scenes_events, r.events.map((ev) => el('div', { class: '_ch_dim' }, `${ev.id}. ${ev.name}`))));
        if (plugin && !scenesBonusDone) detail.push(el('div', { class: '_ch_dim' }, T.scenes_plugin));
        if (r.all.length) detail.push(section(T.scenes_all_label, toggles(r.all)));
        if (r.scenes.length) detail.push(section(T.scenes_list, toggles(r.scenes)));
        if (r.vars.length) {
            detail.push(section(T.scenes_vars, r.vars.slice(0, LIMIT).map((v) => el('div', { class: '_ch_item' },
                [el('span', { class: '_ch_grow' }, `${v.id}. ${v.name || '—'}`), el('span', { class: '_ch_dim' }, `${$gameVariables.value(v.id)} → ${v.value}`)]))));
        }
        const extra = [r.selfs.length ? T.scenes_selfs(r.selfs.length) : '', r.items.length ? T.scenes_items(r.items.length) : ''].filter(Boolean);
        if (extra.length) detail.push(el('div', { class: '_ch_dim _ch_facts' }, extra.map((x) => el('span', {}, x))));
        if (detail.length) {
            const open = state.scenesMore;
            out.push(el('button', { type: 'button', class: `_ch_morebtn${open ? ' _open' : ''}`, 'aria-expanded': String(open), onclick: () => { state.scenesMore = !open; render(); } }, [icon('down'), open ? T.scenes_less_btn : T.scenes_more_btn]));
            if (open) out.push(...detail);
        }
        return out;
    }

    // Разделы ленты. ★ «Отмечено» — первой, пока есть хоть одна отметка (иначе её кнопка скрыта)
    const TABS = [
        { id: 'star', icon: 'star', label: () => T.tab_star, short: () => String(starCount()), build: starTab },
        { id: 'heroes', icon: 'heroes', label: () => T.tab_heroes, build: heroesTab },
        { id: 'things', icon: 'things', label: () => T.tab_things, build: thingsTab },
        { id: 'battle', icon: 'battle', label: () => T.tab_battle, build: battleTab },
        { id: 'map', icon: 'map', label: () => T.tab_map, build: mapTab },
        { id: 'scenes', icon: 'scenes', label: () => T.tab_scenes, build: scenesTab },
        { id: 'tune', icon: 'tune', label: () => T.tab_tune, short: () => T.tab_tune_short, build: tuneTab },
    ];
    // Чем вкладка закрыта сейчас (текст) или null — открыта. Пустой отряд закрывает только «Герои» (прежнее имя party — тоже):
    // вещи, переменные и карта от него не зависят
    const tabLock = (name) => {
        if (!inGame()) return name === 'scenes' ? T.scenes_not_started : T.not_started;
        return (name === 'heroes' || name === 'party') && !hasParty() ? T.party_empty : null;
    };

    // Кнопка ★ в ленте: есть что показать — видна, на телефоне — с числом
    function syncRail() {
        if (!rail) return;
        const b = rail.querySelector('[data-tab="star"]');
        if (!b) return;
        const n = starCount();
        b.hidden = n === 0;
        const ls = b.querySelector('._ch_ls');
        if (ls) ls.textContent = String(n);
    }
    // Стоя рядом «Изменения» — в поле одно слово. Повернули телефон — тоже (onViewport): длинная подсказка обрывалась на полуслове
    const fitQuery = () => { qInput.placeholder = sheet() ? T.find_ph_short : T.find_ph; };
    function render() {
        if (!root) return;
        // Отметок не осталось — вкладка ★ пуста: идём к героям
        if (tab === 'star' && !starCount()) tab = 'heroes';
        syncRail();
        fitQuery();
        const q = state.query.trim();
        const seat = focusSeat([body]);
        if (qClear) qClear.hidden = !state.query;
        rail.querySelectorAll('._ch_rb').forEach((b) => b.classList.toggle('_on', !q && b.dataset.tab === (view === 'history' ? 'changes' : tab)));
        root.classList.toggle('_hist', view === 'history');
        lives = [];
        let kids;
        if (view === 'history') kids = historyView();
        else if (q) {
            const lock = tabLock('search');
            try { kids = lock ? [el('div', { class: '_ch_dim' }, lock)] : searchView(); } catch (e) { kids = [el('div', { class: '_ch_dim' }, String(e && e.message || e))]; }
        } else {
            const def = TABS.find((x) => x.id === tab);
            const lock = tabLock(tab);
            if (lock) kids = [el('div', { class: '_ch_dim' }, lock)];
            else {
                try {
                    kids = [el('h2', { class: '_ch_h' }, def.label()), ...def.build()];
                } catch (e) {
                    kids = [el('div', { class: '_ch_dim' }, String(e && e.message || e))];
                }
            }
        }
        // В поиске и в «Отмечено» шаг нужен, только если там есть строка с числом
        hasNumbers = view === 'tabs' && (q || tab === 'star' ? kids.some((n) => n.querySelector('._ch_stepper')) : NUMBER_TABS.includes(tab));
        const scroll = body.scrollTop;
        const slid = body.querySelector('._heroes');
        const slidTo = slid ? slid.scrollLeft : 0;
        body.replaceChildren(...kids);
        body.scrollTop = scroll;
        seat();
        // Ряд героев остаётся, где был, а выбранный — целиком на виду
        const heroes = body.querySelector('._heroes');
        const picked = heroes && heroes.querySelector('._on');
        if (picked) {
            heroes.scrollLeft = slidTo;
            const box = heroes.getBoundingClientRect();
            const b = picked.getBoundingClientRect();
            if (b.left < box.left) heroes.scrollLeft -= box.left - b.left;
            else if (b.right > box.right) heroes.scrollLeft += b.right - box.right;
        }
        renderBar();
    }
    // Перерисовка меняет кнопку на новую: с клавиатуры (Enter на «+») выбор должен остаться на ней же, а не начинаться с начала.
    // Та же — по строке (data-cid), номеру внутри неё и виду; в строке у ленты вид меняется («Отменить» снова стало «Наборы») — по номеру
    function focusSeat(boxes) {
        const a = document.activeElement;
        const box = a && a.tagName === 'BUTTON' ? boxes.find((n) => n.contains(a)) : null;
        if (!box) return () => {};
        const line = a.closest('[data-cid]');
        const cid = line && line.dataset.cid;
        const kind = (b) => (b.className.match(/^_ch_\w+/) || [''])[0];
        const at = [...(line || box).querySelectorAll('button')].indexOf(a);
        return () => {
            const host = cid ? rowOf(cid, box) : box;
            const list = host ? [...host.querySelectorAll('button')] : [];
            const b = list[at] && (box === bar || kind(list[at]) === kind(a)) ? list[at] : kind(a) && list.find((n) => kind(n) === kind(a));
            if (b) b.focus({ preventScroll: true });
        };
    }

    // Игра уменьшается под панелью, а не прячется за ней. Место берёт замок rpg-fixes (__rpgPanel): полоса справа — его ширина,
    // шторка — высота, что мы ему сообщаем; во весь экран и с клавиатурой игру не трогаем. Раньше ширину мерили по панели на
    // right: env(safe-area-inset-right) — и правый вырез iPhone вычитался дважды. Нет замка (старый кэш rpg-fixes) — прямо
    // __rpgReserve, той же шириной без выреза; нет и его — панель лежит поверх
    function reserve() {
        const lock = window.__rpgPanel;
        // Шторку ещё тянут: место П помнит самую большую высоту, и картинка осталась бы крошечной до закрытия меню. Отпустят — скажем
        if (root && root.classList.contains('_drag')) return;
        try {
            if (lock && lock.size) {
                if (root && window.__rpgCheatsOpen && !keyboard && sheet()) {
                    growSheet(lock);
                    lock.size('cheats', sheetFull ? 0 : root.getBoundingClientRect().height);
                }
                return;
            }
            const fn = window.__rpgReserve;
            if (typeof fn !== 'function') return;
            if (!root || !window.__rpgCheatsOpen) { fn({}); return; }
            if (keyboard) return;
            const r = root.getBoundingClientRect();
            if (sheet()) fn(sheetFull ? {} : { bottom: Math.max(0, Math.round(window.innerHeight - r.top)) });
            else fn({ right: Math.max(0, Math.round(r.width - (parseFloat(getComputedStyle(root).paddingRight) || 0))) });
        } catch (e) { /* игра не готова — панель поверх */ }
    }
    // Шторка — до низа картинки игры: под картинкой оставалась пустая полоса, а читам места не хватало. Не ниже половины окна и не выше
    // 58 %. Сначала просим место под половину — и меряем, где картинка кончилась: от прибавки она меньше не станет
    function growSheet(lock) {
        root.style.removeProperty('--ch-h');
        if (sheetFull) return;
        const half = root.getBoundingClientRect().height;
        lock.size('cheats', half);
        const pic = typeof Graphics !== 'undefined' && Graphics && Graphics._canvas;
        const b = pic && pic.getBoundingClientRect ? pic.getBoundingClientRect() : null;
        const free = b && b.height ? Math.floor(window.innerHeight - b.bottom) : 0;
        if (free > half) root.style.setProperty('--ch-h', `${Math.min(free, Math.round(window.innerHeight * 0.58))}px`);
    }
    // Клавиатура телефона съедает низ окна: панель стоит над ней, список карт и поле числа остаются видны
    function onViewport() {
        const vv = window.visualViewport;
        if (!vv || !root) return;
        const kb = sheet() ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
        keyboard = kb > 80 ? kb : 0;
        root.style.bottom = keyboard ? `${keyboard}px` : '';
        // Шторка дошла до верха: круг «Вместе» под ⚙ лёг бы на её крестик. Место П прячет их, как под «Подсказками» с клавиатурой
        const lock = window.__rpgPanel;
        if (lock && lock.cover) lock.cover(!!keyboard);
        // Не полная — верхом под ⚙, как панели места П
        root.style.maxHeight = keyboard ? `calc(${Math.round(vv.height)}px - ${sheetFull ? '0px' : 'max(12px, env(safe-area-inset-top)) - 48px'})` : '';
        if (keyboard) { const a = document.activeElement; if (a && root.contains(a) && a.scrollIntoView) a.scrollIntoView({ block: 'nearest' }); }
        fitQuery();
        fitMaps();
        reserve();
        fitBar();
    }

    function build() {
        const style = el('style', { id: '_cheats_css' }, CSS);
        document.head.appendChild(style);
        root = el('div', { id: '_cheats', role: 'dialog', 'aria-label': T.title });
        const closeBtn = (cls) => { const x = el('button', { type: 'button', class: `_mk_x ${cls}`, 'aria-label': T.close, title: T.close, onclick: close }); x.appendChild(icon('close')); return x; };
        const changesBtn = el('button', { type: 'button', class: '_ch_hbtn', onclick: () => { view = view === 'history' ? 'tabs' : 'history'; fold(); toTop(); render(); } }, [icon('clock'), T.changes]);
        const handle = el('button', { type: 'button', class: '_ch_handle', 'aria-label': T.sheet_toggle });
        // Ручка шторки: потянули — высота за пальцем, отпустили — к низу картинки или к целому, ниже трети — закрыли; просто нажали —
        // переключили. Ниже трети окна панель не сжимается, а съезжает вниз целиком
        let drag = null;
        handle.addEventListener('pointerdown', (e) => {
            drag = { y: e.clientY, h: root.getBoundingClientRect().height, moved: false };
            try { handle.setPointerCapture(e.pointerId); } catch (err) { /* без захвата */ }
            root.classList.add('_drag');
        });
        handle.addEventListener('pointermove', (e) => {
            if (!drag) return;
            const dy = drag.y - e.clientY;
            if (Math.abs(dy) > 4) drag.moved = true;
            const low = window.innerHeight * 0.3;
            const h = Math.min(window.innerHeight, drag.h + dy);
            root.style.setProperty('--ch-h', `${Math.round(Math.max(low, h))}px`);
            root.style.transform = h < low ? `translateY(${Math.round(low - h)}px)` : '';
            drag.low = h < low;
        });
        const dropHandle = (e) => {
            if (!drag) return;
            const h = root.getBoundingClientRect().height;
            const { moved, low } = drag;
            // Касание оборвала система (pointercancel) — панель остаётся, какой была
            const lifted = e.type === 'pointerup';
            if (lifted) sheetFull = moved ? !low && h > window.innerHeight * 0.72 : !sheetFull;
            drag = null;
            root.style.transform = '';
            root.classList.remove('_drag');
            root.style.removeProperty('--ch-h');
            root.classList.toggle('_full', sheetFull);
            // Щелчок браузер шлёт следом — туда, где уже другое: шторка выросла, и под пальцем поле поиска или чит (см. ниже, openedAt)
            openedAt = Date.now();
            if (lifted && low) close(); else reserve();
        };
        // Палец: щелчка вслед за касанием ручки не нужно совсем — закрытую потягиванием панель он прошёл бы насквозь, в игру
        handle.addEventListener('touchend', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
        handle.addEventListener('pointerup', dropHandle);
        handle.addEventListener('pointercancel', dropHandle);
        // Поиск по всему сразу: поле стоит в шапке (на телефоне боком — открывается кнопкой «Поиск» в ленте); перерисовывается
        // только тело, поле своего фокуса не теряет
        qInput = el('input', { type: 'text', class: '_ch_q', enterkeyhint: 'search', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': T.find_ph, placeholder: T.find_ph,
            oninput: (e) => { state.query = e.target.value; view = 'tabs'; fold(); toTop(); closeEditor(); render(); } });
        qClear = el('button', { type: 'button', class: '_ch_qx', hidden: true, 'aria-label': T.clear_q, onclick: () => { state.query = ''; qInput.value = ''; render(); qInput.focus(); } }, icon('close'));
        const find = el('div', { class: '_ch_find' }, [icon('search'), qInput, qClear]);
        // «‹ Vesna» — открыли шагом из карточки «Кто есть кто»: назад к ней (замок места П, rpg-fixes)
        backBtn = el('button', { type: 'button', class: '_ch_pback', onclick: () => back() });
        const head = el('div', { class: '_ch_head' }, [backBtn, el('span', { class: '_ch_title' }, T.title), find, changesBtn, closeBtn('_ch_x1')]);
        rail = el('div', { class: '_ch_rail', role: 'tablist', 'aria-orientation': 'vertical' }, [...TABS.map((def) => el('button', { type: 'button', role: 'tab', class: '_ch_rb', 'data-tab': def.id, 'aria-label': def.id === 'star' ? def.label() : undefined,
            onclick: () => { tab = def.id; view = 'tabs'; state.query = ''; qInput.value = ''; writeStars({ tab }); if (def.id === 'scenes') scenesFound = null; fold(); toTop(); closeEditor(); render(); } },
        [icon(def.icon), def.short ? [el('span', { class: '_ch_lf' }, def.label()), el('span', { class: '_ch_ls' }, def.short())] : el('span', {}, def.label())].flat())),
        el('button', { type: 'button', class: '_ch_rb _ch_rs', 'aria-label': T.find_label, onclick: () => {
            root.classList.toggle('_find');
            if (root.classList.contains('_find')) qInput.focus();
            else if (state.query) { state.query = ''; qInput.value = ''; render(); }
        } }, [icon('search'), el('span', {}, T.find_label)]),
        el('button', { type: 'button', role: 'tab', class: '_ch_rb _last', 'data-tab': 'changes', onclick: () => { view = view === 'history' ? 'tabs' : 'history'; fold(); toTop(); closeEditor(); render(); } }, [icon('clock'), el('span', {}, T.changes)])]);
        // Раскрыты «Наборы» — касание по притушенному списку их закрывает (строки в нём нажатий не берут, стиль _sets)
        body = el('div', { class: '_ch_body', onclick: () => { if (state.onOpen) { fold(); renderBar(); } } });
        editBar = el('div', { class: '_ch_edit' });
        setsBox = el('div', { class: '_ch_sets' });
        barL = el('div', { class: '_ch_bl' });
        note = el('div', { class: '_ch_note', 'aria-live': 'polite' });
        barR = el('div', { class: '_ch_br' });
        bar = el('div', { class: '_ch_bar' }, el('div', { class: '_ch_bar1' }, [barL, note, barR]));
        const col = el('div', { class: '_ch_col' }, [closeBtn('_ch_x2'), body, setsBox, bar, editBar]);
        // Плашка после P, пока открыто чит-меню, — первой строкой под шапкой (rpg-fixes, __rpgPanel.slot)
        slot = el('div', { class: '_rpg_slot' });
        root.append(handle, head, slot, el('div', { class: '_ch_main' }, [rail, col]));
        // Клавиши и касания в панели — только ей: игра слушает документ и приняла бы буквы поиска за управление,
        // а касание — за шаг героя. Escape закрывает панель
        for (const type of ['keydown', 'keyup', 'keypress']) root.addEventListener(type, (e) => e.stopPropagation());
        // Панель открывает пункт меню ⚙ по отпусканию пальца, а щелчок браузер шлёт следом — в то, что теперь под
        // пальцем: в кнопку панели. Так «В комнату воспоминаний» нажималась сама при каждом открытии читов
        root.addEventListener('click', (e) => { if (Date.now() - openedAt < 350) { e.stopPropagation(); e.preventDefault(); } }, true);
        // Мышь оставляет выбор на нажатой кнопке, и стрелки шли бы в панель, а не герою; у щелчка с клавиатуры detail — 0
        root.addEventListener('click', (e) => { const a = document.activeElement; if (e.detail && a && a.tagName === 'BUTTON' && root.contains(a)) a.blur(); });
        for (const type of ['mousedown', 'mouseup', 'mousemove', 'touchstart', 'touchmove', 'touchend', 'pointerdown', 'pointerup', 'pointermove', 'wheel', 'click', 'contextmenu']) {
            root.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
        }
        document.body.appendChild(root);
        // Закрыли на «Отмечено» — открываем на ней (и только на ней: остальные вкладки каждый раз с «Героев»)
        if (readStars().tab === 'star' && starCount()) tab = 'star';
        // Размер панели меняется (повернули телефон, потянули шторку) — игре сказать заново
        if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (window.__rpgCheatsOpen) reserve(); }).observe(root);
        window.addEventListener('resize', () => { if (window.__rpgCheatsOpen) { onViewport(); reserve(); } });
        if (window.visualViewport) window.visualViewport.addEventListener('resize', () => { if (window.__rpgCheatsOpen) onViewport(); });
    }

    let timer = null;
    // Escape закрывает панель, где бы ни был фокус (щёлкнули по панели мимо поля — фокус на странице), и до игры
    // не доходит: там он открыл бы меню. Открытый список карт телепорта и поле числа Escape закрывают сами, панель — второй
    // Escape. Пока набирают иероглифы (IME), Escape отменяет набор, а не закрывает панель
    window.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || !window.__rpgCheatsOpen || e.isComposing) return;
        e.preventDefault();
        if (state.mapOpen && e.target && e.target.closest && e.target.closest('._ch_mapq')) return;
        // Поле числа, подписи и плашка после P в слоте панели (поле её подписи) — Escape закрывает их, а панель остаётся
        if (e.target && e.target.closest && e.target.closest('input._ch_val, ._ch_edit input, input._ch_nm, #_shot')) return;
        // В поиске что-то набрано — первый Escape стирает запрос, второй закрывает панель
        if (qInput && e.target === qInput && qInput.value) { state.query = ''; qInput.value = ''; render(); e.stopPropagation(); return; }
        // Раскрыты «Наборы» или выбор шага — сначала свернуть их
        if (state.onOpen || state.stepOpen) { fold(); renderBar(); e.stopPropagation(); return; }
        // «Последние изменения» — шаг: назад к разделам. Дальше — шаг назад в месте П (к карточке) или закрыть
        if (view === 'history') { view = 'tabs'; render(); e.stopPropagation(); return; }
        back();
        e.stopPropagation();
    }, true);
    // «/» и Ctrl+K ставят курсор в поиск (как в обычных меню); F-клавиши не трогаем
    window.addEventListener('keydown', (e) => {
        if (!window.__rpgCheatsOpen || e.isComposing || !qInput) return;
        const typing = e.target && e.target.matches && e.target.matches('input, textarea, select, [contenteditable]');
        if (!((e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) || ((e.ctrlKey || e.metaKey) && !e.altKey && String(e.key).toLowerCase() === 'k'))) return;
        e.preventDefault();
        e.stopPropagation();
        root.classList.add('_find');
        qInput.focus();
        qInput.select();
    }, true);
    // opts.query — открыть с этим поиском (строка числа в карточке «Кто есть кто»: её имя); opts.step — шагом поверх карточки, «‹ Имя»
    // в шапке возвращает к ней. Место П: прежняя панель (карточка, «Подсказки») закрывается, шагом — прячется под чит-меню
    function open(opts = {}) {
        if (!root) build();
        const lock = window.__rpgPanel;
        if (lock && lock.open) lock.open({ owner: 'cheats', label: T.title, slot, leave: shut }, { step: !!opts.step });
        const back = lock && lock.backOf ? lock.backOf('cheats') : '';
        root.classList.toggle('_step', !!back);
        backBtn.replaceChildren(icon('back'), el('span', {}, back));
        clearTimeout(closeTimer);
        openedAt = Date.now();
        // Клавиша, зажатая в игре до щелчка по панели, не залипает: её отпускание панель до игры не пустит
        try { if (typeof Input !== 'undefined' && Input.clear) Input.clear(); } catch (e) { /* без сброса */ }
        root.style.display = '';
        window.__rpgCheatsOpen = true;
        // Карта телепорта — снова та, где стоит герой
        const query = typeof opts.query === 'string' ? opts.query.trim().slice(0, 60) : '';
        Object.assign(state, { mapPick: 0, mapQuery: '', mapOpen: false, onOpen: false, stepOpen: false, query });
        qInput.value = query;
        // Поиск задан — поле открыто и на телефоне боком (там оно за кнопкой «Поиск»)
        root.classList.toggle('_find', !!query);
        view = 'tabs';
        closeEditor();
        // Подписи переменных — заново при каждом открытии: пока панель была закрыта, проход мог дойти
        names.asked = false;
        render();
        // Место у игры просит сама
        if (window.visualViewport) onViewport(); else reserve();
        // Значения отряда и денег меняются в игре — освежаем, пока в панели ничего не печатают
        clearInterval(timer);
        timer = setInterval(() => {
            lives = lives.filter(([node]) => node.isConnected);
            for (const [node, text] of lives) { try { paint(node, text()); } catch (e) { /* игра сменила сцену */ } }
        }, 1000);
    }
    // × и C — в игру: закрыть всё в месте П. Escape и «‹» — шаг назад: к карточке, если пришли из неё
    function close() {
        const lock = window.__rpgPanel;
        if (lock && lock.has && lock.has('cheats')) lock.close();
        else shut();
    }
    function back() {
        const lock = window.__rpgPanel;
        if (lock && lock.backOf && lock.backOf('cheats')) lock.back();
        else close();
    }
    // Спрятать панель; место снимает замок (его leave — эта функция)
    function shut() {
        if (!root) return;
        openGen++;
        // «Ищу вход…» сама не гаснет — при закрытии убираем
        say(null);
        root.style.display = 'none';
        window.__rpgCheatsOpen = false;
        closeEditor();
        reserve();
        // Открытие сбросило клавиши игры, а с ними и включённые «Пропуск» и «Бег» (rpg-fixes) — возвращаем
        if (window.__rpgRelatch) window.__rpgRelatch();
        clearInterval(timer);
        clearTimeout(names.timer);
        if (root.contains(document.activeElement)) document.activeElement.blur();
    }
    const toggleOpen = () => (root && root.style.display !== 'none' ? close() : open());

    // «Ещё не видели» во вкладке «Путь» (rpg-fixes, setupSceneMarks): сколько сцен комнаты воспоминаний (или галереи
    // плагина) открыто сейчас и сколько всего. Тот же разбор, что у «Открыть все сцены», но только счёт: ничего не меняет.
    // pace — пауза между пачками карт: фоном, пока играют. Разбор карт — один на игру: потом считаем по нему
    async function roomStatus({ pace = 0 } = {}) {
        const infos = (typeof $dataMapInfos !== 'undefined' && $dataMapInfos) || [];
        const ces = (typeof $dataCommonEvents !== 'undefined' && $dataCommonEvents) || [];
        const { maps, failed, rooms } = await scanMaps(pace);
        if (failed) throw new Error('maps');
        const plug = pluginScenes(window);
        const args = { names: $dataSystem.switches, vnames: $dataSystem.variables, infos, maps, ces, ...plug, roomList: rooms };
        const r = findScenes({ ...args, state: gameState() });
        // Отладочная комната автора («Debug Room», «テスト») — не комната воспоминаний: её входы открыты всегда
        const debug = r.rooms.length > 0 && r.rooms.every((n) => /debug|test|デバッグ|テスト/i.test(n));
        if (r.count.total && !debug) {
            // «Открыто» верно, только если разбор понимает, чем сцены закрыты: в новой игре (всё выключено) открыта
            // половина и больше — значит, закрывает их что-то другое (плагин, проверка в событии). Тогда — только число
            const fresh = findScenes({ ...args, state: null }).count.before;
            return { total: r.count.total, open: fresh * 2 >= r.count.total ? null : r.count.before, rooms: r.rooms };
        }
        // Комнаты нет, а галерея плагина со списком сцен есть — по её переключателям
        const list = (plug.lists || []).filter((x) => x && x.switchId);
        return { total: list.length, open: list.filter((x) => $gameSwitches.value(x.switchId)).length, rooms: [] };
    }

    // Для тестов (api/cheats.test.js): чистые помощники и история — без страницы
    window.__rpgCheats = { open, close, back, toggle: toggleOpen, actions, tabLock, activeModes, applyPreset, presetNow, clampStep, change, history, undoEntry, mapChoices, varRows, searchAll, varFinder, isDivider, loadPlaces, savePlaces, readStars, toggleStar, isStarred, starCount, setOwnLabel, findScenes, scanMaps, roomStatus, pluginScenes, roomMaps, pluginUnlock, findRoomEntry, roomScene, goRoom, safeScenes, riskyConds, hubRooms, pickRooms };
})();
